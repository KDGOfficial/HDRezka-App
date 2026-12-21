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
  mergeStreamQualities,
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

test('parseShizaQualityStreams extracts quality-sorted streams, normalizes 2K/4K, and separates HLS from MP4', () => {
  const decoded =
    '[720p]https://cdn.example/720.mp4,[4K]https://cdn.example/4k.mp4,[2K]https://cdn.example/2k.mp4,[Auto]https://cdn.example/master.m3u8';
  const streams = parseShizaQualityStreams(decoded);
  assert.equal(streams.length, 4);
  assert.equal(streams[0].quality, '2160p');
  assert.equal(streams[0].hls, '');
  assert.equal(streams[0].mp4, 'https://cdn.example/4k.mp4');
  assert.equal(streams[1].quality, '1440p');
  assert.equal(streams[1].hls, '');
  assert.equal(streams[1].mp4, 'https://cdn.example/2k.mp4');
  assert.equal(streams[2].quality, '1080p');
  assert.equal(streams[2].hls, 'https://cdn.example/master.m3u8');
  assert.equal(streams[2].mp4, '');
  assert.equal(streams[3].quality, '720p');
});

test('mergeStreamQualities merges 2K/4K streams onto 1080p HLS without duplicates', () => {
  const merged = mergeStreamQualities(
    [
      { quality: '1080p', hls: 'https://hls.example/master.m3u8', mp4: '' },
      { quality: '720p', hls: 'https://hls.example/master.m3u8', mp4: '' },
    ],
    [
      { quality: '2160p', hls: '', mp4: 'https://okcdn.example/4k.mp4' },
      { quality: '1440p', hls: '', mp4: 'https://okcdn.example/2k.mp4' },
      { quality: '1080p', hls: '', mp4: 'https://okcdn.example/1080.mp4' },
    ]
  );
  assert.deepEqual(
    merged.map((s) => s.quality),
    ['2160p', '1440p', '1080p', '720p']
  );
  assert.equal(merged[0].mp4, 'https://okcdn.example/4k.mp4');
  assert.equal(merged[2].hls, 'https://hls.example/master.m3u8');
});

test('SettingsPage, usePlayerStore, and VideoPlayer wire 2K (1440p) and 4K (2160p) options & badges', () => {
  const settingsSrc = fs.readFileSync(path.join(projectRoot, 'src/renderer/pages/SettingsPage.tsx'), 'utf8');
  const storeSrc = fs.readFileSync(path.join(projectRoot, 'src/renderer/stores/usePlayerStore.ts'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(projectRoot, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  assert.ok(settingsSrc.includes('value="2160p"'), 'SettingsPage must expose 4K (2160p) option');
  assert.ok(settingsSrc.includes('value="1440p"'), 'SettingsPage must expose 2K (1440p) option');
  assert.ok(storeSrc.includes("defaultQ === '2160p'") && storeSrc.includes("defaultQ === '1440p'"), 'usePlayerStore must respect 2K/4K defaultQuality');
  assert.ok(storeSrc.includes('rankOf(existing.quality) >= 1440'), 'syncHlsQualities must preserve 2K/4K streams');
  assert.ok(playerSrc.includes('getQualityBadge'), 'VideoPlayer must render 2K/4K quality badges');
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
  for (const token of ['temptcdn.com', 'kurolesya.link', 'shizahd.pro', 'okcdn.ru', 'vkuser.net', '/content-router/']) {
    assert.ok(winSrc.includes(token), `window.ts must handle ${token}`);
    assert.ok(androidSrc.includes(token), `StreamProxyServer.java must handle ${token}`);
  }
});

test('extractBalancerStream follows 302 Location manually so Electron net.fetch resolves final CDN host', async () => {
  const { RezkaProvider } = mod.exports;
  const provider = new RezkaProvider();
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      const s = String(url);
      if (s.includes('/balancer-api/iframe')) {
        return new Response('<html></html>', { status: 200 });
      }
      if (s.includes('/catalog-api/episodes')) {
        return new Response(
          JSON.stringify([
            {
              order: 1,
              season: { order: 1 },
              episodeVariants: [
                { id: 1, title: 'AzTV (AZE)', streamQuality: 'WEB_DL', hasAdv: false, filepath: 'https://kurolesya.link/content-router/r/aze' },
                { id: 2, title: 'Оригинал', streamQuality: null, hasAdv: false, filepath: 'https://kurolesya.link/content-router/r/orig' },
              ],
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (s === 'https://kurolesya.link/content-router/r/orig') {
        assert.equal(init?.redirect, 'manual');
        return new Response('', {
          status: 302,
          headers: { location: 'https://vn50003.mvapspdmpg.com/tok/master.m3u8' },
        });
      }
      if (s === 'https://vn50003.mvapspdmpg.com/tok/master.m3u8') {
        // Simulate Electron net.fetch leaving response.url empty
        const r = new Response(
          '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\n/tok/1080p.m3u8\n',
          { status: 200 }
        );
        Object.defineProperty(r, 'url', { value: '' });
        return r;
      }
      return new Response('', { status: 404 });
    };

    const res = await provider.extractBalancerStream(
      'https://kurolesya.link/balancer-api/iframe?movie_id=28190',
      1,
      1,
      undefined,
      false,
      'https://lordfilm.org/12589-film-kosmos-mezhdu-nami-2016.html'
    );
    assert.ok(res && res.streams.length > 0, 'Expected resolved stream');
    assert.equal(res.streams[0].hls, 'https://vn50003.mvapspdmpg.com/tok/1080p.m3u8');
  } finally {
    globalThis.fetch = origFetch;
  }
});
