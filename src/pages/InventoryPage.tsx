import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FEATURE_FLAGS } from '../config/featureFlags';
import {
  AlertTriangle,
  Boxes,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Image as ImageIcon,
  Layers,
  Loader2,
  MessageCircle,
  Package,
  PackagePlus,
  ScanLine,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { CurrencyInput } from '../components/ui/CurrencyInput';
import { MoneyText } from '../components/ui/MoneyText';
import {
  ModuleBarDistributionChart,
  ModuleHeader,
  ModuleStatCard,
  StatusBadge,
} from '../components/ui/ModuleChrome';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import { NexoraAiInsightStrip } from '../components/ai/NexoraAiInsightStrip';
import { AiSmartScannerModal } from '../components/inventory/AiSmartScannerModal';
import {
  WhatsAppDispatchModal,
  type WhatsAppDispatchModalConfig,
} from '../components/whatsapp/WhatsAppDispatchModal';
import { MutationFeedbackBanner, useMutationStatus } from '../components/offline/MutationFeedbackBanner';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import {
  computeInventoryTotals,
  downloadCsv,
  findDuplicateProduct,
  generateEntityId,
  generateNextProductCode,
  MAX_FINANCIAL_AMOUNT,
  safeMultiplyMoney,
} from '../lib/format';
import { clearFormDraft, loadFormDraft, saveFormDraft } from '../lib/draftStorage';
import { listQueuedOperationsForScope } from '../lib/offlineDb';
import {
  adjustProductStock,
  createProduct,
  deleteProduct,
  updateProduct,
} from '../services/firestoreService';
import { setProductExpiryReviewed } from '../services/livestockService';
import {
  DEFAULT_EXPIRY_ALERT_CONFIG,
  evaluateProductExpiry,
  normalizeExpiryAlertConfig,
  summarizeInventoryExpiryAlerts,
  type ExpiryAlertConfig,
} from '../../shared/expiryEngine';
import type { Product } from '../types/domain';

const INVENTORY_PAGE_SIZE = 20;

interface ProductFormState {
  sku: string;
  name: string;
  costPrice: number | '';
  sellingPrice: number | '';
  quantity: number | '';
  category: string;
  minStockLevel: number | '';
  unit: string;
  supplierName: string;
  expiryDate: string;
  manufacturingDate: string;
  bestBeforeDate: string;
  batchNumber: string;
  barcode: string;
  imageUrl: string;
}

interface ProductFieldErrors {
  name?: string;
  costPrice?: string;
  sellingPrice?: string;
  quantity?: string;
  sku?: string;
}

export function InventoryPage() {
  const { t } = useTranslation();
  const {
    user,
    activeBusiness,
    fmtMoney,
    fmtNum,
    fmtDate,
    todayBizDate,
    products,
    suppliers,
    notificationPreferences,
    workspaceDataLoading,
    pendingRecordIds,
  } = useAuth();

  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const highlightId = searchParams.get('highlight') || '';

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [expiringOnly, setExpiringOnly] = useState(() => searchParams.get('filter') === 'expiring');
  const [inventoryPage, setInventoryPage] = useState(1);
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(new Set());
  const [waShareConfig, setWaShareConfig] = useState<WhatsAppDispatchModalConfig | null>(null);

  const [scannerOpen, setScannerOpen] = useState(() => searchParams.get('scan') === '1');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [allowCodeEdit, setAllowCodeEdit] = useState(false);
  const [formState, setFormState] = useState<ProductFormState>({
    sku: '',
    name: '',
    costPrice: '',
    sellingPrice: '',
    quantity: '',
    category: '',
    minStockLevel: '',
    unit: 'pcs',
    supplierName: '',
    expiryDate: '',
    manufacturingDate: '',
    bestBeforeDate: '',
    batchNumber: '',
    barcode: '',
    imageUrl: '',
  });
  const [fieldErrors, setFieldErrors] = useState<ProductFieldErrors>({});
  const [selectedImageFile, setSelectedImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string>('');
  const [uploadPct, setUploadPct] = useState<number | null>(null);

  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [adjustQty, setAdjustQty] = useState<number | ''>(0);
  const [adjustReason, setAdjustReason] = useState('Physical stock count');
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);

  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const productClientTxIdRef = useRef<string>('');
  const adjustClientTxIdRef = useRef<string>('');
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const mutation = useMutationStatus();

  const [pendingProductSkus, setPendingProductSkus] = useState<string[]>([]);

  useEffect(() => {
    if (!user || !activeBusiness) return;
    let cancelled = false;
    const refreshPendingSkus = () => {
      listQueuedOperationsForScope(user.uid, activeBusiness.id)
        .then((ops) => {
          if (cancelled) return;
          const skus: string[] = [];
          for (const op of ops) {
            if (op.opType === 'product_create') {
              const p = (op.payload || {}) as Record<string, unknown>;
              if (typeof p.sku === 'string' && p.sku.trim()) skus.push(p.sku.trim());
            }
          }
          setPendingProductSkus(skus);
        })
        .catch(() => {});
    };
    refreshPendingSkus();
    window.addEventListener('nexora:offline-queue-updated', refreshPendingSkus);
    return () => {
      cancelled = true;
      window.removeEventListener('nexora:offline-queue-updated', refreshPendingSkus);
    };
  }, [user, activeBusiness, products.length]);

  useEffect(() => {
    return () => {
      if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(imagePreviewUrl);
      }
    };
  }, [imagePreviewUrl]);

  const categories = useMemo(() => {
    const set = new Set(products.map((p) => p.category).filter(Boolean));
    return ['all', ...Array.from(set).sort()];
  }, [products]);

  const existingCategories = useMemo(() => {
    const set = new Set(products.map((p) => p.category).filter(Boolean));
    set.add(t('inventory.defaultCategory'));
    return Array.from(set).sort();
  }, [products, t]);

  const expiryCfgKey = `nexora_expiry_cfg_${activeBusiness?.id || 'default'}`;
  const [expiryConfig, setExpiryConfig] = useState<ExpiryAlertConfig>(() => {
    try {
      const raw = localStorage.getItem(`nexora_expiry_cfg_${activeBusiness?.id || 'default'}`);
      return raw ? normalizeExpiryAlertConfig(JSON.parse(raw)) : DEFAULT_EXPIRY_ALERT_CONFIG;
    } catch {
      return DEFAULT_EXPIRY_ALERT_CONFIG;
    }
  });
  useEffect(() => {
    try {
      const raw = localStorage.getItem(expiryCfgKey);
      setExpiryConfig(
        raw ? normalizeExpiryAlertConfig(JSON.parse(raw)) : DEFAULT_EXPIRY_ALERT_CONFIG,
      );
    } catch {
      setExpiryConfig(DEFAULT_EXPIRY_ALERT_CONFIG);
    }
  }, [expiryCfgKey]);
  const updateExpiryConfig = (patch: Partial<ExpiryAlertConfig>) => {
    setExpiryConfig((prev) => {
      const next = normalizeExpiryAlertConfig({ ...prev, ...patch });
      try {
        localStorage.setItem(expiryCfgKey, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const expirySummary = useMemo(
    () => summarizeInventoryExpiryAlerts(products, todayBizDate, expiryConfig),
    [products, todayBizDate, expiryConfig],
  );
  const expiryWindowDays = Math.max(
    1,
    Math.min(365, Math.round(expiryConfig.upcomingDays || notificationPreferences?.expiryAlertDays || 90)),
  );
  const expiryCutoffIso = useMemo(() => {
    const dt = new Date(`${todayBizDate}T12:00:00Z`);
    if (Number.isNaN(dt.getTime())) return todayBizDate;
    dt.setUTCDate(dt.getUTCDate() + expiryWindowDays);
    return dt.toISOString().slice(0, 10);
  }, [todayBizDate, expiryWindowDays]);

  const getProductExpiryState = (p: Product): 'expired' | 'expiring_soon' | 'ok' | null => {
    const ev = evaluateProductExpiry(p, todayBizDate, expiryConfig);
    if (ev.status === 'unknown') return null;
    if (ev.status === 'expired') return 'expired';
    if (ev.status === 'critical' || ev.status === 'warning' || ev.status === 'upcoming') {
      return 'expiring_soon';
    }
    return 'ok';
  };

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (p.status === 'archived') return false;
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (lowStockOnly && p.quantity > p.minStockLevel) return false;
      if (expiringOnly) {
        const ev = evaluateProductExpiry(p, todayBizDate, expiryConfig);
        if (ev.status === 'unknown' || ev.status === 'ok') return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.batchNumber || '').toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.supplierName || '').toLowerCase().includes(q)
      );
    });
  }, [products, search, categoryFilter, lowStockOnly, expiringOnly, todayBizDate, expiryConfig]);

  useEffect(() => {
    setInventoryPage(1);
  }, [search, categoryFilter, lowStockOnly, expiringOnly]);

  useEffect(() => {
    if (!highlightId) return;
    const idx = filteredProducts.findIndex((p) => p.id === highlightId);
    if (idx >= 0) {
      const targetPage = Math.floor(idx / INVENTORY_PAGE_SIZE) + 1;
      setInventoryPage(targetPage);
    }
  }, [highlightId, filteredProducts]);

  const totalInventoryPages = Math.max(1, Math.ceil(filteredProducts.length / INVENTORY_PAGE_SIZE));
  const safeInventoryPage = Math.min(inventoryPage, totalInventoryPages);
  const pagedProducts = useMemo(() => {
    const start = (safeInventoryPage - 1) * INVENTORY_PAGE_SIZE;
    return filteredProducts.slice(start, start + INVENTORY_PAGE_SIZE);
  }, [filteredProducts, safeInventoryPage]);

  const productDraftKey = activeBusiness ? `product_v2_${activeBusiness.id}` : '';

  useEffect(() => {
    if (!modalOpen || editingProduct || !productDraftKey) return;
    saveFormDraft(productDraftKey, {
      name: formState.name,
      costPrice: formState.costPrice,
      sellingPrice: formState.sellingPrice,
      quantity: formState.quantity,
      category: formState.category,
      minStockLevel: formState.minStockLevel,
      unit: formState.unit,
      supplierName: formState.supplierName,
      expiryDate: formState.expiryDate,
    });
  }, [modalOpen, editingProduct, productDraftKey, formState]);

  const totals = useMemo(() => computeInventoryTotals(products), [products]);
  const activeProducts = useMemo(() => products.filter((p) => p.status !== 'archived'), [products]);

  const initCreateForm = (useDraft: boolean) => {
    const nextCode = generateNextProductCode(products, pendingProductSkus);
    const saved =
      useDraft && productDraftKey
        ? loadFormDraft<Partial<ProductFormState>>(productDraftKey)
        : null;
    setEditingProduct(null);
    setAllowCodeEdit(false);
    setFormError(null);
    setFieldErrors({});
    setSelectedImageFile(null);
    setImagePreviewUrl('');
    setUploadPct(null);
    productClientTxIdRef.current = generateEntityId('txprod');
    setFormState({
      sku: nextCode,
      name: saved?.data?.name || '',
      costPrice: typeof saved?.data?.costPrice === 'number' ? saved.data.costPrice : '',
      sellingPrice: typeof saved?.data?.sellingPrice === 'number' ? saved.data.sellingPrice : '',
      quantity: typeof saved?.data?.quantity === 'number' ? saved.data.quantity : '',
      category: saved?.data?.category || '',
      minStockLevel:
        typeof saved?.data?.minStockLevel === 'number' ? saved.data.minStockLevel : '',
      unit: saved?.data?.unit || 'pcs',
      supplierName: saved?.data?.supplierName || '',
      expiryDate: saved?.data?.expiryDate || '',
      manufacturingDate: '',
      bestBeforeDate: '',
      batchNumber: '',
      barcode: '',
      imageUrl: '',
    });
    setModalOpen(true);
  };

  useEffect(() => {
    if (searchParams.get('filter') === 'expiring') {
      setExpiringOnly(true);
    }
  }, [searchParams]);

  useEffect(() => {
    if (!activeBusiness || !user) return;
    if (searchParams.get('new') !== '1') return;

    initCreateForm(false);

    const next = new URLSearchParams(searchParams);
    next.delete('new');
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBusiness, user, searchParams, setSearchParams]);

  if (!activeBusiness || !user) return null;

  const openCreateModal = () => {
    initCreateForm(true);
  };

  const openEditModal = (product: Product) => {
    setEditingProduct(product);
    setAllowCodeEdit(true);
    setFormError(null);
    setFieldErrors({});
    setSelectedImageFile(null);
    setImagePreviewUrl(product.imageUrl || '');
    setUploadPct(null);
    productClientTxIdRef.current = generateEntityId('txprod');
    setFormState({
      sku: product.sku,
      name: product.name,
      costPrice: product.costPrice,
      sellingPrice: product.sellingPrice,
      quantity: product.quantity,
      category: product.category,
      minStockLevel: product.minStockLevel,
      unit: product.unit || 'pcs',
      supplierName: product.supplierName || '',
      expiryDate: product.expiryDate || '',
      manufacturingDate: product.manufacturingDate || '',
      bestBeforeDate: product.bestBeforeDate || '',
      batchNumber: product.batchNumber || '',
      barcode: product.barcode || '',
      imageUrl: product.imageUrl || '',
    });
    setModalOpen(true);
  };

  const handlePhotoChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setFormError('Tafadhali chagua faili la picha (JPG, PNG au WebP).');
      return;
    }
    if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setFormError(null);
    setSelectedImageFile(file);
    setImagePreviewUrl(URL.createObjectURL(file));
  };

  const handleRemovePhoto = () => {
    if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setSelectedImageFile(null);
    setImagePreviewUrl('');
    setFormState((prev) => ({ ...prev, imageUrl: '' }));
    if (photoInputRef.current) {
      photoInputRef.current.value = '';
    }
  };

  const handleSaveProduct = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setFormError(null);

    const errors: ProductFieldErrors = {};
    const cleanName = formState.name.trim();
    const cleanSku =
      formState.sku.trim() || generateNextProductCode(products, pendingProductSkus);

    if (!cleanName) {
      errors.name = t('common.required');
    }
    if (
      formState.costPrice === '' ||
      !Number.isFinite(formState.costPrice) ||
      formState.costPrice < 0 ||
      formState.costPrice > MAX_FINANCIAL_AMOUNT
    ) {
      errors.costPrice = t('inventory.invalidNumber');
    }
    if (
      formState.sellingPrice === '' ||
      !Number.isFinite(formState.sellingPrice) ||
      formState.sellingPrice < 0 ||
      formState.sellingPrice > MAX_FINANCIAL_AMOUNT
    ) {
      errors.sellingPrice = t('inventory.invalidNumber');
    }
    if (
      formState.quantity === '' ||
      !Number.isFinite(formState.quantity) ||
      formState.quantity < 0 ||
      formState.quantity > MAX_FINANCIAL_AMOUNT
    ) {
      errors.quantity = t('inventory.invalidNumber');
    }
    if (!cleanSku) {
      errors.sku = t('common.required');
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});

    const duplicate = findDuplicateProduct(
      products,
      { name: cleanName, sku: cleanSku },
      editingProduct?.id,
    );
    if (duplicate) {
      if (duplicate.field === 'name') {
        setFormError(
          t('inventory.duplicateName', {
            name: duplicate.existing.name,
            sku: duplicate.existing.sku,
          }),
        );
      } else {
        setFormError(
          t('inventory.duplicateCode', {
            sku: duplicate.existing.sku,
            name: duplicate.existing.name,
          }),
        );
      }
      return;
    }

    const resolvedCategory = formState.category.trim() || t('inventory.defaultCategory');
    const resolvedUnit = formState.unit.trim() || 'pcs';
    const resolvedMinStock =
      formState.minStockLevel === '' || !Number.isFinite(formState.minStockLevel)
        ? activeBusiness.lowStockThreshold ?? 10
        : Math.max(0, formState.minStockLevel);
    const resolvedCostPrice = Number(formState.costPrice);
    const resolvedSellingPrice = Number(formState.sellingPrice);
    const resolvedQuantity = Number(formState.quantity);

    const txId = productClientTxIdRef.current || generateEntityId('txprod');
    productClientTxIdRef.current = txId;
    setBusy(true);
    setUploadPct(selectedImageFile ? 0 : null);
    mutation.setSaving();

    try {
      if (editingProduct) {
        const res = await updateProduct(
          editingProduct,
          {
            sku: cleanSku,
            name: cleanName,
            category: resolvedCategory,
            unit: resolvedUnit,
            costPrice: resolvedCostPrice,
            sellingPrice: resolvedSellingPrice,
            quantity: resolvedQuantity,
            minStockLevel: resolvedMinStock,
            supplierName: formState.supplierName.trim() || undefined,
            expiryDate: formState.expiryDate.trim(),
            manufacturingDate: formState.manufacturingDate.trim(),
            bestBeforeDate: formState.bestBeforeDate.trim(),
            batchNumber: formState.batchNumber.trim(),
            barcode: formState.barcode.trim(),
            imageUrl: selectedImageFile ? undefined : formState.imageUrl,
            status: 'active',
          },
          user.uid,
          txId,
          selectedImageFile,
          (pct) => setUploadPct(pct),
        );
        mutation.applyOutcome(
          res.mode,
          {
            saved: `${cleanName} updated and confirmed on server.`,
            pending: `${cleanName} updated offline — queued for server sync.`,
          },
          res.entityId,
        );
      } else {
        const res = await createProduct({
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          sku: cleanSku,
          name: cleanName,
          category: resolvedCategory,
          unit: resolvedUnit,
          costPrice: resolvedCostPrice,
          sellingPrice: resolvedSellingPrice,
          quantity: resolvedQuantity,
          minStockLevel: resolvedMinStock,
          supplierName: formState.supplierName.trim() || undefined,
          expiryDate: formState.expiryDate.trim() || undefined,
          manufacturingDate: formState.manufacturingDate.trim() || undefined,
          bestBeforeDate: formState.bestBeforeDate.trim() || undefined,
          batchNumber: formState.batchNumber.trim() || undefined,
          barcode: formState.barcode.trim() || undefined,
          imageFile: selectedImageFile,
          dateAdded: todayBizDate,
          onUploadProgress: (pct) => setUploadPct(pct),
          clientTxId: txId,
        });
        mutation.applyOutcome(
          res.mode,
          {
            saved: `${cleanName} (${cleanSku}) saved and confirmed on server.`,
            pending: `${cleanName} (${cleanSku}) saved offline — queued for server sync.`,
          },
          res.entityId,
        );
        if (productDraftKey) {
          clearFormDraft(productDraftKey);
        }
      }
      productClientTxIdRef.current = '';
      setModalOpen(false);
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setFormError(msg);
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
      setUploadPct(null);
    }
  };

  const handleAdjustStock = async () => {
    if (!adjustTarget || busy) return;
    setAdjustError(null);
    if (adjustQty === '' || !Number.isFinite(adjustQty) || adjustQty < 0) {
      setAdjustError(t('inventory.invalidNumber'));
      return;
    }
    const txId = adjustClientTxIdRef.current || generateEntityId('txstk');
    adjustClientTxIdRef.current = txId;
    setBusy(true);
    mutation.setSaving();
    try {
      const res = await adjustProductStock(
        adjustTarget,
        adjustQty,
        adjustReason.trim() || 'Adjustment',
        user.uid,
        txId,
      );
      mutation.applyOutcome(
        res.mode,
        {
          saved: `${adjustTarget.name} stock adjustment confirmed on server.`,
          pending: `${adjustTarget.name} stock adjustment saved offline — queued for server sync.`,
        },
        res.entityId,
      );
      adjustClientTxIdRef.current = '';
      setAdjustTarget(null);
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setAdjustError(msg);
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
      await deleteProduct(deleteTarget, user.uid);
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
        t('inventory.dateAdded'),
        t('smartAlerts.expiry.fieldLabel'),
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
        safeMultiplyMoney(p.quantity, p.costPrice),
        p.dateAdded || '',
        p.expiryDate || '',
      ]),
    );
  };

  const inventoryVisuals = useMemo(() => {
    const catTotals = new Map<string, number>();
    let healthyCount = 0;
    let lowCount = 0;
    let outCount = 0;

    for (const p of activeProducts) {
      const cat = p.category || 'General';
      const val = safeMultiplyMoney(p.quantity, p.sellingPrice);
      catTotals.set(cat, (catTotals.get(cat) || 0) + val);

      if (p.quantity <= 0) outCount += 1;
      else if (p.quantity <= p.minStockLevel) lowCount += 1;
      else healthyCount += 1;
    }

    const categoryBars = Array.from(catTotals.entries())
      .sort(([, a], [, b]) => b - a)
      .slice(0, 5)
      .map(([cat, value], i) => ({
        label: cat,
        value,
        displayValue: fmtMoney(value),
        hex: i === 0 ? '#2563EB' : i === 1 ? '#3B82F6' : '#60A5FA',
      }));

    const healthBars = [
      { label: t('inventory.healthy'), value: healthyCount, displayValue: fmtNum(healthyCount), hex: '#10B981' },
      { label: t('inventory.lowStock'), value: lowCount, displayValue: fmtNum(lowCount), hex: '#F59E0B' },
      { label: t('inventory.outOfStock'), value: outCount, displayValue: fmtNum(outCount), hex: '#EF4444' },
    ].filter((b) => b.value > 0);

    return { categoryBars, healthBars };
  }, [activeProducts, fmtMoney, fmtNum, t]);

  return (
    <div className="space-y-6">
      <NexoraAiInsightStrip context="inventory" />

      <ModuleHeader
        module="inventory"
        icon={Package}
        title={t('inventory.title')}
        subtitle={t('inventory.subtitle')}
        actions={
          <>
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap transition-colors"
            >
              <Download className="w-4 h-4" />
              {t('common.exportCsv')}
            </button>
            {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
            <button
              type="button"
              onClick={() => {
                if (!activeBusiness) return;
                const chosen =
                  selectedProductIds.size > 0
                    ? filteredProducts.filter((p) => selectedProductIds.has(p.id))
                    : filteredProducts;
                if (chosen.length === 0) return;
                const countryLower = String(activeBusiness.country || '').trim().toLowerCase();
                const dialCode =
                  countryLower.includes('kenya') || countryLower === 'ke'
                    ? '+254'
                    : countryLower.includes('uganda') || countryLower === 'ug'
                      ? '+256'
                      : '+255';
                setWaShareConfig({
                  mode: 'inventory_share',
                  title:
                    selectedProductIds.size > 0
                      ? t('whatsappBiz.inventory.shareSelectedTitle', { count: chosen.length })
                      : t('whatsappBiz.inventory.shareCatalogTitle'),
                  initialDialCode: dialCode,
                  payload: {
                    businessId: activeBusiness.id,
                    businessName: activeBusiness.name,
                    title:
                      selectedProductIds.size > 0
                        ? t('whatsappBiz.inventory.selectedListHeading')
                        : categoryFilter !== 'all'
                          ? `${t('inventory.title')} — ${categoryFilter}`
                          : t('inventory.title'),
                    items: chosen.slice(0, 40).map((p) => ({
                      name: p.name,
                      quantity: p.quantity,
                      unit: p.unit,
                      priceLabel: fmtMoney(p.sellingPrice),
                    })),
                  },
                });
              }}
              disabled={filteredProducts.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl border border-[#079B87]/40 bg-[#079B87]/10 text-[#067264] dark:text-emerald-300 text-xs font-semibold hover:bg-[#079B87]/20 disabled:opacity-45 whitespace-nowrap transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              <span>
                {selectedProductIds.size > 0
                  ? t('whatsappBiz.inventory.shareSelectedBtn', { count: selectedProductIds.size })
                  : t('whatsappBiz.inventory.shareBtn')}
              </span>
            </button>
            )}
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors shadow-xs"
            >
              <ScanLine className="w-4 h-4" />
              {t('smartScanner.openButton')}
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors shadow-xs"
            >
              <PackagePlus className="w-4 h-4" />
              {t('inventory.addProduct')}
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

      {/* Responsive Royal Blue Valuation Strip (supports unlimited TZS values without truncation/overflow) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <ModuleStatCard
          module="inventory"
          label={t('inventory.totalProducts')}
          value={fmtNum(totals.count)}
          icon={Boxes}
        />
        <ModuleStatCard
          module="inventory"
          label={t('inventory.stockCostTotal')}
          value={fmtMoney(totals.costValue)}
          isMoney
          icon={Layers}
        />
        <ModuleStatCard
          module="sales"
          label={t('inventory.stockRetailTotal')}
          value={fmtMoney(totals.retailValue)}
          isMoney
          icon={CheckCircle2}
          valueClassName="text-[#2563EB] dark:text-blue-400"
        />
        <ModuleStatCard
          module="tracking"
          label={t('inventory.lowStock')}
          value={fmtNum(totals.lowStockCount)}
          icon={AlertTriangle}
          valueClassName={
            totals.lowStockCount > 0
              ? 'text-amber-700 dark:text-amber-400'
              : 'text-[#101B35] dark:text-white'
          }
        />
      </div>

      {/* Configurable Expiry Alerts Summary & Threshold Bar */}
      {(expirySummary.totalAlertCount > 0 || expiringOnly) && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              {t('expiry.alertsTitle', { defaultValue: 'Expiry alerts' })}
            </span>
            <span className="text-red-700 dark:text-red-400 font-semibold">
              {t('expiry.statusExpired', { defaultValue: 'Expired' })}: {expirySummary.expired.length}
            </span>
            <span className="text-amber-700 dark:text-amber-400 font-medium">
              ≤{expiryConfig.criticalDays}d: {expirySummary.critical.length}
            </span>
            <span className="text-amber-700 dark:text-amber-300">
              ≤{expiryConfig.warningDays}d: {expirySummary.warning.length}
            </span>
            <span className="text-slate-600 dark:text-slate-300">
              ≤{expiryConfig.upcomingDays}d: {expirySummary.upcoming.length}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <span>{t('expiry.blockExpiredSale', { defaultValue: 'Block expired sales' })}</span>
              <input
                type="checkbox"
                checked={expiryConfig.blockExpiredSale}
                onChange={(e) => updateExpiryConfig({ blockExpiredSale: e.target.checked })}
                className="w-4 h-4 accent-[#079B87]"
              />
            </label>
            <select
              value={expiryConfig.upcomingDays}
              onChange={(e) => updateExpiryConfig({ upcomingDays: Number(e.target.value) || 90 })}
              className="min-h-[34px] px-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 text-xs"
            >
              <option value={7}>7d</option>
              <option value={30}>30d</option>
              <option value={90}>90d</option>
            </select>
            <button
              type="button"
              onClick={() => setExpiringOnly((v) => !v)}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold border ${
                expiringOnly
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800'
              }`}
            >
              {expiringOnly
                ? t('expiry.showingExpiring', { defaultValue: 'Showing alerts' })
                : t('expiry.filterAlerts', { defaultValue: 'Filter alerts' })}
            </button>
          </div>
        </div>
      )}

      {/* Inventory Valuation & Health Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ModuleBarDistributionChart
          module="inventory"
          title={t('inventory.category')}
          subtitle={t('inventory.stockRetailTotal')}
          items={inventoryVisuals.categoryBars}
          emptyText={t('common.noData')}
        />
        <ModuleBarDistributionChart
          module="inventory"
          title={t('common.status')}
          subtitle={`${fmtNum(activeProducts.length)} ${t('inventory.totalProducts')}`}
          items={inventoryVisuals.healthBars}
          emptyText={t('common.noData')}
        />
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
            className="w-full ps-9 pe-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium"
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
            className={`px-3.5 min-h-[44px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
              lowStockOnly
                ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {t('inventory.lowStockFilter')}
          </button>

          <button
            type="button"
            onClick={() => setExpiringOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
              expiringOnly
                ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-300'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>{t('smartAlerts.expiry.filterExpiring')}</span>
          </button>
        </div>
      </div>

      {/* Inventory Content */}
      {workspaceDataLoading ? (
        <TableSkeleton rows={6} />
      ) : filteredProducts.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center">
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">{t('common.noData')}</p>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs sm:text-sm font-medium"
          >
            <PackagePlus className="w-4 h-4" />
            {t('inventory.addProduct')}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Mobile Product Cards (< md) */}
          <div className="md:hidden space-y-3">
            {pagedProducts.map((p) => {
              const isOut = p.quantity <= 0;
              const isLow = p.quantity > 0 && p.quantity <= p.minStockLevel;
              const expiryState = getProductExpiryState(p);
              const isHighlighted = Boolean(highlightId && p.id === highlightId);
              return (
                <div
                  key={p.id}
                  className={`bg-white dark:bg-slate-900 border rounded-xl p-4 space-y-3 ${
                    isHighlighted
                      ? 'border-[#2563EB] ring-2 ring-[#2563EB]/30'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      aria-label={`Select ${p.name}`}
                      checked={selectedProductIds.has(p.id)}
                      onChange={(e) => {
                        setSelectedProductIds((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(p.id);
                          else next.delete(p.id);
                          return next;
                        });
                      }}
                      className="mt-1 w-4 h-4 accent-[#079B87] shrink-0"
                    />
                    {p.imageUrl ? (
                      <img
                        src={p.imageUrl}
                        alt={p.name}
                        className="w-14 h-14 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800"
                        loading="lazy"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 flex items-center justify-center text-slate-400 shrink-0">
                        <Package className="w-6 h-6" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="font-semibold text-sm text-slate-900 dark:text-white break-words">
                          {p.name}
                        </h3>
                        {pendingRecordIds.has(p.id) && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                            {t('offline.pendingSyncBadge')}
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                        {p.sku} · {p.category}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1.5">
                        {isOut ? (
                          <StatusBadge tone="danger">
                            <AlertTriangle className="w-3 h-3" />
                            {t('inventory.outOfStock')}
                          </StatusBadge>
                        ) : isLow ? (
                          <StatusBadge tone="warning">
                            <AlertTriangle className="w-3 h-3" />
                            {t('inventory.lowStock')}
                          </StatusBadge>
                        ) : (
                          <StatusBadge tone="success">
                            {t('inventory.healthy')}
                          </StatusBadge>
                        )}
                        {(() => {
                          const ev = evaluateProductExpiry(p, todayBizDate, expiryConfig);
                          if (ev.status === 'expired') {
                            return (
                              <>
                                <StatusBadge tone="danger">
                                  <Clock className="w-3 h-3" />
                                  {t('smartAlerts.expiry.expiredBadge')} ({fmtDate(ev.referenceDate || p.expiryDate!)})
                                </StatusBadge>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void setProductExpiryReviewed(
                                      p,
                                      !p.expiryReviewed,
                                      user.uid,
                                    ).catch((err) => setPageError(getFriendlyErrorMessage(err)));
                                  }}
                                  className="text-[11px] font-semibold underline text-slate-700 dark:text-slate-300 hover:text-[#079B87]"
                                >
                                  {p.expiryReviewed
                                    ? t('expiry.reviewedLabel', { defaultValue: 'Reviewed' })
                                    : t('expiry.markReviewed', { defaultValue: 'Mark reviewed' })}
                                </button>
                              </>
                            );
                          }
                          if (ev.status === 'critical' || ev.status === 'warning' || ev.status === 'upcoming') {
                            return (
                              <StatusBadge tone="warning">
                                <Clock className="w-3 h-3" />
                                {t('smartAlerts.expiry.expiringSoonBadge')} ({ev.daysRemaining}d · {fmtDate(ev.referenceDate!)})
                              </StatusBadge>
                            );
                          }
                          if (ev.status === 'ok' && ev.referenceDate) {
                            return (
                              <span className="inline-flex items-center gap-1 text-[11px] font-mono-tabular text-slate-500">
                                <Calendar className="w-3 h-3" />
                                {fmtDate(ev.referenceDate)}
                              </span>
                            );
                          }
                          return null;
                        })()}
                        {(p.batchNumber || p.barcode) && (
                          <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                            {p.batchNumber ? `LOT: ${p.batchNumber}` : ''}
                            {p.batchNumber && p.barcode ? ' · ' : ''}
                            {p.barcode ? `EAN: ${p.barcode}` : ''}
                          </span>
                        )}
                        {p.dateAdded && (
                          <span className="text-[11px] text-slate-400">
                            · {fmtDate(p.dateAdded)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {t('inventory.costPrice')}
                      </div>
                      <MoneyText
                        value={fmtMoney(p.costPrice)}
                        size="card"
                        className="mt-0.5 text-slate-700 dark:text-slate-200"
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {t('inventory.sellingPrice')}
                      </div>
                      <MoneyText
                        value={fmtMoney(p.sellingPrice)}
                        size="card"
                        className="mt-0.5 text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="text-xs font-semibold font-mono-tabular text-slate-800 dark:text-slate-200">
                      {t('inventory.quantity')}: {fmtNum(p.quantity)} {p.unit}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          adjustClientTxIdRef.current = generateEntityId('txstk');
                          setAdjustTarget(p);
                          setAdjustQty(p.quantity);
                          setAdjustReason('Stock count');
                          setAdjustError(null);
                        }}
                        className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-teal-700"
                        title={t('inventory.adjustStock')}
                        aria-label={t('inventory.adjustStock')}
                      >
                        <SlidersHorizontal className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(p)}
                        className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900"
                        title={t('common.edit')}
                        aria-label={t('common.edit')}
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(p)}
                        className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600"
                        title={t('common.delete')}
                        aria-label={t('common.delete')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table (>= md) */}
          <div className="hidden md:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 ps-4 pe-1 w-8">
                      <input
                        type="checkbox"
                        aria-label="Select all visible products"
                        checked={
                          pagedProducts.length > 0 &&
                          pagedProducts.every((p) => selectedProductIds.has(p.id))
                        }
                        onChange={(e) => {
                          setSelectedProductIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) {
                              pagedProducts.forEach((p) => next.add(p.id));
                            } else {
                              pagedProducts.forEach((p) => next.delete(p.id));
                            }
                            return next;
                          });
                        }}
                        className="w-4 h-4 accent-[#079B87]"
                      />
                    </th>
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
                    const expiryState = getProductExpiryState(p);
                    const isHighlighted = Boolean(highlightId && p.id === highlightId);
                    return (
                      <tr
                        key={p.id}
                        className={
                          isHighlighted
                            ? 'bg-blue-50/70 dark:bg-blue-950/30 ring-1 ring-inset ring-[#2563EB]/40'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                        }
                      >
                        <td className="py-3 ps-4 pe-1 w-8">
                          <input
                            type="checkbox"
                            aria-label={`Select ${p.name}`}
                            checked={selectedProductIds.has(p.id)}
                            onChange={(e) => {
                              setSelectedProductIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(p.id);
                                else next.delete(p.id);
                                return next;
                              });
                            }}
                            className="w-4 h-4 accent-[#079B87]"
                          />
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            {p.imageUrl ? (
                              <img
                                src={p.imageUrl}
                                alt={p.name}
                                className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800"
                                loading="lazy"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-center text-slate-400 shrink-0">
                                <Package className="w-4 h-4" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-2">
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
                                {p.dateAdded ? ` · ${fmtDate(p.dateAdded)}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{p.category}</td>
                        <td className="py-3 px-4 text-end font-mono-tabular whitespace-nowrap">
                          {fmtMoney(p.costPrice)}
                        </td>
                        <td className="py-3 px-4 text-end font-mono-tabular font-medium whitespace-nowrap">
                          {fmtMoney(p.sellingPrice)}
                        </td>
                        <td className="py-3 px-4 text-end font-mono-tabular font-semibold whitespace-nowrap">
                          {fmtNum(p.quantity)} {p.unit}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isOut ? (
                              <StatusBadge tone="danger">
                                <AlertTriangle className="w-3 h-3" />
                                {t('inventory.outOfStock')}
                              </StatusBadge>
                            ) : isLow ? (
                              <StatusBadge tone="warning">
                                <AlertTriangle className="w-3 h-3" />
                                {t('inventory.lowStock')}
                              </StatusBadge>
                            ) : (
                              <StatusBadge tone="success">
                                {t('inventory.healthy')}
                              </StatusBadge>
                            )}
                            {expiryState === 'expired' && (
                              <StatusBadge tone="danger">
                                <Clock className="w-3 h-3" />
                                {t('smartAlerts.expiry.expiredBadge')}
                              </StatusBadge>
                            )}
                            {expiryState === 'expiring_soon' && (
                              <StatusBadge tone="warning">
                                <Clock className="w-3 h-3" />
                                {t('smartAlerts.expiry.expiringSoonBadge')} · {fmtDate(p.expiryDate!)}
                              </StatusBadge>
                            )}
                            {expiryState === 'ok' && p.expiryDate && (
                              <span className="text-[11px] font-mono-tabular text-slate-500">
                                {fmtDate(p.expiryDate)}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-end">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                adjustClientTxIdRef.current = generateEntityId('txstk');
                                setAdjustTarget(p);
                                setAdjustQty(p.quantity);
                                setAdjustReason('Stock count');
                                setAdjustError(null);
                              }}
                              className="p-2 rounded-lg text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title={t('inventory.adjustStock')}
                            >
                              <SlidersHorizontal className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title={t('common.edit')}
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(p)}
                              className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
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
          </div>

          {totalInventoryPages > 1 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-mono-tabular">
                {t('common.pageOf', { page: safeInventoryPage, total: totalInventoryPages })} ·{' '}
                {fmtNum(filteredProducts.length)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safeInventoryPage <= 1}
                  onClick={() => setInventoryPage((p) => Math.max(1, p - 1))}
                  className="px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.previousPage')}
                </button>
                <button
                  type="button"
                  disabled={safeInventoryPage >= totalInventoryPages}
                  onClick={() => setInventoryPage((p) => Math.min(totalInventoryPages, p + 1))}
                  className="px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.nextPage')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Simplified Add / Edit Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-lg my-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 shadow-xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-lg font-display font-semibold">
                  {editingProduct ? t('inventory.editProduct') : t('inventory.addProduct')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('inventory.requiredFieldsHint')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveProduct} className="space-y-4">
              {/* Auto-generated Namba ya Bidhaa */}
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t('inventory.sku')}
                  </label>
                  {!editingProduct && (
                    <button
                      type="button"
                      onClick={() => setAllowCodeEdit((v) => !v)}
                      className="text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:underline"
                    >
                      {allowCodeEdit ? t('inventory.autoCodeBadge') : t('inventory.editCodeToggle')}
                    </button>
                  )}
                </div>
                {allowCodeEdit || editingProduct ? (
                  <input
                    type="text"
                    value={formState.sku}
                    onChange={(e) => setFormState((prev) => ({ ...prev, sku: e.target.value }))}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold text-slate-900 dark:text-white tracking-wide">
                      {formState.sku}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 text-[11px] font-medium border border-teal-200 dark:border-teal-800">
                      {t('inventory.autoCodeBadge')}
                    </span>
                  </div>
                )}
                {fieldErrors.sku && (
                  <p className="text-xs text-red-600 mt-1">{fieldErrors.sku}</p>
                )}
              </div>

              {/* 1. Jina la Bidhaa (Required) */}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  1. {t('inventory.name')} *
                </label>
                <input
                  type="text"
                  value={formState.name}
                  placeholder={t('inventory.namePlaceholder')}
                  onChange={(e) => {
                    setFormState((prev) => ({ ...prev, name: e.target.value }));
                    if (fieldErrors.name) setFieldErrors((f) => ({ ...f, name: undefined }));
                  }}
                  className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-lg border bg-white dark:bg-slate-900 text-sm sm:text-base focus:outline-none focus:ring-2 ${
                    fieldErrors.name
                      ? 'border-red-500 focus:ring-red-500'
                      : 'border-slate-300 dark:border-slate-700 focus:ring-teal-600'
                  }`}
                />
                {fieldErrors.name && (
                  <p className="text-xs text-red-600 mt-1">{fieldErrors.name}</p>
                )}
              </div>

              {/* 2. Bei ya Kununulia & 3. Bei ya Kuuza (Required) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    2. {t('inventory.costPrice')} *
                  </label>
                  <CurrencyInput
                    currencyPrefix={activeBusiness.currency}
                    value={formState.costPrice}
                    allowZero
                    placeholder={t('inventory.pricePlaceholder')}
                    hasError={Boolean(fieldErrors.costPrice)}
                    onValueChange={(val) => {
                      setFormState((prev) => ({ ...prev, costPrice: val }));
                      if (fieldErrors.costPrice) {
                        setFieldErrors((f) => ({ ...f, costPrice: undefined }));
                      }
                    }}
                  />
                  {fieldErrors.costPrice && (
                    <p className="text-xs text-red-600 mt-1">{fieldErrors.costPrice}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    3. {t('inventory.sellingPrice')} *
                  </label>
                  <CurrencyInput
                    currencyPrefix={activeBusiness.currency}
                    value={formState.sellingPrice}
                    allowZero
                    placeholder={t('inventory.pricePlaceholder')}
                    hasError={Boolean(fieldErrors.sellingPrice)}
                    onValueChange={(val) => {
                      setFormState((prev) => ({ ...prev, sellingPrice: val }));
                      if (fieldErrors.sellingPrice) {
                        setFieldErrors((f) => ({ ...f, sellingPrice: undefined }));
                      }
                    }}
                  />
                  {fieldErrors.sellingPrice && (
                    <p className="text-xs text-red-600 mt-1">{fieldErrors.sellingPrice}</p>
                  )}
                </div>
              </div>

              {/* 4. Idadi ya Bidhaa (Required) */}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  4. {t('inventory.quantity')} *
                </label>
                <CurrencyInput
                  value={formState.quantity}
                  allowZero
                  allowDecimals
                  placeholder={t('inventory.quantityPlaceholder')}
                  hasError={Boolean(fieldErrors.quantity)}
                  onValueChange={(val) => {
                    setFormState((prev) => ({ ...prev, quantity: val }));
                    if (fieldErrors.quantity) {
                      setFieldErrors((f) => ({ ...f, quantity: undefined }));
                    }
                  }}
                />
                {fieldErrors.quantity && (
                  <p className="text-xs text-red-600 mt-1">{fieldErrors.quantity}</p>
                )}
              </div>

              {/* Optional Fields Divider */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t('inventory.optionalFieldsHeading')}
                </div>

                {/* Picha ya Bidhaa (Optional) */}
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('inventory.photo')}
                  </label>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoChange}
                    className="hidden"
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    {imagePreviewUrl ? (
                      <div className="relative">
                        <img
                          src={imagePreviewUrl}
                          alt={formState.name || t('inventory.photo')}
                          className="w-16 h-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700"
                        />
                        <button
                          type="button"
                          onClick={handleRemovePhoto}
                          aria-label={t('inventory.removePhoto')}
                          className=" -top-2 -end-2 absolute w-6 h-6 rounded-full bg-slate-900 text-white flex items-center justify-center shadow"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="w-16 h-16 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-400 bg-slate-50 dark:bg-slate-800/40">
                        <ImageIcon className="w-6 h-6" />
                      </div>
                    )}
                    <div className="flex-1 min-w-[180px] space-y-1">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => photoInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Camera className="w-4 h-4 text-teal-600" />
                          {imagePreviewUrl
                            ? t('inventory.changePhoto')
                            : t('inventory.choosePhoto')}
                        </button>
                        {imagePreviewUrl && (
                          <button
                            type="button"
                            onClick={handleRemovePhoto}
                            className="inline-flex items-center gap-1 px-3 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-red-600 dark:text-red-400"
                          >
                            {t('inventory.removePhoto')}
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400">{t('inventory.photoHint')}</p>
                      {uploadPct !== null && (
                        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-teal-600 transition-all"
                            style={{ width: `${uploadPct}%` }}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Kundi la Bidhaa & Kiwango cha Stoo (Optional) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {t('inventory.category')}
                    </label>
                    <input
                      type="text"
                      list="inventory-categories-list"
                      value={formState.category}
                      placeholder={t('inventory.categoryPlaceholder')}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, category: e.target.value }))
                      }
                      className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                    <datalist id="inventory-categories-list">
                      {existingCategories.map((cat) => (
                        <option key={cat} value={cat} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {t('inventory.minStock')}
                    </label>
                    <CurrencyInput
                      value={formState.minStockLevel}
                      allowZero
                      allowDecimals={false}
                      placeholder={t('inventory.minStockPlaceholder')}
                      onValueChange={(val) =>
                        setFormState((prev) => ({ ...prev, minStockLevel: val }))
                      }
                    />
                  </div>
                </div>

                {/* Kipimo & Msambazaji (Optional) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {t('inventory.unit')}
                    </label>
                    <input
                      type="text"
                      value={formState.unit}
                      placeholder="pcs, kg, L"
                      onChange={(e) => setFormState((prev) => ({ ...prev, unit: e.target.value }))}
                      className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {t('inventory.supplier')}
                    </label>
                    <input
                      type="text"
                      list="inventory-suppliers-list"
                      value={formState.supplierName}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, supplierName: e.target.value }))
                      }
                      className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                    <datalist id="inventory-suppliers-list">
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.name} />
                      ))}
                    </datalist>
                  </div>
                </div>

                {/* Packaging Dates, Batch/Lot & Barcode */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {t('smartAlerts.expiry.fieldLabel')}
                    </label>
                    <input
                      type="date"
                      value={formState.expiryDate}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, expiryDate: e.target.value }))
                      }
                      className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {t('expiry.bestBeforeDate', { defaultValue: 'Best-Before (BB)' })}
                    </label>
                    <input
                      type="date"
                      value={formState.bestBeforeDate}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, bestBeforeDate: e.target.value }))
                      }
                      className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {t('expiry.mfgDate', { defaultValue: 'MFG Date' })}
                    </label>
                    <input
                      type="date"
                      value={formState.manufacturingDate}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, manufacturingDate: e.target.value }))
                      }
                      className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {t('expiry.batchNumber', { defaultValue: 'Batch / Lot' })}
                    </label>
                    <input
                      type="text"
                      value={formState.batchNumber}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, batchNumber: e.target.value }))
                      }
                      placeholder="LOT / B.NO"
                      className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {t('expiry.barcode', { defaultValue: 'Barcode' })}
                    </label>
                    <input
                      type="text"
                      value={formState.barcode}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, barcode: e.target.value }))
                      }
                      placeholder="EAN / UPC"
                      className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 min-h-[48px] rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center justify-center gap-2 px-5 min-h-[48px] rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  {busy ? t('inventory.saving') : t('common.save')}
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
              <label className="block text-xs font-medium mb-1.5">
                {t('inventory.adjustmentQty')} ({adjustTarget.unit})
              </label>
              <CurrencyInput
                value={adjustQty}
                allowZero
                allowDecimals
                onValueChange={(val) => setAdjustQty(val)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1.5">{t('inventory.adjustmentReason')}</label>
              <input
                type="text"
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-4 min-h-[48px] rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAdjustStock()}
                className="inline-flex items-center gap-2 px-5 min-h-[48px] rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                {busy ? t('inventory.saving') : t('common.save')}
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

      <AiSmartScannerModal
        open={scannerOpen}
        onClose={() => {
          setScannerOpen(false);
          if (searchParams.get('scan') === '1') {
            const next = new URLSearchParams(searchParams);
            next.delete('scan');
            setSearchParams(next, { replace: true });
          }
        }}
        onOpenBusinessBrainChat={() => {
          setScannerOpen(false);
          navigate('/ai?tab=chat');
        }}
      />

      <WhatsAppDispatchModal
        open={Boolean(waShareConfig)}
        config={waShareConfig}
        onClose={() => setWaShareConfig(null)}
      />
    </div>
  );
}
