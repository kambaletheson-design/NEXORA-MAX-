import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Landmark,
  Layers,
  Plus,
  Receipt,
  Search,
  Trash2,
  TrendingDown,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { NexoraAiInsightStrip } from '../components/ai/NexoraAiInsightStrip';
import { MutationFeedbackBanner, useMutationStatus } from '../components/offline/MutationFeedbackBanner';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import { CurrencyInput } from '../components/ui/CurrencyInput';
import {
  ModuleBarDistributionChart,
  ModuleHeader,
  ModuleSparkBars,
  ModuleStatCard,
  StatusBadge,
} from '../components/ui/ModuleChrome';
import { getModuleTheme } from '../lib/moduleTheme';
import { downloadCsv, generateEntityId } from '../lib/format';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import { MAX_FINANCIAL_AMOUNT, safeSumMoney } from '../../shared/inventoryHelpers';
import { createExpense, deleteExpense, updateExpense } from '../services/firestoreService';

const EXPENSES_PAGE_SIZE = 20;
import {
  EXPENSE_CATEGORIES,
  type Expense,
  type ExpenseCategory,
  type ExpenseObligationType,
  type ExpensePaymentMethod,
  type ExpensePaymentStatus,
} from '../types/domain';

const expenseSchema = z.object({
  title: z.string().min(1).max(140),
  category: z.enum([
    'inventory_purchase',
    'rent',
    'utilities',
    'payroll',
    'transport',
    'marketing',
    'equipment',
    'taxes_fees',
    'tax_payment',
    'other',
  ]),
  amount: z.number().positive().max(MAX_FINANCIAL_AMOUNT),
  vendor: z.string().max(120).optional(),
  paymentMethod: z.enum(['cash', 'mobile_money', 'bank_transfer', 'card']),
  paymentStatus: z.enum(['paid', 'pending', 'unpaid']).optional(),
  obligationType: z.enum(['rent', 'loan', 'supplier', 'tax', 'utility', 'other']).optional(),
  dueDate: z.string().max(32).optional(),
  reference: z.string().max(80).optional(),
  expenseDate: z.string().min(8).max(32),
  notes: z.string().max(500).optional(),
});

type ExpenseFormValues = z.infer<typeof expenseSchema>;

