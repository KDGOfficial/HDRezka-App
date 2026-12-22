import { create } from 'zustand';
import { StreamData, VideoQualityStream, SubtitleTrack, MediaDetails } from '../../shared/types';
import {
  getResumableTime,
  selectPreferredTranslatorId,
  findMatchingWatchHistory,
  saveVoiceoverPreference,
  resolveRememberedVoiceover,
  mergeSeasons,
  selectBestQualityStream,
  filterAllowedLanguageTranslators,
} from '../../shared/utils';
import { getTranslation } from '../i18n';
import { useSettingsStore } from './useSettingsStore';
import { useMediaStore } from './useMediaStore';

interface PlayerState {
  isOpen: boolean;
  isTrailerOpen: boolean;
  mediaDetails: MediaDetails | null;
  translatorId: number;
  seasonId?: number;
  episodeId?: number;
  streamData: StreamData | null;
  currentQuality: string;
  currentStreamUrl: string;
  currentEmbedUrl: string;
  currentEmbedReferer: string;
  isHls: boolean;
  currentSubtitle: string; // subtitle language or 'off' (kept across episodes/translators)
  playbackSpeed: number;
  volume: number;
  initialTime: number;
  resumeOfferTime: number | null;
  isLoading: boolean;
  error: string | null;
  trailerUrl?: string;

  openPlayer: (params: {
    details: MediaDetails;
    translatorId: number;
    seasonId?: number;
    episodeId?: number;
    startTime?: number;
    silentResume?: boolean;
    forceRefresh?: boolean;
    skipShiza?: boolean;
  }) => Promise<void>;
  closePlayer: () => void;
  setTrailerOpen: (open: boolean) => void;
  dismissResumeOffer: () => void;
  setQuality: (quality: string, resumeAt?: number) => void;
  syncHlsQualities: (streams: VideoQualityStream[], activeQuality?: string) => void;
  setSubtitle: (language: string) => void;
  setPlaybackSpeed: (speed: number) => void;
  setVolume: (volume: number) => void;
  switchEpisode: (seasonId: number, episodeId: number, startFromZero?: boolean) => Promise<void>;
  switchTranslator: (translatorId: number, resumeAt?: number) => Promise<void>;
  retryPlayback: () => Promise<void>;
}

let playRequestSeq = 0;
// Remember when ShizaHD / OKCDN / VKUser is blocked or stalling on the user's ISP so subsequent episodes skip it immediately
let shizaBlockedInSession = false;

