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
} from 'lucide-react';
import { useMediaStore, AppPage } from '../stores/useMediaStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useTranslation } from '../i18n';
import appLogo from '../assets/logo.png';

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
  const { t } = useTranslation();

  const showBack =
    navIndex > 0 &&
    (currentPage === 'details' ||
      currentPage === 'search' ||
      currentPage === 'history' ||
      currentPage === 'collections' ||
      currentPage === 'browser');

  return (
    <header
      className="sticky top-0 z-40 flex items-center justify-between px-3.5 py-2.5 bg-[#0B070A]/92 backdrop-blur-xl border-b border-white/[0.08]"
      style={{ paddingTop: 'max(0.625rem, env(safe-area-inset-top))' }}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {showBack ? (
          <button
            onClick={goBack}
            aria-label={t.common.back}
            className="w-10 h-10 rounded-xl flex items-center justify-center bg-white/[0.06] active:scale-95 text-white transition-transform"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        ) : null}
        <button
          onClick={() => setPage('home')}
          className="flex items-center gap-2.5 min-w-0 active:opacity-80"
        >
          <div className="logo-ring w-9 h-9 rounded-full p-[2px] shrink-0">
            <img
              src={appLogo}
              alt="HDREZKA"
              className="w-full h-full rounded-full object-cover"
            />
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-display font-black text-base tracking-tight text-white truncate">
              HDREZKA
            </span>
            <span className="logo-pill px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white/90">
              Android
            </span>
          </div>
        </button>
      </div>

      <div className="flex items-center gap-1.5">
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
            onClick={onSyncNow}
            aria-label={t.sync.syncNow}
            className="w-10 h-10 rounded-xl flex items-center justify-center bg-white/[0.06] active:scale-95 text-white/85 transition-transform"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin text-[#FF7A00]' : ''}`} />
          </button>
        )}
        <button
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
      activePages: ['catalog', 'films', 'series', 'cartoons', 'animation', 'search'],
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
      activePages: ['favorites', 'history', 'collections'],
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
      className="fixed bottom-0 left-0 right-0 z-40 bg-[#0E090D]/95 backdrop-blur-xl border-t border-white/[0.09] px-1.5 pt-1.5"
      style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
    >
      <div className="grid grid-cols-5 gap-1 max-w-lg mx-auto">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = tab.activePages.includes(currentPage);
          return (
            <button
              key={tab.id}
              onClick={tab.onClick}
              className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-xl transition-all active:scale-95 ${
                isActive
                  ? 'text-white bg-gradient-to-br from-[#FF124F]/25 via-[#FF333D]/20 to-[#FF7A00]/25 border border-[#FF333D]/35'
                  : 'text-white/55 hover:text-white/85'
              }`}
            >
              <Icon className={`w-5 h-5 ${isActive ? 'text-[#FF4D4D]' : ''}`} />
              <span className="text-[10px] font-semibold leading-tight truncate max-w-full">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
