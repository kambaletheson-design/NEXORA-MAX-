import type {
  BusinessNotification,
  Customer,
  DebtPaymentRecord,
  DebtRecord,
  Expense,
  Product,
  Purchase,
  Sale,
  StockMovementRecord,
} from '../src/types/domain.js';
import type { BusinessBrainSnapshot } from './businessBrainEngine.js';
import { safeRoundCurrency } from './inventoryHelpers.js';
import {
  extractTimestampValueMs,
  getTzDateKey,
  resolveSaleDateKey,
} from './salesAggregation.js';
import {
  addDaysToIsoDate,
  getWeeklyCycleBounds,
  resolveRecordDateKey,
  resolveWeeklyCycleTimezone,
} from './weeklyCycleEngine.js';

export type InfoCenterPeriod = 'today' | 'week' | 'month';
export type InfoCenterCategory =
  | 'all'
  | 'sales'
  | 'debts'
  | 'inventory'
  | 'customers'
  | 'ai';

export type InfoCenterSeverity = 'critical' | 'warning' | 'upcoming' | 'info' | 'success';

export interface LiveBusinessInfoItem {
  id: string;
  source: 'persisted' | 'live_alert' | 'event' | 'ai_brain';
  persistedNotification?: BusinessNotification;
  category: Exclude<InfoCenterCategory, 'all'>;
  severity: InfoCenterSeverity;
  title: string;
  message: string;
  dateKey: string;
  timestampMs: number;
  timestampIso: string;
  route: string;
  metricLabel?: string;
  dueDate?: string;
  recommendedAction?: string;
  aiExplanation?: string;
  isRead: boolean;
  businessId: string;
}

export interface LiveBusinessInfoCenterData {
  period: InfoCenterPeriod;
  periodStartDate: string;
  periodEndDate: string;
  timezone: string;
  items: LiveBusinessInfoItem[];
  countsByCategory: Record<InfoCenterCategory, number>;
  unreadPersistedCount: number;
  periodSalesRevenue: number;
  periodSalesCount: number;
  periodExpensesTotal: number;
  periodDebtPaymentsTotal: number;
  openCustomerDebtsTotal: number;
  overdueDebtsCount: number;
  lowStockCount: number;
}

export interface WeeklyProductMetric {
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  unitsSold: number;
  prevUnitsSold: number;
  unitsDelta: number;
  unitsDeltaPct: number | null;
  revenue: number;
  prevRevenue: number;
  revenueDelta: number;
  revenueDeltaPct: number | null;
  shareOfRevenuePct: number;
  rank: number;
  prevRank: number | null;
  rankDelta: number | null;
  currentStock: number | null;
  minStockLevel: number | null;
  needsRestock: boolean;
  stockStatus: 'out' | 'low' | 'velocity_risk' | 'healthy' | 'untracked';
  daysOfCover: number | null;
  trend: 'rising' | 'declining' | 'steady' | 'new';
}

export interface WeeklyDayComparison {
  dateKey: string;
  prevDateKey: string;
  dayIndex: number; // 0 = Mon .. 6 = Sun
  revenue: number;
  prevRevenue: number;
  unitsSold: number;
  prevUnitsSold: number;
  salesCount: number;
}

export interface WeeklyWeekOption {
  offset: number;
  weekStartDate: string;
  weekEndDate: string;
}

export interface WeeklyProductsAnalysis {
  businessId: string;
  timezone: string;
  weekStartDate: string;
  weekEndDate: string;
  prevWeekStartDate: string;
  prevWeekEndDate: string;
  weekOffset: number;
  hasCurrentSales: boolean;
  hasPreviousSales: boolean;
  totalRevenue: number;
  prevTotalRevenue: number;
  revenueDelta: number;
  revenueDeltaPct: number | null;
  totalUnitsSold: number;
  prevTotalUnitsSold: number;
  unitsDelta: number;
  unitsDeltaPct: number | null;
  salesCount: number;
  prevSalesCount: number;
  distinctProductsSold: number;
  topProducts: WeeklyProductMetric[];
  decliningProducts: WeeklyProductMetric[];
  restockProducts: WeeklyProductMetric[];
  dailyComparison: WeeklyDayComparison[];
  availableWeeks: WeeklyWeekOption[];
}

function round1(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10) / 10;
}

function computeDeltaPct(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? null : 0;
  return round1(((current - previous) / previous) * 100);
}

function normalizeBizFilter<T extends { businessId?: string }>(
  records: T[] | undefined,
  businessId: string,
): T[] {
  if (!Array.isArray(records) || !businessId) return [];
  return records.filter((r) => r && r.businessId === businessId);
}

