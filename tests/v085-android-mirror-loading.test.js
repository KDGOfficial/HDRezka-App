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
          getVersion: () => '0.16.1',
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

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

test('v0.8.5 unwrapCapacitorProxyUrl extracts real target URL and createTimeoutSignal works without AbortSignal.timeout', async () => {
  const { unwrapCapacitorProxyUrl, createTimeoutSignal } = loadTs('src/core/providers/rezka/provider.ts');

  assert.equal(
    unwrapCapacitorProxyUrl('https://localhost/_capacitor_http_interceptor_?u=https%3A%2F%2Frezka.ac%2Ffilms%2F1.html'),
    'https://rezka.ac/films/1.html'
  );
  assert.equal(unwrapCapacitorProxyUrl('https://cdn.example.com/hls/master.m3u8'), 'https://cdn.example.com/hls/master.m3u8');
  assert.equal(unwrapCapacitorProxyUrl(''), '');

  const origTimeout = AbortSignal.timeout;
  try {
    AbortSignal.timeout = undefined;
    const sig = createTimeoutSignal(500);
    assert.equal(sig.aborted, false);
    assert.equal(sig.__timeoutMs, 500);
    await new Promise((r) => setTimeout(r, 560));
    assert.equal(sig.aborted, true);
  } finally {
    AbortSignal.timeout = origTimeout;
  }
});

test('v0.8.5 appFetch on Capacitor Android calls CapacitorHttp.request directly with timeouts, redirects, real URL, and AbortSignal', async () => {
  const { appFetch, createTimeoutSignal } = loadTs('src/core/providers/rezka/provider.ts');
  const prevWin = global.window;
  const calls = [];

  try {
    global.window = {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          CapacitorHttp: {
            request: async (opts) => {
              calls.push(opts);
              if (opts.url.includes('/redirect-me')) {
                return {
                  status: 302,
                  headers: { Location: 'https://final.example.org/home', '': 'bad', null: 'HTTP/1.1 302' },
                  url: opts.url,
                  data: '',
                };
              }
              if (opts.url.includes('/hang-post')) {
                return new Promise(() => {});
              }
              if (opts.url.includes('/json-api')) {
                return {
                  status: 200,
                  headers: { 'Content-Type': 'application/json; charset=utf-8' },
                  url: opts.url,
                  data: { ok: true, items: [1, 2] },
                };
              }
              if (opts.url.includes('/empty-204')) {
                return {
                  status: 204,
                  headers: {},
                  url: opts.url,
                  data: '',
                };
              }
              return {
                status: 200,
                headers: { 'Content-Type': 'text/html' },
                url: opts.url,
                data: '<html>ok</html>',
              };
            },
          },
        },
      },
    };

    // 1. Cross-protocol redirect + invalid header filtering + real res.url
    const r1 = await appFetch('http://start.example.org/redirect-me', {
      signal: createTimeoutSignal(7500),
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.url, 'https://final.example.org/home');
    assert.equal(await r1.text(), '<html>ok</html>');
    assert.equal(calls[0].connectTimeout, 7500);
    assert.equal(calls[0].readTimeout, 7500);

    // 2. JSON object payload from CapacitorHttp.parseJSON works with both .json() and .text()
    const r2 = await appFetch('https://api.example.org/json-api');
    assert.deepEqual(await r2.json(), { ok: true, items: [1, 2] });

    // 3. 204 No Content constructs empty Response cleanly
    const r3 = await appFetch('https://api.example.org/empty-204');
    assert.equal(r3.status, 204);
    assert.equal(await r3.text(), '');

    // 4. POST honors AbortSignal immediately instead of hanging forever
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    await assert.rejects(
      () =>
        appFetch('https://api.example.org/hang-post', {
          method: 'POST',
          body: new URLSearchParams({ q: 'test' }),
          signal: controller.signal,
        }),
      (err) => err?.name === 'AbortError'
    );
    const postCall = calls.find((c) => c.url.includes('/hang-post'));
    assert.equal(postCall.method, 'POST');
    assert.equal(postCall.data, 'q=test');
    assert.ok(postCall.connectTimeout > 0 && postCall.readTimeout > 0);
  } finally {
    global.window = prevWin;
  }
});

