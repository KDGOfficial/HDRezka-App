const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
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
          getVersion: () => '0.33.3',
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

const {
  RezkaProvider,
  sortWorkingMirrorsByLatency,
  isBrokenMirrorHtml,
} = loadTs('src/core/providers/rezka/provider.ts');
const { APP_VERSION } = loadTs('src/shared/constants/index.ts');

test('v0.33.3 sortWorkingMirrorsByLatency picks strictly lowest-ping working mirror and filters out non-working ones', () => {
  assert.equal(APP_VERSION, '0.33.3');

  const isRezkaOpen = (url) => !url.includes('kinogo.') && !url.includes('hdstudio.') && !url.includes('kinobase.');
  const statuses = [
    { url: 'https://rezka.ac', isAvailable: true, needsVerification: false, latencyMs: 1300, lastChecked: 1 },
    { url: 'https://rezka.ai', isAvailable: true, needsVerification: false, latencyMs: 320, lastChecked: 1 },
    { url: 'https://kinogo.biz', isAvailable: true, needsVerification: false, latencyMs: 140, lastChecked: 1 },
    { url: 'http://hdstudio.org', isAvailable: true, needsVerification: false, latencyMs: 65, lastChecked: 1 },
    { url: 'https://rezka.ag', isAvailable: true, needsVerification: true, latencyMs: 40, lastChecked: 1 },
    { url: 'https://hdrezka.me', isAvailable: false, needsVerification: false, latencyMs: 99999, lastChecked: 1 },
    { url: 'https://nan.example', isAvailable: true, needsVerification: false, latencyMs: Number.NaN, lastChecked: 1 },
  ];

  const sorted = sortWorkingMirrorsByLatency(statuses, isRezkaOpen);
  assert.deepEqual(
    sorted.map((s) => s.url),
    ['http://hdstudio.org', 'https://kinogo.biz', 'https://rezka.ai', 'https://rezka.ac']
  );

  // Even a small real ping advantage (90ms vs 95ms) strictly picks the faster mirror
  const close = sortWorkingMirrorsByLatency(
    [
      { url: 'https://rezka.ai', isAvailable: true, needsVerification: false, latencyMs: 95, lastChecked: 1 },
      { url: 'https://kinogo.film', isAvailable: true, needsVerification: false, latencyMs: 90, lastChecked: 1 },
    ],
    isRezkaOpen
  );
  assert.equal(close[0].url, 'https://kinogo.film');

  // Empty & all-broken inputs return []
  assert.deepEqual(sortWorkingMirrorsByLatency([], isRezkaOpen), []);
  assert.deepEqual(
    sortWorkingMirrorsByLatency([
      { url: 'https://dead.example', isAvailable: false, needsVerification: false, latencyMs: 99999, lastChecked: 1 },
      { url: 'https://bot.example', isAvailable: true, needsVerification: true, latencyMs: 30, lastChecked: 1 },
    ]),
    []
  );
});

