const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const rootDir = path.resolve(__dirname, '..');

function loadTs(relPath, external = ['electron', '@capacitor/core', '@capacitor/app', '@capacitor/browser', '@capacitor/status-bar']) {
  const fullPath = path.join(rootDir, relPath);
  const res = esbuild.buildSync({
    entryPoints: [fullPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external,
  });
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (id === 'electron') {
      return {
        app: {
          name: 'hdrezka-desktop',
          getPath: () => require('node:os').tmpdir(),
          getName: () => 'HDREZKA',
          getVersion: () => '0.33.7',
          whenReady: () => new Promise(() => {}),
          commandLine: { appendSwitch: () => {} },
          isPackaged: false,
        },
        ipcMain: { handle: () => {}, on: () => {} },
        BrowserWindow: class {},
        shell: { openExternal: async () => true },
        session: { defaultSession: {} },
        screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
        net: { fetch: global.fetch },
        webContents: { getAllWebContents: () => [] },
        webFrameMain: {},
      };
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', '__dirname', '__filename', res.outputFiles[0].text);
  fn(customRequire, mod, mod.exports, path.dirname(fullPath), fullPath);
  return mod.exports;
}

const {
  RezkaProvider,
  isMatchingWikiMediaPage,
  pickBestMirrorMatch,
} = loadTs('src/core/providers/rezka/provider.ts');

async function withMockFetch(handler, fn) {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const res = await handler(String(url), opts);
    if (res) return res;
    return { ok: false, status: 404, text: async () => '', json: async () => ({}), headers: new Headers() };
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = origFetch;
  }
}

test('isMatchingWikiMediaPage rejects biographies, cities, wrong franchise films, and year mismatches', () => {
  // Bug #1: "Король Фриско" (2026, series) must NOT match Жанна Фриске or the city Frisco
  assert.equal(
    isMatchingWikiMediaPage({
      pageTitle: 'Фриске, Жанна Владимировна',
      extract: 'Жа́нна Влади́мировна Фри́ске (8 июля 1974 — 15 июня 2015) — российская эстрадная певица, телеведущая, киноактриса. Снялась в фильме Ночной дозор.',
      title: 'Король Фриско',
      year: 2026,
      type: 'series',
      nowYear: 2026,
    }),
    false
  );
  assert.equal(
    isMatchingWikiMediaPage({
      pageTitle: 'Фриско (Техас)',
      extract: 'Фриско — город в штате Техас, США.',
      title: 'Король Фриско',
      year: 2026,
      type: 'series',
      nowYear: 2026,
    }),
    false
  );
  assert.equal(
    isMatchingWikiMediaPage({
      pageTitle: 'Король Фриско (телесериал)',
      extract: '«Король Фриско» (англ. Frisco King) — американский драматический телесериал 2026 года о городке в Техасе.',
      title: 'Король Фриско',
      origTitle: 'Frisco King',
      year: 2026,
      type: 'series',
      nowYear: 2026,
    }),
    true
  );

  // Bug #2: Upcoming "Гарри Поттер" (2026, series) must NOT match the 2001 movie or franchise article
  assert.equal(
    isMatchingWikiMediaPage({
      pageTitle: 'Гарри Поттер и философский камень (фильм)',
      extract: '«Гарри Поттер и философский камень» — фэнтезийный фильм 2001 года режиссёра Криса Коламбуса.',
      title: 'Гарри Поттер',
      origTitle: 'Harry Potter',
      year: 2026,
      type: 'series',
      nowYear: 2026,
    }),
    false
  );
  assert.equal(
    isMatchingWikiMediaPage({
      pageTitle: 'Гарри Поттер (франшиза)',
      extract: '«Гарри Поттер» — медиафраншиза, основанная на серии романов.',
      title: 'Гарри Поттер',
      origTitle: 'Harry Potter',
      year: 2026,
      type: 'series',
      nowYear: 2026,
    }),
    false
  );
  assert.equal(
    isMatchingWikiMediaPage({
      pageTitle: 'Гарри Поттер (телесериал)',
      extract: '«Гарри Поттер» (англ. Harry Potter) — предстоящий фэнтезийный телесериал, премьера запланирована на 2026 год.',
      title: 'Гарри Поттер',
      origTitle: 'Harry Potter',
      year: 2026,
      type: 'series',
      nowYear: 2026,
    }),
    true
  );

  // Regular released film matches film, not series
  assert.equal(
    isMatchingWikiMediaPage({
      pageTitle: 'Интерстеллар',
      extract: '«Интерстеллар» (англ. Interstellar) — научно-фантастический фильм 2014 года режиссёра Кристофера Нолана.',
      title: 'Интерстеллар',
      origTitle: 'Interstellar',
      year: 2014,
      type: 'films',
      nowYear: 2026,
    }),
    true
  );
  assert.equal(
    isMatchingWikiMediaPage({
      pageTitle: 'Интерстеллар',
      extract: '«Интерстеллар» (англ. Interstellar) — научно-фантастический фильм 2014 года режиссёра Кристофера Нолана.',
      title: 'Интерстеллар',
      origTitle: 'Interstellar',
      year: 2014,
      type: 'series',
      nowYear: 2026,
    }),
    false
  );
});

test('fetchCriticReviews and resolveKinopoiskId ignore unrelated Wikipedia hits like Жанна Фриске for Король Фриско (2026)', async () => {
  const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
  let wikidataCalled = false;

  await withMockFetch(
    async (url) => {
      if (url.includes('ru.wikipedia.org/w/api.php') && url.includes('generator=search')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                101: {
                  pageid: 101,
                  index: 1,
                  title: 'Фриске, Жанна Владимировна',
                  extract: 'Жа́нна Влади́мировна Фри́ске (1974—2015) — российская эстрадная певица и киноактриса.',
                  pageprops: { wikibase_item: 'Q237705' },
                },
              },
            },
          }),
          headers: new Headers(),
        };
      }
      if (url.includes('wikidata.org')) {
        wikidataCalled = true;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            entities: {
              Q237705: { claims: { P2603: [{ mainsnak: { datavalue: { value: '999999' } } }] } },
            },
          }),
          headers: new Headers(),
        };
      }
      return null;
    },
    async () => {
      const criticReviews = await provider.fetchCriticReviews('Король Фриско', 2026, { type: 'series' });
      assert.deepEqual(criticReviews, [], 'Fresh series without matching wiki page or ratings must return []');

      const kpId = await provider.resolveKinopoiskId('Король Фриско', 2026, 'Frisco King', undefined, 'series');
      assert.equal(kpId, null, 'Unrelated Wikipedia biography must not resolve to a Kinopoisk ID');
      assert.equal(wikidataCalled, false, 'Wikidata must not even be queried for rejected Wikipedia pages');
    }
  );
});

