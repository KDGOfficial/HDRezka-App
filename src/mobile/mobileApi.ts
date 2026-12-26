import { ProviderManager } from '../core/providers/manager';
import { appFetch, createTimeoutSignal, sortWorkingMirrorsByLatency } from '../core/providers/rezka/provider';
import { translateTitlesBatch, fetchSubtitleTrack } from '../core/providers/rezka/localization';
import { areSameWatchHistoryMedia, deduplicateWatchHistory } from '../shared/utils';
import {
  APP_VERSION,
  ANIME_MIRROR_SEEDS,
  DEFAULT_HOTKEYS,
  DEFAULT_MIRRORS,
  DEFAULT_SUBTITLE_STYLE,
  DEFAULT_USER_INTERESTS,
  DEFAULT_USER_SETTINGS,
  GITHUB_REPO,
  GITHUB_RELEASES_LATEST_URL,
  OPEN_MIRROR_SEEDS,
  compareVersions,
  getUpdateTier,
  isBadMirrorUrl,
} from '../shared/constants';
import {
  CatalogFilter,
  Collection,
  CollectionItem,
  FavoriteItem,
  LinkedDeviceInfo,
  SearchHistoryEntry,
  UpdateInfo,
  UserProfile,
  UserSettings,
  WatchHistoryEntry,
} from '../shared/types';
import {
  SyncPayload,
  SyncProgressEntry,
  SyncStatus,
  createDefaultGoogleDriveConfig,
  createDefaultSyncConfig,
  parseSyncCode,
  syncWithRemote,
} from '../shared/sync';
import {
  GDRIVE_SCOPES,
  computePkceChallenge,
  exchangeGoogleAuthCode,
  fetchGoogleUserEmail,
  generatePkceVerifier,
  getBuiltInGoogleOAuthConfig,
  syncWithGoogleDrive,
} from '../shared/googleDriveSync';
import {
  LOCAL_BACKUP_PUBLIC_PATH,
  LocalBackupInfo,
  LocalBackupSnapshot,
  hasMeaningfulUserData,
  parseLocalBackupSnapshot,
  pickBestBackupSnapshot,
  sanitizeBackupForPublicStorage,
} from '../shared/localBackup';

const STORAGE_KEY = 'hdrezka_mobile_db_v1';
const PROFILES_KEY = 'hdrezka_mobile_profiles_v1';
const DEFAULT_PROFILE_ID = 'default';
const LAST_VERSION_KEY = 'hdrezka_mobile_last_version';

interface MobileProfileRegistry {
  activeProfileId: string;
  profiles: UserProfile[];
}

