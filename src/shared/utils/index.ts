import type {
  EpisodeReminderItem,
  MediaDetails,
  MediaItem,
  ReleaseDatePrecision,
  SearchFilterType,
  Season,
  SeriesEpisodeScheduleItem,
  StreamData,
  Translator,
  VideoQualityStream,
  WishlistItem,
} from '../types';
import { isCamRipText } from '../constants';

export function formatDuration(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return '00:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export function formatDate(timestamp: number): string {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  return date.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTime(timestamp: number): string {
  if (!timestamp) return '';
  const diff = Date.now() - timestamp;
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return 'Только что';
  if (minutes < 60) return `${minutes} мин. назад`;
  if (hours < 24) return `${hours} ч. назад`;
  if (days === 1) return 'Вчера';
  if (days < 30) return `${days} дн. назад`;
  return formatDate(timestamp);
}

export function getRatingColor(rating?: number): string {
  if (!rating || rating <= 0) return 'text-zinc-300 bg-black/75 border border-white/15';
  if (rating >= 8.0) return 'text-[#FFB830] bg-[#160D09]/85 border border-[#FFB830]/40';
  if (rating >= 6.5) return 'text-emerald-300 bg-[#0B1712]/85 border border-emerald-400/35';
  if (rating >= 5.0) return 'text-amber-300 bg-[#1A130A]/85 border border-amber-400/35';
  return 'text-rose-300 bg-[#1B0C12]/85 border border-rose-400/35';
}

export function debounce<T extends (...args: any[]) => void>(fn: T, delay: number): (...args: Parameters<T>) => void {
  let timer: any = null;
  return (...args: Parameters<T>) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

export function sanitizeTitle(title: string): string {
  return title.replace(/\s+/g, ' ').trim();
}

const EN_TO_RU_MAP: Record<string, string> = {
  q: 'й', w: 'ц', e: 'у', r: 'к', t: 'е', y: 'н', u: 'г', i: 'ш', o: 'щ', p: 'з', '[': 'х', ']': 'ъ',
  a: 'ф', s: 'ы', d: 'в', f: 'а', g: 'п', h: 'р', j: 'о', k: 'л', l: 'д', ';': 'ж', "'": 'э',
  z: 'я', x: 'ч', c: 'с', v: 'м', b: 'и', n: 'т', m: 'ь', ',': 'б', '.': 'ю', '`': 'ё',
};

const RU_TO_EN_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(EN_TO_RU_MAP).map(([en, ru]) => [ru, en])
);

const T9_DICTIONARY = [
  'наруто', 'атака титанов', 'ван пис', 'магическая битва', 'клинок рассекающий демонов',
  'тетрадь смерти', 'берсерк', 'блич', 'человек бензопила', 'стальной алхимик', 'токийский гуль',
  'человек-паук', 'дюна', 'интерстеллар', 'начало', 'матрица', 'властелин колец', 'гарри поттер',
  'мстители', 'бэтмен', 'джокер', 'аватар', 'терминатор', 'гладиатор', 'оппенгеймер', 'дедпул',
  'во все тяжкие', 'игра престолов', 'очень странные дела', 'аркейн', 'одни из нас', 'пацаны',
  'ведьмак', 'шерлок', 'побег из шоушенка', 'зеленая миля', 'форрест гамп', 'бойцовский клуб',
  'криминальное чтиво', 'пираты карибского моря', 'звездные войны', 'шрек', 'королевство',
  'соло левелинг', 'поднятие уровня в одиночку', 'провожающая в последний путь фрирен',
];

/** Converts accidentally typed wrong keyboard layout (EN<->RU QWERTY). */
export function fixKeyboardLayout(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const hasCyr = /[а-яё]/i.test(trimmed);
  const hasLat = /[a-z]/i.test(trimmed);
  if (hasLat && !hasCyr) {
    return trimmed
      .split('')
      .map((ch) => {
        const lower = ch.toLowerCase();
        const mapped = EN_TO_RU_MAP[lower];
        if (!mapped) return ch;
        return ch === lower ? mapped : mapped.toUpperCase();
      })
      .join('');
  }
  if (hasCyr && !hasLat) {
    return trimmed
      .split('')
      .map((ch) => {
        const lower = ch.toLowerCase();
        const mapped = RU_TO_EN_MAP[lower];
        if (!mapped) return ch;
        return ch === lower ? mapped : mapped.toUpperCase();
      })
      .join('');
  }
  return trimmed;
}

function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
    }
  }
  return dp[m][n];
}

function looksPlausibleRussian(text: string): boolean {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  for (const w of words) {
    // Russian words never start with ь/ъ/ы or contain impossible layout-artifact sequences
    if (/^[ьъы]/.test(w)) return false;
    if (/[ьъ]{2}|[эы]{2}|[бвгджзйклмнпрстфхцчшщ]{5,}/.test(w)) return false;
    if (w.length >= 3 && !/[аеёиоуыэюя]/.test(w)) return false;
  }
  return /[аеёиоуыэюя]/.test(text);
}

const COMMON_ENGLISH_WORDS = /^(?:the|and|man|war|day|new|one|two|red|bad|big|boy|dog|cat|god|top|hot|old|end|all|star|dark|iron|dune|lost|last|love|dead|game|ring|king|lord|hero|soul|time|life|john|wick|joker|blade|alien|shrek|naruto|bleach|piece|arcane|avatar|matrix|batman|spider|venom|marvel|anime|movie|series|dragon|demon|slayer|attack|titan|death|note|ghoul|hunter|berserk|frieren|solo|mr|mrs|ms|dr|st|vs)$/i;

