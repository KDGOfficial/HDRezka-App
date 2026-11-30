import http from 'http';
import os from 'os';
import { AppDatabase } from './database';
import {
  DEFAULT_SYNC_PORT,
  SyncPayload,
  SyncStatus,
  createDefaultSyncConfig,
  formatSyncCode,
  mergeSyncPayloads,
  syncWithRemote,
} from '../shared/sync';

const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MB safety cap

let lanServer: http.Server | null = null;
let currentPort = DEFAULT_SYNC_PORT;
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
  const port = cfg.lanServerPort || DEFAULT_SYNC_PORT;
  const pin = cfg.lanPin || '';
  const ips = getLanIpv4Addresses();
  return {
    ...lastSyncStatus,
    lastSyncedAt: lastSyncStatus.lastSyncedAt || cfg.lastSyncedAt,
    lanPin: pin,
    lanPort: port,
    lanUrls: ips.map((ip) => formatSyncCode(ip, port, pin)),
    lanServerRunning: Boolean(lanServer && lanServer.listening),
  };
}

export function stopLanSyncServer(): void {
  if (lanServer) {
    try {
      lanServer.close();
    } catch {}
    lanServer = null;
  }
  lastSyncStatus = { ...lastSyncStatus, lanServerRunning: false };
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
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Sync-Pin');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && req.url === '/api/ping') {
      const liveCfg = db.getSettings().sync || createDefaultSyncConfig('windows');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          app: 'HDREZKA',
          deviceName: liveCfg.deviceName || 'Windows PC',
        })
      );
      return;
    }

    if (req.method === 'POST' && req.url === '/api/sync') {
      const liveCfg = db.getSettings().sync || createDefaultSyncConfig('windows');
      const incomingPin = String(req.headers['x-sync-pin'] || '').trim();
      if (!liveCfg.lanPin || incomingPin !== liveCfg.lanPin) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid Sync PIN' }));
        return;
      }

      let rawBody = '';
      let size = 0;
      let aborted = false;

      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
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
          const remotePayload = JSON.parse(rawBody) as SyncPayload;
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
        } catch (err: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err?.message || 'Malformed JSON' }));
        }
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

export async function runDesktopCloudSync(
  db: AppDatabase,
  onRemoteSynced?: (peerName: string) => void
): Promise<SyncStatus> {
  const settings = db.getSettings();
  const cfg = settings.sync || createDefaultSyncConfig('windows');

  if (!cfg.enabled || (cfg.mode === 'lan' && !cfg.lanHostUrl?.trim())) {
    return getDesktopSyncStatus(db);
  }

  lastSyncStatus = { ...lastSyncStatus, state: 'syncing', error: undefined };
  try {
    const localPayload = db.exportSyncPayload();
    const res = await syncWithRemote(cfg, localPayload);
    if (res.localChanged) {
      db.applySyncPayload(res.merged);
    }
    const now = Date.now();
    const nextCfg = {
      ...cfg,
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
  return getDesktopSyncStatus(db);
}
