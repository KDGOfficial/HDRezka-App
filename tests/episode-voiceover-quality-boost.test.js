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
          getVersion: () => '0.33.5',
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
  getQualityRank,
  getMaxScreenSupportedQualityRank,
  selectBestQualityStream,
  resolveTargetHlsAudioTrackIndex,
} = loadTs('src/shared/utils/index.ts');
const { DEFAULT_USER_SETTINGS } = loadTs('src/shared/constants/index.ts');
const { RezkaProvider, matchTranslatorByName, parseCollapsEmbedHtml } = loadTs(
  'src/core/providers/rezka/provider.ts'
);

test('getMaxScreenSupportedQualityRank classifies 4K, 2K, HiDPI, FullHD, 20:9 phones, and 720p displays accurately', () => {
  assert.equal(getMaxScreenSupportedQualityRank({ width: 3840, height: 2160, devicePixelRatio: 1 }), 2160);
  // 4K display at 150% Windows scaling
  assert.equal(getMaxScreenSupportedQualityRank({ width: 2560, height: 1440, devicePixelRatio: 1.5 }), 2160);
  // 2K QHD display
  assert.equal(getMaxScreenSupportedQualityRank({ width: 2560, height: 1440, devicePixelRatio: 1 }), 1440);
  // MacBook Retina 2560x1600
  assert.equal(getMaxScreenSupportedQualityRank({ width: 1280, height: 800, devicePixelRatio: 2 }), 1440);
  // FullHD at 125% Windows scaling (1536x864 * 1.25 = 1920x1080)
  assert.equal(getMaxScreenSupportedQualityRank({ width: 1536, height: 864, devicePixelRatio: 1.25 }), 1081);
  // Tall 20:9 Android phone (360x800 @3x = 1080x2400) -> 1080p, NOT false-positive 1440p
  assert.equal(getMaxScreenSupportedQualityRank({ width: 360, height: 800, devicePixelRatio: 3 }), 1081);
  // 1366x768 laptop
  assert.equal(getMaxScreenSupportedQualityRank({ width: 1366, height: 768, devicePixelRatio: 1 }), 720);
  // Missing/invalid screen info defaults to 2160 so it never caps down to 720p
  assert.equal(getMaxScreenSupportedQualityRank({ width: 0, height: 0 }), 2160);
});

test('selectBestQualityStream picks max screen-supported quality in auto mode instead of 720p and respects explicit choices', () => {
  const fullSet = [
    { quality: '360p', hls: 'https://cdn/360.m3u8', mp4: '' },
    { quality: '720p', hls: 'https://cdn/720.m3u8', mp4: '' },
    { quality: '1080p', hls: 'https://cdn/1080.m3u8', mp4: '' },
    { quality: '1080p Ultra', hls: 'https://cdn/1080u.m3u8', mp4: '' },
    { quality: '1440p', hls: 'https://cdn/1440.m3u8', mp4: '' },
    { quality: '2160p', hls: 'https://cdn/2160.m3u8', mp4: '' },
  ];

  assert.equal(DEFAULT_USER_SETTINGS.player.defaultQuality, 'auto');
  assert.equal(selectBestQualityStream([], 'auto'), undefined);

  // 4K screen -> 2160p
  assert.equal(
    selectBestQualityStream(fullSet, 'auto', { width: 3840, height: 2160, devicePixelRatio: 1 }).quality,
    '2160p'
  );
  // 2K screen -> 1440p
  assert.equal(
    selectBestQualityStream(fullSet, 'auto', { width: 2560, height: 1440, devicePixelRatio: 1 }).quality,
    '1440p'
  );
  // 1080p screen -> 1080p Ultra (never 720p!)
  assert.equal(
    selectBestQualityStream(fullSet, 'auto', { width: 1920, height: 1080, devicePixelRatio: 1 }).quality,
    '1080p Ultra'
  );
  // 1080p screen when only 720p & 480p exist -> 720p (max available)
  assert.equal(
    selectBestQualityStream(
      [
        { quality: '480p', hls: 'https://cdn/480.m3u8', mp4: '' },
        { quality: '720p', hls: 'https://cdn/720.m3u8', mp4: '' },
      ],
      'auto',
      { width: 1920, height: 1080, devicePixelRatio: 1 }
    ).quality,
    '720p'
  );
  // 720p screen -> 720p when available; falls back to lowest higher stream when only 1080p/2160p exist
  assert.equal(
    selectBestQualityStream(fullSet, 'auto', { width: 1366, height: 768, devicePixelRatio: 1 }).quality,
    '720p'
  );
  assert.equal(
    selectBestQualityStream(
      [
        { quality: '2160p', hls: 'https://cdn/2160.m3u8', mp4: '' },
        { quality: '1080p', hls: 'https://cdn/1080.m3u8', mp4: '' },
      ],
      'auto',
      { width: 1366, height: 768, devicePixelRatio: 1 }
    ).quality,
    '1080p'
  );

  // Explicit user overrides
  assert.equal(selectBestQualityStream(fullSet, '1080p', { width: 3840, height: 2160 }).quality, '1080p Ultra');
  assert.equal(selectBestQualityStream(fullSet, '720p', { width: 3840, height: 2160 }).quality, '720p');
  assert.equal(getQualityRank('1080p Ultra'), 1081);
});