export const usePlayerStore = create<PlayerState>((set, get) => ({
  isOpen: false,
  isTrailerOpen: false,
  mediaDetails: null,
  translatorId: 0,
  seasonId: undefined,
  episodeId: undefined,
  streamData: null,
  currentQuality: '1080p',
  currentStreamUrl: '',
  currentEmbedUrl: '',
  currentEmbedReferer: '',
  isHls: false,
  currentSubtitle: 'off',
  playbackSpeed: 1.0,
  volume: 0.8,
  initialTime: 0,
  resumeOfferTime: null,
  isLoading: false,
  error: null,
  trailerUrl: undefined,

  openPlayer: async ({ details, translatorId, seasonId, episodeId, startTime, silentResume = false, forceRefresh = false, skipShiza = false }) => {
    const seq = ++playRequestSeq;
    if (skipShiza) shizaBlockedInSession = true;
    const effectiveSkipShiza = Boolean(skipShiza || shizaBlockedInSession);
    const explicitStart = typeof startTime === 'number' && Number.isFinite(startTime) ? Math.max(0, startTime) : 0;
    const uiLanguage = useSettingsStore.getState().settings.language || 'ru';
    const filteredTranslators = filterAllowedLanguageTranslators(details.translators, {
      type: details.type,
      country: details.country,
    });
    const cleanDetails: MediaDetails =
      filteredTranslators.length > 0
        ? { ...details, translators: filteredTranslators }
        : details;
    const matchedHistory = resolveRememberedVoiceover(cleanDetails, useMediaStore.getState().watchHistory);
    const hasExplicitAllowedTranslator =
      typeof translatorId === 'number' &&
      Number.isFinite(translatorId) &&
      (!cleanDetails.translators?.length || cleanDetails.translators.some((t) => t.id === translatorId));
    const activeTranslatorId = hasExplicitAllowedTranslator
      ? translatorId
      : selectPreferredTranslatorId(cleanDetails.translators, uiLanguage, {
          currentTranslatorId: cleanDetails.currentTranslatorId,
          type: cleanDetails.type,
          country: cleanDetails.country,
          savedTranslatorId: matchedHistory?.translatorId,
          savedTranslatorName: matchedHistory?.translatorName,
        });
    const tr = cleanDetails.translators?.find((t) => t.id === activeTranslatorId);
    const resolvedTranslatorName =
      tr?.name || (matchedHistory?.translatorId === activeTranslatorId ? matchedHistory.translatorName : undefined);

    set({
      isOpen: true,
      mediaDetails: { ...cleanDetails, currentTranslatorId: activeTranslatorId },
      translatorId: activeTranslatorId,
      seasonId,
      episodeId,
      isLoading: true,
      error: null,
      streamData: null,
      currentStreamUrl: '',
      currentEmbedUrl: '',
      currentEmbedReferer: '',
      trailerUrl: undefined,
      initialTime: explicitStart,
      resumeOfferTime: !silentResume && explicitStart >= 5 ? explicitStart : null,
    });

    try {
      saveVoiceoverPreference(details, activeTranslatorId, resolvedTranslatorName, {
        preserveExistingIfMissing: true,
        availableTranslators: details.translators,
      });

      // Fetch resume progress and video stream in parallel so playback starts faster
      const progressPromise =
        startTime === undefined && window.api
          ? (async () => {
              try {
                let prog = await window.api.getProgress(details.id, seasonId || 0, episodeId || 0);
                if (!prog || !prog.currentTime) {
                  const matched = findMatchingWatchHistory(useMediaStore.getState().watchHistory, details);
                  if (matched) {
                    if (matched.mediaId !== details.id) {
                      prog = await window.api.getProgress(matched.mediaId, seasonId || 0, episodeId || 0);
                    }
                    if (
                      (!prog || !prog.currentTime) &&
                      (matched.season || 0) === (seasonId || 0) &&
                      (matched.episode || 0) === (episodeId || 0)
                    ) {
                      prog = { currentTime: matched.currentTime, duration: matched.duration };
                    }
                  }
                }
                return getResumableTime(prog?.currentTime, prog?.duration);
              } catch {
                return 0;
              }
            })()
          : Promise.resolve(0);

      const streamPromise = window.api.getStream({
        mediaId: details.id,
        translatorId: activeTranslatorId,
        season: seasonId,
        episode: episodeId,
        isCamRip: tr?.camrip,
        isAds: tr?.ads,
        isDirector: tr?.director,
        title: details.title,
        origTitle: details.origTitle,
        year: details.year,
        translatorName: tr?.name || resolvedTranslatorName,
        forceRefresh,
        skipShiza: effectiveSkipShiza,
      });

      const [resumed, stream] = await Promise.all([progressPromise, streamPromise]);
      if (seq !== playRequestSeq) return;

      if (startTime === undefined && resumed > 0) {
        set({ initialTime: resumed, resumeOfferTime: silentResume ? null : resumed });
      }

      if (!stream || ((!stream.streams || stream.streams.length === 0) && !stream.embedUrl)) {
        throw new Error(getTranslation().player.errorNoStreamsForDub);
      }

      // Embedded player fallback (e.g. YummyAnime YouTube / Kodik / Aksor / Alloha embeds)
      if (stream.embedUrl && (!stream.streams || stream.streams.length === 0)) {
        set({
          translatorId: activeTranslatorId,
          streamData: stream,
          currentQuality: 'HD',
          currentStreamUrl: '',
          currentEmbedUrl: stream.embedUrl,
          currentEmbedReferer: stream.embedReferer || 'https://yummyani.me/',
          isHls: false,
          trailerUrl: stream.trailerUrl,
          isLoading: false,
        });
        useSettingsStore.getState().recordTasteSignal(details, 'watch');
        return;
      }

      // Pick max quality supported by user's screen ('auto') or respect explicit defaultQuality (2160p 4K / 1440p 2K / 1080p)
      const streams = stream.streams;
      const defaultQ = useSettingsStore.getState().settings.player.defaultQuality || 'auto';
      const preferredQuality = defaultQ === '2160p' || defaultQ === '1440p' ? defaultQ : defaultQ;
      const targetQuality = selectBestQualityStream(streams, preferredQuality) || streams[0];

      const useHls = !!targetQuality.hls;
      const streamUrl = targetQuality.hls || targetQuality.mp4;

      set({
        translatorId: activeTranslatorId,
        streamData: stream,
        currentQuality: targetQuality.quality,
        currentStreamUrl: streamUrl,
        currentEmbedUrl: '',
        currentEmbedReferer: '',
        isHls: useHls,
        trailerUrl: stream.trailerUrl,
        isLoading: false,
      });
      useSettingsStore.getState().recordTasteSignal(details, 'watch');
    } catch (err: any) {
      if (seq !== playRequestSeq) return;
      console.error('[usePlayerStore] Open error:', err);
      const t = getTranslation();
      let message = err?.message || t.player.errorPlayback;
      // Clean up internal Electron IPC prefixes
      message = message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      if (message.includes('сесси') || message.includes('бот') || message.includes('проверку')) {
        message = t.player.errorAntiBot;
      } else if (message.includes('<!doctype') || message.includes('Unexpected token') || message.includes('is not valid JSON')) {
        message = t.player.errorGeoOrUnavailable;
      }

      let trailerUrl = get().streamData?.trailerUrl;
      const tMatch = message.match(/https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\/[^\s"']+/);
      if (tMatch) {
        trailerUrl = tMatch[0];
      }

      set({
        isLoading: false,
        error: message,
        trailerUrl,
      });
    }
  },

  closePlayer: () => {
    ++playRequestSeq;
    set({
      isOpen: false,
      mediaDetails: null,
      streamData: null,
      currentStreamUrl: '',
      currentEmbedUrl: '',
      currentEmbedReferer: '',
      trailerUrl: undefined,
      initialTime: 0,
      resumeOfferTime: null,
      isLoading: false,
      error: null,
    });
  },

  dismissResumeOffer: () => set({ resumeOfferTime: null }),
  setTrailerOpen: (open) => set({ isTrailerOpen: open }),

  setQuality: (quality: string, resumeAt?: number) => {
    const { streamData, currentStreamUrl } = get();
    if (!streamData) return;
    const match = streamData.streams.find((s) => s.quality === quality);
    if (match) {
      const nextUrl = match.hls || match.mp4;
      const useHls = !!match.hls;
      set({
        currentQuality: quality,
        currentStreamUrl: nextUrl,
        isHls: useHls,
        ...(nextUrl !== currentStreamUrl && typeof resumeAt === 'number' && Number.isFinite(resumeAt) && resumeAt >= 0
          ? { initialTime: resumeAt }
          : {}),
      });
    }
  },

  syncHlsQualities: (streams: VideoQualityStream[], activeQuality?: string) => {
    const { streamData } = get();
    if (!streamData || streams.length === 0) return;
    const rankOf = (q: string) => {
      const low = (q || '').toLowerCase();
      if (low.includes('2160') || low.includes('4k')) return 2160;
      if (low.includes('1440') || low.includes('2k')) return 1440;
      if (low.includes('1080') && low.includes('ultra')) return 1081;
      return parseInt(low.replace(/[^\d]/g, ''), 10) || 0;
    };
    const mergedByQuality = new Map<string, VideoQualityStream>();
    for (const s of streams) {
      mergedByQuality.set(s.quality, s);
    }
    // Preserve extra non-HLS / higher-resolution streams (e.g. 2K 1440p / 4K 2160p) not present in the HLS manifest
    for (const existing of streamData.streams || []) {
      if (!mergedByQuality.has(existing.quality) && (!existing.hls || rankOf(existing.quality) >= 1440)) {
        mergedByQuality.set(existing.quality, existing);
      }
    }
    const merged = Array.from(mergedByQuality.values()).sort((a, b) => rankOf(b.quality) - rankOf(a.quality));
    set({
      streamData: { ...streamData, streams: merged },
      ...(activeQuality ? { currentQuality: activeQuality } : {}),
    });
  },

  setSubtitle: (language: string) => set({ currentSubtitle: language }),
  setPlaybackSpeed: (speed: number) => set({ playbackSpeed: speed }),
  setVolume: (volume: number) => set({ volume }),

  switchEpisode: async (seasonId: number, episodeId: number, startFromZero = false) => {
    const { mediaDetails, translatorId } = get();
    if (!mediaDetails) return;
    const activeTr = mediaDetails.translators?.find((t) => t.id === translatorId);
    saveVoiceoverPreference(mediaDetails, translatorId, activeTr?.name, {
      preserveExistingIfMissing: true,
      availableTranslators: mediaDetails.translators,
    });
    await get().openPlayer({
      details: { ...mediaDetails, currentTranslatorId: translatorId },
      translatorId,
      seasonId,
      episodeId,
      startTime: startFromZero ? 0 : undefined,
    });
    // Sync season/episode switch to Watch Together room when watching the room's series and authorized
    try {
      const { useWatchTogetherStore } = await import('./useWatchTogetherStore');
      const wt = useWatchTogetherStore.getState();
      if (wt.room && wt.canControlPlayback()) {
        const cur = wt.room.media;
        if (cur && cur.mediaId === mediaDetails.id && (cur.season !== seasonId || cur.episode !== episodeId)) {
          wt.setRoomMedia(
            {
              mediaId: mediaDetails.id,
              title: mediaDetails.title,
              origTitle: mediaDetails.origTitle,
              poster: mediaDetails.poster,
              year: mediaDetails.year,
              type: mediaDetails.type,
              url: mediaDetails.url,
              season: seasonId,
              episode: episodeId,
            },
            { autoPlay: true, startPositionSec: 0 }
          ).catch(() => {});
        }
      }
    } catch {}
  },

  switchTranslator: async (translatorId: number, resumeAt?: number) => {
    const { mediaDetails, seasonId, episodeId, initialTime } = get();
    if (!mediaDetails) return;
    const pickedTr = mediaDetails.translators?.find((t) => t.id === translatorId);
    saveVoiceoverPreference(mediaDetails, translatorId, pickedTr?.name);
    const reqSeq = ++playRequestSeq;

    const effectiveStart =
      typeof resumeAt === 'number' && Number.isFinite(resumeAt) && resumeAt > 0
        ? resumeAt
        : resumeAt === 0
          ? 0
          : initialTime > 0
            ? initialTime
            : undefined;

    const updatedDetails = { ...mediaDetails, currentTranslatorId: translatorId };
    // Refresh episode list in the background so switching voiceover starts stream loading immediately
    if (
      window.api &&
      (mediaDetails.type === 'series' || mediaDetails.type === 'animation' || mediaDetails.type === 'cartoons')
    ) {
      const targetMediaId = mediaDetails.id;
      window.api
        .getSeriesEpisodes(targetMediaId, translatorId)
        .then((newSeasons) => {
          if (!newSeasons || newSeasons.length === 0) return;
          const cur = get();
          if (!cur.isOpen || cur.mediaDetails?.id !== targetMediaId || cur.translatorId !== translatorId) return;
          set({
            mediaDetails: {
              ...cur.mediaDetails,
              seasons: mergeSeasons(newSeasons, mediaDetails.seasons),
            },
          });
        })
        .catch(() => {});
    }

    if (reqSeq !== playRequestSeq) return;
    await get().openPlayer({
      details: updatedDetails,
      translatorId,
      seasonId,
      episodeId,
      startTime: effectiveStart,
      silentResume: true,
    });
  },

  retryPlayback: async () => {
    const { mediaDetails, translatorId, seasonId, episodeId, initialTime } = get();
    if (!mediaDetails) return;
    const reqSeq = ++playRequestSeq;

    let detailsToUse = mediaDetails;
    if (window.api && (!mediaDetails.translators || mediaDetails.translators.length === 0)) {
      try {
        const fresh = await window.api.getDetails(mediaDetails.url || mediaDetails.id);
        if (reqSeq !== playRequestSeq) return;
        if (fresh && fresh.translators && fresh.translators.length > 0) {
          detailsToUse = fresh;
        }
      } catch (_) {}
    }

    if (reqSeq !== playRequestSeq) return;
    const uiLanguage = useSettingsStore.getState().settings.language || 'ru';
    const matchedHistory = resolveRememberedVoiceover(detailsToUse, useMediaStore.getState().watchHistory);
    const nextTranslatorId =
      detailsToUse !== mediaDetails
        ? selectPreferredTranslatorId(detailsToUse.translators, uiLanguage, {
            currentTranslatorId: detailsToUse.currentTranslatorId,
            type: detailsToUse.type,
            country: detailsToUse.country,
            savedTranslatorId: matchedHistory?.translatorId,
            savedTranslatorName: matchedHistory?.translatorName,
          })
        : (translatorId ??
          selectPreferredTranslatorId(detailsToUse.translators, uiLanguage, {
            currentTranslatorId: detailsToUse.currentTranslatorId,
            type: detailsToUse.type,
            country: detailsToUse.country,
            savedTranslatorId: matchedHistory?.translatorId,
            savedTranslatorName: matchedHistory?.translatorName,
          }));
    const wasShizaOrOkcdn = /shizahd\.pro|okcdn\.ru|vkuser\.net/i.test(get().currentStreamUrl || '');
    await get().openPlayer({
      details: detailsToUse,
      translatorId: nextTranslatorId,
      seasonId,
      episodeId,
      startTime: initialTime > 0 ? initialTime : undefined,
      silentResume: true,
      forceRefresh: true,
      skipShiza: wasShizaOrOkcdn,
    });
  },
}));
