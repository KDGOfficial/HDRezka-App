const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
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
          getVersion: () => '0.10.5',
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

test('v0.8.4 wrapStreamUrlForAndroidProxy wraps http/https URLs and skips non-HTTP or already-proxied URLs', () => {
  const { wrapStreamUrlForAndroidProxy } = loadTs('src/mobile/streamProxy.ts');
  const proxy = 'http://127.0.0.1:45678';

  assert.equal(wrapStreamUrlForAndroidProxy('', proxy, 'https://rezka.ac'), '');
  assert.equal(wrapStreamUrlForAndroidProxy('blob:https://localhost/abc', proxy, 'https://rezka.ac'), 'blob:https://localhost/abc');
  assert.equal(wrapStreamUrlForAndroidProxy('data:text/plain;base64,QQ==', proxy, 'https://rezka.ac'), 'data:text/plain;base64,QQ==');
  assert.equal(wrapStreamUrlForAndroidProxy('https://cdn.example.com/master.m3u8', null), 'https://cdn.example.com/master.m3u8');

  const wrapped = wrapStreamUrlForAndroidProxy('https://cdn.example.com/v/1080p.m3u8?token=a&b=1', proxy, 'https://rezka.ac');
  assert.equal(
    wrapped,
    'http://127.0.0.1:45678/proxy?url=https%3A%2F%2Fcdn.example.com%2Fv%2F1080p.m3u8%3Ftoken%3Da%26b%3D1&mirror=https%3A%2F%2Frezka.ac'
  );
  // Idempotent if already wrapped
  assert.equal(wrapStreamUrlForAndroidProxy(wrapped, proxy, 'https://rezka.ac'), wrapped);
});

