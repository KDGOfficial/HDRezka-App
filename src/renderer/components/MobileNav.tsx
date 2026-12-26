import React from 'react';
import {
  Home,
  Film,
  Sparkles,
  Heart,
  Settings,
  Search,
  ChevronLeft,
  RefreshCw,
  Layers,
  History,
  Users,
  Bell,
} from 'lucide-react';
import { useMediaStore, AppPage } from '../stores/useMediaStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useWatchTogetherStore } from '../stores/useWatchTogetherStore';
import { EpisodeReminderItem, WishlistItem } from '../../shared/types';
import { useTranslation } from '../i18n';
import appLogo from '../assets/logo.png';

const EMPTY_WISHLIST: WishlistItem[] = [];
const EMPTY_EPISODE_REMINDERS: EpisodeReminderItem[] = [];

interface MobileTopBarProps {
  onSyncNow?: () => void;
  isSyncing?: boolean;
  syncEnabled?: boolean;
}

export const MobileTopBar: React.FC<MobileTopBarProps> = ({
  onSyncNow,
  isSyncing = false,
  syncEnabled = false,
}) => {
  const { currentPage, goBack, setPage, navIndex } = useMediaStore();
  const { activeProfile, setProfileModalOpen } = useSettingsStore();
  const wtRoom = useWatchTogetherStore((s) => s.room);
  const { t } = useTranslation();

  const showBack =
    navIndex > 0 &&
    (currentPage === 'details' ||
      currentPage === 'search' ||
      currentPage === 'history' ||
      currentPage === 'collections' ||
      currentPage === 'wishlist' ||
      currentPage === 'watchTogether' ||
      currentPage === 'browser');

  return (
    <header
      className="mobile-top-bar sticky top-0 z-40 flex items-center justify-between gap-2 px-3.5 py-2 bg-[#0B070A]/92 backdrop-blur-xl border-b border-white/[0.08]"
      style={{
        paddingTop: 'max(0.5rem, env(safe-area-inset-top))',
        paddingLeft: 'max(0.875rem, env(safe-area-inset-left))',
        paddingRight: 'max(0.875rem, env(safe-area-inset-right))',
      }}
    >
      <div className="flex items-center gap-2 min-w-0">
        {showBack ? (
          <button
            type="button"
            onClick={goBack}
            aria-label={t.common.back}
            className="w-10 h-10 rounded-xl flex items-center justify-center bg-white/[0.06] active:scale-95 text-white transition-transform shrink-0"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setPage('home')}
          className="flex items-center gap-2 min-w-0 active:opacity-80"
        >
          <div className="logo-ring w-8 h-8 sm:w-9 sm:h-9 rounded-full p-[2px] shrink-0">
            <img
              src={appLogo}
              alt="HDREZKA"
              className="w-full h-full rounded-full object-cover"
            />
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-display font-black text-sm sm:text-base tracking-tight text-white truncate">
              HDREZKA
            </span>
            <span className="hidden min-[360px]:inline-flex logo-pill px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white/90 shrink-0">
              Android
            </span>
          </div>
        </button>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setProfileModalOpen(true)}
          aria-label={t.profiles.switchBtn}
          title={t.profiles.switchBtn}
          className="h-10 px-2.5 rounded-xl flex items-center gap-1.5 bg-white/[0.06] active:scale-95 text-white transition-transform"
        >
          <span
            className="w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold text-white"
            style={{ background: activeProfile?.avatarColor || '#FF333D' }}
          >
            {activeProfile?.avatarEmoji || (activeProfile?.name || 'U').slice(0, 1).toUpperCase()}
          </span>
        </button>
        {syncEnabled && !activeProfile?.localOnly && onSyncNow && (
          <button
            type="button"
            onClick={onSyncNow}
            aria-label={t.sync.syncNow}
            className="w-10 h-10 rounded-xl flex items-center justify-center bg-white/[0.06] active:scale-95 text-white/85 transition-transform"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin text-[#FF7A00]' : ''}`} />
          </button>
        )}
        <button
          type="button"
          onClick={() => setPage('watchTogether')}
          aria-label={t.nav.watchTogether}
          title={t.nav.watchTogether}
          className={`relative w-10 h-10 rounded-xl flex items-center justify-center active:scale-95 transition-transform ${
            currentPage === 'watchTogether' || wtRoom
              ? 'bg-brand-ember/25 text-brand-orange border border-brand-ember/40'
              : 'bg-white/[0.06] text-white'
          }`}
        >
          <Users className="w-4 h-4" />
          {wtRoom && (
            <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-400" />
          )}
        </button>
        <button
          type="button"
          onClick={() => setPage('search')}
          aria-label={t.nav.search}
          className="w-10 h-10 rounded-xl flex items-center justify-center bg-white/[0.06] active:scale-95 text-white transition-transform"
        >
          <Search className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};

export const MobileBottomNav: React.FC = () => {
  const { currentPage, setPage } = useMediaStore();
  const { t } = useTranslation();

  const tabs: Array<{
    id: AppPage;
    label: string;
    icon: React.FC<{ className?: string }>;
    onClick: () => void;
    activePages: AppPage[];
  }> = [
    {
      id: 'home',
      label: t.nav.home,
      icon: Home,
      onClick: () => setPage('home'),
      activePages: ['home'],
    },
    {
      id: 'films',
      label: t.nav.films,
      icon: Film,
      onClick: () => setPage('films'),
      activePages: ['catalog', 'films', 'series', 'cartoons', 'animation', 'upcoming', 'search'],
    },
    {
      id: 'whatToWatch',
      label: t.nav.whatToWatch,
      icon: Sparkles,
      onClick: () => setPage('whatToWatch'),
      activePages: ['whatToWatch'],
    },
    {
      id: 'favorites',
      label: t.nav.favorites,
      icon: Heart,
      onClick: () => setPage('favorites'),
      activePages: ['favorites', 'wishlist', 'history', 'collections'],
    },
    {
      id: 'settings',
      label: t.nav.settings,
      icon: Settings,
      onClick: () => setPage('settings'),
      activePages: ['settings'],
    },
  ];

  return (
    <nav
      aria-label={t.nav.mainNavigation}
      className="mobile-bottom-nav fixed bottom-0 left-0 right-0 z-40 bg-[#0E090D]/95 backdrop-blur-xl border-t border-white/[0.09] px-1.5 pt-1.5"
      style={{
        paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))',
        paddingLeft: 'max(0.375rem, env(safe-area-inset-left))',
        paddingRight: 'max(0.375rem, env(safe-area-inset-right))',
      }}
    >
      <div className="grid grid-cols-5 gap-1 max-w-xl mx-auto">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = tab.activePages.includes(currentPage);
          return (
            <button
              key={tab.id}
              type="button"
              onClick={tab.onClick}
              aria-current={isActive ? 'page' : undefined}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-xl transition-all active:scale-95 ${
                isActive
                  ? 'text-white bg-gradient-to-br from-[#FF124F]/25 via-[#FF333D]/20 to-[#FF7A00]/25 border border-[#FF333D]/35'
                  : 'text-white/55 hover:text-white/85'
              }`}
            >
              <Icon className={`w-5 h-5 ${isActive ? 'text-[#FF4D4D]' : ''}`} />
              <span className="mobile-bottom-nav-label text-[10px] font-semibold leading-tight truncate max-w-full">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export const MobileLibrarySwitcher: React.FC = () => {
  const { currentPage, setPage } = useMediaStore();
  const wishlist = useSettingsStore((s) => s.settings.wishlist) ?? EMPTY_WISHLIST;
  const episodeReminders = useSettingsStore((s) => s.settings.episodeReminders) ?? EMPTY_EPISODE_REMINDERS;
  const { t } = useTranslation();

  const items: Array<{ id: AppPage; label: string; icon: React.FC<{ className?: string }>; badge?: number }> = [
    { id: 'favorites', label: t.nav.favorites, icon: Heart },
    { id: 'wishlist', label: t.nav.wishlist, icon: Bell, badge: wishlist.length + episodeReminders.length },
    { id: 'collections', label: t.nav.collections, icon: Layers },
    { id: 'history', label: t.nav.history, icon: History },
  ];

  return (
    <div className="mobile-library-switcher hidden mb-4 p-1 rounded-2xl cinema-panel grid-cols-4 gap-1">
      {items.map((item) => {
        const Icon = item.icon;
        const active = currentPage === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setPage(item.id)}
            aria-current={active ? 'page' : undefined}
            className={`relative flex flex-col min-[440px]:flex-row items-center justify-center gap-0.5 min-[440px]:gap-1.5 py-1.5 min-[440px]:py-2 px-1 rounded-xl text-[10px] min-[440px]:text-[11px] font-bold transition-all active:scale-95 min-w-0 ${
              active ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate max-w-full leading-tight">{item.label}</span>
            {item.badge ? (
              <span
                className={`min-[440px]:static absolute top-1 right-1 px-1 py-0.2 rounded-full text-[9px] font-extrabold tabular-nums leading-tight ${
                  active ? 'bg-white/25 text-white' : 'bg-amber-500/20 text-amber-300'
                }`}
              >
                {item.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
};