function mapNotificationCategory(
  category: BusinessNotification['category'],
): Exclude<InfoCenterCategory, 'all'> {
  if (
    category === 'low_stock' ||
    category === 'stock_forecast' ||
    category === 'expiring_stock'
  ) {
    return 'inventory';
  }
  if (
    category === 'debt_alert' ||
    category === 'customer_debt' ||
    category === 'payable_debt' ||
    category === 'upcoming_payment' ||
    category === 'payment_alert'
  ) {
    return 'debts';
  }
  if (
    category === 'sales_report' ||
    category === 'sales_performance' ||
    category === 'daily_summary' ||
    category === 'business_report'
  ) {
    return 'sales';
  }
  if (category === 'key_activity') {
    return 'customers';
  }
  return 'ai';
}

function toTimestampIsoAndMs(value: unknown, fallbackDateKey: string): { ms: number; iso: string } {
  const ms = extractTimestampValueMs(value);
  if (ms > 0) {
    return { ms, iso: new Date(ms).toISOString() };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(fallbackDateKey)) {
    const fallbackMs = Date.parse(`${fallbackDateKey}T09:00:00Z`);
    if (Number.isFinite(fallbackMs)) {
      return { ms: fallbackMs, iso: new Date(fallbackMs).toISOString() };
    }
  }
  return { ms: 0, iso: fallbackDateKey };
}

function getPeriodBounds(
  period: InfoCenterPeriod,
  referenceDate: Date,
  timezone: string,
): { startDate: string; endDate: string; todayDate: string } {
  const safeTz = resolveWeeklyCycleTimezone(timezone);
  const todayDate = getTzDateKey(referenceDate, safeTz);
  if (period === 'today') {
    return { startDate: todayDate, endDate: todayDate, todayDate };
  }
  if (period === 'week') {
    const bounds = getWeeklyCycleBounds(referenceDate, safeTz);
    return { startDate: bounds.weekStartDate, endDate: bounds.weekEndDate, todayDate };
  }
  const monthPrefix = todayDate.slice(0, 7);
  return {
    startDate: `${monthPrefix}-01`,
    endDate: todayDate,
    todayDate,
  };
}

function inDateRange(dateKey: string, start: string, end: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return false;
  return dateKey >= start && dateKey <= end;
}

export function buildWeeklyOptions(
  referenceDate: Date = new Date(),
  timezone?: string | null,
  count = 8,
): WeeklyWeekOption[] {
  const safeTz = resolveWeeklyCycleTimezone(timezone);
  const current = getWeeklyCycleBounds(referenceDate, safeTz);
  const options: WeeklyWeekOption[] = [];
  for (let i = 0; i < count; i += 1) {
    const offset = -i;
    const weekStartDate = addDaysToIsoDate(current.weekStartDate, offset * 7);
    const weekEndDate = addDaysToIsoDate(weekStartDate, 6);
    options.push({ offset, weekStartDate, weekEndDate });
  }
  return options;
}

/**
 * Computes real Weekly Top Products ("BIDHAA ZINAZOFANYA VIZURI KILA WIKI")
 * strictly scoped to `businessId` using timezone-aware Monday–Sunday boundaries.
 */
