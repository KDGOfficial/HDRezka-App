import {
  Collection,
  CollectionItem,
  FavoriteItem,
  LinkedDeviceInfo,
  SearchHistoryEntry,
  UserProfile,
  UserSettings,
  WatchHistoryEntry,
} from './types';
import { SyncProgressEntry } from './sync';

export const LOCAL_BACKUP_FILENAME = 'hdrezka-backup.json';
export const LOCAL_BACKUP_PUBLIC_PATH = 'Documents/HDREZKA/hdrezka-backup.json';
export const LOCAL_BACKUP_SCHEMA_VERSION = 1 as const;

export interface LocalBackupProfileStore {
  watchHistory: WatchHistoryEntry[];
  playbackProgress: Record<string, SyncProgressEntry>;
  favorites: FavoriteItem[];
  collections: Collection[];
  collectionItems: CollectionItem[];
  searchHistory: SearchHistoryEntry[];
  settings: UserSettings;
  deletedFavorites: Record<string, number>;
  deletedHistory: Record<string, number>;
  deletedCollections: Record<string, number>;
  deletedCollectionItems: Record<string, number>;
  linkedDevices: Record<string, LinkedDeviceInfo>;
}

export interface LocalBackupSnapshot {
  schemaVersion: 1;
  exportedAt: number;
  platform: 'android' | 'windows';
  appVersion?: string;
  activeProfileId: string;
  profiles: UserProfile[];
  stores: Record<string, LocalBackupProfileStore>;
  hadGoogleDriveConnected?: boolean;
  googleDriveEmail?: string;
}

export interface LocalBackupInfo {
  supported: boolean;
  publicPath: string;
  privateExists?: boolean;
  publicExists?: boolean;
  lastSavedAt?: number;
  restoredFrom?: 'private' | 'public' | 'file' | null;
  restoredAt?: number;
  hadGoogleDriveWithoutToken?: boolean;
  googleDriveEmail?: string;
}

export function hasMeaningfulUserData(
  store: Partial<LocalBackupProfileStore> | null | undefined,
  profiles?: UserProfile[] | null
): boolean {
  if (Array.isArray(profiles) && profiles.length > 1) return true;
  if (!store) return false;
  if (Array.isArray(store.watchHistory) && store.watchHistory.length > 0) return true;
  if (Array.isArray(store.favorites) && store.favorites.length > 0) return true;
  if (Array.isArray(store.collections) && store.collections.length > 0) return true;
  if (Array.isArray(store.collectionItems) && store.collectionItems.length > 0) return true;
  if (Array.isArray(store.searchHistory) && store.searchHistory.length > 0) return true;
  if (store.playbackProgress && Object.keys(store.playbackProgress).length > 0) return true;
  if (Array.isArray(store.settings?.wishlist) && store.settings!.wishlist!.length > 0) return true;
  if (Array.isArray(store.settings?.episodeReminders) && store.settings!.episodeReminders!.length > 0) return true;
  if (store.settings?.interests?.onboardingCompleted) return true;
  const gd = store.settings?.sync?.googleDrive;
  if (gd?.connected && (gd.accessToken || gd.refreshToken)) return true;
  return false;
}

/**
 * Strips sensitive OAuth/API tokens before writing to public shared storage
 * (Documents/HDREZKA/hdrezka-backup.json), while keeping non-secret metadata
 * so the app knows Google Drive was linked and can offer 1-tap reconnect.
 */
export function sanitizeBackupForPublicStorage(snapshot: LocalBackupSnapshot): LocalBackupSnapshot {
  const clone: LocalBackupSnapshot = JSON.parse(JSON.stringify(snapshot));
  let hadGDrive = Boolean(clone.hadGoogleDriveConnected);
  let gdEmail = clone.googleDriveEmail || '';

  for (const profileStore of Object.values(clone.stores || {})) {
    const sync = profileStore?.settings?.sync;
    if (!sync) continue;
    sync.gistToken = '';
    sync.customToken = '';
    if (sync.googleDrive) {
      if (sync.googleDrive.connected || sync.googleDrive.refreshToken || sync.googleDrive.accessToken) {
        hadGDrive = true;
      }
      if (!gdEmail && sync.googleDrive.accountEmail) {
        gdEmail = sync.googleDrive.accountEmail;
      }
      sync.googleDrive = {
        ...sync.googleDrive,
        connected: false,
        accessToken: '',
        refreshToken: '',
        clientSecret: '',
        expiresAt: 0,
      };
    }
  }

  clone.hadGoogleDriveConnected = hadGDrive;
  if (gdEmail) clone.googleDriveEmail = gdEmail;
  return clone;
}

