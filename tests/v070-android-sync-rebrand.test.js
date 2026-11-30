const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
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
    external: ['electron', '@capacitor/app', '@capacitor/browser', '@capacitor/status-bar'],
  });
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (id === 'electron') {
      const mockApp = new Proxy(
        {
          name: 'HDREZKA',
          getPath: () => rootDir,
          getName: () => 'HDREZKA',
          getVersion: () => '0.7.0',
          whenReady: () => new Promise(() => {}),
          commandLine: { appendSwitch: () => {} },
          isPackaged: false,
        },
        {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => {};
          },
        }
      );
      return {
        app: mockApp,
        ipcMain: { handle: () => {}, on: () => {} },
        BrowserWindow: class {},
        shell: { openExternal: async () => true },
        session: { defaultSession: {} },
        screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
        net: { fetch: global.fetch },
        webContents: { getAllWebContents: () => [] },
        webFrameMain: {},
      };
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__dirname', '__filename', res.outputFiles[0].text);
  fn(customRequire, mod, mod.exports, path.dirname(fullPath), fullPath);
  return mod.exports;
}

test('v0.7.0 mergeSyncPayloads merges watchHistory, playbackProgress, and favorites with tombstones', () => {
  const { mergeSyncPayloads, createDefaultSyncConfig } = loadTs('src/shared/sync.ts');
  assert.equal(createDefaultSyncConfig('android').mode, 'lan');

  const local = {
    schemaVersion: 1,
    deviceId: 'pc_1',
    deviceName: 'Windows PC',
    platform: 'windows',
    updatedAt: 2000,
    watchHistory: [
      { id: 'm1_1_2', mediaId: 'm1', title: 'Show A', poster: '', type: 'series', season: 1, episode: 2, currentTime: 120, duration: 2400, percent: 5, lastWatchedAt: 1000 },
      { id: 'm2_0_0', mediaId: 'm2', title: 'Movie B', poster: '', type: 'films', currentTime: 500, duration: 5000, percent: 10, lastWatchedAt: 2000 },
    ],
    playbackProgress: {
      'm1:1:2': { currentTime: 120, duration: 2400, updatedAt: 1000 },
      'm2:0:0': { currentTime: 500, duration: 5000, updatedAt: 2000 },
    },
    favorites: [
      { mediaId: 'fav1', title: 'Fav 1', poster: '', type: 'films', addedAt: 1000 },
      { mediaId: 'fav2', title: 'Fav 2', poster: '', type: 'films', addedAt: 1500 },
    ],
    deletedFavorites: {},
    deletedHistory: {},
  };

  const remote = {
    schemaVersion: 1,
    deviceId: 'and_1',
    deviceName: 'Android',
    platform: 'android',
    updatedAt: 3000,
    watchHistory: [
      // Newer progress on Android for m1_1_2
      { id: 'm1_1_2', mediaId: 'm1', title: 'Show A', poster: '', type: 'series', season: 1, episode: 2, currentTime: 980, duration: 2400, percent: 41, lastWatchedAt: 3000 },
      // Brand new item watched on Android
      { id: 'm3_0_0', mediaId: 'm3', title: 'Movie C', poster: '', type: 'films', currentTime: 300, duration: 4000, percent: 8, lastWatchedAt: 2500 },
    ],
    playbackProgress: {
      'm1:1:2': { currentTime: 980, duration: 2400, updatedAt: 3000 },
      'm3:0:0': { currentTime: 300, duration: 4000, updatedAt: 2500 },
    },
    favorites: [
      { mediaId: 'fav3', title: 'Fav 3', poster: '', type: 'series', addedAt: 2200 },
    ],
    // fav1 was deleted on Android AFTER it was added on PC
    deletedFavorites: { fav1: 2000 },
    deletedHistory: {},
  };

  const { merged, localChanged, remoteChanged } = mergeSyncPayloads(local, remote);
  assert.equal(localChanged, true);
  assert.equal(remoteChanged, true);

  // m1_1_2 should take Android's newer timestamp (980s)
  const m1 = merged.watchHistory.find((h) => h.id === 'm1_1_2');
  assert.equal(m1.currentTime, 980);
  assert.equal(merged.playbackProgress['m1:1:2'].currentTime, 980);

  // m2_0_0 from PC and m3_0_0 from Android should both exist
  assert.ok(merged.watchHistory.find((h) => h.id === 'm2_0_0'));
  assert.ok(merged.watchHistory.find((h) => h.id === 'm3_0_0'));

  // fav1 must stay deleted (tombstone 2000 > addedAt 1000); fav2 & fav3 kept
  assert.equal(merged.favorites.find((f) => f.mediaId === 'fav1'), undefined);
  assert.ok(merged.favorites.find((f) => f.mediaId === 'fav2'));
  assert.ok(merged.favorites.find((f) => f.mediaId === 'fav3'));
});

