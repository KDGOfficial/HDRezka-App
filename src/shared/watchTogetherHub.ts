import crypto from 'crypto';
import type http from 'http';
import {
  WATCH_TOGETHER_MAX_MESSAGES,
  WATCH_TOGETHER_PARTICIPANT_TIMEOUT_MS,
  WatchTogetherChatMessage,
  WatchTogetherControlMode,
  WatchTogetherMedia,
  WatchTogetherParticipant,
  WatchTogetherPlatform,
  WatchTogetherPlaybackState,
  WatchTogetherPublicRoomSummary,
  WatchTogetherQueueItem,
  WatchTogetherReactionBurst,
  WatchTogetherRoomSettings,
  WatchTogetherRoomSnapshot,
  WatchTogetherVoiceSignal,
  clampMaxParticipants,
  generateRoomCode,
  getExpectedPlaybackPosition,
  normalizeRoomCode,
  sortWatchQueue,
} from './watchTogether';

const MAX_WT_BODY_BYTES = 256 * 1024;
const MAX_REACTION_BURSTS = 40;
const MAX_PENDING_SIGNALS_PER_PEER = 80;

export interface ParticipantIdentityInput {
  id?: string;
  name: string;
  avatarColor?: string;
  avatarEmoji?: string;
  platform?: WatchTogetherPlatform;
}

export interface CreateRoomInput {
  name: string;
  isPublic?: boolean;
  password?: string;
  maxParticipants?: number;
  allowInviteLink?: boolean;
  controlMode?: WatchTogetherControlMode;
  voiceEnabled?: boolean;
  pauseOnBuffer?: boolean;
  media?: WatchTogetherMedia | null;
  host: ParticipantIdentityInput;
}

export interface JoinRoomInput {
  code: string;
  password?: string;
  viaInvite?: boolean;
  participant: ParticipantIdentityInput;
  reconnectToken?: string;
}

export interface HubActionResult<T = WatchTogetherRoomSnapshot> {
  ok: boolean;
  error?: string;
  status?: number;
  data?: T;
}

export interface PollEventsResult {
  snapshot: WatchTogetherRoomSnapshot;
  reactionBursts: WatchTogetherReactionBurst[];
  signals: WatchTogetherVoiceSignal[];
  serverNowMs: number;
}

interface InternalRoom {
  id: string;
  code: string;
  passwordHash: string | null;
  settings: WatchTogetherRoomSettings;
  hostId: string;
  createdAt: number;
  media: WatchTogetherMedia | null;
  playback: WatchTogetherPlaybackState;
  participants: Map<string, WatchTogetherParticipant>;
  tokens: Map<string, string>; // participantId -> auth token
  messages: WatchTogetherChatMessage[];
  queue: WatchTogetherQueueItem[];
  reactionBursts: WatchTogetherReactionBurst[];
  signalsByPeer: Map<string, WatchTogetherVoiceSignal[]>;
  eventSeq: number;
  waiters: Set<RoomWaiter>;
  kickedIds: Set<string>;
}

