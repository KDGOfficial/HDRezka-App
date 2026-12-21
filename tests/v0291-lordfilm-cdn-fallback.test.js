const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const projectRoot = path.resolve(__dirname, '..');

const buildResult = esbuild.buildSync({
  entryPoints: [path.resolve(projectRoot, 'src/core/providers/rezka/provider.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
});

const mod = { exports: {} };
const fn = new Function('module', 'exports', 'require', '__dirname', '__filename', buildResult.outputFiles[0].text);
fn(mod, mod.exports, require, projectRoot, path.join(projectRoot, 'provider.bundle.js'));

const {
  decodeShizaFile,
  parseBalancerEpisodesSeasons,
  parseShizaQualityStreams,
  isAdTranslatorName,
} = mod.exports;

test('decodeShizaFile strips nested /shiza/ trash tokens and decodes Base64 URLs', () => {
  const plain = '[1080p]https://bd.shizahd.pro/api/m/abc/hls.m3u8?key=1,[720p]https://bd.shizahd.pro/api/m/abc/720.m3u8';
  const b64 = Buffer.from(plain, 'utf8').toString('base64');
  // Insert trash tokens including one nested inside another
  const injected =
    '#2' +
    b64.slice(0, 10) +
    '/shiza/dWFK/shiza/YWY1UEZRSVJs' +
    b64.slice(10, 25) +
    '/shiza/S2N4UlN0' +
    b64.slice(25);
  assert.equal(decodeShizaFile(injected), plain);
});

test('parseShizaQualityStreams extracts quality-sorted streams and maps Auto to 1080p', () => {
  const decoded =
    '[720p]https://cdn.example/720.mp4,[2160p]https://cdn.example/4k.mp4,[Auto]https://cdn.example/master.m3u8';
  const streams = parseShizaQualityStreams(decoded);
  assert.equal(streams.length, 3);
  assert.equal(streams[0].quality, '2160p');
  assert.equal(streams[1].quality, '1080p');
  assert.equal(streams[2].quality, '720p');
});

test('parseBalancerEpisodesSeasons supports nested season.order objects', () => {
  const seasons = parseBalancerEpisodesSeasons([
    { order: 1, title: '1 серия', season: { id: 10, order: 1 } },
    { order: 2, title: '2 серия', season: { id: 10, order: 1 } },
    { order: 1, title: '1 серия', season: { id: 20, order: 2 } },
  ]);
  assert.equal(seasons.length, 2);
  assert.equal(seasons[0].id, 1);
  assert.equal(seasons[0].episodes.length, 2);
  assert.equal(seasons[1].id, 2);
  assert.equal(seasons[1].episodes.length, 1);
});

test('isAdTranslatorName filters casino/ad dubs while keeping clean studios', () => {
  assert.equal(isAdTranslatorName('Dragon Money Studio'), true);
  assert.equal(isAdTranslatorName('1xBet'), true);
  assert.equal(isAdTranslatorName('LostFilm'), false);
  assert.equal(isAdTranslatorName('Кубик в Кубе'), false);
});

test('PC window.ts and Android StreamProxyServer.java configure headers for Lordfilm CDN hosts', () => {
  const winSrc = fs.readFileSync(path.join(projectRoot, 'src/main/window.ts'), 'utf8');
  const androidSrc = fs.readFileSync(
    path.join(projectRoot, 'android/app/src/main/java/com/hdrezka/app/StreamProxyServer.java'),
    'utf8'
  );
  for (const token of ['temptcdn.com', 'kurolesya.link', 'shizahd.pro', 'okcdn.ru', '/content-router/']) {
    assert.ok(winSrc.includes(token), `window.ts must handle ${token}`);
    assert.ok(androidSrc.includes(token), `StreamProxyServer.java must handle ${token}`);
  }
});
