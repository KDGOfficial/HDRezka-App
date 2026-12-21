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
  assert.match(wishlistCardSrc, /<article/);
  assert.match(wishlistCardSrc, /getWishlistReleaseInfo/);
  assert.match(wishlistCardSrc, /wishlistAddedOn/);
  assert.match(wishlistCardSrc, /wishlistReleaseLabel/);
  assert.match(wishlistCardSrc, /aria-label=\{t\.favorites\.wishlistRemove\}/);
  assert.doesNotMatch(wishlistCardSrc, /text-amber-200\/95/);
  assert.match(wishlistPageSrc, /grid-cols-1 xl:grid-cols-2/);
  assert.match(storeSrc, /Background release-date enrichment/);
  assert.match(storeSrc, /enrichWishlistDates:\s*async/);
});

test('parseApproximateReleaseDate, formatReleaseDateDisplay, and isBetterReleaseDate handle exact vs approximate dates', () => {
  const {
    parseApproximateReleaseDate,
    formatReleaseDateDisplay,
    isBetterReleaseDate,
    getWishlistReleaseInfo,
  } = loadTs('src/shared/utils/index.ts');
  const now = new Date(2026, 11, 21, 12, 0, 0); // 2026-12-21

  const ym = parseApproximateReleaseDate('2027-05', undefined, now);
  assert.equal(ym.kind, 'month');
  assert.equal(ym.year, 2027);
  assert.equal(ym.monthIndex, 4);
  assert.equal(ym.estimatedDate.getMonth(), 4);

  const ruPrep = parseApproximateReleaseDate('декабре 2027', undefined, now);
  assert.equal(ruPrep.kind, 'month');
  assert.equal(ruPrep.monthIndex, 11);

  const season = parseApproximateReleaseDate('весна 2027', undefined, now);
  assert.equal(season.kind, 'season');
  assert.equal(season.monthIndex, 3);
  assert.equal(season.year, 2027);

  const quarter = parseApproximateReleaseDate('Q3 2027', undefined, now);
  assert.equal(quarter.kind, 'quarter');
  assert.equal(quarter.monthIndex, 7);

  const part = parseApproximateReleaseDate('начало 2027', undefined, now);
  assert.equal(part.kind, 'part');
  assert.equal(part.monthIndex, 1);

  const futureYearOnly = parseApproximateReleaseDate(undefined, 2027, now);
  assert.equal(futureYearOnly.kind, 'year');
  assert.ok(futureYearOnly.estimatedDate instanceof Date);

  // Current-year-only must not fabricate a countdown estimate
  const currentYearOnly = parseApproximateReleaseDate(undefined, 2026, now);
  assert.equal(currentYearOnly.kind, 'year');
  assert.equal(currentYearOnly.estimatedDate, null);

  // Locale formatting
  const ruExact = formatReleaseDateDisplay('2026-12-25', 'ru');
  assert.match(ruExact, /25.*2026/);
  assert.doesNotMatch(ruExact, /г\.$/);
  const enExact = formatReleaseDateDisplay('2026-12-25', 'en');
  assert.match(enExact, /December 25, 2026/);
  const enMonth = formatReleaseDateDisplay('2027-05', 'en');
  assert.match(enMonth, /May 2027/);
  assert.equal(formatReleaseDateDisplay('весна 2027', 'ru'), 'весна 2027');

  // isBetterReleaseDate never downgrades exact -> approximate
  assert.equal(isBetterReleaseDate('2027-05-14', 'весна 2027'), true);
  assert.equal(isBetterReleaseDate('весна 2027', '2027-05-14'), false);
  assert.equal(isBetterReleaseDate('2027-05', 'весна 2027'), true);
  assert.equal(isBetterReleaseDate('TBA', 'весна 2027'), false);

  // getWishlistReleaseInfo exposes precision & approxDaysUntil
  const approxInfo = getWishlistReleaseInfo({ releaseDate: 'весна 2027', year: 2027 }, now);
  assert.equal(approxInfo.precision, 'approximate');
  assert.equal(approxInfo.daysUntil, null);
  assert.ok(typeof approxInfo.approxDaysUntil === 'number' && approxInfo.approxDaysUntil > 0);

  const curYearInfo = getWishlistReleaseInfo({ releaseDate: '', year: 2026 }, now);
  assert.equal(curYearInfo.precision, 'approximate');
  assert.equal(curYearInfo.approxDaysUntil, null);

  const exactInfo = getWishlistReleaseInfo({ releaseDate: '2026-12-25', year: 2026 }, now);
  assert.equal(exactInfo.precision, 'exact');
  assert.equal(exactInfo.daysUntil, 4);
  assert.equal(exactInfo.approxDaysUntil, null);
});

