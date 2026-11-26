import type {
  Customer,
  Expense,
  ExpenseCategory,
  ExpensePaymentMethod,
  Income,
  IncomeSource,
  MarketplaceOrder,
  PaymentMethod,
  Product,
  Purchase,
  Sale,
  Supplier,
} from '../src/types/domain.js';

export type SmartScanMode = 'auto' | 'document' | 'product_list' | 'receipt' | 'invoice';

export const SMART_SCAN_DOCUMENT_CATEGORIES = [
  'orders',
  'expenses',
  'income',
  'sales',
  'customers',
  'debts',
  'inventory',
  'purchases',
  'suppliers',
  'invoices',
  'receipts',
  'other_unknown',
] as const;

export type SmartScanDocumentCategory = (typeof SMART_SCAN_DOCUMENT_CATEGORIES)[number];

export type SmartScanDocumentType =
  | 'product_list'
  | 'purchase_invoice'
  | 'sales_receipt'
  | 'expense_receipt'
  | 'customer_document'
  | 'orders'
  | 'expenses'
  | 'income'
  | 'sales'
  | 'customers'
  | 'debts'
  | 'inventory'
  | 'purchases'
  | 'suppliers'
  | 'invoices'
  | 'receipts'
  | 'other_unknown'
  | 'unknown';

export type SmartScanTargetForm =
  | 'inventory'
  | 'purchase'
  | 'sale'
  | 'order'
  | 'expense'
  | 'income'
  | 'debt'
  | 'customer'
  | 'supplier'
  | 'unassigned';

export type ScanConfidence = 'high' | 'medium' | 'low';
export type SmartScanPaymentStatus = 'paid' | 'partial' | 'unpaid' | 'unknown';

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

export interface SmartScanSupplierMatch {
  matchedSupplierId?: string;
  matchedSupplierName?: string;
  matchReason?: 'phone' | 'email' | 'name' | 'none';
}

