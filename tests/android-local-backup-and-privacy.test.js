const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');

const rootDir = path.resolve(__dirname, '..');

function loadTs(relPath) {
  const fullPath = path.join(rootDir, relPath);
  const res = esbuild.buildSync({
    entryPoints: [fullPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', '@capacitor/core', '@capacitor/app', '@capacitor/browser', '@capacitor/status-bar'],
  });
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (id === 'electron') {
      return {
        app: {
          name: 'hdrezka-desktop',
          getPath: () => os.tmpdir(),
          getName: () => 'HDREZKA',
          getVersion: () => '0.30.3',
          whenReady: () => new Promise(() => {}),
          commandLine: { appendSwitch: () => {} },
          isPackaged: false,
        },
        ipcMain: { handle: () => {}, on: () => {} },
        BrowserWindow: class {},
        shell: { openExternal: async () => true },
        session: { defaultSession: {} },
        screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
        net: { fetch: (...args) => global.fetch(...args) },
        webContents: { getAllWebContents: () => [] },
        webFrameMain: {},
      };
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', res.outputFiles[0].text);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

const {
  hasMeaningfulUserData,
  sanitizeBackupForPublicStorage,
  parseLocalBackupSnapshot,
  pickBestBackupSnapshot,
} = loadTs('src/shared/localBackup.ts');

const { mergeSyncPayloads } = loadTs('src/shared/sync.ts');
const { createMobileApi } = loadTs('src/mobile/mobileApi.ts');

test('sanitizeBackupForPublicStorage strips all OAuth/API secrets while preserving library data and Drive email hint', () => {
  const snap = {
    schemaVersion: 1,
    exportedAt: 1700000000000,
    platform: 'android',
    activeProfileId: 'default',
    profiles: [{ id: 'default', name: 'Основной', localOnly: false, createdAt: 1, updatedAt: 1 }],
    stores: {
      default: {
        watchHistory: [{ id: 'm1', mediaId: 'm1', title: 'Dune', poster: '', type: 'film', currentTime: 120, duration: 5000, lastWatchedAt: 100 }],
        playbackProgress: { 'm1:0:0': { currentTime: 120, duration: 5000, updatedAt: 100 } },
        favorites: [{ mediaId: 'm1', title: 'Dune', poster: '', type: 'film', addedAt: 100 }],
        collections: [],
        collectionItems: [],
        searchHistory: [{ query: 'dune', searchedAt: 100 }],
        settings: {
          theme: 'dark',
          language: 'ru',
          sync: {
            enabled: true,
            mode: 'gdrive',
            deviceId: 'dev_1',
            deviceName: 'Android',
            gistToken: 'ghp_secret_gist_token',
            customToken: 'custom_secret_token',
            googleDrive: {
              enabled: true,
              connected: true,
              accountEmail: 'user@example.com',
              accessToken: 'ya29.secret_access',
              refreshToken: '1//secret_refresh',
              clientId: 'client-123',
              clientSecret: 'secret-xyz',
              folderId: 'folder-1',
              fileId: 'file-1',
              expiresAt: Date.now() + 3600000,
            },
          },
        },
        deletedFavorites: {},
        deletedHistory: {},
        deletedCollections: {},
        deletedCollectionItems: {},
        linkedDevices: {},
      },
    },
  };

  const sanitized = sanitizeBackupForPublicStorage(snap);
  const pubSync = sanitized.stores.default.settings.sync;

  // Secrets MUST be stripped
  assert.equal(pubSync.gistToken, '');
  assert.equal(pubSync.customToken, '');
  assert.equal(pubSync.googleDrive.accessToken, '');
  assert.equal(pubSync.googleDrive.refreshToken, '');
  assert.equal(pubSync.googleDrive.clientSecret, '');
  assert.equal(pubSync.googleDrive.connected, false);
  assert.equal(pubSync.googleDrive.expiresAt, 0);

  // Metadata and library data MUST be preserved
  assert.equal(sanitized.hadGoogleDriveConnected, true);
  assert.equal(sanitized.googleDriveEmail, 'user@example.com');
  assert.equal(pubSync.googleDrive.accountEmail, 'user@example.com');
  assert.equal(pubSync.googleDrive.folderId, 'folder-1');
  assert.equal(sanitized.stores.default.watchHistory.length, 1);
  assert.equal(sanitized.stores.default.favorites.length, 1);

  // Original snapshot MUST NOT be mutated
  assert.equal(snap.stores.default.settings.sync.googleDrive.refreshToken, '1//secret_refresh');
});

test('hasMeaningfulUserData, parseLocalBackupSnapshot, and pickBestBackupSnapshot handle edge cases', () => {
  assert.equal(hasMeaningfulUserData(null, []), false);
  assert.equal(
    hasMeaningfulUserData(
      {
        watchHistory: [],
        favorites: [],
        collections: [],
        collectionItems: [],
        searchHistory: [],
        playbackProgress: {},
        settings: { wishlist: [], interests: { onboardingCompleted: false } },
      },
      [{ id: 'default' }]
    ),
    false
  );
  assert.equal(
    hasMeaningfulUserData({ settings: { wishlist: [{ mediaId: 'w1', title: 'Soon', poster: '', type: 'film', addedAt: 1 }] } }, []),
    true
  );

  // Invalid inputs
  assert.equal(parseLocalBackupSnapshot(''), null);
  assert.equal(parseLocalBackupSnapshot('not-json'), null);
  assert.equal(parseLocalBackupSnapshot('{"hello":"world"}'), null);

  // Legacy exportData() JSON fallback
  const legacy = parseLocalBackupSnapshot(
    JSON.stringify({
      version: 1,
      exportedAt: 12345,
      favorites: [{ mediaId: 'f1', title: 'Matrix', poster: '', type: 'film', addedAt: 10 }],
      watchHistory: [],
    })
  );
  assert.ok(legacy);
  assert.equal(legacy.stores.default.favorites.length, 1);

  // pickBestBackupSnapshot merges newer public data with private Drive tokens when email matches
  const privSnap = {
    schemaVersion: 1,
    exportedAt: 1000,
    platform: 'android',
    activeProfileId: 'default',
    profiles: [],
    stores: {
      default: {
        watchHistory: [],
        settings: {
          sync: {
            googleDrive: {
              connected: true,
              accountEmail: 'me@gmail.com',
              accessToken: 'tok_live',
              refreshToken: 'ref_live',
            },
          },
        },
      },
    },
  };
  const pubSnap = {
    schemaVersion: 1,
    exportedAt: 2000,
    platform: 'android',
    activeProfileId: 'default',
    profiles: [],
    stores: {
      default: {
        watchHistory: [{ id: 'new1', mediaId: 'new1', title: 'Newer', poster: '', type: 'film', currentTime: 50, duration: 100, lastWatchedAt: 2000 }],
        settings: {
          sync: {
            googleDrive: {
              connected: false,
              accountEmail: 'me@gmail.com',
              accessToken: '',
              refreshToken: '',
            },
          },
        },
      },
    },
  };
  const best = pickBestBackupSnapshot(privSnap, pubSnap);
  assert.equal(best.source, 'public');
  assert.equal(best.snapshot.stores.default.watchHistory[0].id, 'new1');
  assert.equal(best.snapshot.stores.default.settings.sync.googleDrive.refreshToken, 'ref_live');
});

test('mergeSyncPayloads union-merges wishlist items across devices without data loss', () => {
  const local = {
    schemaVersion: 1,
    deviceId: 'dev_android',
    deviceName: 'Android',
    platform: 'android',
    updatedAt: 100,
    watchHistory: [],
    playbackProgress: {},
    favorites: [],
    deletedFavorites: {},
    deletedHistory: {},
    wishlist: [{ mediaId: 'w_local', title: 'Local Movie', poster: '', type: 'film', addedAt: 100 }],
  };
  const remote = {
    schemaVersion: 1,
    deviceId: 'dev_pc',
    deviceName: 'PC',
    platform: 'windows',
    updatedAt: 200,
    watchHistory: [],
    playbackProgress: {},
    favorites: [],
    deletedFavorites: {},
    deletedHistory: {},
    wishlist: [{ mediaId: 'w_remote', title: 'Remote Movie', poster: '', type: 'film', addedAt: 200 }],
  };
  const res = mergeSyncPayloads(local, remote);
  assert.equal(res.localChanged, true);
  assert.equal(res.remoteChanged, true);
  assert.equal(res.merged.wishlist.length, 2);
  assert.deepEqual(
    res.merged.wishlist.map((w) => w.mediaId).sort(),
    ['w_local', 'w_remote']
  );
});

test('Android mobileApi automatically restores from local backup on fresh install, pulls Google Drive reserve, and saves sanitized public backup', async () => {
  const origLocalStorage = global.localStorage;
  const origWindow = global.window;
  const origFetch = global.fetch;

  const memStorage = new Map();
  global.localStorage = {
    getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
    setItem: (k, v) => memStorage.set(k, String(v)),
    removeItem: (k) => memStorage.delete(k),
    clear: () => memStorage.clear(),
  };

  let writtenPrivate = null;
  let writtenPublic = null;
  let gdriveDownloadCalls = 0;

  const preExistingBackup = {
    schemaVersion: 1,
    exportedAt: Date.now() - 5000,
    platform: 'android',
    activeProfileId: 'default',
    profiles: [
      { id: 'default', name: 'Основной', localOnly: false, createdAt: 1, updatedAt: 1 },
      { id: 'prof_kids', name: 'Детский', localOnly: true, createdAt: 2, updatedAt: 2 },
    ],
    stores: {
      default: {
        watchHistory: [{ id: 'h1', mediaId: 'h1', title: 'Interstellar', poster: '', type: 'film', currentTime: 600, duration: 9000, lastWatchedAt: 1000 }],
        playbackProgress: { 'h1:0:0': { currentTime: 600, duration: 9000, updatedAt: 1000 } },
        favorites: [{ mediaId: 'f1', title: 'Inception', poster: '', type: 'film', addedAt: 1000 }],
        collections: [{ id: 'c1', name: 'Sci-Fi', createdAt: 1000, updatedAt: 1000 }],
        collectionItems: [],
        searchHistory: [],
        settings: {
          language: 'uk',
          wishlist: [{ mediaId: 'w1', title: 'Dune 3', poster: '', type: 'film', addedAt: 1000 }],
          interests: { onboardingCompleted: true, favoriteGenres: ['sci-fi'], favoriteTypes: ['film'], genreScores: {}, typeScores: {}, updatedAt: 1000 },
          sync: {
            enabled: true,
            mode: 'gdrive',
            deviceId: 'dev_old',
            deviceName: 'Pixel',
            googleDrive: {
              enabled: true,
              connected: true,
              accountEmail: 'viewer@gmail.com',
              accessToken: 'ya29.valid_token',
              refreshToken: '1//valid_refresh',
              clientId: 'cid',
              folderId: 'fld_1',
              fileId: 'file_1',
              expiresAt: Date.now() + 3600_000,
            },
          },
        },
        deletedFavorites: {},
        deletedHistory: {},
        deletedCollections: {},
        deletedCollectionItems: {},
        linkedDevices: {},
      },
      prof_kids: {
        watchHistory: [],
        playbackProgress: {},
        favorites: [{ mediaId: 'k1', title: 'Toy Story', poster: '', type: 'cartoon', addedAt: 500 }],
        collections: [],
        collectionItems: [],
        searchHistory: [],
        settings: { language: 'ru' },
        deletedFavorites: {},
        deletedHistory: {},
        deletedCollections: {},
        deletedCollectionItems: {},
        linkedDevices: {},
      },
    },
  };

  global.fetch = async (url) => {
    const s = String(url);
    if (s.includes('/drive/v3/files/fld_1?fields=')) {
      return { ok: true, status: 200, json: async () => ({ id: 'fld_1', trashed: false, mimeType: 'application/vnd.google-apps.folder' }) };
    }
    if (s.includes('/drive/v3/files/file_1?alt=media')) {
      gdriveDownloadCalls++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          schemaVersion: 1,
          deviceId: 'dev_pc',
          deviceName: 'Windows PC',
          platform: 'windows',
          updatedAt: Date.now(),
          watchHistory: [],
          playbackProgress: {},
          favorites: [{ mediaId: 'f_cloud', title: 'Cloud Favorite', poster: '', type: 'film', addedAt: Date.now() }],
          deletedFavorites: {},
          deletedHistory: {},
        }),
      };
    }
    if (s.includes('/upload/drive/v3/files/file_1')) {
      return { ok: true, status: 200, json: async () => ({ id: 'file_1' }) };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  };

  global.window = {
    innerWidth: 400,
    innerHeight: 800,
    addEventListener: () => {},
    Capacitor: {
      Plugins: {
        LocalBackup: {
          readBackup: async () => ({
            ok: true,
            privateJson: JSON.stringify(preExistingBackup),
            publicPath: 'Documents/HDREZKA/hdrezka-backup.json',
          }),
          writeBackup: async ({ privateJson, publicJson }) => {
            writtenPrivate = privateJson;
            writtenPublic = publicJson;
            return { ok: true, privateSaved: true, publicSaved: true, publicPath: 'Documents/HDREZKA/hdrezka-backup.json', updatedAt: Date.now() };
          },
          getBackupInfo: async () => ({
            supported: true,
            publicPath: 'Documents/HDREZKA/hdrezka-backup.json',
            privateExists: true,
            publicExists: true,
          }),
          pickBackupFile: async () => ({ ok: false, cancelled: true }),
        },
      },
    },
  };

  try {
    const api = createMobileApi();
    const settings = await api.getSettings();
    assert.equal(settings.language, 'uk');
    assert.equal(settings.wishlist.length, 1);

    const history = await api.getWatchHistory();
    assert.equal(history.length, 1);
    assert.equal(history[0].title, 'Interstellar');

    const profiles = await api.getProfiles();
    assert.equal(profiles.profiles.length, 2);

    const info = await api.getLocalBackupInfo();
    assert.equal(info.restoredFrom, 'private');
    assert.equal(info.supported, true);

    // Wait briefly for the automatic Google Drive pull triggered after restore
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(gdriveDownloadCalls >= 1, 'Expected automatic Google Drive sync after restore');
    const favs = await api.getFavorites();
    assert.ok(favs.some((f) => f.mediaId === 'f_cloud'), 'Expected cloud favorite to be pulled from Google Drive');

    // Explicit backupLocalNow writes full private backup and sanitized public backup
    const saveRes = await api.backupLocalNow();
    assert.equal(saveRes.ok, true);
    assert.ok(writtenPrivate);
    assert.ok(writtenPublic);
    const parsedPrivate = JSON.parse(writtenPrivate);
    const parsedPublic = JSON.parse(writtenPublic);
    assert.equal(parsedPrivate.stores.default.settings.sync.googleDrive.refreshToken, '1//valid_refresh');
    assert.equal(parsedPublic.stores.default.settings.sync.googleDrive.refreshToken, '');
    assert.equal(parsedPublic.stores.default.settings.sync.googleDrive.accessToken, '');

    // Cancelled file picker returns cancelled=true cleanly
    const pickRes = await api.restoreLocalBackupFromFile();
    assert.equal(pickRes.ok, false);
    assert.equal(pickRes.cancelled, true);
  } finally {
    global.localStorage = origLocalStorage;
    global.window = origWindow;
    global.fetch = origFetch;
  }
});

test('Android native backup plugin, Auto Backup XML rules, UI, and Privacy Policy (site + app + PRIVACY.md) are wired', () => {
  const pluginSrc = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/LocalBackupPlugin.java'),
    'utf8'
  );
  const mainActivitySrc = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/MainActivity.java'),
    'utf8'
  );
  const manifestSrc = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  );
  const backupRules = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/res/xml/backup_rules.xml'),
    'utf8'
  );
  const extractionRules = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/res/xml/data_extraction_rules.xml'),
    'utf8'
  );
  const privacyMd = fs.readFileSync(path.join(rootDir, 'PRIVACY.md'), 'utf8');
  const privacyHtml = fs.readFileSync(path.join(rootDir, 'docs/privacy.html'), 'utf8');
  const docsI18n = fs.readFileSync(path.join(rootDir, 'docs/i18n.js'), 'utf8');
  const privacyModal = fs.readFileSync(
    path.join(rootDir, 'src/renderer/components/PrivacyPolicyModal.tsx'),
    'utf8'
  );
  const syncCard = fs.readFileSync(
    path.join(rootDir, 'src/renderer/components/SyncSettingsCard.tsx'),
    'utf8'
  );

  // Android native plugin & Auto Backup wiring
  assert.match(pluginSrc, /@CapacitorPlugin\(name = "LocalBackup"\)/);
  assert.match(pluginSrc, /hdrezka-backup\.json/);
  assert.match(pluginSrc, /ACTION_OPEN_DOCUMENT/);
  assert.match(pluginSrc, /KEY_MEDIASTORE_URI/);
  assert.match(pluginSrc, /hdrezka-backup \(%\)\.json/);
  assert.match(pluginSrc, /FLAG_GRANT_PERSISTABLE_URI_PERMISSION/);
  assert.match(mainActivitySrc, /registerPlugin\(LocalBackupPlugin\.class\)/);
  assert.match(manifestSrc, /android:fullBackupContent="@xml\/backup_rules"/);
  assert.match(manifestSrc, /android:dataExtractionRules="@xml\/data_extraction_rules"/);
  assert.match(backupRules, /hdrezka-backup\.json/);
  assert.match(extractionRules, /hdrezka-backup\.json/);

  // UI wiring
  assert.match(syncCard, /backupLocalNow/);
  assert.match(syncCard, /restoreLocalBackupFromFile/);

  // Privacy Policy updated in all 4 places (PRIVACY.md, website HTML, website i18n, in-app modal)
  assert.match(privacyMd, /Documents\/HDREZKA\/hdrezka-backup\.json/);
  assert.match(privacyMd, /Android Auto Backup/);
  assert.match(privacyHtml, /privacyStorageAndroidBackup/);
  assert.match(privacyHtml, /privacyDeleteStep3/);
  assert.match(docsI18n, /privacyStorageAndroidBackup/);
  assert.match(docsI18n, /privacyDeleteStep3/);
  assert.match(privacyModal, /t\.privacy\.storageAndroidBackup/);
  assert.match(privacyModal, /t\.privacy\.deleteStep3/);
});

