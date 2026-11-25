import type {
  Customer,
  Expense,
  ExpenseCategory,
  ExpensePaymentMethod,
  PaymentMethod,
  Product,
  Purchase,
  Sale,
} from '../src/types/domain.js';

export type SmartScanMode = 'auto' | 'document' | 'product_list' | 'receipt' | 'invoice';

export type SmartScanDocumentType =
  | 'product_list'
  | 'purchase_invoice'
  | 'sales_receipt'
  | 'expense_receipt'
  | 'customer_document'
  | 'unknown';

export type SmartScanTargetForm = 'inventory' | 'purchase' | 'sale' | 'expense' | 'customer';

export type ScanConfidence = 'high' | 'medium' | 'low';

export type DuplicateMatchType = 'none' | 'exact_sku' | 'exact_name' | 'fuzzy_name';
export type DuplicateAction = 'restock' | 'create_new' | 'skip';

export interface SmartScanItem {
  id: string;
  name: string;
  sku: string;
  quantity: number | null;
  unitPrice: number | null;
  costPrice: number | null;
  sellingPrice: number | null;
  lineTotal: number | null;
  category: string;
  unit: string;
  confidence: ScanConfidence;
  uncertainFields: string[];
  missingFields: string[];
  selected: boolean;
  // Duplicate & catalog matching metadata
  matchedProductId?: string;
  matchedProductName?: string;
  matchedProductStock?: number;
  matchType: DuplicateMatchType;
  duplicateAction: DuplicateAction;
}

export interface SmartScanCustomerMatch {
  matchedCustomerId?: string;
  matchedCustomerName?: string;
  matchReason?: 'phone' | 'email' | 'name' | 'none';
}

export interface SmartScanExtractionResult {
  scanId: string;
  blurryOrUnreadable: boolean;
  unreadableReason?: string;
  detectedLanguage: 'sw' | 'en' | 'mixed' | 'unknown';
  detectedDocumentType: SmartScanDocumentType;
  recommendedTargetForm: SmartScanTargetForm;
  overallConfidence: ScanConfidence;
  documentNumber: string;
  documentDate: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  customerLocation: string;
  supplierName: string;
  supplierPhone: string;
  vendorName: string;
  expenseTitle: string;
  expenseCategory: ExpenseCategory;
  paymentMethod: PaymentMethod;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  currency: string;
  subtotal: number | null;
  taxAmount: number | null;
  discountAmount: number | null;
  grandTotal: number | null;
  computedSubtotal: number;
  computedGrandTotal: number;
  totalDiscrepancyAmount: number;
  notes: string;
  items: SmartScanItem[];
  uncertainFields: string[];
  missingFields: string[];
  warnings: string[];
  model: string;
}

const VALID_EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'inventory_purchase',
  'rent',
  'utilities',
  'payroll',
  'transport',
  'marketing',
  'equipment',
  'taxes_fees',
  'other',
];

const VALID_PAYMENT_METHODS: PaymentMethod[] = [
  'cash',
  'mobile_money',
  'bank_transfer',
  'card',
  'credit',
];

export function roundScanMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function sanitizeScanNumber(raw: unknown, allowZero = true): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string'
        ? Number(raw.replace(/[,\s]/g, '').replace(/[^\d.-]/g, ''))
        : NaN;
  if (!Number.isFinite(num)) return null;
  if (allowZero ? num < 0 : num <= 0) return null;
  if (num > 1_000_000_000) return null;
  return roundScanMoney(num);
}

export function sanitizeScanString(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  return String(raw)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function normalizeConfidence(raw: unknown): ScanConfidence {
  if (raw === 'high' || raw === 'medium' || raw === 'low') return raw;
  return 'medium';
}

export function normalizeDocumentDate(raw: unknown): string {
  const clean = sanitizeScanString(raw, 32);
  if (!clean) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const ddmmyyyy = clean.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (ddmmyyyy) {
    const day = ddmmyyyy[1].padStart(2, '0');
    const month = ddmmyyyy[2].padStart(2, '0');
    const year = ddmmyyyy[3].length === 2 ? `20${ddmmyyyy[3]}` : ddmmyyyy[3];
    const mNum = Number(month);
    const dNum = Number(day);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `${year}-${month}-${day}`;
    }
  }
  const parsed = Date.parse(clean);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return '';
}

