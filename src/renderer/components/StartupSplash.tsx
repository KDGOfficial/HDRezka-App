import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Radio, Snowflake, Sparkles } from 'lucide-react';
import appLogo from '../assets/logo.png';
import { APP_VERSION } from '../../shared/constants';
import {
  isWinterThemeActive,
  getCachedWinterThemeMode,
  isWinterSnowEnabled,
  getCachedWinterSnow,
  getSessionNewYearWishIndex,
} from '../../shared/winterTheme';
import { useTranslation } from '../i18n';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useMediaStore } from '../stores/useMediaStore';

let splashPlayedThisSession = false;

const WINTER_SPLASH_FLAKES = Array.from({ length: 26 }, (_, i) => ({
  id: i,
  left: ((i * 37 + 11) % 96) + 2,
  size: i % 4 === 0 ? 5 : i % 3 === 0 ? 3.5 : 2.5,
  duration: 5.5 + (i % 6) * 1.15,
  delay: -((i * 0.73) % 6),
  drift: ((i % 5) - 2) * 18,
  opacity: i % 3 === 0 ? 0.82 : 0.48,
}));

const WINTER_SPLASH_BULBS = [
  { cx: 70, cy: 20, color: '#FF3366', delay: '0s' },
  { cx: 165, cy: 31, color: '#FBBF24', delay: '0.4s' },
  { cx: 270, cy: 37, color: '#38BDF8', delay: '0.8s' },
  { cx: 380, cy: 34, color: '#34D399', delay: '1.2s' },
  { cx: 495, cy: 25, color: '#FDE68A', delay: '0.2s' },
  { cx: 600, cy: 22, color: '#FF551A', delay: '0.6s' },
  { cx: 705, cy: 25, color: '#38BDF8', delay: '1.0s' },
  { cx: 820, cy: 34, color: '#FBBF24', delay: '1.4s' },
  { cx: 930, cy: 37, color: '#F472B6', delay: '0.3s' },
  { cx: 1035, cy: 31, color: '#34D399', delay: '0.7s' },
  { cx: 1130, cy: 20, color: '#FF3366', delay: '1.1s' },
];

function formatMirrorHost(url?: string): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  }
}

/**
 * Full-screen Neon Ember Cinema startup loading screen & launch menu shown once on app launch.
 * Coordinates with live settings/mirror/catalog readiness, uses compositor-only animations,
 * and respects prefers-reduced-motion.
 */
