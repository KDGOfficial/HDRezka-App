import { BrowserWindow, shell, session, screen } from 'electron';
import path from 'path';
import { ProviderManager } from '../core/providers/manager';
import { BROWSER_USER_AGENT, IPC_CHANNELS } from '../shared/constants';
import { getDefaultWindowBounds } from '../shared/utils';

let mainWindow: BrowserWindow | null = null;

const WM_NCMOUSEMOVE = 0x00a0;
const WM_NCLBUTTONDOWN = 0x00a1;
const WM_NCLBUTTONUP = 0x00a2;
const WM_EXITSIZEMOVE = 0x0232;
const HTCAPTION = 2;

/**
 * Hooks Windows non-client messages on frameless BrowserWindow so PiP windows using native
 * `-webkit-app-region: drag` (zero-lag OS/DWM move) still receive OSD hover, leave, and single-click events.
 */
export function attachPipNativeHooks(win: BrowserWindow): () => void {
  if (typeof win.hookWindowMessage !== 'function') return () => {};

  let lastNcX = Number.NaN;
  let lastNcY = Number.NaN;
  let lastHoverSentAt = 0;
  let leaveTimer: ReturnType<typeof setInterval> | null = null;
  let ncPress: { startBounds: { x: number; y: number }; startCursor: { x: number; y: number }; downAt: number; moved: boolean } | null = null;

  const stopLeaveWatch = () => {
    if (leaveTimer !== null) {
      clearInterval(leaveTimer);
      leaveTimer = null;
    }
  };

  const emitActivity = (kind: 'hover' | 'leave' | 'click') => {
    if (!win.isDestroyed?.()) {
      win.webContents?.send?.(IPC_CHANNELS.WINDOW_PIP_ACTIVITY, kind);
    }
  };

  const readHitTest = (wParam: Buffer): number =>
    wParam && wParam.length >= 4 ? wParam.readUInt32LE(0) : 0;

  const onMove = () => {
    if (ncPress) ncPress.moved = true;
  };
  if (typeof (win as any).on === 'function') {
    (win as any).on('move', onMove);
  }

  const startLeaveWatch = () => {
    if (leaveTimer !== null) return;
    leaveTimer = setInterval(() => {
      if (win.isDestroyed?.() || !win.isAlwaysOnTop?.()) {
        stopLeaveWatch();
        return;
      }
      // Do not emit spurious 'leave' mid-drag when cursor temporarily outruns window bounds
      if (ncPress) return;
      try {
        const pt = screen?.getCursorScreenPoint?.();
        const b = win.getBounds?.();
        if (!pt || !b) return;
        const inside = pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height;
        if (!inside) {
          stopLeaveWatch();
          lastNcX = Number.NaN;
          lastNcY = Number.NaN;
          emitActivity('leave');
        }
      } catch {
        stopLeaveWatch();
      }
    }, 200);
  };

  win.hookWindowMessage(WM_NCMOUSEMOVE, (wParam, lParam) => {
    if (!win.isAlwaysOnTop?.() || readHitTest(wParam) !== HTCAPTION) return;
    const x = lParam && lParam.length >= 4 ? lParam.readInt16LE(0) : Number.NaN;
    const y = lParam && lParam.length >= 4 ? lParam.readInt16LE(2) : Number.NaN;
    if (x === lastNcX && y === lastNcY) return;
    lastNcX = x;
    lastNcY = y;
    const now = Date.now();
    if (now - lastHoverSentAt >= 100) {
      lastHoverSentAt = now;
      emitActivity('hover');
    }
    startLeaveWatch();
  });

  win.hookWindowMessage(WM_NCLBUTTONDOWN, (wParam) => {
    if (!win.isAlwaysOnTop?.() || readHitTest(wParam) !== HTCAPTION) {
      ncPress = null;
      return;
    }
    try {
      const b = win.getBounds?.();
      const pt = screen?.getCursorScreenPoint?.();
      if (b && pt) {
        ncPress = { startBounds: { x: b.x, y: b.y }, startCursor: { x: pt.x, y: pt.y }, downAt: Date.now(), moved: false };
      }
    } catch {
      ncPress = null;
    }
  });

  const finalizeNcPress = () => {
    const press = ncPress;
    ncPress = null;
    if (!press || !win.isAlwaysOnTop?.() || win.isDestroyed?.()) return;
    if (press.moved) return;
    try {
      const b = win.getBounds?.();
      const pt = screen?.getCursorScreenPoint?.();
      if (!b || !pt) return;
      const winMoved = Math.abs(b.x - press.startBounds.x) > 2 || Math.abs(b.y - press.startBounds.y) > 2;
      const cursorMoved = Math.hypot(pt.x - press.startCursor.x, pt.y - press.startCursor.y) > 6;
      const topBarGuard = Math.min(56, Math.round(b.height * 0.26));
      const inVideoArea = press.startCursor.y - press.startBounds.y > topBarGuard;
      const isQuickClick = Date.now() - press.downAt < 500;
      if (!winMoved && !cursorMoved && inVideoArea && isQuickClick) {
        emitActivity('click');
      }
    } catch {}
  };

  win.hookWindowMessage(WM_EXITSIZEMOVE, finalizeNcPress);
  win.hookWindowMessage(WM_NCLBUTTONUP, finalizeNcPress);

  const cleanup = () => {
    stopLeaveWatch();
    ncPress = null;
    if (typeof (win as any).removeListener === 'function') {
      (win as any).removeListener('move', onMove);
    }
  };
  if (typeof (win as any).once === 'function') {
    (win as any).once('closed', cleanup);
  }
  return cleanup;
}

