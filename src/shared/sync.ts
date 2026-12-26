import {
  WatchHistoryEntry,
  FavoriteItem,
  Collection,
  CollectionItem,
  SearchHistoryEntry,
  UserInterestsProfile,
  GoogleDriveSyncConfig,
  LinkedDeviceInfo,
  SyncConfig,
  WishlistItem,
  EpisodeReminderItem,
} from './types';
import { AppPlatform } from './platform';
import { deduplicateWatchHistory } from './utils';

export interface SyncProgressEntry {
  currentTime: number;
  duration: number;
  updatedAt: number;
}

export interface SyncPayload {
  schemaVersion: 1;
  deviceId: string;
  deviceName: string;
  platform: AppPlatform;
  updatedAt: number;
  watchHistory: WatchHistoryEntry[];
  playbackProgress: Record<string, SyncProgressEntry>;
  favorites: FavoriteItem[];
  deletedFavorites: Record<string, number>;
  deletedHistory: Record<string, number>;
  collections?: Collection[];
  collectionItems?: CollectionItem[];
  deletedCollections?: Record<string, number>;
  deletedCollectionItems?: Record<string, number>;
  searchHistory?: SearchHistoryEntry[];
  interests?: UserInterestsProfile;
  wishlist?: WishlistItem[];
  episodeReminders?: EpisodeReminderItem[];
  linkedDevices?: Record<string, LinkedDeviceInfo>;
}

export interface SyncMergeResult {
  merged: SyncPayload;
  localChanged: boolean;
  remoteChanged: boolean;
  stats: {
    historyCount: number;
    progressCount: number;
    favoritesCount: number;
    collectionsCount: number;
    collectionItemsCount: number;
    linkedDevicesCount: number;
  };
}

export interface SyncStatus {
  state: 'idle' | 'syncing' | 'synced' | 'error';
  lastSyncedAt?: number;
  error?: string;
  peerName?: string;
  lanUrls?: string[];
  lanPin?: string;
  lanPort?: number;
  lanServerRunning?: boolean;
  localOnlyBlocked?: boolean;
  linkedDevices?: LinkedDeviceInfo[];
  googleDrive?: {
    connected: boolean;
    accountEmail?: string;
    folderId?: string;
    lastSyncedAt?: number;
    error?: string;
    hasBuiltInOAuth?: boolean;
  };
}

export const DEFAULT_SYNC_PORT = 38472;

export function generateDeviceId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `dev_${ts}_${rand}`;
}

export function generateSyncPin(): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return String(num);
}

export function createDefaultGoogleDriveConfig(): GoogleDriveSyncConfig {
  return {
    enabled: false,
    connected: false,
    accountEmail: '',
    accessToken: '',
    refreshToken: '',
    expiresAt: 0,
    clientId: '',
    clientSecret: '',
    folderId: '',
    fileId: '',
    lastSyncedAt: undefined,
    reminderDismissed: false,
    reminderDismissedAt: undefined,
    lastReminderAt: undefined,
  };
}

export function createDefaultSyncConfig(platform: AppPlatform = 'windows'): SyncConfig {
  return {
    enabled: false,
    mode: 'lan',
    deviceId: generateDeviceId(),
    deviceName: platform === 'android' ? 'Android' : 'Windows PC',
    lanServerEnabled: platform === 'windows',
    lanServerPort: DEFAULT_SYNC_PORT,
    lanPin: generateSyncPin(),
    lanHostUrl: '',
    gistToken: '',
    gistId: '',
    customUrl: '',
    customToken: '',
    googleDrive: createDefaultGoogleDriveConfig(),
    autoSyncIntervalSec: 30,
  };
}

export function formatSyncCode(hostIp: string, port: number, pin: string): string {
  const cleanHost = hostIp.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return `hdrezka-sync://${cleanHost}:${port}/${pin}`;
}

