import React, { useState, useEffect, useRef } from 'react';
import { Search, X, Play, ListPlus, Film, Loader2 } from 'lucide-react';
import type { MediaItem } from '../../shared/types';
import type { WatchTogetherMedia } from '../../shared/watchTogether';
import { useTranslation } from '../i18n';

interface WatchTogetherCatalogModalProps {
  isOpen: boolean;
  mode: 'select' | 'queue';
  canSelectNow: boolean;
  onClose: () => void;
  onSelectNow: (media: WatchTogetherMedia) => Promise<void> | void;
  onAddToQueue: (media: WatchTogetherMedia) => Promise<void> | void;
}

export function mediaItemToWatchTogether(item: MediaItem): WatchTogetherMedia {
  return {
    mediaId: item.id,
    title: item.title,
    origTitle: item.origTitle,
    poster: item.poster || '',
    year: item.year,
    type: item.type || 'films',
    url: item.url,
  };
}

export const WatchTogetherCatalogModal: React.FC<WatchTogetherCatalogModalProps> = ({
  isOpen,
  mode,
  canSelectNow,
  onClose,
  onSelectNow,
  onAddToQueue,
}) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTimeout(() => inputRef.current?.focus(), 60);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await window.api?.searchAdvanced?.(trimmed, 1);
        if (!cancelled) {
          setResults(res?.items || []);
        }
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 320);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, isOpen]);

  if (!isOpen) return null;

  const handleAction = async (item: MediaItem, action: 'select' | 'queue') => {
    setBusyId(item.id);
    try {
      const wtMedia = mediaItemToWatchTogether(item);
      if (action === 'select') {
        await onSelectNow(wtMedia);
      } else {
        await onAddToQueue(wtMedia);
      }
      onClose();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-3xl cinema-panel border border-white/12 shadow-elevated overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Film className="w-5 h-5 text-brand-orange shrink-0" />
            <h3 className="text-base font-extrabold text-white truncate">
              {t.watchTogether.searchCatalogTitle}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.closeNotification}
            className="p-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-zinc-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 border-b border-white/[0.06]">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.watchTogether.searchCatalogPlaceholder}
              className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-black/45 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-brand-ember/60"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-zinc-400 gap-2 text-sm">
              <Loader2 className="w-5 h-5 animate-spin text-brand-orange" />
              <span>{t.watchTogether.serverConnecting}</span>
            </div>
          ) : results.length === 0 ? (
            <div className="text-center py-12 text-zinc-400 text-sm">
              {t.watchTogether.searchEmptyHint}
            </div>
          ) : (
            results.map((item) => {
              const isBusy = busyId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-3.5 p-2.5 rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] transition-colors"
                >
                  {item.poster ? (
                    <img
                      src={item.poster}
                      alt={item.title}
                      className="w-11 h-16 rounded-xl object-cover shrink-0 bg-black/40"
                    />
                  ) : (
                    <div className="w-11 h-16 rounded-xl bg-white/[0.06] flex items-center justify-center shrink-0">
                      <Film className="w-5 h-5 text-zinc-500" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-bold text-white truncate">{item.title}</div>
                    <div className="text-xs text-zinc-400 flex items-center gap-2 mt-0.5 truncate">
                      {item.year ? <span>{item.year}</span> : null}
                      {item.info ? <span className="truncate">{item.info}</span> : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {canSelectNow && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleAction(item, 'select')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                          mode === 'select'
                            ? 'btn-ember text-white'
                            : 'bg-white/[0.08] hover:bg-white/[0.15] text-white'
                        }`}
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">{t.watchTogether.selectNowBtn}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleAction(item, 'queue')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                        mode === 'queue' || !canSelectNow
                          ? 'btn-ember text-white'
                          : 'bg-white/[0.08] hover:bg-white/[0.15] text-white'
                      }`}
                    >
                      <ListPlus className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{t.watchTogether.addToQueueBtn}</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
