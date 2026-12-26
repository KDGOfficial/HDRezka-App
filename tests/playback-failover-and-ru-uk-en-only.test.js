const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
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
          getPath: () => require('node:os').tmpdir(),
          getName: () => 'HDREZKA',
          getVersion: () => '0.34.0',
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
  const fn = new Function('require', 'module', 'exports', '__dirname', '__filename', 'process', res.outputFiles[0].text);
  fn(customRequire, mod, mod.exports, path.dirname(fullPath), fullPath, process);
  return mod.exports;
}

test('filterAllowedLanguageTranslators keeps only RU/UK/EN voiceovers and strips Kazakh/Uzbek/foreign dubs', () => {
  const { isAllowedVoiceoverLanguage, filterAllowedLanguageTranslators } = loadTs('src/shared/utils/index.ts');

  const mixed = [
    { id: 1, name: 'Movie Dubbing' },
    { id: 2, name: 'LostFilm' },
    { id: 3, name: 'HDrezka Studio (Проф.многоголосый)' },
    { id: 4, name: 'Дубляж. iTunes (UKR)' },
    { id: 5, name: 'Цікава Ідея' },
    { id: 6, name: 'Оригинал (ENG)' },
    { id: 7, name: 'English' },
    { id: 8, name: 'MOST KZ' },
    { id: 9, name: 'MOST UZ' },
    { id: 10, name: 'Казахстанский дубляж' },
    { id: 11, name: 'Қазақша озвучка' },
    { id: 12, name: 'Qazaq Dub' },
    { id: 13, name: 'Узбекский' },
    { id: 14, name: 'Турецкий (TR)' },
    { id: 15, name: 'Polish (PL)' },
    { id: 16, name: 'Dub (DE)' },
    { id: 17, name: 'Дубляж', lang: 'other' },
  ];

  const filtered = filterAllowedLanguageTranslators(mixed, { type: 'series', country: 'Великобритания' });
  assert.deepEqual(
    filtered.map((t) => t.id),
    [1, 2, 3, 4, 5, 6, 7]
  );

  assert.equal(isAllowedVoiceoverLanguage({ id: 8, name: 'MOST KZ' }), false);
  assert.equal(isAllowedVoiceoverLanguage({ id: 9, name: 'MOST UZ' }), false);
  assert.equal(isAllowedVoiceoverLanguage({ id: 1, name: 'RedHeadSound' }), true);
  assert.equal(isAllowedVoiceoverLanguage({ id: 2, name: 'Оригинал (UKR)' }), true);
  assert.equal(isAllowedVoiceoverLanguage({ id: 3, name: 'Original (ENG)' }), true);
  assert.deepEqual(filterAllowedLanguageTranslators([]), []);
  assert.deepEqual(filterAllowedLanguageTranslators(null), []);
  assert.deepEqual(filterAllowedLanguageTranslators(undefined), []);
});

test('parseHlsMasterAudioTracks keeps RU/UK/EN tracks and drops Kazakh/Uzbek/foreign HLS LANGUAGE and names', () => {
  const { parseHlsMasterAudioTracks } = loadTs('src/core/providers/rezka/provider.ts');

  const m3u8 = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",LANGUAGE="ru",NAME="01. LostFilm (RUS)",DEFAULT=YES,URI="/ru.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",LANGUAGE="uk",NAME="02. Дубляж",DEFAULT=NO,URI="/uk.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",LANGUAGE="en",NAME="03. Original",DEFAULT=NO,URI="/en.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",LANGUAGE="kk",NAME="04. Студия Алматы",DEFAULT=NO,URI="/kk.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",LANGUAGE="uz",NAME="05. Tashkent Dub",DEFAULT=NO,URI="/uz.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",NAME="06. MOST KZ",DEFAULT=NO,URI="/kz.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",NAME="07. MOST UZ",DEFAULT=NO,URI="/uz2.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",LANGUAGE="tr",NAME="08. Turkish",DEFAULT=NO,URI="/tr.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,AUDIO="a1"',
    '/v1080.m3u8',
  ].join('\n');

  const tracks = parseHlsMasterAudioTracks(m3u8);
  assert.deepEqual(
    tracks.map((t) => ({ index: t.index, name: t.name })),
    [
      { index: 0, name: 'LostFilm (RUS)' },
      { index: 1, name: 'Дубляж (UKR)' },
      { index: 2, name: 'Original (ENG)' },
    ]
  );
});

