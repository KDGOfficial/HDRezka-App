import React from 'react';
import { CheckCircle2, CalendarClock, Clock, Loader2 } from 'lucide-react';
import { MediaItem, WishlistItem } from '../../shared/types';
import { formatReleaseDateDisplay, getWishlistReleaseInfo } from '../../shared/utils';
import { MediaCard } from './MediaCard';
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
  const { t, language } = useTranslation();
  const isCheckingDate = useSettingsStore((s) => s.checkingWishlistDateIds.includes(item.mediaId));
  const info = getWishlistReleaseInfo(item);
  const isReady = info.status === 'ready';
  const formattedDate = info.cleanReleaseDate
    ? formatReleaseDateDisplay(info.cleanReleaseDate, language)
    : '';

  const asMediaItem: MediaItem = {
    id: item.mediaId,
    title: item.title,
    origTitle: item.origTitle,
    poster: item.poster,
    type: item.type,
    year: item.year,
    url: item.url || item.mediaId,
    isUnreleased: !isReady,
    releaseDate: info.cleanReleaseDate || undefined,
  };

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
  let secondaryChip: string = '';

  if (info.status === 'ready') {
    primaryDateText = `${t.favorites.wishlistReady}${item.notifiedQuality ? ` (${item.notifiedQuality})` : ''}`;
  } else if (info.status === 'today') {
    primaryDateText = formattedDate
      ? t.favorites.wishlistReleaseLabel.replace('{date}', formattedDate)
      : t.favorites.wishlistReleaseToday;
    secondaryChip = t.favorites.wishlistReleaseToday;
  } else if (info.status === 'upcoming' && info.precision === 'exact') {
    primaryDateText = t.favorites.wishlistReleaseLabel.replace('{date}', formattedDate);
    if (info.daysUntil !== null && info.daysUntil > 0) {
      secondaryChip = t.favorites.wishlistDaysLeft.replace('{days}', String(info.daysUntil));
    }
  } else if (info.status === 'upcoming' && info.precision === 'approximate') {
    primaryDateText = t.favorites.wishlistApproxDate.replace('{date}', formattedDate || info.cleanReleaseDate);
    if (info.approxDaysUntil !== null && info.approxDaysUntil > 0) {
      secondaryChip = t.favorites.wishlistApproxDays.replace('{days}', String(info.approxDaysUntil));
    }
  } else if (info.status === 'released_waiting_hd') {
    primaryDateText = t.favorites.wishlistReleaseLabel.replace('{date}', formattedDate);
    secondaryChip = t.favorites.wishlistWaiting;
  } else if (info.status === 'year_only' && info.year) {
    primaryDateText = t.favorites.wishlistApproxYear.replace('{year}', String(info.year));
    if (info.approxDaysUntil !== null && info.approxDaysUntil > 0) {
      secondaryChip = t.favorites.wishlistApproxDays.replace('{days}', String(info.approxDaysUntil));
    }
  }

  const showCheckingSpinner = isCheckingDate && !isReady && info.precision !== 'exact';

  return (
    <div className="flex flex-col items-center gap-2 relative w-full max-w-[220px]">
      <div className="relative w-full">
        <MediaCard
          item={asMediaItem}
          onRemove={() => onRemove(item.mediaId)}
          removeLabel={t.favorites.wishlistRemove}
        />
      </div>

      <div
        className={`w-full rounded-xl px-2.5 py-2 border text-left space-y-1 ${
          isReady
            ? 'bg-emerald-500/12 border-emerald-400/35 text-emerald-300'
            : info.status === 'today'
              ? 'bg-brand-orange/15 border-brand-orange/45 text-amber-200'
              : 'bg-white/[0.04] border-white/[0.09] text-amber-200'
        }`}
      >
        <div className="flex items-start gap-1.5 text-[11px] font-bold leading-snug">
          {isReady ? (
            <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-emerald-400" aria-hidden="true" />
          ) : showCheckingSpinner ? (
            <Loader2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-brand-orange animate-spin" aria-hidden="true" />
          ) : (
            <CalendarClock className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-brand-orange" aria-hidden="true" />
          )}
          <span className="line-clamp-2">
            {showCheckingSpinner && info.precision === 'unknown' ? t.favorites.wishlistCheckingDate : primaryDateText}
          </span>
        </div>

        {(secondaryChip || addedLabel) && (
          <div className="flex items-center justify-between gap-1.5 flex-wrap pt-0.5">
            {secondaryChip && (
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-extrabold ${
                  info.status === 'today'
                    ? 'bg-brand-orange/25 text-amber-200'
                    : 'bg-amber-500/15 text-amber-300'
                }`}
              >
                <Clock className="w-2.5 h-2.5 flex-shrink-0" aria-hidden="true" />
                <span>{secondaryChip}</span>
              </span>
            )}
            {addedLabel && (
              <span className="text-[10px] text-zinc-400 font-medium truncate">{addedLabel}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