export function normalizeExpenseCategory(raw: unknown, hintText = ''): ExpenseCategory {
  const s = sanitizeScanString(raw, 64).toLowerCase();
  if ((VALID_EXPENSE_CATEGORIES as string[]).includes(s)) {
    return s as ExpenseCategory;
  }
  const combined = `${s} ${hintText.toLowerCase()}`;
  if (/rent|kodi ya pango|pango|lease/.test(combined)) return 'rent';
  if (/electric|luku|water|maji|umeme|internet|airtime|data|utility|utilities/.test(combined)) {
    return 'utilities';
  }
  if (/salary|mshahara|wage|payroll|posho/.test(combined)) return 'payroll';
  if (/fuel|mafuta|petrol|diesel|transport|bodaboda|daladala|bus|delivery|usafiri|nauli|freight/.test(combined)) {
    return 'transport';
  }
  if (/advert|marketing|tangazo|matangazo|promo/.test(combined)) return 'marketing';
  if (/machine|mashine|equipment|vifaa|tool|laptop|printer/.test(combined)) return 'equipment';
  if (/tax|tra|vat|ushuru|kodi|fee|ada|license|leseni/.test(combined)) return 'taxes_fees';
  if (/stock|bidhaa|wholesale|jumla|inventory/.test(combined)) return 'inventory_purchase';
  return 'other';
}

export function normalizePaymentMethod(raw: unknown): PaymentMethod {
  const s = sanitizeScanString(raw, 48).toLowerCase();
  if ((VALID_PAYMENT_METHODS as string[]).includes(s)) {
    return s as PaymentMethod;
  }
  if (/mpesa|m-pesa|tigopesa|mixx|airtel|halopesa|mobile|simu/.test(s)) return 'mobile_money';
  if (/bank|benki|crdb|nmb|equity|kcb|nbc|transfer|eft|rtgs/.test(s)) return 'bank_transfer';
  if (/card|visa|mastercard|kadi|pos/.test(s)) return 'card';
  if (/credit|mkopo|deni|unpaid|baki/.test(s)) return 'credit';
  return 'cash';
}

export function toExpensePaymentMethod(method: PaymentMethod): ExpensePaymentMethod {
  return method === 'credit' ? 'cash' : method;
}

export function mapDocumentTypeToTargetForm(
  docType: SmartScanDocumentType,
  requestedMode: SmartScanMode,
): SmartScanTargetForm {
  if (docType === 'product_list') return 'inventory';
  if (docType === 'purchase_invoice') return 'purchase';
  if (docType === 'sales_receipt') return 'sale';
  if (docType === 'expense_receipt') return 'expense';
  if (docType === 'customer_document') return 'customer';

  if (requestedMode === 'product_list') return 'inventory';
  if (requestedMode === 'invoice') return 'purchase';
  if (requestedMode === 'receipt') return 'expense';
  return 'inventory';
}

export function normalizeCatalogText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePhoneDigits(value: string): string {
  return value.replace(/[^\d]/g, '');
}

export function matchExistingProduct(
  itemName: string,
  sku: string,
  products: Product[],
): {
  product: Product | null;
  matchType: DuplicateMatchType;
} {
  const cleanSku = sku.trim().toLowerCase();
  const cleanName = normalizeCatalogText(itemName);
  if (!cleanSku && !cleanName) {
    return { product: null, matchType: 'none' };
  }

  const activeProducts = products.filter((p) => p.status !== 'archived');

  if (cleanSku) {
    const bySku = activeProducts.find((p) => p.sku.trim().toLowerCase() === cleanSku);
    if (bySku) return { product: bySku, matchType: 'exact_sku' };
  }

  if (cleanName) {
    const exact = activeProducts.find((p) => normalizeCatalogText(p.name) === cleanName);
    if (exact) return { product: exact, matchType: 'exact_name' };

    const itemTokens = cleanName.split(' ').filter((t) => t.length >= 2);
    if (itemTokens.length > 0) {
      let bestMatch: { product: Product; score: number } | null = null;
      for (const prod of activeProducts) {
        const prodNorm = normalizeCatalogText(prod.name);
        if (!prodNorm) continue;
        if (
          cleanName.length >= 4 &&
          (prodNorm.includes(cleanName) || cleanName.includes(prodNorm))
        ) {
          return { product: prod, matchType: 'fuzzy_name' };
        }
        const prodTokens = new Set(prodNorm.split(' ').filter((t) => t.length >= 2));
        if (prodTokens.size === 0) continue;
        let overlap = 0;
        for (const tok of itemTokens) {
          if (prodTokens.has(tok)) overlap += 1;
        }
        const ratio = overlap / Math.max(itemTokens.length, prodTokens.size);
        if (ratio >= 0.72 && (!bestMatch || ratio > bestMatch.score)) {
          bestMatch = { product: prod, score: ratio };
        }
      }
      if (bestMatch) {
        return { product: bestMatch.product, matchType: 'fuzzy_name' };
      }
    }
  }

  return { product: null, matchType: 'none' };
}

