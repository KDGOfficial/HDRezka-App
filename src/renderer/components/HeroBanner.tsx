import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Play,
  Pause,
  Plus,
  Heart,
  Star,
  Info,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Flame,
  Wand2,
} from 'lucide-react';
import { MediaItem } from '../../shared/types';
import { DynamicHeroSlide } from '../../shared/recommendations';
import { isWinterThemeActive, getCachedWinterThemeMode } from '../../shared/winterTheme';
import { useMediaStore } from '../stores/useMediaStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useTranslation } from '../i18n';
import { useLocalizedTitle, useLocalizedText } from '../hooks/useLocalizedTitle';
import { inferAgeRating, getAgeRatingBadgeClass } from '../../shared/utils';
import appLogo from '../assets/logo.png';

interface HeroBannerProps {
  item: MediaItem;
  slides?: DynamicHeroSlide[];
}

const SLIDE_INTERVAL_MS = 7500;
const TRANSITION_CLEANUP_MS = 820;

interface HeroSlideLayerProps {
  slide: DynamicHeroSlide;
  nextSlide?: DynamicHeroSlide;
  slideLabel?: string;
  mode: 'enter' | 'exit' | 'static' | 'hidden';
  direction: 'next' | 'prev';
  isFav: boolean;
  winterActive: boolean;
  onOpenDetails: (item: MediaItem) => void;
  onToggleFavorite: (item: MediaItem) => void;
  onOpenCollection: (item: MediaItem) => void;
  onNextSlide: () => void;
}

