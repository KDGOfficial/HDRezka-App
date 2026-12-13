import type { ContentType } from './types';

export type WatchTogetherControlMode = 'host-only' | 'everyone';
export type WatchTogetherPlatform = 'windows' | 'android' | 'web';
export type WatchTogetherVoiceInputMode = 'always' | 'ptt';

export const QUICK_REACTION_EMOJIS = ['🔥', '😂', '😮', '❤️', '👏', '🍿'] as const;
export const WATCH_TOGETHER_CLOUD_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
] as const;
export const WATCH_TOGETHER_MAX_PARTICIPANTS_LIMIT = 50;
export const WATCH_TOGETHER_MIN_PARTICIPANTS_LIMIT = 2;
export const WATCH_TOGETHER_PARTICIPANT_TIMEOUT_MS = 35_000;
export const WATCH_TOGETHER_MAX_MESSAGES = 200;

export interface WatchTogetherMedia {
  mediaId: string;
  title: string;
  origTitle?: string;
  poster: string;
  year?: number;
  type: ContentType;
  url?: string;
  season?: number;
  episode?: number;
  sourceHint?: string;
}

export interface WatchTogetherPlaybackState {
  isPlaying: boolean;
  positionSec: number;
  playbackRate: number;
  updatedAtServerMs: number;
  updatedBy: string;
  revision: number;
  pausedForBuffering?: boolean;
}

export interface WatchTogetherParticipant {
  id: string;
  name: string;
  avatarColor: string;
  avatarEmoji?: string;
  platform: WatchTogetherPlatform;
  isHost: boolean;
  joinedAt: number;
  lastSeenAt: number;
  buffering: boolean;
  voiceJoined: boolean;
  voiceMuted: boolean;
  hostMuted?: boolean;
}

export interface WatchTogetherChatMessage {
  id: string;
  roomId: string;
  type: 'text' | 'system';
  senderId: string;
  senderName: string;
  senderAvatarColor?: string;
  senderAvatarEmoji?: string;
  text: string;
  systemCode?:
    | 'joined'
    | 'left'
    | 'host_changed'
    | 'media_changed'
    | 'episode_changed'
    | 'buffering_pause'
    | 'buffering_resume'
    | 'kicked'
    | 'muted'
    | 'unmuted';
  systemMeta?: Record<string, string | number>;
  createdAt: number;
  deleted?: boolean;
  reactions: Record<string, string[]>;
}

export interface WatchTogetherReactionBurst {
  id: string;
  seq: number;
  emoji: string;
  senderId: string;
  senderName: string;
  createdAt: number;
}

export interface WatchTogetherQueueItem {
  id: string;
  media: WatchTogetherMedia;
  addedBy: string;
  addedByName: string;
  addedAt: number;
  votes: string[];
}

export interface WatchTogetherVoiceSignal {
  id: string;
  seq: number;
  fromId: string;
  toId: string;
  kind: 'offer' | 'answer' | 'ice';
  payload: any;
  createdAt: number;
}

export interface WatchTogetherRoomSettings {
  name: string;
  isPublic: boolean;
  hasPassword: boolean;
  maxParticipants: number;
  allowInviteLink: boolean;
  controlMode: WatchTogetherControlMode;
  voiceEnabled: boolean;
  pauseOnBuffer: boolean;
}

export interface WatchTogetherRoomSnapshot {
  id: string;
  code: string;
  settings: WatchTogetherRoomSettings;
  hostId: string;
  createdAt: number;
  media: WatchTogetherMedia | null;
  playback: WatchTogetherPlaybackState;
  participants: WatchTogetherParticipant[];
  messages: WatchTogetherChatMessage[];
  queue: WatchTogetherQueueItem[];
  serverNowMs: number;
  eventSeq: number;
}

export interface WatchTogetherPublicRoomSummary {
  id: string;
  code: string;
  name: string;
  hostName: string;
  hasPassword: boolean;
  participantCount: number;
  maxParticipants: number;
  controlMode: WatchTogetherControlMode;
  voiceEnabled: boolean;
  media: WatchTogetherMedia | null;
  isPlaying: boolean;
  createdAt: number;
}

export interface WatchTogetherInvite {
  code: string;
  serverUrl?: string;
}

export interface WatchTogetherDriftCorrection {
  action: 'none' | 'seek' | 'rate' | 'play' | 'pause';
  targetPositionSec: number;
  targetRate?: number;
  driftSec: number;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(length = 6): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return out;
}

export function normalizeRoomCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^HZ-/, '')
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
}

