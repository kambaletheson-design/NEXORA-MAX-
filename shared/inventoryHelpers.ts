import type { Product } from '../src/types/domain.js';

/**
 * Maximum safe monetary bound (1 Trillion) aligned with Firestore security rules
 * and comfortably within IEEE-754 integer-cent precision (MAX_SAFE_INTEGER / 100 ≈ 90T).
 */
export const MAX_FINANCIAL_AMOUNT = 1_000_000_000_000;

/**
 * Converts a finite decimal number to integer minor units (1/100th) using epsilon
 * compensation to eliminate binary floating-point drift (e.g., 1.005 * 100).
 */
export function toMinorUnits(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + (value >= 0 ? Number.EPSILON : -Number.EPSILON)) * 100);
}

/**
 * Converts integer minor units back to a standard decimal value.
 */
export function fromMinorUnits(minorUnits: number): number {
  if (!Number.isFinite(minorUnits)) return 0;
  const rounded = Math.round(minorUnits);
  return rounded / 100;
}

export function safeRoundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return fromMinorUnits(toMinorUnits(value));
}

export function safeAddMoney(...values: number[]): number {
  let totalMinor = 0;
  for (const val of values) {
    totalMinor += toMinorUnits(val);
  }
  return fromMinorUnits(totalMinor);
}

export function safeSubtractMoney(a: number, b: number): number {
  return fromMinorUnits(toMinorUnits(a) - toMinorUnits(b));
}

/**
 * Multiplies two numbers (e.g., quantity * unitPrice) in integer space to avoid
 * binary floating-point inaccuracies on large TZS totals (300,000,000 * qty).
 */
export function safeMultiplyMoney(a: number, b: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const minorA = toMinorUnits(a);
  const minorB = toMinorUnits(b);
  // (minorA / 100) * (minorB / 100) => minor result requires dividing by 100,
  // or using BigInt when product exceeds 2^53 (~9e15).
  const prod = BigInt(minorA) * BigInt(minorB);
  // Round to nearest minor unit (100ths): divide by 100n with half-away-from-zero
  const sign = prod < 0n ? -1n : 1n;
  const absProd = prod < 0n ? -prod : prod;
  const roundedMinor = sign * ((absProd + 50n) / 100n);
  return Number(roundedMinor) / 100;
}

export function safeSumMoney<T>(items: readonly T[], selector: (item: T) => number): number {
  let totalMinor = 0n;
  for (const item of items) {
    totalMinor += BigInt(toMinorUnits(selector(item)));
  }
  return Number(totalMinor) / 100;
}

/**
 * Parses a user-entered currency or quantity string that may include thousands separators
 * (commas or spaces) or a currency code prefix (e.g., "TZS 300,000,000").
 */
export function parseFormattedMoneyInput(raw: string): number {
  if (typeof raw !== 'string') return 0;
  const cleaned = raw
    .replace(/^(TZS|USD|KES|UGX|EUR|GBP|NGN|ZAR|INR|CNY|JPY|BRL|AED|SAR|CAD|AUD|CHF|MXN)\s*/i, '')
    .replace(/[\s,]/g, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '-') return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Formats an editable numeric string with live thousands separators while preserving
 * an in-progress decimal dot or fractional digits (e.g., "300000000" -> "300,000,000",
 * "1250." -> "1,250.").
 */
export function formatLiveNumericText(raw: string, allowDecimals = true, maxDecimals = 2): string {
  if (!raw) return '';
  let stripped = raw.replace(/[^0-9.]/g, '');
  if (!allowDecimals) {
    stripped = stripped.replace(/\./g, '');
  } else {
    const firstDot = stripped.indexOf('.');
    if (firstDot !== -1) {
      const before = stripped.slice(0, firstDot);
      const after = stripped
        .slice(firstDot + 1)
        .replace(/\./g, '')
        .slice(0, maxDecimals);
      stripped = `${before}.${after}`;
    }
  }

  if (!stripped) return '';
  const hasDot = stripped.includes('.');
  const [intRaw, decRaw] = stripped.split('.');
  const normalizedInt = intRaw.replace(/^0+(?=\d)/, '') || (hasDot ? '0' : '');
  const formattedInt = normalizedInt.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return hasDot ? `${formattedInt}.${decRaw ?? ''}` : formattedInt;
}

/**
 * Formats a clean numeric value for initialization inside a formatted input field.
 */
export function numberToEditableFormatted(value: number | null | undefined, allowDecimals = true): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) return '';
  const safe = allowDecimals ? safeRoundCurrency(value) : Math.round(value);
  return formatLiveNumericText(String(safe), allowDecimals, 2);
}

/**
 * Generates the next sequential human-friendly product code: NXR-0001, NXR-0002, ...
 * Checks both active/archived workspace products and any pending offline product ops.
 */
export function generateNextProductCode(
  products: Array<Pick<Product, 'sku'>>,
  pendingProductSkus: string[] = [],
): string {
  let maxSeq = 0;
  const scan = (code: string | undefined | null) => {
    if (!code) return;
    const match = /^NXR-(\d+)$/i.exec(code.trim());
    if (match) {
      const num = Number.parseInt(match[1], 10);
      if (Number.isFinite(num) && num > maxSeq) {
        maxSeq = num;
      }
    }
  };

  for (const p of products) scan(p.sku);
  for (const code of pendingProductSkus) scan(code);

  const next = maxSeq + 1;
  return `NXR-${String(next).padStart(4, '0')}`;
}

