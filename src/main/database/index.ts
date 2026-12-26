import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { SCHEMA_V1 } from './schema';
import {
  WatchHistoryEntry,
  FavoriteItem,
  Collection,
  CollectionItem,
  SearchHistoryEntry,
  UserSettings,
  UserProfile,
  LinkedDeviceInfo,
} from '../../shared/types';
import { DEFAULT_USER_SETTINGS, DEFAULT_HOTKEYS, DEFAULT_USER_INTERESTS, DEFAULT_SUBTITLE_STYLE } from '../../shared/constants';
import { createDefaultGoogleDriveConfig, createDefaultSyncConfig, SyncPayload, SyncProgressEntry } from '../../shared/sync';
import { areSameWatchHistoryMedia, deduplicateWatchHistory } from '../../shared/utils';

let DatabaseSync: any = null;
try {
  DatabaseSync = require('node:sqlite').DatabaseSync;
} catch {
  // node:sqlite is not available in Electron (runs Node 20.x without node:sqlite)
}

const WIN1251_MAP: Record<number, number> = {
  0x80: 0x0402, 0x81: 0x0403, 0x82: 0x201A, 0x83: 0x0453, 0x84: 0x201E, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021,
  0x88: 0x20AC, 0x89: 0x2030, 0x8A: 0x0409, 0x8B: 0x2039, 0x8C: 0x040A, 0x8D: 0x040C, 0x8E: 0x040B, 0x8F: 0x040F,
  0x90: 0x0452, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201C, 0x94: 0x201D, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
  0x99: 0x2122, 0x9A: 0x0459, 0x9B: 0x203A, 0x9C: 0x045A, 0x9D: 0x045C, 0x9E: 0x045B, 0x9F: 0x045F,
  0xA0: 0x00A0, 0xA1: 0x040E, 0xA2: 0x045E, 0xA3: 0x0408, 0xA4: 0x00A4, 0xA5: 0x0490, 0xA6: 0x00A6, 0xA7: 0x00A7,
  0xA8: 0x0401, 0xA9: 0x00A9, 0xAA: 0x0404, 0xAB: 0x00AB, 0xAC: 0x00AC, 0xAD: 0x00AD, 0xAE: 0x00AE, 0xAF: 0x0407,
  0xB0: 0x00B0, 0xB1: 0x00B1, 0xB2: 0x0406, 0xB3: 0x0456, 0xB4: 0x0491, 0xB5: 0x00B5, 0xB6: 0x00B6, 0xB7: 0x00B7,
  0xB8: 0x0451, 0xB9: 0x2116, 0xBA: 0x0454, 0xBB: 0x00BB, 0xBC: 0x0458, 0xBD: 0x0405, 0xBE: 0x0455, 0xBF: 0x0457,
};
const U_TO_CP1251 = new Map<number, number>();
for (let b = 0; b < 128; b++) U_TO_CP1251.set(b, b);
for (const [b, u] of Object.entries(WIN1251_MAP)) U_TO_CP1251.set(u, Number(b));
for (let b = 0xC0; b <= 0xFF; b++) U_TO_CP1251.set(b + 0x0350, b);

export function fixMojibake(str: string): string {
  if (typeof str !== 'string' || !str) return str;
  if (!/[Рр][\u0400-\u04ff\u2010-\u203a\x80-\xff]/.test(str)) return str;
  try {
    const bytes: number[] = [];
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      const byte = U_TO_CP1251.get(code);
      if (byte === undefined) return str;
      bytes.push(byte);
    }
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
    return decoded || str;
  } catch {
    return str;
  }
}

export function sanitizeStorageMojibake(data: StorageData): StorageData {
  if (!data) return data;
  if (Array.isArray(data.watchHistory)) {
    for (const item of data.watchHistory) {
      if (item.title) item.title = fixMojibake(item.title);
      if (item.origTitle) item.origTitle = fixMojibake(item.origTitle);
      if (item.translatorName) item.translatorName = fixMojibake(item.translatorName);
    }
  }
  if (Array.isArray(data.favorites)) {
    for (const item of data.favorites) {
      if (item.title) item.title = fixMojibake(item.title);
      if (item.origTitle) item.origTitle = fixMojibake(item.origTitle);
    }
  }
  if (Array.isArray(data.collections)) {
    for (const col of data.collections) {
      if (col.name) col.name = fixMojibake(col.name);
      if (col.description) col.description = fixMojibake(col.description);
    }
  }
  if (Array.isArray(data.collectionItems)) {
    for (const item of data.collectionItems) {
      if (item.title) item.title = fixMojibake(item.title);
    }
  }
  if (Array.isArray(data.searchHistory)) {
    for (const item of data.searchHistory) {
      if (item.query) item.query = fixMojibake(item.query);
    }
  }
  return data;
}

export const DEFAULT_PROFILE_ID = 'default';

interface ProfileRegistry {
  activeProfileId: string;
  profiles: UserProfile[];
}

interface StorageData {
  watchHistory: WatchHistoryEntry[];
  playbackProgress: Record<string, { currentTime: number; duration: number; updatedAt?: number }>;
  favorites: FavoriteItem[];
  collections: Collection[];
  collectionItems: CollectionItem[];
  searchHistory: SearchHistoryEntry[];
  settings: UserSettings;
  deletedFavorites?: Record<string, number>;
  deletedHistory?: Record<string, number>;
  deletedCollections?: Record<string, number>;
  deletedCollectionItems?: Record<string, number>;
  linkedDevices?: Record<string, LinkedDeviceInfo>;
}

