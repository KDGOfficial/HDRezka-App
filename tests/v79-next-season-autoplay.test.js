const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

function loadTs(relPath) {
  const res = esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, '..', relPath)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', 'sql.js', 'cheerio'],
  });
  const mod = { exports: {} };
  new Function('exports', 'require', 'module', res.outputFiles[0].text)(mod.exports, require, mod);
  return mod.exports;
}

test('getNextEpisodeTarget advances within season, across seasons, skips empty seasons, and stops at finale', () => {
  const { getNextEpisodeTarget } = loadTs('src/shared/utils/index.ts');

  const seasons = [
    { id: 1, episodes: [{ episodeId: 1 }, { episodeId: 2 }] },
    { id: 2, episodes: [] },
    { id: 3, episodes: [{ episodeId: 1 }, { episodeId: 2 }] },
  ];

  assert.deepEqual(getNextEpisodeTarget(seasons, 1, 1), {
    seasonId: 1,
    episodeId: 2,
    isNextSeason: false,
    fromSeasonId: 1,
  });

  // Last episode of Season 1 skips empty Season 2 and lands on Season 3 Episode 1
  assert.deepEqual(getNextEpisodeTarget(seasons, 1, 2), {
    seasonId: 3,
    episodeId: 1,
    isNextSeason: true,
    fromSeasonId: 1,
  });

  // Final episode of final season returns null
  assert.equal(getNextEpisodeTarget(seasons, 3, 2), null);

  // Missing / unknown inputs return null
  assert.equal(getNextEpisodeTarget(undefined, 1, 1), null);
  assert.equal(getNextEpisodeTarget(seasons, undefined, 1), null);
  assert.equal(getNextEpisodeTarget(seasons, 99, 1), null);
  assert.equal(getNextEpisodeTarget(seasons, 1, 99), null);
});

test('VideoPlayer wires next-season autoplay, toast notification, and autoPlayNextEpisode setting', () => {
  const playerSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/renderer/components/VideoPlayer.tsx'),
    'utf8'
  );
  const { translations } = loadTs('src/renderer/i18n/translations.ts');

  assert.match(playerSrc, /getNextEpisodeTarget\(/);
  assert.match(playerSrc, /nextTarget\.isNextSeason/);
  assert.match(playerSrc, /t\.player\.nextSeasonToast/);
  assert.match(playerSrc, /if \(nextTarget && autoPlayNextEpisode\)/);

  for (const locale of ['ru', 'uk', 'en']) {
    assert.ok(translations[locale].player.nextSeason, `${locale}.player.nextSeason missing`);
    assert.ok(
      translations[locale].player.nextSeasonToast.includes('{prevSeason}') &&
        translations[locale].player.nextSeasonToast.includes('{season}') &&
        translations[locale].player.nextSeasonToast.includes('{episode}'),
      `${locale}.player.nextSeasonToast must include placeholders`
    );
  }
});
