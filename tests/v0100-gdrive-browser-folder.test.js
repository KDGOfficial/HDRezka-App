const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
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
  const fn = new Function('require', 'module', 'exports', '__dirname', '__filename', res.outputFiles[0].text);
  fn(require, mod, mod.exports, path.dirname(fullPath), fullPath);
  return mod.exports;
}

test('v0.10.0 syncWithGoogleDrive creates HDREZKA folder, stores hdrezka-sync.json inside it, and migrates legacy root file', async () => {
  const { syncWithGoogleDrive, GDRIVE_FOLDER_NAME, GDRIVE_FOLDER_MIME, GDRIVE_BACKUP_FILENAME } = loadTs(
    'src/shared/googleDriveSync.ts'
  );

  const requests = [];
  let createdMetadata = null;
  let folderCreatedBody = null;

  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    const method = (opts.method || 'GET').toUpperCase();
    requests.push({ url: u, method });

    // Folder search -> empty initially
    if (method === 'GET' && u.includes('/drive/v3/files?') && u.includes('vnd.google-apps.folder')) {
      return { ok: true, status: 200, json: async () => ({ files: [] }) };
    }
    // Folder create
    if (method === 'POST' && u.startsWith('https://www.googleapis.com/drive/v3/files?fields=id')) {
      folderCreatedBody = JSON.parse(opts.body);
      return { ok: true, status: 200, json: async () => ({ id: 'folder_hdrezka_1' }) };
    }
    // Backup search inside folder or global -> empty initially
    if (method === 'GET' && u.includes('/drive/v3/files?')) {
      return { ok: true, status: 200, json: async () => ({ files: [] }) };
    }
    // Multipart file upload
    if (method === 'POST' && u.includes('/upload/drive/v3/files?uploadType=multipart')) {
      const bodyStr = String(opts.body || '');
      const jsonMatch = bodyStr.match(/\{[\s\S]*?"name":\s*"hdrezka-sync\.json"[\s\S]*?\}/);
      if (jsonMatch) createdMetadata = JSON.parse(jsonMatch[0]);
      return { ok: true, status: 200, json: async () => ({ id: 'file_sync_1' }) };
    }
    throw new Error(`Unexpected call: ${method} ${u}`);
  };

  const localPayload = {
    schemaVersion: 1,
    deviceId: 'pc_1',
    deviceName: 'Windows PC',
    platform: 'windows',
    updatedAt: 1000,
    watchHistory: [],
    playbackProgress: {},
    favorites: [],
    deletedFavorites: {},
    deletedHistory: {},
  };

  const res = await syncWithGoogleDrive(
    { enabled: true, connected: true, accessToken: 'ya29_test_token', expiresAt: Date.now() + 3_600_000 },
    localPayload,
    mockFetch
  );

  assert.equal(folderCreatedBody.name, GDRIVE_FOLDER_NAME);
  assert.equal(folderCreatedBody.mimeType, GDRIVE_FOLDER_MIME);
  assert.equal(res.folderId, 'folder_hdrezka_1');
  assert.equal(res.fileId, 'file_sync_1');
  assert.equal(createdMetadata.name, GDRIVE_BACKUP_FILENAME);
  assert.deepEqual(createdMetadata.parents, ['folder_hdrezka_1']);

  // Second run: legacy root file found outside folder -> moved into HDREZKA folder via addParents
  let movedUrl = '';
  const legacyFetch = async (url, opts = {}) => {
    const u = String(url);
    const method = (opts.method || 'GET').toUpperCase();
    if (method === 'GET' && u.includes('/drive/v3/files/folder_hdrezka_1?')) {
      return { ok: true, status: 200, json: async () => ({ id: 'folder_hdrezka_1', trashed: false, mimeType: GDRIVE_FOLDER_MIME }) };
    }
    if (method === 'GET' && u.includes('in%20parents')) {
      return { ok: true, status: 200, json: async () => ({ files: [] }) };
    }
    if (method === 'GET' && u.includes('/drive/v3/files?')) {
      return { ok: true, status: 200, json: async () => ({ files: [{ id: 'legacy_root_file' }] }) };
    }
    if (method === 'GET' && u.includes('/drive/v3/files/legacy_root_file?alt=media')) {
      return { ok: true, status: 200, json: async () => ({ ...localPayload, deviceId: 'and_1', deviceName: 'Android', platform: 'android' }) };
    }
    if (method === 'PATCH' && u.includes('/drive/v3/files/legacy_root_file?addParents=folder_hdrezka_1')) {
      movedUrl = u;
      return { ok: true, status: 200, json: async () => ({ id: 'legacy_root_file' }) };
    }
    if (method === 'PATCH' && u.includes('/upload/drive/v3/files/legacy_root_file?uploadType=media')) {
      return { ok: true, status: 200, json: async () => ({ id: 'legacy_root_file' }) };
    }
    throw new Error(`Unexpected legacy call: ${method} ${u}`);
  };

  const res2 = await syncWithGoogleDrive(
    { enabled: true, connected: true, accessToken: 'ya29_test_token', folderId: 'folder_hdrezka_1', expiresAt: Date.now() + 3_600_000 },
    localPayload,
    legacyFetch
  );
  assert.match(movedUrl, /addParents=folder_hdrezka_1/);
  assert.equal(res2.fileId, 'legacy_root_file');
  assert.equal(res2.folderId, 'folder_hdrezka_1');
});

