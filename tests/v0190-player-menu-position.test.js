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

test('v0.21.1 default player.menuPosition is bottom and APP_VERSION is 0.21.1', () => {
  const constants = loadTsModule('src/shared/constants/index.ts');
  assert.equal(constants.APP_VERSION, '0.21.1');
  assert.equal(constants.DEFAULT_USER_SETTINGS.player.menuPosition, 'bottom');
});

test('v0.21.1 VideoPlayer defaults menu to bottom and supports top mode in both native and embed players', () => {
  const playerSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  assert.match(playerSrc, /settings\.player\.menuPosition/);
  assert.match(playerSrc, /data-menu-pos=\{playerMenuPosition\}/);
  assert.match(playerSrc, /isMenuTop \? 'flex-col' : 'flex-col-reverse'/);
  assert.match(playerSrc, /isMenuTop \? 'flex-col-reverse' : 'flex-col'/);
  assert.match(playerSrc, /isMenuTop \? 'top-3' : 'bottom-3'/);
  assert.match(playerSrc, /isMenuTop \? 'top-24' : 'bottom-24'/);
});

test('v0.21.1 SettingsPage renders player menu position selector and updates settings', () => {
  const settingsSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/pages/SettingsPage.tsx'), 'utf8');
  assert.match(settingsSrc, /t\.settings\.playerMenuPosition/);
  assert.match(settingsSrc, /t\.settings\.playerMenuBottom/);
  assert.match(settingsSrc, /t\.settings\.playerMenuTop/);
  assert.match(settingsSrc, /menuPosition:\s*opt\.id/);
});

test('v0.21.1 translations include playerMenuPosition keys and 0.21.1 whatsNew for ru, uk, en', () => {
  const { translations } = loadTsModule('src/renderer/i18n/translations.ts');
  for (const loc of ['ru', 'uk', 'en']) {
    assert.ok(translations[loc].settings.playerMenuPosition);
    assert.ok(translations[loc].settings.playerMenuPositionDesc);
    assert.ok(translations[loc].settings.playerMenuBottom);
    assert.ok(translations[loc].settings.playerMenuTop);
    assert.match(translations[loc].whatsNew.f5_title, /0\.21\.1/);
  }
});
