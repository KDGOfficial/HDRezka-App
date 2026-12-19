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

test('v0.23.0 VideoPlayer handleWindowClose closes player instead of exiting app', () => {
  const vpSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const match = vpSrc.match(/const handleWindowClose\s*=\s*\(\)\s*=>\s*\{([\s\S]*?)\};/);
  assert.ok(match, 'handleWindowClose must exist in VideoPlayer.tsx');
  assert.match(match[1], /handleClose\(\)/);
  assert.doesNotMatch(match[1], /window\.api\?\.close/);
});

test('v0.23.0 TitleBar handleClose closes player first if open, otherwise closes app', () => {
  const tbSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/TitleBar.tsx'), 'utf8');
  const match = tbSrc.match(/const handleClose\s*=\s*\(\)\s*=>\s*\{([\s\S]*?)\};/);
  assert.ok(match, 'handleClose must exist in TitleBar.tsx');
  assert.match(match[1], /usePlayerStore\.getState\(\)/);
  assert.match(match[1], /isOpen/);
  assert.match(match[1], /closePlayer\(\)/);
  assert.match(match[1], /window\.api\?\.close\(\)/);
});

test('v0.23.0 APP_VERSION and whatsNew translations are synced for ru, uk, en', () => {
  const { APP_VERSION } = loadTsModule('src/shared/constants/index.ts');
  assert.equal(APP_VERSION, '0.23.0');

  const { translations } = loadTsModule('src/renderer/i18n/translations.ts');
  for (const loc of ['ru', 'uk', 'en']) {
    assert.match(translations[loc].whatsNew.f5_title, /0\.23\.0/);
  }
});
