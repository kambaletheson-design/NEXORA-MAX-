import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  BarChart3,
  Bot,
  ChevronLeft,
  ChevronRight,
  Package,
  ShieldCheck,
  Store,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { NexoraLogoMark } from '../components/layout/NexoraLogo';
import { HeaderLanguageToggle } from '../components/layout/HeaderLanguageToggle';

const SLIDE_INTERVAL_MS = 4500;
const SLIDE_IDS = [0, 1, 2, 3, 4] as const;

function SlideIllustration({ index, reduced }: { index: number; reduced: boolean }) {
  const subtleLift = reduced ? {} : { y: [0, -4, 0] };
  const liftTransition = { duration: 4, repeat: Infinity, ease: 'easeInOut' as const };

  const cards = [
    {
      icon: Store,
      accent: 'text-[#079B87]',
      bg: 'bg-[#079B87]/15 border-[#079B87]/35',
      blocks: [
        { w: 'w-24', h: 'h-2.5', tone: 'bg-white/75' },
        { w: 'w-36', h: 'h-2', tone: 'bg-teal-300/60' },
        { w: 'w-28', h: 'h-2', tone: 'bg-white/25' },
      ],
      bars: ['h-8', 'h-12', 'h-16', 'h-11', 'h-20'],
    },
    {
      icon: BarChart3,
      accent: 'text-sky-300',
      bg: 'bg-sky-500/15 border-sky-400/35',
      blocks: [
        { w: 'w-28', h: 'h-2.5', tone: 'bg-white/75' },
        { w: 'w-20', h: 'h-2', tone: 'bg-sky-300/60' },
        { w: 'w-32', h: 'h-2', tone: 'bg-white/25' },
      ],
      bars: ['h-10', 'h-14', 'h-9', 'h-16', 'h-14'],
    },
    {
      icon: Package,
      accent: 'text-amber-300',
      bg: 'bg-amber-500/15 border-amber-400/35',
      blocks: [
        { w: 'w-24', h: 'h-2.5', tone: 'bg-white/75' },
        { w: 'w-32', h: 'h-2', tone: 'bg-amber-300/60' },
        { w: 'w-20', h: 'h-2', tone: 'bg-white/25' },
      ],
      bars: ['h-12', 'h-10', 'h-14', 'h-12', 'h-16'],
    },
    {
      icon: ShieldCheck,
      accent: 'text-emerald-300',
      bg: 'bg-emerald-500/15 border-emerald-400/35',
      blocks: [
        { w: 'w-32', h: 'h-2.5', tone: 'bg-white/75' },
        { w: 'w-24', h: 'h-2', tone: 'bg-emerald-300/60' },
        { w: 'w-28', h: 'h-2', tone: 'bg-white/25' },
      ],
      bars: ['h-9', 'h-13', 'h-15', 'h-17', 'h-18'],
    },
    {
      icon: Bot,
      accent: 'text-teal-200',
      bg: 'bg-[#079B87]/20 border-teal-300/35',
      blocks: [
        { w: 'w-28', h: 'h-2.5', tone: 'bg-white/75' },
        { w: 'w-36', h: 'h-2', tone: 'bg-teal-200/60' },
        { w: 'w-24', h: 'h-2', tone: 'bg-white/25' },
      ],
      bars: ['h-11', 'h-15', 'h-12', 'h-18', 'h-16'],
    },
  ];

  const meta = cards[index] || cards[0];
  const Icon = meta.icon;

  return (
    <motion.div
      animate={subtleLift}
      transition={liftTransition}
      aria-hidden="true"
      className="w-full max-w-[340px] rounded-2xl border border-white/12 bg-[#101B35] p-6 space-y-6"
    >
      <div className="flex items-center gap-4">
        <div className={`w-14 h-14 rounded-2xl border flex items-center justify-center shrink-0 ${meta.bg}`}>
          <Icon className={`w-7 h-7 ${meta.accent}`} strokeWidth={1.9} />
        </div>
        <div className="space-y-2 flex-1 min-w-0">
          {meta.blocks.map((b, i) => (
            <div key={i} className={`${b.w} max-w-full ${b.h} rounded-full ${b.tone}`} />
          ))}
        </div>
      </div>

      {/* Abstract calm layout bars — zero fabricated figures */}
      <div className="h-24 rounded-xl bg-white/[0.04] border border-white/10 px-4 pb-3 pt-4 flex items-end justify-between gap-2.5">
        {meta.bars.map((heightClass, i) => (
          <motion.div
            key={`${index}-${i}`}
            initial={reduced ? false : { scaleY: 0.25, opacity: 0.5 }}
            animate={{ scaleY: 1, opacity: 1 }}
            transition={{ duration: 0.4, delay: i * 0.05 }}
            style={{ transformOrigin: 'bottom' }}
            className={`flex-1 rounded-t-md ${heightClass} ${
              i === meta.bars.length - 1 ? 'bg-[#079B87]' : 'bg-white/20'
            }`}
          />
        ))}
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        <div className="h-8 rounded-lg bg-white/[0.06] border border-white/10" />
        <div className="h-8 rounded-lg bg-white/[0.06] border border-white/10" />
        <div className="h-8 rounded-lg bg-[#079B87]/20 border border-[#079B87]/40" />
      </div>
    </motion.div>
  );
}

