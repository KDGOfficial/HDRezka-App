import http from 'http';
import os from 'os';
import { AppDatabase } from './database';
import {
  DEFAULT_SYNC_PORT,
  SyncPayload,
  SyncStatus,
  createDefaultGoogleDriveConfig,
  createDefaultSyncConfig,
  formatSyncCode,
  mergeSyncPayloads,
  syncWithRemote,
} from '../shared/sync';
import { getBuiltInGoogleOAuthConfig, syncWithGoogleDrive } from '../shared/googleDriveSync';
import {
  AUDIO_BRIDGE_MAX_BUFFERED_CHUNKS,
  AudioBridgeDirection,
  AudioBridgeRole,
  AudioBridgeStatusResponse,
  AudioChunkPacket,
  AudioPullResponse,
  getExpectedReceiverRole,
  getExpectedSenderRole,
  isPeerOnline,
} from '../shared/audioBridge';
import { WatchTogetherHub } from '../shared/watchTogetherHub';

const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MB safety cap
const MAX_AUDIO_BODY_BYTES = 512 * 1024; // 512 KB per audio chunk

interface PullWaiter {
  role: AudioBridgeRole;
  since: number;
  resolve: (resp: AudioPullResponse) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * In-memory Wi-Fi Audio Transfer Hub running inside the PC LAN Server.
 * Coordinates presence of both PC & Android apps (foreground or background)
 * and relays low-latency PCM audio chunks in both directions (PC -> Android & Android -> PC).
 */
export class AudioBridgeHub {
  private pcLastSeenAt = 0;
  private androidLastSeenAt = 0;
  private pcName = 'Windows PC';
  private androidName = 'Android';
  private activeDirection: AudioBridgeDirection = 'off';
  private activeTitle = '';
  private seq = 0;
  private chunks: AudioChunkPacket[] = [];
  private waiters: Set<PullWaiter> = new Set();

  private checkAutoStop(now = Date.now()): void {
    if (this.activeDirection === 'off') return;
    if (!isPeerOnline(this.pcLastSeenAt, now) || !isPeerOnline(this.androidLastSeenAt, now)) {
      this.activeDirection = 'off';
      this.activeTitle = '';
      this.chunks = [];
      this.flushWaiters(now);
    }
  }

  public getStatus(now = Date.now()): AudioBridgeStatusResponse {
    this.checkAutoStop(now);
    return {
      pcOnline: isPeerOnline(this.pcLastSeenAt, now),
      androidOnline: isPeerOnline(this.androidLastSeenAt, now),
      pcName: this.pcName,
      androidName: this.androidName,
      pcLastSeenAt: this.pcLastSeenAt || undefined,
      androidLastSeenAt: this.androidLastSeenAt || undefined,
      activeDirection: this.activeDirection,
      title: this.activeTitle || undefined,
      streamSeq: this.seq,
    };
  }

  public heartbeat(
    role: AudioBridgeRole,
    deviceName?: string,
    now = Date.now()
  ): AudioBridgeStatusResponse {
    if (role === 'pc') {
      this.pcLastSeenAt = now;
      if (deviceName?.trim()) this.pcName = deviceName.trim();
    } else {
      this.androidLastSeenAt = now;
      if (deviceName?.trim()) this.androidName = deviceName.trim();
    }
    return this.getStatus(now);
  }

  public setDirection(
    direction: AudioBridgeDirection,
    title?: string,
    now = Date.now()
  ): { ok: boolean; error?: string; status: AudioBridgeStatusResponse } {
    this.checkAutoStop(now);
    if (direction === 'off') {
      const changed = this.activeDirection !== 'off';
      this.activeDirection = 'off';
      this.activeTitle = '';
      this.chunks = [];
      if (changed) this.flushWaiters(now);
      return { ok: true, status: this.getStatus(now) };
    }

    const pcOnline = isPeerOnline(this.pcLastSeenAt, now);
    const androidOnline = isPeerOnline(this.androidLastSeenAt, now);
    if (!pcOnline || !androidOnline) {
      return {
        ok: false,
        error: 'peer_offline',
        status: this.getStatus(now),
      };
    }

    const changed = this.activeDirection !== direction;
    this.activeDirection = direction;
    if (typeof title === 'string') this.activeTitle = title.slice(0, 120);
    if (changed) {
      this.chunks = [];
      this.flushWaiters(now);
    }
    return { ok: true, status: this.getStatus(now) };
  }

