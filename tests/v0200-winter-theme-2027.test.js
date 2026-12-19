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

test('v0.24.1 seasonal winter theme activates in winter months and respects manual overrides', () => {
  const { isWinterSeason, isWinterThemeActive } = loadTsModule('src/shared/winterTheme.ts');

  assert.equal(isWinterSeason(new Date('2026-12-17T12:00:00Z')), true);
  assert.equal(isWinterSeason(new Date('2027-01-15T12:00:00Z')), true);
  assert.equal(isWinterSeason(new Date('2027-02-28T12:00:00Z')), true);
  assert.equal(isWinterSeason(new Date('2027-03-01T12:00:00Z')), false);
  assert.equal(isWinterSeason(new Date('2027-07-10T12:00:00Z')), false);

  const winterDate = new Date('2026-12-20T12:00:00Z');
  const summerDate = new Date('2027-07-20T12:00:00Z');

  assert.equal(isWinterThemeActive('auto', winterDate), true);
  assert.equal(isWinterThemeActive(undefined, winterDate), true);
  assert.equal(isWinterThemeActive('off', winterDate), false);
  assert.equal(isWinterThemeActive('auto', summerDate), false);
  assert.equal(isWinterThemeActive('on', summerDate), true);
});

test('v0.24.1 WinterThemeOverlay wires snowfall, garlands, interactive Fire Goat 2027, and player pause', () => {
  const overlaySrc = fs.readFileSync(
    path.join(__dirname, '..', 'src/renderer/components/WinterThemeOverlay.tsx'),
    'utf8'
  );
  assert.match(overlaySrc, /SnowfallCanvas/);
  assert.match(overlaySrc, /WinterGarland/);
  assert.match(overlaySrc, /FireGoatMascot/);
  assert.match(overlaySrc, /handleGoatClick/);
  assert.match(overlaySrc, /prefers-reduced-motion:\s*reduce/);
  assert.match(overlaySrc, /usePlayerStore/);
  assert.match(overlaySrc, /winter-goat-btn/);
});

test('v0.24.1 App, Header, Settings, CSS, and translations wire temporary winter theme', () => {
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/App.tsx'), 'utf8');
  const headerSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/Header.tsx'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/pages/SettingsPage.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/styles/globals.css'), 'utf8');

  assert.match(appSrc, /WinterThemeOverlay/);
  assert.match(appSrc, /dataset\.winter/);
  assert.match(headerSrc, /Snowflake/);
  assert.match(headerSrc, /handleToggleWinterTheme/);
  assert.match(settingsSrc, /t\.winter\.settingsTitle/);
  assert.match(cssSrc, /html\[data-winter="true"\]/);
  assert.match(cssSrc, /winter-goat-sprint/);

  const { APP_VERSION } = loadTsModule('src/shared/constants/index.ts');
  assert.equal(APP_VERSION, '0.24.1');

  const { translations } = loadTsModule('src/renderer/i18n/translations.ts');
  for (const loc of ['ru', 'uk', 'en']) {
    assert.ok(translations[loc].winter.settingsTitle.length > 0);
    assert.ok(translations[loc].winter.splashBadge.includes('2027'));
    assert.ok(translations[loc].winter.goatPhrase1.includes('2027'));
    assert.match(translations[loc].whatsNew.f5_title, /0\.24\.1/);
  }
});

test('v0.24.1 winter theme localStorage cache handles auto/on/off/boolean and safe fallback', () => {
  const {
    WINTER_THEME_STORAGE_KEY,
    getCachedWinterThemeMode,
    cacheWinterThemeMode,
  } = loadTsModule('src/shared/winterTheme.ts');

  const store = new Map();
  const origLocalStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  try {
    assert.equal(getCachedWinterThemeMode(), 'auto');
    cacheWinterThemeMode('off');
    assert.equal(store.get(WINTER_THEME_STORAGE_KEY), 'off');
    assert.equal(getCachedWinterThemeMode(), 'off');

    cacheWinterThemeMode('on');
    assert.equal(getCachedWinterThemeMode(), 'on');

    cacheWinterThemeMode(false);
    assert.equal(getCachedWinterThemeMode(), 'off');

    cacheWinterThemeMode(true);
    assert.equal(getCachedWinterThemeMode(), 'on');

    cacheWinterThemeMode(undefined);
    assert.equal(getCachedWinterThemeMode(), 'auto');

    store.set(WINTER_THEME_STORAGE_KEY, 'corrupted-value');
    assert.equal(getCachedWinterThemeMode(), 'auto');
  } finally {
    globalThis.localStorage = origLocalStorage;
  }
});