test('matchTranslatorByName and parseCollapsEmbedHtml preserve chosen voiceover across episodes even when audio track order changes', () => {
  const translators = [
    { id: 1, name: 'Дубляж' },
    { id: 2, name: 'LostFilm' },
    { id: 3, name: 'HDRezka Studio' },
  ];
  assert.equal(matchTranslatorByName(translators, 'LostFilm (Collaps)')?.id, 2);
  assert.equal(matchTranslatorByName(translators, 'HDRezka Studio (Lordfilm)')?.id, 3);
  assert.equal(matchTranslatorByName(translators, 'Дубляж (HDStudio)')?.id, 1);

  // Episode 1 has LostFilm at index 1; Episode 2 has LostFilm at index 2 (after an added track)
  const collapsHtml = `
    <script>
      makePlayer({
        seasons: [
          {
            "season": 1,
            "episodes": [
              { "episode": 1, "hls": "https://cdn.example/s1e1.m3u8", "audio": { "names": ["Дубляж", "LostFilm", "Оригинал"] } },
              { "episode": 2, "hls": "https://cdn.example/s1e2.m3u8", "audio": { "names": ["Дубляж", "TVShows", "LostFilm", "Оригинал"] } }
            ]
          }
        ]
      });
    </script>
  `;
  const parsed = parseCollapsEmbedHtml(collapsHtml);
  assert.ok(parsed);

  const ep1 = parsed.getEpisodeData(1, 1, 'LostFilm (Collaps)', 2);
  const ep2 = parsed.getEpisodeData(1, 2, 'LostFilm (Collaps)', 2);
  assert.equal(ep1.audioTrackMatched, true);
  assert.equal(ep1.audioTrackIndex, 1);
  assert.equal(ep2.audioTrackMatched, true);
  assert.equal(ep2.audioTrackIndex, 2);
});

