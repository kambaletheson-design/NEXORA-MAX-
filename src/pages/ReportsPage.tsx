import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  BarChart3,
  Clock,
  CreditCard,
  Download,
  FileBarChart2,
  Search,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { NexoraAiInsightStrip } from '../components/ai/NexoraAiInsightStrip';
import { WeeklyHistorySection } from '../components/reports/WeeklyHistorySection';
import { DataFreshnessBar } from '../components/offline/DataFreshnessBar';
import { MutationFeedbackBanner, useMutationStatus } from '../components/offline/MutationFeedbackBanner';
import {
  ModuleBarDistributionChart,
  ModuleHeader,
  ModuleStatCard,
  StatusBadge,
} from '../components/ui/ModuleChrome';
import { computeBusinessAnalytics } from '../lib/analytics';
import { downloadCsv, generateEntityId } from '../lib/format';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import { safeSubtractMoney } from '../../shared/inventoryHelpers';
import {
  checkWeeklyReportingRollover,
  resolveWeeklyCycleTimezone,
} from '../../shared/weeklyCycleEngine';
import { CurrencyInput } from '../components/ui/CurrencyInput';
import { recordDebtPaymentAtomic } from '../services/firestoreService';
import type { DateRangePreset, PaymentMethod, Sale } from '../types/domain';

