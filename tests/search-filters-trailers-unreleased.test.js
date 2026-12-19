const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

function loadTs(relPath) {
  const res = esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, '..', relPath)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', 'sql.js', 'cheerio'],
  });
  const mod = { exports: {} };
  new Function('exports', 'require', 'module', res.outputFiles[0].text)(mod.exports, require, mod);
  return mod.exports;
}

test('matchesSearchFilterType accurately filters films, series, cartoons, all, and trailers', () => {
  const { matchesSearchFilterType } = loadTs('src/shared/utils/index.ts');

  const film = { type: 'films', url: 'https://rezka.ac/films/1-dune.html', genres: ['Фантастика'] };
  const series = { type: 'series', url: 'https://rezka.ac/series/2-severance.html', genres: ['Триллер'] };
  const cartoon = { type: 'cartoons', url: 'https://rezka.ac/cartoons/3-shrek.html', genres: ['Комедия'] };
  const anime = { type: 'animation', url: 'https://aniliberty.top/release/4', genres: ['Аниме'] };
  const cartoonByGenre = { type: 'films', url: 'https://kinogo.film/5.html', genres: ['Мультфильмы', 'Комедия'] };
  const cartoonByInfo = { type: 'films', url: 'https://kinogo.film/7.html', info: '2026, Мультфильм' };
  const upcomingFilm = { type: 'upcoming', url: 'https://rezka.ac/announce/8.html', info: '2026, США, Фантастика' };
  const announceSeries = { type: 'films', url: 'https://rezka.ac/announce/6.html', info: 'Скоро · Сериал' };

  assert.equal(matchesSearchFilterType(film, 'all'), true);
  assert.equal(matchesSearchFilterType(series, 'all'), true);
  assert.equal(matchesSearchFilterType(cartoon, 'all'), true);

  assert.equal(matchesSearchFilterType(film, 'films'), true);
  assert.equal(matchesSearchFilterType(upcomingFilm, 'films'), true);
  assert.equal(matchesSearchFilterType(series, 'films'), false);
  assert.equal(matchesSearchFilterType(cartoon, 'films'), false);
  assert.equal(matchesSearchFilterType(cartoonByGenre, 'films'), false);
  assert.equal(matchesSearchFilterType(cartoonByInfo, 'films'), false);

  assert.equal(matchesSearchFilterType(series, 'series'), true);
  assert.equal(matchesSearchFilterType(announceSeries, 'series'), true);
  assert.equal(matchesSearchFilterType(film, 'series'), false);
  assert.equal(matchesSearchFilterType(cartoon, 'series'), false);
  assert.equal(matchesSearchFilterType(anime, 'series'), false);

  assert.equal(matchesSearchFilterType(cartoon, 'cartoons'), true);
  assert.equal(matchesSearchFilterType(anime, 'cartoons'), true);
  assert.equal(matchesSearchFilterType(cartoonByGenre, 'cartoons'), true);
  assert.equal(matchesSearchFilterType(cartoonByInfo, 'cartoons'), true);
  assert.equal(matchesSearchFilterType(film, 'cartoons'), false);
  assert.equal(matchesSearchFilterType(series, 'cartoons'), false);

  assert.equal(matchesSearchFilterType(film, 'trailers'), false);
});

test('hasStrongSearchMatch distinguishes exact/near matches from unrelated results', () => {
  const { hasStrongSearchMatch } = loadTs('src/shared/utils/index.ts');

  assert.equal(
    hasStrongSearchMatch([{ title: 'Рыцарь Семи Королевств', origTitle: 'A Knight of the Seven Kingdoms' }], 'Рыцарь Семи Королевств'),
    true
  );
  assert.equal(
    hasStrongSearchMatch([{ title: 'Тёмный рыцарь', origTitle: 'The Dark Knight' }], 'Рыцарь Семи Королевств'),
    false
  );
  assert.equal(hasStrongSearchMatch([], 'Гарри Поттер'), false);
});

