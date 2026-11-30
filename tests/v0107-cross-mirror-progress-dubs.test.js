const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');

function loadTsModule(relPath, external = []) {
  const res = esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, relPath)],
    bundle: true,
    format: 'cjs',
    write: false,
    external,
  });
  const m = { exports: {} };
  const fn = new Function('module', 'exports', 'require', res.outputFiles[0].text);
  fn(m, m.exports, require);
  return m.exports;
}

const { matchesMediaHistory, findMatchingWatchHistory } = loadTsModule('../src/shared/utils/index.ts');

test('v0.10.7 matchesMediaHistory matches across HDRezka mirrors and different provider mirrors', () => {
  const historyFromRezkaAc = {
    mediaId: '12345',
    url: 'https://rezka.ac/series/fiction/12345-stranger-things.html',
    title: 'Очень странные дела',
    origTitle: 'Stranger Things',
    type: 'series',
    season: 3,
    episode: 6,
    currentTime: 640,
    duration: 2800,
    lastWatchedAt: 2000,
  };

  // Same show opened on rezka.ai
  assert.equal(
    matchesMediaHistory(historyFromRezkaAc, {
      id: '12345',
      url: 'https://rezka.ai/series/fiction/12345-stranger-things.html',
      title: 'Очень странные дела',
      type: 'series',
    }),
    true
  );

  // Same show opened on kinogo.film (different id and url)
  assert.equal(
    matchesMediaHistory(historyFromRezkaAc, {
      id: 'kinogo-9988',
      url: 'https://kinogo.film/9988-ochen-strannye-dela.html',
      title: 'Очень странные дела (2016)',
      type: 'series',
    }),
    true
  );

  // Movie with the same title should NOT match a series entry
  assert.equal(
    matchesMediaHistory(historyFromRezkaAc, {
      id: 'kinogo-777',
      url: 'https://kinogo.film/777-stranger-things.html',
      title: 'Очень странные дела',
      type: 'films',
    }),
    false
  );

  // findMatchingWatchHistory picks the most recently watched entry
  const older = { ...historyFromRezkaAc, season: 1, episode: 2, lastWatchedAt: 1000 };
  const newer = {
    ...historyFromRezkaAc,
    mediaId: 'kinogo-9988',
    url: 'https://kinogo.film/9988-ochen-strannye-dela.html',
    season: 4,
    episode: 1,
    lastWatchedAt: 5000,
  };
  const best = findMatchingWatchHistory([older, newer], {
    id: 'hdstudio-555',
    url: 'https://hdstudio.org/555-ochen-strannye-dela.html',
    title: 'Очень странные дела',
    type: 'series',
  });
  assert.equal(best?.season, 4);
  assert.equal(best?.episode, 1);
});

test('v0.10.7 DetailsPage, usePlayerStore, and RezkaProvider wire cross-mirror progress and voiceovers', () => {
  const detailsSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/DetailsPage.tsx'), 'utf8');
  const playerStoreSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/stores/usePlayerStore.ts'), 'utf8');
  const providerSrc = fs.readFileSync(path.resolve(__dirname, '../src/core/providers/rezka/provider.ts'), 'utf8');

  assert.match(detailsSrc, /findMatchingWatchHistory/);
  assert.match(detailsSrc, /prevMirrorRef/);
  assert.match(playerStoreSrc, /findMatchingWatchHistory/);
  assert.match(providerSrc, /kinogoEnrichRes/);
  assert.match(providerSrc, /mergeCrossMirrorTranslators\(translators,\s*rezkaEmbedCollaps\.translators,\s*3000\)/);
  assert.match(providerSrc, /mergeCrossMirrorTranslators\(translators,\s*collapsData\.translators,\s*3000\)/);
});
