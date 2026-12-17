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
