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
  const fn = new Function('exports', 'require', 'module', res.outputFiles[0].text);
  fn(mod.exports, require, mod);
  return mod.exports;
}

const constants = loadTs('src/shared/constants/index.ts');

test('shouldStripExternalScriptCache blocks disk caching for remote JS/HTML while keeping local/images cached', () => {
  const { shouldStripExternalScriptCache } = constants;

  // Remote JS & frames must never be written to Chromium Cache_Data (prevents JS:Trojan.Cryxos AV hits)
  assert.equal(shouldStripExternalScriptCache('https://cdn.example.com/popunder.js', 'script', 'application/javascript'), true);
  assert.equal(shouldStripExternalScriptCache('https://mirror.site/assets/app.mjs', 'other', ''), true);
  assert.equal(shouldStripExternalScriptCache('https://mirror.site/embed', 'subFrame', 'text/html'), true);
  assert.equal(shouldStripExternalScriptCache('https://mirror.site/bundle', 'xhr', 'text/javascript; charset=utf-8'), true);
  assert.equal(shouldStripExternalScriptCache('https://ad.cdn/payload', 'xhr', 'text/plain'), true);
  assert.equal(shouldStripExternalScriptCache('https://ad.cdn/p.php', 'other', 'application/octet-stream'), true);

  // Local dev/file URLs and remote poster images stay cacheable
  assert.equal(shouldStripExternalScriptCache('http://localhost:5173/main.js', 'script', 'application/javascript'), false);
  assert.equal(shouldStripExternalScriptCache('http://127.0.0.1:5173/main.js', 'script', 'application/javascript'), false);
  assert.equal(shouldStripExternalScriptCache('file:///C:/app/index.html', 'mainFrame', 'text/html'), false);
  assert.equal(shouldStripExternalScriptCache('https://kinobase.org/posters/123.jpg', 'image', 'image/jpeg'), false);
  assert.equal(shouldStripExternalScriptCache('https://kinobase.org/posters/123.webp', 'other', 'image/webp'), false);
  assert.equal(shouldStripExternalScriptCache('https://cdn.site/video/seg1.ts', 'media', 'video/mp2t'), false);
  assert.equal(shouldStripExternalScriptCache('', 'script', ''), false);
});

test('selectUpdateAsset picks Portable .exe for Portable runtime and Setup .exe for installed runtime', () => {
  const ipcSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/ipc/index.ts'), 'utf8');
  assert.match(ipcSrc, /PORTABLE_EXECUTABLE_FILE/);
  assert.match(ipcSrc, /export function selectUpdateAsset/);
  assert.match(ipcSrc, /export function runPendingUpdateOnExit/);

  const res = esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, '../src/main/ipc/index.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', 'sql.js', 'cheerio'],
  });
  const fakeRequire = (id) => {
    if (id === 'electron') {
      return {
        ipcMain: { handle: () => {} },
        app: {
          name: 'hdrezka-desktop',
          setAppUserModelId: () => {},
          disableHardwareAcceleration: () => {},
          commandLine: { appendSwitch: () => {} },
          requestSingleInstanceLock: () => false,
          quit: () => {},
          on: () => {},
        },
        BrowserWindow: class {},
        shell: {},
        session: {},
        net: {},
        webContents: {},
        webFrameMain: {},
      };
    }
    return require(id);
  };
  const mod = { exports: {} };
  new Function('exports', 'require', 'module', res.outputFiles[0].text)(mod.exports, fakeRequire, mod);

  const assets = [
    { name: 'HDREZKA-NoSAC-0.0.78.zip', browser_download_url: 'https://example/nosac.zip' },
    { name: 'HDREZKA-Portable-0.0.78.exe', browser_download_url: 'https://example/portable.exe' },
    { name: 'HDREZKA-Setup-0.0.78.exe', browser_download_url: 'https://example/setup.exe' },
  ];

  assert.equal(mod.exports.selectUpdateAsset(assets, true)?.name, 'HDREZKA-Portable-0.0.78.exe');
  assert.equal(mod.exports.selectUpdateAsset(assets, false)?.name, 'HDREZKA-Setup-0.0.78.exe');
  // Portable runtime MUST NEVER fall back to Setup .exe (would overwrite Portable with NSIS Setup)
  assert.equal(
    mod.exports.selectUpdateAsset([{ name: 'HDREZKA-Setup-0.0.78.exe', browser_download_url: 'https://example/setup.exe' }], true),
    null
  );
  assert.equal(mod.exports.selectUpdateAsset([{ name: 'HDREZKA-NoSAC-0.0.78.zip' }], false), null);
  assert.equal(mod.exports.selectUpdateAsset([], true), null);
});

