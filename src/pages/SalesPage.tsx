import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FEATURE_FLAGS } from '../config/featureFlags';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  CreditCard,
  Download,
  FileText,
  Lock,
  MessageCircle,
  Minus,
  Plus,
  Receipt,
  Search,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { InvoiceModal } from '../components/ui/InvoiceModal';
import {
  WhatsAppDispatchModal,
  type WhatsAppDispatchModalConfig,
} from '../components/whatsapp/WhatsAppDispatchModal';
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
import { downloadCsv, generateEntityId, roundCurrency } from '../lib/format';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import {
  DEFAULT_EXPIRY_ALERT_CONFIG,
  evaluateProductExpiry,
  normalizeExpiryAlertConfig,
} from '../../shared/expiryEngine';
import {
  computeSaleAmounts,
  MAX_FINANCIAL_AMOUNT,
  parseFormattedMoneyInput,
  safeAddMoney,
  safeMultiplyMoney,
  safeSubtractMoney,
  safeSumMoney,
} from '../../shared/inventoryHelpers';
import { computeSalesAggregation } from '../../shared/salesAggregation';
import { clearFormDraft, loadFormDraft, saveFormDraft } from '../lib/draftStorage';
import { recordDebtPaymentAtomic, recordSaleAtomic, updateSaleWhatsAppReceiptStatus } from '../services/firestoreService';
import { emitNewSaleNotification } from '../services/smartAlertsService';
import {
  buildReceiptDispatchPayloadFromSale,
  downloadBrandedReceiptPdfFile,
} from '../services/whatsappService';
import type { PaymentMethod, Product, Sale } from '../types/domain';

const SALES_PAGE_SIZE = 20;

interface DraftLine {
  productId: string;
  quantity: number | '';
  unitPrice: number | '';
}

interface PendingSaleConfirmation {
  effectiveCustomerName: string;
  customerPhone?: string;
  saleDate: string;
  dueDate?: string;
  settlementMode: 'full' | 'partial' | 'credit';
  paymentMethod: PaymentMethod;
  notes?: string;
  items: Array<{ product: Product; quantity: number; unitPrice: number; lineTotal: number }>;
  distinctItems: number;
  totalUnits: number;
  subtotal: number;
  discountAmount: number;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
}

