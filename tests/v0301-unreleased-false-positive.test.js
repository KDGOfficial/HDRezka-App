const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');

const projectRoot = path.resolve(__dirname, '..');

function loadProvider() {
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
  return mod.exports;
}

const { RezkaProvider } = loadProvider();
const currentYear = new Date().getFullYear();

function makeKinogoHtml({
  title = 'Крик 7',
  year = currentYear,
  premiere = `25 февраля ${currentYear}`,
  quality = 'WEB-DL 720',
  hasTrailerButton = true,
  hasCinemar = true,
  hasYoutubeIframe = false,
} = {}) {
  return `
    <html><head><title>${title}</title></head><body>
      <h1>${title}</h1>
      <div class="sInfo">
        <span>Год выпуска: ${year}</span>
        <span>Премьера: ${premiere}</span>
        ${quality ? `<span>Качество: ${quality}</span>` : ''}
      </div>
      ${hasTrailerButton ? '<button class="js-player-trailer player__trailer" data-src="https://www.youtube.com/embed/abc123">Трейлер</button>' : ''}
      ${hasCinemar ? '<iframe src="https://cinemar.cc/embed/112768/+abc"></iframe>' : ''}
      ${hasYoutubeIframe ? '<iframe src="https://www.youtube.com/embed/xyz789"></iframe>' : ''}
    </body></html>
  `;
}

function withMockFetch(htmlBySubstr, fn) {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const s = String(url);
    for (const [substr, body] of Object.entries(htmlBySubstr)) {
      if (s.includes(substr)) {
        return new Response(body, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
    }
    return new Response('', { status: 404 });
  };
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.fetch = origFetch;
    });
}

function stubKinogoBase(provider, lordfilmEnrich) {
  provider.fetchCollapsPlayerData = async () => null;
  provider.extractCinemarPlayerTree = async () => null;
  provider.fetchKinobaseEnrichment = async () => null;
  provider.fetchKinogoEnrichment = async () => null;
  provider.fetchCriticReviews = async () => [];
  provider.fetchKinopoiskReviews = async () => [];
  provider.lookupReleaseDate = async () => null;
  provider.fetchLordfilmEnrichment = async () => lordfilmEnrich;
}

test('getKinogoDetails does not mark released current-year movies as unreleased when js-player-trailer button is present alongside Cinemar/Lordfilm', async () => {
  const provider = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
  stubKinogoBase(provider, {
    pageUrl: 'https://lordfilm.org/90615-krik-7.html',
    balancerSrc: 'https://kurolesya.link/balancer-api/iframe?movie_id=1',
    shizaEmbedUrl: 'https://bd.shizahd.pro/iframe/abc',
    translators: [
      { id: 1, name: 'HDrezka Studio (Проф.многоголосый)', premium: false, camrip: false },
      { id: 2, name: 'LostFilm', premium: false, camrip: false },
    ],
    isCamRipOnly: false,
  });

  await withMockFetch(
    { '120426-krik-7.html': makeKinogoHtml({ title: 'Крик 7', quality: 'WEB-DL 720', hasTrailerButton: true, hasCinemar: true }) },
    async () => {
      const details = await provider.getDetails('https://kinogo.film/120426-krik-7.html');
      assert.equal(details.year, currentYear);
      assert.equal(details.isUnreleased, false);
      assert.ok(details.translators.some((t) => t.name.includes('LostFilm')));
    }
  );
});

test('getKinogoDetails marks released current-year movie with WEB-DL + Cinemar + js-player-trailer as released even when Lordfilm returns null', async () => {
  const provider = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
  stubKinogoBase(provider, null);

  await withMockFetch(
    { '123114-avatar.html': makeKinogoHtml({ title: 'Аватар: Семь убежищ', quality: 'WEB-DL 720', hasTrailerButton: true, hasCinemar: true }) },
    async () => {
      const details = await provider.getDetails('https://kinogo.film/123114-avatar.html');
      assert.equal(details.year, currentYear);
      assert.equal(details.isUnreleased, false);
    }
  );
});

