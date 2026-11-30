import { GoogleDriveSyncConfig, LinkedDeviceInfo } from './types';
import { SyncPayload, mergeSyncPayloads } from './sync';

export const GDRIVE_FOLDER_NAME = 'HDREZKA';
export const GDRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
export const GDRIVE_BACKUP_FILENAME = 'hdrezka-sync.json';
export const GDRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

declare const __BUILD_GOOGLE_DRIVE_CLIENT_ID__: string | undefined;
declare const __BUILD_GOOGLE_DRIVE_CLIENT_SECRET__: string | undefined;
declare const __BUILD_GOOGLE_DRIVE_ANDROID_CLIENT_ID__: string | undefined;

export function getBuiltInGoogleOAuthConfig(): {
  clientId: string;
  clientSecret: string;
  androidClientId: string;
} {
  const env =
    typeof process !== 'undefined' && process?.env
      ? (process.env as Record<string, string | undefined>)
      : {};
  const buildClientId =
    typeof __BUILD_GOOGLE_DRIVE_CLIENT_ID__ !== 'undefined' ? __BUILD_GOOGLE_DRIVE_CLIENT_ID__ : '';
  const buildClientSecret =
    typeof __BUILD_GOOGLE_DRIVE_CLIENT_SECRET__ !== 'undefined'
      ? __BUILD_GOOGLE_DRIVE_CLIENT_SECRET__
      : '';
  const buildAndroidClientId =
    typeof __BUILD_GOOGLE_DRIVE_ANDROID_CLIENT_ID__ !== 'undefined'
      ? __BUILD_GOOGLE_DRIVE_ANDROID_CLIENT_ID__
      : '';
  return {
    clientId: (env.GOOGLE_DRIVE_CLIENT_ID || buildClientId || '').trim(),
    clientSecret: (env.GOOGLE_DRIVE_CLIENT_SECRET || buildClientSecret || '').trim(),
    androidClientId: (env.GOOGLE_DRIVE_ANDROID_CLIENT_ID || buildAndroidClientId || '').trim(),
  };
}

export interface GoogleDriveSyncResult {
  merged: SyncPayload;
  localChanged: boolean;
  remoteChanged: boolean;
  folderId: string;
  fileId: string;
  peerName: string;
  linkedDevices: LinkedDeviceInfo[];
  updatedToken?: {
    accessToken: string;
    expiresAt: number;
  };
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generatePkceVerifier(): string {
  const bytes = new Uint8Array(32);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return toBase64Url(bytes);
}

export async function computePkceChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  if (globalThis.crypto?.subtle?.digest) {
    const hash = await globalThis.crypto.subtle.digest('SHA-256', data);
    return toBase64Url(new Uint8Array(hash));
  }
  // Node fallback
  const nodeCrypto = typeof process !== 'undefined' ? (process as any).getBuiltinModule?.('crypto') : null;
  if (nodeCrypto) {
    const digest = nodeCrypto.createHash('sha256').update(verifier).digest();
    return toBase64Url(new Uint8Array(digest));
  }
  return verifier;
}

export function buildGoogleOAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', params.clientId.trim());
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GDRIVE_SCOPES);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', params.state);
  return url.toString();
}