export function ExpensesPage() {
  const { t } = useTranslation();
  const financeTheme = getModuleTheme('finance');
  const {
    user,
    activeBusiness,
    fmtMoney,
    fmtNum,
    fmtDate,
    todayBizDate,
    expenses,
    suppliers,
    smartAlertEvaluation,
    workspaceDataLoading,
    pendingRecordIds,
  } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const highlightId = searchParams.get('highlight') || '';

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ExpenseCategory>('all');
  const [expensesPage, setExpensesPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Expense | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const expenseClientTxIdRef = useRef<string>('');
  const mutation = useMutationStatus();

  const form = useForm<ExpenseFormValues>({
    resolver: zodResolver(expenseSchema),
    defaultValues: {
      title: '',
      category: 'other',
      amount: 0,
      vendor: '',
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      obligationType: 'other',
      dueDate: '',
      reference: '',
      expenseDate: todayBizDate,
      notes: '',
    },
  });

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        (e.vendor || '').toLowerCase().includes(q) ||
        (e.reference || '').toLowerCase().includes(q)
      );
    });
  }, [expenses, search, categoryFilter]);

  const totalFiltered = useMemo(
    () => safeSumMoney(filteredExpenses, (e) => e.amount),
    [filteredExpenses],
  );

  const totalAllExpenses = useMemo(
    () => safeSumMoney(expenses, (e) => e.amount),
    [expenses],
  );

  const categoryBreakdown = useMemo(() => {
    const map = new Map<ExpenseCategory, number>();
    for (const e of filteredExpenses) {
      map.set(e.category, (map.get(e.category) || 0) + (e.amount || 0));
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([cat, val]) => ({
        label: t(`expenses.categories.${cat}`),
        value: val,
        displayValue: fmtMoney(val),
      }));
  }, [filteredExpenses, fmtMoney, t]);

  const recentExpenseBars = useMemo(() => {
    const byDate = new Map<string, number>();
    for (const e of filteredExpenses) {
      byDate.set(e.expenseDate, (byDate.get(e.expenseDate) || 0) + (e.amount || 0));
    }
    return Array.from(byDate.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-7)
      .map(([d, val]) => ({
        label: d.slice(5),
        value: val,
      }));
  }, [filteredExpenses]);

  const topCategoryLabel = categoryBreakdown[0]?.label || '—';

  useEffect(() => {
    setExpensesPage(1);
  }, [search, categoryFilter]);

  useEffect(() => {
    if (!highlightId) return;
    const idx = filteredExpenses.findIndex((e) => e.id === highlightId);
    if (idx >= 0) {
      setExpensesPage(Math.floor(idx / EXPENSES_PAGE_SIZE) + 1);
    }
  }, [highlightId, filteredExpenses]);

  const totalExpensePages = Math.max(1, Math.ceil(filteredExpenses.length / EXPENSES_PAGE_SIZE));
  const safeExpensePage = Math.min(expensesPage, totalExpensePages);
  const pagedExpenses = useMemo(() => {
    const start = (safeExpensePage - 1) * EXPENSES_PAGE_SIZE;
    return filteredExpenses.slice(start, start + EXPENSES_PAGE_SIZE);
  }, [filteredExpenses, safeExpensePage]);

  useEffect(() => {
    if (!activeBusiness || !user) return;
    if (searchParams.get('new') !== '1') return;

    setEditingExpense(null);
    setFormError(null);
    form.reset({
      title: '',
      category: 'other',
      amount: 0,
      vendor: '',
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      obligationType: 'other',
      dueDate: '',
      reference: '',
      expenseDate: todayBizDate,
      notes: '',
    });
    expenseClientTxIdRef.current = generateEntityId('txexp');
    setModalOpen(true);

    const next = new URLSearchParams(searchParams);
    next.delete('new');
    setSearchParams(next, { replace: true });
  }, [activeBusiness, user, searchParams, setSearchParams, todayBizDate, form]);

  if (!activeBusiness || !user) return null;

  const openCreate = () => {
    setEditingExpense(null);
    setFormError(null);
    expenseClientTxIdRef.current = generateEntityId('txexp');
    form.reset({
      title: '',
      category: 'other',
      amount: 0,
      vendor: '',
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      obligationType: 'other',
      dueDate: '',
      reference: '',
      expenseDate: todayBizDate,
      notes: '',
    });
    setModalOpen(true);
  };

  const openNewTaxPayment = () => {
    setEditingExpense(null);
    setFormError(null);
    expenseClientTxIdRef.current = generateEntityId('txexp');
    form.reset({
      title: '',
      category: 'tax_payment',
      amount: 0,
      vendor: '',
      paymentMethod: 'mobile_money',
      paymentStatus: 'paid',
      obligationType: 'tax',
      dueDate: '',
      reference: '',
      expenseDate: todayBizDate,
      notes: '',
    });
    setModalOpen(true);
  };

  const openEdit = (exp: Expense) => {
    setEditingExpense(exp);
    setFormError(null);
    expenseClientTxIdRef.current = generateEntityId('txuexp');
    form.reset({
      title: exp.title,
      category: exp.category,
      amount: exp.amount,
      vendor: exp.vendor || '',
      paymentMethod: exp.paymentMethod,
      paymentStatus: exp.paymentStatus || 'paid',
      obligationType: exp.obligationType || 'other',
      dueDate: exp.dueDate || '',
      reference: exp.reference || '',
      expenseDate: exp.expenseDate,
      notes: exp.notes || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (values: ExpenseFormValues) => {
    if (busy) return;
    setFormError(null);
    const txId = expenseClientTxIdRef.current || generateEntityId('txexp');
    expenseClientTxIdRef.current = txId;
    setBusy(true);
    mutation.setSaving();
    try {
      const cleanDueDate = values.dueDate?.trim() || '';
      const resolvedPayStatus: ExpensePaymentStatus = values.paymentStatus || 'paid';
      const resolvedObligationType: ExpenseObligationType =
        values.category === 'tax_payment' ? 'tax' : values.obligationType || 'other';
      const cleanReference = values.reference?.trim() || '';
      const res = editingExpense
        ? await updateExpense(
            editingExpense,
            {
              ...values,
              dueDate: cleanDueDate,
              paymentStatus: resolvedPayStatus,
              obligationType: resolvedObligationType,
              category: values.category as ExpenseCategory,
              paymentMethod: values.paymentMethod as ExpensePaymentMethod,
              reference: cleanReference,
            },
            user.uid,
            txId,
          )
        : await createExpense({
            businessId: activeBusiness.id,
            ownerId: activeBusiness.ownerId,
            actorUid: user.uid,
            ...values,
            dueDate: cleanDueDate || undefined,
            reference: cleanReference || undefined,
            paymentStatus: resolvedPayStatus,
            obligationType: resolvedObligationType,
            currency: activeBusiness.currency,
            category: values.category as ExpenseCategory,
            paymentMethod: values.paymentMethod as ExpensePaymentMethod,
            clientTxId: txId,
          });
      mutation.applyOutcome(
        res.mode,
        {
          saved: `${values.title} confirmed saved on server.`,
          pending: `${values.title} saved offline — queued for server sync.`,
        },
        res.entityId,
      );
      expenseClientTxIdRef.current = '';
      setModalOpen(false);
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setFormError(msg);
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleQuickMarkPaid = async (exp: Expense) => {
    if (busy) return;
    setPageError(null);
    const txId = generateEntityId('txuexp');
    setBusy(true);
    mutation.setSaving();
    try {
      const res = await updateExpense(
        exp,
        {
          title: exp.title,
          category: exp.category,
          amount: exp.amount,
          vendor: exp.vendor,
          paymentMethod: exp.paymentMethod,
          reference: exp.reference,
          expenseDate: exp.expenseDate,
          dueDate: exp.dueDate,
          paymentStatus: 'paid',
          obligationType: exp.obligationType,
          notes: exp.notes,
        },
        user.uid,
        txId,
      );
      mutation.applyOutcome(
        res.mode,
        {
          saved: `${exp.title} marked as paid.`,
          pending: `${exp.title} payment update queued offline.`,
        },
        res.entityId,
      );
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setPageError(msg);
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setPageError(null);
    setBusy(true);
    try {
      await deleteExpense(deleteTarget, user.uid);
      setDeleteTarget(null);
    } catch (err) {
      setPageError(getFriendlyErrorMessage(err));
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const handleExport = () => {
    downloadCsv(
      `${activeBusiness.name.replace(/\s+/g, '_')}_expenses_${todayBizDate}.csv`,
      [
        t('common.date'),
        t('expenses.expenseTitle'),
        t('expenses.category'),
        t('expenses.vendor'),
        t('sales.paymentMethod'),
        t('expenses.reference'),
        t('onboarding.currency'),
        t('common.amount'),
      ],
      filteredExpenses.map((e) => [
        e.expenseDate,
        e.title,
        e.category,
        e.vendor || '',
        e.paymentMethod,
        e.reference || '',
        e.currency || activeBusiness.currency,
        e.amount,
      ]),
    );
  };

  return (
    <div className="space-y-6">
      <NexoraAiInsightStrip context="expenses" />

      <ModuleHeader
        module="finance"
        icon={Receipt}
        title={t('expenses.title')}
        subtitle={t('expenses.subtitle')}
        badge={
          <StatusBadge tone="purple">
            {fmtNum(filteredExpenses.length)}
          </StatusBadge>
        }
        actions={
          <>
            <button
              type="button"
              onClick={handleExport}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${financeTheme.softBtn}`}
            >
              <Download className="w-3.5 h-3.5" />
              {t('common.exportCsv')}
            </button>
            <button
              type="button"
              onClick={openNewTaxPayment}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${financeTheme.softBtn}`}
            >
              <Landmark className="w-3.5 h-3.5" />
              {t('expenses.recordTaxPayment')}
            </button>
            <button
              type="button"
              onClick={openCreate}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${financeTheme.primaryBtn}`}
            >
              <Plus className="w-4 h-4" />
              {t('expenses.addExpense')}
            </button>
          </>
        }
      />

      <MutationFeedbackBanner status={mutation.status} onDismiss={mutation.reset} />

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
          icon={TrendingDown}
          label={t('common.amount')}
          value={fmtMoney(totalFiltered)}
          isMoney
          subtext={`${fmtNum(filteredExpenses.length)} ${t('expenses.title')}`}
        />
        <ModuleStatCard
          module="finance"
          icon={Receipt}
          label={t('expenses.title')}
          value={fmtMoney(totalAllExpenses)}
          isMoney
          subtext={`${fmtNum(expenses.length)} ${t('common.all')}`}
        />
        <ModuleStatCard
          module="finance"
          icon={Layers}
          label={t('expenses.category')}
          value={topCategoryLabel}
          subtext={categoryBreakdown[0]?.displayValue}
        />
      </div>

      {/* Monthly Expense Budget Tracker (shown when monthly budget is configured) */}
      {smartAlertEvaluation?.budgetStatus.monthlyBudget &&
        smartAlertEvaluation.budgetStatus.monthlyBudget > 0 && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {smartAlertEvaluation.budgetStatus.isBudgetExceeded ? (
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                )}
                <span className="text-xs font-semibold text-[#101B35] dark:text-slate-100">
                  {t('smartAlerts.obligations.monthlyBudgetTitle')} ({smartAlertEvaluation.budgetStatus.monthKey})
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs font-mono-tabular">
                <span className="font-semibold text-[#101B35] dark:text-slate-100">
                  {fmtMoney(smartAlertEvaluation.budgetStatus.currentMonthExpenses)} /{' '}
                  {fmtMoney(smartAlertEvaluation.budgetStatus.monthlyBudget)}
                </span>
                <StatusBadge
                  tone={
                    smartAlertEvaluation.budgetStatus.isBudgetExceeded
                      ? 'danger'
                      : smartAlertEvaluation.budgetStatus.isBudgetApproaching
                        ? 'warning'
                        : 'purple'
                  }
                >
                  {t('smartAlerts.obligations.budgetUsed', {
                    pct: (smartAlertEvaluation.budgetStatus.budgetUtilizationPct ?? 0).toFixed(0),
                  })}
                </StatusBadge>
              </div>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all ${
                  smartAlertEvaluation.budgetStatus.isBudgetExceeded
                    ? 'bg-rose-600'
                    : smartAlertEvaluation.budgetStatus.isBudgetApproaching
                      ? 'bg-amber-500'
                      : 'bg-[#8B5CF6]'
                }`}
                style={{
                  width: `${Math.min(100, Math.max(0, smartAlertEvaluation.budgetStatus.budgetUtilizationPct ?? 0))}%`,
                }}
              />
            </div>
          </div>
        )}

      {/* Category & Outflow Trend Charts */}
      {!workspaceDataLoading && filteredExpenses.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ModuleBarDistributionChart
            module="finance"
            title={t('expenses.category')}
            subtitle={fmtMoney(totalFiltered)}
            items={categoryBreakdown}
            emptyText={t('common.noData')}
          />
          <ModuleSparkBars
            module="finance"
            title={t('expenses.title')}
            totalLabel={fmtMoney(totalFiltered)}
            points={recentExpenseBars}
            emptyText={t('common.noData')}
          />
        </div>
      )}

      {/* Filters & Total */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('common.search')}
              className="w-full ps-9 pe-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | ExpenseCategory)}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]"
          >
            <option value="all">
              {t('expenses.category')}: {t('common.all')}
            </option>
            {EXPENSE_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {t(`expenses.categories.${cat}`)}
              </option>
            ))}
          </select>
        </div>

        <div className="text-sm font-mono-tabular font-semibold text-[#101B35] dark:text-slate-100 break-words">
          {t('common.amount')}: <span className="text-violet-700 dark:text-violet-400">{fmtMoney(totalFiltered)}</span>
        </div>
      </div>

      {workspaceDataLoading ? (
        <TableSkeleton rows={6} />
      ) : filteredExpenses.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center">
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">{t('common.noData')}</p>
          <button
            type="button"
            onClick={openCreate}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold ${financeTheme.primaryBtn}`}
          >
            <Plus className="w-4 h-4" />
            {t('expenses.addExpense')}
          </button>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-[0_1px_3px_rgba(16,27,53,0.03)]">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-violet-50/50 dark:bg-slate-800/60 text-xs text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-start py-3 px-4 font-semibold">{t('common.date')}</th>
                  <th className="text-start py-3 px-4 font-semibold">{t('expenses.expenseTitle')}</th>
                  <th className="text-start py-3 px-4 font-semibold">{t('expenses.category')}</th>
                  <th className="text-start py-3 px-4 font-semibold">{t('smartAlerts.obligations.paymentStatusLabel')}</th>
                  <th className="text-end py-3 px-4 font-semibold">{t('common.amount')}</th>
                  <th className="text-end py-3 px-4 font-semibold">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {pagedExpenses.map((e) => {
                  const payStatus = e.paymentStatus || 'paid';
                  const isOverdue =
                    payStatus !== 'paid' && Boolean(e.dueDate && e.dueDate.slice(0, 10) < todayBizDate);
                  const isHighlighted = Boolean(highlightId && e.id === highlightId);
                  return (
                    <tr
                      key={e.id}
                      className={`transition-colors ${
                        isHighlighted
                          ? 'bg-violet-50/80 dark:bg-violet-950/30 ring-1 ring-inset ring-[#8B5CF6]/40'
                          : 'hover:bg-violet-50/30 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-3 px-4 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        <div>{fmtDate(e.expenseDate)}</div>
                        {e.dueDate && (
                          <div className="text-[11px] font-mono-tabular text-slate-400">
                            {t('smartAlerts.obligations.dueDateLabel')}: {fmtDate(e.dueDate)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-[#101B35] dark:text-slate-100 flex flex-wrap items-center gap-2">
                          <span>{e.title}</span>
                          {pendingRecordIds.has(e.id) && (
                            <StatusBadge tone="warning">
                              {t('offline.pendingSyncBadge')}
                            </StatusBadge>
                          )}
                        </div>
                        {(e.vendor || e.reference) && (
                          <div className="text-xs text-slate-500">
                            {[e.vendor, e.reference].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge tone="purple">
                          {t(`expenses.categories.${e.category}`)}
                        </StatusBadge>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge
                            tone={
                              payStatus === 'paid'
                                ? 'success'
                                : isOverdue
                                  ? 'danger'
                                  : 'warning'
                            }
                          >
                            {isOverdue ? (
                              <AlertTriangle className="w-3 h-3" />
                            ) : payStatus === 'paid' ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : (
                              <Clock className="w-3 h-3" />
                            )}
                            {payStatus === 'paid'
                              ? t('smartAlerts.obligations.statusPaid')
                              : payStatus === 'pending'
                                ? t('smartAlerts.obligations.statusPending')
                                : t('smartAlerts.obligations.statusUnpaid')}
                          </StatusBadge>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            · {t(`sales.methods.${e.paymentMethod}`)}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-end font-mono-tabular font-semibold text-[#101B35] dark:text-slate-100">
                        {fmtMoney(e.amount, e.currency)}
                      </td>
                      <td className="py-3 px-4 text-end">
                        <div className="inline-flex items-center gap-1">
                          {payStatus !== 'paid' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleQuickMarkPaid(e)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{t('smartAlerts.debtMonitor.markPaidBtn')}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEdit(e)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-violet-700 dark:hover:text-violet-300 hover:bg-violet-50 dark:hover:bg-slate-800 transition-colors"
                            title={t('common.edit')}
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(e)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-slate-800 transition-colors"
                            title={t('common.delete')}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {totalExpensePages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-mono-tabular">
                {t('common.pageOf', { page: safeExpensePage, total: totalExpensePages })} · {fmtNum(filteredExpenses.length)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safeExpensePage <= 1}
                  onClick={() => setExpensesPage((p) => Math.max(1, p - 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.previousPage')}
                </button>
                <button
                  type="button"
                  disabled={safeExpensePage >= totalExpensePages}
                  onClick={() => setExpensesPage((p) => Math.min(totalExpensePages, p + 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.nextPage')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Expense Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
            <div className={`h-1 w-full ${financeTheme.topBarClass}`} />
            <div className="p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-display font-semibold text-[#101B35] dark:text-white">
                  {editingExpense
                    ? t('expenses.editExpense')
                    : form.watch('category') === 'tax_payment'
                      ? t('expenses.recordTaxPayment')
                      : t('expenses.addExpense')}
                </h2>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {formError && (
                <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
                  {formError}
                </div>
              )}

              <form onSubmit={form.handleSubmit(handleSave)} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {form.watch('category') === 'tax_payment'
                      ? t('expenses.taxDescription')
                      : t('expenses.expenseTitle')}
                  </label>
                  <input
                    type="text"
                    placeholder={
                      form.watch('category') === 'tax_payment'
                        ? t('expenses.taxDescriptionPlaceholder')
                        : undefined
                    }
                    {...form.register('title')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]"
                  />
                  {form.formState.errors.title && (
                    <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('expenses.category')}</label>
                    <select
                      {...form.register('category', {
                        onChange: (e) => {
                          if (e.target.value === 'tax_payment') {
                            form.setValue('obligationType', 'tax');
                          }
                        },
                      })}
                      className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]"
                    >
                      {EXPENSE_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {t(`expenses.categories.${cat}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {form.watch('category') === 'tax_payment'
                        ? t('expenses.taxAmount')
                        : t('common.amount')}
                    </label>
                    <CurrencyInput
                      allowDecimals
                      allowZero={false}
                      currencyPrefix={activeBusiness.currency}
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

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('sales.paymentMethod')}</label>
                    <select
                      {...form.register('paymentMethod')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                    >
                      <option value="cash">{t('sales.methods.cash')}</option>
                      <option value="mobile_money">{t('sales.methods.mobile_money')}</option>
                      <option value="bank_transfer">{t('sales.methods.bank_transfer')}</option>
                      <option value="card">{t('sales.methods.card')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {form.watch('category') === 'tax_payment'
                        ? t('expenses.paymentDate')
                        : t('common.date')}
                    </label>
                    <input
                      type="date"
                      {...form.register('expenseDate')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                    />
                    {form.formState.errors.expenseDate && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('expenses.vendor')} ({t('common.optional')})
                    </label>
                    <input
                      type="text"
                      list="expenses-vendors-list"
                      {...form.register('vendor')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                    />
                    <datalist id="expenses-vendors-list">
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.name} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('expenses.reference')} ({t('common.optional')})
                    </label>
                    <input
                      type="text"
                      {...form.register('reference')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('smartAlerts.obligations.paymentStatusLabel')}
                    </label>
                    <select
                      {...form.register('paymentStatus')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                    >
                      <option value="paid">{t('smartAlerts.obligations.statusPaid')}</option>
                      <option value="pending">{t('smartAlerts.obligations.statusPending')}</option>
                      <option value="unpaid">{t('smartAlerts.obligations.statusUnpaid')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('smartAlerts.obligations.typeLabel')}
                    </label>
                    <select
                      {...form.register('obligationType')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                    >
                      <option value="other">{t('smartAlerts.obligations.types.other')}</option>
                      <option value="rent">{t('smartAlerts.obligations.types.rent')}</option>
                      <option value="loan">{t('smartAlerts.obligations.types.loan')}</option>
                      <option value="supplier">{t('smartAlerts.obligations.types.supplier')}</option>
                      <option value="tax">{t('smartAlerts.obligations.types.tax')}</option>
                      <option value="utility">{t('smartAlerts.obligations.types.utility')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      {t('smartAlerts.obligations.dueDateLabel')} ({t('common.optional')})
                    </label>
                    <input
                      type="date"
                      {...form.register('dueDate')}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('common.notes')} ({t('common.optional')})
                  </label>
                  <textarea
                    rows={2}
                    {...form.register('notes')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className={`px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50 ${financeTheme.primaryBtn}`}
                  >
                    {busy ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`${t('common.delete')} ${deleteTarget?.title || ''}?`}
        description={t('expenses.subtitle')}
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