test('v0.33.3 isBrokenMirrorHtml and checkMirrors reject error/parked/empty-shell/redirected/bad-JSON mirrors', async () => {
  assert.equal(isBrokenMirrorHtml('<html><title>Ошибка доступа (105)</title><body>rezka</body></html>'), true);
  assert.equal(isBrokenMirrorHtml('<html><title>502 Bad Gateway</title><body>kinogo</body></html>'), true);
  assert.equal(isBrokenMirrorHtml('<html><body>Доступ к информационному ресурсу ограничен</body></html>'), true);
  assert.equal(isBrokenMirrorHtml('<html><body>Domain is for sale - kinogo.film</body></html>'), true);
  assert.equal(isBrokenMirrorHtml('<html><title>HDRezka</title><body><div class="b-content__inline_item">ok</div></body></html>', true), false);

  const provider = new RezkaProvider('https://rezka.ac', [
    'https://rezka.ac',
    'https://kinogo.film',
    'http://hdstudio.org',
    'https://kinobase.org',
    'https://cf-turnstile.example',
    'https://aniliberty.top',
    'https://api.yani.tv',
    'https://api.animetop.info',
  ]);

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const s = String(url);
    // 1. Real >4KB rezka.ac page WITHOUT any .b-content__inline_item cards (empty broken shell)
    if (s === 'https://rezka.ac') {
      return new Response('<html><body><div class="b-content">' + 'empty '.repeat(1000) + '</div></body></html>', { status: 200 });
    }
    // 2. kinogo.film returns 200 OK maintenance page (<=4KB, benign <title>, error in <body>)
    if (s === 'https://kinogo.film') {
      return new Response('<html><head><title>Kinogo</title></head><body><h1>502 Bad Gateway</h1> Технические работы ' + 'x'.repeat(300) + '</body></html>', { status: 200 });
    }
    // 3. hdstudio.org returns real >4KB page WITH parseable item-box cards
    if (s === 'http://hdstudio.org') {
      return new Response(
        '<html><body>' +
          '<div class="item-box"><a href="http://hdstudio.org/serial/test/1-1-0-1"><div class="img"><img src="/p.jpg"></div><div class="title">Тест</div></a></div>' +
          ' '.repeat(4500) +
          '</body></html>',
        { status: 200 }
      );
    }
    // 4. kinobase.org redirects to /check (even without g-recaptcha text)
    if (s === 'https://kinobase.org') {
      const r = new Response('<html><title>Check</title><body>kinobase ' + 'x'.repeat(300) + '</body></html>', { status: 200 });
      Object.defineProperty(r, 'url', { value: 'https://kinobase.org/check' });
      return r;
    }
    // 5. Cloudflare Turnstile challenge
    if (s === 'https://cf-turnstile.example') {
      return new Response('<html><head><title>Just a moment...</title></head><body><div class="cf-turnstile"></div>' + 'x'.repeat(300) + '</body></html>', { status: 403 });
    }
    // 6. JSON API returning empty array -> unavailable
    if (s.includes('aniliberty.top')) {
      return new Response('[]', { status: 200 });
    }
    // 7. JSON API returning error object -> unavailable
    if (s.includes('api.yani.tv')) {
      return new Response(JSON.stringify({ error: 'service unavailable', data: [] }), { status: 200 });
    }
    // 8. JSON API returning valid non-empty data -> available
    if (s.includes('api.animetop.info')) {
      return new Response(JSON.stringify({ data: [{ id: 1, title: 'Valid Anime' }] }), { status: 200 });
    }
    return new Response('', { status: 404 });
  };

  try {
    const statuses = await provider.checkMirrors();
    const byUrl = new Map(statuses.map((st) => [st.url, st]));

    assert.equal(byUrl.get('https://rezka.ac')?.isAvailable, false, 'Empty >4KB shell without catalog cards must be rejected');
    assert.equal(byUrl.get('https://kinogo.film')?.isAvailable, false, '200 maintenance page must be rejected');
    assert.equal(byUrl.get('http://hdstudio.org')?.isAvailable, true, 'Working HDStudio page with real cards must pass');
    assert.equal(byUrl.get('http://hdstudio.org')?.needsVerification, false);
    assert.equal(byUrl.get('https://kinobase.org')?.needsVerification, true, 'Redirect to /check must mark needsVerification');
    assert.equal(byUrl.get('https://cf-turnstile.example')?.needsVerification, true, 'Cloudflare Turnstile must mark needsVerification');
    assert.equal(byUrl.get('https://aniliberty.top')?.isAvailable, false, 'Empty JSON array must be rejected');
    assert.equal(byUrl.get('https://api.yani.tv')?.isAvailable, false, 'JSON error/empty payload must be rejected');
    assert.equal(byUrl.get('https://api.animetop.info')?.isAvailable, true, 'Valid non-empty JSON API must pass');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v0.33.3 pruneProtectedMirrors and selectBestMirror always switch from slow activeMirror to lowest-ping working mirror', async () => {
  const provider = new RezkaProvider('https://rezka.ac', [
    'https://rezka.ac',
    'https://kinogo.biz',
    'http://hdstudio.org',
    'https://dead.example',
  ]);

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const s = String(url);
    if (s === 'https://rezka.ac') {
      await new Promise((r) => setTimeout(r, 90));
      return new Response('<div class="b-content">ok ' + 'x'.repeat(300) + '</div>', { status: 200 });
    }
    if (s === 'https://kinogo.biz') {
      await new Promise((r) => setTimeout(r, 45));
      return new Response('<div class="shortstory">ok ' + 'x'.repeat(300) + '</div>', { status: 200 });
    }
    if (s === 'http://hdstudio.org') {
      await new Promise((r) => setTimeout(r, 5));
      return new Response('<div class="item-box">hdstudio ' + 'x'.repeat(300) + '</div>', { status: 200 });
    }
    return new Response('Forbidden', { status: 403 });
  };

  try {
    const bestFromPrune = await provider.pruneProtectedMirrors();
    assert.equal(bestFromPrune, 'http://hdstudio.org', 'pruneProtectedMirrors must pick lowest-ping mirror over slow rezka.ac');
    assert.deepEqual(provider.getMirrors(), ['http://hdstudio.org', 'https://kinogo.biz', 'https://rezka.ac']);

    // Even if activeMirror is manually set back to slow rezka.ac, selectBestMirror switches to fastest mirror
    provider.setActiveMirror('https://rezka.ac');
    const bestFromSelect = await provider.selectBestMirror();
    assert.equal(bestFromSelect, 'http://hdstudio.org', 'selectBestMirror must not stay stuck on slow activeMirror');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v0.33.3 mobileApi checkMirrors picks lowest ping and setActiveMirror blocks non-working mirrors', async () => {
  const prevWin = global.window;
  const prevDoc = global.document;
  const prevLocalStorage = global.localStorage;
  const prevFetch = global.fetch;

  const map = new Map();
  global.localStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
  global.window = { innerWidth: 412, innerHeight: 915 };
  global.document = { documentElement: { dataset: {}, classList: { add: () => {} } } };
  global.fetch = async (url) => {
    const s = String(url);
    if (s.startsWith('http://hdstudio.org')) {
      await new Promise((r) => setTimeout(r, 5));
      return new Response('<div class="item-box">hdstudio ' + 'x'.repeat(300) + '</div>', { status: 200 });
    }
    if (s.startsWith('https://rezka.ai')) {
      await new Promise((r) => setTimeout(r, 85));
      return new Response('<div class="b-content">rezka ' + 'x'.repeat(300) + '</div>', { status: 200 });
    }
    if (s.startsWith('https://kinogo.biz')) {
      await new Promise((r) => setTimeout(r, 40));
      return new Response('<div class="shortstory">kinogo ' + 'x'.repeat(300) + '</div>', { status: 200 });
    }
    if (s.startsWith('https://aniliberty.top')) {
      return new Response(JSON.stringify([{ id: 1, name: { main: 'Anime' } }]), { status: 200 });
    }
    return new Response('Forbidden', { status: 403 });
  };

  try {
    const { createMobileApi } = loadTs('src/mobile/mobileApi.ts');
    const api = createMobileApi();
    await api.checkMirrors();

    const s1 = await api.getSettings();
    assert.equal(s1.app.activeMirror, 'http://hdstudio.org', 'Android checkMirrors must activate lowest-ping mirror');
    assert.deepEqual(s1.app.mirrors, ['http://hdstudio.org', 'https://kinogo.biz', 'https://rezka.ai']);

    // Attempting to switch to a dead mirror must be rejected and retain current working mirror
    const rejected = await api.setActiveMirror('https://broken-custom.example');
    assert.equal(rejected, 'http://hdstudio.org');
    assert.equal((await api.getSettings()).app.activeMirror, 'http://hdstudio.org');

    // Switching to another verified working mirror succeeds
    const accepted = await api.setActiveMirror('https://kinogo.biz');
    assert.equal(accepted, 'https://kinogo.biz');
    assert.equal((await api.getSettings()).app.activeMirror, 'https://kinogo.biz');
  } finally {
    global.window = prevWin;
    global.document = prevDoc;
    global.localStorage = prevLocalStorage;
    global.fetch = prevFetch;
  }
});