/**
 * Normalizes a Watch Together server URL, cleaning up accidental `hdrezka-sync://`
 * LAN sync prefixes (e.g. `http://hdrezka-sync://192.168.0.105:38472/17320` -> `http://192.168.0.105:38472`).
 */
export function normalizeWatchTogetherServerUrl(raw: string): string {
  let trimmed = String(raw || '').trim();
  if (!trimmed) return '';

  // Strip accidental `http(s)://hdrezka-sync://` or `hdrezka-sync://`
  const syncIdx = trimmed.toLowerCase().indexOf('hdrezka-sync://');
  if (syncIdx >= 0) {
    trimmed = trimmed.slice(syncIdx + 'hdrezka-sync://'.length);
    // Drop trailing /PIN path from hdrezka-sync://host:port/pin
    const hostPort = trimmed.split('/')[0].trim();
    return hostPort ? `http://${hostPort}` : '';
  }

  trimmed = trimmed.replace(/\/+$/, '');
  if (/^(?:https?|wss?):\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export function buildWatchTogetherInviteLink(code: string, serverUrl?: string): string {
  const cleanCode = normalizeRoomCode(code);
  const base = `hdrezka://watch/${cleanCode}`;
  const cleanServer = String(serverUrl || '').trim().replace(/\/+$/, '');
  if (!cleanServer) return base;
  return `${base}?server=${encodeURIComponent(cleanServer)}`;
}

export function parseWatchTogetherInvite(input: string): WatchTogetherInvite | null {
  const raw = String(input || '').trim();
  if (!raw) return null;

  // Handle custom protocol or HTTP(S) invite URLs
  if (/^(?:hdrezka|com\.hdrezka\.app|https?):\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      let serverUrl = u.searchParams.get('server') || undefined;
      if (!serverUrl && (u.protocol === 'http:' || u.protocol === 'https:') && u.host) {
        serverUrl = `${u.protocol}//${u.host}`;
      }
      // Support hdrezka://watch/CODE, com.hdrezka.app://watch/CODE, https://host/watch/CODE, or ?code=CODE
      const segments = u.pathname.split('/').filter(Boolean);
      let candidate = u.searchParams.get('code') || '';
      if (!candidate) {
        const watchIdx = segments.findIndex((s) => s.toLowerCase() === 'watch' || s.toLowerCase() === 'room');
        if (watchIdx >= 0 && segments[watchIdx + 1]) {
          candidate = segments[watchIdx + 1];
        } else if (u.host.toLowerCase() === 'watch' && segments[0]) {
          candidate = segments[0];
        } else if (segments.length === 1) {
          candidate = segments[0];
        }
      }
      const code = normalizeRoomCode(candidate);
      if (code.length < 4) return null;
      return {
        code,
        serverUrl: serverUrl ? serverUrl.replace(/\/+$/, '') : undefined,
      };
    } catch {
      return null;
    }
  }

  // Plain room code (e.g. "K7M9P2" or "HZ-K7M9P2")
  const code = normalizeRoomCode(raw);
  if (code.length >= 4 && code.length <= 12) {
    return { code };
  }
  return null;
}

/**
 * NTP-style clock offset estimation:
 * serverNowMs ~= clientLocalMs + offsetMs
 */
export function computeClockOffset(
  clientSentAtMs: number,
  serverNowMs: number,
  clientReceivedAtMs: number
): { offsetMs: number; rttMs: number } {
  const rttMs = Math.max(0, clientReceivedAtMs - clientSentAtMs);
  const estimatedClientMidpoint = clientSentAtMs + rttMs / 2;
  const offsetMs = Math.round(serverNowMs - estimatedClientMidpoint);
  return { offsetMs, rttMs };
}

/**
 * Computes the authoritative playback position in seconds at `serverNowMs`.
 */
export function getExpectedPlaybackPosition(
  playback: Pick<WatchTogetherPlaybackState, 'isPlaying' | 'positionSec' | 'playbackRate' | 'updatedAtServerMs'>,
  serverNowMs: number
): number {
  const base = Number.isFinite(playback.positionSec) ? Math.max(0, playback.positionSec) : 0;
  if (!playback.isPlaying) return base;
  const rate = Number.isFinite(playback.playbackRate) && playback.playbackRate > 0 ? playback.playbackRate : 1;
  const elapsedSec = Math.max(0, (serverNowMs - playback.updatedAtServerMs) / 1000);
  return Math.max(0, base + elapsedSec * rate);
}

/**
 * Decides how a client's video player should adjust to match authoritative room state.
 */
export function computeDriftCorrection(
  localPosSec: number,
  localIsPlaying: boolean,
  playback: WatchTogetherPlaybackState,
  serverNowMs: number,
  options?: {
    hardSeekThresholdSec?: number;
    softDriftThresholdSec?: number;
    overrideSpeed?: number | null;
  }
): WatchTogetherDriftCorrection {
  const hardThreshold = options?.hardSeekThresholdSec ?? 1.5;
  const softThreshold = options?.softDriftThresholdSec ?? 0.4;
  const targetPositionSec = getExpectedPlaybackPosition(playback, serverNowMs);
  const safeLocal = Number.isFinite(localPosSec) ? Math.max(0, localPosSec) : 0;
  const driftSec = targetPositionSec - safeLocal;
  const absDrift = Math.abs(driftSec);
  const baseRate =
    options?.overrideSpeed && options.overrideSpeed > 0
      ? options.overrideSpeed
      : playback.playbackRate > 0
        ? playback.playbackRate
        : 1;

  if (playback.isPlaying && !localIsPlaying) {
    return {
      action: absDrift >= hardThreshold ? 'seek' : 'play',
      targetPositionSec,
      targetRate: baseRate,
      driftSec,
    };
  }

  if (!playback.isPlaying && localIsPlaying) {
    return {
      action: 'pause',
      targetPositionSec,
      targetRate: baseRate,
      driftSec,
    };
  }

  if (!playback.isPlaying) {
    if (absDrift >= 0.75) {
      return {
        action: 'seek',
        targetPositionSec,
        targetRate: baseRate,
        driftSec,
      };
    }
    return { action: 'none', targetPositionSec, targetRate: baseRate, driftSec };
  }

  // Both playing: hard seek on large drift, gentle rate nudge on moderate drift (unless user overrode speed)
  if (absDrift >= hardThreshold) {
    return {
      action: 'seek',
      targetPositionSec,
      targetRate: baseRate,
      driftSec,
    };
  }

  if (absDrift >= softThreshold && !options?.overrideSpeed) {
    const nudge = driftSec > 0 ? Math.min(1.12, baseRate * 1.06) : Math.max(0.88, baseRate * 0.94);
    return {
      action: 'rate',
      targetPositionSec,
      targetRate: Number(nudge.toFixed(3)),
      driftSec,
    };
  }

  return { action: 'none', targetPositionSec, targetRate: baseRate, driftSec };
}

export function sortWatchQueue(queue: WatchTogetherQueueItem[]): WatchTogetherQueueItem[] {
  return [...queue].sort((a, b) => {
    const voteDiff = b.votes.length - a.votes.length;
    if (voteDiff !== 0) return voteDiff;
    return a.addedAt - b.addedAt;
  });
}

export function clampMaxParticipants(value?: number): number {
  const n = Math.floor(Number(value) || 10);
  return Math.max(WATCH_TOGETHER_MIN_PARTICIPANTS_LIMIT, Math.min(WATCH_TOGETHER_MAX_PARTICIPANTS_LIMIT, n));
}

/**
 * Computes normalized RMS audio amplitude (0..1) from unsigned 8-bit PCM time-domain samples
 * (as returned by AnalyserNode.getByteTimeDomainData, where 128 is silence).
 */
export function computeAudioRmsLevel(samples: ArrayLike<number>): number {
  const len = samples?.length || 0;
  if (len === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < len; i += 1) {
    const normalized = (Number(samples[i]) - 128) / 128;
    sumSq += normalized * normalized;
  }
  return Math.min(1, Math.sqrt(sumSq / len));
}

/**
 * Computes the target movie volume when voice auto-ducking is active or inactive.
 */
export function computeDuckedVolume(baseVolume: number, isDucking: boolean, duckFactor = 0.35): number {
  const safeBase = Number.isFinite(baseVolume) ? Math.max(0, Math.min(1, baseVolume)) : 0;
  if (safeBase <= 0) return 0;
  if (!isDucking) return safeBase;
  const safeFactor = Number.isFinite(duckFactor) ? Math.max(0.05, Math.min(1, duckFactor)) : 0.35;
  return Number((safeBase * safeFactor).toFixed(4));
}

/**
 * Formats a KeyboardEvent.code (e.g. "KeyV", "Space", "Digit1") into a compact display label.
 */
export function formatPttKeyLabel(code: string): string {
  const raw = String(code || '').trim();
  if (!raw) return 'V';
  if (raw.startsWith('Key') && raw.length === 4) return raw.slice(3).toUpperCase();
  if (raw.startsWith('Digit') && raw.length === 6) return raw.slice(5);
  if (raw === 'Space') return 'Space';
  return raw;
}