test('extractWikidataReleaseDate and extractWikipediaReleaseDate parse exact and approximate internet dates', () => {
  const { extractWikidataReleaseDate, extractWikipediaReleaseDate } = loadTs('src/shared/utils/index.ts');
  const now = new Date(2026, 4, 10, 12, 0, 0);

  // Wikidata P577: ignores deprecated, picks matching year precision 11
  const wdExact = extractWikidataReleaseDate(
    {
      P577: [
        { rank: 'deprecated', mainsnak: { datavalue: { value: { time: '+2026-05-01T00:00:00Z', precision: 11 } } } },
        { rank: 'normal', mainsnak: { datavalue: { value: { time: '+2026-12-18T00:00:00Z', precision: 11 } } } },
      ],
    },
    2026,
    now
  );
  assert.deepEqual(wdExact, { releaseDate: '2026-12-18', precision: 'exact', year: 2026 });

  // Wikidata precision 10 -> approximate YYYY-MM
  const wdMonth = extractWikidataReleaseDate(
    {
      P577: [
        { rank: 'normal', mainsnak: { datavalue: { value: { time: '+2027-07-00T00:00:00Z', precision: 10 } } } },
      ],
    },
    2027,
    now
  );
  assert.deepEqual(wdMonth, { releaseDate: '2027-07', precision: 'approximate', year: 2027 });

  // Wikipedia RU exact release date (ignores filming date)
  const wikiRuExact = extractWikipediaReleaseDate(
    'Съёмки начались 12 января 2026 года. Премьера фильма запланирована на 18 декабря 2026 года.',
    2026,
    now
  );
  assert.deepEqual(wikiRuExact, { releaseDate: '2026-12-18', precision: 'exact', year: 2026 });

  // Wikipedia EN exact release date
  const wikiEnExact = extractWikipediaReleaseDate(
    'Principal photography began on March 10, 2026. The film is scheduled to be released on July 31, 2027.',
    2027,
    now
  );
  assert.deepEqual(wikiEnExact, { releaseDate: '2027-07-31', precision: 'exact', year: 2027 });

  // Wikipedia RU approximate season fallback
  const wikiApprox = extractWikipediaReleaseDate(
    'Ожидается, что сериал выйдет осенью 2027 года на стриминговом сервисе.',
    2027,
    now
  );
  assert.equal(wikiApprox.precision, 'approximate');
  assert.equal(wikiApprox.year, 2027);
  assert.match(wikiApprox.releaseDate, /осенью 2027/i);
});

test('RezkaProvider.getDetails enriches unreleased title without exact date via lookupReleaseDate', async () => {
  const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const provider = new RezkaProvider();
  provider.setActiveMirror('https://hdrezka.kim');

  const futureYear = new Date().getFullYear() + 1;
  const htmlWithoutDate = `
    <html><head><title>Тестовая премьера</title></head><body>
      <div class="b-post__title"><h1>Тестовая премьера</h1></div>
      <div class="b-post__origtitle">Test Premiere</div>
      <div class="b-post__status_wrapper">Скоро</div>
      <table class="b-post__info">
        <tr><td>Дата выхода:</td><td>${futureYear}</td></tr>
        <tr><td>Страна:</td><td>США</td></tr>
      </table>
      <div class="b-post__description_text">Описание фильма.</div>
    </body></html>
  `;

  let lookupCalled = 0;
  provider.fetchHtml = async () => htmlWithoutDate;
  provider.fetchKinogoEnrichment = async () => null;
  provider.fetchCriticReviews = async () => [];
  provider.fetchKinopoiskReviews = async () => [];
  provider.probeTranslators = async () => [];
  provider.lookupReleaseDate = async () => {
    lookupCalled += 1;
    return { releaseDate: `${futureYear}-11-20`, precision: 'exact', year: futureYear, source: 'wikidata' };
  };

  const details = await provider.getDetails('https://hdrezka.kim/films/fiction/88888-test-premiere.html');
  assert.equal(lookupCalled, 1);
  assert.equal(details.isUnreleased, true);
  assert.equal(details.releaseDate, `${futureYear}-11-20`);
});

