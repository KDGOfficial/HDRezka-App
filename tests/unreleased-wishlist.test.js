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

test('parseReleaseDate parses Russian, Ukrainian, English, ISO, and dotted dates and rejects invalid ones', () => {
  const { parseReleaseDate } = loadTs('src/shared/utils/index.ts');

  const ru = parseReleaseDate('18 декабря 2026');
  assert.ok(ru instanceof Date);
  assert.equal(ru.getFullYear(), 2026);
  assert.equal(ru.getMonth(), 11);
  assert.equal(ru.getDate(), 18);

  const uk = parseReleaseDate('7 січня 2027');
  assert.ok(uk instanceof Date);
  assert.equal(uk.getFullYear(), 2027);
  assert.equal(uk.getMonth(), 0);
  assert.equal(uk.getDate(), 7);

  const en = parseReleaseDate('December 18, 2026');
  assert.ok(en instanceof Date);
  assert.equal(en.getFullYear(), 2026);
  assert.equal(en.getMonth(), 11);
  assert.equal(en.getDate(), 18);

  const iso = parseReleaseDate('2027-05-01');
  assert.ok(iso instanceof Date);
  assert.equal(iso.getFullYear(), 2027);
  assert.equal(iso.getMonth(), 4);
  assert.equal(iso.getDate(), 1);

  const dmy = parseReleaseDate('07.01.2027');
  assert.ok(dmy instanceof Date);
  assert.equal(dmy.getFullYear(), 2027);
  assert.equal(dmy.getMonth(), 0);
  assert.equal(dmy.getDate(), 7);

  // Invalid dates & empty inputs
  assert.equal(parseReleaseDate('31 февраля 2026'), null);
  assert.equal(parseReleaseDate(''), null);
  assert.equal(parseReleaseDate(undefined), null);
  assert.equal(parseReleaseDate('2026'), null);
});

test('detectUnreleasedMedia distinguishes unreleased premieres from released, old, and anti-bot titles', () => {
  const { detectUnreleasedMedia } = loadTs('src/shared/utils/index.ts');
  const now = new Date(2026, 4, 10, 12, 0, 0); // May 10, 2026

  // Avengers: Doomsday — current year, placeholder translator, no playable stream
  assert.equal(
    detectUnreleasedMedia({
      year: 2026,
      releaseDate: '18 декабря 2026',
      hasPlayableStream: false,
      translators: [{ id: 0, name: 'Оригинал / По умолчанию', premium: false }],
      now,
    }),
    true
  );

  // Current year without exact date, no stream, only placeholder translator
  assert.equal(
    detectUnreleasedMedia({
      year: 2026,
      hasPlayableStream: false,
      translators: [{ id: 0, name: 'Оригинал / По умолчанию', premium: false }],
      now,
    }),
    true
  );

  // Future year without playable stream
  assert.equal(
    detectUnreleasedMedia({
      year: 2027,
      hasPlayableStream: false,
      translators: [],
      now,
    }),
    true
  );

  // Explicit upcoming status badge without stream
  assert.equal(
    detectUnreleasedMedia({
      year: 2025,
      statusText: 'Скоро · В кино с 7 января',
      hasPlayableStream: false,
      translators: [],
      now,
    }),
    true
  );

  // Already released 2026 movie with playable stream & real clean translator
  assert.equal(
    detectUnreleasedMedia({
      year: 2026,
      releaseDate: '15 февраля 2026',
      hasPlayableStream: true,
      translators: [{ id: 56, name: 'Дубляж', premium: false }],
      now,
    }),
    false
  );

  // Anti-bot page must NOT be falsely marked unreleased
  assert.equal(
    detectUnreleasedMedia({
      year: 2026,
      releaseDate: '18 декабря 2026',
      hasPlayableStream: false,
      translators: [],
      antiBot: true,
      now,
    }),
    false
  );

  // Older catalog movie (2020) with missing translators should NOT be marked unreleased
  assert.equal(
    detectUnreleasedMedia({
      year: 2020,
      hasPlayableStream: false,
      translators: [{ id: 0, name: 'Оригинал / По умолчанию', premium: false }],
      now,
    }),
    false
  );

  // Released current-year rezka.ac movie with WEB-DL quality and balancer iframe (placeholder translator) -> released
  assert.equal(
    detectUnreleasedMedia({
      year: 2026,
      qualityText: 'WEB-DL',
      hasPlayableStream: true,
      translators: [{ id: 0, name: 'Оригинал / По умолчанию', premium: false }],
      now,
    }),
    false
  );

  // Current-year rezka.ac movie with TS (CamRip) quality and balancer iframe -> still unreleased in good quality
  assert.equal(
    detectUnreleasedMedia({
      year: 2026,
      qualityText: 'TS',
      hasPlayableStream: true,
      translators: [{ id: 0, name: 'Оригинал / По умолчанию', premium: false }],
      now,
    }),
    true
  );
});