test('getKinogoDetails unlocks current-year movie when Kinogo only has YouTube trailer but Lordfilm has clean HD', async () => {
  const provider = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
  stubKinogoBase(provider, {
    pageUrl: 'https://lordfilm.org/90350-monstr.html',
    shizaEmbedUrl: 'https://bd.shizahd.pro/iframe/monstr',
    translators: [{ id: 1, name: 'Дубляж', premium: false, camrip: false }],
    isCamRipOnly: false,
  });

  await withMockFetch(
    { '125846-monstr.html': makeKinogoHtml({ title: 'Монстр', quality: '', hasTrailerButton: false, hasCinemar: false, hasYoutubeIframe: true }) },
    async () => {
      const details = await provider.getDetails('https://kinogo.film/125846-monstr.html');
      assert.equal(details.year, currentYear);
      assert.equal(details.isUnreleased, false);
    }
  );
});

test('getKinogoDetails keeps genuinely unreleased YouTube-only movie as isUnreleased=true when Lordfilm has nothing', async () => {
  const provider = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
  stubKinogoBase(provider, null);

  await withMockFetch(
    { '125845-pomenjaj-vodu-cvetam.html': makeKinogoHtml({ title: 'Поменяй воду цветам', quality: '', hasTrailerButton: false, hasCinemar: false, hasYoutubeIframe: true }) },
    async () => {
      const details = await provider.getDetails('https://kinogo.film/125845-pomenjaj-vodu-cvetam.html');
      assert.equal(details.year, currentYear);
      assert.equal(details.isUnreleased, true);
    }
  );
});

test('getKinogoDetails keeps TS movie unreleased when Lordfilm is CamRip-only or missing, and unlocks when Lordfilm has clean HD dubs', async () => {
  const pCam = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
  stubKinogoBase(pCam, {
    pageUrl: 'https://lordfilm.org/94308-djuna.html',
    balancerSrc: 'https://kurolesya.link/balancer-api/iframe?movie_id=170724',
    shizaEmbedUrl: 'https://bd.shizahd.pro/iframe/dune',
    translators: [{ id: 1, name: 'звук с TS', premium: false, camrip: true }],
    isCamRipOnly: true,
  });
  await withMockFetch(
    { '129000-djuna.html': makeKinogoHtml({ title: 'Дюна: Часть третья', quality: 'TS', hasTrailerButton: true, hasCinemar: true }) },
    async () => {
      const dCam = await pCam.getDetails('https://kinogo.film/129000-djuna.html');
      assert.equal(dCam.isUnreleased, true);
    }
  );

  // Synthetic fallback translator must NOT clear isUnreleased on a TS movie when Lordfilm returns null
  const pNull = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
  stubKinogoBase(pNull, null);
  await withMockFetch(
    { '129001-djuna.html': makeKinogoHtml({ title: 'Дюна: Часть третья', quality: 'TS', hasTrailerButton: true, hasCinemar: true }) },
    async () => {
      const dNull = await pNull.getDetails('https://kinogo.film/129001-djuna.html');
      assert.equal(dNull.isUnreleased, true);
    }
  );

  // Stale TS badge on Kinogo is overridden when Lordfilm already has clean HD studio dubs
  const pClean = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
  stubKinogoBase(pClean, {
    pageUrl: 'https://lordfilm.org/92475-odisseja.html',
    balancerSrc: 'https://kurolesya.link/balancer-api/iframe?movie_id=92475',
    shizaEmbedUrl: 'https://bd.shizahd.pro/iframe/odisseja',
    translators: [{ id: 1, name: 'LostFilm', premium: false, camrip: false }],
    isCamRipOnly: false,
  });
  await withMockFetch(
    { '120436-odisseja.html': makeKinogoHtml({ title: 'Одиссея', quality: 'TS', hasTrailerButton: true, hasCinemar: true }) },
    async () => {
      const dClean = await pClean.getDetails('https://kinogo.film/120436-odisseja.html');
      assert.equal(dClean.isUnreleased, false);
    }
  );
});

