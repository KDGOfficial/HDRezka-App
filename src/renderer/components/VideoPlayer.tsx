import React, { useRef, useState, useEffect } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  Volume1,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  RotateCcw,
  RotateCw,
  SkipForward,
  Settings,
  Subtitles,
  ArrowLeft,
  AlertCircle,
  RefreshCw,
  Sliders,
  Tv,
  Pin,
  EyeOff,
  Move,
  Scaling,
  Globe,
  ShieldCheck,
  Clock,
  X,
  Search,
  Check,
  ArrowUpDown,
  Headphones,
  ChevronsLeft,
  ChevronsRight,
  FastForward,
  Minus,
  Square,
  Copy,
  ListVideo,
} from 'lucide-react';
import { usePlayerStore } from '../stores/usePlayerStore';
import { useMediaStore } from '../stores/useMediaStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useAudioBridgeStore } from '../stores/useAudioBridgeStore';
import { WatchTogetherPlayerOverlay } from './WatchTogetherPlayerOverlay';
import { buildEpisodeChunks, SeasonScrollTrack } from './SeriesNavigationPanel';
import { HorizontalSlider } from './HorizontalSlider';
import { useTranslation } from '../i18n';
import { useLocalizedTitle } from '../hooks/useLocalizedTitle';
import { isElectronPlatform, isCapacitorNative, isAndroidPlatform } from '../../shared/platform';
import {
  getAndroidStreamProxyBaseUrl,
  wrapStreamUrlForAndroidProxy,
  createNativeWebFetchHlsLoader,
  createCollapsSafeHlsLoader,
} from '../../mobile/streamProxy';
import {
  formatDuration,
  matchesShortcut,
  formatShortcutLabel,
  matchSubtitleLanguageCode,
  applySubtitleCueDelay,
  getVisibleSubtitleText,
  getNextEpisodeTarget,
  findMatchingWatchHistory,
  saveVoiceoverPreference,
  resolveRememberedVoiceover,
  getMaxScreenSupportedQualityRank,
  resolveTargetHlsAudioTrackIndex,
} from '../../shared/utils';
import { DEFAULT_HOTKEYS, BROWSER_USER_AGENT, DEFAULT_SUBTITLE_STYLE, isCollapsCdnUrl } from '../../shared/constants';
import {
  normalizeSeekStepSec,
  getTapSeekZone,
  classifySwipeGesture,
  computeHorizontalScrubTarget,
  isNearSystemVerticalEdge,
} from '../../shared/playerGestures';
import type { SubtitleStyle } from '../../shared/types';
import appLogo from '../assets/logo.png';

function getHlsLevelQualityRank(level: { width?: number; height?: number }): number {
  const w = level.width || 0;
  const h = level.height || 0;
  if (w >= 3800 || h >= 2000) return 2160;
  if (w >= 2500 || h >= 1350) return 1440;
  if (w >= 1800 || h >= 1000) return 1080;
  if (w >= 1200 || h >= 680) return 720;
  if (w >= 800 || h >= 450) return 480;
  if (w >= 500 || h >= 300) return 360;
  return h;
}

function getTargetQualityRank(label: string): number {
  const q = (label || '').toLowerCase();
  if (q.includes('2160') || q.includes('4k') || q.includes('uhd')) return 2160;
  if (q.includes('1440') || q.includes('2k') || q.includes('qhd')) return 1440;
  if (q.includes('1080')) return 1080;
  if (q.includes('720')) return 720;
  if (q.includes('480')) return 480;
  if (q.includes('360')) return 360;
  return parseInt(q.replace(/[^\d]/g, ''), 10) || 1080;
}

function getQualityBadge(label: string): '4K' | '2K' | null {
  const rank = getTargetQualityRank(label);
  if (rank >= 2160) return '4K';
  if (rank >= 1440) return '2K';
  return null;
}

