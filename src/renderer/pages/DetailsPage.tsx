import React, { useState, useEffect, useRef } from 'react';
import {
  Play,
  Heart,
  Plus,
  Share2,
  CheckCircle2,
  Star,
  Clock,
  Globe,
  Film,
  User,
  AlertCircle,
  MessageSquare,
  Award,
  Clapperboard,
  Users,
  Bell,
  BellRing,
  CalendarClock,
  Loader2,
} from 'lucide-react';
import { EpisodeReminderItem, MediaDetails, Season, SeriesScheduleResult, TrailerResult, WishlistItem } from '../../shared/types';
import { useMediaStore } from '../stores/useMediaStore';
import { usePlayerStore } from '../stores/usePlayerStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useWatchTogetherStore } from '../stores/useWatchTogetherStore';
import { MediaSlider } from '../components/MediaSlider';
import { SeriesNavigationPanel } from '../components/SeriesNavigationPanel';
import { EpisodeSchedulePanel } from '../components/EpisodeSchedulePanel';
import { TrailerModal } from '../components/TrailerModal';
import { useTranslation } from '../i18n';
import { useLocalizedTitle, useLocalizedText } from '../hooks/useLocalizedTitle';
import {
  formatDuration,
  localizeDuration,
  getResumableTime,
  inferAgeRating,
  getAgeRatingBadgeClass,
  selectPreferredTranslatorId,
  findMatchingWatchHistory,
  findSavedTranslatorId,
  saveVoiceoverPreference,
  resolveRememberedVoiceover,
  mergeSeasons,
  filterAllowedLanguageTranslators,
  getWishlistReleaseInfo,
  buildEpisodeReminderSnapshot,
  formatReleaseDateDisplay,
  isBetterReleaseDate,
} from '../../shared/utils';
import appLogo from '../assets/logo.png';

const EMPTY_WISHLIST: WishlistItem[] = [];
const EMPTY_EPISODE_REMINDERS: EpisodeReminderItem[] = [];