/** Returns a T9 layout-fix or typo/prefix suggestion when input looks mistyped. */
export function getT9Correction(
  query: string,
  extraCorpus: string[] = []
): { suggestion: string; reason: 'layout' | 'typo' | 'autocomplete' } | null {
  const raw = query.trim();
  if (raw.length < 2) return null;
  const low = raw.toLowerCase();
  const normLow = low.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');

  const corpus = Array.from(
    new Set([
      ...extraCorpus.map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 2),
      ...T9_DICTIONARY,
    ])
  );

  // 1. Wrong keyboard layout detection (e.g. "yfhenj" -> "наруто", "l.yf" -> "дюна")
  const hasLat = /[a-z]/i.test(raw);
  const hasCyr = /[а-яё]/i.test(raw);
  if (hasLat && !hasCyr) {
    const converted = fixKeyboardLayout(raw);
    const convLow = converted.toLowerCase();
    const convNorm = convLow.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
    // Detect Russian-layout punctuation inside words (e.g. "l.yf" -> "дюна", ";bpym" -> "жизнь"),
    // while ignoring valid English punctuation like "Mr. Robot", "Dr. House", "Schindler's List".
    const hasLayoutPunct =
      /[[\];`][a-z]|[a-z][[\];`]/i.test(raw) ||
      /[a-z][.,][a-z]/i.test(raw) ||
      (/[a-z]'[a-z]/i.test(raw) && !/'(?:s|t|m|d|re|ve|ll)\b/i.test(raw));
    const matchesCorpus = corpus.some((w) => {
      const wn = w.replace(/[-_]+/g, ' ');
      return wn === convNorm || wn.startsWith(convNorm);
    });
    const looksGibberishEn =
      hasLayoutPunct ||
      (!/[aeiouy]/i.test(raw) && raw.length >= 3) ||
      /[bcdfghjklmnpqrstvwxz]{4,}/i.test(raw) ||
      matchesCorpus;

    const firstToken = low.split(/[\s.'-]+/)[0];
    if (
      looksGibberishEn &&
      convLow !== low &&
      !COMMON_ENGLISH_WORDS.test(firstToken) &&
      (matchesCorpus || looksPlausibleRussian(convLow))
    ) {
      const exactPrefix = corpus.find((w) => {
        const wn = w.replace(/[-_]+/g, ' ');
        return wn.startsWith(convNorm) && wn.length > convNorm.length;
      });
      return {
        suggestion: exactPrefix && convNorm.length >= 4 ? exactPrefix : converted,
        reason: 'layout',
      };
    }
  }

  // 2. Direct fuzzy typo match against corpus (Damerau-Levenshtein <= 2)
  if (normLow.length >= 4) {
    let bestWord = '';
    let bestDist = 3;
    for (const word of corpus) {
      const wn = word.replace(/[-_]+/g, ' ');
      if (wn === normLow) return null;
      if (Math.abs(wn.length - normLow.length) > 2) continue;
      const d = damerauLevenshtein(normLow, wn);
      const maxAllowed = normLow.length <= 5 ? 1 : 2;
      if (d > 0 && d <= maxAllowed && d < bestDist) {
        bestDist = d;
        bestWord = word;
      }
    }
    if (bestWord) {
      return { suggestion: bestWord, reason: 'typo' };
    }
  }

  // 3. Prefix autocomplete if user typed >= 3 chars matching a known title
  if (normLow.length >= 3) {
    const prefix = corpus.find((w) => {
      const wn = w.replace(/[-_]+/g, ' ');
      return wn.startsWith(normLow) && wn.length > normLow.length + 1;
    });
    if (prefix) {
      return { suggestion: prefix, reason: 'autocomplete' };
    }
  }

  return null;
}

export function formatCompactNumber(num?: number): string {
  if (!num || num <= 0 || Number.isNaN(num)) return '';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(num >= 100_000 ? 0 : 1).replace(/\.0$/, '')}K`;
  return String(Math.round(num));
}

export type SearchSortBy = 'relevance' | 'year' | 'rating' | 'views';
export type SortDirection = 'desc' | 'asc';

/** Sorts search results stably by year, rating, or views (missing values always last). */
export function sortMediaItems<T extends { year?: number; rating?: number; views?: number }>(
  items: T[],
  sortBy: SearchSortBy,
  direction: SortDirection = 'desc'
): T[] {
  if (sortBy === 'relevance' || items.length <= 1) return items;
  const mult = direction === 'asc' ? 1 : -1;
  return items
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const av =
        sortBy === 'year'
          ? a.item.year
          : sortBy === 'rating'
            ? a.item.rating
            : a.item.views;
      const bv =
        sortBy === 'year'
          ? b.item.year
          : sortBy === 'rating'
            ? b.item.rating
            : b.item.views;
      const aHas = typeof av === 'number' && !Number.isNaN(av) && av > 0;
      const bHas = typeof bv === 'number' && !Number.isNaN(bv) && bv > 0;
      if (aHas && !bHas) return -1;
      if (!aHas && bHas) return 1;
      if (!aHas && !bHas) return a.idx - b.idx;
      if (av === bv) return a.idx - b.idx;
      return (av! - bv!) * mult;
    })
    .map((x) => x.item);
}

/** Returns resumable playback timestamp in seconds for unfinished items, or 0 if finished/unstarted. */
export function getResumableTime(currentTime?: number, duration?: number): number {
  if (typeof currentTime !== 'number' || typeof duration !== 'number') return 0;
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration)) return 0;
  if (duration <= 0 || currentTime < 5) return 0;
  const endThreshold = Math.min(30, duration * 0.08);
  if (currentTime >= duration - endThreshold) return 0;
  return currentTime;
}

/** Computes default centered window bounds adapted to display work area. */
export function getDefaultWindowBounds(workArea: {
  x?: number;
  y?: number;
  width: number;
  height: number;
}): { x: number; y: number; width: number; height: number } {
  const waX = workArea.x || 0;
  const waY = workArea.y || 0;
  const width = Math.min(
    workArea.width,
    Math.max(Math.min(1024, workArea.width), Math.min(1680, Math.round(workArea.width * 0.84)))
  );
  const height = Math.min(
    workArea.height,
    Math.max(Math.min(680, workArea.height), Math.min(1050, Math.round(workArea.height * 0.86)))
  );
  return {
    x: waX + Math.round((workArea.width - width) / 2),
    y: waY + Math.round((workArea.height - height) / 2),
    width,
    height,
  };
}

const MODIFIER_ONLY_CODES = new Set([
  'ControlLeft',
  'ControlRight',
  'ShiftLeft',
  'ShiftRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
]);

const CODE_DISPLAY_LABELS: Record<string, string> = {
  Space: 'Space',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Enter: 'Enter',
  NumpadEnter: 'NumEnter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Del',
  Home: 'Home',
  End: 'End',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
  NumpadAdd: 'Num+',
  NumpadSubtract: 'Num-',
  NumpadMultiply: 'Num*',
  NumpadDivide: 'Num/',
};

export interface ShortcutEventLike {
  code?: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
}

/** Converts a keyboard event into a layout-independent canonical shortcut string (e.g. "Ctrl+KeyK", "Space"). */
export function buildShortcutFromEvent(input: ShortcutEventLike): string | null {
  const code = (input.code || '').trim();
  if (!code || code === 'Escape' || input.metaKey || MODIFIER_ONLY_CODES.has(code)) return null;
  const parts: string[] = [];
  if (input.ctrlKey) parts.push('Ctrl');
  if (input.altKey) parts.push('Alt');
  if (input.shiftKey) parts.push('Shift');
  parts.push(code);
  return parts.join('+');
}

export function parseShortcut(binding?: string): { ctrl: boolean; alt: boolean; shift: boolean; code: string } | null {
  if (!binding || typeof binding !== 'string') return null;
  const tokens = binding
    .split('+')
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0) return null;
  let ctrl = false;
  let alt = false;
  let shift = false;
  let code = '';
  for (const tok of tokens) {
    const low = tok.toLowerCase();
    if (low === 'ctrl' || low === 'control') ctrl = true;
    else if (low === 'alt') alt = true;
    else if (low === 'shift') shift = true;
    else code = tok;
  }
  if (!code) return null;
  return { ctrl, alt, shift, code };
}

/** Matches a keyboard event against a canonical shortcut string. */
export function matchesShortcut(input: ShortcutEventLike, binding?: string): boolean {
  const parsed = parseShortcut(binding);
  if (!parsed || !input.code) return false;
  return (
    input.code === parsed.code &&
    Boolean(input.ctrlKey) === parsed.ctrl &&
    Boolean(input.altKey) === parsed.alt &&
    Boolean(input.shiftKey) === parsed.shift &&
    !input.metaKey
  );
}

/** Formats a canonical shortcut string for human-readable display (e.g. "Ctrl+KeyK" -> "Ctrl + K"). */
export function formatShortcutLabel(binding?: string): string {
  const parsed = parseShortcut(binding);
  if (!parsed) return '—';
  const parts: string[] = [];
  if (parsed.ctrl) parts.push('Ctrl');
  if (parsed.alt) parts.push('Alt');
  if (parsed.shift) parts.push('Shift');

  let keyLabel = CODE_DISPLAY_LABELS[parsed.code];
  if (!keyLabel) {
    if (parsed.code.startsWith('Key') && parsed.code.length === 4) {
      keyLabel = parsed.code.slice(3);
    } else if (parsed.code.startsWith('Digit') && parsed.code.length === 6) {
      keyLabel = parsed.code.slice(5);
    } else if (parsed.code.startsWith('Numpad') && parsed.code.length > 6) {
      keyLabel = `Num${parsed.code.slice(6)}`;
    } else {
      keyLabel = parsed.code;
    }
  }
  parts.push(keyLabel);
  return parts.join(' + ');
}

/** Normalizes explicit Russian or MPAA age rating text into canonical "0+" / "6+" / "12+" / "16+" / "18+". */
export function normalizeAgeRating(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw.trim();
  if (!cleaned) return '';
  const plusMatch = cleaned.match(/\b(0|6|12|14|16|18|21)\s*\+/);
  if (plusMatch) {
    const n = parseInt(plusMatch[1], 10);
    if (n >= 18) return '18+';
    if (n >= 16) return '16+';
    if (n >= 12) return '12+';
    if (n >= 6) return '6+';
    return '0+';
  }
  const upper = cleaned.toUpperCase();
  if (/\b(?:NC-17|TV-MA|X|XXX|ADULT|R)\b/.test(upper)) return '18+';
  if (/\b(?:TV-14|M|15)\b/.test(upper)) return '16+';
  if (/\b(?:PG-13|TV-PG)\b/.test(upper)) return '12+';
  if (/\b(?:PG|TV-Y7)\b/.test(upper)) return '6+';
  if (/\b(?:G|TV-G|TV-Y)\b/.test(upper)) return '0+';
  return '';
}

/** Returns explicit age rating when available, or infers a sensible rating from type/genres/title so every item shows one. */
export function inferAgeRating(item?: {
  ageRating?: string;
  genres?: string[];
  type?: string;
  title?: string;
  info?: string;
}): string {
  if (!item) return '16+';
  const explicit = normalizeAgeRating(item.ageRating);
  if (explicit) return explicit;
  const fromInfo = normalizeAgeRating(item.info);
  if (fromInfo) return fromInfo;

  if (item.type === 'adult' || item.type === 'erotica') return '18+';

  const haystack = [
    ...(item.genres || []),
    item.title || '',
    item.info || '',
  ]
    .join(' ')
    .toLowerCase();

  if (/(?:эрот|erot|18\+|хентай|hentai|adult|для взрослых|ужас|horror|слэшер|slasher|триллер.*18)/i.test(haystack)) {
    return '18+';
  }
  if (/(?:триллер|thriller|криминал|crime|боевик|action|военн|war|детектив|detective|драм|drama|нуар|noir)/i.test(haystack)) {
    return '16+';
  }
  if (/(?:мульт|cartoon|семейн|family|детск|kids|сказк)/i.test(haystack) || item.type === 'cartoons') {
    return '6+';
  }
  if (/(?:фантастик|sci-fi|фэнтези|fantasy|приключен|adventure|комед|comedy|мелодрам|romance|аниме|anime|мюзикл|musical|спорт|sport)/i.test(haystack) || item.type === 'animation') {
    return '12+';
  }
  return '16+';
}

export function getAgeRatingBadgeClass(ageRating?: string): string {
  const norm = normalizeAgeRating(ageRating) || ageRating || '16+';
  if (norm === '18+') {
    return 'text-rose-100 bg-rose-600/90 border border-rose-300/45 shadow-[0_2px_10px_rgba(225,29,72,0.5)]';
  }
  if (norm === '16+') {
    return 'text-amber-200 bg-[#1B110B]/85 border border-amber-400/40';
  }
  if (norm === '12+') {
    return 'text-sky-200 bg-[#0B1520]/85 border border-sky-400/35';
  }
  return 'text-emerald-200 bg-[#0A1812]/85 border border-emerald-400/35';
}

export function hasLatinLetters(text?: string): boolean {
  return Boolean(text && /[A-Za-z]{2,}/.test(text));
}

export function cleanMirrorDisplayTitle(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/\s*(?:\(\s*(?:19|20)\d{2}(?:\s*[-–]\s*(?:(?:19|20)\d{2}|\.{3}))?\s*\)\s*)?\bHD\s*Rezka\b(?!\.[a-z]{2,}).*$/i, '')
    .replace(/\s+смотреть\s+онлайн.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Returns an immediate localized title if no network translation is needed, or null if async translation is required. */
export function resolveImmediateLocalizedTitle(
  title: string,
  origTitle: string | undefined,
  language: 'ru' | 'uk' | 'en'
): string | null {
  const cleanTitle = cleanMirrorDisplayTitle(title);
  const cleanOrig = cleanMirrorDisplayTitle(origTitle);
  if (!cleanTitle) return cleanOrig || '';
  if (language === 'ru') {
    return /[іїєґ]/i.test(cleanTitle) ? null : cleanTitle;
  }
  if (language === 'en') {
    if (cleanOrig && hasLatinLetters(cleanOrig) && !/[а-яёіїєґ]/i.test(cleanOrig)) {
      return cleanOrig;
    }
    if (hasLatinLetters(cleanTitle) && !/[а-яёіїєґ]/i.test(cleanTitle)) {
      return cleanTitle;
    }
    return null;
  }
  // For Ukrainian: keep immediately only when title has Ukrainian-specific letters and no Russian-only letters
  if (/[іїєґ]/i.test(cleanTitle) && !/[ыэъё]/i.test(cleanTitle)) return cleanTitle;
  return null;
}

/** Returns an immediate localized description/metadata string if it already matches target language, or null if translation is needed. */
export function resolveImmediateLocalizedText(
  text: string | undefined,
  language: 'ru' | 'uk' | 'en'
): string | null {
  const clean = (text || '').trim();
  if (!clean || !/\p{L}{2,}/u.test(clean)) return clean;
  const hasCyr = /[а-яёіїєґ]/i.test(clean);
  const hasUkOnly = /[іїєґ]/i.test(clean);
  const hasRuOnly = /[ыэъё]/i.test(clean);
  const hasLat = /[a-z]{2,}/i.test(clean);
  if (language === 'ru') {
    return hasCyr && !hasUkOnly ? clean : null;
  }
  if (language === 'uk') {
    return hasCyr && hasUkOnly && !hasRuOnly ? clean : null;
  }
  return !hasCyr && hasLat ? clean : null;
}

export function localizeDuration(raw: string | undefined, language: 'ru' | 'uk' | 'en'): string {
  const clean = (raw || '').trim();
  if (!clean || language === 'ru') return clean;
  if (language === 'uk') {
    return clean
      .replace(/(?<![а-яёіїєґ])(?:часа|часов|час)(?![а-яёіїєґ])/gi, 'год')
      .replace(/(?<![а-яёіїєґ])ч\.?(?=\s|\d|\)|$)/gi, 'год')
      .replace(/(?<![а-яёіїєґ])(?:минут[аы]?|мин)\.?(?![а-яёіїєґ])/gi, 'хв')
      .replace(/(?<![а-яёіїєґ])(?:секунд[аы]?|сек)\.?(?![а-яёіїєґ])/gi, 'сек');
  }
  return clean
    .replace(/(?<![а-яёіїєґ])(?:часа|часов|час)(?![а-яёіїєґ])/gi, 'h')
    .replace(/(?<![а-яёіїєґ])ч\.?(?=\s|\d|\)|$)/gi, 'h')
    .replace(/(?<![а-яёіїєґ])(?:минут[аы]?|мин)\.?(?![а-яёіїєґ])/gi, 'min')
    .replace(/(?<![а-яёіїєґ])(?:секунд[аы]?|сек)\.?(?![а-яёіїєґ])/gi, 's');
}

/** Converts SRT or raw subtitle text into valid WebVTT format. */
export function srtToVtt(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!cleaned) return '';
  if (/^WEBVTT\b/i.test(cleaned)) return cleaned;
  // Replace SRT comma milliseconds (00:01:23,456) with VTT dot milliseconds (00:01:23.456)
  const body = cleaned.replace(
    /(\d{1,2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2 --> $3.$4'
  );
  return `WEBVTT\n\n${body}`;
}

export function matchSubtitleLanguageCode(label?: string): 'ru' | 'uk' | 'en' | null {
  const low = (label || '').toLowerCase();
  if (/\b(?:uk|ukr|ua)\b|укра|ukrain/i.test(low)) return 'uk';
  if (/\b(?:ru|rus)\b|русс|russian/i.test(low)) return 'ru';
  if (/\b(?:en|eng)\b|англ|english/i.test(low)) return 'en';
  return null;
}

export interface SubtitleCueLike {
  startTime: number;
  endTime: number;
  text?: string;
  getCueAsHTML?: () => { textContent: string | null };
  _origStart?: number;
  _origEnd?: number;
}

/** Shifts WebVTT cue timings by delay (seconds) without transient startTime > endTime inversions. */
export function applySubtitleCueDelay(cues: ArrayLike<SubtitleCueLike> | null | undefined, delay: number): void {
  if (!cues) return;
  const shift = Number.isFinite(delay) ? delay : 0;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (!c) continue;
    if (c._origStart === undefined) {
      c._origStart = c.startTime;
      c._origEnd = c.endTime;
    }
    const origStart = c._origStart;
    const origEnd = c._origEnd ?? origStart;
    const nextStart = Math.max(0, origStart + shift);
    const nextEnd = Math.max(nextStart, origEnd + shift);
    // Assign endTime before startTime when shifting forward so startTime never transiently exceeds endTime
    if (nextStart > c.endTime) {
      c.endTime = nextEnd;
      c.startTime = nextStart;
    } else {
      c.startTime = nextStart;
      c.endTime = nextEnd;
    }
  }
}

export function extractSubtitleCueText(cue: SubtitleCueLike): string {
  const raw = typeof cue.getCueAsHTML === 'function' ? cue.getCueAsHTML().textContent || '' : cue.text || '';
  return raw.replace(/\{\\[^}]*\}/g, '').trim();
}

/**
 * Selects currently visible subtitle cues using WebVTT's half-open [startTime, endTime) interval.
 * Uses activeCues on live cuechange events (so ended cues clear immediately), and falls back to
 * scanning cues on load / paused seek / delay adjustment.
 */
export function getVisibleSubtitleText(
  track: { activeCues?: ArrayLike<SubtitleCueLike> | null; cues?: ArrayLike<SubtitleCueLike> | null } | null | undefined,
  currentTime: number,
  allowScanFallback: boolean
): string {
  if (!track) return '';
  const active = track.activeCues ? Array.from(track.activeCues) : [];
  let cues = active.filter((c) => c && c.endTime > c.startTime);
  if (cues.length === 0 && allowScanFallback && track.cues && track.cues.length > 0 && Number.isFinite(currentTime)) {
    cues = Array.from(track.cues).filter(
      (c) => c && c.endTime > c.startTime && c.startTime <= currentTime && currentTime < c.endTime
    );
  }
  return cues.map(extractSubtitleCueText).filter(Boolean).join('\n');
}

export type VoiceoverLanguage = 'ru' | 'uk' | 'en' | 'other';

export interface TranslatorLike {
  id: number;
  name?: string;
  camrip?: boolean;
  premium?: boolean;
  lang?: VoiceoverLanguage;
}

const UK_VOICEOVER_RE =
  /(?:укра[иї]н|ukrain|(?<![a-zа-яёіїєґ])(?:укр|ukr|ua)(?![a-zа-яёіїєґ])|uakino|цікава\s*ідея|незупиняй|dniprofilm|дніпрофільм|так\s*треба|новий\s*канал|1\+1|ictv|стб|fanvoxua|гуртом|толока|le-?doyen|postmodern|постмодерн|бабай|озвучення|дублювання)/i;
const EN_EXPLICIT_VOICEOVER_RE =
  /(?:англ[иій]|english|(?<![a-zа-яёіїєґ])(?:eng|en)(?![a-zа-яёіїєґ])|американск)/i;
const ORIGINAL_VOICEOVER_RE =
  /(?:оригинал|оригінал|(?<![a-zа-яёіїєґ])(?:original|orig)(?![a-zа-яёіїєґ]))/i;
const OTHER_LANG_VOICEOVER_RE =
  /(?:[әғқңөұүһ]|польск|польськ|polish|немецк|німецьк|german|француз|французьк|french|испанск|іспанськ|spanish|итальян|італійськ|italian|турецк|турецьк|turkish|японск|японськ|japanese|корейск|корейськ|korean|китайск|китайськ|chinese|казах|қазақ|qazaq|kazak|белорус|білорус|беларуск|belarus|узбек|узбецьк|uzbek|азерб|azerb|aztv|армян|вірмен|armen|грузин|georg|кыргыз|киргиз|kyrgyz|таджик|tajik|туркмен|turkmen|молдав|румын|romanian|арабск|arabic|хинди|hindi|португал|portuguese|шведск|swedish|норвежск|norwegian|финск|finnish|датск|danish|чешск|czech|венгерск|hungarian|греческ|greek|иврит|hebrew|персидск|persian|тайск|thai|вьетнамск|vietnamese|индонез|indonesian|голландск|нидерландск|dutch|болгарск|bulgarian|сербск|serbian|хорватск|croatian|словацк|slovak|эстонск|estonian|латышск|latvian|литовск|lithuanian|(?<![a-zа-яёіїєґ])(?:pl|fr|tr|jp|ja|ko|zh|kk|kz|kaz|kzk|qaz|uz|uzb|az|aze|arm|geo|kgz|tjk|tkm|blr|jpn|kor|zho|chi|tur|pol|deu|fra)(?![a-zа-яёіїєґ])|[([](?:de|es|it|by|kg|tj|tm|md|ro|ar|hi|pt|sv|no|fi|da|cs|hu|el|he|fa|th|vi|id|nl|bg|sr|hr|sk|et|lv|lt|ger|spa|ita|bel|por|ara|hin)[)\]])/i;
const RU_EXPLICIT_VOICEOVER_RE =
  /(?:русск|російськ|russian|(?<![a-zа-яёіїєґ])(?:rus|ru)(?![a-zа-яёіїєґ])|дубляж|закадров|многоголос|двуголос|одноголос|озвучк|перевод|lostfilm|hdrezka|red\s*head\s*sound|\brhs\b|newstudio|alexfilm|кубик\s*в\s*кубе|tvshows|baibako|кураж|coldfilm|anilibria|anidub|animevost|shiza|animedia|rudub|невафильм|пифагор|св-дубль|jaskier|flarrow|звук|дублирован)/i;
const SUBTITLES_ONLY_RE = /(?:^|\s|\(|\[)(?:субтитры|субтитри|subtitles|subs)(?:\s|$|\)|\])/i;
const CAMRIP_NAME_RE = /\b(?:camrip|cam|ts|telesync|tc)\b|экранк/i;

function isSubtitlesOnlyTrack(name: string): boolean {
  if (!SUBTITLES_ONLY_RE.test(name)) return false;
  // "Оригинал (+субтитры)" and "Anime365 (Озвучка / Субтитры)" include real voiceover audio
  return !/(?:оригинал|оригінал|original|озвучк|озвучен|дубляж|дублюван|voice|dub)/i.test(name);
}

function getOriginalTrackLanguage(mediaContext?: { type?: string; country?: string }): VoiceoverLanguage {
  if (!mediaContext) return 'en';
  const country = (mediaContext.country || '').toLowerCase();
  if (/(?:сша|usa|united states|великобритан|(?<![a-z])uk(?![a-z])|британ|канад|canada|австрал|australia|ирланд|ireland|новая зеланд|new zealand)/i.test(country)) {
    return 'en';
  }
  if (/(?:украин|україн|ukraine)/i.test(country)) return 'uk';
  if (/(?:россия|росія|russia|ссср|срср|ussr|беларус|казахстан)/i.test(country)) return 'ru';
  if (mediaContext.type === 'animation') return 'other';
  if (country && /(?:япон|japan|коре|korea|кита|china|франц|france|герман|germany|испан|spain|итал|italy|турц|turkey|польш|poland|инди|india)/i.test(country)) {
    return 'other';
  }
  return 'en';
}

/** Detects voiceover language from explicit flag metadata, translator ID, and name. */
export function detectTranslatorLanguage(
  translator: TranslatorLike,
  mediaContext?: { type?: string; country?: string }
): VoiceoverLanguage {
  if (translator.lang) return translator.lang;
  const name = (translator.name || '').trim();
  if (!name) return translator.id === 18 ? 'uk' : 'ru';

  // Other explicit foreign languages BEFORE Ukrainian Cyrillic 'і' check (Kazakh/Belarusian & UK spellings like "Німецький" also contain 'і')
  if (OTHER_LANG_VOICEOVER_RE.test(name)) {
    return 'other';
  }

  // Ukrainian markers & Ukrainian-only Cyrillic letters (і, ї, є, ґ)
  if (UK_VOICEOVER_RE.test(name) || /[іїєґ]/i.test(name)) {
    return 'uk';
  }

  // Explicit English track
  if (EN_EXPLICIT_VOICEOVER_RE.test(name)) {
    return 'en';
  }

  // Original audio track (English for Western / default media, Ukrainian for UA, Russian for RU, other for anime/non-EN)
  if (ORIGINAL_VOICEOVER_RE.test(name)) {
    // Combined labels like "Дубляж / Оригинал" are primarily Russian dub fallback
    if (/(?:дубляж|озвучк)/i.test(name)) return 'ru';
    return getOriginalTrackLanguage(mediaContext);
  }

  // Russian (explicit Russian dub/studio or default CIS mirror voiceover)
  return 'ru';
}

/** Returns true only for Russian, Ukrainian, and English voiceovers. */
export function isAllowedVoiceoverLanguage(
  translator: TranslatorLike,
  mediaContext?: { type?: string; country?: string }
): boolean {
  const lang = detectTranslatorLanguage(translator, mediaContext);
  return lang === 'ru' || lang === 'uk' || lang === 'en';
}

/** Filters translator list to only RU/UK/EN voiceovers (strictly drops KZ/UZ/TR/DE/etc.). */
export function filterAllowedLanguageTranslators<T extends TranslatorLike>(
  translators: T[] | undefined | null,
  mediaContext?: { type?: string; country?: string }
): T[] {
  if (!translators || translators.length === 0) return [];
  return translators.filter((tr) => isAllowedVoiceoverLanguage(tr, mediaContext));
}

function cleanTranslatorFull(raw?: string): string {
  return (raw || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function cleanTranslatorBase(raw?: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SPECIFIC_STUDIO_ALIASES: Array<[string, RegExp]> = [
  ['lostfilm', /(?<![a-zа-яёіїєґ])(?:lostfilm|лостфильм\p{L}*|lost\s*film)(?![a-zа-яёіїєґ])/iu],
  ['hdrezka studio', /(?<![a-zа-яёіїєґ])(?:hdrezka(?:\s*studio)?|rezka(?:\s*studio)?|резк\p{L}*(?:\s*студио)?|хдрезк\p{L}*(?:\s*студио)?)(?![a-zа-яёіїєґ])/iu],
  ['red head sound', /(?<![a-zа-яёіїєґ])(?:red\s*head\s*sound|ред\s*хед\s*саунд|rhs|рхс)(?![a-zа-яёіїєґ])/iu],
  ['кубик в кубе', /(?<![a-zа-яёіїєґ])(?:кубик\s*в\s*кубе|kubik\s*v\s*kube|кубик\p{L}*)(?![a-zа-яёіїєґ])/iu],
  ['newstudio', /(?<![a-zа-яёіїєґ])(?:newstudio|new\s*studio|ньюстудио|нью\s*студио)(?![a-zа-яёіїєґ])/iu],
  ['coldfilm', /(?<![a-zа-яёіїєґ])(?:coldfilm|колдфильм\p{L}*)(?![a-zа-яёіїєґ])/iu],
  ['baibako', /(?<![a-zа-яёіїєґ])(?:baibako|байбако)(?![a-zа-яёіїєґ])/iu],
  ['alexfilm', /(?<![a-zа-яёіїєґ])(?:alexfilm|алексфильм\p{L}*)(?![a-zа-яёіїєґ])/iu],
  ['amedia', /(?<![a-zа-яёіїєґ])(?:amedia|амедиа\p{L}*)(?![a-zа-яёіїєґ])/iu],
  ['tvshows', /(?<![a-zа-яёіїєґ])(?:tvshows|tv\s*shows|твшоус)(?![a-zа-яёіїєґ])/iu],
  ['jaskier', /(?<![a-zа-яёіїєґ])(?:jaskier|яскьер)(?![a-zа-яёіїєґ])/iu],
  ['flarrow', /(?<![a-zа-яёіїєґ])(?:flarrow(?:\s*films)?|флэрроу)(?![a-zа-яёіїєґ])/iu],
  ['пифагор', /(?<![a-zа-яёіїєґ])(?:пифагор\p{L}*)(?![a-zа-яёіїєґ])/iu],
  ['кураж бамбей', /(?<![a-zа-яёіїєґ])(?:кураж\s*бамбей|kuraj\s*bambey)(?![a-zа-яёіїєґ])/iu],
  ['сыендук', /(?<![a-zа-яёіїєґ])(?:сыендук\p{L}*|sndk)(?![a-zа-яёіїєґ])/iu],
  ['anilibria', /(?<![a-zа-яёіїєґ])(?:anilibria|aniliberty|анилибри\p{L}*|анилиберти)(?![a-zа-яёіїєґ])/iu],
  ['anidub', /(?<![a-zа-яёіїєґ])(?:anidub|анидаб\p{L}*)(?![a-zа-яёіїєґ])/iu],
  ['студийная банда', /(?<![a-zа-яёіїєґ])(?:студийн\p{L}*\s*банд\p{L}*|studioband|studio\s*band)(?![a-zа-яёіїєґ])/iu],
  ['shiza project', /(?<![a-zа-яёіїєґ])(?:shiza(?:\s*project)?|шиза(?:\s*проджект)?)(?![a-zа-яёіїєґ])/iu],
  ['dream cast', /(?<![a-zа-яёіїєґ])(?:dream\s*cast|дрим\s*каст|дримкаст)(?![a-zа-яёіїєґ])/iu],
  ['anistar', /(?<![a-zа-яёіїєґ])(?:anistar|анистар)(?![a-zа-яёіїєґ])/iu],
];

const GENERIC_DUB_ALIASES: Array<[string, RegExp]> = [
  ['укр дубляж', /^(?:укр(?:аїнськ\p{L}*|аинск\p{L}*)?\s*(?:дубляж|дублюван\p{L}*|дублирован\p{L}*|озвучк\p{L}*|озвучен\p{L}*)|українськ\p{L}*)$/iu],
  ['дубляж', /^(?:(?:рус(?:ск\p{L}*)?\s+)?(?:дубляж|дублирован\p{L}*|полн\p{L}*\s+дубляж|официальн\p{L}*\s+дубляж))$/iu],
  ['оригинал', /^(?:оригинал\p{L}*|оригінал\p{L}*|original|eng(?:lish)?|английск\p{L}*)$/iu],
];

function canonicalTranslatorKey(raw?: string): string {
  const base = cleanTranslatorBase(raw)
    .replace(/\b(?:collaps|alloha|kodik|hdvb|voidboost|kinobase|kinogo|hdstudio|uakino|yummyanime)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) return '';
  for (const [canon, re] of SPECIFIC_STUDIO_ALIASES) {
    if (re.test(base)) return canon;
  }
  for (const [canon, re] of GENERIC_DUB_ALIASES) {
    if (re.test(base)) return canon;
  }
  return base;
}

/**
 * Resolves a previously watched voiceover against the current translator list.
 * Guards against cross-mirror synthetic ID collisions by checking savedTranslatorName when present.
 */
export function findSavedTranslatorId(
  translators: TranslatorLike[] | undefined | null,
  savedTranslatorId?: number,
  savedTranslatorName?: string
): number | null {
  if (!translators || translators.length === 0) return null;
  const hasSavedId = typeof savedTranslatorId === 'number' && Number.isFinite(savedTranslatorId);
  const savedFull = cleanTranslatorFull(savedTranslatorName);
  const savedBase = cleanTranslatorBase(savedTranslatorName);
  const savedCanon = canonicalTranslatorKey(savedTranslatorName);

  if (hasSavedId) {
    const byId = translators.find((t) => t.id === savedTranslatorId);
    if (byId) {
      if (!savedFull) return byId.id;
      const byIdFull = cleanTranslatorFull(byId.name);
      const byIdBase = cleanTranslatorBase(byId.name);
      const byIdCanon = canonicalTranslatorKey(byId.name);
      if (
        byIdFull === savedFull ||
        (savedBase.length >= 2 && byIdBase === savedBase) ||
        (savedCanon.length >= 2 && byIdCanon === savedCanon)
      ) {
        return byId.id;
      }
    }
  }

  if (savedFull) {
    const byExact = translators.find((t) => cleanTranslatorFull(t.name) === savedFull);
    if (byExact) return byExact.id;
  }

  if (savedBase.length >= 2) {
    const byBase = translators.find((t) => cleanTranslatorBase(t.name) === savedBase);
    if (byBase) return byBase.id;
  }

  if (savedCanon.length >= 2) {
    const byCanon = translators.find((t) => canonicalTranslatorKey(t.name) === savedCanon);
    if (byCanon) return byCanon.id;
  }

  // Soft studio token containment (e.g. "LostFilm" <-> "Рус. Проф. многоголосый LostFilm")
  if (savedCanon.length >= 4 && savedCanon !== 'дубляж' && savedCanon !== 'оригинал') {
    const byContains = translators.find((t) => {
      const c = canonicalTranslatorKey(t.name);
      return c.length >= 4 && (c.includes(savedCanon) || savedCanon.includes(c));
    });
    if (byContains) return byContains.id;
  }

  return null;
}

/**
 * Picks the best voiceover ID for the active UI language ('ru' | 'uk' | 'en').
 * If a saved voiceover from watch history matches, it takes priority.
 * Otherwise falls back to UI language, then Russian ('ru'), and finally site default / first item.
 */
export function selectPreferredTranslatorId(
  translators: TranslatorLike[] | undefined | null,
  uiLanguage: 'ru' | 'uk' | 'en' = 'ru',
  options: {
    currentTranslatorId?: number;
    type?: string;
    country?: string;
    savedTranslatorId?: number;
    savedTranslatorName?: string;
  } = {}
): number {
  if (!translators || translators.length === 0) {
    return typeof options.currentTranslatorId === 'number' ? options.currentTranslatorId : 0;
  }

  const remembered = findSavedTranslatorId(translators, options.savedTranslatorId, options.savedTranslatorName);
  if (remembered !== null) {
    return remembered;
  }

  const ctx = { type: options.type, country: options.country };
  const scoreForLang = (
    tr: TranslatorLike,
    targetLang: 'ru' | 'uk' | 'en',
    index: number,
    allowSubtitlesOnly: boolean
  ): number => {
    const detected = detectTranslatorLanguage(tr, ctx);
    if (detected !== targetLang) return -1;
    const name = (tr.name || '').trim();
    const isCam = Boolean(tr.camrip || CAMRIP_NAME_RE.test(name));
    const isSubsOnly = isSubtitlesOnlyTrack(name);
    if (isSubsOnly && !allowSubtitlesOnly) return -1;

    let score = 1000;
    if (isCam) score -= 500;
    if (isSubsOnly) score -= 350;

    // For English, prefer explicit "English / Английский" over implicit "Оригинал"
    if (targetLang === 'en') {
      if (tr.lang === 'en' || EN_EXPLICIT_VOICEOVER_RE.test(name)) score += 120;
    } else if (targetLang === 'uk') {
      if (tr.lang === 'uk' || UK_VOICEOVER_RE.test(name)) score += 80;
      if (/дубляж|дублювання/i.test(name)) score += 40;
    } else {
      if (tr.lang === 'ru' || RU_EXPLICIT_VOICEOVER_RE.test(name)) score += 60;
      if (/дубляж|дублирован/i.test(name)) score += 30;
    }

    // Preserve the mirror's active/default voiceover when it already cleanly matches the target language
    if (typeof options.currentTranslatorId === 'number' && tr.id === options.currentTranslatorId && !isCam && !isSubsOnly) {
      score += 200;
    }

    // Stable tie-break: keep earlier list order
    return score - index * 0.01;
  };

  const pickBest = (targetLang: 'ru' | 'uk' | 'en', allowSubtitlesOnly: boolean): TranslatorLike | null => {
    let best: TranslatorLike | null = null;
    let bestScore = -1;
    for (let i = 0; i < translators.length; i++) {
      const s = scoreForLang(translators[i], targetLang, i, allowSubtitlesOnly);
      if (s > bestScore) {
        bestScore = s;
        best = translators[i];
      }
    }
    return best;
  };

  // 1. Prefer a real voiceover (audio dub) matching the user's interface language
  const primary = pickBest(uiLanguage, false);
  if (primary) return primary.id;

  // 2. Fallback to a real Russian voiceover when interface language voiceover is unavailable
  if (uiLanguage !== 'ru') {
    const ruFallback = pickBest('ru', false);
    if (ruFallback) return ruFallback.id;
  }

  // 3. If no real dub exists in either language, allow subtitles-only tracks (UI language first, then Russian)
  const subsPrimary = pickBest(uiLanguage, true);
  if (subsPrimary) return subsPrimary.id;
  if (uiLanguage !== 'ru') {
    const subsRu = pickBest('ru', true);
    if (subsRu) return subsRu.id;
  }

  // 4. Last resort: valid site default or first available translator
  if (
    typeof options.currentTranslatorId === 'number' &&
    translators.some((t) => t.id === options.currentTranslatorId)
  ) {
    return options.currentTranslatorId;
  }
  return translators[0].id;
}

export interface NextEpisodeTarget {
  seasonId: number;
  episodeId: number;
  isNextSeason: boolean;
  fromSeasonId: number;
}

/**
 * Resolves the next episode to play after (seasonId, episodeId).
 * When the current episode is the last one in its season, advances to the first
 * episode of the next non-empty season with isNextSeason = true.
 */
export function getNextEpisodeTarget(
  seasons: Array<{ id: number; episodes: Array<{ episodeId: number }> }> | undefined,
  seasonId: number | undefined,
  episodeId: number | undefined
): NextEpisodeTarget | null {
  if (!seasons || seasons.length === 0 || seasonId === undefined || episodeId === undefined) {
    return null;
  }
  const currentSeasonIndex = seasons.findIndex((s) => s.id === seasonId);
  if (currentSeasonIndex < 0) return null;

  const currentSeason = seasons[currentSeasonIndex];
  const currentEpIndex = currentSeason.episodes.findIndex((e) => e.episodeId === episodeId);
  if (currentEpIndex < 0) return null;

  const nextInSeason = currentSeason.episodes[currentEpIndex + 1];
  if (nextInSeason) {
    return {
      seasonId,
      episodeId: nextInSeason.episodeId,
      isNextSeason: false,
      fromSeasonId: seasonId,
    };
  }

  for (let i = currentSeasonIndex + 1; i < seasons.length; i++) {
    const nextSeason = seasons[i];
    if (nextSeason.episodes && nextSeason.episodes.length > 0) {
      return {
        seasonId: nextSeason.id,
        episodeId: nextSeason.episodes[0].episodeId,
        isNextSeason: true,
        fromSeasonId: seasonId,
      };
    }
  }

  return null;
}

function extractMediaPathKey(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const parsed = new URL(trimmed);
      return parsed.pathname.replace(/\/+$/, '').toLowerCase();
    }
  } catch {}
  if (trimmed.startsWith('/')) {
    return trimmed.split('?')[0].replace(/\/+$/, '').toLowerCase();
  }
  return '';
}

function extractNumericRezkaId(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (/^\d{2,10}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/\/(\d{2,10})-[^/]+\.html(?:$|\?)/i);
  return match ? match[1] : '';
}

function normalizeHistoryTitle(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .toLowerCase()
    .replace(/\(\s*(?:19|20)\d{2}(?:\s*[-–—]\s*(?:(?:19|20)\d{2}|\.\.\.|наст\.?\s*вр\.?))?\s*\)/gi, ' ')
    .replace(
      /\(\s*(?:(?:все\s+сезоны|all\s+seasons)|(?:сезон(?:ы|ов)?|seasons?)\s*\d+(?:\s*[-–—,]\s*\d+)*|\d+(?:\s*[-–—]\s*\d+)?\s*(?:сезон(?:а|ы|ов)?|seasons?))\s*\)/gi,
      ' '
    )
    .replace(
      /(?:^|[\s([\-–—])(?:(?:все\s+сезоны|all\s+seasons)|(?:сезон(?:ы|ов)?|seasons?)\s*\d+(?:\s*[-–—]\s*\d+)?|\d+(?:\s*[-–—]\s*\d+)?\s*(?:сезон(?:а|ы|ов)?|seasons?))(?=$|[\s)\]\-–—,.])/gi,
      ' '
    )
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function areMediaTypesCompatible(a?: string, b?: string): boolean {
  if (!a || !b || a === b) return true;
  if ((a === 'films' && b === 'series') || (a === 'series' && b === 'films')) return false;
  if ((a === 'films' && b === 'show') || (a === 'show' && b === 'films')) return false;
  return true;
}

/**
 * Matches a watch history entry against a media item/details across mirrors.
 * Handles exact ID/URL matches, cross-mirror HDRezka path/ID matches, and normalized title matches.
 */
export function matchesMediaHistory(
  historyItem: { mediaId: string; url?: string; title?: string; origTitle?: string; type?: string },
  media: { id: string; url?: string; title?: string; origTitle?: string; type?: string }
): boolean {
  if (!historyItem || !media) return false;

  if (
    historyItem.mediaId === media.id ||
    (Boolean(media.url) && (historyItem.url === media.url || historyItem.mediaId === media.url)) ||
    (Boolean(historyItem.url) && historyItem.url === media.id)
  ) {
    return true;
  }

  const hPath = extractMediaPathKey(historyItem.url || historyItem.mediaId);
  const mPath = extractMediaPathKey(media.url || media.id);
  if (hPath && mPath && hPath === mPath) {
    return true;
  }

  const hIsProviderPrefixed = /^(?:kinogo|kinobase|hdstudio|yani|aniliberty|animevost|anime365)-/i.test(historyItem.mediaId);
  const mIsProviderPrefixed = /^(?:kinogo|kinobase|hdstudio|yani|aniliberty|animevost|anime365)-/i.test(media.id);
  if (!hIsProviderPrefixed && !mIsProviderPrefixed) {
    const hNum = extractNumericRezkaId(historyItem.url || historyItem.mediaId);
    const mNum = extractNumericRezkaId(media.url || media.id);
    if (hNum && mNum && hNum === mNum && areMediaTypesCompatible(historyItem.type, media.type)) {
      return true;
    }
  }

  if (!areMediaTypesCompatible(historyItem.type, media.type)) {
    return false;
  }

  const hTitles = [normalizeHistoryTitle(historyItem.title), normalizeHistoryTitle(historyItem.origTitle)].filter(
    (t) => t.length >= 2
  );
  const mTitles = [normalizeHistoryTitle(media.title), normalizeHistoryTitle(media.origTitle)].filter(
    (t) => t.length >= 2
  );
  return hTitles.some((ht) => mTitles.includes(ht));
}

/** Returns the most recently watched history entry matching the given media across mirrors. */
export function findMatchingWatchHistory<
  T extends { mediaId: string; url?: string; title?: string; origTitle?: string; type?: string; lastWatchedAt?: number }
>(
  watchHistory: T[],
  media: { id: string; url?: string; title?: string; origTitle?: string; type?: string } | null | undefined
): T | undefined {
  if (!media || !watchHistory || watchHistory.length === 0) return undefined;
  let best: T | undefined;
  for (const entry of watchHistory) {
    if (!matchesMediaHistory(entry, media)) continue;
    if (!best || (entry.lastWatchedAt || 0) > (best.lastWatchedAt || 0)) {
      best = entry;
    }
  }
  return best;
}

/** Checks whether two watch history entries refer to the same title across episodes and mirrors. */
export function areSameWatchHistoryMedia(
  a: { id?: string; mediaId: string; url?: string; title?: string; origTitle?: string; type?: string },
  b: { id?: string; mediaId: string; url?: string; title?: string; origTitle?: string; type?: string }
): boolean {
  if (!a || !b) return false;
  if (a.id && b.id && a.id === b.id) return true;
  if (a.mediaId && b.mediaId && a.mediaId === b.mediaId) return true;
  return (
    matchesMediaHistory(a, { id: b.mediaId, url: b.url, title: b.title, origTitle: b.origTitle, type: b.type }) ||
    matchesMediaHistory(b, { id: a.mediaId, url: a.url, title: a.title, origTitle: a.origTitle, type: a.type })
  );
}

/** Collapses duplicate watch history entries (per-episode or cross-mirror) keeping the most recent one. */
export function deduplicateWatchHistory<
  T extends {
    id?: string;
    mediaId: string;
    url?: string;
    title?: string;
    origTitle?: string;
    poster?: string;
    type?: string;
    season?: number;
    episode?: number;
    translatorId?: number;
    translatorName?: string;
    currentTime?: number;
    lastWatchedAt?: number;
  }
>(entries: T[]): T[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const sorted = [...entries].sort((a, b) => {
    const timeDiff = (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0);
    if (timeDiff !== 0) return timeDiff;
    const seasonDiff = (b.season || 0) - (a.season || 0);
    if (seasonDiff !== 0) return seasonDiff;
    const epDiff = (b.episode || 0) - (a.episode || 0);
    if (epDiff !== 0) return epDiff;
    return (b.currentTime || 0) - (a.currentTime || 0);
  });

  const result: T[] = [];
  for (const entry of sorted) {
    if (!entry || (!entry.mediaId && !entry.id)) continue;
    const existingIdx = result.findIndex((kept) => areSameWatchHistoryMedia(kept, entry));
    if (existingIdx < 0) {
      result.push({ ...entry });
      continue;
    }
    // Backfill missing optional metadata from older duplicate without altering episode/progress/timestamp
    const kept = result[existingIdx];
    if (!kept.origTitle && entry.origTitle) kept.origTitle = entry.origTitle;
    if (!kept.poster && entry.poster) kept.poster = entry.poster;
    if (!kept.url && entry.url) kept.url = entry.url;
    if (!kept.translatorName && entry.translatorName) kept.translatorName = entry.translatorName;
    if (
      typeof kept.translatorId !== 'number' &&
      typeof entry.translatorId === 'number' &&
      kept.mediaId === entry.mediaId
    ) {
      kept.translatorId = entry.translatorId;
    }
  }
  return result;
}

const VOICEOVER_PREFS_STORAGE_KEY = 'hdrezka_voiceover_prefs_v1';
const VOICEOVER_PREFS_MAX_ITEMS = 300;

export interface SavedVoiceoverPref {
  mediaId: string;
  url?: string;
  title?: string;
  origTitle?: string;
  type?: string;
  translatorId: number;
  translatorName?: string;
  updatedAt: number;
}

let inMemoryVoiceoverPrefs: SavedVoiceoverPref[] | null = null;

function readVoiceoverPrefs(): SavedVoiceoverPref[] {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      const raw = localStorage.getItem(VOICEOVER_PREFS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          inMemoryVoiceoverPrefs = parsed;
          return parsed;
        }
      }
    }
  } catch {}
  return inMemoryVoiceoverPrefs ? [...inMemoryVoiceoverPrefs] : [];
}

function writeVoiceoverPrefs(prefs: SavedVoiceoverPref[]): void {
  const trimmed = prefs
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, VOICEOVER_PREFS_MAX_ITEMS);
  inMemoryVoiceoverPrefs = trimmed;
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(VOICEOVER_PREFS_STORAGE_KEY, JSON.stringify(trimmed));
    }
  } catch {}
}

export function clearVoiceoverPreferences(): void {
  inMemoryVoiceoverPrefs = [];
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.removeItem === 'function') {
      localStorage.removeItem(VOICEOVER_PREFS_STORAGE_KEY);
    }
  } catch {}
}

/** Persists the user's chosen voiceover for a title so it survives mirror switches, navigation, and restarts. */
export function saveVoiceoverPreference(
  media: { id: string; url?: string; title?: string; origTitle?: string; type?: string } | null | undefined,
  translatorId: number,
  translatorName?: string,
  options?: { preserveExistingIfMissing?: boolean; availableTranslators?: TranslatorLike[] }
): void {
  if (!media || typeof translatorId !== 'number' || !Number.isFinite(translatorId)) return;
  const prefs = readVoiceoverPrefs();
  if (options?.preserveExistingIfMissing && options.availableTranslators?.length) {
    const existing = prefs.find((p) => matchesMediaHistory(p, media));
    if (
      existing &&
      findSavedTranslatorId(options.availableTranslators, existing.translatorId, existing.translatorName) === null
    ) {
      // Current mirror lacks the user's saved voiceover; keep the explicit preference for mirrors that have it
      return;
    }
  }
  const entry: SavedVoiceoverPref = {
    mediaId: media.id,
    url: media.url || undefined,
    title: media.title || undefined,
    origTitle: media.origTitle || undefined,
    type: media.type || undefined,
    translatorId,
    translatorName: translatorName?.trim() || undefined,
    updatedAt: Date.now(),
  };
  const filtered = prefs.filter((p) => !matchesMediaHistory(p, media));
  filtered.unshift(entry);
  writeVoiceoverPrefs(filtered);
}

/** Looks up the saved voiceover preference for a title across mirrors. */
export function getSavedVoiceoverPreference(
  media: { id: string; url?: string; title?: string; origTitle?: string; type?: string } | null | undefined
): SavedVoiceoverPref | undefined {
  if (!media) return undefined;
  const prefs = readVoiceoverPrefs();
  let best: SavedVoiceoverPref | undefined;
  for (const p of prefs) {
    if (!matchesMediaHistory(p, media)) continue;
    if (!best || (p.updatedAt || 0) > (best.updatedAt || 0)) {
      best = p;
    }
  }
  return best;
}

/** Returns the freshest remembered voiceover combining dedicated preferences and watch history. */
export function resolveRememberedVoiceover(
  media: { id: string; url?: string; title?: string; origTitle?: string; type?: string } | null | undefined,
  watchHistory?: Array<{
    mediaId: string;
    url?: string;
    title?: string;
    origTitle?: string;
    type?: string;
    translatorId?: number;
    translatorName?: string;
    lastWatchedAt?: number;
  }>
): { translatorId?: number; translatorName?: string; updatedAt: number } | undefined {
  if (!media) return undefined;
  const pref = getSavedVoiceoverPreference(media);
  const hist = watchHistory ? findMatchingWatchHistory(watchHistory, media) : undefined;
  const histHasVoice = Boolean(hist && (typeof hist.translatorId === 'number' || hist.translatorName));
  if (pref && histHasVoice && hist) {
    if ((pref.updatedAt || 0) >= (hist.lastWatchedAt || 0)) {
      return { translatorId: pref.translatorId, translatorName: pref.translatorName, updatedAt: pref.updatedAt };
    }
    return { translatorId: hist.translatorId, translatorName: hist.translatorName, updatedAt: hist.lastWatchedAt || 0 };
  }
  if (pref) {
    return { translatorId: pref.translatorId, translatorName: pref.translatorName, updatedAt: pref.updatedAt };
  }
  if (histHasVoice && hist) {
    return { translatorId: hist.translatorId, translatorName: hist.translatorName, updatedAt: hist.lastWatchedAt || 0 };
  }
  return undefined;
}

export type VoiceoverReasonKey =
  | 'reviewMentions'
  | 'mostPopularOnSite'
  | 'topStudioChoice'
  | 'cleanDubChoice'
  | 'originalWithSubs';

export interface VoiceoverRecommendation {
  translator: TranslatorLike;
  sharePercent: number;
  mentionCount: number;
  reasonKey: VoiceoverReasonKey;
}

const STUDIO_POPULARITY_BY_TYPE: Record<string, Array<{ re: RegExp; bonus: number }>> = {
  films: [
    { re: /(?:^|\b)(?:дубляж|дублирован|полный\s+дубляж|официальн\p{L}*\s+дубляж)/iu, bonus: 140 },
    { re: /red\s*head\s*sound|\brhs\b|\bрхс\b/i, bonus: 135 },
    { re: /hdrezka|резка/i, bonus: 115 },
    { re: /tvshows|lostfilm|лостфильм|пифагор|моссфильм|невафильм|rhs/i, bonus: 105 },
    { re: /кубик\s*в\s*кубе|newstudio|jaskier|fhd/i, bonus: 95 },
  ],
  series: [
    { re: /lostfilm|лостфильм/i, bonus: 145 },
    { re: /hdrezka|резка/i, bonus: 135 },
    { re: /кубик\s*в\s*кубе|kubik/i, bonus: 132 },
    { re: /red\s*head\s*sound|\brhs\b|\bрхс\b|amedia|амедиа/i, bonus: 125 },
    { re: /newstudio|alexfilm|tvshows|jaskier|кураж/i, bonus: 115 },
    { re: /(?:^|\b)(?:дубляж|дублирован)/iu, bonus: 110 },
  ],
  animation: [
    { re: /anilibria|aniliberty|анилибри/i, bonus: 150 },
    { re: /студийн\p{L}*\s+банд|studioband/iu, bonus: 142 },
    { re: /anidub|анидаб|dream\s*cast|дрим\s*каст/i, bonus: 125 },
    { re: /shiza|шиза|anistar|анистар|jam|джем/i, bonus: 110 },
    { re: /(?:^|\b)(?:дубляж|дублирован)/iu, bonus: 105 },
  ],
  cartoons: [
    { re: /(?:^|\b)(?:дубляж|дублирован)/iu, bonus: 145 },
    { re: /сыендук|sndk|пифагор|hdrezka|кубик\s*в\s*кубе/i, bonus: 130 },
    { re: /red\s*head\s*sound|\brhs\b|\bрхс\b/i, bonus: 120 },
  ],
};

const POSITIVE_REVIEW_RE = /(?:топ|лучш|совету|рекоменду|выбирай|смотрите\s+в|классн|огонь|идеальн|супер|бомб|шикарн|best|recommend|great)/i;
const NEGATIVE_REVIEW_RE = /(?:ужасн|плох|отврат|не\s+совету|только\s+не|уши\s+вянут|кошмар|шлак|мусор|bad|terrible|avoid)/i;

/**
 * Recommends the voiceovers users most commonly pick for a specific title,
 * combining real viewer review mentions for this title, site popularity order,
 * studio reputation for the title's type/genres, and UI language.
 */
export function recommendVoiceoversForTitle(
  translators: TranslatorLike[] | undefined | null,
  context: {
    currentTranslatorId?: number;
    type?: string;
    country?: string;
    genres?: string[];
    reviews?: Array<{ text: string }>;
    uiLanguage?: 'ru' | 'uk' | 'en';
  } = {}
): VoiceoverRecommendation[] {
  if (!translators || translators.length === 0) return [];
  const uiLang = context.uiLanguage || 'ru';
  const typeKey =
    context.type === 'series' || context.type === 'animation' || context.type === 'cartoons'
      ? context.type
      : 'films';
  const studioRules = STUDIO_POPULARITY_BY_TYPE[typeKey] || STUDIO_POPULARITY_BY_TYPE.films;
  const isComedyOrSitcom = (context.genres || []).some((g) => /комед|comedy|ситком|sitcom/i.test(g));
  const reviewTexts = (context.reviews || []).map((r) => (r?.text || '').toLowerCase()).filter(Boolean);

  const scored = translators.map((tr, index) => {
    const name = (tr.name || '').trim();
    const canon = canonicalTranslatorKey(name);
    const isCam = Boolean(tr.camrip || CAMRIP_NAME_RE.test(name));
    const isSubs = isSubtitlesOnlyTrack(name);
    const detectedLang = detectTranslatorLanguage(tr, { type: context.type, country: context.country });

    let score = 100;
    // Earlier position in mirror translator list correlates with popularity on the site
    score += Math.max(0, 45 - index * 6);

    const isSiteDefault = typeof context.currentTranslatorId === 'number' && tr.id === context.currentTranslatorId;
    if (isSiteDefault && !isCam && !isSubs) {
      score += 55;
    }

    // Studio reputation tailored to this title's content type
    let studioBonus = 0;
    for (const rule of studioRules) {
      if (rule.re.test(name)) {
        studioBonus = Math.max(studioBonus, rule.bonus);
      }
    }
    if (isComedyOrSitcom && /кураж|кубик\s*в\s*кубе|сыендук/i.test(name)) {
      studioBonus = Math.max(studioBonus, 145);
    }
    score += studioBonus;

    // Language alignment with the user's interface language
    if (detectedLang === uiLang) {
      score += uiLang === 'uk' ? 95 : uiLang === 'en' ? 90 : 40;
    } else if (uiLang === 'uk' && detectedLang === 'ru') {
      score += 20;
    }

    // Count real mentions of this voiceover in the title's user reviews/comments (including studio aliases)
    let mentionCount = 0;
    const studioAliasEntry = SPECIFIC_STUDIO_ALIASES.find(([key]) => key === canon);
    if (reviewTexts.length > 0 && canon.length >= 3 && canon !== 'дубляж' && canon !== 'оригинал') {
      for (const text of reviewTexts) {
        const matched =
          (studioAliasEntry ? studioAliasEntry[1].test(text) : false) ||
          text.includes(canon) ||
          (name.length >= 4 && text.includes(name.toLowerCase()));
        if (matched) {
          if (NEGATIVE_REVIEW_RE.test(text) && !POSITIVE_REVIEW_RE.test(text)) {
            score -= 55;
          } else {
            mentionCount += 1;
            score += POSITIVE_REVIEW_RE.test(text) ? 75 : 40;
          }
        }
      }
    } else if (reviewTexts.length > 0 && canon === 'дубляж') {
      for (const text of reviewTexts) {
        if (/(?:в\s+дубляж|дубляж\s+(?:топ|лучш|супер|отличн)|лучше\s+в\s+дубляж)/i.test(text)) {
          if (NEGATIVE_REVIEW_RE.test(text) && !POSITIVE_REVIEW_RE.test(text)) {
            score -= 40;
          } else {
            mentionCount += 1;
            score += 55;
          }
        }
      }
    }

    if (isCam) score -= 220;
    if (isSubs) score -= 90;
    if (tr.premium) score += 10;

    let reasonKey: VoiceoverReasonKey = 'cleanDubChoice';
    if (mentionCount > 0) {
      reasonKey = 'reviewMentions';
    } else if (isSubs) {
      reasonKey = 'originalWithSubs';
    } else if (studioBonus >= 120) {
      reasonKey = 'topStudioChoice';
    } else if (isSiteDefault) {
      reasonKey = 'mostPopularOnSite';
    }

    return { tr, score: Math.max(10, score), mentionCount, reasonKey };
  });

  scored.sort((a, b) => b.score - a.score);
  // Distribute 100% across ALL available voiceovers (Hamilton largest-remainder with power weighting)
  const maxScore = Math.max(1, scored[0]?.score || 1);
  const weights = scored.map((item) => Math.pow(Math.max(10, item.score) / maxScore, 3));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
  const minFloor = scored.length <= 50 ? 1 : 0;
  const distributable = Math.max(0, 100 - minFloor * scored.length);
  const exactExtras = weights.map((w) => (w / totalWeight) * distributable);
  const shares = exactExtras.map((val) => minFloor + Math.floor(val));
  let remainder = 100 - shares.reduce((s, v) => s + v, 0);
  if (remainder > 0) {
    const order = exactExtras
      .map((val, idx) => ({ idx, frac: val - Math.floor(val) }))
      .sort((a, b) => b.frac - a.frac || a.idx - b.idx);
    for (let i = 0; i < remainder && i < order.length; i++) {
      shares[order[i].idx] += 1;
    }
  }

  return scored.map((item, idx) => ({
    translator: item.tr,
    sharePercent: shares[idx],
    mentionCount: item.mentionCount,
    reasonKey: item.reasonKey,
  }));
}

/** Normalizes any YouTube or trailer URL into safe embedUrl + watchUrl pair. */
export function normalizeTrailerUrl(rawUrl?: string | null): { embedUrl?: string; watchUrl?: string } | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let cleaned = rawUrl.trim();
  if (!cleaned) return null;
  if (cleaned.startsWith('//')) cleaned = `https:${cleaned}`;
  if (!/^https?:\/\//i.test(cleaned)) return null;

  try {
    const u = new URL(cleaned);
    const host = u.hostname.toLowerCase();
    let ytId = '';
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      ytId = u.pathname.replace(/^\/+/, '').split('/')[0];
    } else if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      if (u.pathname.startsWith('/embed/')) {
        ytId = u.pathname.slice('/embed/'.length).split('/')[0];
      } else if (u.pathname.startsWith('/shorts/')) {
        ytId = u.pathname.slice('/shorts/'.length).split('/')[0];
      } else if (u.pathname === '/watch') {
        ytId = u.searchParams.get('v') || '';
      }
    }
    if (ytId && /^[a-zA-Z0-9_-]{11}$/.test(ytId)) {
      return {
        embedUrl: `https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0&modestbranding=1&iv_load_policy=3&playsinline=1`,
        watchUrl: `https://www.youtube.com/watch?v=${ytId}`,
      };
    }
    return { embedUrl: cleaned, watchUrl: cleaned };
  } catch {
    return null;
  }
}