interface MobileStorage {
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

function createDefaultProfile(): UserProfile {
  const now = Date.now();
  return {
    id: DEFAULT_PROFILE_ID,
    name: 'Основной',
    localOnly: false,
    avatarColor: '#FF333D',
    avatarEmoji: '🎬',
    createdAt: now,
    updatedAt: now,
  };
}

function getStorageKeyForProfile(profileId: string): string {
  if (!profileId || profileId === DEFAULT_PROFILE_ID) return STORAGE_KEY;
  return `${STORAGE_KEY}_${profileId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

function loadProfileRegistry(): MobileProfileRegistry {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
        const hasDefault = parsed.profiles.some((p: any) => p?.id === DEFAULT_PROFILE_ID);
        const profiles: UserProfile[] = hasDefault
          ? parsed.profiles
          : [createDefaultProfile(), ...parsed.profiles];
        const activeProfileId = profiles.some((p) => p.id === parsed.activeProfileId)
          ? parsed.activeProfileId
          : DEFAULT_PROFILE_ID;
        return { activeProfileId, profiles };
      }
    }
  } catch {}
  const initial: MobileProfileRegistry = {
    activeProfileId: DEFAULT_PROFILE_ID,
    profiles: [createDefaultProfile()],
  };
  saveProfileRegistry(initial);
  return initial;
}

function saveProfileRegistry(registry: MobileProfileRegistry): void {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(registry));
  } catch {}
}

function createDefaultStorage(): MobileStorage {
  return {
    watchHistory: [],
    playbackProgress: {},
    favorites: [],
    collections: [],
    collectionItems: [],
    searchHistory: [],
    settings: {
      ...DEFAULT_USER_SETTINGS,
      hotkeys: { ...DEFAULT_HOTKEYS },
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
      interests: { ...DEFAULT_USER_INTERESTS },
      sync: createDefaultSyncConfig('android'),
    },
    deletedFavorites: {},
    deletedHistory: {},
    deletedCollections: {},
    deletedCollectionItems: {},
    linkedDevices: {},
  };
}

function normalizeStorage(parsed: any): MobileStorage {
  const base = createDefaultStorage();
  if (!parsed || typeof parsed !== 'object') return base;
  return {
    ...base,
    ...parsed,
    settings: {
      ...base.settings,
      ...(parsed.settings || {}),
      homeSections: { ...base.settings.homeSections, ...(parsed.settings?.homeSections || {}) },
      player: { ...base.settings.player, ...(parsed.settings?.player || {}) },
      hotkeys: { ...DEFAULT_HOTKEYS, ...(parsed.settings?.hotkeys || {}) },
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, ...(parsed.settings?.subtitleStyle || {}) },
      interests: { ...DEFAULT_USER_INTERESTS, ...(parsed.settings?.interests || {}) },
      sync: {
        ...createDefaultSyncConfig('android'),
        ...(parsed.settings?.sync || {}),
        googleDrive: {
          ...createDefaultGoogleDriveConfig(),
          ...(parsed.settings?.sync?.googleDrive || {}),
        },
      },
      app: { ...base.settings.app, ...(parsed.settings?.app || {}) },
    },
    deletedFavorites: parsed.deletedFavorites || {},
    deletedHistory: parsed.deletedHistory || {},
    deletedCollections: parsed.deletedCollections || {},
    deletedCollectionItems: parsed.deletedCollectionItems || {},
    linkedDevices: parsed.linkedDevices || {},
  };
}

function loadStorage(profileId = DEFAULT_PROFILE_ID): MobileStorage {
  try {
    const raw = localStorage.getItem(getStorageKeyForProfile(profileId));
    if (!raw) return createDefaultStorage();
    return normalizeStorage(JSON.parse(raw));
  } catch {
    return createDefaultStorage();
  }
}

function saveStorage(data: MobileStorage, profileId = DEFAULT_PROFILE_ID): void {
  try {
    localStorage.setItem(getStorageKeyForProfile(profileId), JSON.stringify(data));
  } catch (err) {
    console.warn('[MobileDB] Failed to persist storage:', err);
  }
}

export function selectAndroidRelease(releases: any[], channel: 'stable' | 'dev'): any | null {
  if (!Array.isArray(releases) || releases.length === 0) return null;
  const androidReleases = releases.filter(
    (r) => r && !r.draft && typeof r.tag_name === 'string' && /^android-v?/i.test(r.tag_name)
  );
  if (androidReleases.length === 0) return null;
  if (channel === 'dev') return androidReleases[0] || null;
  return androidReleases.find((r) => !r.prerelease) || null;
}

export function selectAndroidApkAsset(assets: any[]): any | null {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const apkAssets = assets.filter((a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk'));
  if (apkAssets.length === 0) return null;
  return apkAssets.find((a) => /android/i.test(a.name)) || apkAssets[0] || null;
}

export function createMobileApi() {
  let registry = loadProfileRegistry();
  let store = loadStorage(registry.activeProfileId);

  const getLocalBackupPlugin = () =>
    (typeof window !== 'undefined' ? (window as any)?.Capacitor?.Plugins?.LocalBackup : null) as
      | {
          writeBackup?: (args: { privateJson: string; publicJson: string }) => Promise<{
            ok?: boolean;
            privateSaved?: boolean;
            publicSaved?: boolean;
            publicPath?: string;
            updatedAt?: number;
          }>;
          readBackup?: () => Promise<{
            ok?: boolean;
            privateJson?: string;
            publicJson?: string;
            publicPath?: string;
          }>;
          getBackupInfo?: () => Promise<{
            supported?: boolean;
            publicPath?: string;
            privateExists?: boolean;
            publicExists?: boolean;
            privateUpdatedAt?: number;
          }>;
          pickBackupFile?: () => Promise<{
            ok?: boolean;
            cancelled?: boolean;
            content?: string;
            error?: string;
          }>;
        }
      | null;

  let initialRestoreComplete = false;
  let localBackupDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let localBackupState: LocalBackupInfo = {
    supported: Boolean(getLocalBackupPlugin()?.writeBackup),
    publicPath: LOCAL_BACKUP_PUBLIC_PATH,
    restoredFrom: null,
  };

  const buildLocalBackupSnapshot = (): LocalBackupSnapshot => {
    const stores: Record<string, MobileStorage> = {};
    let hadGDrive = false;
    let gdEmail = '';
    for (const p of registry.profiles) {
      const pStore = p.id === registry.activeProfileId ? store : loadStorage(p.id);
      stores[p.id] = pStore;
      const gd = pStore.settings?.sync?.googleDrive;
      if (gd?.connected && (gd.accessToken || gd.refreshToken)) {
        hadGDrive = true;
        if (!gdEmail && gd.accountEmail) gdEmail = gd.accountEmail;
      }
    }
    return {
      schemaVersion: 1,
      exportedAt: Date.now(),
      platform: 'android',
      appVersion: APP_VERSION,
      activeProfileId: registry.activeProfileId,
      profiles: registry.profiles.slice(),
      stores,
      hadGoogleDriveConnected: hadGDrive,
      ...(gdEmail ? { googleDriveEmail: gdEmail } : {}),
    };
  };

  const saveLocalBackupNow = async (): Promise<{ ok: boolean; info: LocalBackupInfo }> => {
    const plugin = getLocalBackupPlugin();
    if (!plugin?.writeBackup) {
      localBackupState = { ...localBackupState, supported: false };
      return { ok: false, info: { ...localBackupState } };
    }
    try {
      const snapshot = buildLocalBackupSnapshot();
      const publicSnapshot = sanitizeBackupForPublicStorage(snapshot);
      const res = await plugin.writeBackup({
        privateJson: JSON.stringify(snapshot),
        publicJson: JSON.stringify(publicSnapshot, null, 2),
      });
      const now = res?.updatedAt || Date.now();
      localBackupState = {
        ...localBackupState,
        supported: true,
        publicPath: res?.publicPath || LOCAL_BACKUP_PUBLIC_PATH,
        privateExists: Boolean(res?.privateSaved ?? localBackupState.privateExists),
        publicExists: Boolean(res?.publicSaved ?? localBackupState.publicExists),
        lastSavedAt: res?.ok ? now : localBackupState.lastSavedAt,
      };
      return { ok: Boolean(res?.ok), info: { ...localBackupState } };
    } catch {
      return { ok: false, info: { ...localBackupState } };
    }
  };

  const scheduleLocalBackupSave = () => {
    if (!initialRestoreComplete) return;
    if (!getLocalBackupPlugin()?.writeBackup) return;
    if (!hasMeaningfulUserData(store, registry.profiles)) return;
    if (localBackupDebounceTimer) clearTimeout(localBackupDebounceTimer);
    localBackupDebounceTimer = setTimeout(() => {
      localBackupDebounceTimer = null;
      saveLocalBackupNow().catch(() => {});
    }, 1200);
  };

  const persistStore = () => {
    saveStorage(store, registry.activeProfileId);
    scheduleLocalBackupSave();
  };
  // Ensure generated sync deviceId/PIN are persisted on first launch
  try {
    if (!localStorage.getItem(getStorageKeyForProfile(registry.activeProfileId))) {
      saveStorage(store, registry.activeProfileId);
    }
  } catch {}
  const getActiveProfile = (): UserProfile =>
    registry.profiles.find((p) => p.id === registry.activeProfileId) ||
    registry.profiles[0] ||
    createDefaultProfile();
  const isLocalOnlyProfile = () => Boolean(getActiveProfile()?.localOnly);

  const providerManager = ProviderManager.getInstance();

  const isStaleProxyMirror = (m?: string) => {
    if (!m) return true;
    if (isBadMirrorUrl(m)) return true;
    try {
      const h = new URL(m).hostname.toLowerCase();
      return h === 'localhost' || h === '127.0.0.1';
    } catch {
      return false;
    }
  };

  const applyStoreMirrors = () => {
    const cleanMirrors = (store.settings.app.mirrors || DEFAULT_MIRRORS).filter((m) => !isStaleProxyMirror(m));
    if (cleanMirrors.length === 0) cleanMirrors.push(...OPEN_MIRROR_SEEDS);
    const activeMirror = isStaleProxyMirror(store.settings.app.activeMirror)
      ? cleanMirrors[0]
      : store.settings.app.activeMirror;
    store.settings.app.mirrors = cleanMirrors;
    store.settings.app.activeMirror = activeMirror;
    providerManager.getProvider().setMirrors(cleanMirrors);
    providerManager.getProvider().setActiveMirror(activeMirror);
  };
  applyStoreMirrors();

  const syncListeners = new Set<(info: { peerName?: string; at: number }) => void>();
  const updateProgressListeners = new Set<(progress: any) => void>();

  let syncStatus: SyncStatus = {
    state: 'idle',
    lastSyncedAt: store.settings.sync?.lastSyncedAt,
  };
  let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let isSyncInFlight = false;
  let gdriveSyncPromise: Promise<SyncStatus> | null = null;

  const buildStatus = (): SyncStatus => {
    const cfg = store.settings.sync || createDefaultSyncConfig('android');
    const gd = cfg.googleDrive || createDefaultGoogleDriveConfig();
    return {
      ...syncStatus,
      lastSyncedAt: syncStatus.lastSyncedAt || cfg.lastSyncedAt || gd.lastSyncedAt,
      localOnlyBlocked: isLocalOnlyProfile(),
      linkedDevices: Object.values(store.linkedDevices || {}).sort(
        (a, b) => (b.lastSyncedAt || 0) - (a.lastSyncedAt || 0)
      ),
      googleDrive: {
        connected: Boolean(gd.connected && (gd.accessToken || gd.refreshToken)),
        accountEmail: gd.accountEmail,
        folderId: gd.folderId,
        lastSyncedAt: gd.lastSyncedAt,
        error: syncStatus.googleDrive?.error,
        hasBuiltInOAuth: Boolean(
          gd.clientId ||
            getBuiltInGoogleOAuthConfig().androidClientId ||
            getBuiltInGoogleOAuthConfig().clientId
        ),
      },
    };
  };

  const exportSyncPayload = (): SyncPayload => {
    const cfg = store.settings.sync || createDefaultSyncConfig('android');
    return {
      schemaVersion: 1,
      deviceId: cfg.deviceId,
      deviceName: cfg.deviceName || 'Android',
      platform: 'android',
      updatedAt: Date.now(),
      watchHistory: store.watchHistory,
      playbackProgress: store.playbackProgress,
      favorites: store.favorites,
      deletedFavorites: store.deletedFavorites,
      deletedHistory: store.deletedHistory,
      collections: store.collections,
      collectionItems: store.collectionItems,
      deletedCollections: store.deletedCollections,
      deletedCollectionItems: store.deletedCollectionItems,
      searchHistory: store.searchHistory,
      ...(store.settings.interests ? { interests: store.settings.interests } : {}),
      ...(Array.isArray(store.settings.wishlist) && store.settings.wishlist.length > 0
        ? { wishlist: store.settings.wishlist }
        : {}),
      ...(Array.isArray(store.settings.episodeReminders) && store.settings.episodeReminders.length > 0
        ? { episodeReminders: store.settings.episodeReminders }
        : {}),
      linkedDevices: store.linkedDevices,
    };
  };

  const applySyncPayload = (payload: SyncPayload) => {
    store.watchHistory = payload.watchHistory || [];
    store.playbackProgress = payload.playbackProgress || {};
    store.favorites = payload.favorites || [];
    if (Array.isArray(payload.collections)) store.collections = payload.collections;
    if (Array.isArray(payload.collectionItems)) store.collectionItems = payload.collectionItems;
    if (Array.isArray(payload.searchHistory)) store.searchHistory = payload.searchHistory;
    if (payload.interests) store.settings.interests = payload.interests;
    if (Array.isArray(payload.wishlist) && payload.wishlist.length > 0) {
      store.settings.wishlist = payload.wishlist;
    }
    if (Array.isArray(payload.episodeReminders) && payload.episodeReminders.length > 0) {
      store.settings.episodeReminders = payload.episodeReminders;
    }
    store.deletedFavorites = payload.deletedFavorites || {};
    store.deletedHistory = payload.deletedHistory || {};
    store.deletedCollections = payload.deletedCollections || {};
    store.deletedCollectionItems = payload.deletedCollectionItems || {};
    store.linkedDevices = payload.linkedDevices || {};
    persistStore();
  };

  const runGoogleDriveSync = async (): Promise<SyncStatus> => {
    if (gdriveSyncPromise) return gdriveSyncPromise;
    const run = (async (): Promise<SyncStatus> => {
      if (isLocalOnlyProfile()) return buildStatus();
      const startedProfileId = registry.activeProfileId;
      const cfg = store.settings.sync || createDefaultSyncConfig('android');
      const gd = cfg.googleDrive || createDefaultGoogleDriveConfig();
      if (!gd.connected || (!gd.accessToken && !gd.refreshToken)) return buildStatus();

      syncStatus = {
        ...syncStatus,
        state: 'syncing',
        error: undefined,
        googleDrive: { ...syncStatus.googleDrive, connected: true, error: undefined },
      };
      try {
        const localPayload = exportSyncPayload();
        const res = await syncWithGoogleDrive(gd, localPayload);
        if (registry.activeProfileId !== startedProfileId || isLocalOnlyProfile()) {
          return buildStatus();
        }
        const liveSync = store.settings.sync || createDefaultSyncConfig('android');
        const liveGd = liveSync.googleDrive || createDefaultGoogleDriveConfig();
        if (!liveGd.connected) {
          return buildStatus();
        }
        if (res.localChanged || res.linkedDevices.length > 0) {
          applySyncPayload(res.merged);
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
            ? { accessToken: res.updatedToken.accessToken, expiresAt: res.updatedToken.expiresAt }
            : {}),
        };
        store.settings.sync = {
          ...liveSync,
          lastSyncedAt: now,
          googleDrive: nextGd,
        };
        persistStore();
        syncStatus = {
          ...syncStatus,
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
        if (res.localChanged) {
          for (const cb of syncListeners) {
            try {
              cb({ peerName: res.peerName, at: now });
            } catch {}
          }
        }
      } catch (err: any) {
        const msg = err?.message || 'Google Drive sync failed';
        const liveGd = store.settings.sync?.googleDrive || gd;
        syncStatus = {
          ...syncStatus,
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
      return buildStatus();
    })();
    gdriveSyncPromise = run;
    try {
      return await run;
    } finally {
      if (gdriveSyncPromise === run) gdriveSyncPromise = null;
    }
  };

  const runSync = async (): Promise<SyncStatus> => {
    if (isLocalOnlyProfile()) {
      return buildStatus();
    }
    const startedProfileId = registry.activeProfileId;
    const cfg = store.settings.sync || createDefaultSyncConfig('android');
    const gd = cfg.googleDrive || createDefaultGoogleDriveConfig();
    const shouldRunGDrive = Boolean(gd.connected && (gd.enabled || cfg.mode === 'gdrive'));
    const shouldRunPrimary = Boolean(cfg.enabled && cfg.mode !== 'gdrive');
    if (!shouldRunPrimary && !shouldRunGDrive) {
      return { ...buildStatus(), state: 'idle' };
    }
    if (isSyncInFlight) return buildStatus();
    isSyncInFlight = true;
    try {
      if (shouldRunPrimary) {
        syncStatus = { ...syncStatus, state: 'syncing', error: undefined };
        try {
          const localPayload = exportSyncPayload();
          const res = await syncWithRemote(cfg, localPayload);
          if (registry.activeProfileId !== startedProfileId || isLocalOnlyProfile()) {
            return buildStatus();
          }
          const liveSync = store.settings.sync || createDefaultSyncConfig('android');
          if (!liveSync.enabled) {
            return buildStatus();
          }
          if (res.localChanged) {
            applySyncPayload(res.merged);
          }
          const now = Date.now();
          store.settings.sync = {
            ...liveSync,
            lastSyncedAt: now,
            ...(res.createdGistId ? { gistId: res.createdGistId } : {}),
          };
          persistStore();
          syncStatus = {
            ...syncStatus,
            state: 'synced',
            lastSyncedAt: now,
            peerName: res.peerName,
            error: undefined,
          };
          if (res.localChanged) {
            for (const cb of syncListeners) {
              try {
                cb({ peerName: res.peerName, at: now });
              } catch {}
            }
          }
        } catch (err: any) {
          syncStatus = {
            ...syncStatus,
            state: 'error',
            error: err?.message || 'Sync failed',
          };
        }
      }

      if (shouldRunGDrive && registry.activeProfileId === startedProfileId && !isLocalOnlyProfile()) {
        await runGoogleDriveSync();
      }
    } finally {
      isSyncInFlight = false;
    }
    return buildStatus();
  };

  const scheduleAutoSync = () => {
    if (isLocalOnlyProfile()) return;
    const cfg = store.settings.sync;
    if (!cfg?.enabled && !cfg?.googleDrive?.connected) return;
    if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(() => {
      syncDebounceTimer = null;
      runSync().catch(() => {});
    }, 4000);
  };

  const applyBackupSnapshot = async (
    snapshot: LocalBackupSnapshot,
    source: 'private' | 'public' | 'file'
  ): Promise<boolean> => {
    const storeEntries = Object.entries(snapshot.stores || {});
    if (storeEntries.length === 0) return false;

    const restoredProfiles: UserProfile[] =
      Array.isArray(snapshot.profiles) && snapshot.profiles.length > 0
        ? snapshot.profiles.slice()
        : [createDefaultProfile()];
    if (!restoredProfiles.some((p) => p?.id === DEFAULT_PROFILE_ID)) {
      restoredProfiles.unshift(createDefaultProfile());
    }
    const nextActiveId = restoredProfiles.some((p) => p.id === snapshot.activeProfileId)
      ? snapshot.activeProfileId
      : DEFAULT_PROFILE_ID;

    const prevActiveId = registry.activeProfileId;
    registry = {
      activeProfileId: nextActiveId,
      profiles: restoredProfiles,
    };
    saveProfileRegistry(registry);

    for (const [profileId, rawProfileStore] of storeEntries) {
      const normalized = normalizeStorage(rawProfileStore);
      if (source === 'public' || source === 'file') {
        const existingStore = profileId === prevActiveId ? store : loadStorage(profileId);
        const existingGd = existingStore?.settings?.sync?.googleDrive;
        const incomingGd = normalized.settings?.sync?.googleDrive;
        const incomingHasLiveToken = Boolean(
          incomingGd?.connected && (incomingGd.accessToken || incomingGd.refreshToken)
        );
        const existingHasLiveToken = Boolean(
          existingGd?.connected && (existingGd.accessToken || existingGd.refreshToken)
        );
        const sameAccount =
          !incomingGd?.accountEmail ||
          !existingGd?.accountEmail ||
          incomingGd.accountEmail === existingGd.accountEmail;
        if (!incomingHasLiveToken && existingGd && existingHasLiveToken && sameAccount && normalized.settings?.sync) {
          normalized.settings.sync.googleDrive = {
            ...createDefaultGoogleDriveConfig(),
            ...incomingGd,
            ...existingGd,
          };
        }
      }
      saveStorage(normalized, profileId);
    }

    store = loadStorage(registry.activeProfileId);
    applyStoreMirrors();

    const gd = store.settings?.sync?.googleDrive;
    const hasLiveGDriveToken = Boolean(gd?.connected && (gd.accessToken || gd.refreshToken));
    const hadGDriveWithoutToken =
      !hasLiveGDriveToken && Boolean(snapshot.hadGoogleDriveConnected || gd?.accountEmail);

    const now = Date.now();
    localBackupState = {
      ...localBackupState,
      restoredFrom: source,
      restoredAt: now,
      hadGoogleDriveWithoutToken: hadGDriveWithoutToken,
      googleDriveEmail: snapshot.googleDriveEmail || gd?.accountEmail || undefined,
    };

    for (const cb of syncListeners) {
      try {
        cb({ peerName: source === 'private' ? 'Android Auto Backup' : 'Local Backup', at: now });
      } catch {}
    }

    // If restored backup includes live Google Drive credentials, immediately pull latest cloud reserve
    if (hasLiveGDriveToken && !isLocalOnlyProfile()) {
      runGoogleDriveSync().catch(() => {});
    }
    if (source === 'public') {
      saveLocalBackupNow().catch(() => {});
    }
    return true;
  };

  const restoreFromLocalBackupIfNeeded = async (): Promise<void> => {
    try {
      const plugin = getLocalBackupPlugin();
      if (!plugin?.readBackup) return;
      localBackupState.supported = true;

      if (hasMeaningfulUserData(store, registry.profiles)) {
        return;
      }

      const res = await plugin.readBackup();
      if (!res?.ok) return;

      const privSnap = parseLocalBackupSnapshot(res.privateJson);
      const pubSnap = parseLocalBackupSnapshot(res.publicJson);
      const best = pickBestBackupSnapshot(privSnap, pubSnap);
      if (!best) return;

      const activeStore =
        best.snapshot.stores?.[best.snapshot.activeProfileId] ||
        best.snapshot.stores?.[DEFAULT_PROFILE_ID] ||
        Object.values(best.snapshot.stores || {})[0];
      if (!hasMeaningfulUserData(activeStore, best.snapshot.profiles)) {
        return;
      }

      await applyBackupSnapshot(best.snapshot, best.source);
    } catch (err) {
      console.warn('[LocalBackup] Automatic restore failed:', err);
    } finally {
      initialRestoreComplete = true;
    }
  };

  const initialRestorePromise = restoreFromLocalBackupIfNeeded();

  // Flush pending local backup immediately when app moves to background or closes
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    const flushBackupOnHide = () => {
      if (!initialRestoreComplete) return;
      if (!hasMeaningfulUserData(store, registry.profiles)) return;
      if (localBackupDebounceTimer) {
        clearTimeout(localBackupDebounceTimer);
        localBackupDebounceTimer = null;
      }
      saveLocalBackupNow().catch(() => {});
    };
    document.addEventListener?.('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushBackupOnHide();
    });
    window.addEventListener?.('pagehide', flushBackupOnHide);
  }

  const openExternalUrl = async (url: string): Promise<boolean> => {
    if (!url || !/^https?:\/\//i.test(url)) return false;
    try {
      const mod = await import('@capacitor/browser');
      if (mod?.Browser?.open) {
        await mod.Browser.open({ url });
        return true;
      }
    } catch {}
    try {
      window.open(url, '_blank', 'noopener,noreferrer');
      return true;
    } catch {
      return false;
    }
  };

  let lastUpdateInfo: UpdateInfo | null = null;

  const mobileApi = {
    // Window (no-op stubs on Android)
    minimize: async () => {},
    maximize: async () => {},
    unmaximize: async () => {},
    close: async () => {},
    isMaximized: async () => false,
    setAlwaysOnTop: async () => false,
    isAlwaysOnTop: async () => false,
    setBounds: async () => {},
    getBounds: async () => ({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }),
    startWindowDrag: () => {},
    moveWindow: () => {},
    endWindowDrag: () => {},
    onPipActivity: () => () => {},
    setZoomFactor: () => {},
    getZoomFactor: () => 1,

    // Provider & Content
    getHomeSections: () => providerManager.getProvider().getHomeSections(),
    getCatalog: (filter: CatalogFilter) => providerManager.getProvider().getCatalog(filter),
    getDetails: (urlOrId: string, meta?: any) => providerManager.getProvider().getDetails(urlOrId, meta),
    lookupReleaseDate: (params: any) => {
      const provider = providerManager.getProvider();
      return typeof provider.lookupReleaseDate === 'function'
        ? provider.lookupReleaseDate(params)
        : Promise.resolve({ precision: 'unknown' as const });
    },
    getSeriesSchedule: (params: any) => {
      const provider = providerManager.getProvider();
      return typeof provider.getSeriesSchedule === 'function'
        ? provider.getSeriesSchedule(params)
        : Promise.resolve(null);
    },
    prefetchDetails: async () => {},
    getSeriesEpisodes: (mediaId: string, translatorId: number) =>
      providerManager.getProvider().getSeriesEpisodes(mediaId, translatorId),
    getStream: (params: any) => providerManager.getProvider().getStream(params),
    getTrailer: (params: any) => {
      const provider = providerManager.getProvider() as any;
      return typeof provider.getTrailer === 'function' ? provider.getTrailer(params) : Promise.resolve(null);
    },
    searchFast: (query: string) => providerManager.getProvider().searchFast(query),
    searchAdvanced: (query: string, page = 1, filterType: any = 'all') =>
      providerManager.getProvider().searchAdvanced(query, page, filterType),
    searchTrailers: (query: string) => {
      const provider = providerManager.getProvider() as any;
      return typeof provider.searchTrailers === 'function' ? provider.searchTrailers(query) : Promise.resolve([]);
    },
    checkMirrors: async () => {
      const provider = providerManager.getProvider();
      const cleanedMirrors = (store.settings.app.mirrors || DEFAULT_MIRRORS).filter((m) => !isStaleProxyMirror(m));
      const animeMirrors = Array.from(new Set(ANIME_MIRROR_SEEDS.filter((m) => !isBadMirrorUrl(m))));
      const animeSet = new Set(animeMirrors);
      // shortcut: on Android skip HDREZKA_MIRRORS and RETIRED_MIRRORS (they require captcha/auth and slow down the check)
      const mainMirrors = Array.from(
        new Set([...OPEN_MIRROR_SEEDS, ...cleanedMirrors])
      ).filter((m) => !animeSet.has(m));
      const allToCheck = Array.from(new Set([...mainMirrors, ...animeMirrors]));
      const statuses = await provider.checkMirrors(allToCheck, 4000);
      const mainStatuses = statuses.filter((s) => !animeSet.has(s.url));
      const animeStatuses = statuses
        .filter((s) => animeSet.has(s.url))
        .sort((a, b) => {
          const rank = (s: typeof a) => (s.isAvailable ? (s.needsVerification ? 1 : 0) : 2);
          const diff = rank(a) - rank(b);
          return diff !== 0 ? diff : a.latencyMs - b.latencyMs;
        });
      const isRezkaOpen = (url: string) =>
        !animeSet.has(url) &&
        !url.includes('kinobase.org') &&
        !url.includes('kinovod.pro') &&
        !url.includes('kinogo.') &&
        !url.includes('hdstudio.org') &&
        !url.includes('mover.uz');
      const sortedClean = sortWorkingMirrorsByLatency(mainStatuses, isRezkaOpen);

      if (sortedClean.length > 0) {
        const prunedMirrors = sortedClean.map((s) => s.url);
        // Always activate the lowest-ping verified working mirror
        const nextActive = sortedClean[0].url;
        provider.setMirrors(prunedMirrors);
        provider.setActiveMirror(nextActive);
        if (
          nextActive !== store.settings.app.activeMirror ||
          prunedMirrors.join('|') !== (store.settings.app.mirrors || []).join('|')
        ) {
          store.settings.app.activeMirror = nextActive;
          store.settings.app.mirrors = prunedMirrors;
          persistStore();
        }
        return [...sortedClean, ...animeStatuses];
      }

      const reachableMain = mainStatuses
        .filter((s) => s.isAvailable)
        .sort((a, b) => a.latencyMs - b.latencyMs);
      const fallbackMirrors = reachableMain.length > 0 ? reachableMain.map((s) => s.url) : mainMirrors;
      const fallbackActive = fallbackMirrors.includes(store.settings.app.activeMirror)
        ? store.settings.app.activeMirror
        : (fallbackMirrors[0] || store.settings.app.activeMirror);
      provider.setMirrors(fallbackMirrors);
      if (fallbackActive) provider.setActiveMirror(fallbackActive);
      if (
        fallbackMirrors.join('|') !== (store.settings.app.mirrors || []).join('|') ||
        fallbackActive !== store.settings.app.activeMirror
      ) {
        store.settings.app.mirrors = fallbackMirrors;
        store.settings.app.activeMirror = fallbackActive;
        persistStore();
      }
      return [...mainStatuses, ...animeStatuses];
    },
    setActiveMirror: async (mirror: string) => {
      const provider = providerManager.getProvider();
      let cleanUrl = '';
      try {
        const parsed = new URL((mirror || '').trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return provider.getActiveMirror();
        }
        cleanUrl = `${parsed.origin}${parsed.pathname === '/' ? '' : parsed.pathname}`.replace(/\/$/, '');
      } catch {
        return provider.getActiveMirror();
      }
      const animeSet = new Set(ANIME_MIRROR_SEEDS.map((m) => m.replace(/\/$/, '').toLowerCase()));
      if (!cleanUrl || isStaleProxyMirror(cleanUrl) || animeSet.has(cleanUrl.toLowerCase())) {
        return provider.getActiveMirror();
      }
      const [status] = await provider.checkMirrors([cleanUrl], 4000);
      const curMirrors = store.settings.app.mirrors || [];
      if (!status || !status.isAvailable || status.needsVerification) {
        const pruned = curMirrors.filter((m) => m.replace(/\/$/, '').toLowerCase() !== cleanUrl.toLowerCase());
        if (pruned.length > 0 && pruned.length !== curMirrors.length) {
          provider.setMirrors(pruned);
          store.settings.app.mirrors = pruned;
          persistStore();
        }
        return provider.getActiveMirror();
      }
      const hasExact = curMirrors.some((m) => m.replace(/\/$/, '').toLowerCase() === cleanUrl.toLowerCase());
      const nextMirrors = hasExact
        ? curMirrors.map((m) => (m.replace(/\/$/, '').toLowerCase() === cleanUrl.toLowerCase() ? cleanUrl : m))
        : [...curMirrors, cleanUrl];
      provider.setMirrors(nextMirrors);
      provider.setActiveMirror(cleanUrl);
      store.settings.app.activeMirror = cleanUrl;
      store.settings.app.mirrors = nextMirrors;
      persistStore();
      return provider.getActiveMirror();
    },
    verifyMirror: async (targetUrl?: string) => {
      if (targetUrl) await openExternalUrl(targetUrl);
      return false;
    },
    findOnlineMirrors: async () => {
      const provider = providerManager.getProvider();
      const result = await provider.findOnlineMirrors();
      const merged = Array.from(
        new Set([...(provider.getMirrors() || result.all || [])].filter((m) => !isStaleProxyMirror(m)))
      );
      const currentActive = provider.getActiveMirror();
      const nextActive = merged.includes(currentActive)
        ? currentActive
        : merged.includes(store.settings.app.activeMirror)
          ? store.settings.app.activeMirror
          : (merged[0] || store.settings.app.activeMirror);
      if (merged.length > 0) {
        provider.setMirrors(merged);
        if (nextActive) provider.setActiveMirror(nextActive);
        if (
          nextActive !== store.settings.app.activeMirror ||
          merged.join('|') !== (store.settings.app.mirrors || []).join('|')
        ) {
          store.settings.app.activeMirror = nextActive;
          store.settings.app.mirrors = merged;
          persistStore();
        }
      }
      return { added: result.added, all: merged.length > 0 ? merged : result.all };
    },
    translateTitles: (titles: string[], targetLang: 'ru' | 'uk' | 'en') =>
      translateTitlesBatch(titles, targetLang, appFetch as unknown as typeof fetch),
    getSubtitleTrack: (params: any) =>
      fetchSubtitleTrack(params, appFetch as unknown as typeof fetch),

    // Watch History
    getWatchHistory: async (limit = 100) => {
      await initialRestorePromise;
      return deduplicateWatchHistory(store.watchHistory).slice(0, limit);
    },
    saveWatchHistory: async (entry: WatchHistoryEntry) => {
      const matching = store.watchHistory
        .filter((h) => areSameWatchHistoryMedia(h, entry))
        .sort((a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0));
      const prev = matching[0];
      const hasTrId = typeof entry.translatorId === 'number' && Number.isFinite(entry.translatorId);
      const nextEntry: WatchHistoryEntry = {
        ...prev,
        ...entry,
        url: entry.url || prev?.url,
        origTitle: entry.origTitle || prev?.origTitle,
        poster: entry.poster || prev?.poster || '',
        translatorId: hasTrId ? entry.translatorId : prev?.translatorId,
        translatorName:
          entry.translatorName ||
          (!hasTrId || entry.translatorId === prev?.translatorId ? prev?.translatorName : undefined),
      };
      store.watchHistory = [
        nextEntry,
        ...store.watchHistory.filter((h) => !areSameWatchHistoryMedia(h, entry)),
      ].slice(0, 500);
      persistStore();
      scheduleAutoSync();
    },
    deleteWatchHistory: async (id: string) => {
      const now = Date.now();
      const target = store.watchHistory.find((h) => h.id === id || h.mediaId === id);
      store.deletedHistory[id] = now;
      store.watchHistory = store.watchHistory.filter((h) => {
        const isMatch = h.id === id || h.mediaId === id || (target ? areSameWatchHistoryMedia(h, target) : false);
        if (isMatch && h.id) store.deletedHistory[h.id] = now;
        return !isMatch;
      });
      persistStore();
      scheduleAutoSync();
    },
    clearWatchHistory: async () => {
      const now = Date.now();
      for (const h of store.watchHistory) {
        store.deletedHistory[h.id] = now;
      }
      store.watchHistory = [];
      persistStore();
      scheduleAutoSync();
    },

    // Playback Progress
    getProgress: async (mediaId: string, season = 0, episode = 0) => {
      await initialRestorePromise;
      const key = `${mediaId}:${season}:${episode}`;
      const entry = store.playbackProgress[key];
      return entry ? { currentTime: entry.currentTime, duration: entry.duration } : null;
    },
    saveProgress: async (mediaId: string, season = 0, episode = 0, currentTime = 0, duration = 0) => {
      const key = `${mediaId}:${season}:${episode}`;
      store.playbackProgress[key] = { currentTime, duration, updatedAt: Date.now() };
      persistStore();
      scheduleAutoSync();
    },

    // Favorites
    getFavorites: async () => {
      await initialRestorePromise;
      return [...store.favorites].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    },
    addFavorite: async (item: FavoriteItem) => {
      const idx = store.favorites.findIndex((f) => f.mediaId === item.mediaId);
      if (idx >= 0) store.favorites[idx] = item;
      else store.favorites.unshift(item);
      persistStore();
      scheduleAutoSync();
    },
    removeFavorite: async (mediaId: string) => {
      store.favorites = store.favorites.filter((f) => f.mediaId !== mediaId);
      store.deletedFavorites[mediaId] = Date.now();
      persistStore();
      scheduleAutoSync();
    },
    isFavorite: async (mediaId: string) => store.favorites.some((f) => f.mediaId === mediaId),

    // Collections
    getCollections: async () => {
      await initialRestorePromise;
      return store.collections.map((c) => ({
        ...c,
        itemsCount: store.collectionItems.filter((ci) => ci.collectionId === c.id).length,
      }));
    },
    createCollection: async (name: string, description?: string) => {
      const now = Date.now();
      const col: Collection = {
        id: `col_${now}_${Math.random().toString(36).slice(2, 7)}`,
        name,
        description,
        createdAt: now,
        updatedAt: now,
        itemsCount: 0,
      };
      store.collections.push(col);
      persistStore();
      scheduleAutoSync();
      return col;
    },
    renameCollection: async (id: string, name: string) => {
      const col = store.collections.find((c) => c.id === id);
      if (col) {
        col.name = name;
        col.updatedAt = Date.now();
        persistStore();
        scheduleAutoSync();
      }
    },
    deleteCollection: async (id: string) => {
      store.deletedCollections[id] = Date.now();
      store.collections = store.collections.filter((c) => c.id !== id);
      store.collectionItems = store.collectionItems.filter((ci) => ci.collectionId !== id);
      persistStore();
      scheduleAutoSync();
    },
    getCollectionItems: async (collectionId: string) =>
      store.collectionItems.filter((ci) => ci.collectionId === collectionId),
    addToCollection: async (item: CollectionItem) => {
      const exists = store.collectionItems.some(
        (ci) => ci.collectionId === item.collectionId && ci.mediaId === item.mediaId
      );
      if (!exists) {
        store.collectionItems.unshift({ ...item, addedAt: item.addedAt || Date.now() });
        persistStore();
        scheduleAutoSync();
      }
    },
    removeFromCollection: async (collectionId: string, mediaId: string) => {
      store.deletedCollectionItems[`${collectionId}:${mediaId}`] = Date.now();
      store.collectionItems = store.collectionItems.filter(
        (ci) => !(ci.collectionId === collectionId && ci.mediaId === mediaId)
      );
      persistStore();
      scheduleAutoSync();
    },
    exportData: async () =>
      JSON.stringify(
        {
          version: 1,
          exportedAt: Date.now(),
          favorites: store.favorites,
          collections: store.collections,
          collectionItems: store.collectionItems,
          watchHistory: store.watchHistory,
          searchHistory: store.searchHistory,
          settings: store.settings,
        },
        null,
        2
      ),
    importData: async (jsonString: string) => {
      try {
        const parsed = JSON.parse(jsonString);
        if (Array.isArray(parsed.favorites)) store.favorites = parsed.favorites;
        if (Array.isArray(parsed.watchHistory)) store.watchHistory = parsed.watchHistory;
        if (Array.isArray(parsed.collections)) store.collections = parsed.collections;
        if (Array.isArray(parsed.collectionItems)) store.collectionItems = parsed.collectionItems;
        persistStore();
        return true;
      } catch {
        return false;
      }
    },

    // Search History
    getSearchHistory: async (limit = 20): Promise<SearchHistoryEntry[]> => {
      await initialRestorePromise;
      return store.searchHistory.slice(0, limit);
    },
    addSearchHistory: async (query: string) => {
      const q = (query || '').trim();
      if (!q) return;
      store.searchHistory = [
        { query: q, searchedAt: Date.now() },
        ...store.searchHistory.filter((s) => s.query !== q),
      ].slice(0, 50);
      persistStore();
    },
    deleteSearchHistory: async (query: string) => {
      store.searchHistory = store.searchHistory.filter((s) => s.query !== query);
      persistStore();
    },
    clearSearchHistory: async () => {
      store.searchHistory = [];
      persistStore();
    },

    // Settings
    getSettings: async () => {
      await initialRestorePromise;
      return store.settings;
    },
    saveSettings: async (partial: Partial<UserSettings>) => {
      await initialRestorePromise;
      store.settings = {
        ...store.settings,
        ...partial,
        homeSections: { ...store.settings.homeSections, ...(partial.homeSections || {}) },
        player: { ...store.settings.player, ...(partial.player || {}) },
        hotkeys: { ...DEFAULT_HOTKEYS, ...store.settings.hotkeys, ...(partial.hotkeys || {}) },
        subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, ...(store.settings.subtitleStyle || {}), ...(partial.subtitleStyle || {}) },
        interests: partial.interests
          ? { ...DEFAULT_USER_INTERESTS, ...(store.settings.interests || {}), ...partial.interests }
          : { ...DEFAULT_USER_INTERESTS, ...(store.settings.interests || {}) },
        sync: {
          ...createDefaultSyncConfig('android'),
          ...(store.settings.sync || {}),
          ...(partial.sync || {}),
          googleDrive: {
            ...createDefaultGoogleDriveConfig(),
            ...(store.settings.sync?.googleDrive || {}),
            ...(partial.sync?.googleDrive || {}),
          },
        },
        app: { ...store.settings.app, ...(partial.app || {}) },
      };
      if (partial.app?.mirrors) {
        providerManager.getProvider().setMirrors(partial.app.mirrors.filter((m) => !isStaleProxyMirror(m)));
      }
      if (partial.app?.activeMirror) {
        providerManager.getProvider().setActiveMirror(partial.app.activeMirror);
      }
      persistStore();
      if (partial.wishlist || partial.episodeReminders || partial.interests) {
        scheduleAutoSync();
      }
      return store.settings;
    },

    // Android Separate Release Auto-Updater (checks android-v* tags & .apk assets)
    checkForUpdates: async (): Promise<UpdateInfo> => {
      const channel = store.settings.app.updateChannel === 'dev' ? 'dev' : 'stable';
      try {
        const res = await appFetch(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=20`, {
          headers: { Accept: 'application/vnd.github+json' },
          signal: createTimeoutSignal(8000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const releases = await res.json();
        const release = selectAndroidRelease(releases, channel);
        if (!release?.tag_name) {
          return { currentVersion: APP_VERSION, latestVersion: APP_VERSION, hasUpdate: false, channel };
        }
        const latestVersion = String(release.tag_name).replace(/^android-v?/i, '');
        const hasUpdate = compareVersions(latestVersion, APP_VERSION) > 0;
        const apkAsset = selectAndroidApkAsset(release.assets || []);
        const info: UpdateInfo = {
          currentVersion: APP_VERSION,
          latestVersion,
          hasUpdate,
          updateTier: getUpdateTier(APP_VERSION, latestVersion) || undefined,
          channel,
          isPrerelease: Boolean(release.prerelease),
          releaseNotes: release.body || '',
          releaseDate: release.published_at,
          downloadUrl: release.html_url || GITHUB_RELEASES_LATEST_URL,
          assetName: apkAsset?.name,
          assetUrl: apkAsset?.browser_download_url,
          assetSize: apkAsset?.size,
        };
        lastUpdateInfo = info;
        return info;
      } catch {
        return { currentVersion: APP_VERSION, latestVersion: APP_VERSION, hasUpdate: false, channel };
      }
    },
    downloadUpdate: async (assetUrl?: string) => {
      const target = assetUrl || lastUpdateInfo?.assetUrl || lastUpdateInfo?.downloadUrl || GITHUB_RELEASES_LATEST_URL;
      await openExternalUrl(target);
      for (const cb of updateProgressListeners) {
        try {
          cb({ percent: 100, transferredBytes: 0, totalBytes: 0, status: 'opened_in_browser' });
        } catch {}
      }
      return { success: true, openedInBrowser: true };
    },
    installUpdate: async () => {
      const target = lastUpdateInfo?.assetUrl || lastUpdateInfo?.downloadUrl || GITHUB_RELEASES_LATEST_URL;
      return await openExternalUrl(target);
    },
    scheduleUpdateOnExit: async () => false,
    checkJustUpdated: async () => {
      try {
        const prev = localStorage.getItem(LAST_VERSION_KEY);
        if (prev !== APP_VERSION) {
          localStorage.setItem(LAST_VERSION_KEY, APP_VERSION);
          return Boolean(prev);
        }
      } catch {}
      return false;
    },
    onAppNavigate: () => () => {},
    onUpdateProgress: (callback: (progress: any) => void) => {
      updateProgressListeners.add(callback);
      return () => updateProgressListeners.delete(callback);
    },
    openExternalUrl,
    clearCache: async () => true,
    setAdBlock: async (enabled: boolean) => ({ enabled, blockedCount: 0 }),
    getAdBlockStats: async () => ({ enabled: true, blockedCount: 0 }),
    onBrowserWebviewKey: () => () => {},

    // Auto-Sync (Android <-> PC)
    syncNow: async () => {
      await initialRestorePromise;
      return runSync();
    },
    getSyncStatus: async () => {
      await initialRestorePromise;
      return buildStatus();
    },
    applySyncCode: async (code: string) => {
      const parsed = parseSyncCode(code);
      if (!parsed) return { ok: false, error: 'Invalid sync code format' };
      const localOnly = isLocalOnlyProfile();
      store.settings.sync = {
        ...createDefaultSyncConfig('android'),
        ...(store.settings.sync || {}),
        enabled: !localOnly,
        mode: 'lan',
        lanHostUrl: parsed.hostUrl,
        lanPin: parsed.pin,
      };
      persistStore();
      if (localOnly) {
        // LAN host/PIN saved for Wi-Fi Audio Transfer, while data sync remains strictly off
        return { ok: true, status: buildStatus() };
      }
      const status = await runSync();
      return { ok: status.state !== 'error', status, error: status.error };
    },
    onSyncUpdated: (callback: (info: { peerName?: string; at: number }) => void) => {
      syncListeners.add(callback);
      return () => syncListeners.delete(callback);
    },

    // Local Profiles (isolated profiles without sync)
    getProfiles: async () => {
      await initialRestorePromise;
      return {
        profiles: registry.profiles.slice(),
        activeProfileId: registry.activeProfileId,
        activeProfile: getActiveProfile(),
      };
    },
    createProfile: async (input: {
      name: string;
      localOnly?: boolean;
      avatarColor?: string;
      avatarEmoji?: string;
    }) => {
      const now = Date.now();
      const localOnly = input?.localOnly !== false;
      const profile: UserProfile = {
        id: `prof_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: (input?.name || '').trim().slice(0, 40) || 'Локальный профиль',
        localOnly,
        avatarColor: input?.avatarColor || '#FF7A00',
        avatarEmoji: input?.avatarEmoji || (localOnly ? '🔒' : '🎬'),
        createdAt: now,
        updatedAt: now,
      };
      const seeded = createDefaultStorage();
      seeded.settings.theme = store.settings.theme;
      seeded.settings.language = store.settings.language;
      seeded.settings.app = { ...store.settings.app };
      if (seeded.settings.sync) {
        seeded.settings.sync.enabled = false;
        if (seeded.settings.sync.googleDrive) {
          seeded.settings.sync.googleDrive.enabled = false;
          seeded.settings.sync.googleDrive.connected = false;
          seeded.settings.sync.googleDrive.reminderDismissed = localOnly;
        }
      }
      saveStorage(seeded, profile.id);
      registry.profiles.push(profile);
      saveProfileRegistry(registry);
      scheduleLocalBackupSave();
      return {
        profile,
        profiles: registry.profiles.slice(),
        activeProfileId: registry.activeProfileId,
        activeProfile: getActiveProfile(),
      };
    },
    switchProfile: async (profileId: string) => {
      const target = registry.profiles.find((p) => p.id === profileId);
      if (!target) throw new Error(`Profile not found: ${profileId}`);
      if (syncDebounceTimer) {
        clearTimeout(syncDebounceTimer);
        syncDebounceTimer = null;
      }
      persistStore();
      registry.activeProfileId = profileId;
      saveProfileRegistry(registry);
      store = loadStorage(profileId);
      applyStoreMirrors();
      syncStatus = { state: 'idle', lastSyncedAt: store.settings.sync?.lastSyncedAt };
      return {
        profiles: registry.profiles.slice(),
        activeProfileId: registry.activeProfileId,
        activeProfile: getActiveProfile(),
        settings: store.settings,
      };
    },
    updateProfile: async (
      profileId: string,
      patch: Partial<Pick<UserProfile, 'name' | 'localOnly' | 'avatarColor' | 'avatarEmoji'>>
    ) => {
      const target = registry.profiles.find((p) => p.id === profileId);
      if (!target) {
        return {
          profile: null,
          profiles: registry.profiles.slice(),
          activeProfileId: registry.activeProfileId,
          activeProfile: getActiveProfile(),
        };
      }
      if (typeof patch.name === 'string' && patch.name.trim()) target.name = patch.name.trim().slice(0, 40);
      if (typeof patch.localOnly === 'boolean' && profileId !== DEFAULT_PROFILE_ID) target.localOnly = patch.localOnly;
      if (typeof patch.avatarColor === 'string' && patch.avatarColor.trim()) target.avatarColor = patch.avatarColor.trim();
      if (typeof patch.avatarEmoji === 'string') target.avatarEmoji = patch.avatarEmoji;
      target.updatedAt = Date.now();
      saveProfileRegistry(registry);
      scheduleLocalBackupSave();
      return {
        profile: { ...target },
        profiles: registry.profiles.slice(),
        activeProfileId: registry.activeProfileId,
        activeProfile: getActiveProfile(),
      };
    },
    deleteProfile: async (profileId: string) => {
      if (!profileId || profileId === DEFAULT_PROFILE_ID) {
        return {
          ok: false,
          profiles: registry.profiles.slice(),
          activeProfileId: registry.activeProfileId,
          activeProfile: getActiveProfile(),
          settings: store.settings,
        };
      }
      const idx = registry.profiles.findIndex((p) => p.id === profileId);
      if (idx < 0) {
        return {
          ok: false,
          profiles: registry.profiles.slice(),
          activeProfileId: registry.activeProfileId,
          activeProfile: getActiveProfile(),
          settings: store.settings,
        };
      }
      if (registry.activeProfileId === profileId) {
        if (syncDebounceTimer) {
          clearTimeout(syncDebounceTimer);
          syncDebounceTimer = null;
        }
        registry.activeProfileId = DEFAULT_PROFILE_ID;
        store = loadStorage(DEFAULT_PROFILE_ID);
        applyStoreMirrors();
      }
      registry.profiles.splice(idx, 1);
      saveProfileRegistry(registry);
      try {
        localStorage.removeItem(getStorageKeyForProfile(profileId));
      } catch {}
      scheduleLocalBackupSave();
      return {
        ok: true,
        profiles: registry.profiles.slice(),
        activeProfileId: registry.activeProfileId,
        activeProfile: getActiveProfile(),
        settings: store.settings,
      };
    },

    // Personal Google Drive Cloud Sync & Backup
    startGoogleDriveAuth: async (params?: {
      clientId?: string;
      clientSecret?: string;
      accessToken?: string;
      refreshToken?: string;
    }) => {
      if (isLocalOnlyProfile()) {
        return { ok: false, error: 'Active profile is local-only (sync disabled)' };
      }
      const startedProfileId = registry.activeProfileId;
      const curSync = store.settings.sync || createDefaultSyncConfig('android');
      const curGd = curSync.googleDrive || createDefaultGoogleDriveConfig();
      const directToken = (params?.accessToken || '').trim();

      if (directToken) {
        try {
          const email = await fetchGoogleUserEmail(directToken);
          if (registry.activeProfileId !== startedProfileId || isLocalOnlyProfile()) {
            return { ok: false, error: 'Profile changed during authorization' };
          }
          store.settings.sync = {
            ...curSync,
            googleDrive: {
              ...curGd,
              enabled: true,
              connected: true,
              accessToken: directToken,
              refreshToken: (params?.refreshToken || curGd.refreshToken || '').trim(),
              clientId: (params?.clientId || curGd.clientId || '').trim(),
              clientSecret: (params?.clientSecret || curGd.clientSecret || '').trim(),
              accountEmail: email || curGd.accountEmail || '',
              expiresAt: Date.now() + 55 * 60 * 1000,
            },
          };
          persistStore();
          const status = await runGoogleDriveSync();
          if (status.googleDrive?.error) {
            if (registry.activeProfileId === startedProfileId) {
              store.settings.sync = { ...curSync, googleDrive: curGd };
              persistStore();
            }
            return { ok: false, error: status.googleDrive.error, status: buildStatus(), settings: store.settings };
          }
          saveLocalBackupNow().catch(() => {});
          return { ok: true, email: store.settings.sync.googleDrive?.accountEmail, status, settings: store.settings };
        } catch (err: any) {
          if (registry.activeProfileId === startedProfileId) {
            store.settings.sync = { ...curSync, googleDrive: curGd };
            persistStore();
          }
          return { ok: false, error: err?.message || 'Google Drive connection failed' };
        }
      }

      // Mode B: Default System Browser OAuth 2.0 PKCE via native GoogleOAuth plugin
      const builtIn = getBuiltInGoogleOAuthConfig();
      const explicitClientId = (params?.clientId || curGd.clientId || '').trim();
      const useCustomScheme = !explicitClientId && Boolean(builtIn.androidClientId);
      const clientId = explicitClientId || builtIn.androidClientId || builtIn.clientId;
      const clientSecret = explicitClientId
        ? (params?.clientSecret || curGd.clientSecret || '').trim()
        : useCustomScheme
          ? ''
          : builtIn.clientSecret;

      if (!clientId) {
        return {
          ok: false,
          needsCredentials: true,
          error: 'Google OAuth Client ID is not configured for this build',
        };
      }

      const googleOAuthPlugin = (window as any)?.Capacitor?.Plugins?.GoogleOAuth;
      if (!googleOAuthPlugin?.authorize) {
        return {
          ok: false,
          needsCredentials: true,
          error: 'Default browser OAuth plugin is unavailable',
        };
      }

      try {
        const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
        const verifier = generatePkceVerifier();
        const challenge = await computePkceChallenge(verifier);
        const authRes = (await googleOAuthPlugin.authorize({
          clientId,
          state,
          codeChallenge: challenge,
          scopes: GDRIVE_SCOPES,
          useCustomScheme,
        })) as { ok?: boolean; code?: string; state?: string; redirectUri?: string; error?: string };

        if (!authRes?.ok || !authRes.code || !authRes.redirectUri || authRes.state !== state) {
          return {
            ok: false,
            error: authRes?.error || 'Google Drive authorization cancelled',
          };
        }

        const tokenRes = await exchangeGoogleAuthCode({
          code: authRes.code,
          clientId,
          clientSecret: clientSecret || undefined,
          redirectUri: authRes.redirectUri,
          codeVerifier: verifier,
        });
        const email = await fetchGoogleUserEmail(tokenRes.accessToken);
        if (registry.activeProfileId !== startedProfileId || isLocalOnlyProfile()) {
          return { ok: false, error: 'Profile changed during authorization' };
        }

        store.settings.sync = {
          ...curSync,
          googleDrive: {
            ...curGd,
            enabled: true,
            connected: true,
            clientId,
            clientSecret,
            accessToken: tokenRes.accessToken,
            refreshToken: tokenRes.refreshToken || curGd.refreshToken || '',
            expiresAt: tokenRes.expiresAt,
            accountEmail: email || curGd.accountEmail || '',
          },
        };
        persistStore();

        const status = await runGoogleDriveSync();
        if (status.googleDrive?.error) {
          if (registry.activeProfileId === startedProfileId) {
            store.settings.sync = { ...curSync, googleDrive: curGd };
            persistStore();
          }
          return { ok: false, error: status.googleDrive.error, status: buildStatus(), settings: store.settings };
        }
        saveLocalBackupNow().catch(() => {});
        return { ok: true, email: store.settings.sync.googleDrive?.accountEmail, status, settings: store.settings };
      } catch (err: any) {
        if (registry.activeProfileId === startedProfileId) {
          store.settings.sync = { ...curSync, googleDrive: curGd };
          persistStore();
        }
        return { ok: false, error: err?.message || 'Google Drive OAuth failed' };
      }
    },
    syncGoogleDriveNow: async () => {
      await initialRestorePromise;
      return runGoogleDriveSync();
    },
    disconnectGoogleDrive: async () => {
      await initialRestorePromise;
      const curSync = store.settings.sync || createDefaultSyncConfig('android');
      const curGd = curSync.googleDrive || createDefaultGoogleDriveConfig();
      store.settings.sync = {
        ...curSync,
        googleDrive: {
          ...curGd,
          enabled: false,
          connected: false,
          accessToken: '',
          refreshToken: '',
          expiresAt: 0,
          accountEmail: '',
          folderId: '',
          fileId: '',
        },
      };
      persistStore();
      await saveLocalBackupNow();
      return { ok: true, status: buildStatus(), settings: store.settings };
    },

    // Wi-Fi Audio Transfer Bridge Info
    getAudioBridgeInfo: async () => {
      const cfg = store.settings.sync || createDefaultSyncConfig('android');
      const host = (cfg.lanHostUrl || '').trim().replace(/\/+$/, '');
      return {
        role: 'android' as const,
        baseUrl: host,
        pin: cfg.lanPin || '',
        deviceName: cfg.deviceName || 'Android',
        lanServerRunning: Boolean(host && cfg.lanPin),
        lanUrls: [],
      };
    },

    // Android Local Device Backup (survives uninstall/reinstall)
    getLocalBackupInfo: async (): Promise<LocalBackupInfo> => {
      await initialRestorePromise;
      const plugin = getLocalBackupPlugin();
      if (!plugin?.getBackupInfo) {
        return { ...localBackupState, supported: false };
      }
      try {
        const nativeInfo = await plugin.getBackupInfo();
        localBackupState = {
          ...localBackupState,
          supported: Boolean(nativeInfo?.supported),
          publicPath: nativeInfo?.publicPath || LOCAL_BACKUP_PUBLIC_PATH,
          privateExists: Boolean(nativeInfo?.privateExists),
          publicExists: Boolean(nativeInfo?.publicExists),
          lastSavedAt: localBackupState.lastSavedAt || nativeInfo?.privateUpdatedAt || undefined,
        };
      } catch {}
      return { ...localBackupState };
    },
    backupLocalNow: async (): Promise<{ ok: boolean; info: LocalBackupInfo }> => {
      await initialRestorePromise;
      return saveLocalBackupNow();
    },
    restoreLocalBackupFromFile: async (): Promise<{
      ok: boolean;
      cancelled?: boolean;
      error?: string;
      settings?: UserSettings;
      info?: LocalBackupInfo;
    }> => {
      await initialRestorePromise;
      const plugin = getLocalBackupPlugin();
      if (!plugin?.pickBackupFile) {
        return { ok: false, error: 'Local backup file picker is unavailable' };
      }
      const picked = await plugin.pickBackupFile();
      if (!picked?.ok) {
        return {
          ok: false,
          cancelled: Boolean(picked?.cancelled),
          error: picked?.error,
        };
      }
      const snapshot = parseLocalBackupSnapshot(picked.content);
      if (!snapshot) {
        return { ok: false, error: 'Invalid HDREZKA backup file' };
      }
      const applied = await applyBackupSnapshot(snapshot, 'file');
      if (!applied) {
        return { ok: false, error: 'Backup file has no data to restore' };
      }
      await saveLocalBackupNow();
      return {
        ok: true,
        settings: store.settings,
        info: { ...localBackupState },
      };
    },
  };

  return mobileApi;
}

export function installMobileBridgeIfNeeded(): boolean {
  if (typeof window === 'undefined') return false;
  if ((window as any).api) return false;

  // Polyfill AbortSignal.timeout for older Android WebViews (< Chromium 103)
  if (typeof AbortSignal !== 'undefined' && typeof (AbortSignal as any).timeout !== 'function') {
    (AbortSignal as any).timeout = (ms: number) => {
      const controller = new AbortController();
      setTimeout(() => {
        try {
          controller.abort();
        } catch {}
      }, Math.max(0, ms));
      return controller.signal;
    };
  }

  const mobileApi = createMobileApi();
  (window as any).api = mobileApi;
  (window as any).__hdrezkaMobileBridge = true;
  document.documentElement.dataset.platform = 'android';
  document.documentElement.classList.add('platform-mobile');

  // Configure Android status bar & hardware back button asynchronously
  import('@capacitor/status-bar')
    .then(({ StatusBar, Style }) => {
      StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
      StatusBar.setBackgroundColor({ color: '#0B070A' }).catch(() => {});
    })
    .catch(() => {});

  return true;
}
