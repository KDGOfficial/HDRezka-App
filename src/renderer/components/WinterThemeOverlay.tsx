import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { Sparkles, X, RefreshCw } from 'lucide-react';
import { usePlayerStore } from '../stores/usePlayerStore';
import { useMediaStore } from '../stores/useMediaStore';
import { useTranslation } from '../i18n';
import { getSessionNewYearWishIndex, pickNextRandomWishIndex } from '../../shared/winterTheme';

interface WinterThemeOverlayProps {
  active: boolean;
  showSnow?: boolean;
  isDesktop: boolean;
  isPhone: boolean;
}

interface Snowflake {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  speedX: number;
  opacity: number;
  phase: number;
  phaseSpeed: number;
  crystal: boolean;
  tint: string;
}

interface Spark {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  color: string;
  size: number;
  shape: 'dot' | 'star' | 'heart';
}

interface TrailPuff {
  id: number;
  x: number;
  y: number;
  color: string;
  size: number;
}

type GoatMode = 'idle' | 'trot' | 'sprint' | 'happy' | 'trick';

let launchWishDismissedThisSession = false;

const GARLAND_COLORS = [
  { fill: '#FF124F', glow: 'rgba(255, 18, 79, 0.85)' },   // Neon Crimson
  { fill: '#FFB830', glow: 'rgba(255, 184, 48, 0.85)' },  // Warm Gold
  { fill: '#38BDF8', glow: 'rgba(56, 189, 248, 0.85)' },  // Frost Cyan
  { fill: '#FF7A00', glow: 'rgba(255, 122, 0, 0.85)' },   // Ember Orange
  { fill: '#34D399', glow: 'rgba(52, 211, 153, 0.85)' },  // Pine Mint
  { fill: '#F472B6', glow: 'rgba(244, 114, 182, 0.85)' }, // Aurora Pink
];

function drawCrystal(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    const x2 = x + Math.cos(a) * r;
    const y2 = y + Math.sin(a) * r;
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
  }
  ctx.stroke();
}