test('fetchCriticReviews still extracts real critic reviews for a matching Wikipedia film page', async () => {
  const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);

  await withMockFetch(
    async (url) => {
      if (url.includes('ru.wikipedia.org/w/api.php') && url.includes('generator=search')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                555: {
                  pageid: 555,
                  index: 1,
                  title: 'Интерстеллар',
                  extract: '«Интерстеллар» — научно-фантастический фильм 2014 года режиссёра Кристофера Нолана.',
                },
              },
            },
          }),
          headers: new Headers(),
        };
      }
      if (url.includes('ru.wikipedia.org/w/api.php') && url.includes('pageids=555')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                555: {
                  pageid: 555,
                  title: 'Интерстеллар',
                  extract:
                    '«Интерстеллар» — научно-фантастический фильм 2014 года.\n\n== Критика ==\nФильм получил преимущественно положительные отзывы кинокритиков, которые высоко оценили визуальные эффекты, музыку Ханса Циммера и актёрскую игру Мэттью Макконахи.',
                },
              },
            },
          }),
          headers: new Headers(),
        };
      }
      return null;
    },
    async () => {
      const reviews = await provider.fetchCriticReviews('Интерстеллар', 2014, { type: 'films', ratingImdb: 8.7 });
      assert.ok(reviews.some((r) => r.id === 'wiki-critic-555-0' && r.text.includes('Ханса Циммера')));
    }
  );
});

