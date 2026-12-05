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
          getVersion: () => '0.14.0',
          whenReady: () => new Promise(() => {}),
          commandLine: { appendSwitch: () => {} },
          isPackaged: false,
        },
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
  const fn = new Function('require', 'module', 'exports', res.outputFiles[0].text);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

const { findSavedTranslatorId, selectPreferredTranslatorId } = loadTs('src/shared/utils/index.ts');
const { AppDatabase } = loadTs('src/main/database/index.ts');
const { mergeSyncPayloads } = loadTs('src/shared/sync.ts');

test('v0.12.0 findSavedTranslatorId & selectPreferredTranslatorId restore remembered dub across mirrors and protect against ID collisions', () => {
  const translators = [
    { id: 0, name: 'Оригинал', premium: false },
    { id: 56, name: 'Дубляж', premium: false },
    { id: 238, name: 'HDRezka Studio', premium: false },
    { id: 18, name: 'Український дубляж', premium: false, lang: 'uk' },
    { id: 111, name: 'LostFilm', premium: false },
  ];

  // 1. Exact ID + name match including translatorId = 0
  assert.equal(findSavedTranslatorId(translators, 0, 'Оригинал'), 0);
  assert.equal(
    selectPreferredTranslatorId(translators, 'ru', {
      currentTranslatorId: 56,
      savedTranslatorId: 0,
      savedTranslatorName: 'Оригинал',
    }),
    0
  );

  // 2. Remembered non-UI-language dub overrides UI language default
  assert.equal(
    selectPreferredTranslatorId(translators, 'ru', {
      currentTranslatorId: 56,
      savedTranslatorId: 18,
      savedTranslatorName: 'Український дубляж',
    }),
    18
  );

  // 3. Cross-mirror name match when ID changed (e.g. LostFilm 111 -> Collaps 3002)
  const crossMirrorTranslators = [
    { id: 1, name: 'Дубляж', premium: false },
    { id: 3002, name: 'LostFilm (Collaps)', premium: false },
  ];
  assert.equal(findSavedTranslatorId(crossMirrorTranslators, 111, 'LostFilm'), 3002);
  assert.equal(
    selectPreferredTranslatorId(crossMirrorTranslators, 'ru', {
      currentTranslatorId: 1,
      savedTranslatorId: 111,
      savedTranslatorName: 'LostFilm',
    }),
    3002
  );

  // 4. Cross-mirror synthetic ID collision guard: id 1 is 'Дубляж', but saved id 1 was 'LostFilm'
  const collidedTranslators = [
    { id: 1, name: 'Дубляж', premium: false },
    { id: 4, name: 'LostFilm', premium: false },
  ];
  assert.equal(findSavedTranslatorId(collidedTranslators, 1, 'LostFilm'), 4);

  // When 'LostFilm' is absent on the mirror and id 1 belongs to another dub, do not pick wrong dub; fall back to UI language
  const noLostFilm = [
    { id: 1, name: 'Дубляж', premium: false, lang: 'ru' },
    { id: 2, name: 'Український дубляж', premium: false, lang: 'uk' },
  ];
  assert.equal(findSavedTranslatorId(noLostFilm, 1, 'LostFilm'), null);
  assert.equal(
    selectPreferredTranslatorId(noLostFilm, 'uk', {
      currentTranslatorId: 1,
      savedTranslatorId: 1,
      savedTranslatorName: 'LostFilm',
    }),
    2
  );
});

