export type DarkThemePalette =
  | 'ember'
  | 'nordic'
  | 'forest'
  | 'ocean'
  | 'amethyst'
  | 'graphite';

export const DARK_PALETTE_STORAGE_KEY = 'hdrezka_dark_palette';

export interface DarkThemePaletteMeta {
  id: DarkThemePalette;
  swatchFrom: string;
  swatchTo: string;
  surface: string;
}

export const DARK_THEME_PALETTES: readonly DarkThemePaletteMeta[] = [
  {
    id: 'ember',
    swatchFrom: '#FF124F',
    swatchTo: '#FF7A00',
    surface: '#140E12',
  },
  {
    id: 'nordic',
    swatchFrom: '#0E7490',
    swatchTo: '#2DD4BF',
    surface: '#0C202D',
  },
  {
    id: 'forest',
    swatchFrom: '#2D6A4F',
    swatchTo: '#74C69D',
    surface: '#0E1E16',
  },
  {
    id: 'ocean',
    swatchFrom: '#1E4E8C',
    swatchTo: '#7AB2E8',
    surface: '#0E1A2E',
  },
  {
    id: 'amethyst',
    swatchFrom: '#5B3D99',
    swatchTo: '#B497E8',
    surface: '#171126',
  },
  {
    id: 'graphite',
    swatchFrom: '#475569',
    swatchTo: '#94A3B8',
    surface: '#16191E',
  },
] as const;

const VALID_PALETTES = new Set<string>(DARK_THEME_PALETTES.map((p) => p.id));

export function normalizeDarkPalette(value?: unknown): DarkThemePalette {
  if (typeof value === 'string' && VALID_PALETTES.has(value)) {
    return value as DarkThemePalette;
  }
  return 'ember';
}

export function getCachedDarkPalette(): DarkThemePalette {
  try {
    if (typeof localStorage === 'undefined') return 'ember';
    return normalizeDarkPalette(localStorage.getItem(DARK_PALETTE_STORAGE_KEY));
  } catch {
    return 'ember';
  }
}

export function cacheDarkPalette(palette?: unknown): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(DARK_PALETTE_STORAGE_KEY, normalizeDarkPalette(palette));
  } catch {}
}
