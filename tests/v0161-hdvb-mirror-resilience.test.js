const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

function loadTs(relPath) {
  const res = esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, '..', relPath)],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    external: ['electron'],
    write: false,
  });
  const m = { exports: {} };
  const fn = new Function('module', 'exports', 'require', res.outputFiles[0].text);
  fn(m, m.exports, require);
  return m.exports;
}

const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
const { OPEN_MIRROR_SEEDS, APP_VERSION } = loadTs('src/shared/constants/index.ts');

const SAMPLE_MASTER_M3U8 = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=640x360',
  './360/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480',
  './480/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720',
  './720/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080',
  './1080/index.m3u8',
].join('\n');

test('v0.16.1 Kinogo falls back from challenged cinemar.cc to domain-agnostic HDVB for movies (p2aCon) & rotated hosts', async () => {
  const provider = new RezkaProvider('https://kinogo.biz', ['https://kinogo.biz', 'https://kinogo.film']);
  const origFetch = globalThis.fetch;
  const seenCsrf = [];

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://kinogo.biz/126358-test-movie.html') {
      return new Response(
        `<html><body>
          <h1>Тестовый фильм (2026)</h1>
          <div class="fullstory__poster"><img data-src="/uploads/test.jpg" /></div>
          <iframe src="https://cinemar.cc/embed/999/+abc"></iframe>
          <li data-src="https://vid999.rotated-hdvb-host.org/movie/abcdef0123456789abcdef0123456789/iframe?d=kinogo.biz"></li>
        </body></html>`,
        { status: 200 }
      );
    }
    if (u.includes('cinemar.cc')) {
      // Simulate Cloudflare Rocket Loader JS form without #2 file
      return new Response('<html><body><form><button>play</button></form><script>rocket</script></body></html>', { status: 200 });
    }
    if (u.startsWith('https://vid999.rotated-hdvb-host.org/movie/abcdef0123456789abcdef0123456789/iframe')) {
      return new Response(
        `<html><body><script>
          let p2aCon = {"file":"~tokMovie123","key":"csrf-movie-key","href":"rotated-hdvb-host.org"};
          var p2a = new HDVBPlayer(p2aCon);
        </script></body></html>`,
        { status: 200 }
      );
    }
    if (u === 'https://vid999.rotated-hdvb-host.org/playlist/tokMovie123.txt') {
      const hdrs = new Headers(init?.headers || {});
      seenCsrf.push(hdrs.get('X-CSRF-TOKEN'));
      assert.equal(init?.method, 'POST');
      return new Response('https://b-401.rotated-hdvb-host.org/stream2/b-401/abc/master.m3u8', { status: 200 });
    }
    if (u === 'https://b-401.rotated-hdvb-host.org/stream2/b-401/abc/master.m3u8') {
      return new Response(SAMPLE_MASTER_M3U8, { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  try {
    const details = await provider.getDetails('https://kinogo.biz/126358-test-movie.html');
    assert.equal(details.title, 'Тестовый фильм');
    assert.equal(details.poster, 'https://kinogo.biz/uploads/test.jpg');

    const stream = await provider.getStream({
      mediaId: details.id,
      translatorId: details.translators[0].id,
      title: details.title,
      year: 2026,
    });
    assert.equal(stream.sourceName, 'Kinogo HDVB');
    assert.deepEqual(seenCsrf, ['csrf-movie-key']);
    assert.ok(stream.streams.some((s) => s.quality === '1080p'), 'Must resolve 1080p HLS variant');
    assert.ok(stream.streams.some((s) => s.quality === '720p'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v0.16.1 HDVB series playlist parses seasons, episodes, and multiple voiceovers cleanly', async () => {
  const provider = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://kinogo.film/115965-test-series.html') {
      return new Response(
        `<html><body>
          <h1>Тест сериал</h1>
          <div class="sInfo"><span>Жанр: <a>Сериалы</a></span></div>
          <div data-src="https://vid1.hdvb-series.org/serial/0123456789abcdef0123456789abcdef/iframe?d=kinogo.film"></div>
        </body></html>`,
        { status: 200 }
      );
    }
    if (u.startsWith('https://vid1.hdvb-series.org/serial/')) {
      return new Response(
        `<html><body><script>
          var playerConfigs = {"file":"/playlist/series-tree.txt","key":"csrf-series-key"};
          var player = new HDVBPlayer(playerConfigs);
        </script></body></html>`,
        { status: 200 }
      );
    }
    if (u === 'https://vid1.hdvb-series.org/playlist/series-tree.txt') {
      assert.equal(init?.method, 'POST');
      return new Response(
        JSON.stringify([
          {
            title: 'Сезон 1',
            id: '1',
            folder: [
              {
                episode: '1',
                title: '1 серия',
                folder: [
                  { title: 'LostFilm', file: '~s1e1-lostfilm' },
                  { title: 'RHS', file: '~s1e1-rhs' },
                ],
              },
              {
                episode: '2',
                title: '2 серия',
                folder: [{ title: 'RHS', file: '~s1e2-rhs' }],
              },
            ],
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u === 'https://vid1.hdvb-series.org/playlist/s1e2-rhs.txt') {
      return new Response('https://b-10.hdvb-series.org/stream2/s1e2/master.m3u8', { status: 200 });
    }
    if (u === 'https://b-10.hdvb-series.org/stream2/s1e2/master.m3u8') {
      return new Response(SAMPLE_MASTER_M3U8, { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  try {
    const details = await provider.getDetails('https://kinogo.film/115965-test-series.html');
    assert.equal(details.type, 'series');
    assert.equal(details.seasons?.length, 1);
    assert.equal(details.seasons[0].episodes.length, 2);
    assert.ok(details.translators.some((t) => t.name === 'LostFilm'));
    assert.ok(details.translators.some((t) => t.name === 'RHS'));

    const rhs = details.translators.find((t) => t.name === 'RHS');
    const stream = await provider.getStream({
      mediaId: details.id,
      translatorId: rhs.id,
      translatorName: 'RHS',
      season: 1,
      episode: 2,
      title: details.title,
    });
    assert.equal(stream.sourceName, 'Kinogo HDVB');
    assert.ok(stream.streams.some((s) => s.quality === '1080p'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v0.16.1 Collaps 422 circuit breaker fails fast and rezka.ac 2026 movie auto-fails over to Kinogo.biz HDVB', async () => {
  const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac', 'https://kinogo.film', 'https://kinogo.biz']);
  const origFetch = globalThis.fetch;
  let collapsHits = 0;
  let rezkaAjaxHits = 0;

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/ajax/get_cdn_series/')) {
      rezkaAjaxHits++;
      return new Response('Not Found', { status: 404 });
    }
    if (u === 'https://rezka.ac/films/28611-sample-2026.html') {
      return new Response(
        `<html><body>
          <div class="b-post__title"><h1>Новый фильм</h1></div>
          <table class="b-post__info"><tr><td>Дата выхода:</td><td>2026</td></tr></table>
          <iframe src="//api.datavex.ws/embed/movie/95084"></iframe>
        </body></html>`,
        { status: 200 }
      );
    }
    if (u.includes('api.datavex.ws')) {
      collapsHits++;
      return new Response('', { status: 422 });
    }
    // Simulate kinogo.film search down (503) so searchKinogo must fail over to kinogo.biz!
    if (u.startsWith('https://kinogo.film/?do=search')) {
      return new Response('Service Unavailable', { status: 503 });
    }
    if (u.startsWith('https://kinogo.biz/?do=search')) {
      return new Response(
        `<div class="shortstory">
          <div class="shortstory__title"><a href="https://kinogo.biz/77777-novyj-film.html"><h2>Новый фильм (2026)</h2></a></div>
          <div class="shortstory__poster"><img data-src="/uploads/poster.jpg" /></div>
        </div>`,
        { status: 200 }
      );
    }
    if (u === 'https://kinogo.biz/77777-novyj-film.html') {
      return new Response(
        `<html><body>
          <h1>Новый фильм (2026)</h1>
          <li data-src="https://vid2.hdvb-fallback.org/movie/fedcba9876543210fedcba9876543210/iframe"></li>
        </body></html>`,
        { status: 200 }
      );
    }
    if (u.startsWith('https://vid2.hdvb-fallback.org/movie/')) {
      return new Response(
        `<script>let p2aCon = {"file":"~tokFallback","key":"k-fb"}; var p2a = new HDVBPlayer(p2aCon);</script>`,
        { status: 200 }
      );
    }
    if (u === 'https://vid2.hdvb-fallback.org/playlist/tokFallback.txt') {
      return new Response('https://b-2.hdvb-fallback.org/stream2/fb/master.m3u8', { status: 200 });
    }
    if (u === 'https://b-2.hdvb-fallback.org/stream2/fb/master.m3u8') {
      return new Response(SAMPLE_MASTER_M3U8, { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  try {
    const details = await provider.getDetails('https://rezka.ac/films/28611-sample-2026.html');
    const stream = await provider.getStream({
      mediaId: details.id,
      translatorId: details.translators[0]?.id || 0,
      title: details.title,
      year: 2026,
    });
    assert.equal(stream.sourceName, 'Kinogo HDVB');
    assert.ok(stream.streams.some((s) => s.quality === '1080p'));
    assert.equal(rezkaAjaxHits, 0, 'Must not waste requests on nonexistent /ajax/get_cdn_series/ on rezka.ac');
    assert.equal(collapsHits, 1, 'Circuit breaker must block repeated calls to 422 Collaps host');

    // Second Collaps call on same host must skip network completely
    const second = await provider.fetchCollapsPlayerData('https://api.datavex.ws/embed/movie/99999');
    assert.equal(second, null);
    assert.equal(collapsHits, 1, 'Blocked Collaps host must be skipped in 0ms during cooldown');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v0.16.1 OPEN_MIRROR_SEEDS, mirrors.json, checkMirrors (.shortstory), and window.ts HDVB CDN headers are wired', async () => {
  assert.equal(APP_VERSION, '0.16.1');
  assert.ok(OPEN_MIRROR_SEEDS.includes('https://kinogo.biz'), 'OPEN_MIRROR_SEEDS must include https://kinogo.biz');

  const mirrorsJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../mirrors.json'), 'utf8'));
  assert.ok(mirrorsJson.mirrors.includes('https://kinogo.biz'), 'mirrors.json must include https://kinogo.biz');

  const windowSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/window.ts'), 'utf8');
  assert.match(windowSrc, /url\.includes\('\/stream2\/'\)/, 'window.ts must preserve HDVB /stream2/ CDN Referer');

  const androidProxySrc = fs.readFileSync(
    path.resolve(__dirname, '../android/app/src/main/java/com/hdrezka/app/StreamProxyServer.java'),
    'utf8'
  );
  assert.match(androidProxySrc, /lower\.contains\("\/stream2\/"\)/, 'Android StreamProxyServer must preserve HDVB /stream2/ CDN Referer');

  // Verify checkMirrors accepts lowercase .shortstory Kinogo mirrors
  const provider = new RezkaProvider('https://kinogo.biz', ['https://kinogo.biz']);
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response('<html><body><div class="shortstory">' + 'x'.repeat(400) + '</div></body></html>', { status: 200 });
  try {
    const statuses = await provider.checkMirrors(['https://kinogo.biz']);
    assert.equal(statuses[0].isAvailable, true);
    assert.equal(statuses[0].needsVerification, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v0.16.1 kinogo.biz uses /filmy/, /serialy/, /multfilmy/ routes and parses .movie_poster, .movie__info, .description__block & comments', async () => {
  const provider = new RezkaProvider('https://kinogo.biz', ['https://kinogo.biz']);
  const origFetch = globalThis.fetch;
  const requestedPaths = [];

  globalThis.fetch = async (url) => {
    const u = String(url);
    requestedPaths.push(new URL(u).pathname);
    if (u === 'https://kinogo.biz/serialy/') {
      return new Response(
        `<div class="shortstory">
          <div class="shortstory__title"><a href="https://kinogo.biz/55555-test-serial.html"><h2>Тестовый сериал (2026)</h2></a></div>
          <div class="shortstory__poster"><img data-src="/uploads/mini/s.jpg" /></div>
        </div>`,
        { status: 200 }
      );
    }
    if (u === 'https://kinogo.biz/29694--serbskij-film.html') {
      return new Response(
        `<html><body>
          <h1>Тестовый фильм (2010)</h1>
          <div class="movie__info">
            <div class="movie_poster"><img data-src="/uploads/mini/minifull/337/poster.jpg" /></div>
            <div>КП: 6.8 ИМДб: 7.2 Вышел в: 2010 Сняли в: Сербия Длительность: 1 ч 40 мин</div>
            <div class="nd-flex"><b>Жанры:</b><a>Триллер</a> / <a>Детектив</a> / <a>Фильмы</a></div>
          </div>
          <div class="description__block">Подробное описание фильма с kinogo.biz</div>
          <div class="comment"><div class="comment_body"><div class="comment_body-header"><b>Алексей</b></div><div class="comment__text-text">Отличный фильм, рекомендую к просмотру!</div></div></div>
        </body></html>`,
        { status: 200 }
      );
    }
    return new Response('Not Found', { status: 404 });
  };

  try {
    const seriesCat = await provider.getCatalog({ type: 'series', page: 1 });
    assert.ok(requestedPaths.includes('/serialy/'), 'kinogo.biz series catalog must request /serialy/');
    assert.ok(!requestedPaths.includes('/zarubezhnye_serialy/'), 'kinogo.biz must not request 404 /zarubezhnye_serialy/');
    assert.equal(seriesCat.items.length, 1);
    assert.equal(seriesCat.items[0].url, 'https://kinogo.biz/55555-test-serial.html');

    const details = await provider.getDetails('https://kinogo.biz/29694--serbskij-film.html');
    assert.equal(details.poster, 'https://kinogo.biz/uploads/mini/minifull/337/poster.jpg');
    assert.equal(details.year, 2010);
    assert.equal(details.country, 'Сербия');
    assert.equal(details.duration, '1 ч 40 мин');
    assert.equal(details.ratingKp, 6.8);
    assert.equal(details.ratingImdb, 7.2);
    assert.deepEqual(details.genres, ['Триллер', 'Детектив']);
    assert.equal(details.description, 'Подробное описание фильма с kinogo.biz');
    assert.ok(details.reviews.some((r) => r.author === 'Алексей' && r.text.includes('Отличный фильм')));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v0.16.1 resolveKinogoUrl & getKinogoStream fail over to kinogo.biz when kinogo.film returns unrelated hits or broken Cinemar, and parse nested/inline HDVB config', async () => {
  const provider = new RezkaProvider('http://hdstudio.org', ['http://hdstudio.org', 'https://kinogo.film', 'https://kinogo.biz']);
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    // kinogo.film returns an UNRELATED hit for "Тело" (should NOT stop failover to kinogo.biz!)
    if (u.startsWith('https://kinogo.film/?do=search')) {
      return new Response(
        `<div class="shortStory">
          <div class="hTitle"><a href="https://kinogo.film/111-drugoe-kino.html">Другое кино (2015)</a></div>
          <div class="sPoster"><img src="/p.jpg" /></div>
        </div>`,
        { status: 200 }
      );
    }
    if (u.startsWith('https://kinogo.biz/?do=search')) {
      return new Response(
        `<div class="shortstory">
          <div class="shortstory__title"><a href="https://kinogo.biz/88888-telo.html"><h2>Тело (2026)</h2></a></div>
          <div class="shortstory__poster"><img data-src="/telo.jpg" /></div>
        </div>`,
        { status: 200 }
      );
    }
    if (u === 'https://kinogo.biz/88888-telo.html') {
      return new Response(
        `<html><body>
          <h1>Тело (2026)</h1>
          <div data-src="https://vid3.nested-hdvb.org/movie/1234567890abcdef1234567890abcdef/iframe"></div>
        </body></html>`,
        { status: 200 }
      );
    }
    if (u.startsWith('https://vid3.nested-hdvb.org/movie/')) {
      // Inline new HDVBPlayer({...}) with nested braces inside JSON object!
      return new Response(
        `<script>new HDVBPlayer({"file":"~tokNested","key":"k-nested","subtitle":{"ru":"/sub.vtt"},"meta":{"ok":true}});</script>`,
        { status: 200 }
      );
    }
    if (u === 'https://vid3.nested-hdvb.org/playlist/tokNested.txt') {
      assert.equal(init?.method, 'POST');
      return new Response('https://b-3.nested-hdvb.org/stream2/nested/master.m3u8', { status: 200 });
    }
    if (u === 'https://b-3.nested-hdvb.org/stream2/nested/master.m3u8') {
      return new Response(SAMPLE_MASTER_M3U8, { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  try {
    const stream = await provider.getStream({
      mediaId: 'hdstudio-38-1-0-2348',
      translatorId: 3001,
      title: 'Тело',
      year: 2026,
    });
    assert.equal(stream.sourceName, 'Kinogo HDVB');
    assert.ok(stream.streams.some((s) => s.quality === '1080p'));
  } finally {
    globalThis.fetch = origFetch;
  }
});