export function matchExistingCustomer(
  name: string,
  phone: string,
  email: string,
  customers: Customer[],
): SmartScanCustomerMatch {
  const cleanName = normalizeCatalogText(name);
  const phoneDigits = normalizePhoneDigits(phone);
  const cleanEmail = email.trim().toLowerCase();

  for (const cust of customers) {
    const custDigits = normalizePhoneDigits(cust.phone || '');
    if (phoneDigits.length >= 7 && custDigits && custDigits.slice(-9) === phoneDigits.slice(-9)) {
      return {
        matchedCustomerId: cust.id,
        matchedCustomerName: cust.name,
        matchReason: 'phone',
      };
    }
    if (cleanEmail && (cust.email || '').trim().toLowerCase() === cleanEmail) {
      return {
        matchedCustomerId: cust.id,
        matchedCustomerName: cust.name,
        matchReason: 'email',
      };
    }
    if (cleanName && normalizeCatalogText(cust.name) === cleanName) {
      return {
        matchedCustomerId: cust.id,
        matchedCustomerName: cust.name,
        matchReason: 'name',
      };
    }
  }

  return { matchReason: 'none' };
}

export function checkDuplicateDocumentReference(params: {
  documentNumber: string;
  targetForm: SmartScanTargetForm;
  sales: Sale[];
  purchases: Purchase[];
  expenses: Expense[];
}): { isDuplicate: boolean; existingLabel?: string } {
  const ref = params.documentNumber.trim().toLowerCase();
  if (!ref || ref.length < 3) return { isDuplicate: false };

  if (params.targetForm === 'sale') {
    const match = params.sales.find((s) => s.invoiceNumber.trim().toLowerCase() === ref);
    if (match) return { isDuplicate: true, existingLabel: match.invoiceNumber };
  }
  if (params.targetForm === 'purchase') {
    const match = params.purchases.find((p) => p.orderNumber.trim().toLowerCase() === ref);
    if (match) return { isDuplicate: true, existingLabel: match.orderNumber };
  }
  if (params.targetForm === 'expense') {
    const match = params.expenses.find((e) => (e.reference || '').trim().toLowerCase() === ref);
    if (match) return { isDuplicate: true, existingLabel: match.reference };
  }
  return { isDuplicate: false };
}

export function attachCatalogMatches(
  result: SmartScanExtractionResult,
  products: Product[],
): SmartScanExtractionResult {
  const nextItems = result.items.map((item) => {
    const match = matchExistingProduct(item.name, item.sku, products);
    if (!match.product) {
      return {
        ...item,
        matchedProductId: undefined,
        matchedProductName: undefined,
        matchedProductStock: undefined,
        matchType: 'none' as DuplicateMatchType,
        duplicateAction: 'create_new' as DuplicateAction,
      };
    }
    const sameMatchPreserved =
      Boolean(item.matchedProductId) &&
      item.matchType !== 'none' &&
      item.matchedProductId === match.product.id;
    const preferredAction: DuplicateAction =
      sameMatchPreserved &&
      (item.duplicateAction === 'skip' || item.duplicateAction === 'create_new')
        ? item.duplicateAction
        : 'restock';
    return {
      ...item,
      matchedProductId: match.product.id,
      matchedProductName: match.product.name,
      matchedProductStock: match.product.quantity,
      matchType: match.matchType,
      duplicateAction: preferredAction,
    };
  });

  return recalculateScanTotals({
    ...result,
    items: nextItems,
  });
}

