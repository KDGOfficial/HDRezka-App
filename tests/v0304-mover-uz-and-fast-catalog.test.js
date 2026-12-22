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
          getVersion: () => '0.31.1',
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

const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
const { APP_VERSION, OPEN_MIRROR_SEEDS } = loadTs('src/shared/constants/index.ts');

test('v0.31.1 registers mover.uz in OPEN_MIRROR_SEEDS, mirrors.json, and CDN header rules', () => {
  assert.equal(APP_VERSION, '0.31.1');
  assert.ok(OPEN_MIRROR_SEEDS.includes('https://mover.uz'));

  const mirrorsJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'mirrors.json'), 'utf8'));
  assert.ok(mirrorsJson.mirrors.includes('https://mover.uz'));

  const windowSrc = fs.readFileSync(path.join(rootDir, 'src/main/window.ts'), 'utf8');
  assert.match(windowSrc, /url\.includes\('mover\.uz'\)/);

  const proxyJava = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/StreamProxyServer.java'),
    'utf8'
  );
  assert.match(proxyJava, /lower\.contains\("mover\.uz"\)/);
});

test('v0.31.1 decodeMoverPlayerjsFile decodes #2 Playerjs config into sorted MP4 streams without ads', () => {
  const provider = new RezkaProvider('https://mover.uz', ['https://mover.uz']);
  const sample =
    '#2eyJpZCI6InBsYXllciIsImF1dG9wbGF5IjpmYWxzZSwiZHVyYXRpb24iOjYxMjcsImVtYmVkIjoiaHR0cHM6Ly9tb3Zlci51ei92aWRlby9lbWJlZC9XeXVMT3BSNSIsImZpbGUiOiJbMzYwcF1odHR//bTVDfSphJUZTQUAtN19mZVheSDJacU1MwczovL3YubW92ZXIudXovV3l1TE9wUjVfbS5tcDQsWzcyMHBdaHR0cHM6Ly9//R1ItdFQjUG12dVlofXFiLkM5KTUmQD132Lm1vdmVyLnV6L1d5dUxPcFI1X2gubXA0IiwicG9pbnRzIjpbXSwicG9zdGVyIjoiaHR0cHM6Ly9pLm1vdmVyLnV6L//cGZfZFlNIUV3e0hLN31Xai11Jil5TjNe1d5dUxPcFI1X2gyLmpwZz8xNzk3ODQ3MjA3IiwidGl0bGUiOiJcdTA0MjNcdTA0MzFcdTA0MzhcdTA0NDJcdTA0NGMgXHUwNDFhXHUwNDMwXHUwNDQxXHUwNDQyXHUwNDQwXHUwNDNlIHwgXHUwNDI0XHUwNDM4XHUwNDNiXHUw//R1Q4bUt4NFVjWnA5K01TN0hnXVs1al9RNDRjXHUwNDNjIDIwMjYiLCJ1cmwiOiJodHRwczovL21vdmVyLnV6L3dhdGNoL1d5dUxPcFI1IiwidmFycyI6eyJ2aWRlb19jb2RlIjoiV3l1TE9wUjUifSwidGh1bWJuYWlscyI6Imh0dHBzOi8vaS5tb3Zlci51ei9XeXVMT3BSNV90a//a0BOX0IyWndLNiYpRWRTc35SLHpdSi1oC53ZWJ2dHQiLCJoaWRlX25leHRfcGxheWxpc3RfdmlkZW9fYnV0dG9uIjp0cnVlLCJoaWRlX3ByZXZpb3VzX3BsYXlsaXN0X3ZpZGVvX2J1dHRvbiI6dHJ1ZSwicHJlcm9sbCI6IlBsYXllcmpzWWFuZGV4Q29uZmlnW3lhbmRleF0ifQ==';

  const streams = provider.decodeMoverPlayerjsFile(sample);
  assert.equal(streams.length, 2);
  assert.equal(streams[0].quality, '720p');
  assert.equal(streams[0].mp4, 'https://v.mover.uz/WyuLOpR5_h.mp4');
  assert.equal(streams[1].quality, '360p');
  assert.equal(streams[1].mp4, 'https://v.mover.uz/WyuLOpR5_m.mp4');
  assert.deepEqual(provider.decodeMoverPlayerjsFile('invalid'), []);
});