export const DetailsPage: React.FC = () => {
  const {
    selectedMediaId,
    selectedMediaDetails,
    favorites,
    watchHistory,
    loadWatchHistory,
    toggleFavorite,
    openCollectionModal,
    openBrowser,
  } = useMediaStore();
  const { openPlayer } = usePlayerStore();
  const isPlayerOpen = usePlayerStore((s) => s.isOpen);
  const { isFindingMirrors, isCheckingMirrors, toggleWishlist, toggleEpisodeReminder } = useSettingsStore();
  const wishlist = useSettingsStore((s) => s.settings.wishlist) ?? EMPTY_WISHLIST;
  const episodeReminders = useSettingsStore((s) => s.settings.episodeReminders) ?? EMPTY_EPISODE_REMINDERS;
  const activeMirror = useSettingsStore((s) => s.settings.app.activeMirror);
  const uiLanguage = useSettingsStore((s) => s.settings.language || 'ru');
  const isSearchingMirrors = isFindingMirrors || isCheckingMirrors;
  const { t, translateGenre } = useTranslation();

  const [details, setDetails] = useState<MediaDetails | null>(selectedMediaDetails);
  const [loading, setLoading] = useState<boolean>(!selectedMediaDetails);
  const [isFetchingDetails, setIsFetchingDetails] = useState<boolean>(false);
  const [loadedDetailsId, setLoadedDetailsId] = useState<string | null>(null);
  const isDetailsPending = loading || isFetchingDetails || Boolean(selectedMediaId && loadedDetailsId !== selectedMediaId);
  const [selectedTranslatorId, setSelectedTranslatorId] = useState<number>(() => {
    const remembered = resolveRememberedVoiceover(selectedMediaDetails, watchHistory);
    return selectedMediaDetails?.translators?.length
      ? selectPreferredTranslatorId(selectedMediaDetails.translators, uiLanguage, {
          currentTranslatorId: selectedMediaDetails.currentTranslatorId,
          type: selectedMediaDetails.type,
          country: selectedMediaDetails.country,
          savedTranslatorId: remembered?.translatorId,
          savedTranslatorName: remembered?.translatorName,
        })
      : (selectedMediaDetails?.currentTranslatorId ?? 56);
  });
  const [selectedSeasonId, setSelectedSeasonId] = useState<number>(1);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState<boolean>(false);
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [isTrailerOpen, setIsTrailerOpen] = useState<boolean>(false);
  const [trailerLoading, setTrailerLoading] = useState<boolean>(false);
  const [trailerResult, setTrailerResult] = useState<TrailerResult | null>(null);
  const [seriesSchedule, setSeriesSchedule] = useState<SeriesScheduleResult | null>(null);
  const [scheduleLoading, setScheduleLoading] = useState<boolean>(false);
  const [reviewFilter, setReviewFilter] = useState<'all' | 'kinopoisk' | 'critic' | 'user'>('all');
  const [posterSrc, setPosterSrc] = useState<string>(selectedMediaDetails?.poster || '');
  const [posterFailed, setPosterFailed] = useState<boolean>(false);
  const [backdropSrc, setBackdropSrc] = useState<string>(selectedMediaDetails?.backdrop || selectedMediaDetails?.poster || '');
  const [backdropFailed, setBackdropFailed] = useState<boolean>(false);
  const triedPostersRef = useRef<Set<string>>(new Set());
  const syncedResumeSeasonRef = useRef<string | null>(null);
  const syncedSavedTranslatorKeyRef = useRef<string | null>(null);
  const openedAtRef = useRef<number>(Date.now());
  const userPickedTranslatorRef = useRef<boolean>(false);
  const userPickedTranslatorNameRef = useRef<string | undefined>(undefined);
  const detailsReqSeqRef = useRef<number>(0);
  const episodesReqSeqRef = useRef<number>(0);
  const trailerReqSeqRef = useRef<number>(0);
  const prevMirrorRef = useRef<string | undefined>(activeMirror);
  const prevPlayerOpenRef = useRef<boolean>(isPlayerOpen);
  const prevUiLangRef = useRef(uiLanguage);
  const warmedStreamKeyRef = useRef<string | null>(null);
  const displayTitle = useLocalizedTitle(details?.title, details?.origTitle);
  const localizedDescription = useLocalizedText(details?.description);
  const localizedCountry = useLocalizedText(details?.country);
  const localizedDuration = localizeDuration(details?.duration, uiLanguage);
  const localizedDirectors = useLocalizedText(details?.directors?.join(', '));
  const localizedActors = useLocalizedText(details?.actors?.slice(0, 10).join(', '));
  const resolvedAgeRating = details ? inferAgeRating(details) : '';

  useEffect(() => {
    const nextPoster = details?.poster || selectedMediaDetails?.poster || '';
    const nextBackdrop = details?.backdrop || nextPoster;
    triedPostersRef.current = new Set(nextPoster ? [nextPoster] : []);
    setPosterSrc(nextPoster);
    setPosterFailed(!nextPoster);
    setBackdropSrc(nextBackdrop);
    setBackdropFailed(!nextBackdrop);
  }, [details?.id, details?.poster, details?.backdrop, selectedMediaDetails?.poster]);

  const lastWatch = findMatchingWatchHistory(watchHistory, details);
  const rememberedVoice = resolveRememberedVoiceover(details, watchHistory);
  const resumableTime = getResumableTime(lastWatch?.currentTime, lastWatch?.duration);

  useEffect(() => {
    if (!details || seasons.length === 0 || !lastWatch?.season) return;
    if (syncedResumeSeasonRef.current === details.id) return;
    if (seasons.some((s) => s.id === lastWatch.season)) {
      setSelectedSeasonId(lastWatch.season);
      syncedResumeSeasonRef.current = details.id;
    }
  }, [details?.id, seasons, lastWatch?.season]);

  // Sync remembered voiceover from saved preferences & watch history (including after closing VideoPlayer)
  useEffect(() => {
    if (!details?.translators?.length || !rememberedVoice) return;
    if (typeof rememberedVoice.translatorId !== 'number' && !rememberedVoice.translatorName) return;
    const savedKey = `${details.id}|${rememberedVoice.updatedAt || 0}|${rememberedVoice.translatorId ?? ''}|${rememberedVoice.translatorName || ''}`;
    if (syncedSavedTranslatorKeyRef.current === savedKey) return;
    const isFreshSession = (rememberedVoice.updatedAt || 0) > openedAtRef.current;
    syncedSavedTranslatorKeyRef.current = savedKey;
    if (userPickedTranslatorRef.current && !isFreshSession) return;

    const rememberedId = findSavedTranslatorId(
      details.translators,
      rememberedVoice.translatorId,
      rememberedVoice.translatorName
    );
    if (rememberedId === null) return;
    if (rememberedId !== selectedTranslatorId) {
      if (isFreshSession) {
        userPickedTranslatorRef.current = false;
      }
      setSelectedTranslatorId(rememberedId);
      if (
        window.api &&
        (details.type === 'series' || details.type === 'animation' || details.type === 'cartoons')
      ) {
        const epSeq = ++episodesReqSeqRef.current;
        const detailsId = details.id;
        window.api
          .getSeriesEpisodes(detailsId, rememberedId)
          .then((newSeasons) => {
            if (epSeq !== episodesReqSeqRef.current) return;
            if (newSeasons && newSeasons.length > 0) {
              const merged = mergeSeasons(newSeasons, details.seasons);
              setSeasons(merged);
              setSelectedSeasonId((prev) => (merged.some((s: Season) => s.id === prev) ? prev : merged[0].id));
            }
          })
          .catch(() => {});
      }
    }
  }, [details?.id, details?.translators, rememberedVoice?.updatedAt, rememberedVoice?.translatorId, rememberedVoice?.translatorName]);

  // Re-sync voiceover & watch history when VideoPlayer closes
  useEffect(() => {
    const wasOpen = prevPlayerOpenRef.current;
    prevPlayerOpenRef.current = isPlayerOpen;
    if (wasOpen && !isPlayerOpen && details) {
      loadWatchHistory();
      const freshVoice = resolveRememberedVoiceover(details, useMediaStore.getState().watchHistory);
      if (freshVoice && details.translators?.length) {
        const matchedId = findSavedTranslatorId(
          details.translators,
          freshVoice.translatorId,
          freshVoice.translatorName
        );
        if (matchedId !== null && matchedId !== selectedTranslatorId) {
          userPickedTranslatorRef.current = false;
          setSelectedTranslatorId(matchedId);
        }
      }
    }
  }, [isPlayerOpen, details]);

  useEffect(() => {
    if (prevMirrorRef.current === activeMirror) return;
    prevMirrorRef.current = activeMirror;
    if (selectedMediaId) {
      // Allow re-matching the saved voiceover by name on the new mirror instead of keeping a stale mirror ID
      userPickedTranslatorRef.current = false;
      syncedResumeSeasonRef.current = null;
      syncedSavedTranslatorKeyRef.current = null;
      loadMediaDetails(selectedMediaId);
    }
  }, [activeMirror, selectedMediaId]);

  useEffect(() => {
    if (selectedMediaId) {
      userPickedTranslatorRef.current = false;
      userPickedTranslatorNameRef.current = undefined;
      syncedSavedTranslatorKeyRef.current = null;
      openedAtRef.current = Date.now();
      setIsTrailerOpen(false);
      setTrailerResult(null);
      setTrailerLoading(false);
      loadWatchHistory();
      if (selectedMediaDetails) {
        setDetails(selectedMediaDetails);
        setSeasons(selectedMediaDetails.seasons || []);
        if (selectedMediaDetails.translators && selectedMediaDetails.translators.length > 0) {
          const lang = useSettingsStore.getState().settings.language || 'ru';
          const preloadedVoice = resolveRememberedVoiceover(
            selectedMediaDetails,
            useMediaStore.getState().watchHistory
          );
          setSelectedTranslatorId(
            selectPreferredTranslatorId(selectedMediaDetails.translators, lang, {
              currentTranslatorId: selectedMediaDetails.currentTranslatorId,
              type: selectedMediaDetails.type,
              country: selectedMediaDetails.country,
              savedTranslatorId: preloadedVoice?.translatorId,
              savedTranslatorName: preloadedVoice?.translatorName,
            })
          );
        }
      }
      loadMediaDetails(selectedMediaId);
    }
  }, [selectedMediaId]);

  // Re-sync default voiceover (and series episodes) when the user changes UI language
  useEffect(() => {
    const langChanged = prevUiLangRef.current !== uiLanguage;
    prevUiLangRef.current = uiLanguage;
    if (!details?.translators?.length) return;
    if (!langChanged && userPickedTranslatorRef.current) return;
    if (langChanged) {
      userPickedTranslatorRef.current = false;
    }
    const preferredId = selectPreferredTranslatorId(details.translators, uiLanguage, {
      currentTranslatorId: details.currentTranslatorId,
      type: details.type,
      country: details.country,
      ...(langChanged
        ? {}
        : {
            savedTranslatorId: rememberedVoice?.translatorId,
            savedTranslatorName: rememberedVoice?.translatorName,
          }),
    });
    if (preferredId !== selectedTranslatorId) {
      setSelectedTranslatorId(preferredId);
      if (
        window.api &&
        (details.type === 'series' || details.type === 'animation' || details.type === 'cartoons')
      ) {
        const epSeq = ++episodesReqSeqRef.current;
        const detailsId = details.id;
        window.api
          .getSeriesEpisodes(detailsId, preferredId)
          .then((newSeasons) => {
            if (epSeq !== episodesReqSeqRef.current) return;
            if (newSeasons && newSeasons.length > 0) {
              const merged = mergeSeasons(newSeasons, details.seasons);
              setSeasons(merged);
              setSelectedSeasonId((prev) => (merged.some((s: Season) => s.id === prev) ? prev : merged[0].id));
            }
          })
          .catch(() => {});
      }
    }
  }, [uiLanguage, details?.id]);

  const loadMediaDetails = async (idOrUrl: string) => {
    if (!window.api) return;
    const reqSeq = ++detailsReqSeqRef.current;
    setLoadedDetailsId((prev) => (prev === idOrUrl ? null : prev));
    let settled = false;
    const spinnerTimer = setTimeout(() => {
      if (!settled && reqSeq === detailsReqSeqRef.current) setIsFetchingDetails(true);
    }, 140);
    if (!details && !selectedMediaDetails) {
      setLoading(true);
    }
    try {
      const data = await window.api.getDetails(idOrUrl, selectedMediaDetails || undefined);
      settled = true;
      clearTimeout(spinnerTimer);
      if (reqSeq !== detailsReqSeqRef.current) return;
      const baseMerged =
        data && !data.poster && selectedMediaDetails?.poster
          ? { ...data, poster: selectedMediaDetails.poster, backdrop: data.backdrop || selectedMediaDetails.poster }
          : data;
      const allowedTrs = baseMerged?.translators?.length
        ? filterAllowedLanguageTranslators(baseMerged.translators, {
            type: baseMerged.type,
            country: baseMerged.country,
          })
        : [];
      const mergedData =
        baseMerged && allowedTrs.length > 0
          ? { ...baseMerged, translators: allowedTrs }
          : baseMerged;
      setDetails(mergedData);
      if (data && !data.antiBot) {
        useSettingsStore.getState().recordTasteSignal(data, 'view');
      }
      const latestHistory = findMatchingWatchHistory(useMediaStore.getState().watchHistory, data);
      const latestVoice = resolveRememberedVoiceover(data, useMediaStore.getState().watchHistory);
      let autoSelectedTrId: number | undefined;
      if (data.translators && data.translators.length > 0) {
        const matchedManualId = userPickedTranslatorRef.current
          ? findSavedTranslatorId(data.translators, selectedTranslatorId, userPickedTranslatorNameRef.current)
          : null;
        if (matchedManualId !== null) {
          if (matchedManualId !== selectedTranslatorId) {
            setSelectedTranslatorId(matchedManualId);
          }
          autoSelectedTrId = matchedManualId;
        } else {
          const lang = useSettingsStore.getState().settings.language || 'ru';
          autoSelectedTrId = selectPreferredTranslatorId(data.translators, lang, {
            currentTranslatorId: data.currentTranslatorId,
            type: data.type,
            country: data.country,
            savedTranslatorId: latestVoice?.translatorId,
            savedTranslatorName: latestVoice?.translatorName,
          });
          setSelectedTranslatorId(autoSelectedTrId);
          if (latestVoice && (typeof latestVoice.translatorId === 'number' || latestVoice.translatorName)) {
            syncedSavedTranslatorKeyRef.current = `${data.id}|${latestVoice.updatedAt || 0}|${latestVoice.translatorId ?? ''}|${latestVoice.translatorName || ''}`;
          }
        }
      }
      if (data.seasons && data.seasons.length > 0) {
        setSeasons(data.seasons);
        const resumeSeason = latestHistory?.season;
        if (resumeSeason && data.seasons.some((s: Season) => s.id === resumeSeason)) {
          setSelectedSeasonId(resumeSeason);
        } else {
          setSelectedSeasonId(data.seasons[0].id);
        }
      } else {
        setSeasons([]);
      }
      // If UI-language voiceover differs from the mirror's default translator on a series, refresh episodes for it
      if (
        typeof autoSelectedTrId === 'number' &&
        autoSelectedTrId !== data.currentTranslatorId &&
        (data.type === 'series' || data.type === 'animation' || data.type === 'cartoons')
      ) {
        const epSeq = ++episodesReqSeqRef.current;
        window.api
          .getSeriesEpisodes(data.id, autoSelectedTrId)
          .then((newSeasons) => {
            if (reqSeq !== detailsReqSeqRef.current || epSeq !== episodesReqSeqRef.current) return;
            if (newSeasons && newSeasons.length > 0) {
              const merged = mergeSeasons(newSeasons, data.seasons);
              setSeasons(merged);
              setSelectedSeasonId((prev) => (merged.some((s: Season) => s.id === prev) ? prev : merged[0].id));
            }
          })
          .catch(() => {});
      }
    } catch (err) {
      if (reqSeq === detailsReqSeqRef.current) {
        console.error('Failed to load details:', err);
      }
    } finally {
      settled = true;
      clearTimeout(spinnerTimer);
      if (reqSeq === detailsReqSeqRef.current) {
        setLoading(false);
        setIsFetchingDetails(false);
        setLoadedDetailsId(idOrUrl);
      }
    }
  };

  const handleTranslatorChange = async (trId: number) => {
    const pickedTr = details?.translators?.find((tr) => tr.id === trId);
    userPickedTranslatorRef.current = true;
    userPickedTranslatorNameRef.current = pickedTr?.name;
    setSelectedTranslatorId(trId);
    if (details) {
      saveVoiceoverPreference(details, trId, pickedTr?.name);
    }
    if ((details?.type === 'series' || details?.type === 'animation' || details?.type === 'cartoons') && window.api) {
      const epSeq = ++episodesReqSeqRef.current;
      setLoadingEpisodes(true);
      try {
        const newSeasons = await window.api.getSeriesEpisodes(details.id, trId);
        if (epSeq !== episodesReqSeqRef.current) return;
        if (newSeasons && newSeasons.length > 0) {
          const merged = mergeSeasons(newSeasons, details.seasons);
          setSeasons(merged);
          setSelectedSeasonId((prev) => (merged.some((s: Season) => s.id === prev) ? prev : merged[0].id));
        }
      } catch (err) {
        if (epSeq === episodesReqSeqRef.current) console.error(err);
      } finally {
        if (epSeq === episodesReqSeqRef.current) setLoadingEpisodes(false);
      }
    }
  };

  const handleWatch = (seasonId?: number, episodeId?: number) => {
    if (!details || isDetailsPending || (details.isUnreleased && !details.antiBot)) return;
    const isSeriesLike =
      details.type === 'series' ||
      details.type === 'animation' ||
      details.type === 'cartoons' ||
      (seasons && seasons.length > 0);
    const hasSelectedInList =
      typeof selectedTranslatorId === 'number' &&
      (!details.translators?.length || details.translators.some((tr) => tr.id === selectedTranslatorId));
    const effectiveTranslatorId = hasSelectedInList
      ? selectedTranslatorId
      : selectPreferredTranslatorId(details.translators, uiLanguage, {
          currentTranslatorId: details.currentTranslatorId,
          type: details.type,
          country: details.country,
          savedTranslatorId: rememberedVoice?.translatorId,
          savedTranslatorName: rememberedVoice?.translatorName,
        });
    const effectiveTr = details.translators?.find((tr) => tr.id === effectiveTranslatorId);
    saveVoiceoverPreference(details, effectiveTranslatorId, effectiveTr?.name, {
      preserveExistingIfMissing: true,
      availableTranslators: details.translators,
    });

    const isExplicitEpisode = seasonId !== undefined || episodeId !== undefined;
    const fallbackSeason = seasons.find((s) => s.id === selectedSeasonId) || seasons[0];
    const targetSeason = isSeriesLike
      ? seasonId || (!isExplicitEpisode && resumableTime > 0 && lastWatch?.season ? lastWatch.season : fallbackSeason?.id ?? selectedSeasonId)
      : undefined;
    const targetSeasonObj = seasons.find((s) => s.id === targetSeason) || fallbackSeason;
    const targetEpisode = isSeriesLike
      ? episodeId || (!isExplicitEpisode && resumableTime > 0 && lastWatch?.episode ? lastWatch.episode : targetSeasonObj?.episodes?.[0]?.episodeId ?? 1)
      : undefined;
    const matchingHistoryStart =
      !isExplicitEpisode &&
      resumableTime > 0 &&
      (!isSeriesLike || (lastWatch?.season === targetSeason && lastWatch?.episode === targetEpisode))
        ? resumableTime
        : undefined;

    openPlayer({
      details: seasons.length > 0 ? { ...details, seasons } : details,
      translatorId: effectiveTranslatorId,
      seasonId: targetSeason,
      episodeId: targetEpisode,
      startTime: matchingHistoryStart,
    });
  };

  // Silently warm up stream cache for the selected voiceover & target episode so clicking "Watch" starts near-instantly
  useEffect(() => {
    if (!details || loading || isFetchingDetails || isPlayerOpen || details.isUnreleased || details.antiBot || !window.api?.getStream) {
      return;
    }
    const isSeriesLike =
      details.type === 'series' ||
      details.type === 'animation' ||
      details.type === 'cartoons' ||
      seasons.length > 0;
    const hasSelectedInList =
      typeof selectedTranslatorId === 'number' &&
      (!details.translators?.length || details.translators.some((tr) => tr.id === selectedTranslatorId));
    const effectiveTrId = hasSelectedInList
      ? selectedTranslatorId
      : selectPreferredTranslatorId(details.translators, uiLanguage, {
          currentTranslatorId: details.currentTranslatorId,
          type: details.type,
          country: details.country,
          savedTranslatorId: rememberedVoice?.translatorId,
          savedTranslatorName: rememberedVoice?.translatorName,
        });
    const fallbackSeason = seasons.find((s) => s.id === selectedSeasonId) || seasons[0];
    const targetSeason = isSeriesLike
      ? (resumableTime > 0 && lastWatch?.season ? lastWatch.season : fallbackSeason?.id ?? selectedSeasonId)
      : undefined;
    const targetSeasonObj = seasons.find((s) => s.id === targetSeason) || fallbackSeason;
    const targetEpisode = isSeriesLike
      ? (resumableTime > 0 && lastWatch?.episode ? lastWatch.episode : targetSeasonObj?.episodes?.[0]?.episodeId ?? 1)
      : undefined;

    const tr = details.translators?.find((item) => item.id === effectiveTrId);
    const effectiveTrName =
      tr?.name || (rememberedVoice?.translatorId === effectiveTrId ? rememberedVoice.translatorName : undefined);

    const warmKey = `${details.id}|${effectiveTrId}|${effectiveTrName || ''}|${targetSeason ?? 0}|${targetEpisode ?? 0}`;
    if (warmedStreamKeyRef.current === warmKey) return;

    const timer = setTimeout(() => {
      if (warmedStreamKeyRef.current === warmKey) return;
      warmedStreamKeyRef.current = warmKey;
      window.api
        ?.getStream({
          mediaId: details.id,
          translatorId: effectiveTrId,
          season: targetSeason,
          episode: targetEpisode,
          isCamRip: tr?.camrip,
          isAds: tr?.ads,
          isDirector: tr?.director,
          title: details.title,
          origTitle: details.origTitle,
          year: details.year,
          translatorName: effectiveTrName,
        })
        .catch(() => {});
    }, 450);

    return () => clearTimeout(timer);
  }, [
    details?.id,
    details?.isUnreleased,
    details?.antiBot,
    loading,
    isFetchingDetails,
    isPlayerOpen,
    selectedTranslatorId,
    selectedSeasonId,
    seasons.length,
    resumableTime,
    lastWatch?.season,
    lastWatch?.episode,
  ]);

  const handleOpenTrailer = async () => {
    if (!details) return;
    setIsTrailerOpen(true);
    if (trailerResult?.streamUrl) return;
    const reqSeq = ++trailerReqSeqRef.current;
    setTrailerLoading(true);
    try {
      const res = window.api?.getTrailer
        ? await window.api.getTrailer({
            mediaId: details.id,
            title: details.title,
            origTitle: details.origTitle,
            year: details.year,
            url: details.url,
            lang: uiLanguage,
            trailerUrl: details.trailerUrl,
            type: details.type,
          })
        : null;
      if (reqSeq !== trailerReqSeqRef.current) return;
      setTrailerResult(res && res.streamUrl ? res : null);
    } catch {
      if (reqSeq !== trailerReqSeqRef.current) return;
      setTrailerResult(null);
    } finally {
      if (reqSeq === trailerReqSeqRef.current) {
        setTrailerLoading(false);
      }
    }
  };

  const handleCopyLink = () => {
    if (!details) return;
    const url =
      details.url && details.url.startsWith('http')
        ? details.url
        : details.id.startsWith('http')
          ? details.id
          : `https://rezka.ac/${details.id}.html`;
    navigator.clipboard.writeText(url);
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2000);
  };

  const handleVerifyMirror = async () => {
    try {
      await useSettingsStore.getState().verifyMirror(details?.url || details?.id);
    } catch (err) {
      console.warn('[Details] verifyMirror error:', err);
    } finally {
      if (selectedMediaId) {
        loadMediaDetails(selectedMediaId);
      }
    }
  };

  useEffect(() => {
    setSeriesSchedule(null);
    setScheduleLoading(false);
  }, [selectedMediaId]);

  useEffect(() => {
    if (!details || details.antiBot) return;
    const shouldFetchSchedule =
      details.type === 'series' ||
      details.type === 'shows' ||
      details.type === 'animation' ||
      details.type === 'cartoons' ||
      seasons.length > 0;
    if (!shouldFetchSchedule || typeof window.api?.getSeriesSchedule !== 'function') return;

    let cancelled = false;
    setScheduleLoading(true);
    window.api
      .getSeriesSchedule({
        mediaId: details.id,
        title: details.title,
        origTitle: details.origTitle,
        year: details.year,
        type: details.type,
      })
      .then((res) => {
        if (!cancelled) setSeriesSchedule(res || null);
      })
      .catch(() => {
        if (!cancelled) setSeriesSchedule(null);
      })
      .finally(() => {
        if (!cancelled) setScheduleLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [details?.id, details?.title, details?.origTitle, details?.year, details?.type, details?.antiBot, seasons.length]);

  if (loading && !details) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[540px]" role="status" aria-live="polite">
        <div className="relative w-20 h-20 mb-5 flex items-center justify-center">
          <div className="absolute inset-0 rounded-full border-[3px] border-brand-crimson/20 border-t-brand-orange border-r-brand-crimson animate-spin" />
          <img src={appLogo} alt="" className="w-12 h-12 rounded-full object-cover shadow-glow" />
        </div>
        <span className="text-zinc-300 text-xs font-bold tracking-wider uppercase">
          {isSearchingMirrors ? t.settings.findingOnlineMirrors : t.home.loadingCatalog}
        </span>
      </div>
    );
  }

  if (!details) return null;

  const isFav = favorites.some((f) => f.mediaId === details.id);
  const wishlistedEntry = wishlist.find((w) => w.mediaId === details.id);
  const isWishlisted = Boolean(wishlistedEntry);
  const isUnreleased = Boolean(details.isUnreleased && !details.antiBot);
  const isSeriesLike =
    details.type === 'series' || details.type === 'animation' || details.type === 'cartoons' || seasons.length > 0;

  const effectiveReleaseDate = isBetterReleaseDate(wishlistedEntry?.releaseDate, details.releaseDate)
    ? wishlistedEntry?.releaseDate
    : details.releaseDate || wishlistedEntry?.releaseDate;
  const releaseInfo = getWishlistReleaseInfo({
    releaseDate: effectiveReleaseDate,
    year: details.year || wishlistedEntry?.year,
  });
  const formattedReleaseDate = releaseInfo.cleanReleaseDate
    ? formatReleaseDateDisplay(releaseInfo.cleanReleaseDate, uiLanguage)
    : '';
  const unreleasedHeadline = (() => {
    if (releaseInfo.status === 'today') {
      return formattedReleaseDate
        ? `${t.details.premiereDate.replace('{date}', formattedReleaseDate)} · ${t.favorites.wishlistReleaseToday}`
        : t.favorites.wishlistReleaseToday;
    }
    if (releaseInfo.status === 'upcoming' && releaseInfo.precision === 'exact') {
      const base = t.details.premiereDate.replace('{date}', formattedReleaseDate);
      return releaseInfo.daysUntil !== null && releaseInfo.daysUntil > 0
        ? `${base} · ${t.favorites.wishlistDaysLeft.replace('{days}', String(releaseInfo.daysUntil))}`
        : base;
    }
    if (releaseInfo.status === 'released_waiting_hd' && formattedReleaseDate) {
      return `${t.details.premiereDate.replace('{date}', formattedReleaseDate)} · ${t.favorites.wishlistWaiting}`;
    }
    if (releaseInfo.status === 'upcoming' && releaseInfo.precision === 'approximate') {
      const base = t.favorites.wishlistApproxDate.replace('{date}', formattedReleaseDate || releaseInfo.cleanReleaseDate);
      return releaseInfo.approxDaysUntil !== null && releaseInfo.approxDaysUntil > 0
        ? `${base} · ${t.favorites.wishlistApproxDays.replace('{days}', String(releaseInfo.approxDaysUntil))}`
        : base;
    }
    if (releaseInfo.status === 'year_only' && releaseInfo.year) {
      const base = t.favorites.wishlistApproxYear.replace('{year}', String(releaseInfo.year));
      return releaseInfo.approxDaysUntil !== null && releaseInfo.approxDaysUntil > 0
        ? `${base} · ${t.favorites.wishlistApproxDays.replace('{days}', String(releaseInfo.approxDaysUntil))}`
        : base;
    }
    return `${t.details.unreleasedBadge} · ${t.favorites.wishlistDateTba}`;
  })();

  const handleToggleWishlist = async () => {
    await toggleWishlist(
      {
        mediaId: details.id,
        title: details.title,
        origTitle: details.origTitle,
        poster: details.poster,
        type: details.type,
        year: details.year,
        url: details.url,
        releaseDate: effectiveReleaseDate,
      },
      displayTitle || details.title
    );
  };

  return (
    <div className="w-full pb-20 text-left select-none animate-fadeIn">
      {/* Full-Bleed Theater Backdrop Stage */}
      <section className="cinema-player-surface cinema-bleed relative mb-6 overflow-hidden border-b border-white/[0.06]">
        {backdropSrc && !backdropFailed && (
          <img
            src={backdropSrc}
            alt=""
            aria-hidden="true"
            onError={() => {
              if (posterSrc && posterSrc !== backdropSrc && !posterFailed) {
                setBackdropSrc(posterSrc);
              } else {
                setBackdropFailed(true);
              }
            }}
            className="absolute inset-0 w-full h-full object-cover filter brightness-[0.38] blur-xl scale-110 saturate-125 pointer-events-none"
          />
        )}
        <div
          className="absolute -top-20 right-12 w-[420px] h-[420px] rounded-full opacity-30 blur-3xl pointer-events-none"
          style={{ background: 'radial-gradient(circle, rgba(255,122,0,0.5) 0%, rgba(255,18,79,0.4) 55%, transparent 75%)' }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B070A] via-[#0B070A]/78 to-[#070507]/35 pointer-events-none" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B070A] via-[#0B070A]/65 to-transparent pointer-events-none" />

        <div className="relative z-10 px-4 sm:px-6 lg:px-10 py-5 lg:py-7 flex flex-col md:flex-row gap-5 sm:gap-6 lg:gap-8 items-start md:items-stretch">
          {/* Poster Card with Ember Rim */}
          <button
            type="button"
            disabled={isDetailsPending}
            onClick={() => {
              if (isDetailsPending) return;
              if (isUnreleased) handleOpenTrailer();
              else handleWatch();
            }}
            aria-label={`${isUnreleased ? t.details.watchTrailer : t.details.watch} ${details.title}`}
            className={`w-40 sm:w-44 md:w-52 lg:w-56 flex-shrink-0 group relative rounded-[20px] p-[2px] bg-gradient-to-br from-white/25 via-brand-ember/55 to-brand-crimson/55 shadow-[0_24px_60px_rgba(0,0,0,0.9)] mx-auto md:mx-0 md:self-start ${
              isDetailsPending ? 'cursor-wait' : 'cursor-pointer'
            }`}
          >
            <div className="relative rounded-[18px] overflow-hidden bg-dark-surface aspect-[2/3]">
              {!posterFailed && posterSrc ? (
                <img
                  src={posterSrc}
                  alt={displayTitle || details.title}
                  onError={() => {
                    const candidates = [details?.backdrop, selectedMediaDetails?.poster].filter(
                      (c): c is string => typeof c === 'string' && c.length > 0 && !triedPostersRef.current.has(c)
                    );
                    if (candidates.length > 0) {
                      triedPostersRef.current.add(candidates[0]);
                      setPosterSrc(candidates[0]);
                    } else {
                      setPosterFailed(true);
                    }
                  }}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 block"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-5 text-center bg-gradient-to-br from-[#1C1218] via-[#120B10] to-[#090608]">
                  <div className="logo-ring rounded-full mb-3 opacity-85">
                    <img src={appLogo} alt="" className="w-12 h-12 rounded-full object-cover block" />
                  </div>
                  <span className="font-display text-xs font-extrabold text-zinc-200 line-clamp-3 leading-snug">
                    {displayTitle || details.title}
                  </span>
                </div>
              )}
              {isUnreleased && (
                <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-amber-500/90 text-black font-display font-black text-[10px] uppercase tracking-wider shadow-lg">
                  {t.details.unreleasedBadge}
                </span>
              )}
              <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                <div className="w-16 h-16 rounded-[18px] play-squircle flex items-center justify-center">
                  {isUnreleased ? (
                    <Clapperboard className="w-7 h-7 text-white" aria-hidden="true" />
                  ) : (
                    <Play className="w-7 h-7 fill-white text-white ml-0.5" aria-hidden="true" />
                  )}
                </div>
              </div>
            </div>
          </button>

          {/* Editorial Title, Structured Info & Bottom-Aligned Actions (aligned with poster height) */}
          <div className="flex-1 min-w-0 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              {/* Title + Subtitle (tight spacing) */}
              <div>
                <h1 className="font-display text-2xl sm:text-3xl lg:text-4xl font-black text-white tracking-tight leading-tight drop-shadow">
                  {displayTitle || details.title}
                </h1>
                {details.origTitle && details.origTitle !== displayTitle && (
                  <p className="text-sm text-zinc-400 font-medium mt-0.5">
                    {details.origTitle}
                  </p>
                )}
              </div>

              {/* Visually Distinct Metadata Groups: Score Tiles | Clean Typographic Facts | Age Stamp */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {/* Group 1: Rating Score Tiles */}
                {(details.ratingRezka || details.ratingImdb || details.ratingKp) && (
                  <div className="flex items-center gap-1.5">
                    {details.ratingRezka && (
                      <div className="inline-flex items-baseline gap-1.5 px-2.5 py-1 rounded-xl btn-ember tabular-nums">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-white/85">HDRezka</span>
                        <span className="text-sm font-display font-black text-white leading-none">{details.ratingRezka.toFixed(1)}</span>
                      </div>
                    )}
                    {details.ratingImdb && (
                      <div className="inline-flex items-baseline gap-1 px-2.5 py-1 rounded-xl bg-[#FFB830]/12 border border-[#FFB830]/35 tabular-nums">
                        <Star className="w-3 h-3 fill-brand-gold text-brand-gold self-center" aria-hidden="true" />
                        <span className="text-[10px] font-bold uppercase text-brand-gold/85">IMDb</span>
                        <span className="text-sm font-display font-black text-brand-gold leading-none">{details.ratingImdb.toFixed(1)}</span>
                      </div>
                    )}
                    {details.ratingKp && (
                      <div className="inline-flex items-baseline gap-1 px-2.5 py-1 rounded-xl bg-brand-orange/12 border border-brand-orange/35 tabular-nums">
                        <span className="text-[10px] font-bold uppercase text-brand-orange/85">{t.details.kpRating}</span>
                        <span className="text-sm font-display font-black text-brand-orange leading-none">{details.ratingKp.toFixed(1)}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Group 2: Editorial Facts Strip (plain typography + dots, no pill fatigue) */}
                {(details.year || localizedCountry || localizedDuration || resolvedAgeRating) && (
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-xs text-zinc-300 font-medium">
                    {details.year && <span className="font-bold text-white tabular-nums">{details.year}</span>}
                    {details.year && localizedCountry && <span className="text-zinc-600">•</span>}
                    {localizedCountry && <span>{localizedCountry}</span>}
                    {(details.year || localizedCountry) && localizedDuration && <span className="text-zinc-600">•</span>}
                    {localizedDuration && (
                      <span className="inline-flex items-center gap-1 text-zinc-300">
                        <Clock className="w-3 h-3 text-brand-orange/90" aria-hidden="true" />
                        <span>{localizedDuration}</span>
                      </span>
                    )}
                    {resolvedAgeRating && (
                      <span
                        className={`ml-1 px-1.5 py-0.5 rounded-md text-[10px] font-display font-black tabular-nums ${getAgeRatingBadgeClass(
                          resolvedAgeRating
                        )}`}
                        title={`${t.details.ageRating}: ${resolvedAgeRating}`}
                      >
                        {resolvedAgeRating}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Group 3: Subtle Genre Tags */}
              {details.genres && details.genres.length > 0 && (
                <div className="flex items-center flex-wrap gap-1.5">
                  {details.genres.map((g, idx) => (
                    <span
                      key={idx}
                      className="px-2.5 py-0.5 rounded-lg bg-white/[0.04] border border-white/[0.09] text-[11px] font-semibold text-zinc-300"
                    >
                      {translateGenre(g)}
                    </span>
                  ))}
                </div>
              )}

              {/* Concise Synopsis Preview & Director (fills space cleanly between metadata and actions) */}
              {localizedDescription && (
                <p className="text-xs sm:text-[13px] text-zinc-300/90 leading-relaxed line-clamp-3 max-w-3xl">
                  {localizedDescription}
                </p>
              )}
              {localizedDirectors && (
                <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                  <User className="w-3.5 h-3.5 text-brand-orange/80 flex-shrink-0" aria-hidden="true" />
                  <span className="text-zinc-500 font-semibold">{t.details.director}:</span>
                  <span className="text-zinc-200 font-medium truncate">{localizedDirectors}</span>
                </div>
              )}
            </div>

            {/* Bottom Block: Action Buttons aligned flush with bottom of poster */}
            <div className="space-y-3 pt-2">
            {isUnreleased && (
              <div className="p-3 sm:p-3.5 rounded-2xl bg-amber-500/10 border border-amber-400/35 flex items-start gap-2.5 max-w-2xl">
                <CalendarClock className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
                <div className="text-xs text-amber-100/95 leading-relaxed">
                  <div className="font-display font-extrabold text-amber-300 mb-0.5">
                    {unreleasedHeadline}
                  </div>
                  <p className="text-[11px] text-zinc-200/90">{t.details.unreleasedNotice}</p>
                </div>
              </div>
            )}

            <div className="flex items-center flex-wrap gap-2 sm:gap-2.5">
              {isUnreleased ? (
                <>
                  <button
                    type="button"
                    onClick={handleOpenTrailer}
                    className="w-full sm:w-auto flex items-center justify-center gap-2.5 px-6 sm:px-7 py-3 sm:py-3.5 rounded-full btn-ember text-white font-display font-black text-xs uppercase tracking-wider active:scale-95 cursor-pointer"
                  >
                    <Clapperboard className="w-4 h-4" aria-hidden="true" />
                    <span>{t.details.watchTrailer}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleWishlist}
                    aria-pressed={isWishlisted}
                    title={t.details.wishlistTooltip}
                    className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3.5 rounded-full border active:scale-95 text-xs font-bold cursor-pointer ${
                      isWishlisted
                        ? 'bg-amber-500/20 border-amber-400/60 text-amber-300 shadow-glow-sm'
                        : 'bg-white/[0.08] hover:bg-white/[0.15] border-brand-orange/45 text-zinc-100 hover:text-white'
                    }`}
                  >
                    {isWishlisted ? (
                      <BellRing className="w-4 h-4 text-amber-300" aria-hidden="true" />
                    ) : (
                      <Bell className="w-4 h-4 text-brand-orange" aria-hidden="true" />
                    )}
                    <span>{isWishlisted ? t.details.inWishlist : t.details.addToWishlist}</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={isDetailsPending}
                    onClick={() => handleWatch()}
                    className={`w-full sm:w-auto flex items-center justify-center gap-2.5 px-6 sm:px-7 py-3 sm:py-3.5 rounded-full btn-ember text-white font-display font-black text-xs uppercase tracking-wider ${
                      isDetailsPending ? 'opacity-65 cursor-wait' : 'active:scale-95 cursor-pointer'
                    }`}
                  >
                    {isDetailsPending ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Play className="w-4 h-4 fill-white" aria-hidden="true" />
                    )}
                    <span>
                      {resumableTime > 0
                        ? isSeriesLike && lastWatch?.season && lastWatch?.episode
                          ? `${t.history.resume} · ${t.details.seasonShort}${lastWatch.season} ${t.details.episodeShort}${lastWatch.episode} (${formatDuration(resumableTime)})`
                          : `${t.history.resume} (${formatDuration(resumableTime)})`
                        : t.details.watch}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleOpenTrailer}
                    className="flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.12] hover:border-brand-orange/45 text-zinc-200 hover:text-white text-xs font-bold active:scale-95 cursor-pointer"
                    title={t.details.trailer}
                  >
                    <Clapperboard className="w-4 h-4 text-brand-orange" aria-hidden="true" />
                    <span>{t.details.trailer}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const wt = useWatchTogetherStore.getState();
                      const activeSeason = seasons.find((s) => s.id === selectedSeasonId) || seasons[0];
                      const wtMedia = {
                        mediaId: details.id,
                        title: details.title,
                        origTitle: details.origTitle,
                        poster: details.poster,
                        year: details.year,
                        type: details.type,
                        url: details.url,
                        season: activeSeason ? activeSeason.id : undefined,
                        episode: activeSeason?.episodes?.[0]?.episodeId,
                      };
                      if (wt.room) {
                        if (wt.canControlPlayback()) {
                          wt.setRoomMedia(wtMedia, { autoPlay: true, startPositionSec: 0 });
                        } else {
                          wt.addToQueue(wtMedia);
                        }
                      } else {
                        wt.setPendingMediaForRoom(wtMedia);
                      }
                      useMediaStore.getState().setPage('watchTogether');
                    }}
                    className="flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3.5 rounded-full bg-white/[0.07] hover:bg-white/[0.13] border border-brand-ember/40 text-zinc-100 active:scale-95 text-xs font-bold cursor-pointer"
                  >
                    <Users className="w-4 h-4 text-brand-orange" aria-hidden="true" />
                    <span>{t.watchTogether.watchTogetherCardBtn}</span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() =>
                  toggleFavorite({
                    id: details.id,
                    title: details.title,
                    origTitle: details.origTitle,
                    poster: details.poster,
                    type: details.type,
                    year: details.year,
                    rating: details.ratingRezka || details.ratingImdb,
                    url: details.url || details.id,
                  })
                }
                aria-pressed={isFav}
                className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3.5 rounded-full border active:scale-95 text-xs font-bold cursor-pointer ${
                  isFav
                    ? 'bg-brand-crimson/20 border-brand-crimson/60 text-brand-crimson shadow-glow-sm'
                    : 'bg-white/[0.07] hover:bg-white/[0.13] border-white/[0.12] text-zinc-200'
                }`}
              >
                <Heart className={`w-4 h-4 ${isFav ? 'fill-brand-crimson' : ''}`} />
                <span>{isFav ? t.details.inFavorites : t.details.addToFavorites}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  openCollectionModal({
                    id: details.id,
                    title: details.title,
                    poster: details.poster,
                    type: details.type,
                    year: details.year,
                    rating: details.ratingRezka || details.ratingImdb,
                    url: details.url || details.id,
                  })
                }
                aria-label={t.details.addToCollection}
                className="p-2.5 sm:p-3.5 rounded-full bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.12] text-zinc-200 active:scale-95 cursor-pointer"
                title={t.details.addToCollection}
              >
                <Plus className="w-4 h-4" />
              </button>

              {!isUnreleased && (
                <button
                  type="button"
                  onClick={handleToggleWishlist}
                  aria-pressed={isWishlisted}
                  aria-label={isWishlisted ? t.details.inWishlist : t.details.addToWishlist}
                  title={t.details.wishlistTooltip}
                  className={`p-2.5 sm:p-3.5 rounded-full border active:scale-95 cursor-pointer ${
                    isWishlisted
                      ? 'bg-amber-500/20 border-amber-400/60 text-amber-300 shadow-glow-sm'
                      : 'bg-white/[0.07] hover:bg-white/[0.13] border-white/[0.12] text-zinc-200'
                  }`}
                >
                  {isWishlisted ? <BellRing className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
                </button>
              )}

              <button
                type="button"
                onClick={handleCopyLink}
                aria-label={isCopied ? t.details.linkCopied : t.details.copyLink}
                className="p-2.5 sm:p-3.5 rounded-full bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.12] text-zinc-200 active:scale-95 cursor-pointer"
                title={isCopied ? t.details.linkCopied : t.details.copyLink}
              >
                {isCopied ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Share2 className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={() => openBrowser(`${details.title}${details.year ? ` ${details.year}` : ''}`)}
                className="flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3.5 rounded-full bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.12] text-zinc-200 hover:text-white text-xs font-bold active:scale-95 cursor-pointer"
                title={t.details.findAlternativeGoogle}
              >
                <Globe className="w-4 h-4 text-brand-orange" aria-hidden="true" />
                <span>{t.details.findOnline}</span>
              </button>
            </div>

            {/* Circular loading indicator while mirrors or full details are still resolving */}
            {(isSearchingMirrors || isFetchingDetails) && (
              <div
                role="status"
                aria-live="polite"
                className="mb-5 inline-flex items-center gap-2.5 px-4 py-2 rounded-full cinema-glass border border-brand-ember/40 text-xs font-bold text-zinc-200"
              >
                <span
                  className="w-4 h-4 rounded-full border-[2.5px] border-brand-crimson/25 border-t-brand-orange border-r-brand-crimson animate-spin flex-shrink-0"
                  aria-hidden="true"
                />
                <span>{isSearchingMirrors ? t.settings.findingOnlineMirrors : t.home.loadingCatalog}</span>
              </div>
            )}

            {/* Anti-bot notice */}
            {details.antiBot && (
              <div className="p-3.5 rounded-2xl bg-amber-950/35 border border-amber-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-200 max-w-xl">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 text-amber-400" />
                  <span>{t.details.antiBotWarning}</span>
                </div>
                <button
                  type="button"
                  onClick={handleVerifyMirror}
                  className="px-3.5 py-1.5 rounded-full bg-amber-400 hover:bg-amber-300 text-black font-extrabold text-xs flex-shrink-0 cursor-pointer"
                >
                  {t.details.passVerification}
                </button>
              </div>
            )}
            </div>
          </div>
        </div>
      </section>

      {/* Unified Voiceover, Seasons & Episodes Navigation (hidden for unreleased movies with no episodes) */}
      {(!isUnreleased || seasons.length > 0) && (
        <SeriesNavigationPanel
          translators={(() => {
            const allowed = filterAllowedLanguageTranslators(details.translators, {
              type: details.type,
              country: details.country,
            });
            return allowed.length > 0 ? allowed : details.translators;
          })()}
          selectedTranslatorId={selectedTranslatorId}
          onTranslatorChange={handleTranslatorChange}
          seasons={seasons}
          selectedSeasonId={selectedSeasonId}
          onSeasonChange={setSelectedSeasonId}
          loadingEpisodes={loadingEpisodes}
          onSelectEpisode={(sId, epId) => handleWatch(sId, epId)}
          lastWatchedSeason={lastWatch?.season}
          lastWatchedEpisode={lastWatch?.episode}
          isSeriesLike={isSeriesLike}
          mediaTitle={displayTitle || details.title}
          mediaType={details.type}
          mediaCountry={details.country}
          mediaGenres={details.genres}
          mediaReviews={details.reviews}
          currentTranslatorId={details.currentTranslatorId}
          uiLanguage={uiLanguage}
        />
      )}

      {/* Series Episode Release Schedule & New Episode Reminders */}
      {(isSeriesLike || details.type === 'shows') && !details.antiBot && (
        <EpisodeSchedulePanel
          schedule={seriesSchedule}
          loading={scheduleLoading}
          isReminded={episodeReminders.some((r) => r.mediaId === details.id)}
          onToggleReminder={() => {
            const snap = seriesSchedule
              ? buildEpisodeReminderSnapshot(seriesSchedule.episodes, seasons)
              : { nextEpisode: null };
            const nextEp = snap.nextEpisode;
            toggleEpisodeReminder(
              {
                mediaId: details.id,
                title: details.title,
                origTitle: details.origTitle,
                poster: details.poster,
                type: details.type,
                year: details.year,
                url: details.url,
                nextEpisodeSeason: nextEp?.season,
                nextEpisodeNumber: nextEp?.episode,
                nextEpisodeTitle: nextEp?.title,
                nextAirDate: nextEp?.airDate,
                ...(snap.lastNotifiedKey ? { lastNotifiedKey: snap.lastNotifiedKey } : {}),
              },
              displayTitle || details.title
            );
          }}
          availableSeasons={seasons}
          onPlayEpisode={!isUnreleased ? (sId, epId) => handleWatch(sId, epId) : undefined}
          uiLanguage={uiLanguage}
        />
      )}

      <TrailerModal
        isOpen={isTrailerOpen}
        title={displayTitle || details.title}
        loading={trailerLoading}
        trailer={trailerResult}
        onClose={() => setIsTrailerOpen(false)}
      />

      {/* Description & Cast */}
      <div className="mb-8 sm:mb-10 grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
        <section className="md:col-span-2 p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel">
          <h2 className="font-display text-sm font-black text-white uppercase tracking-wider mb-3.5 flex items-center gap-2.5">
            <span
              className="w-1.5 h-4 rounded-full"
              style={{ background: 'linear-gradient(180deg, #FF124F 0%, #FF7A00 100%)' }}
            />
            <span>{t.details.aboutTitle}</span>
          </h2>
          <p className="text-xs md:text-sm text-zinc-300 leading-relaxed whitespace-pre-line">
            {localizedDescription || t.details.noDescription}
          </p>
        </section>

        <section className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel space-y-5">
          {localizedDirectors && (
            <div>
              <h3 className="text-[11px] font-extrabold text-zinc-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-brand-orange" aria-hidden="true" />
                <span>{t.details.director}</span>
              </h3>
              <p className="text-xs text-zinc-200 font-semibold leading-relaxed">{localizedDirectors}</p>
            </div>
          )}

          {localizedActors && (
            <div className="pt-3 border-t border-white/[0.06]">
              <h3 className="text-[11px] font-extrabold text-zinc-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                <Film className="w-3.5 h-3.5 text-brand-orange" aria-hidden="true" />
                <span>{t.details.cast}</span>
              </h3>
              <p className="text-xs text-zinc-300 leading-relaxed">{localizedActors}</p>
            </div>
          )}
        </section>
      </div>

      {/* Critic Reviews & User Comments */}
      {!details.antiBot && (() => {
        const allReviews = details.reviews || [];
        const filteredReviews = allReviews.filter((r) =>
          reviewFilter === 'all'
            ? true
            : reviewFilter === 'kinopoisk'
              ? r.source === 'Кинопоиск'
              : r.type === reviewFilter
        );
        return (
          <section className="mb-10 p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5 pb-4 border-b border-white/[0.06]">
              <h2 className="font-display text-sm font-black text-white uppercase tracking-wider flex items-center gap-2.5">
                <span
                  className="w-1.5 h-4 rounded-full"
                  style={{ background: 'linear-gradient(180deg, #FF124F 0%, #FF7A00 100%)' }}
                />
                <MessageSquare className="w-4 h-4 text-brand-orange" aria-hidden="true" />
                <span>{t.details.reviewsTitle}</span>
              </h2>

              {allReviews.length > 0 && (
                <div className="flex items-center flex-wrap gap-1.5 bg-black/40 p-1 rounded-full border border-white/[0.08]">
                  {([
                    { id: 'all', label: `${t.details.reviewsAll} (${allReviews.length})` },
                    ...(allReviews.some((r) => r.source === 'Кинопоиск')
                      ? [{ id: 'kinopoisk' as const, label: `${t.details.kpRating} (${allReviews.filter((r) => r.source === 'Кинопоиск').length})` }]
                      : []),
                    { id: 'critic', label: `${t.details.reviewsCritics} (${allReviews.filter((r) => r.type === 'critic').length})` },
                    { id: 'user', label: `${t.details.reviewsUsers} (${allReviews.filter((r) => r.type === 'user').length})` },
                  ] as const).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={reviewFilter === tab.id}
                      onClick={() => setReviewFilter(tab.id)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
                        reviewFilter === tab.id
                          ? 'btn-ember text-white'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {filteredReviews.length === 0 ? (
              <p className="text-xs text-zinc-400 py-3">{t.details.reviewsEmpty}</p>
            ) : (
              <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
                {filteredReviews.map((rev) => {
                  const isCritic = rev.type === 'critic';
                  const accent =
                    rev.sentiment === 'positive'
                      ? 'border-l-emerald-400'
                      : rev.sentiment === 'negative'
                      ? 'border-l-rose-500'
                      : isCritic
                      ? 'border-l-brand-gold'
                      : 'border-l-white/25';
                  return (
                    <article
                      key={rev.id}
                      className={`p-4 rounded-2xl bg-[#0D080B]/90 border border-white/[0.06] border-l-4 ${accent} space-y-2`}
                    >
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                              isCritic
                                ? 'bg-brand-gold/15 text-brand-gold border border-brand-gold/35'
                                : 'bg-white/[0.08] text-zinc-200'
                            }`}
                          >
                            {isCritic && <Award className="w-3 h-3" aria-hidden="true" />}
                            {isCritic ? t.details.criticBadge : t.details.viewerBadge}
                          </span>
                          <span className="text-xs font-bold text-white">{rev.author}</span>
                          {rev.source && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.06] text-zinc-400">
                              {rev.source}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-zinc-500">
                          {rev.rating && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-bold">
                              {rev.rating}
                            </span>
                          )}
                          {rev.date && <span>{rev.date}</span>}
                        </div>
                      </div>
                      <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-line">{rev.text}</p>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        );
      })()}

      {/* Similar Titles */}
      {details.similar && details.similar.length > 0 && (
        <MediaSlider title={t.details.similar} items={details.similar} />
      )}
    </div>
  );
};
