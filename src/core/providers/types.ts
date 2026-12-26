import {
  MediaItem,
  MediaDetails,
  CatalogFilter,
  SearchResult,
  StreamData,
  Season,
  MirrorStatus,
  TrailerResult,
  ContentType,
  SearchFilterType,
  TrailerSearchItem,
  ReleaseDateLookupResult,
  SeriesScheduleResult,
} from '../../shared/types';

export interface IProvider {
  id: string;
  name: string;
  version: string;

  // Mirror management
  getActiveMirror(): string;
  setActiveMirror(mirror: string): void;
  getMirrors(): string[];
  setMirrors(mirrors: string[]): void;
  checkMirrors(mirrorsToCheck?: string[], probeTimeoutOverrideMs?: number): Promise<MirrorStatus[]>;
  pruneProtectedMirrors(mirrorsToCheck?: string[]): Promise<string>;
  findOnlineMirrors(): Promise<{ added: string[]; all: string[] }>;
  selectBestMirror(): Promise<string>;

  // Catalog & Content
  getHomeSections(): Promise<{
    hero: MediaItem | null;
    popular: MediaItem[];
    newReleases: MediaItem[];
    topMovies: MediaItem[];
    topSeries: MediaItem[];
    recommendations: MediaItem[];
    expected: MediaItem[];
  }>;

  getCatalog(filter: CatalogFilter): Promise<{
    items: MediaItem[];
    page: number;
    hasMore: boolean;
  }>;

  getDetails(urlOrId: string, meta?: Partial<MediaItem>): Promise<MediaDetails>;

  lookupReleaseDate?(params: {
    mediaId?: string;
    title: string;
    origTitle?: string;
    year?: number;
    type?: ContentType;
    url?: string;
    releaseDate?: string;
  }): Promise<ReleaseDateLookupResult>;

  getSeriesSchedule?(params: {
    mediaId?: string;
    title: string;
    origTitle?: string;
    year?: number;
    type?: ContentType;
  }): Promise<SeriesScheduleResult | null>;

  getSeriesEpisodes(mediaId: string, translatorId: number): Promise<Season[]>;

  getStream(params: {
    mediaId: string;
    translatorId: number;
    season?: number;
    episode?: number;
    isCamRip?: boolean;
    isAds?: boolean;
    isDirector?: boolean;
    title?: string;
    origTitle?: string;
    year?: number;
    translatorName?: string;
    subtitlesOnly?: boolean;
    forceRefresh?: boolean;
    skipShiza?: boolean;
  }): Promise<StreamData>;

  getTrailer?(params: {
    mediaId?: string;
    title: string;
    origTitle?: string;
    year?: number;
    url?: string;
    lang?: string;
    trailerUrl?: string;
    type?: ContentType;
    rutubeId?: string;
  }): Promise<TrailerResult | null>;

  // Search
  searchFast(query: string): Promise<Array<{ title: string; url: string; rating?: number }>>;
  searchAdvanced(query: string, page?: number, filterType?: SearchFilterType): Promise<SearchResult>;
  searchTrailers?(query: string): Promise<TrailerSearchItem[]>;
}