/** Merges multiple season lists (e.g. per-translator + Collaps/Kinogo/cached) without dropping seasons or episodes. */
export function mergeSeasons(...seasonLists: Array<Season[] | undefined>): Season[] {
  const bySeasonId = new Map<number, { id: number; title: string; episodes: Map<number, Season['episodes'][number]> }>();

  for (const list of seasonLists) {
    if (!Array.isArray(list) || list.length === 0) continue;
    for (const season of list) {
      if (!season || !Number.isFinite(season.id) || season.id <= 0) continue;
      let entry = bySeasonId.get(season.id);
      if (!entry) {
        entry = {
          id: season.id,
          title: season.title || `Сезон ${season.id}`,
          episodes: new Map(),
        };
        bySeasonId.set(season.id, entry);
      }
      if (!Array.isArray(season.episodes)) continue;
      for (const ep of season.episodes) {
        if (!ep) continue;
        const epNum = Number(ep.episodeId ?? ep.id);
        if (!Number.isFinite(epNum) || epNum <= 0) continue;
        if (!entry.episodes.has(epNum)) {
          entry.episodes.set(epNum, {
            id: epNum,
            episodeId: epNum,
            seasonId: season.id,
            title: ep.title || `Серия ${epNum}`,
          });
        }
      }
    }
  }

  return Array.from(bySeasonId.values())
    .filter((s) => s.episodes.size > 0)
    .sort((a, b) => a.id - b.id)
    .map((s) => ({
      id: s.id,
      title: s.title,
      episodes: Array.from(s.episodes.values()).sort((a, b) => a.episodeId - b.episodeId),
    }));
}