test('pickBestMirrorMatch and resolveLordfilmUrl reject old movies when matching upcoming series like Гарри Поттер', async () => {
  const currentYear = new Date().getFullYear();
  const futureYear = currentYear + 1;

  // Undated subtitle film must NOT match current-year series
  const undatedMovie = {
    id: '100',
    title: 'Гарри Поттер и философский камень',
    url: 'https://kinogo.film/100-harry-potter.html',
    type: 'series', // even if misclassified on a mirror
  };
  assert.equal(
    pickBestMirrorMatch([undatedMovie], { title: 'Гарри Поттер', year: currentYear, type: 'series' }),
    null
  );

  // Undated exact-title card must NOT match a future-year upcoming title
  const undatedExact = {
    id: '101',
    title: 'Гарри Поттер',
    url: 'https://kinogo.film/101-harry-potter.html',
    type: 'series',
  };
  assert.equal(
    pickBestMirrorMatch([undatedExact], { title: 'Гарри Поттер', year: futureYear, type: 'series' }),
    null
  );

  // Lordfilm movies must NOT match a series (even undated or within 15 years)
  const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
  await withMockFetch(
    async (url) => {
      if (url.includes('lordfilm.org/index.php?do=search')) {
        return {
          ok: true,
          status: 200,
          text: async () => `
            <div class="th-item">
              <div class="item__desc">
                <a class="item__title" href="https://lordfilm.org/1001-garri-potter-i-filosofskij-kamen.html">Гарри Поттер и философский камень</a>
                <div class="item__year"></div>
              </div>
            </div>
            <div class="th-item">
              <div class="item__desc">
                <a class="item__title" href="https://lordfilm.org/1002-garri-potter-i-dary-smerti-2011.html">Гарри Поттер и Дары Смерти</a>
                <div class="item__year">2011</div>
              </div>
            </div>
          `,
          headers: new Headers(),
        };
      }
      return null;
    },
    async () => {
      const matched = await provider.resolveLordfilmUrl({
        title: 'Гарри Поттер',
        origTitle: 'Harry Potter',
        year: currentYear,
        type: 'series',
      });
      assert.equal(matched, null, 'Lordfilm movies must not match upcoming Harry Potter series');
    }
  );
});

