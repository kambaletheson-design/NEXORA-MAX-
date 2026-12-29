import {
  convertAmountSafe,
  normalizeCurrencyCode,
  roundForCurrency,
  type FxRateSnapshot,
} from './currencyEngine.js';
import type {
  Business,
  BusinessMember,
  BusinessMemberPermissions,
  BusinessMemberRole,
  CompanyBranch,
  DebtPaymentRecord,
  DebtRecord,
  Expense,
  Income,
  Product,
  Purchase,
  Sale,
} from '../src/types/domain.js';

export type PnlGranularity = 'daily' | 'weekly' | 'monthly' | 'yearly';
export type PnlDataReliability = 'actual' | 'estimated' | 'incomplete' | 'no_activity';
export type PnlCostReliability = 'reliable' | 'partial' | 'missing' | 'no_sales';

export const OTHER_APPLICABLE_COST_CATEGORIES = new Set<string>([
  'taxes',
  'taxes_fees',
  'tax_payment',
  'licenses',
  'equipment',
]);

export interface PnlAccessScope {
  canViewPnl: boolean;
  canExport: boolean;
  canSwitchBranches: boolean;
  lockedBranchId: string | null;
  lockedBranchName: string | null;
  scopeLabel: string;
}

export interface PnlExpenseCategoryRow {
  category: string;
  amount: number;
  count: number;
  sharePct: number;
  group: 'operating' | 'other_cost' | 'inventory_memo';
}

export interface PnlProductProfitRow {
  productId: string;
  name: string;
  sku: string;
  unitsSold: number;
  revenue: number;
  cogs: number | null;
  grossProfit: number | null;
  marginPct: number | null;
  reliability: PnlDataReliability;
  currentStock: number | null;
}

export interface PnlCashCreditBreakdown {
  cashFromImmediateSales: number;
  downPaymentsOnCreditSales: number;
  standaloneDebtPaymentsCollected: number;
  otherIncomeCollected: number;
  totalCashReceived: number;
  creditSalesIssued: number;
  creditSalesCount: number;
  uncollectedFromPeriodSales: number;
  collectionRatePct: number | null;
}

export interface PnlReceivablesSummary {
  totalOutstanding: number;
  fromDebtLedger: number;
  fromUnlinkedCreditSales: number;
  openCount: number;
  overdueAmount: number;
  overdueCount: number;
}

export interface PnlPayablesSummary {
  totalOutstanding: number;
  fromBusinessDebts: number;
  fromUnpaidPurchases: number;
  fromUnpaidExpenses: number;
  openCount: number;
  overdueAmount: number;
  overdueCount: number;
}

export interface PnlInventoryMemo {
  inventoryPurchaseExpenses: number;
  recordedPurchasesTotal: number;
  recordedPurchasesPaid: number;
  recordedPurchasesUnpaid: number;
  doubleCountPrevented: boolean;
}

export interface PnlStatement {
  currency: string;
  granularity: PnlGranularity;
  label: string;
  startDate: string;
  endDate: string;
  salesCount: number;
  expensesCount: number;
  totalSales: number;
  otherIncome: number;
  totalRevenue: number;
  cogs: number | null;
  grossProfit: number | null;
  grossMarginPct: number | null;
  coreOperatingExpenses: number;
  otherApplicableCosts: number;
  totalOperatingExpenses: number;
  netProfit: number | null;
  netLoss: number | null;
  isLoss: boolean;
  netMarginPct: number | null;
  reliability: PnlDataReliability;
  costReliability: PnlCostReliability;
  costCoveragePct: number;
  salesWithActualCostCount: number;
  salesWithEstimatedCostCount: number;
  salesMissingCostCount: number;
  cashCredit: PnlCashCreditBreakdown;
  inventoryMemo: PnlInventoryMemo;
  expenseCategories: PnlExpenseCategoryRow[];
  productProfitability: PnlProductProfitRow[];
  formulaExplanation: string;
}

export interface PnlMetricDelta {
  current: number | null;
  previous: number | null;
  delta: number | null;
  changePct: number | null;
}

export interface PnlPeriodComparison {
  previousLabel: string;
  previousStartDate: string;
  previousEndDate: string;
  totalSales: PnlMetricDelta;
  cogs: PnlMetricDelta;
  grossProfit: PnlMetricDelta;
  operatingExpenses: PnlMetricDelta;
  netProfit: PnlMetricDelta;
  cashReceived: PnlMetricDelta;
}

export interface PnlSeriesPoint {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
  totalSales: number;
  otherIncome: number;
  cogs: number | null;
  grossProfit: number | null;
  operatingExpenses: number;
  netProfit: number | null;
  cashReceived: number;
  isLoss: boolean;
  reliability: PnlDataReliability;
}

export interface PnlDataQualityReport {
  salesMissingCostCount: number;
  salesUsingCatalogCostEstimateCount: number;
  productsMissingCostCount: number;
  unpaidExpensesCount: number;
  debtsMissingDueDateCount: number;
  recordsWithoutCurrencyCount: number;
  unconfirmedOfflineCount: number;
  unassignedBranchRecordsCount: number;
  hasMixedCurrencies: boolean;
  availableCurrencies: string[];
  convertedToCurrency: string | null;
  fxRateUpdatedAtIso: string | null;
  fxStale: boolean;
  missingFxCurrencies: string[];
  disclosures: string[];
}

export interface PnlCurrencyBucketReport {
  currency: string;
  current: PnlStatement;
  previous: PnlStatement;
  comparison: PnlPeriodComparison;
  series: PnlSeriesPoint[];
  receivables: PnlReceivablesSummary;
  payables: PnlPayablesSummary;
}

export interface CompleteProfitLossReport {
  businessId: string;
  businessName: string;
  companyId: string | null;
  branchId: string | null;
  branchName: string | null;
  primaryCurrency: string;
  activeCurrency: string;
  granularity: PnlGranularity;
  referenceDate: string;
  timezone: string;
  generatedAtIso: string;
  isConsolidatedFx: boolean;
  fxNotice: string | null;
  availableCurrencies: string[];
  currencyBuckets: Record<string, PnlCurrencyBucketReport>;
  activeBucket: PnlCurrencyBucketReport;
  dataQuality: PnlDataQualityReport;
}