test('sanitizeReleaseDate strips placeholders and bare years while keeping real dates', () => {
  const { sanitizeReleaseDate } = loadTs('src/shared/utils/index.ts');
  assert.equal(sanitizeReleaseDate('16 декабря 2026'), '16 декабря 2026');
  assert.equal(sanitizeReleaseDate('07.01.2027'), '07.01.2027');
  assert.equal(sanitizeReleaseDate('Неизвестно'), '');
  assert.equal(sanitizeReleaseDate('TBA'), '');
  assert.equal(sanitizeReleaseDate('2026'), '');
  assert.equal(sanitizeReleaseDate('—'), '');
  assert.equal(sanitizeReleaseDate(undefined), '');
});

test('hasGoodQualityStream accepts clean HD (>=720p) streams and rejects CamRip or SD-only streams', () => {
  const { hasGoodQualityStream } = loadTs('src/shared/utils/index.ts');

  assert.deepEqual(hasGoodQualityStream(null), { available: false });
  assert.deepEqual(hasGoodQualityStream({ streams: [], subtitles: [] }), { available: false });

  // SD-only rejected
  assert.deepEqual(
    hasGoodQualityStream({
      streams: [
        { quality: '360p', hls: 'https://cdn/360.m3u8', mp4: '' },
        { quality: '480p', hls: 'https://cdn/480.m3u8', mp4: '' },
      ],
      subtitles: [],
    }),
    { available: false }
  );

  // CamRip rejected even if labeled 1080p or in sourceName
  assert.deepEqual(
    hasGoodQualityStream({
      streams: [{ quality: '1080p CAMRip', hls: 'https://cdn/cam.m3u8', mp4: '' }],
      subtitles: [],
    }),
    { available: false }
  );
  assert.deepEqual(
    hasGoodQualityStream({
      sourceName: 'TS Экранка',
      streams: [{ quality: '1080p', hls: 'https://cdn/ts.m3u8', mp4: '' }],
      subtitles: [],
    }),
    { available: false }
  );

  // Clean 1080p Ultra selected over 720p
  assert.deepEqual(
    hasGoodQualityStream({
      streams: [
        { quality: '720p', hls: 'https://cdn/720.m3u8', mp4: '' },
        { quality: '1080p Ultra', hls: 'https://cdn/1080u.m3u8', mp4: '' },
      ],
      subtitles: [],
    }),
    { available: true, bestQuality: '1080p Ultra' }
  );

  // Clean HLS Auto master counts as HD
  assert.deepEqual(
    hasGoodQualityStream({
      streams: [{ quality: 'Auto', hls: 'https://cdn/master.m3u8', mp4: '' }],
      subtitles: [],
    }),
    { available: true, bestQuality: 'HD' }
  );
});