export async function exchangeGoogleAuthCode(
  params: {
    code: string;
    clientId: string;
    clientSecret?: string;
    redirectUri: string;
    codeVerifier: string;
  },
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<{ accessToken: string; refreshToken?: string; expiresAt: number }> {
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.clientId.trim(),
    redirect_uri: params.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: params.codeVerifier,
  });
  if (params.clientSecret?.trim()) {
    body.set('client_secret', params.clientSecret.trim());
  }

  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google OAuth token exchange failed (HTTP ${res.status}): ${errText.slice(0, 180)}`);
  }

  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!data?.access_token) {
    throw new Error('Google OAuth response missing access_token');
  }
  const expiresInSec = Number(data.expires_in) || 3500;
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + expiresInSec * 1000,
  };
}

export async function refreshGoogleDriveToken(
  cfg: GoogleDriveSyncConfig,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<{ accessToken: string; expiresAt: number } | null> {
  const refreshToken = (cfg.refreshToken || '').trim();
  const clientId = (cfg.clientId || '').trim();
  if (!refreshToken || !clientId) return null;

  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: clientId,
    grant_type: 'refresh_token',
  });
  if (cfg.clientSecret?.trim()) {
    body.set('client_secret', cfg.clientSecret.trim());
  }

  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    throw new Error(`Google Drive token refresh failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data?.access_token) {
    throw new Error('Google Drive refresh response missing access_token');
  }
  return {
    accessToken: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 3500) * 1000,
  };
}