const MONTH_NAME_TO_INDEX: Record<string, number> = {
  // Russian
  янв: 0, январь: 0, января: 0, январе: 0,
  фев: 1, февраль: 1, февраля: 1, феврале: 1,
  мар: 2, март: 2, марта: 2, марте: 2,
  апр: 3, апрель: 3, апреля: 3, апреле: 3,
  май: 4, мая: 4, мае: 4,
  июн: 5, июнь: 5, июня: 5, июне: 5,
  июл: 6, июль: 6, июля: 6, июле: 6,
  авг: 7, август: 7, августа: 7, августе: 7,
  сен: 8, сентябрь: 8, сентября: 8, сентябре: 8,
  окт: 9, октябрь: 9, октября: 9, октябре: 9,
  ноя: 10, ноябрь: 10, ноября: 10, ноябре: 10,
  дек: 11, декабрь: 11, декабря: 11, декабре: 11,
  // Ukrainian
  січ: 0, січень: 0, січня: 0, січні: 0,
  лют: 1, лютий: 1, лютого: 1, лютому: 1,
  бер: 2, березень: 2, березня: 2, березні: 2,
  кві: 3, квітень: 3, квітня: 3, квітні: 3,
  тра: 4, травень: 4, травня: 4, травні: 4,
  чер: 5, червень: 5, червня: 5, червні: 5,
  лип: 6, липень: 6, липня: 6, липні: 6,
  сер: 7, серпень: 7, серпня: 7, серпні: 7,
  вер: 8, вересень: 8, вересня: 8, вересні: 8,
  жов: 9, жовтень: 9, жовтня: 9, жовтні: 9,
  лис: 10, листопад: 10, листопада: 10, листопаді: 10,
  гру: 11, грудень: 11, грудня: 11, грудні: 11,
  // English
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

function buildValidatedDate(year: number, monthIndex: number, day: number): Date | null {
  if (!Number.isFinite(year) || year < 1900 || year > 2100) return null;
  if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) return null;
  const d = new Date(year, monthIndex, day, 12, 0, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== monthIndex || d.getDate() !== day) return null;
  return d;
}

