export type ContentType = 'films' | 'series' | 'cartoons' | 'animation' | 'shows' | 'erotica' | 'upcoming';

export type SearchFilterType = 'all' | 'films' | 'series' | 'cartoons' | 'trailers';

export interface TrailerSearchItem {
  id: string;
  title: string;
  poster: string;
  duration?: number; // seconds
  year?: number;
  streamUrl?: string;
  isHls?: boolean;
  publishedAt?: string;
  source?: string;
}

export interface MediaItem {
  id: string;
  title: string;
  origTitle?: string;
  url: string;
  poster: string;
  year?: number;
  country?: string;
  genres?: string[];
  type: ContentType;
  rating?: number;
  ageRating?: string;
  views?: number;
  info?: string;
  isWatched?: boolean;
  watchProgress?: number; // 0 to 100
  historyId?: string;
  isUnreleased?: boolean;
  releaseDate?: string;
}

export interface Translator {
  id: number;
  name: string;
  premium: boolean;
  camrip?: boolean;
  ads?: boolean;
  director?: boolean;
  lang?: 'ru' | 'uk' | 'en' | 'other';
  sourceMirror?: string;
}

export interface Episode {
  id: number;
  title: string;
  seasonId: number;
  episodeId: number;
}

export interface Season {
  id: number;
  title: string;
  episodes: Episode[];
}

export interface VideoQualityStream {
  quality: string; // e.g. "360p", "720p", "1080p", "1080p Ultra"
  hls: string;
  mp4: string;
  isPremium?: boolean;
}

export interface SubtitleTrack {
  language: string;
  url: string;
}

export interface SubtitleFetchResult {
  vtt: string;
  language: string;
  langCode: 'ru' | 'uk' | 'en';
  source?: string;
  translated?: boolean;
}

export interface SubtitleStyle {
  size: number; // % of base size, 50..200
  position: number; // distance from bottom, % of player height, 0..60
  color: string;
  background: number; // background opacity 0..1
  bold: boolean;
  delay: number; // seconds, positive = later
}

export interface StreamData {
  streams: VideoQualityStream[];
  subtitles: SubtitleTrack[];
  thumbnails?: string;
  isAlternative?: boolean;
  sourceName?: string;
  trailerUrl?: string;
  embedUrl?: string;
  embedReferer?: string;
  upgradedMirror?: boolean;
  upgradedFromQuality?: string;
  audioTrackIndex?: number;
}

export interface MediaReview {
  id: string;
  author: string;
  date?: string;
  text: string;
  type: 'user' | 'critic';
  source?: string;
  rating?: string;
  sentiment?: 'positive' | 'neutral' | 'negative';
}

export interface TrailerResult {
  streamUrl?: string;
  isHls?: boolean;
  poster?: string;
  embedUrl?: string;
  watchUrl?: string;
  title?: string;
}

export interface MediaDetails {
  id: string;
  title: string;
  origTitle: string;
  poster: string;
  backdrop?: string;
  year: number;
  country: string;
  genres: string[];
  type: ContentType;
  duration?: string;
  ageRating?: string;
  ratingRezka?: number;
  ratingImdb?: number;
  ratingKp?: number;
  description: string;
  directors: string[];
  actors: string[];
  translators: Translator[];
  currentTranslatorId?: number;
  seasons?: Season[];
  similar: MediaItem[];
  reviews?: MediaReview[];
  url?: string;
  trailerUrl?: string;
  releaseDate?: string;
  isUnreleased?: boolean;
  antiBot?: boolean; // site page was behind the bot check; translators are unknown until the user passes it
}

export interface CatalogFilter {
  type: ContentType;
  genre?: string;
  year?: string;
  country?: string;
  sort?: 'last' | 'popular' | 'rating' | 'watching';
  page: number;
}

export interface SearchResult {
  items: MediaItem[];
  page: number;
  hasMore: boolean;
}

export interface WatchHistoryEntry {
  id: string;
  mediaId: string;
  title: string;
  origTitle?: string;
  poster: string;
  type: ContentType;
  season?: number;
  episode?: number;
  translatorId?: number;
  translatorName?: string;
  currentTime: number;
  duration: number;
  percent: number;
  lastWatchedAt: number;
  url?: string;
}

export interface FavoriteItem {
  mediaId: string;
  title: string;
  origTitle?: string;
  poster: string;
  type: ContentType;
  year?: number;
  rating?: number;
  addedAt: number;
}

export type ReleaseDatePrecision = 'exact' | 'approximate' | 'unknown';

export interface ReleaseDateLookupResult {
  releaseDate?: string;
  precision: ReleaseDatePrecision;
  year?: number;
  source?: 'mirror' | 'wikidata' | 'wikipedia' | 'tvmaze';
}

export interface WishlistItem {
  mediaId: string;
  title: string;
  origTitle?: string;
  poster: string;
  type: ContentType;
  year?: number;
  url?: string;
  releaseDate?: string;
  addedAt: number;
  lastCheckedAt?: number;
  notifiedAt?: number;
  notifiedQuality?: string;
}

export interface SeriesEpisodeScheduleItem {
  season: number;
  episode: number;
  title?: string;
  airDate?: string; // ISO YYYY-MM-DD
  airStamp?: string;
  runtime?: number;
}

export interface SeriesScheduleResult {
  showName?: string;
  status?: 'running' | 'ended' | 'upcoming' | 'unknown';
  network?: string;
  scheduleDays?: string[];
  episodes: SeriesEpisodeScheduleItem[];
  source?: 'tvmaze';
}