test('checkWishlistItemAvailability skips getStream while unreleased and notifies only on verified HD', async () => {
  const { checkWishlistItemAvailability } = loadTs('src/shared/utils/index.ts');

  const item = {
    mediaId: '99999',
    title: 'Мстители: Доктор Дум',
    origTitle: 'Avengers: Doomsday',
    poster: 'https://example.com/p.jpg',
    type: 'films',
    year: 2026,
    url: 'https://rezka.ac/films/99999-avengers-doomsday.html',
    addedAt: Date.now(),
  };

  // Case 1: still unreleased -> must NOT call getStream
  let streamCalled = false;
  const res1 = await checkWishlistItemAvailability(item, {
    getDetails: async () => ({
      ...item,
      id: item.mediaId,
      country: 'США',
      genres: [],
      description: '',
      directors: [],
      actors: [],
      translators: [{ id: 0, name: 'Оригинал / По умолчанию', premium: false }],
      similar: [],
      releaseDate: '18 декабря 2026',
      isUnreleased: true,
    }),
    getStream: async () => {
      streamCalled = true;
      return { streams: [], subtitles: [] };
    },
  });
  assert.equal(streamCalled, false);
  assert.equal(res1.available, false);
  assert.equal(res1.releaseDate, '18 декабря 2026');

  // Case 2: released on page, but stream is only CAMRip -> still NOT available
  const res2 = await checkWishlistItemAvailability(item, {
    getDetails: async () => ({
      ...item,
      id: item.mediaId,
      country: 'США',
      genres: [],
      description: '',
      directors: [],
      actors: [],
      translators: [{ id: 56, name: 'Дубляж', premium: false }],
      currentTranslatorId: 56,
      similar: [],
      isUnreleased: false,
    }),
    getStream: async () => ({
      streams: [{ quality: '720p CAMRip', hls: 'https://cdn/cam.m3u8', mp4: '' }],
      subtitles: [],
    }),
  });
  assert.equal(res2.available, false);

  // Case 3: released on page AND clean 1080p stream verified -> available!
  const res3 = await checkWishlistItemAvailability(item, {
    getDetails: async () => ({
      ...item,
      id: item.mediaId,
      country: 'США',
      genres: [],
      description: '',
      directors: [],
      actors: [],
      translators: [{ id: 56, name: 'Дубляж', premium: false }],
      currentTranslatorId: 56,
      similar: [],
      isUnreleased: false,
    }),
    getStream: async () => ({
      streams: [{ quality: '1080p', hls: 'https://cdn/1080.m3u8', mp4: '' }],
      subtitles: [],
    }),
  });
  assert.deepEqual(res3, { available: true, bestQuality: '1080p', releaseDate: undefined });

  // Case 4: page has ONLY CamRip translators -> must NOT call getStream or notify even if stream would be 1080p
  let camStreamCalled = false;
  const res4 = await checkWishlistItemAvailability(item, {
    getDetails: async () => ({
      ...item,
      id: item.mediaId,
      country: 'США',
      genres: [],
      description: '',
      directors: [],
      actors: [],
      translators: [{ id: 110, name: 'Дубляж (CAMRip)', camrip: true, premium: false }],
      currentTranslatorId: 110,
      similar: [],
      isUnreleased: false,
    }),
    getStream: async () => {
      camStreamCalled = true;
      return { streams: [{ quality: '1080p', hls: 'https://cdn/cam-1080.m3u8', mp4: '' }], subtitles: [] };
    },
  });
  assert.equal(camStreamCalled, false);
  assert.equal(res4.available, false);

  // Case 5: wishlisted series passes first season & episode to getStream
  let capturedStreamParams = null;
  const res5 = await checkWishlistItemAvailability(
    { ...item, type: 'series' },
    {
      getDetails: async () => ({
        ...item,
        id: item.mediaId,
        type: 'series',
        country: 'США',
        genres: [],
        description: '',
        directors: [],
        actors: [],
        translators: [{ id: 56, name: 'Дубляж', premium: false }],
        currentTranslatorId: 56,
        seasons: [{ id: 1, title: 'Сезон 1', episodes: [{ seasonId: 1, episodeId: 1, title: 'Серия 1' }] }],
        similar: [],
        isUnreleased: false,
      }),
      getStream: async (params) => {
        capturedStreamParams = params;
        return { streams: [{ quality: '1080p', hls: 'https://cdn/s1e1.m3u8', mp4: '' }], subtitles: [] };
      },
    }
  );
  assert.equal(res5.available, true);
  assert.equal(capturedStreamParams.season, 1);
  assert.equal(capturedStreamParams.episode, 1);
});

