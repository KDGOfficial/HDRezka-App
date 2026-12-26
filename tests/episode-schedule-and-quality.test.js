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
          getVersion: () => '0.34.3',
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
  const fn = new Function('require', 'module', 'exports', res.outputFiles[0].text);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

const {
  getEpisodeKey,
  getEpisodeAirStatus,
  getNextUpcomingEpisode,
  findNewlyAiredEpisode,
  buildEpisodeReminderSnapshot,
  sortEpisodeReminders,
  pickBestTvMazeShow,
} = loadTs('src/shared/utils/index.ts');
const { hasMeaningfulUserData } = loadTs('src/shared/localBackup.ts');
const { mergeSyncPayloads } = loadTs('src/shared/sync.ts');
const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');

test('episode schedule helpers classify aired/today/upcoming episodes, find next upcoming, and detect newly aired episodes', () => {
  const now = new Date('2026-12-26T12:00:00Z');
  const episodes = [
    { season: 1, episode: 1, title: 'Ep 1', airDate: '2026-12-25' },
    { season: 1, episode: 2, title: 'Ep 2', airDate: '2026-12-26' },
    { season: 1, episode: 3, airDate: '2027-01-03' },
    { season: 1, episode: 4, airDate: '2027-01-10' },
  ];

  assert.equal(getEpisodeKey(1, 3), 'S1E3');
  assert.equal(getEpisodeAirStatus('2026-12-25', now).status, 'aired');
  assert.equal(getEpisodeAirStatus('2026-12-26', now).status, 'today');
  assert.equal(getEpisodeAirStatus('2027-01-03', now).status, 'upcoming');
  assert.equal(getEpisodeAirStatus('2027-01-03', now).daysUntil, 8);
  assert.equal(getEpisodeAirStatus(undefined, now).status, 'unknown');
  assert.equal(getEpisodeAirStatus('not-a-date', now).status, 'unknown');

  // Next upcoming includes today (0 days) before future dates
  const nextToday = getNextUpcomingEpisode(episodes, now);
  assert.equal(nextToday?.episode, 2);

  // Next day -> Ep 3 is next upcoming
  const nextAfter = getNextUpcomingEpisode(episodes, new Date('2026-12-27T12:00:00Z'));
  assert.equal(nextAfter?.episode, 3);
  assert.equal(getNextUpcomingEpisode([], now), null);

  // Reminder set on Dec 25 for Ep 2 -> detects Ep 2 airing on Dec 26
  const reminder = {
    mediaId: '27933',
    title: 'Гарри Поттер',
    poster: '',
    type: 'series',
    nextEpisodeSeason: 1,
    nextEpisodeNumber: 2,
    nextAirDate: '2026-12-26',
    addedAt: new Date('2026-12-25T10:00:00Z').getTime(),
  };
  const newlyAired = findNewlyAiredEpisode(episodes, reminder, now);
  assert.equal(newlyAired?.episode, 2);

  // Once S1E2 is notified, does not re-notify S1E2 or older S1E1
  const alreadyNotified = { ...reminder, lastNotifiedKey: 'S1E2' };
  assert.equal(findNewlyAiredEpisode(episodes, alreadyNotified, now), null);

  // On Jan 3, detects S1E3
  const ep3Aired = findNewlyAiredEpisode(episodes, alreadyNotified, new Date('2027-01-03T15:00:00Z'));
  assert.equal(ep3Aired?.episode, 3);

  // Sorting places soonest upcoming episode first
  const sorted = sortEpisodeReminders(
    [
      { ...reminder, mediaId: 'later', nextAirDate: '2027-02-07', addedAt: 200 },
      { ...reminder, mediaId: 'soon', nextAirDate: '2027-01-03', addedAt: 100 },
      { ...reminder, mediaId: 'tba', nextAirDate: undefined, addedAt: 300 },
    ],
    now
  );
  assert.deepEqual(
    sorted.map((r) => r.mediaId),
    ['soon', 'later', 'tba']
  );
});

test('pickBestTvMazeShow selects the 2026 Harry Potter series over older spin-offs', () => {
  const shows = [
    { show: { id: 79839, name: 'Harry Potter: Wizards of Baking', premiered: '2024-11-14', status: 'To Be Determined' } },
    { show: { id: 78470, name: 'Icons Unearthed: Harry Potter', premiered: '2024-08-21', status: 'Ended' } },
    { show: { id: 68803, name: 'Harry Potter', premiered: '2026-12-25', status: 'Running' } },
  ];
  const pick = pickBestTvMazeShow(shows, {
    title: 'Гарри Поттер',
    origTitle: "Harry Potter / Harry Potter and the Philosopher's Stone",
    year: 2026,
  });
  assert.equal(pick?.id, 68803);
  assert.equal(pickBestTvMazeShow([], { title: 'Harry Potter' }), null);
});