export function computeWeeklyProductsAnalysis(params: {
  businessId: string;
  timezone?: string | null;
  sales: Sale[];
  products: Product[];
  weekOffset?: number;
  referenceDate?: Date;
}): WeeklyProductsAnalysis {
  const {
    businessId,
    timezone,
    sales,
    products,
    weekOffset = 0,
    referenceDate = new Date(),
  } = params;

  const safeTz = resolveWeeklyCycleTimezone(timezone);
  const safeOffset = Math.min(0, Math.trunc(weekOffset));
  const currentBounds = getWeeklyCycleBounds(referenceDate, safeTz);
  const weekStartDate = addDaysToIsoDate(currentBounds.weekStartDate, safeOffset * 7);
  const weekEndDate = addDaysToIsoDate(weekStartDate, 6);
  const prevWeekStartDate = addDaysToIsoDate(weekStartDate, -7);
  const prevWeekEndDate = addDaysToIsoDate(weekStartDate, -1);

  const bizSales = normalizeBizFilter(sales, businessId);
  const bizProducts = normalizeBizFilter(products, businessId).filter(
    (p) => p.status !== 'archived',
  );

  const productById = new Map<string, Product>();
  const productBySku = new Map<string, Product>();
  for (const p of bizProducts) {
    productById.set(p.id, p);
    if (p.sku) productBySku.set(p.sku.trim().toLowerCase(), p);
  }

  interface AggBucket {
    productId: string;
    productName: string;
    sku: string;
    unit: string;
    unitsSold: number;
    prevUnitsSold: number;
    revenue: number;
    prevRevenue: number;
  }

  const buckets = new Map<string, AggBucket>();
  const dayMap = new Map<string, WeeklyDayComparison>();
  for (let i = 0; i < 7; i += 1) {
    const dk = addDaysToIsoDate(weekStartDate, i);
    const pdk = addDaysToIsoDate(prevWeekStartDate, i);
    dayMap.set(dk, {
      dateKey: dk,
      prevDateKey: pdk,
      dayIndex: i,
      revenue: 0,
      prevRevenue: 0,
      unitsSold: 0,
      prevUnitsSold: 0,
      salesCount: 0,
    });
  }
  const prevDayLookup = new Map<string, WeeklyDayComparison>();
  for (const entry of dayMap.values()) {
    prevDayLookup.set(entry.prevDateKey, entry);
  }

  let totalRevenue = 0;
  let prevTotalRevenue = 0;
  let totalUnitsSold = 0;
  let prevTotalUnitsSold = 0;
  let salesCount = 0;
  let prevSalesCount = 0;

  const ensureBucket = (
    productId: string,
    productName: string,
    sku: string,
    unit: string,
  ): AggBucket => {
    const key = productId || `name:${(productName || '').trim().toLowerCase()}`;
    const existing = buckets.get(key);
    if (existing) return existing;
    const prod =
      productById.get(productId) ||
      (sku ? productBySku.get(sku.trim().toLowerCase()) : undefined);
    const created: AggBucket = {
      productId: prod?.id || productId || key,
      productName: prod?.name || productName || 'Unnamed Product',
      sku: prod?.sku || sku || '',
      unit: prod?.unit || unit || 'pcs',
      unitsSold: 0,
      prevUnitsSold: 0,
      revenue: 0,
      prevRevenue: 0,
    };
    buckets.set(key, created);
    return created;
  };

  for (const sale of bizSales) {
    const dateKey = resolveSaleDateKey(sale, safeTz);
    const isCurrent = inDateRange(dateKey, weekStartDate, weekEndDate);
    const isPrev = inDateRange(dateKey, prevWeekStartDate, prevWeekEndDate);
    if (!isCurrent && !isPrev) continue;

    const saleRevenue = Number(sale.totalAmount) || 0;
    const items = Array.isArray(sale.items) ? sale.items : [];
    const saleItemsSum = items.reduce(
      (sum, it) => sum + (Number(it.lineTotal) || (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0)),
      0,
    );

    if (isCurrent) {
      totalRevenue += saleRevenue;
      salesCount += 1;
      const day = dayMap.get(dateKey);
      if (day) {
        day.revenue += saleRevenue;
        day.salesCount += 1;
      }
    } else {
      prevTotalRevenue += saleRevenue;
      prevSalesCount += 1;
      const day = prevDayLookup.get(dateKey);
      if (day) {
        day.prevRevenue += saleRevenue;
      }
    }

    for (const item of items) {
      const qty = Math.max(0, Number(item.quantity) || 0);
      const rawLine =
        Number(item.lineTotal) || qty * (Number(item.unitPrice) || 0);
      // Proportionally allocate sale-level discount/tax when present
      const lineRevenue =
        saleItemsSum > 0 && saleRevenue > 0
          ? rawLine * (saleRevenue / saleItemsSum)
          : rawLine;

      const b = ensureBucket(
        item.productId || '',
        item.productName || '',
        item.sku || '',
        item.unit || 'pcs',
      );

      if (isCurrent) {
        b.unitsSold += qty;
        b.revenue += lineRevenue;
        totalUnitsSold += qty;
        const day = dayMap.get(dateKey);
        if (day) day.unitsSold += qty;
      } else {
        b.prevUnitsSold += qty;
        b.prevRevenue += lineRevenue;
        prevTotalUnitsSold += qty;
        const day = prevDayLookup.get(dateKey);
        if (day) day.prevUnitsSold += qty;
      }
    }
  }

  // Previous week rank lookup (by revenue)
  const prevSorted = [...buckets.values()]
    .filter((b) => b.prevRevenue > 0 || b.prevUnitsSold > 0)
    .sort((a, b) => b.prevRevenue - a.prevRevenue || b.prevUnitsSold - a.prevUnitsSold);
  const prevRankMap = new Map<string, number>();
  prevSorted.forEach((b, idx) => prevRankMap.set(b.productId, idx + 1));

  // Current week active products ranked by revenue
  const activeCurrent = [...buckets.values()]
    .filter((b) => b.unitsSold > 0 || b.revenue > 0)
    .sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold);

  const curRankMap = new Map<string, number>();
  activeCurrent.forEach((b, idx) => curRankMap.set(b.productId, idx + 1));

  const safeTotalRevenue = safeRoundCurrency(totalRevenue);
  const safePrevTotalRevenue = safeRoundCurrency(prevTotalRevenue);

  const elapsedDaysInWeek =
    safeOffset === 0
      ? Math.max(
          1,
          Math.min(
            7,
            Math.floor(
              (Date.parse(`${currentBounds.referenceDateKey}T12:00:00Z`) -
                Date.parse(`${weekStartDate}T12:00:00Z`)) /
                86_400_000,
            ) + 1,
          ),
        )
      : 7;

  const toMetric = (b: AggBucket): WeeklyProductMetric => {
    const prod = productById.get(b.productId) || (b.sku ? productBySku.get(b.sku.toLowerCase()) : undefined);
    const currentStock = prod ? Number(prod.quantity) || 0 : null;
    const minStockLevel = prod ? Number(prod.minStockLevel) || 0 : null;
    const avgDailySold = b.unitsSold / elapsedDaysInWeek;
    const daysOfCover =
      currentStock !== null && avgDailySold > 0
        ? Math.max(0, Math.round(currentStock / avgDailySold))
        : null;

    let stockStatus: WeeklyProductMetric['stockStatus'] = 'untracked';
    if (currentStock !== null && minStockLevel !== null) {
      if (currentStock <= 0) stockStatus = 'out';
      else if (currentStock <= minStockLevel) stockStatus = 'low';
      else if (daysOfCover !== null && daysOfCover <= 7) stockStatus = 'velocity_risk';
      else stockStatus = 'healthy';
    }

    const rev = safeRoundCurrency(b.revenue);
    const prevRev = safeRoundCurrency(b.prevRevenue);
    const revDelta = safeRoundCurrency(rev - prevRev);
    const unitsDelta = round1(b.unitsSold - b.prevUnitsSold);
    const unitsDeltaPct = computeDeltaPct(b.unitsSold, b.prevUnitsSold);
    const revDeltaPct = computeDeltaPct(rev, prevRev);
    const rank = curRankMap.get(b.productId) || 0;
    const prevRank = prevRankMap.get(b.productId) ?? null;
    const rankDelta = rank > 0 && prevRank !== null ? prevRank - rank : null;

    let trend: WeeklyProductMetric['trend'] = 'steady';
    if (prevRev <= 0 && b.prevUnitsSold <= 0 && (rev > 0 || b.unitsSold > 0)) {
      trend = 'new';
    } else if (revDeltaPct !== null && revDeltaPct >= 10) {
      trend = 'rising';
    } else if (revDeltaPct !== null && revDeltaPct <= -10) {
      trend = 'declining';
    } else if (unitsDelta < 0) {
      trend = 'declining';
    } else if (unitsDelta > 0) {
      trend = 'rising';
    }

    return {
      productId: b.productId,
      productName: b.productName,
      sku: b.sku,
      unit: b.unit,
      unitsSold: round1(b.unitsSold),
      prevUnitsSold: round1(b.prevUnitsSold),
      unitsDelta,
      unitsDeltaPct,
      revenue: rev,
      prevRevenue: prevRev,
      revenueDelta: revDelta,
      revenueDeltaPct: revDeltaPct,
      shareOfRevenuePct:
        safeTotalRevenue > 0 ? round1((rev / safeTotalRevenue) * 100) : 0,
      rank,
      prevRank,
      rankDelta,
      currentStock,
      minStockLevel,
      needsRestock:
        stockStatus === 'out' || stockStatus === 'low' || stockStatus === 'velocity_risk',
      stockStatus,
      daysOfCover,
      trend,
    };
  };

  const topProducts = activeCurrent.map(toMetric);

  const decliningProducts = [...buckets.values()]
    .filter((b) => b.prevRevenue > 0 || b.prevUnitsSold > 0)
    .map(toMetric)
    .filter((m) => m.revenueDelta < 0 || m.unitsDelta < 0)
    .sort((a, b) => a.revenueDelta - b.revenueDelta || a.unitsDelta - b.unitsDelta);

  // Restock queue: active low/out-of-stock products + velocity-risk top sellers
  const restockMap = new Map<string, WeeklyProductMetric>();
  for (const m of topProducts) {
    if (m.needsRestock) restockMap.set(m.productId, m);
  }
  for (const p of bizProducts) {
    const qty = Number(p.quantity) || 0;
    const minStock = Number(p.minStockLevel) || 0;
    if (qty <= 0 || qty <= minStock) {
      if (!restockMap.has(p.id)) {
        const b = buckets.get(p.id);
        restockMap.set(p.id, {
          productId: p.id,
          productName: p.name,
          sku: p.sku || '',
          unit: p.unit || 'pcs',
          unitsSold: round1(b?.unitsSold || 0),
          prevUnitsSold: round1(b?.prevUnitsSold || 0),
          unitsDelta: round1((b?.unitsSold || 0) - (b?.prevUnitsSold || 0)),
          unitsDeltaPct: computeDeltaPct(b?.unitsSold || 0, b?.prevUnitsSold || 0),
          revenue: safeRoundCurrency(b?.revenue || 0),
          prevRevenue: safeRoundCurrency(b?.prevRevenue || 0),
          revenueDelta: safeRoundCurrency((b?.revenue || 0) - (b?.prevRevenue || 0)),
          revenueDeltaPct: computeDeltaPct(b?.revenue || 0, b?.prevRevenue || 0),
          shareOfRevenuePct: 0,
          rank: 0,
          prevRank: prevRankMap.get(p.id) ?? null,
          rankDelta: null,
          currentStock: qty,
          minStockLevel: minStock,
          needsRestock: true,
          stockStatus: qty <= 0 ? 'out' : 'low',
          daysOfCover: null,
          trend: 'steady',
        });
      }
    }
  }

  const restockProducts = [...restockMap.values()].sort((a, b) => {
    const rankStatus = (s: WeeklyProductMetric['stockStatus']) =>
      s === 'out' ? 0 : s === 'low' ? 1 : 2;
    return (
      rankStatus(a.stockStatus) - rankStatus(b.stockStatus) ||
      b.unitsSold - a.unitsSold ||
      (a.currentStock ?? 0) - (b.currentStock ?? 0)
    );
  });

  const dailyComparison = [...dayMap.values()].map((d) => ({
    ...d,
    revenue: safeRoundCurrency(d.revenue),
    prevRevenue: safeRoundCurrency(d.prevRevenue),
    unitsSold: round1(d.unitsSold),
    prevUnitsSold: round1(d.prevUnitsSold),
  }));

  return {
    businessId,
    timezone: safeTz,
    weekStartDate,
    weekEndDate,
    prevWeekStartDate,
    prevWeekEndDate,
    weekOffset: safeOffset,
    hasCurrentSales: salesCount > 0,
    hasPreviousSales: prevSalesCount > 0,
    totalRevenue: safeTotalRevenue,
    prevTotalRevenue: safePrevTotalRevenue,
    revenueDelta: safeRoundCurrency(safeTotalRevenue - safePrevTotalRevenue),
    revenueDeltaPct: computeDeltaPct(safeTotalRevenue, safePrevTotalRevenue),
    totalUnitsSold: round1(totalUnitsSold),
    prevTotalUnitsSold: round1(prevTotalUnitsSold),
    unitsDelta: round1(totalUnitsSold - prevTotalUnitsSold),
    unitsDeltaPct: computeDeltaPct(totalUnitsSold, prevTotalUnitsSold),
    salesCount,
    prevSalesCount,
    distinctProductsSold: activeCurrent.length,
    topProducts,
    decliningProducts,
    restockProducts,
    dailyComparison,
    availableWeeks: buildWeeklyOptions(referenceDate, safeTz, 8),
  };
}