/** Parses Russian, Ukrainian, English, ISO (YYYY-MM-DD), or DD.MM.YYYY release dates. */
export function parseReleaseDate(raw?: string): Date | null {
  if (!raw || typeof raw !== 'string') return null;
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return null;

  // ISO: 2026-12-18
  const iso = text.match(/\b(19\d{2}|20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) {
    return buildValidatedDate(parseInt(iso[1], 10), parseInt(iso[2], 10) - 1, parseInt(iso[3], 10));
  }

  // DD.MM.YYYY or DD/MM/YYYY
  const dmy = text.match(/\b(\d{1,2})[./](\d{1,2})[./](19\d{2}|20\d{2})\b/);
  if (dmy) {
    return buildValidatedDate(parseInt(dmy[3], 10), parseInt(dmy[2], 10) - 1, parseInt(dmy[1], 10));
  }

  // "18 декабря 2026" / "7 января 2027" / "18 Dec 2026"
  const dayMonthYear = text.match(/\b(\d{1,2})\s+([a-zа-яёіїєґ]+)\.?\s*,?\s*(19\d{2}|20\d{2})\b/i);
  if (dayMonthYear) {
    const mIdx = MONTH_NAME_TO_INDEX[dayMonthYear[2].toLowerCase()];
    if (mIdx !== undefined) {
      return buildValidatedDate(parseInt(dayMonthYear[3], 10), mIdx, parseInt(dayMonthYear[1], 10));
    }
  }

  // "December 18, 2026"
  const monthDayYear = text.match(/\b([a-zа-яёіїєґ]+)\.?\s+(\d{1,2})\s*,?\s*(19\d{2}|20\d{2})\b/i);
  if (monthDayYear) {
    const mIdx = MONTH_NAME_TO_INDEX[monthDayYear[1].toLowerCase()];
    if (mIdx !== undefined) {
      return buildValidatedDate(parseInt(monthDayYear[3], 10), mIdx, parseInt(monthDayYear[2], 10));
    }
  }

  return null;
}

const UPCOMING_STATUS_RE =
  /(?:скоро|анонс|ожидается|ещ[её]\s+не\s+вышел|не\s+вышел|в\s+кино\s+с|только\s+трейлер|трейлер|coming\s+soon|announcement|unreleased)/i;
const PLACEHOLDER_TRANSLATOR_RE = /^оригинал\s*\/\s*по\s+умолчанию$/i;
const PLACEHOLDER_RELEASE_DATE_RE =
  /^(?:неизвестно|невідомо|unknown|tba|tbd|n\/?a|нет|скоро|—|-|\?+|(?:19|20)\d{2}\s*(?:г\.?|год[а]?)?)$/i;
const CLEAN_DIGITAL_QUALITY_RE =
  /\b(?:web-?dl|web-?rip|bd-?rip|blu-?ray|hd-?rip|hd-?tv|dvd-?rip|4k|uhd|2160p?|1440p?|1080p?|720p?)\b/i;

/** Strips placeholder values ("Неизвестно", "-", bare 4-digit year) from scraped release dates. */
export function sanitizeReleaseDate(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned || PLACEHOLDER_RELEASE_DATE_RE.test(cleaned)) return '';
  return cleaned;
}

export function hasRealCleanTranslator(translators?: Translator[]): boolean {
  if (!Array.isArray(translators) || translators.length === 0) return false;
  return translators.some((tr) => {
    if (!tr || tr.camrip || isCamRipText(tr.name)) return false;
    if (tr.id === 0 && PLACEHOLDER_TRANSLATOR_RE.test((tr.name || '').trim())) return false;
    return true;
  });
}

/** Determines whether a movie/series has not yet been released in watchable HD quality. */
export function detectUnreleasedMedia(params: {
  year?: number;
  releaseDate?: string;
  statusText?: string;
  qualityText?: string;
  hasPlayableStream?: boolean;
  translators?: Translator[];
  antiBot?: boolean;
  now?: Date;
}): boolean {
  if (params.antiBot) return false;
  const now = params.now || new Date();
  const currentYear = now.getFullYear();
  const hasCleanTr = hasRealCleanTranslator(params.translators);
  const hasStream = Boolean(params.hasPlayableStream);
  const qualityIsCamRip = Boolean(params.qualityText && isCamRipText(params.qualityText));
  const qualityIsCleanDigital = Boolean(
    params.qualityText && !qualityIsCamRip && CLEAN_DIGITAL_QUALITY_RE.test(params.qualityText)
  );

  // Explicit TS/CAMRip quality on a current or future year release with no clean voiceover -> not released in good quality.
  if (qualityIsCamRip && !hasCleanTr && params.year && params.year >= currentYear) {
    return true;
  }

  // If a real non-CamRip stream/player and either a clean voiceover or clean digital quality badge exist, it is watchable.
  if (hasStream && !qualityIsCamRip && (hasCleanTr || qualityIsCleanDigital)) {
    return false;
  }

  if (params.statusText && UPCOMING_STATUS_RE.test(params.statusText) && !hasStream) {
    return true;
  }

  const parsedDate = parseReleaseDate(params.releaseDate);
  if (parsedDate && parsedDate.getTime() > now.getTime() && (!hasStream || qualityIsCamRip)) {
    return true;
  }

  if (params.year && params.year > currentYear && !hasStream) {
    return true;
  }

  if (params.year && params.year === currentYear && !hasStream && !hasCleanTr && !qualityIsCleanDigital) {
    return true;
  }

  return false;
}

function qualityScore(label: string): number {
  const lower = label.toLowerCase();
  if (lower.includes('2160') || lower.includes('4k') || lower.includes('uhd')) return 2160;
  if (lower.includes('1440')) return 1440;
  if (lower.includes('1080') && lower.includes('ultra')) return 1081;
  if (lower.includes('1080') || lower.includes('fhd') || lower.includes('full')) return 1080;
  if (lower.includes('720')) return 720;
  const numMatch = lower.match(/\b(\d{3,4})p\b/);
  if (numMatch) return parseInt(numMatch[1], 10);
  if (/^(?:auto|hd|hls)$/i.test(lower.trim())) return 720;
  return 0;
}

/** Checks whether a StreamData response contains a clean, non-CamRip HD (>= 720p) stream. */
export function hasGoodQualityStream(
  streamData?: StreamData | null
): { available: boolean; bestQuality?: string } {
  if (!streamData || !Array.isArray(streamData.streams) || streamData.streams.length === 0) {
    return { available: false };
  }
  if (isCamRipText(streamData.sourceName)) {
    return { available: false };
  }

  let bestScore = 0;
  let bestLabel: string | undefined;

  for (const s of streamData.streams) {
    if (!s || (!s.hls && !s.mp4)) continue;
    const q = (s.quality || '').trim();
    if (isCamRipText(q)) continue;
    const score = qualityScore(q);
    if (score >= 720 && score > bestScore) {
      bestScore = score;
      bestLabel = q === 'Auto' || q === 'auto' ? 'HD' : q || 'HD';
    }
  }

  return bestScore >= 720 ? { available: true, bestQuality: bestLabel || 'HD' } : { available: false };
}

