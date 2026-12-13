import React, { useEffect, useRef, useState } from 'react';
import {
  Users,
  MessageSquare,
  ListVideo,
  Mic,
  MicOff,
  X,
  Film,
  Gauge,
} from 'lucide-react';
import { computeDriftCorrection, QUICK_REACTION_EMOJIS } from '../../shared/watchTogether';
import { useWatchTogetherStore } from '../stores/useWatchTogetherStore';
import { usePlayerStore } from '../stores/usePlayerStore';
import { useTranslation } from '../i18n';
import {
  WatchTogetherChatPanel,
  WatchTogetherParticipantsVoicePanel,
  WatchTogetherQueuePanel,
} from './WatchTogetherRoomPanels';
import { WatchTogetherCatalogModal } from './WatchTogetherCatalogModal';

interface WatchTogetherPlayerOverlayProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  isReady: boolean;
  showControls: boolean;
  onSyncEpisodeToRoom?: (season: number, episode: number) => void;
}

type DrawerTab = 'chat' | 'participants' | 'queue';

export const WatchTogetherPlayerOverlay: React.FC<WatchTogetherPlayerOverlayProps> = ({
  videoRef,
  isReady,
  showControls,
}) => {
  const { t } = useTranslation();
  const {
    room,
    voiceJoined,
    voiceMuted,
    unreadChatCount,
    activeBursts,
    localSpeedOverride,
    canControlPlayback,
    getEstimatedServerNowMs,
    emitPlayback,
    reportBuffering,
    toggleVoiceMute,
    sendReactionBurst,
    setLocalSpeedOverride,
    setRoomMedia,
    addToQueue,
    markChatRead,
  } = useWatchTogetherStore();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('chat');
  const [catalogMode, setCatalogMode] = useState<'select' | 'queue' | null>(null);
  const [deniedNotice, setDeniedNotice] = useState(false);

  const currentMedia = usePlayerStore((s) => s.mediaDetails);
  const matchesRoomMedia = (
    roomMedia?: { mediaId?: string; url?: string; title?: string } | null,
    localMedia?: { id?: string; url?: string; title?: string } | null
  ): boolean => {
    if (!roomMedia || !localMedia) return false;
    if (roomMedia.mediaId && localMedia.id && roomMedia.mediaId === localMedia.id) return true;
    if (roomMedia.url && localMedia.url && roomMedia.url === localMedia.url) return true;
    const rt = (roomMedia.title || '').trim().toLowerCase();
    const lt = (localMedia.title || '').trim().toLowerCase();
    return Boolean(rt && lt && rt === lt);
  };
  const isWatchingRoomMedia = matchesRoomMedia(room?.media, currentMedia);

  const applyingRemoteRef = useRef(false);
  const lastRemoteApplyAtRef = useRef(0);
  const lastAppliedRevRef = useRef(0);
  const readySinceRef = useRef(0);
  const isReadyRef = useRef(isReady);
  const deniedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const wasReady = isReadyRef.current;
    isReadyRef.current = isReady;
    if (!isReady) {
      lastAppliedRevRef.current = 0;
    } else if (!wasReady && isReady) {
      // Suppress transient pause/seeked/play events fired during stream/voiceover/quality reload
      readySinceRef.current = Date.now();
    }
  }, [isReady]);

  const showDeniedToast = () => {
    setDeniedNotice(true);
    if (deniedTimerRef.current) clearTimeout(deniedTimerRef.current);
    deniedTimerRef.current = setTimeout(() => setDeniedNotice(false), 2400);
  };

  // Apply authoritative room playback state to local <video>
  const applyRemoteSync = (forceSeek = false): boolean => {
    const video = videoRef.current;
    const st = useWatchTogetherStore.getState();
    const curRoom = st.room;
    const playerSt = usePlayerStore.getState();
    if (!video || !curRoom || !isReadyRef.current || playerSt.isLoading) return false;
    if (!matchesRoomMedia(curRoom.media, playerSt.mediaDetails)) return false;
    if (video.readyState < 1) return false;

    const serverNow = st.getEstimatedServerNowMs();
    const corr = computeDriftCorrection(
      video.currentTime || 0,
      !video.paused,
      curRoom.playback,
      serverNow,
      {
        hardSeekThresholdSec: forceSeek ? 0.35 : 1.5,
        softDriftThresholdSec: 0.4,
        overrideSpeed: st.localSpeedOverride,
      }
    );

    const targetRate = corr.targetRate ?? 1;
    const needsRate = Math.abs((video.playbackRate || 1) - targetRate) > 0.015;
    if (corr.action === 'none' && !needsRate) return true;

    applyingRemoteRef.current = true;
    lastRemoteApplyAtRef.current = Date.now();
    try {
      if (needsRate) {
        video.playbackRate = targetRate;
      }
      if (corr.action === 'seek') {
        const clamped =
          Number.isFinite(video.duration) && video.duration > 0
            ? Math.min(video.duration - 0.2, Math.max(0, corr.targetPositionSec))
            : Math.max(0, corr.targetPositionSec);
        video.currentTime = clamped;
        if (curRoom.playback.isPlaying && video.paused) {
          video.play().catch(() => {});
        } else if (!curRoom.playback.isPlaying && !video.paused) {
          video.pause();
        }
      } else if (corr.action === 'play') {
        if (video.paused) video.play().catch(() => {});
      } else if (corr.action === 'pause') {
        if (!video.paused) video.pause();
        if (Math.abs((video.currentTime || 0) - corr.targetPositionSec) > 0.35) {
          video.currentTime = Math.max(0, corr.targetPositionSec);
        }
      }
    } finally {
      setTimeout(() => {
        applyingRemoteRef.current = false;
      }, 280);
    }
    return true;
  };

  // React immediately to room playback revision updates and stream readiness (e.g. after voiceover switch)
  useEffect(() => {
    if (!room || !isReady || !isWatchingRoomMedia) return;
    if (room.playback.revision !== lastAppliedRevRef.current) {
      if (applyRemoteSync(true)) {
        lastAppliedRevRef.current = room.playback.revision;
      }
    }
  }, [room?.playback.revision, isReady, isWatchingRoomMedia]);

  // Apply local speed override immediately without waiting for revision change
  useEffect(() => {
    if (!room || !isReady || !isWatchingRoomMedia) return;
    applyRemoteSync(false);
  }, [localSpeedOverride]);

  // Periodic drift correction loop every 1.25s
  useEffect(() => {
    if (!room || !isReady || !isWatchingRoomMedia) return;
    const timer = setInterval(() => {
      applyRemoteSync(false);
    }, 1250);
    return () => clearInterval(timer);
  }, [room?.id, isReady, isWatchingRoomMedia]);

  // Listen to local <video> events and broadcast (or revert if controlMode === 'host-only')
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !room || !isWatchingRoomMedia) return;

    const isEcho = () => {
      const now = Date.now();
      return (
        applyingRemoteRef.current ||
        !isReadyRef.current ||
        usePlayerStore.getState().isLoading ||
        now - lastRemoteApplyAtRef.current < 450 ||
        now - readySinceRef.current < 900
      );
    };

    const onPlay = () => {
      if (isEcho()) return;
      if (!canControlPlayback()) {
        showDeniedToast();
        applyRemoteSync(true);
        return;
      }
      emitPlayback({ isPlaying: true, positionSec: video.currentTime || 0 });
    };

    const onPause = () => {
      if (isEcho() || video.ended) return;
      if (!canControlPlayback()) {
        showDeniedToast();
        applyRemoteSync(true);
        return;
      }
      emitPlayback({ isPlaying: false, positionSec: video.currentTime || 0 });
    };

    const onSeeked = () => {
      if (isEcho()) return;
      if (!canControlPlayback()) {
        showDeniedToast();
        applyRemoteSync(true);
        return;
      }
      emitPlayback({ isPlaying: !video.paused, positionSec: video.currentTime || 0 });
    };

    const onRateChange = () => {
      if (isEcho()) return;
      if (useWatchTogetherStore.getState().localSpeedOverride !== null) return;
      if (!canControlPlayback()) return;
      emitPlayback({ playbackRate: video.playbackRate || 1, positionSec: video.currentTime || 0 });
    };

    const onWaiting = () => {
      if (!isReadyRef.current || usePlayerStore.getState().isLoading) return;
      reportBuffering(true);
    };

    const onPlaying = () => {
      reportBuffering(false);
    };

    const onLoadedMetadata = () => {
      const curRoom = useWatchTogetherStore.getState().room;
      if (curRoom && applyRemoteSync(true)) {
        lastAppliedRevRef.current = curRoom.playback.revision;
      }
    };

    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('ratechange', onRateChange);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('loadedmetadata', onLoadedMetadata);

    return () => {
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('ratechange', onRateChange);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      reportBuffering(false);
    };
  }, [room?.id, room?.settings.controlMode, room?.hostId, isWatchingRoomMedia, isReady]);

  if (!room) return null;

  const canControl = canControlPlayback();

  return (
    <>
      {/* Floating Live Emoji Reaction Bursts */}
      {activeBursts.length > 0 && (
        <div className="pointer-events-none fixed bottom-24 right-6 z-[65] flex flex-col items-end gap-1.5">
          {activeBursts.slice(-6).map((b) => (
            <div
              key={b.id}
              className="px-3 py-1.5 rounded-full bg-black/70 backdrop-blur-md border border-white/15 flex items-center gap-2 animate-fadeIn shadow-lg"
            >
              <span className="text-lg leading-none">{b.emoji}</span>
              <span className="text-[11px] font-bold text-zinc-200">{b.senderName}</span>
            </div>
          ))}
        </div>
      )}

      {/* Control Denied Notice */}
      {deniedNotice && (
        <div className="pointer-events-none fixed top-20 left-1/2 -translate-x-1/2 z-[70] px-4 py-2 rounded-full bg-black/80 border border-amber-400/50 text-xs font-bold text-amber-200 shadow-elevated">
          {t.watchTogether.controlDeniedNotice}
        </div>
      )}

      {/* Compact Top-Right Watch Together Pill (visible when OSD is shown or drawer is closed) */}
      <div
        className={`fixed top-16 right-4 z-[64] flex items-center gap-1.5 transition-opacity duration-200 ${
          showControls || drawerOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Quick reactions strip */}
        <div className="hidden md:flex items-center gap-0.5 px-1.5 py-1 rounded-full bg-black/65 backdrop-blur-md border border-white/12">
          {QUICK_REACTION_EMOJIS.slice(0, 4).map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => sendReactionBurst(emoji)}
              className="w-7 h-7 rounded-full hover:bg-white/15 flex items-center justify-center text-sm cursor-pointer active:scale-90 transition-transform"
              title={emoji}
            >
              {emoji}
            </button>
          ))}
        </div>

        {/* Voice quick-mute */}
        {voiceJoined && (
          <button
            type="button"
            onClick={() => toggleVoiceMute()}
            title={voiceMuted ? t.watchTogether.voiceUnmuteBtn : t.watchTogether.voiceMuteBtn}
            className={`p-2 rounded-full border backdrop-blur-md cursor-pointer ${
              voiceMuted
                ? 'bg-amber-500/30 border-amber-400/50 text-amber-200'
                : 'bg-emerald-500/25 border-emerald-400/40 text-emerald-200'
            }`}
          >
            {voiceMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
        )}

        {/* Open Room Drawer Button */}
        <button
          type="button"
          onClick={() => {
            const next = !drawerOpen;
            setDrawerOpen(next);
            if (next) markChatRead();
          }}
          className="px-3 py-1.5 rounded-full bg-black/70 hover:bg-black/85 backdrop-blur-md border border-brand-ember/50 text-xs font-extrabold text-white flex items-center gap-2 cursor-pointer shadow-lg"
        >
          <Users className="w-3.5 h-3.5 text-brand-orange" />
          <span className="max-w-[120px] truncate">{room.settings.name}</span>
          <span className="px-1.5 py-0.5 rounded-full bg-white/15 text-[10px]">
            {room.participants.length}
          </span>
          {unreadChatCount > 0 && !drawerOpen && (
            <span className="px-1.5 py-0.5 rounded-full btn-ember text-[10px] text-white">
              {unreadChatCount}
            </span>
          )}
        </button>
      </div>

      {/* Live Slide-Over Side Drawer (Chat + Voice + Queue) */}
      {drawerOpen && (
        <aside
          onClick={(e) => e.stopPropagation()}
          className="fixed top-0 right-0 bottom-0 z-[75] w-full max-w-[360px] bg-[#0E090C]/95 backdrop-blur-2xl border-l border-white/12 flex flex-col p-3.5 shadow-2xl"
        >
          <div className="flex items-center justify-between gap-2 pb-3 mb-2.5 border-b border-white/[0.08]">
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-white truncate flex items-center gap-1.5">
                <Users className="w-4 h-4 text-brand-orange shrink-0" />
                <span className="truncate">{room.settings.name}</span>
              </div>
              <div className="text-[10px] text-zinc-400 font-mono mt-0.5">
                {t.watchTogether.inviteCodeLabel}: {room.code}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {canControl && (
                <button
                  type="button"
                  onClick={() => setCatalogMode('select')}
                  title={t.watchTogether.chooseContentBtn}
                  className="p-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.15] text-zinc-200 cursor-pointer"
                >
                  <Film className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label={t.common.closeNotification}
                className="p-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.15] text-zinc-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Individual speed override toggle */}
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 mb-2.5 rounded-xl bg-white/[0.04] border border-white/[0.07] text-[11px]">
            <span className="text-zinc-300 flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5 text-brand-orange" />
              {localSpeedOverride ? t.watchTogether.localSpeedOverride : t.watchTogether.roomSpeedSync}
            </span>
            <select
              value={localSpeedOverride === null ? 'room' : String(localSpeedOverride)}
              onChange={(e) => {
                const v = e.target.value;
                setLocalSpeedOverride(v === 'room' ? null : Number(v));
              }}
              className="bg-black/60 border border-white/15 rounded-lg px-2 py-0.5 text-[11px] text-white"
            >
              <option value="room">{t.watchTogether.roomSpeedSync} ({room.playback.playbackRate}x)</option>
              <option value="0.75">0.75x</option>
              <option value="1">1.0x</option>
              <option value="1.25">1.25x</option>
              <option value="1.5">1.5x</option>
              <option value="2">2.0x</option>
            </select>
          </div>

          {/* Drawer Tabs */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-black/45 border border-white/[0.08] mb-3">
            {(
              [
                { id: 'chat', label: t.watchTogether.chatTab, icon: MessageSquare },
                { id: 'participants', label: t.watchTogether.participantsTab, icon: Users },
                { id: 'queue', label: t.watchTogether.queueTab, icon: ListVideo },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = drawerTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setDrawerTab(tab.id);
                    if (tab.id === 'chat') markChatRead();
                  }}
                  className={`py-1.5 px-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer ${
                    active ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex-1 min-h-0 flex flex-col">
            {drawerTab === 'chat' && <WatchTogetherChatPanel compact />}
            {drawerTab === 'participants' && <WatchTogetherParticipantsVoicePanel />}
            {drawerTab === 'queue' && (
              <WatchTogetherQueuePanel onOpenCatalogForQueue={() => setCatalogMode('queue')} />
            )}
          </div>
        </aside>
      )}

      {/* Catalog Modal inside player */}
      <WatchTogetherCatalogModal
        isOpen={catalogMode !== null}
        mode={catalogMode || 'select'}
        canSelectNow={canControl}
        onClose={() => setCatalogMode(null)}
        onSelectNow={async (media) => {
          await setRoomMedia(media, { autoPlay: true, startPositionSec: 0 });
        }}
        onAddToQueue={async (media) => {
          await addToQueue(media);
        }}
      />
    </>
  );
};