function findBestHlsLevelIndex(
  levels: Array<{ width?: number; height?: number; bitrate?: number }>,
  targetQuality: string
): number {
  if (!levels || levels.length === 0) return -1;
  const normTarget = String(targetQuality || 'auto').trim().toLowerCase();

  // Screen-aware 'auto': pick highest resolution <= user's display capability (highest bitrate tie-break)
  if (!normTarget || normTarget === 'auto' || normTarget === 'max') {
    const screenMaxRank = getMaxScreenSupportedQualityRank();
    let bestIdx = -1;
    let bestRank = -1;
    let bestBr = -1;
    levels.forEach((lvl, idx) => {
      const rank = getHlsLevelQualityRank(lvl);
      const br = lvl.bitrate || 0;
      if (rank > 0 && rank <= screenMaxRank) {
        if (rank > bestRank || (rank === bestRank && br > bestBr)) {
          bestRank = rank;
          bestBr = br;
          bestIdx = idx;
        }
      }
    });
    if (bestIdx !== -1) return bestIdx;
    // If every valid level exceeds screenMaxRank, pick the closest one above it (ignoring 0x0/unknown-res levels)
    let lowestAboveIdx = -1;
    let lowestAboveRank = Infinity;
    let lowestAboveBr = -1;
    let maxBrIdx = 0;
    let maxBr = -1;
    levels.forEach((lvl, idx) => {
      const rank = getHlsLevelQualityRank(lvl);
      const br = lvl.bitrate || 0;
      if (br > maxBr) {
        maxBr = br;
        maxBrIdx = idx;
      }
      if (rank > 0 && (rank < lowestAboveRank || (rank === lowestAboveRank && br > lowestAboveBr))) {
        lowestAboveRank = rank;
        lowestAboveBr = br;
        lowestAboveIdx = idx;
      }
    });
    return lowestAboveIdx !== -1 ? lowestAboveIdx : maxBrIdx;
  }

  const targetRank = getTargetQualityRank(targetQuality);

  // 1. Exact resolution class match -> pick highest bitrate so picture is crisp, never pixelated
  let bestExactIdx = -1;
  let bestExactBitrate = -1;
  levels.forEach((lvl, idx) => {
    const rank = getHlsLevelQualityRank(lvl);
    const br = lvl.bitrate || 0;
    if (rank === targetRank && br >= bestExactBitrate) {
      bestExactBitrate = br;
      bestExactIdx = idx;
    }
  });
  if (bestExactIdx !== -1) return bestExactIdx;

  // 2. Fallback: for FullHD/4K pick highest resolution + bitrate available; otherwise closest <= target
  if (targetRank >= 1080) {
    let bestIdx = 0;
    let bestRank = -1;
    let bestBr = -1;
    levels.forEach((lvl, idx) => {
      const rank = getHlsLevelQualityRank(lvl);
      const br = lvl.bitrate || 0;
      if (rank > bestRank || (rank === bestRank && br > bestBr)) {
        bestRank = rank;
        bestBr = br;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  let closestIdx = 0;
  let closestDiff = Infinity;
  let closestBr = -1;
  levels.forEach((lvl, idx) => {
    const rank = getHlsLevelQualityRank(lvl);
    const diff = Math.abs(rank - targetRank);
    const br = lvl.bitrate || 0;
    if (diff < closestDiff || (diff === closestDiff && br > closestBr)) {
      closestDiff = diff;
      closestBr = br;
      closestIdx = idx;
    }
  });
  return closestIdx;
}

export const VideoPlayer: React.FC = () => {
  const { t } = useTranslation();
  const {
    isOpen,
    mediaDetails,
    translatorId,
    seasonId,
    episodeId,
    streamData,
    currentQuality,
    currentStreamUrl,
    currentEmbedUrl,
    currentEmbedReferer,
    isHls,
    currentSubtitle,
    playbackSpeed,
    volume,
    initialTime,
    resumeOfferTime,
    isLoading,
    error,
    closePlayer,
    dismissResumeOffer,
    setQuality,
    syncHlsQualities,
    setSubtitle,
    setPlaybackSpeed,
    setVolume,
    switchEpisode,
    switchTranslator,
    retryPlayback,
  } = usePlayerStore();

  const customHotkeys = useSettingsStore((s) => s.settings.hotkeys);
  const autoPlayNextEpisode = useSettingsStore((s) => s.settings.player.autoPlayNextEpisode);
  const seekStepSec = normalizeSeekStepSec(useSettingsStore((s) => s.settings.player.seekStepSec));
  const playerMenuPosition = useSettingsStore((s) => s.settings.player.menuPosition) === 'top' ? 'top' : 'bottom';
  const isMenuTop = playerMenuPosition === 'top';
  const isSearchingMirrors = useSettingsStore((s) => s.isFindingMirrors || s.isCheckingMirrors);
  const hotkeys = { ...DEFAULT_HOTKEYS, ...(customHotkeys || {}) };
  const {
    isSending: isAudioSending,
    peerOnline: isAudioPeerOnline,
    peerName: audioPeerName,
    startTransferFromVideo,
    stopTransfer: stopAudioTransfer,
  } = useAudioBridgeStore();

  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const webviewRef = useRef<any>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isWindowMax, setIsWindowMax] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const [activeMenu, setActiveMenu] = useState<'none' | 'quality' | 'speed' | 'subtitles' | 'translator' | 'episodes'>('none');
  const [episodeMenuSeasonId, setEpisodeMenuSeasonId] = useState<number | undefined>(seasonId);
  const [episodeMenuChunkIdx, setEpisodeMenuChunkIdx] = useState<number>(0);
  const [episodeMenuQuery, setEpisodeMenuQuery] = useState<string>('');
  const [episodeMenuReverse, setEpisodeMenuReverse] = useState<boolean>(false);
  const [translatorMenuQuery, setTranslatorMenuQuery] = useState<string>('');
  const [isUiLocked, setIsUiLocked] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [showScaleMenu, setShowScaleMenu] = useState(false);
  const [videoFit, setVideoFit] = useState<'contain' | '16:10' | '21:9' | '4:3' | 'cover' | 'fill'>('contain');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [doubleTapFeedback, setDoubleTapFeedback] = useState<{
    side: 'left' | 'right';
    totalSec: number;
    pulseId: number;
  } | null>(null);
  const [isHoldSpeedActive, setIsHoldSpeedActive] = useState(false);
  const [scrubPreview, setScrubPreview] = useState<{ targetTime: number; deltaSec: number } | null>(null);
  const [seekbarDragTime, setSeekbarDragTime] = useState<number | null>(null);
  const [verticalSwipeHint, setVerticalSwipeHint] = useState<'up' | 'down' | null>(null);
  const [resolvedSubtitle, setResolvedSubtitle] = useState<{ url: string; label: string; lang: string } | null>(null);
  const [isLoadingSubtitle, setIsLoadingSubtitle] = useState(false);
  const subtitleBlobRef = useRef<string | null>(null);
  const subtitleTrackRef = useRef<HTMLTrackElement>(null);
  const [cueText, setCueText] = useState('');
  const savedSubtitleStyle = useSettingsStore((s) => s.settings.subtitleStyle);
  const [subStyle, setSubStyle] = useState<SubtitleStyle>({ ...DEFAULT_SUBTITLE_STYLE, ...(savedSubtitleStyle || {}) });
  const subStyleSaveRef = useRef<any>(null);
  const pendingSubStyleRef = useRef<SubtitleStyle | null>(null);
  const playerDisplayTitle = useLocalizedTitle(mediaDetails?.title, mediaDetails?.origTitle);

  const hideTimerRef = useRef<any>(null);
  const toastTimerRef = useRef<any>(null);
  const lastVolumeRef = useRef(volume > 0 ? volume : 0.8);
  const isResizingRef = useRef(false);
  const resizeStartRef = useRef({ x: 0, y: 0, w: 0, h: 0 });
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const isDraggingWindowRef = useRef(false);
  const didDragWindowRef = useRef(false);
  const userSeekedRef = useRef(false);
  const lastUiSyncRef = useRef(0);
  const showControlsRef = useRef(showControls);
  const currentQualityRef = useRef(currentQuality);
  const audioTrackIndexRef = useRef<number | undefined>(streamData?.audioTrackIndex);
  const activeTranslatorNameRef = useRef<string | undefined>(undefined);
  const announcedStreamRef = useRef<string | null>(null);
  const autoRefreshKeyRef = useRef<string | null>(null);
  const failedStreamUrlsRef = useRef<Set<string>>(new Set());
  const pendingSeasonToastRef = useRef<{ key: string; message: string } | null>(null);
  const prefetchedNextRef = useRef<{ key: string; ts: number } | null>(null);
  const suppressTouchCompatUntilRef = useRef(0);
  const activeTouchGestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    videoStartTime: number;
    rect: DOMRect;
    mode: 'pending' | 'speed2x' | 'scrub' | 'swipe-vertical';
    lastDy: number;
    savedSpeed: number;
    scrubTargetTime: number | null;
    cleanup: () => void;
  } | null>(null);
  const longPressTimerRef = useRef<any>(null);
  const singleTapTimerRef = useRef<any>(null);
  const lastTapRef = useRef<{ time: number; zone: 'left' | 'center' | 'right' } | null>(null);
  const seekStreakRef = useRef<{ side: 'left' | 'right'; totalSec: number; expiresAt: number } | null>(null);
  const seekRippleTimerRef = useRef<any>(null);
  const lastSeekbarCommitRef = useRef(0);
  const isFullscreenRef = useRef(isFullscreen);
  const lastFullscreenExitAtRef = useRef(0);
  const playbackSpeedRef = useRef(playbackSpeed);
  const seekStepSecRef = useRef(seekStepSec);
  const durationRef = useRef(duration);
  const isUiLockedRef = useRef(isUiLocked);
  const activeMenuRef = useRef(activeMenu);
  const showScaleMenuRef = useRef(showScaleMenu);

  showControlsRef.current = showControls;
  currentQualityRef.current = currentQuality;
  audioTrackIndexRef.current = streamData?.audioTrackIndex;
  activeTranslatorNameRef.current = (() => {
    const matchedTr = mediaDetails?.translators?.find((tr) => tr.id === translatorId);
    if (matchedTr?.name) return matchedTr.name;
    if (mediaDetails) {
      const remembered = resolveRememberedVoiceover(mediaDetails, useMediaStore.getState().watchHistory);
      if (remembered?.translatorId === translatorId && remembered.translatorName) {
        return remembered.translatorName;
      }
    }
    return undefined;
  })();
  isFullscreenRef.current = isFullscreen;
  playbackSpeedRef.current = playbackSpeed;
  seekStepSecRef.current = seekStepSec;
  durationRef.current = duration;
  isUiLockedRef.current = isUiLocked;
  activeMenuRef.current = activeMenu;
  showScaleMenuRef.current = showScaleMenu;

  // Apply multi-audio track index immediately if it changes on an active HLS session
  useEffect(() => {
    const hls = hlsRef.current;
    if (!hls || !hls.audioTracks || hls.audioTracks.length === 0) return;
    const targetIdx = resolveTargetHlsAudioTrackIndex(
      hls.audioTracks,
      streamData?.audioTrackIndex,
      activeTranslatorNameRef.current
    );
    if (targetIdx >= 0 && hls.audioTrack !== targetIdx) {
      hls.audioTrack = targetIdx;
    }
  }, [streamData?.audioTrackIndex, translatorId]);

  useEffect(() => {
    setEpisodeMenuSeasonId(seasonId);
    const activeSeason = mediaDetails?.seasons?.find((s) => s.id === seasonId);
    if (activeSeason?.episodes && episodeId && activeSeason.episodes.length > 50) {
      const idx = activeSeason.episodes.findIndex((ep) => ep.episodeId === episodeId);
      setEpisodeMenuChunkIdx(idx >= 0 ? Math.floor(idx / 50) : 0);
    } else {
      setEpisodeMenuChunkIdx(0);
    }
  }, [seasonId, episodeId, mediaDetails?.id]);

  // Sync displayed time immediately when OSD reappears after being hidden
  useEffect(() => {
    if (showControls && videoRef.current) {
      setCurrentTime(videoRef.current.currentTime || 0);
      if (videoRef.current.buffered.length > 0) {
        setBuffered(videoRef.current.buffered.end(videoRef.current.buffered.length - 1));
      }
    }
  }, [showControls]);

  // Auto-dismiss optional resume pill after 12 seconds so it never clutters playback
  useEffect(() => {
    if (!resumeOfferTime) return;
    const tmr = setTimeout(() => dismissResumeOffer(), 12000);
    return () => clearTimeout(tmr);
  }, [resumeOfferTime, dismissResumeOffer]);

  const directSubtitleTrack = streamData?.subtitles?.find((s) => s.language === currentSubtitle);
  const activeSubtitleTrack =
    resolvedSubtitle ||
    (!window.api?.getSubtitleTrack && directSubtitleTrack
      ? { url: directSubtitleTrack.url, label: directSubtitleTrack.language, lang: matchSubtitleLanguageCode(directSubtitleTrack.language) || 'ru' }
      : null);
  const activeTranslator =
    mediaDetails?.translators?.find((tr) => tr.id === translatorId) || mediaDetails?.translators?.[0];
  const effectiveVolume = isMuted ? 0 : volume;
  const effectivePercent = Math.round(effectiveVolume * 100);
  const displayedTime =
    scrubPreview !== null ? scrubPreview.targetTime : seekbarDragTime !== null ? seekbarDragTime : currentTime;
  const progressPercent = duration > 0 ? Math.min(100, (displayedTime / duration) * 100) : 0;
  const bufferedPercent = duration > 0 ? Math.min(100, (buffered / duration) * 100) : 0;

  const restoreAndroidImmersiveUi = () => {
    if (isCapacitorNative()) {
      import('@capacitor/status-bar')
        .then(({ StatusBar }) => {
          StatusBar.show().catch(() => {});
        })
        .catch(() => {});
    }
    if (isAndroidPlatform()) {
      try {
        (screen.orientation as any)?.unlock?.();
      } catch {}
    }
  };

  const enterFullscreen = () => {
    containerRef.current?.requestFullscreen?.().catch(() => {});
    if (isAndroidPlatform() || isCapacitorNative()) {
      setIsFullscreen(true);
      if (isCapacitorNative()) {
        import('@capacitor/status-bar')
          .then(({ StatusBar }) => {
            StatusBar.hide().catch(() => {});
          })
          .catch(() => {});
      }
      if (isAndroidPlatform()) {
        try {
          (screen.orientation as any)?.lock?.('landscape')?.catch?.(() => {});
        } catch {}
      }
    }
  };

  const exitFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    if (isAndroidPlatform() || isCapacitorNative()) {
      setIsFullscreen(false);
      restoreAndroidImmersiveUi();
    }
  };

  // Sync window pin & maximized state on mount or open, and keep fullscreen state accurate on OS/Escape exits
  useEffect(() => {
    if (isOpen && window.api?.isAlwaysOnTop) {
      window.api.isAlwaysOnTop().then(setIsPinned);
    }
    const syncWinMax = () => {
      if (window.api?.isMaximized) {
        window.api.isMaximized().then(setIsWindowMax).catch(() => {});
      }
    };
    if (isOpen) syncWinMax();
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      if (!fs && isFullscreenRef.current) {
        lastFullscreenExitAtRef.current = Date.now();
      }
      setIsFullscreen(fs);
      syncWinMax();
      if (!fs) {
        restoreAndroidImmersiveUi();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('resize', syncWinMax);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('resize', syncWinMax);
      resizeCleanupRef.current?.();
    };
  }, [isOpen]);

  const showToast = (msg: string, durationMs = 2600) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
    }, durationMs);
  };

  const toggleUiLock = () => {
    setIsUiLocked((prev) => {
      const next = !prev;
      if (next) {
        setShowControls(false);
        showToast(t.player.uiLocked);
      } else {
        setShowControls(true);
        showToast(t.player.uiUnlocked);
      }
      return next;
    });
  };

  const handleTogglePin = async () => {
    if (window.api?.setAlwaysOnTop) {
      const currentPinned = window.api.isAlwaysOnTop ? await window.api.isAlwaysOnTop() : isPinned;
      const next = !currentPinned;
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch (_) {}
        setIsFullscreen(false);
      }
      if (next) {
        if (window.api.unmaximize) {
          await window.api.unmaximize();
        }
        if (window.api.getBounds && window.api.setBounds) {
          const b = await window.api.getBounds();
          if (b && (b.width > 1200 || b.height > 750)) {
            await window.api.setBounds({ width: 854, height: 480 });
          }
        }
      } else {
        setShowScaleMenu(false);
      }
      const actual = await window.api.setAlwaysOnTop(next);
      setIsPinned(actual);
      setActiveMenu('none');
      setShowScaleMenu(false);
      showToast(actual ? t.player.pinned : t.player.unpinned);
    }
  };

  const handleResizePreset = async (w: number, h: number) => {
    if (window.api?.setBounds) {
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch (_) {}
        setIsFullscreen(false);
      }
      if (window.api.unmaximize) await window.api.unmaximize();
      await window.api.setBounds({ width: w, height: h });
      setShowScaleMenu(false);
      showToast(`${w}×${h}`);
    }
  };

  const handleStartResize = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!window.api?.getBounds || !window.api?.setBounds) return;
    resizeCleanupRef.current?.();
    const startX = e.screenX;
    const startY = e.screenY;
    let aborted = false;
    const abortEarly = () => {
      aborted = true;
    };
    window.addEventListener('mouseup', abortEarly, { once: true });
    window.addEventListener('blur', abortEarly, { once: true });
    const cur = await window.api.getBounds();
    window.removeEventListener('mouseup', abortEarly);
    window.removeEventListener('blur', abortEarly);
    if (!cur || aborted) return;
    isResizingRef.current = true;
    resizeStartRef.current = { x: startX, y: startY, w: cur.width, h: cur.height };
    let rafId: number | null = null;
    let pendingSize: { width: number; height: number } | null = null;

    const flushResize = () => {
      rafId = null;
      if (!isResizingRef.current || !pendingSize) return;
      const next = pendingSize;
      pendingSize = null;
      window.api?.setBounds(next);
    };

    const cleanup = () => {
      isResizingRef.current = false;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      pendingSize = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      if (resizeCleanupRef.current === cleanup) {
        resizeCleanupRef.current = null;
      }
    };

    const onMove = (moveEvt: MouseEvent) => {
      if (!isResizingRef.current) return;
      if (moveEvt.buttons === 0) {
        cleanup();
        return;
      }
      const dx = moveEvt.screenX - resizeStartRef.current.x;
      const dy = moveEvt.screenY - resizeStartRef.current.y;
      pendingSize = {
        width: Math.max(320, Math.round(resizeStartRef.current.w + dx)),
        height: Math.max(180, Math.round(resizeStartRef.current.h + dy)),
      };
      if (rafId === null) {
        rafId = requestAnimationFrame(flushResize);
      }
    };

    resizeCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const handleVideoPointerDown = (e: React.PointerEvent<HTMLVideoElement>) => {
    if (e.pointerType !== 'mouse') {
      if (error || isLoading || currentEmbedUrl) return;
      if (activeTouchGestureRef.current) return;

      const el = e.currentTarget;
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;
      const rect = (containerRef.current || el).getBoundingClientRect();
      const videoEl = videoRef.current;
      const videoStartTime = videoEl?.currentTime || 0;
      const savedSpeed = playbackSpeedRef.current;

      suppressTouchCompatUntilRef.current = performance.now() + 500;
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }

      const state = {
        pointerId,
        startX,
        startY,
        videoStartTime,
        rect,
        mode: 'pending' as 'pending' | 'speed2x' | 'scrub' | 'swipe-vertical',
        lastDy: 0,
        savedSpeed,
        scrubTargetTime: null as number | null,
        cleanup: () => {},
      };

      const clearLongPress = () => {
        if (longPressTimerRef.current) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
      };

      longPressTimerRef.current = setTimeout(() => {
        longPressTimerRef.current = null;
        const active = activeTouchGestureRef.current;
        const v = videoRef.current;
        if (!active || active !== state || active.mode !== 'pending' || !v || v.paused) return;
        active.mode = 'speed2x';
        v.playbackRate = 2.0;
        setIsHoldSpeedActive(true);
        try {
          navigator.vibrate?.(12);
        } catch {}
      }, 320);

      let finished = false;
      const cleanup = () => {
        if (finished) return;
        finished = true;
        clearLongPress();
        if (activeTouchGestureRef.current === state) {
          activeTouchGestureRef.current = null;
        }
        try {
          if (el.hasPointerCapture(pointerId)) {
            el.releasePointerCapture(pointerId);
          }
        } catch {}
        el.removeEventListener('pointermove', onTouchMove);
        el.removeEventListener('pointerup', onTouchUp);
        el.removeEventListener('pointercancel', onTouchCancel);
        el.removeEventListener('lostpointercapture', onTouchCancel);
      };
      state.cleanup = cleanup;
      activeTouchGestureRef.current = state;

      const onTouchMove = (moveEvt: PointerEvent) => {
        if (moveEvt.pointerId !== pointerId || activeTouchGestureRef.current !== state) return;
        const dx = moveEvt.clientX - state.startX;
        const dy = moveEvt.clientY - state.startY;
        const videoDur =
          durationRef.current > 0
            ? durationRef.current
            : Number.isFinite(videoRef.current?.duration)
              ? videoRef.current!.duration
              : 0;

        if (state.mode === 'pending' && Math.hypot(dx, dy) > 14) {
          clearLongPress();
        }

        if (state.mode === 'pending') {
          const gesture = classifySwipeGesture(dx, dy, { minHorizontal: 24, minVertical: 48 });
          if (gesture === 'scrub' && videoDur > 0) {
            state.mode = 'scrub';
            const scrub = computeHorizontalScrubTarget(state.videoStartTime, dx, state.rect.width, videoDur);
            state.scrubTargetTime = scrub.targetTime;
            setScrubPreview(scrub);
            return;
          }
          if (
            (gesture === 'swipe-up' || gesture === 'swipe-down') &&
            !isNearSystemVerticalEdge(state.startY, state.rect.top, state.rect.height) &&
            activeMenuRef.current === 'none' &&
            !showScaleMenuRef.current
          ) {
            state.mode = 'swipe-vertical';
            state.lastDy = dy;
            setVerticalSwipeHint(dy <= -64 ? 'up' : dy >= 64 ? 'down' : null);
            return;
          }
          return;
        }

        if (state.mode === 'speed2x') {
          if (Math.abs(dx) >= 28 && Math.abs(dx) > Math.abs(dy) * 1.4 && videoDur > 0) {
            if (videoRef.current) {
              videoRef.current.playbackRate = state.savedSpeed;
            }
            setIsHoldSpeedActive(false);
            state.mode = 'scrub';
            const scrub = computeHorizontalScrubTarget(state.videoStartTime, dx, state.rect.width, videoDur);
            state.scrubTargetTime = scrub.targetTime;
            setScrubPreview(scrub);
          }
          return;
        }

        if (state.mode === 'scrub') {
          const scrub = computeHorizontalScrubTarget(state.videoStartTime, dx, state.rect.width, videoDur);
          state.scrubTargetTime = scrub.targetTime;
          setScrubPreview(scrub);
          return;
        }

        if (state.mode === 'swipe-vertical') {
          state.lastDy = dy;
          setVerticalSwipeHint(dy <= -64 ? 'up' : dy >= 64 ? 'down' : null);
        }
      };

      const finishGesture = (commit: boolean, upEvt?: PointerEvent) => {
        if (activeTouchGestureRef.current !== state && finished) return;
        cleanup();
        suppressTouchCompatUntilRef.current = performance.now() + 450;

        if (state.mode === 'speed2x') {
          if (videoRef.current) {
            videoRef.current.playbackRate = state.savedSpeed;
          }
          setIsHoldSpeedActive(false);
          return;
        }

        if (state.mode === 'scrub') {
          const targetTime = state.scrubTargetTime;
          setScrubPreview(null);
          if (commit && targetTime !== null && videoRef.current) {
            userSeekedRef.current = true;
            dismissResumeOffer();
            videoRef.current.currentTime = targetTime;
            setCurrentTime(targetTime);
          }
          return;
        }

        if (state.mode === 'swipe-vertical') {
          setVerticalSwipeHint(null);
          if (commit) {
            if (state.lastDy <= -64) {
              if (!isFullscreenRef.current && !document.fullscreenElement) {
                enterFullscreen();
              }
            } else if (state.lastDy >= 64) {
              if (isFullscreenRef.current || document.fullscreenElement) {
                exitFullscreen();
              } else {
                handleClose();
              }
            }
          }
          return;
        }

        if (state.mode === 'pending' && commit && upEvt) {
          const now = performance.now();
          const zone = getTapSeekZone(upEvt.clientX, state.rect.left, state.rect.width);
          const stepSec = seekStepSecRef.current;

          const triggerTapSeek = (side: 'left' | 'right', nextTotal: number) => {
            seekDelta(side === 'left' ? -stepSec : stepSec);
            seekStreakRef.current = { side, totalSec: nextTotal, expiresAt: now + 650 };
            setDoubleTapFeedback({ side, totalSec: nextTotal, pulseId: Date.now() });
            if (seekRippleTimerRef.current) clearTimeout(seekRippleTimerRef.current);
            seekRippleTimerRef.current = setTimeout(() => {
              setDoubleTapFeedback(null);
              seekStreakRef.current = null;
            }, 650);
            try {
              navigator.vibrate?.(10);
            } catch {}
          };

          const streak = seekStreakRef.current;
          if ((zone === 'left' || zone === 'right') && streak && now < streak.expiresAt && streak.side === zone) {
            if (singleTapTimerRef.current) {
              clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = null;
            }
            lastTapRef.current = null;
            triggerTapSeek(zone, streak.totalSec + stepSec);
            return;
          }

          const lastTap = lastTapRef.current;
          if (lastTap && now - lastTap.time <= 280 && lastTap.zone === zone) {
            if (singleTapTimerRef.current) {
              clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = null;
            }
            lastTapRef.current = null;
            if (zone === 'left' || zone === 'right') {
              triggerTapSeek(zone, stepSec);
            } else {
              togglePlay();
            }
            return;
          }

          lastTapRef.current = { time: now, zone };
          if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = setTimeout(() => {
            singleTapTimerRef.current = null;
            lastTapRef.current = null;
            if (isUiLockedRef.current) {
              toggleUiLock();
            } else if (activeMenuRef.current !== 'none' || showScaleMenuRef.current) {
              setActiveMenu('none');
              setShowScaleMenu(false);
            } else if (showControlsRef.current) {
              if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
              setShowControls(false);
            } else {
              resetHideTimer();
            }
          }, 260);
        }
      };

      const onTouchUp = (upEvt: PointerEvent) => {
        if (upEvt.pointerId !== pointerId) return;
        finishGesture(true, upEvt);
      };

      const onTouchCancel = (cancelEvt: PointerEvent) => {
        if (cancelEvt.pointerId !== pointerId) return;
        finishGesture(false);
      };

      try {
        el.setPointerCapture(pointerId);
      } catch {}
      el.addEventListener('pointermove', onTouchMove);
      el.addEventListener('pointerup', onTouchUp);
      el.addEventListener('pointercancel', onTouchCancel);
      el.addEventListener('lostpointercapture', onTouchCancel);
      return;
    }

    if (!isPinned || e.button !== 0 || (!window.api?.moveWindow && !window.api?.setBounds)) return;
    const el = e.currentTarget;
    const pointerId = e.pointerId;
    const startScreenX = e.screenX;
    const startScreenY = e.screenY;
    const originX = window.screenX;
    const originY = window.screenY;
    didDragWindowRef.current = false;
    let moved = false;
    let ended = false;
    let rafId: number | null = null;
    let pendingPos: { x: number; y: number } | null = null;

    const sendPos = (pos: { x: number; y: number }) => {
      if (window.api?.moveWindow) {
        window.api.moveWindow(pos.x, pos.y);
      } else {
        window.api?.setBounds?.(pos);
      }
    };

    const scheduleMove = (pos: { x: number; y: number }) => {
      pendingPos = pos;
      if (rafId === null) {
        rafId = requestAnimationFrame(() => {
          rafId = null;
          if (!ended && pendingPos) {
            const p = pendingPos;
            pendingPos = null;
            sendPos(p);
          }
        });
      }
    };

    const onMove = (moveEvt: PointerEvent) => {
      if (ended || moveEvt.pointerId !== pointerId) return;
      if ((moveEvt.buttons & 1) === 0) {
        onUp();
        return;
      }
      const dx = moveEvt.screenX - startScreenX;
      const dy = moveEvt.screenY - startScreenY;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!moved) {
        moved = true;
        didDragWindowRef.current = true;
        window.api?.startWindowDrag?.(dx, dy);
      }
      scheduleMove({ x: originX + dx, y: originY + dy });
    };

    const onUp = () => {
      if (ended) return;
      ended = true;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (pendingPos) {
        sendPos(pendingPos);
        pendingPos = null;
      }
      if (moved) {
        window.api?.endWindowDrag?.();
      }
      isDraggingWindowRef.current = false;
      try {
        if (el.hasPointerCapture(pointerId)) {
          el.releasePointerCapture(pointerId);
        }
      } catch {}
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('lostpointercapture', onUp);
      window.removeEventListener('blur', onUp);
    };

    isDraggingWindowRef.current = true;
    try {
      el.setPointerCapture(pointerId);
    } catch {}
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('lostpointercapture', onUp);
    window.addEventListener('blur', onUp);
  };

  const cycleVideoFit = () => {
    const order: Array<'contain' | '16:10' | '21:9' | '4:3' | 'cover' | 'fill'> = [
      'contain',
      '16:10',
      '21:9',
      '4:3',
      'cover',
      'fill',
    ];
    const labels: Record<(typeof order)[number], string> = {
      contain: t.player.scaleOriginal,
      '16:10': `${t.player.scalePrefix}: 16:10`,
      '21:9': `${t.player.scalePrefix}: 21:9 (Ultrawide)`,
      '4:3': `${t.player.scalePrefix}: 4:3`,
      cover: t.player.scaleCover,
      fill: t.player.scaleFill,
    };
    setVideoFit((prev) => {
      const next = order[(order.indexOf(prev) + 1) % order.length];
      showToast(labels[next]);
      return next;
    });
  };

  // Resolve universal RU / UK / EN subtitles on ANY voiceover (stream, OpenSubtitles, or auto-translated),
  // plus extra embedded tracks via main process so .srt, Windows-1251, Referer and CORS never break
  useEffect(() => {
    let cancelled = false;
    const revokeOldBlob = () => {
      if (subtitleBlobRef.current) {
        URL.revokeObjectURL(subtitleBlobRef.current);
        subtitleBlobRef.current = null;
      }
    };

    if (!isOpen || !currentSubtitle || currentSubtitle === 'off') {
      revokeOldBlob();
      setResolvedSubtitle(null);
      setIsLoadingSubtitle(false);
      return;
    }

    // Wait until stream finishes loading so we don't fire a duplicate search before streamData.subtitles arrives
    if (isLoading || !streamData || !window.api?.getSubtitleTrack || !mediaDetails) return;

    const isUniversalLang = currentSubtitle === 'ru' || currentSubtitle === 'uk' || currentSubtitle === 'en';
    const extraTrack = !isUniversalLang
      ? streamData.subtitles?.find((s) => s.language === currentSubtitle)
      : undefined;
    if (!isUniversalLang && !extraTrack?.url) {
      revokeOldBlob();
      setResolvedSubtitle(null);
      setIsLoadingSubtitle(false);
      return;
    }

    setIsLoadingSubtitle(true);
    showToast(t.player.subtitlesSearching);
    const req = isUniversalLang
      ? window.api.getSubtitleTrack({
          title: mediaDetails.title,
          origTitle: mediaDetails.origTitle,
          year: mediaDetails.year,
          season: seasonId,
          episode: episodeId,
          lang: currentSubtitle,
          existingSubtitles: streamData.subtitles || [],
          mediaId: mediaDetails.id,
          translatorId,
          translators: mediaDetails.translators,
        })
      : window.api.getSubtitleTrack({
          lang: 'ru',
          directUrl: extraTrack!.url,
          directLanguage: extraTrack!.language,
        });

    req
      .then((res) => {
        if (cancelled) return;
        setIsLoadingSubtitle(false);
        if (!res?.vtt) {
          revokeOldBlob();
          setResolvedSubtitle(null);
          showToast(t.player.subtitlesNotFound);
          setSubtitle('off');
          return;
        }
        revokeOldBlob();
        const blobUrl = URL.createObjectURL(new Blob(['\uFEFF' + res.vtt], { type: 'text/vtt;charset=utf-8' }));
        subtitleBlobRef.current = blobUrl;
        setResolvedSubtitle({ url: blobUrl, label: res.language, lang: res.langCode });
        showToast(
          res.translated
            ? `${t.player.subtitles}: ${res.language} (${t.player.subtitlesAuto})`
            : `${t.player.subtitles}: ${res.language}`
        );
      })
      .catch(() => {
        if (cancelled) return;
        setIsLoadingSubtitle(false);
        showToast(t.player.subtitlesNotFound);
        setSubtitle('off');
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, isLoading, currentSubtitle, mediaDetails?.id, seasonId, episodeId, streamData?.subtitles]);

  // Cleanup subtitle blob URL & flush any pending subtitle style save on unmount
  useEffect(() => {
    return () => {
      if (subtitleBlobRef.current) {
        URL.revokeObjectURL(subtitleBlobRef.current);
        subtitleBlobRef.current = null;
      }
      if (subStyleSaveRef.current) {
        clearTimeout(subStyleSaveRef.current);
        subStyleSaveRef.current = null;
        if (pendingSubStyleRef.current) {
          useSettingsStore.getState().updateSettings({ subtitleStyle: pendingSubStyleRef.current });
          pendingSubStyleRef.current = null;
        }
      }
    };
  }, []);

  // Re-sync subtitle style from saved settings whenever the player opens or settings finish loading
  useEffect(() => {
    if (isOpen && !pendingSubStyleRef.current) {
      setSubStyle({ ...DEFAULT_SUBTITLE_STYLE, ...(savedSubtitleStyle || {}) });
    }
  }, [isOpen, savedSubtitleStyle]);

  const updateSubStyle = (patch: Partial<SubtitleStyle>) => {
    setSubStyle((prev) => {
      const next = { ...prev, ...patch };
      pendingSubStyleRef.current = next;
      // Debounced so dragging a slider doesn't write settings on every pixel
      if (subStyleSaveRef.current) clearTimeout(subStyleSaveRef.current);
      subStyleSaveRef.current = setTimeout(() => {
        subStyleSaveRef.current = null;
        pendingSubStyleRef.current = null;
        useSettingsStore.getState().updateSettings({ subtitleStyle: next });
      }, 400);
      return next;
    });
  };

  // Subtitles are rendered by our own overlay (track mode 'hidden') so size, position, colors and delay are user-tunable
  useEffect(() => {
    const el = subtitleTrackRef.current;
    const track = el?.track;
    const video = videoRef.current;
    // Keep any HLS-injected text tracks from rendering natively on top of our overlay
    for (const other of Array.from(video?.textTracks || [])) {
      if (other !== track) other.mode = 'disabled';
    }
    if (!el || !track) {
      setCueText('');
      return;
    }
    track.mode = 'hidden';
    const delay = subStyle.delay || 0;
    const syncFromTrack = (allowScanFallback: boolean) => {
      const now = videoRef.current?.currentTime ?? 0;
      setCueText(getVisibleSubtitleText(track as any, now, allowScanFallback));
    };
    const onCueChange = () => syncFromTrack(false);
    const onSeekOrLoad = () => {
      applySubtitleCueDelay(track.cues as any, delay);
      syncFromTrack(true);
    };
    onSeekOrLoad();
    el.addEventListener('load', onSeekOrLoad);
    track.addEventListener('cuechange', onCueChange);
    video?.addEventListener('seeked', onSeekOrLoad);
    return () => {
      el.removeEventListener('load', onSeekOrLoad);
      track.removeEventListener('cuechange', onCueChange);
      video?.removeEventListener('seeked', onSeekOrLoad);
    };
  }, [activeSubtitleTrack?.url, subStyle.delay]);

  const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);

  const resetHideTimer = () => {
    if (isUiLocked) return;
    setShowControls(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      if (isPlaying && activeMenu === 'none' && !showScaleMenu) {
        setShowControls(false);
      }
    }, 3000);
  };

  const handlePlayerMouseMove = (e: React.MouseEvent) => {
    if (performance.now() < suppressTouchCompatUntilRef.current) return;
    if (isUiLocked || isDraggingWindowRef.current) return;
    const prev = lastPointerPosRef.current;
    if (prev && prev.x === e.clientX && prev.y === e.clientY) return;
    lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
    resetHideTimer();
  };

  const handlePlayerMouseLeave = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isDraggingWindowRef.current) return;
    const rect = containerRef.current?.getBoundingClientRect();
    const insideBounds =
      !!rect &&
      e.clientX > rect.left &&
      e.clientX < rect.right &&
      e.clientY > rect.top &&
      e.clientY < rect.bottom;
    if (insideBounds) {
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      if (el?.closest('.drag-region')) {
        resetHideTimer();
        return;
      }
    }
    lastPointerPosRef.current = null;
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    if (activeMenu === 'none' && !showScaleMenu) {
      setShowControls(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleWindowBlur = () => {
      lastPointerPosRef.current = null;
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (activeMenu === 'none' && !showScaleMenu) {
        setShowControls(false);
      }
    };
    window.addEventListener('blur', handleWindowBlur);
    return () => window.removeEventListener('blur', handleWindowBlur);
  }, [isOpen, activeMenu, showScaleMenu]);

  // Receive native Windows HTCAPTION hover/leave/click signals when PiP uses zero-lag OS drag-region
  useEffect(() => {
    if (!isOpen || !isPinned || isFullscreen || currentEmbedUrl || !window.api?.onPipActivity) return;
    return window.api.onPipActivity((evt) => {
      if (evt === 'hover') {
        if (!isUiLocked) resetHideTimer();
      } else if (evt === 'leave') {
        lastPointerPosRef.current = null;
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
        if (activeMenu === 'none' && !showScaleMenu) {
          setShowControls(false);
        }
      } else if (evt === 'click') {
        if (!error && videoRef.current) {
          if (videoRef.current.paused) {
            videoRef.current.play().catch(() => setIsPlaying(false));
            setIsPlaying(true);
          } else {
            videoRef.current.pause();
            setIsPlaying(false);
          }
        }
      }
    });
  }, [isOpen, isPinned, isFullscreen, currentEmbedUrl, isUiLocked, activeMenu, showScaleMenu, isPlaying, error]);

  useEffect(() => {
    if (isOpen) {
      setShowControls(false);
      lastPointerPosRef.current = null;
    } else {
      restoreAndroidImmersiveUi();
      setIsFullscreen(false);
      setIsHoldSpeedActive(false);
      setDoubleTapFeedback(null);
      setScrubPreview(null);
      setSeekbarDragTime(null);
      setVerticalSwipeHint(null);
    }
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      if (seekRippleTimerRef.current) {
        clearTimeout(seekRippleTimerRef.current);
        seekRippleTimerRef.current = null;
      }
      activeTouchGestureRef.current?.cleanup();
      if (videoRef.current) {
        videoRef.current.playbackRate = playbackSpeedRef.current;
      }
      restoreAndroidImmersiveUi();
    };
  }, [isOpen]);

  useEffect(() => {
    failedStreamUrlsRef.current.clear();
  }, [mediaDetails?.id, seasonId, episodeId, translatorId]);

  // Mid-playback / post-seek buffering watchdog: never spin forever if a CDN stalls after resume seek (e.g. 05:47)
  useEffect(() => {
    if (!isOpen || !isBuffering || isLoading || error || !currentStreamUrl) return;
    const video = videoRef.current;
    if (!video || video.paused) return;
    const snapshotTime = video.currentTime;
    const isShizaOrOkcdn = /shizahd\.pro|okcdn\.ru|vkuser\.net/i.test(currentStreamUrl);
    const stallMs = isShizaOrOkcdn ? 8000 : 10000;
    const timer = setTimeout(() => {
      const v = videoRef.current;
      if (!v || v.paused || !usePlayerStore.getState().isOpen) return;
      // Playback actually progressed while waiting -> not stuck
      if (Math.abs(v.currentTime - snapshotTime) > 0.35 && v.readyState >= 3) {
        setIsBuffering(false);
        return;
      }
      failedStreamUrlsRef.current.add(currentStreamUrl);
      const altStream = streamData?.streams?.find((s) => {
        const candidate = s.hls || s.mp4;
        return Boolean(
          candidate &&
            s.quality !== currentQuality &&
            !failedStreamUrlsRef.current.has(candidate)
        );
      });
      if (altStream) {
        showToast(t.player.switchingBackupStream);
        setQuality(altStream.quality, v.currentTime || initialTime);
        return;
      }
      const refreshKey = `${mediaDetails?.id || ''}|${seasonId || 0}|${episodeId || 0}|${translatorId}`;
      if (mediaDetails && autoRefreshKeyRef.current !== refreshKey) {
        autoRefreshKeyRef.current = refreshKey;
        if (hlsRef.current) {
          hlsRef.current.destroy();
          hlsRef.current = null;
        }
        showToast(t.player.switchingBackupCdn);
        usePlayerStore
          .getState()
          .openPlayer({
            details: mediaDetails,
            translatorId,
            seasonId,
            episodeId,
            startTime: v.currentTime || initialTime,
            silentResume: true,
            forceRefresh: true,
            skipShiza: isShizaOrOkcdn,
          })
          .catch(() => {});
        return;
      }
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      setIsBuffering(false);
      usePlayerStore.setState({ error: t.player.errorLoadStream });
    }, stallMs);
    return () => clearTimeout(timer);
  }, [isOpen, isBuffering, isLoading, error, currentStreamUrl, currentQuality, mediaDetails, seasonId, episodeId, translatorId]);

  useEffect(() => {
    if (!isOpen) {
      announcedStreamRef.current = null;
      autoRefreshKeyRef.current = null;
      failedStreamUrlsRef.current.clear();
      pendingSeasonToastRef.current = null;
    }
    if ((!isOpen || currentEmbedUrl) && useAudioBridgeStore.getState().isSending) {
      useAudioBridgeStore.getState().stopTransfer().catch(() => {});
    }
    if (!isOpen || !currentStreamUrl) {
      if (videoRef.current) {
        videoRef.current.pause();
        videoRef.current.removeAttribute('src');
        videoRef.current.load();
      }
    }
  }, [isOpen, currentStreamUrl, currentEmbedUrl]);

  // Keep Wi-Fi Audio Transfer title synced when switching episodes or titles
  useEffect(() => {
    if (!isOpen || !isAudioSending) return;
    const baseTitle = playerDisplayTitle || mediaDetails?.title || '';
    const epSuffix =
      mediaDetails?.type === 'series' && seasonId && episodeId
        ? ` · S${seasonId}E${episodeId}`
        : '';
    if (baseTitle) {
      useAudioBridgeStore.getState().updateActiveTitle(`${baseTitle}${epSuffix}`);
    }
  }, [isOpen, isAudioSending, playerDisplayTitle, mediaDetails?.title, mediaDetails?.type, seasonId, episodeId]);

  useEffect(() => {
    if (!isLoading) return;
    const stallTimer = setTimeout(() => {
      usePlayerStore.setState({
        isLoading: false,
        error: t.player.errorTimeout,
      });
    }, 25000);
    return () => clearTimeout(stallTimer);
  }, [isLoading, t.player.errorTimeout]);

  // Sync playbackSpeed changes immediately to active <video> unless hold-to-2x gesture is active
  useEffect(() => {
    const video = videoRef.current;
    if (!isOpen || !video || isHoldSpeedActive) return;
    video.defaultPlaybackRate = playbackSpeed;
    video.playbackRate = playbackSpeed;
  }, [isOpen, playbackSpeed, isHoldSpeedActive]);

  // HLS & Video Stream initialization
  useEffect(() => {
    if (!isOpen || !videoRef.current) return;

    if (!currentStreamUrl) {
      videoRef.current.pause();
      videoRef.current.removeAttribute('src');
      videoRef.current.load();
      setIsBuffering(false);
      return;
    }

    const video = videoRef.current;
    const startSec = initialTime > 0 ? initialTime : 0;
    userSeekedRef.current = false;
    setIsBuffering(true);
    setCurrentTime(startSec);
    video.volume = volume;
    video.defaultPlaybackRate = playbackSpeed;
    video.playbackRate = playbackSpeed;

    const streamAnnounceKey = streamData
      ? `${mediaDetails?.id || ''}|${seasonId || 0}|${episodeId || 0}|${translatorId}|${streamData.sourceName || ''}|${streamData.upgradedMirror ? 'up' : 'base'}`
      : null;
    const episodeKey = `${mediaDetails?.id || ''}|${seasonId || 0}|${episodeId || 0}`;
    if (pendingSeasonToastRef.current && pendingSeasonToastRef.current.key === episodeKey) {
      showToast(pendingSeasonToastRef.current.message, 5000);
      pendingSeasonToastRef.current = null;
      if (streamAnnounceKey) announcedStreamRef.current = streamAnnounceKey;
    } else if (streamData && streamAnnounceKey && announcedStreamRef.current !== streamAnnounceKey) {
      announcedStreamRef.current = streamAnnounceKey;
      if (streamData.upgradedMirror && streamData.upgradedFromQuality) {
        showToast(
          t.player.autoSwitchedQuality
            .replace('{quality}', currentQualityRef.current)
            .replace('{source}', streamData.sourceName || t.player.hdMirror)
            .replace('{from}', streamData.upgradedFromQuality)
        );
      } else if (streamData.isAlternative) {
        showToast(t.player.sourceLabel.replace('{source}', streamData.sourceName || t.player.altStream));
      }
    }

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    let cleanedUp = false;
    let onNativeLoadedMetadata: (() => void) | null = null;
    let onHlsLoadedMetadata: (() => void) | null = null;
    let onHlsLoadedData: (() => void) | null = null;
    let onHlsPlaying: (() => void) | null = null;
    let startupStepDownTimer: ReturnType<typeof setTimeout> | null = null;
    let startupStallTimer: ReturnType<typeof setTimeout> | null = null;

    const clearStartupWatchdogs = () => {
      if (startupStepDownTimer) {
        clearTimeout(startupStepDownTimer);
        startupStepDownTimer = null;
      }
      if (startupStallTimer) {
        clearTimeout(startupStallTimer);
        startupStallTimer = null;
      }
    };

    const onPlayingClearWatchdog = () => {
      clearStartupWatchdogs();
    };
    video.addEventListener('playing', onPlayingClearWatchdog, { once: true });

    const stepDownHlsLevel = (): boolean => {
      const hls = hlsRef.current;
      if (!hls || !hls.levels || hls.levels.length <= 1) return false;
      const curLvl = hls.loadLevel >= 0 ? hls.loadLevel : hls.currentLevel;
      if (curLvl > 0) {
        const nextLvl = curLvl - 1;
        hls.currentLevel = nextLvl;
        hls.nextLevel = nextLvl;
        hls.loadLevel = nextLvl;
        const nextRank = getHlsLevelQualityRank(hls.levels[nextLvl]);
        if (nextRank >= 300) {
          usePlayerStore.setState({ currentQuality: `${nextRank}p` });
        }
        hls.startLoad(video.currentTime || startSec);
        showToast(t.player.switchingBackupStream);
        return true;
      }
      return false;
    };

    if (isHls) {
      startupStepDownTimer = setTimeout(() => {
        if (cleanedUp || video.readyState >= 2) return;
        stepDownHlsLevel();
      }, 12000);
    }

    const isInitialShizaOrOkcdn = /shizahd\.pro|okcdn\.ru|vkuser\.net/i.test(currentStreamUrl || '');
    startupStallTimer = setTimeout(() => {
      if (cleanedUp || (video.readyState >= 3 && !video.paused)) return;
      const refreshKey = `${mediaDetails?.id || ''}|${seasonId || 0}|${episodeId || 0}|${translatorId}`;
      if (mediaDetails && autoRefreshKeyRef.current !== refreshKey) {
        autoRefreshKeyRef.current = refreshKey;
        if (hlsRef.current) {
          hlsRef.current.destroy();
          hlsRef.current = null;
        }
        showToast(t.player.switchingBackupCdn);
        usePlayerStore
          .getState()
          .openPlayer({
            details: mediaDetails,
            translatorId,
            seasonId,
            episodeId,
            startTime: video.currentTime || startSec,
            silentResume: true,
            forceRefresh: true,
            skipShiza: isInitialShizaOrOkcdn,
          })
          .catch(() => {});
        return;
      }
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      setIsBuffering(false);
      usePlayerStore.setState({
        error: t.player.errorLoadStream,
      });
    }, isInitialShizaOrOkcdn ? 8000 : 14000);

    const initPlayback = async () => {
      const useAndroidProxy = isCapacitorNative();
      const proxyBaseUrl = useAndroidProxy ? await getAndroidStreamProxyBaseUrl() : null;
      if (cleanedUp) return;
      const activeMirror = useSettingsStore.getState().settings.app.activeMirror || '';
      const isCollapsStream = Boolean(
        streamData?.sourceName?.toLowerCase().includes('collaps') || isCollapsCdnUrl(currentStreamUrl)
      );
      const resolveUrl = (url: string) =>
        useAndroidProxy ? wrapStreamUrlForAndroidProxy(url, proxyBaseUrl, activeMirror, isCollapsStream) : url;
      const resolvedMainUrl = resolveUrl(currentStreamUrl);

      if (isHls && Hls.isSupported()) {
        let networkRetries = 0;
        let mediaRetries = 0;
        let firstFragStart = 0;
        let resumeStartPos = startSec;
        let resumeSeekApplied = startSec <= 0;
        let introGuardDone = startSec !== 0;
        let triedAltHls = false;
        let audioTrackEnforced = false;

        const hls = new Hls({
          enableWorker: true,
          loader: useAndroidProxy
            ? (createNativeWebFetchHlsLoader() as any)
            : (createCollapsSafeHlsLoader(Hls.DefaultConfig.loader as any, isCollapsStream) as any),
          // Wait for MANIFEST_PARSED to lock exact 1080p level before fetching fragment 0 (no pixelated intro!)
          autoStartLoad: false,
          // Prefetch next VOD fragment to eliminate micro-stutters between segments
          startFragPrefetch: true,
          // VOD movies must NOT use LL-HLS lowLatencyMode (it starves buffer and skips intro segments)
          lowLatencyMode: false,
          startPosition: startSec,
          maxBufferLength: 60,
          maxMaxBufferLength: 180,
          maxBufferSize: 120 * 1000 * 1000,
          maxBufferHole: 1.0,
          backBufferLength: 30,
          nudgeOffset: 0.2,
          nudgeMaxRetry: 8,
          // Assume broadband desktop connection so master playlists start crisp instead of pixelated 360p
          abrEwmaDefaultEstimate: 10_000_000,
          capLevelToPlayerSize: false,
          fragLoadingTimeOut: 10000,
          fragLoadingMaxRetry: 3,
          fragLoadingRetryDelay: 300,
          fragLoadingMaxRetryTimeout: 5000,
          manifestLoadingTimeOut: 8000,
          manifestLoadingMaxRetry: 2,
          levelLoadingTimeOut: 8000,
          levelLoadingMaxRetry: 2,
        });
        hlsRef.current = hls;
        hls.loadSource(resolvedMainUrl);
        hls.attachMedia(video);

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cleanedUp) return;

          // Lock HLS level to requested resolution (or max supported by screen when master wasn't pre-parsed) BEFORE loading fragment 0
          if (hls.levels && hls.levels.length > 1) {
            const hasOnlyUnparsedMaster = Boolean(streamData?.streams && streamData.streams.length <= 1);
            const desiredQuality = hasOnlyUnparsedMaster
              ? useSettingsStore.getState().settings.player.defaultQuality || 'auto'
              : currentQualityRef.current;
            const targetIdx = findBestHlsLevelIndex(hls.levels, desiredQuality);
            if (targetIdx >= 0) {
              hls.currentLevel = targetIdx;
              hls.nextLevel = targetIdx;
              hls.loadLevel = targetIdx;
            }

            // If provider exposed only a single master entry, populate real parsed resolutions in the Quality menu
            if (hasOnlyUnparsedMaster) {
              const byLabel = new Map<string, { rank: number; bitrate: number }>();
              for (const lvl of hls.levels) {
                const rank = getHlsLevelQualityRank(lvl);
                if (rank < 300) continue;
                const label = `${rank}p`;
                const prev = byLabel.get(label);
                if (!prev || (lvl.bitrate || 0) > prev.bitrate) {
                  byLabel.set(label, { rank, bitrate: lvl.bitrate || 0 });
                }
              }
              if (byLabel.size > 1) {
                const discovered = Array.from(byLabel.entries())
                  .sort((a, b) => b[1].rank - a[1].rank)
                  .map(([quality]) => ({ quality, hls: currentStreamUrl, mp4: currentStreamUrl }));
                const activeRank = targetIdx >= 0 ? getHlsLevelQualityRank(hls.levels[targetIdx]) : 0;
                syncHlsQualities(discovered, activeRank >= 300 ? `${activeRank}p` : discovered[0].quality);
              }
            }
          }

          // Select requested multi-audio HLS track (matches by dubbing name first, then numeric index)
          const targetAudioIdx = resolveTargetHlsAudioTrackIndex(
            hls.audioTracks,
            audioTrackIndexRef.current,
            activeTranslatorNameRef.current
          );
          if (targetAudioIdx >= 0 && hls.audioTrack !== targetAudioIdx) {
            hls.audioTrack = targetAudioIdx;
          }

          // Start loading explicitly from resumeStartPos (0:00 on fresh playback, current time on CDN failover)
          hls.startLoad(resumeStartPos);
          video.play().catch(() => setIsPlaying(false));
        });

        // Keep displayed quality badge honest with the actual active HLS level
        hls.on(Hls.Events.LEVEL_SWITCHED, (_, data) => {
          if (cleanedUp) return;
          const activeLvl = hls.levels?.[data.level];
          if (!activeLvl) return;
          const actualRank = getHlsLevelQualityRank(activeLvl);
          if (actualRank < 300) return;
          const displayedRank = getTargetQualityRank(currentQualityRef.current);
          if (actualRank !== displayedRank) {
            const actualLabel = `${actualRank}p`;
            usePlayerStore.setState({ currentQuality: actualLabel });
          }
        });

        hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
          if (cleanedUp) return;
          const targetAudioIdx = resolveTargetHlsAudioTrackIndex(
            hls.audioTracks,
            audioTrackIndexRef.current,
            activeTranslatorNameRef.current
          );
          if (targetAudioIdx >= 0 && hls.audioTrack !== targetAudioIdx) {
            hls.audioTrack = targetAudioIdx;
          }
        });

        // Record fragment 0 start on playlist load; run one-shot intro guard once first media actually buffers/plays
        const checkIntroGuard = (markDone: boolean) => {
          if (cleanedUp || introGuardDone) return;
          if (startSec !== 0 || userSeekedRef.current) {
            introGuardDone = true;
            return;
          }
          if (video.currentTime > firstFragStart + 1.5 && video.currentTime < 45) {
            video.currentTime = firstFragStart;
            introGuardDone = true;
            return;
          }
          if (markDone) {
            introGuardDone = true;
          }
        };

        hls.on(Hls.Events.LEVEL_LOADED, (_, data) => {
          if (cleanedUp) return;
          // Ensure hls.js doesn't revert to #EXT-X-MEDIA:DEFAULT=YES (track 0) on a new episode
          if (!audioTrackEnforced) {
            audioTrackEnforced = true;
            const targetAudioIdx = resolveTargetHlsAudioTrackIndex(
              hls.audioTracks,
              audioTrackIndexRef.current,
              activeTranslatorNameRef.current
            );
            if (targetAudioIdx >= 0 && hls.audioTrack !== targetAudioIdx) {
              hls.audioTrack = targetAudioIdx;
            }
          }
          if (introGuardDone) return;
          const start = data?.details?.fragments?.[0]?.start;
          if (typeof start === 'number' && Number.isFinite(start)) {
            firstFragStart = start;
          }
        });

        hls.on(Hls.Events.FRAG_BUFFERED, (_, data) => {
          if (cleanedUp || introGuardDone) return;
          if (data?.frag?.type === 'main') {
            checkIntroGuard(false);
          }
        });

        const enforceResumePos = (markApplied: boolean) => {
          if (cleanedUp || resumeSeekApplied || userSeekedRef.current || resumeStartPos <= 0) return;
          const dur = video.duration;
          const clamped = Number.isFinite(dur) && dur > 1 ? Math.min(resumeStartPos, Math.max(0, dur - 1)) : resumeStartPos;
          if (Math.abs(video.currentTime - clamped) > 2) {
            video.currentTime = clamped;
            setCurrentTime(clamped);
          }
          if (markApplied) {
            resumeSeekApplied = true;
          }
        };

        const verifyDecodedVideoQuality = () => {
          if (cleanedUp) return;
          const vw = video.videoWidth || 0;
          const vh = video.videoHeight || 0;
          if (vw < 200 && vh < 150) return;
          const actualRank = getHlsLevelQualityRank({ width: vw, height: vh });
          if (actualRank < 300) return;
          const displayedRank = getTargetQualityRank(currentQualityRef.current);
          // Never lie and show 1080p when the decoded video is actually 360p/480p/720p
          if (actualRank < displayedRank) {
            const actualLabel = `${actualRank}p`;
            usePlayerStore.setState({ currentQuality: actualLabel });
            // If we expected HD (>=720p) but got a single-level SD stream/decoy (<720p), try an alternate HD stream or refresh once
            const hls = hlsRef.current;
            const hasOnlySdLevels = !hls || !hls.levels || hls.levels.every((lvl) => getHlsLevelQualityRank(lvl) < 720);
            const desiredSetting = useSettingsStore.getState().settings.player.defaultQuality || 'auto';
            const wantsHd = desiredSetting === 'auto' || getTargetQualityRank(desiredSetting) >= 720;
            if (actualRank < 720 && displayedRank >= 720 && wantsHd && hasOnlySdLevels) {
              const refreshKey = `sd-upgrade|${mediaDetails?.id || ''}|${seasonId || 0}|${episodeId || 0}|${translatorId}`;
              if (mediaDetails && autoRefreshKeyRef.current !== refreshKey) {
                autoRefreshKeyRef.current = refreshKey;
                const altHd = streamData?.streams?.find(
                  (s) =>
                    getTargetQualityRank(s.quality) >= 720 &&
                    (s.hls || s.mp4) &&
                    (s.hls || s.mp4) !== currentStreamUrl
                );
                if (altHd) {
                  setQuality(altHd.quality, video.currentTime || startSec);
                  return;
                }
                const isShizaOrOkcdn = /shizahd\.pro|okcdn\.ru|vkuser\.net/i.test(currentStreamUrl || '');
                if (hlsRef.current) {
                  hlsRef.current.destroy();
                  hlsRef.current = null;
                }
                usePlayerStore
                  .getState()
                  .openPlayer({
                    details: mediaDetails,
                    translatorId,
                    seasonId,
                    episodeId,
                    startTime: video.currentTime || startSec,
                    silentResume: true,
                    forceRefresh: true,
                    skipShiza: isShizaOrOkcdn,
                  })
                  .catch(() => {});
              }
            }
          }
        };

        onHlsLoadedMetadata = () => {
          enforceResumePos(false);
          verifyDecodedVideoQuality();
          if (activeTouchGestureRef.current?.mode !== 'speed2x') {
            video.defaultPlaybackRate = playbackSpeedRef.current;
            video.playbackRate = playbackSpeedRef.current;
          }
        };
        onHlsLoadedData = () => {
          if (video.readyState >= 2) clearStartupWatchdogs();
          checkIntroGuard(false);
          enforceResumePos(false);
        };
        onHlsPlaying = () => {
          clearStartupWatchdogs();
          checkIntroGuard(true);
          enforceResumePos(true);
          if (activeTouchGestureRef.current?.mode !== 'speed2x') {
            video.defaultPlaybackRate = playbackSpeedRef.current;
            video.playbackRate = playbackSpeedRef.current;
          }
        };
        video.addEventListener('loadedmetadata', onHlsLoadedMetadata, { once: true });
        video.addEventListener('loadeddata', onHlsLoadedData, { once: true });
        video.addEventListener('playing', onHlsPlaying, { once: true });

        const tryFatalHlsFailover = (): boolean => {
          const refreshKey = `${mediaDetails?.id || ''}|${seasonId || 0}|${episodeId || 0}|${translatorId}`;
          if (!mediaDetails || autoRefreshKeyRef.current === refreshKey) return false;
          autoRefreshKeyRef.current = refreshKey;
          if (hlsRef.current) {
            hlsRef.current.destroy();
            hlsRef.current = null;
          }
          const isShizaOrOkcdn = /shizahd\.pro|okcdn\.ru|vkuser\.net/i.test(currentStreamUrl || '');
          showToast(t.player.switchingBackupCdn);
          usePlayerStore
            .getState()
            .openPlayer({
              details: mediaDetails,
              translatorId,
              seasonId,
              episodeId,
              startTime: video.currentTime || startSec,
              silentResume: true,
              forceRefresh: true,
              skipShiza: isShizaOrOkcdn,
            })
            .catch(() => {});
          return true;
        };

        hls.on(Hls.Events.ERROR, (_, data) => {
          if (cleanedUp) return;
          if (!data.fatal) {
            if (data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR && video.readyState < 3) {
              setIsBuffering(true);
            }
            return;
          }

          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR: {
              if (networkRetries === 0 && (currentStreamUrl.includes('voidboost') || currentStreamUrl.includes('ukrtelcdn'))) {
                const unblocked = currentStreamUrl
                  .replace(/https?:\/\/stream\.voidboost\.(?:cc|top|club|link)/i, 'https://femeretes.org')
                  .replace(/https?:\/\/[a-z0-9.-]+\.ukrtelcdn\.net/i, 'https://vdbmate.org');
                if (unblocked !== currentStreamUrl) {
                  networkRetries += 1;
                  resumeStartPos = video.currentTime || startSec;
                  if (resumeStartPos > 0) introGuardDone = true;
                  showToast(t.player.switchingBackupCdn);
                  hls.loadSource(resolveUrl(unblocked));
                  return;
                }
              }
              if (networkRetries === 0 && stepDownHlsLevel()) {
                networkRetries += 1;
                return;
              }
              if (networkRetries < 2) {
                networkRetries += 1;
                hls.startLoad(video.currentTime || startSec);
                return;
              }
              // Try an alternate HLS stream (preferring highest quality first) before falling back to direct MP4
              if (!triedAltHls) {
                const altHlsEntry = (streamData?.streams || [])
                  .filter((s) => s.hls && s.hls !== currentStreamUrl && /\.m3u8(?:$|\?)/i.test(s.hls))
                  .sort((a, b) => getTargetQualityRank(b.quality) - getTargetQualityRank(a.quality))[0];
                if (altHlsEntry?.hls) {
                  triedAltHls = true;
                  networkRetries = 1;
                  resumeStartPos = video.currentTime || startSec;
                  if (resumeStartPos > 0) introGuardDone = true;
                  usePlayerStore.setState({ currentQuality: altHlsEntry.quality });
                  showToast(t.player.switchingBackupStream);
                  hls.loadSource(resolveUrl(altHlsEntry.hls));
                  return;
                }
              }
              // Only assign genuine non-HLS MP4 URLs to native <video src> (Chromium cannot play .m3u8 natively)
              const altMp4 = streamData?.streams?.find(
                (s) => s.mp4 && s.mp4 !== currentStreamUrl && !/\.m3u8(?:$|\?)/i.test(s.mp4)
              )?.mp4;
              if (altMp4 && videoRef.current) {
                hls.destroy();
                hlsRef.current = null;
                const targetVideo = videoRef.current;
                const resumePos = targetVideo.currentTime || startSec;
                onNativeLoadedMetadata = () => {
                  if (cleanedUp) return;
                  const dur = targetVideo.duration;
                  const clamped = Number.isFinite(dur) && dur > 1 ? Math.min(resumePos, Math.max(0, dur - 1)) : resumePos;
                  targetVideo.currentTime = clamped;
                  if (activeTouchGestureRef.current?.mode !== 'speed2x') {
                    targetVideo.defaultPlaybackRate = playbackSpeedRef.current;
                    targetVideo.playbackRate = playbackSpeedRef.current;
                  }
                  targetVideo.play().catch(() => setIsPlaying(false));
                };
                targetVideo.addEventListener('loadedmetadata', onNativeLoadedMetadata, { once: true });
                targetVideo.src = resolveUrl(altMp4);
                targetVideo.load();
                return;
              }
              if (tryFatalHlsFailover()) return;
              hls.destroy();
              hlsRef.current = null;
              setIsBuffering(false);
              usePlayerStore.setState({
                error: t.player.errorLoadStream,
              });
              break;
            }
            case Hls.ErrorTypes.MEDIA_ERROR:
              if (mediaRetries < 3) {
                mediaRetries += 1;
                hls.recoverMediaError();
              } else {
                if (tryFatalHlsFailover()) return;
                hls.destroy();
                hlsRef.current = null;
                setIsBuffering(false);
                usePlayerStore.setState({
                  error: t.player.errorDecode,
                });
              }
              break;
            default:
              if (tryFatalHlsFailover()) return;
              hls.destroy();
              hlsRef.current = null;
              setIsBuffering(false);
              usePlayerStore.setState({
                error: t.player.errorLoadStream,
              });
              break;
          }
        });
      } else {
        video.src = resolvedMainUrl;
        onNativeLoadedMetadata = () => {
          if (cleanedUp) return;
          const dur = video.duration;
          const clamped = Number.isFinite(dur) && dur > 1 ? Math.min(startSec, Math.max(0, dur - 1)) : startSec;
          video.currentTime = clamped;
          if (activeTouchGestureRef.current?.mode !== 'speed2x') {
            video.defaultPlaybackRate = playbackSpeedRef.current;
            video.playbackRate = playbackSpeedRef.current;
          }
          video.play().catch(() => setIsPlaying(false));
        };
        video.addEventListener('loadedmetadata', onNativeLoadedMetadata, { once: true });
        video.load();
      }
    };

    initPlayback();

    return () => {
      cleanedUp = true;
      clearStartupWatchdogs();
      video.removeEventListener('playing', onPlayingClearWatchdog);
      if (onNativeLoadedMetadata) {
        video.removeEventListener('loadedmetadata', onNativeLoadedMetadata);
      }
      if (onHlsLoadedMetadata) {
        video.removeEventListener('loadedmetadata', onHlsLoadedMetadata);
      }
      if (onHlsLoadedData) {
        video.removeEventListener('loadeddata', onHlsLoadedData);
      }
      if (onHlsPlaying) {
        video.removeEventListener('playing', onHlsPlaying);
      }
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [currentStreamUrl, isHls, isOpen]);

  const persistProgress = (overrideTranslatorId?: number) => {
    if (!window.api || !mediaDetails) return;
    const effectiveTrId =
      typeof overrideTranslatorId === 'number' && Number.isFinite(overrideTranslatorId)
        ? overrideTranslatorId
        : translatorId;
    const effectiveTr = mediaDetails.translators?.find((tr) => tr.id === effectiveTrId);
    saveVoiceoverPreference(
      mediaDetails,
      effectiveTrId,
      effectiveTr?.name,
      typeof overrideTranslatorId === 'number'
        ? undefined
        : { preserveExistingIfMissing: true, availableTranslators: mediaDetails.translators }
    );

    const video = videoRef.current;
    const time = video?.currentTime ?? 0;
    const dur = video?.duration ?? 0;
    if (video && Number.isFinite(time) && Number.isFinite(dur) && time > 0 && dur > 0) {
      const percent = (time / dur) * 100;
      window.api.saveProgress(mediaDetails.id, seasonId || 0, episodeId || 0, time, dur);
      window.api.saveWatchHistory({
        id: mediaDetails.id,
        mediaId: mediaDetails.id,
        title: mediaDetails.title,
        origTitle: mediaDetails.origTitle,
        poster: mediaDetails.poster,
        type: mediaDetails.type,
        season: seasonId,
        episode: episodeId,
        translatorId: effectiveTrId,
        translatorName: effectiveTr?.name,
        currentTime: time,
        duration: dur,
        percent: Math.min(100, Math.round(percent)),
        lastWatchedAt: Date.now(),
        url: mediaDetails.url || undefined,
      });
      return;
    }

    if (currentEmbedUrl && !isLoading && !error) {
      const existing = findMatchingWatchHistory(useMediaStore.getState().watchHistory, mediaDetails);
      const sameEp =
        existing &&
        (existing.season || 0) === (seasonId || 0) &&
        (existing.episode || 0) === (episodeId || 0);
      window.api.saveWatchHistory({
        id: mediaDetails.id,
        mediaId: mediaDetails.id,
        title: mediaDetails.title,
        origTitle: mediaDetails.origTitle,
        poster: mediaDetails.poster,
        type: mediaDetails.type,
        season: seasonId,
        episode: episodeId,
        translatorId: effectiveTrId,
        translatorName: effectiveTr?.name,
        currentTime: sameEp ? existing.currentTime || 0 : 0,
        duration: sameEp ? existing.duration || 0 : 0,
        percent: sameEp ? existing.percent || 0 : 0,
        lastWatchedAt: Date.now(),
        url: mediaDetails.url || undefined,
      });
    }
  };

  // Periodic progress saving (stable 5s interval — never re-armed on every timeupdate frame)
  useEffect(() => {
    if (!isOpen || !mediaDetails) return;

    const interval = setInterval(() => persistProgress(), 5000);
    const onBeforeUnload = () => persistProgress();
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      clearInterval(interval);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [isOpen, mediaDetails, seasonId, episodeId, translatorId, currentEmbedUrl]);

  // Persist remembered voiceover immediately when an embedded player opens
  useEffect(() => {
    if (isOpen && currentEmbedUrl && !isLoading && !error && mediaDetails) {
      persistProgress();
    }
  }, [isOpen, currentEmbedUrl, isLoading, error, mediaDetails?.id, seasonId, episodeId, translatorId]);

  // Surface embedded webview load failures into the Error State so users can switch voiceover
  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !currentEmbedUrl || !isElectronPlatform()) return;
    const onFailLoad = (e: any) => {
      if (e?.isMainFrame && e?.errorCode !== -3) {
        usePlayerStore.setState({ error: t.player.errorLoadStream });
      }
    };
    wv.addEventListener('did-fail-load', onFailLoad);
    return () => {
      wv.removeEventListener('did-fail-load', onFailLoad);
    };
  }, [currentEmbedUrl, t.player.errorLoadStream]);

  // Keyboard controls (customizable via Settings)
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.documentElement.dataset.recordingShortcut === 'true') return;
      const target = e.target as HTMLElement | null;
      const isTextInput =
        target &&
        ((target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'range') ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isTextInput) return;

      if (e.code === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        if (e.repeat) return;
        if (document.fullscreenElement || isFullscreenRef.current) {
          lastFullscreenExitAtRef.current = Date.now();
          exitFullscreen();
        } else if (Date.now() - lastFullscreenExitAtRef.current < 400) {
          // Native/Chromium fullscreen just exited on this Escape keypress — keep video open
        } else if (isUiLocked) {
          setIsUiLocked(false);
          setShowControls(true);
          showToast(t.player.uiUnlocked);
        } else if (activeMenu !== 'none') {
          setActiveMenu('none');
        } else {
          handleClose();
        }
      } else if (matchesShortcut(e, hotkeys.toggleUi)) {
        e.preventDefault();
        toggleUiLock();
      } else if (matchesShortcut(e, hotkeys.togglePin)) {
        e.preventDefault();
        handleTogglePin();
      } else if (matchesShortcut(e, hotkeys.cycleScale)) {
        e.preventDefault();
        cycleVideoFit();
      } else if (matchesShortcut(e, hotkeys.playPause)) {
        e.preventDefault();
        togglePlay();
      } else if (matchesShortcut(e, hotkeys.seekBackward)) {
        e.preventDefault();
        seekDelta(-seekStepSec);
      } else if (matchesShortcut(e, hotkeys.seekForward)) {
        e.preventDefault();
        seekDelta(seekStepSec);
      } else if (matchesShortcut(e, hotkeys.volumeUp)) {
        e.preventDefault();
        adjustVolume(0.1);
      } else if (matchesShortcut(e, hotkeys.volumeDown)) {
        e.preventDefault();
        adjustVolume(-0.1);
      } else if (matchesShortcut(e, hotkeys.fullscreen)) {
        e.preventDefault();
        toggleFullscreen();
      } else if (matchesShortcut(e, hotkeys.mute)) {
        e.preventDefault();
        toggleMute();
      } else {
        return;
      }

      if (!isUiLocked) {
        resetHideTimer();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isPlaying, isMuted, volume, activeMenu, isUiLocked, isPinned, videoFit, t, customHotkeys, mediaDetails, seasonId, episodeId]);

  const nextTarget = getNextEpisodeTarget(mediaDetails?.seasons, seasonId, episodeId);

  // Silently prefetch the next episode's stream with the exact same voiceover (at start & re-warm near episode end before 5-min cache TTL expires)
  const nearEpisodeEnd = duration > 120 && duration - currentTime <= 90;
  useEffect(() => {
    if (!isOpen || !isPlaying || isLoading || error || !mediaDetails || !nextTarget || !window.api?.getStream) return;
    const tr = mediaDetails.translators?.find((item) => item.id === translatorId);
    const effectiveTrName = tr?.name || activeTranslatorNameRef.current;
    const prefetchKey = `${mediaDetails.id}|${translatorId}|${effectiveTrName || ''}|${nextTarget.seasonId}|${nextTarget.episodeId}`;
    const prev = prefetchedNextRef.current;
    const isFresh = Boolean(prev && prev.key === prefetchKey && Date.now() - prev.ts < 4 * 60 * 1000);
    if (isFresh) return;
    const delayMs = nearEpisodeEnd ? 500 : 6000;
    const timer = setTimeout(() => {
      const latest = prefetchedNextRef.current;
      if (latest && latest.key === prefetchKey && Date.now() - latest.ts < 4 * 60 * 1000) return;
      prefetchedNextRef.current = { key: prefetchKey, ts: Date.now() };
      window.api
        ?.getStream({
          mediaId: mediaDetails.id,
          translatorId,
          season: nextTarget.seasonId,
          episode: nextTarget.episodeId,
          isCamRip: tr?.camrip,
          isAds: tr?.ads,
          isDirector: tr?.director,
          title: mediaDetails.title,
          origTitle: mediaDetails.origTitle,
          year: mediaDetails.year,
          translatorName: effectiveTrName,
        })
        .catch(() => {});
    }, delayMs);
    return () => clearTimeout(timer);
  }, [isOpen, isPlaying, isLoading, error, mediaDetails?.id, translatorId, nextTarget?.seasonId, nextTarget?.episodeId, nearEpisodeEnd]);

  if (!isOpen) return null;

  const togglePlay = () => {
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      videoRef.current.play().catch(() => setIsPlaying(false));
      setIsPlaying(true);
    } else {
      videoRef.current.pause();
      setIsPlaying(false);
    }
  };

  const seekDelta = (delta: number) => {
    if (!videoRef.current) return;
    userSeekedRef.current = true;
    dismissResumeOffer();
    const next = Math.max(0, Math.min(videoRef.current.currentTime + delta, duration || videoRef.current.duration || 0));
    videoRef.current.currentTime = next;
    setCurrentTime(next);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const target = parseFloat(e.target.value);
    userSeekedRef.current = true;
    dismissResumeOffer();
    setCurrentTime(target);
    if (seekbarDragTime !== null) {
      setSeekbarDragTime(target);
      const now = performance.now();
      if (videoRef.current && now - lastSeekbarCommitRef.current >= 100) {
        lastSeekbarCommitRef.current = now;
        videoRef.current.currentTime = target;
      }
      return;
    }
    if (videoRef.current) {
      videoRef.current.currentTime = target;
    }
  };

  const handleSelectQuality = (qualityLabel: string, streamUrlForQuality: string) => {
    const hls = hlsRef.current;
    if (isHls && hls && streamUrlForQuality === currentStreamUrl && hls.levels && hls.levels.length > 1) {
      const targetIdx = findBestHlsLevelIndex(hls.levels, qualityLabel);
      if (targetIdx >= 0) {
        hls.currentLevel = targetIdx;
        hls.nextLevel = targetIdx;
        hls.loadLevel = targetIdx;
      }
      setQuality(qualityLabel);
      showToast(t.player.qualityToast.replace('{quality}', qualityLabel));
    } else {
      const resumePos = videoRef.current?.currentTime || 0;
      setQuality(qualityLabel, resumePos);
      showToast(t.player.qualityToast.replace('{quality}', qualityLabel));
    }
    setActiveMenu('none');
  };

  const handleVolumeChange = (newVol: number) => {
    const clamped = Math.max(0, Math.min(1, Math.round(newVol * 100) / 100));
    setVolume(clamped);
    if (clamped > 0) {
      lastVolumeRef.current = clamped;
      setIsMuted(false);
      if (videoRef.current) {
        videoRef.current.muted = false;
        videoRef.current.volume = clamped;
      }
    } else {
      setIsMuted(true);
      if (videoRef.current) {
        videoRef.current.muted = true;
        videoRef.current.volume = 0;
      }
    }
  };

  const adjustVolume = (delta: number) => {
    const current = isMuted ? 0 : volume;
    handleVolumeChange(current + delta);
  };

  const toggleMute = () => {
    if (!videoRef.current) return;
    if (isMuted) {
      const restored = lastVolumeRef.current > 0 ? lastVolumeRef.current : 0.8;
      setIsMuted(false);
      setVolume(restored);
      videoRef.current.muted = false;
      videoRef.current.volume = restored;
    } else {
      lastVolumeRef.current = volume > 0 ? volume : 0.8;
      setIsMuted(true);
      videoRef.current.muted = true;
    }
  };

  const handleVolumeWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    adjustVolume(delta);
  };

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (isFullscreen || document.fullscreenElement) {
      exitFullscreen();
    } else {
      enterFullscreen();
    }
  };

  const handleClose = () => {
    activeTouchGestureRef.current?.cleanup();
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (singleTapTimerRef.current) {
      clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
    if (seekRippleTimerRef.current) {
      clearTimeout(seekRippleTimerRef.current);
      seekRippleTimerRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackSpeedRef.current;
    }
    setIsHoldSpeedActive(false);
    setDoubleTapFeedback(null);
    setScrubPreview(null);
    setSeekbarDragTime(null);
    setVerticalSwipeHint(null);
    persistProgress();
    exitFullscreen();
    closePlayer();
    useMediaStore.getState().loadWatchHistory();
  };

  const handleOpenSettings = () => {
    handleClose();
    useMediaStore.getState().openSettingsTab('player');
  };

  const handleSwitchTranslator = (targetTranslatorId: number) => {
    if (mediaDetails) {
      const targetTr = mediaDetails.translators?.find((tr) => tr.id === targetTranslatorId);
      saveVoiceoverPreference(mediaDetails, targetTranslatorId, targetTr?.name);
    }
    persistProgress(targetTranslatorId);
    const liveTime = videoRef.current?.currentTime || 0;
    const resumePos = liveTime > 0 ? liveTime : currentTime > 0 ? currentTime : undefined;
    switchTranslator(targetTranslatorId, resumePos);
    setActiveMenu('none');
  };

  const handleSwitchEpisode = (targetSeasonId: number, targetEpisodeId: number) => {
    persistProgress();
    switchEpisode(targetSeasonId, targetEpisodeId);
    setActiveMenu('none');
  };

  const handleNextEpisode = () => {
    if (!nextTarget) return;
    persistProgress();
    if (nextTarget.isNextSeason) {
      const msg = t.player.nextSeasonToast
        .replace('{prevSeason}', String(nextTarget.fromSeasonId))
        .replace('{season}', String(nextTarget.seasonId))
        .replace('{episode}', String(nextTarget.episodeId));
      pendingSeasonToastRef.current = {
        key: `${mediaDetails?.id || ''}|${nextTarget.seasonId}|${nextTarget.episodeId}`,
        message: msg,
      };
      showToast(msg, 5000);
    }
    switchEpisode(nextTarget.seasonId, nextTarget.episodeId);
  };

  const useNativePipDrag = isPinned && !isFullscreen && !currentEmbedUrl && !error;
  const isMaxOrFs = isFullscreen || isWindowMax;
  const showDesktopWinControls = !isAndroidPlatform() && Boolean(window.api?.close);

  const handleWindowMinimize = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    }
    window.api?.minimize?.();
  };

  const handleWindowMaximize = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    } else {
      await window.api?.maximize?.();
    }
    window.api?.isMaximized?.().then(setIsWindowMax).catch(() => {});
  };

  const handleWindowClose = () => {
    handleClose();
  };

  const renderDesktopWindowControls = () => {
    if (!showDesktopWinControls) return null;
    return (
      <div className="flex items-center gap-1 no-drag flex-shrink-0">
        <button
          type="button"
          onClick={handleWindowMinimize}
          aria-label={t.titleBar.minimize}
          title={t.titleBar.minimize}
          className="player-ctrl-btn w-8 h-8 flex items-center justify-center rounded-full bg-[#140E12]/85 hover:bg-white/[0.2] border border-white/10 text-zinc-300 hover:text-white cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={handleWindowMaximize}
          aria-label={isMaxOrFs ? t.titleBar.restore : t.titleBar.maximize}
          title={isMaxOrFs ? t.titleBar.restore : t.titleBar.maximize}
          className="player-ctrl-btn w-8 h-8 flex items-center justify-center rounded-full bg-[#140E12]/85 hover:bg-white/[0.2] border border-white/10 text-zinc-300 hover:text-white cursor-pointer"
        >
          {isMaxOrFs ? <Copy className="w-3 h-3 rotate-180" aria-hidden="true" /> : <Square className="w-3 h-3" aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={handleWindowClose}
          aria-label={t.titleBar.close}
          title={t.titleBar.close}
          className="player-ctrl-btn w-8 h-8 flex items-center justify-center rounded-full bg-[#140E12]/85 hover:bg-brand-crimson hover:border-brand-crimson border border-white/10 text-zinc-200 hover:text-white cursor-pointer"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    );
  };

  return (
    <div
      ref={containerRef}
      data-pinned={isPinned ? 'true' : undefined}
      data-menu-pos={playerMenuPosition}
      onMouseMove={handlePlayerMouseMove}
      onMouseLeave={handlePlayerMouseLeave}
      className={`cinema-player-surface cinema-player-stage fixed inset-0 z-50 bg-black flex items-center justify-center select-none overflow-hidden ${
        useNativePipDrag ? 'drag-region ' : ''
      }${
        isUiLocked ? 'cursor-none' : ''
      }`}
    >
      {/* Floating Desktop Window Controls during Loading / Error overlays */}
      {(isLoading || error) && showDesktopWinControls && (
        <div className="absolute top-3.5 right-4 z-50 flex items-center gap-1.5 no-drag pointer-events-auto">
          {isLoading && (
            <button
              type="button"
              onClick={handleClose}
              aria-label={t.player.back}
              title={t.player.back}
              className="p-2 rounded-full bg-[#140E12]/85 hover:bg-white/[0.2] border border-white/10 text-zinc-200 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={handleTogglePin}
            aria-label={isPinned ? t.player.unpinWindow : t.player.pinWindow}
            aria-pressed={isPinned}
            title={(isPinned ? t.player.unpinWindow : t.player.pinWindow).replace(/\s*\([^)]*\)\s*$/, '')}
            className={`p-2 rounded-full border cursor-pointer ${
              isPinned
                ? 'btn-ember border-white/25 text-white'
                : 'bg-[#140E12]/85 hover:bg-white/[0.2] border-white/10 text-zinc-200 hover:text-white'
            }`}
          >
            <Pin className={`w-3.5 h-3.5 ${isPinned ? 'fill-current rotate-45' : ''}`} aria-hidden="true" />
          </button>
          {renderDesktopWindowControls()}
        </div>
      )}

      {/* On-screen Toast Notification */}
      {toastMessage && (
        <div className="player-toast absolute top-10 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-full bg-[#140E12]/92 border border-white/20 text-white text-xs font-bold shadow-elevated flex items-center gap-2.5 max-w-[calc(100%-2rem)] text-center pointer-events-none animate-fade-in">
          <span className="truncate">{toastMessage}</span>
        </div>
      )}

      {/* Auto-Resumed Status / Quick Jump Pill */}
      {resumeOfferTime && !isLoading && !error && (
        <div className="player-resume-pill no-drag absolute bottom-28 left-6 z-40 flex items-center gap-2 px-4 py-2 rounded-full cinema-glass border border-brand-orange/40 shadow-elevated max-w-[calc(100%-3rem)] animate-fadeIn">
          {currentTime < 5 ? (
            <button
              type="button"
              onClick={() => {
                userSeekedRef.current = true;
                if (videoRef.current) {
                  videoRef.current.currentTime = resumeOfferTime;
                  setCurrentTime(resumeOfferTime);
                }
                dismissResumeOffer();
                showToast(t.player.resumedFrom.replace('{time}', formatDuration(resumeOfferTime)));
              }}
              className="flex items-center gap-2 text-xs font-extrabold text-white hover:text-brand-orange cursor-pointer truncate"
            >
              <Clock className="w-3.5 h-3.5 text-brand-orange flex-shrink-0" aria-hidden="true" />
              <span className="truncate">{t.player.resumeFrom.replace('{time}', formatDuration(resumeOfferTime))}</span>
            </button>
          ) : (
            <>
              <span className="flex items-center gap-1.5 text-xs font-bold text-white truncate">
                <Clock className="w-3.5 h-3.5 text-brand-orange flex-shrink-0" aria-hidden="true" />
                <span className="truncate">{t.player.resumedFrom.replace('{time}', formatDuration(resumeOfferTime))}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  userSeekedRef.current = true;
                  if (videoRef.current) {
                    videoRef.current.currentTime = 0;
                    setCurrentTime(0);
                  }
                  dismissResumeOffer();
                  showToast(t.player.playingFromStart);
                }}
                className="px-2.5 py-0.5 rounded-full bg-white/[0.12] hover:bg-white/[0.22] text-[11px] font-extrabold text-brand-orange cursor-pointer flex-shrink-0"
              >
                {t.player.fromStart}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={dismissResumeOffer}
            aria-label={t.common.closeNotification}
            className="p-1 rounded-full hover:bg-white/[0.15] text-zinc-400 hover:text-white cursor-pointer flex-shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Subtle Mid-Playback Buffering Indicator */}
      {isBuffering && !isLoading && !error && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
          <div className="w-12 h-12 rounded-full border-[3px] border-white/15 border-t-brand-orange border-r-brand-crimson animate-spin" />
        </div>
      )}

      {/* Embedded Anime / YouTube / Kodik Player (with built-in AdBlock partition) */}
      {currentEmbedUrl && !isLoading && !error ? (
        <div className={`w-full h-full flex ${isMenuTop ? 'flex-col' : 'flex-col-reverse'} bg-[#070507] z-10`}>
          <div className={`h-14 px-4 flex items-center justify-between gap-3 bg-[#0B070A] ${isMenuTop ? 'border-b' : 'border-t'} border-white/[0.08] flex-shrink-0 drag-region`}>
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={handleClose}
                aria-label={t.player.back}
                className="no-drag p-2 rounded-full bg-[#140E12] hover:bg-white/[0.16] border border-white/10 text-white cursor-pointer active:scale-95 flex-shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div className="min-w-0">
                <h2 className="font-display text-sm font-black text-white leading-tight truncate">
                  {playerDisplayTitle || mediaDetails?.title}
                </h2>
                <div className="flex items-center gap-2 text-[11px] text-zinc-400 truncate">
                  {seasonId !== undefined && episodeId !== undefined && (
                    <span className="font-semibold text-brand-orange">
                      {t.details.season} {seasonId}, {t.details.episode} {episodeId}
                    </span>
                  )}
                  {streamData?.sourceName && (
                    <span className="text-zinc-400">· {streamData.sourceName}</span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 no-drag flex-shrink-0">
              {mediaDetails?.translators && mediaDetails.translators.length > 1 && (
                <button
                  type="button"
                  onClick={() => setActiveMenu(activeMenu === 'translator' ? 'none' : 'translator')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer max-w-[180px] ${
                    activeMenu === 'translator'
                      ? 'btn-ember text-white'
                      : 'bg-white/[0.08] hover:bg-white/[0.16] border border-white/10 text-white'
                  }`}
                >
                  <Volume2 className="w-3.5 h-3.5 text-brand-orange flex-shrink-0" />
                  <span className="truncate">
                    {mediaDetails.translators.find((tr) => tr.id === translatorId)?.name || t.player.audio}
                  </span>
                </button>
              )}
              {mediaDetails?.seasons && mediaDetails.seasons.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (activeMenu !== 'episodes') {
                      setEpisodeMenuSeasonId(seasonId ?? mediaDetails.seasons?.[0]?.id);
                    }
                    setActiveMenu(activeMenu === 'episodes' ? 'none' : 'episodes');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
                    activeMenu === 'episodes'
                      ? 'btn-ember text-white'
                      : 'bg-white/[0.08] hover:bg-white/[0.16] border border-white/10 text-white'
                  }`}
                >
                  <ListVideo className="w-3.5 h-3.5 text-brand-orange flex-shrink-0" />
                  <span>{t.player.episodes}</span>
                </button>
              )}
              {nextTarget && (
                <button
                  type="button"
                  onClick={handleNextEpisode}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/10 text-xs font-bold text-white cursor-pointer"
                >
                  <SkipForward className="w-3.5 h-3.5 text-brand-orange" />
                  <span>{nextTarget.isNextSeason ? t.player.nextSeason : t.player.nextEpisode}</span>
                </button>
              )}
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? t.player.exitFullscreen : t.player.enterFullscreen}
                className="p-2 rounded-full bg-[#140E12] hover:bg-white/[0.16] border border-white/10 text-zinc-200 hover:text-white cursor-pointer"
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
              {!isAndroidPlatform() && (
                <button
                  type="button"
                  onClick={handleTogglePin}
                  aria-label={isPinned ? t.player.unpinWindow : t.player.pinWindow}
                  aria-pressed={isPinned}
                  className={`p-2 rounded-full border cursor-pointer ${
                    isPinned
                      ? 'btn-ember border-white/25 text-white'
                      : 'bg-[#140E12] hover:bg-white/[0.16] border-white/10 text-zinc-200 hover:text-white'
                  }`}
                  title={(isPinned ? t.player.unpinWindow : t.player.pinWindow).replace(/\s*\([^)]*\)\s*$/, '')}
                >
                  <Pin className={`w-4 h-4 ${isPinned ? 'fill-current rotate-45' : ''}`} />
                </button>
              )}
              {showDesktopWinControls && (
                <>
                  <span className="w-px h-5 bg-white/15 mx-0.5" aria-hidden="true" />
                  {renderDesktopWindowControls()}
                </>
              )}
            </div>
          </div>

          <div className="flex-1 w-full h-full bg-black relative">
            {activeMenu === 'translator' && mediaDetails?.translators && mediaDetails.translators.length > 0 && (
              <div className={`absolute ${isMenuTop ? 'top-3' : 'bottom-3'} right-3 z-40 w-72 max-h-[70vh] overflow-y-auto rounded-2xl cinema-panel border border-white/15 p-3 shadow-2xl space-y-1.5`}>
                <div className="flex items-center justify-between px-1 pb-1.5 border-b border-white/10">
                  <span className="text-xs font-extrabold text-white">{t.player.audio}</span>
                  <button
                    type="button"
                    onClick={() => setActiveMenu('none')}
                    className="p-1 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {mediaDetails.translators.length > 1 && (
                  <p className="text-[11px] text-zinc-400 px-1 pb-1 leading-snug">
                    {t.player.voiceoverFallbackHint}
                  </p>
                )}
                {mediaDetails.translators.map((tr) => (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() => {
                      handleSwitchTranslator(tr.id);
                      setActiveMenu('none');
                    }}
                    className={`w-full text-left px-3 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center justify-between ${
                      translatorId === tr.id
                        ? 'btn-ember text-white'
                        : 'bg-white/[0.05] hover:bg-white/[0.12] text-zinc-200'
                    }`}
                  >
                    <span className="truncate">{tr.name}</span>
                    {translatorId === tr.id && <Check className="w-3.5 h-3.5 flex-shrink-0" />}
                  </button>
                ))}
              </div>
            )}

            {activeMenu === 'episodes' && mediaDetails?.seasons && mediaDetails.seasons.length > 0 && (
              <div className={`absolute ${isMenuTop ? 'top-3' : 'bottom-3'} right-3 z-40 w-80 max-h-[75vh] overflow-y-auto rounded-2xl cinema-panel border border-white/15 p-3 shadow-2xl space-y-2.5`}>
                <div className="flex items-center justify-between px-1 pb-1.5 border-b border-white/10">
                  <span className="text-xs font-extrabold text-white">{t.player.episodes}</span>
                  <button
                    type="button"
                    onClick={() => setActiveMenu('none')}
                    className="p-1 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {mediaDetails.seasons.length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    {mediaDetails.seasons.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setEpisodeMenuSeasonId(s.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                          (episodeMenuSeasonId ?? seasonId) === s.id
                            ? 'btn-ember text-white'
                            : 'bg-white/[0.06] hover:bg-white/[0.14] text-zinc-300'
                        }`}
                      >
                        {t.details.season} {s.id}
                      </button>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    mediaDetails.seasons.find((s) => s.id === (episodeMenuSeasonId ?? seasonId)) ||
                    mediaDetails.seasons[0]
                  )?.episodes.map((ep) => {
                    const active =
                      (episodeMenuSeasonId ?? seasonId) === seasonId && ep.episodeId === episodeId;
                    return (
                      <button
                        key={ep.episodeId}
                        type="button"
                        onClick={() => {
                          const targetSeason =
                            (episodeMenuSeasonId ?? seasonId) || mediaDetails.seasons![0].id;
                          switchEpisode(targetSeason, ep.episodeId);
                          setActiveMenu('none');
                        }}
                        className={`px-2 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                          active
                            ? 'btn-ember text-white'
                            : 'bg-white/[0.06] hover:bg-white/[0.14] text-zinc-200'
                        }`}
                      >
                        {ep.episodeId}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {isElectronPlatform() ? (
              /* @ts-ignore Electron webview element */
              <webview
                ref={webviewRef}
                key={currentEmbedUrl}
                src={currentEmbedUrl}
                httpreferrer={currentEmbedReferer || 'https://yummyani.me/'}
                partition="persist:cinema-browser"
                useragent={BROWSER_USER_AGENT}
                allowpopups={false as any}
                style={{ width: '100%', height: '100%', display: 'flex', border: 'none' }}
              />
            ) : (
              <iframe
                key={currentEmbedUrl}
                src={currentEmbedUrl}
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                allowFullScreen
                referrerPolicy="origin"
                className="w-full h-full border-0"
              />
            )}
          </div>
        </div>
      ) : (
      /* Video Element */
      <video
        ref={videoRef}
        playsInline
        crossOrigin={isElectronPlatform() ? undefined : 'anonymous'}
        className={`${isPinned ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer touch-none'} ${useNativePipDrag ? 'drag-region ' : ''}${
          videoFit === 'cover'
            ? 'w-full h-full object-cover'
            : videoFit === 'fill'
              ? 'w-full h-full object-fill'
              : videoFit === '16:10'
                ? 'w-[min(100%,calc(100dvh*16/10))] h-[min(100%,calc(100dvw*10/16))] object-cover'
                : videoFit === '21:9'
                  ? 'w-[min(100%,calc(100dvh*21/9))] h-[min(100%,calc(100dvw*9/21))] object-cover'
                  : videoFit === '4:3'
                    ? 'w-[min(100%,calc(100dvh*4/3))] h-[min(100%,calc(100dvw*3/4))] object-cover'
                    : 'w-full h-full object-contain'
        }`}
        onPointerDown={handleVideoPointerDown}
        onContextMenu={(e) => {
          if (isAndroidPlatform()) e.preventDefault();
        }}
        onClick={() => {
          if (performance.now() < suppressTouchCompatUntilRef.current) return;
          if (didDragWindowRef.current) {
            didDragWindowRef.current = false;
            return;
          }
          togglePlay();
        }}
        onTimeUpdate={() => {
          const v = videoRef.current;
          if (!v) return;
          // Skip React re-renders while OSD is hidden to prevent software-compositor frame drops
          if (!showControlsRef.current) return;
          const now = performance.now();
          if (now - lastUiSyncRef.current < 250) return;
          lastUiSyncRef.current = now;
          setCurrentTime(v.currentTime);
          if (v.buffered.length > 0) {
            setBuffered(v.buffered.end(v.buffered.length - 1));
          }
        }}
        onDurationChange={() => {
          const d = videoRef.current?.duration;
          setDuration(typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : 0);
        }}
        onWaiting={() => setIsBuffering(true)}
        onStalled={() => {
          const v = videoRef.current;
          if (v && !v.paused && v.readyState < 3) setIsBuffering(true);
        }}
        onCanPlay={() => setIsBuffering(false)}
        onPlaying={() => {
          setIsPlaying(true);
          setIsBuffering(false);
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => {
          setIsPlaying(false);
          persistProgress();
        }}
        onSeeked={() => persistProgress()}
        onError={() => {
          setIsPlaying(false);
          setIsBuffering(false);
          if (!isOpen || !currentStreamUrl) return;
          failedStreamUrlsRef.current.add(currentStreamUrl);
          const altStream = streamData?.streams?.find((s) => {
            const candidate = s.hls || s.mp4;
            return Boolean(
              candidate &&
                s.quality !== currentQuality &&
                !failedStreamUrlsRef.current.has(candidate)
            );
          });
          if (altStream) {
            showToast(t.player.switchingBackupStream);
            setQuality(altStream.quality, videoRef.current?.currentTime || initialTime);
            return;
          }
          const refreshKey = `${mediaDetails?.id || ''}|${seasonId || 0}|${episodeId || 0}|${translatorId}`;
          if (mediaDetails && autoRefreshKeyRef.current !== refreshKey) {
            autoRefreshKeyRef.current = refreshKey;
            const isShizaOrOkcdn = /shizahd\.pro|okcdn\.ru|vkuser\.net/i.test(currentStreamUrl);
            showToast(t.player.switchingBackupCdn);
            usePlayerStore
              .getState()
              .openPlayer({
                details: mediaDetails,
                translatorId,
                seasonId,
                episodeId,
                startTime: videoRef.current?.currentTime || initialTime,
                silentResume: true,
                forceRefresh: true,
                skipShiza: isShizaOrOkcdn,
              })
              .catch(() => {});
            return;
          }
          usePlayerStore.setState({
            error: t.player.errorPlayback,
          });
        }}
        onEnded={() => {
          setIsPlaying(false);
          if (nextTarget && autoPlayNextEpisode) {
            handleNextEpisode();
          } else {
            persistProgress();
          }
        }}
      >
        {activeSubtitleTrack && (
          <track
            ref={subtitleTrackRef}
            key={activeSubtitleTrack.url}
            kind="subtitles"
            src={activeSubtitleTrack.url}
            srcLang={activeSubtitleTrack.lang}
            label={activeSubtitleTrack.label}
          />
        )}
      </video>
      )}

      {/* Touch Gesture Feedback Overlays (Double-Tap ±N sec, 2x Hold, Horizontal Scrub, Vertical Swipe) */}
      {!currentEmbedUrl && doubleTapFeedback && (
        <div
          key={doubleTapFeedback.pulseId}
          className={`player-gesture-ripple pointer-events-none absolute top-0 bottom-0 w-[44%] z-[25] flex flex-col items-center justify-center gap-1.5 text-white ${
            doubleTapFeedback.side === 'left'
              ? 'left-0 rounded-r-[50%] bg-gradient-to-r from-[#FF124F]/28 via-[#140E12]/55 to-transparent'
              : 'right-0 rounded-l-[50%] bg-gradient-to-l from-[#FF7A00]/28 via-[#140E12]/55 to-transparent'
          }`}
        >
          {doubleTapFeedback.side === 'left' ? (
            <ChevronsLeft className="w-8 h-8 text-brand-orange drop-shadow" aria-hidden="true" />
          ) : (
            <ChevronsRight className="w-8 h-8 text-brand-orange drop-shadow" aria-hidden="true" />
          )}
          <span className="font-mono text-xs font-black tabular-nums drop-shadow">
            {doubleTapFeedback.side === 'left' ? '−' : '+'}
            {doubleTapFeedback.totalSec} {t.player.seekSecondsShort}
          </span>
        </div>
      )}

      {!currentEmbedUrl && isHoldSpeedActive && (
        <div className="pointer-events-none absolute top-8 left-1/2 -translate-x-1/2 z-40 px-4 py-1.5 rounded-full cinema-glass border border-brand-ember/60 text-white text-xs font-extrabold shadow-glow-sm flex items-center gap-2 animate-fade-in">
          <FastForward className="w-3.5 h-3.5 text-brand-orange fill-current" aria-hidden="true" />
          <span>{t.player.speedHold2x}</span>
        </div>
      )}

      {!currentEmbedUrl && scrubPreview && (
        <div className="pointer-events-none absolute top-1/3 left-1/2 -translate-x-1/2 z-40 px-4 py-2.5 rounded-2xl cinema-glass border border-brand-ember/50 text-white shadow-elevated flex flex-col items-center gap-1.5 min-w-[170px] animate-fade-in">
          <div className="flex items-center gap-2 font-mono text-sm font-black tabular-nums">
            <span>{formatDuration(scrubPreview.targetTime)}</span>
            <span className="text-zinc-500">/</span>
            <span className="text-zinc-400 text-xs">{formatDuration(duration)}</span>
          </div>
          <span className="font-mono text-[11px] font-bold text-brand-orange tabular-nums">
            {scrubPreview.deltaSec >= 0 ? '+' : '−'}
            {formatDuration(Math.abs(scrubPreview.deltaSec))}
          </span>
          <div className="w-full h-1 rounded-full bg-white/15 overflow-hidden">
            <div
              className="h-full rounded-full"
              style={{
                width: `${duration > 0 ? Math.min(100, (scrubPreview.targetTime / duration) * 100) : 0}%`,
                background: 'linear-gradient(90deg, #FF124F 0%, #FF7A00 100%)',
              }}
            />
          </div>
        </div>
      )}

      {!currentEmbedUrl && verticalSwipeHint && (
        <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-40 px-4 py-2 rounded-full cinema-glass border border-white/20 text-white text-xs font-bold shadow-elevated flex items-center gap-2">
          {verticalSwipeHint === 'up' ? (
            <>
              <Maximize className="w-4 h-4 text-brand-orange" aria-hidden="true" />
              <span>{t.player.swipeFullscreenHint}</span>
            </>
          ) : (
            <>
              <Minimize className="w-4 h-4 text-brand-orange" aria-hidden="true" />
              <span>{isFullscreen ? t.player.exitFullscreen : t.player.swipeCollapseHint}</span>
            </>
          )}
        </div>
      )}

      {/* Custom subtitle overlay (live preview shown while tuning settings in a silent scene) */}
      {!currentEmbedUrl && ((cueText && activeSubtitleTrack) || activeMenu === 'subtitles') && (
        <div
          className="player-subtitle-overlay absolute inset-x-0 z-[15] flex justify-center px-[6%] pointer-events-none transition-[bottom] duration-200"
          style={{ bottom: `min(85%, calc(${subStyle.position}% + ${showControls ? 76 : 0}px))` }}
          aria-live="off"
        >
          <span
            className="whitespace-pre-line text-center rounded-lg px-[0.6em] py-[0.2em] leading-[1.38] font-sans"
            style={{
              fontSize: `calc(clamp(14px, 4.4cqh, 46px) * ${subStyle.size / 100})`,
              fontWeight: subStyle.bold ? 700 : 500,
              color: subStyle.color,
              backgroundColor: `rgba(7, 5, 7, ${subStyle.background})`,
              textShadow: '0 2px 6px rgba(0, 0, 0, 0.95), 0 0 2px rgba(0, 0, 0, 0.9)',
              boxDecorationBreak: 'clone',
              WebkitBoxDecorationBreak: 'clone',
            }}
          >
            {cueText && activeSubtitleTrack ? cueText : t.player.subtitlePreview}
          </span>
        </div>
      )}

      {/* Cinema Loading Overlay */}
      {isLoading && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#070507] z-20 pointer-events-none" role="status" aria-live="polite">
          <div className="relative w-20 h-20 mb-5 flex items-center justify-center">
            <div className="absolute inset-0 rounded-full border-[3px] border-brand-crimson/20 border-t-brand-orange border-r-brand-crimson animate-spin" />
            <img src={appLogo} alt="" className="w-12 h-12 rounded-full object-cover shadow-glow" />
          </div>
          <span className="font-display text-white text-sm font-black tracking-wide">{t.player.loading}</span>
          <span className="text-zinc-500 text-xs mt-1.5">
            {isSearchingMirrors
              ? t.settings.findingOnlineMirrors
              : t.player.searchingStream}
          </span>
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="no-drag absolute inset-0 flex flex-col items-center bg-[#070507]/96 p-4 sm:p-6 z-40 overflow-y-auto">
          <div className="my-auto w-full flex flex-col items-center">
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-3xl bg-brand-crimson/15 border border-brand-ember/40 flex items-center justify-center text-brand-orange mb-3 sm:mb-4 shadow-glow-sm flex-shrink-0">
            <AlertCircle className="w-8 h-8 sm:w-9 sm:h-9" />
          </div>
          <h3 className="font-display text-base sm:text-xl font-black text-white mb-1.5 sm:mb-2 text-center">{t.player.playbackFailed}</h3>
          <p className="text-xs sm:text-sm text-zinc-400 max-w-md text-center mb-4 sm:mb-6 leading-relaxed">{error}</p>

          {(streamData?.trailerUrl || usePlayerStore.getState().trailerUrl) && (
            <div className="mb-6">
              <button
                type="button"
                onClick={() => {
                  const tr = streamData?.trailerUrl || usePlayerStore.getState().trailerUrl;
                  if (tr && window.api?.openExternalUrl) {
                    window.api.openExternalUrl(tr);
                  }
                }}
                className="flex items-center gap-2 px-6 py-3 rounded-full btn-ember text-white font-display font-black text-xs uppercase tracking-wider cursor-pointer active:scale-95"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>{t.player.watchOfficialTrailer}</span>
              </button>
            </div>
          )}

          {mediaDetails?.translators && mediaDetails.translators.length > 1 && (
            <div className="w-full max-w-2xl mb-5 space-y-2" aria-label={t.player.selectVoiceover}>
              <span className="block w-full text-center text-xs font-bold text-zinc-400 uppercase tracking-wider">
                {t.player.tryAnotherVoiceover.replace('{count}', String(mediaDetails.translators.length))}
              </span>
              <p className="text-[11px] text-zinc-400 text-center max-w-md mx-auto leading-relaxed">
                {t.player.voiceoverFallbackHint}
              </p>
              <HorizontalSlider
                ariaLabel={t.player.selectVoiceover}
                compact
                itemCount={mediaDetails.translators.length}
                trackClassName="flex items-center gap-2"
              >
                {mediaDetails.translators.map((tr) => (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() => handleSwitchTranslator(tr.id)}
                    aria-pressed={translatorId === tr.id}
                    className={`flex-shrink-0 whitespace-nowrap px-3.5 py-2 rounded-full text-xs font-bold cursor-pointer ${
                      translatorId === tr.id
                        ? 'btn-ember text-white'
                        : 'bg-white/[0.08] text-zinc-200 hover:bg-white/[0.16] border border-white/10'
                    }`}
                  >
                    {tr.name}
                  </button>
                ))}
              </HorizontalSlider>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {typeof window.api?.verifyMirror === 'function' &&
              (() => {
                const errLower = (error || '').toLowerCase();
                const needsVerifyHighlight = Boolean(
                  errLower &&
                    (errLower.includes('не бот') ||
                      errLower.includes('not a bot') ||
                      errLower.includes('сесси') ||
                      errLower.includes('сесі') ||
                      errLower.includes('session') ||
                      errLower.includes('проверку') ||
                      errLower.includes('перевірку') ||
                      errLower.includes('verification') ||
                      errLower.includes('лимит ожидания') ||
                      errLower.includes('ліміт очікування') ||
                      errLower.includes('timed out') ||
                      errLower.includes('недоступен') ||
                      errLower.includes('недоступний') ||
                      errLower.includes('unavailable'))
                );
                return (
                  <button
                    type="button"
                    disabled={isVerifying}
                    onClick={async () => {
                      setIsVerifying(true);
                      try {
                        await useSettingsStore.getState().verifyMirror(mediaDetails?.url || undefined);
                        await retryPlayback();
                      } catch (_) {
                      } finally {
                        setIsVerifying(false);
                      }
                    }}
                    className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-extrabold cursor-pointer ${
                      isVerifying
                        ? 'bg-amber-500/50 text-black/60 cursor-not-allowed'
                        : needsVerifyHighlight
                        ? 'bg-amber-400 text-black hover:bg-amber-300 shadow-glow active:scale-95'
                        : 'bg-white/[0.08] text-white hover:bg-white/[0.16] border border-white/10'
                    }`}
                  >
                    <ShieldCheck className={`w-4 h-4 ${isVerifying ? 'animate-spin' : ''}`} />
                    <span>{isVerifying ? t.player.verifying : t.player.passVerification}</span>
                  </button>
                );
              })()}
            <button
              type="button"
              onClick={retryPlayback}
              className="flex items-center gap-2 px-5 py-2.5 rounded-full btn-ember text-white text-xs font-extrabold cursor-pointer active:scale-95"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{t.player.retry}</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                showToast(t.player.searchingMirrorsToast);
                await useSettingsStore.getState().findOnlineMirrors();
                retryPlayback();
              }}
              className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-white/[0.08] text-white text-xs font-bold hover:bg-white/[0.16] border border-white/10 cursor-pointer"
            >
              {isSearchingMirrors ? (
                <span className="w-4 h-4 rounded-full border-2 border-brand-orange/30 border-t-brand-orange animate-spin" aria-hidden="true" />
              ) : (
                <Globe className="w-4 h-4 text-brand-orange" />
              )}
              <span>{t.player.mirrorsOnline}</span>
            </button>
            <button
              type="button"
              onClick={handleOpenSettings}
              className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-white/[0.08] text-white text-xs font-bold hover:bg-white/[0.16] border border-white/10 cursor-pointer"
            >
              <Settings className="w-4 h-4" />
              <span>{t.nav.settings}</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="px-5 py-2.5 rounded-full bg-white/[0.08] text-white text-xs font-bold hover:bg-white/[0.16] border border-white/10 cursor-pointer"
            >
              {t.player.back}
            </button>
          </div>
          </div>
        </div>
      )}

      {/* Cinema OSD Controls Overlay (visibility:hidden when faded out prevents software compositor overdraw) */}
      {!currentEmbedUrl && (
      <div
        className={`player-osd absolute inset-0 z-30 flex ${isMenuTop ? 'flex-col-reverse' : 'flex-col'} justify-between p-6 pointer-events-none transition-[opacity,visibility] duration-300 ${
          showControls && !error ? 'opacity-100 visible' : 'opacity-0 invisible'
        }`}
      >
        {/* Top Floating Glass Bar */}
        <div className={`player-top-bar relative flex items-center justify-between gap-2 pointer-events-auto ${isMenuTop ? 'bg-gradient-to-t from-[#070507]/90 via-[#070507]/50 to-transparent p-5 -m-6 mt-0' : 'bg-gradient-to-b from-[#070507]/90 via-[#070507]/50 to-transparent p-5 -m-6 mb-0'} drag-region`}>
          {isPinned && (
            <div
              className="player-drag-grip absolute top-1.5 left-1/2 -translate-x-1/2 w-10 h-1 rounded-full bg-white/35 pointer-events-none"
              aria-hidden="true"
            />
          )}
          <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={handleClose}
              aria-label={t.player.back}
              className="player-ctrl-btn no-drag p-2.5 rounded-full bg-[#140E12]/85 hover:bg-white/[0.2] border border-white/10 text-white cursor-pointer active:scale-95 flex-shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="player-title font-display text-base font-black text-white leading-tight truncate">
                {playerDisplayTitle || mediaDetails?.title}
              </h2>
              <div className="player-subtitle-meta flex items-center gap-2 text-xs text-zinc-300 mt-0.5 min-w-0">
                {seasonId !== undefined && episodeId !== undefined && (
                  <span className="font-semibold text-brand-orange flex-shrink-0">
                    {t.details.season} {seasonId}, {t.details.episode} {episodeId}
                  </span>
                )}
                {activeTranslator && (
                  <>
                    {seasonId !== undefined && <span className="text-zinc-500">·</span>}
                    <span className="text-zinc-300 truncate">{activeTranslator.name}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Top Bar Quick Actions */}
          <div className="player-controls-group flex items-center gap-2 no-drag flex-shrink-0">
            {isPinned && (
              <>
                <div
                  className="player-move-pill flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.1] text-zinc-200 text-xs font-semibold select-none cursor-grab active:cursor-grabbing border border-white/15 drag-region"
                  title={t.player.pinnedDragTip}
                >
                  <Move className="w-3.5 h-3.5 text-brand-gold" />
                  <span className="player-btn-label-md text-[11px] font-bold">{t.player.moveWindow}</span>
                </div>

                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowScaleMenu((prev) => !prev)}
                    className="player-pill-btn flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#140E12]/85 hover:bg-white/[0.2] text-zinc-200 hover:text-white text-[11px] font-bold border border-white/15 cursor-pointer"
                    title={t.player.pinnedPresets}
                  >
                    <Scaling className="w-3.5 h-3.5 text-brand-orange" />
                    <span className="player-btn-label-md">{t.player.pinnedPresets}</span>
                  </button>

                  {showScaleMenu && (
                    <div className={`player-scale-popup no-drag pointer-events-auto absolute right-0 ${isMenuTop ? 'bottom-full mb-2' : 'top-full mt-2'} w-44 rounded-2xl cinema-glass p-1.5 shadow-elevated z-50 animate-fadeIn space-y-1`}>
                      <div className="px-2.5 py-1 text-[10px] font-extrabold text-zinc-400 uppercase tracking-wider">
                        {t.player.pinnedPresets}
                      </div>
                      {[
                        { w: 480, h: 270, label: t.player.sizeCompact, tag: '16:9 S' },
                        { w: 720, h: 405, label: t.player.sizeMedium, tag: '16:9 M' },
                        { w: 800, h: 500, label: '800×500', tag: '16:10 M' },
                        { w: 960, h: 540, label: t.player.sizeLarge, tag: '16:9 L' },
                        { w: 1280, h: 800, label: '1280×800', tag: '16:10' },
                        { w: 1280, h: 720, label: t.player.sizeStandard, tag: 'HD' },
                      ].map((p) => (
                        <button
                          key={p.tag}
                          type="button"
                          onClick={() => handleResizePreset(p.w, p.h)}
                          className="w-full text-left px-3 py-1.5 rounded-xl text-xs font-bold text-zinc-200 hover:bg-brand-crimson/25 hover:text-white flex items-center justify-between cursor-pointer"
                        >
                          <span>{p.label}</span>
                          <span className="text-[10px] text-zinc-400 font-mono">{p.tag}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            <button
              type="button"
              onClick={toggleUiLock}
              aria-label={t.player.hideUi}
              className="player-hide-ui-btn player-ctrl-btn p-2.5 rounded-full bg-[#140E12]/85 hover:bg-white/[0.2] border border-white/10 text-zinc-200 hover:text-white cursor-pointer"
              title={`${t.player.hideUi.replace(/\s*\([^)]*\)\s*$/, '')} (${formatShortcutLabel(hotkeys.toggleUi)})`}
            >
              <EyeOff className="w-4 h-4" />
            </button>

            {!isAndroidPlatform() && (
              <button
                type="button"
                onClick={handleTogglePin}
                aria-label={isPinned ? t.player.unpinWindow : t.player.pinWindow}
                aria-pressed={isPinned}
                className={`player-ctrl-btn p-2.5 rounded-full border cursor-pointer ${
                  isPinned
                    ? 'btn-ember border-white/25 text-white'
                    : 'bg-[#140E12]/85 hover:bg-white/[0.2] border-white/10 text-zinc-200 hover:text-white'
                }`}
                title={`${(isPinned ? t.player.unpinWindow : t.player.pinWindow).replace(/\s*\([^)]*\)\s*$/, '')} (${formatShortcutLabel(hotkeys.togglePin)})`}
              >
                <Pin className={`w-4 h-4 ${isPinned ? 'fill-current rotate-45' : ''}`} />
              </button>
            )}

            {showDesktopWinControls && (
              <>
                <span className="w-px h-5 bg-white/15 mx-0.5" aria-hidden="true" />
                {renderDesktopWindowControls()}
              </>
            )}
          </div>
        </div>

        {/* Center Glossy 3D Play Squircle (when paused) */}
        {!isPlaying && !isLoading && !error && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label={t.player.play}
            className="player-center-play no-drag self-center pointer-events-auto play-squircle text-white flex items-center justify-center cursor-pointer hover:scale-110 active:scale-95 transition-transform"
          >
            <Play className="fill-white ml-1" aria-hidden="true" />
          </button>
        )}

        {/* Bottom Cinema Controls Dock */}
        <div className={`player-bottom-dock no-drag pointer-events-auto ${isMenuTop ? 'bg-gradient-to-b from-[#070507]/95 via-[#070507]/65 to-transparent px-6 pt-5 pb-10 -m-6 mb-0' : 'bg-gradient-to-t from-[#070507]/95 via-[#070507]/65 to-transparent px-6 pb-5 pt-10 -m-6 mt-0'} flex flex-col gap-3`}>
          {/* Ember Gradient Seekbar */}
          <div className="player-seek-bar relative group w-full flex items-center py-2.5 min-h-[36px]">
            {seekbarDragTime !== null && (
              <div
                className={`pointer-events-none absolute ${isMenuTop ? 'top-9' : '-top-9'} -translate-x-1/2 px-2.5 py-1 rounded-lg bg-[#140E12]/95 border border-brand-ember/60 text-white font-mono text-[11px] font-black tabular-nums shadow-elevated whitespace-nowrap z-20`}
                style={{ left: `clamp(2.5rem, ${progressPercent}%, calc(100% - 2.5rem))` }}
              >
                {formatDuration(seekbarDragTime)}
              </div>
            )}
            <div
              className={`relative w-full ${
                seekbarDragTime !== null ? 'h-2.5' : 'h-1.5 group-hover:h-2'
              } bg-white/20 rounded-full overflow-hidden cursor-pointer transition-[height]`}
            >
              <div
                className="absolute top-0 left-0 bottom-0 bg-white/30"
                style={{ width: `${bufferedPercent}%` }}
              />
              <div
                className="absolute top-0 left-0 bottom-0 rounded-full"
                style={{
                  width: `${progressPercent}%`,
                  background: 'linear-gradient(90deg, #FF124F 0%, #FF4D1A 55%, #FF8400 100%)',
                }}
              />
            </div>
            {/* Glowing Scrubber Thumb */}
            <div
              className={`player-seek-thumb absolute rounded-full pointer-events-none transform -translate-x-1/2 transition-transform ${
                seekbarDragTime !== null
                  ? 'w-4 h-4 bg-[#FF333D] ring-2 ring-white scale-125 shadow-[0_0_16px_rgba(255,51,61,0.95)]'
                  : 'w-3.5 h-3.5 bg-white shadow-[0_0_12px_rgba(255,122,0,0.95)] scale-0 group-hover:scale-100'
              }`}
              style={{ left: `${progressPercent}%` }}
            />
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.1}
              value={displayedTime}
              onPointerDown={(e) => {
                const v = parseFloat(e.currentTarget.value);
                setSeekbarDragTime(Number.isFinite(v) ? v : currentTime);
              }}
              onPointerUp={(e) => {
                const target = parseFloat(e.currentTarget.value);
                setSeekbarDragTime(null);
                if (Number.isFinite(target) && videoRef.current) {
                  userSeekedRef.current = true;
                  dismissResumeOffer();
                  videoRef.current.currentTime = target;
                  setCurrentTime(target);
                }
              }}
              onPointerCancel={(e) => {
                const target = parseFloat(e.currentTarget.value);
                setSeekbarDragTime(null);
                if (Number.isFinite(target) && videoRef.current) {
                  videoRef.current.currentTime = target;
                  setCurrentTime(target);
                }
              }}
              onChange={handleSeek}
              aria-label={t.player.seekBar}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer touch-none"
            />
          </div>

          {/* Action Row */}
          <div className="player-action-row flex items-center justify-between text-white gap-3 min-w-0">
            {/* Left Transport Controls */}
            <div className="player-controls-group flex items-center gap-2 min-w-0 flex-shrink">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? t.player.pause : t.player.play}
                title={`${isPlaying ? t.player.pause : t.player.play} (${formatShortcutLabel(hotkeys.playPause)})`}
                className="player-ctrl-btn p-2.5 rounded-full bg-white/[0.1] hover:bg-white/[0.2] text-white cursor-pointer flex-shrink-0"
              >
                {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 fill-white" />}
              </button>

              <button
                type="button"
                onClick={() => seekDelta(-seekStepSec)}
                aria-label={t.player.seekBackwardSec.replace('{sec}', String(seekStepSec))}
                className="player-skip-btn player-ctrl-btn p-2 rounded-full hover:bg-white/[0.12] text-zinc-200 hover:text-white cursor-pointer flex-shrink-0"
                title={`${t.player.seekBackwardSec.replace('{sec}', String(seekStepSec))} (${formatShortcutLabel(hotkeys.seekBackward)})`}
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => seekDelta(seekStepSec)}
                aria-label={t.player.seekForwardSec.replace('{sec}', String(seekStepSec))}
                className="player-skip-btn player-ctrl-btn p-2 rounded-full hover:bg-white/[0.12] text-zinc-200 hover:text-white cursor-pointer flex-shrink-0"
                title={`${t.player.seekForwardSec.replace('{sec}', String(seekStepSec))} (${formatShortcutLabel(hotkeys.seekForward)})`}
              >
                <RotateCw className="w-4 h-4" />
              </button>

              {nextTarget && (
                <button
                  type="button"
                  onClick={handleNextEpisode}
                  aria-label={nextTarget.isNextSeason ? t.player.nextSeason : t.player.nextEpisode}
                  className="player-next-btn player-ctrl-btn p-2 rounded-full hover:bg-white/[0.12] text-zinc-200 hover:text-white cursor-pointer flex-shrink-0"
                  title={nextTarget.isNextSeason ? t.player.nextSeason : t.player.nextEpisode}
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              )}

              {/* Volume Control */}
              <div
                className="flex items-center gap-2 group relative py-1 ml-0.5 flex-shrink-0"
                onWheel={handleVolumeWheel}
                title={t.player.volumeTooltip.replace('{percent}', String(effectivePercent))}
              >
                <button
                  type="button"
                  onClick={toggleMute}
                  className="player-ctrl-btn p-2 rounded-full hover:bg-white/[0.12] text-zinc-200 hover:text-white cursor-pointer"
                  title={`${isMuted || volume === 0 ? t.player.unmuteAudio : t.player.muteAudio} (${formatShortcutLabel(hotkeys.mute)})`}
                  aria-label={t.player.muteToggle}
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-5 h-5 text-brand-crimson" />
                  ) : volume < 0.5 ? (
                    <Volume1 className="w-5 h-5" />
                  ) : (
                    <Volume2 className="w-5 h-5" />
                  )}
                </button>

                <div className="player-vol-track flex items-center w-24 h-6">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={effectivePercent}
                    onChange={(e) => handleVolumeChange(Number(e.target.value) / 100)}
                    aria-label={t.player.volumeControl}
                    aria-valuetext={`${effectivePercent}%`}
                    style={
                      {
                        '--attr-min': 0,
                        '--attr-max': 100,
                        '--control-value': effectivePercent,
                      } as React.CSSProperties
                    }
                    className="ember-range"
                  />
                </div>

                <span className="player-vol-pct text-[11px] font-bold text-zinc-300 w-8 select-none tabular-nums font-mono">
                  {effectivePercent}%
                </span>
              </div>

              {/* Wi-Fi Audio Transfer (PC <-> Android) */}
              {!currentEmbedUrl && (
                <button
                  type="button"
                  onClick={async () => {
                    if (isAudioSending) {
                      await stopAudioTransfer();
                      showToast(t.audioBridge.stopTransfer, 2200);
                      return;
                    }
                    const res = await startTransferFromVideo(videoRef.current, playerDisplayTitle || mediaDetails?.title);
                    if (res.ok) {
                      showToast(
                        t.audioBridge.sendingToPeer.replace('{peer}', audioPeerName || (isElectronPlatform() ? 'Android' : 'PC')),
                        3000
                      );
                    } else if (res.error === 'not_configured') {
                      showToast(t.audioBridge.notConfigured, 4200);
                    } else {
                      showToast(t.audioBridge.peerOffline, 4200);
                    }
                  }}
                  title={
                    isAudioSending
                      ? t.audioBridge.stopTransfer
                      : isElectronPlatform()
                        ? t.audioBridge.sendToAndroid
                        : t.audioBridge.sendToPc
                  }
                  aria-label={t.audioBridge.playerBtnTitle}
                  className={`player-ctrl-btn relative p-2 rounded-full transition-colors cursor-pointer ${
                    isAudioSending
                      ? 'btn-ember text-white shadow-md'
                      : isAudioPeerOnline
                        ? 'hover:bg-white/[0.12] text-emerald-400 hover:text-emerald-300'
                        : 'hover:bg-white/[0.12] text-zinc-400 hover:text-white'
                  }`}
                >
                  <Headphones className={`w-4 h-4 ${isAudioSending ? 'animate-pulse' : ''}`} />
                  {isAudioPeerOnline && !isAudioSending && (
                    <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]" />
                  )}
                </button>
              )}

              <span className="player-time text-xs font-mono font-semibold text-zinc-300 tabular-nums ml-1 whitespace-nowrap truncate">
                {formatDuration(displayedTime)}
                <span className="player-time-total">
                  {' '}
                  <span className="text-zinc-500">/</span> {formatDuration(duration)}
                </span>
              </span>
            </div>

            {/* Right Cinema Controls */}
            <div className="player-controls-group flex items-center gap-2 relative flex-shrink-0">
              {mediaDetails?.seasons && mediaDetails.seasons.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveMenu(activeMenu === 'episodes' ? 'none' : 'episodes')}
                  aria-label={t.player.episodes}
                  title={t.player.episodes}
                  className={`player-episodes-btn player-pill-btn flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold border cursor-pointer ${
                    activeMenu === 'episodes'
                      ? 'btn-ember border-white/25 text-white'
                      : 'bg-white/[0.08] border-white/15 text-zinc-200 hover:text-white hover:bg-white/[0.15]'
                  }`}
                >
                  <Tv className="w-3.5 h-3.5 flex-shrink-0" />
                  <span className="player-btn-label-md">{t.player.episodes}</span>
                </button>
              )}

              {mediaDetails?.translators && mediaDetails.translators.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveMenu(activeMenu === 'translator' ? 'none' : 'translator')}
                  aria-label={activeTranslator ? activeTranslator.name : t.player.audio}
                  title={activeTranslator ? activeTranslator.name : t.player.audio}
                  className={`player-translator-btn player-pill-btn flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold border cursor-pointer ${
                    activeMenu === 'translator'
                      ? 'btn-ember border-white/25 text-white'
                      : 'bg-white/[0.08] border-white/15 text-zinc-200 hover:text-white hover:bg-white/[0.15]'
                  }`}
                >
                  <Sliders className="w-3.5 h-3.5 text-brand-orange flex-shrink-0" />
                  <span className="player-translator-label max-w-[145px] truncate">
                    {activeTranslator ? activeTranslator.name : t.player.audio}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveMenu(activeMenu === 'subtitles' ? 'none' : 'subtitles')}
                aria-label={t.player.subtitles}
                className={`player-subtitles-btn player-ctrl-btn p-2 rounded-full hover:bg-white/[0.15] cursor-pointer ${
                  activeSubtitleTrack || isLoadingSubtitle ? 'text-brand-orange' : 'text-zinc-200'
                }`}
                title={t.player.subtitles}
              >
                <Subtitles className={`w-4 h-4 ${isLoadingSubtitle ? 'animate-pulse' : ''}`} />
              </button>

              <button
                type="button"
                onClick={() => setActiveMenu(activeMenu === 'quality' ? 'none' : 'quality')}
                className="player-quality-btn player-pill-btn px-3 py-1.5 rounded-full logo-pill text-xs font-display font-black text-white hover:border-brand-orange/60 cursor-pointer whitespace-nowrap"
              >
                {getQualityBadge(currentQuality) ? `${getQualityBadge(currentQuality)} · ${currentQuality}` : currentQuality}
              </button>

              <button
                type="button"
                onClick={() => setActiveMenu(activeMenu === 'speed' ? 'none' : 'speed')}
                aria-label={t.player.speed}
                title={t.player.speed}
                className={`player-speed-btn player-pill-btn inline-flex items-center justify-center px-2.5 py-1.5 rounded-full text-xs font-mono font-bold whitespace-nowrap cursor-pointer ${
                  activeMenu === 'speed' || playbackSpeed !== 1.0
                    ? 'btn-ember text-white'
                    : 'hover:bg-white/[0.12] text-zinc-200 hover:text-white'
                }`}
              >
                {playbackSpeed}x
              </button>

              <button
                type="button"
                onClick={cycleVideoFit}
                className="player-scale-btn px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-bold text-zinc-200 hover:text-white border border-white/15 cursor-pointer whitespace-nowrap"
                title={`${t.player.scale.replace(/\s*\([^)]*\)\s*$/, '')} (${formatShortcutLabel(hotkeys.cycleScale)})`}
              >
                {videoFit === 'contain' ? '16:9' : videoFit === 'cover' ? t.player.fitCoverShort : videoFit === 'fill' ? t.player.fitFillShort : videoFit}
              </button>

              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={t.player.fullscreen}
                className="player-ctrl-btn p-2 rounded-full hover:bg-white/[0.15] text-zinc-200 hover:text-white cursor-pointer"
                title={`${t.player.fullscreen} (${formatShortcutLabel(hotkeys.fullscreen)})`}
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>

        {/* Quality Menu Popup */}
        {activeMenu === 'quality' && streamData?.streams && (
          <div className={`player-popup no-drag absolute ${isMenuTop ? 'top-24' : 'bottom-24'} right-6 cinema-glass rounded-2xl p-2 shadow-elevated pointer-events-auto min-w-[155px] space-y-1`}>
            <div className="text-[10px] uppercase font-extrabold tracking-wider text-zinc-400 px-2.5 py-1">
              {t.player.quality}
            </div>
            {streamData.streams.map((s) => (
              <button
                key={s.quality}
                type="button"
                onClick={() => handleSelectQuality(s.quality, s.hls || s.mp4)}
                className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                  currentQuality === s.quality
                    ? 'btn-ember text-white'
                    : 'text-zinc-200 hover:bg-white/[0.1] hover:text-white'
                }`}
              >
                <span>{s.quality}</span>
                <span className="flex items-center gap-1">
                  {getQualityBadge(s.quality) && (
                    <span className="text-[9px] bg-brand-amber/20 text-brand-amber border border-brand-amber/30 px-1.5 py-0.5 rounded-full font-black">
                      {getQualityBadge(s.quality)}
                    </span>
                  )}
                  {s.isPremium && <span className="text-[9px] bg-brand-gold/20 text-brand-gold px-1.5 py-0.5 rounded-full">PRO</span>}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Speed Menu Popup */}
        {activeMenu === 'speed' && (
          <div className={`player-popup no-drag absolute ${isMenuTop ? 'top-24' : 'bottom-24'} right-6 cinema-glass rounded-2xl p-2 shadow-elevated pointer-events-auto min-w-[140px] max-h-[calc(100%-6rem)] overflow-y-auto overscroll-contain space-y-1`}>
            <div className="text-[10px] uppercase font-extrabold tracking-wider text-zinc-400 px-2.5 py-1">
              {t.player.speed}
            </div>
            {[0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0].map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => {
                  setPlaybackSpeed(spd);
                  if (videoRef.current) videoRef.current.playbackRate = videoRef.current.defaultPlaybackRate = spd;
                  setActiveMenu('none');
                  showToast(`${t.player.speed}: ${spd}x`);
                }}
                className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                  playbackSpeed === spd
                    ? 'btn-ember text-white'
                    : 'text-zinc-200 hover:bg-white/[0.1] hover:text-white'
                }`}
              >
                {spd}x {spd === 1.0 ? `(${t.player.speedNormal})` : ''}
              </button>
            ))}
          </div>
        )}

        {/* Subtitles Menu Popup (universal RU/UK/EN on any voiceover + extra embedded tracks) */}
        {activeMenu === 'subtitles' && (
          <div className={`player-popup no-drag absolute ${isMenuTop ? 'top-24' : 'bottom-24'} right-6 cinema-glass rounded-2xl p-2 shadow-elevated pointer-events-auto w-[250px] max-h-[calc(100%-8rem)] overflow-y-auto overscroll-contain space-y-1`}>
            <div className="text-[10px] uppercase font-extrabold tracking-wider text-zinc-400 px-2.5 py-1 flex items-center justify-between gap-2">
              <span>{t.player.subtitles}</span>
              {isLoadingSubtitle && (
                <span className="w-3 h-3 rounded-full border-2 border-brand-orange/30 border-t-brand-orange animate-spin" aria-hidden="true" />
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setSubtitle('off');
                setActiveMenu('none');
              }}
              className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                currentSubtitle === 'off'
                  ? 'btn-ember text-white'
                  : 'text-zinc-200 hover:bg-white/[0.1] hover:text-white'
              }`}
            >
              {t.player.subtitlesOff}
            </button>
            {(
              [
                { code: 'ru', label: 'Русский (RU)' },
                { code: 'uk', label: 'Українська (UK)' },
                { code: 'en', label: 'English (EN)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => {
                  setSubtitle(opt.code);
                  setActiveMenu('none');
                }}
                className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                  currentSubtitle === opt.code
                    ? 'btn-ember text-white'
                    : 'text-zinc-200 hover:bg-white/[0.1] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
            {(streamData?.subtitles || [])
              .filter((sub) => !matchSubtitleLanguageCode(sub.language))
              .map((sub, i) => (
                <button
                  key={`extra-${i}`}
                  type="button"
                  onClick={() => {
                    setSubtitle(sub.language);
                    setActiveMenu('none');
                  }}
                  className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    currentSubtitle === sub.language
                      ? 'btn-ember text-white'
                      : 'text-zinc-200 hover:bg-white/[0.1] hover:text-white'
                  }`}
                >
                  {sub.language}
                </button>
              ))}
            {/* Fine subtitle tuning: size, position, color, background, weight, sync delay */}
            <div
              className="border-t border-white/10 mt-1.5 pt-2 px-2 space-y-2 text-[11px] text-zinc-300"
              onKeyDown={(e) => e.key.startsWith('Arrow') && e.stopPropagation()} // arrows tune the focused slider instead of seeking
            >
              <div className="flex items-center justify-between text-[10px] uppercase font-extrabold tracking-wider text-zinc-400">
                <span>{t.player.subtitleSettings}</span>
                <button
                  type="button"
                  onClick={() => updateSubStyle({ ...DEFAULT_SUBTITLE_STYLE })}
                  className="normal-case tracking-normal font-bold text-zinc-400 hover:text-white cursor-pointer"
                >
                  {t.player.subtitleReset}
                </button>
              </div>
              {(
                [
                  { key: 'size', label: t.player.subtitleSize, min: 50, max: 200, step: 5, fmt: (v: number) => `${v}%` },
                  { key: 'position', label: t.player.subtitlePosition, min: 0, max: 60, step: 1, fmt: (v: number) => `${v}%` },
                  { key: 'background', label: t.player.subtitleBackground, min: 0, max: 1, step: 0.05, fmt: (v: number) => `${Math.round(v * 100)}%` },
                  { key: 'delay', label: t.player.subtitleDelay, min: -10, max: 10, step: 0.1, fmt: (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}s` },
                ] as const
              ).map((row) => (
                <label key={row.key} className="block space-y-0.5">
                  <span className="flex justify-between font-bold">
                    <span>{row.label}</span>
                    <span className="font-mono tabular-nums text-zinc-400">{row.fmt(subStyle[row.key])}</span>
                  </span>
                  <input
                    type="range"
                    min={row.min}
                    max={row.max}
                    step={row.step}
                    value={subStyle[row.key]}
                    onChange={(e) => updateSubStyle({ [row.key]: Number(e.target.value) })}
                    className="w-full accent-[#FF333D] cursor-pointer"
                  />
                </label>
              ))}
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">{t.player.subtitleColor}</span>
                <div className="flex gap-1.5">
                  {['#FFFFFF', '#FFE14D', '#FFB830', '#7CF7C8', '#8FD3FF'].map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={color}
                      aria-pressed={subStyle.color === color}
                      onClick={() => updateSubStyle({ color })}
                      className={`w-4 h-4 rounded-full border cursor-pointer ${
                        subStyle.color === color ? 'border-white ring-2 ring-brand-orange' : 'border-white/30'
                      }`}
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>
              </div>
              <label className="flex items-center justify-between gap-2 font-bold cursor-pointer">
                <span>{t.player.subtitleBold}</span>
                <input
                  type="checkbox"
                  checked={subStyle.bold}
                  onChange={(e) => updateSubStyle({ bold: e.target.checked })}
                  className="accent-[#FF333D] cursor-pointer"
                />
              </label>
            </div>
          </div>
        )}

        {/* Translator Menu Popup (searchable list for 20+ anime dubs) */}
        {activeMenu === 'translator' && mediaDetails?.translators && (() => {
          const q = translatorMenuQuery.trim().toLowerCase();
          const filtered = q
            ? mediaDetails.translators.filter((tr) => tr.name.toLowerCase().includes(q))
            : mediaDetails.translators;
          return (
            <div
              className={`player-popup no-drag absolute ${isMenuTop ? 'top-24' : 'bottom-24'} right-6 cinema-glass rounded-2xl p-3 shadow-elevated pointer-events-auto w-[min(340px,calc(100%-1.5rem))] space-y-2`}
              onKeyDown={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between text-[10px] uppercase font-extrabold tracking-wider text-zinc-400 px-1">
                <span>{t.player.selectVoiceover}</span>
                <span className="font-mono text-zinc-400 tabular-nums">{mediaDetails.translators.length}</span>
              </div>
              {mediaDetails.translators.length > 1 && (
                <p className="text-[11px] text-zinc-400 px-1 leading-snug">
                  {t.player.voiceoverFallbackHint}
                </p>
              )}
              {mediaDetails.translators.length > 6 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                  <input
                    type="text"
                    value={translatorMenuQuery}
                    onChange={(e) => setTranslatorMenuQuery(e.target.value)}
                    placeholder={t.details.searchVoiceoverPlaceholder}
                    aria-label={t.details.searchVoiceoverLabel}
                    className="w-full pl-8 pr-7 py-1.5 rounded-xl bg-white/[0.06] border border-white/[0.12] focus:border-brand-orange/60 text-xs text-white placeholder:text-zinc-500"
                  />
                  {translatorMenuQuery && (
                    <button
                      type="button"
                      onClick={() => setTranslatorMenuQuery('')}
                      aria-label={t.common.clearSearch}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
              <div className="max-h-64 overflow-y-auto overscroll-contain space-y-1 pr-0.5">
                {filtered.map((tr) => {
                  const isActive = translatorId === tr.id;
                  return (
                    <button
                      key={tr.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => {
                        setTranslatorMenuQuery('');
                        handleSwitchTranslator(tr.id);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2 cursor-pointer ${
                        isActive
                          ? 'btn-ember text-white'
                          : 'text-zinc-200 hover:bg-white/[0.1] hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        {isActive && <Check className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />}
                        <span className="truncate">{tr.name}</span>
                      </span>
                      {tr.premium && <span className="text-[9px] bg-brand-gold/20 text-brand-gold px-1.5 py-0.5 rounded-full flex-shrink-0">PRO</span>}
                    </button>
                  );
                })}
                {filtered.length === 0 && (
                  <div className="py-4 text-center text-xs text-zinc-500">{t.details.voiceoverNotFound}</div>
                )}
              </div>
            </div>
          );
        })()}

        {/* Episodes Menu Popup (Season tabs + 50-ep range chunks + quick episode jump) */}
        {activeMenu === 'episodes' && mediaDetails?.seasons && mediaDetails.seasons.length > 0 && (() => {
          const menuSeason =
            mediaDetails.seasons.find((s) => s.id === episodeMenuSeasonId) ||
            mediaDetails.seasons.find((s) => s.id === seasonId) ||
            mediaDetails.seasons[0];
          const rawEps = menuSeason?.episodes || [];
          const orderedEps = episodeMenuReverse ? [...rawEps].reverse() : rawEps;
          const epChunks = orderedEps.length > 50 ? buildEpisodeChunks(orderedEps, 50) : [];
          const safeChunkIdx = Math.min(episodeMenuChunkIdx, Math.max(0, epChunks.length - 1));
          const q = episodeMenuQuery.trim().toLowerCase();
          const displayedEps = q
            ? orderedEps.filter((ep) => String(ep.episodeId).includes(q) || (ep.title && ep.title.toLowerCase().includes(q)))
            : epChunks.length > 0
              ? (epChunks[safeChunkIdx] || epChunks[0])?.episodes || []
              : orderedEps;

          return (
            <div
              className={`player-popup no-drag absolute ${isMenuTop ? 'top-24' : 'bottom-24'} right-6 cinema-glass rounded-2xl p-3.5 shadow-elevated pointer-events-auto w-[min(420px,calc(100%-1.5rem))] space-y-2.5`}
              onKeyDown={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                {mediaDetails.seasons.length > 1 ? (() => {
                  const alwaysShowSeasonSelect = isAndroidPlatform() || mediaDetails.seasons.length > 6;
                  return (
                  <div className="flex items-center gap-2 min-w-0">
                    <div className={`font-display text-xs font-black text-white truncate ${alwaysShowSeasonSelect ? 'hidden' : 'hidden sm:block'}`}>
                      {menuSeason.title || `${t.details.season} ${menuSeason.id}`}
                    </div>
                    <select
                      aria-label={t.player.selectSeason}
                      value={menuSeason.id}
                      onChange={(e) => {
                        setEpisodeMenuSeasonId(Number(e.target.value));
                        setEpisodeMenuChunkIdx(0);
                        setEpisodeMenuQuery('');
                      }}
                      className={`${alwaysShowSeasonSelect ? '' : 'sm:hidden '}max-w-[200px] px-2.5 py-1 rounded-full bg-[#1D141A] border border-white/[0.14] text-xs font-bold text-white cursor-pointer truncate`}
                    >
                      {mediaDetails.seasons.map((s) => (
                        <option key={s.id} value={s.id} className="bg-[#140E12] text-white">
                          {s.title || `${t.details.season} ${s.id}`} ({s.episodes?.length || 0})
                        </option>
                      ))}
                    </select>
                  </div>
                  );
                })() : (
                  <div className="font-display text-xs font-black text-white truncate">
                    {menuSeason.title || `${t.details.season} ${menuSeason.id}`}
                  </div>
                )}
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <span className="text-[10px] font-mono font-bold text-zinc-400 tabular-nums">{rawEps.length} {t.details.episodeCountShort}</span>
                  {rawEps.length > 12 && (
                    <button
                      type="button"
                      onClick={() => {
                        setEpisodeMenuReverse((v) => !v);
                        setEpisodeMenuChunkIdx(0);
                      }}
                      title={episodeMenuReverse ? t.details.sortNewestFirst : t.details.sortOldestFirst}
                      className={`p-1 rounded-lg border text-[10px] font-bold cursor-pointer ${
                        episodeMenuReverse
                          ? 'bg-brand-orange/20 border-brand-orange/50 text-brand-orange'
                          : 'bg-white/[0.06] border-white/[0.1] text-zinc-300 hover:text-white'
                      }`}
                    >
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {mediaDetails.seasons.length > 1 && (
                <SeasonScrollTrack
                  ariaLabel={t.player.selectSeason}
                  activeKey={menuSeason.id}
                  itemCount={mediaDetails.seasons.length}
                  compact
                  trackClassName="pb-1"
                >
                  {mediaDetails.seasons.map((s) => {
                    const isSel = menuSeason.id === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        role="tab"
                        aria-selected={isSel}
                        onClick={() => {
                          setEpisodeMenuSeasonId(s.id);
                          setEpisodeMenuChunkIdx(0);
                          setEpisodeMenuQuery('');
                        }}
                        className={`tab-indicator relative flex-shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                          isSel
                            ? 'btn-ember text-white'
                            : 'bg-white/[0.08] hover:bg-white/[0.16] text-zinc-300'
                        }`}
                      >
                        {s.title || `${t.details.season} ${s.id}`}
                      </button>
                    );
                  })}
                </SeasonScrollTrack>
              )}

              {rawEps.length > 20 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                  <input
                    type="text"
                    value={episodeMenuQuery}
                    onChange={(e) => setEpisodeMenuQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && displayedEps.length > 0) {
                        e.preventDefault();
                        const num = parseInt(episodeMenuQuery.replace(/[^\d]/g, ''), 10);
                        const exact = rawEps.find((ep) => ep.episodeId === num);
                        handleSwitchEpisode(menuSeason.id, exact ? exact.episodeId : displayedEps[0].episodeId);
                        setEpisodeMenuQuery('');
                      }
                    }}
                    placeholder={t.player.searchEpisodePlaceholder}
                    aria-label={t.player.searchEpisodeLabel}
                    className="w-full pl-8 pr-7 py-1.5 rounded-xl bg-white/[0.06] border border-white/[0.12] focus:border-brand-orange/60 text-xs text-white placeholder:text-zinc-500 tabular-nums"
                  />
                  {episodeMenuQuery && (
                    <button
                      type="button"
                      onClick={() => setEpisodeMenuQuery('')}
                      aria-label={t.common.clear}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              {epChunks.length > 1 && !q && (
                <SeasonScrollTrack
                  ariaLabel={t.details.episodeRanges}
                  activeKey={safeChunkIdx}
                  itemCount={epChunks.length}
                  compact
                  prevLabel={t.details.scrollEpisodesLeft}
                  nextLabel={t.details.scrollEpisodesRight}
                  sliderLabel={t.details.scrollEpisodesSlider}
                  trackClassName="gap-1 pb-1"
                >
                  {epChunks.map((chunk) => {
                    const isSel = chunk.index === safeChunkIdx;
                    return (
                      <button
                        key={chunk.index}
                        type="button"
                        role="tab"
                        aria-selected={isSel}
                        onClick={() => setEpisodeMenuChunkIdx(chunk.index)}
                        className={`tab-indicator relative flex-shrink-0 px-2.5 py-1 rounded-full text-[10px] font-mono font-bold whitespace-nowrap cursor-pointer tabular-nums ${
                          isSel
                            ? 'bg-brand-orange/25 border border-brand-orange/60 text-white'
                            : 'bg-white/[0.06] hover:bg-white/[0.14] text-zinc-300'
                        }`}
                      >
                        {chunk.label}
                      </button>
                    );
                  })}
                </SeasonScrollTrack>
              )}

              <div className="grid grid-cols-5 gap-1.5 max-h-56 overflow-y-auto overscroll-contain pr-0.5">
                {displayedEps.map((ep) => {
                  const isCurrent = seasonId === menuSeason.id && episodeId === ep.episodeId;
                  return (
                    <button
                      key={ep.episodeId}
                      type="button"
                      aria-pressed={isCurrent}
                      onClick={() => handleSwitchEpisode(menuSeason.id, ep.episodeId)}
                      title={ep.title || `${t.details.episode} ${ep.episodeId}`}
                      className={`py-2 px-1 text-center rounded-xl text-xs font-bold tabular-nums cursor-pointer ${
                        isCurrent
                          ? 'btn-ember text-white'
                          : 'bg-white/[0.08] hover:bg-white/[0.18] text-zinc-200 hover:text-white'
                      }`}
                    >
                      {ep.episodeId}
                    </button>
                  );
                })}
                {displayedEps.length === 0 && (
                  <div className="col-span-5 py-4 text-center text-xs text-zinc-500">{t.player.episodeNotFound}</div>
                )}
              </div>
            </div>
          );
        })()}
      </div>
      )}

      {/* Watch Together Sync Engine, Floating Reactions & Live Drawer */}
      <WatchTogetherPlayerOverlay
        videoRef={videoRef}
        isReady={Boolean(currentStreamUrl && !isLoading)}
        showControls={showControls}
      />

      {/* Persistent top drag handle when pinned (below OSD so top-bar buttons stay clickable) */}
      {isPinned && (
        <div
          className="absolute top-0 left-0 right-0 h-5 drag-region pointer-events-auto z-20 cursor-grab active:cursor-grabbing"
          title={t.player.pinnedDragTip}
        />
      )}

      {/* Corner Resize Handle (Desktop Electron only) */}
      {!isAndroidPlatform() && (
        <div
          onMouseDown={handleStartResize}
          className="absolute bottom-0 right-0 w-8 h-8 cursor-se-resize z-50 flex items-end justify-end p-2 opacity-40 hover:opacity-100 transition-opacity no-drag group"
          title={t.player.pinnedPresets}
        >
          <svg
            className="w-4 h-4 text-white/70 group-hover:text-brand-orange drop-shadow transition-colors"
            viewBox="0 0 16 16"
            fill="currentColor"
            aria-hidden="true"
          >
            <circle cx="14" cy="14" r="1.5" />
            <circle cx="14" cy="9" r="1.5" />
            <circle cx="9" cy="14" r="1.5" />
            <circle cx="14" cy="4" r="1.5" />
            <circle cx="9" cy="9" r="1.5" />
            <circle cx="4" cy="14" r="1.5" />
          </svg>
        </div>
      )}
    </div>
  );
};
