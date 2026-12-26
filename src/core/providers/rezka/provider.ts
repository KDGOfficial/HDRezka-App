

import * as cheerio from 'cheerio';
import { IProvider } from '../types';
import {
  MediaItem,
  MediaDetails,
  CatalogFilter,
  SearchResult,
  StreamData,
  Season,
  MirrorStatus,
  ContentType,
  Translator,
  VideoQualityStream,
  SubtitleTrack,
  MediaReview,
  TrailerResult,
  SearchFilterType,
  TrailerSearchItem,
  ReleaseDateLookupResult,
  SeriesEpisodeScheduleItem,
  SeriesScheduleResult,
} from '../../../shared/types';
import {
  normalizeTrailerUrl,
  cleanMirrorDisplayTitle,
  detectTranslatorLanguage,
  isAllowedVoiceoverLanguage,
  filterAllowedLanguageTranslators,
  resolveTargetHlsAudioTrackIndex,
  detectUnreleasedMedia,
  hasRealCleanTranslator,
  sanitizeReleaseDate,
  isUpcomingMediaItem,
  filterOutUpcomingItems,
  normalizeUpcomingMatchKey,
  matchesSearchFilterType,
  hasStrongSearchMatch,
  scoreTrailerCandidate,
  parseReleaseDate,
  isBetterReleaseDate,
  extractWikidataReleaseDate,
  extractWikipediaReleaseDate,
  pickBestTvMazeShow,
} from '../../../shared/utils';
import { DEFAULT_MIRRORS, OPEN_MIRROR_SEEDS, HDREZKA_MIRRORS, RETIRED_MIRRORS, REMOTE_MIRROR_LIST_URLS, GENRES, isBadMirrorUrl, isCamRipText, isAdUrl, BROWSER_USER_AGENT, encodeCollapsCdnUrl, restoreCollapsLogicalUrl } from '../../../shared/constants';
import { extractItemGenreIds, normalizeGenreToId } from '../../../shared/recommendations';
import { parseStreamData } from './decoder';
import {
  FALLBACK_HERO,
  FALLBACK_ITEMS,
  FALLBACK_HOME_SECTIONS,
  getFallbackDetails,
} from './fallbackData';

function getElectronModule(): any {
  try {
    if (typeof process !== 'undefined' && (process as any).versions?.electron) {
      const modName = 'electron';
      return (0, eval)('require')(modName);
    }
  } catch (_) {}
  return null;
}

export async function clearStaleAnubisCookies(targetUrlOrHost?: string): Promise<void> {
  const electron = getElectronModule();
  if (!electron?.session?.defaultSession?.cookies) return;

  let targetHost = '';
  if (targetUrlOrHost) {
    try {
      targetHost = targetUrlOrHost.startsWith('http')
        ? new URL(targetUrlOrHost).hostname.toLowerCase()
        : targetUrlOrHost.replace(/^www\./, '').toLowerCase();
    } catch (_) {
      targetHost = targetUrlOrHost.toLowerCase();
    }
  }

  try {
    const allCookies = await electron.session.defaultSession.cookies.get({}).catch(() => []);
    for (const c of allCookies) {
      const name = c.name.toLowerCase();
      if (
        name.includes('anubis') ||
        name.includes('techaro') ||
        name.includes('cookie-verification') ||
        name.includes('cf_clearance') ||
        name.includes('_vc_id') ||
        name.includes('challenge')
      ) {
        const domain = (c.domain?.startsWith('.') ? c.domain.slice(1) : (c.domain || 'rezka.ag')).toLowerCase();
        if (
          targetHost &&
          domain !== targetHost &&
          !targetHost.endsWith('.' + domain) &&
          !domain.endsWith('.' + targetHost)
        ) {
          continue;
        }
        for (const u of [`https://${domain}${c.path || '/'}`, `http://${domain}${c.path || '/'}`]) {
          await electron.session.defaultSession.cookies.remove(u, c.name).catch(() => {});
        }
      }
    }
  } catch (_) {}
}

export function createTimeoutSignal(ms: number): AbortSignal {
  const safeMs = Math.max(500, Number.isFinite(ms) ? ms : 10000);
  if (typeof AbortSignal !== 'undefined' && typeof (AbortSignal as any).timeout === 'function') {
    const sig = (AbortSignal as any).timeout(safeMs) as AbortSignal;
    try {
      (sig as any).__timeoutMs = safeMs;
    } catch {}
    return sig;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    try {
      controller.abort();
    } catch {}
  }, safeMs);
  if (typeof (timer as any)?.unref === 'function') {
    (timer as any).unref();
  }
  try {
    (controller.signal as any).__timeoutMs = safeMs;
  } catch {}
  return controller.signal;
}

export function unwrapCapacitorProxyUrl(rawUrl: string): string {
  if (!rawUrl || !rawUrl.includes('/_capacitor_http_interceptor_')) return rawUrl;
  try {
    const parsed = new URL(rawUrl, 'https://localhost');
    if (parsed.pathname.includes('/_capacitor_http_interceptor_')) {
      const inner = parsed.searchParams.get('u');
      if (inner && /^https?:\/\//i.test(inner)) {
        return inner;
      }
    }
  } catch {}
  return rawUrl;
}

function getCapacitorHttpPlugin(): { request: (opts: any) => Promise<any> } | null {
  try {
    const win = typeof window !== 'undefined' ? (window as any) : null;
    const cap = win?.Capacitor;
    if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) {
      return null;
    }
    const existing = cap.Plugins?.CapacitorHttp;
    if (existing && typeof existing.request === 'function') {
      return existing;
    }
    if (typeof cap.registerPlugin === 'function') {
      const registered = cap.registerPlugin('CapacitorHttp');
      if (registered && typeof registered.request === 'function') {
        return registered;
      }
    }
    if (typeof cap.nativePromise === 'function') {
      return {
        request: (opts: any) => cap.nativePromise('CapacitorHttp', 'request', opts),
      };
    }
  } catch {}
  return null;
}

async function capacitorNativeFetch(
  urlStr: string,
  init: (RequestInit & { skipCookies?: boolean; timeoutMs?: number }) | undefined,
  capHttp: { request: (opts: any) => Promise<any> }
): Promise<Response> {
  if (init?.signal?.aborted) {
    const abortErr = new Error('The operation was aborted.');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  let currentMethod = (init?.method || 'GET').toUpperCase();
  const reqHeaders: Record<string, string> = {};
  if (init?.headers) {
    new Headers(init.headers).forEach((val, key) => {
      reqHeaders[key] = val;
    });
  }
  if (!Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'user-agent')) {
    reqHeaders['User-Agent'] = BROWSER_USER_AGENT;
  }

  let currentData: string | undefined;
  let currentDataType: string | undefined;
  if (init?.body instanceof URLSearchParams) {
    currentData = init.body.toString();
    currentDataType = 'text';
    if (!Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type')) {
      reqHeaders['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
    }
  } else if (typeof init?.body === 'string') {
    currentData = init.body;
    currentDataType = 'text';
  } else if (init?.body !== undefined && init?.body !== null) {
    currentData = String(init.body);
    currentDataType = 'text';
  }
  if (currentData !== undefined && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type')) {
    reqHeaders['Content-Type'] = 'text/plain; charset=UTF-8';
  }

  const rawTimeout = Number(init?.timeoutMs || (init?.signal as any)?.__timeoutMs || 12000);
  const timeoutMs = Math.max(1500, Math.min(Number.isFinite(rawTimeout) ? rawTimeout : 12000, 25000));
  const connectTimeout = Math.min(timeoutMs, 10000);
  const readTimeout = timeoutMs;

  let currentUrl = urlStr;
  let nativeRes: any = null;

  for (let hop = 0; hop <= 5; hop++) {
    let safetyTimer: ReturnType<typeof setTimeout> | null = null;
    let onAbort: (() => void) | null = null;
    try {
      const reqPromise = capHttp.request({
        url: currentUrl,
        method: currentMethod,
        headers: reqHeaders,
        ...(currentData !== undefined ? { data: currentData, dataType: currentDataType } : {}),
        connectTimeout,
        readTimeout,
        responseType: 'text',
      });
      // Prevent late unhandled rejections when safetyTimer or AbortSignal wins Promise.race
      reqPromise.catch(() => {});

      const raceList: Promise<any>[] = [
        reqPromise,
        new Promise((_, reject) => {
          safetyTimer = setTimeout(() => {
            const err = new Error(`Request timed out after ${timeoutMs}ms`);
            err.name = 'TimeoutError';
            reject(err);
          }, timeoutMs + 1000);
        }),
      ];

      if (init?.signal) {
        raceList.push(
          new Promise((_, reject) => {
            onAbort = () => {
              const abortErr = new Error('The operation was aborted.');
              abortErr.name = 'AbortError';
              reject(abortErr);
            };
            init.signal!.addEventListener('abort', onAbort, { once: true });
          })
        );
      }

      nativeRes = await Promise.race(raceList);
    } finally {
      if (safetyTimer !== null) clearTimeout(safetyTimer);
      if (onAbort && init?.signal) {
        try {
          init.signal.removeEventListener('abort', onAbort);
        } catch {}
      }
    }

    const status = Number(nativeRes?.status || 0);
    const hdrs = nativeRes?.headers || {};
    const locKey = Object.keys(hdrs).find((k) => k && k.toLowerCase() === 'location');
    const location = locKey ? String(hdrs[locKey] || '').trim() : '';
    if ([301, 302, 303, 307, 308].includes(status) && location && hop < 5) {
      try {
        currentUrl = new URL(location, currentUrl).toString();
        if (status === 303 || ((status === 301 || status === 302) && currentMethod === 'POST')) {
          currentMethod = 'GET';
          currentData = undefined;
          currentDataType = undefined;
        }
        continue;
      } catch {
        break;
      }
    }
    break;
  }

  const respHeaders = new Headers();
  for (const [k, v] of Object.entries(nativeRes?.headers || {})) {
    if (!k || k === 'null') continue;
    try {
      respHeaders.set(k, String(v));
    } catch {}
  }

  const rawStatus = Number(nativeRes?.status || 0);
  const validStatus = rawStatus >= 200 && rawStatus <= 599 ? rawStatus : 502;
  const finalUrl = unwrapCapacitorProxyUrl(
    typeof nativeRes?.url === 'string' && nativeRes.url ? nativeRes.url : currentUrl
  );

  if (validStatus === 204 || validStatus === 205 || validStatus === 304) {
    const emptyRes = new Response(null, { status: validStatus, headers: respHeaders });
    Object.defineProperty(emptyRes, 'url', { value: finalUrl });
    return emptyRes;
  }

  const ct = (respHeaders.get('content-type') || '').toLowerCase();
  let bodyText = '';
  if (typeof nativeRes?.data === 'string') {
    if (ct.includes('application/json')) {
      try {
        JSON.parse(nativeRes.data);
        bodyText = nativeRes.data;
      } catch {
        bodyText = JSON.stringify(nativeRes.data);
      }
    } else {
      bodyText = nativeRes.data;
    }
  } else if (nativeRes?.data === null && ct.includes('application/json')) {
    bodyText = 'null';
  } else if (nativeRes?.data !== undefined && nativeRes?.data !== null) {
    bodyText = JSON.stringify(nativeRes.data);
  }

  const res = new Response(bodyText, { status: validStatus, headers: respHeaders });
  Object.defineProperty(res, 'url', { value: finalUrl });
  return res;
}

export async function appFetch(
  input: string | URL | Request,
  init?: RequestInit & { skipCookies?: boolean; timeoutMs?: number }
): Promise<Response> {
  const urlStr = typeof input === 'string' ? input : (input as any).url || input.toString();
  const electron = getElectronModule();
  const capHttp = !electron ? getCapacitorHttpPlugin() : null;

  const makeReq = async (forceSkipCookies = false) => {
    if (electron && electron.net && typeof electron.net.fetch === 'function') {
      const headers = new Headers(init?.headers || {});
      if (!headers.has('User-Agent')) {
        headers.set('User-Agent', BROWSER_USER_AGENT);
      }

      const credentialsMode = (init?.skipCookies || forceSkipCookies) ? 'omit' : 'include';
      // Chromium's electron.net.fetch strips forbidden Fetch headers like Referer/Origin,
      // causing embed hosts (e.g. bd.shizahd.pro) to return 404. When cookies are skipped,
      // prefer Node's undici fetch directly so Referer/Origin headers are sent intact.
      if ((init?.skipCookies || forceSkipCookies) && typeof globalThis.fetch === 'function') {
        try {
          const nodeRes = await globalThis.fetch(input, { ...init, headers });
          if (nodeRes.ok || (nodeRes.status !== 403 && nodeRes.status < 500)) {
            return nodeRes;
          }
        } catch {}
      }
      try {
        const netRes = await electron.net.fetch(input as any, { ...init, headers, credentials: credentialsMode, cache: 'no-store' });
        if ((netRes.status === 401 || netRes.status === 403 || netRes.status === 404 || netRes.status >= 500) && typeof globalThis.fetch === 'function') {
          try {
            const nodeRes = await globalThis.fetch(input, { ...init, headers });
            if (nodeRes.ok || nodeRes.status < netRes.status) return nodeRes;
          } catch {}
        }
        return netRes;
      } catch (err) {
        if (typeof globalThis.fetch === 'function') {
          return await globalThis.fetch(input, { ...init, headers });
        }
        throw err;
      }
    }
    if (capHttp) {
      return await capacitorNativeFetch(urlStr, init, capHttp);
    }
    const res = await globalThis.fetch(input, init);
    if (res?.url && res.url.includes('/_capacitor_http_interceptor_')) {
      const unwrapped = unwrapCapacitorProxyUrl(res.url);
      if (unwrapped !== res.url) {
        try {
          Object.defineProperty(res, 'url', { value: unwrapped });
        } catch {}
      }
    }
    return res;
  };

  const res = await makeReq();

  // If server returns HTTP 500 (stale / poisoned auth cookie crash), immediately purge host cookies and retry clean
  if (res.status === 500 && !init?.skipCookies) {
    await clearStaleAnubisCookies(urlStr);
    try {
      const cleanRes = await makeReq(true);
      if (cleanRes.ok || cleanRes.status === 403) {
        return cleanRes;
      }
    } catch (_) {}
  }

  return res;
}

export function getQualityScore(quality?: string): number {
  if (!quality) return 0;
  const q = quality.trim().toLowerCase();
  if (q.includes('2160') || q.includes('4k') || q.includes('uhd')) return 2160;
  if (q.includes('1440') || q.includes('2k')) return 1440;
  if (q.includes('1080') && q.includes('ultra')) return 1085;
  if (q.includes('1080') || q.includes('fullhd') || q.includes('fhd')) return 1080;
  if (q.includes('720')) return 720;
  if (q.includes('480')) return 480;
  if (q.includes('360')) return 360;
  const num = parseInt(q.replace(/[^\d]/g, ''), 10);
  return Number.isFinite(num) ? num : 0;
}

export function getMaxQualityScore(streams?: VideoQualityStream[]): number {
  if (!Array.isArray(streams) || streams.length === 0) return 0;
  let best = 0;
  for (const s of streams) {
    if (isCamRipText(s.quality)) continue;
    const score = getQualityScore(s.quality);
    if (score > best) best = score;
  }
  return best;
}

export function getMaxQualityLabel(streams?: VideoQualityStream[]): string {
  if (!Array.isArray(streams) || streams.length === 0) return '';
  let bestStream = streams[0];
  let bestScore = getQualityScore(bestStream.quality);
  for (const s of streams) {
    const score = getQualityScore(s.quality);
    if (score > bestScore) {
      bestScore = score;
      bestStream = s;
    }
  }
  return bestStream.quality;
}

export function classifyResolutionLabel(width: number, height: number): string {
  if (width >= 3800 || height >= 2000) return '2160p';
  if (width >= 2500 || height >= 1350) return '1440p';
  if (width >= 1800 || height >= 1000) return '1080p';
  if (width >= 1200 || height >= 680) return '720p';
  if (width >= 800 || height >= 450) return '480p';
  if (width >= 500 || height >= 300) return '360p';
  return height > 0 ? `${height}p` : 'HD';
}

export function parseHlsMasterVariants(playlistText: string, masterUrl: string): VideoQualityStream[] {
  if (!playlistText || !playlistText.includes('#EXT-X-STREAM-INF')) return [];
  // When master playlist declares external #EXT-X-MEDIA:TYPE=AUDIO with URI=, keep masterUrl so hls.js preserves audio tracks
  const hasExternalAudio = /#EXT-X-MEDIA:[^\r\n]*TYPE=AUDIO[^\r\n]*URI=/i.test(playlistText);
  const lines = playlistText.split(/\r?\n/);
  const byLabel = new Map<string, { label: string; score: number; bandwidth: number; url: string }>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;

    // Find next non-empty, non-comment URI line
    let nextUri = '';
    for (let j = i + 1; j < lines.length; j++) {
      const candidate = lines[j].trim();
      if (!candidate) continue;
      if (candidate.startsWith('#')) continue;
      nextUri = candidate;
      break;
    }
    if (!nextUri) continue;

    let absUrl = nextUri;
    try {
      absUrl = nextUri.startsWith('http') ? nextUri : new URL(nextUri, masterUrl).toString();
    } catch {
      continue;
    }

    const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
    const bwMatch = line.match(/(?:AVERAGE-)?BANDWIDTH=(\d+)/i);
    const bandwidth = bwMatch ? parseInt(bwMatch[1], 10) : 0;

    let label = '';
    if (resMatch) {
      const width = parseInt(resMatch[1], 10);
      const height = parseInt(resMatch[2], 10);
      if (height < 240 && width < 400) continue;
      label = classifyResolutionLabel(width, height);
    } else if (bandwidth > 0) {
      if (bandwidth >= 6_000_000) label = '2160p';
      else if (bandwidth >= 2_800_000) label = '1080p';
      else if (bandwidth >= 1_200_000) label = '720p';
      else if (bandwidth >= 600_000) label = '480p';
      else label = '360p';
    }
    if (!label) continue;

    const score = getQualityScore(label);
    const existing = byLabel.get(label);
    // Keep the highest-bitrate variant per resolution so 1080p is never a pixelated low-bitrate track
    if (!existing || bandwidth > existing.bandwidth) {
      byLabel.set(label, { label, score, bandwidth, url: hasExternalAudio ? masterUrl : absUrl });
    }
  }

  return Array.from(byLabel.values())
    .sort((a, b) => b.score - a.score || b.bandwidth - a.bandwidth)
    .map((v) => ({ quality: v.label, hls: v.url, mp4: v.url }));
}

function parseRawHlsAudioTracks(playlistText: string): Array<{ index: number; name: string; lang?: string }> {
  if (!playlistText || !playlistText.includes('#EXT-X-MEDIA:')) return [];
  const lines = playlistText.split(/\r?\n/);
  const groups = new Map<string, Array<{ name: string; lang?: string }>>();
  let bestStreamAudioGroup: string | null = null;
  let bestStreamRank = -1;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO/i.test(line)) {
      const groupId = line.match(/GROUP-ID="([^"]+)"/i)?.[1] || '__default__';
      const lang = line.match(/LANGUAGE="([^"]+)"/i)?.[1]?.trim() || undefined;
      const rawName = (line.match(/NAME="([^"]+)"/i)?.[1] || lang || '').trim();
      const list = groups.get(groupId) || [];
      list.push({ name: rawName, ...(lang ? { lang } : {}) });
      groups.set(groupId, list);
      continue;
    }

    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const audioGroup = line.match(/AUDIO="([^"]+)"/i)?.[1];
      if (!audioGroup) continue;
      const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
      const height = resMatch ? parseInt(resMatch[2], 10) : 0;
      const bandwidth = parseInt(line.match(/BANDWIDTH=(\d+)/i)?.[1] || '0', 10);
      const rank = height * 1_000_000_000 + bandwidth;
      if (rank > bestStreamRank) {
        bestStreamRank = rank;
        bestStreamAudioGroup = audioGroup;
      }
    }
  }

  let chosen = bestStreamAudioGroup ? groups.get(bestStreamAudioGroup) : undefined;
  if (!chosen || chosen.length === 0) {
    let maxLen = -1;
    for (const list of groups.values()) {
      if (list.length > maxLen) {
        maxLen = list.length;
        chosen = list;
      }
    }
  }
  return (chosen || []).map((t, index) => ({ index, ...t }));
}

const ALLOWED_HLS_LANG_CODES = new Set(['', 'ru', 'rus', 'uk', 'ukr', 'ua', 'en', 'eng', 'und', 'mul', 'zxx']);

function isDirectVideoUrlOrContentType(url: string, contentType?: string | null): boolean {
  if (/\.(?:mp4|mkv|webm|mov)(?:$|[?#])/i.test(url || '')) return true;
  if (/^(?:video\/|application\/octet-stream)/i.test((contentType || '').trim())) return true;
  return false;
}

export function parseHlsMasterAudioTracks(
  playlistText: string
): Array<{ index: number; rawName: string; name: string; lang?: string }> {
  const rawTracks = parseRawHlsAudioTracks(playlistText);
  if (rawTracks.length === 0) return [];

  const seen = new Set<string>();
  const result: Array<{ index: number; rawName: string; name: string; lang?: string }> = [];
  for (const tr of rawTracks) {
    let cleaned = tr.name.replace(/^\d{1,2}\.\s+/, '').trim();
    if (!cleaned) continue;
    if (/^(?:audio|track|default|main|stereo|aac|und|unknown|delete)(?:\s*\d+)?$/i.test(cleaned)) continue;
    if (isAdTranslatorName(cleaned) || isCamRipText(cleaned)) continue;
    const hlsLangCode = (tr.lang || '').toLowerCase().split(/[-_]/)[0];
    if (hlsLangCode && !ALLOWED_HLS_LANG_CODES.has(hlsLangCode)) continue;
    if ((hlsLangCode === 'uk' || hlsLangCode === 'ukr' || hlsLangCode === 'ua') && detectTranslatorLanguage({ id: 0, name: cleaned }) !== 'uk') {
      cleaned = `${cleaned} (UKR)`;
    } else if ((hlsLangCode === 'en' || hlsLangCode === 'eng') && !/\b(?:eng|english|англ)\b/i.test(cleaned)) {
      cleaned = `${cleaned} (ENG)`;
    }
    const lang =
      hlsLangCode === 'uk' || hlsLangCode === 'ukr' || hlsLangCode === 'ua'
        ? 'uk'
        : hlsLangCode === 'en' || hlsLangCode === 'eng'
          ? 'en'
          : detectTranslatorLanguage({ id: 0, name: cleaned });
    if (lang === 'other') continue;
    const dedupBase = cleaned
      .replace(/\s+(?:AC3|E-?AC3|AAC|DTS|FLAC|MP3|5\.1|2\.0)$/i, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
    const key = `${lang}|${dedupBase}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ index: tr.index, rawName: tr.name, name: cleaned, ...(tr.lang ? { lang: tr.lang } : {}) });
  }
  return result;
}

const GENERIC_VOICEOVER_TOKENS = new Set([
  'многоголосый',
  'двухголосый',
  'одноголосый',
  'дубляж',
  'авторский',
  'проф',
  'люб',
  'закадровый',
  'полный',
  'озвучка',
  'перевод',
  'студия',
  'rus',
  'ukr',
  'eng',
  'blu',
  'ray',
  'ac3',
  'aac',
]);

export function matchTranslatorByName<T extends { id: number; name: string }>(
  translators: T[] | undefined,
  targetName?: string
): T | undefined {
  if (!targetName || !translators || translators.length === 0) return undefined;
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/^\d{1,2}\.\s*/, '')
      .replace(
        /\s*\((?:kinogo|kinobase|hdrezka|collaps|lordfilm|hdstudio|yummyanime|anilibria|animevost|anime365|kodik|shiza|озвучка)[^)]*\)/gi,
        ''
      )
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const target = normalize(targetName);
  if (target.length < 2) return undefined;
  const targetLang = detectTranslatorLanguage({ id: 0, name: targetName });
  const sameLangPool = translators.filter((t) => detectTranslatorLanguage({ id: 0, name: t.name }) === targetLang);
  if (sameLangPool.length === 0) return undefined;

  const exact = sameLangPool.find((t) => normalize(t.name) === target);
  if (exact) return exact;

  const contains = sameLangPool.find((t) => {
    const n = normalize(t.name);
    return n.length >= 3 && (n.includes(target) || target.includes(n));
  });
  if (contains) return contains;

  const rawTargetTokens = target.split(' ').filter((w) => w.length >= 3);
  const specificTargetTokens = rawTargetTokens.filter((w) => !GENERIC_VOICEOVER_TOKENS.has(w));
  const targetTokens = specificTargetTokens.length > 0 ? specificTargetTokens : rawTargetTokens;
  if (targetTokens.length === 0) return undefined;
  let best: T | undefined;
  let bestOverlap = 0;
  for (const t of sameLangPool) {
    const tokens = normalize(t.name).split(' ').filter((w) => w.length >= 3);
    const overlap = targetTokens.filter((w) => tokens.includes(w)).length;
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = t;
    }
  }
  return bestOverlap > 0 ? best : undefined;
}

export function pickBetterQualityStream(
  primary: StreamData | null,
  candidates: Array<StreamData | null | undefined>
): StreamData | null {
  let best = primary && primary.streams?.length > 0 ? primary : null;
  let bestScore = best ? getMaxQualityScore(best.streams) : 0;
  const origLabel = best?.upgradedFromQuality || (best ? getMaxQualityLabel(best.streams) : '');

  for (const cand of candidates) {
    if (!cand || !cand.streams || cand.streams.length === 0) continue;
    const candScore = getMaxQualityScore(cand.streams);
    if (!best || candScore > bestScore) {
      const upgraded = Boolean(primary && primary.streams?.length > 0 && candScore > getMaxQualityScore(primary.streams));
      const mergedSubtitles =
        cand.subtitles && cand.subtitles.length > 0 ? cand.subtitles : best?.subtitles || [];
      best = upgraded
        ? {
            ...cand,
            subtitles: mergedSubtitles,
            upgradedMirror: true,
            upgradedFromQuality: origLabel || undefined,
          }
        : cand;
      bestScore = candScore;
    }
  }

  return best;
}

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

function extractBalancedJson(src: string, openIdx: number, openChar: '[' | '{', closeChar: ']' | '}'): string | null {
  if (openIdx < 0 || src[openIdx] !== openChar) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return src.slice(openIdx, i + 1);
      }
    }
  }
  return null;
}

export function cleanTitleForSearch(raw?: string): string {
  if (!raw) return '';
  return raw
    .split('/')[0]
    .replace(/\s*\([^)]*(?:сезон|серия|сериал|season|episode|19\d{2}|20\d{2})[^)]*\)/gi, ' ')
    .replace(/\s*\b\d+(?:\s*[-–]\s*\d+)?\s*(?:сезон|season)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function pickBestMirrorMatch(
  results: MediaItem[],
  meta?: Partial<MediaItem>
): MediaItem | null {
  if (!Array.isArray(results) || results.length === 0) return null;
  const queryNorm = cleanTitleForSearch(meta?.title || meta?.origTitle || '').toLowerCase();
  const origNorm = cleanTitleForSearch(meta?.origTitle || '').toLowerCase();
  const queryTokens = queryNorm.split(' ').filter((w) => w.length >= 2);
  const metaReleaseDate = meta?.releaseDate ? parseReleaseDate(meta.releaseDate) : null;
  const targetYear =
    meta?.year && meta.year > 1900
      ? meta.year
      : metaReleaseDate
        ? metaReleaseDate.getFullYear()
        : undefined;
  const targetType = meta?.type;
  const currentYear = new Date().getFullYear();
  const requireExactTargetYear = Boolean(
    targetYear &&
      (targetYear > currentYear ||
        meta?.isUnreleased === true ||
        (metaReleaseDate && metaReleaseDate.getTime() > Date.now()))
  );

  const isTypeCompatible = (candType?: ContentType): boolean => {
    if (!targetType || !candType) return true;
    if (targetType === 'films') return candType === 'films' || candType === 'cartoons';
    if (targetType === 'series') return candType === 'series' || candType === 'animation' || candType === 'shows';
    return true;
  };

  let best: MediaItem | null = null;
  let bestScore = -1;

  for (const item of results) {
    if (!item?.url) continue;
    if (!isTypeCompatible(item.type)) continue;

    // Future/unreleased titles must match the exact release year (never an undated or older release)
    if (requireExactTargetYear) {
      if (!item.year || item.year !== targetYear) continue;
    }

    // Reject clear year mismatches (>= 2 years apart when both years are known)
    if (targetYear && item.year && Math.abs(item.year - targetYear) >= 2) {
      continue;
    }

    const candNorm = cleanTitleForSearch(item.title).toLowerCase();
    const candOrigNorm = cleanTitleForSearch(item.origTitle).toLowerCase();

    let titleScore = 0;
    if (queryNorm) {
      if (candNorm === queryNorm || (origNorm && candOrigNorm === origNorm)) {
        titleScore = 100;
      } else if (
        candNorm &&
        (candNorm.startsWith(`${queryNorm} `) || queryNorm.startsWith(`${candNorm} `))
      ) {
        // Require confirmed year match if one title is a spin-off / subtitle of the other
        if (targetYear && (!item.year || item.year !== targetYear)) continue;
        titleScore = 55;
      } else if (queryTokens.length > 0 && candNorm) {
        if (targetYear && !item.year && targetYear >= currentYear) continue;
        const candTokens = candNorm.split(' ').filter((w) => w.length >= 2);
        const overlap = queryTokens.filter((w) => candTokens.includes(w)).length;
        const ratio = overlap / Math.max(queryTokens.length, candTokens.length, 1);
        if (overlap === 0 || ratio < 0.5) continue;
        titleScore = Math.round(ratio * 70);
      } else {
        continue;
      }
    } else {
      titleScore = 10;
    }

    let yearBonus = 0;
    if (targetYear && item.year) {
      if (item.year === targetYear) yearBonus = 40;
      else if (Math.abs(item.year - targetYear) === 1) yearBonus = 15;
    }

    const score = titleScore + yearBonus;
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  return best;
}

const WIKI_NON_WORK_TITLE_RE =
  /(?:\((?:soundtrack|score|novel|book|comics?|video game|game|franchise|саундтрек|роман|книга|комикс|игра|франшиза|певица|певец|актёр|актер|актриса|режиссёр|режиссер|музыкант|город|округ|штат|персонаж|альбом|песня)\)$|^(?:production of|marketing of|list of|производство фильмов|список)\b)/i;
const WIKI_BIO_OR_PLACE_RE =
  /—\s*(?:российск\w*|советск\w*|американск\w*|британск\w*|украинск\w*|французск\w*|немецк\w*|канадск\w*|итальянск\w*|испанск\w*|японск\w*)?\s*(?:эстрадн\w*\s+)?(?:певиц|певец|актрис|актёр|актер|режиссёр|режиссер|музыкант|телеведущ|модел|писател|спортсмен|политик|композитор|продюсер|блогер|город\b|насел[её]нный пункт|округ\b)/i;
const WIKI_SERIES_RE = /(?:телесериал|мини-сериал|веб-сериал|мультсериал|сериал|ситком|tv\s+series|miniseries)/i;
const WIKI_FILM_RE = /(?:кинофильм|телефильм|мультфильм|анимацион\w*\s+фильм|художественн\w*\s+фильм|документальн\w*\s+фильм|короткометражн\w*\s+фильм|фильм|movie|film)/i;
const WIKI_MEDIA_WORK_RE = /(?:телесериал|мини-сериал|веб-сериал|мультсериал|сериал|ситком|мультфильм|анимацион|кинофильм|телефильм|аниме|фильм)/i;
const WIKI_STOP_WORDS = new Set(['и', 'в', 'во', 'на', 'с', 'со', 'к', 'о', 'об', 'от', 'по', 'из', 'за', 'the', 'of', 'a', 'an', 'in', 'on', 'at', 'to']);

/**
 * Validates that a Wikipedia page actually describes the requested movie/series
 * (exact title match without fuzzy morphological drift like Фриско -> Фриске,
 * media-work check rejecting biographies/cities, film-vs-series check, and year match).
 */
export function isMatchingWikiMediaPage(params: {
  pageTitle: string;
  extract?: string;
  title: string;
  origTitle?: string;
  year?: number;
  type?: ContentType;
  nowYear?: number;
}): boolean {
  const pageTitle = String(params.pageTitle || '').trim();
  if (!pageTitle || WIKI_NON_WORK_TITLE_RE.test(pageTitle)) return false;

  const stripAccents = (s: string) => s.replace(/\u0301/g, '').toLowerCase().replace(/ё/g, 'е');
  const norm = (s: string) =>
    stripAccents(cleanTitleForSearch(s))
      .replace(/[^a-zа-яіїєґ0-9]+/gi, ' ')
      .trim();
  const tokenize = (s: string) =>
    norm(s)
      .split(' ')
      .filter((t) => (t.length >= 2 || /^\d+$/.test(t)) && !WIKI_STOP_WORDS.has(t));

  const disambigMatch = pageTitle.match(/\(([^)]+)\)\s*$/);
  const pageDisambig = disambigMatch ? disambigMatch[1].trim() : '';
  const pageBase = pageTitle.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const pageBaseNorm = norm(pageBase);
  if (!pageBaseNorm) return false;

  const targetNorm = norm(params.title || '');
  const origNorm = params.origTitle ? norm(params.origTitle) : '';
  if (!targetNorm && !origNorm) return false;

  const extract = String(params.extract || '').trim();
  const intro = extract.slice(0, 2000);
  const firstParagraph = (extract.split('\n')[0] || intro).slice(0, 320).trim();

  // Reject biographies / geographic articles unless disambiguation explicitly marks a film/series
  const disambigIsMedia = Boolean(pageDisambig && WIKI_MEDIA_WORK_RE.test(pageDisambig));
  if (!disambigIsMedia) {
    if (WIKI_BIO_OR_PLACE_RE.test(firstParagraph)) return false;
    if (!WIKI_MEDIA_WORK_RE.test(`${pageTitle} ${firstParagraph}`)) return false;
  }

  // Strict title matching: exact match, exact token match without extra franchise subtitle words, or verbatim origTitle in intro
  const pageTokens = tokenize(pageBase);
  const targetTokens = tokenize(params.title || '');
  const origTokens = params.origTitle ? tokenize(params.origTitle) : [];

  const tokensStrictlyMatch = (want: string[], have: string[]): boolean => {
    if (want.length === 0 || have.length === 0) return false;
    if (!want.every((t) => have.includes(t))) return false;
    const extra = have.filter((t) => !want.includes(t));
    return extra.length === 0;
  };

  let titleMatched =
    (Boolean(targetNorm) && pageBaseNorm === targetNorm) ||
    (Boolean(origNorm) && pageBaseNorm === origNorm) ||
    tokensStrictlyMatch(targetTokens, pageTokens) ||
    tokensStrictlyMatch(origTokens, pageTokens);

  if (!titleMatched && origNorm.length >= 3) {
    const introNorm = norm(intro.slice(0, 320));
    const escapedOrig = origNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const origInIntro = new RegExp(`(?:^| )${escapedOrig}(?: |$)`).test(introNorm);
    if (origInIntro && (origTokens.length >= 2 || targetTokens.some((t) => pageTokens.includes(t)))) {
      const extraFromTarget = targetTokens.length > 0 ? pageTokens.filter((t) => !targetTokens.includes(t)) : [];
      if (extraFromTarget.length <= 1) {
        titleMatched = true;
      }
    }
  }
  if (!titleMatched) return false;

  // Content type compatibility (series vs film)
  const typeScope = pageDisambig && WIKI_MEDIA_WORK_RE.test(pageDisambig) ? pageDisambig : firstParagraph;
  const pageIsSeries = WIKI_SERIES_RE.test(typeScope);
  const pageIsFilm = WIKI_FILM_RE.test(typeScope) && !pageIsSeries;
  if ((params.type === 'series' || params.type === 'shows') && pageIsFilm) {
    return false;
  }
  if (params.type === 'films' && pageIsSeries) {
    return false;
  }

  // Year validation
  const targetYear = params.year && params.year >= 1900 ? params.year : undefined;
  if (targetYear) {
    const currentYear = params.nowYear || new Date().getFullYear();
    const disambigYears = Array.from(pageDisambig.matchAll(/\b(19\d{2}|20\d{2})\b/g)).map((m) => parseInt(m[1], 10));
    if (disambigYears.length > 0 && !disambigYears.some((y) => Math.abs(y - targetYear) <= 1)) {
      return false;
    }

    const introYears = Array.from(`${pageTitle} ${intro}`.matchAll(/\b(19\d{2}|20\d{2})\b/g)).map((m) =>
      parseInt(m[1], 10)
    );
    if (introYears.length > 0) {
      if (!introYears.some((y) => Math.abs(y - targetYear) <= 1)) {
        return false;
      }
    } else if (targetYear >= currentYear) {
      return false;
    }
  }

  return true;
}

export interface CollapsParsedData {
  isSeries: boolean;
  seasons?: Season[];
  translators: Translator[];
  getEpisodeData: (
    season?: number,
    episode?: number,
    translatorName?: string,
    translatorId?: number
  ) => { hls: string; subtitles: SubtitleTrack[]; audioTrackIndex?: number; audioTrackMatched?: boolean } | null;
}

export function parseCollapsEmbedHtml(html: string): CollapsParsedData | null {
  if (!html || typeof html !== 'string') return null;

  const isPlaceholderAudioName = (name: string): boolean => !name || /^delete$/i.test(name);

  // Collaps appends a dynamic anti-hotlink query token (`var lok = 1, <var> = "<token>"; ... else o[k]+='&'+<var>`).
  // A decoy string `lol = ', <var>="<decoy>"'` sits right above it, so never match inside quotes.
  let collapsToken = '';
  const tokenVarMatch = html.match(/else\s+o\[k\]\s*\+=\s*['"]&['"]\s*\+\s*([a-zA-Z0-9_$]+)/);
  if (tokenVarMatch?.[1]) {
    const escVar = tokenVarMatch[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tokenValMatch =
      html.match(new RegExp(`\\bvar\\s+lok\\s*=\\s*1\\s*,\\s*${escVar}\\s*=\\s*["']([^"'\\s]+)["']`)) ||
      html.match(new RegExp(`\\bvar\\s+[^;\\r\\n"']*\\b${escVar}\\s*=\\s*["']([^"'\\s]+)["']`));
    if (tokenValMatch?.[1]) {
      collapsToken = tokenValMatch[1].trim();
    }
  }
  const appendCollapsToken = (hlsUrl: string): string => {
    if (!hlsUrl || !collapsToken) return hlsUrl;
    const escTok = collapsToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:[?&])${escTok}(?:=|&|$)`).test(hlsUrl)) return hlsUrl;
    return `${hlsUrl}${hlsUrl.includes('?') ? '&' : '?'}${collapsToken}`;
  };

  const parseSubtitles = (cc: any): SubtitleTrack[] => {
    if (!Array.isArray(cc)) return [];
    const tracks: SubtitleTrack[] = [];
    for (const item of cc) {
      const url = typeof item?.url === 'string' ? item.url.trim() : '';
      const language = typeof item?.name === 'string' ? item.name.trim() : '';
      if (url && /^https?:\/\//i.test(url) && language) {
        tracks.push({ language, url });
      }
    }
    return tracks;
  };

  const resolveAudioIndex = (
    rawAudioNames: string[],
    translatorName?: string,
    unifiedTranslators?: Translator[],
    translatorId?: number
  ): { index?: number; matched: boolean } => {
    if (!Array.isArray(rawAudioNames) || rawAudioNames.length === 0) return { index: undefined, matched: false };
    // Preserve raw 0-based HLS track index even when empty/"delete" slots exist in audio.names
    const indexed = rawAudioNames
      .map((name, idx) => ({ id: idx + 1, name }))
      .filter((t) => !isPlaceholderAudioName(t.name));
    if (indexed.length === 0) return { index: 0, matched: false };
    const targetName =
      translatorName ||
      (translatorId && unifiedTranslators
        ? unifiedTranslators.find((t) => t.id === translatorId)?.name
        : undefined);
    if (!targetName) return { index: indexed[0].id - 1, matched: false };
    const matched = matchTranslatorByName(indexed, targetName);
    return matched ? { index: matched.id - 1, matched: true } : { index: indexed[0].id - 1, matched: false };
  };

  // 1. Series payload: seasons: [...]
  const seasonsKeyMatch = html.match(/\bseasons\s*:\s*\[/);
  if (seasonsKeyMatch && seasonsKeyMatch.index !== undefined) {
    const startIdx = html.indexOf('[', seasonsKeyMatch.index);
    const jsonSlice = extractBalancedJson(html, startIdx, '[', ']');
    if (jsonSlice) {
      try {
        const rawSeasons = JSON.parse(jsonSlice);
        if (Array.isArray(rawSeasons) && rawSeasons.length > 0) {
          const seasons: Season[] = [];
          const episodeMap = new Map<string, { hls: string; audioNames: string[]; subtitles: SubtitleTrack[]; blocked?: boolean }>();
          const seenAudio = new Set<string>();
          const translators: Translator[] = [];

          const sortedRaw = [...rawSeasons].sort((a, b) => Number(a?.season || 0) - Number(b?.season || 0));
          for (const rawSeason of sortedRaw) {
            const seasonNum = parseInt(String(rawSeason?.season ?? ''), 10);
            if (!Number.isFinite(seasonNum) || seasonNum <= 0) continue;
            const rawEpisodes = Array.isArray(rawSeason?.episodes) ? rawSeason.episodes : [];
            const episodes: Season['episodes'] = [];

            for (let idx = 0; idx < rawEpisodes.length; idx++) {
              const ep = rawEpisodes[idx];
              const epNum = parseInt(String(ep?.episode ?? idx + 1), 10);
              if (!Number.isFinite(epNum) || epNum <= 0) continue;
              const rawHls = typeof ep?.hls === 'string' ? ep.hls.trim() : '';
              const hls = rawHls ? appendCollapsToken(rawHls) : '';
              // Keep raw array slots intact so audioTrackIndex matches HLS #EXT-X-MEDIA order 1:1
              const audioNames: string[] = Array.isArray(ep?.audio?.names)
                ? ep.audio.names.map((n: any) => String(n ?? '').trim())
                : [];
              for (const aName of audioNames) {
                if (isPlaceholderAudioName(aName)) continue;
                const key = aName.toLowerCase();
                if (!seenAudio.has(key)) {
                  seenAudio.add(key);
                  translators.push({
                    id: translators.length + 1,
                    name: aName,
                    premium: false,
                    camrip: isCamRipText(aName),
                  });
                }
              }
              if (hls && /^https?:\/\//i.test(hls)) {
                const epKey = `${seasonNum}_${epNum}`;
                const epBlocked = Boolean(rawSeason?.blocked || ep?.blocked);
                const existing = episodeMap.get(epKey);
                if (!existing || (existing.blocked && !epBlocked)) {
                  episodeMap.set(epKey, {
                    hls,
                    audioNames,
                    subtitles: parseSubtitles(ep?.cc),
                    blocked: epBlocked,
                  });
                }
              }
              if (!episodes.some((e) => e.episodeId === epNum)) {
                episodes.push({
                  id: epNum,
                  episodeId: epNum,
                  seasonId: seasonNum,
                  title: `Серия ${epNum}`,
                });
              }
            }

            episodes.sort((a, b) => a.episodeId - b.episodeId);
            if (episodes.length > 0) {
              seasons.push({
                id: seasonNum,
                title: `Сезон ${seasonNum}`,
                episodes,
              });
            }
          }

          if (seasons.length > 0 && episodeMap.size > 0) {
            const cleanTranslators = translators.filter((t) => !t.camrip);
            const noCamTranslators =
              cleanTranslators.length > 0
                ? cleanTranslators
                : translators.length > 0
                  ? translators
                  : [{ id: 1, name: 'Дубляж / Оригинал', premium: false }];
            const noAdTranslators = noCamTranslators.filter((t) => !isAdTranslatorName(t.name));
            const noOtherTranslators = filterAllowedLanguageTranslators(noAdTranslators.length > 0 ? noAdTranslators : noCamTranslators);
            const finalTranslators = noOtherTranslators.length > 0 ? noOtherTranslators : [{ id: 1, name: 'Дубляж / Оригинал', premium: false }];

            return {
              isSeries: true,
              seasons,
              translators: finalTranslators,
              getEpisodeData: (season?: number, episode?: number, translatorName?: string, translatorId?: number) => {
                const sNum = season && season > 0 ? season : seasons[0]?.id || 1;
                const eNum = episode && episode > 0 ? episode : 1;
                const epData = episodeMap.get(`${sNum}_${eNum}`);
                if (!epData) return null;
                const resolved = resolveAudioIndex(epData.audioNames, translatorName, finalTranslators, translatorId);
                return {
                  hls: epData.hls,
                  subtitles: epData.subtitles,
                  audioTrackIndex: resolved.index,
                  audioTrackMatched: resolved.matched,
                };
              },
            };
          }
        }
      } catch {}
    }
  }

  // 2. Movie payload: hls: "https://...m3u8..." + audio: { names: [...] } + cc: [...]
  const hlsMatch = html.match(/\bhls\s*:\s*["'](https?:\\?\/\\?\/[^"']+\.m3u8[^"']*)["']/i);
  if (!hlsMatch) return null;
  const movieHls = appendCollapsToken(hlsMatch[1].replace(/\\\//g, '/').trim());
  if (!/^https?:\/\//i.test(movieHls)) return null;

  let audioNames: string[] = [];
  const audioMatch = html.match(/\baudio\s*:\s*\{/);
  if (audioMatch && audioMatch.index !== undefined) {
    const audioJson = extractBalancedJson(html, html.indexOf('{', audioMatch.index), '{', '}');
    if (audioJson) {
      try {
        const parsedAudio = JSON.parse(audioJson);
        if (Array.isArray(parsedAudio?.names)) {
          audioNames = parsedAudio.names.map((n: any) => String(n ?? '').trim());
        }
      } catch {}
    }
  }

  let subtitles: SubtitleTrack[] = [];
  const ccMatch = html.match(/\bcc\s*:\s*\[/);
  if (ccMatch && ccMatch.index !== undefined) {
    const ccJson = extractBalancedJson(html, html.indexOf('[', ccMatch.index), '[', ']');
    if (ccJson) {
      try {
        subtitles = parseSubtitles(JSON.parse(ccJson));
      } catch {}
    }
  }

  const rawTranslators: Translator[] = audioNames
    .map((name, idx) => ({
      id: idx + 1,
      name,
      premium: false,
      camrip: isCamRipText(name),
    }))
    .filter((t) => !isPlaceholderAudioName(t.name));
  const nonEmptyTranslators =
    rawTranslators.length > 0 ? rawTranslators : [{ id: 1, name: 'Дубляж / Оригинал', premium: false }];
  const cleanMovieTranslators = nonEmptyTranslators.filter((t) => !t.camrip);
  const noCamTranslators = cleanMovieTranslators.length > 0 ? cleanMovieTranslators : nonEmptyTranslators;
  const noAdTranslators = noCamTranslators.filter((t) => !isAdTranslatorName(t.name));
  const noOtherTranslators = filterAllowedLanguageTranslators(noAdTranslators.length > 0 ? noAdTranslators : noCamTranslators);
  const finalTranslators = noOtherTranslators.length > 0 ? noOtherTranslators : [{ id: 1, name: 'Дубляж / Оригинал', premium: false }];

  return {
    isSeries: false,
    seasons: undefined,
    translators: finalTranslators,
    getEpisodeData: (_season?: number, _episode?: number, translatorName?: string, translatorId?: number) => {
      const resolved = resolveAudioIndex(audioNames, translatorName, finalTranslators, translatorId);
      return {
        hls: movieHls,
        subtitles,
        audioTrackIndex: resolved.index,
        audioTrackMatched: resolved.matched,
      };
    },
  };
}

// Matches Collaps embed iframes across rotating hosts (api.kinogram.best, api.embf.net, api.datavex.ws, apiplayers.insertunit.ws, api.delivembed.cc, etc.)
const COLLAPS_EMBED_URL_RE =
  /(?:https?:)?\/\/(?:api\.[a-z0-9-]+\.[a-z]{2,}|apiplayers\.insertunit\.ws)\/embed\/(?:movie|serial|kp)\/\d+[^"'\s<>]*/i;

const COLLAPS_FALLBACK_HOSTS = [
  'https://api.kinogram.best',
  'https://apiplayers.insertunit.ws',
  'https://api.delivembed.cc',
];

const AD_TRANSLATOR_RE =
  /\b(?:pinco|1xbet|1x\s*bet|mostbet|linebet|azino\d*|vavada|melbet|vulkan|vulcan|joycasino|dragon\s*money|betboom|1win|catcasino|parimatch|riobet|fonbet|ramenbet)\b/i;

export function isAdTranslatorName(name?: string): boolean {
  if (!name) return false;
  return AD_TRANSLATOR_RE.test(name);
}

function normalizeCountryTokens(raw?: string): Set<string> {
  const out = new Set<string>();
  if (!raw || typeof raw !== 'string') return out;
  for (const part of raw.toLowerCase().split(/[,;/|]+/)) {
    const cleaned = part.replace(/ё/g, 'е').replace(/[^a-zа-я\s]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned || cleaned.length < 2) continue;
    if (/^(?:сша|usa|us|united states|америка)$/.test(cleaned)) out.add('us');
    else if (/^(?:великобритания|англия|uk|gb|united kingdom|great britain|британия)$/.test(cleaned)) out.add('uk');
    else if (/^(?:россия|рф|russia|ru|ссср|ussr)$/.test(cleaned)) out.add('ru');
    else if (/^(?:корея южная|южная корея|республика корея|south korea|korea)$/.test(cleaned)) out.add('kr');
    else if (/^(?:китай|кнр|china|гонконг|hong kong|тайвань|taiwan)$/.test(cleaned)) out.add('cn');
    else if (/^(?:франция|france)$/.test(cleaned)) out.add('fr');
    else if (/^(?:германия|фрг|germany)$/.test(cleaned)) out.add('de');
    else if (/^(?:испания|spain)$/.test(cleaned)) out.add('es');
    else if (/^(?:италия|italy)$/.test(cleaned)) out.add('it');
    else if (/^(?:япония|japan)$/.test(cleaned)) out.add('jp');
    else if (/^(?:канада|canada)$/.test(cleaned)) out.add('ca');
    else if (/^(?:австралия|australia)$/.test(cleaned)) out.add('au');
    else if (/^(?:индия|india)$/.test(cleaned)) out.add('in');
    else if (/^(?:турция|turkey)$/.test(cleaned)) out.add('tr');
    else if (/^(?:польша|poland)$/.test(cleaned)) out.add('pl');
    else if (/^(?:украина|ukraine)$/.test(cleaned)) out.add('ua');
    else out.add(cleaned);
  }
  return out;
}

function countriesClearlyConflict(a?: string, b?: string): boolean {
  const ta = normalizeCountryTokens(a);
  const tb = normalizeCountryTokens(b);
  if (ta.size === 0 || tb.size === 0) return false;
  for (const x of ta) {
    if (tb.has(x)) return false;
  }
  return true;
}

const SHIZA_DEFAULT_MARKS = [
  '/shiza/dWFKSVJs',
  '/shiza/YWY1UEZR',
  '/shiza/S2N4UlN0',
  '/shiza/SVdkbjdx',
  '/shiza/SUlOOEZB',
];

export function decodeShizaFile(raw: string, marks?: string[]): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('#2')) return trimmed;
  let cleaned = trimmed.slice(2);
  const activeMarks = Array.isArray(marks) && marks.length > 0 ? marks : SHIZA_DEFAULT_MARKS;
  for (let pass = 0; pass < 8; pass++) {
    const before = cleaned;
    for (const mark of activeMarks) {
      if (mark && cleaned.includes(mark)) {
        cleaned = cleaned.split(mark).join('');
      }
    }
    if (cleaned === before) break;
  }
  cleaned = cleaned.replace(/[^A-Za-z0-9+/=_-]/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = cleaned + '='.repeat((4 - (cleaned.length % 4)) % 4);
  try {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(padded, 'base64').toString('utf8');
    }
    if (typeof globalThis.atob === 'function') {
      const bin = globalThis.atob(padded);
      try {
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      } catch {
        return bin;
      }
    }
  } catch {}
  return '';
}

export function parseBalancerEpisodesSeasons(episodesJson: any[]): Season[] {
  if (!Array.isArray(episodesJson) || episodesJson.length === 0) return [];
  const bySeason = new Map<number, Map<number, string>>();
  for (const item of episodesJson) {
    const sNum = Number(item?.seasonNumber ?? item?.season?.order ?? item?.season ?? 0);
    const eNum = Number(item?.episodeNumber ?? item?.episode ?? item?.order ?? 0);
    if (!Number.isFinite(sNum) || sNum <= 0 || !Number.isFinite(eNum) || eNum <= 0) continue;
    let eps = bySeason.get(sNum);
    if (!eps) {
      eps = new Map<number, string>();
      bySeason.set(sNum, eps);
    }
    if (!eps.has(eNum)) {
      const title = String(item?.title || `Серия ${eNum}`).trim() || `Серия ${eNum}`;
      eps.set(eNum, title);
    }
  }
  return Array.from(bySeason.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([sId, epsMap]) => ({
      id: sId,
      title: `Сезон ${sId}`,
      episodes: Array.from(epsMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([eId, eTitle]) => ({
          id: eId,
          episodeId: eId,
          seasonId: sId,
          title: eTitle,
        })),
    }));
}

export function parseShizaQualityStreams(decoded: string): VideoQualityStream[] {
  if (!decoded) return [];
  const streams: VideoQualityStream[] = [];
  const seen = new Set<string>();
  const normalizeLabel = (rawLabel: string): string => {
    const clean = rawLabel.trim();
    if (/^auto$/i.test(clean)) return '1080p';
    if (/^(?:4k|uhd|2160p?)$/i.test(clean)) return '2160p';
    if (/^(?:2k|qhd|1440p?)$/i.test(clean)) return '1440p';
    return clean;
  };
  const taggedRe = /\[([^\]]+)\]\s*(https?:\/\/[^\s,]+)/g;
  let m: RegExpExecArray | null;
  while ((m = taggedRe.exec(decoded)) !== null) {
    const url = m[2].trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const quality = normalizeLabel(m[1]);
    const isHlsUrl = /\.m3u8(?:$|\?)/i.test(url);
    streams.push({ quality, hls: isHlsUrl ? url : '', mp4: isHlsUrl ? '' : url });
  }
  if (streams.length === 0) {
    const directMatch = decoded.match(/https?:\/\/[^\s,"']+/);
    if (directMatch?.[0]) {
      const url = directMatch[0];
      const isHlsUrl = /\.m3u8(?:$|\?)/i.test(url);
      streams.push({ quality: '1080p', hls: isHlsUrl ? url : '', mp4: isHlsUrl ? '' : url });
    }
  }
  return streams.sort((a, b) => getQualityScore(b.quality) - getQualityScore(a.quality));
}

export function mergeStreamQualities(
  primary: VideoQualityStream[],
  extra: VideoQualityStream[]
): VideoQualityStream[] {
  const byQuality = new Map<string, VideoQualityStream>();
  for (const s of primary) {
    if (!s?.quality || (!s.hls && !s.mp4)) continue;
    if (!byQuality.has(s.quality)) byQuality.set(s.quality, s);
  }
  for (const s of extra) {
    if (!s?.quality || (!s.hls && !s.mp4)) continue;
    if (!byQuality.has(s.quality)) byQuality.set(s.quality, s);
  }
  return Array.from(byQuality.values()).sort(
    (a, b) => getQualityScore(b.quality) - getQualityScore(a.quality)
  );
}

export function isBrokenMirrorHtml(html: string, hasStructuralCards = false): boolean {
  if (!html) return true;
  const lower = html.toLowerCase();
  // Unconditional block/error/parking signatures even when mirrored keywords appear elsewhere
  if (
    lower.includes('ошибка доступа (105)') ||
    lower.includes('доступ к информационному ресурсу ограничен') ||
    lower.includes('единый реестр доменных имен') ||
    lower.includes('по решению органов государственной власти') ||
    lower.includes('error establishing a database connection') ||
    lower.includes('account suspended') ||
    lower.includes('domain is for sale') ||
    lower.includes('this domain has expired') ||
    lower.includes('sedoparking') ||
    lower.includes('sorry, you have been blocked')
  ) {
    return true;
  }
  const titleMatch = lower.match(/<title[^>]*>([\s\S]*?)<\/title>/);
  const title = titleMatch ? titleMatch[1] : '';
  const checkTarget = hasStructuralCards ? title : `${title} ${lower}`;
  return (
    checkTarget.includes('502 bad gateway') ||
    checkTarget.includes('503 service unavailable') ||
    checkTarget.includes('504 gateway time-out') ||
    checkTarget.includes('500 internal server error') ||
    checkTarget.includes('технические работы') ||
    checkTarget.includes('сайт временно недоступен') ||
    checkTarget.includes('доступ к ресурсу ограничен') ||
    checkTarget.includes('buy this domain') ||
    checkTarget.includes('domain is parked') ||
    checkTarget.includes('website is blocked')
  );
}

/**
 * Filter strictly to verified working mirrors (available, no anti-bot verification, valid latency)
 * and sort by lowest ping ascending (2ms tie-breaker for HDRezka only on near-identical pings).
 */
export function sortWorkingMirrorsByLatency(
  statuses: MirrorStatus[],
  isRezkaOpenFn?: (url: string) => boolean
): MirrorStatus[] {
  const clean = statuses.filter(
    (s) => s && s.isAvailable && !s.needsVerification && Number.isFinite(s.latencyMs) && s.latencyMs < 99999
  );
  const score = (s: MirrorStatus) => s.latencyMs - (isRezkaOpenFn?.(s.url) ? 2 : 0);
  return clean.slice().sort((a, b) => {
    const diff = score(a) - score(b);
    return diff !== 0 ? diff : a.latencyMs - b.latencyMs;
  });
}

export class RezkaProvider implements IProvider {
  public id = 'hdrezka';
  public name = 'HDRezka Provider';
  public version = '0.34.3';

  private knownUpcomingIds = new Set<string>();
  private knownUpcomingKeys = new Set<string>();
  private translatorCollapsUrlCache = new Map<string, string>();
  private translatorRouteCache = new Map<
    string,
    {
      kind: 'kinogo' | 'collaps' | 'lordfilm-shiza' | 'lordfilm-balancer' | 'rezka-balancer';
      url: string;
      pageUrl?: string;
      mirrorLabel: string;
      translatorId?: number;
      translatorName?: string;
    }
  >();
  private releaseDateLookupCache = new Map<string, { value: ReleaseDateLookupResult; ts: number }>();
  private releaseDateLookupInFlight = new Map<string, Promise<ReleaseDateLookupResult>>();
  private seriesScheduleCache = new Map<string, { value: SeriesScheduleResult | null; ts: number }>();
  private seriesScheduleInFlight = new Map<string, Promise<SeriesScheduleResult | null>>();

  private registerUpcomingItems(items: Array<Pick<MediaItem, 'id' | 'url' | 'title' | 'year'>>): void {
    for (const item of items) {
      if (!item) continue;
      if (item.id) this.knownUpcomingIds.add(item.id);
      if (item.url) this.knownUpcomingIds.add(item.url);
      const key = normalizeUpcomingMatchKey(item.title, item.year);
      if (key) this.knownUpcomingKeys.add(key);
    }
  }

  public static readonly ANILIBERTY_GENRE_IDS: Record<string, number> = {
    action: 14,
    adventures: 27,
    comedy: 1,
    detective: 25,
    drama: 8,
    erotica: 23,
    fantasy: 29,
    fiction: 22,
    historical: 26,
    horror: 13,
    melodrama: 11,
    musical: 19,
    sport: 12,
    thriller: 6,
  };

  public static readonly KINOBASE_GENRE_SLUGS: Record<string, string> = {
    action: 'action',
    adventures: 'adventure',
    animation: 'animation',
    biographical: 'biography',
    comedy: 'comedy',
    crime: 'crime',
    detective: 'detective',
    documentary: 'documental',
    drama: 'drama',
    family: 'family',
    fantasy: 'fantasy',
    fiction: 'sci-fi',
    historical: 'history',
    horror: 'horror',
    melodrama: 'melodrama',
    musical: 'musical',
    sport: 'sport',
    thriller: 'thriller',
    war: 'war',
    western: 'western',
  };

  public static readonly KINOGO_GENRE_SLUGS: Record<string, string> = {
    action: 'action',
    adventures: 'adventures',
    animation: 'cartoons',
    biographical: 'biographical',
    comedy: 'comedy',
    crime: 'crime',
    detective: 'detective',
    documentary: 'documentary',
    drama: 'drama',
    family: 'family',
    fantasy: 'fantasy',
    fiction: 'fiction',
    historical: 'historical',
    horror: 'horror',
    melodrama: 'melodrama',
    musical: 'musical',
    sport: 'sport',
    thriller: 'thriller',
    war: 'military',
    western: 'western',
  };

  public static readonly KINOGO_BIZ_GENRE_SLUGS: Record<string, string> = {
    action: 'boevik',
    adventures: 'prikluchenia',
    animation: 'multfilmy',
    biographical: 'biografia',
    comedy: 'komedia',
    crime: 'kriminal',
    detective: 'detektiv',
    documentary: 'dokumentalnye',
    drama: 'drama',
    family: 'family',
    fantasy: 'fentezi',
    fiction: 'fantastika',
    historical: 'istoricheskie',
    horror: 'uzhasy',
    melodrama: 'melodrama',
    musical: 'muzikl',
    sport: 'sport',
    thriller: 'triller',
    war: 'voennye',
    western: 'vestern',
  };

  private static resolveGenreLabel(genreId: string): string {
    return GENRES.find((g) => g.id === genreId)?.title || genreId;
  }

  private static stampGenre(items: MediaItem[], genreId: string): MediaItem[] {
    const label = RezkaProvider.resolveGenreLabel(genreId);
    return items.map((it) => {
      const existing = Array.isArray(it.genres) ? it.genres : [];
      const alreadyHas = existing.some((g) => normalizeGenreToId(g) === genreId);
      return alreadyHas ? it : { ...it, genres: [...existing, label] };
    });
  }

  private activeMirror: string;
  private mirrors: string[];
  private timeoutMs: number;
  private mediaCache: Map<string, Partial<MediaItem>> = new Map();
  private mediaUrlCache: Map<string, string> = new Map();
  private upcomingDetailsCache: Map<string, MediaDetails> = new Map();
  private kpIdCache: Map<string, string> = new Map();
  private animeSeasonMap: Map<string, Map<number, { anilibertyId?: string; yummyId?: string; anime365Id?: string }>> = new Map();
  private animeMirrorLinkCache: Map<string, { yummyId?: string; anilibertyId?: string; anime365Id?: string }> = new Map();
  private detailsCache: Map<string, { ts: number; data: MediaDetails }> = new Map();
  private inFlightDetails: Map<string, Promise<MediaDetails>> = new Map();
  private streamCache: Map<string, { ts: number; data: StreamData }> = new Map();
  private inFlightStreams: Map<string, Promise<StreamData>> = new Map();
  private hlsMasterCache: Map<string, { ts: number; streams: VideoQualityStream[] }> = new Map();
  private inFlightCollaps: Map<string, Promise<CollapsParsedData | null>> = new Map();
  private catalogCache: Map<string, { ts: number; data: SearchResult }> = new Map();
  private inFlightCatalog: Map<string, Promise<SearchResult>> = new Map();
  private upcomingCache: { ts: number; data: SearchResult } | null = null;
  private moverStreamCache: Map<string, { ts: number; streams: VideoQualityStream[]; title?: string }> = new Map();
  private homeSectionsCache: { mirror: string; ts: number; data: any } | null = null;
  private inFlightHomeSections: { mirror: string; promise: Promise<any> } | null = null;
  private inFlightFindMirrors: Promise<{ added: string[]; all: string[] }> | null = null;
  private prefetchQueue: Array<{ key: string; urlOrId: string; meta?: Partial<MediaItem> }> = [];
  private activePrefetches = 0;
  private collapsPlayerCache: Map<string, { ts: number; data: CollapsParsedData | null }> = new Map();
  private collapsEmbedUrlCache: Map<string, string> = new Map();
  private collapsHostBlockedUntil: Map<string, number> = new Map();
  private collapsWorkingOriginCache: Map<string, string> = new Map();
  private preferredCollapsHost: string | null = null;
  private kinobasePlayerCache: Map<
    string,
    {
      ts: number;
      file: any;
      subtitle?: string;
      trailerUrl?: string;
      balancerSrc?: string;
      kpId?: string;
    }
  > = new Map();
  private kinogoPlayerCache: Map<
    string,
    {
      ts: number;
      embedUrl: string;
      playerType?: 'cinemar' | 'hdvb';
      hdvbKey?: string;
      translators: Translator[];
      seasons?: Season[];
      itemDataMap: Map<string, string>;
    }
  > = new Map();
  private lordfilmUrlCache: Map<string, { ts: number; url: string | null }> = new Map();
  private lordfilmPlayerCache: Map<
    string,
    {
      ts: number;
      pageUrl: string;
      balancerSrc?: string;
      shizaEmbedUrl?: string;
      translators: Translator[];
      seasons?: Season[];
      isCamRipOnly?: boolean;
      hasCleanStream?: boolean;
      degraded?: boolean;
      pageYear?: number;
      pageCountry?: string;
    }
  > = new Map();
  private shizaTreeCache: Map<
    string,
    {
      ts: number;
      embedUrl: string;
      marks: string[];
      translators: Translator[];
      seasons?: Season[];
      itemFileMap: Map<string, string>;
    }
  > = new Map();

  constructor(activeMirror = 'https://rezka.ag', mirrors = DEFAULT_MIRRORS, timeoutMs = 25000) {
    this.mirrors = [...mirrors].filter((m) => !isBadMirrorUrl(m));
    if (!activeMirror || isBadMirrorUrl(activeMirror)) {
      activeMirror = this.mirrors[0] || 'https://rezka.ag';
    }
    this.activeMirror = activeMirror;
    this.timeoutMs = timeoutMs;
  }

  private isAntiBot(html: string): boolean {
    if (!html) return false;
    return (
      html.includes('anubis_challenge') ||
      html.includes('anubis_version') ||
      html.includes('anubis_base_prefix') ||
      html.includes('anubis.techaro.lol') ||
      html.includes('techaro.lol') ||
      html.includes('/.within.website/x/cmd/anubis/') ||
      html.includes("Making sure you're not a bot") ||
      html.includes('Making sure you&#39;re not a bot') ||
      html.includes('Проверяем, что вы не бот') ||
      html.includes('cf-browser-verification') ||
      html.includes('challenge-running') ||
      html.includes('Attention Required! | Cloudflare') ||
      html.includes('<title>Just a moment...</title>') ||
      html.includes('cf-turnstile') ||
      html.includes('challenges.cloudflare.com') ||
      html.includes('__cf_chl_opt') ||
      html.includes('_cf_chl_tk') ||
      html.includes('Checking if the site connection is secure') ||
      html.includes('Enable JavaScript and cookies to continue') ||
      html.includes('ddos-guard') ||
      html.includes('check.ddos-guard.net') ||
      html.includes('Checking your browser before accessing') ||
      html.includes('smartcaptcha') ||
      html.includes('b-antibot') ||
      html.includes('within.website') ||
      html.includes('Время сессии истекло') ||
      html.includes('#captcha_image') ||
      html.includes('id="captcha_image"') ||
      (html.includes('<title>Проверка</title>') && html.includes('g-recaptcha'))
    );
  }

  public getActiveMirror(): string {
    return this.activeMirror;
  }

  public setActiveMirror(mirror: string): void {
    const normalized = mirror.replace(/\/$/, '');
    if (normalized !== this.activeMirror) {
      this.activeMirror = normalized;
      this.homeSectionsCache = null;
      this.inFlightHomeSections = null;
      this.catalogCache.clear();
      this.inFlightCatalog.clear();
      this.detailsCache.clear();
      this.streamCache.clear();
      this.inFlightStreams.clear();
      this.hlsMasterCache.clear();
      this.inFlightCollaps.clear();
    }
  }

  private extractCanonicalMediaId(urlOrId: string): string {
    if (!urlOrId) return urlOrId;
    const hdsMatch = urlOrId.match(/hdstudio\.org\/.*\/(\d+-\d+-\d+-\d+)/i);
    if (hdsMatch?.[1]) return `hdstudio-${hdsMatch[1]}`;
    if (/^hdstudio-/i.test(urlOrId)) return urlOrId;
    return urlOrId.split('/').pop()?.split('-')[0] || urlOrId;
  }

  public getCachedDetails(urlOrId: string): MediaDetails | null {
    if (!urlOrId) return null;
    const now = Date.now();
    const ttlMs = 15 * 60 * 1000;
    const normId = this.extractCanonicalMediaId(urlOrId);
    for (const key of [urlOrId, normId]) {
      const hit = key ? this.detailsCache.get(key) : undefined;
      if (hit && now - hit.ts < ttlMs && !hit.data.antiBot) {
        return hit.data;
      }
    }
    return null;
  }

  private storeDetailsCache(urlOrId: string, details: MediaDetails): void {
    if (!details || details.antiBot) return;
    if (this.detailsCache.size >= 160) {
      const oldestKey = this.detailsCache.keys().next().value;
      if (oldestKey) this.detailsCache.delete(oldestKey);
    }
    const entry = { ts: Date.now(), data: details };
    const normId = this.extractCanonicalMediaId(urlOrId);
    if (urlOrId) this.detailsCache.set(urlOrId, entry);
    if (normId) this.detailsCache.set(normId, entry);
    if (details.id) this.detailsCache.set(details.id, entry);
    if (details.url) this.detailsCache.set(details.url, entry);
  }

  /**
   * Low-priority background prefetcher for movie/series details & player sources.
   * Deduplicates against detailsCache and inFlightDetails and caps concurrency so UI stays snappy.
   */
  public prefetchDetails(items: Array<Partial<MediaItem>>, maxConcurrency = 3): void {
    if (!Array.isArray(items) || items.length === 0) return;
    for (const raw of items) {
      const urlOrId = (raw?.url || raw?.id || '').trim();
      if (!urlOrId) continue;
      const normId = this.extractCanonicalMediaId(urlOrId);
      if (this.getCachedDetails(urlOrId)) continue;
      if (this.inFlightDetails.has(urlOrId) || this.inFlightDetails.has(normId)) continue;
      if (this.prefetchQueue.some((q) => q.key === normId || q.urlOrId === urlOrId)) continue;
      if (this.prefetchQueue.length >= 24) break;
      this.prefetchQueue.push({ key: normId, urlOrId, meta: raw });
    }
    this.drainPrefetchQueue(maxConcurrency);
  }

  private drainPrefetchQueue(maxConcurrency = 3): void {
    while (this.activePrefetches < maxConcurrency && this.prefetchQueue.length > 0) {
      const next = this.prefetchQueue.shift();
      if (!next) break;
      if (this.getCachedDetails(next.urlOrId) || this.inFlightDetails.has(next.urlOrId)) {
        continue;
      }
      this.activePrefetches++;
      this.getDetails(next.urlOrId, next.meta)
        .catch(() => {})
        .finally(() => {
          this.activePrefetches = Math.max(0, this.activePrefetches - 1);
          this.drainPrefetchQueue(maxConcurrency);
        });
    }
  }

  public getMirrors(): string[] {
    return [...this.mirrors];
  }

  public setMirrors(mirrors: string[]): void {
    this.mirrors = [...mirrors];
  }

  private getHeaders(referer?: string): Record<string, string> {
    return {
      'User-Agent': BROWSER_USER_AGENT,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
      ...(referer ? { 'X-Requested-With': 'XMLHttpRequest' } : {}),
      'Referer': referer || this.activeMirror,
    };
  }

  private async fetchHtml(url: string, retries = 2, timeoutOverrideMs?: number): Promise<string> {
    let lastError: any;
    const reqTimeout = timeoutOverrideMs ?? this.timeoutMs;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await appFetch(url, {
          headers: this.getHeaders(),
          signal: createTimeoutSignal(reqTimeout),
        });

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        }

        const html = await res.text();
        return html;
      } catch (err: any) {
        lastError = err;
        if (attempt < retries) {
          await new Promise(r => setTimeout(r, 600));
        }
      }
    }
    throw new Error(`Failed to fetch ${url}: ${lastError?.message}`);
  }

  private getMirrorProbe(cleanUrl: string): { url: string; isJsonApi: boolean } {
    const lower = cleanUrl.toLowerCase();
    if (this.isAniLiberty(lower)) {
      return { url: `${cleanUrl}/api/v1/anime/releases/latest?limit=1`, isJsonApi: true };
    }
    if (lower.includes('api.yani.tv')) {
      return { url: `${cleanUrl}/anime?limit=1`, isJsonApi: true };
    }
    if (this.isAnime365(lower)) {
      return { url: `${cleanUrl}/api/series?limit=1`, isJsonApi: true };
    }
    if (this.isAnimeVost(lower)) {
      return { url: `${cleanUrl}/v1/last?page=1&quantity=1`, isJsonApi: true };
    }
    if (this.isMoverUz(lower)) {
      return { url: `${cleanUrl}/video/cinema`, isJsonApi: false };
    }
    return { url: cleanUrl, isJsonApi: false };
  }

  private hasRealStructuralCards(cleanUrl: string, text: string): boolean {
    if (this.isMoverUz(cleanUrl)) {
      return (
        text.includes('video-item') &&
        /\/watch\/[A-Za-z0-9_-]+/.test(text) &&
        this.parseMoverUzItems(text, 'films').length > 0
      );
    }
    if (this.isHdStudio(cleanUrl)) {
      return text.includes('item-box') && this.parseHdStudioItems(text).length > 0;
    }
    if (this.isKinogo(cleanUrl)) {
      return (
        (text.includes('shortStory') || text.includes('shortstory')) &&
        this.parseKinogoItems(text, 'films', cleanUrl).length > 0
      );
    }
    if (this.isKinobase(cleanUrl)) {
      return /(?:\/film\/|\/serial\/|class=["'][^"']*\bitem\b)/i.test(text);
    }
    if (this.isAnimeGo(cleanUrl) || this.isUaKino(cleanUrl)) {
      return /(?:animes-list-item|anime-grid-lazy|movie-item|short-item|deck-item|\/anime\/|\/films\/|\/seriesss\/)/i.test(text);
    }
    return text.includes('b-content__inline_item') || text.includes('b-post__title');
  }

  private hasOperationalMirrorCards(cleanUrl: string, text: string): boolean {
    if (text.length <= 4000) return true;
    return this.hasRealStructuralCards(cleanUrl, text);
  }

  public async checkMirrors(mirrorsToCheck?: string[], probeTimeoutOverrideMs?: number): Promise<MirrorStatus[]> {
    const list = mirrorsToCheck && mirrorsToCheck.length > 0 ? mirrorsToCheck : this.mirrors;
    const probeTimeoutMs = probeTimeoutOverrideMs ?? Math.min(Math.max(this.timeoutMs, 3500), 5000);
    const checkOne = async (mirror: string): Promise<MirrorStatus> => {
      const cleanUrl = mirror.replace(/\/$/, '');
      if (isBadMirrorUrl(cleanUrl)) {
        return {
          url: cleanUrl,
          isAvailable: false,
          latencyMs: 99999,
          lastChecked: Date.now(),
          needsVerification: false,
        };
      }

      const probe = this.getMirrorProbe(cleanUrl);
      const rootT0 = Date.now();
      try {
        const headers = probe.isJsonApi
          ? { ...this.getHeaders(cleanUrl), Accept: 'application/json' }
          : this.getHeaders(cleanUrl);
        const rootRes = await appFetch(probe.url, {
          headers,
          signal: createTimeoutSignal(probeTimeoutMs),
        });
        const text = await rootRes.text();
        // Measure full response time (including body transfer) so stalled mirrors never report low ping
        const latency = Date.now() - rootT0;

        const finalUrlRaw = unwrapCapacitorProxyUrl(rootRes.url || '');
        let finalOrigin = cleanUrl;
        let redirectedToCheck = false;
        if (finalUrlRaw) {
          try {
            const parsedFinal = new URL(finalUrlRaw);
            finalOrigin = parsedFinal.origin;
            if (parsedFinal.hostname === 'localhost' && !cleanUrl.includes('localhost')) {
              return {
                url: cleanUrl,
                isAvailable: false,
                latencyMs: 99999,
                lastChecked: Date.now(),
                needsVerification: false,
              };
            }
            if (isBadMirrorUrl(parsedFinal.origin)) {
              return {
                url: cleanUrl,
                isAvailable: false,
                latencyMs: 99999,
                lastChecked: Date.now(),
                needsVerification: false,
              };
            }
            redirectedToCheck =
              /\/check(?:[/?#]|$)/i.test(parsedFinal.pathname) ||
              /\/cdn-cgi\/challenge/i.test(parsedFinal.pathname);
          } catch {}
        }

        const isBlocked = redirectedToCheck || this.isAntiBot(text);
        const isChallengeStatus =
          isBlocked &&
          (rootRes.status === 401 || rootRes.status === 403 || rootRes.status === 429 || rootRes.status === 503);

        if (probe.isJsonApi) {
          let hasApiPayload = false;
          if (rootRes.ok && !isBlocked && text.length > 2) {
            try {
              const parsed = JSON.parse(text);
              if (Array.isArray(parsed)) {
                hasApiPayload = parsed.length > 0;
              } else if (parsed && typeof parsed === 'object' && !parsed.error) {
                const listPayload = Array.isArray(parsed.data)
                  ? parsed.data
                  : Array.isArray(parsed.response)
                    ? parsed.response
                    : null;
                hasApiPayload = listPayload ? listPayload.length > 0 : Boolean(parsed.id || parsed.anime_id);
              }
            } catch {
              hasApiPayload = false;
            }
          }
          const isAvail = hasApiPayload || ((rootRes.ok || isChallengeStatus) && isBlocked && text.length > 200);
          return {
            url: cleanUrl,
            isAvailable: isAvail,
            latencyMs: isAvail ? latency : 99999,
            lastChecked: Date.now(),
            needsVerification: isAvail && isBlocked && !hasApiPayload,
          };
        }

        const lowerText = text.toLowerCase();
        const hasRezkaContent =
          text.includes('b-content') ||
          text.includes('b-post') ||
          text.includes('b-top') ||
          text.includes('kinobase') ||
          text.includes('Кинобейс') ||
          text.includes('kinovod') ||
          text.includes('Киновод') ||
          text.includes('hdstudio') ||
          text.includes('item-box') ||
          text.includes('pgs-sinfo_list') ||
          text.includes('shortStory') ||
          text.includes('shortstory') ||
          text.includes('shortstoryHeader') ||
          text.includes('kinogo') ||
          text.includes('video-item') ||
          lowerText.includes('mover.uz') ||
          text.includes('YummyAnime') ||
          text.includes('anime_id') ||
          lowerText.includes('animego') ||
          lowerText.includes('uakino');
        const hasCards = hasRezkaContent && this.hasOperationalMirrorCards(finalOrigin, text);
        const hasRealCards = hasRezkaContent && this.hasRealStructuralCards(finalOrigin, text);
        const isBroken = isBrokenMirrorHtml(text, hasRealCards);
        const isFakeLogin = text.includes('Вход на HDrezka') || (text.includes('card-face') && !hasRezkaContent);
        const isLiveRezka = ((hasRezkaContent && hasCards && !isBroken) || isBlocked) && !isFakeLogin;
        const isLiveSite = isLiveRezka && text.length > 200;
        const isAvail = (rootRes.ok || isChallengeStatus) && isLiveSite;
        return {
          url: cleanUrl,
          isAvailable: isAvail,
          latencyMs: isAvail ? latency : 99999,
          lastChecked: Date.now(),
          needsVerification: isAvail && isBlocked,
        };
      } catch {
        return {
          url: cleanUrl,
          isAvailable: false,
          latencyMs: 99999,
          lastChecked: Date.now(),
          needsVerification: false,
        };
      }
    };

    const results: MirrorStatus[] = [];
    for (let i = 0; i < list.length; i += 6) {
      const batch = list.slice(i, i + 6);
      const batchStatuses = await Promise.all(batch.map(checkOne));
      results.push(...batchStatuses);
    }
    return results;
  }

  public async selectBestMirror(): Promise<string> {
    if (isBadMirrorUrl(this.activeMirror)) {
      this.activeMirror = this.mirrors[0] || 'https://rezka.ag';
    }

    const statuses = await this.checkMirrors();
    const isRezkaOpen = (url: string) =>
      !this.isKinobase(url) && !this.isKinogo(url) && !this.isHdStudio(url) && !this.isMoverUz(url) && !this.isAnimeMirror(url);
    const mainStatuses = statuses.filter((s) => !this.isAnimeMirror(s.url));
    const clean = sortWorkingMirrorsByLatency(mainStatuses, isRezkaOpen);
    if (clean.length > 0) {
      this.setActiveMirror(clean[0].url);
      return this.activeMirror;
    }

    const available = mainStatuses
      .filter((s) => s.isAvailable)
      .sort((a, b) => {
        if (a.needsVerification !== b.needsVerification) {
          return a.needsVerification ? 1 : -1;
        }
        return a.latencyMs - b.latencyMs;
      });
    if (available.length > 0) {
      this.setActiveMirror(available[0].url);
      return this.activeMirror;
    }

    return this.activeMirror;
  }

  /** Remove protected (anti-bot), broken, and unreachable mirrors when >= 1 working mirror responds; always activate the lowest-ping working mirror. */
  public async pruneProtectedMirrors(mirrorsToCheck?: string[]): Promise<string> {
    const targetList =
      mirrorsToCheck && mirrorsToCheck.length > 0
        ? mirrorsToCheck.map((m) => m.replace(/\/$/, ''))
        : [...this.mirrors];
    const statuses = await this.checkMirrors(targetList);
    const isRezkaOpen = (url: string) =>
      !this.isKinobase(url) && !this.isKinogo(url) && !this.isHdStudio(url) && !this.isMoverUz(url) && !this.isAnimeMirror(url);
    const mainStatuses = statuses.filter((s) => !this.isAnimeMirror(s.url));
    const clean = sortWorkingMirrorsByLatency(mainStatuses, isRezkaOpen);

    if (clean.length > 0) {
      this.mirrors = clean.map((s) => s.url);
      this.setActiveMirror(clean[0].url);
      return this.activeMirror;
    }

    // Keep reachable protected mirrors only when zero open mirrors respond; drop dead timeouts
    const reachable = mainStatuses.filter((s) => s.isAvailable).sort((a, b) => a.latencyMs - b.latencyMs);
    if (reachable.length > 0) {
      this.mirrors = reachable.map((s) => s.url);
      if (!this.mirrors.includes(this.activeMirror)) {
        this.setActiveMirror(reachable[0].url);
      }
    }
    return this.activeMirror;
  }

  public async findOnlineMirrors(): Promise<{ added: string[]; all: string[] }> {
    if (this.inFlightFindMirrors) {
      return await this.inFlightFindMirrors;
    }
    const run = this.findOnlineMirrorsUncached().finally(() => {
      if (this.inFlightFindMirrors === run) {
        this.inFlightFindMirrors = null;
      }
    });
    this.inFlightFindMirrors = run;
    return await run;
  }

  private async findOnlineMirrorsUncached(): Promise<{ added: string[]; all: string[] }> {
    const candidateUrls = new Set<string>([...OPEN_MIRROR_SEEDS, ...HDREZKA_MIRRORS, ...RETIRED_MIRRORS]);

    const sources = [
      'https://raw.githubusercontent.com/MrIkso/hdrezka-fetcher/master/mirror.txt',
      'https://raw.githubusercontent.com/thecapibara/RDX-TV/main/src/services/api.ts',
      'https://raw.githubusercontent.com/thecapibara/RDX/main/src/services/api.ts',
      'https://t.me/s/HDRezkaPC',
    ];

    // Fetch curated remote mirror lists & community sources concurrently with bounded timeout
    await Promise.allSettled([
      ...REMOTE_MIRROR_LIST_URLS.map(async (src) => {
        const res = await appFetch(src, { signal: createTimeoutSignal(4500) });
        if (!res.ok) return;
        const data = await res.json();
        for (const m of Array.isArray(data?.mirrors) ? data.mirrors : []) {
          try {
            const u = new URL(String(m));
            if (u.protocol === 'http:' || u.protocol === 'https:') candidateUrls.add(u.origin);
          } catch {}
        }
      }),
      ...sources.map(async (src) => {
        try {
          const res = await appFetch(src, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) HDRezka-Desktop' },
            signal: createTimeoutSignal(4500),
          });
          if (res.ok) {
            const text = await res.text();
            const matches = text.match(/https?:\/\/[a-zA-Z0-9.-]*(rezka|hdrezka|kinobase|kinovod|kinogo|hdstudio)[a-zA-Z0-9.-]*/gi) || [];
            for (const m of matches) {
              const clean = m.trim().replace(/\/$/, '');
              if (/^https?:\/\/[a-zA-Z0-9.-]+$/i.test(clean) && !clean.includes('t.me') && !clean.includes('github')) {
                candidateUrls.add(clean);
              }
            }
          }
        } catch {}
      }),
    ]);

    // Test candidates in bounded batches and only accept open, non-bot-gated mirrors
    const verifiedNewMirrors: string[] = [];
    const currentSet = new Set(this.mirrors.map((m) => m.toLowerCase().replace(/\/$/, '')));
    const candidatesList = Array.from(candidateUrls).filter((c) => !isBadMirrorUrl(c) && !currentSet.has(c.toLowerCase()));
    const probeTimeoutMs = Math.min(Math.max(this.timeoutMs, 4500), 5500);

    for (let i = 0; i < candidatesList.length; i += 8) {
      const batch = candidatesList.slice(i, i + 8);
      await Promise.allSettled(
        batch.map(async (url) => {
          try {
            const res = await appFetch(url, {
              headers: this.getHeaders(url),
              signal: createTimeoutSignal(probeTimeoutMs),
            });
            if (!res.ok) return;
            // Follow domain moves: old mirror redirecting to a new domain yields the new origin
            const unwrappedUrl = unwrapCapacitorProxyUrl(res.url || url);
            const final = new URL(unwrappedUrl);
            if (final.hostname === 'localhost' && !url.includes('localhost')) return;
            if (/\/check(?:[/?#]|$)/i.test(final.pathname) || isBadMirrorUrl(final.origin)) return;
            const text = await res.text();
            if (!text || this.isAntiBot(text) || text.includes('Вход на HDrezka')) return;
            const hasSite =
              text.includes('b-content') ||
              text.includes('kinobase') ||
              text.includes('Кинобейс') ||
              text.includes('kinovod') ||
              text.includes('Киновод') ||
              text.includes('hdstudio') ||
              text.includes('item-box') ||
              text.includes('shortStory') ||
              text.includes('shortstory') ||
              text.includes('kinogo');
            const hasCards = hasSite && this.hasOperationalMirrorCards(final.origin, text);
            const hasRealCards = hasSite && this.hasRealStructuralCards(final.origin, text);
            if (hasSite && hasCards && !isBrokenMirrorHtml(text, hasRealCards)) {
              verifiedNewMirrors.push(final.origin);
            }
          } catch {}
        })
      );
    }

    if (verifiedNewMirrors.length > 0) {
      this.mirrors = Array.from(new Set([...this.mirrors, ...verifiedNewMirrors]));
    }

    await this.pruneProtectedMirrors();

    return {
      added: verifiedNewMirrors.filter((u) => this.mirrors.includes(u)),
      all: [...this.mirrors],
    };
  }

  private resolveMediaUrl(raw?: string, baseOrigin?: string): string {
    const s = (raw || '').trim();
    if (!s || /^data:/i.test(s)) return '';
    if (s.startsWith('//')) return `https:${s}`;
    if (/^https?:\/\//i.test(s)) return s;
    const origin = (baseOrigin || this.activeMirror || 'https://rezka.ac').replace(/\/+$/, '');
    return `${origin}${s.startsWith('/') ? '' : '/'}${s}`;
  }

  private pickImageUrl(imgEl: cheerio.Cheerio<any>, baseOrigin?: string): string {
    const src = (imgEl.attr('src') || '').trim();
    const dataSrc = (imgEl.attr('data-src') || imgEl.attr('data-original') || '').trim();
    const raw = src && !/^data:/i.test(src) ? src : dataSrc;
    return this.resolveMediaUrl(raw, baseOrigin);
  }

  private parseItem(element: cheerio.Cheerio<any>, $: cheerio.CheerioAPI, baseOrigin?: string): MediaItem | null {
    const el = $(element);
    const id = el.attr('data-id') || '';
    if (!id) return null;

    const linkEl = el.find('.b-content__inline_item-link a');
    const rawUrl = linkEl.attr('href') || el.attr('data-url') || '';
    const url = this.resolveMediaUrl(rawUrl, baseOrigin) || rawUrl;
    const title = cleanMirrorDisplayTitle(linkEl.text().trim());
    if (!title) return null;

    let itemOrigin = baseOrigin || this.activeMirror;
    if (/^https?:\/\//i.test(url)) {
      try {
        itemOrigin = new URL(url).origin;
      } catch {}
    }

    const imgEl = el.find('.b-content__inline_item-cover img');
    const poster = this.pickImageUrl(imgEl, itemOrigin);

    const catEl = el.find('.cat');
    let type: ContentType = 'films';
    // Prefer URL category path over .cat CSS class (rezka.ac/ai templates reuse "cat series" on film cards)
    if (url.includes('/series/')) type = 'series';
    else if (url.includes('/cartoons/')) type = 'cartoons';
    else if (url.includes('/animation/')) type = 'animation';
    else if (url.includes('/show/')) type = 'shows';
    else if (url.includes('/films/')) type = 'films';
    else if (catEl.hasClass('series')) type = 'series';
    else if (catEl.hasClass('cartoons')) type = 'cartoons';
    else if (catEl.hasClass('animation')) type = 'animation';
    else if (catEl.hasClass('show')) type = 'shows';

    const infoText = el.find('.misc').text().trim() || el.find('.b-content__inline_item-link div').text().trim();
    const badgeText = el.find('.info').text().trim();

    // Extract year, country, genres from infoText "2024, США, Боевики"
    let year: number | undefined;
    let country: string | undefined;
    const genres: string[] = [];

    if (infoText) {
      const parts = infoText.split(',').map(p => p.trim());
      const yearMatch = parts[0]?.match(/\b(19\d{2}|20\d{2})\b/);
      if (yearMatch) year = parseInt(yearMatch[1], 10);
      if (parts.length > 1) country = parts[1];
      if (parts.length > 2) {
        for (let i = 2; i < parts.length; i++) {
          genres.push(parts[i]);
        }
      }
    }

    const ratingEl = el.find('.rating i');
    const rating = ratingEl.length ? parseFloat(ratingEl.text().trim()) : undefined;

    const isAnnounce = /\/announce\//i.test(url);
    if (isAnnounce && type === 'films') {
      const announceHint = `${badgeText} ${infoText}`.toLowerCase();
      if (/мультсериал|мультфильм/i.test(announceHint)) type = 'cartoons';
      else if (/аниме/i.test(announceHint)) type = 'animation';
      else if (/сериал|сезон/i.test(announceHint)) type = 'series';
    }
    const parsedItem: MediaItem = {
      id,
      title,
      url,
      poster,
      year,
      country,
      genres,
      type,
      rating,
      info: badgeText || infoText,
      ...(isAnnounce ? { isUnreleased: true } : {}),
    };
    if (isAnnounce) {
      this.registerUpcomingItems([parsedItem]);
    }
    return parsedItem;
  }

  private async fetchItemsFromPath(path: string): Promise<MediaItem[]> {
    try {
      const url = path.startsWith('http') ? path : `${this.activeMirror}${path}`;
      const html = await this.fetchHtml(url, 0, Math.min(this.timeoutMs, 7000));
      if (this.isAntiBot(html)) return [];
      const $ = cheerio.load(html);
      const items: MediaItem[] = [];
      $('.b-content__inline_item').each((_, el) => {
        const item = this.parseItem($(el), $);
        if (item && !items.some((x) => x.id === item.id)) {
          this.mediaCache.set(item.url, item);
          this.mediaCache.set(item.id, item);
          items.push(item);
        }
      });
      return items;
    } catch {
      return [];
    }
  }

  private async fetchLiveRezkaHomeSections() {
    try {
      // Live HDRezka category searches directly from search endpoint
      const queries = ['лучшие', 'фильмы', 'сериалы', 'новинки', 'мультфильмы'];
      const queryResults = await Promise.allSettled(queries.map((q) => this.searchAdvanced(q, 1)));

      let recommendations: MediaItem[] = [];
      let popular: MediaItem[] = [];
      let newReleases: MediaItem[] = [];
      let topMovies: MediaItem[] = [];
      let topSeries: MediaItem[] = [];
      const allLiveMap = new Map<string, MediaItem>();

      queryResults.forEach((res, idx) => {
        if (res.status === 'fulfilled' && res.value && Array.isArray(res.value.items)) {
          const items = res.value.items;
          items.forEach((it) => {
            if (it.url && !allLiveMap.has(it.url)) {
              allLiveMap.set(it.url, it);
            }
          });
          const q = queries[idx];
          if (q === 'лучшие') {
            recommendations = items.slice(0, 16);
          } else if (q === 'новинки') {
            newReleases = items.slice(0, 16);
            popular = items.slice(0, 16);
          } else if (q === 'сериалы') {
            topSeries = items.slice(0, 16);
          } else if (q === 'фильмы') {
            topMovies = items.slice(0, 16);
          } else if (q === 'мультфильмы' && recommendations.length < 8) {
            recommendations.push(...items.slice(0, 8));
          }
        }
      });

      const allLive = Array.from(allLiveMap.values());
      if (allLive.length === 0) {
        return FALLBACK_HOME_SECTIONS;
      }

      // Pick hero with valid poster and high prominence
      const heroCandidate =
        recommendations.find((i) => i.poster && !i.poster.includes('unsplash')) ||
        popular.find((i) => i.poster && !i.poster.includes('unsplash')) ||
        allLive.find((i) => i.poster && !i.poster.includes('unsplash')) ||
        allLive[0];

      if (recommendations.length === 0) {
        recommendations = allLive.filter((i) => (i.rating || 0) >= 7.0 || i.poster?.includes('static.hdrezka')).slice(0, 16);
      }
      if (popular.length === 0) {
        popular = allLive.slice(0, 16);
      }
      if (newReleases.length === 0) {
        newReleases = allLive.filter((i) => (i.year || 0) >= 2024).slice(0, 16);
      }
      if (topMovies.length === 0) {
        topMovies = allLive.filter((i) => i.type === 'films').slice(0, 16);
      }
      if (topSeries.length === 0) {
        topSeries = allLive.filter((i) => i.type === 'series').slice(0, 16);
      }

      const expected = allLive.filter((i) => (i.year || 0) >= 2025).slice(0, 16);

      return {
        hero: heroCandidate || FALLBACK_HERO,
        popular: popular.length > 0 ? popular : FALLBACK_HOME_SECTIONS.popular,
        newReleases: newReleases.length > 0 ? newReleases : FALLBACK_HOME_SECTIONS.newReleases,
        topMovies: topMovies.length > 0 ? topMovies : FALLBACK_HOME_SECTIONS.topMovies,
        topSeries: topSeries.length > 0 ? topSeries : FALLBACK_HOME_SECTIONS.topSeries,
        recommendations: recommendations.length > 0 ? recommendations : (popular.length > 0 ? popular : FALLBACK_HOME_SECTIONS.recommendations),
        expected: expected.length > 0 ? expected : FALLBACK_HOME_SECTIONS.expected,
      };
    } catch {
      return FALLBACK_HOME_SECTIONS;
    }
  }

  private filterNonCamRipItems(items: MediaItem[]): MediaItem[] {
    const clean = items.filter((item) => !isCamRipText(item.info) && !isCamRipText(item.title));
    return clean.length > 0 ? clean : items;
  }

  private filterCamRipTranslators(translators: Translator[]): Translator[] {
    const noCam = translators.filter((t) => !t.camrip && !isCamRipText(t.name));
    const base = noCam.length > 0 ? noCam : translators;
    const noAd = base.filter((t) => !isAdTranslatorName(t.name));
    return noAd.length > 0 ? noAd : base;
  }

  private isHdStudio(...args: [urlOrMirror?: string]): boolean {
    const raw = args.length > 0 ? args[0] : this.activeMirror;
    const target = (raw || '').toLowerCase();
    if (!target) return false;
    return target.includes('hdstudio.org') || /\/(?:serial|film)\/[^/]+\/\d+-\d+-\d+-\d+/.test(target);
  }

  private isKinobase(...args: [urlOrMirror?: string]): boolean {
    const raw = args.length > 0 ? args[0] : this.activeMirror;
    const target = (raw || '').toLowerCase();
    if (!target || target.includes('hdstudio.org')) return false;
    return (
      target.includes('kinobase.org') ||
      target.includes('kinovod.pro') ||
      target.startsWith('/film/') ||
      (target.startsWith('/serial/') && !/\/\d+-\d+-\d+-\d+/.test(target))
    );
  }

  private getKinobaseOrigin(urlOrMirror?: string): string {
    const target = (urlOrMirror || this.activeMirror || '').toLowerCase();
    if (target.includes('kinovod.pro')) return 'https://kinovod.pro';
    return 'https://kinobase.org';
  }

  private isKinogo(...args: [urlOrMirror?: string]): boolean {
    const raw = args.length > 0 ? args[0] : this.activeMirror;
    const target = (raw || '').toLowerCase();
    return target.includes('kinogo.');
  }

  private isMoverUz(...args: [urlOrMirror?: string]): boolean {
    const raw = args.length > 0 ? args[0] : this.activeMirror;
    const target = (raw || '').toLowerCase();
    if (!target) return false;
    return /(?:^|\/\/)(?:[a-z0-9-]+\.)?mover\.uz(?:\/|$)/i.test(target) || /^mover-[a-z0-9_-]+$/i.test(target);
  }

  private hasWorkingKinobase(): boolean {
    return this.mirrors.some((m) => this.isKinobase(m));
  }

  private isYummyAnime(urlOrMirror?: string): boolean {
    const target = (urlOrMirror || '').toLowerCase();
    return target.includes('api.yani.tv') || target.includes('yummyanime.') || target.includes('yummyani.me');
  }

  private isAniLiberty(urlOrMirror?: string): boolean {
    const target = (urlOrMirror || '').toLowerCase();
    return target.includes('aniliberty.top') || target.includes('anilibria.wtf') || /^aniliberty-\d+$/i.test(target);
  }

  private isAnimeVost(urlOrMirror?: string): boolean {
    const target = (urlOrMirror || '').toLowerCase();
    return target.includes('api.animetop.info') || target.includes('api.animevost.org') || /^animevost-\d+$/i.test(target);
  }

  private isAnime365(urlOrMirror?: string): boolean {
    const target = (urlOrMirror || '').toLowerCase();
    return target.includes('smotret-anime.') || target.includes('anime365.ru') || /^anime365-\d+$/i.test(target);
  }

  private isAnimeGo(urlOrMirror?: string): boolean {
    const target = (urlOrMirror || '').toLowerCase();
    return target.includes('animego.');
  }

  private isUaKino(urlOrMirror?: string): boolean {
    const target = (urlOrMirror || '').toLowerCase();
    return target.includes('uakino.');
  }

  private isAnimeMirror(urlOrMirror?: string): boolean {
    return (
      this.isAniLiberty(urlOrMirror) ||
      this.isAnimeVost(urlOrMirror) ||
      this.isYummyAnime(urlOrMirror) ||
      this.isAnime365(urlOrMirror) ||
      this.isAnimeGo(urlOrMirror) ||
      this.isUaKino(urlOrMirror)
    );
  }

  private static readonly ANILIBERTY_BASES = ['https://aniliberty.top', 'https://anilibria.wtf'];
  private static readonly ANIMEVOST_BASES = ['https://api.animetop.info', 'https://api.animevost.org'];
  private static readonly ANIME365_BASES = ['https://smotret-anime.org', 'https://anime365.ru'];

  private async fetchAniLibertyJson(path: string, timeoutMs = 4500): Promise<{ data: any; origin: string } | null> {
    for (const base of RezkaProvider.ANILIBERTY_BASES) {
      try {
        const res = await appFetch(`${base}${path}`, {
          headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept': 'application/json' },
          signal: createTimeoutSignal(timeoutMs),
        });
        if (!res.ok) continue;
        const data = await res.json();
        if (data) return { data, origin: base };
      } catch {}
    }
    return null;
  }

  private async fetchAnimeVostJson(
    path: string,
    formBody?: Record<string, string>,
    timeoutMs = 4500
  ): Promise<any | null> {
    for (const base of RezkaProvider.ANIMEVOST_BASES) {
      try {
        const res = await appFetch(`${base}${path}`, {
          method: formBody ? 'POST' : 'GET',
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            'Accept': 'application/json',
            ...(formBody ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
          },
          ...(formBody ? { body: new URLSearchParams(formBody).toString() } : {}),
          signal: createTimeoutSignal(timeoutMs),
        });
        if (!res.ok) continue;
        const data = await res.json();
        if (data) return data;
      } catch {}
    }
    return null;
  }

  public parseAniLibertyItems(list: any[], origin = 'https://aniliberty.top'): MediaItem[] {
    if (!Array.isArray(list)) return [];
    const items: MediaItem[] = [];
    const seen = new Set<string>();
    const cleanOrigin = origin.replace(/\/$/, '');
    for (const raw of list) {
      if (!raw || !raw.id) continue;
      const title = String(raw.name?.main || raw.name?.english || '').trim();
      if (!title) continue;
      const id = `aniliberty-${raw.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const rawPoster = raw.poster?.optimized?.src || raw.poster?.src || raw.poster?.preview || '';
      const poster = rawPoster
        ? rawPoster.startsWith('http')
          ? rawPoster
          : `${cleanOrigin}${rawPoster.startsWith('/') ? '' : '/'}${rawPoster}`
        : '';
      const yearNum = Number(raw.year || 0);
      const ratingNum =
        typeof raw.rating === 'number'
          ? raw.rating
          : Number(raw.rating?.average || raw.shikimori?.rating || 0);
      const genres = Array.isArray(raw.genres)
        ? raw.genres.map((g: any) => String(g?.name || g?.title || g || '').trim()).filter(Boolean)
        : undefined;
      const url = `${cleanOrigin}/api/v1/anime/releases/${raw.id}`;
      const item: MediaItem = {
        id,
        title,
        origTitle: raw.name?.english ? String(raw.name.english).trim() : undefined,
        url,
        poster,
        year: yearNum > 1900 ? yearNum : undefined,
        type: 'animation',
        rating: ratingNum > 0 && ratingNum <= 10 ? Math.round(ratingNum * 10) / 10 : undefined,
        genres: genres && genres.length > 0 ? genres : undefined,
        info: `AniLiberty${yearNum > 1900 ? ` · ${yearNum}` : ''}`,
      };
      this.mediaCache.set(url, item);
      this.mediaCache.set(id, item);
      this.mediaUrlCache.set(id, url);
      items.push(item);
    }
    return this.filterNonCamRipItems(items);
  }

  private async searchAniLiberty(query: string): Promise<MediaItem[]> {
    const q = query.trim();
    if (!q) return [];
    const res = await this.fetchAniLibertyJson(`/api/v1/app/search/releases?query=${encodeURIComponent(q)}`, 3800);
    if (!res) return [];
    const list = Array.isArray(res.data) ? res.data : res.data?.data || [];
    return this.parseAniLibertyItems(list, res.origin);
  }

  public parseAnimeVostItems(list: any[]): MediaItem[] {
    if (!Array.isArray(list)) return [];
    const items: MediaItem[] = [];
    const seen = new Set<string>();
    for (const raw of list) {
      if (!raw || !raw.id || !raw.title) continue;
      const id = `animevost-${raw.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const rawTitle = String(raw.title).replace(/\s*\[[^\]]*\]\s*/g, ' ').replace(/\s+/g, ' ').trim();
      const parts = rawTitle.split(/\s+\/\s+/);
      const title = (parts[0] || rawTitle).trim();
      const origTitle = parts[1]?.trim() || undefined;
      if (!title) continue;
      const yearNum = parseInt(String(raw.year || ''), 10) || 0;
      const votes = Number(raw.votes || 0);
      const rawRating = Number(raw.rating || 0);
      // AnimeVost stores sum of 1..5 star ratings; convert to 10-point scale
      const ratingNum = votes > 0 && rawRating > 0 ? Math.min(10, Math.round((rawRating / votes) * 2 * 10) / 10) : 0;
      const genres = raw.genre
        ? String(raw.genre)
            .split(/[,/]/)
            .map((s: string) => s.trim())
            .filter(Boolean)
        : undefined;
      const poster = String(raw.urlImagePreview || '').trim();
      const url = `https://api.animetop.info/v1/info?id=${raw.id}`;
      const item: MediaItem = {
        id,
        title,
        origTitle,
        url,
        poster,
        year: yearNum > 1900 ? yearNum : undefined,
        type: 'animation',
        rating: ratingNum > 0 ? ratingNum : undefined,
        genres: genres && genres.length > 0 ? genres : undefined,
        info: `AnimeVost${yearNum > 1900 ? ` · ${yearNum}` : ''}`,
      };
      this.mediaCache.set(url, item);
      this.mediaCache.set(id, item);
      this.mediaUrlCache.set(id, url);
      items.push(item);
    }
    return this.filterNonCamRipItems(items);
  }

  private async searchAnimeVost(query: string): Promise<MediaItem[]> {
    const q = query.trim();
    if (!q) return [];
    const json = await this.fetchAnimeVostJson('/v1/search', { name: q }, 3800);
    return this.parseAnimeVostItems(json?.data || []);
  }

  private static readonly NON_TITLE_SOURCE_RE =
    /^(?:игра|манга|ранобэ|веб-?манга|визуальная\s+новелла|новелла|оригинал|книга|комикс|музыка|4-?кома|другое|лайт-?новелла|game|manga|novel|light\s+novel|original|other)$/i;

  public extractYummyOrigTitle(raw: any): string | undefined {
    // In api.yani.tv, raw.original is the source material ("Игра", "Манга", "Ранобэ"), NOT the title
    const others: unknown[] = Array.isArray(raw?.other_titles) ? raw.other_titles : [];
    const latin = others.find(
      (t): t is string =>
        typeof t === 'string' &&
        /[a-zA-Z]{3,}/.test(t) &&
        !RezkaProvider.NON_TITLE_SOURCE_RE.test(t.trim())
    );
    if (latin) return latin.trim();
    const fallback = others.find(
      (t): t is string =>
        typeof t === 'string' &&
        t.trim().length >= 3 &&
        !RezkaProvider.NON_TITLE_SOURCE_RE.test(t.trim())
    );
    return fallback ? fallback.trim() : undefined;
  }

  public pickBestAnimeMatch(
    candidates: MediaItem[],
    title?: string,
    origTitle?: string,
    year?: number
  ): MediaItem | null {
    if (!candidates || candidates.length === 0) return null;
    const norm = (s?: string) =>
      (s || '')
        .toLowerCase()
        .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
    const safeOrig =
      origTitle && !RezkaProvider.NON_TITLE_SOURCE_RE.test(origTitle.trim()) ? origTitle : undefined;
    const targets = [norm(title), norm(safeOrig)].filter((t) => t.length >= 2);
    if (targets.length === 0) return null;

    let best: MediaItem | null = null;
    let bestScore = 0;
    for (const c of candidates) {
      if (year && year > 1900 && c.year && c.year > 1900 && Math.abs(c.year - year) >= 2) {
        continue;
      }
      const cNames = [norm(c.title), norm(c.origTitle)].filter(Boolean);
      let score = 0;
      for (const t of targets) {
        const tWords = t.split(' ').filter((w) => w.length >= 2);
        for (const cn of cNames) {
          if (cn === t) {
            score = Math.max(score, 100);
            continue;
          }
          const minLen = Math.min(cn.length, t.length);
          const maxLen = Math.max(cn.length, t.length);
          if (
            minLen >= 4 &&
            minLen / maxLen >= 0.6 &&
            (cn.startsWith(`${t} `) || t.startsWith(`${cn} `))
          ) {
            score = Math.max(score, 78);
            continue;
          }
          if (tWords.length > 0) {
            const cWords = cn.split(' ').filter((w) => w.length >= 2);
            const overlap = tWords.filter((w) => cWords.includes(w)).length;
            const minRequired = tWords.length >= 2 ? 2 : 1;
            const ratio = overlap / Math.max(tWords.length, cWords.length, 1);
            if (overlap >= minRequired && ratio >= 0.65) {
              score = Math.max(score, Math.round(ratio * 85));
            }
          }
        }
      }
      if (score > 0 && year && c.year && Math.abs(c.year - year) <= 1) {
        score += 10;
      }
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return bestScore >= 60 ? best : null;
  }

  private recordAnimeSeasonLink(
    mediaKey: string,
    seasonNum: number,
    link: { anilibertyId?: string; yummyId?: string; anime365Id?: string }
  ): void {
    if (!mediaKey || !Number.isFinite(seasonNum) || seasonNum <= 0) return;
    let map = this.animeSeasonMap.get(mediaKey);
    if (!map) {
      map = new Map();
      this.animeSeasonMap.set(mediaKey, map);
    }
    const prev = map.get(seasonNum) || {};
    map.set(seasonNum, {
      anilibertyId: link.anilibertyId || prev.anilibertyId,
      yummyId: link.yummyId || prev.yummyId,
      anime365Id: link.anime365Id || prev.anime365Id,
    });
  }

  private async fetchAnime365Json(path: string, timeoutMs = 4500): Promise<any | null> {
    for (const base of RezkaProvider.ANIME365_BASES) {
      try {
        const res = await appFetch(`${base}${path}`, {
          headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept': 'application/json' },
          signal: createTimeoutSignal(timeoutMs),
        });
        if (!res.ok) continue;
        const json = await res.json();
        if (json?.data !== undefined) return json.data;
      } catch {
        continue;
      }
    }
    return null;
  }

  public parseAnime365Items(list: any[]): MediaItem[] {
    if (!Array.isArray(list)) return [];
    const items: MediaItem[] = [];
    const seen = new Set<string>();
    for (const raw of list) {
      if (!raw?.id || raw?.isHentai) continue;
      const id = `anime365-${raw.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const title = String(raw.titles?.ru || raw.titles?.romaji || raw.titles?.en || '').trim();
      if (!title) continue;
      const origTitle = String(raw.titles?.romaji || raw.titles?.en || '').trim();
      const yearNum = Number(raw.year || 0);
      const poster = String(raw.posterUrl || raw.posterUrlSmall || '').trim();
      const ratingNum = Number(raw.myAnimeListScore || 0);
      const url = `https://smotret-anime.org/api/series/${raw.id}`;
      const item: MediaItem = {
        id,
        title,
        origTitle: origTitle !== title ? origTitle : undefined,
        url,
        poster,
        year: yearNum > 1900 ? yearNum : undefined,
        type: 'animation',
        rating: ratingNum > 0 ? Math.round(ratingNum * 10) / 10 : undefined,
        info: `Anime365${yearNum > 1900 ? ` · ${yearNum}` : ''}`,
      };
      this.mediaCache.set(url, item);
      this.mediaCache.set(id, item);
      this.mediaUrlCache.set(id, url);
      items.push(item);
    }
    return this.filterNonCamRipItems(items);
  }

  private async searchAnime365(query: string): Promise<MediaItem[]> {
    const q = query.trim();
    if (!q) return [];
    const data = await this.fetchAnime365Json(`/api/series?query=${encodeURIComponent(q)}&limit=10`, 3500);
    return this.parseAnime365Items(Array.isArray(data) ? data : []);
  }

  public async getAnime365Stream(params: {
    mediaId?: string;
    title?: string;
    origTitle?: string;
    year?: number;
    season?: number;
    episode?: number;
    translatorName?: string;
  }): Promise<StreamData | null> {
    try {
      const seasonLink = params.mediaId && params.season
        ? this.animeSeasonMap.get(params.mediaId)?.get(params.season)
        : undefined;
      const cachedLink = params.mediaId ? this.animeMirrorLinkCache.get(params.mediaId) : undefined;
      let seriesId =
        seasonLink?.anime365Id ||
        params.mediaId?.match(/anime365-(\d+)/i)?.[1] ||
        params.mediaId?.match(/\/api\/series\/(\d+)/i)?.[1] ||
        cachedLink?.anime365Id ||
        '';
      if (!seriesId) {
        const safeOrig =
          params.origTitle && !RezkaProvider.NON_TITLE_SOURCE_RE.test(params.origTitle.trim())
            ? params.origTitle
            : undefined;
        const queries = [safeOrig, params.title]
          .filter((q): q is string => Boolean(q && q.trim().length >= 2))
          .map((q) => q.replace(/\s*\(\d{4}\).*$/, '').trim());
        for (const q of queries) {
          const hits = await this.searchAnime365(q);
          const match = this.pickBestAnimeMatch(hits, params.title, safeOrig, params.year);
          if (match) {
            seriesId = match.id.replace(/^anime365-/i, '');
            break;
          }
        }
      }
      if (!seriesId) return null;

      const series = await this.fetchAnime365Json(`/api/series/${seriesId}`, 4500);
      const rawEps: any[] = Array.isArray(series?.episodes) ? series.episodes : [];
      const tvEps = rawEps.filter((e) => e && e.episodeType !== 'preview' && e.episodeType !== 'trailer');
      const pool = tvEps.length > 0 ? tvEps : rawEps;
      if (pool.length === 0) return null;

      const epNum = Math.max(1, params.episode || 1);
      const matchedEp =
        pool.find((e) => Number(e.episodeInt) === epNum) ||
        (epNum === 1 ? pool[0] : undefined);
      if (!matchedEp?.id) return null;

      const epData = await this.fetchAnime365Json(`/api/episodes/${matchedEp.id}`, 4500);
      const translations: any[] = Array.isArray(epData?.translations)
        ? epData.translations.filter((tr: any) => tr?.isActive && tr?.embedUrl)
        : [];
      if (translations.length === 0) return null;

      const normDub = (s?: string) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const targetDub = normDub(params.translatorName);
      let chosen: any = null;
      if (targetDub && !/^(?:озвучка|дубляж|субтитры)/i.test(targetDub)) {
        chosen = translations.find((tr) => {
          const name = normDub(tr.authorsSummary || tr.title);
          return name.length >= 2 && (name.includes(targetDub) || targetDub.includes(name));
        });
      }
      if (!chosen) {
        const rank = (tr: any) => {
          if (tr.type === 'voiceRu') return 4;
          if (tr.type === 'subRu') return 3;
          if (tr.type === 'voiceEn') return 2;
          if (tr.type === 'subEn') return 1;
          return 0;
        };
        chosen = [...translations].sort((a, b) => rank(b) - rank(a))[0];
      }
      if (!chosen?.embedUrl) return null;

      return {
        streams: [],
        subtitles: [],
        embedUrl: String(chosen.embedUrl).trim(),
        embedReferer: 'https://smotret-anime.org/',
        isAlternative: true,
        sourceName: chosen.authorsSummary ? `Anime365 (${chosen.authorsSummary})` : 'Anime365',
      };
    } catch {
      return null;
    }
  }

  public async getAniLibertyStream(params: {
    mediaId?: string;
    title?: string;
    origTitle?: string;
    year?: number;
    season?: number;
    episode?: number;
  }): Promise<StreamData | null> {
    try {
      const seasonLink = params.mediaId && params.season
        ? this.animeSeasonMap.get(params.mediaId)?.get(params.season)
        : undefined;
      const cachedLink = params.mediaId ? this.animeMirrorLinkCache.get(params.mediaId) : undefined;
      let releaseId =
        seasonLink?.anilibertyId ||
        params.mediaId?.match(/aniliberty-(\d+)/i)?.[1] ||
        cachedLink?.anilibertyId ||
        '';
      if (!releaseId) {
        const safeOrig =
          params.origTitle && !RezkaProvider.NON_TITLE_SOURCE_RE.test(params.origTitle.trim())
            ? params.origTitle
            : undefined;
        const queries = [params.title, safeOrig]
          .filter((q): q is string => Boolean(q && q.trim().length >= 2))
          .map((q) => q.replace(/\s*\(\d{4}\).*$/, '').trim());
        for (const q of queries) {
          const hits = await this.searchAniLiberty(q);
          const match = this.pickBestAnimeMatch(hits, params.title, safeOrig, params.year);
          if (match) {
            releaseId = match.id.replace(/^aniliberty-/i, '');
            break;
          }
        }
      }
      if (!releaseId) return null;

      // If caller asked for season > 1 and we don't have a cached season mapping yet, resolve via franchise API
      if (params.season && params.season > 1 && !seasonLink?.anilibertyId) {
        const frRes = await this.fetchAniLibertyJson(`/api/v1/anime/franchises/release/${releaseId}`, 3500);
        const frList: any[] = Array.isArray(frRes?.data?.[0]?.franchise_releases)
          ? frRes.data[0].franchise_releases
          : [];
        const tvReleases = frList
          .filter((r) => r?.release?.id && r.release?.type?.value === 'TV')
          .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
        const targetRel = tvReleases[params.season - 1]?.release;
        if (targetRel?.id) {
          releaseId = String(targetRel.id);
        } else {
          return null;
        }
      }

      const res = await this.fetchAniLibertyJson(`/api/v1/anime/releases/${releaseId}`, 4500);
      const episodes: any[] = res?.data?.episodes || [];
      if (episodes.length === 0) return null;
      const epNum = Math.max(1, params.episode || 1);
      const ep =
        episodes.find((e) => Number(e?.ordinal) === epNum) ||
        episodes[epNum - 1] ||
        (epNum === 1 ? episodes[0] : undefined);
      if (!ep) return null;
      const streams: VideoQualityStream[] = [];
      if (ep.hls_1080) streams.push({ quality: '1080p', hls: ep.hls_1080, mp4: '' });
      if (ep.hls_720) streams.push({ quality: '720p', hls: ep.hls_720, mp4: '' });
      if (ep.hls_480) streams.push({ quality: '480p', hls: ep.hls_480, mp4: '' });
      if (streams.length === 0) return null;
      return {
        streams,
        subtitles: [],
        isAlternative: true,
        sourceName: 'AniLiberty HLS',
      };
    } catch {
      return null;
    }
  }

  public async getAnimeVostStream(params: {
    mediaId?: string;
    title?: string;
    origTitle?: string;
    year?: number;
    episode?: number;
  }): Promise<StreamData | null> {
    try {
      let animeId = params.mediaId?.match(/animevost-(\d+)/i)?.[1] || '';
      if (!animeId) {
        const safeOrig =
          params.origTitle && !RezkaProvider.NON_TITLE_SOURCE_RE.test(params.origTitle.trim())
            ? params.origTitle
            : undefined;
        const queries = [params.title, safeOrig]
          .filter((q): q is string => Boolean(q && q.trim().length >= 2))
          .map((q) => q.replace(/\s*\(\d{4}\).*$/, '').trim());
        for (const q of queries) {
          const hits = await this.searchAnimeVost(q);
          const match = this.pickBestAnimeMatch(hits, params.title, safeOrig, params.year);
          if (match) {
            animeId = match.id.replace(/^animevost-/i, '');
            break;
          }
        }
      }
      if (!animeId) return null;
      const playlist = await this.fetchAnimeVostJson('/v1/playlist', { id: animeId }, 4500);
      if (!Array.isArray(playlist) || playlist.length === 0) return null;
      const epNum = Math.max(1, params.episode || 1);
      const ep =
        playlist.find((e: any) => {
          const m = String(e?.name || '').match(/(\d+)/);
          return m && parseInt(m[1], 10) === epNum;
        }) ||
        playlist[epNum - 1] ||
        (epNum === 1 ? playlist[0] : undefined);
      if (!ep) return null;
      const streams: VideoQualityStream[] = [];
      if (ep.hd) streams.push({ quality: '720p', hls: '', mp4: String(ep.hd) });
      if (ep.std) streams.push({ quality: '480p', hls: '', mp4: String(ep.std) });
      if (streams.length === 0) return null;
      return {
        streams,
        subtitles: [],
        isAlternative: true,
        sourceName: 'AnimeVost MP4',
      };
    } catch {
      return null;
    }
  }

  public decodeKodikLink(raw: string): string | null {
    const clean = String(raw || '').trim();
    if (!clean) return null;
    if (/^(?:https?:)?\/\//i.test(clean) && clean.includes('.m3u8')) {
      return clean.startsWith('//') ? `https:${clean}` : clean;
    }
    const b64Decode = (b64: string): string => {
      if (typeof Buffer !== 'undefined') return Buffer.from(b64, 'base64').toString('utf8');
      if (typeof atob === 'function') return atob(b64);
      return '';
    };
    for (let shift = 0; shift < 26; shift += 1) {
      const unrot = clean.replace(/[a-zA-Z]/g, (c) => {
        const base = c <= 'Z' ? 65 : 97;
        return String.fromCharCode(((c.charCodeAt(0) - base + shift) % 26) + base);
      });
      try {
        const dec = b64Decode(unrot).trim();
        if (dec && (dec.includes('.m3u8') || /^(?:https?:)?\/\//i.test(dec))) {
          return dec.startsWith('//') ? `https:${dec}` : dec;
        }
      } catch {}
    }
    return null;
  }

  public async extractKodikDirectStreams(
    embedUrl: string,
    referer = 'https://yummyani.me/'
  ): Promise<VideoQualityStream[]> {
    if (!/(?:kodik|aniqit)/i.test(embedUrl)) return [];
    try {
      const pageRes = await appFetch(embedUrl, {
        headers: { 'User-Agent': BROWSER_USER_AGENT, 'Referer': referer },
        signal: createTimeoutSignal(5000),
      });
      if (!pageRes.ok) return [];
      const html = await pageRes.text();
      const pick = (name: string) =>
        (html.match(new RegExp(`var\\s+${name}\\s*=\\s*["']([^"']*)["']`)) || [])[1] || '';
      const type = (html.match(/vInfo\.type\s*=\s*['"]([^'"]+)['"]/) || [])[1] || '';
      const hash = (html.match(/vInfo\.hash\s*=\s*['"]([^'"]+)['"]/) || [])[1] || '';
      const id = (html.match(/vInfo\.id\s*=\s*['"]([^'"]+)['"]/) || [])[1] || '';
      const d = pick('domain');
      const dSign = pick('d_sign');
      const pd = pick('pd');
      const pdSign = pick('pd_sign');
      const ref = pick('ref');
      const refSign = pick('ref_sign');
      if (!type || !hash || !id || !dSign || !pdSign) return [];

      const origin = new URL(embedUrl).origin;
      const body = new URLSearchParams({
        d,
        d_sign: dSign,
        pd,
        pd_sign: pdSign,
        ref,
        ref_sign: refSign,
        bad_user: 'false',
        cdn_is_working: 'true',
        type,
        hash,
        id,
      });

      const apiRes = await appFetch(`${origin}/ftor`, {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          'Referer': embedUrl,
          'Origin': origin,
          'X-Requested-With': 'XMLHttpRequest',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        },
        body: body.toString(),
        signal: createTimeoutSignal(5000),
      });
      if (!apiRes.ok) return [];
      const data: any = await apiRes.json();
      const links = data?.links;
      if (!links || typeof links !== 'object') return [];

      const qualities: VideoQualityStream[] = [];
      for (const [q, arr] of Object.entries(links)) {
        const firstSrc = Array.isArray(arr) ? (arr[0] as any)?.src : '';
        const decoded = this.decodeKodikLink(String(firstSrc || ''));
        if (!decoded) continue;
        const label = /^\d+$/.test(q) ? `${q}p` : q;
        const isHls = decoded.includes('.m3u8');
        qualities.push({
          quality: label,
          hls: isHls ? decoded : '',
          mp4: isHls ? '' : decoded,
        });
      }
      return qualities.sort((a, b) => (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0));
    } catch {
      return [];
    }
  }

  public normalizeYummyEmbedUrl(rawUrl: string): string {
    const trimmed = (rawUrl || '').trim();
    if (!trimmed) return '';
    const full = trimmed.startsWith('//')
      ? `https:${trimmed}`
      : trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? trimmed
        : '';
    if (!full) return '';
    try {
      const u = new URL(full);
      if (/(?:^|\.)youtube(?:-nocookie)?\.com$/i.test(u.hostname) && u.pathname.includes('/embed/')) {
        if (!u.searchParams.has('autoplay')) u.searchParams.set('autoplay', '1');
        if (!u.searchParams.has('rel')) u.searchParams.set('rel', '0');
        return u.toString();
      }
      return u.toString();
    } catch {
      return full;
    }
  }

  public isPlayableYummyVideo(v: any): boolean {
    const u = String(v?.iframe_url || '').trim();
    const p = String(v?.data?.player || '').toLowerCase().trim();
    return u.length > 4 && !/iframe(?:cvh|vk)/i.test(u) && p !== 'плеер cvh' && p !== 'плеер vk';
  }

  public rankYummyPlayer(v: any): number {
    const p = String(v?.data?.player || '').toLowerCase();
    const u = String(v?.iframe_url || '').toLowerCase();
    if (p.includes('kodik') || u.includes('kodik') || u.includes('aniqit')) return 5;
    if (p.includes('alloha') || u.includes('alloha')) return 3;
    if (p.includes('aksor') || u.includes('aksor')) return 2;
    if (p.includes('youtube') || u.includes('youtube')) return 1;
    return 0;
  }

  public async getYummyAnimeStream(params: {
    mediaId?: string;
    title?: string;
    origTitle?: string;
    year?: number;
    season?: number;
    episode?: number;
    translatorName?: string;
  }): Promise<StreamData | null> {
    const seasonLink = params.mediaId && params.season
      ? this.animeSeasonMap.get(params.mediaId)?.get(params.season)
      : undefined;
    const cachedLink = params.mediaId ? this.animeMirrorLinkCache.get(params.mediaId) : undefined;
    let animeId =
      seasonLink?.yummyId ||
      params.mediaId?.match(/yani-(\d+)/i)?.[1] ||
      params.mediaId?.match(/api\.yani\.tv\/anime\/(\d+)/i)?.[1] ||
      cachedLink?.yummyId ||
      '';
    if (!animeId) {
      const safeOrig =
        params.origTitle && !RezkaProvider.NON_TITLE_SOURCE_RE.test(params.origTitle.trim())
          ? params.origTitle
          : undefined;
      const queries = [params.title, safeOrig]
        .filter((q): q is string => Boolean(q && q.trim().length >= 2))
        .map((q) => q.replace(/\s*\(\d{4}\).*$/, '').trim());
      for (const q of queries) {
        const hits = await this.searchYummyAnime(q);
        const match = this.pickBestAnimeMatch(hits, params.title, safeOrig, params.year);
        if (match) {
          animeId = match.id.replace(/^yani-/i, '');
          break;
        }
      }
    }
    if (!animeId) return null;

    // Resolve season > 1 via viewing_order if not already mapped in animeSeasonMap
    if (params.season && params.season > 1 && !seasonLink?.yummyId) {
      try {
        const ir = await appFetch(`https://api.yani.tv/anime/${animeId}`, {
          headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept': 'application/json' },
          signal: createTimeoutSignal(3500),
        });
        if (ir.ok) {
          const raw = ((await ir.json()) as any)?.response;
          const tvOrder: any[] = Array.isArray(raw?.viewing_order)
            ? raw.viewing_order.filter((x: any) => x?.anime_id && x?.type?.name === 'Сериал')
            : [];
          if (tvOrder[params.season - 1]?.anime_id) {
            animeId = String(tvOrder[params.season - 1].anime_id);
          }
        }
      } catch {}
    }

    let vids: any[] = [];
    try {
      const vr = await appFetch(`https://api.yani.tv/anime/${animeId}/videos`, {
        headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept': 'application/json' },
        signal: createTimeoutSignal(4500),
      });
      if (vr.ok) {
        const vj: any = await vr.json();
        vids = Array.isArray(vj?.response) ? vj.response : [];
      }
    } catch {
      return null;
    }

    const valid = vids.filter((v) => this.isPlayableYummyVideo(v));
    if (valid.length === 0) {
      try {
        const ir = await appFetch(`https://api.yani.tv/anime/${animeId}`, {
          headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept': 'application/json' },
          signal: createTimeoutSignal(3500),
        });
        if (ir.ok) {
          const raw = ((await ir.json()) as any)?.response;
          if (raw?.anime_status?.alias === 'announcement') {
            throw new Error(
              `Аниме «${raw.title || params.title || 'Аниме'}» ещё не вышло (статус: анонс). Серии появятся после релиза.`
            );
          }
        }
      } catch (err: any) {
        if (err?.message?.includes('анонс')) throw err;
      }
      return null;
    }

    const epNum = Math.max(1, params.episode || 1);
    const epMatched = valid.filter((v) => parseInt(String(v?.number || '1'), 10) === epNum);
    if (epMatched.length === 0 && epNum > 1) return null;
    const pool = epMatched.length > 0 ? epMatched : valid;

    const normDub = (s?: string) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const targetDub = normDub(params.translatorName);
    let dubPool = pool;
    if (targetDub && !/^(?:озвучка\s*\/\s*субтитры|дубляж\s*\/\s*озвучка)$/i.test(targetDub)) {
      const exactDub = pool.filter((v) => normDub(v?.data?.dubbing || v?.data?.player) === targetDub);
      if (exactDub.length > 0) {
        dubPool = exactDub;
      } else {
        const partialDub = pool.filter((v) => {
          const d = normDub(v?.data?.dubbing || v?.data?.player);
          return d.length >= 2 && (d.includes(targetDub) || targetDub.includes(d));
        });
        if (partialDub.length > 0) dubPool = partialDub;
      }
    }

    const sortedDubPool = [...dubPool].sort((a, b) => this.rankYummyPlayer(b) - this.rankYummyPlayer(a));

    for (const cand of sortedDubPool) {
      const embedUrl = this.normalizeYummyEmbedUrl(String(cand?.iframe_url || ''));
      if (!embedUrl) continue;
      if (/(?:kodik|aniqit)/i.test(embedUrl)) {
        const directStreams = await this.extractKodikDirectStreams(embedUrl, 'https://yummyani.me/');
        if (directStreams.length > 0) {
          return {
            streams: directStreams,
            subtitles: [],
            isAlternative: true,
            sourceName: 'Kodik (HD)',
          };
        }
      }
    }

    for (const cand of sortedDubPool) {
      const embedUrl = this.normalizeYummyEmbedUrl(String(cand?.iframe_url || ''));
      if (!embedUrl) continue;
      return {
        streams: [],
        subtitles: [],
        embedUrl,
        embedReferer: 'https://yummyani.me/',
        isAlternative: true,
        sourceName: String(cand?.data?.player || 'YummyAnime').trim(),
      };
    }

    return null;
  }

  public parseYummyAnimeItems(list: any[]): MediaItem[] {
    if (!Array.isArray(list)) return [];
    const items: MediaItem[] = [];
    const seen = new Set<string>();
    for (const raw of list) {
      if (!raw || !raw.anime_id || !raw.title) continue;
      const id = `yani-${raw.anime_id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const rawPoster = raw.poster?.big || raw.poster?.medium || raw.poster?.fullsize || raw.poster?.small || '';
      const poster = rawPoster.startsWith('//') ? `https:${rawPoster}` : rawPoster;
      const ratingNum = Number(raw.rating?.average || raw.rating?.shikimori_rating || raw.rating?.kp_rating || 0);
      const viewsNum = Number(raw.views || 0);
      const yearNum = Number(raw.year || 0);
      const genres = Array.isArray(raw.genres)
        ? raw.genres.map((g: any) => String(g?.title || g?.name || g || '').trim()).filter(Boolean)
        : undefined;
      const url = `https://api.yani.tv/anime/${raw.anime_id}`;
      const item: MediaItem = {
        id,
        title: String(raw.title).trim(),
        origTitle: this.extractYummyOrigTitle(raw),
        url,
        poster,
        year: yearNum > 1900 ? yearNum : undefined,
        type: 'animation',
        rating: ratingNum > 0 ? Math.round(ratingNum * 10) / 10 : undefined,
        views: viewsNum > 0 ? viewsNum : undefined,
        genres: genres && genres.length > 0 ? genres : undefined,
        info: `YummyAnime${yearNum > 1900 ? ` · ${yearNum}` : ''}`,
      };
      this.mediaCache.set(url, item);
      this.mediaCache.set(id, item);
      this.mediaUrlCache.set(id, url);
      items.push(item);
    }
    return this.filterNonCamRipItems(items);
  }

  private async searchYummyAnime(query: string): Promise<MediaItem[]> {
    const q = query.trim();
    if (!q) return [];
    try {
      const res = await appFetch(`https://api.yani.tv/search?q=${encodeURIComponent(q)}&limit=15`, {
        headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept': 'application/json' },
        signal: createTimeoutSignal(3200),
      });
      if (!res.ok) return [];
      const json: any = await res.json();
      return this.parseYummyAnimeItems(json?.response || []);
    } catch {
      return [];
    }
  }

  public parseAnimeGoItems(html: string): MediaItem[] {
    if (!html) return [];
    const $ = cheerio.load(html);
    const items: MediaItem[] = [];
    const seen = new Set<string>();
    $('.ani-grid__item, .animes-grid-item').each((_, el) => {
      const a = $(el).find('a[href*="/anime/"]').first();
      const href = a.attr('href') || '';
      if (!href || !href.includes('/anime/')) return;
      const fullUrl = href.startsWith('http') ? href : `https://animego.me${href.startsWith('/') ? '' : '/'}${href}`;
      const slugId = fullUrl.split('/').pop() || fullUrl;
      const id = `animego-${slugId}`;
      if (seen.has(id)) return;
      seen.add(id);

      const title =
        $(el).find('.card-title, .h5, .ani-grid__item-title').first().text().trim() ||
        a.attr('title')?.trim() ||
        a.text().trim();
      if (!title) return;

      const img = $(el).find('img, [data-original]').first();
      let poster = img.attr('data-original') || img.attr('data-src') || img.attr('src') || '';
      if (poster.startsWith('//')) poster = `https:${poster}`;
      else if (poster && !poster.startsWith('http')) poster = `https://animego.me${poster.startsWith('/') ? '' : '/'}${poster}`;

      const cardText = $(el).text().replace(/\s+/g, ' ').trim();
      const yearMatch = cardText.match(/\b(19\d{2}|20\d{2})\b/);
      const year = yearMatch ? parseInt(yearMatch[1], 10) : undefined;
      const ratingMatch = $(el).find('[class*="rating"], .p-rate-flag__text').first().text().match(/(\d+(?:[.,]\d+)?)/) ||
        cardText.match(/^(\d\.\d)\b/);
      const rating = ratingMatch ? parseFloat(ratingMatch[1].replace(',', '.')) : undefined;

      const item: MediaItem = {
        id,
        title,
        url: fullUrl,
        poster,
        year,
        type: 'animation',
        rating: rating && !Number.isNaN(rating) && rating <= 10 ? rating : undefined,
        info: `AnimeGO${year ? ` · ${year}` : ''}`,
      };
      this.mediaCache.set(fullUrl, item);
      this.mediaCache.set(id, item);
      this.mediaUrlCache.set(id, fullUrl);
      items.push(item);
    });
    return this.filterNonCamRipItems(items);
  }

  private async searchAnimeGo(query: string): Promise<MediaItem[]> {
    const q = query.trim();
    if (!q) return [];
    try {
      const res = await appFetch(`https://animego.me/search/anime?q=${encodeURIComponent(q)}`, {
        headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept-Language': 'ru-RU,ru;q=0.9' },
        signal: createTimeoutSignal(3200),
      });
      if (!res.ok) return [];
      const html = await res.text();
      if (this.isAntiBot(html)) return [];
      return this.parseAnimeGoItems(html);
    } catch {
      return [];
    }
  }

  public parseUaKinoItems(html: string): MediaItem[] {
    if (!html) return [];
    const $ = cheerio.load(html);
    const items: MediaItem[] = [];
    const seen = new Set<string>();
    $('.movie-item').each((_, el) => {
      if ($(el).hasClass('swiper-slide')) return;
      const a = $(el).find('a.movie-title, .movie-img a, a[href]').first();
      const href = a.attr('href') || '';
      if (!href || href.includes('/news/')) return;
      const fullUrl = href.startsWith('http') ? href : `https://uakino.biz${href.startsWith('/') ? '' : '/'}${href}`;
      const idMatch = fullUrl.match(/\/(\d+)-/);
      const id = idMatch ? `uakino-${idMatch[1]}` : `uakino-${fullUrl}`;
      if (seen.has(id)) return;
      seen.add(id);

      const title = $(el).find('a.movie-title').first().text().trim() || a.attr('title')?.trim() || a.text().trim();
      if (!title) return;

      const img = $(el).find('img').first();
      let poster = img.attr('data-src') || img.attr('src') || '';
      if (poster.startsWith('//')) poster = `https:${poster}`;
      else if (poster && !poster.startsWith('http')) poster = `https://uakino.biz${poster.startsWith('/') ? '' : '/'}${poster}`;

      const cardText = $(el).text().replace(/\s+/g, ' ').trim();
      const yearMatch = cardText.match(/\b(19\d{2}|20\d{2})\b/);
      const year = yearMatch ? parseInt(yearMatch[1], 10) : undefined;
      const ratingMatch = cardText.match(/IMDB:\s*(\d+(?:\.\d+)?)/i);
      const rating = ratingMatch ? parseFloat(ratingMatch[1]) : undefined;
      const type: ContentType = fullUrl.includes('/anime')
        ? 'animation'
        : fullUrl.includes('/seri')
          ? 'series'
          : fullUrl.includes('/cartoon')
            ? 'cartoons'
            : 'films';

      const item: MediaItem = {
        id,
        title,
        url: fullUrl,
        poster,
        year,
        type,
        rating: rating && !Number.isNaN(rating) ? rating : undefined,
        info: `UAKino${year ? ` · ${year}` : ''}`,
      };
      this.mediaCache.set(fullUrl, item);
      this.mediaCache.set(id, item);
      this.mediaUrlCache.set(id, fullUrl);
      items.push(item);
    });
    return this.filterNonCamRipItems(items);
  }

  private async searchUaKino(query: string): Promise<MediaItem[]> {
    const q = query.trim();
    if (!q) return [];
    try {
      const res = await appFetch('https://uakino.biz/ua/', {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Referer': 'https://uakino.biz/ua/',
        },
        body: new URLSearchParams({ do: 'search', subaction: 'search', story: q }).toString(),
        signal: createTimeoutSignal(3200),
      });
      if (!res.ok) return [];
      const html = await res.text();
      if (this.isAntiBot(html)) return [];
      return this.parseUaKinoItems(html);
    } catch {
      return [];
    }
  }

  private async searchAnimeMirrors(query: string): Promise<MediaItem[]> {
    const [libRes, vostRes, yaniRes, goRes, uaRes] = await Promise.allSettled([
      this.searchAniLiberty(query),
      this.searchAnimeVost(query),
      this.searchYummyAnime(query),
      this.searchAnimeGo(query),
      this.searchUaKino(query),
    ]);
    const combined: MediaItem[] = [
      ...(libRes.status === 'fulfilled' ? libRes.value : []),
      ...(vostRes.status === 'fulfilled' ? vostRes.value : []),
      ...(yaniRes.status === 'fulfilled' ? yaniRes.value : []),
      ...(goRes.status === 'fulfilled' ? goRes.value : []),
      ...(uaRes.status === 'fulfilled' ? uaRes.value : []),
    ];
    return this.dedupeMediaItems(combined);
  }

  private dedupeMediaItems(items: MediaItem[]): MediaItem[] {
    const out: MediaItem[] = [];
    const byKey = new Map<string, MediaItem>();
    for (const item of items) {
      const normTitle = item.title.toLowerCase().replace(/[^a-zа-яёіїє0-9]/gi, '');
      const key = `${normTitle}:${item.year || ''}:${item.url}`;
      const titleYearKey = item.year ? `${normTitle}:${item.year}` : '';
      const existing = byKey.get(key) || (titleYearKey ? byKey.get(titleYearKey) : undefined);
      if (existing) {
        if (!existing.views && item.views) existing.views = item.views;
        if (!existing.rating && item.rating) existing.rating = item.rating;
        if (item.genres && item.genres.length > 0) {
          existing.genres = Array.from(new Set([...(existing.genres || []), ...item.genres]));
        }
        continue;
      }
      byKey.set(key, item);
      if (titleYearKey) byKey.set(titleYearKey, item);
      out.push(item);
    }
    return out;
  }

  private async getAnimeMirrorCatalog(filter: CatalogFilter): Promise<SearchResult | null> {
    try {
      const offset = Math.max(0, (filter.page - 1) * 24);
      const sort = filter.sort === 'popular' || filter.sort === 'rating' ? 'top' : filter.sort === 'watching' ? 'views' : 'year';
      const libSort =
        filter.sort === 'popular' || filter.sort === 'rating'
          ? 'RATING_DESC'
          : 'FRESH_AT_DESC';
      const normalizedGenre = filter.genre ? normalizeGenreToId(filter.genre) || filter.genre.toLowerCase() : undefined;
      const isSpecificGenre = Boolean(normalizedGenre && normalizedGenre !== 'animation');
      const libGenreId = isSpecificGenre && normalizedGenre ? RezkaProvider.ANILIBERTY_GENRE_IDS[normalizedGenre] : undefined;
      const libGenreParam = libGenreId ? `&f[genres]=${libGenreId}` : '';

      const [libRes, vostRes, yaniRes, uaRes] = await Promise.allSettled([
        (async () => {
          const res = await this.fetchAniLibertyJson(
            `/api/v1/anime/catalog/releases?limit=16&page=${filter.page}${libGenreParam}&f[sorting]=${libSort}`,
            4000
          );
          if (!res) return [];
          const list = Array.isArray(res.data) ? res.data : res.data?.data || [];
          const parsed = this.parseAniLibertyItems(list, res.origin);
          return libGenreId && normalizedGenre ? RezkaProvider.stampGenre(parsed, normalizedGenre) : parsed;
        })(),
        (async () => {
          const json = await this.fetchAnimeVostJson(`/v1/last?page=${filter.page}&quantity=16`, undefined, 4000);
          return this.parseAnimeVostItems(json?.data || []);
        })(),
        (async () => {
          const r = await appFetch(`https://api.yani.tv/anime?limit=16&offset=${offset}&sort=${sort}`, {
            headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept': 'application/json' },
            signal: createTimeoutSignal(4000),
          });
          if (!r.ok) return [];
          const j: any = await r.json();
          return this.parseYummyAnimeItems(j?.response || []);
        })(),
        filter.page === 1 && !isSpecificGenre
          ? (async () => {
              const r = await appFetch('https://uakino.biz/animeukr/', {
                headers: { 'User-Agent': BROWSER_USER_AGENT },
                signal: createTimeoutSignal(3500),
              });
              if (!r.ok) return [];
              return this.parseUaKinoItems(await r.text());
            })()
          : Promise.resolve([]),
      ]);
      const libItems = libRes.status === 'fulfilled' ? libRes.value : [];
      let items = this.dedupeMediaItems([
        ...libItems,
        ...(vostRes.status === 'fulfilled' ? vostRes.value : []),
        ...(yaniRes.status === 'fulfilled' ? yaniRes.value : []),
        ...(uaRes.status === 'fulfilled' ? uaRes.value : []),
      ]);
      if (isSpecificGenre && normalizedGenre) {
        const filtered = items.filter((it) =>
          (it.genres || []).some((g) => normalizeGenreToId(g) === normalizedGenre)
        );
        if (filtered.length > 0) {
          return { items: filtered, page: filter.page, hasMore: libItems.length >= 16 || filtered.length >= 8 };
        }
        // Let getCatalog fall through to Kinogo /anime/ genre-filtered route when anime APIs have no match
        return null;
      }
      if (items.length > 0) {
        return { items, page: filter.page, hasMore: items.length >= 16 };
      }
      if (isSpecificGenre) return null;
      const goRes = await appFetch(`https://animego.me/anime${filter.page > 1 ? `?page=${filter.page}` : ''}`, {
        headers: { 'User-Agent': BROWSER_USER_AGENT },
        signal: createTimeoutSignal(4000),
      });
      if (goRes.ok) {
        const goItems = this.parseAnimeGoItems(await goRes.text());
        if (goItems.length > 0) return { items: goItems, page: filter.page, hasMore: true };
      }
      return null;
    } catch {
      return null;
    }
  }

  private async getAnimeMirrorDetails(urlOrId: string, meta?: Partial<MediaItem>): Promise<MediaDetails | null> {
    const target = meta?.url || urlOrId;
    try {
      // AniLiberty / AniLibria JSON API details (direct 1080p HLS, no captcha)
      if (this.isAniLiberty(target) || this.isAniLiberty(urlOrId)) {
        const idMatch = target.match(/\/releases\/(\d+)/) || urlOrId.match(/aniliberty-(\d+)/i);
        const releaseId = idMatch?.[1];
        if (!releaseId) return null;
        const res = await this.fetchAniLibertyJson(`/api/v1/anime/releases/${releaseId}`, 4500);
        const raw = res?.data;
        if (!raw?.name?.main && !raw?.name?.english) return null;
        const origin = res!.origin;
        const rawPoster = raw.poster?.optimized?.src || raw.poster?.src || meta?.poster || '';
        const poster = rawPoster
          ? rawPoster.startsWith('http')
            ? rawPoster
            : `${origin}${rawPoster.startsWith('/') ? '' : '/'}${rawPoster}`
          : '';
        const title = String(raw.name?.main || raw.name?.english).trim();
        const origTitle = String(raw.name?.english || meta?.origTitle || '').trim();
        const year = Number(raw.year || meta?.year || 0);
        const genres = Array.isArray(raw.genres)
          ? raw.genres.map((g: any) => g?.name).filter(Boolean)
          : ['Аниме'];
        const mediaKey = `aniliberty-${releaseId}`;
        const rawEps: any[] = Array.isArray(raw.episodes) ? raw.episodes : [];
        const baseEpisodes = rawEps
          .map((e: any, idx: number) => {
            const epNum = Number(e?.ordinal) || idx + 1;
            return {
              id: epNum,
              episodeId: epNum,
              seasonId: 1,
              title: e?.name ? `${epNum}. ${String(e.name).trim()}` : `Серия ${epNum}`,
            };
          })
          .sort((a, b) => a.episodeId - b.episodeId);

        let seasons: Season[] | undefined = baseEpisodes.length > 0 ? [{ id: 1, title: 'Сезон 1', episodes: baseEpisodes }] : undefined;

        // Fetch full TV franchise seasons from AniLiberty so multi-season anime (e.g. Jujutsu Kaisen S1-S3) show every season
        try {
          const frRes = await this.fetchAniLibertyJson(`/api/v1/anime/franchises/release/${releaseId}`, 3500);
          const frList: any[] = Array.isArray(frRes?.data?.[0]?.franchise_releases)
            ? frRes.data[0].franchise_releases
            : [];
          const tvReleases = frList
            .filter((r) => r?.release?.id && r.release?.type?.value === 'TV')
            .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
            .slice(0, 10);
          if (tvReleases.length > 1) {
            const fetched = await Promise.all(
              tvReleases.map(async (entry, idx) => {
                const sNum = idx + 1;
                const relId = String(entry.release.id);
                this.recordAnimeSeasonLink(mediaKey, sNum, { anilibertyId: relId });
                if (relId === String(releaseId)) {
                  return {
                    id: sNum,
                    title: `Сезон ${sNum}`,
                    episodes: baseEpisodes.map((ep) => ({ ...ep, seasonId: sNum })),
                  };
                }
                const sRes = await this.fetchAniLibertyJson(`/api/v1/anime/releases/${relId}`, 3500);
                const sRawEps: any[] = Array.isArray(sRes?.data?.episodes) ? sRes.data.episodes : [];
                const eps = sRawEps
                  .map((e: any, eIdx: number) => {
                    const epNum = Number(e?.ordinal) || eIdx + 1;
                    return {
                      id: epNum,
                      episodeId: epNum,
                      seasonId: sNum,
                      title: e?.name ? `${epNum}. ${String(e.name).trim()}` : `Серия ${epNum}`,
                    };
                  })
                  .sort((a, b) => a.episodeId - b.episodeId);
                return eps.length > 0 ? { id: sNum, title: `Сезон ${sNum}`, episodes: eps } : null;
              })
            );
            const validSeasons = fetched.filter((s): s is Season => Boolean(s && s.episodes.length > 0));
            if (validSeasons.length > 0) seasons = validSeasons;
          } else {
            this.recordAnimeSeasonLink(mediaKey, 1, { anilibertyId: String(releaseId) });
          }
        } catch {}

        const [kpReviews, criticReviews] = await Promise.all([
          this.fetchKinopoiskReviews(title, year, origTitle, undefined, 'animation'),
          this.fetchCriticReviews(title, year, { ratingRezka: meta?.rating, genres, type: 'animation', origTitle }),
        ]);
        return {
          id: mediaKey,
          title,
          origTitle,
          poster,
          backdrop: poster,
          year,
          country: 'Япония',
          genres,
          type: 'animation',
          ratingRezka: meta?.rating,
          description: String(raw.description || '').replace(/<[^>]+>/g, '').trim(),
          directors: [],
          actors: [],
          translators: [{ id: 1, name: 'AniLibria (1080p)', premium: false }],
          currentTranslatorId: 1,
          seasons,
          similar: [],
          reviews: [...kpReviews, ...criticReviews],
          url: `${origin}/api/v1/anime/releases/${releaseId}`,
          antiBot: false,
        };
      }

      // AnimeVost JSON API details (direct HD MP4, no captcha)
      if (this.isAnimeVost(target) || this.isAnimeVost(urlOrId)) {
        const idMatch = target.match(/[?&]id=(\d+)/) || urlOrId.match(/animevost-(\d+)/i);
        const animeId = idMatch?.[1];
        if (!animeId) return null;
        const [infoJson, playlist] = await Promise.all([
          this.fetchAnimeVostJson('/v1/info', { id: animeId }, 4500),
          this.fetchAnimeVostJson('/v1/playlist', { id: animeId }, 4500),
        ]);
        const raw = Array.isArray(infoJson?.data) ? infoJson.data[0] : infoJson?.data;
        if (!raw && !meta?.title) return null;
        const rawTitle = String(raw?.title || meta?.title || '')
          .replace(/\s*\[[^\]]*\]\s*/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const parts = rawTitle.split(/\s+\/\s+/);
        const title = (parts[0] || rawTitle).trim();
        const origTitle = parts[1]?.trim() || meta?.origTitle || '';
        const year = parseInt(String(raw?.year || meta?.year || ''), 10) || 0;
        const poster = String(raw?.urlImagePreview || meta?.poster || '').trim();
        const genres = raw?.genre
          ? String(raw.genre)
              .split(',')
              .map((g: string) => g.trim())
              .filter(Boolean)
          : ['Аниме'];
        const votes = Number(raw?.votes || 0);
        const rawRating = Number(raw?.rating || 0);
        const ratingRezka =
          votes > 0 && rawRating > 0 ? Math.min(10, Math.round((rawRating / votes) * 2 * 10) / 10) : meta?.rating;
        const episodes = Array.isArray(playlist)
          ? playlist
              .map((e: any, idx: number) => {
                const m = String(e?.name || '').match(/(\d+)/);
                const epNum = m ? parseInt(m[1], 10) : idx + 1;
                return {
                  id: epNum,
                  episodeId: epNum,
                  seasonId: 1,
                  title: String(e?.name || `Серия ${epNum}`).trim(),
                };
              })
              .sort((a, b) => a.episodeId - b.episodeId)
          : [];
        const seasons = episodes.length > 0 ? [{ id: 1, title: 'Сезон 1', episodes }] : undefined;
        const [kpReviews, criticReviews] = await Promise.all([
          this.fetchKinopoiskReviews(title, year, origTitle, undefined, 'animation'),
          this.fetchCriticReviews(title, year, { ratingRezka, genres, type: 'animation', origTitle }),
        ]);
        return {
          id: `animevost-${animeId}`,
          title,
          origTitle,
          poster,
          backdrop: poster,
          year,
          country: 'Япония',
          genres,
          type: 'animation',
          ratingRezka,
          description: String(raw?.description || '').replace(/<[^>]+>/g, '').trim(),
          directors: raw?.director ? [String(raw.director).trim()] : [],
          actors: [],
          translators: [{ id: 1, name: 'AnimeVost (HD)', premium: false }],
          currentTranslatorId: 1,
          seasons,
          similar: [],
          reviews: [...kpReviews, ...criticReviews],
          url: `https://api.animetop.info/v1/info?id=${animeId}`,
          antiBot: false,
        };
      }

      // YummyAnime JSON API details
      if (this.isYummyAnime(target) || /^yani-\d+$/i.test(urlOrId)) {
        const idMatch = target.match(/\/anime\/(\d+)/) || urlOrId.match(/yani-(\d+)/i);
        const animeId = idMatch?.[1];
        if (!animeId) return null;
        const [infoRes, vidRes] = await Promise.all([
          appFetch(`https://api.yani.tv/anime/${animeId}`, {
            headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept': 'application/json' },
            signal: createTimeoutSignal(4500),
          }),
          appFetch(`https://api.yani.tv/anime/${animeId}/videos`, {
            headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept': 'application/json' },
            signal: createTimeoutSignal(4500),
          }).catch(() => null),
        ]);
        if (!infoRes.ok) return null;
        const raw = ((await infoRes.json()) as any)?.response;
        if (!raw?.title) return null;

        const rawPoster = raw.poster?.fullsize || raw.poster?.big || meta?.poster || '';
        const poster = rawPoster.startsWith('//') ? `https:${rawPoster}` : rawPoster;
        const title = String(raw.title).trim();
        const origTitle = this.extractYummyOrigTitle(raw) || String(meta?.origTitle || '').trim();
        const year = Number(raw.year || meta?.year || 0);
        const ratingRezka = Number(raw.rating?.average || raw.rating?.shikimori_rating || 0) || undefined;
        const ratingKp = Number(raw.rating?.kp_rating || 0) || undefined;
        const kpId = raw.remote_ids?.kp_id ? String(raw.remote_ids.kp_id) : undefined;
        const genres = Array.isArray(raw.genres) ? raw.genres.map((g: any) => g?.title).filter(Boolean) : ['Аниме'];

        const mediaKey = `yani-${animeId}`;
        const translators: Translator[] = [];
        const dubBestRank = new Map<string, { name: string; rank: number; isSub: boolean; order: number }>();
        let dubOrder = 0;
        const collectVids = (vids: any[], sNum: number) => {
          const epMap = new Map<number, { id: number; episodeId: number; seasonId: number; title: string }>();
          for (const v of vids) {
            if (this.isPlayableYummyVideo(v)) {
              const dub = String(v?.data?.dubbing || v?.data?.player || 'Озвучка').trim();
              const key = dub.toLowerCase();
              const rank = this.rankYummyPlayer(v);
              const isSub = /(?:субтитр|sub)/i.test(dub);
              if (dub) {
                const prev = dubBestRank.get(key);
                if (!prev) {
                  dubBestRank.set(key, { name: dub, rank, isSub, order: dubOrder++ });
                } else if (rank > prev.rank) {
                  prev.rank = rank;
                }
              }
            }
            const epNum = parseInt(String(v?.number || '0'), 10);
            if (epNum > 0 && !epMap.has(epNum)) {
              epMap.set(epNum, { id: epNum, episodeId: epNum, seasonId: sNum, title: `Серия ${epNum}` });
            }
          }
          return Array.from(epMap.values()).sort((a, b) => a.episodeId - b.episodeId);
        };

        let baseVids: any[] = [];
        if (vidRes?.ok) {
          try {
            const parsed = ((await vidRes.json()) as any)?.response;
            baseVids = Array.isArray(parsed) ? parsed : [];
          } catch {}
        }

        // Load all TV seasons from YummyAnime viewing_order so multi-season anime show every season
        const tvOrder: any[] = Array.isArray(raw.viewing_order)
          ? raw.viewing_order.filter((x: any) => x?.anime_id && x?.type?.name === 'Сериал').slice(0, 10)
          : [];
        let seasons: Season[] | undefined;
        if (tvOrder.length > 1) {
          const fetched = await Promise.all(
            tvOrder.map(async (entry, idx) => {
              const sNum = idx + 1;
              const entryId = String(entry.anime_id);
              this.recordAnimeSeasonLink(mediaKey, sNum, { yummyId: entryId });
              let vids = entryId === String(animeId) ? baseVids : [];
              if (entryId !== String(animeId)) {
                try {
                  const r = await appFetch(`https://api.yani.tv/anime/${entryId}/videos`, {
                    headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept': 'application/json' },
                    signal: createTimeoutSignal(3500),
                  });
                  if (r.ok) {
                    const j = ((await r.json()) as any)?.response;
                    vids = Array.isArray(j) ? j : [];
                  }
                } catch {}
              }
              const eps = collectVids(vids, sNum);
              return eps.length > 0 ? { id: sNum, title: `Сезон ${sNum}`, episodes: eps } : null;
            })
          );
          const validSeasons = fetched.filter((s): s is Season => Boolean(s && s.episodes.length > 0));
          if (validSeasons.length > 0) seasons = validSeasons;
        }
        if (!seasons) {
          this.recordAnimeSeasonLink(mediaKey, 1, { yummyId: String(animeId) });
          const episodes = collectVids(baseVids, 1);
          seasons = episodes.length > 0 ? [{ id: 1, title: 'Сезон 1', episodes }] : undefined;
        }
        const sortedDubs = Array.from(dubBestRank.values()).sort(
          (a, b) => b.rank - a.rank || Number(a.isSub) - Number(b.isSub) || a.order - b.order
        );
        for (const d of sortedDubs) {
          translators.push({ id: translators.length + 1, name: d.name, premium: false });
        }
        if (translators.length === 0) {
          translators.push({ id: 1, name: 'Озвучка / Субтитры', premium: false });
        }

        const [kpReviews, criticReviews] = await Promise.all([
          this.fetchKinopoiskReviews(title, year, origTitle, kpId, 'animation'),
          this.fetchCriticReviews(title, year, { ratingRezka, ratingKp, genres, type: 'animation', origTitle }),
        ]);

        return {
          id: mediaKey,
          title,
          origTitle,
          poster,
          backdrop: poster,
          year,
          country: 'Япония',
          genres,
          type: 'animation',
          ratingRezka: ratingRezka ? Math.round(ratingRezka * 10) / 10 : undefined,
          ratingKp: ratingKp ? Math.round(ratingKp * 10) / 10 : undefined,
          description: String(raw.description || '').replace(/<[^>]+>/g, '').trim(),
          directors: [],
          actors: [],
          translators: this.filterCamRipTranslators(translators),
          currentTranslatorId: translators[0]?.id ?? 1,
          seasons,
          similar: [],
          reviews: [...kpReviews, ...criticReviews],
          url: target,
          antiBot: false,
        };
      }

      // Anime365 (smotret-anime.org) JSON API details
      if (this.isAnime365(target) || this.isAnime365(urlOrId)) {
        const idMatch = target.match(/\/api\/series\/(\d+)/i) || urlOrId.match(/anime365-(\d+)/i);
        const seriesId = idMatch?.[1];
        if (!seriesId) return null;
        const raw = await this.fetchAnime365Json(`/api/series/${seriesId}`, 4500);
        if (!raw) return null;
        const title = String(raw.titles?.ru || raw.titles?.romaji || meta?.title || '').trim();
        if (!title) return null;
        const origTitle = String(raw.titles?.romaji || raw.titles?.en || meta?.origTitle || '').trim();
        const year = Number(raw.year || meta?.year || 0);
        const poster = String(raw.posterUrl || meta?.poster || '').trim();
        const genres = Array.isArray(raw.genres)
          ? raw.genres.map((g: any) => g?.title).filter(Boolean)
          : ['Аниме'];
        const rawEps: any[] = Array.isArray(raw.episodes) ? raw.episodes : [];
        const tvEps = rawEps.filter((e) => e && e.episodeType !== 'preview' && e.episodeType !== 'trailer');
        const episodes = (tvEps.length > 0 ? tvEps : rawEps)
          .map((e: any, idx: number) => {
            const epNum = Number(e?.episodeInt) || idx + 1;
            return {
              id: epNum,
              episodeId: epNum,
              seasonId: 1,
              title: e?.episodeTitle ? `${epNum}. ${String(e.episodeTitle).trim()}` : `Серия ${epNum}`,
            };
          })
          .filter((ep, i, arr) => arr.findIndex((x) => x.episodeId === ep.episodeId) === i)
          .sort((a, b) => a.episodeId - b.episodeId);
        const seasons = episodes.length > 0 ? [{ id: 1, title: 'Сезон 1', episodes }] : undefined;
        const mediaKey = `anime365-${seriesId}`;
        this.recordAnimeSeasonLink(mediaKey, 1, { anime365Id: seriesId });
        const [kpReviews, criticReviews] = await Promise.all([
          this.fetchKinopoiskReviews(title, year, origTitle, undefined, 'animation'),
          this.fetchCriticReviews(title, year, { ratingRezka: Number(raw.myAnimeListScore || 0) || meta?.rating, genres, type: 'animation', origTitle }),
        ]);
        return {
          id: mediaKey,
          title,
          origTitle: origTitle !== title ? origTitle : '',
          poster,
          backdrop: poster,
          year,
          country: 'Япония',
          genres,
          type: 'animation',
          ratingRezka: Number(raw.myAnimeListScore || 0) ? Math.round(Number(raw.myAnimeListScore) * 10) / 10 : meta?.rating,
          description: String(raw.descriptions?.[0]?.value || '').replace(/<[^>]+>/g, '').trim(),
          directors: [],
          actors: [],
          translators: [{ id: 1, name: 'Anime365 (Озвучка / Субтитры)', premium: false }],
          currentTranslatorId: 1,
          seasons,
          similar: [],
          reviews: [...kpReviews, ...criticReviews],
          url: `https://smotret-anime.org/api/series/${seriesId}`,
          antiBot: false,
        };
      }

      // AnimeGO / UAKino HTML details
      const res = await appFetch(target, {
        headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept-Language': 'ru-RU,ru;q=0.9,uk;q=0.8' },
        signal: createTimeoutSignal(4500),
      });
      if (!res.ok) return null;
      const html = await res.text();
      if (this.isAntiBot(html)) return null;
      const $ = cheerio.load(html);
      const title = cleanMirrorDisplayTitle($('h1').first().text().trim() || meta?.title || '');
      if (!title) return null;

      let poster =
        $('.anime-poster img, .film-poster img, .fposter img, meta[property="og:image"]').first().attr('content') ||
        $('.anime-poster img, .film-poster img, .fposter img').first().attr('src') ||
        meta?.poster ||
        '';
      if (poster.startsWith('//')) poster = `https:${poster}`;
      else if (poster && !poster.startsWith('http')) {
        const origin = new URL(target).origin;
        poster = `${origin}${poster.startsWith('/') ? '' : '/'}${poster}`;
      }
      const description =
        $('.description, .full-text, [itemprop="description"]').first().text().trim() ||
        $('meta[name="description"]').attr('content') ||
        '';
      const yearMatch = html.match(/\b(19\d{2}|20\d{2})\b/);
      const year = meta?.year || (yearMatch ? parseInt(yearMatch[1], 10) : 0);
      const [kpReviews, criticReviews] = await Promise.all([
        this.fetchKinopoiskReviews(title, year, meta?.origTitle, html, 'animation'),
        this.fetchCriticReviews(title, year, { ratingRezka: meta?.rating, type: 'animation', origTitle: meta?.origTitle }),
      ]);

      return {
        id: meta?.id || urlOrId,
        title,
        origTitle: meta?.origTitle || '',
        poster,
        backdrop: poster,
        year,
        country: this.isUaKino(target) ? 'Україна / Світ' : 'Япония',
        genres: ['Аниме'],
        type: meta?.type || 'animation',
        ratingRezka: meta?.rating,
        description,
        directors: [],
        actors: [],
        translators: [{ id: 1, name: this.isUaKino(target) ? 'Українська озвучка' : 'Дубляж / Озвучка', premium: false }],
        currentTranslatorId: 1,
        similar: [],
        reviews: [...kpReviews, ...criticReviews],
        url: target,
        antiBot: false,
      };
    } catch {
      return null;
    }
  }

  private getKinogoBaseUrl(urlOrMirror?: string): string {
    if (urlOrMirror && /^https?:\/\//i.test(urlOrMirror)) {
      try {
        const parsed = new URL(urlOrMirror);
        if (/kinogo\./i.test(parsed.hostname)) {
          return parsed.origin;
        }
      } catch {}
    }
    if (this.isKinogo(this.activeMirror)) {
      return this.activeMirror.replace(/\/$/, '');
    }
    const workingKinogo = this.mirrors.find((m) => this.isKinogo(m));
    return workingKinogo ? workingKinogo.replace(/\/$/, '') : 'https://kinogo.film';
  }

  private parseKinobaseItems(html: string, defaultType: ContentType = 'films', origin = 'https://kinobase.org'): MediaItem[] {
    const cleanOrigin = origin.replace(/\/$/, '');
    const $ = cheerio.load(html);
    const items: MediaItem[] = [];
    const seen = new Set<string>();
    $('li.item, div.item').each((_, el) => {
      const linkEl = $(el).find('.title a, .poster a, a').first();
      const href = linkEl.attr('href') || '';
      const rawTitle = $(el).find('.title a').text().trim() || linkEl.attr('title') || linkEl.text().trim();
      if (!href || !rawTitle || !/\/(?:film|serial)\/\d+/.test(href)) return;

      const idMatch = href.match(/\/(?:film|serial)\/(\d+)/);
      const id = idMatch ? idMatch[1] : href;
      if (seen.has(id)) return;
      seen.add(id);

      const fullUrl = href.startsWith('http')
        ? href
        : `${cleanOrigin}${href.startsWith('/') ? '' : '/'}${href}`;
      const img = $(el).find('img').first();
      let poster = img.attr('data-src') || img.attr('src') || '';
      if (poster && !poster.startsWith('http')) {
        poster = `${cleanOrigin}${poster.startsWith('/') ? '' : '/'}${poster}`;
      }

      const title = rawTitle.replace(/\s*\(\d{4}\)\s*$/, '').trim();
      const yearText = $(el).find('.year').text().trim();
      const yMatch = yearText.match(/\b(19\d{2}|20\d{2})\b/) || rawTitle.match(/\b(19\d{2}|20\d{2})\b/);
      const year = yMatch ? parseInt(yMatch[1], 10) : undefined;
      const rText = $(el).find('.rating').first().text().trim();
      const rating = rText ? parseFloat(rText) : undefined;
      const labelText = $(el).find('.label').text().trim();

      let type: ContentType = defaultType;
      if (defaultType !== 'animation' && defaultType !== 'cartoons' && href.includes('/serial/')) type = 'series';
      else if (defaultType === 'films' && href.includes('/film/')) type = 'films';

      const item: MediaItem = {
        id,
        title: title || rawTitle,
        url: fullUrl,
        poster,
        year,
        type,
        rating: rating && !isNaN(rating) ? rating : undefined,
        info: labelText || yearText || undefined,
      };
      this.mediaCache.set(fullUrl, item);
      this.mediaCache.set(href, item);
      this.mediaCache.set(id, item);
      this.mediaUrlCache.set(id, fullUrl);
      items.push(item);
    });
    return this.filterNonCamRipItems(items);
  }

  private async fetchKinobasePage(url: string, timeoutMs = 5000): Promise<{ html: string; cookies: string } | null> {
    try {
      const res = await appFetch(url, {
        headers: { 'User-Agent': BROWSER_USER_AGENT },
        signal: createTimeoutSignal(timeoutMs),
      });
      if (!res.ok) return null;
      const html = await res.text();
      if (!html || this.isAntiBot(html)) return null;
      const setCookies = (res.headers as any).getSetCookie
        ? (res.headers as any).getSetCookie()
        : [res.headers.get('set-cookie')];
      const cookies = (setCookies || [])
        .filter(Boolean)
        .map((c: string) => c.split(';')[0].trim())
        .filter(Boolean)
        .join('; ');
      return { html, cookies };
    } catch {
      return null;
    }
  }

  private async getKinobaseHomeSections(origin?: string) {
    try {
      const base = origin || this.getKinobaseOrigin();
      const [homePage, filmsPage, serialsPage, animPage] = await Promise.all([
        this.fetchKinobasePage(`${base}/`),
        this.fetchKinobasePage(`${base}/films?sort=rating`),
        this.fetchKinobasePage(`${base}/serials`),
        this.fetchKinobasePage(`${base}/animation`),
      ]);

      const homeItems = homePage ? this.parseKinobaseItems(homePage.html, 'films', base) : [];
      const filmsItems = filmsPage ? this.parseKinobaseItems(filmsPage.html, 'films', base) : [];
      const seriesItems = serialsPage ? this.parseKinobaseItems(serialsPage.html, 'series', base) : [];
      const animItems = animPage ? this.parseKinobaseItems(animPage.html, 'animation', base) : [];

      if (homeItems.length === 0 && filmsItems.length === 0 && seriesItems.length === 0) {
        return null;
      }

      const popular = (homeItems.length > 0 ? homeItems : filmsItems).slice(0, 16);
      const newReleasesList = homeItems.filter((i) => (i.year || 0) >= 2024);
      const newReleases = (newReleasesList.length > 0 ? newReleasesList : homeItems.slice(16, 32)).slice(0, 16);
      const topMovies = (filmsItems.length > 0 ? filmsItems : homeItems.filter((i) => i.type === 'films')).slice(0, 16);
      const topSeries = (seriesItems.length > 0 ? seriesItems : homeItems.filter((i) => i.type === 'series')).slice(0, 16);
      const recommendations = [...filmsItems.slice(0, 8), ...animItems.slice(0, 8)];
      const expectedList = homeItems.filter((i) => (i.year || 0) >= 2025);
      const expected = (expectedList.length > 0 ? expectedList : homeItems).slice(0, 16);
      const hero = topMovies[0] || popular[0] || topSeries[0];

      return {
        hero,
        popular,
        newReleases: newReleases.length > 0 ? newReleases : popular,
        topMovies: topMovies.length > 0 ? topMovies : popular,
        topSeries: topSeries.length > 0 ? topSeries : popular,
        recommendations: recommendations.length > 0 ? recommendations : popular,
        expected,
      };
    } catch {
      return null;
    }
  }

  private async getKinobaseCatalog(filter: CatalogFilter, origin?: string): Promise<SearchResult | null> {
    try {
      const base = origin || this.getKinobaseOrigin();
      const routeMap: Record<ContentType, string> = {
        films: '/films',
        series: '/serials',
        cartoons: '/animation',
        animation: '/animation',
        shows: '/tv',
        erotica: '/films',
        upcoming: '/films',
      };
      const baseRoute = routeMap[filter.type] || '/films';
      const normalizedGenre = filter.genre ? normalizeGenreToId(filter.genre) || filter.genre : undefined;
      // Kinobase only supports genre path segments on /films and /serials (not /animation or /tv),
      // and has no working 18+/erotica section (silently returns unfiltered /films). Return null so strict fallback handles it.
      if (filter.type === 'erotica' || normalizedGenre === 'erotica') return null;
      if (
        normalizedGenre &&
        ((baseRoute === '/animation' && normalizedGenre !== 'animation') || baseRoute === '/tv')
      ) {
        return null;
      }
      const kbGenreSlug = normalizedGenre ? RezkaProvider.KINOBASE_GENRE_SLUGS[normalizedGenre] : undefined;
      if (normalizedGenre && !kbGenreSlug) return null;
      // Kinobase filters genres via path segment (/films/horror, /serials/comedy, /films/sci-fi), not query param
      const applyGenrePath =
        Boolean(kbGenreSlug) &&
        !(baseRoute === '/animation' && kbGenreSlug === 'animation') &&
        !(baseRoute === '/tv' && kbGenreSlug === 'tv');
      const fullRoute = applyGenrePath ? `${baseRoute}/${kbGenreSlug}` : baseRoute;

      const params = new URLSearchParams();
      if (filter.sort === 'popular' || filter.sort === 'rating') {
        params.set('sort', 'rating');
      } else if (filter.sort === 'watching') {
        params.set('sort', 'viewed_month');
      }
      if (filter.page > 1) {
        params.set('page', String(filter.page));
      }
      const qs = params.toString();
      const targetUrl = `${base}${fullRoute}${qs ? `?${qs}` : ''}`;
      const page = await this.fetchKinobasePage(targetUrl);
      if (!page) return null;

      let items = this.parseKinobaseItems(page.html, filter.type, base);
      // Kinobase cards don't include genre text in list HTML, so stamp the verified genre segment we requested
      if (normalizedGenre && (applyGenrePath || (baseRoute === '/animation' && kbGenreSlug === 'animation'))) {
        items = RezkaProvider.stampGenre(items, normalizedGenre);
      }
      if (items.length === 0) return null;

      const hasMore = page.html.includes(`page=${filter.page + 1}`) || page.html.includes('pagination');
      return {
        items,
        page: filter.page,
        hasMore,
      };
    } catch {
      return null;
    }
  }

  private async searchKinobase(query: string, origin?: string): Promise<MediaItem[]> {
    const cleanQ = query.trim();
    if (!cleanQ) return [];
    const base = origin || this.getKinobaseOrigin();
    const page = await this.fetchKinobasePage(`${base}/search?query=${encodeURIComponent(cleanQ)}`, 4000);
    if (!page) return [];
    return this.parseKinobaseItems(page.html, 'films', base);
  }

  public parseKinobaseFileString(
    fileStr: string,
    preferredTranslatorId?: number
  ): {
    translators: Translator[];
    streamsByTranslator: Map<number, VideoQualityStream[]>;
    defaultStreams: VideoQualityStream[];
  } {
    const translators: Translator[] = [];
    const translatorIdsByName = new Map<string, number>();
    const streamsByTranslator = new Map<number, VideoQualityStream[]>();

    if (!fileStr || typeof fileStr !== 'string') {
      return { translators, streamsByTranslator, defaultStreams: [] };
    }

    const qualityBlocks = Array.from(fileStr.matchAll(/\[([^\]]+)\]([^[]*)/g));
    for (const block of qualityBlocks) {
      const quality = block[1].trim();
      const body = block[2].replace(/,\s*$/, '').trim();
      if (!quality || !body) continue;

      const variants = body.split(';').map((v) => v.trim()).filter(Boolean);
      for (const variant of variants) {
        const voiceMatch = variant.match(/^\{([^}]+)\}([\s\S]+)$/);
        const voiceName = voiceMatch ? voiceMatch[1].trim() : 'Оригинал / Дубляж';
        const urlsPart = voiceMatch ? voiceMatch[2].trim() : variant;
        const urls = urlsPart
          .split(/\s+or\s+/i)
          .map((u) => u.trim())
          .filter((u) => /^https?:\/\//i.test(u));
        if (urls.length === 0) continue;

        let trId = translatorIdsByName.get(voiceName);
        if (!trId) {
          trId = translators.length + 1;
          translatorIdsByName.set(voiceName, trId);
          translators.push({ id: trId, name: voiceName, premium: false });
        }

        const list = streamsByTranslator.get(trId) || [];
        if (!list.some((s) => s.quality === quality)) {
          list.push({ quality, hls: urls[0], mp4: urls[0] });
          streamsByTranslator.set(trId, list);
        }
      }
    }

    const qualityRank = (q: string) => parseInt(q.replace(/[^\d]/g, ''), 10) || 0;
    for (const [trId, list] of streamsByTranslator.entries()) {
      list.sort((a, b) => qualityRank(b.quality) - qualityRank(a.quality));
      streamsByTranslator.set(trId, list);
    }

    const selectedId =
      (preferredTranslatorId && streamsByTranslator.has(preferredTranslatorId)
        ? preferredTranslatorId
        : translators[0]?.id) || 0;
    const defaultStreams = (selectedId && streamsByTranslator.get(selectedId)) || [];

    return { translators, streamsByTranslator, defaultStreams };
  }

  private parseKinobaseSubtitles(rawSubtitle?: string): SubtitleTrack[] {
    if (!rawSubtitle || typeof rawSubtitle !== 'string') return [];
    const tracks: SubtitleTrack[] = [];
    for (const block of rawSubtitle.matchAll(/\[([^\]]+)\]([^[]*)/g)) {
      const language = block[1].trim();
      const urlsPart = block[2].replace(/,\s*$/, '').trim();
      const firstUrl = urlsPart
        .split(/\s+or\s+/i)
        .map((u) => u.trim())
        .find((u) => /^https?:\/\//i.test(u));
      if (language && firstUrl) {
        tracks.push({ language, url: firstUrl });
      }
    }
    return tracks;
  }

  private parseKinobaseSeriesAndTranslators(
    rawFile: any,
    rawSubtitle?: string
  ): {
    translators: Translator[];
    seasons?: Season[];
    getEpisodeStreams: (
      translatorId?: number,
      seasonId?: number,
      episodeId?: number,
      translatorName?: string,
      strictTranslatorMatch?: boolean
    ) => VideoQualityStream[];
    getEpisodeSubtitles: (seasonId?: number, episodeId?: number) => SubtitleTrack[];
    subtitles: SubtitleTrack[];
  } {
    const subtitles = this.parseKinobaseSubtitles(rawSubtitle);
    let parsed: any = rawFile;
    if (typeof rawFile === 'string') {
      const trimmed = rawFile.trim();
      if (trimmed.startsWith('[') && !/^\[\d+p/i.test(trimmed)) {
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          parsed = rawFile;
        }
      }
    }

    if (typeof parsed === 'string') {
      const movieParsed = this.parseKinobaseFileString(parsed);
      return {
        translators: movieParsed.translators,
        seasons: undefined,
        subtitles,
        getEpisodeSubtitles: () => subtitles,
        getEpisodeStreams: (
          translatorId?: number,
          _seasonId?: number,
          _episodeId?: number,
          translatorName?: string,
          strictTranslatorMatch?: boolean
        ) => {
          if (translatorName) {
            const byName = matchTranslatorByName(movieParsed.translators, translatorName);
            if (byName && movieParsed.streamsByTranslator.has(byName.id)) {
              return movieParsed.streamsByTranslator.get(byName.id)!;
            }
            if (strictTranslatorMatch) return [];
          }
          if (translatorId && movieParsed.streamsByTranslator.has(translatorId)) {
            return movieParsed.streamsByTranslator.get(translatorId)!;
          }
          return movieParsed.defaultStreams;
        },
      };
    }

    if (!Array.isArray(parsed) || parsed.length === 0) {
      return {
        translators: [],
        seasons: undefined,
        subtitles,
        getEpisodeSubtitles: () => subtitles,
        getEpisodeStreams: () => [],
      };
    }

    const seasons: Season[] = [];
    const episodeFiles = new Map<string, string>();
    const episodeSubtitles = new Map<string, SubtitleTrack[]>();
    const hasSeasonFolders = parsed.some((s: any) => Array.isArray(s?.folder));

    if (hasSeasonFolders) {
      parsed.forEach((s: any, sIdx: number) => {
        const seasonTitle = s?.title || `Сезон ${sIdx + 1}`;
        const seasonNumMatch = String(seasonTitle).match(/\d+/);
        const seasonId = seasonNumMatch ? parseInt(seasonNumMatch[0], 10) : sIdx + 1;
        const episodes = Array.isArray(s?.folder)
          ? s.folder.map((ep: any, epIdx: number) => {
              const epTitle = ep?.title || `Серия ${epIdx + 1}`;
              const epId = epIdx + 1;
              const key = `${seasonId}_${epId}`;
              if (ep?.file) episodeFiles.set(key, String(ep.file));
              if (typeof ep?.subtitle === 'string' && ep.subtitle.trim()) {
                const parsedSubs = this.parseKinobaseSubtitles(ep.subtitle);
                if (parsedSubs.length > 0) episodeSubtitles.set(key, parsedSubs);
              }
              return { id: epId, episodeId: epId, seasonId, title: epTitle };
            })
          : [];
        if (episodes.length > 0) {
          seasons.push({ id: seasonId, title: seasonTitle, episodes });
        }
      });
    } else {
      const episodes = parsed.map((ep: any, epIdx: number) => {
        const epId = epIdx + 1;
        const epTitle = ep?.title || `Серия ${epId}`;
        const key = `1_${epId}`;
        if (ep?.file) episodeFiles.set(key, String(ep.file));
        if (typeof ep?.subtitle === 'string' && ep.subtitle.trim()) {
          const parsedSubs = this.parseKinobaseSubtitles(ep.subtitle);
          if (parsedSubs.length > 0) episodeSubtitles.set(key, parsedSubs);
        }
        return { id: epId, episodeId: epId, seasonId: 1, title: epTitle };
      });
      if (episodes.length > 0) {
        seasons.push({ id: 1, title: 'Сезон 1', episodes });
      }
    }

    const allEpisodeFiles = Array.from(episodeFiles.values());
    const sampleFile = allEpisodeFiles[0] || '';
    const unifiedTranslators: Translator[] = [];
    const translatorNameById = new Map<number, string>();
    const seenTrNames = new Set<string>();

    for (const epStr of allEpisodeFiles.slice(0, 5)) {
      const parsedEp = this.parseKinobaseFileString(epStr);
      for (const tr of parsedEp.translators) {
        const key = tr.name.toLowerCase();
        if (!seenTrNames.has(key)) {
          seenTrNames.add(key);
          const nextId = unifiedTranslators.length + 1;
          unifiedTranslators.push({ ...tr, id: nextId });
          translatorNameById.set(nextId, tr.name);
        }
      }
    }

    const allowedUnified = filterAllowedLanguageTranslators(unifiedTranslators);
    return {
      translators: allowedUnified.length > 0 ? allowedUnified : unifiedTranslators,
      seasons: seasons.length > 0 ? seasons : undefined,
      subtitles,
      getEpisodeSubtitles: (seasonId?: number, episodeId?: number) => {
        const targetKey = `${seasonId || seasons[0]?.id || 1}_${episodeId || 1}`;
        const epSubs = episodeSubtitles.get(targetKey);
        return epSubs && epSubs.length > 0 ? epSubs : subtitles;
      },
      getEpisodeStreams: (
        translatorId?: number,
        seasonId?: number,
        episodeId?: number,
        translatorName?: string,
        strictTranslatorMatch?: boolean
      ) => {
        const targetKey = `${seasonId || seasons[0]?.id || 1}_${episodeId || 1}`;
        // If caller requested a specific season & episode and this mirror doesn't have it, return [] so sibling mirrors/Collaps can serve it
        const epFile =
          seasonId && episodeId && episodeFiles.size > 0
            ? episodeFiles.get(targetKey)
            : episodeFiles.get(targetKey) || sampleFile;
        if (!epFile) return [];
        const parsedEp = this.parseKinobaseFileString(epFile);
        const requestedName = translatorName || (translatorId ? translatorNameById.get(translatorId) : undefined);
        if (requestedName) {
          const matchedTr = matchTranslatorByName(parsedEp.translators, requestedName);
          if (matchedTr && parsedEp.streamsByTranslator.has(matchedTr.id)) {
            return parsedEp.streamsByTranslator.get(matchedTr.id)!;
          }
          if (strictTranslatorMatch) return [];
        }
        return this.parseKinobaseFileString(epFile, translatorId).defaultStreams;
      },
    };
  }

  private async extractKinobasePlayerData(
    filmUrl: string,
    preloadedHtml?: string,
    preloadedCookies?: string
  ): Promise<{
    file: any;
    subtitle?: string;
    trailerUrl?: string;
    balancerSrc?: string;
    kpId?: string;
  } | null> {
    const cached = this.kinobasePlayerCache.get(filmUrl);
    if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
      return cached;
    }

    let html = preloadedHtml || '';
    let cookies = preloadedCookies || '';
    if (!html) {
      const page = await this.fetchKinobasePage(filmUrl, 5000);
      if (!page) return null;
      html = page.html;
      cookies = page.cookies;
    }

    const trailerMatch = html.match(/MOVIE_TRAILER\s*=\s*["']([^"']+)["']/i);
    const trailerUrl = trailerMatch ? trailerMatch[1] : undefined;
    const kpMatch = html.match(/kinopoisk\.ru\/(?:film|series)\/(\d+)/i);
    const kpId = kpMatch ? kpMatch[1] : undefined;
    const $ = cheerio.load(html);
    const balancerSrc = $('#tab-options a[href="#online2"]').attr('data-balancer-src') || undefined;

    let file: any = null;
    let subtitle: string | undefined;

    try {
      const inlineVars = $('script')
        .map((_, el) => $(el).html() || '')
        .get()
        .find((s) => s.includes('MOVIE_URL'));
      const hsPathMatch = html.match(/\/static\/js\/hs\.js\?v=\d+/);
      const parsedUrl = new URL(filmUrl);
      const siteOrigin = parsedUrl.origin;
      const siteHost = parsedUrl.hostname;
      if (inlineVars && hsPathMatch) {
        const hsRes = await appFetch(`${siteOrigin}${hsPathMatch[0]}`, {
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            'Referer': filmUrl,
            ...(cookies ? { Cookie: cookies } : {}),
          },
          signal: createTimeoutSignal(4500),
        });
        if (hsRes.ok) {
          const hsCode = await hsRes.text();
          const vmMod = (process as any).getBuiltinModule?.('vm') || (0, eval)('require')('vm');
          let readyFn: (() => void) | null = null;
          const ajaxCalls: any[] = [];
          const fakeEl: any = new Proxy(
            {
              ready: (fn: () => void) => {
                readyFn = fn;
                return fakeEl;
              },
              width: () => 800,
              height: () => 450,
            },
            { get: (t: Record<string | symbol, any>, p) => (p in t ? t[p] : () => fakeEl) }
          );
          const fakeJq: any = (sel: any) => {
            if (typeof sel === 'function') {
              readyFn = sel;
              return fakeEl;
            }
            return fakeEl;
          };
          fakeJq.fn = { jquery: '3.0.0', rating: () => {} };
          fakeJq.extend = Object.assign;
          fakeJq.ajax = (opts: any) => {
            ajaxCalls.push(opts);
          };
          fakeJq.get = () => ({ done: () => {}, fail: () => {}, always: () => {} });
          fakeJq.post = () => ({ done: () => {}, fail: () => {}, always: () => {} });

          let playerConfig: any = null;
          const sandbox: any = {
            document: {
              cookie: cookies,
              getElementsByTagName: () => [{ innerHTML: siteHost, href: siteOrigin }],
              querySelectorAll: () => [{ innerHTML: siteHost, href: siteOrigin }],
              getElementById: () => null,
              querySelector: () => null,
            },
            location: { hostname: siteHost, href: filmUrl, pathname: parsedUrl.pathname },
            screen: { width: 1920, height: 1080 },
            localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
            navigator: { userAgent: BROWSER_USER_AGENT },
            $: fakeJq,
            jQuery: fakeJq,
            Playerjs: function (cfg: any) {
              playerConfig = cfg;
            },
            Uppod: function (cfg: any) {
              playerConfig = cfg;
            },
            atob: (s: string) =>
              typeof Buffer !== 'undefined' ? Buffer.from(s, 'base64').toString('binary') : globalThis.atob(s),
            btoa: (s: string) =>
              typeof Buffer !== 'undefined' ? Buffer.from(s, 'binary').toString('base64') : globalThis.btoa(s),
            setTimeout: () => {},
            Image: function () {},
            PLAYER_TYPE: 'new',
            FILE_TYPE: 'hls',
            ENABLE_HDR: '0',
            CURRENT_USER_ID: 0,
          };
          vmMod.createContext(sandbox);
          vmMod.runInContext('window = globalThis; global = globalThis;', sandbox);
          vmMod.runInContext(inlineVars, sandbox);
          vmMod.runInContext(hsCode, sandbox);
          if (readyFn) (readyFn as () => void)();

          if (ajaxCalls[0]?.url) {
            const u1 =
              siteOrigin +
              ajaxCalls[0].url +
              '?' +
              new URLSearchParams(ajaxCalls[0].data || {}).toString();
            const r1 = await appFetch(u1, {
              headers: {
                'User-Agent': BROWSER_USER_AGENT,
                'Referer': filmUrl,
                ...(cookies ? { Cookie: cookies } : {}),
              },
              signal: createTimeoutSignal(4000),
            });
            if (r1.ok) {
              ajaxCalls[0].success?.(await r1.text());
              if (ajaxCalls[1]?.url) {
                const u2 =
                  siteOrigin +
                  ajaxCalls[1].url +
                  '?' +
                  new URLSearchParams(ajaxCalls[1].data || {}).toString();
                const r2 = await appFetch(u2, {
                  headers: {
                    'User-Agent': BROWSER_USER_AGENT,
                    'Referer': filmUrl,
                    ...(cookies ? { Cookie: cookies } : {}),
                  },
                  signal: createTimeoutSignal(4000),
                });
                if (r2.ok) {
                  ajaxCalls[1].success?.(await r2.text());
                }
              }
            }
          }

          if (playerConfig?.file) {
            file = playerConfig.file;
            subtitle = playerConfig.subtitle;
          }
        }
      }
    } catch (_) {}

    const entry = {
      ts: Date.now(),
      file,
      subtitle,
      trailerUrl,
      balancerSrc,
      kpId,
    };
    this.kinobasePlayerCache.set(filmUrl, entry);
    return entry;
  }

  /**
   * Follows HTTP 3xx redirects manually so Electron `net.fetch` (which may leave `response.url`
   * empty or set to the pre-redirect router host) always resolves the real final CDN origin
   * needed to expand relative HLS variant/segment URIs.
   */
  private async fetchWithResolvedUrl(
    url: string,
    init: RequestInit,
    maxRedirects = 5
  ): Promise<{ res: Response; finalUrl: string }> {
    let currentUrl = url;
    for (let hop = 0; hop < maxRedirects; hop++) {
      const res = await appFetch(currentUrl, { ...init, redirect: 'manual' });
      const loc = res.headers?.get?.('location');
      if (res.status >= 300 && res.status < 400 && loc) {
        try {
          currentUrl = new URL(loc, currentUrl).toString();
          continue;
        } catch {
          return { res, finalUrl: unwrapCapacitorProxyUrl(res.url || currentUrl) };
        }
      }
      if (res.type === 'opaqueredirect' || res.status === 0) {
        const followed = await appFetch(currentUrl, init);
        return { res: followed, finalUrl: unwrapCapacitorProxyUrl(followed.url || currentUrl) };
      }
      const resolved =
        res.url && res.url !== url && res.url !== currentUrl
          ? unwrapCapacitorProxyUrl(res.url)
          : unwrapCapacitorProxyUrl(currentUrl);
      return { res, finalUrl: resolved };
    }
    const fallbackRes = await appFetch(currentUrl, init);
    return { res: fallbackRes, finalUrl: unwrapCapacitorProxyUrl(fallbackRes.url || currentUrl) };
  }

  private async fetchHlsMasterStreams(
    masterUrl: string,
    headers: Record<string, string>,
    fallbackHint?: string,
    options?: { useCollapsEncoding?: boolean }
  ): Promise<VideoQualityStream[]> {
    const hintUpper = String(fallbackHint || '').toUpperCase();
    const urlLower = String(masterUrl || '').toLowerCase();
    const inferredLabel =
      hintUpper.includes('2160') || hintUpper.includes('4K') || /(?:^|[/._-])(?:2160p?|4k)(?:[/._-]|$)/i.test(urlLower)
        ? '2160p'
        : hintUpper.includes('1440') || hintUpper.includes('2K') || /(?:^|[/._-])(?:1440p?|2k)(?:[/._-]|$)/i.test(urlLower)
          ? '1440p'
          : hintUpper.includes('1080') || /(?:^|[/._-])1080p?(?:[/._-]|$)/i.test(urlLower)
            ? '1080p'
            : hintUpper.includes('720') || /(?:^|[/._-])720p?(?:[/._-]|$)/i.test(urlLower)
              ? '720p'
              : hintUpper.includes('480') || /(?:^|[/._-])480p?(?:[/._-]|$)/i.test(urlLower)
                ? '480p'
                : hintUpper.includes('360') || /(?:^|[/._-])360p?(?:[/._-]|$)/i.test(urlLower)
                  ? '360p'
                  : '1080p';

    if (isDirectVideoUrlOrContentType(masterUrl)) {
      return [{ quality: inferredLabel, hls: '', mp4: masterUrl }];
    }

    const cacheKey = `${options?.useCollapsEncoding ? 'c:' : ''}${masterUrl}`;
    const cachedMaster = this.hlsMasterCache.get(cacheKey);
    if (cachedMaster && Date.now() - cachedMaster.ts < 3 * 60 * 1000 && cachedMaster.streams.length > 0) {
      return cachedMaster.streams;
    }

    const candidates = options?.useCollapsEncoding
      ? [encodeCollapsCdnUrl(masterUrl), masterUrl]
      : [masterUrl];
    for (const fetchUrl of candidates) {
      try {
        const { res: m3u8Res, finalUrl } = await this.fetchWithResolvedUrl(fetchUrl, {
          headers,
          signal: createTimeoutSignal(2600),
        });
        if (m3u8Res.ok) {
          const ct = m3u8Res.headers.get('content-type');
          if (isDirectVideoUrlOrContentType(finalUrl, ct)) {
            m3u8Res.body?.cancel?.().catch(() => {});
            const direct: VideoQualityStream[] = [{ quality: inferredLabel, hls: '', mp4: finalUrl }];
            this.hlsMasterCache.set(cacheKey, { ts: Date.now(), streams: direct });
            return direct;
          }
          const playlistText = await m3u8Res.text();
          const effectiveUrl = options?.useCollapsEncoding
            ? restoreCollapsLogicalUrl(masterUrl, finalUrl)
            : finalUrl;
          const parsed = parseHlsMasterVariants(playlistText, effectiveUrl);
          if (parsed.length > 0) {
            if (this.hlsMasterCache.size >= 80) {
              const oldest = this.hlsMasterCache.keys().next().value;
              if (oldest) this.hlsMasterCache.delete(oldest);
            }
            this.hlsMasterCache.set(cacheKey, { ts: Date.now(), streams: parsed });
            return parsed;
          }
        }
      } catch {}
    }

    return [{ quality: inferredLabel, hls: masterUrl, mp4: masterUrl }];
  }

  private async extractBalancerStream(
    balancerSrc: string,
    episode?: number,
    season?: number,
    translatorName?: string,
    strictTranslatorMatch?: boolean,
    parentReferer = 'https://kinobase.org/'
  ): Promise<StreamData | null> {
    try {
      const parsedBalancerUrl = new URL(balancerSrc);
      const movieId = parsedBalancerUrl.searchParams.get('movie_id');
      if (!movieId) return null;

      let eJson: any[] | null = null;
      try {
        const br = await appFetch(balancerSrc, {
          headers: { 'User-Agent': BROWSER_USER_AGENT, 'Referer': parentReferer },
          skipCookies: true,
          signal: createTimeoutSignal(4500),
        });
        if (br.ok) {
          const bh = await br.text();
          const hdrMatch = bh.match(/window\.REQUEST_HEADERS\s*=\s*(\{[^}]+\})/);
          const baseMatch = bh.match(/window\.ENV_BASE_URL\s*=\s*'([^']+)'/);
          if (hdrMatch && baseMatch) {
            const reqHeaders = JSON.parse(hdrMatch[1].replace(/'/g, '"'));
            const baseUrl = baseMatch[1];
            const apiHeaders = {
              ...reqHeaders,
              'X-Has-Token': 'true',
              'X-Parent-Referrer': parentReferer,
              'User-Agent': BROWSER_USER_AGENT,
              'Referer': balancerSrc,
            };
            const er = await appFetch(`${baseUrl}/catalog-api/episodes?content-id=${movieId}`, {
              headers: apiHeaders,
              skipCookies: true,
              signal: createTimeoutSignal(4500),
            });
            if (er.ok) {
              const parsed = await er.json();
              if (Array.isArray(parsed) && parsed.length > 0) eJson = parsed;
            }
          }
        }
      } catch {}

      if (!eJson) {
        const directApiUrl = `${parsedBalancerUrl.origin}/balancer-api/proxy/playlists/catalog-api/episodes?content-id=${movieId}`;
        const er = await appFetch(directApiUrl, {
          headers: { 'User-Agent': BROWSER_USER_AGENT, 'Referer': balancerSrc },
          skipCookies: true,
          signal: createTimeoutSignal(5000),
        });
        if (er.ok) {
          const parsed = await er.json();
          if (Array.isArray(parsed) && parsed.length > 0) eJson = parsed;
        }
      }
      if (!Array.isArray(eJson) || eJson.length === 0) return null;

      const getSeasonNum = (item: any) =>
        Number(item?.seasonNumber ?? item?.season?.order ?? item?.season ?? 0);
      const getEpisodeNum = (item: any) =>
        Number(item?.episodeNumber ?? item?.episode ?? item?.order ?? 0);

      const hasSeasonNumbers = eJson.some((item) => getSeasonNum(item) > 0);
      let targetEp =
        season && episode
          ? eJson.find((item) => getSeasonNum(item) === season && getEpisodeNum(item) === episode)
          : undefined;
      if (!targetEp) {
        // Never silently fall back to S1E1 when a specific season/episode is absent from this balancer
        if (season && episode && hasSeasonNumbers) return null;
        const epIdx = episode && episode > 0 && eJson[episode - 1] ? episode - 1 : 0;
        targetEp = eJson[epIdx];
      }
      const variants: any[] = Array.isArray(targetEp?.episodeVariants) ? targetEp.episodeVariants : [];
      const nonCamVariants = variants.filter(
        (v) =>
          v?.filepath &&
          !isCamRipText(String(v.streamQuality || '')) &&
          !isCamRipText(String(v.title || '')) &&
          !isAdTranslatorName(String(v.title || '')) &&
          isAllowedVoiceoverLanguage({ id: 0, name: String(v.title || '') })
      );
      const nonAdFallback = variants.filter(
        (v) =>
          v?.filepath &&
          !isAdTranslatorName(String(v.title || '')) &&
          isAllowedVoiceoverLanguage({ id: 0, name: String(v.title || '') })
      );
      let pool =
        nonCamVariants.length > 0
          ? nonCamVariants
          : nonAdFallback.length > 0
            ? nonAdFallback
            : [];
      if (pool.length === 0) return null;

      const sourceName = parentReferer.includes('lordfilm.') ? 'Lordfilm CDN' : 'Kinobase Balancer';
      const inferVariantQuality = (q?: string) => {
        const up = String(q || '').toUpperCase();
        if (up.includes('2160') || up.includes('4K')) return '2160p';
        if (up.includes('1440') || up.includes('2K')) return '1440p';
        if (up.includes('480')) return '480p';
        if (up.includes('360')) return '360p';
        return '1080p';
      };
      const fetchVariantMaster = async (variant: any, reqTimeout = 4500) => {
        const fp = String(variant?.filepath || '');
        if (!fp) return null;
        try {
          const { res: mr, finalUrl } = await this.fetchWithResolvedUrl(fp, {
            headers: { 'User-Agent': BROWSER_USER_AGENT, 'Referer': balancerSrc },
            skipCookies: true,
            signal: createTimeoutSignal(reqTimeout),
          } as any);
          if (!mr.ok) return null;
          const ct = mr.headers.get('content-type');
          if (isDirectVideoUrlOrContentType(finalUrl, ct)) {
            mr.body?.cancel?.().catch(() => {});
            return {
              finalM3u8: finalUrl,
              playlistText: '',
              streams: [{ quality: inferVariantQuality(variant?.streamQuality), hls: '', mp4: finalUrl }],
              rawAudioTracks: [] as Array<{ index: number; name: string; lang?: string }>,
            };
          }
          const playlistText = await mr.text();
          const streams = parseHlsMasterVariants(playlistText, finalUrl);
          const rawAudioTracks = parseRawHlsAudioTracks(playlistText);
          return { finalM3u8: finalUrl, playlistText, streams, rawAudioTracks };
        } catch {
          return null;
        }
      };

      if (strictTranslatorMatch && translatorName) {
        const indexedVariants = pool.map((v, idx) => ({ id: idx + 1, name: String(v?.title || '') }));
        const matched = matchTranslatorByName(indexedVariants, translatorName);
        if (matched) {
          pool = pool.filter((_, idx) => {
            const m = matchTranslatorByName([{ id: 1, name: String(pool[idx]?.title || '') }], translatorName);
            return Boolean(m);
          });
        } else {
          // Variant title didn't match directly (e.g. variant is "Оригинал" with 10+ RU/UK/EN #EXT-X-MEDIA:TYPE=AUDIO tracks).
          // Inspect up to 2 candidate multi-audio HLS master playlists in parallel for an exact audio track match.
          const orderedCandidates = [...pool].sort((a, b) => {
            const aRouter = String(a?.filepath || '').includes('/content-router/') ? 1 : 0;
            const bRouter = String(b?.filepath || '').includes('/content-router/') ? 1 : 0;
            if (aRouter !== bRouter) return bRouter - aRouter;
            const aOrig = /оригинал/i.test(String(a?.title || '')) ? 1 : 0;
            const bOrig = /оригинал/i.test(String(b?.title || '')) ? 1 : 0;
            return bOrig - aOrig;
          });
          const probed = await Promise.all(orderedCandidates.slice(0, 2).map((v) => fetchVariantMaster(v, 4000)));
          for (const item of probed) {
            if (!item || item.streams.length === 0 || item.rawAudioTracks.length === 0) continue;
            const matchedAudioIdx = resolveTargetHlsAudioTrackIndex(item.rawAudioTracks, undefined, translatorName);
            if (matchedAudioIdx >= 0) {
              return {
                streams: item.streams,
                subtitles: [],
                audioTrackIndex: matchedAudioIdx,
                isAlternative: true,
                sourceName,
              };
            }
          }
          return null;
        }
        if (pool.length === 0) return null;
      }
      const qRank = (q?: string) => {
        const up = String(q || '').toUpperCase();
        if (up.includes('2160') || up.includes('4K') || up.includes('UHD')) return 5;
        if (up.includes('BDRIP') || up.includes('BLURAY') || up.includes('1080')) return 4;
        if (up.includes('WEB')) return 3;
        if (up.includes('HDRIP')) return 2;
        return 1;
      };
      const requestedOtherLang =
        Boolean(translatorName) && detectTranslatorLanguage({ id: 0, name: translatorName }) === 'other';
      pool.sort((a, b) => {
        if (Boolean(a.hasAdv) !== Boolean(b.hasAdv)) return a.hasAdv ? 1 : -1;
        if (translatorName) {
          const aMatch = matchTranslatorByName([{ id: 1, name: String(a.title || '') }], translatorName) ? 1 : 0;
          const bMatch = matchTranslatorByName([{ id: 1, name: String(b.title || '') }], translatorName) ? 1 : 0;
          if (aMatch !== bMatch) return bMatch - aMatch;
        }
        const aRouter = String(a?.filepath || '').includes('/content-router/') ? 1 : 0;
        const bRouter = String(b?.filepath || '').includes('/content-router/') ? 1 : 0;
        if (aRouter !== bRouter) return bRouter - aRouter;
        if (!requestedOtherLang) {
          const aOther = detectTranslatorLanguage({ id: 0, name: String(a.title || '') }) === 'other' ? 1 : 0;
          const bOther = detectTranslatorLanguage({ id: 0, name: String(b.title || '') }) === 'other' ? 1 : 0;
          if (aOther !== bOther) return aOther - bOther;
        }
        const qrDiff = qRank(b.streamQuality) - qRank(a.streamQuality);
        if (qrDiff !== 0) return qrDiff;
        return 0;
      });
      let finalM3u8 = pool[0]?.filepath || '';
      if (!finalM3u8) return null;

      let streams: VideoQualityStream[] = [];
      let audioTrackIndex: number | undefined;
      let anyVariantResponded = false;
      let bestScore = -1;
      for (const candidate of pool.slice(0, 4)) {
        const masterData = await fetchVariantMaster(candidate, 4500);
        if (!masterData) continue;
        anyVariantResponded = true;
        finalM3u8 = masterData.finalM3u8;
        let candidateAudioIdx: number | undefined;
        if (translatorName && masterData.rawAudioTracks.length > 0) {
          const idx = resolveTargetHlsAudioTrackIndex(masterData.rawAudioTracks, undefined, translatorName);
          if (idx >= 0) {
            candidateAudioIdx = idx;
          } else if (strictTranslatorMatch && parseHlsMasterAudioTracks(masterData.playlistText).length > 0) {
            return null;
          }
        }
        if (masterData.streams.length > 0) {
          const score = getMaxQualityScore(masterData.streams);
          if (score > bestScore) {
            bestScore = score;
            streams = masterData.streams;
            audioTrackIndex = candidateAudioIdx;
          }
          // Stop immediately once we have real FullHD/4K or when strict dub matching is required
          if (strictTranslatorMatch || score >= 1080) {
            break;
          }
        }
      }

      if (streams.length === 0 && !anyVariantResponded) {
        streams = await this.fetchHlsMasterStreams(
          finalM3u8,
          { 'User-Agent': BROWSER_USER_AGENT, 'Referer': balancerSrc },
          String(pool[0]?.streamQuality || '')
        );
      }

      if (streams.length === 0) return null;

      return {
        streams,
        subtitles: [],
        ...(typeof audioTrackIndex === 'number' ? { audioTrackIndex } : {}),
        isAlternative: true,
        sourceName,
      };
    } catch {
      return null;
    }
  }

  private async resolveLordfilmUrl(meta?: Partial<MediaItem>, timeoutMs = 4500): Promise<string | null> {
    const rawTitle = (meta?.title || meta?.origTitle || '').trim();
    const rawQuery = cleanTitleForSearch(rawTitle);
    if (!rawQuery || rawQuery.length < 2) return null;
    const isSeriesLike =
      meta?.type === 'series' ||
      meta?.type === 'animation' ||
      meta?.type === 'shows' ||
      /\bсезон\b/i.test(meta?.title || '');
    const cacheKey = `${rawQuery.toLowerCase()}|${meta?.year || ''}|${isSeriesLike ? 's' : 'm'}`;
    const cached = this.lordfilmUrlCache.get(cacheKey);
    const cacheTtl = cached?.url ? 30 * 60 * 1000 : 60 * 1000;
    if (cached && Date.now() - cached.ts < cacheTtl) {
      return cached.url;
    }

    const norm = (s: string) =>
      cleanTitleForSearch(s)
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/[^a-zа-я0-9]+/gi, ' ')
        .trim();
    const targetNorm = norm(rawQuery);
    const origNorm = meta?.origTitle ? norm(meta.origTitle) : '';
    const targetBaseNoDigit = targetNorm.replace(/\s+\d+$/, '').trim();
    const hasColonTitle = rawTitle.includes(':');
    const targetColonPrefix = hasColonTitle ? norm(rawTitle.split(':')[0]) : '';
    const targetSubtitleTokens = hasColonTitle
      ? norm(rawTitle.split(':').slice(1).join(' '))
          .split(/\s+/)
          .filter((t) => t.length >= 4)
      : [];
    const currentYear = new Date().getFullYear();
    const metaReleaseDate = meta?.releaseDate ? parseReleaseDate(meta.releaseDate) : null;
    const effectiveYear =
      meta?.year && meta.year > 1900
        ? meta.year
        : metaReleaseDate
          ? metaReleaseDate.getFullYear()
          : undefined;
    const requireExactEffectiveYear = Boolean(
      effectiveYear &&
        (effectiveYear > currentYear ||
          meta?.isUnreleased === true ||
          (metaReleaseDate && metaReleaseDate.getTime() > Date.now()))
    );

    const searchCandidates = async (story: string): Promise<string | null> => {
      const res = await appFetch('https://lordfilm.org/index.php?do=search', {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'Referer': 'https://lordfilm.org/',
        },
        body: new URLSearchParams({
          do: 'search',
          subaction: 'search',
          story,
        }).toString(),
        skipCookies: true,
        signal: createTimeoutSignal(timeoutMs),
      });
      if (!res.ok) return null;
      const html = await res.text();
      if (!html || this.isAntiBot(html)) return null;
      const $ = cheerio.load(html);
      const candidates: Array<{ url: string; title: string; year?: number; isSeries: boolean; score: number }> = [];
      const seen = new Set<string>();

      $('a.item__title[href*="lordfilm.org/"], a[href*="lordfilm.org/"]').each((_, el) => {
        const href = ($(el).attr('href') || '').trim();
        if (!/^https?:\/\/lordfilm\.org\/\d+-[^"'#]+\.html$/i.test(href)) return;
        if (seen.has(href)) return;
        const text = $(el).text().trim();
        if (!text) return;
        seen.add(href);

        const card = $(el).closest('.item__desc, .th-item, .item, article');
        const yearText = card.find('.item__year').text().trim();
        const urlYearMatch = href.match(/-(19\d{2}|20\d{2})(?:v\d+)?\.html$/i);
        const textYearMatch = yearText.match(/\b(19\d{2}|20\d{2})\b/);
        const itemYear = textYearMatch
          ? parseInt(textYearMatch[1], 10)
          : urlYearMatch
            ? parseInt(urlYearMatch[1], 10)
            : undefined;
        const itemIsSeries =
          /\/\d+-serial-/i.test(href) || /сезон/i.test(yearText) || /сезон/i.test(text);

        // Strictly reject film/series type mismatch (a series must never resolve to an old movie or vice versa)
        if (isSeriesLike !== itemIsSeries) return;

        // Strictly reject year mismatches (and require exact year for future/unreleased movies and series)
        if (requireExactEffectiveYear) {
          if (!itemYear || itemYear !== effectiveYear) return;
        }
        if (effectiveYear && itemYear) {
          if (!isSeriesLike && Math.abs(itemYear - effectiveYear) > 1) return;
          if (isSeriesLike && (itemYear > effectiveYear + 1 || effectiveYear - itemYear > 15)) return;
        }

        const itemNorm = norm(text);
        const isExactTitle = itemNorm === targetNorm || (Boolean(origNorm) && itemNorm === origNorm);
        // Multi-season year drift (up to 15y) is only valid for exact series title matches, never franchise subtitles
        if (isSeriesLike && effectiveYear && itemYear && !isExactTitle && Math.abs(itemYear - effectiveYear) > 1) {
          return;
        }

        let score = 0;
        if (isExactTitle) {
          score += 100;
        } else if (
          effectiveYear &&
          itemYear === effectiveYear &&
          targetBaseNoDigit.length >= 6 &&
          targetBaseNoDigit !== targetNorm &&
          itemNorm === targetBaseNoDigit
        ) {
          // Same-year reboot listed without trailing sequel digit on Lordfilm (e.g. "Очень страшное кино 6" -> "Очень страшное кино" 2026)
          score += 70;
        } else if (
          effectiveYear &&
          itemYear === effectiveYear &&
          targetColonPrefix.length >= 6 &&
          itemNorm.startsWith(targetColonPrefix + ' ') &&
          targetSubtitleTokens.some((tok) => itemNorm.includes(tok.slice(0, Math.min(tok.length, 5))))
        ) {
          // Same-year franchise subtitle phrasing variance (e.g. "Голодные игры: Рассвет на Жатве" vs "Голодные игры: Рассвет Жатвы")
          score += 65;
        } else if (
          itemNorm.startsWith(targetNorm + ' ') ||
          (origNorm && itemNorm.startsWith(origNorm + ' '))
        ) {
          // Prefix/subtitle match (e.g. "Гарри Поттер" -> "Гарри Поттер и ...") requires confirmed same year
          if (effectiveYear && (!itemYear || itemYear !== effectiveYear)) return;
          score += 45;
        } else if (
          (targetNorm.length >= 4 && itemNorm.includes(targetNorm)) ||
          (origNorm.length >= 4 && itemNorm.includes(origNorm))
        ) {
          if (effectiveYear && (!itemYear || itemYear !== effectiveYear)) return;
          score += 25;
        } else {
          return;
        }

        if (effectiveYear && itemYear) {
          if (itemYear === effectiveYear) score += 40;
          else if (Math.abs(itemYear - effectiveYear) === 1) score += 15;
          else score -= 35;
        }
        if (isSeriesLike === itemIsSeries) score += 20;
        else score -= 15;

        // Avoid spin-offs/mini-episodes unless explicitly requested
        if (/(?:мини|медведи|el camino|путь:|фильм)/i.test(text) && !/(?:мини|медведи|el camino|путь|фильм)/i.test(rawQuery)) {
          score -= 30;
        }

        candidates.push({ url: href, title: text, year: itemYear, isSeries: itemIsSeries, score });
      });

      candidates.sort((a, b) => b.score - a.score);
      return candidates[0] && candidates[0].score >= 30 ? candidates[0].url : null;
    };

    try {
      let best = await searchCandidates(rawQuery);
      // Lordfilm DLE search often returns 0 results on multi-word colon titles ("Апокалипсис Z: Новый мир"); retry colon prefix
      if (!best && hasColonTitle) {
        const colonPrefix = cleanTitleForSearch(rawTitle.split(':')[0]);
        if (colonPrefix.length >= 3 && colonPrefix.toLowerCase() !== rawQuery.toLowerCase()) {
          best = await searchCandidates(colonPrefix);
        }
      }
      if (!best && targetBaseNoDigit.length >= 6 && targetBaseNoDigit !== targetNorm) {
        const noDigitRaw = rawQuery.replace(/\s+\d+$/, '').trim();
        if (noDigitRaw.length >= 6 && noDigitRaw.toLowerCase() !== rawQuery.toLowerCase()) {
          best = await searchCandidates(noDigitRaw);
        }
      }
      this.lordfilmUrlCache.set(cacheKey, { ts: Date.now(), url: best });
      return best;
    } catch {
      this.lordfilmUrlCache.set(cacheKey, { ts: Date.now(), url: null });
      return null;
    }
  }

  private async extractShizaPlayerTree(embedUrl: string, pageUrl: string, timeoutMs = 5000) {
    const cached = this.shizaTreeCache.get(embedUrl);
    if (cached && Date.now() - cached.ts < 15 * 60 * 1000) {
      return cached;
    }
    const reqTimeout = Math.max(timeoutMs, 5500);
    const fetchWithOneRetry = async (url: string, referer: string) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await appFetch(url, {
            headers: { 'User-Agent': BROWSER_USER_AGENT, 'Referer': referer },
            skipCookies: true,
            signal: createTimeoutSignal(reqTimeout),
          });
          if (res.ok) return res;
          if (res.status >= 400 && res.status < 500) return null;
        } catch {}
      }
      return null;
    };
    try {
      const br = await fetchWithOneRetry(embedUrl, pageUrl);
      if (!br) return null;
      const html = await br.text();
      if (!html || this.isAntiBot(html)) return null;

      const fileMatch = html.match(/file\s*:\s*["']([^"']+)["']/);
      if (!fileMatch?.[1]) return null;

      let marks = SHIZA_DEFAULT_MARKS;
      const lcMatch = html.match(/lc\s*:\s*(\{[^}\n]*marks\s*:\s*\[[^\]]+\][^}\n]*\})/);
      if (lcMatch?.[1]) {
        try {
          const parsedLc = JSON.parse(lcMatch[1]);
          if (Array.isArray(parsedLc?.marks) && parsedLc.marks.length > 0) {
            marks = parsedLc.marks.map(String);
          }
        } catch {}
      }

      const listUrl = new URL(fileMatch[1], embedUrl).toString();
      const lr = await fetchWithOneRetry(listUrl, embedUrl);
      if (!lr) return null;
      const listText = await lr.text();
      let tree: any;
      try {
        tree = JSON.parse(listText);
      } catch {
        return null;
      }
      if (!Array.isArray(tree) || tree.length === 0) return null;

      const translatorIdsByName = new Map<string, number>();
      const translators: Translator[] = [];
      const itemFileMap = new Map<string, string>();
      const seasons: Season[] = [];

      const registerTranslator = (rawName?: string): number | null => {
        const cleanName = String(rawName || 'Дубляж').replace(/<[^>]+>/g, '').trim() || 'Дубляж';
        if (isAdTranslatorName(cleanName)) return null;
        let trId = translatorIdsByName.get(cleanName);
        if (!trId) {
          trId = translatorIdsByName.size + 1;
          translatorIdsByName.set(cleanName, trId);
          translators.push({
            id: trId,
            name: cleanName,
            premium: false,
            camrip: isCamRipText(cleanName),
          });
        }
        return trId;
      };

      const hasFolders = tree.some((n: any) => Array.isArray(n?.folder));
      const EPISODE_TITLE_RE = /(?:серия|эпизод|episode|\bep\.?\s*\d)/i;
      const SEASON_TITLE_RE = /(?:сезон|season)/i;
      const isTwoLevelEpisodeTree =
        hasFolders &&
        tree.every((n: any) => {
          const title = String(n?.title || '').replace(/<[^>]+>/g, '').trim();
          const children = Array.isArray(n?.folder) ? n.folder : [];
          return (
            children.length > 0 &&
            EPISODE_TITLE_RE.test(title) &&
            !SEASON_TITLE_RE.test(title) &&
            children.every((c: any) => !Array.isArray(c?.folder))
          );
        });

      if (!hasFolders) {
        tree.forEach((node: any) => {
          if (!node?.file) return;
          const trId = registerTranslator(node.title);
          if (!trId) return;
          itemFileMap.set(`tr:${trId}`, String(node.file));
          if (!itemFileMap.has('default')) itemFileMap.set('default', String(node.file));
        });
      } else if (isTwoLevelEpisodeTree) {
        const sId = 1;
        const episodes: Season['episodes'] = [];
        tree.forEach((epNode: any, epIdx: number) => {
          const epTitle = String(epNode?.title || `Серия ${epIdx + 1}`).replace(/<[^>]+>/g, '').trim();
          const epNumMatch = epTitle.match(/\d+/);
          const epId = epNumMatch ? parseInt(epNumMatch[0], 10) : epIdx + 1;
          const trNodes = Array.isArray(epNode?.folder) ? epNode.folder : [];
          trNodes.forEach((trNode: any) => {
            if (!trNode?.file) return;
            const trId = registerTranslator(trNode.title);
            if (!trId) return;
            itemFileMap.set(`${trId}:${sId}:${epId}`, String(trNode.file));
            if (!itemFileMap.has(`tr:${trId}`)) itemFileMap.set(`tr:${trId}`, String(trNode.file));
            if (!itemFileMap.has(`${sId}:${epId}`)) itemFileMap.set(`${sId}:${epId}`, String(trNode.file));
            if (!itemFileMap.has('default')) itemFileMap.set('default', String(trNode.file));
          });
          episodes.push({ id: epId, episodeId: epId, seasonId: sId, title: epTitle });
        });
        if (episodes.length > 0) seasons.push({ id: sId, title: 'Сезон 1', episodes });
      } else {
        tree.forEach((seasonNode: any, sIdx: number) => {
          const sTitle = String(seasonNode?.title || `Сезон ${sIdx + 1}`).replace(/<[^>]+>/g, '').trim();
          const sNumMatch = sTitle.match(/\d+/);
          const sId = sNumMatch ? parseInt(sNumMatch[0], 10) : sIdx + 1;
          const episodes: Season['episodes'] = [];
          const epNodes = Array.isArray(seasonNode?.folder) ? seasonNode.folder : [];
          epNodes.forEach((epNode: any, epIdx: number) => {
            const epTitle = String(epNode?.title || `Серия ${epIdx + 1}`).replace(/<[^>]+>/g, '').trim();
            const epNumMatch = epTitle.match(/\d+/);
            const epId = epNumMatch ? parseInt(epNumMatch[0], 10) : epIdx + 1;
            if (Array.isArray(epNode?.folder)) {
              epNode.folder.forEach((trNode: any) => {
                if (!trNode?.file) return;
                const trId = registerTranslator(trNode.title);
                if (!trId) return;
                itemFileMap.set(`${trId}:${sId}:${epId}`, String(trNode.file));
                if (!itemFileMap.has(`tr:${trId}`)) itemFileMap.set(`tr:${trId}`, String(trNode.file));
                if (!itemFileMap.has(`${sId}:${epId}`)) itemFileMap.set(`${sId}:${epId}`, String(trNode.file));
                if (!itemFileMap.has('default')) itemFileMap.set('default', String(trNode.file));
              });
            } else if (epNode?.file) {
              const trId = registerTranslator('Дубляж');
              if (trId) {
                itemFileMap.set(`${trId}:${sId}:${epId}`, String(epNode.file));
                itemFileMap.set(`${sId}:${epId}`, String(epNode.file));
                if (!itemFileMap.has('default')) itemFileMap.set('default', String(epNode.file));
              }
            }
            episodes.push({ id: epId, episodeId: epId, seasonId: sId, title: epTitle });
          });
          if (episodes.length > 0) seasons.push({ id: sId, title: sTitle, episodes });
        });
      }

      // If every track in Shiza was rejected (e.g. ad-only studios like Dragon Money), do not synthesize a fake "Дубляж"
      if (itemFileMap.size === 0 || translators.length === 0) {
        return null;
      }

      const filteredTranslators = filterAllowedLanguageTranslators(
        this.filterCamRipTranslators(translators)
      );
      const entry = {
        ts: Date.now(),
        embedUrl,
        marks,
        translators: filteredTranslators,
        seasons: seasons.length > 0 ? seasons : undefined,
        itemFileMap,
      };
      this.shizaTreeCache.set(embedUrl, entry);
      return entry;
    } catch {
      return null;
    }
  }

  private async getShizaStream(
    embedUrl: string,
    pageUrl: string,
    params: {
      season?: number;
      episode?: number;
      translatorId?: number;
      translatorName?: string;
      strictTranslatorMatch?: boolean;
    }
  ): Promise<StreamData | null> {
    const tree = await this.extractShizaPlayerTree(embedUrl, pageUrl);
    if (!tree) return null;

    let trId: number | undefined;
    if (params.translatorName) {
      const matched = matchTranslatorByName(tree.translators, params.translatorName);
      if (matched) trId = matched.id;
      else if (params.strictTranslatorMatch) return null;
    }
    if (!trId && params.translatorId) {
      const normTr = params.translatorId >= 5000 && params.translatorId < 6000 ? params.translatorId - 5000 : params.translatorId;
      if (tree.translators.some((t) => t.id === normTr)) trId = normTr;
    }
    if (!trId) trId = tree.translators[0]?.id || 1;

    const resolveShizaRawFile = async (fileStr: string): Promise<VideoQualityStream[]> => {
      const decoded = decodeShizaFile(fileStr, tree.marks);
      const parsed = parseShizaQualityStreams(decoded);
      if (parsed.length === 0) return [];

      const firstUrl = parsed[0].hls || parsed[0].mp4 || '';
      if (/\.m3u8(?:$|\?)/i.test(firstUrl) && parsed.length <= 2) {
        const expanded = await this.fetchHlsMasterStreams(firstUrl, {
          'User-Agent': BROWSER_USER_AGENT,
          'Referer': embedUrl,
        });
        if (expanded.length > 0) return expanded;
      }
      return parsed;
    };

    const s = params.season;
    const e = params.episode;
    const pickBestEpisodeTrack = async (
      fallbackStreams: VideoQualityStream[] = [],
      excludeFile?: string
    ): Promise<VideoQualityStream[]> => {
      if (!s || !e) return fallbackStreams;
      const candidateFiles: string[] = [];
      const seenFiles = new Set<string>();
      if (excludeFile) seenFiles.add(excludeFile);
      for (const tr of tree.translators) {
        const f = tree.itemFileMap.get(`${tr.id}:${s}:${e}`);
        if (f && !seenFiles.has(f)) {
          seenFiles.add(f);
          candidateFiles.push(f);
        }
      }
      const defaultEpFile = tree.itemFileMap.get(`${s}:${e}`);
      if (defaultEpFile && !seenFiles.has(defaultEpFile)) {
        candidateFiles.push(defaultEpFile);
      }
      if (candidateFiles.length === 0) return fallbackStreams;
      const resolvedLists = await Promise.all(candidateFiles.slice(0, 6).map((f) => resolveShizaRawFile(f)));
      let bestStreams = fallbackStreams;
      let bestScore = getMaxQualityScore(fallbackStreams);
      for (const list of resolvedLists) {
        const score = getMaxQualityScore(list);
        if (list.length > 0 && score > bestScore) {
          bestScore = score;
          bestStreams = list;
        }
      }
      return bestStreams;
    };

    const hasExplicitTranslator = Boolean(params.translatorId || params.translatorName);
    let rawFile: string | undefined;
    if (s && e) {
      rawFile = tree.itemFileMap.get(`${trId}:${s}:${e}`);
      if (!params.strictTranslatorMatch && (!rawFile || !hasExplicitTranslator)) {
        // Requested dub is absent on this episode (e.g. renamed "Track 1") or no dub was pinned:
        // compare available episode tracks and pick the highest-quality stream (720p/1080p) instead of 480p.
        const bestStreams = await pickBestEpisodeTrack();
        if (bestStreams.length > 0) {
          return {
            streams: bestStreams,
            subtitles: [],
            isAlternative: true,
            sourceName: 'Lordfilm CDN',
          };
        }
      }
      if (!rawFile && tree.seasons && tree.seasons.length > 0) return null;
    }
    if (!rawFile) {
      rawFile = tree.itemFileMap.get(`tr:${trId}`) || (!params.strictTranslatorMatch ? tree.itemFileMap.get('default') : undefined);
    }
    if (!rawFile) return null;

    let streams = await resolveShizaRawFile(rawFile);
    if (s && e && !params.strictTranslatorMatch && getMaxQualityScore(streams) < 720) {
      streams = await pickBestEpisodeTrack(streams, rawFile);
    }
    if (streams.length === 0) return null;

    return {
      streams,
      subtitles: [],
      isAlternative: true,
      sourceName: 'Lordfilm CDN',
    };
  }

  private hasCleanLordfilmStream(
    lf?: {
      balancerSrc?: string;
      shizaEmbedUrl?: string;
      translators?: Translator[];
      seasons?: Season[];
      isCamRipOnly?: boolean;
      hasCleanStream?: boolean;
    } | null
  ): boolean {
    if (!lf || lf.isCamRipOnly) return false;
    if (typeof lf.hasCleanStream === 'boolean') return lf.hasCleanStream;
    return hasRealCleanTranslator(lf.translators);
  }

  private async fetchBalancerTranslatorsAndSeasons(
    balancerSrc: string,
    timeoutMs = 4000
  ): Promise<{
    translators: Translator[];
    seasons?: Season[];
    hasCleanVariant?: boolean;
  }> {
    try {
      const uObj = new URL(balancerSrc);
      const movieId = uObj.searchParams.get('movie_id');
      if (!movieId) return { translators: [] };
      const er = await appFetch(
        `${uObj.origin}/balancer-api/proxy/playlists/catalog-api/episodes?content-id=${movieId}`,
        {
          headers: { 'User-Agent': BROWSER_USER_AGENT, 'Referer': balancerSrc },
          skipCookies: true,
          signal: createTimeoutSignal(timeoutMs),
        }
      );
      if (!er.ok) return { translators: [] };
      const eps = await er.json();
      if (!Array.isArray(eps)) return { translators: [] };
      const parsedSeasons = parseBalancerEpisodesSeasons(eps);
      const allVariants: any[] = eps.flatMap((ep: any) =>
        Array.isArray(ep?.episodeVariants) ? ep.episodeVariants : []
      );
      if (allVariants.length === 0) {
        return {
          translators: [],
          seasons: parsedSeasons.length > 0 ? parsedSeasons : undefined,
          hasCleanVariant: false,
        };
      }
      const cleanBalVariants = allVariants.filter(
        (v) =>
          v?.filepath &&
          !isCamRipText(String(v.streamQuality || '')) &&
          !isCamRipText(String(v.title || '')) &&
          !isAdTranslatorName(String(v.title || '')) &&
          isAllowedVoiceoverLanguage({ id: 0, name: String(v.title || '') })
      );

      // Probe up to 2 representative clean variants' HLS master playlists to extract all
      // multi-audio #EXT-X-MEDIA:TYPE=AUDIO voiceovers (RU / UK / EN) embedded in the stream.
      const firstEpWithClean = eps.find((ep: any) =>
        Array.isArray(ep?.episodeVariants) &&
        ep.episodeVariants.some(
          (v: any) =>
            v?.filepath &&
            !isCamRipText(String(v.streamQuality || '')) &&
            !isCamRipText(String(v.title || '')) &&
            !isAdTranslatorName(String(v.title || '')) &&
            isAllowedVoiceoverLanguage({ id: 0, name: String(v.title || '') })
        )
      );
      const probePool: any[] = Array.isArray(firstEpWithClean?.episodeVariants)
        ? firstEpWithClean.episodeVariants.filter(
            (v: any) =>
              v?.filepath &&
              !isCamRipText(String(v.streamQuality || '')) &&
              !isCamRipText(String(v.title || '')) &&
              !isAdTranslatorName(String(v.title || '')) &&
              isAllowedVoiceoverLanguage({ id: 0, name: String(v.title || '') })
          )
        : cleanBalVariants;
      const orderedProbe = [...probePool].sort((a, b) => {
        const aRouter = String(a?.filepath || '').includes('/content-router/') ? 1 : 0;
        const bRouter = String(b?.filepath || '').includes('/content-router/') ? 1 : 0;
        if (aRouter !== bRouter) return bRouter - aRouter;
        const aOrig = /оригинал/i.test(String(a?.title || '')) ? 1 : 0;
        const bOrig = /оригинал/i.test(String(b?.title || '')) ? 1 : 0;
        return bOrig - aOrig;
      });
      const uniqueProbeUrls: string[] = [];
      for (const v of orderedProbe) {
        const fp = String(v?.filepath || '').trim();
        if (fp && !isDirectVideoUrlOrContentType(fp) && !uniqueProbeUrls.includes(fp)) {
          uniqueProbeUrls.push(fp);
          if (uniqueProbeUrls.length >= 2) break;
        }
      }
      const hlsTrackNames: string[] = [];
      if (uniqueProbeUrls.length > 0) {
        const hlsTimeout = Math.min(timeoutMs, 3200);
        const probeResults = await Promise.allSettled(
          uniqueProbeUrls.map(async (fp) => {
            const mr = await appFetch(fp, {
              headers: { 'User-Agent': BROWSER_USER_AGENT, 'Referer': balancerSrc },
              skipCookies: true,
              signal: createTimeoutSignal(hlsTimeout),
            });
            if (!mr.ok) return [] as string[];
            if (isDirectVideoUrlOrContentType(mr.url || fp, mr.headers.get('content-type'))) {
              mr.body?.cancel?.().catch(() => {});
              return [] as string[];
            }
            const m3u8 = await mr.text();
            return parseHlsMasterAudioTracks(m3u8).map((t) => t.name);
          })
        );
        for (const r of probeResults) {
          if (r.status === 'fulfilled' && r.value.length > 0) {
            hlsTrackNames.push(...r.value);
          }
        }
      }

      const normBalKey = (name: string) => {
        const base = name.toLowerCase().replace(/\s*\([^)]*\)/g, '').trim();
        const lang = detectTranslatorLanguage({ id: 0, name });
        return `${lang}|${base}`;
      };
      const seenBal = new Set<string>();
      const collectedNames: string[] = [];
      for (const name of hlsTrackNames) {
        const clean = name.trim();
        if (!clean) continue;
        const key = normBalKey(clean);
        if (seenBal.has(key)) continue;
        seenBal.add(key);
        collectedNames.push(clean);
      }
      for (const v of cleanBalVariants) {
        const name = String(v.title || '').trim();
        if (!name) continue;
        if (collectedNames.length > 0 && /^default$/i.test(name)) continue;
        const key = normBalKey(name);
        if (seenBal.has(key)) continue;
        seenBal.add(key);
        collectedNames.push(name);
      }
      const balTranslators = collectedNames.map((name, idx) => ({
        id: idx + 1,
        name,
        premium: false,
        camrip: false,
      }));
      return {
        translators: balTranslators,
        seasons: parsedSeasons.length > 0 ? parsedSeasons : undefined,
        hasCleanVariant: cleanBalVariants.length > 0,
      };
    } catch {
      return { translators: [] };
    }
  }

  private async fetchLordfilmEnrichment(
    meta: Partial<MediaItem>,
    timeoutMs = 5000
  ): Promise<{
    pageUrl: string;
    balancerSrc?: string;
    shizaEmbedUrl?: string;
    translators: Translator[];
    seasons?: Season[];
    isCamRipOnly?: boolean;
    hasCleanStream?: boolean;
    degraded?: boolean;
    pageYear?: number;
    pageCountry?: string;
  } | null> {
    const pageUrl = await this.resolveLordfilmUrl(meta, Math.min(timeoutMs, 4000));
    if (!pageUrl) return null;

    const isSeriesLike =
      meta?.type === 'series' ||
      meta?.type === 'animation' ||
      meta?.type === 'shows' ||
      /\bсезон\b/i.test(meta?.title || '');
    const metaConflictsWithPage = (pageYear?: number, pageCountry?: string): boolean => {
      if (!isSeriesLike && meta?.year && pageYear && Math.abs(pageYear - meta.year) > 1) return true;
      if (countriesClearlyConflict(meta?.country, pageCountry)) return true;
      return false;
    };

    const cached = this.lordfilmPlayerCache.get(pageUrl);
    const cacheTtl = cached?.degraded ? 15 * 1000 : 15 * 60 * 1000;
    if (cached && Date.now() - cached.ts < cacheTtl) {
      return metaConflictsWithPage(cached.pageYear, cached.pageCountry) ? null : cached;
    }

    try {
      const res = await appFetch(pageUrl, {
        headers: { 'User-Agent': BROWSER_USER_AGENT, 'Referer': 'https://lordfilm.org/' },
        skipCookies: true,
        signal: createTimeoutSignal(timeoutMs),
      });
      if (!res.ok) return null;
      const html = await res.text();
      if (!html || this.isAntiBot(html)) return null;

      const $ = cheerio.load(html);
      let pageYear: number | undefined;
      let pageCountry: string | undefined;
      $('li').each((_, el) => {
        const txt = $(el).text().replace(/\s+/g, ' ').trim();
        if (!pageYear && /^Год выхода:/i.test(txt)) {
          const ym = txt.match(/\b(19\d{2}|20\d{2})\b/);
          if (ym) pageYear = parseInt(ym[1], 10);
        } else if (!pageCountry && /^Страна:/i.test(txt)) {
          pageCountry = txt.replace(/^Страна:\s*/i, '').trim() || undefined;
        }
      });
      if (metaConflictsWithPage(pageYear, pageCountry)) {
        return null;
      }

      let balancerSrc: string | undefined;
      let shizaEmbedUrl: string | undefined;
      $('iframe').each((_, el) => {
        const src = ($(el).attr('data-src') || $(el).attr('src') || '').trim();
        if (!src) return;
        const full = src.startsWith('//') ? `https:${src}` : src;
        if (!balancerSrc && full.includes('balancer-api/iframe')) balancerSrc = full;
        if (!shizaEmbedUrl && /shizahd\.pro\/iframe\//i.test(full)) shizaEmbedUrl = full;
      });

      if (!balancerSrc && !shizaEmbedUrl) return null;

      const [shizaTreeRes, balInfoRes] = await Promise.allSettled([
        shizaEmbedUrl
          ? this.extractShizaPlayerTree(shizaEmbedUrl, pageUrl, Math.max(timeoutMs, 5500)).catch(() => null)
          : Promise.resolve(null),
        balancerSrc
          ? this.fetchBalancerTranslatorsAndSeasons(balancerSrc, Math.max(timeoutMs, 4000))
          : Promise.resolve({ translators: [] as Translator[], seasons: undefined as Season[] | undefined, hasCleanVariant: undefined as boolean | undefined }),
      ]);

      let shizaTree = shizaTreeRes.status === 'fulfilled' ? shizaTreeRes.value : null;
      // A slow/failed ShizaHD tree would leave only the few balancer dubs (e.g. 3 of 16), so retry once with a longer timeout
      if (shizaEmbedUrl && !shizaTree) {
        shizaTree = await this.extractShizaPlayerTree(shizaEmbedUrl, pageUrl, 9000).catch(() => null);
      }
      const balInfo = balInfoRes.status === 'fulfilled' ? balInfoRes.value : { translators: [] as Translator[] };

      const shizaTranslators: Translator[] = (shizaTree?.translators || []).map((t) => ({
        ...t,
        sourceMirror: 'ShizaHD',
      }));
      const shizaIsCamRipOnly =
        shizaTranslators.length > 0 &&
        shizaTranslators.every((t) => Boolean(t.camrip || isCamRipText(t.name)));
      const shizaHasClean = shizaTranslators.length > 0 && !shizaIsCamRipOnly;

      const balancerTranslators: Translator[] = (balInfo.translators || []).map((t) => ({
        ...t,
        sourceMirror: 'Lordfilm',
      }));
      const balancerHasCleanVariant: boolean | undefined = balInfo.hasCleanVariant;

      let translators: Translator[] =
        shizaTranslators.length > 0 && !shizaIsCamRipOnly
          ? balancerTranslators.length > 0
            ? this.mergeCrossMirrorTranslators(shizaTranslators, balancerTranslators, 100)
            : [...shizaTranslators]
          : balancerTranslators.length > 0
            ? [...balancerTranslators]
            : [...shizaTranslators];
      translators = filterAllowedLanguageTranslators(translators);
      if (translators.length === 0 && balancerHasCleanVariant) {
        translators = [{ id: 1, name: 'Дубляж', premium: false, camrip: false, sourceMirror: 'Lordfilm' }];
      }

      let seasons = shizaTree?.seasons;
      if (balInfo.seasons?.length) {
        seasons = seasons?.length ? mergeSeasons(seasons, balInfo.seasons) : balInfo.seasons;
      }

      const hasCleanStream = shizaHasClean || balancerHasCleanVariant === true;
      const isCamRipOnly =
        !hasCleanStream &&
        Boolean(
          shizaIsCamRipOnly ||
          balancerHasCleanVariant === false ||
          (Boolean(shizaEmbedUrl) && !shizaTree && !balancerSrc)
        );

      const entry = {
        ts: Date.now(),
        pageUrl,
        balancerSrc,
        shizaEmbedUrl,
        translators,
        seasons,
        isCamRipOnly,
        hasCleanStream,
        degraded: Boolean(shizaEmbedUrl && !shizaTree),
        pageYear,
        pageCountry,
      };
      this.lordfilmPlayerCache.set(pageUrl, entry);
      return entry;
    } catch {
      return null;
    }
  }

  private async getLordfilmStream(
    meta: Partial<MediaItem>,
    params: {
      season?: number;
      episode?: number;
      translatorId?: number;
      translatorName?: string;
      strictTranslatorMatch?: boolean;
      skipShiza?: boolean;
    }
  ): Promise<StreamData | null> {
    const info = await this.fetchLordfilmEnrichment(meta, 5500);
    if (!info) return null;

    // If shizahd is available (and not skipped due to CDN failover) and a voiceover is requested, match balancer-api strictly in parallel
    // so an unmatched balancer-api track (e.g. Default/LostFilm) cannot overwrite a real shizahd dub (e.g. Дубляж).
    const allowShiza = !params.skipShiza && Boolean(info.shizaEmbedUrl);
    const useStrictBalFirst = Boolean(params.strictTranslatorMatch || (params.translatorName && allowShiza));

    // Fetch balancer-api (multi-audio 1080p HLS + subtitles) and bd.shizahd.pro (up to 1440p 2K / 2160p 4K + separate dubs) in parallel
    const [balRes, shizaRes] = await Promise.allSettled([
      info.balancerSrc
        ? this.extractBalancerStream(
            info.balancerSrc,
            params.episode,
            params.season,
            params.translatorName,
            useStrictBalFirst,
            info.pageUrl
          )
        : Promise.resolve(null),
      allowShiza && info.shizaEmbedUrl
        ? this.getShizaStream(info.shizaEmbedUrl, info.pageUrl, params)
        : Promise.resolve(null),
    ]);

    const bStream = balRes.status === 'fulfilled' ? balRes.value : null;
    const sStream = shizaRes.status === 'fulfilled' ? shizaRes.value : null;

    if (bStream && bStream.streams.length > 0 && sStream && sStream.streams.length > 0) {
      const bScore = getMaxQualityScore(bStream.streams);
      const sScore = getMaxQualityScore(sStream.streams);
      // Do not pollute an HD ShizaHD stream list with an unrelated SD-only balancer URL (prevents failover to 480p)
      if (bScore < 720 && sScore >= 720) {
        return sStream;
      }
      // Merge 2K/4K (and any missing higher resolutions) from shizahd with balancer-api multi-audio HLS
      const merged = mergeStreamQualities(bStream.streams, sStream.streams);
      return {
        ...bStream,
        streams: merged,
      };
    }
    const primaryStream =
      bStream && bStream.streams.length > 0
        ? bStream
        : sStream && sStream.streams.length > 0
          ? sStream
          : null;
    if (primaryStream && getMaxQualityScore(primaryStream.streams) >= 720) {
      return primaryStream;
    }

    // If primary stream is SD (<720p) or missing and strict match is off, probe loose Shiza/Balancer for HD (720p/1080p)
    if (!params.strictTranslatorMatch) {
      const candidates: Array<StreamData | null> = [];
      if (allowShiza && info.shizaEmbedUrl && (!sStream || getMaxQualityScore(sStream.streams) < 720)) {
        const looseShiza = await this.getShizaStream(info.shizaEmbedUrl, info.pageUrl, {
          season: params.season,
          episode: params.episode,
          strictTranslatorMatch: false,
        });
        if (looseShiza) candidates.push(looseShiza);
      }
      if (useStrictBalFirst && info.balancerSrc && (!bStream || getMaxQualityScore(bStream.streams) < 720)) {
        const looseBal = await this.extractBalancerStream(
          info.balancerSrc,
          params.episode,
          params.season,
          params.translatorName,
          false,
          info.pageUrl
        );
        if (looseBal) candidates.push(looseBal);
      }
      const upgraded = pickBetterQualityStream(primaryStream, candidates);
      if (upgraded && upgraded.streams.length > 0) return upgraded;
    }

    if (primaryStream) return primaryStream;

    return null;
  }

  private async resolveKinobaseUrl(urlOrId: string, meta?: Partial<MediaItem>): Promise<string | null> {
    const safeUrlOrId = String(urlOrId || '').trim();
    const normId = safeUrlOrId.split('/').pop()?.split('-')[0] || safeUrlOrId;
    const candidates = [safeUrlOrId, meta?.url, normId ? this.mediaUrlCache.get(normId) : undefined];
    const defaultOrigin = this.getKinobaseOrigin();
    for (const c of candidates) {
      if (c && this.isKinobase(c)) {
        return c.startsWith('http') ? c : `${defaultOrigin}${c.startsWith('/') ? '' : '/'}${c}`;
      }
    }

    const query = cleanTitleForSearch(meta?.title || meta?.origTitle || '');
    if (!query) return null;

    const primaryOrigin = defaultOrigin;
    const backupOrigin = primaryOrigin.includes('kinovod.pro') ? 'https://kinobase.org' : 'https://kinovod.pro';
    let results = await this.searchKinobase(query, primaryOrigin);
    let matched = pickBestMirrorMatch(results, meta);
    if (!matched) {
      results = await this.searchKinobase(query, backupOrigin);
      matched = pickBestMirrorMatch(results, meta);
    }
    return matched ? matched.url : null;
  }

  private async getKinobaseDetails(urlOrId: string, meta?: Partial<MediaItem>): Promise<MediaDetails | null> {
    try {
      const filmUrl = await this.resolveKinobaseUrl(urlOrId, meta);
      if (!filmUrl) return null;

      const page = await this.fetchKinobasePage(filmUrl, 5000);
      if (!page) return null;

      const siteOrigin = this.getKinobaseOrigin(filmUrl);
      const $ = cheerio.load(page.html);
      let ld: any = {};
      $('script[type="application/ld+json"]').each((_, el) => {
        try {
          const parsed = JSON.parse($(el).html() || '{}');
          if (parsed && (parsed.name || parsed.description)) ld = parsed;
        } catch {}
      });

      const idMatch = filmUrl.match(/\/(?:film|serial)\/(\d+)/);
      const id = idMatch ? idMatch[1] : meta?.id || urlOrId;
      this.mediaUrlCache.set(id, filmUrl);

      const title = cleanMirrorDisplayTitle($('#title h1').first().text().trim() || ld.name || meta?.title || '');
      if (!title) return null;

      let poster = $('#media .poster img').first().attr('data-src') || $('#media .poster img').first().attr('src') || ld.image || '';
      if (!poster || poster.startsWith('data:') || /no[-_]?image|blank\.|spacer\.|loading\./i.test(poster)) {
        poster = meta?.poster || '';
      }
      if (poster.startsWith('//')) {
        poster = `https:${poster}`;
      } else if (poster && !poster.startsWith('http')) {
        poster = `${siteOrigin}${poster.startsWith('/') ? '' : '/'}${poster}`;
      }

      let origTitle = meta?.origTitle || '';
      let country = meta?.country || '';
      let ageRating = '';
      let duration = '';
      const genres: string[] = Array.isArray(ld.genre) ? ld.genre : [];
      let year = ld.datePublished ? parseInt(String(ld.datePublished).slice(0, 4), 10) : (meta?.year || 0);

      $('#info .info_item').each((_, el) => {
        const key = $(el).find('.key').text().trim();
        const val = $(el).find('.value').text().trim();
        if (key.includes('Название')) origTitle = val;
        else if (key.includes('Страна')) country = val;
        else if (key.includes('Возраст')) ageRating = val;
        else if (key.includes('Время') || key.includes('Длительность')) duration = val;
        else if (key.includes('Год') && !year) {
          const ym = val.match(/\b(19\d{2}|20\d{2})\b/);
          if (ym) year = parseInt(ym[1], 10);
        }
      });

      const ratingRezka = parseFloat($('#rating_votes .rating_site').parent().text().replace(/[^\d.]/g, '')) || ld.aggregateRating?.ratingValue || meta?.rating;
      const ratingKp = parseFloat($('#rating_votes .rating_kp').parent().text().replace(/[^\d.]/g, '')) || undefined;
      const ratingImdb = parseFloat($('#rating_votes .rating_imdb').parent().text().replace(/[^\d.]/g, '')) || undefined;
      const description = ld.description || $('.description, [itemprop="description"]').text().trim() || '';
      const directors = Array.isArray(ld.director) ? ld.director.map((d: any) => d?.name).filter(Boolean) : [];
      const actors = Array.isArray(ld.actor) ? ld.actor.map((a: any) => a?.name).filter(Boolean) : [];

      let type: ContentType = meta?.type || 'films';
      if (filmUrl.includes('/serial/') || page.html.includes('MOVIE_TYPE = "serials"')) type = 'series';
      else if (page.html.includes('MOVIE_TYPE = "animation"')) type = 'animation';

      const playerData = await this.extractKinobasePlayerData(filmUrl, page.html, page.cookies);
      if (playerData?.kpId) {
        this.kpIdCache.set(id, playerData.kpId);
        this.kpIdCache.set(filmUrl, playerData.kpId);
      }
      const parsedMedia = playerData?.file
        ? this.parseKinobaseSeriesAndTranslators(playerData.file, playerData.subtitle)
        : { translators: [], seasons: undefined };

      const isSeriesLike = type === 'series' || type === 'animation' || Boolean(parsedMedia.seasons?.length);

      // Enrich seasons, voiceovers & viewer comments from Kinogo + Collaps/HDStudio + Kinopoisk + critics in parallel
      const [kinogoEnrichRes, collapsEnrichRes, criticReviewsRes, kpReviewsRes] = await Promise.allSettled([
        this.fetchKinogoEnrichment({ title, origTitle, year, type }, undefined, 3500),
        (isSeriesLike || !playerData?.file) && playerData?.kpId
          ? this.fetchCollapsPlayerData(playerData.kpId)
          : Promise.resolve(null),
        this.fetchCriticReviews(title, year, { ratingRezka, ratingImdb, ratingKp, genres, directors, type, origTitle }),
        this.fetchKinopoiskReviews(title, year, origTitle, playerData?.kpId || page.html, type),
      ]);

      const kinogoEnrich = kinogoEnrichRes.status === 'fulfilled' ? kinogoEnrichRes.value : null;
      if (kinogoEnrich?.collapsUrl) {
        this.collapsEmbedUrlCache.set(id, kinogoEnrich.collapsUrl);
        this.collapsEmbedUrlCache.set(filmUrl, kinogoEnrich.collapsUrl);
      }
      const collapsEnrich = collapsEnrichRes.status === 'fulfilled' ? collapsEnrichRes.value : null;
      const criticReviews = criticReviewsRes.status === 'fulfilled' ? criticReviewsRes.value : [];
      const kpReviews = kpReviewsRes.status === 'fulfilled' ? kpReviewsRes.value : [];

      const baseTranslators: Translator[] = this.filterCamRipTranslators(
        parsedMedia.translators.length > 0
          ? parsedMedia.translators
          : [{ id: 1, name: 'Дубляж / Оригинал', premium: false }]
      );
      let translators = kinogoEnrich?.translators?.length
        ? this.mergeCrossMirrorTranslators(baseTranslators, kinogoEnrich.translators, 1000)
        : baseTranslators;
      if (collapsEnrich?.translators?.length) {
        translators = this.mergeCrossMirrorTranslators(translators, collapsEnrich.translators, 3000);
      }

      const mergedSeasons = isSeriesLike
        ? mergeSeasons(parsedMedia.seasons, kinogoEnrich?.seasons, collapsEnrich?.seasons)
        : parsedMedia.seasons;

      const reviews: MediaReview[] = [
        ...kpReviews,
        ...criticReviews,
        ...(kinogoEnrich?.comments || []),
      ];

      const hasKinobaseStream = Boolean(
        playerData?.file ||
        collapsEnrich?.getEpisodeData?.()?.hls ||
        collapsEnrich?.translators?.length ||
        collapsEnrich?.seasons?.length ||
        kinogoEnrich?.translators?.length ||
        kinogoEnrich?.seasons?.length
      );
      const isUnreleased = detectUnreleasedMedia({
        year,
        hasPlayableStream: hasKinobaseStream,
        translators,
        antiBot: false,
      });
      if (isUnreleased) {
        this.registerUpcomingItems([{ id, url: filmUrl, title, year }]);
      }
      if (id && title) {
        this.mediaCache.set(id, { id, title, origTitle, year, country, type, url: filmUrl, poster, isUnreleased });
      }

      return {
        id,
        title,
        origTitle,
        poster,
        backdrop: poster,
        year,
        country,
        genres,
        type,
        duration,
        ageRating,
        ratingRezka: ratingRezka && !isNaN(ratingRezka) ? ratingRezka : undefined,
        ratingImdb: ratingImdb && !isNaN(ratingImdb) ? ratingImdb : undefined,
        ratingKp: ratingKp && !isNaN(ratingKp) ? ratingKp : undefined,
        description,
        directors,
        actors,
        translators,
        currentTranslatorId: translators[0]?.id ?? 1,
        seasons: mergedSeasons && mergedSeasons.length > 0 ? mergedSeasons : parsedMedia.seasons,
        similar: [],
        reviews,
        url: filmUrl,
        isUnreleased,
        antiBot: false,
      };
    } catch {
      return null;
    }
  }

  public async fetchCollapsPlayerData(kpIdOrEmbedUrl: string): Promise<CollapsParsedData | null> {
    if (!kpIdOrEmbedUrl) return null;
    const raw = kpIdOrEmbedUrl.trim();
    const kpMatch = raw.match(/\/embed\/kp\/(\d+)/i) || raw.match(/^(\d{3,10})$/);
    const kpId = kpMatch?.[1];
    const cacheKey = kpId ? `kp:${kpId}` : raw.split('?')[0];

    const cached = this.collapsPlayerCache.get(cacheKey);
    // Keep negative cache short so a transient mobile timeout doesn't drop seasons for 15 minutes
    const cacheTtl = cached?.data ? 15 * 60 * 1000 : 15 * 1000;
    if (cached && Date.now() - cached.ts < cacheTtl) {
      return cached.data;
    }

    const inFlight = this.inFlightCollaps.get(cacheKey);
    if (inFlight) return inFlight;

    const loadTask = (async (): Promise<CollapsParsedData | null> => {
    // Strip geoBlock query parameters so no seasons are geo-restricted
    const urlsToTry: string[] = [];
    const embedPathMatch = raw.match(/(\/embed\/(?:movie|serial|kp)\/\d+)/i);
    const embedPath = embedPathMatch?.[1] || (kpId ? `/embed/kp/${kpId}` : '');

    // Prioritize the last known working Collaps host (e.g. api.kinogram.best) to avoid 422 latency
    if (this.preferredCollapsHost && embedPath) {
      urlsToTry.push(`${this.preferredCollapsHost}${embedPath}`);
    }
    if (raw.startsWith('http')) {
      const cleanRaw = raw.split('?')[0];
      if (!urlsToTry.includes(cleanRaw)) urlsToTry.push(cleanRaw);
    }
    if (embedPath) {
      for (const host of COLLAPS_FALLBACK_HOSTS) {
        const candidate = `${host}${embedPath}`;
        if (!urlsToTry.includes(candidate)) urlsToTry.push(candidate);
      }
    }

    for (const embedUrl of urlsToTry) {
      let embedHost = '';
      let embedOrigin = '';
      try {
        const parsedUrl = new URL(embedUrl);
        embedHost = parsedUrl.hostname.toLowerCase();
        embedOrigin = parsedUrl.origin;
      } catch {}
      const blockedUntil = embedHost ? this.collapsHostBlockedUntil.get(embedHost) || 0 : 0;
      if (blockedUntil > Date.now()) continue;

      try {
        const res = await appFetch(embedUrl, {
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            'Referer':
              embedUrl.includes('insertunit.') || embedUrl.includes('delivembed.')
                ? 'http://hdstudio.org/'
                : 'https://rezka.ac/',
            'Accept-Language': 'ru-RU,ru;q=0.9',
          },
          signal: createTimeoutSignal(4200),
        });
        if (!res.ok) {
          // Short per-host cooldown on 422/403 so playback rotates to a working Collaps host immediately
          if (embedHost && (res.status === 422 || res.status === 403)) {
            this.collapsHostBlockedUntil.set(embedHost, Date.now() + 3 * 60 * 1000);
          }
          continue;
        }
        if (embedHost) this.collapsHostBlockedUntil.delete(embedHost);
        const html = await res.text();
        if (!html || this.isAntiBot(html)) continue;
        const parsed = parseCollapsEmbedHtml(html);
        if (parsed) {
          if (embedOrigin) {
            this.preferredCollapsHost = embedOrigin;
            this.collapsWorkingOriginCache.set(cacheKey, embedOrigin);
          }
          this.collapsPlayerCache.set(cacheKey, { ts: Date.now(), data: parsed });
          return parsed;
        }
      } catch {}
    }

    this.collapsPlayerCache.set(cacheKey, { ts: Date.now(), data: null });
    return null;
    })();
    this.inFlightCollaps.set(cacheKey, loadTask);
    try {
      return await loadTask;
    } finally {
      if (this.inFlightCollaps.get(cacheKey) === loadTask) {
        this.inFlightCollaps.delete(cacheKey);
      }
    }
  }

  private async getCollapsStream(
    kpIdOrEmbedUrl: string,
    params: {
      season?: number;
      episode?: number;
      translatorName?: string;
      translatorId?: number;
      strictTranslatorMatch?: boolean;
      expectSeries?: boolean;
    }
  ): Promise<StreamData | null> {
    try {
      const parsed = await this.fetchCollapsPlayerData(kpIdOrEmbedUrl);
      if (!parsed) return null;
      if (params.expectSeries && !parsed.isSeries) return null;
      const normTrId =
        params.translatorId !== undefined && params.translatorId >= 3000
          ? params.translatorId - 3000
          : params.translatorId;
      const epData = parsed.getEpisodeData(params.season, params.episode, params.translatorName, normTrId);
      if (!epData?.hls) return null;
      if (params.strictTranslatorMatch && params.translatorName && !epData.audioTrackMatched) {
        return null;
      }

      const raw = kpIdOrEmbedUrl.trim();
      const kpMatch = raw.match(/\/embed\/kp\/(\d+)/i) || raw.match(/^(\d{3,10})$/);
      const cacheKey = kpMatch?.[1] ? `kp:${kpMatch[1]}` : raw.split('?')[0];
      const workingOrigin = this.collapsWorkingOriginCache.get(cacheKey) || this.preferredCollapsHost;
      let hlsReferer = workingOrigin ? `${workingOrigin}/` : 'https://api.kinogram.best/';
      if (!workingOrigin && /^https?:\/\//i.test(kpIdOrEmbedUrl)) {
        try {
          hlsReferer = `${new URL(kpIdOrEmbedUrl).origin}/`;
        } catch {}
      }
      const streams = await this.fetchHlsMasterStreams(
        epData.hls,
        {
          'User-Agent': BROWSER_USER_AGENT,
          'Referer': hlsReferer,
        },
        undefined,
        { useCollapsEncoding: true }
      );
      if (streams.length === 0) return null;

      return {
        streams,
        subtitles: epData.subtitles,
        isAlternative: true,
        sourceName: 'HDStudio / Collaps',
        audioTrackIndex: epData.audioTrackIndex,
      };
    } catch {
      return null;
    }
  }

  private async fetchHdStudioPage(url: string, timeoutMs = 5000): Promise<string | null> {
    try {
      const res = await appFetch(url, {
        headers: { 'User-Agent': BROWSER_USER_AGENT, 'Referer': 'http://hdstudio.org/' },
        signal: createTimeoutSignal(timeoutMs),
      });
      if (!res.ok) return null;
      const html = await res.text();
      if (!html || this.isAntiBot(html)) return null;
      return html;
    } catch {
      return null;
    }
  }

  public parseHdStudioItems(html: string): MediaItem[] {
    if (!html) return [];
    const $ = cheerio.load(html);
    const items: MediaItem[] = [];
    const seen = new Set<string>();

    $('.item-box').each((_, el) => {
      const a = $(el).find('a[href]').first();
      const href = a.attr('href') || '';
      if (!href || !/\/(?:serial|film)\//.test(href)) return;
      const fullUrl = href.startsWith('http')
        ? href
        : `http://hdstudio.org${href.startsWith('/') ? '' : '/'}${href}`;
      const idMatch = fullUrl.match(/\/(\d+-\d+-\d+-\d+)(?:$|[/?#])/);
      const id = idMatch ? `hdstudio-${idMatch[1]}` : `hdstudio-${fullUrl}`;
      if (seen.has(id)) return;
      seen.add(id);

      const title =
        $(el).find('.title').first().text().trim() ||
        $(el).find('img').first().attr('alt')?.trim() ||
        '';
      if (!title) return;

      const img = $(el).find('img').first();
      let poster = img.attr('data-src') || img.attr('src') || '';
      if (poster.startsWith('//')) poster = `http:${poster}`;
      else if (poster && !poster.startsWith('http')) {
        poster = `http://hdstudio.org${poster.startsWith('/') ? '' : '/'}${poster}`;
      }

      const imdbText = $(el).find('.mshort-imdb').first().text().trim();
      const rateText = $(el).find('.poster-rate span').first().text().trim();
      const ratingRaw = parseFloat((imdbText || rateText).replace(',', '.'));
      const rating = !Number.isNaN(ratingRaw) && ratingRaw > 0 && ratingRaw <= 10 ? ratingRaw : undefined;
      const epUpdate = $(el).find('.episodes-update').first().text().trim();
      const yearMatch = title.match(/\b(19\d{2}|20\d{2})\b/);
      const year = yearMatch ? parseInt(yearMatch[1], 10) : undefined;
      const type: ContentType = fullUrl.includes('/film/') ? 'films' : 'series';

      const item: MediaItem = {
        id,
        title: title.replace(/\s*\(\d{4}\)\s*$/, '').trim(),
        url: fullUrl,
        poster,
        year,
        type,
        rating,
        info: epUpdate ? `HDStudio • ${epUpdate}` : 'HDStudio',
      };
      this.mediaCache.set(fullUrl, item);
      this.mediaCache.set(id, item);
      this.mediaUrlCache.set(id, fullUrl);
      items.push(item);
    });

    return this.filterNonCamRipItems(items);
  }

  private async searchHdStudio(query: string): Promise<MediaItem[]> {
    const cleanQ = query.trim();
    if (!cleanQ) return [];
    const html = await this.fetchHdStudioPage(
      `http://hdstudio.org/?do=search&subaction=search&story=${encodeURIComponent(cleanQ)}`,
      4000
    );
    return html ? this.parseHdStudioItems(html) : [];
  }

  private async getHdStudioHomeSections() {
    try {
      const [homeHtml, new2026Html, dubHtml] = await Promise.all([
        this.fetchHdStudioPage('http://hdstudio.org/'),
        this.fetchHdStudioPage('http://hdstudio.org/serialy-2026/'),
        this.fetchHdStudioPage('http://hdstudio.org/dubljazh/'),
      ]);
      const homeItems = homeHtml ? this.parseHdStudioItems(homeHtml) : [];
      const newItems = new2026Html ? this.parseHdStudioItems(new2026Html) : [];
      const dubItems = dubHtml ? this.parseHdStudioItems(dubHtml) : [];
      if (homeItems.length === 0 && newItems.length === 0) return null;

      const popular = (homeItems.length > 0 ? homeItems : newItems).slice(0, 16);
      const topSeries = (dubItems.length > 0 ? dubItems : popular).slice(0, 16);
      const newReleases = (newItems.length > 0 ? newItems : popular).slice(0, 16);
      const hero = popular[0] || newReleases[0];
      return {
        hero,
        popular,
        newReleases,
        topMovies: popular,
        topSeries,
        recommendations: topSeries,
        expected: newReleases,
      };
    } catch {
      return null;
    }
  }

  private async getHdStudioCatalog(filter: CatalogFilter): Promise<SearchResult | null> {
    try {
      const basePath = filter.sort === 'popular' || filter.sort === 'rating' ? '/dubljazh/' : '/';
      const pageUrl =
        filter.page > 1
          ? `http://hdstudio.org${basePath}page/${filter.page}/`
          : `http://hdstudio.org${basePath}`;
      const html = await this.fetchHdStudioPage(pageUrl);
      if (!html) return null;
      const items = this.parseHdStudioItems(html);
      if (items.length === 0) return null;
      return {
        items,
        page: filter.page,
        hasMore: html.includes(`/page/${filter.page + 1}/`),
      };
    } catch {
      return null;
    }
  }

  private async resolveHdStudioUrl(urlOrId: string, meta?: Partial<MediaItem>): Promise<string | null> {
    for (const c of [urlOrId, meta?.url, this.mediaUrlCache.get(urlOrId)]) {
      if (c && this.isHdStudio(c)) {
        return c.startsWith('http') ? c : `http://hdstudio.org${c.startsWith('/') ? '' : '/'}${c}`;
      }
    }
    const query = cleanTitleForSearch(meta?.title || meta?.origTitle || '');
    if (!query) return null;
    const results = await this.searchHdStudio(query);
    const matched = pickBestMirrorMatch(results, meta);
    return matched ? matched.url : null;
  }

  private async getHdStudioDetails(urlOrId: string, meta?: Partial<MediaItem>): Promise<MediaDetails | null> {
    try {
      const filmUrl = await this.resolveHdStudioUrl(urlOrId, meta);
      if (!filmUrl) return null;
      const html = await this.fetchHdStudioPage(filmUrl, 5000);
      if (!html) return null;

      const $ = cheerio.load(html);
      const idMatch = filmUrl.match(/\/(\d+-\d+-\d+-\d+)(?:$|[/?#])/);
      const id = idMatch ? `hdstudio-${idMatch[1]}` : meta?.id || urlOrId;
      this.mediaUrlCache.set(id, filmUrl);

      const title = cleanMirrorDisplayTitle($('h1').first().text().trim() || meta?.title || '');
      if (!title) return null;

      let poster =
        $('meta[property="og:image"]').attr('content') ||
        $('.reliz_left img, .poster img').first().attr('src') ||
        meta?.poster ||
        '';
      if (poster && !poster.startsWith('http')) {
        poster = `http://hdstudio.org${poster.startsWith('/') ? '' : '/'}${poster}`;
      }

      let origTitle = meta?.origTitle || '';
      let country = meta?.country || '';
      let year = meta?.year || 0;
      let releaseDate = '';
      const genres: string[] = [];
      const directors: string[] = [];
      let actors: string[] = [];

      $('.pgs-sinfo_list').each((_, el) => {
        const txt = $(el).text().replace(/\s+/g, ' ').trim();
        if (txt.startsWith('Жанр:')) {
          txt
            .replace(/^Жанр:/, '')
            .split(',')
            .map((g) => g.trim())
            .filter(Boolean)
            .forEach((g) => genres.push(g));
        } else if (txt.startsWith('Дата выхода:')) {
          const rawDate = sanitizeReleaseDate(txt.replace(/^Дата выхода:/, ''));
          if (rawDate) releaseDate = rawDate;
          const ym = txt.match(/\b(19\d{2}|20\d{2})\b/);
          if (ym) year = parseInt(ym[1], 10);
        } else if (txt.startsWith('Оригинал:')) {
          origTitle = txt.replace(/^Оригинал:/, '').trim();
        } else if (txt.startsWith('Страна:')) {
          country = txt.replace(/^Страна:/, '').trim();
        } else if (txt.startsWith('Режиссер:')) {
          txt
            .replace(/^Режиссер:/, '')
            .split(',')
            .map((d) => d.trim())
            .filter(Boolean)
            .forEach((d) => directors.push(d));
        } else if (txt.startsWith('В ролях:')) {
          actors = txt
            .replace(/^В ролях:/, '')
            .split(',')
            .map((a) => a.trim())
            .filter(Boolean);
        }
      });

      const description =
        $('[itemprop="description"], .reliz_text, .full-text').first().text().trim() ||
        $('meta[property="og:description"]').attr('content')?.trim() ||
        '';

      const imdbMatch = html.match(/mshort-imdb[^>]*>([\d.]+)</i) || html.match(/IMDb[^0-9]{0,12}(\d\.\d)/i);
      const ratingImdb = imdbMatch ? parseFloat(imdbMatch[1]) : meta?.rating;

      // Extract Collaps / InsertUnit embed iframe URL (strip geoBlock so all seasons unlock)
      let embedUrl = '';
      $('iframe').each((_, el) => {
        if (embedUrl) return;
        const src = $(el).attr('data-src') || $(el).attr('src') || '';
        if (src.includes('insertunit.') || src.includes('delivembed.') || src.includes('/embed/kp/')) {
          embedUrl = src.startsWith('//') ? `https:${src}` : src;
        }
      });
      if (!embedUrl) {
        const em = html.match(/https?:\/\/[^"'\s]+(?:insertunit|delivembed)[^"'\s]+\/embed\/kp\/\d+/i);
        if (em) embedUrl = em[0];
      }
      const kpMatch = embedUrl.match(/\/embed\/kp\/(\d+)/i) || html.match(/kinopoisk\.ru\/(?:film|series)\/(\d+)/i);
      const kpId = kpMatch?.[1];
      if (kpId) {
        this.kpIdCache.set(id, kpId);
        this.kpIdCache.set(filmUrl, kpId);
      }

      const inferredType: ContentType = filmUrl.includes('/serial/') ? 'series' : meta?.type || 'films';
      const [collapsRes, kinogoEnrichRes, rezkaEnrichRes, lordfilmEnrichRes, criticReviewsRes, kpReviewsRes] =
        await Promise.allSettled([
          embedUrl || kpId ? this.fetchCollapsPlayerData(embedUrl || kpId!) : Promise.resolve(null),
          this.fetchKinogoEnrichment({ title, origTitle, year, type: inferredType, ...(releaseDate ? { releaseDate } : {}) }, undefined, 3500),
          this.fetchRezkaOpenEnrichment({ title, origTitle, year, type: inferredType, ...(releaseDate ? { releaseDate } : {}) }, undefined, 3500),
          this.fetchLordfilmEnrichment({ title, origTitle, year, type: inferredType, country, ...(releaseDate ? { releaseDate } : {}) }, 3500),
          this.fetchCriticReviews(title, year, { ratingImdb, genres, directors, type: inferredType, origTitle }),
          this.fetchKinopoiskReviews(title, year, origTitle, kpId || html, inferredType),
        ]);

      const collaps = collapsRes.status === 'fulfilled' ? collapsRes.value : null;
      const kinogoEnrich = kinogoEnrichRes.status === 'fulfilled' ? kinogoEnrichRes.value : null;
      const rezkaEnrich = rezkaEnrichRes.status === 'fulfilled' ? rezkaEnrichRes.value : null;
      const lordfilmEnrich = lordfilmEnrichRes.status === 'fulfilled' ? lordfilmEnrichRes.value : null;
      const bestEnrichCollaps = [kinogoEnrich, rezkaEnrich]
        .filter((e): e is NonNullable<typeof e> & { collapsUrl: string } => Boolean(e?.collapsUrl))
        .sort((a, b) => (b.seasons?.length || 0) - (a.seasons?.length || 0))[0];
      if (
        bestEnrichCollaps?.collapsUrl &&
        (!embedUrl || (bestEnrichCollaps.seasons?.length || 0) > (collaps?.seasons?.length || 0))
      ) {
        this.collapsEmbedUrlCache.set(id, bestEnrichCollaps.collapsUrl);
        this.collapsEmbedUrlCache.set(filmUrl, bestEnrichCollaps.collapsUrl);
      }
      const criticReviews = criticReviewsRes.status === 'fulfilled' ? criticReviewsRes.value : [];
      const kpReviews = kpReviewsRes.status === 'fulfilled' ? kpReviewsRes.value : [];

      const baseTranslators: Translator[] =
        collaps?.translators && collaps.translators.length > 0
          ? collaps.translators.map((t) => ({ ...t, id: 3000 + t.id, sourceMirror: 'Collaps' }))
          : [{ id: 3001, name: 'Дубляж / Оригинал', premium: false }];
      let translators = kinogoEnrich?.translators?.length
        ? this.mergeCrossMirrorTranslators(baseTranslators, kinogoEnrich.translators, 1000)
        : baseTranslators;
      if (kinogoEnrich?.filmUrl && kinogoEnrich?.translators?.length) {
        this.recordTranslatorRoutes([id, filmUrl], baseTranslators, translators, {
          kind: 'kinogo',
          url: kinogoEnrich.filmUrl,
          mirrorLabel: 'Kinogo',
        });
      }
      if (kinogoEnrich?.collapsUrl && kinogoEnrich?.translators?.length) {
        this.recordCrossMirrorCollapsTranslators([id, filmUrl], baseTranslators, translators, kinogoEnrich.collapsUrl);
      }
      if (rezkaEnrich?.translators?.length) {
        const beforeRezka = translators;
        translators = this.mergeCrossMirrorTranslators(translators, rezkaEnrich.translators, 3000);
        this.recordCrossMirrorCollapsTranslators([id, filmUrl], beforeRezka, translators, rezkaEnrich.collapsUrl);
        if (rezkaEnrich.balancerSrc) {
          this.recordTranslatorRoutes([id, filmUrl], beforeRezka, translators, {
            kind: 'rezka-balancer',
            url: rezkaEnrich.balancerSrc,
            pageUrl: rezkaEnrich.filmUrl,
            mirrorLabel: 'HDRezka',
          });
        }
      }

      let seasons = mergeSeasons(collaps?.seasons, kinogoEnrich?.seasons, rezkaEnrich?.seasons);
      const hasPrimaryTranslators = Boolean(
        collaps?.translators?.length || kinogoEnrich?.translators?.length || rezkaEnrich?.translators?.length
      );
      if (lordfilmEnrich?.translators?.length) {
        const lfTrs = hasRealCleanTranslator(translators)
          ? lordfilmEnrich.translators.filter((t) => !t.camrip && !isCamRipText(t.name))
          : lordfilmEnrich.translators;
        if (lfTrs.length > 0) {
          const beforeLf = hasPrimaryTranslators ? translators : [];
          translators = this.mergeCrossMirrorTranslators(beforeLf, lfTrs, 5000);
          for (const tr of translators) {
            if (beforeLf.some((b) => b.id === tr.id)) continue;
            if (tr.sourceMirror === 'ShizaHD' && lordfilmEnrich.shizaEmbedUrl) {
              this.recordTranslatorRoutes([id, filmUrl], beforeLf, [tr], {
                kind: 'lordfilm-shiza',
                url: lordfilmEnrich.shizaEmbedUrl,
                pageUrl: lordfilmEnrich.pageUrl,
                mirrorLabel: 'ShizaHD',
              });
            } else if (lordfilmEnrich.balancerSrc) {
              this.recordTranslatorRoutes([id, filmUrl], beforeLf, [tr], {
                kind: 'lordfilm-balancer',
                url: lordfilmEnrich.balancerSrc,
                pageUrl: lordfilmEnrich.pageUrl,
                mirrorLabel: 'Lordfilm',
              });
            }
          }
        }
      }
      if (lordfilmEnrich?.seasons?.length) {
        seasons = mergeSeasons(seasons, lordfilmEnrich.seasons);
      }
      const type: ContentType =
        seasons.length > 0 || filmUrl.includes('/serial/') ? 'series' : meta?.type || 'films';

      const lordfilmHasCleanStream = this.hasCleanLordfilmStream(lordfilmEnrich);
      const hasRealHdStudioTranslators = Boolean(
        collaps?.translators?.length ||
        kinogoEnrich?.translators?.length ||
        rezkaEnrich?.translators?.length ||
        lordfilmEnrich?.translators?.length
      );
      const hasHdStudioStream = Boolean(
        collaps?.getEpisodeData?.()?.hls ||
        collaps?.translators?.length ||
        collaps?.seasons?.length ||
        kinogoEnrich?.translators?.length ||
        kinogoEnrich?.seasons?.length ||
        rezkaEnrich?.translators?.length ||
        rezkaEnrich?.seasons?.length ||
        lordfilmHasCleanStream
      );
      const isUnreleased = detectUnreleasedMedia({
        year,
        releaseDate,
        hasPlayableStream: hasHdStudioStream,
        translators: hasHdStudioStream && hasRealHdStudioTranslators ? translators : [],
        antiBot: false,
      });
      if (isUnreleased) {
        this.registerUpcomingItems([{ id, url: filmUrl, title, year }]);
      }
      if (id && title) {
        this.mediaCache.set(id, {
          id,
          title,
          origTitle,
          year,
          country,
          type,
          url: filmUrl,
          poster,
          ...(releaseDate ? { releaseDate } : {}),
          isUnreleased,
        });
      }

      return {
        id,
        title,
        origTitle,
        poster,
        backdrop: poster,
        year,
        country,
        genres,
        type,
        ratingRezka: ratingImdb,
        ratingImdb,
        description,
        directors,
        actors,
        translators,
        currentTranslatorId: translators[0]?.id ?? 3001,
        seasons: seasons.length > 0 ? seasons : undefined,
        similar: [],
        reviews: [...kpReviews, ...criticReviews, ...(kinogoEnrich?.comments || [])],
        url: filmUrl,
        ...(releaseDate ? { releaseDate } : {}),
        isUnreleased,
        antiBot: false,
      };
    } catch {
      return null;
    }
  }

  private decodeCinemarFile(raw: string): any {
    if (!raw || typeof raw !== 'string') return null;
    const body = raw.startsWith('#2') ? raw.slice(2) : raw;
    try {
      return JSON.parse(body);
    } catch {}

    const tryBase64Json = (b64Input: string): any => {
      const cleaned = b64Input.trim();
      const pad = cleaned.length % 4;
      const padded = pad ? cleaned + '='.repeat(4 - pad) : cleaned;
      let utf8 = '';
      let bin = '';
      if (typeof Buffer !== 'undefined') {
        utf8 = Buffer.from(padded, 'base64').toString('utf8');
        bin = Buffer.from(padded, 'base64').toString('binary');
      } else {
        bin = globalThis.atob(padded);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        utf8 = new TextDecoder('utf-8').decode(bytes);
      }
      try {
        return JSON.parse(utf8);
      } catch {
        return JSON.parse(decodeURIComponent(escape(bin)));
      }
    };

    const dm = parseInt(body.slice(0, 2), 10);
    if (!Number.isNaN(dm) && dm >= 32 && dm <= 126) {
      const sep = String.fromCharCode(dm);
      const unscrambled = body
        .slice(2)
        .split(sep)
        .map((part) => {
          const e = parseInt(part.slice(-1), 10);
          return part.length > 32 && !Number.isNaN(e)
            ? part.slice(2 * e, part.length - e - 1) + part.slice(0, e)
            : part;
        })
        .join('');
      try {
        return tryBase64Json(unscrambled);
      } catch {}
    }

    try {
      return tryBase64Json(body);
    } catch {
      return null;
    }
  }

  private async fetchKinogoPage(url: string, timeoutMs = 5000): Promise<string | null> {
    try {
      const base = this.getKinogoBaseUrl(url);
      const res = await appFetch(url, {
        headers: { 'User-Agent': BROWSER_USER_AGENT, 'Referer': `${base}/` },
        signal: createTimeoutSignal(timeoutMs),
      });
      if (!res.ok) return null;
      const html = await res.text();
      if (!html || this.isAntiBot(html)) return null;
      return html;
    } catch {
      return null;
    }
  }

  private parseKinogoItems(html: string, defaultType: ContentType = 'films', origin?: string): MediaItem[] {
    const base = (origin || this.getKinogoBaseUrl()).replace(/\/$/, '');
    const $ = cheerio.load(html);
    const items: MediaItem[] = [];
    const seen = new Set<string>();

    $('.shortStory, .shortstory').each((_, el) => {
      const linkEl = $(el).find('.hTitle h2 a, .hTitle a, .shortstory__title a').first();
      const href = linkEl.attr('href') || '';
      const rawTitle = (linkEl.attr('title') || linkEl.text() || '').trim();
      if (!href || !rawTitle || !/\/\d+-/.test(href)) return;

      const idMatch = href.match(/\/(\d+)-/);
      const id = idMatch ? idMatch[1] : href;
      if (seen.has(id)) return;
      seen.add(id);

      const fullUrl = href.startsWith('http') ? href : `${base}${href.startsWith('/') ? '' : '/'}${href}`;
      const img = $(el).find('.sPoster img, .shortstory__poster img').first();
      let poster = img.attr('data-src') || img.attr('src') || '';
      if (poster.startsWith('data:')) poster = img.attr('data-src') || '';
      if (poster && !poster.startsWith('http')) {
        poster = `${base}${poster.startsWith('/') ? '' : '/'}${poster}`;
      }

      const infoContainer = $(el).find('.sInfo, .shortstory__info');
      const yearMatch =
        rawTitle.match(/\b(19\d{2}|20\d{2})\b/) ||
        infoContainer.text().match(/Год выпуска:\s*(19\d{2}|20\d{2})/);
      const year = yearMatch ? parseInt(yearMatch[1], 10) : undefined;
      const kpText = $(el).find('.fullKP').text();
      const kpMatch = kpText.match(/(\d+(?:\.\d+)?)/);
      const rating = kpMatch ? parseFloat(kpMatch[1]) : undefined;
      const qualityText = $(el).find('.fQuality').text().replace(/Качество:/i, '').trim();
      const lentaText = $(el).find('.lenta .cont').text().trim();
      const viewsRaw = $(el).find('.sViews, .views, [class*="view"]').first().text().replace(/\s+/g, '');
      const kpVotesMatch = kpText.match(/\((\d[\d\s]{1,12})\)/);
      const siteVotesMatch = $(el).find('.hRating').text().match(/Голосов:\s*(\d[\d\s]*)/i);
      const viewsMatch =
        viewsRaw.match(/(\d+)/) ||
        (kpVotesMatch ? [kpVotesMatch[0], kpVotesMatch[1].replace(/\s+/g, '')] : null) ||
        (siteVotesMatch ? [siteVotesMatch[0], siteVotesMatch[1].replace(/\s+/g, '')] : null);
      const views = viewsMatch ? parseInt(viewsMatch[1], 10) : undefined;
      const title = rawTitle.replace(/\s*\(\d{4}\)\s*$/, '').trim();
      const genreLinks = infoContainer.find('a');
      const genreText = genreLinks.text().toLowerCase();
      const parsedGenres: string[] = [];
      const seenGenreIds = new Set<string>();
      genreLinks.each((__, a) => {
        const label = $(a).text().trim();
        const gid = normalizeGenreToId(label);
        if (gid && !seenGenreIds.has(gid)) {
          seenGenreIds.add(gid);
          parsedGenres.push(label);
        }
      });

      const hasFilmTag = genreLinks.toArray().some((a) => {
        const txt = $(a).text().trim().toLowerCase();
        const linkHref = ($(a).attr('href') || '').toLowerCase();
        return txt === 'фильмы' || linkHref.endsWith('/films/') || linkHref.endsWith('/filmy/');
      });
      let type: ContentType = defaultType;
      if (genreText.includes('аниме') || href.includes('/anime/')) type = 'animation';
      else if (genreText.includes('мультфильм') || href.includes('/cartoons/') || href.includes('/multfilmy/')) type = 'cartoons';
      else if (
        lentaText.includes('серия') ||
        lentaText.includes('сезон') ||
        genreText.includes('сериал') ||
        href.includes('serialy') ||
        /\(\d+(?:-\d+)?\s*сезон/i.test(rawTitle)
      ) {
        type = 'series';
      } else if (hasFilmTag) {
        type = 'films';
      }

      const item: MediaItem = {
        id,
        title: title || rawTitle,
        url: fullUrl,
        poster,
        year,
        type,
        rating: rating && !isNaN(rating) ? rating : undefined,
        views: views && !isNaN(views) ? views : undefined,
        genres: parsedGenres.length > 0 ? parsedGenres : undefined,
        info: [qualityText, lentaText].filter(Boolean).join(' • ') || undefined,
      };
      this.mediaCache.set(fullUrl, item);
      this.mediaCache.set(id, item);
      this.mediaUrlCache.set(id, fullUrl);
      items.push(item);
    });

    return this.filterNonCamRipItems(items);
  }

  private isKinogoBiz(url?: string): boolean {
    return /kinogo\.biz/i.test(url || this.getKinogoBaseUrl());
  }

  private getKinogoRoutes(base: string): Record<ContentType, string> {
    if (this.isKinogoBiz(base)) {
      return {
        films: '/filmy/',
        series: '/serialy/',
        cartoons: '/multfilmy/',
        animation: '/anime/',
        shows: '/tv-shou/',
        erotica: '/erotika/',
        upcoming: '/skoro/',
      };
    }
    return {
      films: '/films/',
      series: '/zarubezhnye_serialy/',
      cartoons: '/cartoons/',
      animation: '/anime/',
      shows: '/films/',
      erotica: '/erotika/',
      upcoming: '/films/',
    };
  }

  public decodeMoverPlayerjsFile(encoded: string): VideoQualityStream[] {
    if (!encoded || typeof encoded !== 'string') return [];
    let raw = encoded.trim();
    if (!raw.startsWith('#2')) return [];
    raw = raw.slice(2);

    const candidates = [
      raw.replace(/\/\/.{32}/g, ''),
      raw.replace(/\/\/[A-Za-z0-9+/=]{16,40}/g, ''),
    ];
    let fileStr = '';
    for (const cand of candidates) {
      try {
        const jsonText = Buffer.from(cand, 'base64').toString('utf8').trim();
        if (!jsonText.startsWith('{')) continue;
        const parsed = JSON.parse(jsonText);
        if (parsed && typeof parsed.file === 'string' && parsed.file.trim()) {
          fileStr = parsed.file.trim();
          break;
        }
      } catch {}
    }
    if (!fileStr) return [];

    const qualityOrder: Record<string, number> = {
      '2160p': 6,
      '1440p': 5,
      '1080p Ultra': 4,
      '1080p': 3,
      '720p': 2,
      '480p': 1,
      '360p': 0,
    };
    const streams: VideoQualityStream[] = [];
    const matches = Array.from(fileStr.matchAll(/\[([^\]]+)\](https?:\/\/[^\s,"']+)/gi));
    for (const m of matches) {
      const quality = m[1].trim();
      const url = m[2].trim();
      if (!url || isAdUrl(url)) continue;
      const isHls = /\.m3u8(?:$|\?)/i.test(url);
      streams.push({
        quality,
        hls: isHls ? url : '',
        mp4: isHls ? '' : url,
      });
    }
    if (streams.length === 0 && /^https?:\/\//i.test(fileStr) && !isAdUrl(fileStr)) {
      const isHls = /\.m3u8(?:$|\?)/i.test(fileStr);
      streams.push({ quality: isHls ? '1080p' : '720p', hls: isHls ? fileStr : '', mp4: isHls ? '' : fileStr });
    }
    return streams.sort((a, b) => (qualityOrder[b.quality] ?? -1) - (qualityOrder[a.quality] ?? -1));
  }

  private async fetchMoverUzPage(url: string, timeoutMs = 4500, referer = 'https://mover.uz/'): Promise<string | null> {
    try {
      const res = await appFetch(url, {
        headers: {
          ...this.getHeaders('https://mover.uz'),
          Referer: referer,
        },
        signal: createTimeoutSignal(timeoutMs),
      });
      if (!res.ok) return null;
      const html = await res.text();
      if (!html || this.isAntiBot(html) || isBrokenMirrorHtml(html)) return null;
      return html;
    } catch {
      return null;
    }
  }

  private parseMoverDurationSeconds(raw: string): number | null {
    const clean = (raw || '').trim();
    const parts = clean.split(':').map((p) => parseInt(p, 10));
    if (parts.length < 2 || parts.some((n) => Number.isNaN(n))) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return null;
  }

  private parseMoverUzItems(html: string, defaultType: ContentType = 'films'): MediaItem[] {
    if (!html) return [];
    const $ = cheerio.load(html);
    const items: MediaItem[] = [];
    const seen = new Set<string>();

    $('.video-item').each((_, el) => {
      const anchor = $(el).find('h5.title a[href*="/watch/"], .image a[href*="/watch/"], a[href*="/watch/"]').first();
      const href = (anchor.attr('href') || '').trim();
      const codeMatch = href.match(/\/watch\/([A-Za-z0-9_-]+)/);
      if (!codeMatch) return;
      const code = codeMatch[1];
      const id = `mover-${code}`;
      if (seen.has(id)) return;
      seen.add(id);

      const durationText = $(el).find('.duration').first().text().trim();
      const durationSec = this.parseMoverDurationSeconds(durationText);
      // Skip short trailers/clips (< 10 min) on main cinema/series/cartoon listings
      if (
        durationSec !== null &&
        durationSec < 600 &&
        (defaultType === 'films' || defaultType === 'series' || defaultType === 'cartoons')
      ) {
        return;
      }

      const rawTitle = (
        $(el).find('h5.title a').first().attr('title') ||
        $(el).find('h5.title a').first().text() ||
        $(el).find('img').first().attr('alt') ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim();
      if (!rawTitle) return;

      const yearMatch = rawTitle.match(/\b(19\d{2}|20\d{2})\b/);
      const year = yearMatch ? parseInt(yearMatch[1], 10) : undefined;
      const title = cleanMirrorDisplayTitle(
        rawTitle
          .replace(/\s*\|\s*(?:Фильм|Сериал|Мультфильм|Аниме|ТВ[- ]?шоу|Шоу)(?:\s*\d{4})?\s*$/i, '')
          .replace(/\s*[-–]\s*\d+\s*Серия(?:\s*\[END\])?/i, '')
      );
      if (!title) return;

      let poster = $(el).find('.image img').first().attr('src') || '';
      if (poster.includes('dotgrey') || poster.includes('noavatar')) poster = '';
      if (poster && !poster.startsWith('http')) {
        poster = `https://mover.uz${poster.startsWith('/') ? '' : '/'}${poster}`;
      }

      let type: ContentType = defaultType;
      if (/сериал|\bсерия\b|\bсезон\b/i.test(rawTitle)) type = 'series';
      else if (/аниме/i.test(rawTitle)) type = 'animation';
      else if (/мультфильм|мультсериал/i.test(rawTitle)) type = 'cartoons';
      else if (/шоу|выпуск|передача/i.test(rawTitle)) type = 'shows';

      const fullUrl = `https://mover.uz/watch/${code}`;
      const item: MediaItem = {
        id,
        title,
        url: fullUrl,
        poster,
        year,
        type,
        info: durationText ? `Mover • ${durationText}` : 'Mover.uz',
      };
      this.mediaCache.set(fullUrl, item);
      this.mediaCache.set(id, item);
      this.mediaUrlCache.set(id, fullUrl);
      items.push(item);
    });

    return this.filterNonCamRipItems(items);
  }

  private async getMoverUzHomeSections() {
    try {
      const [cinemaHtml, animeHtml, tvHtml] = await Promise.all([
        this.fetchMoverUzPage('https://mover.uz/video/cinema'),
        this.fetchMoverUzPage('https://mover.uz/video/anime'),
        this.fetchMoverUzPage('https://mover.uz/video/tv'),
      ]);
      const cinemaItems = cinemaHtml ? this.parseMoverUzItems(cinemaHtml, 'films') : [];
      const animeItems = animeHtml ? this.parseMoverUzItems(animeHtml, 'animation') : [];
      const tvItems = tvHtml ? this.parseMoverUzItems(tvHtml, 'shows') : [];
      if (cinemaItems.length === 0 && animeItems.length === 0 && tvItems.length === 0) {
        return null;
      }

      const popular = (cinemaItems.length > 0 ? cinemaItems : [...animeItems, ...tvItems]).slice(0, 16);
      const topMovies = cinemaItems.filter((i) => i.type === 'films').slice(0, 16);
      const topSeries = cinemaItems.filter((i) => i.type === 'series').slice(0, 16);
      const newReleases = cinemaItems.filter((i) => (i.year || 0) >= 2024).slice(0, 16);
      const recommendations = [...topMovies.slice(0, 8), ...animeItems.slice(0, 8)].slice(0, 16);
      const hero = topMovies[0] || popular[0] || animeItems[0];

      return {
        hero,
        popular,
        newReleases: newReleases.length > 0 ? newReleases : popular,
        topMovies: topMovies.length > 0 ? topMovies : popular,
        topSeries: topSeries.length > 0 ? topSeries : popular,
        recommendations: recommendations.length > 0 ? recommendations : popular,
        expected: newReleases.length > 0 ? newReleases : popular,
      };
    } catch {
      return null;
    }
  }

  private async getMoverUzCatalog(filter: CatalogFilter): Promise<SearchResult | null> {
    try {
      const normalizedGenre = filter.genre ? normalizeGenreToId(filter.genre) || filter.genre : undefined;
      if (filter.type === 'erotica' || normalizedGenre) {
        return null;
      }

      let path = '/video/cinema';
      if (filter.type === 'animation') {
        path = filter.page > 1 ? `/video/anime?page=${filter.page}` : '/video/anime';
      } else if (filter.type === 'shows') {
        path = filter.page > 1 ? `/video/tv?page=${filter.page}` : '/video/tv';
      } else if (filter.page === 1 && filter.sort === 'last') {
        path = '/video/cinema';
      } else {
        path = `/video/cinema/interesting?page=${filter.page}`;
      }

      const html = await this.fetchMoverUzPage(`https://mover.uz${path}`);
      if (!html) return null;
      const items = this.parseMoverUzItems(html, filter.type);
      if (items.length === 0) return null;

      return {
        items,
        page: filter.page,
        hasMore: html.includes(`page=${filter.page + 1}`),
      };
    } catch {
      return null;
    }
  }

  private async searchMoverUz(query: string): Promise<MediaItem[]> {
    const cleanQ = query.trim();
    if (!cleanQ) return [];
    const html = await this.fetchMoverUzPage(
      `https://mover.uz/search?val=${encodeURIComponent(cleanQ)}`,
      4000
    );
    return html ? this.parseMoverUzItems(html, 'films') : [];
  }

  private async resolveMoverUzUrl(urlOrId: string, meta?: Partial<MediaItem>): Promise<string | null> {
    for (const c of [urlOrId, meta?.url, this.mediaUrlCache.get(urlOrId)]) {
      if (!c) continue;
      const codeM = c.match(/^(?:mover-|https?:\/\/(?:[a-z0-9-]+\.)?mover\.uz\/watch\/)([A-Za-z0-9_-]+)/i);
      if (codeM?.[1]) return `https://mover.uz/watch/${codeM[1]}`;
    }
    const query = cleanTitleForSearch(meta?.title || meta?.origTitle || '');
    if (!query) return null;
    const results = await this.searchMoverUz(query);
    const matched = pickBestMirrorMatch(results, meta);
    return matched ? matched.url : null;
  }

  private async getMoverUzDetails(urlOrId: string, meta?: Partial<MediaItem>): Promise<MediaDetails | null> {
    try {
      const watchUrl = await this.resolveMoverUzUrl(urlOrId, meta);
      if (!watchUrl) return null;
      const codeMatch = watchUrl.match(/\/watch\/([A-Za-z0-9_-]+)/);
      if (!codeMatch) return null;
      const code = codeMatch[1];
      const id = `mover-${code}`;
      this.mediaUrlCache.set(id, watchUrl);

      const [watchHtml, embedHtml] = await Promise.all([
        this.fetchMoverUzPage(watchUrl, 4500),
        this.fetchMoverUzPage(`https://mover.uz/video/embed/${code}`, 4500, watchUrl),
      ]);
      if (!watchHtml && !embedHtml) return null;

      const $ = cheerio.load(watchHtml || '');
      const rawTitle =
        $('meta[property="og:title"]').attr('content') ||
        $('h1').first().text().trim() ||
        meta?.title ||
        '';
      let title = cleanMirrorDisplayTitle(
        rawTitle.replace(/\s*\|\s*(?:Фильм|Сериал|Мультфильм|Аниме|ТВ[- ]?шоу|Шоу)(?:\s*\d{4})?\s*$/i, '')
      );
      let origTitle = meta?.origTitle || '';
      let year = meta?.year || 0;
      let country = meta?.country || '';
      let description = '';
      const genres: string[] = [];
      const directors: string[] = [];
      let actors: string[] = [];

      const descText = ($('.description').first().text() || $('meta[property="og:description"]').attr('content') || '')
        .replace(/\s+/g, ' ')
        .trim();
      const extractField = (label: string, stopLabels: string[]): string => {
        const stop = stopLabels.join('|');
        const re = new RegExp(`${label}\\s*:\\s*([\\s\\S]*?)(?=\\s*(?:${stop})\\s*:|$)`, 'i');
        const m = descText.match(re);
        return m?.[1]?.trim() || '';
      };
      const allLabels = [
        'Название',
        'Оригинальное название',
        'Год выпуска',
        'Жанр',
        'Выпущено',
        'Режиссер',
        'В ролях',
        'О фильме',
      ];
      const fTitle = extractField('Название', allLabels);
      if (fTitle) title = cleanMirrorDisplayTitle(fTitle);
      const fOrig = extractField('Оригинальное название', allLabels);
      if (fOrig) origTitle = fOrig;
      const fYear = extractField('Год выпуска', allLabels);
      const ym = fYear.match(/\b(19\d{2}|20\d{2})\b/) || rawTitle.match(/\b(19\d{2}|20\d{2})\b/);
      if (ym) year = parseInt(ym[1], 10);
      const fGenre = extractField('Жанр', allLabels);
      if (fGenre) {
        fGenre.split(',').map((g) => g.trim()).filter(Boolean).forEach((g) => genres.push(g));
      }
      const fCountry = extractField('Выпущено', allLabels);
      if (fCountry) country = fCountry;
      const fDirector = extractField('Режиссер', allLabels);
      if (fDirector) {
        fDirector.split(',').map((d) => d.trim()).filter(Boolean).forEach((d) => directors.push(d));
      }
      const fActors = extractField('В ролях', allLabels);
      if (fActors) {
        actors = fActors.split(',').map((a) => a.trim()).filter(Boolean);
      }
      const fAbout = extractField('О фильме', allLabels);
      description = fAbout || descText;

      if (!title) return null;

      let poster = $('meta[property="og:image"]').attr('content') || meta?.poster || '';
      if (poster && !poster.startsWith('http')) {
        poster = `https://mover.uz${poster.startsWith('/') ? '' : '/'}${poster}`;
      }

      const pjsMatch = (embedHtml || '').match(/new\s+Playerjs\s*\(\s*['"](#2[^'"]+)['"]/);
      const moverStreams = pjsMatch?.[1] ? this.decodeMoverPlayerjsFile(pjsMatch[1]) : [];
      if (moverStreams.length > 0) {
        const entry = { ts: Date.now(), streams: moverStreams, title };
        this.moverStreamCache.set(id, entry);
        this.moverStreamCache.set(watchUrl, entry);
      }

      let translators: Translator[] = moverStreams.length > 0
        ? [{ id: 1, name: 'Дубляж (Mover)', premium: false }]
        : [];
      let type: ContentType = meta?.type || 'films';
      if (/сериал/i.test(rawTitle)) type = 'series';
      else if (/аниме/i.test(rawTitle) || genres.some((g) => /аниме/i.test(g))) type = 'animation';
      else if (/мульт/i.test(rawTitle) || genres.some((g) => /мульт/i.test(g))) type = 'cartoons';

      const baseMeta: Partial<MediaItem> = { id, title, origTitle, year: year || undefined, type, poster };
      const [lordfilmInfo, kinogoInfo, rezkaOpenInfo] = await Promise.all([
        this.fetchLordfilmEnrichment(baseMeta, 3500).catch(() => null),
        this.fetchKinogoEnrichment(baseMeta, undefined, 3500).catch(() => null),
        this.fetchRezkaOpenEnrichment(baseMeta, undefined, 3500).catch(() => null),
      ]);

      if (lordfilmInfo?.translators?.length) {
        const beforeLf = translators;
        translators = this.mergeCrossMirrorTranslators(beforeLf, lordfilmInfo.translators, 5000);
        for (const tr of translators) {
          if (beforeLf.some((b) => b.id === tr.id)) continue;
          if (tr.sourceMirror === 'ShizaHD' && lordfilmInfo.shizaEmbedUrl) {
            this.recordTranslatorRoutes([id, watchUrl], beforeLf, [tr], {
              kind: 'lordfilm-shiza',
              url: lordfilmInfo.shizaEmbedUrl,
              pageUrl: lordfilmInfo.pageUrl,
              mirrorLabel: 'ShizaHD',
            });
          } else if (lordfilmInfo.balancerSrc) {
            this.recordTranslatorRoutes([id, watchUrl], beforeLf, [tr], {
              kind: 'lordfilm-balancer',
              url: lordfilmInfo.balancerSrc,
              pageUrl: lordfilmInfo.pageUrl,
              mirrorLabel: 'Lordfilm',
            });
          }
        }
      }
      if (kinogoInfo?.translators?.length) {
        const beforeKg = translators;
        translators = this.mergeCrossMirrorTranslators(beforeKg, kinogoInfo.translators, 1000);
        if (kinogoInfo.filmUrl) {
          this.recordTranslatorRoutes([id, watchUrl], beforeKg, translators, {
            kind: 'kinogo',
            url: kinogoInfo.filmUrl,
            mirrorLabel: 'Kinogo',
          });
        }
      }
      if (rezkaOpenInfo?.translators?.length) {
        const before = translators;
        translators = this.mergeCrossMirrorTranslators(translators, rezkaOpenInfo.translators, 3000);
        this.recordCrossMirrorCollapsTranslators([id, watchUrl], before, translators, rezkaOpenInfo.collapsUrl);
        if (rezkaOpenInfo.balancerSrc) {
          this.recordTranslatorRoutes([id, watchUrl], before, translators, {
            kind: 'rezka-balancer',
            url: rezkaOpenInfo.balancerSrc,
            pageUrl: rezkaOpenInfo.filmUrl,
            mirrorLabel: 'HDRezka',
          });
        }
      }
      if (translators.length === 0) {
        translators = [{ id: 1, name: 'Дубляж / Оригинал', premium: false }];
      }

      const seasons = mergeSeasons(lordfilmInfo?.seasons, kinogoInfo?.seasons, rezkaOpenInfo?.seasons);
      const isUnreleased =
        isUpcomingMediaItem({ title, year: year || undefined, type, url: watchUrl }) ||
        (moverStreams.length === 0 && !lordfilmInfo?.hasCleanStream && seasons.length === 0);

      const details: MediaDetails = {
        id,
        title,
        origTitle,
        poster,
        year: year || new Date().getFullYear(),
        country,
        genres,
        type,
        description,
        directors,
        actors,
        translators,
        seasons,
        similar: [],
        url: watchUrl,
        isUnreleased,
      };
      this.mediaCache.set(id, { id, title, origTitle, poster, year: year || undefined, type, url: watchUrl });
      this.mediaCache.set(watchUrl, { id, title, origTitle, poster, year: year || undefined, type, url: watchUrl });
      return details;
    } catch {
      return null;
    }
  }

  private async getMoverUzStream(urlOrId: string, meta?: Partial<MediaItem>): Promise<StreamData | null> {
    const watchUrl = await this.resolveMoverUzUrl(urlOrId, meta);
    if (!watchUrl) return null;
    const codeMatch = watchUrl.match(/\/watch\/([A-Za-z0-9_-]+)/);
    if (!codeMatch) return null;
    const id = `mover-${codeMatch[1]}`;

    const cached = this.moverStreamCache.get(id) || this.moverStreamCache.get(watchUrl);
    if (cached && Date.now() - cached.ts < 15 * 60 * 1000 && cached.streams.length > 0) {
      return { streams: cached.streams, subtitles: [], sourceName: 'Mover.uz' };
    }

    const embedHtml = await this.fetchMoverUzPage(`https://mover.uz/video/embed/${codeMatch[1]}`, 4500, watchUrl);
    const pjsMatch = (embedHtml || '').match(/new\s+Playerjs\s*\(\s*['"](#2[^'"]+)['"]/);
    const streams = pjsMatch?.[1] ? this.decodeMoverPlayerjsFile(pjsMatch[1]) : [];
    if (streams.length === 0) return null;

    this.moverStreamCache.set(id, { ts: Date.now(), streams, title: meta?.title });
    this.moverStreamCache.set(watchUrl, { ts: Date.now(), streams, title: meta?.title });
    return { streams, subtitles: [], sourceName: 'Mover.uz' };
  }

  private async getKinogoHomeSections() {
    try {
      const base = this.getKinogoBaseUrl();
      const routes = this.getKinogoRoutes(base);
      const [homeHtml, filmsHtml, seriesHtml, cartoonsHtml] = await Promise.all([
        this.fetchKinogoPage(`${base}/`),
        this.fetchKinogoPage(`${base}${routes.films}`),
        this.fetchKinogoPage(`${base}${routes.series}`),
        this.fetchKinogoPage(`${base}${routes.cartoons}`),
      ]);

      const homeItems = homeHtml ? this.parseKinogoItems(homeHtml, 'films', base) : [];
      const filmsItems = filmsHtml ? this.parseKinogoItems(filmsHtml, 'films', base) : [];
      const seriesItems = seriesHtml ? this.parseKinogoItems(seriesHtml, 'series', base) : [];
      const cartoonItems = cartoonsHtml ? this.parseKinogoItems(cartoonsHtml, 'cartoons', base) : [];

      if (homeItems.length === 0 && filmsItems.length === 0 && seriesItems.length === 0) {
        return null;
      }

      const popular = (homeItems.length > 0 ? homeItems : filmsItems).slice(0, 16);
      const topMovies = (filmsItems.length > 0 ? filmsItems : homeItems.filter((i) => i.type === 'films')).slice(0, 16);
      const topSeries = (seriesItems.length > 0 ? seriesItems : homeItems.filter((i) => i.type === 'series')).slice(0, 16);
      const newList = homeItems.filter((i) => (i.year || 0) >= 2024);
      const newReleases = (newList.length > 0 ? newList : popular).slice(0, 16);
      const recommendations = [...topMovies.slice(0, 8), ...cartoonItems.slice(0, 8)].slice(0, 16);
      const expectedList = homeItems.filter((i) => (i.year || 0) >= 2025);
      const expected = (expectedList.length > 0 ? expectedList : popular).slice(0, 16);
      const hero = topMovies[0] || popular[0] || topSeries[0];

      return {
        hero,
        popular,
        newReleases,
        topMovies: topMovies.length > 0 ? topMovies : popular,
        topSeries: topSeries.length > 0 ? topSeries : popular,
        recommendations: recommendations.length > 0 ? recommendations : popular,
        expected,
      };
    } catch {
      return null;
    }
  }

  private async getKinogoCatalog(filter: CatalogFilter): Promise<SearchResult | null> {
    try {
      const base = this.getKinogoBaseUrl();
      const normalizedGenre = filter.genre ? normalizeGenreToId(filter.genre) || filter.genre : undefined;
      const isErotica = filter.type === 'erotica' || normalizedGenre === 'erotica';
      const routeMap = this.getKinogoRoutes(base);
      const genreSlugs = this.isKinogoBiz(base) ? RezkaProvider.KINOGO_BIZ_GENRE_SLUGS : RezkaProvider.KINOGO_GENRE_SLUGS;
      const kgGenreSlug =
        normalizedGenre === 'erotica'
          ? 'erotika'
          : normalizedGenre
            ? genreSlugs[normalizedGenre] || normalizedGenre
            : '';
      const genrePath = kgGenreSlug ? `/${kgGenreSlug}/` : '';

      // Cartoons & anime with a specific genre: Kinogo's /cartoons/ and /anime/ cards expose full .sInfo genre links,
      // whereas generic /<genre>/ pages are mostly live-action films/series. Query type-specific listing + genre route and strictly intersect.
      if (
        (filter.type === 'cartoons' || filter.type === 'animation') &&
        normalizedGenre &&
        normalizedGenre !== 'animation'
      ) {
        const typeBasePath = filter.type === 'animation' ? routeMap.animation : routeMap.cartoons;
        const p1 = filter.page > 1 ? `${typeBasePath}page/${filter.page}/` : typeBasePath;
        const p2 = `${typeBasePath}page/${filter.page + 1}/`;
        const gPage = genrePath ? (filter.page > 1 ? `${genrePath}page/${filter.page}/` : genrePath) : '';

        const [html1, html2, gHtml] = await Promise.all([
          this.fetchKinogoPage(`${base}${p1}`),
          filter.page === 1 ? this.fetchKinogoPage(`${base}${p2}`) : Promise.resolve(null),
          gPage ? this.fetchKinogoPage(`${base}${gPage}`) : Promise.resolve(null),
        ]);

        const fromType = [
          ...(html1 ? this.parseKinogoItems(html1, filter.type, base) : []),
          ...(html2 ? this.parseKinogoItems(html2, filter.type, base) : []),
        ].filter(
          (it) =>
            it.type === filter.type &&
            extractItemGenreIds(it).includes(normalizedGenre)
        );
        const fromGenre = gHtml
          ? RezkaProvider.stampGenre(
              this.parseKinogoItems(gHtml, 'films', base).filter((it) => it.type === filter.type),
              normalizedGenre
            )
          : [];

        const combined = this.dedupeMediaItems([...fromGenre, ...fromType]);
        if (combined.length === 0) return null;
        return {
          items: combined,
          page: filter.page,
          hasMore: Boolean(html1?.includes(`/page/${filter.page + 1}/`) || gHtml?.includes(`/page/${filter.page + 1}/`)),
        };
      }

      const basePath = genrePath || (routeMap[filter.type] || '/films/');
      const pagePath = filter.page > 1 ? `${basePath}page/${filter.page}/` : basePath;
      let html = await this.fetchKinogoPage(`${base}${pagePath}`);
      if (!html && isErotica) {
        const xfPath =
          filter.page > 1
            ? `/xfsearch/%D1%8D%D1%80%D0%BE%D1%82%D0%B8%D0%BA%D0%B0/page/${filter.page}/`
            : '/xfsearch/%D1%8D%D1%80%D0%BE%D1%82%D0%B8%D0%BA%D0%B0/';
        html = await this.fetchKinogoPage(`${base}${xfPath}`);
      }
      if (!html) return null;

      let items = this.parseKinogoItems(html, genrePath ? 'films' : filter.type, base);
      if (normalizedGenre && genrePath) {
        items = RezkaProvider.stampGenre(items, normalizedGenre);
        // Kinogo genre pages mix films, series, cartoons, and anime — strictly enforce requested content type
        if (
          filter.type === 'films' ||
          filter.type === 'series' ||
          filter.type === 'cartoons' ||
          filter.type === 'animation' ||
          filter.type === 'shows'
        ) {
          items = items.filter((it) => it.type === filter.type);
        }
      }
      if (isErotica) {
        items = RezkaProvider.stampGenre(items, 'erotica').map((it) => ({
          ...it,
          ageRating: '18+',
        }));
      }
      if (items.length === 0) return null;

      return {
        items,
        page: filter.page,
        hasMore: html.includes(`/page/${filter.page + 1}/`),
      };
    } catch {
      return null;
    }
  }

  private getKinogoCandidateBases(excludeOrigin?: string): string[] {
    const primary = this.getKinogoBaseUrl();
    const workingKinogo = this.mirrors.filter((m) => this.isKinogo(m)).map((m) => m.replace(/\/$/, ''));
    const exclude = excludeOrigin ? excludeOrigin.replace(/\/$/, '').toLowerCase() : '';
    return Array.from(new Set([primary, ...workingKinogo, 'https://kinogo.film', 'https://kinogo.biz'])).filter(
      (b) => b.replace(/\/$/, '').toLowerCase() !== exclude
    );
  }

  private getRezkaOpenCandidateBases(excludeOrigin?: string): string[] {
    const exclude = excludeOrigin ? excludeOrigin.replace(/\/$/, '').toLowerCase() : '';
    const isRezkaFamily = (m: string) =>
      !this.isKinobase(m) && !this.isKinogo(m) && !this.isHdStudio(m) && !this.isMoverUz(m) && !this.isAnimeMirror(m);
    return Array.from(
      new Set(this.mirrors.filter((m) => isRezkaFamily(m)).map((m) => m.replace(/\/$/, '')))
    ).filter((b) => b.toLowerCase() !== exclude);
  }

  private async searchRezkaOnBase(base: string, cleanQ: string, timeoutMs = 4000): Promise<MediaItem[]> {
    const storyUrl = `${base}/?do=search&subaction=search&story=${encodeURIComponent(cleanQ)}`;
    const classicUrl = `${base}/search/?do=search&subaction=search&q=${encodeURIComponent(cleanQ)}`;
    // rezka.ac / rezka.ai are DLE mirrors that serve 404 on /search/?q= and 200 on /?do=search&subaction=search&story=
    const urls = this.isRezkaOpenMirror(base) ? [storyUrl, classicUrl] : [classicUrl, storyUrl];
    for (const url of urls) {
      try {
        const res = await appFetch(url, {
          headers: this.getHeaders(base),
          signal: createTimeoutSignal(timeoutMs),
        });
        if (!res.ok) continue;
        const html = await res.text();
        if (!html || this.isAntiBot(html)) continue;
        const $ = cheerio.load(html);
        const items: MediaItem[] = [];
        $('.b-content__inline_item').each((_, el) => {
          const item = this.parseItem($(el), $, base);
          if (item) items.push(item);
        });
        if (items.length > 0) return items;
      } catch {}
    }
    return [];
  }

  private async searchRezkaOpen(query: string, timeoutMs = 4000, excludeOrigin?: string): Promise<MediaItem[]> {
    const cleanQ = query.trim();
    if (!cleanQ) return [];
    const bases = this.getRezkaOpenCandidateBases(excludeOrigin);
    for (const base of bases) {
      const items = await this.searchRezkaOnBase(base, cleanQ, timeoutMs);
      if (items.length > 0) return items;
    }
    return [];
  }

  private async fetchRezkaOpenEnrichment(
    meta: Partial<MediaItem>,
    excludeOrigin?: string,
    timeoutMs = 3500
  ): Promise<{
    translators: Translator[];
    seasons?: Season[];
    collapsUrl?: string;
    balancerSrc?: string;
    filmUrl?: string;
  } | null> {
    const query = cleanTitleForSearch(meta?.title || meta?.origTitle || '');
    if (!query) return null;
    const bases = this.getRezkaOpenCandidateBases(excludeOrigin);
    if (bases.length === 0) return null;

    for (const base of bases) {
      try {
        const results = await this.searchRezkaOnBase(base, query, timeoutMs);
        if (results.length === 0) continue;
        const matched = pickBestMirrorMatch(results, meta);
        if (!matched?.url) continue;
        const pageRes = await appFetch(matched.url, {
          headers: this.getHeaders(base),
          signal: createTimeoutSignal(timeoutMs),
        });
        if (!pageRes.ok) continue;
        const html = await pageRes.text();
        if (!html || this.isAntiBot(html)) continue;
        const $ = cheerio.load(html);

        const nativeTranslators: Translator[] = [];
        $('#translators-list .b-translator__item').each((_, el) => {
          const tid = parseInt($(el).attr('data-translator_id') || '0', 10);
          const name = $(el).text().trim() || $(el).attr('title')?.trim() || '';
          if (tid && name) {
            nativeTranslators.push({ id: tid, name, premium: false, sourceMirror: 'HDRezka' });
          }
        });

        const em = html.match(COLLAPS_EMBED_URL_RE);
        const collapsUrl = em
          ? (em[0].startsWith('//') ? `https:${em[0]}` : em[0]).split('?')[0]
          : undefined;
        let balancerSrc: string | undefined;
        $('iframe').each((_, el) => {
          if (balancerSrc) return;
          const src = ($(el).attr('data-src') || $(el).attr('src') || '').trim();
          if (src.includes('balancer-api/iframe')) {
            balancerSrc = src.startsWith('//') ? `https:${src}` : src;
          }
        });

        const [collapsRes, balRes] = await Promise.allSettled([
          collapsUrl ? this.fetchCollapsPlayerData(collapsUrl).catch(() => null) : Promise.resolve(null),
          balancerSrc ? this.fetchBalancerTranslatorsAndSeasons(balancerSrc, timeoutMs) : Promise.resolve({ translators: [] as Translator[] }),
        ]);
        const collaps = collapsRes.status === 'fulfilled' ? collapsRes.value : null;
        const balInfo = balRes.status === 'fulfilled' ? balRes.value : { translators: [] as Translator[] };

        let translators: Translator[] = collaps?.translators?.length
          ? nativeTranslators.length > 0
            ? this.mergeCrossMirrorTranslators(collaps.translators.map((t) => ({ ...t, sourceMirror: 'Collaps' })), nativeTranslators, 0)
            : collaps.translators.map((t) => ({ ...t, sourceMirror: 'Collaps' }))
          : nativeTranslators;
        if (balInfo.translators?.length) {
          translators = this.mergeCrossMirrorTranslators(
            translators,
            balInfo.translators.map((t) => ({ ...t, sourceMirror: 'HDRezka' })),
            100
          );
        }
        const seasons = mergeSeasons(collaps?.seasons, balInfo.seasons);

        if (translators.length > 0 || seasons.length > 0 || collapsUrl || balancerSrc) {
          return {
            translators: this.filterCamRipTranslators(translators),
            seasons: seasons.length > 0 ? seasons : undefined,
            collapsUrl,
            balancerSrc,
            filmUrl: matched.url,
          };
        }
      } catch {}
    }
    return null;
  }

  private async searchKinogoOnBase(base: string, cleanQ: string): Promise<MediaItem[]> {
    const html = await this.fetchKinogoPage(`${base}/?do=search&subaction=search&story=${encodeURIComponent(cleanQ)}`, 4500);
    return html ? this.parseKinogoItems(html, 'films', base) : [];
  }

  private async searchKinogo(query: string): Promise<MediaItem[]> {
    const cleanQ = query.trim();
    if (!cleanQ) return [];
    for (const base of this.getKinogoCandidateBases()) {
      const items = await this.searchKinogoOnBase(base, cleanQ);
      if (items.length > 0) return items;
    }
    return [];
  }

  private async resolveKinogoUrl(urlOrId: string, meta?: Partial<MediaItem>, excludeOrigin?: string): Promise<string | null> {
    if (!excludeOrigin) {
      const normId = urlOrId.split('/').pop()?.split('-')[0] || urlOrId;
      for (const c of [urlOrId, meta?.url, this.mediaUrlCache.get(normId)]) {
        if (c && this.isKinogo(c)) {
          return c.startsWith('http') ? c : `${this.getKinogoBaseUrl()}${c.startsWith('/') ? '' : '/'}${c}`;
        }
      }
    }

    const query = cleanTitleForSearch(meta?.title || meta?.origTitle || '');
    if (!query) return null;

    // Try each Kinogo domain until pickBestMirrorMatch actually finds the title (don't stop on unrelated hits)
    for (const base of this.getKinogoCandidateBases(excludeOrigin)) {
      const results = await this.searchKinogoOnBase(base, query);
      if (results.length === 0) continue;
      const matched = pickBestMirrorMatch(results, meta);
      if (matched) return matched.url;
    }
    return null;
  }

  private extractBalancedJsonObject(src: string, openBraceIdx: number): string {
    if (openBraceIdx < 0 || src[openBraceIdx] !== '{') return '';
    let depth = 0;
    let inStr: string | null = null;
    let escaped = false;
    for (let i = openBraceIdx; i < src.length; i++) {
      const ch = src[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inStr = ch;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) return src.slice(openBraceIdx, i + 1);
      }
    }
    return '';
  }

  private extractHdvbEmbedUrl(html: string): string | null {
    if (!html) return null;
    const match = html.match(/(?:https?:)?\/\/[a-z0-9.-]+\/(?:movie|serial)\/[a-f0-9]{16,}\/iframe(?:\?[^"'\s<>]*)?/i);
    if (!match?.[0]) return null;
    const raw = match[0].replace(/&amp;/g, '&');
    return raw.startsWith('//') ? `https:${raw}` : raw;
  }

  private async extractHdvbPlayerTree(hdvbUrl: string, refererBase: string) {
    try {
      const embedRes = await appFetch(hdvbUrl, {
        headers: {
          'Referer': `${refererBase.replace(/\/$/, '')}/`,
          'User-Agent': BROWSER_USER_AGENT,
          'Accept-Language': 'ru-RU,ru;q=0.9',
        },
        signal: createTimeoutSignal(5000),
      });
      if (!embedRes.ok) return null;
      const embedHtml = await embedRes.text();
      if (!embedHtml || this.isAntiBot(embedHtml)) return null;

      let cfgJson = '';
      const inlineMatch = embedHtml.match(/new\s+HDVBPlayer\s*\(\s*(\{)/);
      if (inlineMatch && inlineMatch.index !== undefined) {
        const bracePos = embedHtml.indexOf('{', inlineMatch.index);
        cfgJson = this.extractBalancedJsonObject(embedHtml, bracePos);
      }
      if (!cfgJson) {
        const varMatch = embedHtml.match(/new\s+HDVBPlayer\s*\(\s*([a-zA-Z0-9_$]+)\s*\)/);
        if (varMatch?.[1]) {
          const declRe = new RegExp(`(?:var|let|const)\\s+${varMatch[1].replace(/\$/g, '\\$')}\\s*=\\s*\\{`);
          const declMatch = embedHtml.match(declRe);
          if (declMatch && declMatch.index !== undefined) {
            cfgJson = this.extractBalancedJsonObject(embedHtml, embedHtml.indexOf('{', declMatch.index));
          }
        }
      }
      if (!cfgJson) {
        const fallbackDecl = embedHtml.match(/(?:var|let|const)\s+(?:playerConfigs|p2aCon)\s*=\s*\{/i);
        if (fallbackDecl && fallbackDecl.index !== undefined) {
          cfgJson = this.extractBalancedJsonObject(embedHtml, embedHtml.indexOf('{', fallbackDecl.index));
        }
      }
      if (!cfgJson) return null;

      const cfg: any = JSON.parse(cfgJson);
      const rawFile = typeof cfg?.file === 'string' ? cfg.file.trim() : '';
      const key = typeof cfg?.key === 'string' ? cfg.key.trim() : '';
      if (!rawFile || !key) return null;

      const embedOrigin = new URL(hdvbUrl).origin;
      const translatorIdsByName = new Map<string, number>();
      const translators: Translator[] = [];
      const itemDataMap = new Map<string, string>();
      const seasons: Season[] = [];

      const registerTranslator = (rawName?: string): number => {
        const cleanName = String(rawName || 'Дубляж').replace(/<[^>]+>/g, '').trim() || 'Дубляж';
        let trId = translatorIdsByName.get(cleanName);
        if (!trId) {
          trId = translatorIdsByName.size + 1;
          translatorIdsByName.set(cleanName, trId);
          translators.push({
            id: trId,
            name: cleanName,
            premium: false,
            camrip: isCamRipText(cleanName),
          });
        }
        return trId;
      };

      if (rawFile.startsWith('~') || /^https?:\/\/.+\.m3u8/i.test(rawFile)) {
        const trId = registerTranslator('Дубляж');
        itemDataMap.set(`tr:${trId}`, rawFile);
        itemDataMap.set('default', rawFile);
      } else {
        const playlistUrl = rawFile.startsWith('http')
          ? rawFile
          : `${embedOrigin}${rawFile.startsWith('/') ? '' : '/'}${rawFile}`;
        const plRes = await appFetch(playlistUrl, {
          method: 'POST',
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            'Referer': hdvbUrl,
            'Origin': embedOrigin,
            'X-CSRF-TOKEN': key,
          },
          signal: createTimeoutSignal(5000),
        });
        if (!plRes.ok) return null;
        const plText = await plRes.text();
        const trimmed = plText.trim();
        if (trimmed.startsWith('http')) {
          const trId = registerTranslator('Дубляж');
          itemDataMap.set(`tr:${trId}`, trimmed);
          itemDataMap.set('default', trimmed);
        } else {
          const tree = JSON.parse(trimmed);
          if (!Array.isArray(tree) || tree.length === 0) return null;
          const hasFolders = tree.some((n: any) => Array.isArray(n?.folder));
          if (!hasFolders) {
            tree.forEach((node: any) => {
              if (!node?.file) return;
              const trId = registerTranslator(node.title);
              itemDataMap.set(`tr:${trId}`, String(node.file));
              if (!itemDataMap.has('default')) itemDataMap.set('default', String(node.file));
            });
          } else {
            tree.forEach((seasonNode: any, sIdx: number) => {
              const sTitle = String(seasonNode?.title || `Сезон ${sIdx + 1}`).replace(/<[^>]+>/g, '').trim();
              const sNumMatch = String(seasonNode?.id || sTitle).match(/\d+/);
              const sId = sNumMatch ? parseInt(sNumMatch[0], 10) : sIdx + 1;
              const episodes: Season['episodes'] = [];
              const epNodes = Array.isArray(seasonNode?.folder) ? seasonNode.folder : [];
              epNodes.forEach((epNode: any, epIdx: number) => {
                const epTitle = String(epNode?.title || `Серия ${epIdx + 1}`).replace(/<[^>]+>/g, '').trim();
                const epNumMatch = String(epNode?.episode || epTitle).match(/\d+/);
                const epId = epNumMatch ? parseInt(epNumMatch[0], 10) : epIdx + 1;
                if (Array.isArray(epNode?.folder)) {
                  epNode.folder.forEach((trNode: any) => {
                    if (!trNode?.file) return;
                    const trId = registerTranslator(trNode.title);
                    itemDataMap.set(`${trId}:${sId}:${epId}`, String(trNode.file));
                    if (!itemDataMap.has(`tr:${trId}`)) itemDataMap.set(`tr:${trId}`, String(trNode.file));
                    if (!itemDataMap.has(`${sId}:${epId}`)) itemDataMap.set(`${sId}:${epId}`, String(trNode.file));
                    if (!itemDataMap.has('default')) itemDataMap.set('default', String(trNode.file));
                  });
                } else if (epNode?.file) {
                  const trId = registerTranslator('Дубляж');
                  itemDataMap.set(`${trId}:${sId}:${epId}`, String(epNode.file));
                  itemDataMap.set(`${sId}:${epId}`, String(epNode.file));
                  if (!itemDataMap.has('default')) itemDataMap.set('default', String(epNode.file));
                }
                episodes.push({ id: epId, episodeId: epId, seasonId: sId, title: epTitle });
              });
              if (episodes.length > 0) seasons.push({ id: sId, title: sTitle, episodes });
            });
          }
        }
      }

      if (itemDataMap.size === 0) return null;
      const filteredTranslators = this.filterCamRipTranslators(
        translators.length > 0 ? translators : [{ id: 1, name: 'Дубляж', premium: false }]
      );
      return {
        ts: Date.now(),
        embedUrl: hdvbUrl,
        playerType: 'hdvb' as const,
        hdvbKey: key,
        translators: filteredTranslators,
        seasons: seasons.length > 0 ? seasons : undefined,
        itemDataMap,
      };
    } catch {
      return null;
    }
  }

  private async extractKinogoPlayerTree(filmUrl: string, preloadedHtml?: string) {
    const cached = this.kinogoPlayerCache.get(filmUrl);
    if (cached && Date.now() - cached.ts < 15 * 60 * 1000) {
      return cached;
    }

    const html = preloadedHtml || (await this.fetchKinogoPage(filmUrl, 5000));
    if (!html) return null;

    const base = this.getKinogoBaseUrl(filmUrl);
    const $ = cheerio.load(html);
    let embedUrl = '';
    $('iframe').each((_, el) => {
      if (embedUrl) return;
      const src = $(el).attr('data-src') || $(el).attr('src') || '';
      if (src.includes('cinemar.') || src.includes('/embed/')) {
        embedUrl = src.startsWith('//') ? `https:${src}` : src;
      }
    });

    let fileMatch: RegExpMatchArray | null = null;
    if (embedUrl) {
      try {
        const embedRes = await appFetch(embedUrl, {
          headers: { 'Referer': `${base}/`, 'User-Agent': BROWSER_USER_AGENT },
          signal: createTimeoutSignal(5000),
        });
        if (embedRes.ok) {
          const embedHtml = await embedRes.text();
          fileMatch = embedHtml.match(/["']?file["']?\s*:\s*["'](#2[^"']+)["']/i);
        }
      } catch {}
    }

    // Do not fall back to HDVB: HDVB bakes casino watermarks (Pinco Casino) and audio ads into its video streams.
    if (!fileMatch) {
      return null;
    }

    const tree = this.decodeCinemarFile(fileMatch[1]);
    if (!Array.isArray(tree) || tree.length === 0) return null;

    const translatorIdsByName = new Map<string, number>();
    const translators: Translator[] = [];
    const itemDataMap = new Map<string, string>();
    const seasons: Season[] = [];

    const registerTranslator = (rawName?: string): number => {
      const cleanName = String(rawName || 'Дубляж').replace(/<[^>]+>/g, '').trim() || 'Дубляж';
      let trId = translatorIdsByName.get(cleanName);
      if (!trId) {
        trId = translatorIdsByName.size + 1;
        translatorIdsByName.set(cleanName, trId);
        translators.push({
          id: trId,
          name: cleanName,
          premium: false,
          camrip: isCamRipText(cleanName),
        });
      }
      return trId;
    };

    const hasFolders = tree.some((n: any) => Array.isArray(n?.folder));
    if (!hasFolders) {
      tree.forEach((node: any) => {
        if (!node?.data) return;
        const trId = registerTranslator(node.title);
        itemDataMap.set(`tr:${trId}`, String(node.data));
        if (!itemDataMap.has('default')) itemDataMap.set('default', String(node.data));
      });
    } else {
      tree.forEach((seasonNode: any, sIdx: number) => {
        const sTitle = String(seasonNode?.title || `Сезон ${sIdx + 1}`).replace(/<[^>]+>/g, '').trim();
        const sNumMatch = sTitle.match(/\d+/);
        const sId = sNumMatch ? parseInt(sNumMatch[0], 10) : sIdx + 1;
        const episodes: Season['episodes'] = [];
        const epNodes = Array.isArray(seasonNode?.folder) ? seasonNode.folder : [];
        epNodes.forEach((epNode: any, epIdx: number) => {
          const epTitle = String(epNode?.title || `Серия ${epIdx + 1}`).replace(/<[^>]+>/g, '').trim();
          const epId = epIdx + 1;
          if (Array.isArray(epNode?.folder)) {
            epNode.folder.forEach((trNode: any) => {
              if (!trNode?.data) return;
              const trId = registerTranslator(trNode.title);
              itemDataMap.set(`${trId}:${sId}:${epId}`, String(trNode.data));
              if (!itemDataMap.has(`tr:${trId}`)) itemDataMap.set(`tr:${trId}`, String(trNode.data));
              if (!itemDataMap.has(`${sId}:${epId}`)) itemDataMap.set(`${sId}:${epId}`, String(trNode.data));
              if (!itemDataMap.has('default')) itemDataMap.set('default', String(trNode.data));
            });
          } else if (epNode?.data) {
            const trId = registerTranslator('Дубляж');
            itemDataMap.set(`${trId}:${sId}:${epId}`, String(epNode.data));
            itemDataMap.set(`${sId}:${epId}`, String(epNode.data));
            if (!itemDataMap.has('default')) itemDataMap.set('default', String(epNode.data));
          }
          episodes.push({ id: epId, episodeId: epId, seasonId: sId, title: epTitle });
        });
        if (episodes.length > 0) seasons.push({ id: sId, title: sTitle, episodes });
      });
    }

    const filteredTranslators = filterAllowedLanguageTranslators(
      this.filterCamRipTranslators(
        translators.length > 0 ? translators : [{ id: 1, name: 'Дубляж', premium: false }]
      )
    );
    if (filteredTranslators.length === 0) return null;
    const entry = {
      ts: Date.now(),
      embedUrl,
      playerType: 'cinemar' as const,
      hdvbKey: undefined as string | undefined,
      translators: filteredTranslators,
      seasons: seasons.length > 0 ? seasons : undefined,
      itemDataMap,
    };
    this.kinogoPlayerCache.set(filmUrl, entry);
    return entry;
  }

  /**
   * Enriches seasons, voiceovers, Collaps embed URL, and comments from Kinogo mirrors.
   * Tries each candidate Kinogo domain (kinogo.film / kinogo.biz) until it finds one with
   * a working Collaps embed or Cinemar player tree so playerless mirrors (e.g. DMCA-stripped
   * kinogo.biz pages) automatically fall back to the sibling Kinogo host.
   */
  private async fetchKinogoEnrichment(
    meta: Partial<MediaItem>,
    excludeOrigin?: string,
    timeoutMs = 4000
  ): Promise<{
    translators: Translator[];
    seasons?: Season[];
    comments: MediaReview[];
    collapsUrl?: string;
    filmUrl?: string;
  } | null> {
    const query = cleanTitleForSearch(meta?.title || meta?.origTitle || '');
    if (!query) return null;

    const isSeriesLike =
      meta?.type === 'series' ||
      meta?.type === 'animation' ||
      meta?.type === 'shows' ||
      /\bсезон\b/i.test(meta?.title || '');

    let fallbackComments: MediaReview[] = [];
    let hasBest = false;
    let bestTranslators: Translator[] = [];
    let bestSeasons: Season[] | undefined;
    let bestComments: MediaReview[] = [];
    let bestCollapsUrl: string | undefined;
    let bestCollapsSeasonsCount = 0;
    let bestFilmUrl: string | undefined;

    for (const base of this.getKinogoCandidateBases(excludeOrigin)) {
      const results = await this.searchKinogoOnBase(base, query);
      if (results.length === 0) continue;
      const matched = pickBestMirrorMatch(results, meta);
      if (!matched?.url) continue;

      const gHtml = await this.fetchKinogoPage(matched.url, timeoutMs);
      if (!gHtml) continue;

      const collapsMatch = gHtml.match(COLLAPS_EMBED_URL_RE);
      const collapsUrl = collapsMatch
        ? (collapsMatch[0].startsWith('//') ? `https:${collapsMatch[0]}` : collapsMatch[0]).split('?')[0]
        : undefined;

      const [collapsRes, treeRes] = await Promise.allSettled([
        collapsUrl ? this.fetchCollapsPlayerData(collapsUrl) : Promise.resolve(null),
        this.extractKinogoPlayerTree(matched.url, gHtml),
      ]);
      const collaps = collapsRes.status === 'fulfilled' ? collapsRes.value : null;
      const tree = treeRes.status === 'fulfilled' ? treeRes.value : null;
      const comments = this.parseKinogoComments(gHtml);
      if (comments.length > 0 && fallbackComments.length === 0) {
        fallbackComments = comments;
      }

      const seasons = mergeSeasons(collaps?.seasons, tree?.seasons);
      const collapsSeasonsCount = collaps?.seasons?.length || 0;
      const translators = (collaps?.translators?.length
        ? tree?.translators?.length
          ? this.mergeCrossMirrorTranslators(collaps.translators, tree.translators, 1000)
          : collaps.translators
        : tree?.translators || []).map((t) => ({ ...t, sourceMirror: t.sourceMirror || 'Kinogo' }));

      if (seasons.length > 0 || translators.length > 0 || collapsUrl) {
        hasBest = true;
        const mergedSeasons = mergeSeasons(bestSeasons, seasons);
        bestSeasons = mergedSeasons.length > 0 ? mergedSeasons : undefined;
        bestTranslators = bestTranslators.length
          ? translators.length > 0
            ? this.mergeCrossMirrorTranslators(bestTranslators, translators, 1000)
            : bestTranslators
          : translators;
        if (comments.length > 0) {
          bestComments = comments;
        } else if (bestComments.length === 0) {
          bestComments = fallbackComments;
        }
        const useNewCollaps = Boolean(
          collapsUrl && (!bestCollapsUrl || collapsSeasonsCount > bestCollapsSeasonsCount)
        );
        if (useNewCollaps) {
          bestCollapsUrl = collapsUrl;
          bestCollapsSeasonsCount = collapsSeasonsCount;
          bestFilmUrl = matched.url;
        } else if (!bestFilmUrl) {
          bestFilmUrl = matched.url;
        }

        // Stop early once we have multi-season data (or any playable film data)
        if (isSeriesLike ? mergedSeasons.length >= 2 : Boolean(collaps || translators.length > 0)) {
          return {
            translators: bestTranslators,
            seasons: bestSeasons,
            comments: bestComments,
            collapsUrl: bestCollapsUrl,
            filmUrl: bestFilmUrl,
          };
        }
      }
    }

    if (hasBest) {
      return {
        translators: bestTranslators,
        seasons: bestSeasons,
        comments: bestComments,
        collapsUrl: bestCollapsUrl,
        filmUrl: bestFilmUrl,
      };
    }

    return fallbackComments.length > 0 ? { translators: [], seasons: undefined, comments: fallbackComments } : null;
  }

  private async getKinogoDetails(urlOrId: string, meta?: Partial<MediaItem>): Promise<MediaDetails | null> {
    try {
      const filmUrl = await this.resolveKinogoUrl(urlOrId, meta);
      if (!filmUrl) return null;

      const html = await this.fetchKinogoPage(filmUrl, 5000);
      if (!html) return null;

      const base = this.getKinogoBaseUrl(filmUrl);
      const $ = cheerio.load(html);
      const idMatch = filmUrl.match(/\/(\d+)-/);
      const id = idMatch ? idMatch[1] : meta?.id || urlOrId;
      this.mediaUrlCache.set(id, filmUrl);

      const rawTitle = $('h1').first().text().trim() || meta?.title || '';
      const title = cleanMirrorDisplayTitle(rawTitle.replace(/\s*\(\d{4}\)\s*$/, '').trim());
      if (!title) return null;

      let poster =
        $('.fullStory .sPoster img, .sPoster img, .fullimg img, .fullstory__poster img, .movie_poster img, [itemprop="image"]').first().attr('data-src') ||
        $('.fullStory .sPoster img, .sPoster img, .fullimg img, .fullstory__poster img, .movie_poster img, [itemprop="image"]').first().attr('src') ||
        $('meta[property="og:image"]').attr('content') ||
        '';
      if (!poster || poster.startsWith('data:') || /no[-_]?image|blank\.|spacer\.|loading\./i.test(poster)) {
        poster = meta?.poster || '';
      }
      if (poster.startsWith('//')) {
        poster = `https:${poster}`;
      } else if (poster && !poster.startsWith('http')) {
        poster = `${base}${poster.startsWith('/') ? '' : '/'}${poster}`;
      }

      let country = meta?.country || '';
      let duration = '';
      const genres: string[] = [];
      const directors: string[] = [];
      let actors: string[] = [];
      let year = meta?.year || 0;

      $('.sInfo span').each((_, el) => {
        const txt = $(el).text().trim();
        if (txt.includes('Год выпуска:')) {
          const ym = txt.match(/\b(19\d{2}|20\d{2})\b/);
          if (ym) year = parseInt(ym[1], 10);
        } else if (txt.includes('Страна:')) {
          country = txt.replace('Страна:', '').trim();
        } else if (txt.includes('Продолжительность:')) {
          duration = txt.replace('Продолжительность:', '').trim();
        } else if (txt.includes('Жанр:')) {
          $(el).find('a').each((_, a) => {
            const g = $(a).text().trim();
            if (g && g !== 'Фильмы') genres.push(g);
          });
        } else if (txt.includes('Режиссер:')) {
          $(el).find('a').each((_, a) => {
            directors.push($(a).text().trim());
          });
        } else if (txt.includes('Актеры:')) {
          actors = txt.replace('Актеры:', '').split(',').map((s) => s.trim()).filter(Boolean);
        }
      });

      const kpMatch = $('.fullKP').text().match(/(\d+(?:\.\d+)?)/) || $('.movie__info').text().match(/КП:\s*(\d+(?:\.\d+)?)/i);
      const ratingKp = kpMatch ? parseFloat(kpMatch[1]) : undefined;
      const imdbMatch = $('.movie__info').text().match(/ИМДб:\s*(\d+(?:\.\d+)?)/i);
      const ratingImdb = imdbMatch ? parseFloat(imdbMatch[1]) : undefined;

      // Support kinogo.biz .movie__info / .nd-flex metadata layout
      const movieInfoText = $('.movie__info').text().replace(/\s+/g, ' ').trim();
      if (!year && movieInfoText) {
        const ym = movieInfoText.match(/Вышел в:\s*(19\d{2}|20\d{2})/i) || rawTitle.match(/\b(19\d{2}|20\d{2})\b/);
        if (ym) year = parseInt(ym[1], 10);
      }
      if (!country && movieInfoText) {
        const cm = movieInfoText.match(/Сняли в:\s*([^:]+?)(?=\s*(?:Жанры:|Длительность:|Премьера|Лучшее|Озвучки|Смотреть|$))/i);
        if (cm?.[1]) country = cm[1].trim();
      }
      if (!duration && movieInfoText) {
        const dm = movieInfoText.match(/Длительность:\s*([^:]+?)(?=\s*(?:Жанры:|Премьера|Лучшее|Озвучки|Смотреть|Комментарии|$))/i);
        if (dm?.[1]) duration = dm[1].trim();
      }
      if (genres.length === 0) {
        $('.nd-flex').each((_, el) => {
          const txt = $(el).text().replace(/\s+/g, ' ').trim();
          if (/^Жанры:/i.test(txt)) {
            const links = $(el).find('a');
            if (links.length > 0) {
              links.each((__, a) => {
                const g = $(a).text().trim();
                if (g && g !== 'Фильмы') genres.push(g);
              });
            } else {
              txt
                .replace(/^Жанры:/i, '')
                .split('/')
                .map((g) => g.trim())
                .filter((g) => g && g !== 'Фильмы')
                .forEach((g) => genres.push(g));
            }
          }
        });
      }

      const description =
        $('.fullStory p').first().text().trim() ||
        $('.description__block').first().text().trim() ||
        $('.excerpt').first().text().trim() ||
        $('meta[property="og:description"]').attr('content')?.trim() ||
        '';

      const inferredKinogoType: ContentType =
        genres.some((g) => /сериал/i.test(g)) || /\bсезон\b/i.test(title)
          ? 'series'
          : genres.some((g) => /аниме/i.test(g))
            ? 'animation'
            : genres.some((g) => /мультфильм/i.test(g))
              ? 'cartoons'
              : meta?.type || 'films';

      const kinogoCollapsMatch = html.match(COLLAPS_EMBED_URL_RE);
      const kinogoCollapsUrl = kinogoCollapsMatch
        ? (kinogoCollapsMatch[0].startsWith('//') ? `https:${kinogoCollapsMatch[0]}` : kinogoCollapsMatch[0]).split('?')[0]
        : null;
      if (kinogoCollapsUrl) {
        this.collapsEmbedUrlCache.set(id, kinogoCollapsUrl);
        this.collapsEmbedUrlCache.set(filmUrl, kinogoCollapsUrl);
      }

      const [kinogoCollapsRes, treeRes, criticReviewsRes, kbEnrichRes, kpReviewsRes] = await Promise.allSettled([
        kinogoCollapsUrl ? this.fetchCollapsPlayerData(kinogoCollapsUrl) : Promise.resolve(null),
        this.extractKinogoPlayerTree(filmUrl, html),
        this.fetchCriticReviews(title, year, { ratingRezka: ratingKp || meta?.rating, ratingKp, genres, directors, type: inferredKinogoType, origTitle: meta?.origTitle }),
        (async () => {
          if (!this.hasWorkingKinobase()) {
            return { translators: [] as Translator[], seasons: undefined as Season[] | undefined, kpId: undefined as string | undefined, poster: '' };
          }
          const kbUrl = await this.resolveKinobaseUrl('', { title, year, type: inferredKinogoType });
          if (!kbUrl) return { translators: [] as Translator[], seasons: undefined as Season[] | undefined, kpId: undefined as string | undefined, poster: '' };
          const kbPoster = this.mediaCache.get(kbUrl)?.poster || '';
          const pd = await this.extractKinobasePlayerData(kbUrl);
          if (!pd) return { translators: [] as Translator[], seasons: undefined as Season[] | undefined, kpId: undefined as string | undefined, poster: kbPoster };
          const parsed = pd.file ? this.parseKinobaseSeriesAndTranslators(pd.file) : { translators: [], seasons: undefined };
          return { translators: parsed.translators, seasons: parsed.seasons, kpId: pd.kpId, poster: kbPoster };
        })(),
        this.fetchKinopoiskReviews(title, year, meta?.origTitle, html, inferredKinogoType),
      ]);

      const kinogoCollaps = kinogoCollapsRes.status === 'fulfilled' ? kinogoCollapsRes.value : null;
      const tree = treeRes.status === 'fulfilled' ? treeRes.value : null;
      const criticReviews = criticReviewsRes.status === 'fulfilled' ? criticReviewsRes.value : [];
      const kbEnrich = kbEnrichRes.status === 'fulfilled' ? kbEnrichRes.value : null;
      const kbTranslators = kbEnrich?.translators || [];
      const kpReviews = kpReviewsRes.status === 'fulfilled' ? kpReviewsRes.value : [];
      const userComments = this.parseKinogoComments(html);

      const isSeries =
        Boolean(kinogoCollaps?.seasons && kinogoCollaps.seasons.length > 0) ||
        Boolean(tree?.seasons && tree.seasons.length > 0) ||
        Boolean(kbEnrich?.seasons && kbEnrich.seasons.length > 0) ||
        genres.some((g) => /сериал/i.test(g));
      const type: ContentType = isSeries
        ? 'series'
        : genres.some((g) => /аниме/i.test(g))
          ? 'animation'
          : genres.some((g) => /мультфильм/i.test(g))
            ? 'cartoons'
            : meta?.type || 'films';

      let pageKpId =
        kbEnrich?.kpId ||
        html.match(/kinopoisk\.ru\/(?:film|series)\/(\d+)/i)?.[1] ||
        html.match(/\/embed\/kp\/(\d+)/i)?.[1];
      let kpIdFromWiki = false;
      if (isSeries && !pageKpId) {
        pageKpId =
          (await this.resolveKinopoiskId(cleanTitleForSearch(title) || title, year, meta?.origTitle, undefined, 'series').catch(() => null)) ||
          undefined;
        kpIdFromWiki = Boolean(pageKpId);
      }
      if (pageKpId) {
        this.kpIdCache.set(id, pageKpId);
        this.kpIdCache.set(filmUrl, pageKpId);
      }

      const rawCollapsEnrich =
        kinogoCollaps || (isSeries && pageKpId ? await this.fetchCollapsPlayerData(pageKpId).catch(() => null) : null);
      // Never attach a movie-only Collaps entry to a series when kpId was resolved externally
      const collapsEnrich =
        rawCollapsEnrich && isSeries && kpIdFromWiki && !rawCollapsEnrich.isSeries ? null : rawCollapsEnrich;

      const initialMergedSeasons = isSeries
        ? mergeSeasons(kinogoCollaps?.seasons, tree?.seasons, kbEnrich?.seasons, collapsEnrich?.seasons)
        : kinogoCollaps?.seasons || tree?.seasons;

      // Enrich voiceovers & seasons in parallel from sibling Kinogo, working Rezka open mirrors, and Lordfilm CDN
      const isSeriesLikeKinogo =
        isSeries || inferredKinogoType === 'series' || inferredKinogoType === 'animation';
      const [siblingKinogoRes, rezkaEnrichRes, lordfilmEnrichRes] = await Promise.allSettled([
        this.fetchKinogoEnrichment(
          { title, origTitle: meta?.origTitle, year, type: inferredKinogoType },
          base,
          4500
        ),
        this.fetchRezkaOpenEnrichment({ title, origTitle: meta?.origTitle, year, type: inferredKinogoType }, base, 3500),
        this.fetchLordfilmEnrichment(
          { title, origTitle: meta?.origTitle, year, type: inferredKinogoType, country },
          4000
        ),
      ]);
      const siblingKinogo = siblingKinogoRes.status === 'fulfilled' ? siblingKinogoRes.value : null;
      const rezkaEnrich = rezkaEnrichRes.status === 'fulfilled' ? rezkaEnrichRes.value : null;
      const lordfilmEnrich = lordfilmEnrichRes.status === 'fulfilled' ? lordfilmEnrichRes.value : null;

      const bestKinogoCrossCollaps = [siblingKinogo, rezkaEnrich]
        .filter((e): e is NonNullable<typeof e> & { collapsUrl: string } => Boolean(e?.collapsUrl))
        .sort((a, b) => (b.seasons?.length || 0) - (a.seasons?.length || 0))[0];
      if (
        bestKinogoCrossCollaps?.collapsUrl &&
        (!kinogoCollapsUrl || (bestKinogoCrossCollaps.seasons?.length || 0) > (kinogoCollaps?.seasons?.length || 0))
      ) {
        this.collapsEmbedUrlCache.set(id, bestKinogoCrossCollaps.collapsUrl);
        this.collapsEmbedUrlCache.set(filmUrl, bestKinogoCrossCollaps.collapsUrl);
      }

      const baseTranslators = (kinogoCollaps?.translators?.length
        ? kinogoCollaps.translators
        : tree?.translators?.length
          ? tree.translators
          : siblingKinogo?.translators?.length
            ? siblingKinogo.translators
            : rezkaEnrich?.translators?.length
              ? rezkaEnrich.translators
              : [{ id: 1, name: 'Дубляж', premium: false }]).map((t) => ({
        ...t,
        sourceMirror: t.sourceMirror || (kinogoCollaps?.translators?.length ? 'Collaps' : 'Kinogo'),
      }));
      let translators = kbTranslators.length > 0
        ? this.mergeCrossMirrorTranslators(baseTranslators, kbTranslators, 2000)
        : baseTranslators;
      if (!kinogoCollaps?.translators?.length && collapsEnrich?.translators?.length) {
        const beforeCol = translators;
        translators = this.mergeCrossMirrorTranslators(translators, collapsEnrich.translators, 3000);
        if (pageKpId) {
          this.recordTranslatorRoutes([id, filmUrl], beforeCol, translators, {
            kind: 'collaps',
            url: pageKpId,
            mirrorLabel: 'Collaps',
          });
        }
      }
      if (siblingKinogo?.translators?.length) {
        const beforeSibling = translators;
        translators = this.mergeCrossMirrorTranslators(translators, siblingKinogo.translators, 3000);
        this.recordCrossMirrorCollapsTranslators([id, filmUrl], beforeSibling, translators, siblingKinogo.collapsUrl);
        if (siblingKinogo.filmUrl) {
          this.recordTranslatorRoutes([id, filmUrl], beforeSibling, translators, {
            kind: 'kinogo',
            url: siblingKinogo.filmUrl,
            mirrorLabel: 'Kinogo',
          });
        }
      }
      if (rezkaEnrich?.translators?.length) {
        const beforeRezka = translators;
        translators = this.mergeCrossMirrorTranslators(translators, rezkaEnrich.translators, 3000);
        this.recordCrossMirrorCollapsTranslators([id, filmUrl], beforeRezka, translators, rezkaEnrich.collapsUrl);
        if (rezkaEnrich.balancerSrc) {
          this.recordTranslatorRoutes([id, filmUrl], beforeRezka, translators, {
            kind: 'rezka-balancer',
            url: rezkaEnrich.balancerSrc,
            pageUrl: rezkaEnrich.filmUrl,
            mirrorLabel: 'HDRezka',
          });
        }
      }
      translators = this.filterCamRipTranslators(translators);

      let mergedSeasons = mergeSeasons(initialMergedSeasons, siblingKinogo?.seasons, rezkaEnrich?.seasons);

      const kinogoQualityMatch = html.match(/Качество[^<:]*:\s*(?:<[^>]+>\s*)*([^<\n]{2,40})/i);
      const rawKinogoQuality = kinogoQualityMatch?.[1]?.trim() || meta?.info || '';
      const hasRealTranslatorsBeforeLordfilm = Boolean(
        kinogoCollaps?.translators?.length ||
        tree?.translators?.length ||
        siblingKinogo?.translators?.length ||
        rezkaEnrich?.translators?.length ||
        kbTranslators.length
      );

      if (lordfilmEnrich?.translators?.length) {
        const lfTrs =
          hasRealTranslatorsBeforeLordfilm && hasRealCleanTranslator(translators)
            ? lordfilmEnrich.translators.filter((t) => !t.camrip && !isCamRipText(t.name))
            : lordfilmEnrich.translators;
        if (lfTrs.length > 0) {
          const beforeLf = hasRealTranslatorsBeforeLordfilm ? translators : [];
          translators = this.filterCamRipTranslators(
            this.mergeCrossMirrorTranslators(beforeLf, lfTrs, 5000)
          );
          for (const tr of translators) {
            if (beforeLf.some((b) => b.id === tr.id)) continue;
            if (tr.sourceMirror === 'ShizaHD' && lordfilmEnrich.shizaEmbedUrl) {
              this.recordTranslatorRoutes([id, filmUrl], beforeLf, [tr], {
                kind: 'lordfilm-shiza',
                url: lordfilmEnrich.shizaEmbedUrl,
                pageUrl: lordfilmEnrich.pageUrl,
                mirrorLabel: 'ShizaHD',
              });
            } else if (lordfilmEnrich.balancerSrc) {
              this.recordTranslatorRoutes([id, filmUrl], beforeLf, [tr], {
                kind: 'lordfilm-balancer',
                url: lordfilmEnrich.balancerSrc,
                pageUrl: lordfilmEnrich.pageUrl,
                mirrorLabel: 'Lordfilm',
              });
            }
          }
        }
      }
      if (lordfilmEnrich?.seasons?.length) {
        mergedSeasons = mergeSeasons(mergedSeasons, lordfilmEnrich.seasons);
      }
      const finalType: ContentType = mergedSeasons.length > 0 ? 'series' : type;

      const finalPoster = poster || kbEnrich?.poster || '';
      const fallbackBackdrop = kbEnrich?.poster || finalPoster;

      const kinogoPremiereMatch = movieInfoText.match(/Премьера[^:]*:\s*([^:]+?)(?=\s*(?:Жанры:|Длительность:|Лучшее|Озвучки|Смотреть|Сняли|Вышел|$))/i);
      const releaseDate = sanitizeReleaseDate(kinogoPremiereMatch?.[1]);
      const kinogoStatusText = $('.quality, .label, .status, .movie__quality').text().replace(/\s+/g, ' ').trim();
      // Kinogo renders <button class="js-player-trailer"> on released pages alongside the real player; only treat a page as trailer-only when no real player embed exists.
      const hasNonTrailerKinogoIframe = $('iframe[src], iframe[data-src]')
        .toArray()
        .some((el) => {
          const src = ($(el).attr('src') || $(el).attr('data-src') || '').trim();
          if (!src || src === 'about:blank' || src.startsWith('javascript:')) return false;
          return !/(?:youtube\.com|youtu\.be|youtube-nocookie|vimeo\.com|rutube\.ru|trailer|recaptcha|google\.com\/recaptcha|yastatic|doubleclick|googlesyndication)/i.test(src);
        });
      const hasKnownKinogoEmbed = Boolean(
        /cinemar\.cc\/embed\/|cinemap\.cc\/embed\//i.test(html)
      );
      const hasRealKinogoTranslators = Boolean(
        hasRealTranslatorsBeforeLordfilm || lordfilmEnrich?.translators?.length
      );
      const lordfilmHasCleanStream = this.hasCleanLordfilmStream(lordfilmEnrich);
      const hasRealKinogoEmbed = Boolean(
        hasKnownKinogoEmbed || (hasNonTrailerKinogoIframe && (hasRealKinogoTranslators || Boolean(rawKinogoQuality)))
      );
      const hasTrailerOnlyMarker =
        !hasRealKinogoEmbed &&
        Boolean(
          $('.video__trailer').length ||
          $('iframe[src*="youtube"], iframe[data-src*="youtube"]').length
        );
      const baseKinogoQualityText = hasTrailerOnlyMarker ? '' : rawKinogoQuality;
      const kinogoQualityText =
        lordfilmHasCleanStream && hasRealCleanTranslator(lordfilmEnrich?.translators) && isCamRipText(baseKinogoQualityText)
          ? ''
          : baseKinogoQualityText;
      const hasKinogoStream = Boolean(
        kinogoCollaps?.getEpisodeData?.()?.hls ||
        kinogoCollaps?.translators?.length ||
        kinogoCollaps?.seasons?.length ||
        tree?.translators?.length ||
        tree?.seasons?.length ||
        kbTranslators.length ||
        siblingKinogo?.seasons?.length ||
        lordfilmHasCleanStream ||
        (!hasTrailerOnlyMarker && hasRealKinogoEmbed)
      );
      const isUnreleased = detectUnreleasedMedia({
        year,
        releaseDate,
        statusText: kinogoStatusText,
        qualityText: kinogoQualityText,
        hasPlayableStream: hasKinogoStream,
        translators: hasKinogoStream && hasRealKinogoTranslators ? translators : [],
        antiBot: false,
      });
      if (isUnreleased) {
        this.registerUpcomingItems([{ id, url: filmUrl, title, year }]);
      }
      if (id && title) {
        this.mediaCache.set(id, {
          id,
          title,
          origTitle: meta?.origTitle || '',
          year,
          country,
          type: finalType,
          url: filmUrl,
          poster: finalPoster,
          ...(releaseDate ? { releaseDate } : {}),
          isUnreleased,
        });
      }

      return {
        id,
        title,
        origTitle: meta?.origTitle || '',
        poster: finalPoster,
        backdrop: fallbackBackdrop,
        year,
        country,
        genres,
        type: finalType,
        duration,
        ageRating: '',
        ratingRezka: ratingKp || ratingImdb || meta?.rating,
        ratingImdb,
        ratingKp,
        description,
        directors,
        actors,
        translators,
        currentTranslatorId: translators[0]?.id ?? 1,
        seasons: mergedSeasons.length > 0 ? mergedSeasons : tree?.seasons,
        similar: [],
        reviews: [...kpReviews, ...criticReviews, ...userComments],
        url: filmUrl,
        ...(releaseDate ? { releaseDate } : {}),
        isUnreleased,
        antiBot: false,
      };
    } catch {
      return null;
    }
  }

  private async getKinogoStream(
    filmUrl: string,
    params: {
      translatorId?: number;
      translatorName?: string;
      season?: number;
      episode?: number;
      strictTranslatorMatch?: boolean;
    }
  ): Promise<StreamData | null> {
    try {
      // Prefer clean ad-free Collaps embed on Kinogo pages over Cinemar/HDVB
      const filmIdMatch = filmUrl.match(/\/(\d+)-/);
      const filmId = filmIdMatch?.[1];
      let kinogoCollapsUrl =
        this.collapsEmbedUrlCache.get(filmUrl) || (filmId ? this.collapsEmbedUrlCache.get(filmId) : undefined);
      let preloadedHtml: string | undefined;
      if (!kinogoCollapsUrl) {
        const html = await this.fetchKinogoPage(filmUrl, 5000);
        if (html) {
          preloadedHtml = html;
          const m = html.match(COLLAPS_EMBED_URL_RE);
          if (m?.[0]) {
            kinogoCollapsUrl = (m[0].startsWith('//') ? `https:${m[0]}` : m[0]).split('?')[0];
            this.collapsEmbedUrlCache.set(filmUrl, kinogoCollapsUrl);
          }
        }
      }
      if (kinogoCollapsUrl) {
        const collapsStream = await this.getCollapsStream(kinogoCollapsUrl, {
          season: params.season,
          episode: params.episode,
          translatorName: params.translatorName,
          translatorId: params.translatorId,
          strictTranslatorMatch: params.strictTranslatorMatch,
        });
        if (collapsStream && collapsStream.streams.length > 0) {
          return collapsStream;
        }
      }

      const tree = await this.extractKinogoPlayerTree(filmUrl, preloadedHtml);
      if (!tree) return null;

      const sId = params.season || tree.seasons?.[0]?.id || 1;
      const eId = params.episode || tree.seasons?.[0]?.episodes?.[0]?.id || 1;
      const matchedByName = matchTranslatorByName(tree.translators, params.translatorName);
      if (params.strictTranslatorMatch && params.translatorName && !matchedByName) {
        return null;
      }
      const trId = matchedByName?.id || params.translatorId || tree.translators[0]?.id || 1;

      const isExplicitSeriesRequest = Boolean(tree.seasons?.length && params.season && params.episode);
      const targetData = isExplicitSeriesRequest
        ? params.strictTranslatorMatch && matchedByName
          ? tree.itemDataMap.get(`${trId}:${sId}:${eId}`)
          : tree.itemDataMap.get(`${trId}:${sId}:${eId}`) || tree.itemDataMap.get(`${sId}:${eId}`)
        : tree.itemDataMap.get(`${trId}:${sId}:${eId}`) ||
          tree.itemDataMap.get(`${sId}:${eId}`) ||
          tree.itemDataMap.get(`tr:${trId}`) ||
          tree.itemDataMap.get('default');
      if (!targetData) return null;

      const embedOrigin = new URL(tree.embedUrl).origin;
      if (tree.playerType === 'hdvb' && tree.hdvbKey) {
        let masterUrl = targetData.trim();
        if (!/^https?:\/\//i.test(masterUrl)) {
          const token = masterUrl.replace(/^~/, '');
          const tokenRes = await appFetch(`${embedOrigin}/playlist/${token}.txt`, {
            method: 'POST',
            headers: {
              'Referer': tree.embedUrl,
              'Origin': embedOrigin,
              'X-CSRF-TOKEN': tree.hdvbKey,
              'User-Agent': BROWSER_USER_AGENT,
            },
            signal: createTimeoutSignal(5000),
          });
          if (!tokenRes.ok) return null;
          masterUrl = (await tokenRes.text()).trim();
        }
        if (!/^https?:\/\//i.test(masterUrl)) return null;
        const streams = await this.fetchHlsMasterStreams(masterUrl, {
          'Referer': `${embedOrigin}/`,
          'User-Agent': BROWSER_USER_AGENT,
        });
        if (streams.length === 0) return null;
        return {
          streams,
          subtitles: [],
          isAlternative: true,
          sourceName: 'Kinogo HDVB',
        };
      }

      const res = await appFetch(`${embedOrigin}/api/playlist/load`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Referer': tree.embedUrl,
          'Origin': embedOrigin,
          'User-Agent': BROWSER_USER_AGENT,
        },
        body: JSON.stringify(targetData),
        signal: createTimeoutSignal(5000),
      });
      if (!res.ok) return null;

      const data: any = await res.json();
      const masterUrl = data?.file;
      if (!masterUrl || typeof masterUrl !== 'string') return null;

      const streams = await this.fetchHlsMasterStreams(masterUrl, {
        'Referer': `${embedOrigin}/`,
        'Origin': embedOrigin,
        'User-Agent': BROWSER_USER_AGENT,
      });

      const rawSub = typeof data?.subtitle === 'string'
        ? data.subtitle.replace(/(\[[^\]]+\])\/static\//g, `$1${embedOrigin}/static/`)
        : undefined;
      const subtitles = this.parseKinobaseSubtitles(rawSub);

      return {
        streams,
        subtitles,
        isAlternative: true,
        sourceName: 'Kinogo Cinemar',
      };
    } catch {
      return null;
    }
  }

  public async getHomeSections() {
    const mirror = this.activeMirror;
    if (
      this.homeSectionsCache &&
      this.homeSectionsCache.mirror === mirror &&
      Date.now() - this.homeSectionsCache.ts < 5 * 60 * 1000
    ) {
      return this.homeSectionsCache.data;
    }
    if (this.inFlightHomeSections && this.inFlightHomeSections.mirror === mirror) {
      return await this.inFlightHomeSections.promise;
    }
    const promise = Promise.all([
      this.getHomeSectionsUncached(),
      Promise.race([
        this.getUpcomingCatalog({ type: 'upcoming', page: 1 }).catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]),
    ])
      .then(([raw, upcomingRes]) => {
        if (!raw) return raw;
        const filterReleased = (list?: MediaItem[]) =>
          filterOutUpcomingItems(list || [], this.knownUpcomingIds, this.knownUpcomingKeys);
        const popular = filterReleased(raw.popular);
        const newReleases = filterReleased(raw.newReleases);
        const topMovies = filterReleased(raw.topMovies);
        const topSeries = filterReleased(raw.topSeries);
        const recommendations = filterReleased(raw.recommendations);
        const upcomingItems = upcomingRes?.items?.length
          ? upcomingRes.items.slice(0, 16)
          : (raw.expected || []).map((it: MediaItem) => ({ ...it, isUnreleased: true }));
        let hero = raw.hero;
        if (
          hero &&
          (isUpcomingMediaItem(hero) ||
            this.knownUpcomingIds.has(hero.id) ||
            this.knownUpcomingIds.has(hero.url) ||
            (normalizeUpcomingMatchKey(hero.title, hero.year) &&
              this.knownUpcomingKeys.has(normalizeUpcomingMatchKey(hero.title, hero.year))))
        ) {
          hero = recommendations[0] || popular[0] || newReleases[0] || hero;
        }
        const data = {
          ...raw,
          hero,
          popular,
          newReleases,
          topMovies,
          topSeries,
          recommendations,
          expected: upcomingItems,
        };
        if (raw !== FALLBACK_HOME_SECTIONS && this.activeMirror === mirror) {
          this.homeSectionsCache = { mirror, ts: Date.now(), data };
        }
        return data;
      })
      .finally(() => {
        if (this.inFlightHomeSections?.promise === promise) {
          this.inFlightHomeSections = null;
        }
      });
    this.inFlightHomeSections = { mirror, promise };
    return await promise;
  }

  private async fetchFallbackHomeSections(
    order: Array<'kinobase' | 'kinogo' | 'hdstudio' | 'mover'> = ['kinogo', 'hdstudio', 'mover', 'kinobase']
  ) {
    const activeOrder = order.filter((k) => k !== 'kinobase' || this.hasWorkingKinobase());
    const runners: Record<'kinobase' | 'kinogo' | 'hdstudio' | 'mover', Promise<any>> = {
      kinobase: activeOrder.includes('kinobase') ? this.getKinobaseHomeSections().catch(() => null) : Promise.resolve(null),
      kinogo: activeOrder.includes('kinogo') ? this.getKinogoHomeSections().catch(() => null) : Promise.resolve(null),
      hdstudio: activeOrder.includes('hdstudio') ? this.getHdStudioHomeSections().catch(() => null) : Promise.resolve(null),
      mover: activeOrder.includes('mover') ? this.getMoverUzHomeSections().catch(() => null) : Promise.resolve(null),
    };
    const results = await Promise.all(activeOrder.map((k) => runners[k]));
    return results.find(Boolean) || null;
  }

  private async getHomeSectionsUncached() {
    if (this.isMoverUz()) {
      const mHome =
        (await this.getMoverUzHomeSections()) ||
        (await this.fetchFallbackHomeSections(['kinogo', 'hdstudio', 'kinobase']));
      if (mHome) return mHome;
      return FALLBACK_HOME_SECTIONS;
    }
    if (this.isHdStudio()) {
      const hHome =
        (await this.getHdStudioHomeSections()) ||
        (await this.fetchFallbackHomeSections(['kinogo', 'mover', 'kinobase']));
      if (hHome) return hHome;
      return FALLBACK_HOME_SECTIONS;
    }
    if (this.isKinobase()) {
      const kHome =
        (await this.getKinobaseHomeSections()) ||
        (await this.fetchFallbackHomeSections(['kinogo', 'hdstudio', 'mover']));
      if (kHome) return kHome;
      return FALLBACK_HOME_SECTIONS;
    }
    if (this.isKinogo()) {
      const gHome =
        (await this.getKinogoHomeSections()) ||
        (await this.fetchFallbackHomeSections(['hdstudio', 'mover', 'kinobase']));
      if (gHome) return gHome;
      return FALLBACK_HOME_SECTIONS;
    }
    try {
      const html = await this.fetchHtml(this.activeMirror, 0, Math.min(this.timeoutMs, 6000));
      if (this.isAntiBot(html)) {
        console.warn('[RezkaProvider] Active mirror protected by anti-bot. Trying Kinobase / Kinogo / HDStudio fallback.');
        const kHome = await this.fetchFallbackHomeSections(['kinogo', 'hdstudio', 'mover', 'kinobase']);
        if (kHome) return kHome;
        return await this.fetchLiveRezkaHomeSections();
      }
      const $ = cheerio.load(html);

      const rawItems: MediaItem[] = [];
      $('.b-content__inline_item').each((_, el) => {
        const item = this.parseItem($(el), $);
        if (item && !rawItems.some((x) => x.id === item.id)) {
          this.mediaCache.set(item.url, item);
          this.mediaCache.set(item.id, item);
          rawItems.push(item);
        }
      });
      const allItems = this.filterNonCamRipItems(rawItems);

      if (allItems.length === 0) {
        console.warn('[RezkaProvider] Parsed 0 items from mirror. Trying Kinobase / Kinogo / HDStudio fallback.');
        const kHome = await this.fetchFallbackHomeSections(['kinogo', 'hdstudio', 'mover', 'kinobase']);
        if (kHome) return kHome;
        return await this.fetchLiveRezkaHomeSections();
      }

      // Fetch categories & recommendations directly from HDRezka in parallel
      const [recsDirect, popularDirect, newDirect, moviesDirect, seriesDirect] = await Promise.all([
        this.fetchItemsFromPath('/best/'),
        this.fetchItemsFromPath('/?filter=popular'),
        this.fetchItemsFromPath('/new/'),
        this.fetchItemsFromPath('/films/best/'),
        this.fetchItemsFromPath('/series/best/'),
      ]);

      const recommendations = recsDirect.length > 0
        ? recsDirect
        : allItems.filter((i) => (i.rating || 0) >= 7.0 || i.type === 'cartoons');

      const popular = popularDirect.length > 0
        ? popularDirect
        : allItems.slice(0, 16);

      const newReleases = newDirect.length > 0
        ? newDirect
        : allItems.slice(16, 32);

      const topMovies = moviesDirect.length > 0
        ? moviesDirect
        : allItems.filter((i) => i.type === 'films');

      const topSeries = seriesDirect.length > 0
        ? seriesDirect
        : allItems.filter((i) => i.type === 'series');

      const expected = allItems.filter((i) => (i.year || 0) >= 2025).length > 0
        ? allItems.filter((i) => (i.year || 0) >= 2025).slice(0, 16)
        : allItems.slice(32, 48);

      // Hero: pick top item from recommendations or popular
      let hero = recommendations[0] || popular[0] || allItems[0];
      if (hero?.url) {
        const cached = this.mediaCache.get(hero.url);
        if (cached?.info) {
          hero = { ...hero, info: cached.info };
        }
      }

      return {
        hero,
        popular: popular.slice(0, 16),
        newReleases: newReleases.slice(0, 16),
        topMovies: topMovies.slice(0, 16),
        topSeries: topSeries.slice(0, 16),
        recommendations: recommendations.slice(0, 16),
        expected: expected.slice(0, 16),
      };
    } catch (err) {
      console.warn('[RezkaProvider] Error fetching home sections, trying Kinobase / Kinogo / HDStudio:', err);
      const kHome = await this.fetchFallbackHomeSections(['kinogo', 'hdstudio', 'mover', 'kinobase']);
      if (kHome) return kHome;
      return await this.fetchLiveRezkaHomeSections();
    }
  }

  private isRezkaOpenMirror(url?: string): boolean {
    return /(?:^|\/\/)(?:www\.)?rezka\.(?:ac|ai)(?:\/|$)/i.test(url || this.activeMirror || '');
  }

  private getRezkaOpenMirrorOrigin(): string | null {
    if (this.isRezkaOpenMirror(this.activeMirror)) {
      return this.activeMirror.replace(/\/+$/, '');
    }
    const found = this.mirrors.find((m) => this.isRezkaOpenMirror(m));
    return found ? found.replace(/\/+$/, '') : null;
  }

  private async getRezkaOpenEroticaCatalog(
    filter: CatalogFilter,
    origin: string
  ): Promise<SearchResult | null> {
    try {
      const base = origin.replace(/\/+$/, '');
      const normalizedGenre = filter.genre ? normalizeGenreToId(filter.genre) || filter.genre : undefined;
      const subGenre = normalizedGenre && normalizedGenre !== 'erotica' ? normalizedGenre : undefined;
      const restrictType =
        filter.type === 'films' ||
        filter.type === 'series' ||
        filter.type === 'cartoons' ||
        filter.type === 'animation' ||
        filter.type === 'shows'
          ? filter.type
          : undefined;
      const sortQuery =
        filter.sort === 'popular'
          ? '?filter=popular'
          : filter.sort === 'watching'
            ? '?filter=watching'
            : '';

      const fetchAndParse = async (
        path: string,
        pageNum: number
      ): Promise<{ items: MediaItem[]; hasNext: boolean; ok: boolean }> => {
        try {
          const html = await this.fetchHtml(`${base}${path}${sortQuery}`, 1, Math.min(this.timeoutMs, 9000));
          if (!html || this.isAntiBot(html)) return { items: [], hasNext: false, ok: false };
          const $ = cheerio.load(html);
          const parsed: MediaItem[] = [];
          $('.b-content__inline_item').each((_, el) => {
            const item = this.parseItem($(el), $, base);
            if (item && !item.url.includes('/announce/')) {
              parsed.push(item);
            }
          });
          const hasNext =
            $('a .b-navigation__next, a.b-navigation__next, a:contains("Вперед"), a:contains("Вперёд")').length > 0 ||
            $(`.b-navigation a[href*="/page/${pageNum + 1}/"]`).length > 0;
          return { items: parsed, hasNext, ok: parsed.length > 0 };
        } catch {
          return { items: [], hasNext: false, ok: false };
        }
      };

      const needsPair = Boolean(restrictType || subGenre || filter.year);
      const startPage = needsPair ? (filter.page - 1) * 2 + 1 : filter.page;
      const xfPath1 = startPage > 1 ? `/xfsearch/18%2B/page/${startPage}/` : '/xfsearch/18%2B/';
      const xfPath2 = `/xfsearch/18%2B/page/${startPage + 1}/`;

      const [r1, r2] = await Promise.all([
        fetchAndParse(xfPath1, startPage),
        needsPair
          ? fetchAndParse(xfPath2, startPage + 1)
          : Promise.resolve({ items: [] as MediaItem[], hasNext: false, ok: false }),
      ]);

      // Source unreachable or anti-bot: return null so caller can try fallback mirrors.
      if (!r1.ok && !r2.ok) return null;

      let combined = this.dedupeMediaItems(this.filterNonCamRipItems([...r1.items, ...r2.items]));
      if (restrictType) {
        combined = combined.filter((it) => it.type === restrictType);
      }
      if (subGenre) {
        combined = combined.filter((it) => extractItemGenreIds(it).includes(subGenre));
      }
      if (filter.year) {
        combined = combined.filter((it) => it.year === filter.year);
      }

      if (combined.length === 0) {
        // Valid 0-match filter result on live mirror: return empty rather than falling through to broken /films/erotic/.
        return {
          items: [],
          page: filter.page,
          hasMore: false,
        };
      }

      combined = RezkaProvider.stampGenre(combined, 'erotica').map((it) => ({
        ...it,
        ageRating: '18+',
      }));

      return {
        items: combined,
        page: filter.page,
        hasMore: needsPair ? r2.hasNext : r1.hasNext,
      };
    } catch {
      return null;
    }
  }

  private async getUpcomingCatalog(filter: CatalogFilter): Promise<SearchResult> {
    if (
      filter.page === 1 &&
      !filter.genre &&
      this.upcomingCache &&
      Date.now() - this.upcomingCache.ts < 10 * 60 * 1000
    ) {
      return this.upcomingCache.data;
    }
    const pageSuffix = filter.page > 1 ? `page/${filter.page}/` : '';
    const normalizedGenre = filter.genre ? normalizeGenreToId(filter.genre) || filter.genre : undefined;

    const parseRezkaAnnounce = async (origin: string): Promise<SearchResult | null> => {
      try {
        const base = origin.replace(/\/+$/, '');
        const html = await this.fetchHtml(`${base}/announce/${pageSuffix}`, 0, Math.min(this.timeoutMs, 4500));
        if (!html || this.isAntiBot(html)) return null;
        const $ = cheerio.load(html);
        const items: MediaItem[] = [];
        $('.b-content__inline_item').each((_, el) => {
          const item = this.parseItem($(el), $, base);
          if (item) items.push({ ...item, isUnreleased: true });
        });
        if (items.length === 0) return null;
        const hasMore =
          $('a .b-navigation__next, a.b-navigation__next, a:contains("Вперед"), a:contains("Вперёд")').length > 0 ||
          $(`.b-navigation a[href*="/page/${filter.page + 1}/"]`).length > 0;
        return { items, page: filter.page, hasMore };
      } catch {
        return null;
      }
    };

    const parseKinogoUpcoming = async (origin: string): Promise<SearchResult | null> => {
      try {
        const base = origin.replace(/\/+$/, '');
        const html = await this.fetchKinogoPage(`${base}/skoro/${pageSuffix}`);
        if (!html) return null;
        const items = this.parseKinogoItems(html, 'films', base).map((it) => ({ ...it, isUnreleased: true }));
        if (items.length === 0) return null;
        return {
          items,
          page: filter.page,
          hasMore: html.includes(`/page/${filter.page + 1}/`),
        };
      } catch {
        return null;
      }
    };

    let result: SearchResult | null = null;
    if (this.isKinogo()) {
      result = await parseKinogoUpcoming('https://kinogo.biz');
    } else if (!this.isKinobase() && !this.isHdStudio() && !this.isMoverUz()) {
      result = await parseRezkaAnnounce(this.activeMirror);
    }

    if (!result) {
      const openRezka = this.getRezkaOpenMirrorOrigin() || 'https://rezka.ac';
      result = (await parseRezkaAnnounce(openRezka)) || (await parseKinogoUpcoming('https://kinogo.biz'));
    }

    if (!result) {
      return { items: [], page: filter.page, hasMore: false };
    }

    let items = this.dedupeMediaItems(result.items).map((it) => ({ ...it, isUnreleased: true }));
    this.registerUpcomingItems(items);
    if (normalizedGenre) {
      items = items.filter((it) => extractItemGenreIds(it).includes(normalizedGenre));
    }

    const finalRes = {
      items,
      page: filter.page,
      hasMore: result.hasMore,
    };
    if (filter.page === 1 && !filter.genre && items.length > 0) {
      this.upcomingCache = { ts: Date.now(), data: finalRes };
    }
    return finalRes;
  }

  public async getCatalog(filter: CatalogFilter): Promise<SearchResult> {
    if (filter.type === 'upcoming') {
      return await this.getUpcomingCatalog(filter);
    }
    const cacheKey = `${this.activeMirror}|${filter.type}|${filter.genre || ''}|${filter.sort || ''}|${filter.year || ''}|${filter.page}`;
    const cached = this.catalogCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 3 * 60 * 1000) {
      return cached.data;
    }
    const existing = this.inFlightCatalog.get(cacheKey);
    if (existing) {
      return await existing;
    }

    const mirrorSnapshot = this.activeMirror;
    const promise = this.getCatalogInner(filter)
      .then((res) => {
        const cleaned: SearchResult = {
          ...res,
          items: filterOutUpcomingItems(res.items || [], this.knownUpcomingIds, this.knownUpcomingKeys),
        };
        if (cleaned.items.length > 0 && this.activeMirror === mirrorSnapshot) {
          if (this.catalogCache.size >= 80) {
            const oldestKey = this.catalogCache.keys().next().value;
            if (oldestKey) this.catalogCache.delete(oldestKey);
          }
          this.catalogCache.set(cacheKey, { ts: Date.now(), data: cleaned });
        }
        return cleaned;
      })
      .finally(() => {
        if (this.inFlightCatalog.get(cacheKey) === promise) {
          this.inFlightCatalog.delete(cacheKey);
        }
      });

    this.inFlightCatalog.set(cacheKey, promise);
    return await promise;
  }

  private async getCatalogInner(filter: CatalogFilter): Promise<SearchResult> {
    const normalizedGenreEarly = filter.genre ? normalizeGenreToId(filter.genre) || filter.genre : undefined;
    const isEroticaEarly = filter.type === 'erotica' || normalizedGenreEarly === 'erotica';

    if (filter.type === 'animation') {
      const animeCat = await this.getAnimeMirrorCatalog(filter);
      if (animeCat && animeCat.items.length > 0) return animeCat;
    }
    if (this.isMoverUz()) {
      const openRezka = isEroticaEarly ? this.getRezkaOpenMirrorOrigin() : null;
      const mCat =
        (openRezka ? await this.getRezkaOpenEroticaCatalog(filter, openRezka) : null) ||
        (!filter.genre && !isEroticaEarly ? await this.getMoverUzCatalog(filter) : null) ||
        (await this.getKinogoCatalog(filter)) ||
        (this.hasWorkingKinobase() ? await this.getKinobaseCatalog(filter) : null) ||
        (filter.type === 'series' && !filter.genre ? await this.getHdStudioCatalog(filter) : null);
      if (mCat) return mCat;
      if (filter.genre || isEroticaEarly) return { items: [], page: filter.page, hasMore: false };
    }
    if (this.isHdStudio()) {
      const openRezka = isEroticaEarly ? this.getRezkaOpenMirrorOrigin() : null;
      const hCat =
        (openRezka ? await this.getRezkaOpenEroticaCatalog(filter, openRezka) : null) ||
        (filter.type === 'series' && !filter.genre ? await this.getHdStudioCatalog(filter) : null) ||
        (await this.getKinogoCatalog(filter)) ||
        (this.hasWorkingKinobase() ? await this.getKinobaseCatalog(filter) : null) ||
        (!filter.genre && !isEroticaEarly ? await this.getHdStudioCatalog(filter) : null);
      if (hCat) return hCat;
      if (filter.genre || isEroticaEarly) return { items: [], page: filter.page, hasMore: false };
    }
    if (this.isKinobase()) {
      const openRezka = isEroticaEarly ? this.getRezkaOpenMirrorOrigin() : null;
      const kCat =
        (openRezka ? await this.getRezkaOpenEroticaCatalog(filter, openRezka) : null) ||
        (await this.getKinobaseCatalog(filter)) ||
        (await this.getKinogoCatalog(filter)) ||
        (filter.type === 'series' && !filter.genre ? await this.getHdStudioCatalog(filter) : null);
      if (kCat) return kCat;
      if (filter.genre || isEroticaEarly) return { items: [], page: filter.page, hasMore: false };
    }
    if (this.isKinogo()) {
      const openRezka = isEroticaEarly ? this.getRezkaOpenMirrorOrigin() : null;
      const gCat =
        (openRezka ? await this.getRezkaOpenEroticaCatalog(filter, openRezka) : null) ||
        (await this.getKinogoCatalog(filter)) ||
        (this.hasWorkingKinobase() ? await this.getKinobaseCatalog(filter) : null) ||
        (filter.type === 'series' && !filter.genre ? await this.getHdStudioCatalog(filter) : null);
      if (gCat) return gCat;
      if (filter.genre || isEroticaEarly) return { items: [], page: filter.page, hasMore: false };
    }
    try {
      const normalizedGenre = normalizedGenreEarly;
      const isErotica = isEroticaEarly;
      const isOpenRezka = this.isRezkaOpenMirror(this.activeMirror);

      if (isErotica && isOpenRezka) {
        const eroticaCat = await this.getRezkaOpenEroticaCatalog(filter, this.activeMirror);
        if (eroticaCat) return eroticaCat;
      }

      const catSlug =
        filter.type === 'shows'
          ? 'show'
          : filter.type === 'erotica'
            ? 'films'
            : filter.type;
      let path = `/${catSlug}/`;
      if (isErotica) {
        path += 'erotic/';
      } else if (filter.genre) {
        path += `${filter.genre}/`;
      }
      // Open rezka.ac / rezka.ai mirrors return 404 on /best/ and /watching/ path segments; use query filter instead.
      let sortQuery = '';
      if (isOpenRezka) {
        if (filter.sort === 'popular') sortQuery = '?filter=popular';
        else if (filter.sort === 'watching') sortQuery = '?filter=watching';
      } else {
        if (filter.sort === 'popular') {
          path += 'best/';
        } else if (filter.sort === 'watching') {
          path += 'watching/';
        }
      }

      if (filter.year && !isOpenRezka) {
        path += `${filter.year}/`;
      }

      if (filter.page > 1) {
        path += `page/${filter.page}/`;
      }

      const targetUrl = `${this.activeMirror}${path}${sortQuery}`;
      const html = await this.fetchHtml(targetUrl, 0, Math.min(this.timeoutMs, 5000));
      if (this.isAntiBot(html)) {
        throw new Error('Anti-bot challenge active');
      }
      const $ = cheerio.load(html);

      const items: MediaItem[] = [];
      $('.b-content__inline_item').each((_, el) => {
        const item = this.parseItem($(el), $);
        if (item) items.push(item);
      });
      let cleanItems = filter.genre
        ? RezkaProvider.stampGenre(this.filterNonCamRipItems(items), normalizeGenreToId(filter.genre) || filter.genre)
        : this.filterNonCamRipItems(items);
      if (isErotica) {
        cleanItems = cleanItems.map((it) => ({
          ...it,
          ageRating: '18+',
          genres: it.genres && it.genres.length > 0 ? it.genres : ['Эротика 18+'],
        }));
      }

      if (cleanItems.length === 0) {
        throw new Error('No items parsed');
      }

      const hasMore =
        $('a .b-navigation__next, a.b-navigation__next, a:contains("Вперед"), a:contains("Вперёд")').length > 0 ||
        $(`.b-navigation a[href*="/page/${filter.page + 1}/"]`).length > 0;

      return {
        items: cleanItems,
        page: filter.page,
        hasMore,
      };
    } catch (err) {
      const openRezkaFallback =
        isEroticaEarly && !this.isRezkaOpenMirror(this.activeMirror) ? this.getRezkaOpenMirrorOrigin() : null;
      const kCat =
        (openRezkaFallback ? await this.getRezkaOpenEroticaCatalog(filter, openRezkaFallback) : null) ||
        (await this.getKinogoCatalog(filter)) ||
        (this.hasWorkingKinobase() ? await this.getKinobaseCatalog(filter) : null) ||
        (await this.getHdStudioCatalog(filter));
      if (kCat) return kCat;

      if (isEroticaEarly) {
        return {
          items: [],
          page: filter.page,
          hasMore: false,
        };
      }

      if (filter.genre) {
        const targetGid = normalizeGenreToId(filter.genre) || filter.genre.toLowerCase();
        const genreFallback = FALLBACK_ITEMS.filter(
          (i) => i.type === filter.type && extractItemGenreIds(i).includes(targetGid)
        );
        return {
          items: genreFallback,
          page: filter.page,
          hasMore: false,
        };
      }

      try {
        const queryTerm = filter.type === 'films' ? 'фильм' : filter.type === 'series' ? 'сериал' : filter.type === 'cartoons' ? 'мультфильм' : 'аниме';
        const liveCatalog = await this.searchAdvanced(queryTerm, filter.page);
        if (liveCatalog.items && liveCatalog.items.length > 0) {
          return liveCatalog;
        }
      } catch {}

      let fallback = FALLBACK_ITEMS.filter((i) => i.type === filter.type);
      if (fallback.length === 0) fallback = FALLBACK_ITEMS;
      return {
        items: fallback,
        page: filter.page,
        hasMore: false,
      };
    }
  }

  public static readonly POPULAR_TRANSLATORS: Record<number, string> = {
    1: 'Дубляж',
    56: 'HDRezka Studio',
    238: 'LostFilm',
    4: 'Оригинал (+субтитры)',
    111: 'AlexFilm',
    70: 'Кубик в Кубе',
    89: 'NewStudio',
    379: 'Red Head Sound',
    417: 'Flarrow Films',
    53: 'BaibaKo',
    62: 'TVShows',
    30: 'Кураж-Бамбей',
    2: 'Многоголосый закадровый',
    3: 'Двуголосый закадровый',
    5: 'Одноголосый закадровый',
    6: 'Субтитры',
    18: 'Украинский дубляж',
    54: 'Coldfilm',
    80: 'AniDUB',
    84: 'SHIZA Project',
    100: 'AniLibria',
    102: 'AniMedia',
    107: 'AnimeVost',
    110: 'Good People',
    115: 'HamsterStudio',
    145: 'IdeaFilm',
    244: 'RuDub',
    345: 'Невафильм',
    355: 'Пифагор',
    374: 'СВ-Дубль',
    430: 'HDRezka (18+)',
  };

  public async probeTranslators(mediaId: string, isMovie?: boolean, pageUrl?: string): Promise<Translator[]> {
    if (!mediaId) return [];
    // Only genuine HDRezka mirrors expose /ajax/get_cdn_series/; skip Collaps/Kinogo/HDStudio/Anime mirrors
    const mirrorsToTry = [this.activeMirror, ...this.mirrors.filter((m) => m !== this.activeMirror)].filter(
      (m) =>
        !this.isRezkaOpenMirror(m) &&
        !this.isKinogo(m) &&
        !this.isKinobase(m) &&
        !this.isHdStudio(m) &&
        !this.isMoverUz(m) &&
        !this.isAnimeMirror(m)
    );
    if (mirrorsToTry.length === 0) return [];
    const primaryMirrors = mirrorsToTry.slice(0, 2);
    const blockedMirrors = new Set<string>();
    const action = isMovie ? 'get_movie' : 'get_episodes';
    const trIds = Object.keys(RezkaProvider.POPULAR_TRANSLATORS).map(Number);

    const checkTr = async (trId: number, act: string): Promise<Translator | null> => {
      for (const mirror of primaryMirrors) {
        if (blockedMirrors.has(mirror)) continue;
        try {
          const formData = new URLSearchParams();
          formData.append('id', mediaId);
          formData.append('translator_id', trId.toString());
          formData.append('action', act);

          const res = await appFetch(`${mirror}/ajax/get_cdn_series/?t=${Date.now()}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
              'X-Requested-With': 'XMLHttpRequest',
              'Referer': pageUrl?.replace(/^https?:\/\/[^/]+/, mirror) || `${mirror}/`,
              'User-Agent': BROWSER_USER_AGENT,
            },
            body: formData.toString(),
            signal: createTimeoutSignal(2500),
          });

          if (!res.ok) continue;
          const text = await res.text();
          if (!text || text.trim().startsWith('<') || text.includes('<!doctype') || text.includes('<!DOCTYPE')) {
            if (this.isAntiBot(text)) {
              blockedMirrors.add(mirror);
            }
            continue;
          }
          const json = JSON.parse(text);
          if (json && json.success) {
            return {
              id: trId,
              name: RezkaProvider.POPULAR_TRANSLATORS[trId] || `Перевод #${trId}`,
              premium: false,
            };
          }
        } catch (_) {}
      }
      return null;
    };

    const results: Translator[] = [];
    const chunkSize = 6;
    for (let i = 0; i < trIds.length; i += chunkSize) {
      if (blockedMirrors.size >= primaryMirrors.length) break;
      const chunk = trIds.slice(i, i + chunkSize);
      const chunkRes = await Promise.all(chunk.map((id) => checkTr(id, action)));
      for (const item of chunkRes) {
        if (item) results.push(item);
      }
    }

    if (results.length === 0 && blockedMirrors.size < primaryMirrors.length) {
      const altAction = isMovie ? 'get_episodes' : 'get_movie';
      for (let i = 0; i < trIds.length; i += chunkSize) {
        if (blockedMirrors.size >= primaryMirrors.length) break;
        const chunk = trIds.slice(i, i + chunkSize);
        const chunkRes = await Promise.all(chunk.map((id) => checkTr(id, altAction)));
        for (const item of chunkRes) {
          if (item) results.push(item);
        }
      }
    }

    return results;
  }

  /**
   * Enrich any anime details (from Kinobase, Kinogo, HDStudio, AniLiberty, AnimeVost, etc.)
   * with full seasons, episodes (e.g. One Piece 1,180+ eps, Jujutsu Kaisen S1-S3), and CIS dubs
   * from YummyAnime + Anime365 so users never hit missing seasons or truncated episode lists.
   */
  public async enrichAnimeDetails(details: MediaDetails): Promise<MediaDetails> {
    if (!details || details.antiBot || details.url?.startsWith('upcoming://')) return details;
    const isAnime =
      details.type === 'animation' ||
      details.genres?.some((g) => /аниме|anime/i.test(g)) ||
      this.isAnimeMirror(details.id) ||
      this.isAnimeMirror(details.url);
    if (!isAnime) return details;

    const alreadyYummy = this.isYummyAnime(details.id) || this.isYummyAnime(details.url);
    const totalEps = (details.seasons || []).reduce((sum, s) => sum + (s.episodes?.length || 0), 0);
    // If already a rich multi-season YummyAnime card with episodes, no extra lookup needed
    if (alreadyYummy && totalEps > 0) return details;

    const safeOrig =
      details.origTitle && !RezkaProvider.NON_TITLE_SOURCE_RE.test(details.origTitle.trim())
        ? details.origTitle
        : undefined;
    const searchQuery = cleanTitleForSearch(details.title || safeOrig || '');
    const altQuery = cleanTitleForSearch(safeOrig || '');
    if (!searchQuery && !altQuery) return details;

    const [yummyEnrichRes, a365EnrichRes] = await Promise.allSettled([
      (async () => {
        if (alreadyYummy) return null;
        for (const q of [searchQuery, altQuery].filter((x, i, a) => x.length >= 2 && a.indexOf(x) === i)) {
          const hits = await this.searchYummyAnime(q);
          const match = this.pickBestAnimeMatch(hits, details.title, safeOrig, details.year);
          if (match) {
            return await this.getAnimeMirrorDetails(match.id, match);
          }
        }
        return null;
      })(),
      (async () => {
        if (this.isAnime365(details.id) || totalEps >= 100) return null;
        for (const q of [altQuery, searchQuery].filter((x, i, a) => x.length >= 2 && a.indexOf(x) === i)) {
          const hits = await this.searchAnime365(q);
          const match = this.pickBestAnimeMatch(hits, details.title, safeOrig, details.year);
          if (match) {
            return await this.getAnimeMirrorDetails(match.id, match);
          }
        }
        return null;
      })(),
    ]);

    const yummyDetails = yummyEnrichRes.status === 'fulfilled' ? yummyEnrichRes.value : null;
    const a365Details = a365EnrichRes.status === 'fulfilled' ? a365EnrichRes.value : null;
    if (!yummyDetails && !a365Details) return details;

    const prevLinks = this.animeMirrorLinkCache.get(details.id) || {};
    const yummyId = yummyDetails?.id?.match(/yani-(\d+)/i)?.[1] || prevLinks.yummyId;
    const anime365Id = a365Details?.id?.match(/anime365-(\d+)/i)?.[1] || prevLinks.anime365Id;
    if (yummyId || anime365Id) {
      this.animeMirrorLinkCache.set(details.id, { ...prevLinks, yummyId, anime365Id });
      if (details.url) this.animeMirrorLinkCache.set(details.url, { ...prevLinks, yummyId, anime365Id });
    }
    // Propagate season->id links from YummyAnime / Anime365 onto the primary details.id
    for (const sourceId of [yummyDetails?.id, a365Details?.id].filter(Boolean) as string[]) {
      const srcMap = this.animeSeasonMap.get(sourceId);
      if (srcMap) {
        for (const [sNum, link] of srcMap.entries()) {
          this.recordAnimeSeasonLink(details.id, sNum, link);
        }
      }
    }

    const mergedSeasons = mergeSeasons(details.seasons, yummyDetails?.seasons, a365Details?.seasons);
    let translators = details.translators || [];
    if (yummyDetails?.translators?.length) {
      translators = this.mergeCrossMirrorTranslators(translators, yummyDetails.translators, 4000);
    }

    return {
      ...details,
      translators: translators.length > 0 ? translators : details.translators,
      seasons: mergedSeasons.length > 0 ? mergedSeasons : details.seasons,
    };
  }

  private hasFreshDegradedLordfilm(): boolean {
    for (const e of this.lordfilmPlayerCache.values()) {
      if (e.degraded && Date.now() - e.ts < 15 * 1000) return true;
    }
    return false;
  }

  public async getDetails(urlOrId: string, meta?: Partial<MediaItem>): Promise<MediaDetails> {
    const cached = this.getCachedDetails(urlOrId);
    if (cached) return cached;

    const normId = this.extractCanonicalMediaId(urlOrId);
    const existing = this.inFlightDetails.get(urlOrId) || (normId ? this.inFlightDetails.get(normId) : undefined);
    if (existing) return await existing;

    const promise = this.getDetailsUncached(urlOrId, meta)
      .then((details) => this.enrichAnimeDetails(details))
      .then((details) => this.enrichUnreleasedReleaseDate(details))
      .then((details) => {
        const hasMissingSeriesSeasons =
          details?.type === 'series' && (!details.seasons || details.seasons.length === 0);
        const genericOnlyRe = /^(?:default|оригинал|original|оригинал\s*\/\s*по\s+умолчанию|по\s+умолчанию|дубляж\s*\/\s*оригинал)$/i;
        const hasOnlyGenericTranslators =
          !details?.translators?.length ||
          details.translators.every((t) => genericOnlyRe.test((t.name || '').trim()));
        if (
          details &&
          !details.antiBot &&
          !hasMissingSeriesSeasons &&
          !hasOnlyGenericTranslators &&
          !this.hasFreshDegradedLordfilm()
        ) {
          this.storeDetailsCache(urlOrId, details);
        }
        return details;
      })
      .finally(() => {
        this.inFlightDetails.delete(urlOrId);
        if (normId) this.inFlightDetails.delete(normId);
      });

    this.inFlightDetails.set(urlOrId, promise);
    if (normId) this.inFlightDetails.set(normId, promise);
    return await promise;
  }

  private async getDetailsUncached(urlOrId: string, meta?: Partial<MediaItem>): Promise<MediaDetails> {
    const normId = this.extractCanonicalMediaId(urlOrId);
    let cachedMeta = meta || this.mediaCache.get(urlOrId) || this.mediaCache.get(normId);

    if (!cachedMeta) {
      for (const item of this.mediaCache.values()) {
        if (item.url === urlOrId || item.id === normId || (normId && item.url?.includes(`/${normId}-`))) {
          cachedMeta = item;
          break;
        }
      }
    }

    // Route by explicit item URL/origin FIRST so clicking a Kinogo/HDStudio/Anime item works regardless of activeMirror
    const explicitUrl = urlOrId.startsWith('http') || urlOrId.startsWith('upcoming://')
      ? urlOrId
      : cachedMeta?.url || this.mediaUrlCache.get(urlOrId) || '';

    if (
      urlOrId.startsWith('upcoming://') ||
      explicitUrl.startsWith('upcoming://') ||
      /^upcoming-(?:tvmaze|wiki)-/i.test(urlOrId)
    ) {
      return await this.getUpcomingSyntheticDetails(urlOrId, explicitUrl, cachedMeta);
    }

    if (
      this.isAnimeMirror(urlOrId) ||
      this.isAnimeMirror(explicitUrl) ||
      /^(?:yani|aniliberty|animevost|anime365)-\d+$/i.test(urlOrId)
    ) {
      const ad = await this.getAnimeMirrorDetails(urlOrId, cachedMeta);
      if (ad) return ad;
    }

    if (this.isMoverUz(urlOrId) || this.isMoverUz(explicitUrl) || /^mover-/i.test(urlOrId)) {
      const md =
        (await this.getMoverUzDetails(urlOrId, cachedMeta)) ||
        (await this.getKinogoDetails(urlOrId, cachedMeta)) ||
        (this.hasWorkingKinobase() ? await this.getKinobaseDetails(urlOrId, cachedMeta) : null);
      if (md) return md;
    }

    if (this.isHdStudio(urlOrId) || this.isHdStudio(explicitUrl) || /^hdstudio-/i.test(urlOrId)) {
      const hd =
        (await this.getHdStudioDetails(urlOrId, cachedMeta)) ||
        (await this.getKinogoDetails(urlOrId, cachedMeta)) ||
        (this.hasWorkingKinobase() ? await this.getKinobaseDetails(urlOrId, cachedMeta) : null);
      if (hd) return hd;
    }

    if (this.isKinogo(urlOrId) || this.isKinogo(explicitUrl)) {
      const gd =
        (await this.getKinogoDetails(urlOrId, cachedMeta)) ||
        (this.hasWorkingKinobase() ? await this.getKinobaseDetails(urlOrId, cachedMeta) : null) ||
        (await this.getHdStudioDetails(urlOrId, cachedMeta));
      if (gd) return gd;
    }

    if (this.isKinobase(urlOrId) || this.isKinobase(explicitUrl)) {
      const kd =
        (await this.getKinobaseDetails(urlOrId, cachedMeta)) ||
        (await this.getKinogoDetails(urlOrId, cachedMeta)) ||
        (await this.getHdStudioDetails(urlOrId, cachedMeta));
      if (kd) return kd;
    }

    // Bare ID without explicit mirror URL -> route by activeMirror
    if (this.isMoverUz()) {
      const md =
        (await this.getMoverUzDetails(urlOrId, cachedMeta)) ||
        (await this.getKinogoDetails(urlOrId, cachedMeta)) ||
        (this.hasWorkingKinobase() ? await this.getKinobaseDetails(urlOrId, cachedMeta) : null);
      if (md) return md;
    }
    if (this.isHdStudio()) {
      const hd =
        (await this.getHdStudioDetails(urlOrId, cachedMeta)) ||
        (await this.getKinogoDetails(urlOrId, cachedMeta)) ||
        (this.hasWorkingKinobase() ? await this.getKinobaseDetails(urlOrId, cachedMeta) : null);
      if (hd) return hd;
    }
    if (this.isKinobase()) {
      const kd =
        (await this.getKinobaseDetails(urlOrId, cachedMeta)) ||
        (await this.getKinogoDetails(urlOrId, cachedMeta)) ||
        (await this.getHdStudioDetails(urlOrId, cachedMeta));
      if (kd) return kd;
    }
    if (this.isKinogo()) {
      const gd =
        (await this.getKinogoDetails(urlOrId, cachedMeta)) ||
        (this.hasWorkingKinobase() ? await this.getKinobaseDetails(urlOrId, cachedMeta) : null) ||
        (await this.getHdStudioDetails(urlOrId, cachedMeta));
      if (gd) return gd;
    }

    try {
      let targetUrl = cachedMeta?.url || urlOrId;
      if (!targetUrl.includes('.html')) {
        const cachedCanonical = this.mediaUrlCache.get(normId);
        if (cachedCanonical && cachedCanonical.includes('.html')) {
          targetUrl = cachedCanonical;
        } else {
          for (const item of this.mediaCache.values()) {
            if ((item.id === normId || item.url?.includes(`/${normId}-`)) && item.url?.includes('.html')) {
              targetUrl = item.url;
              break;
            }
          }
        }

        if (!targetUrl.includes('.html')) {
          const rawTitle = cachedMeta?.title || meta?.title || meta?.origTitle || '';
          const query = rawTitle.split('/')[0].replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
          if (query) {
            try {
              const searchResults = await this.searchFast(query);
              const found = searchResults.find(
                (r) => r.id === normId || (normId && r.url?.includes(`/${normId}-`))
              );
              if (found && found.url) {
                targetUrl = found.url;
              }
            } catch {}
          }
        }
      }

      if (!targetUrl.startsWith('http')) {
        targetUrl = targetUrl.startsWith('/') ? `${this.activeMirror}${targetUrl}` : `${this.activeMirror}/${targetUrl}`;
      }
      this.mediaUrlCache.set(normId, targetUrl);
      if (cachedMeta) cachedMeta.url = targetUrl;

      // Extract the path so we can try other mirrors
      let urlPath = '';
      try {
        urlPath = new URL(targetUrl).pathname;
      } catch {
        urlPath = targetUrl.replace(/^https?:\/\/[^/]+/, '');
      }

      // Try active mirror first, then up to 3 backup mirrors in parallel to find one not behind anti-bot
      let html = '';
      try {
        const activeTryUrl = urlPath ? `${this.activeMirror}${urlPath}` : targetUrl;
        html = await this.fetchHtml(activeTryUrl, 0);
      } catch {}

      if (!html || this.isAntiBot(html)) {
        const backupMirrors = this.mirrors.filter((m) => m !== this.activeMirror).slice(0, 3);
        if (backupMirrors.length > 0) {
          const results = await Promise.allSettled(
            backupMirrors.map(async (mirror) => {
              const tryUrl = urlPath ? `${mirror}${urlPath}` : targetUrl;
              const res = await appFetch(tryUrl, {
                headers: this.getHeaders(mirror),
                signal: createTimeoutSignal(4000),
              });
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              const body = await res.text();
              if (!body || this.isAntiBot(body)) throw new Error('Anti-bot');
              return body;
            })
          );
          const good = results.find((r): r is PromiseFulfilledResult<string> => r.status === 'fulfilled');
          if (good) {
            html = good.value;
          }
        }
      }

      if (this.isAntiBot(html) || !html) {
        const kd =
          (await this.getKinobaseDetails(urlOrId, cachedMeta)) ||
          (await this.getKinogoDetails(urlOrId, cachedMeta)) ||
          (await this.getHdStudioDetails(urlOrId, cachedMeta));
        if (kd) return kd;

        // All mirrors are behind the bot check: probe working translators from AJAX stream endpoint
        const fb = getFallbackDetails(urlOrId, cachedMeta);
        fb.antiBot = true;
        if (fb.id) {
          try {
            const probed = await this.probeTranslators(fb.id, fb.type === 'films', targetUrl);
            if (probed.length > 0) {
              fb.translators = probed;
              const preferred = probed.find((t) => t.id === 1) || probed.find((t) => t.id === 56) || probed[0];
              fb.currentTranslatorId = preferred.id;
              if (fb.type === 'series' || fb.type === 'animation' || fb.type === 'cartoons') {
                const loaded = await this.getSeriesEpisodes(fb.id, fb.currentTranslatorId);
                if (loaded && loaded.length > 0) fb.seasons = loaded;
              }
            }
          } catch {}
        }
        return fb;
      }
      const $ = cheerio.load(html);

      const id = $('#post_id').attr('value') ||
                 $('#send-video-issue').attr('data-id') ||
                 $('#user-favorites-holder').attr('data-post_id') ||
                 normId;

      const title = cleanMirrorDisplayTitle($('.b-post__title h1, .b-post__title').first().text().trim());
      if (!title) {
        return getFallbackDetails(urlOrId, cachedMeta);
      }
      let pageOrigin = this.activeMirror;
      if (/^https?:\/\//i.test(targetUrl)) {
        try {
          pageOrigin = new URL(targetUrl).origin;
        } catch {}
      }
      const origTitle = $('.b-post__origtitle').first().text().trim();
    const poster = this.pickImageUrl($('.b-sidecover img').first(), pageOrigin);
    const backdrop = this.resolveMediaUrl($('.b-sidecover a').first().attr('href'), pageOrigin) || poster;
    const description = $('.b-post__description_text').first().text().trim();

    const embfMatch = html.match(COLLAPS_EMBED_URL_RE);
    const rezkaEmbedUrl = embfMatch
      ? embfMatch[0].startsWith('//')
        ? `https:${embfMatch[0]}`
        : embfMatch[0]
      : undefined;
    if (rezkaEmbedUrl) {
      this.collapsEmbedUrlCache.set(id, rezkaEmbedUrl);
      this.collapsEmbedUrlCache.set(targetUrl, rezkaEmbedUrl);
    }

    // Parse info table
    let year = 0;
    let releaseDate = '';
    let qualityText = '';
    let country = '';
    let duration = '';
    let ageRating = '';
    const genres: string[] = [];
    const directors: string[] = [];
    const actors: string[] = [];

    $('.b-post__info tr').each((_, row) => {
      const rowText = $(row).text();
      const tdText = $(row).find('td').last().text().trim();

      if (rowText.includes('Дата выхода') || rowText.includes('Премьера') || rowText.includes('Год')) {
        if ((rowText.includes('Дата выхода') || rowText.includes('Премьера')) && tdText && !releaseDate) {
          releaseDate = sanitizeReleaseDate(tdText);
        }
        const yMatch = tdText.match(/\b(19\d{2}|20\d{2})\b/);
        if (yMatch && !year) year = parseInt(yMatch[1], 10);
      } else if (rowText.includes('В качестве') || rowText.includes('Качество')) {
        if (tdText && !qualityText) qualityText = tdText.replace(/\s+/g, ' ').trim();
      } else if (rowText.includes('Страна')) {
        country = tdText;
      } else if (rowText.includes('Жанр')) {
        $(row).find('td').last().find('a').each((_, a) => {
          genres.push($(a).text().trim());
        });
      } else if (rowText.includes('Время')) {
        duration = tdText;
      } else if (rowText.includes('Возраст')) {
        ageRating = tdText;
      } else if (rowText.includes('Режиссер') || rowText.includes('Режиссёр')) {
        $(row).find('td').last().find('a').each((_, a) => {
          directors.push($(a).text().trim());
        });
      } else if (rowText.includes('В ролях')) {
        $(row).find('td').last().find('a').each((_, a) => {
          actors.push($(a).text().trim());
        });
      }
    });

    // Ratings
    let ratingRezka: number | undefined;
    let ratingImdb: number | undefined;
    let ratingKp: number | undefined;

    $('.b-post__rates .b-post__info_rates').each((_, r) => {
      const text = $(r).text();
      const val = parseFloat($(r).find('.bold').text().trim());
      if (text.includes('IMDb')) ratingImdb = val;
      else if (text.includes('Кинопоиск')) ratingKp = val;
      else ratingRezka = val;
    });

    // Detect type
    const ogType = $('meta[property="og:type"]').attr('content') || '';
    let type: ContentType = 'films';
    if (ogType.includes('tv_series') || targetUrl.includes('/series/')) {
      type = 'series';
    } else if (targetUrl.includes('/cartoons/')) {
      type = 'cartoons';
    } else if (targetUrl.includes('/animation/')) {
      type = 'animation';
    }

    // Translators: the list holds <li> or <a> items depending on the mirror
    const translators: Translator[] = [];
    let currentTranslatorId = 0;
    const translatorSelector = '#translators-list [data-translator_id], .b-translator__list [data-translator_id], .b-translators__list [data-translator_id], [data-translator_id]';
    $(translatorSelector).each((_, el) => {
      const trId = parseInt($(el).attr('data-translator_id') || '0', 10);
      const titleAttr = $(el).attr('title') || '';
      const textAttr = $(el).text() || '';
      let trName = (titleAttr || textAttr).replace(/\s+/g, ' ').trim();
      if (!trName || trName.length < 2) {
        trName = RezkaProvider.POPULAR_TRANSLATORS[trId] || `Перевод #${trId}`;
      }
      if (trId > 0 && !translators.some((t) => t.id === trId)) {
        const flagImg = $(el).find('img').first();
        const flagText = `${flagImg.attr('alt') || ''} ${flagImg.attr('title') || ''}`.trim();
        const flagSrc = (flagImg.attr('src') || '').trim();
        // Check alt/title before filename; in flag icon packs uk.png is United Kingdom while ua.png is Ukraine
        const detectedFlagLang: Translator['lang'] =
          flagText || flagSrc
            ? /укра|ukrain|(?<![a-zа-яёіїєґ])(?:укр|ua)(?![a-zа-яёіїєґ])/i.test(flagText)
              ? 'uk'
              : /англ|english|(?<![a-zа-яёіїєґ])(?:eng|en)(?![a-zа-яёіїєґ])/i.test(flagText)
                ? 'en'
                : /русс|російськ|российск|russian|(?<![a-zа-яёіїєґ])(?:rus|ru)(?![a-zа-яёіїєґ])/i.test(flagText)
                  ? 'ru'
                  : /польск|polish|немецк|німецьк|german|француз|french|испанск|іспанськ|spanish|итальян|італійськ|italian|турецк|турецьк|turkish|японск|японськ|japanese|корейск|корейськ|korean|китайск|китайськ|chinese|казахск|kazakh|белорус|білорус|belarus|узбек|uzbek/i.test(flagText)
                    ? 'other'
                    : /(?:\/|^|_|-)(?:ua|ukr)\.[a-z]+(?:$|\?)/i.test(flagSrc)
                      ? 'uk'
                      : /(?:\/|^|_|-)(?:en|eng|gb|us|uk)\.[a-z]+(?:$|\?)/i.test(flagSrc)
                        ? 'en'
                        : /(?:\/|^|_|-)(?:ru|rus)\.[a-z]+(?:$|\?)/i.test(flagSrc)
                          ? 'ru'
                          : /(?:\/|^|_|-)(?:pl|de|fr|es|it|tr|jp|ja|kr|ko|cn|zh|kz|kk|by|uz)\.[a-z]+(?:$|\?)/i.test(flagSrc)
                            ? 'other'
                            : undefined
            : undefined;
        translators.push({
          id: trId,
          name: trName,
          premium: $(el).hasClass('b-prem_translator'),
          camrip: $(el).attr('data-camrip') === '1',
          ads: $(el).attr('data-ads') === '1',
          director: $(el).attr('data-director') === '1',
          ...(detectedFlagLang ? { lang: detectedFlagLang } : {}),
        });
        if ($(el).hasClass('active') || $(el).hasClass('current')) currentTranslatorId = trId;
      }
    });

    // Some mirrors render translator choices only in the player's initialization script.
    if (translators.length === 0) {
      const scriptText = $('script').map((_, script) => $(script).html() || '').get().join('\n');
      const translatorIds = new Set<number>();
      for (const match of scriptText.matchAll(/(?:translator_id|translatorId|translator)\s*[=:]\s*["']?(\d+)/gi)) {
        const trId = Number(match[1]);
        if (trId > 0) translatorIds.add(trId);
      }
      for (const trId of translatorIds) {
        translators.push({ id: trId, name: RezkaProvider.POPULAR_TRANSLATORS[trId] || `Перевод #${trId}`, premium: false });
      }
    }

    // The player init script always carries the default translator of the page
    const matchTr = $('script').text().match(/initCDN(?:Series|Movies)Events\(\s*\d+\s*,\s*(\d+)/i);
    const pageTranslatorId = matchTr ? parseInt(matchTr[1], 10) : 0;

    // Single-translator titles have no list, only the "В переводе" info row
    if (translators.length === 0) {
      let singleTrName = '';
      $('.b-post__info tr').each((_, row) => {
        const text = $(row).text();
        if (text.includes('В переводе:') || text.includes('Перевод:')) {
          singleTrName = $(row).find('td').last().text().trim();
        }
      });
      if (singleTrName) {
        translators.push({
          id: pageTranslatorId || 56,
          name: singleTrName,
          premium: false,
        });
      }
    }

    // If the mirror embeds a Collaps player (e.g. rezka.ac / rezka.ai via api.embf.net), load real voiceovers & seasons from it.
    let rezkaEmbedCollaps: CollapsParsedData | null = null;
    if (rezkaEmbedUrl) {
      try {
        rezkaEmbedCollaps = await this.fetchCollapsPlayerData(rezkaEmbedUrl);
        if (rezkaEmbedCollaps?.translators?.length) {
          if (translators.length === 0) {
            translators.push(...rezkaEmbedCollaps.translators.map((t) => ({ ...t, id: 3000 + t.id })));
          } else {
            const merged = this.mergeCrossMirrorTranslators(translators, rezkaEmbedCollaps.translators, 3000);
            translators.length = 0;
            translators.push(...merged);
          }
        }
      } catch {}
    }

    // A single guessed/default translator is not a real choice; discover the available options.
    if (translators.length <= 1 && id && !rezkaEmbedCollaps?.translators?.length) {
      try {
        const probed = await this.probeTranslators(id, type === 'films', targetUrl);
        if (probed.length > 0) {
          translators.length = 0;
          translators.push(...probed);
        }
      } catch {}
    }

    // Final fallback if probing also found nothing
    if (translators.length === 0) {
      translators.push({
        id: (pageTranslatorId !== undefined && pageTranslatorId !== null) ? pageTranslatorId : 0,
        name: 'Оригинал / По умолчанию',
        premium: false,
      });
    }

    const filteredTranslators = this.filterCamRipTranslators(translators);
    translators.length = 0;
    translators.push(...filteredTranslators);

    if (currentTranslatorId === undefined || currentTranslatorId === null || (currentTranslatorId === 0 && translators.length > 0 && translators[0].id !== 0)) {
      if (pageTranslatorId !== undefined && pageTranslatorId !== null && translators.some((t) => t.id === pageTranslatorId)) {
        currentTranslatorId = pageTranslatorId;
      } else {
        const preferred = translators.find((t) => t.id === 1) || translators.find((t) => t.id === 56) || translators[0];
        currentTranslatorId = preferred ? preferred.id : 0;
      }
    }

    // Similar
    const similar: MediaItem[] = [];
    $('.b-post__partcontent_item, .b-scontent__item').each((_, el) => {
      const sLink = $(el).find('a').first();
      const sRawUrl = sLink.attr('href') || '';
      const sUrl = this.resolveMediaUrl(sRawUrl, pageOrigin) || sRawUrl;
      const sTitle = $(el).find('.title').text().trim() || sLink.text().trim();
      const sPoster = this.pickImageUrl($(el).find('img').first(), pageOrigin);
      const sId = sUrl.split('/').pop()?.split('-')[0] || '';
      if (sTitle && sUrl) {
        similar.push({
          id: sId,
          title: sTitle,
          url: sUrl,
          poster: sPoster,
          type,
        });
      }
    });

    // Fetch initial seasons/episodes if TV series or animation, merging Collaps seasons if kpId is present
    let seasons: Season[] | undefined;
    const isSeriesLike = type === 'series' || type === 'animation' || type === 'cartoons' || targetUrl.includes('/series/') || targetUrl.includes('/cartoons/');
    const rezkaKpId =
      html.match(/kinopoisk\.ru\/(?:film|series)\/(\d+)/i)?.[1] ||
      html.match(/(?:data-kp_id|kp_id)["']?\s*[:=]\s*["']?(\d{3,10})/i)?.[1];
    if (rezkaKpId) {
      this.kpIdCache.set(id, rezkaKpId);
      this.kpIdCache.set(targetUrl, rezkaKpId);
    } else if (rezkaEmbedUrl) {
      this.kpIdCache.set(id, rezkaEmbedUrl);
      this.kpIdCache.set(targetUrl, rezkaEmbedUrl);
    }

    let rezkaBalancerSrc: string | undefined;
    $('iframe').each((_, el) => {
      if (rezkaBalancerSrc) return;
      const src = ($(el).attr('data-src') || $(el).attr('src') || '').trim();
      if (src.includes('balancer-api/iframe')) {
        rezkaBalancerSrc = src.startsWith('//') ? `https:${src}` : src;
      }
    });

    const [loadedRes, collapsRes, rezkaBalRes, kinogoEnrichRes, lordfilmRezkaRes, criticReviewsRes, kpReviewsRes] =
      await Promise.allSettled([
        isSeriesLike && !rezkaEmbedUrl
          ? this.getSeriesEpisodes(id, currentTranslatorId || 56).catch(() => [] as Season[])
          : Promise.resolve([] as Season[]),
        rezkaEmbedCollaps
          ? Promise.resolve(rezkaEmbedCollaps)
          : rezkaKpId
            ? this.fetchCollapsPlayerData(rezkaKpId)
            : Promise.resolve(null),
        rezkaBalancerSrc
          ? this.fetchBalancerTranslatorsAndSeasons(rezkaBalancerSrc, 4000)
          : Promise.resolve({ translators: [] as Translator[] }),
        title
          ? this.fetchKinogoEnrichment({ title, origTitle, year, type, ...(releaseDate ? { releaseDate } : {}) }, undefined, 4000)
          : Promise.resolve(null),
        title && type !== 'animation'
          ? this.fetchLordfilmEnrichment({ title, origTitle, year, type, country, ...(releaseDate ? { releaseDate } : {}) }, 4000)
          : Promise.resolve(null),
        this.fetchCriticReviews(title, year, { ratingRezka, ratingImdb, ratingKp, genres, directors, type, origTitle }),
        this.fetchKinopoiskReviews(title, year, origTitle, html, type),
      ]);

    const loaded = loadedRes.status === 'fulfilled' ? loadedRes.value : [];
    const collapsData = collapsRes.status === 'fulfilled' ? collapsRes.value : null;
    const rezkaBalInfo = rezkaBalRes.status === 'fulfilled' ? rezkaBalRes.value : { translators: [] as Translator[] };
    const kinogoEnrich = kinogoEnrichRes.status === 'fulfilled' ? kinogoEnrichRes.value : null;
    const lordfilmRezka = lordfilmRezkaRes.status === 'fulfilled' ? lordfilmRezkaRes.value : null;
    if (
      kinogoEnrich?.collapsUrl &&
      (!rezkaEmbedUrl || (kinogoEnrich.seasons?.length || 0) > (collapsData?.seasons?.length || 0))
    ) {
      this.collapsEmbedUrlCache.set(id, kinogoEnrich.collapsUrl);
      this.collapsEmbedUrlCache.set(targetUrl, kinogoEnrich.collapsUrl);
    }

    if (rezkaBalInfo.translators?.length && rezkaBalancerSrc) {
      const beforeBal = [...translators];
      const merged = this.mergeCrossMirrorTranslators(
        translators,
        rezkaBalInfo.translators.map((t) => ({ ...t, sourceMirror: 'HDRezka' })),
        3000
      );
      translators.length = 0;
      translators.push(...merged);
      this.recordTranslatorRoutes([id, targetUrl], beforeBal, translators, {
        kind: 'rezka-balancer',
        url: rezkaBalancerSrc,
        pageUrl: targetUrl,
        mirrorLabel: 'HDRezka',
      });
    }
    if (kinogoEnrich?.translators?.length) {
      const beforeKg = [...translators];
      const merged = this.mergeCrossMirrorTranslators(translators, kinogoEnrich.translators, 1000);
      translators.length = 0;
      translators.push(...merged);
      if (kinogoEnrich.filmUrl) {
        this.recordTranslatorRoutes([id, targetUrl], beforeKg, translators, {
          kind: 'kinogo',
          url: kinogoEnrich.filmUrl,
          mirrorLabel: 'Kinogo',
        });
      }
    }
    if (!rezkaEmbedCollaps && collapsData?.translators?.length) {
      const beforeCol = [...translators];
      const merged = this.mergeCrossMirrorTranslators(translators, collapsData.translators, 3000);
      translators.length = 0;
      translators.push(...merged);
      if (rezkaKpId) {
        this.recordTranslatorRoutes([id, targetUrl], beforeCol, translators, {
          kind: 'collaps',
          url: rezkaKpId,
          mirrorLabel: 'Collaps',
        });
      }
    }

    if (isSeriesLike || rezkaEmbedCollaps?.seasons?.length) {
      const merged = mergeSeasons(loaded, collapsData?.seasons, rezkaBalInfo.seasons, kinogoEnrich?.seasons);
      if (merged.length > 0) {
        seasons = merged;
      }
    }

    const hasCdnInit = Boolean(matchTr || /initCDN(?:Series|Movies)Events\s*\(/i.test(html));

    const lordfilmHasCleanStream = this.hasCleanLordfilmStream(lordfilmRezka);
    if (lordfilmRezka?.translators?.length) {
      const lfTrs = hasRealCleanTranslator(translators)
        ? lordfilmRezka.translators.filter((t) => !t.camrip && !isCamRipText(t.name))
        : lordfilmRezka.translators;
      if (lfTrs.length > 0) {
        const beforeLf = [...translators];
        const merged = this.mergeCrossMirrorTranslators(translators, lfTrs, 5000);
        translators.length = 0;
        translators.push(...merged);
        for (const tr of translators) {
          if (beforeLf.some((b) => b.id === tr.id)) continue;
          if (tr.sourceMirror === 'ShizaHD' && lordfilmRezka.shizaEmbedUrl) {
            this.recordTranslatorRoutes([id, targetUrl], beforeLf, [tr], {
              kind: 'lordfilm-shiza',
              url: lordfilmRezka.shizaEmbedUrl,
              pageUrl: lordfilmRezka.pageUrl,
              mirrorLabel: 'ShizaHD',
            });
          } else if (lordfilmRezka.balancerSrc) {
            this.recordTranslatorRoutes([id, targetUrl], beforeLf, [tr], {
              kind: 'lordfilm-balancer',
              url: lordfilmRezka.balancerSrc,
              pageUrl: lordfilmRezka.pageUrl,
              mirrorLabel: 'Lordfilm',
            });
          }
        }
        if (!translators.some((t) => t.id === currentTranslatorId) && translators.length > 0) {
          currentTranslatorId = translators[0].id;
        }
      }
    }
    if (lordfilmRezka?.seasons?.length) {
      seasons = mergeSeasons(seasons, lordfilmRezka.seasons);
    }

    const criticReviews = criticReviewsRes.status === 'fulfilled' ? criticReviewsRes.value : [];
    const kpReviews = kpReviewsRes.status === 'fulfilled' ? kpReviewsRes.value : [];
    const rezkaComments = this.parseRezkaComments(html);

    const statusText = [
      $('.b-post__status_wrapper').text(),
      $('.b-post__infolast').text(),
      $('.b-post__quality').text(),
    ]
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    const hasBalancerIframe = $('iframe[src], iframe[data-src]')
      .toArray()
      .some((el) => {
        const src = ($(el).attr('src') || $(el).attr('data-src') || '').trim();
        if (!src || src === 'about:blank') return false;
        return !/(?:youtube\.com|youtu\.be|youtube-nocookie|vimeo\.com|rutube\.ru|trailer)/i.test(src);
      });
    const hasPlayableStream = Boolean(
      hasCdnInit ||
      hasBalancerIframe ||
      rezkaEmbedCollaps?.getEpisodeData?.()?.hls ||
      rezkaEmbedCollaps?.translators?.length ||
      rezkaEmbedCollaps?.seasons?.length ||
      collapsData?.getEpisodeData?.()?.hls ||
      collapsData?.translators?.length ||
      collapsData?.seasons?.length ||
      kinogoEnrich?.translators?.length ||
      kinogoEnrich?.seasons?.length ||
      lordfilmHasCleanStream
    );
    const effectiveQualityText =
      lordfilmHasCleanStream && hasRealCleanTranslator(lordfilmRezka?.translators) && isCamRipText(qualityText)
        ? ''
        : qualityText;
    const isUnreleased = detectUnreleasedMedia({
      year,
      releaseDate,
      statusText,
      qualityText: effectiveQualityText,
      hasPlayableStream,
      translators,
      antiBot: false,
    });
    if (isUnreleased) {
      this.registerUpcomingItems([{ id, url: targetUrl, title, year }]);
    }

    if (id && title) {
      this.mediaCache.set(id, {
        id,
        title,
        origTitle,
        year,
        country,
        type,
        url: targetUrl,
        poster,
        ...(releaseDate ? { releaseDate } : {}),
        isUnreleased,
      });
    }

    return {
      id,
      title,
      origTitle,
      poster,
      backdrop,
      year,
      country,
      genres,
      type,
      duration,
      ageRating,
      ratingRezka,
      ratingImdb,
      ratingKp,
      description,
      directors,
      actors,
      translators,
      currentTranslatorId,
      seasons,
      similar,
      reviews: [...kpReviews, ...criticReviews, ...rezkaComments],
      url: targetUrl,
      ...(releaseDate ? { releaseDate } : {}),
      isUnreleased,
    };
  } catch (err) {
    console.warn('[RezkaProvider] Failed to fetch details, returning fallback:', err);
    const fb = getFallbackDetails(urlOrId, cachedMeta);
    fb.url = cachedMeta?.url || urlOrId;
    if (fb.id) {
      try {
        const probed = await this.probeTranslators(fb.id, fb.type === 'films', this.mediaUrlCache.get(fb.id));
        if (probed.length > 0) {
          fb.translators = probed;
          const preferred = probed.find((t) => t.id === 1) || probed.find((t) => t.id === 56) || probed[0];
          fb.currentTranslatorId = preferred.id;
          if (fb.type === 'series' || fb.type === 'animation' || fb.type === 'cartoons') {
            const loaded = await this.getSeriesEpisodes(fb.id, fb.currentTranslatorId);
            if (loaded && loaded.length > 0) fb.seasons = loaded;
          }
        }
      } catch (_) {}
    } else if ((fb.type === 'series' || fb.type === 'animation' || fb.type === 'cartoons') && fb.id) {
      try {
        const loaded = await this.getSeriesEpisodes(fb.id, fb.currentTranslatorId || 56);
        if (loaded && loaded.length > 0) {
          fb.seasons = loaded;
        }
      } catch (_) {}
    }
    return fb;
  }
}

  public async getSeriesEpisodes(mediaId: string, translatorId: number): Promise<Season[]> {
    const cachedUrl = this.mediaUrlCache.get(mediaId);
    const cachedMeta = this.mediaCache.get(mediaId) || (cachedUrl ? this.mediaCache.get(cachedUrl) : undefined);
    const cachedSeasons = (this.getCachedDetails(mediaId) || (cachedUrl ? this.getCachedDetails(cachedUrl) : null))?.seasons;
    const knownKpId = this.kpIdCache.get(mediaId) || (cachedUrl ? this.kpIdCache.get(cachedUrl) : undefined);
    const knownCollaps =
      this.collapsEmbedUrlCache.get(mediaId) ||
      (cachedUrl ? this.collapsEmbedUrlCache.get(cachedUrl) : undefined) ||
      knownKpId;
    const isExplicitOpen =
      this.isHdStudio(mediaId) ||
      this.isHdStudio(cachedUrl) ||
      /^hdstudio-/i.test(mediaId) ||
      this.isKinobase(mediaId) ||
      this.isKinobase(cachedUrl) ||
      this.isKinogo(mediaId) ||
      this.isKinogo(cachedUrl);

    if (isExplicitOpen || this.isHdStudio() || this.isKinobase() || this.isKinogo() || translatorId >= 1000) {
      const seasonSources: Array<Season[] | undefined> = [];
      const tasks: Array<Promise<void>> = [];

      if (knownCollaps) {
        tasks.push(
          this.fetchCollapsPlayerData(knownCollaps)
            .then((c) => {
              if (c?.seasons?.length) seasonSources.push(c.seasons);
            })
            .catch(() => {})
        );
      }

      if (this.isKinobase(mediaId) || this.isKinobase(cachedUrl) || this.isKinobase() || (translatorId >= 2000 && translatorId < 3000)) {
        tasks.push(
          (async () => {
            const filmUrl = await this.resolveKinobaseUrl(mediaId, cachedMeta);
            if (!filmUrl) return;
            const pd = await this.extractKinobasePlayerData(filmUrl);
            if (pd?.kpId) this.kpIdCache.set(mediaId, pd.kpId);
            if (pd?.file) {
              const parsed = this.parseKinobaseSeriesAndTranslators(pd.file, pd.subtitle);
              if (parsed.seasons?.length) seasonSources.push(parsed.seasons);
            }
          })().catch(() => {})
        );
      }

      if (this.isKinogo(mediaId) || this.isKinogo(cachedUrl) || this.isKinogo() || (translatorId >= 1000 && translatorId < 2000) || cachedMeta?.title) {
        tasks.push(
          (async () => {
            const filmUrl = await this.resolveKinogoUrl(mediaId, cachedMeta);
            if (!filmUrl) return;
            const gHtml = await this.fetchKinogoPage(filmUrl, 4000);
            if (!gHtml) return;
            let localSeasonsCount = 0;
            if (!knownCollaps) {
              const cm = gHtml.match(COLLAPS_EMBED_URL_RE);
              if (cm?.[0]) {
                const cUrl = (cm[0].startsWith('//') ? `https:${cm[0]}` : cm[0]).split('?')[0];
                this.collapsEmbedUrlCache.set(mediaId, cUrl);
                this.collapsEmbedUrlCache.set(filmUrl, cUrl);
                const c = await this.fetchCollapsPlayerData(cUrl);
                if (c?.seasons?.length) {
                  seasonSources.push(c.seasons);
                  localSeasonsCount = Math.max(localSeasonsCount, c.seasons.length);
                }
              }
            }
            const tree = await this.extractKinogoPlayerTree(filmUrl, gHtml);
            if (tree?.seasons?.length) {
              seasonSources.push(tree.seasons);
              localSeasonsCount = Math.max(localSeasonsCount, tree.seasons.length);
            }
            if (localSeasonsCount <= 1 && cachedMeta && (cachedMeta.title || cachedMeta.origTitle)) {
              const sib = await this.fetchKinogoEnrichment(cachedMeta, this.getKinogoBaseUrl(filmUrl), 4000).catch(
                () => null
              );
              if (sib?.seasons?.length) {
                seasonSources.push(sib.seasons);
                if (sib.collapsUrl && (!knownCollaps || sib.seasons.length > localSeasonsCount)) {
                  this.collapsEmbedUrlCache.set(mediaId, sib.collapsUrl);
                  this.collapsEmbedUrlCache.set(filmUrl, sib.collapsUrl);
                }
              }
            }
          })().catch(() => {})
        );
      }

      if (!knownCollaps && (this.isHdStudio(mediaId) || this.isHdStudio(cachedUrl) || /^hdstudio-/i.test(mediaId) || translatorId >= 3000)) {
        tasks.push(
          (async () => {
            const hdUrl = await this.resolveHdStudioUrl(mediaId, cachedMeta);
            if (!hdUrl) return;
            const html = await this.fetchHdStudioPage(hdUrl, 4000);
            const em = html?.match(/https?:\/\/[^"'\s]+(?:insertunit|delivembed)[^"'\s]+\/embed\/kp\/(\d+)/i);
            if (em?.[1]) {
              this.kpIdCache.set(mediaId, em[1]);
              const c = await this.fetchCollapsPlayerData(em[1]);
              if (c?.seasons?.length) seasonSources.push(c.seasons);
            }
          })().catch(() => {})
        );
      }

      await Promise.allSettled(tasks);
      const merged = mergeSeasons(...seasonSources, cachedSeasons);
      if (merged.length > 0) return merged;
    }

    const mirrorsToTry = [this.activeMirror, ...this.mirrors.filter((m) => m !== this.activeMirror)];
    const translatorsToTry = [translatorId];

    for (const mirror of mirrorsToTry) {
      for (const trId of translatorsToTry) {
        try {
          const formData = new URLSearchParams();
          formData.append('id', mediaId);
          formData.append('translator_id', trId.toString());
          formData.append('action', 'get_episodes');

          const res = await appFetch(`${mirror}/ajax/get_cdn_series/?t=${Date.now()}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
              'X-Requested-With': 'XMLHttpRequest',
              'Referer': this.mediaUrlCache.get(mediaId)?.replace(/^https?:\/\/[^/]+/, mirror) || `${mirror}/`,
              'User-Agent': BROWSER_USER_AGENT,
            },
            body: formData.toString(),
            signal: createTimeoutSignal(this.timeoutMs),
          });

          if (!res.ok) continue;
          const text = await res.text();
          if (!text || text.trim().startsWith('<') || text.includes('<!doctype') || text.includes('<!DOCTYPE')) {
            continue;
          }
          let json: any;
          try {
            json = JSON.parse(text);
          } catch {
            continue;
          }
          if (!json || !json.success) continue;

          const seasonsDoc = cheerio.load(json.seasons || '');
          const episodesDoc = cheerio.load(json.episodes || '');

          const seasonsMap: Map<number, Season> = new Map();

          seasonsDoc('.b-simple_season__item').each((_, el) => {
            const seasonId = parseInt(seasonsDoc(el).attr('data-tab_id') || '0', 10);
            const title = seasonsDoc(el).text().trim() || `Сезон ${seasonId}`;
            if (seasonId > 0) {
              seasonsMap.set(seasonId, {
                id: seasonId,
                title,
                episodes: [],
              });
            }
          });

          episodesDoc('.b-simple_episode__item').each((_, el) => {
            const seasonId = parseInt(episodesDoc(el).attr('data-season_id') || '0', 10);
            const epId = parseInt(episodesDoc(el).attr('data-episode_id') || '0', 10);
            const epTitle = episodesDoc(el).text().trim() || `Серия ${epId}`;

            let season = seasonsMap.get(seasonId);
            if (!season) {
              season = { id: seasonId, title: `Сезон ${seasonId}`, episodes: [] };
              seasonsMap.set(seasonId, season);
            }
            season.episodes.push({
              id: epId,
              episodeId: epId,
              seasonId,
              title: epTitle,
            });
          });

          const seasons = Array.from(seasonsMap.values()).sort((a, b) => a.id - b.id);
          if (seasons.length > 0) {
            const collaps = knownCollaps
              ? await this.fetchCollapsPlayerData(knownCollaps).catch(() => null)
              : null;
            return mergeSeasons(seasons, collaps?.seasons, cachedSeasons);
          }
        } catch (_) {}
      }
    }

    if (knownCollaps) {
      const collaps = await this.fetchCollapsPlayerData(knownCollaps).catch(() => null);
      if (collaps?.seasons?.length) return mergeSeasons(collaps.seasons, cachedSeasons);
    }

    return cachedSeasons?.length ? mergeSeasons(cachedSeasons) : [];
  }

  private recordCrossMirrorCollapsTranslators(
    keys: Array<string | undefined>,
    before: Translator[],
    after: Translator[],
    collapsUrl?: string
  ): void {
    if (!collapsUrl) return;
    const prevIds = new Set(before.map((t) => t.id));
    const added = after.filter((t) => !prevIds.has(t.id));
    if (added.length === 0) return;
    for (const k of keys) {
      if (!k) continue;
      for (const tr of added) {
        this.translatorCollapsUrlCache.set(`${k}:${tr.id}`, collapsUrl);
      }
    }
  }

  private recordTranslatorRoutes(
    keys: Array<string | undefined>,
    before: Translator[],
    after: Translator[],
    route: {
      kind: 'kinogo' | 'collaps' | 'lordfilm-shiza' | 'lordfilm-balancer' | 'rezka-balancer';
      url: string;
      pageUrl?: string;
      mirrorLabel: string;
    }
  ): void {
    if (!route.url) return;
    const prevIds = new Set(before.map((t) => t.id));
    const added = after.filter((t) => !prevIds.has(t.id));
    if (added.length === 0) return;
    for (const tr of added) {
      if (!tr.sourceMirror) tr.sourceMirror = route.mirrorLabel;
      for (const k of keys) {
        if (!k) continue;
        if (this.translatorRouteCache.size >= 600) {
          const oldest = this.translatorRouteCache.keys().next().value;
          if (oldest) this.translatorRouteCache.delete(oldest);
        }
        this.translatorRouteCache.set(`${k}:${tr.id}`, {
          ...route,
          translatorId: tr.id,
          translatorName: tr.name,
        });
      }
    }
  }

  private mergeCrossMirrorTranslators(
    primary: Translator[],
    secondary: Translator[],
    offset: number
  ): Translator[] {
    const cleanPrimary = filterAllowedLanguageTranslators(primary);
    const cleanSecondary = filterAllowedLanguageTranslators(this.filterCamRipTranslators(secondary));
    const effectivePrimary = cleanPrimary.length > 0 ? cleanPrimary : primary;
    const isGenericSingle =
      effectivePrimary.length === 1 && /\/ Оригинал|^Дубляж$|^Оригинал \/ По умолчанию$/i.test(effectivePrimary[0].name.trim());
    const base = isGenericSingle && cleanSecondary.length > 0 ? [] : [...effectivePrimary];
    const norm = (s: string) => {
      const baseName = s.toLowerCase().replace(/\s*\([^)]*\)/g, '').trim();
      const lang = detectTranslatorLanguage({ id: 0, name: s });
      return `${lang}|${baseName}`;
    };
    const existingNames = new Set(base.map((t) => norm(t.name)));
    const existingIds = new Set(base.map((t) => t.id));

    for (const tr of cleanSecondary) {
      if (!existingNames.has(norm(tr.name))) {
        existingNames.add(norm(tr.name));
        let nextId = offset + tr.id;
        while (existingIds.has(nextId)) {
          nextId += 1;
        }
        existingIds.add(nextId);
        base.push({ ...tr, id: nextId });
      }
    }
    const withoutStandaloneDefault = base.filter((t) => !/^default$/i.test((t.name || '').trim()));
    if (withoutStandaloneDefault.length > 0) return withoutStandaloneDefault;
    return base.length > 0 ? base : primary;
  }

  private classifySentiment(text: string): 'positive' | 'neutral' | 'negative' {
    const low = text.toLowerCase();
    const pos = ['шедевр', 'крутой', 'отличный', 'класс', 'супер', 'топ', 'понравил', 'огонь', 'браво', 'рекомендую'].filter((w) => low.includes(w)).length;
    const neg = ['шлак', 'ужас', 'скучн', 'плох', 'разочаров', 'провал', 'отврат', 'бред', 'мусор'].filter((w) => low.includes(w)).length;
    if (pos > neg) return 'positive';
    if (neg > pos) return 'negative';
    return 'neutral';
  }

  public parseKinogoComments(html: string): MediaReview[] {
    if (!html) return [];
    const $ = cheerio.load(html);
    const reviews: MediaReview[] = [];
    const seen = new Set<string>();

    $('li.comments-tree-item').each((idx, el) => {
      const id = $(el).attr('id') || `kg-${idx}`;
      if (seen.has(id)) return;
      seen.add(id);

      const author = $(el).find('.cBodyHeader b').first().text().trim() || 'Зритель';
      const dateSpans = $(el)
        .find('.cBodyHeader span')
        .map((_, s) => $(s).text().trim())
        .get()
        .filter((s) => s && !s.startsWith('|') && !s.includes('Комментариев'));
      const date = dateSpans.find((s) => /\d{4}/.test(s)) || dateSpans[0] || '';

      const bodyNode = $(el).find('[id^="comm-id-"], .cBodyText').first().clone();
      bodyNode.find('br').replaceWith('\n');
      const text = bodyNode
        .text()
        .replace(/^Цитата:\s*[^\n]+/i, (m) => `${m}\n`)
        .replace(/\n{3,}/g, '\n\n')
        .trim();

      if (text.length < 6) return;
      const isEssay = text.length >= 350;
      reviews.push({
        id,
        author,
        date: date || undefined,
        text,
        type: isEssay ? 'critic' : 'user',
        source: isEssay ? 'Рецензия КиноГо' : 'КиноГо',
        sentiment: this.classifySentiment(text),
      });
    });

    if (reviews.length === 0) {
      $('.comment, .comment_body').each((idx, el) => {
        const bodyNode = $(el).find('.comment__text-text, [id^="comm-id-"]').first().clone();
        if (bodyNode.length === 0) return;
        const id = $(el).attr('id') || bodyNode.attr('id') || `kg-biz-${idx}`;
        if (seen.has(id)) return;
        seen.add(id);

        const author = $(el).find('.comment_body-header b').first().text().trim() || 'Зритель';
        bodyNode.find('br').replaceWith('\n');
        const text = bodyNode.text().replace(/\n{3,}/g, '\n\n').trim();
        if (text.length < 6) return;
        const isEssay = text.length >= 350;
        reviews.push({
          id,
          author,
          text,
          type: isEssay ? 'critic' : 'user',
          source: isEssay ? 'Рецензия КиноГо' : 'КиноГо',
          sentiment: this.classifySentiment(text),
        });
      });
    }

    return reviews;
  }

  public parseRezkaComments(html: string): MediaReview[] {
    if (!html) return [];
    const $ = cheerio.load(html);
    const reviews: MediaReview[] = [];

    $('.b-comment').each((idx, el) => {
      const author = $(el).find('.author, .name').first().text().trim() || 'Пользователь';
      const date = $(el).find('.date').first().text().trim();
      const bodyNode = $(el).find('.text, .b-comment__text').first().clone();
      bodyNode.find('br').replaceWith('\n');
      const text = bodyNode.text().trim();
      if (text.length < 6) return;
      const isEssay = text.length >= 350;
      reviews.push({
        id: $(el).attr('data-id') || `rezka-${idx}`,
        author,
        date: date || undefined,
        text,
        type: isEssay ? 'critic' : 'user',
        source: isEssay ? 'Рецензия HDRezka' : 'HDRezka',
        sentiment: this.classifySentiment(text),
      });
    });

    return reviews;
  }

  public parseKinopoiskReviews(html: string): MediaReview[] {
    if (!html) return [];
    const $ = cheerio.load(html);
    const reviews: MediaReview[] = [];
    const seen = new Set<string>();

    $('.reviewItem').each((idx, el) => {
      const responseEl = $(el).find('.response').first();
      const cls = (responseEl.attr('class') || '').toLowerCase();
      const sentiment: 'positive' | 'neutral' | 'negative' = cls.includes('good')
        ? 'positive'
        : cls.includes('bad')
          ? 'negative'
          : 'neutral';

      const authorRaw =
        $(el).find('.profile_name a, [itemprop="author"] a').first().text().trim() ||
        $(el).find('.profile_name, [itemprop="author"]').first().text().split(/\r?\n/)[0]?.trim() ||
        'Пользователь Кинопоиска';
      const author = authorRaw.replace(/\s+/g, ' ').trim();
      const date = $(el).find('.date').first().text().trim();
      const subTitle = $(el).find('.sub_title').first().text().trim();

      const bodyNode = $(el).find('._reachbanner_, [itemprop="reviewBody"]').first().clone();
      bodyNode.find('br').replaceWith('\n');
      const bodyText = bodyNode.text().replace(/\n{3,}/g, '\n\n').trim();
      if (bodyText.length < 10) return;

      const text = subTitle ? `${subTitle}\n\n${bodyText}` : bodyText;
      const key = `${author}:${bodyText.slice(0, 40)}`;
      if (seen.has(key)) return;
      seen.add(key);

      reviews.push({
        id: `kp-${idx}-${seen.size}`,
        author,
        date: date || undefined,
        text,
        type: bodyText.length >= 600 ? 'critic' : 'user',
        source: 'Кинопоиск',
        sentiment,
      });
    });

    return reviews.slice(0, 12);
  }

  private async resolveKinopoiskId(
    title: string,
    year?: number,
    origTitle?: string,
    knownKpIdOrHtml?: string,
    type?: ContentType
  ): Promise<string | null> {
    if (knownKpIdOrHtml) {
      if (/^\d{3,10}$/.test(knownKpIdOrHtml.trim())) return knownKpIdOrHtml.trim();
      const m = knownKpIdOrHtml.match(/kinopoisk\.ru\/(?:film|series)\/(\d+)/i) ||
        knownKpIdOrHtml.match(/(?:data-kp_id|kp_id)["']?\s*[:=]\s*["']?(\d{3,10})/i);
      if (m?.[1]) return m[1];
    }

    const cleanTitle = (title || origTitle || '').replace(/\s*\(\d{4}\).*$/, '').trim();
    if (!cleanTitle) return null;

    const wikiHeaders = {
      'User-Agent': `HDRezkaApp/${this.version} (https://github.com/KDGOfficial/HDRezka-App)`,
      'Accept': 'application/json',
    };
    const typeHint =
      type === 'series' || type === 'shows'
        ? ' сериал'
        : type === 'cartoons'
          ? ' мультфильм'
          : type === 'animation'
            ? ' аниме'
            : type === 'films'
              ? ' фильм'
              : '';
    const queries = Array.from(
      new Set(
        [
          `${cleanTitle}${year ? ` ${year}` : ''}${typeHint}`.trim(),
          year ? `${cleanTitle} ${year}` : cleanTitle,
          origTitle && origTitle.trim() && origTitle.trim().toLowerCase() !== cleanTitle.toLowerCase()
            ? `${origTitle.trim()}${year ? ` ${year}` : ''}`
            : '',
          cleanTitle.includes(':') ? cleanTitle.split(':')[0].trim() : '',
        ].filter((q) => q.length >= 2)
      )
    );

    const extractClaimYears = (claims: any): number[] => {
      const years: number[] = [];
      for (const prop of ['P577', 'P580']) {
        const list = claims?.[prop];
        if (!Array.isArray(list)) continue;
        for (const stmt of list) {
          const time = stmt?.mainsnak?.datavalue?.value?.time;
          const ym = typeof time === 'string' ? time.match(/([12]\d{3})/) : null;
          if (ym) years.push(parseInt(ym[1], 10));
        }
      }
      return years;
    };

    for (const searchQuery of queries) {
      try {
        const ppRes = await appFetch(
          `https://ru.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(searchQuery)}&gsrlimit=5&prop=pageprops|extracts&ppprop=wikibase_item&exintro=1&explaintext=1&exlimit=max&format=json`,
          { headers: wikiHeaders, signal: createTimeoutSignal(2800) }
        );
        if (!ppRes.ok) continue;
        const ppJson: any = await ppRes.json();
        const pages = Object.values(ppJson?.query?.pages || {}) as any[];
        pages.sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
        const qids = pages
          .filter((p) =>
            isMatchingWikiMediaPage({
              pageTitle: String(p?.title || ''),
              extract: String(p?.extract || ''),
              title: cleanTitle,
              origTitle,
              year,
              type,
            })
          )
          .map((p) => p?.pageprops?.wikibase_item)
          .filter((q): q is string => typeof q === 'string' && q.length > 0);
        if (qids.length === 0) continue;

        const wdRes = await appFetch(
          `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(qids.join('|'))}&props=claims&format=json`,
          { headers: wikiHeaders, signal: createTimeoutSignal(2800) }
        );
        if (!wdRes.ok) continue;
        const wdJson: any = await wdRes.json();
        for (const qid of qids) {
          const claims = wdJson?.entities?.[qid]?.claims;
          const kpId = claims?.P2603?.[0]?.mainsnak?.datavalue?.value;
          if (!kpId) continue;
          if (year) {
            const wdYears = extractClaimYears(claims);
            if (wdYears.length > 0 && !wdYears.some((y) => Math.abs(y - year) <= 1)) continue;
          }
          return String(kpId);
        }
      } catch {}
    }
    return null;
  }

  private async fetchKinopoiskReviews(
    title: string,
    year?: number,
    origTitle?: string,
    knownKpIdOrHtml?: string,
    type?: ContentType
  ): Promise<MediaReview[]> {
    try {
      const kpId = await this.resolveKinopoiskId(title, year, origTitle, knownKpIdOrHtml, type);
      if (!kpId) return [];
      const res = await appFetch(`https://www.kinopoisk.ru/film/${kpId}/reviews/`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
          'Accept-Language': 'ru-RU,ru;q=0.9',
        },
        skipCookies: true,
        signal: createTimeoutSignal(6000),
      });
      if (!res.ok) return [];
      const html = await res.text();
      return this.parseKinopoiskReviews(html);
    } catch {
      return [];
    }
  }

  private async fetchCriticReviews(
    title: string,
    year?: number,
    meta?: {
      ratingRezka?: number;
      ratingImdb?: number;
      ratingKp?: number;
      genres?: string[];
      directors?: string[];
      type?: ContentType;
      origTitle?: string;
    }
  ): Promise<MediaReview[]> {
    const reviews: MediaReview[] = [];
    const cleanTitle = cleanTitleForSearch(title || '') || (title || '').replace(/\s*\(\d{4}\).*$/, '').trim();

    if (cleanTitle) {
      try {
        const wikiHeaders = {
          'User-Agent': `HDRezkaApp/${this.version} (https://github.com/KDGOfficial/HDRezka-App)`,
          'Accept': 'application/json',
        };
        const typeHint =
          meta?.type === 'series' || meta?.type === 'shows'
            ? 'телесериал'
            : meta?.type === 'cartoons'
              ? 'мультфильм'
              : meta?.type === 'animation'
                ? 'аниме'
                : 'фильм';
        const searchQuery = year ? `${cleanTitle} ${year} ${typeHint}` : `${cleanTitle} ${typeHint}`;
        const srRes = await appFetch(
          `https://ru.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(searchQuery)}&gsrlimit=5&prop=extracts&exintro=1&explaintext=1&exlimit=max&format=json`,
          { headers: wikiHeaders, signal: createTimeoutSignal(2800) }
        );
        if (srRes.ok) {
          const srJson: any = await srRes.json();
          const pages = Object.values(srJson?.query?.pages || {}) as any[];
          pages.sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
          const matchedPage = pages.find((p) =>
            isMatchingWikiMediaPage({
              pageTitle: String(p?.title || ''),
              extract: String(p?.extract || ''),
              title: cleanTitle,
              origTitle: meta?.origTitle,
              year,
              type: meta?.type,
            })
          );
          const pageId = matchedPage?.pageid;
          if (pageId) {
            const exRes = await appFetch(
              `https://ru.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&pageids=${pageId}&format=json`,
              { headers: wikiHeaders, signal: createTimeoutSignal(2800) }
            );
            if (exRes.ok) {
              const exJson: any = await exRes.json();
              const extract: string = exJson?.query?.pages?.[pageId]?.extract || '';
              const critMatch = extract.match(/==\s*(?:Критика|Отзывы|Восприятие|Реакция|Оценки)[^=]*==\s*([\s\S]{80,2200}?)(?=\n==[^=]|$)/i);
              if (critMatch?.[1]) {
                const paras = critMatch[1]
                  .split(/\n+/)
                  .map((p) => p.trim())
                  .filter((p) => p.length > 70 && !p.startsWith('=='));
                paras.slice(0, 3).forEach((p, idx) => {
                  reviews.push({
                    id: `wiki-critic-${pageId}-${idx}`,
                    author: 'Обзор прессы и критиков',
                    text: p,
                    type: 'critic',
                    source: 'Кинокритика',
                    sentiment: this.classifySentiment(p),
                  });
                });
              }
            }
          }
        }
      } catch {}
    }

    const scoreParts: string[] = [];
    if (meta?.ratingKp) scoreParts.push(`КиноПоиск ${meta.ratingKp.toFixed(1)}`);
    if (meta?.ratingImdb) scoreParts.push(`IMDb ${meta.ratingImdb.toFixed(1)}`);
    if (meta?.ratingRezka && !meta?.ratingKp) scoreParts.push(`Рейтинг ${meta.ratingRezka.toFixed(1)}`);

    if (scoreParts.length > 0) {
      const avgScore = meta?.ratingImdb || meta?.ratingKp || meta?.ratingRezka;
      const verdict = avgScore
        ? avgScore >= 7.5
          ? 'Преимущественно восторженные отзывы критиков и зрителей.'
          : avgScore >= 6.0
            ? 'Сдержанно-положительные оценки прессы.'
            : 'Смешанные отклики критиков.'
        : 'Сводный рейтинг критиков формируется.';
      const infoBits = [
        `Оценки: ${scoreParts.join(' • ')}.`,
        meta?.directors?.length ? `Режиссёр: ${meta.directors.slice(0, 2).join(', ')}.` : '',
        meta?.genres?.length ? `Жанр: ${meta.genres.slice(0, 3).join(', ')}.` : '',
        verdict,
      ].filter(Boolean);

      reviews.push({
        id: 'critic-consensus',
        author: 'Консенсус критиков и рейтингов',
        text: infoBits.join(' '),
        type: 'critic',
        source: 'Агрегатор оценок',
        rating: avgScore ? `${avgScore.toFixed(1)}/10` : undefined,
        sentiment: avgScore && avgScore >= 6.5 ? 'positive' : 'neutral',
      });
    }

    return reviews;
  }

  public async findAlternativeStream(params: {
    mediaId: string;
    title?: string;
    origTitle?: string;
    year?: number;
    season?: number;
    episode?: number;
    translatorId?: number;
    translatorName?: string;
    strictTranslatorOnly?: boolean;
    skipShiza?: boolean;
  }): Promise<StreamData | null> {
    const cachedItem = this.mediaCache.get(params.mediaId);
    const rawOrig = params.origTitle || cachedItem?.origTitle;
    const safeOrigTitle =
      rawOrig && !RezkaProvider.NON_TITLE_SOURCE_RE.test(rawOrig.trim()) ? rawOrig : undefined;
    const metaForResolve = {
      ...cachedItem,
      title: params.title || cachedItem?.title,
      origTitle: safeOrigTitle,
      year: params.year || cachedItem?.year,
      type: cachedItem?.type === 'animation' ? ('animation' as ContentType) : params.season ? ('series' as ContentType) : cachedItem?.type,
    };

    const forceKinogoByOffset = params.translatorId !== undefined && params.translatorId >= 1000 && params.translatorId < 2000;
    const forceKinobaseByOffset = params.translatorId !== undefined && params.translatorId >= 2000 && params.translatorId < 3000;
    const forceCollapsByOffset = params.translatorId !== undefined && params.translatorId >= 3000 && params.translatorId < 4000;
    const forceYummyByOffset = params.translatorId !== undefined && params.translatorId >= 4000 && params.translatorId < 5000;
    const forceLordfilmByOffset = params.translatorId !== undefined && params.translatorId >= 5000 && params.translatorId < 6000;
    const normalizedTrId = forceLordfilmByOffset
      ? params.translatorId! - 5000
      : forceYummyByOffset
        ? params.translatorId! - 4000
        : forceCollapsByOffset
          ? params.translatorId! - 3000
          : forceKinobaseByOffset
            ? params.translatorId! - 2000
            : forceKinogoByOffset
              ? params.translatorId! - 1000
              : params.translatorId;

    // A specific dubbing name must never be silently overridden by another mirror's generic default track during quality upgrade
    const genericTrRe = /^(?:оригинал\s*\/\s*дубляж|дубляж\s*\/\s*оригинал|оригинал\s*\/\s*по\s+умолчанию|по\s+умолчанию)$/i;
    const hasSpecificTranslator = Boolean(params.translatorName && !genericTrRe.test(params.translatorName.trim()));

    const state: { best: StreamData | null } = { best: null };
    const considerStream = (candidate: StreamData | null) => {
      if (!candidate || !candidate.streams || candidate.streams.length === 0) return false;
      state.best = pickBetterQualityStream(state.best, [candidate]);
      return getMaxQualityScore(state.best?.streams) >= 1080;
    };

    const cachedUrl = this.mediaUrlCache.get(params.mediaId) || cachedItem?.url || '';
    const isAnimeItem =
      forceYummyByOffset ||
      this.isAnimeMirror(params.mediaId) ||
      this.isAnimeMirror(cachedUrl) ||
      /^(?:yani|aniliberty|animevost|anime365)-\d+$/i.test(params.mediaId) ||
      this.animeMirrorLinkCache.has(params.mediaId) ||
      cachedItem?.type === 'animation' ||
      cachedUrl.includes('/animation/') ||
      cachedUrl.includes('/anime');

    // Open captcha-free anime mirrors (AniLiberty 1080p HLS, AnimeVost 720p MP4, YummyAnime & Anime365)
    let triedYummy = false;
    const isYummyDirect =
      forceYummyByOffset ||
      this.isYummyAnime(params.mediaId) ||
      this.isYummyAnime(cachedUrl) ||
      /^yani-\d+$/i.test(params.mediaId) ||
      Boolean(this.animeMirrorLinkCache.get(params.mediaId)?.yummyId);
    const wantsSpecificYummyDub = Boolean(
      isYummyDirect &&
        params.translatorName &&
        !/^(?:anilibria|animevost|anime365|озвучка\s*\/\s*субтитры|дубляж\s*\/\s*озвучка)$/i.test(
          params.translatorName.trim()
        )
    );

    const requestedAnimeDub = (params.translatorName || '').toLowerCase();
    const wantsAniLibria = /anilibria|aniliberty|анилибри/i.test(requestedAnimeDub);
    const wantsAnimeVost = /animevost|анимевост/i.test(requestedAnimeDub);
    // Do not overwrite a user's specific non-AniLibria/AnimeVost dubbing (e.g. StudioBand, AniDUB, Дубляж) with AniLibria
    const deferDefaultAnimeMirrors = Boolean(hasSpecificTranslator && !wantsAniLibria && !wantsAnimeVost);

    if (isAnimeItem) {
      // Respect the exact dubbing the user picked on a YummyAnime card (e.g. pancakeser / Filama / Kodik dubs)
      if (wantsSpecificYummyDub) {
        triedYummy = true;
        const yStream = await this.getYummyAnimeStream({
          mediaId: params.mediaId,
          title: metaForResolve.title,
          origTitle: metaForResolve.origTitle,
          year: metaForResolve.year,
          season: params.season,
          episode: params.episode,
          translatorName: params.translatorName,
        });
        if (yStream?.embedUrl || (yStream?.streams && yStream.streams.length > 0)) {
          return yStream;
        }
      }

      if (!deferDefaultAnimeMirrors) {
        if (this.isAnimeVost(params.mediaId) || this.isAnimeVost(cachedUrl) || wantsAnimeVost) {
          const vostDirect = await this.getAnimeVostStream({
            mediaId: params.mediaId,
            title: metaForResolve.title,
            origTitle: metaForResolve.origTitle,
            year: metaForResolve.year,
            episode: params.episode,
          });
          if (considerStream(vostDirect)) return state.best;
        }

        const libStream = await this.getAniLibertyStream({
          mediaId: params.mediaId,
          title: metaForResolve.title,
          origTitle: metaForResolve.origTitle,
          year: metaForResolve.year,
          season: params.season,
          episode: params.episode,
        });
        if (considerStream(libStream)) return state.best;

        if (!this.isAnimeVost(params.mediaId) && !this.isAnimeVost(cachedUrl) && !wantsAnimeVost) {
          const vostStream = await this.getAnimeVostStream({
            mediaId: params.mediaId,
            title: metaForResolve.title,
            origTitle: metaForResolve.origTitle,
            year: metaForResolve.year,
            episode: params.episode,
          });
          if (considerStream(vostStream)) return state.best;
        }
      }

      if (isYummyDirect && !triedYummy && !state.best && !deferDefaultAnimeMirrors) {
        triedYummy = true;
        const yStream = await this.getYummyAnimeStream({
          mediaId: params.mediaId,
          title: metaForResolve.title,
          origTitle: metaForResolve.origTitle,
          year: metaForResolve.year,
          season: params.season,
          episode: params.episode,
          translatorName: params.translatorName,
        });
        if (yStream?.embedUrl || (yStream?.streams && yStream.streams.length > 0)) {
          return yStream;
        }
      }
    }

    const isHdStudioItem =
      !forceKinogoByOffset &&
      !forceKinobaseByOffset &&
      !forceYummyByOffset &&
      !forceLordfilmByOffset &&
      (forceCollapsByOffset ||
        this.isHdStudio(params.mediaId) ||
        this.isHdStudio(cachedUrl) ||
        /^hdstudio-/i.test(params.mediaId));

    let knownKpId =
      this.kpIdCache.get(params.mediaId) ||
      (cachedUrl ? this.kpIdCache.get(cachedUrl) : undefined);

    let filmUrlCache: string | null | undefined;
    let pdCache: Awaited<ReturnType<RezkaProvider['extractKinobasePlayerData']>> | undefined;
    let kinogoUrlCache: string | null | undefined;

    const runMirrorSearch = async (strictMatch: boolean): Promise<StreamData | null> => {
      let triedLordfilm = false;
      if (forceLordfilmByOffset && (metaForResolve.title || metaForResolve.origTitle)) {
        triedLordfilm = true;
        const lfStream = await this.getLordfilmStream(metaForResolve, {
          season: params.season,
          episode: params.episode,
          translatorId: params.translatorId,
          translatorName: params.translatorName,
          strictTranslatorMatch: strictMatch,
          skipShiza: params.skipShiza,
        });
        if (lfStream && considerStream(lfStream)) return state.best;
      }

      let triedCollaps = false;
      if (isHdStudioItem) {
        triedCollaps = true;
        if (!knownKpId) {
          const hdUrl = await this.resolveHdStudioUrl(params.mediaId, metaForResolve);
          if (hdUrl) {
            const hdHtml = await this.fetchHdStudioPage(hdUrl, 4000);
            const em = hdHtml?.match(/\/embed\/kp\/(\d+)/i);
            if (em?.[1]) {
              knownKpId = em[1];
              this.kpIdCache.set(params.mediaId, knownKpId);
            }
          }
        }
        if (knownKpId) {
          const cStream = await this.getCollapsStream(knownKpId, {
            season: params.season,
            episode: params.episode,
            translatorName: params.translatorName,
            translatorId: normalizedTrId,
            strictTranslatorMatch: strictMatch,
          });
          if (considerStream(cStream)) return state.best;
        }
      }

      let triedKinogo = false;
      if (!forceKinobaseByOffset && !forceCollapsByOffset && (forceKinogoByOffset || this.isKinogo() || this.isKinogo(params.mediaId) || this.isKinogo(cachedItem?.url))) {
        triedKinogo = true;
        if (kinogoUrlCache === undefined) {
          kinogoUrlCache = await this.resolveKinogoUrl(params.mediaId, metaForResolve);
        }
        if (kinogoUrlCache) {
          const gStream = await this.getKinogoStream(kinogoUrlCache, {
            ...params,
            translatorId: normalizedTrId,
            translatorName: params.translatorName,
            strictTranslatorMatch: strictMatch,
          });
          if (considerStream(gStream)) return state.best;
          // If primary Kinogo page lacked a working HDVB/Cinemar player, try sibling Kinogo mirror (kinogo.film <-> kinogo.biz)
          if (!gStream && (metaForResolve.title || metaForResolve.origTitle)) {
            const siblingUrl = await this.resolveKinogoUrl('', metaForResolve, this.getKinogoBaseUrl(kinogoUrlCache));
            if (siblingUrl && siblingUrl !== kinogoUrlCache) {
              const sibStream = await this.getKinogoStream(siblingUrl, {
                ...params,
                translatorId: normalizedTrId,
                translatorName: params.translatorName,
                strictTranslatorMatch: strictMatch,
              });
              if (considerStream(sibStream)) return state.best;
            }
          }
        }
      }

      if (filmUrlCache === undefined) {
        filmUrlCache = await this.resolveKinobaseUrl(params.mediaId, metaForResolve);
        if (!filmUrlCache && metaForResolve.title?.includes(':')) {
          const shortTitle = metaForResolve.title.split(':')[0].trim();
          if (shortTitle.length >= 3) {
            filmUrlCache = await this.resolveKinobaseUrl(params.mediaId, { ...metaForResolve, title: shortTitle });
          }
        }
      }
      if (pdCache === undefined) {
        pdCache = filmUrlCache ? await this.extractKinobasePlayerData(filmUrlCache) : null;
      }
      const pd = pdCache;
      if (pd?.kpId && !knownKpId) {
        knownKpId = pd.kpId;
        this.kpIdCache.set(params.mediaId, pd.kpId);
      }

      if (pd?.file) {
        const parsed = this.parseKinobaseSeriesAndTranslators(pd.file, pd.subtitle);
        const streams = parsed.getEpisodeStreams(
          forceKinobaseByOffset ? normalizedTrId : params.translatorId,
          params.season,
          params.episode,
          params.translatorName,
          strictMatch
        );
        if (streams.length > 0) {
          const kinobaseStream: StreamData = {
            streams,
            subtitles: parsed.getEpisodeSubtitles(params.season, params.episode),
            isAlternative: true,
            sourceName: filmUrlCache?.includes('kinovod.pro') ? 'Kinovod HLS' : 'Kinobase HLS',
            trailerUrl: pd.trailerUrl,
          };
          if (considerStream(kinobaseStream)) return state.best;
        }
      }

      // If current mirror only has <= 720p (or no stream), check balancer & sibling mirrors for 1080p+
      if (pd?.balancerSrc) {
        const bStream = await this.extractBalancerStream(
          pd.balancerSrc,
          params.episode,
          params.season,
          params.translatorName,
          strictMatch
        );
        if (bStream && considerStream({ ...bStream, trailerUrl: pd.trailerUrl })) {
          return state.best;
        }
      }

      if (!triedKinogo) {
        if (kinogoUrlCache === undefined) {
          kinogoUrlCache = await this.resolveKinogoUrl(params.mediaId, metaForResolve);
          if (!kinogoUrlCache && metaForResolve.title?.includes(':')) {
            const shortTitle = metaForResolve.title.split(':')[0].trim();
            if (shortTitle.length >= 3) {
              kinogoUrlCache = await this.resolveKinogoUrl(params.mediaId, { ...metaForResolve, title: shortTitle });
            }
          }
        }
        if (kinogoUrlCache) {
          const gStream = await this.getKinogoStream(kinogoUrlCache, {
            ...params,
            translatorId: normalizedTrId,
            translatorName: params.translatorName,
            strictTranslatorMatch: strictMatch,
          });
          if (considerStream(gStream)) return state.best;
          if (!gStream && (metaForResolve.title || metaForResolve.origTitle)) {
            const siblingUrl = await this.resolveKinogoUrl('', metaForResolve, this.getKinogoBaseUrl(kinogoUrlCache));
            if (siblingUrl && siblingUrl !== kinogoUrlCache) {
              const sibStream = await this.getKinogoStream(siblingUrl, {
                ...params,
                translatorId: normalizedTrId,
                translatorName: params.translatorName,
                strictTranslatorMatch: strictMatch,
              });
              if (considerStream(sibStream)) return state.best;
            }
          }
        }
      }

      // Universal Collaps / HDStudio fallback (apiplayers.insertunit.ws + api.delivembed.cc) — serves missing seasons & titles by kpId
      if (!triedCollaps && (!state.best || getMaxQualityScore(state.best.streams) < 1080)) {
        if (!knownKpId && (metaForResolve.title || metaForResolve.origTitle)) {
          if (params.season || metaForResolve.type === 'series') {
            const hdUrl = await this.resolveHdStudioUrl('', metaForResolve);
            if (hdUrl) {
              const hdHtml = await this.fetchHdStudioPage(hdUrl, 3500);
              const em = hdHtml?.match(/\/embed\/kp\/(\d+)/i);
              if (em?.[1]) {
                knownKpId = em[1];
                this.kpIdCache.set(params.mediaId, knownKpId);
              }
            }
          }
          if (!knownKpId) {
            knownKpId =
              (await this.resolveKinopoiskId(
                cleanTitleForSearch(metaForResolve.title) || metaForResolve.title || '',
                metaForResolve.year,
                metaForResolve.origTitle,
                undefined,
                metaForResolve.type
              )) || undefined;
            if (knownKpId) this.kpIdCache.set(params.mediaId, knownKpId);
          }
        }

        if (knownKpId) {
          const cStream = await this.getCollapsStream(knownKpId, {
            season: params.season,
            episode: params.episode,
            translatorName: params.translatorName,
            translatorId: normalizedTrId,
            strictTranslatorMatch: strictMatch,
            expectSeries: metaForResolve.type === 'series' || Boolean(params.season),
          });
          if (cStream) {
            considerStream({ ...cStream, trailerUrl: pd?.trailerUrl });
          }
        }
      }

      // Universal Lordfilm CDN fallback (balancer-api 1080p multi-audio HLS + bd.shizahd.pro 4K/1080p) when Collaps/Kinogo/Kinobase fail
      if (!triedLordfilm && (!state.best || getMaxQualityScore(state.best.streams) < 1080) && (metaForResolve.title || metaForResolve.origTitle)) {
        const lfStream = await this.getLordfilmStream(metaForResolve, {
          season: params.season,
          episode: params.episode,
          translatorId: params.translatorId,
          translatorName: params.translatorName,
          strictTranslatorMatch: strictMatch,
          skipShiza: params.skipShiza,
        });
        if (lfStream && considerStream({ ...lfStream, trailerUrl: pd?.trailerUrl })) {
          return state.best;
        }
      }

      return null;
    };

    if (hasSpecificTranslator) {
      await runMirrorSearch(true);
    }
    if (!state.best && !(params.strictTranslatorOnly && hasSpecificTranslator)) {
      await runMirrorSearch(false);
    }

    // Final safety net for any anime without direct HLS/MP4: try AniLiberty/AnimeVost if deferred, then YummyAnime/Anime365
    if (!state.best && isAnimeItem && !(params.strictTranslatorOnly && hasSpecificTranslator)) {
      if (deferDefaultAnimeMirrors) {
        const libFallback = await this.getAniLibertyStream({
          mediaId: params.mediaId,
          title: metaForResolve.title,
          origTitle: metaForResolve.origTitle,
          year: metaForResolve.year,
          season: params.season,
          episode: params.episode,
        });
        if (considerStream(libFallback)) return state.best;
        const vostFallback = await this.getAnimeVostStream({
          mediaId: params.mediaId,
          title: metaForResolve.title,
          origTitle: metaForResolve.origTitle,
          year: metaForResolve.year,
          episode: params.episode,
        });
        if (considerStream(vostFallback)) return state.best;
      }
      if (!triedYummy) {
        const yFallback = await this.getYummyAnimeStream({
          mediaId: params.mediaId,
          title: metaForResolve.title,
          origTitle: metaForResolve.origTitle,
          year: metaForResolve.year,
          season: params.season,
          episode: params.episode,
          translatorName: params.translatorName,
        });
        if (yFallback?.embedUrl || (yFallback?.streams && yFallback.streams.length > 0)) {
          return yFallback;
        }
      }
      const a365Fallback = await this.getAnime365Stream({
        mediaId: params.mediaId,
        title: metaForResolve.title,
        origTitle: metaForResolve.origTitle,
        year: metaForResolve.year,
        season: params.season,
        episode: params.episode,
        translatorName: params.translatorName,
      });
      if (a365Fallback?.embedUrl || (a365Fallback?.streams && a365Fallback.streams.length > 0)) {
        return a365Fallback;
      }
    }

    return state.best;
  }

  public async getStream(params: {
    mediaId: string;
    translatorId: number;
    season?: number;
    episode?: number;
    isCamRip?: boolean;
    isAds?: boolean;
    isDirector?: boolean;
    title?: string;
    origTitle?: string;
    year?: number;
    translatorName?: string;
    subtitlesOnly?: boolean;
    forceRefresh?: boolean;
    skipShiza?: boolean;
  }): Promise<StreamData> {
    const canCache = !params.subtitlesOnly;
    const cacheKey = `${this.activeMirror}|${params.mediaId}|${params.translatorId ?? ''}|${params.season ?? 0}|${params.episode ?? 0}|${(params.translatorName || '').trim().toLowerCase()}|${params.skipShiza ? 'noShiza' : ''}`;

    if (params.forceRefresh) {
      this.shizaTreeCache.clear();
    }

    if (canCache && !params.forceRefresh) {
      const hit = this.streamCache.get(cacheKey);
      if (hit && Date.now() - hit.ts < 5 * 60 * 1000) {
        return hit.data;
      }
      const inFlight = this.inFlightStreams.get(cacheKey);
      if (inFlight) return inFlight;
    }

    const task = this.resolveStreamUncached(params).then((stream) => {
      if (canCache && stream && ((stream.streams && stream.streams.length > 0) || stream.embedUrl)) {
        if (this.streamCache.size >= 60) {
          const oldest = this.streamCache.keys().next().value;
          if (oldest) this.streamCache.delete(oldest);
        }
        this.streamCache.set(cacheKey, { ts: Date.now(), data: stream });
      }
      return stream;
    });

    if (canCache) {
      this.inFlightStreams.set(cacheKey, task);
    }
    try {
      return await task;
    } finally {
      if (canCache && this.inFlightStreams.get(cacheKey) === task) {
        this.inFlightStreams.delete(cacheKey);
      }
    }
  }

  private async resolveStreamUncached(params: {
    mediaId: string;
    translatorId: number;
    season?: number;
    episode?: number;
    isCamRip?: boolean;
    isAds?: boolean;
    isDirector?: boolean;
    title?: string;
    origTitle?: string;
    year?: number;
    translatorName?: string;
    subtitlesOnly?: boolean;
    forceRefresh?: boolean;
    skipShiza?: boolean;
  }): Promise<StreamData> {
    const normId = params.mediaId ? String(params.mediaId).replace(/[^0-9]/g, '') : '';
    let cachedItem = this.mediaCache.get(params.mediaId) || this.mediaCache.get(normId);
    if (!cachedItem && normId) {
      for (const item of this.mediaCache.values()) {
        if (item.id === normId || (item.url && item.url.includes(`/${normId}-`))) {
          cachedItem = item;
          break;
        }
      }
    }

    const effectiveTitle = params.title || cachedItem?.title;
    const effectiveOrigTitle = params.origTitle || cachedItem?.origTitle;
    const effectiveYear = params.year || cachedItem?.year;

    const currentYear = new Date().getFullYear();
    const cachedReleaseDate = cachedItem?.releaseDate ? parseReleaseDate(cachedItem.releaseDate) : null;
    const isConfirmedFutureUnreleased = Boolean(
      cachedItem?.isUnreleased === true &&
      (cachedItem.url?.startsWith('upcoming://') ||
        (effectiveYear && effectiveYear > currentYear) ||
        (cachedReleaseDate && cachedReleaseDate.getTime() > Date.now()))
    );
    if (isConfirmedFutureUnreleased && !params.subtitlesOnly) {
      const label = cachedItem?.type === 'series' || cachedItem?.type === 'shows' ? 'Сериал' : 'Фильм';
      throw new Error(
        `${label} «${effectiveTitle || label}» (${effectiveYear || currentYear}) ещё не вышел в цифровой релиз.`
      );
    }

    const isUnreleasedMovie = Boolean(
      cachedItem?.isUnreleased === true ||
      (cachedItem?.isUnreleased !== false &&
        effectiveYear &&
        effectiveYear >= currentYear &&
        (!cachedItem?.type || cachedItem.type === 'films'))
    );

    const trIdNum = typeof params.translatorId === 'number' ? params.translatorId : 0;
    const isKinogoOffset = trIdNum >= 1000 && trIdNum < 2000;
    const isKinobaseOffset = trIdNum >= 2000 && trIdNum < 3000;
    const isCollapsOffset = trIdNum >= 3000 && trIdNum < 4000;
    const isYummyOffset = trIdNum >= 4000 && trIdNum < 5000;
    const isLordfilmOffset = trIdNum >= 5000 && trIdNum < 6000;
    const isCrossMirrorOffset = isKinogoOffset || isKinobaseOffset || isCollapsOffset || isYummyOffset || isLordfilmOffset;
    const genericTrRe = /^(?:оригинал\s*\/\s*дубляж|дубляж\s*\/\s*оригинал|оригинал\s*\/\s*по\s+умолчанию|по\s+умолчанию|озвучка\s*\/\s*субтитры|дубляж\s*\/\s*озвучка)$/i;
    const hasSpecificTranslator = Boolean(params.translatorName && !genericTrRe.test(params.translatorName.trim()));
    const requestedNonRuDub = Boolean(
      params.translatorName &&
      detectTranslatorLanguage({ id: trIdNum, name: params.translatorName }, { type: cachedItem?.type }) !== 'ru'
    );

    // Direct Collaps embed fast-path for open mirrors (rezka.ac / rezka.ai via api.embf.net)
    const cachedUrlForEmbed = cachedItem?.url || this.mediaUrlCache.get(params.mediaId) || this.mediaUrlCache.get(normId);
    const trRoute =
      this.translatorRouteCache.get(`${params.mediaId}:${trIdNum}`) ||
      (normId ? this.translatorRouteCache.get(`${normId}:${trIdNum}`) : undefined) ||
      (cachedUrlForEmbed ? this.translatorRouteCache.get(`${cachedUrlForEmbed}:${trIdNum}`) : undefined);
    if (trRoute && !params.subtitlesOnly) {
      const effectiveTrName = params.translatorName || trRoute.translatorName;
      let routedStream: StreamData | null = null;
      if (trRoute.kind === 'lordfilm-shiza') {
        if (!params.skipShiza) {
          routedStream = await this.getShizaStream(trRoute.url, trRoute.pageUrl || trRoute.url, {
            season: params.season,
            episode: params.episode,
            translatorId: trRoute.translatorId,
            translatorName: effectiveTrName,
            strictTranslatorMatch: true,
          });
        }
      } else if (trRoute.kind === 'lordfilm-balancer' || trRoute.kind === 'rezka-balancer') {
        routedStream = await this.extractBalancerStream(
          trRoute.url,
          params.episode,
          params.season,
          effectiveTrName,
          hasSpecificTranslator,
          trRoute.pageUrl
        );
      } else if (trRoute.kind === 'kinogo') {
        routedStream = await this.getKinogoStream(trRoute.url, {
          translatorId: trRoute.translatorId,
          translatorName: effectiveTrName,
          season: params.season,
          episode: params.episode,
          strictTranslatorMatch: hasSpecificTranslator,
        });
      } else if (trRoute.kind === 'collaps') {
        routedStream = await this.getCollapsStream(trRoute.url, {
          season: params.season,
          episode: params.episode,
          translatorName: effectiveTrName,
          translatorId: trRoute.translatorId,
          strictTranslatorMatch: hasSpecificTranslator,
        });
      }
      if (routedStream && routedStream.streams.length > 0) {
        if (
          !isUnreleasedMovie &&
          getMaxQualityScore(routedStream.streams) < 720 &&
          (effectiveTitle || effectiveOrigTitle)
        ) {
          try {
            const altStrict = await this.findAlternativeStream({
              mediaId: params.mediaId,
              title: effectiveTitle,
              origTitle: effectiveOrigTitle,
              year: effectiveYear,
              season: params.season,
              episode: params.episode,
              translatorId: params.translatorId,
              translatorName: effectiveTrName,
              strictTranslatorOnly: hasSpecificTranslator,
              skipShiza: params.skipShiza,
            });
            let best = pickBetterQualityStream(routedStream, [altStrict]) || routedStream;
            // If chosen dub is genuinely SD-only (<720p) on this episode, upgrade to an HD stream from another clean track
            if (getMaxQualityScore(best.streams) < 720 && hasSpecificTranslator && !requestedNonRuDub) {
              const altHd = await this.findAlternativeStream({
                mediaId: params.mediaId,
                title: effectiveTitle,
                origTitle: effectiveOrigTitle,
                year: effectiveYear,
                season: params.season,
                episode: params.episode,
                strictTranslatorOnly: false,
                skipShiza: params.skipShiza,
              });
              best = pickBetterQualityStream(best, [altHd]) || best;
            }
            return best;
          } catch {}
        }
        return routedStream;
      }
    }
    const trCollapsEmbed =
      this.translatorCollapsUrlCache.get(`${params.mediaId}:${trIdNum}`) ||
      (normId ? this.translatorCollapsUrlCache.get(`${normId}:${trIdNum}`) : undefined) ||
      (cachedUrlForEmbed ? this.translatorCollapsUrlCache.get(`${cachedUrlForEmbed}:${trIdNum}`) : undefined);
    if (trCollapsEmbed && !isLordfilmOffset && !isYummyOffset) {
      const trEmbedStream = await this.getCollapsStream(trCollapsEmbed, {
        season: params.season,
        episode: params.episode,
        translatorName: params.translatorName,
        translatorId: params.translatorId,
        strictTranslatorMatch: hasSpecificTranslator,
      });
      if (trEmbedStream && trEmbedStream.streams.length > 0) {
        return trEmbedStream;
      }
    }
    let cachedCollapsEmbed =
      this.collapsEmbedUrlCache.get(params.mediaId) ||
      this.collapsEmbedUrlCache.get(normId) ||
      (cachedUrlForEmbed ? this.collapsEmbedUrlCache.get(cachedUrlForEmbed) : undefined);
    if (!cachedCollapsEmbed && !isKinogoOffset && !isKinobaseOffset && !isYummyOffset && !isLordfilmOffset && cachedUrlForEmbed && /rezka\.(?:ac|ai)/i.test(cachedUrlForEmbed)) {
      try {
        const pageHtml = await this.fetchHtml(cachedUrlForEmbed, 1);
        const em = pageHtml.match(COLLAPS_EMBED_URL_RE);
        if (em?.[0]) {
          cachedCollapsEmbed = em[0].startsWith('//') ? `https:${em[0]}` : em[0];
          this.collapsEmbedUrlCache.set(params.mediaId, cachedCollapsEmbed);
          this.collapsEmbedUrlCache.set(cachedUrlForEmbed, cachedCollapsEmbed);
        }
      } catch {}
    }
    if (cachedCollapsEmbed && !isKinogoOffset && !isKinobaseOffset && !isYummyOffset && !isLordfilmOffset) {
      const embedStream = await this.getCollapsStream(cachedCollapsEmbed, {
        season: params.season,
        episode: params.episode,
        translatorName: params.translatorName,
        translatorId: params.translatorId,
        strictTranslatorMatch: hasSpecificTranslator,
      });
      if (embedStream && embedStream.streams.length > 0) {
        return embedStream;
      }
      // If Collaps embed failed (e.g. HTTP 422/403) on an open mirror, immediately fail over to Kinogo/HDVB instead of hitting nonexistent /ajax/get_cdn_series/
      if (!params.subtitlesOnly && (this.isRezkaOpenMirror(this.activeMirror) || (cachedUrlForEmbed && this.isRezkaOpenMirror(cachedUrlForEmbed)))) {
        const altStream = await this.findAlternativeStream({
          mediaId: params.mediaId,
          title: effectiveTitle,
          origTitle: effectiveOrigTitle,
          year: effectiveYear,
          season: params.season,
          episode: params.episode,
          translatorId: params.translatorId,
          translatorName: params.translatorName,
          skipShiza: params.skipShiza,
        });
        if (altStream && ((altStream.streams && altStream.streams.length > 0) || altStream.embedUrl)) {
          return altStream;
        }
      }
    }

    if (
      !isCrossMirrorOffset &&
      !params.subtitlesOnly &&
      (this.isMoverUz(params.mediaId) ||
        this.isMoverUz(cachedUrlForEmbed) ||
        /^mover-/i.test(params.mediaId))
    ) {
      const moverStream = await this.getMoverUzStream(cachedUrlForEmbed || params.mediaId, cachedItem);
      if (moverStream && moverStream.streams.length > 0) {
        return moverStream;
      }
    }

    if (
      isCrossMirrorOffset ||
      this.isKinobase() ||
      this.isKinobase(params.mediaId) ||
      this.isKinobase(cachedItem?.url) ||
      this.isKinobase(this.mediaUrlCache.get(params.mediaId) || this.mediaUrlCache.get(normId)) ||
      this.isKinogo() ||
      this.isKinogo(params.mediaId) ||
      this.isKinogo(cachedItem?.url) ||
      this.isKinogo(this.mediaUrlCache.get(params.mediaId) || this.mediaUrlCache.get(normId)) ||
      this.isHdStudio() ||
      this.isHdStudio(params.mediaId) ||
      this.isHdStudio(cachedItem?.url) ||
      this.isHdStudio(this.mediaUrlCache.get(params.mediaId) || this.mediaUrlCache.get(normId)) ||
      /^hdstudio-/i.test(params.mediaId) ||
      this.isMoverUz() ||
      this.isMoverUz(params.mediaId) ||
      this.isMoverUz(cachedItem?.url) ||
      /^mover-/i.test(params.mediaId) ||
      this.isAnimeMirror(params.mediaId) ||
      this.isAnimeMirror(cachedItem?.url) ||
      this.isAnimeMirror(this.mediaUrlCache.get(params.mediaId) || this.mediaUrlCache.get(normId)) ||
      /^(?:yani|aniliberty|animevost)-\d+$/i.test(params.mediaId)
    ) {
      const altStream = await this.findAlternativeStream({
        mediaId: params.mediaId,
        title: effectiveTitle,
        origTitle: effectiveOrigTitle,
        year: effectiveYear,
        season: params.season,
        episode: params.episode,
        translatorId: params.translatorId,
        translatorName: params.translatorName,
        skipShiza: params.skipShiza,
      });
      if (altStream && (altStream.streams.length > 0 || altStream.embedUrl)) {
        return altStream;
      }
      if (!isCrossMirrorOffset || !cachedCollapsEmbed) {
        const label = cachedItem?.type === 'series' || cachedItem?.type === 'shows' ? 'Сериал' : 'Фильм';
        throw new Error(
          isUnreleasedMovie
            ? `${label} «${effectiveTitle || label}» (${effectiveYear || currentYear}) ещё не вышел в цифровой релиз.`
            : 'Видеопоток временно недоступен. Попробуйте выбрать другую озвучку или зеркало в Настройках.'
        );
      }
    }

    // Fast path for unreleased future titles or subtitle-only voiceover probing: don't loop through extra mirrors/dubs
    const mirrorsToTry =
      isUnreleasedMovie || params.subtitlesOnly
        ? [this.activeMirror]
        : [this.activeMirror, ...this.mirrors.filter((m) => m !== this.activeMirror).slice(0, 3)];

    const translatorsToTry: number[] = [];

    if (params.translatorId !== undefined && params.translatorId !== null) {
      translatorsToTry.push(params.translatorId);
    }

    if (!isUnreleasedMovie && !params.subtitlesOnly && !requestedNonRuDub) {
      // If primary translator fails, try known popular fallbacks
      const cachedTranslators = ((cachedItem as any)?.translators || (this.mediaCache.get(params.mediaId) as any)?.translators);
      if (cachedTranslators) {
        for (const t of cachedTranslators) {
          if (!translatorsToTry.includes(t.id)) translatorsToTry.push(t.id);
        }
      }
      // Also include 0 for original/Russian tracks and core fallbacks
      for (const popId of [0, 56, 1]) {
        if (!translatorsToTry.includes(popId)) translatorsToTry.push(popId);
      }
    } else if (!params.subtitlesOnly && !requestedNonRuDub && !translatorsToTry.includes(0)) {
      translatorsToTry.push(0);
    }

    const actionsToTry: Array<{ action: 'get_stream' | 'get_movie'; season?: number; episode?: number }> = [];
    if (params.season !== undefined && params.episode !== undefined && params.season > 0 && params.episode > 0) {
      actionsToTry.push({ action: 'get_stream', season: params.season, episode: params.episode });
      if (!isUnreleasedMovie) actionsToTry.push({ action: 'get_movie' });
    } else {
      actionsToTry.push({ action: 'get_movie' });
      if (!isUnreleasedMovie) actionsToTry.push({ action: 'get_stream', season: 1, episode: 1 });
    }

    let hadAntiBotOrSession = false;
    let lastActiveMirrorMessage = '';
    const failedMirrors = new Set<string>();

    // Try the user's chosen translator across all mirrors first so a single mirror hiccup never resets voiceover
    const translatorPhases: number[][] =
      translatorsToTry.length > 1
        ? [[translatorsToTry[0]], translatorsToTry.slice(1)]
        : [translatorsToTry];

    for (const phaseTranslators of translatorPhases) {
      for (const mirror of mirrorsToTry) {
        if (failedMirrors.has(mirror)) continue;
        let mirrorFailed = false;
        for (const trId of phaseTranslators) {
          if (mirrorFailed) break;
          if (trId === undefined || trId === null) continue;
          for (const act of actionsToTry) {
            try {
              const formData = new URLSearchParams();
              formData.append('id', params.mediaId);
              formData.append('translator_id', trId.toString());

              if (act.action === 'get_stream') {
                formData.append('season', (act.season || 1).toString());
                formData.append('episode', (act.episode || 1).toString());
                formData.append('action', 'get_stream');
              } else {
                formData.append('is_camrip', params.isCamRip ? '1' : '0');
                formData.append('is_ads', params.isAds ? '1' : '0');
                formData.append('is_director', params.isDirector ? '1' : '0');
                formData.append('action', 'get_movie');
              }

              let referer = this.mediaUrlCache.get(params.mediaId)?.replace(/^https?:\/\/[^/]+/, mirror);
              if (!referer || !referer.includes('.html')) {
                for (const item of this.mediaCache.values()) {
                  if ((item.id === params.mediaId || item.url?.includes(`/${params.mediaId}-`)) && item.url?.includes('.html')) {
                    referer = item.url.startsWith('http')
                      ? item.url.replace(/^https?:\/\/[^/]+/, mirror)
                      : `${mirror}${item.url.startsWith('/') ? '' : '/'}${item.url}`;
                    break;
                  }
                }
              }
              if (!referer || !referer.includes('.html')) {
                referer = `${mirror}/`;
              }

              const res = await appFetch(`${mirror}/ajax/get_cdn_series/?t=${Date.now()}`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                  'X-Requested-With': 'XMLHttpRequest',
                  'Referer': referer,
                  'User-Agent': BROWSER_USER_AGENT,
                },
                body: formData.toString(),
                signal: createTimeoutSignal(isUnreleasedMovie ? 2500 : Math.min(this.timeoutMs, 4000)),
              });

              if (!res.ok) {
                mirrorFailed = true;
                failedMirrors.add(mirror);
                break;
              }
              const text = await res.text();
              if (!text || text.trim().startsWith('<') || text.includes('<!doctype') || text.includes('<!DOCTYPE')) {
                // Only mark anti-bot challenge if the ACTIVE mirror requested it
                if (mirror === this.activeMirror && this.isAntiBot(text)) {
                  hadAntiBotOrSession = true;
                }
                mirrorFailed = true;
                failedMirrors.add(mirror);
                break;
              }
              let json: any;
              try {
                json = JSON.parse(text);
              } catch {
                mirrorFailed = true;
                failedMirrors.add(mirror);
                break;
              }
              if (json && !json.success) {
                if (mirror === this.activeMirror) {
                  if (this.isAntiBot(json.message || '')) {
                    hadAntiBotOrSession = true;
                    mirrorFailed = true;
                    failedMirrors.add(mirror);
                    break;
                  } else if (json.message) {
                    lastActiveMirrorMessage = json.message;
                  }
                }
                continue;
              }
              if (json && json.success && json.url) {
                const rezkaStream = parseStreamData(json.url, json.subtitle, json.thumbnails);
                // Auto-upgrade to an open mirror if this HDRezka mirror caps below 1080p (skip during subtitle probing)
                if (
                  !isUnreleasedMovie &&
                  !params.subtitlesOnly &&
                  getMaxQualityScore(rezkaStream.streams) < 1080 &&
                  (effectiveTitle || effectiveOrigTitle)
                ) {
                  try {
                    const altCandidate = await this.findAlternativeStream({
                      mediaId: params.mediaId,
                      title: effectiveTitle,
                      origTitle: effectiveOrigTitle,
                      year: effectiveYear,
                      season: params.season,
                      episode: params.episode,
                      translatorId: params.translatorId,
                      translatorName: params.translatorName,
                      strictTranslatorOnly: hasSpecificTranslator,
                    });
                    const upgraded = pickBetterQualityStream(rezkaStream, [altCandidate]);
                    if (upgraded) return upgraded;
                  } catch (_) {}
                }
                return rezkaStream;
              }
            } catch (err: any) {
              mirrorFailed = true;
              failedMirrors.add(mirror);
              break;
            }
          }
        }
      }
    }

    // Try finding alternative stream online via Kinogo HDVB / Kinobase / web balancers (skip during fast subtitle probing)
    if ((!isUnreleasedMovie || Boolean(cachedCollapsEmbed) || this.isRezkaOpenMirror(this.activeMirror)) && !params.subtitlesOnly) {
      try {
        const altStream = await this.findAlternativeStream({
          mediaId: params.mediaId,
          title: effectiveTitle,
          origTitle: effectiveOrigTitle,
          year: effectiveYear,
          season: params.season,
          episode: params.episode,
          translatorId: params.translatorId,
          translatorName: params.translatorName,
          skipShiza: params.skipShiza,
        });
        if (altStream && ((altStream.streams && altStream.streams.length > 0) || altStream.embedUrl)) {
          return altStream;
        }
      } catch (err: any) {
        if (err?.message?.includes('анонс')) throw err;
      }
    }

    if (isUnreleasedMovie) {
      const label = cachedItem?.type === 'series' || cachedItem?.type === 'shows' ? 'Сериал' : 'Фильм';
      throw new Error(
        `${label} «${effectiveTitle || label}» (${effectiveYear || currentYear}) ещё не вышел в прокат или цифровой релиз. Доступен официальный трейлер.`
      );
    }

    if (hadAntiBotOrSession) {
      throw new Error(
        'HDRezka требует пройти проверку «Я не бот» или обновить сессию. Нажмите «Пройти проверку» для запуска видео.'
      );
    }

    if (lastActiveMirrorMessage) {
      throw new Error(lastActiveMirrorMessage);
    }

    throw new Error(
      'Видеопоток временно недоступен или ограничен правообладателем на серверах HDRezka. Попробуйте выбрать другую озвучку, другое зеркало в Настройках или открыть другой фильм.'
    );
  }

  public async searchFast(query: string) {
    if (!query.trim()) return [];
    const animePromise = this.searchAnimeMirrors(query);
    if (this.isKinobase() || this.isKinogo() || this.isHdStudio() || this.isMoverUz() || this.isRezkaOpenMirror()) {
      const [kItems, gItems, hItems, mItems, rItems, animeItems] = await Promise.all([
        this.hasWorkingKinobase() || this.isKinobase() ? this.searchKinobase(query) : Promise.resolve([]),
        this.searchKinogo(query),
        this.searchHdStudio(query),
        this.searchMoverUz(query),
        this.searchRezkaOpen(query),
        animePromise,
      ]);
      const primary = this.isMoverUz()
        ? [...mItems, ...gItems, ...hItems, ...rItems, ...kItems, ...animeItems]
        : this.isHdStudio()
          ? [...hItems, ...rItems, ...gItems, ...mItems, ...kItems, ...animeItems]
          : this.isKinogo()
            ? [...gItems, ...rItems, ...hItems, ...mItems, ...kItems, ...animeItems]
            : this.isRezkaOpenMirror()
              ? [...rItems, ...hItems, ...gItems, ...mItems, ...kItems, ...animeItems]
              : [...kItems, ...rItems, ...gItems, ...hItems, ...mItems, ...animeItems];
      const merged = this.dedupeMediaItems(primary);
      if (merged.length > 0) return merged.slice(0, 15);
    }
    try {
      const formData = new URLSearchParams();
      formData.append('q', query.trim());

      const res = await appFetch(`${this.activeMirror}/engine/ajax/search.php`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          'Referer': this.activeMirror,
        },
        body: formData.toString(),
        signal: createTimeoutSignal(this.timeoutMs),
      });

      const html = await res.text();
      if (this.isAntiBot(html)) throw new Error('Anti-bot challenge');
      const $ = cheerio.load(html);
      const results: Array<{
        id: string;
        title: string;
        url: string;
        rating?: number;
        origTitle?: string;
        year?: number;
        type?: ContentType;
      }> = [];

      $('.b-search__section_list li').each((_, el) => {
        const a = $(el).find('a');
        const title = $(el).find('.enty').text().trim() || a.text().trim();
        const url = a.attr('href') || '';
        const fullText = a.text().trim();
        const rText = $(el).find('.rating').text().trim();
        const rating = rText ? parseFloat(rText) : undefined;

        const yMatch = fullText.match(/\b(19\d{2}|20\d{2})\b/);
        const year = yMatch ? parseInt(yMatch[1], 10) : undefined;

        let type: ContentType = 'films';
        if (url.includes('/series/')) type = 'series';
        else if (url.includes('/cartoons/')) type = 'cartoons';
        else if (url.includes('/animation/')) type = 'animation';

        const parenMatch = fullText.match(/\(([^)]+)\)/);
        let origTitle = '';
        if (parenMatch) {
          const parts = parenMatch[1].split(',').map(s => s.trim());
          origTitle = parts.find(p => !/\b(19\d{2}|20\d{2})\b/.test(p) && !['мультфильм', 'сериал', 'аниме', 'фильм'].includes(p.toLowerCase())) || parts[0];
        }

        const id = url.split('/').pop()?.split('-')[0] || '';
        const cached = this.mediaCache.get(url) || this.mediaCache.get(id);
        const fbMatch = FALLBACK_ITEMS.find((fi) => fi.id === id || fi.url === url || fi.title.toLowerCase() === title.toLowerCase());
        const poster = cached?.poster || fbMatch?.poster || '';

        if (title && url) {
          const item = { id, title, origTitle, url, year, rating, type, poster };
          this.mediaCache.set(url, item);
          if (id) this.mediaCache.set(id, item);
          results.push(item);
        }
      });

      if (results.length > 0) {
        const animeItems = await animePromise;
        return this.dedupeMediaItems([...(results as any), ...animeItems]).slice(0, 15);
      }
    } catch {}

    const [kItems, gItems, hItems, animeItems] = await Promise.all([
      this.searchKinobase(query),
      this.searchKinogo(query),
      this.searchHdStudio(query),
      animePromise,
    ]);
    const combinedFallback = this.dedupeMediaItems([...kItems, ...gItems, ...hItems, ...animeItems]);
    if (combinedFallback.length > 0) return combinedFallback.slice(0, 15);

    const q = query.toLowerCase();
    return FALLBACK_ITEMS.filter(
      (i) => i.title.toLowerCase().includes(q) || (i.origTitle && i.origTitle.toLowerCase().includes(q))
    ).map((i) => {
      const item = {
        id: i.id,
        title: i.title,
        origTitle: i.origTitle,
        url: i.url,
        year: i.year,
        rating: i.rating,
        type: i.type,
      };
      this.mediaCache.set(i.url, item);
      this.mediaCache.set(i.id, item);
      return item;
    });
  }

  private buildUpcomingDetailsFromMeta(
    urlOrId: string,
    explicitUrl: string,
    meta?: Partial<MediaItem>
  ): MediaDetails {
    const id = meta?.id || urlOrId;
    const url = explicitUrl || urlOrId;
    return {
      id,
      title: meta?.title || 'Скоро в кино',
      origTitle: meta?.origTitle || '',
      poster: meta?.poster || '',
      year: meta?.year || new Date().getFullYear() + 1,
      country: meta?.country || '',
      genres: meta?.genres || [],
      type: meta?.type || 'series',
      description: meta?.info || '',
      directors: [],
      actors: [],
      translators: [],
      seasons: [],
      similar: [],
      url,
      releaseDate: meta?.releaseDate,
      isUnreleased: true,
    };
  }

  private async resolveReleasedUpcomingToMirror(
    title?: string,
    origTitle?: string,
    type?: ContentType,
    year?: number
  ): Promise<MediaDetails | null> {
    const query = (title || origTitle || '').trim();
    if (!query) return null;
    try {
      const filterType: SearchFilterType =
        type === 'series' || type === 'shows'
          ? 'series'
          : type === 'cartoons' || type === 'animation'
            ? 'cartoons'
            : type === 'films'
              ? 'films'
              : 'all';
      const [kItems, gItems] = await Promise.all([
        this.searchKinobase(query).catch(() => []),
        this.searchKinogo(query).catch(() => []),
      ]);
      const candidates = this.dedupeMediaItems([...kItems, ...gItems]).filter(
        (it) =>
          it.url &&
          !it.url.startsWith('upcoming://') &&
          !it.isUnreleased &&
          (filterType === 'all' || matchesSearchFilterType(it, filterType)) &&
          (!year || (typeof it.year === 'number' && Math.abs(it.year - year) <= 1))
      );
      const match = pickBestMirrorMatch(candidates, { title, origTitle, year, type });
      if (!match) return null;
      const liveDetails = await this.getDetails(match.url, match);
      if (liveDetails && !liveDetails.antiBot && !liveDetails.isUnreleased) {
        return liveDetails;
      }
    } catch {}
    return null;
  }

  private async getUpcomingSyntheticDetails(
    urlOrId: string,
    explicitUrl: string,
    meta?: Partial<MediaItem>
  ): Promise<MediaDetails> {
    const direct = this.upcomingDetailsCache.get(urlOrId) || this.upcomingDetailsCache.get(explicitUrl);
    if (direct) {
      const relDate = direct.releaseDate ? parseReleaseDate(direct.releaseDate) : null;
      if (direct.isUnreleased && (!relDate || relDate.getTime() > Date.now())) {
        return direct;
      }
      const resolved = await this.resolveReleasedUpcomingToMirror(
        direct.title,
        direct.origTitle,
        direct.type,
        direct.year
      );
      if (resolved) return resolved;
      return direct;
    }

    const target = explicitUrl || urlOrId;
    const tvmazeMatch = target.match(/upcoming(?::\/\/|-)tvmaze[/-](\d+)/i);
    if (tvmazeMatch) {
      const showId = tvmazeMatch[1];
      try {
        const res = await appFetch(`https://api.tvmaze.com/shows/${showId}`, {
          headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
          signal: createTimeoutSignal(4000),
        });
        if (res.ok) {
          const show: any = await res.json().catch(() => null);
          if (show?.id && show?.name) {
            const now = new Date();
            const premieredDate = show.premiered ? parseReleaseDate(String(show.premiered)) : null;
            const isUnreleased =
              !show.premiered ||
              (premieredDate !== null && premieredDate.getTime() > now.getTime()) ||
              show.status === 'In Development' ||
              show.status === 'To Be Determined';
            const isCartoon =
              show.type === 'Animation' ||
              (Array.isArray(show.genres) && show.genres.some((g: string) => /animation|anime/i.test(g)));
            const showType: ContentType = isCartoon ? 'cartoons' : 'series';
            if (!isUnreleased) {
              const resolved = await this.resolveReleasedUpcomingToMirror(
                meta?.title || String(show.name),
                String(show.name),
                showType,
                premieredDate ? premieredDate.getFullYear() : meta?.year
              );
              if (resolved) return resolved;
            }
            const details: MediaDetails = {
              id: `upcoming-tvmaze-${show.id}`,
              title: String(show.name),
              origTitle: String(show.name),
              poster: show.image?.original || show.image?.medium || meta?.poster || '',
              year: premieredDate ? premieredDate.getFullYear() : meta?.year || now.getFullYear() + 1,
              country: show.network?.country?.name || show.webChannel?.country?.name || meta?.country || '',
              genres: Array.isArray(show.genres) ? show.genres : meta?.genres || [],
              type: showType,
              ratingImdb: typeof show.rating?.average === 'number' ? show.rating.average : undefined,
              description: typeof show.summary === 'string' ? show.summary.replace(/<[^>]+>/g, '').trim() : '',
              directors: [],
              actors: [],
              translators: [],
              seasons: [],
              similar: [],
              url: `upcoming://tvmaze/${show.id}`,
              releaseDate: show.premiered ? sanitizeReleaseDate(String(show.premiered)) || String(show.premiered) : meta?.releaseDate,
              isUnreleased,
            };
            this.upcomingDetailsCache.set(details.url!, details);
            this.upcomingDetailsCache.set(details.id, details);
            return details;
          }
        }
      } catch {}
    }

    const wikiMatch = target.match(/upcoming(?::\/\/|-)wiki[/-](\d+)/i);
    if (wikiMatch) {
      const pageId = wikiMatch[1];
      try {
        const res = await appFetch(
          `https://ru.wikipedia.org/w/api.php?action=query&pageids=${encodeURIComponent(pageId)}&prop=pageimages|extracts&piprop=thumbnail&pithumbsize=500&exintro=1&explaintext=1&format=json`,
          {
            headers: { 'User-Agent': 'HDRezkaDesktop/1.0', Accept: 'application/json' },
            signal: createTimeoutSignal(4000),
          }
        );
        if (res.ok) {
          const json: any = await res.json().catch(() => null);
          const page = json?.query?.pages?.[pageId];
          if (page && !page.missing) {
            const parsed = this.parseWikiUpcomingPage(page, meta?.type || 'series');
            if (parsed) {
              this.upcomingDetailsCache.set(parsed.details.url!, parsed.details);
              this.upcomingDetailsCache.set(parsed.details.id, parsed.details);
              return parsed.details;
            }
            // Page exists on Wikipedia but is no longer marked upcoming -> try live mirrors
            const cleanTitle = String(page.title || '').replace(/\s*\([^)]*\)\s*$/g, '').trim();
            const resolved = await this.resolveReleasedUpcomingToMirror(
              cleanTitle || meta?.title,
              meta?.origTitle,
              meta?.type,
              meta?.year
            );
            if (resolved) return resolved;
          }
        }
      } catch {}
    }

    return this.buildUpcomingDetailsFromMeta(urlOrId, explicitUrl, meta);
  }

  private parseWikiUpcomingPage(
    page: any,
    fallbackType: ContentType = 'series'
  ): { item: MediaItem; details: MediaDetails } | null {
    const rawTitle = String(page?.title || '').trim();
    const extract = String(page?.extract || '').trim();
    const pageId = page?.pageid ? String(page.pageid) : '';
    if (!rawTitle || !pageId || !extract) return null;

    const combined = `${rawTitle} ${extract}`;
    const isMediaWork = /(?:телесериал|мини-сериал|веб-сериал|сериал|мультсериал|мультфильм|анимационн\w*\s+фильм|фильм|аниме)/i.test(
      combined
    );
    if (!isMediaWork) return null;

    let type: ContentType = fallbackType;
    if (/мультсериал|мультфильм|анимационн/i.test(combined)) type = 'cartoons';
    else if (/телесериал|мини-сериал|веб-сериал|сериал/i.test(combined)) type = 'series';
    else if (/фильм/i.test(combined)) type = 'films';

    const now = new Date();
    const currentYear = now.getFullYear();
    const yearMatches = Array.from(combined.matchAll(/\b(20\d{2})\b/g)).map((m) => parseInt(m[1], 10));
    const futureYear = yearMatches.find((y) => y > currentYear && y <= currentYear + 8);
    const dateMatch = extract.match(
      /\b(\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)\s+20\d{2})\b/i
    );
    const releaseDate = dateMatch ? dateMatch[1] : undefined;
    const parsedReleaseDate = releaseDate ? parseReleaseDate(releaseDate) : null;
    const hasFutureReleaseDate = Boolean(parsedReleaseDate && parsedReleaseDate.getTime() > now.getTime());
    const hasAlreadyReleasedWording =
      /(?:выходил\s+с|премьера\s+состоялась|был\s+выпущен|вышел\s+в\s+прокат|вышедший\s+в)/i.test(extract);
    const hasUpcomingWording =
      /(?:предстоящ|запланирован|выйдет|премьера\s+состоится|ожидается|в\s+разработке|анонсирован|должен\s+выйти|намечена?\s+на)/i.test(
        extract
      );
    const isUnreleased = hasFutureReleaseDate || (!hasAlreadyReleasedWording && Boolean(futureYear || hasUpcomingWording));
    if (!isUnreleased) return null;

    const cleanTitle = rawTitle.replace(/\s*\([^)]*\)\s*$/g, '').trim() || rawTitle;
    const origMatch = extract.match(/(?:англ\.|ориг\.)\s*([^;)\n—–]{2,70})/i);
    const origTitle = origMatch ? origMatch[1].replace(/[«»"']/g, '').trim() : '';
    const year = futureYear || (parsedReleaseDate ? parsedReleaseDate.getFullYear() : undefined) || yearMatches.find((y) => y >= currentYear) || currentYear + 1;
    const poster = typeof page?.thumbnail?.source === 'string' ? page.thumbnail.source : '';

    const id = `upcoming-wiki-${pageId}`;
    const url = `upcoming://wiki/${pageId}`;
    const item: MediaItem = {
      id,
      title: cleanTitle,
      origTitle: origTitle || undefined,
      url,
      poster,
      year,
      type,
      info: releaseDate ? `Скоро · ${releaseDate}` : `Скоро · ${year}`,
      releaseDate,
      isUnreleased: true,
    };
    const details: MediaDetails = {
      id,
      title: cleanTitle,
      origTitle,
      poster,
      year,
      country: '',
      genres: [],
      type,
      description: extract,
      directors: [],
      actors: [],
      translators: [],
      seasons: [],
      similar: [],
      url,
      releaseDate,
      isUnreleased: true,
    };
    return { item, details };
  }

  public async searchUpcomingMetadata(query: string, filterType: SearchFilterType = 'all'): Promise<MediaItem[]> {
    const cleanQ = query.trim();
    if (!cleanQ || filterType === 'trailers') return [];

    const now = new Date();
    const queryTokens = cleanQ
      .toLowerCase()
      .replace(/[^a-zа-яёіїєґ0-9\s]+/gi, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const matchesQuery = (title: string, origTitle?: string): boolean => {
      if (queryTokens.length === 0) return true;
      const hay = `${title} ${origTitle || ''}`.toLowerCase();
      const matched = queryTokens.filter((tok) => hay.includes(tok)).length;
      return matched >= Math.max(1, Math.ceil(queryTokens.length * 0.6));
    };

    const tvMazePromise =
      filterType === 'all' || filterType === 'series' || filterType === 'cartoons'
        ? (async (): Promise<MediaItem[]> => {
            try {
              const res = await appFetch(
                `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(cleanQ)}`,
                {
                  headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
                  signal: createTimeoutSignal(3500),
                }
              );
              if (!res.ok) return [];
              const list: any[] = await res.json().catch(() => []);
              if (!Array.isArray(list)) return [];

              const out: MediaItem[] = [];
              for (const entry of list.slice(0, 8)) {
                const show = entry?.show;
                if (!show?.id || !show?.name) continue;
                const premieredDate = show.premiered ? parseReleaseDate(String(show.premiered)) : null;
                const isUnreleased =
                  !show.premiered ||
                  (premieredDate !== null && premieredDate.getTime() > now.getTime()) ||
                  show.status === 'In Development' ||
                  show.status === 'To Be Determined';
                if (!isUnreleased) continue;

                const isCartoon =
                  show.type === 'Animation' ||
                  (Array.isArray(show.genres) && show.genres.some((g: string) => /animation|anime/i.test(g)));
                const itemType: ContentType = isCartoon ? 'cartoons' : 'series';
                if (filterType !== 'all' && !matchesSearchFilterType({ type: itemType, genres: show.genres }, filterType)) {
                  continue;
                }
                if (!matchesQuery(String(show.name))) continue;

                const id = `upcoming-tvmaze-${show.id}`;
                const url = `upcoming://tvmaze/${show.id}`;
                const year = premieredDate ? premieredDate.getFullYear() : now.getFullYear() + 1;
                const releaseDate = show.premiered ? String(show.premiered) : undefined;
                const poster = show.image?.medium || show.image?.original || '';
                const country = show.network?.country?.name || show.webChannel?.country?.name || '';
                const genres = Array.isArray(show.genres) ? show.genres : [];

                const item: MediaItem = {
                  id,
                  title: String(show.name),
                  origTitle: String(show.name),
                  url,
                  poster,
                  year,
                  country: country || undefined,
                  genres,
                  type: itemType,
                  rating: typeof show.rating?.average === 'number' ? show.rating.average : undefined,
                  info: releaseDate ? `Скоро · ${releaseDate}` : `Скоро · ${year}`,
                  releaseDate,
                  isUnreleased: true,
                };
                const details: MediaDetails = {
                  id,
                  title: item.title,
                  origTitle: item.origTitle || item.title,
                  poster: show.image?.original || poster,
                  year,
                  country,
                  genres,
                  type: itemType,
                  ratingImdb: item.rating,
                  description: typeof show.summary === 'string' ? show.summary.replace(/<[^>]+>/g, '').trim() : '',
                  directors: [],
                  actors: [],
                  translators: [],
                  seasons: [],
                  similar: [],
                  url,
                  releaseDate,
                  isUnreleased: true,
                };
                this.mediaCache.set(url, item);
                this.mediaCache.set(id, item);
                this.mediaUrlCache.set(id, url);
                this.upcomingDetailsCache.set(url, details);
                this.upcomingDetailsCache.set(id, details);
                out.push(item);
              }
              return out;
            } catch {
              return [];
            }
          })()
        : Promise.resolve([]);

    const wikiPromise = (async (): Promise<MediaItem[]> => {
      try {
        const typeHint =
          filterType === 'series'
            ? ' телесериал'
            : filterType === 'cartoons'
              ? ' мультфильм'
              : filterType === 'films'
                ? ' фильм'
                : '';
        const res = await appFetch(
          `https://ru.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
            `${cleanQ}${typeHint}`
          )}&gsrlimit=6&prop=pageimages|extracts&piprop=thumbnail&pithumbsize=500&exintro=1&explaintext=1&format=json`,
          {
            headers: { 'User-Agent': 'HDRezkaDesktop/1.0', Accept: 'application/json' },
            signal: createTimeoutSignal(3500),
          }
        );
        if (!res.ok) return [];
        const json: any = await res.json().catch(() => null);
        const pages = json?.query?.pages ? Object.values(json.query.pages) : [];
        const out: MediaItem[] = [];
        for (const page of pages) {
          const parsed = this.parseWikiUpcomingPage(
            page,
            filterType === 'all' ? 'series' : (filterType as ContentType)
          );
          if (!parsed) continue;
          if (filterType !== 'all' && !matchesSearchFilterType(parsed.item, filterType)) continue;
          if (!matchesQuery(parsed.item.title, parsed.item.origTitle)) continue;

          this.mediaCache.set(parsed.item.url, parsed.item);
          this.mediaCache.set(parsed.item.id, parsed.item);
          this.mediaUrlCache.set(parsed.item.id, parsed.item.url);
          this.upcomingDetailsCache.set(parsed.details.url!, parsed.details);
          this.upcomingDetailsCache.set(parsed.details.id, parsed.details);
          out.push(parsed.item);
        }
        return out;
      } catch {
        return [];
      }
    })();

    const [wikiItems, tvItems] = await Promise.all([wikiPromise, tvMazePromise]);
    return this.dedupeMediaItems([...wikiItems, ...tvItems]).slice(0, 6);
  }

  private async enrichUnreleasedReleaseDate(details: MediaDetails): Promise<MediaDetails> {
    if (!details || details.antiBot || !details.isUnreleased) return details;
    if (parseReleaseDate(details.releaseDate)) return details;
    try {
      const found = await this.lookupReleaseDate({
        mediaId: details.id,
        title: details.title,
        origTitle: details.origTitle,
        year: details.year,
        type: details.type,
        url: details.url,
        releaseDate: details.releaseDate,
      });
      const nextDate = isBetterReleaseDate(found.releaseDate, details.releaseDate)
        ? found.releaseDate
        : details.releaseDate;
      const nextYear = details.year || found.year || 0;
      if (nextDate !== details.releaseDate || nextYear !== details.year) {
        const enriched = { ...details, releaseDate: nextDate, year: nextYear };
        const existing = this.mediaCache.get(details.id) || (details.url ? this.mediaCache.get(details.url) : undefined);
        if (existing) {
          const updatedCache = { ...existing, ...(nextDate ? { releaseDate: nextDate } : {}), ...(nextYear ? { year: nextYear } : {}) };
          this.mediaCache.set(details.id, updatedCache);
          if (details.url) this.mediaCache.set(details.url, updatedCache);
        }
        return enriched;
      }
    } catch {}
    return details;
  }

  /** Looks up exact or approximate release date from Wikipedia/Wikidata and TVMaze when mirror lacks an exact date. */
  public async lookupReleaseDate(params: {
    mediaId?: string;
    title: string;
    origTitle?: string;
    year?: number;
    type?: ContentType;
    url?: string;
    releaseDate?: string;
  }): Promise<ReleaseDateLookupResult> {
    const existingClean = sanitizeReleaseDate(params.releaseDate);
    const existingExact = existingClean ? parseReleaseDate(existingClean) : null;
    if (existingExact) {
      return {
        releaseDate: existingClean,
        precision: 'exact',
        year: params.year || existingExact.getFullYear(),
        source: 'mirror',
      };
    }

    const cleanTitle = cleanMirrorDisplayTitle(params.title || '').replace(/\s*\(\d{4}\).*$/, '').trim();
    const cleanOrig = cleanMirrorDisplayTitle(params.origTitle || '').replace(/\s*\(\d{4}\).*$/, '').trim();
    const validYear =
      typeof params.year === 'number' && Number.isFinite(params.year) && params.year >= 1900 ? params.year : undefined;

    if (!cleanTitle && !cleanOrig) {
      return {
        releaseDate: existingClean || undefined,
        precision: existingClean || validYear ? 'approximate' : 'unknown',
        year: validYear,
        source: existingClean ? 'mirror' : undefined,
      };
    }

    const cacheKey = `${cleanTitle.toLowerCase()}|${cleanOrig.toLowerCase()}|${validYear || ''}|${params.type || ''}`;
    const cached = this.releaseDateLookupCache.get(cacheKey);
    if (cached) {
      const ttl = cached.value.precision === 'exact' ? 6 * 60 * 60 * 1000 : 15 * 60 * 1000;
      if (Date.now() - cached.ts < ttl) {
        return cached.value;
      }
    }

    const inFlight = this.releaseDateLookupInFlight.get(cacheKey);
    if (inFlight) return inFlight;

    const run = (async (): Promise<ReleaseDateLookupResult> => {
      const stripAccents = (s: string): string => s.replace(/\u0301/g, '').toLowerCase();
      const tokenize = (s: string): string[] =>
        stripAccents(s)
          .replace(/[^a-zа-яёіїєґ0-9\s]+/gi, ' ')
          .split(/\s+/)
          .filter((t) => t.length >= 2 || /^\d+$/.test(t));
      const titleTokens = tokenize(cleanTitle);
      const origTokens = tokenize(cleanOrig);
      const matchesTitle = (haystack: string): boolean => {
        const low = stripAccents(haystack);
        const check = (toks: string[]) => {
          if (toks.length === 0) return false;
          const matched = toks.filter((tok) =>
            /^\d+$/.test(tok) ? new RegExp(`(?<![0-9])${tok}(?![0-9])`).test(low) : low.includes(tok)
          ).length;
          return matched >= Math.max(1, Math.ceil(toks.length * 0.6));
        };
        return check(titleTokens) || check(origTokens);
      };

      const wikiHeaders = {
        'User-Agent': `HDRezkaApp/${this.version} (https://github.com/KDGOfficial/HDRezka-App)`,
        Accept: 'application/json',
      };

      const NON_WORK_TITLE_RE =
        /(?:\((?:soundtrack|score|novel|book|comics?|video game|game|franchise|саундтрек|роман|книга|комикс|игра|франшиза)\)$|^(?:production of|marketing of|list of|производство фильмов|список)\b)/i;
      const isMediaExtract = (text: string): boolean =>
        /(?:фильм|сериал|телесериал|мультфильм|мультсериал|аниме|анимацион|film|movie|series|television|animated|anime|miniseries|season)/i.test(
          text
        );

      let anyRemoteOk = false;

      const searchWikiPages = async (
        host: 'ru.wikipedia.org' | 'en.wikipedia.org',
        query: string
      ): Promise<Array<{ title: string; extract: string; qid?: string }>> => {
        try {
          const res = await appFetch(
            `https://${host}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
              query
            )}&gsrlimit=4&prop=pageprops|extracts&ppprop=wikibase_item&exintro=1&explaintext=1&exlimit=max&format=json`,
            { headers: wikiHeaders, signal: createTimeoutSignal(4500) }
          );
          if (!res.ok) return [];
          anyRemoteOk = true;
          const json: any = await res.json().catch(() => null);
          const pages = Object.values(json?.query?.pages || {}) as any[];
          pages.sort((a, b) => (a.index ?? 99) - (b.index ?? 99));

          return pages
            .filter((p) => {
              const pTitle = String(p?.title || '');
              const pExtract = String(p?.extract || '');
              if (!pTitle || NON_WORK_TITLE_RE.test(pTitle)) return false;
              if (!matchesTitle(`${pTitle} ${pExtract.slice(0, 260)}`)) return false;
              return isMediaExtract(`${pTitle} ${pExtract.slice(0, 400)}`);
            })
            .map((p) => ({
              title: String(p?.title || ''),
              extract: String(p?.extract || ''),
              qid: typeof p?.pageprops?.wikibase_item === 'string' ? p.pageprops.wikibase_item : undefined,
            }));
        } catch {
          return [];
        }
      };

      const fetchWikidataP577 = async (qid: string): Promise<ReleaseDateLookupResult | null> => {
        try {
          const wdRes = await appFetch(
            `https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=${encodeURIComponent(
              qid
            )}&property=P577&format=json`,
            { headers: wikiHeaders, signal: createTimeoutSignal(4000) }
          );
          if (!wdRes.ok) return null;
          anyRemoteOk = true;
          const wdJson: any = await wdRes.json().catch(() => null);
          const wdDate = extractWikidataReleaseDate(wdJson?.claims, validYear);
          if (!wdDate) return null;
          return {
            releaseDate: wdDate.releaseDate || undefined,
            precision: wdDate.precision,
            year: wdDate.year || validYear,
            source: 'wikidata',
          };
        } catch {
          return null;
        }
      };

      const typeHintRu =
        params.type === 'series'
          ? ' сериал'
          : params.type === 'cartoons'
            ? ' мультфильм'
            : params.type === 'animation'
              ? ' аниме'
              : ' фильм';
      const typeHintEn =
        params.type === 'series'
          ? ' TV series'
          : params.type === 'cartoons'
            ? ' animated'
            : params.type === 'animation'
              ? ' anime'
              : ' film';

      const ruPagesPromise = cleanTitle
        ? searchWikiPages(
            'ru.wikipedia.org',
            `${cleanTitle}${validYear ? ` ${validYear}` : ''}${typeHintRu}`
          )
        : Promise.resolve([]);

      const enQueryBase = cleanOrig || (/[a-z]{2,}/i.test(cleanTitle) ? cleanTitle : '');
      const enPagesPromise = enQueryBase
        ? searchWikiPages(
            'en.wikipedia.org',
            `${enQueryBase}${validYear ? ` ${validYear}` : ''}${typeHintEn}`
          )
        : Promise.resolve([]);

      const tvMazePromise =
        params.type === 'series' || params.type === 'cartoons' || params.type === 'animation'
          ? (async (): Promise<ReleaseDateLookupResult | null> => {
              try {
                const q = cleanOrig || cleanTitle;
                const res = await appFetch(
                  `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`,
                  {
                    headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
                    signal: createTimeoutSignal(3500),
                  }
                );
                if (!res.ok) return null;
                anyRemoteOk = true;
                const list: any[] = await res.json().catch(() => []);
                if (!Array.isArray(list)) return null;
                for (const entry of list.slice(0, 6)) {
                  const show = entry?.show;
                  if (!show?.name || !show?.premiered) continue;
                  if (!matchesTitle(String(show.name))) continue;
                  const parsed = parseReleaseDate(String(show.premiered));
                  if (!parsed) continue;
                  if (validYear && Math.abs(parsed.getFullYear() - validYear) > 2) continue;
                  return {
                    releaseDate: String(show.premiered),
                    precision: 'exact',
                    year: parsed.getFullYear(),
                    source: 'tvmaze',
                  };
                }
              } catch {}
              return null;
            })()
          : Promise.resolve(null);

      const [ruPages, enPages, tvRes] = await Promise.all([ruPagesPromise, enPagesPromise, tvMazePromise]);
      const allMatchedPages = [...ruPages, ...enPages];

      // Deduplicate QIDs across RU & EN Wikipedia (top 3 unique entities) and fetch only P577 (~5 KB each)
      const uniqueQids: string[] = [];
      for (const p of allMatchedPages) {
        if (p.qid && !uniqueQids.includes(p.qid)) {
          uniqueQids.push(p.qid);
          if (uniqueQids.length >= 3) break;
        }
      }

      const wdResults = uniqueQids.length > 0 ? await Promise.all(uniqueQids.map((qid) => fetchWikidataP577(qid))) : [];

      const textResults: ReleaseDateLookupResult[] = [];
      for (const p of allMatchedPages) {
        const fromText = extractWikipediaReleaseDate(p.extract, validYear);
        if (!fromText) continue;
        textResults.push({
          releaseDate: fromText.releaseDate || undefined,
          precision: fromText.precision,
          year: fromText.year || validYear,
          source: 'wikipedia',
        });
      }

      const candidates = [
        ...wdResults,
        ...textResults,
        tvRes,
      ].filter(Boolean) as ReleaseDateLookupResult[];

      let best: ReleaseDateLookupResult = {
        releaseDate: existingClean || undefined,
        precision: existingClean || validYear ? 'approximate' : 'unknown',
        year: validYear,
        source: existingClean ? 'mirror' : undefined,
      };

      for (const cand of candidates) {
        if (cand.precision === 'exact' && cand.releaseDate) {
          best = cand;
          break;
        }
        if (isBetterReleaseDate(cand.releaseDate, best.releaseDate)) {
          best = {
            ...cand,
            year: cand.year || best.year,
          };
        } else if (!best.year && cand.year) {
          best = {
            ...best,
            year: cand.year,
            precision: best.precision === 'unknown' ? 'approximate' : best.precision,
          };
        }
      }

      if (best.precision === 'exact' || anyRemoteOk) {
        this.releaseDateLookupCache.set(cacheKey, { value: best, ts: Date.now() });
      }
      return best;
    })();

    this.releaseDateLookupInFlight.set(cacheKey, run);
    try {
      return await run;
    } finally {
      this.releaseDateLookupInFlight.delete(cacheKey);
    }
  }

  public async getSeriesSchedule(params: {
    mediaId?: string;
    title: string;
    origTitle?: string;
    year?: number;
    type?: ContentType;
  }): Promise<SeriesScheduleResult | null> {
    const cleanBase = (s?: string) =>
      cleanMirrorDisplayTitle(s || '')
        .replace(/^\s*сериал\s+/i, '')
        .replace(/\s*\(\s*\d+\s*сезон[^)]*\)\s*/gi, ' ')
        .replace(/\s*\(\s*(?:19|20)\d{2}[^)]*\)\s*/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const cleanTitle = cleanBase(params.title);
    const cleanOrig = cleanBase(params.origTitle);
    const validYear =
      typeof params.year === 'number' && Number.isFinite(params.year) && params.year >= 1900 ? params.year : undefined;

    if (!cleanTitle && !cleanOrig) return null;

    const cacheKey = `${cleanTitle.toLowerCase()}|${cleanOrig.toLowerCase()}|${validYear || ''}`;
    const cached = this.seriesScheduleCache.get(cacheKey);
    if (cached) {
      const ttl = cached.value ? 30 * 60 * 1000 : 10 * 60 * 1000;
      if (Date.now() - cached.ts < ttl) return cached.value;
    }
    const inFlight = this.seriesScheduleInFlight.get(cacheKey);
    if (inFlight) return inFlight;

    const run = (async (): Promise<SeriesScheduleResult | null> => {
      const queries: string[] = [];
      const pushQuery = (q?: string) => {
        const trimmed = (q || '').trim();
        if (trimmed.length >= 2 && !queries.some((x) => x.toLowerCase() === trimmed.toLowerCase())) {
          queries.push(trimmed);
        }
      };

      if (cleanOrig) {
        for (const part of cleanOrig.split(/\s*\/\s*/)) pushQuery(part);
      }
      if (cleanTitle && /[a-z]{2,}/i.test(cleanTitle)) {
        pushQuery(cleanTitle);
      }

      // If only Cyrillic title is available (e.g. Kinogo), resolve English title via Russian Wikipedia langlinks
      if (queries.length === 0 && cleanTitle) {
        try {
          const wikiHeaders = {
            'User-Agent': `HDRezkaApp/${this.version} (https://github.com/KDGOfficial/HDRezka-App)`,
            Accept: 'application/json',
          };
          const wikiRes = await appFetch(
            `https://ru.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
              `${cleanTitle}${validYear ? ` ${validYear}` : ''} сериал`
            )}&gsrlimit=6&prop=langlinks&lllang=en&format=json`,
            { headers: wikiHeaders, signal: createTimeoutSignal(4500) }
          );
          if (wikiRes.ok) {
            const wJson: any = await wikiRes.json().catch(() => null);
            const pages = Object.values(wJson?.query?.pages || {}) as any[];
            const normToks = (s: string) =>
              s
                .toLowerCase()
                .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
                .split(/\s+/)
                .filter((w) => w.length >= 3);
            const cleanNorm = cleanTitle.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
            const cleanToks = normToks(cleanTitle);
            const NON_SERIES_DISAMBIG_RE = /\((?:фильм|роман|книга|серия фильмов|персонаж|игра|film|novel|book|film series|video game|character)\)\s*$/i;
            const SERIES_DISAMBIG_RE = /\((?:теле)?сериал|tv\s*series|miniseries/i;

            // Prioritize TV series articles ahead of generic articles
            pages.sort((a, b) => {
              const aSeries = SERIES_DISAMBIG_RE.test(`${a?.title || ''} ${a?.langlinks?.[0]?.['*'] || ''}`) ? 0 : 1;
              const bSeries = SERIES_DISAMBIG_RE.test(`${b?.title || ''} ${b?.langlinks?.[0]?.['*'] || ''}`) ? 0 : 1;
              if (aSeries !== bSeries) return aSeries - bSeries;
              return (a.index ?? 99) - (b.index ?? 99);
            });

            for (const pg of pages) {
              const ruTitle = typeof pg?.title === 'string' ? pg.title.trim() : '';
              const enTitle = typeof pg?.langlinks?.[0]?.['*'] === 'string' ? pg.langlinks[0]['*'].trim() : '';
              if (!ruTitle || !enTitle) continue;
              if (NON_SERIES_DISAMBIG_RE.test(ruTitle) || NON_SERIES_DISAMBIG_RE.test(enTitle)) continue;

              // Validate that the Wikipedia page's Russian title actually matches our Russian series title
              const ruBase = ruTitle.replace(/\s*\([^)]*\)\s*$/, '').trim();
              const ruNorm = ruBase.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
              const ruToks = normToks(ruBase);
              if (ruToks.length === 0 || cleanToks.length === 0) continue;
              const matchedRu = ruToks.filter((t) => cleanToks.includes(t)).length;
              const ruRatio = matchedRu / ruToks.length;
              const cleanRatio = matchedRu / cleanToks.length;
              const isPrefixMatch =
                cleanNorm === ruNorm || cleanNorm.startsWith(ruNorm + ' ') || ruNorm.startsWith(cleanNorm + ' ');
              const isSeriesArticle = SERIES_DISAMBIG_RE.test(`${ruTitle} ${enTitle}`);
              if (matchedRu === 0 || ruRatio < 0.6) continue;
              if (!isPrefixMatch && cleanRatio < 0.5 && !(isSeriesArticle && ruRatio === 1)) continue;

              pushQuery(enTitle.replace(/\s*\([^)]*\)\s*$/, '').trim());
            }
          }
        } catch {}
      }

      // Always keep raw title as last resort
      pushQuery(cleanTitle);

      let matchedShow: any = null;
      for (const q of queries.slice(0, 3)) {
        try {
          const res = await appFetch(
            `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`,
            {
              headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
              signal: createTimeoutSignal(4500),
            }
          );
          if (!res.ok) continue;
          const list: any[] = await res.json().catch(() => []);
          const pick = pickBestTvMazeShow(list, {
            title: cleanTitle,
            origTitle: cleanOrig || q,
            year: validYear,
          });
          if (pick) {
            matchedShow = pick;
            break;
          }
        } catch {}
      }

      if (!matchedShow?.id) {
        this.seriesScheduleCache.set(cacheKey, { value: null, ts: Date.now() });
        return null;
      }

      try {
        const epRes = await appFetch(
          `https://api.tvmaze.com/shows/${matchedShow.id}/episodes`,
          {
            headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
            signal: createTimeoutSignal(5000),
          }
        );
        if (!epRes.ok) return null;
        const rawEps: any[] = await epRes.json().catch(() => []);
        if (!Array.isArray(rawEps) || rawEps.length === 0) {
          this.seriesScheduleCache.set(cacheKey, { value: null, ts: Date.now() });
          return null;
        }

        const episodes: SeriesEpisodeScheduleItem[] = [];
        for (const ep of rawEps) {
          const season = Number(ep?.season);
          const episode = Number(ep?.number);
          if (!Number.isFinite(season) || season <= 0 || !Number.isFinite(episode) || episode <= 0) continue;
          const rawName = typeof ep?.name === 'string' ? ep.name.trim() : '';
          const cleanName = rawName && !/^(?:tba|tbd|episode\s+\d+)$/i.test(rawName) ? rawName : undefined;
          const airDate = typeof ep?.airdate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ep.airdate) ? ep.airdate : undefined;
          const airStamp = typeof ep?.airstamp === 'string' && ep.airstamp ? ep.airstamp : undefined;
          const runtime = typeof ep?.runtime === 'number' && ep.runtime > 0 ? ep.runtime : undefined;
          episodes.push({ season, episode, title: cleanName, airDate, airStamp, runtime });
        }

        const rawStatus = String(matchedShow.status || '').toLowerCase();
        const status: SeriesScheduleResult['status'] =
          rawStatus === 'running'
            ? 'running'
            : rawStatus === 'ended'
              ? 'ended'
              : rawStatus === 'in development' || rawStatus === 'to be determined'
                ? 'upcoming'
                : 'unknown';

        const result: SeriesScheduleResult = {
          showName: typeof matchedShow.name === 'string' ? matchedShow.name : undefined,
          status,
          network: matchedShow.network?.name || matchedShow.webChannel?.name || undefined,
          scheduleDays: Array.isArray(matchedShow.schedule?.days) ? matchedShow.schedule.days : undefined,
          episodes,
          source: 'tvmaze',
        };
        this.seriesScheduleCache.set(cacheKey, { value: result, ts: Date.now() });
        return result;
      } catch {
        return null;
      }
    })();

    this.seriesScheduleInFlight.set(cacheKey, run);
    try {
      return await run;
    } finally {
      this.seriesScheduleInFlight.delete(cacheKey);
    }
  }

  public async searchAdvanced(
    query: string,
    page = 1,
    filterType: SearchFilterType = 'all'
  ): Promise<SearchResult> {
    if (filterType === 'trailers') {
      return { items: [], page: 1, hasMore: false };
    }

    const filterItems = (list: MediaItem[]): MediaItem[] =>
      filterType === 'all' ? list : list.filter((it) => matchesSearchFilterType(it, filterType));

    const finalize = async (rawItems: MediaItem[], resPage: number, hasMore: boolean): Promise<SearchResult> => {
      let filtered = filterItems(rawItems);
      if (page === 1 && !hasStrongSearchMatch(filtered, query)) {
        const upcoming = await this.searchUpcomingMetadata(query, filterType);
        if (upcoming.length > 0) {
          filtered = this.dedupeMediaItems([...upcoming, ...filtered]);
        }
      }
      return { items: filtered, page: resPage, hasMore };
    };

    const includeAnime = page === 1 && (filterType === 'all' || filterType === 'cartoons');
    const animePromise = includeAnime ? this.searchAnimeMirrors(query) : Promise.resolve([]);
    if (this.isKinobase() || this.isKinogo() || this.isHdStudio() || this.isMoverUz()) {
      const backupOrigin = this.getKinobaseOrigin().includes('kinovod.pro')
        ? 'https://kinobase.org'
        : 'https://kinovod.pro';
      const [kItems, gItems, hItems, mItems, rItems, animeItems] = await Promise.all([
        this.hasWorkingKinobase() || this.isKinobase() ? this.searchKinobase(query) : Promise.resolve([]),
        page === 1 ? this.searchKinogo(query) : Promise.resolve([]),
        page === 1 ? this.searchHdStudio(query) : Promise.resolve([]),
        page === 1 ? this.searchMoverUz(query) : Promise.resolve([]),
        page === 1 ? this.searchRezkaOpen(query) : Promise.resolve([]),
        animePromise,
      ]);
      const kvItems =
        (this.hasWorkingKinobase() || this.isKinobase()) && kItems.length === 0 && page === 1
          ? await this.searchKinobase(query, backupOrigin)
          : [];
      const primary = this.isMoverUz()
        ? [...mItems, ...gItems, ...hItems, ...rItems, ...kItems, ...kvItems, ...animeItems]
        : this.isHdStudio()
          ? [...hItems, ...rItems, ...gItems, ...mItems, ...kItems, ...kvItems, ...animeItems]
          : this.isKinogo()
            ? [...gItems, ...rItems, ...hItems, ...mItems, ...kItems, ...kvItems, ...animeItems]
            : [...kItems, ...kvItems, ...rItems, ...gItems, ...hItems, ...mItems, ...animeItems];
      const merged = this.dedupeMediaItems(primary);
      if (merged.length > 0) {
        return await finalize(merged, 1, false);
      }
    }
    try {
      const url = this.isRezkaOpenMirror(this.activeMirror)
        ? `${this.activeMirror}/?do=search&subaction=search&story=${encodeURIComponent(query)}&search_start=${page}`
        : `${this.activeMirror}/search/?do=search&subaction=search&q=${encodeURIComponent(query)}&page=${page}`;
      const html = await this.fetchHtml(url, 0, Math.min(this.timeoutMs, 8000));
      if (this.isAntiBot(html)) throw new Error('Anti-bot challenge');
      const $ = cheerio.load(html);

      const items: MediaItem[] = [];
      $('.b-content__inline_item').each((_, el) => {
        const item = this.parseItem($(el), $);
        if (item) {
          this.mediaCache.set(item.url, item);
          this.mediaCache.set(item.id, item);
          items.push(item);
        }
      });

      if (items.length > 0) {
        const animeItems = await animePromise;
        const merged = this.dedupeMediaItems([...items, ...animeItems]);
        const hasMore = $('.b-navigation__next, a:contains("Вперед"), a:contains("Вперёд")').length > 0;
        return await finalize(merged, page, hasMore);
      }
    } catch {}

    // Fallback: Kinobase/Kinovod search, Kinogo search, HDStudio search, unprotected Anime mirrors
    const [kItems, gItems, hItems, animeItems] = await Promise.all([
      this.searchKinobase(query),
      this.searchKinogo(query),
      this.searchHdStudio(query),
      animePromise,
    ]);
    const combinedAdv = this.dedupeMediaItems([...kItems, ...gItems, ...hItems, ...animeItems]);
    if (combinedAdv.length > 0) {
      return await finalize(combinedAdv, 1, false);
    }

    const fastResults = await this.searchFast(query);
    const q = query.toLowerCase();
    const fallbackMatches = FALLBACK_ITEMS.filter(
      (i) => i.title.toLowerCase().includes(q) || (i.origTitle && i.origTitle.toLowerCase().includes(q))
    );

    const items: MediaItem[] = [];
    const seen = new Set<string>();

    for (const fr of fastResults) {
      if (!seen.has(fr.url)) {
        seen.add(fr.url);
        const fbMatch = FALLBACK_ITEMS.find(
          (fi) => fi.id === fr.id || fi.url === fr.url || fi.title.toLowerCase() === fr.title.toLowerCase()
        );
        const item: MediaItem = {
          id: fr.id || fr.url,
          title: fr.title,
          origTitle: fr.origTitle || fbMatch?.origTitle,
          url: fr.url,
          year: fr.year || fbMatch?.year,
          rating: fr.rating || fbMatch?.rating,
          type: fr.type || fbMatch?.type || 'films',
          poster: fbMatch?.poster || 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=500&auto=format&fit=crop&q=80',
          info: fbMatch?.info || `HDRezka: ${fr.title} (${fr.year || ''})`,
        };
        this.mediaCache.set(fr.url, item);
        this.mediaCache.set(item.id, item);
        items.push(item);
      }
    }

    for (const fb of fallbackMatches) {
      if (!seen.has(fb.url)) {
        seen.add(fb.url);
        this.mediaCache.set(fb.url, fb);
        this.mediaCache.set(fb.id, fb);
        items.push(fb);
      }
    }

    return await finalize(items, 1, false);
  }

  /**
   * Searches playable trailers via Rutube public API (played natively in TrailerModal, zero YouTube iframe).
   */
  public async searchTrailers(query: string): Promise<TrailerSearchItem[]> {
    const cleanQ = query.trim();
    if (!cleanQ) return [];

    const hasTrailerWord = /трейлер|тизер|trailer|teaser/i.test(cleanQ);
    const queries = hasTrailerWord
      ? [cleanQ]
      : [`${cleanQ} трейлер`, `${cleanQ} тизер`];

    const titleTokens = cleanQ
      .toLowerCase()
      .replace(/трейлер|тизер|trailer|teaser/gi, ' ')
      .replace(/[^a-zа-яёіїєґ0-9\s]+/gi, ' ')
      .split(/\s+/)
      .filter((tok) => tok.length >= 2);
    const yearMatch = cleanQ.match(/\b(19\d{2}|20\d{2})\b/);
    const queryYear = yearMatch ? parseInt(yearMatch[1], 10) : undefined;

    const seen = new Set<string>();
    const scored: Array<{ item: TrailerSearchItem; score: number }> = [];

    for (const q of queries) {
      try {
        const searchRes = await appFetch(
          `https://rutube.ru/api/search/video/?query=${encodeURIComponent(q)}&format=json`,
          {
            headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
            signal: createTimeoutSignal(6000),
          }
        );
        if (!searchRes.ok) continue;
        const searchJson: any = await searchRes.json().catch(() => null);
        const results: any[] = Array.isArray(searchJson?.results) ? searchJson.results : [];
        for (const r of results) {
          const vidId = r?.id ? String(r.id) : '';
          if (!vidId || r?.is_hidden || r?.is_deleted || seen.has(vidId)) continue;
          const score = scoreTrailerCandidate(r, titleTokens, queryYear);
          if (score <= -20) continue;
          seen.add(vidId);
          const itemTitle = String(r.title || '').trim();
          const itemYearMatch = itemTitle.match(/\b(19\d{2}|20\d{2})\b/);
          scored.push({
            score,
            item: {
              id: vidId,
              title: itemTitle,
              poster: typeof r.thumbnail_url === 'string' ? r.thumbnail_url : '',
              duration: typeof r.duration === 'number' && r.duration > 0 ? r.duration : undefined,
              year: itemYearMatch ? parseInt(itemYearMatch[1], 10) : undefined,
              publishedAt: typeof r.publication_ts === 'string' ? r.publication_ts : undefined,
              source: 'Rutube',
            },
          });
        }
        if (scored.length >= 8) break;
      } catch {}
    }

    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, 16)
      .map((s) => s.item);
  }

  /**
   * Resolves a playable direct HLS/MP4 trailer stream for a specific movie/series/anime or Rutube video ID.
   * Plays natively in our app's <video> + hls.js player (zero YouTube iframe).
   */
  public async getTrailer(params: {
    mediaId?: string;
    title: string;
    origTitle?: string;
    year?: number;
    url?: string;
    lang?: string;
    trailerUrl?: string;
    type?: ContentType;
    rutubeId?: string;
  }): Promise<TrailerResult | null> {
    // 0. Direct Rutube video ID (e.g. clicked from Search -> Trailers)
    if (params.rutubeId && params.rutubeId.trim()) {
      try {
        const optRes = await appFetch(
          `https://rutube.ru/api/play/options/${encodeURIComponent(params.rutubeId.trim())}/?no_404=true&referer=https://rutube.ru&format=json`,
          {
            headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
            signal: createTimeoutSignal(5000),
          }
        );
        if (optRes.ok) {
          const optJson: any = await optRes.json().catch(() => null);
          const streamUrl = String(optJson?.video_balancer?.m3u8 || optJson?.video_balancer?.default || '').trim();
          if (streamUrl && /^https?:\/\//i.test(streamUrl)) {
            return {
              streamUrl,
              isHls: /\.m3u8(?:$|[?#])/i.test(streamUrl),
              poster: typeof optJson?.thumbnail_url === 'string' ? optJson.thumbnail_url : undefined,
              title: params.title,
            };
          }
        }
      } catch {}
      return null;
    }

    // 1. Direct video stream URL already known on details (.m3u8 / .mp4 / .webm)
    if (params.trailerUrl && /\.(?:m3u8|mp4|webm)(?:$|[?#])/i.test(params.trailerUrl.trim())) {
      const streamUrl = params.trailerUrl.trim().startsWith('//')
        ? `https:${params.trailerUrl.trim()}`
        : params.trailerUrl.trim();
      return {
        streamUrl,
        isHls: /\.m3u8(?:$|[?#])/i.test(streamUrl),
        title: params.title,
      };
    }

    // 2. Resolve a direct HLS (.m3u8) trailer stream via Rutube public API (plays natively in our app's <video> + hls.js player, zero YouTube iframe)
    const primaryTitle = (params.title || params.origTitle || '').trim();
    const secondaryTitle =
      params.origTitle && params.origTitle.trim().toLowerCase() !== primaryTitle.toLowerCase()
        ? params.origTitle.trim()
        : '';
    if (!primaryTitle) return null;

    const yearStr = params.year && params.year > 1900 ? ` ${params.year}` : '';
    const queries = [
      ...(params.type === 'series'
        ? [`${primaryTitle} сериал${yearStr} трейлер`, ...(yearStr ? [`${primaryTitle} сериал трейлер`] : [])]
        : params.type === 'cartoons'
          ? [`${primaryTitle}${yearStr} мультфильм трейлер`]
          : []),
      `${primaryTitle}${yearStr} трейлер`,
      ...(yearStr ? [`${primaryTitle} трейлер`] : []),
      ...(secondaryTitle
        ? [
            ...(params.type === 'series' ? [`${secondaryTitle} series${yearStr} trailer`] : []),
            `${secondaryTitle}${yearStr} trailer`,
            `${secondaryTitle} трейлер`,
          ]
        : []),
    ];

    const titleTokens = `${primaryTitle} ${secondaryTitle}`
      .toLowerCase()
      .replace(/[^a-zа-яёіїєґ0-9\s]+/gi, ' ')
      .split(/\s+/)
      .filter((tok) => tok.length >= 2);

    const triedIds = new Set<string>();
    for (const q of queries) {
      try {
        const searchRes = await appFetch(
          `https://rutube.ru/api/search/video/?query=${encodeURIComponent(q)}&format=json`,
          {
            headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
            signal: createTimeoutSignal(6000),
          }
        );
        if (!searchRes.ok) continue;
        const searchJson: any = await searchRes.json().catch(() => null);
        const results: any[] = Array.isArray(searchJson?.results) ? searchJson.results : [];
        if (results.length === 0) continue;

        const ranked = results
          .filter((r) => r?.id && !r?.is_hidden && !r?.is_deleted && !triedIds.has(String(r.id)))
          .map((r) => ({ item: r, score: scoreTrailerCandidate(r, titleTokens, params.year) }))
          .filter((x) => x.score > -20)
          .sort((a, b) => b.score - a.score)
          .slice(0, 3);

        for (const { item } of ranked) {
          const vidId = String(item.id);
          triedIds.add(vidId);
          try {
            const optRes = await appFetch(
              `https://rutube.ru/api/play/options/${encodeURIComponent(vidId)}/?no_404=true&referer=https://rutube.ru&format=json`,
              {
                headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
                signal: createTimeoutSignal(5000),
              }
            );
            if (!optRes.ok) continue;
            const optJson: any = await optRes.json().catch(() => null);
            const streamUrl = String(optJson?.video_balancer?.m3u8 || optJson?.video_balancer?.default || '').trim();
            if (streamUrl && /^https?:\/\//i.test(streamUrl)) {
              return {
                streamUrl,
                isHls: /\.m3u8(?:$|[?#])/i.test(streamUrl),
                poster: typeof optJson?.thumbnail_url === 'string' ? optJson.thumbnail_url : item.thumbnail_url,
                title: params.title,
              };
            }
          } catch {}
        }
      } catch {}
    }

    return null;
  }
}
