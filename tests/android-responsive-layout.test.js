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
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', '__dirname', '__filename', res.outputFiles[0].text);
  fn(require, mod, mod.exports, path.dirname(fullPath), fullPath);
  return mod.exports;
}

function withMockEnv(env, fn) {
  const prevWindow = global.window;
  const prevNavigator = Object.getOwnPropertyDescriptor(global, 'navigator');
  try {
    global.window = env.window;
    if ('navigator' in env) {
      Object.defineProperty(global, 'navigator', {
        value: env.navigator,
        configurable: true,
        writable: true,
      });
    }
    return fn();
  } finally {
    if (prevWindow === undefined) delete global.window;
    else global.window = prevWindow;
    if (prevNavigator) {
      Object.defineProperty(global, 'navigator', prevNavigator);
    }
  }
}

test('getLayoutMode classifies Android phones (portrait & landscape), tablets, foldables, and Electron desktop accurately', () => {
  const { getLayoutMode, isMobileUI } = loadTs('src/shared/platform.ts');

  // 1. Electron desktop ALWAYS stays 'desktop', even in a tiny PiP window
  withMockEnv(
    {
      window: { innerWidth: 420, innerHeight: 240, api: {} },
      navigator: { userAgent: 'Mozilla/5.0 Electron/34.2.0' },
    },
    () => {
      assert.equal(getLayoutMode(), 'desktop');
      assert.equal(getLayoutMode(360, 640), 'desktop');
      assert.equal(isMobileUI(), false);
    }
  );

  // 2. Android Capacitor phone & tablet viewports
  const androidCap = { isNativePlatform: () => true, getPlatform: () => 'android' };

  withMockEnv(
    {
      window: { innerWidth: 360, innerHeight: 800, Capacitor: androidCap, __hdrezkaMobileBridge: true, api: {} },
      navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
    },
    () => {
      // Portrait phones
      assert.equal(getLayoutMode(320, 568), 'phone');
      assert.equal(getLayoutMode(360, 800), 'phone');
      assert.equal(getLayoutMode(412, 915), 'phone');
      // Landscape phones (wide width, short height < 600 -> stays 'phone')
      assert.equal(getLayoutMode(800, 360), 'phone');
      assert.equal(getLayoutMode(915, 412), 'phone');
      assert.equal(getLayoutMode(844, 390), 'phone');

      // 7"-12" Android tablets (portrait & landscape) and unfolded foldables
      assert.equal(getLayoutMode(600, 960), 'tablet');
      assert.equal(getLayoutMode(674, 841), 'tablet');
      assert.equal(getLayoutMode(768, 1024), 'tablet');
      assert.equal(getLayoutMode(800, 1280), 'tablet');
      assert.equal(getLayoutMode(1280, 800), 'tablet');

      // Missing/invalid height falls back to width >= 768
      assert.equal(getLayoutMode(768, 0), 'tablet');
      assert.equal(getLayoutMode(500, 0), 'phone');
      assert.equal(getLayoutMode(768, NaN), 'tablet');
    }
  );

  // 3. Zero-width fallback: Android defaults to 'phone', non-Android web defaults to 'desktop'
  withMockEnv(
    {
      window: { innerWidth: 0, innerHeight: 0, Capacitor: androidCap },
      navigator: { userAgent: 'Android' },
    },
    () => {
      assert.equal(getLayoutMode(), 'phone');
    }
  );

  withMockEnv(
    {
      window: { innerWidth: 0, innerHeight: 0 },
      navigator: { userAgent: 'Mozilla/5.0' },
    },
    () => {
      assert.equal(getLayoutMode(), 'desktop');
    }
  );
});

test('resolveResponsiveLayoutMode preserves tablet mode when soft keyboard shrinks height, but adapts to split-screen', () => {
  const { resolveResponsiveLayoutMode } = loadTs('src/shared/platform.ts');
  const androidCap = { isNativePlatform: () => true, getPlatform: () => 'android' };

  withMockEnv(
    {
      window: { innerWidth: 1280, innerHeight: 380, Capacitor: androidCap, __hdrezkaMobileBridge: true, api: {} },
      navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
    },
    () => {
      // Landscape tablet (1280x800 -> 1280x380) with search input focused: must NOT drop to phone
      assert.equal(resolveResponsiveLayoutMode('tablet', 1280, 380, 1280, true), 'tablet');
      // Portrait tablet (600x960 -> 600x520) with input focused: must NOT drop to phone
      assert.equal(resolveResponsiveLayoutMode('tablet', 600, 520, 600, true), 'tablet');
      // Split-screen width shrink (1280 -> 480) even with input focused: SHOULD switch to phone
      assert.equal(resolveResponsiveLayoutMode('tablet', 480, 800, 1280, true), 'phone');
      // Without text input focused (e.g. genuine resize to short window): switches to phone
      assert.equal(resolveResponsiveLayoutMode('tablet', 800, 360, 800, false), 'phone');
    }
  );
});

