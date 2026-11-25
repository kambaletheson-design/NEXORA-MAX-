import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Download,
  Edit3,
  PackagePlus,
  ScanLine,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { NexoraAiInsightStrip } from '../components/ai/NexoraAiInsightStrip';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import { downloadCsv, roundCurrency } from '../lib/format';
import { clearFormDraft, loadFormDraft, saveFormDraft } from '../lib/draftStorage';
import { consumeSmartScanHandoff } from '../services/smartScanService';
import {
  adjustProductStock,
  createProduct,
  deleteProduct,
  updateProduct,
} from '../services/firestoreService';
import type { Product } from '../types/domain';

const INVENTORY_PAGE_SIZE = 20;

const productSchema = z.object({
  sku: z.string().min(1).max(64),
  name: z.string().min(1).max(140),
  category: z.string().min(1).max(80),
  unit: z.string().min(1).max(32),
  costPrice: z.number().min(0),
  sellingPrice: z.number().min(0),
  quantity: z.number().min(0),
  minStockLevel: z.number().min(0),
  supplierName: z.string().max(120).optional(),
});

type ProductFormValues = z.infer<typeof productSchema>;

export function InventoryPage() {
  const { t } = useTranslation();
  const {
    user,
    activeBusiness,
    fmtMoney,
    fmtNum,
    products,
    suppliers,
    workspaceDataLoading,
    pendingRecordIds,
  } = useAuth();
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [inventoryPage, setInventoryPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [adjustQty, setAdjustQty] = useState('0');
  const [adjustReason, setAdjustReason] = useState('Physical stock count');
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const form = useForm<ProductFormValues>({
    resolver: zodResolver(productSchema),
    defaultValues: {
      sku: '',
      name: '',
      category: 'General',
      unit: 'pcs',
      costPrice: 0,
      sellingPrice: 0,
      quantity: 0,
      minStockLevel: activeBusiness?.lowStockThreshold ?? 10,
      supplierName: '',
    },
  });

  const categories = useMemo(() => {
    const set = new Set(products.map((p) => p.category));
    return ['all', ...Array.from(set).sort()];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (p.status === 'archived') return false;
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (lowStockOnly && p.quantity > p.minStockLevel) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.supplierName || '').toLowerCase().includes(q)
      );
    });
  }, [products, search, categoryFilter, lowStockOnly]);

  useEffect(() => {
    setInventoryPage(1);
  }, [search, categoryFilter, lowStockOnly]);

  const totalInventoryPages = Math.max(1, Math.ceil(filteredProducts.length / INVENTORY_PAGE_SIZE));
  const safeInventoryPage = Math.min(inventoryPage, totalInventoryPages);
  const pagedProducts = useMemo(() => {
    const start = (safeInventoryPage - 1) * INVENTORY_PAGE_SIZE;
    return filteredProducts.slice(start, start + INVENTORY_PAGE_SIZE);
  }, [filteredProducts, safeInventoryPage]);

  const productDraftKey = activeBusiness ? `product_${activeBusiness.id}` : '';

  useEffect(() => {
    if (!modalOpen || editingProduct || !productDraftKey) return;
    const sub = form.watch((values) => {
      saveFormDraft(productDraftKey, values);
    });
    return () => sub.unsubscribe();
  }, [modalOpen, editingProduct, productDraftKey, form]);

  const totals = useMemo(() => {
    const active = products.filter((p) => p.status !== 'archived');
    return {
      count: active.length,
      costValue: roundCurrency(active.reduce((a, p) => a + p.quantity * p.costPrice, 0)),
      retailValue: roundCurrency(active.reduce((a, p) => a + p.quantity * p.sellingPrice, 0)),
      lowStockCount: active.filter((p) => p.quantity <= p.minStockLevel).length,
    };
  }, [products]);

  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    if (!activeBusiness || !user) return;
    if (searchParams.get('smartScan') === '1') {
      const draft = consumeSmartScanHandoff(activeBusiness.id);
      const next = new URLSearchParams(searchParams);
      next.delete('smartScan');
      setSearchParams(next, { replace: true });
      if (draft && draft.items.length > 0) {
        const first = draft.items.find((i) => i.selected) || draft.items[0];
        setEditingProduct(null);
        setFormError(null);
        form.reset({
          sku: first.sku || `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
          name: first.name || '',
          category: first.category || 'General',
          unit: first.unit || 'pcs',
          costPrice: first.costPrice ?? first.unitPrice ?? 0,
          sellingPrice: first.sellingPrice ?? first.unitPrice ?? first.costPrice ?? 0,
          quantity: first.quantity ?? 0,
          minStockLevel: activeBusiness.lowStockThreshold,
          supplierName: draft.supplierName || '',
        });
        setModalOpen(true);
      }
      return;
    }
    if (searchParams.get('new') !== '1') return;

    setEditingProduct(null);
    setFormError(null);
    form.reset({
      sku: `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
      name: '',
      category: 'General',
      unit: 'pcs',
      costPrice: 0,
      sellingPrice: 0,
      quantity: 0,
      minStockLevel: activeBusiness.lowStockThreshold,
      supplierName: '',
    });
    setModalOpen(true);

    const next = new URLSearchParams(searchParams);
    next.delete('new');
    setSearchParams(next, { replace: true });
  }, [activeBusiness, user, searchParams, setSearchParams, form]);

  if (!activeBusiness || !user) return null;

  const openCreateModal = () => {
    setEditingProduct(null);
    setFormError(null);
    const saved = productDraftKey ? loadFormDraft<Partial<ProductFormValues>>(productDraftKey) : null;
    form.reset({
      sku: saved?.data?.sku || `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
      name: saved?.data?.name || '',
      category: saved?.data?.category || 'General',
      unit: saved?.data?.unit || 'pcs',
      costPrice: typeof saved?.data?.costPrice === 'number' ? saved.data.costPrice : 0,
      sellingPrice: typeof saved?.data?.sellingPrice === 'number' ? saved.data.sellingPrice : 0,
      quantity: typeof saved?.data?.quantity === 'number' ? saved.data.quantity : 0,
      minStockLevel:
        typeof saved?.data?.minStockLevel === 'number'
          ? saved.data.minStockLevel
          : activeBusiness.lowStockThreshold,
      supplierName: saved?.data?.supplierName || '',
    });
    setModalOpen(true);
  };

  const openEditModal = (product: Product) => {
    setEditingProduct(product);
    setFormError(null);
    form.reset({
      sku: product.sku,
      name: product.name,
      category: product.category,
      unit: product.unit,
      costPrice: product.costPrice,
      sellingPrice: product.sellingPrice,
      quantity: product.quantity,
      minStockLevel: product.minStockLevel,
      supplierName: product.supplierName || '',
    });
    setModalOpen(true);
  };

  const handleSaveProduct = async (values: ProductFormValues) => {
    setFormError(null);
    setBusy(true);
    try {
      if (editingProduct) {
        await updateProduct(
          editingProduct,
          {
            ...values,
            status: 'active',
          },
          user.uid,
        );
      } else {
        await createProduct({
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          ...values,
        });
        if (productDraftKey) {
          clearFormDraft(productDraftKey);
        }
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleAdjustStock = async () => {
    if (!adjustTarget) return;
    setAdjustError(null);
    const parsed = Number(adjustQty);
    if (adjustQty.trim() === '' || !Number.isFinite(parsed) || parsed < 0) {
      setAdjustError(t('common.errorOccurred'));
      return;
    }
    setBusy(true);
    try {
      await adjustProductStock(adjustTarget, parsed, adjustReason.trim() || 'Adjustment', user.uid);
      setAdjustTarget(null);
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setPageError(null);
    setBusy(true);
    try {
      await deleteProduct(deleteTarget, user.uid);
      setDeleteTarget(null);
    } catch (err) {
      setPageError(err instanceof Error ? err.message : t('common.errorOccurred'));
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const handleExport = () => {
    downloadCsv(
      `${activeBusiness.name.replace(/\s+/g, '_')}_inventory.csv`,
      [
        t('inventory.sku'),
        t('inventory.name'),
        t('inventory.category'),
        t('inventory.unit'),
        t('inventory.quantity'),
        t('inventory.minStock'),
        t('inventory.costPrice'),
        t('inventory.sellingPrice'),
        t('inventory.stockCostTotal'),
      ],
      filteredProducts.map((p) => [
        p.sku,
        p.name,
        p.category,
        p.unit,
        p.quantity,
        p.minStockLevel,
        p.costPrice,
        p.sellingPrice,
        roundCurrency(p.quantity * p.costPrice),
      ]),
    );
  };

  return (
    <div className="space-y-6">
      <NexoraAiInsightStrip context="inventory" />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">{t('inventory.title')}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{t('inventory.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/smart-scan?mode=product_list')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 text-xs font-semibold hover:bg-teal-100/70 dark:hover:bg-teal-950/60 whitespace-nowrap"
          >
            <ScanLine className="w-3.5 h-3.5" />
            Smart Scan
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {t('common.exportCsv')}
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-teal-700 whitespace-nowrap"
          >
            <PackagePlus className="w-4 h-4" />
            {t('inventory.addProduct')}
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

      {/* Valuation Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('inventory.sku')}</div>
          <div className="text-xl font-display font-bold font-mono-tabular mt-1">{fmtNum(totals.count)}</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('inventory.stockCostTotal')}</div>
          <div className="text-xl font-display font-bold font-mono-tabular mt-1">
            {fmtMoney(totals.costValue)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('inventory.stockRetailTotal')}</div>
          <div className="text-xl font-display font-bold font-mono-tabular mt-1">
            {fmtMoney(totals.retailValue)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('inventory.lowStock')}</div>
          <div className="text-xl font-display font-bold font-mono-tabular mt-1 text-amber-700 dark:text-amber-400">
            {fmtNum(totals.lowStockCount)}
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('common.search')}
            className="w-full ps-9 pe-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium"
          >
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat === 'all' ? `${t('inventory.category')}: ${t('common.all')}` : cat}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setLowStockOnly((v) => !v)}
            className={`px-3 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
              lowStockOnly
                ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {t('inventory.lowStockFilter')}
          </button>
        </div>
      </div>

      {/* Inventory Table */}
      {workspaceDataLoading ? (
        <TableSkeleton rows={6} />
      ) : filteredProducts.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center">
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">{t('common.noData')}</p>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium"
          >
            <PackagePlus className="w-4 h-4" />
            {t('inventory.addProduct')}
          </button>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-start py-3 px-4 font-medium">{t('inventory.name')}</th>
                  <th className="text-start py-3 px-4 font-medium">{t('inventory.category')}</th>
                  <th className="text-end py-3 px-4 font-medium">{t('inventory.costPrice')}</th>
                  <th className="text-end py-3 px-4 font-medium">{t('inventory.sellingPrice')}</th>
                  <th className="text-end py-3 px-4 font-medium">{t('inventory.quantity')}</th>
                  <th className="text-start py-3 px-4 font-medium">{t('common.status')}</th>
                  <th className="text-end py-3 px-4 font-medium">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {pagedProducts.map((p) => {
                  const isOut = p.quantity <= 0;
                  const isLow = p.quantity > 0 && p.quantity <= p.minStockLevel;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-2">
                          <span>{p.name}</span>
                          {pendingRecordIds.has(p.id) && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                              {t('offline.pendingSyncBadge')}
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-mono text-slate-500">
                          {p.sku}
                          {p.supplierName ? ` · ${p.supplierName}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{p.category}</td>
                      <td className="py-3 px-4 text-end font-mono-tabular">
                        {fmtMoney(p.costPrice)}
                      </td>
                      <td className="py-3 px-4 text-end font-mono-tabular font-medium">
                        {fmtMoney(p.sellingPrice)}
                      </td>
                      <td className="py-3 px-4 text-end font-mono-tabular font-semibold">
                        {fmtNum(p.quantity)} {p.unit}
                      </td>
                      <td className="py-3 px-4">
                        {isOut ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-red-600 dark:text-red-400">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {t('inventory.outOfStock')}
                          </span>
                        ) : isLow ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {t('inventory.lowStock')}
                          </span>
                        ) : (
                          <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                            {t('inventory.healthy')}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-end">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setAdjustTarget(p);
                              setAdjustQty(String(p.quantity));
                              setAdjustReason('Stock count');
                              setAdjustError(null);
                            }}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title={t('inventory.adjustStock')}
                          >
                            <SlidersHorizontal className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(p)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title={t('common.edit')}
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(p)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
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
          {totalInventoryPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-mono-tabular">
                {t('common.pageOf', { page: safeInventoryPage, total: totalInventoryPages })} · {fmtNum(filteredProducts.length)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safeInventoryPage <= 1}
                  onClick={() => setInventoryPage((p) => Math.max(1, p - 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.previousPage')}
                </button>
                <button
                  type="button"
                  disabled={safeInventoryPage >= totalInventoryPages}
                  onClick={() => setInventoryPage((p) => Math.min(totalInventoryPages, p + 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.nextPage')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-display font-semibold">
                {editingProduct ? t('inventory.editProduct') : t('inventory.addProduct')}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
                {formError}
              </div>
            )}

            <form onSubmit={form.handleSubmit(handleSaveProduct)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('inventory.sku')}</label>
                  <input
                    type="text"
                    {...form.register('sku')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
                  />
                  {form.formState.errors.sku && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('inventory.category')}</label>
                  <input
                    type="text"
                    {...form.register('category')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                  />
                  {form.formState.errors.category && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">{t('inventory.name')}</label>
                <input
                  type="text"
                  {...form.register('name')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
                {form.formState.errors.name && (
                  <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('inventory.unit')}</label>
                  <input
                    type="text"
                    {...form.register('unit')}
                    placeholder="pcs, kg, L"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                  />
                  {form.formState.errors.unit && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('inventory.costPrice')}</label>
                  <input
                    type="number"
                    step="0.01"
                    {...form.register('costPrice', { valueAsNumber: true })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
                  />
                  {form.formState.errors.costPrice && (
                    <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('inventory.sellingPrice')}</label>
                  <input
                    type="number"
                    step="0.01"
                    {...form.register('sellingPrice', { valueAsNumber: true })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
                  />
                  {form.formState.errors.sellingPrice && (
                    <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('inventory.quantity')}</label>
                  <input
                    type="number"
                    step="0.01"
                    {...form.register('quantity', { valueAsNumber: true })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
                  />
                  {form.formState.errors.quantity && (
                    <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('inventory.minStock')}</label>
                  <input
                    type="number"
                    step="1"
                    {...form.register('minStockLevel', { valueAsNumber: true })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
                  />
                  {form.formState.errors.minStockLevel && (
                    <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  {t('inventory.supplier')} ({t('common.optional')})
                </label>
                <input
                  type="text"
                  list="inventory-suppliers-list"
                  {...form.register('supplierName')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
                <datalist id="inventory-suppliers-list">
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.name} />
                  ))}
                </datalist>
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
                  className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium disabled:opacity-50"
                >
                  {busy ? '...' : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Stock Adjustment Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-display font-semibold">
                {t('inventory.adjustStock')} · {adjustTarget.name}
              </h2>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {adjustError && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
                {adjustError}
              </div>
            )}
            <div>
              <label className="block text-xs font-medium mb-1">
                {t('inventory.adjustmentQty')} ({adjustTarget.unit})
              </label>
              <input
                type="number"
                step="0.01"
                value={adjustQty}
                onChange={(e) => setAdjustQty(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{t('inventory.adjustmentReason')}</label>
              <input
                type="text"
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAdjustStock()}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium disabled:opacity-50"
              >
                {busy ? '...' : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`${t('common.delete')} ${deleteTarget?.name || ''}?`}
        description={t('inventory.subtitle')}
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
