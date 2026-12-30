import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import confetti from "canvas-confetti";
import { AnimatePresence, motion } from "motion/react";
import {
  Award,
  Crown,
  Flame,
  IndianRupee,
  PartyPopper,
  Sparkles,
  Star,
  TrendingUp,
  Trophy,
  X,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { apiGet } from "../lib/api";

export const OPEN_TOP_PERFORMER_EVENT = "waqt:open-top-performer";
const SHOW_ON_LOGIN_KEY = "waqt.topPerformer.showOnLogin";

type PerformerSnapshot = {
  rank: number;
  name: string;
  avatar: string;
  disbursedLoans: number;
  disbursedAmount: number;
  creditSubmissions: number;
  periodLabel: string;
};

const DEFAULT_WINNER: PerformerSnapshot = {
  rank: 1,
  name: "Bharti Gautam",
  avatar: "/top-performer-bharti.jpg",
  disbursedLoans: 87,
  disbursedAmount: 1090000,
  creditSubmissions: 104,
  periodLabel: "Last 30 Days",
};

function formatInr(amount: number) {
  return `₹${Math.round(Number(amount || 0)).toLocaleString("en-IN")}`;
}

function fireGrandCelebration() {
  if (typeof window === "undefined") return;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return;
  }

  const goldPalette = ["#ffd700", "#fbbf24", "#f59e0b", "#fef08a", "#ffffff", "#f97316"];
  const festivePalette = ["#ffd700", "#fbbf24", "#10b981", "#38bdf8", "#f43f5e", "#ffffff"];

  // Big central gold star burst
  confetti({
    particleCount: 110,
    spread: 90,
    startVelocity: 52,
    origin: { x: 0.5, y: 0.48 },
    colors: festivePalette,
    zIndex: 10050,
    scalar: 1.15,
  });

  // Twin side stage cannons
  window.setTimeout(() => {
    confetti({
      particleCount: 70,
      angle: 58,
      spread: 65,
      startVelocity: 58,
      origin: { x: 0.04, y: 0.78 },
      colors: goldPalette,
      zIndex: 10050,
      scalar: 1.1,
    });
    confetti({
      particleCount: 70,
      angle: 122,
      spread: 65,
      startVelocity: 58,
      origin: { x: 0.96, y: 0.78 },
      colors: goldPalette,
      zIndex: 10050,
      scalar: 1.1,
    });
  }, 200);

  // Golden star shower from above
  window.setTimeout(() => {
    confetti({
      particleCount: 55,
      spread: 130,
      startVelocity: 30,
      gravity: 0.65,
      ticks: 240,
      shapes: ["star", "circle"],
      origin: { x: 0.5, y: 0.1 },
      colors: goldPalette,
      zIndex: 10050,
      scalar: 1.25,
    });
  }, 480);

  // Encore sparkle pop
  window.setTimeout(() => {
    confetti({
      particleCount: 45,
      angle: 70,
      spread: 50,
      origin: { x: 0.18, y: 0.62 },
      colors: festivePalette,
      zIndex: 10050,
    });
    confetti({
      particleCount: 45,
      angle: 110,
      spread: 50,
      origin: { x: 0.82, y: 0.62 },
      colors: festivePalette,
      zIndex: 10050,
    });
  }, 820);
}