test('RezkaProvider.getDetails flags unreleased premiere pages and clears flag on released pages', async () => {
  const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const provider = new RezkaProvider();
  provider.setActiveMirror('https://hdrezka.kim');

  const futureYear = new Date().getFullYear() + 1;
  const unreleasedHtml = `
    <html><head><title>Мстители: Доктор Дум</title></head><body>
      <div class="b-post__title"><h1>Мстители: Доктор Дум</h1></div>
      <div class="b-post__origtitle">Avengers: Doomsday</div>
      <div class="b-post__status_wrapper">Скоро</div>
      <table class="b-post__info">
        <tr><td>Дата выхода:</td><td>18 декабря ${futureYear}</td></tr>
        <tr><td>Страна:</td><td>США</td></tr>
      </table>
      <div class="b-post__description_text">Мстители вступают в новое сражение.</div>
    </body></html>
  `;

  const releasedHtml = `
    <html><head><title>Интерстеллар</title></head><body>
      <div class="b-post__title"><h1>Интерстеллар</h1></div>
      <div class="b-post__origtitle">Interstellar</div>
      <table class="b-post__info">
        <tr><td>Дата выхода:</td><td>26 октября 2014</td></tr>
        <tr><td>Страна:</td><td>США</td></tr>
      </table>
      <ul id="translators-list">
        <li data-translator_id="56" class="active">Дубляж</li>
      </ul>
      <script>sof.tv.initCDNMoviesEvents(12345, 56, 0, 0, 0, false, {});</script>
    </body></html>
  `;

  provider.fetchHtml = async (url) => (url.includes('99999') ? unreleasedHtml : releasedHtml);
  provider.fetchKinogoEnrichment = async () => null;
  provider.fetchCriticReviews = async () => [];
  provider.fetchKinopoiskReviews = async () => [];
  provider.probeTranslators = async () => [];

  const unreleasedDetails = await provider.getDetails('https://hdrezka.kim/films/fiction/99999-avengers-doomsday.html');
  assert.equal(unreleasedDetails.isUnreleased, true);
  assert.equal(unreleasedDetails.releaseDate, `18 декабря ${futureYear}`);

  const releasedDetails = await provider.getDetails('https://hdrezka.kim/films/fiction/12345-interstellar.html');
  assert.equal(releasedDetails.isUnreleased, false);
  assert.equal(releasedDetails.releaseDate, '26 октября 2014');
});

test('DetailsPage, FavoritesPage, App, and i18n wire unreleased trailer CTA, wishlist, and notifications', () => {
  const detailsSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const favoritesSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/FavoritesPage.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/App.tsx'), 'utf8');
  const storeSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/stores/useSettingsStore.ts'), 'utf8');
  const { translations } = loadTs('src/renderer/i18n/translations.ts');

  assert.match(detailsSrc, /isUnreleased\s*\?/);
  assert.match(detailsSrc, /t\.details\.watchTrailer/);
  assert.match(detailsSrc, /handleToggleWishlist/);
  assert.match(detailsSrc, /t\.details\.unreleasedNotice/);
  assert.match(detailsSrc, /\(!isUnreleased \|\| seasons\.length > 0\)/);

  assert.match(favoritesSrc, /id:\s*'wishlist'/);
  assert.match(favoritesSrc, /checkWishlistReleases/);
  assert.match(favoritesSrc, /removeFromWishlist/);

  assert.match(appSrc, /checkWishlistReleases/);
  assert.match(appSrc, /globalNotice\.actionLabel/);
  assert.match(storeSrc, /\.sort\(\(a,\s*b\)\s*=>\s*\(a\.lastCheckedAt \|\| 0\) - \(b\.lastCheckedAt \|\| 0\)\)/);
  assert.match(storeSrc, /wishlistCheckNoneTitle/);

  for (const locale of ['ru', 'uk', 'en']) {
    const d = translations[locale].details;
    const f = translations[locale].favorites;
    assert.ok(d.watchTrailer, `${locale}.details.watchTrailer missing`);
    assert.ok(d.unreleasedBadge, `${locale}.details.unreleasedBadge missing`);
    assert.ok(d.premiereDate.includes('{date}'), `${locale}.details.premiereDate missing {date}`);
    assert.ok(d.unreleasedNotice, `${locale}.details.unreleasedNotice missing`);
    assert.ok(d.addToWishlist && d.inWishlist, `${locale}.details wishlist labels missing`);
    assert.ok(d.wishlistAddedMsg.includes('{title}'), `${locale}.details.wishlistAddedMsg missing {title}`);
    assert.ok(f.wishlist && f.wishlistCheckNow && f.wishlistWaiting && f.wishlistReady, `${locale}.favorites wishlist labels missing`);
    assert.ok(f.wishlistCheckNoneTitle && f.wishlistCheckNoneMsg, `${locale}.favorites wishlistCheckNone strings missing`);
    assert.ok(
      f.wishlistNotifyBody.includes('{title}') && f.wishlistNotifyBody.includes('{quality}'),
      `${locale}.favorites.wishlistNotifyBody missing placeholders`
    );
    assert.ok(translations[locale].nav.upcoming, `${locale}.nav.upcoming missing`);
    assert.ok(translations[locale].catalog.categories.upcoming, `${locale}.catalog.categories.upcoming missing`);
  }
});

