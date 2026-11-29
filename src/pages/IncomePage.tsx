import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Download, Edit3, Layers, Plus, Search, Trash2, TrendingUp, Wallet, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { createIncome, deleteIncome, updateIncome } from '../services/firestoreService';
import { downloadCsv } from '../lib/format';
import { MAX_FINANCIAL_AMOUNT, safeSumMoney } from '../../shared/inventoryHelpers';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import { CurrencyInput } from '../components/ui/CurrencyInput';
import {
  ModuleBarDistributionChart,
  ModuleHeader,
  ModuleStatCard,
  StatusBadge,
} from '../components/ui/ModuleChrome';
import { getModuleTheme } from '../lib/moduleTheme';
import { INCOME_SOURCES, type Income } from '../types/domain';

const INCOME_PAGE_SIZE = 20;

const incomeSchema = z.object({
  title: z.string().trim().min(1).max(140),
  source: z.enum(['service_fee', 'commission', 'grant_subsidy', 'investment', 'rental', 'other']),
  amount: z.number().positive().max(MAX_FINANCIAL_AMOUNT),
  payer: z.string().max(120).optional(),
  paymentMethod: z.enum(['cash', 'mobile_money', 'bank_transfer', 'card']),
  incomeDate: z.string().min(8).max(32),
  notes: z.string().max(500).optional(),
});

type IncomeFormValues = z.infer<typeof incomeSchema>;