  public pushChunk(
    input: {
      direction: Exclude<AudioBridgeDirection, 'off'>;
      sampleRate: number;
      channels?: number;
      pcmB64: string;
      title?: string;
    },
    now = Date.now()
  ): { ok: boolean; seq: number; error?: string } {
    const senderRole = getExpectedSenderRole(input.direction);
    if (senderRole === 'pc') this.pcLastSeenAt = now;
    if (senderRole === 'android') this.androidLastSeenAt = now;

    this.checkAutoStop(now);
    const pcOnline = isPeerOnline(this.pcLastSeenAt, now);
    const androidOnline = isPeerOnline(this.androidLastSeenAt, now);
    if (!pcOnline || !androidOnline) {
      return { ok: false, seq: this.seq, error: 'peer_offline' };
    }
    // Never allow a late/in-flight chunk push to re-activate a stopped or switched transfer
    if (this.activeDirection !== input.direction) {
      return { ok: false, seq: this.seq, error: 'transfer_stopped' };
    }

    if (typeof input.title === 'string' && input.title.trim()) {
      this.activeTitle = input.title.trim().slice(0, 120);
    }

    const packet: AudioChunkPacket = {
      seq: ++this.seq,
      direction: input.direction,
      sampleRate: Number(input.sampleRate) || 24000,
      channels: Number(input.channels) || 1,
      pcmB64: input.pcmB64,
      ts: now,
      title: this.activeTitle || undefined,
    };

    this.chunks.push(packet);
    if (this.chunks.length > AUDIO_BRIDGE_MAX_BUFFERED_CHUNKS) {
      this.chunks.splice(0, this.chunks.length - AUDIO_BRIDGE_MAX_BUFFERED_CHUNKS);
    }

    this.flushWaiters(now);
    return { ok: true, seq: packet.seq };
  }

  private buildPullResponse(role: AudioBridgeRole, since: number, now = Date.now()): AudioPullResponse {
    this.checkAutoStop(now);
    // If the hub restarted and seq reset below the client's stale `since`, serve current buffered chunks
    const effectiveSince = since > this.seq ? 0 : since;
    const receiverRole = getExpectedReceiverRole(this.activeDirection);
    const matchingChunks =
      receiverRole === role
        ? this.chunks.filter((c) => c.seq > effectiveSince && c.direction === this.activeDirection)
        : [];
    const peerOnline =
      role === 'pc'
        ? isPeerOnline(this.androidLastSeenAt, now)
        : isPeerOnline(this.pcLastSeenAt, now);
    const peerName = role === 'pc' ? this.androidName : this.pcName;

    return {
      activeDirection: this.activeDirection,
      peerOnline,
      peerName,
      title: this.activeTitle || undefined,
      streamSeq: this.seq,
      chunks: matchingChunks,
    };
  }

  private flushWaiters(now = Date.now()): void {
    for (const waiter of Array.from(this.waiters)) {
      const resp = this.buildPullResponse(waiter.role, waiter.since, now);
      const receiverRole = getExpectedReceiverRole(this.activeDirection);
      if (resp.chunks.length > 0 || receiverRole !== waiter.role) {
        clearTimeout(waiter.timer);
        this.waiters.delete(waiter);
        waiter.resolve(resp);
      }
    }
  }

