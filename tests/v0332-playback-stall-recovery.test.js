const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');

test('VideoPlayer configures HLS timeouts, steps down stalled levels, and recovers/errors via startup watchdog', () => {
  const vp = fs.readFileSync(path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  assert.match(vp, /fragLoadingTimeOut:\s*10000/);
  assert.match(vp, /manifestLoadingTimeOut:\s*8000/);
  assert.match(vp, /levelLoadingTimeOut:\s*8000/);
  assert.match(vp, /stepDownHlsLevel/);
  assert.match(vp, /startupStepDownTimer/);
  assert.match(vp, /startupStallTimer/);
  assert.match(vp, /autoRefreshKeyRef/);
  assert.match(vp, /forceRefresh:\s*true/);
  assert.match(vp, /onError=\{\(\)\s*=>\s*\{\s*setIsPlaying\(false\);\s*setIsBuffering\(false\);/);
});

test('TrailerModal caps HLS NETWORK_ERROR/MEDIA_ERROR retries and sets startup buffering watchdog', () => {
  const tm = fs.readFileSync(path.join(rootDir, 'src/renderer/components/TrailerModal.tsx'), 'utf8');
  assert.match(tm, /fragLoadingTimeOut:\s*10000/);
  assert.match(tm, /networkRetries\s*<\s*2/);
  assert.match(tm, /mediaRetries\s*<\s*2/);
  assert.match(tm, /startupStallTimer/);
});

test('RezkaProvider.getStream clears shizaTreeCache when forceRefresh is true', () => {
  const prov = fs.readFileSync(path.join(rootDir, 'src/core/providers/rezka/provider.ts'), 'utf8');
  assert.match(prov, /if\s*\(params\.forceRefresh\)\s*\{\s*this\.shizaTreeCache\.clear\(\);/);
});

test('fetchLordfilmEnrichment retries a failed ShizaHD tree and getDetails skips caching degraded results', () => {
  const prov = fs.readFileSync(path.join(rootDir, 'src/core/providers/rezka/provider.ts'), 'utf8');
  assert.match(prov, /extractShizaPlayerTree\(shizaEmbedUrl, pageUrl, 9000\)/);
  assert.match(prov, /!this\.hasFreshDegradedLordfilm\(\)/);
});
