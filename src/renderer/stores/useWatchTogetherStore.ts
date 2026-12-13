import { create } from 'zustand';
import {
  WatchTogetherControlMode,
  WatchTogetherInvite,
  WatchTogetherMedia,
  WatchTogetherParticipant,
  WatchTogetherPublicRoomSummary,
  WatchTogetherReactionBurst,
  WatchTogetherRoomSettings,
  WatchTogetherRoomSnapshot,
  WatchTogetherVoiceSignal,
  buildWatchTogetherInviteLink,
  computeClockOffset,
  getExpectedPlaybackPosition,
  normalizeRoomCode,
  parseWatchTogetherInvite,
} from '../../shared/watchTogether';
import { isAndroidPlatform, isElectronPlatform } from '../../shared/platform';
import { useSettingsStore } from './useSettingsStore';
import { usePlayerStore } from './usePlayerStore';
import { useMediaStore } from './useMediaStore';
import { selectPreferredTranslatorId, resolveRememberedVoiceover } from '../../shared/utils';

const STORAGE_SERVER_URL_KEY = 'hdrezka_wt_server_url';
const STORAGE_NOTIF_MUTED_KEY = 'hdrezka_wt_notif_muted';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export type WatchTogetherConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

interface PeerVoiceConnection {
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement | null;
  gainNode: GainNode | null;
  sourceNode: MediaStreamAudioSourceNode | null;
  pendingIceCandidates: RTCIceCandidateInit[];
}

// Runtime WebRTC & polling singletons (kept outside reactive Zustand state)
let pollAbortController: AbortController | null = null;
let pollLoopToken = 0;
let clockSyncTimer: ReturnType<typeof setInterval> | null = null;
let localMicStream: MediaStream | null = null;
let voiceAudioCtx: AudioContext | null = null;
const voicePeers = new Map<string, PeerVoiceConnection>();
let lastBurstSeq = 0;
let lastLoadedMediaKey = '';

function readSavedServerUrl(): string {
  try {
    return (localStorage.getItem(STORAGE_SERVER_URL_KEY) || '').trim();
  } catch {
    return '';
  }
}

