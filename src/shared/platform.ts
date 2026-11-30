export type AppPlatform = 'windows' | 'android' | 'web';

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
  if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 768) {
    return !isElectronPlatform();
  }
  return false;
}