const HeroSlideLayer: React.FC<HeroSlideLayerProps> = ({
  slide,
  nextSlide,
  slideLabel,
  mode,
  direction,
  isFav,
  winterActive,
  onOpenDetails,
  onToggleFavorite,
  onOpenCollection,
  onNextSlide,
}) => {
  const { t, translateGenre } = useTranslation();
  const slideItem = slide.item;
  const displayTitle = useLocalizedTitle(slideItem.title, slideItem.origTitle);
  const nextDisplayTitle = useLocalizedTitle(nextSlide?.item.title, nextSlide?.item.origTitle);
  const localizedInfo = useLocalizedText(slideItem.info);
  const localizedCountry = useLocalizedText(slideItem.country);
  const [posterFailed, setPosterFailed] = useState(false);
  const ageRating = inferAgeRating(slideItem);

  useEffect(() => {
    setPosterFailed(false);
  }, [slideItem.poster]);

  const badgeMeta = useMemo(() => {
    if (slide.kind === 'new') {
      return { label: t.home.newBadge, icon: Flame };
    }
    if (slide.kind === 'recommended') {
      const topMatched = slide.matchedGenres?.[0];
      return {
        label: topMatched
          ? `${t.home.recommendedForYou} · ${translateGenre(topMatched)}`
          : t.home.recommendedForYou,
        icon: Wand2,
      };
    }
    return { label: t.home.premiere, icon: Sparkles };
  }, [slide, t.home.newBadge, t.home.recommendedForYou, t.home.premiere, translateGenre]);

  const BadgeIcon = badgeMeta.icon;
  const isActive = mode === 'enter' || mode === 'static';
  const isHidden = mode === 'hidden';

  const textAnimClass =
    mode === 'enter'
      ? direction === 'next'
        ? 'hero-slide-in-next'
        : 'hero-slide-in-prev'
      : mode === 'exit'
        ? direction === 'next'
          ? 'hero-slide-out-next'
          : 'hero-slide-out-prev'
        : '';

  const posterAnimClass =
    mode === 'enter'
      ? `hero-poster-enter ${direction === 'next' ? 'hero-poster-in-next' : 'hero-poster-in-prev'}`
      : mode === 'exit'
        ? direction === 'next'
          ? 'hero-poster-out-next'
          : 'hero-poster-out-prev'
        : 'hero-poster-enter';

  const metaPillClass = winterActive
    ? 'bg-[#0B1E38]/85 border border-sky-200/30 shadow-[inset_0_1px_0_rgba(224,242,254,0.22)]'
    : 'logo-pill';

  const secondaryBtnClass = winterActive
    ? 'bg-[#0B1C34]/90 hover:bg-[#132B4D] border-sky-200/25'
    : 'bg-[#160F14]/90 hover:bg-[#241820] border-white/[0.16]';

  return (
    <div
      role={isActive ? 'group' : undefined}
      aria-roledescription={isActive ? 'slide' : undefined}
      aria-label={isActive ? slideLabel : undefined}
      aria-hidden={!isActive ? true : undefined}
      {...(!isActive ? ({ inert: '' } as any) : {})}
      className={`col-start-1 row-start-1 flex items-center justify-between gap-8 ${
        isActive
          ? 'relative z-10'
          : isHidden
            ? 'opacity-0 invisible pointer-events-none select-none z-0'
            : 'pointer-events-none select-none z-0'
      }`}
    >
      {/* Left: Editorial Cinema Typography & Actions with Staggered Cascade */}
      <div className={`max-w-2xl flex flex-col justify-end text-left flex-1 min-w-0 ${textAnimClass}`}>
        {/* 1. Logo-inspired Dynamic Metadata Pill Row */}
        <div className="hero-stagger-1 flex items-center flex-wrap gap-1.5 sm:gap-2 mb-2.5 sm:mb-4">
          <span className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-full btn-ember text-[10px] sm:text-[11px] font-display font-black uppercase tracking-[0.1em] sm:tracking-[0.12em]">
            <BadgeIcon className={`w-3 h-3 ${winterActive ? 'text-amber-200' : 'text-[#FFE29A]'}`} aria-hidden="true" />
            <span>{badgeMeta.label}</span>
          </span>

          {Boolean(slideItem.rating && slideItem.rating > 0) && (
            <span className={`${metaPillClass} inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full ${winterActive ? 'text-amber-300' : 'text-brand-gold'} text-[11px] sm:text-xs font-extrabold tabular-nums`}>
              <Star className={`w-3 sm:w-3.5 h-3 sm:h-3.5 ${winterActive ? 'fill-amber-300' : 'fill-brand-gold'}`} aria-hidden="true" />
              <span>{slideItem.rating!.toFixed(1)}</span>
            </span>
          )}

          {slideItem.year && (
            <span className={`${metaPillClass} px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full ${winterActive ? 'text-sky-100' : 'text-zinc-200'} text-[11px] sm:text-xs font-bold tabular-nums`}>
              {slideItem.year}
            </span>
          )}

          {localizedCountry && (
            <span className={`hidden sm:inline-flex ${metaPillClass} px-2.5 py-1 rounded-full ${winterActive ? 'text-sky-100/90' : 'text-zinc-300'} text-xs font-semibold truncate max-w-[180px]`}>
              {localizedCountry}
            </span>
          )}

          <span
            className={`px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[10px] sm:text-[11px] font-display font-black tabular-nums ${getAgeRatingBadgeClass(
              ageRating
            )}`}
            title={`${t.details.ageRating}: ${ageRating}`}
          >
            {ageRating}
          </span>

          <span className={`hidden sm:inline-flex ${metaPillClass} px-2.5 py-1 rounded-full text-[10px] font-display font-extrabold tracking-widest text-white uppercase`}>
            Full HD · 4K
          </span>
        </div>

        {/* 2. Bold Geometric Display Title */}
        <h1 className="hero-stagger-2 font-display text-[clamp(1.35rem,5.2vw,3.15rem)] font-black text-white tracking-tight leading-[1.1] mb-2.5 sm:mb-3.5 line-clamp-2 drop-shadow-[0_6px_24px_rgba(0,0,0,0.88)]">
          {displayTitle}
        </h1>

        {/* 3. Synopsis */}
        <p className={`hero-stagger-3 text-xs sm:text-sm ${winterActive ? 'text-sky-100/90' : 'text-zinc-200/95'} line-clamp-2 sm:line-clamp-3 mb-4 sm:mb-7 max-w-xl font-medium leading-relaxed drop-shadow`}>
          {localizedInfo || t.home.defaultHeroDesc}
        </p>

        {/* 4. Primary Cinema CTA Bar (blur-free translucent glass for 60 FPS) */}
        <div className="hero-stagger-4 flex items-center flex-wrap gap-2 sm:gap-3">
          <button
            type="button"
            tabIndex={!isActive ? -1 : undefined}
            onClick={() => onOpenDetails(slideItem)}
            className="flex items-center gap-2 sm:gap-2.5 px-5 sm:px-7 py-2.5 sm:py-3.5 rounded-full btn-ember text-white font-display font-black text-xs uppercase tracking-wider active:scale-95 cursor-pointer"
          >
            <Play className="w-4 h-4 fill-white" aria-hidden="true" />
            <span>{t.home.watch}</span>
          </button>

          <button
            type="button"
            tabIndex={!isActive ? -1 : undefined}
            onClick={() => onOpenDetails(slideItem)}
            className={`flex items-center gap-1.5 sm:gap-2 px-4 sm:px-5 py-2.5 sm:py-3.5 rounded-full ${secondaryBtnClass} text-white font-bold text-xs border shadow-md active:scale-95 cursor-pointer`}
          >
            <Info className={`w-4 h-4 ${winterActive ? 'text-sky-300' : 'text-brand-orange'}`} aria-hidden="true" />
            <span>{t.home.details}</span>
          </button>

          <button
            type="button"
            tabIndex={!isActive ? -1 : undefined}
            onClick={() => onToggleFavorite(slideItem)}
            aria-label={isFav ? t.home.inFavorites : t.home.addToFavorites}
            aria-pressed={isFav}
            className={`p-2.5 sm:p-3.5 rounded-full border shadow-md active:scale-95 cursor-pointer ${
              isFav
                ? winterActive
                  ? 'bg-rose-500/25 text-rose-300 border-rose-400/60 shadow-[0_0_16px_rgba(244,63,94,0.35)]'
                  : 'bg-brand-crimson/25 text-brand-crimson border-brand-crimson/60 shadow-glow-sm'
                : `${secondaryBtnClass} ${winterActive ? 'text-sky-100' : 'text-zinc-200'}`
            }`}
            title={isFav ? t.home.inFavorites : t.home.addToFavorites}
          >
            <Heart className={`w-4 h-4 ${isFav ? (winterActive ? 'fill-rose-400' : 'fill-brand-crimson') : ''}`} />
          </button>

          <button
            type="button"
            tabIndex={!isActive ? -1 : undefined}
            onClick={() => onOpenCollection(slideItem)}
            aria-label={t.home.addToCollection}
            className={`p-2.5 sm:p-3.5 rounded-full ${secondaryBtnClass} ${winterActive ? 'text-sky-100' : 'text-zinc-200'} border shadow-md active:scale-95 cursor-pointer`}
            title={t.home.addToCollection}
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Right: 3D Layered Poster Deck with Next-Slide Peek & Pure Radial Halo */}
      <div className={`hidden md:flex relative flex-shrink-0 items-center justify-center pr-6 ${posterAnimClass}`}>
        {/* Pure Radial Gradient Halo (zero CPU filter:blur cost) */}
        <div
          aria-hidden="true"
          className="absolute -inset-12 pointer-events-none"
          style={{
            background: winterActive
              ? 'radial-gradient(closest-side, rgba(56, 189, 248, 0.42) 0%, rgba(251, 191, 36, 0.20) 52%, transparent 100%)'
              : 'radial-gradient(closest-side, rgba(255, 42, 66, 0.34) 0%, rgba(255, 122, 0, 0.16) 52%, transparent 100%)',
          }}
        />

        {/* Tilted 3D Next-Slide Deck Peek Card behind primary poster */}
        {nextSlide && nextSlide.item.id !== slideItem.id && (
          <button
            type="button"
            tabIndex={!isActive ? -1 : undefined}
            onClick={onNextSlide}
            aria-label={t.home.nextSlide}
            title={nextDisplayTitle || nextSlide.item.title}
            className={`absolute right-0 top-1/2 -translate-y-1/2 translate-x-4 scale-[0.88] rotate-[3deg] opacity-40 hover:opacity-75 hover:translate-x-5 hover:scale-[0.9] transition-all duration-500 rounded-[20px] p-[1.5px] bg-gradient-to-br ${
              winterActive
                ? 'from-sky-200/45 via-sky-400/40 to-amber-300/35'
                : 'from-white/20 via-brand-orange/35 to-brand-crimson/35'
            } shadow-elevated cursor-pointer`}
          >
            <div className="rounded-[19px] overflow-hidden bg-dark-surface">
              <img
                src={nextSlide.item.poster}
                alt=""
                aria-hidden="true"
                className="w-44 lg:w-64 h-[264px] lg:h-[380px] object-cover block brightness-75"
              />
            </div>
          </button>
        )}

        {/* Primary Floating Vertical Poster Card */}
        <button
          type="button"
          tabIndex={!isActive ? -1 : undefined}
          className="relative z-10 cursor-pointer group/poster transition-transform duration-500 hover:scale-[1.03] hover:-translate-y-1 rounded-[22px] text-left"
          onClick={() => onOpenDetails(slideItem)}
          aria-label={`${t.home.watch} ${displayTitle || slideItem.title}`}
        >
          {/* Festive Snowdrift Cap & Twinkling Star on Primary Poster in Winter Mode */}
          {winterActive && (
            <svg
              aria-hidden="true"
              viewBox="0 0 260 28"
              preserveAspectRatio="none"
              className="winter-hero-poster-snow pointer-events-none absolute -top-[10px] left-2 right-2 w-[calc(100%-1rem)] h-[24px] z-20 drop-shadow-[0_3px_8px_rgba(56,189,248,0.45)]"
            >
              <path
                d="M 6,16 Q 28,2 64,10 T 136,7 T 206,11 Q 236,3 254,15 C 258,18 254,23 246,21 C 228,17 212,24 190,20 C 166,16 146,25 120,20 C 92,15 74,24 46,19 C 28,16 14,23 6,20 Z"
                fill="rgba(232, 245, 255, 0.94)"
              />
              <path
                d="M 16,14 Q 44,5 76,11 T 150,9 T 236,13"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="2"
                strokeLinecap="round"
                opacity="0.85"
              />
              <circle cx="222" cy="11" r="2.2" fill="#FDE68A" />
              <circle cx="52" cy="11" r="1.7" fill="#BAE6FD" />
            </svg>
          )}
          <div
            className={`p-[2px] rounded-[22px] bg-gradient-to-br ${
              winterActive
                ? 'from-sky-100/80 via-sky-400/75 to-amber-300/75 shadow-[0_26px_64px_rgba(2,10,24,0.92),0_0_30px_rgba(56,189,248,0.28)]'
                : 'from-white/35 via-brand-ember/60 to-brand-crimson/60 shadow-[0_26px_64px_rgba(0,0,0,0.92)]'
            }`}
          >
            <div className="relative rounded-[20px] overflow-hidden bg-dark-surface cinema-card-sheen">
              {slideItem.poster && !posterFailed ? (
                <img
                  src={slideItem.poster}
                  alt={displayTitle || slideItem.title}
                  onError={() => setPosterFailed(true)}
                  className="w-44 lg:w-64 h-[264px] lg:h-[380px] object-cover block"
                  loading="eager"
                />
              ) : (
                <div
                  className={`w-44 lg:w-64 h-[264px] lg:h-[380px] flex flex-col items-center justify-center p-5 text-center bg-gradient-to-br ${
                    winterActive
                      ? 'from-[#0F2442] via-[#09182E] to-[#050E1C]'
                      : 'from-[#1C1218] via-[#120B10] to-[#090608]'
                  }`}
                >
                  <div className="logo-ring rounded-full mb-3 opacity-85">
                    <img src={appLogo} alt="" className="w-12 h-12 rounded-full object-cover block" />
                  </div>
                  <span className="font-display text-xs font-extrabold text-zinc-200 line-clamp-3 leading-snug">
                    {displayTitle || slideItem.title || t.home.noPoster}
                  </span>
                </div>
              )}
              {/* Hover Play Squircle (echoes 3D play button from logo) */}
              <div
                className={`absolute inset-0 bg-gradient-to-t ${
                  winterActive ? 'from-[#040B16]/85' : 'from-[#070507]/85'
                } via-black/20 to-transparent opacity-0 group-hover/poster:opacity-100 transition-opacity duration-300 flex items-center justify-center`}
              >
                <div className="w-16 h-16 rounded-[18px] play-squircle flex items-center justify-center transform scale-90 group-hover/poster:scale-100 transition-transform duration-300">
                  <Play className="w-7 h-7 fill-white text-white ml-0.5" aria-hidden="true" />
                </div>
              </div>
            </div>
          </div>
        </button>
      </div>
    </div>
  );
};

