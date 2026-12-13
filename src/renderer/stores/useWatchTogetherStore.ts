import { create } from 'zustand';
import {
  WATCH_TOGETHER_CLOUD_BROKERS,
  WatchTogetherControlMode,
  WatchTogetherInvite,
  WatchTogetherMedia,
  WatchTogetherParticipant,
  WatchTogetherPublicRoomSummary,
  WatchTogetherReactionBurst,
  WatchTogetherRoomSettings,
  WatchTogetherRoomSnapshot,
  WatchTogetherVoiceInputMode,
  WatchTogetherVoiceSignal,
  buildWatchTogetherInviteLink,
  computeAudioRmsLevel,
  computeClockOffset,
  getExpectedPlaybackPosition,
  normalizeRoomCode,
  normalizeWatchTogetherServerUrl,
  parseWatchTogetherInvite,
} from '../../shared/watchTogether';
import { WatchTogetherHub } from '../../shared/watchTogetherHub';
import { MqttWsClient } from '../../shared/mqttWsClient';
import { DEFAULT_SYNC_PORT } from '../../shared/sync';
import { isAndroidPlatform, isElectronPlatform } from '../../shared/platform';
import { useSettingsStore } from './useSettingsStore';
import { usePlayerStore } from './usePlayerStore';
import { useMediaStore } from './useMediaStore';
import { selectPreferredTranslatorId, resolveRememberedVoiceover } from '../../shared/utils';

const STORAGE_SERVER_URL_KEY = 'hdrezka_wt_server_url';
const STORAGE_MODE_KEY = 'hdrezka_wt_mode';
const STORAGE_NICKNAME_KEY = 'hdrezka_wt_nickname';
const STORAGE_NOTIF_MUTED_KEY = 'hdrezka_wt_notif_muted';
const STORAGE_VOICE_MODE_KEY = 'hdrezka_wt_voice_mode';
const STORAGE_PTT_KEY = 'hdrezka_wt_ptt_key';
const STORAGE_AUTO_DUCKING_KEY = 'hdrezka_wt_auto_ducking';
const STORAGE_PEER_VOLUMES_KEY = 'hdrezka_wt_peer_volumes';
const CLOUD_TOPIC_PREFIX = 'hdrezka/wt/v1';
const CLOUD_LOBBY_TTL_MS = 75_000;
const VOICE_ACTIVITY_THRESHOLD = 0.025;
const VOICE_ACTIVITY_HOLD_MS = 700;

export type WatchTogetherConnectionMode = 'cloud' | 'custom';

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
  analyserNode: AnalyserNode | null;
  analyserBuffer: Uint8Array<ArrayBuffer> | null;
  lastSpokeAt: number;
  pendingIceCandidates: RTCIceCandidateInit[];
}

// Runtime WebRTC, polling & Cloud MQTT singletons (kept outside reactive Zustand state)
let pollAbortController: AbortController | null = null;
let pollLoopToken = 0;
let clockSyncTimer: ReturnType<typeof setInterval> | null = null;
let voiceActivityTimer: ReturnType<typeof setInterval> | null = null;
let localMicStream: MediaStream | null = null;
let voiceAudioCtx: AudioContext | null = null;
const voicePeers = new Map<string, PeerVoiceConnection>();
let lastBurstSeq = 0;
let lastLoadedMediaKey = '';

let cloudClient: MqttWsClient | null = null;
let cloudHostHub: WatchTogetherHub | null = null;
let cloudRole: 'host' | 'guest' | null = null;
let cloudRoomCode: string | null = null;
let cloudMyPeerId: string | null = null;
let cloudHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
const cloudLobbies = new Map<string, WatchTogetherPublicRoomSummary & { updatedAt: number }>();
const cloudPendingRpcs = new Map<string, { resolve: (res: any) => void; timer: ReturnType<typeof setTimeout> }>();

function readSavedMode(): WatchTogetherConnectionMode {
  try {
    return localStorage.getItem(STORAGE_MODE_KEY) === 'custom' ? 'custom' : 'cloud';
  } catch {
    return 'cloud';
  }
}

function readSavedNickname(): string {
  try {
    return (localStorage.getItem(STORAGE_NICKNAME_KEY) || '').trim().slice(0, 32);
  } catch {
    return '';
  }
}

