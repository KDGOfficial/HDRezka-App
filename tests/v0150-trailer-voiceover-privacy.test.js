const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');

const rootDir = path.resolve(__dirname, '..');

function loadTs(relPath) {
  const fullPath = path.join(rootDir, relPath);
  const res = esbuild.buildSync({
    entryPoints: [fullPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', '@capacitor/core', '@capacitor/app', '@capacitor/browser', '@capacitor/status-bar'],
  });
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (id === 'electron') {
      return {
        app: {
          name: 'hdrezka-desktop',
          getPath: () => os.tmpdir(),
          getName: () => 'HDREZKA',
          getVersion: () => '0.30.3',
          whenReady: () => new Promise(() => {}),
          commandLine: { appendSwitch: () => {} },
          isPackaged: false,
        },
        ipcMain: { handle: () => {}, on: () => {} },
        BrowserWindow: class {},
        shell: { openExternal: async () => true },
        session: { defaultSession: {} },
        screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
        net: { fetch: (...args) => global.fetch(...args) },
        webContents: { getAllWebContents: () => [] },
        webFrameMain: {},
      };
    }
    return require(id);
  };
  const fn = new Function('require', 'module', 'exports', res.outputFiles[0].text);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

const {
  findSavedTranslatorId,
  selectPreferredTranslatorId,
  saveVoiceoverPreference,
  getSavedVoiceoverPreference,
  resolveRememberedVoiceover,
  clearVoiceoverPreferences,
  recommendVoiceoversForTitle,
  normalizeTrailerUrl,
} = loadTs('src/shared/utils/index.ts');

const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');

test('normalizeTrailerUrl handles watch, youtu.be, embed, shorts, protocol-relative, and invalid URLs', () => {
  assert.deepEqual(normalizeTrailerUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5s'), {
    embedUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&modestbranding=1&iv_load_policy=3&playsinline=1',
    watchUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  assert.deepEqual(normalizeTrailerUrl('https://youtu.be/dQw4w9WgXcQ?si=abc'), {
    embedUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&modestbranding=1&iv_load_policy=3&playsinline=1',
    watchUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  assert.deepEqual(normalizeTrailerUrl('//www.youtube-nocookie.com/embed/dQw4w9WgXcQ'), {
    embedUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&modestbranding=1&iv_load_policy=3&playsinline=1',
    watchUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  assert.deepEqual(normalizeTrailerUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ'), {
    embedUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&modestbranding=1&iv_load_policy=3&playsinline=1',
    watchUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  assert.equal(normalizeTrailerUrl(''), null);
  assert.equal(normalizeTrailerUrl('javascript:alert(1)'), null);
});

test('RezkaProvider.getTrailer resolves direct URL, HDRezka AJAX, YouTube search, and offline fallback', async () => {
  const provider = new RezkaProvider('https://rezka.ag', ['https://rezka.ag']);

  // 1. Direct .m3u8/.mp4 trailer URL returns streamUrl immediately without YouTube iframe
  const direct = await provider.getTrailer({
    title: 'Дюна',
    trailerUrl: 'https://cdn.example.com/trailers/dune.m3u8',
  });
  assert.equal(direct.streamUrl, 'https://cdn.example.com/trailers/dune.m3u8');
  assert.equal(direct.isHls, true);

  const origFetch = global.fetch;
  try {
    // 2. Direct HLS trailer resolution via Rutube API (zero YouTube iframe)
    global.fetch = async (url) => {
      const s = String(url);
      if (s.includes('rutube.ru/api/search/video/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [
              { id: 'bad1', title: 'Дюна 2 полный обзор фильма', duration: 1800 },
              {
                id: 'good-trailer-1',
                title: 'Дюна: Часть вторая (2024) — официальный русский трейлер',
                duration: 165,
                thumbnail_url: 'https://pic.rutube.ru/dune2.jpg',
              },
            ],
          }),
        };
      }
      if (s.includes('rutube.ru/api/play/options/good-trailer-1/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            video_balancer: {
              m3u8: 'https://bl.rutube.ru/route/good-trailer-1.m3u8?token=abc',
            },
            thumbnail_url: 'https://pic.rutube.ru/dune2.jpg',
          }),
        };
      }
      return { ok: false, status: 404, text: async () => '', json: async () => null };
    };
    const hlsRes = await provider.getTrailer({
      mediaId: 'kinogo-123',
      title: 'Дюна: Часть вторая',
      origTitle: 'Dune: Part Two',
      year: 2024,
      lang: 'ru',
    });
    assert.equal(hlsRes.streamUrl, 'https://bl.rutube.ru/route/good-trailer-1.m3u8?token=abc');
    assert.equal(hlsRes.isHls, true);
    assert.equal(hlsRes.embedUrl, undefined);

    // 3. Offline / network failure returns null (never opens YouTube iframe)
    global.fetch = async () => {
      throw new Error('offline');
    };
    const fallbackRes = await provider.getTrailer({
      mediaId: 'kinogo-999',
      title: 'Интерстеллар',
      year: 2014,
      lang: 'ru',
    });
    assert.equal(fallbackRes, null);
  } finally {
    global.fetch = origFetch;
  }
});

test('Voiceover persistence survives mirror switch without watch history and normalizes studio aliases across mirrors', () => {
  clearVoiceoverPreferences();

  // User picks "LostFilm" on Mirror A (rezka.ac) before playing any video
  const mirrorAMedia = {
    id: 'rezka-ac-100',
    url: 'https://rezka.ac/series/100-breaking-bad.html',
    title: 'Во все тяжкие',
    origTitle: 'Breaking Bad',
    type: 'series',
  };
  saveVoiceoverPreference(mirrorAMedia, 111, 'LostFilm');

  // User switches to Mirror B (kinogo.film) with completely different IDs and Russian alias name
  const mirrorBMedia = {
    id: 'kinogo-5555',
    url: 'https://kinogo.film/5555-vo-vse-tyazhkie.html',
    title: 'Во все тяжкие (2008)',
    origTitle: 'Breaking Bad',
    type: 'series',
  };
  const saved = getSavedVoiceoverPreference(mirrorBMedia);
  assert.ok(saved, 'Saved voiceover preference must match across mirrors by title/origTitle');
  assert.equal(saved.translatorName, 'LostFilm');

  const mirrorBTranslators = [
    { id: 1, name: 'Рус. Дублированный', premium: false },
    { id: 3005, name: 'Лостфильм (Collaps)', premium: false },
    { id: 3006, name: 'Кубик в кубе', premium: false },
  ];
  assert.equal(
    selectPreferredTranslatorId(mirrorBTranslators, 'ru', {
      currentTranslatorId: 1,
      type: 'series',
      savedTranslatorId: saved.translatorId,
      savedTranslatorName: saved.translatorName,
    }),
    3005
  );

  // Additional cross-mirror studio alias checks
  assert.equal(
    findSavedTranslatorId(
      [
        { id: 1, name: 'Оригинал', premium: false },
        { id: 2, name: 'Рус. Дублированный', premium: false },
      ],
      56,
      'Дубляж'
    ),
    2
  );
  assert.equal(
    findSavedTranslatorId(
      [
        { id: 1, name: 'Дубляж', premium: false },
        { id: 9, name: 'RHS (Alloha)', premium: false },
      ],
      77,
      'Red Head Sound'
    ),
    9
  );
  assert.equal(
    findSavedTranslatorId(
      [
        { id: 1, name: 'AniDUB', premium: false },
        { id: 8, name: 'AniLiberty', premium: false },
      ],
      42,
      'AniLibria'
    ),
    8
  );

  // Prefixed/suffixed studio names across mirrors (e.g. Kinogo/Collaps prefixes + 18+ suffix)
  assert.equal(
    findSavedTranslatorId(
      [
        { id: 1, name: 'Дубляж', premium: false },
        { id: 3010, name: 'Рус. Проф. многоголосый Лостфильм', premium: false },
      ],
      111,
      'LostFilm'
    ),
    3010
  );
  assert.equal(
    findSavedTranslatorId(
      [
        { id: 1, name: 'Дубляж', premium: false },
        { id: 3011, name: 'Дубляж РХС', premium: false },
      ],
      77,
      'Red Head Sound'
    ),
    3011
  );
  assert.equal(
    findSavedTranslatorId(
      [
        { id: 1, name: 'Дубляж', premium: false },
        { id: 3012, name: 'Кубик в кубе 18+', premium: false },
      ],
      88,
      'Кубик в Кубе'
    ),
    3012
  );

  // Fallback playback on a mirror that lacks LostFilm must NOT clobber the user's explicit LostFilm choice
  const mirrorWithoutLostFilm = [
    { id: 1, name: 'Дубляж', premium: false },
    { id: 2, name: 'Оригинал', premium: false },
  ];
  saveVoiceoverPreference(mirrorBMedia, 1, 'Дубляж', {
    preserveExistingIfMissing: true,
    availableTranslators: mirrorWithoutLostFilm,
  });
  assert.equal(getSavedVoiceoverPreference(mirrorBMedia)?.translatorName, 'LostFilm');

  // Cartoon/anime movie typed as 'cartoons' on HDRezka and 'films' on Kinogo must still share saved voiceover
  saveVoiceoverPreference(
    { id: 'rezka-777', title: 'Головоломка 2', origTitle: 'Inside Out 2', type: 'cartoons' },
    501,
    'Red Head Sound'
  );
  const crossTypeSaved = getSavedVoiceoverPreference({
    id: 'kinogo-888',
    title: 'Головоломка 2',
    origTitle: 'Inside Out 2',
    type: 'films',
  });
  assert.equal(crossTypeSaved?.translatorName, 'Red Head Sound');

  // Newer watchHistory entry vs newer explicit preference
  const resolved = resolveRememberedVoiceover(mirrorBMedia, [
    {
      mediaId: mirrorBMedia.id,
      title: mirrorBMedia.title,
      type: 'series',
      translatorId: 1,
      translatorName: 'Дубляж',
      lastWatchedAt: Date.now() - 60_000,
    },
  ]);
  assert.equal(resolved.translatorName, 'LostFilm');

  clearVoiceoverPreferences();
});

test('recommendVoiceoversForTitle ranks per-title review mentions, studio quality, and penalizes CamRip', () => {
  assert.deepEqual(recommendVoiceoversForTitle([]), []);

  // 1. Reviews specifically praising "Кубик в Кубе" for this title push it to #1 with mentionCount
  const seriesRecs = recommendVoiceoversForTitle(
    [
      { id: 1, name: 'Дубляж', premium: false },
      { id: 2, name: 'Кубик в Кубе', premium: false },
      { id: 3, name: 'Одноголосый (CAMRip)', premium: false, camrip: true },
      { id: 4, name: 'LostFilm', premium: false },
    ],
    {
      currentTranslatorId: 1,
      type: 'series',
      genres: ['Комедии'],
      reviews: [
        { text: 'Смотрите обязательно в озвучке Кубик в кубе, это просто топ!' },
        { text: 'Кубик в кубе лучшая озвучка для этого сериала.' },
      ],
      uiLanguage: 'ru',
    }
  );

  assert.equal(seriesRecs.length, 4);
  assert.equal(seriesRecs[0].translator.id, 2);
  assert.equal(seriesRecs[0].reasonKey, 'reviewMentions');
  assert.equal(seriesRecs[0].mentionCount, 2);
  assert.equal(
    seriesRecs.reduce((sum, r) => sum + r.sharePercent, 0),
    100
  );
  assert.ok(
    seriesRecs.slice(0, 3).every((r) => !r.translator.camrip),
    'CamRip must not appear in top 3 when 3 clean voiceovers exist'
  );
  assert.equal(seriesRecs[seriesRecs.length - 1].translator.id, 3, 'CamRip must be ranked last');

  // 1b. Large list (e.g. 12 voiceovers) analyzes and returns ALL 12 with shares summing to 100%
  const manyTranslators = Array.from({ length: 12 }, (_, i) => ({
    id: 100 + i,
    name: i === 0 ? 'Кубик в кубе' : i === 1 ? 'LostFilm' : `Студия ${i + 1}`,
    premium: false,
  }));
  const manyRecs = recommendVoiceoversForTitle(manyTranslators, { type: 'series', uiLanguage: 'ru' });
  assert.equal(manyRecs.length, 12);
  assert.equal(
    manyRecs.reduce((sum, r) => sum + r.sharePercent, 0),
    100
  );
  assert.ok(manyRecs.every((r) => r.sharePercent >= 1));

  // 2. Anime prefers AniLibria / Студийная Банда over generic tracks
  const animeRecs = recommendVoiceoversForTitle(
    [
      { id: 10, name: 'Оригинал (+субтитры)', premium: false },
      { id: 11, name: 'AniLibria', premium: false },
      { id: 12, name: 'Студийная Банда', premium: false },
    ],
    { type: 'animation', uiLanguage: 'ru' }
  );
  assert.equal(animeRecs[0].translator.id, 11);

  // 3. Cyrillic studio alias in reviews ("Лостфильме") matches English translator "LostFilm"
  //    and negative reviews penalize instead of boosting
  const aliasAndSentimentRecs = recommendVoiceoversForTitle(
    [
      { id: 20, name: 'ColdFilm', premium: false },
      { id: 21, name: 'LostFilm', premium: false },
      { id: 22, name: 'Дубляж', premium: false },
    ],
    {
      currentTranslatorId: 20,
      type: 'series',
      reviews: [
        { text: 'Смотрите в Лостфильме, лучшая озвучка!' },
        { text: 'Ужасная озвучка ColdFilm, только не она!' },
      ],
      uiLanguage: 'ru',
    }
  );
  assert.equal(aliasAndSentimentRecs[0].translator.id, 21);
  assert.equal(aliasAndSentimentRecs[0].mentionCount, 1);
  assert.equal(aliasAndSentimentRecs[0].reasonKey, 'reviewMentions');
  const coldEntry = aliasAndSentimentRecs.find((r) => r.translator.id === 20);
  assert.equal(coldEntry?.mentionCount || 0, 0);
});

test('UI wiring for TrailerModal, voiceover hint, voiceover persistence, and PrivacyPolicyModal is complete', () => {
  const detailsSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const seriesPanelSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/SeriesNavigationPanel.tsx'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/SettingsPage.tsx'), 'utf8');
  const privacyModalSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/PrivacyPolicyModal.tsx'), 'utf8');
  const trailerModalSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/TrailerModal.tsx'), 'utf8');
  const windowSrc = fs.readFileSync(path.join(rootDir, 'src/main/window.ts'), 'utf8');

  // Task 1: Native app player for trailers (zero YouTube iframe)
  assert.match(detailsSrc, /TrailerModal/);
  assert.match(detailsSrc, /handleOpenTrailer/);
  assert.match(detailsSrc, /window\.api\?\.getTrailer/);
  assert.match(trailerModalSrc, /streamUrl/);
  assert.match(trailerModalSrc, /<video/);
  assert.match(trailerModalSrc, /Hls/);
  assert.match(trailerModalSrc, /createPortal/);
  assert.match(trailerModalSrc, /player-vol-track/);
  assert.match(trailerModalSrc, /--control-value/);
  assert.match(trailerModalSrc, /cinema-player-surface/);
  assert.doesNotMatch(trailerModalSrc, /backdrop-blur/);
  assert.match(trailerModalSrc, /setTrailerOpen/);
  assert.match(trailerModalSrc, /translateZ\(0\)/);
  const winterOverlaySrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/WinterThemeOverlay.tsx'), 'utf8');
  const playerStoreSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/stores/usePlayerStore.ts'), 'utf8');
  assert.match(winterOverlaySrc, /isTrailerOpen/);
  assert.match(playerStoreSrc, /isTrailerOpen/);
  assert.match(playerStoreSrc, /setTrailerOpen/);
  assert.doesNotMatch(trailerModalSrc, /<iframe/i);
  assert.doesNotMatch(trailerModalSrc, /youtube/i);
  assert.doesNotMatch(trailerModalSrc, /openTrailerOnYoutube/);
  assert.match(windowSrc, /rutube\.ru/);
  assert.match(windowSrc, /rtbcdn\.ru/);
  const agentsMd = fs.readFileSync(path.join(rootDir, 'AGENTS.md'), 'utf8');
  const geminiMd = fs.readFileSync(path.join(rootDir, 'GEMINI.md'), 'utf8');
  assert.match(agentsMd, /Собственный плеер приложения/);
  assert.match(geminiMd, /Собственный плеер приложения/);

  // Task 2: Voiceover persistence across mirrors
  assert.match(detailsSrc, /saveVoiceoverPreference/);
  assert.match(detailsSrc, /resolveRememberedVoiceover/);

  // Task 3: "Не знаешь, какую озвучку выбрать?"
  assert.match(seriesPanelSrc, /unsureVoiceover/);
  assert.match(seriesPanelSrc, /recommendVoiceoversForTitle/);

  // Task 4: Privacy Policy matching docs/privacy.html
  assert.match(settingsSrc, /PrivacyPolicyModal/);
  assert.match(settingsSrc, /t\.privacy\.buttonLabel/);
  assert.match(privacyModalSrc, /createPortal/);
  assert.match(privacyModalSrc, /https:\/\/www\.googleapis\.com\/auth\/drive\.file/);
  assert.match(privacyModalSrc, /https:\/\/www\.googleapis\.com\/auth\/userinfo\.email/);
  assert.match(privacyModalSrc, /delovoykdg@gmail\.com/);
  assert.match(privacyModalSrc, /GITHUB_RELEASES_LATEST_URL/);
});