export const HeroBanner: React.FC<HeroBannerProps> = ({ item, slides }) => {
  const { openDetails, favorites, toggleFavorite, openCollectionModal } = useMediaStore();
  const { settings, settingsLoaded } = useSettingsStore();
  const { t } = useTranslation();
  const winterActive = isWinterThemeActive(
    settingsLoaded ? settings.winterTheme : getCachedWinterThemeMode()
  );

  const deck: DynamicHeroSlide[] = useMemo(() => {
    const raw: DynamicHeroSlide[] =
      slides && slides.length > 0 ? slides : [{ item, kind: 'premiere' }];
    const seen = new Set<string>();
    const unique: DynamicHeroSlide[] = [];
    for (const entry of raw) {
      if (!entry?.item) continue;
      const key = (entry.item.id || entry.item.title || '').toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      unique.push(entry);
      if (unique.length >= 6) break;
    }
    return unique.length > 0 ? unique : [{ item, kind: 'premiere' }];
  }, [item, slides]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [prevIndex, setPrevIndex] = useState<number | null>(null);
  const [slideDirection, setSlideDirection] = useState<'next' | 'prev'>('next');
  const [hasTransitioned, setHasTransitioned] = useState(false);
  const [isHoveredOrFocused, setIsHoveredOrFocused] = useState(false);
  const [isUserPaused, setIsUserPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [statusAnnouncement, setStatusAnnouncement] = useState('');
  const manualNavigationRef = useRef(false);
  const cleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerStartXRef = useRef<number | null>(null);

  const deckKey = deck.map((s) => s.item.id || s.item.title).join('|');

  useEffect(() => {
    if (cleanupTimerRef.current) {
      clearTimeout(cleanupTimerRef.current);
      cleanupTimerRef.current = null;
    }
    setActiveIndex(0);
    setPrevIndex(null);
    setHasTransitioned(false);
    setStatusAnnouncement('');
  }, [deckKey]);

  useEffect(() => {
    return () => {
      if (cleanupTimerRef.current) clearTimeout(cleanupTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const mql = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mql) return;
    setReducedMotion(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, []);

  const safeIndex = activeIndex < deck.length ? activeIndex : 0;

  const commitSlideChange = useCallback(
    (nextIdx: number, dir: 'next' | 'prev') => {
      if (deck.length <= 1 || nextIdx === safeIndex) return;
      if (cleanupTimerRef.current) clearTimeout(cleanupTimerRef.current);
      setPrevIndex(safeIndex);
      setSlideDirection(dir);
      setActiveIndex(nextIdx);
      setHasTransitioned(true);
      cleanupTimerRef.current = setTimeout(() => {
        setPrevIndex(null);
        cleanupTimerRef.current = null;
      }, TRANSITION_CLEANUP_MS);
    },
    [deck.length, safeIndex]
  );

  const isAutoPaused = isHoveredOrFocused || isUserPaused || reducedMotion;

  useEffect(() => {
    if (deck.length <= 1 || isAutoPaused) return;
    const timer = setInterval(() => {
      manualNavigationRef.current = false;
      commitSlideChange((safeIndex + 1) % deck.length, 'next');
    }, SLIDE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [deck.length, isAutoPaused, safeIndex, commitSlideChange]);

  const activeSlide = deck[safeIndex] || deck[0];
  const activeItem = activeSlide.item;

  useEffect(() => {
    if (activeItem && window.api?.prefetchDetails) {
      window.api.prefetchDetails([activeItem]);
    }
  }, [activeItem?.id, activeItem?.url]);

  useEffect(() => {
    if (!manualNavigationRef.current) return;
    const pos = t.home.slidePosition
      .replace('{current}', String(safeIndex + 1))
      .replace('{total}', String(deck.length));
    setStatusAnnouncement(`${activeItem.title} — ${pos}`);
  }, [safeIndex, deck.length, activeItem.title, t.home.slidePosition]);

  const navigateTo = (nextIdx: number) => {
    if (nextIdx === safeIndex) return;
    manualNavigationRef.current = true;
    commitSlideChange(nextIdx, nextIdx > safeIndex ? 'next' : 'prev');
  };

  const goPrev = useCallback(() => {
    manualNavigationRef.current = true;
    commitSlideChange((safeIndex - 1 + deck.length) % deck.length, 'prev');
  }, [commitSlideChange, safeIndex, deck.length]);

  const goNext = useCallback(() => {
    manualNavigationRef.current = true;
    commitSlideChange((safeIndex + 1) % deck.length, 'next');
  }, [commitSlideChange, safeIndex, deck.length]);

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement)?.closest('button')) return;
    pointerStartXRef.current = e.clientX;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (pointerStartXRef.current === null) return;
    const deltaX = e.clientX - pointerStartXRef.current;
    pointerStartXRef.current = null;
    if (Math.abs(deltaX) >= 48) {
      if (deltaX < 0) goNext();
      else goPrev();
    }
  };

  const slideLabel = t.home.slidePosition
    .replace('{current}', String(safeIndex + 1))
    .replace('{total}', String(deck.length));

  const handleOpenDetails = useCallback(
    (target: MediaItem) => openDetails(target.url || target.id, target),
    [openDetails]
  );

  return (
    <section
      aria-roledescription="carousel"
      aria-label={t.settings.secHero}
      onMouseEnter={() => setIsHoveredOrFocused(true)}
      onMouseLeave={() => {
        setIsHoveredOrFocused(false);
        pointerStartXRef.current = null;
      }}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onFocusCapture={() => setIsHoveredOrFocused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsHoveredOrFocused(false);
        }
      }}
      data-winter-hero={winterActive ? 'true' : 'false'}
      className={`cinema-player-surface cinema-bleed relative mb-7 sm:mb-9 min-h-[clamp(290px,40dvh,440px)] md:min-h-[clamp(360px,46dvh,540px)] overflow-hidden select-none border-b ${
        winterActive ? 'border-sky-200/20 bg-[#071222]' : 'border-white/[0.06]'
      }`}
    >
      {/* Persistent Full-Bleed Cinema Backdrop Crossfade Stack (zero blur-filter lag, 60 FPS) */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        {deck.map((slide, idx) => {
          const isCurrent = idx === safeIndex;
          const src = (slide.item as any).backdrop || slide.item.poster;
          return (
            <img
              key={slide.item.id || idx}
              src={src}
              alt=""
              aria-hidden="true"
              className={`hero-backdrop-layer absolute inset-0 w-full h-full object-cover object-center ${
                isCurrent ? 'hero-backdrop-layer--active' : ''
              }`}
            />
          );
        })}
        {/* Pure Radial Spotlights (Arctic Aurora & Gold in Winter, Neon Ember otherwise) */}
        <div
          aria-hidden="true"
          className="absolute -top-28 right-0 w-[640px] h-[540px]"
          style={{
            background: winterActive
              ? 'radial-gradient(closest-side, rgba(56, 189, 248, 0.34) 0%, rgba(45, 212, 191, 0.16) 50%, transparent 100%)'
              : 'radial-gradient(closest-side, rgba(255, 122, 0, 0.24) 0%, rgba(255, 18, 79, 0.16) 52%, transparent 100%)',
          }}
        />
        <div
          aria-hidden="true"
          className="absolute -bottom-36 left-1/4 w-[580px] h-[420px]"
          style={{
            background: winterActive
              ? 'radial-gradient(closest-side, rgba(251, 191, 36, 0.18) 0%, rgba(14, 165, 233, 0.16) 54%, transparent 100%)'
              : 'radial-gradient(closest-side, rgba(255, 18, 79, 0.22) 0%, transparent 100%)',
          }}
        />
      </div>

      {/* Multi-stop Cinematic Vignettes: Arctic Navy in Winter, Obsidian otherwise */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background: winterActive
            ? 'linear-gradient(90deg, #071222 0%, rgba(7, 18, 34, 0.93) 38%, rgba(7, 18, 34, 0.48) 70%, rgba(7, 18, 34, 0.80) 100%)'
            : 'linear-gradient(90deg, #0B070A 0%, rgba(11, 7, 10, 0.92) 38%, rgba(11, 7, 10, 0.44) 70%, rgba(11, 7, 10, 0.78) 100%)',
        }}
      />
      <div
        className={`absolute inset-0 bg-gradient-to-t pointer-events-none ${
          winterActive
            ? 'from-[#071222] via-[#071222]/30 to-[#040B16]/60'
            : 'from-[#0B070A] via-[#0B070A]/25 to-[#070507]/55'
        }`}
      />

      {/* Festive New Year Snowflake Watermark, Twinkling Stars & Frosted Bottom Hairline */}
      {winterActive && (
        <div aria-hidden="true" className="winter-hero-ornaments absolute inset-0 pointer-events-none overflow-hidden">
          <svg
            viewBox="0 0 180 180"
            className="absolute -top-6 -left-6 w-44 h-44 text-sky-200/15"
            fill="none"
          >
            <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M90 16 V164 M16 90 H164 M38 38 L142 142 M142 38 L38 142" />
              <path d="M76 32 L90 46 L104 32 M76 148 L90 134 L104 148 M32 76 L46 90 L32 104 M148 76 L134 90 L148 104" />
            </g>
            <circle cx="90" cy="90" r="8" fill="currentColor" opacity="0.55" />
          </svg>
          <span className="winter-hero-star absolute top-8 left-[44%] w-1.5 h-1.5 rounded-full bg-amber-200 shadow-[0_0_12px_rgba(251,191,36,0.9)]" />
          <span className="winter-hero-star absolute top-16 left-[58%] w-1 h-1 rounded-full bg-sky-200 shadow-[0_0_10px_rgba(125,211,252,0.9)]" style={{ animationDelay: '1.1s' }} />
          <span className="winter-hero-star absolute bottom-14 left-[52%] w-1.5 h-1.5 rounded-full bg-sky-100 shadow-[0_0_10px_rgba(186,230,253,0.85)]" style={{ animationDelay: '2.2s' }} />
          <div
            className="absolute inset-x-0 bottom-0 h-[2px]"
            style={{
              background:
                'linear-gradient(90deg, transparent 0%, rgba(56, 189, 248, 0.5) 28%, rgba(224, 242, 254, 0.72) 50%, rgba(251, 191, 36, 0.52) 72%, transparent 100%)',
            }}
          />
        </div>
      )}

      {/* Polite status region for assistive technology */}
      <p className="sr-only" role="status" aria-live="polite">
        {statusAnnouncement}
      </p>

      {/* Main Content Stage: All deck slides stay permanently mounted in the 1-cell Grid */}
      <div className="relative z-10 w-full min-h-[clamp(290px,40dvh,440px)] md:min-h-[clamp(360px,46dvh,540px)] px-4 sm:px-6 lg:px-12 py-5 sm:py-8 lg:py-10 flex flex-col justify-center">
        <div className="grid grid-cols-1 grid-rows-1 items-center">
          {deck.map((slide, idx) => {
            const isCurrent = idx === safeIndex;
            const isExiting = prevIndex !== null && idx === prevIndex && prevIndex !== safeIndex;
            const mode: 'enter' | 'exit' | 'static' | 'hidden' = isCurrent
              ? hasTransitioned
                ? 'enter'
                : 'static'
              : isExiting
                ? 'exit'
                : 'hidden';
            const nextDeckSlide = deck.length > 1 ? deck[(idx + 1) % deck.length] : undefined;

            return (
              <HeroSlideLayer
                key={slide.item.id || idx}
                slide={slide}
                nextSlide={nextDeckSlide}
                slideLabel={isCurrent ? slideLabel : undefined}
                mode={mode}
                direction={slideDirection}
                isFav={favorites.some((f) => f.mediaId === slide.item.id)}
                winterActive={winterActive}
                onOpenDetails={handleOpenDetails}
                onToggleFavorite={toggleFavorite}
                onOpenCollection={openCollectionModal}
                onNextSlide={goNext}
              />
            );
          })}
        </div>

        {/* Pinned Slide Navigation Dots & Controls right below the CTA area */}
        {deck.length > 1 && (
          <div className="relative z-20 flex items-center flex-wrap gap-3 mt-7">
            <div className="flex items-center gap-0.5">
              {deck.map((slide, idx) => {
                const active = idx === safeIndex;
                return (
                  <button
                    key={slide.item.id || idx}
                    type="button"
                    onClick={() => navigateTo(idx)}
                    aria-label={`${slide.item.title} (${idx + 1}/${deck.length})`}
                    aria-current={active ? 'true' : undefined}
                    className="min-w-[24px] min-h-[24px] px-1 flex items-center justify-center cursor-pointer rounded-full touch-manipulation"
                  >
                    <span
                      className={`block h-1.5 rounded-full overflow-hidden transition-all duration-500 ${
                        active
                          ? winterActive
                            ? 'w-12 bg-sky-200/25 ring-1 ring-sky-300/60'
                            : 'w-12 bg-white/25 ring-1 ring-brand-orange/50'
                          : winterActive
                            ? 'w-2.5 bg-sky-200/30 hover:bg-sky-100/70'
                            : 'w-2.5 bg-white/30 hover:bg-white/60'
                      }`}
                    >
                      {active && (
                        <span
                          key={`prog-${safeIndex}-${isAutoPaused ? 'p' : 'r'}`}
                          className={`block h-full rounded-full bg-gradient-to-r ${
                            winterActive
                              ? 'from-sky-500 via-sky-300 to-amber-300'
                              : 'from-brand-crimson via-brand-ember to-brand-orange'
                          }`}
                          style={{
                            width: '100%',
                            transformOrigin: 'left center',
                            animation: isAutoPaused
                              ? 'none'
                              : `heroSlideProgress ${SLIDE_INTERVAL_MS}ms linear forwards`,
                          }}
                        />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 ml-1">
              <button
                type="button"
                onClick={goPrev}
                aria-label={t.home.prevSlide}
                className={`w-8 h-8 flex items-center justify-center rounded-full border hover:text-white cursor-pointer active:scale-95 touch-manipulation ${
                  winterActive
                    ? 'bg-[#0B1C34]/90 hover:bg-[#132B4D] border-sky-200/25 text-sky-100'
                    : 'bg-[#160F14]/90 hover:bg-[#241820] border-white/[0.14] text-zinc-200'
                }`}
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={goNext}
                aria-label={t.home.nextSlide}
                className={`w-8 h-8 flex items-center justify-center rounded-full border hover:text-white cursor-pointer active:scale-95 touch-manipulation ${
                  winterActive
                    ? 'bg-[#0B1C34]/90 hover:bg-[#132B4D] border-sky-200/25 text-sky-100'
                    : 'bg-[#160F14]/90 hover:bg-[#241820] border-white/[0.14] text-zinc-200'
                }`}
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setIsUserPaused((p) => !p)}
                aria-label={isUserPaused ? t.home.resumeRotation : t.home.pauseRotation}
                aria-pressed={isUserPaused}
                title={isUserPaused ? t.home.resumeRotation : t.home.pauseRotation}
                className={`w-8 h-8 flex items-center justify-center rounded-full border hover:text-white cursor-pointer active:scale-95 touch-manipulation ${
                  winterActive
                    ? 'bg-[#0B1C34]/90 hover:bg-[#132B4D] border-sky-200/25 text-sky-100'
                    : 'bg-[#160F14]/90 hover:bg-[#241820] border-white/[0.14] text-zinc-200'
                }`}
              >
                {isUserPaused ? (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" aria-hidden="true" />
                ) : (
                  <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