test('v0.7.0 parseSyncCode and formatSyncCode handle all pairing formats and reject garbage', () => {
  const { parseSyncCode, formatSyncCode } = loadTs('src/shared/sync.ts');
  const code = formatSyncCode('192.168.1.42', 38472, '654321');
  assert.equal(code, 'hdrezka-sync://192.168.1.42:38472/654321');

  assert.deepEqual(parseSyncCode(code), { hostUrl: 'http://192.168.1.42:38472', pin: '654321' });
  assert.deepEqual(parseSyncCode('192.168.1.42:38472#123456'), { hostUrl: 'http://192.168.1.42:38472', pin: '123456' });
  assert.deepEqual(parseSyncCode('http://10.0.0.5:38472 998877'), { hostUrl: 'http://10.0.0.5:38472', pin: '998877' });
  assert.equal(parseSyncCode(''), null);
  assert.equal(parseSyncCode('not-a-valid-code'), null);
});

test('v0.7.0 syncWithRemote handles LAN 401 PIN rejection and GitHub Gist auto-create + merge', async () => {
  const { syncWithRemote } = loadTs('src/shared/sync.ts');

  const basePayload = {
    schemaVersion: 1,
    deviceId: 'and_1',
    deviceName: 'Android',
    platform: 'android',
    updatedAt: 1000,
    watchHistory: [],
    playbackProgress: {},
    favorites: [],
    deletedFavorites: {},
    deletedHistory: {},
  };

  // LAN 401 PIN error
  await assert.rejects(
    () =>
      syncWithRemote(
        { enabled: true, mode: 'lan', lanHostUrl: 'http://192.168.1.2:38472', lanPin: '000000' },
        basePayload,
        async () => ({ ok: false, status: 401, json: async () => ({}) })
      ),
    /Invalid Sync PIN/
  );

  // GitHub Gist auto-creation when gistId is empty
  let createdBody = null;
  const gistRes = await syncWithRemote(
    { enabled: true, mode: 'gist', gistToken: 'ghp_test', gistId: '' },
    basePayload,
    async (url, opts) => {
      assert.equal(url, 'https://api.github.com/gists');
      assert.equal(opts.method, 'POST');
      createdBody = JSON.parse(opts.body);
      return { ok: true, status: 201, json: async () => ({ id: 'gist_abc123' }) };
    }
  );
  assert.equal(gistRes.createdGistId, 'gist_abc123');
  assert.equal(createdBody.public, false);
});

test('v0.7.0 platform release filters isolate Windows v* tags from Android android-v* tags', () => {
  const { selectReleaseForChannel } = loadTs('src/main/ipc/index.ts');
  const { selectAndroidRelease, selectAndroidApkAsset } = loadTs('src/mobile/mobileApi.ts');

  const mixedReleases = [
    { tag_name: 'android-v0.7.0', draft: false, prerelease: false, assets: [{ name: 'HDREZKA-Android-0.7.0.apk' }] },
    { tag_name: 'v0.7.0', draft: false, prerelease: false, assets: [{ name: 'HDREZKA-Setup-0.7.0.exe' }] },
    { tag_name: 'android-v0.7.1-dev.1', draft: false, prerelease: true, assets: [{ name: 'HDREZKA-Android-0.7.1-dev.1.apk' }] },
  ];

  assert.equal(selectReleaseForChannel(mixedReleases, 'stable')?.tag_name, 'v0.7.0');
  assert.equal(selectReleaseForChannel(mixedReleases, 'dev')?.tag_name, 'v0.7.0');
  assert.equal(selectAndroidRelease(mixedReleases, 'stable')?.tag_name, 'android-v0.7.0');
  assert.equal(selectAndroidRelease(mixedReleases, 'dev')?.tag_name, 'android-v0.7.0');
  assert.equal(selectAndroidApkAsset(mixedReleases[0].assets)?.name, 'HDREZKA-Android-0.7.0.apk');
});

test('v0.7.0 decodeStreamUrl works in Android WebView without Node Buffer', () => {
  const { decodeStreamUrl } = loadTs('src/core/providers/rezka/decoder.ts');
  const origBuffer = global.Buffer;
  try {
    const encoded = origBuffer.from('[1080p]https://cdn.example.com/v.mp4', 'utf-8').toString('base64');
    global.Buffer = undefined;
    const decoded = decodeStreamUrl('#h' + encoded);
    assert.equal(decoded, '[1080p]https://cdn.example.com/v.mp4');
  } finally {
    global.Buffer = origBuffer;
  }
});

