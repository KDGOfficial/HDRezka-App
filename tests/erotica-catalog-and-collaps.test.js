const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

function loadTsModule(relPath) {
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

const { RezkaProvider } = loadTsModule('src/core/providers/rezka/provider.ts');
const constants = loadTsModule('src/shared/constants/index.ts');
const rec = loadTsModule('src/shared/recommendations.ts');

function makeRezkaCard({ id, pathSegment, title, genres = '2026, США, триллер', catClass = 'cat series' }) {
  return `
    <div class="b-content__inline_item" data-id="${id}">
      <div class="b-content__inline_item-cover">
        <a href="https://rezka.ac/${pathSegment}/${id}-slug.html">
          <img src="https://rezka.ai/uploads/posts/${id}.jpg" />
          <span class="${catClass}">Фильм</span>
        </a>
      </div>
      <div class="b-content__inline_item-link">
        <a href="https://rezka.ac/${pathSegment}/${id}-slug.html">${title}</a>
        <div>${genres}</div>
      </div>
    </div>`;
}

test('rezka.ac erotica 18+ catalog uses /xfsearch/18+/ with ?filter=popular, excludes /announce/, and classifies /films/ despite cat series class', async () => {
  const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac', 'https://rezka.ai']);
  const origFetch = globalThis.fetch;
  const requestedUrls = [];

  globalThis.fetch = async (url) => {
    const u = String(url);
    requestedUrls.push(u);
    if (u.includes('/best/') || u.includes('/watching/')) {
      return new Response('Not Found', { status: 404 });
    }
    if (u.includes('/xfsearch/18%2B/page/2/')) {
      const html = `
        ${makeRezkaCard({ id: '201', pathSegment: 'films', title: 'Ночной триллер 2', genres: '2026, Франция, триллер', catClass: 'cat series' })}
        ${makeRezkaCard({ id: '202', pathSegment: 'series', title: 'Сериал 18+ стр 2', genres: '2026, США, драма', catClass: 'cat series' })}
        <div class="b-navigation"><a href="https://rezka.ac/xfsearch/18%2B/page/3/">3</a></div>`;
      return new Response(html, { status: 200 });
    }
    if (u.includes('/xfsearch/18%2B/')) {
      const html = `
        ${makeRezkaCard({ id: '101', pathSegment: 'films', title: 'Взрослый фильм 1', genres: '2026, США, триллер', catClass: 'cat series' })}
        ${makeRezkaCard({ id: '102', pathSegment: 'series', title: 'Взрослый сериал 1', genres: '2026, США, драма', catClass: 'cat series' })}
        ${makeRezkaCard({ id: '103', pathSegment: 'announce', title: 'Скоро выйдет', genres: '2027, США, драма', catClass: 'cat series' })}
        <div class="b-navigation"><a href="https://rezka.ac/xfsearch/18%2B/page/2/">2</a></div>`;
      return new Response(html, { status: 200 });
    }
    if (u.includes('/films/erotic/') || u.includes('/show/erotic/')) {
      const html = `
        ${makeRezkaCard({ id: '104', pathSegment: 'films', title: 'Эротика классика', genres: '2024, США, эротика', catClass: 'cat series' })}`;
      return new Response(html, { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  try {
    // 1. Dedicated erotica tab with sort='popular' (must not merge broken /films/erotic/ items)
    const res = await provider.getCatalog({ type: 'erotica', sort: 'popular', page: 1 });
    assert.ok(!requestedUrls.some((u) => u.includes('/best/')), 'Must never hit 404 /best/ path on rezka.ac');
    assert.ok(!requestedUrls.some((u) => u.includes('/films/erotic/')), 'Must not merge unplayable /films/erotic/ items');
    assert.ok(requestedUrls.some((u) => u.includes('/xfsearch/18%2B/?filter=popular')));
    assert.equal(res.items.length, 2, 'Should include only the 2 non-announce xfsearch items');
    assert.ok(!res.items.some((i) => i.url.includes('/announce/')), 'Must exclude /announce/ cards');
    assert.equal(res.items[0].type, 'films', 'Must classify /films/ URL as films even when HTML has cat series');
    assert.equal(res.items[1].type, 'series');
    assert.ok(res.items.every((i) => i.ageRating === '18+'));
    assert.ok(res.items.every((i) => rec.extractItemGenreIds(i).includes('erotica')));
    assert.equal(res.hasMore, true);

    // 2. Films + erotica genre fetches paired pages (1 & 2) and keeps strictly films
    const filmsRes = await provider.getCatalog({ type: 'films', genre: 'erotica', sort: 'popular', page: 1 });
    assert.equal(filmsRes.items.length, 2, 'Should combine films from page 1 and page 2');
    assert.ok(filmsRes.items.every((i) => i.type === 'films'));
    assert.equal(filmsRes.hasMore, true);

    // 3. Erotica tab + sub-genre filter (thriller) keeps only thriller 18+ titles
    const subGenreRes = await provider.getCatalog({ type: 'erotica', genre: 'thriller', sort: 'last', page: 1 });
    assert.equal(subGenreRes.items.length, 2);
    assert.ok(subGenreRes.items.every((i) => rec.extractItemGenreIds(i).includes('thriller')));

    // 4. Shows + erotica strictly filters to shows and must NOT leak films/series or fall through to /show/erotic/
    const showsRes = await provider.getCatalog({ type: 'shows', genre: 'erotica', sort: 'last', page: 1 });
    assert.equal(showsRes.items.length, 0, 'Shows + erotica must not leak films/series or /show/erotic/');
    assert.equal(showsRes.hasMore, false);
    assert.ok(!requestedUrls.some((u) => u.includes('/show/erotic/')), 'Must not fall through to broken /show/erotic/');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('rezka.ac erotica pagination sets hasMore=false on final page (single and paired)', async () => {
  const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/xfsearch/18%2B/page/2/')) {
      // Final page: navigation only links back to page 1 and renders disabled span>.b-navigation__next (no <a>)
      const html = `
        ${makeRezkaCard({ id: '201', pathSegment: 'films', title: 'Фильм финал', genres: '2026, США, драма' })}
        <div class="b-navigation"><a href="https://rezka.ac/xfsearch/18%2B/page/1/">1</a><span>2</span><span><span class="b-navigation__next i-sprt">&nbsp;</span></span></div>`;
      return new Response(html, { status: 200 });
    }
    if (u.includes('/xfsearch/18%2B/')) {
      const html = `
        ${makeRezkaCard({ id: '101', pathSegment: 'films', title: 'Фильм 1', genres: '2026, США, драма' })}
        <div class="b-navigation"><span>1</span><a href="https://rezka.ac/xfsearch/18%2B/page/2/">2</a></div>`;
      return new Response(html, { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  try {
    // Single-page final page (page 2) -> hasMore must be false despite link to page 1
    const singleFinal = await provider.getCatalog({ type: 'erotica', sort: 'last', page: 2 });
    assert.equal(singleFinal.items.length, 1);
    assert.equal(singleFinal.hasMore, false, 'Final page must not report hasMore=true due to previous-page links');

    // Paired pagination (films + erotica, page 1 fetches pages 1 & 2) -> r2 is final, so hasMore must be false
    const pairedFinal = await provider.getCatalog({ type: 'films', genre: 'erotica', sort: 'last', page: 1 });
    assert.equal(pairedFinal.items.length, 2);
    assert.equal(pairedFinal.hasMore, false, 'Paired pagination must not report hasMore=true when r2 is the final page');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('rezka.ac non-erotica genre with sort=popular/watching uses query filter instead of 404 /best/ path', async () => {
  const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
  const origFetch = globalThis.fetch;
  const requestedUrls = [];

  globalThis.fetch = async (url) => {
    const u = String(url);
    requestedUrls.push(u);
    if (u.includes('/best/') || u.includes('/watching/')) {
      return new Response('Not Found', { status: 404 });
    }
    return new Response(
      makeRezkaCard({ id: '301', pathSegment: 'films', title: 'Ужас', genres: '2025, США, ужасы' }),
      { status: 200 }
    );
  };

  try {
    const res = await provider.getCatalog({ type: 'films', genre: 'horror', sort: 'popular', page: 1 });
    assert.equal(res.items.length, 1);
    assert.equal(requestedUrls[0], 'https://rezka.ac/films/horror/?filter=popular');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('erotica on kinogo/hdstudio delegates to rezka.ac when in mirrors, falls back to kinogo xfsearch, and never leaks FALLBACK_ITEMS', async () => {
  const origFetch = globalThis.fetch;

  // Case A: kinogo active + rezka.ac in mirrors pool -> uses rezka.ac 18+ catalog and resolves relative URLs against rezka.ac
  const pWithRezka = new RezkaProvider('https://kinogo.film', ['https://kinogo.film', 'https://rezka.ac']);
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('rezka.ac/xfsearch/18%2B/')) {
      const relativeCard = `
        <div class="b-content__inline_item" data-id="401">
          <div class="b-content__inline_item-cover">
            <a href="/films/401-slug.html">
              <img src="/uploads/posts/401.jpg" />
              <span class="cat series">Фильм</span>
            </a>
          </div>
          <div class="b-content__inline_item-link">
            <a href="/films/401-slug.html">18+ из Rezka</a>
            <div>2025, США, драма</div>
          </div>
        </div>
        ${makeRezkaCard({ id: '403', pathSegment: 'films', title: '18+ старый фильм', genres: '2020, Франция, драма' })}`;
      return new Response(relativeCard, { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };
  try {
    const resA = await pWithRezka.getCatalog({ type: 'erotica', sort: 'last', page: 1 });
    assert.equal(resA.items.length, 2);
    assert.equal(resA.items[0].title, '18+ из Rezka');
    assert.equal(resA.items[0].url, 'https://rezka.ac/films/401-slug.html', 'Relative href must resolve against delegated rezka.ac origin, not kinogo.film');
    assert.equal(resA.items[0].poster, 'https://rezka.ac/uploads/posts/401.jpg', 'Relative poster must resolve against delegated rezka.ac origin, not kinogo.film');

    const resYear = await pWithRezka.getCatalog({ type: 'erotica', sort: 'last', year: 2025, page: 1 });
    assert.equal(resYear.items.length, 1);
    assert.equal(resYear.items[0].id, '401');
  } finally {
    globalThis.fetch = origFetch;
  }

  // Case B: kinogo-only -> falls back from 404 /erotika/ to /xfsearch/эротика/
  const pKinogoOnly = new RezkaProvider('https://kinogo.film', ['https://kinogo.film']);
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/xfsearch/%D1%8D%D1%80%D0%BE%D1%82%D0%B8%D0%BA%D0%B0/')) {
      const kgHtml = `
        <div class="shortStory">
          <div class="hTitle"><h2><a href="https://kinogo.film/999-erotic.html">Эротический фильм (2024)</a></h2></div>
          <div class="sPoster"><img src="https://kinogo.film/uploads/999.jpg"></div>
          <div class="sInfo"><span><b>Жанр:</b><a href="https://kinogo.film/films/">Фильмы</a></span></div>
        </div>`;
      return new Response(kgHtml, { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };
  try {
    const resB = await pKinogoOnly.getCatalog({ type: 'erotica', sort: 'last', page: 1 });
    assert.equal(resB.items.length, 1);
    assert.equal(resB.items[0].ageRating, '18+');
    assert.ok(rec.extractItemGenreIds(resB.items[0]).includes('erotica'), 'Kinogo erotica items must be stamped with erotica genre');
  } finally {
    globalThis.fetch = origFetch;
  }

  // Case B2: blocked classic HDRezka mirror delegates erotica to rezka.ac in mirrors pool
  const pClassicBlocked = new RezkaProvider('https://hdrezka.ag', ['https://hdrezka.ag', 'https://rezka.ac']);
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('hdrezka.ag')) {
      return new Response('<html><title>Just a moment...</title>Cloudflare</html>', { status: 403 });
    }
    if (u.includes('rezka.ac/xfsearch/18%2B/')) {
      return new Response(makeRezkaCard({ id: '402', pathSegment: 'films', title: '18+ делегировано с hdrezka.ag' }), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };
  try {
    const resB2 = await pClassicBlocked.getCatalog({ type: 'erotica', sort: 'last', page: 1 });
    assert.equal(resB2.items.length, 1);
    assert.equal(resB2.items[0].title, '18+ делегировано с hdrezka.ag');
  } finally {
    globalThis.fetch = origFetch;
  }

  // Case C: all erotica sources fail -> returns empty (never leaks FALLBACK_ITEMS or anime search)
  const pDead = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
  globalThis.fetch = async () => new Response('Not Found', { status: 404 });
  try {
    const resC = await pDead.getCatalog({ type: 'erotica', sort: 'last', page: 1 });
    assert.equal(resC.items.length, 0, 'Must never leak unrelated FALLBACK_ITEMS into erotica');
    assert.equal(resC.hasMore, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('rezka.ac getDetails & getStream support rotated Collaps embed host api.datavex.ws with dynamic Referer', async () => {
  const provider = new RezkaProvider('https://rezka.ac', ['https://rezka.ac']);
  const origFetch = globalThis.fetch;
  const referers = {};

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    referers[u] = init?.headers?.Referer || init?.headers?.referer || '';
    if (u.includes('rezka.ac/films/94579-test.html')) {
      return new Response(
        `<html><body>
          <div class="b-post__title"><h1>Тест 18+</h1></div>
          <div class="b-post__description_text">Описание</div>
          <iframe src="//api.datavex.ws/embed/movie/94579"></iframe>
        </body></html>`,
        { status: 200 }
      );
    }
    if (u === 'https://api.datavex.ws/embed/movie/94579') {
      return new Response(
        `<script>makePlayer({source:{hls:"https://cdn.interkh.com/master.m3u8",audio:{"names":["Дубляж","Оригинал"]}}});</script>`,
        { status: 200 }
      );
    }
    if (u === 'https://cdn.interkh.com/master.m3u8') {
      return new Response(
        `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x1080
https://cdn.interkh.com/1080.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720
https://cdn.interkh.com/720.m3u8`,
        { status: 200 }
      );
    }
    return new Response('Not Found', { status: 404 });
  };

  try {
    const details = await provider.getDetails('https://rezka.ac/films/94579-test.html');
    assert.ok(details.translators.some((t) => t.name === 'Дубляж'));
    assert.equal(referers['https://api.datavex.ws/embed/movie/94579'], 'https://rezka.ac/');

    const stream = await provider.getStream({
      mediaId: 'https://rezka.ac/films/94579-test.html',
      translatorId: details.translators[0].id,
    });
    assert.equal(stream.streams.length, 2);
    assert.equal(stream.streams[0].quality, '1080p');
    assert.equal(referers['https://cdn.interkh.com/master.m3u8'], 'https://api.datavex.ws/');
  } finally {
    globalThis.fetch = origFetch;
  }

  // Verify constants, window.ts, and Android StreamProxyServer.java whitelist datavex.ws
  assert.equal(constants.isCrossOriginPopupAd('https://api.datavex.ws/embed/movie/94579', 'https://rezka.ac/'), false);
  const windowSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/window.ts'), 'utf8');
  assert.ok(windowSrc.includes("url.includes('datavex.ws')"), 'window.ts must set Referer/Origin for datavex.ws');
  const androidProxySrc = fs.readFileSync(
    path.resolve(__dirname, '../android/app/src/main/java/com/hdrezka/app/StreamProxyServer.java'),
    'utf8'
  );
  assert.ok(
    androidProxySrc.includes('lower.contains("datavex.ws")') && androidProxySrc.includes('https://api.datavex.ws'),
    'Android StreamProxyServer.java must set Referer/Origin for datavex.ws'
  );
});