test('v0.10.0 Android mobileApi startGoogleDriveAuth completes 1-click default-browser PKCE OAuth and creates HDREZKA folder', async () => {
  const mem = new Map();
  const prevStorage = global.localStorage;
  const prevWindow = global.window;
  const prevFetch = global.fetch;

  let capturedAuthParams = null;

  global.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };

  global.window = {
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        GoogleOAuth: {
          authorize: async (params) => {
            capturedAuthParams = params;
            return {
              ok: true,
              code: 'auth_code_123',
              state: params.state,
              redirectUri: 'http://127.0.0.1:49152/oauth/callback',
            };
          },
        },
      },
    },
  };

  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    const method = (opts.method || 'GET').toUpperCase();
    if (u === 'https://oauth2.googleapis.com/token') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'ya29_and_oauth', refresh_token: '1//rt_and', expires_in: 3600 }),
      };
    }
    if (u === 'https://www.googleapis.com/oauth2/v2/userinfo') {
      return { ok: true, status: 200, json: async () => ({ email: 'viewer@gmail.com' }) };
    }
    if (method === 'GET' && u.includes('/drive/v3/files?')) {
      return { ok: true, status: 200, json: async () => ({ files: [] }) };
    }
    if (method === 'POST' && u.startsWith('https://www.googleapis.com/drive/v3/files?fields=id')) {
      return { ok: true, status: 200, json: async () => ({ id: 'and_folder_1' }) };
    }
    if (method === 'POST' && u.includes('/upload/drive/v3/files?uploadType=multipart')) {
      return { ok: true, status: 200, json: async () => ({ id: 'and_file_1' }) };
    }
    throw new Error(`Unexpected fetch: ${method} ${u}`);
  };

  try {
    const { createMobileApi } = loadTs('src/mobile/mobileApi.ts');
    const api = createMobileApi();
    const res = await api.startGoogleDriveAuth({ clientId: 'test-client-id.apps.googleusercontent.com' });

    assert.equal(res.ok, true);
    assert.equal(res.email, 'viewer@gmail.com');
    assert.ok(capturedAuthParams.codeChallenge);
    assert.match(capturedAuthParams.scopes, /drive\.file/);
    assert.match(capturedAuthParams.scopes, /userinfo\.email/);

    const settings = await api.getSettings();
    assert.equal(settings.sync.googleDrive.connected, true);
    assert.equal(settings.sync.googleDrive.folderId, 'and_folder_1');
    assert.equal(settings.sync.googleDrive.fileId, 'and_file_1');
    assert.equal(settings.sync.googleDrive.refreshToken, '1//rt_and');
  } finally {
    global.localStorage = prevStorage;
    global.window = prevWindow;
    global.fetch = prevFetch;
  }
});

test('v0.10.0 1-click Google Drive default-browser OAuth, Android plugin, build secrets, and UI wiring are in place', () => {
  const { buildGoogleOAuthUrl } = loadTs('src/shared/googleDriveSync.ts');
  const authUrl = new URL(
    buildGoogleOAuthUrl({
      clientId: 'cid-123.apps.googleusercontent.com',
      redirectUri: 'http://127.0.0.1:55555/oauth/callback',
      codeChallenge: 'challenge_abc',
      state: 'state_xyz',
    })
  );
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authUrl.searchParams.get('access_type'), 'offline');
  assert.equal(authUrl.searchParams.get('prompt'), 'consent');
  assert.match(authUrl.searchParams.get('scope'), /drive\.file/);

  const pluginJava = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/GoogleOAuthPlugin.java'),
    'utf8'
  );
  assert.match(pluginJava, /@CapacitorPlugin\(name = "GoogleOAuth"\)/);
  assert.match(pluginJava, /Intent\.ACTION_VIEW/);
  assert.match(pluginJava, /ServerSocket/);
  assert.match(pluginJava, /com\.hdrezka\.app:\/oauth2redirect/);

  const mainAct = fs.readFileSync(
    path.join(rootDir, 'android/app/src/main/java/com/hdrezka/app/MainActivity.java'),
    'utf8'
  );
  assert.match(mainAct, /registerPlugin\(GoogleOAuthPlugin\.class\)/);

  const manifest = fs.readFileSync(path.join(rootDir, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android:scheme="com\.hdrezka\.app"/);
  assert.match(manifest, /android:path="\/oauth2redirect"/);

  const syncCard = fs.readFileSync(path.join(rootDir, 'src/renderer/components/SyncSettingsCard.tsx'), 'utf8');
  assert.match(syncCard, /handleConnectGDriveBrowser/);
  assert.match(syncCard, /t\.gdrive\.browserAuthHint/);
  assert.match(syncCard, /t\.gdrive\.folderLabel/);

  const reminderModal = fs.readFileSync(
    path.join(rootDir, 'src/renderer/components/GoogleDriveReminderModal.tsx'),
    'utf8'
  );
  assert.match(reminderModal, /startGoogleDriveAuth/);

  const buildElectron = fs.readFileSync(path.join(rootDir, 'scripts/build-electron.js'), 'utf8');
  assert.match(buildElectron, /__BUILD_GOOGLE_DRIVE_CLIENT_ID__/);

  const viteCfg = fs.readFileSync(path.join(rootDir, 'vite.config.ts'), 'utf8');
  assert.match(viteCfg, /__BUILD_GOOGLE_DRIVE_CLIENT_ID__/);
  assert.match(viteCfg, /__BUILD_GOOGLE_DRIVE_ANDROID_CLIENT_ID__/);

  const mainWorkflow = fs.readFileSync(path.join(rootDir, '.github/workflows/release.yml'), 'utf8');
  assert.match(mainWorkflow, /GOOGLE_DRIVE_CLIENT_ID/);

  const androidWorkflow = fs.readFileSync(path.join(rootDir, '.github/workflows/release-android.yml'), 'utf8');
  assert.match(androidWorkflow, /GOOGLE_DRIVE_CLIENT_ID/);
});
