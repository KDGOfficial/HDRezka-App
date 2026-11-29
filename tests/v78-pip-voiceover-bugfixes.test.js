const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

function loadTs(relPath, electronMock) {
  const res = esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, '..', relPath)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', 'sql.js', 'cheerio'],
  });
  const mod = { exports: {} };
  const fakeReq = (id) => (id === 'electron' && electronMock ? electronMock : require(id));
  new Function('exports', 'require', 'module', res.outputFiles[0].text)(mod.exports, fakeReq, mod);
  return mod.exports;
}

test('detectTranslatorLanguage & selectPreferredTranslatorId match UI language with Russian fallback', () => {
  const { detectTranslatorLanguage, selectPreferredTranslatorId } = loadTs('src/shared/utils/index.ts');

  const mixedTranslators = [
    { id: 1, name: 'Дубляж', premium: false },
    { id: 238, name: 'LostFilm', premium: false },
    { id: 18, name: 'Украинский дубляж', premium: false },
    { id: 99, name: 'Цікава Ідея', premium: false },
    { id: 4, name: 'Оригинал (+субтитры)', premium: false },
    { id: 77, name: 'English (Original)', premium: false },
    { id: 88, name: 'Polish (PL)', premium: false },
  ];

  // Language classification
  assert.equal(detectTranslatorLanguage(mixedTranslators[0]), 'ru');
  assert.equal(detectTranslatorLanguage(mixedTranslators[1]), 'ru');
  assert.equal(detectTranslatorLanguage(mixedTranslators[2]), 'uk');
  assert.equal(detectTranslatorLanguage(mixedTranslators[3]), 'uk');
  assert.equal(detectTranslatorLanguage(mixedTranslators[4], { type: 'films', country: 'США' }), 'en');
  assert.equal(detectTranslatorLanguage(mixedTranslators[5]), 'en');
  assert.equal(detectTranslatorLanguage(mixedTranslators[6]), 'other');

  // Russian UI: preserves active Russian dub, or switches away from Ukrainian/English default
  assert.equal(
    selectPreferredTranslatorId(mixedTranslators, 'ru', { currentTranslatorId: 238 }),
    238
  );
  assert.equal(
    selectPreferredTranslatorId(mixedTranslators, 'ru', { currentTranslatorId: 18 }),
    1
  );

  // Ukrainian UI: picks Ukrainian dub even if mirror defaulted to Russian
  assert.equal(
    selectPreferredTranslatorId(mixedTranslators, 'uk', { currentTranslatorId: 238 }),
    18
  );
  // Ukrainian UI with flag-only metadata (name is generic "Дубляж")
  const flagTranslators = [
    { id: 56, name: 'HDRezka Studio', premium: false },
    { id: 201, name: 'Дубляж', premium: false, lang: 'uk' },
  ];
  assert.equal(selectPreferredTranslatorId(flagTranslators, 'uk', { currentTranslatorId: 56 }), 201);
  assert.equal(selectPreferredTranslatorId(flagTranslators, 'ru', { currentTranslatorId: 201 }), 56);

  // Ukrainian UI: prefers real Ukrainian dub over Ukrainian subtitles-only track
  const ukSubsVsDub = [
    { id: 10, name: 'Украинские субтитры', premium: false },
    { id: 11, name: 'Професійний дубляж', premium: false },
  ];
  assert.equal(selectPreferredTranslatorId(ukSubsVsDub, 'uk'), 11);

  // English UI: prefers explicit English over implicit Original
  assert.equal(
    selectPreferredTranslatorId(mixedTranslators, 'en', { currentTranslatorId: 1, type: 'films', country: 'США' }),
    77
  );
  // English UI without explicit English picks Original for Western film
  const noExplicitEn = mixedTranslators.filter((t) => t.id !== 77);
  assert.equal(
    selectPreferredTranslatorId(noExplicitEn, 'en', { currentTranslatorId: 1, type: 'films', country: 'США' }),
    4
  );

  // English UI on Japanese anime: "Оригинал" is Japanese, NOT English -> falls back to Russian!
  const animeList = [
    { id: 100, name: 'AniLibria', premium: false },
    { id: 4, name: 'Оригинал (+субтитры)', premium: false },
  ];
  assert.equal(
    detectTranslatorLanguage(animeList[1], { type: 'animation', country: 'Япония' }),
    'other'
  );
  assert.equal(
    selectPreferredTranslatorId(animeList, 'en', { currentTranslatorId: 4, type: 'animation', country: 'Япония' }),
    100
  );

  // Fallback to Russian when UI language voiceover is unavailable
  const ruOnly = [
    { id: 56, name: 'HDRezka Studio', premium: false },
    { id: 238, name: 'LostFilm', premium: false },
  ];
  assert.equal(selectPreferredTranslatorId(ruOnly, 'uk', { currentTranslatorId: 238 }), 238);
  assert.equal(selectPreferredTranslatorId(ruOnly, 'en', { currentTranslatorId: 56 }), 56);

  // Collaps sequential ID #18 ("Jaskier") must NOT be misclassified as Ukrainian
  assert.equal(detectTranslatorLanguage({ id: 18, name: 'Jaskier' }), 'ru');

  // CamRip penalty within same language
  const camVsClean = [
    { id: 1, name: 'Дубляж (CAMRip)', camrip: true },
    { id: 2, name: 'HDRezka Studio', camrip: false },
  ];
  assert.equal(selectPreferredTranslatorId(camVsClean, 'ru', { currentTranslatorId: 1 }), 2);

  // Empty list and single non-RU fallback (e.g. UAKino)
  assert.equal(selectPreferredTranslatorId([], 'uk', { currentTranslatorId: 7 }), 7);
  assert.equal(selectPreferredTranslatorId([], 'ru'), 0);
  assert.equal(selectPreferredTranslatorId([{ id: 1, name: 'Українська озвучка' }], 'ru'), 1);

  // Regression: "English (UK)" / "Original (UK)" is British English, NOT Ukrainian
  assert.equal(detectTranslatorLanguage({ id: 50, name: 'English (UK)' }), 'en');
  assert.equal(detectTranslatorLanguage({ id: 51, name: 'Original (UK)' }, { type: 'films', country: 'Великобритания' }), 'en');

  // Regression: "by" / "it" in Russian studio names must NOT be misclassified as Belarusian / Italian
  assert.equal(detectTranslatorLanguage({ id: 60, name: 'Dub by Red Head Sound' }), 'ru');
  assert.equal(detectTranslatorLanguage({ id: 61, name: 'Voice by AlexFilm' }), 'ru');
  assert.equal(detectTranslatorLanguage({ id: 62, name: 'Make It Sound' }), 'ru');
  assert.equal(detectTranslatorLanguage({ id: 63, name: 'Dub (DE)' }), 'other');

  // Regression: Ukrainian-origin movie with "Оригинал" is Ukrainian ('uk') for Ukrainian UI
  const uaMovie = [
    { id: 1, name: 'Русский дубляж' },
    { id: 4, name: 'Оригинал (+субтитры)' },
  ];
  assert.equal(detectTranslatorLanguage(uaMovie[1], { type: 'films', country: 'Украина' }), 'uk');
  assert.equal(selectPreferredTranslatorId(uaMovie, 'uk', { currentTranslatorId: 1, type: 'films', country: 'Украина' }), 4);

  // Regression: Subtitles-only track in UI language must NOT beat a real Russian voiceover
  const ukSubsOnlyVsRuDub = [
    { id: 56, name: 'HDRezka Studio' },
    { id: 99, name: 'Украинские субтитры' },
  ];
  assert.equal(selectPreferredTranslatorId(ukSubsOnlyVsRuDub, 'uk', { currentTranslatorId: 56 }), 56);
  const enSubsOnlyVsRuDub = [
    { id: 1, name: 'Дубляж' },
    { id: 98, name: 'English subtitles' },
  ];
  assert.equal(selectPreferredTranslatorId(enSubsOnlyVsRuDub, 'en', { currentTranslatorId: 1 }), 1);
  // If ONLY subtitles tracks exist (no real dub at all), pick UI-language subtitles
  assert.equal(
    selectPreferredTranslatorId([{ id: 6, name: 'Субтитры' }, { id: 99, name: 'Украинские субтитры' }], 'uk'),
    99
  );
});