function createDefaultProfileEntry(): UserProfile {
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

export class AppDatabase {
  private static instance: AppDatabase;
  private db: any = null;
  private userDataPath: string;
  private backupDir: string;
  private profilesPath: string;
  private registry: ProfileRegistry;
  private dbPath: string;
  private jsonPath: string;
  private backupJsonPath: string;
  private safeExternalBackupPath: string;
  private storage: StorageData;

  private constructor(customUserDataPath?: string) {
    const appData = app ? app.getPath('appData') : process.env.APPDATA || path.resolve(process.cwd(), '.data');
    // Always use canonical 'hdrezka-desktop' directory to avoid path mismatch between dev/prod/portable/updates
    this.userDataPath = customUserDataPath || path.join(appData, 'hdrezka-desktop');
    if (!fs.existsSync(this.userDataPath)) {
      fs.mkdirSync(this.userDataPath, { recursive: true });
    }

    this.backupDir = customUserDataPath
      ? path.join(customUserDataPath, '_backups')
      : path.join(appData, 'HDRezka_Backups');
    if (!fs.existsSync(this.backupDir)) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }

    this.profilesPath = path.join(this.userDataPath, 'profiles.json');
    this.registry = this.loadProfileRegistry();

    const paths = this.resolveProfilePaths(this.registry.activeProfileId);
    this.dbPath = paths.dbPath;
    this.jsonPath = paths.jsonPath;
    this.backupJsonPath = paths.backupJsonPath;
    this.safeExternalBackupPath = paths.safeExternalBackupPath;

    this.storage = this.createDefaultStorage();
    this.initDatabase();
  }

  public static createIsolatedForTesting(baseDir: string): AppDatabase {
    return new AppDatabase(baseDir);
  }

  private resolveProfilePaths(profileId: string): {
    dbPath: string;
    jsonPath: string;
    backupJsonPath: string;
    safeExternalBackupPath: string;
  } {
    if (!profileId || profileId === DEFAULT_PROFILE_ID) {
      return {
        dbPath: path.join(this.userDataPath, 'hdrezka.db'),
        jsonPath: path.join(this.userDataPath, 'hdrezka-data.json'),
        backupJsonPath: path.join(this.userDataPath, 'hdrezka-data.backup.json'),
        safeExternalBackupPath: path.join(this.backupDir, 'hdrezka-data.backup.json'),
      };
    }
    const safeId = profileId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dir = path.join(this.userDataPath, 'profiles', safeId);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return {
      dbPath: path.join(dir, 'hdrezka.db'),
      jsonPath: path.join(dir, 'hdrezka-data.json'),
      backupJsonPath: path.join(dir, 'hdrezka-data.backup.json'),
      safeExternalBackupPath: path.join(this.backupDir, `hdrezka-profile-${safeId}.backup.json`),
    };
  }

  private loadProfileRegistry(): ProfileRegistry {
    try {
      if (fs.existsSync(this.profilesPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.profilesPath, 'utf8'));
        if (parsed && Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
          const hasDefault = parsed.profiles.some((p: any) => p?.id === DEFAULT_PROFILE_ID);
          const profiles: UserProfile[] = hasDefault
            ? parsed.profiles
            : [createDefaultProfileEntry(), ...parsed.profiles];
          const activeProfileId = profiles.some((p) => p.id === parsed.activeProfileId)
            ? parsed.activeProfileId
            : DEFAULT_PROFILE_ID;
          return { activeProfileId, profiles };
        }
      }
    } catch {}
    const initial: ProfileRegistry = {
      activeProfileId: DEFAULT_PROFILE_ID,
      profiles: [createDefaultProfileEntry()],
    };
    this.saveProfileRegistry(initial);
    return initial;
  }

  private saveProfileRegistry(registry: ProfileRegistry = this.registry): void {
    try {
      const tmp = `${this.profilesPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(registry, null, 2), 'utf8');
      fs.renameSync(tmp, this.profilesPath);
    } catch (err) {
      console.warn('[AppDatabase] Failed to save profiles.json:', err);
    }
  }

  public getProfiles(): { profiles: UserProfile[]; activeProfileId: string; activeProfile: UserProfile } {
    const activeProfile =
      this.registry.profiles.find((p) => p.id === this.registry.activeProfileId) ||
      this.registry.profiles[0] ||
      createDefaultProfileEntry();
    return {
      profiles: this.registry.profiles.slice(),
      activeProfileId: activeProfile.id,
      activeProfile,
    };
  }

  public getActiveProfile(): UserProfile {
    return this.getProfiles().activeProfile;
  }

  public isActiveProfileLocalOnly(): boolean {
    return Boolean(this.getActiveProfile()?.localOnly);
  }

  public createProfile(input: {
    name: string;
    localOnly?: boolean;
    avatarColor?: string;
    avatarEmoji?: string;
  }): UserProfile {
    const cleanName = fixMojibake((input.name || '').trim()).slice(0, 40) || 'Локальный профиль';
    const localOnly = input.localOnly !== false;
    const now = Date.now();
    const id = `prof_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const profile: UserProfile = {
      id,
      name: cleanName,
      localOnly,
      avatarColor: input.avatarColor || '#FF7A00',
      avatarEmoji: input.avatarEmoji || (localOnly ? '🔒' : '🎬'),
      createdAt: now,
      updatedAt: now,
    };

    // Seed clean isolated storage inheriting mirrors/theme/language from current device settings
    const curSettings = this.getSettings();
    const seededSync = createDefaultSyncConfig('windows');
    seededSync.enabled = false;
    seededSync.lanServerEnabled = !localOnly;
    if (seededSync.googleDrive) {
      seededSync.googleDrive.enabled = false;
      seededSync.googleDrive.connected = false;
      seededSync.googleDrive.reminderDismissed = localOnly;
    }

    const seededStorage: StorageData = {
      ...this.createDefaultStorage(),
      settings: {
        ...DEFAULT_USER_SETTINGS,
        theme: curSettings.theme,
        language: curSettings.language,
        app: {
          ...DEFAULT_USER_SETTINGS.app,
          activeMirror: curSettings.app?.activeMirror || DEFAULT_USER_SETTINGS.app.activeMirror,
          mirrors: curSettings.app?.mirrors || DEFAULT_USER_SETTINGS.app.mirrors,
        },
        sync: seededSync,
      },
    };

    const paths = this.resolveProfilePaths(id);
    try {
      fs.writeFileSync(paths.jsonPath, JSON.stringify(seededStorage, null, 2), 'utf8');
      if (DatabaseSync) {
        try {
          const tmpDb = new DatabaseSync(paths.dbPath);
          tmpDb.exec(SCHEMA_V1);
          tmpDb
            .prepare('INSERT INTO user_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
            .run('app_settings', JSON.stringify(seededStorage.settings));
          if (typeof tmpDb.close === 'function') tmpDb.close();
        } catch {}
      }
    } catch (err) {
      console.warn('[AppDatabase] Failed to seed new profile storage:', err);
    }

    this.registry.profiles.push(profile);
    this.saveProfileRegistry();
    return profile;
  }

  public switchProfile(profileId: string): { profiles: UserProfile[]; activeProfileId: string; activeProfile: UserProfile } {
    const target = this.registry.profiles.find((p) => p.id === profileId);
    if (!target) {
      throw new Error(`Profile not found: ${profileId}`);
    }
    if (this.registry.activeProfileId === profileId) {
      return this.getProfiles();
    }

    // Flush current profile cleanly
    if (this.db) {
      try {
        if (typeof this.db.close === 'function') this.db.close();
      } catch {}
      this.db = null;
    } else {
      this.saveStorage();
    }

    this.registry.activeProfileId = profileId;
    this.saveProfileRegistry();

    const paths = this.resolveProfilePaths(profileId);
    this.dbPath = paths.dbPath;
    this.jsonPath = paths.jsonPath;
    this.backupJsonPath = paths.backupJsonPath;
    this.safeExternalBackupPath = paths.safeExternalBackupPath;
    this.storage = this.createDefaultStorage();
    this.initDatabase();

    return this.getProfiles();
  }

  public updateProfile(
    profileId: string,
    patch: Partial<Pick<UserProfile, 'name' | 'localOnly' | 'avatarColor' | 'avatarEmoji'>>
  ): UserProfile | null {
    const target = this.registry.profiles.find((p) => p.id === profileId);
    if (!target) return null;
    if (typeof patch.name === 'string' && patch.name.trim()) {
      target.name = fixMojibake(patch.name.trim()).slice(0, 40);
    }
    if (typeof patch.localOnly === 'boolean' && profileId !== DEFAULT_PROFILE_ID) {
      target.localOnly = patch.localOnly;
    }
    if (typeof patch.avatarColor === 'string' && patch.avatarColor.trim()) {
      target.avatarColor = patch.avatarColor.trim();
    }
    if (typeof patch.avatarEmoji === 'string') {
      target.avatarEmoji = patch.avatarEmoji;
    }
    target.updatedAt = Date.now();
    this.saveProfileRegistry();
    return { ...target };
  }

  public deleteProfile(profileId: string): boolean {
    if (!profileId || profileId === DEFAULT_PROFILE_ID) return false;
    const idx = this.registry.profiles.findIndex((p) => p.id === profileId);
    if (idx < 0) return false;

    if (this.registry.activeProfileId === profileId) {
      this.switchProfile(DEFAULT_PROFILE_ID);
    }

    this.registry.profiles.splice(idx, 1);
    this.saveProfileRegistry();

    try {
      const safeId = profileId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const dir = path.join(this.userDataPath, 'profiles', safeId);
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      const extBackup = path.join(this.backupDir, `hdrezka-profile-${safeId}.backup.json`);
      if (fs.existsSync(extBackup)) {
        fs.unlinkSync(extBackup);
      }
    } catch (err) {
      console.warn('[AppDatabase] Failed to remove deleted profile files:', err);
    }
    return true;
  }

  public static getInstance(): AppDatabase {
    if (!AppDatabase.instance) {
      AppDatabase.instance = new AppDatabase();
    }
    return AppDatabase.instance;
  }

  private createDefaultStorage(): StorageData {
    return {
      watchHistory: [],
      playbackProgress: {},
      favorites: [],
      collections: [],
      collectionItems: [],
      searchHistory: [],
      settings: { ...DEFAULT_USER_SETTINGS },
    };
  }

  private countLibraryItems(data: Partial<StorageData> | null | undefined): number {
    if (!data) return 0;
    const favs = Array.isArray(data.favorites) ? data.favorites.length : 0;
    const cols = Array.isArray(data.collections) ? data.collections.length : 0;
    const items = Array.isArray(data.collectionItems) ? data.collectionItems.length : 0;
    const history = Array.isArray(data.watchHistory) ? data.watchHistory.length : 0;
    return favs + cols + items + history;
  }

  private readStorageFromFile(filePath: string): StorageData | null {
    try {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf8').trim();
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            const data: StorageData = {
              ...this.createDefaultStorage(),
              ...parsed,
              settings: {
                ...DEFAULT_USER_SETTINGS,
                ...(parsed.settings || {}),
                hotkeys: { ...DEFAULT_HOTKEYS, ...(parsed.settings?.hotkeys || {}) },
                subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, ...(parsed.settings?.subtitleStyle || {}) },
                interests: { ...DEFAULT_USER_INTERESTS, ...(parsed.settings?.interests || {}) },
              },
            };
            return sanitizeStorageMojibake(data);
          }
        }
      }
    } catch (e) {
      console.warn(`[AppDatabase] Failed to read storage from ${filePath}:`, e);
    }
    return null;
  }

  private mergeStorageData(base: StorageData, incoming: StorageData): StorageData {
    // Merge favorites by mediaId (preserve base, add missing from incoming)
    const favMap = new Map<string, FavoriteItem>();
    for (const f of incoming.favorites || []) {
      if (f?.mediaId) favMap.set(f.mediaId, f);
    }
    for (const f of base.favorites || []) {
      if (f?.mediaId) favMap.set(f.mediaId, f);
    }

    // Merge collections by id
    const colMap = new Map<string, Collection>();
    for (const c of incoming.collections || []) {
      if (c?.id) colMap.set(c.id, c);
    }
    for (const c of base.collections || []) {
      if (c?.id) colMap.set(c.id, c);
    }

    // Merge collection items by collectionId_mediaId
    const itemMap = new Map<string, CollectionItem>();
    for (const it of incoming.collectionItems || []) {
      if (it?.collectionId && it?.mediaId) itemMap.set(`${it.collectionId}_${it.mediaId}`, it);
    }
    for (const it of base.collectionItems || []) {
      if (it?.collectionId && it?.mediaId) itemMap.set(`${it.collectionId}_${it.mediaId}`, it);
    }

    // Merge watch history by id/mediaId
    const histMap = new Map<string, WatchHistoryEntry>();
    for (const w of incoming.watchHistory || []) {
      const key = w.id || w.mediaId;
      if (key) histMap.set(key, w);
    }
    for (const w of base.watchHistory || []) {
      const key = w.id || w.mediaId;
      if (key) histMap.set(key, w);
    }

    // Merge playback progress
    const progress = { ...(incoming.playbackProgress || {}), ...(base.playbackProgress || {}) };

    // Merge search history
    const searches = [...(base.searchHistory || [])];
    const existingQueries = new Set(searches.map(s => s.query.toLowerCase()));
    for (const s of incoming.searchHistory || []) {
      if (s?.query && !existingQueries.has(s.query.toLowerCase())) {
        searches.push(s);
        existingQueries.add(s.query.toLowerCase());
      }
    }

    return {
      watchHistory: deduplicateWatchHistory(Array.from(histMap.values())),
      playbackProgress: progress,
      favorites: Array.from(favMap.values()),
      collections: Array.from(colMap.values()),
      collectionItems: Array.from(itemMap.values()),
      searchHistory: searches,
      settings: { ...incoming.settings, ...base.settings },
    };
  }

  private loadStorage(): void {
    let loaded: StorageData | null = null;

    // 1. Try reading the primary canonical file
    if (fs.existsSync(this.jsonPath)) {
      loaded = this.readStorageFromFile(this.jsonPath);
      if (!loaded) {
        // If file exists but failed to parse (corruption during sudden update kill), preserve it!
        try {
          const corruptedBackup = `${this.jsonPath}.corrupted-${Date.now()}`;
          fs.copyFileSync(this.jsonPath, corruptedBackup);
          console.warn(`[AppDatabase] Preserved corrupted file at ${corruptedBackup}`);
        } catch {}
      }
    }

    // 2. If primary file missing or empty library, look in backup (and legacy global paths ONLY for default profile)
    const isDefaultProfile = !this.registry || this.registry.activeProfileId === DEFAULT_PROFILE_ID;
    const candidatePaths = [
      this.backupJsonPath,
      this.safeExternalBackupPath,
      // Check legacy / alternate Electron userData directories ONLY for the default profile
      ...(isDefaultProfile && app ? [
        path.join(app.getPath('appData'), 'HDREZKA Desktop', 'hdrezka-data.json'),
        path.join(app.getPath('appData'), 'HDREZKA Desktop', 'hdrezka-data.backup.json'),
        path.join(app.getPath('appData'), 'hdrezka-client', 'hdrezka-data.json'),
        path.join(app.getPath('userData'), 'hdrezka-data.json'),
        path.join(app.getPath('userData'), 'hdrezka-data.backup.json'),
      ] : []),
    ];

    for (const candidate of candidatePaths) {
      if (candidate === this.jsonPath) continue;
      const candidateData = this.readStorageFromFile(candidate);
      if (candidateData) {
        const candidateItems = this.countLibraryItems(candidateData);
        if (candidateItems > 0) {
          if (!loaded || this.countLibraryItems(loaded) === 0) {
            console.log(`[AppDatabase] Restored user library (${candidateItems} items) from ${candidate}`);
            loaded = candidateData;
          } else {
            // Both exist: merge them so nothing is lost!
            console.log(`[AppDatabase] Merged user library from ${candidate}`);
            loaded = this.mergeStorageData(loaded, candidateData);
          }
        }
      }
    }

    this.storage = loaded || this.createDefaultStorage();
    this.saveStorage();
  }

  public createSafetyBackup(): void {
    this.saveStorage();
  }

  public close(): void {
    if (this.db) {
      try {
        if (typeof this.db.close === 'function') this.db.close();
      } catch {}
      this.db = null;
    } else {
      this.saveStorage();
    }
  }

  private saveStorage(): void {
    if (!this.storage) return;
    try {
      this.storage = sanitizeStorageMojibake(this.storage);
      const dataStr = JSON.stringify(this.storage, null, 2);
      const tmpPath = `${this.jsonPath}.tmp`;
      fs.writeFileSync(tmpPath, dataStr, 'utf8');
      fs.renameSync(tmpPath, this.jsonPath);

      // Maintain local backup in userData
      try {
        fs.writeFileSync(this.backupJsonPath, dataStr, 'utf8');
      } catch {}

      // Maintain safe external backup in %APPDATA%/HDRezka_Backups
      try {
        fs.writeFileSync(this.safeExternalBackupPath, dataStr, 'utf8');
      } catch {}
    } catch (err) {
      console.error('[AppDatabase] Failed to save JSON storage:', err);
    }
  }

  private initDatabase(): void {
    if (DatabaseSync) {
      try {
        this.db = new DatabaseSync(this.dbPath);
        this.db.exec(SCHEMA_V1);
        const cols = this.db.prepare('PRAGMA table_info(watch_history)').all() as Array<{ name: string }>;
        const colNames = new Set(cols.map((c) => c.name));
        if (!colNames.has('translator_id')) {
          this.db.exec('ALTER TABLE watch_history ADD COLUMN translator_id INTEGER');
        }
        if (!colNames.has('translator_name')) {
          this.db.exec('ALTER TABLE watch_history ADD COLUMN translator_name TEXT');
        }
        console.log('[AppDatabase] Initialized with node:sqlite at', this.dbPath);
        return;
      } catch (err) {
        console.warn('[AppDatabase] node:sqlite error, falling back:', err);
      }
    }

    // High-performance atomic JSON file persistence fallback
    console.log('[AppDatabase] Initialized with JSON storage at', this.jsonPath);
    this.loadStorage();
  }

  // --- Watch History ---
  public getWatchHistory(limit = 100): WatchHistoryEntry[] {
    if (this.db) {
      const fetchLimit = Math.max(limit * 4, 500);
      const stmt = this.db.prepare('SELECT * FROM watch_history ORDER BY last_watched_at DESC LIMIT ?');
      const rows = stmt.all(fetchLimit);
      const mapped: WatchHistoryEntry[] = rows.map((r: any) => ({
        id: r.id,
        mediaId: r.media_id,
        title: r.title,
        origTitle: r.orig_title,
        poster: r.poster,
        type: r.type,
        season: r.season,
        episode: r.episode,
        ...(typeof r.translator_id === 'number' ? { translatorId: r.translator_id } : {}),
        ...(r.translator_name ? { translatorName: r.translator_name } : {}),
        currentTime: r.current_time,
        duration: r.duration,
        percent: r.percent,
        lastWatchedAt: r.last_watched_at,
      }));
      return deduplicateWatchHistory(mapped).slice(0, limit);
    }
    return deduplicateWatchHistory(this.storage.watchHistory || []).slice(0, limit);
  }

  public saveWatchHistory(entry: WatchHistoryEntry): void {
    if (entry.title) entry.title = fixMojibake(entry.title);
    if (entry.origTitle) entry.origTitle = fixMojibake(entry.origTitle);
    if (entry.translatorName) entry.translatorName = fixMojibake(entry.translatorName);
    const hasTrId = typeof entry.translatorId === 'number' && Number.isFinite(entry.translatorId);

    if (this.db) {
      const existingRows = this.db
        .prepare('SELECT * FROM watch_history ORDER BY last_watched_at DESC')
        .all() as any[];
      const matchingRows = existingRows.filter((r) =>
        areSameWatchHistoryMedia(
          {
            id: r.id,
            mediaId: r.media_id,
            title: r.title,
            origTitle: r.orig_title,
            type: r.type,
          },
          entry
        )
      );
      const prevRow = matchingRows[0];
      const effectiveTrId = hasTrId
        ? entry.translatorId
        : typeof prevRow?.translator_id === 'number'
        ? prevRow.translator_id
        : null;
      const effectiveTrName = hasTrId
        ? entry.translatorName || null
        : entry.translatorName || prevRow?.translator_name || null;

      for (const row of matchingRows) {
        if (row.id !== entry.id) {
          this.db.prepare('DELETE FROM watch_history WHERE id = ?').run(row.id);
        }
      }

      const stmt = this.db.prepare(`
        INSERT INTO watch_history (id, media_id, title, orig_title, poster, type, season, episode, translator_id, translator_name, current_time, duration, percent, last_watched_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          media_id = excluded.media_id,
          title = excluded.title,
          orig_title = COALESCE(excluded.orig_title, watch_history.orig_title),
          poster = COALESCE(NULLIF(excluded.poster, ''), watch_history.poster),
          type = excluded.type,
          current_time = excluded.current_time,
          duration = excluded.duration,
          percent = excluded.percent,
          last_watched_at = excluded.last_watched_at,
          season = excluded.season,
          episode = excluded.episode,
          translator_id = CASE WHEN excluded.translator_id IS NOT NULL THEN excluded.translator_id ELSE watch_history.translator_id END,
          translator_name = CASE WHEN excluded.translator_id IS NOT NULL OR excluded.translator_name IS NOT NULL THEN excluded.translator_name ELSE watch_history.translator_name END
      `);
      stmt.run(
        entry.id,
        entry.mediaId,
        entry.title,
        entry.origTitle || prevRow?.orig_title || null,
        entry.poster || prevRow?.poster || '',
        entry.type,
        entry.season || null,
        entry.episode || null,
        effectiveTrId,
        effectiveTrName,
        entry.currentTime,
        entry.duration,
        entry.percent,
        entry.lastWatchedAt || Date.now()
      );
      return;
    }

    const list = this.storage.watchHistory || [];
    const matching = list
      .filter((w) => areSameWatchHistoryMedia(w, entry))
      .sort((a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0));
    const prev = matching[0];
    const updated: WatchHistoryEntry = {
      ...prev,
      ...entry,
      url: entry.url || prev?.url,
      origTitle: entry.origTitle || prev?.origTitle,
      poster: entry.poster || prev?.poster || '',
      translatorId: hasTrId ? entry.translatorId : prev?.translatorId,
      translatorName: hasTrId ? entry.translatorName : (entry.translatorName || prev?.translatorName),
      lastWatchedAt: entry.lastWatchedAt || Date.now(),
    };
    const filtered = list.filter((w) => !areSameWatchHistoryMedia(w, entry));
    filtered.unshift(updated);
    this.storage.watchHistory = filtered;
    this.saveStorage();
  }

  private getSyncTombstones(): {
    deletedHistory: Record<string, number>;
    deletedFavorites: Record<string, number>;
    deletedCollections: Record<string, number>;
    deletedCollectionItems: Record<string, number>;
    linkedDevices: Record<string, LinkedDeviceInfo>;
  } {
    if (this.db) {
      try {
        const row = this.db.prepare('SELECT value FROM user_settings WHERE key = ?').get('sync_tombstones');
        if (row?.value) {
          const parsed = JSON.parse(row.value);
          return {
            deletedHistory: parsed?.deletedHistory || {},
            deletedFavorites: parsed?.deletedFavorites || {},
            deletedCollections: parsed?.deletedCollections || {},
            deletedCollectionItems: parsed?.deletedCollectionItems || {},
            linkedDevices: parsed?.linkedDevices || {},
          };
        }
      } catch {}
      return {
        deletedHistory: {},
        deletedFavorites: {},
        deletedCollections: {},
        deletedCollectionItems: {},
        linkedDevices: {},
      };
    }
    return {
      deletedHistory: this.storage?.deletedHistory || {},
      deletedFavorites: this.storage?.deletedFavorites || {},
      deletedCollections: this.storage?.deletedCollections || {},
      deletedCollectionItems: this.storage?.deletedCollectionItems || {},
      linkedDevices: this.storage?.linkedDevices || {},
    };
  }

  private saveSyncTombstones(tombstones: {
    deletedHistory: Record<string, number>;
    deletedFavorites: Record<string, number>;
    deletedCollections?: Record<string, number>;
    deletedCollectionItems?: Record<string, number>;
    linkedDevices?: Record<string, LinkedDeviceInfo>;
  }): void {
    const existing = this.getSyncTombstones();
    const merged = {
      deletedHistory: tombstones.deletedHistory,
      deletedFavorites: tombstones.deletedFavorites,
      deletedCollections: tombstones.deletedCollections ?? existing.deletedCollections,
      deletedCollectionItems: tombstones.deletedCollectionItems ?? existing.deletedCollectionItems,
      linkedDevices: tombstones.linkedDevices ?? existing.linkedDevices,
    };
    if (this.db) {
      try {
        this.db
          .prepare('INSERT INTO user_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
          .run('sync_tombstones', JSON.stringify(merged));
      } catch {}
      return;
    }
    if (!this.storage) this.storage = this.createDefaultStorage();
    this.storage.deletedHistory = merged.deletedHistory;
    this.storage.deletedFavorites = merged.deletedFavorites;
    this.storage.deletedCollections = merged.deletedCollections;
    this.storage.deletedCollectionItems = merged.deletedCollectionItems;
    this.storage.linkedDevices = merged.linkedDevices;
    this.saveStorage();
  }

  public getLinkedDevices(): LinkedDeviceInfo[] {
    return Object.values(this.getSyncTombstones().linkedDevices || {}).sort(
      (a, b) => (b.lastSyncedAt || 0) - (a.lastSyncedAt || 0)
    );
  }

  public deleteWatchHistory(id: string, recordTombstone = true): void {
    const now = Date.now();
    if (this.db) {
      const rows = this.db.prepare('SELECT id, media_id, title, orig_title, type FROM watch_history').all() as any[];
      const target = rows.find((r) => r.id === id || r.media_id === id);
      const idsToRemove = new Set<string>([id]);
      if (target) {
        const targetObj = {
          id: target.id,
          mediaId: target.media_id,
          title: target.title,
          origTitle: target.orig_title,
          type: target.type,
        };
        for (const r of rows) {
          if (
            areSameWatchHistoryMedia(
              { id: r.id, mediaId: r.media_id, title: r.title, origTitle: r.orig_title, type: r.type },
              targetObj
            )
          ) {
            idsToRemove.add(r.id);
          }
        }
      }
      if (recordTombstone) {
        const t = this.getSyncTombstones();
        for (const remId of idsToRemove) {
          t.deletedHistory[remId] = now;
        }
        this.saveSyncTombstones(t);
      }
      const delStmt = this.db.prepare('DELETE FROM watch_history WHERE id = ?');
      for (const remId of idsToRemove) {
        delStmt.run(remId);
      }
      return;
    }

    const list = this.storage.watchHistory || [];
    const target = list.find((w) => w.id === id || w.mediaId === id);
    const idsToRemove = new Set<string>([id]);
    this.storage.watchHistory = list.filter((w) => {
      const isMatch = w.id === id || w.mediaId === id || (target ? areSameWatchHistoryMedia(w, target) : false);
      if (isMatch && w.id) idsToRemove.add(w.id);
      return !isMatch;
    });
    if (recordTombstone) {
      const t = this.getSyncTombstones();
      for (const remId of idsToRemove) {
        t.deletedHistory[remId] = now;
      }
      this.saveSyncTombstones(t);
    }
    this.saveStorage();
  }

  public clearWatchHistory(): void {
    const now = Date.now();
    const existing = this.getWatchHistory(500);
    if (existing.length > 0) {
      const t = this.getSyncTombstones();
      for (const h of existing) {
        t.deletedHistory[h.id] = now;
      }
      this.saveSyncTombstones(t);
    }
    if (this.db) {
      this.db.prepare('DELETE FROM watch_history').run();
      return;
    }
    this.storage.watchHistory = [];
    this.saveStorage();
  }

  // --- Playback Progress ---
  public getProgress(mediaId: string, season = 0, episode = 0): { currentTime: number; duration: number } | null {
    if (this.db) {
      const stmt = this.db.prepare('SELECT current_time, duration FROM playback_progress WHERE media_id = ? AND season = ? AND episode = ?');
      const row = stmt.get(mediaId, season, episode);
      if (row) {
        return { currentTime: row.current_time, duration: row.duration };
      }
      return null;
    }
    const colonKey = `${mediaId}:${season}:${episode}`;
    const legacyKey = `${mediaId}_${season}_${episode}`;
    const entry = this.storage.playbackProgress?.[colonKey] || this.storage.playbackProgress?.[legacyKey];
    return entry ? { currentTime: entry.currentTime, duration: entry.duration } : null;
  }

  public saveProgress(
    mediaId: string,
    season = 0,
    episode = 0,
    currentTime = 0,
    duration = 0,
    updatedAt = Date.now()
  ): void {
    if (this.db) {
      const stmt = this.db.prepare(`
        INSERT INTO playback_progress (media_id, season, episode, current_time, duration, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(media_id, season, episode) DO UPDATE SET
          current_time = excluded.current_time,
          duration = excluded.duration,
          updated_at = excluded.updated_at
      `);
      stmt.run(mediaId, season, episode, currentTime, duration, updatedAt);
      return;
    }
    if (!this.storage.playbackProgress) {
      this.storage.playbackProgress = {};
    }
    const colonKey = `${mediaId}:${season}:${episode}`;
    const legacyKey = `${mediaId}_${season}_${episode}`;
    delete this.storage.playbackProgress[legacyKey];
    this.storage.playbackProgress[colonKey] = { currentTime, duration, updatedAt };
    this.saveStorage();
  }

  // --- Favorites ---
  public getFavorites(): FavoriteItem[] {
    if (this.db) {
      const rows = this.db.prepare('SELECT * FROM favorites ORDER BY added_at DESC').all();
      return rows.map((r: any) => ({
        mediaId: r.media_id,
        title: r.title,
        origTitle: r.orig_title,
        poster: r.poster,
        type: r.type,
        year: r.year,
        rating: r.rating,
        addedAt: r.added_at,
      }));
    }
    return (this.storage.favorites || [])
      .slice()
      .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  }

  public addFavorite(item: FavoriteItem): void {
    if (item.title) item.title = fixMojibake(item.title);
    if (item.origTitle) item.origTitle = fixMojibake(item.origTitle);

    if (this.db) {
      const stmt = this.db.prepare(`
        INSERT INTO favorites (media_id, title, orig_title, poster, type, year, rating, added_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(media_id) DO UPDATE SET
          title = excluded.title,
          poster = excluded.poster,
          rating = excluded.rating,
          added_at = excluded.added_at
      `);
      stmt.run(
        item.mediaId,
        item.title,
        item.origTitle || null,
        item.poster,
        item.type,
        item.year || null,
        item.rating || null,
        item.addedAt || Date.now()
      );
      return;
    }

    const list = this.storage.favorites || [];
    const idx = list.findIndex((f) => f.mediaId === item.mediaId);
    const favItem: FavoriteItem = {
      ...item,
      addedAt: item.addedAt || Date.now(),
    };
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...favItem };
    } else {
      list.unshift(favItem);
    }
    this.storage.favorites = list;
    this.saveStorage();
  }

  public removeFavorite(mediaId: string, recordTombstone = true): void {
    if (recordTombstone) {
      const t = this.getSyncTombstones();
      t.deletedFavorites[mediaId] = Date.now();
      this.saveSyncTombstones(t);
    }
    if (this.db) {
      this.db.prepare('DELETE FROM favorites WHERE media_id = ?').run(mediaId);
      return;
    }
    this.storage.favorites = (this.storage.favorites || []).filter((f) => f.mediaId !== mediaId);
    this.saveStorage();
  }

  public isFavorite(mediaId: string): boolean {
    if (this.db) {
      const row = this.db.prepare('SELECT 1 FROM favorites WHERE media_id = ?').get(mediaId);
      return !!row;
    }
    return (this.storage.favorites || []).some((f) => f.mediaId === mediaId);
  }

  // --- Collections ---
  public getCollections(): Collection[] {
    if (this.db) {
      const rows = this.db.prepare(`
        SELECT c.*, COUNT(ci.media_id) as items_count
        FROM collections c
        LEFT JOIN collection_items ci ON c.id = ci.collection_id
        GROUP BY c.id
        ORDER BY c.created_at ASC
      `).all();

      return rows.map((r: any) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        itemsCount: r.items_count || 0,
      }));
    }

    const items = this.storage.collectionItems || [];
    return (this.storage.collections || [])
      .slice()
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((c) => ({
        ...c,
        itemsCount: items.filter((ci) => ci.collectionId === c.id).length,
      }));
  }

  public createCollection(name: string, description?: string): Collection {
    name = fixMojibake(name);
    if (description) description = fixMojibake(description);
    const id = 'col_' + Date.now().toString(36) + Math.random().toString(36).substring(2, 6);
    const now = Date.now();
    if (this.db) {
      this.db.prepare(`
        INSERT INTO collections (id, name, description, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, name, description || null, now, now);
    } else {
      if (!this.storage.collections) this.storage.collections = [];
      this.storage.collections.push({
        id,
        name,
        description,
        createdAt: now,
        updatedAt: now,
        itemsCount: 0,
      });
      this.saveStorage();
    }
    return {
      id,
      name,
      description,
      createdAt: now,
      updatedAt: now,
      itemsCount: 0,
    };
  }

  public renameCollection(id: string, name: string): void {
    if (this.db) {
      this.db.prepare('UPDATE collections SET name = ?, updated_at = ? WHERE id = ?').run(name, Date.now(), id);
      return;
    }
    const col = (this.storage.collections || []).find((c) => c.id === id);
    if (col) {
      col.name = name;
      col.updatedAt = Date.now();
      this.saveStorage();
    }
  }

  public deleteCollection(id: string, recordTombstone = true): void {
    if (recordTombstone) {
      const t = this.getSyncTombstones();
      t.deletedCollections[id] = Date.now();
      this.saveSyncTombstones(t);
    }
    if (this.db) {
      this.db.prepare('DELETE FROM collection_items WHERE collection_id = ?').run(id);
      this.db.prepare('DELETE FROM collections WHERE id = ?').run(id);
      return;
    }
    this.storage.collections = (this.storage.collections || []).filter((c) => c.id !== id);
    this.storage.collectionItems = (this.storage.collectionItems || []).filter((ci) => ci.collectionId !== id);
    this.saveStorage();
  }

  public getCollectionItems(collectionId: string): CollectionItem[] {
    if (this.db) {
      const rows = this.db.prepare('SELECT * FROM collection_items WHERE collection_id = ? ORDER BY added_at DESC').all(collectionId);
      return rows.map((r: any) => ({
        collectionId: r.collection_id,
        mediaId: r.media_id,
        title: r.title,
        poster: r.poster,
        type: r.type,
        year: r.year,
        rating: r.rating,
        addedAt: r.added_at,
      }));
    }
    return (this.storage.collectionItems || [])
      .filter((ci) => ci.collectionId === collectionId)
      .slice()
      .sort((a, b) => b.addedAt - a.addedAt);
  }

  public addToCollection(item: CollectionItem): void {
    if (item.title) item.title = fixMojibake(item.title);
    const addedAt = item.addedAt || Date.now();
    if (this.db) {
      const stmt = this.db.prepare(`
        INSERT INTO collection_items (collection_id, media_id, title, poster, type, year, rating, added_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(collection_id, media_id) DO UPDATE SET
          title = excluded.title,
          poster = excluded.poster,
          added_at = MAX(collection_items.added_at, excluded.added_at)
      `);
      stmt.run(
        item.collectionId,
        item.mediaId,
        item.title,
        item.poster,
        item.type,
        item.year || null,
        item.rating || null,
        addedAt
      );
      return;
    }

    if (!this.storage.collectionItems) this.storage.collectionItems = [];
    const exists = this.storage.collectionItems.some(
      (ci) => ci.collectionId === item.collectionId && ci.mediaId === item.mediaId
    );
    if (!exists) {
      this.storage.collectionItems.push({
        ...item,
        addedAt,
      });
      this.saveStorage();
    }
  }

  public removeFromCollection(collectionId: string, mediaId: string, recordTombstone = true): void {
    if (recordTombstone) {
      const t = this.getSyncTombstones();
      t.deletedCollectionItems[`${collectionId}:${mediaId}`] = Date.now();
      this.saveSyncTombstones(t);
    }
    if (this.db) {
      this.db.prepare('DELETE FROM collection_items WHERE collection_id = ? AND media_id = ?').run(collectionId, mediaId);
      return;
    }
    this.storage.collectionItems = (this.storage.collectionItems || []).filter(
      (ci) => !(ci.collectionId === collectionId && ci.mediaId === mediaId)
    );
    this.saveStorage();
  }

  // --- Search History ---
  public getSearchHistory(limit = 20): SearchHistoryEntry[] {
    if (this.db) {
      const rows = this.db.prepare('SELECT * FROM search_history ORDER BY searched_at DESC LIMIT ?').all(limit);
      return rows.map((r: any) => ({
        query: r.query,
        searchedAt: r.searched_at,
      }));
    }
    return (this.storage.searchHistory || [])
      .slice()
      .sort((a, b) => b.searchedAt - a.searchedAt)
      .slice(0, limit);
  }

  public addSearchHistory(query: string, searchedAt = Date.now()): void {
    const q = fixMojibake(query).trim();
    if (!q) return;
    if (this.db) {
      this.db.prepare(`
        INSERT INTO search_history (query, searched_at)
        VALUES (?, ?)
        ON CONFLICT(query) DO UPDATE SET searched_at = MAX(search_history.searched_at, excluded.searched_at)
      `).run(q, searchedAt);
      return;
    }
    if (!this.storage.searchHistory) this.storage.searchHistory = [];
    const list = this.storage.searchHistory.filter((s) => s.query.toLowerCase() !== q.toLowerCase());
    list.unshift({ query: q, searchedAt });
    this.storage.searchHistory = list.slice(0, 50);
    this.saveStorage();
  }

  public deleteSearchHistory(query: string): void {
    if (this.db) {
      this.db.prepare('DELETE FROM search_history WHERE query = ?').run(query);
      return;
    }
    this.storage.searchHistory = (this.storage.searchHistory || []).filter((s) => s.query !== query);
    this.saveStorage();
  }

  public clearSearchHistory(): void {
    if (this.db) {
      this.db.prepare('DELETE FROM search_history').run();
      return;
    }
    this.storage.searchHistory = [];
    this.saveStorage();
  }

  // --- User Settings ---
  private mergeSyncSettings(baseSync?: Partial<UserSettings['sync']>, nextSync?: Partial<UserSettings['sync']>) {
    const def = createDefaultSyncConfig('windows');
    return {
      ...def,
      ...(baseSync || {}),
      ...(nextSync || {}),
      googleDrive: {
        ...createDefaultGoogleDriveConfig(),
        ...(baseSync?.googleDrive || {}),
        ...(nextSync?.googleDrive || {}),
      },
    };
  }

  public getSettings(): UserSettings {
    if (this.db) {
      const row = this.db.prepare('SELECT value FROM user_settings WHERE key = ?').get('app_settings');
      if (row && row.value) {
        try {
          const parsed = JSON.parse(row.value);
          const needsSyncPersist = !parsed?.sync?.deviceId || !parsed?.sync?.lanPin;
          const resolved: UserSettings = {
            ...DEFAULT_USER_SETTINGS,
            ...parsed,
            homeSections: { ...DEFAULT_USER_SETTINGS.homeSections, ...(parsed.homeSections || {}) },
            player: { ...DEFAULT_USER_SETTINGS.player, ...(parsed.player || {}) },
            hotkeys: { ...DEFAULT_HOTKEYS, ...(parsed.hotkeys || {}) },
            subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, ...(parsed.subtitleStyle || {}) },
            interests: { ...DEFAULT_USER_INTERESTS, ...(parsed.interests || {}) },
            sync: this.mergeSyncSettings(parsed.sync),
            app: { ...DEFAULT_USER_SETTINGS.app, ...(parsed.app || {}) },
          };
          if (needsSyncPersist) {
            try {
              this.db.prepare(`
                INSERT INTO user_settings (key, value)
                VALUES (?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value
              `).run('app_settings', JSON.stringify(resolved));
            } catch {}
          }
          return resolved;
        } catch {}
      }
      const initial: UserSettings = {
        ...DEFAULT_USER_SETTINGS,
        hotkeys: { ...DEFAULT_HOTKEYS },
        subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
        interests: { ...DEFAULT_USER_INTERESTS },
        sync: createDefaultSyncConfig('windows'),
      };
      try {
        this.db.prepare(`
          INSERT INTO user_settings (key, value)
          VALUES (?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `).run('app_settings', JSON.stringify(initial));
      } catch {}
      return initial;
    }
    const stored = this.storage?.settings || ({} as Partial<UserSettings>);
    const needsSyncPersist = !stored?.sync?.deviceId || !stored?.sync?.lanPin;
    const resolved: UserSettings = {
      ...DEFAULT_USER_SETTINGS,
      ...stored,
      homeSections: { ...DEFAULT_USER_SETTINGS.homeSections, ...(stored.homeSections || {}) },
      player: { ...DEFAULT_USER_SETTINGS.player, ...(stored.player || {}) },
      hotkeys: { ...DEFAULT_HOTKEYS, ...(stored.hotkeys || {}) },
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, ...(stored.subtitleStyle || {}) },
      interests: { ...DEFAULT_USER_INTERESTS, ...(stored.interests || {}) },
      sync: this.mergeSyncSettings(stored.sync),
      app: { ...DEFAULT_USER_SETTINGS.app, ...(stored.app || {}) },
    };
    if (needsSyncPersist) {
      if (!this.storage) this.storage = this.createDefaultStorage();
      this.storage.settings = resolved;
      this.saveStorage();
    }
    return resolved;
  }

  public saveSettings(settings: Partial<UserSettings>): UserSettings {
    const current = this.getSettings();
    const updated = {
      ...current,
      ...settings,
      homeSections: { ...current.homeSections, ...(settings.homeSections || {}) },
      player: { ...current.player, ...(settings.player || {}) },
      hotkeys: { ...DEFAULT_HOTKEYS, ...current.hotkeys, ...(settings.hotkeys || {}) },
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, ...(current.subtitleStyle || {}), ...(settings.subtitleStyle || {}) },
      interests: settings.interests
        ? { ...DEFAULT_USER_INTERESTS, ...(current.interests || {}), ...settings.interests }
        : { ...DEFAULT_USER_INTERESTS, ...(current.interests || {}) },
      sync: this.mergeSyncSettings(current.sync, settings.sync),
      app: { ...current.app, ...(settings.app || {}) },
    };

    if (this.db) {
      this.db.prepare(`
        INSERT INTO user_settings (key, value)
        VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run('app_settings', JSON.stringify(updated));
    } else {
      if (!this.storage) this.storage = this.createDefaultStorage();
      this.storage.settings = updated;
      this.saveStorage();
    }
    return updated;
  }

  // --- Backup & Restore ---
  public exportData(): string {
    const data = {
      version: 1,
      exportedAt: Date.now(),
      favorites: this.getFavorites(),
      collections: this.getCollections(),
      collectionItems: this.db ? this.db.prepare('SELECT * FROM collection_items').all() : (this.storage?.collectionItems || []),
      watchHistory: this.getWatchHistory(500),
      searchHistory: this.getSearchHistory(100),
      settings: this.getSettings(),
    };
    return JSON.stringify(data, null, 2);
  }

  public importData(jsonString: string): boolean {
    try {
      const data = JSON.parse(jsonString);
      if (!data || typeof data !== 'object') return false;

      if (Array.isArray(data.favorites)) {
        for (const f of data.favorites) this.addFavorite(f);
      }
      if (Array.isArray(data.collections)) {
        for (const c of data.collections) {
          if (this.db) {
            this.db.prepare(`
              INSERT INTO collections (id, name, description, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description
            `).run(c.id, c.name, c.description || null, c.createdAt || Date.now(), c.updatedAt || Date.now());
          } else {
            const list = this.storage.collections || [];
            const idx = list.findIndex((col) => col.id === c.id);
            if (idx >= 0) {
              list[idx] = { ...list[idx], ...c };
            } else {
              list.push(c);
            }
          }
        }
      }
      if (Array.isArray(data.collectionItems)) {
        for (const ci of data.collectionItems) {
          this.addToCollection({
            collectionId: ci.collection_id || ci.collectionId,
            mediaId: ci.media_id || ci.mediaId,
            title: ci.title,
            poster: ci.poster,
            type: ci.type,
            year: ci.year,
            rating: ci.rating,
            addedAt: ci.added_at || ci.addedAt || Date.now(),
          });
        }
      }
      if (Array.isArray(data.watchHistory)) {
        for (const w of data.watchHistory) this.saveWatchHistory(w);
      }
      if (data.settings) {
        this.saveSettings(data.settings);
      }
      this.saveStorage();
      return true;
    } catch (err) {
      console.error('[AppDatabase] Import failed:', err);
      return false;
    }
  }

  // --- Auto-Sync Payload Export & Apply ---
  public exportSyncPayload(): SyncPayload {
    const settings = this.getSettings();
    const syncCfg = settings.sync || createDefaultSyncConfig('windows');
    const watchHistory = this.getWatchHistory(500);
    const favorites = this.getFavorites();
    const collections = this.getCollections();
    const searchHistory = this.getSearchHistory(50);
    const collectionItems: CollectionItem[] = this.db
      ? (this.db.prepare('SELECT * FROM collection_items').all() as any[]).map((r) => ({
          collectionId: r.collection_id,
          mediaId: r.media_id,
          title: r.title,
          poster: r.poster,
          type: r.type,
          year: r.year,
          rating: r.rating,
          addedAt: r.added_at,
        }))
      : (this.storage?.collectionItems || []).slice();
    const playbackProgress: Record<string, SyncProgressEntry> = {};

    if (this.db) {
      try {
        const rows = this.db.prepare('SELECT media_id, season, episode, current_time, duration, updated_at FROM playback_progress').all();
        for (const row of rows) {
          const key = `${row.media_id}:${row.season || 0}:${row.episode || 0}`;
          playbackProgress[key] = {
            currentTime: Number(row.current_time) || 0,
            duration: Number(row.duration) || 0,
            updatedAt: Number(row.updated_at) || Date.now(),
          };
        }
      } catch {}
    } else if (this.storage?.playbackProgress) {
      for (const [rawKey, val] of Object.entries(this.storage.playbackProgress)) {
        // Normalize legacy `${mediaId}_${season}_${episode}` keys to `${mediaId}:${season}:${episode}`
        let key = rawKey;
        if (!rawKey.includes(':')) {
          const m = rawKey.match(/^(.+)_(\d+)_(\d+)$/);
          if (m) key = `${m[1]}:${m[2]}:${m[3]}`;
        }
        playbackProgress[key] = {
          currentTime: Number(val?.currentTime) || 0,
          duration: Number(val?.duration) || 0,
          updatedAt: Number(val?.updatedAt) || 0,
        };
      }
    }

    const tombstones = this.getSyncTombstones();

    return {
      schemaVersion: 1,
      deviceId: syncCfg.deviceId,
      deviceName: syncCfg.deviceName || 'Windows PC',
      platform: 'windows',
      updatedAt: Date.now(),
      watchHistory,
      playbackProgress,
      favorites,
      deletedFavorites: tombstones.deletedFavorites,
      deletedHistory: tombstones.deletedHistory,
      collections,
      collectionItems,
      deletedCollections: tombstones.deletedCollections,
      deletedCollectionItems: tombstones.deletedCollectionItems,
      searchHistory,
      ...(settings.interests ? { interests: settings.interests } : {}),
      ...(Array.isArray(settings.wishlist) && settings.wishlist.length > 0 ? { wishlist: settings.wishlist } : {}),
      ...(Array.isArray(settings.episodeReminders) && settings.episodeReminders.length > 0
        ? { episodeReminders: settings.episodeReminders }
        : {}),
      linkedDevices: tombstones.linkedDevices,
    };
  }

  public applySyncPayload(payload: SyncPayload): void {
    if (!payload || payload.schemaVersion !== 1) return;

    if (this.db) {
      try {
        // Apply watch history
        for (const w of payload.watchHistory || []) {
          this.saveWatchHistory(w);
        }
        // Remove tombstoned history
        for (const [id, delTs] of Object.entries(payload.deletedHistory || {})) {
          const alive = (payload.watchHistory || []).find((h) => h.id === id && (h.lastWatchedAt || 0) > delTs);
          if (!alive) this.deleteWatchHistory(id, false);
        }
        // Apply playback progress (preserve remote updatedAt timestamp)
        for (const [key, prog] of Object.entries(payload.playbackProgress || {})) {
          const parts = key.split(':');
          const episode = Number(parts.pop() || 0);
          const season = Number(parts.pop() || 0);
          const mediaId = parts.join(':');
          if (mediaId) {
            this.saveProgress(
              mediaId,
              season,
              episode,
              prog.currentTime || 0,
              prog.duration || 0,
              prog.updatedAt || Date.now()
            );
          }
        }
        // Apply favorites
        for (const f of payload.favorites || []) {
          this.addFavorite(f);
        }
        for (const [mediaId, delTs] of Object.entries(payload.deletedFavorites || {})) {
          const alive = (payload.favorites || []).find((f) => f.mediaId === mediaId && (f.addedAt || 0) > delTs);
          if (!alive) this.removeFavorite(mediaId, false);
        }
        // Apply collections & collection items
        if (Array.isArray(payload.collections)) {
          for (const c of payload.collections) {
            this.db.prepare(`
              INSERT INTO collections (id, name, description, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, updated_at = excluded.updated_at
            `).run(c.id, c.name, c.description || null, c.createdAt || Date.now(), c.updatedAt || Date.now());
          }
          for (const [colId, delTs] of Object.entries(payload.deletedCollections || {})) {
            const alive = payload.collections.find((c) => c.id === colId && Math.max(c.updatedAt || 0, c.createdAt || 0) > delTs);
            if (!alive) this.deleteCollection(colId, false);
          }
        }
        if (Array.isArray(payload.collectionItems)) {
          for (const ci of payload.collectionItems) {
            this.addToCollection(ci);
          }
          for (const [key, delTs] of Object.entries(payload.deletedCollectionItems || {})) {
            const sep = key.indexOf(':');
            if (sep > 0) {
              const colId = key.slice(0, sep);
              const mediaId = key.slice(sep + 1);
              const alive = payload.collectionItems.find((ci) => ci.collectionId === colId && ci.mediaId === mediaId && (ci.addedAt || 0) > delTs);
              if (!alive) this.removeFromCollection(colId, mediaId, false);
            }
          }
        }
        if (Array.isArray(payload.searchHistory)) {
          for (const s of payload.searchHistory) {
            if (s?.query) this.addSearchHistory(s.query, s.searchedAt || Date.now());
          }
        }
        if (payload.interests) {
          this.saveSettings({ interests: payload.interests });
        }
        if (Array.isArray(payload.wishlist) && payload.wishlist.length > 0) {
          this.saveSettings({ wishlist: payload.wishlist });
        }
        if (Array.isArray(payload.episodeReminders) && payload.episodeReminders.length > 0) {
          this.saveSettings({ episodeReminders: payload.episodeReminders });
        }
        this.saveSyncTombstones({
          deletedFavorites: payload.deletedFavorites || {},
          deletedHistory: payload.deletedHistory || {},
          deletedCollections: payload.deletedCollections || {},
          deletedCollectionItems: payload.deletedCollectionItems || {},
          linkedDevices: payload.linkedDevices || {},
        });
      } catch (err) {
        console.error('[AppDatabase] Failed to apply sync payload to SQLite:', err);
      }
      return;
    }

    if (!this.storage) this.storage = this.createDefaultStorage();
    this.storage.watchHistory = payload.watchHistory || [];
    this.storage.playbackProgress = {};
    for (const [key, prog] of Object.entries(payload.playbackProgress || {})) {
      this.storage.playbackProgress[key] = {
        currentTime: prog.currentTime || 0,
        duration: prog.duration || 0,
        updatedAt: prog.updatedAt || Date.now(),
      };
    }
    this.storage.favorites = payload.favorites || [];
    if (Array.isArray(payload.collections)) {
      this.storage.collections = payload.collections;
    }
    if (Array.isArray(payload.collectionItems)) {
      this.storage.collectionItems = payload.collectionItems;
    }
    if (Array.isArray(payload.searchHistory)) {
      this.storage.searchHistory = payload.searchHistory;
    }
    if (payload.interests) {
      this.storage.settings = {
        ...this.getSettings(),
        interests: payload.interests,
      };
    }
    if (Array.isArray(payload.wishlist) && payload.wishlist.length > 0) {
      this.storage.settings = {
        ...this.getSettings(),
        wishlist: payload.wishlist,
      };
    }
    if (Array.isArray(payload.episodeReminders) && payload.episodeReminders.length > 0) {
      this.storage.settings = {
        ...this.getSettings(),
        episodeReminders: payload.episodeReminders,
      };
    }
    this.storage.deletedFavorites = payload.deletedFavorites || {};
    this.storage.deletedHistory = payload.deletedHistory || {};
    this.storage.deletedCollections = payload.deletedCollections || {};
    this.storage.deletedCollectionItems = payload.deletedCollectionItems || {};
    this.storage.linkedDevices = payload.linkedDevices || {};
    this.saveStorage();
  }
}