test('getDetails on rezka.ac uses clean Lordfilm enrichment to unlock released titles and keeps CamRip-only titles unreleased', async () => {
  const makeRezkaHtml = ({ title, quality = '', hasIframe = false }) => `
    <html><head><title>${title}</title></head><body>
      <div class="b-post__title"><h1>${title}</h1></div>
      <table class="b-post__info">
        <tr><td>Дата выхода:</td><td>10 февраля ${currentYear}</td></tr>
        ${quality ? `<tr><td>В качестве:</td><td>${quality}</td></tr>` : ''}
      </table>
      ${hasIframe ? '<iframe src="//api.datavex.ws/embed/movie/89309"></iframe>' : ''}
    </body></html>
  `;

  // Case 1: No iframe on rezka.ac yet, but Lordfilm already has clean HD -> unlocked + currentTranslatorId updated
  const pUnlocked = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
  pUnlocked.fetchHtml = async () => makeRezkaHtml({ title: 'Крик 7' });
  pUnlocked.fetchKinogoEnrichment = async () => null;
  pUnlocked.fetchCollapsPlayerData = async () => null;
  pUnlocked.fetchCriticReviews = async () => [];
  pUnlocked.fetchKinopoiskReviews = async () => [];
  pUnlocked.probeTranslators = async () => [];
  pUnlocked.fetchLordfilmEnrichment = async () => ({
    pageUrl: 'https://lordfilm.org/90615-krik-7.html',
    shizaEmbedUrl: 'https://bd.shizahd.pro/iframe/krik7',
    translators: [{ id: 1, name: 'RedHeadSound', premium: false, camrip: false }],
    isCamRipOnly: false,
  });
  const dUnlocked = await pUnlocked.getDetails('https://rezka.ac/films/28001-krik-7.html');
  assert.equal(dUnlocked.isUnreleased, false);
  assert.equal(dUnlocked.currentTranslatorId, 5001);

  // Case 2: TS on rezka.ac + CamRip-only on Lordfilm -> stays unreleased
  const pCam = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
  pCam.fetchHtml = async () => makeRezkaHtml({ title: 'Дюна: Часть третья', quality: 'TS', hasIframe: true });
  pCam.fetchKinogoEnrichment = async () => null;
  pCam.fetchCollapsPlayerData = async () => null;
  pCam.fetchCriticReviews = async () => [];
  pCam.fetchKinopoiskReviews = async () => [];
  pCam.probeTranslators = async () => [];
  pCam.fetchLordfilmEnrichment = async () => ({
    pageUrl: 'https://lordfilm.org/94308-djuna.html',
    balancerSrc: 'https://kurolesya.link/balancer-api/iframe?movie_id=170724',
    shizaEmbedUrl: 'https://bd.shizahd.pro/iframe/dune',
    translators: [{ id: 1, name: 'звук с TS', premium: false, camrip: true }],
    isCamRipOnly: true,
  });
  const dCam = await pCam.getDetails('https://rezka.ac/films/27874-djuna-chast-tretja.html');
  assert.equal(dCam.isUnreleased, true);

  // Case 3: Stale TS on rezka.ac + clean HD on Lordfilm -> unlocked
  const pUpgraded = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
  pUpgraded.fetchHtml = async () => makeRezkaHtml({ title: 'Одиссея', quality: 'TS', hasIframe: true });
  pUpgraded.fetchKinogoEnrichment = async () => null;
  pUpgraded.fetchCollapsPlayerData = async () => null;
  pUpgraded.fetchCriticReviews = async () => [];
  pUpgraded.fetchKinopoiskReviews = async () => [];
  pUpgraded.probeTranslators = async () => [];
  pUpgraded.fetchLordfilmEnrichment = async () => ({
    pageUrl: 'https://lordfilm.org/92475-odisseja.html',
    shizaEmbedUrl: 'https://bd.shizahd.pro/iframe/odisseja',
    translators: [{ id: 1, name: 'LostFilm', premium: false, camrip: false }],
    isCamRipOnly: false,
  });
  const dUpgraded = await pUpgraded.getDetails('https://rezka.ac/films/28002-odisseja.html');
  assert.equal(dUpgraded.isUnreleased, false);
});

