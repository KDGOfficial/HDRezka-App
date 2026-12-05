const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');

function loadTsModule(relPath, external = []) {
  const res = esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, relPath)],
    bundle: true,
    format: 'cjs',
    write: false,
    external,
  });
  const m = { exports: {} };
  const fn = new Function('module', 'exports', 'require', res.outputFiles[0].text);
  fn(m, m.exports, require);
  return m.exports;
}

const {
  SEEK_STEP_OPTIONS,
  normalizeSeekStepSec,
  getTapSeekZone,
  classifySwipeGesture,
  computeHorizontalScrubTarget,
  isNearSystemVerticalEdge,
} = loadTsModule('../src/shared/playerGestures.ts');
const { DEFAULT_USER_SETTINGS, APP_VERSION } = loadTsModule('../src/shared/constants/index.ts');
const { translations } = loadTsModule('../src/renderer/i18n/translations.ts');

test('v0.12.0 playerGestures pure helpers validate seek intervals, tap zones, swipes, and scrub math', () => {
  assert.deepEqual(SEEK_STEP_OPTIONS, [5, 10, 15, 20, 30, 60]);
  assert.equal(normalizeSeekStepSec(undefined), 10);
  assert.equal(normalizeSeekStepSec(NaN), 10);
  assert.equal(normalizeSeekStepSec(2), 5);
  assert.equal(normalizeSeekStepSec(120), 60);
  assert.equal(normalizeSeekStepSec(15.4), 15);

  assert.equal(getTapSeekZone(100, 0, 1000), 'left');
  assert.equal(getTapSeekZone(500, 0, 1000), 'center');
  assert.equal(getTapSeekZone(800, 0, 1000), 'right');
  assert.equal(getTapSeekZone(100, 0, 0), 'center');

  assert.equal(classifySwipeGesture(10, 8), 'none');
  assert.equal(classifySwipeGesture(45, 10), 'scrub');
  assert.equal(classifySwipeGesture(-45, 12), 'scrub');
  assert.equal(classifySwipeGesture(10, -80), 'swipe-up');
  assert.equal(classifySwipeGesture(10, 80), 'swipe-down');

  const scrubFwd = computeHorizontalScrubTarget(100, 200, 400, 600);
  assert.equal(scrubFwd.targetTime, 205);
  assert.equal(scrubFwd.deltaSec, 105);

  const scrubClampedZero = computeHorizontalScrubTarget(10, -400, 400, 600);
  assert.equal(scrubClampedZero.targetTime, 0);
  assert.equal(scrubClampedZero.deltaSec, -10);

  const scrubInvalid = computeHorizontalScrubTarget(42, 100, 0, 0);
  assert.equal(scrubInvalid.targetTime, 42);
  assert.equal(scrubInvalid.deltaSec, 0);

  assert.equal(isNearSystemVerticalEdge(20, 0, 500), true);
  assert.equal(isNearSystemVerticalEdge(480, 0, 500), true);
  assert.equal(isNearSystemVerticalEdge(250, 0, 500), false);
  assert.equal(isNearSystemVerticalEdge(20, 0, 60), false);
});

test('v0.15.2 VideoPlayer, SettingsPage, CSS, i18n, and Android version are wired', () => {
  assert.equal(APP_VERSION, '0.15.2');
  assert.equal(DEFAULT_USER_SETTINGS.player.seekStepSec, 10);

  const rootDir = path.resolve(__dirname, '..');
  const videoPlayerSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const settingsPageSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/SettingsPage.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/styles/globals.css'), 'utf8');
  const gradleSrc = fs.readFileSync(path.join(rootDir, 'android/app/build.gradle'), 'utf8');

  assert.match(gradleSrc, /versionCode\s+1502/);
  assert.match(gradleSrc, /versionName\s+"0\.15\.2"/);

  assert.match(videoPlayerSrc, /normalizeSeekStepSec/);
  assert.match(videoPlayerSrc, /getTapSeekZone/);
  assert.match(videoPlayerSrc, /classifySwipeGesture/);
  assert.match(videoPlayerSrc, /computeHorizontalScrubTarget/);
  assert.match(videoPlayerSrc, /isNearSystemVerticalEdge/);
  assert.match(videoPlayerSrc, /playbackRate\s*=\s*2\.0/);
  assert.match(videoPlayerSrc, /seekbarDragTime/);
  assert.match(videoPlayerSrc, /player-seek-bar/);
  assert.match(videoPlayerSrc, /suppressTouchCompatUntilRef/);
  assert.match(videoPlayerSrc, /StatusBar\.hide/);
  assert.match(videoPlayerSrc, /StatusBar\.show/);

  assert.match(settingsPageSrc, /SEEK_STEP_OPTIONS/);
  assert.match(settingsPageSrc, /seekStepSec/);
  assert.match(settingsPageSrc, /t\.settings\.seekInterval/);

  assert.match(cssSrc, /@media \(pointer:\s*coarse\)/);
  assert.match(cssSrc, /\.player-seek-bar/);
  assert.match(cssSrc, /\.player-gesture-ripple/);

  for (const loc of ['ru', 'uk', 'en']) {
    assert.ok(translations[loc].settings.seekInterval);
    assert.ok(translations[loc].settings.seekIntervalDesc);
    assert.ok(translations[loc].settings.seekSecondsUnit);
    assert.ok(translations[loc].player.seekBackwardSec.includes('{sec}'));
    assert.ok(translations[loc].player.seekForwardSec.includes('{sec}'));
    assert.ok(translations[loc].player.speedHold2x);
    assert.ok(translations[loc].player.swipeFullscreenHint);
    assert.ok(translations[loc].player.swipeCollapseHint);
    assert.match(translations[loc].whatsNew.f5_title, /0\.15\.2/);
  }
});
