import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Package,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { requestNexoraAiChat } from '../../lib/aiClient';
import { computeWeeklyProductsAnalysis } from '../../../shared/weeklyProductsEngine';
import { AiFormattedMessage } from '../ai/AiFormattedMessage';
import { MoneyText } from '../ui/MoneyText';

type ProductTab = 'top' | 'declining' | 'restock';
type SortMetric = 'revenue' | 'quantity';

function getCopy(language: string) {
  const base = (language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'sw') {
    return {
      title: 'BIDHAA ZINAZOFANYA VIZURI KILA WIKI',
      subtitle: 'Uchambuzi wa mauzo halisi ya wiki na ulinganisho na wiki iliyopita',
      viewAll: 'Ona ripoti',
      thisWeek: 'Wiki hii',
      prevWeekLabel: 'Wiki iliyopita',
      tabs: { top: 'Zinazoongoza', declining: 'Zilizoshuka', restock: 'Zinahitaji stoo' },
      sortRevenue: 'Mapato',
      sortQty: 'Idadi',
      metrics: {
        revenue: 'Mapato ya wiki',
        units: 'Bidhaa zilizouzwa',
        restock: 'Zinahitaji kuongezwa',
      },
      chartTitle: 'Mauzo ya kila siku (Jumatatu – Jumapili)',
      legendCurrent: 'Wiki iliyochaguliwa',
      legendPrev: 'Wiki iliyopita',
      days: ['Jtt', 'Jnn', 'Jtn', 'Al', 'Ij', 'Jm', 'Jp'],
      rankNew: 'MPYA',
      soldLabel: 'zimeuzwa',
      stockLabel: 'Stoo',
      outLabel: 'Imeisha',
      lowLabel: 'Ndogo',
      riskLabel: 'Inaisha haraka',
      daysCover: 'siku zimebaki',
      openInventory: 'Fungua Stoo',
      emptyTop: 'Hakuna mauzo ya bidhaa yaliyorekodiwa katika wiki hii.',
      emptyDeclining: 'Hakuna bidhaa zilizoshuka mauzo ikilinganishwa na wiki iliyopita.',
      emptyRestock: 'Stoo yote iko katika kiwango salama kwa sasa.',
      askAiBtn: 'Chambua na MY BUSINESS BRAIN',
      aiThinking: 'MY BUSINESS BRAIN inachambua bidhaa za wiki...',
      aiRetry: 'Jaribu tena',
      openChat: 'Endelea kwenye gumzo',
      vsPrev: 'vs wiki iliyopita',
      aiErrorFallback: 'Imeshindwa kufikia MY BUSINESS BRAIN kwa sasa. Jaribu tena.',
    };
  }
  if (base === 'fr') {
    return {
      title: 'PRODUITS PHARES DE LA SEMAINE',
      subtitle: 'Analyse réelle des ventes hebdomadaires et comparaison avec la semaine précédente',
      viewAll: 'Voir le rapport',
      thisWeek: 'Cette semaine',
      prevWeekLabel: 'Semaine préc.',
      tabs: { top: 'Meilleures ventes', declining: 'En baisse', restock: 'À réapprovisionner' },
      sortRevenue: 'Revenus',
      sortQty: 'Quantité',
      metrics: {
        revenue: 'Revenus de la semaine',
        units: 'Unités vendues',
        restock: 'À réapprovisionner',
      },
      chartTitle: 'Ventes quotidiennes (Lun – Dim)',
      legendCurrent: 'Semaine choisie',
      legendPrev: 'Semaine préc.',
      days: ['Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa', 'Di'],
      rankNew: 'NOUV.',
      soldLabel: 'vendues',
      stockLabel: 'Stock',
      outLabel: 'Rupture',
      lowLabel: 'Faible',
      riskLabel: 'Risque rupture',
      daysCover: 'j restants',
      openInventory: 'Ouvrir Stock',
      emptyTop: 'Aucune vente de produit enregistrée cette semaine.',
      emptyDeclining: 'Aucun produit en baisse par rapport à la semaine précédente.',
      emptyRestock: 'Tous les niveaux de stock sont sains.',
      askAiBtn: 'Analyser avec MY BUSINESS BRAIN',
      aiThinking: 'MY BUSINESS BRAIN analyse la semaine...',
      aiRetry: 'Réessayer',
      openChat: 'Ouvrir le chat IA',
      vsPrev: 'vs sem. préc.',
      aiErrorFallback: 'Impossible de joindre MY BUSINESS BRAIN pour le moment. Réessayez.',
    };
  }
  return {
    title: 'WEEKLY TOP PRODUCTS',
    subtitle: 'Live weekly sales ranking with previous-week comparison',
    viewAll: 'View report',
    thisWeek: 'This week',
    prevWeekLabel: 'Previous week',
    tabs: { top: 'Top Ranked', declining: 'Declining', restock: 'Needs Restock' },
    sortRevenue: 'Revenue',
    sortQty: 'Quantity',
    metrics: {
      revenue: 'Weekly revenue',
      units: 'Units sold',
      restock: 'Need restocking',
    },
    chartTitle: 'Daily sales comparison (Mon – Sun)',
    legendCurrent: 'Selected week',
    legendPrev: 'Previous week',
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    rankNew: 'NEW',
    soldLabel: 'sold',
    stockLabel: 'Stock',
    outLabel: 'Out of stock',
    lowLabel: 'Low stock',
    riskLabel: 'Selling fast',
    daysCover: 'd cover',
    openInventory: 'Open Inventory',
    emptyTop: 'No product sales recorded in this week yet.',
    emptyDeclining: 'No products declined compared to the previous week.',
    emptyRestock: 'All tracked products are at healthy stock levels.',
    askAiBtn: 'Analyze with MY BUSINESS BRAIN',
    aiThinking: 'MY BUSINESS BRAIN is analyzing weekly products...',
    aiRetry: 'Retry',
    openChat: 'Continue in chat',
    vsPrev: 'vs prev. week',
    aiErrorFallback: 'Unable to reach MY BUSINESS BRAIN right now. Please try again.',
  };
}

