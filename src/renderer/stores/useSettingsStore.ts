import { create } from 'zustand';
import {
  UserSettings,
  MirrorStatus,
  UpdateInfo,
  UpdateProgress,
  ContentType,
  UserInterestsProfile,
  UserProfile,
  WishlistItem,
  EpisodeReminderItem,
} from '../../shared/types';
import { DEFAULT_USER_SETTINGS, ANIME_MIRROR_SEEDS, OPEN_MIRROR_SEEDS } from '../../shared/constants';
import { cacheWinterThemeMode, cacheWinterSnow } from '../../shared/winterTheme';
import { cacheDarkPalette, getCachedDarkPalette } from '../../shared/darkPalette';
import {
  checkWishlistItemAvailability,
  findNewlyAiredEpisode,
  formatReleaseDateDisplay,
  getEpisodeKey,
  getNextUpcomingEpisode,
  getWishlistReleaseInfo,
  isBetterReleaseDate,
  parseReleaseDate,
  sanitizeReleaseDate,
} from '../../shared/utils';
import { getTranslation } from '../i18n';
import {
  InteractionKind,
  createEmptyInterestsProfile,
  normalizeInterestsProfile,
  recordTasteInteraction,
} from '../../shared/recommendations';

interface SettingsState {
  settings: UserSettings;
  settingsLoaded: boolean;
  mirrorsStatus: MirrorStatus[];
  isCheckingMirrors: boolean;
  isFindingMirrors: boolean;
  verificationEpoch: number;

  // Auto-Update State
  updateInfo: UpdateInfo | null;
  isCheckingUpdate: boolean;
  updateProgress: UpdateProgress | null;
  isUpdateModalOpen: boolean;
  updateScheduledOnExit: boolean;
  dismissedUpdateVersion: string | null;

  // Adaptive Interests Modal
  isInterestsModalOpen: boolean;

  // Local Profiles & Library Refresh Revision
  profiles: UserProfile[];
  activeProfileId: string;
  activeProfile: UserProfile | null;
  isProfileModalOpen: boolean;
  libraryRevision: number;