test('v0.33.3 cross-mirror enrichment merges voiceovers from HDStudio/Collaps, Kinogo, Rezka Open, and Lordfilm and routes 5000+ dubs directly', async () => {
  const provider = new RezkaProvider('http://hdstudio.org', [
    'http://hdstudio.org',
    'https://kinogo.biz',
    'https://rezka.ac',
    'https://rezka.ai',
  ]);
  provider.fetchCriticReviews = async () => [];
  provider.fetchKinopoiskReviews = async () => [];

  const origFetch = globalThis.fetch;
  let lordfilmStreamCalled = false;
  const collapsTargetsCalled = [];

  provider.fetchCollapsPlayerData = async (target) => {
    const t = String(target);
    if (t.includes('11111')) {
      return {
        isSeries: false,
        translators: [{ id: 1, name: 'Дубляж (Collaps)', premium: false }],
        getEpisodeData: () => ({ hls: 'https://cdn.example/collaps.m3u8', subtitles: [] }),
      };
    }
    if (t.includes('22222')) {
      return {
        isSeries: false,
        translators: [{ id: 1, name: 'HDRezka Studio', premium: false }],
        getEpisodeData: () => ({ hls: 'https://cdn.example/rezka-collaps.m3u8', subtitles: [] }),
      };
    }
    return null;
  };
  provider.fetchKinogoEnrichment = async () => ({
    translators: [{ id: 1, name: 'LostFilm', premium: false }],
    comments: [],
  });
  provider.fetchLordfilmEnrichment = async () => ({
    pageUrl: 'https://lordfilm.org/777-test-2025.html',
    balancerSrc: 'https://kurolesya.link/balancer-api/iframe?movie_id=777',
    translators: [{ id: 1, name: 'RedHeadSound', premium: false, camrip: false }],
    isCamRipOnly: false,
  });
  provider.getCollapsStream = async (target) => {
    const t = String(target);
    collapsTargetsCalled.push(t);
    if (t.includes('22222')) {
      return {
        streams: [{ quality: '1080p', hls: 'https://cdn.example/rezka-collaps.m3u8', mp4: '' }],
        subtitles: [],
      };
    }
    return {
      streams: [{ quality: '1080p', hls: 'https://cdn.example/collaps.m3u8', mp4: '' }],
      subtitles: [],
    };
  };
  provider.getLordfilmStream = async () => {
    lordfilmStreamCalled = true;
    return {
      streams: [{ quality: '1080p', hls: 'https://cdn.example/lordfilm-rhs.m3u8', mp4: '' }],
      subtitles: [],
      sourceName: 'Lordfilm CDN',
    };
  };

  globalThis.fetch = async (url) => {
    const s = String(url);
    if (s === 'http://hdstudio.org/film/test_film/1-1-0-777') {
      return new Response(
        `<html><body>
          <h1>Тестовый фильм</h1>
          <div class="pgs-sinfo_list">Дата выхода: <span>2025-01-10</span></div>
          <iframe src="https://apiplayers.insertunit.ws/embed/kp/11111"></iframe>
        </body></html>`,
        { status: 200 }
      );
    }
    // First Rezka open mirror (rezka.ac) returns a DLE search hit whose detail page fails with 503 -> must fail over to rezka.ai
    if (s.startsWith('https://rezka.ac/?do=search&subaction=search&story=')) {
      return new Response(
        `<div class="b-content__inline_item" data-id="8001">
          <div class="b-content__inline_item-link"><a href="https://rezka.ac/films/8001-test.html">Тестовый фильм</a><div>2025, США</div></div>
        </div>`,
        { status: 200 }
      );
    }
    if (s === 'https://rezka.ac/films/8001-test.html') {
      return new Response('Service Unavailable', { status: 503 });
    }
    // Second Rezka open mirror (rezka.ai) serves DLE /?do=search&subaction=search&story= (while /search/?q= returns 404 in production)
    if (s.startsWith('https://rezka.ai/?do=search&subaction=search&story=')) {
      return new Response(
        `<div class="b-content__inline_item" data-id="9001">
          <div class="b-content__inline_item-link"><a href="https://rezka.ai/films/9001-test.html">Тестовый фильм</a><div>2025, США</div></div>
        </div>`,
        { status: 200 }
      );
    }
    if (s === 'https://rezka.ai/films/9001-test.html') {
      return new Response(
        '<html><body><h1>Тестовый фильм</h1><iframe src="https://api.kinogram.best/embed/movie/22222"></iframe></body></html>',
        { status: 200 }
      );
    }
    return new Response('', { status: 404 });
  };

  try {
    const details = await provider.getDetails('http://hdstudio.org/film/test_film/1-1-0-777');
    const names = details.translators.map((t) => t.name);
    assert.ok(names.includes('Дубляж (Collaps)'), `Expected Collaps dub in ${names}`);
    assert.ok(names.includes('LostFilm'), `Expected Kinogo dub in ${names}`);
    assert.ok(names.includes('HDRezka Studio'), `Expected Rezka Open dub after rezka.ac->rezka.ai failover in ${names}`);
    assert.ok(names.includes('RedHeadSound'), `Expected Lordfilm dub in ${names}`);

    // All merged translator IDs must be strictly unique (no duplicate 3001 collision)
    const ids = details.translators.map((t) => t.id);
    assert.equal(new Set(ids).size, ids.length, `Duplicate translator IDs detected: ${ids}`);

    // Selecting the Lordfilm voiceover (offset 5000+) must go straight to Lordfilm CDN, bypassing Collaps fast-path
    const rhsTr = details.translators.find((t) => t.name === 'RedHeadSound');
    assert.ok(rhsTr && rhsTr.id >= 5000 && rhsTr.id < 6000);
    const stream = await provider.getStream({
      mediaId: details.id,
      translatorId: rhsTr.id,
      translatorName: rhsTr.name,
      title: details.title,
      year: 2025,
    });
    assert.equal(lordfilmStreamCalled, true, 'Must route 5000+ translator directly to Lordfilm CDN');
    assert.equal(collapsTargetsCalled.length, 0, 'Must not hijack 5000+ Lordfilm translator with Collaps fast-path');
    assert.equal(stream.streams[0].hls, 'https://cdn.example/lordfilm-rhs.m3u8');

    // Selecting the cross-mirror Rezka Open voiceover (offset 3000+) must route to rezka.ai's Collaps embed (22222), not hdstudio's (11111)
    const rezkaTr = details.translators.find((t) => t.name === 'HDRezka Studio');
    assert.ok(rezkaTr && rezkaTr.id >= 3000 && rezkaTr.id < 4000);
    const rezkaStream = await provider.getStream({
      mediaId: details.id,
      translatorId: rezkaTr.id,
      translatorName: rezkaTr.name,
      title: details.title,
      year: 2025,
    });
    assert.ok(
      collapsTargetsCalled.some((u) => u.includes('22222')),
      `Expected cross-mirror 3000+ voiceover to query rezka.ai Collaps 22222, got: ${collapsTargetsCalled}`
    );
    assert.equal(rezkaStream.streams[0].hls, 'https://cdn.example/rezka-collaps.m3u8');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v0.33.3 Desktop Electron IPC handlers enforce lowest-ping CHECK_MIRRORS, clean GET_SETTINGS, and strict SET_ACTIVE_MIRROR', async () => {
  const os = require('node:os');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdrezka-ipc-mirrors-'));
  const handlers = new Map();

  const res = esbuild.buildSync({
    entryPoints: [path.join(rootDir, 'src/main/ipc/index.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', '../syncServer', '../main'],
  });
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (id === '../syncServer') {
      return {
        startLanSyncServer: () => {},
        getDesktopSyncStatus: () => ({ state: 'idle', linkedDevices: [] }),
        runDesktopCloudSync: async () => ({ state: 'idle', linkedDevices: [] }),
        runDesktopGoogleDriveSync: async () => ({ state: 'idle', linkedDevices: [] }),
      };
    }
    if (id === '../main') {
      return {
        setBrowserAdBlockEnabled: () => {},
        getBrowserAdBlockStats: () => ({ enabled: true, blockedCount: 0 }),
        consumePendingDeepLink: () => null,
      };
    }
    if (id === 'electron') {
      const appObj = new Proxy(
        {
          name: 'hdrezka-desktop',
          getPath: () => tmpDir,
          getName: () => 'HDREZKA',
          getVersion: () => '0.33.3',
          whenReady: () => new Promise(() => {}),
          commandLine: { appendSwitch: () => {} },
          isPackaged: false,
          requestSingleInstanceLock: () => false,
        },
        {
          get(target, prop) {
            return prop in target ? target[prop] : () => {};
          },
        }
      );
      return {
        app: appObj,
        ipcMain: {
          handle: (ch, fn) => handlers.set(ch, fn),
          on: () => {},
        },
        BrowserWindow: class {
          static getAllWindows() { return []; }
          static fromWebContents() { return null; }
        },
        shell: { openExternal: async () => true },
        session: { defaultSession: { cookies: { get: async () => [], remove: async () => {} } } },
        screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
        net: { fetch: (...args) => globalThis.fetch(...args) },
        webContents: { getAllWebContents: () => [] },
        webFrameMain: {},
      };
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__dirname', '__filename', res.outputFiles[0].text);
  fn(customRequire, mod, mod.exports, path.join(rootDir, 'src/main/ipc'), path.join(rootDir, 'src/main/ipc/index.ts'));
  mod.exports.registerIpcHandlers();

  const { IPC_CHANNELS, ANIME_MIRROR_SEEDS } = loadTs('src/shared/constants/index.ts');
  const checkHandler = handlers.get(IPC_CHANNELS.CHECK_MIRRORS);
  const getSettingsHandler = handlers.get(IPC_CHANNELS.GET_SETTINGS);
  const setActiveHandler = handlers.get(IPC_CHANNELS.SET_ACTIVE_MIRROR);
  assert.ok(checkHandler && getSettingsHandler && setActiveHandler);

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const s = String(url);
    if (s === 'http://hdstudio.org') {
      await new Promise((r) => setTimeout(r, 5));
      return new Response('<div class="item-box">hdstudio ' + 'x'.repeat(300) + '</div>', { status: 200 });
    }
    if (s === 'https://kinogo.biz') {
      await new Promise((r) => setTimeout(r, 40));
      return new Response('<div class="shortstory">kinogo ' + 'x'.repeat(300) + '</div>', { status: 200 });
    }
    if (s === 'https://rezka.ai') {
      await new Promise((r) => setTimeout(r, 85));
      return new Response('<div class="b-content">rezka ' + 'x'.repeat(300) + '</div>', { status: 200 });
    }
    if (s.includes('aniliberty.top')) {
      return new Response(JSON.stringify([{ id: 1, name: { main: 'Anime' } }]), { status: 200 });
    }
    return new Response('Forbidden', { status: 403 });
  };

  try {
    const statuses = await checkHandler({});
    // Anime mirrors pool must remain present in CHECK_MIRRORS output per AGENTS.md
    for (const am of ANIME_MIRROR_SEEDS) {
      assert.ok(statuses.some((st) => st.url === am), `Expected anime mirror ${am} in CHECK_MIRRORS output`);
    }

    // GET_SETTINGS must preserve pruned lowest-ping list without re-injecting dead OPEN_MIRROR_SEEDS (rezka.ac, kinogo.film)
    const settings = await getSettingsHandler({});
    assert.equal(settings.app.activeMirror, 'http://hdstudio.org');
    assert.deepEqual(settings.app.mirrors, ['http://hdstudio.org', 'https://kinogo.biz', 'https://rezka.ai']);

    // SET_ACTIVE_MIRROR must reject non-http schemes, anime mirrors, and broken mirrors
    assert.equal(await setActiveHandler({}, 'file:///C:/Windows/win.ini'), 'http://hdstudio.org');
    assert.equal(await setActiveHandler({}, 'https://aniliberty.top'), 'http://hdstudio.org');
    assert.equal(await setActiveHandler({}, 'https://dead-custom.example'), 'http://hdstudio.org');

    // SET_ACTIVE_MIRROR must normalize case/trailing slash and accept working mirror without duplicating
    assert.equal(await setActiveHandler({}, 'HTTPS://KINOGO.BIZ/'), 'https://kinogo.biz');
    const afterSwitch = await getSettingsHandler({});
    assert.equal(afterSwitch.app.activeMirror, 'https://kinogo.biz');
    assert.equal(afterSwitch.app.mirrors.filter((m) => m.toLowerCase() === 'https://kinogo.biz').length, 1);

    // When ALL mirrors go offline, CHECK_MIRRORS keeps fallback list and activeMirror consistent without crashing
    globalThis.fetch = async () => new Response('Unavailable', { status: 503 });
    const offlineStatuses = await checkHandler({});
    assert.ok(offlineStatuses.length > 0);
    const offlineSettings = await getSettingsHandler({});
    assert.ok(offlineSettings.app.mirrors.includes(offlineSettings.app.activeMirror));
  } finally {
    globalThis.fetch = origFetch;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
});

test('v0.33.3 Desktop startup, SettingsPage, and useSettingsStore preserve pruned lowest-ping mirrors while keeping anime pool visible', () => {
  const mainSrc = fs.readFileSync(path.join(rootDir, 'src/main/main.ts'), 'utf8');
  const ipcSrc = fs.readFileSync(path.join(rootDir, 'src/main/ipc/index.ts'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/SettingsPage.tsx'), 'utf8');
  const storeSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/stores/useSettingsStore.ts'), 'utf8');

  assert.doesNotMatch(mainSrc, /const finalMirrors = Array\.from\(new Set\(\[\.\.\.OPEN_MIRROR_SEEDS, \.\.\.baseMirrors\]\)\);/);
  assert.match(ipcSrc, /sortWorkingMirrorsByLatency/);
  assert.match(ipcSrc, /const nextActive = sortedClean\[0\]\.url;/);
  assert.match(ipcSrc, /IPC_CHANNELS\.SET_ACTIVE_MIRROR,\s*async\s*\(_, mirror: string\)/);
  assert.doesNotMatch(ipcSrc, /const seeded = Array\.from\(new Set\(\[\.\.\.OPEN_MIRROR_SEEDS, \.\.\.cleaned\]\)\);/);

  assert.match(settingsSrc, /workingMainMirrors/);
  assert.match(settingsSrc, /handleSelectMainMirror/);
  assert.match(settingsSrc, /ANIME_MIRROR_SEEDS/);
  assert.match(storeSrc, /const applied = await window\.api\.setActiveMirror\(cleanUrl\)/);
});