export function IncomePage() {
  const { t } = useTranslation();
  const financeTheme = getModuleTheme('finance');
  const { user, activeBusiness, incomes, workspaceDataLoading, fmtMoney, fmtNum, fmtDate, todayBizDate } = useAuth();

  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [incomePage, setIncomePage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Income | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Income | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const form = useForm<IncomeFormValues>({
    resolver: zodResolver(incomeSchema),
    defaultValues: {
      title: '',
      source: 'service_fee',
      amount: 0,
      payer: '',
      paymentMethod: 'bank_transfer',
      incomeDate: todayBizDate,
      notes: '',
    },
  });

  const filteredIncomes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return incomes.filter((inc) => {
      if (sourceFilter !== 'all' && inc.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        inc.title.toLowerCase().includes(q) ||
        (inc.payer || '').toLowerCase().includes(q)
      );
    });
  }, [incomes, search, sourceFilter]);

  useEffect(() => {
    setIncomePage(1);
  }, [search, sourceFilter]);

  const totalIncomePages = Math.max(1, Math.ceil(filteredIncomes.length / INCOME_PAGE_SIZE));
  const safeIncomePage = Math.min(incomePage, totalIncomePages);
  const pagedIncomes = useMemo(() => {
    const start = (safeIncomePage - 1) * INCOME_PAGE_SIZE;
    return filteredIncomes.slice(start, start + INCOME_PAGE_SIZE);
  }, [filteredIncomes, safeIncomePage]);

  const totalIncome = useMemo(
    () => safeSumMoney(filteredIncomes, (i) => i.amount),
    [filteredIncomes],
  );

  const sourceBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    for (const inc of filteredIncomes) {
      map.set(inc.source, (map.get(inc.source) || 0) + (inc.amount || 0));
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([src, val]) => ({
        label: t(`income.sources.${src}`),
        value: val,
        displayValue: fmtMoney(val),
      }));
  }, [filteredIncomes, fmtMoney, t]);

  const openCreate = () => {
    setEditing(null);
    form.reset({
      title: '',
      source: 'service_fee',
      amount: 0,
      payer: '',
      paymentMethod: 'bank_transfer',
      incomeDate: todayBizDate,
      notes: '',
    });
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEdit = (inc: Income) => {
    setEditing(inc);
    form.reset({
      title: inc.title,
      source: inc.source,
      amount: inc.amount,
      payer: inc.payer || '',
      paymentMethod: inc.paymentMethod,
      incomeDate: inc.incomeDate,
      notes: inc.notes || '',
    });
    setErrorMsg(null);
    setModalOpen(true);
  };

  const onSubmit = async (values: IncomeFormValues) => {
    if (!user || !activeBusiness || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (editing) {
        await updateIncome(editing, values, user.uid);
      } else {
        await createIncome({
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          title: values.title,
          source: values.source,
          amount: values.amount,
          payer: values.payer,
          paymentMethod: values.paymentMethod,
          currency: activeBusiness.currency,
          incomeDate: values.incomeDate,
          notes: values.notes,
        });
      }
      setModalOpen(false);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!user || !deleteTarget) return;
    setPageError(null);
    setBusy(true);
    try {
      await deleteIncome(deleteTarget, user.uid);
      setDeleteTarget(null);
    } catch (err: unknown) {
      setPageError(err instanceof Error ? err.message : t('common.errorOccurred'));
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const handleExport = () => {
    downloadCsv(
      `nexora-income-${todayBizDate}.csv`,
      [
        t('common.date'),
        t('income.incomeTitle'),
        t('income.source'),
        t('income.payer'),
        t('sales.paymentMethod'),
        t('onboarding.currency'),
        t('common.amount'),
      ],
      filteredIncomes.map((i) => [
        i.incomeDate,
        i.title,
        t(`income.sources.${i.source}`),
        i.payer || '',
        t(`sales.methods.${i.paymentMethod}`),
        i.currency || activeBusiness?.currency || '',
        i.amount,
      ]),
    );
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        module="finance"
        icon={Wallet}
        title={t('income.title')}
        subtitle={t('income.subtitle')}
        badge={
          <StatusBadge tone="purple">
            {fmtNum(filteredIncomes.length)}
          </StatusBadge>
        }
        actions={
          <>
            <button
              type="button"
              onClick={handleExport}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${financeTheme.softBtn}`}
            >
              <Download className="w-4 h-4" />
              {t('common.exportCsv')}
            </button>
            <button
              type="button"
              onClick={openCreate}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${financeTheme.primaryBtn}`}
            >
              <Plus className="w-4 h-4" />
              {t('income.addIncome')}
            </button>
          </>
        }
      />

      {pageError && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{pageError}</span>
          <button type="button" onClick={() => setPageError(null)} className="p-1 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Finance KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <ModuleStatCard
          module="finance"
          icon={TrendingUp}
          label={t('reports.otherIncome')}
          value={fmtMoney(totalIncome)}
          isMoney
          subtext={`${fmtNum(filteredIncomes.length)} ${t('income.title')}`}
        />
        <ModuleStatCard
          module="finance"
          icon={Wallet}
          label={t('common.all')}
          value={fmtNum(incomes.length)}
        />
        <ModuleStatCard
          module="finance"
          icon={Layers}
          label={t('income.source')}
          value={sourceBreakdown[0]?.label || '—'}
          subtext={sourceBreakdown[0]?.displayValue}
        />
      </div>

      {!workspaceDataLoading && sourceBreakdown.length > 0 && (
        <ModuleBarDistributionChart
          module="finance"
          title={t('income.source')}
          subtitle={fmtMoney(totalIncome)}
          items={sourceBreakdown}
          emptyText={t('common.noData')}
        />
      )}

      {/* Filters & Total */}
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
        <div className="flex flex-1 gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('common.search')}
              className="w-full ps-9 pe-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#101B35] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]"
            />
          </div>
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]"
          >
            <option value="all">{t('common.all')}</option>
            {INCOME_SOURCES.map((src) => (
              <option key={src} value={src}>
                {t(`income.sources.${src}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="text-sm font-semibold text-[#101B35] dark:text-slate-100 tabular-nums break-words">
          {t('reports.otherIncome')}: <span className="text-violet-700 dark:text-violet-400">{fmtMoney(totalIncome)}</span>
        </div>
      </div>

      {workspaceDataLoading ? (
        <TableSkeleton />
      ) : filteredIncomes.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('common.noData')}</p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto shadow-[0_1px_3px_rgba(16,27,53,0.03)]">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-violet-50/50 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-start">{t('common.date')}</th>
                <th className="py-3 px-4 text-start">{t('income.incomeTitle')}</th>
                <th className="py-3 px-4 text-start">{t('income.source')}</th>
                <th className="py-3 px-4 text-start">{t('income.payer')}</th>
                <th className="py-3 px-4 text-start">{t('sales.paymentMethod')}</th>
                <th className="py-3 px-4 text-end">{t('common.amount')}</th>
                <th className="py-3 px-4 text-end">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {pagedIncomes.map((inc) => (
                <tr key={inc.id} className="hover:bg-violet-50/30 dark:hover:bg-slate-800/40 transition-colors">
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {fmtDate(inc.incomeDate)}
                  </td>
                  <td className="py-3 px-4 font-medium text-[#101B35] dark:text-slate-100">
                    {inc.title}
                  </td>
                  <td className="py-3 px-4">
                    <StatusBadge tone="purple">
                      {t(`income.sources.${inc.source}`)}
                    </StatusBadge>
                  </td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{inc.payer || '-'}</td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                    {t(`sales.methods.${inc.paymentMethod}`)}
                  </td>
                  <td className="py-3 px-4 text-end tabular-nums font-semibold text-violet-700 dark:text-violet-400">
                    {fmtMoney(inc.amount, inc.currency)}
                  </td>
                  <td className="py-3 px-4 text-end whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openEdit(inc)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-violet-700 dark:hover:text-violet-300 hover:bg-violet-50 dark:hover:bg-slate-800 transition-colors"
                      aria-label={t('common.edit')}
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(inc)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-slate-800 transition-colors"
                      aria-label={t('common.delete')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {totalIncomePages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-mono-tabular">
                {t('common.pageOf', { page: safeIncomePage, total: totalIncomePages })} · {fmtNum(filteredIncomes.length)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safeIncomePage <= 1}
                  onClick={() => setIncomePage((p) => Math.max(1, p - 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.previousPage')}
                </button>
                <button
                  type="button"
                  disabled={safeIncomePage >= totalIncomePages}
                  onClick={() => setIncomePage((p) => Math.min(totalIncomePages, p + 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.nextPage')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
            <div className={`h-1 w-full ${financeTheme.topBarClass}`} />
            <div className="p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-display font-bold text-[#101B35] dark:text-slate-100">
                  {editing ? t('common.edit') : t('income.addIncome')}
                </h2>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {errorMsg && (
                <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {errorMsg}
                </div>
              )}

              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('income.incomeTitle')}
                  </label>
                  <input
                    type="text"
                    {...form.register('title')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]"
                  />
                  {form.formState.errors.title && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('income.source')}
                    </label>
                    <select
                      {...form.register('source')}
                      className="w-full min-h-[48px] px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      {INCOME_SOURCES.map((src) => (
                        <option key={src} value={src}>
                          {t(`income.sources.${src}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('common.amount')} ({activeBusiness?.currency})
                    </label>
                    <CurrencyInput
                      allowDecimals
                      allowZero={false}
                      currencyPrefix={activeBusiness?.currency}
                      value={form.watch('amount') || ''}
                      hasError={Boolean(form.formState.errors.amount)}
                      onValueChange={(val) =>
                        form.setValue('amount', val === '' ? 0 : val, { shouldValidate: true })
                      }
                    />
                    {form.formState.errors.amount && (
                      <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('income.payer')}
                    </label>
                    <input
                      type="text"
                      {...form.register('payer')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('sales.paymentMethod')}
                    </label>
                    <select
                      {...form.register('paymentMethod')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="bank_transfer">{t('sales.methods.bank_transfer')}</option>
                      <option value="cash">{t('sales.methods.cash')}</option>
                      <option value="mobile_money">{t('sales.methods.mobile_money')}</option>
                      <option value="card">{t('sales.methods.card')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('common.date')}
                    </label>
                    <input
                      type="date"
                      {...form.register('incomeDate')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                    {form.formState.errors.incomeDate && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('common.notes')}
                  </label>
                  <input
                    type="text"
                    {...form.register('notes')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-50 ${financeTheme.primaryBtn}`}
                  >
                    {t('common.save')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('common.delete')}
        description={deleteTarget ? deleteTarget.title : ''}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={busy}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