test('v0.8.5 RezkaProvider.findOnlineMirrors never adds https://localhost from Capacitor interceptor URLs', async () => {
  const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const prevFetch = global.fetch;

  try {
    global.fetch = async (url) => {
      const u = String(url);
      if (u.includes('rezka.ai')) {
        const res = new Response('<div class="b-content">ok</div>' + 'x'.repeat(250), { status: 200 });
        Object.defineProperty(res, 'url', {
          value: 'https://localhost/_capacitor_http_interceptor_?u=' + encodeURIComponent('https://rezka.ai/'),
        });
        return res;
      }
      if (u.includes('kinogo.film')) {
        const res = new Response('<div class="shortStory">ok</div>' + 'x'.repeat(250), { status: 200 });
        Object.defineProperty(res, 'url', { value: 'https://localhost/_capacitor_http_interceptor_?u=bad' });
        return res;
      }
      return new Response('unavailable', { status: 503 });
    };

    const provider = new RezkaProvider('https://dead.example.com', ['https://dead.example.com'], 2000);
    const result = await provider.findOnlineMirrors();

    assert.ok(!result.all.some((m) => m.includes('localhost')), 'localhost must never enter mirrors list');
    assert.ok(result.all.includes('https://rezka.ai'), 'unwrapped working mirror must be added');
  } finally {
    global.fetch = prevFetch;
  }
});

