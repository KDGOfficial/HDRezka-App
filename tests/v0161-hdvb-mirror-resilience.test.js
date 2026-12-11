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

const { RezkaProvider, isAdTranslatorName, parseCollapsEmbedHtml } = loadTs('src/core/providers/rezka/provider.ts');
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

const SAMPLE_COLLAPS_MOVIE_HTML = `
  <script>
    var lok = 1, tok123 = "4deb7c15";
    function add(o,k){ o[k] += '&' + tok123; }
    source: { hls: "https:\\/\\/hye1eaipby4w.interkh.com\\/12_05_26\\/test.mp4\\/master.m3u8?t=1797885682", audio: {"names":["Дубляж","Pinco Casino Studio","LostFilm"]}, cc: [] }
  </script>
`;

const SAMPLE_COLLAPS_SERIES_HTML = `
  <script>
    var lok = 1, tok123 = "4deb7c15";
    function add(o,k){ o[k] += '&' + tok123; }
    seasons:[{"season":1,"episodes":[
      {"episode":1,"hls":"https://hye1eaipby4w.interkh.com/01/ep1.mp4/master.m3u8?t=1797885682","audio":{"names":["LostFilm","RHS","1xBet Studio"]},"cc":[]},
      {"episode":2,"hls":"https://hye1eaipby4w.interkh.com/01/ep2.mp4/master.m3u8?t=1797885682","audio":{"names":["LostFilm","RHS","1xBet Studio"]},"cc":[]}
    ]}], audio: {}
  </script>
`;

