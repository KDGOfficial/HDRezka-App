const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');

const rootDir = path.resolve(__dirname, '..');

function loadTs(relPath, external = ['electron', '@capacitor/core', '@capacitor/app', '@capacitor/browser', '@capacitor/status-bar']) {
  const fullPath = path.join(rootDir, relPath);
  const res = esbuild.buildSync({
    entryPoints: [fullPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external,
  });
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (id === 'electron') {
      return {
        app: {
          name: 'hdrezka-desktop',
          getPath: () => require('node:os').tmpdir(),
          getName: () => 'HDREZKA',
          getVersion: () => '0.32.0',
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
  const fn = new Function('require', 'module', 'exports', '__dirname', '__filename', res.outputFiles[0].text);
  fn(customRequire, mod, mod.exports, path.dirname(fullPath), fullPath);
  return mod.exports;
}

const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
const { APP_VERSION } = loadTs('src/shared/constants/index.ts');

test('v0.32.0 getLordfilmStream preserves Shiza Russian Дубляж over unmatched balancer-api tracks across all seasons', async () => {
  assert.equal(APP_VERSION, '0.32.0');

  const provider = new RezkaProvider('http://hdstudio.org', ['http://hdstudio.org']);
  const calls = { balancerStrict: [], shiza: [] };

  provider.fetchLordfilmEnrichment = async () => ({
    pageUrl: 'https://lordfilm.org/2170-serial-vo-vse-tjazhkie-2008.html',
    balancerSrc: 'https://global.temptcdn.com/balancer-api/iframe?movie_id=111139&token=abc',
    shizaEmbedUrl: 'https://bd.shizahd.pro/iframe/10c2c8b4a7b7bd1e?key=53d46822927ac5016c1d8394',
    translators: [
      { id: 1, name: 'LostFilm', premium: false },
      { id: 4, name: 'Дубляж', premium: false },
      { id: 5, name: 'Оригинал', premium: false },
    ],
  });

  // balancer-api only has Оригинал / Default / LostFilm (no Дубляж)
  provider.extractBalancerStream = async (_src, _ep, season, trName, strict) => {
    calls.balancerStrict.push({ season, trName, strict });
    if (strict) return null;
    return {
      streams: [{ quality: '1080p', hls: `https://vn50003.mvapspdmpg.com/s${season}/lostfilm.m3u8`, mp4: '' }],
      subtitles: [],
      isAlternative: true,
      sourceName: 'Lordfilm CDN',
    };
  };

  provider.getShizaStream = async (_embed, _page, params) => {
    calls.shiza.push({ season: params.season, trName: params.translatorName, strict: params.strictTranslatorMatch });
    if (params.translatorName === 'Дубляж') {
      return {
        streams: [{ quality: '1080p', hls: '', mp4: `https://bd.shizahd.pro/api/play/s${params.season}-dub.mp4` }],
        subtitles: [],
        isAlternative: true,
        sourceName: 'Lordfilm CDN',
      };
    }
    return null;
  };

  // Even when strictTranslatorMatch is omitted/false, Shiza's Дубляж must NOT be overwritten by balancer-api
  for (const season of [1, 2, 3, 4, 5]) {
    const stream = await provider.getLordfilmStream(
      { title: 'Во все тяжкие', origTitle: 'Breaking Bad', year: 2008, type: 'series' },
      { season, episode: 1, translatorId: 5004, translatorName: 'Дубляж', strictTranslatorMatch: false }
    );
    assert.ok(stream, `Season ${season} should return a stream`);
    assert.equal(stream.streams[0].mp4, `https://bd.shizahd.pro/api/play/s${season}-dub.mp4`);
  }

  assert.ok(calls.balancerStrict.every((c) => c.strict === true), 'balancer-api must be queried strictly when Shiza is present');

  // If neither Shiza nor strict balancer-api matches, loose balancer-api fallback still works when strictTranslatorMatch is false
  const fallbackStream = await provider.getLordfilmStream(
    { title: 'Во все тяжкие', origTitle: 'Breaking Bad', year: 2008, type: 'series' },
    { season: 2, episode: 1, translatorId: 5099, translatorName: 'Неизвестная студия', strictTranslatorMatch: false }
  );
  assert.equal(fallbackStream.streams[0].hls, 'https://vn50003.mvapspdmpg.com/s2/lostfilm.m3u8');
});

test('v0.32.0 getStream & findAlternativeStream treat "Дубляж" as a specific translator (strict pass first, loose fallback second)', async () => {
  const provider = new RezkaProvider('http://hdstudio.org', ['http://hdstudio.org']);
  const strictPasses = [];

  provider.resolveHdStudioUrl = async () => null;
  provider.resolveKinopoiskId = async () => null;
  provider.resolveKinobaseUrl = async () => null;
  provider.resolveKinogoUrl = async () => null;

  provider.getLordfilmStream = async (_meta, params) => {
    strictPasses.push(Boolean(params.strictTranslatorMatch));
    if (params.strictTranslatorMatch) {
      return {
        streams: [{ quality: '1080p', hls: '', mp4: 'https://bd.shizahd.pro/api/play/dub.mp4' }],
        subtitles: [],
        isAlternative: true,
        sourceName: 'Lordfilm CDN',
      };
    }
    return {
      streams: [{ quality: '1080p', hls: 'https://mvapspdmpg.com/default.m3u8', mp4: '' }],
      subtitles: [],
      isAlternative: true,
      sourceName: 'Lordfilm CDN',
    };
  };

  const stream = await provider.getStream({
    mediaId: 'hdstudio-15-1-0-45',
    translatorId: 5004,
    season: 2,
    episode: 1,
    title: 'Во все тяжкие',
    origTitle: 'Breaking Bad',
    year: 2008,
    translatorName: 'Дубляж',
  });

  assert.equal(stream.streams[0].mp4, 'https://bd.shizahd.pro/api/play/dub.mp4');
  assert.deepEqual(strictPasses, [true], 'getStream must run strict pass first for "Дубляж"');

  // Verify findAlternativeStream also runs strict pass first for "Дубляж" and falls back to loose if strict returns null
  const altPasses = [];
  provider.getLordfilmStream = async (_meta, params) => {
    altPasses.push(Boolean(params.strictTranslatorMatch));
    if (params.strictTranslatorMatch) return null;
    return {
      streams: [{ quality: '1080p', hls: 'https://mvapspdmpg.com/fallback.m3u8', mp4: '' }],
      subtitles: [],
      isAlternative: true,
      sourceName: 'Lordfilm CDN',
    };
  };

  const altStream = await provider.findAlternativeStream({
    mediaId: 'hdstudio-15-1-0-45',
    title: 'Во все тяжкие',
    origTitle: 'Breaking Bad',
    year: 2008,
    season: 2,
    episode: 1,
    translatorId: 5004,
    translatorName: 'Дубляж',
  });

  assert.equal(altStream.streams[0].hls, 'https://mvapspdmpg.com/fallback.m3u8');
  assert.deepEqual(altPasses, [true, false], 'findAlternativeStream must try strict=true first, then fallback strict=false');
});