test('v0.8.4 createNativeWebFetchHlsLoader uses CapacitorWebFetch, sends Range headers, handles errors & abort', async () => {
  const { createNativeWebFetchHlsLoader } = loadTs('src/mobile/streamProxy.ts');
  const prevWin = global.window;
  const requests = [];

  try {
    global.window = {
      CapacitorWebFetch: async (url, init) => {
        requests.push({ url, init });
        if (String(url).includes('fail-403')) {
          return new Response('Forbidden', { status: 403, statusText: 'Forbidden' });
        }
        if (String(url).includes('seg.ts')) {
          const buf = new Uint8Array([1, 2, 3, 4]).buffer;
          return new Response(buf, {
            status: 206,
            headers: { 'content-type': 'video/mp2t', 'content-length': '4' },
          });
        }
        if (String(url).includes('hang')) {
          return new Promise((_, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
          });
        }
        return new Response('#EXTM3U\n#EXT-X-ENDLIST\n', {
          status: 200,
          headers: { 'content-type': 'application/vnd.apple.mpegurl', age: '12' },
        });
      },
    };

    const LoaderCls = createNativeWebFetchHlsLoader();
    const config = {
      timeout: 5000,
      maxRetry: 1,
      retryDelay: 100,
      maxRetryDelay: 1000,
      loadPolicy: { maxTimeToFirstByteMs: 5000, maxLoadTimeMs: 5000, timeoutRetry: null, errorRetry: null },
    };

    // 1. Text manifest fetch (no Range header when rangeEnd is 0)
    await new Promise((resolve, reject) => {
      const loader = new LoaderCls(config);
      loader.load(
        { url: 'http://127.0.0.1:45678/proxy?url=master.m3u8', responseType: 'text', type: 'manifest', rangeStart: 0, rangeEnd: 0 },
        config,
        {
          onSuccess: (resp, stats) => {
            try {
              assert.match(String(resp.data), /#EXTM3U/);
              assert.equal(loader.getCacheAge(), 12);
              assert.equal(stats.loaded > 0, true);
              assert.equal(requests[0].init.headers.get('Range'), null);
              resolve();
            } catch (e) {
              reject(e);
            }
          },
          onError: (err) => reject(new Error(err.text)),
          onTimeout: () => reject(new Error('unexpected timeout')),
        }
      );
    });

    // 2. Binary segment fetch with byte Range
    await new Promise((resolve, reject) => {
      const loader = new LoaderCls(config);
      loader.load(
        { url: 'http://127.0.0.1:45678/proxy?url=seg.ts', responseType: 'arraybuffer', type: 'media-fragment', rangeStart: 100, rangeEnd: 104 },
        config,
        {
          onSuccess: (resp, stats) => {
            try {
              assert.ok(resp.data instanceof ArrayBuffer);
              assert.equal(resp.data.byteLength, 4);
              assert.equal(stats.total, 4);
              assert.equal(requests[1].init.headers.get('Range'), 'bytes=100-103');
              resolve();
            } catch (e) {
              reject(e);
            }
          },
          onError: (err) => reject(new Error(err.text)),
          onTimeout: () => reject(new Error('unexpected timeout')),
        }
      );
    });

    // 3. HTTP 403 error propagation
    await new Promise((resolve, reject) => {
      const loader = new LoaderCls(config);
      loader.load(
        { url: 'http://127.0.0.1:45678/proxy?url=fail-403', responseType: 'text', type: 'level' },
        config,
        {
          onSuccess: () => reject(new Error('expected error')),
          onError: (err) => {
            assert.equal(err.code, 403);
            resolve();
          },
          onTimeout: () => reject(new Error('unexpected timeout')),
        }
      );
    });

    // 4. Abort propagation
    await new Promise((resolve, reject) => {
      const loader = new LoaderCls(config);
      loader.load(
        { url: 'http://127.0.0.1:45678/proxy?url=hang', responseType: 'arraybuffer', type: 'media-fragment' },
        config,
        {
          onSuccess: () => reject(new Error('expected abort')),
          onError: (err) => reject(new Error(`unexpected error: ${err.text}`)),
          onTimeout: () => reject(new Error('unexpected timeout')),
          onAbort: (stats) => {
            assert.equal(stats.aborted, true);
            resolve();
          },
        }
      );
      setTimeout(() => loader.abort(), 15);
    });
  } finally {
    global.window = prevWin;
  }
});

test('v0.8.4 bridgeFetch prefers CapacitorWebFetch on Capacitor native, falls back on network error, and rethrows AbortError', async () => {
  const { bridgeFetch } = loadTs('src/renderer/stores/useAudioBridgeStore.ts');
  const prevWin = global.window;
  const prevFetch = global.fetch;

  try {
    let webCalls = 0;
    let fallbackCalls = 0;

    global.window = {
      Capacitor: { isNativePlatform: () => true },
      CapacitorWebFetch: async (url) => {
        webCalls++;
        if (String(url).includes('fail-web')) {
          throw new TypeError('Failed to fetch');
        }
        if (String(url).includes('abort-web')) {
          const err = new Error('The user aborted a request.');
          err.name = 'AbortError';
          throw err;
        }
        return new Response(JSON.stringify({ ok: true, via: 'web' }), { status: 200 });
      },
    };
    global.fetch = async () => {
      fallbackCalls++;
      return new Response(JSON.stringify({ ok: true, via: 'fallback' }), { status: 200 });
    };

    const r1 = await bridgeFetch('http://192.168.1.10:38472/api/audio/presence', { method: 'POST' });
    assert.deepEqual(await r1.json(), { ok: true, via: 'web' });
    assert.equal(webCalls, 1);
    assert.equal(fallbackCalls, 0);

    const r2 = await bridgeFetch('http://192.168.1.10:38472/api/audio/fail-web', { method: 'GET' });
    assert.deepEqual(await r2.json(), { ok: true, via: 'fallback' });
    assert.equal(webCalls, 2);
    assert.equal(fallbackCalls, 1);

    await assert.rejects(
      () => bridgeFetch('http://192.168.1.10:38472/api/audio/abort-web', { method: 'GET' }),
      (err) => err?.name === 'AbortError'
    );
    assert.equal(fallbackCalls, 1);
  } finally {
    global.window = prevWin;
    global.fetch = prevFetch;
  }
});

test('v0.8.4 PC LAN SyncServer responds with Access-Control-Allow-Private-Network: true for Android WebView', async () => {
  const { AppDatabase } = loadTs('src/main/database/index.ts');
  const { startLanSyncServer, stopLanSyncServer } = loadTs('src/main/syncServer.ts');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdrezka-pna-'));
  let db = null;
  let port = 0;

  try {
    db = AppDatabase.createIsolatedForTesting(tmpDir);
    // Pick free ephemeral port
    port = await new Promise((resolve) => {
      const s = http.createServer();
      s.listen(0, '127.0.0.1', () => {
        const p = s.address().port;
        s.close(() => resolve(p));
      });
    });
    db.saveSettings({
      sync: {
        lanServerEnabled: true,
        lanServerPort: port,
        lanPin: '123456',
      },
    });
    startLanSyncServer(db);

    const preflightRes = await fetch(`http://127.0.0.1:${port}/api/audio/presence`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://localhost',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    assert.equal(preflightRes.status, 204);
    assert.equal(preflightRes.headers.get('access-control-allow-origin'), '*');
    assert.equal(preflightRes.headers.get('access-control-allow-private-network'), 'true');

    const pingRes = await fetch(`http://127.0.0.1:${port}/api/ping`);
    assert.equal(pingRes.status, 200);
    assert.equal(pingRes.headers.get('access-control-allow-private-network'), 'true');
  } finally {
    stopLanSyncServer();
    try {
      db?.close();
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v0.8.4 Android native proxy, WebView media settings, and VideoPlayer wiring are in place', () => {
  const mainActivity = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/MainActivity.java'),
    'utf8'
  );
  const proxyPlugin = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/StreamProxyPlugin.java'),
    'utf8'
  );
  const proxyServer = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/StreamProxyServer.java'),
    'utf8'
  );
  const videoPlayer = fs.readFileSync(
    path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'),
    'utf8'
  );
  const appTsx = fs.readFileSync(
    path.join(rootDir, 'src/renderer/App.tsx'),
    'utf8'
  );

  assert.match(mainActivity, /registerPlugin\(StreamProxyPlugin\.class\)/);
  assert.match(mainActivity, /setMediaPlaybackRequiresUserGesture\(false\)/);
  assert.match(mainActivity, /MIXED_CONTENT_ALWAYS_ALLOW/);
  assert.match(mainActivity, /StreamProxyServer\.getInstance\(\)\.stop\(\)/);

  assert.match(proxyPlugin, /@CapacitorPlugin\(name = "StreamProxy"\)/);
  assert.match(proxyPlugin, /public void getBaseUrl\(PluginCall call\)/);

  assert.match(proxyServer, /Access-Control-Allow-Origin: \*/);
  assert.match(proxyServer, /Access-Control-Allow-Private-Network: true/);
  assert.match(proxyServer, /rewriteHlsPlaylist/);
  assert.match(proxyServer, /"Range"/);
  assert.match(proxyServer, /"\/proxy"/);

  assert.match(videoPlayer, /crossOrigin=\{isElectronPlatform\(\) \? undefined : 'anonymous'\}/);
  assert.match(videoPlayer, /createNativeWebFetchHlsLoader/);
  assert.match(videoPlayer, /getAndroidStreamProxyBaseUrl/);
  assert.match(videoPlayer, /wrapStreamUrlForAndroidProxy/);

  assert.match(appTsx, /touchstart/);
  assert.match(appTsx, /unlockReceiverAudio/);
});
