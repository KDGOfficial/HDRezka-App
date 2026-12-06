const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');

test('v0.15.7 Android Google Drive OAuth uses Custom Tabs, shortService keep-alive, and loopback grace close', () => {
  const oauthJava = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/GoogleOAuthPlugin.java'),
    'utf8'
  );
  const serviceJava = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/OAuthKeepAliveService.java'),
    'utf8'
  );
  const manifestXml = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  );
  const gradleSrc = fs.readFileSync(path.join(rootDir, 'android/app/build.gradle'), 'utf8');
  const mainActivityJava = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/MainActivity.java'),
    'utf8'
  );

  // Foreground shortService keep-alive prevents Android background freezer from killing loopback server
  assert.match(serviceJava, /FOREGROUND_SERVICE_TYPE_SHORT_SERVICE/);
  assert.match(serviceJava, /onTimeout\(int startId\)/);
  assert.match(serviceJava, /onTimeout\(int startId, int fgsType\)/);
  assert.match(manifestXml, /android:name="\.OAuthKeepAliveService"/);
  assert.match(manifestXml, /android:foregroundServiceType="shortService"/);
  assert.match(mainActivityJava, /OAuthKeepAliveService\.stop\(this\)/);

  // Chrome Custom Tabs dependency and integration + fallback to ACTION_VIEW
  assert.match(gradleSrc, /androidx\.browser:browser:1\.9\.0/);
  assert.match(oauthJava, /CustomTabsIntent/);
  assert.match(oauthJava, /Intent\.ACTION_VIEW/);
  assert.match(oauthJava, /OAuthKeepAliveService\.start/);
  assert.match(oauthJava, /OAuthKeepAliveService\.stop/);

  // Loopback socket resilience: backlog >= 16, client timeout, shutdownOutput, done=1 return deep link, grace delay
  assert.match(oauthJava, /new ServerSocket\(0,\s*32,\s*InetAddress\.getByName\("127\.0\.0\.1"\)\)/);
  assert.match(oauthJava, /setSoTimeout\(CLIENT_SOCKET_TIMEOUT_MS\)/);
  assert.match(oauthJava, /shutdownOutput\(\)/);
  assert.match(oauthJava, /com\.hdrezka\.app:\/oauth2redirect\?done=1/);
  assert.match(oauthJava, /"1"\.equals\(data\.getQueryParameter\("done"\)\)/);
  assert.match(oauthJava, /scheduleDelayedClose/);
});

test('v0.15.7 Android VideoPlayer exposes playback speed selector and syncs playbackRate', () => {
  const cssSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/styles/globals.css'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');

  // Ensure .player-speed-btn is NOT hidden in @container player (max-width: 720px)
  const block720 = cssSrc.match(/@container player \(max-width:\s*720px\)\s*\{[\s\S]*?\n\}/);
  assert.ok(block720, 'max-width: 720px container block must exist');
  assert.doesNotMatch(block720[0], /\.player-speed-btn/);

  // Ensure PiP mode still hides .player-speed-btn
  assert.match(cssSrc, /\.cinema-player-stage\[data-pinned="true"\]\s+\.player-speed-btn/);

  // Ensure speed button & scrollable popup are present in VideoPlayer
  assert.match(playerSrc, /player-speed-btn player-pill-btn/);
  assert.match(playerSrc, /aria-label=\{t\.player\.speed\}/);
  assert.match(playerSrc, /activeMenu === 'speed'[\s\S]*?overflow-y-auto overscroll-contain/);
  assert.match(playerSrc, /video\.playbackRate = playbackSpeed;/);
  assert.match(playerSrc, /video\.playbackRate = playbackSpeedRef\.current;/);
});