test('v0.24.1 full winter UI redesign, winter StartupSplash, and instant winter boot placeholder are wired', () => {
  const splashSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src/renderer/components/StartupSplash.tsx'),
    'utf8'
  );
  const htmlSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src/renderer/index.html'),
    'utf8'
  );
  const cssSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src/renderer/styles/globals.css'),
    'utf8'
  );
  const appSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src/renderer/App.tsx'),
    'utf8'
  );
  const overlaySrc = fs.readFileSync(
    path.join(__dirname, '..', 'src/renderer/components/WinterThemeOverlay.tsx'),
    'utf8'
  );

  // Winter StartupSplash features
  assert.match(splashSrc, /isWinterThemeActive/);
  assert.match(splashSrc, /getCachedWinterThemeMode/);
  assert.match(splashSrc, /data-winter-splash/);
  assert.match(splashSrc, /winter-splash__aurora/);
  assert.match(splashSrc, /winter-splash__garland/);
  assert.match(splashSrc, /winter-splash__snow/);
  assert.match(splashSrc, /winter-splash__horizon/);
  assert.match(splashSrc, /winter-splash__card/);
  assert.match(splashSrc, /winter-splash__progress-fill/);
  assert.match(splashSrc, /t\.winter\.splashBadge/);

  // Pre-React instant winter boot placeholder & script
  assert.match(htmlSrc, /hdrezka_winter_theme/);
  assert.match(htmlSrc, /dataset\.winter\s*=\s*'true'/);
  assert.match(htmlSrc, /html\[data-winter="true"\]\s+#boot-placeholder/);

  // Full winter CSS redesign tokens & surfaces (dark + light + mobile + splash)
  assert.match(cssSrc, /html\[data-winter="true"\]\s*\{[\s\S]*--surface-void:\s*#040B16/);
  assert.match(cssSrc, /html\[data-winter="true"\]\[data-theme="light"\]\s*\{[\s\S]*--surface-canvas:\s*#F0F7FD/);
  assert.match(cssSrc, /html\[data-winter="true"\]\s+\.app-titlebar/);
  assert.match(cssSrc, /html\[data-winter="true"\]\s+\.app-header/);
  assert.match(cssSrc, /html\[data-winter="true"\]\s+\.cinema-rail/);
  assert.match(cssSrc, /html\[data-winter="true"\]\s+\.mobile-bottom-nav/);
  assert.match(cssSrc, /html\[data-winter="true"\]\s+\.btn-ember/);
  assert.match(cssSrc, /\.winter-splash(?:,|\s*\{)/);
  assert.match(cssSrc, /@keyframes winterSplashSnowFall/);

  // App persists winter setting for next launch & overlay includes frost corners
  assert.match(appSrc, /cacheWinterThemeMode/);
  assert.match(overlaySrc, /FrostCornerOrnaments/);
});

test('v0.24.1 Light+Winter contrast, garland TitleBar offset, classic splash color, and eager localStorage cache', () => {
  const splashSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src/renderer/components/StartupSplash.tsx'),
    'utf8'
  );
  const cssSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src/renderer/styles/globals.css'),
    'utf8'
  );
  const overlaySrc = fs.readFileSync(
    path.join(__dirname, '..', 'src/renderer/components/WinterThemeOverlay.tsx'),
    'utf8'
  );
  const headerSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src/renderer/components/Header.tsx'),
    'utf8'
  );
  const settingsSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src/renderer/pages/SettingsPage.tsx'),
    'utf8'
  );
  const storeSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src/renderer/stores/useSettingsStore.ts'),
    'utf8'
  );

  // 1. StartupSplash always keeps cinema-player-surface so Light Mode never darkens white text on dark winter splash
  assert.match(splashSrc, /startup-splash cinema-player-surface/);
  assert.match(cssSrc, /html\[data-theme="light"\]\s+\.winter-splash\.cinema-player-surface/);

  // 2. Classic non-winter splash does not leak sky-100 color on completed stages
  assert.match(splashSrc, /winterActive\s*\?\s*'text-sky-100'\s*:\s*'text-zinc-200'/);

  // 3. Light+Winter .logo-pill and .text-ember-gradient have dedicated high-contrast light overrides
  assert.match(cssSrc, /html\[data-winter="true"\]\[data-theme="light"\]\s+\.logo-pill/);
  assert.match(cssSrc, /html\[data-winter="true"\]\[data-theme="light"\]\s+\.text-ember-gradient/);

  // 4. SnowfallCanvas adapts flake tint for Light Mode & desktop garland starts below 40px TitleBar
  assert.match(overlaySrc, /dataset\.theme\s*===\s*'light'/);
  assert.match(overlaySrc, /top:\s*isDesktop\s*\?\s*'40px'\s*:\s*'0px'/);

  // 5. Header snowflake button & Settings seasonal badge maintain Light Mode contrast
  assert.match(headerSrc, /text-sky-700 dark:text-sky-200/);
  assert.match(settingsSrc, /btn-ember px-2 py-0\.5 rounded-full/);

  // 6. useSettingsStore eagerly caches winterTheme to localStorage before async IPC finishes
  assert.match(storeSrc, /cacheWinterThemeMode\(newSettings\.winterTheme\)/);
});

