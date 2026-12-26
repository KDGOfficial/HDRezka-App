import { ipcMain, app, BrowserWindow, shell, session, screen } from 'electron';
import fs from 'fs';
import path from 'path';
import https from 'https';
import http from 'http';
import { spawn } from 'child_process';
import { IPC_CHANNELS, APP_VERSION, GITHUB_REPO, GITHUB_RELEASES_LATEST_URL, compareVersions, getUpdateTier, DEFAULT_MIRRORS, OPEN_MIRROR_SEEDS, ANIME_MIRROR_SEEDS, HDREZKA_MIRRORS, RETIRED_MIRRORS, isBadMirrorUrl, BROWSER_USER_AGENT } from '../../shared/constants';
import { getMainWindow, restoreDefaultWindowBounds } from '../window';
import { setBrowserAdBlockEnabled, getBrowserAdBlockStats, consumePendingDeepLink } from '../main';
import { startLanSyncServer, getDesktopSyncStatus, runDesktopCloudSync, runDesktopGoogleDriveSync } from '../syncServer';
import { createDefaultGoogleDriveConfig, createDefaultSyncConfig, parseSyncCode, DEFAULT_SYNC_PORT } from '../../shared/sync';
import {
  buildGoogleOAuthUrl,
  computePkceChallenge,
  exchangeGoogleAuthCode,
  fetchGoogleUserEmail,
  generatePkceVerifier,
  getBuiltInGoogleOAuthConfig,
} from '../../shared/googleDriveSync';
import { ProviderManager } from '../../core/providers/manager';
import { clearStaleAnubisCookies, sortWorkingMirrorsByLatency } from '../../core/providers/rezka/provider';
import { translateTitlesBatch, fetchSubtitleTrack, collectVoiceoverSubtitles } from '../../core/providers/rezka/localization';
import { matchSubtitleLanguageCode } from '../../shared/utils';
import { AppDatabase } from '../database';
import { CatalogFilter, WatchHistoryEntry, FavoriteItem, CollectionItem, UserSettings, UpdateInfo, UpdateProgress } from '../../shared/types';

export function isPortableRuntime(): boolean {
  return Boolean(process.env.PORTABLE_EXECUTABLE_FILE && process.env.PORTABLE_EXECUTABLE_FILE.trim());
}

export function selectReleaseForChannel(
  releases: any[],
  channel: 'stable' | 'dev',
  platform: 'windows' | 'android' = 'windows'
): any | null {
  if (!Array.isArray(releases) || releases.length === 0) return null;
  const nonDrafts = releases.filter((r) => {
    if (!r || r.draft || typeof r.tag_name !== 'string') return false;
    const isAndroidTag = /^android-/i.test(r.tag_name);
    return platform === 'android' ? isAndroidTag : !isAndroidTag;
  });
  if (nonDrafts.length === 0) return null;
  if (channel === 'dev') {
    return nonDrafts[0] || null;
  }
  return nonDrafts.find((r) => !r.prerelease) || null;
}