test('scoreTrailerCandidate ranks official trailers above teasers and rejects reviews/full episodes', () => {
  const { scoreTrailerCandidate } = loadTs('src/shared/utils/index.ts');
  const tokens = ['рыцарь', 'семи', 'королевств'];

  const official = scoreTrailerCandidate(
    { id: '1', title: 'Рыцарь Семи Королевств — Официальный трейлер (2026)', duration: 145 },
    tokens,
    2026
  );
  const review = scoreTrailerCandidate(
    { id: '2', title: 'Рыцарь Семи Королевств обзор и разбор 1 серии', duration: 900 },
    tokens,
    2026
  );
  const tooShort = scoreTrailerCandidate(
    { id: '3', title: 'Рыцарь Семи Королевств тизер', duration: 5 },
    tokens,
    2026
  );
  const unrelatedOfficial = scoreTrailerCandidate(
    { id: '4', title: 'Человек-паук — Официальный русский трейлер (2026)', duration: 150 },
    tokens,
    2026
  );

  assert.ok(official > 100);
  assert.ok(review < 0);
  assert.ok(official > tooShort);
  assert.ok(unrelatedOfficial <= -10, `expected unrelated official trailer to be penalized, got ${unrelatedOfficial}`);
});

test('RezkaProvider.searchAdvanced filters by type and discovers unreleased series with details + trailer', async () => {
  const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const provider = new RezkaProvider();
  provider.setActiveMirror('https://rezka.ac');

  const futureYear = new Date().getFullYear() + 1;

  // Stub mirror searches to return mixed types for one query, and empty for an unreleased series
  provider.fetchHtml = async (url) => {
    if (url.includes(encodeURIComponent('Дюна'))) {
      return `
        <div class="b-content__inline_item" data-id="101">
          <div class="b-content__inline_item-cover"><a href="/films/fiction/101-dune.html"><span class="cat films"></span></a></div>
          <div class="b-content__inline_item-link"><a href="/films/fiction/101-dune.html">Дюна</a><div>2021, США, Фантастика</div></div>
        </div>
        <div class="b-content__inline_item" data-id="102">
          <div class="b-content__inline_item-cover"><a href="/series/fiction/102-dune-prophecy.html"><span class="cat series"></span></a></div>
          <div class="b-content__inline_item-link"><a href="/series/fiction/102-dune-prophecy.html">Дюна: Пророчество</a><div>2024, США, Фантастика</div></div>
        </div>
        <div class="b-content__inline_item" data-id="103">
          <div class="b-content__inline_item-cover"><a href="/cartoons/103-dune-cartoon.html"><span class="cat cartoons"></span></a></div>
          <div class="b-content__inline_item-link"><a href="/cartoons/103-dune-cartoon.html">Дюна Мульт</a><div>2022, США</div></div>
        </div>
      `;
    }
    return '<html><body>No results</body></html>';
  };
  provider.searchKinobase = async () => [];
  provider.searchKinogo = async () => [];
  provider.searchHdStudio = async () => [];
  provider.searchAnimeMirrors = async () => [];
  provider.searchFast = async () => [];

  // 1. Filter by series vs films vs cartoons
  const seriesOnly = await provider.searchAdvanced('Дюна', 1, 'series');
  assert.deepEqual(seriesOnly.items.map((i) => i.id), ['102']);

  const filmsOnly = await provider.searchAdvanced('Дюна', 1, 'films');
  assert.deepEqual(filmsOnly.items.map((i) => i.id), ['101']);

  const cartoonsOnly = await provider.searchAdvanced('Дюна', 1, 'cartoons');
  assert.deepEqual(cartoonsOnly.items.map((i) => i.id), ['103']);

  // 2. Unreleased series not yet on mirrors -> discovered via Wikipedia/TVMaze metadata, opens Details, resolves Trailer
  const origFetch = global.fetch;
  const requestedTrailerQueries = [];
  global.fetch = async (url) => {
    const s = String(url);
    if (s.includes('ru.wikipedia.org/w/api.php')) {
      return {
        ok: true,
        json: async () => ({
          query: {
            pages: {
              '777001': {
                pageid: 777001,
                title: `Рыцарь Семи Королевств (телесериал)`,
                extract: `«Рыцарь Семи Королевств» (англ. A Knight of the Seven Kingdoms) — предстоящий американский телесериал в жанре фэнтези. Премьера состоится 15 января ${futureYear}.`,
                thumbnail: { source: 'https://upload.wikimedia.org/poster.jpg' },
              },
            },
          },
        }),
      };
    }
    if (s.includes('api.tvmaze.com/search/shows')) {
      return { ok: true, json: async () => [] };
    }
    if (s.includes('rutube.ru/api/search/video/')) {
      const qParam = new URL(s).searchParams.get('query') || '';
      requestedTrailerQueries.push(qParam);
      return {
        ok: true,
        json: async () => ({
          results: [
            {
              id: 'rt-unreleased-1',
              title: `Рыцарь Семи Королевств (${futureYear}) — Официальный трейлер сериала`,
              duration: 132,
              thumbnail_url: 'https://rutube.ru/thumb-unreleased.jpg',
            },
            {
              id: 'rt-review-2',
              title: 'Рыцарь Семи Королевств обзор и разбор',
              duration: 1100,
              thumbnail_url: 'https://rutube.ru/thumb-review.jpg',
            },
          ],
        }),
      };
    }
    if (s.includes('rutube.ru/api/play/options/rt-unreleased-1/')) {
      return {
        ok: true,
        json: async () => ({
          thumbnail_url: 'https://rutube.ru/thumb-unreleased.jpg',
          video_balancer: { m3u8: 'https://cdn.rutube.ru/trailer-unreleased/master.m3u8' },
        }),
      };
    }
    return { ok: false, json: async () => ({}) };
  };

  try {
    const unreleasedRes = await provider.searchAdvanced('Рыцарь Семи Королевств', 1, 'series');
    assert.equal(unreleasedRes.items.length, 1);
    const found = unreleasedRes.items[0];
    assert.equal(found.title, 'Рыцарь Семи Королевств');
    assert.equal(found.type, 'series');
    assert.equal(found.isUnreleased, true);
    assert.equal(found.url, 'upcoming://wiki/777001');

    // Open Details from synthetic upcoming URL (works even on a fresh provider instance after app restart)
    const freshProvider = new RezkaProvider();
    const details = await freshProvider.getDetails(found.url);
    assert.equal(details.isUnreleased, true);
    assert.equal(details.type, 'series');
    assert.equal(details.title, 'Рыцарь Семи Королевств');
    assert.equal(details.releaseDate, `15 января ${futureYear}`);

    // Find trailer for this unreleased series (prioritizes "сериал ... трейлер")
    const trailer = await freshProvider.getTrailer({
      title: details.title,
      origTitle: details.origTitle,
      year: details.year,
      type: details.type,
    });
    assert.ok(trailer);
    assert.equal(trailer.streamUrl, 'https://cdn.rutube.ru/trailer-unreleased/master.m3u8');
    assert.equal(trailer.isHls, true);
    assert.match(requestedTrailerQueries[0], /сериал/i);

    // Search trailers directly via searchTrailers + direct rutubeId resolution
    const trailerList = await freshProvider.searchTrailers('Рыцарь Семи Королевств');
    assert.equal(trailerList.length, 1);
    assert.equal(trailerList[0].id, 'rt-unreleased-1');
    assert.equal(trailerList[0].duration, 132);

    const directPlay = await freshProvider.getTrailer({
      rutubeId: trailerList[0].id,
      title: trailerList[0].title,
    });
    assert.ok(directPlay);
    assert.equal(directPlay.streamUrl, 'https://cdn.rutube.ru/trailer-unreleased/master.m3u8');
  } finally {
    global.fetch = origFetch;
  }
});