test('RezkaProvider.getSeriesSchedule resolves English title via Wikipedia for Russian-only series and returns TVMaze schedule', async () => {
  const provider = new RezkaProvider('https://kinogo.film');
  const origFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('ru.wikipedia.org')) {
      return new Response(
        JSON.stringify({
          query: {
            pages: {
              '1': { index: 1, title: 'Гарри Поттер (сериал)', langlinks: [{ '*': 'Harry Potter (TV series)' }] },
            },
          },
        }),
        { status: 200 }
      );
    }
    if (u.includes('api.tvmaze.com/search/shows')) {
      return new Response(
        JSON.stringify([
          {
            show: {
              id: 68803,
              name: 'Harry Potter',
              premiered: '2026-12-25',
              status: 'Running',
              webChannel: { name: 'HBO Max' },
              schedule: { days: ['Sunday'] },
            },
          },
        ]),
        { status: 200 }
      );
    }
    if (u.includes('api.tvmaze.com/shows/68803/episodes')) {
      return new Response(
        JSON.stringify([
          { season: 1, number: 1, name: 'The Boy Who Lived', airdate: '2026-12-25', runtime: 60 },
          { season: 1, number: 2, name: 'TBA', airdate: '2026-12-26', runtime: 58 },
          { season: 1, number: 3, name: 'TBA', airdate: '2027-01-03', runtime: 55 },
        ]),
        { status: 200 }
      );
    }
    return new Response('', { status: 404 });
  };
  try {
    const schedule = await provider.getSeriesSchedule({
      mediaId: '121708',
      title: 'Сериал Гарри Поттер и философский камень (1 сезон)',
      origTitle: '',
      year: 2026,
      type: 'series',
    });
    assert.ok(schedule);
    assert.equal(schedule.showName, 'Harry Potter');
    assert.equal(schedule.status, 'running');
    assert.equal(schedule.network, 'HBO Max');
    assert.equal(schedule.episodes.length, 3);
    assert.equal(schedule.episodes[0].title, 'The Boy Who Lived');
    // 'TBA' placeholder is stripped cleanly
    assert.equal(schedule.episodes[2].title, undefined);
    assert.equal(schedule.episodes[2].airDate, '2027-01-03');
  } finally {
    global.fetch = origFetch;
  }
});