interface RoomWaiter {
  participantId: string;
  sinceSeq: number;
  sinceBurstSeq: number;
  resolve: (result: PollEventsResult | null, reason?: { error: string; status: number }) => void;
  timer: ReturnType<typeof setTimeout>;
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function makeToken(): string {
  return crypto.randomBytes(16).toString('hex');
}

function hashPassword(password: string): string {
  return crypto.createHash('sha256').update(`hdrezka-wt:${password}`).digest('hex');
}

function verifyPassword(password: string, hash: string): boolean {
  const actual = Buffer.from(hashPassword(password), 'hex');
  const expected = Buffer.from(hash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function sanitizeName(name?: string, fallback = 'Guest'): string {
  const clean = String(name || '').trim().slice(0, 40);
  return clean || fallback;
}

function sanitizePlatform(p?: string): WatchTogetherPlatform {
  if (p === 'android' || p === 'windows' || p === 'web') return p;
  return 'web';
}

function sanitizeMedia(media?: WatchTogetherMedia | null): WatchTogetherMedia | null {
  if (!media || !media.mediaId || !media.title) return null;
  return {
    mediaId: String(media.mediaId).slice(0, 500),
    title: String(media.title).trim().slice(0, 200),
    origTitle: media.origTitle ? String(media.origTitle).trim().slice(0, 200) : undefined,
    poster: String(media.poster || '').slice(0, 1000),
    year: typeof media.year === 'number' && Number.isFinite(media.year) ? media.year : undefined,
    type: media.type || 'films',
    url: media.url ? String(media.url).slice(0, 1000) : undefined,
    season: typeof media.season === 'number' && media.season > 0 ? Math.floor(media.season) : undefined,
    episode: typeof media.episode === 'number' && media.episode > 0 ? Math.floor(media.episode) : undefined,
    sourceHint: media.sourceHint ? String(media.sourceHint).slice(0, 120) : undefined,
  };
}

export class WatchTogetherHub {
  private roomsById = new Map<string, InternalRoom>();
  private roomIdByCode = new Map<string, string>();

  private generateUniqueCode(): string {
    for (let i = 0; i < 20; i++) {
      const code = generateRoomCode(6);
      if (!this.roomIdByCode.has(code)) return code;
    }
    return generateRoomCode(8);
  }

  private bumpRoom(room: InternalRoom, now: number): void {
    room.eventSeq += 1;
    this.flushWaiters(room, now);
  }

  private pushSystemMessage(
    room: InternalRoom,
    code: NonNullable<WatchTogetherChatMessage['systemCode']>,
    text: string,
    meta?: Record<string, string | number>,
    now = Date.now()
  ): void {
    room.messages.push({
      id: makeId('msg'),
      roomId: room.id,
      type: 'system',
      senderId: 'system',
      senderName: 'System',
      text,
      systemCode: code,
      systemMeta: meta,
      createdAt: now,
      reactions: {},
    });
    if (room.messages.length > WATCH_TOGETHER_MAX_MESSAGES) {
      room.messages.splice(0, room.messages.length - WATCH_TOGETHER_MAX_MESSAGES);
    }
  }

  private buildSnapshot(room: InternalRoom, now = Date.now()): WatchTogetherRoomSnapshot {
    return {
      id: room.id,
      code: room.code,
      settings: { ...room.settings },
      hostId: room.hostId,
      createdAt: room.createdAt,
      media: room.media ? { ...room.media } : null,
      playback: { ...room.playback },
      participants: Array.from(room.participants.values()).map((p) => ({ ...p })),
      messages: room.messages.map((m) => ({
        ...m,
        reactions: Object.fromEntries(Object.entries(m.reactions).map(([k, v]) => [k, [...v]])),
      })),
      queue: sortWatchQueue(room.queue).map((q) => ({
        ...q,
        media: { ...q.media },
        votes: [...q.votes],
      })),
      serverNowMs: now,
      eventSeq: room.eventSeq,
    };
  }

  private drainSignals(room: InternalRoom, participantId: string): WatchTogetherVoiceSignal[] {
    const list = room.signalsByPeer.get(participantId);
    if (!list || list.length === 0) return [];
    room.signalsByPeer.set(participantId, []);
    return list;
  }

  private flushWaiters(room: InternalRoom, now = Date.now(), targetParticipantId?: string): void {
    for (const waiter of Array.from(room.waiters)) {
      if (targetParticipantId && waiter.participantId !== targetParticipantId) continue;
      const bursts = room.reactionBursts.filter((b) => b.seq > waiter.sinceBurstSeq);
      const pendingSignals = room.signalsByPeer.get(waiter.participantId) || [];
      if (room.eventSeq > waiter.sinceSeq || bursts.length > 0 || pendingSignals.length > 0) {
        clearTimeout(waiter.timer);
        room.waiters.delete(waiter);
        waiter.resolve({
          snapshot: this.buildSnapshot(room, now),
          reactionBursts: bursts,
          signals: this.drainSignals(room, waiter.participantId),
          serverNowMs: now,
        });
      }
    }
  }

  private authenticate(
    roomId: string,
    participantId: string,
    token: string,
    now = Date.now()
  ): { room?: InternalRoom; participant?: WatchTogetherParticipant; error?: string; status?: number } {
    this.pruneStaleParticipants(now);
    const room = this.roomsById.get(roomId);
    if (!room) return { error: 'room_not_found', status: 404 };
    const participant = room.participants.get(participantId);
    if (!participant) {
      if (room.kickedIds.has(participantId)) {
        return { error: 'kicked', status: 403 };
      }
      return { error: 'participant_not_found', status: 403 };
    }
    const expectedToken = room.tokens.get(participantId);
    if (!expectedToken || expectedToken !== token) return { error: 'unauthorized', status: 401 };
    participant.lastSeenAt = now;
    return { room, participant };
  }

  private canControlPlayback(room: InternalRoom, participant: WatchTogetherParticipant): boolean {
    if (room.settings.controlMode === 'everyone') return true;
    return participant.isHost || room.hostId === participant.id;
  }

  public pruneStaleParticipants(now = Date.now()): void {
    for (const room of Array.from(this.roomsById.values())) {
      let changed = false;
      for (const p of Array.from(room.participants.values())) {
        if (now - p.lastSeenAt > WATCH_TOGETHER_PARTICIPANT_TIMEOUT_MS) {
          room.participants.delete(p.id);
          room.tokens.delete(p.id);
          room.signalsByPeer.delete(p.id);
          this.pushSystemMessage(room, 'left', `${p.name} left the room`, { name: p.name }, now);
          changed = true;
        }
      }

      if (room.participants.size === 0) {
        for (const w of Array.from(room.waiters)) {
          clearTimeout(w.timer);
          w.resolve(null);
        }
        room.waiters.clear();
        this.roomsById.delete(room.id);
        this.roomIdByCode.delete(room.code);
        continue;
      }

      if (!room.participants.has(room.hostId)) {
        const nextHost = Array.from(room.participants.values()).sort((a, b) => a.joinedAt - b.joinedAt)[0];
        if (nextHost) {
          nextHost.isHost = true;
          room.hostId = nextHost.id;
          this.pushSystemMessage(room, 'host_changed', `${nextHost.name} is now host`, { name: nextHost.name }, now);
          changed = true;
        }
      }

      if (changed) {
        this.reconcileBufferingAutoResume(room, now);
        this.bumpRoom(room, now);
      }
    }
  }

  private reconcileBufferingAutoResume(room: InternalRoom, now: number): void {
    if (!room.settings.pauseOnBuffer || !room.playback.pausedForBuffering) return;
    const anyoneBuffering = Array.from(room.participants.values()).some((p) => p.buffering);
    if (!anyoneBuffering) {
      room.playback = {
        ...room.playback,
        isPlaying: true,
        pausedForBuffering: false,
        updatedAtServerMs: now,
        revision: room.playback.revision + 1,
      };
      this.pushSystemMessage(room, 'buffering_resume', 'Playback resumed', undefined, now);
    }
  }

  public createRoom(
    input: CreateRoomInput,
    now = Date.now()
  ): HubActionResult<{ snapshot: WatchTogetherRoomSnapshot; participantId: string; token: string }> {
    this.pruneStaleParticipants(now);
    const roomName = String(input.name || '').trim().slice(0, 60);
    if (!roomName) return { ok: false, error: 'room_name_required', status: 400 };

    const code = this.generateUniqueCode();
    const roomId = makeId('room');
    const hostId = input.host?.id ? String(input.host.id).slice(0, 64) : makeId('usr');
    const token = makeToken();
    const rawPassword = String(input.password || '').trim();

    const hostParticipant: WatchTogetherParticipant = {
      id: hostId,
      name: sanitizeName(input.host?.name, 'Host'),
      avatarColor: input.host?.avatarColor || '#FF333D',
      avatarEmoji: input.host?.avatarEmoji,
      platform: sanitizePlatform(input.host?.platform),
      isHost: true,
      joinedAt: now,
      lastSeenAt: now,
      buffering: false,
      voiceJoined: false,
      voiceMuted: false,
    };

    const room: InternalRoom = {
      id: roomId,
      code,
      passwordHash: rawPassword ? hashPassword(rawPassword) : null,
      settings: {
        name: roomName,
        isPublic: input.isPublic !== false,
        hasPassword: Boolean(rawPassword),
        maxParticipants: clampMaxParticipants(input.maxParticipants),
        allowInviteLink: input.allowInviteLink !== false,
        controlMode: input.controlMode === 'everyone' ? 'everyone' : 'host-only',
        voiceEnabled: input.voiceEnabled !== false,
        pauseOnBuffer: Boolean(input.pauseOnBuffer),
      },
      hostId,
      createdAt: now,
      media: sanitizeMedia(input.media),
      playback: {
        isPlaying: false,
        positionSec: 0,
        playbackRate: 1,
        updatedAtServerMs: now,
        updatedBy: hostId,
        revision: 1,
      },
      participants: new Map([[hostId, hostParticipant]]),
      tokens: new Map([[hostId, token]]),
      messages: [],
      queue: [],
      reactionBursts: [],
      signalsByPeer: new Map(),
      eventSeq: 1,
      waiters: new Set(),
      kickedIds: new Set(),
    };

    this.pushSystemMessage(room, 'joined', `${hostParticipant.name} created the room`, { name: hostParticipant.name }, now);
    this.roomsById.set(roomId, room);
    this.roomIdByCode.set(code, roomId);

    return {
      ok: true,
      status: 201,
      data: {
        snapshot: this.buildSnapshot(room, now),
        participantId: hostId,
        token,
      },
    };
  }

  public listPublicRooms(now = Date.now()): WatchTogetherPublicRoomSummary[] {
    this.pruneStaleParticipants(now);
    const out: WatchTogetherPublicRoomSummary[] = [];
    for (const room of this.roomsById.values()) {
      if (!room.settings.isPublic) continue;
      const host = room.participants.get(room.hostId);
      out.push({
        id: room.id,
        code: room.code,
        name: room.settings.name,
        hostName: host?.name || 'Host',
        hasPassword: room.settings.hasPassword,
        participantCount: room.participants.size,
        maxParticipants: room.settings.maxParticipants,
        controlMode: room.settings.controlMode,
        voiceEnabled: room.settings.voiceEnabled,
        media: room.media ? { ...room.media } : null,
        isPlaying: room.playback.isPlaying,
        createdAt: room.createdAt,
      });
    }
    return out.sort((a, b) => b.participantCount - a.participantCount || b.createdAt - a.createdAt);
  }

  public joinRoom(
    input: JoinRoomInput,
    now = Date.now()
  ): HubActionResult<{ snapshot: WatchTogetherRoomSnapshot; participantId: string; token: string }> {
    this.pruneStaleParticipants(now);
    const code = normalizeRoomCode(input.code);
    const roomId = this.roomIdByCode.get(code);
    if (!roomId) return { ok: false, error: 'room_not_found', status: 404 };
    const room = this.roomsById.get(roomId);
    if (!room) return { ok: false, error: 'room_not_found', status: 404 };

    // Handle seamless reconnect for existing participant
    const reqId = input.participant?.id ? String(input.participant.id).slice(0, 64) : '';
    if (reqId && room.kickedIds.has(reqId)) {
      return { ok: false, error: 'kicked', status: 403 };
    }
    if (reqId && input.reconnectToken && room.tokens.get(reqId) === input.reconnectToken) {
      const existing = room.participants.get(reqId);
      if (existing) {
        existing.lastSeenAt = now;
        existing.name = sanitizeName(input.participant.name, existing.name);
        if (input.participant.avatarColor) existing.avatarColor = input.participant.avatarColor;
        if (input.participant.avatarEmoji !== undefined) existing.avatarEmoji = input.participant.avatarEmoji;
        this.bumpRoom(room, now);
        return {
          ok: true,
          status: 200,
          data: {
            snapshot: this.buildSnapshot(room, now),
            participantId: reqId,
            token: input.reconnectToken,
          },
        };
      }
    }

    if (input.viaInvite && !room.settings.allowInviteLink) {
      return { ok: false, error: 'invites_disabled', status: 403 };
    }

    if (room.passwordHash) {
      const candidate = String(input.password || '').trim();
      if (!candidate || !verifyPassword(candidate, room.passwordHash)) {
        return { ok: false, error: 'invalid_password', status: 401 };
      }
    }

    if (room.participants.size >= room.settings.maxParticipants) {
      return { ok: false, error: 'room_full', status: 409 };
    }

    const participantId = reqId && !room.participants.has(reqId) ? reqId : makeId('usr');
    const token = makeToken();
    const participant: WatchTogetherParticipant = {
      id: participantId,
      name: sanitizeName(input.participant?.name, 'Guest'),
      avatarColor: input.participant?.avatarColor || '#FF7A00',
      avatarEmoji: input.participant?.avatarEmoji,
      platform: sanitizePlatform(input.participant?.platform),
      isHost: false,
      joinedAt: now,
      lastSeenAt: now,
      buffering: false,
      voiceJoined: false,
      voiceMuted: false,
    };

    room.participants.set(participantId, participant);
    room.tokens.set(participantId, token);
    this.pushSystemMessage(room, 'joined', `${participant.name} joined the room`, { name: participant.name }, now);
    this.bumpRoom(room, now);

    return {
      ok: true,
      status: 200,
      data: {
        snapshot: this.buildSnapshot(room, now),
        participantId,
        token,
      },
    };
  }

  public leaveRoom(roomId: string, participantId: string, token: string, now = Date.now()): HubActionResult<{ left: boolean }> {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) {
      return { ok: false, error: auth.error, status: auth.status };
    }
    const { room, participant } = auth;
    room.participants.delete(participant.id);
    room.tokens.delete(participant.id);
    room.signalsByPeer.delete(participant.id);
    this.pushSystemMessage(room, 'left', `${participant.name} left the room`, { name: participant.name }, now);

    if (room.participants.size === 0) {
      for (const w of Array.from(room.waiters)) {
        clearTimeout(w.timer);
        w.resolve(null);
      }
      room.waiters.clear();
      this.roomsById.delete(room.id);
      this.roomIdByCode.delete(room.code);
      return { ok: true, status: 200, data: { left: true } };
    }

    if (room.hostId === participant.id) {
      const nextHost = Array.from(room.participants.values()).sort((a, b) => a.joinedAt - b.joinedAt)[0];
      if (nextHost) {
        nextHost.isHost = true;
        room.hostId = nextHost.id;
        this.pushSystemMessage(room, 'host_changed', `${nextHost.name} is now host`, { name: nextHost.name }, now);
      }
    }

    this.reconcileBufferingAutoResume(room, now);
    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: { left: true } };
  }

  public updateRoomSettings(
    roomId: string,
    participantId: string,
    token: string,
    patch: Partial<Omit<WatchTogetherRoomSettings, 'hasPassword'>> & { password?: string | null },
    now = Date.now()
  ): HubActionResult {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    if (room.hostId !== participant.id) return { ok: false, error: 'host_only', status: 403 };

    if (typeof patch.name === 'string' && patch.name.trim()) {
      room.settings.name = patch.name.trim().slice(0, 60);
    }
    if (typeof patch.isPublic === 'boolean') room.settings.isPublic = patch.isPublic;
    if (typeof patch.maxParticipants === 'number') {
      room.settings.maxParticipants = Math.max(room.participants.size, clampMaxParticipants(patch.maxParticipants));
    }
    if (typeof patch.allowInviteLink === 'boolean') room.settings.allowInviteLink = patch.allowInviteLink;
    if (patch.controlMode === 'host-only' || patch.controlMode === 'everyone') {
      room.settings.controlMode = patch.controlMode;
    }
    if (typeof patch.voiceEnabled === 'boolean') {
      room.settings.voiceEnabled = patch.voiceEnabled;
      if (!patch.voiceEnabled) {
        for (const p of room.participants.values()) {
          p.voiceJoined = false;
          p.voiceMuted = false;
        }
      }
    }
    if (typeof patch.pauseOnBuffer === 'boolean') {
      room.settings.pauseOnBuffer = patch.pauseOnBuffer;
      if (!patch.pauseOnBuffer && room.playback.pausedForBuffering) {
        room.playback.pausedForBuffering = false;
      }
    }
    if (patch.password !== undefined) {
      const clean = String(patch.password || '').trim();
      room.passwordHash = clean ? hashPassword(clean) : null;
      room.settings.hasPassword = Boolean(clean);
    }

    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
  }

  public setMedia(
    roomId: string,
    participantId: string,
    token: string,
    media: WatchTogetherMedia,
    options?: { autoPlay?: boolean; startPositionSec?: number },
    now = Date.now()
  ): HubActionResult {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    if (!this.canControlPlayback(room, participant)) {
      return { ok: false, error: 'control_denied', status: 403 };
    }

    const clean = sanitizeMedia(media);
    if (!clean) return { ok: false, error: 'invalid_media', status: 400 };

    const sameMedia = room.media && room.media.mediaId === clean.mediaId;
    room.media = clean;
    room.playback = {
      isPlaying: Boolean(options?.autoPlay),
      positionSec: Math.max(0, Number(options?.startPositionSec) || 0),
      playbackRate: room.playback.playbackRate || 1,
      updatedAtServerMs: now,
      updatedBy: participant.id,
      revision: room.playback.revision + 1,
      pausedForBuffering: false,
    };

    if (sameMedia && (clean.season || clean.episode)) {
      this.pushSystemMessage(
        room,
        'episode_changed',
        `${participant.name} switched to S${clean.season || 1}E${clean.episode || 1}`,
        { name: participant.name, season: clean.season || 1, episode: clean.episode || 1 },
        now
      );
    } else {
      this.pushSystemMessage(
        room,
        'media_changed',
        `${participant.name} selected ${clean.title}`,
        { name: participant.name, title: clean.title },
        now
      );
    }

    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
  }

  public updatePlayback(
    roomId: string,
    participantId: string,
    token: string,
    patch: {
      isPlaying?: boolean;
      positionSec?: number;
      playbackRate?: number;
    },
    now = Date.now()
  ): HubActionResult {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    if (!this.canControlPlayback(room, participant)) {
      return { ok: false, error: 'control_denied', status: 403 };
    }

    const currentExpectedPos = getExpectedPlaybackPosition(room.playback, now);
    const nextPos =
      typeof patch.positionSec === 'number' && Number.isFinite(patch.positionSec)
        ? Math.max(0, patch.positionSec)
        : currentExpectedPos;
    const nextRate =
      typeof patch.playbackRate === 'number' && Number.isFinite(patch.playbackRate)
        ? Math.max(0.25, Math.min(3, patch.playbackRate))
        : room.playback.playbackRate;
    const nextPlaying = typeof patch.isPlaying === 'boolean' ? patch.isPlaying : room.playback.isPlaying;

    room.playback = {
      isPlaying: nextPlaying,
      positionSec: Number(nextPos.toFixed(3)),
      playbackRate: Number(nextRate.toFixed(2)),
      updatedAtServerMs: now,
      updatedBy: participant.id,
      revision: room.playback.revision + 1,
      pausedForBuffering: false,
    };

    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
  }

  public reportBuffering(
    roomId: string,
    participantId: string,
    token: string,
    buffering: boolean,
    now = Date.now()
  ): HubActionResult {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    const nextVal = Boolean(buffering);
    if (participant.buffering === nextVal) {
      return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
    }
    participant.buffering = nextVal;

    if (room.settings.pauseOnBuffer) {
      if (nextVal && room.playback.isPlaying) {
        const expectedPos = getExpectedPlaybackPosition(room.playback, now);
        room.playback = {
          ...room.playback,
          isPlaying: false,
          positionSec: Number(expectedPos.toFixed(3)),
          updatedAtServerMs: now,
          updatedBy: participant.id,
          revision: room.playback.revision + 1,
          pausedForBuffering: true,
        };
        this.pushSystemMessage(
          room,
          'buffering_pause',
          `Paused while ${participant.name} is buffering`,
          { name: participant.name },
          now
        );
      } else if (!nextVal) {
        this.reconcileBufferingAutoResume(room, now);
      }
    }

    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
  }

  public sendMessage(roomId: string, participantId: string, token: string, text: string, now = Date.now()): HubActionResult {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    const clean = String(text || '').trim().slice(0, 1000);
    if (!clean) return { ok: false, error: 'empty_message', status: 400 };

    room.messages.push({
      id: makeId('msg'),
      roomId: room.id,
      type: 'text',
      senderId: participant.id,
      senderName: participant.name,
      senderAvatarColor: participant.avatarColor,
      senderAvatarEmoji: participant.avatarEmoji,
      text: clean,
      createdAt: now,
      reactions: {},
    });
    if (room.messages.length > WATCH_TOGETHER_MAX_MESSAGES) {
      room.messages.splice(0, room.messages.length - WATCH_TOGETHER_MAX_MESSAGES);
    }

    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
  }

  public deleteMessage(
    roomId: string,
    participantId: string,
    token: string,
    messageId: string,
    now = Date.now()
  ): HubActionResult {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    const msg = room.messages.find((m) => m.id === messageId);
    if (!msg) return { ok: false, error: 'message_not_found', status: 404 };
    if (msg.type === 'system') return { ok: false, error: 'cannot_delete_system', status: 403 };
    if (msg.senderId !== participant.id && room.hostId !== participant.id) {
      return { ok: false, error: 'forbidden', status: 403 };
    }
    msg.deleted = true;
    msg.text = '';
    msg.reactions = {};
    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
  }

  public toggleMessageReaction(
    roomId: string,
    participantId: string,
    token: string,
    messageId: string,
    emoji: string,
    now = Date.now()
  ): HubActionResult {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    const msg = room.messages.find((m) => m.id === messageId && !m.deleted);
    if (!msg) return { ok: false, error: 'message_not_found', status: 404 };
    const cleanEmoji = String(emoji || '').trim().slice(0, 12);
    if (!cleanEmoji) return { ok: false, error: 'invalid_emoji', status: 400 };

    const list = msg.reactions[cleanEmoji] || [];
    const idx = list.indexOf(participant.id);
    if (idx >= 0) {
      list.splice(idx, 1);
      if (list.length === 0) delete msg.reactions[cleanEmoji];
      else msg.reactions[cleanEmoji] = list;
    } else {
      msg.reactions[cleanEmoji] = [...list, participant.id];
    }

    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
  }

  public sendReactionBurst(
    roomId: string,
    participantId: string,
    token: string,
    emoji: string,
    now = Date.now()
  ): HubActionResult<{ burst: WatchTogetherReactionBurst }> {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    const cleanEmoji = String(emoji || '').trim().slice(0, 12);
    if (!cleanEmoji) return { ok: false, error: 'invalid_emoji', status: 400 };

    const lastSeq = room.reactionBursts.length > 0 ? room.reactionBursts[room.reactionBursts.length - 1].seq : 0;
    const burst: WatchTogetherReactionBurst = {
      id: makeId('burst'),
      seq: lastSeq + 1,
      emoji: cleanEmoji,
      senderId: participant.id,
      senderName: participant.name,
      createdAt: now,
    };
    room.reactionBursts.push(burst);
    if (room.reactionBursts.length > MAX_REACTION_BURSTS) {
      room.reactionBursts.splice(0, room.reactionBursts.length - MAX_REACTION_BURSTS);
    }
    this.flushWaiters(room, now);
    return { ok: true, status: 200, data: { burst } };
  }

  public addToQueue(
    roomId: string,
    participantId: string,
    token: string,
    media: WatchTogetherMedia,
    now = Date.now()
  ): HubActionResult {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    const clean = sanitizeMedia(media);
    if (!clean) return { ok: false, error: 'invalid_media', status: 400 };

    const existing = room.queue.find(
      (q) =>
        q.media.mediaId === clean.mediaId &&
        (q.media.season || 0) === (clean.season || 0) &&
        (q.media.episode || 0) === (clean.episode || 0)
    );
    if (existing) {
      if (!existing.votes.includes(participant.id)) {
        existing.votes.push(participant.id);
      }
      this.bumpRoom(room, now);
      return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
    }

    room.queue.push({
      id: makeId('q'),
      media: clean,
      addedBy: participant.id,
      addedByName: participant.name,
      addedAt: now,
      votes: [participant.id],
    });
    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
  }

  public toggleQueueVote(
    roomId: string,
    participantId: string,
    token: string,
    queueItemId: string,
    now = Date.now()
  ): HubActionResult {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    const item = room.queue.find((q) => q.id === queueItemId);
    if (!item) return { ok: false, error: 'queue_item_not_found', status: 404 };

    const idx = item.votes.indexOf(participant.id);
    if (idx >= 0) item.votes.splice(idx, 1);
    else item.votes.push(participant.id);

    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
  }

  public removeFromQueue(
    roomId: string,
    participantId: string,
    token: string,
    queueItemId: string,
    now = Date.now()
  ): HubActionResult {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    const idx = room.queue.findIndex((q) => q.id === queueItemId);
    if (idx < 0) return { ok: false, error: 'queue_item_not_found', status: 404 };
    const item = room.queue[idx];
    if (item.addedBy !== participant.id && !this.canControlPlayback(room, participant)) {
      return { ok: false, error: 'forbidden', status: 403 };
    }
    room.queue.splice(idx, 1);
    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
  }

  public playFromQueue(
    roomId: string,
    participantId: string,
    token: string,
    queueItemId?: string,
    now = Date.now()
  ): HubActionResult {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    if (!this.canControlPlayback(room, participant)) {
      return { ok: false, error: 'control_denied', status: 403 };
    }
    const sorted = sortWatchQueue(room.queue);
    const chosen = queueItemId ? sorted.find((q) => q.id === queueItemId) : sorted[0];
    if (!chosen) return { ok: false, error: 'queue_empty', status: 404 };

    room.queue = room.queue.filter((q) => q.id !== chosen.id);
    return this.setMedia(roomId, participantId, token, chosen.media, { autoPlay: true, startPositionSec: 0 }, now);
  }

  public setVoiceState(
    roomId: string,
    participantId: string,
    token: string,
    state: { voiceJoined?: boolean; voiceMuted?: boolean },
    now = Date.now()
  ): HubActionResult {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    if (state.voiceJoined && !room.settings.voiceEnabled) {
      return { ok: false, error: 'voice_disabled', status: 403 };
    }
    if (typeof state.voiceJoined === 'boolean') participant.voiceJoined = state.voiceJoined;
    if (typeof state.voiceMuted === 'boolean') participant.voiceMuted = state.voiceMuted;
    if (!participant.voiceJoined) participant.voiceMuted = false;

    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
  }

  public sendVoiceSignal(
    roomId: string,
    participantId: string,
    token: string,
    input: { toId: string; kind: 'offer' | 'answer' | 'ice'; payload: any },
    now = Date.now()
  ): HubActionResult<{ queued: boolean }> {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    if (!room.settings.voiceEnabled) return { ok: false, error: 'voice_disabled', status: 403 };
    if (!input?.toId || input.toId === participant.id) return { ok: false, error: 'invalid_target', status: 400 };
    if (input.kind !== 'offer' && input.kind !== 'answer' && input.kind !== 'ice') {
      return { ok: false, error: 'invalid_signal_kind', status: 400 };
    }
    if (!room.participants.has(input.toId)) return { ok: false, error: 'target_not_found', status: 404 };

    const queue = room.signalsByPeer.get(input.toId) || [];
    const lastSeq = queue.length > 0 ? queue[queue.length - 1].seq : 0;
    queue.push({
      id: makeId('sig'),
      seq: lastSeq + 1,
      fromId: participant.id,
      toId: input.toId,
      kind: input.kind,
      payload: input.payload,
      createdAt: now,
    });
    if (queue.length > MAX_PENDING_SIGNALS_PER_PEER) {
      queue.splice(0, queue.length - MAX_PENDING_SIGNALS_PER_PEER);
    }
    room.signalsByPeer.set(input.toId, queue);
    this.flushWaiters(room, now, input.toId);
    return { ok: true, status: 200, data: { queued: true } };
  }

  public kickParticipant(
    roomId: string,
    hostId: string,
    token: string,
    targetId: string,
    now = Date.now()
  ): HubActionResult {
    const auth = this.authenticate(roomId, hostId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    if (room.hostId !== participant.id) return { ok: false, error: 'host_only', status: 403 };
    if (targetId === participant.id) return { ok: false, error: 'cannot_kick_self', status: 400 };
    const target = room.participants.get(targetId);
    if (!target) return { ok: false, error: 'target_not_found', status: 404 };

    room.participants.delete(targetId);
    room.tokens.delete(targetId);
    room.signalsByPeer.delete(targetId);
    room.kickedIds.add(targetId);
    // Immediately reject any active long-poll waiters for the kicked participant
    for (const w of Array.from(room.waiters)) {
      if (w.participantId === targetId) {
        clearTimeout(w.timer);
        room.waiters.delete(w);
        w.resolve(null, { error: 'kicked', status: 403 });
      }
    }
    this.pushSystemMessage(room, 'kicked', `${target.name} was removed from the room`, { name: target.name }, now);
    this.reconcileBufferingAutoResume(room, now);
    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
  }

  public transferHost(
    roomId: string,
    hostId: string,
    token: string,
    targetId: string,
    now = Date.now()
  ): HubActionResult {
    const auth = this.authenticate(roomId, hostId, token, now);
    if (!auth.room || !auth.participant) return { ok: false, error: auth.error, status: auth.status };
    const { room, participant } = auth;
    if (room.hostId !== participant.id) return { ok: false, error: 'host_only', status: 403 };
    const target = room.participants.get(targetId);
    if (!target) return { ok: false, error: 'target_not_found', status: 404 };

    participant.isHost = false;
    target.isHost = true;
    room.hostId = target.id;
    this.pushSystemMessage(room, 'host_changed', `${target.name} is now host`, { name: target.name }, now);
    this.bumpRoom(room, now);
    return { ok: true, status: 200, data: this.buildSnapshot(room, now) };
  }

  public getRoomSnapshot(roomId: string, participantId: string, token: string, now = Date.now()): HubActionResult {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room) return { ok: false, error: auth.error, status: auth.status };
    return { ok: true, status: 200, data: this.buildSnapshot(auth.room, now) };
  }

  public pollEvents(
    roomId: string,
    participantId: string,
    token: string,
    sinceSeq: number,
    sinceBurstSeq = 0,
    timeoutMs = 15_000,
    now = Date.now(),
    signal?: AbortSignal
  ): Promise<HubActionResult<PollEventsResult>> {
    const auth = this.authenticate(roomId, participantId, token, now);
    if (!auth.room || !auth.participant) {
      return Promise.resolve({ ok: false, error: auth.error, status: auth.status });
    }
    const room = auth.room;
    const bursts = room.reactionBursts.filter((b) => b.seq > sinceBurstSeq);
    const pendingSignals = room.signalsByPeer.get(participantId) || [];

    if (signal?.aborted) {
      // Do not drain queued WebRTC signals on aborted polls so the next poll still receives them
      return Promise.resolve({
        ok: true,
        status: 200,
        data: {
          snapshot: this.buildSnapshot(room, now),
          reactionBursts: [],
          signals: [],
          serverNowMs: now,
        },
      });
    }

    if (room.eventSeq > sinceSeq || bursts.length > 0 || pendingSignals.length > 0) {
      return Promise.resolve({
        ok: true,
        status: 200,
        data: {
          snapshot: this.buildSnapshot(room, now),
          reactionBursts: bursts,
          signals: this.drainSignals(room, participantId),
          serverNowMs: now,
        },
      });
    }

    const clamped = Math.max(500, Math.min(25_000, Number(timeoutMs) || 15_000));
    return new Promise((resolve) => {
      const cleanup = () => {
        clearTimeout(waiter.timer);
        room.waiters.delete(waiter);
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        const curNow = Date.now();
        // Never drain signals on abort — response will not be delivered
        resolve({
          ok: true,
          status: 200,
          data: {
            snapshot: this.buildSnapshot(room, curNow),
            reactionBursts: [],
            signals: [],
            serverNowMs: curNow,
          },
        });
      };
      const waiter: RoomWaiter = {
        participantId,
        sinceSeq,
        sinceBurstSeq,
        resolve: (result, reason) => {
          signal?.removeEventListener('abort', onAbort);
          if (!result) {
            resolve({
              ok: false,
              error: reason?.error || 'room_closed',
              status: reason?.status || 404,
            });
          } else {
            resolve({ ok: true, status: 200, data: result });
          }
        },
        timer: setTimeout(() => {
          cleanup();
          const curNow = Date.now();
          if (!this.roomsById.has(room.id) || !room.participants.has(participantId)) {
            resolve({ ok: false, error: 'room_closed', status: 404 });
            return;
          }
          const p = room.participants.get(participantId);
          if (p) p.lastSeenAt = curNow;
          resolve({
            ok: true,
            status: 200,
            data: {
              snapshot: this.buildSnapshot(room, curNow),
              reactionBursts: room.reactionBursts.filter((b) => b.seq > sinceBurstSeq),
              signals: this.drainSignals(room, participantId),
              serverNowMs: curNow,
            },
          });
        }, clamped),
      };
      room.waiters.add(waiter);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  public reset(): void {
    for (const room of this.roomsById.values()) {
      for (const w of Array.from(room.waiters)) {
        clearTimeout(w.timer);
        w.resolve(null);
      }
      room.waiters.clear();
    }
    this.roomsById.clear();
    this.roomIdByCode.clear();
  }

  /**
   * Reusable HTTP handler for `/api/watch-together/*`.
   * Returns `true` if handled, `false` otherwise.
   */
  public handleHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
    reqUrl: URL
  ): boolean {
    if (!pathname.startsWith('/api/watch-together')) return false;

    const sendJson = (status: number, body: unknown) => {
      if (res.writableEnded) return;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    const readBody = <T,>(cb: (body: T) => void) => {
      let raw = '';
      let aborted = false;
      req.on('data', (chunk) => {
        raw += chunk.toString('utf8');
        if (raw.length > MAX_WT_BODY_BYTES) {
          aborted = true;
          sendJson(413, { ok: false, error: 'payload_too_large' });
          req.destroy();
        }
      });
      req.on('end', () => {
        if (aborted) return;
        try {
          cb((raw ? JSON.parse(raw) : {}) as T);
        } catch {
          sendJson(400, { ok: false, error: 'invalid_json' });
        }
      });
    };

    const getAuthHeaders = () => ({
      participantId: String(req.headers['x-wt-participant'] || reqUrl.searchParams.get('participantId') || '').trim(),
      token: String(req.headers['x-wt-token'] || reqUrl.searchParams.get('token') || '').trim(),
    });

    // GET /api/watch-together/time -> NTP clock sync
    if (req.method === 'GET' && pathname === '/api/watch-together/time') {
      const clientSentAtMs = Number(reqUrl.searchParams.get('clientSentAtMs')) || Date.now();
      sendJson(200, { ok: true, clientSentAtMs, serverNowMs: Date.now() });
      return true;
    }

    // GET /api/watch-together/rooms -> public room list
    if (req.method === 'GET' && pathname === '/api/watch-together/rooms') {
      sendJson(200, { ok: true, rooms: this.listPublicRooms(), serverNowMs: Date.now() });
      return true;
    }

    // POST /api/watch-together/rooms -> create room
    if (req.method === 'POST' && pathname === '/api/watch-together/rooms') {
      readBody<CreateRoomInput>((body) => {
        const result = this.createRoom(body);
        sendJson(result.status || (result.ok ? 201 : 400), result);
      });
      return true;
    }

    // POST /api/watch-together/rooms/join -> join room by code
    if (req.method === 'POST' && pathname === '/api/watch-together/rooms/join') {
      readBody<JoinRoomInput>((body) => {
        const result = this.joinRoom(body);
        sendJson(result.status || (result.ok ? 200 : 400), result);
      });
      return true;
    }

    // Match /api/watch-together/rooms/:roomId/:action
    const match = pathname.match(/^\/api\/watch-together\/rooms\/([^/]+)(?:\/([^/]+))?$/);
    if (!match) {
      sendJson(404, { ok: false, error: 'not_found' });
      return true;
    }

    let roomId: string;
    try {
      roomId = decodeURIComponent(match[1]);
    } catch {
      sendJson(400, { ok: false, error: 'invalid_room_id' });
      return true;
    }
    const action = match[2] || '';
    const { participantId, token } = getAuthHeaders();

    if (req.method === 'GET' && !action) {
      const result = this.getRoomSnapshot(roomId, participantId, token);
      sendJson(result.status || (result.ok ? 200 : 400), result);
      return true;
    }

    if (req.method === 'GET' && action === 'poll') {
      const sinceSeq = Number(reqUrl.searchParams.get('sinceSeq')) || 0;
      const sinceBurstSeq = Number(reqUrl.searchParams.get('sinceBurstSeq')) || 0;
      const timeout = Number(reqUrl.searchParams.get('timeout')) || 15_000;
      const ac = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) ac.abort();
      };
      res.on('close', onClose);
      this.pollEvents(roomId, participantId, token, sinceSeq, sinceBurstSeq, timeout, Date.now(), ac.signal).then(
        (result) => {
          res.off('close', onClose);
          if (res.writableEnded || ac.signal.aborted) return;
          sendJson(result.status || (result.ok ? 200 : 400), result);
        }
      );
      return true;
    }

    if (req.method !== 'POST') {
      sendJson(405, { ok: false, error: 'method_not_allowed' });
      return true;
    }

    readBody<any>((body) => {
      let result: HubActionResult<any>;
      switch (action) {
        case 'leave':
          result = this.leaveRoom(roomId, participantId, token);
          break;
        case 'settings':
          result = this.updateRoomSettings(roomId, participantId, token, body || {});
          break;
        case 'media':
          result = this.setMedia(roomId, participantId, token, body?.media, {
            autoPlay: body?.autoPlay,
            startPositionSec: body?.startPositionSec,
          });
          break;
        case 'playback':
          result = this.updatePlayback(roomId, participantId, token, body || {});
          break;
        case 'buffering':
          result = this.reportBuffering(roomId, participantId, token, Boolean(body?.buffering));
          break;
        case 'chat':
          result = this.sendMessage(roomId, participantId, token, body?.text);
          break;
        case 'chat-delete':
          result = this.deleteMessage(roomId, participantId, token, body?.messageId);
          break;
        case 'chat-react':
          result = this.toggleMessageReaction(roomId, participantId, token, body?.messageId, body?.emoji);
          break;
        case 'reaction':
          result = this.sendReactionBurst(roomId, participantId, token, body?.emoji);
          break;
        case 'queue-add':
          result = this.addToQueue(roomId, participantId, token, body?.media);
          break;
        case 'queue-vote':
          result = this.toggleQueueVote(roomId, participantId, token, body?.queueItemId);
          break;
        case 'queue-remove':
          result = this.removeFromQueue(roomId, participantId, token, body?.queueItemId);
          break;
        case 'queue-play':
          result = this.playFromQueue(roomId, participantId, token, body?.queueItemId);
          break;
        case 'voice-state':
          result = this.setVoiceState(roomId, participantId, token, body || {});
          break;
        case 'voice-signal':
          result = this.sendVoiceSignal(roomId, participantId, token, body || {});
          break;
        case 'kick':
          result = this.kickParticipant(roomId, participantId, token, body?.targetId);
          break;
        case 'transfer-host':
          result = this.transferHost(roomId, participantId, token, body?.targetId);
          break;
        default:
          result = { ok: false, error: 'unknown_action', status: 404 };
      }
      sendJson(result.status || (result.ok ? 200 : 400), result);
    });
    return true;
  }
}