test('Internet release-date lookup and countdown notices are wired across IPC, preload, mobileApi, store, UI, and i18n', () => {
  const constantsSrc = fs.readFileSync(path.resolve(__dirname, '../src/shared/constants/index.ts'), 'utf8');
  const ipcSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/ipc/index.ts'), 'utf8');
  const preloadSrc = fs.readFileSync(path.resolve(__dirname, '../src/preload/preload.ts'), 'utf8');
  const mobileSrc = fs.readFileSync(path.resolve(__dirname, '../src/mobile/mobileApi.ts'), 'utf8');
  const storeSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/stores/useSettingsStore.ts'), 'utf8');
  const cardSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/WishlistCard.tsx'), 'utf8');
  const detailsSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const { translations } = loadTs('src/renderer/i18n/translations.ts');

  assert.match(constantsSrc, /LOOKUP_RELEASE_DATE:\s*'provider:lookupReleaseDate'/);
  assert.match(ipcSrc, /IPC_CHANNELS\.LOOKUP_RELEASE_DATE/);
  assert.match(preloadSrc, /lookupReleaseDate:/);
  assert.match(mobileSrc, /lookupReleaseDate:/);
  assert.match(storeSrc, /checkingWishlistDateIds/);
  assert.match(storeSrc, /window\.api\?\.lookupReleaseDate/);
  assert.match(storeSrc, /wishlistAddedExact/);
  assert.match(cardSrc, /wishlistApproxDate/);
  assert.match(cardSrc, /wishlistDaysLeft/);
  assert.match(cardSrc, /wishlistApproxDays/);
  assert.match(detailsSrc, /unreleasedHeadline/);

  for (const locale of ['ru', 'uk', 'en']) {
    const f = translations[locale].favorites;
    assert.ok(translations[locale].details.wishlistCheckingDateMsg.includes('{title}'), `${locale} wishlistCheckingDateMsg`);
    assert.ok(f.wishlistDaysLeft.includes('{days}'), `${locale} wishlistDaysLeft`);
    assert.ok(f.wishlistApproxDate.includes('{date}'), `${locale} wishlistApproxDate`);
    assert.ok(f.wishlistApproxYear.includes('{year}'), `${locale} wishlistApproxYear`);
    assert.ok(f.wishlistApproxDays.includes('{days}'), `${locale} wishlistApproxDays`);
    assert.ok(f.wishlistCheckingDate, `${locale} wishlistCheckingDate`);
    assert.ok(f.wishlistAddedExact.includes('{days}') && f.wishlistAddedExact.includes('{date}'), `${locale} wishlistAddedExact`);
    assert.ok(f.wishlistAddedToday.includes('{date}'), `${locale} wishlistAddedToday`);
    assert.ok(f.wishlistAddedApproxDays.includes('{days}'), `${locale} wishlistAddedApproxDays`);
    assert.ok(f.wishlistAddedApprox.includes('{date}'), `${locale} wishlistAddedApprox`);
    assert.ok(f.wishlistAddedWaitingHd.includes('{date}'), `${locale} wishlistAddedWaitingHd`);
  }
});

test('formatReleaseDateDisplay localizes approximate seasons/parts/quarters, Wikidata honors preferred rank, and sortWishlistItems orders approx dates', () => {
  const {
    formatReleaseDateDisplay,
    extractWikidataReleaseDate,
    sortWishlistItems,
  } = loadTs('src/shared/utils/index.ts');
  const now = new Date(2026, 4, 10, 12, 0, 0);

  // Localized & grammatical approximate formatting
  assert.equal(formatReleaseDateDisplay('осенью 2027', 'ru'), 'осень 2027');
  assert.equal(formatReleaseDateDisplay('осенью 2027', 'uk'), 'осінь 2027');
  assert.equal(formatReleaseDateDisplay('осенью 2027', 'en'), 'Autumn 2027');
  assert.equal(formatReleaseDateDisplay('конце 2027', 'ru'), 'конец 2027');
  assert.equal(formatReleaseDateDisplay('late 2027', 'ru'), 'конец 2027');
  assert.equal(formatReleaseDateDisplay('Q2 2027', 'ru'), 'II квартал 2027');
  assert.equal(formatReleaseDateDisplay('Q2 2027', 'en'), 'Q2 2027');

  // Wikidata preferred rank beats normal rank in same year
  const wdPref = extractWikidataReleaseDate(
    {
      P577: [
        { rank: 'normal', mainsnak: { datavalue: { value: { time: '+2026-05-01T00:00:00Z', precision: 11 } } } },
        { rank: 'preferred', mainsnak: { datavalue: { value: { time: '+2026-12-18T00:00:00Z', precision: 11 } } } },
      ],
    },
    2026,
    now
  );
  assert.deepEqual(wdPref, { releaseDate: '2026-12-18', precision: 'exact', year: 2026 });

  // sortWishlistItems orders approximate dates soonest-first
  const sorted = sortWishlistItems(
    [
      { mediaId: 'late', title: 'Late', poster: '', type: 'films', url: '', addedAt: 200, releaseDate: 'осень 2027', year: 2027 },
      { mediaId: 'early', title: 'Early', poster: '', type: 'films', url: '', addedAt: 100, releaseDate: 'весна 2027', year: 2027 },
    ],
    now
  );
  assert.deepEqual(sorted.map((x) => x.mediaId), ['early', 'late']);
});

