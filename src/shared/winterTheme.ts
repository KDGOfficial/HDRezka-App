export type WinterThemeMode = 'auto' | 'on' | 'off';

export const WINTER_THEME_STORAGE_KEY = 'hdrezka_winter_theme';
export const WINTER_SNOW_STORAGE_KEY = 'hdrezka_winter_snow';

export function isWinterSnowEnabled(value?: boolean): boolean {
  return value !== false;
}

export function getCachedWinterSnow(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem(WINTER_SNOW_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
  } catch {}
  return true;
}

export function cacheWinterSnow(enabled?: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(WINTER_SNOW_STORAGE_KEY, enabled === false ? '0' : '1');
  } catch {}
}

/**
 * Temporary winter theme is active automatically during winter months
 * (December, January, February — including the 2027 Year of the Fire Goat).
 */
export function isWinterSeason(date: Date = new Date()): boolean {
  const month = date.getMonth(); // 0 = Jan, 1 = Feb, 11 = Dec
  return month === 11 || month === 0 || month === 1;
}

export function isWinterThemeActive(
  mode?: WinterThemeMode | boolean,
  date: Date = new Date()
): boolean {
  if (mode === false || mode === 'off') return false;
  if (mode === true || mode === 'on') return true;
  return isWinterSeason(date);
}

export function getCachedWinterThemeMode(): WinterThemeMode {
  try {
    if (typeof localStorage === 'undefined') return 'auto';
    const raw = localStorage.getItem(WINTER_THEME_STORAGE_KEY);
    if (raw === 'on' || raw === 'off' || raw === 'auto') return raw;
  } catch {}
  return 'auto';
}

export function cacheWinterThemeMode(mode?: WinterThemeMode | boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const normalized: WinterThemeMode =
      mode === false || mode === 'off'
        ? 'off'
        : mode === true || mode === 'on'
          ? 'on'
          : 'auto';
    localStorage.setItem(WINTER_THEME_STORAGE_KEY, normalized);
  } catch {}
}

let sessionWishIndex: number | null = null;

export function pickRandomWishIndex(count: number, rng: () => number = Math.random): number {
  if (!Number.isFinite(count) || count <= 1) return 0;
  const raw = Math.floor(rng() * count);
  if (!Number.isFinite(raw) || raw < 0) return 0;
  return Math.min(count - 1, raw);
}

export function getSessionNewYearWishIndex(
  count: number,
  rng: () => number = Math.random
): number {
  if (!Number.isFinite(count) || count <= 1) return 0;
  if (sessionWishIndex === null || sessionWishIndex < 0 || sessionWishIndex >= count) {
    sessionWishIndex = pickRandomWishIndex(count, rng);
  }
  return sessionWishIndex;
}

export function pickNextRandomWishIndex(
  count: number,
  currentIndex: number,
  rng: () => number = Math.random
): number {
  if (!Number.isFinite(count) || count <= 1) return 0;
  const safeCurrent = ((Math.floor(currentIndex) % count) + count) % count;
  const offset = 1 + pickRandomWishIndex(count - 1, rng);
  return (safeCurrent + offset) % count;
}

export function resetSessionNewYearWish(): void {
  sessionWishIndex = null;
}