test('extractShizaPlayerTree parses 2-level [Episode -> Translators] tree into Season 1 and getShizaStream picks 1080p for Episode 2 instead of 480p', async () => {
  const provider = new RezkaProvider('https://rezka.ac');
  const origFetch = global.fetch;

  const shizaTree = [
    {
      title: '1 серия',
      folder: [
        { title: 'професиональный многолосый', file: '[Auto]https://bd.shizahd.pro/ep1_480.m3u8' },
        { title: 'Дубляж. Movie Dubbing', file: '[Auto]https://bd.shizahd.pro/ep1_1080.m3u8' },
      ],
    },
    {
      title: '2 серия',
      folder: [
        { title: 'професиональный многолосый', file: '[Auto]https://bd.shizahd.pro/ep2_480.m3u8' },
        { title: 'ColdFilm (Люб.многоголосый)', file: '[Auto]https://bd.shizahd.pro/ep2_720.m3u8' },
        { title: 'Track 1', file: '[Auto]https://bd.shizahd.pro/ep2_1080.m3u8' },
      ],
    },
  ];

  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('bd.shizahd.pro/iframe/hp')) {
      return new Response(`<script>new Playerjs({file:"/tree.json"});</script>`, { status: 200 });
    }
    if (u.includes('bd.shizahd.pro/tree.json')) {
      return new Response(JSON.stringify(shizaTree), { status: 200 });
    }
    if (u.includes('ep2_480.m3u8') || u.includes('ep1_480.m3u8')) {
      return new Response(
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480\n480.m3u8\n',
        { status: 200 }
      );
    }
    if (u.includes('ep2_720.m3u8')) {
      return new Response(
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\n720.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480\n480.m3u8\n',
        { status: 200 }
      );
    }
    if (u.includes('ep2_1080.m3u8') || u.includes('ep1_1080.m3u8')) {
      return new Response(
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x870\n1080.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x580\n720.m3u8\n',
        { status: 200 }
      );
    }
    return new Response('', { status: 404 });
  };

  try {
    const tree = await provider.extractShizaPlayerTree('https://bd.shizahd.pro/iframe/hp', 'https://lordfilm.org/hp.html');
    assert.ok(tree);
    // Must be 1 season with 2 real episodes, NOT 2 fake seasons!
    assert.equal(tree.seasons.length, 1);
    assert.equal(tree.seasons[0].id, 1);
    assert.deepEqual(
      tree.seasons[0].episodes.map((e) => e.episodeId),
      [1, 2]
    );
    assert.ok(tree.translators.some((t) => t.name === 'Дубляж. Movie Dubbing'));
    assert.ok(tree.translators.some((t) => t.name === 'Track 1'));

    // When user watched Ep 1 in "Дубляж. Movie Dubbing" and moves to Ep 2 (where it's absent/renamed "Track 1"),
    // non-strict fallback must pick 1080p ("Track 1"), NOT 480p ("професиональный многолосый")!
    const ep2Stream = await provider.getShizaStream(
      'https://bd.shizahd.pro/iframe/hp',
      'https://lordfilm.org/hp.html',
      {
        season: 1,
        episode: 2,
        translatorName: 'Дубляж. Movie Dubbing',
        strictTranslatorMatch: false,
      }
    );
    assert.ok(ep2Stream);
    assert.equal(ep2Stream.streams[0].quality, '1080p');

    // When no translator is specified (looseShiza fallback) or first track is 480p with strictTranslatorMatch=false,
    // getShizaStream must still compare tracks and pick 1080p instead of blindly returning the 480p first track.
    const looseNoTr = await provider.getShizaStream(
      'https://bd.shizahd.pro/iframe/hp',
      'https://lordfilm.org/hp.html',
      {
        season: 1,
        episode: 2,
        strictTranslatorMatch: false,
      }
    );
    assert.ok(looseNoTr);
    assert.equal(looseNoTr.streams[0].quality, '1080p');

    const looseSdTr = await provider.getShizaStream(
      'https://bd.shizahd.pro/iframe/hp',
      'https://lordfilm.org/hp.html',
      {
        season: 1,
        episode: 2,
        translatorName: 'професиональный многолосый',
        strictTranslatorMatch: false,
      }
    );
    assert.ok(looseSdTr);
    assert.equal(looseSdTr.streams[0].quality, '1080p');
  } finally {
    global.fetch = origFetch;
  }
});

test('RezkaProvider.getSeriesSchedule rejects unrelated Russian Wikipedia articles (no false-positive Avatar schedule)', async () => {
  const provider = new RezkaProvider('https://kinogo.film');
  const origFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('ru.wikipedia.org')) {
      return new Response(
        JSON.stringify({
          query: {
            pages: {
              '1': { index: 1, title: 'Аватар: Легенда об Аанге', langlinks: [{ '*': 'Avatar: The Last Airbender' }] },
              '2': { index: 2, title: 'Дюна (роман)', langlinks: [{ '*': 'Dune (novel)' }] },
            },
          },
        }),
        { status: 200 }
      );
    }
    if (u.includes('api.tvmaze.com/search/shows')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    return new Response('', { status: 404 });
  };
  try {
    const schedule = await provider.getSeriesSchedule({
      mediaId: '121571',
      title: 'Мир Гарри Поттера: Мастерство, стоящее за магией',
      origTitle: '',
      year: 2026,
      type: 'series',
    });
    assert.equal(schedule, null);
  } finally {
    global.fetch = origFetch;
  }
});

test('buildEpisodeReminderSnapshot skips already-available same-day episode so enabling a reminder does not immediately spam', () => {
  const now = new Date('2026-12-26T12:00:00Z');
  const episodes = [
    { season: 1, episode: 1, title: 'Ep 1', airDate: '2026-12-25' },
    { season: 1, episode: 2, title: 'Ep 2', airDate: '2026-12-26' },
    { season: 1, episode: 3, title: 'Ep 3', airDate: '2027-01-03' },
  ];
  const availableSeasons = [{ id: 1, episodes: [{ episodeId: 1 }, { episodeId: 2 }] }];
  const snap = buildEpisodeReminderSnapshot(episodes, availableSeasons, now);
  assert.equal(snap.nextEpisode?.episode, 3);
  assert.equal(snap.lastNotifiedKey, 'S1E2');

  const reminder = {
    mediaId: '27933',
    title: 'Гарри Поттер',
    poster: '',
    type: 'series',
    nextEpisodeSeason: snap.nextEpisode?.season,
    nextEpisodeNumber: snap.nextEpisode?.episode,
    nextAirDate: snap.nextEpisode?.airDate,
    lastNotifiedKey: snap.lastNotifiedKey,
    addedAt: now.getTime(),
  };
  assert.equal(findNewlyAiredEpisode(episodes, reminder, now), null);
  assert.equal(findNewlyAiredEpisode(episodes, reminder, new Date('2027-01-03T15:00:00Z'))?.episode, 3);
});

