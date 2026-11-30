const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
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
          getVersion: () => '0.10.2',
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

test('v0.8.0 Local profiles isolate data on Desktop AppDatabase and block sync when localOnly=true', async () => {
  const { AppDatabase, DEFAULT_PROFILE_ID } = loadTs('src/main/database/index.ts');
  const { runDesktopCloudSync, runDesktopGoogleDriveSync } = loadTs('src/main/syncServer.ts');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdrezka-prof-'));
  let db = null;
  try {
    db = AppDatabase.createIsolatedForTesting(tmpDir);
    assert.equal(db.getActiveProfile().id, DEFAULT_PROFILE_ID);
    assert.equal(db.isActiveProfileLocalOnly(), false);

    // Seed default profile with a favorite and a collection
    db.addFavorite({ mediaId: 'main_1', title: 'Main Movie', poster: '', type: 'films', addedAt: 1000 });
    const mainCol = db.createCollection('Main List');
    db.addToCollection({
      collectionId: mainCol.id,
      mediaId: 'main_1',
      title: 'Main Movie',
      poster: '',
      type: 'films',
      addedAt: 1000,
    });

    // Create a local-only profile without sync
    const localProf = db.createProfile({ name: 'Гость', localOnly: true, avatarColor: '#10B981' });
    assert.equal(localProf.localOnly, true);
    assert.equal(localProf.name, 'Гость');

    // Switch into local-only profile -> must start completely isolated
    db.switchProfile(localProf.id);
    assert.equal(db.getActiveProfile().id, localProf.id);
    assert.equal(db.isActiveProfileLocalOnly(), true);
    assert.equal(db.getFavorites().length, 0);
    assert.equal(db.getCollections().length, 0);

    // Add item strictly inside local-only profile
    db.addFavorite({ mediaId: 'local_1', title: 'Offline Movie', poster: '', type: 'films', addedAt: 2000 });
    assert.equal(db.getFavorites().length, 1);

    // Cloud & Google Drive sync must be strictly blocked on local-only profile
    db.saveSettings({
      sync: {
        enabled: true,
        mode: 'gist',
        gistToken: 'ghp_should_not_run',
        googleDrive: { enabled: true, connected: true, accessToken: 'ya29_should_not_run' },
      },
    });
    const st1 = await runDesktopCloudSync(db);
    assert.equal(st1.localOnlyBlocked, true);
    assert.notEqual(st1.state, 'error');
    const st2 = await runDesktopGoogleDriveSync(db);
    assert.equal(st2.localOnlyBlocked, true);

    // Switch back to default -> main data intact, local-only data never leaked
    db.switchProfile(DEFAULT_PROFILE_ID);
    assert.equal(db.getFavorites().length, 1);
    assert.equal(db.getFavorites()[0].mediaId, 'main_1');
    assert.equal(db.getCollections().length, 1);

    // Cannot delete default profile; can delete custom profile
    assert.equal(db.deleteProfile(DEFAULT_PROFILE_ID), false);
    assert.equal(db.deleteProfile(localProf.id), true);
    assert.equal(db.getProfiles().profiles.length, 1);
  } finally {
    try {
      db?.close();
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v0.8.0 LAN HTTP Server blocks /api/sync on localOnly profile and relays /api/audio/* end-to-end', async () => {
  const { AppDatabase } = loadTs('src/main/database/index.ts');
  const { startLanSyncServer, stopLanSyncServer } = loadTs('src/main/syncServer.ts');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdrezka-srv-'));
  let db = null;
  const port = 39472 + Math.floor(Math.random() * 500);
  try {
    db = AppDatabase.createIsolatedForTesting(tmpDir);
    db.saveSettings({
      sync: {
        enabled: true,
        mode: 'lan',
        lanServerEnabled: true,
        lanServerPort: port,
        lanPin: '778899',
      },
    });
    startLanSyncServer(db);
    await new Promise((r) => setTimeout(r, 120));

    // 1. Both PC & Android send presence over HTTP
    const base = `http://127.0.0.1:${port}`;
    const p1 = await fetch(`${base}/api/audio/presence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sync-Pin': '778899' },
      body: JSON.stringify({ role: 'pc', deviceName: 'TestPC' }),
    });
    assert.equal(p1.status, 200);
    const p2 = await fetch(`${base}/api/audio/presence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sync-Pin': '778899' },
      body: JSON.stringify({ role: 'android', deviceName: 'TestAndroid' }),
    });
    assert.equal(p2.status, 200);

    // 2. Start PC -> Android transfer and stream a PCM chunk
    const ctrl = await fetch(`${base}/api/audio/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sync-Pin': '778899' },
      body: JSON.stringify({ direction: 'pc-to-android', title: 'Matrix', role: 'pc' }),
    });
    assert.equal(ctrl.status, 200);

    const pullPromise = fetch(`${base}/api/audio/pull?since=0&role=android&timeout=3000`, {
      headers: { 'X-Sync-Pin': '778899' },
    }).then((r) => r.json());

    await new Promise((r) => setTimeout(r, 40));
    const push = await fetch(`${base}/api/audio/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sync-Pin': '778899' },
      body: JSON.stringify({ direction: 'pc-to-android', sampleRate: 24000, channels: 1, pcmB64: 'AAECAw==', title: 'Matrix' }),
    });
    assert.equal(push.status, 200);

    const pulled = await pullPromise;
    assert.equal(pulled.activeDirection, 'pc-to-android');
    assert.equal(pulled.chunks.length, 1);
    assert.equal(pulled.chunks[0].pcmB64, 'AAECAw==');

    // 3. Switch PC to local-only profile -> /api/sync MUST reject with HTTP 409
    const localProf = db.createProfile({ name: 'Private Local', localOnly: true });
    db.switchProfile(localProf.id);
    db.saveSettings({ sync: { lanPin: '778899', lanServerEnabled: true, lanServerPort: port } });

    const syncRes = await fetch(`${base}/api/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sync-Pin': '778899' },
      body: JSON.stringify({
        schemaVersion: 1,
        deviceId: 'and_1',
        deviceName: 'Android',
        platform: 'android',
        updatedAt: Date.now(),
        watchHistory: [],
        playbackProgress: {},
        favorites: [],
        deletedFavorites: {},
        deletedHistory: {},
      }),
    });
    assert.equal(syncRes.status, 409);
  } finally {
    stopLanSyncServer();
    try {
      db?.close();
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v0.8.0 Android mobileApi supports isolated local profiles without sync', async () => {
  const mem = new Map();
  const prevStorage = global.localStorage;
  global.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };

  try {
    const { createMobileApi } = loadTs('src/mobile/mobileApi.ts');
    const api = createMobileApi();

    await api.addFavorite({ mediaId: 'and_main', title: 'Android Main', poster: '', type: 'films', addedAt: 1000 });
    const created = await api.createProfile({ name: 'Kids Local', localOnly: true });
    assert.equal(created.profile.localOnly, true);

    await api.switchProfile(created.profile.id);
    assert.equal((await api.getFavorites()).length, 0);
    await api.addFavorite({ mediaId: 'and_local', title: 'Cartoon', poster: '', type: 'cartoons', addedAt: 2000 });
    assert.equal((await api.getFavorites()).length, 1);

    // Google Drive auth & sync blocked on local-only profile
    const authRes = await api.startGoogleDriveAuth({ accessToken: 'ya29_test' });
    assert.equal(authRes.ok, false);
    assert.match(authRes.error, /local-only/i);

    const status = await api.syncNow();
    assert.equal(status.localOnlyBlocked, true);

    // Switching back to default restores main Android library
    await api.switchProfile('default');
    const mainFavs = await api.getFavorites();
    assert.equal(mainFavs.length, 1);
    assert.equal(mainFavs[0].mediaId, 'and_main');
  } finally {
    global.localStorage = prevStorage;
  }
});

test('v0.8.0 audioBridge encodes/decodes PCM16 cleanly (with and without Buffer) and handles edge cases', () => {
  const {
    encodeFloat32ToPcm16Base64,
    decodePcm16Base64ToFloat32,
    mixStereoToMono,
    isAudioBufferSilent,
  } = loadTs('src/shared/audioBridge.ts');

  // Empty buffer edge case
  const empty = encodeFloat32ToPcm16Base64(new Float32Array(0), 48000, 24000);
  assert.equal(empty.pcmB64, '');
  assert.equal(decodePcm16Base64ToFloat32('').length, 0);

  // 48kHz sine wave -> 24kHz PCM16 -> Float32 round-trip
  const input = new Float32Array(480);
  for (let i = 0; i < input.length; i++) {
    input[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.7;
  }
  const encoded = encodeFloat32ToPcm16Base64(input, 48000, 24000);
  assert.equal(encoded.sampleRate, 24000);
  assert.equal(encoded.sampleCount, 240);
  const decoded = decodePcm16Base64ToFloat32(encoded.pcmB64);
  assert.equal(decoded.length, 240);
  assert.equal(isAudioBufferSilent(decoded), false);
  // Sample 0 should be ~0, sample 14 (~440Hz quarter-wave at 24kHz) should be close to +0.7
  assert.ok(Math.abs(decoded[0]) < 0.01);
  assert.ok(Math.abs(decoded[14] - input[28]) < 0.03);

  // Android WebView compatibility: works without Node Buffer
  const origBuffer = global.Buffer;
  try {
    global.Buffer = undefined;
    const webEnc = encodeFloat32ToPcm16Base64(input, 48000, 24000);
    const webDec = decodePcm16Base64ToFloat32(webEnc.pcmB64);
    assert.equal(webDec.length, 240);
    assert.ok(Math.abs(webDec[14] - decoded[14]) < 0.001);
  } finally {
    global.Buffer = origBuffer;
  }

  // Stereo to mono mix
  const mono = mixStereoToMono(new Float32Array([1, -1]), new Float32Array([0, 1]));
  assert.deepEqual(Array.from(mono), [0.5, 0]);
});

test('v0.8.0 AudioBridgeHub enforces both-apps-open presence and relays PC->Android & Android->PC chunks', async () => {
  const { AudioBridgeHub } = loadTs('src/main/syncServer.ts');
  const hub = new AudioBridgeHub();
  const t0 = 1_000_000;

  // Only PC is open -> starting transfer must fail with peer_offline
  hub.heartbeat('pc', 'My Windows PC', t0);
  const failStart = hub.setDirection('pc-to-android', 'Dune', t0 + 100);
  assert.equal(failStart.ok, false);
  assert.equal(failStart.error, 'peer_offline');

  // Android opens (foreground or background) and sends presence heartbeat
  hub.heartbeat('android', 'Pixel 9', t0 + 500);
  const okPcToAnd = hub.setDirection('pc-to-android', 'Dune', t0 + 600);
  assert.equal(okPcToAnd.ok, true);
  assert.equal(okPcToAnd.status.activeDirection, 'pc-to-android');

  // Android starts long-poll; PC pushes PCM chunk -> Android resolves immediately with the chunk
  const pullPromise = hub.pull('android', 0, 5000, t0 + 650);
  const pushed = hub.pushChunk(
    { direction: 'pc-to-android', sampleRate: 24000, channels: 1, pcmB64: 'AAAA//8=', title: 'Dune' },
    t0 + 700
  );
  assert.equal(pushed.ok, true);
  const pulled = await pullPromise;
  assert.equal(pulled.chunks.length, 1);
  assert.equal(pulled.chunks[0].pcmB64, 'AAAA//8=');
  assert.equal(pulled.title, 'Dune');

  // Switch direction: Android -> PC audio transfer
  const okAndToPc = hub.setDirection('android-to-pc', 'Breaking Bad', t0 + 800);
  assert.equal(okAndToPc.ok, true);
  const pcPullPromise = hub.pull('pc', pushed.seq, 5000, t0 + 850);
  const pushedFromAnd = hub.pushChunk(
    { direction: 'android-to-pc', sampleRate: 24000, channels: 1, pcmB64: 'AQACAA==', title: 'Breaking Bad' },
    t0 + 900
  );
  assert.equal(pushedFromAnd.ok, true);
  const pcPulled = await pcPullPromise;
  assert.equal(pcPulled.chunks.length, 1);
  assert.equal(pcPulled.chunks[0].pcmB64, 'AQACAA==');

  // If Android goes offline (> 12s without heartbeat), hub auto-stops transfer
  const afterTimeout = hub.getStatus(t0 + 25_000);
  assert.equal(afterTimeout.activeDirection, 'off');
  assert.equal(afterTimeout.androidOnline, false);
});

test('v0.8.0 Google Drive sync links & merges PC + Android data without overwriting and restores after reset', async () => {
  const { syncWithGoogleDrive } = loadTs('src/shared/googleDriveSync.ts');

  // Simulated Google Drive backend storing folders & files by ID
  let driveFolders = new Map();
  let driveFiles = new Map();
  let nextFolderId = 1;
  let nextId = 1;
  let refreshCount = 0;

  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    const method = (opts.method || 'GET').toUpperCase();

    if (u === 'https://oauth2.googleapis.com/token' && method === 'POST') {
      refreshCount += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'ya29_refreshed_token', expires_in: 3600 }),
      };
    }

    if (u.startsWith('https://www.googleapis.com/drive/v3/files?fields=id') && method === 'POST') {
      const id = `gd_folder_${nextFolderId++}`;
      const meta = JSON.parse(String(opts.body || '{}'));
      driveFolders.set(id, meta);
      return { ok: true, status: 200, json: async () => ({ id }) };
    }

    if (u.startsWith('https://www.googleapis.com/drive/v3/files?') && method === 'GET') {
      if (u.includes('vnd.google-apps.folder')) {
        const files = Array.from(driveFolders.entries()).map(([id, meta]) => ({ id, name: meta.name }));
        return { ok: true, status: 200, json: async () => ({ files }) };
      }
      const files = Array.from(driveFiles.entries()).map(([id]) => ({ id, name: 'hdrezka-sync.json' }));
      return { ok: true, status: 200, json: async () => ({ files }) };
    }

    if (u.includes('/drive/v3/files/') && u.includes('alt=media') && method === 'GET') {
      const id = decodeURIComponent(u.split('/drive/v3/files/')[1].split('?')[0]);
      if (!driveFiles.has(id)) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => JSON.parse(driveFiles.get(id)) };
    }

    if (u.includes('/drive/v3/files/') && method === 'GET') {
      const id = decodeURIComponent(u.split('/drive/v3/files/')[1].split('?')[0]);
      if (!driveFolders.has(id)) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ id, trashed: false, mimeType: 'application/vnd.google-apps.folder' }) };
    }

    if (u.includes('/upload/drive/v3/files?uploadType=multipart') && method === 'POST') {
      const parts = String(opts.body).split('\r\n\r\n');
      const mediaJson = parts[2].split('\r\n--')[0];
      const id = `gd_file_${nextId++}`;
      driveFiles.set(id, mediaJson);
      return { ok: true, status: 200, json: async () => ({ id }) };
    }

    if (u.includes('/upload/drive/v3/files/') && method === 'PATCH') {
      const id = decodeURIComponent(u.split('/upload/drive/v3/files/')[1].split('?')[0]);
      if (!driveFiles.has(id)) return { ok: false, status: 404, json: async () => ({}) };
      driveFiles.set(id, String(opts.body));
      return { ok: true, status: 200, json: async () => ({ id }) };
    }

    throw new Error(`Unexpected fetch: ${method} ${u}`);
  };

  // 1. PC syncs first (creates hdrezka-sync.json on Google Drive)
  const pcPayload = {
    schemaVersion: 1,
    deviceId: 'pc_win_1',
    deviceName: 'My Gaming PC',
    platform: 'windows',
    updatedAt: 1000,
    watchHistory: [
      { id: 'm_pc', mediaId: 'm_pc', title: 'Interstellar', poster: '', type: 'films', currentTime: 600, duration: 9000, percent: 7, lastWatchedAt: 1000 },
      { id: 's_shared_1_1', mediaId: 's_shared', title: 'Fallout', poster: '', type: 'series', season: 1, episode: 1, currentTime: 300, duration: 3600, percent: 8, lastWatchedAt: 1000 },
    ],
    playbackProgress: {
      'm_pc:0:0': { currentTime: 600, duration: 9000, updatedAt: 1000 },
      's_shared:1:1': { currentTime: 300, duration: 3600, updatedAt: 1000 },
    },
    favorites: [{ mediaId: 'fav_pc', title: 'Blade Runner', poster: '', type: 'films', addedAt: 1000 }],
    collections: [{ id: 'col_pc', name: 'Sci-Fi PC', createdAt: 1000, updatedAt: 1000 }],
    collectionItems: [{ collectionId: 'col_pc', mediaId: 'fav_pc', title: 'Blade Runner', poster: '', type: 'films', addedAt: 1000 }],
    searchHistory: [{ query: 'interstellar', searchedAt: 1000 }],
    deletedFavorites: {},
    deletedHistory: {},
    deletedCollections: {},
    deletedCollectionItems: {},
  };

  const pcRes = await syncWithGoogleDrive(
    { enabled: true, connected: true, accessToken: 'ya29_pc', accountEmail: 'user@gmail.com' },
    pcPayload,
    mockFetch
  );
  assert.equal(pcRes.fileId, 'gd_file_1');

  // 2. Android syncs with expired token -> auto-refreshes, merges WITHOUT overwriting PC data!
  const androidPayload = {
    schemaVersion: 1,
    deviceId: 'and_phone_1',
    deviceName: 'Samsung S24',
    platform: 'android',
    updatedAt: 2000,
    watchHistory: [
      { id: 'm_and', mediaId: 'm_and', title: 'Oppenheimer', poster: '', type: 'films', currentTime: 1200, duration: 10800, percent: 11, lastWatchedAt: 2000 },
      // Newer timestamp on shared series episode
      { id: 's_shared_1_1', mediaId: 's_shared', title: 'Fallout', poster: '', type: 'series', season: 1, episode: 1, currentTime: 1850, duration: 3600, percent: 51, lastWatchedAt: 2000 },
    ],
    playbackProgress: {
      'm_and:0:0': { currentTime: 1200, duration: 10800, updatedAt: 2000 },
      's_shared:1:1': { currentTime: 1850, duration: 3600, updatedAt: 2000 },
    },
    favorites: [{ mediaId: 'fav_and', title: 'Dune 2', poster: '', type: 'films', addedAt: 2000 }],
    collections: [{ id: 'col_and', name: 'Watch on Flight', createdAt: 2000, updatedAt: 2000 }],
    collectionItems: [{ collectionId: 'col_and', mediaId: 'fav_and', title: 'Dune 2', poster: '', type: 'films', addedAt: 2000 }],
    searchHistory: [{ query: 'dune', searchedAt: 2000 }],
    deletedFavorites: {},
    deletedHistory: {},
    deletedCollections: {},
    deletedCollectionItems: {},
  };

  const andRes = await syncWithGoogleDrive(
    {
      enabled: true,
      connected: true,
      accessToken: 'ya29_expired',
      refreshToken: '1//refresh',
      clientId: 'client_123',
      expiresAt: Date.now() - 5000,
      accountEmail: 'user@gmail.com',
    },
    androidPayload,
    mockFetch
  );
  assert.equal(refreshCount, 1);
  assert.equal(andRes.updatedToken?.accessToken, 'ya29_refreshed_token');
  assert.equal(andRes.localChanged, true);
  assert.equal(andRes.remoteChanged, true);

  // Both PC & Android items MUST coexist without overwriting each other!
  assert.equal(andRes.merged.watchHistory.length, 3);
  assert.ok(andRes.merged.watchHistory.find((h) => h.id === 'm_pc'));
  assert.ok(andRes.merged.watchHistory.find((h) => h.id === 'm_and'));
  assert.equal(andRes.merged.playbackProgress['s_shared:1:1'].currentTime, 1850);
  assert.equal(andRes.merged.favorites.length, 2);
  assert.equal(andRes.merged.collections.length, 2);
  assert.equal(andRes.merged.collectionItems.length, 2);
  assert.equal(andRes.linkedDevices.length, 2);
  assert.ok(andRes.linkedDevices.some((d) => d.platform === 'windows'));
  assert.ok(andRes.linkedDevices.some((d) => d.platform === 'android'));

  // 3. Freshly reset device (empty library) connects to Google Drive -> restores 100% of library!
  const resetDevicePayload = {
    schemaVersion: 1,
    deviceId: 'new_device_after_reset',
    deviceName: 'New PC',
    platform: 'windows',
    updatedAt: 3000,
    watchHistory: [],
    playbackProgress: {},
    favorites: [],
    collections: [],
    collectionItems: [],
    searchHistory: [],
    deletedFavorites: {},
    deletedHistory: {},
    deletedCollections: {},
    deletedCollectionItems: {},
  };

  const restoreRes = await syncWithGoogleDrive(
    { enabled: true, connected: true, accessToken: 'ya29_refreshed_token', accountEmail: 'user@gmail.com' },
    resetDevicePayload,
    mockFetch
  );
  assert.equal(restoreRes.localChanged, true);
  assert.equal(restoreRes.merged.watchHistory.length, 3);
  assert.equal(restoreRes.merged.favorites.length, 2);
  assert.equal(restoreRes.merged.collections.length, 2);
  assert.equal(restoreRes.merged.collectionItems.length, 2);
});

test('v0.8.0 UI wiring: GoogleDriveReminderModal warning, ProfileModal, AudioTransferBanner, backgroundThrottling, Android manifest', () => {
  const reminderSrc = fs.readFileSync(
    path.join(rootDir, 'src/renderer/components/GoogleDriveReminderModal.tsx'),
    'utf8'
  );
  assert.match(reminderSrc, /reminderDismissed:\s*true/);
  assert.match(reminderSrc, /showGlobalNotice/);
  assert.match(reminderSrc, /dismissedWarningMsg/);
  assert.match(reminderSrc, /sendOsWarningNotification/);

  const appSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/App.tsx'), 'utf8');
  assert.match(appSrc, /<ProfileModal\s*\/>/);
  assert.match(appSrc, /<GoogleDriveReminderModal\s*\/>/);
  assert.match(appSrc, /<AudioTransferBanner\s*\/>/);
  assert.match(appSrc, /useAudioBridgeStore/);

  const windowSrc = fs.readFileSync(path.join(rootDir, 'src/main/window.ts'), 'utf8');
  assert.match(windowSrc, /backgroundThrottling:\s*false/);

  const manifestSrc = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  );
  assert.match(manifestSrc, /android\.permission\.WAKE_LOCK/);
  assert.match(manifestSrc, /android\.permission\.ACCESS_WIFI_STATE/);
  assert.match(manifestSrc, /android\.permission\.FOREGROUND_SERVICE"/);
  assert.match(manifestSrc, /android\.permission\.FOREGROUND_SERVICE_MEDIA_PLAYBACK/);
  assert.match(manifestSrc, /android:name="\.AudioKeepAliveService"/);
  assert.match(manifestSrc, /android:foregroundServiceType="mediaPlayback"/);

  const mainActSrc = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/MainActivity.java'),
    'utf8'
  );
  assert.match(mainActSrc, /registerPlugin\(AudioKeepAlivePlugin\.class\)/);

  const fgsSrc = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/AudioKeepAliveService.java'),
    'utf8'
  );
  assert.match(fgsSrc, /FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK/);
  assert.match(fgsSrc, /PARTIAL_WAKE_LOCK/);
  assert.match(fgsSrc, /WifiLock/);

  const pluginSrc = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/AudioKeepAlivePlugin.java'),
    'utf8'
  );
  assert.match(pluginSrc, /@CapacitorPlugin\(name = "AudioKeepAlive"\)/);
  assert.match(pluginSrc, /startForegroundService/);

  const playerSrc = fs.readFileSync(
    path.join(rootDir, 'src/renderer/components/VideoPlayer.tsx'),
    'utf8'
  );
  assert.match(playerSrc, /startTransferFromVideo/);
  assert.match(playerSrc, /useAudioBridgeStore/);
  assert.match(playerSrc, /updateActiveTitle/);

  const colSrc = fs.readFileSync(
    path.join(rootDir, 'src/renderer/pages/CollectionsPage.tsx'),
    'utf8'
  );
  assert.match(colSrc, /activeProfileId/);
  assert.match(colSrc, /libraryRevision/);

  const bridgeStoreSrc = fs.readFileSync(
    path.join(rootDir, 'src/renderer/stores/useAudioBridgeStore.ts'),
    'utf8'
  );
  assert.match(bridgeStoreSrc, /isAudioBufferSilent/);
  assert.match(bridgeStoreSrc, /transfer_stopped/);
  assert.match(bridgeStoreSrc, /consecutiveHeartbeatErrors/);
});

test('v0.8.0 regression: AudioBridgeHub rejects late chunks after stop, recovers from seq reset, and honors AbortSignal', async () => {
  const { AudioBridgeHub } = loadTs('src/main/syncServer.ts');
  const hub = new AudioBridgeHub();
  const t0 = 2_000_000;

  hub.heartbeat('pc', 'WinPC', t0);
  hub.heartbeat('android', 'Pixel', t0 + 10);
  assert.equal(hub.setDirection('pc-to-android', 'Inception', t0 + 20).ok, true);
  assert.equal(
    hub.pushChunk({ direction: 'pc-to-android', sampleRate: 24000, pcmB64: 'AAAA' }, t0 + 30).ok,
    true
  );

  // Receiver clicks Stop while both peers remain online
  assert.equal(hub.setDirection('off', undefined, t0 + 40).ok, true);

  // Late / in-flight chunk from sender MUST NOT re-enable the stopped transfer
  const latePush = hub.pushChunk(
    { direction: 'pc-to-android', sampleRate: 24000, pcmB64: 'BBBB' },
    t0 + 50
  );
  assert.equal(latePush.ok, false);
  assert.equal(latePush.error, 'transfer_stopped');
  assert.equal(hub.getStatus(t0 + 60).activeDirection, 'off');

  // Fresh hub (simulating PC restart with seq=1) must serve chunk to client holding stale since=500
  const restartedHub = new AudioBridgeHub();
  restartedHub.heartbeat('pc', 'WinPC', t0);
  restartedHub.heartbeat('android', 'Pixel', t0 + 10);
  restartedHub.setDirection('pc-to-android', 'Dune', t0 + 20);
  restartedHub.pushChunk({ direction: 'pc-to-android', sampleRate: 24000, pcmB64: 'CCCC' }, t0 + 30);

  const staleSincePull = await restartedHub.pull('android', 500, 1000, t0 + 40);
  assert.equal(staleSincePull.chunks.length, 1);
  assert.equal(staleSincePull.chunks[0].pcmB64, 'CCCC');

  // Aborted long-poll cleans up immediately
  const ac = new AbortController();
  const abortPull = restartedHub.pull('android', 1, 5000, t0 + 50, ac.signal);
  ac.abort();
  const abortedResp = await abortPull;
  assert.equal(abortedResp.chunks.length, 0);
});

test('v0.8.0 regression: Google Drive retries after mid-sync HTTP 401 refresh and rolls back invalid token on Android', async () => {
  const { syncWithGoogleDrive } = loadTs('src/shared/googleDriveSync.ts');

  let refreshed = false;
  let driveCalls = 0;
  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    const auth = opts.headers?.Authorization || '';
    if (u === 'https://oauth2.googleapis.com/token') {
      refreshed = true;
      return { ok: true, status: 200, json: async () => ({ access_token: 'ya29_fresh', expires_in: 3600 }) };
    }
    driveCalls += 1;
    // Simulate early server-side revocation of non-expired token
    if (auth === 'Bearer ya29_revoked_early') {
      return { ok: false, status: 401, json: async () => ({ error: 'invalid_token' }) };
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/files?') && opts.method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ id: 'gd_folder_1' }) };
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/files?')) {
      return { ok: true, status: 200, json: async () => ({ files: [] }) };
    }
    if (u.includes('/upload/drive/v3/files?uploadType=multipart')) {
      return { ok: true, status: 200, json: async () => ({ id: 'gd_retry_1' }) };
    }
    throw new Error(`Unexpected ${u}`);
  };

  const res = await syncWithGoogleDrive(
    {
      enabled: true,
      connected: true,
      accessToken: 'ya29_revoked_early',
      refreshToken: '1//rt',
      clientId: 'cid',
      expiresAt: Date.now() + 3_600_000, // looks valid locally, fails with 401 remotely
    },
    {
      schemaVersion: 1,
      deviceId: 'pc_1',
      deviceName: 'PC',
      platform: 'windows',
      updatedAt: 1000,
      watchHistory: [],
      playbackProgress: {},
      favorites: [],
      deletedFavorites: {},
      deletedHistory: {},
    },
    mockFetch
  );
  assert.equal(refreshed, true);
  assert.equal(res.updatedToken?.accessToken, 'ya29_fresh');
  assert.equal(res.fileId, 'gd_retry_1');
  assert.ok(driveCalls >= 2);

  // Android mobileApi: invalid access token MUST roll back connected=false
  const mem = new Map();
  const prevStorage = global.localStorage;
  const prevFetch = global.fetch;
  global.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  global.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
  try {
    const { createMobileApi } = loadTs('src/mobile/mobileApi.ts');
    const api = createMobileApi();
    const authRes = await api.startGoogleDriveAuth({ accessToken: 'ya29_bad_token' });
    assert.equal(authRes.ok, false);
    const settingsAfter = await api.getSettings();
    assert.equal(settingsAfter.sync.googleDrive.connected, false);
    assert.equal(settingsAfter.sync.googleDrive.accessToken, '');
  } finally {
    global.localStorage = prevStorage;
    global.fetch = prevFetch;
  }
});

test('v0.8.0 regression: mergeSyncPayloads persists linkedDevices on equal libraries, guards mode=gdrive, and aborts mid-flight sync on profile switch', async () => {
  const { mergeSyncPayloads, syncWithRemote } = loadTs('src/shared/sync.ts');
  const { AppDatabase } = loadTs('src/main/database/index.ts');
  const { runDesktopGoogleDriveSync } = loadTs('src/main/syncServer.ts');

  // 1. Equal empty libraries from PC & Android must still mark localChanged=true so linkedDevices persists
  const pcEmpty = {
    schemaVersion: 1,
    deviceId: 'pc_1',
    deviceName: 'PC',
    platform: 'windows',
    updatedAt: 1000,
    watchHistory: [],
    playbackProgress: {},
    favorites: [],
    deletedFavorites: {},
    deletedHistory: {},
  };
  const andEmpty = {
    schemaVersion: 1,
    deviceId: 'and_1',
    deviceName: 'Android Phone',
    platform: 'android',
    updatedAt: 1100,
    watchHistory: [],
    playbackProgress: {},
    favorites: [],
    deletedFavorites: {},
    deletedHistory: {},
  };
  const merged = mergeSyncPayloads(pcEmpty, andEmpty);
  assert.equal(merged.localChanged, true);
  assert.equal(merged.remoteChanged, true);
  assert.ok(merged.merged.linkedDevices.and_1);
  assert.ok(merged.merged.linkedDevices.pc_1);

  // 2. syncWithRemote with mode='gdrive' must NOT fall through to custom HTTP error
  const gdNoop = await syncWithRemote({ enabled: true, mode: 'gdrive' }, pcEmpty);
  assert.equal(gdNoop.localChanged, false);

  // 3. Profile switch during in-flight Google Drive sync MUST NOT write main profile data into local-only profile
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdrezka-race-'));
  let db = null;
  const prevFetch = global.fetch;
  try {
    db = AppDatabase.createIsolatedForTesting(tmpDir);
    const localProf = db.createProfile({ name: 'Isolated', localOnly: true });
    db.saveSettings({
      sync: {
        googleDrive: {
          enabled: true,
          connected: true,
          accessToken: 'ya29_valid',
          fileId: 'gd_race_1',
        },
      },
    });

    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('alt=media')) {
        // Simulate user switching to local-only profile while network request is in flight!
        db.switchProfile(localProf.id);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ...andEmpty,
            favorites: [{ mediaId: 'cloud_leak_test', title: 'Should Not Leak', poster: '', type: 'films', addedAt: 5000 }],
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ id: 'gd_race_1' }) };
    };

    await runDesktopGoogleDriveSync(db);

    // Local-only profile MUST remain completely empty and uncontaminated!
    assert.equal(db.getActiveProfile().id, localProf.id);
    assert.equal(db.getFavorites().length, 0);
    assert.equal(db.getSettings().sync.googleDrive.connected, false);
  } finally {
    global.fetch = prevFetch;
    try {
      db?.close();
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v0.8.0 Android AudioKeepAlive foreground service lifecycle wired to useAudioBridgeStore', async () => {
  const prevWindow = global.window;
  const prevFetch = global.fetch;

  const calls = [];
  let failNextStart = true;

  global.window = {
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        AudioKeepAlive: {
          start: async (opts) => {
            calls.push({ op: 'start', ...opts });
            if (failNextStart) {
              failNextStart = false;
              return { ok: false, error: 'ForegroundServiceStartNotAllowedException' };
            }
            return { ok: true };
          },
          update: async (opts) => {
            calls.push({ op: 'update', ...opts });
            return { ok: true };
          },
          stop: async () => {
            calls.push({ op: 'stop' });
            return { ok: true };
          },
        },
      },
    },
    AudioContext: class {
      constructor() {
        this.state = 'running';
        this.sampleRate = 48000;
        this.destination = {};
      }
      resume() {
        return Promise.resolve();
      }
      createMediaElementSource() {
        return { connect: () => {} };
      }
      createGain() {
        return { gain: { value: 1 }, connect: () => {} };
      }
      createScriptProcessor() {
        return { connect: () => {}, onaudioprocess: null };
      }
    },
    api: {
      getAudioBridgeInfo: async () => ({
        role: 'android',
        baseUrl: 'http://192.168.1.10:47821',
        pin: '123456',
        deviceName: 'Pixel Test',
        lanServerRunning: true,
      }),
    },
  };

  global.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/api/audio/control')) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  try {
    const { useAudioBridgeStore } = loadTs('src/renderer/stores/useAudioBridgeStore.ts');
    const fakeVideo = {};

    // 1. First start returns ok:false (simulated Android 12+ background start denial) -> resets internal flag
    const r1 = await useAudioBridgeStore.getState().startTransferFromVideo(fakeVideo, 'Matrix');
    assert.equal(r1.ok, true);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].op, 'start');
    assert.equal(calls[0].title, 'Matrix');
    assert.match(calls[0].text, /Android -> PC/);

    // 2. Title update retries start() cleanly because previous start returned ok:false
    useAudioBridgeStore.getState().updateActiveTitle('Matrix Reloaded');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls.length, 2);
    assert.equal(calls[1].op, 'start');
    assert.equal(calls[1].title, 'Matrix Reloaded');

    // 3. Subsequent title update calls update(), not start()
    useAudioBridgeStore.getState().updateActiveTitle('Matrix Revolutions');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls.length, 3);
    assert.equal(calls[2].op, 'update');
    assert.equal(calls[2].title, 'Matrix Revolutions');

    // 4. Stopping transfer stops native foreground service
    await useAudioBridgeStore.getState().stopTransfer();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls.length, 4);
    assert.equal(calls[3].op, 'stop');
  } finally {
    global.window = prevWindow;
    global.fetch = prevFetch;
  }
});

test('v0.8.1 regression: AppDatabase persists stable sync PIN/deviceId on first read, deduplicates concurrent Drive syncs, and does not resurrect disconnected Drive', async () => {
  const { AppDatabase } = loadTs('src/main/database/index.ts');
  const { runDesktopGoogleDriveSync, getDesktopSyncStatus } = loadTs('src/main/syncServer.ts');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hdrezka-v081-'));
  let db = null;
  const prevFetch = global.fetch;
  try {
    db = AppDatabase.createIsolatedForTesting(tmpDir);

    // 1. Fresh DB: repeated getSettings() MUST return the exact same lanPin and deviceId
    const s1 = db.getSettings();
    const s2 = db.getSettings();
    assert.ok(s1.sync.lanPin && s1.sync.lanPin.length >= 6);
    assert.ok(s1.sync.deviceId);
    assert.equal(s1.sync.lanPin, s2.sync.lanPin);
    assert.equal(s1.sync.deviceId, s2.sync.deviceId);

    // 2. Concurrent Google Drive syncs MUST serialize so only 1 hdrezka-sync.json file is created
    db.saveSettings({
      sync: {
        googleDrive: {
          enabled: true,
          connected: true,
          accessToken: 'ya29_concurrent_test',
          refreshToken: '1//rt_test',
          fileId: '',
        },
      },
    });
    // Also verify status reports connected=true when refreshToken exists even if accessToken is empty
    const stWithRefresh = getDesktopSyncStatus(db);
    assert.equal(stWithRefresh.googleDrive.connected, true);

    let multipartCreates = 0;
    let disconnectDuringFetch = false;
    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      await new Promise((r) => setTimeout(r, 35));
      if (disconnectDuringFetch) {
        disconnectDuringFetch = false;
        const cur = db.getSettings();
        db.saveSettings({
          sync: {
            ...cur.sync,
            googleDrive: {
              ...cur.sync.googleDrive,
              enabled: false,
              connected: false,
              accessToken: '',
              refreshToken: '',
              fileId: '',
            },
          },
        });
      }
      if (u.includes('uploadType=multipart')) {
        multipartCreates += 1;
        return { ok: true, status: 200, json: async () => ({ id: `gd_file_${multipartCreates}` }) };
      }
      if (u.includes('/drive/v3/files?') && (!opts.method || opts.method === 'GET')) {
        return { ok: true, status: 200, json: async () => ({ files: [] }) };
      }
      return { ok: true, status: 200, json: async () => ({ id: 'gd_folder_or_file_1' }) };
    };

    await Promise.all([runDesktopGoogleDriveSync(db), runDesktopGoogleDriveSync(db)]);
    assert.equal(multipartCreates, 1);

    // 3. Disconnecting Google Drive while sync is in flight MUST NOT resurrect connected=true or old token
    db.saveSettings({
      sync: {
        googleDrive: {
          enabled: true,
          connected: true,
          accessToken: 'ya29_should_stay_disconnected',
          fileId: '',
        },
      },
    });
    disconnectDuringFetch = true;
    await runDesktopGoogleDriveSync(db);
    const afterDisconnect = db.getSettings().sync.googleDrive;
    assert.equal(afterDisconnect.connected, false);
    assert.equal(afterDisconnect.accessToken, '');
  } finally {
    global.fetch = prevFetch;
    try {
      db?.close();
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v0.8.1 regression: Android AudioKeepAlive updates in-place without background startService and backs off after denial until foreground', async () => {
  const pluginSrc = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/AudioKeepAlivePlugin.java'),
    'utf8'
  );
  assert.match(pluginSrc, /updateNotificationInPlace/);
  assert.doesNotMatch(pluginSrc, /ctx\.startService\(/);

  const serviceSrc = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/AudioKeepAliveService.java'),
    'utf8'
  );
  assert.match(serviceSrc, /updateNotificationInPlace/);
  assert.match(serviceSrc, /catch\s*\(Exception\s+e\)\s*\{\s*stopAndCleanup\(\);/);

  const prevWindow = global.window;
  const prevFetch = global.fetch;
  const prevDocument = global.document;

  let startCalls = 0;
  let visListener = null;
  let visState = 'hidden';

  global.document = {
    get visibilityState() {
      return visState;
    },
    addEventListener: (ev, cb) => {
      if (ev === 'visibilitychange') visListener = cb;
    },
    removeEventListener: (ev, cb) => {
      if (ev === 'visibilitychange' && visListener === cb) visListener = null;
    },
  };

  global.window = {
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        AudioKeepAlive: {
          start: async () => {
            startCalls += 1;
            if (visState === 'hidden') {
              return { ok: false, error: 'ForegroundServiceStartNotAllowedException' };
            }
            return { ok: true };
          },
          update: async () => ({ ok: true }),
          stop: async () => ({ ok: true }),
        },
      },
    },
    AudioContext: class {
      constructor() {
        this.state = 'running';
        this.currentTime = 0;
        this.destination = {};
      }
      createGain() {
        return { gain: { value: 1 }, connect: () => {} };
      }
      createBuffer(ch, len, sr) {
        return { duration: len / sr, getChannelData: () => new Float32Array(len) };
      }
      createBufferSource() {
        return { buffer: null, connect: () => {}, start: () => {} };
      }
      resume() {
        return Promise.resolve();
      }
    },
    api: {
      getAudioBridgeInfo: async () => ({
        role: 'android',
        baseUrl: 'http://192.168.1.5:38472',
        pin: '111111',
        deviceName: 'Android',
        lanServerRunning: true,
      }),
    },
  };

  let seq = 0;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/audio/presence')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          pcOnline: true,
          androidOnline: true,
          activeDirection: 'pc-to-android',
          title: 'Dune',
          streamSeq: seq,
        }),
      };
    }
    if (u.includes('/api/audio/pull')) {
      await new Promise((r) => setTimeout(r, 25));
      seq += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          activeDirection: 'pc-to-android',
          peerOnline: true,
          peerName: 'PC',
          title: 'Dune',
          streamSeq: seq,
          chunks: [
            {
              seq,
              direction: 'pc-to-android',
              sampleRate: 24000,
              channels: 1,
              pcmB64: 'AAAA//8=',
              ts: Date.now(),
            },
          ],
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  try {
    const { useAudioBridgeStore } = loadTs('src/renderer/stores/useAudioBridgeStore.ts');
    await useAudioBridgeStore.getState().refreshConfig();
    useAudioBridgeStore.getState().startService();

    // Multiple audio chunks arrive while hidden -> start() must NOT be spammed (only 1 attempt during cooldown)
    await new Promise((r) => setTimeout(r, 220));
    assert.equal(startCalls, 1);

    // User brings app back to foreground -> visibilitychange immediately retries and succeeds!
    visState = 'visible';
    assert.ok(typeof visListener === 'function');
    visListener();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(startCalls, 2);

    useAudioBridgeStore.getState().stopService();
  } finally {
    global.window = prevWindow;
    global.fetch = prevFetch;
    global.document = prevDocument;
  }
});
