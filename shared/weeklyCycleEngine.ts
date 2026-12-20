import type {
  DebtPaymentRecord,
  DebtRecord,
  Expense,
  Income,
  Product,
  Purchase,
  Sale,
  StockMovementRecord,
  SupportedCurrency,
  WeeklyAiInsights,
  WeeklyBusinessReport,
  WeeklyBusinessStats,
  WeeklyComparisonResult,
  WeeklyInventoryMovements,
  WeeklyProductSoldSummary,
  WeeklyReportGenerationSource,
} from '../src/types/domain.js';
import { safeRoundCurrency, safeSumMoney } from './inventoryHelpers.js';
import {
  DEFAULT_SALES_TIMEZONE,
  getTzDateKey,
  getWeekStartDateKey,
  resolveSaleDateKey,
} from './salesAggregation.js';

export const WEEKLY_CYCLE_TIMEZONE = DEFAULT_SALES_TIMEZONE; // 'Africa/Dar_es_Salaam'

export function resolveWeeklyCycleTimezone(timezone?: string | null): string {
  const trimmed = typeof timezone === 'string' ? timezone.trim() : '';
  if (!trimmed || trimmed.length < 2 || trimmed.toUpperCase() === 'UTC') {
    return WEEKLY_CYCLE_TIMEZONE;
  }
  return trimmed;
}

export interface WeeklyCycleBounds {
  timezone: string;
  referenceDateKey: string;
  weekStartDate: string; // Monday YYYY-MM-DD (00:00:00 local)
  weekEndDate: string; // Sunday YYYY-MM-DD (23:59:59 local)
  weekStartIso: string; // e.g. 2026-11-30T00:00:00
  weekEndIso: string; // e.g. 2026-12-06T23:59:59
  previousWeekStartDate: string;
  previousWeekEndDate: string;
  nextWeekStartDate: string;
}

export function addDaysToIsoDate(dateIso: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateIso || '').trim());
  if (!match) return dateIso;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month, day));
  utc.setUTCDate(utc.getUTCDate() + deltaDays);
  return utc.toISOString().slice(0, 10);
}

export function buildWeeklyReportDocId(businessId: string, weekStartDate: string): string {
  const compact = (weekStartDate || '').replace(/[^0-9]/g, '').slice(0, 8);
  const safeBiz = (businessId || 'biz').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
  return `wrep_${safeBiz}_${compact}`;
}

export function getWeeklyCycleBounds(
  input: Date | string | number = new Date(),
  timezone: string = WEEKLY_CYCLE_TIMEZONE,
): WeeklyCycleBounds {
  const safeTz = resolveWeeklyCycleTimezone(timezone);
  const referenceDateKey = getTzDateKey(input, safeTz);
  const weekStartDate = getWeekStartDateKey(referenceDateKey);
  const weekEndDate = addDaysToIsoDate(weekStartDate, 6);
  return {
    timezone: safeTz,
    referenceDateKey,
    weekStartDate,
    weekEndDate,
    weekStartIso: `${weekStartDate}T00:00:00`,
    weekEndIso: `${weekEndDate}T23:59:59`,
    previousWeekStartDate: addDaysToIsoDate(weekStartDate, -7),
    previousWeekEndDate: addDaysToIsoDate(weekStartDate, -1),
    nextWeekStartDate: addDaysToIsoDate(weekStartDate, 7),
  };
}

export function checkWeeklyReportingRollover(
  storedWeekStart: string | null | undefined,
  timezone?: string | null,
  referenceDate: Date = new Date(),
): {
  currentWeekStartDate: string;
  currentWeekEndDate: string;
  rolledOver: boolean;
} {
  const bounds = getWeeklyCycleBounds(referenceDate, resolveWeeklyCycleTimezone(timezone));
  const normalizedStored = (storedWeekStart || '').trim();
  const rolledOver = Boolean(normalizedStored && normalizedStored !== bounds.weekStartDate);
  return {
    currentWeekStartDate: bounds.weekStartDate,
    currentWeekEndDate: bounds.weekEndDate,
    rolledOver,
  };
}

export function getTimezoneHourMinute(
  input: Date = new Date(),
  timezone: string = WEEKLY_CYCLE_TIMEZONE,
): { hour: number; minute: number; weekdayShort: string } {
  const safeTz = resolveWeeklyCycleTimezone(timezone);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      hour12: false,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(input);
    const hourRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const minuteRaw = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const weekdayShort = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
    return {
      hour: Number.isFinite(hourRaw) ? hourRaw % 24 : 0,
      minute: Number.isFinite(minuteRaw) ? minuteRaw : 0,
      weekdayShort,
    };
  } catch {
    return {
      hour: input.getUTCHours(),
      minute: input.getUTCMinutes(),
      weekdayShort: 'Mon',
    };
  }
}