export interface EpisodeReminderItem {
  mediaId: string;
  title: string;
  origTitle?: string;
  poster: string;
  type: ContentType;
  year?: number;
  url?: string;
  nextEpisodeSeason?: number;
  nextEpisodeNumber?: number;
  nextEpisodeTitle?: string;
  nextAirDate?: string; // ISO YYYY-MM-DD
  lastNotifiedKey?: string; // e.g. "S1E3"
  lastNotifiedAt?: number;
  lastCheckedAt?: number;
  addedAt: number;
}

export interface Collection {
  id: string;
  name: string;
  description?: string;
  createdAt: number;
  updatedAt: number;
  itemsCount?: number;
}

export interface CollectionItem {
  collectionId: string;
  mediaId: string;
  title: string;
  poster: string;
  type: ContentType;
  year?: number;
  rating?: number;
  addedAt: number;
}

export interface SearchHistoryEntry {
  query: string;
  searchedAt: number;
}

export type HotkeyAction =
  | 'playPause'
  | 'seekBackward'
  | 'seekForward'
  | 'volumeUp'
  | 'volumeDown'
  | 'fullscreen'
  | 'mute'
  | 'toggleUi'
  | 'togglePin'
  | 'cycleScale'
  | 'focusSearch';

export type HotkeysConfig = Record<HotkeyAction, string>;

export interface TasteSignal {
  weight: number;
  updatedAt: number;
}

export interface UserInterestsProfile {
  onboardingCompleted: boolean;
  favoriteGenres: string[];
  favoriteTypes: ContentType[];
  genreScores: Record<string, TasteSignal>;
  typeScores: Partial<Record<ContentType, TasteSignal>>;
  updatedAt: number;
}

export type UpdateChannel = 'stable' | 'dev';
export type UpdateTier = 'major' | 'minor' | 'patch';

export interface UserProfile {
  id: string;
  name: string;
  localOnly: boolean;
  avatarColor: string;
  avatarEmoji?: string;
  createdAt: number;
  updatedAt: number;
}

export interface LinkedDeviceInfo {
  deviceId: string;
  deviceName: string;
  platform: 'windows' | 'android' | 'web';
  lastSyncedAt: number;
}

export interface GoogleDriveSyncConfig {
  enabled: boolean;
  connected: boolean;
  accountEmail?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  clientId?: string;
  clientSecret?: string;
  folderId?: string;
  fileId?: string;
  lastSyncedAt?: number;
  reminderDismissed?: boolean;
  reminderDismissedAt?: number;
  lastReminderAt?: number;
}

export interface SyncConfig {
  enabled: boolean;
  mode: 'lan' | 'gist' | 'gdrive' | 'custom';
  deviceId: string;
  deviceName: string;
  lanServerEnabled: boolean;
  lanServerPort: number;
  lanPin: string;
  lanHostUrl: string;
  gistToken?: string;
  gistId?: string;
  customUrl?: string;
  customToken?: string;
  googleDrive?: GoogleDriveSyncConfig;
  autoSyncIntervalSec: number;
  lastSyncedAt?: number;
}

export interface UserSettings {
  theme: 'dark' | 'light' | 'oled' | 'system';
  darkPalette?: 'ember' | 'nordic' | 'forest' | 'ocean' | 'amethyst' | 'graphite';
  winterTheme?: 'auto' | 'on' | 'off';
  winterSnow?: boolean;
  cardSize: 'small' | 'medium' | 'large';
  homeSections: {
    hero: boolean;
    popular: boolean;
    newReleases: boolean;
    topMovies: boolean;
    topSeries: boolean;
    continueWatching: boolean;
    recommendations: boolean;
    expected: boolean;
  };
  language: 'ru' | 'uk' | 'en';
  player: {
    autoPlay: boolean;
    autoPlayNextEpisode: boolean;
    defaultQuality: string;
    playbackSpeed: number;
    volume: number;
    fullscreenOnPlay: boolean;
    seekStepSec?: number;
    menuPosition?: 'bottom' | 'top';
  };
  hotkeys: HotkeysConfig;
  subtitleStyle?: SubtitleStyle;
  interests?: UserInterestsProfile;
  wishlist?: WishlistItem[];
  episodeReminders?: EpisodeReminderItem[];
  sync?: SyncConfig;
  app: {
    autoLaunch: boolean;
    checkUpdatesOnStart: boolean;
    autoInstallMinorUpdates?: boolean;
    updateChannel?: UpdateChannel;
    activeMirror: string;
    mirrors: string[];
    requestTimeoutMs: number;
  };
}

export interface MirrorStatus {
  url: string;
  isAvailable: boolean;
  latencyMs: number;
  lastChecked: number;
  needsVerification?: boolean;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  updateTier?: UpdateTier;
  isPortable?: boolean;
  channel?: UpdateChannel;
  isPrerelease?: boolean;
  releaseNotes?: string;
  releaseDate?: string;
  downloadUrl?: string;
  assetName?: string;
  assetUrl?: string;
  assetSize?: number;
}

export interface UpdateProgress {
  percent: number;
  transferredBytes: number;
  totalBytes: number;
  status: 'idle' | 'checking' | 'downloading' | 'ready' | 'error' | 'opened_in_browser' | 'installing';
  error?: string;
  filePath?: string;
}