/** Probes a single wishlisted item to verify whether it is now available in clean HD quality. */
export async function checkWishlistItemAvailability(
  item: WishlistItem,
  api: {
    getDetails: (urlOrId: string, meta?: any) => Promise<MediaDetails>;
    getStream: (params: {
      mediaId: string;
      translatorId: number;
      season?: number;
      episode?: number;
      title?: string;
      origTitle?: string;
      year?: number;
      translatorName?: string;
    }) => Promise<StreamData>;
  }
): Promise<{ available: boolean; bestQuality?: string; releaseDate?: string }> {
  try {
    const details = await api.getDetails(item.url || item.mediaId, {
      id: item.mediaId,
      title: item.title,
      origTitle: item.origTitle,
      poster: item.poster,
      year: item.year,
      type: item.type,
      url: item.url,
    });
    const cleanDate = sanitizeReleaseDate(details?.releaseDate) || sanitizeReleaseDate(item.releaseDate) || undefined;
    if (!details || details.antiBot || details.isUnreleased) {
      return { available: false, releaseDate: cleanDate };
    }

    const allTranslators = Array.isArray(details.translators) ? details.translators : [];
    const cleanTranslators = allTranslators.filter(
      (tr) => tr && !tr.camrip && !isCamRipText(tr.name)
    );
    // If every listed voiceover is CamRip/TS, do not probe or notify as HD.
    if (allTranslators.length > 0 && cleanTranslators.length === 0) {
      return { available: false, releaseDate: cleanDate };
    }

    const chosenTr =
      cleanTranslators.find((tr) => tr.id === details.currentTranslatorId) ||
      cleanTranslators[0];

    const firstSeason = Array.isArray(details.seasons) && details.seasons.length > 0 ? details.seasons[0] : undefined;
    const firstEpisode = firstSeason?.episodes?.[0];

    const stream = await api.getStream({
      mediaId: details.id || item.mediaId,
      translatorId: chosenTr?.id ?? details.currentTranslatorId ?? 0,
      ...(firstSeason && firstEpisode ? { season: firstSeason.id, episode: firstEpisode.episodeId } : {}),
      title: details.title || item.title,
      origTitle: details.origTitle || item.origTitle,
      year: details.year || item.year,
      translatorName: chosenTr?.name,
    });

    const check = hasGoodQualityStream(stream);
    return {
      available: check.available,
      bestQuality: check.bestQuality,
      releaseDate: cleanDate,
    };
  } catch {
    return { available: false, releaseDate: sanitizeReleaseDate(item.releaseDate) || undefined };
  }
}

export interface ApproximateReleaseDate {
  estimatedDate: Date | null;
  year: number;
  monthIndex?: number;
  kind: 'month' | 'season' | 'quarter' | 'part' | 'year';
}

const SEASON_MID_MONTH: Record<string, number> = {
  зима: 0, зимой: 0, winter: 0,
  весна: 3, весной: 3, навесні: 3, spring: 3,
  лето: 6, летом: 6, літо: 6, влітку: 6, summer: 6,
  осень: 9, осенью: 9, осінь: 9, восени: 9, autumn: 9, fall: 9,
};

const QUARTER_MID_MONTH: Record<string, number> = {
  '1': 1, i: 1,
  '2': 4, ii: 4,
  '3': 7, iii: 7,
  '4': 10, iv: 10,
};

const PART_OF_YEAR_MID: Record<string, [number, number]> = {
  начало: [1, 15], начале: [1, 15], початок: [1, 15], початку: [1, 15], early: [1, 15],
  середина: [6, 1], середине: [6, 1], середині: [6, 1], mid: [6, 1],
  конец: [10, 15], конце: [10, 15], кінець: [10, 15], кінці: [10, 15], late: [10, 15],
};

/** Parses approximate release strings (YYYY-MM, "май 2027", "весна 2027", "Q2 2027", "начало 2027") or a fallback future year. */
export function parseApproximateReleaseDate(
  raw?: string,
  fallbackYear?: number,
  now: Date = new Date()
): ApproximateReleaseDate | null {
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const text = (raw || '').replace(/\s+/g, ' ').trim();

  if (text && !parseReleaseDate(text)) {
    // ISO YYYY-MM
    const ym = text.match(/\b(19\d{2}|20\d{2})-(\d{1,2})\b/);
    if (ym) {
      const y = parseInt(ym[1], 10);
      const m = parseInt(ym[2], 10) - 1;
      let est = buildValidatedDate(y, m, 15);
      if (est && Date.UTC(y, m, 15) < todayUtc && y === now.getFullYear() && m === now.getMonth()) {
        est = new Date(y, m + 1, 0, 12, 0, 0, 0);
      }
      if (m >= 0 && m <= 11) return { estimatedDate: est, year: y, monthIndex: m, kind: 'month' };
    }

    // Season + year: "весна 2027", "Summer 2027", "осінь 2026"
    const seasonMatch = text.match(
      /(?<![a-zа-яёіїєґ])(зима|зимой|winter|весна|весной|навесні|spring|лето|летом|літо|влітку|summer|осень|осенью|осінь|восени|autumn|fall)\s+(19\d{2}|20\d{2})\b/i
    );
    if (seasonMatch) {
      const mIdx = SEASON_MID_MONTH[seasonMatch[1].toLowerCase()];
      const y = parseInt(seasonMatch[2], 10);
      if (mIdx !== undefined) {
        return { estimatedDate: buildValidatedDate(y, mIdx, 15), year: y, monthIndex: mIdx, kind: 'season' };
      }
    }

    // Quarter + year: "Q2 2027", "2 квартал 2027", "III квартал 2027"
    const qMatch =
      text.match(/\bQ([1-4])\s*(19\d{2}|20\d{2})\b/i) ||
      text.match(/\b([1-4]|I{1,3}|IV)\s*(?:-?[йя]?\s*)?квартал\p{L}*\s+(19\d{2}|20\d{2})\b/iu);
    if (qMatch) {
      const mIdx = QUARTER_MID_MONTH[qMatch[1].toLowerCase()];
      const y = parseInt(qMatch[2], 10);
      if (mIdx !== undefined) {
        return { estimatedDate: buildValidatedDate(y, mIdx, 15), year: y, monthIndex: mIdx, kind: 'quarter' };
      }
    }

    // Part of year + year: "начало 2027", "early 2027", "конец 2026"
    const partMatch = text.match(
      /(?<![a-zа-яёіїєґ])(начало|начале|початок|початку|early|середина|середине|середині|mid|конец|конце|кінець|кінці|late)[\s-]+(19\d{2}|20\d{2})\b/i
    );
    if (partMatch) {
      const pair = PART_OF_YEAR_MID[partMatch[1].toLowerCase()];
      const y = parseInt(partMatch[2], 10);
      if (pair) {
        return { estimatedDate: buildValidatedDate(y, pair[0], pair[1]), year: y, monthIndex: pair[0], kind: 'part' };
      }
    }

    // Month + year: "май 2027", "May 2027", "травень 2027"
    const monthYear = text.match(/(?<![a-zа-яёіїєґ])([a-zа-яёіїєґ]+)\.?\s*,?\s*(19\d{2}|20\d{2})\b/i);
    if (monthYear) {
      const mIdx = MONTH_NAME_TO_INDEX[monthYear[1].toLowerCase()];
      const y = parseInt(monthYear[2], 10);
      if (mIdx !== undefined) {
        let est = buildValidatedDate(y, mIdx, 15);
        if (est && Date.UTC(y, mIdx, 15) < todayUtc && y === now.getFullYear() && mIdx === now.getMonth()) {
          est = new Date(y, mIdx + 1, 0, 12, 0, 0, 0);
        }
        return { estimatedDate: est, year: y, monthIndex: mIdx, kind: 'month' };
      }
    }
  }

  if (typeof fallbackYear === 'number' && Number.isFinite(fallbackYear) && fallbackYear >= 1900 && fallbackYear <= 2100) {
    const estimatedDate = fallbackYear > now.getFullYear() ? buildValidatedDate(fallbackYear, 6, 1) : null;
    return { estimatedDate, year: fallbackYear, kind: 'year' };
  }

  return null;
}

const RELEASE_LOCALE_MAP: Record<'ru' | 'uk' | 'en', string> = {
  ru: 'ru-RU',
  uk: 'uk-UA',
  en: 'en-US',
};

const SEASON_LABELS: Record<'ru' | 'uk' | 'en', Record<number, string>> = {
  ru: { 0: 'зима', 3: 'весна', 6: 'лето', 9: 'осень' },
  uk: { 0: 'зима', 3: 'весна', 6: 'літо', 9: 'осінь' },
  en: { 0: 'Winter', 3: 'Spring', 6: 'Summer', 9: 'Autumn' },
};

const QUARTER_LABELS: Record<'ru' | 'uk' | 'en', Record<number, string>> = {
  ru: { 1: 'I квартал', 4: 'II квартал', 7: 'III квартал', 10: 'IV квартал' },
  uk: { 1: 'I квартал', 4: 'II квартал', 7: 'III квартал', 10: 'IV квартал' },
  en: { 1: 'Q1', 4: 'Q2', 7: 'Q3', 10: 'Q4' },
};

const PART_LABELS: Record<'ru' | 'uk' | 'en', Record<number, string>> = {
  ru: { 1: 'начало', 6: 'середина', 10: 'конец' },
  uk: { 1: 'початок', 6: 'середина', 10: 'кінець' },
  en: { 1: 'Early', 6: 'Mid', 10: 'Late' },
};

/** Formats exact (YYYY-MM-DD / parsed) or approximate (YYYY-MM, season, quarter, part) release dates cleanly in the UI locale. */
export function formatReleaseDateDisplay(raw?: string, language: 'ru' | 'uk' | 'en' = 'ru'): string {
  const clean = sanitizeReleaseDate(raw);
  if (!clean) return '';
  const lang: 'ru' | 'uk' | 'en' = RELEASE_LOCALE_MAP[language] ? language : 'ru';
  const locale = RELEASE_LOCALE_MAP[lang];

  const exact = parseReleaseDate(clean);
  if (exact) {
    try {
      const formatted = new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(exact);
      return formatted.replace(/\s*(?:г\.|р\.)$/i, '').trim();
    } catch {
      return clean;
    }
  }

  const approx = parseApproximateReleaseDate(clean);
  if (approx && approx.monthIndex !== undefined) {
    if (approx.kind === 'month') {
      const d = buildValidatedDate(approx.year, approx.monthIndex, 15);
      if (d) {
        try {
          const formatted = new Intl.DateTimeFormat(locale, {
            month: 'long',
            year: 'numeric',
          }).format(d);
          return formatted.replace(/\s*(?:г\.|р\.)$/i, '').trim();
        } catch {
          return clean;
        }
      }
    } else if (approx.kind === 'season') {
      const label = SEASON_LABELS[lang][approx.monthIndex];
      if (label) return `${label} ${approx.year}`;
    } else if (approx.kind === 'quarter') {
      const label = QUARTER_LABELS[lang][approx.monthIndex];
      if (label) return `${label} ${approx.year}`;
    } else if (approx.kind === 'part') {
      const label = PART_LABELS[lang][approx.monthIndex];
      if (label) return `${label} ${approx.year}`;
    }
  }

  return clean;
}

/** Returns true when candidate release date is strictly more informative than current (never downgrades exact -> approximate). */
export function isBetterReleaseDate(candidate?: string, current?: string): boolean {
  const cleanCand = sanitizeReleaseDate(candidate);
  if (!cleanCand) return false;
  const cleanCurr = sanitizeReleaseDate(current);
  const candExact = Boolean(parseReleaseDate(cleanCand));
  const currExact = Boolean(cleanCurr && parseReleaseDate(cleanCurr));
  if (candExact && !currExact) return true;
  if (!candExact && currExact) return false;
  if (!cleanCurr) return true;
  // Upgrade month/season over less specific text only if current wasn't already parsed as month/season
  if (!candExact && !currExact) {
    const candApprox = parseApproximateReleaseDate(cleanCand);
    const currApprox = parseApproximateReleaseDate(cleanCurr);
    if (candApprox?.kind === 'month' && currApprox?.kind !== 'month') return true;
  }
  return false;
}

/** Extracts the best publication/release date from Wikidata claims (P577). */
export function extractWikidataReleaseDate(
  claims: any,
  preferredYear?: number,
  now: Date = new Date()
): { releaseDate: string; precision: 'exact' | 'approximate'; year?: number } | null {
  const statements = Array.isArray(claims?.P577) ? claims.P577 : [];
  if (statements.length === 0) return null;

  const exactCandidates: Array<{ iso: string; year: number; ts: number; preferred: boolean }> = [];
  const monthCandidates: Array<{ ym: string; year: number; month: number; preferred: boolean }> = [];
  const yearCandidates: number[] = [];

  for (const st of statements) {
    if (!st || st.rank === 'deprecated') continue;
    const preferred = st.rank === 'preferred';
    const val = st?.mainsnak?.datavalue?.value;
    const timeStr = typeof val?.time === 'string' ? val.time : '';
    const prec = Number(val?.precision || 0);
    const m = timeStr.match(/^\+?(\d{4})-(\d{2})-(\d{2})T/);
    if (!m) continue;
    const y = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const da = parseInt(m[3], 10);
    if (y < 1900 || y > 2100) continue;

    if (prec >= 11 && mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
      const d = buildValidatedDate(y, mo - 1, da);
      if (d) {
        exactCandidates.push({
          iso: `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`,
          year: y,
          ts: d.getTime(),
          preferred,
        });
      }
    } else if (prec === 10 && mo >= 1 && mo <= 12) {
      monthCandidates.push({ ym: `${y}-${String(mo).padStart(2, '0')}`, year: y, month: mo, preferred });
    } else if (prec === 9) {
      yearCandidates.push(y);
    }
  }

  const todayTs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const scoreYear = (y: number): number => {
    if (preferredYear && preferredYear >= 1900) {
      const diff = Math.abs(y - preferredYear);
      if (diff === 0) return 0;
      if (diff === 1) return 1;
      if (diff === 2) return 2;
      return 10 + diff;
    }
    return y >= now.getFullYear() ? 0 : 5;
  };

  if (exactCandidates.length > 0) {
    exactCandidates.sort((a, b) => {
      const sy = scoreYear(a.year) - scoreYear(b.year);
      if (sy !== 0) return sy;
      if (a.preferred !== b.preferred) return a.preferred ? -1 : 1;
      // Prefer future dates if no preferredYear was supplied
      if (!preferredYear) {
        const aFut = a.ts >= todayTs ? 0 : 1;
        const bFut = b.ts >= todayTs ? 0 : 1;
        if (aFut !== bFut) return aFut - bFut;
      }
      return a.ts - b.ts;
    });
    const best = exactCandidates[0];
    if (!preferredYear || Math.abs(best.year - preferredYear) <= 2) {
      return { releaseDate: best.iso, precision: 'exact', year: best.year };
    }
  }

  if (monthCandidates.length > 0) {
    monthCandidates.sort((a, b) => {
      const sy = scoreYear(a.year) - scoreYear(b.year);
      if (sy !== 0) return sy;
      if (a.preferred !== b.preferred) return a.preferred ? -1 : 1;
      return a.year !== b.year ? a.year - b.year : a.month - b.month;
    });
    const best = monthCandidates[0];
    if (!preferredYear || Math.abs(best.year - preferredYear) <= 2) {
      return { releaseDate: best.ym, precision: 'approximate', year: best.year };
    }
  }

  if (yearCandidates.length > 0) {
    yearCandidates.sort((a, b) => scoreYear(a) - scoreYear(b) || a - b);
    const bestYear = yearCandidates[0];
    if (!preferredYear || Math.abs(bestYear - preferredYear) <= 2) {
      return { releaseDate: '', precision: 'approximate', year: bestYear };
    }
  }

  return null;
}

const RELEASE_CONTEXT_RE =
  /(?:премьер|выйдет|выход|запланирован|намечен|релиз|прокат|выпуск|release|premiere|scheduled|set\s+to|debut|air|coming|expected)/i;
const NON_RELEASE_CONTEXT_RE =
  /(?:съ[её]мк|filming|principal\s+photography|родился|born|умер|died|основан|founded)/i;