test('isUpcomingMediaItem and filterOutUpcomingItems strictly separate unreleased titles from other categories', () => {
  const { isUpcomingMediaItem, filterOutUpcomingItems, normalizeUpcomingMatchKey } = loadTs('src/shared/utils/index.ts');
  const now = new Date('2026-12-19T12:00:00Z');

  assert.equal(isUpcomingMediaItem({ url: 'https://rezka.ac/announce/28847-star-wars.html', title: 'Star Wars', type: 'films' }, now), true);
  assert.equal(isUpcomingMediaItem({ url: 'https://kinogo.biz/skoro/123.html', title: 'Test', type: 'films' }, now), true);
  assert.equal(isUpcomingMediaItem({ url: 'https://rezka.ac/films/1.html', title: 'Future Film', year: 2027, type: 'films' }, now), true);
  assert.equal(isUpcomingMediaItem({ url: 'https://rezka.ac/films/2.html', title: 'Cam Film', year: 2026, info: 'TS', type: 'films' }, now), true);
  assert.equal(isUpcomingMediaItem({ url: 'https://rezka.ac/films/3.html', title: 'Trailer Only', year: 2026, info: 'Трейлер', type: 'films' }, now), true);
  assert.equal(isUpcomingMediaItem({ url: 'https://rezka.ac/films/4.html', title: 'Flagged', isUnreleased: true, type: 'films' }, now), true);
  assert.equal(isUpcomingMediaItem({ url: 'https://rezka.ac/films/28719-ubit-kastro.html', title: 'Убить Кастро', year: 2026, info: 'WEB-DL', type: 'films' }, now), false);

  const knownIds = new Set(['25276']);
  const knownKeys = new Set([normalizeUpcomingMatchKey('Мстители: Доктор Дум', 2026)]);
  const mixed = [
    { id: '28719', title: 'Убить Кастро', url: 'https://rezka.ac/films/28719.html', poster: '', type: 'films', year: 2026, info: 'WEB-DL' },
    { id: '999', title: 'Мстители: Доктор Дум', url: 'https://kinogo.film/999.html', poster: '', type: 'films', year: 2026 },
    { id: '25276', title: 'Doomsday', url: 'https://rezka.ac/films/25276.html', poster: '', type: 'films', year: 2026 },
    { id: '28847', title: 'Вольтрон', url: 'https://rezka.ac/announce/28847.html', poster: '', type: 'films', year: 2027 },
  ];
  const filtered = filterOutUpcomingItems(mixed, knownIds, knownKeys, now);
  assert.deepEqual(filtered.map((x) => x.id), ['28719']);

  // Must NEVER fall back to returning unreleased items when all items are upcoming
  const allUpcoming = mixed.slice(1);
  assert.deepEqual(filterOutUpcomingItems(allUpcoming, knownIds, knownKeys, now), []);
});

test('UI navigation and catalog wire dedicated upcoming category', () => {
  const catalogSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/CatalogPage.tsx'), 'utf8');
  const sidebarSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/Sidebar.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/App.tsx'), 'utf8');
  const mediaStoreSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/stores/useMediaStore.ts'), 'utf8');
  const mobileNavSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/MobileNav.tsx'), 'utf8');
  const homeSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/HomePage.tsx'), 'utf8');

  assert.match(catalogSrc, /id:\s*'upcoming'/);
  assert.match(catalogSrc, /contentType\s*!==\s*'upcoming'/);
  assert.match(sidebarSrc, /id:\s*'upcoming'/);
  assert.match(appSrc, /case\s*'upcoming':/);
  assert.match(mediaStoreSrc, /'upcoming'/);
  assert.match(mobileNavSrc, /'upcoming'/);
  assert.match(homeSrc, /setPage\('upcoming'\)/);
});