  public pull(
    role: AudioBridgeRole,
    since: number,
    timeoutMs = 7000,
    now = Date.now(),
    signal?: AbortSignal
  ): Promise<AudioPullResponse> {
    if (role === 'pc') this.pcLastSeenAt = now;
    else this.androidLastSeenAt = now;

    const immediate = this.buildPullResponse(role, since, now);
    if (immediate.chunks.length > 0 || signal?.aborted) {
      return Promise.resolve(immediate);
    }

    const clampedTimeout = Math.max(200, Math.min(12000, Number(timeoutMs) || 7000));
    return new Promise<AudioPullResponse>((resolve) => {
      const cleanup = () => {
        clearTimeout(waiter.timer);
        this.waiters.delete(waiter);
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        resolve(this.buildPullResponse(role, since, Date.now()));
      };
      const waiter: PullWaiter = {
        role,
        since,
        resolve: (resp) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(resp);
        },
        timer: setTimeout(() => {
          cleanup();
          resolve(this.buildPullResponse(role, since, Date.now()));
        }, clampedTimeout),
      };
      this.waiters.add(waiter);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  public reset(): void {
    for (const w of Array.from(this.waiters)) {
      clearTimeout(w.timer);
      w.resolve(this.buildPullResponse(w.role, w.since, Date.now()));
    }
    this.waiters.clear();
    this.activeDirection = 'off';
    this.activeTitle = '';
    this.chunks = [];
  }
}

const audioBridgeHub = new AudioBridgeHub();
const watchTogetherHub = new WatchTogetherHub();

export function getAudioBridgeHub(): AudioBridgeHub {
  return audioBridgeHub;
}

export function getWatchTogetherHub(): WatchTogetherHub {
  return watchTogetherHub;
}

let lanServer: http.Server | null = null;
let currentPort = DEFAULT_SYNC_PORT;
let gdriveSyncInFlight: Promise<SyncStatus> | null = null;
let cloudSyncInFlight: Promise<SyncStatus> | null = null;
let lastSyncStatus: SyncStatus = {
  state: 'idle',
  lanServerRunning: false,
};

export function getLanIpv4Addresses(): string[] {
  const ranked: Array<{ ip: string; score: number }> = [];
  try {
    const ifaces = os.networkInterfaces();
    for (const [name, entries] of Object.entries(ifaces)) {
      if (!entries) continue;
      const isVirtual = /vethernet|wsl|docker|vmware|virtualbox|vbox|hyper-v|tailscale|zerotier|hamachi|loopback|bluetooth/i.test(
        name
      );
      for (const iface of entries) {
        if (iface.family === 'IPv4' && !iface.internal && iface.address) {
          const ip = iface.address;
          // Skip APIPA link-local addresses (169.254.x.x)
          if (ip.startsWith('169.254.')) continue;
          let score = isVirtual ? 10 : 100;
          if (/^192\.168\./.test(ip)) score += 30;
          else if (/^10\./.test(ip)) score += 20;
          else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) score += 5;
          ranked.push({ ip, score });
        }
      }
    }
  } catch {}
  ranked.sort((a, b) => b.score - a.score);
  return Array.from(new Set(ranked.map((r) => r.ip)));
}

export function getDesktopSyncStatus(db: AppDatabase): SyncStatus {
  const settings = db.getSettings();
  const cfg = settings.sync || createDefaultSyncConfig('windows');
  const gd = cfg.googleDrive || createDefaultGoogleDriveConfig();
  const port = cfg.lanServerPort || DEFAULT_SYNC_PORT;
  const pin = cfg.lanPin || '';
  const ips = getLanIpv4Addresses();
  const localOnly = db.isActiveProfileLocalOnly();
  return {
    ...lastSyncStatus,
    lastSyncedAt: lastSyncStatus.lastSyncedAt || cfg.lastSyncedAt || gd.lastSyncedAt,
    lanPin: pin,
    lanPort: port,
    lanUrls: ips.map((ip) => formatSyncCode(ip, port, pin)),
    lanServerRunning: Boolean(lanServer && lanServer.listening),
    localOnlyBlocked: localOnly,
    linkedDevices: db.getLinkedDevices(),
    googleDrive: {
      connected: Boolean(gd.connected && (gd.accessToken || gd.refreshToken)),
      accountEmail: gd.accountEmail,
      folderId: gd.folderId,
      lastSyncedAt: gd.lastSyncedAt,
      error: lastSyncStatus.googleDrive?.error,
      hasBuiltInOAuth: Boolean(gd.clientId || getBuiltInGoogleOAuthConfig().clientId),
    },
  };
}

export function stopLanSyncServer(): void {
  audioBridgeHub.reset();
  if (lanServer) {
    try {
      (lanServer as any).closeAllConnections?.();
      lanServer.close();
    } catch {}
    lanServer = null;
  }
  lastSyncStatus = { ...lastSyncStatus, lanServerRunning: false };
}

function isLocalLoopbackAddress(remoteAddress?: string): boolean {
  if (!remoteAddress) return false;
  return (
    remoteAddress === '127.0.0.1' ||
    remoteAddress === '::1' ||
    remoteAddress === '::ffff:127.0.0.1'
  );
}

function readJsonBody<T = any>(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  maxBytes: number,
  onParsed: (body: T) => void
): void {
  let rawBody = '';
  let size = 0;
  let aborted = false;

  req.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > maxBytes) {
      aborted = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Payload too large' }));
      req.destroy();
      return;
    }
    rawBody += chunk.toString('utf-8');
  });

  req.on('end', () => {
    if (aborted) return;
    try {
      const parsed = rawBody ? (JSON.parse(rawBody) as T) : ({} as T);
      onParsed(parsed);
    } catch (err: any) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err?.message || 'Malformed JSON' }));
    }
  });
}