test('v0.31.1 mover.uz mirror check, catalog, short-clip filtering, search, details, and stream playback', async () => {
  const provider = new RezkaProvider('https://mover.uz', ['https://mover.uz']);
  provider.fetchLordfilmEnrichment = async () => null;
  provider.fetchKinogoEnrichment = async () => null;
  provider.fetchRezkaOpenEnrichment = async () => null;

  const cinemaHtml = `
    <html><body><div class="video-list">
      <div class="video-item video-md">
        <div class="image"><a href="https://mover.uz/watch/WyuLOpR5"><img src="https://i.mover.uz/WyuLOpR5_m2.jpg" alt="Убить Кастро | Фильм 2026"><span class="duration">1:42:07</span></a></div>
        <div class="item-info"><h5 class="title"><a href="https://mover.uz/watch/WyuLOpR5" title="Убить Кастро | Фильм 2026">Убить Кастро | Фильм 2026</a></h5></div>
      </div>
      <div class="video-item video-md">
        <div class="image"><a href="https://mover.uz/watch/short123"><img src="https://i.mover.uz/short123_m1.jpg" alt="Трейлер 2026"><span class="duration">02:15</span></a></div>
        <div class="item-info"><h5 class="title"><a href="https://mover.uz/watch/short123" title="Трейлер 2026">Трейлер 2026</a></h5></div>
      </div>
    </div><a href="https://mover.uz/video/cinema/interesting?page=2">2</a></body></html>
  `;
  const watchHtml = `
    <html><head>
      <meta property="og:title" content="Убить Кастро | Фильм 2026"/>
      <meta property="og:image" content="https://i.mover.uz/WyuLOpR5_h2.jpg"/>
    </head><body>
      <div class="description">Название: Убить Кастро Оригинальное название: Killing Castro Год выпуска: 2026 Жанр: Триллер, детектив Выпущено: США Режиссер: Эйф Ривера В ролях: Аль Пачино, Диего Бонета О фильме: Исторический триллер.</div>
    </body></html>
  `;
  const embedHtml = `
    <script>var player = new Playerjs('#2eyJpZCI6InBsYXllciIsImF1dG9wbGF5IjpmYWxzZSwiZHVyYXRpb24iOjYxMjcsImVtYmVkIjoiaHR0cHM6Ly9tb3Zlci51ei92aWRlby9lbWJlZC9XeXVMT3BSNSIsImZpbGUiOiJbMzYwcF1odHR//bTVDfSphJUZTQUAtN19mZVheSDJacU1MwczovL3YubW92ZXIudXovV3l1TE9wUjVfbS5tcDQsWzcyMHBdaHR0cHM6Ly9//R1ItdFQjUG12dVlofXFiLkM5KTUmQD132Lm1vdmVyLnV6L1d5dUxPcFI1X2gubXA0IiwicG9pbnRzIjpbXSwicG9zdGVyIjoiaHR0cHM6Ly9pLm1vdmVyLnV6L//cGZfZFlNIUV3e0hLN31Xai11Jil5TjNe1d5dUxPcFI1X2gyLmpwZz8xNzk3ODQ3MjA3IiwidGl0bGUiOiJcdTA0MjNcdTA0MzFcdTA0MzhcdTA0NDJcdTA0NGMgXHUwNDFhXHUwNDMwXHUwNDQxXHUwNDQyXHUwNDQwXHUwNDNlIHwgXHUwNDI0XHUwNDM4XHUwNDNiXHUw//R1Q4bUt4NFVjWnA5K01TN0hnXVs1al9RNDRjXHUwNDNjIDIwMjYiLCJ1cmwiOiJodHRwczovL21vdmVyLnV6L3dhdGNoL1d5dUxPcFI1IiwidmFycyI6eyJ2aWRlb19jb2RlIjoiV3l1TE9wUjUifSwidGh1bWJuYWlscyI6Imh0dHBzOi8vaS5tb3Zlci51ei9XeXVMT3BSNV90a//a0BOX0IyWndLNiYpRWRTc35SLHpdSi1oC53ZWJ2dHQiLCJoaWRlX25leHRfcGxheWxpc3RfdmlkZW9fYnV0dG9uIjp0cnVlLCJoaWRlX3ByZXZpb3VzX3BsYXlsaXN0X3ZpZGVvX2J1dHRvbiI6dHJ1ZSwicHJlcm9sbCI6IlBsYXllcmpzWWFuZGV4Q29uZmlnW3lhbmRleF0ifQ==');</script>
  `;

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const s = String(url);
    if (s === 'https://mover.uz/video/cinema') return new Response(cinemaHtml + ' '.repeat(4100), { status: 200 });
    if (s.startsWith('https://mover.uz/search?val=')) return new Response(cinemaHtml, { status: 200 });
    if (s === 'https://mover.uz/watch/WyuLOpR5') return new Response(watchHtml, { status: 200 });
    if (s === 'https://mover.uz/video/embed/WyuLOpR5') return new Response(embedHtml, { status: 200 });
    return new Response('', { status: 404 });
  };

  try {
    const statuses = await provider.checkMirrors(['https://mover.uz']);
    assert.equal(statuses[0].isAvailable, true);
    assert.equal(statuses[0].needsVerification, false);

    const cat = await provider.getCatalog({ type: 'films', sort: 'last', page: 1 });
    assert.equal(cat.items.length, 1, 'Short <10min clips must be filtered from films catalog');
    assert.equal(cat.items[0].id, 'mover-WyuLOpR5');
    assert.equal(cat.items[0].title, 'Убить Кастро');
    assert.equal(cat.hasMore, true);

    const fast = await provider.searchFast('Убить Кастро');
    assert.ok(fast.some((x) => x.id === 'mover-WyuLOpR5'));

    const details = await provider.getDetails('https://mover.uz/watch/WyuLOpR5');
    assert.equal(details.title, 'Убить Кастро');
    assert.equal(details.origTitle, 'Killing Castro');
    assert.equal(details.year, 2026);
    assert.deepEqual(details.genres, ['Триллер', 'детектив']);
    assert.equal(details.country, 'США');
    assert.equal(details.isUnreleased, false);

    const stream = await provider.getStream({ mediaId: 'mover-WyuLOpR5', translatorId: 1 });
    assert.equal(stream.sourceName, 'Mover.uz');
    assert.equal(stream.streams[0].mp4, 'https://v.mover.uz/WyuLOpR5_h.mp4');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v0.31.1 fast catalog skips retired kinobase.org, deduplicates/caches requests, and CatalogPage prefetches next page', async () => {
  const provider = new RezkaProvider('http://hdstudio.org', ['http://hdstudio.org', 'https://kinogo.biz']);
  const hitUrls = [];
  let kinogoHits = 0;

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const s = String(url);
    hitUrls.push(s);
    if (s.includes('kinobase.org')) {
      throw new Error('Should not query retired kinobase.org when absent from working mirrors');
    }
    if (s.includes('kinogo.') && (s.includes('/komedia/') || s.includes('/comedy/'))) {
      kinogoHits += 1;
      await new Promise((r) => setTimeout(r, 20));
      return new Response(
        `<div class="shortStory"><div class="sPoster"><img src="/p.jpg" alt="Быстрая комедия (2025)"></div><div class="hTitle"><a href="https://kinogo.biz/123-fast-comedy.html">Быстрая комедия (2025)</a></div></div>`,
        { status: 200 }
      );
    }
    return new Response('', { status: 404 });
  };

  try {
    // Concurrent identical requests -> single network fetch (in-flight deduplication)
    const [r1, r2] = await Promise.all([
      provider.getCatalog({ type: 'films', genre: 'comedy', sort: 'last', page: 1 }),
      provider.getCatalog({ type: 'films', genre: 'comedy', sort: 'last', page: 1 }),
    ]);
    assert.equal(r1.items.length, 1);
    assert.equal(r2.items.length, 1);
    assert.equal(kinogoHits, 1, 'In-flight deduplication must collapse concurrent identical catalog requests');
    assert.equal(hitUrls.some((u) => u.includes('kinobase.org')), false);

    // Subsequent call hits 3-minute catalogCache with 0 additional network fetches
    const r3 = await provider.getCatalog({ type: 'films', genre: 'comedy', sort: 'last', page: 1 });
    assert.equal(r3.items[0].title, 'Быстрая комедия');
    assert.equal(kinogoHits, 1, 'Catalog cache must serve subsequent identical request without network');

    // Switching active mirror invalidates catalogCache
    provider.setActiveMirror('https://kinogo.biz');
    await provider.getCatalog({ type: 'films', genre: 'comedy', sort: 'last', page: 1 });
    assert.equal(kinogoHits, 2, 'setActiveMirror must invalidate catalogCache');
  } finally {
    globalThis.fetch = origFetch;
  }

  const catalogPageSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/CatalogPage.tsx'), 'utf8');
  assert.match(catalogPageSrc, /nextPagePrefetchTimerRef/);
  assert.match(catalogPageSrc, /page: page \+ 1/);
});