export function resolveRecordDateKey(
  rawDate: string | undefined,
  fallbackTimestamp: unknown,
  timezone: string = WEEKLY_CYCLE_TIMEZONE,
): string {
  const safeTz = resolveWeeklyCycleTimezone(timezone);
  const trimmed = (rawDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  if (trimmed) {
    return getTzDateKey(trimmed, safeTz);
  }
  if (fallbackTimestamp) {
    return getTzDateKey(fallbackTimestamp, safeTz);
  }
  return '';
}

function roundPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function computePctChange(current: number, previous: number): number {
  if (previous === 0) {
    if (current === 0) return 0;
    return current > 0 ? 100 : -100;
  }
  return roundPct(((current - previous) / Math.abs(previous)) * 100);
}

function computeDeterministicFingerprint(parts: string[]): string {
  // FNV-1a 64-bit style dual 32-bit digest for stable cross-runtime signature
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const joined = parts.sort().join('|');
  for (let i = 0; i < joined.length; i++) {
    const code = joined.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export interface ComputeWeeklyReportInput {
  businessId: string;
  ownerId: string;
  businessName: string;
  currency: SupportedCurrency;
  timezone?: string;
  weekStartDate: string; // Monday YYYY-MM-DD
  status?: 'open' | 'closed';
  generationSource?: WeeklyReportGenerationSource;
  sales: readonly Sale[];
  expenses: readonly Expense[];
  incomes: readonly Income[];
  purchases: readonly Purchase[];
  products: readonly Product[];
  debts: readonly DebtRecord[];
  debtPayments: readonly DebtPaymentRecord[];
  stockMovements?: readonly StockMovementRecord[];
  previousWeekReport?: Pick<
    WeeklyBusinessReport,
    'weekStartDate' | 'weekEndDate' | 'totalSales' | 'totalExpenses' | 'netProfit' | 'salesCount' | 'paymentsReceived'
  > | null;
  closedAtIso?: string;
  syncRevision?: number;
  existingAiInsights?: WeeklyAiInsights | null;
}

export function computeWeeklyBusinessReport(
  input: ComputeWeeklyReportInput,
): WeeklyBusinessReport {
  const timezone = resolveWeeklyCycleTimezone(input.timezone);
  const bounds = getWeeklyCycleBounds(input.weekStartDate, timezone);
  const { weekStartDate, weekEndDate } = bounds;
  const status: 'open' | 'closed' = input.status || 'closed';
  const generationSource: WeeklyReportGenerationSource = input.generationSource || 'auto_catchup';
  const stockMovements = input.stockMovements || [];

  const bizProducts = input.products.filter((p) => p.businessId === input.businessId);
  const productById = new Map<string, Product>();
  for (const p of bizProducts) {
    productById.set(p.id, p);
  }

  const fingerprintParts: string[] = [];

  // 1. Sales strictly within [weekStartDate, weekEndDate]
  const weekSales = input.sales.filter((sale) => {
    if (sale.businessId !== input.businessId) return false;
    const key = resolveSaleDateKey(sale, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });

  const totalSales = safeRoundCurrency(
    safeSumMoney(weekSales, (s) => Math.max(0, Number(s.totalAmount) || 0)),
  );
  const salesCount = weekSales.length;

  let cogsAccumulator = 0;
  const productSoldMap = new Map<string, WeeklyProductSoldSummary>();
  const dailySalesMap = new Map<string, number>();

  for (const sale of weekSales) {
    const saleKey = resolveSaleDateKey(sale, timezone);
    const saleTotal = Math.max(0, Number(sale.totalAmount) || 0);
    dailySalesMap.set(saleKey, safeRoundCurrency((dailySalesMap.get(saleKey) || 0) + saleTotal));
    fingerprintParts.push(`S:${sale.id}:${saleKey}:${saleTotal}:${Number(sale.amountPaid || 0)}`);

    let saleItemsCogs = 0;
    const items = Array.isArray(sale.items) ? sale.items : [];
    for (const item of items) {
      const qty = Math.max(0, Number(item.quantity) || 0);
      const lineTotal = Math.max(
        0,
        Number(item.lineTotal || (Number(item.unitPrice) || 0) * qty) || 0,
      );
      const matchedProduct = item.productId ? productById.get(item.productId) : undefined;
      const unitCost =
        Number.isFinite(Number(item.costPrice)) && Number(item.costPrice) > 0
          ? Number(item.costPrice)
          : matchedProduct
            ? Math.max(0, Number(matchedProduct.costPrice) || 0)
            : 0;
      const itemCogs = safeRoundCurrency(unitCost * qty);
      saleItemsCogs = safeRoundCurrency(saleItemsCogs + itemCogs);

      const mapKey = item.productId || item.productName || 'unknown';
      const existing = productSoldMap.get(mapKey);
      if (existing) {
        existing.unitsSold += qty;
        existing.revenue = safeRoundCurrency(existing.revenue + lineTotal);
        existing.cogs = safeRoundCurrency(existing.cogs + itemCogs);
      } else {
        productSoldMap.set(mapKey, {
          productId: item.productId || mapKey,
          productName: item.productName || matchedProduct?.name || 'Item',
          sku: matchedProduct?.sku || undefined,
          unit: matchedProduct?.unit || undefined,
          unitsSold: qty,
          revenue: safeRoundCurrency(lineTotal),
          cogs: itemCogs,
          remainingStock: matchedProduct ? Math.max(0, Number(matchedProduct.quantity) || 0) : 0,
        });
      }
    }

    if (items.length === 0 && Number.isFinite(Number(sale.totalCost))) {
      saleItemsCogs = Math.max(0, Number(sale.totalCost) || 0);
    }
    cogsAccumulator = safeRoundCurrency(cogsAccumulator + saleItemsCogs);
  }

  const productsSold = Array.from(productSoldMap.values())
    .sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue)
    .slice(0, 40);

  let bestDayDate: string | null = null;
  let bestDaySales = 0;
  for (const [dayKey, dayTotal] of dailySalesMap.entries()) {
    if (dayTotal > bestDaySales || (dayTotal === bestDaySales && (!bestDayDate || dayKey < bestDayDate))) {
      bestDayDate = dayKey;
      bestDaySales = dayTotal;
    }
  }

  // 2. Expenses strictly within [weekStartDate, weekEndDate]
  const weekExpenses = input.expenses.filter((exp) => {
    if (exp.businessId !== input.businessId) return false;
    const key = resolveRecordDateKey(exp.expenseDate, exp.createdAt ?? exp.updatedAt, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });

  const totalExpenses = safeRoundCurrency(
    safeSumMoney(weekExpenses, (e) => Math.max(0, Number(e.amount) || 0)),
  );
  const operatingExpenses = safeRoundCurrency(
    safeSumMoney(
      weekExpenses.filter((e) => e.category !== 'inventory_purchase'),
      (e) => Math.max(0, Number(e.amount) || 0),
    ),
  );
  const expensesCount = weekExpenses.length;
  const expenseByCategory: Record<string, number> = {};
  for (const exp of weekExpenses) {
    const cat = (exp.category || 'other').trim() || 'other';
    const amt = Math.max(0, Number(exp.amount) || 0);
    expenseByCategory[cat] = safeRoundCurrency((expenseByCategory[cat] || 0) + amt);
    fingerprintParts.push(`E:${exp.id}:${exp.expenseDate || ''}:${amt}`);
  }

  // 3. Other Income strictly within [weekStartDate, weekEndDate]
  const weekIncomes = input.incomes.filter((inc) => {
    if (inc.businessId !== input.businessId) return false;
    const key = resolveRecordDateKey(inc.incomeDate, inc.createdAt ?? inc.updatedAt, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });
  const otherIncome = safeRoundCurrency(
    safeSumMoney(weekIncomes, (i) => Math.max(0, Number(i.amount) || 0)),
  );
  for (const inc of weekIncomes) {
    fingerprintParts.push(`I:${inc.id}:${inc.incomeDate || ''}:${Number(inc.amount || 0)}`);
  }

  // 4. Recorded Profit Calculations (exact actuals; exclude inventory_purchase to avoid double-counting with COGS)
  const cogs = safeRoundCurrency(cogsAccumulator);
  const grossProfit = safeRoundCurrency(totalSales - cogs);
  const netProfit = safeRoundCurrency(grossProfit + otherIncome - operatingExpenses);
  const profitMarginPct = totalSales > 0 ? roundPct((netProfit / totalSales) * 100) : 0;

  // 5. Payments Received (zero double counting & strict [weekStartDate, weekEndDate] attribution)
  const bizDebtPayments = input.debtPayments.filter((dp) => dp.businessId === input.businessId);
  const initPaymentSaleIds = new Set<string>();
  const nonInitPaidBySaleId = new Map<string, number>();

  for (const dp of bizDebtPayments) {
    if (dp.debtType !== 'customer') continue;
    if (dp.saleId && dp.id.startsWith('pay_init_')) {
      initPaymentSaleIds.add(dp.saleId);
    } else if (dp.saleId && !dp.id.startsWith('pay_init_')) {
      const prev = nonInitPaidBySaleId.get(dp.saleId) || 0;
      nonInitPaidBySaleId.set(dp.saleId, safeRoundCurrency(prev + Math.max(0, Number(dp.amountPaid) || 0)));
    }
  }

  const weekCustomerDebtPayments = bizDebtPayments.filter((dp) => {
    if (dp.debtType !== 'customer') return false;
    const key = resolveRecordDateKey(dp.paymentDate, dp.createdAt, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });

  let paymentsReceived = safeRoundCurrency(
    safeSumMoney(weekCustomerDebtPayments, (dp) => Math.max(0, Number(dp.amountPaid) || 0)),
  );
  let paymentsReceivedCount = weekCustomerDebtPayments.length;

  for (const dp of weekCustomerDebtPayments) {
    fingerprintParts.push(`DP:${dp.id}:${dp.paymentDate || ''}:${Number(dp.amountPaid || 0)}`);
  }

  for (const sale of weekSales) {
    if (initPaymentSaleIds.has(sale.id)) {
      // Initial payment recorded on saleDate inside debt_payments (`pay_init_<saleId>`)
      continue;
    }
    const totalSalePaid = Math.max(0, Number(sale.amountPaid) || 0);
    const subsequentDebtPays = nonInitPaidBySaleId.get(sale.id) || 0;
    const initialDirectCash = Math.max(0, safeRoundCurrency(totalSalePaid - subsequentDebtPays));
    if (initialDirectCash > 0) {
      paymentsReceived = safeRoundCurrency(paymentsReceived + initialDirectCash);
      paymentsReceivedCount += 1;
    }
  }

  // Supplier payments made during the week
  const weekBusinessDebtPayments = bizDebtPayments.filter((dp) => {
    if (dp.debtType !== 'business') return false;
    const key = resolveRecordDateKey(dp.paymentDate, dp.createdAt, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });
  const weekPurchases = input.purchases.filter((pur) => {
    if (pur.businessId !== input.businessId) return false;
    const key = resolveRecordDateKey(pur.purchaseDate, pur.createdAt ?? pur.updatedAt, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });

  const bizInitPurchaseDebtIds = new Set<string>(
    input.debts
      .filter((d) => d.businessId === input.businessId && d.debtType === 'business' && d.saleId)
      .map((d) => String(d.saleId)),
  );

  let supplierPaymentsMade = safeRoundCurrency(
    safeSumMoney(weekBusinessDebtPayments, (dp) => Math.max(0, Number(dp.amountPaid) || 0)),
  );
  for (const dp of weekBusinessDebtPayments) {
    fingerprintParts.push(`SP:${dp.id}:${dp.paymentDate || ''}:${Number(dp.amountPaid || 0)}`);
  }
  for (const pur of weekPurchases) {
    const purCost = Math.max(0, Number(pur.totalCost) || 0);
    fingerprintParts.push(`PU:${pur.id}:${pur.purchaseDate || ''}:${purCost}:${pur.paymentStatus || ''}`);
    if (bizInitPurchaseDebtIds.has(pur.id)) continue;
    const purPaid = pur.paymentStatus === 'paid' ? purCost : 0;
    if (purPaid > 0) {
      supplierPaymentsMade = safeRoundCurrency(supplierPaymentsMade + purPaid);
    }
  }

  // 6. Reconciled Customer Debts & Supplier Debts (point-in-time snapshot, zero double counting)
  const bizDebts = input.debts.filter((d) => d.businessId === input.businessId);
  const linkedSaleDebtSaleIds = new Set<string>();
  const linkedPurchaseIds = new Set<string>();

  const openCustomerDebts = bizDebts.filter((d) => {
    if (d.debtType === 'customer' && d.saleId) {
      linkedSaleDebtSaleIds.add(d.saleId);
    }
    return d.debtType === 'customer' && d.status !== 'paid' && Number(d.remainingBalance || 0) > 0;
  });

  const openBusinessDebts = bizDebts.filter((d) => {
    if (d.debtType === 'business' && d.saleId) {
      linkedPurchaseIds.add(d.saleId);
    }
    return d.debtType === 'business' && d.status !== 'paid' && Number(d.remainingBalance || 0) > 0;
  });

  const unlinkedUnpaidSales = input.sales.filter(
    (s) =>
      s.businessId === input.businessId &&
      Number(s.balanceDue || 0) > 0 &&
      !linkedSaleDebtSaleIds.has(s.id) &&
      !(s.linkedDebtId && bizDebts.some((d) => d.id === s.linkedDebtId)),
  );

  const unlinkedUnpaidPurchases = input.purchases.filter(
    (p) =>
      p.businessId === input.businessId &&
      p.paymentStatus === 'unpaid' &&
      Number(p.totalCost || 0) > 0 &&
      !linkedPurchaseIds.has(p.id),
  );

  const outstandingCustomerDebts = safeRoundCurrency(
    safeSumMoney(openCustomerDebts, (d) => Math.max(0, Number(d.remainingBalance) || 0)) +
      safeSumMoney(unlinkedUnpaidSales, (s) => Math.max(0, Number(s.balanceDue) || 0)),
  );
  const unpaidCustomerDebtsCount = openCustomerDebts.length + unlinkedUnpaidSales.length;

  const supplierDebts = safeRoundCurrency(
    safeSumMoney(openBusinessDebts, (d) => Math.max(0, Number(d.remainingBalance) || 0)) +
      safeSumMoney(unlinkedUnpaidPurchases, (p) => Math.max(0, Number(p.totalCost) || 0)),
  );
  const unpaidSupplierDebtsCount = openBusinessDebts.length + unlinkedUnpaidPurchases.length;

  // 7. Inventory Movements during [weekStartDate, weekEndDate] + Closing Stock Snapshot
  const weekMovements = stockMovements.filter((m) => {
    if (m.businessId !== input.businessId) return false;
    const key = resolveRecordDateKey(undefined, m.createdAt, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });

  let unitsSoldInWeek = 0;
  for (const pSold of productsSold) {
    unitsSoldInWeek += pSold.unitsSold;
  }
  // If more than 40 products were sold, count remaining from weekSales directly so unitsSoldInWeek is 100% exact
  if (productSoldMap.size > 40) {
    unitsSoldInWeek = weekSales.reduce((acc, s) => {
      const items = Array.isArray(s.items) ? s.items : [];
      return acc + items.reduce((sub, it) => sub + Math.max(0, Number(it.quantity) || 0), 0);
    }, 0);
  }

  let unitsPurchasedInWeek = weekPurchases.reduce(
    (acc, pur) => acc + Math.max(0, Number(pur.quantity) || 0),
    0,
  );

  let stockAdjustmentsAdded = 0;
  let stockAdjustmentsRemoved = 0;

  for (const mv of weekMovements) {
    const delta = Number(mv.quantityChange || 0);
    fingerprintParts.push(`MV:${mv.id}:${delta}`);
    if (mv.reason === 'purchase' || mv.movementType === 'purchase') {
      if (unitsPurchasedInWeek === 0 && delta > 0) {
        unitsPurchasedInWeek += delta;
      }
      continue;
    }
    if (mv.reason === 'sale' || mv.movementType === 'sale') {
      continue;
    }
    if (delta > 0) stockAdjustmentsAdded += delta;
    if (delta < 0) stockAdjustmentsRemoved += Math.abs(delta);
  }

  let closingStockUnits = 0;
  let stockCostValue = 0;
  let stockRetailValue = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;

  for (const prod of bizProducts) {
    const qty = Math.max(0, Number(prod.quantity) || 0);
    const minLevel = Math.max(0, Number(prod.minStockLevel) || 0);
    closingStockUnits += qty;
    stockCostValue = safeRoundCurrency(stockCostValue + qty * Math.max(0, Number(prod.costPrice) || 0));
    stockRetailValue = safeRoundCurrency(
      stockRetailValue + qty * Math.max(0, Number(prod.sellingPrice) || 0),
    );
    if (qty <= 0) {
      outOfStockCount += 1;
    } else if (qty <= minLevel) {
      lowStockCount += 1;
    }
  }

  const inventoryMovements: WeeklyInventoryMovements = {
    unitsSoldInWeek,
    unitsPurchasedInWeek,
    stockAdjustmentsAdded,
    stockAdjustmentsRemoved,
    movementsCount: weekMovements.length,
    closingStockUnits,
    stockCostValue,
    stockRetailValue,
    lowStockCount,
    outOfStockCount,
  };

  // 8. Business Performance Statistics
  const averageOrderValue = salesCount > 0 ? safeRoundCurrency(totalSales / salesCount) : 0;
  const collectionRatePct =
    totalSales > 0 ? Math.min(100, roundPct((paymentsReceived / totalSales) * 100)) : 0;

  const businessStats: WeeklyBusinessStats = {
    averageOrderValue,
    collectionRatePct,
    topSellingProduct: productsSold[0]?.productName || null,
    topSellingUnits: productsSold[0]?.unitsSold || 0,
    bestDayDate,
    bestDaySales: safeRoundCurrency(bestDaySales),
    activeSaleDays: dailySalesMap.size,
  };

  // 9. Previous Week Comparison
  const prev = input.previousWeekReport;
  const previousWeekComparison = prev
    ? {
        previousWeekStartDate: prev.weekStartDate,
        previousWeekEndDate: prev.weekEndDate,
        salesDelta: safeRoundCurrency(totalSales - prev.totalSales),
        salesChangePct: computePctChange(totalSales, prev.totalSales),
        expensesDelta: safeRoundCurrency(totalExpenses - prev.totalExpenses),
        expensesChangePct: computePctChange(totalExpenses, prev.totalExpenses),
        netProfitDelta: safeRoundCurrency(netProfit - prev.netProfit),
        netProfitChangePct: computePctChange(netProfit, prev.netProfit),
        salesCountDelta: salesCount - prev.salesCount,
        paymentsReceivedDelta: safeRoundCurrency(paymentsReceived - prev.paymentsReceived),
      }
    : undefined;

  const txFingerprint = computeDeterministicFingerprint(fingerprintParts);

  return {
    id: buildWeeklyReportDocId(input.businessId, weekStartDate),
    businessId: input.businessId,
    ownerId: input.ownerId,
    businessName: input.businessName || 'Business',
    timezone,
    currency: input.currency || 'TZS',
    weekStartDate,
    weekEndDate,
    weekStartIso: bounds.weekStartIso,
    weekEndIso: bounds.weekEndIso,
    status,
    generationSource,
    totalSales,
    salesCount,
    otherIncome,
    cogs,
    totalExpenses,
    expensesCount,
    expenseByCategory,
    grossProfit,
    netProfit,
    profitMarginPct,
    productsSold,
    outstandingCustomerDebts,
    unpaidCustomerDebtsCount,
    supplierDebts,
    unpaidSupplierDebtsCount,
    paymentsReceived,
    paymentsReceivedCount,
    supplierPaymentsMade,
    inventoryMovements,
    businessStats,
    ...(previousWeekComparison ? { previousWeekComparison } : {}),
    ...(input.existingAiInsights ? { aiInsights: input.existingAiInsights } : {}),
    txFingerprint,
    syncRevision: input.syncRevision ?? 1,
    closedAtIso: status === 'closed' ? input.closedAtIso || new Date().toISOString() : undefined,
  };
}

export interface FindCompletedWeeksInput {
  businessId: string;
  businessCreatedAt?: unknown;
  sales: readonly Sale[];
  expenses: readonly Expense[];
  incomes: readonly Income[];
  purchases: readonly Purchase[];
  debtPayments: readonly DebtPaymentRecord[];
  stockMovements?: readonly StockMovementRecord[];
  existingClosedReports: readonly Pick<WeeklyBusinessReport, 'weekStartDate' | 'txFingerprint'>[];
  referenceDate?: Date;
  timezone?: string;
  maxCatchupWeeks?: number;
}

/**
 * Discovers all completed Mon–Sun weeks (`weekEndDate < currentWeekStartDate`)
 * that have not yet been archived for this business, plus any already-closed week
 * whose `txFingerprint` has changed due to newly synced offline records.
 */
export function findWeeksNeedingClosureOrSync(
  input: FindCompletedWeeksInput,
): {
  missingWeekStarts: string[];
  currentWeekBounds: WeeklyCycleBounds;
  earliestActivityDateKey: string | null;
} {
  const timezone = resolveWeeklyCycleTimezone(input.timezone);
  const maxCatchupWeeks = Math.min(52, Math.max(1, input.maxCatchupWeeks ?? 16));
  const currentWeekBounds = getWeeklyCycleBounds(input.referenceDate || new Date(), timezone);
  const closedSet = new Set(input.existingClosedReports.map((r) => r.weekStartDate));

  const candidateDates: string[] = [];
  if (input.businessCreatedAt) {
    const createdKey = getTzDateKey(input.businessCreatedAt, timezone);
    if (createdKey && createdKey < currentWeekBounds.weekStartDate) {
      candidateDates.push(createdKey);
    }
  }

  for (const s of input.sales) {
    if (s.businessId !== input.businessId) continue;
    const key = resolveSaleDateKey(s, timezone);
    if (key && key < currentWeekBounds.weekStartDate) candidateDates.push(key);
  }
  for (const e of input.expenses) {
    if (e.businessId !== input.businessId) continue;
    const key = resolveRecordDateKey(e.expenseDate, e.createdAt ?? e.updatedAt, timezone);
    if (key && key < currentWeekBounds.weekStartDate) candidateDates.push(key);
  }
  for (const inc of input.incomes) {
    if (inc.businessId !== input.businessId) continue;
    const key = resolveRecordDateKey(inc.incomeDate, inc.createdAt ?? inc.updatedAt, timezone);
    if (key && key < currentWeekBounds.weekStartDate) candidateDates.push(key);
  }
  for (const p of input.purchases) {
    if (p.businessId !== input.businessId) continue;
    const key = resolveRecordDateKey(p.purchaseDate, p.createdAt ?? p.updatedAt, timezone);
    if (key && key < currentWeekBounds.weekStartDate) candidateDates.push(key);
  }
  for (const dp of input.debtPayments) {
    if (dp.businessId !== input.businessId) continue;
    const key = resolveRecordDateKey(dp.paymentDate, dp.createdAt, timezone);
    if (key && key < currentWeekBounds.weekStartDate) candidateDates.push(key);
  }
  for (const mv of input.stockMovements || []) {
    if (mv.businessId !== input.businessId) continue;
    const key = resolveRecordDateKey(undefined, mv.createdAt, timezone);
    if (key && key < currentWeekBounds.weekStartDate) candidateDates.push(key);
  }

  if (candidateDates.length === 0) {
    return {
      missingWeekStarts: [],
      currentWeekBounds,
      earliestActivityDateKey: null,
    };
  }

  candidateDates.sort();
  const earliestActivityDateKey = candidateDates[0];
  const earliestWeekStart = getWeekStartDateKey(earliestActivityDateKey);
  const floorWeekStart = addDaysToIsoDate(
    currentWeekBounds.previousWeekStartDate,
    -7 * (maxCatchupWeeks - 1),
  );
  const startBoundary = earliestWeekStart > floorWeekStart ? earliestWeekStart : floorWeekStart;

  const missingWeekStarts: string[] = [];
  let cursor = startBoundary;
  let guard = 0;
  while (cursor <= currentWeekBounds.previousWeekStartDate && guard < 60) {
    if (!closedSet.has(cursor)) {
      missingWeekStarts.push(cursor);
    }
    cursor = addDaysToIsoDate(cursor, 7);
    guard += 1;
  }

  return {
    missingWeekStarts,
    currentWeekBounds,
    earliestActivityDateKey,
  };
}

export function compareWeeklyReports(
  primary: WeeklyBusinessReport,
  baseline: WeeklyBusinessReport,
): WeeklyComparisonResult {
  const pct = computePctChange;
  return {
    primaryWeekStart: primary.weekStartDate,
    primaryWeekEnd: primary.weekEndDate,
    baselineWeekStart: baseline.weekStartDate,
    baselineWeekEnd: baseline.weekEndDate,
    salesDelta: safeRoundCurrency(primary.totalSales - baseline.totalSales),
    salesChangePct: pct(primary.totalSales, baseline.totalSales),
    expensesDelta: safeRoundCurrency(primary.totalExpenses - baseline.totalExpenses),
    expensesChangePct: pct(primary.totalExpenses, baseline.totalExpenses),
    netProfitDelta: safeRoundCurrency(primary.netProfit - baseline.netProfit),
    netProfitChangePct: pct(primary.netProfit, baseline.netProfit),
    salesCountDelta: primary.salesCount - baseline.salesCount,
    salesCountChangePct: pct(primary.salesCount, baseline.salesCount),
    paymentsReceivedDelta: safeRoundCurrency(primary.paymentsReceived - baseline.paymentsReceived),
    paymentsReceivedChangePct: pct(primary.paymentsReceived, baseline.paymentsReceived),
    customerDebtsDelta: safeRoundCurrency(
      primary.outstandingCustomerDebts - baseline.outstandingCustomerDebts,
    ),
    supplierDebtsDelta: safeRoundCurrency(primary.supplierDebts - baseline.supplierDebts),
    unitsSoldDelta:
      primary.inventoryMovements.unitsSoldInWeek - baseline.inventoryMovements.unitsSoldInWeek,
  };
}

function fmtMoney(amount: number, currency: string): string {
  return `${currency} ${Math.round(amount).toLocaleString('en-US')}`;
}

export function buildFallbackWeeklyAiAnalysis(
  report: WeeklyBusinessReport,
  language: 'en' | 'sw' | 'fr' = 'en',
): WeeklyAiInsights {
  const lang = language === 'sw' || language === 'fr' ? language : 'en';
  const prev = report.previousWeekComparison;
  const topProd = report.productsSold[0];
  const topExpenseEntry = Object.entries(report.expenseByCategory).sort((a, b) => b[1] - a[1])[0];

  const salesDir = !prev
    ? 'stable'
    : prev.salesChangePct > 3
      ? 'rose'
      : prev.salesChangePct < -3
        ? 'fell'
        : 'stable';

  const cur = report.currency;

  if (lang === 'sw') {
    const trendPhrase = !prev
      ? `Mauzo ya wiki hii (${report.weekStartDate} hadi ${report.weekEndDate}) yamefikia ${fmtMoney(report.totalSales, cur)} kupitia miamala ${report.salesCount}.`
      : prev.salesDelta >= 0
        ? `Mauzo yamepanda kwa ${prev.salesChangePct}% (+${fmtMoney(prev.salesDelta, cur)}) ikilinganishwa na wiki iliyopita (${report.previousWeekComparison?.previousWeekStartDate}).`
        : `Mauzo yameshuka kwa ${Math.abs(prev.salesChangePct)}% (${fmtMoney(prev.salesDelta, cur)}) ikilinganishwa na wiki iliyopita.`;

    return {
      headline:
        salesDir === 'rose'
          ? `Wiki imefungwa vyema: mauzo yameongezeka hadi ${fmtMoney(report.totalSales, cur)}`
          : salesDir === 'fell'
            ? `Tahadhari ya mauzo: wiki imefungwa kwa ${fmtMoney(report.totalSales, cur)}`
            : `Muhtasari wa wiki (${report.weekStartDate} – ${report.weekEndDate}): ${fmtMoney(report.totalSales, cur)}`,
      executiveSummary: `${trendPhrase} Faida halisi baada ya gharama zote ni ${fmtMoney(report.netProfit, cur)} (wastani wa faida ${report.profitMarginPct}%), huku malipo yaliyopokelewa yakiwa ${fmtMoney(report.paymentsReceived, cur)}.`,
      salesTrendDirection: salesDir,
      salesComparisonNote: trendPhrase,
      topProductsSummary: topProd
        ? `Bidhaa iliyofanya vizuri zaidi ni ${topProd.productName} (vipande ${topProd.unitsSold}, mapato ${fmtMoney(topProd.revenue, cur)}, baki ya stoo ${topProd.remainingStock}).`
        : 'Hakuna mauzo ya bidhaa yaliyorekodiwa katika wiki hii.',
      expenseTrendNote: topExpenseEntry
        ? `Jumla ya matumizi ni ${fmtMoney(report.totalExpenses, cur)} katika rekodi ${report.expensesCount}; kundi kubwa zaidi ni "${topExpenseEntry[0]}" (${fmtMoney(topExpenseEntry[1], cur)}).`
        : `Jumla ya matumizi ni ${fmtMoney(report.totalExpenses, cur)} (rekodi ${report.expensesCount}).`,
      debtObservation: `Madeni ya wateja yanayodaiwa ni ${fmtMoney(report.outstandingCustomerDebts, cur)} (rekodi ${report.unpaidCustomerDebtsCount}), na madeni ya wasambazaji ni ${fmtMoney(report.supplierDebts, cur)} (rekodi ${report.unpaidSupplierDebtsCount}).`,
      recommendations: [
        report.outstandingCustomerDebts > 0
          ? `Fuatilia makusanyo ya madeni ya wateja (${fmtMoney(report.outstandingCustomerDebts, cur)}) mapema wiki mpya ili kuongeza mzunguko wa fedha.`
          : 'Endelea kudumisha malipo ya papo kwa papo au makusanyo ya haraka kwa mauzo ya wiki ijayo.',
        report.inventoryMovements.outOfStockCount > 0 || report.inventoryMovements.lowStockCount > 0
          ? `Jaza stoo kwa bidhaa ${report.inventoryMovements.outOfStockCount} zilizokwisha na ${report.inventoryMovements.lowStockCount} zinazokaribia kuisha.`
          : 'Kagua viwango vya bidhaa zinazouzwa haraka zaidi ili kuzuia upungufu wiki ijayo.',
        topExpenseEntry
          ? `Kagua gharama za "${topExpenseEntry[0]}" na uweke ukomo wa matumizi wa wiki mpya kabla ya Jumanne.`
          : 'Rekodi matumizi yote ya kila siku ili kufuatilia faida halisi ya wiki ijayo.',
      ],
      model: 'nexora-grounded-weekly-v1',
      language: 'sw',
      generatedAt: new Date().toISOString(),
    };
  }

  if (lang === 'fr') {
    const trendPhrase = !prev
      ? `Les ventes de la semaine (${report.weekStartDate} au ${report.weekEndDate}) ont atteint ${fmtMoney(report.totalSales, cur)} sur ${report.salesCount} transactions.`
      : prev.salesDelta >= 0
        ? `Les ventes ont progressé de ${prev.salesChangePct}% (+${fmtMoney(prev.salesDelta, cur)}) par rapport à la semaine précédente.`
        : `Les ventes ont reculé de ${Math.abs(prev.salesChangePct)}% (${fmtMoney(prev.salesDelta, cur)}) par rapport à la semaine précédente.`;

    return {
      headline:
        salesDir === 'rose'
          ? `Bonne clôture hebdomadaire : ventes en hausse à ${fmtMoney(report.totalSales, cur)}`
          : salesDir === 'fell'
            ? `Vigilance ventes : semaine clôturée à ${fmtMoney(report.totalSales, cur)}`
            : `Bilan hebdomadaire (${report.weekStartDate} – ${report.weekEndDate}) : ${fmtMoney(report.totalSales, cur)}`,
      executiveSummary: `${trendPhrase} Le bénéfice net enregistré est de ${fmtMoney(report.netProfit, cur)} (${report.profitMarginPct}% de marge), avec ${fmtMoney(report.paymentsReceived, cur)} de paiements encaissés.`,
      salesTrendDirection: salesDir,
      salesComparisonNote: trendPhrase,
      topProductsSummary: topProd
        ? `Produit phare : ${topProd.productName} (${topProd.unitsSold} unités vendues, ${fmtMoney(topProd.revenue, cur)}, stock restant : ${topProd.remainingStock}).`
        : 'Aucune vente de produit enregistrée cette semaine.',
      expenseTrendNote: topExpenseEntry
        ? `Dépenses totales : ${fmtMoney(report.totalExpenses, cur)} (${report.expensesCount} écritures) ; poste principal : "${topExpenseEntry[0]}" (${fmtMoney(topExpenseEntry[1], cur)}).`
        : `Dépenses totales : ${fmtMoney(report.totalExpenses, cur)} (${report.expensesCount} écritures).`,
      debtObservation: `Créances clients en cours : ${fmtMoney(report.outstandingCustomerDebts, cur)} (${report.unpaidCustomerDebtsCount}), dettes fournisseurs : ${fmtMoney(report.supplierDebts, cur)} (${report.unpaidSupplierDebtsCount}).`,
      recommendations: [
        report.outstandingCustomerDebts > 0
          ? `Relancez les clients sur les ${fmtMoney(report.outstandingCustomerDebts, cur)} impayés dès le début de semaine.`
          : 'Maintenez votre discipline de recouvrement sur les ventes à crédit.',
        report.inventoryMovements.outOfStockCount > 0 || report.inventoryMovements.lowStockCount > 0
          ? `Réapprovisionnez ${report.inventoryMovements.outOfStockCount} produits en rupture et ${report.inventoryMovements.lowStockCount} en stock faible.`
          : 'Vérifiez le stock de vos meilleures ventes pour éviter les ruptures cette semaine.',
        topExpenseEntry
          ? `Surveillez les dépenses de "${topExpenseEntry[0]}" pour préserver la marge nette cette semaine.`
          : 'Enregistrez chaque dépense opérationnelle quotidiennement.',
      ],
      model: 'nexora-grounded-weekly-v1',
      language: 'fr',
      generatedAt: new Date().toISOString(),
    };
  }

  const trendPhrase = !prev
    ? `Sales for ${report.weekStartDate} to ${report.weekEndDate} totaled ${fmtMoney(report.totalSales, cur)} across ${report.salesCount} transactions.`
    : prev.salesDelta >= 0
      ? `Sales rose ${prev.salesChangePct}% (+${fmtMoney(prev.salesDelta, cur)}) compared to the previous week (${prev.previousWeekStartDate}).`
      : `Sales fell ${Math.abs(prev.salesChangePct)}% (${fmtMoney(prev.salesDelta, cur)}) compared to the previous week (${prev.previousWeekStartDate}).`;

  return {
    headline:
      salesDir === 'rose'
        ? `Strong Weekly Close: Sales Rose to ${fmtMoney(report.totalSales, cur)}`
        : salesDir === 'fell'
          ? `Weekly Watch: Sales Closed at ${fmtMoney(report.totalSales, cur)}`
          : `Weekly Close (${report.weekStartDate} – ${report.weekEndDate}): ${fmtMoney(report.totalSales, cur)}`,
    executiveSummary: `${trendPhrase} Recorded net profit was ${fmtMoney(report.netProfit, cur)} (${report.profitMarginPct}% margin) with ${fmtMoney(report.paymentsReceived, cur)} in customer payments received.`,
    salesTrendDirection: salesDir,
    salesComparisonNote: trendPhrase,
    topProductsSummary: topProd
      ? `Top-selling product was ${topProd.productName} (${topProd.unitsSold} units sold, ${fmtMoney(topProd.revenue, cur)}, ${topProd.remainingStock} remaining in stock).`
      : 'No product sales were recorded during this week.',
    expenseTrendNote: topExpenseEntry
      ? `Total expenses reached ${fmtMoney(report.totalExpenses, cur)} across ${report.expensesCount} entries; largest category was "${topExpenseEntry[0]}" (${fmtMoney(topExpenseEntry[1], cur)}).`
      : `Total expenses reached ${fmtMoney(report.totalExpenses, cur)} across ${report.expensesCount} entries.`,
    debtObservation: `Outstanding customer debts stand at ${fmtMoney(report.outstandingCustomerDebts, cur)} (${report.unpaidCustomerDebtsCount} open), while supplier debts stand at ${fmtMoney(report.supplierDebts, cur)} (${report.unpaidSupplierDebtsCount} open).`,
    recommendations: [
      report.outstandingCustomerDebts > 0
        ? `Prioritize collecting ${fmtMoney(report.outstandingCustomerDebts, cur)} in open customer receivables early this week to strengthen cash flow.`
        : 'Keep enforcing prompt payment collection on credit sales this coming week.',
      report.inventoryMovements.outOfStockCount > 0 || report.inventoryMovements.lowStockCount > 0
        ? `Restock ${report.inventoryMovements.outOfStockCount} out-of-stock and ${report.inventoryMovements.lowStockCount} low-stock products before peak demand.`
        : 'Confirm reorder buffer levels for your fastest-moving items for the coming week.',
      topExpenseEntry
        ? `Review "${topExpenseEntry[0]}" spending (${fmtMoney(topExpenseEntry[1], cur)}) to protect weekly net margin.`
        : 'Continue logging every expense category daily for accurate weekly profitability.',
    ],
    model: 'nexora-grounded-weekly-v1',
    language: 'en',
    generatedAt: new Date().toISOString(),
  };
}