export function startLanSyncServer(
  db: AppDatabase,
  onRemoteSynced?: (peerName: string) => void
): void {
  const settings = db.getSettings();
  const cfg = settings.sync || createDefaultSyncConfig('windows');

  if (!cfg.lanServerEnabled) {
    stopLanSyncServer();
    return;
  }

  const desiredPort = cfg.lanServerPort || DEFAULT_SYNC_PORT;
  if (lanServer && lanServer.listening && currentPort === desiredPort) {
    return;
  }

  stopLanSyncServer();
  currentPort = desiredPort;

  const server = http.createServer((req, res) => {
    // Allow cross-origin calls from Capacitor Android WebView
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Sync-Pin, X-WT-Participant, X-WT-Token');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;

    if (req.method === 'GET' && pathname === '/api/ping') {
      const liveCfg = db.getSettings().sync || createDefaultSyncConfig('windows');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          app: 'HDREZKA',
          deviceName: liveCfg.deviceName || 'Windows PC',
          audioBridge: true,
          watchTogether: true,
        })
      );
      return;
    }

    // --- Watch Together Room Hub Endpoints (uses room code + per-participant token auth) ---
    if (watchTogetherHub.handleHttpRequest(req, res, pathname, reqUrl)) {
      return;
    }

    const checkAuth = (): boolean => {
      if (isLocalLoopbackAddress(req.socket?.remoteAddress)) return true;
      const liveCfg = db.getSettings().sync || createDefaultSyncConfig('windows');
      const incomingPin = String(req.headers['x-sync-pin'] || reqUrl.searchParams.get('pin') || '').trim();
      return Boolean(liveCfg.lanPin && incomingPin === liveCfg.lanPin);
    };

    // --- Wi-Fi Audio Transfer Bridge Endpoints ---
    if (pathname === '/api/audio/status' && req.method === 'GET') {
      if (!checkAuth()) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid Sync PIN' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(audioBridgeHub.getStatus()));
      return;
    }

    if (pathname === '/api/audio/presence' && req.method === 'POST') {
      if (!checkAuth()) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid Sync PIN' }));
        return;
      }
      readJsonBody<{ role?: AudioBridgeRole; deviceName?: string }>(req, res, 16 * 1024, (body) => {
        const role: AudioBridgeRole = body.role === 'pc' ? 'pc' : 'android';
        const status = audioBridgeHub.heartbeat(role, body.deviceName);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(status));
      });
      return;
    }

    if (pathname === '/api/audio/control' && req.method === 'POST') {
      if (!checkAuth()) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid Sync PIN' }));
        return;
      }
      readJsonBody<{ direction?: AudioBridgeDirection; title?: string; role?: AudioBridgeRole; deviceName?: string }>(
        req,
        res,
        16 * 1024,
        (body) => {
          if (body.role === 'pc' || body.role === 'android') {
            audioBridgeHub.heartbeat(body.role, body.deviceName);
          }
          const dir: AudioBridgeDirection =
            body.direction === 'pc-to-android' || body.direction === 'android-to-pc'
              ? body.direction
              : 'off';
          const result = audioBridgeHub.setDirection(dir, body.title);
          res.writeHead(result.ok ? 200 : 409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
        }
      );
      return;
    }

    if (pathname === '/api/audio/push' && req.method === 'POST') {
      if (!checkAuth()) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid Sync PIN' }));
        return;
      }
      readJsonBody<{
        direction?: Exclude<AudioBridgeDirection, 'off'>;
        sampleRate?: number;
        channels?: number;
        pcmB64?: string;
        title?: string;
      }>(req, res, MAX_AUDIO_BODY_BYTES, (body) => {
        if (
          (body.direction !== 'pc-to-android' && body.direction !== 'android-to-pc') ||
          typeof body.pcmB64 !== 'string' ||
          !body.pcmB64
        ) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid audio chunk' }));
          return;
        }
        const pushRes = audioBridgeHub.pushChunk({
          direction: body.direction,
          sampleRate: Number(body.sampleRate) || 24000,
          channels: Number(body.channels) || 1,
          pcmB64: body.pcmB64,
          title: body.title,
        });
        res.writeHead(pushRes.ok ? 200 : 409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(pushRes));
      });
      return;
    }

    if (pathname === '/api/audio/pull' && req.method === 'GET') {
      if (!checkAuth()) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid Sync PIN' }));
        return;
      }
      const role: AudioBridgeRole = reqUrl.searchParams.get('role') === 'pc' ? 'pc' : 'android';
      const since = Number(reqUrl.searchParams.get('since')) || 0;
      const timeout = Number(reqUrl.searchParams.get('timeout')) || 7000;
      const ac = new AbortController();
      const onClose = () => ac.abort();
      req.on('close', onClose);
      audioBridgeHub.pull(role, since, timeout, Date.now(), ac.signal).then((pullResp) => {
        req.off('close', onClose);
        if (res.writableEnded || ac.signal.aborted) return;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(pullResp));
      });
      return;
    }

    // --- Library Auto-Sync Endpoint ---
    if (req.method === 'POST' && pathname === '/api/sync') {
      const liveCfg = db.getSettings().sync || createDefaultSyncConfig('windows');
      const incomingPin = String(req.headers['x-sync-pin'] || '').trim();
      if (!liveCfg.lanPin || incomingPin !== liveCfg.lanPin) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid Sync PIN' }));
        return;
      }

      // Never sync or overwrite an isolated local-only profile
      if (db.isActiveProfileLocalOnly()) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Active PC profile is local-only (sync disabled)' }));
        return;
      }

      readJsonBody<SyncPayload>(req, res, MAX_BODY_BYTES, (remotePayload) => {
        if (!remotePayload || remotePayload.schemaVersion !== 1) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid sync payload' }));
          return;
        }

        const localPayload = db.exportSyncPayload();
        const result = mergeSyncPayloads(localPayload, remotePayload);
        if (result.localChanged) {
          db.applySyncPayload(result.merged);
        }

        const now = Date.now();
        const peerName = remotePayload.deviceName || 'Android';
        db.saveSettings({
          sync: { ...liveCfg, lastSyncedAt: now },
        });
        lastSyncStatus = {
          ...lastSyncStatus,
          state: 'synced',
          lastSyncedAt: now,
          peerName,
          error: undefined,
          lanServerRunning: true,
        };

        if (result.localChanged && onRemoteSynced) {
          onRemoteSynced(peerName);
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            merged: result.merged,
            peerName: liveCfg.deviceName || 'Windows PC',
          })
        );
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.on('error', (err) => {
    console.warn('[SyncServer] Failed to bind LAN sync port:', err.message);
    lastSyncStatus = { ...lastSyncStatus, lanServerRunning: false, error: err.message };
    lanServer = null;
  });

  try {
    server.listen(desiredPort, '0.0.0.0', () => {
      lanServer = server;
      lastSyncStatus = { ...lastSyncStatus, lanServerRunning: true, error: undefined };
    });
  } catch (err: any) {
    console.warn('[SyncServer] Listen error:', err?.message);
  }
}