export function recalculateScanTotals(
  result: SmartScanExtractionResult,
): SmartScanExtractionResult {
  const updatedItems = result.items.map((item) => {
    const qty = item.quantity;
    const effectiveUnitPrice =
      item.unitPrice ??
      (result.recommendedTargetForm === 'sale'
        ? item.sellingPrice ?? item.costPrice
        : item.costPrice ?? item.sellingPrice);

    const computedLine =
      qty !== null && effectiveUnitPrice !== null
        ? roundScanMoney(qty * effectiveUnitPrice)
        : item.lineTotal;

    const itemMissing: string[] = [];
    if (!item.name.trim()) itemMissing.push('name');
    if (item.quantity === null) itemMissing.push('quantity');
    if (
      result.recommendedTargetForm === 'inventory' &&
      item.costPrice === null &&
      item.sellingPrice === null
    ) {
      itemMissing.push('price');
    } else if (
      (result.recommendedTargetForm === 'purchase' || result.recommendedTargetForm === 'sale') &&
      effectiveUnitPrice === null
    ) {
      itemMissing.push('unitPrice');
    }

    return {
      ...item,
      lineTotal: computedLine,
      missingFields: itemMissing,
    };
  });

  const selectedItems = updatedItems.filter((i) => i.selected);
  const computedSubtotal = roundScanMoney(
    selectedItems.reduce((sum, item) => sum + (item.lineTotal ?? 0), 0),
  );
  const tax = result.taxAmount ?? 0;
  const discount = result.discountAmount ?? 0;
  const baseForGrand =
    computedSubtotal > 0
      ? computedSubtotal
      : result.subtotal ?? result.grandTotal ?? 0;
  const computedGrandTotal =
    computedSubtotal > 0 || result.subtotal !== null
      ? Math.max(0, roundScanMoney(baseForGrand + tax - discount))
      : result.grandTotal ?? 0;

  const discrepancy =
    result.grandTotal !== null && computedGrandTotal > 0
      ? roundScanMoney(Math.abs(result.grandTotal - computedGrandTotal))
      : 0;

  const docMissing = new Set<string>();
  if (result.recommendedTargetForm === 'purchase') {
    if (!result.supplierName.trim()) docMissing.add('supplierName');
    if (selectedItems.length === 0) docMissing.add('items');
  } else if (result.recommendedTargetForm === 'sale') {
    if (!result.customerName.trim()) docMissing.add('customerName');
    if (selectedItems.length === 0) docMissing.add('items');
  } else if (result.recommendedTargetForm === 'expense') {
    if (!result.expenseTitle.trim() && !result.vendorName.trim()) docMissing.add('expenseTitle');
    if ((result.grandTotal ?? computedGrandTotal) <= 0) docMissing.add('amount');
  } else if (result.recommendedTargetForm === 'customer') {
    if (!result.customerName.trim()) docMissing.add('customerName');
    if (!result.customerPhone.trim() && !result.customerEmail.trim()) {
      docMissing.add('customerContact');
    }
  } else if (result.recommendedTargetForm === 'inventory') {
    if (selectedItems.length === 0) docMissing.add('items');
  }

  for (const item of selectedItems) {
    if (item.missingFields.length > 0) {
      docMissing.add('lineItemDetails');
      break;
    }
  }

  return {
    ...result,
    items: updatedItems,
    computedSubtotal,
    computedGrandTotal,
    totalDiscrepancyAmount: discrepancy,
    missingFields: Array.from(docMissing),
  };
}

