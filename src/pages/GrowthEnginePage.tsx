import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  ArrowRight,
  Brain,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Minus,
  Package,
  RefreshCw,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { computeGrowthEngineSnapshot } from '../../shared/growthEngine';
import { requestNexoraAiChat } from '../lib/aiClient';
import { AiFormattedMessage } from '../components/ai/AiFormattedMessage';

type SectionId = 'score' | 'coach' | 'products' | 'retention' | 'challenges';
type ProductTab = 'best' | 'declining' | 'restock';

function ExpandableSection({
  id,
  indexLabel,
  title,
  subtitle,
  meta,
  icon,
  open,
  onToggle,
  children,
}: {
  id: SectionId;
  indexLabel: string;
  title: string;
  subtitle: string;
  meta?: string;
  icon: ReactNode;
  open: boolean;
  onToggle: (id: SectionId) => void;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={`growth-section-${id}`}
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
    >
      <button
        type="button"
        onClick={() => onToggle(id)}
        aria-expanded={open}
        className="w-full px-4 sm:px-6 py-4 flex items-center justify-between gap-4 text-start hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#079B87]/40"
      >
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-[#101B35] dark:text-teal-300 flex items-center justify-center shrink-0 mt-0.5">
            {icon}
          </div>
          <div className="min-w-0">
            <h2
              id={`growth-section-${id}`}
              className="text-sm sm:text-base font-display font-bold text-[#101B35] dark:text-white"
            >
              {indexLabel} {title}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {subtitle}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {meta && (
            <span className="hidden sm:inline text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
              {meta}
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 text-slate-500 dark:text-slate-400 transition-transform duration-200 ${
              open ? 'rotate-180' : ''
            }`}
          />
        </div>
      </button>

      {open && (
        <div className="px-4 sm:px-6 pb-5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-5">
          {children}
        </div>
      )}
    </section>
  );
}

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

  const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>({
    score: true,
    coach: true,
    products: false,
    retention: false,
    challenges: false,
  });
  const [productTab, setProductTab] = useState<ProductTab>('best');

  const [coachAiReply, setCoachAiReply] = useState<string | null>(null);
  const [coachAiError, setCoachAiError] = useState<string | null>(null);
  const [coachAiLoading, setCoachAiLoading] = useState(false);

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

  const toggleSection = (id: SectionId) => {
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleAskAiCoach = async () => {
    if (!user || !activeBusiness?.id || !snapshot || coachAiLoading) return;
    setOpenSections((prev) => ({ ...prev, coach: true }));
    setCoachAiLoading(true);
    setCoachAiError(null);

    const promptByLang =
      language === 'sw'
        ? 'Kulingana na takwimu halisi za NEXORA GROWTH ENGINE za biashara yangu, nipe ushauri mfupi na wa vitendo wa kukuza mauzo, kulinda faida, kusimamia stoo na kukusanya madeni wiki hii.'
        : language === 'fr'
          ? 'À partir des données réelles de NEXORA GROWTH ENGINE pour mon entreprise, donne-moi des recommandations pratiques et concises pour développer les ventes, protéger la marge, gérer le stock et recouvrer les créances cette semaine.'
          : 'Based strictly on my real NEXORA GROWTH ENGINE business snapshot, give concise, practical coaching on what is improving, the main risk to fix first, and the top 3 concrete actions I should take this week.';

    try {
      const res = await requestNexoraAiChat({
        user,
        businessId: activeBusiness.id,
        language,
        message: promptByLang,
        history: [],
        businessContext: snapshot.aiContextSnapshot,
      });
      if (res.ok) {
        setCoachAiReply(res.reply);
      } else {
        setCoachAiError(res.errorMessage || t('growthEngine.coachError'));
      }
    } catch {
      setCoachAiError(t('growthEngine.coachError'));
    } finally {
      setCoachAiLoading(false);
    }
  };

  if (!activeBusiness?.id || !snapshot) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12 text-center space-y-4">
        <h1 className="text-xl font-display font-bold text-[#101B35] dark:text-white">
          {t('growthEngine.title')}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {t('growthEngine.insufficientDataBody')}
        </p>
        <button
          type="button"
          onClick={() => navigate('/dashboard')}
          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg bg-[#101B35] text-white text-sm font-semibold"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t('growthEngine.backToDashboard')}</span>
        </button>
      </div>
    );
  }

  const {
    growthScore,
    salesTrend,
    coachInsights,
    productOpportunities,
    customerRetention,
    weeklyChallenges,
  } = snapshot;

  const maxDailyRevenue = Math.max(
    1,
    ...salesTrend.dailySeries.map((d) => Math.max(d.currentRevenue, d.prevRevenue)),
  );
  const hasDailyBars = salesTrend.dailySeries.some(
    (d) => d.currentRevenue > 0 || d.prevRevenue > 0,
  );

  const activeProductList =
    productTab === 'best'
      ? productOpportunities.bestSelling
      : productTab === 'declining'
        ? productOpportunities.declining
        : productOpportunities.restock;

  const TrendIcon =
    growthScore.trendDirection === 'up'
      ? TrendingUp
      : growthScore.trendDirection === 'down'
        ? TrendingDown
        : Minus;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1.5 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-[#079B87] dark:hover:text-teal-400 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{t('growthEngine.backToDashboard')}</span>
          </button>
          <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-[#101B35] dark:text-white">
            {t('growthEngine.title')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            {t('growthEngine.subtitle')}
            <span aria-hidden="true"> · </span>
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {activeBusiness.name}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleAskAiCoach()}
          disabled={coachAiLoading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg bg-[#079B87] hover:bg-[#068271] text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 disabled:opacity-60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]/40"
        >
          {coachAiLoading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Brain className="w-4 h-4" />
          )}
          <span>{t('growthEngine.askCoachBtn')}</span>
        </button>
      </header>

      {/* Honest Insufficient Data Notice */}
      {snapshot.dataSufficiency !== 'sufficient' && (
        <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-1">
          <h2 className="text-sm font-semibold text-[#101B35] dark:text-white">
            {t('growthEngine.insufficientDataTitle')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {t('growthEngine.insufficientDataBody')}
          </p>
        </div>
      )}

      {/* A. Business Growth Score */}
      <ExpandableSection
        id="score"
        indexLabel="A."
        title={t('growthEngine.sections.growthScoreTitle')}
        subtitle={t('growthEngine.sections.growthScoreSubtitle')}
        meta={
          growthScore.available && growthScore.score !== null
            ? `${growthScore.score} ${t('growthEngine.scoreOutOf')}`
            : t('growthEngine.buildingData')
        }
        icon={<TrendingUp className="w-4 h-4" />}
        open={openSections.score}
        onToggle={toggleSection}
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
          {/* Score readout */}
          <div className="md:col-span-4 space-y-3">
            <div className="flex items-baseline gap-2 font-mono tabular-nums">
              <span className="text-4xl font-bold text-[#101B35] dark:text-white">
                {growthScore.available && growthScore.score !== null ? growthScore.score : '—'}
              </span>
              {growthScore.available && growthScore.score !== null && (
                <span className="text-sm text-slate-500 dark:text-slate-400">
                  {t('growthEngine.scoreOutOf')}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <TrendIcon className="w-4 h-4 text-[#079B87]" />
              <span>{t(`growthEngine.grades.${growthScore.grade}`)}</span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#079B87] transition-transform origin-left"
                style={{
                  width: `${growthScore.available && growthScore.score !== null ? growthScore.score : 0}%`,
                }}
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {t('growthEngine.scoreNote')}
            </p>
          </div>

          {/* Sales Trend Summary & Daily Bars */}
          <div className="md:col-span-8 space-y-4">
            <div className="grid grid-cols-3 gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {t('growthEngine.metrics.thisWeekSales')}
                </div>
                <div className="text-sm sm:text-base font-mono font-bold tabular-nums text-[#101B35] dark:text-white mt-0.5">
                  {fmtMoney(salesTrend.currentWeekRevenue)}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {fmtNum(salesTrend.currentWeekOrders)} {t('growthEngine.metrics.orders')}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {t('growthEngine.metrics.prevWeekSales')}
                </div>
                <div className="text-sm sm:text-base font-mono font-bold tabular-nums text-slate-700 dark:text-slate-200 mt-0.5">
                  {fmtMoney(salesTrend.prevWeekRevenue)}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {fmtNum(salesTrend.prevWeekOrders)} {t('growthEngine.metrics.orders')}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {t('growthEngine.metrics.monthSales')}
                </div>
                <div className="text-sm sm:text-base font-mono font-bold tabular-nums text-[#101B35] dark:text-white mt-0.5">
                  {fmtMoney(salesTrend.monthRevenue)}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {salesTrend.revenueDeltaPct !== null
                    ? `${salesTrend.revenueDeltaPct > 0 ? '+' : ''}${salesTrend.revenueDeltaPct}%`
                    : '—'}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                {t('growthEngine.salesChartTitle')}
              </h3>
              {hasDailyBars ? (
                <div className="grid grid-cols-7 gap-2 items-end h-28 pt-2">
                  {salesTrend.dailySeries.map((day) => {
                    const currH = Math.max(2, Math.round((day.currentRevenue / maxDailyRevenue) * 84));
                    const prevH = Math.max(2, Math.round((day.prevRevenue / maxDailyRevenue) * 84));
                    return (
                      <div key={day.date} className="flex flex-col items-center gap-1.5">
                        <div className="w-full flex items-end justify-center gap-1 h-24">
                          <div
                            title={`${t('growthEngine.metrics.prevWeekSales')}: ${fmtMoney(day.prevRevenue)}`}
                            className="w-2 sm:w-2.5 rounded-t bg-slate-200 dark:bg-slate-700"
                            style={{ height: `${prevH}px` }}
                          />
                          <div
                            title={`${t('growthEngine.metrics.thisWeekSales')}: ${fmtMoney(day.currentRevenue)}`}
                            className="w-2 sm:w-2.5 rounded-t bg-[#079B87]"
                            style={{ height: `${currH}px` }}
                          />
                        </div>
                        <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {day.date.slice(5)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                  {t('growthEngine.noChartData')}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Factor breakdown */}
        <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
          {growthScore.factors.map((factor) => (
            <div
              key={factor.id}
              className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-semibold text-[#101B35] dark:text-slate-100">
                  <span>{t(`growthEngine.factorLabels.${factor.id}`)}</span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                    ·
                  </span>
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {t(`growthEngine.statuses.${factor.status}`)}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {factor.explanation}
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums text-xs">
                <span className="text-slate-600 dark:text-slate-300">{factor.valueLabel}</span>
                <span className="font-bold text-[#101B35] dark:text-white w-12 text-end">
                  {factor.score !== null ? `${factor.score}` : '—'}
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* Improving vs Attention summary */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-2">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              {t('growthEngine.improvingHeading')}
            </h3>
            {growthScore.whatIsImproving.length > 0 ? (
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                {growthScore.whatIsImproving.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('growthEngine.noneYet')}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-amber-700 dark:text-amber-400">
              {t('growthEngine.attentionHeading')}
            </h3>
            {growthScore.whatNeedsAttention.length > 0 ? (
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                {growthScore.whatNeedsAttention.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('growthEngine.noneYet')}
              </p>
            )}
          </div>
        </div>
      </ExpandableSection>

      {/* B. AI Business Coach */}
      <ExpandableSection
        id="coach"
        indexLabel="B."
        title={t('growthEngine.sections.coachTitle')}
        subtitle={t('growthEngine.sections.coachSubtitle')}
        meta={`${coachInsights.length}`}
        icon={<Brain className="w-4 h-4" />}
        open={openSections.coach}
        onToggle={toggleSection}
      >
        {(coachAiLoading || coachAiReply || coachAiError) && (
          <div className="bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-lg p-4 space-y-2.5">
            {coachAiLoading && (
              <div className="flex items-center gap-2 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                <Loader2 className="w-4 h-4 animate-spin text-[#079B87]" />
                <span>{t('growthEngine.coachThinking')}</span>
              </div>
            )}
            {coachAiError && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-rose-700 dark:text-rose-400">
                <span>{coachAiError}</span>
                <button
                  type="button"
                  onClick={() => void handleAskAiCoach()}
                  className="inline-flex items-center gap-1 font-semibold underline"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t('common.retry')}</span>
                </button>
              </div>
            )}
            {coachAiReply && !coachAiLoading && (
              <div className="space-y-3">
                <AiFormattedMessage text={coachAiReply} />
                <button
                  type="button"
                  onClick={() => navigate('/ai?tab=chat')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#079B87] dark:text-teal-400 hover:underline"
                >
                  <span>{t('growthEngine.openAiChat')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {coachInsights.map((rec) => (
            <div key={rec.id} className="py-4 first:pt-1 last:pb-1 space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
                  {rec.title}
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {rec.evidence}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                {rec.recommendation}
              </p>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    {t('growthEngine.whyItMatters')}:
                  </span>{' '}
                  {rec.whyItMatters}
                </p>
                <button
                  type="button"
                  onClick={() => navigate(rec.actionPath)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#079B87] dark:text-teal-400 hover:underline shrink-0 whitespace-nowrap"
                >
                  <span>{t('growthEngine.openModule')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </ExpandableSection>

      {/* C. Smart Product Opportunities */}
      <ExpandableSection
        id="products"
        indexLabel="C."
        title={t('growthEngine.sections.productsTitle')}
        subtitle={t('growthEngine.sections.productsSubtitle')}
        meta={`${productOpportunities.restock.length}`}
        icon={<Package className="w-4 h-4" />}
        open={openSections.products}
        onToggle={toggleSection}
      >
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg max-w-full overflow-x-auto">
          {(['best', 'declining', 'restock'] as ProductTab[]).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setProductTab(tab)}
              className={`px-3 py-2 min-h-[38px] text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                productTab === tab
                  ? 'bg-white dark:bg-slate-900 text-[#101B35] dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-white'
              }`}
            >
              {t(`growthEngine.productTabs.${tab}`)}
            </button>
          ))}
        </div>

        {activeProductList.length === 0 ? (
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 py-3">
            {productTab === 'best'
              ? t('growthEngine.emptyBest')
              : productTab === 'declining'
                ? t('growthEngine.emptyDeclining')
                : t('growthEngine.emptyRestock')}
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {activeProductList.map((prod) => (
              <div
                key={prod.productId}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-sm font-semibold text-[#101B35] dark:text-white truncate">
                    {prod.productName}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {fmtNum(prod.unitsSold)} {t('growthEngine.unitsSold')}
                    {prod.currentStock !== null && (
                      <>
                        <span aria-hidden="true"> · </span>
                        {t('growthEngine.inStock')}: {fmtNum(prod.currentStock)}
                      </>
                    )}
                    {prod.daysOfCover !== null && (
                      <>
                        <span aria-hidden="true"> · </span>
                        {fmtNum(prod.daysOfCover)} {t('growthEngine.daysCover')}
                      </>
                    )}
                  </div>
                </div>
                <div className="text-start sm:text-end font-mono tabular-nums shrink-0">
                  <div className="text-sm font-bold text-[#101B35] dark:text-white">
                    {fmtMoney(prod.revenue)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {prod.revenueDeltaPct !== null
                      ? `${prod.revenueDeltaPct > 0 ? '+' : ''}${Math.round(prod.revenueDeltaPct)}%`
                      : prod.minStockLevel !== null
                        ? `${t('growthEngine.minThreshold')}: ${fmtNum(prod.minStockLevel)}`
                        : '—'}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </ExpandableSection>

      {/* D. Customer Retention Insights */}
      <ExpandableSection
        id="retention"
        indexLabel="D."
        title={t('growthEngine.sections.retentionTitle')}
        subtitle={t('growthEngine.sections.retentionSubtitle')}
        meta={
          customerRetention.repeatRatePct !== null
            ? `${customerRetention.repeatRatePct}%`
            : '—'
        }
        icon={<Users className="w-4 h-4" />}
        open={openSections.retention}
        onToggle={toggleSection}
      >
        <div className="grid grid-cols-3 gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {t('growthEngine.metrics.trackedBuyers')}
            </div>
            <div className="text-lg font-mono font-bold tabular-nums text-[#101B35] dark:text-white mt-0.5">
              {fmtNum(customerRetention.totalTrackedBuyers)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {t('growthEngine.metrics.repeatBuyers')}
            </div>
            <div className="text-lg font-mono font-bold tabular-nums text-[#101B35] dark:text-white mt-0.5">
              {fmtNum(customerRetention.repeatBuyersCount)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {t('growthEngine.metrics.repeatRate')}
            </div>
            <div className="text-lg font-mono font-bold tabular-nums text-[#079B87] dark:text-teal-400 mt-0.5">
              {customerRetention.repeatRatePct !== null
                ? `${customerRetention.repeatRatePct}%`
                : '—'}
            </div>
          </div>
        </div>

        {!customerRetention.hasEnoughData ? (
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            {t('growthEngine.emptyCustomers')}
          </p>
        ) : (
          <div className="space-y-4">
            {customerRetention.topRepeatCustomers.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  {t('growthEngine.repeatCustomersHeading')}
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {customerRetention.topRepeatCustomers.map((c) => (
                    <div
                      key={c.customerKey}
                      className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#101B35] dark:text-white truncate">
                          {c.customerName}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {fmtNum(c.orderCount)} {t('growthEngine.metrics.orders')}
                          <span aria-hidden="true"> · </span>
                          {t('growthEngine.lastOrder')}: {c.lastPurchaseDate}
                          <span aria-hidden="true"> · </span>
                          {t(`growthEngine.statuses.${c.status}`)}
                        </div>
                      </div>
                      <div className="text-sm font-mono font-bold tabular-nums text-[#101B35] dark:text-white shrink-0">
                        {fmtMoney(c.totalSpent)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {customerRetention.coolingCustomers.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                  {t('growthEngine.coolingCustomersHeading')}
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {customerRetention.coolingCustomers.map((c) => (
                    <div
                      key={c.customerKey}
                      className="py-2 flex items-center justify-between gap-2 text-xs sm:text-sm"
                    >
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {c.customerName}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                        {fmtNum(c.daysSinceLastPurchase)} {t('growthEngine.daysAgo')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-400">
            {t('growthEngine.retentionTipsHeading')}
          </h3>
          <ul className="space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
            {customerRetention.suggestions.map((tip, idx) => (
              <li key={idx}>{tip}</li>
            ))}
          </ul>
        </div>
      </ExpandableSection>

      {/* E. Weekly Growth Challenges */}
      <ExpandableSection
        id="challenges"
        indexLabel="E."
        title={t('growthEngine.sections.challengesTitle')}
        subtitle={t('growthEngine.sections.challengesSubtitle')}
        meta={`${snapshot.challengesCompletedCount}/${snapshot.challengesTotalCount}`}
        icon={<Target className="w-4 h-4" />}
        open={openSections.challenges}
        onToggle={toggleSection}
      >
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {weeklyChallenges.map((goal) => (
            <div key={goal.id} className="py-4 first:pt-1 last:pb-1 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {goal.status === 'completed' && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    )}
                    <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
                      {goal.title}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {goal.description}
                  </p>
                </div>
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  {t(`growthEngine.statuses.${goal.status}`)}
                </span>
              </div>

              <div className="flex items-center gap-3">
                <div className="flex-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      goal.status === 'completed' ? 'bg-emerald-600' : 'bg-[#079B87]'
                    }`}
                    style={{ width: `${goal.progressPct}%` }}
                  />
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                  {fmtNum(goal.currentValue)} / {fmtNum(goal.targetValue)} {goal.unitLabel} ({goal.progressPct}%)
                </span>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => navigate(goal.actionPath)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#079B87] dark:text-teal-400 hover:underline"
                >
                  <span>{t('growthEngine.openModule')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </ExpandableSection>
    </div>
  );
}