test('getKinogoDetails keeps unreleased Harry Potter series unreleased and does not substitute old 2001 movie via Wikipedia/Collaps', async () => {
  const currentYear = new Date().getFullYear();
  const futureYear = currentYear + 1;
  const provider = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
  provider.hasWorkingKinobase = () => false;
  provider.fetchKinogoEnrichment = async () => null;
  provider.fetchRezkaOpenEnrichment = async () => null;
  provider.fetchLordfilmEnrichment = async () => null;
  provider.lookupReleaseDate = async () => ({ releaseDate: `25 декабря ${futureYear}`, precision: 'exact', year: futureYear });

  let collapsCalledWith = null;
  provider.fetchCollapsPlayerData = async (kp) => {
    collapsCalledWith = kp;
    return {
      isSeries: false,
      translators: [{ id: 1, name: 'Дубляж', premium: false }],
      getEpisodeData: () => ({ hls: 'https://cdn.example/old-2001-movie.m3u8', subtitles: [] }),
    };
  };

  await withMockFetch(
    async (url) => {
      if (url.includes('kinogo.film/99901-garri-potter.html')) {
        return {
          ok: true,
          status: 200,
          text: async () => `
            <html><head><title>Гарри Поттер (${futureYear}) сериал</title></head><body>
              <h1>Гарри Поттер (${futureYear})</h1>
              <div class="movie-info">
                <span>Год выхода: ${futureYear}</span>
                <span>Премьера: 25 декабря ${futureYear}</span>
                <span>Жанры: Сериалы, Фэнтези</span>
              </div>
              <iframe src="https://www.youtube.com/embed/trailer123"></iframe>
            </body></html>
          `,
          headers: new Headers(),
        };
      }
      if (url.includes('ru.wikipedia.org/w/api.php')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: {
              pages: {
                2001: {
                  pageid: 2001,
                  index: 1,
                  title: 'Гарри Поттер и философский камень (фильм)',
                  extract: '«Гарри Поттер и философский камень» — фильм 2001 года.',
                  pageprops: { wikibase_item: 'Q102438' },
                },
              },
            },
          }),
          headers: new Headers(),
        };
      }
      return null;
    },
    async () => {
      const details = await provider.getDetails('https://kinogo.film/99901-garri-potter.html', {
        title: 'Гарри Поттер',
        origTitle: 'Harry Potter',
        year: futureYear,
        type: 'series',
      });
      assert.equal(details.isUnreleased, true, 'Upcoming Harry Potter series must stay unreleased');
      assert.equal(collapsCalledWith, null, 'Old 2001 movie kpId must NOT be fetched from Collaps');
      assert.deepEqual(details.reviews, [], 'No mismatched reviews should be attached');

      // Attempting to play the confirmed unreleased future series must throw immediately without calling findAlternativeStream
      let altCalled = false;
      provider.findAlternativeStream = async () => {
        altCalled = true;
        return { streams: [{ quality: '1080p', hls: 'https://cdn.example/old.m3u8' }], subtitles: [] };
      };
      await assert.rejects(
        () => provider.getStream({ mediaId: details.id, translatorId: 1, season: 1, episode: 1 }),
        /ещё не вышел/i
      );
      assert.equal(altCalled, false, 'findAlternativeStream must not run for confirmed unreleased future series');
    }
  );
});

test('DetailsPage and translations render an explicit empty state when there are no reviews', () => {
  const detailsSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const transSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/i18n/translations.ts'), 'utf8');
  assert.match(detailsSrc, /t\.details\.reviewsEmpty/);
  const matches = transSrc.match(/reviewsEmpty:/g) || [];
  assert.equal(matches.length, 3, 'reviewsEmpty must be translated for all 3 locales (ru, uk, en)');
});

test('isMatchingWikiMediaPage accepts multi-paragraph Wikipedia lead where premiere year appears after char 600', () => {
  const longLead =
    '«Гарри Поттер» (англ. Harry Potter) — будущий британо-американский фэнтезийный сериал, разработанный для американской телевизионной сети HBO на основе серии романов Джоан Роулинг, вторая их экранизация после серии фильмов от Warner Bros. Pictures. Основных героев в нём играют Доминик Маклафлин (Гарри Поттер), Аластер Стаут (Рон Уизли) и Арабелла Стэнтон (Гермиона Грейнджер). Другие роли получили Джон Литгоу (Альбус Дамблдор), Джанет Мактир (Минерва Макгонагалл), Паапа Эссьеду (Северус Снегг), Ник Фрост (Рубеус Хагрид).\n' +
    'Работа над сериалом началась в 2021 году. Шоураннером является Франческа Гардинер, режиссёром — Марк Майлод. Производство рассчитано на 10 лет, на основе каждого романа Роулинг будет снят один сезон. Премьерный показ первого сезона, «Гарри Поттер и философский камень», начнётся 25 декабря 2026 года.';
  assert.equal(
    isMatchingWikiMediaPage({
      pageTitle: 'Гарри Поттер (сериал)',
      extract: longLead,
      title: 'Гарри Поттер',
      origTitle: 'Harry Potter',
      year: 2026,
      type: 'series',
      nowYear: 2026,
    }),
    true
  );
});