test('SearchPage, MediaCard, IPC, preload, mobileApi, and translations wire search filters, trailers, and unreleased wishlist', () => {
  const searchSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/SearchPage.tsx'), 'utf8');
  const cardSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/MediaCard.tsx'), 'utf8');
  const detailsSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const ipcSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/ipc/index.ts'), 'utf8');
  const preloadSrc = fs.readFileSync(path.resolve(__dirname, '../src/preload/preload.ts'), 'utf8');
  const mobileSrc = fs.readFileSync(path.resolve(__dirname, '../src/mobile/mobileApi.ts'), 'utf8');
  const { translations } = loadTs('src/renderer/i18n/translations.ts');

  for (const id of ["'all'", "'films'", "'series'", "'cartoons'", "'trailers'"]) {
    assert.ok(searchSrc.includes(`id: ${id}`), `SearchPage missing filter ${id}`);
  }
  assert.match(searchSrc, /window\.api\.searchTrailers/);
  assert.match(searchSrc, /<TrailerModal/);
  assert.match(searchSrc, /rutubeId:\s*item\.id/);
  assert.match(searchSrc, /setSearchQuery\(''\)/);

  assert.match(cardSrc, /EMPTY_WISHLIST/);
  assert.doesNotMatch(cardSrc, /useSettingsStore\([^)]*\|\|\s*\[\s*\]/);
  assert.match(cardSrc, /item\.isUnreleased/);
  assert.match(cardSrc, /handleWishlistClick/);

  assert.match(detailsSrc, /type:\s*details\.type/);
  assert.match(ipcSrc, /SEARCH_TRAILERS/);
  assert.match(preloadSrc, /searchTrailers/);
  assert.match(mobileSrc, /searchTrailers/);

  for (const locale of ['ru', 'uk', 'en']) {
    const s = translations[locale].search;
    for (const key of [
      'filterAll',
      'filterFilms',
      'filterSeries',
      'filterCartoons',
      'filterTrailers',
      'trailerPlaceholder',
      'trailerStartTyping',
      'noTrailersFound',
      'noTrailersDesc',
      'watchTrailer',
    ]) {
      assert.ok(s[key], `${locale}.search.${key} missing`);
    }
  }
});

