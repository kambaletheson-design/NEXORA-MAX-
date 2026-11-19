import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, ChevronLeft, ChevronRight, FastForward } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

interface SlideItem {
  id: number;
  titleSw: string;
  subtitleSw: string;
  titleEn: string;
  subtitleEn: string;
  badgeSw: string;
  badgeEn: string;
}

const SLIDES: SlideItem[] = [
  {
    id: 0,
    badgeSw: 'JUKWAA LA BIASHARA',
    badgeEn: 'BUSINESS PLATFORM',
    titleSw: 'Karibu NEXORA MAX',
    subtitleSw: 'Biashara yako. Udhibiti wako. Ukuaji wako.',
    titleEn: 'Welcome to NEXORA MAX',
    subtitleEn: 'Your business. Your control. Your growth.',
  },
  {
    id: 1,
    badgeSw: 'FEDHA NA MAUZO',
    badgeEn: 'FINANCE & SALES',
    titleSw: 'Simamia Biashara Yako kwa Akili',
    subtitleSw: 'Dhibiti mauzo, matumizi na faida sehemu moja.',
    titleEn: 'Manage Your Business Smartly',
    subtitleEn: 'Control sales, expenses, and profits in one place.',
  },
  {
    id: 2,
    badgeSw: 'STOO NA BIDHAA',
    badgeEn: 'SMART INVENTORY',
    titleSw: 'Usikose Hata Bidhaa Moja',
    subtitleSw: 'Fuatilia stock na bidhaa zako kwa urahisi.',
    titleEn: 'Never Miss a Single Product',
    subtitleEn: 'Track your stock and inventory effortlessly.',
  },
  {
    id: 3,
    badgeSw: 'NEXORA GUARD',
    badgeEn: 'NEXORA GUARD',
    titleSw: 'Usalama wa Biashara Kwanza',
    subtitleSw: 'NEXORA GUARD hukusaidia kufuatilia shughuli na kutambua viashiria vya hatari.',
    titleEn: 'Business Security First',
    subtitleEn: 'NEXORA GUARD helps you monitor activities and detect risk indicators.',
  },
  {
    id: 4,
    badgeSw: 'NEXORA AI',
    badgeEn: 'NEXORA AI',
    titleSw: 'Akili Bandia. Maamuzi Bora.',
    subtitleSw: 'NEXORA AI hukusaidia kuchambua taarifa na kupata mapendekezo ya biashara.',
    titleEn: 'Artificial Intelligence. Smarter Decisions.',
    subtitleEn: 'NEXORA AI helps you analyze records and get actionable business recommendations.',
  },
];