test('v0.24.1 random New Year wish helpers handle edge cases, session stability, and non-repeating shuffle', () => {
  const {
    isWinterSeason,
    pickRandomWishIndex,
    getSessionNewYearWishIndex,
    pickNextRandomWishIndex,
    resetSessionNewYearWish,
  } = loadTsModule('src/shared/winterTheme.ts');

  // Active through end of winter including leap day, off on March 1 (local calendar dates)
  assert.equal(isWinterSeason(new Date(2026, 11, 1, 0, 0, 0)), true);
  assert.equal(isWinterSeason(new Date(2027, 1, 28, 23, 59, 59)), true);
  assert.equal(isWinterSeason(new Date(2028, 1, 29, 12, 0, 0)), true);
  assert.equal(isWinterSeason(new Date(2027, 2, 1, 0, 0, 0)), false);

  // Boundary counts & out-of-range rng values
  assert.equal(pickRandomWishIndex(0, () => 0.5), 0);
  assert.equal(pickRandomWishIndex(-3, () => 0.5), 0);
  assert.equal(pickRandomWishIndex(1, () => 0.9), 0);
  assert.equal(pickRandomWishIndex(12, () => 0), 0);
  assert.equal(pickRandomWishIndex(12, () => 0.9999), 11);
  assert.equal(pickRandomWishIndex(12, () => 1.5), 11);
  assert.equal(pickRandomWishIndex(12, () => -0.5), 0);

  // Session stability: same launch returns same index until reset
  resetSessionNewYearWish();
  const first = getSessionNewYearWishIndex(12, () => 0.5);
  assert.equal(first, 6);
  const second = getSessionNewYearWishIndex(12, () => 0.1);
  assert.equal(second, 6);
  resetSessionNewYearWish();
  const afterReset = getSessionNewYearWishIndex(12, () => 0.1);
  assert.equal(afterReset, 1);

  // Shuffle never repeats current index when count > 1
  for (let cur = 0; cur < 12; cur++) {
    const next0 = pickNextRandomWishIndex(12, cur, () => 0);
    const next9 = pickNextRandomWishIndex(12, cur, () => 0.99);
    assert.notEqual(next0, cur);
    assert.notEqual(next9, cur);
    assert.ok(next0 >= 0 && next0 < 12);
    assert.ok(next9 >= 0 && next9 < 12);
  }
  assert.equal(pickNextRandomWishIndex(1, 0, () => 0.5), 0);
});