test('v0.6.0 UX, mirror latency, navigation, PiP, hover-controls, AV hardening, and release config are wired', () => {
  assert.equal(constants.APP_VERSION, '0.6.0');
  assert.ok(constants.DEFAULT_USER_SETTINGS.app.requestTimeoutMs >= 20000);

  const mainSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/main.ts'), 'utf8');
  const windowSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/window.ts'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/App.tsx'), 'utf8');
  const storeSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/stores/useMediaStore.ts'), 'utf8');
  const settingsStoreSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/stores/useSettingsStore.ts'), 'utf8');
  const playerSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/styles/globals.css'), 'utf8');
  const cardSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/MediaCard.tsx'), 'utf8');
  const settingsPageSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/SettingsPage.tsx'), 'utf8');
  const titleBarSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/TitleBar.tsx'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'));
  const workflowSrc = fs.readFileSync(path.resolve(__dirname, '../.github/workflows/release.yml'), 'utf8');

  // 1. Update on exit (not startup popup)
  assert.match(mainSrc, /app\.on\('will-quit'[\s\S]*runPendingUpdateOnExit/);
  assert.match(settingsStoreSrc, /checkForUpdates\(false\)/);
  assert.match(settingsStoreSrc, /downloadUpdate\(true\)/);

  // 2. Mirror latency cap raised (no < 9000ms cutoff)
  assert.doesNotMatch(settingsPageSrc, /latencyMs < 9000/);
  assert.doesNotMatch(titleBarSrc, /latencyMs < 9000/);

  // 3. Card hover jitter fix: inner wrapper lifts, outer hitbox stays fixed
  assert.match(cssSrc, /\.cinema-card:hover \.cinema-card-inner/);
  assert.match(cardSrc, /cinema-card-inner/);

  // 7 & 8. Player controls hidden until hover + clean PiP mode
  assert.match(playerSrc, /useState\(false\)/);
  assert.match(playerSrc, /onMouseLeave=\{handlePlayerMouseLeave\}/);
  assert.match(playerSrc, /data-pinned=\{isPinned \? 'true' : undefined\}/);
  assert.match(cssSrc, /\[data-pinned="true"\] \.player-quality-btn/);

  // 9 & 10. Clean release assets (no SHA256SUMS.txt, no electron-builder auto-publish of latest.yml/.blockmap)
  assert.match(pkg.scripts.dist, /--publish never/);
  assert.doesNotMatch(workflowSrc, /SHA256SUMS\.txt/);

  // 11 & 12. Mouse4/Mouse5 + preserved page/scroll/filters when leaving DetailsPage
  assert.match(windowSrc, /browser-backward/);
  assert.match(windowSrc, /browser-forward/);
  assert.match(appSrc, /e\.button === 3/);
  assert.match(appSrc, /e\.button === 4/);
  assert.match(appSrc, /currentPage === 'details' \? 'hidden' : ''/);
  assert.match(storeSrc, /goBack:/);
  assert.match(storeSrc, /goForward:/);

  // 13. Antivirus cache hardening on both sessions + clearCache on defaultSession + no-store on net.fetch
  const providerSrc = fs.readFileSync(path.resolve(__dirname, '../src/core/providers/rezka/provider.ts'), 'utf8');
  assert.match(mainSrc, /shouldStripExternalScriptCache/);
  assert.match(mainSrc, /hardenSession\(session\.defaultSession/);
  assert.match(mainSrc, /session\.defaultSession\.clearCache\(\)/);
  assert.match(mainSrc, /hardenSession\(browserSession/);
  assert.match(providerSrc, /electron\.net\.fetch\([\s\S]*cache:\s*'no-store'/);
  assert.match(mainSrc, /globalThis\.fetch\s*=[\s\S]*cache:\s*init\?\.cache\s*\?\?\s*'no-store'/);
  const hardenIdx = mainSrc.indexOf('hardenSession(session.defaultSession');
  const findMirrorsIdx = mainSrc.indexOf('.findOnlineMirrors()');
  assert.ok(hardenIdx > 0 && findMirrorsIdx > 0 && hardenIdx < findMirrorsIdx,
    'hardenSession must be registered before provider.findOnlineMirrors() runs'
  );
});

test('Portable PowerShell self-replacement handles spaces, Cyrillic, and single quotes cleanly', () => {
  if (process.platform !== 'win32') return;
  const os = require('node:os');
  const { execFileSync } = require('node:child_process');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hdrezka тест 'portable' "));
  try {
    const src = path.join(tmpDir, "HDREZKA-Portable 'new'.exe");
    const dst = path.join(tmpDir, "HDREZKA-Portable 'old'.exe");
    fs.writeFileSync(src, 'NEW_BINARY_PAYLOAD', 'utf8');
    fs.writeFileSync(dst, 'OLD_BINARY_PAYLOAD', 'utf8');

    const esc = (s) => s.replace(/'/g, "''");
    const psScript = [
      `$src = '${esc(src)}'`,
      `$dst = '${esc(dst)}'`,
      `$copied = $false`,
      `for ($j = 0; $j -lt 5; $j++) { try { Copy-Item -LiteralPath $src -Destination $dst -Force -ErrorAction Stop; $copied = $true; break } catch { Start-Sleep -Milliseconds 50 } }`,
      `if ($copied) { Remove-Item -LiteralPath $src -Force -ErrorAction SilentlyContinue }`,
    ].join('; ');

    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      { stdio: 'ignore' }
    );

    assert.equal(fs.readFileSync(dst, 'utf8'), 'NEW_BINARY_PAYLOAD');
    assert.equal(fs.existsSync(src), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('RezkaProvider resolves relative /uploads/posts posters and data:image lazy placeholders against mirror origin', () => {
  const cheerio = require('cheerio');
  const { RezkaProvider } = loadTs('src/core/providers/rezka/provider.ts');
  const p = new RezkaProvider();
  p.setActiveMirror('https://rezka.ai');

  const html = `
    <div class="b-content__inline_item" data-id="101">
      <div class="b-content__inline_item-cover">
        <a href="/films/thriller/101-zver.html">
          <img src="/uploads/posts/2026-10/101-zver.jpg" />
        </a>
      </div>
      <div class="b-content__inline_item-link">
        <a href="/films/thriller/101-zver.html">Зверь</a>
        <div>2026, США, Триллеры</div>
      </div>
    </div>
    <div class="b-content__inline_item" data-id="102">
      <div class="b-content__inline_item-cover">
        <a href="https://rezka.ac/films/action/102-test.html">
          <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="/uploads/posts/2026-11/102-test.jpg" />
        </a>
      </div>
      <div class="b-content__inline_item-link">
        <a href="https://rezka.ac/films/action/102-test.html">Тест</a>
        <div>2026, США, Боевики</div>
      </div>
    </div>
  `;
  const $ = cheerio.load(html);
  const items = $('.b-content__inline_item').map((_, el) => p.parseItem($(el), $)).get();

  assert.equal(items.length, 2);
  assert.equal(items[0].poster, 'https://rezka.ai/uploads/posts/2026-10/101-zver.jpg');
  assert.equal(items[0].url, 'https://rezka.ai/films/thriller/101-zver.html');
  assert.equal(items[1].poster, 'https://rezka.ac/uploads/posts/2026-11/102-test.jpg');
});

test('v0.0.78 compareVersions, stable/dev channel selection, backdrop dismiss, dontRemind & releases/latest', () => {
  const { compareVersions, GITHUB_RELEASES_LATEST_URL } = constants;
  assert.equal(GITHUB_RELEASES_LATEST_URL, 'https://github.com/KDGOfficial/HDRezka-Desktop/releases/latest');

  // Semver + prerelease ordering
  assert.ok(compareVersions('0.0.78', '0.0.77') > 0);
  assert.ok(compareVersions('0.0.78', '0.0.78-dev.1') > 0);
  assert.ok(compareVersions('0.0.78-dev.2', '0.0.78-dev.1') > 0);
  assert.ok(compareVersions('0.0.78-dev.1', '0.0.77') > 0);
  assert.equal(compareVersions('0.0.78', 'v0.0.78'), 0);

  // Channel release selection
  const res = esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, '../src/main/ipc/index.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', 'sql.js', 'cheerio'],
  });
  const fakeRequire = (id) =>
    id === 'electron'
      ? {
          ipcMain: { handle: () => {} },
          app: {
            name: 'hdrezka-desktop',
            setAppUserModelId: () => {},
            disableHardwareAcceleration: () => {},
            commandLine: { appendSwitch: () => {} },
            requestSingleInstanceLock: () => false,
            quit: () => {},
            on: () => {},
          },
          BrowserWindow: class {},
          shell: {},
          session: {},
          net: {},
          webContents: {},
          webFrameMain: {},
        }
      : require(id);
  const mod = { exports: {} };
  new Function('exports', 'require', 'module', res.outputFiles[0].text)(mod.exports, fakeRequire, mod);

  const releases = [
    { tag_name: 'v0.0.79-dev.1', draft: false, prerelease: true },
    { tag_name: 'v0.0.78', draft: false, prerelease: false },
  ];
  assert.equal(mod.exports.selectReleaseForChannel(releases, 'stable')?.tag_name, 'v0.0.78');
  assert.equal(mod.exports.selectReleaseForChannel(releases, 'dev')?.tag_name, 'v0.0.79-dev.1');

  // Atom feed fallback parsing for stable & dev channels (when api.github.com returns 403 rate limit)
  const sampleAtom = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <entry>
      <updated>2026-11-26T19:00:00Z</updated>
      <link rel="alternate" type="text/html" href="https://github.com/KDGOfficial/HDRezka-Desktop/releases/tag/v0.1.3-dev.1"/>
      <title>v0.1.3-dev.1</title>
      <content type="html">&lt;p&gt;Dev preview&lt;/p&gt;</content>
    </entry>
    <entry>
      <updated>2026-11-26T18:56:26Z</updated>
      <link rel="alternate" type="text/html" href="https://github.com/KDGOfficial/HDRezka-Desktop/releases/tag/v0.1.2"/>
      <title>v0.1.2</title>
      <content type="html">&lt;h3&gt;Что нового&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;&lt;strong&gt;Фикс&lt;/strong&gt; — Обход лимита GitHub &amp;amp; редирект.&lt;/li&gt;&lt;/ul&gt;</content>
    </entry>
  </feed>`;
  const parsedAtom = mod.exports.parseGitHubReleasesAtom(sampleAtom);
  assert.equal(parsedAtom.length, 2);
  assert.equal(parsedAtom[0].prerelease, true);
  assert.equal(parsedAtom[1].prerelease, false);
  assert.equal(mod.exports.selectReleaseForChannel(parsedAtom, 'stable')?.tag_name, 'v0.1.2');
  assert.equal(mod.exports.selectReleaseForChannel(parsedAtom, 'dev')?.tag_name, 'v0.1.3-dev.1');
  assert.match(parsedAtom[1].body, /Обход лимита GitHub & редирект/);

  // All 4 modals use reliable backdrop onMouseDown/onClick dismiss without closedBy early return
  for (const modal of ['UpdateModal.tsx', 'WhatsNewModal.tsx', 'CollectionModal.tsx', 'InterestsModal.tsx']) {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components', modal), 'utf8');
    assert.doesNotMatch(src, /'closedBy' in HTMLDialogElement/);
    assert.match(src, /backdropPressRef\.current = e\.target === dialogRef\.current/);
  }

  // UpdateModal has dontRemind + structured notes; release.yml generates human-readable notes & prerelease flag
  const updateModalSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/UpdateModal.tsx'), 'utf8');
  assert.match(updateModalSrc, /handleDontRemind/);
  assert.match(updateModalSrc, /GITHUB_RELEASES_LATEST_URL/);
  const workflowSrc = fs.readFileSync(path.resolve(__dirname, '../.github/workflows/release.yml'), 'utf8');
  assert.match(workflowSrc, /body_path:\s*release\/release-notes\.md/);
  assert.match(workflowSrc, /is_prerelease/);
});

test('getUpdateTier classifies major/minor/patch/prerelease/equal/downgrade and UI wires tiered policy', () => {
  const { getUpdateTier, DEFAULT_USER_SETTINGS } = constants;
  assert.equal(DEFAULT_USER_SETTINGS.app.autoInstallMinorUpdates, true);

  assert.equal(getUpdateTier('0.2.0', '1.0.0'), 'major');
  assert.equal(getUpdateTier('1.2.3', '2.0.0'), 'major');
  assert.equal(getUpdateTier('0.2.0', '0.3.0'), 'minor');
  assert.equal(getUpdateTier('0.2.0', '0.3.0-dev.1'), 'minor');
  assert.equal(getUpdateTier('0.2.0', '0.2.1'), 'patch');
  assert.equal(getUpdateTier('0.2.0-dev.1', '0.2.0'), 'patch');
  assert.equal(getUpdateTier('0.2.0', '0.2.0'), null);
  assert.equal(getUpdateTier('0.2.0', '0.1.9'), null);

  const appSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/App.tsx'), 'utf8');
  const headerSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/Header.tsx'), 'utf8');
  const titleBarSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/TitleBar.tsx'), 'utf8');
  const updateModalSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/UpdateModal.tsx'), 'utf8');
  const settingsPageSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/SettingsPage.tsx'), 'utf8');
  const settingsStoreSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/stores/useSettingsStore.ts'), 'utf8');

  assert.match(appSrc, /settings\.app\?\.checkUpdatesOnStart/);
  assert.match(appSrc, /updateDownloadingBanner/);
  assert.match(appSrc, /updateReadyBanner/);
  assert.match(appSrc, /runAutoUpdateCheck\('periodic'/);
  assert.match(headerSrc, /updateQuietTooltip/);
  assert.doesNotMatch(headerSrc, /updateTier\s*!==\s*'patch'/);
  assert.match(titleBarSrc, /updateQuietTooltip/);
  assert.doesNotMatch(titleBarSrc, /updateTier\s*!==\s*'patch'/);
  assert.match(settingsPageSrc, /autoInstallMinorUpdates/);
  assert.match(settingsStoreSrc, /runAutoUpdateCheck/);
  assert.match(settingsStoreSrc, /dismissedUpdateVersion/);
  assert.match(settingsStoreSrc, /if \(!appSettings\?\.checkUpdatesOnStart\) return;/);
  assert.match(settingsStoreSrc, /trigger === 'startup'/);
  assert.match(updateModalSrc, /scheduleUpdateOnExit\(false\)/);
});

test('VideoPlayer guards drag-region mouseleave flicker, fades OSD cleanly, and keeps resume pill inside bounds', () => {
  const playerSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/VideoPlayer.tsx'), 'utf8');

  assert.match(playerSrc, /handlePlayerMouseLeave[\s\S]*closest\('\.drag-region'\)/);
  assert.match(playerSrc, /window\.addEventListener\('blur',\s*handleWindowBlur\)/);
  assert.match(playerSrc, /player-osd[\s\S]*transition-\[opacity,visibility\] duration-300[\s\S]*opacity-0 invisible/);

  const resumeLineMatch = playerSrc.match(/<div className="player-resume-pill[^"]*"/);
  assert.ok(resumeLineMatch, 'player-resume-pill element must exist in VideoPlayer.tsx');
  assert.match(resumeLineMatch[0], /\banimate-fadeIn\b/);
  assert.doesNotMatch(resumeLineMatch[0], /\banimate-fade-in\b/);
});

test('Sidebar toggle is anchored in top-left TitleBar slot with Ctrl+B and shared media store state', () => {
  const titleBarSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/TitleBar.tsx'), 'utf8');
  const sidebarSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/Sidebar.tsx'), 'utf8');
  const mediaStoreSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/stores/useMediaStore.ts'), 'utf8');

  assert.match(titleBarSrc, /sidebar-toggle-btn/);
  assert.match(titleBarSrc, /toggleSidebar/);
  assert.match(titleBarSrc, /aria-expanded=\{!sidebarCollapsed\}/);
  assert.match(titleBarSrc, /PanelLeftOpen/);
  assert.match(titleBarSrc, /PanelLeftClose/);
  assert.match(titleBarSrc, /KeyB/);

  assert.match(sidebarSrc, /sidebarCollapsed/);
  assert.doesNotMatch(sidebarSrc, /PanelLeftClose|PanelLeftOpen/);

  assert.match(mediaStoreSrc, /sidebarCollapsed:/);
  assert.match(mediaStoreSrc, /toggleSidebar:/);
});

test('Always-on-Top PiP supports drag-anywhere on video, unblocked top-bar drag region, grip & move pill, and setPosition', () => {
  const ipcSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/ipc/index.ts'), 'utf8');
  const playerSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/components/VideoPlayer.tsx'), 'utf8');
  const browserSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/pages/BrowserPage.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.resolve(__dirname, '../src/renderer/styles/globals.css'), 'utf8');

  assert.match(ipcSrc, /win\.setPosition\(/);
  assert.match(ipcSrc, /WINDOW_DRAG_MOVE/);

  assert.match(playerSrc, /handleVideoPointerDown/);
  assert.match(playerSrc, /onPointerDown=\{handleVideoPointerDown\}/);
  assert.match(playerSrc, /setPointerCapture/);
  assert.match(playerSrc, /startWindowDrag/);
  assert.match(playerSrc, /moveWindow/);
  assert.match(playerSrc, /endWindowDrag/);
  assert.match(playerSrc, /didDragWindowRef/);
  assert.match(playerSrc, /player-drag-grip/);
  assert.doesNotMatch(playerSrc, /flex items-center gap-2\.5 sm:gap-3\.5 no-drag min-w-0 flex-1/);

  assert.match(browserSrc, /player-drag-grip/);
  assert.doesNotMatch(browserSrc, /flex items-center gap-2\.5 sm:gap-3\.5 no-drag min-w-0 flex-1/);

  const max920Block = cssSrc.match(/@container player \(max-width: 920px\)\s*\{[\s\S]*?display:\s*none;/);
  assert.ok(max920Block, '@container player (max-width: 920px) display:none rule must exist');
  assert.doesNotMatch(max920Block[0], /\.player-move-pill/);
  assert.match(ipcSrc, /applyWindowBounds/);
});

test('applyWindowBounds locks content size during position-only moves on HiDPI and restores min/max bounds', () => {
  const res = esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, '../src/main/ipc/index.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', 'sql.js', 'cheerio'],
  });
  const fakeRequire = (id) =>
    id === 'electron'
      ? {
          ipcMain: { handle: () => {} },
          app: {
            name: 'hdrezka-desktop',
            setAppUserModelId: () => {},
            disableHardwareAcceleration: () => {},
            commandLine: { appendSwitch: () => {} },
            requestSingleInstanceLock: () => false,
            quit: () => {},
            on: () => {},
          },
          BrowserWindow: class {},
          shell: {},
          session: {},
          net: {},
          webContents: {},
          webFrameMain: {},
        }
      : require(id);
  const mod = { exports: {} };
  new Function('exports', 'require', 'module', res.outputFiles[0].text)(mod.exports, fakeRequire, mod);

  const { applyWindowBounds } = mod.exports;
  assert.equal(typeof applyWindowBounds, 'function');

  // Simulate Windows 150%/175% DPI: setPosition inflates size unless maxSize === contentSize,
  // and getContentSize reports +1px rounding drift between calls.
  let state = { x: 100, y: 100, width: 480, height: 270, minW: 320, minH: 180, maxW: 0, maxH: 0, drift: 0 };
  let throwOnSetPosition = false;
  const mockWin = {
    isMaximized: () => false,
    unmaximize: () => {},
    getBounds: () => ({ x: state.x, y: state.y, width: state.width, height: state.height }),
    getContentSize: () => [state.width + state.drift, state.height + state.drift],
    getMinimumSize: () => [state.minW, state.minH],
    getMaximumSize: () => [state.maxW, state.maxH],
    setMinimumSize: (w, h) => { state.minW = w; state.minH = h; },
    setMaximumSize: (w, h) => { state.maxW = w; state.maxH = h; },
    setPosition: (x, y) => {
      if (throwOnSetPosition) throw new Error('boom');
      state.x = x;
      state.y = y;
      // Only resist inflation when maxW/maxH are locked to the target size
      if (state.maxW === 0 || state.maxW > state.width) {
        state.width += 1;
        state.height += 1;
      }
      state.drift = 1; // +1px fractional DPI rounding drift
    },
    setBounds: (b) => {
      state.x = b.x;
      state.y = b.y;
      state.width = b.width;
      state.height = b.height;
      state.drift = 0;
    },
  };

  for (let i = 0; i < 20; i++) {
    const out = applyWindowBounds(mockWin, { x: 110 + i * 5, y: 120 + i * 3 });
    assert.equal(out.width, 480);
    assert.equal(out.height, 270);
    assert.equal(out.x, 110 + i * 5);
    assert.equal(out.y, 120 + i * 3);
    assert.equal(state.minW, 320);
    assert.equal(state.minH, 180);
    assert.equal(state.maxW, 0);
    assert.equal(state.maxH, 0);
  }

  // Exception in setPosition still restores original min/max constraints
  throwOnSetPosition = true;
  assert.throws(() => applyWindowBounds(mockWin, { x: 250, y: 250 }), /boom/);
  assert.equal(state.minW, 320);
  assert.equal(state.maxW, 0);
  throwOnSetPosition = false;

  // Explicit resize updates the size and clears any stale lock
  const resized = applyWindowBounds(mockWin, { width: 640, height: 360 });
  assert.equal(resized.width, 640);
  assert.equal(resized.height, 360);
  const afterResizeMove = applyWindowBounds(mockWin, { x: 300, y: 200 });
  assert.equal(afterResizeMove.width, 640);
  assert.equal(afterResizeMove.height, 360);

  // Real OS-edge resize (>2px change) refreshes the locked size on next move
  state.width = 720;
  state.height = 405;
  state.drift = 0;
  const afterOsResizeMove = applyWindowBounds(mockWin, { x: 320, y: 220 });
  assert.equal(afterOsResizeMove.width, 720);
  assert.equal(afterOsResizeMove.height, 405);
});

test('startWindowDrag / moveWindowDuringDrag / endWindowDrag lock size once, sync live cursor, and clean up', async () => {
  const res = esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, '../src/main/ipc/index.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['electron', 'sql.js', 'cheerio'],
  });

  let cursorPt = { x: 250, y: 180 };
  const fakeRequire = (id) =>
    id === 'electron'
      ? {
          ipcMain: { handle: () => {}, on: () => {} },
          app: {
            name: 'hdrezka-desktop',
            setAppUserModelId: () => {},
            disableHardwareAcceleration: () => {},
            commandLine: { appendSwitch: () => {} },
            requestSingleInstanceLock: () => false,
            quit: () => {},
            on: () => {},
          },
          screen: {
            getCursorScreenPoint: () => cursorPt,
          },
          BrowserWindow: class {},
          shell: {},
          session: {},
          net: {},
          webContents: {},
          webFrameMain: {},
        }
      : require(id);
  const mod = { exports: {} };
  new Function('exports', 'require', 'module', res.outputFiles[0].text)(mod.exports, fakeRequire, mod);

  const { startWindowDrag, moveWindowDuringDrag, endWindowDrag } = mod.exports;
  assert.equal(typeof startWindowDrag, 'function');
  assert.equal(typeof moveWindowDuringDrag, 'function');
  assert.equal(typeof endWindowDrag, 'function');

  let minCalls = 0;
  let maxCalls = 0;
  const listeners = new Map();
  const state = { x: 100, y: 100, width: 480, height: 270, minW: 320, minH: 180, maxW: 0, maxH: 0 };
  const mockWin = {
    isMaximized: () => false,
    isDestroyed: () => false,
    unmaximize: () => {},
    getBounds: () => ({ x: state.x, y: state.y, width: state.width, height: state.height }),
    getContentSize: () => [state.width, state.height],
    getMinimumSize: () => [state.minW, state.minH],
    getMaximumSize: () => [state.maxW, state.maxH],
    setMinimumSize: (w, h) => { minCalls++; state.minW = w; state.minH = h; },
    setMaximumSize: (w, h) => { maxCalls++; state.maxW = w; state.maxH = h; },
    setPosition: (x, y) => {
      state.x = x;
      state.y = y;
      if (state.maxW === 0 || state.maxW > state.width) {
        state.width += 1;
        state.height += 1;
      }
    },
    once: (evt, fn) => { listeners.set(evt, fn); },
    removeListener: (evt, fn) => { if (listeners.get(evt) === fn) listeners.delete(evt); },
  };

  // Start drag with cursor at (250, 180) and initDx=10, initDy=5 => offset = (140, 75)
  startWindowDrag(mockWin, 10, 5);
  assert.equal(minCalls, 1);
  assert.equal(maxCalls, 1);
  assert.equal(state.x, 110);
  assert.equal(state.y, 105);

  // 20 rapid moves: zero extra lock/unlock calls, live cursor drives window position & size stays 480x270
  for (let i = 1; i <= 20; i++) {
    cursorPt = { x: 250 + i * 15, y: 180 + i * 10 };
    moveWindowDuringDrag(mockWin, 0, 0);
  }
  assert.equal(minCalls, 1);
  assert.equal(maxCalls, 1);
  assert.equal(state.x, 250 + 20 * 15 - 140);
  assert.equal(state.y, 180 + 20 * 10 - 75);
  assert.equal(state.width, 480);
  assert.equal(state.height, 270);

  // Interval tracker also follows live cursor even without IPC move events
  cursorPt = { x: 900, y: 500 };
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(state.x, 900 - 140);
  assert.equal(state.y, 500 - 75);

  // End drag restores original min/max constraints ONCE and stops interval
  endWindowDrag(mockWin);
  assert.equal(minCalls, 2);
  assert.equal(maxCalls, 2);
  assert.equal(state.minW, 320);
  assert.equal(state.minH, 180);
  assert.equal(state.maxW, 0);
  assert.equal(state.maxH, 0);

  const posAfterEnd = { x: state.x, y: state.y };
  cursorPt = { x: 1200, y: 700 };
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(state.x, posAfterEnd.x);
  assert.equal(state.y, posAfterEnd.y);

  // Fallback to renderer (x, y) when cursor coordinates are invalid/unavailable
  cursorPt = { x: -954437248, y: -954437248 };
  startWindowDrag(mockWin);
  moveWindowDuringDrag(mockWin, 420, 310);
  assert.equal(state.x, 420);
  assert.equal(state.y, 310);
  // Blur event cleans up active drag
  listeners.get('blur')?.();
  assert.equal(state.minW, 320);
  assert.equal(state.maxW, 0);
});