test('DetailsPage and FavoritesPage avoid unstable inline array fallbacks in Zustand selectors (React #185 guard)', () => {
  const detailsSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const favoritesSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/FavoritesPage.tsx'), 'utf8');

  assert.doesNotMatch(detailsSrc, /useSettingsStore\([^)]*\|\|\s*\[\s*\]/);
  assert.doesNotMatch(detailsSrc, /useSettingsStore\([^)]*\?\?\s*\[\s*\]/);
  assert.doesNotMatch(favoritesSrc, /useSettingsStore\([^)]*\|\|\s*\[\s*\]/);
  assert.doesNotMatch(favoritesSrc, /useSettingsStore\([^)]*\?\?\s*\[\s*\]/);
  assert.match(detailsSrc, /EMPTY_WISHLIST/);
  assert.match(favoritesSrc, /EMPTY_WISHLIST/);
});

test('getWishlistReleaseInfo classifies ready, today, upcoming, past-waiting-HD, year-only, and TBA items', () => {
  const { getWishlistReleaseInfo } = loadTs('src/shared/utils/index.ts');
  const now = new Date(2026, 11, 21, 18, 30, 0); // 2026-12-21 18:30 local

  const ready = getWishlistReleaseInfo(
    { releaseDate: '25 декабря 2026', year: 2026, notifiedAt: 1700000000000, notifiedQuality: '1080p' },
    now
  );
  assert.equal(ready.status, 'ready');
  assert.equal(ready.cleanReleaseDate, '25 декабря 2026');

  const today = getWishlistReleaseInfo({ releaseDate: '21 декабря 2026', year: 2026 }, now);
  assert.equal(today.status, 'today');
  assert.equal(today.daysUntil, 0);

  const upcoming = getWishlistReleaseInfo({ releaseDate: '25 декабря 2026', year: 2026 }, now);
  assert.equal(upcoming.status, 'upcoming');
  assert.equal(upcoming.daysUntil, 4);

  const textDate = getWishlistReleaseInfo({ releaseDate: 'весна 2027', year: 2027 }, now);
  assert.equal(textDate.status, 'upcoming');
  assert.equal(textDate.cleanReleaseDate, 'весна 2027');
  assert.equal(textDate.daysUntil, null);

  const pastWaiting = getWishlistReleaseInfo({ releaseDate: '18 декабря 2026', year: 2026 }, now);
  assert.equal(pastWaiting.status, 'released_waiting_hd');
  assert.equal(pastWaiting.daysUntil, -3);

  const yearOnly = getWishlistReleaseInfo({ releaseDate: 'Неизвестно', year: 2027 }, now);
  assert.equal(yearOnly.status, 'year_only');
  assert.equal(yearOnly.cleanReleaseDate, '');
  assert.equal(yearOnly.year, 2027);

  const tba = getWishlistReleaseInfo({ releaseDate: 'TBA', year: 0 }, now);
  assert.equal(tba.status, 'tba');
  assert.equal(tba.year, undefined);
});