test('v0.24.1 New Year HeroBanner, upgraded Fire Goat 2027, and launch wish toast/splash are wired', () => {
  const heroSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/HeroBanner.tsx'), 'utf8');
  const overlaySrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/WinterThemeOverlay.tsx'), 'utf8');
  const splashSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/StartupSplash.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/styles/globals.css'), 'utf8');

  // 1. Festive New Year HeroBanner
  assert.match(heroSrc, /data-winter-hero/);
  assert.match(heroSrc, /winter-hero-poster-snow/);
  assert.match(heroSrc, /winter-hero-ornaments/);
  assert.match(heroSrc, /from-sky-500 via-sky-300 to-amber-300/);
  assert.match(heroSrc, /text-sky-300/);
  assert.match(heroSrc, /#071222/);

  // 2. Upgraded Fire Goat 2027 (hat, blink, scarf, bell, hover pet, double-click trick, trails)
  assert.match(overlaySrc, /goat-hat/);
  assert.match(overlaySrc, /goat-eye-blink/);
  assert.match(overlaySrc, /goat-scarf-tail/);
  assert.match(overlaySrc, /goat-bell/);
  assert.match(overlaySrc, /handleGoatDoubleClick/);
  assert.match(overlaySrc, /handleGoatMouseEnter/);
  assert.match(overlaySrc, /winter-goat-trick/);
  assert.match(overlaySrc, /winter-goat-trail/);
  assert.match(overlaySrc, /NewYearWishToast/);

  // 3. StartupSplash random New Year wish
  assert.match(splashSrc, /getSessionNewYearWishIndex/);
  assert.match(splashSrc, /winter-splash__wish/);
  assert.match(splashSrc, /t\.winter\.wishTitle/);

  // 4. CSS animations & Light Mode safe surfaces
  assert.match(cssSrc, /@keyframes goatTrickFlip/);
  assert.match(cssSrc, /@keyframes goatEyeBlink/);
  assert.match(cssSrc, /\.winter-wish-toast/);
  assert.match(cssSrc, /html\[data-theme="light"\]\s+\[data-winter-hero="true"\]\.cinema-player-surface/);

  // 5. Translations have 12 localized wishes and new goat/wish strings
  const { translations } = loadTsModule('src/renderer/i18n/translations.ts');
  for (const loc of ['ru', 'uk', 'en']) {
    assert.ok(Array.isArray(translations[loc].winter.wishes));
    assert.equal(translations[loc].winter.wishes.length, 12);
    assert.ok(translations[loc].winter.wishTitle.length > 0);
    assert.ok(translations[loc].winter.goatTrickPhrase.length > 0);
    assert.ok(translations[loc].winter.goatPetPhrase.length > 0);
  }
});

test('v0.24.1 StartupSplash keeps all React hooks before early return and FireGoat/WishToast avoid overlap & double-fire', () => {
  const splashSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/StartupSplash.tsx'), 'utf8');
  const overlaySrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/WinterThemeOverlay.tsx'), 'utf8');

  // Rules of Hooks guard: zero React hooks may appear after `if (phase === 'done') return null;`
  const earlyReturnIdx = splashSrc.indexOf("if (phase === 'done') return null;");
  assert.ok(earlyReturnIdx > 0, 'StartupSplash early return must exist');
  const afterEarlyReturn = splashSrc.slice(earlyReturnIdx);
  assert.doesNotMatch(
    afterEarlyReturn,
    /\buse(Memo|State|Effect|Callback|Ref|LayoutEffect|Context|Reducer)\s*\(/,
    'No React hooks may be called after conditional early return in StartupSplash'
  );

  // FireGoat double-click, trick replay key, narrow-screen bubble clamp, and non-overlapping wish toast offset
  assert.match(overlaySrc, /e\.detail\s*>=\s*2/);
  assert.match(overlaySrc, /lastTrickAt/);
  assert.match(overlaySrc, /trick-\$\{trickSeq\}/);
  assert.match(overlaySrc, /max-w-\[min\(88vw,310px\)\]/);
  assert.match(overlaySrc, /bottom:\s*isPhone\s*\?\s*'5\.75rem'\s*:\s*'6\.25rem'/);
});
