const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

function loadTsModule(relPath) {
  const fullPath = path.join(__dirname, '..', relPath);
  const res = esbuild.buildSync({
    entryPoints: [fullPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    logLevel: 'silent',
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', res.outputFiles[0].text);
  fn(require, mod, mod.exports, fullPath, path.dirname(fullPath));
  return mod.exports;
}

test('darkPalette helpers normalize values and cache safely in localStorage', () => {
  const {
    DARK_THEME_PALETTES,
    DARK_PALETTE_STORAGE_KEY,
    normalizeDarkPalette,
    getCachedDarkPalette,
    cacheDarkPalette,
  } = loadTsModule('src/shared/darkPalette.ts');

  const ids = DARK_THEME_PALETTES.map((p) => p.id);
  assert.deepEqual(ids, ['ember', 'nordic', 'forest', 'ocean', 'amethyst', 'graphite']);

  for (const id of ids) {
    assert.equal(normalizeDarkPalette(id), id);
  }
  assert.equal(normalizeDarkPalette(undefined), 'ember');
  assert.equal(normalizeDarkPalette(null), 'ember');
  assert.equal(normalizeDarkPalette(''), 'ember');
  assert.equal(normalizeDarkPalette('unknown-color'), 'ember');
  assert.equal(normalizeDarkPalette(123), 'ember');

  const store = new Map();
  const origLocalStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  try {
    assert.equal(getCachedDarkPalette(), 'ember');
    cacheDarkPalette('forest');
    assert.equal(store.get(DARK_PALETTE_STORAGE_KEY), 'forest');
    assert.equal(getCachedDarkPalette(), 'forest');

    cacheDarkPalette('nordic');
    assert.equal(getCachedDarkPalette(), 'nordic');

    cacheDarkPalette('invalid-palette');
    assert.equal(store.get(DARK_PALETTE_STORAGE_KEY), 'ember');
    assert.equal(getCachedDarkPalette(), 'ember');

    store.set(DARK_PALETTE_STORAGE_KEY, 'corrupted');
    assert.equal(getCachedDarkPalette(), 'ember');
  } finally {
    globalThis.localStorage = origLocalStorage;
  }
});

test('winterSnow helpers default to enabled and persist false/true cleanly', () => {
  const {
    WINTER_SNOW_STORAGE_KEY,
    isWinterSnowEnabled,
    getCachedWinterSnow,
    cacheWinterSnow,
  } = loadTsModule('src/shared/winterTheme.ts');

  assert.equal(isWinterSnowEnabled(undefined), true);
  assert.equal(isWinterSnowEnabled(true), true);
  assert.equal(isWinterSnowEnabled(false), false);

  const store = new Map();
  const origLocalStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  try {
    assert.equal(getCachedWinterSnow(), true);
    cacheWinterSnow(false);
    assert.equal(store.get(WINTER_SNOW_STORAGE_KEY), '0');
    assert.equal(getCachedWinterSnow(), false);

    cacheWinterSnow(true);
    assert.equal(store.get(WINTER_SNOW_STORAGE_KEY), '1');
    assert.equal(getCachedWinterSnow(), true);

    store.set(WINTER_SNOW_STORAGE_KEY, 'false');
    assert.equal(getCachedWinterSnow(), false);

    store.set(WINTER_SNOW_STORAGE_KEY, 'corrupted');
    assert.equal(getCachedWinterSnow(), true);
  } finally {
    globalThis.localStorage = origLocalStorage;
  }
});

test('dark theme palettes, winter snow toggle, and settings navigation are wired across CSS, Tailwind, App, Overlay, Splash, and SettingsPage', () => {
  const root = path.join(__dirname, '..');
  const tailwindSrc = fs.readFileSync(path.join(root, 'tailwind.config.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(root, 'src/renderer/styles/globals.css'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
  const appSrc = fs.readFileSync(path.join(root, 'src/renderer/App.tsx'), 'utf8');
  const overlaySrc = fs.readFileSync(path.join(root, 'src/renderer/components/WinterThemeOverlay.tsx'), 'utf8');
  const splashSrc = fs.readFileSync(path.join(root, 'src/renderer/components/StartupSplash.tsx'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(root, 'src/renderer/pages/SettingsPage.tsx'), 'utf8');
  const storeSrc = fs.readFileSync(path.join(root, 'src/renderer/stores/useSettingsStore.ts'), 'utf8');

  // Tailwind brand colors driven by CSS RGB custom properties
  assert.match(tailwindSrc, /rgb\(var\(--brand-crimson-rgb\)\s*\/\s*<alpha-value>\)/);
  assert.match(tailwindSrc, /rgb\(var\(--brand-orange-rgb\)\s*\/\s*<alpha-value>\)/);

  // All 5 non-default dark palettes defined and scoped to avoid overriding winter theme
  for (const palette of ['nordic', 'forest', 'ocean', 'amethyst', 'graphite']) {
    assert.match(cssSrc, new RegExp(`html\\[data-theme="dark"\\]\\[data-palette="${palette}"\\]:not\\(\\[data-winter="true"\\]\\)`));
  }
  assert.match(cssSrc, /--brand-crimson-rgb:\s*255 18 79;/);
  assert.match(cssSrc, /html\[data-winter="true"\]\s*\{[\s\S]*--brand-crimson-rgb:\s*2 132 199;/);

  // Pre-React boot script restores dark palette only in dark non-winter mode
  assert.match(htmlSrc, /hdrezka_dark_palette/);
  assert.match(htmlSrc, /dataset\.palette\s*=\s*savedPalette/);

  // App, store, overlay, and splash wire darkPalette & winterSnow
  assert.match(appSrc, /cacheDarkPalette/);
  assert.match(appSrc, /cacheWinterSnow/);
  assert.match(appSrc, /showSnow=\{winterSnowEnabled\}/);
  assert.match(storeSrc, /cacheDarkPalette\(newSettings\.darkPalette\)/);
  assert.match(storeSrc, /cacheWinterSnow\(newSettings\.winterSnow\)/);
  assert.match(overlaySrc, /showSnow\s*=\s*true/);
  assert.match(overlaySrc, /\{showSnow && <SnowfallCanvas/);
  assert.match(splashSrc, /winterSnowEnabled && \(/);

  // SettingsPage wires palette picker, snow toggle, category nav, scroll-to-top, resolved-dark guard, and quick search
  assert.match(settingsSrc, /DARK_THEME_PALETTES/);
  assert.match(settingsSrc, /data-dark-palette-option/);
  assert.match(settingsSrc, /data-winter-snow-toggle/);
  assert.match(settingsSrc, /setActiveTab/);
  assert.match(settingsSrc, /setSearchQuery/);
  assert.match(settingsSrc, /isSectionVisible/);
  assert.match(settingsSrc, /isResolvedDark/);
  assert.match(settingsSrc, /\[data-main-scroll\]/);
  assert.doesNotMatch(settingsSrc, /linear-gradient\(90deg,\s*#FF124F/);

  // Pre-React boot placeholder styles all 5 non-default dark palettes (no crimson flash on startup)
  for (const palette of ['nordic', 'forest', 'ocean', 'amethyst', 'graphite']) {
    assert.match(htmlSrc, new RegExp(`html\\[data-palette="${palette}"\\]:not\\(\\[data-winter="true"\\]\\)\\s*#boot-placeholder`));
  }

  // StartupSplash, emberPulse, ember-range, ember-shimmer, and hardcoded #0/#1 surfaces use palette variables
  assert.match(tailwindSrc, /emberPulse:\s*\{[\s\S]*rgb\(var\(--brand-red-rgb\)/);
  assert.match(cssSrc, /\.startup-splash__glow--crimson[\s\S]*rgb\(var\(--brand-crimson-rgb\)/);
  assert.match(cssSrc, /\.ember-shimmer::after[\s\S]*rgb\(var\(--brand-red-rgb\)/);
  assert.match(cssSrc, /select:not\(\.cinema-player-surface\):not\(\.cinema-player-surface \*\) option/);
  assert.match(splashSrc, /rgb\(var\(--brand-red-rgb\)\/0\.55\)/);

  // Settings deep-links route directly to the target tab instead of stranding users on Appearance
  const mediaStoreSrc = fs.readFileSync(path.join(root, 'src/renderer/stores/useMediaStore.ts'), 'utf8');
  const gdriveModalSrc = fs.readFileSync(path.join(root, 'src/renderer/components/GoogleDriveReminderModal.tsx'), 'utf8');
  const titleBarSrc = fs.readFileSync(path.join(root, 'src/renderer/components/TitleBar.tsx'), 'utf8');
  const homePageSrc = fs.readFileSync(path.join(root, 'src/renderer/pages/HomePage.tsx'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(root, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');

  assert.match(mediaStoreSrc, /openSettingsTab:\s*\(tab\)\s*=>/);
  assert.match(gdriveModalSrc, /openSettingsTab\('account'\)/);
  assert.match(titleBarSrc, /openSettingsTab\('network'\)/);
  assert.match(homePageSrc, /openSettingsTab\('network'\)/);
  assert.match(playerSrc, /openSettingsTab\('player'\)/);
});
