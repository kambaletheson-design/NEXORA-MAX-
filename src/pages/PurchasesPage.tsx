import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CheckCircle2, Download, PackageCheck, Plus, ScanLine, Search, Trash2, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  createPurchase,
  deletePurchase,
  receivePurchaseAtomic,
  updatePurchasePaymentStatus,
} from '../services/firestoreService';
import { consumeSmartScanHandoff } from '../services/smartScanService';
import { downloadCsv, roundCurrency } from '../lib/format';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import type { Purchase } from '../types/domain';

const purchaseSchema = z.object({
  supplierName: z.string().trim().min(1).max(120),
  productId: z.string().min(1),
  quantity: z.number().positive().max(1000000000),
  unitCost: z.number().min(0).max(1000000000),
  paymentStatus: z.enum(['paid', 'unpaid']),
  purchaseDate: z.string().min(8).max(32),
  notes: z.string().max(500).optional(),
});

type PurchaseFormValues = z.infer<typeof purchaseSchema>;

export function PurchasesPage() {
  const { t } = useTranslation();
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

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ordered' | 'received'>('all');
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
      notes: '',
    },
  });

  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedProductId = form.watch('productId');
  const watchQty = form.watch('quantity') || 0;
  const watchCost = form.watch('unitCost') || 0;

  useEffect(() => {
    if (!activeBusiness || !user) return;
    if (searchParams.get('smartScan') !== '1') return;
    const draft = consumeSmartScanHandoff(activeBusiness.id);
    const next = new URLSearchParams(searchParams);
    next.delete('smartScan');
    setSearchParams(next, { replace: true });
    if (draft) {
      const firstItem = draft.items.find((i) => i.selected) || draft.items[0];
      const matchedId =
        firstItem?.matchedProductId && activeProducts.some((p) => p.id === firstItem.matchedProductId)
          ? firstItem.matchedProductId
          : activeProducts[0]?.id || '';
      form.reset({
        supplierName: draft.supplierName || draft.vendorName || suppliers[0]?.name || '',
        productId: matchedId,
        quantity: firstItem?.quantity ?? 1,
        unitCost: firstItem?.costPrice ?? firstItem?.unitPrice ?? 0,
        paymentStatus: draft.paymentStatus === 'paid' ? 'paid' : 'unpaid',
        purchaseDate: draft.documentDate || todayBizDate,
        notes: [draft.documentNumber ? `Invoice #${draft.documentNumber}` : '', draft.notes]
          .filter(Boolean)
          .join(' · '),
      });
      setErrorMsg(null);
      setModalOpen(true);
    }
  }, [activeBusiness, user, searchParams, setSearchParams, activeProducts, suppliers, todayBizDate, form]);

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

  const totals = useMemo(() => {
    const orderedCount = purchases.filter((p) => p.status === 'ordered').length;
    const totalSpend = roundCurrency(purchases.reduce((a, p) => a + p.totalCost, 0));
    const unpaidSpend = roundCurrency(
      purchases.filter((p) => p.paymentStatus === 'unpaid').reduce((a, p) => a + p.totalCost, 0),
    );
    return { orderedCount, totalSpend, unpaidSpend };
  }, [purchases]);

  const openModal = () => {
    const firstProd = activeProducts[0];
    form.reset({
      supplierName: suppliers[0]?.name || '',
      productId: firstProd?.id || '',
      quantity: 10,
      unitCost: firstProd?.costPrice ?? 0,
      paymentStatus: 'unpaid',
      purchaseDate: todayBizDate,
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
    if (!user || !activeBusiness) return;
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
        notes: values.notes,
      });
      setModalOpen(false);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : t('common.errorOccurred'));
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
      setPageError(err instanceof Error ? err.message : t('common.errorOccurred'));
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
      setPageError(err instanceof Error ? err.message : t('common.errorOccurred'));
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
      setPageError(err instanceof Error ? err.message : t('common.errorOccurred'));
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
        p.status,
      ]),
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            {t('purchases.title')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{t('purchases.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/smart-scan?mode=invoice')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 text-xs font-semibold hover:bg-teal-100/70 dark:hover:bg-teal-950/60 transition-colors"
          >
            <ScanLine className="w-3.5 h-3.5" />
            Smart Scan
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <Download className="w-4 h-4" />
            {t('common.exportCsv')}
          </button>
          <button
            type="button"
            onClick={openModal}
            disabled={activeProducts.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            {t('purchases.newPurchase')}
          </button>
        </div>
      </div>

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
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('purchases.totalCost')}</p>
          <p className="text-xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {fmtMoney(totals.totalSpend)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('purchases.ordered')}</p>
          <p className="text-xl font-display font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {fmtNum(totals.orderedCount)}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('sales.unpaid')}</p>
          <p className="text-xl font-display font-bold tabular-nums text-amber-600 dark:text-amber-400 mt-1">
            {fmtMoney(totals.unpaidSpend)}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('common.search')}
            className="w-full ps-9 pe-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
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
                  ? 'bg-slate-900 dark:bg-teal-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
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
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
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
              {filteredPurchases.map((po) => (
                <tr key={po.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {po.orderNumber}
                  </td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {fmtDate(po.purchaseDate)}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                    {po.supplierName}
                  </td>
                  <td className="py-3 px-4 text-slate-700 dark:text-slate-200">{po.productName}</td>
                  <td className="py-3 px-4 text-end tabular-nums font-mono text-slate-900 dark:text-slate-100">
                    {fmtNum(po.quantity)}
                  </td>
                  <td className="py-3 px-4 text-end tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {fmtMoney(po.totalCost, po.currency)}
                  </td>
                  <td className="py-3 px-4">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleTogglePaymentStatus(po)}
                      className={`text-xs font-semibold hover:underline disabled:opacity-50 ${
                        po.paymentStatus === 'paid'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {t(`sales.${po.paymentStatus}`)}
                    </button>
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`text-xs font-semibold ${
                        po.status === 'received'
                          ? 'text-teal-700 dark:text-teal-400'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {t(`purchases.${po.status}`)}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-end whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {po.status === 'ordered' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReceive(po)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium"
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
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                        aria-label={t('common.delete')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Purchase Order Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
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
                  <input
                    type="number"
                    step="0.01"
                    {...form.register('quantity', { valueAsNumber: true })}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                  {form.formState.errors.quantity && (
                    <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('purchases.unitCost')}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    {...form.register('unitCost', { valueAsNumber: true })}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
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
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="unpaid">{t('sales.unpaid')}</option>
                    <option value="paid">{t('sales.paid')}</option>
                  </select>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {t('purchases.totalCost')}
                </span>
                <span className="text-base font-display font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {fmtMoney(roundCurrency(watchQty * watchCost))}
                </span>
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
                  className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {t('common.create')}
                </button>
              </div>
            </form>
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