test('v0.8.5 mobileApi findOnlineMirrors & checkMirrors persist working activeMirror and purge stale localhost', async () => {
  const prevWin = global.window;
  const prevDoc = global.document;
  const prevLocalStorage = global.localStorage;
  const prevFetch = global.fetch;

  try {
    const storage = createMemoryStorage();
    // Seed corrupted v0.8.4 storage with localhost and a dead activeMirror
    storage.setItem(
      'hdrezka_mobile_db_v1',
      JSON.stringify({
        settings: {
          app: {
            activeMirror: 'https://localhost',
            mirrors: ['https://localhost', 'https://dead-mirror.example'],
          },
        },
      })
    );

    global.localStorage = storage;
    global.window = { innerWidth: 412, innerHeight: 915 };
    global.document = { documentElement: { dataset: {}, classList: { add: () => {} } } };
    global.fetch = async (url) => {
      const u = String(url);
      if (u.startsWith('https://kinogo.film')) {
        return new Response('<div class="shortStory">Kinogo</div>' + 'a'.repeat(300), { status: 200 });
      }
      if (u.startsWith('https://aniliberty.top')) {
        return new Response(JSON.stringify([{ id: 1, name: { main: 'Anime Test Release' } }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('Making sure you are not a bot anubis_challenge' + 'x'.repeat(300), { status: 200 });
    };

    const { createMobileApi } = loadTs('src/mobile/mobileApi.ts');
    const api = createMobileApi();

    const initialSettings = await api.getSettings();
    assert.notEqual(initialSettings.app.activeMirror, 'https://localhost');
    assert.ok(!initialSettings.app.mirrors.includes('https://localhost'));

    const found = await api.findOnlineMirrors();
    assert.ok(found.all.includes('https://kinogo.film'));

    const afterFind = await api.getSettings();
    assert.equal(afterFind.app.activeMirror, 'https://kinogo.film');
    assert.deepEqual(afterFind.app.mirrors, ['https://kinogo.film']);

    const statuses = await api.checkMirrors();
    assert.ok(statuses.some((s) => s.url === 'https://kinogo.film' && s.isAvailable && !s.needsVerification));
    assert.ok(statuses.some((s) => s.url === 'https://aniliberty.top' && s.isAvailable));
  } finally {
    global.window = prevWin;
    global.document = prevDoc;
    global.localStorage = prevLocalStorage;
    global.fetch = prevFetch;
  }
});

test('v0.8.5 HomePage recovery, CatalogPage mirror reload, StreamProxyServer URL resolution, and nativePromise fallback are intact', async () => {
  const homeSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/HomePage.tsx'), 'utf8');
  assert.match(homeSrc, /wasFindingMirrorsRef/);
  assert.match(homeSrc, /pendingMirrorRecoveryRef/);
  assert.match(homeSrc, /if \(!loading && isEmpty\)/);
  assert.match(homeSrc, /\[isFindingMirrors,\s*loading\]/);

  const catalogSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/CatalogPage.tsx'), 'utf8');
  assert.match(catalogSrc, /activeMirror/);

  const proxyServer = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/StreamProxyServer.java'),
    'utf8'
  );
  assert.match(proxyServer, /new URL\(new URL\(currentUrl\), location\)\.toString\(\)/);
  assert.match(proxyServer, /new URL\(baseUrl, raw\)\.toString\(\)/);
  assert.match(proxyServer, /currentUrl\.toLowerCase\(Locale\.ROOT\)\.contains\("\.m3u8"\)/);

  const mobileApiSrc = fs.readFileSync(path.join(rootDir, 'src/mobile/mobileApi.ts'), 'utf8');
  assert.match(mobileApiSrc, /\(AbortSignal as any\)\.timeout/);

  // Verify nativePromise fallback (when Plugins.CapacitorHttp is absent), null JSON body, default Content-Type on string POST, and late rejection suppression
  const { appFetch, RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const prevWin = global.window;
  const nativeCalls = [];

  try {
    global.window = {
      Capacitor: {
        isNativePlatform: () => true,
        nativePromise: async (plugin, method, opts) => {
          nativeCalls.push({ plugin, method, opts });
          if (opts.url.includes('/json-null')) {
            return { status: 200, headers: { 'Content-Type': 'application/json' }, url: opts.url, data: null };
          }
          if (opts.url.includes('/late-fail')) {
            return new Promise((_, reject) => setTimeout(() => reject(new Error('late socket error')), 40));
          }
          return { status: 200, headers: { 'Content-Type': 'text/plain' }, url: opts.url, data: 'ok' };
        },
      },
    };

    const nullRes = await appFetch('https://api.example.org/json-null');
    assert.equal(await nullRes.json(), null);

    const postPlain = await appFetch('https://api.example.org/post-plain', {
      method: 'POST',
      body: 'raw-body',
    });
    assert.equal(await postPlain.text(), 'ok');
    const plainCall = nativeCalls.find((c) => c.opts.url.includes('/post-plain'));
    assert.equal(plainCall.opts.headers['Content-Type'], 'text/plain; charset=UTF-8');

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 10);
    await assert.rejects(
      () => appFetch('https://api.example.org/late-fail', { signal: controller.signal }),
      (err) => err?.name === 'AbortError'
    );
    await new Promise((r) => setTimeout(r, 60));

    // Verify getHomeSections recovers via parallel fallback when activeMirror fails
    global.window = prevWin;
    const prevFetch = global.fetch;
    try {
      global.fetch = async (url) => {
        const u = String(url);
        if (u.startsWith('https://dead-active.example')) {
          throw new Error('ECONNREFUSED');
        }
        if (u.startsWith('https://kinogo.film')) {
          return new Response(
            '<div class="shortStory"><div class="hTitle"><h2><a href="https://kinogo.film/101-test.html">Тест Фильм (2025)</a></h2></div><div class="sPoster"><img src="/poster.jpg"></div></div>',
            { status: 200 }
          );
        }
        return new Response('down', { status: 503 });
      };
      const provider = new RezkaProvider('https://dead-active.example', ['https://dead-active.example'], 1500);
      const home = await provider.getHomeSections();
      assert.ok(home.popular.length > 0 && home.popular[0].title === 'Тест Фильм');
    } finally {
      global.fetch = prevFetch;
    }
  } finally {
    global.window = prevWin;
  }
});

test('v0.10.7 CatalogPage resets scroll to top on pagination', () => {
  const catalogSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/pages/CatalogPage.tsx'), 'utf8');
  assert.match(catalogSrc, /scrollCatalogToTop/);
  assert.match(catalogSrc, /\[data-main-scroll\]/);
  assert.match(catalogSrc, /scrollTo\(\{\s*top:\s*0,\s*behavior:\s*'instant'/);
  assert.match(catalogSrc, /handlePageChange\(Math\.max\(1,\s*page\s*-\s*1\)\)/);
  assert.match(catalogSrc, /handlePageChange\(page\s*\+\s*1\)/);
  assert.match(catalogSrc, /pendingScrollResetRef\.current/);
});
