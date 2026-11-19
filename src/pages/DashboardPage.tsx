import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Boxes,
  FileText,
  Plus,
  Receipt,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { computeBusinessAnalytics } from '../lib/analytics';
import { DailyAiSummaryCard } from '../components/dashboard/DailyAiSummaryCard';
import { NexoraAiAssistantWidget } from '../components/dashboard/NexoraAiAssistantWidget';
import { NexoraGuardOverviewCard } from '../components/dashboard/NexoraGuardOverviewCard';
import { InvoiceModal } from '../components/ui/InvoiceModal';
import { DashboardSkeleton } from '../components/ui/LoadingSkeleton';
import { RevenueTrendChart } from '../components/ui/RevenueTrendChart';
import type { DateRangePreset, Sale } from '../types/domain';

export function DashboardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    activeBusiness,
    regionalFormat,
    fmtMoney,
    fmtNum,
    fmtDate,
    products,
    sales,
    incomes,
    purchases,
    expenses,
    workspaceDataLoading,
    language,
    changeLanguage,
  } = useAuth();
  const [range, setRange] = useState<DateRangePreset>('30d');
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);

  const analytics = useMemo(
    () =>
      computeBusinessAnalytics(
        products,
        sales,
        expenses,
        range,
        incomes,
        purchases,
        activeBusiness?.timezone || 'UTC',
      ),
    [products, sales, expenses, range, incomes, purchases, activeBusiness?.timezone],
  );

  if (!activeBusiness) return null;
  if (workspaceDataLoading) return <DashboardSkeleton />;

  const avgOrderValue =
    analytics.salesCount > 0 ? analytics.revenue / analytics.salesCount : 0;

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t('dashboard.title')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {t('dashboard.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Date Range Segmented Control */}
          <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
            {(['7d', '30d', '90d', 'all'] as DateRangePreset[]).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setRange(preset)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  range === preset
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {t(`dashboard.ranges.${preset}`)}
              </button>
            ))}
          </div>

          {/* Instant Bilingual Language Switcher (Kiswahili / English) */}
          <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => void changeLanguage('sw')}
              className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                language === 'sw'
                  ? 'bg-white dark:bg-slate-800 text-teal-700 dark:text-teal-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Kiswahili
            </button>
            <button
              type="button"
              onClick={() => void changeLanguage('en')}
              className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                language === 'en'
                  ? 'bg-white dark:bg-slate-800 text-teal-700 dark:text-teal-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              English
            </button>
          </div>

          <button
            type="button"
            onClick={() => navigate('/sales')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-teal-700 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('dashboard.recordSale')}
          </button>
        </div>
      </div>

      {/* 6 Primary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{t('dashboard.kpis.revenue')}</span>
            <TrendingUp className="w-4 h-4 text-teal-600 dark:text-teal-400" />
          </div>
          <div className="mt-2 text-2xl font-display font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
            {fmtMoney(analytics.revenue)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
            {t('reports.cashInflows')}: {fmtMoney(analytics.cashCollected)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{t('dashboard.kpis.expenses')}</span>
            <ArrowDownRight className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-display font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
            {fmtMoney(analytics.expensesTotal)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
            {fmtNum(analytics.filteredExpenses.length)} · {t('reports.cogs')}: {fmtMoney(analytics.cogs)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{t('dashboard.kpis.netProfit')}</span>
            <ArrowUpRight
              className={`w-4 h-4 ${
                analytics.netProfit >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            />
          </div>
          <div
            className={`mt-2 text-2xl font-display font-bold font-mono-tabular ${
              analytics.netProfit >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {fmtMoney(analytics.netProfit)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
            {t('reports.profitMargin')}: {fmtNum(analytics.profitMarginPct)}% · {t('reports.grossProfit')}: {fmtMoney(analytics.grossProfit)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{t('dashboard.kpis.totalSales')}</span>
            <Receipt className="w-4 h-4 text-slate-500" />
          </div>
          <div className="mt-2 text-2xl font-display font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
            {fmtNum(analytics.salesCount)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
            {t('reports.grossSales')}: {fmtMoney(avgOrderValue)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{t('dashboard.kpis.debts')}</span>
            <Wallet className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-display font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
            {fmtMoney(analytics.outstandingDebts)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
            {fmtNum(sales.filter((s) => s.balanceDue > 0).length)} · {t('reports.debtLedgerTitle')}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{t('dashboard.kpis.stockValue')}</span>
            <Boxes className="w-4 h-4 text-slate-500" />
          </div>
          <div className="mt-2 text-2xl font-display font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
            {fmtMoney(analytics.stockCostValue)}
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
            {t('inventory.stockRetailTotal')}: {fmtMoney(analytics.stockRetailValue)} · {fmtNum(analytics.activeProductCount)}
          </div>
        </div>
      </div>

      {/* Gemini Daily Financial Trends & Operational Suggestions */}
      <DailyAiSummaryCard analytics={analytics} range={range} />

      {/* Interactive NEXORA AI Business Assistant (Session-Persistent Multi-Turn Chat) */}
      <NexoraAiAssistantWidget />

      {/* NEXORA GUARD – Smart Security & Tracking Overview */}
      <NexoraGuardOverviewCard />

      {/* Trend Chart */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <h2 className="text-base font-display font-semibold text-slate-900 dark:text-slate-100">
            {t('dashboard.trendTitle')}
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/inventory')}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {t('dashboard.addProduct')}
            </button>
            <button
              type="button"
              onClick={() => navigate('/expenses')}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {t('dashboard.recordExpense')}
            </button>
          </div>
        </div>
        <RevenueTrendChart
          data={analytics.trendSeries}
          currency={activeBusiness.currency}
          regionalFormat={regionalFormat}
          emptyText={t('dashboard.emptyTrend')}
        />
      </div>

      {/* Best Sellers & Low Stock Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-base font-display font-semibold">{t('dashboard.topProductsTitle')}</h2>
            <button
              type="button"
              onClick={() => navigate('/sales')}
              className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
            >
              {t('nav.sales')}
            </button>
          </div>
          {analytics.topProducts.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              {t('dashboard.emptySales')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="text-start py-2.5 px-5 font-medium">{t('inventory.name')}</th>
                    <th className="text-end py-2.5 px-4 font-medium">{t('sales.qty')}</th>
                    <th className="text-end py-2.5 px-4 font-medium">{t('inventory.quantity')}</th>
                    <th className="text-end py-2.5 px-5 font-medium">{t('dashboard.kpis.revenue')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {analytics.topProducts.map((p) => (
                    <tr key={p.productId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{p.name}</div>
                        <div className="text-xs font-mono text-slate-500">{p.sku}</div>
                      </td>
                      <td className="py-2.5 px-4 text-end font-mono-tabular">{fmtNum(p.unitsSold)}</td>
                      <td className="py-2.5 px-4 text-end font-mono-tabular">{fmtNum(p.currentStock)}</td>
                      <td className="py-2.5 px-5 text-end font-mono-tabular font-medium">
                        {fmtMoney(p.revenue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-base font-display font-semibold">{t('dashboard.lowStockTitle')}</h2>
            <button
              type="button"
              onClick={() => navigate('/inventory')}
              className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
            >
              {t('nav.inventory')}
            </button>
          </div>
          {analytics.lowStockProducts.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              {t('dashboard.emptyLowStock')}
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {analytics.lowStockProducts.slice(0, 6).map((item) => (
                <div
                  key={item.id}
                  className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{item.name}</div>
                    <div className="text-xs text-slate-500 font-mono">
                      {item.sku} · {t('inventory.minStock')}: {fmtNum(item.minStockLevel)} {item.unit}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <AlertTriangle
                      className={`w-4 h-4 ${
                        item.quantity <= 0 ? 'text-red-600' : 'text-amber-600'
                      }`}
                    />
                    <span
                      className={`text-sm font-mono-tabular font-semibold ${
                        item.quantity <= 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {fmtNum(item.quantity)} {item.unit}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Sales */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-display font-semibold">{t('dashboard.recentSalesTitle')}</h2>
          <button
            type="button"
            onClick={() => navigate('/sales')}
            className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
          >
            {t('nav.sales')}
          </button>
        </div>
        {analytics.filteredSales.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            {t('dashboard.emptySales')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="text-start py-2.5 px-5 font-medium">{t('sales.invoiceNo')}</th>
                  <th className="text-start py-2.5 px-4 font-medium">{t('sales.customerName')}</th>
                  <th className="text-start py-2.5 px-4 font-medium">{t('common.date')}</th>
                  <th className="text-start py-2.5 px-4 font-medium">{t('common.status')}</th>
                  <th className="text-end py-2.5 px-4 font-medium">{t('sales.total')}</th>
                  <th className="text-end py-2.5 px-5 font-medium">{t('sales.viewInvoice')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {analytics.filteredSales.slice(0, 6).map((sale) => (
                  <tr key={sale.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-5 font-mono-tabular font-medium">{sale.invoiceNumber}</td>
                    <td className="py-2.5 px-4">{sale.customerName}</td>
                    <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400">
                      {fmtDate(sale.saleDate)}
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`text-xs font-medium ${
                          sale.paymentStatus === 'paid'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : sale.paymentStatus === 'partial'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {t(`sales.${sale.paymentStatus}`)}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-end font-mono-tabular font-medium">
                      {fmtMoney(sale.totalAmount, sale.currency)}
                    </td>
                    <td className="py-2.5 px-5 text-end">
                      <button
                        type="button"
                        onClick={() => setSelectedSale(sale)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        {t('sales.viewInvoice')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <InvoiceModal
        sale={selectedSale}
        business={activeBusiness}
        onClose={() => setSelectedSale(null)}
      />
    </div>
  );
}