  // Google Drive Reminder & Global Warning Toast
  isGDriveReminderOpen: boolean;
  globalNotice: {
    type: 'warning' | 'info' | 'success';
    title: string;
    message: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null;
  isCheckingWishlist: boolean;
  isCheckingEpisodeReminders: boolean;
  checkingWishlistDateIds: string[];

  loadSettings: () => Promise<void>;
  updateSettings: (newSettings: Partial<UserSettings>) => Promise<void>;
  loadProfiles: () => Promise<void>;
  createProfile: (input: { name: string; localOnly?: boolean; avatarColor?: string; avatarEmoji?: string }) => Promise<UserProfile | null>;
  switchProfile: (profileId: string) => Promise<boolean>;
  updateProfile: (profileId: string, patch: Partial<Pick<UserProfile, 'name' | 'localOnly' | 'avatarColor' | 'avatarEmoji'>>) => Promise<void>;
  deleteProfile: (profileId: string) => Promise<boolean>;
  setProfileModalOpen: (open: boolean) => void;
  bumpLibraryRevision: () => void;
  setGDriveReminderOpen: (open: boolean) => void;
  showGlobalNotice: (
    notice: {
      type: 'warning' | 'info' | 'success';
      title: string;
      message: string;
      actionLabel?: string;
      onAction?: () => void;
    },
    durationMs?: number
  ) => void;
  dismissGlobalNotice: () => void;
  toggleWishlist: (item: Omit<WishlistItem, 'addedAt'>, displayTitle?: string) => Promise<boolean>;
  removeFromWishlist: (mediaId: string) => Promise<void>;
  enrichWishlistDates: () => Promise<void>;
  checkWishlistReleases: (options?: {
    force?: boolean;
    onOpenMedia?: (item: WishlistItem) => void;
  }) => Promise<WishlistItem[]>;
  toggleEpisodeReminder: (
    item: Omit<EpisodeReminderItem, 'addedAt'>,
    displayTitle?: string
  ) => Promise<boolean>;
  removeEpisodeReminder: (mediaId: string) => Promise<void>;
  checkEpisodeReminders: (options?: {
    force?: boolean;
    onOpenMedia?: (item: EpisodeReminderItem) => void;
  }) => Promise<EpisodeReminderItem[]>;
  setInterestsModalOpen: (open: boolean) => void;
  saveUserInterests: (favoriteGenres: string[], favoriteTypes: ContentType[], completed?: boolean) => Promise<void>;
  recordTasteSignal: (
    item: { id?: string; genres?: string[]; url?: string; info?: string; type?: ContentType },
    kind: InteractionKind
  ) => void;
  resetUserInterests: () => Promise<void>;
  checkMirrors: () => Promise<void>;
  findOnlineMirrors: () => Promise<number>;
  verifyMirror: (targetUrl?: string) => Promise<boolean>;
  setActiveMirror: (mirror: string) => Promise<boolean>;
  removeCustomMirror: (mirror: string) => Promise<void>;

  checkForUpdates: (notifyIfAvailable?: boolean) => Promise<UpdateInfo | null>;
  runAutoUpdateCheck: (trigger?: 'startup' | 'periodic', canOpenModal?: boolean) => Promise<void>;
  downloadUpdate: (scheduleOnExitAfter?: boolean) => Promise<void>;
  installUpdate: () => Promise<void>;
  scheduleUpdateOnExit: (enabled?: boolean) => Promise<boolean>;
  setUpdateModalOpen: (open: boolean) => void;
}

const recentSignalKeys = new Map<string, number>();
const enrichedWishlistIds = new Set<string>();
let globalNoticeTimer: ReturnType<typeof setTimeout> | null = null;

function getInitialTheme(): UserSettings['theme'] {
  try {
    const saved = localStorage.getItem('color-scheme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {}
  return DEFAULT_USER_SETTINGS.theme;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: {
    ...DEFAULT_USER_SETTINGS,
    theme: getInitialTheme(),
    darkPalette: getCachedDarkPalette(),
  },
  settingsLoaded: false,
  mirrorsStatus: [],
  isCheckingMirrors: false,
  isFindingMirrors: false,
  verificationEpoch: 0,

  updateInfo: null,
  isCheckingUpdate: false,
  updateProgress: null,
  isUpdateModalOpen: false,
  updateScheduledOnExit: false,
  dismissedUpdateVersion: null,
  isInterestsModalOpen: false,

  profiles: [],
  activeProfileId: 'default',
  activeProfile: null,
  isProfileModalOpen: false,
  libraryRevision: 0,

  isGDriveReminderOpen: false,
  globalNotice: null,
  isCheckingWishlist: false,
  isCheckingEpisodeReminders: false,
  checkingWishlistDateIds: [],

  loadSettings: async () => {
    if (window.api) {
      try {
        const [s, p] = await Promise.all([
          window.api.getSettings(),
          typeof window.api.getProfiles === 'function'
            ? window.api.getProfiles().catch(() => null)
            : Promise.resolve(null),
        ]);
        set({
          settings: {
            ...s,
            wishlist: Array.isArray(s.wishlist) ? s.wishlist : [],
            episodeReminders: Array.isArray(s.episodeReminders) ? s.episodeReminders : [],
          },
          settingsLoaded: true,
          ...(p?.profiles
            ? {
                profiles: p.profiles,
                activeProfileId: p.activeProfileId,
                activeProfile: p.activeProfile,
              }
            : {}),
        });

        // Check updates on start (downloads only when user has update reminders & auto-download enabled)
        get().runAutoUpdateCheck('startup').catch(() => {});
      } catch (err) {
        console.error('Failed to load settings:', err);
        set({ settingsLoaded: true });
      }
    } else {
      set({ settingsLoaded: true });
    }
  },

  loadProfiles: async () => {
    if (!window.api?.getProfiles) return;
    try {
      const p = await window.api.getProfiles();
      if (p?.profiles) {
        set({
          profiles: p.profiles,
          activeProfileId: p.activeProfileId,
          activeProfile: p.activeProfile,
        });
      }
    } catch (err) {
      console.error('Failed to load profiles:', err);
    }
  },

  createProfile: async (input) => {
    if (!window.api?.createProfile) return null;
    try {
      const res = await window.api.createProfile(input);
      set({
        profiles: res.profiles,
        activeProfileId: res.activeProfileId,
        activeProfile: res.activeProfile,
      });
      return res.profile;
    } catch (err) {
      console.error('Failed to create profile:', err);
      return null;
    }
  },

  switchProfile: async (profileId) => {
    if (!window.api?.switchProfile) return false;
    try {
      const res = await window.api.switchProfile(profileId);
      set((state) => ({
        profiles: res.profiles,
        activeProfileId: res.activeProfileId,
        activeProfile: res.activeProfile,
        settings: res.settings,
        libraryRevision: state.libraryRevision + 1,
      }));
      return true;
    } catch (err) {
      console.error('Failed to switch profile:', err);
      return false;
    }
  },

  updateProfile: async (profileId, patch) => {
    if (!window.api?.updateProfile) return;
    try {
      const res = await window.api.updateProfile(profileId, patch);
      set({
        profiles: res.profiles,
        activeProfileId: res.activeProfileId,
        activeProfile: res.activeProfile,
      });
    } catch (err) {
      console.error('Failed to update profile:', err);
    }
  },

  deleteProfile: async (profileId) => {
    if (!window.api?.deleteProfile) return false;
    try {
      const res = await window.api.deleteProfile(profileId);
      set((state) => ({
        profiles: res.profiles,
        activeProfileId: res.activeProfileId,
        activeProfile: res.activeProfile,
        settings: res.settings,
        libraryRevision: state.libraryRevision + 1,
      }));
      return Boolean(res.ok);
    } catch (err) {
      console.error('Failed to delete profile:', err);
      return false;
    }
  },

  setProfileModalOpen: (open: boolean) => set({ isProfileModalOpen: open }),
  bumpLibraryRevision: () => set((state) => ({ libraryRevision: state.libraryRevision + 1 })),
  setGDriveReminderOpen: (open: boolean) => set({ isGDriveReminderOpen: open }),

  showGlobalNotice: (notice, durationMs = 9000) => {
    if (globalNoticeTimer) clearTimeout(globalNoticeTimer);
    set({ globalNotice: notice });
    if (durationMs > 0) {
      globalNoticeTimer = setTimeout(() => {
        globalNoticeTimer = null;
        set({ globalNotice: null });
      }, durationMs);
    }
  },

  dismissGlobalNotice: () => {
    if (globalNoticeTimer) {
      clearTimeout(globalNoticeTimer);
      globalNoticeTimer = null;
    }
    set({ globalNotice: null });
  },

  toggleWishlist: async (item, displayTitle) => {
    const current = Array.isArray(get().settings.wishlist) ? get().settings.wishlist! : [];
    const exists = current.some((w) => w.mediaId === item.mediaId);
    const cleanDate = sanitizeReleaseDate(item.releaseDate) || undefined;
    let next: WishlistItem[];
    if (exists) {
      next = current.filter((w) => w.mediaId !== item.mediaId);
    } else {
      next = [{ ...item, releaseDate: cleanDate, addedAt: Date.now() }, ...current];
      try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
          Notification.requestPermission().catch(() => {});
        }
      } catch {}
    }
    await get().updateSettings({ wishlist: next });
    if (exists) {
      set((s) => ({
        checkingWishlistDateIds: s.checkingWishlistDateIds.filter((id) => id !== item.mediaId),
      }));
      return false;
    }

    const labelTitle = displayTitle || item.title;
    const formatAddedMessage = (entry: Pick<WishlistItem, 'releaseDate' | 'year' | 'notifiedAt' | 'notifiedQuality'>) => {
      const t = getTranslation();
      const lang = (get().settings.language || 'ru') as 'ru' | 'uk' | 'en';
      const info = getWishlistReleaseInfo(entry);
      const formattedDate = info.cleanReleaseDate ? formatReleaseDateDisplay(info.cleanReleaseDate, lang) : '';

      if (info.status === 'today') {
        return t.favorites.wishlistAddedToday
          .replace('{title}', labelTitle)
          .replace('{date}', formattedDate || t.favorites.wishlistReleaseToday);
      }
      if (info.status === 'upcoming' && info.precision === 'exact' && info.daysUntil !== null && info.daysUntil > 0) {
        return t.favorites.wishlistAddedExact
          .replace('{title}', labelTitle)
          .replace('{date}', formattedDate)
          .replace('{days}', String(info.daysUntil));
      }
      if (info.status === 'released_waiting_hd' && formattedDate) {
        return t.favorites.wishlistAddedWaitingHd
          .replace('{title}', labelTitle)
          .replace('{date}', formattedDate);
      }
      if (info.precision === 'approximate') {
        const approxLabel = formattedDate || (info.year ? String(info.year) : '');
        if (approxLabel && info.approxDaysUntil !== null && info.approxDaysUntil > 0) {
          return t.favorites.wishlistAddedApproxDays
            .replace('{title}', labelTitle)
            .replace('{date}', approxLabel)
            .replace('{days}', String(info.approxDaysUntil));
        }
        if (approxLabel) {
          return t.favorites.wishlistAddedApprox
            .replace('{title}', labelTitle)
            .replace('{date}', approxLabel);
        }
      }
      return t.details.wishlistAddedMsg.replace('{title}', labelTitle);
    };

    const t = getTranslation();
    const hasExactAlready = Boolean(cleanDate && parseReleaseDate(cleanDate));
    const canCheckInternet =
      typeof window !== 'undefined' &&
      (typeof window.api?.lookupReleaseDate === 'function' || typeof window.api?.getDetails === 'function');

    if (hasExactAlready || !canCheckInternet) {
      get().showGlobalNotice(
        {
          type: 'info',
          title: t.details.wishlistAddedTitle,
          message: formatAddedMessage({ releaseDate: cleanDate, year: item.year }),
        },
        6500
      );
      return true;
    }

    // Immediately inform the user we're checking the exact release date on the internet
    get().showGlobalNotice(
      {
        type: 'info',
        title: t.details.wishlistAddedTitle,
        message: t.details.wishlistCheckingDateMsg.replace('{title}', labelTitle),
      },
      8000
    );

    set((s) => ({
      checkingWishlistDateIds: s.checkingWishlistDateIds.includes(item.mediaId)
        ? s.checkingWishlistDateIds
        : [...s.checkingWishlistDateIds, item.mediaId],
    }));

    // Background release-date enrichment via internet lookup + mirror details
    (async () => {
      try {
        const [lookupRes, detailsRes] = await Promise.allSettled([
          typeof window.api?.lookupReleaseDate === 'function'
            ? window.api.lookupReleaseDate({
                mediaId: item.mediaId,
                title: item.title,
                origTitle: item.origTitle,
                year: item.year,
                type: item.type,
                url: item.url,
                releaseDate: cleanDate,
              })
            : Promise.resolve(null),
          !cleanDate && typeof window.api?.getDetails === 'function'
            ? window.api.getDetails(item.url || item.mediaId, {
                id: item.mediaId,
                title: item.title,
                origTitle: item.origTitle,
                poster: item.poster,
                type: item.type,
                year: item.year,
                url: item.url,
              })
            : Promise.resolve(null),
        ]);

        const lookupVal = lookupRes.status === 'fulfilled' ? lookupRes.value : null;
        const detailsVal = detailsRes.status === 'fulfilled' ? detailsRes.value : null;

        let bestDate = cleanDate;
        const candidateDates = [lookupVal?.releaseDate, detailsVal?.releaseDate];
        for (const cand of candidateDates) {
          if (isBetterReleaseDate(cand, bestDate)) {
            bestDate = sanitizeReleaseDate(cand) || bestDate;
          }
        }
        const bestYear =
          item.year ||
          (lookupVal?.year && lookupVal.year >= 1900 ? lookupVal.year : undefined) ||
          (detailsVal?.year && detailsVal.year >= 1900 ? detailsVal.year : undefined);

        const latest = Array.isArray(get().settings.wishlist) ? get().settings.wishlist! : [];
        const stillExists = latest.some((w) => w.mediaId === item.mediaId);
        if (!stillExists) return;

        if ((bestDate && bestDate !== cleanDate) || (bestYear && bestYear !== item.year)) {
          const enriched = latest.map((w) =>
            w.mediaId === item.mediaId
              ? {
                  ...w,
                  releaseDate: bestDate || w.releaseDate,
                  year: w.year || bestYear,
                }
              : w
          );
          await get().updateSettings({ wishlist: enriched }).catch(() => {});
        }

        const latestT = getTranslation();
        get().showGlobalNotice(
          {
            type: 'info',
            title: latestT.details.wishlistAddedTitle,
            message: formatAddedMessage({ releaseDate: bestDate, year: bestYear }),
          },
          7000
        );
      } catch {
        const latest = Array.isArray(get().settings.wishlist) ? get().settings.wishlist! : [];
        if (!latest.some((w) => w.mediaId === item.mediaId)) return;
        const latestT = getTranslation();
        get().showGlobalNotice(
          {
            type: 'info',
            title: latestT.details.wishlistAddedTitle,
            message: formatAddedMessage({ releaseDate: cleanDate, year: item.year }),
          },
          6000
        );
      } finally {
        set((s) => ({
          checkingWishlistDateIds: s.checkingWishlistDateIds.filter((id) => id !== item.mediaId),
        }));
      }
    })();

    return true;
  },

  removeFromWishlist: async (mediaId) => {
    const current = Array.isArray(get().settings.wishlist) ? get().settings.wishlist! : [];
    const next = current.filter((w) => w.mediaId !== mediaId);
    if (next.length !== current.length) {
      await get().updateSettings({ wishlist: next });
    }
    set((s) => ({
      checkingWishlistDateIds: s.checkingWishlistDateIds.filter((id) => id !== mediaId),
    }));
  },

  enrichWishlistDates: async () => {
    if (
      typeof window === 'undefined' ||
      (typeof window.api?.lookupReleaseDate !== 'function' && typeof window.api?.getDetails !== 'function')
    ) {
      return;
    }
    const list = Array.isArray(get().settings.wishlist) ? get().settings.wishlist! : [];
    const missing = list
      .filter((w) => !w.notifiedAt && !parseReleaseDate(w.releaseDate) && !enrichedWishlistIds.has(w.mediaId))
      .slice(0, 6);
    if (missing.length === 0) return;
    missing.forEach((w) => enrichedWishlistIds.add(w.mediaId));

    const idsToMark = missing.map((w) => w.mediaId);
    set((s) => ({
      checkingWishlistDateIds: Array.from(new Set([...s.checkingWishlistDateIds, ...idsToMark])),
    }));

    const updates = new Map<string, { releaseDate?: string; year?: number }>();
    try {
      for (const item of missing) {
        try {
          const existingClean = sanitizeReleaseDate(item.releaseDate);
          const [lookupRes, detailsRes] = await Promise.allSettled([
            typeof window.api?.lookupReleaseDate === 'function'
              ? window.api.lookupReleaseDate({
                  mediaId: item.mediaId,
                  title: item.title,
                  origTitle: item.origTitle,
                  year: item.year,
                  type: item.type,
                  url: item.url,
                  releaseDate: existingClean || undefined,
                })
              : Promise.resolve(null),
            !existingClean && typeof window.api?.getDetails === 'function'
              ? window.api.getDetails(item.url || item.mediaId, {
                  id: item.mediaId,
                  title: item.title,
                  origTitle: item.origTitle,
                  poster: item.poster,
                  type: item.type,
                  year: item.year,
                  url: item.url,
                })
              : Promise.resolve(null),
          ]);
          const lookupVal = lookupRes.status === 'fulfilled' ? lookupRes.value : null;
          const detailsVal = detailsRes.status === 'fulfilled' ? detailsRes.value : null;

          let bestDate = existingClean;
          for (const cand of [lookupVal?.releaseDate, detailsVal?.releaseDate]) {
            if (isBetterReleaseDate(cand, bestDate)) {
              bestDate = sanitizeReleaseDate(cand) || bestDate;
            }
          }
          const fetchedYear =
            (lookupVal?.year && lookupVal.year >= 1900 ? lookupVal.year : undefined) ||
            (detailsVal?.year && detailsVal.year >= 1900 ? detailsVal.year : undefined);
          if ((bestDate && bestDate !== existingClean) || (fetchedYear && !item.year)) {
            updates.set(item.mediaId, { releaseDate: bestDate || undefined, year: fetchedYear });
          }
        } catch {}
      }
      if (updates.size === 0) return;
      const latest = Array.isArray(get().settings.wishlist) ? get().settings.wishlist! : [];
      const merged = latest.map((w) => {
        const patch = updates.get(w.mediaId);
        if (!patch) return w;
        return {
          ...w,
          releaseDate: isBetterReleaseDate(patch.releaseDate, w.releaseDate) ? patch.releaseDate : w.releaseDate,
          year: w.year || patch.year,
        };
      });
      await get().updateSettings({ wishlist: merged });
    } finally {
      const clearSet = new Set(idsToMark);
      set((s) => ({
        checkingWishlistDateIds: s.checkingWishlistDateIds.filter((id) => !clearSet.has(id)),
      }));
    }
  },

  checkWishlistReleases: async (options) => {
    if (get().isCheckingWishlist || typeof window === 'undefined' || !window.api?.getDetails || !window.api?.getStream) {
      return [];
    }
    const list = Array.isArray(get().settings.wishlist) ? get().settings.wishlist! : [];
    const now = Date.now();
    const minIntervalMs = 30 * 60 * 1000;
    const candidates = list
      .filter((item) => !item.notifiedAt && (options?.force || !item.lastCheckedAt || now - item.lastCheckedAt >= minIntervalMs))
      .sort((a, b) => (a.lastCheckedAt || 0) - (b.lastCheckedAt || 0))
      .slice(0, options?.force ? 10 : 5);
    if (candidates.length === 0) {
      if (options?.force) {
        const t = getTranslation();
        get().showGlobalNotice(
          { type: 'info', title: t.favorites.wishlistCheckNoneTitle, message: t.favorites.wishlistCheckNoneMsg },
          5000
        );
      }
      return [];
    }

    set({ isCheckingWishlist: true });
    const newlyReleased: WishlistItem[] = [];
    try {
      const updatedMap = new Map<string, WishlistItem>();
      for (let i = 0; i < candidates.length; i++) {
        const item = candidates[i];
        const res = await checkWishlistItemAvailability(item, {
          getDetails: window.api.getDetails,
          getStream: window.api.getStream,
        });
        const checkedAt = Date.now();
        const nextReleaseDate = isBetterReleaseDate(res.releaseDate, item.releaseDate)
          ? res.releaseDate
          : item.releaseDate;
        if (res.available) {
          const updatedItem: WishlistItem = {
            ...item,
            releaseDate: nextReleaseDate,
            lastCheckedAt: checkedAt,
            notifiedAt: checkedAt,
            notifiedQuality: res.bestQuality || 'HD',
          };
          updatedMap.set(item.mediaId, updatedItem);
          newlyReleased.push(updatedItem);
        } else {
          updatedMap.set(item.mediaId, {
            ...item,
            releaseDate: nextReleaseDate,
            lastCheckedAt: checkedAt,
          });
        }
        if (i < candidates.length - 1) {
          await new Promise((r) => setTimeout(r, 1200));
        }
      }

      if (updatedMap.size > 0) {
        const latestList = Array.isArray(get().settings.wishlist) ? get().settings.wishlist! : [];
        const merged = latestList.map((entry) => updatedMap.get(entry.mediaId) || entry);
        await get().updateSettings({ wishlist: merged });
      }

      if (newlyReleased.length > 0) {
        const t = getTranslation();
        const first = newlyReleased[0];
        const qualityLabel = first.notifiedQuality || 'HD';
        const title = t.favorites.wishlistNotifyTitle;
        const body = t.favorites.wishlistNotifyBody
          .replace('{title}', first.title)
          .replace('{quality}', qualityLabel);

        get().showGlobalNotice(
          {
            type: 'success',
            title,
            message: body,
            actionLabel: options?.onOpenMedia ? t.favorites.wishlistOpenBtn : undefined,
            onAction: options?.onOpenMedia
              ? () => {
                  get().dismissGlobalNotice();
                  options.onOpenMedia?.(first);
                }
              : undefined,
          },
          15000
        );

        // Send OS desktop notification for each newly released movie
        try {
          if (typeof Notification !== 'undefined') {
            const sendNative = () => {
              for (const rel of newlyReleased) {
                const nBody = t.favorites.wishlistNotifyBody
                  .replace('{title}', rel.title)
                  .replace('{quality}', rel.notifiedQuality || 'HD');
                const n = new Notification(title, { body: nBody });
                if (options?.onOpenMedia) {
                  n.onclick = () => {
                    try { window.focus(); } catch {}
                    options.onOpenMedia?.(rel);
                  };
                }
              }
            };
            if (Notification.permission === 'granted') {
              sendNative();
            } else if (Notification.permission === 'default') {
              Notification.requestPermission().then((perm) => {
                if (perm === 'granted') sendNative();
              }).catch(() => {});
            }
          }
        } catch {}
      } else if (options?.force) {
        const t = getTranslation();
        get().showGlobalNotice(
          { type: 'info', title: t.favorites.wishlistCheckNoneTitle, message: t.favorites.wishlistCheckNoneMsg },
          5000
        );
      }

      return newlyReleased;
    } finally {
      set({ isCheckingWishlist: false });
    }
  },

  toggleEpisodeReminder: async (item, displayTitle) => {
    const current = Array.isArray(get().settings.episodeReminders) ? get().settings.episodeReminders! : [];
    const exists = current.some((r) => r.mediaId === item.mediaId);
    const t = getTranslation();
    const lang = get().settings.language || 'ru';
    const labelTitle = displayTitle || item.title;

    if (exists) {
      const next = current.filter((r) => r.mediaId !== item.mediaId);
      await get().updateSettings({ episodeReminders: next });
      get().showGlobalNotice(
        {
          type: 'info',
          title: t.details.episodeReminderRemovedTitle,
          message: t.details.episodeReminderRemovedMsg.replace('{title}', labelTitle),
        },
        4000
      );
      return false;
    }

    const newItem: EpisodeReminderItem = {
      ...item,
      addedAt: Date.now(),
    };
    await get().updateSettings({ episodeReminders: [newItem, ...current] });

    // Request OS notification permission proactively when user sets a reminder
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
    } catch {}

    const epLabel =
      item.nextEpisodeSeason && item.nextEpisodeNumber
        ? getEpisodeKey(item.nextEpisodeSeason, item.nextEpisodeNumber)
        : '';
    const dateLabel = item.nextAirDate ? formatReleaseDateDisplay(item.nextAirDate, lang) : '';
    const msg =
      epLabel && dateLabel
        ? t.details.episodeReminderAddedMsg
            .replace('{title}', labelTitle)
            .replace('{ep}', epLabel)
            .replace('{date}', dateLabel)
        : t.details.episodeReminderAddedNoDateMsg.replace('{title}', labelTitle);

    get().showGlobalNotice(
      {
        type: 'success',
        title: t.details.episodeReminderAddedTitle,
        message: msg,
      },
      5500
    );
    return true;
  },