test('v0.10.0 Android project, separate CI workflow, rebranding, icons, and rules are wired', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'hdrezka-app');
  assert.equal(pkg.version, '0.10.0');
  assert.equal(pkg.build.productName, 'HDREZKA');
  assert.equal(pkg.build.publish.repo, 'HDRezka-App');

  const gradle = fs.readFileSync(path.join(rootDir, 'android/app/build.gradle'), 'utf8');
  assert.match(gradle, /versionName\s+"0\.10\.0"/);
  assert.match(gradle, /versionCode\s+1000/);
  assert.match(gradle, /applicationId\s+"com\.hdrezka\.app"/);

  const gradleWrapper = fs.readFileSync(path.join(rootDir, 'android/gradle/wrapper/gradle-wrapper.properties'), 'utf8');
  assert.match(gradleWrapper, /gradle-8\.\d+/);

  const manifest = fs.readFileSync(path.join(rootDir, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android:usesCleartextTraffic="true"/);

  const mainWorkflow = fs.readFileSync(path.join(rootDir, '.github/workflows/release.yml'), 'utf8');
  assert.match(mainWorkflow, /HDREZKA-Android-.*\.apk/);
  assert.doesNotMatch(mainWorkflow, /^\s*if:.*secrets\./m);

  const androidWorkflow = fs.readFileSync(path.join(rootDir, '.github/workflows/release-android.yml'), 'utf8');
  assert.match(androidWorkflow, /android-v\*/);
  assert.match(androidWorkflow, /HDREZKA-Android-/);
  // GitHub Actions forbids secrets.* inside step-level `if:` conditions
  assert.doesNotMatch(androidWorkflow, /^\s*if:.*secrets\./m);

  // .gitignore must NOT ignore android/app/
  const gitignore = fs.readFileSync(path.join(rootDir, '.gitignore'), 'utf8');
  assert.doesNotMatch(gitignore, /^app\/$/m);

  // Rebrand URLs must point to KDGOfficial/HDRezka-App
  const relNotesScript = fs.readFileSync(path.join(rootDir, 'scripts/generate-release-notes.js'), 'utf8');
  assert.match(relNotesScript, /KDGOfficial\/HDRezka-App\/releases\/latest/);
  const settingsPage = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/SettingsPage.tsx'), 'utf8');
  assert.doesNotMatch(settingsPage, /KDGOfficial\/HDRezka-Desktop/);

  // VideoPlayer must support Android (iframe fallback for embeds, playsInline, no undefined currentSeason)
  const playerSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  assert.match(playerSrc, /isElectronPlatform\(\)/);
  assert.match(playerSrc, /<iframe/);
  assert.match(playerSrc, /playsInline/);
  assert.doesNotMatch(playerSrc, /\bcurrentSeason\b/);

  // useMediaStore.openBrowser must delegate to openExternalUrl on Android
  const mediaStoreSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/stores/useMediaStore.ts'), 'utf8');
  assert.match(mediaStoreSrc, /isElectronPlatform\(\)/);

  const agentsRules = fs.readFileSync(path.join(rootDir, 'AGENTS.md'), 'utf8');
  const geminiRules = fs.readFileSync(path.join(rootDir, 'GEMINI.md'), 'utf8');
  assert.match(agentsRules, /android-v/);
  assert.match(geminiRules, /android-v/);

  // Verify all 5 Android mipmap icon densities + Windows ICO/PNG exist
  for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
    assert.ok(fs.existsSync(path.join(rootDir, `android/app/src/main/res/mipmap-${density}/ic_launcher.png`)));
  }
  assert.ok(fs.existsSync(path.join(rootDir, 'resources/icon.ico')));
  assert.ok(fs.existsSync(path.join(rootDir, 'resources/icon.png')));
  assert.ok(fs.existsSync(path.join(rootDir, 'src/renderer/assets/logo.png')));
});

test('v0.7.1 AppDatabase normalizes playbackProgress keys, preserves updatedAt, and records deletion tombstones', () => {
  const { AppDatabase } = loadTs('src/main/database/index.ts');
  const db = Object.create(AppDatabase.prototype);
  db.db = null;
  db.storage = {
    watchHistory: [{ id: 'h1', mediaId: 'm1', title: 'Test', poster: '', type: 'film', currentTime: 10, duration: 100, lastWatchedAt: 1000 }],
    playbackProgress: { m_legacy_1_2: { currentTime: 42, duration: 100 } },
    favorites: [{ mediaId: 'fav1', title: 'Fav', poster: '', type: 'film', addedAt: 1000 }],
    collections: [],
    collectionItems: [],
    searchHistory: [],
    settings: {},
    deletedFavorites: {},
    deletedHistory: {},
  };
  db.saveStorage = () => {};
  db.getSettings = () => ({ sync: { deviceId: 'pc1', deviceName: 'PC' } });

  // 1. Legacy underscore key is normalized to colon key on export and readable via getProgress
  assert.deepEqual(db.getProgress('m_legacy', 1, 2), { currentTime: 42, duration: 100 });
  const exported1 = db.exportSyncPayload();
  assert.equal(exported1.playbackProgress['m_legacy:1:2']?.currentTime, 42);

  // 2. saveProgress writes colon key with explicit updatedAt
  db.saveProgress('m2', 1, 3, 555, 1200, 9999);
  assert.equal(db.storage.playbackProgress['m2:1:3'].updatedAt, 9999);
  assert.deepEqual(db.getProgress('m2', 1, 3), { currentTime: 555, duration: 1200 });

  // 3. Deletions record tombstones so deleted items never resurrect on sync
  db.deleteWatchHistory('h1');
  db.removeFavorite('fav1');
  const exported2 = db.exportSyncPayload();
  assert.ok(exported2.deletedHistory['h1'] > 0);
  assert.ok(exported2.deletedFavorites['fav1'] > 0);
});
