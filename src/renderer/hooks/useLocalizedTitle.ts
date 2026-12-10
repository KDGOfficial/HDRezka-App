import { useEffect, useState } from 'react';
import { useSettingsStore } from '../stores/useSettingsStore';
import {
  cleanMirrorDisplayTitle,
  resolveImmediateLocalizedText,
  resolveImmediateLocalizedTitle,
} from '../../shared/utils';

type TargetLang = 'ru' | 'uk' | 'en';

const titleCache = new Map<string, string>();
const listeners = new Map<string, Set<() => void>>();
const pendingByLang: Record<TargetLang, Set<string>> = { ru: new Set(), uk: new Set(), en: new Set() };
const timersByLang: Record<TargetLang, ReturnType<typeof setTimeout> | null> = { ru: null, uk: null, en: null };

function flushTranslations(lang: TargetLang) {
  timersByLang[lang] = null;
  const batch = Array.from(pendingByLang[lang]);
  pendingByLang[lang].clear();
  if (batch.length === 0 || !window.api?.translateTitles) return;

  window.api
    .translateTitles(batch, lang)
    .then((translated) => {
      if (!translated || typeof translated !== 'object') return;
      for (const [orig, val] of Object.entries(translated)) {
        const cleanVal = (val || '').trim();
        if (!cleanVal) continue;
        const key = `${lang}:${orig}`;
        titleCache.set(key, cleanVal);
        const subs = listeners.get(key);
        if (subs) {
          subs.forEach((cb) => cb());
        }
      }
    })
    .catch(() => {});
}

function enqueueTranslation(lang: TargetLang, text: string) {
  const key = `${lang}:${text}`;
  if (titleCache.has(key)) return;
  pendingByLang[lang].add(text);
  if (!timersByLang[lang]) {
    timersByLang[lang] = setTimeout(() => flushTranslations(lang), 45);
  }
}

function useAsyncTranslation(rawText: string, immediate: string | null, language: TargetLang): string {
  const cacheKey = rawText && immediate === null ? `${language}:${rawText}` : '';
  const [, setTick] = useState(0);

  useEffect(() => {
    if (immediate !== null || !cacheKey) return;
    if (titleCache.has(cacheKey)) return;

    let set = listeners.get(cacheKey);
    if (!set) {
      set = new Set();
      listeners.set(cacheKey, set);
    }
    const notify = () => setTick((n) => n + 1);
    set.add(notify);
    enqueueTranslation(language, rawText);

    return () => {
      set?.delete(notify);
      if (set && set.size === 0) {
        listeners.delete(cacheKey);
      }
    };
  }, [immediate, cacheKey, language, rawText]);

  if (immediate !== null) return immediate;
  return (cacheKey && titleCache.get(cacheKey)) || rawText;
}

/**
 * Returns the localized movie/series title for the currently active app language (RU / UK / EN).
 */
export function useLocalizedTitle(title?: string, origTitle?: string): string {
  const language = useSettingsStore((s) => s.settings.language || 'ru');
  const cleanTitle = cleanMirrorDisplayTitle(title);
  const immediate = resolveImmediateLocalizedTitle(cleanTitle, origTitle, language);
  return useAsyncTranslation(cleanTitle, immediate, language);
}

/**
 * Returns the localized description, synopsis, or metadata text for the active app language (RU / UK / EN).
 */
export function useLocalizedText(text?: string): string {
  const language = useSettingsStore((s) => s.settings.language || 'ru');
  const cleanText = (text || '').trim();
  const immediate = resolveImmediateLocalizedText(cleanText, language);
  return useAsyncTranslation(cleanText, immediate, language);
}
