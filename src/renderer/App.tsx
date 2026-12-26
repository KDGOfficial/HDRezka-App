import React, { useEffect } from 'react';
import { Sparkles, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { MobileTopBar, MobileBottomNav } from './components/MobileNav';
import { VideoPlayer } from './components/VideoPlayer';
import { CollectionModal } from './components/CollectionModal';
import { UpdateModal } from './components/UpdateModal';
import { WhatsNewModal } from './components/WhatsNewModal';
import { InterestsModal } from './components/InterestsModal';
import { ProfileModal } from './components/ProfileModal';
import { GoogleDriveReminderModal } from './components/GoogleDriveReminderModal';
import { AudioTransferBanner } from './components/AudioTransferBanner';
import { StartupSplash } from './components/StartupSplash';
import { WinterThemeOverlay } from './components/WinterThemeOverlay';
import {
  isWinterThemeActive,
  getCachedWinterThemeMode,
  cacheWinterThemeMode,
  isWinterSnowEnabled,
  getCachedWinterSnow,
  cacheWinterSnow,
} from '../shared/winterTheme';
import {
  normalizeDarkPalette,
  getCachedDarkPalette,
  cacheDarkPalette,
} from '../shared/darkPalette';
import { useMediaStore, AppPage } from './stores/useMediaStore';
import { usePlayerStore } from './stores/usePlayerStore';
import { useSettingsStore } from './stores/useSettingsStore';
import { useAudioBridgeStore } from './stores/useAudioBridgeStore';
import { useWatchTogetherStore } from './stores/useWatchTogetherStore';
import { useTranslation, translations } from './i18n';
import { APP_VERSION } from '../shared/constants';
import {
  getLayoutMode,
  isAndroidPlatform,
  isCapacitorNative,
  LayoutMode,
  resolveResponsiveLayoutMode,
} from '../shared/platform';

// Pages
import { HomePage } from './pages/HomePage';
import { WhatToWatchPage } from './pages/WhatToWatchPage';
import { WatchTogetherPage } from './pages/WatchTogetherPage';
import { CatalogPage } from './pages/CatalogPage';
import { DetailsPage } from './pages/DetailsPage';
import { SearchPage } from './pages/SearchPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { WishlistPage } from './pages/WishlistPage';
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
    activeProfile,
    isProfileModalOpen,
    isGDriveReminderOpen,
    setGDriveReminderOpen,
    globalNotice,
    dismissGlobalNotice,
    isFindingMirrors,
    isCheckingMirrors,
  } = useSettingsStore();
  const isSearchingMirrors = isFindingMirrors || isCheckingMirrors;
  const { t } = useTranslation();
  const [isWhatsNewOpen, setIsWhatsNewOpen] = React.useState(false);
  const [whatsNewChecked, setWhatsNewChecked] = React.useState(false);
  const [layoutMode, setLayoutMode] = React.useState<LayoutMode>(() => getLayoutMode());
  const isPhone = layoutMode === 'phone';
  const isDesktop = layoutMode === 'desktop';
  const winterActive = isWinterThemeActive(
    settingsLoaded ? settings.winterTheme : getCachedWinterThemeMode()
  );
  const winterSnowEnabled = isWinterSnowEnabled(
    settingsLoaded ? settings.winterSnow : getCachedWinterSnow()
  );
  const activeDarkPalette = normalizeDarkPalette(
    settingsLoaded ? settings.darkPalette : getCachedDarkPalette()
  );
  const [isSyncingNow, setIsSyncingNow] = React.useState(false);
  const promptedInterestsRef = React.useRef(false);
  const promptedGDriveRef = React.useRef(false);
  const mainScrollRef = React.useRef<HTMLElement>(null);
  const lastMouseNavRef = React.useRef(0);

  const lastWidthRef = React.useRef<number>(typeof window !== 'undefined' ? window.innerWidth : 0);

  // Track responsive phone / tablet / desktop layout mode & expose dataset attributes for CSS
  useEffect(() => {
    const isEditableFocused = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };
    const syncLayout = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      setLayoutMode((prev) => resolveResponsiveLayoutMode(prev, w, h, lastWidthRef.current, isEditableFocused()));
      lastWidthRef.current = w;
    };
    syncLayout();
    window.addEventListener('resize', syncLayout);
    window.addEventListener('orientationchange', syncLayout);
    return () => {
      window.removeEventListener('resize', syncLayout);
      window.removeEventListener('orientationchange', syncLayout);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.layout = layoutMode;
    document.documentElement.dataset.platform = isAndroidPlatform() ? 'android' : 'desktop';
  }, [layoutMode]);

  useEffect(() => {
    document.documentElement.lang = settings.language || 'ru';
  }, [settings.language]);

  // Deep Link handling (hdrezka://watch/CODE) on Windows & Android
  useEffect(() => {
    const handleUrl = (url?: string | null) => {
      if (!url) return;
      useWatchTogetherStore.getState().handleDeepLinkUrl(url);
    };

    const unsubDesktop = window.api?.onDeepLink?.(handleUrl);
    window.api?.getPendingDeepLink?.().then(handleUrl).catch(() => {});

    let removeAndroid: (() => void) | undefined;
    if (isCapacitorNative()) {
      import('@capacitor/app')
        .then(({ App: CapApp }) => {
          CapApp.getLaunchUrl()
            .then((res) => handleUrl(res?.url))
            .catch(() => {});
          CapApp.addListener('appUrlOpen', ({ url }) => handleUrl(url)).then((h) => {
            removeAndroid = () => h.remove();
          });
        })
        .catch(() => {});
    }

    return () => {
      unsubDesktop?.();
      removeAndroid?.();
    };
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

  // Global Wi-Fi Audio Bridge service (works in foreground & background when app is open on both devices)
  useEffect(() => {
    const bridge = useAudioBridgeStore.getState();
    bridge.startService();
    const unlockOnce = () => {
      useAudioBridgeStore.getState().unlockReceiverAudio().catch(() => {});
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
    window.addEventListener('touchstart', unlockOnce, { passive: true });
    window.addEventListener('click', unlockOnce, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('touchstart', unlockOnce);
      window.removeEventListener('click', unlockOnce);
      useAudioBridgeStore.getState().stopService();
    };
  }, []);

  // Live Auto-Sync (PC <-> Android + Google Drive): skipped on local-only profiles
  useEffect(() => {
    const unsubSync = window.api?.onSyncUpdated?.(() => {
      loadWatchHistory();
      loadFavorites();
      useSettingsStore.getState().bumpLibraryRevision();
    });

    const isSyncActive = () => {
      const st = useSettingsStore.getState();
      if (st.activeProfile?.localOnly) return false;
      return Boolean(st.settings.sync?.enabled || st.settings.sync?.googleDrive?.connected);
    };

    const triggerSync = async () => {
      if (!isSyncActive()) return;
      if (!window.api?.syncNow) return;
      setIsSyncingNow(true);
      try {
        await window.api.syncNow();
        await loadWatchHistory();
        await loadFavorites();
        useSettingsStore.getState().bumpLibraryRevision();
      } catch {} finally {
        setIsSyncingNow(false);
      }
    };

    const syncIntervalSec = Math.max(15, settings.sync?.autoSyncIntervalSec || 30);
    let syncTimer: ReturnType<typeof setInterval> | null = null;
    if (!activeProfile?.localOnly && (settings.sync?.enabled || settings.sync?.googleDrive?.connected)) {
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
  }, [
    activeProfile?.localOnly,
    settings.sync?.enabled,
    settings.sync?.googleDrive?.connected,
    settings.sync?.autoSyncIntervalSec,
    loadWatchHistory,
    loadFavorites,
  ]);

  // Background Wishlist HD Release Checker: checks awaited unreleased movies and notifies when HD appears
  const hasPendingWishlist = Boolean(settings.wishlist?.some((w) => !w.notifiedAt));
  useEffect(() => {
    if (!settingsLoaded || !hasPendingWishlist) return;
    const runCheck = () => {
      useSettingsStore.getState().checkWishlistReleases({
        onOpenMedia: (item) => {
          useMediaStore.getState().openDetails(item.url || item.mediaId, {
            id: item.mediaId,
            title: item.title,
            origTitle: item.origTitle,
            poster: item.poster,
            type: item.type,
            year: item.year,
            url: item.url || item.mediaId,
          });
        },
      });
    };
    const startupTimer = setTimeout(runCheck, 25_000);
    const periodicTimer = setInterval(runCheck, 60 * 60 * 1000);
    return () => {
      clearTimeout(startupTimer);
      clearInterval(periodicTimer);
    };
  }, [settingsLoaded, hasPendingWishlist]);

  // Background Episode Release Reminder Checker: notifies when a tracked series airs a new episode
  const hasEpisodeReminders = Boolean(settings.episodeReminders && settings.episodeReminders.length > 0);
  useEffect(() => {
    if (!settingsLoaded || !hasEpisodeReminders) return;
    const runCheck = () => {
      useSettingsStore.getState().checkEpisodeReminders({
        onOpenMedia: (item) => {
          useMediaStore.getState().openDetails(item.url || item.mediaId, {
            id: item.mediaId,
            title: item.title,
            origTitle: item.origTitle,
            poster: item.poster,
            type: item.type,
            year: item.year,
            url: item.url || item.mediaId,
          });
        },
      });
    };
    const startupTimer = setTimeout(runCheck, 30_000);
    const periodicTimer = setInterval(runCheck, 60 * 60 * 1000);
    return () => {
      clearTimeout(startupTimer);
      clearInterval(periodicTimer);
    };
  }, [settingsLoaded, hasEpisodeReminders]);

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

  // Remind user to connect personal Google Drive backup/sync (skipped on local-only profiles or if dismissed)
  useEffect(() => {
    if (!splashDone || !settingsLoaded || !whatsNewChecked || promptedGDriveRef.current) return;
    if (isWhatsNewOpen || isUpdateModalOpen || isInterestsModalOpen || isProfileModalOpen || isGDriveReminderOpen) return;
    if (!settings.interests?.onboardingCompleted) return;
    if (activeProfile?.localOnly) return;

    const gd = settings.sync?.googleDrive;
    if (gd?.connected || gd?.reminderDismissed) return;
    const lastReminded = Number(gd?.lastReminderAt) || 0;
    const oneDayMs = 24 * 60 * 60 * 1000;
    if (lastReminded > 0 && Date.now() - lastReminded < oneDayMs) return;

    const timer = setTimeout(() => {
      if (promptedGDriveRef.current) return;
      const live = useSettingsStore.getState();
      if (live.activeProfile?.localOnly || live.settings.sync?.googleDrive?.connected || live.settings.sync?.googleDrive?.reminderDismissed) {
        return;
      }
      promptedGDriveRef.current = true;
      setGDriveReminderOpen(true);
    }, 1200);
    return () => clearTimeout(timer);
  }, [
    splashDone,
    settingsLoaded,
    whatsNewChecked,
    settings.interests?.onboardingCompleted,
    settings.sync?.googleDrive?.connected,
    settings.sync?.googleDrive?.reminderDismissed,
    settings.sync?.googleDrive?.lastReminderAt,
    activeProfile?.localOnly,
    isWhatsNewOpen,
    isUpdateModalOpen,
    isInterestsModalOpen,
    isProfileModalOpen,
    isGDriveReminderOpen,
    setGDriveReminderOpen,
  ]);

  // Apply light / dark / system color-scheme, dark color palette & winter mode cleanly
  useEffect(() => {
    const applyTheme = () => {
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
      if (winterActive) {
        document.documentElement.dataset.winter = 'true';
        delete document.documentElement.dataset.palette;
      } else {
        delete document.documentElement.dataset.winter;
        if (resolved === 'dark' && activeDarkPalette !== 'ember') {
          document.documentElement.dataset.palette = activeDarkPalette;
        } else {
          delete document.documentElement.dataset.palette;
        }
      }
      if (settingsLoaded) {
        cacheWinterThemeMode(settings.winterTheme);
        cacheWinterSnow(settings.winterSnow);
        cacheDarkPalette(activeDarkPalette);
      }
    };

    applyTheme();
    const mql = window.matchMedia?.('(prefers-color-scheme: light)');
    const onSystemChange = () => {
      if (settings.theme === 'system') applyTheme();
    };
    mql?.addEventListener?.('change', onSystemChange);
    return () => mql?.removeEventListener?.('change', onSystemChange);
  }, [settings.theme, settings.darkPalette, settings.winterTheme, settings.winterSnow, settingsLoaded, winterActive, activeDarkPalette]);

  useEffect(() => {
    const isAndroid = isAndroidPlatform();
    loadSettings().then(() => {
      if (isAndroid) {
        // On Android, skip the expensive findOnlineMirrors (scrapes GitHub/Telegram + probes many hosts).
        // Just do a quick checkMirrors to pick the fastest available open mirror.
        useSettingsStore.getState().checkMirrors();
        window.api?.getLocalBackupInfo?.().then((info) => {
          if (info?.restoredFrom) {
            loadFavorites();
            loadWatchHistory();
            useSettingsStore.getState().bumpLibraryRevision();
            const restoredLang = useSettingsStore.getState().settings.language;
            const liveT = translations[restoredLang] || t;
            useSettingsStore.getState().showGlobalNotice(
              {
                type: 'success',
                title: liveT.localBackup.restoredTitle,
                message: liveT.localBackup.restoredMsg,
              },
              6000
            );
          }
        }).catch(() => {});
      } else {
        useSettingsStore.getState().findOnlineMirrors();
      }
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

    // Refresh & prune mirrors every 5 minutes (desktop only; Android uses a lighter check)
    const mirrorInterval = setInterval(() => {
      if (isAndroid) {
        useSettingsStore.getState().checkMirrors();
      } else {
        useSettingsStore.getState().findOnlineMirrors();
      }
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
      case 'watchTogether':
        return <WatchTogetherPage />;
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
      case 'upcoming':
        return <CatalogPage key="upcoming" initialType="upcoming" />;
      case 'collections':
        return <CollectionsPage />;
      case 'favorites':
        return <FavoritesPage />;
      case 'wishlist':
        return <WishlistPage />;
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
      useSettingsStore.getState().bumpLibraryRevision();
    } catch {} finally {
      setIsSyncingNow(false);
    }
  };

  return (
    <div className="flex flex-col h-screen h-[100dvh] w-screen w-[100dvw] bg-dark-void text-white overflow-hidden">
      {/* Frameless Integrated TitleBar (Desktop) or Mobile Top Bar (Phone) */}
      {isPhone ? (
        <MobileTopBar
          onSyncNow={handleManualSync}
          isSyncing={isSyncingNow}
          syncEnabled={Boolean(settings.sync?.enabled || settings.sync?.googleDrive?.connected)}
        />
      ) : isDesktop ? (
        <TitleBar />
      ) : null}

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
          <div className="btn-ember relative overflow-hidden px-3.5 sm:px-6 py-2 flex items-center justify-between text-xs font-semibold z-30 select-none border-b border-white/15">
            <div className="flex items-center gap-2.5 min-w-0">
              <Sparkles className="w-4 h-4 text-[#FFE29A] animate-pulse flex-shrink-0" aria-hidden="true" />
              <span className="truncate">{bannerText}</span>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0 ml-3 sm:ml-4">
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                className="px-3 sm:px-3.5 py-1 rounded-full bg-white text-[#140A0E] font-extrabold text-[11px] hover:bg-amber-50 transition-all shadow-md active:scale-95 cursor-pointer"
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
        {/* Collapsible Navigation Rail (Desktop & Android Tablet) */}
        {!isPhone && <Sidebar />}

        {/* Right Cinema Viewport */}
        <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden cinema-canvas">
          {/* Translucent Floating Command Header (Desktop & Android Tablet) */}
          {!isPhone && <Header />}

          {/* Main Scrollable Cinema Canvas (keeps previous listing page mounted when viewing Details so filters & state never reset) */}
          <main
            ref={mainScrollRef}
            data-main-scroll
            className={
              isPhone
                ? 'main-phone-scroll flex-1 overflow-y-auto px-3.5 pt-3 pb-24 scroll-smooth'
                : layoutMode === 'tablet'
                  ? 'main-tablet-scroll flex-1 overflow-y-auto px-5 md:px-6 lg:px-8 py-5 scroll-smooth'
                  : 'main-desktop-scroll flex-1 overflow-y-auto px-7 lg:px-9 py-6 scroll-smooth'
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
          className="toast-enter floating-bottom-bar fixed right-3.5 sm:right-5 z-40 inline-flex items-center gap-2.5 px-4 py-2.5 rounded-full cinema-glass border border-brand-ember/45 shadow-elevated text-xs font-bold text-zinc-100 pointer-events-none select-none"
        >
          <span
            className="w-4 h-4 rounded-full border-[2.5px] border-brand-crimson/25 border-t-brand-orange border-r-brand-crimson animate-spin flex-shrink-0"
            aria-hidden="true"
          />
          <span>{t.settings.findingOnlineMirrors}</span>
        </div>
      )}

      {/* Global Warning / Info Toast (e.g. Google Drive backup-disabled warning) */}
      {globalNotice && (
        <div
          role="alert"
          aria-live="assertive"
          className={`fixed top-14 right-4 left-4 sm:left-auto sm:max-w-md z-50 rounded-2xl cinema-glass px-4 py-3.5 shadow-elevated border flex items-start gap-3 animate-fadeIn select-none ${
            globalNotice.type === 'warning'
              ? 'border-amber-400/60 bg-amber-950/75'
              : globalNotice.type === 'success'
                ? 'border-emerald-400/50 bg-emerald-950/65'
                : 'border-white/20'
          }`}
        >
          <div className="shrink-0 mt-0.5">
            {globalNotice.type === 'warning' ? (
              <AlertTriangle className="w-5 h-5 text-amber-400" />
            ) : globalNotice.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-400" />
            ) : (
              <Info className="w-5 h-5 text-sky-400" />
            )}
          </div>
          <div className="flex-1 min-w-0 text-left">
            <div className="text-xs font-extrabold text-white leading-snug">{globalNotice.title}</div>
            <p className="text-[11px] text-zinc-200/90 mt-1 leading-relaxed">{globalNotice.message}</p>
            {globalNotice.actionLabel && globalNotice.onAction && (
              <button
                type="button"
                onClick={globalNotice.onAction}
                className="mt-2 inline-flex items-center px-3 py-1 rounded-full btn-ember text-white text-[11px] font-extrabold cursor-pointer"
              >
                {globalNotice.actionLabel}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={dismissGlobalNotice}
            aria-label={t.profiles.closeBtn}
            className="p-1 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-zinc-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Wi-Fi Audio Transfer Floating Controls */}
      <AudioTransferBanner />

      {/* Mobile Bottom Navigation Bar (Android / Phone) */}
      {isPhone && <MobileBottomNav />}

      {/* Seasonal Animated Winter Theme Overlay (Snowfall, Garlands & Fire Goat 2027) */}
      <WinterThemeOverlay
        active={winterActive}
        showSnow={winterSnowEnabled}
        isDesktop={isDesktop}
        isPhone={isPhone}
      />

      {/* Overlays & Native Modal Dialogs */}
      <StartupSplash />
      <VideoPlayer />
      <CollectionModal />
      <UpdateModal />
      <WhatsNewModal isOpen={isWhatsNewOpen && splashDone} onClose={() => setIsWhatsNewOpen(false)} />
      <InterestsModal />
      <ProfileModal />
      <GoogleDriveReminderModal />
    </div>
  );
};
