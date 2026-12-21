/**
 * Shared NEXORA Expense Management Engine.
 *
 * Pure, deterministic helpers shared across the React frontend, backend API
 * routes, automated notification cron engine, and unit tests.
 *
 * Accounting contract:
 *  - Inventory purchases (`category === 'inventory_purchase'`) MUST be tracked
 *    separately from operating expenses when computing estimated net profit
 *    alongside sales COGS (`totalCost`). Double-counting inventory purchases
 *    and COGS is strictly forbidden.
 *  - Never fabricate amounts, vendor names, or profit values when data is
 *    missing. Missing sale costs explicitly downgrade `costReliability`.
 */

export const ALL_EXPENSE_CATEGORIES = [
  'rent',
  'salaries',
  'payroll',
  'electricity',
  'water',
  'internet',
  'transport',
  'fuel',
  'advertising',
  'marketing',
  'supplies',
  'repairs',
  'taxes',
  'taxes_fees',
  'tax_payment',
  'licenses',
  'packaging',
  'utilities',
  'equipment',
  'inventory_purchase',
  'other',
] as const;

export type CanonicalExpenseCategory = (typeof ALL_EXPENSE_CATEGORIES)[number];

/** Primary categories shown in the expense composer picker (legacy aliases stay readable & filterable). */
export const PRIMARY_EXPENSE_CATEGORIES: readonly CanonicalExpenseCategory[] = [
  'rent',
  'salaries',
  'electricity',
  'water',
  'internet',
  'transport',
  'fuel',
  'advertising',
  'supplies',
  'repairs',
  'taxes',
  'licenses',
  'packaging',
  'inventory_purchase',
  'equipment',
  'other',
];

export const EXPENSE_PAYMENT_METHODS = [
  'cash',
  'bank_transfer',
  'mpesa',
  'tigo_pesa',
  'mobile_money',
  'card',
  'other',
] as const;
export type CanonicalExpensePaymentMethod = (typeof EXPENSE_PAYMENT_METHODS)[number];

export const EXPENSE_INPUT_SOURCES = ['manual', 'receipt_scan', 'voice'] as const;
export type ExpenseInputSource = (typeof EXPENSE_INPUT_SOURCES)[number];

export const ALLOWED_RECEIPT_MIME_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
] as const;

export const MAX_RECEIPT_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB

export function isInventoryPurchaseCategory(category?: string | null): boolean {
  return category === 'inventory_purchase';
}

export function normalizeExpenseCategory(raw?: string | null): CanonicalExpenseCategory {
  const value = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

  if ((ALL_EXPENSE_CATEGORIES as readonly string[]).includes(value)) {
    return value as CanonicalExpenseCategory;
  }

  // Helpful synonyms in EN / SW / FR
  if (/^(kodi|kodi_ya_duka|loyer|office_rent|shop_rent)$/.test(value)) return 'rent';
  if (/^(mshahara|mishahara|salary|wage|wages|salaire|salaires)$/.test(value)) return 'salaries';
  if (/^(umeme_na_maji|maji_na_umeme|electricity_and_water|water_and_electricity|services_publics)$/.test(value)) return 'utilities';
  if (/^(umeme|luku|electric|power|electricite|électricité)$/.test(value)) return 'electricity';
  if (/^(maji|eau|water_bill)$/.test(value)) return 'water';
  if (/^(intaneti|wifi|data|bundle|bando|broadband|telecom|communication|mawasiliano|internet_and_communication)$/.test(value)) return 'internet';
  if (/^(usafiri|nauli|boda|delivery|shipping|freight|logistics)$/.test(value)) return 'transport';
  if (/^(mafuta|petrol|diesel|fuel|carburant|gasoline)$/.test(value)) return 'fuel';
  if (/^(matangazo|ads|promo|promotion|publicite|publicité|marketing_and_advertising)$/.test(value)) return 'advertising';
  if (/^(vifaa|vifaa_vya_ofisi|matumizi_ya_ofisi|office_supplies|supplies|stationery|consumables|fournitures|fournitures_de_bureau)$/.test(value)) return 'supplies';
  if (/^(packaging|vifungashio|mifuko|kufungasha|emballage|boxes|cartons)$/.test(value)) return 'packaging';
  if (/^(ukarabati|matengenezo|repair|maintenance|reparation|réparation)$/.test(value)) return 'repairs';
  if (/^(kodi_ya_serikali|ushuru|tra|vat|tax|impot|impôt|impots)$/.test(value)) return 'taxes';
  if (/^(leseni|license|licence|permit|permis|brela|business_license)$/.test(value)) return 'licenses';
  if (/^(mzigo|manunuzi|stock|inventory|purchase|achats)$/.test(value)) return 'inventory_purchase';
  if (/^(mashine|equipment|equipement|équipement|tools|hardware)$/.test(value)) return 'equipment';

  return 'other';
}