export function handleFullscreenEscapeInput(
  win: Pick<BrowserWindow, 'isDestroyed' | 'isFullScreen' | 'setFullScreen'> | null | undefined,
  event: { preventDefault: () => void },
  input: {
    type?: string;
    code?: string;
    control?: boolean;
    alt?: boolean;
    shift?: boolean;
    meta?: boolean;
    isAutoRepeat?: boolean;
  },
): boolean {
  if (
    input.type !== 'keyDown' ||
    input.code !== 'Escape' ||
    input.control ||
    input.alt ||
    input.shift ||
    input.meta ||
    !win ||
    win.isDestroyed() ||
    !win.isFullScreen()
  ) {
    return false;
  }
  event.preventDefault();
  if (!input.isAutoRepeat) {
    win.setFullScreen(false);
  }
  return true;
}

export function restoreDefaultWindowBounds(win: BrowserWindow): { x: number; y: number; width: number; height: number } | null {
  if (!win || win.isDestroyed() || win.isMaximized()) return null;
  if (win.isFullScreen()) {
    win.once('leave-full-screen', () => {
      if (!win.isDestroyed() && !win.isAlwaysOnTop()) {
        restoreDefaultWindowBounds(win);
      }
    });
    return null;
  }
  const display = screen.getDisplayMatching(win.getBounds());
  const target = getDefaultWindowBounds(display.workArea);
  win.setBounds(target);
  return win.getBounds();
}