test('mergeSyncPayloads union-merges episodeReminders without data loss and UI/IPC/mobile wiring is in place', () => {
  const basePayload = {
    schemaVersion: 1,
    deviceId: 'pc-1',
    deviceName: 'PC',
    platform: 'windows',
    updatedAt: 1000,
    watchHistory: [],
    playbackProgress: {},
    favorites: [],
    deletedFavorites: {},
    deletedHistory: {},
  };
  const { merged } = mergeSyncPayloads(
    {
      ...basePayload,
      episodeReminders: [
        { mediaId: '27933', title: 'Гарри Поттер', poster: '', type: 'series', nextAirDate: '2027-01-03', addedAt: 100 },
      ],
    },
    {
      ...basePayload,
      deviceId: 'android-1',
      platform: 'android',
      episodeReminders: [
        { mediaId: '999', title: 'The Last of Us', poster: '', type: 'series', nextAirDate: '2027-02-01', addedAt: 200 },
      ],
    }
  );
  assert.equal(merged.episodeReminders.length, 2);
  assert.ok(merged.episodeReminders.some((r) => r.mediaId === '27933'));
  assert.ok(merged.episodeReminders.some((r) => r.mediaId === '999'));

  // Verify wiring across IPC, preload, mobileApi, desktop DB sync, localBackup, Sidebar, MobileNav, DetailsPage, App
  const ipcSrc = fs.readFileSync(path.join(rootDir, 'src/main/ipc/index.ts'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(rootDir, 'src/preload/preload.ts'), 'utf8');
  const mobileSrc = fs.readFileSync(path.join(rootDir, 'src/mobile/mobileApi.ts'), 'utf8');
  const dbSrc = fs.readFileSync(path.join(rootDir, 'src/main/database/index.ts'), 'utf8');
  const sidebarSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/Sidebar.tsx'), 'utf8');
  const mobileNavSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/MobileNav.tsx'), 'utf8');
  const detailsSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/App.tsx'), 'utf8');

  assert.match(ipcSrc, /GET_SERIES_SCHEDULE/);
  assert.match(preloadSrc, /getSeriesSchedule/);
  assert.match(mobileSrc, /getSeriesSchedule/);
  assert.match(dbSrc, /episodeReminders/);
  assert.match(sidebarSrc, /episodeReminders/);
  assert.match(mobileNavSrc, /episodeReminders/);
  assert.match(detailsSrc, /EpisodeSchedulePanel/);
  assert.match(appSrc, /checkEpisodeReminders/);
  assert.equal(
    hasMeaningfulUserData({
      settings: {
        episodeReminders: [{ mediaId: '27933', title: 'HP', poster: '', type: 'series', addedAt: 1 }],
      },
    }),
    true
  );
});

test('EpisodeSchedulePanel uses theme-aware accents, valid Tailwind opacities, Light Mode contrast, progress bar, filters, semantic cards, and all i18n keys', () => {
  const panelSrc = fs.readFileSync(
    path.join(rootDir, 'src/renderer/components/EpisodeSchedulePanel.tsx'),
    'utf8'
  );
  const wishlistSrc = fs.readFileSync(
    path.join(rootDir, 'src/renderer/pages/WishlistPage.tsx'),
    'utf8'
  );
  const translationsSrc = fs.readFileSync(
    path.join(rootDir, 'src/renderer/i18n/translations.ts'),
    'utf8'
  );

  // Theme-aware CSS custom properties (no hardcoded Neon Ember hexes that clash with Winter/Ocean/etc. themes)
  assert.doesNotMatch(panelSrc, /#FF124F|#FF7A00/i);
  assert.match(panelSrc, /var\(--gradient-ember\)/);
  assert.match(panelSrc, /role="progressbar"/);
  assert.match(panelSrc, /aria-label=\{progressLabel\}/);
  assert.match(panelSrc, /episodeScheduleProgress/);
  assert.match(panelSrc, /episodeScheduleFilterAll/);
  assert.match(panelSrc, /episodeScheduleFilterAired/);
  assert.match(panelSrc, /episodeScheduleFilterUpcoming/);
  assert.match(panelSrc, /episodeSchedulePlayEpisode/);
  assert.match(panelSrc, /<article/);
  assert.doesNotMatch(panelSrc, /role=\{canPlay \? 'button'/);

  // Light Mode contrast: gradient badges must pin color: '#ffffff' so html[data-theme="light"] .text-white doesn't darken them
  assert.match(panelSrc, /color:\s*'#ffffff'/);
  assert.match(wishlistSrc, /background:\s*'var\(--gradient-ember\)',\s*color:\s*'#ffffff'/);
  // Today's playable episode (isNext && canPlay) uses white hover play icon on ember gradient
  assert.match(panelSrc, /isNext \? 'fill-white text-white' : 'fill-emerald-300 text-emerald-300'/);

  // Guard against silently-dropped non-standard Tailwind v3 opacity modifiers (e.g. /12, /14, /18, /22)
  for (const [name, src] of [
    ['EpisodeSchedulePanel.tsx', panelSrc],
    ['WishlistPage.tsx', wishlistSrc],
  ]) {
    const invalidOpacities = [];
    for (const m of src.matchAll(/(?:bg|border|text|ring)-[a-z0-9-]+?\/(\d+)\b/g)) {
      const op = Number(m[1]);
      if (op % 5 !== 0) invalidOpacities.push(m[0]);
    }
    assert.deepEqual(
      invalidOpacities,
      [],
      `Found invalid Tailwind opacity classes in ${name}: ${invalidOpacities.join(', ')}`
    );
  }

  // Ensure all 5 new translation keys exist in all 3 locales (ru, uk, en)
  for (const key of [
    'episodeScheduleProgress:',
    'episodeScheduleFilterAll:',
    'episodeScheduleFilterAired:',
    'episodeScheduleFilterUpcoming:',
    'episodeSchedulePlayEpisode:',
  ]) {
    const matches = translationsSrc.match(new RegExp(key, 'g')) || [];
    assert.equal(matches.length, 3, `Expected 3 translations for ${key}, got ${matches.length}`);
  }
});

test('extractBalancerStream upgrades past SD first variant to 1080p, resolveKinobaseUrl handles undefined, and VideoPlayer verifies real resolution', async () => {
  const provider = new RezkaProvider();
  const origFetch = global.fetch;

  const episodesJson = [
    {
      season: { order: 1 },
      order: 2,
      episodeVariants: [
        { title: 'професиональный многолосый', filepath: 'https://bal.example/ep2_480.m3u8' },
        { title: 'Track 1', filepath: 'https://bal.example/ep2_1080.m3u8' },
      ],
    },
  ];

  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('balancer-api/proxy/playlists/catalog-api/episodes')) {
      return new Response(JSON.stringify(episodesJson), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (u.includes('ep2_480.m3u8')) {
      return new Response(
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480\n480p.m3u8\n',
        { status: 200 }
      );
    }
    if (u.includes('ep2_1080.m3u8')) {
      return new Response(
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=4129695,RESOLUTION=1920x870\n1080p.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1983693,RESOLUTION=1280x580\n720p.m3u8\n',
        { status: 200 }
      );
    }
    if (u.includes('media_480p.m3u8')) {
      return new Response('#EXTM3U\n#EXTINF:10.0,\nseg0.ts\n', { status: 200 });
    }
    return new Response('', { status: 404 });
  };

  try {
    // 1. Balancer-API must not stop at a 480p first variant when a 1080p variant exists
    const balStream = await provider.extractBalancerStream(
      'https://bal.example/balancer-api/iframe?movie_id=170923',
      2,
      1,
      'професиональный многолосый',
      false,
      'https://lordfilm.org/'
    );
    assert.ok(balStream);
    assert.equal(balStream.streams[0].quality, '1080p');

    // 2. resolveKinobaseUrl(undefined) must not throw TypeError on .split()
    const kbRes = await provider.resolveKinobaseUrl(undefined, {});
    assert.equal(kbRes, null);

    // 3. fetchHlsMasterStreams must infer 480p from URL when playlist has no #EXT-X-STREAM-INF
    const inferred = await provider.fetchHlsMasterStreams('https://cdn.example/files/480p/media_480p.m3u8', {});
    assert.equal(inferred[0].quality, '480p');
  } finally {
    global.fetch = origFetch;
  }

  // 4. VideoPlayer must verify actual HLS level & decoded videoWidth/videoHeight so fake 1080p can never persist
  const playerSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'renderer', 'components', 'VideoPlayer.tsx'),
    'utf8'
  );
  assert.match(playerSrc, /Hls\.Events\.LEVEL_SWITCHED/);
  assert.match(playerSrc, /verifyDecodedVideoQuality/);
  assert.match(playerSrc, /video\.videoWidth/);
  assert.match(playerSrc, /video\.videoHeight/);
  assert.match(playerSrc, /usePlayerStore\.setState\(\{\s*currentQuality:\s*altHlsEntry\.quality\s*\}\)/);
});
