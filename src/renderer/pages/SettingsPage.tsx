import React, { useState, useEffect, useRef } from 'react';
import {
  Settings,
  Tv,
  Globe,
  Database,
  RefreshCw,
  Trash2,
  Download,
  Upload,
  Check,
  ExternalLink,
  Sparkles,
  CheckCircle2,
  Send,
  Search,
  ShieldCheck,
  Sun,
  Moon,
  Monitor,
  Snowflake,
  ChevronRight,
  Play,
  Code2,
  Keyboard,
  RotateCcw,
  Wand2,
  UserPlus,
  CloudOff,
  Palette,
  LayoutGrid,
  Info,
  X,
  User,
} from 'lucide-react';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useMediaStore, SettingsTabId } from '../stores/useMediaStore';
import { getTopGenres, normalizeInterestsProfile } from '../../shared/recommendations';
import {
  APP_VERSION,
  ANIME_MIRROR_SEEDS,
  DEFAULT_HOTKEYS,
  TELEGRAM_CHANNEL_URL,
  AUTHOR_YOUTUBE_URL,
  AUTHOR_TELEGRAM_URL,
  AUTHOR_GITHUB_URL,
} from '../../shared/constants';
import { HotkeyAction } from '../../shared/types';
import { SEEK_STEP_OPTIONS, normalizeSeekStepSec } from '../../shared/playerGestures';
import { isWinterThemeActive, isWinterSnowEnabled } from '../../shared/winterTheme';
import { DARK_THEME_PALETTES, DarkThemePalette, normalizeDarkPalette } from '../../shared/darkPalette';
import { buildShortcutFromEvent, formatShortcutLabel } from '../../shared/utils';
import { useTranslation } from '../i18n';
import { SyncSettingsCard } from '../components/SyncSettingsCard';
import { PrivacyPolicyModal } from '../components/PrivacyPolicyModal';
import appLogo from '../assets/logo.png';
import authorPhoto from '../assets/author.jpg';

