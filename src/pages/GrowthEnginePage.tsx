import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Minus,
  Package,
  Radar,
  Sparkles,
  Sun,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  computeGrowthRadarSnapshot,
  type GrowthRadarPeriod,
} from '../../shared/growthRadarEngine';
import {
  GrowthRadarCompletenessPanel,
  GrowthRadarExpenseBreakdown,
  GrowthRadarPeriodComparisonBars,
  GrowthRadarTrendChart,
} from '../components/growth/GrowthRadarCharts';
import { GrowthRadarBriefingPanel } from '../components/growth/GrowthRadarBriefingPanel';
import { GrowthRadarAdvisorPanel } from '../components/growth/GrowthRadarAdvisorPanel';
import { MoneyText } from '../components/ui/MoneyText';
import { logGrowthRadarAction } from '../services/firestoreService';

type RadarTab = 'overview' | 'signals' | 'briefings' | 'advisor' | 'goals';
type SignalProductFilter = 'rising' | 'slow' | 'shortages';

export function GrowthEnginePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    activeBusiness,
    products,
    sales,
    expenses,
    incomes,
    purchases,
    debts,
    customers,
    language,
    fmtMoney,
    fmtNum,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<RadarTab>('overview');
  const [period, setPeriod] = useState<GrowthRadarPeriod>('weekly');
  const [productFilter, setProductFilter] = useState<SignalProductFilter>('rising');
  const [expandedRecId, setExpandedRecId] = useState<string | null>(null);
  const [showHealthDetails, setShowHealthDetails] = useState(false);

  const snapshot = useMemo(() => {
    if (!activeBusiness?.id) return null;
    return computeGrowthRadarSnapshot({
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

  const handleActionNavigate = (path: string, actionEntity?: string, reason?: string) => {
    if (activeBusiness && user && actionEntity) {
      void logGrowthRadarAction({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        action: 'GROWTH_RADAR_RECOMMENDATION_OPENED',
        entityId: actionEntity,
        details: reason || `Navigated to ${path} from Growth Radar`,
      });
    }
    navigate(path);
  };

  if (!activeBusiness?.id || !snapshot) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 text-center space-y-4">
        <h1 className="text-xl font-display font-bold text-[#101B35] dark:text-white">
          {t('growthRadar.title')}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {t('growthRadar.insufficientDataBody')}
        </p>
        <button
          type="button"
          onClick={() => navigate('/dashboard')}
          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#101B35] text-white text-sm font-semibold"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t('growthRadar.backToDashboard')}</span>
        </button>
      </div>
    );
  }

  const {
    growthEngine,
    periods,
    dailyTrend14,
    expenseCategoriesMonth,
    risingDemand,
    slowMoving,
    stockShortages,
    debtRadar,
    anomalies,
    dataCompleteness,
    actionableRecommendations,
  } = snapshot;

  const { growthScore, customerRetention, weeklyChallenges } = growthEngine;
  const currentPeriodMetrics = periods[period];

  const TrendIcon =
    growthScore.trendDirection === 'up'
      ? TrendingUp
      : growthScore.trendDirection === 'down'
        ? TrendingDown
        : Minus;

  const activeProductSignals =
    productFilter === 'rising'
      ? risingDemand
      : productFilter === 'slow'
        ? slowMoving
        : stockShortages;

  const totalDebtAlerts =
    debtRadar.overdueReceivables.length +
    debtRadar.upcomingReceivables.length +
    debtRadar.overduePayables.length +
    debtRadar.upcomingPayables.length;

  const tabs: Array<{ id: RadarTab; label: string; icon: typeof Radar }> = [
    { id: 'overview', label: t('growthRadar.tabs.overview'), icon: Radar },
    { id: 'signals', label: t('growthRadar.tabs.signals'), icon: AlertTriangle },
    { id: 'briefings', label: t('growthRadar.tabs.briefings'), icon: Sun },
    { id: 'advisor', label: t('growthRadar.tabs.advisor'), icon: Sparkles },
    { id: 'goals', label: t('growthRadar.tabs.goals'), icon: Target },
  ];

  const deltaLabel = (delta: number | null) => {
    if (delta === null) return t('growthRadar.noBaseline');
    return `${delta > 0 ? '+' : ''}${delta}%`;
  };

  const deltaTone = (delta: number | null, invertGood = false) => {
    if (delta === null || delta === 0) return 'text-slate-500 dark:text-slate-400';
    const good = invertGood ? delta < 0 : delta > 0;
    return good ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400';
  };

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-5 pb-24">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#101B35] dark:text-slate-400 dark:hover:text-white min-h-[36px]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{t('growthRadar.backToDashboard')}</span>
          </button>
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#101B35] dark:bg-teal-950 text-teal-300 flex items-center justify-center shrink-0">
              <Radar className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-[#101B35] dark:text-white truncate">
                {t('growthRadar.title')}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                {t('growthRadar.subtitle')}
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setActiveTab('advisor')}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 shadow-xs transition-colors"
        >
          <Sparkles className="w-4 h-4" />
          <span>{t('growthRadar.askAdvisorCta')}</span>
        </button>
      </header>

      {/* Navigation Tabs */}
      <nav
        aria-label="Growth Radar sections"
        className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-3 px-3 sm:mx-0 sm:px-0 border-b border-slate-200 dark:border-slate-800"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2.5 min-h-[44px] text-xs sm:text-sm font-semibold whitespace-nowrap border-b-2 transition-colors ${
                active
                  ? 'border-[#079B87] text-[#101B35] dark:text-white'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-white'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#079B87] dark:text-teal-300' : ''}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Insufficient data banner when sparse */}
      {growthEngine.dataSufficiency !== 'sufficient' && (
        <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 text-xs sm:text-sm text-amber-900 dark:text-amber-200 space-y-1">
          <p className="font-semibold">{t('growthRadar.insufficientDataTitle')}</p>
          <p className="text-xs opacity-90">{t('growthRadar.insufficientDataBody')}</p>
        </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {/* Explainable Business Health Summary Card */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5 min-w-0">
                <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('growthRadar.health.title')}
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
                  {growthEngine.headlineInsight.text}
                </p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                  <span>{t('growthRadar.completeness.inlineLabel', { pct: dataCompleteness.overallPct })}</span>
                  <span className="inline-flex items-center gap-1">
                    <TrendIcon className="w-3.5 h-3.5" />
                    {t(`growthEngine.grades.${growthScore.grade}`)}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between md:justify-end gap-5 shrink-0 pt-3 md:pt-0 border-t md:border-t-0 border-slate-100 dark:border-slate-800">
                <div className="text-start md:text-end">
                  <div className="font-mono tabular-nums text-3xl font-bold text-[#101B35] dark:text-white leading-none">
                    {growthScore.available && growthScore.score !== null ? growthScore.score : '—'}
                    {growthScore.available && growthScore.score !== null && (
                      <span className="text-sm font-normal text-slate-400 ms-1">/ 100</span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {t('growthRadar.health.evidenceNote')}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowHealthDetails((v) => !v)}
                  aria-expanded={showHealthDetails}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <span>{t('growthRadar.health.explainBtn')}</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showHealthDetails ? 'rotate-180' : ''}`} />
                </button>
              </div>
            </div>

            {showHealthDetails && (
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {growthScore.factors.map((f) => (
                    <div
                      key={f.id}
                      className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-3 space-y-1.5 bg-slate-50/50 dark:bg-slate-950/40"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#101B35] dark:text-white">
                          {t(`growthEngine.factorLabels.${f.id}`)}
                        </span>
                        <span className="font-mono tabular-nums font-bold text-[#079B87] dark:text-teal-300">
                          {f.available && f.score !== null ? `${f.score}` : '—'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        {f.explanation}
                      </p>
                    </div>
                  ))}
                </div>
                <GrowthRadarCompletenessPanel
                  completeness={dataCompleteness}
                  onNavigate={(path) => handleActionNavigate(path, 'data_gap')}
                />
              </div>
            )}
          </section>

          {/* Period Switcher + KPI Row */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                {t('growthRadar.periods.heading')}
              </h2>
              <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                {(['daily', 'weekly', 'monthly'] as GrowthRadarPeriod[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPeriod(p)}
                    className={`px-3.5 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold transition-all ${
                      period === p
                        ? 'bg-white dark:bg-slate-900 text-[#101B35] dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-white'
                    }`}
                  >
                    {t(`growthRadar.periods.${p}`)}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 min-[380px]:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-1.5">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                  {t('growthRadar.kpis.sales')} ({currentPeriodMetrics.currentLabel})
                </p>
                <MoneyText
                  value={fmtMoney(currentPeriodMetrics.currentRevenue)}
                  size="kpi"
                  className="text-[#101B35] dark:text-white"
                />
                <p className={`text-[11px] font-mono tabular-nums break-words ${deltaTone(currentPeriodMetrics.revenueDeltaPct)}`}>
                  {deltaLabel(currentPeriodMetrics.revenueDeltaPct)} · {fmtNum(currentPeriodMetrics.currentOrders)} {t('growthRadar.kpis.orders')}
                </p>
              </div>

              <div className="min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-1.5">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                  {t('growthRadar.kpis.expenses')} ({currentPeriodMetrics.currentLabel})
                </p>
                <MoneyText
                  value={fmtMoney(currentPeriodMetrics.currentExpenses)}
                  size="kpi"
                  className="text-[#101B35] dark:text-white"
                />
                <p className={`text-[11px] font-mono tabular-nums break-words ${deltaTone(currentPeriodMetrics.expensesDeltaPct, true)}`}>
                  {deltaLabel(currentPeriodMetrics.expensesDeltaPct)} vs {currentPeriodMetrics.previousLabel.toLowerCase()}
                </p>
              </div>

              <div className="min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-1.5">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                  {t('growthRadar.kpis.netProfit')}
                </p>
                <MoneyText
                  value={
                    currentPeriodMetrics.currentNetProfit !== null
                      ? fmtMoney(currentPeriodMetrics.currentNetProfit)
                      : '—'
                  }
                  size="kpi"
                  className="text-[#101B35] dark:text-white"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                  {currentPeriodMetrics.profitReliable
                    ? t('growthRadar.kpis.profitVerified')
                    : t('growthRadar.kpis.profitNeedsCosts')}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('growthRadar.kpis.alerts')}
                </p>
                <p className="font-mono tabular-nums text-lg sm:text-xl font-bold text-[#101B35] dark:text-white">
                  {stockShortages.length + totalDebtAlerts}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {stockShortages.length} {t('growthRadar.kpis.stockShort')} · {totalDebtAlerts} {t('growthRadar.kpis.debtDue')}
                </p>
              </div>
            </div>
          </section>

          {/* Charts Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
              <GrowthRadarTrendChart points={dailyTrend14} fmtMoney={fmtMoney} fmtNum={fmtNum} />
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-6">
              <GrowthRadarPeriodComparisonBars metrics={currentPeriodMetrics} fmtMoney={fmtMoney} />
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                <GrowthRadarExpenseBreakdown categories={expenseCategoriesMonth} fmtMoney={fmtMoney} />
              </div>
            </div>
          </div>

          {/* Priority Actionable Recommendations */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                {t('growthRadar.recommendations.title')}
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {actionableRecommendations.length}
              </span>
            </div>

            {actionableRecommendations.length === 0 ? (
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 py-4">
                {t('growthRadar.recommendations.empty')}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {actionableRecommendations.slice(0, 6).map((rec) => {
                  const isOpen = expandedRecId === rec.id;
                  return (
                    <div key={rec.id} className="py-3 first:pt-1 last:pb-1 space-y-2">
                      <button
                        type="button"
                        onClick={() => setExpandedRecId(isOpen ? null : rec.id)}
                        className="w-full flex items-start justify-between gap-3 text-start"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[#101B35] dark:text-white">
                              {rec.title}
                            </span>
                            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              {rec.basis === 'actual' ? t('growthRadar.basis.actual') : t('growthRadar.basis.estimate')}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-300">
                            {rec.recommendation}
                          </p>
                        </div>
                        <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 mt-1 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                      </button>

                      {isOpen && (
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-2 text-xs">
                          <p className="text-slate-700 dark:text-slate-300">
                            <strong className="text-[#101B35] dark:text-white">{t('growthRadar.whyItMatters')}:</strong>{' '}
                            {rec.whyItMatters}
                          </p>
                          <p className="text-slate-500 dark:text-slate-400 font-mono text-[11px]">
                            {rec.evidence}
                          </p>
                          <button
                            type="button"
                            onClick={() => handleActionNavigate(rec.actionPath, rec.id, rec.title)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#079B87] dark:text-teal-300 hover:underline min-h-[36px]"
                          >
                            <span>{t('growthRadar.openModule')}</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: OPPORTUNITIES & RISKS */}
      {activeTab === 'signals' && (
        <div className="space-y-5">
          {/* Anomalies */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
            <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
              {t('growthRadar.anomalies.title')}
            </h2>
            {anomalies.length === 0 ? (
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                {t('growthRadar.anomalies.empty')}
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {anomalies.map((an) => (
                  <div
                    key={an.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#101B35] dark:text-white">
                        {an.title}
                      </h3>
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {an.basis === 'actual' ? t('growthRadar.basis.actual') : t('growthRadar.basis.estimate')}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {an.description}
                    </p>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {an.evidence}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleActionNavigate(an.actionPath, an.id, an.title)}
                        className="text-xs font-semibold text-[#079B87] dark:text-teal-300 hover:underline min-h-[36px] inline-flex items-center"
                      >
                        {t('growthRadar.openModule')} →
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Product Opportunities */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Package className="w-4 h-4 text-[#079B87] dark:text-teal-300" />
                <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('growthRadar.products.title')}
                </h2>
              </div>
              <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                {(
                  [
                    { id: 'rising', label: `${t('growthRadar.products.rising')} (${risingDemand.length})` },
                    { id: 'slow', label: `${t('growthRadar.products.slow')} (${slowMoving.length})` },
                    { id: 'shortages', label: `${t('growthRadar.products.shortages')} (${stockShortages.length})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setProductFilter(item.id)}
                    className={`px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                      productFilter === item.id
                        ? 'bg-white dark:bg-slate-900 text-[#101B35] dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {activeProductSignals.length === 0 ? (
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 py-4">
                {t(`growthRadar.products.empty_${productFilter}`)}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {activeProductSignals.slice(0, 12).map((p) => (
                  <div key={p.productId} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#101B35] dark:text-white">
                          {p.productName}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {p.basis === 'actual' ? t('growthRadar.basis.actual') : t('growthRadar.basis.estimate')}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300">{p.reason}</p>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                      <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {t('growthRadar.products.stockLabel')}: {fmtNum(p.currentStock)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleActionNavigate(p.actionPath, p.productId, p.productName)}
                        className="text-xs font-semibold text-[#079B87] dark:text-teal-300 hover:underline min-h-[36px] inline-flex items-center"
                      >
                        {t('growthRadar.openModule')} →
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Debt Radar */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-[#079B87] dark:text-teal-300" />
                <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('growthRadar.debts.title')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => handleActionNavigate('/debts', 'debt_radar')}
                className="text-xs font-semibold text-[#079B87] dark:text-teal-300 hover:underline"
              >
                {t('growthRadar.openModule')} →
              </button>
            </div>

            {totalDebtAlerts === 0 ? (
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                {t('growthRadar.debts.empty')}
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[
                  {
                    title: t('growthRadar.debts.overdueReceivables'),
                    total: debtRadar.totalOverdueReceivables,
                    items: debtRadar.overdueReceivables,
                  },
                  {
                    title: t('growthRadar.debts.upcomingReceivables'),
                    total: debtRadar.totalUpcomingReceivables,
                    items: debtRadar.upcomingReceivables,
                  },
                  {
                    title: t('growthRadar.debts.overduePayables'),
                    total: debtRadar.totalOverduePayables,
                    items: debtRadar.overduePayables,
                  },
                  {
                    title: t('growthRadar.debts.upcomingPayables'),
                    total: debtRadar.totalUpcomingPayables,
                    items: debtRadar.upcomingPayables,
                  },
                ]
                  .filter((g) => g.items.length > 0)
                  .map((group) => (
                    <div
                      key={group.title}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                        <span className="text-[#101B35] dark:text-white">{group.title}</span>
                        <span className="font-mono tabular-nums text-[#079B87] dark:text-teal-300">
                          {fmtMoney(group.total)}
                        </span>
                      </div>
                      <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                        {group.items.slice(0, 5).map((d) => (
                          <li key={d.debtId} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                            <span className="min-w-0 break-words">{d.counterpartyName}</span>
                            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 break-words text-end">
                              {fmtMoney(d.remainingBalance)} · {d.dueDate}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: MORNING & EVENING BRIEFINGS */}
      {activeTab === 'briefings' && (
        <GrowthRadarBriefingPanel
          snapshot={snapshot}
          user={user}
          onNavigate={(path) => handleActionNavigate(path, 'briefing_action')}
        />
      )}

      {/* TAB 4: AI BUSINESS ADVISOR */}
      {activeTab === 'advisor' && <GrowthRadarAdvisorPanel snapshot={snapshot} user={user} />}

      {/* TAB 5: GOALS & CUSTOMER RETENTION */}
      {activeTab === 'goals' && (
        <div className="space-y-5">
          {/* Weekly Challenges */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Target className="w-4 h-4 text-[#079B87] dark:text-teal-300" />
                <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('growthEngine.sections.challengesTitle')}
                </h2>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {growthEngine.challengesCompletedCount} / {growthEngine.challengesTotalCount}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {weeklyChallenges.map((c) => (
                <div
                  key={c.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#101B35] dark:text-white">
                      {c.title}
                    </h3>
                    {c.status === 'completed' && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{c.description}</p>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span>
                        {fmtNum(c.currentValue)} / {fmtNum(c.targetValue)} {c.unitLabel}
                      </span>
                      <span>{c.progressPct}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#079B87]"
                        style={{ width: `${Math.max(0, Math.min(100, c.progressPct))}%` }}
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleActionNavigate(c.actionPath, c.id, c.title)}
                    className="text-xs font-semibold text-[#079B87] dark:text-teal-300 hover:underline min-h-[36px] inline-flex items-center"
                  >
                    {t('growthRadar.openModule')} →
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Customer Retention */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#079B87] dark:text-teal-300" />
              <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                {t('growthEngine.sections.retentionTitle')}
              </h2>
            </div>

            {!customerRetention.hasEnoughData ? (
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                {t('growthEngine.emptyCustomers')}
              </p>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 p-3">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t('growthEngine.metrics.trackedBuyers')}
                    </p>
                    <p className="font-mono tabular-nums text-lg font-bold text-[#101B35] dark:text-white mt-0.5">
                      {fmtNum(customerRetention.totalTrackedBuyers)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 p-3">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t('growthEngine.metrics.repeatBuyers')}
                    </p>
                    <p className="font-mono tabular-nums text-lg font-bold text-[#101B35] dark:text-white mt-0.5">
                      {fmtNum(customerRetention.repeatBuyersCount)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 p-3">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t('growthEngine.metrics.repeatRate')}
                    </p>
                    <p className="font-mono tabular-nums text-lg font-bold text-[#079B87] dark:text-teal-300 mt-0.5">
                      {customerRetention.repeatRatePct !== null ? `${customerRetention.repeatRatePct}%` : '—'}
                    </p>
                  </div>
                </div>

                {customerRetention.topRepeatCustomers.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {t('growthEngine.repeatCustomersHeading')}
                    </h3>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {customerRetention.topRepeatCustomers.slice(0, 6).map((b) => (
                        <div key={b.customerKey} className="py-2 flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-[#101B35] dark:text-white truncate">
                            {b.customerName}
                          </span>
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {fmtNum(b.orderCount)} · {fmtMoney(b.totalSpent)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
