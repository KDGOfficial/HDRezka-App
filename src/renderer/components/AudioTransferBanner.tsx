import React from 'react';
import { Headphones, Volume2, Square, Wifi } from 'lucide-react';
import { useAudioBridgeStore } from '../stores/useAudioBridgeStore';
import { useTranslation } from '../i18n';

export const AudioTransferBanner: React.FC = () => {
  const {
    isSending,
    isReceiving,
    peerName,
    activeTitle,
    receiverVolume,
    needsAudioUnlock,
    setReceiverVolume,
    unlockReceiverAudio,
    stopTransfer,
  } = useAudioBridgeStore();
  const { t } = useTranslation();

  if (!isSending && !isReceiving) return null;

  const statusText = isSending
    ? t.audioBridge.sendingToPeer.replace('{peer}', peerName || 'Peer')
    : t.audioBridge.receivingFromPeer.replace('{peer}', peerName || 'Peer');

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-16 sm:bottom-5 left-3 right-3 sm:left-auto sm:right-5 sm:max-w-md z-50 rounded-2xl cinema-glass border border-[#FF333D]/55 shadow-elevated px-4 py-3 flex flex-col gap-2.5 animate-fadeIn select-none"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl btn-ember flex items-center justify-center shrink-0">
            <Headphones className="w-4 h-4 text-white animate-pulse" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-extrabold text-white truncate">
              <Wifi className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">{statusText}</span>
            </div>
            {activeTitle && (
              <div className="text-[11px] text-zinc-400 truncate mt-0.5">{activeTitle}</div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => stopTransfer()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.1] hover:bg-rose-500/30 border border-white/[0.12] text-xs font-bold text-white cursor-pointer shrink-0"
        >
          <Square className="w-3 h-3 fill-current" />
          <span>{t.audioBridge.stopTransfer}</span>
        </button>
      </div>

      {isReceiving && needsAudioUnlock && (
        <button
          type="button"
          onClick={() => unlockReceiverAudio()}
          className="w-full py-2 px-3 rounded-xl btn-ember text-xs font-extrabold text-white flex items-center justify-center gap-2 cursor-pointer"
        >
          <Volume2 className="w-4 h-4" />
          <span>{t.audioBridge.tapToUnmute}</span>
        </button>
      )}

      {isReceiving && !needsAudioUnlock && (
        <div className="flex items-center gap-2.5 pt-1 border-t border-white/[0.08]">
          <Volume2 className="w-3.5 h-3.5 text-[#FF7A00] shrink-0" />
          <span className="text-[11px] text-zinc-400 shrink-0">{t.audioBridge.receiverVolume}</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={receiverVolume}
            onChange={(e) => setReceiverVolume(parseFloat(e.target.value))}
            aria-label={t.audioBridge.receiverVolume}
            className="ember-range flex-1"
          />
          <span className="text-[11px] font-mono text-zinc-300 w-9 text-right tabular-nums">
            {Math.round(receiverVolume * 100)}%
          </span>
        </div>
      )}
    </div>
  );
};