  removeEpisodeReminder: async (mediaId) => {
    const current = Array.isArray(get().settings.episodeReminders) ? get().settings.episodeReminders! : [];
    const next = current.filter((r) => r.mediaId !== mediaId);
    await get().updateSettings({ episodeReminders: next });
  },

  checkEpisodeReminders: async (options) => {
    if (get().isCheckingEpisodeReminders) return [];
    const reminders = Array.isArray(get().settings.episodeReminders) ? get().settings.episodeReminders! : [];
    if (reminders.length === 0) return [];
    if (typeof window.api?.getSeriesSchedule !== 'function') return [];

    const now = Date.now();
    const minIntervalMs = options?.force ? 0 : 3 * 60 * 60 * 1000;
    const candidates = reminders.filter((r) => now - (r.lastCheckedAt || 0) >= minIntervalMs);
    if (candidates.length === 0) return [];

    set({ isCheckingEpisodeReminders: true });
    const newlyAired: Array<{ item: EpisodeReminderItem; epLabel: string }> = [];
    const updatedMap = new Map<string, EpisodeReminderItem>();

    try {
      for (let i = 0; i < candidates.length; i++) {
        const rem = candidates[i];
        try {
          const schedule = await window.api.getSeriesSchedule({
            mediaId: rem.mediaId,
            title: rem.title,
            origTitle: rem.origTitle,
            year: rem.year,
            type: rem.type,
          });
          const checkedAt = Date.now();
          if (!schedule || !Array.isArray(schedule.episodes) || schedule.episodes.length === 0) {
            updatedMap.set(rem.mediaId, { ...rem, lastCheckedAt: checkedAt });
            continue;
          }
          const airedEp = findNewlyAiredEpisode(schedule.episodes, rem);
          const nextEp = getNextUpcomingEpisode(schedule.episodes);
          const updated: EpisodeReminderItem = {
            ...rem,
            nextEpisodeSeason: nextEp?.season,
            nextEpisodeNumber: nextEp?.episode,
            nextEpisodeTitle: nextEp?.title,
            nextAirDate: nextEp?.airDate,
            lastCheckedAt: checkedAt,
            ...(airedEp
              ? {
                  lastNotifiedKey: getEpisodeKey(airedEp.season, airedEp.episode),
                  lastNotifiedAt: checkedAt,
                }
              : {}),
          };
          updatedMap.set(rem.mediaId, updated);
          if (airedEp) {
            newlyAired.push({ item: updated, epLabel: getEpisodeKey(airedEp.season, airedEp.episode) });
          }
        } catch {}
      }

      if (updatedMap.size > 0) {
        const latest = Array.isArray(get().settings.episodeReminders) ? get().settings.episodeReminders! : [];
        const merged = latest.map((entry) => updatedMap.get(entry.mediaId) || entry);
        await get().updateSettings({ episodeReminders: merged });
      }
    } finally {
      set({ isCheckingEpisodeReminders: false });
    }

    if (newlyAired.length > 0) {
      const t = getTranslation();
      const first = newlyAired[0];
      const title = t.details.episodeReminderNewTitle;
      const body = t.details.episodeReminderNewMsg
        .replace('{title}', first.item.title)
        .replace('{ep}', first.epLabel);

      get().showGlobalNotice(
        {
          type: 'success',
          title,
          message: body,
          actionLabel: options?.onOpenMedia ? t.favorites.wishlistOpenBtn : undefined,
          onAction: options?.onOpenMedia
            ? () => {
                get().dismissGlobalNotice();
                options.onOpenMedia?.(first.item);
              }
            : undefined,
        },
        15000
      );

      try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          for (const rel of newlyAired) {
            const nBody = t.details.episodeReminderNewMsg
              .replace('{title}', rel.item.title)
              .replace('{ep}', rel.epLabel);
            const n = new Notification(title, { body: nBody });
            if (options?.onOpenMedia) {
              n.onclick = () => {
                try { window.focus(); } catch {}
                options.onOpenMedia?.(rel.item);
              };
            }
          }
        }
      } catch {}
    }

    return newlyAired.map((x) => x.item);
  },

  updateSettings: async (newSettings) => {
    if (newSettings.winterTheme !== undefined) {
      cacheWinterThemeMode(newSettings.winterTheme);
    }
    if (newSettings.winterSnow !== undefined) {
      cacheWinterSnow(newSettings.winterSnow);
    }
    if (newSettings.darkPalette !== undefined) {
      cacheDarkPalette(newSettings.darkPalette);
    }
    if (typeof window !== 'undefined' && typeof window.api?.saveSettings === 'function') {
      try {
        const saved = await window.api.saveSettings(newSettings);
        set({ settings: saved });
      } catch (err) {
        console.error('Failed to save settings:', err);
      }
    } else {
      set((state) => ({
        settings: { ...state.settings, ...newSettings },
      }));
    }
  },

  setInterestsModalOpen: (open: boolean) => set({ isInterestsModalOpen: open }),

  saveUserInterests: async (favoriteGenres, favoriteTypes, completed = true) => {
    const current = normalizeInterestsProfile(get().settings.interests);
    const nextFavGenres = Array.from(new Set(favoriteGenres.filter(Boolean)));
    const nextFavSet = new Set(nextFavGenres);
    const now = Date.now();

    // Gently dampen learned scores for genres the user explicitly unchecked so shifting tastes take effect faster
    const nextGenreScores = { ...current.genreScores };
    for (const prevFav of current.favoriteGenres) {
      if (!nextFavSet.has(prevFav) && nextGenreScores[prevFav]) {
        const damped = Number((nextGenreScores[prevFav].weight * 0.35).toFixed(3));
        if (damped < 0.08) delete nextGenreScores[prevFav];
        else nextGenreScores[prevFav] = { weight: damped, updatedAt: now };
      }
    }

    const nextInterests: UserInterestsProfile = {
      ...current,
      onboardingCompleted: completed,
      favoriteGenres: nextFavGenres,
      favoriteTypes: Array.from(new Set(favoriteTypes)),
      genreScores: nextGenreScores,
      updatedAt: now,
    };
    await get().updateSettings({ interests: nextInterests });
  },

  recordTasteSignal: (item, kind) => {
    const dedupeKey = `${kind}:${item.id || item.url || ''}`;
    const now = Date.now();
    const lastTs = recentSignalKeys.get(dedupeKey);
    // Avoid double-counting the same title within 10 minutes
    if (item.id && lastTs && now - lastTs < 10 * 60 * 1000) return;
    if (item.id) recentSignalKeys.set(dedupeKey, now);

    const nextInterests = recordTasteInteraction(get().settings.interests, item, kind, now);
    get().updateSettings({ interests: nextInterests });
  },

  resetUserInterests: async () => {
    const resetProfile: UserInterestsProfile = {
      ...createEmptyInterestsProfile(),
      onboardingCompleted: true,
      updatedAt: Date.now(),
    };
    recentSignalKeys.clear();
    await get().updateSettings({ interests: resetProfile });
  },

  checkMirrors: async () => {
    if (window.api) {
      set({ isCheckingMirrors: true });
      try {
        const statuses = await window.api.checkMirrors();
        const s = await window.api.getSettings();
        const allowed = new Set([...(s.app?.mirrors || []), ...ANIME_MIRROR_SEEDS]);
        const visibleStatuses = allowed.size > 0 ? statuses.filter((st: MirrorStatus) => allowed.has(st.url)) : statuses;
        set({ settings: s, mirrorsStatus: visibleStatuses, isCheckingMirrors: false });
      } catch (err) {
        console.error('Failed to check mirrors:', err);
        set({ isCheckingMirrors: false });
      }
    }
  },

  findOnlineMirrors: async () => {
    if (!window.api) return 0;
    set({ isFindingMirrors: true });
    try {
      const res = await window.api.findOnlineMirrors();
      const s = await window.api.getSettings();
      set({ settings: s, isFindingMirrors: false });
      // Refresh mirrors status ping
      await get().checkMirrors();
      return res.added.length;
    } catch (err) {
      console.error('Failed to find online mirrors:', err);
      set({ isFindingMirrors: false });
      return 0;
    }
  },

  verifyMirror: async (targetUrl?: string) => {
    if (!window.api?.verifyMirror) return false;
    try {
      const ok = await window.api.verifyMirror(targetUrl);
      const s = await window.api.getSettings();
      set((state) => ({ settings: s, verificationEpoch: state.verificationEpoch + 1 }));
      await get().checkMirrors();
      return ok;
    } catch (err) {
      console.error('Failed to verify mirror:', err);
      return false;
    }
  },

  removeCustomMirror: async (mirror: string) => {
    if (!window.api) return;
    const { settings } = get();
    const mirrors = settings.app?.mirrors || [];
    const updatedMirrors = mirrors.filter((m) => m !== mirror);
    let activeMirror = settings.app?.activeMirror;
    if (activeMirror === mirror) {
      activeMirror = updatedMirrors[0] || OPEN_MIRROR_SEEDS[0];
    }
    await get().updateSettings({
      app: {
        ...settings.app,
        mirrors: updatedMirrors,
        activeMirror,
      },
    });
    set((state) => ({
      mirrorsStatus: state.mirrorsStatus.filter((m) => m.url !== mirror),
    }));
  },

  setActiveMirror: async (mirror) => {
    if (!window.api) return false;
    let cleanUrl = '';
    try {
      const parsed = new URL((mirror || '').trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
      cleanUrl = `${parsed.origin}${parsed.pathname === '/' ? '' : parsed.pathname}`.replace(/\/$/, '');
    } catch {
      return false;
    }
    try {
      const t0 = Date.now();
      const applied = await window.api.setActiveMirror(cleanUrl);
      const elapsed = Math.max(1, Date.now() - t0);
      const s = await window.api.getSettings();
      const accepted =
        typeof applied === 'string'
          ? applied.replace(/\/$/, '').toLowerCase() === cleanUrl.toLowerCase()
          : Boolean(applied);
      set((state) => {
        if (!accepted || state.mirrorsStatus.some((m) => m.url.toLowerCase() === cleanUrl.toLowerCase())) {
          return { settings: s };
        }
        return {
          settings: s,
          mirrorsStatus: [
            ...state.mirrorsStatus,
            {
              url: cleanUrl,
              isAvailable: true,
              latencyMs: elapsed,
              lastChecked: Date.now(),
              needsVerification: false,
            },
          ],
        };
      });
      if (!accepted) {
        await get().checkMirrors();
      }
      return accepted;
    } catch (err) {
      console.error('Failed to set active mirror:', err);
      return false;
    }
  },

  checkForUpdates: async (notifyIfAvailable = false) => {
    if (!window.api) return null;
    set({ isCheckingUpdate: true });
    try {
      const info = await window.api.checkForUpdates();
      set({
        updateInfo: info,
        isCheckingUpdate: false,
        isUpdateModalOpen: notifyIfAvailable && info.hasUpdate,
      });
      return info;
    } catch (err) {
      console.error('Failed to check for updates:', err);
      set({ isCheckingUpdate: false });
      return null;
    }
  },

  runAutoUpdateCheck: async (trigger = 'startup', canOpenModal = true) => {
    const appSettings = get().settings.app;
    const info = await get().checkForUpdates(false);
    if (!info?.hasUpdate) return;

    // User opted out ("не хочу обновляться"): never auto-download or show modal;
    // keep updateInfo populated only for gentle in-app reminder badges.
    if (!appSettings?.checkUpdatesOnStart) return;

    if (trigger === 'startup' && appSettings.autoInstallMinorUpdates !== false && info.assetUrl) {
      get().downloadUpdate(true);
      return;
    }

    if (canOpenModal && get().dismissedUpdateVersion !== info.latestVersion) {
      set({ isUpdateModalOpen: true });
    }
  },

  downloadUpdate: async (scheduleOnExitAfter = false) => {
    if (!window.api) return;
    const { updateInfo, updateProgress } = get();
    if (!updateInfo) return;
    if (updateProgress?.status === 'downloading') return;
    if (updateProgress?.status === 'ready') {
      if (scheduleOnExitAfter) {
        await get().scheduleUpdateOnExit(true);
      }
      return;
    }

    set({
      updateProgress: {
        percent: 0,
        transferredBytes: 0,
        totalBytes: updateInfo.assetSize || 0,
        status: 'downloading',
      },
    });

    const unsubscribe = window.api.onUpdateProgress((progress) => {
      set({ updateProgress: progress });
    });

    try {
      const res = await window.api.downloadUpdate(updateInfo.assetUrl);
      if (res.openedInBrowser) {
        set({
          updateProgress: {
            percent: 100,
            transferredBytes: 0,
            totalBytes: 0,
            status: 'opened_in_browser',
            error: res.error,
          },
        });
        return;
      }
      if (res.success) {
        set((state) => ({
          updateProgress: {
            percent: 100,
            transferredBytes: state.updateProgress?.totalBytes || updateInfo.assetSize || 0,
            totalBytes: state.updateProgress?.totalBytes || updateInfo.assetSize || 0,
            status: 'ready',
            filePath: res.filePath,
          },
        }));
        if (scheduleOnExitAfter) {
          await get().scheduleUpdateOnExit(true);
        }
      } else {
        set({
          updateProgress: {
            percent: 0,
            transferredBytes: 0,
            totalBytes: 0,
            status: 'error',
            error: res.error || 'Download failed',
          },
        });
      }
    } catch (err: any) {
      set({
        updateProgress: {
          percent: 0,
          transferredBytes: 0,
          totalBytes: 0,
          status: 'error',
          error: err?.message || 'Download failed',
        },
      });
    } finally {
      unsubscribe();
    }
  },

  installUpdate: async () => {
    if (!window.api) return;
    set({
      updateProgress: {
        percent: 100,
        transferredBytes: 0,
        totalBytes: 0,
        status: 'installing',
      },
    });
    const unsubscribe = window.api.onUpdateProgress((progress) => {
      set({ updateProgress: progress });
    });
    try {
      const ok = await window.api.installUpdate();
      if (!ok && get().updateProgress?.status === 'installing') {
        set({
          updateProgress: {
            percent: 0,
            transferredBytes: 0,
            totalBytes: 0,
            status: 'error',
            error: getTranslation().settings.updateInstallError,
          },
        });
      }
    } catch (err: any) {
      console.error('Failed to install update:', err);
      set({
        updateProgress: {
          percent: 0,
          transferredBytes: 0,
          totalBytes: 0,
          status: 'error',
          error: err?.message || 'Failed to launch installer',
        },
      });
    } finally {
      unsubscribe();
    }
  },

  scheduleUpdateOnExit: async (enabled = true) => {
    if (!window.api?.scheduleUpdateOnExit) return false;
    try {
      const scheduled = await window.api.scheduleUpdateOnExit(enabled);
      set({ updateScheduledOnExit: scheduled });
      return scheduled;
    } catch (err) {
      console.error('Failed to schedule update on exit:', err);
      return false;
    }
  },

  setUpdateModalOpen: (open: boolean) => {
    if (!open) {
      const info = get().updateInfo;
      if (info?.hasUpdate) {
        set({ isUpdateModalOpen: false, dismissedUpdateVersion: info.latestVersion });
        return;
      }
    }
    set({ isUpdateModalOpen: open });
  },
}));