/** Extracts an exact or approximate release date from a Russian or English Wikipedia intro extract. */
export function extractWikipediaReleaseDate(
  extract: string,
  preferredYear?: number,
  now: Date = new Date()
): { releaseDate: string; precision: 'exact' | 'approximate'; year?: number } | null {
  if (!extract || typeof extract !== 'string') return null;
  const sentences = extract
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean);

  const exactPatterns = [
    /\b(\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря|січня|лютого|березня|квітня|травня|червня|липня|серпня|вересня|жовтня|листопада|грудня|january|february|march|april|may|june|july|august|september|october|november|december)\s+(?:19|20)\d{2})\b/gi,
    /\b((?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}\s*,\s*(?:19|20)\d{2})\b/gi,
    /\b((?:19|20)\d{2}-\d{2}-\d{2})\b/g,
  ];

  const todayTs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const fitsYear = (y: number): boolean =>
    preferredYear && preferredYear >= 1900 ? Math.abs(y - preferredYear) <= 2 : y >= now.getFullYear();

  // Pass 1: exact date inside a sentence mentioning release/premiere
  for (const s of sentences) {
    if (!RELEASE_CONTEXT_RE.test(s)) continue;
    for (const re of exactPatterns) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(s)) !== null) {
        const parsed = parseReleaseDate(m[1]);
        if (!parsed) continue;
        if (fitsYear(parsed.getFullYear())) {
          const iso = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
          return { releaseDate: iso, precision: 'exact', year: parsed.getFullYear() };
        }
      }
    }
  }

  // Pass 2: any future exact date not in a filming/birth sentence
  for (const s of sentences) {
    if (NON_RELEASE_CONTEXT_RE.test(s) && !RELEASE_CONTEXT_RE.test(s)) continue;
    for (const re of exactPatterns) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(s)) !== null) {
        const parsed = parseReleaseDate(m[1]);
        if (!parsed) continue;
        if (parsed.getTime() >= todayTs && fitsYear(parsed.getFullYear())) {
          const iso = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
          return { releaseDate: iso, precision: 'exact', year: parsed.getFullYear() };
        }
      }
    }
  }

  // Pass 3: approximate date (season / quarter / part of year / month + year)
  const approxPatterns = [
    /(?<![a-zа-яёіїєґ])((?:зима|зимой|весна|весной|лето|летом|осень|осенью|навесні|влітку|восени|winter|spring|summer|autumn|fall)\s+(?:20)\d{2})\b/i,
    /(?<![a-zа-яёіїєґ])((?:начало|начале|середина|середине|конец|конце|початок|початку|кінець|кінці|early|mid|late)[\s-]+(?:20)\d{2})\b/i,
    /\b(Q[1-4]\s*(?:20)\d{2}|(?:[1-4]|I{1,3}|IV)\s*(?:-?[йя]?\s*)?квартал\p{L}*\s+(?:20)\d{2})\b/iu,
    /(?<![a-zа-яёіїєґ])((?:январ[ьяе]|феврал[ьяе]|март[ае]?|апрел[ьяе]|ма[йяе]|июн[ьяе]|июл[ьяе]|август[ае]?|сентябр[ьяе]|октябр[ьяе]|ноябр[ьяе]|декабр[ьяе]|січн[яі]|лют(?:ий|ого|ому)|березн[яі]|квітн[яі]|травн[яі]|червн[яі]|липн[яі]|серпн[яі]|вересн[яі]|жовтн[яі]|листопад[аі]?|грудн[яі]|january|february|march|april|may|june|july|august|september|october|november|december)\s+(?:20)\d{2})\b/i,
  ];

  const orderedSentences = [
    ...sentences.filter((s) => RELEASE_CONTEXT_RE.test(s)),
    ...sentences.filter((s) => !RELEASE_CONTEXT_RE.test(s) && !NON_RELEASE_CONTEXT_RE.test(s)),
  ];

  for (const s of orderedSentences) {
    for (const re of approxPatterns) {
      const m = s.match(re);
      if (!m) continue;
      const approx = parseApproximateReleaseDate(m[1], undefined, now);
      if (approx && fitsYear(approx.year)) {
        if (approx.kind === 'month' && approx.monthIndex !== undefined) {
          return {
            releaseDate: `${approx.year}-${String(approx.monthIndex + 1).padStart(2, '0')}`,
            precision: 'approximate',
            year: approx.year,
          };
        }
        return { releaseDate: m[1].trim(), precision: 'approximate', year: approx.year };
      }
    }
  }

  return null;
}

export type WishlistReleaseStatus =
  | 'ready'
  | 'today'
  | 'upcoming'
  | 'released_waiting_hd'
  | 'year_only'
  | 'tba';

export interface WishlistReleaseInfo {
  status: WishlistReleaseStatus;
  precision: ReleaseDatePrecision;
  cleanReleaseDate: string;
  parsedDate: Date | null;
  daysUntil: number | null;
  approxDaysUntil: number | null;
  year?: number;
}

/** Classifies a wishlist entry's release status, precision, and calendar days remaining until premiere. */
export function getWishlistReleaseInfo(
  item: Pick<WishlistItem, 'releaseDate' | 'year' | 'notifiedAt' | 'notifiedQuality'>,
  now: Date = new Date()
): WishlistReleaseInfo {
  const cleanReleaseDate = sanitizeReleaseDate(item.releaseDate);
  const parsedDate = cleanReleaseDate ? parseReleaseDate(cleanReleaseDate) : null;
  const year = typeof item.year === 'number' && Number.isFinite(item.year) && item.year >= 1900 ? item.year : undefined;
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());

  if (item.notifiedAt) {
    const precision: ReleaseDatePrecision = parsedDate ? 'exact' : cleanReleaseDate || year ? 'approximate' : 'unknown';
    return { status: 'ready', precision, cleanReleaseDate, parsedDate, daysUntil: 0, approxDaysUntil: null, year };
  }

  if (parsedDate) {
    const targetUtc = Date.UTC(parsedDate.getFullYear(), parsedDate.getMonth(), parsedDate.getDate());
    const daysUntil = Math.round((targetUtc - todayUtc) / 86_400_000);
    if (daysUntil > 0) {
      return { status: 'upcoming', precision: 'exact', cleanReleaseDate, parsedDate, daysUntil, approxDaysUntil: null, year };
    }
    if (daysUntil === 0) {
      return { status: 'today', precision: 'exact', cleanReleaseDate, parsedDate, daysUntil: 0, approxDaysUntil: null, year };
    }
    return { status: 'released_waiting_hd', precision: 'exact', cleanReleaseDate, parsedDate, daysUntil, approxDaysUntil: null, year };
  }

  if (cleanReleaseDate) {
    const approx = parseApproximateReleaseDate(cleanReleaseDate, year, now);
    let approxDaysUntil: number | null = null;
    if (approx?.estimatedDate) {
      const targetUtc = Date.UTC(
        approx.estimatedDate.getFullYear(),
        approx.estimatedDate.getMonth(),
        approx.estimatedDate.getDate()
      );
      const diff = Math.round((targetUtc - todayUtc) / 86_400_000);
      if (diff > 0) approxDaysUntil = diff;
    }
    return {
      status: 'upcoming',
      precision: 'approximate',
      cleanReleaseDate,
      parsedDate: null,
      daysUntil: null,
      approxDaysUntil,
      year: year || approx?.year,
    };
  }

  if (year) {
    const approx = parseApproximateReleaseDate(undefined, year, now);
    let approxDaysUntil: number | null = null;
    if (approx?.estimatedDate) {
      const targetUtc = Date.UTC(
        approx.estimatedDate.getFullYear(),
        approx.estimatedDate.getMonth(),
        approx.estimatedDate.getDate()
      );
      const diff = Math.round((targetUtc - todayUtc) / 86_400_000);
      if (diff > 0) approxDaysUntil = diff;
    }
    return {
      status: 'year_only',
      precision: 'approximate',
      cleanReleaseDate: '',
      parsedDate: null,
      daysUntil: null,
      approxDaysUntil,
      year,
    };
  }

  return {
    status: 'tba',
    precision: 'unknown',
    cleanReleaseDate: '',
    parsedDate: null,
    daysUntil: null,
    approxDaysUntil: null,
    year: undefined,
  };
}

/** Sorts wishlist items: ready in HD first, then soonest known release date, then earliest year, then newest added. */
export function sortWishlistItems(items: WishlistItem[], now: Date = new Date()): WishlistItem[] {
  if (!Array.isArray(items) || items.length <= 1) return Array.isArray(items) ? [...items] : [];
  const meta = new Map<string, WishlistReleaseInfo>();
  for (const item of items) {
    meta.set(item.mediaId, getWishlistReleaseInfo(item, now));
  }
  const rank = (info: WishlistReleaseInfo): number => {
    if (info.status === 'ready') return 0;
    if (info.status === 'today') return 1;
    if (info.status === 'upcoming' && info.parsedDate) return 2;
    if (info.status === 'released_waiting_hd') return 3;
    if (info.cleanReleaseDate) return 4;
    if (info.year) return 5;
    return 6;
  };
  return [...items].sort((a, b) => {
    const ia = meta.get(a.mediaId)!;
    const ib = meta.get(b.mediaId)!;
    const ra = rank(ia);
    const rb = rank(ib);
    if (ra !== rb) return ra - rb;
    if (ra === 0) return (b.notifiedAt || 0) - (a.notifiedAt || 0);
    if (ra === 2 && ia.parsedDate && ib.parsedDate) {
      const diff = ia.parsedDate.getTime() - ib.parsedDate.getTime();
      if (diff !== 0) return diff;
    }
    if (ra === 3 && ia.parsedDate && ib.parsedDate) {
      // Most recently premiered titles first while waiting for clean HD
      const diff = ib.parsedDate.getTime() - ia.parsedDate.getTime();
      if (diff !== 0) return diff;
    }
    if (ra === 4 && ia.approxDaysUntil !== null && ib.approxDaysUntil !== null && ia.approxDaysUntil !== ib.approxDaysUntil) {
      return ia.approxDaysUntil - ib.approxDaysUntil;
    }
    if (ra === 5 && ia.year && ib.year && ia.year !== ib.year) {
      return ia.year - ib.year;
    }
    return (b.addedAt || 0) - (a.addedAt || 0);
  });
}

const UPCOMING_URL_RE = /\/(?:announce|skoro|soon|anonsy)\//i;
const UPCOMING_INFO_RE = /(?:^|[\s•|,/(\[])(?:скоро|анонс|ожидается|трейлер|премьера|coming\s*soon|unreleased|trailer)(?=$|[\s•|,/)!\].])/i;

/** Builds a normalized title+year key for cross-mirror matching of known upcoming items. */
export function normalizeUpcomingMatchKey(title?: string, year?: number): string {
  const cleanTitle = (title || '')
    .toLowerCase()
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .trim();
  if (!cleanTitle) return '';
  return typeof year === 'number' && Number.isFinite(year) ? `${cleanTitle}:${year}` : cleanTitle;
}

/** Returns true if a catalog/home card represents an unreleased / coming-soon title. */
export function isUpcomingMediaItem(
  item: Pick<MediaItem, 'url' | 'year' | 'info' | 'title' | 'isUnreleased' | 'type'>,
  now: Date = new Date()
): boolean {
  if (!item) return false;
  if (item.isUnreleased === true || item.type === 'upcoming') return true;
  if (item.url && UPCOMING_URL_RE.test(item.url)) return true;
  if (typeof item.year === 'number' && item.year > now.getFullYear()) return true;
  if (item.info && (UPCOMING_INFO_RE.test(item.info) || isCamRipText(item.info))) return true;
  return false;
}

/** Strictly excludes upcoming / unreleased items so they never overlap with released categories. */
export function filterOutUpcomingItems(
  items: MediaItem[],
  knownUpcomingIds?: ReadonlySet<string>,
  knownUpcomingKeys?: ReadonlySet<string>,
  now: Date = new Date()
): MediaItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  return items.filter((item) => {
    if (!item) return false;
    if (isUpcomingMediaItem(item, now)) return false;
    if (knownUpcomingIds && ((item.id && knownUpcomingIds.has(item.id)) || (item.url && knownUpcomingIds.has(item.url)))) {
      return false;
    }
    if (knownUpcomingKeys && knownUpcomingKeys.size > 0) {
      const key = normalizeUpcomingMatchKey(item.title, item.year);
      if (key && knownUpcomingKeys.has(key)) return false;
    }
    return true;
  });
}

const CARTOON_GENRE_RE = /(?:мультфильм|мультсериал|анимац|аниме|cartoon|animation|anime)/i;
const SERIES_INFO_RE = /(?:сериал|сезон|серия|эпизод|series|season)/i;

/** Returns true when a MediaItem matches the selected search filter ('all' | 'films' | 'series' | 'cartoons'). */
export function matchesSearchFilterType(
  item: Pick<MediaItem, 'type'> & Partial<Pick<MediaItem, 'genres' | 'info' | 'url'>>,
  filterType: SearchFilterType
): boolean {
  if (!item) return false;
  if (filterType === 'all') return true;
  if (filterType === 'trailers') return false;

  const genresText = Array.isArray(item.genres) ? item.genres.join(' ') : '';
  const infoText = item.info || '';
  const url = item.url || '';
  const isCartoon =
    item.type === 'cartoons' ||
    item.type === 'animation' ||
    /\/(?:cartoons|animation|multfilmy|anime)\//i.test(url) ||
    CARTOON_GENRE_RE.test(genresText) ||
    CARTOON_GENRE_RE.test(infoText);

  if (filterType === 'cartoons') return isCartoon;

  const isSeries =
    item.type === 'series' ||
    item.type === 'shows' ||
    /\/(?:series|serial|serialy|show)\//i.test(url) ||
    Boolean(infoText && SERIES_INFO_RE.test(infoText));

  if (filterType === 'series') return isSeries && !isCartoon;
  if (filterType === 'films') return (item.type === 'films' || item.type === 'upcoming') && !isCartoon && !isSeries;
  return true;
}