test('fetchLordfilmEnrichment marks TS + ad-only balancer as isCamRipOnly=true and populates clean balancer dubs when shiza is absent', async () => {
  const origFetch = globalThis.fetch;
  try {
    // Scenario A: Shiza has only 'звук с TS' and balancer has only ad studio 'Dragon Money Studio'
    const pA = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
    pA.resolveLordfilmUrl = async () => 'https://lordfilm.org/94308-djuna.html';
    pA.extractShizaPlayerTree = async () => ({
      ts: Date.now(),
      embedUrl: 'https://bd.shizahd.pro/iframe/dune',
      marks: [],
      translators: [{ id: 1, name: 'звук с TS', premium: false, camrip: true }],
      itemFileMap: new Map(),
    });
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes('lordfilm.org/94308')) {
        return new Response(
          '<iframe data-src="https://kurolesya.link/balancer-api/iframe?movie_id=170724"></iframe><iframe data-src="https://bd.shizahd.pro/iframe/dune"></iframe>',
          { status: 200 }
        );
      }
      if (s.includes('catalog-api/episodes?content-id=170724')) {
        return new Response(
          JSON.stringify([
            {
              episodeVariants: [
                { title: 'Dragon Money Studio', streamQuality: 'WEB_DL', filepath: 'https://cdn/master.m3u8', hasAdv: false },
              ],
            },
          ]),
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    };
    const infoA = await pA.fetchLordfilmEnrichment({ title: 'Дюна: Часть третья', year: currentYear });
    assert.equal(infoA.isCamRipOnly, true);

    // Scenario B: Balancer-only with clean non-ad WEB_DL dub
    const pB = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
    pB.resolveLordfilmUrl = async () => 'https://lordfilm.org/99000-clean.html';
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes('lordfilm.org/99000')) {
        return new Response(
          '<iframe data-src="https://kurolesya.link/balancer-api/iframe?movie_id=99000"></iframe>',
          { status: 200 }
        );
      }
      if (s.includes('catalog-api/episodes?content-id=99000')) {
        return new Response(
          JSON.stringify([
            {
              episodeVariants: [
                { title: 'Дубляж', streamQuality: 'WEB_DL', filepath: 'https://cdn/clean.m3u8', hasAdv: false },
              ],
            },
          ]),
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    };
    const infoB = await pB.fetchLordfilmEnrichment({ title: 'Чистый фильм', year: currentYear });
    assert.equal(infoB.isCamRipOnly, false);
    assert.equal(infoB.translators.length, 1);
    assert.equal(infoB.translators[0].name, 'Дубляж');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('getHdStudioDetails respects Lordfilm isCamRipOnly vs clean HD stream', async () => {
  const html = `
    <html><head><title>Тестовый фильм</title></head><body>
      <h1>Тестовый фильм</h1>
      <div class="pgs-sinfo_list">Дата выхода: 10 марта ${currentYear}</div>
    </body></html>
  `;

  const pCam = new RezkaProvider('http://hdstudio.org', ['http://hdstudio.org']);
  pCam.fetchCollapsPlayerData = async () => null;
  pCam.fetchKinogoEnrichment = async () => null;
  pCam.fetchCriticReviews = async () => [];
  pCam.fetchKinopoiskReviews = async () => [];
  pCam.lookupReleaseDate = async () => null;
  pCam.fetchLordfilmEnrichment = async () => ({
    pageUrl: 'https://lordfilm.org/1.html',
    shizaEmbedUrl: 'https://bd.shizahd.pro/iframe/1',
    translators: [{ id: 1, name: 'звук с TS', premium: false, camrip: true }],
    isCamRipOnly: true,
  });
  await withMockFetch({ 'hdstudio.org/film/1-test.html': html }, async () => {
    const dCam = await pCam.getDetails('http://hdstudio.org/film/1-test.html');
    assert.equal(dCam.year, currentYear);
    assert.equal(dCam.isUnreleased, true);
  });

  const pClean = new RezkaProvider('http://hdstudio.org', ['http://hdstudio.org']);
  pClean.fetchCollapsPlayerData = async () => null;
  pClean.fetchKinogoEnrichment = async () => null;
  pClean.fetchCriticReviews = async () => [];
  pClean.fetchKinopoiskReviews = async () => [];
  pClean.lookupReleaseDate = async () => null;
  pClean.fetchLordfilmEnrichment = async () => ({
    pageUrl: 'https://lordfilm.org/2.html',
    shizaEmbedUrl: 'https://bd.shizahd.pro/iframe/2',
    translators: [{ id: 1, name: 'LostFilm', premium: false, camrip: false }],
    isCamRipOnly: false,
  });
  await withMockFetch({ 'hdstudio.org/film/2-test.html': html }, async () => {
    const dClean = await pClean.getDetails('http://hdstudio.org/film/2-test.html');
    assert.equal(dClean.year, currentYear);
    assert.equal(dClean.isUnreleased, false);
  });
});

test('extractShizaPlayerTree returns null on ad-only tracks instead of synthesizing fake Дубляж, keeping TS+ad title unreleased', async () => {
  const origFetch = globalThis.fetch;
  try {
    const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
    provider.resolveLordfilmUrl = async () => 'https://lordfilm.org/93867-prizrachnyj-soldat.html';
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes('lordfilm.org/93867')) {
        return new Response(
          `<html><body>
            <li><span>Год выхода:</span> ${currentYear}</li>
            <li><span>Страна:</span> США</li>
            <iframe data-src="https://bd.shizahd.pro/iframe/ghost"></iframe>
            <iframe data-src="https://player.shortener2.link/balancer-api/iframe?movie_id=164252"></iframe>
          </body></html>`,
          { status: 200 }
        );
      }
      if (s.includes('bd.shizahd.pro/iframe/ghost')) {
        return new Response('<script>new Playerjs({file:"/playlist/ghost.json"});</script>', { status: 200 });
      }
      if (s.includes('bd.shizahd.pro/playlist/ghost.json')) {
        return new Response(
          JSON.stringify([
            { title: 'Dragon Money Studio', file: '[1080p]https://cdn.example/ad1.m3u8' },
            { title: '1xBet Studio', file: '[1080p]https://cdn.example/ad2.m3u8' },
          ]),
          { status: 200 }
        );
      }
      if (s.includes('catalog-api/episodes?content-id=164252')) {
        return new Response(
          JSON.stringify([
            { episodeVariants: [{ title: 'Dragon Money Studio', streamQuality: 'WEB_DL', filepath: 'https://cdn/ad.m3u8' }] },
          ]),
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    };

    const tree = await provider.extractShizaPlayerTree(
      'https://bd.shizahd.pro/iframe/ghost',
      'https://lordfilm.org/93867-prizrachnyj-soldat.html'
    );
    assert.equal(tree, null);

    const lf = await provider.fetchLordfilmEnrichment({ title: 'Призрачный солдат', year: currentYear, country: 'США' });
    assert.equal(lf.isCamRipOnly, true);
    assert.equal(lf.hasCleanStream, false);
    assert.equal(lf.translators.length, 0);
    assert.equal(provider.hasCleanLordfilmStream(lf), false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('fetchLordfilmEnrichment does not report hasCleanStream when balancer returns empty episodes or errors without Shiza', async () => {
  const origFetch = globalThis.fetch;
  try {
    const pEmpty = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
    pEmpty.resolveLordfilmUrl = async () => 'https://lordfilm.org/99111-empty.html';
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes('lordfilm.org/99111')) {
        return new Response('<iframe data-src="https://kurolesya.link/balancer-api/iframe?movie_id=99111"></iframe>', { status: 200 });
      }
      if (s.includes('catalog-api/episodes?content-id=99111')) {
        return new Response('[]', { status: 200 });
      }
      return new Response('', { status: 404 });
    };
    const infoEmpty = await pEmpty.fetchLordfilmEnrichment({ title: 'Пустой фильм', year: currentYear });
    assert.equal(infoEmpty.hasCleanStream, false);
    assert.equal(pEmpty.hasCleanLordfilmStream(infoEmpty), false);

    const pErr = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
    pErr.resolveLordfilmUrl = async () => 'https://lordfilm.org/99112-timeout.html';
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes('lordfilm.org/99112')) {
        return new Response('<iframe data-src="https://kurolesya.link/balancer-api/iframe?movie_id=99112"></iframe>', { status: 200 });
      }
      return new Response('', { status: 500 });
    };
    const infoErr = await pErr.fetchLordfilmEnrichment({ title: 'Таймаут фильм', year: currentYear });
    assert.equal(infoErr.hasCleanStream, false);
    assert.equal(pErr.hasCleanLordfilmStream(infoErr), false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('resolveLordfilmUrl retries colon prefix, matches same-year reboot without trailing digit, and strictly rejects old movies', async () => {
  const origFetch = globalThis.fetch;
  try {
    const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
    const seenStories = [];
    globalThis.fetch = async (url, init) => {
      const story = new URLSearchParams(String(init?.body || '')).get('story') || '';
      seenStories.push(story);
      if (story === 'Апокалипсис Z: Новый мир') {
        return new Response('<html><body></body></html>', { status: 200 });
      }
      if (story === 'Апокалипсис Z') {
        return new Response(
          `<html><body>
            <div class="th-item"><a class="item__title" href="https://lordfilm.org/93707-apokalipsis-z-novyj-mir.html">Апокалипсис Z: Новый мир</a><span class="item__year">(${currentYear})</span></div>
            <div class="th-item"><a class="item__title" href="https://lordfilm.org/53265-film-apocalypse-z.html">Апокалипсис Z: Начало конца</a><span class="item__year">(2024)</span></div>
          </body></html>`,
          { status: 200 }
        );
      }
      if (story === 'Очень страшное кино 6') {
        return new Response(
          `<html><body>
            <div class="th-item"><a class="item__title" href="https://lordfilm.org/91928-ochen-strashnoe-kino.html">Очень страшное кино</a><span class="item__year">(${currentYear})</span></div>
            <div class="th-item"><a class="item__title" href="https://lordfilm.org/3966-film-ochen-strashnoe-kino-2000.html">Очень страшное кино</a><span class="item__year">(2000)</span></div>
            <div class="th-item"><a class="item__title" href="https://lordfilm.org/6030-film-ochen-strashnoe-kino-4-2006.html">Очень страшное кино 4</a><span class="item__year">(2006)</span></div>
          </body></html>`,
          { status: 200 }
        );
      }
      if (story === 'Морозко') {
        return new Response(
          `<html><body>
            <div class="th-item"><a class="item__title" href="https://lordfilm.org/7996-film-morozko-1964.html">Морозко</a><span class="item__year">(1964)</span></div>
            <div class="th-item"><a class="item__title" href="https://lordfilm.org/25098-serial-morozko-2024.html">Морозко</a><span class="item__year">(1 сезон)</span></div>
          </body></html>`,
          { status: 200 }
        );
      }
      if (story === 'Голодные игры') {
        return new Response(
          `<html><body>
            <div class="th-item"><a class="item__title" href="https://lordfilm.org/93965-golodnye-igry-rassvet-zhatvy.html">Голодные игры: Рассвет Жатвы</a><span class="item__year">(${currentYear})</span></div>
          </body></html>`,
          { status: 200 }
        );
      }
      if (story === 'Мстители Доктор Дум') {
        return new Response(
          `<html><body>
            <div class="th-item"><a class="item__title" href="https://lordfilm.org/94312-mstiteli-doktor-dum.html">Мстители: Доктор Дум</a><span class="item__year">(${currentYear})</span></div>
          </body></html>`,
          { status: 200 }
        );
      }
      return new Response('<html><body></body></html>', { status: 200 });
    };

    const apoc = await provider.resolveLordfilmUrl({ title: 'Апокалипсис Z: Новый мир', year: currentYear, type: 'films' });
    assert.equal(apoc, 'https://lordfilm.org/93707-apokalipsis-z-novyj-mir.html');
    assert.ok(seenStories.includes('Апокалипсис Z'));

    const scary = await provider.resolveLordfilmUrl({ title: 'Очень страшное кино 6', year: currentYear, type: 'films' });
    assert.equal(scary, 'https://lordfilm.org/91928-ochen-strashnoe-kino.html');

    const hunger = await provider.resolveLordfilmUrl({ title: 'Голодные игры: Рассвет на Жатве', year: currentYear, type: 'films' });
    assert.equal(hunger, 'https://lordfilm.org/93965-golodnye-igry-rassvet-zhatvy.html');

    const morozko = await provider.resolveLordfilmUrl({ title: 'Морозко', year: currentYear, type: 'films' });
    assert.equal(morozko, null, 'Current-year Morozko must never match 1964 film');

    const futureMovie = await provider.resolveLordfilmUrl({ title: 'Мстители: Доктор Дум', year: currentYear + 1, type: 'films' });
    assert.equal(futureMovie, null, 'Future-year movie must not match current-year film');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('fetchLordfilmEnrichment rejects same-year homonymous movies when countries clearly conflict', async () => {
  const origFetch = globalThis.fetch;
  try {
    const provider = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
    provider.resolveLordfilmUrl = async () => 'https://lordfilm.org/90350-monstr.html';
    provider.extractShizaPlayerTree = async () => ({
      ts: Date.now(),
      embedUrl: 'https://bd.shizahd.pro/iframe/monstr',
      marks: [],
      translators: [{ id: 1, name: 'Дубляж', premium: false, camrip: false }],
      itemFileMap: new Map([['default', '[1080p]https://cdn/1080.m3u8']]),
    });
    globalThis.fetch = async (url) => {
      if (String(url).includes('lordfilm.org/90350')) {
        return new Response(
          `<html><body>
            <li><span>Год выхода:</span> ${currentYear}</li>
            <li><span>Страна:</span> США</li>
            <iframe data-src="https://bd.shizahd.pro/iframe/monstr"></iframe>
          </body></html>`,
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    };

    const cnMatch = await provider.fetchLordfilmEnrichment({ title: 'Монстр', year: currentYear, country: 'Китай' });
    assert.equal(cnMatch, null, 'Chinese Monster (2026) must not match US Monster (2026)');

    const usMatch = await provider.fetchLordfilmEnrichment({ title: 'Монстр', year: currentYear, country: 'США, Великобритания' });
    assert.ok(usMatch && usMatch.hasCleanStream === true, 'US Monster (2026) must match US Lordfilm page');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('getStream allows alternative CDN fallback on classic HDRezka mirrors when getDetails already marked current-year movie released', async () => {
  const provider = new RezkaProvider('https://hdrezka-classic.example', ['https://hdrezka-classic.example']);
  provider['mediaCache'].set('55555', {
    id: '55555',
    title: 'Крик 7',
    year: currentYear,
    type: 'films',
    isUnreleased: false,
  });
  let altCalled = false;
  provider.findAlternativeStream = async () => {
    altCalled = true;
    return {
      streams: [{ quality: '1080p', hls: 'https://cdn.example/master.m3u8', mp4: '' }],
      subtitles: [],
      isAlternative: true,
      sourceName: 'Lordfilm CDN',
    };
  };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ success: false }), { status: 200 });
  try {
    const stream = await provider.getStream({ mediaId: '55555', translatorId: 56, title: 'Крик 7', year: currentYear });
    assert.equal(altCalled, true);
    assert.equal(stream.sourceName, 'Lordfilm CDN');
    assert.equal(stream.streams[0].quality, '1080p');
  } finally {
    globalThis.fetch = origFetch;
  }
});