export function sanitizeAndNormalizeAiExtraction(
  raw: Record<string, unknown>,
  options: {
    requestedMode: SmartScanMode;
    fallbackCurrency: string;
    model?: string;
    scanId?: string;
  },
): SmartScanExtractionResult {
  const blurryOrUnreadable = Boolean(raw.blurryOrUnreadable);
  const unreadableReason = sanitizeScanString(raw.unreadableReason, 240) || undefined;
  const rawLang = sanitizeScanString(raw.detectedLanguage, 16).toLowerCase();
  const detectedLanguage: SmartScanExtractionResult['detectedLanguage'] =
    rawLang === 'sw' || rawLang === 'en' || rawLang === 'mixed' ? rawLang : 'unknown';

  const rawDocType = sanitizeScanString(raw.detectedDocumentType, 40).toLowerCase();
  const validDocTypes: SmartScanDocumentType[] = [
    'product_list',
    'purchase_invoice',
    'sales_receipt',
    'expense_receipt',
    'customer_document',
    'unknown',
  ];
  const detectedDocumentType: SmartScanDocumentType = (validDocTypes as string[]).includes(
    rawDocType,
  )
    ? (rawDocType as SmartScanDocumentType)
    : options.requestedMode === 'product_list'
      ? 'product_list'
      : options.requestedMode === 'invoice'
        ? 'purchase_invoice'
        : options.requestedMode === 'receipt'
          ? 'expense_receipt'
          : 'unknown';

  const recommendedTargetForm = mapDocumentTypeToTargetForm(
    detectedDocumentType,
    options.requestedMode,
  );

  const rawItems = Array.isArray(raw.items) ? raw.items.slice(0, 100) : [];
  const items: SmartScanItem[] = rawItems
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
    .map((entry, index) => {
      const name = sanitizeScanString(entry.name, 140);
      const sku = sanitizeScanString(entry.sku, 64);
      const quantity = sanitizeScanNumber(entry.quantity, false);
      const unitPrice = sanitizeScanNumber(entry.unitPrice, true);
      const costPrice = sanitizeScanNumber(entry.costPrice, true);
      const sellingPrice = sanitizeScanNumber(entry.sellingPrice, true);
      const lineTotal = sanitizeScanNumber(entry.lineTotal, true);

      const resolvedUnitPrice =
        unitPrice ??
        (recommendedTargetForm === 'sale'
          ? sellingPrice ?? costPrice
          : costPrice ?? sellingPrice);

      const resolvedCost =
        costPrice ??
        (recommendedTargetForm === 'purchase' || recommendedTargetForm === 'inventory'
          ? unitPrice
          : null);
      const resolvedSelling =
        sellingPrice ?? (recommendedTargetForm === 'sale' ? unitPrice : null);

      const uncertain = Array.isArray(entry.uncertainFields)
        ? entry.uncertainFields.map((f) => sanitizeScanString(f, 40)).filter(Boolean)
        : [];
      const missing = Array.isArray(entry.missingFields)
        ? entry.missingFields.map((f) => sanitizeScanString(f, 40)).filter(Boolean)
        : [];

      return {
        id: `scan-row-${Date.now()}-${index}`,
        name,
        sku,
        quantity,
        unitPrice: resolvedUnitPrice,
        costPrice: resolvedCost,
        sellingPrice: resolvedSelling,
        lineTotal:
          lineTotal ??
          (quantity !== null && resolvedUnitPrice !== null
            ? roundScanMoney(quantity * resolvedUnitPrice)
            : null),
        category: sanitizeScanString(entry.category, 80) || 'General',
        unit: sanitizeScanString(entry.unit, 32) || 'pcs',
        confidence: normalizeConfidence(entry.confidence),
        uncertainFields: uncertain,
        missingFields: missing,
        selected: true,
        matchType: 'none',
        duplicateAction: 'create_new',
      };
    });

  const documentNumber = sanitizeScanString(raw.documentNumber, 64);
  const documentDate = normalizeDocumentDate(raw.documentDate);
  const customerName = sanitizeScanString(raw.customerName, 120);
  const customerPhone = sanitizeScanString(raw.customerPhone, 40);
  const customerEmail = sanitizeScanString(raw.customerEmail, 120);
  const customerLocation = sanitizeScanString(raw.customerLocation, 120);
  const supplierName = sanitizeScanString(raw.supplierName, 120);
  const supplierPhone = sanitizeScanString(raw.supplierPhone, 40);
  const vendorName = sanitizeScanString(raw.vendorName, 120) || supplierName;
  const expenseTitle =
    sanitizeScanString(raw.expenseTitle, 140) ||
    (vendorName ? `${vendorName} Receipt` : '');
  const notes = sanitizeScanString(raw.notes, 500);
  const currency =
    sanitizeScanString(raw.currency, 8).toUpperCase() || options.fallbackCurrency;
  const paymentMethod = normalizePaymentMethod(raw.paymentMethod);
  const rawPayStatus = sanitizeScanString(raw.paymentStatus, 16).toLowerCase();
  const paymentStatus: SmartScanExtractionResult['paymentStatus'] =
    rawPayStatus === 'paid' || rawPayStatus === 'partial' || rawPayStatus === 'unpaid'
      ? rawPayStatus
      : paymentMethod === 'credit'
        ? 'unpaid'
        : 'paid';

  const subtotal = sanitizeScanNumber(raw.subtotal, true);
  const taxAmount = sanitizeScanNumber(raw.taxAmount, true);
  const discountAmount = sanitizeScanNumber(raw.discountAmount, true);
  const grandTotal = sanitizeScanNumber(raw.grandTotal, true);

  const rawUncertain = Array.isArray(raw.uncertainFields)
    ? raw.uncertainFields.map((f) => sanitizeScanString(f, 48)).filter(Boolean)
    : [];
  const rawWarnings = Array.isArray(raw.warnings)
    ? raw.warnings.map((w) => sanitizeScanString(w, 200)).filter(Boolean)
    : [];

  const baseResult: SmartScanExtractionResult = {
    scanId: options.scanId || `scan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    blurryOrUnreadable,
    ...(unreadableReason ? { unreadableReason } : {}),
    detectedLanguage,
    detectedDocumentType,
    recommendedTargetForm,
    overallConfidence: normalizeConfidence(raw.overallConfidence),
    documentNumber,
    documentDate,
    customerName,
    customerPhone,
    customerEmail,
    customerLocation,
    supplierName,
    supplierPhone,
    vendorName,
    expenseTitle,
    expenseCategory: normalizeExpenseCategory(
      raw.expenseCategory,
      `${expenseTitle} ${vendorName} ${notes}`,
    ),
    paymentMethod,
    paymentStatus,
    currency,
    subtotal,
    taxAmount,
    discountAmount,
    grandTotal,
    computedSubtotal: 0,
    computedGrandTotal: 0,
    totalDiscrepancyAmount: 0,
    notes,
    items,
    uncertainFields: rawUncertain,
    missingFields: [],
    warnings: rawWarnings,
    model: options.model || 'gemini-4-hydrogen',
  };

  return recalculateScanTotals(baseResult);
}

export const MAX_SMART_SCAN_BATCH_SIZE = 25;

export type BatchScanItemStatus =
  | 'queued'
  | 'compressing'
  | 'uploading'
  | 'analyzing'
  | 'ready'
  | 'error'
  | 'saving'
  | 'saved';

export interface BatchQueueItemLike {
  id: string;
  status: BatchScanItemStatus;
  extraction?: SmartScanExtractionResult | null;
  errorMessage?: string;
}

export interface BatchQueueStats {
  total: number;
  queued: number;
  processing: number;
  ready: number;
  error: number;
  saving: number;
  saved: number;
  processedCount: number;
}

export function isBatchItemProcessing(status: BatchScanItemStatus): boolean {
  return status === 'compressing' || status === 'uploading' || status === 'analyzing';
}

export function computeBatchQueueStats(items: BatchQueueItemLike[]): BatchQueueStats {
  let queued = 0;
  let processing = 0;
  let ready = 0;
  let error = 0;
  let saving = 0;
  let saved = 0;

  for (const item of items) {
    if (item.status === 'queued') queued += 1;
    else if (isBatchItemProcessing(item.status)) processing += 1;
    else if (item.status === 'ready') ready += 1;
    else if (item.status === 'error') error += 1;
    else if (item.status === 'saving') saving += 1;
    else if (item.status === 'saved') saved += 1;
  }

  return {
    total: items.length,
    queued,
    processing,
    ready,
    error,
    saving,
    saved,
    processedCount: ready + error + saving + saved,
  };
}

export function getNextQueuedBatchItem<T extends BatchQueueItemLike>(items: T[]): T | null {
  return items.find((item) => item.status === 'queued') ?? null;
}

export function findNextReadyBatchItem<T extends BatchQueueItemLike>(
  items: T[],
  excludeId?: string,
): T | null {
  return (
    items.find((item) => item.status === 'ready' && item.id !== excludeId && Boolean(item.extraction)) ??
    null
  );
}

export function findFirstReviewableBatchItem<T extends BatchQueueItemLike>(items: T[]): T | null {
  return (
    items.find((item) => item.status === 'ready' && Boolean(item.extraction)) ??
    items.find((item) => item.status === 'saved' && Boolean(item.extraction)) ??
    null
  );
}

export function reconcileBatchExtractionWithCatalog(
  extraction: SmartScanExtractionResult,
  products: Product[],
): SmartScanExtractionResult {
  return attachCatalogMatches(recalculateScanTotals(extraction), products);
}

