import { contextBridge, ipcRenderer, webFrame } from 'electron';
import { IPC_CHANNELS } from '../shared/constants';
import {
  CatalogFilter,
  WatchHistoryEntry,
  FavoriteItem,
  CollectionItem,
  UserSettings,
} from '../shared/types';

export const api = {
  // Window
  minimize: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE),
  maximize: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MAXIMIZE),
  unmaximize: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_UNMAXIMIZE),
  close: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CLOSE),
  isMaximized: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_IS_MAXIMIZED),
  setAlwaysOnTop: (flag?: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_ALWAYS_ON_TOP, flag),
  isAlwaysOnTop: (): Promise<boolean> =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_IS_ALWAYS_ON_TOP),
  setBounds: (bounds: { x?: number; y?: number; width?: number; height?: number }) =>
    ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_BOUNDS, bounds),
  getBounds: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_GET_BOUNDS),
  startWindowDrag: (initDx = 0, initDy = 0): void =>
    ipcRenderer.send(IPC_CHANNELS.WINDOW_DRAG_START, initDx, initDy),
  moveWindow: (x: number, y: number): void =>
    ipcRenderer.send(IPC_CHANNELS.WINDOW_DRAG_MOVE, x, y),
  endWindowDrag: (): void =>
    ipcRenderer.send(IPC_CHANNELS.WINDOW_DRAG_END),
  onPipActivity: (callback: (event: 'hover' | 'leave' | 'click') => void) => {
    const handler = (_: any, event: 'hover' | 'leave' | 'click') => callback(event);
    ipcRenderer.on(IPC_CHANNELS.WINDOW_PIP_ACTIVITY, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.WINDOW_PIP_ACTIVITY, handler);
    };
  },
  setZoomFactor: (factor: number): void => webFrame.setZoomFactor(factor),
  getZoomFactor: (): number => webFrame.getZoomFactor(),

  // Provider & Content
  getHomeSections: () => ipcRenderer.invoke(IPC_CHANNELS.GET_HOME_SECTIONS),
  getCatalog: (filter: CatalogFilter) => ipcRenderer.invoke(IPC_CHANNELS.GET_CATALOG, filter),
  getDetails: (urlOrId: string, meta?: any) => ipcRenderer.invoke(IPC_CHANNELS.GET_DETAILS, urlOrId, meta),
  lookupReleaseDate: (params: {
    mediaId?: string;
    title: string;
    origTitle?: string;
    year?: number;
    type?: import('../shared/types').ContentType;
    url?: string;
    releaseDate?: string;
  }): Promise<import('../shared/types').ReleaseDateLookupResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.LOOKUP_RELEASE_DATE, params),
  getSeriesSchedule: (params: {
    mediaId?: string;
    title: string;
    origTitle?: string;
    year?: number;
    type?: import('../shared/types').ContentType;
  }): Promise<import('../shared/types').SeriesScheduleResult | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_SERIES_SCHEDULE, params),
  prefetchDetails: (items: Array<Partial<import('../shared/types').MediaItem>>): Promise<void> =>
    ipcRenderer.invoke(IPC_CHANNELS.PREFETCH_DETAILS, items),
  getSeriesEpisodes: (mediaId: string, translatorId: number) =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_SERIES_EPISODES, mediaId, translatorId),
  getStream: (params: {
    mediaId: string;
    translatorId: number;
    season?: number;
    episode?: number;
    isCamRip?: boolean;
    isAds?: boolean;
    isDirector?: boolean;
    title?: string;
    origTitle?: string;
    year?: number;
    translatorName?: string;
    forceRefresh?: boolean;
    skipShiza?: boolean;
  }) => ipcRenderer.invoke(IPC_CHANNELS.GET_STREAM, params),
  getTrailer: (params: {
    mediaId?: string;
    title: string;
    origTitle?: string;
    year?: number;
    url?: string;
    lang?: string;
    trailerUrl?: string;
    type?: import('../shared/types').ContentType;
    rutubeId?: string;
  }): Promise<import('../shared/types').TrailerResult | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_TRAILER, params),
  searchFast: (query: string) => ipcRenderer.invoke(IPC_CHANNELS.SEARCH_FAST, query),
  searchAdvanced: (
    query: string,
    page = 1,
    filterType: import('../shared/types').SearchFilterType = 'all'
  ): Promise<import('../shared/types').SearchResult> =>
    ipcRenderer.invoke(IPC_CHANNELS.SEARCH_ADVANCED, query, page, filterType),
  searchTrailers: (query: string): Promise<import('../shared/types').TrailerSearchItem[]> =>
    ipcRenderer.invoke(IPC_CHANNELS.SEARCH_TRAILERS, query),
  checkMirrors: () => ipcRenderer.invoke(IPC_CHANNELS.CHECK_MIRRORS),
  setActiveMirror: (mirror: string) => ipcRenderer.invoke(IPC_CHANNELS.SET_ACTIVE_MIRROR, mirror),
  verifyMirror: (targetUrl?: string): Promise<boolean> => ipcRenderer.invoke(IPC_CHANNELS.VERIFY_MIRROR, targetUrl),
  findOnlineMirrors: (): Promise<{ added: string[]; all: string[] }> =>
    ipcRenderer.invoke(IPC_CHANNELS.FIND_ONLINE_MIRRORS),
  translateTitles: (titles: string[], targetLang: 'ru' | 'uk' | 'en'): Promise<Record<string, string>> =>
    ipcRenderer.invoke(IPC_CHANNELS.TRANSLATE_TITLES, titles, targetLang),
  getSubtitleTrack: (params: {
    title?: string;
    origTitle?: string;
    year?: number;
    season?: number;
    episode?: number;
    lang: 'ru' | 'uk' | 'en';
    existingSubtitles?: Array<{ language: string; url: string }>;
    mediaId?: string;
    translatorId?: number;
    translators?: import('../shared/types').Translator[];
    directUrl?: string;
    directLanguage?: string;
  }): Promise<import('../shared/types').SubtitleFetchResult | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_SUBTITLE_TRACK, params),

  // Watch History
  getWatchHistory: (limit?: number) => ipcRenderer.invoke(IPC_CHANNELS.GET_WATCH_HISTORY, limit),
  saveWatchHistory: (entry: WatchHistoryEntry) =>
    ipcRenderer.invoke(IPC_CHANNELS.SAVE_WATCH_HISTORY, entry),
  deleteWatchHistory: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.DELETE_WATCH_HISTORY, id),
  clearWatchHistory: () => ipcRenderer.invoke(IPC_CHANNELS.CLEAR_WATCH_HISTORY),

  // Playback Progress
  getProgress: (mediaId: string, season = 0, episode = 0) =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_PROGRESS, mediaId, season, episode),
  saveProgress: (
    mediaId: string,
    season = 0,
    episode = 0,
    currentTime = 0,
    duration = 0
  ) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.SAVE_PROGRESS,
      mediaId,
      season,
      episode,
      currentTime,
      duration
    ),

  // Favorites
  getFavorites: () => ipcRenderer.invoke(IPC_CHANNELS.GET_FAVORITES),
  addFavorite: (item: FavoriteItem) => ipcRenderer.invoke(IPC_CHANNELS.ADD_FAVORITE, item),
  removeFavorite: (mediaId: string) => ipcRenderer.invoke(IPC_CHANNELS.REMOVE_FAVORITE, mediaId),
  isFavorite: (mediaId: string) => ipcRenderer.invoke(IPC_CHANNELS.IS_FAVORITE, mediaId),

  // Collections
  getCollections: () => ipcRenderer.invoke(IPC_CHANNELS.GET_COLLECTIONS),
  createCollection: (name: string, description?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CREATE_COLLECTION, name, description),
  renameCollection: (id: string, name: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.RENAME_COLLECTION, id, name),
  deleteCollection: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.DELETE_COLLECTION, id),
  getCollectionItems: (collectionId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_COLLECTION_ITEMS, collectionId),
  addToCollection: (item: CollectionItem) =>
    ipcRenderer.invoke(IPC_CHANNELS.ADD_TO_COLLECTION, item),
  removeFromCollection: (collectionId: string, mediaId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.REMOVE_FROM_COLLECTION, collectionId, mediaId),
  exportData: () => ipcRenderer.invoke(IPC_CHANNELS.EXPORT_DATA),
  importData: (jsonString: string) => ipcRenderer.invoke(IPC_CHANNELS.IMPORT_DATA, jsonString),

  // Search History
  getSearchHistory: (limit?: number) => ipcRenderer.invoke(IPC_CHANNELS.GET_SEARCH_HISTORY, limit),
  addSearchHistory: (query: string) => ipcRenderer.invoke(IPC_CHANNELS.ADD_SEARCH_HISTORY, query),
  deleteSearchHistory: (query: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.DELETE_SEARCH_HISTORY, query),
  clearSearchHistory: () => ipcRenderer.invoke(IPC_CHANNELS.CLEAR_SEARCH_HISTORY),

  // Settings
  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.GET_SETTINGS),
  saveSettings: (settings: Partial<UserSettings>) =>
    ipcRenderer.invoke(IPC_CHANNELS.SAVE_SETTINGS, settings),

  // App & Updates
  checkForUpdates: (): Promise<import('../shared/types').UpdateInfo> =>
    ipcRenderer.invoke(IPC_CHANNELS.CHECK_FOR_UPDATES),
  downloadUpdate: (assetUrl?: string): Promise<{ success: boolean; filePath?: string; openedInBrowser?: boolean; error?: string }> =>
    ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_UPDATE, assetUrl),
  installUpdate: (): Promise<boolean> => ipcRenderer.invoke(IPC_CHANNELS.INSTALL_UPDATE),
  scheduleUpdateOnExit: (enabled = true): Promise<boolean> =>
    ipcRenderer.invoke(IPC_CHANNELS.SCHEDULE_UPDATE_ON_EXIT, enabled),
  checkJustUpdated: (): Promise<boolean> => ipcRenderer.invoke(IPC_CHANNELS.CHECK_JUST_UPDATED),
  onAppNavigate: (callback: (direction: 'back' | 'forward') => void) => {
    const handler = (_: any, direction: 'back' | 'forward') => callback(direction);
    ipcRenderer.on(IPC_CHANNELS.APP_NAVIGATE, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.APP_NAVIGATE, handler);
    };
  },
  onUpdateProgress: (callback: (progress: import('../shared/types').UpdateProgress) => void) => {
    const handler = (_: any, progress: import('../shared/types').UpdateProgress) => callback(progress);
    ipcRenderer.on(IPC_CHANNELS.ON_UPDATE_PROGRESS, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.ON_UPDATE_PROGRESS, handler);
    };
  },
  openExternalUrl: (url: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC_CHANNELS.OPEN_EXTERNAL_URL, url),
  clearCache: () => ipcRenderer.invoke(IPC_CHANNELS.CLEAR_CACHE),
  setAdBlock: (enabled: boolean): Promise<{ enabled: boolean; blockedCount: number }> =>
    ipcRenderer.invoke(IPC_CHANNELS.BROWSER_SET_ADBLOCK, enabled),
  getAdBlockStats: (): Promise<{ enabled: boolean; blockedCount: number }> =>
    ipcRenderer.invoke(IPC_CHANNELS.BROWSER_GET_ADBLOCK),
  onBrowserWebviewKey: (callback: (code: string) => void) => {
    const handler = (_: any, code: string) => callback(code);
    ipcRenderer.on(IPC_CHANNELS.BROWSER_WEBVIEW_KEY, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.BROWSER_WEBVIEW_KEY, handler);
    };
  },

  // Auto-Sync (PC <-> Android)
  syncNow: (): Promise<import('../shared/sync').SyncStatus> =>
    ipcRenderer.invoke(IPC_CHANNELS.SYNC_NOW),
  getSyncStatus: (): Promise<import('../shared/sync').SyncStatus> =>
    ipcRenderer.invoke(IPC_CHANNELS.SYNC_GET_STATUS),
  applySyncCode: (code: string): Promise<{ ok: boolean; status?: import('../shared/sync').SyncStatus; error?: string }> =>
    ipcRenderer.invoke(IPC_CHANNELS.SYNC_APPLY_CODE, code),
  onSyncUpdated: (callback: (info: { peerName?: string; at: number }) => void) => {
    const handler = (_: any, info: { peerName?: string; at: number }) => callback(info);
    ipcRenderer.on(IPC_CHANNELS.SYNC_ON_UPDATED, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.SYNC_ON_UPDATED, handler);
    };
  },

  // Local Profiles (isolated profiles without sync)
  getProfiles: (): Promise<{
    profiles: import('../shared/types').UserProfile[];
    activeProfileId: string;
    activeProfile: import('../shared/types').UserProfile;
  }> => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_LIST),
  createProfile: (input: {
    name: string;
    localOnly?: boolean;
    avatarColor?: string;
    avatarEmoji?: string;
  }): Promise<{
    profile: import('../shared/types').UserProfile;
    profiles: import('../shared/types').UserProfile[];
    activeProfileId: string;
    activeProfile: import('../shared/types').UserProfile;
  }> => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_CREATE, input),
  switchProfile: (profileId: string): Promise<{
    profiles: import('../shared/types').UserProfile[];
    activeProfileId: string;
    activeProfile: import('../shared/types').UserProfile;
    settings: UserSettings;
  }> => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_SWITCH, profileId),
  updateProfile: (
    profileId: string,
    patch: Partial<Pick<import('../shared/types').UserProfile, 'name' | 'localOnly' | 'avatarColor' | 'avatarEmoji'>>
  ): Promise<{
    profile: import('../shared/types').UserProfile | null;
    profiles: import('../shared/types').UserProfile[];
    activeProfileId: string;
    activeProfile: import('../shared/types').UserProfile;
  }> => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_UPDATE, profileId, patch),
  deleteProfile: (profileId: string): Promise<{
    ok: boolean;
    profiles: import('../shared/types').UserProfile[];
    activeProfileId: string;
    activeProfile: import('../shared/types').UserProfile;
    settings: UserSettings;
  }> => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_DELETE, profileId),

  // Personal Google Drive Cloud Sync & Backup
  startGoogleDriveAuth: (params?: {
    clientId?: string;
    clientSecret?: string;
    accessToken?: string;
    refreshToken?: string;
  }): Promise<{
    ok: boolean;
    needsCredentials?: boolean;
    email?: string;
    status?: import('../shared/sync').SyncStatus;
    settings?: UserSettings;
    error?: string;
  }> => ipcRenderer.invoke(IPC_CHANNELS.GDRIVE_AUTH_START, params),
  syncGoogleDriveNow: (): Promise<import('../shared/sync').SyncStatus> =>
    ipcRenderer.invoke(IPC_CHANNELS.GDRIVE_SYNC_NOW),
  disconnectGoogleDrive: (): Promise<{
    ok: boolean;
    status?: import('../shared/sync').SyncStatus;
    settings?: UserSettings;
  }> => ipcRenderer.invoke(IPC_CHANNELS.GDRIVE_DISCONNECT),

  // Wi-Fi Audio Transfer Bridge
  getAudioBridgeInfo: (): Promise<{
    role: 'pc' | 'android';
    baseUrl: string;
    pin: string;
    deviceName: string;
    lanServerRunning: boolean;
    lanUrls: string[];
  }> => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_BRIDGE_GET_INFO),

  // Deep Links (hdrezka://watch/CODE)
  getPendingDeepLink: (): Promise<string | null> =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_GET_PENDING_DEEP_LINK),
  onDeepLink: (callback: (url: string) => void) => {
    const handler = (_: any, url: string) => callback(url);
    ipcRenderer.on(IPC_CHANNELS.APP_DEEP_LINK, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.APP_DEEP_LINK, handler);
    };
  },

  // Android Local Device Backup (no-op stubs on Windows desktop)
  getLocalBackupInfo: async (): Promise<import('../shared/localBackup').LocalBackupInfo> => ({
    supported: false,
    publicPath: 'Documents/HDREZKA/hdrezka-backup.json',
    restoredFrom: null,
  }),
  backupLocalNow: async (): Promise<{
    ok: boolean;
    info: import('../shared/localBackup').LocalBackupInfo;
  }> => ({
    ok: false,
    info: { supported: false, publicPath: 'Documents/HDREZKA/hdrezka-backup.json', restoredFrom: null },
  }),
  restoreLocalBackupFromFile: async (): Promise<{
    ok: boolean;
    cancelled?: boolean;
    error?: string;
    settings?: UserSettings;
    info?: import('../shared/localBackup').LocalBackupInfo;
  }> => ({ ok: false, error: 'Not supported on desktop' }),
};

contextBridge.exposeInMainWorld('api', api);