test('pickBestMirrorMatch uses future releaseDate when year is missing or currentYear and rejects undated exact-title hits', () => {
  const futureDate = new Date(Date.now() + 5 * 86400_000);
  const futureIso = futureDate.toISOString().slice(0, 10);
  const undatedExact = {
    id: '200',
    title: 'Гарри Поттер',
    url: 'https://kinogo.film/200-harry-potter.html',
    type: 'series',
  };
  assert.equal(
    pickBestMirrorMatch([undatedExact], {
      title: 'Гарри Поттер',
      releaseDate: futureIso,
      type: 'series',
    }),
    null,
    'Undated exact-title card must not match when releaseDate is in the future and year is missing'
  );
  assert.equal(
    pickBestMirrorMatch([undatedExact], {
      title: 'Гарри Поттер',
      year: futureDate.getFullYear(),
      isUnreleased: true,
      type: 'series',
    }),
    null,
    'Undated exact-title card must not match an unreleased current-year title'
  );
});

test('getKinogoDetails marks current-year series with unparsed placeholder iframe as unreleased and caches releaseDate so getStream blocks immediately', async () => {
  const futureDate = new Date(Date.now() + 2 * 86400_000);
  const futureYear = futureDate.getFullYear();
  const futureIso = futureDate.toISOString().slice(0, 10);
  const provider = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
  provider.hasWorkingKinobase = () => false;
  provider.fetchKinogoEnrichment = async () => null;
  provider.fetchRezkaOpenEnrichment = async () => null;
  provider.fetchLordfilmEnrichment = async () => null;
  provider.lookupReleaseDate = async () => ({ releaseDate: futureIso, precision: 'exact', year: futureYear });

  await withMockFetch(
    async (url) => {
      if (url.includes('kinogo.film/121708-serial-garri-potter.html')) {
        return {
          ok: true,
          status: 200,
          text: async () => `
            <html><head><title>Сериал Гарри Поттер и философский камень (${futureYear})</title></head><body>
              <h1>Сериал Гарри Поттер и философский камень</h1>
              <div class="movie-info">
                <span>Год выхода: ${futureYear}</span>
                <span>Жанры: Сериалы, Фэнтези</span>
              </div>
              <iframe class="lazy" data-src="https://etelstan-as.stravers.live/?token_movie=dead"></iframe>
              <iframe data-src="https://api.datavex.ws/embed/movie/94996"></iframe>
              <iframe src="https://www.youtube.com/embed/trailer123"></iframe>
            </body></html>
          `,
          headers: new Headers(),
        };
      }
      return null;
    },
    async () => {
      const details = await provider.getDetails('https://kinogo.film/121708-serial-garri-potter.html', {
        title: 'Сериал Гарри Поттер и философский камень',
        year: futureYear,
        type: 'series',
      });
      assert.equal(details.isUnreleased, true, 'Unparsed placeholder iframe with 0 translators/seasons/quality must stay unreleased');
      assert.equal(details.releaseDate, futureIso, 'Enriched future releaseDate must be preserved');

      let altCalled = false;
      provider.findAlternativeStream = async () => {
        altCalled = true;
        return { streams: [{ quality: '1080p', hls: 'https://cdn.example/old-2001.m3u8' }], subtitles: [] };
      };
      await assert.rejects(
        () => provider.getStream({ mediaId: details.id, title: details.title, year: details.year, translatorId: 1 }),
        /Сериал.*ещё не вышел/i
      );
      assert.equal(altCalled, false, 'findAlternativeStream must be skipped when enriched releaseDate is in the future (even in currentYear)');
    }
  );
});

test('DetailsPage blocks handleWatch and disables Watch button until getDetails finishes loading', () => {
  const detailsPageSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/DetailsPage.tsx'), 'utf8');
  assert.match(detailsPageSrc, /const \[loadedDetailsId, setLoadedDetailsId\] = useState<string \| null>\(null\)/);
  assert.match(detailsPageSrc, /const isDetailsPending = loading \|\| isFetchingDetails \|\| Boolean\(selectedMediaId && loadedDetailsId !== selectedMediaId\)/);
  assert.match(detailsPageSrc, /if \(!details \|\| isDetailsPending \|\| \(details\.isUnreleased && !details\.antiBot\)\) return;/);
  assert.match(detailsPageSrc, /disabled=\{isDetailsPending\}[\s\S]{0,120}onClick=\{\(\) => handleWatch\(\)\}/);
});