export async function runDesktopGoogleDriveSync(
  db: AppDatabase,
  onRemoteSynced?: (peerName: string) => void
): Promise<SyncStatus> {
  if (gdriveSyncInFlight) return gdriveSyncInFlight;
  const run = (async (): Promise<SyncStatus> => {
    if (db.isActiveProfileLocalOnly()) {
      return getDesktopSyncStatus(db);
    }
    const startedProfileId = db.getActiveProfile().id;
    const settings = db.getSettings();
    const cfg = settings.sync || createDefaultSyncConfig('windows');
    const gd = cfg.googleDrive || createDefaultGoogleDriveConfig();
    if (!gd.connected || (!gd.accessToken && !gd.refreshToken)) {
      return getDesktopSyncStatus(db);
    }

    lastSyncStatus = {
      ...lastSyncStatus,
      state: 'syncing',
      error: undefined,
      googleDrive: { ...lastSyncStatus.googleDrive, connected: true, error: undefined },
    };

    try {
      const localPayload = db.exportSyncPayload();
      const res = await syncWithGoogleDrive(gd, localPayload);
      // Abort write if user switched profiles or disconnected Google Drive while network I/O was in flight
      if (db.getActiveProfile().id !== startedProfileId || db.isActiveProfileLocalOnly()) {
        return getDesktopSyncStatus(db);
      }
      const liveSync = db.getSettings().sync || createDefaultSyncConfig('windows');
      const liveGd = liveSync.googleDrive || createDefaultGoogleDriveConfig();
      if (!liveGd.connected) {
        return getDesktopSyncStatus(db);
      }
      if (res.localChanged || res.linkedDevices.length > 0) {
        db.applySyncPayload(res.merged);
      }
      const now = Date.now();
      const nextGd = {
        ...liveGd,
        connected: true,
        enabled: true,
        folderId: res.folderId,
        fileId: res.fileId,
        lastSyncedAt: now,
        ...(res.updatedToken
          ? {
              accessToken: res.updatedToken.accessToken,
              expiresAt: res.updatedToken.expiresAt,
            }
          : {}),
      };
      db.saveSettings({
        sync: {
          ...liveSync,
          lastSyncedAt: now,
          googleDrive: nextGd,
        },
      });
      lastSyncStatus = {
        ...lastSyncStatus,
        state: 'synced',
        lastSyncedAt: now,
        peerName: res.peerName,
        error: undefined,
        googleDrive: {
          connected: true,
          accountEmail: nextGd.accountEmail,
          folderId: nextGd.folderId,
          lastSyncedAt: now,
          error: undefined,
        },
      };
      if (res.localChanged && onRemoteSynced) {
        onRemoteSynced(res.peerName);
      }
    } catch (err: any) {
      const msg = err?.message || 'Google Drive sync failed';
      const liveGd = db.getSettings().sync?.googleDrive || gd;
      lastSyncStatus = {
        ...lastSyncStatus,
        state: 'error',
        error: msg,
        googleDrive: {
          connected: Boolean(liveGd.connected),
          accountEmail: liveGd.accountEmail,
          lastSyncedAt: liveGd.lastSyncedAt,
          error: msg,
        },
      };
    }
    return getDesktopSyncStatus(db);
  })();

  gdriveSyncInFlight = run;
  try {
    return await run;
  } finally {
    if (gdriveSyncInFlight === run) gdriveSyncInFlight = null;
  }
}