export function createMainWindow(): BrowserWindow {
  // Adapt initial window dimensions to display aspect ratio (16:10, 16:9, 21:9, 4:3, HiDPI)
  const { width: initWidth, height: initHeight } = getDefaultWindowBounds(screen.getPrimaryDisplay().workArea);

  mainWindow = new BrowserWindow({
    width: initWidth,
    height: initHeight,
    minWidth: 320,
    minHeight: 180,
    frame: false,
    backgroundColor: '#070507',
    icon: path.join(__dirname, '../../resources/icon.ico'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: false,
      webviewTag: true,
      backgroundThrottling: false,
    },
  });

  // Setup stream CDN header interceptor to ensure voidboost / rezka CDN requests succeed
  const provider = ProviderManager.getInstance().getProvider();
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    // Only intercept remote external HTTP/HTTPS requests, NEVER local file:// or localhost
    if (!details.url.startsWith('http://') && !details.url.startsWith('https://')) {
      return callback({ requestHeaders: details.requestHeaders });
    }
    if (details.url.startsWith('http://localhost') || details.url.startsWith('http://127.0.0.1')) {
      return callback({ requestHeaders: details.requestHeaders });
    }

    // Never modify headers or inject Origin on top-level main or sub frame navigation requests
    if (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') {
      return callback({ requestHeaders: details.requestHeaders });
    }

    // Do NOT modify requests originating from popup or verification windows
    if (mainWindow && details.webContentsId && details.webContentsId !== mainWindow.webContents.id) {
      return callback({ requestHeaders: details.requestHeaders });
    }

    const url = details.url.toLowerCase();

    // Never interfere with bot challenge / Techaro Anubis internal verification requests
    if (
      url.includes('within.website') ||
      url.includes('techaro.lol') ||
      url.includes('pass-challenge') ||
      url.includes('anubis')
    ) {
      return callback({ requestHeaders: details.requestHeaders });
    }

    const activeMirror = provider.getActiveMirror();
    const isImage = details.resourceType === 'image';

    if (
      url.includes('redcdn.org') ||
      url.includes('threnet.xyz') ||
      url.includes('kinobase.org') ||
      url.includes('kinovod.pro') ||
      url.includes('mvapspdmpg.com') ||
      url.includes('tazaromikaz.link')
    ) {
      const origin = url.includes('kinovod.pro') ? 'https://kinovod.pro' : 'https://kinobase.org';
      details.requestHeaders['Referer'] = `${origin}/`;
      if (!isImage) details.requestHeaders['Origin'] = origin;
      else delete details.requestHeaders['Origin'];
      details.requestHeaders['User-Agent'] = BROWSER_USER_AGENT;
      return callback({ requestHeaders: details.requestHeaders });
    }

    if (
      url.includes('kinogram.best') ||
      url.includes('insertunit.ws') ||
      url.includes('delivembed.cc') ||
      url.includes('embf.net') ||
      url.includes('datavex.ws') ||
      url.includes('showvid.ws') ||
      url.includes('interkh.com')
    ) {
      const collapsOrigin = url.includes('datavex.ws')
        ? 'https://api.datavex.ws'
        : url.includes('delivembed.cc')
          ? 'https://api.delivembed.cc'
          : url.includes('embf.net')
            ? 'https://api.embf.net'
            : url.includes('insertunit.ws')
              ? 'https://apiplayers.insertunit.ws'
              : 'https://api.kinogram.best';
      details.requestHeaders['Referer'] = `${collapsOrigin}/`;
      if (!isImage) details.requestHeaders['Origin'] = collapsOrigin;
      else delete details.requestHeaders['Origin'];
      details.requestHeaders['User-Agent'] = BROWSER_USER_AGENT;
      return callback({ requestHeaders: details.requestHeaders });
    }

    if (url.includes('hdstudio.org')) {
      details.requestHeaders['Referer'] = 'http://hdstudio.org/';
      if (!isImage) details.requestHeaders['Origin'] = 'http://hdstudio.org';
      else delete details.requestHeaders['Origin'];
      details.requestHeaders['User-Agent'] = BROWSER_USER_AGENT;
      return callback({ requestHeaders: details.requestHeaders });
    }

    if (url.includes('kinogo.')) {
      try {
        const origin = new URL(details.url).origin;
        details.requestHeaders['Referer'] = `${origin}/`;
        if (!isImage) details.requestHeaders['Origin'] = origin;
        else delete details.requestHeaders['Origin'];
      } catch {
        details.requestHeaders['Referer'] = 'https://kinogo.film/';
        if (isImage) delete details.requestHeaders['Origin'];
      }
      details.requestHeaders['User-Agent'] = BROWSER_USER_AGENT;
      return callback({ requestHeaders: details.requestHeaders });
    }

    if (url.includes('rutube.ru') || url.includes('rtbcdn.ru')) {
      details.requestHeaders['Referer'] = 'https://rutube.ru/';
      if (!isImage) details.requestHeaders['Origin'] = 'https://rutube.ru';
      else delete details.requestHeaders['Origin'];
      details.requestHeaders['User-Agent'] = BROWSER_USER_AGENT;
      return callback({ requestHeaders: details.requestHeaders });
    }

    if (url.includes('cinemar.cc') || url.includes('cinemap.cc')) {
      details.requestHeaders['Referer'] = 'https://cinemar.cc/';
      if (!isImage) details.requestHeaders['Origin'] = 'https://cinemar.cc';
      else delete details.requestHeaders['Origin'];
      details.requestHeaders['User-Agent'] = BROWSER_USER_AGENT;
      return callback({ requestHeaders: details.requestHeaders });
    }

    // HDVB / Balancer-API / Content-Router CDN streams use their own origin as Referer so domain rotations never break playback
    if (
      url.includes('/stream2/') ||
      url.includes('sevstar933krop.com') ||
      url.includes('/content-router/') ||
      url.includes('/balancer-api/') ||
      url.includes('temptcdn.com') ||
      url.includes('kurolesya.link') ||
      url.includes('shortener2.link')
    ) {
      try {
        const origin = new URL(details.url).origin;
        details.requestHeaders['Referer'] = `${origin}/`;
        if (!isImage) details.requestHeaders['Origin'] = origin;
        else delete details.requestHeaders['Origin'];
      } catch {}
      details.requestHeaders['User-Agent'] = BROWSER_USER_AGENT;
      return callback({ requestHeaders: details.requestHeaders });
    }

    if (url.includes('shizahd.pro') || url.includes('lordfilm.org')) {
      const isShizaIframe = url.includes('shizahd.pro/iframe/');
      const origin = url.includes('shizahd.pro') ? 'https://bd.shizahd.pro' : 'https://lordfilm.org';
      details.requestHeaders['Referer'] = isShizaIframe ? 'https://lordfilm.org/' : `${origin}/`;
      if (!isImage && details.method === 'POST') details.requestHeaders['Origin'] = origin;
      else delete details.requestHeaders['Origin'];
      details.requestHeaders['User-Agent'] = BROWSER_USER_AGENT;
      return callback({ requestHeaders: details.requestHeaders });
    }

    if (url.includes('mover.uz')) {
      details.requestHeaders['Referer'] = 'https://mover.uz/';
      if (!isImage) details.requestHeaders['Origin'] = 'https://mover.uz';
      else delete details.requestHeaders['Origin'];
      details.requestHeaders['User-Agent'] = BROWSER_USER_AGENT;
      return callback({ requestHeaders: details.requestHeaders });
    }

    if (url.includes('okcdn.ru') || url.includes('vkuser.net')) {
      delete details.requestHeaders['Referer'];
      delete details.requestHeaders['Origin'];
      details.requestHeaders['User-Agent'] = BROWSER_USER_AGENT;
      return callback({ requestHeaders: details.requestHeaders });
    }

    if (
      url.includes('libria.fun') ||
      url.includes('aniliberty.top') ||
      url.includes('anilibria.wtf') ||
      url.includes('animetop.info') ||
      url.includes('animevost.org')
    ) {
      delete details.requestHeaders['Referer'];
      delete details.requestHeaders['Origin'];
      details.requestHeaders['User-Agent'] = BROWSER_USER_AGENT;
      return callback({ requestHeaders: details.requestHeaders });
    }

    const isStreamOrApi =
      details.resourceType === 'media' ||
      details.resourceType === 'xhr' ||
      url.includes('voidboost') ||
      url.includes('femeretes.org') ||
      url.includes('vdbmate.org') ||
      url.includes('stream.') ||
      url.includes('.m3u8') ||
      url.includes('.ts') ||
      url.includes('.m4s') ||
      url.includes('.mp4') ||
      url.includes('.vtt');

    if (
      isStreamOrApi &&
      (url.includes('voidboost') ||
        url.includes('femeretes.org') ||
        url.includes('vdbmate.org') ||
        url.includes('stream.') ||
        url.includes('hdrezka') ||
        url.includes('rezka') ||
        url.includes('.m3u8') ||
        url.includes('.ts') ||
        url.includes('.m4s') ||
        url.includes('.mp4') ||
        url.includes('.vtt'))
    ) {
      details.requestHeaders['Referer'] = activeMirror + '/';
      details.requestHeaders['Origin'] = activeMirror;
      details.requestHeaders['User-Agent'] = BROWSER_USER_AGENT;
    }
    callback({ requestHeaders: details.requestHeaders });
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Fallback to show window if ready-to-show hangs on some Windows GPUs
  setTimeout(() => {
    if (mainWindow && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  }, 3000);

  mainWindow.webContents.on('before-input-event', (event, input) => {
    handleFullscreenEscapeInput(mainWindow, event, input);
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error(`[MainWindow] Failed to load ${validatedURL}: ${errorDescription} (${errorCode})`);
  });

  // Open external links in default OS browser safely
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http:') || url.startsWith('https:')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Support hardware Mouse4/Mouse5 (Back / Forward) on Windows
  mainWindow.on('app-command', (_event, cmd) => {
    if (cmd === 'browser-backward') {
      mainWindow?.webContents.send(IPC_CHANNELS.APP_NAVIGATE, 'back');
    } else if (cmd === 'browser-forward') {
      mainWindow?.webContents.send(IPC_CHANNELS.APP_NAVIGATE, 'forward');
    }
  });

  if (process.platform === 'win32') {
    attachPipNativeHooks(mainWindow);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Load URL or local build
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  return mainWindow;
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow;
}
