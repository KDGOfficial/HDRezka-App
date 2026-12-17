const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const rootDir = path.resolve(__dirname, '..');

function loadTsModule(relPath, external = []) {
  const res = esbuild.buildSync({
    entryPoints: [path.join(rootDir, relPath)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external,
  });
  const m = { exports: {} };
  const fn = new Function('module', 'exports', 'require', res.outputFiles[0].text);
  fn(m, m.exports, require);
  return m.exports;
}

const { RezkaProvider } = loadTsModule('src/core/providers/rezka/provider.ts', ['cheerio', 'electron']);
const { mergeSeasons } = loadTsModule('src/shared/utils/index.ts');

test('getSeriesEpisodes merges cached Collaps seasons when HDRezka ajax returns truncated seasons for a translator', async () => {
  const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
  const origFetch = globalThis.fetch;

  const collapsHtml = `
    <script>
      makePlayer({
        seasons: [
          {"season":1,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s1e1.m3u8","audio":{"names":["LostFilm"]},"cc":[]}]},
          {"season":2,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s2e1.m3u8","audio":{"names":["LostFilm"]},"cc":[]}]},
          {"season":3,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s3e1.m3u8","audio":{"names":["LostFilm"]},"cc":[]}]}
        ]
      });
    </script>
  `;

  globalThis.fetch = async (input) => {
    const u = String(input);
    if (u.includes('/embed/kp/999111')) {
      return new Response(collapsHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('/ajax/get_cdn_series/')) {
      return new Response(
        JSON.stringify({
          success: true,
          seasons: '<li class="b-simple_season__item" data-tab_id="1">Сезон 1</li>',
          episodes: '<li class="b-simple_episode__item" data-season_id="1" data-episode_id="1">Серия 1</li>',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('', { status: 404 });
  };

  try {
    // Seed kpIdCache as getDetailsUncached does for rezka.ac / rezka.ai series
    provider.kpIdCache.set('12345', '999111');
    const seasons = await provider.getSeriesEpisodes('12345', 56);
    assert.deepEqual(
      seasons.map((s) => s.id),
      [1, 2, 3],
      'All 3 seasons must remain visible after translator episode fetch'
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('getSeriesEpisodes falls back to Collaps seasons when HDRezka ajax fails, and returns [] when no kpId exists', async () => {
  const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
  const origFetch = globalThis.fetch;

  const collapsHtml = `
    <script>
      makePlayer({
        seasons: [
          {"season":1,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s1e1.m3u8","audio":{"names":["Дубляж"]},"cc":[]}]},
          {"season":2,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s2e1.m3u8","audio":{"names":["Дубляж"]},"cc":[]}]}
        ]
      });
    </script>
  `;

  globalThis.fetch = async (input) => {
    const u = String(input);
    if (u.includes('/embed/kp/555222')) {
      return new Response(collapsHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('/ajax/get_cdn_series/')) {
      return new Response(JSON.stringify({ success: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('', { status: 500 });
  };

  try {
    provider.kpIdCache.set('77777', '555222');
    const fallbackSeasons = await provider.getSeriesEpisodes('77777', 111);
    assert.deepEqual(
      fallbackSeasons.map((s) => s.id),
      [1, 2],
      'Should fall back to Collaps seasons when ajax returns success:false'
    );

    const emptySeasons = await provider.getSeriesEpisodes('88888', 111);
    assert.deepEqual(emptySeasons, [], 'Should return [] cleanly when neither ajax nor kpId has seasons');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('getSeriesEpisodes preserves cached Kinogo/anime seasons even when no kpId exists and ajax returns truncated or failed result', async () => {
  const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
  const origFetch = globalThis.fetch;

  let failAjax = false;
  globalThis.fetch = async (input) => {
    const u = String(input);
    if (u.includes('/ajax/get_cdn_series/')) {
      if (failAjax) {
        return new Response(JSON.stringify({ success: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          success: true,
          seasons: '<li class="b-simple_season__item" data-tab_id="1">Сезон 1</li>',
          episodes:
            '<li class="b-simple_episode__item" data-season_id="1" data-episode_id="1">Серия 1</li>' +
            '<li class="b-simple_episode__item" data-season_id="1" data-episode_id="2">Серия 2</li>',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('', { status: 404 });
  };

  try {
    // Simulate getDetails() having cached 4 seasons (e.g. from Kinogo/YummyAnime enrichment without kpId)
    provider.storeDetailsCache('33333', {
      id: '33333',
      title: 'Test Series',
      type: 'series',
      translators: [{ id: 56, name: 'Дубляж', premium: false }],
      seasons: [
        { id: 1, title: 'Сезон 1', episodes: [{ id: 1, episodeId: 1, seasonId: 1, title: 'Серия 1' }] },
        { id: 2, title: 'Сезон 2', episodes: [{ id: 1, episodeId: 1, seasonId: 2, title: 'Серия 1' }] },
        { id: 3, title: 'Сезон 3', episodes: [{ id: 1, episodeId: 1, seasonId: 3, title: 'Серия 1' }] },
        { id: 4, title: 'Сезон 4', episodes: [{ id: 1, episodeId: 1, seasonId: 4, title: 'Серия 1' }] },
      ],
    });

    const merged = await provider.getSeriesEpisodes('33333', 56);
    assert.deepEqual(
      merged.map((s) => s.id),
      [1, 2, 3, 4],
      'All 4 cached seasons must be preserved when ajax returns only Season 1'
    );
    assert.deepEqual(
      merged[0].episodes.map((e) => e.episodeId),
      [1, 2],
      'Season 1 episodes from ajax should be merged with cached seasons'
    );

    failAjax = true;
    const fallback = await provider.getSeriesEpisodes('33333', 56);
    assert.deepEqual(
      fallback.map((s) => s.id),
      [1, 2, 3, 4],
      'Should fall back to cached details seasons when ajax fails and no kpId exists'
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('mergeSeasons preserves all seasons and merges episodes cleanly across translator and fallback lists', () => {
  const fromTranslator = [
    { id: 1, title: 'Сезон 1', episodes: [{ id: 1, episodeId: 1, seasonId: 1, title: 'Серия 1' }] },
  ];
  const fromDetails = [
    {
      id: 1,
      title: 'Сезон 1',
      episodes: [
        { id: 1, episodeId: 1, seasonId: 1, title: 'Серия 1' },
        { id: 2, episodeId: 2, seasonId: 1, title: 'Серия 2' },
      ],
    },
    { id: 2, title: 'Сезон 2', episodes: [{ id: 1, episodeId: 1, seasonId: 2, title: 'Серия 1' }] },
    { id: 3, title: 'Сезон 3', episodes: [{ id: 1, episodeId: 1, seasonId: 3, title: 'Серия 1' }] },
  ];

  const merged = mergeSeasons(fromTranslator, fromDetails);
  assert.deepEqual(merged.map((s) => s.id), [1, 2, 3]);
  assert.deepEqual(merged[0].episodes.map((e) => e.episodeId), [1, 2]);
});

test('Android season selector CSS, SeriesNavigationPanel, VideoPlayer, DetailsPage, and usePlayerStore prevent hidden or dropped seasons', () => {
  const cssSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/styles/globals.css'), 'utf8');
  const navSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/SeriesNavigationPanel.tsx'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const detailsSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const playerStoreSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/stores/usePlayerStore.ts'), 'utf8');

  // 1. Android disables risky scroll-driven mask on .tabs-scroll-fade and allows clean horizontal touch panning
  assert.match(cssSrc, /\.tabs-scroll-fade\s*\{[\s\S]*?touch-action:\s*pan-x;/);
  assert.match(
    cssSrc,
    /html\[data-platform="android"\]\s+\.tabs-scroll-fade,\s*\.platform-mobile\s+\.tabs-scroll-fade\s*\{[\s\S]*?mask:\s*none;/
  );

  // 2. VideoPlayer .player-popup stays inside bounds on both portrait (max-width: 520px, with safe-area-inset) and landscape (max-height: 460px) phones
  assert.match(cssSrc, /\.player-popup\s*\{[\s\S]*?max-height:\s*calc\(100vh - 6\.75rem\);/);
  assert.match(cssSrc, /@container player \(max-height: 460px\)\s*\{[\s\S]*?\.player-popup\s*\{[\s\S]*?max-height:\s*calc\(100cqb - 4\.75rem\);/);
  assert.match(
    cssSrc,
    /@container player \(max-width: 520px\)[\s\S]*?\.player-popup\s*\{[\s\S]*?bottom:\s*calc\(7\.5rem \+ env\(safe-area-inset-bottom, 0px\)\);[\s\S]*?max-height:\s*calc\(100cqb - 8\.5rem - env\(safe-area-inset-top, 0px\) - env\(safe-area-inset-bottom, 0px\)\);/
  );

  // 3. SeriesNavigationPanel keeps native <select> visible on Android even in landscape/tablet (>= 640px) and observes orientation/resize/mutations
  assert.match(navSrc, /isAndroid \|\| seasons\.length > 8/);
  assert.match(navSrc, /window\.addEventListener\('orientationchange',\s*syncMetrics\)/);
  assert.match(navSrc, /new MutationObserver\(syncMetrics\)/);

  // 4. VideoPlayer Episodes popup keeps native <select> visible on Android even in landscape/tablet (>= 640px)
  assert.match(playerSrc, /isAndroidPlatform\(\) \|\| mediaDetails\.seasons\.length > 6/);
  assert.match(playerSrc, /<select[\s\S]*?aria-label=\{t\.player\.selectSeason\}[\s\S]*?value=\{menuSeason\.id\}/);

  // 5. DetailsPage and usePlayerStore merge getSeriesEpisodes() with existing seasons instead of overwriting
  assert.match(detailsSrc, /mergeSeasons\(newSeasons,\s*(?:details|data)\.seasons\)/);
  assert.match(playerStoreSrc, /mergeSeasons\(newSeasons,\s*mediaDetails\.seasons\)/);
});

test('getKinogoDetails enriches playerless kinogo.biz series from sibling kinogo.film Collaps embed and preserves all seasons in getSeriesEpisodes', async () => {
  const provider = new RezkaProvider('https://kinogo.biz', ['https://kinogo.biz', 'https://kinogo.film']);
  const origFetch = globalThis.fetch;

  const kinogoBizHtml = `
    <html><body>
      <h1>Как приручить лису (1-2 сезон)</h1>
      <div class="movie__info">Вышел в: 2025</div>
      <div class="nd-flex">Жанры: Сериалы / Детектив</div>
      <div class="player-container"><iframe data-src="https://www.youtube.com/embed/trailer123"></iframe></div>
    </body></html>
  `;
  const kinogoFilmSearchHtml = `
    <div class="shortStory">
      <div class="hTitle"><h2><a href="https://kinogo.film/119089-kak-priruchit-lisu.html">Как приручить лису (1-2 сезон)</a></h2></div>
      <div class="sInfo"><span>Год выпуска: 2024</span><span>Жанр: <a href="#">Сериалы</a></span></div>
    </div>
  `;
  const kinogoFilmPageHtml = `
    <html><body>
      <h1>Как приручить лису (1-2 сезон)</h1>
      <iframe data-src="https://api.datavex.ws/embed/movie/85732"></iframe>
    </body></html>
  `;
  const collapsHtml = `
    <script>
      makePlayer({
        seasons: [
          {"season":2,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s2e1.m3u8","audio":{"names":["Рус. Оригинальный"]},"cc":[]},{"episode":"2","hls":"https://cdn.example.com/s2e2.m3u8","audio":{"names":["Рус. Оригинальный"]},"cc":[]}]},
          {"season":1,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s1e1.m3u8","audio":{"names":["Рус. Оригинальный"]},"cc":[]}]}
        ]
      });
    </script>
  `;

  globalThis.fetch = async (input) => {
    const u = String(input);
    if (u.includes('kinogo.biz/123328--kak-priruchit-lisu.html')) {
      return new Response(kinogoBizHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('kinogo.film/?do=search')) {
      return new Response(kinogoFilmSearchHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('kinogo.film/119089-kak-priruchit-lisu.html')) {
      return new Response(kinogoFilmPageHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('api.datavex.ws/embed/movie/85732')) {
      return new Response('', { status: 422 });
    }
    if (u.includes('api.kinogram.best/embed/movie/85732')) {
      return new Response(collapsHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    return new Response('', { status: 404 });
  };

  try {
    const details = await provider.getDetails('https://kinogo.biz/123328--kak-priruchit-lisu.html');
    assert.equal(details.type, 'series');
    assert.deepEqual(
      (details.seasons || []).map((s) => ({ id: s.id, eps: s.episodes.length })),
      [
        { id: 1, eps: 1 },
        { id: 2, eps: 2 },
      ],
      'kinogo.biz series without player must inherit all seasons from sibling kinogo.film Collaps embed'
    );
    assert.equal(
      provider.collapsEmbedUrlCache.get('123328'),
      'https://api.datavex.ws/embed/movie/85732',
      'Sibling Collaps embed URL must be cached under the kinogo.biz media id for playback and episode refresh'
    );

    const eps = await provider.getSeriesEpisodes('123328', 1);
    assert.deepEqual(
      eps.map((s) => s.id),
      [1, 2],
      'getSeriesEpisodes must resolve all seasons from collapsEmbedUrlCache even without kpIdCache'
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('getDetails on rezka.ac enriches seasons from Kinogo Collaps embed when Cinemar has no #2 playlist and caches richer Collaps URL', async () => {
  const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac', 'https://kinogo.film']);
  const origFetch = globalThis.fetch;

  const rezkaHtml = `
    <html><body>
      <div class="b-post__title"><h1>Тестовый сериал</h1></div>
      <div class="b-post__origtitle">Test Series</div>
      <table class="b-post__info"><tr><td>Дата выхода:</td><td>2024</td></tr></table>
      <iframe src="https://api.embf.net/embed/movie/10001"></iframe>
    </body></html>
  `;
  const oldOneSeasonCollaps = `
    <script>
      makePlayer({
        seasons: [
          {"season":1,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/old-s1e1.m3u8","audio":{"names":["Дубляж"]},"cc":[]}]}
        ]
      });
    </script>
  `;
  const kinogoSearchHtml = `
    <div class="shortStory">
      <div class="hTitle"><h2><a href="https://kinogo.film/55501-test-series.html">Тестовый сериал (1-2 сезон)</a></h2></div>
      <div class="sInfo"><span>Год выпуска: 2024</span><span>Жанр: <a href="#">Сериалы</a></span></div>
    </div>
  `;
  const kinogoPageHtml = `
    <html><body>
      <h1>Тестовый сериал (1-2 сезон)</h1>
      <iframe data-src="https://cinemar.cc/embed/999/+broken"></iframe>
      <iframe data-src="https://api.kinogram.best/embed/movie/20002"></iframe>
    </body></html>
  `;
  const newerTwoSeasonCollaps = `
    <script>
      makePlayer({
        seasons: [
          {"season":1,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/new-s1e1.m3u8","audio":{"names":["Дубляж"]},"cc":[]}]},
          {"season":2,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/new-s2e1.m3u8","audio":{"names":["Дубляж"]},"cc":[]}]}
        ]
      });
    </script>
  `;

  globalThis.fetch = async (input) => {
    const u = String(input);
    if (u.includes('rezka.ac/series/55501-test-series.html')) {
      return new Response(rezkaHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('/embed/movie/10001')) {
      return new Response(oldOneSeasonCollaps, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('kinogo.film/?do=search')) {
      return new Response(kinogoSearchHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('kinogo.film/55501-test-series.html')) {
      return new Response(kinogoPageHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('cinemar.cc/embed/999')) {
      return new Response('<html><body>no file here</body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('/embed/movie/20002')) {
      return new Response(newerTwoSeasonCollaps, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    return new Response('', { status: 404 });
  };

  try {
    const details = await provider.getDetails('https://rezka.ac/series/55501-test-series.html');
    assert.deepEqual(
      (details.seasons || []).map((s) => s.id),
      [1, 2],
      'rezka.ac series with 1-season embed must merge Season 2 from Kinogo Collaps embed'
    );
    assert.equal(
      provider.collapsEmbedUrlCache.get('55501'),
      'https://api.kinogram.best/embed/movie/20002',
      'Richer 2-season Collaps URL from Kinogo must replace older 1-season embed in cache'
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('fetchCollapsPlayerData expires negative cache quickly so transient mobile failures do not drop seasons for 15 minutes', async () => {
  const provider = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
  const origFetch = globalThis.fetch;
  let shouldSucceed = false;

  const collapsHtml = `
    <script>
      makePlayer({
        seasons: [
          {"season":1,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s1e1.m3u8","audio":{"names":["Дубляж"]},"cc":[]}]},
          {"season":2,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s2e1.m3u8","audio":{"names":["Дубляж"]},"cc":[]}]}
        ]
      });
    </script>
  `;

  globalThis.fetch = async (input) => {
    const u = String(input);
    if (u.includes('/embed/movie/77701')) {
      if (!shouldSucceed) return new Response('', { status: 503 });
      return new Response(collapsHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    return new Response('', { status: 404 });
  };

  try {
    const first = await provider.fetchCollapsPlayerData('https://api.kinogram.best/embed/movie/77701');
    assert.equal(first, null, 'Initial transient failure returns null');

    // Simulate 20 seconds passing (much less than 15 minutes)
    const entry = provider.collapsPlayerCache.get('https://api.kinogram.best/embed/movie/77701');
    assert.ok(entry, 'Negative cache entry exists');
    entry.ts = Date.now() - 20 * 1000;
    shouldSucceed = true;

    const retry = await provider.fetchCollapsPlayerData('https://api.kinogram.best/embed/movie/77701');
    assert.deepEqual(
      (retry?.seasons || []).map((s) => s.id),
      [1, 2],
      'Retry after short negative-cache window must recover both seasons'
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('getKinogoDetails checks sibling Kinogo host when primary Collaps only has 1 season and replaces stale collapsEmbedUrlCache', async () => {
  const provider = new RezkaProvider('https://kinogo.biz', ['https://kinogo.biz', 'https://kinogo.film']);
  const origFetch = globalThis.fetch;

  const kinogoBizHtml = `
    <html><body>
      <h1>Как приручить лису (1-2 сезон)</h1>
      <div class="movie__info">Вышел в: 2025</div>
      <div class="nd-flex">Жанры: Сериалы / Детектив</div>
      <iframe data-src="https://api.kinogram.best/embed/movie/11101"></iframe>
    </body></html>
  `;
  const oneSeasonCollaps = `
    <script>
      makePlayer({
        seasons: [
          {"season":1,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s1e1.m3u8","audio":{"names":["Рус. Оригинальный"]},"cc":[]}]}
        ]
      });
    </script>
  `;
  const kinogoFilmSearchHtml = `
    <div class="shortStory">
      <div class="hTitle"><h2><a href="https://kinogo.film/119089-kak-priruchit-lisu.html">Как приручить лису (1-2 сезон)</a></h2></div>
      <div class="sInfo"><span>Год выпуска: 2024</span><span>Жанр: <a href="#">Сериалы</a></span></div>
    </div>
  `;
  const kinogoFilmPageHtml = `
    <html><body>
      <h1>Как приручить лису (1-2 сезон)</h1>
      <iframe data-src="https://api.kinogram.best/embed/movie/85732"></iframe>
    </body></html>
  `;
  const twoSeasonCollaps = `
    <script>
      makePlayer({
        seasons: [
          {"season":1,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s1e1.m3u8","audio":{"names":["Рус. Оригинальный"]},"cc":[]}]},
          {"season":2,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s2e1.m3u8","audio":{"names":["Рус. Оригинальный"]},"cc":[]}]}
        ]
      });
    </script>
  `;

  globalThis.fetch = async (input) => {
    const u = String(input);
    if (u.includes('kinogo.biz/123328--kak-priruchit-lisu.html')) {
      return new Response(kinogoBizHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('/embed/movie/11101')) {
      return new Response(oneSeasonCollaps, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('kinogo.film/?do=search')) {
      return new Response(kinogoFilmSearchHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('kinogo.film/119089-kak-priruchit-lisu.html')) {
      return new Response(kinogoFilmPageHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('/embed/movie/85732')) {
      return new Response(twoSeasonCollaps, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    return new Response('', { status: 404 });
  };

  try {
    const details = await provider.getDetails('https://kinogo.biz/123328--kak-priruchit-lisu.html');
    assert.deepEqual(
      (details.seasons || []).map((s) => s.id),
      [1, 2],
      '1-season Kinogo host must enrich Season 2 from sibling Kinogo host'
    );
    assert.equal(
      provider.collapsEmbedUrlCache.get('123328'),
      'https://api.kinogram.best/embed/movie/85732',
      'Richer 2-season sibling Collaps URL must overwrite stale 1-season URL in collapsEmbedUrlCache'
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('fetchKinogoEnrichment does not stop early on kinogo.biz 1-season/failed Collaps when kinogo.film has 2 seasons', async () => {
  const provider = new RezkaProvider('https://kinogo.biz', ['https://kinogo.biz', 'https://kinogo.film']);
  const origFetch = globalThis.fetch;

  const kinogoBizSearchHtml = `
    <div class="shortStory">
      <div class="hTitle"><h2><a href="https://kinogo.biz/123328--kak-priruchit-lisu.html">Как приручить лису</a></h2></div>
      <div class="sInfo"><span>Год выпуска: 2025</span><span>Жанр: <a href="#">Сериалы</a></span></div>
    </div>
  `;
  const kinogoBizPageHtml = `
    <html><body>
      <h1>Как приручить лису</h1>
      <iframe data-src="https://api.kinogram.best/embed/movie/44401"></iframe>
    </body></html>
  `;
  const kinogoFilmSearchHtml = `
    <div class="shortStory">
      <div class="hTitle"><h2><a href="https://kinogo.film/119089-kak-priruchit-lisu.html">Как приручить лису (1-2 сезон)</a></h2></div>
      <div class="sInfo"><span>Год выпуска: 2024</span><span>Жанр: <a href="#">Сериалы</a></span></div>
    </div>
  `;
  const kinogoFilmPageHtml = `
    <html><body>
      <h1>Как приручить лису (1-2 сезон)</h1>
      <iframe data-src="https://api.kinogram.best/embed/movie/85732"></iframe>
    </body></html>
  `;
  const twoSeasonCollaps = `
    <script>
      makePlayer({
        seasons: [
          {"season":1,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s1e1.m3u8","audio":{"names":["Рус. Оригинальный"]},"cc":[]}]},
          {"season":2,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s2e1.m3u8","audio":{"names":["Рус. Оригинальный"]},"cc":[]}]}
        ]
      });
    </script>
  `;

  globalThis.fetch = async (input) => {
    const u = String(input);
    if (u.includes('kinogo.biz/?do=search')) {
      return new Response(kinogoBizSearchHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('kinogo.biz/123328--kak-priruchit-lisu.html')) {
      return new Response(kinogoBizPageHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('/embed/movie/44401')) {
      return new Response('', { status: 503 });
    }
    if (u.includes('kinogo.film/?do=search')) {
      return new Response(kinogoFilmSearchHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('kinogo.film/119089-kak-priruchit-lisu.html')) {
      return new Response(kinogoFilmPageHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('/embed/movie/85732')) {
      return new Response(twoSeasonCollaps, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    return new Response('', { status: 404 });
  };

  try {
    const enriched = await provider.fetchKinogoEnrichment(
      { title: 'Как приручить лису', year: 2025, type: 'series' },
      undefined,
      3000
    );
    assert.deepEqual(
      (enriched?.seasons || []).map((s) => s.id),
      [1, 2],
      'fetchKinogoEnrichment must fall through from failed/truncated kinogo.biz to kinogo.film'
    );
    assert.equal(enriched?.collapsUrl, 'https://api.kinogram.best/embed/movie/85732');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('getDetails does not cache empty-season series in detailsCache on transient failure and getSeriesEpisodes falls back to sibling Kinogo', async () => {
  const provider = new RezkaProvider('https://kinogo.biz', ['https://kinogo.biz', 'https://kinogo.film']);
  const origFetch = globalThis.fetch;
  let siblingAvailable = false;

  const kinogoBizHtml = `
    <html><body>
      <h1>Как приручить лису (1-2 сезон)</h1>
      <div class="movie__info">Вышел в: 2025</div>
      <div class="nd-flex">Жанры: Сериалы</div>
      <div class="player-container"></div>
    </body></html>
  `;
  const kinogoFilmSearchHtml = `
    <div class="shortStory">
      <div class="hTitle"><h2><a href="https://kinogo.film/119089-kak-priruchit-lisu.html">Как приручить лису (1-2 сезон)</a></h2></div>
      <div class="sInfo"><span>Год выпуска: 2024</span><span>Жанр: <a href="#">Сериалы</a></span></div>
    </div>
  `;
  const kinogoFilmPageHtml = `
    <html><body>
      <h1>Как приручить лису (1-2 сезон)</h1>
      <iframe data-src="https://api.kinogram.best/embed/movie/85732"></iframe>
    </body></html>
  `;
  const twoSeasonCollaps = `
    <script>
      makePlayer({
        seasons: [
          {"season":1,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s1e1.m3u8","audio":{"names":["Рус. Оригинальный"]},"cc":[]}]},
          {"season":2,"blocked":false,"episodes":[{"episode":"1","hls":"https://cdn.example.com/s2e1.m3u8","audio":{"names":["Рус. Оригинальный"]},"cc":[]}]}
        ]
      });
    </script>
  `;

  globalThis.fetch = async (input) => {
    const u = String(input);
    if (u.includes('kinogo.biz/123328--kak-priruchit-lisu.html')) {
      return new Response(kinogoBizHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (!siblingAvailable) return new Response('', { status: 503 });
    if (u.includes('kinogo.film/?do=search')) {
      return new Response(kinogoFilmSearchHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('kinogo.film/119089-kak-priruchit-lisu.html')) {
      return new Response(kinogoFilmPageHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (u.includes('/embed/movie/85732')) {
      return new Response(twoSeasonCollaps, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    return new Response('', { status: 404 });
  };

  try {
    const first = await provider.getDetails('https://kinogo.biz/123328--kak-priruchit-lisu.html');
    assert.equal(first.type, 'series');
    assert.equal(first.seasons?.length || 0, 0);
    assert.equal(
      provider.getCachedDetails('https://kinogo.biz/123328--kak-priruchit-lisu.html'),
      null,
      'Series with 0 seasons must NOT be cached in 15-minute detailsCache'
    );

    // Now sibling becomes reachable; cold-cache getSeriesEpisodes should recover both seasons
    siblingAvailable = true;
    provider.mediaCache.set('123328', {
      id: '123328',
      title: 'Как приручить лису',
      year: 2025,
      type: 'series',
      url: 'https://kinogo.biz/123328--kak-priruchit-lisu.html',
      poster: '',
    });
    const eps = await provider.getSeriesEpisodes('123328', 1);
    assert.deepEqual(eps.map((s) => s.id), [1, 2], 'Cold-cache getSeriesEpisodes must fall back to sibling Kinogo');

    const second = await provider.getDetails('https://kinogo.biz/123328--kak-priruchit-lisu.html');
    assert.deepEqual((second.seasons || []).map((s) => s.id), [1, 2]);
  } finally {
    globalThis.fetch = origFetch;
  }
});