export function selectUpdateAsset(assets: any[], isPortable: boolean): any | null {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  const exeAssets = assets.filter((a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.exe'));
  if (exeAssets.length === 0) return null;
  if (isPortable) {
    // Never fall back to a Setup installer for Portable runtime (would overwrite Portable .exe with NSIS Setup)
    return exeAssets.find((a) => /portable/i.test(a.name)) || null;
  }
  return (
    exeAssets.find((a) => /setup/i.test(a.name)) ||
    exeAssets.find((a) => !/portable/i.test(a.name)) ||
    exeAssets[0] ||
    null
  );
}

function decodeAtomContentToText(rawHtml: string): string {
  if (!rawHtml) return '';
  const xmlDecoded = rawHtml
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
  const plain = xmlDecoded
    .replace(/<h[1-6][^>]*>/gi, '\n### ')
    .replace(/<\/h[1-6]>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<\/p>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return plain
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseGitHubReleasesAtom(xml: string): any[] {
  if (!xml || typeof xml !== 'string') return [];
  const entries: any[] = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
  let match: RegExpExecArray | null;
  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1];
    const linkMatch = block.match(/<link[^>]+href="([^"]+)"/i);
    const htmlUrl = linkMatch ? linkMatch[1].trim() : '';
    const tagFromUrl = htmlUrl.match(/\/releases\/tag\/([^/?#"]+)/i)?.[1];
    const titleTag = block.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim();
    const rawTag = tagFromUrl || titleTag || '';
    if (!rawTag) continue;
    const tagName = rawTag.startsWith('v') || rawTag.startsWith('V') ? rawTag : `v${rawTag}`;
    const publishedAt = block.match(/<updated>([^<]+)<\/updated>/i)?.[1]?.trim();
    const rawContent = block.match(/<content[^>]*>([\s\S]*?)<\/content>/i)?.[1] || '';
    entries.push({
      tag_name: tagName,
      draft: false,
      prerelease: /(?:^|-)(?:dev|beta|alpha|rc)\b/i.test(tagName),
      published_at: publishedAt,
      html_url: htmlUrl || `https://github.com/${GITHUB_REPO}/releases/tag/${encodeURIComponent(tagName)}`,
      body: decodeAtomContentToText(rawContent),
      assets: [],
    });
  }
  return entries;
}

interface ResolvedRelease {
  tag: string;
  isPrerelease: boolean;
  releaseNotes: string;
  releaseDate?: string;
  htmlUrl: string;
  assetName?: string;
  assetUrl?: string;
  assetSize?: number;
}

async function resolveLatestRelease(channel: 'stable' | 'dev', portable: boolean): Promise<ResolvedRelease | null> {
  const headers = { 'User-Agent': 'HDRezka-App' };
  let release: any = null;

  // 1. Primary: GitHub REST API (fetch list so separate android-v* releases never shadow Windows releases)
  try {
    const endpoint = `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=15`;
    const res = await fetch(endpoint, { headers, signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const payload = await res.json();
      release = Array.isArray(payload) ? selectReleaseForChannel(payload, channel, 'windows') : payload;
    } else {
      console.warn(`[AutoUpdate] GitHub API returned ${res.status}; falling back to Atom/redirect`);
    }
  } catch (e) {
    console.warn('[AutoUpdate] GitHub API failed; falling back to Atom/redirect:', e);
  }

  // 2. Fallback 1: GitHub Releases Atom feed (exempt from REST API rate limits)
  if (!release) {
    try {
      const atomRes = await fetch(`https://github.com/${GITHUB_REPO}/releases.atom`, {
        headers,
        signal: AbortSignal.timeout(6000),
      });
      if (atomRes.ok) {
        const parsed = parseGitHubReleasesAtom(await atomRes.text());
        release = selectReleaseForChannel(parsed, channel, 'windows');
      }
    } catch (e) {
      console.warn('[AutoUpdate] Atom feed fallback failed:', e);
    }
  }

  // 3. Fallback 2: /releases/latest 302 redirect Location header (stable only, zero rate limit)
  if (!release && channel === 'stable') {
    try {
      const redirectRes = await fetch(`https://github.com/${GITHUB_REPO}/releases/latest`, {
        redirect: 'manual',
        headers,
        signal: AbortSignal.timeout(5000),
      });
      const location = redirectRes.headers.get('location') || '';
      const tagMatch = location.match(/\/releases\/tag\/([^/?#]+)/i);
      if (tagMatch?.[1] && !/^android-/i.test(tagMatch[1].trim())) {
        const rawTag = tagMatch[1].trim();
        release = {
          tag_name: rawTag,
          prerelease: /(?:^|-)(?:dev|beta|alpha|rc)\b/i.test(rawTag),
          html_url: location,
          body: '',
          assets: [],
        };
      }
    } catch (e) {
      console.warn('[AutoUpdate] Redirect fallback failed:', e);
    }
  }

  if (!release?.tag_name) return null;

  const cleanTag = String(release.tag_name).replace(/^v/i, '');
  const assets: any[] = Array.isArray(release.assets) ? release.assets : [];
  let selectedAsset = selectUpdateAsset(assets, portable);

  // When falling back to Atom/redirect (no API asset list), verify the deterministic .exe URL via HEAD
  if (!selectedAsset && assets.length === 0) {
    const expectedName = portable ? `HDREZKA-Portable-${cleanTag}.exe` : `HDREZKA-Setup-${cleanTag}.exe`;
    const expectedUrl = `https://github.com/${GITHUB_REPO}/releases/download/v${cleanTag}/${expectedName}`;
    try {
      const headRes = await fetch(expectedUrl, { method: 'HEAD', headers, signal: AbortSignal.timeout(5000) });
      if (headRes.ok) {
        selectedAsset = {
          name: expectedName,
          browser_download_url: expectedUrl,
          size: Number(headRes.headers.get('content-length')) || undefined,
        };
      }
    } catch {
      // Leave assetUrl undefined so Download safely opens GitHub Releases page
    }
  }

  return {
    tag: cleanTag,
    isPrerelease: Boolean(release.prerelease),
    releaseNotes: release.body || '',
    releaseDate: release.published_at,
    htmlUrl: release.html_url || GITHUB_RELEASES_LATEST_URL,
    assetName: selectedAsset?.name,
    assetUrl: selectedAsset?.browser_download_url,
    assetSize: selectedAsset?.size,
  };
}

let downloadedUpdatePath: string | null = null;
let pendingUpdateOnExit = false;

function launchUpdateInstaller(
  installerPath: string,
  options: { relaunch: boolean }
): Promise<{ ok: boolean; error?: string }> {
  const portableTarget = isPortableRuntime() ? process.env.PORTABLE_EXECUTABLE_FILE!.trim() : '';

  if (portableTarget) {
    return new Promise((resolve) => {
      try {
        const esc = (s: string) => s.replace(/'/g, "''");
        const relaunchCmd = options.relaunch
          ? `Start-Process -FilePath $dst -ArgumentList '--updated'`
          : '';
        const psScript = [
          `$pidToWait = ${process.pid}`,
          `$src = '${esc(installerPath)}'`,
          `$dst = '${esc(portableTarget)}'`,
          `for ($i = 0; $i -lt 120; $i++) { if (-not (Get-Process -Id $pidToWait -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 250 }`,
          `Start-Sleep -Milliseconds 400`,
          `$copied = $false`,
          `for ($j = 0; $j -lt 40; $j++) { try { Copy-Item -LiteralPath $src -Destination $dst -Force -ErrorAction Stop; $copied = $true; break } catch { Start-Sleep -Milliseconds 500 } }`,
          `if ($copied) { Remove-Item -LiteralPath $src -Force -ErrorAction SilentlyContinue; ${relaunchCmd} }`,
        ].join('; ');

        const child = spawn(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
          {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
          }
        );
        child.unref();

        let settled = false;
        const done = (res: { ok: boolean; error?: string }) => {
          if (settled) return;
          settled = true;
          resolve(res);
        };
        child.once('error', (err: NodeJS.ErrnoException) => done({ ok: false, error: err?.message || String(err) }));
        child.once('spawn', () => {
          done({ ok: true });
        });
      } catch (err: any) {
        resolve({ ok: false, error: err?.message || String(err) });
      }
    });
  }

  return new Promise<{ ok: boolean; error?: string }>((resolve) => {
    let settled = false;
    const done = (res: { ok: boolean; error?: string }) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    try {
      const args = options.relaunch ? ['/S', '--updated', '--force-run'] : ['/S', '--updated'];
      const child = spawn(installerPath, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();

      child.once('error', (err: NodeJS.ErrnoException) => {
        done({ ok: false, error: err?.message || String(err) });
      });

      child.once('exit', (code) => {
        if (code !== null && code !== 0) {
          done({ ok: false, error: `Installer exited immediately with code ${code}` });
        }
      });

      child.once('spawn', () => {
        setTimeout(() => done({ ok: true }), options.relaunch ? 450 : 120);
      });
    } catch (err: any) {
      done({ ok: false, error: err?.message || String(err) });
    }
  });
}

export function runPendingUpdateOnExit(): boolean {
  if (!pendingUpdateOnExit || !downloadedUpdatePath || !fs.existsSync(downloadedUpdatePath)) {
    return false;
  }
  const installerPath = downloadedUpdatePath;
  pendingUpdateOnExit = false;
  try {
    AppDatabase.getInstance().createSafetyBackup();
  } catch {}
  launchUpdateInstaller(installerPath, { relaunch: false }).catch((e) => {
    console.error('[AutoUpdate] On-exit installer launch failed:', e);
  });
  return true;
}

const lockedMoveSizes = new WeakMap<BrowserWindow, { width: number; height: number }>();

interface ActiveDragState {
  minW: number;
  minH: number;
  maxW: number;
  maxH: number;
  hasSizeLock: boolean;
  offsetX: number | null;
  offsetY: number | null;
  lastX: number;
  lastY: number;
  timer: ReturnType<typeof setInterval> | null;
  onAbort: () => void;
}

const activeDragStates = new WeakMap<BrowserWindow, ActiveDragState>();

export function clearLockedMoveSize(win: BrowserWindow): void {
  lockedMoveSizes.delete(win);
}

function getValidCursorPoint(): { x: number; y: number } | null {
  try {
    const pt = screen?.getCursorScreenPoint?.();
    if (
      pt &&
      Number.isFinite(pt.x) &&
      Number.isFinite(pt.y) &&
      Math.abs(pt.x) < 100000 &&
      Math.abs(pt.y) < 100000
    ) {
      return pt;
    }
  } catch {
    // Ignore in environments without an interactive display
  }
  return null;
}

function getOrLockMoveSize(win: BrowserWindow): { minW: number; minH: number; maxW: number; maxH: number } | null {
  if (
    typeof win.getContentSize !== 'function' ||
    typeof win.getMinimumSize !== 'function' ||
    typeof win.getMaximumSize !== 'function' ||
    typeof win.setMinimumSize !== 'function' ||
    typeof win.setMaximumSize !== 'function'
  ) {
    return null;
  }
  const [cw, ch] = win.getContentSize();
  let locked = lockedMoveSizes.get(win);
  if (!locked || Math.abs(cw - locked.width) > 2 || Math.abs(ch - locked.height) > 2) {
    locked = { width: cw, height: ch };
    lockedMoveSizes.set(win, locked);
  }
  const [minW, minH] = win.getMinimumSize();
  const [maxW, maxH] = win.getMaximumSize();
  win.setMinimumSize(locked.width, locked.height);
  win.setMaximumSize(locked.width, locked.height);
  return { minW, minH, maxW, maxH };
}

export function endWindowDrag(win: BrowserWindow): void {
  const state = activeDragStates.get(win);
  if (!state) return;
  activeDragStates.delete(win);
  if (state.timer !== null) {
    clearInterval(state.timer);
    state.timer = null;
  }
  if (typeof (win as any).removeListener === 'function') {
    (win as any).removeListener('blur', state.onAbort);
    (win as any).removeListener('closed', state.onAbort);
  }
  if (state.hasSizeLock && !win.isDestroyed?.()) {
    win.setMinimumSize(state.minW, state.minH);
    win.setMaximumSize(state.maxW, state.maxH);
  }
}

export function startWindowDrag(win: BrowserWindow, initDx = 0, initDy = 0): void {
  if (activeDragStates.has(win)) return;
  if (win.isMaximized()) {
    win.unmaximize();
    clearLockedMoveSize(win);
  }
  const prevLimits = getOrLockMoveSize(win);
  const cur = win.getBounds();
  const cursor = getValidCursorPoint();
  const offsetX =
    cursor !== null
      ? Math.max(0, Math.min(cur.width, Math.round(cursor.x - cur.x - initDx)))
      : null;
  const offsetY =
    cursor !== null
      ? Math.max(0, Math.min(cur.height, Math.round(cursor.y - cur.y - initDy)))
      : null;

  const onAbort = () => endWindowDrag(win);
  const state: ActiveDragState = {
    minW: prevLimits?.minW ?? 320,
    minH: prevLimits?.minH ?? 180,
    maxW: prevLimits?.maxW ?? 0,
    maxH: prevLimits?.maxH ?? 0,
    hasSizeLock: prevLimits !== null,
    offsetX,
    offsetY,
    lastX: cur.x,
    lastY: cur.y,
    timer: null,
    onAbort,
  };
  activeDragStates.set(win, state);

  if (typeof (win as any).once === 'function') {
    (win as any).once('blur', onAbort);
    (win as any).once('closed', onAbort);
  }

  if (offsetX !== null && offsetY !== null) {
    const syncToCursor = () => {
      if (win.isDestroyed?.()) {
        endWindowDrag(win);
        return;
      }
      const pt = getValidCursorPoint();
      if (!pt) return;
      const nextX = Math.round(pt.x - offsetX);
      const nextY = Math.round(pt.y - offsetY);
      if (nextX !== state.lastX || nextY !== state.lastY) {
        state.lastX = nextX;
        state.lastY = nextY;
        win.setPosition(nextX, nextY);
      }
    };
    syncToCursor();
    state.timer = setInterval(syncToCursor, 16);
  }
}

export function moveWindowDuringDrag(win: BrowserWindow, fallbackX: number, fallbackY: number): void {
  if (!activeDragStates.has(win)) {
    startWindowDrag(win);
  }
  const state = activeDragStates.get(win);
  if (!state) return;
  const cursor = state.offsetX !== null && state.offsetY !== null ? getValidCursorPoint() : null;
  const targetX = cursor !== null ? Math.round(cursor.x - state.offsetX!) : Math.round(fallbackX);
  const targetY = cursor !== null ? Math.round(cursor.y - state.offsetY!) : Math.round(fallbackY);
  if (targetX === state.lastX && targetY === state.lastY) return;
  state.lastX = targetX;
  state.lastY = targetY;
  win.setPosition(targetX, targetY);
}

export function applyWindowBounds(
  win: BrowserWindow,
  bounds: { x?: number; y?: number; width?: number; height?: number }
): { x: number; y: number; width: number; height: number } {
  if (win.isMaximized()) {
    win.unmaximize();
    clearLockedMoveSize(win);
  }
  const cur = win.getBounds();
  if (bounds.width === undefined && bounds.height === undefined && (bounds.x !== undefined || bounds.y !== undefined)) {
    const targetX = bounds.x !== undefined ? Math.round(bounds.x) : cur.x;
    const targetY = bounds.y !== undefined ? Math.round(bounds.y) : cur.y;
    const prevLimits = getOrLockMoveSize(win);
    if (prevLimits) {
      try {
        win.setPosition(targetX, targetY);
      } finally {
        win.setMinimumSize(prevLimits.minW, prevLimits.minH);
        win.setMaximumSize(prevLimits.maxW, prevLimits.maxH);
      }
    } else {
      win.setPosition(targetX, targetY);
    }
    return win.getBounds();
  }
  endWindowDrag(win);
  clearLockedMoveSize(win);
  win.setBounds({
    x: bounds.x !== undefined ? Math.round(bounds.x) : cur.x,
    y: bounds.y !== undefined ? Math.round(bounds.y) : cur.y,
    width: bounds.width !== undefined ? Math.max(320, Math.round(bounds.width)) : cur.width,
    height: bounds.height !== undefined ? Math.max(180, Math.round(bounds.height)) : cur.height,
  });
  return win.getBounds();
}

export function registerIpcHandlers(): void {
  const providerManager = ProviderManager.getInstance();
  const db = AppDatabase.getInstance();

  // --- Window Controls ---
  ipcMain.handle(IPC_CHANNELS.WINDOW_MINIMIZE, () => {
    const win = getMainWindow();
    if (win) {
      if (win.isFullScreen()) win.setFullScreen(false);
      win.minimize();
    }
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_MAXIMIZE, () => {
    const win = getMainWindow();
    if (win) {
      endWindowDrag(win);
      clearLockedMoveSize(win);
      if (win.isFullScreen()) {
        win.setFullScreen(false);
        return;
      }
      if (win.isMaximized()) {
        win.unmaximize();
        if (win.isAlwaysOnTop() && typeof win.setMaximizable === 'function') {
          win.setMaximizable(false);
        }
      } else {
        if (typeof win.setMaximizable === 'function') win.setMaximizable(true);
        win.maximize();
      }
    }
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_CLOSE, () => {
    getMainWindow()?.close();
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_IS_MAXIMIZED, () => {
    return getMainWindow()?.isMaximized() ?? false;
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_UNMAXIMIZE, () => {
    const win = getMainWindow();
    if (win && win.isMaximized()) {
      endWindowDrag(win);
      clearLockedMoveSize(win);
      win.unmaximize();
      if (win.isAlwaysOnTop() && typeof win.setMaximizable === 'function') {
        win.setMaximizable(false);
      }
    }
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_SET_BOUNDS, (_, bounds: { x?: number; y?: number; width?: number; height?: number }) => {
    const win = getMainWindow();
    if (!win) return null;
    return applyWindowBounds(win, bounds);
  });

  ipcMain.on(IPC_CHANNELS.WINDOW_DRAG_START, (_, initDx = 0, initDy = 0) => {
    const win = getMainWindow();
    if (win) startWindowDrag(win, Number(initDx) || 0, Number(initDy) || 0);
  });

  ipcMain.on(IPC_CHANNELS.WINDOW_DRAG_MOVE, (_, x: number, y: number) => {
    const win = getMainWindow();
    if (win && Number.isFinite(x) && Number.isFinite(y)) {
      moveWindowDuringDrag(win, x, y);
    }
  });

  ipcMain.on(IPC_CHANNELS.WINDOW_DRAG_END, () => {
    const win = getMainWindow();
    if (win) endWindowDrag(win);
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_GET_BOUNDS, () => {
    const win = getMainWindow();
    return win ? win.getBounds() : null;
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_SET_ALWAYS_ON_TOP, (_, flag?: boolean) => {
    const win = getMainWindow();
    if (!win) return false;
    const wasPinned = win.isAlwaysOnTop();
    const newState = flag !== undefined ? flag : !wasPinned;
    if (newState && win.isMaximized()) {
      win.unmaximize();
    }
    win.setAlwaysOnTop(newState);
    // Block HTCAPTION double-click / Aero Snap maximize while dragging in PiP mode
    if (typeof win.setMaximizable === 'function') {
      win.setMaximizable(!newState);
    }
    if (wasPinned && !newState) {
      restoreDefaultWindowBounds(win);
      endWindowDrag(win);
      clearLockedMoveSize(win);
    }
    return newState;
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_IS_ALWAYS_ON_TOP, () => {
    return getMainWindow()?.isAlwaysOnTop() ?? false;
  });

  // --- Provider & Catalog ---
  ipcMain.handle(IPC_CHANNELS.GET_HOME_SECTIONS, async () => {
    const provider = providerManager.getProvider();
    return await provider.getHomeSections();
  });

  ipcMain.handle(IPC_CHANNELS.GET_CATALOG, async (_, filter: CatalogFilter) => {
    const provider = providerManager.getProvider();
    return await provider.getCatalog(filter);
  });

  ipcMain.handle(IPC_CHANNELS.GET_DETAILS, async (_, urlOrId: string, meta?: any) => {
    const provider = providerManager.getProvider();
    return await provider.getDetails(urlOrId, meta);
  });

  ipcMain.handle(IPC_CHANNELS.LOOKUP_RELEASE_DATE, async (_, params: any) => {
    const provider = providerManager.getProvider();
    if (typeof provider.lookupReleaseDate === 'function') {
      return await provider.lookupReleaseDate(params);
    }
    return { precision: 'unknown' };
  });

  ipcMain.handle(IPC_CHANNELS.GET_SERIES_SCHEDULE, async (_, params: any) => {
    const provider = providerManager.getProvider();
    if (typeof provider.getSeriesSchedule === 'function') {
      return await provider.getSeriesSchedule(params);
    }
    return null;
  });

  ipcMain.handle(IPC_CHANNELS.PREFETCH_DETAILS, (_, items: any[]) => {
    const provider = providerManager.getProvider();
    if (Array.isArray(items) && items.length > 0 && typeof (provider as any).prefetchDetails === 'function') {
      (provider as any).prefetchDetails(items);
    }
  });

  ipcMain.handle(IPC_CHANNELS.GET_SERIES_EPISODES, async (_, mediaId: string, translatorId: number) => {
    const provider = providerManager.getProvider();
    return await provider.getSeriesEpisodes(mediaId, translatorId);
  });

  ipcMain.handle(IPC_CHANNELS.GET_STREAM, async (_, params: any) => {
    const provider = providerManager.getProvider();
    return await provider.getStream(params);
  });

  ipcMain.handle(IPC_CHANNELS.GET_TRAILER, async (_, params: any) => {
    const provider = providerManager.getProvider();
    if (typeof (provider as any).getTrailer === 'function') {
      return await (provider as any).getTrailer(params);
    }
    return null;
  });

  ipcMain.handle(IPC_CHANNELS.SEARCH_FAST, async (_, query: string) => {
    const provider = providerManager.getProvider();
    return await provider.searchFast(query);
  });

  ipcMain.handle(IPC_CHANNELS.SEARCH_ADVANCED, async (_, query: string, page = 1, filterType: any = 'all') => {
    const provider = providerManager.getProvider();
    return await provider.searchAdvanced(query, page, filterType);
  });

  ipcMain.handle(IPC_CHANNELS.SEARCH_TRAILERS, async (_, query: string) => {
    const provider = providerManager.getProvider() as any;
    if (typeof provider.searchTrailers === 'function') {
      return await provider.searchTrailers(query);
    }
    return [];
  });

  ipcMain.handle(IPC_CHANNELS.TRANSLATE_TITLES, async (_, titles: string[], targetLang: 'ru' | 'uk' | 'en') => {
    if (!Array.isArray(titles) || (targetLang !== 'ru' && targetLang !== 'uk' && targetLang !== 'en')) return {};
    return await translateTitlesBatch(titles, targetLang);
  });

  ipcMain.handle(IPC_CHANNELS.GET_SUBTITLE_TRACK, async (_, params: any) => {
    if (!params) return null;
    if (typeof params.directUrl === 'string' && params.directUrl.trim()) {
      return await fetchSubtitleTrack({
        lang: params.lang === 'uk' || params.lang === 'en' ? params.lang : 'ru',
        directUrl: params.directUrl.trim(),
        directLanguage: typeof params.directLanguage === 'string' ? params.directLanguage : undefined,
      });
    }
    if (params.lang !== 'ru' && params.lang !== 'uk' && params.lang !== 'en') return null;
    const translators = Array.isArray(params.translators)
      ? params.translators.filter((t: any) => t && typeof t.id === 'number').slice(0, 60)
      : [];
    const mediaId = typeof params.mediaId === 'string' ? params.mediaId : '';
    // Search subtitles on every voiceover of the current mirror source, not only the playing one
    const loadVoiceoverSubtitles =
      mediaId && translators.length > 0
        ? () =>
            collectVoiceoverSubtitles(
              translators,
              params.translatorId,
              async (translatorId) => {
                const tr = translators.find((t: any) => t.id === translatorId);
                const stream = await providerManager.getProvider().getStream({
                  mediaId,
                  translatorId,
                  season: params.season,
                  episode: params.episode,
                  isCamRip: tr?.camrip,
                  isAds: tr?.ads,
                  isDirector: tr?.director,
                  title: params.title,
                  origTitle: params.origTitle,
                  year: params.year,
                  translatorName: tr?.name,
                  subtitlesOnly: true,
                });
                return stream?.subtitles;
              },
              { earlyStop: (s) => matchSubtitleLanguageCode(s.language) === params.lang }
            )
        : undefined;
    return await fetchSubtitleTrack(params, fetch, loadVoiceoverSubtitles);
  });

  ipcMain.handle(IPC_CHANNELS.CHECK_MIRRORS, async () => {
    const provider = providerManager.getProvider();
    const curSettings = db.getSettings();
    const cleanedMirrors = (curSettings.app?.mirrors || DEFAULT_MIRRORS).filter((m) => !isBadMirrorUrl(m));
    const animeMirrors = Array.from(new Set(ANIME_MIRROR_SEEDS.filter((m) => !isBadMirrorUrl(m))));
    const animeSet = new Set(animeMirrors);
    const mainMirrors = Array.from(
      new Set([...OPEN_MIRROR_SEEDS, ...HDREZKA_MIRRORS, ...RETIRED_MIRRORS, ...cleanedMirrors])
    ).filter((m) => !animeSet.has(m));
    const allToCheck = Array.from(new Set([...mainMirrors, ...animeMirrors]));
    const statuses = await provider.checkMirrors(allToCheck);
    const mainStatuses = statuses.filter((s) => !animeSet.has(s.url));
    const animeStatuses = statuses
      .filter((s) => animeSet.has(s.url))
      .sort((a, b) => {
        const rank = (s: typeof a) => (s.isAvailable ? (s.needsVerification ? 1 : 0) : 2);
        const diff = rank(a) - rank(b);
        return diff !== 0 ? diff : a.latencyMs - b.latencyMs;
      });
    const isRezkaOpen = (url: string) =>
      !animeSet.has(url) &&
      !url.includes('kinobase.org') &&
      !url.includes('kinovod.pro') &&
      !url.includes('kinogo.') &&
      !url.includes('hdstudio.org') &&
      !url.includes('mover.uz');
    const sortedClean = sortWorkingMirrorsByLatency(mainStatuses, isRezkaOpen);

    if (sortedClean.length > 0) {
      const prunedMirrors = sortedClean.map((s) => s.url);
      // Always activate the lowest-ping verified working mirror
      const nextActive = sortedClean[0].url;
      provider.setMirrors(prunedMirrors);
      provider.setActiveMirror(nextActive);
      if (
        nextActive !== curSettings.app?.activeMirror ||
        prunedMirrors.join('|') !== (curSettings.app?.mirrors || []).join('|')
      ) {
        db.saveSettings({
          app: {
            ...curSettings.app,
            activeMirror: nextActive,
            mirrors: prunedMirrors,
          },
        });
      }
      return [...sortedClean, ...animeStatuses];
    }

    const reachableMain = mainStatuses
      .filter((s) => s.isAvailable)
      .sort((a, b) => a.latencyMs - b.latencyMs);
    const fallbackMirrors = reachableMain.length > 0 ? reachableMain.map((s) => s.url) : mainMirrors;
    const fallbackActive = fallbackMirrors.includes(curSettings.app?.activeMirror)
      ? curSettings.app.activeMirror
      : (fallbackMirrors[0] || curSettings.app?.activeMirror);
    provider.setMirrors(fallbackMirrors);
    if (fallbackActive) provider.setActiveMirror(fallbackActive);
    if (
      !curSettings.app?.mirrors ||
      fallbackMirrors.join('|') !== curSettings.app.mirrors.join('|') ||
      fallbackActive !== curSettings.app?.activeMirror
    ) {
      db.saveSettings({
        app: {
          ...curSettings.app,
          activeMirror: fallbackActive,
          mirrors: fallbackMirrors,
        },
      });
    }
    return [...mainStatuses, ...animeStatuses];
  });

  ipcMain.handle(IPC_CHANNELS.FIND_ONLINE_MIRRORS, async () => {
    const provider = providerManager.getProvider();
    const result = await provider.findOnlineMirrors();
    const best = provider.getActiveMirror();
    const curSettings = db.getSettings();
    const merged = Array.from(
      new Set([...(provider.getMirrors() || [])].filter((m) => !isBadMirrorUrl(m)))
    );
    const nextActive = merged.includes(best)
      ? best
      : merged.includes(curSettings.app?.activeMirror)
        ? curSettings.app.activeMirror
        : (merged[0] || curSettings.app?.activeMirror);
    if (merged.length > 0) {
      provider.setMirrors(merged);
      if (nextActive) provider.setActiveMirror(nextActive);
      if (
        nextActive !== curSettings.app?.activeMirror ||
        merged.join('|') !== (curSettings.app?.mirrors || []).join('|')
      ) {
        db.saveSettings({
          app: {
            ...curSettings.app,
            activeMirror: nextActive,
            mirrors: merged,
          },
        });
      }
    }
    return { ...result, all: provider.getMirrors() };
  });

  ipcMain.handle(IPC_CHANNELS.SET_ACTIVE_MIRROR, async (_, mirror: string) => {
    const provider = providerManager.getProvider();
    let cleanUrl = '';
    try {
      const parsed = new URL((mirror || '').trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return provider.getActiveMirror();
      }
      cleanUrl = `${parsed.origin}${parsed.pathname === '/' ? '' : parsed.pathname}`.replace(/\/$/, '');
    } catch {
      return provider.getActiveMirror();
    }
    const animeSet = new Set(ANIME_MIRROR_SEEDS.map((m) => m.replace(/\/$/, '').toLowerCase()));
    if (!cleanUrl || isBadMirrorUrl(cleanUrl) || animeSet.has(cleanUrl.toLowerCase())) {
      return provider.getActiveMirror();
    }
    const [status] = await provider.checkMirrors([cleanUrl]);
    const curSettings = db.getSettings();
    const curMirrors = curSettings.app?.mirrors || [];
    if (!status || !status.isAvailable || status.needsVerification) {
      // Drop broken/protected mirror from selectable list and retain current working mirror
      const pruned = curMirrors.filter((m) => m.replace(/\/$/, '').toLowerCase() !== cleanUrl.toLowerCase());
      if (pruned.length > 0 && pruned.length !== curMirrors.length) {
        provider.setMirrors(pruned);
        db.saveSettings({ app: { ...curSettings.app, mirrors: pruned } });
      }
      return provider.getActiveMirror();
    }
    const hasExact = curMirrors.some((m) => m.replace(/\/$/, '').toLowerCase() === cleanUrl.toLowerCase());
    const nextMirrors = hasExact
      ? curMirrors.map((m) => (m.replace(/\/$/, '').toLowerCase() === cleanUrl.toLowerCase() ? cleanUrl : m))
      : [...curMirrors, cleanUrl];
    provider.setMirrors(nextMirrors);
    provider.setActiveMirror(cleanUrl);
    db.saveSettings({
      app: { ...curSettings.app, activeMirror: cleanUrl, mirrors: nextMirrors },
    });
    return provider.getActiveMirror();
  });

  // Opens the mirror in a visible window so the user passes the site's bot check; cookies land in the shared session
  ipcMain.handle(IPC_CHANNELS.VERIFY_MIRROR, async (event, targetMirrorOrUrl?: string) => {
    const activeMirror = providerManager.getProvider().getActiveMirror();
    let mirror = activeMirror;
    let loadUrl = activeMirror;

    const rawTarget = targetMirrorOrUrl?.trim();
    if (rawTarget) {
      if (rawTarget.startsWith('http')) {
        try {
          const parsed = new URL(rawTarget);
          if (parsed.pathname && parsed.pathname.length > 1) {
            // Target is a specific page URL: use activeMirror as origin
            mirror = activeMirror;
            loadUrl = `${activeMirror}${parsed.pathname}${parsed.search}`;
          } else {
            // Target is a mirror origin
            mirror = parsed.origin;
            loadUrl = parsed.origin;
          }
        } catch (_) {
          loadUrl = activeMirror;
          mirror = activeMirror;
        }
      } else if (rawTarget.startsWith('/') && rawTarget.includes('.html')) {
        mirror = activeMirror;
        loadUrl = `${activeMirror}${rawTarget}`;
      } else {
        const id = rawTarget.replace(/[^\d]/g, '');
        const canonical = id ? (providerManager.getProvider() as any).mediaUrlCache?.get(id) : '';
        if (canonical && canonical.startsWith('http')) {
          try {
            const parsed = new URL(canonical);
            loadUrl = `${activeMirror}${parsed.pathname}`;
          } catch (_) {
            loadUrl = canonical;
          }
        } else {
          loadUrl = activeMirror;
        }
        mirror = activeMirror;
      }
    }

    // Normalize known dead/broken/phishing mirrors to active stable HDRezka mirror
    if (isBadMirrorUrl(mirror)) {
      mirror = DEFAULT_MIRRORS[0];
      loadUrl = DEFAULT_MIRRORS[0];
      providerManager.getProvider().setActiveMirror(mirror);
      db.saveSettings({ app: { ...db.getSettings().app, activeMirror: mirror } });
    }

    // Proactively clear stale verification cookies for this mirror host to avoid HTTP 500
    await clearStaleAnubisCookies(mirror);

    return new Promise<boolean>((resolve) => {
      const win = new BrowserWindow({
        width: 1040,
        height: 760,
        center: true,
        title: `Проверка HDRezka — ${mirror}`,
        backgroundColor: '#090a0f',
        autoHideMenuBar: true,
        show: true,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
        },
      });

      win.focus();

      let isClosed = false;
      let stableContentTicks = 0;

      // Injects the interactive top control bar into the verification page
      const injectVerifyBar = async () => {
        if (isClosed || win.isDestroyed()) return;
        try {
          await win.webContents.executeJavaScript(`
            (() => {
              if (document.getElementById('hdrezka-verify-banner')) return;
              const banner = document.createElement('div');
              banner.id = 'hdrezka-verify-banner';
              banner.style.cssText = 'position:fixed;top:0;left:0;right:0;height:48px;background:#12131a;color:#fff;z-index:2147483647;display:flex;align-items:center;justify-content:space-between;padding:0 16px;border-bottom:2px solid #e50914;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;box-shadow:0 4px 20px rgba(0,0,0,0.6);user-select:none;box-sizing:border-box;';
              banner.innerHTML = \`
                <div style="display:flex;align-items:center;gap:12px;min-width:0;">
                  <span style="font-weight:900;color:#e50914;font-size:14px;letter-spacing:0.5px;flex-shrink:0;">HDREZKA</span>
                  <span id="hdrezka-verify-status" style="font-size:12px;color:#d1d5db;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                    Пройдите проверку на странице ниже (если требуется). Когда появится сайт, нажмите «Готово».
                  </span>
                </div>
                <div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">
                  <button id="hdrezka-verify-reload" style="background:rgba(255,255,255,0.08);color:#d1d5db;border:1px solid rgba(255,255,255,0.2);border-radius:8px;padding:6px 12px;font-size:12px;cursor:pointer;">⟳ Обновить</button>
                  <button id="hdrezka-verify-done" style="background:#e50914;color:#fff;border:none;border-radius:8px;padding:7px 18px;font-size:12px;font-weight:bold;cursor:pointer;box-shadow:0 0 12px rgba(229,9,20,0.4);">✓ Я прошёл проверку</button>
                </div>
              \`;
              document.documentElement.appendChild(banner);
              if (document.body) {
                document.body.style.paddingTop = '52px';
              }
              const reloadBtn = document.getElementById('hdrezka-verify-reload');
              if (reloadBtn) reloadBtn.onclick = () => window.location.reload();
              const doneBtn = document.getElementById('hdrezka-verify-done');
              if (doneBtn) doneBtn.onclick = () => { window.__hdrezka_verify_done = true; };
            })()
          `);
        } catch (_) {}
      };

      const closeAndResolve = async () => {
        if (isClosed) return;
        isClosed = true;
        clearInterval(timer);
        await session.defaultSession.cookies.flushStore().catch(() => {});
        providerManager.getProvider().setActiveMirror(mirror);
        db.saveSettings({ app: { ...db.getSettings().app, activeMirror: mirror } });
        if (!win.isDestroyed()) {
          win.close();
        }
        resolve(true);
      };

      const checkState = async () => {
        if (isClosed || win.isDestroyed()) return;
        try {
          await injectVerifyBar();

          const result = await win.webContents.executeJavaScript(`
            (() => {
              const isDoneClicked = !!window.__hdrezka_verify_done;
              const hasRezkaContent = !!(
                document.querySelector('.b-content') ||
                document.querySelector('.b-post') ||
                document.querySelector('.b-top') ||
                document.querySelector('#search-field') ||
                document.querySelector('.b-users__login') ||
                document.querySelector('.b-sidecover')
              );
              const isChallengeActive = !!(
                document.querySelector('#anubis_challenge') ||
                document.querySelector('#anubis-main') ||
                document.querySelector('#anubis_version') ||
                document.querySelector('#anubis_base_prefix') ||
                document.querySelector('a[href*="anubis.techaro.lol"]') ||
                document.querySelector('script[src*="anubis"]') ||
                document.querySelector('#challenge-running') ||
                document.querySelector('.cf-browser-verification') ||
                document.querySelector('#cf-wrapper') ||
                document.querySelector('iframe[src*="challenges.cloudflare.com"]') ||
                (document.title && (
                  document.title.includes('Проверяем, что вы не бот') ||
                  document.title.includes("Making sure you're not a bot") ||
                  document.title.includes('Just a moment') ||
                  document.title.includes('Один момент') ||
                  document.title.includes('Attention Required')
                ))
              );
              const isSuccessScreen = !!document.getElementById('hdrezka-btn-finish');

              const statusEl = document.getElementById('hdrezka-verify-status');
              const doneBtn = document.getElementById('hdrezka-verify-done');
              if (statusEl && doneBtn) {
                if (hasRezkaContent || isSuccessScreen) {
                  statusEl.textContent = '✓ Проверка успешно пройдена! Нажмите «Готово» или окно закроется автоматически.';
                  statusEl.style.color = '#34d399';
                  doneBtn.style.background = '#10b981';
                  doneBtn.style.boxShadow = '0 0 12px rgba(16,185,129,0.5)';
                  doneBtn.textContent = '✓ Готово (Закрыть)';
                } else if (isChallengeActive) {
                  statusEl.textContent = '⏳ Выполняется проверка защиты... Решите капчу на странице, если требуется.';
                  statusEl.style.color = '#fbbf24';
                }
              }

              return { isDoneClicked, hasRezkaContent, isChallengeActive, isSuccessScreen };
            })()
          `).catch(() => ({ isDoneClicked: false, hasRezkaContent: false, isChallengeActive: false, isSuccessScreen: false }));

          // 1. User explicitly clicked "Я прошёл проверку" or "Завершить"
          if (result.isDoneClicked) {
            closeAndResolve();
            return;
          }

          // 2. If a challenge is active, NEVER auto-close. Reset stability ticks.
          if (result.isChallengeActive) {
            stableContentTicks = 0;
            return;
          }

          // 3. Real Rezka content or success confirmation screen is stable
          if (result.hasRezkaContent || result.isSuccessScreen) {
            stableContentTicks++;
            if (stableContentTicks >= 4) {
              closeAndResolve();
              return;
            }
          } else {
            stableContentTicks = 0;
          }
        } catch (_) {}
      };

      // Handles HTTP 500 empty screen from upstream Express when Anubis passes
      const renderSuccessScreen = async () => {
        if (isClosed || win.isDestroyed()) return;
        try {
          await win.webContents.executeJavaScript(`
            (() => {
              if (document.getElementById('hdrezka-btn-finish')) return;
              document.documentElement.innerHTML = \`
                <head>
                  <title>Проверка пройдена — HDRezka</title>
                  <meta charset="utf-8">
                </head>
                <body style="margin:0;padding:0;background:#090a0f;color:#fff;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;box-sizing:border-box;user-select:none;">
                  <div style="width:72px;height:72px;border-radius:50%;background:rgba(16,185,129,0.15);border:2px solid #10b981;display:flex;align-items:center;justify-content:center;margin-bottom:20px;box-shadow:0 0 30px rgba(16,185,129,0.3);">
                    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
                  </div>
                  <h2 style="font-size:22px;font-weight:900;margin:0 0 10px 0;color:#fff;letter-spacing:0.3px;">Проверка защиты успешно пройдена!</h2>
                  <p style="font-size:14px;color:#9ca3af;max-width:460px;line-height:1.6;margin:0 0 28px 0;text-align:center;">
                    Токен защиты получен и сохранён в сессии приложения. Вы можете нажать кнопку ниже, чтобы вернуться к просмотру.
                  </p>
                  <button id="hdrezka-btn-finish" style="background:linear-gradient(to right,#e50914,#ea580c);color:#fff;border:none;border-radius:14px;padding:14px 36px;font-size:14px;font-weight:bold;cursor:pointer;box-shadow:0 4px 20px rgba(229,9,20,0.5);transition:transform 0.15s ease;">
                    ✓ Завершить и вернуться в приложение
                  </button>
                </body>
              \`;
              const btn = document.getElementById('hdrezka-btn-finish');
              if (btn) btn.onclick = () => { window.__hdrezka_verify_done = true; };
            })()
          `);
        } catch (_) {}
      };

      win.webContents.on('did-navigate', async (e, url, statusCode) => {
        if (statusCode === 500) {
          mirror = OPEN_MIRROR_SEEDS[0];
          await renderSuccessScreen();
          await injectVerifyBar();
          setTimeout(checkState, 300);
        }
      });

      const timer = setInterval(checkState, 800);
      win.webContents.on('did-finish-load', () => {
        injectVerifyBar();
        setTimeout(checkState, 500);
      });

      win.on('closed', async () => {
        if (!isClosed) {
          isClosed = true;
          clearInterval(timer);
          await session.defaultSession.cookies.flushStore().catch(() => {});
          providerManager.getProvider().setActiveMirror(mirror);
          db.saveSettings({ app: { ...db.getSettings().app, activeMirror: mirror } });
          resolve(true);
        }
      });

      win.webContents.setUserAgent(BROWSER_USER_AGENT);
      win.loadURL(loadUrl).catch(() => {});
    });
  });

  // --- Watch History ---
  ipcMain.handle(IPC_CHANNELS.GET_WATCH_HISTORY, (_, limit?: number) => {
    return db.getWatchHistory(limit);
  });

  ipcMain.handle(IPC_CHANNELS.SAVE_WATCH_HISTORY, (_, entry: WatchHistoryEntry) => {
    db.saveWatchHistory(entry);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.DELETE_WATCH_HISTORY, (_, id: string) => {
    db.deleteWatchHistory(id);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.CLEAR_WATCH_HISTORY, () => {
    db.clearWatchHistory();
    return true;
  });

  // --- Playback Progress ---
  ipcMain.handle(IPC_CHANNELS.GET_PROGRESS, (_, mediaId: string, season = 0, episode = 0) => {
    return db.getProgress(mediaId, season, episode);
  });

  ipcMain.handle(IPC_CHANNELS.SAVE_PROGRESS, (_, mediaId: string, season = 0, episode = 0, currentTime = 0, duration = 0) => {
    db.saveProgress(mediaId, season, episode, currentTime, duration);
    return true;
  });

  // --- Favorites ---
  ipcMain.handle(IPC_CHANNELS.GET_FAVORITES, () => {
    return db.getFavorites();
  });

  ipcMain.handle(IPC_CHANNELS.ADD_FAVORITE, (_, item: FavoriteItem) => {
    db.addFavorite(item);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.REMOVE_FAVORITE, (_, mediaId: string) => {
    db.removeFavorite(mediaId);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.IS_FAVORITE, (_, mediaId: string) => {
    return db.isFavorite(mediaId);
  });

  // --- Collections ---
  ipcMain.handle(IPC_CHANNELS.GET_COLLECTIONS, () => {
    return db.getCollections();
  });

  ipcMain.handle(IPC_CHANNELS.CREATE_COLLECTION, (_, name: string, description?: string) => {
    return db.createCollection(name, description);
  });

  ipcMain.handle(IPC_CHANNELS.RENAME_COLLECTION, (_, id: string, name: string) => {
    db.renameCollection(id, name);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.DELETE_COLLECTION, (_, id: string) => {
    db.deleteCollection(id);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.GET_COLLECTION_ITEMS, (_, collectionId: string) => {
    return db.getCollectionItems(collectionId);
  });

  ipcMain.handle(IPC_CHANNELS.ADD_TO_COLLECTION, (_, item: CollectionItem) => {
    db.addToCollection(item);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.REMOVE_FROM_COLLECTION, (_, collectionId: string, mediaId: string) => {
    db.removeFromCollection(collectionId, mediaId);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.EXPORT_DATA, () => {
    return db.exportData();
  });

  ipcMain.handle(IPC_CHANNELS.IMPORT_DATA, (_, jsonString: string) => {
    return db.importData(jsonString);
  });

  // --- Search History ---
  ipcMain.handle(IPC_CHANNELS.GET_SEARCH_HISTORY, (_, limit?: number) => {
    return db.getSearchHistory(limit);
  });

  ipcMain.handle(IPC_CHANNELS.ADD_SEARCH_HISTORY, (_, query: string) => {
    db.addSearchHistory(query);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.DELETE_SEARCH_HISTORY, (_, query: string) => {
    db.deleteSearchHistory(query);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.CLEAR_SEARCH_HISTORY, () => {
    db.clearSearchHistory();
    return true;
  });

  // --- User Settings ---
  ipcMain.handle(IPC_CHANNELS.GET_SETTINGS, () => {
    const s = db.getSettings();
    if (s.app?.mirrors) {
      const cleaned = s.app.mirrors.filter((m) => !isBadMirrorUrl(m));
      const finalMirrors = cleaned.length > 0 ? cleaned : [...OPEN_MIRROR_SEEDS];
      const nextActive =
        !s.app.activeMirror || isBadMirrorUrl(s.app.activeMirror) || !finalMirrors.includes(s.app.activeMirror)
          ? finalMirrors[0]
          : s.app.activeMirror;
      if (finalMirrors.join('|') !== s.app.mirrors.join('|') || nextActive !== s.app.activeMirror) {
        return db.saveSettings({ app: { ...s.app, activeMirror: nextActive, mirrors: finalMirrors } });
      }
    }
    return s;
  });

  ipcMain.handle(IPC_CHANNELS.SAVE_SETTINGS, (_, settings: Partial<UserSettings>) => {
    const updated = db.saveSettings(settings);
    if (settings.app?.mirrors) {
      providerManager.getProvider().setMirrors(settings.app.mirrors.filter((m) => !isBadMirrorUrl(m)));
    }
    if (settings.app?.activeMirror) {
      providerManager.getProvider().setActiveMirror(settings.app.activeMirror);
    }
    if (settings.sync) {
      startLanSyncServer(db, (peerName) => {
        getMainWindow()?.webContents.send(IPC_CHANNELS.SYNC_ON_UPDATED, { peerName, at: Date.now() });
      });
    }
    return updated;
  });

  // --- Updates & Cache ---
  let isDownloading = false;

  function downloadFile(url: string, destPath: string, onProgress: (transferred: number, total: number) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      let isDone = false;
      const finishOnce = (err?: any) => {
        if (isDone) return;
        isDone = true;
        if (err) {
          fs.unlink(destPath, () => {});
          reject(err);
        } else {
          resolve();
        }
      };

      const makeRequest = (currentUrl: string, redirectCount = 0) => {
        if (redirectCount > 8) {
          return finishOnce(new Error('Too many redirects'));
        }
        const client = currentUrl.startsWith('https') ? https : http;
        const req = client.get(
          currentUrl,
          {
            headers: {
              'User-Agent': 'HDRezka-App',
              'Accept': 'application/octet-stream, */*',
            },
          },
          (res) => {
            if ([301, 302, 303, 307, 308].includes(res.statusCode || 0) && res.headers.location) {
              res.resume();
              return makeRequest(res.headers.location, redirectCount + 1);
            }
            if ((res.statusCode || 0) >= 400) {
              return finishOnce(new Error(`Download failed with status ${res.statusCode}`));
            }
            const total = parseInt(res.headers['content-length'] || '0', 10);
            let transferred = 0;
            const file = fs.createWriteStream(destPath);

            res.on('data', (chunk: Buffer) => {
              transferred += chunk.length;
              onProgress(transferred, total);
              if (total > 0 && transferred >= total) {
                setTimeout(() => finishOnce(), 250);
              }
            });

            res.pipe(file);

            file.on('finish', () => {
              finishOnce();
            });

            file.on('error', (err) => {
              finishOnce(err);
            });

            res.on('error', (err) => {
              finishOnce(err);
            });
          }
        );

        req.on('error', (err) => {
          finishOnce(err);
        });

        req.setTimeout(60000, () => {
          req.destroy(new Error('Download connection timeout'));
        });
      };

      makeRequest(url);
    });
  }

  ipcMain.handle(IPC_CHANNELS.CHECK_FOR_UPDATES, async (): Promise<UpdateInfo> => {
    const currentVersion = app.getVersion() || APP_VERSION;
    const channel = db.getSettings().app?.updateChannel === 'dev' ? 'dev' : 'stable';
    try {
      const portable = isPortableRuntime();
      const resolved = await resolveLatestRelease(channel, portable);
      if (!resolved) {
        return { currentVersion, latestVersion: currentVersion, hasUpdate: false, channel };
      }

      const hasUpdate = compareVersions(resolved.tag, currentVersion) > 0;
      const updateTier = hasUpdate ? getUpdateTier(currentVersion, resolved.tag) || undefined : undefined;
      return {
        currentVersion,
        latestVersion: resolved.tag,
        hasUpdate,
        updateTier,
        isPortable: portable,
        channel,
        isPrerelease: resolved.isPrerelease,
        releaseNotes: resolved.releaseNotes,
        releaseDate: resolved.releaseDate,
        downloadUrl: resolved.isPrerelease ? resolved.htmlUrl : GITHUB_RELEASES_LATEST_URL,
        assetName: resolved.assetName,
        assetUrl: resolved.assetUrl,
        assetSize: resolved.assetSize,
      };
    } catch (e) {
      console.warn('[AutoUpdate] Check failed:', e);
    }

    return {
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      channel,
    };
  });

  ipcMain.handle(
    IPC_CHANNELS.DOWNLOAD_UPDATE,
    async (_, assetUrl?: string): Promise<{ success: boolean; filePath?: string; openedInBrowser?: boolean; error?: string }> => {
      if (isDownloading) {
        return { success: false, error: 'Download already in progress' };
      }

      let targetUrl = assetUrl;
      const portable = isPortableRuntime();
      const channel = db.getSettings().app?.updateChannel === 'dev' ? 'dev' : 'stable';
      let targetFileName = portable ? 'HDREZKA-Portable-update.exe' : 'HDREZKA-Setup-update.exe';

      if (!targetUrl) {
        try {
          const resolved = await resolveLatestRelease(channel, portable);
          if (resolved?.assetUrl) {
            targetUrl = resolved.assetUrl;
            targetFileName = resolved.assetName || targetFileName;
          }
        } catch (err: any) {
          return { success: false, error: err?.message || 'Could not fetch release asset URL' };
        }
      }

      if (!targetUrl) {
        // If no direct .exe asset is attached to GitHub release yet,
        // open the GitHub releases page in default browser
        const fallbackUrl = GITHUB_RELEASES_LATEST_URL;
        shell.openExternal(fallbackUrl);
        return {
          success: true,
          openedInBrowser: true,
          error: 'Файл обновления формируется на CI/CD или доступен на странице релиза GitHub.',
        };
      }

      const tempDir = app.getPath('temp');
      const destPath = path.join(tempDir, targetFileName);
      isDownloading = true;
      const win = getMainWindow();

      try {
        win?.webContents.send(IPC_CHANNELS.ON_UPDATE_PROGRESS, {
          percent: 0,
          transferredBytes: 0,
          totalBytes: 0,
          status: 'downloading',
        } as UpdateProgress);

        let lastReport = 0;
        await downloadFile(targetUrl, destPath, (transferred, total) => {
          const now = Date.now();
          if (now - lastReport > 200 || transferred === total) {
            lastReport = now;
            const percent = total > 0 ? Math.round((transferred / total) * 100) : 0;
            win?.webContents.send(IPC_CHANNELS.ON_UPDATE_PROGRESS, {
              percent,
              transferredBytes: transferred,
              totalBytes: total,
              status: 'downloading',
              filePath: destPath,
            } as UpdateProgress);
          }
        });

        downloadedUpdatePath = destPath;
        const finalStat = await fs.promises.stat(destPath).catch(() => null);
        const finalSize = finalStat ? finalStat.size : 0;
        win?.webContents.send(IPC_CHANNELS.ON_UPDATE_PROGRESS, {
          percent: 100,
          transferredBytes: finalSize,
          totalBytes: finalSize,
          status: 'ready',
          filePath: destPath,
        } as UpdateProgress);

        return { success: true, filePath: destPath };
      } catch (err: any) {
        win?.webContents.send(IPC_CHANNELS.ON_UPDATE_PROGRESS, {
          percent: 0,
          transferredBytes: 0,
          totalBytes: 0,
          status: 'error',
          error: err?.message || 'Download failed',
        } as UpdateProgress);
        return { success: false, error: err?.message };
      } finally {
        isDownloading = false;
      }
    }
  );

  let justUpdatedFlag = process.argv.includes('--just-updated') || process.argv.includes('--updated');

  ipcMain.handle(IPC_CHANNELS.CHECK_JUST_UPDATED, () => {
    const flag = justUpdatedFlag;
    justUpdatedFlag = false;
    return flag;
  });

  ipcMain.handle(IPC_CHANNELS.SCHEDULE_UPDATE_ON_EXIT, (_, enabled = true) => {
    if (!enabled) {
      pendingUpdateOnExit = false;
      return false;
    }
    if (downloadedUpdatePath && fs.existsSync(downloadedUpdatePath)) {
      pendingUpdateOnExit = true;
      return true;
    }
    return false;
  });

  ipcMain.handle(IPC_CHANNELS.INSTALL_UPDATE, async () => {
    // Save a comprehensive library & settings safety backup before proceeding with installer
    try {
      db.createSafetyBackup();
    } catch (e) {
      console.warn('[AutoUpdate] Safety backup warning:', e);
    }
    if (!downloadedUpdatePath || !fs.existsSync(downloadedUpdatePath)) {
      const tempDir = app.getPath('temp');
      const candidatePaths = isPortableRuntime()
        ? [path.join(tempDir, 'HDREZKA-Portable-update.exe')]
        : [
            path.join(tempDir, 'HDREZKA-Setup-update.exe'),
            path.join(tempDir, 'HDREZKA-Setup.exe'),
          ];
      const found = candidatePaths.find((p) => fs.existsSync(p));
      if (found) {
        downloadedUpdatePath = found;
      } else {
        return false;
      }
    }
    const win = getMainWindow();
    const installerPath = downloadedUpdatePath;
    pendingUpdateOnExit = false;
    try {
      // Notify UI that installation process has begun
      win?.webContents.send(IPC_CHANNELS.ON_UPDATE_PROGRESS, {
        percent: 100,
        transferredBytes: 0,
        totalBytes: 0,
        status: 'installing',
      } as UpdateProgress);

      const launchResult = await launchUpdateInstaller(installerPath, { relaunch: true });

      if (!launchResult.ok) {
        const msg =
          'Windows заблокировал запуск установщика (Smart App Control / политика безопасности). Откройте страницу релиза на GitHub для ручной установки.';
        win?.webContents.send(IPC_CHANNELS.ON_UPDATE_PROGRESS, {
          percent: 0,
          transferredBytes: 0,
          totalBytes: 0,
          status: 'error',
          error: msg,
        } as UpdateProgress);
        console.error('[AutoUpdate] Native installer launch failed:', launchResult.error);
        return false;
      }

      setTimeout(() => {
        app.quit();
      }, 600);
      return true;
    } catch (e: any) {
      console.error('[AutoUpdate] Launch installer failed:', e);
      win?.webContents.send(IPC_CHANNELS.ON_UPDATE_PROGRESS, {
        percent: 0,
        transferredBytes: 0,
        totalBytes: 0,
        status: 'error',
        error: e?.message || 'Не удалось запустить установщик обновления.',
      } as UpdateProgress);
      return false;
    }
  });

  ipcMain.handle(IPC_CHANNELS.OPEN_EXTERNAL_URL, (_, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      return shell.openExternal(url).then(() => true).catch(() => false);
    }
    return false;
  });

  ipcMain.handle(IPC_CHANNELS.BROWSER_SET_ADBLOCK, (_, enabled: boolean) => {
    return setBrowserAdBlockEnabled(enabled);
  });

  ipcMain.handle(IPC_CHANNELS.BROWSER_GET_ADBLOCK, () => {
    return getBrowserAdBlockStats();
  });

  ipcMain.handle(IPC_CHANNELS.CLEAR_CACHE, async () => {
    const win = getMainWindow();
    if (win) {
      await win.webContents.session.clearCache();
      await win.webContents.session.clearStorageData({
        storages: ['cachestorage', 'serviceworkers'],
      });
      return true;
    }
    return false;
  });

  // --- Auto-Sync (PC <-> Android) ---
  const notifyRendererSynced = (peerName: string) => {
    getMainWindow()?.webContents.send(IPC_CHANNELS.SYNC_ON_UPDATED, { peerName, at: Date.now() });
  };
  startLanSyncServer(db, notifyRendererSynced);

  ipcMain.handle(IPC_CHANNELS.SYNC_GET_STATUS, () => {
    return getDesktopSyncStatus(db);
  });

  ipcMain.handle(IPC_CHANNELS.SYNC_NOW, async () => {
    return await runDesktopCloudSync(db, notifyRendererSynced);
  });

  ipcMain.handle(IPC_CHANNELS.SYNC_APPLY_CODE, async (_, code: string) => {
    const parsed = parseSyncCode(code);
    if (!parsed) {
      return { ok: false, error: 'Invalid sync code format' };
    }
    const current = db.getSettings();
    const nextSync = {
      ...createDefaultSyncConfig('windows'),
      ...(current.sync || {}),
      enabled: !db.isActiveProfileLocalOnly(),
      mode: 'lan' as const,
      lanHostUrl: parsed.hostUrl,
      lanPin: parsed.pin,
    };
    db.saveSettings({ sync: nextSync });
    return { ok: true, status: getDesktopSyncStatus(db) };
  });

  // --- Local Profiles (isolated profiles without sync) ---
  ipcMain.handle(IPC_CHANNELS.PROFILES_LIST, () => {
    return db.getProfiles();
  });

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_CREATE,
    (_, input: { name: string; localOnly?: boolean; avatarColor?: string; avatarEmoji?: string }) => {
      const created = db.createProfile(input || { name: 'Local' });
      return { profile: created, ...db.getProfiles() };
    }
  );

  ipcMain.handle(IPC_CHANNELS.PROFILES_SWITCH, (_, profileId: string) => {
    const res = db.switchProfile(profileId);
    const nextSettings = db.getSettings();
    if (nextSettings.app?.activeMirror) {
      providerManager.getProvider().setActiveMirror(nextSettings.app.activeMirror);
    }
    startLanSyncServer(db, notifyRendererSynced);
    return { ...res, settings: nextSettings };
  });

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_UPDATE,
    (_, profileId: string, patch: { name?: string; localOnly?: boolean; avatarColor?: string; avatarEmoji?: string }) => {
      const updated = db.updateProfile(profileId, patch || {});
      return { profile: updated, ...db.getProfiles() };
    }
  );

  ipcMain.handle(IPC_CHANNELS.PROFILES_DELETE, (_, profileId: string) => {
    const ok = db.deleteProfile(profileId);
    startLanSyncServer(db, notifyRendererSynced);
    return { ok, ...db.getProfiles(), settings: db.getSettings() };
  });

  // --- Personal Google Drive Cloud Sync & Backup ---
  ipcMain.handle(
    IPC_CHANNELS.GDRIVE_AUTH_START,
    async (
      _,
      params?: { clientId?: string; clientSecret?: string; accessToken?: string; refreshToken?: string }
    ) => {
      if (db.isActiveProfileLocalOnly()) {
        return { ok: false, error: 'Active profile is local-only (sync disabled)' };
      }

      const startedProfileId = db.getActiveProfile().id;
      const curSettings = db.getSettings();
      const curSync = curSettings.sync || createDefaultSyncConfig('windows');
      const curGd = curSync.googleDrive || createDefaultGoogleDriveConfig();

      // Mode A: Direct OAuth Access Token (works immediately without custom Google Cloud OAuth Client)
      const directToken = (params?.accessToken || '').trim();
      if (directToken) {
        try {
          const email = await fetchGoogleUserEmail(directToken);
          if (db.getActiveProfile().id !== startedProfileId || db.isActiveProfileLocalOnly()) {
            return { ok: false, error: 'Profile changed during authorization' };
          }
          const nextGd = {
            ...curGd,
            enabled: true,
            connected: true,
            accessToken: directToken,
            refreshToken: (params?.refreshToken || curGd.refreshToken || '').trim(),
            clientId: (params?.clientId || curGd.clientId || '').trim(),
            clientSecret: (params?.clientSecret || curGd.clientSecret || '').trim(),
            accountEmail: email || curGd.accountEmail || '',
            expiresAt: Date.now() + 55 * 60 * 1000,
          };
          db.saveSettings({ sync: { ...curSync, googleDrive: nextGd } });
          const status = await runDesktopGoogleDriveSync(db, notifyRendererSynced);
          if (status.googleDrive?.error) {
            // Roll back invalid token so UI does not falsely show "Connected"
            if (db.getActiveProfile().id === startedProfileId) {
              db.saveSettings({ sync: { ...curSync, googleDrive: curGd } });
            }
            return {
              ok: false,
              error: status.googleDrive.error,
              status: getDesktopSyncStatus(db),
              settings: db.getSettings(),
            };
          }
          return { ok: true, email: nextGd.accountEmail, status, settings: db.getSettings() };
        } catch (err: any) {
          if (db.getActiveProfile().id === startedProfileId) {
            db.saveSettings({ sync: { ...curSync, googleDrive: curGd } });
          }
          return { ok: false, error: err?.message || 'Google Drive connection failed' };
        }
      }

      // Mode B: Standard OAuth 2.0 PKCE Loopback Flow in system default browser
      const builtIn = getBuiltInGoogleOAuthConfig();
      const explicitClientId = (params?.clientId || curGd.clientId || '').trim();
      const clientId = explicitClientId || builtIn.clientId;
      const clientSecret = (
        params?.clientSecret ||
        curGd.clientSecret ||
        (!explicitClientId ? builtIn.clientSecret : '')
      ).trim();

      if (!clientId) {
        return {
          ok: false,
          needsCredentials: true,
          error: 'Google OAuth Client ID is not configured for this build',
        };
      }

      const focusMainWindow = () => {
        try {
          const win = getMainWindow() || BrowserWindow.getAllWindows()[0];
          if (win && !win.isDestroyed()) {
            if (win.isMinimized()) win.restore();
            win.show();
            win.focus();
          }
        } catch {}
      };

      return await new Promise((resolve) => {
        const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
        const verifier = generatePkceVerifier();
        let settled = false;
        let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

        const finish = (result: any) => {
          if (settled) return;
          settled = true;
          if (timeoutHandle) clearTimeout(timeoutHandle);
          try {
            (cbServer as any).closeAllConnections?.();
            cbServer.close();
          } catch {}
          resolve(result);
        };

        const cbServer = http.createServer(async (req, res) => {
          try {
            const u = new URL(req.url || '/', 'http://127.0.0.1');
            if (u.pathname !== '/oauth/callback') {
              res.writeHead(404);
              res.end('Not found');
              return;
            }
            const errParam = u.searchParams.get('error');
            const code = u.searchParams.get('code');
            const returnedState = u.searchParams.get('state');
            if (errParam || !code || returnedState !== state) {
              res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
              res.end('<html><body style="background:#0B070A;color:#fff;font-family:sans-serif;text-align:center;padding:48px"><h2>Google Drive Authorization Cancelled</h2><p>You can close this tab and return to HDREZKA.</p></body></html>');
              focusMainWindow();
              finish({ ok: false, error: errParam || 'Authorization cancelled or state mismatch' });
              return;
            }

            const addr = cbServer.address() as any;
            const redirectUri = `http://127.0.0.1:${addr.port}/oauth/callback`;
            const tokenRes = await exchangeGoogleAuthCode({
              code,
              clientId,
              clientSecret: clientSecret || undefined,
              redirectUri,
              codeVerifier: verifier,
            });
            const email = await fetchGoogleUserEmail(tokenRes.accessToken);
            if (db.getActiveProfile().id !== startedProfileId || db.isActiveProfileLocalOnly()) {
              res.writeHead(409, { 'Content-Type': 'text/html; charset=utf-8' });
              res.end('<html><body style="background:#0B070A;color:#fff;font-family:sans-serif;text-align:center;padding:48px"><h2>Profile Changed</h2><p>Please switch back to your main profile and reconnect Google Drive.</p></body></html>');
              focusMainWindow();
              finish({ ok: false, error: 'Profile changed during authorization' });
              return;
            }
            const liveSettings = db.getSettings();
            const liveSync = liveSettings.sync || createDefaultSyncConfig('windows');
            const prevGd = liveSync.googleDrive || createDefaultGoogleDriveConfig();
            const nextGd = {
              ...prevGd,
              enabled: true,
              connected: true,
              clientId: explicitClientId ? clientId : prevGd.clientId || '',
              clientSecret: params?.clientSecret ? clientSecret : prevGd.clientSecret || '',
              accessToken: tokenRes.accessToken,
              refreshToken: tokenRes.refreshToken || liveSync.googleDrive?.refreshToken || '',
              expiresAt: tokenRes.expiresAt,
              accountEmail: email || '',
            };
            db.saveSettings({ sync: { ...liveSync, googleDrive: nextGd } });
            const status = await runDesktopGoogleDriveSync(db, notifyRendererSynced);
            if (status.googleDrive?.error) {
              if (db.getActiveProfile().id === startedProfileId) {
                db.saveSettings({ sync: { ...liveSync, googleDrive: prevGd } });
              }
              res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
              res.end('<html><body style="background:#0B070A;color:#fff;font-family:sans-serif;text-align:center;padding:48px"><h2>Google Drive Sync Failed</h2></body></html>');
              focusMainWindow();
              finish({ ok: false, error: status.googleDrive.error, status: getDesktopSyncStatus(db) });
              return;
            }

            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<html><body style="background:#0B070A;color:#fff;font-family:sans-serif;text-align:center;padding:48px"><h2 style="color:#34d399">HDREZKA + Google Drive Connected!</h2><p>Folder <b>HDREZKA</b> and backup files are ready. You can close this tab and return to the app.</p></body></html>');
            focusMainWindow();
            finish({ ok: true, email, status, settings: db.getSettings() });
          } catch (err: any) {
            res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<html><body style="background:#0B070A;color:#fff;font-family:sans-serif;text-align:center;padding:48px"><h2>Authorization Error</h2></body></html>');
            focusMainWindow();
            finish({ ok: false, error: err?.message || 'Google OAuth failed' });
          }
        });

        cbServer.listen(0, '127.0.0.1', async () => {
          try {
            const addr = cbServer.address() as any;
            const redirectUri = `http://127.0.0.1:${addr.port}/oauth/callback`;
            const challenge = await computePkceChallenge(verifier);
            const authUrl = buildGoogleOAuthUrl({
              clientId,
              redirectUri,
              codeChallenge: challenge,
              state,
            });
            await shell.openExternal(authUrl);
            timeoutHandle = setTimeout(() => {
              finish({ ok: false, error: 'Google Drive authorization timed out' });
            }, 180_000);
          } catch (err: any) {
            finish({ ok: false, error: err?.message || 'Failed to launch Google sign-in' });
          }
        });

        cbServer.on('error', (err) => {
          finish({ ok: false, error: err.message });
        });
      });
    }
  );

  ipcMain.handle(IPC_CHANNELS.GDRIVE_SYNC_NOW, async () => {
    return await runDesktopGoogleDriveSync(db, notifyRendererSynced);
  });

  ipcMain.handle(IPC_CHANNELS.GDRIVE_DISCONNECT, () => {
    const current = db.getSettings();
    const curSync = current.sync || createDefaultSyncConfig('windows');
    const curGd = curSync.googleDrive || createDefaultGoogleDriveConfig();
    db.saveSettings({
      sync: {
        ...curSync,
        googleDrive: {
          ...curGd,
          enabled: false,
          connected: false,
          accessToken: '',
          refreshToken: '',
          expiresAt: 0,
          accountEmail: '',
          folderId: '',
          fileId: '',
        },
      },
    });
    return { ok: true, status: getDesktopSyncStatus(db), settings: db.getSettings() };
  });

  // --- Wi-Fi Audio Transfer Bridge Info ---
  ipcMain.handle(IPC_CHANNELS.AUDIO_BRIDGE_GET_INFO, () => {
    const s = db.getSettings();
    const cfg = s.sync || createDefaultSyncConfig('windows');
    const port = cfg.lanServerPort || DEFAULT_SYNC_PORT;
    const status = getDesktopSyncStatus(db);
    return {
      role: 'pc' as const,
      baseUrl: `http://127.0.0.1:${port}`,
      pin: cfg.lanPin || '',
      deviceName: cfg.deviceName || 'Windows PC',
      lanServerRunning: Boolean(status.lanServerRunning),
      lanUrls: status.lanUrls || [],
    };
  });

  // --- Deep Link consumption on startup ---
  ipcMain.handle(IPC_CHANNELS.APP_GET_PENDING_DEEP_LINK, () => {
    return consumePendingDeepLink();
  });
}