export interface DuplicateProductCheckResult {
  field: 'name' | 'sku';
  existing: Product;
}

/**
 * Detects duplicate product names or product codes among active products in the workspace.
 */
export function findDuplicateProduct(
  products: readonly Product[],
  candidate: { name: string; sku: string },
  excludeProductId?: string,
): DuplicateProductCheckResult | null {
  const normName = candidate.name.trim().toLowerCase();
  const normSku = candidate.sku.trim().toLowerCase();

  for (const p of products) {
    if (p.status === 'archived') continue;
    if (excludeProductId && p.id === excludeProductId) continue;
    if (normName && p.name.trim().toLowerCase() === normName) {
      return { field: 'name', existing: p };
    }
    if (normSku && p.sku.trim().toLowerCase() === normSku) {
      return { field: 'sku', existing: p };
    }
  }
  return null;
}

export interface InventoryTotals {
  count: number;
  costValue: number;
  retailValue: number;
  lowStockCount: number;
  totalUnits: number;
}

export function computeInventoryTotals(products: readonly Product[]): InventoryTotals {
  const active = products.filter((p) => p.status !== 'archived');
  let costMinor = 0n;
  let retailMinor = 0n;
  let unitsMinor = 0n;
  let lowStockCount = 0;

  for (const p of active) {
    const qty = Math.max(0, Number(p.quantity) || 0);
    const cost = Math.max(0, Number(p.costPrice) || 0);
    const sell = Math.max(0, Number(p.sellingPrice) || 0);

    costMinor += BigInt(toMinorUnits(safeMultiplyMoney(qty, cost)));
    retailMinor += BigInt(toMinorUnits(safeMultiplyMoney(qty, sell)));
    unitsMinor += BigInt(toMinorUnits(qty));

    if (qty <= (Number(p.minStockLevel) || 0)) {
      lowStockCount += 1;
    }
  }

  return {
    count: active.length,
    costValue: Number(costMinor) / 100,
    retailValue: Number(retailMinor) / 100,
    lowStockCount,
    totalUnits: Number(unitsMinor) / 100,
  };
}

export interface ComputedSaleAmounts {
  distinctItems: number;
  totalUnits: number;
  subtotal: number;
  discountAmount: number;
  taxableBase: number;
  taxRate: number;
  taxAmount: number;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  exceedsFinancialLimit: boolean;
}

/**
 * Canonical integer-cent sales calculation used identically by SalesPage UI
 * and offlineSyncService persistence so displayed totals and saved Firestore
 * documents match to the exact centator/penny.
 */
export function computeSaleAmounts(params: {
  lines: ReadonlyArray<{ quantity: number | ''; unitPrice: number | '' }>;
  discountAmount?: number | '';
  taxRate?: number;
  applyTax?: boolean;
  paymentMethod?: 'cash' | 'mobile_money' | 'bank_transfer' | 'card' | 'credit';
  amountPaidInput?: number | '';
}): ComputedSaleAmounts {
  let distinctItems = 0;
  const totalUnits = safeSumMoney(params.lines, (l) => {
    const qty = Math.max(0, Number(l.quantity) || 0);
    if (qty > 0) distinctItems += 1;
    return qty;
  });

  const subtotal = safeSumMoney(params.lines, (l) => {
    const qty = Math.max(0, Number(l.quantity) || 0);
    const price = Math.max(0, Number(l.unitPrice) || 0);
    return safeMultiplyMoney(qty, price);
  });

  const rawDiscount =
    params.discountAmount === '' || params.discountAmount === undefined
      ? 0
      : safeRoundCurrency(Number(params.discountAmount) || 0);
  const discountAmount = Math.max(0, Math.min(subtotal, rawDiscount));
  const taxableBase = Math.max(0, safeSubtractMoney(subtotal, discountAmount));

  // Automatic sales tax calculation is permanently disabled. Customers pay only
  // the actual selling price entered (minus any explicit discount). Tax payments
  // are recorded manually under Expenses (category: 'tax_payment').
  const taxRate = 0;
  const taxAmount = 0;
  const totalAmount = taxableBase;

  let amountPaid = totalAmount;
  if (params.paymentMethod === 'credit') {
    if (params.amountPaidInput !== '' && params.amountPaidInput !== undefined) {
      const parsedPaid = safeRoundCurrency(Number(params.amountPaidInput) || 0);
      amountPaid = Math.max(0, Math.min(totalAmount, parsedPaid));
    } else {
      amountPaid = 0;
    }
  } else if (params.amountPaidInput !== '' && params.amountPaidInput !== undefined) {
    const parsedPaid = safeRoundCurrency(Number(params.amountPaidInput) || 0);
    amountPaid = Math.max(0, Math.min(totalAmount, parsedPaid));
  }

  const balanceDue = Math.max(0, safeSubtractMoney(totalAmount, amountPaid));
  const paymentStatus: 'paid' | 'partial' | 'unpaid' =
    balanceDue === 0 ? 'paid' : amountPaid > 0 ? 'partial' : 'unpaid';

  const exceedsFinancialLimit =
    subtotal > MAX_FINANCIAL_AMOUNT ||
    taxAmount > MAX_FINANCIAL_AMOUNT ||
    totalAmount > MAX_FINANCIAL_AMOUNT;

  return {
    distinctItems,
    totalUnits,
    subtotal,
    discountAmount,
    taxableBase,
    taxRate,
    taxAmount,
    totalAmount,
    amountPaid,
    balanceDue,
    paymentStatus,
    exceedsFinancialLimit,
  };
}

