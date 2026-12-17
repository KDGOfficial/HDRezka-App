import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { usePlayerStore } from '../stores/usePlayerStore';
import { useMediaStore } from '../stores/useMediaStore';
import { useTranslation } from '../i18n';

interface WinterThemeOverlayProps {
  active: boolean;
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
}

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

const FireGoatSvg: React.FC<{ isSprinting: boolean; isMoving: boolean }> = ({ isSprinting, isMoving }) => {
  const animClass = isSprinting
    ? 'winter-goat-sprint'
    : isMoving
      ? 'winter-goat-trot'
      : 'winter-goat-idle';

  return (
    <svg
      viewBox="0 0 128 98"
      className={`w-[88px] h-[68px] sm:w-[106px] sm:h-[82px] block overflow-visible ${animClass}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="goatBodyGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FF9E1B" />
          <stop offset="48%" stopColor="#FF4D1F" />
          <stop offset="100%" stopColor="#C8103E" />
        </linearGradient>
        <linearGradient id="goatFlameGrad" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#FF124F" />
          <stop offset="52%" stopColor="#FF7A00" />
          <stop offset="100%" stopColor="#FFF08A" />
        </linearGradient>
        <linearGradient id="goatHornGrad" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#FF6A00" />
          <stop offset="60%" stopColor="#FFD15C" />
          <stop offset="100%" stopColor="#FFF7C2" />
        </linearGradient>
        <linearGradient id="goatScarfGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
      </defs>

      {/* Soft ground shadow */}
      <ellipse cx="64" cy="91" rx="34" ry="5" fill="rgba(0, 0, 0, 0.38)" />

      {/* Fiery tail wisps */}
      <g className="goat-tail" style={{ transformOrigin: '26px 46px' }}>
        <path
          d="M 27 46 C 14 42, 8 30, 14 21 C 17 28, 22 28, 20 20 C 27 25, 29 36, 30 45 Z"
          fill="url(#goatFlameGrad)"
        />
        <path
          d="M 24 44 C 17 40, 14 33, 18 27 C 21 32, 24 36, 26 43 Z"
          fill="#FFF3A1"
          opacity="0.85"
        />
      </g>

      {/* Far back leg */}
      <g className="goat-leg-back-far" style={{ transformOrigin: '38px 62px' }}>
        <path d="M 35 60 L 31 78 L 28 87" stroke="#A60F35" strokeWidth="6.5" strokeLinecap="round" fill="none" />
        <rect x="24" y="84" width="7.5" height="4.5" rx="2" fill="#2A1218" />
      </g>

      {/* Far front leg */}
      <g className="goat-leg-front-far" style={{ transformOrigin: '78px 60px' }}>
        <path d="M 77 58 L 80 76 L 84 87" stroke="#A60F35" strokeWidth="6.5" strokeLinecap="round" fill="none" />
        <rect x="81" y="84" width="7.5" height="4.5" rx="2" fill="#2A1218" />
      </g>

      {/* Main body */}
      <g className="goat-body" style={{ transformOrigin: '60px 56px' }}>
        {/* Fiery mane along back & neck */}
        <path
          d="M 32 45 C 40 34, 52 38, 60 36 C 67 34, 74 26, 82 28 C 79 36, 85 40, 82 48 L 34 52 Z"
          fill="url(#goatFlameGrad)"
        />
        {/* Torso */}
        <path
          d="M 28 52 C 28 40, 42 36, 62 37 C 76 38, 86 43, 86 55 C 86 65, 76 69, 60 69 C 40 69, 28 64, 28 52 Z"
          fill="url(#goatBodyGrad)"
        />
        {/* Glowing ember chest/belly highlight */}
        <path
          d="M 40 61 C 50 65, 68 65, 78 58 C 74 66, 56 68, 40 61 Z"
          fill="#FFD15C"
          opacity="0.55"
        />

        {/* Cozy winter scarf with fluttering end */}
        <path
          d="M 74 42 C 80 46, 87 46, 91 42 L 89 49 C 83 52, 76 51, 72 47 Z"
          fill="url(#goatScarfGrad)"
        />
        <path
          d="M 76 47 C 70 53, 66 57, 62 56 C 66 51, 70 48, 74 45 Z"
          fill="#7DD3FC"
        />
        {/* Golden 2027 bell */}
        <circle cx="85" cy="50" r="3.4" fill="#FFD15C" stroke="#B45309" strokeWidth="0.9" />
        <circle cx="84.3" cy="49.2" r="1" fill="#FFFBEB" />

        {/* Neck & Head */}
        <g className="goat-head" style={{ transformOrigin: '86px 42px' }}>
          {/* Sweeping back horn */}
          <path
            d="M 88 26 C 84 14, 72 8, 62 12 C 70 15, 78 19, 82 28 Z"
            fill="#FF7A00"
          />
          {/* Main glowing fiery horn */}
          <path
            d="M 92 25 C 89 10, 74 3, 60 7 C 72 10, 81 16, 86 27 Z"
            fill="url(#goatHornGrad)"
          />
          {/* Flame tip on horn */}
          <path
            d="M 60 7 C 55 4, 54 1, 59 2 C 62 2, 64 5, 62 8 Z"
            fill="#FFF08A"
          />

          {/* Perky ear */}
          <path d="M 83 31 C 75 28, 72 33, 77 37 C 81 38, 84 36, 85 33 Z" fill="#E11D48" />
          <path d="M 82 32 C 78 31, 76 33, 79 35 Z" fill="#FDBA74" />

          {/* Head shape */}
          <path
            d="M 82 34 C 84 25, 95 23, 104 28 C 111 32, 117 37, 116 42 C 115 47, 108 49, 100 48 C 92 48, 82 44, 82 34 Z"
            fill="url(#goatBodyGrad)"
          />
          {/* Forehead flame tuft */}
          <path
            d="M 90 25 C 94 19, 101 20, 102 26 C 98 25, 94 26, 90 25 Z"
            fill="#FFF08A"
          />
          {/* Fiery goatee beard */}
          <path
            d="M 103 47 C 107 53, 105 58, 100 60 C 101 55, 99 52, 96 48 Z"
            fill="url(#goatFlameGrad)"
          />
          {/* Expressive eye */}
          <circle cx="99" cy="34" r="3.4" fill="#1C0A10" />
          <circle cx="100.2" cy="32.9" r="1.2" fill="#FFFBEB" />
          {/* Cute nose & smile */}
          <ellipse cx="114.2" cy="39.5" rx="2.1" ry="1.6" fill="#2A0F17" />
          <path d="M 108 44 Q 111 45.5 113.5 43.5" stroke="#2A0F17" strokeWidth="1.2" strokeLinecap="round" fill="none" />
        </g>
      </g>

      {/* Near back leg */}
      <g className="goat-leg-back-near" style={{ transformOrigin: '42px 62px' }}>
        <path d="M 41 60 L 38 77 L 36 88" stroke="#FF4D1F" strokeWidth="7" strokeLinecap="round" fill="none" />
        <rect x="33" y="85" width="8" height="4.8" rx="2" fill="#2A1218" />
      </g>

      {/* Near front leg */}
      <g className="goat-leg-front-near" style={{ transformOrigin: '76px 60px' }}>
        <path d="M 75 58 L 78 76 L 80 88" stroke="#FF6B1A" strokeWidth="7" strokeLinecap="round" fill="none" />
        <rect x="77" y="85" width="8" height="4.8" rx="2" fill="#2A1218" />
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
  const [isSprinting, setIsSprinting] = useState(false);
  const [isMoving, setIsMoving] = useState(true);
  const [bubbleText, setBubbleText] = useState<string | null>(null);
  const [sparks, setSparks] = useState<Spark[]>([]);

  const stateRef = useRef({
    visible: false,
    x: -130,
    dir: 1 as 1 | -1,
    speed: 1.5,
    sprinting: false,
    sprintUntil: 0,
    leaveAt: 0,
    leaving: false,
    pauseUntil: 0,
    hopPhase: 0,
    phraseIdx: 0,
    sparkSeq: 0,
  });

  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spawnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const phrases = useMemo(
    () => [
      t.winter.goatPhrase1,
      t.winter.goatPhrase2,
      t.winter.goatPhrase3,
      t.winter.goatPhrase4,
    ],
    [t.winter]
  );

  const emitSparks = useCallback((count: number) => {
    const colors = ['#FF124F', '#FF7A00', '#FFD15C', '#FFF7C2', '#7DD3FC'];
    const created: Spark[] = Array.from({ length: count }, (_, i) => {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const dist = 26 + Math.random() * 34;
      return {
        id: ++stateRef.current.sparkSeq,
        x: 52 + (Math.random() - 0.5) * 18,
        y: 38 + (Math.random() - 0.5) * 16,
        dx: Math.cos(angle) * dist,
        dy: Math.sin(angle) * dist - 14,
        color: colors[i % colors.length],
        size: 5 + Math.random() * 4,
      };
    });
    setSparks(created);
    setTimeout(() => {
      setSparks((prev) => prev.filter((s) => !created.some((c) => c.id === s.id)));
    }, 680);
  }, []);

  const scheduleNextAppearance = useCallback((delayMs: number) => {
    if (spawnTimerRef.current) clearTimeout(spawnTimerRef.current);
    spawnTimerRef.current = setTimeout(() => {
      const vw = window.innerWidth || 1200;
      const startLeft = Math.random() > 0.35;
      const now = Date.now();
      stateRef.current.visible = true;
      stateRef.current.dir = startLeft ? 1 : -1;
      stateRef.current.x = startLeft ? -115 : vw + 15;
      stateRef.current.speed = 1.55;
      stateRef.current.sprinting = false;
      stateRef.current.sprintUntil = 0;
      stateRef.current.leaving = false;
      stateRef.current.pauseUntil = 0;
      stateRef.current.leaveAt = now + 18000 + Math.random() * 8000;
      setDirection(stateRef.current.dir);
      setX(stateRef.current.x);
      setIsSprinting(false);
      setIsMoving(true);
      setVisible(true);
    }, delayMs);
  }, []);

  // Schedule periodic visits once splash is done
  useEffect(() => {
    if (!splashDone || paused) return;
    // Initial appearance soon after boot so user can greet the 2027 Fire Goat
    scheduleNextAppearance(4500);
    return () => {
      if (spawnTimerRef.current) clearTimeout(spawnTimerRef.current);
      if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    };
  }, [splashDone, paused, scheduleNextAppearance]);

  // Animation loop for trotting, pausing, sprinting, and leaving
  useEffect(() => {
    if (!visible || paused) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let lastTs = performance.now();

    const step = (ts: number) => {
      const dt = Math.min(40, ts - lastTs) / 16.67; // normalize to ~60fps
      lastTs = ts;
      const st = stateRef.current;
      const now = Date.now();
      const vw = window.innerWidth || 1200;

      if (!st.leaving && now >= st.leaveAt) {
        st.leaving = true;
        st.pauseUntil = 0;
      }

      if (st.sprinting && now >= st.sprintUntil) {
        st.sprinting = false;
        st.speed = 1.65;
        setIsSprinting(false);
      }

      const movingNow = !prefersReducedMotion && now >= st.pauseUntil;
      setIsMoving(movingNow);

      if (movingNow) {
        const currentSpeed = st.sprinting ? 6.2 : st.leaving ? 2.4 : st.speed;
        st.x += st.dir * currentSpeed * dt;

        // Bounce inside viewport while visiting; allow exiting when leaving
        if (!st.leaving) {
          const minX = 16;
          const maxX = Math.max(80, vw - 120);
          if (st.dir === 1 && st.x >= maxX) {
            st.dir = -1;
            setDirection(-1);
            if (!st.sprinting && Math.random() > 0.5) {
              st.pauseUntil = now + 1200;
            }
          } else if (st.dir === -1 && st.x <= minX) {
            st.dir = 1;
            setDirection(1);
            if (!st.sprinting && Math.random() > 0.5) {
              st.pauseUntil = now + 1200;
            }
          }
        } else {
          if ((st.dir === 1 && st.x > vw + 130) || (st.dir === -1 && st.x < -140)) {
            st.visible = false;
            setVisible(false);
            setBubbleText(null);
            // Reappear again after 45–80 seconds
            scheduleNextAppearance(45000 + Math.random() * 35000);
            return;
          }
        }

        // Subtle bouncy gait (higher leap when sprinting)
        st.hopPhase += (st.sprinting ? 0.34 : 0.16) * dt;
        const hopHeight = st.sprinting ? Math.abs(Math.sin(st.hopPhase)) * 18 : Math.abs(Math.sin(st.hopPhase)) * 4;
        setHopY(hopHeight);
        setX(st.x);
      } else {
        setHopY(0);
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [visible, paused, scheduleNextAppearance]);

  const handleGoatClick = () => {
    const st = stateRef.current;
    const now = Date.now();
    // Flip direction if already sprinting for playful zig-zag running!
    if (st.sprinting) {
      st.dir = st.dir === 1 ? -1 : 1;
      setDirection(st.dir);
    }
    st.sprinting = true;
    st.leaving = false;
    st.pauseUntil = 0;
    st.sprintUntil = now + 4500;
    st.leaveAt = Math.max(st.leaveAt, now + 14000);
    st.hopPhase = Math.PI / 2; // immediate joyful jump
    setIsSprinting(true);
    setIsMoving(true);

    const phrase = phrases[st.phraseIdx % phrases.length];
    st.phraseIdx += 1;
    setBubbleText(phrase);
    if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = setTimeout(() => setBubbleText(null), 3200);

    emitSparks(10);
  };

  if (!visible || paused) return null;

  return (
    <div
      className="fixed left-0 z-30 pointer-events-none select-none"
      style={{
        bottom: isPhone ? '4.75rem' : '0.45rem',
        transform: `translate3d(${x.toFixed(1)}px, ${(-hopY).toFixed(1)}px, 0)`,
        willChange: 'transform',
      }}
    >
      {/* Festive speech bubble when clicked */}
      {bubbleText && (
        <div
          role="status"
          aria-live="polite"
          className="winter-goat-bubble absolute -top-11 left-1/2 -translate-x-1/2 whitespace-nowrap px-3 py-1 rounded-full text-[11px] font-extrabold text-white shadow-elevated border border-brand-gold/50 pointer-events-none"
        >
          {bubbleText}
        </div>
      )}

      {/* Firework ember & snow sparks on click */}
      {sparks.map((s) => (
        <span
          key={s.id}
          aria-hidden="true"
          className="winter-goat-spark"
          style={
            {
              left: `${s.x}px`,
              top: `${s.y}px`,
              width: `${s.size}px`,
              height: `${s.size}px`,
              backgroundColor: s.color,
              '--spark-dx': `${s.dx.toFixed(1)}px`,
              '--spark-dy': `${s.dy.toFixed(1)}px`,
            } as React.CSSProperties
          }
        />
      ))}

      {/* Clickable Fire Goat 2027 character */}
      <button
        type="button"
        onClick={handleGoatClick}
        title={t.winter.goatTooltip}
        aria-label={t.winter.goatAriaLabel}
        className="winter-goat-btn pointer-events-auto cursor-pointer bg-transparent border-0 p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-gold rounded-2xl"
        style={{
          transform: `scaleX(${direction})`,
        }}
      >
        <FireGoatSvg isSprinting={isSprinting} isMoving={isMoving} />
      </button>
    </div>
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
  isDesktop,
  isPhone,
}) => {
  const isPlayerOpen = usePlayerStore((s) => s.isOpen);

  if (!active || isPlayerOpen) return null;

  return (
    <>
      {!isPhone && <FrostCornerOrnaments />}
      <SnowfallCanvas paused={isPlayerOpen} />
      <WinterGarland isDesktop={isDesktop} />
      <FireGoatMascot paused={isPlayerOpen} isPhone={isPhone} />
    </>
  );
};