const SnowfallCanvas: React.FC<{ paused: boolean }> = ({ paused }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const flakeCount = width < 640 ? 34 : width < 1200 ? 55 : 75;
    const flakes: Snowflake[] = Array.from({ length: flakeCount }, (_, idx) => {
      const layer = idx % 3; // 0 = far bokeh, 1 = mid, 2 = near crystal
      const radius = layer === 0 ? 1.2 + Math.random() * 1.4 : layer === 1 ? 2 + Math.random() * 1.8 : 2.8 + Math.random() * 2.2;
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        radius,
        speedY: layer === 0 ? 0.25 + Math.random() * 0.35 : layer === 1 ? 0.55 + Math.random() * 0.55 : 0.9 + Math.random() * 0.7,
        speedX: (Math.random() - 0.5) * 0.35,
        opacity: layer === 0 ? 0.22 + Math.random() * 0.2 : layer === 1 ? 0.4 + Math.random() * 0.25 : 0.55 + Math.random() * 0.3,
        phase: Math.random() * Math.PI * 2,
        phaseSpeed: 0.008 + Math.random() * 0.015,
        crystal: layer === 2 && Math.random() > 0.45,
        tint: Math.random() > 0.86 ? 'rgba(186, 230, 253,' : 'rgba(255, 255, 255,',
      };
    });

    const renderFrame = (animate: boolean) => {
      const isLight = document.documentElement.dataset.theme === 'light';
      ctx.clearRect(0, 0, width, height);
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        if (animate) {
          f.phase += f.phaseSpeed;
          f.y += f.speedY;
          f.x += f.speedX + Math.sin(f.phase) * 0.42;

          if (f.y - f.radius > height) {
            f.y = -f.radius * 2;
            f.x = Math.random() * width;
          }
          if (f.x > width + f.radius * 2) f.x = -f.radius * 2;
          else if (f.x < -f.radius * 2) f.x = width + f.radius * 2;
        }

        const tint = isLight
          ? (f.crystal ? 'rgba(2, 132, 199,' : 'rgba(56, 189, 248,')
          : f.tint;
        const opacity = isLight ? Math.min(0.75, f.opacity * 0.9) : f.opacity;
        const color = `${tint} ${opacity.toFixed(2)})`;
        if (f.crystal) {
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          drawCrystal(ctx, f.x, f.y, f.radius * 1.35);
        } else {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    if (prefersReducedMotion || paused) {
      renderFrame(false);
      window.addEventListener('resize', resize);
      return () => window.removeEventListener('resize', resize);
    }

    let rafId = 0;
    let lastTs = 0;
    const loop = (ts: number) => {
      if (!document.hidden && ts - lastTs >= 16) {
        lastTs = ts;
        renderFrame(true);
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    window.addEventListener('resize', resize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [paused]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-20 winter-snow-canvas"
    />
  );
};

const WinterGarland: React.FC<{ isDesktop: boolean }> = ({ isDesktop }) => {
  const bulbs = useMemo(() => {
    const count = 24;
    const width = 1200;
    const swags = 4;
    const swagWidth = width / swags;
    return Array.from({ length: count }, (_, i) => {
      const t = (i + 0.5) / count;
      const x = t * width;
      const localX = (x % swagWidth) / swagWidth; // 0..1 within each swag
      // Parabolic drape curve matching the quadratic bezier wire
      const sag = 4 * localX * (1 - localX) * 20;
      const y = 4 + sag;
      const palette = GARLAND_COLORS[i % GARLAND_COLORS.length];
      const delay = ((i * 0.37) % 3.2).toFixed(2);
      const duration = (2.8 + (i % 4) * 0.45).toFixed(2);
      return { x, y, palette, delay, duration, index: i };
    });
  }, []);

  return (
    <div
      aria-hidden="true"
      className="winter-garland fixed left-0 right-0 pointer-events-none z-30 overflow-hidden select-none"
      style={{ top: isDesktop ? '40px' : '0px', height: '46px' }}
    >
      <svg
        viewBox="0 0 1200 46"
        preserveAspectRatio="none"
        className="w-full h-full block"
      >
        {/* Festive draped dark cord across 4 swags */}
        <path
          d="M 0 4 Q 150 44 300 4 Q 450 44 600 4 Q 750 44 900 4 Q 1050 44 1200 4"
          fill="none"
          stroke="rgba(36, 26, 32, 0.9)"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <path
          d="M 0 4 Q 150 44 300 4 Q 450 44 600 4 Q 750 44 900 4 Q 1050 44 1200 4"
          fill="none"
          stroke="rgba(255, 255, 255, 0.14)"
          strokeWidth="0.8"
          strokeLinecap="round"
        />

        {bulbs.map((b) => (
          <g key={b.index} transform={`translate(${b.x.toFixed(1)}, ${b.y.toFixed(1)})`}>
            {/* Socket cap */}
            <rect x="-2.6" y="-1" width="5.2" height="4.5" rx="1.2" fill="#2A1F26" stroke="rgba(255,255,255,0.22)" strokeWidth="0.5" />
            {/* Soft outer halo */}
            <circle
              cx="0"
              cy="10"
              r="11"
              fill={b.palette.glow}
              className="winter-bulb-halo"
              style={{
                animationDelay: `${b.delay}s`,
                animationDuration: `${b.duration}s`,
              }}
            />
            {/* Glass bulb */}
            <ellipse
              cx="0"
              cy="9.5"
              rx="4.2"
              ry="6.4"
              fill={b.palette.fill}
              className="winter-bulb"
              style={{
                animationDelay: `${b.delay}s`,
                animationDuration: `${b.duration}s`,
              }}
            />
            {/* Specular highlight */}
            <ellipse cx="-1.3" cy="7.5" rx="1.1" ry="2.2" fill="rgba(255, 255, 255, 0.72)" />
          </g>
        ))}
      </svg>
    </div>
  );
};

const FireGoatSvg: React.FC<{ mode: GoatMode; isHovered: boolean; trickSeq: number }> = ({
  mode,
  isHovered,
  trickSeq,
}) => {
  const animClass =
    mode === 'trick'
      ? 'winter-goat-trick'
      : mode === 'sprint'
        ? 'winter-goat-sprint'
        : mode === 'happy'
          ? 'winter-goat-happy'
          : mode === 'trot'
            ? 'winter-goat-trot'
            : 'winter-goat-idle';

  const isHappyFace = mode === 'happy' || (isHovered && mode !== 'trick');
  const isExcitedFace = mode === 'trick' || mode === 'sprint';
  const hoofGlow = isExcitedFace ? '#FFB830' : '#2A1218';

  return (
    <svg
      viewBox="0 0 132 104"
      className={`w-[92px] h-[72px] sm:w-[112px] sm:h-[88px] block overflow-visible ${animClass}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="goatBodyGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFB32C" />
          <stop offset="46%" stopColor="#FF521B" />
          <stop offset="100%" stopColor="#C8103E" />
        </linearGradient>
        <linearGradient id="goatFlameGrad" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#FF124F" />
          <stop offset="50%" stopColor="#FF7A00" />
          <stop offset="100%" stopColor="#FFF08A" />
        </linearGradient>
        <linearGradient id="goatHornGrad" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#FF6A00" />
          <stop offset="58%" stopColor="#FFD15C" />
          <stop offset="100%" stopColor="#FFF7C2" />
        </linearGradient>
        <linearGradient id="goatScarfGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
        <linearGradient id="goatHatGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#F43F5E" />
          <stop offset="100%" stopColor="#9F1239" />
        </linearGradient>
      </defs>

      {/* Soft ground shadow (shrinks slightly during trick leap) */}
      <ellipse
        cx="66"
        cy="97"
        rx={mode === 'trick' ? 24 : 35}
        ry="5"
        fill="rgba(0, 0, 0, 0.36)"
      />

      <g
        key={mode === 'trick' ? `trick-${trickSeq}` : 'normal'}
        className="goat-flip-stage"
        style={{ transformOrigin: '66px 56px' }}
      >
        {/* Fiery tail wisps */}
        <g className="goat-tail" style={{ transformOrigin: '27px 50px' }}>
          <path
            d="M 28 50 C 14 45, 7 32, 14 22 C 17 29, 22 29, 21 20 C 28 26, 30 39, 31 49 Z"
            fill="url(#goatFlameGrad)"
          />
          <path
            d="M 25 48 C 18 44, 15 36, 19 29 C 22 34, 25 39, 27 47 Z"
            fill="#FFF3A1"
            opacity="0.9"
          />
        </g>

        {/* Far back leg */}
        <g className="goat-leg-back-far" style={{ transformOrigin: '39px 66px' }}>
          <path d="M 36 64 L 32 82 L 29 92" stroke="#A60F35" strokeWidth="6.5" strokeLinecap="round" fill="none" />
          <rect x="25" y="89" width="7.5" height="4.8" rx="2" fill={hoofGlow} />
        </g>

        {/* Far front leg */}
        <g className="goat-leg-front-far" style={{ transformOrigin: '79px 64px' }}>
          <path d="M 78 62 L 81 80 L 85 92" stroke="#A60F35" strokeWidth="6.5" strokeLinecap="round" fill="none" />
          <rect x="82" y="89" width="7.5" height="4.8" rx="2" fill={hoofGlow} />
        </g>

        {/* Main body */}
        <g className="goat-body" style={{ transformOrigin: '62px 60px' }}>
          {/* Fiery flickering mane along back & neck */}
          <path
            className="goat-mane"
            style={{ transformOrigin: '58px 46px' }}
            d="M 33 49 C 40 36, 51 41, 59 38 C 66 36, 73 28, 83 30 C 80 39, 86 43, 83 52 L 35 56 Z"
            fill="url(#goatFlameGrad)"
          />
          {/* Torso */}
          <path
            d="M 29 56 C 29 44, 43 40, 63 41 C 77 42, 87 47, 87 59 C 87 69, 77 73, 61 73 C 41 73, 29 68, 29 56 Z"
            fill="url(#goatBodyGrad)"
          />
          {/* Glowing ember chest/belly highlight */}
          <path
            d="M 41 65 C 51 69, 69 69, 79 62 C 75 70, 57 72, 41 65 Z"
            fill="#FFD15C"
            opacity="0.62"
          />

          {/* Cozy New Year winter scarf with animated fluttering end & snowflake dots */}
          <path
            d="M 75 46 C 81 50, 88 50, 92 46 L 90 53 C 84 56, 77 55, 73 51 Z"
            fill="url(#goatScarfGrad)"
          />
          <g className="goat-scarf-tail" style={{ transformOrigin: '75px 50px' }}>
            <path
              d="M 76 51 C 69 57, 63 62, 57 60 C 62 54, 68 51, 74 49 Z"
              fill="#7DD3FC"
            />
            <circle cx="67" cy="55.5" r="1.2" fill="#FFFFFF" opacity="0.9" />
            <circle cx="62" cy="58" r="1" fill="#E0F2FE" opacity="0.85" />
          </g>
          {/* Swinging golden 2027 jingle bell */}
          <g className="goat-bell" style={{ transformOrigin: '86px 52px' }}>
            <circle cx="86" cy="55" r="3.8" fill="#FFD15C" stroke="#B45309" strokeWidth="0.9" />
            <circle cx="85" cy="54" r="1.1" fill="#FFFBEB" />
            <path d="M 84.3 56.5 H 87.7" stroke="#B45309" strokeWidth="0.7" strokeLinecap="round" />
          </g>

          {/* Neck & Head */}
          <g className="goat-head" style={{ transformOrigin: '87px 46px' }}>
            {/* Sweeping back horn */}
            <path
              d="M 89 30 C 85 18, 73 12, 63 16 C 71 19, 79 23, 83 32 Z"
              fill="#FF7A00"
            />
            {/* Main glowing fiery horn */}
            <path
              d="M 93 29 C 90 14, 75 7, 61 11 C 73 14, 82 20, 87 31 Z"
              fill="url(#goatHornGrad)"
            />
            {/* Flame tip on horn */}
            <path
              d="M 61 11 C 56 8, 55 5, 60 6 C 63 6, 65 9, 63 12 Z"
              fill="#FFF08A"
            />

            {/* Festive New Year Santa Hat tucked between horns */}
            <g className="goat-hat" style={{ transformOrigin: '94px 27px' }}>
              <path
                d="M 86 28 C 88 14, 98 8, 108 12 C 113 14, 115 19, 112 22 C 107 18, 103 20, 101 27 Z"
                fill="url(#goatHatGrad)"
              />
              {/* White fluffy brim */}
              <rect x="84.5" y="25" width="18" height="4.8" rx="2.4" fill="#F8FAFC" />
              {/* Bouncing white pom-pom */}
              <circle className="goat-pom" cx="113" cy="19.5" r="3.4" fill="#FFFFFF" />
            </g>

            {/* Perky twitching ear */}
            <g className="goat-ear" style={{ transformOrigin: '85px 36px' }}>
              <path d="M 84 35 C 76 32, 73 37, 78 41 C 82 42, 85 40, 86 37 Z" fill="#E11D48" />
              <path d="M 83 36 C 79 35, 77 37, 80 39 Z" fill="#FDBA74" />
            </g>

            {/* Head shape */}
            <path
              d="M 83 38 C 85 29, 96 27, 105 32 C 112 36, 118 41, 117 46 C 116 51, 109 53, 101 52 C 93 52, 83 48, 83 38 Z"
              fill="url(#goatBodyGrad)"
            />
            {/* Forehead flame tuft */}
            <path
              d="M 91 29 C 95 23, 102 24, 103 30 C 99 29, 95 30, 91 29 Z"
              fill="#FFF08A"
            />
            {/* Fiery goatee beard */}
            <path
              d="M 104 51 C 108 57, 106 62, 101 64 C 102 59, 100 56, 97 52 Z"
              fill="url(#goatFlameGrad)"
            />

            {/* Rosy warm cheek */}
            <ellipse
              cx="104.5"
              cy="43.5"
              rx="3.4"
              ry="2.1"
              fill="#FDA4AF"
              opacity={isHappyFace ? 0.78 : 0.35}
            />

            {/* Expressive eye: happy squint, excited star-glint, or natural blinking eye */}
            {isHappyFace ? (
              <path
                d="M 96.5 39 Q 100 35 103.5 39"
                stroke="#1C0A10"
                strokeWidth="2.1"
                strokeLinecap="round"
                fill="none"
              />
            ) : (
              <g className="goat-eye-blink" style={{ transformOrigin: '100px 38px' }}>
                <circle cx="100" cy="38" r={isExcitedFace ? 3.8 : 3.4} fill="#1C0A10" />
                <circle cx="101.2" cy="36.8" r={isExcitedFace ? 1.5 : 1.2} fill="#FFFBEB" />
                {isExcitedFace && <circle cx="98.7" cy="39.3" r="0.8" fill="#FDE68A" />}
              </g>
            )}

            {/* Cute nose & expressive smile */}
            <ellipse cx="115.2" cy="43.5" rx="2.1" ry="1.6" fill="#2A0F17" />
            {isExcitedFace ? (
              <path
                d="M 108 47.5 Q 111.5 51 114.5 47.2 Z"
                fill="#7F1D1D"
                stroke="#2A0F17"
                strokeWidth="0.9"
              />
            ) : (
              <path
                d="M 108.5 47.8 Q 111.5 49.8 114.2 47.2"
                stroke="#2A0F17"
                strokeWidth="1.3"
                strokeLinecap="round"
                fill="none"
              />
            )}
          </g>
        </g>

        {/* Near back leg */}
        <g className="goat-leg-back-near" style={{ transformOrigin: '43px 66px' }}>
          <path d="M 42 64 L 39 81 L 37 93" stroke="#FF4D1F" strokeWidth="7" strokeLinecap="round" fill="none" />
          <rect x="34" y="90" width="8" height="4.8" rx="2" fill={hoofGlow} />
        </g>

        {/* Near front leg */}
        <g className="goat-leg-front-near" style={{ transformOrigin: '77px 64px' }}>
          <path d="M 76 62 L 79 80 L 81 93" stroke="#FF6B1A" strokeWidth="7" strokeLinecap="round" fill="none" />
          <rect x="78" y="90" width="8" height="4.8" rx="2" fill={hoofGlow} />
        </g>
      </g>
    </svg>
  );
};

const FireGoatMascot: React.FC<{ paused: boolean; isPhone: boolean }> = ({ paused, isPhone }) => {
  const { t } = useTranslation();
  const splashDone = useMediaStore((s) => s.splashDone);

  const [visible, setVisible] = useState(false);
  const [x, setX] = useState(-130);
  const [hopY, setHopY] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [mode, setMode] = useState<GoatMode>('trot');
  const [trickSeq, setTrickSeq] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [bubbleText, setBubbleText] = useState<string | null>(null);
  const [sparks, setSparks] = useState<Spark[]>([]);
  const [trails, setTrails] = useState<TrailPuff[]>([]);

  const stateRef = useRef({
    visible: false,
    x: -130,
    dir: 1 as 1 | -1,
    speed: 1.55,
    mode: 'trot' as GoatMode,
    sprintUntil: 0,
    trickUntil: 0,
    leaveAt: 0,
    leaving: false,
    pauseUntil: 0,
    hovered: false,
    hopPhase: 0,
    phraseIdx: 0,
    clickCombo: 0,
    lastClickAt: 0,
    lastTrickAt: 0,
    lastTrailAt: 0,
    sparkSeq: 0,
    trailSeq: 0,
  });

  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spawnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const phrases = useMemo(
    () => [
      t.winter.goatPhrase1,
      t.winter.goatPhrase2,
      t.winter.goatPhrase3,
      t.winter.goatPhrase4,
      t.winter.goatPhrase5,
      t.winter.goatPhrase6,
    ],
    [t.winter]
  );

  const showBubble = useCallback((text: string, durationMs = 3400) => {
    setBubbleText(text);
    if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = setTimeout(() => setBubbleText(null), durationMs);
  }, []);

  const emitSparks = useCallback((count: number, festive = false) => {
    const colors = ['#FF124F', '#FF7A00', '#FFD15C', '#FFF7C2', '#38BDF8', '#F472B6'];
    const shapes: Array<Spark['shape']> = festive ? ['star', 'dot', 'heart'] : ['dot', 'star'];
    const created: Spark[] = Array.from({ length: count }, (_, i) => {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const dist = (festive ? 38 : 26) + Math.random() * (festive ? 42 : 34);
      return {
        id: ++stateRef.current.sparkSeq,
        x: 54 + (Math.random() - 0.5) * 18,
        y: 38 + (Math.random() - 0.5) * 16,
        dx: Math.cos(angle) * dist,
        dy: Math.sin(angle) * dist - (festive ? 22 : 14),
        color: colors[i % colors.length],
        size: (festive ? 7 : 5) + Math.random() * 4,
        shape: shapes[i % shapes.length],
      };
    });
    setSparks((prev) => [...prev.slice(-16), ...created]);
    setTimeout(() => {
      setSparks((prev) => prev.filter((s) => !created.some((c) => c.id === s.id)));
    }, 760);
  }, []);

  const emitTrailPuff = useCallback((goatX: number, dir: 1 | -1) => {
    const puff: TrailPuff = {
      id: ++stateRef.current.trailSeq,
      x: dir === 1 ? goatX + 20 : goatX + 76,
      y: 8 + Math.random() * 10,
      color: Math.random() > 0.45 ? '#FBBF24' : '#7DD3FC',
      size: 4 + Math.random() * 3.5,
    };
    setTrails((prev) => [...prev.slice(-10), puff]);
    setTimeout(() => {
      setTrails((prev) => prev.filter((p) => p.id !== puff.id));
    }, 520);
  }, []);

  const scheduleNextAppearance = useCallback((delayMs: number) => {
    if (spawnTimerRef.current) clearTimeout(spawnTimerRef.current);
    spawnTimerRef.current = setTimeout(() => {
      const vw = window.innerWidth || 1200;
      const startLeft = Math.random() > 0.35;
      const now = Date.now();
      stateRef.current.visible = true;
      stateRef.current.dir = startLeft ? 1 : -1;
      stateRef.current.x = startLeft ? -120 : vw + 18;
      stateRef.current.speed = 1.55;
      stateRef.current.mode = 'trot';
      stateRef.current.sprintUntil = 0;
      stateRef.current.trickUntil = 0;
      stateRef.current.leaving = false;
      stateRef.current.pauseUntil = 0;
      stateRef.current.leaveAt = now + 22000 + Math.random() * 10000;
      setDirection(stateRef.current.dir);
      setX(stateRef.current.x);
      setMode('trot');
      setVisible(true);
    }, delayMs);
  }, []);

  // Schedule periodic visits once splash is done
  useEffect(() => {
    if (!splashDone || paused) return;
    scheduleNextAppearance(4200);
    return () => {
      if (spawnTimerRef.current) clearTimeout(spawnTimerRef.current);
      if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    };
  }, [splashDone, paused, scheduleNextAppearance]);

  // Animation loop for trotting, pausing, happy petting, sprinting, tricks, and leaving
  useEffect(() => {
    if (!visible || paused) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let lastTs = performance.now();

    const step = (ts: number) => {
      const dt = Math.min(40, ts - lastTs) / 16.67;
      lastTs = ts;
      const st = stateRef.current;
      const now = Date.now();
      const vw = window.innerWidth || 1200;

      if (!st.leaving && !st.hovered && now >= st.leaveAt) {
        st.leaving = true;
        st.pauseUntil = 0;
      }

      const inTrick = now < st.trickUntil;
      const inSprint = !inTrick && now < st.sprintUntil;
      const isPetted = !inTrick && !inSprint && st.hovered && !st.leaving;

      let nextMode: GoatMode = 'trot';
      if (inTrick) nextMode = 'trick';
      else if (inSprint) nextMode = 'sprint';
      else if (isPetted) nextMode = 'happy';
      else if (prefersReducedMotion || now < st.pauseUntil) nextMode = 'idle';

      if (st.mode !== nextMode) {
        st.mode = nextMode;
        setMode(nextMode);
      }

      const movingNow = !prefersReducedMotion && (inTrick || inSprint || (!isPetted && now >= st.pauseUntil));

      if (movingNow) {
        const currentSpeed = inTrick ? 4.4 : inSprint ? 6.4 : st.leaving ? 2.5 : st.speed;
        st.x += st.dir * currentSpeed * dt;

        // Emit glowing ember & snowflake hoof trails during sprint or trick
        if ((inSprint || inTrick) && now - st.lastTrailAt > 95) {
          st.lastTrailAt = now;
          emitTrailPuff(st.x, st.dir);
        }

        if (!st.leaving) {
          const minX = 16;
          const maxX = Math.max(80, vw - 126);
          if (st.dir === 1 && st.x >= maxX) {
            st.dir = -1;
            setDirection(-1);
            if (!inSprint && !inTrick && Math.random() > 0.45) {
              st.pauseUntil = now + 1300;
            }
          } else if (st.dir === -1 && st.x <= minX) {
            st.dir = 1;
            setDirection(1);
            if (!inSprint && !inTrick && Math.random() > 0.45) {
              st.pauseUntil = now + 1300;
            }
          }
        } else if ((st.dir === 1 && st.x > vw + 140) || (st.dir === -1 && st.x < -145)) {
          st.visible = false;
          setVisible(false);
          setBubbleText(null);
          scheduleNextAppearance(42000 + Math.random() * 32000);
          return;
        }

        // Expressive gait: high festive leap for trick, energetic gallop for sprint, bouncy trot normally
        st.hopPhase += (inTrick ? 0.24 : inSprint ? 0.34 : 0.16) * dt;
        const hopHeight = inTrick
          ? Math.abs(Math.sin(st.hopPhase)) * 34
          : inSprint
            ? Math.abs(Math.sin(st.hopPhase)) * 18
            : Math.abs(Math.sin(st.hopPhase)) * 4.5;
        setHopY(hopHeight);
        setX(st.x);
      } else if (isPetted && !prefersReducedMotion) {
        // Gentle happy bounce while being petted
        st.hopPhase += 0.14 * dt;
        setHopY(Math.abs(Math.sin(st.hopPhase)) * 3);
      } else {
        setHopY(0);
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [visible, paused, scheduleNextAppearance, emitTrailPuff]);

  const triggerTrick = useCallback(() => {
    const st = stateRef.current;
    const now = Date.now();
    if (now - st.lastTrickAt < 250) return;
    st.lastTrickAt = now;
    st.leaving = false;
    st.pauseUntil = 0;
    st.trickUntil = now + 1250;
    st.sprintUntil = now + 4200;
    st.leaveAt = Math.max(st.leaveAt, now + 18000);
    st.hopPhase = Math.PI / 2;
    st.mode = 'trick';
    setMode('trick');
    setTrickSeq((n) => n + 1);
    showBubble(t.winter.goatTrickPhrase, 3600);
    emitSparks(16, true);
  }, [emitSparks, showBubble, t.winter.goatTrickPhrase]);

  const handleGoatClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    const st = stateRef.current;
    const now = Date.now();
    if (e.detail >= 2) {
      triggerTrick();
      return;
    }
    st.clickCombo = now - st.lastClickAt < 4500 ? st.clickCombo + 1 : 1;
    st.lastClickAt = now;

    if (st.clickCombo % 3 === 0) {
      triggerTrick();
      return;
    }

    if (now < st.sprintUntil) {
      st.dir = st.dir === 1 ? -1 : 1;
      setDirection(st.dir);
    }
    st.leaving = false;
    st.pauseUntil = 0;
    st.sprintUntil = now + 4400;
    st.leaveAt = Math.max(st.leaveAt, now + 15000);
    st.hopPhase = Math.PI / 2;
    st.mode = 'sprint';
    setMode('sprint');

    const phrase = phrases[st.phraseIdx % phrases.length];
    st.phraseIdx += 1;
    showBubble(phrase, 3200);
    emitSparks(10, false);
  };

  const handleGoatDoubleClick = () => {
    triggerTrick();
  };

  const handleGoatMouseEnter = () => {
    const st = stateRef.current;
    st.hovered = true;
    setIsHovered(true);
    const now = Date.now();
    if (now >= st.sprintUntil && now >= st.trickUntil) {
      st.leaveAt = Math.max(st.leaveAt, now + 8000);
      emitSparks(5, true);
      if (!bubbleText) {
        showBubble(t.winter.goatPetPhrase, 2400);
      }
    }
  };

  const handleGoatMouseLeave = () => {
    stateRef.current.hovered = false;
    setIsHovered(false);
  };

  if (!visible || paused) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const bubbleAlignClass =
    x < 120
      ? 'left-0 translate-x-0'
      : x > vw - 220
        ? 'right-0 translate-x-0'
        : 'left-1/2 -translate-x-1/2';

  return (
    <>
      {/* Glowing ember & snowflake hoof-trail puffs */}
      {trails.map((p) => (
        <span
          key={p.id}
          aria-hidden="true"
          className="winter-goat-trail fixed pointer-events-none z-20 rounded-full"
          style={{
            left: `${p.x.toFixed(1)}px`,
            bottom: isPhone ? `calc(4.75rem + ${p.y.toFixed(1)}px)` : `${(p.y + 8).toFixed(1)}px`,
            width: `${p.size}px`,
            height: `${p.size}px`,
            backgroundColor: p.color,
          }}
        />
      ))}

      <div
        className="fixed left-0 z-30 pointer-events-none select-none"
        style={{
          bottom: isPhone ? '4.75rem' : '0.45rem',
          transform: `translate3d(${x.toFixed(1)}px, ${(-hopY).toFixed(1)}px, 0)`,
          willChange: 'transform',
        }}
      >
        {/* Viewport-safe festive speech bubble */}
        {bubbleText && (
          <div
            role="status"
            aria-live="polite"
            className={`winter-goat-bubble cinema-player-surface absolute -top-11 ${bubbleAlignClass} w-max max-w-[min(88vw,310px)] text-center sm:whitespace-nowrap leading-tight px-3 py-1 rounded-full text-[11px] font-extrabold text-white shadow-elevated border border-amber-300/55 pointer-events-none`}
          >
            {bubbleText}
          </div>
        )}

        {/* Firework ember, star & heart sparks on click/pet/trick */}
        {sparks.map((s) => (
          <span
            key={s.id}
            aria-hidden="true"
            className="winter-goat-spark"
            style={
              {
                left: `${s.x}px`,
                top: `${s.y}px`,
                width: s.shape === 'dot' ? `${s.size}px` : 'auto',
                height: s.shape === 'dot' ? `${s.size}px` : 'auto',
                backgroundColor: s.shape === 'dot' ? s.color : 'transparent',
                color: s.color,
                fontSize: s.shape === 'dot' ? undefined : `${Math.round(s.size + 4)}px`,
                lineHeight: 1,
                '--spark-dx': `${s.dx.toFixed(1)}px`,
                '--spark-dy': `${s.dy.toFixed(1)}px`,
              } as React.CSSProperties
            }
          >
            {s.shape === 'star' ? '✦' : s.shape === 'heart' ? '♥' : null}
          </span>
        ))}

        {/* Interactive Fire Goat 2027 character */}
        <button
          type="button"
          onClick={handleGoatClick}
          onDoubleClick={handleGoatDoubleClick}
          onMouseEnter={handleGoatMouseEnter}
          onMouseLeave={handleGoatMouseLeave}
          title={t.winter.goatTooltip}
          aria-label={t.winter.goatAriaLabel}
          className="winter-goat-btn pointer-events-auto cursor-pointer bg-transparent border-0 p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-gold rounded-2xl"
          style={{
            transform: `scaleX(${direction})`,
          }}
        >
          <FireGoatSvg mode={mode} isHovered={isHovered} trickSeq={trickSeq} />
        </button>
      </div>
    </>
  );
};

const NewYearWishToast: React.FC<{ paused: boolean; isPhone: boolean }> = ({ paused, isPhone }) => {
  const { t } = useTranslation();
  const splashDone = useMediaStore((s) => s.splashDone);
  const wishes = t.winter.wishes || [];

  const [wishIdx, setWishIdx] = useState(() => getSessionNewYearWishIndex(wishes.length));
  const [visible, setVisible] = useState(false);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (!splashDone || paused || launchWishDismissedThisSession || wishes.length === 0) return;
    const showTimer = setTimeout(() => setVisible(true), 350);
    return () => clearTimeout(showTimer);
  }, [splashDone, paused, wishes.length]);

  useEffect(() => {
    if (!visible || hovered) return;
    const hideTimer = setTimeout(() => {
      launchWishDismissedThisSession = true;
      setVisible(false);
    }, 9500);
    return () => clearTimeout(hideTimer);
  }, [visible, hovered, wishIdx]);

  if (!visible || paused || wishes.length === 0) return null;

  const currentWish = wishes[wishIdx % wishes.length] || wishes[0];

  const handleClose = () => {
    launchWishDismissedThisSession = true;
    setVisible(false);
  };

  const handleNextWish = () => {
    setWishIdx((prev) => pickNextRandomWishIndex(wishes.length, prev));
  };

  return (
    <aside
      role="status"
      aria-live="polite"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="winter-wish-toast cinema-player-surface toast-enter fixed right-4 z-40 w-[min(92vw,360px)] rounded-2xl p-3.5 border border-amber-300/35 shadow-[0_18px_42px_rgba(2,10,24,0.78)]"
      style={{
        bottom: isPhone ? '5.75rem' : '6.25rem',
      }}
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className="mt-0.5 w-8 h-8 rounded-xl bg-gradient-to-br from-sky-400/25 to-amber-400/30 border border-amber-200/40 flex items-center justify-center text-amber-300 flex-shrink-0"
        >
          <Sparkles className="w-4 h-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-[11px] font-display font-black uppercase tracking-[0.12em] text-amber-200">
              {t.winter.wishTitle}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleNextWish}
                title={t.winter.wishNext}
                aria-label={t.winter.wishNext}
                className="w-6 h-6 rounded-full bg-sky-400/15 hover:bg-sky-400/25 border border-sky-200/25 text-sky-100 flex items-center justify-center cursor-pointer active:scale-95"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleClose}
                title={t.winter.wishClose}
                aria-label={t.winter.wishClose}
                className="w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 text-sky-100 flex items-center justify-center cursor-pointer active:scale-95"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
          <p className="text-xs font-medium text-sky-50/95 leading-relaxed">
            {currentWish}
          </p>
        </div>
      </div>
    </aside>
  );
};

const FrostCornerOrnaments: React.FC = () => (
  <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-20 overflow-hidden select-none">
    <svg
      viewBox="0 0 180 180"
      className="absolute bottom-0 left-0 w-36 h-36 opacity-25 text-sky-200"
      fill="none"
    >
      <path d="M0 180 L0 110 C28 118 52 136 68 180 Z" fill="url(#frostCornerL)" />
      <path d="M16 164 L44 136 M22 142 L38 158 M30 150 L30 124 M30 150 L56 150" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.7" />
      <circle cx="30" cy="150" r="3" fill="currentColor" opacity="0.8" />
      <defs>
        <radialGradient id="frostCornerL" cx="0%" cy="100%" r="100%">
          <stop offset="0%" stopColor="#BAE6FD" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
    <svg
      viewBox="0 0 180 180"
      className="absolute bottom-0 right-0 w-36 h-36 opacity-25 text-sky-200"
      fill="none"
    >
      <path d="M180 180 L180 110 C152 118 128 136 112 180 Z" fill="url(#frostCornerR)" />
      <path d="M164 164 L136 136 M158 142 L142 158 M150 150 L150 124 M150 150 L124 150" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.7" />
      <circle cx="150" cy="150" r="3" fill="currentColor" opacity="0.8" />
      <defs>
        <radialGradient id="frostCornerR" cx="100%" cy="100%" r="100%">
          <stop offset="0%" stopColor="#BAE6FD" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  </div>
);

export const WinterThemeOverlay: React.FC<WinterThemeOverlayProps> = ({
  active,
  showSnow = true,
  isDesktop,
  isPhone,
}) => {
  const isPlayerOpen = usePlayerStore((s) => s.isOpen);
  const isTrailerOpen = usePlayerStore((s) => s.isTrailerOpen);
  const isVideoActive = isPlayerOpen || isTrailerOpen;

  if (!active || isVideoActive) return null;

  return (
    <>
      {!isPhone && <FrostCornerOrnaments />}
      {showSnow && <SnowfallCanvas paused={isVideoActive} />}
      <WinterGarland isDesktop={isDesktop} />
      <FireGoatMascot paused={isVideoActive} isPhone={isPhone} />
      <NewYearWishToast paused={isVideoActive} isPhone={isPhone} />
    </>
  );
};
