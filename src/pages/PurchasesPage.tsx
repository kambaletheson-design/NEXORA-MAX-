import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle, CheckCircle2, Clock, CreditCard, Download, PackageCheck, Plus, Search, ShoppingBag, Trash2, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  createPurchase,
  deletePurchase,
  receivePurchaseAtomic,
  updatePurchasePaymentStatus,
} from '../services/firestoreService';
import { downloadCsv } from '../lib/format';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import {
  MAX_FINANCIAL_AMOUNT,
  safeMultiplyMoney,
  safeSumMoney,
} from '../../shared/inventoryHelpers';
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
import type { Purchase } from '../types/domain';

const PURCHASES_PAGE_SIZE = 20;

const purchaseSchema = z.object({
  supplierName: z.string().trim().min(1).max(120),
  productId: z.string().min(1),
  quantity: z.number().positive().max(MAX_FINANCIAL_AMOUNT),
  unitCost: z.number().min(0).max(MAX_FINANCIAL_AMOUNT),
  paymentStatus: z.enum(['paid', 'unpaid']),
  purchaseDate: z.string().min(8).max(32),
  dueDate: z.string().max(32).optional(),
  notes: z.string().max(500).optional(),
});

type PurchaseFormValues = z.infer<typeof purchaseSchema>;