export const SettingsPage: React.FC = () => {
  const {
    settings,
    loadSettings,
    updateSettings,
    mirrorsStatus,
    checkMirrors,
    isCheckingMirrors,
    findOnlineMirrors,
    isFindingMirrors,
    verifyMirror,
    removeCustomMirror,
    setActiveMirror,
    updateInfo,
    isCheckingUpdate,
    checkForUpdates,
    downloadUpdate,
    installUpdate,
    updateProgress,
    setInterestsModalOpen,
    resetUserInterests,
    activeProfile,
    profiles,
    setProfileModalOpen,
  } = useSettingsStore();

  const { t, language, setLanguage, translateGenre } = useTranslation();

  const [customMirror, setCustomMirror] = useState('');
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [cacheCleared, setCacheCleared] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [findMirrorsStatus, setFindMirrorsStatus] = useState<string | null>(null);
  const [interestsResetDone, setInterestsResetDone] = useState(false);
  const [recordingAction, setRecordingAction] = useState<HotkeyAction | null>(null);
  const [hotkeyNotice, setHotkeyNotice] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const hotkeyNoticeTimerRef = useRef<any>(null);

  const activeTab = useMediaStore((s) => s.settingsTab);
  const setActiveTab = useMediaStore((s) => s.setSettingsTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [osPrefersLight, setOsPrefersLight] = useState(() =>
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-color-scheme: light)').matches)
  );

  useEffect(() => {
    const mql = window.matchMedia?.('(prefers-color-scheme: light)');
    if (!mql) return;
    const onChange = (e: MediaQueryListEvent) => setOsPrefersLight(e.matches);
    setOsPrefersLight(mql.matches);
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, []);

  const handleSelectTab = (tab: SettingsTabId) => {
    setSearchQuery('');
    setActiveTab(tab);
    const mainEl = document.querySelector<HTMLElement>('[data-main-scroll]');
    mainEl?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const showHotkeyNotice = (type: 'error' | 'success', text: string, ms = 3500) => {
    setHotkeyNotice({ type, text });
    if (hotkeyNoticeTimerRef.current) clearTimeout(hotkeyNoticeTimerRef.current);
    hotkeyNoticeTimerRef.current = setTimeout(() => setHotkeyNotice(null), ms);
  };

  useEffect(() => () => {
    if (hotkeyNoticeTimerRef.current) clearTimeout(hotkeyNoticeTimerRef.current);
  }, []);

  const hotkeys = { ...DEFAULT_HOTKEYS, ...(settings.hotkeys || {}) };
  const hotkeyItems: Array<{ action: HotkeyAction; label: string }> = [
    { action: 'playPause', label: t.settings.hkPlayPause },
    { action: 'seekBackward', label: t.settings.hkSeekBackward },
    { action: 'seekForward', label: t.settings.hkSeekForward },
    { action: 'volumeUp', label: t.settings.hkVolumeUp },
    { action: 'volumeDown', label: t.settings.hkVolumeDown },
    { action: 'fullscreen', label: t.settings.hkFullscreen },
    { action: 'mute', label: t.settings.hkMute },
    { action: 'toggleUi', label: t.settings.hkToggleUi },
    { action: 'togglePin', label: t.settings.hkTogglePin },
    { action: 'cycleScale', label: t.settings.hkCycleScale },
    { action: 'focusSearch', label: t.settings.hkFocusSearch },
  ];
  const hasCustomHotkeys = hotkeyItems.some(({ action }) => hotkeys[action] !== DEFAULT_HOTKEYS[action]);

  useEffect(() => {
    if (!recordingAction) return;
    document.documentElement.dataset.recordingShortcut = 'true';

    const onCaptureKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.code === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        setRecordingAction(null);
        return;
      }

      const combo = buildShortcutFromEvent(e);
      if (!combo) return;

      const conflict = hotkeyItems.find(
        (item) => item.action !== recordingAction && hotkeys[item.action] === combo
      );
      if (conflict) {
        showHotkeyNotice('error', t.settings.hotkeysConflict.replace('{action}', conflict.label));
        setRecordingAction(null);
        return;
      }

      updateSettings({
        hotkeys: {
          ...hotkeys,
          [recordingAction]: combo,
        },
      });
      setRecordingAction(null);
      setHotkeyNotice(null);
    };

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-hotkey-btn]')) {
        setRecordingAction(null);
      }
    };
    const onBlur = () => setRecordingAction(null);
    window.addEventListener('keydown', onCaptureKey, true);
    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      delete document.documentElement.dataset.recordingShortcut;
      window.removeEventListener('keydown', onCaptureKey, true);
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [recordingAction, settings.hotkeys, t]);

  const handleResetAllHotkeys = () => {
    setRecordingAction(null);
    updateSettings({ hotkeys: { ...DEFAULT_HOTKEYS } });
    showHotkeyNotice('success', t.settings.hotkeysResetDone, 3000);
  };

  const handleResetSingleHotkey = (action: HotkeyAction) => {
    if (recordingAction === action) setRecordingAction(null);
    const defaultBinding = DEFAULT_HOTKEYS[action];
    const conflict = hotkeyItems.find((item) => item.action !== action && hotkeys[item.action] === defaultBinding);
    if (conflict) {
      showHotkeyNotice('error', t.settings.hotkeysConflict.replace('{action}', conflict.label));
      return;
    }
    updateSettings({
      hotkeys: {
        ...hotkeys,
        [action]: defaultBinding,
      },
    });
    setHotkeyNotice(null);
  };

  useEffect(() => {
    loadSettings();
    checkMirrors();
  }, []);

  const handleToggleHomeSection = (key: keyof typeof settings.homeSections) => {
    updateSettings({
      homeSections: {
        ...settings.homeSections,
        [key]: !settings.homeSections[key],
      },
    });
  };

  const handleAddCustomMirror = async () => {
    if (!customMirror.trim()) return;
    let url = customMirror.trim();
    if (!url.startsWith('http')) url = 'https://' + url;
    url = url.replace(/\/$/, '');
    setCustomMirror('');

    const accepted = await setActiveMirror(url);
    if (!accepted) {
      setFindMirrorsStatus(t.settings.mirrorUnavailableNotice);
      setTimeout(() => setFindMirrorsStatus(null), 4500);
    }
  };

  const handleSelectMainMirror = async (mirror: string, isWorking: boolean) => {
    if (!isWorking) return;
    const accepted = await setActiveMirror(mirror);
    if (!accepted) {
      setFindMirrorsStatus(t.settings.mirrorUnavailableNotice);
      setTimeout(() => setFindMirrorsStatus(null), 4500);
    }
  };

  const handleFindOnlineMirrors = async () => {
    const addedCount = await findOnlineMirrors();
    if (addedCount > 0) {
      setFindMirrorsStatus(t.settings.onlineMirrorsFound.replace('{count}', String(addedCount)));
    } else {
      setFindMirrorsStatus(t.settings.allMirrorsCurrent);
    }
    setTimeout(() => setFindMirrorsStatus(null), 4500);
  };

  const handleVerifyMirror = async (targetMirror: string) => {
    await verifyMirror(targetMirror);
  };

  const handleClearCache = async () => {
    if (!window.api) return;
    const ok = await window.api.clearCache();
    if (ok) {
      setCacheCleared(true);
      setTimeout(() => setCacheCleared(false), 3000);
    }
  };

  const handleExportBackup = async () => {
    if (!window.api) return;
    const json = await window.api.exportData();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hdrezka_backup_${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const openExternal = (url: string) => {
    if (window.api?.openExternalUrl) {
      window.api.openExternalUrl(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !window.api) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      const content = event.target?.result as string;
      if (content) {
        const success = await window.api.importData(content);
        if (success) {
          setImportStatus(t.settings.importSuccess);
          loadSettings();
        } else {
          setImportStatus(t.settings.importError);
        }
        setTimeout(() => setImportStatus(null), 4000);
      }
    };
    reader.readAsText(file);
  };

  const isInstalling = updateProgress?.status === 'installing';
  const isReady =
    !isInstalling &&
    (updateProgress?.status === 'ready' ||
      (updateProgress?.status === 'downloading' &&
        (updateProgress.percent >= 100 ||
          (updateProgress.transferredBytes > 0 && updateProgress.transferredBytes >= updateProgress.totalBytes))));
  const isDownloading = updateProgress?.status === 'downloading' && !isReady;

  const activeDarkPalette = normalizeDarkPalette(settings.darkPalette);
  const isResolvedDark =
    settings.theme !== 'light' && !(settings.theme === 'system' && osPrefersLight);
  const winterEnabled = isWinterThemeActive(settings.winterTheme);
  const winterSnowEnabled = isWinterSnowEnabled(settings.winterSnow);

  const paletteLabels: Record<DarkThemePalette, string> = {
    ember: t.settings.paletteEmber,
    nordic: t.settings.paletteNordic,
    forest: t.settings.paletteForest,
    ocean: t.settings.paletteOcean,
    amethyst: t.settings.paletteAmethyst,
    graphite: t.settings.paletteGraphite,
  };

  const activeMirrorStatus = mirrorsStatus.find((m) => m.url === settings.app.activeMirror);
  const networkNeedsAttention = Boolean(
    activeMirrorStatus?.isAvailable && activeMirrorStatus?.needsVerification
  );

  const navTabs: Array<{
    id: SettingsTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: 'update' | 'warn';
  }> = [
    { id: 'appearance', label: t.settings.navAppearance, icon: Palette },
    { id: 'player', label: t.settings.navPlayer, icon: Tv },
    {
      id: 'network',
      label: t.settings.navNetwork,
      icon: Globe,
      badge: networkNeedsAttention ? 'warn' : undefined,
    },
    { id: 'account', label: t.settings.navAccount, icon: User },
    {
      id: 'system',
      label: t.settings.navSystem,
      icon: Database,
      badge: updateInfo?.hasUpdate ? 'update' : undefined,
    },
    { id: 'about', label: t.settings.navAbout, icon: Info },
    { id: 'all', label: t.settings.navAll, icon: LayoutGrid },
  ];

  const sectionIndex = {
    theme: {
      tab: 'appearance' as SettingsTabId,
      text: `${t.settings.theme} ${t.settings.themeDesc} ${t.settings.themeDark} ${t.settings.themeLight} ${t.settings.themeSystem} ${t.settings.darkPalette} ${t.settings.darkPaletteDesc} ${Object.values(paletteLabels).join(' ')} ${t.winter.settingsTitle} ${t.winter.settingsDesc} ${t.winter.snowTitle} ${t.winter.snowDesc}`.toLowerCase(),
    },
    language: {
      tab: 'appearance' as SettingsTabId,
      text: `${t.settings.language} ${t.settings.languageDesc} русский українська english`.toLowerCase(),
    },
    homeSections: {
      tab: 'appearance' as SettingsTabId,
      text: `${t.settings.homeSections} ${t.settings.secHero} ${t.settings.secContinue} ${t.settings.secPopular} ${t.settings.secNew} ${t.settings.secTopMovies} ${t.settings.secTopSeries} ${t.settings.secRecommendations} ${t.settings.secExpected}`.toLowerCase(),
    },
    player: {
      tab: 'player' as SettingsTabId,
      text: `${t.settings.player} ${t.settings.autoplay} ${t.settings.autoNext} ${t.settings.defaultQuality} ${t.settings.seekInterval} ${t.settings.playerMenuPosition}`.toLowerCase(),
    },
    hotkeys: {
      tab: 'player' as SettingsTabId,
      text: `${t.settings.hotkeys} ${t.settings.hotkeysDesc} ${hotkeyItems.map((h) => h.label).join(' ')}`.toLowerCase(),
    },
    mirrors: {
      tab: 'network' as SettingsTabId,
      text: `${t.settings.mirrors} ${t.settings.mirrorsDesc} ${t.settings.mainMirrors} ${t.settings.animeMirrors} ${t.settings.findOnlineMirrors} ping`.toLowerCase(),
    },
    profiles: {
      tab: 'account' as SettingsTabId,
      text: `${t.profiles.subtitle} ${t.profiles.createBtn} ${t.profiles.switchBtn} ${t.profiles.localOnlyBadge} ${activeProfile?.name || ''}`.toLowerCase(),
    },
    sync: {
      tab: 'account' as SettingsTabId,
      text: `${t.settings.navAccount} android google drive sync wi-fi audio синхронизация синхронізація`.toLowerCase(),
    },
    interests: {
      tab: 'account' as SettingsTabId,
      text: `${t.interests.settingsTitle} ${t.interests.settingsDesc} ${t.interests.editBtn}`.toLowerCase(),
    },
    updates: {
      tab: 'system' as SettingsTabId,
      text: `${t.settings.updates} ${t.settings.updatesDesc} ${t.settings.updateChannel} ${t.settings.autoCheckOnStart} ${t.settings.autoInstallMinor} github`.toLowerCase(),
    },
    data: {
      tab: 'system' as SettingsTabId,
      text: `${t.settings.dataManagement} ${t.settings.clearCache} ${t.settings.exportBackup} ${t.settings.importBackup}`.toLowerCase(),
    },
    about: {
      tab: 'about' as SettingsTabId,
      text: `${t.settings.aboutDesc} ${t.settings.authorToggle} ${t.privacy.buttonLabel} github telegram kdg`.toLowerCase(),
    },
  };

  type SectionKey = keyof typeof sectionIndex;
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const isSectionVisible = (key: SectionKey) => {
    if (normalizedSearch) {
      return sectionIndex[key].text.includes(normalizedSearch);
    }
    return activeTab === 'all' || sectionIndex[key].tab === activeTab;
  };
  const visibleSectionCount = (Object.keys(sectionIndex) as SectionKey[]).filter(isSectionVisible).length;

  return (
    <div className="w-full pb-20 text-left select-none max-w-6xl mx-auto animate-fadeIn">
      {/* Header + Quick Search */}
      <div className="mb-6 pb-5 border-b border-white/[0.06] flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl md:text-3xl font-black text-white flex items-center gap-3">
              <span className="w-9 h-9 rounded-2xl play-squircle flex items-center justify-center flex-shrink-0">
                <Settings className="w-4 h-4 text-white" />
              </span>
              <span>{t.settings.title}</span>
            </h1>
            <p className="text-xs text-zinc-400 mt-1.5">
              {t.settings.subtitle} <span className="font-mono text-zinc-300">v{APP_VERSION}</span>
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="search-input-shell relative flex items-center bg-[#0B070A] border border-white/[0.1] focus-within:border-brand-ember rounded-full px-3.5 py-2 w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-zinc-400 mr-2 flex-shrink-0" aria-hidden="true" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.settings.searchPlaceholder}
                aria-label={t.settings.searchPlaceholder}
                className="bg-transparent text-xs text-white placeholder-zinc-500 outline-none w-full min-w-0"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label={t.settings.searchClear}
                  title={t.settings.searchClear}
                  className="ml-1.5 p-0.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer flex-shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setIsPrivacyOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] hover:border-brand-orange/45 text-xs font-bold text-zinc-200 hover:text-white active:scale-95 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-brand-orange flex-shrink-0" aria-hidden="true" />
              <span>{t.privacy.buttonLabel}</span>
            </button>
          </div>
        </div>

        {/* Mobile / Tablet horizontal category pills */}
        <nav
          aria-label={t.settings.title}
          className="md:hidden flex items-center gap-1.5 overflow-x-auto scrollbar-none -mx-1 px-1 pb-0.5"
        >
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = !normalizedSearch && activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => handleSelectTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold whitespace-nowrap flex-shrink-0 cursor-pointer transition-all ${
                  isActive
                    ? 'btn-ember text-white'
                    : 'bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
                {tab.badge && (
                  <span
                    className={`w-2 h-2 rounded-full ${
                      tab.badge === 'update' ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Desktop Sticky Left Navigation + Main Content */}
      <div className="grid grid-cols-1 md:grid-cols-[224px_minmax(0,1fr)] gap-6 items-start">
        <aside className="hidden md:block sticky top-4">
          <nav
            aria-label={t.settings.title}
            className="cinema-panel rounded-2xl p-2 space-y-1"
          >
            {navTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = !normalizedSearch && activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleSelectTab(tab.id)}
                  className={`w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-bold text-left cursor-pointer transition-all ${
                    isActive
                      ? 'btn-ember text-white'
                      : 'text-zinc-300 hover:text-white hover:bg-white/[0.06]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 flex-shrink-0 ${
                        isActive ? 'text-white' : 'text-brand-orange'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{tab.label}</span>
                  </span>
                  {tab.badge && (
                    <span
                      className={`w-2 h-2 rounded-full flex-shrink-0 ${
                        tab.badge === 'update' ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </aside>

        <div className="space-y-6 min-w-0">
          {visibleSectionCount === 0 && (
            <div className="cinema-panel rounded-2xl p-8 text-center space-y-3">
              <p className="text-sm font-bold text-zinc-300">
                {t.settings.searchEmpty.replace('{query}', searchQuery.trim())}
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="px-4 py-2 rounded-full btn-ember text-xs font-extrabold text-white cursor-pointer active:scale-95"
              >
                {t.settings.searchReset}
              </button>
            </div>
          )}

        {/* Section: Local Profiles without Sync */}
        {isSectionVisible('profiles') && (
        <section className="cinema-panel rounded-2xl p-5 sm:p-6 border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className="w-11 h-11 rounded-2xl flex items-center justify-center text-lg font-bold text-white shrink-0 shadow-md"
              style={{ background: activeProfile?.avatarColor || '#FF333D' }}
            >
              {activeProfile?.avatarEmoji || (activeProfile?.name || 'U').slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-display font-bold text-white truncate">
                  {activeProfile?.name || t.profiles.syncedBadge}
                </h2>
                {activeProfile?.localOnly ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-[10px] font-bold text-amber-300">
                    <CloudOff className="w-3 h-3" />
                    <span>{t.profiles.localOnlyBadge}</span>
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-white/[0.08] text-[10px] font-bold text-zinc-300">
                    {t.profiles.syncedBadge}
                  </span>
                )}
              </div>
              <p className="text-xs text-white/60 mt-0.5">{t.profiles.subtitle}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setProfileModalOpen(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl btn-ember text-xs font-extrabold text-white shrink-0 cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            <span>{profiles.length > 1 ? t.profiles.switchBtn : t.profiles.createBtn}</span>
          </button>
        </section>
        )}

        {/* Section: PC <-> Android Watch Auto-Sync, Google Drive & Wi-Fi Audio Transfer */}
        {isSectionVisible('sync') && <SyncSettingsCard />}

        {/* Section: Theme (Light / Dark / System) + Dark Palettes + Temporary Winter Theme 2027 */}
        {isSectionVisible('theme') && (
        <section className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-2xl bg-brand-crimson/15 border border-brand-ember/30 flex items-center justify-center text-brand-orange">
                {settings.theme === 'light' ? (
                  <Sun className="w-5 h-5" />
                ) : settings.theme === 'system' ? (
                  <Monitor className="w-5 h-5" />
                ) : (
                  <Moon className="w-5 h-5" />
                )}
              </div>
              <div>
                <h2 className="font-display text-sm font-black text-white">{t.settings.theme}</h2>
                <p className="text-xs text-zinc-400 mt-0.5">{t.settings.themeDesc}</p>
              </div>
            </div>

            <div className="theme-input-bg flex items-center bg-[#0B070A] p-1 rounded-full border border-white/[0.08]">
              {(
                [
                  { id: 'dark', label: t.settings.themeDark, icon: Moon },
                  { id: 'light', label: t.settings.themeLight, icon: Sun },
                  { id: 'system', label: t.settings.themeSystem, icon: Monitor },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = (settings.theme || 'dark') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateSettings({ theme: opt.id })}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
                      active ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Dark Theme Color Palettes */}
          {isResolvedDark && (
            <div className="pt-4 border-t border-white/[0.06] space-y-3">
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-2xl bg-brand-crimson/15 border border-brand-ember/30 flex items-center justify-center text-brand-orange flex-shrink-0">
                  <Palette className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-black text-white">{t.settings.darkPalette}</h3>
                  <p className="text-xs text-zinc-400 mt-0.5">{t.settings.darkPaletteDesc}</p>
                </div>
              </div>

              {winterEnabled && (
                <p className="text-[11px] text-sky-300/90 bg-sky-500/10 border border-sky-400/25 rounded-xl px-3 py-2">
                  {t.settings.darkPaletteWinterHint}
                </p>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {DARK_THEME_PALETTES.map((palette) => {
                  const isSelected = activeDarkPalette === palette.id;
                  return (
                    <button
                      key={palette.id}
                      type="button"
                      aria-pressed={isSelected}
                      data-dark-palette-option={palette.id}
                      onClick={() => updateSettings({ darkPalette: palette.id })}
                      className={`flex items-center justify-between gap-2.5 p-3 rounded-2xl border text-left cursor-pointer transition-all ${
                        isSelected
                          ? 'bg-brand-crimson/15 border-brand-ember text-white shadow-glow-sm'
                          : 'bg-white/[0.04] border-white/[0.07] hover:border-white/20 text-zinc-300 hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <span
                          aria-hidden="true"
                          className="w-6 h-6 rounded-full flex-shrink-0 border border-white/25 shadow-sm"
                          style={{
                            background: `linear-gradient(135deg, ${palette.swatchFrom} 0%, ${palette.swatchTo} 100%)`,
                          }}
                        />
                        <span className="text-xs font-bold truncate">{paletteLabels[palette.id]}</span>
                      </span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-brand-orange flex-shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Temporary Seasonal Winter Theme 2027 + Snowfall Toggle */}
          <div className="pt-4 border-t border-white/[0.06] space-y-3.5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-sky-500/15 border border-sky-400/35 flex items-center justify-center text-sky-300 flex-shrink-0">
                  <Snowflake className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-sm font-black text-white">{t.winter.settingsTitle}</h3>
                    <span className="btn-ember px-2 py-0.5 rounded-full text-[10px] font-extrabold text-white uppercase tracking-wider">
                      {t.winter.seasonalBadge}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">{t.winter.settingsDesc}</p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={winterEnabled}
                aria-label={t.winter.settingsTitle}
                onClick={() => updateSettings({ winterTheme: winterEnabled ? 'off' : 'on' })}
                className={`relative inline-flex h-7 w-12 flex-shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                  winterEnabled
                    ? 'bg-gradient-to-r from-sky-500 to-brand-ember border-sky-300/50'
                    : 'bg-white/[0.08] border-white/[0.12]'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition-transform ${
                    winterEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {winterEnabled && (
              <div className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-white/[0.04] border border-white/[0.07]">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white">{t.winter.snowTitle}</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">{t.winter.snowDesc}</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={winterSnowEnabled}
                  aria-label={t.winter.snowTitle}
                  data-winter-snow-toggle="true"
                  onClick={() => updateSettings({ winterSnow: !winterSnowEnabled })}
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                    winterSnowEnabled
                      ? 'bg-gradient-to-r from-sky-500 to-brand-ember border-sky-300/50'
                      : 'bg-white/[0.08] border-white/[0.12]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition-transform ${
                      winterSnowEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            )}
          </div>
        </section>
        )}

        {/* Section: Language */}
        {isSectionVisible('language') && (
        <section className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-brand-crimson/15 border border-brand-ember/30 flex items-center justify-center text-brand-orange">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-sm font-black text-white">{t.settings.language}</h2>
              <p className="text-xs text-zinc-400 mt-0.5">{t.settings.languageDesc}</p>
            </div>
          </div>

          <div className="flex items-center bg-[#0B070A] p-1 rounded-full border border-white/[0.08]">
            {(
              [
                { id: 'ru', label: 'Русский' },
                { id: 'uk', label: 'Українська' },
                { id: 'en', label: 'English' },
              ] as const
            ).map((lang) => (
              <button
                key={lang.id}
                type="button"
                aria-pressed={language === lang.id}
                onClick={() => setLanguage(lang.id)}
                className={`px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
                  language === lang.id ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {lang.label}
              </button>
            ))}
          </div>
        </section>
        )}

        {/* Section: Auto-Update via GitHub */}
        {isSectionVisible('updates') && (
        <section className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel space-y-5">
          <div className="flex items-center justify-between pb-4 border-b border-white/[0.06] flex-wrap gap-2">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-2xl play-squircle flex items-center justify-center text-white">
                <Sparkles className="w-5 h-5 text-[#FFE29A]" />
              </div>
              <div>
                <h2 className="font-display text-sm font-black text-white">{t.settings.updates}</h2>
                <p className="text-xs text-zinc-400 mt-0.5">{t.settings.updatesDesc}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => checkForUpdates(false)}
              disabled={isCheckingUpdate}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-bold text-white disabled:opacity-50 active:scale-95 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isCheckingUpdate ? 'animate-spin text-brand-orange' : ''}`} />
              <span>{isCheckingUpdate ? t.settings.checkingUpdates : t.settings.checkUpdatesBtn}</span>
            </button>
          </div>

          <div className="p-4 rounded-2xl bg-[#0B070A]/85 border border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-white">
                  {updateInfo?.hasUpdate ? (
                    <span className="text-brand-orange flex items-center">
                      <Sparkles className="w-3.5 h-3.5 mr-1" />
                      {t.settings.newVersionFound}: v{updateInfo.latestVersion}
                    </span>
                  ) : (
                    <span className="text-emerald-400 flex items-center">
                      <Check className="w-3.5 h-3.5 mr-1" />
                      {t.settings.latestVersion} (v{APP_VERSION})
                    </span>
                  )}
                </span>
              </div>
              <p className="text-[11px] text-zinc-500 mt-0.5">
                GitHub: <span className="font-mono text-zinc-400">KDGOfficial/HDRezka-App</span>
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {updateInfo?.hasUpdate && !isReady && (
                <button
                  type="button"
                  onClick={() => downloadUpdate(true)}
                  disabled={isDownloading}
                  className="px-4 py-2 rounded-full btn-ember text-white text-xs font-extrabold active:scale-95 disabled:opacity-50 cursor-pointer"
                >
                  {isDownloading ? t.settings.downloading : t.settings.downloadUpdate}
                </button>
              )}

              {isInstalling ? (
                <div className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-emerald-600/50 text-white text-xs font-bold">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-300" />
                  <span>{t.updateModal.installing}</span>
                </div>
              ) : isReady ? (
                <button
                  type="button"
                  onClick={installUpdate}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-gradient-to-r from-emerald-600 to-teal-500 text-white text-xs font-extrabold shadow-glow active:scale-95 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{t.settings.installRestart}</span>
                </button>
              ) : null}

              <a
                href="https://github.com/KDGOfficial/HDRezka-App/releases/latest"
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 px-3.5 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-200 text-xs font-bold"
              >
                <span>{t.settings.downloadFromGithub}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          {isDownloading && updateProgress && (
            <div className="p-4 rounded-2xl bg-[#0B070A]/90 border border-brand-ember/40 space-y-2">
              <div className="flex justify-between text-xs font-bold">
                <span className="text-white">{t.settings.downloading}</span>
                <span className="font-mono text-brand-orange">{updateProgress.percent}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-200"
                  style={{
                    width: `${updateProgress.percent}%`,
                    background: 'var(--gradient-ember)',
                  }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div>
              <div className="text-xs text-zinc-200 font-semibold">{t.settings.updateChannel}</div>
              <div className="text-[11px] text-zinc-500 mt-0.5">{t.settings.updateChannelDesc}</div>
            </div>
            <div className="flex items-center bg-[#0B070A] p-1 rounded-full border border-white/[0.08] self-start sm:self-auto">
              {(
                [
                  { id: 'stable', label: t.settings.updateChannelStable },
                  { id: 'dev', label: t.settings.updateChannelDev },
                ] as const
              ).map((ch) => {
                const active = (settings.app.updateChannel || 'stable') === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    aria-pressed={active}
                    onClick={async () => {
                      await updateSettings({ app: { ...settings.app, updateChannel: ch.id } });
                      checkForUpdates(false);
                    }}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
                      active ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {ch.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex items-center justify-between pt-1 cursor-pointer">
            <span className="text-xs text-zinc-300 font-semibold">{t.settings.autoCheckOnStart}</span>
            <input
              type="checkbox"
              checked={settings.app.checkUpdatesOnStart}
              onChange={(e) =>
                updateSettings({
                  app: { ...settings.app, checkUpdatesOnStart: e.target.checked },
                })
              }
              className="w-4 h-4 accent-brand-ember cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between pt-1 cursor-pointer">
            <span className="text-xs text-zinc-300 font-semibold">{t.settings.autoInstallMinor}</span>
            <input
              type="checkbox"
              checked={settings.app.autoInstallMinorUpdates !== false}
              onChange={(e) =>
                updateSettings({
                  app: { ...settings.app, autoInstallMinorUpdates: e.target.checked },
                })
              }
              className="w-4 h-4 accent-brand-ember cursor-pointer"
            />
          </label>

          <p className="text-[11px] text-zinc-500 leading-relaxed pt-1">{t.settings.updatePolicyHint}</p>
        </section>
        )}

        {/* Section: Mirrors & Network */}
        {isSectionVisible('mirrors') && (
        <section className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel space-y-5">
          <div className="flex items-center justify-between pb-4 border-b border-white/[0.06] flex-wrap gap-2">
            <div>
              <h2 className="font-display text-sm font-black text-white flex items-center gap-2">
                <Globe className="w-4 h-4 text-brand-orange" />
                <span>{t.settings.mirrors}</span>
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">{t.settings.mirrorsDesc}</p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleFindOnlineMirrors}
                disabled={isFindingMirrors}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-brand-crimson/15 hover:bg-brand-crimson/25 text-brand-orange border border-brand-ember/35 text-xs font-bold disabled:opacity-50 cursor-pointer active:scale-95"
                title={t.settings.findOnlineMirrors}
              >
                <Search className={`w-3.5 h-3.5 ${isFindingMirrors ? 'animate-spin' : ''}`} />
                <span>{isFindingMirrors ? t.settings.findingOnlineMirrors : t.settings.findOnlineMirrors}</span>
              </button>
              <button
                type="button"
                onClick={() => handleVerifyMirror(settings.app.activeMirror)}
                className="px-3.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-bold text-zinc-200 cursor-pointer"
                title={t.settings.verifyBtn}
              >
                <ShieldCheck className="w-3.5 h-3.5 inline mr-1 text-emerald-400" />
                <span>{t.details.passVerification}</span>
              </button>
              <button
                type="button"
                onClick={() => checkMirrors()}
                disabled={isCheckingMirrors}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-xs font-bold text-zinc-200 disabled:opacity-50 border border-white/[0.1] cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isCheckingMirrors ? 'animate-spin text-brand-orange' : ''}`} />
                <span>{isCheckingMirrors ? t.settings.testing : t.settings.testPing}</span>
              </button>
            </div>
          </div>

          {findMirrorsStatus && (
            <div className="p-3.5 rounded-2xl bg-brand-crimson/15 border border-brand-ember/35 text-amber-200 text-xs flex items-center gap-2 animate-fadeIn">
              <Sparkles className="w-4 h-4 text-brand-orange flex-shrink-0" />
              <span>{findMirrorsStatus}</span>
            </div>
          )}

          {(() => {
            const mainMirrorSet = new Set(settings.app.mirrors || []);
            const activeStatus = mirrorsStatus.find((m) => m.url === settings.app.activeMirror);
            const activeNeedsVerification = activeStatus?.isAvailable && activeStatus?.needsVerification;
            const availableMirrors = mirrorsStatus.filter((m) => mainMirrorSet.has(m.url) && m.isAvailable);
            const allAvailableNeedVerification =
              availableMirrors.length > 0 && availableMirrors.every((m) => m.needsVerification);
            const shouldShowBanner = activeNeedsVerification || allAvailableNeedVerification;

            return shouldShowBanner ? (
              <div className="p-3.5 rounded-2xl bg-amber-950/35 border border-amber-500/35 text-amber-200 text-xs flex items-center justify-between gap-3 animate-fadeIn">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ShieldCheck className="w-4 h-4 text-amber-400 flex-shrink-0" />
                  <span className="leading-snug">{t.settings.needsVerificationHint}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleVerifyMirror(settings.app.activeMirror)}
                  className="px-3.5 py-1.5 rounded-full bg-amber-400 hover:bg-amber-300 text-black font-extrabold text-xs flex-shrink-0 cursor-pointer active:scale-95"
                >
                  {t.details.passVerification}
                </button>
              </div>
            ) : null;
          })()}

          {(() => {
            const rawMainMirrors = settings.app.mirrors || [];
            const workingMainMirrors = rawMainMirrors
              .filter((mirror) => {
                const st = mirrorsStatus.find((m) => m.url === mirror);
                return !st || (st.isAvailable && !st.needsVerification);
              })
              .sort((a, b) => {
                const sa = mirrorsStatus.find((m) => m.url === a);
                const sb = mirrorsStatus.find((m) => m.url === b);
                if (sa && sb) return sa.latencyMs - sb.latencyMs;
                if (sa) return -1;
                if (sb) return 1;
                return 0;
              });
            const displayedMainMirrors =
              workingMainMirrors.length > 0 ? workingMainMirrors : rawMainMirrors;

            return (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-display font-extrabold uppercase tracking-wider text-zinc-400">
                    {t.settings.mainMirrors}
                  </span>
                  <span className="text-[10px] font-mono text-zinc-500 tabular-nums">
                    {workingMainMirrors.length}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {displayedMainMirrors.map((mirror) => {
                    const isActive = settings.app.activeMirror === mirror;
                    const status = mirrorsStatus.find((m) => m.url === mirror);
                    const isWorking = !status || (status.isAvailable && !status.needsVerification);
                    return (
                      <div
                        key={mirror}
                        onClick={() => handleSelectMainMirror(mirror, isWorking)}
                        aria-disabled={!isWorking}
                        className={`flex items-center justify-between p-3.5 rounded-2xl border transition-all group ${
                          !isWorking
                            ? 'bg-white/[0.02] border-white/[0.05] text-zinc-500 opacity-70 cursor-not-allowed'
                            : isActive
                              ? 'bg-brand-crimson/15 border-brand-ember text-white shadow-glow-sm cursor-pointer'
                              : 'bg-white/[0.04] border-white/[0.07] hover:border-white/20 text-zinc-300 cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 truncate min-w-0 mr-2">
                          <span
                            className={`w-2 h-2 rounded-full flex-shrink-0 ${
                              !status
                                ? isCheckingMirrors
                                  ? 'bg-zinc-500 animate-pulse'
                                  : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                                : status.isAvailable
                                  ? status.needsVerification
                                    ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]'
                                    : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                                  : 'bg-rose-500'
                            }`}
                          />
                          <span className="text-xs font-bold truncate font-mono">{mirror}</span>
                        </div>

                        <div className="flex items-center gap-2 flex-shrink-0">
                          {status && (
                            <span className="text-[10px] text-zinc-400 font-mono tabular-nums">
                              {status.isAvailable && status.latencyMs < 99999
                                ? `${status.latencyMs}ms${status.needsVerification ? ' (' + (t.settings.protection || 'защита') + ')' : ''}`
                                : t.settings.error}
                            </span>
                          )}
                          {status?.needsVerification && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleVerifyMirror(mirror);
                              }}
                              className="px-2.5 py-0.5 rounded-full bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/35 text-[10px] font-bold cursor-pointer"
                              title={t.details.passVerification}
                            >
                              {t.details.passVerification}
                            </button>
                          )}
                          {isActive && isWorking && (
                            <span className="px-2 py-0.5 rounded-full btn-ember text-white text-[9px] font-black uppercase">
                              {t.settings.active}
                            </span>
                          )}
                          {displayedMainMirrors.length > 1 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                removeCustomMirror(mirror);
                              }}
                              className="p-1 rounded-full hover:bg-rose-500/20 text-zinc-500 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-all cursor-pointer"
                              title={t.settings.deleteMirror}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {(() => {
            const mainMirrorSet = new Set(settings.app.mirrors || []);
            const animeMirrors = ANIME_MIRROR_SEEDS.filter((m) => !mainMirrorSet.has(m));
            const sortedAnimeMirrors = animeMirrors.slice().sort((a, b) => {
              const sa = mirrorsStatus.find((m) => m.url === a);
              const sb = mirrorsStatus.find((m) => m.url === b);
              const rank = (s?: typeof sa) => (!s ? 3 : s.isAvailable ? (s.needsVerification ? 1 : 0) : 2);
              const diff = rank(sa) - rank(sb);
              if (diff !== 0) return diff;
              if (sa && sb) return sa.latencyMs - sb.latencyMs;
              return 0;
            });
            const onlineAnimeCount = sortedAnimeMirrors.filter((url) => {
              const s = mirrorsStatus.find((m) => m.url === url);
              return s?.isAvailable && !s?.needsVerification;
            }).length;
            const hasCheckedAnime = sortedAnimeMirrors.some((url) => mirrorsStatus.some((m) => m.url === url));

            return sortedAnimeMirrors.length > 0 ? (
              <div className="space-y-2.5 pt-2 border-t border-white/[0.06]">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11px] font-display font-extrabold uppercase tracking-wider text-zinc-400">
                      {t.settings.animeMirrors}
                    </span>
                    <span className="text-[10px] text-zinc-500 truncate">
                      · {t.settings.animeMirrorsHint}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-zinc-400 tabular-nums">
                    {hasCheckedAnime ? `${onlineAnimeCount}/${sortedAnimeMirrors.length}` : sortedAnimeMirrors.length}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {sortedAnimeMirrors.map((mirror) => {
                    const status = mirrorsStatus.find((m) => m.url === mirror);
                    return (
                      <div
                        key={mirror}
                        className="flex items-center justify-between p-3.5 rounded-2xl border bg-white/[0.04] border-white/[0.07] text-zinc-300"
                      >
                        <div className="flex items-center gap-2.5 truncate min-w-0 mr-2">
                          <span
                            className={`w-2 h-2 rounded-full flex-shrink-0 ${
                              !status
                                ? isCheckingMirrors
                                  ? 'bg-zinc-500 animate-pulse'
                                  : 'bg-zinc-600'
                                : status.isAvailable
                                  ? status.needsVerification
                                    ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]'
                                    : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                                  : 'bg-rose-500'
                            }`}
                          />
                          <span className="text-xs font-bold truncate font-mono">{mirror}</span>
                        </div>

                        <div className="flex items-center gap-2 flex-shrink-0">
                          {status && (
                            <span className="text-[10px] text-zinc-400 font-mono tabular-nums">
                              {status.isAvailable && status.latencyMs < 99999
                                ? `${status.latencyMs}ms${status.needsVerification ? ' (' + (t.settings.protection || 'защита') + ')' : ''}`
                                : t.settings.error}
                            </span>
                          )}
                          {status?.needsVerification && (
                            <button
                              type="button"
                              onClick={() => handleVerifyMirror(mirror)}
                              className="px-2.5 py-0.5 rounded-full bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/35 text-[10px] font-bold cursor-pointer"
                              title={t.details.passVerification}
                            >
                              {t.details.passVerification}
                            </button>
                          )}
                          <span className="logo-pill px-2 py-0.5 rounded-full text-zinc-200 text-[9px] font-black uppercase">
                            {t.settings.animeBadge}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null;
          })()}

          <div className="flex items-center gap-2 pt-1">
            <input
              type="text"
              value={customMirror}
              onChange={(e) => setCustomMirror(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddCustomMirror()}
              placeholder={t.settings.addMirrorPlaceholder}
              className="flex-1 bg-[#0B070A] border border-white/[0.1] rounded-full px-4 py-2.5 text-xs text-white outline-none focus:border-brand-ember font-mono"
            />
            <button
              type="button"
              onClick={handleAddCustomMirror}
              className="px-5 py-2.5 rounded-full btn-ember text-white text-xs font-extrabold flex-shrink-0 cursor-pointer active:scale-95"
            >
              {t.settings.addMirrorBtn}
            </button>
          </div>
        </section>
        )}

        {/* Section: Video Player */}
        {isSectionVisible('player') && (
        <section className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel space-y-4">
          <h2 className="font-display text-sm font-black text-white flex items-center gap-2 pb-3 border-b border-white/[0.06]">
            <Tv className="w-4 h-4 text-brand-orange" />
            <span>{t.settings.player}</span>
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="flex items-center justify-between p-4 rounded-2xl bg-white/[0.04] border border-white/[0.07] cursor-pointer">
              <div>
                <div className="text-xs font-bold text-white">{t.settings.autoplay}</div>
                <div className="text-[11px] text-zinc-400 mt-0.5">{t.settings.autoplayDesc}</div>
              </div>
              <input
                type="checkbox"
                checked={settings.player.autoPlay}
                onChange={(e) =>
                  updateSettings({ player: { ...settings.player, autoPlay: e.target.checked } })
                }
                className="w-4 h-4 accent-brand-ember cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between p-4 rounded-2xl bg-white/[0.04] border border-white/[0.07] cursor-pointer">
              <div>
                <div className="text-xs font-bold text-white">{t.settings.autoNext}</div>
                <div className="text-[11px] text-zinc-400 mt-0.5">{t.settings.autoNextDesc}</div>
              </div>
              <input
                type="checkbox"
                checked={settings.player.autoPlayNextEpisode}
                onChange={(e) =>
                  updateSettings({
                    player: { ...settings.player, autoPlayNextEpisode: e.target.checked },
                  })
                }
                className="w-4 h-4 accent-brand-ember cursor-pointer"
              />
            </label>

            <div className="flex items-center justify-between p-4 rounded-2xl bg-white/[0.04] border border-white/[0.07]">
              <div>
                <div className="text-xs font-bold text-white">{t.settings.defaultQuality}</div>
                <div className="text-[11px] text-zinc-400 mt-0.5">{t.settings.defaultQualityDesc}</div>
              </div>
              <select
                aria-label={t.settings.defaultQuality}
                value={settings.player.defaultQuality}
                onChange={(e) =>
                  updateSettings({ player: { ...settings.player, defaultQuality: e.target.value } })
                }
                className="bg-[#0B070A] border border-white/[0.12] rounded-full px-4 py-1.5 text-xs text-white outline-none focus:border-brand-ember cursor-pointer font-bold"
              >
                <option value="auto" className="bg-[#140E12]">{t.settings.defaultQualityAuto}</option>
                <option value="2160p" className="bg-[#140E12]">4K (2160p)</option>
                <option value="1440p" className="bg-[#140E12]">2K (1440p)</option>
                <option value="1080p" className="bg-[#140E12]">1080p</option>
                <option value="720p" className="bg-[#140E12]">720p</option>
                <option value="480p" className="bg-[#140E12]">480p</option>
                <option value="360p" className="bg-[#140E12]">360p</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-3 p-4 rounded-2xl bg-white/[0.04] border border-white/[0.07]">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white">{t.settings.seekInterval}</div>
                <div className="text-[11px] text-zinc-400 mt-0.5">{t.settings.seekIntervalDesc}</div>
              </div>
              <select
                aria-label={t.settings.seekInterval}
                value={normalizeSeekStepSec(settings.player.seekStepSec)}
                onChange={(e) =>
                  updateSettings({
                    player: { ...settings.player, seekStepSec: normalizeSeekStepSec(Number(e.target.value)) },
                  })
                }
                className="bg-[#0B070A] border border-white/[0.12] rounded-full px-4 py-1.5 text-xs text-white outline-none focus:border-brand-ember cursor-pointer font-bold flex-shrink-0"
              >
                {SEEK_STEP_OPTIONS.map((sec) => (
                  <option key={sec} value={sec} className="bg-[#140E12]">
                    {sec} {t.settings.seekSecondsUnit}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-white/[0.04] border border-white/[0.07]">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white">{t.settings.playerMenuPosition}</div>
                <div className="text-[11px] text-zinc-400 mt-0.5">{t.settings.playerMenuPositionDesc}</div>
              </div>
              <div className="flex items-center bg-[#0B070A] p-1 rounded-full border border-white/[0.08] self-start sm:self-auto flex-shrink-0">
                {(
                  [
                    { id: 'bottom', label: t.settings.playerMenuBottom },
                    { id: 'top', label: t.settings.playerMenuTop },
                  ] as const
                ).map((opt) => {
                  const active = (settings.player.menuPosition === 'top' ? 'top' : 'bottom') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        updateSettings({
                          player: { ...settings.player, menuPosition: opt.id },
                        })
                      }
                      className={`px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
                        active ? 'btn-ember text-white' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
        )}

        {/* Section: Keyboard Shortcuts */}
        {isSectionVisible('hotkeys') && (
        <section className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-white/[0.06] flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-brand-crimson/15 border border-brand-ember/30 flex items-center justify-center text-brand-orange flex-shrink-0">
                <Keyboard className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-sm font-black text-white">{t.settings.hotkeys}</h2>
                <p className="text-xs text-zinc-400 mt-0.5">{t.settings.hotkeysDesc}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleResetAllHotkeys}
              disabled={!hasCustomHotkeys}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-bold text-zinc-200 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer active:scale-95"
            >
              <RotateCcw className="w-3.5 h-3.5 text-brand-orange" />
              <span>{t.settings.hotkeysReset}</span>
            </button>
          </div>

          {hotkeyNotice && (
            <div
              className={`text-xs p-3 rounded-2xl border animate-fadeIn ${
                hotkeyNotice.type === 'error'
                  ? 'text-amber-200 bg-amber-950/35 border-amber-500/35'
                  : 'text-emerald-300 bg-emerald-950/35 border-emerald-500/30'
              }`}
            >
              {hotkeyNotice.text}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {hotkeyItems.map(({ action, label }) => {
              const isRecording = recordingAction === action;
              const isModified = hotkeys[action] !== DEFAULT_HOTKEYS[action];
              return (
                <div
                  key={action}
                  className={`flex items-center justify-between gap-2 p-3.5 rounded-2xl border transition-all ${
                    isRecording
                      ? 'bg-brand-crimson/15 border-brand-ember shadow-glow-sm'
                      : 'bg-white/[0.04] border-white/[0.07]'
                  }`}
                >
                  <span className="text-xs font-bold text-zinc-200 truncate">{label}</span>

                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    {isModified && !isRecording && (
                      <button
                        type="button"
                        onClick={() => handleResetSingleHotkey(action)}
                        aria-label={`${t.settings.hotkeysReset}: ${label}`}
                        title={t.settings.hotkeysReset}
                        className="p-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.14] text-zinc-400 hover:text-white cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}

                    <button
                      type="button"
                      data-hotkey-btn={action}
                      onClick={() => {
                        setHotkeyNotice(null);
                        setRecordingAction(isRecording ? null : action);
                      }}
                      aria-pressed={isRecording}
                      className={`min-w-[84px] px-3 py-1.5 rounded-full text-xs font-mono font-bold text-center cursor-pointer transition-all ${
                        isRecording
                          ? 'btn-ember text-white animate-pulse'
                          : isModified
                            ? 'bg-brand-crimson/20 border border-brand-ember/50 text-white hover:bg-brand-crimson/30'
                            : 'logo-pill text-zinc-100 hover:border-brand-orange/60'
                      }`}
                    >
                      {isRecording ? t.settings.hotkeysPressKey : formatShortcutLabel(hotkeys[action])}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
        )}

        {/* Section: Interests & Adaptive Recommendations */}
        {isSectionVisible('interests') && (
        <section className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-white/[0.06] flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-brand-crimson/15 border border-brand-ember/30 flex items-center justify-center text-brand-orange flex-shrink-0">
                <Wand2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-sm font-black text-white">{t.interests.settingsTitle}</h2>
                <p className="text-xs text-zinc-400 mt-0.5">{t.interests.settingsDesc}</p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setInterestsModalOpen(true)}
                className="flex items-center gap-1.5 px-4 py-2 rounded-full btn-ember text-white text-xs font-extrabold cursor-pointer active:scale-95"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{t.interests.editBtn}</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  await resetUserInterests();
                  setInterestsResetDone(true);
                  setTimeout(() => setInterestsResetDone(false), 3000);
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-bold text-zinc-300 hover:text-white cursor-pointer active:scale-95"
              >
                <RotateCcw className="w-3.5 h-3.5 text-brand-orange" />
                <span>{interestsResetDone ? t.interests.resetDone : t.interests.resetBtn}</span>
              </button>
            </div>
          </div>

          {(() => {
            const profile = normalizeInterestsProfile(settings.interests);
            const topGenres = getTopGenres(profile, 8);
            const hasLearned = Object.keys(profile.genreScores).length > 0 || Object.keys(profile.typeScores).length > 0;
            return (
              <div className="space-y-3">
                {profile.favoriteTypes.length > 0 && (
                  <div className="flex items-center flex-wrap gap-2">
                    {profile.favoriteTypes.map((type) => (
                      <span
                        key={type}
                        className="px-3 py-1 rounded-full bg-brand-crimson/15 border border-brand-ember/35 text-xs font-bold text-white"
                      >
                        {t.catalog.categories[type]}
                      </span>
                    ))}
                  </div>
                )}

                {topGenres.length > 0 ? (
                  <div className="flex items-center flex-wrap gap-2">
                    {topGenres.map((g) => (
                      <span
                        key={g.id}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.05] border border-white/[0.09] text-xs font-bold text-zinc-200"
                      >
                        <span>{translateGenre(g.id)}</span>
                        {g.source === 'learned' && (
                          <span className="text-[10px] font-semibold text-brand-orange">
                            · {t.interests.learnedLabel}
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-zinc-400">{t.interests.noInterestsYet}</p>
                )}

                {hasLearned && (
                  <p className="text-[11px] text-emerald-300/90 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" />
                    <span>{t.interests.profileAdapted}</span>
                  </p>
                )}
              </div>
            );
          })()}
        </section>
        )}

        {/* Section: Home Sections */}
        {isSectionVisible('homeSections') && (
        <section className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel space-y-4">
          <h2 className="font-display text-sm font-black text-white pb-3 border-b border-white/[0.06]">
            {t.settings.homeSections}
          </h2>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { id: 'hero', label: t.settings.secHero },
              { id: 'continueWatching', label: t.settings.secContinue },
              { id: 'popular', label: t.settings.secPopular },
              { id: 'newReleases', label: t.settings.secNew },
              { id: 'topMovies', label: t.settings.secTopMovies },
              { id: 'topSeries', label: t.settings.secTopSeries },
              { id: 'recommendations', label: t.settings.secRecommendations },
              { id: 'expected', label: t.settings.secExpected },
            ].map((sec) => {
              const enabled = Boolean((settings.homeSections as any)[sec.id]);
              return (
                <button
                  key={sec.id}
                  type="button"
                  aria-pressed={enabled}
                  onClick={() => handleToggleHomeSection(sec.id as any)}
                  className={`p-3 rounded-2xl border text-xs font-bold text-left flex items-center justify-between cursor-pointer ${
                    enabled
                      ? 'bg-brand-crimson/15 border-brand-ember text-white shadow-glow-sm'
                      : 'bg-white/[0.04] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <span className="truncate pr-1">{sec.label}</span>
                  {enabled && <Check className="w-3.5 h-3.5 text-brand-orange flex-shrink-0" />}
                </button>
              );
            })}
          </div>
        </section>
        )}

        {/* Section: Data Management */}
        {isSectionVisible('data') && (
        <section className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel space-y-4">
          <h2 className="font-display text-sm font-black text-white flex items-center gap-2 pb-3 border-b border-white/[0.06]">
            <Database className="w-4 h-4 text-brand-orange" />
            <span>{t.settings.dataManagement}</span>
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={handleClearCache}
              className="flex items-center justify-center gap-2 p-3 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-bold text-zinc-200 cursor-pointer"
            >
              <Trash2 className="w-4 h-4 text-brand-orange" />
              <span>{cacheCleared ? t.settings.cacheCleared : t.settings.clearCache}</span>
            </button>

            <button
              type="button"
              onClick={handleExportBackup}
              className="flex items-center justify-center gap-2 p-3 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-bold text-zinc-200 cursor-pointer"
            >
              <Download className="w-4 h-4 text-brand-orange" />
              <span>{t.settings.exportBackup}</span>
            </button>

            <label className="flex items-center justify-center gap-2 p-3 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-bold text-zinc-200 cursor-pointer">
              <Upload className="w-4 h-4 text-brand-orange" />
              <span>{t.settings.importBackup}</span>
              <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
            </label>
          </div>

          {importStatus && (
            <div className="text-xs text-emerald-300 bg-emerald-950/35 p-3 rounded-2xl border border-emerald-500/30">
              {importStatus}
            </div>
          )}
        </section>
        )}

        {/* Section: About */}
        {isSectionVisible('about') && (
        <section className="p-4 sm:p-6 rounded-2xl sm:rounded-3xl cinema-panel space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <div className="logo-ring rounded-full flex-shrink-0">
                <img src={appLogo} alt="HDRezka Desktop" width={64} height={64} className="w-16 h-16 rounded-full object-cover block" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-display text-base font-black tracking-wider text-white">
                    HD<span className="text-ember-gradient">REZKA</span> Desktop
                  </span>
                  <span className="logo-pill px-2.5 py-0.5 rounded-full text-white text-[10px] font-display font-black uppercase">
                    PC · v{APP_VERSION}
                  </span>
                </div>
                <p className="text-xs text-zinc-400 mt-1.5 max-w-md leading-relaxed">{t.settings.aboutDesc}</p>
                <div className="text-[11px] text-zinc-500 mt-2 font-semibold">
                  {t.settings.license} · {t.settings.developers} · Neon Ember Cinema UI
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap flex-shrink-0">
              <button
                type="button"
                onClick={() => setIsPrivacyOpen(true)}
                className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-bold text-zinc-200 hover:text-white active:scale-95 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-brand-orange" aria-hidden="true" />
                <span>{t.privacy.buttonLabel}</span>
              </button>

              <button
                type="button"
                onClick={() => openExternal(TELEGRAM_CHANNEL_URL)}
                className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold text-zinc-400 hover:text-white active:scale-95 cursor-pointer"
                title="Telegram @HDRezkaPC"
              >
                <Send className="w-3.5 h-3.5 opacity-75" />
                <span>@HDRezkaPC</span>
              </button>

              <a
                href="https://github.com/KDGOfficial/HDRezka-App"
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-bold text-white flex-shrink-0 active:scale-95"
              >
                <span>GitHub Repository</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          {/* Unobtrusive collapsible "About the Author" disclosure */}
          <details className="author-disclosure border-t border-white/[0.06] pt-4">
            <summary className="flex items-center justify-between gap-3 cursor-pointer rounded-2xl px-3 py-2 -mx-3 hover:bg-white/[0.04]">
              <span className="flex items-center gap-2.5 min-w-0">
                <ChevronRight
                  className="author-disclosure-chevron w-4 h-4 text-brand-orange flex-shrink-0"
                  aria-hidden="true"
                />
                <span className="logo-ring rounded-full flex-shrink-0">
                  <img
                    src={authorPhoto}
                    alt=""
                    width={26}
                    height={26}
                    loading="lazy"
                    decoding="async"
                    className="w-[26px] h-[26px] rounded-full object-cover object-top block"
                  />
                </span>
                <span className="font-display text-xs font-black text-white truncate">{t.settings.authorToggle}</span>
                <span className="text-xs text-zinc-400 truncate">· KDG (@KDGOfficial)</span>
              </span>
              <span className="logo-pill px-2.5 py-0.5 rounded-full text-[10px] font-bold text-zinc-200 flex-shrink-0">
                {t.settings.authorBadge}
              </span>
            </summary>

            <div className="mt-4 p-4 rounded-2xl bg-white/[0.03] border border-white/[0.07] flex flex-col sm:flex-row items-start gap-4">
              <div className="logo-ring rounded-2xl flex-shrink-0">
                <img
                  src={authorPhoto}
                  alt="KDG (KDGOfficial)"
                  width={84}
                  height={84}
                  loading="lazy"
                  decoding="async"
                  className="w-[84px] h-[84px] rounded-[14px] object-cover object-top block"
                />
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-display text-sm font-black text-white">KDG</span>
                  <span className="font-mono text-[11px] text-brand-orange">@KDGOfficial</span>
                  <span className="px-2 py-0.5 rounded-full bg-brand-crimson/15 border border-brand-ember/35 text-[10px] font-bold text-amber-200">
                    {t.settings.authorBadge}
                  </span>
                </div>

                <p className="text-[11px] font-semibold text-zinc-300">{t.settings.authorRole}</p>
                <p className="text-xs text-zinc-200 leading-relaxed">{t.settings.authorFirstApp}</p>
                <p className="text-[11px] text-zinc-400 leading-relaxed">{t.settings.authorGithubInfo}</p>

                <div className="flex items-center gap-2 flex-wrap pt-1.5">
                  <button
                    type="button"
                    onClick={() => openExternal(AUTHOR_YOUTUBE_URL)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full btn-ember text-white text-xs font-extrabold active:scale-95 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    <span>{t.settings.authorYoutube}</span>
                    <ExternalLink className="w-3 h-3 opacity-80" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => openExternal(AUTHOR_TELEGRAM_URL)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-bold text-white active:scale-95 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5 text-brand-orange" aria-hidden="true" />
                    <span>{t.settings.authorTelegram}</span>
                    <ExternalLink className="w-3 h-3 opacity-60" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => openExternal(AUTHOR_GITHUB_URL)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold text-zinc-300 hover:text-white active:scale-95 cursor-pointer"
                  >
                    <Code2 className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
                    <span>{t.settings.authorGithub}</span>
                    <ExternalLink className="w-3 h-3 opacity-50" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </details>
        </section>
        )}
        </div>
      </div>

      <PrivacyPolicyModal isOpen={isPrivacyOpen} onClose={() => setIsPrivacyOpen(false)} />
    </div>
  );
};