function readSavedNotifMuted(): boolean {
  try {
    return localStorage.getItem(STORAGE_NOTIF_MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

function getParticipantIdentity() {
  const { activeProfile, settings } = useSettingsStore.getState();
  const deviceId = settings.sync?.deviceId || 'device_local';
  const name = activeProfile?.name || settings.sync?.deviceName || (isAndroidPlatform() ? 'Android' : 'Windows PC');
  return {
    id: `${deviceId}_${activeProfile?.id || 'default'}`,
    name,
    avatarColor: activeProfile?.avatarColor || '#FF333D',
    avatarEmoji: activeProfile?.avatarEmoji,
    platform: (isAndroidPlatform() ? 'android' : isElectronPlatform() ? 'windows' : 'web') as
      | 'windows'
      | 'android'
      | 'web',
  };
}

function cleanupVoiceResources(): void {
  for (const [, conn] of voicePeers.entries()) {
    try {
      conn.pc.close();
    } catch {}
    try {
      if (conn.audioEl) {
        conn.audioEl.srcObject = null;
        conn.audioEl.pause();
      }
    } catch {}
    try {
      conn.sourceNode?.disconnect();
      conn.gainNode?.disconnect();
    } catch {}
  }
  voicePeers.clear();
  if (localMicStream) {
    localMicStream.getTracks().forEach((tr) => {
      try {
        tr.stop();
      } catch {}
    });
    localMicStream = null;
  }
  if (voiceAudioCtx) {
    voiceAudioCtx.close().catch(() => {});
    voiceAudioCtx = null;
  }
}

function stopPolling(): void {
  pollLoopToken += 1;
  if (pollAbortController) {
    try {
      pollAbortController.abort();
    } catch {}
    pollAbortController = null;
  }
  if (clockSyncTimer) {
    clearInterval(clockSyncTimer);
    clockSyncTimer = null;
  }
}

export interface WatchTogetherStoreState {
  serverUrl: string;
  lanShareUrl: string;
  connectionStatus: WatchTogetherConnectionStatus;
  clockOffsetMs: number;
  rttMs: number;
  room: WatchTogetherRoomSnapshot | null;
  participantId: string | null;
  token: string | null;
  publicRooms: WatchTogetherPublicRoomSummary[];
  loadingPublicRooms: boolean;
  error: string | null;
  pendingInvite: WatchTogetherInvite | null;
  pendingMediaForRoom: WatchTogetherMedia | null;
  notificationsMuted: boolean;
  unreadChatCount: number;
  activeBursts: WatchTogetherReactionBurst[];
  localSpeedOverride: number | null;

  // Voice chat local state
  voiceJoined: boolean;
  voiceMuted: boolean;
  voiceDeafened: boolean;
  voiceError: string | null;
  peerVolumes: Record<string, number>; // participantId -> 0..2

  // Actions
  initServerInfo: () => Promise<void>;
  setServerUrl: (url: string) => void;
  clearError: () => void;
  setPendingInvite: (invite: WatchTogetherInvite | null) => void;
  handleDeepLinkUrl: (rawUrl: string) => boolean;
  setPendingMediaForRoom: (media: WatchTogetherMedia | null) => void;
  fetchPublicRooms: () => Promise<void>;
  syncServerClock: () => Promise<void>;
  getEstimatedServerNowMs: () => number;
  canControlPlayback: () => boolean;
  getInviteLink: () => string;

  createRoom: (input: {
    name: string;
    isPublic: boolean;
    password?: string;
    maxParticipants: number;
    allowInviteLink: boolean;
    controlMode: WatchTogetherControlMode;
    voiceEnabled: boolean;
    pauseOnBuffer: boolean;
    media?: WatchTogetherMedia | null;
  }) => Promise<boolean>;

  joinRoom: (input: {
    code: string;
    password?: string;
    viaInvite?: boolean;
    serverUrl?: string;
  }) => Promise<boolean>;

  leaveRoom: () => Promise<void>;
  updateRoomSettings: (
    patch: Partial<Omit<WatchTogetherRoomSettings, 'hasPassword'>> & { password?: string | null }
  ) => Promise<boolean>;
  setRoomMedia: (media: WatchTogetherMedia, opts?: { autoPlay?: boolean; startPositionSec?: number }) => Promise<boolean>;
  emitPlayback: (patch: { isPlaying?: boolean; positionSec?: number; playbackRate?: number }) => Promise<boolean>;
  reportBuffering: (buffering: boolean) => Promise<void>;
  openRoomMediaInPlayer: (force?: boolean) => Promise<void>;

  sendMessage: (text: string) => Promise<boolean>;
  deleteMessage: (messageId: string) => Promise<boolean>;
  toggleMessageReaction: (messageId: string, emoji: string) => Promise<boolean>;
  sendReactionBurst: (emoji: string) => Promise<void>;
  toggleNotificationsMuted: () => void;
  markChatRead: () => void;
  setLocalSpeedOverride: (speed: number | null) => void;

  addToQueue: (media: WatchTogetherMedia) => Promise<boolean>;
  toggleQueueVote: (queueItemId: string) => Promise<boolean>;
  removeFromQueue: (queueItemId: string) => Promise<boolean>;
  playFromQueue: (queueItemId?: string) => Promise<boolean>;

  kickParticipant: (targetId: string) => Promise<boolean>;
  transferHost: (targetId: string) => Promise<boolean>;

  // Voice chat actions
  joinVoice: () => Promise<boolean>;
  leaveVoice: () => Promise<void>;
  toggleVoiceMute: () => Promise<void>;
  toggleVoiceDeafen: () => void;
  setPeerVolume: (peerId: string, volume: number) => void;
}

export const useWatchTogetherStore = create<WatchTogetherStoreState>((set, get) => {
  const apiFetch = async <T = any>(
    path: string,
    options?: { method?: 'GET' | 'POST'; body?: any; signal?: AbortSignal; baseUrlOverride?: string }
  ): Promise<{ ok: boolean; status?: number; error?: string; data?: T; rooms?: WatchTogetherPublicRoomSummary[]; serverNowMs?: number }> => {
    const base = normalizeBaseUrl(options?.baseUrlOverride || get().serverUrl);
    if (!base) {
      return { ok: false, error: 'no_server_url' };
    }
    const { participantId, token } = get();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (participantId) headers['X-WT-Participant'] = participantId;
    if (token) headers['X-WT-Token'] = token;

    try {
      const resp = await fetch(`${base}${path}`, {
        method: options?.method || 'GET',
        headers,
        body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: options?.signal,
      });
      const json = await resp.json().catch(() => ({ ok: false, error: `http_${resp.status}` }));
      return { ...json, status: resp.status };
    } catch (err: any) {
      if (err?.name === 'AbortError') return { ok: false, error: 'aborted' };
      return { ok: false, error: err?.message || 'network_error' };
    }
  };

  const applyPeerAudioVolume = (peerId: string, conn: PeerVoiceConnection) => {
    const { voiceDeafened, peerVolumes } = get();
    const vol = voiceDeafened ? 0 : (peerVolumes[peerId] ?? 1);
    if (conn.gainNode) {
      conn.gainNode.gain.value = Math.max(0, Math.min(2, vol));
    } else if (conn.audioEl) {
      conn.audioEl.volume = Math.max(0, Math.min(1, vol));
    }
  };

  const closeVoicePeer = (peerId: string) => {
    const conn = voicePeers.get(peerId);
    if (!conn) return;
    try {
      conn.pc.close();
    } catch {}
    try {
      if (conn.audioEl) {
        conn.audioEl.srcObject = null;
        conn.audioEl.pause();
      }
    } catch {}
    try {
      conn.sourceNode?.disconnect();
      conn.gainNode?.disconnect();
    } catch {}
    voicePeers.delete(peerId);
  };

  const ensureVoicePeer = (peerId: string): PeerVoiceConnection => {
    const existing = voicePeers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const conn: PeerVoiceConnection = {
      pc,
      audioEl: null,
      gainNode: null,
      sourceNode: null,
      pendingIceCandidates: [],
    };
    voicePeers.set(peerId, conn);

    if (localMicStream) {
      for (const track of localMicStream.getTracks()) {
        pc.addTrack(track, localMicStream);
      }
    }

    pc.onicecandidate = (ev) => {
      if (!ev.candidate) return;
      const room = get().room;
      if (!room) return;
      apiFetch(`/api/watch-together/rooms/${encodeURIComponent(room.id)}/voice-signal`, {
        method: 'POST',
        body: { toId: peerId, kind: 'ice', payload: ev.candidate.toJSON() },
      }).catch(() => {});
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams?.[0] || new MediaStream([ev.track]);
      try {
        if (!voiceAudioCtx && typeof AudioContext !== 'undefined') {
          voiceAudioCtx = new AudioContext();
        }
        if (voiceAudioCtx) {
          if (voiceAudioCtx.state === 'suspended') {
            voiceAudioCtx.resume().catch(() => {});
          }
          const src = voiceAudioCtx.createMediaStreamSource(stream);
          const gain = voiceAudioCtx.createGain();
          src.connect(gain);
          gain.connect(voiceAudioCtx.destination);
          conn.sourceNode = src;
          conn.gainNode = gain;
        }
      } catch {}

      // Hidden audio element ensures playback on Chromium/Android WebView
      const audioEl = new Audio();
      audioEl.srcObject = stream;
      audioEl.autoplay = true;
      audioEl.muted = Boolean(conn.gainNode); // Avoid double audio when WebAudio GainNode is active
      audioEl.play().catch(() => {});
      conn.audioEl = audioEl;
      applyPeerAudioVolume(peerId, conn);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        closeVoicePeer(peerId);
      }
    };

    return conn;
  };

  const reconcileVoicePeers = async (participants: WatchTogetherParticipant[]) => {
    const { voiceJoined, participantId, room } = get();
    if (!voiceJoined || !participantId || !room) return;

    const remoteVoiceIds = new Set(
      participants.filter((p) => p.voiceJoined && p.id !== participantId).map((p) => p.id)
    );

    // Close connections for peers who left voice
    for (const peerId of Array.from(voicePeers.keys())) {
      if (!remoteVoiceIds.has(peerId)) {
        closeVoicePeer(peerId);
      }
    }

    // Initiate offers deterministically when our participantId < peerId
    for (const peerId of remoteVoiceIds) {
      if (!voicePeers.has(peerId) && participantId < peerId) {
        try {
          const conn = ensureVoicePeer(peerId);
          const offer = await conn.pc.createOffer();
          await conn.pc.setLocalDescription(offer);
          await apiFetch(`/api/watch-together/rooms/${encodeURIComponent(room.id)}/voice-signal`, {
            method: 'POST',
            body: { toId: peerId, kind: 'offer', payload: offer },
          });
        } catch {}
      }
    }
  };

  const flushPendingIceCandidates = async (conn: PeerVoiceConnection) => {
    if (!conn.pc.remoteDescription || conn.pendingIceCandidates.length === 0) return;
    const queued = conn.pendingIceCandidates.splice(0, conn.pendingIceCandidates.length);
    for (const cand of queued) {
      try {
        await conn.pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {}
    }
  };

  const handleVoiceSignals = async (signals: WatchTogetherVoiceSignal[]) => {
    const { voiceJoined, room } = get();
    if (!voiceJoined || !room || !signals.length) return;

    for (const sig of signals) {
      try {
        const conn = ensureVoicePeer(sig.fromId);
        if (sig.kind === 'offer') {
          await conn.pc.setRemoteDescription(new RTCSessionDescription(sig.payload));
          await flushPendingIceCandidates(conn);
          const answer = await conn.pc.createAnswer();
          await conn.pc.setLocalDescription(answer);
          await apiFetch(`/api/watch-together/rooms/${encodeURIComponent(room.id)}/voice-signal`, {
            method: 'POST',
            body: { toId: sig.fromId, kind: 'answer', payload: answer },
          });
        } else if (sig.kind === 'answer') {
          if (conn.pc.signalingState === 'have-local-offer') {
            await conn.pc.setRemoteDescription(new RTCSessionDescription(sig.payload));
            await flushPendingIceCandidates(conn);
          }
        } else if (sig.kind === 'ice' && sig.payload) {
          if (!conn.pc.remoteDescription) {
            conn.pendingIceCandidates.push(sig.payload);
          } else {
            await conn.pc.addIceCandidate(new RTCIceCandidate(sig.payload));
          }
        }
      } catch {}
    }
  };

  const applyRoomSnapshot = (snapshot: WatchTogetherRoomSnapshot, bursts: WatchTogetherReactionBurst[] = []) => {
    const prevRoom = get().room;
    // Ignore stale snapshots arriving out of order from parallel POST/poll responses
    const isStaleSnapshot = Boolean(prevRoom && prevRoom.id === snapshot.id && snapshot.eventSeq < prevRoom.eventSeq);
    const myId = get().participantId;

    let addedUnread = 0;
    if (!isStaleSnapshot && prevRoom && prevRoom.id === snapshot.id) {
      const prevIds = new Set(prevRoom.messages.map((m) => m.id));
      addedUnread = snapshot.messages.filter(
        (m) => !prevIds.has(m.id) && m.type === 'text' && !m.deleted && m.senderId !== myId
      ).length;
    }

    const nextBursts = [...get().activeBursts];
    for (const b of bursts) {
      if (b.seq > lastBurstSeq) lastBurstSeq = b.seq;
      if (!nextBursts.some((x) => x.id === b.id)) {
        nextBursts.push(b);
      }
    }
    const cutoff = Date.now() - 4000;
    const prunedBursts = nextBursts.filter((b) => b.createdAt >= cutoff).slice(-16);

    if (isStaleSnapshot) {
      if (bursts.length > 0) {
        set({ activeBursts: prunedBursts });
      }
      return;
    }

    const meInRoom = snapshot.participants.find((p) => p.id === myId);
    const voiceAllowed = snapshot.settings.voiceEnabled;
    if (!voiceAllowed && get().voiceJoined) {
      cleanupVoiceResources();
      set({ voiceJoined: false, voiceMuted: false });
    }

    set((st) => ({
      room: snapshot,
      connectionStatus: 'connected',
      unreadChatCount: st.unreadChatCount + addedUnread,
      activeBursts: prunedBursts,
      voiceJoined: voiceAllowed ? (meInRoom?.voiceJoined ?? st.voiceJoined) : false,
      voiceMuted: voiceAllowed ? (meInRoom?.voiceMuted ?? st.voiceMuted) : false,
    }));

    if (bursts.length > 0) {
      setTimeout(() => {
        const nowCutoff = Date.now() - 3600;
        set((st) => ({
          activeBursts: st.activeBursts.filter((b) => b.createdAt >= nowCutoff),
        }));
      }, 3700);
    }

    if (get().voiceJoined) {
      reconcileVoicePeers(snapshot.participants).catch(() => {});
    }

    // Auto-open or switch media in the player if the room switched media/episode while player is open
    const nextMedia = snapshot.media;
    const mediaKey = nextMedia
      ? `${nextMedia.mediaId}|${nextMedia.season || 0}|${nextMedia.episode || 0}`
      : '';
    if (nextMedia && mediaKey && mediaKey !== lastLoadedMediaKey) {
      const playerOpen = usePlayerStore.getState().isOpen;
      const prevMediaKey = prevRoom?.media
        ? `${prevRoom.media.mediaId}|${prevRoom.media.season || 0}|${prevRoom.media.episode || 0}`
        : '';
      if (playerOpen || (prevRoom && prevMediaKey !== mediaKey)) {
        lastLoadedMediaKey = mediaKey;
        get().openRoomMediaInPlayer(true).catch(() => {});
      }
    }
  };

  const startPollLoop = () => {
    stopPolling();
    const myLoop = ++pollLoopToken;

    get().syncServerClock().catch(() => {});
    clockSyncTimer = setInterval(() => {
      if (pollLoopToken === myLoop && get().room) {
        get().syncServerClock().catch(() => {});
      }
    }, 30_000);

    let backoffMs = 1000;

    const run = async () => {
      while (pollLoopToken === myLoop) {
        const st = get();
        if (!st.room || !st.participantId || !st.token) break;

        pollAbortController = new AbortController();
        const res = await apiFetch<{
          snapshot: WatchTogetherRoomSnapshot;
          reactionBursts: WatchTogetherReactionBurst[];
          signals: WatchTogetherVoiceSignal[];
          serverNowMs: number;
        }>(
          `/api/watch-together/rooms/${encodeURIComponent(st.room.id)}/poll?sinceSeq=${st.room.eventSeq}&sinceBurstSeq=${lastBurstSeq}&timeout=15000`,
          { method: 'GET', signal: pollAbortController.signal }
        );

        if (pollLoopToken !== myLoop) break;

        if (res.ok && res.data?.snapshot) {
          backoffMs = 1000;
          applyRoomSnapshot(res.data.snapshot, res.data.reactionBursts || []);
          if (res.data.signals && res.data.signals.length > 0) {
            handleVoiceSignals(res.data.signals).catch(() => {});
          }
          continue;
        }

        if (res.error === 'aborted') break;

        // If kicked or room permanently closed
        if (res.status === 404 || res.status === 403 || res.status === 401) {
          // Try one seamless reconnect first in case server restarted or connection dropped (never if kicked or closed)
          const curRoom = get().room;
          if (curRoom && res.error !== 'kicked' && res.error !== 'room_not_found' && res.error !== 'room_closed') {
            set({ connectionStatus: 'reconnecting' });
            const rejoin = await apiFetch<{
              snapshot: WatchTogetherRoomSnapshot;
              participantId: string;
              token: string;
            }>('/api/watch-together/rooms/join', {
              method: 'POST',
              body: {
                code: curRoom.code,
                participant: getParticipantIdentity(),
                reconnectToken: get().token,
              },
            });
            if (pollLoopToken !== myLoop) break;
            if (rejoin.ok && rejoin.data?.snapshot) {
              set({ participantId: rejoin.data.participantId, token: rejoin.data.token });
              applyRoomSnapshot(rejoin.data.snapshot);
              backoffMs = 1000;
              continue;
            }
          }

          cleanupVoiceResources();
          stopPolling();
          set({
            room: null,
            participantId: null,
            token: null,
            connectionStatus: 'disconnected',
            voiceJoined: false,
            voiceMuted: false,
            error: res.error || 'disconnected',
          });
          break;
        }

        // Network interruption -> exponential backoff reconnect
        set({ connectionStatus: 'reconnecting' });
        await new Promise((r) => setTimeout(r, backoffMs));
        backoffMs = Math.min(8000, backoffMs * 2);
      }
    };

    run().catch(() => {});
  };

  return {
    serverUrl: readSavedServerUrl(),
    lanShareUrl: '',
    connectionStatus: 'disconnected',
    clockOffsetMs: 0,
    rttMs: 0,
    room: null,
    participantId: null,
    token: null,
    publicRooms: [],
    loadingPublicRooms: false,
    error: null,
    pendingInvite: null,
    pendingMediaForRoom: null,
    notificationsMuted: readSavedNotifMuted(),
    unreadChatCount: 0,
    activeBursts: [],
    localSpeedOverride: null,

    voiceJoined: false,
    voiceMuted: false,
    voiceDeafened: false,
    voiceError: null,
    peerVolumes: {},

    initServerInfo: async () => {
      const saved = readSavedServerUrl();
      let lanShare = '';
      let fallbackBase = saved;

      try {
        if (window.api?.getAudioBridgeInfo) {
          const info = await window.api.getAudioBridgeInfo();
          if (info?.lanUrls?.length) {
            lanShare = info.lanUrls[0];
          }
          if (!fallbackBase && info?.baseUrl) {
            fallbackBase = info.baseUrl;
          }
        }
      } catch {}

      if (!fallbackBase) {
        const syncCfg = useSettingsStore.getState().settings.sync;
        if (syncCfg?.lanHostUrl) {
          fallbackBase = syncCfg.lanHostUrl;
        } else if (isElectronPlatform()) {
          const port = syncCfg?.lanServerPort || 48721;
          fallbackBase = `http://127.0.0.1:${port}`;
        }
      }

      set({
        serverUrl: normalizeBaseUrl(fallbackBase),
        lanShareUrl: normalizeBaseUrl(lanShare || fallbackBase),
      });
    },

    setServerUrl: (url) => {
      const clean = normalizeBaseUrl(url);
      try {
        if (clean) localStorage.setItem(STORAGE_SERVER_URL_KEY, clean);
        else localStorage.removeItem(STORAGE_SERVER_URL_KEY);
      } catch {}
      set({ serverUrl: clean });
    },

    clearError: () => set({ error: null, voiceError: null }),

    setPendingInvite: (invite) => set({ pendingInvite: invite }),

    handleDeepLinkUrl: (rawUrl) => {
      const parsed = parseWatchTogetherInvite(rawUrl);
      if (!parsed) return false;
      if (parsed.serverUrl) {
        get().setServerUrl(parsed.serverUrl);
      }
      set({ pendingInvite: parsed });
      useMediaStore.getState().setPage('watchTogether');
      return true;
    },

    setPendingMediaForRoom: (media) => set({ pendingMediaForRoom: media }),

    fetchPublicRooms: async () => {
      if (!get().serverUrl) {
        await get().initServerInfo();
      }
      if (!get().serverUrl) return;
      set({ loadingPublicRooms: true });
      const res = await apiFetch('/api/watch-together/rooms', { method: 'GET' });
      if (res.ok && Array.isArray(res.rooms)) {
        set({ publicRooms: res.rooms, loadingPublicRooms: false, error: null });
      } else {
        set({ loadingPublicRooms: false });
      }
    },

    syncServerClock: async () => {
      const sentAt = Date.now();
      const res = await apiFetch(`/api/watch-together/time?clientSentAtMs=${sentAt}`, { method: 'GET' });
      const receivedAt = Date.now();
      if (res.ok && typeof res.serverNowMs === 'number') {
        const { offsetMs, rttMs } = computeClockOffset(sentAt, res.serverNowMs, receivedAt);
        set({ clockOffsetMs: offsetMs, rttMs });
      }
    },

    getEstimatedServerNowMs: () => Date.now() + get().clockOffsetMs,

    canControlPlayback: () => {
      const { room, participantId } = get();
      if (!room || !participantId) return false;
      if (room.settings.controlMode === 'everyone') return true;
      return room.hostId === participantId;
    },

    getInviteLink: () => {
      const { room, serverUrl, lanShareUrl } = get();
      if (!room) return '';
      const shareBase =
        serverUrl && !/127\.0\.0\.1|localhost/i.test(serverUrl)
          ? serverUrl
          : lanShareUrl || serverUrl;
      return buildWatchTogetherInviteLink(room.code, shareBase);
    },

    createRoom: async (input) => {
      if (!get().serverUrl) await get().initServerInfo();
      set({ connectionStatus: 'connecting', error: null });
      const res = await apiFetch<{
        snapshot: WatchTogetherRoomSnapshot;
        participantId: string;
        token: string;
      }>('/api/watch-together/rooms', {
        method: 'POST',
        body: {
          ...input,
          host: getParticipantIdentity(),
        },
      });
      if (!res.ok || !res.data?.snapshot) {
        set({ connectionStatus: 'disconnected', error: res.error || 'create_failed' });
        return false;
      }
      lastBurstSeq = 0;
      lastLoadedMediaKey = res.data.snapshot.media
        ? `${res.data.snapshot.media.mediaId}|${res.data.snapshot.media.season || 0}|${res.data.snapshot.media.episode || 0}`
        : '';
      set({
        room: res.data.snapshot,
        participantId: res.data.participantId,
        token: res.data.token,
        connectionStatus: 'connected',
        pendingMediaForRoom: null,
        unreadChatCount: 0,
        error: null,
      });
      startPollLoop();
      return true;
    },

    joinRoom: async ({ code, password, viaInvite, serverUrl }) => {
      if (serverUrl) {
        get().setServerUrl(serverUrl);
      } else if (!get().serverUrl) {
        await get().initServerInfo();
      }
      const cleanCode = normalizeRoomCode(code);
      if (!cleanCode) {
        set({ error: 'invalid_code' });
        return false;
      }
      set({ connectionStatus: 'connecting', error: null });
      const res = await apiFetch<{
        snapshot: WatchTogetherRoomSnapshot;
        participantId: string;
        token: string;
      }>('/api/watch-together/rooms/join', {
        method: 'POST',
        body: {
          code: cleanCode,
          password,
          viaInvite,
          participant: getParticipantIdentity(),
        },
      });
      if (!res.ok || !res.data?.snapshot) {
        set({ connectionStatus: 'disconnected', error: res.error || 'join_failed' });
        return false;
      }
      lastBurstSeq = 0;
      lastLoadedMediaKey = '';
      set({
        room: res.data.snapshot,
        participantId: res.data.participantId,
        token: res.data.token,
        connectionStatus: 'connected',
        pendingInvite: null,
        unreadChatCount: 0,
        error: null,
      });
      startPollLoop();
      return true;
    },

    leaveRoom: async () => {
      const { room } = get();
      stopPolling();
      cleanupVoiceResources();
      if (room) {
        await apiFetch(`/api/watch-together/rooms/${encodeURIComponent(room.id)}/leave`, {
          method: 'POST',
          body: {},
        }).catch(() => {});
      }
      lastBurstSeq = 0;
      lastLoadedMediaKey = '';
      set({
        room: null,
        participantId: null,
        token: null,
        connectionStatus: 'disconnected',
        voiceJoined: false,
        voiceMuted: false,
        voiceDeafened: false,
        activeBursts: [],
        unreadChatCount: 0,
        localSpeedOverride: null,
      });
    },

    updateRoomSettings: async (patch) => {
      const { room } = get();
      if (!room) return false;
      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/settings`,
        { method: 'POST', body: patch }
      );
      if (res.ok && res.data) {
        applyRoomSnapshot(res.data);
        return true;
      }
      set({ error: res.error || 'settings_failed' });
      return false;
    },

    setRoomMedia: async (media, opts) => {
      const { room } = get();
      if (!room) return false;
      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/media`,
        {
          method: 'POST',
          body: {
            media,
            autoPlay: opts?.autoPlay ?? true,
            startPositionSec: opts?.startPositionSec ?? 0,
          },
        }
      );
      if (res.ok && res.data) {
        applyRoomSnapshot(res.data);
        return true;
      }
      set({ error: res.error || 'media_failed' });
      return false;
    },

    emitPlayback: async (patch) => {
      const { room } = get();
      if (!room || !get().canControlPlayback()) return false;
      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/playback`,
        { method: 'POST', body: patch }
      );
      if (res.ok && res.data) {
        applyRoomSnapshot(res.data);
        return true;
      }
      return false;
    },

    reportBuffering: async (buffering) => {
      const { room } = get();
      if (!room) return;
      await apiFetch(`/api/watch-together/rooms/${encodeURIComponent(room.id)}/buffering`, {
        method: 'POST',
        body: { buffering },
      }).catch(() => {});
    },

    openRoomMediaInPlayer: async (force = false) => {
      const { room } = get();
      const media = room?.media;
      if (!room || !media || !window.api) return;

      const mediaKey = `${media.mediaId}|${media.season || 0}|${media.episode || 0}`;
      const player = usePlayerStore.getState();
      if (
        !force &&
        player.isOpen &&
        player.mediaDetails?.id === media.mediaId &&
        (player.seasonId || 0) === (media.season || 0) &&
        (player.episodeId || 0) === (media.episode || 0)
      ) {
        return;
      }

      lastLoadedMediaKey = mediaKey;
      try {
        const details = await window.api.getDetails(media.url || media.mediaId, {
          id: media.mediaId,
          title: media.title,
          origTitle: media.origTitle,
          poster: media.poster,
          year: media.year,
          type: media.type,
          url: media.url,
        });
        if (!details) return;

        // Each participant keeps their own individual voiceover preference!
        const uiLanguage = useSettingsStore.getState().settings.language || 'ru';
        const matchedHistory = resolveRememberedVoiceover(details, useMediaStore.getState().watchHistory);
        const preferredTranslatorId = selectPreferredTranslatorId(details.translators, uiLanguage, {
          currentTranslatorId: details.currentTranslatorId,
          type: details.type,
          country: details.country,
          savedTranslatorId: matchedHistory?.translatorId,
          savedTranslatorName: matchedHistory?.translatorName,
        });

        const expectedPos = getExpectedPlaybackPosition(room.playback, get().getEstimatedServerNowMs());
        const targetSeason = media.season ?? details.seasons?.[0]?.id;
        const targetEpisode = media.episode ?? details.seasons?.[0]?.episodes?.[0]?.episodeId;

        await usePlayerStore.getState().openPlayer({
          details,
          translatorId: preferredTranslatorId,
          seasonId: details.seasons?.length ? targetSeason : undefined,
          episodeId: details.seasons?.length ? targetEpisode : undefined,
          startTime: expectedPos,
          silentResume: true,
        });
      } catch (err: any) {
        set({ error: err?.message || 'open_media_failed' });
      }
    },

    sendMessage: async (text) => {
      const { room } = get();
      if (!room || !text.trim()) return false;
      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/chat`,
        { method: 'POST', body: { text } }
      );
      if (res.ok && res.data) {
        applyRoomSnapshot(res.data);
        return true;
      }
      return false;
    },

    deleteMessage: async (messageId) => {
      const { room } = get();
      if (!room) return false;
      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/chat-delete`,
        { method: 'POST', body: { messageId } }
      );
      if (res.ok && res.data) {
        applyRoomSnapshot(res.data);
        return true;
      }
      return false;
    },

    toggleMessageReaction: async (messageId, emoji) => {
      const { room } = get();
      if (!room) return false;
      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/chat-react`,
        { method: 'POST', body: { messageId, emoji } }
      );
      if (res.ok && res.data) {
        applyRoomSnapshot(res.data);
        return true;
      }
      return false;
    },

    sendReactionBurst: async (emoji) => {
      const { room } = get();
      if (!room) return;
      await apiFetch(`/api/watch-together/rooms/${encodeURIComponent(room.id)}/reaction`, {
        method: 'POST',
        body: { emoji },
      }).catch(() => {});
    },

    toggleNotificationsMuted: () => {
      const next = !get().notificationsMuted;
      try {
        localStorage.setItem(STORAGE_NOTIF_MUTED_KEY, next ? '1' : '0');
      } catch {}
      set({ notificationsMuted: next });
    },

    markChatRead: () => set({ unreadChatCount: 0 }),

    setLocalSpeedOverride: (speed) => set({ localSpeedOverride: speed }),

    addToQueue: async (media) => {
      const { room } = get();
      if (!room) return false;
      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/queue-add`,
        { method: 'POST', body: { media } }
      );
      if (res.ok && res.data) {
        applyRoomSnapshot(res.data);
        return true;
      }
      return false;
    },

    toggleQueueVote: async (queueItemId) => {
      const { room } = get();
      if (!room) return false;
      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/queue-vote`,
        { method: 'POST', body: { queueItemId } }
      );
      if (res.ok && res.data) {
        applyRoomSnapshot(res.data);
        return true;
      }
      return false;
    },

    removeFromQueue: async (queueItemId) => {
      const { room } = get();
      if (!room) return false;
      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/queue-remove`,
        { method: 'POST', body: { queueItemId } }
      );
      if (res.ok && res.data) {
        applyRoomSnapshot(res.data);
        return true;
      }
      return false;
    },

    playFromQueue: async (queueItemId) => {
      const { room } = get();
      if (!room) return false;
      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/queue-play`,
        { method: 'POST', body: { queueItemId } }
      );
      if (res.ok && res.data) {
        applyRoomSnapshot(res.data);
        return true;
      }
      return false;
    },

    kickParticipant: async (targetId) => {
      const { room } = get();
      if (!room) return false;
      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/kick`,
        { method: 'POST', body: { targetId } }
      );
      if (res.ok && res.data) {
        applyRoomSnapshot(res.data);
        return true;
      }
      return false;
    },

    transferHost: async (targetId) => {
      const { room } = get();
      if (!room) return false;
      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/transfer-host`,
        { method: 'POST', body: { targetId } }
      );
      if (res.ok && res.data) {
        applyRoomSnapshot(res.data);
        return true;
      }
      return false;
    },

    joinVoice: async () => {
      const { room, voiceJoined } = get();
      if (!room || !room.settings.voiceEnabled) {
        set({ voiceError: 'voice_disabled' });
        return false;
      }
      if (voiceJoined && localMicStream) {
        return true;
      }
      set({ voiceError: null });
      // Create/resume AudioContext synchronously inside user gesture for Android WebView compatibility
      try {
        if (!voiceAudioCtx && typeof AudioContext !== 'undefined') {
          voiceAudioCtx = new AudioContext();
        }
        if (voiceAudioCtx && voiceAudioCtx.state === 'suspended') {
          voiceAudioCtx.resume().catch(() => {});
        }
      } catch {}
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          set({ voiceError: 'mic_unavailable' });
          return false;
        }
        if (localMicStream) {
          localMicStream.getTracks().forEach((tr) => {
            try {
              tr.stop();
            } catch {}
          });
          localMicStream = null;
        }
        localMicStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
      } catch (err: any) {
        set({ voiceError: err?.message || 'mic_permission_denied' });
        return false;
      }

      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/voice-state`,
        { method: 'POST', body: { voiceJoined: true, voiceMuted: false } }
      );
      if (!res.ok || !res.data) {
        cleanupVoiceResources();
        set({ voiceError: res.error || 'voice_join_failed' });
        return false;
      }

      set({ voiceJoined: true, voiceMuted: false, voiceError: null });
      applyRoomSnapshot(res.data);
      return true;
    },

    leaveVoice: async () => {
      const { room } = get();
      cleanupVoiceResources();
      set({ voiceJoined: false, voiceMuted: false, voiceDeafened: false });
      if (room) {
        const res = await apiFetch<WatchTogetherRoomSnapshot>(
          `/api/watch-together/rooms/${encodeURIComponent(room.id)}/voice-state`,
          { method: 'POST', body: { voiceJoined: false, voiceMuted: false } }
        );
        if (res.ok && res.data) applyRoomSnapshot(res.data);
      }
    },

    toggleVoiceMute: async () => {
      const { room, voiceJoined, voiceMuted } = get();
      if (!room || !voiceJoined) return;
      const nextMuted = !voiceMuted;
      if (localMicStream) {
        localMicStream.getAudioTracks().forEach((tr) => {
          tr.enabled = !nextMuted;
        });
      }
      set({ voiceMuted: nextMuted });
      const res = await apiFetch<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/voice-state`,
        { method: 'POST', body: { voiceJoined: true, voiceMuted: nextMuted } }
      );
      if (res.ok && res.data) applyRoomSnapshot(res.data);
    },

    toggleVoiceDeafen: () => {
      const next = !get().voiceDeafened;
      set({ voiceDeafened: next });
      for (const [peerId, conn] of voicePeers.entries()) {
        applyPeerAudioVolume(peerId, conn);
      }
    },

    setPeerVolume: (peerId, volume) => {
      const clamped = Math.max(0, Math.min(2, Number(volume) || 0));
      set((st) => ({
        peerVolumes: { ...st.peerVolumes, [peerId]: clamped },
      }));
      const conn = voicePeers.get(peerId);
      if (conn) applyPeerAudioVolume(peerId, conn);
    },
  };
});
