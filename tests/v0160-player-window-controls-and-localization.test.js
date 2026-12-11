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
          getVersion: () => '0.16.2',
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

const utils = loadTs('src/shared/utils/index.ts');
const localization = loadTs('src/core/providers/rezka/localization.ts');
const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
const { APP_VERSION } = loadTs('src/shared/constants/index.ts');

test('v0.16.2 VideoPlayer and IPC wire desktop minimize, maximize/restore, and close controls', () => {
  assert.equal(APP_VERSION, '0.16.2');
  const vpSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const ipcSrc = fs.readFileSync(path.join(rootDir, 'src/main/ipc/index.ts'), 'utf8');

  assert.match(vpSrc, /handleWindowMinimize/);
  assert.match(vpSrc, /handleWindowMaximize/);
  assert.match(vpSrc, /handleWindowClose/);
  assert.match(vpSrc, /renderDesktopWindowControls/);
  assert.match(vpSrc, /t\.titleBar\.minimize/);
  assert.match(vpSrc, /t\.titleBar\.maximize/);
  assert.match(vpSrc, /t\.titleBar\.close/);
  assert.match(ipcSrc, /if \(win\.isFullScreen\(\)\) win\.setFullScreen\(false\)/);
});

test('v0.16.2 cleanMirrorDisplayTitle, resolveImmediateLocalizedTitle, resolveImmediateLocalizedText, and localizeDuration', () => {
  assert.equal(utils.cleanMirrorDisplayTitle('Роккі - це я (2026) HD Rezka'), 'Роккі - це я');
  assert.equal(utils.cleanMirrorDisplayTitle('Над бездной (2026) HD Rezka'), 'Над бездной');

  assert.equal(utils.resolveImmediateLocalizedTitle('Роккі - це я (2026) HD Rezka', 'I Play Rocky', 'uk'), 'Роккі - це я');
  assert.equal(utils.resolveImmediateLocalizedTitle('Роккі - це я (2026) HD Rezka', 'I Play Rocky', 'en'), 'I Play Rocky');
  assert.equal(utils.resolveImmediateLocalizedTitle('Роккі - це я', 'I Play Rocky', 'ru'), null);
  assert.equal(utils.resolveImmediateLocalizedTitle('Человек-паук', 'Spider-Man', 'uk'), null);

  assert.equal(utils.resolveImmediateLocalizedText('Сильвестра Сталлоне почти никто не знает.', 'ru'), 'Сильвестра Сталлоне почти никто не знает.');
  assert.equal(utils.resolveImmediateLocalizedText('Сильвестра Сталлоне почти никто не знает.', 'uk'), null);
  assert.equal(utils.resolveImmediateLocalizedText('Сильвестра Сталлоне почти никто не знает.', 'en'), null);
  assert.equal(utils.resolveImmediateLocalizedText('Сільвестра Сталлоне майже ніхто не знає.', 'uk'), 'Сільвестра Сталлоне майже ніхто не знає.');
  assert.equal(utils.resolveImmediateLocalizedText('Almost no one knows Sylvester Stallone.', 'en'), 'Almost no one knows Sylvester Stallone.');

  assert.equal(utils.localizeDuration('2 ч 8 мин', 'uk'), '2 год 8 хв');
  assert.equal(utils.localizeDuration('2 ч 8 мин', 'en'), '2 h 8 min');
  assert.equal(utils.localizeDuration('2 ч 8 мин', 'ru'), '2 ч 8 мин');
});

test('v0.16.2 translateTitlesBatch uses explicit sl=ru for Cyrillic->UK, translates long descriptions, and never caches failures', async () => {
  localization.clearLocalizationCaches();
  const seenUrls = [];
  let shouldFail = true;

  const mockFetch = async (url, init) => {
    seenUrls.push(String(url));
    if (shouldFail) {
      return { ok: false, json: async () => ({}) };
    }
    const q = new URLSearchParams(init?.body || '').get('q') || '';
    const out = q
      .split('\n')
      .map((line) => (line === 'Человек-паук' ? 'Людина-павук' : line))
      .join('\n');
    return {
      ok: true,
      json: async () => [[[out, q]]],
    };
  };

  // First call fails -> must NOT cache untranslated "Человек-паук"
  const failed = await localization.translateTitlesBatch(['Новачок', 'Человек-паук'], 'uk', mockFetch);
  assert.equal(failed['Человек-паук'], undefined);

  // Second call succeeds -> must use sl=ru and translate "Человек-паук" -> "Людина-павук"
  shouldFail = false;
  const ok = await localization.translateTitlesBatch(['Новачок', 'Человек-паук'], 'uk', mockFetch);
  assert.equal(ok['Человек-паук'], 'Людина-павук');
  assert.ok(seenUrls.some((u) => u.includes('sl=ru&tl=uk')));

  // Long multi-line description translation
  const longDesc = 'Первая строка описания фильма про боксера.\n' + 'А'.repeat(160);
  const descRes = await localization.translateTitlesBatch([longDesc], 'uk', mockFetch);
  assert.equal(descRes[longDesc], longDesc);
});

test('v0.16.2 getStream routes 1000+ Kinogo UK dubbing to findAlternativeStream instead of Collaps cachedCollapsEmbed', async () => {
  const provider = new RezkaProvider();
  provider.collapsEmbedUrlCache.set('99901', 'https://api.datavex.ws/embed/movie/95084');
  provider.mediaCache.set('99901', {
    id: '99901',
    title: 'Рокки - это я',
    origTitle: 'I Play Rocky',
    year: 2026,
    type: 'films',
    url: 'https://rezka.ai/films/99901-i-play-rocky.html',
    poster: '',
  });

  let collapsCalled = false;
  let altCalledWith = null;
  provider.getCollapsStream = async () => {
    collapsCalled = true;
    return {
      streams: [{ quality: '1080p', hls: 'https://cdn.example.com/ru.m3u8', mp4: '' }],
      subtitles: [],
      sourceName: 'HDStudio / Collaps',
      audioTrackIndex: 0,
    };
  };
  provider.findAlternativeStream = async (params) => {
    altCalledWith = params;
    return {
      streams: [{ quality: '1080p', hls: 'https://kinogo.example.com/uk.m3u8', mp4: '' }],
      subtitles: [],
      isAlternative: true,
      sourceName: 'Kinogo',
    };
  };

  const stream = await provider.getStream({
    mediaId: '99901',
    translatorId: 1002,
    translatorName: 'Укр. Проф. багатоголосий',
    title: 'Рокки - это я',
    origTitle: 'I Play Rocky',
    year: 2026,
  });

  assert.equal(collapsCalled, false, 'Kinogo offset 1002 must bypass cachedCollapsEmbed fast-path');
  assert.ok(altCalledWith, 'findAlternativeStream must be invoked for cross-mirror offset');
  assert.equal(altCalledWith.translatorId, 1002);
  assert.equal(stream.sourceName, 'Kinogo');
});