test('v0.16.2 Collaps rotates 422 api.datavex.ws to working api.kinogram.best and remembers preferred host', async () => {
  const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac', 'https://kinogo.film', 'https://kinogo.biz']);
  const origFetch = globalThis.fetch;
  let datavexHits = 0;
  let kinogramHits = 0;
  let seenHlsReferer = '';

  globalThis.fetch = async (url, init) => {
    const u = String(url);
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
      datavexHits++;
      return new Response('', { status: 422 });
    }
    if (u.startsWith('https://api.kinogram.best/embed/movie/')) {
      kinogramHits++;
      return new Response(SAMPLE_COLLAPS_MOVIE_HTML, { status: 200 });
    }
    if (u.includes('interkh.com')) {
      const hdrs = new Headers(init?.headers || {});
      seenHlsReferer = hdrs.get('Referer') || '';
      return new Response(SAMPLE_MASTER_M3U8, { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  try {
    const details = await provider.getDetails('https://rezka.ac/films/28611-sample-2026.html');
    assert.ok(details.translators.some((t) => t.name === 'Дубляж'));
    assert.ok(
      !details.translators.some((t) => /pinco/i.test(t.name)),
      'Casino-branded voiceover must be filtered out when clean dubs exist'
    );

    const stream = await provider.getStream({
      mediaId: details.id,
      translatorId: details.translators[0].id,
      title: details.title,
      year: 2026,
    });
    assert.ok(stream.streams.some((s) => s.quality === '1080p'), 'Must resolve 1080p clean Collaps HLS');
    assert.equal(seenHlsReferer, 'https://api.kinogram.best/', 'HLS Referer must use working Collaps origin');
    assert.equal(datavexHits, 1, '422 host must be tried once and placed in cooldown');
    assert.equal(kinogramHits, 1);

    // Subsequent Collaps lookup on another movie must go straight to api.kinogram.best without hitting api.datavex.ws
    const second = await provider.fetchCollapsPlayerData('https://api.datavex.ws/embed/movie/99999');
    assert.ok(second, 'Second lookup must succeed directly on api.kinogram.best');
    assert.equal(datavexHits, 1, 'Must not re-hit 422 api.datavex.ws once api.kinogram.best is preferred');
    assert.equal(kinogramHits, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v0.16.2 Kinogo uses embedded clean Collaps directly and NEVER falls back to ad-bearing HDVB (Pinco Casino)', async () => {
  const provider = new RezkaProvider('https://kinogo.biz', ['https://kinogo.biz', 'https://kinogo.film']);
  const origFetch = globalThis.fetch;
  let hdvbHits = 0;

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u === 'https://kinogo.biz/126358-clean-movie.html') {
      return new Response(
        `<html><body>
          <h1>Чистый фильм (2026)</h1>
          <div class="movie_poster"><img data-src="/uploads/clean.jpg" /></div>
          <iframe src="https://cinemar.cc/embed/999/+abc"></iframe>
          <iframe src="https://api.datavex.ws/embed/movie/87290"></iframe>
          <li data-src="https://vid999.sevstar933krop.com/movie/abcdef0123456789abcdef0123456789/iframe"></li>
        </body></html>`,
        { status: 200 }
      );
    }
    if (u === 'https://kinogo.biz/99999-hdvb-only.html') {
      return new Response(
        `<html><body>
          <h1>Только HDVB (2026)</h1>
          <li data-src="https://vid999.sevstar933krop.com/movie/abcdef0123456789abcdef0123456789/iframe"></li>
        </body></html>`,
        { status: 200 }
      );
    }
    if (u.includes('sevstar933krop.com')) {
      hdvbHits++;
      return new Response(`<script>let p2aCon = {"file":"~tok","key":"k"};</script>`, { status: 200 });
    }
    if (u.includes('api.datavex.ws')) {
      return new Response('', { status: 422 });
    }
    if (u === 'https://api.kinogram.best/embed/movie/87290') {
      return new Response(SAMPLE_COLLAPS_SERIES_HTML, { status: 200 });
    }
    if (u.includes('interkh.com')) {
      return new Response(SAMPLE_MASTER_M3U8, { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  try {
    const details = await provider.getDetails('https://kinogo.biz/126358-clean-movie.html');
    assert.equal(details.type, 'series');
    assert.equal(details.seasons?.length, 1);
    assert.equal(details.seasons[0].episodes.length, 2);
    assert.ok(details.translators.some((t) => t.name === 'RHS'));
    assert.ok(!details.translators.some((t) => /1xbet/i.test(t.name)), '1xBet dub must be filtered out');

    const stream = await provider.getStream({
      mediaId: details.id,
      translatorName: 'RHS',
      season: 1,
      episode: 2,
      title: details.title,
    });
    assert.equal(stream.sourceName, 'HDStudio / Collaps');
    assert.ok(stream.streams.some((s) => s.quality === '1080p'));
    assert.equal(hdvbHits, 0, 'Must NEVER touch ad-bearing HDVB balancer');

    // Even when a page ONLY has HDVB, extractKinogoPlayerTree must refuse it (no Pinco Casino ads)
    const hdvbOnlyStream = await provider.getKinogoStream('https://kinogo.biz/99999-hdvb-only.html', {});
    assert.equal(hdvbOnlyStream, null, 'Must never serve HDVB stream with baked-in casino ads');
    assert.equal(hdvbHits, 0, 'Must never fetch HDVB iframe');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v0.16.2 isAdTranslatorName filters casino-branded dubs when clean alternatives exist', () => {
  assert.equal(isAdTranslatorName('Pinco Casino Studio'), true);
  assert.equal(isAdTranslatorName('1xBet'), true);
  assert.equal(isAdTranslatorName('Dragon Money Studio'), true);
  assert.equal(isAdTranslatorName('Mostbet Dub'), true);
  assert.equal(isAdTranslatorName('LostFilm'), false);
  assert.equal(isAdTranslatorName('HDRezka Studio'), false);
  assert.equal(isAdTranslatorName('Дубляж'), false);

  const parsed = parseCollapsEmbedHtml(SAMPLE_COLLAPS_MOVIE_HTML);
  assert.ok(parsed);
  assert.deepEqual(
    parsed.translators.map((t) => t.name),
    ['Дубляж', 'LostFilm']
  );
});

test('v0.16.2 OPEN_MIRROR_SEEDS, mirrors.json, checkMirrors (.shortstory), and window/Android kinogram.best CDN headers are wired', async () => {
  assert.equal(APP_VERSION, '0.16.2');
  assert.ok(OPEN_MIRROR_SEEDS.includes('https://kinogo.biz'), 'OPEN_MIRROR_SEEDS must include https://kinogo.biz');

  const mirrorsJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../mirrors.json'), 'utf8'));
  assert.ok(mirrorsJson.mirrors.includes('https://kinogo.biz'), 'mirrors.json must include https://kinogo.biz');

  const windowSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/window.ts'), 'utf8');
  assert.match(windowSrc, /url\.includes\('kinogram\.best'\)/, 'window.ts must route kinogram.best Collaps headers');

  const androidProxySrc = fs.readFileSync(
    path.resolve(__dirname, '../android/app/src/main/java/com/hdrezka/app/StreamProxyServer.java'),
    'utf8'
  );
  assert.match(androidProxySrc, /lower\.contains\("kinogram\.best"\)/, 'Android StreamProxyServer must route kinogram.best Collaps headers');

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

test('v0.16.2 kinogo.biz uses /filmy/, /serialy/, /multfilmy/ routes and parses .movie_poster, .movie__info, .description__block & comments', async () => {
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

test('v0.16.2 resolveKinogoUrl & getKinogoStream fail over to kinogo.biz clean Collaps when kinogo.film returns unrelated hits', async () => {
  const provider = new RezkaProvider('http://hdstudio.org', ['http://hdstudio.org', 'https://kinogo.film', 'https://kinogo.biz']);
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (url) => {
    const u = String(url);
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
          <iframe src="https://api.datavex.ws/embed/movie/91234"></iframe>
        </body></html>`,
        { status: 200 }
      );
    }
    if (u.includes('api.datavex.ws')) {
      return new Response('', { status: 422 });
    }
    if (u === 'https://api.kinogram.best/embed/movie/91234') {
      return new Response(SAMPLE_COLLAPS_MOVIE_HTML, { status: 200 });
    }
    if (u.includes('interkh.com')) {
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
    assert.equal(stream.sourceName, 'HDStudio / Collaps');
    assert.ok(stream.streams.some((s) => s.quality === '1080p'));
  } finally {
    globalThis.fetch = origFetch;
  }
});
