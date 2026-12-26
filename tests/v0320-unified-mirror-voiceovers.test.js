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
  const fn = new Function('require', 'module', 'exports', '__dirname', '__filename', res.outputFiles[0].text);
  fn(customRequire, mod, mod.exports, path.dirname(fullPath), fullPath);
  return mod.exports;
}

const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
const { APP_VERSION } = loadTs('src/shared/constants/index.ts');

test('v0.34.0 extractCanonicalMediaId prevents hdstudio /15-1-0-45 vs /15-1-0-4 detailsCache collisions', () => {
  assert.equal(APP_VERSION, '0.34.0');

  const provider = new RezkaProvider('http://hdstudio.org', ['http://hdstudio.org']);
  const idA = provider.extractCanonicalMediaId('http://hdstudio.org/serial/vo_vse_tjazhkie/15-1-0-45');
  const idB = provider.extractCanonicalMediaId('http://hdstudio.org/serial/igra_prestolov/15-1-0-4');
  assert.equal(idA, 'hdstudio-15-1-0-45');
  assert.equal(idB, 'hdstudio-15-1-0-4');
  assert.notEqual(idA, idB);

  provider.storeDetailsCache('http://hdstudio.org/serial/vo_vse_tjazhkie/15-1-0-45', {
    id: idA,
    title: 'Во все тяжкие',
    url: 'http://hdstudio.org/serial/vo_vse_tjazhkie/15-1-0-45',
    poster: '',
    description: '',
    genres: [],
    directors: [],
    actors: [],
    type: 'series',
    translators: [{ id: 1, name: 'Дубляж', premium: false }],
    similar: [],
  });

  const cachedA = provider.getCachedDetails('http://hdstudio.org/serial/vo_vse_tjazhkie/15-1-0-45');
  const cachedB = provider.getCachedDetails('http://hdstudio.org/serial/igra_prestolov/15-1-0-4');
  assert.equal(cachedA?.title, 'Во все тяжкие');
  assert.equal(cachedB, null, 'Game of Thrones must never hit Breaking Bad detailsCache');
});