export function parseLocalBackupSnapshot(raw: string | null | undefined): LocalBackupSnapshot | null {
  if (!raw || typeof raw !== 'string') return null;
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  // Standard v1 multi-profile backup snapshot
  if (parsed.schemaVersion === 1 && parsed.stores && typeof parsed.stores === 'object') {
    const profiles: UserProfile[] = Array.isArray(parsed.profiles) ? parsed.profiles : [];
    const activeProfileId =
      typeof parsed.activeProfileId === 'string' && parsed.activeProfileId.trim()
        ? parsed.activeProfileId
        : 'default';
    return {
      schemaVersion: 1,
      exportedAt: Number(parsed.exportedAt) || 0,
      platform: parsed.platform === 'windows' ? 'windows' : 'android',
      appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion : undefined,
      activeProfileId,
      profiles,
      stores: parsed.stores,
      hadGoogleDriveConnected: Boolean(parsed.hadGoogleDriveConnected),
      googleDriveEmail: typeof parsed.googleDriveEmail === 'string' ? parsed.googleDriveEmail : undefined,
    };
  }

  // Fallback: manual exportData() single-profile JSON
  const looksLikeLegacyExport =
    Array.isArray(parsed.favorites) ||
    Array.isArray(parsed.watchHistory) ||
    Array.isArray(parsed.collections);
  if (looksLikeLegacyExport) {
    const now = Number(parsed.exportedAt) || Date.now();
    return {
      schemaVersion: 1,
      exportedAt: now,
      platform: 'android',
      activeProfileId: 'default',
      profiles: [],
      stores: {
        default: {
          watchHistory: Array.isArray(parsed.watchHistory) ? parsed.watchHistory : [],
          playbackProgress: parsed.playbackProgress && typeof parsed.playbackProgress === 'object' ? parsed.playbackProgress : {},
          favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
          collections: Array.isArray(parsed.collections) ? parsed.collections : [],
          collectionItems: Array.isArray(parsed.collectionItems) ? parsed.collectionItems : [],
          searchHistory: Array.isArray(parsed.searchHistory) ? parsed.searchHistory : [],
          settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : ({} as UserSettings),
          deletedFavorites: parsed.deletedFavorites || {},
          deletedHistory: parsed.deletedHistory || {},
          deletedCollections: parsed.deletedCollections || {},
          deletedCollectionItems: parsed.deletedCollectionItems || {},
          linkedDevices: parsed.linkedDevices || {},
        },
      },
    };
  }

  return null;
}

export function pickBestBackupSnapshot(
  privateSnap: LocalBackupSnapshot | null,
  publicSnap: LocalBackupSnapshot | null
): { snapshot: LocalBackupSnapshot; source: 'private' | 'public' } | null {
  if (!privateSnap && !publicSnap) return null;
  if (privateSnap && !publicSnap) return { snapshot: privateSnap, source: 'private' };
  if (!privateSnap && publicSnap) return { snapshot: publicSnap, source: 'public' };

  const priv = privateSnap!;
  const pub = publicSnap!;
  if ((priv.exportedAt || 0) >= (pub.exportedAt || 0)) {
    return { snapshot: priv, source: 'private' };
  }

  // Public backup is newer; preserve OAuth credentials from private backup when emails match
  const merged: LocalBackupSnapshot = JSON.parse(JSON.stringify(pub));
  for (const [profileId, privStore] of Object.entries(priv.stores || {})) {
    const privGd = privStore?.settings?.sync?.googleDrive;
    const pubStore = merged.stores?.[profileId];
    if (!pubStore || !privGd?.connected || (!privGd.refreshToken && !privGd.accessToken)) continue;
    const pubGd = pubStore.settings?.sync?.googleDrive;
    const sameAccount =
      !pubGd?.accountEmail || !privGd.accountEmail || pubGd.accountEmail === privGd.accountEmail;
    if (sameAccount && pubStore.settings?.sync) {
      pubStore.settings.sync.googleDrive = {
        ...pubGd,
        ...privGd,
      };
    }
  }
  return { snapshot: merged, source: 'public' };
}