export function WeeklyTopProductsCard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    activeBusiness,
    verifiedWorkspace,
    fmtMoney,
    fmtNum,
    language,
    workspaceDataLoading,
  } = useAuth();

  const copy = getCopy(language);
  const [weekOffset, setWeekOffset] = useState(0);
  const [activeTab, setActiveTab] = useState<ProductTab>('top');
  const [sortBy, setSortBy] = useState<SortMetric>('revenue');
  const [aiInsight, setAiInsight] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    setWeekOffset(0);
    setActiveTab('top');
    setAiInsight(null);
    setAiError(null);
  }, [activeBusiness?.id]);

  useEffect(() => {
    setAiInsight(null);
    setAiError(null);
  }, [weekOffset]);

  const analysis = useMemo(() => {
    if (!activeBusiness) return null;
    return computeWeeklyProductsAnalysis({
      businessId: activeBusiness.id,
      timezone: activeBusiness.timezone,
      sales: verifiedWorkspace.sales,
      products: verifiedWorkspace.products,
      weekOffset,
    });
  }, [activeBusiness, verifiedWorkspace.sales, verifiedWorkspace.products, weekOffset]);

  if (!activeBusiness || !analysis) return null;

  const rankedTop = [...analysis.topProducts].sort((a, b) =>
    sortBy === 'revenue'
      ? b.revenue - a.revenue || b.unitsSold - a.unitsSold
      : b.unitsSold - a.unitsSold || b.revenue - a.revenue,
  );

  const maxDailyRev = Math.max(
    1,
    ...analysis.dailyComparison.flatMap((d) => [d.revenue, d.prevRevenue]),
  );

  const handleAnalyzeWithBrain = async () => {
    if (!user || !activeBusiness || aiBusy) return;
    setAiBusy(true);
    setAiError(null);
    try {
      const compactTop = analysis.topProducts.slice(0, 6).map((p) => ({
        name: p.productName,
        unitsSold: p.unitsSold,
        prevUnitsSold: p.prevUnitsSold,
        revenue: p.revenue,
        prevRevenue: p.prevRevenue,
        currentStock: p.currentStock,
        trend: p.trend,
      }));
      const compactDeclining = analysis.decliningProducts.slice(0, 5).map((p) => ({
        name: p.productName,
        revenueDelta: p.revenueDelta,
        unitsDelta: p.unitsDelta,
      }));
      const compactRestock = analysis.restockProducts.slice(0, 5).map((p) => ({
        name: p.productName,
        currentStock: p.currentStock,
        minStockLevel: p.minStockLevel,
        status: p.stockStatus,
      }));

      const prompt =
        `Analyze the weekly product performance for "${activeBusiness.name}" (${activeBusiness.currency}) for ${analysis.weekStartDate} to ${analysis.weekEndDate} vs previous week (${analysis.prevWeekStartDate} to ${analysis.prevWeekEndDate}). ` +
        `Highlight top sellers, rising/declining demand, which items to restock first, and give 3 practical actions grounded strictly in these real figures.`;

      const result = await requestNexoraAiChat({
        user,
        businessId: activeBusiness.id,
        message: prompt,
        language,
        history: [],
        businessContext: {
          weeklyProductsReport: {
            weekStartDate: analysis.weekStartDate,
            weekEndDate: analysis.weekEndDate,
            timezone: analysis.timezone,
            totalRevenue: analysis.totalRevenue,
            prevTotalRevenue: analysis.prevTotalRevenue,
            revenueDeltaPct: analysis.revenueDeltaPct,
            totalUnitsSold: analysis.totalUnitsSold,
            prevTotalUnitsSold: analysis.prevTotalUnitsSold,
            topProducts: compactTop,
            decliningProducts: compactDeclining,
            restockProducts: compactRestock,
          },
        },
      });
      if (result.ok) {
        setAiInsight(result.reply);
      } else {
        setAiError(result.errorMessage);
      }
    } catch {
      setAiError(copy.aiErrorFallback);
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <section
      aria-label={copy.title}
      className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden max-w-full"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#079B87] text-white flex items-center justify-center shrink-0">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-display font-bold tracking-tight text-[#101B35] dark:text-white leading-tight">
                {copy.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                {copy.subtitle}
              </p>
              <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-1">
                {analysis.weekStartDate} – {analysis.weekEndDate} · {analysis.timezone}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate('/reports?section=weekly')}
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-[#101B35] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
          >
            <span>{copy.viewAll}</span>
            <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
          </button>
        </div>

        {/* Week Range Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90 max-w-full">
            <button
              type="button"
              disabled={weekOffset <= -7}
              onClick={() => setWeekOffset((prev) => Math.max(-7, prev - 1))}
              aria-label="Previous week"
              className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35 transition-colors shrink-0"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="inline-flex items-center gap-1.5 px-2 text-xs font-semibold text-[#101B35] dark:text-white min-w-0">
              <Calendar className="w-3.5 h-3.5 text-[#079B87] shrink-0" />
              <select
                aria-label="Select week"
                value={weekOffset}
                onChange={(e) => setWeekOffset(Number(e.target.value))}
                className="bg-transparent text-xs font-mono-tabular font-semibold focus:outline-none cursor-pointer max-w-[190px] truncate"
              >
                {analysis.availableWeeks.map((opt) => (
                  <option
                    key={opt.weekStartDate}
                    value={opt.offset}
                    className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    {opt.offset === 0
                      ? `${copy.thisWeek} (${opt.weekStartDate.slice(5)})`
                      : `${opt.weekStartDate} – ${opt.weekEndDate.slice(5)}`}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={weekOffset >= 0}
              onClick={() => setWeekOffset((prev) => Math.min(0, prev + 1))}
              aria-label="Next week"
              className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35 transition-colors shrink-0"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            disabled={aiBusy}
            onClick={() => void handleAnalyzeWithBrain()}
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl bg-[#101B35] hover:bg-[#1a2b52] dark:bg-[#079B87] dark:hover:bg-[#068271] text-white text-xs font-semibold transition-colors disabled:opacity-55 whitespace-nowrap"
          >
            {aiBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-[#2DD4BF] dark:text-white" />
            )}
            <span>{copy.askAiBtn}</span>
          </button>
        </div>
      </div>

      {/* Comparison Metrics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 dark:divide-slate-800 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30">
        <div className="px-4 py-3 space-y-0.5 min-w-0">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">{copy.metrics.revenue}</div>
          <MoneyText
            value={fmtMoney(analysis.totalRevenue)}
            size="card"
            className="text-[#101B35] dark:text-white"
          />
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono-tabular">
            {analysis.revenueDeltaPct !== null ? (
              <span
                className={`inline-flex items-center gap-0.5 font-semibold ${
                  analysis.revenueDelta >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {analysis.revenueDelta >= 0 ? (
                  <TrendingUp className="w-3 h-3" />
                ) : (
                  <TrendingDown className="w-3 h-3" />
                )}
                {analysis.revenueDeltaPct > 0 ? '+' : ''}
                {analysis.revenueDeltaPct}%
              </span>
            ) : (
              <span className="text-slate-400">
                {copy.prevWeekLabel}: {fmtMoney(analysis.prevTotalRevenue)}
              </span>
            )}
            <span className="text-slate-400 font-sans">· {copy.vsPrev}</span>
          </div>
        </div>

        <div className="px-4 py-3 space-y-0.5 min-w-0">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">{copy.metrics.units}</div>
          <div className="text-base sm:text-lg font-display font-bold font-mono-tabular text-[#079B87] dark:text-teal-400 truncate">
            {fmtNum(analysis.totalUnitsSold)}
          </div>
          <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
            {copy.prevWeekLabel}: {fmtNum(analysis.prevTotalUnitsSold)}
          </div>
        </div>

        <div className="px-4 py-3 space-y-0.5 min-w-0">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">{copy.metrics.restock}</div>
          <div
            className={`text-base sm:text-lg font-display font-bold font-mono-tabular truncate ${
              analysis.restockProducts.length > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {fmtNum(analysis.restockProducts.length)}
          </div>
          <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
            {fmtNum(analysis.decliningProducts.length)} {copy.tabs.declining.toLowerCase()}
          </div>
        </div>
      </div>

      {/* Inline AI Analysis Panel (real Gemini response only) */}
      {(aiBusy || aiError || aiInsight) && (
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
          {aiBusy ? (
            <div className="flex items-center gap-2 text-xs text-[#079B87]">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{copy.aiThinking}</span>
            </div>
          ) : aiError ? (
            <div className="text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <span>{aiError}</span>
              <button
                type="button"
                onClick={() => void handleAnalyzeWithBrain()}
                className="font-semibold underline shrink-0"
              >
                {copy.aiRetry}
              </button>
            </div>
          ) : aiInsight ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#101B35] dark:text-white">
                  <Bot className="w-4 h-4 text-[#079B87]" />
                  <span>MY BUSINESS BRAIN</span>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/ai?tab=chat')}
                  className="text-xs font-semibold text-[#079B87] dark:text-teal-400 hover:underline"
                >
                  {copy.openChat}
                </button>
              </div>
              <AiFormattedMessage text={aiInsight} />
            </div>
          ) : null}
        </div>
      )}

      {/* Daily Mon–Sun Grouped Comparison Bar Chart */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[#101B35] dark:text-slate-100">
            {copy.chartTitle}
          </span>
          <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#079B87]" />
              {copy.legendCurrent}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-slate-300 dark:bg-slate-600" />
              {copy.legendPrev}
            </span>
          </div>
        </div>
        <div className="grid grid-cols-7 gap-2 items-end h-28 pt-1">
          {analysis.dailyComparison.map((day) => {
            const curPct = Math.round((day.revenue / maxDailyRev) * 100);
            const prevPct = Math.round((day.prevRevenue / maxDailyRev) * 100);
            return (
              <div
                key={day.dateKey}
                className="flex flex-col items-center gap-1.5 h-full justify-end min-w-0"
              >
                <div className="flex items-end justify-center gap-1 w-full h-20">
                  <div
                    title={`${day.dateKey}: ${fmtMoney(day.revenue)} (${day.unitsSold} ${copy.soldLabel})`}
                    className="w-2.5 sm:w-4 rounded-t bg-[#079B87] transition-all duration-200"
                    style={{ height: `${day.revenue > 0 ? Math.max(8, curPct) : 2}%` }}
                  />
                  <div
                    title={`${day.prevDateKey}: ${fmtMoney(day.prevRevenue)} (${day.prevUnitsSold} ${copy.soldLabel})`}
                    className="w-2.5 sm:w-4 rounded-t bg-slate-300 dark:bg-slate-600 transition-all duration-200"
                    style={{ height: `${day.prevRevenue > 0 ? Math.max(8, prevPct) : 2}%` }}
                  />
                </div>
                <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  {copy.days[day.dayIndex]}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Interactive Product Tabs */}
      <div className="px-4 sm:px-5 pt-3 pb-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full">
          {(
            [
              ['top', copy.tabs.top, analysis.topProducts.length],
              ['declining', copy.tabs.declining, analysis.decliningProducts.length],
              ['restock', copy.tabs.restock, analysis.restockProducts.length],
            ] as Array<[ProductTab, string, number]>
          ).map(([tabId, label, count]) => (
            <button
              key={tabId}
              type="button"
              onClick={() => setActiveTab(tabId)}
              className={`inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tabId
                  ? 'bg-[#101B35] dark:bg-[#079B87] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span>{label}</span>
              <span className="font-mono-tabular text-[11px] opacity-80">{fmtNum(count)}</span>
            </button>
          ))}
        </div>

        {activeTab === 'top' && analysis.topProducts.length > 1 && (
          <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px]">
            <button
              type="button"
              onClick={() => setSortBy('revenue')}
              className={`px-2.5 min-h-[32px] rounded-md font-semibold transition-colors ${
                sortBy === 'revenue'
                  ? 'bg-white dark:bg-slate-900 text-[#101B35] dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {copy.sortRevenue}
            </button>
            <button
              type="button"
              onClick={() => setSortBy('quantity')}
              className={`px-2.5 min-h-[32px] rounded-md font-semibold transition-colors ${
                sortBy === 'quantity'
                  ? 'bg-white dark:bg-slate-900 text-[#101B35] dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {copy.sortQty}
            </button>
          </div>
        )}
      </div>

      {/* Product List Body */}
      {workspaceDataLoading ? (
        <div className="p-8 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-[#079B87]" />
          <span>{t('common.loading')}</span>
        </div>
      ) : activeTab === 'top' ? (
        rankedTop.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Package className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
            <p className="text-xs text-slate-500 dark:text-slate-400">{copy.emptyTop}</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {rankedTop.slice(0, 8).map((p, idx) => (
              <div
                key={p.productId}
                className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-[#101B35] dark:text-white font-mono-tabular text-xs font-bold inline-flex items-center justify-center shrink-0 mt-0.5">
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-xs sm:text-sm font-semibold text-[#101B35] dark:text-slate-100 truncate">
                        {p.productName}
                      </span>
                      {p.trend === 'new' && (
                        <span className="text-[10px] font-mono font-semibold text-[#079B87] dark:text-teal-400">
                          {copy.rankNew}
                        </span>
                      )}
                      {p.rankDelta !== null && p.rankDelta !== 0 && (
                        <span
                          className={`text-[10px] font-mono-tabular font-semibold ${
                            p.rankDelta > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {p.rankDelta > 0 ? `↑${p.rankDelta}` : `↓${Math.abs(p.rankDelta)}`}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                      <span>
                        {fmtNum(p.unitsSold)} {p.unit} {copy.soldLabel}
                      </span>
                      {p.currentStock !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              p.stockStatus === 'out' || p.stockStatus === 'low'
                                ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                : ''
                            }
                          >
                            {copy.stockLabel}: {fmtNum(p.currentStock)}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="h-1.5 w-full max-w-[200px] rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-[#079B87] rounded-full"
                        style={{ width: `${Math.min(100, Math.max(4, p.shareOfRevenuePct))}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="text-end shrink-0 space-y-0.5">
                  <div className="text-xs sm:text-sm font-display font-bold font-mono-tabular text-[#101B35] dark:text-white">
                    {fmtMoney(p.revenue)}
                  </div>
                  <div
                    className={`text-[11px] font-mono-tabular font-semibold ${
                      p.revenueDelta > 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : p.revenueDelta < 0
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-slate-400'
                    }`}
                  >
                    {p.revenueDeltaPct !== null
                      ? `${p.revenueDeltaPct > 0 ? '+' : ''}${p.revenueDeltaPct}%`
                      : fmtMoney(p.prevRevenue)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : activeTab === 'declining' ? (
        analysis.decliningProducts.length === 0 ? (
          <div className="p-8 text-center text-xs text-emerald-700 dark:text-emerald-400">
            {copy.emptyDeclining}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {analysis.decliningProducts.slice(0, 8).map((p) => (
              <div
                key={p.productId}
                className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs sm:text-sm font-semibold text-[#101B35] dark:text-slate-100 truncate">
                    {p.productName}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                    {fmtNum(p.prevUnitsSold)} → {fmtNum(p.unitsSold)} {p.unit}
                  </div>
                </div>
                <div className="text-end shrink-0">
                  <div className="text-xs sm:text-sm font-mono-tabular font-bold text-rose-700 dark:text-rose-400">
                    {fmtMoney(p.revenueDelta)}
                  </div>
                  {p.revenueDeltaPct !== null && (
                    <div className="text-[11px] font-mono-tabular text-rose-600/80 dark:text-rose-400/80">
                      {p.revenueDeltaPct}%
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : analysis.restockProducts.length === 0 ? (
        <div className="p-8 text-center text-xs text-emerald-700 dark:text-emerald-400">
          {copy.emptyRestock}
        </div>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {analysis.restockProducts.slice(0, 8).map((p) => {
            const label =
              p.stockStatus === 'out'
                ? copy.outLabel
                : p.stockStatus === 'low'
                  ? copy.lowLabel
                  : copy.riskLabel;
            const tone =
              p.stockStatus === 'out'
                ? 'text-rose-700 dark:text-rose-400'
                : 'text-amber-700 dark:text-amber-400';
            return (
              <div
                key={p.productId}
                className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${tone}`} />
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs sm:text-sm font-semibold text-[#101B35] dark:text-slate-100 truncate">
                      {p.productName}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                      <span className={`font-sans font-semibold ${tone}`}>{label}</span> ·{' '}
                      {fmtNum(p.currentStock ?? 0)} / {fmtNum(p.minStockLevel ?? 0)} {p.unit}
                      {p.daysOfCover !== null ? ` · ~${p.daysOfCover} ${copy.daysCover}` : ''}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/inventory')}
                  className="inline-flex items-center gap-1 px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#079B87] dark:text-teal-400 hover:bg-[#079B87]/10 shrink-0 whitespace-nowrap"
                >
                  <span>{copy.openInventory}</span>
                  <ArrowRight className="w-3 h-3 rtl:rotate-180" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