function readSavedServerUrl(): string {
  try {
    return normalizeWatchTogetherServerUrl(localStorage.getItem(STORAGE_SERVER_URL_KEY) || '');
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

function readSavedVoiceMode(): WatchTogetherVoiceInputMode {
  try {
    return localStorage.getItem(STORAGE_VOICE_MODE_KEY) === 'ptt' ? 'ptt' : 'always';
  } catch {
    return 'always';
  }
}

function readSavedPttKey(): string {
  try {
    return (localStorage.getItem(STORAGE_PTT_KEY) || '').trim() || 'KeyV';
  } catch {
    return 'KeyV';
  }
}

function readSavedAutoDucking(): boolean {
  try {
    return localStorage.getItem(STORAGE_AUTO_DUCKING_KEY) !== '0';
  } catch {
    return true;
  }
}

function readSavedPeerVolumes(): Record<string, number> {
  try {
    const raw = localStorage.getItem(STORAGE_PEER_VOLUMES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isFinite(n)) clean[k] = Math.max(0, Math.min(2, n));
    }
    return clean;
  } catch {
    return {};
  }
}

function normalizeBaseUrl(raw: string): string {
  return normalizeWatchTogetherServerUrl(raw);
}

function lobbyTopic(code: string): string {
  return `${CLOUD_TOPIC_PREFIX}/lobbies/${code}`;
}

function stateTopic(code: string): string {
  return `${CLOUD_TOPIC_PREFIX}/rooms/${code}/state`;
}

function cmdTopic(code: string): string {
  return `${CLOUD_TOPIC_PREFIX}/rooms/${code}/cmd`;
}

function peerTopic(code: string, peerId: string): string {
  return `${CLOUD_TOPIC_PREFIX}/rooms/${code}/peer/${peerId}`;
}

function getParticipantIdentity() {
  const { activeProfile, settings } = useSettingsStore.getState();
  const customNickname = (useWatchTogetherStore.getState().nickname || '').trim().slice(0, 32);
  const deviceId = settings.sync?.deviceId || 'device_local';
  const name =
    customNickname ||
    activeProfile?.name ||
    settings.sync?.deviceName ||
    (isAndroidPlatform() ? 'Android' : 'Windows PC');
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

function stopVoiceActivityMonitor(): void {
  if (voiceActivityTimer) {
    clearInterval(voiceActivityTimer);
    voiceActivityTimer = null;
  }
}

function cleanupVoiceResources(): void {
  stopVoiceActivityMonitor();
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
      conn.analyserNode?.disconnect();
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
  connectionMode: WatchTogetherConnectionMode;
  cloudBrokerUrl: string;
  nickname: string;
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
  voiceInputMode: WatchTogetherVoiceInputMode;
  pttKey: string;
  pttActive: boolean;
  autoDuckingEnabled: boolean;
  speakingPeerIds: string[];

  // Actions
  initServerInfo: () => Promise<void>;
  setConnectionMode: (mode: WatchTogetherConnectionMode) => void;
  setNickname: (name: string) => void;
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
  muteParticipant: (targetId: string, muted: boolean) => Promise<boolean>;
  transferHost: (targetId: string) => Promise<boolean>;

  // Voice chat actions
  joinVoice: () => Promise<boolean>;
  leaveVoice: () => Promise<void>;
  toggleVoiceMute: () => Promise<void>;
  toggleVoiceDeafen: () => void;
  setPeerVolume: (peerId: string, volume: number) => void;
  setVoiceInputMode: (mode: WatchTogetherVoiceInputMode) => Promise<void>;
  setPttKey: (code: string) => void;
  setPttActive: (active: boolean) => void;
  setAutoDuckingEnabled: (enabled: boolean) => void;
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

  const isSelfHostMuted = (): boolean => {
    const { room, participantId } = get();
    if (!room || !participantId) return false;
    return Boolean(room.participants.find((p) => p.id === participantId)?.hostMuted);
  };

  const syncLocalMicTrack = (override?: {
    voiceJoined?: boolean;
    voiceMuted?: boolean;
    voiceInputMode?: WatchTogetherVoiceInputMode;
    pttActive?: boolean;
    hostMuted?: boolean;
  }): boolean => {
    const st = get();
    const joined = override?.voiceJoined ?? st.voiceJoined;
    const muted = override?.voiceMuted ?? st.voiceMuted;
    const mode = override?.voiceInputMode ?? st.voiceInputMode;
    const ptt = override?.pttActive ?? st.pttActive;
    const hostMuted = override?.hostMuted ?? isSelfHostMuted();
    const shouldTransmit = joined && !hostMuted && (mode === 'always' ? !muted : ptt);
    if (localMicStream) {
      localMicStream.getAudioTracks().forEach((tr) => {
        tr.enabled = shouldTransmit;
      });
    }
    return shouldTransmit;
  };

  const startVoiceActivityMonitor = () => {
    if (voiceActivityTimer) return;
    voiceActivityTimer = setInterval(() => {
      if (voicePeers.size === 0) {
        stopVoiceActivityMonitor();
        if (get().speakingPeerIds.length > 0) set({ speakingPeerIds: [] });
        return;
      }
      const { voiceDeafened, room, speakingPeerIds: prevSpeaking } = get();
      const now = Date.now();
      const nextSpeaking: string[] = [];

      for (const [peerId, conn] of voicePeers.entries()) {
        if (voiceDeafened) continue;
        const peer = room?.participants.find((p) => p.id === peerId);
        if (peer?.hostMuted) continue;
        if (conn.analyserNode && conn.analyserBuffer) {
          conn.analyserNode.getByteTimeDomainData(conn.analyserBuffer);
          const rms = computeAudioRmsLevel(conn.analyserBuffer);
          if (rms >= VOICE_ACTIVITY_THRESHOLD) {
            conn.lastSpokeAt = now;
          }
          if (now - conn.lastSpokeAt <= VOICE_ACTIVITY_HOLD_MS) {
            nextSpeaking.push(peerId);
          }
        }
      }

      nextSpeaking.sort();
      const changed =
        nextSpeaking.length !== prevSpeaking.length ||
        nextSpeaking.some((id, idx) => id !== prevSpeaking[idx]);
      if (changed) {
        set({ speakingPeerIds: nextSpeaking });
      }
    }, 100);
  };

  const applyPeerAudioVolume = (peerId: string, conn: PeerVoiceConnection) => {
    const { voiceDeafened, peerVolumes, room } = get();
    const peerHostMuted = Boolean(room?.participants.find((p) => p.id === peerId)?.hostMuted);
    const vol = voiceDeafened || peerHostMuted ? 0 : (peerVolumes[peerId] ?? 1);
    if (voiceAudioCtx && voiceAudioCtx.state === 'suspended' && vol > 0) {
      voiceAudioCtx.resume().catch(() => {});
    }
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
      conn.analyserNode?.disconnect();
    } catch {}
    voicePeers.delete(peerId);
    if (voicePeers.size === 0) {
      stopVoiceActivityMonitor();
      if (get().speakingPeerIds.length > 0) set({ speakingPeerIds: [] });
    } else if (get().speakingPeerIds.includes(peerId)) {
      set((st) => ({ speakingPeerIds: st.speakingPeerIds.filter((id) => id !== peerId) }));
    }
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
      analyserNode: null,
      analyserBuffer: null,
      lastSpokeAt: 0,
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
      runRoomAction(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/voice-signal`,
        'voice_signal',
        { toId: peerId, kind: 'ice', payload: ev.candidate.toJSON() }
      ).catch(() => {});
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams?.[0] || new MediaStream([ev.track]);
      // Clean up any prior nodes if peer renegotiated tracks
      try {
        conn.sourceNode?.disconnect();
        conn.gainNode?.disconnect();
        conn.analyserNode?.disconnect();
        if (conn.audioEl) {
          conn.audioEl.srcObject = null;
          conn.audioEl.pause();
        }
      } catch {}
      conn.sourceNode = null;
      conn.gainNode = null;
      conn.analyserNode = null;
      conn.analyserBuffer = null;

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
          const analyser = voiceAudioCtx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.6;
          src.connect(gain);
          gain.connect(voiceAudioCtx.destination);
          gain.connect(analyser);
          conn.sourceNode = src;
          conn.gainNode = gain;
          conn.analyserNode = analyser;
          conn.analyserBuffer = new Uint8Array(analyser.fftSize);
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
      startVoiceActivityMonitor();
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
          await runRoomAction(
            `/api/watch-together/rooms/${encodeURIComponent(room.id)}/voice-signal`,
            'voice_signal',
            { toId: peerId, kind: 'offer', payload: offer }
          );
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
          await runRoomAction(
            `/api/watch-together/rooms/${encodeURIComponent(room.id)}/voice-signal`,
            'voice_signal',
            { toId: sig.fromId, kind: 'answer', payload: answer }
          );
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
      set({ voiceJoined: false, voiceMuted: false, pttActive: false, speakingPeerIds: [] });
    }

    const hostMutedSelf = Boolean(meInRoom?.hostMuted);
    set((st) => ({
      room: snapshot,
      connectionStatus: 'connected',
      unreadChatCount: st.unreadChatCount + addedUnread,
      activeBursts: prunedBursts,
      voiceJoined: voiceAllowed ? (meInRoom?.voiceJoined ?? st.voiceJoined) : false,
      voiceMuted: voiceAllowed
        ? hostMutedSelf
          ? true
          : st.voiceInputMode === 'ptt'
            ? !st.pttActive
            : (meInRoom?.voiceMuted ?? st.voiceMuted)
        : false,
      pttActive: hostMutedSelf || !voiceAllowed ? false : st.pttActive,
    }));

    // Enforce hostMuted immediately on local mic track & remote peer audio gains
    syncLocalMicTrack({ hostMuted: hostMutedSelf });
    for (const [peerId, conn] of voicePeers.entries()) {
      applyPeerAudioVolume(peerId, conn);
    }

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
            pttActive: false,
            speakingPeerIds: [],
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

  const stopCloudHeartbeat = () => {
    if (cloudHeartbeatTimer) {
      clearInterval(cloudHeartbeatTimer);
      cloudHeartbeatTimer = null;
    }
  };

  const clearPendingCloudRpcs = () => {
    for (const [, pending] of cloudPendingRpcs.entries()) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: 'aborted' });
    }
    cloudPendingRpcs.clear();
  };

  const refreshPublicRoomsFromMap = () => {
    const cutoff = Date.now() - CLOUD_LOBBY_TTL_MS;
    const list: WatchTogetherPublicRoomSummary[] = [];
    for (const [code, item] of cloudLobbies.entries()) {
      if (item.updatedAt < cutoff) {
        cloudLobbies.delete(code);
        continue;
      }
      const { updatedAt: _ts, ...summary } = item;
      list.push(summary);
    }
    list.sort((a, b) => b.participantCount - a.participantCount);
    set({ publicRooms: list });
  };

  const publishLobbySummary = (client: MqttWsClient | null, snapshot: WatchTogetherRoomSnapshot) => {
    if (!client?.isConnected()) return;
    const topic = lobbyTopic(snapshot.code);
    if (!snapshot.settings.isPublic) {
      client.publish(topic, '', { retain: true });
      cloudLobbies.delete(snapshot.code);
      refreshPublicRoomsFromMap();
      return;
    }
    const host = snapshot.participants.find((p) => p.id === snapshot.hostId);
    const summary: WatchTogetherPublicRoomSummary & { updatedAt: number } = {
      id: snapshot.id,
      code: snapshot.code,
      name: snapshot.settings.name,
      hostName: host?.name || 'Host',
      hasPassword: snapshot.settings.hasPassword,
      participantCount: snapshot.participants.length,
      maxParticipants: snapshot.settings.maxParticipants,
      controlMode: snapshot.settings.controlMode,
      voiceEnabled: snapshot.settings.voiceEnabled,
      media: snapshot.media,
      isPlaying: snapshot.playback.isPlaying,
      createdAt: snapshot.createdAt,
      updatedAt: Date.now(),
    };
    cloudLobbies.set(snapshot.code, summary);
    client.publish(topic, JSON.stringify(summary), { retain: true });
    refreshPublicRoomsFromMap();
  };

  const broadcastHostSnapshot = (
    snapshot: WatchTogetherRoomSnapshot,
    bursts: WatchTogetherReactionBurst[] = []
  ) => {
    if (!cloudClient?.isConnected()) return;
    cloudClient.publish(
      stateTopic(snapshot.code),
      JSON.stringify({
        op: 'snapshot',
        snapshot,
        bursts,
        serverNowMs: Date.now(),
      })
    );
    publishLobbySummary(cloudClient, snapshot);
  };

  const cleanupCloudRoom = (opts?: { notifyClosed?: boolean }) => {
    stopCloudHeartbeat();
    clearPendingCloudRpcs();
    const code = cloudRoomCode;
    const role = cloudRole;
    const peerId = cloudMyPeerId;

    if (cloudClient?.isConnected() && code) {
      if (role === 'host') {
        if (opts?.notifyClosed) {
          cloudClient.publish(stateTopic(code), JSON.stringify({ op: 'room_closed' }));
        }
        cloudClient.publish(lobbyTopic(code), '', { retain: true });
        cloudClient.unsubscribe(cmdTopic(code));
      } else if (role === 'guest') {
        cloudClient.unsubscribe(stateTopic(code));
        if (peerId) cloudClient.unsubscribe(peerTopic(code, peerId));
      }
    }

    if (cloudHostHub) {
      cloudHostHub.reset();
      cloudHostHub = null;
    }
    cloudRole = null;
    cloudRoomCode = null;
    cloudMyPeerId = null;
  };

  const handleCloudHostRpc = (code: string, msg: any) => {
    if (!cloudHostHub || cloudRole !== 'host' || code !== cloudRoomCode) return;
    const curRoom = get().room;
    if (!curRoom) return;
    const op = String(msg?.op || '');
    const reqId = typeof msg?.reqId === 'string' ? msg.reqId : '';
    const body = msg?.body || {};
    const auth = msg?.auth || {};
    const replyPeerId = String(auth?.participantId || body?.replyPeerId || '');

    const result = cloudHostHub.dispatchRpc(curRoom.id, op, body, auth);
    if (reqId && replyPeerId && cloudClient?.isConnected()) {
      cloudClient.publish(peerTopic(code, replyPeerId), JSON.stringify({ op: 'rpc_res', reqId, result }));
    }

    if (!result.ok) return;

    if (op === 'voice_signal' || op === 'voice-signal') {
      const sig = result.data as WatchTogetherVoiceSignal | undefined;
      if (sig) {
        if (sig.toId === get().participantId) {
          handleVoiceSignals([sig]).catch(() => {});
        } else if (cloudClient?.isConnected()) {
          cloudClient.publish(peerTopic(code, sig.toId), JSON.stringify({ op: 'signal', signal: sig }));
        }
      }
      return;
    }

    if (op === 'kick' && body?.targetId && cloudClient?.isConnected()) {
      cloudClient.publish(peerTopic(code, String(body.targetId)), JSON.stringify({ op: 'kicked', error: 'kicked' }));
    }

    if (op === 'time' || op === 'heartbeat' || op === 'snapshot') return;

    const latestSnap =
      op === 'join'
        ? result.data?.snapshot
        : op === 'leave' || op === 'reaction'
          ? cloudHostHub.getRoomSnapshot(curRoom.id, get().participantId || '', get().token || '').data
          : (result.data as WatchTogetherRoomSnapshot | undefined);

    if (latestSnap) {
      const bursts = op === 'reaction' && result.data ? [result.data as WatchTogetherReactionBurst] : [];
      applyRoomSnapshot(latestSnap, bursts);
      broadcastHostSnapshot(latestSnap, bursts);
    }
  };

  const ensureCloudClient = async (opts?: {
    preferredUrl?: string;
    forceReconnect?: boolean;
    will?: { topic: string; payload: string; retain?: boolean };
  }): Promise<MqttWsClient> => {
    if (cloudClient?.isConnected() && !opts?.forceReconnect && !opts?.will) {
      return cloudClient;
    }
    if (cloudClient) {
      cloudClient.disconnect();
      cloudClient = null;
    }
    const client = new MqttWsClient();
    const urls = opts?.preferredUrl
      ? [opts.preferredUrl, ...WATCH_TOGETHER_CLOUD_BROKERS.filter((u) => u !== opts.preferredUrl)]
      : [...WATCH_TOGETHER_CLOUD_BROKERS];

    client.onMessage((topic, payload) => {
      if (topic.startsWith(`${CLOUD_TOPIC_PREFIX}/lobbies/`)) {
        const code = topic.slice(`${CLOUD_TOPIC_PREFIX}/lobbies/`.length);
        if (!payload) {
          cloudLobbies.delete(code);
        } else {
          try {
            const parsed = JSON.parse(payload);
            if (parsed && parsed.code) {
              cloudLobbies.set(code, parsed);
            }
          } catch {}
        }
        refreshPublicRoomsFromMap();
        return;
      }

      if (!cloudRoomCode) return;
      let msg: any;
      try {
        msg = JSON.parse(payload);
      } catch {
        return;
      }

      if (topic === cmdTopic(cloudRoomCode) && cloudRole === 'host') {
        handleCloudHostRpc(cloudRoomCode, msg);
        return;
      }

      if (topic === stateTopic(cloudRoomCode) && cloudRole === 'guest') {
        if (msg?.op === 'snapshot' && msg.snapshot) {
          applyRoomSnapshot(msg.snapshot, msg.bursts || []);
        } else if (msg?.op === 'room_closed') {
          cleanupVoiceResources();
          cleanupCloudRoom();
          set({
            room: null,
            participantId: null,
            token: null,
            connectionStatus: 'disconnected',
            voiceJoined: false,
            voiceMuted: false,
            pttActive: false,
            speakingPeerIds: [],
            error: 'room_closed',
          });
        }
        return;
      }

      if (cloudMyPeerId && topic === peerTopic(cloudRoomCode, cloudMyPeerId)) {
        if (msg?.op === 'rpc_res' && msg.reqId && cloudPendingRpcs.has(msg.reqId)) {
          const pending = cloudPendingRpcs.get(msg.reqId)!;
          clearTimeout(pending.timer);
          cloudPendingRpcs.delete(msg.reqId);
          pending.resolve(msg.result || { ok: false, error: 'invalid_response' });
        } else if (msg?.op === 'signal' && msg.signal) {
          handleVoiceSignals([msg.signal]).catch(() => {});
        } else if (msg?.op === 'kicked') {
          cleanupVoiceResources();
          cleanupCloudRoom();
          set({
            room: null,
            participantId: null,
            token: null,
            connectionStatus: 'disconnected',
            voiceJoined: false,
            voiceMuted: false,
            pttActive: false,
            speakingPeerIds: [],
            error: 'kicked',
          });
        }
      }
    });

    client.onClose(() => {
      if (cloudClient === client && get().room && cloudRole === 'guest') {
        set({ connectionStatus: 'reconnecting' });
      }
    });

    const connectedUrl = await client.connect(urls, {
      keepAliveSec: 25,
      will: opts?.will,
      timeoutMs: 6500,
    });
    cloudClient = client;
    set({ cloudBrokerUrl: connectedUrl });
    return client;
  };

  const sendCloudRpc = async <T = any>(
    code: string,
    op: string,
    body: any,
    opts?: { replyPeerId?: string; timeoutMs?: number }
  ): Promise<{ ok: boolean; status?: number; error?: string; data?: T; serverNowMs?: number }> => {
    if (!cloudClient?.isConnected()) {
      return { ok: false, error: 'cloud_disconnected' };
    }
    const { participantId, token } = get();
    const replyPeerId = opts?.replyPeerId || participantId || '';
    const reqId = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        cloudPendingRpcs.delete(reqId);
        resolve({ ok: false, error: op === 'join' ? 'room_not_found' : 'timeout' });
      }, opts?.timeoutMs ?? 8000);

      cloudPendingRpcs.set(reqId, { resolve, timer });
      const sent = cloudClient!.publish(
        cmdTopic(code),
        JSON.stringify({
          reqId,
          op,
          body: { ...body, replyPeerId },
          auth: { participantId, token },
        })
      );
      if (!sent) {
        clearTimeout(timer);
        cloudPendingRpcs.delete(reqId);
        resolve({ ok: false, error: 'cloud_send_failed' });
      }
    });
  };

  const runRoomAction = async <T = any>(
    httpPath: string,
    rpcOp: string,
    body: any
  ): Promise<{ ok: boolean; status?: number; error?: string; data?: T; serverNowMs?: number }> => {
    const { room, participantId, token } = get();
    if (!room) return { ok: false, error: 'no_room' };

    if (cloudRole === 'host' && cloudHostHub) {
      const res = cloudHostHub.dispatchRpc(room.id, rpcOp, body, {
        participantId: participantId || '',
        token: token || '',
      });
      if (res.ok) {
        if (rpcOp === 'voice_signal' || rpcOp === 'voice-signal') {
          const sig = res.data as WatchTogetherVoiceSignal | undefined;
          if (sig && cloudClient?.isConnected()) {
            cloudClient.publish(peerTopic(room.code, sig.toId), JSON.stringify({ op: 'signal', signal: sig }));
          }
        } else if (rpcOp === 'kick' && body?.targetId && cloudClient?.isConnected()) {
          cloudClient.publish(
            peerTopic(room.code, String(body.targetId)),
            JSON.stringify({ op: 'kicked', error: 'kicked' })
          );
          const snap = cloudHostHub.getRoomSnapshot(room.id, participantId || '', token || '').data;
          if (snap) broadcastHostSnapshot(snap);
        } else if (rpcOp === 'reaction' && res.data) {
          const snap = cloudHostHub.getRoomSnapshot(room.id, participantId || '', token || '').data;
          if (snap) {
            applyRoomSnapshot(snap, [res.data]);
            broadcastHostSnapshot(snap, [res.data]);
          }
        } else if (res.data && typeof res.data === 'object' && 'eventSeq' in res.data) {
          broadcastHostSnapshot(res.data as WatchTogetherRoomSnapshot);
        }
      }
      return res;
    }

    if (cloudRole === 'guest' && cloudRoomCode) {
      return sendCloudRpc<T>(cloudRoomCode, rpcOp, body);
    }

    return apiFetch<T>(httpPath, { method: 'POST', body });
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => {
      if (cloudRole === 'host') {
        cleanupCloudRoom({ notifyClosed: true });
      }
    });
  }

  return {
    connectionMode: readSavedMode(),
    cloudBrokerUrl: WATCH_TOGETHER_CLOUD_BROKERS[0],
    nickname: readSavedNickname(),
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
    peerVolumes: readSavedPeerVolumes(),
    voiceInputMode: readSavedVoiceMode(),
    pttKey: readSavedPttKey(),
    pttActive: false,
    autoDuckingEnabled: readSavedAutoDucking(),
    speakingPeerIds: [],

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
          const port = syncCfg?.lanServerPort || DEFAULT_SYNC_PORT;
          fallbackBase = `http://127.0.0.1:${port}`;
        }
      }

      set({
        serverUrl: normalizeBaseUrl(fallbackBase),
        lanShareUrl: normalizeBaseUrl(lanShare || fallbackBase),
      });
    },

    setConnectionMode: (mode) => {
      try {
        localStorage.setItem(STORAGE_MODE_KEY, mode);
      } catch {}
      set({ connectionMode: mode, error: null });
    },

    setNickname: (name) => {
      const clean = String(name || '').slice(0, 32);
      try {
        if (clean.trim()) localStorage.setItem(STORAGE_NICKNAME_KEY, clean.trim());
        else localStorage.removeItem(STORAGE_NICKNAME_KEY);
      } catch {}
      set({ nickname: clean });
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
        if (/^https?:\/\//i.test(parsed.serverUrl)) {
          get().setConnectionMode('custom');
          get().setServerUrl(parsed.serverUrl);
        } else if (/^wss?:\/\//i.test(parsed.serverUrl)) {
          get().setConnectionMode('cloud');
        }
      }
      set({ pendingInvite: parsed });
      useMediaStore.getState().setPage('watchTogether');
      return true;
    },

    setPendingMediaForRoom: (media) => set({ pendingMediaForRoom: media }),

    fetchPublicRooms: async () => {
      if (get().connectionMode === 'cloud') {
        set({ loadingPublicRooms: true, error: null });
        try {
          const client = await ensureCloudClient();
          client.subscribe(`${CLOUD_TOPIC_PREFIX}/lobbies/+`);
          refreshPublicRoomsFromMap();
          await new Promise((r) => setTimeout(r, 700));
          refreshPublicRoomsFromMap();
          set({ loadingPublicRooms: false });
        } catch (err: any) {
          set({ loadingPublicRooms: false, error: err?.message || 'cloud_connect_failed' });
        }
        return;
      }

      if (!get().serverUrl) {
        await get().initServerInfo();
      }
      if (!get().serverUrl) return;
      set({ loadingPublicRooms: true });
      const res = await apiFetch('/api/watch-together/rooms', { method: 'GET' });
      if (res.ok && Array.isArray(res.rooms)) {
        set({ publicRooms: res.rooms, loadingPublicRooms: false, error: null });
      } else {
        set({ loadingPublicRooms: false, error: res.error || null });
      }
    },

    syncServerClock: async () => {
      if (cloudRole === 'host') {
        set({ clockOffsetMs: 0, rttMs: 0 });
        return;
      }
      if (cloudRole === 'guest' && cloudRoomCode) {
        const sentAt = Date.now();
        const res = await sendCloudRpc(cloudRoomCode, 'time', { clientSentAtMs: sentAt }, { timeoutMs: 4000 });
        const receivedAt = Date.now();
        if (res.ok && typeof res.serverNowMs === 'number') {
          const { offsetMs, rttMs } = computeClockOffset(sentAt, res.serverNowMs, receivedAt);
          set({ clockOffsetMs: offsetMs, rttMs });
        }
        return;
      }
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
      const { room, connectionMode, cloudBrokerUrl, serverUrl, lanShareUrl } = get();
      if (!room) return '';
      if (connectionMode === 'cloud' || cloudRole !== null) {
        const shareBroker =
          cloudBrokerUrl && cloudBrokerUrl !== WATCH_TOGETHER_CLOUD_BROKERS[0] ? cloudBrokerUrl : undefined;
        return buildWatchTogetherInviteLink(room.code, shareBroker);
      }
      const shareBase =
        serverUrl && !/127\.0\.0\.1|localhost/i.test(serverUrl)
          ? serverUrl
          : lanShareUrl || serverUrl;
      return buildWatchTogetherInviteLink(room.code, shareBase);
    },

    createRoom: async (input) => {
      if (get().connectionMode === 'cloud') {
        set({ connectionStatus: 'connecting', error: null });
        stopPolling();
        cleanupCloudRoom({ notifyClosed: true });

        const hub = new WatchTogetherHub();
        const hostIdentity = getParticipantIdentity();
        const createdRes = hub.createRoom({
          ...input,
          host: hostIdentity,
        });
        if (!createdRes.ok || !createdRes.data) {
          set({ connectionStatus: 'disconnected', error: createdRes.error || 'create_failed' });
          return false;
        }
        const created = createdRes.data;

        try {
          const client = await ensureCloudClient({
            forceReconnect: true,
            will: {
              topic: lobbyTopic(created.snapshot.code),
              payload: '',
              retain: true,
            },
          });

          cloudHostHub = hub;
          cloudRole = 'host';
          cloudRoomCode = created.snapshot.code;
          cloudMyPeerId = created.participantId;

          client.subscribe(cmdTopic(created.snapshot.code));
          publishLobbySummary(client, created.snapshot);

          cloudHeartbeatTimer = setInterval(() => {
            if (!cloudHostHub || cloudRole !== 'host') return;
            const cur = get().room;
            if (!cur) return;
            const res = cloudHostHub.getRoomSnapshot(cur.id, get().participantId || '', get().token || '');
            if (res.ok && res.data) {
              applyRoomSnapshot(res.data);
              publishLobbySummary(cloudClient, res.data);
            }
          }, 20_000);

          lastBurstSeq = 0;
          lastLoadedMediaKey = created.snapshot.media
            ? `${created.snapshot.media.mediaId}|${created.snapshot.media.season || 0}|${created.snapshot.media.episode || 0}`
            : '';
          set({
            room: created.snapshot,
            participantId: created.participantId,
            token: created.token,
            connectionStatus: 'connected',
            clockOffsetMs: 0,
            rttMs: 0,
            pendingMediaForRoom: null,
            unreadChatCount: 0,
            error: null,
          });
          return true;
        } catch (err: any) {
          hub.reset();
          cloudHostHub = null;
          cloudRole = null;
          cloudRoomCode = null;
          cloudMyPeerId = null;
          set({ connectionStatus: 'disconnected', error: err?.message || 'cloud_connect_failed' });
          return false;
        }
      }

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
      const cleanCode = normalizeRoomCode(code);
      if (!cleanCode) {
        set({ error: 'invalid_code' });
        return false;
      }

      const normalizedServer = serverUrl ? normalizeBaseUrl(serverUrl) : '';
      const useCustomHttp = normalizedServer
        ? /^https?:\/\//i.test(normalizedServer)
        : get().connectionMode === 'custom';

      if (!useCustomHttp) {
        set({ connectionStatus: 'connecting', error: null });
        stopPolling();
        cleanupCloudRoom();

        const myIdentity = getParticipantIdentity();
        try {
          const client = await ensureCloudClient({
            preferredUrl: /^wss?:\/\//i.test(normalizedServer) ? normalizedServer : undefined,
          });

          cloudRole = 'guest';
          cloudRoomCode = cleanCode;
          cloudMyPeerId = myIdentity.id;

          client.subscribe(stateTopic(cleanCode));
          client.subscribe(peerTopic(cleanCode, myIdentity.id));

          const res = await sendCloudRpc<{
            snapshot: WatchTogetherRoomSnapshot;
            participantId: string;
            token: string;
          }>(
            cleanCode,
            'join',
            {
              code: cleanCode,
              password,
              viaInvite,
              participant: myIdentity,
            },
            { replyPeerId: myIdentity.id, timeoutMs: 8000 }
          );

          if (!res.ok || !res.data?.snapshot) {
            cleanupCloudRoom();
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
          get().syncServerClock().catch(() => {});
          cloudHeartbeatTimer = setInterval(() => {
            if (cloudRole === 'guest' && cloudRoomCode && get().room) {
              sendCloudRpc(cloudRoomCode, 'heartbeat', {}, { timeoutMs: 5000 }).catch(() => {});
            }
          }, 15_000);
          return true;
        } catch (err: any) {
          cleanupCloudRoom();
          set({ connectionStatus: 'disconnected', error: err?.message || 'cloud_connect_failed' });
          return false;
        }
      }

      if (normalizedServer) {
        get().setConnectionMode('custom');
        get().setServerUrl(normalizedServer);
      } else if (!get().serverUrl) {
        await get().initServerInfo();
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
      if (cloudRole === 'guest' && cloudRoomCode && room) {
        await sendCloudRpc(cloudRoomCode, 'leave', {}, { timeoutMs: 2500 }).catch(() => {});
        cleanupCloudRoom();
      } else if (cloudRole === 'host') {
        cleanupCloudRoom({ notifyClosed: true });
      } else if (room) {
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
        pttActive: false,
        speakingPeerIds: [],
        activeBursts: [],
        unreadChatCount: 0,
        localSpeedOverride: null,
      });
    },

    updateRoomSettings: async (patch) => {
      const { room } = get();
      if (!room) return false;
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/settings`,
        'settings',
        patch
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
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/media`,
        'media',
        {
          media,
          autoPlay: opts?.autoPlay ?? true,
          startPositionSec: opts?.startPositionSec ?? 0,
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
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/playback`,
        'playback',
        patch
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
      await runRoomAction(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/buffering`,
        'buffering',
        { buffering }
      ).catch(() => {});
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
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/chat`,
        'chat',
        { text }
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
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/chat-delete`,
        'chat_delete',
        { messageId }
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
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/chat-react`,
        'chat_react',
        { messageId, emoji }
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
      await runRoomAction(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/reaction`,
        'reaction',
        { emoji }
      ).catch(() => {});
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
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/queue-add`,
        'queue_add',
        { media }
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
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/queue-vote`,
        'queue_vote',
        { queueItemId }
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
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/queue-remove`,
        'queue_remove',
        { queueItemId }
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
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/queue-play`,
        'queue_play',
        { queueItemId }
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
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/kick`,
        'kick',
        { targetId }
      );
      if (res.ok && res.data) {
        applyRoomSnapshot(res.data);
        return true;
      }
      return false;
    },

    muteParticipant: async (targetId, muted) => {
      const { room } = get();
      if (!room) return false;
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/mute-participant`,
        'mute_participant',
        { targetId, muted }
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
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/transfer-host`,
        'transfer_host',
        { targetId }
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

      const initialMuted = get().voiceInputMode === 'ptt' || isSelfHostMuted();
      syncLocalMicTrack({ voiceJoined: true, voiceMuted: initialMuted, pttActive: false });

      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/voice-state`,
        'voice_state',
        { voiceJoined: true, voiceMuted: initialMuted }
      );
      if (!res.ok || !res.data) {
        cleanupVoiceResources();
        set({ voiceError: res.error || 'voice_join_failed' });
        return false;
      }

      set({ voiceJoined: true, voiceMuted: initialMuted, pttActive: false, voiceError: null });
      syncLocalMicTrack({ voiceJoined: true, voiceMuted: initialMuted, pttActive: false });
      applyRoomSnapshot(res.data);
      return true;
    },

    leaveVoice: async () => {
      const { room } = get();
      cleanupVoiceResources();
      set({ voiceJoined: false, voiceMuted: false, voiceDeafened: false, pttActive: false, speakingPeerIds: [] });
      if (room) {
        const res = await runRoomAction<WatchTogetherRoomSnapshot>(
          `/api/watch-together/rooms/${encodeURIComponent(room.id)}/voice-state`,
          'voice_state',
          { voiceJoined: false, voiceMuted: false }
        );
        if (res.ok && res.data) applyRoomSnapshot(res.data);
      }
    },

    toggleVoiceMute: async () => {
      const { room, voiceJoined, voiceMuted, voiceInputMode } = get();
      if (!room || !voiceJoined) return;
      if (isSelfHostMuted()) return;
      if (voiceInputMode === 'ptt') return;
      const nextMuted = !voiceMuted;
      syncLocalMicTrack({ voiceMuted: nextMuted });
      set({ voiceMuted: nextMuted });
      const res = await runRoomAction<WatchTogetherRoomSnapshot>(
        `/api/watch-together/rooms/${encodeURIComponent(room.id)}/voice-state`,
        'voice_state',
        { voiceJoined: true, voiceMuted: nextMuted }
      );
      if (res.ok && res.data) applyRoomSnapshot(res.data);
    },

    toggleVoiceDeafen: () => {
      const next = !get().voiceDeafened;
      set({ voiceDeafened: next, ...(next ? { speakingPeerIds: [] } : {}) });
      for (const [peerId, conn] of voicePeers.entries()) {
        applyPeerAudioVolume(peerId, conn);
      }
    },

    setPeerVolume: (peerId, volume) => {
      const clamped = Math.max(0, Math.min(2, Number(volume) || 0));
      set((st) => {
        const nextVolumes = { ...st.peerVolumes, [peerId]: clamped };
        try {
          localStorage.setItem(STORAGE_PEER_VOLUMES_KEY, JSON.stringify(nextVolumes));
        } catch {}
        return { peerVolumes: nextVolumes };
      });
      const conn = voicePeers.get(peerId);
      if (conn) applyPeerAudioVolume(peerId, conn);
    },

    setVoiceInputMode: async (mode) => {
      const nextMode: WatchTogetherVoiceInputMode = mode === 'ptt' ? 'ptt' : 'always';
      try {
        localStorage.setItem(STORAGE_VOICE_MODE_KEY, nextMode);
      } catch {}
      const { room, voiceJoined } = get();
      const nextMuted = nextMode === 'ptt' ? true : isSelfHostMuted();
      set({ voiceInputMode: nextMode, pttActive: false, voiceMuted: nextMuted });
      syncLocalMicTrack({ voiceInputMode: nextMode, pttActive: false, voiceMuted: nextMuted });
      if (room && voiceJoined) {
        const res = await runRoomAction<WatchTogetherRoomSnapshot>(
          `/api/watch-together/rooms/${encodeURIComponent(room.id)}/voice-state`,
          'voice_state',
          { voiceJoined: true, voiceMuted: nextMuted }
        );
        if (res.ok && res.data) applyRoomSnapshot(res.data);
      }
    },

    setPttKey: (code) => {
      const clean = String(code || '').trim() || 'KeyV';
      try {
        localStorage.setItem(STORAGE_PTT_KEY, clean);
      } catch {}
      if (get().pttActive) {
        get().setPttActive(false);
      }
      set({ pttKey: clean, pttActive: false });
      syncLocalMicTrack({ pttActive: false });
    },

    setPttActive: (active) => {
      const st = get();
      if (!st.voiceJoined || st.voiceInputMode !== 'ptt') return;
      const nextActive = Boolean(active) && !isSelfHostMuted();
      if (st.pttActive === nextActive) return;
      if (nextActive && voiceAudioCtx && voiceAudioCtx.state === 'suspended') {
        voiceAudioCtx.resume().catch(() => {});
      }
      const nextMuted = !nextActive;
      set({ pttActive: nextActive, voiceMuted: nextMuted });
      syncLocalMicTrack({ pttActive: nextActive, voiceMuted: nextMuted });
      if (st.room) {
        runRoomAction<WatchTogetherRoomSnapshot>(
          `/api/watch-together/rooms/${encodeURIComponent(st.room.id)}/voice-state`,
          'voice_state',
          { voiceJoined: true, voiceMuted: nextMuted }
        )
          .then((res) => {
            if (res.ok && res.data) applyRoomSnapshot(res.data);
          })
          .catch(() => {});
      }
    },

    setAutoDuckingEnabled: (enabled) => {
      const next = Boolean(enabled);
      try {
        localStorage.setItem(STORAGE_AUTO_DUCKING_KEY, next ? '1' : '0');
      } catch {}
      set({ autoDuckingEnabled: next });
    },
  };
});

// Global Push-to-Talk keyboard listeners (active whenever user is in voice with PTT mode)
if (typeof window !== 'undefined') {
  const isTypingTarget = (target: EventTarget | null): boolean => {
    const el = target as HTMLElement | null;
    if (!el) return false;
    return Boolean(
      (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range') ||
        el.tagName === 'TEXTAREA' ||
        el.isContentEditable
    );
  };

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (document.documentElement.dataset.recordingShortcut === 'true') return;
      if (isTypingTarget(e.target)) return;
      const st = useWatchTogetherStore.getState();
      if (!st.voiceJoined || st.voiceInputMode !== 'ptt') return;
      if (e.code === st.pttKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) {
          st.setPttActive(true);
        }
      }
    },
    true
  );

  window.addEventListener('keyup', (e) => {
    const st = useWatchTogetherStore.getState();
    if (st.pttActive && e.code === st.pttKey) {
      st.setPttActive(false);
    }
  });

  window.addEventListener('blur', () => {
    const st = useWatchTogetherStore.getState();
    if (st.pttActive) {
      st.setPttActive(false);
    }
  });
}