test('RezkaProvider.getStream tries chosen translator across all mirrors first, caches streams, deduplicates in-flight calls, and bypasses cache on forceRefresh', async () => {
  const provider = new RezkaProvider('https://mirror1.example', ['https://mirror1.example', 'https://mirror2.example']);
  const origFetch = global.fetch;
  const calls = [];

  global.fetch = async (url, init) => {
    const u = String(url);
    const body = String(init?.body || '');
    calls.push({ url: u, body });

    // Mirror 1 does NOT have translator 111 for episode 2, but has translator 56
    if (u.startsWith('https://mirror1.example/ajax/get_cdn_series/')) {
      if (body.includes('translator_id=111')) {
        return new Response(JSON.stringify({ success: false, message: 'No episode for dub' }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          success: true,
          url: '[1080p]https://mirror1.cdn/wrong-dub-56.mp4',
        }),
        { status: 200 }
      );
    }

    // Mirror 2 HAS translator 111 (LostFilm) for episode 2!
    if (u.startsWith('https://mirror2.example/ajax/get_cdn_series/')) {
      if (body.includes('translator_id=111')) {
        return new Response(
          JSON.stringify({
            success: true,
            url: '[1080p]https://mirror2.cdn/lostfilm-111-ep2.mp4,[720p]https://mirror2.cdn/lostfilm-111-ep2-720.mp4',
          }),
          { status: 200 }
        );
      }
    }

    return new Response('', { status: 404 });
  };

  try {
    // 1. Concurrent calls deduplicate in-flight AND preserve translator 111 from mirror2 (NOT wrong dub 56 from mirror1!)
    const [s1, s2] = await Promise.all([
      provider.getStream({
        mediaId: '55555',
        translatorId: 111,
        translatorName: 'LostFilm',
        season: 1,
        episode: 2,
      }),
      provider.getStream({
        mediaId: '55555',
        translatorId: 111,
        translatorName: 'LostFilm',
        season: 1,
        episode: 2,
      }),
    ]);

    assert.equal(s1.streams[0].mp4, 'https://mirror2.cdn/lostfilm-111-ep2.mp4');
    assert.equal(s2.streams[0].mp4, 'https://mirror2.cdn/lostfilm-111-ep2.mp4');
    assert.ok(
      !calls.some((c) => c.body.includes('translator_id=56')),
      'Must NOT fall back to translator 56 on mirror1 before trying chosen translator 111 on mirror2'
    );

    const callsAfterFirst = calls.length;

    // 2. Subsequent call hits streamCache with ZERO network requests
    const s3 = await provider.getStream({
      mediaId: '55555',
      translatorId: 111,
      translatorName: 'LostFilm',
      season: 1,
      episode: 2,
    });
    assert.equal(s3.streams[0].mp4, 'https://mirror2.cdn/lostfilm-111-ep2.mp4');
    assert.equal(calls.length, callsAfterFirst, 'Cached episode stream must not trigger any network requests');

    // 3. forceRefresh bypasses cache
    await provider.getStream({
      mediaId: '55555',
      translatorId: 111,
      translatorName: 'LostFilm',
      season: 1,
      episode: 2,
      forceRefresh: true,
    });
    assert.ok(calls.length > callsAfterFirst, 'forceRefresh must bypass streamCache');

    // 4. Switching active mirror clears streamCache
    const callsBeforeMirrorSwitch = calls.length;
    provider.setActiveMirror('https://mirror2.example');
    await provider.getStream({
      mediaId: '55555',
      translatorId: 111,
      translatorName: 'LostFilm',
      season: 1,
      episode: 2,
    });
    assert.ok(calls.length > callsBeforeMirrorSwitch, 'setActiveMirror must clear streamCache');
  } finally {
    global.fetch = origFetch;
  }
});

