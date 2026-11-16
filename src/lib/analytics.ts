import type {
  Business,
  Crop,
  DateRangePreset,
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
  Vehicle,
} from '../types/domain';
import { roundCurrency, todayIsoDate } from './format';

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

export function getCutoffDate(range: DateRangePreset, timezone = 'UTC'): string | null {
  if (range === 'all') return null;
  const days = range === '7d' ? 7 : range === '30d' ? 30 : 90;
  const today = todayIsoDate(timezone);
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
): BusinessAnalytics {
  const cutoff = getCutoffDate(range, timezone);

  const filteredSales = cutoff ? sales.filter((s) => s.saleDate >= cutoff) : sales;
  const filteredIncomes = cutoff ? incomes.filter((i) => i.incomeDate >= cutoff) : incomes;
  const filteredExpenses = cutoff ? expenses.filter((e) => e.expenseDate >= cutoff) : expenses;
  const filteredPurchases = cutoff ? purchases.filter((p) => p.purchaseDate >= cutoff) : purchases;

  const salesRevenue = roundCurrency(
    filteredSales.reduce((acc, s) => acc + (s.totalAmount || 0), 0),
  );
  const otherIncomeTotal = roundCurrency(
    filteredIncomes.reduce((acc, i) => acc + (i.amount || 0), 0),
  );
  const revenue = roundCurrency(salesRevenue + otherIncomeTotal);
  const cashCollected = roundCurrency(
    filteredSales.reduce((acc, s) => acc + (s.amountPaid || 0), 0) + otherIncomeTotal,
  );
  const cogs = roundCurrency(filteredSales.reduce((acc, s) => acc + (s.totalCost || 0), 0));
  const grossProfit = roundCurrency(revenue - cogs);
  const expensesTotal = roundCurrency(filteredExpenses.reduce((acc, e) => acc + (e.amount || 0), 0));
  const purchasesTotal = roundCurrency(
    filteredPurchases.reduce((acc, p) => acc + (p.totalCost || 0), 0),
  );
  const netProfit = roundCurrency(grossProfit - expensesTotal);
  const profitMarginPct = revenue > 0 ? roundCurrency((netProfit / revenue) * 100) : 0;

  const outstandingDebts = roundCurrency(sales.reduce((acc, s) => acc + (s.balanceDue || 0), 0));

  const activeProducts = products.filter((p) => p.status !== 'archived');
  const stockCostValue = roundCurrency(
    activeProducts.reduce((acc, p) => acc + p.quantity * p.costPrice, 0),
  );
  const stockRetailValue = roundCurrency(
    activeProducts.reduce((acc, p) => acc + p.quantity * p.sellingPrice, 0),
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
        existing.unitsSold = roundCurrency(existing.unitsSold + item.quantity);
        existing.revenue = roundCurrency(existing.revenue + item.lineTotal);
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
    catMap.set(exp.category, roundCurrency((catMap.get(exp.category) ?? 0) + exp.amount));
  }
  const expenseByCategory: CategoryExpenseSummary[] = Array.from(catMap.entries())
    .map(([category, amount]) => ({
      category,
      amount,
      percentage: expensesTotal > 0 ? roundCurrency((amount / expensesTotal) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  const dayMap = new Map<string, { revenue: number; cogs: number; expenses: number }>();
  for (const s of filteredSales) {
    const key = s.saleDate.slice(0, 10);
    const cur = dayMap.get(key) ?? { revenue: 0, cogs: 0, expenses: 0 };
    cur.revenue = roundCurrency(cur.revenue + s.totalAmount);
    cur.cogs = roundCurrency(cur.cogs + s.totalCost);
    dayMap.set(key, cur);
  }
  for (const inc of filteredIncomes) {
    const key = inc.incomeDate.slice(0, 10);
    const cur = dayMap.get(key) ?? { revenue: 0, cogs: 0, expenses: 0 };
    cur.revenue = roundCurrency(cur.revenue + inc.amount);
    dayMap.set(key, cur);
  }
  for (const e of filteredExpenses) {
    const key = e.expenseDate.slice(0, 10);
    const cur = dayMap.get(key) ?? { revenue: 0, cogs: 0, expenses: 0 };
    cur.expenses = roundCurrency(cur.expenses + e.amount);
    dayMap.set(key, cur);
  }

  const trendSeries: DailyTrendPoint[] = Array.from(dayMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, val]) => ({
      date,
      revenue: val.revenue,
      expenses: val.expenses,
      netProfit: roundCurrency(val.revenue - val.cogs - val.expenses),
    }));

  return {
    salesRevenue,
    otherIncomeTotal,
    revenue,
    cashCollected,
    cogs,
    grossProfit,
    expensesTotal,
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
  },
) {
  return {
    businessName: business.name,
    industry: business.industry,
    country: business.country,
    currency: business.currency,
    timezone: business.timezone || 'UTC',
    dateRangeLabel:
      range === '7d'
        ? 'Last 7 days'
        : range === '30d'
          ? 'Last 30 days'
          : range === '90d'
            ? 'Last 90 days'
            : 'All recorded history',
    totals: {
      salesRevenue: analytics.salesRevenue,
      otherIncome: analytics.otherIncomeTotal,
      revenue: analytics.revenue,
      cashCollected: analytics.cashCollected,
      cogs: analytics.cogs,
      grossProfit: analytics.grossProfit,
      expenses: analytics.expensesTotal,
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
    recentTrend: analytics.trendSeries.slice(-14),
    topProducts: analytics.topProducts.slice(0, 5).map((p) => ({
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
    agricultureSummary: {
      farmsCount: extra?.farms?.length ?? 0,
      activeCropsCount: extra?.crops?.filter((c) => c.status !== 'harvested').length ?? 0,
      harvestsCount: extra?.harvests?.length ?? 0,
      harvestEstimatedValue: roundCurrency(
        (extra?.harvests ?? []).reduce((a, h) => a + h.estimatedValue, 0),
      ),
    },
    logisticsSummary: {
      vehiclesCount: extra?.vehicles?.length ?? 0,
      activeShipmentsCount:
        extra?.shipments?.filter((s) => s.status === 'pending' || s.status === 'in_transit').length ??
        0,
      deliveredShipmentsCount:
        extra?.shipments?.filter((s) => s.status === 'delivered').length ?? 0,
      totalDeliveryFees: roundCurrency(
        (extra?.shipments ?? []).reduce((a, s) => a + s.deliveryFee, 0),
      ),
    },
    marketplaceSummary: {
      ordersCount: extra?.orders?.length ?? 0,
      ordersVolume: roundCurrency(
        (extra?.orders ?? []).reduce((a, o) => a + o.totalAmount, 0),
      ),
    },
  };
}