test('sortWishlistItems orders ready HD first, then soonest release date, then year, then newest added without mutating input', () => {
  const { sortWishlistItems } = loadTs('src/shared/utils/index.ts');
  const now = new Date(2026, 11, 21, 12, 0, 0);

  assert.deepEqual(sortWishlistItems([], now), []);

  const input = [
    { mediaId: 'tba-old', title: 'TBA Old', poster: '', type: 'films', addedAt: 100 },
    { mediaId: 'year-2028', title: 'Year 2028', poster: '', type: 'films', year: 2028, addedAt: 200 },
    { mediaId: 'past-old', title: 'Past Old', poster: '', type: 'films', releaseDate: '10 января 2026', addedAt: 250 },
    { mediaId: 'far-date', title: 'Far Date', poster: '', type: 'films', releaseDate: '2027-05-10', addedAt: 300 },
    { mediaId: 'ready-old', title: 'Ready Old', poster: '', type: 'films', notifiedAt: 1000, addedAt: 50 },
    { mediaId: 'near-date', title: 'Near Date', poster: '', type: 'films', releaseDate: '25 декабря 2026', addedAt: 150 },
    { mediaId: 'text-date', title: 'Text Date', poster: '', type: 'films', releaseDate: 'весна 2027', addedAt: 170 },
    { mediaId: 'past-recent', title: 'Past Recent', poster: '', type: 'films', releaseDate: '18 декабря 2026', addedAt: 260 },
    { mediaId: 'today', title: 'Today', poster: '', type: 'films', releaseDate: '21 декабря 2026', addedAt: 120 },
    { mediaId: 'ready-new', title: 'Ready New', poster: '', type: 'films', notifiedAt: 2000, addedAt: 40 },
    { mediaId: 'year-2027', title: 'Year 2027', poster: '', type: 'films', year: 2027, addedAt: 180 },
    { mediaId: 'tba-new', title: 'TBA New', poster: '', type: 'films', addedAt: 500 },
  ];
  const snapshot = input.map((i) => i.mediaId);
  const sorted = sortWishlistItems(input, now);

  assert.deepEqual(input.map((i) => i.mediaId), snapshot);
  assert.deepEqual(
    sorted.map((i) => i.mediaId),
    [
      'ready-new',
      'ready-old',
      'today',
      'near-date',
      'far-date',
      'past-recent',
      'past-old',
      'text-date',
      'year-2027',
      'year-2028',
      'tba-new',
      'tba-old',
    ]
  );
});

test('My Library wires dedicated Wishlist page with release dates in Sidebar, MobileNav, App, and WishlistPage', () => {
  const sidebarSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/Sidebar.tsx'), 'utf8');
  const mobileNavSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/MobileNav.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/App.tsx'), 'utf8');
  const wishlistPageSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/WishlistPage.tsx'), 'utf8');
  const wishlistCardSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/WishlistCard.tsx'), 'utf8');
  const storeSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/stores/useSettingsStore.ts'), 'utf8');

  assert.match(sidebarSrc, /id:\s*'wishlist',\s*key:\s*'wishlist',\s*icon:\s*Bell,\s*section:\s*'library'/);
  assert.match(sidebarSrc, /EMPTY_WISHLIST/);
  assert.doesNotMatch(sidebarSrc, /useSettingsStore\([^)]*(?:\?\?|\|\|)\s*\[\s*\]/);

  assert.match(mobileNavSrc, /id:\s*'wishlist',\s*label:\s*t\.nav\.wishlist/);
  assert.match(mobileNavSrc, /activePages:\s*\['favorites',\s*'wishlist',\s*'history',\s*'collections'\]/);
  assert.match(mobileNavSrc, /flex-col min-\[440px\]:flex-row/);
  assert.match(mobileNavSrc, /EMPTY_WISHLIST/);
  assert.doesNotMatch(mobileNavSrc, /useSettingsStore\([^)]*(?:\?\?|\|\|)\s*\[\s*\]/);

  assert.match(appSrc, /case\s*'wishlist':\s*\r?\n\s*return\s*<WishlistPage\s*\/>;/);
  assert.match(wishlistPageSrc, /<MobileLibrarySwitcher\s*\/>/);
  assert.match(wishlistPageSrc, /sortWishlistItems/);
  assert.match(wishlistPageSrc, /enrichWishlistDates/);
  assert.match(wishlistPageSrc, /wishlist\.length === 0/);
  assert.match(wishlistPageSrc, /filtered\.length === 0/);
  assert.match(wishlistPageSrc, /<WishlistCard/);
  assert.match(wishlistPageSrc, /EMPTY_WISHLIST/);
  assert.doesNotMatch(wishlistPageSrc, /useSettingsStore\([^)]*(?:\?\?|\|\|)\s*\[\s*\]/);
  assert.match(wishlistCardSrc, /getWishlistReleaseInfo/);
  assert.match(wishlistCardSrc, /wishlistAddedOn/);
  assert.match(wishlistCardSrc, /wishlistReleaseLabel/);
  assert.match(wishlistCardSrc, /removeLabel=\{t\.favorites\.wishlistRemove\}/);
  assert.doesNotMatch(wishlistCardSrc, /text-amber-200\/95/);
  assert.match(storeSrc, /Background release-date enrichment/);
  assert.match(storeSrc, /enrichWishlistDates:\s*async/);
});