test('usePlayerStore, VideoPlayer, DetailsPage, and SettingsPage wire screen-aware auto quality, voiceover lock, and fast prefetch', () => {
  const storeSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/stores/usePlayerStore.ts'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const detailsSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/pages/SettingsPage.tsx'), 'utf8');

  // Parallel progress + stream fetch and non-blocking translator episode refresh
  assert.match(storeSrc, /Promise\.all\(\[progressPromise,\s*streamPromise\]\)/);
  assert.match(storeSrc, /selectBestQualityStream/);
  assert.match(storeSrc, /currentTranslatorId:\s*translatorId/);
  assert.match(storeSrc, /forceRefresh:\s*true/);

  // VideoPlayer screen-aware HLS level lock, audioTrack enforcement on LEVEL_LOADED, and next-episode prefetch
  assert.match(playerSrc, /getMaxScreenSupportedQualityRank/);
  assert.match(playerSrc, /resolveTargetHlsAudioTrackIndex/);
  assert.match(playerSrc, /audioTrackEnforced/);
  assert.match(playerSrc, /prefetchedNextRef/);
  assert.match(playerSrc, /nearEpisodeEnd/);

  // DetailsPage idle stream warmup
  assert.match(detailsSrc, /warmedStreamKeyRef/);

  // SettingsPage exposes auto max-for-screen option
  assert.match(settingsSrc, /value="auto"/);
});

test('resolveTargetHlsAudioTrackIndex matches by dubbing name even when Collaps omits delete slots, and falls back to numeric index for generic tracks', () => {
  // Shifted index: Collaps audio.names had ["delete", "Дубляж", "LostFilm"] (idx=2), but m3u8 only has 2 tracks
  assert.equal(
    resolveTargetHlsAudioTrackIndex(
      [{ name: 'Дубляж' }, { name: 'LostFilm' }],
      2,
      'LostFilm (Collaps)'
    ),
    1
  );

  // Reordered tracks between episodes
  assert.equal(
    resolveTargetHlsAudioTrackIndex(
      [{ name: 'LostFilm' }, { name: 'Дубляж' }],
      1,
      'LostFilm'
    ),
    0
  );

  // Generic HLS track labels -> safely falls back to numeric audioTrackIndex
  assert.equal(
    resolveTargetHlsAudioTrackIndex(
      [{ name: 'Audio 1' }, { name: 'Audio 2' }],
      1,
      'LostFilm'
    ),
    1
  );

  // Out-of-bounds index with no name match -> -1
  assert.equal(
    resolveTargetHlsAudioTrackIndex([{ name: 'Audio 1' }], 3, 'LostFilm'),
    -1
  );
});

test('RezkaProvider.getStream 720p->1080p quality auto-upgrade never overwrites chosen voiceover with a different dubbing', async () => {
  const provider = new RezkaProvider('https://hdrezka.example', ['https://hdrezka.example']);
  const origFetch = global.fetch;
  const origFindAlt = provider.findAlternativeStream.bind(provider);
  let capturedStrictOnly = null;

  global.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith('https://hdrezka.example/ajax/get_cdn_series/')) {
      return new Response(
        JSON.stringify({
          success: true,
          url: '[720p]https://hdrezka.cdn/lostfilm-ep2-720p.mp4',
        }),
        { status: 200 }
      );
    }
    return new Response('', { status: 404 });
  };

  provider.findAlternativeStream = async (p) => {
    capturedStrictOnly = p.strictTranslatorOnly;
    // Simulate open mirror having only a DIFFERENT dubbing in 1080p -> strictTranslatorOnly must return null
    if (p.strictTranslatorOnly) return null;
    return {
      streams: [{ quality: '1080p', hls: 'https://alt.cdn/wrong-dub-1080p.m3u8', mp4: '' }],
      subtitles: [],
      isAlternative: true,
      sourceName: 'Alt',
    };
  };

  try {
    const res = await provider.getStream({
      mediaId: '77777',
      translatorId: 111,
      translatorName: 'LostFilm',
      title: 'Test Series',
      season: 1,
      episode: 2,
    });
    assert.equal(capturedStrictOnly, true, 'Quality auto-upgrade must pass strictTranslatorOnly=true for specific dubbings');
    assert.equal(
      res.streams[0].mp4,
      'https://hdrezka.cdn/lostfilm-ep2-720p.mp4',
      'Must keep user voiceover instead of replacing it with a different 1080p dubbing'
    );
  } finally {
    provider.findAlternativeStream = origFindAlt;
    global.fetch = origFetch;
  }
});
