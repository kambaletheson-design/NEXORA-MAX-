import type {
  Business,
  BusinessSmartAlertEvaluation,
  Crop,
  Customer,
  DateRangePreset,
  DebtPaymentRecord,
  DebtRecord,
  Expense,
  ExpenseCategory,
  Farm,
  Harvest,
  Income,
  MarketplaceOrder,
  Product,
  Purchase,
  Sale,
  Shipment,
  StockMovementRecord,
  Vehicle,
  WeeklyBusinessReport,
} from '../types/domain';
import {
  roundCurrency,
  safeAddMoney,
  safeMultiplyMoney,
  safeSubtractMoney,
  safeSumMoney,
  todayIsoDate,
} from './format';
import {
  computeWeeklyBusinessReport,
  getWeeklyCycleBounds,
  resolveWeeklyCycleTimezone,
} from '../../shared/weeklyCycleEngine';
import { computeCompleteProfitLossReport } from '../../shared/profitLossEngine';

export interface DailyTrendPoint {
  date: string;
  revenue: number;
  expenses: number;
  netProfit: number;
}

export interface ProductSalesSummary {
  productId: string;
  name: string;
  sku: string;
  unitsSold: number;
  revenue: number;
  currentStock: number;
}

export interface CategoryExpenseSummary {
  category: ExpenseCategory;
  amount: number;
  percentage: number;
}

export interface BusinessAnalytics {
  salesRevenue: number;
  otherIncomeTotal: number;
  revenue: number;
  cashCollected: number;
  cogs: number;
  grossProfit: number;
  expensesTotal: number;
  operatingExpensesTotal: number;
  inventoryPurchaseExpensesTotal: number;
  purchasesTotal: number;
  netProfit: number;
  profitMarginPct: number;
  outstandingDebts: number;
  stockCostValue: number;
  stockRetailValue: number;
  salesCount: number;
  activeProductCount: number;
  lowStockProducts: Product[];
  topProducts: ProductSalesSummary[];
  expenseByCategory: CategoryExpenseSummary[];
  trendSeries: DailyTrendPoint[];
  filteredSales: Sale[];
  filteredIncomes: Income[];
  filteredExpenses: Expense[];
}