export function PurchasesPage() {
  const { t } = useTranslation();
  const financeTheme = getModuleTheme('finance');
  const {
    user,
    activeBusiness,
    products,
    purchases,
    suppliers,
    workspaceDataLoading,
    fmtMoney,
    fmtNum,
    fmtDate,
    todayBizDate,
  } = useAuth();

  const [searchParams] = useSearchParams();
  const highlightId = searchParams.get('highlight') || '';

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ordered' | 'received'>('all');
  const [purchasesPage, setPurchasesPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Purchase | null>(null);

  const activeProducts = useMemo(() => products.filter((p) => p.status !== 'archived'), [products]);

  const form = useForm<PurchaseFormValues>({
    resolver: zodResolver(purchaseSchema),
    defaultValues: {
      supplierName: '',
      productId: '',
      quantity: 10,
      unitCost: 0,
      paymentStatus: 'unpaid',
      purchaseDate: todayBizDate,
      dueDate: '',
      notes: '',
    },
  });

  const selectedProductId = form.watch('productId');
  const watchQty = form.watch('quantity') || 0;
  const watchCost = form.watch('unitCost') || 0;

  const filteredPurchases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return purchases.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.orderNumber.toLowerCase().includes(q) ||
        p.supplierName.toLowerCase().includes(q) ||
        p.productName.toLowerCase().includes(q)
      );
    });
  }, [purchases, search, statusFilter]);

  useEffect(() => {
    setPurchasesPage(1);
  }, [search, statusFilter]);

  useEffect(() => {
    if (!highlightId) return;
    const idx = filteredPurchases.findIndex((p) => p.id === highlightId);
    if (idx >= 0) {
      setPurchasesPage(Math.floor(idx / PURCHASES_PAGE_SIZE) + 1);
    }
  }, [highlightId, filteredPurchases]);

  const totalPurchasesPages = Math.max(1, Math.ceil(filteredPurchases.length / PURCHASES_PAGE_SIZE));
  const safePurchasesPage = Math.min(purchasesPage, totalPurchasesPages);
  const pagedPurchases = useMemo(() => {
    const start = (safePurchasesPage - 1) * PURCHASES_PAGE_SIZE;
    return filteredPurchases.slice(start, start + PURCHASES_PAGE_SIZE);
  }, [filteredPurchases, safePurchasesPage]);

  const totals = useMemo(() => {
    const orderedCount = purchases.filter((p) => p.status === 'ordered').length;
    const totalSpend = safeSumMoney(purchases, (p) => p.totalCost);
    const unpaidSpend = safeSumMoney(
      purchases.filter((p) => p.paymentStatus === 'unpaid'),
      (p) => p.totalCost,
    );
    return { orderedCount, totalSpend, unpaidSpend };
  }, [purchases]);

  const supplierSpendBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    for (const po of filteredPurchases) {
      const name = po.supplierName || '—';
      map.set(name, (map.get(name) || 0) + (po.totalCost || 0));
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, val]) => ({
        label: name,
        value: val,
        displayValue: fmtMoney(val),
      }));
  }, [filteredPurchases, fmtMoney]);

  const openModal = () => {
    const firstProd = activeProducts[0];
    form.reset({
      supplierName: suppliers[0]?.name || '',
      productId: firstProd?.id || '',
      quantity: 10,
      unitCost: firstProd?.costPrice ?? 0,
      paymentStatus: 'unpaid',
      purchaseDate: todayBizDate,
      dueDate: '',
      notes: '',
    });
    setErrorMsg(null);
    setModalOpen(true);
  };

  const handleProductChange = (prodId: string) => {
    form.setValue('productId', prodId);
    const prod = activeProducts.find((p) => p.id === prodId);
    if (prod) {
      form.setValue('unitCost', prod.costPrice);
    }
  };

  const onSubmit = async (values: PurchaseFormValues) => {
    if (!user || !activeBusiness || busy) return;
    const product = activeProducts.find((p) => p.id === values.productId);
    if (!product) {
      setErrorMsg(t('common.errorOccurred'));
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await createPurchase({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        supplierName: values.supplierName,
        product,
        quantity: values.quantity,
        unitCost: values.unitCost,
        paymentStatus: values.paymentStatus,
        currency: activeBusiness.currency,
        purchaseDate: values.purchaseDate,
        dueDate: values.dueDate?.trim() || undefined,
        notes: values.notes,
      });
      setModalOpen(false);
    } catch (err: unknown) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReceive = async (po: Purchase) => {
    if (!user || po.status === 'received') return;
    setPageError(null);
    setBusy(true);
    try {
      const prod = products.find((p) => p.id === po.productId);
      await receivePurchaseAtomic(po, prod, user.uid);
    } catch (err: unknown) {
      setPageError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePaymentStatus = async (po: Purchase) => {
    setPageError(null);
    setBusy(true);
    try {
      await updatePurchasePaymentStatus(po, po.paymentStatus === 'paid' ? 'unpaid' : 'paid');
    } catch (err: unknown) {
      setPageError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!user || !deleteTarget) return;
    setPageError(null);
    setBusy(true);
    try {
      await deletePurchase(deleteTarget, user.uid);
      setDeleteTarget(null);
    } catch (err: unknown) {
      setPageError(getFriendlyErrorMessage(err));
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const handleExport = () => {
    downloadCsv(
      `nexora-purchases-${todayBizDate}.csv`,
      [
        t('purchases.orderNo'),
        t('common.date'),
        t('purchases.supplierName'),
        t('purchases.product'),
        t('sales.qty'),
        t('onboarding.currency'),
        t('purchases.unitCost'),
        t('purchases.totalCost'),
        t('sales.paymentStatus'),
        t('smartAlerts.obligations.dueDateLabel'),
        t('common.status'),
      ],
      filteredPurchases.map((p) => [
        p.orderNumber,
        p.purchaseDate,
        p.supplierName,
        p.productName,
        p.quantity,
        p.currency || activeBusiness?.currency || '',
        p.unitCost,
        p.totalCost,
        p.paymentStatus,
        p.dueDate || '',
        p.status,
      ]),
    );
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        module="finance"
        icon={ShoppingBag}
        title={t('purchases.title')}
        subtitle={t('purchases.subtitle')}
        badge={
          <StatusBadge tone="purple">
            {fmtNum(purchases.length)}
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
              onClick={openModal}
              disabled={activeProducts.length === 0}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg disabled:opacity-50 text-xs font-semibold transition-colors whitespace-nowrap ${financeTheme.primaryBtn}`}
            >
              <Plus className="w-4 h-4" />
              {t('purchases.newPurchase')}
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

      {/* KPI Summary Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <ModuleStatCard
          module="finance"
          icon={ShoppingBag}
          label={t('purchases.totalCost')}
          value={fmtMoney(totals.totalSpend)}
          isMoney
        />
        <ModuleStatCard
          module="finance"
          icon={Clock}
          label={t('purchases.ordered')}
          value={fmtNum(totals.orderedCount)}
        />
        <ModuleStatCard
          module="tracking"
          icon={CreditCard}
          label={t('sales.unpaid')}
          value={fmtMoney(totals.unpaidSpend)}
          isMoney
          valueClassName="text-amber-700 dark:text-amber-400"
        />
      </div>

      {!workspaceDataLoading && supplierSpendBreakdown.length > 0 && (
        <ModuleBarDistributionChart
          module="finance"
          title={t('purchases.supplierName')}
          subtitle={fmtMoney(totals.totalSpend)}
          items={supplierSpendBreakdown}
          emptyText={t('common.noData')}
        />
      )}

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('common.search')}
            className="w-full ps-9 pe-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#101B35] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]"
          />
        </div>
        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1">
          {(['all', 'ordered', 'received'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                statusFilter === st
                  ? financeTheme.activeTab
                  : 'text-slate-600 dark:text-slate-300 hover:bg-violet-50 dark:hover:bg-slate-800'
              }`}
            >
              {st === 'all' ? t('common.all') : t(`purchases.${st}`)}
            </button>
          ))}
        </div>
      </div>

      {workspaceDataLoading ? (
        <TableSkeleton />
      ) : filteredPurchases.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('common.noData')}</p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto shadow-[0_1px_3px_rgba(16,27,53,0.03)]">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-violet-50/50 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                <th className="py-3 px-4 text-start">{t('purchases.orderNo')}</th>
                <th className="py-3 px-4 text-start">{t('common.date')}</th>
                <th className="py-3 px-4 text-start">{t('purchases.supplierName')}</th>
                <th className="py-3 px-4 text-start">{t('purchases.product')}</th>
                <th className="py-3 px-4 text-end">{t('sales.qty')}</th>
                <th className="py-3 px-4 text-end">{t('purchases.totalCost')}</th>
                <th className="py-3 px-4 text-start">{t('sales.paymentStatus')}</th>
                <th className="py-3 px-4 text-start">{t('common.status')}</th>
                <th className="py-3 px-4 text-end">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {pagedPurchases.map((po) => {
                const isOverdue =
                  po.paymentStatus === 'unpaid' &&
                  Boolean(po.dueDate && po.dueDate.slice(0, 10) < todayBizDate);
                const isHighlighted = Boolean(highlightId && po.id === highlightId);
                return (
                <tr
                  key={po.id}
                  className={`transition-colors ${
                    isHighlighted
                      ? 'bg-violet-50/80 dark:bg-violet-950/30 ring-1 ring-inset ring-[#8B5CF6]/40'
                      : 'hover:bg-violet-50/30 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <td className="py-3 px-4 font-mono text-xs font-semibold text-[#101B35] dark:text-slate-100">
                    {po.orderNumber}
                  </td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    <div>{fmtDate(po.purchaseDate)}</div>
                    {po.dueDate && (
                      <div
                        className={`text-[11px] font-mono-tabular ${
                          isOverdue ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-slate-400'
                        }`}
                      >
                        {t('smartAlerts.obligations.dueDateLabel')}: {fmtDate(po.dueDate)}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 font-medium text-[#101B35] dark:text-slate-100">
                    {po.supplierName}
                  </td>
                  <td className="py-3 px-4 text-slate-700 dark:text-slate-200">{po.productName}</td>
                  <td className="py-3 px-4 text-end tabular-nums font-mono text-[#101B35] dark:text-slate-100">
                    {fmtNum(po.quantity)}
                  </td>
                  <td className="py-3 px-4 text-end tabular-nums font-semibold text-[#101B35] dark:text-slate-100">
                    {fmtMoney(po.totalCost, po.currency)}
                  </td>
                  <td className="py-3 px-4">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleTogglePaymentStatus(po)}
                      className="disabled:opacity-50 hover:opacity-85 transition-opacity"
                    >
                      <StatusBadge
                        tone={
                          po.paymentStatus === 'paid'
                            ? 'success'
                            : isOverdue
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {isOverdue && <AlertTriangle className="w-3 h-3" />}
                        {t(`sales.${po.paymentStatus}`)}
                      </StatusBadge>
                    </button>
                  </td>
                  <td className="py-3 px-4">
                    <StatusBadge tone={po.status === 'received' ? 'purple' : 'info'}>
                      {t(`purchases.${po.status}`)}
                    </StatusBadge>
                  </td>
                  <td className="py-3 px-4 text-end whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {po.status === 'ordered' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReceive(po)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium ${financeTheme.primaryBtn}`}
                        >
                          <PackageCheck className="w-3.5 h-3.5" />
                          {t('purchases.markReceived')}
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400 px-2">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(po)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-slate-800 transition-colors"
                        aria-label={t('common.delete')}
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
          {totalPurchasesPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-mono-tabular">
                {t('common.pageOf', { page: safePurchasesPage, total: totalPurchasesPages })} · {fmtNum(filteredPurchases.length)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePurchasesPage <= 1}
                  onClick={() => setPurchasesPage((p) => Math.max(1, p - 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.previousPage')}
                </button>
                <button
                  type="button"
                  disabled={safePurchasesPage >= totalPurchasesPages}
                  onClick={() => setPurchasesPage((p) => Math.min(totalPurchasesPages, p + 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.nextPage')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create Purchase Order Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
            <div className={`h-1 w-full ${financeTheme.topBarClass}`} />
            <div className="p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-display font-bold text-[#101B35] dark:text-slate-100">
                  {t('purchases.newPurchase')}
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
                    {t('purchases.product')}
                  </label>
                  <select
                    value={selectedProductId}
                    onChange={(e) => handleProductChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    {activeProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('purchases.supplierName')}
                    </label>
                    <input
                      type="text"
                      list="nexora-supplier-list"
                      {...form.register('supplierName')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                    {form.formState.errors.supplierName && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                    <datalist id="nexora-supplier-list">
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.name} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('common.date')}
                    </label>
                    <input
                      type="date"
                      {...form.register('purchaseDate')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                    {form.formState.errors.purchaseDate && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('purchases.quantity')}
                    </label>
                    <CurrencyInput
                      allowDecimals
                      allowZero={false}
                      value={watchQty || ''}
                      hasError={Boolean(form.formState.errors.quantity)}
                      onValueChange={(val) =>
                        form.setValue('quantity', val === '' ? 0 : val, { shouldValidate: true })
                      }
                    />
                    {form.formState.errors.quantity && (
                      <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('purchases.unitCost')}
                    </label>
                    <CurrencyInput
                      allowDecimals
                      allowZero
                      currencyPrefix={activeBusiness?.currency}
                      value={watchCost}
                      hasError={Boolean(form.formState.errors.unitCost)}
                      onValueChange={(val) =>
                        form.setValue('unitCost', val === '' ? 0 : val, { shouldValidate: true })
                      }
                    />
                    {form.formState.errors.unitCost && (
                      <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('sales.paymentStatus')}
                    </label>
                    <select
                      {...form.register('paymentStatus')}
                      className="w-full min-h-[48px] px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="unpaid">{t('sales.unpaid')}</option>
                      <option value="paid">{t('sales.paid')}</option>
                    </select>
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-violet-50/70 dark:bg-slate-800/60 border border-violet-200/70 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {t('purchases.totalCost')}
                  </span>
                  <span className="text-base font-display font-bold tabular-nums text-[#101B35] dark:text-slate-100 break-words">
                    {fmtMoney(safeMultiplyMoney(watchQty, watchCost))}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('smartAlerts.obligations.dueDateLabel')} ({t('common.optional')})
                    </label>
                    <input
                      type="date"
                      {...form.register('dueDate')}
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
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
                    {t('common.create')}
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
        description={deleteTarget ? `${deleteTarget.orderNumber} — ${deleteTarget.productName}` : ''}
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