export function parseSyncCode(raw: string): { hostUrl: string; pin: string } | null {
  const input = (raw || '').trim();
  if (!input) return null;

  // Format 1: hdrezka-sync://192.168.1.5:38472/482910
  const uriMatch = input.match(/^hdrezka-sync:\/\/([^/\s]+)\/(\d{4,12})$/i);
  if (uriMatch) {
    return {
      hostUrl: `http://${uriMatch[1]}`,
      pin: uriMatch[2],
    };
  }

  // Format 2: http(s)://192.168.1.5:38472#482910 or 192.168.1.5:38472#482910
  const hashMatch = input.match(/^(?:(https?:\/\/))?([^#\s/]+)(?:\/[^#]*)?#(\d{4,12})$/i);
  if (hashMatch) {
    const proto = hashMatch[1] || 'http://';
    return {
      hostUrl: `${proto}${hashMatch[2]}`,
      pin: hashMatch[3],
    };
  }

  // Format 3: 192.168.1.5:38472 482910
  const spaceMatch = input.match(/^(?:(https?:\/\/))?([^\s/]+)\s+(\d{4,12})$/i);
  if (spaceMatch) {
    const proto = spaceMatch[1] || 'http://';
    return {
      hostUrl: `${proto}${spaceMatch[2]}`,
      pin: spaceMatch[3],
    };
  }

  return null;
}

function normalizeProgressEntry(
  raw: { currentTime?: number; duration?: number; updatedAt?: number } | undefined,
  fallbackTs: number
): SyncProgressEntry {
  return {
    currentTime: Number(raw?.currentTime) || 0,
    duration: Number(raw?.duration) || 0,
    updatedAt: Number(raw?.updatedAt) || fallbackTs,
  };
}

/**
 * Deterministic, conflict-free CRDT-style timestamp merge of watch history,
 * playback progress, and favorites between two devices (e.g. PC <-> Android).
 */
export function mergeSyncPayloads(local: SyncPayload, remote: SyncPayload): SyncMergeResult {
  const now = Date.now();
  let localChanged = false;
  let remoteChanged = false;

  // 1. Merge deletion tombstones (keep latest deletion timestamp per item)
  const deletedHistory: Record<string, number> = { ...(local.deletedHistory || {}) };
  for (const [id, ts] of Object.entries(remote.deletedHistory || {})) {
    const numTs = Number(ts) || 0;
    if (numTs > (deletedHistory[id] || 0)) {
      deletedHistory[id] = numTs;
      localChanged = true;
    }
  }
  for (const [id, ts] of Object.entries(local.deletedHistory || {})) {
    if ((Number(ts) || 0) > (remote.deletedHistory?.[id] || 0)) {
      remoteChanged = true;
    }
  }

  const deletedFavorites: Record<string, number> = { ...(local.deletedFavorites || {}) };
  for (const [id, ts] of Object.entries(remote.deletedFavorites || {})) {
    const numTs = Number(ts) || 0;
    if (numTs > (deletedFavorites[id] || 0)) {
      deletedFavorites[id] = numTs;
      localChanged = true;
    }
  }
  for (const [id, ts] of Object.entries(local.deletedFavorites || {})) {
    if ((Number(ts) || 0) > (remote.deletedFavorites?.[id] || 0)) {
      remoteChanged = true;
    }
  }

  // 2. Merge watchHistory by id (newest watchedAt wins; tie-breaker: further currentTime)
  const localHistMap = new Map<string, WatchHistoryEntry>();
  for (const h of local.watchHistory || []) {
    if (h && h.id) localHistMap.set(h.id, h);
  }
  const remoteHistMap = new Map<string, WatchHistoryEntry>();
  for (const h of remote.watchHistory || []) {
    if (h && h.id) remoteHistMap.set(h.id, h);
  }

  const mergedHistMap = new Map<string, WatchHistoryEntry>();
  const allHistIds = new Set([...localHistMap.keys(), ...remoteHistMap.keys()]);

  for (const id of allHistIds) {
    const l = localHistMap.get(id);
    const r = remoteHistMap.get(id);
    const delTs = deletedHistory[id] || 0;

    const lAlive = l && (Number(l.lastWatchedAt) || 0) > delTs ? l : undefined;
    const rAlive = r && (Number(r.lastWatchedAt) || 0) > delTs ? r : undefined;

    if (!lAlive && !rAlive) {
      if (l) localChanged = true;
      if (r) remoteChanged = true;
      continue;
    }

    if (lAlive && !rAlive) {
      mergedHistMap.set(id, lAlive);
      remoteChanged = true;
      continue;
    }
    if (!lAlive && rAlive) {
      mergedHistMap.set(id, rAlive);
      localChanged = true;
      continue;
    }

    // Both alive
    const lTs = Number(lAlive!.lastWatchedAt) || 0;
    const rTs = Number(rAlive!.lastWatchedAt) || 0;
    if (rTs > lTs || (rTs === lTs && (rAlive!.currentTime || 0) > (lAlive!.currentTime || 0))) {
      mergedHistMap.set(id, rAlive!);
      localChanged = true;
    } else if (lTs > rTs || (lTs === rTs && (lAlive!.currentTime || 0) > (rAlive!.currentTime || 0))) {
      mergedHistMap.set(id, lAlive!);
      remoteChanged = true;
    } else {
      mergedHistMap.set(id, lAlive!);
    }
  }

  const preDedupCount = mergedHistMap.size;
  const mergedWatchHistory = deduplicateWatchHistory(Array.from(mergedHistMap.values())).slice(0, 500);
  if (mergedWatchHistory.length < preDedupCount) {
    if ((local.watchHistory || []).length > mergedWatchHistory.length) localChanged = true;
    if ((remote.watchHistory || []).length > mergedWatchHistory.length) remoteChanged = true;
  }

  // 3. Merge playbackProgress by key (latest updatedAt wins; tie-breaker: further currentTime)
  const localProg = local.playbackProgress || {};
  const remoteProg = remote.playbackProgress || {};
  const mergedProgress: Record<string, SyncProgressEntry> = {};
  const allProgKeys = new Set([...Object.keys(localProg), ...Object.keys(remoteProg)]);

  for (const key of allProgKeys) {
    const lRaw = localProg[key];
    const rRaw = remoteProg[key];
    if (lRaw && !rRaw) {
      mergedProgress[key] = normalizeProgressEntry(lRaw, local.updatedAt || now);
      remoteChanged = true;
    } else if (!lRaw && rRaw) {
      mergedProgress[key] = normalizeProgressEntry(rRaw, remote.updatedAt || now);
      localChanged = true;
    } else if (lRaw && rRaw) {
      const l = normalizeProgressEntry(lRaw, local.updatedAt || 0);
      const r = normalizeProgressEntry(rRaw, remote.updatedAt || 0);
      if (r.updatedAt > l.updatedAt || (r.updatedAt === l.updatedAt && r.currentTime > l.currentTime)) {
        mergedProgress[key] = r;
        localChanged = true;
      } else if (l.updatedAt > r.updatedAt || (l.updatedAt === r.updatedAt && l.currentTime > r.currentTime)) {
        mergedProgress[key] = l;
        remoteChanged = true;
      } else {
        mergedProgress[key] = l;
      }
    }
  }

  // 4. Merge favorites by mediaId with deletion tombstones
  const localFavMap = new Map<string, FavoriteItem>();
  for (const f of local.favorites || []) {
    if (f && f.mediaId) localFavMap.set(f.mediaId, f);
  }
  const remoteFavMap = new Map<string, FavoriteItem>();
  for (const f of remote.favorites || []) {
    if (f && f.mediaId) remoteFavMap.set(f.mediaId, f);
  }

  const mergedFavMap = new Map<string, FavoriteItem>();
  const allFavIds = new Set([...localFavMap.keys(), ...remoteFavMap.keys()]);

  for (const mediaId of allFavIds) {
    const l = localFavMap.get(mediaId);
    const r = remoteFavMap.get(mediaId);
    const delTs = deletedFavorites[mediaId] || 0;

    const lAlive = l && (Number(l.addedAt) || 0) > delTs ? l : undefined;
    const rAlive = r && (Number(r.addedAt) || 0) > delTs ? r : undefined;

    if (!lAlive && !rAlive) {
      if (l) localChanged = true;
      if (r) remoteChanged = true;
      continue;
    }
    if (lAlive && !rAlive) {
      mergedFavMap.set(mediaId, lAlive);
      remoteChanged = true;
      continue;
    }
    if (!lAlive && rAlive) {
      mergedFavMap.set(mediaId, rAlive);
      localChanged = true;
      continue;
    }
    if ((rAlive!.addedAt || 0) > (lAlive!.addedAt || 0)) {
      mergedFavMap.set(mediaId, rAlive!);
      localChanged = true;
    } else {
      mergedFavMap.set(mediaId, lAlive!);
      if ((lAlive!.addedAt || 0) > (rAlive!.addedAt || 0)) {
        remoteChanged = true;
      }
    }
  }

  const mergedFavorites = Array.from(mergedFavMap.values()).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));

  // 5. Merge collection & collection-item tombstones
  const deletedCollections: Record<string, number> = { ...(local.deletedCollections || {}) };
  for (const [id, ts] of Object.entries(remote.deletedCollections || {})) {
    const numTs = Number(ts) || 0;
    if (numTs > (deletedCollections[id] || 0)) {
      deletedCollections[id] = numTs;
      localChanged = true;
    }
  }
  for (const [id, ts] of Object.entries(local.deletedCollections || {})) {
    if ((Number(ts) || 0) > (remote.deletedCollections?.[id] || 0)) {
      remoteChanged = true;
    }
  }

  const deletedCollectionItems: Record<string, number> = { ...(local.deletedCollectionItems || {}) };
  for (const [key, ts] of Object.entries(remote.deletedCollectionItems || {})) {
    const numTs = Number(ts) || 0;
    if (numTs > (deletedCollectionItems[key] || 0)) {
      deletedCollectionItems[key] = numTs;
      localChanged = true;
    }
  }
  for (const [key, ts] of Object.entries(local.deletedCollectionItems || {})) {
    if ((Number(ts) || 0) > (remote.deletedCollectionItems?.[key] || 0)) {
      remoteChanged = true;
    }
  }

  // 6. Merge collections by id with tombstones (PC & Android collections union-merged, never overwriting)
  const localColMap = new Map<string, Collection>();
  for (const c of local.collections || []) {
    if (c && c.id) localColMap.set(c.id, c);
  }
  const remoteColMap = new Map<string, Collection>();
  for (const c of remote.collections || []) {
    if (c && c.id) remoteColMap.set(c.id, c);
  }

  const mergedColMap = new Map<string, Collection>();
  const allColIds = new Set([...localColMap.keys(), ...remoteColMap.keys()]);
  for (const id of allColIds) {
    const l = localColMap.get(id);
    const r = remoteColMap.get(id);
    const delTs = deletedCollections[id] || 0;
    const lTs = l ? Math.max(Number(l.updatedAt) || 0, Number(l.createdAt) || 0) : 0;
    const rTs = r ? Math.max(Number(r.updatedAt) || 0, Number(r.createdAt) || 0) : 0;
    const lAlive = l && lTs > delTs ? l : undefined;
    const rAlive = r && rTs > delTs ? r : undefined;

    if (!lAlive && !rAlive) {
      if (l) localChanged = true;
      if (r) remoteChanged = true;
      continue;
    }
    if (lAlive && !rAlive) {
      mergedColMap.set(id, lAlive);
      remoteChanged = true;
      continue;
    }
    if (!lAlive && rAlive) {
      mergedColMap.set(id, rAlive);
      localChanged = true;
      continue;
    }
    if (rTs > lTs) {
      mergedColMap.set(id, rAlive!);
      localChanged = true;
    } else {
      mergedColMap.set(id, lAlive!);
      if (lTs > rTs) remoteChanged = true;
    }
  }
  const mergedCollections = Array.from(mergedColMap.values()).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

  // 7. Merge collectionItems by `${collectionId}:${mediaId}`
  const localCiMap = new Map<string, CollectionItem>();
  for (const ci of local.collectionItems || []) {
    if (ci?.collectionId && ci?.mediaId) localCiMap.set(`${ci.collectionId}:${ci.mediaId}`, ci);
  }
  const remoteCiMap = new Map<string, CollectionItem>();
  for (const ci of remote.collectionItems || []) {
    if (ci?.collectionId && ci?.mediaId) remoteCiMap.set(`${ci.collectionId}:${ci.mediaId}`, ci);
  }

  const mergedCiMap = new Map<string, CollectionItem>();
  const allCiKeys = new Set([...localCiMap.keys(), ...remoteCiMap.keys()]);
  for (const key of allCiKeys) {
    const l = localCiMap.get(key);
    const r = remoteCiMap.get(key);
    const colId = (l || r)!.collectionId;
    if (!mergedColMap.has(colId)) {
      if (l) localChanged = true;
      if (r) remoteChanged = true;
      continue;
    }
    const delTs = deletedCollectionItems[key] || 0;
    const lAlive = l && (Number(l.addedAt) || 0) > delTs ? l : undefined;
    const rAlive = r && (Number(r.addedAt) || 0) > delTs ? r : undefined;

    if (!lAlive && !rAlive) {
      if (l) localChanged = true;
      if (r) remoteChanged = true;
      continue;
    }
    if (lAlive && !rAlive) {
      mergedCiMap.set(key, lAlive);
      remoteChanged = true;
      continue;
    }
    if (!lAlive && rAlive) {
      mergedCiMap.set(key, rAlive);
      localChanged = true;
      continue;
    }
    if ((rAlive!.addedAt || 0) > (lAlive!.addedAt || 0)) {
      mergedCiMap.set(key, rAlive!);
      localChanged = true;
    } else {
      mergedCiMap.set(key, lAlive!);
      if ((lAlive!.addedAt || 0) > (rAlive!.addedAt || 0)) remoteChanged = true;
    }
  }
  const mergedCollectionItems = Array.from(mergedCiMap.values()).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));

  // 8. Merge searchHistory (union by lowercase query, latest searchedAt wins)
  const localSearchMap = new Map<string, SearchHistoryEntry>();
  const searchMap = new Map<string, SearchHistoryEntry>();
  for (const s of local.searchHistory || []) {
    if (s?.query) {
      const key = s.query.toLowerCase();
      localSearchMap.set(key, s);
      searchMap.set(key, s);
    }
  }
  const remoteSearchMap = new Map<string, SearchHistoryEntry>();
  for (const s of remote.searchHistory || []) {
    if (!s?.query) continue;
    const key = s.query.toLowerCase();
    remoteSearchMap.set(key, s);
    const prev = searchMap.get(key);
    if (!prev || (s.searchedAt || 0) > (prev.searchedAt || 0)) {
      searchMap.set(key, s);
      localChanged = true;
    }
  }
  for (const [key, s] of localSearchMap.entries()) {
    const r = remoteSearchMap.get(key);
    if (!r || (s.searchedAt || 0) > (r.searchedAt || 0)) {
      remoteChanged = true;
    }
  }
  const mergedSearchHistory = Array.from(searchMap.values())
    .sort((a, b) => (b.searchedAt || 0) - (a.searchedAt || 0))
    .slice(0, 50);

  // 9. Merge interests profile (newer updatedAt wins, union favorite genres/types)
  let mergedInterests: UserInterestsProfile | undefined = local.interests || remote.interests;
  if (local.interests && remote.interests) {
    const lUpd = Number(local.interests.updatedAt) || 0;
    const rUpd = Number(remote.interests.updatedAt) || 0;
    const base = rUpd > lUpd ? remote.interests : local.interests;
    const other = rUpd > lUpd ? local.interests : remote.interests;
    const mergedGenreScores = { ...(other.genreScores || {}) };
    for (const [g, sig] of Object.entries(base.genreScores || {})) {
      const prev = mergedGenreScores[g];
      if (!prev || (sig.updatedAt || 0) >= (prev.updatedAt || 0)) {
        mergedGenreScores[g] = sig;
      }
    }
    const mergedTypeScores = { ...(other.typeScores || {}) };
    for (const [k, sig] of Object.entries(base.typeScores || {})) {
      if (!sig) continue;
      const prev = mergedTypeScores[k as keyof typeof mergedTypeScores];
      if (!prev || (sig.updatedAt || 0) >= (prev.updatedAt || 0)) {
        mergedTypeScores[k as keyof typeof mergedTypeScores] = sig;
      }
    }
    mergedInterests = {
      onboardingCompleted: Boolean(local.interests.onboardingCompleted || remote.interests.onboardingCompleted),
      favoriteGenres: Array.from(new Set([...(base.favoriteGenres || []), ...(other.favoriteGenres || [])])),
      favoriteTypes: Array.from(new Set([...(base.favoriteTypes || []), ...(other.favoriteTypes || [])])),
      genreScores: mergedGenreScores,
      typeScores: mergedTypeScores,
      updatedAt: Math.max(lUpd, rUpd),
    };
    if (rUpd > lUpd) localChanged = true;
    else if (lUpd > rUpd) remoteChanged = true;
  } else if (!local.interests && remote.interests) {
    localChanged = true;
  } else if (local.interests && !remote.interests) {
    remoteChanged = true;
  }

  // 9b. Merge wishlist (union by mediaId; newer addedAt/notifiedAt wins)
  const localWishMap = new Map<string, WishlistItem>();
  for (const w of local.wishlist || []) {
    if (w?.mediaId) localWishMap.set(w.mediaId, w);
  }
  const remoteWishMap = new Map<string, WishlistItem>();
  for (const w of remote.wishlist || []) {
    if (w?.mediaId) remoteWishMap.set(w.mediaId, w);
  }
  const mergedWishMap = new Map<string, WishlistItem>();
  for (const mediaId of new Set([...localWishMap.keys(), ...remoteWishMap.keys()])) {
    const l = localWishMap.get(mediaId);
    const r = remoteWishMap.get(mediaId);
    if (l && !r) {
      mergedWishMap.set(mediaId, l);
      remoteChanged = true;
    } else if (!l && r) {
      mergedWishMap.set(mediaId, r);
      localChanged = true;
    } else if (l && r) {
      const lTs = Math.max(Number(l.notifiedAt) || 0, Number(l.addedAt) || 0);
      const rTs = Math.max(Number(r.notifiedAt) || 0, Number(r.addedAt) || 0);
      if (rTs > lTs) {
        mergedWishMap.set(mediaId, r);
        localChanged = true;
      } else {
        mergedWishMap.set(mediaId, l);
        if (lTs > rTs) remoteChanged = true;
      }
    }
  }
  const mergedWishlist = Array.from(mergedWishMap.values()).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));

  // 9c. Merge episodeReminders (union by mediaId; newer addedAt/lastNotifiedAt wins)
  const localRemMap = new Map<string, EpisodeReminderItem>();
  for (const r of local.episodeReminders || []) {
    if (r?.mediaId) localRemMap.set(r.mediaId, r);
  }
  const remoteRemMap = new Map<string, EpisodeReminderItem>();
  for (const r of remote.episodeReminders || []) {
    if (r?.mediaId) remoteRemMap.set(r.mediaId, r);
  }
  const mergedRemMap = new Map<string, EpisodeReminderItem>();
  for (const mediaId of new Set([...localRemMap.keys(), ...remoteRemMap.keys()])) {
    const l = localRemMap.get(mediaId);
    const r = remoteRemMap.get(mediaId);
    if (l && !r) {
      mergedRemMap.set(mediaId, l);
      remoteChanged = true;
    } else if (!l && r) {
      mergedRemMap.set(mediaId, r);
      localChanged = true;
    } else if (l && r) {
      const lTs = Math.max(Number(l.lastNotifiedAt) || 0, Number(l.addedAt) || 0);
      const rTs = Math.max(Number(r.lastNotifiedAt) || 0, Number(r.addedAt) || 0);
      if (rTs > lTs) {
        mergedRemMap.set(mediaId, r);
        localChanged = true;
      } else {
        mergedRemMap.set(mediaId, l);
        if (lTs > rTs) remoteChanged = true;
      }
    }
  }
  const mergedEpisodeReminders = Array.from(mergedRemMap.values()).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));

  // 10. Link devices registry (records both PC and Android so they stay linked in the shared cloud record)
  const localLinked = local.linkedDevices || {};
  const linkedDevices: Record<string, LinkedDeviceInfo> = { ...localLinked };
  const upsertDevice = (dev: LinkedDeviceInfo, fromRemote: boolean) => {
    if (!dev.deviceId) return;
    const prev = linkedDevices[dev.deviceId];
    if (!prev || dev.lastSyncedAt > prev.lastSyncedAt) {
      linkedDevices[dev.deviceId] = dev;
      if (fromRemote && dev.deviceId !== local.deviceId) {
        localChanged = true;
      }
    }
  };
  for (const dev of Object.values(remote.linkedDevices || {})) {
    if (dev?.deviceId) upsertDevice(dev, true);
  }
  if (remote.deviceId) {
    upsertDevice(
      {
        deviceId: remote.deviceId,
        deviceName: remote.deviceName || (remote.platform === 'android' ? 'Android' : 'Windows PC'),
        platform: remote.platform || 'windows',
        lastSyncedAt: remote.updatedAt || now,
      },
      true
    );
  }
  if (local.deviceId) {
    const prevRemoteHasLocal = Boolean(remote.linkedDevices?.[local.deviceId] || remote.deviceId === local.deviceId);
    if (!prevRemoteHasLocal) remoteChanged = true;
    upsertDevice(
      {
        deviceId: local.deviceId,
        deviceName: local.deviceName || (local.platform === 'android' ? 'Android' : 'Windows PC'),
        platform: local.platform || 'windows',
        lastSyncedAt: now,
      },
      false
    );
  }

  const merged: SyncPayload = {
    schemaVersion: 1,
    deviceId: local.deviceId,
    deviceName: local.deviceName,
    platform: local.platform,
    updatedAt: Math.max(now, local.updatedAt || 0, remote.updatedAt || 0),
    watchHistory: mergedWatchHistory,
    playbackProgress: mergedProgress,
    favorites: mergedFavorites,
    deletedFavorites,
    deletedHistory,
    collections: mergedCollections,
    collectionItems: mergedCollectionItems,
    deletedCollections,
    deletedCollectionItems,
    searchHistory: mergedSearchHistory,
    ...(mergedInterests ? { interests: mergedInterests } : {}),
    ...(mergedWishlist.length > 0 ? { wishlist: mergedWishlist } : {}),
    ...(mergedEpisodeReminders.length > 0 ? { episodeReminders: mergedEpisodeReminders } : {}),
    linkedDevices,
  };

  return {
    merged,
    localChanged,
    remoteChanged,
    stats: {
      historyCount: mergedWatchHistory.length,
      progressCount: Object.keys(mergedProgress).length,
      favoritesCount: mergedFavorites.length,
      collectionsCount: mergedCollections.length,
      collectionItemsCount: mergedCollectionItems.length,
      linkedDevicesCount: Object.keys(linkedDevices).length,
    },
  };
}