test('RezkaProvider.lookupReleaseDate isolates sequel numbers, strips accents, rejects sub-articles, deduplicates in-flight/QIDs, and skips caching network failures', async () => {
  const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const provider = new RezkaProvider();

  const origFetch = global.fetch;
  const calls = [];
  let failNetwork = false;

  global.fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (failNetwork) {
      throw new Error('network timeout');
    }
    if (u.includes('ru.wikipedia.org/w/api.php')) {
      if (u.includes(encodeURIComponent('Шрек 5'))) {
        return {
          ok: true,
          json: async () => ({
            query: {
              pages: {
                1: {
                  index: 1,
                  title: 'Шрек (мультфильм)',
                  extract: '«Шрек» — американский мультфильм 2001 года.',
                  pageprops: { wikibase_item: 'Q483815' },
                },
                2: {
                  index: 2,
                  title: 'Шрек 5 (саундтрек)',
                  extract: 'Саундтрек к мультфильму Шрек 5.',
                  pageprops: { wikibase_item: 'Q999999' },
                },
                3: {
                  index: 3,
                  title: 'Шрек 5',
                  extract: '«Шре́к 5» — предстоящий американский мультфильм.',
                  pageprops: { wikibase_item: 'Q30750216' },
                },
              },
            },
          }),
        };
      }
      return { ok: true, json: async () => ({ query: { pages: {} } }) };
    }
    if (u.includes('en.wikipedia.org/w/api.php')) {
      return {
        ok: true,
        json: async () => ({
          query: {
            pages: {
              10: {
                index: 1,
                title: 'Shrek 5',
                extract: 'Shrek 5 is an upcoming American animated film.',
                pageprops: { wikibase_item: 'Q30750216' },
              },
            },
          },
        }),
      };
    }
    if (u.includes('www.wikidata.org/w/api.php')) {
      assert.match(u, /action=wbgetclaims/);
      assert.match(u, /property=P577/);
      if (u.includes('entity=Q30750216')) {
        return {
          ok: true,
          json: async () => ({
            claims: {
              P577: [
                { rank: 'normal', mainsnak: { datavalue: { value: { time: '+2027-06-30T00:00:00Z', precision: 11 } } } },
              ],
            },
          }),
        };
      }
      return { ok: true, json: async () => ({ claims: {} }) };
    }
    if (u.includes('api.tvmaze.com')) {
      return { ok: true, json: async () => [] };
    }
    return { ok: false, json: async () => ({}) };
  };

  try {
    // 1. Network failure must NOT cache approximate fallback
    failNetwork = true;
    const failedRes = await provider.lookupReleaseDate({
      title: 'Шрек 5',
      origTitle: 'Shrek 5',
      year: 2027,
      type: 'cartoons',
    });
    assert.equal(failedRes.precision, 'approximate');
    assert.equal(failedRes.releaseDate, undefined);

    // 2. Subsequent call succeeds (proving failed network call was not cached) & concurrent calls deduplicate
    failNetwork = false;
    calls.length = 0;
    const [resA, resB] = await Promise.all([
      provider.lookupReleaseDate({ title: 'Шрек 5', origTitle: 'Shrek 5', year: 2027, type: 'cartoons' }),
      provider.lookupReleaseDate({ title: 'Шрек 5', origTitle: 'Shrek 5', year: 2027, type: 'cartoons' }),
    ]);
    assert.deepEqual(resA, { releaseDate: '2027-06-30', precision: 'exact', year: 2027, source: 'wikidata' });
    assert.deepEqual(resB, resA);

    // Q30750216 should be queried only once (deduplicated across RU+EN & in-flight), and Q483815 / Q999999 must NOT be queried
    const wdCalls = calls.filter((u) => u.includes('wikidata.org'));
    assert.equal(wdCalls.length, 1);
    assert.match(wdCalls[0], /entity=Q30750216/);
  } finally {
    global.fetch = origFetch;
  }
});