export interface SmartScanExtractionResult {
  scanId: string;
  blurryOrUnreadable: boolean;
  unreadableReason?: string;
  detectedLanguage: 'sw' | 'en' | 'mixed' | 'unknown';
  detectedCategory: SmartScanDocumentCategory;
  detectedDocumentType: SmartScanDocumentType;
  classificationConfidence: ScanConfidence;
  classificationReason: string;
  requiresManualCategorySelection: boolean;
  recommendedTargetForm: SmartScanTargetForm;
  overallConfidence: ScanConfidence;
  documentNumber: string;
  documentDate: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  customerLocation: string;
  customerNotes: string;
  supplierName: string;
  supplierPhone: string;
  supplierEmail: string;
  supplierCategory: string;
  supplierCountry: string;
  supplierNotes: string;
  vendorName: string;
  expenseTitle: string;
  expenseCategory: ExpenseCategory;
  incomeTitle: string;
  incomeSource: IncomeSource;
  incomePayer: string;
  orderStatus: 'pending' | 'confirmed' | 'cancelled';
  deliveryAddress: string;
  deliveryDate: string;
  deliveryDetails: string;
  debtDirection: 'receivable' | 'payable';
  debtPartyName: string;
  debtOriginalAmount: number | null;
  debtOutstandingAmount: number | null;
  debtDueDate: string;
  debtDescription: string;
  paymentMethod: PaymentMethod;
  paymentStatus: SmartScanPaymentStatus;
  paymentEvidenceFound: boolean;
  paymentEvidenceText: string;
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

const VALID_INCOME_SOURCES: IncomeSource[] = [
  'service_fee',
  'commission',
  'grant_subsidy',
  'investment',
  'rental',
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

export function normalizeIncomeSource(raw: unknown, hintText = ''): IncomeSource {
  const s = sanitizeScanString(raw, 64).toLowerCase();
  if ((VALID_INCOME_SOURCES as string[]).includes(s)) {
    return s as IncomeSource;
  }
  const combined = `${s} ${hintText.toLowerCase()}`;
  if (/commission|kamisheni|broker|wakala|agent/.test(combined)) return 'commission';
  if (/grant|subsidy|ruzuku|msaada|donor/.test(combined)) return 'grant_subsidy';
  if (/invest|capital|mtaji|dividend|share/.test(combined)) return 'investment';
  if (/rent|rental|pango|ukodishaji|lease/.test(combined)) return 'rental';
  if (/service|huduma|fee|ada|repair|consult/.test(combined)) return 'service_fee';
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

export function normalizeDocumentCategory(raw: unknown): SmartScanDocumentCategory {
  const s = sanitizeScanString(raw, 48).toLowerCase().replace(/[\s-]+/g, '_');
  if (s === 'orders' || s === 'order' || s === 'oda') return 'orders';
  if (s === 'expenses' || s === 'expense' || s === 'expense_receipt' || s === 'matumizi') {
    return 'expenses';
  }
  if (s === 'income' || s === 'kipato' || s === 'mapato') return 'income';
  if (s === 'sales' || s === 'sale' || s === 'sales_receipt' || s === 'mauzo') return 'sales';
  if (s === 'customers' || s === 'customer' || s === 'customer_document' || s === 'wateja') {
    return 'customers';
  }
  if (s === 'debts' || s === 'debt' || s === 'madeni' || s === 'deni') return 'debts';
  if (s === 'inventory' || s === 'stock' || s === 'product_list' || s === 'stoo') {
    return 'inventory';
  }
  if (s === 'purchases' || s === 'purchase' || s === 'purchase_invoice' || s === 'manunuzi') {
    return 'purchases';
  }
  if (s === 'suppliers' || s === 'supplier' || s === 'supplier_records' || s === 'wasambazaji') {
    return 'suppliers';
  }
  if (s === 'invoices' || s === 'invoice' || s === 'ankara') return 'invoices';
  if (s === 'receipts' || s === 'receipt' || s === 'risiti') return 'receipts';
  return 'other_unknown';
}

export function mapCategoryToLegacyDocType(
  category: SmartScanDocumentCategory,
  targetForm: SmartScanTargetForm,
): SmartScanDocumentType {
  if (category === 'inventory') return 'product_list';
  if (category === 'purchases') return 'purchase_invoice';
  if (category === 'sales') return 'sales_receipt';
  if (category === 'expenses') return 'expense_receipt';
  if (category === 'customers') return 'customer_document';
  if (category === 'invoices') {
    if (targetForm === 'purchase') return 'purchase_invoice';
    if (targetForm === 'sale') return 'sales_receipt';
    return 'invoices';
  }
  if (category === 'receipts') {
    if (targetForm === 'sale') return 'sales_receipt';
    if (targetForm === 'expense') return 'expense_receipt';
    return 'receipts';
  }
  if (category === 'other_unknown') return 'unknown';
  return category;
}

export function inferTargetFormFromCategoryAndContent(
  category: SmartScanDocumentCategory,
  requestedMode: SmartScanMode,
  hints: {
    recommendedTarget?: string;
    invoiceDirection?: string;
    receiptDirection?: string;
    supplierName?: string;
    vendorName?: string;
    customerName?: string;
    expenseTitle?: string;
    incomeTitle?: string;
    incomePayer?: string;
    debtPartyName?: string;
    deliveryDetails?: string;
    paymentStatus?: string;
    textHint?: string;
  } = {},
): SmartScanTargetForm {
  const directTarget = sanitizeScanString(hints.recommendedTarget, 24).toLowerCase();
  const validTargets: SmartScanTargetForm[] = [
    'inventory',
    'purchase',
    'sale',
    'order',
    'expense',
    'income',
    'debt',
    'customer',
    'supplier',
    'unassigned',
  ];

  if (category === 'orders') return 'order';
  if (category === 'expenses') return 'expense';
  if (category === 'income') return 'income';
  if (category === 'sales') return 'sale';
  if (category === 'customers') return 'customer';
  if (category === 'debts') return 'debt';
  if (category === 'inventory') return 'inventory';
  if (category === 'purchases') return 'purchase';
  if (category === 'suppliers') return 'supplier';
  if (category === 'other_unknown') return 'unassigned';

  const combined = `${hints.textHint || ''} ${hints.expenseTitle || ''} ${hints.incomeTitle || ''}`.toLowerCase();

  if (category === 'invoices') {
    if (
      (validTargets as string[]).includes(directTarget) &&
      ['purchase', 'sale', 'order', 'debt', 'expense'].includes(directTarget)
    ) {
      return directTarget as SmartScanTargetForm;
    }
    const invDir = sanitizeScanString(hints.invoiceDirection, 24).toLowerCase();
    if (invDir === 'purchase' || invDir === 'supplier') return 'purchase';
    if (invDir === 'sale' || invDir === 'customer') return 'sale';
    if (invDir === 'order') return 'order';
    if (invDir === 'debt') return 'debt';
    if (hints.debtPartyName || /deni|credit note|unpaid balance|balance due|baki/.test(combined)) {
      return 'debt';
    }
    if (hints.supplierName || hints.vendorName || requestedMode === 'invoice') return 'purchase';
    if (hints.customerName) return 'sale';
    return 'unassigned';
  }

  if (category === 'receipts') {
    if (
      (validTargets as string[]).includes(directTarget) &&
      ['expense', 'sale', 'income', 'purchase'].includes(directTarget)
    ) {
      return directTarget as SmartScanTargetForm;
    }
    const rcptDir = sanitizeScanString(hints.receiptDirection, 24).toLowerCase();
    if (rcptDir === 'sale' || rcptDir === 'sales') return 'sale';
    if (rcptDir === 'income') return 'income';
    if (rcptDir === 'expense') return 'expense';
    if (hints.incomeTitle || hints.incomePayer || /commission|grant|dividend|rental income|kamisheni/.test(combined)) {
      return 'income';
    }
    if (hints.expenseTitle || hints.vendorName || /luku|umeme|fuel|mafuta|rent|kodi|expense|matumizi/.test(combined)) {
      return 'expense';
    }
    if (hints.customerName && !hints.vendorName) return 'sale';
    return 'unassigned';
  }

  return 'unassigned';
}

export function mapDocumentTypeToTargetForm(
  docType: SmartScanDocumentType,
  requestedMode: SmartScanMode,
): SmartScanTargetForm {
  const category = normalizeDocumentCategory(docType);
  if (category !== 'other_unknown') {
    const inferred = inferTargetFormFromCategoryAndContent(category, requestedMode);
    if (inferred !== 'unassigned') return inferred;
  }
  if (requestedMode === 'product_list') return 'inventory';
  if (requestedMode === 'invoice') return 'purchase';
  if (requestedMode === 'receipt') return 'expense';
  return 'unassigned';
}

export function mapTargetFormToCategory(target: SmartScanTargetForm): SmartScanDocumentCategory {
  if (target === 'order') return 'orders';
  if (target === 'expense') return 'expenses';
  if (target === 'income') return 'income';
  if (target === 'sale') return 'sales';
  if (target === 'customer') return 'customers';
  if (target === 'debt') return 'debts';
  if (target === 'inventory') return 'inventory';
  if (target === 'purchase') return 'purchases';
  if (target === 'supplier') return 'suppliers';
  return 'other_unknown';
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

export function matchExistingSupplier(
  name: string,
  phone: string,
  email: string,
  suppliers: Supplier[],
): SmartScanSupplierMatch {
  const cleanName = normalizeCatalogText(name);
  const phoneDigits = normalizePhoneDigits(phone);
  const cleanEmail = email.trim().toLowerCase();

  for (const sup of suppliers) {
    const supDigits = normalizePhoneDigits(sup.phone || '');
    if (phoneDigits.length >= 7 && supDigits && supDigits.slice(-9) === phoneDigits.slice(-9)) {
      return {
        matchedSupplierId: sup.id,
        matchedSupplierName: sup.name,
        matchReason: 'phone',
      };
    }
    if (cleanEmail && (sup.email || '').trim().toLowerCase() === cleanEmail) {
      return {
        matchedSupplierId: sup.id,
        matchedSupplierName: sup.name,
        matchReason: 'email',
      };
    }
    if (cleanName && normalizeCatalogText(sup.name) === cleanName) {
      return {
        matchedSupplierId: sup.id,
        matchedSupplierName: sup.name,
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
  incomes?: Income[];
  marketplaceOrders?: MarketplaceOrder[];
}): { isDuplicate: boolean; existingLabel?: string } {
  const ref = params.documentNumber.trim().toLowerCase();
  if (!ref || ref.length < 3) return { isDuplicate: false };

  if (params.targetForm === 'sale' || params.targetForm === 'debt' || params.targetForm === 'order') {
    const match = params.sales.find((s) => s.invoiceNumber.trim().toLowerCase() === ref);
    if (match) return { isDuplicate: true, existingLabel: match.invoiceNumber };
  }
  if (params.targetForm === 'order' && params.marketplaceOrders) {
    const match = params.marketplaceOrders.find((o) => o.orderNumber.trim().toLowerCase() === ref);
    if (match) return { isDuplicate: true, existingLabel: match.orderNumber };
  }
  if (params.targetForm === 'purchase' || params.targetForm === 'debt') {
    const match = params.purchases.find((p) => p.orderNumber.trim().toLowerCase() === ref);
    if (match) return { isDuplicate: true, existingLabel: match.orderNumber };
  }
  if (params.targetForm === 'expense') {
    const match = params.expenses.find((e) => (e.reference || '').trim().toLowerCase() === ref);
    if (match) return { isDuplicate: true, existingLabel: match.reference };
  }
  if (params.targetForm === 'income' && params.incomes) {
    const match = params.incomes.find(
      (i) => (i.notes || '').toLowerCase().includes(ref) || i.title.trim().toLowerCase() === ref,
    );
    if (match) return { isDuplicate: true, existingLabel: match.title };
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

export function changeScanTargetCategory(
  result: SmartScanExtractionResult,
  nextTarget: SmartScanTargetForm,
  products: Product[] = [],
  nextCategoryOverride?: SmartScanDocumentCategory,
): SmartScanExtractionResult {
  const resolvedCategory =
    nextCategoryOverride ?? mapTargetFormToCategory(nextTarget);
  const updatedItems = result.items.map((item) => {
    const unitPrice =
      item.unitPrice ??
      (nextTarget === 'sale' || nextTarget === 'order'
        ? item.sellingPrice ?? item.costPrice
        : item.costPrice ?? item.sellingPrice);
    const sellingPrice =
      nextTarget === 'sale' || nextTarget === 'order'
        ? item.sellingPrice ?? item.unitPrice ?? item.costPrice
        : item.sellingPrice;
    const costPrice =
      nextTarget === 'purchase' || nextTarget === 'inventory'
        ? item.costPrice ?? item.unitPrice ?? item.sellingPrice
        : item.costPrice;
    return {
      ...item,
      unitPrice,
      sellingPrice,
      costPrice,
    };
  });

  const switched: SmartScanExtractionResult = {
    ...result,
    detectedCategory: resolvedCategory,
    detectedDocumentType: mapCategoryToLegacyDocType(resolvedCategory, nextTarget),
    recommendedTargetForm: nextTarget,
    requiresManualCategorySelection: nextTarget === 'unassigned',
    items: updatedItems,
    // Populate reasonable cross-form defaults from existing parsed fields without fabricating numbers
    debtPartyName:
      result.debtPartyName ||
      (result.debtDirection === 'payable'
        ? result.supplierName || result.vendorName
        : result.customerName) ||
      '',
    debtOriginalAmount:
      result.debtOriginalAmount ??
      result.grandTotal ??
      (result.computedGrandTotal > 0 ? result.computedGrandTotal : null),
    debtOutstandingAmount:
      result.debtOutstandingAmount ??
      result.debtOriginalAmount ??
      result.grandTotal ??
      (result.computedGrandTotal > 0 ? result.computedGrandTotal : null),
    incomeTitle:
      result.incomeTitle ||
      result.expenseTitle ||
      (result.incomePayer ? `Income from ${result.incomePayer}` : '') ||
      (result.customerName ? `Payment from ${result.customerName}` : ''),
    incomePayer:
      result.incomePayer || result.customerName || result.vendorName || '',
    expenseTitle:
      result.expenseTitle ||
      result.incomeTitle ||
      (result.vendorName ? `${result.vendorName} Receipt` : ''),
    supplierName:
      result.supplierName || result.vendorName || result.debtPartyName || '',
  };

  return products.length > 0
    ? attachCatalogMatches(switched, products)
    : recalculateScanTotals(switched);
}

export function recalculateScanTotals(
  result: SmartScanExtractionResult,
): SmartScanExtractionResult {
  const isSaleOrOrder =
    result.recommendedTargetForm === 'sale' || result.recommendedTargetForm === 'order';
  const updatedItems = result.items.map((item) => {
    const qty = item.quantity;
    const effectiveUnitPrice =
      item.unitPrice ??
      (isSaleOrOrder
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
      (result.recommendedTargetForm === 'purchase' ||
        result.recommendedTargetForm === 'sale' ||
        result.recommendedTargetForm === 'order') &&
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
  if (result.recommendedTargetForm === 'unassigned') {
    docMissing.add('targetCategory');
  } else if (result.recommendedTargetForm === 'purchase') {
    if (!result.supplierName.trim()) docMissing.add('supplierName');
    if (selectedItems.length === 0) docMissing.add('items');
  } else if (result.recommendedTargetForm === 'sale') {
    if (!result.customerName.trim()) docMissing.add('customerName');
    if (selectedItems.length === 0) docMissing.add('items');
  } else if (result.recommendedTargetForm === 'order') {
    if (!result.customerName.trim()) docMissing.add('customerName');
    if (selectedItems.length === 0 && (result.grandTotal ?? computedGrandTotal) <= 0) {
      docMissing.add('items');
    }
  } else if (result.recommendedTargetForm === 'expense') {
    if (!result.expenseTitle.trim() && !result.vendorName.trim()) docMissing.add('expenseTitle');
    if ((result.grandTotal ?? computedGrandTotal) <= 0) docMissing.add('amount');
  } else if (result.recommendedTargetForm === 'income') {
    if (!result.incomeTitle.trim() && !result.incomePayer.trim()) docMissing.add('incomeTitle');
    if ((result.grandTotal ?? computedGrandTotal) <= 0) docMissing.add('amount');
  } else if (result.recommendedTargetForm === 'debt') {
    if (!result.debtPartyName.trim()) docMissing.add('debtPartyName');
    const origAmt = result.debtOriginalAmount ?? result.grandTotal ?? computedGrandTotal;
    const outAmt = result.debtOutstandingAmount ?? origAmt;
    if ((origAmt ?? 0) <= 0 || (outAmt ?? 0) < 0) docMissing.add('debtAmount');
  } else if (result.recommendedTargetForm === 'customer') {
    if (!result.customerName.trim()) docMissing.add('customerName');
    if (!result.customerPhone.trim() && !result.customerEmail.trim()) {
      docMissing.add('customerContact');
    }
  } else if (result.recommendedTargetForm === 'supplier') {
    if (!result.supplierName.trim()) docMissing.add('supplierName');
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

  const rawCategorySource =
    raw.detectedCategory !== undefined && raw.detectedCategory !== ''
      ? raw.detectedCategory
      : raw.detectedDocumentType;

  let detectedCategory = normalizeDocumentCategory(rawCategorySource);
  if (detectedCategory === 'other_unknown' && !rawCategorySource) {
    if (options.requestedMode === 'product_list') detectedCategory = 'inventory';
    else if (options.requestedMode === 'invoice') detectedCategory = 'invoices';
    else if (options.requestedMode === 'receipt') detectedCategory = 'receipts';
  }

  const documentNumber = sanitizeScanString(raw.documentNumber, 64);
  const documentDate = normalizeDocumentDate(raw.documentDate);
  const customerName = sanitizeScanString(raw.customerName, 120);
  const customerPhone = sanitizeScanString(raw.customerPhone, 40);
  const customerEmail = sanitizeScanString(raw.customerEmail, 120);
  const customerLocation = sanitizeScanString(raw.customerLocation, 120);
  const customerNotes = sanitizeScanString(raw.customerNotes, 300);

  const supplierName = sanitizeScanString(raw.supplierName, 120);
  const supplierPhone = sanitizeScanString(raw.supplierPhone, 40);
  const supplierEmail = sanitizeScanString(raw.supplierEmail, 120);
  const supplierCategory = sanitizeScanString(raw.supplierCategory, 80) || 'Wholesale';
  const supplierCountry = sanitizeScanString(raw.supplierCountry, 80);
  const supplierNotes = sanitizeScanString(raw.supplierNotes, 300);

  const vendorName = sanitizeScanString(raw.vendorName, 120) || supplierName;
  const expenseTitle =
    sanitizeScanString(raw.expenseTitle, 140) ||
    (vendorName && (detectedCategory === 'expenses' || detectedCategory === 'receipts')
      ? `${vendorName} Receipt`
      : '');
  const incomeTitle = sanitizeScanString(raw.incomeTitle, 140);
  const incomePayer = sanitizeScanString(raw.incomePayer, 120) || customerName;
  const notes = sanitizeScanString(raw.notes, 500);

  const deliveryAddress = sanitizeScanString(raw.deliveryAddress, 180);
  const deliveryDate = normalizeDocumentDate(raw.deliveryDate);
  const deliveryDetails = sanitizeScanString(raw.deliveryDetails, 240);

  const rawDebtDir = sanitizeScanString(raw.debtDirection, 24).toLowerCase();
  const debtDirection: 'receivable' | 'payable' =
    rawDebtDir === 'payable' || (supplierName && !customerName && rawDebtDir !== 'receivable')
      ? 'payable'
      : 'receivable';
  const debtPartyName =
    sanitizeScanString(raw.debtPartyName, 120) ||
    (debtDirection === 'payable' ? supplierName || vendorName : customerName);
  const debtOriginalAmount = sanitizeScanNumber(raw.debtOriginalAmount, false);
  const debtOutstandingAmount = sanitizeScanNumber(raw.debtOutstandingAmount, true);
  const debtDueDate = normalizeDocumentDate(raw.debtDueDate);
  const debtDescription = sanitizeScanString(raw.debtDescription, 240) || notes;

  const recommendedTargetForm = inferTargetFormFromCategoryAndContent(
    detectedCategory,
    options.requestedMode,
    {
      recommendedTarget: sanitizeScanString(raw.recommendedTargetForm, 24),
      invoiceDirection: sanitizeScanString(raw.invoiceDirection, 24),
      receiptDirection: sanitizeScanString(raw.receiptDirection, 24),
      supplierName,
      vendorName,
      customerName,
      expenseTitle,
      incomeTitle,
      incomePayer,
      debtPartyName,
      deliveryDetails,
      paymentStatus: sanitizeScanString(raw.paymentStatus, 24),
      textHint: `${notes} ${raw.classificationReason || ''}`,
    },
  );

  const detectedDocumentType = mapCategoryToLegacyDocType(
    detectedCategory,
    recommendedTargetForm,
  );

  const classificationConfidence = normalizeConfidence(
    raw.classificationConfidence ?? raw.overallConfidence,
  );
  const classificationReason = sanitizeScanString(raw.classificationReason, 280);
  const requiresManualCategorySelection =
    recommendedTargetForm === 'unassigned' ||
    detectedCategory === 'other_unknown' ||
    Boolean(raw.requiresManualCategorySelection);

  const rawItems = Array.isArray(raw.items) ? raw.items.slice(0, 100) : [];
  const isSaleOrOrder =
    recommendedTargetForm === 'sale' || recommendedTargetForm === 'order';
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
        (isSaleOrOrder
          ? sellingPrice ?? costPrice
          : costPrice ?? sellingPrice);

      const resolvedCost =
        costPrice ??
        (recommendedTargetForm === 'purchase' || recommendedTargetForm === 'inventory'
          ? unitPrice
          : null);
      const resolvedSelling =
        sellingPrice ?? (isSaleOrOrder ? unitPrice : null);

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

  const currency =
    sanitizeScanString(raw.currency, 8).toUpperCase() || options.fallbackCurrency;
  const paymentMethod = normalizePaymentMethod(raw.paymentMethod);

  // Strict financial accuracy: NEVER assume paid without explicit payment evidence.
  const rawPayStatus = sanitizeScanString(raw.paymentStatus, 24).toLowerCase();
  const rawEvidenceText = sanitizeScanString(raw.paymentEvidenceText, 200);
  const explicitEvidenceFlag =
    typeof raw.paymentEvidenceFound === 'boolean' ? raw.paymentEvidenceFound : undefined;

  let paymentStatus: SmartScanPaymentStatus;
  let paymentEvidenceFound = false;

  if (rawPayStatus === 'unpaid' || paymentMethod === 'credit') {
    paymentStatus = 'unpaid';
    paymentEvidenceFound = explicitEvidenceFlag ?? false;
  } else if (rawPayStatus === 'partial') {
    paymentStatus = 'partial';
    paymentEvidenceFound = explicitEvidenceFlag ?? Boolean(rawEvidenceText);
  } else if (rawPayStatus === 'paid') {
    if (explicitEvidenceFlag === false) {
      // AI explicitly flagged that no payment proof exists; refuse to assume paid
      paymentStatus = 'unknown';
      paymentEvidenceFound = false;
    } else if (detectedCategory === 'debts' && explicitEvidenceFlag !== true && !rawEvidenceText) {
      // Never mark a debt as paid based on an ambiguous document
      paymentStatus = 'unpaid';
      paymentEvidenceFound = false;
    } else if (detectedCategory === 'orders' && explicitEvidenceFlag !== true && !rawEvidenceText) {
      paymentStatus = 'unknown';
      paymentEvidenceFound = false;
    } else {
      paymentStatus = 'paid';
      paymentEvidenceFound = explicitEvidenceFlag ?? true;
    }
  } else {
    paymentStatus = 'unknown';
    paymentEvidenceFound = false;
  }

  // Orders never automatically transition to 'completed'
  const rawOrderStatus = sanitizeScanString(raw.orderStatus, 24).toLowerCase();
  const orderStatus: SmartScanExtractionResult['orderStatus'] =
    rawOrderStatus === 'confirmed'
      ? 'confirmed'
      : rawOrderStatus === 'cancelled'
        ? 'cancelled'
        : 'pending';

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

  if (rawPayStatus === 'paid' && paymentStatus !== 'paid') {
    rawWarnings.push(
      'Payment status was reset because no explicit payment proof was found in the document.',
    );
  }

  const baseResult: SmartScanExtractionResult = {
    scanId: options.scanId || `scan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    blurryOrUnreadable,
    ...(unreadableReason ? { unreadableReason } : {}),
    detectedLanguage,
    detectedCategory,
    detectedDocumentType,
    classificationConfidence,
    classificationReason,
    requiresManualCategorySelection,
    recommendedTargetForm,
    overallConfidence: normalizeConfidence(raw.overallConfidence),
    documentNumber,
    documentDate,
    customerName,
    customerPhone,
    customerEmail,
    customerLocation,
    customerNotes,
    supplierName,
    supplierPhone,
    supplierEmail,
    supplierCategory,
    supplierCountry,
    supplierNotes,
    vendorName,
    expenseTitle,
    expenseCategory: normalizeExpenseCategory(
      raw.expenseCategory,
      `${expenseTitle} ${vendorName} ${notes}`,
    ),
    incomeTitle,
    incomeSource: normalizeIncomeSource(
      raw.incomeSource,
      `${incomeTitle} ${incomePayer} ${notes}`,
    ),
    incomePayer,
    orderStatus,
    deliveryAddress,
    deliveryDate,
    deliveryDetails,
    debtDirection,
    debtPartyName,
    debtOriginalAmount:
      debtOriginalAmount ?? (detectedCategory === 'debts' ? grandTotal : null),
    debtOutstandingAmount:
      debtOutstandingAmount ??
      debtOriginalAmount ??
      (detectedCategory === 'debts' ? grandTotal : null),
    debtDueDate,
    debtDescription,
    paymentMethod,
    paymentStatus,
    paymentEvidenceFound,
    paymentEvidenceText: rawEvidenceText,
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

