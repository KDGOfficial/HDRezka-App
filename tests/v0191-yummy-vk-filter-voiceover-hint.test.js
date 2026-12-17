const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

function loadTsModule(relPath) {
  const fullPath = path.join(__dirname, '..', relPath);
  const res = esbuild.buildSync({
    entryPoints: [fullPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    logLevel: 'silent',
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', res.outputFiles[0].text);
  fn(require, mod, mod.exports, fullPath, path.dirname(fullPath));
  return mod.exports;
}

const { RezkaProvider } = loadTsModule('src/core/providers/rezka/provider.ts');

test('v0.22.1 isPlayableYummyVideo rejects VK/CVH players and rankYummyPlayer orders Kodik > Alloha > Aksor > YouTube', () => {
  const provider = new RezkaProvider();

  assert.equal(
    provider.isPlayableYummyVideo({ iframe_url: '//ru.yummyani.me/iframeVK.html?id=-238212834_456239062', data: { player: 'Плеер VK' } }),
    false
  );
  assert.equal(
    provider.isPlayableYummyVideo({ iframe_url: '//ru.yummyani.me/iframeCVH.html?dubbing_code=AliveDub', data: { player: 'Плеер CVH' } }),
    false
  );
  assert.equal(
    provider.isPlayableYummyVideo({ iframe_url: '//kodikplayer.com/season/124030/abc/720p', data: { player: 'Плеер Kodik' } }),
    true
  );
  assert.equal(
    provider.isPlayableYummyVideo({ iframe_url: '//alloha.yani.tv/?token_movie=123', data: { player: 'Плеер Alloha' } }),
    true
  );
  assert.equal(
    provider.isPlayableYummyVideo({ iframe_url: 'https://player.aksor.tv/video/123', data: { player: 'Плеер Aksor' } }),
    true
  );

  assert.ok(
    provider.rankYummyPlayer({ data: { player: 'Плеер Kodik' }, iframe_url: '//kodikplayer.com/x' }) >
      provider.rankYummyPlayer({ data: { player: 'Плеер Alloha' }, iframe_url: '//alloha.yani.tv/x' })
  );
  assert.ok(
    provider.rankYummyPlayer({ data: { player: 'Плеер Alloha' }, iframe_url: '//alloha.yani.tv/x' }) >
      provider.rankYummyPlayer({ data: { player: 'Плеер Aksor' }, iframe_url: 'https://player.aksor.tv/x' })
  );
  assert.ok(
    provider.rankYummyPlayer({ data: { player: 'Плеер Aksor' }, iframe_url: 'https://player.aksor.tv/x' }) >
      provider.rankYummyPlayer({ data: { player: 'Плеер YouTube' }, iframe_url: 'https://youtube.com/embed/x' })
  );
});

test('v0.22.1 YummyAnime getDetails excludes VK/CVH-only dubs and prioritizes Kodik dub first', async () => {
  const provider = new RezkaProvider();
  const origFetch = globalThis.fetch;

  const mockVideos = [
    { number: '1', data: { player: 'Плеер CVH', dubbing: 'Субтитры AliveDub' }, iframe_url: '//ru.yummyani.me/iframeCVH.html?dubbing_code=AliveDub' },
    { number: '1', data: { player: 'Плеер VK', dubbing: 'Субтитры AliveDub' }, iframe_url: '//ru.yummyani.me/iframeVK.html?id=-238212834_456239062' },
    { number: '1', data: { player: 'Плеер VK', dubbing: 'Озвучка клоунCITY' }, iframe_url: '//ru.yummyani.me/iframeVK.html?id=-191728744_456239231' },
    { number: '1', data: { player: 'Плеер Alloha', dubbing: 'Озвучка Dream Cast' }, iframe_url: '//alloha.yani.tv/?token_movie=abc' },
    { number: '1', data: { player: 'Плеер Kodik', dubbing: 'Озвучка Panzu.info' }, iframe_url: '//kodikplayer.com/season/124030/4b16/720p' },
  ];

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/anime/29576')) {
      return new Response(
        JSON.stringify({
          response: {
            anime_id: 29576,
            title: 'Табакошка: Мини-аниме',
            year: 2025,
            genres: [{ title: 'Комедия' }],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (u.endsWith('/anime/29576/videos')) {
      return new Response(JSON.stringify({ response: mockVideos }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404 });
  };

  try {
    const details = await provider.getDetails('https://api.yani.tv/anime/29576');
    assert.ok(details);
    const names = details.translators.map((t) => t.name);
    assert.equal(names.includes('Субтитры AliveDub'), false);
    assert.equal(names.includes('Озвучка клоунCITY'), false);
    assert.deepEqual(names, ['Озвучка Panzu.info', 'Озвучка Dream Cast']);
    assert.equal(details.translators[0].name, 'Озвучка Panzu.info');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v0.22.1 getYummyAnimeStream skips VK/CVH when requesting VK-only dub and falls back to Kodik', async () => {
  const provider = new RezkaProvider();
  const origFetch = globalThis.fetch;
  const origExtractKodik = provider.extractKodikDirectStreams.bind(provider);

  const mockVideos = [
    { number: '1', data: { player: 'Плеер CVH', dubbing: 'Субтитры AliveDub' }, iframe_url: '//ru.yummyani.me/iframeCVH.html?dubbing_code=AliveDub' },
    { number: '1', data: { player: 'Плеер VK', dubbing: 'Субтитры AliveDub' }, iframe_url: '//ru.yummyani.me/iframeVK.html?id=-238212834_456239062' },
    { number: '1', data: { player: 'Плеер Kodik', dubbing: 'Озвучка Panzu.info' }, iframe_url: '//kodikplayer.com/season/124030/4b16/720p' },
  ];

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/videos')) {
      return new Response(JSON.stringify({ response: mockVideos }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404 });
  };

  provider.extractKodikDirectStreams = async () => [
    { quality: '720p', hls: 'https://cdn.example/master.m3u8', mp4: '' },
  ];

  try {
    const stream = await provider.getYummyAnimeStream({
      mediaId: 'yani-29576',
      episode: 1,
      translatorName: 'Субтитры AliveDub',
    });
    assert.ok(stream);
    assert.equal(stream.sourceName, 'Kodik (HD)');
    assert.equal(stream.streams.length, 1);
    assert.equal(stream.embedUrl, undefined);
  } finally {
    globalThis.fetch = origFetch;
    provider.extractKodikDirectStreams = origExtractKodik;
  }
});

test('v0.22.1 voiceoverFallbackHint and webview did-fail-load handling are present in UI and translations', () => {
  const { translations } = loadTsModule('src/renderer/i18n/translations.ts');
  for (const lang of ['ru', 'uk', 'en']) {
    assert.ok(
      typeof translations[lang].player.voiceoverFallbackHint === 'string' &&
        translations[lang].player.voiceoverFallbackHint.length > 10,
      `Missing voiceoverFallbackHint for ${lang}`
    );
  }

  const navSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/SeriesNavigationPanel.tsx'), 'utf8');
  assert.match(navSrc, /t\.player\.voiceoverFallbackHint/);

  const playerSrc = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/components/VideoPlayer.tsx'), 'utf8');
  assert.match(playerSrc, /did-fail-load/);
  assert.match(playerSrc, /webviewRef/);
  assert.match(playerSrc, /t\.player\.voiceoverFallbackHint/);
});
