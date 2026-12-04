import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, ChevronLeft, ChevronRight, FastForward, Sparkles } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { NexoraLogoMark } from '../components/layout/NexoraLogo';

interface SlideItem {
  id: number;
  titleSw: string;
  subtitleSw: string;
  titleEn: string;
  subtitleEn: string;
  titleFr: string;
  subtitleFr: string;
  badgeSw: string;
  badgeEn: string;
  badgeFr: string;
}

const SLIDE_INTERVAL_MS = 3000;

const SLIDES: SlideItem[] = [
  {
    id: 0,
    badgeSw: 'JUKWAA LA BIASHARA',
    badgeEn: 'BUSINESS PLATFORM',
    badgeFr: 'PLATEFORME D’AFFAIRES',
    titleSw: 'Karibu NEXORA MAX',
    subtitleSw: 'Biashara yako. Udhibiti wako. Ukuaji wako.',
    titleEn: 'Welcome to NEXORA MAX',
    subtitleEn: 'Your business. Your control. Your growth.',
    titleFr: 'Bienvenue sur NEXORA MAX',
    subtitleFr: 'Votre entreprise. Votre contrôle. Votre croissance.',
  },
  {
    id: 1,
    badgeSw: 'FEDHA NA MAUZO',
    badgeEn: 'FINANCE & SALES',
    badgeFr: 'FINANCES ET VENTES',
    titleSw: 'Simamia Biashara Yako kwa Akili',
    subtitleSw: 'Dhibiti mauzo, matumizi na faida sehemu moja.',
    titleEn: 'Manage Your Business Smartly',
    subtitleEn: 'Control sales, expenses, and profits in one place.',
    titleFr: 'Gérez Votre Entreprise Intelligemment',
    subtitleFr: 'Contrôlez ventes, dépenses et bénéfices en un seul endroit.',
  },
  {
    id: 2,
    badgeSw: 'STOO NA BIDHAA',
    badgeEn: 'SMART INVENTORY',
    badgeFr: 'STOCK INTELLIGENT',
    titleSw: 'Usikose Hata Bidhaa Moja',
    subtitleSw: 'Fuatilia stock na bidhaa zako kwa urahisi.',
    titleEn: 'Never Miss a Single Product',
    subtitleEn: 'Track your stock and inventory effortlessly.',
    titleFr: 'Ne Manquez Aucun Produit',
    subtitleFr: 'Suivez votre stock et vos produits sans effort.',
  },
  {
    id: 3,
    badgeSw: 'NEXORA GUARD',
    badgeEn: 'NEXORA GUARD',
    badgeFr: 'NEXORA GUARD',
    titleSw: 'Usalama wa Biashara Kwanza',
    subtitleSw: 'NEXORA GUARD hukusaidia kufuatilia shughuli na kutambua viashiria vya hatari.',
    titleEn: 'Business Security First',
    subtitleEn: 'NEXORA GUARD helps you monitor activities and detect risk indicators.',
    titleFr: 'La Sécurité d’Abord',
    subtitleFr: 'NEXORA GUARD vous aide à surveiller les activités et détecter les risques.',
  },
  {
    id: 4,
    badgeSw: 'NEXORA AI',
    badgeEn: 'NEXORA AI',
    badgeFr: 'NEXORA AI',
    titleSw: 'Akili Bandia. Maamuzi Bora.',
    subtitleSw: 'NEXORA AI hukusaidia kuchambua taarifa na kupata mapendekezo ya biashara.',
    titleEn: 'Artificial Intelligence. Smarter Decisions.',
    subtitleEn: 'NEXORA AI helps you analyze records and get actionable business recommendations.',
    titleFr: 'Intelligence Artificielle. Décisions Plus Sûres.',
    subtitleFr: 'NEXORA AI analyse vos données et propose des recommandations concrètes.',
  },
];

