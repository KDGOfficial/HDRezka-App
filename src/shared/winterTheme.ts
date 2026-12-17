export type WinterThemeMode = 'auto' | 'on' | 'off';

export const WINTER_THEME_STORAGE_KEY = 'hdrezka_winter_theme';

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