export function getCutoffDate(
  range: DateRangePreset,
  timezone = 'UTC',
  referenceDate?: Date,
): string | null {
  if (range === 'all') return null;
  if (range === 'week') {
    const effectiveTz = resolveWeeklyCycleTimezone(timezone);
    return getWeeklyCycleBounds(referenceDate || new Date(), effectiveTz).weekStartDate;
  }
  const days = range === '7d' ? 7 : range === '30d' ? 30 : 90;
  const today = referenceDate ? getWeeklyCycleBounds(referenceDate, timezone).referenceDateKey : todayIsoDate(timezone);
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (days - 1));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function computeBusinessAnalytics(
  products: Product[],
  sales: Sale[],
  expenses: Expense[],
  range: DateRangePreset,
  incomes: Income[] = [],
  purchases: Purchase[] = [],
  timezone = 'UTC',
  referenceDate?: Date,
): BusinessAnalytics {
  const effectiveWeekTz = resolveWeeklyCycleTimezone(timezone);
  const weekBounds =
    range === 'week' ? getWeeklyCycleBounds(referenceDate || new Date(), effectiveWeekTz) : null;
  const cutoff = weekBounds ? weekBounds.weekStartDate : getCutoffDate(range, timezone, referenceDate);
  const upperBound = weekBounds ? weekBounds.weekEndDate : null;

  const filteredSales = cutoff
    ? sales.filter((s) => s.saleDate >= cutoff && (!upperBound || s.saleDate <= upperBound))
    : sales;
  const filteredIncomes = cutoff
    ? incomes.filter((i) => i.incomeDate >= cutoff && (!upperBound || i.incomeDate <= upperBound))
    : incomes;
  const filteredExpenses = cutoff
    ? expenses.filter((e) => e.expenseDate >= cutoff && (!upperBound || e.expenseDate <= upperBound))
    : expenses;
  const filteredPurchases = cutoff
    ? purchases.filter((p) => p.purchaseDate >= cutoff && (!upperBound || p.purchaseDate <= upperBound))
    : purchases;

  const salesRevenue = safeSumMoney(filteredSales, (s) => s.totalAmount || 0);
  const otherIncomeTotal = safeSumMoney(filteredIncomes, (i) => i.amount || 0);
  const revenue = safeAddMoney(salesRevenue, otherIncomeTotal);
  const cashCollected = safeAddMoney(
    safeSumMoney(filteredSales, (s) => s.amountPaid || 0),
    otherIncomeTotal,
  );
  const cogs = safeSumMoney(filteredSales, (s) => s.totalCost || 0);
  const grossProfit = safeSubtractMoney(revenue, cogs);
  const expensesTotal = safeSumMoney(filteredExpenses, (e) => e.amount || 0);
  const inventoryPurchaseExpensesTotal = safeSumMoney(
    filteredExpenses.filter((e) => e.category === 'inventory_purchase'),
    (e) => e.amount || 0,
  );
  const operatingExpensesTotal = safeSubtractMoney(expensesTotal, inventoryPurchaseExpensesTotal);
  const purchasesTotal = safeSumMoney(filteredPurchases, (p) => p.totalCost || 0);
  // Exclude inventory_purchase from P&L net profit because sold stock is already deducted via COGS.
  const netProfit = safeSubtractMoney(grossProfit, operatingExpensesTotal);
  const profitMarginPct = revenue > 0 ? roundCurrency((netProfit / revenue) * 100) : 0;

  const outstandingDebts = safeSumMoney(sales, (s) => s.balanceDue || 0);

  const activeProducts = products.filter((p) => p.status !== 'archived');
  const stockCostValue = safeSumMoney(activeProducts, (p) =>
    safeMultiplyMoney(p.quantity, p.costPrice),
  );
  const stockRetailValue = safeSumMoney(activeProducts, (p) =>
    safeMultiplyMoney(p.quantity, p.sellingPrice),
  );

  const lowStockProducts = activeProducts
    .filter((p) => p.quantity <= p.minStockLevel)
    .sort((a, b) => a.quantity - b.quantity);

  const productMap = new Map<string, ProductSalesSummary>();
  const productStockMap = new Map<string, number>(activeProducts.map((p) => [p.id, p.quantity]));

  for (const sale of filteredSales) {
    for (const item of sale.items) {
      const existing = productMap.get(item.productId);
      if (existing) {
        existing.unitsSold = safeAddMoney(existing.unitsSold, item.quantity);
        existing.revenue = safeAddMoney(existing.revenue, item.lineTotal);
      } else {
        productMap.set(item.productId, {
          productId: item.productId,
          name: item.productName,
          sku: item.sku,
          unitsSold: item.quantity,
          revenue: item.lineTotal,
          currentStock: productStockMap.get(item.productId) ?? 0,
        });
      }
    }
  }

  const topProducts = Array.from(productMap.values())
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 8);

  const catMap = new Map<ExpenseCategory, number>();
  for (const exp of filteredExpenses) {
    catMap.set(exp.category, safeAddMoney(catMap.get(exp.category) ?? 0, exp.amount));
  }
  const expenseByCategory: CategoryExpenseSummary[] = Array.from(catMap.entries())
    .map(([category, amount]) => ({
      category,
      amount,
      percentage: expensesTotal > 0 ? roundCurrency((amount / expensesTotal) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  const dayMap = new Map<
    string,
    { revenue: number; cogs: number; expenses: number; operatingExpenses: number }
  >();
  for (const s of filteredSales) {
    const key = s.saleDate.slice(0, 10);
    const cur = dayMap.get(key) ?? { revenue: 0, cogs: 0, expenses: 0, operatingExpenses: 0 };
    cur.revenue = safeAddMoney(cur.revenue, s.totalAmount);
    cur.cogs = safeAddMoney(cur.cogs, s.totalCost);
    dayMap.set(key, cur);
  }
  for (const inc of filteredIncomes) {
    const key = inc.incomeDate.slice(0, 10);
    const cur = dayMap.get(key) ?? { revenue: 0, cogs: 0, expenses: 0, operatingExpenses: 0 };
    cur.revenue = safeAddMoney(cur.revenue, inc.amount);
    dayMap.set(key, cur);
  }
  for (const e of filteredExpenses) {
    const key = e.expenseDate.slice(0, 10);
    const cur = dayMap.get(key) ?? { revenue: 0, cogs: 0, expenses: 0, operatingExpenses: 0 };
    cur.expenses = safeAddMoney(cur.expenses, e.amount);
    if (e.category !== 'inventory_purchase') {
      cur.operatingExpenses = safeAddMoney(cur.operatingExpenses, e.amount);
    }
    dayMap.set(key, cur);
  }

  const trendSeries: DailyTrendPoint[] = Array.from(dayMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, val]) => ({
      date,
      revenue: val.revenue,
      expenses: val.expenses,
      netProfit: safeSubtractMoney(safeSubtractMoney(val.revenue, val.cogs), val.operatingExpenses),
    }));

  return {
    salesRevenue,
    otherIncomeTotal,
    revenue,
    cashCollected,
    cogs,
    grossProfit,
    expensesTotal,
    operatingExpensesTotal,
    inventoryPurchaseExpensesTotal,
    purchasesTotal,
    netProfit,
    profitMarginPct,
    outstandingDebts,
    stockCostValue,
    stockRetailValue,
    salesCount: filteredSales.length,
    activeProductCount: activeProducts.length,
    lowStockProducts,
    topProducts,
    expenseByCategory,
    trendSeries,
    filteredSales,
    filteredIncomes,
    filteredExpenses,
  };
}

export function buildBusinessAiSnapshot(
  business: Business,
  analytics: BusinessAnalytics,
  range: DateRangePreset,
  extra?: {
    farms?: Farm[];
    crops?: Crop[];
    harvests?: Harvest[];
    vehicles?: Vehicle[];
    shipments?: Shipment[];
    orders?: MarketplaceOrder[];
    products?: Product[];
    sales?: Sale[];
    expenses?: Expense[];
    incomes?: Income[];
    purchases?: Purchase[];
    debts?: DebtRecord[];
    debtPayments?: DebtPaymentRecord[];
    customers?: Customer[];
    stockMovements?: StockMovementRecord[];
    weeklyReports?: WeeklyBusinessReport[];
    smartAlertEvaluation?: BusinessSmartAlertEvaluation | null;
    todayDate?: string;
  },
) {
  const tz = business.timezone || 'UTC';
  const todayIso = (extra?.todayDate || todayIsoDate(tz)).slice(0, 10);

  const allSales = (extra?.sales ?? analytics.filteredSales).filter(
    (s) => !s.businessId || s.businessId === business.id,
  );
  const allExpenses = (extra?.expenses ?? analytics.filteredExpenses).filter(
    (e) => !e.businessId || e.businessId === business.id,
  );
  const allIncomes = (extra?.incomes ?? analytics.filteredIncomes).filter(
    (i) => !i.businessId || i.businessId === business.id,
  );
  const allProducts = (extra?.products ?? []).filter(
    (p) => (!p.businessId || p.businessId === business.id) && p.status !== 'archived',
  );

  // Today's exact metrics (always computed regardless of selected range filter)
  const todaySales = allSales.filter((s) => (s.saleDate || '').slice(0, 10) === todayIso);
  const todayExpensesList = allExpenses.filter((e) => (e.expenseDate || '').slice(0, 10) === todayIso);
  const todayIncomesList = allIncomes.filter((i) => (i.incomeDate || '').slice(0, 10) === todayIso);
  const todaySalesRevenue = safeSumMoney(todaySales, (s) => s.totalAmount || 0);
  const todayOtherIncome = safeSumMoney(todayIncomesList, (i) => i.amount || 0);
  const todayRevenue = safeAddMoney(todaySalesRevenue, todayOtherIncome);
  const todayCashCollected = safeAddMoney(
    safeSumMoney(todaySales, (s) => s.amountPaid || 0),
    todayOtherIncome,
  );
  const todayCogs = safeSumMoney(todaySales, (s) => s.totalCost || 0);
  const todayExpenses = safeSumMoney(todayExpensesList, (e) => e.amount || 0);
  const todayInventoryPurchases = safeSumMoney(
    todayExpensesList.filter((e) => e.category === 'inventory_purchase'),
    (e) => e.amount || 0,
  );
  const todayOperatingExpenses = safeSubtractMoney(todayExpenses, todayInventoryPurchases);
  const todayNetProfit = safeSubtractMoney(
    safeSubtractMoney(todayRevenue, todayCogs),
    todayOperatingExpenses,
  );

  const todayProdMap = new Map<string, { name: string; unitsSold: number; revenue: number }>();
  for (const sale of todaySales) {
    for (const item of sale.items || []) {
      const prev = todayProdMap.get(item.productId);
      if (prev) {
        prev.unitsSold = safeAddMoney(prev.unitsSold, item.quantity);
        prev.revenue = safeAddMoney(prev.revenue, item.lineTotal);
      } else {
        todayProdMap.set(item.productId, {
          name: item.productName,
          unitsSold: item.quantity,
          revenue: item.lineTotal,
        });
      }
    }
  }
  const topProductsToday = Array.from(todayProdMap.values())
    .sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue)
    .slice(0, 5);

  // Rolling 7-day ("this week") metrics (always accurate even if UI range is 30d/90d/all)
  const weeklyAnalytics =
    extra?.sales || extra?.expenses || extra?.incomes
      ? computeBusinessAnalytics(
          allProducts.length > 0 ? allProducts : analytics.lowStockProducts,
          allSales,
          allExpenses,
          '7d',
          allIncomes,
          extra?.purchases ?? [],
          tz,
        )
      : range === '7d'
        ? analytics
        : null;

  const weeklyTopByUnits = weeklyAnalytics
    ? [...weeklyAnalytics.topProducts]
        .sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue)
        .slice(0, 5)
        .map((p) => ({
          name: p.name,
          unitsSold: p.unitsSold,
          revenue: p.revenue,
          currentStock: p.currentStock,
        }))
    : [];

  // Unified Debts breakdown (MADENI YA WATEJA vs MADENI YA BIASHARA)
  const bizDebtsList = (extra?.debts || []).filter((d) => !d.businessId || d.businessId === business.id);
  const openCustomerDebts = bizDebtsList.filter(
    (d) => d.debtType === 'customer' && d.status !== 'paid' && d.remainingBalance > 0,
  );
  const openBusinessDebts = bizDebtsList.filter(
    (d) => d.debtType === 'business' && d.status !== 'paid' && d.remainingBalance > 0,
  );

  const smartEval =
    extra?.smartAlertEvaluation && extra.smartAlertEvaluation.businessId === business.id
      ? extra.smartAlertEvaluation
      : null;

  const customerDebtsTotal =
    smartEval?.unifiedDebtMetrics?.totalCustomerDebts ??
    safeSumMoney(openCustomerDebts, (d) => d.remainingBalance);
  const businessDebtsTotal =
    smartEval?.unifiedDebtMetrics?.totalBusinessDebts ??
    safeSumMoney(openBusinessDebts, (d) => d.remainingBalance);

  const smartAlertsSnapshot = smartEval
    ? {
        countsBySeverity: smartEval.countsBySeverity,
        topAlerts: smartEval.alerts.slice(0, 6).map((a) => ({
          category: a.category,
          severity: a.severity,
          title: a.title,
          message: a.message,
          metricValue: a.metricValue,
          dueDate: a.dueDate,
        })),
        debtPortfolio: {
          totalCustomerDebts: smartEval.debtPortfolio.totalCustomerDebts,
          openDebtsCount: smartEval.debtPortfolio.openDebtsCount,
          overdueAmount: smartEval.debtPortfolio.overdueAmount,
          overdueCount: smartEval.debtPortfolio.overdueCount,
          approachingAmount: smartEval.debtPortfolio.approachingAmount,
          paidDebtsAmount: smartEval.debtPortfolio.paidDebtsAmount,
          topDebtors: smartEval.debtPortfolio.debtors.slice(0, 5).map((d) => ({
            customerName: d.customerName,
            totalBalance: d.totalBalance,
            overdueBalance: d.overdueBalance,
            nextDueDate: d.nextDueDate,
          })),
        },
        obligationsSummary: {
          totalPayableAmount: smartEval.obligationsSummary.totalPayableAmount,
          overdueCount: smartEval.obligationsSummary.overdueCount,
          overdueAmount: smartEval.obligationsSummary.overdueAmount,
          upcomingCount: smartEval.obligationsSummary.upcomingCount,
          upcomingAmount: smartEval.obligationsSummary.upcomingAmount,
        },
        expiringProductsCount: smartEval.expiringProducts.length,
        expiringProducts: smartEval.expiringProducts.slice(0, 5),
        unifiedDebtMetrics: smartEval.unifiedDebtMetrics,
        debtReminders: (smartEval.debtReminders || []).slice(0, 6).map((r) => ({
          debtType: r.debtType,
          counterpartyName: r.counterpartyName,
          remainingBalance: r.remainingBalance,
          dueDate: r.dueDate,
          urgency: r.urgency,
          message: r.message,
        })),
        budgetStatus: smartEval.budgetStatus,
        salesComparison: smartEval.salesComparison,
      }
    : undefined;

  const closedWeeklyReports = (extra?.weeklyReports || [])
    .filter((w) => w.businessId === business.id && w.status === 'closed')
    .sort((a, b) => b.weekStartDate.localeCompare(a.weekStartDate));

  const effectiveWeeklyTz = resolveWeeklyCycleTimezone(tz);
  const currentWeekBounds = getWeeklyCycleBounds(todayIso, effectiveWeeklyTz);
  const currentWeekLive = computeWeeklyBusinessReport({
    businessId: business.id,
    ownerId: business.ownerId,
    businessName: business.name,
    currency: business.currency,
    timezone: effectiveWeeklyTz,
    weekStartDate: currentWeekBounds.weekStartDate,
    status: 'open',
    generationSource: 'manual',
    sales: allSales,
    expenses: allExpenses,
    incomes: allIncomes,
    purchases: extra?.purchases ?? [],
    products: allProducts.length > 0 ? allProducts : analytics.lowStockProducts,
    debts: bizDebtsList,
    debtPayments: extra?.debtPayments ?? [],
    stockMovements: extra?.stockMovements ?? [],
    previousWeekReport: closedWeeklyReports[0] ?? null,
  });

  const pnlBaseInput = {
    businessId: business.id,
    businessName: business.name,
    companyId: business.companyId ?? null,
    currency: business.currency,
    timezone: effectiveWeeklyTz,
    referenceDate: todayIso,
    products: allProducts.length > 0 ? allProducts : analytics.lowStockProducts,
    sales: allSales,
    expenses: allExpenses,
    incomes: allIncomes,
    purchases: extra?.purchases ?? [],
    debts: bizDebtsList,
    debtPayments: extra?.debtPayments ?? [],
  };
  const pnlDaily = computeCompleteProfitLossReport({ ...pnlBaseInput, granularity: 'daily' });
  const pnlWeekly = computeCompleteProfitLossReport({ ...pnlBaseInput, granularity: 'weekly' });
  const pnlMonthly = computeCompleteProfitLossReport({ ...pnlBaseInput, granularity: 'monthly' });
  const pnlYearly = computeCompleteProfitLossReport({ ...pnlBaseInput, granularity: 'yearly' });

  const summarizePnlBucket = (r: ReturnType<typeof computeCompleteProfitLossReport>) => {
    const cur = r.activeBucket.current;
    return {
      currency: r.activeCurrency,
      label: cur.label,
      startDate: cur.startDate,
      endDate: cur.endDate,
      totalSales: cur.totalSales,
      otherIncome: cur.otherIncome,
      totalRevenue: cur.totalRevenue,
      cogs: cur.cogs,
      grossProfit: cur.grossProfit,
      coreOperatingExpenses: cur.coreOperatingExpenses,
      otherApplicableCosts: cur.otherApplicableCosts,
      totalOperatingExpenses: cur.totalOperatingExpenses,
      netProfit: cur.netProfit,
      netLoss: cur.netLoss,
      isLoss: cur.isLoss,
      grossMarginPct: cur.grossMarginPct,
      netMarginPct: cur.netMarginPct,
      reliability: cur.reliability,
      costReliability: cur.costReliability,
      costCoveragePct: cur.costCoveragePct,
      salesMissingCostCount: cur.salesMissingCostCount,
      salesWithEstimatedCostCount: cur.salesWithEstimatedCostCount,
      formulaExplanation: cur.formulaExplanation,
      comparison: r.activeBucket.comparison,
    };
  };

  const profitLossSummary = {
    currency: pnlMonthly.activeCurrency,
    availableCurrencies: pnlMonthly.availableCurrencies,
    hasMixedCurrencies: pnlMonthly.dataQuality.hasMixedCurrencies,
    daily: summarizePnlBucket(pnlDaily),
    weekly: summarizePnlBucket(pnlWeekly),
    monthly: summarizePnlBucket(pnlMonthly),
    yearly: summarizePnlBucket(pnlYearly),
    biggestExpensesThisMonth: pnlMonthly.activeBucket.current.expenseCategories
      .filter((c) => c.group !== 'inventory_memo')
      .slice(0, 5),
    topProfitableProductsThisMonth: pnlMonthly.activeBucket.current.productProfitability.slice(0, 5),
    cashVsCreditThisMonth: pnlMonthly.activeBucket.current.cashCredit,
    inventoryMemoThisMonth: pnlMonthly.activeBucket.current.inventoryMemo,
    receivables: pnlMonthly.activeBucket.receivables,
    payables: pnlMonthly.activeBucket.payables,
    disclosures: pnlMonthly.dataQuality.disclosures,
  };

  return {
    businessId: business.id,
    businessName: business.name,
    industry: business.industry,
    country: business.country,
    currency: business.currency,
    timezone: tz,
    todayDate: todayIso,
    dateRangeLabel:
      range === 'week'
        ? 'Current Week (Mon–Sun)'
        : range === '7d'
          ? 'Last 7 days'
          : range === '30d'
            ? 'Last 30 days'
            : range === '90d'
              ? 'Last 90 days'
              : 'All recorded history',
    todayMetrics: {
      date: todayIso,
      salesCount: todaySales.length,
      salesRevenue: todaySalesRevenue,
      otherIncome: todayOtherIncome,
      revenue: todayRevenue,
      cashCollected: todayCashCollected,
      cogs: todayCogs,
      expenses: todayExpenses,
      operatingExpenses: todayOperatingExpenses,
      inventoryPurchaseExpenses: todayInventoryPurchases,
      netProfit: todayNetProfit,
      topProductsToday,
    },
    ...(weeklyAnalytics
      ? {
          weeklyMetrics: {
            periodLabel: 'Last 7 days',
            salesCount: weeklyAnalytics.salesCount,
            salesRevenue: weeklyAnalytics.salesRevenue,
            otherIncome: weeklyAnalytics.otherIncomeTotal,
            revenue: weeklyAnalytics.revenue,
            cashCollected: weeklyAnalytics.cashCollected,
            cogs: weeklyAnalytics.cogs,
            grossProfit: weeklyAnalytics.grossProfit,
            expenses: weeklyAnalytics.expensesTotal,
            operatingExpenses: weeklyAnalytics.operatingExpensesTotal,
            inventoryPurchaseExpenses: weeklyAnalytics.inventoryPurchaseExpensesTotal,
            netProfit: weeklyAnalytics.netProfit,
            profitMarginPct: weeklyAnalytics.profitMarginPct,
            topProductsByUnits: weeklyTopByUnits,
            expenseByCategory: weeklyAnalytics.expenseByCategory.slice(0, 6),
          },
        }
      : {}),
    weeklyCycle: {
      timezone: effectiveWeeklyTz,
      currentWeek: {
        weekStartDate: currentWeekLive.weekStartDate,
        weekEndDate: currentWeekLive.weekEndDate,
        totalSales: currentWeekLive.totalSales,
        salesCount: currentWeekLive.salesCount,
        totalExpenses: currentWeekLive.totalExpenses,
        netProfit: currentWeekLive.netProfit,
        paymentsReceived: currentWeekLive.paymentsReceived,
        outstandingCustomerDebts: currentWeekLive.outstandingCustomerDebts,
        supplierDebts: currentWeekLive.supplierDebts,
        topProducts: currentWeekLive.productsSold.slice(0, 5),
        previousWeekComparison: currentWeekLive.previousWeekComparison ?? null,
      },
      recentClosedWeeks: closedWeeklyReports.slice(0, 4).map((w) => ({
        weekStartDate: w.weekStartDate,
        weekEndDate: w.weekEndDate,
        totalSales: w.totalSales,
        salesCount: w.salesCount,
        totalExpenses: w.totalExpenses,
        netProfit: w.netProfit,
        paymentsReceived: w.paymentsReceived,
        outstandingCustomerDebts: w.outstandingCustomerDebts,
        supplierDebts: w.supplierDebts,
        topSellingProduct: w.businessStats.topSellingProduct,
      })),
    },
    totals: {
      salesRevenue: analytics.salesRevenue,
      otherIncome: analytics.otherIncomeTotal,
      revenue: analytics.revenue,
      cashCollected: analytics.cashCollected,
      cogs: analytics.cogs,
      grossProfit: analytics.grossProfit,
      expenses: analytics.expensesTotal,
      operatingExpenses: analytics.operatingExpensesTotal,
      inventoryPurchaseExpenses: analytics.inventoryPurchaseExpensesTotal,
      purchasesTotal: analytics.purchasesTotal,
      netProfit: analytics.netProfit,
      profitMarginPct: analytics.profitMarginPct,
      outstandingDebts: analytics.outstandingDebts,
      unpaidInvoicesCount: analytics.filteredSales.filter((s) => s.balanceDue > 0).length,
      stockCostValue: analytics.stockCostValue,
      stockRetailValue: analytics.stockRetailValue,
      salesCount: analytics.salesCount,
      productCount: analytics.activeProductCount,
      lowStockCount: analytics.lowStockProducts.length,
    },
    profitLossSummary,
    debtSummary: {
      customerDebts: {
        label: 'Customer Receivables',
        totalAmount: customerDebtsTotal,
        openCount: smartEval?.unifiedDebtMetrics?.openCustomerDebtsCount ?? openCustomerDebts.length,
        overdueAmount:
          smartEval?.debtPortfolio?.overdueAmount ??
          safeSumMoney(
            openCustomerDebts.filter((d) => d.status === 'overdue'),
            (d) => d.remainingBalance,
          ),
        overdueCount:
          smartEval?.debtPortfolio?.overdueCount ??
          openCustomerDebts.filter((d) => d.status === 'overdue').length,
        topOpenDebts: openCustomerDebts
          .slice()
          .sort((a, b) => b.remainingBalance - a.remainingBalance)
          .slice(0, 5)
          .map((d) => ({
            counterpartyName: d.counterpartyName,
            remainingBalance: d.remainingBalance,
            dueDate: d.dueDate,
            status: d.status,
          })),
      },
      businessDebts: {
        label: 'Business Payables',
        totalAmount: businessDebtsTotal,
        openCount: smartEval?.unifiedDebtMetrics?.openBusinessDebtsCount ?? openBusinessDebts.length,
        overdueAmount: safeSumMoney(
          openBusinessDebts.filter((d) => d.status === 'overdue'),
          (d) => d.remainingBalance,
        ),
        topOpenDebts: openBusinessDebts
          .slice()
          .sort((a, b) => b.remainingBalance - a.remainingBalance)
          .slice(0, 5)
          .map((d) => ({
            counterpartyName: d.counterpartyName,
            remainingBalance: d.remainingBalance,
            dueDate: d.dueDate,
            status: d.status,
          })),
      },
      totalCreditSalesReceivables: analytics.outstandingDebts,
    },
    recentTrend: analytics.trendSeries.slice(-14),
    topProducts: analytics.topProducts.slice(0, 6).map((p) => ({
      name: p.name,
      unitsSold: p.unitsSold,
      revenue: p.revenue,
      currentStock: p.currentStock,
    })),
    lowStockProducts: analytics.lowStockProducts.slice(0, 10).map((p) => ({
      name: p.name,
      sku: p.sku,
      quantity: p.quantity,
      minStockLevel: p.minStockLevel,
      unit: p.unit,
    })),
    expenseByCategory: analytics.expenseByCategory.map((c) => ({
      category: c.category,
      amount: c.amount,
      percentage: c.percentage,
    })),
    ...(smartAlertsSnapshot ? { smartAlertsSnapshot } : {}),
    agricultureSummary: {
      farmsCount: extra?.farms?.length ?? 0,
      activeCropsCount: extra?.crops?.filter((c) => c.status !== 'harvested').length ?? 0,
      harvestsCount: extra?.harvests?.length ?? 0,
      harvestEstimatedValue: safeSumMoney(extra?.harvests ?? [], (h) => h.estimatedValue),
    },
    ...(extra?.customers
      ? {
          customersSummary: (() => {
            const spentByCustName = new Map<string, number>();
            for (const s of allSales) {
              const key = (s.customerName || '').trim().toLowerCase();
              if (key) {
                spentByCustName.set(
                  key,
                  Math.round(((spentByCustName.get(key) || 0) + Number(s.totalAmount || 0)) * 100) / 100,
                );
              }
            }
            const debtByCustName = new Map<string, number>();
            for (const d of openCustomerDebts) {
              const key = (d.counterpartyName || '').trim().toLowerCase();
              if (key) {
                debtByCustName.set(
                  key,
                  Math.round(((debtByCustName.get(key) || 0) + Number(d.remainingBalance || 0)) * 100) / 100,
                );
              }
            }
            const enriched = extra.customers.map((c) => {
              const key = c.name.trim().toLowerCase();
              return {
                name: c.name,
                phone: c.phone || '',
                creditLimit: Number(c.creditLimit || 0),
                totalSpent: spentByCustName.get(key) || 0,
                outstandingBalance: debtByCustName.get(key) || 0,
              };
            });
            return {
              totalCount: extra.customers.length,
              withOutstandingBalanceCount: enriched.filter((c) => c.outstandingBalance > 0).length,
              topCustomers: enriched
                .slice()
                .sort((a, b) => b.totalSpent - a.totalSpent || b.outstandingBalance - a.outstandingBalance)
                .slice(0, 8),
            };
          })(),
        }
      : {}),
    logisticsSummary: {
      vehiclesCount: extra?.vehicles?.length ?? 0,
      shipmentsTotal: extra?.shipments?.length ?? 0,
      shipmentsInTransit:
        extra?.shipments?.filter(
          (s) => s.status === 'in_transit' || s.status === 'out_for_delivery',
        ).length ?? 0,
      shipmentsDelayed:
        extra?.shipments?.filter((s) => s.status === 'delayed').length ?? 0,
      shipmentsDelivered:
        extra?.shipments?.filter((s) => s.status === 'delivered').length ?? 0,
      activeShipmentsCount:
        extra?.shipments?.filter((s) => s.status === 'pending' || s.status === 'in_transit').length ??
        0,
      deliveredShipmentsCount:
        extra?.shipments?.filter((s) => s.status === 'delivered').length ?? 0,
      totalDeliveryFees: safeSumMoney(extra?.shipments ?? [], (s) => s.deliveryFee),
    },
    marketplaceSummary: {
      ordersCount: extra?.orders?.length ?? 0,
      ordersVolume: safeSumMoney(extra?.orders ?? [], (o) => o.totalAmount),
    },
  };
}
