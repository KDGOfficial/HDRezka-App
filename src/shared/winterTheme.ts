export type WinterThemeMode = 'auto' | 'on' | 'off';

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
