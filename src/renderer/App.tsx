import React, { useEffect } from 'react';
import { Sparkles } from 'lucide-react';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { MobileTopBar, MobileBottomNav } from './components/MobileNav';
import { VideoPlayer } from './components/VideoPlayer';
import { CollectionModal } from './components/CollectionModal';
import { UpdateModal } from './components/UpdateModal';
import { WhatsNewModal } from './components/WhatsNewModal';
import { InterestsModal } from './components/InterestsModal';
import { StartupSplash } from './components/StartupSplash';
import { useMediaStore, AppPage } from './stores/useMediaStore';
import { usePlayerStore } from './stores/usePlayerStore';
import { useSettingsStore } from './stores/useSettingsStore';
import { useTranslation } from './i18n';
import { APP_VERSION } from '../shared/constants';
import { isMobileUI, isCapacitorNative } from '../shared/platform';

// Pages
import { HomePage } from './pages/HomePage';
import { WhatToWatchPage } from './pages/WhatToWatchPage';
import { CatalogPage } from './pages/CatalogPage';
import { DetailsPage } from './pages/DetailsPage';
import { SearchPage } from './pages/SearchPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { CollectionsPage } from './pages/CollectionsPage';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { BrowserPage } from './pages/BrowserPage';

export const App: React.FC = () => {
  const {
    currentPage,
    lastContentPage,
    selectedMediaId,
    pendingScrollTop,
    clearPendingScroll,
    goBack,
    goForward,
    loadFavorites,
    loadWatchHistory,
    splashDone,
  } = useMediaStore();
  const {
    settings,
    settingsLoaded,
    loadSettings,
    updateInfo,
    updateProgress,
    updateScheduledOnExit,
    isUpdateModalOpen,
    setUpdateModalOpen,
    isInterestsModalOpen,
    setInterestsModalOpen,
    isFindingMirrors,
    isCheckingMirrors,
  } = useSettingsStore();
  const isSearchingMirrors = isFindingMirrors || isCheckingMirrors;
  const { t } = useTranslation();
  const [isWhatsNewOpen, setIsWhatsNewOpen] = React.useState(false);
  const [whatsNewChecked, setWhatsNewChecked] = React.useState(false);
  const [isMobile, setIsMobile] = React.useState(() => isMobileUI());
  const [isSyncingNow, setIsSyncingNow] = React.useState(false);
  const promptedInterestsRef = React.useRef(false);
  const mainScrollRef = React.useRef<HTMLElement>(null);
  const lastMouseNavRef = React.useRef(0);

  // Track responsive mobile mode
  useEffect(() => {
    const onResize = () => setIsMobile(isMobileUI());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Android hardware back button handling
  useEffect(() => {
    if (!isCapacitorNative()) return;
    let removeListener: (() => void) | undefined;
    import('@capacitor/app')
      .then(({ App: CapApp }) => {
        CapApp.addListener('backButton', ({ canGoBack }) => {
          if (usePlayerStore.getState().isOpen) {
            usePlayerStore.getState().closePlayer();
            return;
          }
          const st = useMediaStore.getState();
          if (st.navIndex > 0) {
            st.goBack();
            return;
          }
          if (!canGoBack) {
            CapApp.minimizeApp().catch(() => {});
          }
        }).then((handle) => {
          removeListener = () => handle.remove();
        });
      })
      .catch(() => {});
    return () => {
      removeListener?.();
    };
  }, []);

  // Live Auto-Sync (PC <-> Android): refresh watch history & favorites when remote changes arrive + periodic sync
  useEffect(() => {
    const unsubSync = window.api?.onSyncUpdated?.(() => {
      loadWatchHistory();
      loadFavorites();
    });

    const triggerSync = async () => {
      if (!useSettingsStore.getState().settings.sync?.enabled) return;
      if (!window.api?.syncNow) return;
      setIsSyncingNow(true);
      try {
        await window.api.syncNow();
        await loadWatchHistory();
        await loadFavorites();
      } catch {} finally {
        setIsSyncingNow(false);
      }
    };

    const syncIntervalSec = Math.max(15, settings.sync?.autoSyncIntervalSec || 30);
    let syncTimer: ReturnType<typeof setInterval> | null = null;
    if (settings.sync?.enabled) {
      triggerSync();
      syncTimer = setInterval(triggerSync, syncIntervalSec * 1000);
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubSync?.();
      if (syncTimer) clearInterval(syncTimer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [settings.sync?.enabled, settings.sync?.autoSyncIntervalSec, loadWatchHistory, loadFavorites]);

  // Restore scroll position after page/history transitions (keeps scroll intact when returning from Details)
  useEffect(() => {
    if (pendingScrollTop === null) return;
    const target = pendingScrollTop;
    clearPendingScroll();
    requestAnimationFrame(() => {
      if (mainScrollRef.current) {
        mainScrollRef.current.scrollTo({ top: target, behavior: 'instant' as ScrollBehavior });
      }
    });
  }, [currentPage, pendingScrollTop, clearPendingScroll]);

  // Mouse4 / Mouse5 (Back / Forward) navigation via both Electron app-command and DOM mouseup
  useEffect(() => {
    const triggerNav = (dir: 'back' | 'forward') => {
      if (usePlayerStore.getState().isOpen) return;
      const now = Date.now();
      if (now - lastMouseNavRef.current < 120) return;
      lastMouseNavRef.current = now;
      if (dir === 'back') goBack();
      else goForward();
    };

    const unsubAppNav = window.api?.onAppNavigate?.((dir) => triggerNav(dir));
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        triggerNav('back');
      } else if (e.button === 4) {
        e.preventDefault();
        triggerNav('forward');
      }
    };
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      unsubAppNav?.();
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [goBack, goForward]);

  // Prompt user once about their favorite genres/categories after splash finishes and onboarding hasn't been completed yet
  useEffect(() => {
    if (!splashDone || !settingsLoaded || !whatsNewChecked || promptedInterestsRef.current) return;
    if (isWhatsNewOpen || isUpdateModalOpen || isInterestsModalOpen) return;
    if (!settings.interests?.onboardingCompleted) {
      promptedInterestsRef.current = true;
      setInterestsModalOpen(true);
    }
  }, [
    splashDone,
    settingsLoaded,
    whatsNewChecked,
    settings.interests?.onboardingCompleted,
    isWhatsNewOpen,
    isUpdateModalOpen,
    isInterestsModalOpen,
    setInterestsModalOpen,
  ]);

  // Apply light / dark / system color-scheme cleanly and listen for OS changes
  useEffect(() => {
    const applyTheme = () => {
      delete document.documentElement.dataset.palette;
      const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
      const mode = settings.theme === 'light' ? 'light' : settings.theme === 'system' ? 'system' : 'dark';
      if (mode === 'system') {
        try { localStorage.removeItem('color-scheme'); } catch {}
        if (meta) meta.content = 'light dark';
      } else {
        try { localStorage.setItem('color-scheme', mode); } catch {}
        if (meta) meta.content = mode;
      }
      const prefersLight = window.matchMedia?.('(prefers-color-scheme: light)').matches;
      const resolved = mode === 'system' ? (prefersLight ? 'light' : 'dark') : mode;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.classList.toggle('dark', resolved === 'dark');
    };

    applyTheme();
    const mql = window.matchMedia?.('(prefers-color-scheme: light)');
    const onSystemChange = () => {
      if (settings.theme === 'system') applyTheme();
    };
    mql?.addEventListener?.('change', onSystemChange);
    return () => mql?.removeEventListener?.('change', onSystemChange);
  }, [settings.theme]);

  useEffect(() => {
    loadSettings().then(() => {
      useSettingsStore.getState().findOnlineMirrors();
    });
    loadFavorites();
    loadWatchHistory();

    // Check if the application was just updated and show What's New modal
    const checkUpdateFlag = async () => {
      try {
        let justUpdated = false;
        if (window.api?.checkJustUpdated) {
          justUpdated = await window.api.checkJustUpdated();
        }
        const lastSeen = localStorage.getItem('hdrezka_seen_version');
        if (justUpdated || (lastSeen && lastSeen !== APP_VERSION)) {
          setIsWhatsNewOpen(true);
        }
        localStorage.setItem('hdrezka_seen_version', APP_VERSION);
      } finally {
        setWhatsNewChecked(true);
      }
    };
    checkUpdateFlag();

    // Refresh & prune mirrors every 5 minutes
    const mirrorInterval = setInterval(() => {
      useSettingsStore.getState().findOnlineMirrors();
    }, 5 * 60 * 1000);

    // Check for updates periodically every 30 minutes (downloads/modals suppressed if user opted out)
    const interval = setInterval(() => {
      const st = useSettingsStore.getState();
      st.runAutoUpdateCheck('periodic', !usePlayerStore.getState().isOpen).catch(() => {});
    }, 30 * 60 * 1000);
    return () => {
      clearInterval(mirrorInterval);
      clearInterval(interval);
    };
  }, []);

  const renderContentPage = (page: Exclude<AppPage, 'details'>) => {
    switch (page) {
      case 'home':
        return <HomePage />;
      case 'whatToWatch':
        return <WhatToWatchPage />;
      case 'catalog':
        return <CatalogPage key="catalog" initialType="films" />;
      case 'films':
        return <CatalogPage key="films" initialType="films" />;
      case 'series':
        return <CatalogPage key="series" initialType="series" />;
      case 'cartoons':
        return <CatalogPage key="cartoons" initialType="cartoons" />;
      case 'animation':
        return <CatalogPage key="animation" initialType="animation" />;
      case 'erotica':
        return <CatalogPage key="erotica" initialType="erotica" />;
      case 'collections':
        return <CollectionsPage />;
      case 'favorites':
        return <FavoritesPage />;
      case 'history':
        return <HistoryPage />;
      case 'search':
        return <SearchPage />;
      case 'browser':
        return <BrowserPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <HomePage />;
    }
  };

  const handleManualSync = async () => {
    if (!window.api?.syncNow || isSyncingNow) return;
    setIsSyncingNow(true);
    try {
      await window.api.syncNow();
      await loadWatchHistory();
      await loadFavorites();
    } catch {} finally {
      setIsSyncingNow(false);
    }
  };

  return (
    <div className="flex flex-col h-screen h-[100dvh] w-screen w-[100dvw] bg-dark-void text-white overflow-hidden">
      {/* Frameless Integrated TitleBar (Desktop) or Mobile Top Bar (Android) */}
      {isMobile ? (
        <MobileTopBar
          onSyncNow={handleManualSync}
          isSyncing={isSyncingNow}
          syncEnabled={Boolean(settings.sync?.enabled)}
        />
      ) : (
        <TitleBar />
      )}

      {/* Global Update Notification Strip */}
      {updateInfo?.hasUpdate && settings.app?.checkUpdatesOnStart && !isUpdateModalOpen && (() => {
        const isDownloading = updateProgress?.status === 'downloading';
        const isReady = updateProgress?.status === 'ready';
        const pct = Math.min(100, Math.max(0, updateProgress?.percent ?? 0));
        const bannerText = isDownloading
          ? t.header.updateDownloadingBanner
              .replace('{version}', updateInfo.latestVersion)
              .replace('{percent}', String(pct))
          : isReady
            ? `${t.header.updateReadyBanner.replace('{version}', updateInfo.latestVersion)}${updateScheduledOnExit ? t.updateModal.bannerOnExitSuffix : ''}`
            : t.header.updateBanner.replace('{version}', updateInfo.latestVersion);
        const ctaLabel = isDownloading
          ? t.header.updateDetails
          : isReady
            ? t.header.updateNow
            : t.header.downloadUpdateBtn;

        return (
          <div className="btn-ember relative overflow-hidden px-6 py-2 flex items-center justify-between text-xs font-semibold z-30 select-none border-b border-white/15">
            <div className="flex items-center gap-2.5 min-w-0">
              <Sparkles className="w-4 h-4 text-[#FFE29A] animate-pulse flex-shrink-0" aria-hidden="true" />
              <span className="truncate">{bannerText}</span>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0 ml-4">
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                className="px-3.5 py-1 rounded-full bg-white text-[#140A0E] font-extrabold text-[11px] hover:bg-amber-50 transition-all shadow-md active:scale-95 cursor-pointer"
              >
                {ctaLabel}
              </button>
            </div>
            {isDownloading && (
              <div
                className="absolute bottom-0 left-0 h-[2px] bg-white/80 transition-[width] duration-200 pointer-events-none"
                style={{ width: `${pct}%` }}
              />
            )}
          </div>
        );
      })()}

      {/* Main Cinema Layout */}
      <div className="flex flex-1 overflow-hidden">
        {/* Collapsible Navigation Rail (Desktop only) */}
        {!isMobile && <Sidebar />}

        {/* Right Cinema Viewport */}
        <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden cinema-canvas">
          {/* Translucent Floating Command Header (Desktop only) */}
          {!isMobile && <Header />}

          {/* Main Scrollable Cinema Canvas (keeps previous listing page mounted when viewing Details so filters & state never reset) */}
          <main
            ref={mainScrollRef}
            data-main-scroll
            className={
              isMobile
                ? 'flex-1 overflow-y-auto px-3.5 pt-3 pb-24 scroll-smooth'
                : 'flex-1 overflow-y-auto px-7 lg:px-9 py-6 scroll-smooth'
            }
          >
            <div className={currentPage === 'details' ? 'hidden' : ''}>
              <div key={lastContentPage} className="page-stage-enter">
                {renderContentPage(lastContentPage)}
              </div>
            </div>
            {currentPage === 'details' && (
              <div key={selectedMediaId || 'details'} className="page-stage-enter">
                <DetailsPage />
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Floating circular indicator when user selected a page/item while mirrors are still searching */}
      {isSearchingMirrors && currentPage !== 'settings' && (
        <div
          role="status"
          aria-live="polite"
          className="toast-enter fixed bottom-5 right-5 z-40 inline-flex items-center gap-2.5 px-4 py-2.5 rounded-full cinema-glass border border-brand-ember/45 shadow-elevated text-xs font-bold text-zinc-100 pointer-events-none select-none"
        >
          <span
            className="w-4 h-4 rounded-full border-[2.5px] border-brand-crimson/25 border-t-brand-orange border-r-brand-crimson animate-spin flex-shrink-0"
            aria-hidden="true"
          />
          <span>{t.settings.findingOnlineMirrors}</span>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar (Android / Mobile) */}
      {isMobile && <MobileBottomNav />}

      {/* Overlays & Native Modal Dialogs */}
      <StartupSplash />
      <VideoPlayer />
      <CollectionModal />
      <UpdateModal />
      <WhatsNewModal isOpen={isWhatsNewOpen && splashDone} onClose={() => setIsWhatsNewOpen(false)} />
      <InterestsModal />
    </div>
  );
};