test('v0.12.0 AppDatabase & SyncPayload persist, preserve, and merge translatorId (including 0) and translatorName', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdrezka-v0120-db-'));
  try {
    const db = AppDatabase.createIsolatedForTesting(tmpDir);

    // Save with translatorId = 0
    db.saveWatchHistory({
      id: '123_1_1',
      mediaId: '123',
      title: 'Тестовый сериал',
      poster: '',
      type: 'series',
      season: 1,
      episode: 1,
      translatorId: 0,
      translatorName: 'Оригинал',
      currentTime: 120,
      duration: 2400,
      percent: 5,
      lastWatchedAt: 1000,
    });

    let hist = db.getWatchHistory();
    assert.equal(hist.length, 1);
    assert.equal(hist[0].translatorId, 0);
    assert.equal(hist[0].translatorName, 'Оригинал');

    // Partial update omitting translatorId/translatorName preserves previous voiceover
    db.saveWatchHistory({
      id: '123_1_1',
      mediaId: '123',
      title: 'Тестовый сериал',
      poster: '',
      type: 'series',
      season: 1,
      episode: 1,
      currentTime: 300,
      duration: 2400,
      percent: 13,
      lastWatchedAt: 2000,
    });

    hist = db.getWatchHistory();
    assert.equal(hist[0].translatorId, 0);
    assert.equal(hist[0].translatorName, 'Оригинал');

    // Update with new translatorId replaces it
    db.saveWatchHistory({
      id: '123_1_1',
      mediaId: '123',
      title: 'Тестовый сериал',
      poster: '',
      type: 'series',
      season: 1,
      episode: 1,
      translatorId: 238,
      translatorName: 'HDRezka Studio',
      currentTime: 400,
      duration: 2400,
      percent: 17,
      lastWatchedAt: 3000,
    });

    hist = db.getWatchHistory();
    assert.equal(hist[0].translatorId, 238);
    assert.equal(hist[0].translatorName, 'HDRezka Studio');

    // Sync export / merge / apply preserve voiceover metadata
    const localPayload = db.exportSyncPayload();
    assert.equal(localPayload.watchHistory[0].translatorId, 238);
    assert.equal(localPayload.watchHistory[0].translatorName, 'HDRezka Studio');

    const remotePayload = {
      ...localPayload,
      deviceId: 'android_dev_1',
      platform: 'android',
      updatedAt: 5000,
      watchHistory: [
        {
          ...localPayload.watchHistory[0],
          translatorId: 111,
          translatorName: 'LostFilm',
          lastWatchedAt: 5000,
        },
      ],
    };

    const merged = mergeSyncPayloads(localPayload, remotePayload);
    assert.equal(merged.merged.watchHistory[0].translatorId, 111);
    assert.equal(merged.merged.watchHistory[0].translatorName, 'LostFilm');

    db.applySyncPayload(merged.merged);
    const afterSync = db.getWatchHistory();
    assert.equal(afterSync[0].translatorId, 111);
    assert.equal(afterSync[0].translatorName, 'LostFilm');

    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v0.12.0 VideoPlayer, DetailsPage, HistoryPage, usePlayerStore, mobileApi, and DB schema wire voiceover memory', () => {
  const videoPlayerSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const detailsSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const historySrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/HistoryPage.tsx'), 'utf8');
  const playerStoreSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/stores/usePlayerStore.ts'), 'utf8');
  const mobileApiSrc = fs.readFileSync(path.join(rootDir, 'src/mobile/mobileApi.ts'), 'utf8');
  const schemaSrc = fs.readFileSync(path.join(rootDir, 'src/main/database/schema.ts'), 'utf8');

  assert.match(schemaSrc, /translator_id\s+INTEGER/);
  assert.match(schemaSrc, /translator_name\s+TEXT/);

  assert.match(videoPlayerSrc, /translatorId:\s*effectiveTrId/);
  assert.match(videoPlayerSrc, /translatorName:\s*effectiveTr\?\.name/);
  assert.match(videoPlayerSrc, /persistProgress\(targetTranslatorId\)/);

  assert.match(detailsSrc, /findSavedTranslatorId/);
  assert.match(detailsSrc, /savedTranslatorId:/);
  assert.match(detailsSrc, /savedTranslatorName:/);

  assert.match(historySrc, /savedTranslatorId:\s*item\.translatorId/);
  assert.match(historySrc, /savedTranslatorName:\s*item\.translatorName/);

  assert.match(playerStoreSrc, /savedTranslatorId:\s*matchedHistory\?\.translatorId/);
  assert.match(playerStoreSrc, /savedTranslatorName:\s*matchedHistory\?\.translatorName/);

  assert.match(mobileApiSrc, /translatorId:\s*hasTrId/);
});