const GIST_FILENAME = 'hdrezka-sync.json';

/**
 * Performs a two-way sync against the configured transport:
 * - 'lan': POST local payload to PC LAN Sync Server, receive merged payload
 * - 'gist': GET private GitHub Gist, merge locally, PATCH if remoteChanged (auto-creates gist if gistId empty)
 * - 'custom': GET/PUT JSON payload to a user-provided HTTP endpoint
 */
export async function syncWithRemote(
  config: SyncConfig,
  localPayload: SyncPayload,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<{ merged: SyncPayload; localChanged: boolean; peerName?: string; createdGistId?: string }> {
  if (!config.enabled || config.mode === 'gdrive') {
    return { merged: localPayload, localChanged: false };
  }

  if (config.mode === 'lan') {
    const baseUrl = (config.lanHostUrl || '').trim().replace(/\/+$/, '');
    const pin = (config.lanPin || '').trim();
    if (!baseUrl) {
      throw new Error('LAN host URL is not configured');
    }
    const res = await fetchImpl(`${baseUrl}/api/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sync-Pin': pin,
      },
      body: JSON.stringify(localPayload),
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error('Invalid Sync PIN');
    }
    if (!res.ok) {
      throw new Error(`LAN sync failed (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { merged?: SyncPayload; peerName?: string };
    if (!data?.merged) {
      throw new Error('Invalid response from LAN sync server');
    }
    const check = mergeSyncPayloads(localPayload, data.merged);
    return {
      merged: check.merged,
      localChanged: check.localChanged,
      peerName: data.peerName || 'Windows PC',
    };
  }

  if (config.mode === 'gist') {
    const token = (config.gistToken || '').trim();
    if (!token) {
      throw new Error('GitHub token is required for Gist sync');
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'HDREZKA-App',
    };

    const gistId = (config.gistId || '').trim();
    if (!gistId) {
      // Create a new private Gist automatically
      const createRes = await fetchImpl('https://api.github.com/gists', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          description: 'HDREZKA Watch History & Progress Auto-Sync',
          public: false,
          files: {
            [GIST_FILENAME]: {
              content: JSON.stringify(localPayload, null, 2),
            },
          },
        }),
      });
      if (!createRes.ok) {
        throw new Error(`Failed to create GitHub Gist (HTTP ${createRes.status})`);
      }
      const created = (await createRes.json()) as { id?: string };
      return {
        merged: localPayload,
        localChanged: false,
        peerName: 'GitHub Gist',
        createdGistId: created.id,
      };
    }

    const getRes = await fetchImpl(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      method: 'GET',
      headers,
    });
    if (!getRes.ok) {
      throw new Error(`Failed to read GitHub Gist (HTTP ${getRes.status})`);
    }
    const gistData = (await getRes.json()) as {
      files?: Record<string, { content?: string }>;
    };
    const rawContent = gistData?.files?.[GIST_FILENAME]?.content;
    let remotePayload: SyncPayload | null = null;
    if (rawContent) {
      try {
        remotePayload = JSON.parse(rawContent) as SyncPayload;
      } catch {
        remotePayload = null;
      }
    }

    const result = remotePayload
      ? mergeSyncPayloads(localPayload, remotePayload)
      : { merged: localPayload, localChanged: false, remoteChanged: true };

    if (result.remoteChanged || !remotePayload) {
      const patchRes = await fetchImpl(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          files: {
            [GIST_FILENAME]: {
              content: JSON.stringify(result.merged, null, 2),
            },
          },
        }),
      });
      if (!patchRes.ok) {
        throw new Error(`Failed to update GitHub Gist (HTTP ${patchRes.status})`);
      }
    }

    return {
      merged: result.merged,
      localChanged: result.localChanged,
      peerName: remotePayload?.deviceName || 'GitHub Gist',
    };
  }

  // Custom HTTP Sync Endpoint
  const customUrl = (config.customUrl || '').trim();
  if (!customUrl) {
    throw new Error('Custom sync URL is not configured');
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.customToken?.trim()) {
    headers['Authorization'] = `Bearer ${config.customToken.trim()}`;
  }

  let remotePayload: SyncPayload | null = null;
  const getRes = await fetchImpl(customUrl, { method: 'GET', headers });
  if (getRes.ok) {
    try {
      const parsed = (await getRes.json()) as SyncPayload;
      if (parsed && parsed.schemaVersion === 1) {
        remotePayload = parsed;
      }
    } catch {
      remotePayload = null;
    }
  } else if (getRes.status !== 404) {
    throw new Error(`Custom sync GET failed (HTTP ${getRes.status})`);
  }

  const result = remotePayload
    ? mergeSyncPayloads(localPayload, remotePayload)
    : { merged: localPayload, localChanged: false, remoteChanged: true };

  if (result.remoteChanged || !remotePayload) {
    const putRes = await fetchImpl(customUrl, {
      method: 'PUT',
      headers,
      body: JSON.stringify(result.merged),
    });
    if (!putRes.ok) {
      throw new Error(`Custom sync PUT failed (HTTP ${putRes.status})`);
    }
  }

  return {
    merged: result.merged,
    localChanged: result.localChanged,
    peerName: remotePayload?.deviceName || 'Custom Sync',
  };
}
