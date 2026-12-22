import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Hls from 'hls.js';
import {
  X,
  Film,
  AlertCircle,
  Play,
  Pause,
  Volume1,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
} from 'lucide-react';
import { TrailerResult } from '../../shared/types';
import { usePlayerStore } from '../stores/usePlayerStore';
import { useTranslation } from '../i18n';

function formatTrailerTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

interface TrailerModalProps {
  isOpen: boolean;
  title: string;
  loading: boolean;
  trailer: TrailerResult | null;
  onClose: () => void;
}

export const TrailerModal: React.FC<TrailerModalProps> = ({
  isOpen,
  title,
  loading,
  trailer,
  onClose,
}) => {
  const { t } = useTranslation();
  const setTrailerOpen = usePlayerStore((s) => s.setTrailerOpen);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const lastReportedTimeRef = useRef(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.9);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const isFullscreenRef = useRef(false);
  const lastFullscreenExitAtRef = useRef(0);
  const [playbackError, setPlaybackError] = useState(false);

  const streamUrl = trailer?.streamUrl || '';
  const isHls = Boolean(trailer?.isHls || /\.m3u8(?:$|[?#])/i.test(streamUrl));

  // Suspend heavy background overlays (snowfall, garland, mascot) while trailer plays in windowed mode
  useEffect(() => {
    setTrailerOpen(isOpen);
    return () => setTrailerOpen(false);
  }, [isOpen, setTrailerOpen]);

  // Attach direct HLS / MP4 stream to our own native <video> player
  useEffect(() => {
    if (!isOpen || !streamUrl) return;
    const video = videoRef.current;
    if (!video) return;

    setPlaybackError(false);
    setIsBuffering(true);
    lastReportedTimeRef.current = 0;
    setCurrentTime(0);
    setDuration(0);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    let cleanedUp = false;
    let networkRetries = 0;
    let mediaRetries = 0;
    const startupStallTimer = setTimeout(() => {
      if (cleanedUp || video.readyState >= 2) return;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      setIsBuffering(false);
      setPlaybackError(true);
    }, 14000);

    const clearStartupStallTimer = () => {
      clearTimeout(startupStallTimer);
    };
    video.addEventListener('canplay', clearStartupStallTimer, { once: true });
    video.addEventListener('playing', clearStartupStallTimer, { once: true });

    const startPlay = () => {
      video.volume = isMuted ? 0 : volume;
      video.muted = isMuted;
      video.play().catch(() => {});
    };

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startLevel: -1,
        fragLoadingTimeOut: 10000,
        fragLoadingMaxRetry: 2,
        manifestLoadingTimeOut: 8000,
        manifestLoadingMaxRetry: 2,
        levelLoadingTimeOut: 8000,
        levelLoadingMaxRetry: 2,
      });
      hlsRef.current = hls;
      hls.loadSource(streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, startPlay);
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (cleanedUp || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 2) {
          networkRetries += 1;
          hls.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
          mediaRetries += 1;
          hls.recoverMediaError();
        } else {
          // Fallback to native HLS (e.g. Android WebView) only on first non-network/media fatal
          hls.destroy();
          hlsRef.current = null;
          if (data.type !== Hls.ErrorTypes.NETWORK_ERROR && data.type !== Hls.ErrorTypes.MEDIA_ERROR && video.canPlayType('application/vnd.apple.mpegurl')) {
            video.src = streamUrl;
            startPlay();
          } else {
            clearStartupStallTimer();
            setIsBuffering(false);
            setPlaybackError(true);
          }
        }
      });
    } else {
      video.src = streamUrl;
      startPlay();
    }

    return () => {
      cleanedUp = true;
      clearStartupStallTimer();
      video.removeEventListener('canplay', clearStartupStallTimer);
      video.removeEventListener('playing', clearStartupStallTimer);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [isOpen, streamUrl, isHls]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = isMuted ? 0 : volume;
    video.muted = isMuted;
  }, [volume, isMuted]);

  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      if (!fs && isFullscreenRef.current) {
        lastFullscreenExitAtRef.current = Date.now();
      }
      isFullscreenRef.current = fs;
      setIsFullscreen(fs);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  };

  const toggleMute = () => {
    setIsMuted((prev) => !prev);
  };

  const toggleFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen().catch(() => {});
    }
  };

  const seekBy = (delta: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;
    video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + delta));
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (e.repeat) return;
        if (document.fullscreenElement || isFullscreenRef.current) {
          lastFullscreenExitAtRef.current = Date.now();
          document.exitFullscreen().catch(() => {});
        } else if (Date.now() - lastFullscreenExitAtRef.current < 400) {
          // Native/Chromium fullscreen just exited on this Escape keypress — keep trailer open
        } else {
          onClose();
        }
      } else if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekBy(5);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekBy(-5);
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const effectiveVolumePercent = Math.round((isMuted ? 0 : volume) * 100);

  const modalContent = (
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center p-3 sm:p-5 bg-black/90"
      role="dialog"
      aria-modal="true"
      aria-label={`${t.details.watchTrailerTitle}: ${title}`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-[min(92vw,960px,calc((88vh-64px)*16/9))] max-h-[90vh] flex flex-col rounded-2xl sm:rounded-3xl bg-[#120D11] border border-white/[0.12] shadow-2xl overflow-hidden [contain:layout_paint]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-white/[0.08] bg-black/35 flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl play-squircle flex items-center justify-center flex-shrink-0">
              <Film className="w-4 h-4 text-white" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-[10px] font-display font-black uppercase tracking-wider text-brand-orange">
                {t.details.watchTrailerTitle}
              </div>
              <div className="text-sm font-bold text-white truncate">{title}</div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t.details.closeTrailer}
            title={t.details.closeTrailer}
            className="w-8 h-8 rounded-full bg-white/[0.07] hover:bg-white/[0.16] border border-white/[0.1] flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer flex-shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Native Neon Ember Cinema 16:9 Video Player */}
        <div
          ref={stageRef}
          className="cinema-player-surface relative w-full aspect-video bg-black flex items-center justify-center overflow-hidden group select-none [contain:layout_paint] [transform:translateZ(0)]"
        >
          {loading ? (
            <div className="flex flex-col items-center gap-3" role="status" aria-live="polite">
              <div className="w-10 h-10 rounded-full border-[3px] border-brand-crimson/25 border-t-brand-orange border-r-brand-crimson animate-spin" />
              <span className="text-xs font-bold text-zinc-300">{t.details.loadingTrailer}</span>
            </div>
          ) : streamUrl && !playbackError ? (
            <>
              <video
                ref={videoRef}
                poster={trailer?.poster}
                playsInline
                onClick={togglePlay}
                onDoubleClick={toggleFullscreen}
                onPlay={() => {
                  setIsPlaying(true);
                  setIsBuffering(false);
                }}
                onPause={() => setIsPlaying(false)}
                onWaiting={() => setIsBuffering(true)}
                onPlaying={() => setIsBuffering(false)}
                onCanPlay={() => setIsBuffering(false)}
                onTimeUpdate={(e) => {
                  const next = e.currentTarget.currentTime || 0;
                  if (next === 0 || Math.abs(next - lastReportedTimeRef.current) >= 0.25) {
                    lastReportedTimeRef.current = next;
                    setCurrentTime(next);
                  }
                }}
                onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                onError={() => {
                  setIsBuffering(false);
                  setPlaybackError(true);
                }}
                className="w-full h-full object-contain bg-black cursor-pointer [transform:translateZ(0)] will-change-transform"
              />

              {/* Buffering indicator */}
              {isBuffering && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none bg-black/25">
                  <div className="w-11 h-11 rounded-full border-[3px] border-brand-crimson/25 border-t-brand-orange border-r-brand-crimson animate-spin" />
                </div>
              )}

              {/* Center Play Button when paused */}
              {!isPlaying && !isBuffering && (
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={t.player.play}
                  className="absolute inset-0 flex items-center justify-center bg-black/25 cursor-pointer"
                >
                  <span className="w-16 h-16 rounded-[20px] play-squircle flex items-center justify-center shadow-[0_14px_38px_rgba(255,18,79,0.55)]">
                    <Play className="w-7 h-7 text-white fill-white ml-0.5" aria-hidden="true" />
                  </span>
                </button>
              )}

              {/* Bottom Neon Ember Controls Bar */}
              <div className="absolute inset-x-0 bottom-0 px-4 pb-3 pt-10 bg-gradient-to-t from-black/90 via-black/55 to-transparent opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity duration-200">
                {/* Seek bar */}
                <div className="relative w-full h-4 flex items-center mb-1.5">
                  <div className="w-full h-1.5 rounded-full bg-white/20 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${progressPct}%`,
                        background: 'linear-gradient(90deg, #FF124F 0%, #FF333D 45%, #FF7A00 100%)',
                      }}
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={duration || 100}
                    step={0.1}
                    value={Math.min(currentTime, duration || 100)}
                    aria-label={t.details.watchTrailerTitle}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (videoRef.current) videoRef.current.currentTime = val;
                      setCurrentTime(val);
                    }}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  />
                </div>

                {/* Controls Row */}
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={togglePlay}
                      aria-label={isPlaying ? t.player.pause : t.player.play}
                      className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
                    >
                      {isPlaying ? (
                        <Pause className="w-4 h-4 fill-white" aria-hidden="true" />
                      ) : (
                        <Play className="w-4 h-4 fill-white ml-0.5" aria-hidden="true" />
                      )}
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={toggleMute}
                        aria-label={isMuted ? t.player.unmute : t.player.mute}
                        className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
                      >
                        {isMuted || volume === 0 ? (
                          <VolumeX className="w-4 h-4 text-brand-crimson" aria-hidden="true" />
                        ) : volume < 0.5 ? (
                          <Volume1 className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Volume2 className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>

                      <div className="player-vol-track flex items-center w-24 h-6">
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={1}
                          value={effectiveVolumePercent}
                          onChange={(e) => {
                            const v = Number(e.target.value) / 100;
                            setVolume(v);
                            if (v > 0 && isMuted) setIsMuted(false);
                          }}
                          aria-label={t.player.volume}
                          aria-valuetext={`${effectiveVolumePercent}%`}
                          style={
                            {
                              '--attr-min': 0,
                              '--attr-max': 100,
                              '--control-value': effectiveVolumePercent,
                            } as React.CSSProperties
                          }
                          className="ember-range"
                        />
                      </div>

                      <span className="player-vol-pct text-[11px] font-bold text-zinc-300 w-8 select-none tabular-nums font-mono">
                        {effectiveVolumePercent}%
                      </span>
                    </div>

                    <span className="text-[11px] font-mono font-bold text-zinc-200 tabular-nums">
                      {formatTrailerTime(currentTime)} / {formatTrailerTime(duration)}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    aria-label={isFullscreen ? t.player.exitFullscreen : t.player.fullscreen}
                    className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
                  >
                    {isFullscreen ? (
                      <Minimize className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Maximize className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center justify-center p-6 text-center max-w-md space-y-3">
              <AlertCircle className="w-9 h-9 text-brand-orange" aria-hidden="true" />
              <p className="text-sm font-semibold text-zinc-200">{t.details.trailerUnavailable}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