test('disconnectGoogleDrive scrubs tokens from local backup even with empty library, and restoreLocalBackupFromFile preserves live Drive session', async () => {
  const origLocalStorage = global.localStorage;
  const origWindow = global.window;
  const origFetch = global.fetch;

  const memStorage = new Map();
  global.localStorage = {
    getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
    setItem: (k, v) => memStorage.set(k, String(v)),
    removeItem: (k) => memStorage.delete(k),
    clear: () => memStorage.clear(),
  };

  let lastWrittenPrivate = null;
  const sanitizedPublicFile = {
    schemaVersion: 1,
    exportedAt: Date.now() - 1000,
    platform: 'android',
    activeProfileId: 'default',
    profiles: [{ id: 'default', name: 'Основной', localOnly: false, createdAt: 1, updatedAt: 1 }],
    hadGoogleDriveConnected: true,
    googleDriveEmail: 'viewer@gmail.com',
    stores: {
      default: {
        watchHistory: [],
        playbackProgress: { 'm99:1:2': { currentTime: 333, duration: 1000, updatedAt: 500 } },
        favorites: [{ mediaId: 'm99', title: 'Restored From File', poster: '', type: 'series', addedAt: 500 }],
        collections: [],
        collectionItems: [],
        searchHistory: [],
        settings: {
          language: 'en',
          sync: {
            enabled: true,
            mode: 'gdrive',
            googleDrive: {
              enabled: true,
              connected: false,
              accountEmail: 'viewer@gmail.com',
              accessToken: '',
              refreshToken: '',
              clientSecret: '',
            },
          },
        },
        deletedFavorites: {},
        deletedHistory: {},
        deletedCollections: {},
        deletedCollectionItems: {},
        linkedDevices: {},
      },
    },
  };

  const initialPrivateWithOnlyDrive = {
    schemaVersion: 1,
    exportedAt: Date.now() - 2000,
    platform: 'android',
    activeProfileId: 'default',
    profiles: [{ id: 'default', name: 'Основной', localOnly: false, createdAt: 1, updatedAt: 1 }],
    stores: {
      default: {
        watchHistory: [],
        playbackProgress: {},
        favorites: [],
        collections: [],
        collectionItems: [],
        searchHistory: [],
        settings: {
          language: 'ru',
          sync: {
            enabled: true,
            mode: 'gdrive',
            googleDrive: {
              enabled: true,
              connected: true,
              accountEmail: 'viewer@gmail.com',
              accessToken: 'ya29.live_access',
              refreshToken: '1//live_refresh',
              expiresAt: Date.now() + 3600_000,
            },
          },
        },
        deletedFavorites: {},
        deletedHistory: {},
        deletedCollections: {},
        deletedCollectionItems: {},
        linkedDevices: {},
      },
    },
  };

  global.fetch = async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' });
  global.window = {
    innerWidth: 400,
    innerHeight: 800,
    addEventListener: () => {},
    Capacitor: {
      Plugins: {
        LocalBackup: {
          readBackup: async () => ({
            ok: true,
            privateJson: JSON.stringify(initialPrivateWithOnlyDrive),
            publicPath: 'Documents/HDREZKA/hdrezka-backup.json',
          }),
          writeBackup: async ({ privateJson }) => {
            lastWrittenPrivate = privateJson;
            return { ok: true, privateSaved: true, publicSaved: true, publicPath: 'Documents/HDREZKA/hdrezka-backup.json', updatedAt: Date.now() };
          },
          getBackupInfo: async () => ({ supported: true, publicPath: 'Documents/HDREZKA/hdrezka-backup.json' }),
          pickBackupFile: async () => ({ ok: true, content: JSON.stringify(sanitizedPublicFile) }),
        },
      },
    },
  };

  try {
    const api = createMobileApi();
    // 1. getSyncStatus awaits initialRestorePromise and sees restored Drive session
    const statusBefore = await api.getSyncStatus();
    assert.equal(statusBefore.googleDrive.connected, true);
    assert.equal(statusBefore.googleDrive.accountEmail, 'viewer@gmail.com');

    // 2. Restoring a sanitized public file MUST preserve live Google Drive tokens while restoring favorites/progress
    const restoreRes = await api.restoreLocalBackupFromFile();
    assert.equal(restoreRes.ok, true);
    assert.equal(restoreRes.settings.sync.googleDrive.connected, true);
    assert.equal(restoreRes.settings.sync.googleDrive.refreshToken, '1//live_refresh');
    const prog = await api.getProgress('m99', 1, 2);
    assert.equal(prog.currentTime, 333);

    // 3. Clearing library and disconnecting Google Drive MUST scrub tokens from private backup file
    await api.removeFavorite('m99');
    lastWrittenPrivate = null;
    await api.disconnectGoogleDrive();
    assert.ok(lastWrittenPrivate, 'Expected disconnectGoogleDrive to immediately rewrite local backup');
    const scrubbed = JSON.parse(lastWrittenPrivate);
    assert.equal(scrubbed.stores.default.settings.sync.googleDrive.connected, false);
    assert.equal(scrubbed.stores.default.settings.sync.googleDrive.accessToken, '');
    assert.equal(scrubbed.stores.default.settings.sync.googleDrive.refreshToken, '');
  } finally {
    global.localStorage = origLocalStorage;
    global.window = origWindow;
    global.fetch = origFetch;
  }
});