test('useSettingsStore.toggleWishlist checks internet date, updates countdown toast, and guards add-then-remove race condition', async () => {
  const prevWindow = global.window;
  const prevLocalStorage = global.localStorage;
  let lookupCalls = 0;
  let resolveLookup;

  global.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };
  let persistedSettings = null;
  global.window = {
    api: {
      saveSettings: async (patch) => {
        persistedSettings = { ...(persistedSettings || {}), ...patch };
        return persistedSettings;
      },
      getSettings: async () => persistedSettings || {},
      lookupReleaseDate: () => {
        lookupCalls += 1;
        return new Promise((resolve) => {
          resolveLookup = resolve;
        });
      },
      getDetails: async () => null,
    },
  };

  try {
    const { useSettingsStore } = loadTs('src/renderer/stores/useSettingsStore.ts');
    persistedSettings = { ...useSettingsStore.getState().settings };
    const futureYear = new Date().getFullYear() + 1;
    const exactIso = `${futureYear}-12-20`;

    // Case 1: Add without exact date -> shows checking notice -> resolves with exact date -> updates wishlist & shows days left
    const added = await useSettingsStore.getState().toggleWishlist({
      mediaId: 'm-1',
      title: 'Тестовый фильм',
      poster: '',
      type: 'films',
      year: futureYear,
      url: 'https://example.com/m-1',
    });
    assert.equal(added, true);
    assert.equal(lookupCalls, 1);
    assert.ok(useSettingsStore.getState().checkingWishlistDateIds.includes('m-1'));
    assert.match(useSettingsStore.getState().globalNotice?.message || '', /проверяем точную дату/i);

    resolveLookup({ releaseDate: exactIso, precision: 'exact', year: futureYear, source: 'wikidata' });
    await new Promise((r) => setTimeout(r, 25));

    const entry = useSettingsStore.getState().settings.wishlist.find((w) => w.mediaId === 'm-1');
    assert.equal(entry?.releaseDate, exactIso);
    assert.equal(useSettingsStore.getState().checkingWishlistDateIds.includes('m-1'), false);
    assert.match(useSettingsStore.getState().globalNotice?.message || '', /Осталось \d+ дн\./);

    // Case 2: Race condition — add then immediately remove before lookup resolves -> must NOT re-add or show stale toast
    useSettingsStore.getState().dismissGlobalNotice();
    await useSettingsStore.getState().toggleWishlist({
      mediaId: 'm-race',
      title: 'Гонка',
      poster: '',
      type: 'films',
      year: futureYear,
      url: 'https://example.com/m-race',
    });
    await useSettingsStore.getState().toggleWishlist({
      mediaId: 'm-race',
      title: 'Гонка',
      poster: '',
      type: 'films',
      year: futureYear,
      url: 'https://example.com/m-race',
    });
    useSettingsStore.getState().dismissGlobalNotice();
    resolveLookup({ releaseDate: exactIso, precision: 'exact', year: futureYear, source: 'wikidata' });
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(useSettingsStore.getState().settings.wishlist.some((w) => w.mediaId === 'm-race'), false);
    assert.equal(useSettingsStore.getState().globalNotice, null);

    // Case 3: Item already has exact date -> shows days left immediately without calling lookupReleaseDate
    const callsBefore = lookupCalls;
    await useSettingsStore.getState().toggleWishlist({
      mediaId: 'm-exact',
      title: 'Точная дата',
      poster: '',
      type: 'films',
      year: futureYear,
      url: 'https://example.com/m-exact',
      releaseDate: exactIso,
    });
    assert.equal(lookupCalls, callsBefore);
    assert.match(useSettingsStore.getState().globalNotice?.message || '', /Осталось \d+ дн\./);
  } finally {
    if (prevWindow === undefined) delete global.window;
    else global.window = prevWindow;
    if (prevLocalStorage === undefined) delete global.localStorage;
    else global.localStorage = prevLocalStorage;
  }
});