test('Android phone & tablet responsive shell, CSS bleed/grid, player controls, and library navigation are wired', () => {
  const appSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/App.tsx'), 'utf8');
  const sidebarSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/Sidebar.tsx'), 'utf8');
  const headerSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/Header.tsx'), 'utf8');
  const mobileNavSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/MobileNav.tsx'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/styles/globals.css'), 'utf8');
  const heroSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/HeroBanner.tsx'), 'utf8');
  const detailsSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const homeSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/HomePage.tsx'), 'utf8');
  const favSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/FavoritesPage.tsx'), 'utf8');
  const colSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/CollectionsPage.tsx'), 'utf8');
  const histSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/HistoryPage.tsx'), 'utf8');

  // App shell adapts to phone / tablet / desktop
  assert.match(appSrc, /getLayoutMode/);
  assert.match(appSrc, /orientationchange/);
  assert.match(appSrc, /dataset\.layout\s*=\s*layoutMode/);
  assert.match(appSrc, /dataset\.platform\s*=/);
  assert.match(appSrc, /isPhone\s*\?\s*\(\s*<MobileTopBar/);
  assert.match(appSrc, /\{!isPhone && <Sidebar \/>\}/);
  assert.match(appSrc, /\{!isPhone && <Header \/>\}/);
  assert.match(appSrc, /\{isPhone && <MobileBottomNav \/>\}/);

  // Sidebar & Header adapt for Android tablets
  assert.match(sidebarSrc, /isAndroidPlatform/);
  assert.match(sidebarSrc, /isAndroid \? 'Android' : 'PC'/);
  assert.match(sidebarSrc, /env\(safe-area-inset-top\)/);
  assert.match(headerSrc, /env\(safe-area-inset-top\)/);
  assert.match(mobileNavSrc, /env\(safe-area-inset-left\)/);
  assert.match(mobileNavSrc, /env\(safe-area-inset-right\)/);
  assert.match(mobileNavSrc, /MobileLibrarySwitcher/);

  // Library pages wire MobileLibrarySwitcher for phones
  assert.match(favSrc, /<MobileLibrarySwitcher\s*\/>/);
  assert.match(colSrc, /<MobileLibrarySwitcher\s*\/>/);
  assert.match(histSrc, /<MobileLibrarySwitcher\s*\/>/);

  // Full-bleed stages use responsive .cinema-bleed instead of hardcoded desktop -mx-7 -mt-6
  assert.match(heroSrc, /cinema-bleed/);
  assert.match(detailsSrc, /cinema-bleed/);
  assert.match(homeSrc, /cinema-bleed/);
  assert.match(cssSrc, /\.cinema-bleed\s*\{/);

  // Responsive grids, touch ergonomics, landscape phone slimming & non-pinned portrait VideoPlayer controls
  assert.match(cssSrc, /@media \(max-width: 639px\)\s*\{\s*\.cinema-grid/);
  assert.match(cssSrc, /@media \(max-height: 500px\) and \(orientation: landscape\)/);
  assert.match(cssSrc, /\.cinema-player-stage:not\(\[data-pinned="true"\]\)\s+\.player-quality-btn/);
  assert.match(cssSrc, /\.player-seek-thumb/);

  // VideoPlayer hides desktop-only pin/resize controls on Android
  assert.match(playerSrc, /!isAndroidPlatform\(\)/);
  assert.match(playerSrc, /player-seek-thumb/);

  // Regression guards: keyboard stability, Android tablet native browser routing, bleed/padding sync, floating bar, modal scroll, portrait player wrap
  const audioBannerSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/AudioTransferBanner.tsx'), 'utf8');
  assert.match(appSrc, /resolveResponsiveLayoutMode/);
  assert.match(sidebarSrc, /item\.id === 'browser' && isAndroid[\s\S]*openBrowser\(\)/);
  assert.match(audioBannerSrc, /floating-bottom-bar/);
  assert.doesNotMatch(audioBannerSrc, /md:bottom-5/);
  assert.match(cssSrc, /--main-pl:/);
  assert.match(cssSrc, /--main-pr:/);
  assert.match(cssSrc, /\.main-tablet-scroll\s*\{[\s\S]*padding-right:\s*var\(--main-pr\)/);
  assert.match(cssSrc, /\.floating-bottom-bar/);
  assert.match(cssSrc, /\.player-controls-group\s*\{[\s\S]*flex-wrap:\s*wrap/);
  assert.match(cssSrc, /dialog:modal\s*\{[\s\S]*overflow-y:\s*auto/);
});
