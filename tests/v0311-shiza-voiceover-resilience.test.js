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
  const fn = new Function('require', 'module', 'exports', '__dirname', '__filename', res.outputFiles[0].text);
  fn(customRequire, mod, mod.exports, path.dirname(fullPath), fullPath);
  return mod.exports;
}

const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
const { APP_VERSION } = loadTs('src/shared/constants/index.ts');

test('v0.34.1 extractShizaPlayerTree retries once on transient HTTP 5xx/network failure', async () => {
  assert.equal(APP_VERSION, '0.34.1');

  const prevFetch = global.fetch;
  let embedAttempts = 0;
  let listAttempts = 0;
  try {
    global.fetch = async (url) => {
      const s = String(url);
      if (s.includes('shizahd.pro/iframe/')) {
        embedAttempts++;
        if (embedAttempts === 1) {
          return new Response('Bad Gateway', { status: 502 });
        }
        return new Response(
          '<script>var cfg = { file: "/api/m/123/list.txt?key=abc" };</script>',
          { status: 200 }
        );
      }
      if (s.includes('/api/m/123/list.txt')) {
        listAttempts++;
        if (listAttempts === 1) {
          throw new Error('ECONNRESET');
        }
        return new Response(
          JSON.stringify([
            {
              title: 'Сезон 1',
              folder: [
                {
                  title: '1 серия',
                  folder: [
                    { title: 'Дубляж', file: 'https://cdn.example/dub.mp4' },
                    { title: 'LostFilm', file: 'https://cdn.example/lf.mp4' },
                  ],
                },
              ],
            },
          ]),
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    };

    const provider = new RezkaProvider('http://hdstudio.org', ['http://hdstudio.org']);
    const tree = await provider.extractShizaPlayerTree(
      'https://bd.shizahd.pro/iframe/123?key=abc',
      'https://lordfilm.org/2170-serial-vo-vse-tjazhkie-2008.html',
      3000
    );

    assert.ok(tree, 'Should recover Shiza tree on retry');
    assert.equal(embedAttempts, 2);
    assert.equal(listAttempts, 2);
    assert.deepEqual(
      tree.translators.map((t) => t.name),
      ['Дубляж', 'LostFilm']
    );
  } finally {
    global.fetch = prevFetch;
  }
});

test('v0.34.1 fetchLordfilmEnrichment scans all balancer-api episodes and expires degraded cache in 15s', async () => {
  const prevFetch = global.fetch;
  let shizaHealthy = false;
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
        if (!shizaHealthy) return new Response('Timeout', { status: 504 });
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
                    { title: 'LostFilm', file: 'https://cdn.example/lf.mp4' },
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
                { title: 'Оригинал', filepath: 'https://cdn.example/orig.m3u8' },
                { title: 'Default', filepath: 'https://cdn.example/def.m3u8' },
              ],
            },
            {
              seasonNumber: 4,
              episodeNumber: 2,
              episodeVariants: [
                { title: 'Оригинал', filepath: 'https://cdn.example/orig4.m3u8' },
                { title: 'Многоголосый. LostFilm', filepath: 'https://cdn.example/lf4.m3u8' },
              ],
            },
          ]),
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    };

    const provider = new RezkaProvider('http://hdstudio.org', ['http://hdstudio.org']);
    const meta = { title: 'Во все тяжкие', origTitle: 'Breaking Bad', year: 2008, type: 'series' };

    const degraded = await provider.fetchLordfilmEnrichment(meta, 3500);
    assert.ok(degraded);
    assert.equal(degraded.degraded, true);
    assert.ok(
      degraded.translators.some((t) => t.name === 'Многоголосый. LostFilm'),
      'Fallback must scan all episodes, not just episode 1'
    );

    // Simulate ShizaHD recovering and degraded cache expiring (>15s ago)
    shizaHealthy = true;
    const cachedEntry = provider.lordfilmPlayerCache.get(degraded.pageUrl);
    cachedEntry.ts = Date.now() - 20 * 1000;

    const recovered = await provider.fetchLordfilmEnrichment(meta, 3500);
    assert.equal(recovered.degraded, false);
    assert.deepEqual(
      recovered.translators.map((t) => t.name),
      ['LostFilm', 'Дубляж', 'Кубик в кубе', 'Оригинал', 'Многоголосый. LostFilm']
    );
  } finally {
    global.fetch = prevFetch;
  }
});

test('v0.34.1 getDetails does not cache degraded Оригинал/Default-only results in detailsCache', async () => {
  const provider = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
  let calls = 0;

  provider.getDetailsUncached = async () => {
    calls++;
    if (calls === 1) {
      return {
        id: '214',
        title: 'Во все тяжкие',
        url: 'https://kinogo.film/214-vo-vse-tyazhkie.html',
        poster: '',
        description: '',
        genres: [],
        directors: [],
        actors: [],
        type: 'series',
        seasons: [{ id: 1, title: 'Сезон 1', episodes: [{ id: 1, episodeId: 1, seasonId: 1, title: '1 серия' }] }],
        translators: [
          { id: 5001, name: 'Оригинал', premium: false },
          { id: 5002, name: 'Default', premium: false },
        ],
        similar: [],
      };
    }
    return {
      id: '214',
      title: 'Во все тяжкие',
      url: 'https://kinogo.film/214-vo-vse-tyazhkie.html',
      poster: '',
      description: '',
      genres: [],
      directors: [],
      actors: [],
      type: 'series',
      seasons: [{ id: 1, title: 'Сезон 1', episodes: [{ id: 1, episodeId: 1, seasonId: 1, title: '1 серия' }] }],
      translators: [
        { id: 5001, name: 'LostFilm', premium: false },
        { id: 5004, name: 'Дубляж', premium: false },
      ],
      similar: [],
    };
  };

  const first = await provider.getDetails('https://kinogo.film/214-vo-vse-tyazhkie.html');
  assert.equal(first.translators.length, 2);
  assert.equal(provider.detailsCache.size, 0, 'Generic-only translators must not be pinned in detailsCache');

  const second = await provider.getDetails('https://kinogo.film/214-vo-vse-tyazhkie.html');
  assert.equal(calls, 2, 'Second call must re-fetch instead of serving degraded cache');
  assert.deepEqual(
    second.translators.map((t) => t.name),
    ['LostFilm', 'Дубляж']
  );
  assert.ok(provider.detailsCache.size > 0, 'Real voiceover list should be cached');
});
