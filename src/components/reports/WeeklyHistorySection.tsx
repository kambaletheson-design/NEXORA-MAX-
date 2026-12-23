import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Bot,
  CalendarDays,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  FileText,
  GitCompare,
  Layers,
  Package,
  Printer,
  RefreshCw,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { compareWeeklyReports } from '../../../shared/weeklyCycleEngine';
import { useAuth } from '../../contexts/AuthContext';
import { downloadCsv } from '../../lib/format';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import { StatusBadge } from '../ui/ModuleChrome';
import type { WeeklyAiInsights, WeeklyBusinessReport } from '../../types/domain';

function formatWeekBoundsLabel(
  report: Pick<WeeklyBusinessReport, 'weekStartDate' | 'weekEndDate'>,
  fmtDate: (d: string) => string,
): string {
  return `${fmtDate(report.weekStartDate)} – ${fmtDate(report.weekEndDate)}`;
}

export function WeeklyHistorySection() {
  const { t } = useTranslation();
  const {
    activeBusiness,
    weeklyReports,
    currentWeekPreview,
    weeklyClosingBusy,
    refreshWeeklyCycleNow,
    runWeeklyAiAnalysis,
    fmtMoney,
    fmtNum,
    fmtDate,
  } = useAuth();

  const [detailReport, setDetailReport] = useState<WeeklyBusinessReport | null>(null);
  const [aiBusyWeekId, setAiBusyWeekId] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const comparableWeeks = useMemo<WeeklyBusinessReport[]>(() => {
    const items: WeeklyBusinessReport[] = [];
    if (currentWeekPreview) items.push(currentWeekPreview);
    for (const rep of weeklyReports) {
      if (!items.some((x) => x.weekStartDate === rep.weekStartDate)) {
        items.push(rep);
      }
    }
    return items;
  }, [currentWeekPreview, weeklyReports]);

  const [primaryWeekStart, setPrimaryWeekStart] = useState<string>('');
  const [baselineWeekStart, setBaselineWeekStart] = useState<string>('');

  useEffect(() => {
    if (comparableWeeks.length === 0) return;
    if (!primaryWeekStart || !comparableWeeks.some((w) => w.weekStartDate === primaryWeekStart)) {
      setPrimaryWeekStart(comparableWeeks[0].weekStartDate);
    }
    if (
      comparableWeeks.length > 1 &&
      (!baselineWeekStart || !comparableWeeks.some((w) => w.weekStartDate === baselineWeekStart))
    ) {
      setBaselineWeekStart(comparableWeeks[1].weekStartDate);
    }
  }, [comparableWeeks, primaryWeekStart, baselineWeekStart]);

  useEffect(() => {
    if (!detailReport) return;
    const updated = comparableWeeks.find((w) => w.id === detailReport.id);
    if (updated && updated !== detailReport) {
      setDetailReport(updated);
    }
  }, [comparableWeeks, detailReport]);

  const chartWeeks = useMemo<WeeklyBusinessReport[]>(() => {
    return comparableWeeks.slice(0, 8).slice().reverse();
  }, [comparableWeeks]);

  const chartMaxVal = useMemo(() => {
    let maxV = 0;
    for (const w of chartWeeks) {
      maxV = Math.max(maxV, w.totalSales, w.totalExpenses);
    }
    return maxV > 0 ? maxV : 1;
  }, [chartWeeks]);

  const comparison = useMemo(() => {
    const p = comparableWeeks.find((w) => w.weekStartDate === primaryWeekStart);
    const b = comparableWeeks.find((w) => w.weekStartDate === baselineWeekStart);
    if (!p || !b || p.weekStartDate === b.weekStartDate) return null;
    return {
      primary: p,
      baseline: b,
      result: compareWeeklyReports(p, b),
    };
  }, [comparableWeeks, primaryWeekStart, baselineWeekStart]);

  if (!activeBusiness) return null;
  const cur = activeBusiness.currency;

  const handleManualSync = async () => {
    if (weeklyClosingBusy) return;
    setSyncError(null);
    try {
      await refreshWeeklyCycleNow('manual');
    } catch (err) {
      setSyncError(getFriendlyErrorMessage(err));
    }
  };

  const handleAnalyzeWeek = async (report: WeeklyBusinessReport) => {
    if (aiBusyWeekId) return;
    setAiError(null);
    setAiBusyWeekId(report.id);
    try {
      const insights: WeeklyAiInsights = await runWeeklyAiAnalysis(report);
      setDetailReport((prev) => (prev && prev.id === report.id ? { ...prev, aiInsights: insights } : prev));
    } catch (err) {
      setAiError(getFriendlyErrorMessage(err));
    } finally {
      setAiBusyWeekId(null);
    }
  };

  const handleExportWeeklyCsv = (report: WeeklyBusinessReport) => {
    const rows: Array<Array<string | number>> = [
      [t('reports.weekly.weekRangeLabel'), `${report.weekStartDate} to ${report.weekEndDate}`],
      [t('common.status'), report.status],
      [t('reports.grossSales'), report.totalSales],
      [t('reports.weekly.salesTxLabel'), report.salesCount],
      [t('reports.otherIncome'), report.otherIncome],
      [t('reports.cogs'), report.cogs],
      [t('reports.grossProfit'), report.grossProfit],
      [t('reports.operatingExpenses'), report.totalExpenses],
      [t('reports.netProfit'), report.netProfit],
      [t('reports.profitMargin'), `${report.profitMarginPct}%`],
      [t('reports.weekly.paymentsReceived'), report.paymentsReceived],
      [t('reports.weekly.supplierPayments'), report.supplierPaymentsMade],
      [t('reports.weekly.customerDebtsSnapshot'), report.outstandingCustomerDebts],
      [t('reports.weekly.supplierDebtsSnapshot'), report.supplierDebts],
      [t('reports.weekly.unitsSold'), report.inventoryMovements.unitsSoldInWeek],
      [t('reports.weekly.unitsPurchased'), report.inventoryMovements.unitsPurchasedInWeek],
      [t('reports.weekly.closingStock'), report.inventoryMovements.closingStockUnits],
    ];
    for (const p of report.productsSold) {
      rows.push([
        `Product: ${p.productName}`,
        `${p.unitsSold} ${p.unit || 'units'} | Revenue ${p.revenue}`,
      ]);
    }
    for (const [cat, amt] of Object.entries(report.expenseByCategory)) {
      rows.push([`Expense (${cat})`, amt]);
    }
    downloadCsv(
      `${activeBusiness.name.replace(/\s+/g, '_')}_week_${report.weekStartDate}_${report.weekEndDate}.csv`,
      ['Metric / Item', `Value (${cur})`],
      rows,
    );
  };

  const renderSignedDelta = (val: number, isCurrency = true, invertGood = false) => {
    const positive = val > 0;
    const negative = val < 0;
    const isGood = invertGood ? negative : positive;
    const isBad = invertGood ? positive : negative;
    const colorCls = isGood
      ? 'text-emerald-700 dark:text-emerald-400'
      : isBad
        ? 'text-rose-600 dark:text-rose-400'
        : 'text-slate-500 dark:text-slate-400';
    const prefix = positive ? '+' : '';
    return (
      <span className={`font-mono-tabular font-semibold ${colorCls}`}>
        {prefix}
        {isCurrency ? fmtMoney(val, cur) : fmtNum(val)}
      </span>
    );
  };

  return (
    <section
      id="section-weekly"
      className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_1px_3px_rgba(16,27,53,0.05)] scroll-mt-20 space-y-6 p-4 sm:p-6"
    >
      {/* Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-[#4F46E5] dark:text-indigo-300 flex items-center justify-center shrink-0">
            <CalendarDays className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-display font-bold text-[#101B35] dark:text-white">
              {t('reports.weekly.sectionTitle')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('reports.weekly.sectionSubtitle')}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleManualSync}
          disabled={weeklyClosingBusy}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[40px] rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-[#4F46E5] dark:text-indigo-300 text-xs font-semibold whitespace-nowrap disabled:opacity-60 transition-colors shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${weeklyClosingBusy ? 'animate-spin' : ''}`} />
          <span>{weeklyClosingBusy ? t('reports.weekly.syncing') : t('reports.weekly.syncWeekBtn')}</span>
        </button>
      </div>

      {syncError && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {syncError}
        </div>
      )}

      {/* 1. Active Week Live Summary Card */}
      {currentWeekPreview && (
        <div className="rounded-2xl border border-teal-200/90 dark:border-teal-800/70 bg-gradient-to-br from-teal-50/60 via-white to-indigo-50/40 dark:from-teal-950/25 dark:via-slate-900 dark:to-indigo-950/20 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <StatusBadge tone="success">{t('reports.weekly.activeWeekBadge')}</StatusBadge>
              <span className="text-xs sm:text-sm font-display font-bold text-[#101B35] dark:text-white">
                {formatWeekBoundsLabel(currentWeekPreview, fmtDate)}
              </span>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                ({currentWeekPreview.timezone})
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setDetailReport(currentWeekPreview)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#101B35] dark:text-slate-100 hover:border-[#079B87]"
              >
                <FileText className="w-3.5 h-3.5 text-[#079B87]" />
                {t('reports.weekly.viewDetails')}
              </button>
              <button
                type="button"
                onClick={() => handleExportWeeklyCsv(currentWeekPreview)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-indigo-400"
              >
                <Download className="w-3.5 h-3.5 text-[#4F46E5]" />
                {t('reports.weekly.exportCsv')}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="p-3 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {t('reports.grossSales')}
              </div>
              <div className="text-sm sm:text-base font-display font-bold font-mono-tabular text-[#101B35] dark:text-white mt-0.5 break-words">
                {fmtMoney(currentWeekPreview.totalSales, cur)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {fmtNum(currentWeekPreview.salesCount)} {t('reports.weekly.salesTxLabel')}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {t('reports.operatingExpenses')}
              </div>
              <div className="text-sm sm:text-base font-display font-bold font-mono-tabular text-amber-700 dark:text-amber-400 mt-0.5 break-words">
                {fmtMoney(currentWeekPreview.totalExpenses, cur)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {fmtNum(currentWeekPreview.expensesCount)} {t('homeFeed.cards.recordsCount')}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {t('reports.netProfit')}
              </div>
              <div
                className={`text-sm sm:text-base font-display font-bold font-mono-tabular mt-0.5 break-words ${
                  currentWeekPreview.netProfit >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {fmtMoney(currentWeekPreview.netProfit, cur)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {fmtNum(currentWeekPreview.profitMarginPct)}%
              </div>
            </div>

            <div className="p-3 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {t('reports.weekly.paymentsReceived')}
              </div>
              <div className="text-sm sm:text-base font-display font-bold font-mono-tabular text-[#079B87] dark:text-teal-400 mt-0.5 break-words">
                {fmtMoney(currentWeekPreview.paymentsReceived, cur)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {fmtNum(currentWeekPreview.businessStats.collectionRatePct)}%
              </div>
            </div>

            <div className="p-3 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {t('reports.weekly.customerDebtsSnapshot')}
              </div>
              <div className="text-sm sm:text-base font-display font-bold font-mono-tabular text-amber-700 dark:text-amber-400 mt-0.5 break-words">
                {fmtMoney(currentWeekPreview.outstandingCustomerDebts, cur)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {fmtNum(currentWeekPreview.unpaidCustomerDebtsCount)}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {t('reports.weekly.supplierDebtsSnapshot')}
              </div>
              <div className="text-sm sm:text-base font-display font-bold font-mono-tabular text-[#101B35] dark:text-slate-200 mt-0.5 break-words">
                {fmtMoney(currentWeekPreview.supplierDebts, cur)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {fmtNum(currentWeekPreview.unpaidSupplierDebtsCount)}
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#079B87] shrink-0" />
            <span>{t('reports.weekly.freshWeekHint')}</span>
          </p>
        </div>
      )}

      {/* 2. Multi-Week Sales vs Expenses Chart & Week-to-Week Comparison */}
      {chartWeeks.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Multi-Week Bar Chart */}
          <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#4F46E5]" />
                <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('reports.weekly.trendChartTitle')}
                </h3>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#079B87]" />
                  {t('reports.grossSales')}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
                  {t('reports.operatingExpenses')}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="min-w-[340px] flex items-end gap-2 sm:gap-3 h-44 pt-4 px-1 border-b border-slate-200 dark:border-slate-800">
                {chartWeeks.map((w) => {
                  const salesPct = Math.max(4, Math.round((w.totalSales / chartMaxVal) * 100));
                  const expPct = Math.max(4, Math.round((w.totalExpenses / chartMaxVal) * 100));
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => setDetailReport(w)}
                      title={`${w.weekStartDate} – ${w.weekEndDate}: ${fmtMoney(w.totalSales, cur)}`}
                      className="flex-1 min-w-[40px] h-full flex flex-col justify-end items-center gap-1.5 group focus:outline-none"
                    >
                      <div className="w-full flex-1 flex items-end justify-center gap-1">
                        <div
                          className="w-3 sm:w-4 rounded-t-md bg-[#079B87] group-hover:bg-teal-500 transition-all"
                          style={{ height: `${w.totalSales > 0 ? salesPct : 2}%` }}
                        />
                        <div
                          className="w-3 sm:w-4 rounded-t-md bg-amber-500 group-hover:bg-amber-400 transition-all"
                          style={{ height: `${w.totalExpenses > 0 ? expPct : 2}%` }}
                        />
                      </div>
                      <span className="text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400 whitespace-nowrap pb-1">
                        {w.weekStartDate.slice(5)}
                        {w.status === 'open' ? '*' : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Compare Any Two Weeks */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/60 dark:bg-slate-900/60">
            <div className="flex items-center gap-2">
              <GitCompare className="w-4 h-4 text-[#4F46E5]" />
              <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                {t('reports.weekly.compareTitle')}
              </h3>
            </div>

            {comparableWeeks.length < 2 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                {t('reports.weekly.noArchivedWeeks')}
              </p>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      {t('reports.weekly.comparePrimary')}
                    </label>
                    <select
                      value={primaryWeekStart}
                      onChange={(e) => setPrimaryWeekStart(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                    >
                      {comparableWeeks.map((w) => (
                        <option key={w.id} value={w.weekStartDate}>
                          {w.weekStartDate} – {w.weekEndDate} ({w.status === 'open' ? 'Live' : 'Closed'})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      {t('reports.weekly.compareBaseline')}
                    </label>
                    <select
                      value={baselineWeekStart}
                      onChange={(e) => setBaselineWeekStart(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                    >
                      {comparableWeeks.map((w) => (
                        <option key={w.id} value={w.weekStartDate}>
                          {w.weekStartDate} – {w.weekEndDate} ({w.status === 'open' ? 'Live' : 'Closed'})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {comparison && (
                  <div className="divide-y divide-slate-200/80 dark:divide-slate-800 text-xs bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800">
                    <div className="px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-slate-600 dark:text-slate-300">{t('reports.grossSales')}</span>
                      <div className="text-end">
                        {renderSignedDelta(comparison.result.salesDelta)}{' '}
                        <span className="text-[11px] text-slate-500">
                          ({comparison.result.salesChangePct >= 0 ? '+' : ''}
                          {comparison.result.salesChangePct}%)
                        </span>
                      </div>
                    </div>
                    <div className="px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-slate-600 dark:text-slate-300">{t('reports.operatingExpenses')}</span>
                      <div className="text-end">
                        {renderSignedDelta(comparison.result.expensesDelta, true, true)}{' '}
                        <span className="text-[11px] text-slate-500">
                          ({comparison.result.expensesChangePct >= 0 ? '+' : ''}
                          {comparison.result.expensesChangePct}%)
                        </span>
                      </div>
                    </div>
                    <div className="px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-slate-600 dark:text-slate-300">{t('reports.netProfit')}</span>
                      <div className="text-end">
                        {renderSignedDelta(comparison.result.netProfitDelta)}{' '}
                        <span className="text-[11px] text-slate-500">
                          ({comparison.result.netProfitChangePct >= 0 ? '+' : ''}
                          {comparison.result.netProfitChangePct}%)
                        </span>
                      </div>
                    </div>
                    <div className="px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-slate-600 dark:text-slate-300">{t('reports.weekly.salesTxLabel')}</span>
                      <div className="text-end">
                        {renderSignedDelta(comparison.result.salesCountDelta, false)}
                      </div>
                    </div>
                    <div className="px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-slate-600 dark:text-slate-300">
                        {t('reports.weekly.paymentsReceived')}
                      </span>
                      <div className="text-end">
                        {renderSignedDelta(comparison.result.paymentsReceivedDelta)}
                      </div>
                    </div>
                    <div className="px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-slate-600 dark:text-slate-300">{t('reports.weekly.unitsSold')}</span>
                      <div className="text-end">
                        {renderSignedDelta(comparison.result.unitsSoldDelta, false)}
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* 3. Archived Closed Weeks List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#4F46E5]" />
            <span>{t('reports.weekly.archivedHeading')}</span>
            <StatusBadge tone="indigo">{weeklyReports.length}</StatusBadge>
          </h3>
        </div>

        {weeklyReports.length === 0 ? (
          <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
            {t('reports.weekly.noArchivedWeeks')}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {weeklyReports.map((rep) => {
              const cmp = rep.previousWeekComparison;
              const analyzingThis = aiBusyWeekId === rep.id;
              return (
                <div
                  key={rep.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                          {formatWeekBoundsLabel(rep, fmtDate)}
                        </span>
                        <StatusBadge tone="indigo">{t('reports.weekly.closedWeekBadge')}</StatusBadge>
                      </div>
                      {cmp && (
                        <div className="mt-1 inline-flex items-center gap-1 text-[11px]">
                          {cmp.salesChangePct > 0 ? (
                            <ArrowUpRight className="w-3.5 h-3.5 text-emerald-600" />
                          ) : cmp.salesChangePct < 0 ? (
                            <ArrowDownRight className="w-3.5 h-3.5 text-rose-600" />
                          ) : null}
                          <span
                            className={`font-semibold ${
                              cmp.salesChangePct > 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : cmp.salesChangePct < 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {cmp.salesChangePct > 0
                              ? `${t('reports.weekly.salesRose')} +${cmp.salesChangePct}%`
                              : cmp.salesChangePct < 0
                                ? `${t('reports.weekly.salesFell')} ${cmp.salesChangePct}%`
                                : t('reports.weekly.salesStable')}{' '}
                            ({t('reports.weekly.vsPriorWeek')})
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs bg-slate-50 dark:bg-slate-800/50 rounded-lg p-3">
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500 leading-snug">{t('reports.grossSales')}</div>
                      <div className="font-mono-tabular tabular-nums font-semibold text-[#101B35] dark:text-white break-words leading-tight">
                        {fmtMoney(rep.totalSales, cur)}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500 leading-snug">
                        {t('reports.operatingExpenses')}
                      </div>
                      <div className="font-mono-tabular tabular-nums font-semibold text-amber-700 dark:text-amber-400 break-words leading-tight">
                        {fmtMoney(rep.totalExpenses, cur)}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500 leading-snug">{t('reports.netProfit')}</div>
                      <div
                        className={`font-mono-tabular tabular-nums font-semibold break-words leading-tight ${
                          rep.netProfit >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {fmtMoney(rep.netProfit, cur)}
                      </div>
                    </div>
                  </div>

                  {rep.aiInsights?.headline && (
                    <div className="p-2.5 rounded-lg bg-cyan-50/70 dark:bg-cyan-950/30 border border-cyan-200/80 dark:border-cyan-900/50 text-xs text-[#101B35] dark:text-slate-100 flex items-start gap-2">
                      <Sparkles className="w-3.5 h-3.5 text-[#079B87] shrink-0 mt-0.5" />
                      <span className="line-clamp-2">{rep.aiInsights.headline}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setDetailReport(rep)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-indigo-700 text-white text-xs font-semibold transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        {t('reports.weekly.viewDetails')}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAnalyzeWeek(rep)}
                        disabled={Boolean(aiBusyWeekId)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-[#079B87] dark:text-teal-300 hover:bg-teal-100 text-xs font-semibold disabled:opacity-60 transition-colors"
                      >
                        <Bot className="w-3.5 h-3.5" />
                        <span>
                          {analyzingThis
                            ? t('reports.weekly.analyzingAi')
                            : rep.aiInsights
                              ? t('reports.weekly.reanalyzeWithAi')
                              : t('reports.weekly.analyzeWithAi')}
                        </span>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleExportWeeklyCsv(rep)}
                      aria-label={t('reports.weekly.exportCsv')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {t('reports.weekly.exportCsv')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 4. Full Weekly Report Detail Modal */}
      {detailReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-3 sm:p-5 overflow-y-auto">
          <div className="w-full max-w-4xl max-h-[92vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-2xl">
            <div className="h-1.5 w-full bg-gradient-to-r from-[#101B35] via-[#079B87] to-[#4F46E5] shrink-0" />
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base sm:text-lg font-display font-bold text-[#101B35] dark:text-white">
                    {detailReport.businessName} · {formatWeekBoundsLabel(detailReport, fmtDate)}
                  </h3>
                  <StatusBadge tone={detailReport.status === 'open' ? 'success' : 'indigo'}>
                    {detailReport.status === 'open'
                      ? t('reports.weekly.activeWeekBadge')
                      : t('reports.weekly.closedWeekBadge')}
                  </StatusBadge>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {detailReport.weekStartIso} – {detailReport.weekEndIso} ({detailReport.timezone})
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <button
                  type="button"
                  onClick={() => handleExportWeeklyCsv(detailReport)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Download className="w-3.5 h-3.5" />
                  {t('reports.weekly.exportCsv')}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {t('reports.weekly.printReport')}
                </button>
                <button
                  type="button"
                  onClick={() => setDetailReport(null)}
                  aria-label={t('reports.weekly.closeModal')}
                  className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {/* Financial Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">{t('reports.grossSales')}</div>
                  <div className="text-base font-display font-bold font-mono-tabular mt-0.5">
                    {fmtMoney(detailReport.totalSales, cur)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {fmtNum(detailReport.salesCount)} {t('reports.weekly.salesTxLabel')}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">{t('reports.operatingExpenses')}</div>
                  <div className="text-base font-display font-bold font-mono-tabular text-amber-700 dark:text-amber-400 mt-0.5">
                    {fmtMoney(detailReport.totalExpenses, cur)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {fmtNum(detailReport.expensesCount)} {t('homeFeed.cards.recordsCount')}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">{t('reports.netProfit')}</div>
                  <div
                    className={`text-base font-display font-bold font-mono-tabular mt-0.5 ${
                      detailReport.netProfit >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {fmtMoney(detailReport.netProfit, cur)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {t('reports.profitMargin')}: {fmtNum(detailReport.profitMarginPct)}%
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">{t('reports.weekly.paymentsReceived')}</div>
                  <div className="text-base font-display font-bold font-mono-tabular text-[#079B87] dark:text-teal-400 mt-0.5">
                    {fmtMoney(detailReport.paymentsReceived, cur)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {t('reports.weekly.collectionRate')}: {fmtNum(detailReport.businessStats.collectionRatePct)}%
                  </div>
                </div>
              </div>

              {/* Performance Stats & Inventory Movements */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 text-xs">
                  <div className="flex items-center gap-2 font-display font-bold text-sm text-[#101B35] dark:text-white">
                    <TrendingUp className="w-4 h-4 text-[#079B87]" />
                    <span>{t('reports.weekly.debtSnapshotHeading')}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">{t('reports.weekly.customerDebtsSnapshot')}</span>
                    <span className="font-mono-tabular font-semibold text-amber-700 dark:text-amber-400">
                      {fmtMoney(detailReport.outstandingCustomerDebts, cur)} (
                      {fmtNum(detailReport.unpaidCustomerDebtsCount)})
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">{t('reports.weekly.supplierDebtsSnapshot')}</span>
                    <span className="font-mono-tabular font-semibold">
                      {fmtMoney(detailReport.supplierDebts, cur)} ({fmtNum(detailReport.unpaidSupplierDebtsCount)})
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">{t('reports.weekly.supplierPayments')}</span>
                    <span className="font-mono-tabular font-medium">
                      {fmtMoney(detailReport.supplierPaymentsMade, cur)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">{t('reports.weekly.avgOrderValue')}</span>
                    <span className="font-mono-tabular font-medium">
                      {fmtMoney(detailReport.businessStats.averageOrderValue, cur)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">{t('reports.weekly.topProduct')}</span>
                    <span className="font-medium">
                      {detailReport.businessStats.topSellingProduct
                        ? `${detailReport.businessStats.topSellingProduct} (${fmtNum(detailReport.businessStats.topSellingUnits)})`
                        : '-'}
                    </span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-500">{t('reports.weekly.bestDay')}</span>
                    <span className="font-mono-tabular">
                      {detailReport.businessStats.bestDayDate
                        ? `${fmtDate(detailReport.businessStats.bestDayDate)} · ${fmtMoney(detailReport.businessStats.bestDaySales, cur)}`
                        : '-'}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 text-xs">
                  <div className="flex items-center gap-2 font-display font-bold text-sm text-[#101B35] dark:text-white">
                    <Package className="w-4 h-4 text-[#4F46E5]" />
                    <span>{t('reports.weekly.inventoryMovements')}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">{t('reports.weekly.unitsSold')}</span>
                    <span className="font-mono-tabular font-semibold">
                      {fmtNum(detailReport.inventoryMovements.unitsSoldInWeek)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">{t('reports.weekly.unitsPurchased')}</span>
                    <span className="font-mono-tabular font-semibold text-[#079B87] dark:text-teal-400">
                      +{fmtNum(detailReport.inventoryMovements.unitsPurchasedInWeek)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">{t('reports.weekly.stockAdjustments')}</span>
                    <span className="font-mono-tabular">
                      +{fmtNum(detailReport.inventoryMovements.stockAdjustmentsAdded)} / -
                      {fmtNum(detailReport.inventoryMovements.stockAdjustmentsRemoved)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">{t('reports.weekly.closingStock')}</span>
                    <span className="font-mono-tabular font-semibold">
                      {fmtNum(detailReport.inventoryMovements.closingStockUnits)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-500">{t('inventory.stockCostTotal')}</span>
                    <span className="font-mono-tabular">
                      {fmtMoney(detailReport.inventoryMovements.stockCostValue, cur)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Products Sold Table */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs font-display font-bold text-[#101B35] dark:text-white">
                  {t('reports.weekly.productsSoldHeading')} ({detailReport.productsSold.length})
                </div>
                {detailReport.productsSold.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500 text-center">{t('common.noData')}</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50/70 dark:bg-slate-800/30 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="text-start py-2 px-4 font-medium">{t('inventory.name')}</th>
                          <th className="text-end py-2 px-3 font-medium">{t('reports.weekly.unitsSold')}</th>
                          <th className="text-end py-2 px-3 font-medium">{t('reports.grossSales')}</th>
                          <th className="text-end py-2 px-4 font-medium">{t('inventory.quantity')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {detailReport.productsSold.map((prod) => (
                          <tr key={prod.productId}>
                            <td className="py-2 px-4 font-medium">{prod.productName}</td>
                            <td className="py-2 px-3 text-end font-mono-tabular">
                              {fmtNum(prod.unitsSold)} {prod.unit || ''}
                            </td>
                            <td className="py-2 px-3 text-end font-mono-tabular font-semibold">
                              {fmtMoney(prod.revenue, cur)}
                            </td>
                            <td className="py-2 px-4 text-end font-mono-tabular text-slate-500">
                              {fmtNum(prod.remainingStock)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Expenses Breakdown */}
              {Object.keys(detailReport.expenseByCategory).length > 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-4 py-3 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs font-display font-bold text-[#101B35] dark:text-white flex items-center gap-2">
                    <CreditCard className="w-3.5 h-3.5 text-amber-600" />
                    <span>{t('reports.weekly.expensesBreakdownHeading')}</span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {Object.entries(detailReport.expenseByCategory)
                      .sort((a, b) => b[1] - a[1])
                      .map(([cat, amt]) => (
                        <div key={cat} className="px-4 py-2.5 flex items-center justify-between gap-4">
                          <span className="capitalize text-slate-700 dark:text-slate-300">
                            {t(`expenses.categories.${cat}`, { defaultValue: cat })}
                          </span>
                          <span className="font-mono-tabular font-semibold text-amber-700 dark:text-amber-400">
                            {fmtMoney(amt, cur)}
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* NEXORA AI Weekly Performance Analysis */}
              <div className="rounded-2xl border border-cyan-200 dark:border-cyan-900/60 bg-gradient-to-br from-cyan-50/50 via-white to-teal-50/40 dark:from-cyan-950/20 dark:via-slate-900 dark:to-teal-950/15 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Bot className="w-4 h-4 text-[#079B87]" />
                    <h4 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                      {t('reports.weekly.aiAnalysisHeading')}
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAnalyzeWeek(detailReport)}
                    disabled={Boolean(aiBusyWeekId)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#079B87] hover:bg-teal-700 text-white text-xs font-semibold disabled:opacity-60 print:hidden"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {aiBusyWeekId === detailReport.id
                        ? t('reports.weekly.analyzingAi')
                        : detailReport.aiInsights
                          ? t('reports.weekly.reanalyzeWithAi')
                          : t('reports.weekly.analyzeWithAi')}
                    </span>
                  </button>
                </div>

                {aiError && (
                  <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
                    {aiError}
                  </div>
                )}

                {detailReport.aiInsights ? (
                  <div className="space-y-3 text-xs text-slate-700 dark:text-slate-200">
                    <div className="font-display font-bold text-sm text-[#101B35] dark:text-white">
                      {detailReport.aiInsights.headline}
                    </div>
                    <p className="leading-relaxed">{detailReport.aiInsights.executiveSummary}</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="p-2.5 rounded-lg bg-white/80 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700">
                        {detailReport.aiInsights.salesComparisonNote}
                      </div>
                      <div className="p-2.5 rounded-lg bg-white/80 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700">
                        {detailReport.aiInsights.topProductsSummary}
                      </div>
                      <div className="p-2.5 rounded-lg bg-white/80 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700">
                        {detailReport.aiInsights.expenseTrendNote}
                      </div>
                      <div className="p-2.5 rounded-lg bg-white/80 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700">
                        {detailReport.aiInsights.debtObservation}
                      </div>
                    </div>
                    {detailReport.aiInsights.recommendations.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="font-semibold text-[#101B35] dark:text-white">
                          {t('reports.weekly.aiRecommendations')}
                        </div>
                        <ul className="list-disc ps-5 space-y-1">
                          {detailReport.aiInsights.recommendations.map((rec, i) => (
                            <li key={i}>{rec}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div className="text-[10px] text-slate-400 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>{detailReport.aiInsights.generatedAt}</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('reports.weekly.analyzeWithAi')}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