export async function fetchGoogleUserEmail(
  accessToken: string,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<string | undefined> {
  try {
    const res = await fetchImpl('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as { email?: string };
    return data?.email || undefined;
  } catch {
    return undefined;
  }
}

export class GoogleDriveAuthError extends Error {
  public readonly status = 401;
  constructor(message = 'Google Drive token expired or invalid (HTTP 401)') {
    super(message);
    this.name = 'GoogleDriveAuthError';
  }
}

export async function findOrCreateDriveFolder(
  accessToken: string,
  existingFolderId?: string | null,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<string> {
  if (existingFolderId) {
    const checkUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existingFolderId)}?fields=id,trashed,mimeType`;
    const checkRes = await fetchImpl(checkUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (checkRes.status === 401) {
      throw new GoogleDriveAuthError();
    }
    if (checkRes.ok) {
      const info = (await checkRes.json()) as { id?: string; trashed?: boolean; mimeType?: string };
      if (info?.id && !info.trashed && (!info.mimeType || info.mimeType === GDRIVE_FOLDER_MIME)) {
        return info.id;
      }
    } else if (checkRes.status !== 404) {
      throw new Error(`Google Drive folder check failed (HTTP ${checkRes.status})`);
    }
  }

  const q = encodeURIComponent(
    `name='${GDRIVE_FOLDER_NAME}' and mimeType='${GDRIVE_FOLDER_MIME}' and trashed=false`
  );
  const listUrl = `https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&fields=files(id,name)&orderBy=modifiedTime desc&pageSize=5`;
  const listRes = await fetchImpl(listUrl, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (listRes.status === 401) {
    throw new GoogleDriveAuthError();
  }
  if (!listRes.ok) {
    throw new Error(`Google Drive folder search failed (HTTP ${listRes.status})`);
  }
  const listData = (await listRes.json()) as { files?: Array<{ id?: string }> };
  if (listData?.files?.[0]?.id) {
    return listData.files[0].id;
  }

  const createRes = await fetchImpl('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({
      name: GDRIVE_FOLDER_NAME,
      mimeType: GDRIVE_FOLDER_MIME,
      description: 'HDREZKA Personal Library & PC/Android Linked Sync',
    }),
  });
  if (createRes.status === 401) {
    throw new GoogleDriveAuthError();
  }
  if (!createRes.ok) {
    throw new Error(`Google Drive folder creation failed (HTTP ${createRes.status})`);
  }
  const created = (await createRes.json()) as { id?: string };
  if (!created?.id) {
    throw new Error('Google Drive folder creation response missing id');
  }
  return created.id;
}

export async function findDriveBackupFile(
  accessToken: string,
  folderId?: string | null,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<{ id: string; inFolder: boolean } | null> {
  if (folderId) {
    const qInFolder = encodeURIComponent(
      `name='${GDRIVE_BACKUP_FILENAME}' and '${folderId}' in parents and trashed=false`
    );
    const urlInFolder = `https://www.googleapis.com/drive/v3/files?q=${qInFolder}&spaces=drive&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=5`;
    const res = await fetchImpl(urlInFolder, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 401) {
      throw new GoogleDriveAuthError();
    }
    if (!res.ok) {
      throw new Error(`Google Drive search failed (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { files?: Array<{ id?: string }> };
    if (data?.files?.[0]?.id) {
      return { id: data.files[0].id, inFolder: true };
    }
  }

  const q = encodeURIComponent(`name='${GDRIVE_BACKUP_FILENAME}' and trashed=false`);
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=5`;
  const res = await fetchImpl(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) {
    throw new GoogleDriveAuthError();
  }
  if (!res.ok) {
    throw new Error(`Google Drive search failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { files?: Array<{ id?: string }> };
  const id = data?.files?.[0]?.id || null;
  return id ? { id, inFolder: !folderId } : null;
}

export async function moveDriveFileToFolder(
  accessToken: string,
  fileId: string,
  folderId: string,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<void> {
  try {
    const res = await fetchImpl(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?addParents=${encodeURIComponent(folderId)}&fields=id`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: '{}',
      }
    );
    if (res.status === 401) {
      throw new GoogleDriveAuthError();
    }
  } catch (err) {
    if (err instanceof GoogleDriveAuthError) throw err;
  }
}

export async function downloadDriveBackupFile(
  accessToken: string,
  fileId: string,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<SyncPayload | null> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
  const res = await fetchImpl(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) return null;
  if (res.status === 401) {
    throw new GoogleDriveAuthError();
  }
  if (!res.ok) {
    throw new Error(`Google Drive download failed (HTTP ${res.status})`);
  }
  try {
    const parsed = (await res.json()) as SyncPayload;
    if (parsed && parsed.schemaVersion === 1) return parsed;
  } catch {
    return null;
  }
  return null;
}

export async function uploadDriveBackupFile(
  accessToken: string,
  payload: SyncPayload,
  existingFileId?: string | null,
  folderId?: string | null,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<string> {
  const jsonBody = JSON.stringify(payload, null, 2);

  if (existingFileId) {
    const url = `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=media`;
    const res = await fetchImpl(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: jsonBody,
    });
    if (res.status === 401) {
      throw new GoogleDriveAuthError();
    }
    if (res.ok) {
      return existingFileId;
    }
    if (res.status !== 404) {
      throw new Error(`Google Drive update failed (HTTP ${res.status})`);
    }
    // If 404 (file manually deleted on Drive), fall through to create a new file
  }

  const boundary = `hdrezka_sync_${Date.now().toString(36)}`;
  const metadata = JSON.stringify({
    name: GDRIVE_BACKUP_FILENAME,
    mimeType: 'application/json',
    description: 'HDREZKA Personal Library & PC/Android Linked Sync Backup',
    ...(folderId ? { parents: [folderId] } : {}),
  });
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metadata,
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    jsonBody,
    `--${boundary}--`,
  ].join('\r\n');

  const createRes = await fetchImpl(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  if (createRes.status === 401) {
    throw new GoogleDriveAuthError();
  }
  if (!createRes.ok) {
    throw new Error(`Google Drive upload failed (HTTP ${createRes.status})`);
  }
  const created = (await createRes.json()) as { id?: string };
  if (!created?.id) {
    throw new Error('Google Drive create response missing file id');
  }
  return created.id;
}

/**
 * Two-way CRDT merge sync against the user's personal Google Drive.
 * Guarantees PC and Android data are linked & union-merged (never overwriting each other),
 * and allows full library restoration after a device reset or transfer to a new device.
 */
export async function syncWithGoogleDrive(
  gdConfig: GoogleDriveSyncConfig,
  localPayload: SyncPayload,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<GoogleDriveSyncResult> {
  let accessToken = (gdConfig.accessToken || '').trim();
  let updatedToken: { accessToken: string; expiresAt: number } | undefined;
  let refreshedOnce = false;

  const tryRefreshToken = async (): Promise<boolean> => {
    if (refreshedOnce || !gdConfig.refreshToken || !gdConfig.clientId) return false;
    refreshedOnce = true;
    const refreshed = await refreshGoogleDriveToken(gdConfig, fetchImpl);
    if (refreshed) {
      accessToken = refreshed.accessToken;
      updatedToken = refreshed;
      return true;
    }
    return false;
  };

  const withAuthRetry = async <T>(op: (token: string) => Promise<T>): Promise<T> => {
    try {
      return await op(accessToken);
    } catch (err) {
      if (err instanceof GoogleDriveAuthError && (await tryRefreshToken())) {
        return await op(accessToken);
      }
      throw err;
    }
  };

  const isExpired =
    Boolean(gdConfig.expiresAt) && Date.now() >= Number(gdConfig.expiresAt) - 60_000;

  if (!accessToken || isExpired) {
    await tryRefreshToken();
  }

  if (!accessToken) {
    throw new Error('Google Drive is not connected (missing access token)');
  }

  const folderId = await withAuthRetry((tok) =>
    findOrCreateDriveFolder(tok, (gdConfig.folderId || '').trim() || null, fetchImpl)
  );

  let fileId = (gdConfig.fileId || '').trim() || null;
  let remotePayload: SyncPayload | null = null;
  let needsMoveToFolder = false;

  if (fileId) {
    remotePayload = await withAuthRetry((tok) => downloadDriveBackupFile(tok, fileId!, fetchImpl));
    if (!remotePayload) {
      // Stored fileId might have been deleted; re-check by filename inside HDREZKA folder (or legacy root)
      const found = await withAuthRetry((tok) => findDriveBackupFile(tok, folderId, fetchImpl));
      fileId = found?.id || null;
      needsMoveToFolder = Boolean(found && !found.inFolder);
      if (fileId) {
        remotePayload = await withAuthRetry((tok) => downloadDriveBackupFile(tok, fileId!, fetchImpl));
      }
    }
  } else {
    const found = await withAuthRetry((tok) => findDriveBackupFile(tok, folderId, fetchImpl));
    fileId = found?.id || null;
    needsMoveToFolder = Boolean(found && !found.inFolder);
    if (fileId) {
      remotePayload = await withAuthRetry((tok) => downloadDriveBackupFile(tok, fileId!, fetchImpl));
    }
  }

  if (fileId && needsMoveToFolder) {
    await withAuthRetry((tok) => moveDriveFileToFolder(tok, fileId!, folderId, fetchImpl));
  }

  const mergeResult = remotePayload
    ? mergeSyncPayloads(localPayload, remotePayload)
    : (() => {
        const now = Date.now();
        const linkedDevices = {
          ...(localPayload.linkedDevices || {}),
          [localPayload.deviceId]: {
            deviceId: localPayload.deviceId,
            deviceName: localPayload.deviceName,
            platform: localPayload.platform,
            lastSyncedAt: now,
          },
        };
        return {
          merged: { ...localPayload, linkedDevices, updatedAt: Math.max(now, localPayload.updatedAt || 0) },
          localChanged: false,
          remoteChanged: true,
        };
      })();

  if (mergeResult.remoteChanged || !remotePayload || !fileId) {
    fileId = await withAuthRetry((tok) =>
      uploadDriveBackupFile(tok, mergeResult.merged, fileId, folderId, fetchImpl)
    );
  }

  const linkedDevices = Object.values(mergeResult.merged.linkedDevices || {}).sort(
    (a, b) => (b.lastSyncedAt || 0) - (a.lastSyncedAt || 0)
  );

  return {
    merged: mergeResult.merged,
    localChanged: mergeResult.localChanged,
    remoteChanged: mergeResult.remoteChanged,
    folderId,
    fileId,
    peerName: gdConfig.accountEmail ? `Google Drive (${gdConfig.accountEmail})` : 'Google Drive',
    linkedDevices,
    updatedToken,
  };
}