function ChampionshipShield({ className = "h-16 w-14" }: { className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const outerId = `shieldGoldOuter-${uid}`;
  const obsidianId = `shieldObsidian-${uid}`;
  const innerGoldId = `shieldInnerGold-${uid}`;
  const shineId = `shieldShine-${uid}`;
  return (
    <svg
      viewBox="0 0 120 140"
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={outerId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fff7c2" />
          <stop offset="28%" stopColor="#fbbf24" />
          <stop offset="55%" stopColor="#f59e0b" />
          <stop offset="82%" stopColor="#b45309" />
          <stop offset="100%" stopColor="#fde68a" />
        </linearGradient>
        <linearGradient id={obsidianId} x1="15%" y1="0%" x2="85%" y2="100%">
          <stop offset="0%" stopColor="#2e2008" />
          <stop offset="45%" stopColor="#14111b" />
          <stop offset="100%" stopColor="#09080f" />
        </linearGradient>
        <linearGradient id={innerGoldId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="50%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#fde047" />
        </linearGradient>
        <linearGradient id={shineId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.55" />
          <stop offset="45%" stopColor="#ffffff" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Outer beveled gold shield body */}
      <path
        d="M60 6 L108 24 C108 72 95 106 60 134 C25 106 12 72 12 24 Z"
        fill={`url(#${outerId})`}
        stroke="#fef9c3"
        strokeWidth="2"
      />
      {/* Inner recessed obsidian crest */}
      <path
        d="M60 15 L99 30 C99 70 88 99 60 123 C32 99 21 70 21 30 Z"
        fill={`url(#${obsidianId})`}
        stroke="#f59e0b"
        strokeWidth="1.5"
        strokeOpacity="0.85"
      />
      {/* Subtle diagonal glass reflection */}
      <path
        d="M60 15 L99 30 C99 48 96 63 90 77 L30 34 C38 24 49 18 60 15 Z"
        fill={`url(#${shineId})`}
      />
      {/* Top crest star */}
      <path
        d="M60 27 L63.2 35.2 L72 35.6 L65 41 L67.4 49.4 L60 44.5 L52.6 49.4 L55 41 L48 35.6 L56.8 35.2 Z"
        fill={`url(#${innerGoldId})`}
      />
      {/* Bold #1 Rank text */}
      <text
        x="60"
        y="83"
        textAnchor="middle"
        fontFamily="system-ui, -apple-system, sans-serif"
        fontWeight="900"
        fontSize="36"
        letterSpacing="-1"
        fill={`url(#${innerGoldId})`}
      >
        #1
      </text>
      {/* Laurel bottom arc */}
      <path
        d="M39 95 C46 105 53 110 60 112 C67 110 74 105 81 95"
        stroke={`url(#${innerGoldId})`}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeDasharray="4 3"
      />
      {/* Micro "TOP" label */}
      <text
        x="60"
        y="102"
        textAnchor="middle"
        fontFamily="system-ui, -apple-system, sans-serif"
        fontWeight="900"
        fontSize="9"
        letterSpacing="2.2"
        fill="#fef08a"
      >
        TOP
      </text>
    </svg>
  );
}

// Deterministic rising golden bokeh particles for smooth GPU animation
const BOKEH_PARTICLES = Array.from({ length: 18 }, (_, i) => ({
  id: i,
  left: `${(i * 5.7 + 3) % 94}%`,
  size: 4 + (i % 4) * 3,
  duration: 4.5 + (i % 5) * 1.1,
  delay: (i * 0.37) % 3.5,
  opacity: 0.25 + (i % 3) * 0.18,
}));

export function TopPerformerCelebration({ previewMode = false }: { previewMode?: boolean } = {}) {
  const { isAuthenticated, user, activeRole } = useAuth();
  const effectiveRole = String(activeRole || user?.role || "").trim().toLowerCase();
  const isTelecallerUser = isAuthenticated && effectiveRole === "telecaller";
  const enabled = isTelecallerUser || (import.meta.env.DEV && previewMode);
  const [isOpen, setIsOpen] = useState(Boolean(import.meta.env.DEV && previewMode));
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [winner, setWinner] = useState<PerformerSnapshot>(DEFAULT_WINNER);
  const [burstTick, setBurstTick] = useState(0);
  const autoOpenedRef = useRef(false);

  // Keep live metrics synced if backend is reachable (always keeping #1 champion only)
  useEffect(() => {
    if (!isTelecallerUser || previewMode || hasLoadedOnce) return;
    let active = true;
    setHasLoadedOnce(true);

    apiGet<any>("/performance/telecallers?period=last30days")
      .then((res) => {
        if (!active || !res || !Array.isArray(res.telecallers)) return;
        const bhartiRow = res.telecallers.find((row: any) =>
          String(row?.actor || "").toLowerCase().includes("bharti"),
        );
        if (!bhartiRow || Number(bhartiRow.disbursedLoans || 0) <= 0) return;

        setWinner({
          rank: 1,
          name: "Bharti Gautam",
          avatar: "/top-performer-bharti.jpg",
          disbursedLoans: Number(bhartiRow.disbursedLoans || 0),
          disbursedAmount: Number(bhartiRow.disbursedPrincipalAmount || 0),
          creditSubmissions: Number(bhartiRow.convertedLeads || 0),
          periodLabel: "Last 30 Days",
        });
      })
      .catch(() => {
        // Keep exact default showcase stats
      });

    return () => {
      active = false;
    };
  }, [isTelecallerUser, previewMode, hasLoadedOnce]);

  // Auto-open ONLY on a fresh telecaller login (NOT on page refresh)
  useEffect(() => {
    if (!enabled) {
      setIsOpen(false);
      autoOpenedRef.current = false;
      return;
    }

    if (previewMode) {
      if (autoOpenedRef.current) return;
      autoOpenedRef.current = true;
      const timer = window.setTimeout(() => {
        setIsOpen(true);
        setBurstTick((t) => t + 1);
        fireGrandCelebration();
      }, 120);
      return () => window.clearTimeout(timer);
    }

    if (sessionStorage.getItem(SHOW_ON_LOGIN_KEY) !== "1") {
      return;
    }

    const timer = window.setTimeout(() => {
      // Consume the one-shot login flag only when actually opening (StrictMode-safe)
      if (sessionStorage.getItem(SHOW_ON_LOGIN_KEY) !== "1") return;
      sessionStorage.removeItem(SHOW_ON_LOGIN_KEY);
      setIsOpen(true);
      setBurstTick((t) => t + 1);
      fireGrandCelebration();
    }, 600);
    return () => window.clearTimeout(timer);
  }, [enabled, previewMode]);

  // Custom event trigger (e.g. from Team page Celebrate button)
  useEffect(() => {
    const handleOpen = () => {
      if (!enabled) return;
      setIsOpen(true);
      setBurstTick((t) => t + 1);
      window.setTimeout(fireGrandCelebration, 100);
    };
    window.addEventListener(OPEN_TOP_PERFORMER_EVENT, handleOpen);
    return () => window.removeEventListener(OPEN_TOP_PERFORMER_EVENT, handleOpen);
  }, [enabled]);

  const handleClose = useCallback(() => {
    if (!previewMode) sessionStorage.removeItem(SHOW_ON_LOGIN_KEY);
    setIsOpen(false);
  }, [previewMode]);

  const handleCelebrateAgain = useCallback(() => {
    setBurstTick((t) => t + 1);
    fireGrandCelebration();
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, handleClose]);

  const formattedVolume = useMemo(() => formatInr(winner.disbursedAmount), [winner.disbursedAmount]);

  if (!enabled) return null;

  return (
    <>
      {/* Sleek dark-gold floating badge to reopen the celebration anytime */}
      <AnimatePresence>
        {!isOpen && (
          <motion.button
            key="top-performer-fab"
            type="button"
            initial={{ opacity: 0, y: 24, scale: 0.88 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.9 }}
            whileHover={{ scale: 1.06, y: -3 }}
            whileTap={{ scale: 0.97 }}
            onClick={() => {
              setIsOpen(true);
              setBurstTick((t) => t + 1);
              window.setTimeout(fireGrandCelebration, 100);
            }}
            className="fixed bottom-5 right-5 z-40 group flex items-center gap-3 rounded-full bg-gradient-to-r from-[#1a1306] via-[#2b1e08] to-[#1a1306] p-1.5 pr-4 text-amber-100 border border-amber-400/60 shadow-[0_14px_38px_rgba(245,158,11,0.45),0_0_0_1px_rgba(253,224,71,0.2)] cursor-pointer"
            title="Show #1 Top Performer Celebration"
          >
            <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-amber-300 via-yellow-500 to-orange-500 p-[2px] shrink-0">
              <img
                src={winner.avatar}
                alt={winner.name}
                className="h-full w-full rounded-full object-cover object-top"
              />
            </span>
            <span className="flex flex-col items-start leading-tight">
              <span className="flex items-center gap-1 text-[10px] font-black uppercase tracking-[0.16em] text-amber-300">
                <Crown className="h-3 w-3 fill-amber-300" />
                #1 Champion
              </span>
              <span className="text-xs font-extrabold text-white">{winner.name}</span>
            </span>
            <PartyPopper className="h-4 w-4 text-amber-300 group-hover:rotate-12 transition-transform" />
          </motion.button>
        )}
      </AnimatePresence>

      {/* Grand Cinematic Award Stage Modal */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="top-performer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            onClick={handleClose}
            className="fixed inset-0 z-[9999] flex items-center justify-center bg-[#06060b]/85 backdrop-blur-lg p-3 sm:p-6 overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-labelledby="top-performer-title"
          >
            {/* Outer Ambient Golden Aura Behind Card */}
            <div className="pointer-events-none fixed inset-0 overflow-hidden">
              <div className="absolute left-1/2 top-1/2 h-[640px] w-[640px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-500/20 blur-[120px]" />
              <div className="absolute left-1/4 top-1/3 h-[340px] w-[340px] rounded-full bg-yellow-400/12 blur-[100px]" />
              <div className="absolute right-1/4 bottom-1/4 h-[340px] w-[340px] rounded-full bg-orange-500/15 blur-[100px]" />
            </div>

            <motion.div
              key="top-performer-stage"
              initial={{ opacity: 0, scale: 0.82, y: 36 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              transition={{ type: "spring", stiffness: 220, damping: 20 }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-[820px] rounded-[32px] p-[2px] bg-gradient-to-br from-amber-300/80 via-yellow-500/35 to-orange-500/80 shadow-[0_40px_120px_-10px_rgba(245,158,11,0.5),0_20px_50px_rgba(0,0,0,0.85)]"
            >
              {/* Inner Obsidian Award Stage */}
              <div className="relative overflow-hidden rounded-[30px] bg-[radial-gradient(ellipse_at_top_left,#2a1d06_0%,#11101a_48%,#07070c_100%)] text-white">
                {/* Rotating Sunburst Light Rays */}
                <motion.div
                  animate={{ rotate: 360 }}
                  transition={{ duration: 48, repeat: Infinity, ease: "linear" }}
                  className="pointer-events-none absolute -left-32 -top-32 h-[640px] w-[640px] opacity-[0.13]"
                  style={{
                    background:
                      "repeating-conic-gradient(from 0deg, #fbbf24 0deg 8deg, transparent 8deg 24deg)",
                    maskImage: "radial-gradient(circle, black 10%, transparent 65%)",
                    WebkitMaskImage: "radial-gradient(circle, black 10%, transparent 65%)",
                  }}
                />

                {/* Rising Golden Bokeh Dust */}
                {BOKEH_PARTICLES.map((p) => (
                  <motion.span
                    key={p.id}
                    initial={{ y: 420, opacity: 0 }}
                    animate={{ y: -40, opacity: [0, p.opacity, p.opacity, 0] }}
                    transition={{
                      duration: p.duration,
                      repeat: Infinity,
                      delay: p.delay,
                      ease: "linear",
                    }}
                    className="pointer-events-none absolute rounded-full bg-amber-300 blur-[1px]"
                    style={{
                      left: p.left,
                      width: p.size,
                      height: p.size,
                    }}
                  />
                ))}

                {/* Giant Subtle "01" Background Watermark */}
                <span className="pointer-events-none absolute right-6 top-2 select-none text-[140px] sm:text-[185px] font-black leading-none tracking-tighter text-transparent bg-clip-text bg-gradient-to-b from-amber-300/[0.08] to-transparent">
                  #1
                </span>

                {/* Close Button */}
                <button
                  type="button"
                  onClick={handleClose}
                  aria-label="Close celebration popup"
                  className="absolute right-4 top-4 z-30 flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/5 text-white/75 backdrop-blur hover:bg-amber-400/20 hover:border-amber-300/50 hover:text-amber-200 transition cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>

                {/* 2-Column Cinematic Layout */}
                <div className="relative z-10 grid grid-cols-1 md:grid-cols-12 items-center gap-6 md:gap-8 p-6 sm:p-9 md:p-10">
                  {/* LEFT: Royal Spotlight Portrait Stage */}
                  <div className="md:col-span-5 flex flex-col items-center justify-center pt-3 md:pt-0">
                    {/* Floating 3D-Style Golden Crown */}
                    <motion.div
                      key={`crown-${burstTick}`}
                      initial={{ y: -26, scale: 0.65, rotate: -14 }}
                      animate={{
                        y: [0, -6, 0],
                        scale: 1,
                        rotate: [0, -4, 4, 0],
                      }}
                      transition={{
                        y: { duration: 2.6, repeat: Infinity, ease: "easeInOut" },
                        rotate: { duration: 0.7, ease: "easeOut" },
                        scale: { duration: 0.45, ease: "easeOut" },
                      }}
                      className="relative z-20 mb-[-14px] flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-yellow-200 via-amber-400 to-orange-500 text-amber-950 shadow-[0_10px_28px_rgba(251,191,36,0.75)] ring-2 ring-yellow-100/90"
                    >
                      <Crown className="h-7 w-7 fill-amber-950/20 stroke-[2.2]" />
                    </motion.div>

                    {/* Portrait Container with Dual Orbiting Gold Rings */}
                    <div className="relative flex items-center justify-center">
                      {/* Soft Spotlight Glow */}
                      <div className="absolute h-64 w-64 rounded-full bg-gradient-to-tr from-amber-500/35 via-yellow-300/25 to-orange-500/35 blur-2xl" />

                      {/* Expanding Celebration Pulse Ring */}
                      <motion.div
                        key={`pulse-${burstTick}`}
                        initial={{ scale: 0.9, opacity: 0.9 }}
                        animate={{ scale: 1.32, opacity: 0 }}
                        transition={{ duration: 1.4, ease: "easeOut" }}
                        className="pointer-events-none absolute h-52 w-52 sm:h-56 sm:w-56 rounded-full border-2 border-amber-300"
                      />

                      {/* Outer Dotted Orbit Ring */}
                      <motion.div
                        animate={{ rotate: -360 }}
                        transition={{ duration: 22, repeat: Infinity, ease: "linear" }}
                        className="pointer-events-none absolute h-[236px] w-[236px] sm:h-[258px] sm:w-[258px] rounded-full border border-dashed border-amber-300/45"
                      >
                        <Star className="absolute -top-2 left-1/2 -translate-x-1/2 h-4 w-4 fill-amber-300 text-amber-300 drop-shadow-[0_0_8px_rgba(252,211,77,0.9)]" />
                        <Star className="absolute -bottom-2 left-1/2 -translate-x-1/2 h-3.5 w-3.5 fill-yellow-200 text-yellow-200" />
                      </motion.div>

                      {/* Rotating Liquid-Gold Frame */}
                      <motion.div
                        animate={{ rotate: 360 }}
                        transition={{ duration: 7, repeat: Infinity, ease: "linear" }}
                        className="relative h-52 w-52 sm:h-56 sm:w-56 rounded-full bg-[conic-gradient(from_0deg,#fef08a,#f59e0b,#ea580c,#fbbf24,#ffffff,#f59e0b,#fef08a)] p-[5px] shadow-[0_20px_55px_rgba(245,158,11,0.55)]"
                      >
                        <div className="h-full w-full rounded-full bg-[#0e0c14]" />
                      </motion.div>

                      {/* Crisp High-Res Portrait (Centered, Face Perfect) */}
                      <motion.img
                        key={`avatar-${burstTick}`}
                        initial={{ scale: 0.9 }}
                        animate={{ scale: 1 }}
                        transition={{ type: "spring", stiffness: 250, damping: 18 }}
                        src={winner.avatar}
                        alt={winner.name}
                        className="absolute h-[194px] w-[194px] sm:h-[210px] sm:w-[210px] rounded-full object-cover object-top shadow-inner ring-2 ring-amber-200/40"
                      />

                      {/* Floating Metallic Gold Championship Shield Crest */}
                      <motion.div
                        key={`shield-${burstTick}`}
                        initial={{ scale: 0.5, rotate: -18, opacity: 0 }}
                        animate={{ scale: 1, rotate: -6, opacity: 1, y: [0, -4, 0] }}
                        transition={{
                          scale: { type: "spring", stiffness: 260, damping: 16, delay: 0.22 },
                          opacity: { duration: 0.35, delay: 0.22 },
                          y: { duration: 3, repeat: Infinity, ease: "easeInOut" },
                        }}
                        className="absolute -right-5 -bottom-1 z-30 drop-shadow-[0_12px_26px_rgba(245,158,11,0.75)]"
                      >
                        <ChampionshipShield className="h-[88px] w-[76px] sm:h-[96px] sm:w-[82px]" />
                      </motion.div>

                      {/* Metallic #1 Champion Ribbon */}
                      <motion.div
                        initial={{ y: 14, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        transition={{ delay: 0.2 }}
                        className="absolute -bottom-5 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-gradient-to-r from-amber-500 via-yellow-400 to-orange-500 px-5 py-1.5 text-xs font-black uppercase tracking-[0.16em] text-slate-950 shadow-[0_10px_28px_rgba(245,158,11,0.6)] ring-2 ring-[#0f0e16] z-20"
                      >
                        <Award className="h-4 w-4 stroke-[2.5]" />
                        <span>#1 Rank • Champion</span>
                      </motion.div>
                    </div>

                    {/* Glowing Stage Pedestal Line */}
                    <div className="mt-8 h-[3px] w-44 rounded-full bg-gradient-to-r from-transparent via-amber-400/80 to-transparent shadow-[0_0_16px_rgba(251,191,36,0.8)]" />
                  </div>

                  {/* RIGHT: Headlines, Luxury Stats & Celebration Actions */}
                  <div className="md:col-span-7 text-center md:text-left">
                    {/* Hall of Fame Eyebrow */}
                    <motion.div
                      initial={{ opacity: 0, x: -12 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: 0.12 }}
                      className="inline-flex items-center gap-2 rounded-full border border-amber-300/40 bg-amber-400/10 px-3.5 py-1 text-[10px] sm:text-[11px] font-black uppercase tracking-[0.2em] text-amber-200 backdrop-blur"
                    >
                      <Trophy className="h-3.5 w-3.5 text-amber-300" />
                      <span>Top Disbursed Performer • {winner.periodLabel}</span>
                    </motion.div>

                    {/* Winner Name (Metallic Gold Gradient) */}
                    <motion.h2
                      id="top-performer-title"
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.18 }}
                      className="mt-3 text-3xl sm:text-5xl font-black tracking-tight leading-[1.05] text-transparent bg-clip-text bg-gradient-to-r from-amber-100 via-yellow-300 to-amber-500 drop-shadow-[0_4px_18px_rgba(251,191,36,0.35)]"
                    >
                      {winner.name}
                    </motion.h2>

                    {/* Energetic Sub-tagline */}
                    <motion.p
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.25 }}
                      className="mt-3 flex items-center justify-center md:justify-start gap-1.5 text-xs sm:text-sm font-bold text-amber-200/90"
                    >
                      <Flame className="h-4 w-4 text-orange-400 fill-orange-400/30" />
                      <span>Waqt Finance Wall of Fame — First Place Winner!</span>
                    </motion.p>

                    <motion.p
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ delay: 0.3 }}
                      className="mt-2 text-xs sm:text-[13.5px] leading-relaxed text-slate-300/90 max-w-md mx-auto md:mx-0"
                    >
                      Outstanding performance, relentless energy & true championship spirit. Big applause from the entire team — keep shining at the top!
                    </motion.p>

                    {/* Hero Volume Card */}
                    <motion.div
                      initial={{ opacity: 0, y: 14 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.34 }}
                      className="mt-5 relative overflow-hidden rounded-2xl border border-amber-300/35 bg-gradient-to-r from-amber-500/20 via-yellow-400/12 to-orange-500/20 px-5 py-4 backdrop-blur-md"
                    >
                      <div className="pointer-events-none absolute -right-6 -top-6 h-24 w-24 rounded-full bg-amber-300/20 blur-2xl" />
                      <div className="relative flex items-center justify-between gap-4">
                        <div className="text-left">
                          <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-amber-200/90">
                            <IndianRupee className="h-3.5 w-3.5 text-amber-300" />
                            Total Disbursed Volume
                          </p>
                          <p className="mt-1 text-3xl sm:text-4xl font-black tracking-tight text-white">
                            {formattedVolume}
                          </p>
                        </div>
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-300/20 to-orange-500/20 border border-amber-300/40 shadow-[0_8px_22px_rgba(245,158,11,0.35)]">
                          <ChampionshipShield className="h-10 w-9" />
                        </div>
                      </div>
                    </motion.div>

                    {/* Secondary Dual KPI Glass Cards */}
                    <div className="mt-3 grid grid-cols-2 gap-3">
                      <motion.div
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.4 }}
                        className="rounded-2xl border border-emerald-400/25 bg-emerald-500/[0.08] px-4 py-3 text-left backdrop-blur"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-black uppercase tracking-[0.15em] text-emerald-300/90">
                            Disbursed Loans
                          </span>
                          <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
                        </div>
                        <p className="mt-1 text-2xl sm:text-3xl font-black text-emerald-300 leading-none">
                          {winner.disbursedLoans}
                        </p>
                      </motion.div>

                      <motion.div
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.46 }}
                        className="rounded-2xl border border-indigo-400/25 bg-indigo-500/[0.09] px-4 py-3 text-left backdrop-blur"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-black uppercase tracking-[0.15em] text-indigo-300/90">
                            Sent to Credit
                          </span>
                          <Sparkles className="h-3.5 w-3.5 text-indigo-300" />
                        </div>
                        <p className="mt-1 text-2xl sm:text-3xl font-black text-indigo-200 leading-none">
                          {winner.creditSubmissions}
                        </p>
                      </motion.div>
                    </div>

                    {/* Action Buttons */}
                    <div className="mt-6 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                      <motion.button
                        type="button"
                        whileHover={{ scale: 1.03 }}
                        whileTap={{ scale: 0.97 }}
                        onClick={handleCelebrateAgain}
                        className="relative flex flex-1 h-12 items-center justify-center gap-2 overflow-hidden rounded-2xl bg-gradient-to-r from-amber-400 via-yellow-300 to-orange-400 px-6 text-sm font-black text-slate-950 shadow-[0_12px_32px_rgba(245,158,11,0.48)] cursor-pointer"
                      >
                        <PartyPopper className="h-4.5 w-4.5 stroke-[2.4]" />
                        <span>Celebrate Again!</span>
                      </motion.button>
                      <button
                        type="button"
                        onClick={handleClose}
                        className="flex h-12 items-center justify-center rounded-2xl border border-white/15 bg-white/5 px-6 text-sm font-bold text-white/90 hover:bg-white/10 active:scale-[0.98] transition cursor-pointer"
                      >
                        Awesome, Close
                      </button>
                    </div>
                  </div>
                </div>

                {/* Bottom Metallic Gold Accent Bar */}
                <div className="h-1.5 w-full bg-gradient-to-r from-transparent via-amber-400 to-transparent opacity-80" />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
