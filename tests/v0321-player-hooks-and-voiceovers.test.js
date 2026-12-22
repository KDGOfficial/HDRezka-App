const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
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
          getVersion: () => '0.32.1',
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

const { APP_VERSION } = loadTs('src/shared/constants/index.ts');

test('v0.32.1 VideoPlayer and DetailsPage have NO React hooks after early return (prevents React error #310)', () => {
  assert.equal(APP_VERSION, '0.32.1');

  const hookCallRe = /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Context|Reducer)\s*\(/;

  const vpSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const vpSplit = vpSrc.split('if (!isOpen) return null;');
  assert.equal(vpSplit.length, 2, 'VideoPlayer.tsx must have exactly one "if (!isOpen) return null;" guard');
  assert.equal(
    hookCallRe.test(vpSplit[1]),
    false,
    'VideoPlayer.tsx must never call any React hook after "if (!isOpen) return null;"'
  );

  const dpSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const dpSplit = dpSrc.split('if (!details) return null;');
  assert.equal(dpSplit.length, 2, 'DetailsPage.tsx must have exactly one "if (!details) return null;" guard');
  assert.equal(
    hookCallRe.test(dpSplit[1]),
    false,
    'DetailsPage.tsx must never call any React hook after "if (!details) return null;"'
  );
});

test('v0.32.1 appFetch falls back to globalThis.fetch when electron.net.fetch fails with 403/503 or throws', async () => {
  const prevFetch = global.fetch;
  const prevGlobalRequire = globalThis.require;
  let netCalls = 0;
  let nodeCalls = 0;
  try {
    global.fetch = async () => {
      nodeCalls++;
      return new Response('ok-from-node', { status: 200 });
    };
    const mockElectron = {
      app: { getPath: () => require('node:os').tmpdir(), getVersion: () => '0.32.1' },
      net: {
        fetch: async () => {
          netCalls++;
          if (netCalls === 1) return new Response('forbidden', { status: 403 });
          throw new Error('net::ERR_FAILED');
        },
      },
    };
    globalThis.require = (id) => (id === 'electron' ? mockElectron : require(id));
    const mockProcess = Object.create(process, {
      versions: { value: { ...process.versions, electron: '34.2.0' }, configurable: true },
    });

    const { appFetch } = loadTs('src/core/providers/rezka/provider.ts', mockElectron, mockProcess);

    const r1 = await appFetch('https://bd.shizahd.pro/iframe/123');
    assert.equal(r1.status, 200);
    assert.equal(await r1.text(), 'ok-from-node');

    const r2 = await appFetch('https://lordfilm.org/2170.html');
    assert.equal(r2.status, 200);
    assert.equal(await r2.text(), 'ok-from-node');
    assert.equal(netCalls, 2);
    assert.equal(nodeCalls, 2);
  } finally {
    global.fetch = prevFetch;
    if (prevGlobalRequire === undefined) delete globalThis.require;
    else globalThis.require = prevGlobalRequire;
  }
});