export function WelcomePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const reducedMotion = Boolean(useReducedMotion());
  const { language, changeLanguage } = useAuth();
  const [activeSlide, setActiveSlide] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % SLIDE_IDS.length);
    }, SLIDE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [paused]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isRtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
      if (e.key === 'ArrowRight') {
        setActiveSlide((prev) =>
          isRtl
            ? (prev - 1 + SLIDE_IDS.length) % SLIDE_IDS.length
            : (prev + 1) % SLIDE_IDS.length,
        );
      } else if (e.key === 'ArrowLeft') {
        setActiveSlide((prev) =>
          isRtl
            ? (prev + 1) % SLIDE_IDS.length
            : (prev - 1 + SLIDE_IDS.length) % SLIDE_IDS.length,
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const currentId = SLIDE_IDS[activeSlide];
  const handlePrev = () => setActiveSlide((prev) => (prev - 1 + SLIDE_IDS.length) % SLIDE_IDS.length);
  const handleNext = () => setActiveSlide((prev) => (prev + 1) % SLIDE_IDS.length);

  return (
    <div className="min-h-screen bg-[#0B142A] text-white flex flex-col selection:bg-[#079B87] selection:text-white">
      {/* Header */}
      <header className="w-full max-w-5xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <NexoraLogoMark className="w-10 h-10 rounded-xl shrink-0" />
          <div className="min-w-0">
            <div className="font-display font-bold text-lg tracking-tight leading-none text-white">
              NEXORA <span className="text-[#079B87]">MAX</span>
            </div>
            <div className="text-[11px] text-slate-300 mt-1 truncate">
              {t('tagline')}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <HeaderLanguageToggle
            language={language}
            onSelect={(code) => void changeLanguage(code)}
            ariaLabel={t('common.language')}
            darkSurface
          />
          <button
            type="button"
            onClick={() => navigate('/auth?mode=signin')}
            className="min-h-[44px] inline-flex items-center px-3.5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-white transition-colors whitespace-nowrap"
          >
            {t('welcomeSlides.skipIntro')}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main
        className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-4 sm:py-8 flex flex-col justify-center gap-8"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        <section className="rounded-2xl border border-white/10 bg-[#101B35]/80 p-6 sm:p-10">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-center">
            <div className="space-y-5 text-center lg:text-start">
              <AnimatePresence mode="wait">
                <motion.div
                  key={`text-${currentId}-${language}`}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
                  transition={{ duration: 0.28, ease: 'easeOut' }}
                  className="space-y-3"
                >
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#4FD1C5]">
                    {t(`welcomeSlides.slides.s${currentId}Badge`)}
                  </p>
                  <h1 className="text-2xl sm:text-4xl font-display font-bold tracking-tight text-white leading-tight">
                    {t(`welcomeSlides.slides.s${currentId}Title`)}
                  </h1>
                  <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-lg mx-auto lg:mx-0">
                    {t(`welcomeSlides.slides.s${currentId}Subtitle`)}
                  </p>
                </motion.div>
              </AnimatePresence>

              {/* Primary CTAs always visible on every slide for fast onboarding */}
              <div className="pt-1 flex flex-col sm:flex-row items-stretch sm:items-center justify-center lg:justify-start gap-3">
                <button
                  type="button"
                  onClick={() => navigate('/auth?mode=signup')}
                  className="min-h-[48px] inline-flex items-center justify-center gap-2 px-6 rounded-xl bg-[#079B87] hover:bg-[#068876] text-white text-sm font-semibold transition-colors"
                >
                  <span>{t('welcomeSlides.registerNow')}</span>
                  <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/auth?mode=signin')}
                  className="min-h-[48px] inline-flex items-center justify-center px-6 rounded-xl border border-white/20 bg-white/5 hover:bg-white/10 text-white text-sm font-semibold transition-colors"
                >
                  {t('welcomeSlides.signIn')}
                </button>
              </div>

              {/* Slide Navigation */}
              <div className="pt-2 flex items-center justify-center lg:justify-start gap-2.5">
                <button
                  type="button"
                  onClick={handlePrev}
                  aria-label={t('welcomeSlides.prevSlide')}
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-white transition-colors"
                >
                  <ChevronLeft className="w-4 h-4 rtl:rotate-180" />
                </button>

                <div className="flex items-center gap-2 px-1" role="tablist">
                  {SLIDE_IDS.map((sId) => {
                    const isActive = activeSlide === sId;
                    return (
                      <button
                        key={sId}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-label={`${sId + 1} / ${SLIDE_IDS.length}`}
                        onClick={() => setActiveSlide(sId)}
                        className={`h-2.5 rounded-full transition-all ${
                          isActive ? 'w-8 bg-[#079B87]' : 'w-2.5 bg-white/25 hover:bg-white/45'
                        }`}
                      />
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={handleNext}
                  aria-label={t('welcomeSlides.nextSlide')}
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-white transition-colors"
                >
                  <ChevronRight className="w-4 h-4 rtl:rotate-180" />
                </button>

                <span className="text-xs font-mono text-slate-400 ms-1">
                  0{activeSlide + 1}/0{SLIDE_IDS.length}
                </span>
              </div>
            </div>

            {/* Clean Illustration Panel */}
            <div className="hidden sm:flex items-center justify-center">
              <AnimatePresence mode="wait">
                <motion.div
                  key={`ill-${currentId}`}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.97 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
                  transition={{ duration: 0.28, ease: 'easeOut' }}
                  className="w-full flex items-center justify-center"
                >
                  <SlideIllustration index={currentId} reduced={reducedMotion} />
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </section>

        <footer className="text-center space-y-3 pb-2">
          <p className="text-sm font-medium text-slate-200">
            {t('welcomeSlides.footerHeadline')}
          </p>
          <div className="pt-2 border-t border-white/10 text-xs text-slate-400">
            <Link
              to="/privacy-policy"
              className="text-slate-300 hover:text-[#4FD1C5] hover:underline transition-colors inline-flex items-center min-h-[44px] px-2"
            >
              {t('privacyPolicy.linkLabel')}
            </Link>
          </div>
        </footer>
      </main>
    </div>
  );
}