/** Checks whether a list of search results already has a strong title match for the user's query. */
export function hasStrongSearchMatch(
  items: Array<Pick<MediaItem, 'title' | 'origTitle'>>,
  query: string
): boolean {
  const tokens = query
    .toLowerCase()
    .replace(/[^a-zа-яёіїєґ0-9\s]+/gi, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
  if (tokens.length === 0) return items.length > 0;

  return items.some((item) => {
    const haystack = `${item.title || ''} ${item.origTitle || ''}`.toLowerCase();
    if (!haystack.trim()) return false;
    const matched = tokens.filter((tok) => haystack.includes(tok)).length;
    return matched >= Math.ceil(tokens.length * 0.75);
  });
}

/** Scores a Rutube video candidate for trailer relevance (shared by getTrailer and searchTrailers). */
export function scoreTrailerCandidate(
  item: { id?: string; title?: string; duration?: number },
  titleTokens: string[],
  year?: number
): number {
  const t = String(item?.title || '').toLowerCase();
  const dur = Number(item?.duration || 0);
  if (!item?.id || !t) return -1000;
  let score = 0;
  if (dur >= 30 && dur <= 360) score += 60;
  else if (dur >= 15 && dur <= 540) score += 20;
  else score -= 80;

  if (/официальн\w*\s+трейлер|official\s+trailer|русск\w*\s+трейлер|дублирован\w*\s+трейлер/i.test(t)) score += 70;
  else if (/трейлер|тизер|trailer|teaser/i.test(t)) score += 45;
  else score -= 60;

  if (/обзор|разбор|реакция|мнение|серия\s*\d|смотреть\s+онлайн|полностью|саундтрек|ost\b/i.test(t)) score -= 90;

  let matchedTokens = 0;
  for (const tok of titleTokens) {
    if (t.includes(tok)) {
      matchedTokens += 1;
      score += 25;
    }
  }
  if (titleTokens.length > 0 && matchedTokens === 0) {
    score -= 160;
  }
  if (year && year > 1900 && t.includes(String(year))) score += 20;
  return score;
}

export interface ScreenResolutionInfo {
  width?: number;
  height?: number;
  devicePixelRatio?: number;
}

/** Parses a quality label (e.g. "2160p", "1440p", "1080p Ultra", "1080p", "720p") into a numeric rank. */
export function getQualityRank(quality?: string): number {
  const q = String(quality || '').toLowerCase().trim();
  if (!q) return 0;
  if (q.includes('2160') || q.includes('4k') || q.includes('uhd')) return 2160;
  if (q.includes('1440') || q.includes('2k') || q.includes('qhd')) return 1440;
  if (q.includes('1080') && q.includes('ultra')) return 1081;
  if (q.includes('1080') || q === 'fhd' || q === 'fullhd') return 1080;
  if (q.includes('720')) return 720;
  if (q.includes('480')) return 480;
  if (q.includes('360')) return 360;
  return parseInt(q.replace(/[^\d]/g, ''), 10) || 0;
}

/**
 * Returns the maximum video quality rank supported by the user's physical display.
 * Uses the physical short side so 20:9 phones and 21:9 ultrawides map to their real vertical tier.
 */
export function getMaxScreenSupportedQualityRank(screenInfo?: ScreenResolutionInfo): number {
  let rawW = screenInfo?.width;
  let rawH = screenInfo?.height;
  let rawDpr = screenInfo?.devicePixelRatio;

  if ((rawW === undefined || rawH === undefined) && typeof window !== 'undefined' && window.screen) {
    rawW = rawW ?? window.screen.width;
    rawH = rawH ?? window.screen.height;
    rawDpr = rawDpr ?? window.devicePixelRatio;
  }

  const w = Number(rawW || 0);
  const h = Number(rawH || 0);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return 2160;
  }

  const dpr = Number.isFinite(Number(rawDpr)) && Number(rawDpr) > 0 ? Math.max(1, Number(rawDpr)) : 1;
  const physW = Math.round(w * dpr);
  const physH = Math.round(h * dpr);
  const minDim = Math.min(physW, physH);

  if (minDim >= 2000) return 2160;
  if (minDim >= 1350) return 1440;
  if (minDim >= 1000) return 1081;
  if (minDim >= 680) return 720;
  return 480;
}

/**
 * Selects the best available video stream for the user's screen and defaultQuality preference.
 * - 'auto' (or empty): picks the highest available resolution supported by the user's display (never caps to 720p on 1080p/2K/4K screens).
 * - Explicit quality ('2160p', '1440p', '1080p', '720p', ...): prefers that tier with crisp fallback.
 */
export function selectBestQualityStream(
  streams: VideoQualityStream[],
  defaultQuality?: string,
  screenInfo?: ScreenResolutionInfo
): VideoQualityStream | undefined {
  if (!streams || streams.length === 0) return undefined;
  if (streams.length === 1) return streams[0];

  const sortedDesc = [...streams].sort((a, b) => getQualityRank(b.quality) - getQualityRank(a.quality));
  const normPref = String(defaultQuality || 'auto').trim().toLowerCase();

  if (!normPref || normPref === 'auto' || normPref === 'max') {
    const screenMaxRank = getMaxScreenSupportedQualityRank(screenInfo);
    const bestWithinScreen = sortedDesc.find((s) => {
      const r = getQualityRank(s.quality);
      return r > 0 && r <= screenMaxRank;
    });
    if (bestWithinScreen) return bestWithinScreen;
    // If every available stream exceeds screenMaxRank, pick the closest one above it rather than failing
    const lowestAbove = [...sortedDesc].reverse().find((s) => getQualityRank(s.quality) > screenMaxRank);
    return lowestAbove || sortedDesc[0];
  }

  const preferredOrder =
    normPref === '2160p'
      ? ['2160p', '1440p', '1080p Ultra', '1080p', '720p']
      : normPref === '1440p'
        ? ['1440p', '1080p Ultra', '1080p', '2160p', '720p']
        : normPref === '1080p'
          ? ['1080p Ultra', '1080p', '2160p', '1440p', '720p']
          : [defaultQuality!, '1080p Ultra', '1080p', '2160p', '1440p', '720p'];

  for (const q of preferredOrder) {
    const match = streams.find((s) => s.quality === q);
    if (match) return match;
  }
  return sortedDesc[0];
}

/**
 * Resolves the target hls.js audioTrack index for a multi-audio HLS manifest.
 * Prefers matching by translatorName when the manifest exposes named dubbing tracks
 * (surviving shifted/omitted "delete" slots across episodes), and falls back to numeric targetIdx.
 */
export function resolveTargetHlsAudioTrackIndex(
  audioTracks: Array<{ name?: string; lang?: string }> | undefined,
  targetIdx?: number,
  translatorName?: string
): number {
  if (!Array.isArray(audioTracks) || audioTracks.length === 0) return -1;

  const normalizeHlsLang = (raw?: string): VoiceoverLanguage | undefined => {
    const code = String(raw || '').trim().toLowerCase().split(/[-_]/)[0];
    if (!code || code === 'und' || code === 'unk' || code === 'unknown') return undefined;
    if (code === 'ru' || code === 'rus') return 'ru';
    if (code === 'uk' || code === 'ukr' || code === 'ua') return 'uk';
    if (code === 'en' || code === 'eng') return 'en';
    return 'other';
  };

  const normalizeDub = (s: string) =>
    s
      .toLowerCase()
      .replace(/^\d{1,2}\.\s*/, '')
      .replace(
        /\s*\((?:kinogo|kinobase|hdrezka|collaps|lordfilm|hdstudio|yummyanime|anilibria|animevost|anime365|kodik|shiza|озвучка|rus|ru|ukr|uk|ua|eng|en|jpn|ja|ориг)[^)]*\)/gi,
        ''
      )
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();

  const genericTrackRe = /^(?:audio|track|default|main|stereo|aac|rus|ru|eng|en|und|unknown|delete)(?:\s*\d+)?$/i;
  const want = translatorName ? normalizeDub(translatorName) : '';
  const isBareOriginalWant = Boolean(
    translatorName &&
    /^(?:оригинал|original)$/i.test(translatorName.trim())
  );
  const wantLang =
    translatorName && !isBareOriginalWant
      ? detectTranslatorLanguage({ id: 0, name: translatorName })
      : undefined;
  if (want && !genericTrackRe.test(want)) {
    let partialIdx = -1;
    for (let i = 0; i < audioTracks.length; i++) {
      const rawName = String(audioTracks[i]?.name || '').trim();
      const norm = normalizeDub(rawName);
      if (!norm || genericTrackRe.test(norm)) continue;
      if (wantLang) {
        const trackLang = detectTranslatorLanguage({
          id: 0,
          name: rawName,
          lang: normalizeHlsLang(audioTracks[i]?.lang),
        });
        if (trackLang !== wantLang) continue;
      }
      if (norm === want) return i;
      if (partialIdx === -1 && (norm.includes(want) || want.includes(norm))) {
        partialIdx = i;
      }
    }
    if (partialIdx >= 0) return partialIdx;
  }

  if (typeof targetIdx === 'number' && targetIdx >= 0 && targetIdx < audioTracks.length) {
    return targetIdx;
  }
  return -1;
}

export function getEpisodeKey(season: number, episode: number): string {
  return `S${season}E${episode}`;
}

export function getEpisodeAirStatus(
  airDate?: string,
  now: Date = new Date()
): { status: 'aired' | 'today' | 'upcoming' | 'unknown'; daysUntil: number | null; parsedDate: Date | null } {
  const clean = sanitizeReleaseDate(airDate);
  const parsed = clean ? parseReleaseDate(clean) : null;
  if (!parsed) {
    return { status: 'unknown', daysUntil: null, parsedDate: null };
  }
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const targetUtc = Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  const daysUntil = Math.round((targetUtc - todayUtc) / 86_400_000);
  if (daysUntil > 0) return { status: 'upcoming', daysUntil, parsedDate: parsed };
  if (daysUntil === 0) return { status: 'today', daysUntil: 0, parsedDate: parsed };
  return { status: 'aired', daysUntil, parsedDate: parsed };
}

export function getNextUpcomingEpisode(
  episodes: SeriesEpisodeScheduleItem[],
  now: Date = new Date()
): SeriesEpisodeScheduleItem | null {
  if (!Array.isArray(episodes) || episodes.length === 0) return null;
  let best: SeriesEpisodeScheduleItem | null = null;
  let bestDays = Number.POSITIVE_INFINITY;
  for (const ep of episodes) {
    const info = getEpisodeAirStatus(ep.airDate, now);
    if ((info.status === 'today' || info.status === 'upcoming') && info.daysUntil !== null) {
      if (
        info.daysUntil < bestDays ||
        (info.daysUntil === bestDays &&
          best &&
          (ep.season < best.season || (ep.season === best.season && ep.episode < best.episode)))
      ) {
        best = ep;
        bestDays = info.daysUntil;
      }
    }
  }
  return best;
}

/**
 * Detects whether a tracked series has a newly aired episode since the user set or last got notified by this reminder.
 */
export function findNewlyAiredEpisode(
  episodes: SeriesEpisodeScheduleItem[],
  reminder: EpisodeReminderItem,
  now: Date = new Date()
): SeriesEpisodeScheduleItem | null {
  if (!Array.isArray(episodes) || episodes.length === 0) return null;
  const addedDayUtc = reminder.addedAt
    ? (() => {
        const d = new Date(reminder.addedAt);
        return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
      })()
    : 0;
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());

  // Check episodes airing today or recently aired on/after reminder was added (or matching tracked nextEpisode)
  let latestNew: SeriesEpisodeScheduleItem | null = null;
  for (const ep of episodes) {
    const key = getEpisodeKey(ep.season, ep.episode);
    if (reminder.lastNotifiedKey === key) continue;
    const info = getEpisodeAirStatus(ep.airDate, now);
    if (!info.parsedDate) continue;
    if (info.status !== 'today' && info.status !== 'aired') continue;

    const epUtc = Date.UTC(info.parsedDate.getFullYear(), info.parsedDate.getMonth(), info.parsedDate.getDate());
    const daysSinceAir = Math.round((todayUtc - epUtc) / 86_400_000);
    if (daysSinceAir < 0 || daysSinceAir > 7) continue;

    const matchesTrackedTarget =
      reminder.nextEpisodeSeason === ep.season && reminder.nextEpisodeNumber === ep.episode;
    const airedOnOrAfterAdded = addedDayUtc > 0 && epUtc >= addedDayUtc;

    if (!matchesTrackedTarget && !airedOnOrAfterAdded && info.status !== 'today') continue;
    // Never notify about an episode strictly earlier than the already-notified one
    if (reminder.lastNotifiedKey) {
      const m = reminder.lastNotifiedKey.match(/^S(\d+)E(\d+)$/i);
      if (m) {
        const prevS = parseInt(m[1], 10);
        const prevE = parseInt(m[2], 10);
        if (ep.season < prevS || (ep.season === prevS && ep.episode <= prevE)) continue;
      }
    }

    if (
      !latestNew ||
      ep.season > latestNew.season ||
      (ep.season === latestNew.season && ep.episode > latestNew.episode)
    ) {
      latestNew = ep;
    }
  }
  return latestNew;
}

/**
 * Computes initial next-episode target and baseline `lastNotifiedKey` when the user
 * enables a reminder, skipping episodes already aired or already available to play today
 * so the background checker doesn't immediately re-notify about an episode already out.
 */
export function buildEpisodeReminderSnapshot(
  episodes: SeriesEpisodeScheduleItem[] | undefined | null,
  availableSeasons?: Array<{ id: number; episodes?: Array<{ episodeId: number }> }>,
  now: Date = new Date()
): {
  nextEpisode: SeriesEpisodeScheduleItem | null;
  lastNotifiedKey?: string;
} {
  if (!Array.isArray(episodes) || episodes.length === 0) {
    return { nextEpisode: null };
  }
  const availableKeys = new Set<string>();
  for (const s of availableSeasons || []) {
    for (const ep of s.episodes || []) {
      availableKeys.add(getEpisodeKey(s.id, ep.episodeId));
    }
  }

  let latestBaseline: SeriesEpisodeScheduleItem | null = null;
  const remaining: SeriesEpisodeScheduleItem[] = [];

  for (const ep of episodes) {
    const key = getEpisodeKey(ep.season, ep.episode);
    const info = getEpisodeAirStatus(ep.airDate, now);
    const isAlreadyOut =
      info.status === 'aired' || (info.status === 'today' && availableKeys.has(key));
    if (isAlreadyOut) {
      if (
        !latestBaseline ||
        ep.season > latestBaseline.season ||
        (ep.season === latestBaseline.season && ep.episode > latestBaseline.episode)
      ) {
        latestBaseline = ep;
      }
    } else {
      remaining.push(ep);
    }
  }

  const nextEpisode = getNextUpcomingEpisode(remaining, now) || getNextUpcomingEpisode(episodes, now);
  return {
    nextEpisode,
    ...(latestBaseline ? { lastNotifiedKey: getEpisodeKey(latestBaseline.season, latestBaseline.episode) } : {}),
  };
}

export function sortEpisodeReminders(
  items: EpisodeReminderItem[],
  now: Date = new Date()
): EpisodeReminderItem[] {
  return [...items].sort((a, b) => {
    const aInfo = getEpisodeAirStatus(a.nextAirDate, now);
    const bInfo = getEpisodeAirStatus(b.nextAirDate, now);
    const aDays = aInfo.daysUntil !== null && aInfo.daysUntil >= 0 ? aInfo.daysUntil : 99999;
    const bDays = bInfo.daysUntil !== null && bInfo.daysUntil >= 0 ? bInfo.daysUntil : 99999;
    if (aDays !== bDays) return aDays - bDays;
    return (b.addedAt || 0) - (a.addedAt || 0);
  });
}

export function pickBestTvMazeShow(
  list: any[],
  target: { title?: string; origTitle?: string; year?: number }
): any | null {
  if (!Array.isArray(list) || list.length === 0) return null;
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const candidates = [target.origTitle, target.title]
    .filter((s): s is string => Boolean(s && s.trim()))
    .flatMap((s) => s.split(/\s*\/\s*/))
    .map((s) => normalize(s))
    .filter(Boolean);
  if (candidates.length === 0) return null;

  let bestShow: any = null;
  let bestScore = -1;
  for (const entry of list.slice(0, 10)) {
    const show = entry?.show;
    if (!show?.id || !show?.name) continue;
    const showNorm = normalize(String(show.name));
    if (!showNorm) continue;

    let score = 0;
    for (const cand of candidates) {
      if (showNorm === cand) {
        score = Math.max(score, 100);
      } else if (showNorm.startsWith(cand + ' ') || cand.startsWith(showNorm + ' ')) {
        score = Math.max(score, 60);
      } else {
        const candToks = cand.split(' ').filter((t) => t.length >= 2);
        if (candToks.length > 0) {
          const matched = candToks.filter((t) => showNorm.includes(t)).length;
          if (matched === candToks.length) score = Math.max(score, 50);
          else if (matched / candToks.length >= 0.6) score = Math.max(score, 30);
        }
      }
    }
    if (score === 0) continue;

    if (typeof target.year === 'number' && Number.isFinite(target.year) && show.premiered) {
      const premYear = parseInt(String(show.premiered).slice(0, 4), 10);
      if (Number.isFinite(premYear)) {
        const diff = Math.abs(premYear - target.year);
        if (diff === 0) score += 50;
        else if (diff === 1) score += 30;
        else if (diff <= 2) score += 10;
        else score -= 40;
      }
    }
    if (show.status === 'Running') score += 10;
    if (score > bestScore) {
      bestScore = score;
      bestShow = show;
    }
  }
  return bestScore >= 40 ? bestShow : null;
}
