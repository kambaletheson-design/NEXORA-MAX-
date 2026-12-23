import {
  computeGrowthEngineSnapshot,
  type GrowthCoachRecommendation,
  type GrowthEngineSnapshot,
  type GrowthSeverity,
} from './growthEngine';
import type { CostReliabilityStatus } from './businessBrainEngine';
import {
  normalizeSupportedLanguage,
  type Customer,
  type DebtRecord,
  type Expense,
  type Income,
  type Product,
  type Purchase,
  type Sale,
  type SupportedLanguage,
} from '../src/types/domain';

export type GrowthRadarPeriod = 'daily' | 'weekly' | 'monthly';
export type GrowthRadarBasis = 'actual' | 'estimate';
export type GrowthRadarBriefingMode = 'morning' | 'evening';

export interface GrowthRadarPeriodMetrics {
  period: GrowthRadarPeriod;
  currentLabel: string;
  previousLabel: string;
  currentRevenue: number;
  previousRevenue: number;
  revenueDeltaPct: number | null;
  currentOrders: number;
  previousOrders: number;
  ordersDeltaPct: number | null;
  currentExpenses: number;
  previousExpenses: number;
  expensesDeltaPct: number | null;
  currentIncomes: number;
  previousIncomes: number;
  /** Verified net profit (sales COGS reliable + expenses). Null when cost data is missing or incomplete. */
  currentNetProfit: number | null;
  previousNetProfit: number | null;
  profitReliable: boolean;
  costedSalesCount: number;
  totalSalesCount: number;
}

export interface GrowthRadarDailyPoint {
  date: string;
  label: string;
  revenue: number;
  expenses: number;
  orders: number;
}

export interface GrowthRadarExpenseCategory {
  category: string;
  amount: number;
  sharePct: number;
  count: number;
}

export interface GrowthRadarProductSignal {
  productId: string;
  productName: string;
  currentStock: number;
  minStockLevel: number;
  unitsSoldCurrent: number;
  unitsSoldPrevious: number;
  revenueCurrent: number;
  revenuePrevious: number;
  growthPct: number | null;
  daysSinceLastSale: number | null;
  estimatedDaysOfCover: number | null;
  signalType: 'rising_demand' | 'slow_moving' | 'stock_shortage';
  severity: GrowthSeverity;
  basis: GrowthRadarBasis;
  reason: string;
  actionPath: string;
}

export interface GrowthRadarDebtItem {
  debtId: string;
  counterpartyName: string;
  debtType: 'customer' | 'supplier';
  remainingBalance: number;
  dueDate: string;
  daysUntilDue: number; // negative = overdue
  isOverdue: boolean;
  severity: GrowthSeverity;
  actionPath: string;
}

export interface GrowthRadarAnomaly {
  id: string;
  type: 'sales_spike' | 'sales_drop' | 'expense_spike' | 'large_expense' | 'stockout_cluster';
  severity: GrowthSeverity;
  basis: GrowthRadarBasis;
  title: string;
  description: string;
  evidence: string;
  metricValue: number | null;
  baselineValue: number | null;
  actionPath: string;
}

export interface GrowthRadarDataCompleteness {
  overallPct: number;
  salesDaysLast30: number;
  totalRecordedSales: number;
  activeProductsCount: number;
  productCostCoveragePct: number | null;
  expensesCountLast30: number;
  debtsWithDueDatePct: number | null;
  customersAttributedPct: number | null;
  gaps: Array<{
    id: string;
    label: string;
    actionPath: string;
  }>;
}

export interface GrowthRadarBriefingSection {
  id: 'sales' | 'expenses' | 'profit' | 'inventory' | 'debts' | 'recommendations';
  title: string;
  summary: string;
  highlightValue?: string;
  basis: GrowthRadarBasis;
  severity: GrowthSeverity;
  items: string[];
  actionPath: string;
}

export interface GrowthRadarBriefing {
  mode: GrowthRadarBriefingMode;
  language: SupportedLanguage;
  dateKey: string;
  headline: string;
  greeting: string;
  toneSummary: string;
  pushTitle: string;
  pushBody: string;
  sections: GrowthRadarBriefingSection[];
  generatedAtIso: string;
}

export interface GrowthRadarSnapshot {
  businessId: string;
  businessName: string;
  currency: string;
  timezone: string;
  language: SupportedLanguage;
  generatedAtIso: string;
  dateKeyToday: string;
  growthEngine: GrowthEngineSnapshot;
  costReliability: CostReliabilityStatus;
  periods: Record<GrowthRadarPeriod, GrowthRadarPeriodMetrics>;
  dailyTrend14: GrowthRadarDailyPoint[];
  expenseCategoriesMonth: GrowthRadarExpenseCategory[];
  risingDemand: GrowthRadarProductSignal[];
  slowMoving: GrowthRadarProductSignal[];
  stockShortages: GrowthRadarProductSignal[];
  debtRadar: {
    overdueReceivables: GrowthRadarDebtItem[];
    upcomingReceivables: GrowthRadarDebtItem[];
    overduePayables: GrowthRadarDebtItem[];
    upcomingPayables: GrowthRadarDebtItem[];
    totalOverdueReceivables: number;
    totalUpcomingReceivables: number;
    totalOverduePayables: number;
    totalUpcomingPayables: number;
  };
  anomalies: GrowthRadarAnomaly[];
  dataCompleteness: GrowthRadarDataCompleteness;
  actionableRecommendations: Array<
    GrowthCoachRecommendation & {
      basis: GrowthRadarBasis;
    }
  >;
  briefings: {
    morning: GrowthRadarBriefing;
    evening: GrowthRadarBriefing;
  };
  /** Privacy-safe verified aggregate snapshot for the server-side AI Advisor (zero raw phones/emails). */
  aiAdvisorContext: Record<string, unknown>;
}

const DAY_MS = 86_400_000;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function safeNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function pctDelta(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) {
    return null;
  }
  return round1(((current - previous) / previous) * 100);
}

function formatDateInTz(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback to UTC
  }
  return date.toISOString().slice(0, 10);
}

function shortDateLabel(dateKey: string, language: SupportedLanguage): string {
  const parsed = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return dateKey.slice(5);
  const locale = language === 'sw' ? 'sw-TZ' : language === 'fr' ? 'fr-FR' : 'en-US';
  try {
    return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(parsed);
  } catch {
    return dateKey.slice(5);
  }
}

function extractDateKey(value: unknown, timeZone: string): string | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return formatDateInTz(parsed, timeZone);
    return null;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatDateInTz(value, timeZone);
  }
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate?: unknown }).toDate === 'function') {
    try {
      const d = (value as { toDate: () => Date }).toDate();
      if (d instanceof Date && !Number.isNaN(d.getTime())) return formatDateInTz(d, timeZone);
    } catch {
      return null;
    }
  }
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    const secs = Number((value as { seconds?: unknown }).seconds);
    if (Number.isFinite(secs)) return formatDateInTz(new Date(secs * 1000), timeZone);
  }
  return null;
}