export interface ComputeProfitLossInput {
  businessId: string;
  businessName: string;
  companyId?: string | null;
  branchId?: string | null;
  branchName?: string | null;
  currency: string;
  timezone?: string;
  granularity: PnlGranularity;
  referenceDate: string; // YYYY-MM-DD
  products?: Product[];
  sales?: Sale[];
  expenses?: Expense[];
  incomes?: Income[];
  purchases?: Purchase[];
  debts?: DebtRecord[];
  debtPayments?: DebtPaymentRecord[];
  targetCurrency?: string | null; // Optional single bucket OR FX consolidated currency
  consolidateWithFx?: boolean;
  fxSnapshot?: FxRateSnapshot | null;
  unconfirmedOfflineCount?: number;
}

function isIsoDate(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val.trim());
}

export function resolvePnlDateInTimezone(date: Date, timezone = 'UTC'): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback UTC
  }
  return date.toISOString().slice(0, 10);
}

function addDays(iso: string, delta: number): string {
  const dt = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 10);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

function getMonday(iso: string): string {
  const dt = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 10);
  const dow = dt.getUTCDay();
  const diff = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function getMonthRange(year: number, month1Based: number): { start: string; end: string; key: string } {
  const d = new Date(Date.UTC(year, month1Based - 1, 1));
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return {
    key: `${y}-${mm}`,
    start: `${y}-${mm}-01`,
    end: `${y}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function getPnlPeriodBounds(
  granularity: PnlGranularity,
  referenceDate: string,
): {
  current: { key: string; label: string; start: string; end: string };
  previous: { key: string; label: string; start: string; end: string };
  series: Array<{ key: string; label: string; start: string; end: string }>;
} {
  const ref = isIsoDate(referenceDate) ? referenceDate.slice(0, 10) : new Date().toISOString().slice(0, 10);
  const year = Number(ref.slice(0, 4));
  const month = Number(ref.slice(5, 7));

  if (granularity === 'daily') {
    const prev = addDays(ref, -1);
    const series: Array<{ key: string; label: string; start: string; end: string }> = [];
    for (let i = 13; i >= 0; i -= 1) {
      const d = addDays(ref, -i);
      series.push({ key: d, label: d.slice(5), start: d, end: d });
    }
    return {
      current: { key: ref, label: ref, start: ref, end: ref },
      previous: { key: prev, label: prev, start: prev, end: prev },
      series,
    };
  }

  if (granularity === 'weekly') {
    const curStart = getMonday(ref);
    const curEnd = addDays(curStart, 6);
    const prevStart = addDays(curStart, -7);
    const prevEnd = addDays(prevStart, 6);
    const series: Array<{ key: string; label: string; start: string; end: string }> = [];
    for (let i = 7; i >= 0; i -= 1) {
      const ws = addDays(curStart, -i * 7);
      const we = addDays(ws, 6);
      series.push({
        key: ws,
        label: ws.slice(5),
        start: ws,
        end: we,
      });
    }
    return {
      current: { key: curStart, label: `${curStart} – ${curEnd}`, start: curStart, end: curEnd },
      previous: { key: prevStart, label: `${prevStart} – ${prevEnd}`, start: prevStart, end: prevEnd },
      series,
    };
  }

  if (granularity === 'monthly') {
    const cur = getMonthRange(year, month);
    const prev = getMonthRange(year, month - 1);
    const series: Array<{ key: string; label: string; start: string; end: string }> = [];
    for (let i = 11; i >= 0; i -= 1) {
      const mRange = getMonthRange(year, month - i);
      series.push({
        key: mRange.key,
        label: mRange.key,
        start: mRange.start,
        end: mRange.end,
      });
    }
    return {
      current: { key: cur.key, label: cur.key, start: cur.start, end: cur.end },
      previous: { key: prev.key, label: prev.key, start: prev.start, end: prev.end },
      series,
    };
  }

  // yearly
  const curStart = `${year}-01-01`;
  const curEnd = `${year}-12-31`;
  const prevStart = `${year - 1}-01-01`;
  const prevEnd = `${year - 1}-12-31`;
  const series: Array<{ key: string; label: string; start: string; end: string }> = [];
  for (let i = 4; i >= 0; i -= 1) {
    const y = year - i;
    series.push({
      key: String(y),
      label: String(y),
      start: `${y}-01-01`,
      end: `${y}-12-31`,
    });
  }
  return {
    current: { key: String(year), label: String(year), start: curStart, end: curEnd },
    previous: { key: String(year - 1), label: String(year - 1), start: prevStart, end: prevEnd },
    series,
  };
}

export function resolvePnlAccessScope(params: {
  business: Business | null | undefined;
  userUid: string | null | undefined;
  role: 'owner' | BusinessMemberRole | null;
  permissions: BusinessMemberPermissions;
  membership: BusinessMember | null | undefined;
  branches?: CompanyBranch[];
  isPlatformAdmin?: boolean;
}): PnlAccessScope {
  const { business, userUid, role, permissions, membership, branches = [], isPlatformAdmin } = params;
  if (!business || !userUid) {
    return {
      canViewPnl: false,
      canExport: false,
      canSwitchBranches: false,
      lockedBranchId: null,
      lockedBranchName: null,
      scopeLabel: 'Restricted',
    };
  }

  const isOwner = business.ownerId === userUid || Boolean(isPlatformAdmin);
  if (isOwner) {
    return {
      canViewPnl: true,
      canExport: true,
      canSwitchBranches: true,
      lockedBranchId: null,
      lockedBranchName: null,
      scopeLabel: 'All Branches',
    };
  }

  const isCompanyExecutive =
    role === 'company_admin' || role === 'general_manager';
  const hasFinanceOrReports = Boolean(permissions.reports || permissions.finance);
  const canViewPnl = Boolean(isCompanyExecutive || hasFinanceOrReports);
  const canExport = Boolean(
    isCompanyExecutive ||
      permissions.reports ||
      (role === 'accountant' && hasFinanceOrReports),
  );

  const memberBranchId = membership?.branchId?.trim() || null;
  if (memberBranchId && !isCompanyExecutive) {
    const branchObj = branches.find((b) => b.id === memberBranchId);
    const branchLabel = branchObj?.name || membership?.branchName || memberBranchId;
    return {
      canViewPnl,
      canExport,
      canSwitchBranches: false,
      lockedBranchId: memberBranchId,
      lockedBranchName: branchLabel,
      scopeLabel: branchLabel,
    };
  }

  return {
    canViewPnl,
    canExport,
    canSwitchBranches: isCompanyExecutive || Boolean(permissions.reports),
    lockedBranchId: null,
    lockedBranchName: null,
    scopeLabel: 'All Branches',
  };
}

function recordDateOf(raw: unknown, createdAt: unknown, tz: string): string {
  if (isIsoDate(raw)) return raw.trim().slice(0, 10);
  if (typeof createdAt === 'string' && createdAt.trim()) {
    const parsed = new Date(createdAt);
    if (!Number.isNaN(parsed.getTime())) return resolvePnlDateInTimezone(parsed, tz);
    if (isIsoDate(createdAt)) return createdAt.trim().slice(0, 10);
  }
  return '';
}

function matchesScope(
  rec: { businessId?: string; companyId?: string; branchId?: string },
  businessId: string,
  companyId: string | null,
  branchId: string | null,
): boolean {
  if (rec.businessId && rec.businessId !== businessId) return false;
  if (companyId && rec.companyId && rec.companyId !== companyId) return false;
  if (branchId) {
    return (rec.branchId || '').trim() === branchId;
  }
  return true;
}

function safeDelta(current: number | null, previous: number | null, currency: string): PnlMetricDelta {
  if (current === null || previous === null) {
    return { current, previous, delta: null, changePct: null };
  }
  const delta = roundForCurrency(current - previous, currency);
  let changePct: number | null = null;
  if (Math.abs(previous) > 0.0001) {
    changePct = Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
  } else if (Math.abs(current) < 0.0001) {
    changePct = 0;
  }
  return { current, previous, delta, changePct };
}

function evalSaleCostDetailed(
  sale: Sale,
  productById: Map<string, Product>,
  allowCatalogFallback = true,
): {
  mode: 'actual' | 'estimated' | 'missing';
  costTotal: number;
  lineCosts: Array<{ productId: string; name: string; sku: string; qty: number; revenue: number; cost: number | null; mode: 'actual' | 'estimated' | 'missing' }>;
} {
  const items = Array.isArray(sale.items) ? sale.items : [];
  if (items.length === 0) {
    const explicit = Number(sale.totalCost);
    if (Number.isFinite(explicit) && explicit > 0) {
      return { mode: 'actual', costTotal: explicit, lineCosts: [] };
    }
    return { mode: 'missing', costTotal: 0, lineCosts: [] };
  }

  let hasEstimate = false;
  let hasMissing = false;
  let sumCost = 0;
  const lineCosts: Array<{ productId: string; name: string; sku: string; qty: number; revenue: number; cost: number | null; mode: 'actual' | 'estimated' | 'missing' }> = [];

  for (const item of items) {
    const qty = Math.max(0, Number(item.quantity || 0));
    const lineRev = Math.max(0, Number(item.lineTotal || qty * Number(item.unitPrice || 0)));
    const directCost = Number(item.costPrice);
    const prodCost = allowCatalogFallback
      ? Number(productById.get(item.productId || '')?.costPrice)
      : NaN;

    if (Number.isFinite(directCost) && directCost > 0) {
      const c = qty * directCost;
      sumCost += c;
      lineCosts.push({
        productId: item.productId || item.sku || item.productName,
        name: item.productName || 'Item',
        sku: item.sku || '—',
        qty,
        revenue: lineRev,
        cost: c,
        mode: 'actual',
      });
    } else if (Number.isFinite(prodCost) && prodCost > 0) {
      const c = qty * prodCost;
      sumCost += c;
      hasEstimate = true;
      lineCosts.push({
        productId: item.productId || item.sku || item.productName,
        name: item.productName || 'Item',
        sku: item.sku || '—',
        qty,
        revenue: lineRev,
        cost: c,
        mode: 'estimated',
      });
    } else if (qty > 0) {
      hasMissing = true;
      lineCosts.push({
        productId: item.productId || item.sku || item.productName,
        name: item.productName || 'Item',
        sku: item.sku || '—',
        qty,
        revenue: lineRev,
        cost: null,
        mode: 'missing',
      });
    }
  }

  if (!hasMissing && !hasEstimate && sumCost > 0) {
    return { mode: 'actual', costTotal: sumCost, lineCosts };
  }
  if (!hasMissing && hasEstimate && sumCost > 0) {
    return { mode: 'estimated', costTotal: sumCost, lineCosts };
  }
  const explicitSaleCost = Number(sale.totalCost);
  if (Number.isFinite(explicitSaleCost) && explicitSaleCost > 0 && hasMissing) {
    // Recorded sale-level totalCost exists even though a line item lacked unit cost
    return { mode: 'actual', costTotal: explicitSaleCost, lineCosts };
  }
  if (sumCost > 0) {
    return { mode: 'estimated', costTotal: sumCost, lineCosts };
  }
  return { mode: 'missing', costTotal: 0, lineCosts };
}

interface NormalizedRecord<T> {
  raw: T;
  date: string;
  currency: string;
  scaleAmount: (n: number) => number;
}

function computeStatementForBucket(params: {
  currency: string;
  granularity: PnlGranularity;
  label: string;
  startDate: string;
  endDate: string;
  sales: NormalizedRecord<Sale>[];
  incomes: NormalizedRecord<Income>[];
  expenses: NormalizedRecord<Expense>[];
  purchases: NormalizedRecord<Purchase>[];
  debtPayments: NormalizedRecord<DebtPaymentRecord>[];
  productById: Map<string, Product>;
  primaryCurrency: string;
}): PnlStatement {
  const { currency, granularity, label, startDate, endDate, productById, primaryCurrency } = params;
  const r = (v: number) => roundForCurrency(v, currency);

  const pSales = params.sales.filter((x) => x.date >= startDate && x.date <= endDate);
  const pIncomes = params.incomes.filter((x) => x.date >= startDate && x.date <= endDate);
  const pExpenses = params.expenses.filter((x) => x.date >= startDate && x.date <= endDate);
  const pPurchases = params.purchases.filter((x) => x.date >= startDate && x.date <= endDate);
  const pDebtPayments = params.debtPayments.filter(
    (x) =>
      x.raw.debtType === 'customer' &&
      x.date >= startDate &&
      x.date <= endDate,
  );

  const totalSales = r(pSales.reduce((acc, x) => acc + x.scaleAmount(Math.max(0, Number(x.raw.totalAmount || 0))), 0));
  const otherIncome = r(pIncomes.reduce((acc, x) => acc + x.scaleAmount(Math.max(0, Number(x.raw.amount || 0))), 0));
  const totalRevenue = r(totalSales + otherIncome);

  let salesWithActualCostCount = 0;
  let salesWithEstimatedCostCount = 0;
  let salesMissingCostCount = 0;
  let knownCogsSum = 0;

  let cashFromImmediateSales = 0;
  let downPaymentsOnCreditSales = 0;
  let creditSalesIssued = 0;
  let creditSalesCount = 0;
  let uncollectedFromPeriodSales = 0;
  const periodSaleIdsWithPayment = new Set<string>();

  const productAgg = new Map<
    string,
    {
      productId: string;
      name: string;
      sku: string;
      unitsSold: number;
      revenue: number;
      knownCost: number;
      hasEstimate: boolean;
      hasMissing: boolean;
      currentStock: number | null;
    }
  >();

  for (const sRec of pSales) {
    const s = sRec.raw;
    const totalAmt = sRec.scaleAmount(Math.max(0, Number(s.totalAmount || 0)));
    const amtPaid = sRec.scaleAmount(Math.max(0, Number(s.amountPaid || 0)));
    const balDue = sRec.scaleAmount(Math.max(0, Number(s.balanceDue || 0)));
    const isCredit = s.paymentMethod === 'credit' || balDue > 0;

    if (isCredit) {
      creditSalesCount += 1;
      creditSalesIssued += totalAmt;
      downPaymentsOnCreditSales += Math.min(amtPaid, totalAmt);
      uncollectedFromPeriodSales += balDue;
      if (amtPaid > 0) periodSaleIdsWithPayment.add(s.id);
    } else {
      cashFromImmediateSales += Math.min(amtPaid > 0 ? amtPaid : totalAmt, totalAmt);
    }

    const evalRes = evalSaleCostDetailed(s, productById, sRec.currency === primaryCurrency);
    if (evalRes.mode === 'actual') {
      salesWithActualCostCount += 1;
      knownCogsSum += sRec.scaleAmount(evalRes.costTotal);
    } else if (evalRes.mode === 'estimated') {
      salesWithEstimatedCostCount += 1;
      knownCogsSum += sRec.scaleAmount(evalRes.costTotal);
    } else {
      salesMissingCostCount += 1;
    }

    for (const lc of evalRes.lineCosts) {
      const scaledRev = sRec.scaleAmount(lc.revenue);
      const scaledCost = lc.cost !== null ? sRec.scaleAmount(lc.cost) : null;
      const existing = productAgg.get(lc.productId) || {
        productId: lc.productId,
        name: lc.name,
        sku: lc.sku,
        unitsSold: 0,
        revenue: 0,
        knownCost: 0,
        hasEstimate: false,
        hasMissing: false,
        currentStock: productById.get(lc.productId)?.quantity ?? null,
      };
      existing.unitsSold += lc.qty;
      existing.revenue += scaledRev;
      if (scaledCost !== null) {
        existing.knownCost += scaledCost;
      }
      if (lc.mode === 'estimated') existing.hasEstimate = true;
      if (lc.mode === 'missing') existing.hasMissing = true;
      productAgg.set(lc.productId, existing);
    }
  }

  // Prevent double-counting a down payment recorded both on the Sale doc and as a DebtPaymentRecord on the same day
  const standaloneDebtPaymentsCollected = r(
    pDebtPayments.reduce((acc, dp) => {
      if (dp.raw.saleId && periodSaleIdsWithPayment.has(dp.raw.saleId)) {
        const linkedSale = pSales.find((s) => s.raw.id === dp.raw.saleId);
        if (linkedSale && Math.abs(Number(linkedSale.raw.amountPaid || 0) - Number(dp.raw.amountPaid || 0)) < 0.01) {
          return acc;
        }
      }
      return acc + dp.scaleAmount(Math.max(0, Number(dp.raw.amountPaid || 0)));
    }, 0),
  );

  cashFromImmediateSales = r(cashFromImmediateSales);
  downPaymentsOnCreditSales = r(downPaymentsOnCreditSales);
  creditSalesIssued = r(creditSalesIssued);
  uncollectedFromPeriodSales = r(uncollectedFromPeriodSales);
  const totalCashReceived = r(
    cashFromImmediateSales +
      downPaymentsOnCreditSales +
      standaloneDebtPaymentsCollected +
      otherIncome,
  );
  const collectionRatePct =
    totalSales > 0
      ? Math.round(((cashFromImmediateSales + downPaymentsOnCreditSales) / totalSales) * 1000) / 10
      : null;

  // Expenses breakdown — strictly separate inventory_purchase to prevent double-counting with COGS
  let coreOperatingExpenses = 0;
  let otherApplicableCosts = 0;
  let inventoryPurchaseExpenses = 0;
  const catMap = new Map<string, { amount: number; count: number; group: 'operating' | 'other_cost' | 'inventory_memo' }>();

  for (const eRec of pExpenses) {
    const e = eRec.raw;
    const amt = eRec.scaleAmount(Math.max(0, Number(e.amount || 0)));
    const cat = String(e.category || 'other');
    let group: 'operating' | 'other_cost' | 'inventory_memo' = 'operating';
    if (cat === 'inventory_purchase') {
      group = 'inventory_memo';
      inventoryPurchaseExpenses += amt;
    } else if (OTHER_APPLICABLE_COST_CATEGORIES.has(cat)) {
      group = 'other_cost';
      otherApplicableCosts += amt;
    } else {
      coreOperatingExpenses += amt;
    }
    const prev = catMap.get(cat) || { amount: 0, count: 0, group };
    catMap.set(cat, { amount: prev.amount + amt, count: prev.count + 1, group });
  }

  coreOperatingExpenses = r(coreOperatingExpenses);
  otherApplicableCosts = r(otherApplicableCosts);
  inventoryPurchaseExpenses = r(inventoryPurchaseExpenses);
  const totalOperatingExpenses = r(coreOperatingExpenses + otherApplicableCosts);

  const expenseBase = Math.max(0, coreOperatingExpenses + otherApplicableCosts + inventoryPurchaseExpenses);
  const expenseCategories: PnlExpenseCategoryRow[] = Array.from(catMap.entries())
    .map(([category, info]) => ({
      category,
      amount: r(info.amount),
      count: info.count,
      sharePct: expenseBase > 0 ? Math.round((info.amount / expenseBase) * 1000) / 10 : 0,
      group: info.group,
    }))
    .sort((a, b) => b.amount - a.amount);

  const recordedPurchasesTotal = r(
    pPurchases.reduce((acc, p) => acc + p.scaleAmount(Math.max(0, Number(p.raw.totalCost || 0))), 0),
  );
  const recordedPurchasesPaid = r(
    pPurchases
      .filter((p) => p.raw.paymentStatus === 'paid')
      .reduce((acc, p) => acc + p.scaleAmount(Math.max(0, Number(p.raw.totalCost || 0))), 0),
  );
  const recordedPurchasesUnpaid = r(
    pPurchases
      .filter((p) => p.raw.paymentStatus !== 'paid')
      .reduce((acc, p) => acc + p.scaleAmount(Math.max(0, Number(p.raw.totalCost || 0))), 0),
  );

  // COGS, Gross Profit, Net Profit / Net Loss
  let costReliability: PnlCostReliability = 'no_sales';
  let reliability: PnlDataReliability = 'no_activity';
  let costCoveragePct = 0;
  let cogs: number | null = 0;
  let grossProfit: number | null = 0;
  let grossMarginPct: number | null = null;
  let netProfit: number | null = r(otherIncome - totalOperatingExpenses);
  let netLoss: number | null = netProfit < 0 ? r(Math.abs(netProfit)) : 0;
  let isLoss = netProfit < 0;
  let netMarginPct: number | null =
    totalRevenue > 0 ? Math.round((netProfit / totalRevenue) * 1000) / 10 : null;

  if (pSales.length === 0) {
    costReliability = 'no_sales';
    reliability =
      pIncomes.length > 0 || pExpenses.length > 0 ? 'actual' : 'no_activity';
  } else {
    const covered = salesWithActualCostCount + salesWithEstimatedCostCount;
    costCoveragePct = Math.round((covered / pSales.length) * 1000) / 10;

    if (covered === 0) {
      // STRICT: Never invent profit when no cost prices are recorded
      costReliability = 'missing';
      reliability = 'incomplete';
      cogs = null;
      grossProfit = null;
      grossMarginPct = null;
      netProfit = null;
      netLoss = null;
      isLoss = false;
      netMarginPct = null;
    } else if (salesMissingCostCount === 0 && salesWithEstimatedCostCount === 0) {
      costReliability = 'reliable';
      reliability = 'actual';
      cogs = r(knownCogsSum);
      grossProfit = r(totalSales - cogs);
      grossMarginPct =
        totalSales > 0 ? Math.round((grossProfit / totalSales) * 1000) / 10 : null;
      netProfit = r(grossProfit + otherIncome - totalOperatingExpenses);
      isLoss = netProfit < 0;
      netLoss = isLoss ? r(Math.abs(netProfit)) : 0;
      netMarginPct =
        totalRevenue > 0 ? Math.round((netProfit / totalRevenue) * 1000) / 10 : null;
    } else {
      costReliability = 'partial';
      reliability = salesMissingCostCount > 0 ? 'incomplete' : 'estimated';
      cogs = r(knownCogsSum);
      grossProfit = r(totalSales - cogs);
      grossMarginPct =
        totalSales > 0 ? Math.round((grossProfit / totalSales) * 1000) / 10 : null;
      netProfit = r(grossProfit + otherIncome - totalOperatingExpenses);
      isLoss = netProfit < 0;
      netLoss = isLoss ? r(Math.abs(netProfit)) : 0;
      netMarginPct =
        totalRevenue > 0 ? Math.round((netProfit / totalRevenue) * 1000) / 10 : null;
    }
  }

  const productProfitability: PnlProductProfitRow[] = Array.from(productAgg.values())
    .map((item) => {
      const rev = r(item.revenue);
      const itemReliability: PnlDataReliability = item.hasMissing
        ? 'incomplete'
        : item.hasEstimate
          ? 'estimated'
          : 'actual';
      const itemCogs = item.hasMissing ? null : r(item.knownCost);
      const itemGp = itemCogs !== null ? r(rev - itemCogs) : null;
      const itemMargin =
        itemGp !== null && rev > 0 ? Math.round((itemGp / rev) * 1000) / 10 : null;
      return {
        productId: item.productId,
        name: item.name,
        sku: item.sku,
        unitsSold: item.unitsSold,
        revenue: rev,
        cogs: itemCogs,
        grossProfit: itemGp,
        marginPct: itemMargin,
        reliability: itemReliability,
        currentStock: item.currentStock,
      };
    })
    .sort((a, b) => (b.grossProfit ?? -Infinity) - (a.grossProfit ?? -Infinity) || b.revenue - a.revenue);

  const formulaExplanation =
    cogs === null
      ? `Gross Profit and Net Profit cannot be calculated reliably because ${salesMissingCostCount} of ${pSales.length} sale(s) lack recorded product cost prices.`
      : `Gross Profit = ${totalSales} (Sales) − ${cogs} (COGS) = ${grossProfit}. ${isLoss ? 'Net Loss' : 'Net Profit'} = ${grossProfit} (Gross Profit) + ${otherIncome} (Other Income) − ${coreOperatingExpenses} (Operating Expenses) − ${otherApplicableCosts} (Other Costs) = ${netProfit}. Inventory purchases (${inventoryPurchaseExpenses} expensed / ${recordedPurchasesTotal} POs) are excluded from expenses to prevent double-counting with COGS.`;

  return {
    currency,
    granularity,
    label,
    startDate,
    endDate,
    salesCount: pSales.length,
    expensesCount: pExpenses.length,
    totalSales,
    otherIncome,
    totalRevenue,
    cogs,
    grossProfit,
    grossMarginPct,
    coreOperatingExpenses,
    otherApplicableCosts,
    totalOperatingExpenses,
    netProfit,
    netLoss,
    isLoss,
    netMarginPct,
    reliability,
    costReliability,
    costCoveragePct,
    salesWithActualCostCount,
    salesWithEstimatedCostCount,
    salesMissingCostCount,
    cashCredit: {
      cashFromImmediateSales,
      downPaymentsOnCreditSales,
      standaloneDebtPaymentsCollected,
      otherIncomeCollected: otherIncome,
      totalCashReceived,
      creditSalesIssued,
      creditSalesCount,
      uncollectedFromPeriodSales,
      collectionRatePct,
    },
    inventoryMemo: {
      inventoryPurchaseExpenses,
      recordedPurchasesTotal,
      recordedPurchasesPaid,
      recordedPurchasesUnpaid,
      doubleCountPrevented: inventoryPurchaseExpenses > 0 || recordedPurchasesTotal > 0,
    },
    expenseCategories,
    productProfitability,
    formulaExplanation,
  };
}

function computeBalancesForBucket(params: {
  currency: string;
  referenceDate: string;
  sales: NormalizedRecord<Sale>[];
  debts: NormalizedRecord<DebtRecord>[];
  purchases: NormalizedRecord<Purchase>[];
  expenses: NormalizedRecord<Expense>[];
}): { receivables: PnlReceivablesSummary; payables: PnlPayablesSummary } {
  const { currency, referenceDate } = params;
  const r = (v: number) => roundForCurrency(v, currency);

  const openCustDebts = params.debts.filter(
    (d) =>
      d.raw.debtType === 'customer' &&
      d.raw.status !== 'paid' &&
      Number(d.raw.remainingBalance || 0) > 0,
  );
  const linkedSaleIds = new Set<string>();
  const openDebtIds = new Set<string>();
  for (const d of openCustDebts) {
    openDebtIds.add(d.raw.id);
    if (d.raw.saleId) linkedSaleIds.add(d.raw.saleId);
  }

  // Only add sales.balanceDue that is NOT already tracked in open customer DebtRecords
  const unlinkedOpenSales = params.sales.filter(
    (s) =>
      Number(s.raw.balanceDue || 0) > 0 &&
      !linkedSaleIds.has(s.raw.id) &&
      !(s.raw.linkedDebtId && openDebtIds.has(s.raw.linkedDebtId)),
  );

  const fromDebtLedger = r(
    openCustDebts.reduce((acc, d) => acc + d.scaleAmount(Math.max(0, Number(d.raw.remainingBalance || 0))), 0),
  );
  const fromUnlinkedCreditSales = r(
    unlinkedOpenSales.reduce((acc, s) => acc + s.scaleAmount(Math.max(0, Number(s.raw.balanceDue || 0))), 0),
  );
  const overdueCustDebts = openCustDebts.filter(
    (d) => d.raw.status === 'overdue' || (isIsoDate(d.raw.dueDate) && d.raw.dueDate.slice(0, 10) < referenceDate),
  );
  const overdueUnlinkedSales = unlinkedOpenSales.filter(
    (s) => isIsoDate(s.raw.dueDate) && s.raw.dueDate.slice(0, 10) < referenceDate,
  );
  const recOverdueAmount = r(
    overdueCustDebts.reduce((a, d) => a + d.scaleAmount(Math.max(0, Number(d.raw.remainingBalance || 0))), 0) +
      overdueUnlinkedSales.reduce((a, s) => a + s.scaleAmount(Math.max(0, Number(s.raw.balanceDue || 0))), 0),
  );

  const openBizDebts = params.debts.filter(
    (d) =>
      d.raw.debtType === 'business' &&
      d.raw.status !== 'paid' &&
      Number(d.raw.remainingBalance || 0) > 0,
  );
  const unpaidPurchases = params.purchases.filter((p) => p.raw.paymentStatus === 'unpaid');
  const unpaidExpenses = params.expenses.filter(
    (e) => e.raw.paymentStatus === 'unpaid' || e.raw.paymentStatus === 'pending',
  );

  const fromBusinessDebts = r(
    openBizDebts.reduce((a, d) => a + d.scaleAmount(Math.max(0, Number(d.raw.remainingBalance || 0))), 0),
  );
  const fromUnpaidPurchases = r(
    unpaidPurchases.reduce((a, p) => a + p.scaleAmount(Math.max(0, Number(p.raw.totalCost || 0))), 0),
  );
  const fromUnpaidExpenses = r(
    unpaidExpenses.reduce((a, e) => a + e.scaleAmount(Math.max(0, Number(e.raw.amount || 0))), 0),
  );

  const overdueBizDebts = openBizDebts.filter(
    (d) => d.raw.status === 'overdue' || (isIsoDate(d.raw.dueDate) && d.raw.dueDate.slice(0, 10) < referenceDate),
  );
  const overduePurchases = unpaidPurchases.filter(
    (p) => isIsoDate(p.raw.dueDate) && p.raw.dueDate.slice(0, 10) < referenceDate,
  );
  const overdueExpenses = unpaidExpenses.filter(
    (e) => isIsoDate(e.raw.dueDate) && e.raw.dueDate.slice(0, 10) < referenceDate,
  );
  const payOverdueAmount = r(
    overdueBizDebts.reduce((a, d) => a + d.scaleAmount(Math.max(0, Number(d.raw.remainingBalance || 0))), 0) +
      overduePurchases.reduce((a, p) => a + p.scaleAmount(Math.max(0, Number(p.raw.totalCost || 0))), 0) +
      overdueExpenses.reduce((a, e) => a + e.scaleAmount(Math.max(0, Number(e.raw.amount || 0))), 0),
  );

  return {
    receivables: {
      totalOutstanding: r(fromDebtLedger + fromUnlinkedCreditSales),
      fromDebtLedger,
      fromUnlinkedCreditSales,
      openCount: openCustDebts.length + unlinkedOpenSales.length,
      overdueAmount: recOverdueAmount,
      overdueCount: overdueCustDebts.length + overdueUnlinkedSales.length,
    },
    payables: {
      totalOutstanding: r(fromBusinessDebts + fromUnpaidPurchases + fromUnpaidExpenses),
      fromBusinessDebts,
      fromUnpaidPurchases,
      fromUnpaidExpenses,
      openCount: openBizDebts.length + unpaidPurchases.length + unpaidExpenses.length,
      overdueAmount: payOverdueAmount,
      overdueCount: overdueBizDebts.length + overduePurchases.length + overdueExpenses.length,
    },
  };
}

export function computeCompleteProfitLossReport(
  input: ComputeProfitLossInput,
): CompleteProfitLossReport {
  const tz = input.timezone || 'UTC';
  const primaryCurrency = normalizeCurrencyCode(input.currency) || 'TZS';
  const companyId = input.companyId?.trim() || null;
  const branchId = input.branchId?.trim() || null;
  const referenceDate = isIsoDate(input.referenceDate)
    ? input.referenceDate.slice(0, 10)
    : resolvePnlDateInTimezone(new Date(), tz);

  const products = (input.products || []).filter(
    (p) =>
      p.status !== 'archived' &&
      (!p.businessId || p.businessId === input.businessId),
  );
  const productById = new Map<string, Product>(products.map((p) => [p.id, p]));

  const allBizSales = (input.sales || []).filter((s) => !s.businessId || s.businessId === input.businessId);
  const allBizIncomes = (input.incomes || []).filter((i) => !i.businessId || i.businessId === input.businessId);
  const allBizExpenses = (input.expenses || []).filter((e) => !e.businessId || e.businessId === input.businessId);
  const allBizPurchases = (input.purchases || []).filter((p) => !p.businessId || p.businessId === input.businessId);
  const allBizDebts = (input.debts || []).filter((d) => !d.businessId || d.businessId === input.businessId);
  const allBizDebtPayments = (input.debtPayments || []).filter(
    (dp) => !dp.businessId || dp.businessId === input.businessId,
  );

  const unassignedBranchRecordsCount =
    allBizSales.filter((s) => !s.branchId).length +
    allBizExpenses.filter((e) => !e.branchId).length;

  const scopedSales = allBizSales.filter((s) => matchesScope(s, input.businessId, companyId, branchId));
  const scopedIncomes = allBizIncomes.filter((i) => matchesScope(i, input.businessId, companyId, branchId));
  const scopedExpenses = allBizExpenses.filter((e) => matchesScope(e, input.businessId, companyId, branchId));
  // Purchases / DebtPayments don't carry branchId on legacy docs; include only when not strictly branch-filtered
  const scopedPurchases = branchId ? [] : allBizPurchases;
  const scopedDebts = allBizDebts.filter((d) => matchesScope(d, input.businessId, companyId, branchId));
  const scopedDebtPayments = branchId ? [] : allBizDebtPayments;

  let recordsWithoutCurrencyCount = 0;
  const detectedCurrencies = new Set<string>();
  const resolveRecCur = (raw: unknown): string => {
    const norm = normalizeCurrencyCode(raw);
    if (!norm) {
      recordsWithoutCurrencyCount += 1;
      detectedCurrencies.add(primaryCurrency);
      return primaryCurrency;
    }
    detectedCurrencies.add(norm);
    return norm;
  };

  const normSales = scopedSales.map((s) => ({
    raw: s,
    date: recordDateOf(s.saleDate, s.createdAt, tz),
    currency: resolveRecCur(s.currency),
    scaleAmount: (n: number) => n,
  }));
  const normIncomes = scopedIncomes.map((i) => ({
    raw: i,
    date: recordDateOf(i.incomeDate, i.createdAt, tz),
    currency: resolveRecCur(i.currency),
    scaleAmount: (n: number) => n,
  }));
  const normExpenses = scopedExpenses.map((e) => ({
    raw: e,
    date: recordDateOf(e.expenseDate, e.createdAt, tz),
    currency: resolveRecCur(e.currency),
    scaleAmount: (n: number) => n,
  }));
  const normPurchases = scopedPurchases.map((p) => ({
    raw: p,
    date: recordDateOf(p.purchaseDate, p.createdAt, tz),
    currency: resolveRecCur(p.currency),
    scaleAmount: (n: number) => n,
  }));
  const normDebts = scopedDebts.map((d) => ({
    raw: d,
    date: recordDateOf(d.debtDate, d.createdAt, tz),
    currency: resolveRecCur(d.currency),
    scaleAmount: (n: number) => n,
  }));
  const normDebtPayments = scopedDebtPayments.map((dp) => ({
    raw: dp,
    date: recordDateOf(dp.paymentDate, dp.createdAt, tz),
    currency: resolveRecCur(dp.currency),
    scaleAmount: (n: number) => n,
  }));

  if (detectedCurrencies.size === 0) {
    detectedCurrencies.add(primaryCurrency);
  }
  const availableCurrencies = Array.from(detectedCurrencies).sort((a, b) =>
    a === primaryCurrency ? -1 : b === primaryCurrency ? 1 : a.localeCompare(b),
  );
  const hasMixedCurrencies = availableCurrencies.length > 1;

  const bounds = getPnlPeriodBounds(input.granularity, referenceDate);

  const buildBucket = (
    bucketCurrency: string,
    salesSet: NormalizedRecord<Sale>[],
    incomesSet: NormalizedRecord<Income>[],
    expensesSet: NormalizedRecord<Expense>[],
    purchasesSet: NormalizedRecord<Purchase>[],
    debtsSet: NormalizedRecord<DebtRecord>[],
    debtPaymentsSet: NormalizedRecord<DebtPaymentRecord>[],
  ): PnlCurrencyBucketReport => {
    const current = computeStatementForBucket({
      currency: bucketCurrency,
      granularity: input.granularity,
      label: bounds.current.label,
      startDate: bounds.current.start,
      endDate: bounds.current.end,
      sales: salesSet,
      incomes: incomesSet,
      expenses: expensesSet,
      purchases: purchasesSet,
      debtPayments: debtPaymentsSet,
      productById,
      primaryCurrency,
    });
    const previous = computeStatementForBucket({
      currency: bucketCurrency,
      granularity: input.granularity,
      label: bounds.previous.label,
      startDate: bounds.previous.start,
      endDate: bounds.previous.end,
      sales: salesSet,
      incomes: incomesSet,
      expenses: expensesSet,
      purchases: purchasesSet,
      debtPayments: debtPaymentsSet,
      productById,
      primaryCurrency,
    });
    const series: PnlSeriesPoint[] = bounds.series.map((slot) => {
      const st = computeStatementForBucket({
        currency: bucketCurrency,
        granularity: input.granularity,
        label: slot.label,
        startDate: slot.start,
        endDate: slot.end,
        sales: salesSet,
        incomes: incomesSet,
        expenses: expensesSet,
        purchases: purchasesSet,
        debtPayments: debtPaymentsSet,
        productById,
        primaryCurrency,
      });
      return {
        key: slot.key,
        label: slot.label,
        startDate: slot.start,
        endDate: slot.end,
        totalSales: st.totalSales,
        otherIncome: st.otherIncome,
        cogs: st.cogs,
        grossProfit: st.grossProfit,
        operatingExpenses: st.totalOperatingExpenses,
        netProfit: st.netProfit,
        cashReceived: st.cashCredit.totalCashReceived,
        isLoss: st.isLoss,
        reliability: st.reliability,
      };
    });
    const balances = computeBalancesForBucket({
      currency: bucketCurrency,
      referenceDate,
      sales: salesSet,
      debts: debtsSet,
      purchases: purchasesSet,
      expenses: expensesSet,
    });

    return {
      currency: bucketCurrency,
      current,
      previous,
      comparison: {
        previousLabel: previous.label,
        previousStartDate: previous.startDate,
        previousEndDate: previous.endDate,
        totalSales: safeDelta(current.totalSales, previous.totalSales, bucketCurrency),
        cogs: safeDelta(current.cogs, previous.cogs, bucketCurrency),
        grossProfit: safeDelta(current.grossProfit, previous.grossProfit, bucketCurrency),
        operatingExpenses: safeDelta(
          current.totalOperatingExpenses,
          previous.totalOperatingExpenses,
          bucketCurrency,
        ),
        netProfit: safeDelta(current.netProfit, previous.netProfit, bucketCurrency),
        cashReceived: safeDelta(
          current.cashCredit.totalCashReceived,
          previous.cashCredit.totalCashReceived,
          bucketCurrency,
        ),
      },
      series,
      receivables: balances.receivables,
      payables: balances.payables,
    };
  };

  // Build isolated per-currency buckets so currencies are NEVER mixed silently
  const currencyBuckets: Record<string, PnlCurrencyBucketReport> = {};
  for (const cur of availableCurrencies) {
    currencyBuckets[cur] = buildBucket(
      cur,
      normSales.filter((x) => x.currency === cur),
      normIncomes.filter((x) => x.currency === cur),
      normExpenses.filter((x) => x.currency === cur),
      normPurchases.filter((x) => x.currency === cur),
      normDebts.filter((x) => x.currency === cur),
      normDebtPayments.filter((x) => x.currency === cur),
    );
  }

  // Optional FX consolidation ONLY when explicitly requested AND verified FX rates cover all currencies
  let isConsolidatedFx = false;
  let fxNotice: string | null = null;
  let fxRateUpdatedAtIso: string | null = null;
  let fxStale = false;
  const missingFxCurrencies: string[] = [];
  const requestedCur = normalizeCurrencyCode(input.targetCurrency) || primaryCurrency;
  let activeCurrency = availableCurrencies.includes(requestedCur) ? requestedCur : availableCurrencies[0];
  let activeBucket = currencyBuckets[activeCurrency];

  if (input.consolidateWithFx && hasMixedCurrencies) {
    const rateByCur = new Map<string, number>();
    for (const cur of availableCurrencies) {
      if (cur === requestedCur) {
        rateByCur.set(cur, 1);
      } else {
        const conv = convertAmountSafe({ amount: 1, currency: cur }, requestedCur, input.fxSnapshot);
        if (conv.ok) {
          rateByCur.set(cur, conv.rateUsed);
          if (conv.stale) fxStale = true;
          if (conv.rateUpdatedAtIso) fxRateUpdatedAtIso = conv.rateUpdatedAtIso;
        } else {
          missingFxCurrencies.push(cur);
        }
      }
    }

    if (missingFxCurrencies.length === 0) {
      const bindScaler = <T,>(items: NormalizedRecord<T>[]): NormalizedRecord<T>[] =>
        items.map((x) => {
          const factor = rateByCur.get(x.currency) ?? 1;
          return {
            ...x,
            scaleAmount: (n: number) => n * factor,
          };
        });
      activeBucket = buildBucket(
        requestedCur,
        bindScaler(normSales),
        bindScaler(normIncomes),
        bindScaler(normExpenses),
        bindScaler(normPurchases),
        bindScaler(normDebts),
        bindScaler(normDebtPayments),
      );
      activeCurrency = requestedCur;
      isConsolidatedFx = true;
      fxNotice = fxStale
        ? `Consolidated into ${requestedCur} using cached FX rates (may be outdated). Original currency buckets remain preserved.`
        : `Consolidated into ${requestedCur} using verified FX rates updated ${fxRateUpdatedAtIso || 'recently'}.`;
    } else {
      fxNotice = `Cannot combine ${missingFxCurrencies.join(', ')} into ${requestedCur} because verified exchange rates are unavailable. Displaying ${activeCurrency} only to prevent mixed-currency errors.`;
    }
  } else if (hasMixedCurrencies) {
    fxNotice = `Multiple currencies detected (${availableCurrencies.join(', ')}). Showing exact ${activeCurrency} records separately so amounts are never mixed.`;
  }

  const productsMissingCostCount = products.filter(
    (p) => !Number.isFinite(Number(p.costPrice)) || Number(p.costPrice) <= 0,
  ).length;
  const unpaidExpensesCount = scopedExpenses.filter(
    (e) => e.paymentStatus === 'unpaid' || e.paymentStatus === 'pending',
  ).length;
  const debtsMissingDueDateCount = scopedDebts.filter(
    (d) => d.status !== 'paid' && !isIsoDate(d.dueDate),
  ).length;

  const disclosures: string[] = [];
  if (activeBucket.current.salesMissingCostCount > 0) {
    disclosures.push(
      `${activeBucket.current.salesMissingCostCount} sale(s) in this period are missing reliable cost prices; profit is marked ${activeBucket.current.reliability}.`,
    );
  }
  if (activeBucket.current.salesWithEstimatedCostCount > 0) {
    disclosures.push(
      `${activeBucket.current.salesWithEstimatedCostCount} sale(s) used current inventory catalog cost prices (marked Estimated) because line-item cost was not captured at checkout.`,
    );
  }
  if (productsMissingCostCount > 0) {
    disclosures.push(`${productsMissingCostCount} active product(s) do not have a cost price set in Inventory.`);
  }
  if (activeBucket.current.inventoryMemo.doubleCountPrevented) {
    disclosures.push(
      'Inventory purchases are shown separately and excluded from operating expenses to avoid double-counting with Cost of Goods Sold (COGS).',
    );
  }
  if (unpaidExpensesCount > 0) {
    disclosures.push(
      `${unpaidExpensesCount} expense(s) are marked pending or unpaid and are also tracked under Outstanding Payables.`,
    );
  }
  if ((input.unconfirmedOfflineCount || 0) > 0) {
    disclosures.push(
      `${input.unconfirmedOfflineCount} unconfirmed offline record(s) are excluded until verified by Firebase.`,
    );
  }
  if (branchId && (scopedPurchases.length === 0 && allBizPurchases.length > 0)) {
    disclosures.push(
      'Branch-level view excludes legacy purchase orders and standalone debt payments that do not carry a branch ID.',
    );
  }
  if (fxNotice) {
    disclosures.push(fxNotice);
  }

  return {
    businessId: input.businessId,
    businessName: input.businessName,
    companyId,
    branchId,
    branchName: input.branchName || null,
    primaryCurrency,
    activeCurrency,
    granularity: input.granularity,
    referenceDate,
    timezone: tz,
    generatedAtIso: new Date().toISOString(),
    isConsolidatedFx,
    fxNotice,
    availableCurrencies,
    currencyBuckets,
    activeBucket,
    dataQuality: {
      salesMissingCostCount: activeBucket.current.salesMissingCostCount,
      salesUsingCatalogCostEstimateCount: activeBucket.current.salesWithEstimatedCostCount,
      productsMissingCostCount,
      unpaidExpensesCount,
      debtsMissingDueDateCount,
      recordsWithoutCurrencyCount,
      unconfirmedOfflineCount: input.unconfirmedOfflineCount || 0,
      unassignedBranchRecordsCount,
      hasMixedCurrencies,
      availableCurrencies,
      convertedToCurrency: isConsolidatedFx ? requestedCur : null,
      fxRateUpdatedAtIso,
      fxStale,
      missingFxCurrencies,
      disclosures,
    },
  };
}