test('getUpcomingSyntheticDetails resolves released upcoming:// wishlist items to live mirrors and Wikipedia filter rejects already-aired shows', async () => {
  const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const { checkWishlistItemAvailability } = loadTs('src/shared/utils/index.ts');
  const provider = new RezkaProvider();

  const futureYear = new Date().getFullYear() + 2;
  const origFetch = global.fetch;
  let capturedWikiUrl = '';

  global.fetch = async (url) => {
    const s = String(url);
    if (s.includes('api.tvmaze.com/shows/99901')) {
      return {
        ok: true,
        json: async () => ({
          id: 99901,
          name: 'Новый Сериал',
          premiered: '2020-05-01', // already premiered
          status: 'Running',
          type: 'Scripted',
          genres: ['Drama'],
          summary: '<p>Now released.</p>',
        }),
      };
    }
    if (s.includes('ru.wikipedia.org/w/api.php')) {
      capturedWikiUrl = s;
      return {
        ok: true,
        json: async () => ({
          query: {
            pages: {
              '101': {
                pageid: 101,
                title: 'Старый сериал (телесериал)',
                extract: `«Старый сериал» — российский телесериал, выходил с 2015 по 2020 год. Пятый сезон выйдет в ${futureYear} году.`,
              },
            },
          },
        }),
      };
    }
    if (s.includes('api.tvmaze.com/search/shows')) {
      return { ok: true, json: async () => [] };
    }
    return { ok: false, json: async () => ({}) };
  };

  try {
    // 1. Wikipedia search for 'all' must not force both "сериал" and "фильм" AND must reject already-aired shows
    const wikiRes = await provider.searchUpcomingMetadata('Старый сериал', 'all');
    assert.equal(wikiRes.length, 0);
    assert.ok(capturedWikiUrl.includes('ru.wikipedia.org'));
    assert.ok(!decodeURIComponent(capturedWikiUrl).includes('сериал фильм'));
    assert.ok(!capturedWikiUrl.includes('exsentences=4'));

    // 2. Released upcoming://tvmaze/99901 resolves to live mirror so checkWishlistItemAvailability reports available
    provider.searchKinobase = async () => [
      {
        id: 'live-99901',
        title: 'Новый Сериал',
        url: 'https://kinogo.film/series/99901-novyy-serial.html',
        poster: 'https://kinogo.film/p.jpg',
        type: 'series',
        year: 2025,
      },
    ];
    provider.searchKinogo = async () => [];
    const origGetDetails = provider.getDetails.bind(provider);
    provider.getDetails = async (urlOrId, meta) => {
      if (String(urlOrId).includes('kinogo.film/series/99901')) {
        return {
          id: 'live-99901',
          title: 'Новый Сериал',
          origTitle: 'New Series',
          poster: 'https://kinogo.film/p.jpg',
          year: 2025,
          country: 'USA',
          genres: ['Drama'],
          type: 'series',
          description: 'Released',
          directors: [],
          actors: [],
          translators: [{ id: 1, name: 'Дубляж' }],
          currentTranslatorId: 1,
          seasons: [{ id: 1, title: 'Сезон 1', episodes: [{ id: '1-1', seasonId: 1, episodeId: 1, title: 'Серия 1' }] }],
          similar: [],
          url: 'https://kinogo.film/series/99901-novyy-serial.html',
          isUnreleased: false,
        };
      }
      return origGetDetails(urlOrId, meta);
    };

    const avail = await checkWishlistItemAvailability(
      {
        mediaId: 'upcoming-tvmaze-99901',
        title: 'Новый Сериал',
        poster: '',
        type: 'series',
        url: 'upcoming://tvmaze/99901',
        addedAt: Date.now() - 86400000,
      },
      {
        getDetails: (urlOrId, meta) => provider.getDetails(urlOrId, meta),
        getStream: async () => ({
          streams: [{ quality: '1080p', hls: 'https://cdn.example/1080.m3u8' }],
          subtitles: [],
        }),
      }
    );

    assert.equal(avail.available, true);
    assert.equal(avail.bestQuality, '1080p');
  } finally {
    global.fetch = origFetch;
  }
});