test('RezkaProvider.getDetails extracts translator flag language metadata from HTML img tags', async () => {
  const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const html = `<html><body>
    <input id="post_id" value="55555">
    <div class="b-post__title"><h1>Flag Test</h1></div>
    <ul id="translators-list">
      <li class="b-translator__item active" data-translator_id="56" title="Дубляж">Дубляж</li>
      <li class="b-translator__item" data-translator_id="305" title="Дубляж">Дубляж <img src="/templates/hdrezka/images/flags/ua.png" alt="Украинский" title="Украинский" /></li>
      <li class="b-translator__item" data-translator_id="306" title="Original">Original <img src="/flags/en.png" alt="English" /></li>
      <li class="b-translator__item" data-translator_id="307" title="Дубляж">Дубляж <img src="/flags/uk.png" alt="English" /></li>
      <li class="b-translator__item" data-translator_id="308" title="Дубляж">Дубляж <img src="/flags/uk.png" /></li>
      <li class="b-translator__item" data-translator_id="309" title="Дубляж">Дубляж <img src="/flags/pl.png" alt="Польский" /></li>
    </ul>
    <script>sof.tv.initCDNMoviesEvents(55555, 56, 0, 0, 0, 'hdrezka.ag', false, {});</script>
  </body></html>`;

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(html, { status: 200 });
  try {
    const details = await new RezkaProvider().getDetails('/films/action/55555-flag-test.html');
    assert.equal(details.translators.length, 6);
    assert.equal(details.translators[0].lang, undefined);
    assert.equal(details.translators[1].lang, 'uk');
    assert.equal(details.translators[1].name, 'Дубляж');
    assert.equal(details.translators[2].lang, 'en');
    assert.equal(details.translators[3].lang, 'en');
    assert.equal(details.translators[4].lang, 'en');
    assert.equal(details.translators[5].lang, 'other');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('attachPipNativeHooks handles native Windows HTCAPTION hover, leave, click vs drag cleanly', async () => {
  let cursorPt = { x: 200, y: 200 };
  const electronMock = {
    BrowserWindow: class {},
    shell: {},
    session: {},
    screen: {
      getCursorScreenPoint: () => cursorPt,
      getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
      getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    },
  };
  const { attachPipNativeHooks } = loadTs('src/main/window.ts', electronMock);
  assert.equal(typeof attachPipNativeHooks, 'function');

  const hooks = new Map();
  const listeners = new Map();
  const sent = [];
  let pinned = false;
  let bounds = { x: 100, y: 100, width: 480, height: 270 };

  const mockWin = {
    isDestroyed: () => false,
    isAlwaysOnTop: () => pinned,
    getBounds: () => ({ ...bounds }),
    webContents: { send: (ch, payload) => sent.push({ ch, payload }) },
    hookWindowMessage: (msg, fn) => hooks.set(msg, fn),
    on: (evt, fn) => listeners.set(evt, fn),
    once: (evt, fn) => listeners.set(evt, fn),
    removeListener: (evt) => listeners.delete(evt),
  };

  const cleanup = attachPipNativeHooks(mockWin);
  const wCaption = Buffer.alloc(4);
  wCaption.writeUInt32LE(2, 0); // HTCAPTION
  const wClient = Buffer.alloc(4);
  wClient.writeUInt32LE(1, 0); // HTCLIENT
  const lPos = (x, y) => {
    const b = Buffer.alloc(4);
    b.writeInt16LE(x, 0);
    b.writeInt16LE(y, 2);
    return b;
  };

  // Ignored when not pinned
  hooks.get(0x00a0)(wCaption, lPos(200, 200));
  assert.equal(sent.length, 0);

  // Hover over HTCAPTION while pinned emits 'hover', ignores HTCLIENT and duplicate coords
  pinned = true;
  hooks.get(0x00a0)(wClient, lPos(210, 210));
  assert.equal(sent.length, 0);
  hooks.get(0x00a0)(wCaption, lPos(220, 220));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload, 'hover');
  hooks.get(0x00a0)(wCaption, lPos(220, 220));
  assert.equal(sent.length, 1);

  // Single click inside video area (y > 44) without dragging emits 'click'
  cursorPt = { x: 250, y: 200 };
  hooks.get(0x00a1)(wCaption, lPos(250, 200));
  hooks.get(0x0232)(Buffer.alloc(4), Buffer.alloc(4));
  assert.equal(sent[sent.length - 1].payload, 'click');

  // Click in top bar (including y=50px inside pinned .player-top-bar) does NOT emit 'click'
  const countBeforeTopBarClick = sent.length;
  cursorPt = { x: 250, y: 120 };
  hooks.get(0x00a1)(wCaption, lPos(250, 120));
  hooks.get(0x0232)(Buffer.alloc(4), Buffer.alloc(4));
  cursorPt = { x: 250, y: 150 };
  hooks.get(0x00a1)(wCaption, lPos(250, 150));
  hooks.get(0x0232)(Buffer.alloc(4), Buffer.alloc(4));
  assert.equal(sent.length, countBeforeTopBarClick);

  // Real drag (window moved) does NOT emit 'click' and does NOT emit spurious 'leave' mid-drag
  const countBeforeDrag = sent.length;
  cursorPt = { x: 250, y: 200 };
  hooks.get(0x00a1)(wCaption, lPos(250, 200));
  // Cursor temporarily jumps outside window bounds mid-drag
  cursorPt = { x: 5, y: 5 };
  await new Promise((r) => setTimeout(r, 240));
  assert.equal(sent.length, countBeforeDrag, 'Must not emit leave mid-drag while mouse is held');
  bounds.x = 320;
  bounds.y = 260;
  cursorPt = { x: 470, y: 360 };
  listeners.get('move')?.();
  hooks.get(0x0232)(Buffer.alloc(4), Buffer.alloc(4));
  assert.equal(sent.length, countBeforeDrag);

  // Cursor leaving bounds after drag ends emits 'leave'
  cursorPt = { x: 5, y: 5 };
  await new Promise((r) => setTimeout(r, 240));
  assert.equal(sent[sent.length - 1].payload, 'leave');

  cleanup();
});

test('PiP native drag-region, UI-language voiceover wiring, and bugfix guards are in place', () => {
  const playerSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const ipcSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/ipc/index.ts'), 'utf8');
  const detailsSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const historySrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/HistoryPage.tsx'), 'utf8');
  const playerStoreSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/stores/usePlayerStore.ts'), 'utf8');
  const mediaStoreSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/stores/useMediaStore.ts'), 'utf8');
  const searchSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/SearchPage.tsx'), 'utf8');
  const catalogSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/CatalogPage.tsx'), 'utf8');
  const homeSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/HomePage.tsx'), 'utf8');
  const headerSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/Header.tsx'), 'utf8');
  const browserSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/BrowserPage.tsx'), 'utf8');

  // 1. Native PiP dragging & no-drag interactive overlays + fullscreenchange + play().catch + finite duration + resize abort guards
  assert.match(playerSrc, /useNativePipDrag\s*=\s*isPinned && !isFullscreen && !currentEmbedUrl && !error/);
  assert.match(playerSrc, /onPipActivity/);
  assert.match(playerSrc, /player-bottom-dock no-drag/);
  assert.match(playerSrc, /player-center-play no-drag/);
  assert.match(playerSrc, /player-popup no-drag/);
  assert.match(playerSrc, /document\.addEventListener\('fullscreenchange'/);
  assert.match(playerSrc, /videoRef\.current\.play\(\)\.catch/);
  assert.match(playerSrc, /Number\.isFinite\(d\)/);
  assert.match(playerSrc, /resizeCleanupRef/);
  assert.match(playerSrc, /abortEarly/);
  assert.match(playerSrc, /moveEvt\.buttons === 0/);
  assert.match(browserSrc, /resizeCleanupRef/);
  assert.match(browserSrc, /abortEarly/);
  assert.match(browserSrc, /moveEvt\.buttons === 0/);
  assert.match(ipcSrc, /setMaximizable\(!newState\)/);
  assert.match(ipcSrc, /if \(win\.isAlwaysOnTop\(\) && typeof win\.setMaximizable === 'function'\)/);

  // 2. UI-language voiceover selection wired across DetailsPage, HistoryPage, usePlayerStore using settings.language
  assert.match(detailsSrc, /selectPreferredTranslatorId/);
  assert.match(detailsSrc, /settings\.language/);
  assert.match(detailsSrc, /details: seasons\.length > 0 \? \{ \.\.\.details, seasons \} : details/);
  assert.match(historySrc, /selectPreferredTranslatorId/);
  assert.match(historySrc, /settings\.language/);
  assert.match(historySrc, /resumeSeqRef/);
  assert.match(playerStoreSrc, /selectPreferredTranslatorId/);
  assert.match(playerStoreSrc, /settings\.language/);
  assert.match(playerStoreSrc, /translatorId: activeTranslatorId/);
  assert.match(playerStoreSrc, /getDetails\(mediaDetails\.url \|\| mediaDetails\.id\)/);

  // 3. Stale async guards, duplicate-search elimination, and open mirror default for built-in browser
  assert.match(detailsSrc, /detailsReqSeqRef/);
  assert.match(detailsSrc, /episodesReqSeqRef/);
  assert.match(searchSrc, /searchSeqRef/);
  assert.match(searchSrc, /const triggerQuery =/);
  assert.match(catalogSrc, /catalogReqSeqRef/);
  assert.match(homeSrc, /homeReqSeqRef/);
  assert.match(headerSrc, /suggestionSeqRef/);
  assert.match(headerSrc, /openDetails\(item\.url \|\| item\.id, item\)/);
  assert.match(mediaStoreSrc, /browserUrl:\s*`\$\{OPEN_MIRROR_SEEDS\[0\]\}\/`/);
  assert.match(browserSrc, /const DEFAULT_BROWSER_HOME = `\$\{OPEN_MIRROR_SEEDS\[0\]\}\/`/);
});
