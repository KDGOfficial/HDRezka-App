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
          getVersion: () => '0.22.2',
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

const { handleFullscreenEscapeInput } = loadTs('src/main/window.ts');
const { APP_VERSION } = loadTs('src/shared/constants/index.ts');

test('v0.22.2 handleFullscreenEscapeInput exits fullscreen and swallows Escape only when fullscreen', () => {
  assert.equal(APP_VERSION, '0.22.2');

  let prevented = 0;
  let fullScreenArgs = [];
  const fsWin = {
    isDestroyed: () => false,
    isFullScreen: () => true,
    setFullScreen: (flag) => fullScreenArgs.push(flag),
  };

  // Plain Escape keyDown in fullscreen -> preventDefault + setFullScreen(false)
  const handled = handleFullscreenEscapeInput(
    fsWin,
    { preventDefault: () => { prevented += 1; } },
    { type: 'keyDown', code: 'Escape', control: false, alt: false, shift: false, meta: false, isAutoRepeat: false },
  );
  assert.equal(handled, true);
  assert.equal(prevented, 1);
  assert.deepEqual(fullScreenArgs, [false]);

  // Auto-repeat Escape in fullscreen -> preventDefault, but do not call setFullScreen(false) again
  fullScreenArgs = [];
  const handledRepeat = handleFullscreenEscapeInput(
    fsWin,
    { preventDefault: () => { prevented += 1; } },
    { type: 'keyDown', code: 'Escape', control: false, alt: false, shift: false, meta: false, isAutoRepeat: true },
  );
  assert.equal(handledRepeat, true);
  assert.equal(prevented, 2);
  assert.deepEqual(fullScreenArgs, []);

  // Not fullscreen -> returns false, no preventDefault, no setFullScreen
  const nonFsWin = {
    isDestroyed: () => false,
    isFullScreen: () => false,
    setFullScreen: (flag) => fullScreenArgs.push(flag),
  };
  assert.equal(
    handleFullscreenEscapeInput(
      nonFsWin,
      { preventDefault: () => { prevented += 1; } },
      { type: 'keyDown', code: 'Escape' },
    ),
    false,
  );
  assert.equal(prevented, 2);

  // With modifiers -> returns false
  assert.equal(
    handleFullscreenEscapeInput(
      fsWin,
      { preventDefault: () => { prevented += 1; } },
      { type: 'keyDown', code: 'Escape', shift: true },
    ),
    false,
  );
  assert.equal(
    handleFullscreenEscapeInput(
      fsWin,
      { preventDefault: () => { prevented += 1; } },
      { type: 'keyDown', code: 'Escape', control: true },
    ),
    false,
  );

  // Non-Escape or keyUp -> returns false
  assert.equal(
    handleFullscreenEscapeInput(
      fsWin,
      { preventDefault: () => { prevented += 1; } },
      { type: 'keyDown', code: 'Space' },
    ),
    false,
  );
  assert.equal(
    handleFullscreenEscapeInput(
      fsWin,
      { preventDefault: () => { prevented += 1; } },
      { type: 'keyUp', code: 'Escape' },
    ),
    false,
  );
  assert.equal(prevented, 2);
});

test('v0.22.2 main process, VideoPlayer, and TrailerModal guard Escape against fullscreen-exit race', () => {
  const windowSrc = fs.readFileSync(path.join(rootDir, 'src/main/window.ts'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(rootDir, 'src/main/main.ts'), 'utf8');
  const vpSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const trailerSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/TrailerModal.tsx'), 'utf8');

  assert.match(windowSrc, /mainWindow\.webContents\.on\('before-input-event'/);
  assert.match(windowSrc, /handleFullscreenEscapeInput\(mainWindow,\s*event,\s*input\)/);
  assert.match(mainSrc, /if\s*\(handleFullscreenEscapeInput\(getMainWindow\(\),\s*_event,\s*input\)\)\s*return;/);

  assert.match(vpSrc, /lastFullscreenExitAtRef/);
  assert.match(vpSrc, /if\s*\(e\.repeat\)\s*return;/);
  assert.match(vpSrc, /if\s*\(document\.fullscreenElement\s*\|\|\s*isFullscreenRef\.current\)/);
  assert.match(vpSrc, /Date\.now\(\)\s*-\s*lastFullscreenExitAtRef\.current\s*<\s*400/);

  assert.match(trailerSrc, /lastFullscreenExitAtRef/);
  assert.match(trailerSrc, /if\s*\(e\.repeat\)\s*return;/);
  assert.match(trailerSrc, /if\s*\(document\.fullscreenElement\s*\|\|\s*isFullscreenRef\.current\)/);
  assert.match(trailerSrc, /Date\.now\(\)\s*-\s*lastFullscreenExitAtRef\.current\s*<\s*400/);
});
