import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Minus,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { computeGrowthEngineSnapshot } from '../../../shared/growthEngine';

/**
 * Single compact summary card for the main Dashboard.
 * Advanced analytics, coaching, product opportunities, retention,
 * and weekly challenges live on the dedicated `/growth-engine` page.
 */
export function GrowthEngineCard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    activeBusiness,
    products,
    sales,
    expenses,
    incomes,
    purchases,
    debts,
    customers,
    language,
    canAccessModule,
  } = useAuth();

  const canView =
    canAccessModule('reports') ||
    canAccessModule('ai') ||
    canAccessModule('sales') ||
    canAccessModule('inventory') ||
    canAccessModule('finance');

  const snapshot = useMemo(() => {
    if (!activeBusiness?.id) return null;
    return computeGrowthEngineSnapshot({
      businessId: activeBusiness.id,
      businessName: activeBusiness.name,
      currency: activeBusiness.currency,
      timezone: activeBusiness.timezone,
      language,
      products,
      sales,
      expenses,
      incomes,
      purchases,
      debts,
      customers,
    });
  }, [
    activeBusiness?.id,
    activeBusiness?.name,
    activeBusiness?.currency,
    activeBusiness?.timezone,
    language,
    products,
    sales,
    expenses,
    incomes,
    purchases,
    debts,
    customers,
  ]);

  if (!canView || !activeBusiness?.id || !snapshot) {
    return null;
  }

  const { growthScore, headlineInsight, salesTrend } = snapshot;

  const TrendIcon =
    growthScore.trendDirection === 'up'
      ? TrendingUp
      : growthScore.trendDirection === 'down'
        ? TrendingDown
        : Minus;

  const indicatorColor =
    growthScore.grade === 'strong'
      ? 'text-emerald-700 dark:text-emerald-400'
      : growthScore.grade === 'needs_attention'
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-[#101B35] dark:text-slate-100';

  const trendText =
    salesTrend.revenueDeltaPct !== null
      ? `${salesTrend.revenueDeltaPct > 0 ? '+' : ''}${salesTrend.revenueDeltaPct}% · ${t(`growthEngine.trends.${growthScore.trendDirection}`)}`
      : t(`growthEngine.grades.${growthScore.grade}`);

  return (
    <section
      aria-label={t('growthEngine.title')}
      className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-[0_2px_10px_rgba(16,27,53,0.04)]"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200/80 dark:border-teal-800/80 text-[#079B87] dark:text-teal-300 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-display font-bold tracking-tight text-[#101B35] dark:text-white leading-tight">
                {t('growthEngine.title')}
              </h2>
              <span className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                {t('growthEngine.subtitle')}
              </span>
            </div>
          </div>

          <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed max-w-3xl">
            {headlineInsight.text}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between md:justify-end gap-4 shrink-0 pt-3 md:pt-0 border-t md:border-t-0 border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className={`text-end ${indicatorColor}`}>
              <div className="flex items-baseline gap-1 font-mono tabular-nums">
                <span className="text-xl sm:text-2xl font-bold leading-none">
                  {growthScore.available && growthScore.score !== null
                    ? growthScore.score
                    : '—'}
                </span>
                {growthScore.available && growthScore.score !== null && (
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {t('growthEngine.scoreOutOf')}
                  </span>
                )}
              </div>
              <div className="flex items-center justify-end gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400 mt-1 whitespace-nowrap">
                <TrendIcon className="w-3 h-3 shrink-0" />
                <span>{trendText}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate('/growth-engine')}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 shadow-xs active:scale-[0.98] transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40"
          >
            <span>{t('growthEngine.ctaButton')}</span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>
        </div>
      </div>
    </section>
  );
}