export function SalesPage() {
  const { t, i18n } = useTranslation();
  const {
    user,
    profile,
    activeBusiness,
    isActiveBusinessOwner,
    activeBusinessRole,
    activeBusinessPermissions,
    isAdmin,
    fmtMoney,
    fmtNum,
    fmtDate,
    todayBizDate,
    products,
    sales,
    customers,
    workspaceDataLoading,
    pendingRecordIds,
    language,
    notificationPreferences,
  } = useAuth();
  const canEditSellingPrice =
    isActiveBusinessOwner ||
    isAdmin ||
    activeBusinessRole === 'manager' ||
    activeBusinessRole === 'accountant' ||
    Boolean(activeBusinessPermissions.finance);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const viewParam = searchParams.get('view');
  const [viewMode, setViewMode] = useState<'all' | 'invoices' | 'receipts'>(
    viewParam === 'receipts' ? 'receipts' : viewParam === 'invoices' ? 'invoices' : 'all',
  );

  useEffect(() => {
    const vp = searchParams.get('view');
    if (vp === 'receipts' || vp === 'invoices') {
      setViewMode(vp);
    } else {
      setViewMode('all');
    }
    const sp = searchParams.get('search');
    if (sp !== null) {
      setSearch(sp);
    }
  }, [searchParams]);

  const selectViewMode = (mode: 'all' | 'invoices' | 'receipts') => {
    setViewMode(mode);
    if (mode === 'all') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ view: mode }, { replace: true });
    }
  };

  const [search, setSearch] = useState(() => searchParams.get('search') || '');
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'partial' | 'unpaid'>('all');
  const [salesPage, setSalesPage] = useState(1);

  const [saleModalOpen, setSaleModalOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [saleDate, setSaleDate] = useState(todayBizDate);
  const [dueDate, setDueDate] = useState('');
  const [discountAmount, setDiscountAmount] = useState<number | ''>(0);
  const [settlementMode, setSettlementMode] = useState<'full' | 'partial' | 'credit'>('full');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [amountPaidInput, setAmountPaidInput] = useState<number | ''>('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [confirmClearCart, setConfirmClearCart] = useState(false);
  const [confirmingSale, setConfirmingSale] = useState<PendingSaleConfirmation | null>(null);
  const [saleError, setSaleError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saleErrorRef = useRef<HTMLDivElement | null>(null);
  const isSubmittingSaleRef = useRef(false);

  const [invoiceSale, setInvoiceSale] = useState<Sale | null>(null);
  const [waReceiptSale, setWaReceiptSale] = useState<Sale | null>(null);
  const [justCompletedSale, setJustCompletedSale] = useState<Sale | null>(null);
  const [paymentSale, setPaymentSale] = useState<Sale | null>(null);
  const [debtPaymentAmount, setDebtPaymentAmount] = useState<number | ''>('');
  const [debtPaymentMethod, setDebtPaymentMethod] = useState<PaymentMethod>('cash');
  const [debtError, setDebtError] = useState<string | null>(null);
  const saleClientTxIdRef = useRef<string>('');
  const debtClientTxIdRef = useRef<string>('');
  const mutation = useMutationStatus();

  const openWhatsAppForSale = (s: Sale) => {
    setWaReceiptSale(s);
  };

  const waModalConfig: WhatsAppDispatchModalConfig | null = useMemo(() => {
    if (!waReceiptSale || !activeBusiness) return null;
    const payload = buildReceiptDispatchPayloadFromSale({
      sale: waReceiptSale,
      business: activeBusiness,
      paymentMethodLabel: t(`sales.methods.${waReceiptSale.paymentMethod}`),
      language: i18n.language || 'en',
    });
    return {
      mode: 'receipt',
      initialPhone: waReceiptSale.customerPhone || '',
      initialDialCode: payload.dialCode || '+255',
      customerName: waReceiptSale.customerName,
      payload,
    };
  }, [waReceiptSale, activeBusiness, i18n.language, t]);

  const activeProducts = useMemo(
    () => products.filter((p) => p.status !== 'archived' && p.quantity > 0),
    [products],
  );

  const activeProductIds = useMemo(
    () => new Set(activeProducts.map((p) => p.id)),
    [activeProducts],
  );

  const productById = useMemo(
    () => new Map<string, Product>(products.map((p) => [p.id, p])),
    [products],
  );

  const matchingCatalogProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const list = q
      ? activeProducts.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.sku || '').toLowerCase().includes(q) ||
            (p.category || '').toLowerCase().includes(q),
        )
      : activeProducts;
    return list.slice(0, 24);
  }, [activeProducts, productSearch]);

  const cartQtyByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of lines) {
      map.set(l.productId, safeAddMoney(map.get(l.productId) ?? 0, Math.max(0, Number(l.quantity) || 0)));
    }
    return map;
  }, [lines]);

  const salesAgg = useMemo(
    () =>
      computeSalesAggregation(sales, {
        businessId: activeBusiness?.id,
        timezone: activeBusiness?.timezone,
      }),
    [sales, activeBusiness?.id, activeBusiness?.timezone],
  );

  const filteredSales = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales.filter((s) => {
      if (viewMode === 'receipts' && s.amountPaid <= 0) return false;
      if (statusFilter !== 'all' && s.paymentStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        s.invoiceNumber.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        (s.customerPhone || '').toLowerCase().includes(q)
      );
    });
  }, [sales, search, statusFilter, viewMode]);

  useEffect(() => {
    setSalesPage(1);
  }, [search, statusFilter, viewMode]);

  const totalSalesPages = Math.max(1, Math.ceil(filteredSales.length / SALES_PAGE_SIZE));
  const safeSalesPage = Math.min(salesPage, totalSalesPages);
  const pagedSales = useMemo(() => {
    const start = (safeSalesPage - 1) * SALES_PAGE_SIZE;
    return filteredSales.slice(start, start + SALES_PAGE_SIZE);
  }, [filteredSales, safeSalesPage]);

  const saleDraftKey = activeBusiness ? `sale_${activeBusiness.id}` : '';

  useEffect(() => {
    if (!saleModalOpen || !saleDraftKey) return;
    saveFormDraft(saleDraftKey, {
      customerName,
      customerPhone,
      saleDate,
      dueDate,
      discountAmount,
      settlementMode,
      paymentMethod,
      amountPaidInput,
      notes,
      lines,
    });
  }, [
    saleModalOpen,
    saleDraftKey,
    customerName,
    customerPhone,
    saleDate,
    dueDate,
    discountAmount,
    settlementMode,
    paymentMethod,
    amountPaidInput,
    notes,
    lines,
  ]);

  const effectivePaymentMethodForCalc: PaymentMethod =
    settlementMode === 'credit' ? 'credit' : paymentMethod === 'credit' ? 'cash' : paymentMethod;

  const draftTotals = useMemo(() => {
    const pricedLines = canEditSellingPrice
      ? lines
      : lines.map((l) => {
          const prod = productById.get(l.productId);
          return prod ? { ...l, unitPrice: prod.sellingPrice } : l;
        });
    const computed = computeSaleAmounts({
      lines: pricedLines,
      discountAmount,
      paymentMethod: effectivePaymentMethodForCalc,
      amountPaidInput: settlementMode === 'full' ? '' : amountPaidInput,
    });
    const previewPaid =
      settlementMode === 'full'
        ? computed.totalAmount
        : amountPaidInput === ''
          ? 0
          : Math.max(0, Math.min(computed.totalAmount, roundCurrency(Number(amountPaidInput) || 0)));
    const previewBalance = Math.max(0, safeSubtractMoney(computed.totalAmount, previewPaid));
    return {
      distinctItems: computed.distinctItems,
      totalUnits: computed.totalUnits,
      subtotal: computed.subtotal,
      discount: computed.discountAmount,
      total: computed.totalAmount,
      previewPaid,
      previewBalance,
      exceedsLimit: computed.exceedsFinancialLimit,
    };
  }, [lines, canEditSellingPrice, productById, discountAmount, effectivePaymentMethodForCalc, settlementMode, amountPaidInput]);

  useEffect(() => {
    if (!activeBusiness || !user) return;
    if (searchParams.get('new') !== '1') return;

    setSaleError(null);
    setCustomerName('');
    setCustomerPhone('');
    setSaleDate(todayBizDate);
    setDueDate('');
    setDiscountAmount(0);
    setSettlementMode('full');
    setPaymentMethod('cash');
    setAmountPaidInput('');
    setNotes('');
    setProductSearch('');
    setConfirmClearCart(false);
    setConfirmingSale(null);
    saleClientTxIdRef.current = generateEntityId('txsale');
    setLines([]);
    setSaleModalOpen(true);

    const next = new URLSearchParams(searchParams);
    next.delete('new');
    setSearchParams(next, { replace: true });
  }, [activeBusiness, user, searchParams, setSearchParams, todayBizDate, activeProducts]);

  if (!activeBusiness || !user) return null;

  const openNewSale = () => {
    setSaleError(null);
    saleClientTxIdRef.current = generateEntityId('txsale');
    const first = activeProducts[0];
    const saved = saleDraftKey
      ? loadFormDraft<{
          customerName?: string;
          customerPhone?: string;
          saleDate?: string;
          dueDate?: string;
          discountAmount?: string | number;
          settlementMode?: 'full' | 'partial' | 'credit';
          paymentMethod?: PaymentMethod;
          amountPaidInput?: string | number;
          notes?: string;
          lines?: DraftLine[];
        }>(saleDraftKey)
      : null;

    setCustomerName(saved?.data?.customerName || '');
    setCustomerPhone(saved?.data?.customerPhone || '');
    const restoredSaleDate =
      typeof saved?.data?.saleDate === 'string' && saved.data.saleDate.trim().length >= 8
        ? saved.data.saleDate.trim()
        : todayBizDate;
    setSaleDate(restoredSaleDate);
    setDueDate(saved?.data?.dueDate || '');
    const savedDiscount = saved?.data?.discountAmount;
    const restoredDiscount =
      typeof savedDiscount === 'number'
        ? savedDiscount
        : savedDiscount
          ? parseFormattedMoneyInput(String(savedDiscount))
          : 0;
    setDiscountAmount(restoredDiscount);
    const restoredMethod = saved?.data?.paymentMethod || 'cash';
    const restoredLines = (saved?.data?.lines || []).filter((l) => activeProductIds.has(l.productId));
    const restoredTotals = computeSaleAmounts({
      lines: restoredLines,
      discountAmount: restoredDiscount,
      paymentMethod: restoredMethod,
    });
    const savedPaid = saved?.data?.amountPaidInput;
    const parsedPaid =
      savedPaid === '' || savedPaid === undefined
        ? ''
        : typeof savedPaid === 'number'
          ? savedPaid
          : parseFormattedMoneyInput(String(savedPaid));
    const restoredMode: 'full' | 'partial' | 'credit' =
      saved?.data?.settlementMode === 'full' ||
      saved?.data?.settlementMode === 'partial' ||
      saved?.data?.settlementMode === 'credit'
        ? saved.data.settlementMode
        : restoredMethod === 'credit'
          ? 'credit'
          : parsedPaid !== '' && roundCurrency(Number(parsedPaid)) < restoredTotals.totalAmount
            ? 'partial'
            : 'full';
    setSettlementMode(restoredMode);
    setPaymentMethod(restoredMode === 'credit' ? 'credit' : restoredMethod === 'credit' ? 'cash' : restoredMethod);
    setAmountPaidInput(
      restoredMode === 'credit'
        ? parsedPaid === ''
          ? 0
          : parsedPaid
        : restoredMode === 'partial'
          ? parsedPaid
          : '',
    );
    setNotes(saved?.data?.notes || '');
    setProductSearch('');
    setConfirmClearCart(false);
    setConfirmingSale(null);
    setLines(restoredLines);
    setSaleModalOpen(true);
  };

  const addProductToCart = (prod: Product) => {
    setSaleError(null);
    const available = Math.max(0, roundCurrency(Number(prod.quantity) || 0));
    if (available <= 0) {
      showSaleValidationError(
        t('sales.validation.insufficientStock', {
          product: prod.name,
          requested: '1',
          available: '0',
          unit: prod.unit || 'pcs',
        }),
      );
      return;
    }
    let expiryCfg = DEFAULT_EXPIRY_ALERT_CONFIG;
    try {
      const rawCfg = localStorage.getItem(`nexora_expiry_cfg_${activeBusiness?.id || 'default'}`);
      if (rawCfg) expiryCfg = normalizeExpiryAlertConfig(JSON.parse(rawCfg));
    } catch {
      // use defaults
    }
    const expiryInfo = evaluateProductExpiry(prod, todayBizDate, expiryCfg);
    if (expiryInfo.isSaleBlocked) {
      showSaleValidationError(
        t('expiry.saleBlockedWarning', {
          product: prod.name,
          date: expiryInfo.referenceDate || prod.expiryDate || '',
          defaultValue: `${prod.name} is expired (${expiryInfo.referenceDate || ''}) and cannot be sold until reviewed in Inventory.`,
        }),
      );
      return;
    }
    const existingIdx = lines.findIndex((l) => l.productId === prod.id);
    if (existingIdx >= 0) {
      const currentQty = Math.max(0, Number(lines[existingIdx].quantity) || 0);
      const step = available < 1 ? available : 1;
      const nextQty = roundCurrency(Math.min(available, safeAddMoney(currentQty, step)));
      if (nextQty <= currentQty) {
        showSaleValidationError(
          t('sales.validation.insufficientStock', {
            product: prod.name,
            requested: fmtNum(safeAddMoney(currentQty, step)),
            available: fmtNum(available),
            unit: prod.unit || 'pcs',
          }),
        );
        return;
      }
      setLines((prev) => prev.map((l, i) => (i === existingIdx ? { ...l, quantity: nextQty } : l)));
      return;
    }
    if (lines.length >= 100) {
      showSaleValidationError(t('sales.validation.maxLineItems'));
      return;
    }
    const defaultQty = available > 0 && available < 1 ? available : 1;
    setLines((prev) => [...prev, { productId: prod.id, quantity: defaultQty, unitPrice: prod.sellingPrice }]);
  };

  const stepLineQuantity = (idx: number, delta: number) => {
    setSaleError(null);
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const prod = productById.get(l.productId);
        const available = prod ? Math.max(0, roundCurrency(Number(prod.quantity) || 0)) : MAX_FINANCIAL_AMOUNT;
        const current = Math.max(0, Number(l.quantity) || 0);
        const minQty = available < 1 ? 0.01 : 1;
        const next = roundCurrency(Math.max(minQty, Math.min(available, safeAddMoney(current, delta))));
        return { ...l, quantity: next };
      }),
    );
  };

  const showSaleValidationError = (message: string) => {
    setSaleError(message);
    window.setTimeout(() => {
      saleErrorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 0);
  };

  const resetSaleForm = () => {
    setCustomerName('');
    setCustomerPhone('');
    setSaleDate(todayBizDate);
    setDueDate('');
    setDiscountAmount(0);
    setSettlementMode('full');
    setPaymentMethod('cash');
    setAmountPaidInput('');
    setNotes('');
    setProductSearch('');
    setConfirmClearCart(false);
    setConfirmingSale(null);
    setLines([]);
  };

  const selectSettlementMode = (mode: 'full' | 'partial' | 'credit') => {
    setSaleError(null);
    setSettlementMode(mode);
    if (mode === 'full') {
      if (paymentMethod === 'credit') setPaymentMethod('cash');
      setAmountPaidInput('');
      return;
    }
    if (mode === 'partial') {
      if (paymentMethod === 'credit') setPaymentMethod('cash');
      if (
        amountPaidInput === '' ||
        (draftTotals.total > 0 && roundCurrency(Number(amountPaidInput)) >= draftTotals.total)
      ) {
        setAmountPaidInput('');
      }
      if (!dueDate) setDueDate(saleDate || todayBizDate);
      return;
    }
    setPaymentMethod('credit');
    setAmountPaidInput(0);
    if (!dueDate) setDueDate(saleDate || todayBizDate);
  };

  const handleReviewSale = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || isSubmittingSaleRef.current) return;
    setSaleError(null);

    const trimmedSaleDate = saleDate.trim();
    if (trimmedSaleDate.length < 8) {
      showSaleValidationError(t('sales.validation.invalidSaleDate'));
      return;
    }

    const trimmedDueDate = dueDate.trim();
    if (trimmedDueDate && (trimmedDueDate.length < 8 || trimmedDueDate < trimmedSaleDate)) {
      showSaleValidationError(t('sales.validation.invalidDueDate'));
      return;
    }

    if (lines.length === 0) {
      showSaleValidationError(t('sales.validation.itemsRequired'));
      return;
    }
    if (lines.length > 100) {
      showSaleValidationError(t('sales.validation.maxLineItems'));
      return;
    }

    const validItems: Array<{ product: Product; quantity: number; unitPrice: number; lineTotal: number }> = [];
    const requestedQtyByProduct = new Map<string, number>();

    for (const l of lines) {
      const prod = productById.get(l.productId);
      if (!prod) {
        showSaleValidationError(t('sales.validation.itemsRequired'));
        return;
      }
      const qty = l.quantity === '' ? NaN : Number(l.quantity);
      if (!Number.isFinite(qty) || qty <= 0) {
        showSaleValidationError(t('sales.validation.invalidLineQty', { product: prod.name }));
        return;
      }
      const price = canEditSellingPrice
        ? l.unitPrice === ''
          ? NaN
          : Number(l.unitPrice)
        : Number(prod.sellingPrice);
      if (!Number.isFinite(price) || price < 0) {
        showSaleValidationError(t('sales.validation.invalidLinePrice', { product: prod.name }));
        return;
      }
      const safePrice = roundCurrency(price);
      const nextRequested = safeAddMoney(requestedQtyByProduct.get(prod.id) ?? 0, qty);
      requestedQtyByProduct.set(prod.id, nextRequested);
      validItems.push({
        product: prod,
        quantity: roundCurrency(qty),
        unitPrice: safePrice,
        lineTotal: safeMultiplyMoney(roundCurrency(qty), safePrice),
      });
    }

    if (validItems.length === 0) {
      showSaleValidationError(t('sales.validation.itemsRequired'));
      return;
    }

    for (const [prodId, requested] of requestedQtyByProduct.entries()) {
      const prod = productById.get(prodId)!;
      const available = Math.max(0, roundCurrency(Number(prod.quantity) || 0));
      if (requested > available) {
        showSaleValidationError(
          t('sales.validation.insufficientStock', {
            product: prod.name,
            requested: fmtNum(requested),
            available: fmtNum(available),
            unit: prod.unit || 'pcs',
          }),
        );
        return;
      }
    }

    const subtotal = safeSumMoney(validItems, (i) => i.lineTotal);
    const totalUnits = safeSumMoney(validItems, (i) => i.quantity);
    const rawDiscount = discountAmount === '' ? 0 : roundCurrency(Number(discountAmount));
    if (!Number.isFinite(rawDiscount) || rawDiscount < 0 || rawDiscount > subtotal) {
      showSaleValidationError(t('sales.validation.discountExceedsSubtotal'));
      return;
    }
    const totalAmount = Math.max(0, safeSubtractMoney(subtotal, rawDiscount));

    let resolvedPaid = totalAmount;
    const effectiveMethod: PaymentMethod =
      settlementMode === 'credit' ? 'credit' : paymentMethod === 'credit' ? 'cash' : paymentMethod;

    if (settlementMode === 'credit') {
      if (amountPaidInput === '') {
        resolvedPaid = 0;
      } else {
        const typedCreditDeposit = roundCurrency(Number(amountPaidInput));
        if (!Number.isFinite(typedCreditDeposit) || typedCreditDeposit < 0) {
          showSaleValidationError(t('sales.validation.invalidPaymentAmount'));
          return;
        }
        if (typedCreditDeposit > totalAmount) {
          showSaleValidationError(
            t('sales.validation.paidExceedsTotal', { total: fmtMoney(totalAmount) }),
          );
          return;
        }
        resolvedPaid = typedCreditDeposit;
      }
    } else if (settlementMode === 'partial') {
      const typedPaid = amountPaidInput === '' ? NaN : roundCurrency(Number(amountPaidInput));
      if (!Number.isFinite(typedPaid) || typedPaid <= 0 || typedPaid >= totalAmount) {
        showSaleValidationError(
          t('sales.partialPaidRequired', {
            total: fmtMoney(totalAmount),
            defaultValue: `Enter an amount paid greater than 0 and less than ${fmtMoney(totalAmount)} for partial payment, or select Credit Sale.`,
          }),
        );
        return;
      }
      resolvedPaid = typedPaid;
    }

    const expectedBalance = Math.max(0, safeSubtractMoney(totalAmount, resolvedPaid));
    const trimmedCustomer = customerName.trim();
    if (!trimmedCustomer && (settlementMode === 'credit' || settlementMode === 'partial' || expectedBalance > 0)) {
      showSaleValidationError(t('sales.validation.customerRequiredForCredit'));
      return;
    }

    if (settlementMode === 'credit' && (!trimmedDueDate || trimmedDueDate < trimmedSaleDate)) {
      showSaleValidationError(t('sales.dueDateRequiredValidation'));
      return;
    }

    if (subtotal > MAX_FINANCIAL_AMOUNT || totalAmount > MAX_FINANCIAL_AMOUNT) {
      showSaleValidationError('Sale amount exceeds supported transaction limit.');
      return;
    }

    const paymentStatus: 'paid' | 'partial' | 'unpaid' =
      expectedBalance === 0 ? 'paid' : resolvedPaid > 0 ? 'partial' : 'unpaid';

    setConfirmingSale({
      effectiveCustomerName: trimmedCustomer || t('sales.walkInCustomer'),
      customerPhone: customerPhone.trim() || undefined,
      saleDate: trimmedSaleDate,
      dueDate:
        expectedBalance > 0
          ? trimmedDueDate || trimmedSaleDate
          : trimmedDueDate || undefined,
      settlementMode,
      paymentMethod: effectiveMethod,
      notes: notes.trim() || undefined,
      items: validItems,
      distinctItems: validItems.length,
      totalUnits,
      subtotal,
      discountAmount: rawDiscount,
      totalAmount,
      amountPaid: resolvedPaid,
      balanceDue: expectedBalance,
      paymentStatus,
    });
  };

  const handleConfirmAndSaveSale = async () => {
    if (!confirmingSale || busy || isSubmittingSaleRef.current) return;
    setSaleError(null);
    const txId = saleClientTxIdRef.current || generateEntityId('txsale');
    saleClientTxIdRef.current = txId;
    isSubmittingSaleRef.current = true;
    setBusy(true);
    mutation.setSaving();
    try {
      const res = await recordSaleAtomic({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        actorName: profile?.displayName || user.displayName || user.email || 'Seller',
        customerName: confirmingSale.effectiveCustomerName,
        customerPhone: confirmingSale.customerPhone,
        items: confirmingSale.items.map(({ product, quantity, unitPrice }) => ({
          product,
          quantity,
          unitPrice,
        })),
        taxRate: 0,
        discountAmount: confirmingSale.discountAmount,
        amountPaid: confirmingSale.amountPaid,
        paymentMethod: confirmingSale.paymentMethod,
        currency: activeBusiness.currency,
        timezone: activeBusiness.timezone,
        saleDate: confirmingSale.saleDate,
        dueDate: confirmingSale.dueDate,
        notes: confirmingSale.notes,
        clientTxId: txId,
      });
      const invoiceLabel = res.invoiceNumber
        ? `${res.invoiceNumber} — ${confirmingSale.effectiveCustomerName} (${fmtMoney(confirmingSale.totalAmount)})`
        : `${confirmingSale.effectiveCustomerName} (${fmtMoney(confirmingSale.totalAmount)})`;
      if (res.mode === 'synced') {
        void emitNewSaleNotification({
          businessId: activeBusiness.id,
          businessName: activeBusiness.name,
          ownerId: activeBusiness.ownerId,
          saleId: res.entityId,
          invoiceNumber: res.invoiceNumber,
          customerName: confirmingSale.effectiveCustomerName,
          totalAmountFormatted: fmtMoney(confirmingSale.totalAmount),
          totalAmount: confirmingSale.totalAmount,
          currency: activeBusiness.currency,
          reportDate: confirmingSale.saleDate || todayBizDate,
          language,
          preferences: notificationPreferences,
        });
      }
      mutation.applyOutcome(
        res.mode,
        {
          saved: t('sales.savedConfirmed', {
            invoice: invoiceLabel,
          }),
          pending: t('sales.savedQueued'),
        },
        res.entityId,
      );
      const completedSnapshot: Sale = {
        id: res.entityId,
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        invoiceNumber: res.invoiceNumber || `INV-${res.entityId.slice(-6).toUpperCase()}`,
        receiptNumber: res.invoiceNumber || `RCP-${res.entityId.slice(-6).toUpperCase()}`,
        customerName: confirmingSale.effectiveCustomerName,
        customerPhone: confirmingSale.customerPhone,
        items: confirmingSale.items.map(({ product, quantity, unitPrice, lineTotal }) => ({
          productId: product.id,
          productName: product.name,
          sku: product.sku,
          unit: product.unit,
          quantity,
          unitPrice,
          costPrice: product.costPrice,
          lineTotal,
        })),
        subtotal: confirmingSale.subtotal,
        taxAmount: 0,
        discountAmount: confirmingSale.discountAmount,
        totalAmount: confirmingSale.totalAmount,
        totalCost: confirmingSale.items.reduce(
          (sum, { product, quantity }) => sum + (Number(product.costPrice) || 0) * quantity,
          0,
        ),
        amountPaid: confirmingSale.amountPaid,
        balanceDue: confirmingSale.balanceDue,
        paymentStatus: confirmingSale.paymentStatus,
        paymentMethod: confirmingSale.paymentMethod,
        currency: activeBusiness.currency,
        saleDate: confirmingSale.saleDate,
        dueDate: confirmingSale.dueDate,
        notes: confirmingSale.notes,
        createdBy: user.uid,
      };
      setJustCompletedSale(completedSnapshot);
      saleClientTxIdRef.current = '';
      if (saleDraftKey) {
        clearFormDraft(saleDraftKey);
      }
      resetSaleForm();
      setSaleModalOpen(false);
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, {
        allowCleanValidationMessage: true,
        language: i18n.language,
        operation: 'write',
      });
      setConfirmingSale(null);
      showSaleValidationError(msg);
      mutation.setFailed(msg);
    } finally {
      isSubmittingSaleRef.current = false;
      setBusy(false);
    }
  };

  const handleDebtPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentSale || busy) return;
    setDebtError(null);
    const amt = debtPaymentAmount === '' ? NaN : Number(debtPaymentAmount);
    if (!Number.isFinite(amt) || amt <= 0 || amt > paymentSale.balanceDue) {
      setDebtError(t('sales.validation.invalidPaymentAmount'));
      return;
    }
    const txId = debtClientTxIdRef.current || generateEntityId('txpay');
    debtClientTxIdRef.current = txId;
    setBusy(true);
    mutation.setSaving();
    try {
      const res = await recordDebtPaymentAtomic(paymentSale, amt, debtPaymentMethod, user.uid, txId);
      mutation.applyOutcome(
        res.mode,
        {
          saved: `${t('sales.recordPayment')}: ${paymentSale.invoiceNumber} — ${fmtMoney(amt, paymentSale.currency)}.`,
          pending: `${t('sales.recordPayment')}: ${paymentSale.invoiceNumber} — ${t('sales.savedQueued')}`,
        },
        res.entityId,
      );
      debtClientTxIdRef.current = '';
      setPaymentSale(null);
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, {
        allowCleanValidationMessage: true,
        language: i18n.language,
        operation: 'write',
      });
      setDebtError(msg);
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleExport = () => {
    downloadCsv(
      `${activeBusiness.name.replace(/\s+/g, '_')}_sales_${todayBizDate}.csv`,
      [
        t('sales.invoiceNo'),
        t('common.date'),
        t('sales.customerName'),
        t('sales.paymentStatus'),
        t('sales.paymentMethod'),
        t('onboarding.currency'),
        t('sales.subtotal'),
        t('sales.tax'),
        t('sales.discount'),
        t('sales.total'),
        t('sales.amountPaid'),
        t('sales.balanceDue'),
      ],
      filteredSales.map((s) => [
        s.invoiceNumber,
        s.saleDate,
        s.customerName,
        s.paymentStatus,
        s.paymentMethod,
        s.currency || activeBusiness.currency,
        s.subtotal,
        s.taxAmount,
        s.discountAmount,
        s.totalAmount,
        s.amountPaid,
        s.balanceDue,
      ]),
    );
  };

  const salesVisuals = useMemo(() => {
    const totalRev = safeSumMoney(filteredSales, (s) => s.totalAmount);
    const collected = safeSumMoney(filteredSales, (s) => s.amountPaid);
    const unpaidBal = safeSumMoney(filteredSales, (s) => s.balanceDue);
    let paidAmt = 0;
    let partialAmt = 0;
    let unpaidAmt = 0;
    const byDate = new Map<string, number>();

    for (const s of filteredSales) {
      if (s.paymentStatus === 'paid') paidAmt = safeAddMoney(paidAmt, s.totalAmount);
      else if (s.paymentStatus === 'partial') partialAmt = safeAddMoney(partialAmt, s.totalAmount);
      else unpaidAmt = safeAddMoney(unpaidAmt, s.totalAmount);

      const d = s.saleDate || '';
      if (d) byDate.set(d, safeAddMoney(byDate.get(d) || 0, s.totalAmount));
    }

    const sparkPoints = Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-7)
      .map(([date, value]) => ({
        label: date.slice(5),
        value,
      }));

    const statusBars = [
      { label: t('sales.paid'), value: paidAmt, displayValue: fmtMoney(paidAmt), hex: '#10B981' },
      { label: t('sales.partial'), value: partialAmt, displayValue: fmtMoney(partialAmt), hex: '#F59E0B' },
      { label: t('sales.unpaid'), value: unpaidAmt, displayValue: fmtMoney(unpaidAmt), hex: '#EF4444' },
    ].filter((item) => item.value > 0);

    return { totalRev, collected, unpaidBal, sparkPoints, statusBars };
  }, [filteredSales, fmtMoney, t]);

  return (
    <div className="space-y-6">
      <NexoraAiInsightStrip context="sales" />

      <ModuleHeader
        module="sales"
        icon={Receipt}
        title={t('sales.title')}
        subtitle={t('sales.subtitle')}
        actions={
          <>
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              {t('common.exportCsv')}
            </button>
            <button
              type="button"
              onClick={openNewSale}
              className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap transition-colors shadow-xs"
            >
              <Plus className="w-4 h-4" />
              {t('sales.newSale')}
            </button>
          </>
        }
      />

      <MutationFeedbackBanner status={mutation.status} onDismiss={mutation.reset} />

      {justCompletedSale && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/35 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>
                {t('whatsappBiz.receipt.readyTitle')} · {justCompletedSale.receiptNumber || justCompletedSale.invoiceNumber}
              </span>
            </div>
            <p className="text-xs text-emerald-800/85 dark:text-emerald-300/85 mt-0.5 whitespace-normal break-words font-mono-tabular">
              {justCompletedSale.customerName} · {fmtMoney(justCompletedSale.totalAmount, justCompletedSale.currency)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
              <button
                type="button"
                onClick={() => openWhatsAppForSale(justCompletedSale)}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold shadow-xs"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                {t('whatsappBiz.actions.sendViaWhatsApp')}
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                void downloadBrandedReceiptPdfFile({
                  sale: justCompletedSale,
                  business: activeBusiness,
                  paymentMethodLabel: t(`sales.methods.${justCompletedSale.paymentMethod}`),
                  language: i18n.language || 'en',
                })
              }
              className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-xs font-semibold text-emerald-900 dark:text-emerald-200 hover:bg-emerald-50"
            >
              <Download className="w-3.5 h-3.5" />
              {t('whatsappBiz.actions.downloadPdf')}
            </button>
            <button
              type="button"
              onClick={() => setInvoiceSale(justCompletedSale)}
              className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
            >
              <FileText className="w-3.5 h-3.5" />
              {t('sales.viewInvoice')}
            </button>
            <button
              type="button"
              onClick={() => setJustCompletedSale(null)}
              aria-label={t('common.close')}
              className="p-1.5 rounded-lg text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Live Business Sales Aggregation Cards (From Individual Saved Transactions) */}
      <section aria-label={t('salesSummary.periodOverviewTitle')} className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {t('salesSummary.periodOverviewTitle')} · {activeBusiness.name}
          </h2>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {t('salesSummary.recordedFromTransactions')}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
          <ModuleStatCard
            module="sales"
            label={t('salesSummary.todayTotal')}
            value={fmtMoney(salesAgg.todaySalesTotal)}
            isMoney
            icon={Receipt}
            subtext={`${t('salesSummary.transactionsShort')}: ${fmtNum(salesAgg.todayTransactionsCount)}`}
          />
          <ModuleStatCard
            module="sales"
            label={t('salesSummary.weekTotal')}
            value={fmtMoney(salesAgg.weekSalesTotal)}
            isMoney
            icon={Calendar}
            subtext={`${t('salesSummary.transactionsShort')}: ${fmtNum(salesAgg.weekTransactionsCount)}`}
          />
          <ModuleStatCard
            module="reports"
            label={t('salesSummary.monthTotal')}
            value={fmtMoney(salesAgg.monthSalesTotal)}
            isMoney
            icon={TrendingUp}
            subtext={`${t('salesSummary.transactionsShort')}: ${fmtNum(salesAgg.monthTransactionsCount)}`}
          />
          <ModuleStatCard
            module="dashboard"
            label={t('salesSummary.yearTotal')}
            value={fmtMoney(salesAgg.yearSalesTotal)}
            isMoney
            icon={TrendingUp}
            subtext={`${t('salesSummary.transactionsShort')}: ${fmtNum(salesAgg.yearTransactionsCount)}`}
          />
          <ModuleStatCard
            module="sales"
            label={t('salesSummary.transactionsLabel')}
            value={fmtNum(salesAgg.totalTransactionsCount)}
            icon={CheckCircle2}
            subtext={`${t('sales.amountPaid')}: ${fmtMoney(salesAgg.totalAmountCollected)}`}
            valueClassName="text-emerald-700 dark:text-emerald-400"
          />
          <ModuleStatCard
            module="tracking"
            label={t('salesSummary.outstandingPayments')}
            value={fmtMoney(salesAgg.totalOutstandingPayments)}
            isMoney
            icon={Wallet}
            valueClassName={
              salesAgg.totalOutstandingPayments > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-[#101B35] dark:text-white'
            }
            subtext={`${fmtNum(salesAgg.unpaidTransactionsCount)} ${t('salesSummary.transactionsShort')}`}
            onClick={() => navigate('/debts?type=customer')}
          />
        </div>
      </section>

      {/* Sales Matching Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ModuleSparkBars
          module="sales"
          title={t('sales.title')}
          totalLabel={fmtMoney(salesVisuals.totalRev)}
          points={salesVisuals.sparkPoints}
          emptyText={t('common.noData')}
        />
        <ModuleBarDistributionChart
          module="sales"
          title={t('sales.paymentStatus')}
          subtitle={`${fmtNum(filteredSales.length)} ${t('homeFeed.cards.invoicesCount')}`}
          items={salesVisuals.statusBars}
          emptyText={t('common.noData')}
        />
      </div>

      {/* Individual Sales History Heading */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div>
          <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
            {t('salesSummary.salesHistoryTitle')}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t('salesSummary.salesHistorySubtitle')}
          </p>
        </div>
        <span className="text-xs font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400">
          {fmtNum(filteredSales.length)} / {fmtNum(sales.length)} {t('salesSummary.transactionsShort')}
        </span>
      </div>

      {/* Filters */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('common.search')}
            className="w-full ps-9 pe-3 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <div className="inline-flex items-center p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-full overflow-x-auto">
            {(
              [
                { key: 'all', label: t('common.all') },
                { key: 'invoices', label: t('more.items.invoices') },
                { key: 'receipts', label: t('more.items.receipts') },
              ] as const
            ).map((v) => (
              <button
                key={v.key}
                type="button"
                onClick={() => selectViewMode(v.key)}
                className={`px-3 min-h-[36px] text-xs font-semibold rounded-lg whitespace-nowrap transition-colors ${
                  viewMode === v.key
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-slate-100'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-full overflow-x-auto">
            {(['all', 'paid', 'partial', 'unpaid'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`px-3 min-h-[36px] text-xs font-semibold rounded-lg whitespace-nowrap transition-colors ${
                  statusFilter === status
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-slate-100 border border-transparent'
                }`}
              >
                {status === 'all' ? t('common.all') : t(`sales.${status}`)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Sales Table */}
      {workspaceDataLoading ? (
        <TableSkeleton rows={6} />
      ) : filteredSales.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center">
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">{t('common.noData')}</p>
          <button
            type="button"
            onClick={openNewSale}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" />
            {t('sales.newSale')}
          </button>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {/* Mobile card list (prevents horizontal clipping on Android screens) */}
          <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
            {pagedSales.map((s) => (
              <div key={s.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono-tabular text-xs font-bold text-slate-900 dark:text-white">
                        {s.invoiceNumber}
                      </span>
                      {pendingRecordIds.has(s.id) && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                          {t('offline.pendingSyncBadge')}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {fmtDate(s.saleDate)} · {t(`sales.methods.${s.paymentMethod}`)}
                    </div>
                  </div>
                  <StatusBadge
                    tone={
                      s.paymentStatus === 'paid'
                        ? 'success'
                        : s.paymentStatus === 'partial'
                          ? 'warning'
                          : 'danger'
                    }
                  >
                    {t(`sales.${s.paymentStatus}`)}
                  </StatusBadge>
                </div>

                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-words">
                    {s.customerName}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                    {s.items.slice(0, 2).map((item) => `${item.productName} ×${fmtNum(item.quantity)}`).join(', ')}
                    {s.items.length > 2 ? ` +${s.items.length - 2}` : ''}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2.5">
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      {t('sales.total')}
                    </div>
                    <div className="text-sm font-mono-tabular font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {fmtMoney(s.totalAmount, s.currency)}
                    </div>
                  </div>
                  <div className="min-w-0 text-end">
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      {t('sales.balanceDue')}
                    </div>
                    <div
                      className={`text-sm font-mono-tabular font-bold whitespace-nowrap ${
                        s.balanceDue > 0
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {s.balanceDue > 0 ? fmtMoney(s.balanceDue, s.currency) : '—'}
                    </div>
                    {s.balanceDue > 0 && s.dueDate && (
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {t('sales.dueDate')}: {fmtDate(s.dueDate)}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {s.paymentStatus !== 'paid' && (
                    <button
                      type="button"
                      onClick={() => {
                        debtClientTxIdRef.current = generateEntityId('txpay');
                        setPaymentSale(s);
                        setDebtPaymentAmount(s.balanceDue);
                        setDebtPaymentMethod('cash');
                        setDebtError(null);
                      }}
                      className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 min-h-[40px] rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-900/60"
                    >
                      <CreditCard className="w-3.5 h-3.5 shrink-0" />
                      <span>{t('sales.recordPayment')}</span>
                    </button>
                  )}
                  {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
                    <button
                      type="button"
                      onClick={() => openWhatsAppForSale(s)}
                      className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 min-h-[40px] rounded-lg bg-[#079B87]/10 border border-[#079B87]/35 text-[#067264] dark:text-emerald-300 text-xs font-semibold hover:bg-[#079B87]/20"
                    >
                      <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>WhatsApp</span>
                      {s.receiptWhatsAppStatus && (
                        <span className="text-[10px] uppercase font-mono-tabular opacity-80">
                          · {s.receiptWhatsAppStatus}
                        </span>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setInvoiceSale(s)}
                    className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span>{t('sales.viewInvoice')}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-start py-3 px-4 font-medium">{t('sales.invoiceNo')}</th>
                  <th className="text-start py-3 px-4 font-medium">{t('common.date')}</th>
                  <th className="text-start py-3 px-4 font-medium">{t('sales.customerName')}</th>
                  <th className="text-start py-3 px-4 font-medium">{t('sales.paymentStatus')}</th>
                  <th className="text-end py-3 px-4 font-medium">{t('sales.total')}</th>
                  <th className="text-end py-3 px-4 font-medium">{t('sales.balanceDue')}</th>
                  <th className="text-end py-3 px-4 font-medium">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {pagedSales.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono-tabular font-medium">
                      <div className="flex items-center gap-2">
                        <span>{s.invoiceNumber}</span>
                        {pendingRecordIds.has(s.id) && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                            {t('offline.pendingSyncBadge')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-500 dark:text-slate-400">
                      {fmtDate(s.saleDate)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium">{s.customerName}</div>
                      <div className="text-xs text-slate-500">
                        {s.items.slice(0, 2).map((item) => `${item.productName} ×${fmtNum(item.quantity)}`).join(', ')}
                        {s.items.length > 2 ? ` +${s.items.length - 2}` : ''} · {t(`sales.methods.${s.paymentMethod}`)}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge
                        tone={
                          s.paymentStatus === 'paid'
                            ? 'success'
                            : s.paymentStatus === 'partial'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {t(`sales.${s.paymentStatus}`)}
                      </StatusBadge>
                    </td>
                    <td className="py-3 px-4 text-end font-mono-tabular font-medium">
                      {fmtMoney(s.totalAmount, s.currency)}
                    </td>
                    <td className="py-3 px-4 text-end font-mono-tabular">
                      {s.balanceDue > 0 ? (
                        <div>
                          <span className="text-amber-700 dark:text-amber-400 font-medium">
                            {fmtMoney(s.balanceDue, s.currency)}
                          </span>
                          {s.dueDate && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {t('sales.dueDate')}: {fmtDate(s.dueDate)}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-end">
                      <div className="inline-flex items-center gap-1.5">
                        {s.paymentStatus !== 'paid' && (
                          <button
                            type="button"
                            onClick={() => {
                              debtClientTxIdRef.current = generateEntityId('txpay');
                              setPaymentSale(s);
                              setDebtPaymentAmount(s.balanceDue);
                              setDebtPaymentMethod('cash');
                              setDebtError(null);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-900/60"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            {t('sales.recordPayment')}
                          </button>
                        )}
                        {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
                          <button
                            type="button"
                            onClick={() => openWhatsAppForSale(s)}
                            title={t('whatsappBiz.actions.sendViaWhatsApp')}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors ${
                              s.receiptWhatsAppStatus === 'failed'
                                ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                                : s.receiptWhatsAppStatus
                                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                                  : 'border-[#079B87]/35 bg-[#079B87]/10 text-[#067264] dark:text-emerald-300 hover:bg-[#079B87]/20'
                            }`}
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>{s.receiptWhatsAppStatus ? s.receiptWhatsAppStatus.toUpperCase() : 'WA'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setInvoiceSale(s)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          {t('sales.viewInvoice')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalSalesPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-mono-tabular">
                {t('common.pageOf', { page: safeSalesPage, total: totalSalesPages })} · {fmtNum(filteredSales.length)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safeSalesPage <= 1}
                  onClick={() => setSalesPage((p) => Math.max(1, p - 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.previousPage')}
                </button>
                <button
                  type="button"
                  disabled={safeSalesPage >= totalSalesPages}
                  onClick={() => setSalesPage((p) => Math.min(totalSalesPages, p + 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.nextPage')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* New Sale Modal */}
      {saleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-slate-950/60 p-2 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-3xl max-h-[94dvh] overflow-y-auto overflow-x-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 sm:p-6 shadow-xl my-2 sm:my-6">
            <div className="flex items-start justify-between gap-2 mb-4">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <ShoppingCart className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <h2 className="text-base sm:text-lg font-display font-semibold leading-tight">
                  {confirmingSale
                    ? t('sales.confirmSummaryTitle', { defaultValue: 'Confirm Sale Summary' })
                    : t('sales.newSale')}
                </h2>
                {!confirmingSale && draftTotals.distinctItems > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 text-xs font-mono-tabular font-semibold whitespace-nowrap">
                    {fmtNum(draftTotals.distinctItems)} · {fmtNum(draftTotals.totalUnits)} {t('sales.unitsShort')}
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirmingSale(null);
                  setSaleModalOpen(false);
                }}
                aria-label={t('common.close')}
                className="w-10 h-10 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center shrink-0 disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {saleError && (
              <div
                ref={saleErrorRef}
                role="alert"
                className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-medium text-red-700 dark:text-red-300 break-words"
              >
                {saleError}
              </div>
            )}

            {activeProducts.length === 0 ? (
              <div className="p-6 text-center space-y-3">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {t('common.noData')} · {t('nav.inventory')}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSaleModalOpen(false);
                    navigate('/inventory');
                  }}
                  className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold"
                >
                  {t('nav.inventory')}
                </button>
              </div>
            ) : confirmingSale ? (
              /* Pre-Confirmation Sales Summary Step */
              <div className="space-y-4">
                <div className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-900 dark:text-emerald-200">
                  <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    {t('sales.confirmSummaryHint', {
                      defaultValue: 'Review every product, quantity, price, and payment detail before saving.',
                    })}
                  </span>
                </div>

                {/* Customer & Dates Summary */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs">
                  <div className="min-w-0">
                    <div className="text-slate-500 dark:text-slate-400">{t('sales.customerName')}</div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white break-words mt-0.5">
                      {confirmingSale.effectiveCustomerName}
                    </div>
                    {confirmingSale.customerPhone && (
                      <div className="text-slate-500 dark:text-slate-400 font-mono-tabular mt-0.5">
                        {confirmingSale.customerPhone}
                      </div>
                    )}
                  </div>
                  <div className="sm:text-end space-y-1">
                    <div>
                      <span className="text-slate-500 dark:text-slate-400">{t('common.date')}: </span>
                      <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                        {fmtDate(confirmingSale.saleDate)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400">{t('sales.paymentMethod')}: </span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {confirmingSale.settlementMode === 'credit'
                          ? t('sales.paymentModeCreditLabel')
                          : `${
                              confirmingSale.settlementMode === 'partial'
                                ? t('sales.partial')
                                : t('sales.fullPaymentLabel')
                            } · ${t(`sales.methods.${confirmingSale.paymentMethod}`)}`}
                      </span>
                    </div>
                    {confirmingSale.dueDate && confirmingSale.balanceDue > 0 && (
                      <div className="text-amber-700 dark:text-amber-400 font-semibold">
                        {t('sales.dueDate')}: {fmtDate(confirmingSale.dueDate)}
                      </div>
                    )}
                  </div>
                </div>

                {/* Itemized Summary List (mobile-safe, zero clipped prices) */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <span>
                      {t('sales.lineItems')} ({fmtNum(confirmingSale.distinctItems)})
                    </span>
                    <span className="font-mono-tabular whitespace-nowrap">
                      {fmtNum(confirmingSale.totalUnits)} {t('sales.unitsShort')}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-60 overflow-y-auto">
                    {confirmingSale.items.map((item, idx) => (
                      <div
                        key={`${item.product.id}-${idx}`}
                        className="px-3.5 py-3 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white break-words">
                            {idx + 1}. {item.product.name}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5">
                            {fmtNum(item.quantity)} {item.product.unit} × {fmtMoney(item.unitPrice)}
                          </div>
                        </div>
                        <div className="text-xs sm:text-sm font-mono-tabular font-bold text-slate-900 dark:text-white whitespace-nowrap shrink-0 text-end">
                          {fmtMoney(item.lineTotal)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Totals & Debt Notice */}
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 p-4 space-y-2 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
                    <span>{t('sales.subtotal')}</span>
                    <span className="font-mono-tabular font-medium whitespace-nowrap">
                      {fmtMoney(confirmingSale.subtotal)}
                    </span>
                  </div>
                  {confirmingSale.discountAmount > 0 && (
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
                      <span>{t('sales.discount')}</span>
                      <span className="font-mono-tabular font-medium whitespace-nowrap">
                        -{fmtMoney(confirmingSale.discountAmount)}
                      </span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pt-2 border-t border-slate-200 dark:border-slate-700">
                    <span className="font-bold text-slate-900 dark:text-white">
                      {t('sales.finalTotalLabel', { defaultValue: 'Final Total Payable' })}
                    </span>
                    <span className="text-lg font-mono-tabular font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {fmtMoney(confirmingSale.totalAmount)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-emerald-700 dark:text-emerald-400">
                    <span className="font-medium">{t('sales.amountPaid')}</span>
                    <span className="font-mono-tabular font-bold whitespace-nowrap">
                      {fmtMoney(confirmingSale.amountPaid)}
                    </span>
                  </div>
                  {confirmingSale.balanceDue > 0 && (
                    <>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-amber-700 dark:text-amber-400 font-bold">
                        <span>
                          {confirmingSale.settlementMode === 'credit'
                            ? t('sales.creditBalanceLabel')
                            : t('sales.partialRemainingBalance', { defaultValue: 'Remaining Balance (Debt)' })}
                        </span>
                        <span className="font-mono-tabular whitespace-nowrap">
                          {fmtMoney(confirmingSale.balanceDue)}
                        </span>
                      </div>
                      <p className="text-[11px] text-amber-800 dark:text-amber-300 pt-1">
                        {t('sales.debtLinkNotice', {
                          defaultValue: 'The remaining balance will be automatically saved in Customer Debts.',
                        })}
                      </p>
                    </>
                  )}
                </div>

                {confirmingSale.notes && (
                  <div className="text-xs text-slate-600 dark:text-slate-300 px-1 break-words">
                    <strong>{t('common.notes')}:</strong> {confirmingSale.notes}
                  </div>
                )}

                <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmingSale(null)}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    {t('sales.backToEdit', { defaultValue: 'Back to Edit' })}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleConfirmAndSaveSale()}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-xs disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {busy
                      ? t('sales.saving')
                      : t('sales.confirmAndSave', { defaultValue: 'Confirm & Save Sale' })}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleReviewSale} noValidate className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="min-w-0">
                    <label className="block text-xs font-medium mb-1">
                      {settlementMode === 'credit' ? t('sales.creditCustomerLabel') : t('sales.customerName')}
                      {(settlementMode === 'credit' || settlementMode === 'partial') && (
                        <span className="text-red-500 ms-1">*</span>
                      )}
                    </label>
                    <input
                      type="text"
                      list="sales-customers-list"
                      placeholder={t('sales.customerPlaceholder')}
                      value={customerName}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCustomerName(val);
                        const match = customers.find((c) => c.name === val);
                        if (match?.phone && !customerPhone) {
                          setCustomerPhone(match.phone);
                        }
                      }}
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                    />
                    <datalist id="sales-customers-list">
                      {customers.map((c) => (
                        <option key={c.id} value={c.name} />
                      ))}
                    </datalist>
                  </div>
                  <div className="min-w-0">
                    <label className="block text-xs font-medium mb-1">
                      {t('sales.customerPhone')} ({t('common.optional')})
                    </label>
                    <input
                      type="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-xs font-medium mb-1">{t('common.date')}</label>
                    <input
                      type="date"
                      value={saleDate}
                      onChange={(e) => setSaleDate(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
                    />
                  </div>
                </div>

                {/* Shopping Cart: Search & Quick-Add from Inventory (Selling Price only — never Buying Price) */}
                <div className="space-y-3">
                  <div className="space-y-2.5 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                        <Search className="w-3.5 h-3.5 shrink-0" />
                        {t('sales.searchAddProducts')}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {fmtNum(activeProducts.length)} {t('sales.inStockLabel')}
                      </span>
                    </div>
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={productSearch}
                        onChange={(e) => setProductSearch(e.target.value)}
                        placeholder={t('sales.searchProductsPlaceholder')}
                        className="w-full ps-9 pe-11 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                      {productSearch && (
                        <button
                          type="button"
                          onClick={() => setProductSearch('')}
                          aria-label={t('common.close')}
                          className="absolute end-1 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto pe-0.5">
                      {matchingCatalogProducts.length === 0 ? (
                        <div className="col-span-full py-4 text-center text-xs text-slate-500">
                          {t('sales.noMatchingProducts')}
                        </div>
                      ) : (
                        matchingCatalogProducts.map((prod) => {
                          const inCartQty = cartQtyByProductId.get(prod.id) ?? 0;
                          const prodAvailable = Math.max(0, roundCurrency(Number(prod.quantity) || 0));
                          const atMax = inCartQty >= prodAvailable;
                          return (
                            <button
                              key={prod.id}
                              type="button"
                              disabled={atMax}
                              onClick={() => addProductToCart(prod)}
                              className={`w-full min-h-[64px] text-start p-3 rounded-lg border transition-colors flex items-center justify-between gap-2.5 ${
                                inCartQty > 0
                                  ? 'border-emerald-500 bg-white dark:bg-slate-900 shadow-xs'
                                  : 'border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/80 hover:border-emerald-400'
                              } disabled:opacity-50 disabled:cursor-not-allowed`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 leading-snug">
                                  {prod.name}
                                </div>
                                <div className="text-xs font-mono-tabular text-emerald-700 dark:text-emerald-400 font-bold mt-1 whitespace-nowrap">
                                  {fmtMoney(prod.sellingPrice)}
                                </div>
                                <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                  {prod.sku ? `${prod.sku} · ` : ''}
                                  {fmtNum(prodAvailable)} {prod.unit}
                                </div>
                              </div>
                              <span
                                className={`shrink-0 inline-flex items-center justify-center min-w-[36px] h-9 px-2 rounded-lg text-xs font-bold ${
                                  inCartQty > 0
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-slate-100 dark:bg-slate-800 text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                {inCartQty > 0 ? fmtNum(inCartQty) : <Plus className="w-4 h-4" />}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Active Cart Items */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <ShoppingCart className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      {t('sales.cartTitle')} ({fmtNum(lines.length)})
                    </span>
                    {lines.length > 0 && (
                      confirmClearCart ? (
                        <div className="inline-flex items-center gap-2 text-xs">
                          <span className="text-slate-600 dark:text-slate-300 font-medium">
                            {t('sales.confirmClearCart', { defaultValue: 'Clear all items?' })}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setLines([]);
                              setConfirmClearCart(false);
                            }}
                            className="px-2.5 min-h-[36px] rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700"
                          >
                            {t('common.delete')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClearCart(false)}
                            className="px-2.5 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 font-medium"
                          >
                            {t('common.cancel')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmClearCart(true)}
                          className="min-h-[36px] px-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline"
                        >
                          {t('sales.clearCart')}
                        </button>
                      )
                    )}
                  </div>

                  {lines.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 py-6 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
                      {t('sales.emptyCartHint')}
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-96 overflow-y-auto pe-0.5">
                      {lines.map((line, idx) => {
                        const prod = productById.get(line.productId);
                        const prodAvailable = prod ? Math.max(0, roundCurrency(Number(prod.quantity) || 0)) : 0;
                        const prodRequestedTotal = cartQtyByProductId.get(line.productId) ?? 0;
                        const exceedsStock = Boolean(prod && prodRequestedTotal > prodAvailable);
                        const currentLineQty = Math.max(0, Number(line.quantity) || 0);
                        const minLineQty = prodAvailable < 1 ? 0.01 : 1;
                        const effectiveUnitPrice = canEditSellingPrice
                          ? Number(line.unitPrice) || 0
                          : prod
                            ? Number(prod.sellingPrice) || 0
                            : Number(line.unitPrice) || 0;
                        const itemTotal = safeMultiplyMoney(currentLineQty, effectiveUnitPrice);
                        return (
                          <div
                            key={`${line.productId}-${idx}`}
                            className={`p-3 rounded-xl border space-y-3 ${
                              exceedsStock
                                ? 'border-rose-400 dark:border-rose-700 bg-rose-50/40 dark:bg-rose-950/20'
                                : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30'
                            }`}
                          >
                            {/* Top row: full name + stock + 40px delete button */}
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 break-words leading-snug">
                                  {idx + 1}. {prod?.name || '—'}
                                </div>
                                {prod && (
                                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5">
                                    <span>{prod.sku || '—'}</span>
                                    <span className={exceedsStock ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-emerald-700 dark:text-emerald-400'}>
                                      {t('sales.availableStockLabel')}: {fmtNum(prodAvailable)} {prod.unit}
                                    </span>
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                                className="w-10 h-10 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center shrink-0"
                                aria-label={t('common.delete')}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>

                            {/* Controls row: spacious stacked/2-col layout so inputs NEVER compress on Android */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="min-w-0">
                                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                  {t('sales.qty')}
                                </label>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={currentLineQty <= minLineQty}
                                    onClick={() => stepLineQuantity(idx, -1)}
                                    className="w-11 h-11 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 shrink-0"
                                    aria-label="Decrease quantity"
                                  >
                                    <Minus className="w-4 h-4" />
                                  </button>
                                  <div className="flex-1 min-w-[64px]">
                                    <CurrencyInput
                                      allowDecimals
                                      allowZero={false}
                                      hasError={exceedsStock}
                                      maxAmount={MAX_FINANCIAL_AMOUNT}
                                      value={line.quantity}
                                      onValueChange={(val) =>
                                        setLines((prev) =>
                                          prev.map((l, i) => (i === idx ? { ...l, quantity: val } : l)),
                                        )
                                      }
                                      className="!min-h-[42px] !text-sm !text-center"
                                      placeholder={t('sales.qty')}
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => stepLineQuantity(idx, 1)}
                                    disabled={prodRequestedTotal >= prodAvailable}
                                    className="w-11 h-11 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 shrink-0"
                                    aria-label="Increase quantity"
                                  >
                                    <Plus className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>

                              <div className="min-w-0">
                                <label className="flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                                  <span>{t('sales.sellingPriceLabel')}</span>
                                  {!canEditSellingPrice && (
                                    <Lock
                                      className="w-3 h-3 text-slate-400 shrink-0"
                                      aria-label={t('sales.priceLockedHint', {
                                        defaultValue: 'Selling price locked (owner, manager, or finance only)',
                                      })}
                                    />
                                  )}
                                </label>
                                {canEditSellingPrice ? (
                                  <CurrencyInput
                                    allowDecimals
                                    allowZero
                                    currencyPrefix={activeBusiness.currency}
                                    value={line.unitPrice}
                                    onValueChange={(val) =>
                                      setLines((prev) =>
                                        prev.map((l, i) => (i === idx ? { ...l, unitPrice: val } : l)),
                                      )
                                    }
                                    className="!min-h-[42px] !text-sm"
                                    placeholder={t('sales.sellingPriceLabel')}
                                  />
                                ) : (
                                  <div
                                    title={t('sales.priceLockedHint', {
                                      defaultValue: 'Selling price locked (owner, manager, or finance only)',
                                    })}
                                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/60 flex items-center justify-between gap-2 text-sm font-mono-tabular font-semibold text-slate-700 dark:text-slate-200"
                                  >
                                    <span className="whitespace-nowrap">{fmtMoney(effectiveUnitPrice)}</span>
                                    <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Dedicated line subtotal strip — never clips prices on narrow mobile screens */}
                            <div className="flex flex-wrap items-baseline justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-700/80">
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                                {fmtNum(currentLineQty)} {prod?.unit || ''} × {fmtMoney(effectiveUnitPrice)}
                              </span>
                              <div className="flex items-baseline gap-1.5 shrink-0 ms-auto">
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {t('sales.lineTotal')}:
                                </span>
                                <span className="text-sm font-mono-tabular font-bold text-slate-900 dark:text-white whitespace-nowrap">
                                  {fmtMoney(itemTotal)}
                                </span>
                              </div>
                            </div>

                            {exceedsStock && prod && (
                              <p className="text-[11px] font-medium text-red-600 dark:text-red-400">
                                {t('sales.validation.insufficientStock', {
                                  product: prod.name,
                                  requested: fmtNum(prodRequestedTotal),
                                  available: fmtNum(prodAvailable),
                                  unit: prod.unit || 'pcs',
                                })}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Explicit 3-Mode Payment Selector: Full / Partial / Credit */}
                <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">
                      {t('sales.paymentModeLabel')}
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => selectSettlementMode('full')}
                        className={`min-h-[56px] p-3 rounded-xl border text-start transition-colors ${
                          settlementMode === 'full'
                            ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-500 text-emerald-900 dark:text-emerald-200'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <div className="text-xs font-bold">{t('sales.fullPaymentLabel')}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {t('sales.paymentModeCashHint')}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => selectSettlementMode('partial')}
                        className={`min-h-[56px] p-3 rounded-xl border text-start transition-colors ${
                          settlementMode === 'partial'
                            ? 'bg-amber-50/80 dark:bg-amber-950/40 border-amber-500 text-amber-900 dark:text-amber-200'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <div className="text-xs font-bold">{t('sales.partial')}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {t('sales.partialPaymentHint')}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => selectSettlementMode('credit')}
                        className={`min-h-[56px] p-3 rounded-xl border text-start transition-colors ${
                          settlementMode === 'credit'
                            ? 'bg-orange-50/80 dark:bg-orange-950/40 border-orange-500 text-orange-900 dark:text-orange-200'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <div className="text-xs font-bold">{t('sales.paymentModeCreditLabel')}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {t('sales.paymentModeCreditHint')}
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* Balanced 2-column payment inputs so currency prefixes never clip on mobile */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {settlementMode !== 'credit' && (
                      <div className="min-w-0">
                        <label className="block text-xs font-medium mb-1">
                          {t('sales.paymentMethod')}
                        </label>
                        <select
                          value={paymentMethod === 'credit' ? 'cash' : paymentMethod}
                          onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                          className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                        >
                          <option value="cash">{t('sales.methods.cash')}</option>
                          <option value="mobile_money">{t('sales.methods.mobile_money')}</option>
                          <option value="bank_transfer">{t('sales.methods.bank_transfer')}</option>
                          <option value="card">{t('sales.methods.card')}</option>
                        </select>
                      </div>
                    )}

                    <div className="min-w-0">
                      <label className="block text-xs font-medium mb-1">{t('sales.discount')}</label>
                      <CurrencyInput
                        allowDecimals
                        allowZero
                        currencyPrefix={activeBusiness.currency}
                        value={discountAmount}
                        onValueChange={setDiscountAmount}
                      />
                    </div>

                    {settlementMode !== 'full' && (
                      <div className="min-w-0">
                        <label className="block text-xs font-medium mb-1">
                          {settlementMode === 'credit'
                            ? t('sales.initialDepositLabel')
                            : t('sales.amountPaid')}
                          {settlementMode === 'partial' && (
                            <span className="text-red-500 ms-1">*</span>
                          )}
                        </label>
                        {(() => {
                          const isPaidOverTotal =
                            amountPaidInput !== '' && roundCurrency(Number(amountPaidInput)) > draftTotals.total;
                          return (
                            <div className="space-y-1">
                              <CurrencyInput
                                allowDecimals
                                allowZero
                                hasError={isPaidOverTotal}
                                currencyPrefix={activeBusiness.currency}
                                maxAmount={MAX_FINANCIAL_AMOUNT}
                                value={amountPaidInput}
                                onValueChange={setAmountPaidInput}
                                placeholder="0"
                              />
                              {isPaidOverTotal && (
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-red-600 dark:text-red-400">
                                  <span>
                                    {t('sales.validation.paidExceedsTotal', {
                                      total: fmtMoney(draftTotals.total),
                                    })}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAmountPaidInput(settlementMode === 'credit' ? 0 : '')
                                    }
                                    className="font-semibold underline shrink-0"
                                  >
                                    {t('sales.useFullTotal')}
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    {settlementMode !== 'full' && (
                      <div className="min-w-0">
                        <label className="block text-xs font-medium mb-1">
                          {settlementMode === 'credit' ? (
                            <>
                              {t('sales.creditDueDateLabel')} <span className="text-red-500">*</span>
                            </>
                          ) : (
                            `${t('sales.dueDate')} (${t('common.optional')})`
                          )}
                        </label>
                        <input
                          type="date"
                          value={dueDate}
                          min={saleDate}
                          onChange={(e) => setDueDate(e.target.value)}
                          className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
                        />
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('common.notes')} ({t('common.optional')})
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    placeholder={t('sales.notesPlaceholder')}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                  />
                </div>

                {/* Clean structured totals box — Final Total NEVER cut off on Android */}
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 space-y-2 text-xs sm:text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 pb-1.5 border-b border-slate-200/80 dark:border-slate-700/80">
                    <span>
                      {t('sales.itemsCountLabel')}: <strong className="text-slate-900 dark:text-slate-100">{fmtNum(draftTotals.distinctItems)}</strong>
                    </span>
                    <span>
                      {t('sales.totalUnitsLabel')}: <strong className="text-slate-900 dark:text-slate-100">{fmtNum(draftTotals.totalUnits)}</strong>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
                    <span>{t('sales.subtotal')}</span>
                    <span className="font-mono-tabular font-medium whitespace-nowrap">
                      {fmtMoney(draftTotals.subtotal)}
                    </span>
                  </div>
                  {draftTotals.discount > 0 && (
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
                      <span>{t('sales.discount')}</span>
                      <span className="font-mono-tabular font-medium whitespace-nowrap">
                        -{fmtMoney(draftTotals.discount)}
                      </span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pt-2 border-t border-slate-200 dark:border-slate-700">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      {t('sales.finalTotalLabel', { defaultValue: 'Final Total Payable' })}
                    </span>
                    <span className="text-base sm:text-lg font-mono-tabular font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {fmtMoney(draftTotals.total)}
                    </span>
                  </div>
                  {settlementMode !== 'full' && (
                    <>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-emerald-700 dark:text-emerald-400">
                        <span>{t('sales.amountPaid')}</span>
                        <span className="font-mono-tabular font-semibold whitespace-nowrap">
                          {fmtMoney(draftTotals.previewPaid)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-amber-700 dark:text-amber-400 font-bold">
                        <span>
                          {settlementMode === 'credit'
                            ? t('sales.creditBalanceLabel')
                            : t('sales.partialRemainingBalance', { defaultValue: 'Remaining Balance (Debt)' })}
                        </span>
                        <span className="font-mono-tabular whitespace-nowrap">
                          {fmtMoney(draftTotals.previewBalance)}
                        </span>
                      </div>
                      <p className="text-[11px] text-amber-800 dark:text-amber-300">
                        {t('sales.debtLinkNotice', {
                          defaultValue: 'The remaining balance will be automatically saved in Customer Debts.',
                        })}
                      </p>
                    </>
                  )}
                </div>

                <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setSaleModalOpen(false)}
                    className="w-full sm:w-auto px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium disabled:opacity-50"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full sm:w-auto px-5 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-50 shadow-xs"
                  >
                    {t('sales.reviewSale', { defaultValue: 'Review & Confirm Sale' })}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Debt Payment Modal */}
      {paymentSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 shadow-xl my-4">
            <div className="flex items-start justify-between gap-2 mb-1">
              <h2 className="text-base font-display font-semibold break-words min-w-0">
                {t('sales.recordPayment')} · {paymentSale.invoiceNumber}
              </h2>
              <button
                type="button"
                onClick={() => setPaymentSale(null)}
                aria-label={t('common.close')}
                className="w-10 h-10 -me-1.5 -mt-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500 mb-4 break-words">
              {paymentSale.customerName} · {t('sales.balanceDue')}:{' '}
              <span className="font-mono-tabular font-semibold whitespace-nowrap">
                {fmtMoney(paymentSale.balanceDue, paymentSale.currency)}
              </span>
            </p>
            {debtError && (
              <div className="mb-3 p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
                {debtError}
              </div>
            )}
            <form onSubmit={handleDebtPayment} className="space-y-4">
              <div>
                <label className="block text-xs font-medium mb-1">{t('sales.paymentAmount')}</label>
                <CurrencyInput
                  allowDecimals
                  allowZero={false}
                  currencyPrefix={paymentSale.currency || activeBusiness.currency}
                  maxAmount={paymentSale.balanceDue}
                  value={debtPaymentAmount}
                  onValueChange={setDebtPaymentAmount}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{t('sales.paymentMethod')}</label>
                <select
                  value={debtPaymentMethod}
                  onChange={(e) => setDebtPaymentMethod(e.target.value as PaymentMethod)}
                  className="w-full min-h-[48px] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                >
                  <option value="cash">{t('sales.methods.cash')}</option>
                  <option value="mobile_money">{t('sales.methods.mobile_money')}</option>
                  <option value="bank_transfer">{t('sales.methods.bank_transfer')}</option>
                  <option value="card">{t('sales.methods.card')}</option>
                </select>
              </div>
              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPaymentSale(null)}
                  className="w-full sm:w-auto px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full sm:w-auto px-5 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-50"
                >
                  {busy ? '...' : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <InvoiceModal
        sale={invoiceSale}
        business={activeBusiness}
        onClose={() => setInvoiceSale(null)}
      />

      <WhatsAppDispatchModal
        open={Boolean(waReceiptSale && waModalConfig)}
        config={waModalConfig}
        onClose={() => setWaReceiptSale(null)}
        onResult={(res) => {
          if (waReceiptSale && (res.sent || res.status === 'failed')) {
            const receiptNo = waReceiptSale.receiptNumber || waReceiptSale.invoiceNumber;
            const status =
              res.status === 'delivered' || res.status === 'read' || res.status === 'failed'
                ? res.status
                : res.sent
                  ? 'sent'
                  : 'failed';
            void updateSaleWhatsAppReceiptStatus({
              saleId: waReceiptSale.id,
              businessId: activeBusiness.id,
              receiptNumber: receiptNo,
              status,
              sentAtIso: new Date().toISOString(),
            });
            setJustCompletedSale((prev) =>
              prev && prev.id === waReceiptSale.id ? { ...prev, receiptWhatsAppStatus: status } : prev,
            );
          }
        }}
      />
    </div>
  );
}
