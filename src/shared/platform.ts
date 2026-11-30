export type AppPlatform = 'windows' | 'android' | 'web';
export type LayoutMode = 'phone' | 'tablet' | 'desktop';

export const TABLET_MIN_SHORT_EDGE = 600;
export const TABLET_MIN_WIDTH = 768;

export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as any).Capacitor;
  if (!cap) return false;
  if (typeof cap.isNativePlatform === 'function') {
    try {
      return Boolean(cap.isNativePlatform());
    } catch {
      return false;
    }
  }
  return cap.platform === 'android' || cap.platform === 'ios';
}

export function isAndroidPlatform(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as any).Capacitor;
  if (cap) {
    if (typeof cap.getPlatform === 'function') {
      try {
        if (cap.getPlatform() === 'android') return true;
      } catch {}
    }
    if (cap.platform === 'android') return true;
  }
  if (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '')) {
    return !isElectronPlatform();
  }
  return false;
}

export function isElectronPlatform(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && /Electron/i.test(navigator.userAgent || '')) {
    return true;
  }
  return Boolean((window as any).api && !(window as any).__hdrezkaMobileBridge);
}

export function getAppPlatform(): AppPlatform {
  if (isAndroidPlatform()) return 'android';
  if (isElectronPlatform()) return 'windows';
  return 'web';
}

export function isMobileUI(): boolean {
  if (isAndroidPlatform()) return true;
  if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < TABLET_MIN_WIDTH) {
    return !isElectronPlatform();
  }
  return false;
}

/**
 * Classifies active viewport into 'phone', 'tablet', or 'desktop' layout mode.
 * Electron always stays 'desktop'. Android & non-Electron viewports use Android's
 * sw600dp smallest-width rule (min(w, h) >= 600) so landscape phones stay 'phone'
 * while 7"-13" tablets & unfolded foldables get the adaptive 'tablet' rail layout.
 */
export function getLayoutMode(width?: number, height?: number): LayoutMode {
  if (isElectronPlatform()) return 'desktop';
  const w =
    typeof width === 'number' && Number.isFinite(width) && width > 0
      ? width
      : typeof window !== 'undefined' && window.innerWidth > 0
        ? window.innerWidth
        : 0;
  const h =
    typeof height === 'number' && Number.isFinite(height) && height > 0
      ? height
      : typeof window !== 'undefined' && window.innerHeight > 0
        ? window.innerHeight
        : 0;

  if (w === 0) {
    return isAndroidPlatform() ? 'phone' : 'desktop';
  }
  if (h > 0) {
    return Math.min(w, h) >= TABLET_MIN_SHORT_EDGE ? 'tablet' : 'phone';
  }
  return w >= TABLET_MIN_WIDTH ? 'tablet' : 'phone';
}

/**
 * Guards against soft-keyboard height shrinks on Android tablets: when a text
 * input is focused and viewport width did not change, a drop in innerHeight
 * must not demote 'tablet' to 'phone' (which would unmount Header & Sidebar).
 */
export function resolveResponsiveLayoutMode(
  prevMode: LayoutMode,
  width: number,
  height: number,
  prevWidth: number,
  isTextInputFocused: boolean
): LayoutMode {
  const nextMode = getLayoutMode(width, height);
  if (
    prevMode === 'tablet' &&
    nextMode === 'phone' &&
    isTextInputFocused &&
    width >= TABLET_MIN_SHORT_EDGE &&
    Math.abs(width - prevWidth) <= 2
  ) {
    return 'tablet';
  }
  return nextMode;
}
