import { ProviderManager } from '../core/providers/manager';
import { translateTitlesBatch, fetchSubtitleTrack } from '../core/providers/rezka/localization';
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
  SearchHistoryEntry,
  UpdateInfo,
  UserSettings,
  WatchHistoryEntry,
} from '../shared/types';
import {
  SyncPayload,
  SyncProgressEntry,
  SyncStatus,
  createDefaultSyncConfig,
  parseSyncCode,
  syncWithRemote,
} from '../shared/sync';

const STORAGE_KEY = 'hdrezka_mobile_db_v1';
const LAST_VERSION_KEY = 'hdrezka_mobile_last_version';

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
  };
}

function loadStorage(): MobileStorage {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultStorage();
    const parsed = JSON.parse(raw);
    const base = createDefaultStorage();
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
        sync: { ...createDefaultSyncConfig('android'), ...(parsed.settings?.sync || {}) },
        app: { ...base.settings.app, ...(parsed.settings?.app || {}) },
      },
      deletedFavorites: parsed.deletedFavorites || {},
      deletedHistory: parsed.deletedHistory || {},
    };
  } catch {
    return createDefaultStorage();
  }
}

function saveStorage(data: MobileStorage): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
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
  let store = loadStorage();
  const providerManager = ProviderManager.getInstance();

  // Sanitize mirror list
  const cleanMirrors = (store.settings.app.mirrors || DEFAULT_MIRRORS).filter((m) => !isBadMirrorUrl(m));
  if (cleanMirrors.length === 0) cleanMirrors.push(...OPEN_MIRROR_SEEDS);
  const activeMirror = isBadMirrorUrl(store.settings.app.activeMirror)
    ? cleanMirrors[0]
    : store.settings.app.activeMirror;
  providerManager.getProvider().setMirrors(cleanMirrors);
  providerManager.getProvider().setActiveMirror(activeMirror);

  const syncListeners = new Set<(info: { peerName?: string; at: number }) => void>();
  const updateProgressListeners = new Set<(progress: any) => void>();

  let syncStatus: SyncStatus = {
    state: 'idle',
    lastSyncedAt: store.settings.sync?.lastSyncedAt,
  };
  let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let isSyncInFlight = false;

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
    };
  };

  const applySyncPayload = (payload: SyncPayload) => {
    store.watchHistory = payload.watchHistory || [];
    store.playbackProgress = payload.playbackProgress || {};
    store.favorites = payload.favorites || [];
    store.deletedFavorites = payload.deletedFavorites || {};
    store.deletedHistory = payload.deletedHistory || {};
    saveStorage(store);
  };

  const runSync = async (): Promise<SyncStatus> => {
    const cfg = store.settings.sync || createDefaultSyncConfig('android');
    if (!cfg.enabled) {
      return { ...syncStatus, state: 'idle' };
    }
    if (isSyncInFlight) return syncStatus;
    isSyncInFlight = true;
    syncStatus = { ...syncStatus, state: 'syncing', error: undefined };
    try {
      const localPayload = exportSyncPayload();
      const res = await syncWithRemote(cfg, localPayload);
      if (res.localChanged) {
        applySyncPayload(res.merged);
      }
      const now = Date.now();
      store.settings.sync = {
        ...cfg,
        lastSyncedAt: now,
        ...(res.createdGistId ? { gistId: res.createdGistId } : {}),
      };
      saveStorage(store);
      syncStatus = {
        state: 'synced',
        lastSyncedAt: now,
        peerName: res.peerName,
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
    } finally {
      isSyncInFlight = false;
    }
    return syncStatus;
  };

  const scheduleAutoSync = () => {
    if (!store.settings.sync?.enabled) return;
    if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(() => {
      syncDebounceTimer = null;
      runSync().catch(() => {});
    }, 4000);
  };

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
    prefetchDetails: async () => {},
    getSeriesEpisodes: (mediaId: string, translatorId: number) =>
      providerManager.getProvider().getSeriesEpisodes(mediaId, translatorId),
    getStream: (params: any) => providerManager.getProvider().getStream(params),
    searchFast: (query: string) => providerManager.getProvider().searchFast(query),
    searchAdvanced: (query: string, page = 1) => providerManager.getProvider().searchAdvanced(query, page),
    checkMirrors: async () => {
      const provider = providerManager.getProvider();
      const baseMirrors = store.settings.app.mirrors || DEFAULT_MIRRORS;
      const allMirrors = Array.from(new Set([...baseMirrors, ...ANIME_MIRROR_SEEDS]));
      provider.setMirrors(baseMirrors);
      const statuses = await provider.checkMirrors(allMirrors);
      return statuses;
    },
    setActiveMirror: async (mirror: string) => {
      providerManager.getProvider().setActiveMirror(mirror);
      store.settings.app.activeMirror = mirror;
      saveStorage(store);
      return true;
    },
    verifyMirror: async (targetUrl?: string) => {
      if (targetUrl) await openExternalUrl(targetUrl);
      return false;
    },
    findOnlineMirrors: async () => {
      const res = await providerManager.getProvider().findOnlineMirrors();
      if (res.all.length > 0) {
        store.settings.app.mirrors = res.all;
        saveStorage(store);
      }
      return res;
    },
    translateTitles: (titles: string[], targetLang: 'uk' | 'en') => translateTitlesBatch(titles, targetLang),
    getSubtitleTrack: (params: any) => fetchSubtitleTrack(params),

    // Watch History
    getWatchHistory: async (limit = 100) => {
      return [...store.watchHistory]
        .sort((a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0))
        .slice(0, limit);
    },
    saveWatchHistory: async (entry: WatchHistoryEntry) => {
      const idx = store.watchHistory.findIndex((h) => h.id === entry.id);
      if (idx >= 0) {
        store.watchHistory[idx] = { ...store.watchHistory[idx], ...entry };
      } else {
        store.watchHistory.unshift(entry);
      }
      store.watchHistory = store.watchHistory.slice(0, 500);
      saveStorage(store);
      scheduleAutoSync();
    },
    deleteWatchHistory: async (id: string) => {
      store.watchHistory = store.watchHistory.filter((h) => h.id !== id);
      store.deletedHistory[id] = Date.now();
      saveStorage(store);
      scheduleAutoSync();
    },
    clearWatchHistory: async () => {
      const now = Date.now();
      for (const h of store.watchHistory) {
        store.deletedHistory[h.id] = now;
      }
      store.watchHistory = [];
      saveStorage(store);
      scheduleAutoSync();
    },

    // Playback Progress
    getProgress: async (mediaId: string, season = 0, episode = 0) => {
      const key = `${mediaId}:${season}:${episode}`;
      const entry = store.playbackProgress[key];
      return entry ? { currentTime: entry.currentTime, duration: entry.duration } : null;
    },
    saveProgress: async (mediaId: string, season = 0, episode = 0, currentTime = 0, duration = 0) => {
      const key = `${mediaId}:${season}:${episode}`;
      store.playbackProgress[key] = { currentTime, duration, updatedAt: Date.now() };
      saveStorage(store);
      scheduleAutoSync();
    },

    // Favorites
    getFavorites: async () => [...store.favorites].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)),
    addFavorite: async (item: FavoriteItem) => {
      const idx = store.favorites.findIndex((f) => f.mediaId === item.mediaId);
      if (idx >= 0) store.favorites[idx] = item;
      else store.favorites.unshift(item);
      saveStorage(store);
      scheduleAutoSync();
    },
    removeFavorite: async (mediaId: string) => {
      store.favorites = store.favorites.filter((f) => f.mediaId !== mediaId);
      store.deletedFavorites[mediaId] = Date.now();
      saveStorage(store);
      scheduleAutoSync();
    },
    isFavorite: async (mediaId: string) => store.favorites.some((f) => f.mediaId === mediaId),

    // Collections
    getCollections: async () => [...store.collections],
    createCollection: async (name: string, description?: string) => {
      const now = Date.now();
      const col: Collection = {
        id: `col_${now}_${Math.random().toString(36).slice(2, 7)}`,
        name,
        description,
        createdAt: now,
        updatedAt: now,
      };
      store.collections.push(col);
      saveStorage(store);
      return col;
    },
    renameCollection: async (id: string, name: string) => {
      const col = store.collections.find((c) => c.id === id);
      if (col) {
        col.name = name;
        col.updatedAt = Date.now();
        saveStorage(store);
      }
    },
    deleteCollection: async (id: string) => {
      store.collections = store.collections.filter((c) => c.id !== id);
      store.collectionItems = store.collectionItems.filter((ci) => ci.collectionId !== id);
      saveStorage(store);
    },
    getCollectionItems: async (collectionId: string) =>
      store.collectionItems.filter((ci) => ci.collectionId === collectionId),
    addToCollection: async (item: CollectionItem) => {
      const exists = store.collectionItems.some(
        (ci) => ci.collectionId === item.collectionId && ci.mediaId === item.mediaId
      );
      if (!exists) {
        store.collectionItems.unshift(item);
        saveStorage(store);
      }
    },
    removeFromCollection: async (collectionId: string, mediaId: string) => {
      store.collectionItems = store.collectionItems.filter(
        (ci) => !(ci.collectionId === collectionId && ci.mediaId === mediaId)
      );
      saveStorage(store);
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
        saveStorage(store);
        return true;
      } catch {
        return false;
      }
    },

    // Search History
    getSearchHistory: async (limit = 20): Promise<SearchHistoryEntry[]> => store.searchHistory.slice(0, limit),
    addSearchHistory: async (query: string) => {
      const q = (query || '').trim();
      if (!q) return;
      store.searchHistory = [
        { query: q, searchedAt: Date.now() },
        ...store.searchHistory.filter((s) => s.query !== q),
      ].slice(0, 50);
      saveStorage(store);
    },
    deleteSearchHistory: async (query: string) => {
      store.searchHistory = store.searchHistory.filter((s) => s.query !== query);
      saveStorage(store);
    },
    clearSearchHistory: async () => {
      store.searchHistory = [];
      saveStorage(store);
    },

    // Settings
    getSettings: async () => store.settings,
    saveSettings: async (partial: Partial<UserSettings>) => {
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
        sync: { ...createDefaultSyncConfig('android'), ...(store.settings.sync || {}), ...(partial.sync || {}) },
        app: { ...store.settings.app, ...(partial.app || {}) },
      };
      if (partial.app?.activeMirror) {
        providerManager.getProvider().setActiveMirror(partial.app.activeMirror);
      }
      saveStorage(store);
      return store.settings;
    },

    // Android Separate Release Auto-Updater (checks android-v* tags & .apk assets)
    checkForUpdates: async (): Promise<UpdateInfo> => {
      const channel = store.settings.app.updateChannel === 'dev' ? 'dev' : 'stable';
      try {
        const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=20`, {
          headers: { Accept: 'application/vnd.github+json' },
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
    syncNow: () => runSync(),
    getSyncStatus: async () => syncStatus,
    applySyncCode: async (code: string) => {
      const parsed = parseSyncCode(code);
      if (!parsed) return { ok: false, error: 'Invalid sync code format' };
      store.settings.sync = {
        ...createDefaultSyncConfig('android'),
        ...(store.settings.sync || {}),
        enabled: true,
        mode: 'lan',
        lanHostUrl: parsed.hostUrl,
        lanPin: parsed.pin,
      };
      saveStorage(store);
      const status = await runSync();
      return { ok: status.state !== 'error', status, error: status.error };
    },
    onSyncUpdated: (callback: (info: { peerName?: string; at: number }) => void) => {
      syncListeners.add(callback);
      return () => syncListeners.delete(callback);
    },
  };

  return mobileApi;
}

export function installMobileBridgeIfNeeded(): boolean {
  if (typeof window === 'undefined') return false;
  if ((window as any).api) return false;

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
