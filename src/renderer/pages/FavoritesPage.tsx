import React, { useState, useEffect } from 'react';
import { Heart, Bell, RefreshCw, X, CheckCircle2, CalendarClock } from 'lucide-react';
import { MediaCard } from '../components/MediaCard';
import { MobileLibrarySwitcher } from '../components/MobileNav';
import { useMediaStore } from '../stores/useMediaStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { MediaItem, WishlistItem } from '../../shared/types';
import { useTranslation } from '../i18n';

const EMPTY_WISHLIST: WishlistItem[] = [];

export const FavoritesPage: React.FC = () => {
  const { favorites, loadFavorites, openDetails } = useMediaStore();
  const wishlist = useSettingsStore((s) => s.settings.wishlist) ?? EMPTY_WISHLIST;
  const isCheckingWishlist = useSettingsStore((s) => s.isCheckingWishlist);
  const removeFromWishlist = useSettingsStore((s) => s.removeFromWishlist);
  const checkWishlistReleases = useSettingsStore((s) => s.checkWishlistReleases);
  const { t } = useTranslation();
  const [filterType, setFilterType] = useState<string>('all');

  useEffect(() => {
    loadFavorites();
  }, []);

  const isWishlistTab = filterType === 'wishlist';
  const filtered = favorites.filter((f) => {
    if (filterType === 'all') return true;
    return f.type === filterType;
  });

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
    { id: 'wishlist', label: wishlist.length > 0 ? `${t.favorites.wishlist} (${wishlist.length})` : t.favorites.wishlist },
    { id: 'films', label: t.favorites.films },
    { id: 'series', label: t.favorites.series },
    { id: 'cartoons', label: t.favorites.cartoons },
    { id: 'animation', label: t.favorites.animation },
  ];

  return (
    <div className="w-full pb-16 text-left select-none animate-fadeIn">
      <MobileLibrarySwitcher />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8 pb-5 border-b border-white/[0.06]">
        <div>
          <h1 className="font-display text-2xl md:text-3xl font-black text-white flex items-center gap-3">
            <span className="w-9 h-9 rounded-2xl play-squircle flex items-center justify-center flex-shrink-0">
              <Heart className="w-4 h-4 text-white fill-white" />
            </span>
            <span>{t.favorites.title}</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-1.5">
            {favorites.length} {t.favorites.savedCount}
          </p>
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
          {filterTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={filterType === tab.id}
              onClick={() => setFilterType(tab.id)}
              className={`px-4 py-2 rounded-full text-xs font-bold whitespace-nowrap cursor-pointer ${
                filterType === tab.id
                  ? 'btn-ember text-white'
                  : 'bg-white/[0.05] text-zinc-300 hover:text-white hover:bg-white/[0.1] border border-white/[0.08]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Grid */}
      {isWishlistTab ? (
        <div className="space-y-5">
          {wishlist.length > 0 && (
            <div className="flex items-center justify-between flex-wrap gap-3">
              <p className="text-xs text-zinc-400">
                {t.favorites.wishlistEmptyDesc}
              </p>
              <button
                type="button"
                disabled={isCheckingWishlist}
                onClick={() =>
                  checkWishlistReleases({
                    force: true,
                    onOpenMedia: handleOpenWishlistItem,
                  })
                }
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.12] text-xs font-bold text-zinc-200 hover:text-white disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-brand-orange ${isCheckingWishlist ? 'animate-spin' : ''}`} />
                <span>{isCheckingWishlist ? t.favorites.wishlistChecking : t.favorites.wishlistCheckNow}</span>
              </button>
            </div>
          )}

          {wishlist.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-28 text-zinc-500">
              <div className="w-16 h-16 rounded-3xl cinema-panel flex items-center justify-center mb-4">
                <Bell className="w-7 h-7 text-brand-orange" />
              </div>
              <p className="font-display text-base font-black text-zinc-200">{t.favorites.wishlistEmptyTitle}</p>
              <p className="text-xs text-zinc-400 mt-1.5 max-w-sm text-center leading-relaxed">
                {t.favorites.wishlistEmptyDesc}
              </p>
            </div>
          ) : (
            <div className="cinema-grid">
              {wishlist.map((item) => {
                const asMediaItem: MediaItem = {
                  id: item.mediaId,
                  title: item.title,
                  origTitle: item.origTitle,
                  poster: item.poster,
                  type: item.type,
                  year: item.year,
                  url: item.url || item.mediaId,
                };
                const isReady = Boolean(item.notifiedAt);
                return (
                  <div key={item.mediaId} className="flex flex-col items-center gap-2 relative group">
                    <div className="relative">
                      <MediaCard item={asMediaItem} />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeFromWishlist(item.mediaId);
                        }}
                        aria-label={t.favorites.wishlistRemove}
                        title={t.favorites.wishlistRemove}
                        className="absolute top-2 right-2 z-20 p-1.5 rounded-full bg-black/75 hover:bg-rose-600/90 border border-white/15 text-zinc-200 hover:text-white opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                        isReady
                          ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                          : 'bg-amber-500/10 border-amber-400/30 text-amber-300'
                      }`}
                    >
                      {isReady ? (
                        <>
                          <CheckCircle2 className="w-3 h-3 flex-shrink-0" />
                          <span>
                            {t.favorites.wishlistReady}
                            {item.notifiedQuality ? ` (${item.notifiedQuality})` : ''}
                          </span>
                        </>
                      ) : (
                        <>
                          <CalendarClock className="w-3 h-3 flex-shrink-0" />
                          <span className="truncate max-w-[160px]">
                            {item.releaseDate || t.favorites.wishlistWaiting}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-28 text-zinc-500">
          <div className="w-16 h-16 rounded-3xl cinema-panel flex items-center justify-center mb-4">
            <Heart className="w-7 h-7 text-brand-crimson" />
          </div>
          <p className="font-display text-base font-black text-zinc-200">{t.favorites.emptyTitle}</p>
          <p className="text-xs text-zinc-400 mt-1.5 max-w-sm text-center leading-relaxed">
            {t.favorites.emptyDesc}
          </p>
        </div>
      ) : (
        <div className="cinema-grid">
          {filtered.map((fav) => {
            const asMediaItem: MediaItem = {
              id: fav.mediaId,
              title: fav.title,
              origTitle: fav.origTitle,
              poster: fav.poster,
              type: fav.type,
              year: fav.year,
              rating: fav.rating,
              url: fav.mediaId,
            };
            return (
              <div key={fav.mediaId} className="flex justify-center">
                <MediaCard item={asMediaItem} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
