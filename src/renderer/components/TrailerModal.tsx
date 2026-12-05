import React, { useEffect } from 'react';
import { X, Film, ExternalLink, AlertCircle } from 'lucide-react';
import { TrailerResult } from '../../shared/types';
import { useTranslation } from '../i18n';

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

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const openExternal = (url?: string) => {
    if (!url) return;
    if (window.api?.openExternalUrl) {
      window.api.openExternalUrl(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center p-3 sm:p-6 bg-black/85 backdrop-blur-md animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-label={`${t.details.watchTrailerTitle}: ${title}`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl rounded-2xl sm:rounded-3xl cinema-panel border border-white/[0.12] shadow-[0_32px_90px_rgba(0,0,0,0.9)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-white/[0.08] bg-black/35">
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

          <div className="flex items-center gap-2 flex-shrink-0">
            {trailer?.watchUrl && (
              <button
                type="button"
                onClick={() => openExternal(trailer.watchUrl)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.12] text-xs font-bold text-zinc-200 hover:text-white cursor-pointer"
              >
                <span>{t.details.openTrailerOnYoutube}</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t.details.closeTrailer}
              title={t.details.closeTrailer}
              className="w-8 h-8 rounded-full bg-white/[0.07] hover:bg-white/[0.16] border border-white/[0.1] flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 16:9 Stage */}
        <div className="relative w-full aspect-video bg-black flex items-center justify-center">
          {loading ? (
            <div className="flex flex-col items-center gap-3" role="status" aria-live="polite">
              <div className="w-10 h-10 rounded-full border-[3px] border-brand-crimson/25 border-t-brand-orange border-r-brand-crimson animate-spin" />
              <span className="text-xs font-bold text-zinc-300">{t.details.loadingTrailer}</span>
            </div>
          ) : trailer?.embedUrl ? (
            <iframe
              src={trailer.embedUrl}
              title={`${t.details.watchTrailerTitle} — ${title}`}
              className="w-full h-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          ) : (
            <div className="flex flex-col items-center justify-center p-6 text-center max-w-md space-y-3">
              <AlertCircle className="w-9 h-9 text-brand-orange" aria-hidden="true" />
              <p className="text-sm font-semibold text-zinc-200">{t.details.trailerUnavailable}</p>
              {trailer?.watchUrl && (
                <button
                  type="button"
                  onClick={() => openExternal(trailer.watchUrl)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full btn-ember text-white text-xs font-display font-black uppercase tracking-wider cursor-pointer"
                >
                  <span>{t.details.openTrailerOnYoutube}</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
