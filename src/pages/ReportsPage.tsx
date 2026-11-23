import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CreditCard, Download, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { NexoraAiInsightStrip } from '../components/ai/NexoraAiInsightStrip';
import { DataFreshnessBar } from '../components/offline/DataFreshnessBar';
import { computeBusinessAnalytics } from '../lib/analytics';
import { downloadCsv } from '../lib/format';
import { recordDebtPaymentAtomic } from '../services/firestoreService';
import type { DateRangePreset, PaymentMethod, Sale } from '../types/domain';

export function ReportsPage() {
  const { t } = useTranslation();
  const {
    user,
    activeBusiness,
    fmtMoney,
    fmtDate,
    products,
    sales,
    incomes,
    purchases,
    expenses,
  } = useAuth();
  const [searchParams] = useSearchParams();
  const focusSection = searchParams.get('section');
  const [range, setRange] = useState<DateRangePreset>('30d');
  const [settlingSale, setSettlingSale] = useState<Sale | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [busy, setBusy] = useState(false);
  const [debtError, setDebtError] = useState<string | null>(null);

  useEffect(() => {
    if (!focusSection) return;
    const id = focusSection === 'debts' ? 'section-debts' : focusSection === 'pnl' ? 'section-pnl' : '';
    if (!id) return;
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [focusSection]);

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

  const openDebts = useMemo(
    () => sales.filter((s) => s.balanceDue > 0),
    [sales],
  );

  if (!activeBusiness || !user) return null;
  const cur = activeBusiness.currency;

  const netCashFlow = analytics.cashCollected - analytics.expensesTotal;

  const handleExportPnl = () => {
    const rows: Array<Array<string | number>> = [
      [t('reports.grossSales'), analytics.salesRevenue],
      [t('reports.otherIncome'), analytics.otherIncomeTotal],
      [t('reports.cogs'), analytics.cogs],
      [t('reports.grossProfit'), analytics.grossProfit],
      [t('reports.operatingExpenses'), analytics.expensesTotal],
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
    if (!settlingSale) return;
    setDebtError(null);
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0 || amt > settlingSale.balanceDue) {
      setDebtError(t('common.errorOccurred'));
      return;
    }
    setBusy(true);
    try {
      await recordDebtPaymentAtomic(settlingSale, amt, payMethod, user.uid);
      setSettlingSale(null);
    } catch (err) {
      setDebtError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <NexoraAiInsightStrip context="reports" />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">{t('reports.title')}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{t('reports.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
            {(['7d', '30d', '90d', 'all'] as DateRangePreset[]).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setRange(preset)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  range === preset
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                {t(`dashboard.ranges.${preset}`)}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportPnl}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {t('common.exportCsv')}
          </button>
        </div>
      </div>

      <DataFreshnessBar />

      {/* P&L and Cash Flow */}
      <div id="section-pnl" className="grid grid-cols-1 lg:grid-cols-2 gap-6 scroll-mt-20">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-base font-display font-semibold">{t('reports.pnlTitle')}</h2>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
            <div className="px-5 py-3.5 flex justify-between">
              <span className="text-slate-600 dark:text-slate-300">{t('reports.grossSales')}</span>
              <span className="font-mono-tabular font-medium">
                {fmtMoney(analytics.salesRevenue)}
              </span>
            </div>
            <div className="px-5 py-3.5 flex justify-between">
              <span className="text-slate-600 dark:text-slate-300">{t('reports.otherIncome')}</span>
              <span className="font-mono-tabular font-medium text-emerald-700 dark:text-emerald-400">
                {fmtMoney(analytics.otherIncomeTotal)}
              </span>
            </div>
            <div className="px-5 py-3.5 flex justify-between">
              <span className="text-slate-600 dark:text-slate-300">{t('reports.cogs')}</span>
              <span className="font-mono-tabular text-slate-600 dark:text-slate-300">
                ({fmtMoney(analytics.cogs)})
              </span>
            </div>
            <div className="px-5 py-3.5 flex justify-between bg-slate-50/70 dark:bg-slate-800/40 font-medium">
              <span>{t('reports.grossProfit')}</span>
              <span className="font-mono-tabular">{fmtMoney(analytics.grossProfit)}</span>
            </div>
            <div className="px-5 py-3.5 flex justify-between">
              <span className="text-slate-600 dark:text-slate-300">{t('reports.operatingExpenses')}</span>
              <span className="font-mono-tabular text-amber-700 dark:text-amber-400">
                ({fmtMoney(analytics.expensesTotal)})
              </span>
            </div>
            <div className="px-5 py-4 flex justify-between font-bold text-base">
              <span>{t('reports.netProfit')}</span>
              <span
                className={`font-mono-tabular ${
                  analytics.netProfit >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {fmtMoney(analytics.netProfit)}
              </span>
            </div>
            <div className="px-5 py-3 flex justify-between text-xs text-slate-500">
              <span>{t('reports.profitMargin')}</span>
              <span className="font-mono-tabular">{analytics.profitMarginPct}%</span>
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-base font-display font-semibold">{t('reports.cashFlowTitle')}</h2>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              <div className="px-5 py-3.5 flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">{t('reports.cashInflows')}</span>
                <span className="font-mono-tabular font-medium text-emerald-700 dark:text-emerald-400">
                  {fmtMoney(analytics.cashCollected)}
                </span>
              </div>
              <div className="px-5 py-3.5 flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">{t('reports.cashOutflows')}</span>
                <span className="font-mono-tabular font-medium text-amber-700 dark:text-amber-400">
                  ({fmtMoney(analytics.expensesTotal)})
                </span>
              </div>
              <div className="px-5 py-4 flex justify-between font-bold text-base">
                <span>{t('reports.netCashFlow')}</span>
                <span
                  className={`font-mono-tabular ${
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

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <h3 className="text-sm font-display font-semibold mb-3">{t('expenses.title')}</h3>
            {analytics.expenseByCategory.length === 0 ? (
              <p className="text-xs text-slate-500">{t('common.noData')}</p>
            ) : (
              <div className="space-y-3">
                {analytics.expenseByCategory.map((item) => (
                  <div key={item.category} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-700 dark:text-slate-300">
                        {t(`expenses.categories.${item.category}`)}
                      </span>
                      <span className="font-mono-tabular">
                        {fmtMoney(item.amount)} ({item.percentage}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-teal-600 dark:bg-teal-500 rounded-full"
                        style={{ width: `${Math.min(100, item.percentage)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Outstanding Customer Debts Ledger */}
      <div
        id="section-debts"
        className={`bg-white dark:bg-slate-900 border rounded-xl overflow-hidden scroll-mt-20 transition-shadow ${
          focusSection === 'debts'
            ? 'border-teal-500 ring-2 ring-teal-500/20'
            : 'border-slate-200 dark:border-slate-800'
        }`}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-display font-semibold">{t('reports.debtLedgerTitle')}</h2>
          <span className="text-xs font-mono-tabular font-semibold text-amber-700 dark:text-amber-400">
            {t('sales.balanceDue')}: {fmtMoney(analytics.outstandingDebts)}
          </span>
        </div>

        {openDebts.length === 0 ? (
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
                {openDebts.map((s) => (
                  <tr key={s.id}>
                    <td className="py-3 px-5 font-mono-tabular font-medium">{s.invoiceNumber}</td>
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
                          setSettlingSale(s);
                          setPayAmount(String(s.balanceDue));
                          setPayMethod('cash');
                          setDebtError(null);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between gap-2 mb-1">
              <h3 className="text-base font-display font-semibold">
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
                <input
                  type="number"
                  step="0.01"
                  max={settlingSale.balanceDue}
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{t('sales.paymentMethod')}</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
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
                  className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium disabled:opacity-50"
                >
                  {busy ? '...' : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
