import React, { useEffect, useMemo, useState } from 'react';
import { Bell, RefreshCw, CalendarClock, CheckCircle2, Compass } from 'lucide-react';
import { WishlistCard } from '../components/WishlistCard';
import { MobileLibrarySwitcher } from '../components/MobileNav';
import { useMediaStore } from '../stores/useMediaStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { WishlistItem } from '../../shared/types';
import { sortWishlistItems } from '../../shared/utils';
import { useTranslation } from '../i18n';

const EMPTY_WISHLIST: WishlistItem[] = [];

export const WishlistPage: React.FC = () => {
  const { openDetails, setPage } = useMediaStore();
  const wishlist = useSettingsStore((s) => s.settings.wishlist) ?? EMPTY_WISHLIST;
  const isCheckingWishlist = useSettingsStore((s) => s.isCheckingWishlist);
  const removeFromWishlist = useSettingsStore((s) => s.removeFromWishlist);
  const enrichWishlistDates = useSettingsStore((s) => s.enrichWishlistDates);
  const checkWishlistReleases = useSettingsStore((s) => s.checkWishlistReleases);
  const { t } = useTranslation();
  const [filterType, setFilterType] = useState<string>('all');

  useEffect(() => {
    enrichWishlistDates();
  }, [enrichWishlistDates]);

  const sortedWishlist = useMemo(() => sortWishlistItems(wishlist), [wishlist]);
  const filtered = useMemo(
    () => (filterType === 'all' ? sortedWishlist : sortedWishlist.filter((item) => item.type === filterType)),
    [sortedWishlist, filterType]
  );
  const readyCount = useMemo(() => wishlist.filter((item) => Boolean(item.notifiedAt)).length, [wishlist]);

  const typeCounts = useMemo(() => {
    const counts: Record<string, number> = { all: wishlist.length, films: 0, series: 0, cartoons: 0, animation: 0 };
    for (const item of wishlist) {
      if (item.type in counts) counts[item.type] += 1;
    }
    return counts;
  }, [wishlist]);

  const handleOpenWishlistItem = (item: WishlistItem) => {
    openDetails(item.url || item.mediaId, {
      id: item.mediaId,
      title: item.title,
      origTitle: item.origTitle,
      poster: item.poster,
      type: item.type,
      year: item.year,
      url: item.url || item.mediaId,
    });
  };

  const filterTabs = [
    { id: 'all', label: t.favorites.all },
    { id: 'films', label: t.favorites.films },
    { id: 'series', label: t.favorites.series },
    { id: 'cartoons', label: t.favorites.cartoons },
    { id: 'animation', label: t.favorites.animation },
  ];

  return (
    <div className="w-full max-w-6xl mx-auto pb-16 text-left select-none animate-fadeIn">
      <MobileLibrarySwitcher />

      {/* Header */}
      <div className="flex flex-col gap-4 mb-6 pb-5 border-b border-white/[0.08]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-display text-2xl md:text-3xl font-black text-white flex items-center gap-3">
              <span className="w-10 h-10 rounded-2xl play-squircle flex items-center justify-center flex-shrink-0">
                <Bell className="w-5 h-5 text-white" />
              </span>
              <span className="truncate">{t.favorites.wishlist}</span>
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 mt-1.5 leading-relaxed">
              {t.favorites.wishlistSubtitle}
            </p>
          </div>

          {/* Primary Actions — always visible, never clipped */}
          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap flex-shrink-0">
            {wishlist.length > 0 && (
              <button
                type="button"
                disabled={isCheckingWishlist}
                onClick={() =>
                  checkWishlistReleases({
                    force: true,
                    onOpenMedia: handleOpenWishlistItem,
                  })
                }
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.12] text-xs font-bold text-zinc-100 hover:text-white disabled:opacity-50 whitespace-nowrap cursor-pointer transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-brand-orange ${isCheckingWishlist ? 'animate-spin' : ''}`} />
                <span>{isCheckingWishlist ? t.favorites.wishlistChecking : t.favorites.wishlistCheckNow}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setPage('upcoming')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl btn-ember text-white text-xs font-extrabold whitespace-nowrap cursor-pointer active:scale-95 transition-transform"
            >
              <Compass className="w-3.5 h-3.5" />
              <span>{t.favorites.wishlistBrowseUpcoming}</span>
            </button>
          </div>
        </div>

        {/* Summary Badges + Filter Pills */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {filterTabs.map((tab) => {
              const count = typeCounts[tab.id] ?? 0;
              const isActive = filterType === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setFilterType(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                    isActive
                      ? 'btn-ember text-white'
                      : 'bg-white/[0.05] text-zinc-300 hover:text-white hover:bg-white/[0.1] border border-white/[0.08]'
                  }`}
                >
                  <span>{tab.label}</span>
                  {count > 0 && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold tabular-nums ${
                        isActive ? 'bg-white/25 text-white' : 'bg-white/[0.08] text-zinc-400'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {wishlist.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.05] border border-white/[0.08] text-zinc-300 font-semibold tabular-nums">
                <CalendarClock className="w-3.5 h-3.5 text-brand-orange" aria-hidden="true" />
                <span>
                  {wishlist.length} {t.favorites.wishlistCount}
                </span>
              </span>
              {readyCount > 0 && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-emerald-300 font-bold tabular-nums">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  <span>
                    {readyCount} {t.favorites.wishlistReadyCount}
                  </span>
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* List / Empty State */}
      {wishlist.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-zinc-500">
          <div className="w-16 h-16 rounded-3xl cinema-panel flex items-center justify-center mb-4">
            <CalendarClock className="w-7 h-7 text-brand-orange" />
          </div>
          <p className="font-display text-base font-black text-zinc-200">{t.favorites.wishlistEmptyTitle}</p>
          <p className="text-xs text-zinc-400 mt-1.5 max-w-sm text-center leading-relaxed">
            {t.favorites.wishlistEmptyDesc}
          </p>
          <button
            type="button"
            onClick={() => setPage('upcoming')}
            className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-full btn-ember text-white text-xs font-extrabold cursor-pointer active:scale-95 transition-transform"
          >
            <CalendarClock className="w-4 h-4" />
            <span>{t.favorites.wishlistBrowseUpcoming}</span>
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-zinc-500">
          <div className="w-14 h-14 rounded-3xl cinema-panel flex items-center justify-center mb-3.5">
            <CalendarClock className="w-6 h-6 text-brand-orange" />
          </div>
          <p className="font-display text-sm font-black text-zinc-200">{t.catalog.noItems}</p>
          <button
            type="button"
            onClick={() => setFilterType('all')}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.12] text-xs font-bold text-zinc-200 hover:text-white cursor-pointer"
          >
            <span>{t.favorites.all}</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {filtered.map((item) => (
            <WishlistCard key={item.mediaId} item={item} onRemove={removeFromWishlist} />
          ))}
        </div>
      )}
    </div>
  );
};
