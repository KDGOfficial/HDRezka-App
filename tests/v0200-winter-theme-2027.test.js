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

test('v0.20.1 seasonal winter theme activates in winter months and respects manual overrides', () => {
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

test('v0.20.1 WinterThemeOverlay wires snowfall, garlands, interactive Fire Goat 2027, and player pause', () => {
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

test('v0.20.1 App, Header, Settings, CSS, and translations wire temporary winter theme', () => {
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
  assert.equal(APP_VERSION, '0.20.1');

  const { translations } = loadTsModule('src/renderer/i18n/translations.ts');
  for (const loc of ['ru', 'uk', 'en']) {
    assert.ok(translations[loc].winter.settingsTitle.length > 0);
    assert.ok(translations[loc].winter.goatPhrase1.includes('2027'));
    assert.match(translations[loc].whatsNew.f5_title, /0\.20\.1/);
  }
});