/** Validate receipt image MIME type and size before upload or AI scan. */
export function validateReceiptUpload(
  mimeType: string,
  sizeBytes: number,
): { valid: boolean; reason?: 'unsupported_type' | 'too_large' | 'empty' } {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { valid: false, reason: 'empty' };
  }
  const normalizedMime = String(mimeType || '').trim().toLowerCase();
  if (!(ALLOWED_RECEIPT_MIME_TYPES as readonly string[]).includes(normalizedMime)) {
    return { valid: false, reason: 'unsupported_type' };
  }
  if (sizeBytes > MAX_RECEIPT_SIZE_BYTES) {
    return { valid: false, reason: 'too_large' };
  }
  return { valid: true };
}

export type ExpenseReportPeriod = 'daily' | 'weekly' | 'monthly' | 'custom';

export interface ExpenseLike {
  id?: string;
  amount: number;
  category: string;
  customCategoryLabel?: string;
  expenseDate?: string;
  expenseTime?: string;
  createdAt?: unknown;
  currency?: string;
  paymentMethod?: string;
  paymentStatus?: string;
  title?: string;
  vendor?: string;
}

export interface SaleLike {
  totalAmount?: number;
  totalCost?: number;
  costOfGoodsSold?: number;
  cogs?: number;
  hasMissingCost?: boolean;
  saleDate?: string;
  createdAt?: unknown;
  status?: string;
}

export interface OtherIncomeLike {
  amount?: number;
  date?: string;
  incomeDate?: string;
  createdAt?: unknown;
}

export interface CategoryBreakdownItem {
  category: CanonicalExpenseCategory;
  displayLabel?: string;
  total: number;
  count: number;
  shareOfAllPct: number;
  shareOfOperatingPct: number;
  isInventoryPurchase: boolean;
  previousTotal: number;
  changePct: number | null;
}

export interface ExpenseTrendBucket {
  key: string;
  label: string;
  operating: number;
  inventoryPurchase: number;
  total: number;
}

export interface MonthlyExpenseIncomePoint {
  monthKey: string; // YYYY-MM
  label: string;
  income: number;
  operatingExpenses: number;
  inventoryPurchases: number;
  totalExpenses: number;
  cogs: number;
  estimatedNetProfit: number | null;
  hasMissingCost: boolean;
}

export interface ExpensePeriodReport {
  period: ExpenseReportPeriod;
  startDateIso: string;
  endDateIso: string;
  previousStartDateIso: string;
  previousEndDateIso: string;
  timezone: string;
  totalExpenses: number;
  operatingExpenses: number;
  inventoryPurchases: number;
  previousTotalExpenses: number;
  previousOperatingExpenses: number;
  /** Percentage change vs immediately preceding equal-length period; null when previous is 0. */
  expenseChangePct: number | null;
  operatingChangePct: number | null;
  expenseCount: number;
  operatingCount: number;
  inventoryPurchaseCount: number;
  salesRevenue: number;
  otherIncome: number;
  totalIncome: number;
  salesCogs: number;
  salesCount: number;
  salesWithMissingCost: number;
  /**
   * 'complete' = all counted sales have recorded COGS
   * 'missing' = at least one counted sale lacks COGS (net profit cannot be treated as exact)
   * 'no_sales' = zero sales in this period
   */
  costReliability: 'complete' | 'missing' | 'no_sales';
  /**
   * Estimated net profit strictly avoiding double counting:
   *   totalIncome - salesCogs - operatingExpenses
   * Returned as null when `costReliability === 'missing'`.
   */
  estimatedNetProfit: number | null;
  /** Operating profit excluding inventory purchases before checking sales cost completeness. */
  operatingBalanceWithoutCogs: number;
  majorOperatingCategory: CategoryBreakdownItem | null;
  categoryBreakdown: CategoryBreakdownItem[];
  trendBuckets: ExpenseTrendBucket[];
}