export const StartupSplash: React.FC = () => {
  const { t } = useTranslation();
  const { settingsLoaded, isFindingMirrors, mirrorsStatus, settings } = useSettingsStore();
  const { homeInitialLoaded, setSplashDone } = useMediaStore();

  const [phase, setPhase] = useState<'enter' | 'ready' | 'exit' | 'done'>(() =>
    splashPlayedThisSession ? 'done' : 'enter'
  );
  const [minElapsed, setMinElapsed] = useState(false);
  const [forceExit, setForceExit] = useState(false);
  const [displayPercent, setDisplayPercent] = useState(18);
  const finishStartedRef = useRef(false);
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  const prefersReduced = useMemo(
    () =>
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    []
  );

  // Sync store if splash already played earlier in this session
  useEffect(() => {
    if (splashPlayedThisSession) {
      setSplashDone();
    }
  }, [setSplashDone]);

  const settingsReady = settingsLoaded;
  const mirrorsReady =
    settingsLoaded && (!isFindingMirrors || mirrorsStatus.length > 0 || homeInitialLoaded);
  const catalogReady = homeInitialLoaded;
  const allReady = settingsReady && mirrorsReady && catalogReady;

  const targetPercent = useMemo(() => {
    if (phase === 'ready' || phase === 'exit' || phase === 'done' || allReady) return 100;
    if (mirrorsReady) return 78;
    if (settingsReady) return 48;
    return 18;
  }, [phase, allReady, mirrorsReady, settingsReady]);

  // Smoothly ramp displayPercent toward targetPercent
  useEffect(() => {
    if (phase === 'done') return;
    setDisplayPercent((prev) => Math.max(prev, targetPercent));
  }, [targetPercent, phase]);

  const clearSplashTimers = () => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
  };

  const triggerExit = (immediate = false) => {
    if (phase === 'done') return;
    if (immediate) {
      clearSplashTimers();
      setPhase('done');
      setSplashDone();
      return;
    }
    if (finishStartedRef.current) return;
    finishStartedRef.current = true;
    clearSplashTimers();
    setDisplayPercent(100);
    setPhase('exit');
    const doneDelay = prefersReduced ? 120 : 420;
    const tDone = setTimeout(() => {
      setPhase('done');
      setSplashDone();
    }, doneDelay);
    timersRef.current.push(tDone);
  };

  // Minimum display window + safety ceiling so offline/slow networks never block launch
  useEffect(() => {
    if (phase === 'done') return;
    splashPlayedThisSession = true;

    const minDelay = prefersReduced ? 240 : 950;
    const ceilingDelay = prefersReduced ? 900 : 3800;

    const minTimer = setTimeout(() => setMinElapsed(true), minDelay);
    const ceilingTimer = setTimeout(() => setForceExit(true), ceilingDelay);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        triggerExit(phase === 'exit');
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      clearTimeout(minTimer);
      clearTimeout(ceilingTimer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [phase === 'done', prefersReduced]);

  // Transition to 'ready' -> 'exit' -> 'done' once minimum time + initial data (or safety timeout) settle
  useEffect(() => {
    if (phase === 'done' || finishStartedRef.current) return;
    const readyToClose = (minElapsed && settingsLoaded && homeInitialLoaded) || forceExit;
    if (!readyToClose) return;

    finishStartedRef.current = true;
    setDisplayPercent(100);
    setPhase('ready');

    const holdDelay = prefersReduced ? 80 : 280;
    const exitDuration = prefersReduced ? 120 : 420;

    const exitTimer = setTimeout(() => {
      setPhase('exit');
      const doneTimer = setTimeout(() => {
        setPhase('done');
        setSplashDone();
      }, exitDuration);
      timersRef.current.push(doneTimer);
    }, holdDelay);
    timersRef.current.push(exitTimer);
  }, [minElapsed, settingsLoaded, homeInitialLoaded, forceExit, phase, prefersReduced, setSplashDone]);

  useEffect(() => () => clearSplashTimers(), []);

  const launchWish = useMemo(() => {
    const wishes = t.winter.wishes || [];
    if (wishes.length === 0) return '';
    return wishes[getSessionNewYearWishIndex(wishes.length)] || wishes[0];
  }, [t.winter.wishes]);

  if (phase === 'done') return null;

  const currentStatusText =
    phase === 'ready' || phase === 'exit' || allReady
      ? t.splash.ready
      : !settingsReady
        ? t.splash.stepSettings
        : !mirrorsReady
          ? t.splash.stepMirrors
          : t.splash.stepCatalog;

  const stages = [
    {
      id: 'settings',
      label: t.splash.stepSettings,
      done: settingsReady || phase === 'ready' || phase === 'exit',
      active: !settingsReady && phase === 'enter',
    },
    {
      id: 'mirrors',
      label: t.splash.stepMirrors,
      done: mirrorsReady || phase === 'ready' || phase === 'exit',
      active: settingsReady && !mirrorsReady && phase === 'enter',
    },
    {
      id: 'catalog',
      label: t.splash.stepCatalog,
      done: catalogReady || phase === 'ready' || phase === 'exit',
      active: settingsReady && mirrorsReady && !catalogReady && phase === 'enter',
    },
  ];

  const activeHost = settingsLoaded ? formatMirrorHost(settings.app?.activeMirror) : '';
  const winterActive = isWinterThemeActive(
    settingsLoaded ? settings.winterTheme : getCachedWinterThemeMode()
  );
  const winterSnowEnabled = isWinterSnowEnabled(
    settingsLoaded ? settings.winterSnow : getCachedWinterSnow()
  );

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={currentStatusText}
      data-winter-splash={winterActive ? 'true' : 'false'}
      className={`startup-splash cinema-player-surface ${
        winterActive ? 'winter-splash' : 'bg-[#070507]'
      } fixed inset-0 z-[100] flex flex-col items-center justify-center select-none overflow-hidden ${
        phase === 'exit' ? 'startup-splash--exit' : ''
      }`}
    >
      {winterActive ? (
        <>
          {/* Arctic Northern Lights Aurora Ribbons */}
          <div
            aria-hidden="true"
            className="winter-splash__aurora winter-splash__aurora--cyan pointer-events-none"
          />
          <div
            aria-hidden="true"
            className="winter-splash__aurora winter-splash__aurora--teal pointer-events-none"
          />
          <div
            aria-hidden="true"
            className="winter-splash__aurora winter-splash__aurora--gold pointer-events-none"
          />

          {/* Top New Year Festive Garland */}
          <svg
            aria-hidden="true"
            viewBox="0 0 1200 62"
            preserveAspectRatio="none"
            className="winter-splash__garland pointer-events-none absolute top-0 left-0 w-full h-[54px] z-[5]"
          >
            <path
              d="M -20,6 Q 270,52 600,20 T 1220,6"
              fill="none"
              stroke="rgba(186, 230, 253, 0.34)"
              strokeWidth="2"
            />
            {WINTER_SPLASH_BULBS.map((b, idx) => (
              <g key={idx}>
                <circle
                  cx={b.cx}
                  cy={b.cy + 5}
                  r="14"
                  fill={b.color}
                  className="winter-bulb-halo"
                  style={{ animationDuration: '2.8s', animationDelay: b.delay }}
                />
                <circle
                  cx={b.cx}
                  cy={b.cy + 5}
                  r="4.5"
                  fill={b.color}
                  className="winter-bulb"
                  style={{ animationDuration: '2.8s', animationDelay: b.delay }}
                />
              </g>
            ))}
          </svg>

          {/* Animated Falling Snowflakes */}
          {winterSnowEnabled && (
            <div aria-hidden="true" className="winter-splash__snow pointer-events-none absolute inset-0 overflow-hidden z-[4]">
              {WINTER_SPLASH_FLAKES.map((f) => (
                <span
                  key={f.id}
                  className="winter-splash__flake"
                  style={
                    {
                      left: `${f.left}%`,
                      width: `${f.size}px`,
                      height: `${f.size}px`,
                      opacity: f.opacity,
                      animationDuration: `${f.duration}s`,
                      animationDelay: `${f.delay}s`,
                      '--flake-drift': `${f.drift}px`,
                    } as React.CSSProperties
                  }
                />
              ))}
            </div>
          )}

          {/* Snowy Hills & Winter Pine Silhouette Horizon */}
          <svg
            aria-hidden="true"
            viewBox="0 0 1440 160"
            preserveAspectRatio="none"
            className="winter-splash__horizon pointer-events-none absolute bottom-0 left-0 w-full h-[110px] sm:h-[138px] z-[3]"
          >
            <path
              d="M0,122 Q240,68 520,104 T1060,92 T1440,114 L1440,160 L0,160 Z"
              fill="rgba(14, 34, 62, 0.72)"
            />
            <path
              d="M0,136 Q320,96 680,126 T1440,112 L1440,160 L0,160 Z"
              fill="rgba(186, 230, 253, 0.14)"
            />
            {/* Minimalist Pine Trees Silhouettes */}
            <g fill="rgba(8, 22, 42, 0.92)">
              <polygon points="88,132 104,88 120,132" />
              <polygon points="94,108 104,76 114,108" />
              <polygon points="140,138 153,104 166,138" />
              <polygon points="210,142 220,116 230,142" />
              <polygon points="1220,138 1234,98 1248,138" />
              <polygon points="1266,134 1284,82 1302,134" />
              <polygon points="1273,106 1284,70 1295,106" />
              <polygon points="1338,140 1352,102 1366,140" />
            </g>
          </svg>
        </>
      ) : (
        <>
          {/* Dual Neon Ember Ambient Halos + Subtle Diagonal Cinema Light Sheen */}
          <div
            aria-hidden="true"
            className="startup-splash__glow startup-splash__glow--crimson pointer-events-none"
          />
          <div
            aria-hidden="true"
            className="startup-splash__glow startup-splash__glow--amber pointer-events-none"
          />
          <div aria-hidden="true" className="startup-splash__sheen pointer-events-none" />
        </>
      )}

      {/* Center Emblem + Brand Header + Loading Menu Card */}
      <div className="relative z-10 flex flex-col items-center px-6">
        <div className="relative flex items-center justify-center mb-5">
          {winterActive && (
            <span
              aria-hidden="true"
              className="winter-splash__crest absolute -top-6 z-20 inline-flex items-center justify-center w-7 h-7 rounded-full bg-sky-400/20 border border-sky-200/45 text-sky-200 shadow-[0_0_16px_rgba(56,189,248,0.65)]"
            >
              <Snowflake className="w-4 h-4" />
            </span>
          )}
          <span
            aria-hidden="true"
            className={`startup-splash__ring startup-splash__ring--outer ${
              winterActive ? 'winter-splash__ring' : ''
            }`}
          />
          <span
            aria-hidden="true"
            className={`startup-splash__ring startup-splash__ring--inner ${
              winterActive ? 'winter-splash__ring' : ''
            }`}
          />
          <span
            aria-hidden="true"
            className={`startup-splash__orbit ${winterActive ? 'winter-splash__orbit' : ''}`}
          />
          <div
            className={`startup-splash__logo ${
              winterActive ? 'winter-splash__logo-ring' : 'logo-ring'
            } rounded-full p-[3px]`}
          >
            <img
              src={appLogo}
              alt="HDREZKA Desktop"
              className={`w-24 h-24 rounded-full object-cover block ${
                winterActive
                  ? 'shadow-[0_0_48px_rgba(56,189,248,0.65)]'
                  : 'shadow-[0_0_48px_rgb(var(--brand-red-rgb)/0.55)]'
              }`}
            />
          </div>
        </div>

        {/* Geometric Wordmark + PC Pill */}
        <div className="startup-splash__title flex items-center gap-2.5">
          <span
            className={`font-display text-3xl sm:text-4xl font-black tracking-[0.14em] text-white ${
              winterActive
                ? 'drop-shadow-[0_6px_28px_rgba(56,189,248,0.55)]'
                : 'drop-shadow-[0_6px_28px_rgb(var(--brand-crimson-rgb)/0.45)]'
            }`}
          >
            HDREZKA
          </span>
          <span className="logo-pill px-2.5 py-1 rounded-full text-xs font-display font-black tracking-widest text-white">
            PC
          </span>
        </div>

        {winterActive && (
          <div className="startup-splash__subtitle mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-400/15 border border-sky-200/30 text-[11px] font-bold text-sky-100 shadow-[0_0_18px_rgba(56,189,248,0.28)]">
            <Snowflake className="w-3.5 h-3.5 text-sky-300 flex-shrink-0" aria-hidden="true" />
            <span>{t.winter.splashBadge}</span>
          </div>
        )}

        {winterActive && launchWish && (
          <div className="winter-splash__wish startup-splash__subtitle mt-3 max-w-[min(90vw,420px)] px-4 py-2.5 rounded-2xl bg-gradient-to-r from-sky-400/12 via-amber-300/12 to-sky-400/12 border border-amber-200/30 text-center shadow-[0_10px_28px_rgba(2,10,24,0.55)]">
            <p className="text-[10px] font-display font-extrabold uppercase tracking-[0.16em] text-amber-200/90 mb-1 flex items-center justify-center gap-1.5">
              <Sparkles className="w-3 h-3 text-amber-300" aria-hidden="true" />
              <span>{t.winter.wishTitle}</span>
            </p>
            <p className="text-xs sm:text-[13px] font-semibold text-sky-50/95 leading-snug">
              {launchWish}
            </p>
          </div>
        )}

        <p
          className={`startup-splash__subtitle mt-2 text-[11px] font-mono font-semibold uppercase tracking-[0.24em] ${
            winterActive ? 'text-sky-200/75' : 'text-zinc-400'
          }`}
        >
          {t.splash.tagline} · v{APP_VERSION}
        </p>

        {/* Compact Loading Menu Card (Frosted Ice with Snowdrift Cap in Winter Mode) */}
        <div
          className={`startup-splash__card relative w-[min(90vw,360px)] rounded-2xl p-4 mt-7 shadow-elevated ${
            winterActive
              ? 'winter-splash__card border border-sky-200/25'
              : 'cinema-glass border border-white/[0.12]'
          }`}
        >
          {winterActive && (
            <svg
              aria-hidden="true"
              viewBox="0 0 360 16"
              preserveAspectRatio="none"
              className="pointer-events-none absolute -top-[7px] left-3 right-3 w-[calc(100%-1.5rem)] h-[14px]"
            >
              <path
                d="M 0,10 Q 32,0 72,7 T 156,5 T 248,8 T 324,4 Q 346,3 360,10 L 360,12 Q 320,15 260,12 T 120,13 T 0,12 Z"
                fill="rgba(224, 242, 254, 0.88)"
              />
            </svg>
          )}

          {/* Top Status & Tabular Percentage */}
          <div className="flex items-center justify-between gap-3 mb-2.5">
            <div className="flex items-center gap-2 min-w-0">
              {winterActive ? (
                <Snowflake className="w-3.5 h-3.5 text-sky-300 flex-shrink-0" aria-hidden="true" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-brand-orange flex-shrink-0" aria-hidden="true" />
              )}
              <span className="text-xs font-bold text-zinc-100 truncate">{currentStatusText}</span>
            </div>
            <span
              className={`text-xs font-mono font-extrabold tabular-nums flex-shrink-0 ${
                winterActive ? 'text-amber-300' : 'text-brand-gold'
              }`}
            >
              {displayPercent}%
            </span>
          </div>

          {/* Compositor-Only ScaleX Progress Track */}
          <div
            className={`relative h-1.5 w-full rounded-full overflow-hidden mb-3.5 ${
              winterActive ? 'bg-sky-100/15' : 'bg-white/[0.08]'
            }`}
          >
            <div
              className={`startup-splash__progress-fill h-full w-full rounded-full ${
                winterActive ? 'winter-splash__progress-fill' : ''
              }`}
              style={{ transform: `scaleX(${displayPercent / 100})` }}
            />
            <div aria-hidden="true" className="startup-splash__bar-shimmer" />
          </div>

          {/* Live Initialization Stages */}
          <ul className="space-y-1.5">
            {stages.map((stage) => (
              <li
                key={stage.id}
                className={`flex items-center justify-between text-[11px] font-semibold transition-colors duration-200 ${
                  stage.done
                    ? winterActive
                      ? 'text-sky-100'
                      : 'text-zinc-200'
                    : stage.active
                      ? 'text-white'
                      : winterActive
                        ? 'text-sky-200/45'
                        : 'text-zinc-500'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {stage.done ? (
                    <span
                      className={`w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0 ${
                        winterActive
                          ? 'bg-sky-400/20 border border-sky-300/55 text-sky-200'
                          : 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-300'
                      }`}
                    >
                      <Check className="w-2.5 h-2.5" aria-hidden="true" />
                    </span>
                  ) : stage.active ? (
                    <span
                      className={`w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0 ${
                        winterActive
                          ? 'bg-amber-400/20 border border-amber-300/60'
                          : 'bg-brand-ember/20 border border-brand-orange/60'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full startup-splash__dot-pulse ${
                          winterActive ? 'bg-amber-300' : 'bg-brand-orange'
                        }`}
                      />
                    </span>
                  ) : (
                    <span className="w-4 h-4 rounded-full bg-white/[0.04] border border-white/10 flex items-center justify-center flex-shrink-0">
                      <span className="w-1 h-1 rounded-full bg-zinc-500" />
                    </span>
                  )}
                  <span className="truncate">{stage.label}</span>
                </span>
              </li>
            ))}
          </ul>

          {/* Bottom Strip: Active Mirror Indicator + Instant Skip */}
          <div
            className={`mt-3.5 pt-3 border-t flex items-center justify-between gap-2 ${
              winterActive ? 'border-sky-200/15' : 'border-white/[0.08]'
            }`}
          >
            {activeHost ? (
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-mono truncate max-w-[205px] ${
                  winterActive
                    ? 'bg-sky-400/10 border border-sky-200/20 text-sky-100'
                    : 'bg-white/[0.05] border border-white/[0.09] text-zinc-300'
                }`}
              >
                <Radio
                  className={`w-3 h-3 flex-shrink-0 ${winterActive ? 'text-sky-300' : 'text-emerald-400'}`}
                  aria-hidden="true"
                />
                <span className={winterActive ? 'text-sky-200/75' : 'text-zinc-400'}>{t.splash.activeMirror}:</span>
                <span className="text-white font-bold truncate">{activeHost}</span>
              </span>
            ) : (
              <span />
            )}

            <button
              type="button"
              onClick={() => triggerExit(phase === 'exit')}
              aria-label={t.splash.skip}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold hover:text-white active:scale-95 cursor-pointer flex-shrink-0 ${
                winterActive
                  ? 'bg-sky-400/15 hover:bg-sky-400/25 border border-sky-200/25 text-sky-100'
                  : 'bg-white/[0.07] hover:bg-white/[0.15] border border-white/[0.12] text-zinc-200'
              }`}
            >
              <span>{t.splash.skip}</span>
              <span className={`text-[10px] font-mono ${winterActive ? 'text-sky-200/75' : 'text-zinc-400'}`}>
                Esc
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