/**
 * Builds the live, deduplicated "TAARIFA ZA BIASHARA" Business Information Center feed
 * from real Firebase-synced workspace records & notifications — zero mock data.
 */
export function buildLiveBusinessInfoCenter(params: {
  businessId: string;
  timezone?: string | null;
  period: InfoCenterPeriod;
  businessNotifications: BusinessNotification[];
  smartAlerts?: BusinessNotification[];
  sales: Sale[];
  expenses: Expense[];
  products: Product[];
  purchases: Purchase[];
  customers: Customer[];
  debts: DebtRecord[];
  debtPayments: DebtPaymentRecord[];
  stockMovements: StockMovementRecord[];
  brainSnapshot?: BusinessBrainSnapshot | null;
  formatMoney: (amount: number) => string;
  language?: string;
  referenceDate?: Date;
}): LiveBusinessInfoCenterData {
  const {
    businessId,
    timezone,
    period,
    businessNotifications,
    smartAlerts = [],
    sales,
    expenses,
    products,
    purchases,
    customers,
    debts,
    debtPayments,
    stockMovements,
    brainSnapshot,
    formatMoney,
    language = 'en',
    referenceDate = new Date(),
  } = params;

  const baseLang = (language || 'en').toLowerCase().split(/[-_]/)[0];
  const safeTz = resolveWeeklyCycleTimezone(timezone);
  const { startDate, endDate, todayDate } = getPeriodBounds(period, referenceDate, safeTz);

  const bizNotifs = normalizeBizFilter(businessNotifications, businessId);
  const bizSmart = normalizeBizFilter(smartAlerts, businessId);
  const bizSales = normalizeBizFilter(sales, businessId);
  const bizExpenses = normalizeBizFilter(expenses, businessId);
  const bizProducts = normalizeBizFilter(products, businessId).filter((p) => p.status !== 'archived');
  const bizPurchases = normalizeBizFilter(purchases, businessId);
  const bizCustomers = normalizeBizFilter(customers, businessId);
  const bizDebts = normalizeBizFilter(debts, businessId);
  const bizDebtPayments = normalizeBizFilter(debtPayments, businessId);
  const bizMovements = normalizeBizFilter(stockMovements, businessId);

  const seenIds = new Set<string>();
  const items: LiveBusinessInfoItem[] = [];

  // 1. Period financial rollups (strictly actual records)
  let periodSalesRevenue = 0;
  let periodSalesCount = 0;
  for (const s of bizSales) {
    const dk = resolveSaleDateKey(s, safeTz);
    if (inDateRange(dk, startDate, endDate)) {
      periodSalesRevenue += Number(s.totalAmount) || 0;
      periodSalesCount += 1;
    }
  }
  let periodExpensesTotal = 0;
  for (const ex of bizExpenses) {
    const dk = resolveRecordDateKey(ex.expenseDate, ex.createdAt, safeTz);
    if (inDateRange(dk, startDate, endDate)) {
      periodExpensesTotal += Number(ex.amount) || 0;
    }
  }
  let periodDebtPaymentsTotal = 0;
  for (const dp of bizDebtPayments) {
    const dk = resolveRecordDateKey(dp.paymentDate, dp.createdAt || dp.recordedAtIso, safeTz);
    if (inDateRange(dk, startDate, endDate)) {
      periodDebtPaymentsTotal += Number(dp.amountPaid) || 0;
    }
  }

  let openCustomerDebtsTotal = 0;
  let overdueDebtsCount = 0;
  for (const d of bizDebts) {
    const rem = Number(d.remainingBalance) || 0;
    if (d.status !== 'paid' && rem > 0) {
      if (d.debtType === 'customer') openCustomerDebtsTotal += rem;
      if (d.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(d.dueDate) && d.dueDate < todayDate) {
        overdueDebtsCount += 1;
      }
    }
  }
  for (const s of bizSales) {
    if (!s.linkedDebtId && (Number(s.balanceDue) || 0) > 0) {
      openCustomerDebtsTotal += Number(s.balanceDue) || 0;
      if (s.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(s.dueDate) && s.dueDate < todayDate) {
        overdueDebtsCount += 1;
      }
    }
  }

  const lowStockProducts = bizProducts.filter(
    (p) => (Number(p.quantity) || 0) <= (Number(p.minStockLevel) || 0),
  );

  // 2. Persisted Firestore notifications (supports real mark-as-read)
  const unreadPersistedCount = bizNotifs.filter((n) => !n.isRead && n.status !== 'dismissed').length;
  for (const n of bizNotifs) {
    if (n.status === 'dismissed') continue;
    const dk = resolveRecordDateKey(n.reportDate, n.updatedAt || n.createdAt, safeTz);
    const keepAlways = !n.isRead && (n.severity === 'critical' || n.severity === 'warning');
    if (!keepAlways && !inDateRange(dk, startDate, endDate)) continue;
    const ts = toTimestampIsoAndMs(n.updatedAt || n.createdAt, dk || todayDate);
    seenIds.add(n.id);
    items.push({
      id: n.id,
      source: 'persisted',
      persistedNotification: n,
      category: mapNotificationCategory(n.category),
      severity: n.severity,
      title: n.title,
      message: n.message,
      dateKey: dk || todayDate,
      timestampMs: ts.ms,
      timestampIso: ts.iso,
      route: n.route || '/alerts',
      metricLabel:
        typeof n.metricValue === 'number' && Number.isFinite(n.metricValue)
          ? n.currency
            ? formatMoney(n.metricValue)
            : n.metricValue.toLocaleString('en-US')
          : undefined,
      dueDate: n.dueDate,
      recommendedAction: n.recommendedAction,
      aiExplanation: n.aiExplanation,
      isRead: Boolean(n.isRead),
      businessId,
    });
  }

  // 3. Live smart alert candidates (if not already persisted)
  for (const al of bizSmart) {
    if (seenIds.has(al.id)) continue;
    const dk = resolveRecordDateKey(al.reportDate, al.updatedAt || al.createdAt, safeTz);
    const keepAlways = al.severity === 'critical' || al.severity === 'warning';
    if (!keepAlways && !inDateRange(dk, startDate, endDate)) continue;
    const ts = toTimestampIsoAndMs(al.updatedAt || al.createdAt, dk || todayDate);
    seenIds.add(al.id);
    items.push({
      id: al.id,
      source: 'live_alert',
      category: mapNotificationCategory(al.category),
      severity: al.severity,
      title: al.title,
      message: al.message,
      dateKey: dk || todayDate,
      timestampMs: ts.ms,
      timestampIso: ts.iso,
      route: al.route || '/alerts',
      metricLabel:
        typeof al.metricValue === 'number' && Number.isFinite(al.metricValue)
          ? al.currency
            ? formatMoney(al.metricValue)
            : al.metricValue.toLocaleString('en-US')
          : undefined,
      dueDate: al.dueDate,
      recommendedAction: al.recommendedAction,
      aiExplanation: al.aiExplanation,
      isRead: Boolean(al.isRead),
      businessId,
    });
  }

  // 4. Live debt payment receipts inside period
  for (const dp of bizDebtPayments.slice(0, 20)) {
    const dk = resolveRecordDateKey(dp.paymentDate, dp.createdAt || dp.recordedAtIso, safeTz);
    if (!inDateRange(dk, startDate, endDate)) continue;
    const id = `evt_dp_${dp.id}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const ts = toTimestampIsoAndMs(dp.createdAt || dp.recordedAtIso, dk);
    const isCustomer = dp.debtType === 'customer';
    items.push({
      id,
      source: 'event',
      category: 'debts',
      severity: 'success',
      title:
        baseLang === 'sw'
          ? isCustomer
            ? `Malipo ya deni yamepokelewa: ${dp.counterpartyName}`
            : `Malipo ya deni la msambazaji: ${dp.counterpartyName}`
          : baseLang === 'fr'
            ? `Paiement de dette reçu : ${dp.counterpartyName}`
            : isCustomer
              ? `Debt payment received: ${dp.counterpartyName}`
              : `Supplier payment recorded: ${dp.counterpartyName}`,
      message:
        baseLang === 'sw'
          ? `Imelipwa ${formatMoney(dp.amountPaid)} (${dp.paymentMethod}). Baki: ${formatMoney(dp.remainingBalanceAfter)}.`
          : baseLang === 'fr'
            ? `Montant payé : ${formatMoney(dp.amountPaid)} (${dp.paymentMethod}). Reste : ${formatMoney(dp.remainingBalanceAfter)}.`
            : `Paid ${formatMoney(dp.amountPaid)} via ${dp.paymentMethod}. Remaining balance: ${formatMoney(dp.remainingBalanceAfter)}.`,
      dateKey: dk,
      timestampMs: ts.ms,
      timestampIso: ts.iso,
      route: '/debts',
      metricLabel: formatMoney(dp.amountPaid),
      isRead: true,
      businessId,
    });
  }

  // 5. Live inventory movement / purchase updates inside period
  for (const mv of bizMovements.slice(0, 15)) {
    const dk = resolveRecordDateKey(undefined, mv.createdAt, safeTz);
    if (!inDateRange(dk, startDate, endDate)) continue;
    const id = `evt_mv_${mv.id}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const ts = toTimestampIsoAndMs(mv.createdAt, dk);
    const deltaText = mv.quantityChange > 0 ? `+${mv.quantityChange}` : `${mv.quantityChange}`;
    items.push({
      id,
      source: 'event',
      category: 'inventory',
      severity: mv.newQuantity <= 0 ? 'warning' : 'info',
      title:
        baseLang === 'sw'
          ? `Mabadiliko ya stoo: ${mv.productName} (${deltaText})`
          : baseLang === 'fr'
            ? `Mise à jour de stock : ${mv.productName} (${deltaText})`
            : `Inventory update: ${mv.productName} (${deltaText})`,
      message:
        baseLang === 'sw'
          ? `${mv.reason || mv.movementType}. Stoo imebadilika kutoka ${mv.previousQuantity} hadi ${mv.newQuantity}.`
          : baseLang === 'fr'
            ? `${mv.reason || mv.movementType}. Stock passé de ${mv.previousQuantity} à ${mv.newQuantity}.`
            : `${mv.reason || mv.movementType}. Stock moved from ${mv.previousQuantity} to ${mv.newQuantity}.`,
      dateKey: dk,
      timestampMs: ts.ms,
      timestampIso: ts.iso,
      route: '/inventory',
      metricLabel: `${mv.newQuantity}`,
      isRead: true,
      businessId,
    });
  }

  for (const pur of bizPurchases.slice(0, 10)) {
    const dk = resolveRecordDateKey(pur.purchaseDate, pur.createdAt, safeTz);
    if (!inDateRange(dk, startDate, endDate)) continue;
    const id = `evt_pur_${pur.id}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const ts = toTimestampIsoAndMs(pur.createdAt, dk);
    items.push({
      id,
      source: 'event',
      category: 'inventory',
      severity: 'info',
      title:
        baseLang === 'sw'
          ? `Manunuzi mapya: ${pur.productName}`
          : baseLang === 'fr'
            ? `Nouvel approvisionnement : ${pur.productName}`
            : `Purchase recorded: ${pur.productName}`,
      message:
        baseLang === 'sw'
          ? `Msambazaji: ${pur.supplierName} · Idadi: ${pur.quantity} · Jumla: ${formatMoney(pur.totalCost)}.`
          : baseLang === 'fr'
            ? `Fournisseur : ${pur.supplierName} · Quantité : ${pur.quantity} · Total : ${formatMoney(pur.totalCost)}.`
            : `Supplier: ${pur.supplierName} · Qty: ${pur.quantity} · Total: ${formatMoney(pur.totalCost)}.`,
      dateKey: dk,
      timestampMs: ts.ms,
      timestampIso: ts.iso,
      route: '/purchases',
      metricLabel: formatMoney(pur.totalCost),
      isRead: true,
      businessId,
    });
  }

  // 6. Important recent sales & new customer activity inside period
  const recentPeriodSales = bizSales
    .filter((s) => inDateRange(resolveSaleDateKey(s, safeTz), startDate, endDate))
    .slice(0, 6);
  for (const s of recentPeriodSales) {
    const dk = resolveSaleDateKey(s, safeTz);
    const id = `evt_sale_${s.id}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const ts = toTimestampIsoAndMs(s.createdAt, dk);
    items.push({
      id,
      source: 'event',
      category: 'sales',
      severity: s.paymentStatus === 'paid' ? 'success' : 'upcoming',
      title:
        baseLang === 'sw'
          ? `Mauzo mapya: ${s.customerName} (${s.invoiceNumber})`
          : baseLang === 'fr'
            ? `Nouvelle vente : ${s.customerName} (${s.invoiceNumber})`
            : `Sale recorded: ${s.customerName} (${s.invoiceNumber})`,
      message:
        baseLang === 'sw'
          ? `Jumla: ${formatMoney(s.totalAmount)} · Imelipwa: ${formatMoney(s.amountPaid)} · Hali: ${s.paymentStatus}.`
          : baseLang === 'fr'
            ? `Total : ${formatMoney(s.totalAmount)} · Payé : ${formatMoney(s.amountPaid)} · Statut : ${s.paymentStatus}.`
            : `Total: ${formatMoney(s.totalAmount)} · Paid: ${formatMoney(s.amountPaid)} · Status: ${s.paymentStatus}.`,
      dateKey: dk,
      timestampMs: ts.ms,
      timestampIso: ts.iso,
      route: '/sales',
      metricLabel: formatMoney(s.totalAmount),
      dueDate: s.balanceDue > 0 ? s.dueDate : undefined,
      isRead: true,
      businessId,
    });
  }

  for (const cust of bizCustomers.slice(0, 8)) {
    const dk = resolveRecordDateKey(undefined, cust.createdAt, safeTz);
    if (!inDateRange(dk, startDate, endDate)) continue;
    const id = `evt_cust_${cust.id}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const ts = toTimestampIsoAndMs(cust.createdAt, dk);
    items.push({
      id,
      source: 'event',
      category: 'customers',
      severity: 'info',
      title:
        baseLang === 'sw'
          ? `Mteja mpya amesajiliwa: ${cust.name}`
          : baseLang === 'fr'
            ? `Nouveau client ajouté : ${cust.name}`
            : `New customer registered: ${cust.name}`,
      message: [cust.phone, cust.location].filter(Boolean).join(' · ') || cust.name,
      dateKey: dk,
      timestampMs: ts.ms,
      timestampIso: ts.iso,
      route: '/crm',
      isRead: true,
      businessId,
    });
  }

  // 7. Grounded MY BUSINESS BRAIN recommendations (real data only)
  if (brainSnapshot && Array.isArray(brainSnapshot.growthAdvisor)) {
    for (const rec of brainSnapshot.growthAdvisor.slice(0, 4)) {
      const id = `ai_rec_${rec.id}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      const ts = toTimestampIsoAndMs(brainSnapshot.generatedAt, todayDate);
      items.push({
        id,
        source: 'ai_brain',
        category: 'ai',
        severity: rec.priority === 'high' ? 'warning' : 'info',
        title: rec.title,
        message: `${rec.observation} ${rec.supportingData}`.trim(),
        dateKey: todayDate,
        timestampMs: ts.ms,
        timestampIso: ts.iso,
        route: rec.route || '/ai',
        recommendedAction: rec.suggestedAction,
        aiExplanation: rec.whyItMatters,
        isRead: true,
        businessId,
      });
    }
  }

  // Sort: unread critical/warning first, then newest timestamp descending
  const sevWeight: Record<InfoCenterSeverity, number> = {
    critical: 0,
    warning: 1,
    upcoming: 2,
    info: 3,
    success: 4,
  };
  items.sort((a, b) => {
    if (a.isRead !== b.isRead) return a.isRead ? 1 : -1;
    if (!a.isRead && sevWeight[a.severity] !== sevWeight[b.severity]) {
      return sevWeight[a.severity] - sevWeight[b.severity];
    }
    return b.timestampMs - a.timestampMs;
  });

  const countsByCategory: Record<InfoCenterCategory, number> = {
    all: items.length,
    sales: 0,
    debts: 0,
    inventory: 0,
    customers: 0,
    ai: 0,
  };
  for (const item of items) {
    countsByCategory[item.category] += 1;
  }

  return {
    period,
    periodStartDate: startDate,
    periodEndDate: endDate,
    timezone: safeTz,
    items,
    countsByCategory,
    unreadPersistedCount,
    periodSalesRevenue: safeRoundCurrency(periodSalesRevenue),
    periodSalesCount,
    periodExpensesTotal: safeRoundCurrency(periodExpensesTotal),
    periodDebtPaymentsTotal: safeRoundCurrency(periodDebtPaymentsTotal),
    openCustomerDebtsTotal: safeRoundCurrency(openCustomerDebtsTotal),
    overdueDebtsCount,
    lowStockCount: lowStockProducts.length,
  };
}