function SlideIllustration({ index, reduced }: { index: number; reduced: boolean }) {
  const floatAnim = reduced ? {} : { y: [0, -7, 0] };
  const floatTransition = { duration: 4, repeat: Infinity, ease: 'easeInOut' as const };

  if (index === 0) {
    // Modern business owner managing a growing business
    return (
      <svg viewBox="0 0 360 260" className="w-full max-w-[340px] h-auto" fill="none" aria-hidden="true">
        <rect x="24" y="28" width="312" height="204" rx="22" className="fill-white dark:fill-slate-900 stroke-slate-200 dark:stroke-slate-800" strokeWidth="2" />
        <rect x="48" y="54" width="120" height="14" rx="7" className="fill-teal-100 dark:fill-teal-950" />
        <rect x="48" y="78" width="84" height="10" rx="5" className="fill-slate-200 dark:fill-slate-800" />
        {/* Growth Bars */}
        <motion.rect x="52" y="164" width="26" height="44" rx="6" className="fill-teal-200 dark:fill-teal-900" initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.5 }} style={{ transformOrigin: '65px 208px' }} />
        <motion.rect x="88" y="142" width="26" height="66" rx="6" className="fill-teal-400 dark:fill-teal-700" initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.6, delay: 0.1 }} style={{ transformOrigin: '101px 208px' }} />
        <motion.rect x="124" y="116" width="26" height="92" rx="6" className="fill-teal-600 dark:fill-teal-500" initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.7, delay: 0.2 }} style={{ transformOrigin: '137px 208px' }} />
        {/* Business Owner Avatar Card */}
        <motion.g animate={floatAnim} transition={floatTransition}>
          <rect x="184" y="64" width="130" height="144" rx="16" className="fill-slate-50 dark:fill-slate-800 stroke-slate-200 dark:stroke-slate-700" strokeWidth="1.5" />
          <circle cx="249" cy="108" r="22" className="fill-teal-600" />
          <circle cx="249" cy="102" r="9" className="fill-white" />
          <path d="M234 123c3-8 10-11 15-11s12 3 15 11" className="fill-white" />
          <rect x="206" y="144" width="86" height="10" rx="5" className="fill-slate-300 dark:fill-slate-600" />
          <rect x="218" y="162" width="62" height="8" rx="4" className="fill-teal-500/80" />
          <rect x="206" y="180" width="86" height="14" rx="7" className="fill-emerald-100 dark:fill-emerald-950" />
        </motion.g>
      </svg>
    );
  }

  if (index === 1) {
    // Animated financial dashboard with charts and money icons
    return (
      <svg viewBox="0 0 360 260" className="w-full max-w-[340px] h-auto" fill="none" aria-hidden="true">
        <rect x="20" y="26" width="320" height="208" rx="22" className="fill-white dark:fill-slate-900 stroke-slate-200 dark:stroke-slate-800" strokeWidth="2" />
        <rect x="40" y="48" width="90" height="52" rx="12" className="fill-emerald-50 dark:fill-emerald-950/50 stroke-emerald-200 dark:stroke-emerald-900" strokeWidth="1.5" />
        <rect x="138" y="48" width="90" height="52" rx="12" className="fill-amber-50 dark:fill-amber-950/50 stroke-amber-200 dark:stroke-amber-900" strokeWidth="1.5" />
        <rect x="236" y="48" width="84" height="52" rx="12" className="fill-teal-50 dark:fill-teal-950/50 stroke-teal-200 dark:stroke-teal-900" strokeWidth="1.5" />
        <text x="54" y="79" className="fill-emerald-700 dark:fill-emerald-400 font-bold" fontSize="16">+24%</text>
        <text x="154" y="79" className="fill-amber-700 dark:fill-amber-400 font-bold" fontSize="16">TZS</text>
        <text x="256" y="79" className="fill-teal-700 dark:fill-teal-400 font-bold" fontSize="16">USD</text>
        {/* Trend Line */}
        <motion.path
          d="M46 196 L96 172 L148 180 L204 140 L258 148 L312 114"
          stroke="#0d9488"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.9 }}
        />
        <circle cx="312" cy="114" r="7" fill="#0d9488" />
        <circle cx="204" cy="140" r="5" fill="#14b8a6" />
        <circle cx="96" cy="172" r="5" fill="#14b8a6" />
      </svg>
    );
  }

  if (index === 2) {
    // Boxes, warehouse and inventory graphics
    return (
      <svg viewBox="0 0 360 260" className="w-full max-w-[340px] h-auto" fill="none" aria-hidden="true">
        <rect x="24" y="28" width="312" height="204" rx="22" className="fill-white dark:fill-slate-900 stroke-slate-200 dark:stroke-slate-800" strokeWidth="2" />
        {/* Warehouse Roof */}
        <path d="M54 96 L180 48 L306 96" stroke="#0f766e" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        {/* Inventory Boxes */}
        <motion.g animate={floatAnim} transition={floatTransition}>
          <rect x="74" y="138" width="64" height="64" rx="10" className="fill-amber-100 dark:fill-amber-900/60 stroke-amber-500" strokeWidth="2" />
          <line x1="106" y1="138" x2="106" y2="164" stroke="#d97706" strokeWidth="3" />
          <rect x="148" y="122" width="64" height="80" rx="10" className="fill-teal-100 dark:fill-teal-900/60 stroke-teal-600" strokeWidth="2" />
          <line x1="180" y1="122" x2="180" y2="150" stroke="#0d9488" strokeWidth="3" />
          <rect x="222" y="148" width="64" height="54" rx="10" className="fill-slate-100 dark:fill-slate-800 stroke-slate-400" strokeWidth="2" />
        </motion.g>
        {/* Checkmark badge */}
        <circle cx="278" cy="108" r="18" fill="#10b981" />
        <path d="M270 108 l5 5 l11 -11" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (index === 3) {
    // Shield, security badge and tracking graphics (NEXORA GUARD)
    return (
      <svg viewBox="0 0 360 260" className="w-full max-w-[340px] h-auto" fill="none" aria-hidden="true">
        <rect x="24" y="28" width="312" height="204" rx="22" className="fill-white dark:fill-slate-900 stroke-slate-200 dark:stroke-slate-800" strokeWidth="2" />
        {/* Radar rings */}
        <motion.circle
          cx="180"
          cy="130"
          r="74"
          className="stroke-teal-500/30"
          strokeWidth="2"
          animate={reduced ? {} : { scale: [0.95, 1.05, 0.95], opacity: [0.4, 0.9, 0.4] }}
          transition={{ duration: 3, repeat: Infinity }}
          style={{ transformOrigin: '180px 130px' }}
        />
        <circle cx="180" cy="130" r="52" className="stroke-teal-500/40" strokeWidth="1.5" strokeDasharray="5 5" />
        {/* Shield */}
        <motion.g animate={floatAnim} transition={floatTransition}>
          <path
            d="M180 68 L228 86 V132 C228 164 208 188 180 198 C152 188 132 164 132 132 V86 L180 68 Z"
            className="fill-teal-600 dark:fill-teal-500"
          />
          <path d="M164 132 l11 11 l22 -24" stroke="white" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        </motion.g>
        {/* Tracking Pin */}
        <circle cx="282" cy="84" r="14" className="fill-emerald-100 dark:fill-emerald-950 stroke-emerald-500" strokeWidth="2" />
        <circle cx="282" cy="84" r="5" fill="#10b981" />
      </svg>
    );
  }

  // Slide 5: Friendly AI robot, digital brain and analytics graphics (NEXORA AI)
  return (
    <svg viewBox="0 0 360 260" className="w-full max-w-[340px] h-auto" fill="none" aria-hidden="true">
      <rect x="24" y="28" width="312" height="204" rx="22" className="fill-white dark:fill-slate-900 stroke-slate-200 dark:stroke-slate-800" strokeWidth="2" />
      <motion.g animate={floatAnim} transition={floatTransition}>
        {/* Robot Head */}
        <line x1="180" y1="54" x2="180" y2="74" stroke="#0d9488" strokeWidth="4" strokeLinecap="round" />
        <circle cx="180" cy="50" r="7" fill="#14b8a6" />
        <rect x="122" y="74" width="116" height="86" rx="22" className="fill-slate-900 dark:fill-teal-600" />
        <rect x="138" y="92" width="84" height="44" rx="12" className="fill-slate-800 dark:fill-slate-950" />
        <circle cx="162" cy="114" r="7" fill="#2dd4bf" />
        <circle cx="198" cy="114" r="7" fill="#2dd4bf" />
        <path d="M166 146 Q180 156 194 146" stroke="#2dd4bf" strokeWidth="3" strokeLinecap="round" />
      </motion.g>
      {/* Neural Nodes */}
      <circle cx="76" cy="108" r="8" className="fill-teal-500/30 stroke-teal-600" strokeWidth="2" />
      <circle cx="284" cy="108" r="8" className="fill-teal-500/30 stroke-teal-600" strokeWidth="2" />
      <line x1="84" y1="108" x2="122" y2="114" className="stroke-teal-500/50" strokeWidth="2" strokeDasharray="4 4" />
      <line x1="238" y1="114" x2="276" y2="108" className="stroke-teal-500/50" strokeWidth="2" strokeDasharray="4 4" />
      {/* Mini Analytics Pill */}
      <rect x="108" y="178" width="144" height="32" rx="10" className="fill-teal-50 dark:fill-teal-950/60 stroke-teal-200 dark:stroke-teal-800" strokeWidth="1.5" />
      <text x="136" y="199" className="fill-teal-800 dark:fill-teal-300 font-semibold" fontSize="12">NEXORA AI READY</text>
    </svg>
  );
}

export function WelcomePage() {
  const navigate = useNavigate();
  const reducedMotion = Boolean(useReducedMotion());
  const { language, changeLanguage } = useAuth();
  const [activeSlide, setActiveSlide] = useState(0);
  const [paused, setPaused] = useState(false);

  const isSw = language === 'sw';

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % SLIDES.length);
    }, 5000);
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
    <div className="min-h-screen relative overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Subtle Animated Ambient Background */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <motion.div
          animate={reducedMotion ? {} : { x: [0, 30, 0], y: [0, -20, 0] }}
          transition={{ duration: 14, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-teal-500/10 blur-3xl"
        />
        <motion.div
          animate={reducedMotion ? {} : { x: [0, -25, 0], y: [0, 25, 0] }}
          transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute -bottom-24 -right-24 w-[28rem] h-[28rem] rounded-full bg-emerald-500/10 blur-3xl"
        />
      </div>

      {/* Top Navigation Bar */}
      <header className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-3">
        {/* Animated Premium NEXORA MAX Logo */}
        <motion.div
          initial={reducedMotion ? false : { opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-2.5"
        >
          <motion.div
            animate={reducedMotion ? {} : { rotate: [0, 4, -4, 0] }}
            transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
            className="w-9 h-9 rounded-xl bg-slate-900 dark:bg-teal-600 text-white flex items-center justify-center font-display font-bold text-base shadow-sm"
          >
            N
          </motion.div>
          <div>
            <div className="font-display font-bold text-base tracking-tight leading-none">
              NEXORA MAX
            </div>
            <div className="text-[10px] font-mono uppercase tracking-widest text-teal-700 dark:text-teal-400 mt-0.5">
              SMART BUSINESS OS
            </div>
          </div>
        </motion.div>

        <div className="flex items-center gap-2">
          {/* Kiswahili / English Switcher */}
          <div className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <button
              type="button"
              onClick={() => void changeLanguage('sw')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                isSw
                  ? 'bg-slate-900 dark:bg-teal-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              SW
            </button>
            <button
              type="button"
              onClick={() => void changeLanguage('en')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                !isSw
                  ? 'bg-slate-900 dark:bg-teal-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              EN
            </button>
          </div>

          {/* Skip Intro Button */}
          <button
            type="button"
            onClick={() => navigate('/auth?mode=signin')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <FastForward className="w-3.5 h-3.5" />
            <span>{isSw ? 'Ruka Utangulizi' : 'Skip Intro'}</span>
          </button>
        </div>
      </header>

      {/* Main Animated Showcase */}
      <main
        className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-8 flex flex-col justify-center gap-8"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        <div className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-sm border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-10 shadow-sm">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-center min-h-[300px]">
            {/* Animated Text Column */}
            <div className="space-y-4 text-center lg:text-left">
              <AnimatePresence mode="wait">
                <motion.div
                  key={`text-${current.id}-${language}`}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, x: 24 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: -24 }}
                  transition={{ duration: 0.4, ease: 'easeOut' }}
                  className="space-y-3"
                >
                  <div className="inline-block text-[11px] font-mono font-semibold uppercase tracking-widest text-teal-700 dark:text-teal-400">
                    {isSw ? current.badgeSw : current.badgeEn}
                  </div>
                  <h1 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-slate-900 dark:text-slate-100 leading-tight">
                    {isSw ? current.titleSw : current.titleEn}
                  </h1>
                  <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl mx-auto lg:mx-0">
                    {isSw ? current.subtitleSw : current.subtitleEn}
                  </p>
                </motion.div>
              </AnimatePresence>

              {/* Controls: Previous / Dots / Next */}
              <div className="pt-4 flex items-center justify-center lg:justify-start gap-3">
                <button
                  type="button"
                  onClick={handlePrev}
                  aria-label={isSw ? 'Slaidi iliyopita' : 'Previous slide'}
                  className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <div className="flex items-center gap-2" role="tablist">
                  {SLIDES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      role="tab"
                      aria-selected={activeSlide === s.id}
                      aria-label={`Slide ${s.id + 1}`}
                      onClick={() => setActiveSlide(s.id)}
                      className={`h-2 rounded-full transition-all ${
                        activeSlide === s.id
                          ? 'w-8 bg-teal-600 dark:bg-teal-400'
                          : 'w-2 bg-slate-300 dark:bg-slate-700 hover:bg-slate-400'
                      }`}
                    />
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleNext}
                  aria-label={isSw ? 'Slaidi inayofuata' : 'Next slide'}
                  className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Animated Illustration Column */}
            <div className="flex items-center justify-center">
              <AnimatePresence mode="wait">
                <motion.div
                  key={`ill-${current.id}`}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.94, y: 12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: -12 }}
                  transition={{ duration: 0.45, ease: 'easeOut' }}
                  className="w-full flex items-center justify-center"
                >
                  <SlideIllustration index={current.id} reduced={reducedMotion} />
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* Final Call To Action */}
        <section className="text-center space-y-5 pb-4">
          <h2 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {isSw
              ? 'Usiendeshe biashara kwa kubahatisha. Iendeshe kwa akili.'
              : "Don't run your business by guesswork. Run it with intelligence."}
          </h2>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/auth?mode=signup')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 min-h-[48px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-sm font-bold tracking-wide hover:opacity-90 transition-opacity shadow-sm"
            >
              <span>{isSw ? 'JISAJILI SASA' : 'REGISTER NOW'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => navigate('/auth?mode=signin')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 min-h-[48px] rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm font-bold tracking-wide hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <span>{isSw ? 'INGIA KWENYE AKAUNTI' : 'SIGN IN TO ACCOUNT'}</span>
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