function safeTimestampToDateKey(
  explicitDate?: string | null,
  fallbackCreatedAt?: unknown,
  timezone = 'Africa/Dar_es_Salaam',
): string | null {
  if (typeof explicitDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(explicitDate.trim())) {
    return explicitDate.trim().slice(0, 10);
  }
  let parsed: Date | null = null;
  if (
    fallbackCreatedAt &&
    typeof fallbackCreatedAt === 'object' &&
    'toDate' in fallbackCreatedAt &&
    typeof (fallbackCreatedAt as { toDate?: unknown }).toDate === 'function'
  ) {
    parsed = (fallbackCreatedAt as { toDate: () => Date }).toDate();
  } else if (typeof fallbackCreatedAt === 'string' && fallbackCreatedAt.trim()) {
    const d = new Date(fallbackCreatedAt);
    if (!Number.isNaN(d.getTime())) parsed = d;
  }
  if (!parsed || Number.isNaN(parsed.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(parsed);
  } catch {
    return parsed.toISOString().slice(0, 10);
  }
}

export function getLocalDateKey(now: Date = new Date(), timezone = 'Africa/Dar_es_Salaam'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getPeriodRange(
  period: ExpenseReportPeriod,
  anchorDateIso: string,
): { startDateIso: string; endDateIso: string } {
  const clean = /^\d{4}-\d{2}-\d{2}$/.test(anchorDateIso) ? anchorDateIso : new Date().toISOString().slice(0, 10);
  const [y, m, d] = clean.split('-').map(Number);
  if (period === 'daily') {
    return { startDateIso: clean, endDateIso: clean };
  }
  if (period === 'weekly') {
    const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
    const dayOfWeek = dt.getUTCDay(); // 0 = Sun, 1 = Mon
    const daysSinceMonday = (dayOfWeek + 6) % 7;
    const startDateIso = shiftDateKey(clean, -daysSinceMonday);
    const endDateIso = shiftDateKey(startDateIso, 6);
    return { startDateIso, endDateIso };
  }
  // monthly
  const lastDay = new Date(Date.UTC(y, m || 1, 0)).getUTCDate();
  const mm = String(m || 1).padStart(2, '0');
  return {
    startDateIso: `${y}-${mm}-01`,
    endDateIso: `${y}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

function buildTrendDateKeys(
  period: ExpenseReportPeriod,
  startDateIso: string,
  endDateIso: string,
): string[] {
  const keys: string[] = [];
  if (period === 'daily') {
    // Show rolling 7-day trend ending on anchor day
    for (let i = -6; i <= 0; i++) {
      keys.push(shiftDateKey(endDateIso, i));
    }
    return keys;
  }
  let cursor = startDateIso;
  let guard = 0;
  while (cursor <= endDateIso && guard < 35) {
    keys.push(cursor);
    cursor = shiftDateKey(cursor, 1);
    guard += 1;
  }
  return keys;
}

function getPreviousPeriodRange(
  period: ExpenseReportPeriod,
  startDateIso: string,
  endDateIso: string,
): { previousStartDateIso: string; previousEndDateIso: string } {
  if (period === 'monthly') {
    const [y, m] = startDateIso.split('-').map(Number);
    const prevDate = new Date(Date.UTC(y, (m || 1) - 2, 1));
    const py = prevDate.getUTCFullYear();
    const pm = prevDate.getUTCMonth() + 1;
    const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    const pmm = String(pm).padStart(2, '0');
    return {
      previousStartDateIso: `${py}-${pmm}-01`,
      previousEndDateIso: `${py}-${pmm}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  const s = new Date(`${startDateIso}T00:00:00Z`).getTime();
  const e = new Date(`${endDateIso}T00:00:00Z`).getTime();
  const spanDays = Math.max(1, Math.round((e - s) / 86_400_000) + 1);
  return {
    previousStartDateIso: shiftDateKey(startDateIso, -spanDays),
    previousEndDateIso: shiftDateKey(startDateIso, -1),
  };
}

function pctChange(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/**
 * Computes an accurate, non-double-counted period report across expenses,
 * sales, and optional other income records. Supports daily, weekly, monthly,
 * and custom date ranges plus period-over-period comparisons.
 */
export function computeExpensePeriodReport(
  expenses: readonly ExpenseLike[],
  sales: readonly SaleLike[] = [],
  otherIncomes: readonly OtherIncomeLike[] = [],
  period: ExpenseReportPeriod = 'monthly',
  anchorDateIso?: string,
  timezone = 'Africa/Dar_es_Salaam',
  customRange?: { startDateIso?: string; endDateIso?: string },
): ExpensePeriodReport {
  const effectiveAnchor =
    anchorDateIso && /^\d{4}-\d{2}-\d{2}/.test(anchorDateIso)
      ? anchorDateIso.slice(0, 10)
      : getLocalDateKey(new Date(), timezone);

  let startDateIso: string;
  let endDateIso: string;
  if (
    period === 'custom' &&
    customRange?.startDateIso &&
    customRange?.endDateIso &&
    /^\d{4}-\d{2}-\d{2}$/.test(customRange.startDateIso) &&
    /^\d{4}-\d{2}-\d{2}$/.test(customRange.endDateIso)
  ) {
    if (customRange.startDateIso <= customRange.endDateIso) {
      startDateIso = customRange.startDateIso;
      endDateIso = customRange.endDateIso;
    } else {
      startDateIso = customRange.endDateIso;
      endDateIso = customRange.startDateIso;
    }
  } else {
    const resolved = getPeriodRange(period === 'custom' ? 'monthly' : period, effectiveAnchor);
    startDateIso = resolved.startDateIso;
    endDateIso = resolved.endDateIso;
  }

  const { previousStartDateIso, previousEndDateIso } = getPreviousPeriodRange(
    period,
    startDateIso,
    endDateIso,
  );

  let totalExpenses = 0;
  let operatingExpenses = 0;
  let inventoryPurchases = 0;
  let previousTotalExpenses = 0;
  let previousOperatingExpenses = 0;
  let expenseCount = 0;
  let operatingCount = 0;
  let inventoryPurchaseCount = 0;

  const byCategory = new Map<CanonicalExpenseCategory, { total: number; count: number }>();
  const prevByCategory = new Map<CanonicalExpenseCategory, number>();
  const trendMap = new Map<string, { operating: number; inventoryPurchase: number }>();
  const trendKeys = buildTrendDateKeys(period === 'custom' ? 'monthly' : period, startDateIso, endDateIso);
  for (const key of trendKeys) {
    trendMap.set(key, { operating: 0, inventoryPurchase: 0 });
  }

  for (const exp of expenses) {
    const amount = Number(exp.amount || 0);
    if (!Number.isFinite(amount) || amount < 0) continue;
    const dateKey = safeTimestampToDateKey(exp.expenseDate, exp.createdAt, timezone);
    if (!dateKey) continue;

    const cat = normalizeExpenseCategory(exp.category);
    const isInv = isInventoryPurchaseCategory(cat);

    // Trend bucket update (includes rolling 7 days when period === 'daily')
    const bucket = trendMap.get(dateKey);
    if (bucket) {
      if (isInv) bucket.inventoryPurchase += amount;
      else bucket.operating += amount;
    }

    if (dateKey >= previousStartDateIso && dateKey <= previousEndDateIso) {
      previousTotalExpenses += amount;
      if (!isInv) previousOperatingExpenses += amount;
      prevByCategory.set(cat, (prevByCategory.get(cat) || 0) + amount);
    }

    if (dateKey < startDateIso || dateKey > endDateIso) continue;

    totalExpenses += amount;
    expenseCount += 1;
    if (isInv) {
      inventoryPurchases += amount;
      inventoryPurchaseCount += 1;
    } else {
      operatingExpenses += amount;
      operatingCount += 1;
    }

    const prev = byCategory.get(cat) || { total: 0, count: 0 };
    byCategory.set(cat, { total: prev.total + amount, count: prev.count + 1 });
  }

  let salesRevenue = 0;
  let salesCogs = 0;
  let salesCount = 0;
  let salesWithMissingCost = 0;

  for (const sale of sales) {
    if (sale.status === 'cancelled' || sale.status === 'refunded' || sale.status === 'voided') {
      continue;
    }
    const dateKey = safeTimestampToDateKey(sale.saleDate, sale.createdAt, timezone);
    if (!dateKey || dateKey < startDateIso || dateKey > endDateIso) continue;
    const rev = Number(sale.totalAmount || 0);
    if (!Number.isFinite(rev) || rev < 0) continue;
    salesRevenue += rev;
    salesCount += 1;

    const rawCost =
      sale.totalCost !== undefined
        ? Number(sale.totalCost)
        : sale.costOfGoodsSold !== undefined
          ? Number(sale.costOfGoodsSold)
          : sale.cogs !== undefined
            ? Number(sale.cogs)
            : NaN;

    if (sale.hasMissingCost || !Number.isFinite(rawCost) || rawCost < 0) {
      salesWithMissingCost += 1;
    } else {
      salesCogs += rawCost;
    }
  }

  let otherIncome = 0;
  for (const inc of otherIncomes) {
    const dateKey = safeTimestampToDateKey(inc.incomeDate || inc.date, inc.createdAt, timezone);
    if (!dateKey || dateKey < startDateIso || dateKey > endDateIso) continue;
    const amt = Number(inc.amount || 0);
    if (Number.isFinite(amt) && amt > 0) otherIncome += amt;
  }

  const totalIncome = salesRevenue + otherIncome;
  const costReliability: 'complete' | 'missing' | 'no_sales' =
    salesCount === 0 ? 'no_sales' : salesWithMissingCost > 0 ? 'missing' : 'complete';

  // Strict non-double-counting formula:
  // inventory_purchase is intentionally EXCLUDED from operatingExpenses here because
  // inventory cost enters profit when sold as salesCogs.
  // No assumed 16% tax is ever deducted automatically.
  const estimatedNetProfit =
    costReliability === 'missing' ? null : totalIncome - salesCogs - operatingExpenses;

  const categoryBreakdown: CategoryBreakdownItem[] = Array.from(byCategory.entries())
    .map(([category, data]) => {
      const isInv = isInventoryPurchaseCategory(category);
      const prevTotal = prevByCategory.get(category) || 0;
      return {
        category,
        total: data.total,
        count: data.count,
        shareOfAllPct: totalExpenses > 0 ? Math.round((data.total / totalExpenses) * 1000) / 10 : 0,
        shareOfOperatingPct:
          !isInv && operatingExpenses > 0
            ? Math.round((data.total / operatingExpenses) * 1000) / 10
            : 0,
        isInventoryPurchase: isInv,
        previousTotal: prevTotal,
        changePct: pctChange(data.total, prevTotal),
      };
    })
    .sort((a, b) => b.total - a.total);

  const majorOperatingCategory =
    categoryBreakdown.find((c) => !c.isInventoryPurchase) || null;

  const trendBuckets: ExpenseTrendBucket[] = trendKeys.map((key) => {
    const data = trendMap.get(key) || { operating: 0, inventoryPurchase: 0 };
    return {
      key,
      label: key.slice(5), // MM-DD
      operating: data.operating,
      inventoryPurchase: data.inventoryPurchase,
      total: data.operating + data.inventoryPurchase,
    };
  });

  return {
    period,
    startDateIso,
    endDateIso,
    previousStartDateIso,
    previousEndDateIso,
    timezone,
    totalExpenses,
    operatingExpenses,
    inventoryPurchases,
    previousTotalExpenses,
    previousOperatingExpenses,
    expenseChangePct: pctChange(totalExpenses, previousTotalExpenses),
    operatingChangePct: pctChange(operatingExpenses, previousOperatingExpenses),
    expenseCount,
    operatingCount,
    inventoryPurchaseCount,
    salesRevenue,
    otherIncome,
    totalIncome,
    salesCogs,
    salesCount,
    salesWithMissingCost,
    costReliability,
    estimatedNetProfit,
    operatingBalanceWithoutCogs: totalIncome - operatingExpenses,
    majorOperatingCategory,
    categoryBreakdown,
    trendBuckets,
  };
}

/**
 * Computes a real multi-month trend comparing Income vs Operating Expenses
 * vs Inventory Purchases vs COGS (never double counting, never inventing data).
 */
export function computeMonthlyExpenseTrend(
  expenses: readonly ExpenseLike[],
  sales: readonly SaleLike[] = [],
  otherIncomes: readonly OtherIncomeLike[] = [],
  monthsCount = 6,
  anchorDateIso?: string,
  timezone = 'Africa/Dar_es_Salaam',
): MonthlyExpenseIncomePoint[] {
  const effectiveAnchor =
    anchorDateIso && /^\d{4}-\d{2}-\d{2}/.test(anchorDateIso)
      ? anchorDateIso.slice(0, 10)
      : getLocalDateKey(new Date(), timezone);
  const [y, m] = effectiveAnchor.split('-').map(Number);
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const buckets = new Map<string, MonthlyExpenseIncomePoint>();
  const orderedKeys: string[] = [];

  for (let i = monthsCount - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, (m || 1) - 1 - i, 1));
    const my = dt.getUTCFullYear();
    const mm = dt.getUTCMonth();
    const key = `${my}-${String(mm + 1).padStart(2, '0')}`;
    orderedKeys.push(key);
    buckets.set(key, {
      monthKey: key,
      label: monthNames[mm] || key,
      income: 0,
      operatingExpenses: 0,
      inventoryPurchases: 0,
      totalExpenses: 0,
      cogs: 0,
      estimatedNetProfit: 0,
      hasMissingCost: false,
    });
  }

  for (const exp of expenses) {
    const amt = Number(exp.amount || 0);
    if (!Number.isFinite(amt) || amt < 0) continue;
    const dk = safeTimestampToDateKey(exp.expenseDate, exp.createdAt, timezone);
    if (!dk) continue;
    const b = buckets.get(dk.slice(0, 7));
    if (!b) continue;
    b.totalExpenses += amt;
    if (isInventoryPurchaseCategory(normalizeExpenseCategory(exp.category))) {
      b.inventoryPurchases += amt;
    } else {
      b.operatingExpenses += amt;
    }
  }

  for (const sale of sales) {
    if (sale.status === 'cancelled' || sale.status === 'refunded' || sale.status === 'voided') continue;
    const dk = safeTimestampToDateKey(sale.saleDate, sale.createdAt, timezone);
    if (!dk) continue;
    const b = buckets.get(dk.slice(0, 7));
    if (!b) continue;
    const rev = Number(sale.totalAmount || 0);
    if (Number.isFinite(rev) && rev >= 0) b.income += rev;
    const rawCost =
      sale.totalCost !== undefined
        ? Number(sale.totalCost)
        : sale.costOfGoodsSold !== undefined
          ? Number(sale.costOfGoodsSold)
          : sale.cogs !== undefined
            ? Number(sale.cogs)
            : NaN;
    if (sale.hasMissingCost || !Number.isFinite(rawCost) || rawCost < 0) {
      b.hasMissingCost = true;
    } else {
      b.cogs += rawCost;
    }
  }

  for (const inc of otherIncomes) {
    const dk = safeTimestampToDateKey(inc.incomeDate || inc.date, inc.createdAt, timezone);
    if (!dk) continue;
    const b = buckets.get(dk.slice(0, 7));
    if (!b) continue;
    const amt = Number(inc.amount || 0);
    if (Number.isFinite(amt) && amt > 0) b.income += amt;
  }

  return orderedKeys.map((k) => {
    const b = buckets.get(k)!;
    b.estimatedNetProfit = b.hasMissingCost ? null : b.income - b.cogs - b.operatingExpenses;
    return b;
  });
}

/**
 * Checks if a candidate expense looks like an accidental duplicate of an
 * already recorded expense (same amount, date, category, and matching title or vendor).
 */
export function findPotentialDuplicateExpense<T extends ExpenseLike>(
  existing: readonly T[],
  candidate: {
    id?: string;
    amount: number;
    category: string;
    expenseDate: string;
    title: string;
    vendor?: string;
  },
): T | null {
  const targetAmt = Number(candidate.amount || 0);
  const targetDate = String(candidate.expenseDate || '').slice(0, 10);
  const targetCat = normalizeExpenseCategory(candidate.category);
  const targetTitle = candidate.title.trim().toLowerCase();
  if (!Number.isFinite(targetAmt) || targetAmt <= 0 || !targetDate) return null;

  for (const exp of existing) {
    if (candidate.id && exp.id === candidate.id) continue;
    if (String(exp.expenseDate || '').slice(0, 10) !== targetDate) continue;
    if (normalizeExpenseCategory(exp.category) !== targetCat) continue;
    if (Math.abs(Number(exp.amount || 0) - targetAmt) > 0.01) continue;
    const expTitle = String(exp.title || '').trim().toLowerCase();
    const expVendor = String(exp.vendor || '').trim().toLowerCase();
    const targetVendor = String(candidate.vendor || '').trim().toLowerCase();
    if (
      expTitle === targetTitle ||
      (targetVendor && expVendor && expVendor === targetVendor)
    ) {
      return exp;
    }
  }
  return null;
}

export interface ParsedExpenseDraft {
  title: string;
  amount: number | null;
  category: CanonicalExpenseCategory;
  paymentMethod: CanonicalExpensePaymentMethod | 'credit';
  vendor: string;
  expenseDate: string;
  currency: string;
  notes: string;
  reference?: string;
  confidence: 'high' | 'medium' | 'low';
  needsConfirmation: true;
  source: ExpenseInputSource;
}

const SWAHILI_NUMBER_WORDS: Record<string, number> = {
  moja: 1,
  mbili: 2,
  tatu: 3,
  nne: 4,
  tano: 5,
  sita: 6,
  saba: 7,
  nane: 8,
  tisa: 9,
  kumi: 10,
  ishirini: 20,
  thelathini: 30,
  arobaini: 40,
  hamsini: 50,
  sitini: 60,
  sabini: 70,
  themanini: 80,
  tisini: 90,
};

function parseSpokenAmount(text: string): number | null {
  // Collapse comma and space thousands separators (e.g., "20,000", "1 500 000 000")
  const lower = text
    .toLowerCase()
    .replace(/,/g, '')
    .replace(/(\d)\s+(?=\d{3}(?:\D|$))/g, '$1');

  // Numeric with shorthand suffix: 50k, 1.5m, 50000/=
  const kMatch = lower.match(/\b(\d+(?:\.\d+)?)\s*(k|elfu)\b/);
  if (kMatch) {
    return Math.round(Number(kMatch[1]) * 1000);
  }
  const mMatch = lower.match(/\b(\d+(?:\.\d+)?)\s*(m|milioni|million)\b/);
  if (mMatch) {
    return Math.round(Number(mMatch[1]) * 1_000_000);
  }
  // Swahili "elfu <word>" e.g. "elfu hamsini", "elfu ishirini na tano"
  const swElfu = lower.match(/\belfu\s+([a-z]+)(?:\s+na\s+([a-z]+))?\b/);
  if (swElfu) {
    const first = SWAHILI_NUMBER_WORDS[swElfu[1]];
    const second = swElfu[2] ? SWAHILI_NUMBER_WORDS[swElfu[2]] || 0 : 0;
    if (first) return (first + second) * 1000;
  }
  // Swahili "laki <word/num>"
  const lakiNum = lower.match(/\blaki\s+(\d+(?:\.\d+)?)\b/);
  if (lakiNum) {
    return Math.round(Number(lakiNum[1]) * 100_000);
  }
  const lakiWord = lower.match(/\blaki\s+([a-z]+)\b/);
  if (lakiWord && SWAHILI_NUMBER_WORDS[lakiWord[1]]) {
    return SWAHILI_NUMBER_WORDS[lakiWord[1]] * 100_000;
  }

  // Plain integer/decimal amount up to 13 digits (supports trillion-scale entries; ignore 4-digit years when another number exists)
  const numericMatches = [...lower.matchAll(/\b(\d{2,13}(?:\.\d{1,2})?)\b/g)]
    .map((m) => Number(m[1]))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (numericMatches.length > 0) {
    const nonYear = numericMatches.find((n) => n < 1900 || n > 2100);
    return nonYear ?? numericMatches[0];
  }
  // Single-digit amount only when explicitly paired with currency marker (e.g., "usd 5", "5 dollars")
  const currencySingle = lower.match(/(?:tzs|kes|ugx|usd|eur|gbp|shilingi|tsh)\s*(\d(?:\.\d{1,2})?)\b|\b(\d(?:\.\d{1,2})?)\s*(?:usd|eur|gbp|dollars?|euros?|shilingi)\b/);
  if (currencySingle) {
    const n = Number(currencySingle[1] || currencySingle[2]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

/**
 * Deterministic parser for Kiswahili, English, and French spoken expense
 * commands. Always returns `needsConfirmation: true` — callers MUST let the
 * user review and confirm before writing to Firestore.
 */
export function parseKiswahiliVoiceExpenseFallback(
  transcript: string,
  defaultCurrency = 'TZS',
  todayIso?: string,
): ParsedExpenseDraft {
  const clean = String(transcript || '').trim();
  const lower = clean.toLowerCase();
  const expenseDate =
    todayIso && /^\d{4}-\d{2}-\d{2}$/.test(todayIso)
      ? todayIso
      : getLocalDateKey(new Date(), 'Africa/Dar_es_Salaam');

  // Category detection (SW + EN + FR)
  let category: CanonicalExpenseCategory = 'other';
  if (/\b(umeme na maji|maji na umeme|electricity and water|water and electricity)\b/.test(lower)) {
    category = 'utilities';
  } else if (/\b(umeme|luku|tanesco|electric|electricity|power|électricit|electricit)\b/.test(lower)) {
    category = 'electricity';
  } else if (/\b(maji|dawasa|water|eau)\b/.test(lower)) {
    category = 'water';
  } else if (/\b(intaneti|internet|wifi|bando|bundle|data|mawasiliano|communication|airtel(?!\s*money)|vodacom|tigo(?!\s*pesa)|halotel)\b/.test(lower)) {
    category = 'internet';
  } else if (/\b(mafuta|petrol|diesel|fuel|carburant|shell|totalenergies|oryx|puma)\b/.test(lower)) {
    category = 'fuel';
  } else if (/\b(kodi ya duka|kodi ya nyumba|pango|rent|loyer)\b/.test(lower)) {
    category = 'rent';
  } else if (/\b(kodi ya serikali|tra|vat|tax|taxes|ushuru|impôt|impot)\b/.test(lower)) {
    category = 'taxes';
  } else if (/\b(leseni|license|licence|permit|permis|brela)\b/.test(lower)) {
    category = 'licenses';
  } else if (/\b(mshahara|mishahara|salary|salaries|payroll|wages|salaire|salaires)\b/.test(lower)) {
    category = 'salaries';
  } else if (/\b(matangazo|advertising|marketing|ads|promo|publicité|publicite|facebook|instagram|tiktok)\b/.test(lower)) {
    category = 'advertising';
  } else if (/\b(usafiri|nauli|transport|bodaboda|boda|uber|bolt|taxi|delivery|courier)\b/.test(lower)) {
    category = 'transport';
  } else if (/\b(ukarabati|matengenezo|repair|repairs|maintenance|fundi|réparation|reparation)\b/.test(lower)) {
    category = 'repairs';
  } else if (/\b(vifungashio|mifuko|packaging|emballage|boxes|cartons)\b/.test(lower)) {
    category = 'packaging';
  } else if (/\b(vifaa vya ofisi|matumizi ya ofisi|office supplies|vifaa|stationery|supplies|fournitures)\b/.test(lower)) {
    category = 'supplies';
  } else if (/\b(mzigo|manunuzi ya mzigo|inventory|stock purchase|achats stock)\b/.test(lower)) {
    category = 'inventory_purchase';
  } else if (/\b(mashine|equipment|équipement|equipement)\b/.test(lower)) {
    category = 'equipment';
  } else if (/\bkodi\b/.test(lower)) {
    category = 'rent';
  }

  // Payment method detection (distinguishing M-Pesa & Tigo Pesa clearly)
  let paymentMethod: ParsedExpenseDraft['paymentMethod'] = 'cash';
  if (/\b(m-?pesa|mpesa)\b/.test(lower)) {
    paymentMethod = 'mpesa';
  } else if (/\b(tigo ?pesa|tigopesa|mixx by yas)\b/.test(lower)) {
    paymentMethod = 'tigo_pesa';
  } else if (/\b(airtel ?money|halo ?pesa|mobile money|simu|lipa namba)\b/.test(lower)) {
    paymentMethod = 'mobile_money';
  } else if (/\b(benki|bank|crdb|nmb|nbc|equity|transfer|virement|banque)\b/.test(lower)) {
    paymentMethod = 'bank_transfer';
  } else if (/\b(kadi|card|visa|mastercard|carte)\b/.test(lower)) {
    paymentMethod = 'card';
  } else if (/\b(mkopo|deni|credit|crédit)\b/.test(lower)) {
    paymentMethod = 'credit';
  }

  const amount = parseSpokenAmount(clean);

  // Date relative hint
  let resolvedDate = expenseDate;
  if (/\b(jana|yesterday|hier)\b/.test(lower)) {
    resolvedDate = shiftDateKey(expenseDate, -1);
  }

  const defaultTitles: Record<CanonicalExpenseCategory, string> = {
    rent: 'Kodi / Rent',
    salaries: 'Mishahara / Salaries',
    payroll: 'Payroll',
    electricity: 'Umeme / Electricity',
    water: 'Maji / Water',
    internet: 'Intaneti / Internet',
    transport: 'Usafiri / Transport',
    fuel: 'Mafuta / Fuel',
    advertising: 'Matangazo / Advertising',
    marketing: 'Marketing',
    supplies: 'Vifaa / Supplies',
    repairs: 'Ukarabati / Repairs',
    taxes: 'Kodi ya Serikali / Taxes',
    taxes_fees: 'Taxes & Fees',
    tax_payment: 'Tax Payment',
    licenses: 'Leseni / Licenses',
    packaging: 'Vifungashio / Packaging',
    utilities: 'Utilities',
    equipment: 'Equipment',
    inventory_purchase: 'Manunuzi ya Mzigo / Inventory Purchase',
    other: 'Matumizi / Expense',
  };

  return {
    title: clean.length > 0 && clean.length <= 80 ? clean : defaultTitles[category],
    amount,
    category,
    paymentMethod,
    vendor: '',
    expenseDate: resolvedDate,
    currency: defaultCurrency || 'TZS',
    notes: clean,
    confidence: amount !== null && category !== 'other' ? 'medium' : 'low',
    needsConfirmation: true,
    source: 'voice',
  };
}