export function ReportsPage() {
  const { t } = useTranslation();
  const {
    user,
    activeBusiness,
    todayBizDate,
    fmtMoney,
    fmtNum,
    fmtDate,
    verifiedWorkspace,
    offlinePendingSummary,
  } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const focusSection = searchParams.get('section');
  const urlCustomer = searchParams.get('customer') || '';
  const [debtCustomerFilter, setDebtCustomerFilter] = useState(urlCustomer);
  const [range, setRange] = useState<DateRangePreset>('30d');
  const [settlingSale, setSettlingSale] = useState<Sale | null>(null);
  const [payAmount, setPayAmount] = useState<number | ''>('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [busy, setBusy] = useState(false);
  const [debtError, setDebtError] = useState<string | null>(null);
  const debtClientTxIdRef = useRef<string>('');
  const mutation = useMutationStatus();

  useEffect(() => {
    setDebtCustomerFilter(urlCustomer);
  }, [urlCustomer]);

  useEffect(() => {
    if (!activeBusiness?.id) return;
    try {
      const epochKey = `nexora_weekly_filter_epoch_reports_${activeBusiness.id}`;
      const prevEpoch = window.localStorage.getItem(epochKey);
      const rollover = checkWeeklyReportingRollover(
        prevEpoch,
        resolveWeeklyCycleTimezone(activeBusiness.timezone),
      );
      if (!prevEpoch || rollover.rolledOver) {
        window.localStorage.setItem(epochKey, rollover.currentWeekStartDate);
      }
      if (rollover.rolledOver) {
        setRange('week');
      }
    } catch {
      // Ignore storage failures
    }
  }, [activeBusiness?.id, activeBusiness?.timezone, todayBizDate]);

  useEffect(() => {
    if (!focusSection) return;
    const id =
      focusSection === 'debts'
        ? 'section-debts'
        : focusSection === 'pnl'
          ? 'section-pnl'
          : focusSection === 'weekly'
            ? 'section-weekly'
            : '';
    if (!id) return;
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [focusSection, urlCustomer]);

  const analytics = useMemo(
    () =>
      computeBusinessAnalytics(
        verifiedWorkspace.products,
        verifiedWorkspace.sales,
        verifiedWorkspace.expenses,
        range,
        verifiedWorkspace.incomes,
        verifiedWorkspace.purchases,
        activeBusiness?.timezone || 'UTC',
      ),
    [
      verifiedWorkspace.products,
      verifiedWorkspace.sales,
      verifiedWorkspace.expenses,
      range,
      verifiedWorkspace.incomes,
      verifiedWorkspace.purchases,
      activeBusiness?.timezone,
    ],
  );

  const openDebts = useMemo(
    () => verifiedWorkspace.sales.filter((s) => s.balanceDue > 0),
    [verifiedWorkspace.sales],
  );

  const filteredOpenDebts = useMemo(() => {
    const q = debtCustomerFilter.trim().toLowerCase();
    if (!q) return openDebts;
    return openDebts.filter(
      (s) =>
        s.customerName.toLowerCase().includes(q) ||
        (s.customerPhone || '').toLowerCase().includes(q) ||
        s.invoiceNumber.toLowerCase().includes(q),
    );
  }, [openDebts, debtCustomerFilter]);

  const frequentProducts = useMemo(() => {
    const map = new Map<
      string,
      { productId: string; productName: string; sku: string; ordersCount: number; quantitySold: number; revenue: number }
    >();
    for (const sale of analytics.filteredSales) {
      const seenInSale = new Set<string>();
      for (const item of sale.items) {
        const key = item.productId || item.sku || item.productName;
        const curr = map.get(key) || {
          productId: item.productId,
          productName: item.productName,
          sku: item.sku || '—',
          ordersCount: 0,
          quantitySold: 0,
          revenue: 0,
        };
        curr.quantitySold += Number(item.quantity) || 0;
        curr.revenue += Number(item.lineTotal) || 0;
        if (!seenInSale.has(key)) {
          curr.ordersCount += 1;
          seenInSale.add(key);
        }
        map.set(key, curr);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.quantitySold - a.quantitySold || b.ordersCount - a.ordersCount || b.revenue - a.revenue)
      .slice(0, 10);
  }, [analytics.filteredSales]);

  if (!activeBusiness || !user) return null;
  const cur = activeBusiness.currency;

  const netCashFlow = safeSubtractMoney(analytics.cashCollected, analytics.expensesTotal);

  const handleExportPnl = () => {
    const rows: Array<Array<string | number>> = [
      [t('reports.grossSales'), analytics.salesRevenue],
      [t('reports.otherIncome'), analytics.otherIncomeTotal],
      [t('reports.cogs'), analytics.cogs],
      [t('reports.grossProfit'), analytics.grossProfit],
      [t('reports.operatingExpenses'), analytics.operatingExpensesTotal],
      ...(analytics.inventoryPurchaseExpensesTotal > 0
        ? [[t('expenses.reports.inventoryPurchasesLabel'), analytics.inventoryPurchaseExpensesTotal]]
        : []),
      [t('reports.netProfit'), analytics.netProfit],
      [t('reports.profitMargin'), analytics.profitMarginPct],
      [t('reports.cashInflows'), analytics.cashCollected],
      [t('reports.netCashFlow'), netCashFlow],
      [t('reports.debtLedgerTitle'), analytics.outstandingDebts],
      [t('inventory.stockCostTotal'), analytics.stockCostValue],
    ];
    for (const cat of analytics.expenseByCategory) {
      rows.push([`${t('expenses.category')}: ${t(`expenses.categories.${cat.category}`)}`, cat.amount]);
    }
    downloadCsv(
      `${activeBusiness.name.replace(/\s+/g, '_')}_pnl_${range}.csv`,
      [t('common.status'), `${t('common.amount')} (${cur})`],
      rows,
    );
  };

  const handleSettleDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settlingSale || busy) return;
    setDebtError(null);
    const amt = payAmount === '' ? NaN : Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0 || amt > settlingSale.balanceDue) {
      setDebtError(t('common.errorOccurred'));
      return;
    }
    const txId = debtClientTxIdRef.current || generateEntityId('txpay');
    debtClientTxIdRef.current = txId;
    setBusy(true);
    mutation.setSaving();
    try {
      const res = await recordDebtPaymentAtomic(settlingSale, amt, payMethod, user.uid, txId);
      mutation.applyOutcome(
        res.mode,
        {
          saved: `${t('sales.recordPayment')}: ${settlingSale.invoiceNumber} confirmed on server.`,
          pending: `${t('sales.recordPayment')}: ${settlingSale.invoiceNumber} queued offline — not yet reflected in verified reports.`,
        },
        res.entityId,
      );
      debtClientTxIdRef.current = '';
      setSettlingSale(null);
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setDebtError(msg);
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
    }
  };

  const expenseChartItems = analytics.expenseByCategory.map((item, idx) => ({
    label: `${t(`expenses.categories.${item.category}`)} (${item.percentage}%)`,
    value: item.amount,
    displayValue: fmtMoney(item.amount),
    hex: idx % 2 === 0 ? '#6366F1' : '#4F46E5',
  }));

  return (
    <div className="space-y-6">
      <NexoraAiInsightStrip context="reports" />

      <ModuleHeader
        module="reports"
        icon={FileBarChart2}
        title={t('reports.title')}
        subtitle={t('reports.subtitle')}
        badge={
          <StatusBadge tone="indigo">
            {t(`dashboard.ranges.${range}`)} · {analytics.profitMarginPct}%
          </StatusBadge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg max-w-full overflow-x-auto">
              {(['week', '7d', '30d', '90d', 'all'] as DateRangePreset[]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setRange(preset)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    range === preset
                      ? 'bg-[#4F46E5] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t(`dashboard.ranges.${preset}`)}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleExportPnl}
              className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-[#4F46E5] hover:bg-indigo-700 text-white text-xs font-semibold whitespace-nowrap shadow-xs transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              {t('common.exportCsv')}
            </button>
          </div>
        }
      />

      <DataFreshnessBar />

      {offlinePendingSummary.totalPending > 0 && (
        <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
          <Clock className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            {t('offline.reportsVerifiedOnlyNotice', {
              count: offlinePendingSummary.totalPending,
              defaultValue:
                '{{count}} unconfirmed offline operation(s) are excluded from official financial reports until verified by the server.',
            })}
          </span>
        </div>
      )}

      <MutationFeedbackBanner status={mutation.status} onDismiss={mutation.reset} />

      {/* Indigo Financial Report KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ModuleStatCard
          module="reports"
          label={t('reports.grossSales')}
          value={fmtMoney(analytics.salesRevenue)}
          isMoney
          icon={BarChart3}
        />
        <ModuleStatCard
          module="reports"
          label={t('reports.netProfit')}
          value={fmtMoney(analytics.netProfit)}
          isMoney
          icon={TrendingUp}
          subtext={`${t('reports.profitMargin')}: ${analytics.profitMarginPct}%`}
          valueClassName={
            analytics.netProfit >= 0
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-rose-600 dark:text-rose-400'
          }
        />
        <ModuleStatCard
          module="finance"
          label={t('reports.netCashFlow')}
          value={fmtMoney(netCashFlow)}
          isMoney
          icon={Wallet}
        />
        <ModuleStatCard
          module={analytics.outstandingDebts > 0 ? 'tracking' : 'reports'}
          label={t('reports.debtLedgerTitle')}
          value={fmtMoney(analytics.outstandingDebts)}
          isMoney
          icon={CreditCard}
          subtext={`${openDebts.length} ${t('sales.unpaid')}`}
        />
      </div>

      {/* P&L and Cash Flow */}
      <div id="section-pnl" className="grid grid-cols-1 lg:grid-cols-2 gap-6 scroll-mt-20">
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden nx-card-hover hover:border-indigo-300 dark:hover:border-indigo-700">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-indigo-50/40 dark:bg-indigo-950/20">
            <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
              {t('reports.pnlTitle')}
            </h2>
            <StatusBadge tone="indigo">{t(`dashboard.ranges.${range}`)}</StatusBadge>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
            <div className="px-5 py-3.5 flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1">
              <span className="text-slate-600 dark:text-slate-300">{t('reports.grossSales')}</span>
              <span className="font-mono-tabular font-medium break-words text-end">
                {fmtMoney(analytics.salesRevenue)}
              </span>
            </div>
            <div className="px-5 py-3.5 flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1">
              <span className="text-slate-600 dark:text-slate-300">{t('reports.otherIncome')}</span>
              <span className="font-mono-tabular font-medium text-emerald-700 dark:text-emerald-400 break-words text-end">
                {fmtMoney(analytics.otherIncomeTotal)}
              </span>
            </div>
            <div className="px-5 py-3.5 flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1">
              <span className="text-slate-600 dark:text-slate-300">{t('reports.cogs')}</span>
              <span className="font-mono-tabular text-slate-600 dark:text-slate-300 break-words text-end">
                ({fmtMoney(analytics.cogs)})
              </span>
            </div>
            <div className="px-5 py-3.5 flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1 bg-slate-50/70 dark:bg-slate-800/40 font-medium">
              <span>{t('reports.grossProfit')}</span>
              <span className="font-mono-tabular break-words text-end">{fmtMoney(analytics.grossProfit)}</span>
            </div>
            <div className="px-5 py-3.5 flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1">
              <span className="text-slate-600 dark:text-slate-300">{t('reports.operatingExpenses')}</span>
              <span className="font-mono-tabular text-amber-700 dark:text-amber-400 break-words text-end">
                ({fmtMoney(analytics.operatingExpensesTotal)})
              </span>
            </div>
            {analytics.inventoryPurchaseExpensesTotal > 0 && (
              <div className="px-5 py-3 bg-amber-50/40 dark:bg-amber-950/15 space-y-1">
                <div className="flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1 text-xs">
                  <span className="text-slate-600 dark:text-slate-300">
                    {t('expenses.reports.inventoryPurchasesLabel')}
                  </span>
                  <span className="font-mono-tabular text-slate-600 dark:text-slate-300 break-words text-end">
                    {fmtMoney(analytics.inventoryPurchaseExpensesTotal)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                  {t('expenses.reports.noDoubleCountNote')}
                </p>
              </div>
            )}
            <div className="px-5 py-4 flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1 font-bold text-base">
              <span>{t('reports.netProfit')}</span>
              <span
                className={`font-mono-tabular break-words text-end ${
                  analytics.netProfit >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {fmtMoney(analytics.netProfit)}
              </span>
            </div>
            <div className="px-5 py-3 flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1 text-xs text-slate-500">
              <span>{t('reports.profitMargin')}</span>
              <span className="font-mono-tabular">{analytics.profitMarginPct}%</span>
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden nx-card-hover hover:border-indigo-300 dark:hover:border-indigo-700">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-indigo-50/40 dark:bg-indigo-950/20">
              <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
                {t('reports.cashFlowTitle')}
              </h2>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              <div className="px-5 py-3.5 flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1">
                <span className="text-slate-600 dark:text-slate-300">{t('reports.cashInflows')}</span>
                <span className="font-mono-tabular font-medium text-emerald-700 dark:text-emerald-400 break-words text-end">
                  {fmtMoney(analytics.cashCollected)}
                </span>
              </div>
              <div className="px-5 py-3.5 flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1">
                <span className="text-slate-600 dark:text-slate-300">{t('reports.cashOutflows')}</span>
                <span className="font-mono-tabular font-medium text-amber-700 dark:text-amber-400 break-words text-end">
                  ({fmtMoney(analytics.expensesTotal)})
                </span>
              </div>
              <div className="px-5 py-4 flex flex-wrap justify-between items-baseline gap-x-4 gap-y-1 font-bold text-base">
                <span>{t('reports.netCashFlow')}</span>
                <span
                  className={`font-mono-tabular break-words text-end ${
                    netCashFlow >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {fmtMoney(netCashFlow)}
                </span>
              </div>
            </div>
          </div>

          <ModuleBarDistributionChart
            module="reports"
            title={t('expenses.title')}
            subtitle={t(`dashboard.ranges.${range}`)}
            items={expenseChartItems}
            emptyText={t('common.noData')}
          />
        </div>
      </div>

      {/* Most Frequently Sold Products */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-indigo-50/30 dark:bg-indigo-950/15">
          <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
            {t('dashboard.topProductsTitle')}
          </h2>
          <StatusBadge tone="indigo">{t(`dashboard.ranges.${range}`)}</StatusBadge>
        </div>
        {frequentProducts.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            {t('common.noData')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-start py-2.5 px-5 font-medium">{t('inventory.name')}</th>
                  <th className="text-end py-2.5 px-4 font-medium">{t('salesSummary.transactionsShort')}</th>
                  <th className="text-end py-2.5 px-4 font-medium">{t('sales.qty')}</th>
                  <th className="text-end py-2.5 px-5 font-medium">{t('sales.total')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {frequentProducts.map((p, idx) => (
                  <tr key={`${p.productId || p.sku}-${idx}`} className="hover:bg-indigo-50/30 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-5">
                      <div className="font-medium text-[#101B35] dark:text-slate-100">
                        {idx + 1}. {p.productName}
                      </div>
                      <div className="text-xs text-slate-500 font-mono">{p.sku}</div>
                    </td>
                    <td className="py-3 px-4 text-end font-mono-tabular text-slate-600 dark:text-slate-300">
                      {fmtNum(p.ordersCount)}
                    </td>
                    <td className="py-3 px-4 text-end font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400">
                      {fmtNum(p.quantitySold)}
                    </td>
                    <td className="py-3 px-5 text-end font-mono-tabular font-medium">
                      {fmtMoney(p.revenue)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Automatic Monday–Sunday Weekly Business History & AI Analysis */}
      <WeeklyHistorySection />

      {/* Outstanding Customer Debts Ledger */}
      <div
        id="section-debts"
        className={`bg-white dark:bg-slate-900 border rounded-xl overflow-hidden scroll-mt-20 transition-shadow ${
          focusSection === 'debts'
            ? 'border-[#6366F1] ring-2 ring-[#6366F1]/25'
            : 'border-slate-200/90 dark:border-slate-800'
        }`}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-indigo-50/30 dark:bg-indigo-950/15">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
              {t('reports.debtLedgerTitle')}
            </h2>
            <StatusBadge tone={filteredOpenDebts.length > 0 ? 'warning' : 'success'}>
              {filteredOpenDebts.length}
            </StatusBadge>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={debtCustomerFilter}
                onChange={(e) => setDebtCustomerFilter(e.target.value)}
                placeholder={t('sales.customerName')}
                className="ps-8 pe-7 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-[#6366F1]/40"
              />
              {debtCustomerFilter && (
                <button
                  type="button"
                  aria-label={t('common.cancel')}
                  onClick={() => {
                    setDebtCustomerFilter('');
                    if (searchParams.has('customer')) {
                      const next = new URLSearchParams(searchParams);
                      next.delete('customer');
                      setSearchParams(next, { replace: true });
                    }
                  }}
                  className="absolute end-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <span className="text-xs font-mono-tabular font-semibold text-amber-700 dark:text-amber-400 break-words">
              {t('sales.balanceDue')}: {fmtMoney(analytics.outstandingDebts)}
            </span>
          </div>
        </div>

        {filteredOpenDebts.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            {t('reports.noDebts')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-start py-2.5 px-5 font-medium">{t('sales.invoiceNo')}</th>
                  <th className="text-start py-2.5 px-4 font-medium">{t('sales.customerName')}</th>
                  <th className="text-start py-2.5 px-4 font-medium">{t('common.date')}</th>
                  <th className="text-end py-2.5 px-4 font-medium">{t('sales.total')}</th>
                  <th className="text-end py-2.5 px-4 font-medium">{t('sales.balanceDue')}</th>
                  <th className="text-end py-2.5 px-5 font-medium">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredOpenDebts.map((s) => (
                  <tr key={s.id} className="hover:bg-indigo-50/30 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-5 font-mono-tabular font-semibold text-[#101B35] dark:text-white">
                      {s.invoiceNumber}
                    </td>
                    <td className="py-3 px-4">{s.customerName}</td>
                    <td className="py-3 px-4 text-slate-500">{fmtDate(s.saleDate)}</td>
                    <td className="py-3 px-4 text-end font-mono-tabular">
                      {fmtMoney(s.totalAmount, s.currency)}
                    </td>
                    <td className="py-3 px-4 text-end font-mono-tabular font-semibold text-amber-700 dark:text-amber-400">
                      {fmtMoney(s.balanceDue, s.currency)}
                    </td>
                    <td className="py-3 px-5 text-end">
                      <button
                        type="button"
                        onClick={() => {
                          debtClientTxIdRef.current = generateEntityId('txpay');
                          setSettlingSale(s);
                          setPayAmount(s.balanceDue);
                          setPayMethod('cash');
                          setDebtError(null);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#4F46E5] hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition-colors"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        {t('sales.recordPayment')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {settlingSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
            <div className="h-1 w-full bg-gradient-to-r from-[#6366F1] to-indigo-400" />
            <div className="p-6">
              <div className="flex items-center justify-between gap-2 mb-1">
                <h3 className="text-base font-display font-bold text-[#101B35] dark:text-white">
                  {t('sales.recordPayment')} · {settlingSale.invoiceNumber}
                </h3>
                <button
                  type="button"
                  onClick={() => setSettlingSale(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-slate-500 mb-4">
                {settlingSale.customerName} · {t('sales.balanceDue')}:{' '}
                <span className="font-mono-tabular font-semibold">
                  {fmtMoney(settlingSale.balanceDue, settlingSale.currency)}
                </span>
              </p>
              {debtError && (
                <div className="mb-3 p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
                  {debtError}
                </div>
              )}
              <form onSubmit={handleSettleDebt} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('sales.paymentAmount')}</label>
                  <CurrencyInput
                    allowDecimals
                    allowZero={false}
                    currencyPrefix={settlingSale.currency || cur}
                    maxAmount={settlingSale.balanceDue}
                    value={payAmount}
                    onValueChange={setPayAmount}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('sales.paymentMethod')}</label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#6366F1]/30 focus:border-[#6366F1]"
                  >
                    <option value="cash">{t('sales.methods.cash')}</option>
                    <option value="mobile_money">{t('sales.methods.mobile_money')}</option>
                    <option value="bank_transfer">{t('sales.methods.bank_transfer')}</option>
                    <option value="card">{t('sales.methods.card')}</option>
                  </select>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSettlingSale(null)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-lg bg-[#4F46E5] hover:bg-indigo-700 text-white text-sm font-semibold disabled:opacity-50"
                  >
                    {busy ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