test('v0.34.0 fetchLordfilmEnrichment merges ShizaHD and balancer-api in parallel and drops standalone Default', async () => {
  const prevFetch = global.fetch;
  try {
    global.fetch = async (url) => {
      const s = String(url);
      if (s.includes('lordfilm.org/index.php?do=search')) {
        return new Response(
          '<a href="https://lordfilm.org/2170-serial-vo-vse-tjazhkie-2008.html">Во все тяжкие (2008)</a>',
          { status: 200 }
        );
      }
      if (s.includes('lordfilm.org/2170-serial-vo-vse-tjazhkie-2008.html')) {
        return new Response(
          '<ul><li>Год выхода: 2008</li><li>Страна: США</li></ul>' +
            '<iframe src="https://bd.shizahd.pro/iframe/10c?key=1"></iframe>' +
            '<iframe src="https://global.temptcdn.com/balancer-api/iframe?movie_id=111139&token=t"></iframe>',
          { status: 200 }
        );
      }
      if (s.includes('shizahd.pro/iframe/10c')) {
        return new Response('<script>var p={file:"/api/m/10c/list.txt"};</script>', { status: 200 });
      }
      if (s.includes('/api/m/10c/list.txt')) {
        return new Response(
          JSON.stringify([
            {
              title: 'Сезон 1',
              folder: [
                {
                  title: '1 серия',
                  folder: [
                    { title: 'Дубляж', file: 'https://cdn.example/dub.mp4' },
                    { title: 'Кубик в кубе', file: 'https://cdn.example/kk.mp4' },
                  ],
                },
              ],
            },
          ]),
          { status: 200 }
        );
      }
      if (s.includes('catalog-api/episodes')) {
        return new Response(
          JSON.stringify([
            {
              seasonNumber: 1,
              episodeNumber: 1,
              episodeVariants: [
                { title: 'Default', filepath: 'https://cdn.example/def.m3u8' },
                { title: 'Оригинал', filepath: 'https://cdn.example/orig.m3u8' },
                { title: 'LostFilm', filepath: 'https://cdn.example/lf.m3u8' },
              ],
            },
          ]),
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    };

    const provider = new RezkaProvider('http://hdstudio.org', ['http://hdstudio.org']);
    const lf = await provider.fetchLordfilmEnrichment(
      { title: 'Во все тяжкие', origTitle: 'Breaking Bad', year: 2008, type: 'series' },
      3500
    );
    assert.ok(lf);
    const names = lf.translators.map((t) => t.name);
    assert.ok(names.includes('Дубляж'));
    assert.ok(names.includes('Кубик в кубе'));
    assert.ok(names.includes('Оригинал'), 'Balancer Оригинал must be merged alongside ShizaHD');
    assert.ok(names.includes('LostFilm'), 'Balancer LostFilm must be merged alongside ShizaHD');
    assert.ok(!names.includes('Default'), 'Standalone Default must be dropped when real voiceovers exist');
    assert.equal(lf.translators.find((t) => t.name === 'Дубляж')?.sourceMirror, 'ShizaHD');
    assert.equal(lf.translators.find((t) => t.name === 'LostFilm')?.sourceMirror, 'Lordfilm');
  } finally {
    global.fetch = prevFetch;
  }
});

test('v0.34.0 fetchRezkaOpenEnrichment extracts balancer-api/iframe voiceovers from rezka.ac', async () => {
  const prevFetch = global.fetch;
  try {
    global.fetch = async (url) => {
      const s = String(url);
      if (s.includes('rezka.ac/?do=search') || s.includes('rezka.ac/search')) {
        return new Response(
          '<div class="b-content__inline_item" data-id="7454" data-url="https://rezka.ac/series/7454-vo-vse-tjazhkie.html"><div class="b-content__inline_item-cover"><a href="https://rezka.ac/series/7454-vo-vse-tjazhkie.html"><img src="https://rezka.ac/poster.jpg" /><span class="cat series">Сериалы</span></a></div><div class="b-content__inline_item-link"><a href="https://rezka.ac/series/7454-vo-vse-tjazhkie.html">Во все тяжкие</a><div>2008, США, Драма</div></div></div>',
          { status: 200 }
        );
      }
      if (s.includes('rezka.ac/series/7454-vo-vse-tjazhkie.html')) {
        return new Response(
          '<iframe src="https://player.temptcdn.com/balancer-api/iframe?movie_id=42705&token=tok"></iframe>',
          { status: 200 }
        );
      }
      if (s.includes('player.temptcdn.com/balancer-api/proxy/playlists/catalog-api/episodes')) {
        return new Response(
          JSON.stringify([
            {
              seasonNumber: 1,
              episodeNumber: 1,
              episodeVariants: [
                { title: 'NewStudio', filepath: 'https://cdn.example/ns.m3u8' },
                { title: 'HDRezka Studio', filepath: 'https://cdn.example/hrs.m3u8' },
              ],
            },
          ]),
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    };

    const provider = new RezkaProvider('http://hdstudio.org', ['http://hdstudio.org', 'https://rezka.ac']);
    const rz = await provider.fetchRezkaOpenEnrichment(
      { title: 'Во все тяжкие', origTitle: 'Breaking Bad', year: 2008, type: 'series' },
      'http://hdstudio.org',
      3500
    );
    assert.ok(rz);
    assert.ok(rz.balancerSrc?.includes('movie_id=42705'));
    assert.deepEqual(
      rz.translators.map((t) => t.name),
      ['NewStudio', 'HDRezka Studio']
    );
  } finally {
    global.fetch = prevFetch;
  }
});

test('v0.34.0 unified voiceover routing switches mirrors automatically per chosen translator', async () => {
  const provider = new RezkaProvider('http://hdstudio.org', ['http://hdstudio.org']);
  const called = [];

  provider.getShizaStream = async (url, _page, params) => {
    called.push(['shiza', url, params.translatorName]);
    return {
      streams: [{ quality: '1080p', hls: '', mp4: 'https://shiza.example/dub.mp4' }],
      subtitles: [],
      isAlternative: true,
      sourceName: 'ShizaHD',
    };
  };
  provider.getKinogoStream = async (url, params) => {
    called.push(['kinogo', url, params.translatorName]);
    return {
      streams: [{ quality: '1080p', hls: 'https://kinogo.example/fox.m3u8', mp4: '' }],
      subtitles: [],
      isAlternative: true,
      sourceName: 'Kinogo',
    };
  };
  provider.extractBalancerStream = async (url, _ep, _s, trName) => {
    called.push(['balancer', url, trName]);
    return {
      streams: [{ quality: '1080p', hls: 'https://rezka-bal.example/ns.m3u8', mp4: '' }],
      subtitles: [],
      isAlternative: true,
      sourceName: 'HDRezka Balancer',
    };
  };

  provider.recordTranslatorRoutes(
    ['test-1'],
    [],
    [{ id: 5004, name: 'Дубляж', premium: false }],
    { kind: 'lordfilm-shiza', url: 'https://bd.shizahd.pro/iframe/abc', pageUrl: 'https://lordfilm.org/1.html', mirrorLabel: 'ShizaHD' }
  );
  provider.recordTranslatorRoutes(
    ['test-1'],
    [],
    [{ id: 1003, name: 'Fox Crime', premium: false }],
    { kind: 'kinogo', url: 'https://kinogo.biz/1.html', mirrorLabel: 'Kinogo' }
  );
  provider.recordTranslatorRoutes(
    ['test-1'],
    [],
    [{ id: 3009, name: 'NewStudio', premium: false }],
    { kind: 'rezka-balancer', url: 'https://player.temptcdn.com/balancer-api/iframe?movie_id=1&token=t', pageUrl: 'https://rezka.ac/1.html', mirrorLabel: 'HDRezka' }
  );

  const s1 = await provider.getStream({ mediaId: 'test-1', translatorId: 5004, season: 1, episode: 1, translatorName: 'Дубляж' });
  const s2 = await provider.getStream({ mediaId: 'test-1', translatorId: 1003, season: 1, episode: 1, translatorName: 'Fox Crime' });
  const s3 = await provider.getStream({ mediaId: 'test-1', translatorId: 3009, season: 1, episode: 1, translatorName: 'NewStudio' });

  assert.equal(s1.streams[0].mp4, 'https://shiza.example/dub.mp4');
  assert.equal(s2.streams[0].hls, 'https://kinogo.example/fox.m3u8');
  assert.equal(s3.streams[0].hls, 'https://rezka-bal.example/ns.m3u8');
  assert.deepEqual(called, [
    ['shiza', 'https://bd.shizahd.pro/iframe/abc', 'Дубляж'],
    ['kinogo', 'https://kinogo.biz/1.html', 'Fox Crime'],
    ['balancer', 'https://player.temptcdn.com/balancer-api/iframe?movie_id=1&token=t', 'NewStudio'],
  ]);
});
