const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');

const rootDir = path.resolve(__dirname, '..');

function loadTs(relPath, customElectron, customProcess, external = ['electron', '@capacitor/core', '@capacitor/app', '@capacitor/browser', '@capacitor/status-bar']) {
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
      return customElectron || {
        app: {
          name: 'hdrezka-desktop',
          getPath: () => require('node:os').tmpdir(),
          getName: () => 'HDREZKA',
          getVersion: () => '0.34.1',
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
  fn(customRequire, mod, mod.exports, path.dirname(fullPath), fullPath, customProcess || process);
  return mod.exports;
}

const SAMPLE_MULTI_AUDIO_M3U8 = [
  '#EXTM3U',
  '#EXT-X-VERSION:4',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub",NAME="RUS #01",URI="/sub/ru.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",NAME="01. Многоголосый. LostFilm (RUS)",DEFAULT=YES,URI="/a1.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",NAME="02. Двухголосый. Кубик в Кубе (RUS)",DEFAULT=NO,URI="/a2.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",NAME="03. Дубляж. Selena (RUS)",DEFAULT=NO,URI="/a3.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",NAME="04. Многоголосый. IНТЕР (UKR)",DEFAULT=NO,URI="/a4.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",NAME="05. Многоголосый. Так Треба Продакшн (UKR)",DEFAULT=NO,URI="/a5.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",NAME="06. Оригинал (ENG)",DEFAULT=NO,URI="/a6.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",NAME="07. Многоголосый. LostFilm (RUS) AC3",DEFAULT=NO,URI="/a7.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",NAME="08. 1xBet Studio",DEFAULT=NO,URI="/a8.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio720",NAME="01. Многоголосый. LostFilm (RUS)",DEFAULT=YES,URI="/720-a1.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x1080,AUDIO="audio1080"',
  '/v1080.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,AUDIO="audio720"',
  '/v720.m3u8',
].join('\n');

test('parseHlsMasterAudioTracks extracts RU/UK/EN tracks, deduplicates AC3 & quality groups, and filters ads', () => {
  const { parseHlsMasterAudioTracks } = loadTs('src/core/providers/rezka/provider.ts');
  const tracks = parseHlsMasterAudioTracks(SAMPLE_MULTI_AUDIO_M3U8);

  assert.deepEqual(
    tracks.map((t) => ({ index: t.index, name: t.name })),
    [
      { index: 0, name: 'Многоголосый. LostFilm (RUS)' },
      { index: 1, name: 'Двухголосый. Кубик в Кубе (RUS)' },
      { index: 2, name: 'Дубляж. Selena (RUS)' },
      { index: 3, name: 'Многоголосый. IНТЕР (UKR)' },
      { index: 4, name: 'Многоголосый. Так Треба Продакшн (UKR)' },
      { index: 5, name: 'Оригинал (ENG)' },
    ]
  );
  assert.deepEqual(parseHlsMasterAudioTracks(''), []);
  assert.deepEqual(parseHlsMasterAudioTracks('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\n/v.m3u8'), []);
});

test('mergeCrossMirrorTranslators preserves RU, UK, and EN voiceovers with identical base names', () => {
  const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const provider = new RezkaProvider('https://kinogo.film');

  const merged = provider.mergeCrossMirrorTranslators(
    [
      { id: 1, name: 'Дубляж. Blu-ray (RUS)', premium: false },
      { id: 2, name: 'Многоголосый. LostFilm', premium: false },
    ],
    [
      { id: 1, name: 'Дубляж. Blu-ray (UKR)', premium: false },
      { id: 2, name: 'Многоголосый. LostFilm (RUS)', premium: false },
      { id: 3, name: 'Оригинал (ENG)', premium: false },
    ],
    100
  );

  const names = merged.map((t) => t.name);
  assert.ok(names.includes('Дубляж. Blu-ray (RUS)'), 'keeps Russian Blu-ray dub');
  assert.ok(names.includes('Дубляж. Blu-ray (UKR)'), 'keeps Ukrainian Blu-ray dub');
  assert.ok(names.includes('Оригинал (ENG)'), 'keeps English original');
  assert.equal(names.filter((n) => /lostfilm/i.test(n)).length, 1, 'deduplicates same-language LostFilm');
});

test('matchTranslatorByName and resolveTargetHlsAudioTrackIndex never cross-match languages or generic format words', () => {
  const { matchTranslatorByName } = loadTs('src/core/providers/rezka/provider.ts');
  const { resolveTargetHlsAudioTrackIndex } = loadTs('src/shared/utils/index.ts');

  const ruPool = [
    { id: 1, name: 'Дубляж' },
    { id: 2, name: 'Многоголосый. LostFilm' },
  ];
  assert.equal(matchTranslatorByName(ruPool, 'Дубляж (UKR)'), undefined, 'UKR dub must not match RU dub');
  assert.equal(matchTranslatorByName(ruPool, 'Многоголосый. IНТЕР (UKR)'), undefined, 'UKR Inter must not match RU LostFilm');
  assert.equal(matchTranslatorByName(ruPool, 'Многоголосый. Fox Crime (RUS)'), undefined, 'Fox Crime must not match LostFilm on generic word');
  assert.equal(matchTranslatorByName(ruPool, 'Дубляж (RUS)')?.id, 1);

  const hlsTracks = [
    { name: '01. Дубляж (RUS)' },
    { name: '02. Дубляж (UKR)' },
    { name: '03. Многоголосый. IНТЕР (UKR)' },
    { name: '04. Оригинал (ENG)' },
  ];
  assert.equal(resolveTargetHlsAudioTrackIndex(hlsTracks, undefined, 'Дубляж (UKR)'), 1);
  assert.equal(resolveTargetHlsAudioTrackIndex(hlsTracks, undefined, 'Многоголосый. IНТЕР (UKR)'), 2);
  assert.equal(resolveTargetHlsAudioTrackIndex(hlsTracks, undefined, 'Оригинал (ENG)'), 3);
  assert.equal(resolveTargetHlsAudioTrackIndex([{ name: '01. Дубляж (RUS)' }], undefined, 'Дубляж (UKR)'), -1);
});

test('appFetch prefers Node fetch when skipCookies is true (preserving Referer) and falls back on 404 in Electron', async () => {
  const prevFetch = global.fetch;
  const prevGlobalRequire = globalThis.require;
  let netCalls = 0;
  let nodeCalls = 0;
  try {
    global.fetch = async (url, init) => {
      nodeCalls++;
      const ref = init?.headers instanceof Headers ? init.headers.get('Referer') : init?.headers?.Referer;
      return new Response(`node:${ref || ''}`, { status: 200 });
    };
    const mockElectron = {
      app: { getPath: () => require('node:os').tmpdir(), getVersion: () => '0.34.1' },
      net: {
        fetch: async () => {
          netCalls++;
          return new Response('not-found-stripped-referer', { status: 404 });
        },
      },
    };
    globalThis.require = (id) => (id === 'electron' ? mockElectron : require(id));
    const mockProcess = Object.create(process, {
      versions: { value: { ...process.versions, electron: '34.2.0' }, configurable: true },
    });

    const { appFetch } = loadTs('src/core/providers/rezka/provider.ts', mockElectron, mockProcess);

    // 1. skipCookies: true -> goes directly to Node fetch with Referer intact (0 net.fetch calls)
    const r1 = await appFetch('https://bd.shizahd.pro/iframe/abc', {
      headers: { Referer: 'https://lordfilm.org/2170.html' },
      skipCookies: true,
    });
    assert.equal(r1.status, 200);
    assert.equal(await r1.text(), 'node:https://lordfilm.org/2170.html');
    assert.equal(netCalls, 0);
    assert.equal(nodeCalls, 1);

    // 2. skipCookies: false -> net.fetch returns 404 -> falls back to Node fetch
    const r2 = await appFetch('https://bd.shizahd.pro/iframe/xyz', {
      headers: { Referer: 'https://lordfilm.org/2170.html' },
    });
    assert.equal(r2.status, 200);
    assert.equal(await r2.text(), 'node:https://lordfilm.org/2170.html');
    assert.equal(netCalls, 1);
    assert.equal(nodeCalls, 2);
  } finally {
    global.fetch = prevFetch;
    if (prevGlobalRequire === undefined) delete globalThis.require;
    else globalThis.require = prevGlobalRequire;
  }
});

test('fetchBalancerTranslatorsAndSeasons & extractBalancerStream expose and play multi-audio RU/UK/EN HLS tracks', async () => {
  const prevFetch = global.fetch;
  try {
    const episodesPayload = [
      {
        order: 1,
        season: { order: 1 },
        episodeVariants: [
          { title: 'Оригинал', streamQuality: null, filepath: 'https://global.temptcdn.com/content-router/r/1/abc' },
          { title: 'Default', streamQuality: 'WEB_DL', filepath: 'https://global.temptcdn.com/balancer-api/proxy/1/2/3/i' },
        ],
      },
    ];

    global.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/catalog-api/episodes?content-id=111139')) {
        return new Response(JSON.stringify(episodesPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/content-router/r/1/abc')) {
        return new Response(SAMPLE_MULTI_AUDIO_M3U8, {
          status: 200,
          headers: { 'content-type': 'application/vnd.apple.mpegurl' },
        });
      }
      return new Response('', { status: 404 });
    };

    const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
    const provider = new RezkaProvider('https://kinogo.film');
    const balancerSrc = 'https://global.temptcdn.com/balancer-api/iframe?movie_id=111139&token=abc';

    const info = await provider.fetchBalancerTranslatorsAndSeasons(balancerSrc, 4000);
    const names = info.translators.map((t) => t.name);
    assert.ok(names.includes('Многоголосый. LostFilm (RUS)'), 'extracts RU LostFilm');
    assert.ok(names.includes('Дубляж. Selena (RUS)'), 'extracts RU Selena dub');
    assert.ok(names.includes('Многоголосый. IНТЕР (UKR)'), 'extracts UKR Inter');
    assert.ok(names.includes('Многоголосый. Так Треба Продакшн (UKR)'), 'extracts UKR Tak Treba');
    assert.ok(names.includes('Оригинал (ENG)'), 'extracts ENG Original');
    assert.ok(!names.includes('Default'), 'omits redundant Default placeholder');

    // Strict playback match for Ukrainian track inside multi-audio HLS master
    const ukStream = await provider.extractBalancerStream(
      balancerSrc,
      1,
      1,
      'Многоголосый. Так Треба Продакшн (UKR)',
      true,
      'https://lordfilm.org/2170.html'
    );
    assert.ok(ukStream && ukStream.streams.length > 0, 'resolves multi-audio HLS stream for UKR track');
    assert.equal(ukStream.audioTrackIndex, 4, 'selects exact 0-based HLS audioTrackIndex for UKR track');

    // Strict playback match for nonexistent track still returns null
    const missingStream = await provider.extractBalancerStream(
      balancerSrc,
      1,
      1,
      'Несуществующая Озвучка (UKR)',
      true,
      'https://lordfilm.org/2170.html'
    );
    assert.equal(missingStream, null, 'strictTranslatorMatch returns null when track is absent');
  } finally {
    global.fetch = prevFetch;
  }
});

test('parseHlsMasterAudioTracks selects highest-quality AUDIO group and preserves LANGUAGE-differentiated tracks', () => {
  const { parseHlsMasterAudioTracks } = loadTs('src/core/providers/rezka/provider.ts');
  const m3u8 = [
    '#EXTM3U',
    // Lower-quality group listed FIRST with fewer tracks
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio360",LANGUAGE="ru",NAME="Дубляж",DEFAULT=YES,URI="/360-ru.m3u8"',
    // Higher-quality group listed SECOND with RU + UK + EN sharing generic NAMEs
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",LANGUAGE="ru",NAME="Дубляж",DEFAULT=YES,URI="/1080-ru.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",LANGUAGE="uk",NAME="Дубляж",DEFAULT=NO,URI="/1080-uk.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",LANGUAGE="en",NAME="Studio",DEFAULT=NO,URI="/1080-en.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,AUDIO="audio360"',
    '/v360.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x1080,AUDIO="audio1080"',
    '/v1080.m3u8',
  ].join('\n');

  const tracks = parseHlsMasterAudioTracks(m3u8);
  assert.deepEqual(
    tracks.map((t) => ({ index: t.index, name: t.name })),
    [
      { index: 0, name: 'Дубляж' },
      { index: 1, name: 'Дубляж (UKR)' },
      { index: 2, name: 'Studio (ENG)' },
    ]
  );
});

test('resolveTargetHlsAudioTrackIndex respects HLS lang attribute, language tags, and bare Original', () => {
  const { resolveTargetHlsAudioTrackIndex } = loadTs('src/shared/utils/index.ts');

  const tracks = [
    { name: '01. Проф. Дубляж', lang: 'ru' },
    { name: '02. Проф. Дубляж', lang: 'uk' },
    { name: '03. Многоголосый. LostFilm', lang: 'ru' },
    { name: '04. Оригинал (JPN)', lang: 'ja' },
  ];

  assert.equal(resolveTargetHlsAudioTrackIndex(tracks, undefined, 'Дубляж (UKR)'), 1);
  assert.equal(resolveTargetHlsAudioTrackIndex(tracks, undefined, 'LostFilm (RUS)'), 2);
  assert.equal(resolveTargetHlsAudioTrackIndex(tracks, undefined, 'Оригинал'), 3);
  assert.equal(resolveTargetHlsAudioTrackIndex(tracks, undefined, 'Оригинал (ENG)'), -1);
});

test('extractBalancerStream strictTranslatorMatch returns null when "Оригинал" variant lacks English audio track', async () => {
  const prevFetch = global.fetch;
  try {
    const ruOnlyM3u8 = [
      '#EXTM3U',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",NAME="01. Многоголосый. LostFilm (RUS)",DEFAULT=YES,URI="/a1.m3u8"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio1080",NAME="02. Дубляж (UKR)",DEFAULT=NO,URI="/a2.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x1080,AUDIO="audio1080"',
      '/v1080.m3u8',
    ].join('\n');

    global.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/catalog-api/episodes?content-id=222222')) {
        return new Response(
          JSON.stringify([
            {
              order: 1,
              season: { order: 1 },
              episodeVariants: [
                { title: 'Оригинал', streamQuality: 'WEB_DL', filepath: 'https://global.temptcdn.com/content-router/r/2/xyz' },
              ],
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/content-router/r/2/xyz')) {
        return new Response(ruOnlyM3u8, { status: 200, headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
      }
      return new Response('', { status: 404 });
    };

    const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
    const provider = new RezkaProvider('https://kinogo.film');
    const balancerSrc = 'https://global.temptcdn.com/balancer-api/iframe?movie_id=222222&token=xyz';

    const engStream = await provider.extractBalancerStream(
      balancerSrc,
      1,
      1,
      'Оригинал (ENG)',
      true,
      'https://lordfilm.org/9999.html'
    );
    assert.equal(engStream, null, 'must not silently play Russian track 0 when ENG track is absent');
  } finally {
    global.fetch = prevFetch;
  }
});