function SlideIllustration({ index, reduced }: { index: number; reduced: boolean }) {
  const floatAnim = reduced ? {} : { y: [0, -8, 0] };
  const floatTransition = { duration: 3.2, repeat: Infinity, ease: 'easeInOut' as const };

  if (index === 0) {
    // 3D-style modern business owner & rising gold/electric-blue growth bars
    return (
      <svg viewBox="0 0 380 280" className="w-full max-w-[360px] h-auto drop-shadow-[0_18px_36px_rgba(37,99,235,0.28)]" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="navyCard" x1="0" y1="0" x2="380" y2="280" gradientUnits="userSpaceOnUse">
            <stop stopColor="#102145" />
            <stop offset="1" stopColor="#09132A" />
          </linearGradient>
          <linearGradient id="goldBar" x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="#FDE047" />
            <stop offset="1" stopColor="#D97706" />
          </linearGradient>
          <linearGradient id="blueBar" x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="#38BDF8" />
            <stop offset="1" stopColor="#2563EB" />
          </linearGradient>
        </defs>
        <rect x="20" y="24" width="340" height="232" rx="26" fill="url(#navyCard)" stroke="rgba(245,197,66,0.35)" strokeWidth="2" />
        {/* 3D Isometric Shadow Bars */}
        <motion.rect x="52" y="168" width="28" height="56" rx="8" fill="url(#blueBar)" opacity="0.65" initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.45 }} style={{ transformOrigin: '66px 224px' }} />
        <motion.rect x="92" y="138" width="28" height="86" rx="8" fill="url(#blueBar)" initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.55, delay: 0.08 }} style={{ transformOrigin: '106px 224px' }} />
        <motion.rect x="132" y="102" width="28" height="122" rx="8" fill="url(#goldBar)" initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.65, delay: 0.16 }} style={{ transformOrigin: '146px 224px' }} />
        {/* Floating Executive Card */}
        <motion.g animate={floatAnim} transition={floatTransition}>
          <rect x="190" y="58" width="144" height="166" rx="20" fill="#132957" stroke="rgba(56,189,248,0.45)" strokeWidth="1.5" />
          <circle cx="262" cy="108" r="26" fill="url(#goldBar)" />
          <circle cx="262" cy="101" r="10" fill="#09132A" />
          <path d="M244 125c4-10 12-13 18-13s14 3 18 13" fill="#09132A" />
          <rect x="214" y="150" width="96" height="10" rx="5" fill="#E2E8F0" opacity="0.9" />
          <rect x="228" y="168" width="68" height="8" rx="4" fill="#38BDF8" />
          <rect x="214" y="188" width="96" height="18" rx="9" fill="rgba(245,197,66,0.18)" stroke="rgba(245,197,66,0.5)" />
          <text x="234" y="201" fill="#FDE047" fontSize="10" fontWeight="700">GROWTH +38%</text>
        </motion.g>
      </svg>
    );
  }

  if (index === 1) {
    // 3D-style Financial Dashboard with glowing electric-blue & gold chart
    return (
      <svg viewBox="0 0 380 280" className="w-full max-w-[360px] h-auto drop-shadow-[0_18px_36px_rgba(37,99,235,0.28)]" fill="none" aria-hidden="true">
        <rect x="18" y="24" width="344" height="232" rx="26" fill="#0C1B3A" stroke="rgba(56,189,248,0.4)" strokeWidth="2" />
        <motion.g animate={floatAnim} transition={floatTransition}>
          <rect x="38" y="46" width="96" height="56" rx="14" fill="#132957" stroke="rgba(245,197,66,0.45)" strokeWidth="1.5" />
          <rect x="142" y="46" width="96" height="56" rx="14" fill="#132957" stroke="rgba(56,189,248,0.45)" strokeWidth="1.5" />
          <rect x="246" y="46" width="96" height="56" rx="14" fill="#132957" stroke="rgba(16,185,129,0.45)" strokeWidth="1.5" />
          <text x="54" y="79" fill="#FDE047" fontSize="16" fontWeight="800">TZS</text>
          <text x="158" y="79" fill="#38BDF8" fontSize="16" fontWeight="800">USD</text>
          <text x="262" y="79" fill="#34D399" fontSize="16" fontWeight="800">+29%</text>
        </motion.g>
        <motion.path
          d="M44 214 L102 184 L162 192 L222 144 L278 154 L334 118"
          stroke="#38BDF8"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.75 }}
        />
        <circle cx="334" cy="118" r="8" fill="#FDE047" />
        <circle cx="222" cy="144" r="6" fill="#38BDF8" />
        <circle cx="102" cy="184" r="6" fill="#38BDF8" />
      </svg>
    );
  }

  if (index === 2) {
    // 3D-style Warehouse & Gold/Blue Inventory Cubes
    return (
      <svg viewBox="0 0 380 280" className="w-full max-w-[360px] h-auto drop-shadow-[0_18px_36px_rgba(245,197,66,0.2)]" fill="none" aria-hidden="true">
        <rect x="20" y="24" width="340" height="232" rx="26" fill="#0C1B3A" stroke="rgba(245,197,66,0.35)" strokeWidth="2" />
        <path d="M54 96 L190 46 L326 96" stroke="#FDE047" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        <motion.g animate={floatAnim} transition={floatTransition}>
          <rect x="70" y="140" width="70" height="70" rx="14" fill="#1E3A8A" stroke="#38BDF8" strokeWidth="2" />
          <line x1="105" y1="140" x2="105" y2="168" stroke="#38BDF8" strokeWidth="3" />
          <rect x="155" y="120" width="70" height="90" rx="14" fill="#B45309" stroke="#FDE047" strokeWidth="2" />
          <line x1="190" y1="120" x2="190" y2="152" stroke="#FDE047" strokeWidth="3" />
          <rect x="240" y="150" width="70" height="60" rx="14" fill="#132957" stroke="#60A5FA" strokeWidth="2" />
        </motion.g>
        <circle cx="294" cy="108" r="20" fill="#10B981" />
        <path d="M285 108 l6 6 l12 -12" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (index === 3) {
    // NEXORA GUARD Glowing Shield & Radar Tracking
    return (
      <svg viewBox="0 0 380 280" className="w-full max-w-[360px] h-auto drop-shadow-[0_18px_36px_rgba(37,99,235,0.32)]" fill="none" aria-hidden="true">
        <rect x="20" y="24" width="340" height="232" rx="26" fill="#0C1B3A" stroke="rgba(56,189,248,0.4)" strokeWidth="2" />
        <motion.circle
          cx="190"
          cy="140"
          r="82"
          stroke="rgba(56,189,248,0.35)"
          strokeWidth="2"
          animate={reduced ? {} : { scale: [0.94, 1.06, 0.94], opacity: [0.4, 0.95, 0.4] }}
          transition={{ duration: 2.8, repeat: Infinity }}
          style={{ transformOrigin: '190px 140px' }}
        />
        <circle cx="190" cy="140" r="58" stroke="rgba(245,197,66,0.45)" strokeWidth="1.5" strokeDasharray="6 6" />
        <motion.g animate={floatAnim} transition={floatTransition}>
          <path
            d="M190 72 L244 92 V142 C244 178 222 204 190 216 C158 204 136 178 136 142 V92 L190 72 Z"
            fill="#2563EB"
            stroke="#FDE047"
            strokeWidth="2.5"
          />
          <path d="M172 142 l13 13 l25 -28" stroke="#FDE047" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
        </motion.g>
        <circle cx="298" cy="86" r="14" fill="rgba(16,185,129,0.2)" stroke="#34D399" strokeWidth="2" />
        <circle cx="298" cy="86" r="5" fill="#34D399" />
      </svg>
    );
  }

  // Slide 5: NEXORA AI Glowing Robot & Neural Analytics
  return (
    <svg viewBox="0 0 380 280" className="w-full max-w-[360px] h-auto drop-shadow-[0_18px_36px_rgba(56,189,248,0.3)]" fill="none" aria-hidden="true">
      <rect x="20" y="24" width="340" height="232" rx="26" fill="#0C1B3A" stroke="rgba(245,197,66,0.4)" strokeWidth="2" />
      <motion.g animate={floatAnim} transition={floatTransition}>
        <line x1="190" y1="52" x2="190" y2="74" stroke="#FDE047" strokeWidth="4" strokeLinecap="round" />
        <circle cx="190" cy="48" r="8" fill="#FDE047" />
        <rect x="128" y="74" width="124" height="92" rx="24" fill="#1D4ED8" stroke="#38BDF8" strokeWidth="2" />
        <rect x="146" y="94" width="88" height="46" rx="14" fill="#09132A" />
        <circle cx="171" cy="117" r="7.5" fill="#38BDF8" />
        <circle cx="209" cy="117" r="7.5" fill="#38BDF8" />
        <path d="M174 152 Q190 163 206 152" stroke="#FDE047" strokeWidth="3.5" strokeLinecap="round" />
      </motion.g>
      <circle cx="76" cy="114" r="9" fill="rgba(56,189,248,0.25)" stroke="#38BDF8" strokeWidth="2" />
      <circle cx="304" cy="114" r="9" fill="rgba(245,197,66,0.25)" stroke="#FDE047" strokeWidth="2" />
      <line x1="85" y1="114" x2="128" y2="118" stroke="#38BDF8" strokeWidth="2" strokeDasharray="4 4" />
      <line x1="252" y1="118" x2="295" y2="114" stroke="#FDE047" strokeWidth="2" strokeDasharray="4 4" />
      <rect x="108" y="188" width="164" height="36" rx="12" fill="rgba(37,99,235,0.22)" stroke="rgba(245,197,66,0.5)" strokeWidth="1.5" />
      <text x="135" y="211" fill="#FDE047" fontSize="12" fontWeight="800" letterSpacing="1">NEXORA AI ACTIVE</text>
    </svg>
  );
}

export function WelcomePage() {
  const navigate = useNavigate();
  const reducedMotion = Boolean(useReducedMotion());
  const { language, changeLanguage } = useAuth();
  const [activeSlide, setActiveSlide] = useState(0);
  const [paused, setPaused] = useState(false);

  const langBase = (language || 'sw').split('-')[0].toLowerCase();
  const isSw = langBase === 'sw';
  const isFr = langBase === 'fr';
  const isFinalSlide = activeSlide === SLIDES.length - 1;

  // Automatically transition every EXACTLY 3 seconds
  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % SLIDES.length);
    }, SLIDE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [paused]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        setActiveSlide((prev) => (prev + 1) % SLIDES.length);
      } else if (e.key === 'ArrowLeft') {
        setActiveSlide((prev) => (prev - 1 + SLIDES.length) % SLIDES.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const current = SLIDES[activeSlide];
  const handlePrev = () => setActiveSlide((prev) => (prev - 1 + SLIDES.length) % SLIDES.length);
  const handleNext = () => setActiveSlide((prev) => (prev + 1) % SLIDES.length);

  return (
    <div className="min-h-screen relative overflow-hidden bg-[#0A1226] text-white flex flex-col selection:bg-[#079B87] selection:text-white">
      {/* Subtle Glowing Animated Background (Dark Navy + Teal + Royal Blue) */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <motion.div
          animate={reducedMotion ? {} : { x: [0, 36, 0], y: [0, -24, 0], scale: [1, 1.08, 1] }}
          transition={{ duration: 12, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute -top-32 -left-24 w-[28rem] h-[28rem] rounded-full bg-[#079B87]/20 blur-3xl"
        />
        <motion.div
          animate={reducedMotion ? {} : { x: [0, -30, 0], y: [0, 28, 0], scale: [1, 1.1, 1] }}
          transition={{ duration: 14, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute -bottom-32 -right-24 w-[30rem] h-[30rem] rounded-full bg-blue-600/20 blur-3xl"
        />
      </div>

      {/* Prominent Header with Animated NEXORA MAX Logo */}
      <header className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 py-5 flex items-center justify-between gap-3">
        <motion.div
          initial={reducedMotion ? false : { opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-3"
        >
          <NexoraLogoMark className="w-11 h-11 rounded-xl shadow-[0_0_24px_rgba(7,155,135,0.35)]" />
          <div>
            <div className="font-display font-extrabold text-lg sm:text-xl tracking-tight leading-none text-white">
              NEXORA <span className="text-[#079B87]">MAX</span>
            </div>
            <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-teal-300 mt-1">
              RUN SMARTER · GROW FASTER
            </div>
          </div>
        </motion.div>

        <div className="flex items-center gap-2">
          {/* Kiswahili / English / Français Toggle */}
          <div className="inline-flex items-center p-0.5 rounded-lg border border-white/15 bg-white/5 backdrop-blur-sm">
            {(['sw', 'en', 'fr'] as const).map((code) => {
              const active = langBase === code || (code === 'en' && !isSw && !isFr);
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => void changeLanguage(code)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors ${
                    active ? 'bg-[#079B87] text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {code.toUpperCase()}
                </button>
              );
            })}
          </div>

          {/* Skip Intro Button */}
          <button
            type="button"
            onClick={() => navigate('/auth?mode=signin')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-white transition-colors whitespace-nowrap"
          >
            <FastForward className="w-3.5 h-3.5 text-teal-300" />
            <span>{isSw ? 'Ruka Utangulizi' : isFr ? 'Passer l’intro' : 'Skip Intro'}</span>
          </button>
        </div>
      </header>

      {/* Main Animated 5-Slide Showcase */}
      <main
        className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-6 flex flex-col justify-center gap-8"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        <div className="relative rounded-3xl border border-white/12 bg-gradient-to-br from-[#0F1F44]/90 to-[#081229]/95 backdrop-blur-md p-6 sm:p-10 shadow-[0_24px_64px_rgba(0,0,0,0.45)]">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-center min-h-[320px]">
            {/* Animated Text Column */}
            <div className="space-y-5 text-center lg:text-left">
              <AnimatePresence mode="wait">
                <motion.div
                  key={`text-${current.id}-${language}`}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 18, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -14, scale: 0.98 }}
                  transition={{ duration: 0.45, ease: 'easeOut' }}
                  className="space-y-3.5"
                >
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold uppercase tracking-[0.18em] text-amber-400">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{isSw ? current.badgeSw : isFr ? current.badgeFr : current.badgeEn}</span>
                  </div>

                  <h1 className="text-3xl sm:text-5xl font-display font-extrabold tracking-tight text-white leading-[1.12]">
                    {isSw ? current.titleSw : isFr ? current.titleFr : current.titleEn}
                  </h1>

                  <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-xl mx-auto lg:mx-0">
                    {isSw ? current.subtitleSw : isFr ? current.subtitleFr : current.subtitleEn}
                  </p>
                </motion.div>
              </AnimatePresence>

              {/* Animated Final-Slide CTA Buttons */}
              {isFinalSlide && (
                <motion.div
                  initial={reducedMotion ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.35 }}
                  className="pt-2 flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-3"
                >
                  <button
                    type="button"
                    onClick={() => navigate('/auth?mode=signup')}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 min-h-[46px] rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 text-slate-950 text-sm font-extrabold tracking-wide hover:brightness-105 transition shadow-[0_0_24px_rgba(245,197,66,0.35)]"
                  >
                    <span>{isSw ? 'JISAJILI SASA' : isFr ? 'S’INSCRIRE' : 'REGISTER NOW'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/auth?mode=signin')}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 min-h-[46px] rounded-xl border border-sky-400/50 bg-blue-600/20 text-white text-sm font-bold tracking-wide hover:bg-blue-600/35 transition"
                  >
                    <span>{isSw ? 'INGIA' : isFr ? 'CONNEXION' : 'SIGN IN'}</span>
                  </button>
                </motion.div>
              )}

              {/* Navigation Controls: Previous / Glowing Progress Indicators / Next */}
              <div className="pt-3 flex items-center justify-center lg:justify-start gap-3">
                <button
                  type="button"
                  onClick={handlePrev}
                  aria-label={isSw ? 'Slaidi iliyopita' : isFr ? 'Diapositive précédente' : 'Previous slide'}
                  className="p-2.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 text-white transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <div className="flex items-center gap-2" role="tablist">
                  {SLIDES.map((s) => {
                    const isActive = activeSlide === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-label={`Slide ${s.id + 1}`}
                        onClick={() => setActiveSlide(s.id)}
                        className={`relative h-2.5 rounded-full overflow-hidden transition-all ${
                          isActive ? 'w-10 bg-white/20' : 'w-2.5 bg-white/25 hover:bg-white/45'
                        }`}
                      >
                        {isActive && (
                          <motion.span
                            key={`prog-${activeSlide}-${paused}`}
                            initial={{ width: '0%' }}
                            animate={{ width: paused ? '100%' : '100%' }}
                            transition={{
                              duration: paused || reducedMotion ? 0 : SLIDE_INTERVAL_MS / 1000,
                              ease: 'linear',
                            }}
                            className="absolute inset-y-0 left-0 bg-gradient-to-r from-[#079B87] to-cyan-400 rounded-full"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={handleNext}
                  aria-label={isSw ? 'Slaidi inayofuata' : isFr ? 'Diapositive suivante' : 'Next slide'}
                  className="p-2.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/15 text-white transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>

                <span className="text-xs font-mono text-slate-400 ml-1">
                  0{activeSlide + 1} / 0{SLIDES.length}
                </span>
              </div>
            </div>

            {/* Animated 3D-Style Illustration Column */}
            <div className="flex items-center justify-center">
              <AnimatePresence mode="wait">
                <motion.div
                  key={`ill-${current.id}`}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.9, y: 16 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 1.05, y: -12 }}
                  transition={{ duration: 0.45, ease: 'easeOut' }}
                  className="w-full flex items-center justify-center"
                >
                  <SlideIllustration index={current.id} reduced={reducedMotion} />
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* Final Brand Message & Primary CTA Footer */}
        <section className="text-center space-y-5 pb-4">
          <div className="space-y-1.5">
            <h2 className="text-lg sm:text-2xl font-display font-extrabold tracking-tight text-white">
              {isSw
                ? 'USIENDESHE BIASHARA KWA KUBAHATISHA. IENDESHE KWA AKILI.'
                : isFr
                  ? 'NE GÉREZ PAS AU HASARD. GÉREZ AVEC INTELLIGENCE.'
                  : "DON'T RUN YOUR BUSINESS BY GUESSWORK. RUN IT WITH INTELLIGENCE."}
            </h2>
            <p className="text-xs sm:text-sm font-mono uppercase tracking-[0.2em] text-amber-400">
              NEXORA MAX — Run Smarter. Grow Faster.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/auth?mode=signup')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-8 min-h-[50px] rounded-xl bg-gradient-to-r from-[#079B87] to-teal-500 text-white text-sm font-extrabold tracking-wide hover:brightness-105 transition shadow-[0_0_28px_rgba(7,155,135,0.35)]"
            >
              <span>{isSw ? 'JISAJILI SASA' : isFr ? 'S’INSCRIRE' : 'REGISTER NOW'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => navigate('/auth?mode=signin')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-8 min-h-[50px] rounded-xl border border-teal-400/50 bg-[#101B35]/80 text-white text-sm font-bold tracking-wide hover:bg-[#101B35] transition"
            >
              <span>
                {isSw
                  ? 'INGIA KWENYE AKAUNTI'
                  : isFr
                    ? 'SE CONNECTER AU COMPTE'
                    : 'SIGN IN TO ACCOUNT'}
              </span>
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