export async function runDesktopCloudSync(
  db: AppDatabase,
  onRemoteSynced?: (peerName: string) => void
): Promise<SyncStatus> {
  if (cloudSyncInFlight) return cloudSyncInFlight;
  const run = (async (): Promise<SyncStatus> => {
    if (db.isActiveProfileLocalOnly()) {
      return getDesktopSyncStatus(db);
    }

    const startedProfileId = db.getActiveProfile().id;
    const settings = db.getSettings();
    const cfg = settings.sync || createDefaultSyncConfig('windows');
    const gd = cfg.googleDrive || createDefaultGoogleDriveConfig();

    const shouldRunGDrive = Boolean(gd.connected && (gd.enabled || cfg.mode === 'gdrive'));
    const shouldRunPrimary = Boolean(
      cfg.enabled && cfg.mode !== 'gdrive' && !(cfg.mode === 'lan' && !cfg.lanHostUrl?.trim())
    );

    if (!shouldRunPrimary && !shouldRunGDrive) {
      return getDesktopSyncStatus(db);
    }

    if (shouldRunPrimary) {
      lastSyncStatus = { ...lastSyncStatus, state: 'syncing', error: undefined };
      try {
        const localPayload = db.exportSyncPayload();
        const res = await syncWithRemote(cfg, localPayload);
        if (db.getActiveProfile().id !== startedProfileId || db.isActiveProfileLocalOnly()) {
          return getDesktopSyncStatus(db);
        }
        const liveSync = db.getSettings().sync || createDefaultSyncConfig('windows');
        if (!liveSync.enabled) {
          return getDesktopSyncStatus(db);
        }
        if (res.localChanged) {
          db.applySyncPayload(res.merged);
        }
        const now = Date.now();
        const nextCfg = {
          ...liveSync,
          lastSyncedAt: now,
          ...(res.createdGistId ? { gistId: res.createdGistId } : {}),
        };
        db.saveSettings({ sync: nextCfg });

        lastSyncStatus = {
          ...lastSyncStatus,
          state: 'synced',
          lastSyncedAt: now,
          peerName: res.peerName,
          error: undefined,
        };

        if (res.localChanged && onRemoteSynced) {
          onRemoteSynced(res.peerName || 'Cloud');
        }
      } catch (err: any) {
        lastSyncStatus = {
          ...lastSyncStatus,
          state: 'error',
          error: err?.message || 'Sync failed',
        };
      }
    }

    if (shouldRunGDrive && db.getActiveProfile().id === startedProfileId && !db.isActiveProfileLocalOnly()) {
      await runDesktopGoogleDriveSync(db, onRemoteSynced);
    }

    return getDesktopSyncStatus(db);
  })();

  cloudSyncInFlight = run;
  try {
    return await run;
  } finally {
    if (cloudSyncInFlight === run) cloudSyncInFlight = null;
  }
}
