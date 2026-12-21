const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');

function loadTsModule(relPath, external = []) {
  const res = esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, relPath)],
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

const { matchesMediaHistory, deduplicateWatchHistory } = loadTsModule('../src/shared/utils/index.ts');
const { AppDatabase } = loadTsModule('../src/main/database/index.ts', ['electron', 'node:sqlite']);
const { mergeSyncPayloads } = loadTsModule('../src/shared/sync.ts');

test('v0.30.1 matchesMediaHistory handles season ranges and year ranges in titles', () => {
  assert.equal(
    matchesMediaHistory(
      {
        mediaId: 'kinogo-445',
        url: 'https://kinogo.film/445-vo-vse-tyazhkie.html',
        title: 'Во все тяжкие (1-5 сезон)',
        type: 'series',
      },
      {
        id: 'rezka-45',
        url: 'https://rezka.ac/series/drama/45-breaking-bad.html',
        title: 'Во все тяжкие',
        origTitle: 'Breaking Bad',
        type: 'series',
      }
    ),
    true
  );

  assert.equal(
    matchesMediaHistory(
      {
        mediaId: 'kinogo-810',
        title: 'Смешарики (1-2 сезон) (2004-2012)',
        type: 'cartoons',
      },
      {
        id: '900',
        title: 'Смешарики',
        type: 'animation',
      }
    ),
    true
  );

  assert.equal(
    matchesMediaHistory(
      {
        mediaId: 'kinogo-445',
        title: 'Во все тяжкие (1-5 сезон)',
        type: 'series',
      },
      {
        id: '999',
        title: 'Во все тяжкие',
        type: 'films',
      }
    ),
    false
  );
});

test('v0.30.1 deduplicateWatchHistory collapses multi-episode and cross-mirror duplicates keeping latest episode', () => {
  const deduped = deduplicateWatchHistory([
    {
      id: '45_1_3',
      mediaId: '45',
      title: 'Во все тяжкие',
      origTitle: 'Breaking Bad',
      poster: 'https://img/bb.jpg',
      type: 'series',
      season: 1,
      episode: 3,
      currentTime: 600,
      duration: 2800,
      percent: 21,
      lastWatchedAt: 1000,
    },
    {
      id: 'kinogo-445_2_5',
      mediaId: 'kinogo-445',
      title: 'Во все тяжкие (1-5 сезон)',
      poster: '',
      type: 'series',
      season: 2,
      episode: 5,
      currentTime: 900,
      duration: 2800,
      percent: 32,
      lastWatchedAt: 3000,
    },
    {
      id: '45_5_16',
      mediaId: '45',
      title: 'Во все тяжкие',
      poster: 'https://img/bb.jpg',
      type: 'series',
      season: 5,
      episode: 16,
      currentTime: 1800,
      duration: 3200,
      percent: 56,
      lastWatchedAt: 5000,
    },
    {
      id: '999_0_0',
      mediaId: '999',
      title: 'Космос между нами',
      poster: 'https://img/space.jpg',
      type: 'films',
      currentTime: 100,
      duration: 6000,
      percent: 2,
      lastWatchedAt: 4000,
    },
  ]);

  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].mediaId, '45');
  assert.equal(deduped[0].season, 5);
  assert.equal(deduped[0].episode, 16);
  assert.equal(deduped[0].origTitle, 'Breaking Bad');
  assert.equal(deduped[1].mediaId, '999');
});

test('v0.30.1 AppDatabase deduplicates watch history across episodes, mirrors, and deletes cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdrezka-v0183-'));
  try {
    const db = AppDatabase.createIsolatedForTesting(tmpDir);

    db.saveWatchHistory({
      id: '45_1_3',
      mediaId: '45',
      title: 'Во все тяжкие',
      poster: 'p1',
      type: 'series',
      season: 1,
      episode: 3,
      currentTime: 300,
      duration: 2800,
      percent: 11,
      lastWatchedAt: 1000,
    });

    db.saveWatchHistory({
      id: 'kinogo-445_2_5',
      mediaId: 'kinogo-445',
      title: 'Во все тяжкие (1-5 сезон)',
      poster: 'p2',
      type: 'series',
      season: 2,
      episode: 5,
      currentTime: 900,
      duration: 2800,
      percent: 32,
      lastWatchedAt: 2000,
    });

    db.saveWatchHistory({
      id: '45',
      mediaId: '45',
      title: 'Во все тяжкие',
      poster: 'p1',
      type: 'series',
      season: 5,
      episode: 16,
      currentTime: 1200,
      duration: 3200,
      percent: 38,
      lastWatchedAt: 3000,
    });

    const hist = db.getWatchHistory();
    assert.equal(hist.length, 1);
    assert.equal(hist[0].season, 5);
    assert.equal(hist[0].episode, 16);

    db.deleteWatchHistory(hist[0].id);
    assert.equal(db.getWatchHistory().length, 0);
    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v0.30.1 mergeSyncPayloads collapses duplicate episodes and cross-mirror entries', () => {
  const local = {
    schemaVersion: 1,
    deviceId: 'pc_1',
    deviceName: 'Windows PC',
    platform: 'windows',
    updatedAt: 2000,
    watchHistory: [
      {
        id: '45_1_3',
        mediaId: '45',
        title: 'Во все тяжкие',
        poster: 'p1',
        type: 'series',
        season: 1,
        episode: 3,
        currentTime: 300,
        duration: 2800,
        percent: 11,
        lastWatchedAt: 1000,
      },
    ],
    playbackProgress: {},
    favorites: [],
    deletedFavorites: {},
    deletedHistory: {},
  };

  const remote = {
    schemaVersion: 1,
    deviceId: 'and_1',
    deviceName: 'Android',
    platform: 'android',
    updatedAt: 3000,
    watchHistory: [
      {
        id: 'kinogo-445',
        mediaId: 'kinogo-445',
        title: 'Во все тяжкие (1-5 сезон)',
        poster: 'p2',
        type: 'series',
        season: 5,
        episode: 16,
        currentTime: 1400,
        duration: 3200,
        percent: 44,
        lastWatchedAt: 3000,
      },
    ],
    playbackProgress: {},
    favorites: [],
    deletedFavorites: {},
    deletedHistory: {},
  };

  const { merged, localChanged } = mergeSyncPayloads(local, remote);
  assert.equal(localChanged, true);
  assert.equal(merged.watchHistory.length, 1);
  assert.equal(merged.watchHistory[0].season, 5);
  assert.equal(merged.watchHistory[0].episode, 16);
});