test('extractBalancerStream handles direct MP4 redirects without reading body as text and excludes KZ/UZ variants', async () => {
  const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const provider = new RezkaProvider('https://kinogo.film');

  let textCalledOnMp4 = false;
  let cancelCalledOnMp4 = false;
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/balancer-api/iframe')) {
      return new Response('', { status: 404 });
    }
    if (u.includes('/catalog-api/episodes')) {
      return new Response(
        JSON.stringify([
          {
            seasonNumber: 1,
            episodeNumber: 1,
            episodeVariants: [
              { title: 'MOST KZ', streamQuality: 'WEB_DL', hasAdv: false, filepath: 'https://cdn.example/kz.m3u8' },
              { title: 'MOST UZ', streamQuality: 'WEB_DL', hasAdv: false, filepath: 'https://cdn.example/uz.m3u8' },
              { title: 'Default', streamQuality: 'WEB_DL', hasAdv: false, filepath: 'https://router.example/r/483523' },
            ],
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (u.includes('router.example/r/483523')) {
      return {
        ok: true,
        status: 200,
        url: 'https://vn50003.mvapspdmpg.com/movies/files/seasonvars/483523.mp4?pl=tok',
        headers: new Headers({ 'content-type': 'application/octet-stream' }),
        body: {
          cancel: async () => {
            cancelCalledOnMp4 = true;
          },
        },
        text: async () => {
          textCalledOnMp4 = true;
          return 'SHOULD_NOT_BE_READ';
        },
      };
    }
    throw new Error(`Unexpected fetch: ${u}`);
  };

  try {
    const stream = await provider.extractBalancerStream(
      'https://player.shortener2.link/balancer-api/iframe?movie_id=96598',
      1,
      1,
      undefined,
      false,
      'https://lordfilm.org/24280-serial-dzhentlmeny-2024.html'
    );
    assert.ok(stream, 'returns direct MP4 stream');
    assert.equal(textCalledOnMp4, false, 'must NOT call .text() on binary MP4 response');
    assert.equal(cancelCalledOnMp4, true, 'must cancel MP4 response body immediately');
    assert.equal(stream.streams.length, 1);
    assert.equal(stream.streams[0].hls, '', 'must NOT assign .mp4 URL to hls field');
    assert.match(stream.streams[0].mp4, /seasonvars\/483523\.mp4/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('fetchHlsMasterStreams never assigns direct .mp4 URLs to hls field', async () => {
  const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const provider = new RezkaProvider('https://kinogo.film');

  const direct = await provider.fetchHlsMasterStreams(
    'https://vn50003.mvapspdmpg.com/movies/files/seasonvars/483523.mp4?pl=123',
    {}
  );
  assert.equal(direct.length, 1);
  assert.equal(direct[0].hls, '');
  assert.match(direct[0].mp4, /483523\.mp4/);
});

test('getStream with skipShiza skips lordfilm-shiza route and uses separate cache key', async () => {
  const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const provider = new RezkaProvider('https://kinogo.film');

  let shizaCalls = 0;
  let altCalls = 0;
  provider.translatorRouteCache.set('105342:5001', {
    kind: 'lordfilm-shiza',
    url: 'https://bd.shizahd.pro/iframe/test',
    pageUrl: 'https://lordfilm.org/test.html',
    translatorId: 1,
    translatorName: 'Movie Dubbing',
  });
  provider.getShizaStream = async () => {
    shizaCalls += 1;
    return {
      streams: [{ quality: '1080p', hls: '', mp4: 'https://bd.shizahd.pro/api/play/test/src.mp4' }],
      subtitles: [],
      isAlternative: true,
      sourceName: 'Lordfilm CDN',
    };
  };
  provider.findAlternativeStream = async (params) => {
    altCalls += 1;
    assert.equal(params.skipShiza, true);
    return {
      streams: [{ quality: '1080p', hls: '', mp4: 'https://vn50003.mvapspdmpg.com/movies/files/seasonvars/483523.mp4' }],
      subtitles: [],
      isAlternative: true,
      sourceName: 'Lordfilm CDN',
    };
  };

  const first = await provider.getStream({
    mediaId: '105342',
    translatorId: 5001,
    translatorName: 'Movie Dubbing',
    season: 1,
    episode: 1,
  });
  assert.equal(shizaCalls, 1);
  assert.match(first.streams[0].mp4, /bd\.shizahd\.pro/);

  const failover = await provider.getStream({
    mediaId: '105342',
    translatorId: 5001,
    translatorName: 'Movie Dubbing',
    season: 1,
    episode: 1,
    forceRefresh: true,
    skipShiza: true,
  });
  assert.equal(shizaCalls, 1, 'skipShiza must bypass lordfilm-shiza route');
  assert.equal(altCalls, 1, 'skipShiza must fall through to alternative stream');
  assert.match(failover.streams[0].mp4, /mvapspdmpg\.com/);
});

test('VideoPlayer, usePlayerStore, DetailsPage, and StreamProxyServer wire failover and RU/UK/EN-only filtering', () => {
  const vp = fs.readFileSync(path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const store = fs.readFileSync(path.join(rootDir, 'src/renderer/stores/usePlayerStore.ts'), 'utf8');
  const details = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const proxy = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/StreamProxyServer.java'),
    'utf8'
  );

  assert.match(vp, /failedStreamUrlsRef/);
  assert.match(vp, /tryFatalHlsFailover/);
  assert.match(vp, /s\.quality\s*!==\s*currentQuality/);
  assert.match(vp, /failedStreamUrlsRef\.current\.clear\(\);\s*\n\s*\},\s*\[mediaDetails\?\.id,\s*seasonId,\s*episodeId,\s*translatorId\]\)/);
  assert.match(vp, /skipShiza:\s*isShizaOrOkcdn/);
  assert.match(vp, /onStalled=/, 'VideoPlayer must handle HTML5 video stalled events');
  assert.match(vp, /video\.addEventListener\('playing',\s*onPlayingClearWatchdog/, 'startupStallTimer must only clear on playing, not before resume seek');
  assert.match(store, /filterAllowedLanguageTranslators/);
  assert.match(store, /shizaBlockedInSession/);
  assert.match(store, /skipShiza:\s*effectiveSkipShiza/);
  assert.match(details, /filterAllowedLanguageTranslators/);
  const constants = loadTs('src/shared/constants/index.ts');
  const mirrorsJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'mirrors.json'), 'utf8'));
  assert.equal(constants.OPEN_MIRROR_SEEDS[0], 'https://kinogo.film', 'Fast captcha-free mirror must lead OPEN_MIRROR_SEEDS');
  assert.equal(mirrorsJson.mirrors[0], 'https://kinogo.film', 'Fast captcha-free mirror must lead mirrors.json');
  assert.doesNotMatch(
    proxy,
    /shizahd\.pro[\s\S]{0,200}setRequestProperty\("Origin"/,
    'Android StreamProxyServer must not inject Origin header on shizahd.pro GET requests'
  );
});

test('detectTranslatorLanguage rejects Kazakh/Belarusian Cyrillic "і" and Ukrainian-spelled foreign languages', () => {
  const { detectTranslatorLanguage, isAllowedVoiceoverLanguage } = loadTs('src/shared/utils/index.ts');

  for (const foreignName of [
    'Қазақ тілі',
    'Қазақстан тілі',
    'Қазақша озвучка',
    'Өзбекше',
    'Беларускі дубляж',
    'Білоруська',
    'Німецький дубляж',
    'Іспанське озвучення',
    'Італійський дубляж',
    'Польський переклад',
  ]) {
    assert.equal(detectTranslatorLanguage({ id: 1, name: foreignName }), 'other', `expected other for "${foreignName}"`);
    assert.equal(isAllowedVoiceoverLanguage({ id: 1, name: foreignName }), false, `expected rejected for "${foreignName}"`);
  }

  for (const ukName of ['Український дубляж', 'Цікава Ідея', 'Дубляж (UKR)', 'НеЗупиняйПродакшн']) {
    assert.equal(detectTranslatorLanguage({ id: 2, name: ukName }), 'uk', `expected uk for "${ukName}"`);
    assert.equal(isAllowedVoiceoverLanguage({ id: 2, name: ukName }), true, `expected allowed for "${ukName}"`);
  }
});

test('extractBalancerStream falls back to next clean variant when pool[0] fails with 502', async () => {
  const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const provider = new RezkaProvider('https://kinogo.film');

  const origFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/balancer-api/iframe')) {
      return new Response('<script>const id = 777;</script>', { status: 200 });
    }
    if (u.includes('/catalog-api/episodes')) {
      return new Response(
        JSON.stringify([
          {
            seasonNumber: 1,
            episodeNumber: 1,
            episodeVariants: [
              { title: 'LostFilm', streamQuality: '1080p', filepath: 'https://cdn.example/dead-v0' },
              { title: 'HDrezka Studio', streamQuality: '1080p', filepath: 'https://cdn.example/alive-v1.mp4' },
            ],
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (u.includes('/dead-v0')) {
      return new Response('Bad Gateway', { status: 502 });
    }
    if (u.includes('/alive-v1.mp4')) {
      return {
        ok: true,
        status: 200,
        url: 'https://vn50003.mvapspdmpg.com/movies/files/seasonvars/alive-v1.mp4',
        headers: new Headers({ 'content-type': 'video/mp4' }),
        body: { cancel: async () => {} },
        text: async () => {
          throw new Error('should not read mp4 body as text');
        },
      };
    }
    return new Response('', { status: 404 });
  };

  try {
    const stream = await provider.extractBalancerStream(
      'https://balancer.example/balancer-api/iframe?movie_id=777',
      1,
      1,
      undefined,
      false,
      'https://lordfilm.org/1-test.html'
    );
    assert.ok(stream, 'expected fallback to pool[1]');
    assert.equal(stream.streams.length, 1);
    assert.equal(stream.streams[0].hls, '');
    assert.match(stream.streams[0].mp4, /alive-v1\.mp4/);
  } finally {
    global.fetch = origFetch;
  }
});
