import React from 'react';
import { CheckCircle2, CalendarClock, Clock, Loader2, X, Play, ChevronRight, Film } from 'lucide-react';
import { WishlistItem } from '../../shared/types';
import { formatReleaseDateDisplay, getWishlistReleaseInfo } from '../../shared/utils';
import { useMediaStore } from '../stores/useMediaStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useTranslation } from '../i18n';

interface WishlistCardProps {
  item: WishlistItem;
  onRemove: (mediaId: string) => void;
}

const LOCALE_MAP: Record<string, string> = {
  ru: 'ru-RU',
  uk: 'uk-UA',
  en: 'en-US',
};

export const WishlistCard: React.FC<WishlistCardProps> = ({ item, onRemove }) => {
  const { openDetails } = useMediaStore();
  const { t, language } = useTranslation();
  const isCheckingDate = useSettingsStore((s) => s.checkingWishlistDateIds.includes(item.mediaId));
  const info = getWishlistReleaseInfo(item);
  const isReady = info.status === 'ready';
  const formattedDate = info.cleanReleaseDate
    ? formatReleaseDateDisplay(info.cleanReleaseDate, language)
    : '';

  const typeLabelMap: Record<string, string> = {
    films: t.favorites.films,
    series: t.favorites.series,
    cartoons: t.favorites.cartoons,
    animation: t.favorites.animation,
    shows: t.favorites.series,
  };
  const typeLabel = typeLabelMap[item.type] || t.favorites.films;

  const addedLabel =
    item.addedAt && Number.isFinite(item.addedAt)
      ? t.favorites.wishlistAddedOn.replace(
          '{date}',
          new Intl.DateTimeFormat(LOCALE_MAP[language] || 'ru-RU', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
          }).format(new Date(item.addedAt))
        )
      : '';

  let primaryDateText: string = t.favorites.wishlistDateTba;
  let countdownChip: string = '';

  if (info.status === 'ready') {
    primaryDateText = `${t.favorites.wishlistReady}${item.notifiedQuality ? ` (${item.notifiedQuality})` : ''}`;
  } else if (info.status === 'today') {
    primaryDateText = formattedDate
      ? t.favorites.wishlistReleaseLabel.replace('{date}', formattedDate)
      : t.favorites.wishlistReleaseToday;
    countdownChip = t.favorites.wishlistReleaseToday;
  } else if (info.status === 'upcoming' && info.precision === 'exact') {
    primaryDateText = t.favorites.wishlistReleaseLabel.replace('{date}', formattedDate);
    if (info.daysUntil !== null && info.daysUntil > 0) {
      countdownChip = t.favorites.wishlistDaysLeft.replace('{days}', String(info.daysUntil));
    }
  } else if (info.status === 'upcoming' && info.precision === 'approximate') {
    primaryDateText = t.favorites.wishlistApproxDate.replace('{date}', formattedDate || info.cleanReleaseDate);
    if (info.approxDaysUntil !== null && info.approxDaysUntil > 0) {
      countdownChip = t.favorites.wishlistApproxDays.replace('{days}', String(info.approxDaysUntil));
    }
  } else if (info.status === 'released_waiting_hd') {
    primaryDateText = t.favorites.wishlistReleaseLabel.replace('{date}', formattedDate);
    countdownChip = t.favorites.wishlistWaiting;
  } else if (info.status === 'year_only' && info.year) {
    primaryDateText = t.favorites.wishlistApproxYear.replace('{year}', String(info.year));
    if (info.approxDaysUntil !== null && info.approxDaysUntil > 0) {
      countdownChip = t.favorites.wishlistApproxDays.replace('{days}', String(info.approxDaysUntil));
    }
  }

  const showCheckingSpinner = isCheckingDate && !isReady && info.precision !== 'exact';
  const showOrigTitle =
    Boolean(item.origTitle) &&
    item.origTitle!.trim().toLowerCase() !== item.title.trim().toLowerCase();

  const handleOpen = () => {
    openDetails(item.url || item.mediaId, {
      id: item.mediaId,
      title: item.title,
      origTitle: item.origTitle,
      poster: item.poster,
      type: item.type,
      year: item.year,
      url: item.url || item.mediaId,
      isUnreleased: !isReady,
      releaseDate: info.cleanReleaseDate || undefined,
    });
  };

  return (
    <article
      className={`group relative w-full rounded-2xl cinema-panel border transition-all duration-200 overflow-hidden flex gap-3.5 sm:gap-4 p-3 sm:p-3.5 hover:border-brand-ember/45 hover:bg-white/[0.04] focus-within:ring-2 focus-within:ring-brand-orange/60 ${
        isReady
          ? 'border-emerald-400/35'
          : info.status === 'today'
            ? 'border-brand-orange/45'
            : 'border-white/[0.09]'
      }`}
    >
      {/* Poster */}
      <div className="relative w-[88px] sm:w-[108px] aspect-[2/3] rounded-xl overflow-hidden flex-shrink-0 bg-white/[0.05] border border-white/[0.08]">
        {item.poster ? (
          <img
            src={item.poster}
            alt={item.title}
            loading="lazy"
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-zinc-500">
            <Film className="w-7 h-7" aria-hidden="true" />
          </div>
        )}
        <span
          className={`absolute top-1.5 left-1.5 px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider shadow-sm ${
            isReady
              ? 'bg-emerald-500 text-white'
              : 'bg-brand-orange text-black'
          }`}
        >
          {isReady ? (item.notifiedQuality || 'HD') : t.details.unreleasedBadge}
        </span>
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1 flex flex-col justify-between gap-2.5 text-left">
        {/* Title & Remove */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-sm sm:text-base font-black text-white leading-snug line-clamp-2">
              <button
                type="button"
                onClick={handleOpen}
                className="text-left cursor-pointer focus:outline-none after:content-[''] after:absolute after:inset-0"
              >
                {item.title}
              </button>
            </h3>
            {showOrigTitle && (
              <p className="text-[11px] text-zinc-400 truncate mt-0.5">{item.origTitle}</p>
            )}
            <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
              <span className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-[10px] font-bold text-zinc-300">
                {typeLabel}
              </span>
              {item.year && item.year > 1900 && (
                <span className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-[10px] font-bold text-zinc-300 tabular-nums">
                  {item.year}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(item.mediaId);
            }}
            aria-label={t.favorites.wishlistRemove}
            title={t.favorites.wishlistRemove}
            className="relative z-10 w-8 h-8 rounded-xl bg-white/[0.06] hover:bg-rose-500/20 border border-white/[0.08] hover:border-rose-400/40 flex items-center justify-center text-zinc-400 hover:text-rose-300 transition-colors flex-shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Release Date & Countdown Banner */}
        <div
          className={`rounded-xl px-3 py-2.5 border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
            isReady
              ? 'bg-emerald-500/12 border-emerald-400/35 text-emerald-300'
              : info.status === 'today'
                ? 'bg-brand-orange/15 border-brand-orange/45 text-amber-200'
                : 'bg-white/[0.04] border-white/[0.09] text-amber-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 text-xs sm:text-[13px] font-bold leading-snug">
            {isReady ? (
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-400" aria-hidden="true" />
            ) : showCheckingSpinner ? (
              <Loader2 className="w-4 h-4 flex-shrink-0 text-brand-orange animate-spin" aria-hidden="true" />
            ) : (
              <CalendarClock className="w-4 h-4 flex-shrink-0 text-brand-orange" aria-hidden="true" />
            )}
            <span className="truncate">
              {showCheckingSpinner && info.precision === 'unknown'
                ? t.favorites.wishlistCheckingDate
                : primaryDateText}
            </span>
          </div>

          {countdownChip && (
            <span
              className={`inline-flex items-center gap-1.5 self-start sm:self-auto px-2.5 py-1 rounded-lg text-[11px] font-extrabold whitespace-nowrap flex-shrink-0 tabular-nums ${
                info.status === 'today'
                  ? 'bg-brand-orange/30 text-amber-200 border border-brand-orange/40'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-400/25'
              }`}
            >
              <Clock className="w-3 h-3 flex-shrink-0" aria-hidden="true" />
              <span>{countdownChip}</span>
            </span>
          )}
        </div>

        {/* Footer Meta & Open Cue */}
        <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
          <span className="text-zinc-400 font-medium truncate">{addedLabel}</span>
          <span
            aria-hidden="true"
            className={`inline-flex items-center gap-1 font-bold flex-shrink-0 transition-transform group-hover:translate-x-0.5 ${
              isReady ? 'text-emerald-300' : 'text-zinc-300 group-hover:text-white'
            }`}
          >
            {isReady ? (
              <>
                <Play className="w-3 h-3 fill-current" />
                <span>{t.details.watch}</span>
              </>
            ) : (
              <>
                <span>{t.details.watchTrailer}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </>
            )}
          </span>
        </div>
      </div>
    </article>
  );
};
