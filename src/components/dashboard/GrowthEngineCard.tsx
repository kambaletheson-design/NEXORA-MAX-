import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Lock,
  Minus,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { computeGrowthEngineSnapshot } from '../../../shared/growthEngine';

/**
 * Compact summary card for the Dashboard (Home and Analytics views).
 * Displays genuine Firestore-derived Growth Radar insights and the
 * workspace's actual plan/role access status without altering entitlements.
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
    if (!activeBusiness?.id || !canView) return null;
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
    canView,
    language,
    products,
    sales,
    expenses,
    incomes,
    purchases,
    debts,
    customers,
  ]);

  if (!activeBusiness?.id) {
    return null;
  }

  const planCode = (activeBusiness.subscriptionPlan || 'free').toLowerCase();
  const statusCode = (activeBusiness.subscriptionStatus || 'active').toLowerCase();
  const planLabel = planCode.charAt(0).toUpperCase() + planCode.slice(1);
  const statusLabel = statusCode.replace(/_/g, ' ');
  const accessSummary = canView
    ? `${planLabel} · ${statusLabel}`
    : t('growthRadar.restrictedAccess');

  if (!canView || !snapshot) {
    return (
      <section
        aria-label={t('growthRadar.title')}
        className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-[20px] p-4 sm:p-5 shadow-[0_2px_10px_rgba(16,27,53,0.04)] flex flex-col justify-between gap-3"
      >
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center shrink-0">
            <Lock className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-display font-bold text-[#101B35] dark:text-white leading-tight">
              {t('growthRadar.title')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {accessSummary}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate('/plans')}
          className="min-h-[44px] w-full sm:w-auto self-start inline-flex items-center justify-center gap-2 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#101B35] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <span>{t('growthRadar.viewAccessStatus')}</span>
          <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" aria-hidden="true" />
        </button>
      </section>
    );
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
      aria-label={t('growthRadar.title')}
      className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-[20px] p-4 sm:p-5 shadow-[0_4px_20px_rgba(16,27,53,0.06)] flex flex-col justify-between gap-4 h-full"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200/80 dark:border-teal-800/80 text-[#079B87] dark:text-teal-300 flex items-center justify-center shrink-0">
            <TrendingUp className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-display font-bold tracking-tight text-[#101B35] dark:text-white leading-tight truncate">
              {t('growthRadar.title')}
            </h2>
            <p className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate mt-0.5 capitalize">
              {accessSummary}
            </p>
          </div>
        </div>

        <div className={`text-end shrink-0 ${indicatorColor}`}>
          <div className="flex items-baseline justify-end gap-1 font-mono tabular-nums">
            <span className="text-xl sm:text-2xl font-bold leading-none">
              {growthScore.available && growthScore.score !== null
                ? growthScore.score
                : '—'}
            </span>
            {growthScore.available && growthScore.score !== null && (
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {t('growthEngine.scoreOutOf')}
              </span>
            )}
          </div>
          <div className="flex items-center justify-end gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400 mt-1 whitespace-nowrap">
            <TrendIcon className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>{trendText}</span>
          </div>
        </div>
      </div>

      <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed line-clamp-2">
        {headlineInsight.text}
      </p>

      <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 mt-auto">
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
          {t('growthRadar.subtitle')}
        </span>
        <button
          type="button"
          onClick={() => navigate('/growth-radar')}
          className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-bold whitespace-nowrap shrink-0 shadow-xs active:scale-[0.98] transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40"
        >
          <span>{t('growthRadar.ctaButton')}</span>
          <ArrowRight className="w-3.5 h-3.5 shrink-0 rtl:rotate-180" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