function addDaysToKey(dateKey: string, deltaDays: number): string {
  const base = new Date(`${dateKey}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + deltaDays);
  return base.toISOString().slice(0, 10);
}

function diffDaysKeys(aKey: string, bKey: string): number {
  const a = new Date(`${aKey}T12:00:00Z`).getTime();
  const b = new Date(`${bKey}T12:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((a - b) / DAY_MS);
}

function startOfWeekMonday(dateKey: string): string {
  const base = new Date(`${dateKey}T12:00:00Z`);
  const day = base.getUTCDay(); // 0=Sun..6=Sat
  const offset = day === 0 ? -6 : 1 - day;
  base.setUTCDate(base.getUTCDate() + offset);
  return base.toISOString().slice(0, 10);
}

function monthRange(dateKey: string): { start: string; end: string } {
  const [yStr, mStr] = dateKey.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${yStr}-${mStr}-01`,
    end: `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`,
  };
}

function prevMonthRange(dateKey: string): { start: string; end: string } {
  const [yStr, mStr] = dateKey.split('-');
  let y = Number(yStr);
  let m = Number(mStr) - 1;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  const mm = String(m).padStart(2, '0');
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${y}-${mm}-01`,
    end: `${y}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

function formatMoneySimple(amount: number, currency: string): string {
  const rounded = Math.round(amount);
  const formatted = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(rounded);
  return `${currency} ${formatted}`;
}

function isCompletedSale(sale: Sale): boolean {
  const st = String((sale as { status?: unknown }).status || 'completed').toLowerCase();
  return st !== 'void' && st !== 'cancelled' && st !== 'refunded';
}

function pickLocale(lang: SupportedLanguage, en: string, sw: string, fr: string): string {
  if (lang === 'sw') return sw;
  if (lang === 'fr') return fr;
  return en;
}

export function computeGrowthRadarSnapshot(params: {
  businessId: string;
  businessName: string;
  currency: string;
  timezone?: string;
  language?: string | null;
  referenceDate?: Date;
  products: Product[];
  sales: Sale[];
  expenses: Expense[];
  incomes: Income[];
  purchases: Purchase[];
  debts: DebtRecord[];
  customers: Customer[];
}): GrowthRadarSnapshot {
  const { businessId, businessName, currency } = params;
  const timezone = params.timezone?.trim() || 'Africa/Dar_es_Salaam';
  const lang = normalizeSupportedLanguage(params.language);
  const refDate = params.referenceDate ?? new Date();
  const todayKey = formatDateInTz(refDate, timezone);
  const yesterdayKey = addDaysToKey(todayKey, -1);

  // Strict businessId isolation across every input array
  const bizProducts = params.products.filter(
    (p) => p.businessId === businessId && p.status !== 'archived',
  );
  const bizSales = params.sales.filter(
    (s) => s.businessId === businessId && isCompletedSale(s),
  );
  const bizExpenses = params.expenses.filter((e) => e.businessId === businessId);
  const bizIncomes = params.incomes.filter((i) => i.businessId === businessId);
  const bizPurchases = params.purchases.filter((p) => p.businessId === businessId);
  const bizDebts = params.debts.filter((d) => d.businessId === businessId);
  const bizCustomers = params.customers.filter((c) => c.businessId === businessId);

  // Reuse existing Growth Engine for zero duplicated score/challenge/retention math
  const growthEngine = computeGrowthEngineSnapshot({
    businessId,
    businessName,
    currency,
    timezone,
    language: lang,
    referenceDate: refDate,
    products: bizProducts,
    sales: bizSales,
    expenses: bizExpenses,
    incomes: bizIncomes,
    purchases: bizPurchases,
    debts: bizDebts,
    customers: bizCustomers,
  });

  // Lookup map for product cost prices (costPrice / buyingPrice)
  const productById = new Map<string, Product>();
  const productCostById = new Map<string, number>();
  for (const p of bizProducts) {
    productById.set(p.id, p);
    const cp = safeNum(p.costPrice);
    if (cp > 0) productCostById.set(p.id, cp);
  }

  // Date-indexed helper for period sums
  const saleDateOf = (s: Sale): string =>
    extractDateKey(s.saleDate || s.createdAt, timezone) || todayKey;
  const expenseDateOf = (e: Expense): string =>
    extractDateKey(e.expenseDate || e.createdAt, timezone) || todayKey;
  const incomeDateOf = (i: Income): string =>
    extractDateKey(i.incomeDate || i.createdAt, timezone) || todayKey;

  const computeSaleCogs = (s: Sale): { cogs: number; fullyCosted: boolean } => {
    const items = Array.isArray(s.items) ? s.items : [];
    if (items.length === 0) return { cogs: 0, fullyCosted: false };
    let cogs = 0;
    let costedCount = 0;
    for (const item of items) {
      const qty = Math.max(0, safeNum(item.quantity));
      if (qty <= 0) continue;
      const itemCost = safeNum((item as { costPrice?: unknown; unitCost?: unknown }).costPrice ?? (item as { unitCost?: unknown }).unitCost);
      const fallbackCost = item.productId ? (productCostById.get(item.productId) ?? 0) : 0;
      const unitCost = itemCost > 0 ? itemCost : fallbackCost;
      if (unitCost > 0) {
        cogs += unitCost * qty;
        costedCount += 1;
      }
    }
    return {
      cogs,
      fullyCosted: costedCount === items.filter((it) => safeNum(it.quantity) > 0).length && costedCount > 0,
    };
  };

  const sumRange = (startKey: string, endKey: string) => {
    let revenue = 0;
    let orders = 0;
    let cogs = 0;
    let costedSalesCount = 0;
    let totalSalesCount = 0;
    for (const s of bizSales) {
      const dk = saleDateOf(s);
      if (dk >= startKey && dk <= endKey) {
        revenue += safeNum(s.totalAmount);
        orders += 1;
        totalSalesCount += 1;
        const c = computeSaleCogs(s);
        if (c.fullyCosted) {
          cogs += c.cogs;
          costedSalesCount += 1;
        }
      }
    }

    let expensesTotal = 0;
    for (const e of bizExpenses) {
      const dk = expenseDateOf(e);
      if (dk >= startKey && dk <= endKey) {
        expensesTotal += safeNum(e.amount);
      }
    }

    let incomesTotal = 0;
    for (const inc of bizIncomes) {
      const dk = incomeDateOf(inc);
      if (dk >= startKey && dk <= endKey) {
        incomesTotal += safeNum(inc.amount);
      }
    }

    const profitReliable =
      totalSalesCount > 0
        ? costedSalesCount / totalSalesCount >= 0.8
        : expensesTotal > 0 || incomesTotal > 0;
    const netProfit =
      totalSalesCount > 0
        ? profitReliable
          ? round2(revenue + incomesTotal - cogs - expensesTotal)
          : null
        : expensesTotal > 0 || incomesTotal > 0
          ? round2(incomesTotal - expensesTotal)
          : null;

    return {
      revenue: round2(revenue),
      orders,
      expensesTotal: round2(expensesTotal),
      incomesTotal: round2(incomesTotal),
      cogs: round2(cogs),
      costedSalesCount,
      totalSalesCount,
      profitReliable,
      netProfit,
    };
  };

  // Period boundaries
  const weekStart = startOfWeekMonday(todayKey);
  const weekEnd = addDaysToKey(weekStart, 6);
  const prevWeekStart = addDaysToKey(weekStart, -7);
  const prevWeekEnd = addDaysToKey(weekStart, -1);
  const curMonth = monthRange(todayKey);
  const prevMonth = prevMonthRange(todayKey);

  const todaySum = sumRange(todayKey, todayKey);
  const yestSum = sumRange(yesterdayKey, yesterdayKey);
  const thisWeekSum = sumRange(weekStart, weekEnd);
  const prevWeekSum = sumRange(prevWeekStart, prevWeekEnd);
  const thisMonthSum = sumRange(curMonth.start, curMonth.end);
  const prevMonthSum = sumRange(prevMonth.start, prevMonth.end);

  const makePeriodMetrics = (
    period: GrowthRadarPeriod,
    currentLabel: string,
    previousLabel: string,
    cur: ReturnType<typeof sumRange>,
    prev: ReturnType<typeof sumRange>,
  ): GrowthRadarPeriodMetrics => ({
    period,
    currentLabel,
    previousLabel,
    currentRevenue: cur.revenue,
    previousRevenue: prev.revenue,
    revenueDeltaPct: pctDelta(cur.revenue, prev.revenue),
    currentOrders: cur.orders,
    previousOrders: prev.orders,
    ordersDeltaPct: pctDelta(cur.orders, prev.orders),
    currentExpenses: cur.expensesTotal,
    previousExpenses: prev.expensesTotal,
    expensesDeltaPct: pctDelta(cur.expensesTotal, prev.expensesTotal),
    currentIncomes: cur.incomesTotal,
    previousIncomes: prev.incomesTotal,
    currentNetProfit: cur.netProfit,
    previousNetProfit: prev.netProfit,
    profitReliable: cur.profitReliable,
    costedSalesCount: cur.costedSalesCount,
    totalSalesCount: cur.totalSalesCount,
  });

  const periods: Record<GrowthRadarPeriod, GrowthRadarPeriodMetrics> = {
    daily: makePeriodMetrics(
      'daily',
      pickLocale(lang, 'Today', 'Leo', 'Aujourd’hui'),
      pickLocale(lang, 'Yesterday', 'Jana', 'Hier'),
      todaySum,
      yestSum,
    ),
    weekly: makePeriodMetrics(
      'weekly',
      pickLocale(lang, 'This week', 'Wiki hii', 'Cette semaine'),
      pickLocale(lang, 'Last week', 'Wiki iliyopita', 'Semaine préc.'),
      thisWeekSum,
      prevWeekSum,
    ),
    monthly: makePeriodMetrics(
      'monthly',
      pickLocale(lang, 'This month', 'Mwezi huu', 'Ce mois'),
      pickLocale(lang, 'Last month', 'Mwezi uliopita', 'Mois préc.'),
      thisMonthSum,
      prevMonthSum,
    ),
  };

  // 14-day Daily Trend series (strictly actual recorded amounts)
  const revByDay = new Map<string, number>();
  const ordByDay = new Map<string, number>();
  const expByDay = new Map<string, number>();
  for (const s of bizSales) {
    const dk = saleDateOf(s);
    revByDay.set(dk, (revByDay.get(dk) ?? 0) + safeNum(s.totalAmount));
    ordByDay.set(dk, (ordByDay.get(dk) ?? 0) + 1);
  }
  for (const e of bizExpenses) {
    const dk = expenseDateOf(e);
    expByDay.set(dk, (expByDay.get(dk) ?? 0) + safeNum(e.amount));
  }

  const dailyTrend14: GrowthRadarDailyPoint[] = [];
  for (let i = 13; i >= 0; i -= 1) {
    const dk = addDaysToKey(todayKey, -i);
    dailyTrend14.push({
      date: dk,
      label: shortDateLabel(dk, lang),
      revenue: round2(revByDay.get(dk) ?? 0),
      expenses: round2(expByDay.get(dk) ?? 0),
      orders: ordByDay.get(dk) ?? 0,
    });
  }

  // Monthly Expense Category Breakdown
  const catMap = new Map<string, { amount: number; count: number }>();
  let monthExpenseTotalForShare = 0;
  for (const e of bizExpenses) {
    const dk = expenseDateOf(e);
    if (dk >= curMonth.start && dk <= curMonth.end) {
      const amt = safeNum(e.amount);
      if (amt <= 0) continue;
      const cat = String(e.category || pickLocale(lang, 'Other', 'Nyingine', 'Autre')).trim();
      const prev = catMap.get(cat) ?? { amount: 0, count: 0 };
      catMap.set(cat, { amount: prev.amount + amt, count: prev.count + 1 });
      monthExpenseTotalForShare += amt;
    }
  }
  const expenseCategoriesMonth: GrowthRadarExpenseCategory[] = Array.from(catMap.entries())
    .map(([category, info]) => ({
      category,
      amount: round2(info.amount),
      count: info.count,
      sharePct: monthExpenseTotalForShare > 0 ? round1((info.amount / monthExpenseTotalForShare) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 8);

  // Product performance: last 14 days vs prior 14 days + last 30 days
  const d30Start = addDaysToKey(todayKey, -29);
  const d14Start = addDaysToKey(todayKey, -13);
  const d28Start = addDaysToKey(todayKey, -27);
  const d15End = addDaysToKey(todayKey, -14);

  interface ProdAgg {
    unitsCur14: number;
    unitsPrev14: number;
    revCur14: number;
    revPrev14: number;
    units30: number;
    lastSaleDate: string | null;
  }
  const prodAgg = new Map<string, ProdAgg>();
  for (const s of bizSales) {
    const dk = saleDateOf(s);
    const items = Array.isArray(s.items) ? s.items : [];
    for (const it of items) {
      const pid = String(it.productId || '').trim();
      if (!pid) continue;
      const qty = Math.max(0, safeNum(it.quantity));
      const lineRev = safeNum(it.lineTotal ?? safeNum(it.unitPrice) * qty);
      if (qty <= 0 && lineRev <= 0) continue;
      const entry = prodAgg.get(pid) ?? {
        unitsCur14: 0,
        unitsPrev14: 0,
        revCur14: 0,
        revPrev14: 0,
        units30: 0,
        lastSaleDate: null,
      };
      if (dk >= d14Start && dk <= todayKey) {
        entry.unitsCur14 += qty;
        entry.revCur14 += lineRev;
      } else if (dk >= d28Start && dk <= d15End) {
        entry.unitsPrev14 += qty;
        entry.revPrev14 += lineRev;
      }
      if (dk >= d30Start && dk <= todayKey) {
        entry.units30 += qty;
      }
      if (!entry.lastSaleDate || dk > entry.lastSaleDate) {
        entry.lastSaleDate = dk;
      }
      prodAgg.set(pid, entry);
    }
  }

  const risingDemand: GrowthRadarProductSignal[] = [];
  const slowMoving: GrowthRadarProductSignal[] = [];
  const stockShortages: GrowthRadarProductSignal[] = [];

  for (const p of bizProducts) {
    const agg = prodAgg.get(p.id) ?? {
      unitsCur14: 0,
      unitsPrev14: 0,
      revCur14: 0,
      revPrev14: 0,
      units30: 0,
      lastSaleDate: null,
    };
    const stock = Math.max(0, safeNum(p.quantity));
    const minLevel = Math.max(0, safeNum(p.minStockLevel));
    const daysSinceLastSale = agg.lastSaleDate ? Math.max(0, diffDaysKeys(todayKey, agg.lastSaleDate)) : null;
    const avgDailyUnits = agg.units30 > 0 ? agg.units30 / 30 : 0;
    const estimatedDaysOfCover = avgDailyUnits > 0 ? round1(stock / avgDailyUnits) : null;

    // 1. Rising demand (actual recorded unit/revenue growth over last 14d vs prior 14d)
    if (agg.unitsCur14 >= 2 && agg.unitsCur14 > agg.unitsPrev14) {
      const growthPct = pctDelta(agg.unitsCur14, agg.unitsPrev14);
      const isStrong = agg.unitsPrev14 === 0 || (growthPct !== null && growthPct >= 25);
      if (isStrong) {
        risingDemand.push({
          productId: p.id,
          productName: p.name,
          currentStock: stock,
          minStockLevel: minLevel,
          unitsSoldCurrent: agg.unitsCur14,
          unitsSoldPrevious: agg.unitsPrev14,
          revenueCurrent: round2(agg.revCur14),
          revenuePrevious: round2(agg.revPrev14),
          growthPct,
          daysSinceLastSale,
          estimatedDaysOfCover,
          signalType: 'rising_demand',
          severity: 'positive',
          basis: 'actual',
          reason:
            agg.unitsPrev14 > 0 && growthPct !== null
              ? pickLocale(
                  lang,
                  `Sold ${agg.unitsCur14} units vs ${agg.unitsPrev14} in prior 14 days (+${growthPct}%).`,
                  `Zimeuzwa ${agg.unitsCur14} vs ${agg.unitsPrev14} katika siku 14 zilizopita (+${growthPct}%).`,
                  `${agg.unitsCur14} unités vendues vs ${agg.unitsPrev14} sur les 14 jours précédents (+${growthPct}%).`,
                )
              : pickLocale(
                  lang,
                  `New demand momentum: ${agg.unitsCur14} units sold in the last 14 days.`,
                  `Mahitaji mapya: zimeuzwa ${agg.unitsCur14} katika siku 14 zilizopita.`,
                  `Nouvelle dynamique : ${agg.unitsCur14} unités vendues sur les 14 derniers jours.`,
                ),
          actionPath: '/inventory',
        });
      }
    }

    // 2. Slow-moving (in stock with 0 sales in last 30 days, only when business actually records sales)
    if (bizSales.length >= 3 && stock > 0 && agg.units30 === 0) {
      slowMoving.push({
        productId: p.id,
        productName: p.name,
        currentStock: stock,
        minStockLevel: minLevel,
        unitsSoldCurrent: 0,
        unitsSoldPrevious: agg.unitsPrev14,
        revenueCurrent: 0,
        revenuePrevious: round2(agg.revPrev14),
        growthPct: agg.unitsPrev14 > 0 ? -100 : null,
        daysSinceLastSale,
        estimatedDaysOfCover: null,
        signalType: 'slow_moving',
        severity: 'warning',
        basis: 'actual',
        reason:
          daysSinceLastSale !== null
            ? pickLocale(
                lang,
                `${stock} in stock, no sales for ${daysSinceLastSale} days.`,
                `Stoo ${stock} ipo, hakuna mauzo kwa siku ${daysSinceLastSale}.`,
                `${stock} en stock, aucune vente depuis ${daysSinceLastSale} jours.`,
              )
            : pickLocale(
                lang,
                `${stock} in stock with zero recorded sales in the last 30 days.`,
                `Stoo ${stock} ipo bila mauzo yoyote katika siku 30 zilizopita.`,
                `${stock} en stock sans vente enregistrée sur les 30 derniers jours.`,
              ),
        actionPath: '/inventory',
      });
    }

    // 3. Stock shortage (actual out-of-stock / low-stock; days of cover is an ESTIMATE from 30d velocity)
    const isOut = stock <= 0;
    const isLow = minLevel > 0 && stock <= minLevel;
    const isSoonOut = !isOut && !isLow && estimatedDaysOfCover !== null && estimatedDaysOfCover <= 7 && agg.units30 >= 3;
    if (isOut || isLow || isSoonOut) {
      stockShortages.push({
        productId: p.id,
        productName: p.name,
        currentStock: stock,
        minStockLevel: minLevel,
        unitsSoldCurrent: agg.unitsCur14,
        unitsSoldPrevious: agg.unitsPrev14,
        revenueCurrent: round2(agg.revCur14),
        revenuePrevious: round2(agg.revPrev14),
        growthPct: pctDelta(agg.unitsCur14, agg.unitsPrev14),
        daysSinceLastSale,
        estimatedDaysOfCover,
        signalType: 'stock_shortage',
        severity: isOut ? 'critical' : 'warning',
        basis: isOut || isLow ? 'actual' : 'estimate',
        reason: isOut
          ? pickLocale(
              lang,
              'Out of stock right now — risk of lost sales.',
              'Imeisha kabisa stooni — hatari ya kupoteza mauzo.',
              'Rupture de stock immédiate — risque de ventes perdues.',
            )
          : isLow
            ? pickLocale(
                lang,
                `Below minimum stock level (${stock} / ${minLevel}).`,
                `Chini ya kiwango cha chini cha stoo (${stock} / ${minLevel}).`,
                `Sous le seuil minimum (${stock} / ${minLevel}).`,
              )
            : pickLocale(
                lang,
                `Estimated ~${estimatedDaysOfCover} days of cover based on 30-day sales pace.`,
                `Inakadiriwa kubaki siku ~${estimatedDaysOfCover} kwa kasi ya mauzo ya siku 30.`,
                `Couverture estimée à ~${estimatedDaysOfCover} jours selon le rythme des 30 derniers jours.`,
              ),
        actionPath: '/inventory',
      });
    }
  }

  risingDemand.sort((a, b) => (b.unitsSoldCurrent - b.unitsSoldPrevious) - (a.unitsSoldCurrent - a.unitsSoldPrevious));
  slowMoving.sort((a, b) => b.currentStock - a.currentStock);
  stockShortages.sort((a, b) => {
    const scoreA = a.severity === 'critical' ? 0 : 1;
    const scoreB = b.severity === 'critical' ? 0 : 1;
    if (scoreA !== scoreB) return scoreA - scoreB;
    return (a.estimatedDaysOfCover ?? 999) - (b.estimatedDaysOfCover ?? 999);
  });

  // Debt Radar: Overdue & upcoming (next 7 days) receivables and payables
  const overdueReceivables: GrowthRadarDebtItem[] = [];
  const upcomingReceivables: GrowthRadarDebtItem[] = [];
  const overduePayables: GrowthRadarDebtItem[] = [];
  const upcomingPayables: GrowthRadarDebtItem[] = [];

  for (const d of bizDebts) {
    const bal = safeNum(d.remainingBalance);
    const st = String(d.status || '').toLowerCase();
    if (bal <= 0 || st === 'paid' || st === 'settled' || st === 'cancelled') continue;
    const dueKey = extractDateKey(d.dueDate, timezone);
    if (!dueKey) continue;
    const daysUntilDue = diffDaysKeys(dueKey, todayKey);
    const isOverdue = daysUntilDue < 0;
    const isUpcoming = daysUntilDue >= 0 && daysUntilDue <= 7;
    if (!isOverdue && !isUpcoming) continue;

    const item: GrowthRadarDebtItem = {
      debtId: d.id,
      counterpartyName: String(d.counterpartyName || pickLocale(lang, 'Unnamed contact', 'Bila jina', 'Sans nom')),
      debtType: d.debtType === 'business' ? 'supplier' : 'customer',
      remainingBalance: round2(bal),
      dueDate: dueKey,
      daysUntilDue,
      isOverdue,
      severity: isOverdue ? 'critical' : 'warning',
      actionPath: '/debts',
    };

    if (item.debtType === 'customer') {
      if (isOverdue) overdueReceivables.push(item);
      else upcomingReceivables.push(item);
    } else {
      if (isOverdue) overduePayables.push(item);
      else upcomingPayables.push(item);
    }
  }

  overdueReceivables.sort((a, b) => a.daysUntilDue - b.daysUntilDue);
  upcomingReceivables.sort((a, b) => a.daysUntilDue - b.daysUntilDue);
  overduePayables.sort((a, b) => a.daysUntilDue - b.daysUntilDue);
  upcomingPayables.sort((a, b) => a.daysUntilDue - b.daysUntilDue);

  const totalOverdueReceivables = round2(overdueReceivables.reduce((s, d) => s + d.remainingBalance, 0));
  const totalUpcomingReceivables = round2(upcomingReceivables.reduce((s, d) => s + d.remainingBalance, 0));
  const totalOverduePayables = round2(overduePayables.reduce((s, d) => s + d.remainingBalance, 0));
  const totalUpcomingPayables = round2(upcomingPayables.reduce((s, d) => s + d.remainingBalance, 0));

  // Anomaly Detection (strictly gated on minimum baseline history so we never fabricate anomalies)
  const anomalies: GrowthRadarAnomaly[] = [];
  const salesDaysLast30Keys = new Set<string>();
  const activeDailyRevs: number[] = [];
  for (let i = 1; i <= 30; i += 1) {
    const dk = addDaysToKey(todayKey, -i);
    const rv = revByDay.get(dk) ?? 0;
    if (rv > 0) {
      salesDaysLast30Keys.add(dk);
      activeDailyRevs.push(rv);
    }
  }
  if ((revByDay.get(todayKey) ?? 0) > 0) salesDaysLast30Keys.add(todayKey);

  // Sales spike/drop anomaly (only when >= 4 prior active days exist)
  if (activeDailyRevs.length >= 4) {
    const avgDailyRev = activeDailyRevs.reduce((s, v) => s + v, 0) / activeDailyRevs.length;
    const latestDayKey = todaySum.revenue > 0 ? todayKey : yesterdayKey;
    const latestRev = revByDay.get(latestDayKey) ?? 0;
    if (avgDailyRev > 0 && latestRev > 0) {
      const diffPct = round1(((latestRev - avgDailyRev) / avgDailyRev) * 100);
      if (diffPct >= 50) {
        anomalies.push({
          id: `sales_spike_${latestDayKey}`,
          type: 'sales_spike',
          severity: 'positive',
          basis: 'actual',
          title: pickLocale(lang, 'Unusual sales spike detected', 'Ongezeko lisilo la kawaida la mauzo', 'Pic inhabituel des ventes'),
          description: pickLocale(
            lang,
            `Sales on ${shortDateLabel(latestDayKey, lang)} were +${diffPct}% above your recent daily average.`,
            `Mauzo ya ${shortDateLabel(latestDayKey, lang)} yalikuwa +${diffPct}% juu ya wastani wako wa siku.`,
            `Les ventes du ${shortDateLabel(latestDayKey, lang)} dépassent de +${diffPct}% votre moyenne quotidienne.`,
          ),
          evidence: `${formatMoneySimple(latestRev, currency)} vs avg ${formatMoneySimple(avgDailyRev, currency)} (${activeDailyRevs.length}d)`,
          metricValue: round2(latestRev),
          baselineValue: round2(avgDailyRev),
          actionPath: '/sales',
        });
      } else if (diffPct <= -40 && latestDayKey === yesterdayKey) {
        // Only flag yesterday (a completed day) as a drop, never an incomplete current day
        anomalies.push({
          id: `sales_drop_${latestDayKey}`,
          type: 'sales_drop',
          severity: 'warning',
          basis: 'actual',
          title: pickLocale(lang, 'Unusual sales dip yesterday', 'Anguko lisilo la kawaida la mauzo jana', 'Baisse inhabituelle des ventes hier'),
          description: pickLocale(
            lang,
            `Sales on ${shortDateLabel(latestDayKey, lang)} finished ${diffPct}% below your recent daily average.`,
            `Mauzo ya ${shortDateLabel(latestDayKey, lang)} yalishuka ${diffPct}% chini ya wastani wako wa siku.`,
            `Les ventes du ${shortDateLabel(latestDayKey, lang)} sont à ${diffPct}% sous votre moyenne quotidienne.`,
          ),
          evidence: `${formatMoneySimple(latestRev, currency)} vs avg ${formatMoneySimple(avgDailyRev, currency)} (${activeDailyRevs.length}d)`,
          metricValue: round2(latestRev),
          baselineValue: round2(avgDailyRev),
          actionPath: '/sales',
        });
      }
    }
  }

  // Unusual expense spike (requires >= 3 prior expense days in last 30d)
  const monthExpenses = bizExpenses.filter((e) => {
    const dk = expenseDateOf(e);
    return dk >= curMonth.start && dk <= curMonth.end && safeNum(e.amount) > 0;
  });
  const expenseDayTotalsLast30: number[] = [];
  for (let i = 1; i <= 30; i += 1) {
    const dk = addDaysToKey(todayKey, -i);
    const val = expByDay.get(dk) ?? 0;
    if (val > 0) expenseDayTotalsLast30.push(val);
  }
  if (expenseDayTotalsLast30.length >= 3) {
    const avgExpDay = expenseDayTotalsLast30.reduce((s, v) => s + v, 0) / expenseDayTotalsLast30.length;
    const latestExpDay = todaySum.expensesTotal >= yestSum.expensesTotal ? todayKey : yesterdayKey;
    const latestExpVal = expByDay.get(latestExpDay) ?? 0;
    if (avgExpDay > 0 && latestExpVal >= avgExpDay * 2) {
      const ratio = round1(latestExpVal / avgExpDay);
      anomalies.push({
        id: `expense_spike_${latestExpDay}`,
        type: 'expense_spike',
        severity: 'warning',
        basis: 'actual',
        title: pickLocale(lang, 'Unusually high expense day', 'Siku yenye matumizi makubwa zaidi', 'Journée de dépenses élevée'),
        description: pickLocale(
          lang,
          `Expenses on ${shortDateLabel(latestExpDay, lang)} reached ${ratio}× your typical expense day.`,
          `Matumizi ya ${shortDateLabel(latestExpDay, lang)} yalifikia mara ${ratio} ya wastani wa siku.`,
          `Les dépenses du ${shortDateLabel(latestExpDay, lang)} représentent ${ratio}× une journée type.`,
        ),
        evidence: `${formatMoneySimple(latestExpVal, currency)} vs avg ${formatMoneySimple(avgExpDay, currency)}`,
        metricValue: round2(latestExpVal),
        baselineValue: round2(avgExpDay),
        actionPath: '/expenses',
      });
    }
  }
  if (monthExpenses.length >= 3 && monthExpenseTotalForShare > 0) {
    const largest = [...monthExpenses].sort((a, b) => safeNum(b.amount) - safeNum(a.amount))[0];
    const largestAmt = safeNum(largest.amount);
    const share = round1((largestAmt / monthExpenseTotalForShare) * 100);
    if (share >= 50) {
      anomalies.push({
        id: `large_expense_${largest.id}`,
        type: 'large_expense',
        severity: 'info',
        basis: 'actual',
        title: pickLocale(lang, 'Single expense dominates this month', 'Matumizi moja yanachukua sehemu kubwa mwezi huu', 'Une dépense concentre le mois'),
        description: pickLocale(
          lang,
          `"${String(largest.category || 'Expense')}" represents ${share}% of this month’s recorded expenses.`,
          `"${String(largest.category || 'Matumizi')}" inachukua ${share}% ya matumizi yote ya mwezi huu.`,
          `"${String(largest.category || 'Dépense')}" représente ${share}% des dépenses enregistrées ce mois.`,
        ),
        evidence: `${formatMoneySimple(largestAmt, currency)} / ${formatMoneySimple(monthExpenseTotalForShare, currency)}`,
        metricValue: round2(largestAmt),
        baselineValue: round2(monthExpenseTotalForShare),
        actionPath: '/expenses',
      });
    }
  }

  // Stockout cluster anomaly
  const outOfStockCount = stockShortages.filter((p) => p.currentStock <= 0).length;
  if (outOfStockCount >= 3) {
    anomalies.push({
      id: 'stockout_cluster',
      type: 'stockout_cluster',
      severity: 'critical',
      basis: 'actual',
      title: pickLocale(lang, `${outOfStockCount} products are out of stock`, `Bidhaa ${outOfStockCount} zimeisha stooni`, `${outOfStockCount} produits en rupture`),
      description: pickLocale(
        lang,
        'Multiple active items have reached zero stock simultaneously, risking lost sales.',
        'Bidhaa kadhaa muhimu zimefikia sifuri stooni kwa wakati mmoja.',
        'Plusieurs articles actifs sont en rupture simultanée.',
      ),
      evidence: `${outOfStockCount} / ${bizProducts.length} active products`,
      metricValue: outOfStockCount,
      baselineValue: bizProducts.length,
      actionPath: '/inventory',
    });
  }

  // Data completeness assessment (honest transparency)
  const activeProductsCount = bizProducts.length;
  const productsWithCost = bizProducts.filter((p) => safeNum(p.costPrice) > 0).length;
  const productCostCoveragePct =
    activeProductsCount > 0 ? Math.round((productsWithCost / activeProductsCount) * 100) : null;

  const openDebts = bizDebts.filter((d) => safeNum(d.remainingBalance) > 0 && d.status !== 'paid');
  const openDebtsWithDue = openDebts.filter((d) => Boolean(extractDateKey(d.dueDate, timezone))).length;
  const debtsWithDueDatePct = openDebts.length > 0 ? Math.round((openDebtsWithDue / openDebts.length) * 100) : null;

  const salesWithCustomer = bizSales.filter((s) => Boolean(String(s.customerName || '').trim())).length;
  const customersAttributedPct = bizSales.length > 0 ? Math.round((salesWithCustomer / bizSales.length) * 100) : null;

  const expensesCountLast30 = bizExpenses.filter((e) => expenseDateOf(e) >= d30Start && expenseDateOf(e) <= todayKey).length;

  const completenessScores: number[] = [
    Math.min(100, Math.round((salesDaysLast30Keys.size / 14) * 100)),
    productCostCoveragePct ?? 0,
    Math.min(100, expensesCountLast30 >= 3 ? 100 : Math.round((expensesCountLast30 / 3) * 100)),
    debtsWithDueDatePct ?? 100,
    customersAttributedPct ?? 0,
  ];
  const overallCompletenessPct = Math.round(
    completenessScores.reduce((s, v) => s + v, 0) / completenessScores.length,
  );

  const gaps: GrowthRadarDataCompleteness['gaps'] = [];
  if (salesDaysLast30Keys.size < 4) {
    gaps.push({
      id: 'sales_history',
      label: pickLocale(
        lang,
        `Only ${salesDaysLast30Keys.size} sales day(s) logged in the last 30 days.`,
        `Ni siku ${salesDaysLast30Keys.size} pekee za mauzo zilizorekodiwa katika siku 30 zilizopita.`,
        `Seulement ${salesDaysLast30Keys.size} jour(s) de ventes enregistrés sur les 30 derniers jours.`,
      ),
      actionPath: '/sales',
    });
  }
  if (activeProductsCount > 0 && productCostCoveragePct !== null && productCostCoveragePct < 80) {
    gaps.push({
      id: 'product_costs',
      label: pickLocale(
        lang,
        `${activeProductsCount - productsWithCost} product(s) are missing buying cost prices — profit figures stay paused until costs are set.`,
        `Bidhaa ${activeProductsCount - productsWithCost} hazina bei ya kununulia — hesabu ya faida haijakamilika.`,
        `${activeProductsCount - productsWithCost} produit(s) sans prix d’achat — le bénéfice net reste incomplet.`,
      ),
      actionPath: '/inventory',
    });
  }
  if (expensesCountLast30 === 0) {
    gaps.push({
      id: 'expenses_missing',
      label: pickLocale(
        lang,
        'No business expenses logged in the last 30 days.',
        'Hakuna matumizi yaliyorekodiwa katika siku 30 zilizopita.',
        'Aucune dépense enregistrée au cours des 30 derniers jours.',
      ),
      actionPath: '/expenses',
    });
  }
  if (openDebts.length > 0 && debtsWithDueDatePct !== null && debtsWithDueDatePct < 100) {
    gaps.push({
      id: 'debt_due_dates',
      label: pickLocale(
        lang,
        `${openDebts.length - openDebtsWithDue} open debt(s) have no due date recorded.`,
        `Madeni ${openDebts.length - openDebtsWithDue} hayana tarehe ya kulipwa.`,
        `${openDebts.length - openDebtsWithDue} dette(s) ouverte(s) sans échéance.`,
      ),
      actionPath: '/debts',
    });
  }
  if (bizSales.length >= 3 && customersAttributedPct !== null && customersAttributedPct < 50) {
    gaps.push({
      id: 'customer_names',
      label: pickLocale(
        lang,
        'Less than half of sales include a customer name, limiting retention tracking.',
        'Chini ya nusu ya mauzo yana jina la mteja, hivyo kupunguza ufuatiliaji wa wateja wanaorudia.',
        'Moins de la moitié des ventes indiquent un client, limitant l’analyse de fidélisation.',
      ),
      actionPath: '/crm',
    });
  }

  const dataCompleteness: GrowthRadarDataCompleteness = {
    overallPct: overallCompletenessPct,
    salesDaysLast30: salesDaysLast30Keys.size,
    totalRecordedSales: bizSales.length,
    activeProductsCount,
    productCostCoveragePct,
    expensesCountLast30,
    debtsWithDueDatePct,
    customersAttributedPct,
    gaps,
  };

  // Combine verified coach recommendations with explicit basis tag
  const actionableRecommendations = growthEngine.coachInsights.map((rec) => ({
    ...rec,
    basis: (rec.evidence.toLowerCase().includes('est') || rec.recommendation.toLowerCase().includes('~')
      ? 'estimate'
      : 'actual') as GrowthRadarBasis,
  }));

  // Build Morning & Evening Briefings from verified records
  const buildBriefing = (mode: GrowthRadarBriefingMode): GrowthRadarBriefing => {
    const isMorning = mode === 'morning';
    const focusMetrics = isMorning ? yestSum : todaySum;
    const periodLabel = isMorning
      ? pickLocale(lang, 'Yesterday', 'Jana', 'Hier')
      : pickLocale(lang, 'Today', 'Leo', 'Aujourd’hui');

    const greeting = isMorning
      ? pickLocale(lang, `Good morning, ${businessName} ☀️`, `Habari za asubuhi, ${businessName} ☀️`, `Bonjour, ${businessName} ☀️`)
      : pickLocale(lang, `Evening wrap-up, ${businessName} 🌙`, `Muhtasari wa jioni, ${businessName} 🌙`, `Bilan du soir, ${businessName} 🌙`);

    const headline = isMorning
      ? pickLocale(
          lang,
          'Your day-ahead business radar from verified records.',
          'Mpango wa siku yako kutokana na rekodi halisi za biashara.',
          'Votre radar du jour basé sur vos données vérifiées.',
        )
      : pickLocale(
          lang,
          'Your end-of-day business summary from verified records.',
          'Muhtasari wa siku yako kutokana na rekodi halisi za biashara.',
          'Votre bilan de fin de journée basé sur vos données vérifiées.',
        );

    const salesItems: string[] = [];
    if (focusMetrics.orders > 0) {
      salesItems.push(
        pickLocale(
          lang,
          `${periodLabel}: ${formatMoneySimple(focusMetrics.revenue, currency)} across ${focusMetrics.orders} order(s).`,
          `${periodLabel}: ${formatMoneySimple(focusMetrics.revenue, currency)} kupitia oda ${focusMetrics.orders}.`,
          `${periodLabel} : ${formatMoneySimple(focusMetrics.revenue, currency)} sur ${focusMetrics.orders} commande(s).`,
        ),
      );
    } else {
      salesItems.push(
        pickLocale(
          lang,
          `No completed sales recorded for ${periodLabel.toLowerCase()} yet.`,
          `Hakuna mauzo yaliyorekodiwa ${periodLabel.toLowerCase()} bado.`,
          `Aucune vente enregistrée pour ${periodLabel.toLowerCase()}.`,
        ),
      );
    }
    salesItems.push(
      pickLocale(
        lang,
        `This week to date: ${formatMoneySimple(thisWeekSum.revenue, currency)} (${thisWeekSum.orders} order(s)).`,
        `Wiki hii hadi sasa: ${formatMoneySimple(thisWeekSum.revenue, currency)} (oda ${thisWeekSum.orders}).`,
        `Cette semaine : ${formatMoneySimple(thisWeekSum.revenue, currency)} (${thisWeekSum.orders} commande(s)).`,
      ),
    );

    const expenseItems: string[] = [
      focusMetrics.expensesTotal > 0
        ? pickLocale(
            lang,
            `${periodLabel}: ${formatMoneySimple(focusMetrics.expensesTotal, currency)} spent.`,
            `${periodLabel}: ${formatMoneySimple(focusMetrics.expensesTotal, currency)} zimetumika.`,
            `${periodLabel} : ${formatMoneySimple(focusMetrics.expensesTotal, currency)} dépensés.`,
          )
        : pickLocale(
            lang,
            `No expenses recorded for ${periodLabel.toLowerCase()}.`,
            `Hakuna matumizi yaliyorekodiwa ${periodLabel.toLowerCase()}.`,
            `Aucune dépense enregistrée pour ${periodLabel.toLowerCase()}.`,
          ),
      pickLocale(
        lang,
        `This month expenses: ${formatMoneySimple(thisMonthSum.expensesTotal, currency)}.`,
        `Matumizi ya mwezi huu: ${formatMoneySimple(thisMonthSum.expensesTotal, currency)}.`,
        `Dépenses du mois : ${formatMoneySimple(thisMonthSum.expensesTotal, currency)}.`,
      ),
    ];

    const profitHighlight =
      focusMetrics.netProfit !== null
        ? formatMoneySimple(focusMetrics.netProfit, currency)
        : pickLocale(lang, 'Cost data needed', 'Weka bei ya kununulia', 'Coûts requis');
    const profitItems: string[] = [
      focusMetrics.netProfit !== null
        ? pickLocale(
            lang,
            `${periodLabel} verified net profit: ${formatMoneySimple(focusMetrics.netProfit, currency)}.`,
            `Faida halisi ya ${periodLabel.toLowerCase()}: ${formatMoneySimple(focusMetrics.netProfit, currency)}.`,
            `Bénéfice net vérifié (${periodLabel.toLowerCase()}) : ${formatMoneySimple(focusMetrics.netProfit, currency)}.`,
          )
        : pickLocale(
            lang,
            'Net profit is withheld because buying costs are missing on one or more sold items. We never invent profit numbers.',
            'Faida halisi haionyeshwi kwa sababu baadhi ya bidhaa hazina bei ya kununulia.',
            'Le bénéfice net est masqué car certains prix d’achat manquent.',
          ),
    ];

    const inventoryItems: string[] =
      stockShortages.length > 0
        ? stockShortages.slice(0, 4).map((p) => `${p.productName}: ${p.currentStock} left — ${p.reason}`)
        : [pickLocale(lang, 'All tracked products are above low-stock limits.', 'Bidhaa zote ziko juu ya kiwango cha tahadhari ya stoo.', 'Tous les produits suivis sont au-dessus du seuil.')];

    const debtItems: string[] = [];
    if (overdueReceivables.length > 0) {
      debtItems.push(
        pickLocale(
          lang,
          `${overdueReceivables.length} overdue customer debt(s): ${formatMoneySimple(totalOverdueReceivables, currency)}.`,
          `Madeni ${overdueReceivables.length} ya wateja yamechelewa: ${formatMoneySimple(totalOverdueReceivables, currency)}.`,
          `${overdueReceivables.length} créance(s) client en retard : ${formatMoneySimple(totalOverdueReceivables, currency)}.`,
        ),
      );
    }
    if (upcomingReceivables.length > 0) {
      debtItems.push(
        pickLocale(
          lang,
          `${upcomingReceivables.length} customer debt(s) due within 7 days: ${formatMoneySimple(totalUpcomingReceivables, currency)}.`,
          `Madeni ${upcomingReceivables.length} ya wateja yanaisha ndani ya siku 7: ${formatMoneySimple(totalUpcomingReceivables, currency)}.`,
          `${upcomingReceivables.length} créance(s) à échéance sous 7 jours : ${formatMoneySimple(totalUpcomingReceivables, currency)}.`,
        ),
      );
    }
    if (overduePayables.length > 0 || upcomingPayables.length > 0) {
      debtItems.push(
        pickLocale(
          lang,
          `Supplier payables: ${formatMoneySimple(totalOverduePayables + totalUpcomingPayables, currency)} due/overdue.`,
          `Madeni ya wasambazaji: ${formatMoneySimple(totalOverduePayables + totalUpcomingPayables, currency)} yanayodaiwa/yaliyochelewa.`,
          `Dettes fournisseurs : ${formatMoneySimple(totalOverduePayables + totalUpcomingPayables, currency)} dues ou en retard.`,
        ),
      );
    }
    if (debtItems.length === 0) {
      debtItems.push(
        pickLocale(
          lang,
          'No overdue or upcoming debts within the next 7 days.',
          'Hakuna madeni yaliyochelewa au yanayofika ndani ya siku 7 zijazo.',
          'Aucune dette en retard ni due sous 7 jours.',
        ),
      );
    }

    const recItems = actionableRecommendations
      .slice(0, 3)
      .map((r) => `${r.title} — ${r.recommendation}`);

    const sections: GrowthRadarBriefingSection[] = [
      {
        id: 'sales',
        title: pickLocale(lang, 'Sales summary', 'Muhtasari wa mauzo', 'Résumé des ventes'),
        summary: salesItems[0],
        highlightValue: formatMoneySimple(focusMetrics.revenue, currency),
        basis: 'actual',
        severity: focusMetrics.orders > 0 ? 'positive' : 'info',
        items: salesItems,
        actionPath: '/sales',
      },
      {
        id: 'expenses',
        title: pickLocale(lang, 'Expenses summary', 'Muhtasari wa matumizi', 'Résumé des dépenses'),
        summary: expenseItems[0],
        highlightValue: formatMoneySimple(focusMetrics.expensesTotal, currency),
        basis: 'actual',
        severity: focusMetrics.expensesTotal > 0 ? 'info' : 'positive',
        items: expenseItems,
        actionPath: '/expenses',
      },
      {
        id: 'profit',
        title: pickLocale(lang, 'Profit check', 'Hali ya faida', 'Vérification du bénéfice'),
        summary: profitItems[0],
        highlightValue: profitHighlight,
        basis: 'actual',
        severity:
          focusMetrics.netProfit === null
            ? 'info'
            : focusMetrics.netProfit >= 0
              ? 'positive'
              : 'warning',
        items: profitItems,
        actionPath: '/finance',
      },
      {
        id: 'inventory',
        title: pickLocale(lang, 'Inventory alerts', 'Tahadhari za stoo', 'Alertes de stock'),
        summary: inventoryItems[0],
        highlightValue: `${stockShortages.length}`,
        basis: stockShortages.some((s) => s.basis === 'estimate') ? 'estimate' : 'actual',
        severity: outOfStockCount > 0 ? 'critical' : stockShortages.length > 0 ? 'warning' : 'positive',
        items: inventoryItems,
        actionPath: '/inventory',
      },
      {
        id: 'debts',
        title: pickLocale(lang, 'Debt reminders', 'Vikumbusho vya madeni', 'Rappels de dettes'),
        summary: debtItems[0],
        highlightValue: `${overdueReceivables.length + upcomingReceivables.length + overduePayables.length + upcomingPayables.length}`,
        basis: 'actual',
        severity: overdueReceivables.length > 0 || overduePayables.length > 0 ? 'critical' : debtItems.length > 1 ? 'warning' : 'positive',
        items: debtItems,
        actionPath: '/debts',
      },
      {
        id: 'recommendations',
        title: pickLocale(lang, isMorning ? 'Today’s priorities' : 'Tomorrow’s checklist', isMorning ? 'Vipaumbele vya leo' : 'Mpango wa kesho', isMorning ? 'Priorités du jour' : 'Priorités de demain'),
        summary: recItems[0] || pickLocale(lang, 'Keep recording real sales and expenses daily.', 'Endelea kurekodi mauzo na matumizi halisi kila siku.', 'Continuez à enregistrer ventes et dépenses chaque jour.'),
        basis: 'actual',
        severity: 'info',
        items: recItems.length > 0 ? recItems : [pickLocale(lang, 'Record your latest sales and stock counts to unlock sharper recommendations.', 'Rekodi mauzo na stoo ili kupata mapendekezo bora zaidi.', 'Enregistrez vos dernières ventes pour affiner les conseils.')],
        actionPath: '/growth-engine',
      },
    ];

    const pushTitle = isMorning
      ? pickLocale(lang, `Morning Briefing · ${businessName}`, `Muhtasari wa Asubuhi · ${businessName}`, `Briefing du matin · ${businessName}`)
      : pickLocale(lang, `Evening Briefing · ${businessName}`, `Muhtasari wa Jioni · ${businessName}`, `Bilan du soir · ${businessName}`);

    const pushBody = isMorning
      ? pickLocale(
          lang,
          `Yesterday: ${formatMoneySimple(yestSum.revenue, currency)} sales · ${stockShortages.length} stock alert(s) · ${overdueReceivables.length} overdue debt(s).`,
          `Jana: mauzo ${formatMoneySimple(yestSum.revenue, currency)} · tahadhari ${stockShortages.length} za stoo · madeni ${overdueReceivables.length} yaliyochelewa.`,
          `Hier : ${formatMoneySimple(yestSum.revenue, currency)} ventes · ${stockShortages.length} alerte(s) stock · ${overdueReceivables.length} retard(s).`,
        )
      : pickLocale(
          lang,
          `Today: ${formatMoneySimple(todaySum.revenue, currency)} sales · ${formatMoneySimple(todaySum.expensesTotal, currency)} expenses.`,
          `Leo: mauzo ${formatMoneySimple(todaySum.revenue, currency)} · matumizi ${formatMoneySimple(todaySum.expensesTotal, currency)}.`,
          `Aujourd’hui : ${formatMoneySimple(todaySum.revenue, currency)} ventes · ${formatMoneySimple(todaySum.expensesTotal, currency)} dépenses.`,
        );

    return {
      mode,
      language: lang,
      dateKey: todayKey,
      headline,
      greeting,
      toneSummary: pickLocale(
        lang,
        `${dataCompleteness.overallPct}% data completeness`,
        `Ukamilifu wa rekodi: ${dataCompleteness.overallPct}%`,
        `Complétude des données : ${dataCompleteness.overallPct}%`,
      ),
      pushTitle,
      pushBody,
      sections,
      generatedAtIso: refDate.toISOString(),
    };
  };

  // Compact, privacy-safe verified aggregate snapshot sent to server-side AI Advisor
  // (explicitly excludes raw phone numbers, emails, addresses, and private IDs).
  const aiAdvisorContext: Record<string, unknown> = {
    growthRadar: {
      businessName,
      currency,
      timezone,
      dateKeyToday: todayKey,
      dataSufficiency: growthEngine.dataSufficiency,
      dataCompletenessPct: dataCompleteness.overallPct,
      costReliability: growthEngine.costReliability,
      healthScore: growthEngine.growthScore.score,
      healthGrade: growthEngine.growthScore.grade,
      healthFactors: growthEngine.growthScore.factors.map((f) => ({
        id: f.id,
        score: f.score,
        status: f.status,
        valueLabel: f.valueLabel,
      })),
      periods: {
        daily: periods.daily,
        weekly: periods.weekly,
        monthly: periods.monthly,
      },
      topExpenseCategoriesThisMonth: expenseCategoriesMonth.slice(0, 6),
      risingDemandProducts: risingDemand.slice(0, 6).map((p) => ({
        name: p.productName,
        unitsSold14d: p.unitsSoldCurrent,
        prevUnitsSold14d: p.unitsSoldPrevious,
        growthPct: p.growthPct,
        currentStock: p.currentStock,
        basis: p.basis,
      })),
      slowMovingProducts: slowMoving.slice(0, 6).map((p) => ({
        name: p.productName,
        currentStock: p.currentStock,
        daysSinceLastSale: p.daysSinceLastSale,
        basis: p.basis,
      })),
      stockShortages: stockShortages.slice(0, 8).map((p) => ({
        name: p.productName,
        currentStock: p.currentStock,
        minStockLevel: p.minStockLevel,
        estimatedDaysOfCover: p.estimatedDaysOfCover,
        basis: p.basis,
      })),
      debts: {
        overdueReceivablesCount: overdueReceivables.length,
        overdueReceivablesTotal: totalOverdueReceivables,
        upcomingReceivablesCount: upcomingReceivables.length,
        upcomingReceivablesTotal: totalUpcomingReceivables,
        overduePayablesCount: overduePayables.length,
        overduePayablesTotal: totalOverduePayables,
        upcomingPayablesCount: upcomingPayables.length,
        upcomingPayablesTotal: totalUpcomingPayables,
      },
      anomalies: anomalies.slice(0, 6).map((a) => ({
        type: a.type,
        severity: a.severity,
        title: a.title,
        evidence: a.evidence,
      })),
      dataGaps: gaps.map((g) => g.label),
      customerRetention: {
        trackedBuyers: growthEngine.customerRetention.totalTrackedBuyers,
        repeatBuyers: growthEngine.customerRetention.repeatBuyersCount,
        repeatRatePct: growthEngine.customerRetention.repeatRatePct,
        coolingCount: growthEngine.customerRetention.coolingCustomersCount,
      },
    },
  };

  return {
    businessId,
    businessName,
    currency,
    timezone,
    language: lang,
    generatedAtIso: refDate.toISOString(),
    dateKeyToday: todayKey,
    growthEngine,
    costReliability: growthEngine.costReliability,
    periods,
    dailyTrend14,
    expenseCategoriesMonth,
    risingDemand,
    slowMoving,
    stockShortages,
    debtRadar: {
      overdueReceivables,
      upcomingReceivables,
      overduePayables,
      upcomingPayables,
      totalOverdueReceivables,
      totalUpcomingReceivables,
      totalOverduePayables,
      totalUpcomingPayables,
    },
    anomalies,
    dataCompleteness,
    actionableRecommendations,
    briefings: {
      morning: buildBriefing('morning'),
      evening: buildBriefing('evening'),
    },
    aiAdvisorContext,
  };
}
