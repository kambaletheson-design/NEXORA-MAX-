export interface CalcProductInput {
  id: string;
  sku: string;
  name: string;
  unit: string;
  quantity: number;
  minStockLevel: number;
  costPrice?: number;
  sellingPrice?: number;
  status?: string;
}

export interface CalcSaleItemInput {
  productId: string;
  productName: string;
  sku: string;
  quantity: number;
  lineTotal: number;
}

export interface CalcSaleInput {
  id: string;
  invoiceNumber: string;
  customerName: string;
  customerPhone?: string;
  items: CalcSaleItemInput[];
  totalAmount: number;
  totalCost: number;
  balanceDue: number;
  saleDate: string;
  dueDate?: string;
}

export interface CalcExpenseInput {
  id: string;
  title: string;
  category: string;
  amount: number;
  expenseDate: string;
}

export interface CalcIncomeInput {
  id: string;
  title: string;
  amount: number;
  incomeDate: string;
}

export interface CalcPurchaseInput {
  id: string;
  orderNumber: string;
  supplierName: string;
  productName: string;
  totalCost: number;
  paymentStatus: string;
  purchaseDate: string;
}

export interface CalcShipmentInput {
  id: string;
  trackingCode: string;
  origin: string;
  destination: string;
  status: string;
  scheduledDate: string;
}

export interface CalcCropInput {
  id: string;
  cropName: string;
  farmName: string;
  status: string;
  expectedHarvestDate: string;
}

export interface CalcNotificationCategories {
  dailySummary: boolean;
  salesReports: boolean;
  lowStock: boolean;
  expenseAlerts: boolean;
  payments: boolean;
}

export type AlertPriorityLevel = 'high' | 'medium' | 'low';

export interface ComputedProductSold {
  productId: string;
  name: string;
  sku: string;
  unitsSold: number;
  revenue: number;
  remainingStock: number;
  unit: string;
}

export interface ComputedLowStock {
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  minStockLevel: number;
  unit: string;
}

export type DebtAlertStatus = 'overdue' | 'due_today' | 'approaching' | 'no_due_date';

export interface ComputedDebtAlertItem {
  saleId: string;
  invoiceNumber: string;
  customerName: string;
  customerPhone?: string;
  amountDue: number;
  saleDate: string;
  dueDate: string | null;
  status: DebtAlertStatus;
  daysDelta: number; // positive = days overdue; negative = -days until due; 0 = today or unscheduled
  priority: AlertPriorityLevel;
  recommendedAction: string;
  route: string;
}

export interface ComputedDebtSummary {
  totalOutstandingDebt: number;
  openInvoicesCount: number;
  overdueCount: number;
  overdueAmount: number;
  dueTodayCount: number;
  dueTodayAmount: number;
  approachingCount: number;
  approachingAmount: number;
  noDueDateCount: number;
  noDueDateAmount: number;
  alerts: ComputedDebtAlertItem[];
}

export type StockForecastDataSufficiency = 'sufficient' | 'insufficient_history';
export type StockForecastStatus =
  | 'out_of_stock'
  | 'low_stock'
  | 'running_out_soon'
  | 'approaching_low'
  | 'slow_moving'
  | 'healthy';

export interface ComputedStockForecastItem {
  productId: string;
  name: string;
  sku: string;
  unit: string;
  currentStock: number;
  minStockLevel: number;
  unitsSold30d: number;
  activeSaleDays30d: number;
  avgDailyUnitsSold: number | null;
  estimatedDaysRemaining: number | null;
  suggestedRestockQty: number | null;
  dataSufficiency: StockForecastDataSufficiency;
  status: StockForecastStatus;
  isApproachingLow: boolean;
  isRunningOutSoon: boolean;
  isSlowMoving: boolean;
  lastSoldDate: string | null;
  priority: AlertPriorityLevel;
  note: string;
  route: string;
}

export interface ComputedPreviousDaySummary {
  reportDate: string;
  totalSales: number;
  salesCount: number;
  otherIncome: number;
  cogs: number;
  totalExpenses: number;
  expensesCount: number;
  profitOrLoss: number;
  salesDelta: number;
  salesChangePct: number | null;
  expensesDelta: number;
  expensesChangePct: number | null;
  profitDelta: number;
}

export interface ComputedStockForecastSummary {
  sufficientHistoryProductsCount: number;
  insufficientHistoryProductsCount: number;
  approachingLowCount: number;
  runningOutSoonCount: number;
  slowMovingCount: number;
  hasSufficientHistoryForSlowMovers: boolean;
}

export interface ComputedDailyReportMetrics {
  businessId: string;
  businessName: string;
  ownerId: string;
  reportDate: string;
  reportPeriod: string;
  timezone: string;
  currency: string;
  totalDailySales: number;
  salesCount: number;
  otherDailyIncome: number;
  dailyCogs: number;
  totalDailyExpenses: number;
  expensesCount: number;
  dailyProfitOrLoss: number;
  previousDaySummary: ComputedPreviousDaySummary;
  productsSold: ComputedProductSold[];
  lowStockProducts: ComputedLowStock[];
  totalRemainingStockUnits: number;
  availableStockValue: number | null;
  productsWithCostCount: number;
  hasReliableStockCostData: boolean;
  activeProductCount: number;
  outOfStockCount: number;
  baselineDailyExpenseAvg: number;
  expenseChangePct: number;
  outstandingDebts: number;
  unpaidSalesCount: number;
  unpaidPurchasesCount: number;
  debtSummary: ComputedDebtSummary;
  stockForecasts: ComputedStockForecastItem[];
  slowMovingProducts: ComputedStockForecastItem[];
  stockForecastSummary: ComputedStockForecastSummary;
  importantChanges: string[];
  expenseCategoriesToday: Array<{ category: string; amount: number }>;
}

export interface GeneratedNotificationCandidate {
  id: string;
  category:
    | 'daily_summary'
    | 'sales_report'
    | 'low_stock'
    | 'stock_forecast'
    | 'expense_alert'
    | 'payment_alert'
    | 'debt_alert';
  severity: 'info' | 'warning' | 'critical';
  priority: AlertPriorityLevel;
  reportPeriod: string;
  title: string;
  message: string;
  route: string;
}

export const DEFAULT_DAILY_NOTIFICATION_TIME = '07:00';

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function formatMoneySimple(amount: number, currency: string): string {
  const zeroDec = currency === 'KES' || currency === 'TZS' || currency === 'UGX' || currency === 'JPY';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: zeroDec ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(Number.isFinite(amount) ? amount : 0);
  } catch {
    return `${currency} ${round2(amount)}`;
  }
}

export function getBusinessDateAndTime(
  timezone = 'Africa/Dar_es_Salaam',
  now: Date = new Date(),
): {
  isoDate: string;
  timeHHMM: string;
  hour: number;
  minute: number;
  greetingPeriod: 'morning' | 'afternoon' | 'evening';
} {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'Africa/Dar_es_Salaam',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);

    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    const hRaw = parts.find((p) => p.type === 'hour')?.value;
    const minRaw = parts.find((p) => p.type === 'minute')?.value;

    if (y && m && d && hRaw && minRaw) {
      const hourNum = Number(hRaw) % 24;
      const minNum = Number(minRaw);
      const hh = String(hourNum).padStart(2, '0');
      const mm = String(minNum).padStart(2, '0');
      const greetingPeriod = hourNum < 12 ? 'morning' : hourNum < 17 ? 'afternoon' : 'evening';
      return {
        isoDate: `${y}-${m}-${d}`,
        timeHHMM: `${hh}:${mm}`,
        hour: hourNum,
        minute: minNum,
        greetingPeriod,
      };
    }
  } catch {
    // Fallback to UTC below
  }

  const hour = now.getUTCHours();
  const minute = now.getUTCMinutes();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return {
    isoDate: `${y}-${m}-${d}`,
    timeHHMM: `${hh}:${mm}`,
    hour,
    minute,
    greetingPeriod: hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening',
  };
}

export function isValidPreferredTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test((value || '').trim());
}

/**
 * Checks whether a user's daily notification schedule is currently due for today.
 * Defaults to 07:00 AM in the user's configured timezone.
 * Returns false if already sent today (`lastSentDate === todayIso`) or preferred time hasn't arrived yet.
 */
export function isScheduleDue(
  preferredTime: string,
  timezone = 'Africa/Dar_es_Salaam',
  lastSentDate?: string,
  now: Date = new Date(),
): boolean {
  const { isoDate, hour, minute } = getBusinessDateAndTime(timezone, now);
  if (lastSentDate && lastSentDate.slice(0, 10) >= isoDate) {
    return false;
  }
  const cleanTime = isValidPreferredTime(preferredTime)
    ? preferredTime.trim()
    : DEFAULT_DAILY_NOTIFICATION_TIME;
  const [prefH, prefM] = cleanTime.split(':').map(Number);
  const currentTotalMinutes = hour * 60 + minute;
  const preferredTotalMinutes = prefH * 60 + prefM;
  return currentTotalMinutes >= preferredTotalMinutes;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const dt = new Date(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function diffDaysIso(earlierIso: string, laterIso: string): number {
  const a = new Date(`${earlierIso.slice(0, 10)}T12:00:00Z`).getTime();
  const b = new Date(`${laterIso.slice(0, 10)}T12:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function isIsoDateLike(value?: string | null): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value.trim());
}

export function severityToPriority(severity: 'info' | 'warning' | 'critical'): AlertPriorityLevel {
  if (severity === 'critical') return 'high';
  if (severity === 'warning') return 'medium';
  return 'low';
}

export function priorityToSeverity(priority: AlertPriorityLevel): 'info' | 'warning' | 'critical' {
  if (priority === 'high') return 'critical';
  if (priority === 'medium') return 'warning';
  return 'info';
}

export function computeDailyBusinessMetrics(input: {
  businessId: string;
  businessName: string;
  ownerId: string;
  currency: string;
  timezone: string;
  reportDate?: string;
  products: CalcProductInput[];
  sales: CalcSaleInput[];
  expenses: CalcExpenseInput[];
  incomes?: CalcIncomeInput[];
  purchases?: CalcPurchaseInput[];
  shipments?: CalcShipmentInput[];
  crops?: CalcCropInput[];
}): ComputedDailyReportMetrics {
  const targetDate = input.reportDate || getBusinessDateAndTime(input.timezone).isoDate;
  const previousDayDate = addDaysIso(targetDate, -1);
  const reportPeriod = `${targetDate} (vs ${previousDayDate})`;
  const incomes = input.incomes || [];
  const purchases = input.purchases || [];
  const shipments = input.shipments || [];
  const crops = input.crops || [];

  // Today's financial totals
  const dailySales = input.sales.filter((s) => (s.saleDate || '').slice(0, 10) === targetDate);
  const dailyExpenses = input.expenses.filter((e) => (e.expenseDate || '').slice(0, 10) === targetDate);
  const dailyIncomes = incomes.filter((i) => (i.incomeDate || '').slice(0, 10) === targetDate);

  const totalDailySales = round2(dailySales.reduce((acc, s) => acc + Number(s.totalAmount || 0), 0));
  const otherDailyIncome = round2(dailyIncomes.reduce((acc, i) => acc + Number(i.amount || 0), 0));
  const dailyCogs = round2(dailySales.reduce((acc, s) => acc + Number(s.totalCost || 0), 0));
  const totalDailyExpenses = round2(dailyExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0));
  const dailyProfitOrLoss = round2(totalDailySales + otherDailyIncome - dailyCogs - totalDailyExpenses);

  // Previous day's financial totals for day-over-day comparison
  const prevSales = input.sales.filter((s) => (s.saleDate || '').slice(0, 10) === previousDayDate);
  const prevExpenses = input.expenses.filter((e) => (e.expenseDate || '').slice(0, 10) === previousDayDate);
  const prevIncomes = incomes.filter((i) => (i.incomeDate || '').slice(0, 10) === previousDayDate);

  const prevTotalSales = round2(prevSales.reduce((acc, s) => acc + Number(s.totalAmount || 0), 0));
  const prevOtherIncome = round2(prevIncomes.reduce((acc, i) => acc + Number(i.amount || 0), 0));
  const prevCogs = round2(prevSales.reduce((acc, s) => acc + Number(s.totalCost || 0), 0));
  const prevTotalExpenses = round2(prevExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0));
  const prevProfitOrLoss = round2(prevTotalSales + prevOtherIncome - prevCogs - prevTotalExpenses);

  const salesDelta = round2(totalDailySales - prevTotalSales);
  const salesChangePct =
    prevTotalSales > 0 ? round2(((totalDailySales - prevTotalSales) / prevTotalSales) * 100) : null;
  const expensesDelta = round2(totalDailyExpenses - prevTotalExpenses);
  const expensesChangePct =
    prevTotalExpenses > 0
      ? round2(((totalDailyExpenses - prevTotalExpenses) / prevTotalExpenses) * 100)
      : null;
  const profitDelta = round2(dailyProfitOrLoss - prevProfitOrLoss);

  const previousDaySummary: ComputedPreviousDaySummary = {
    reportDate: previousDayDate,
    totalSales: prevTotalSales,
    salesCount: prevSales.length,
    otherIncome: prevOtherIncome,
    cogs: prevCogs,
    totalExpenses: prevTotalExpenses,
    expensesCount: prevExpenses.length,
    profitOrLoss: prevProfitOrLoss,
    salesDelta,
    salesChangePct,
    expensesDelta,
    expensesChangePct,
    profitDelta,
  };

  const activeProducts = input.products.filter((p) => p.status !== 'archived');
  const productById = new Map(activeProducts.map((p) => [p.id, p]));

  const soldMap = new Map<string, ComputedProductSold>();
  for (const sale of dailySales) {
    for (const item of sale.items || []) {
      const prod = productById.get(item.productId);
      const prev = soldMap.get(item.productId);
      if (prev) {
        prev.unitsSold = round2(prev.unitsSold + Number(item.quantity || 0));
        prev.revenue = round2(prev.revenue + Number(item.lineTotal || 0));
      } else {
        soldMap.set(item.productId, {
          productId: item.productId,
          name: String(item.productName || prod?.name || 'Item').slice(0, 140),
          sku: String(item.sku || prod?.sku || 'SKU').slice(0, 64),
          unitsSold: round2(Number(item.quantity || 0)),
          revenue: round2(Number(item.lineTotal || 0)),
          remainingStock: round2(Number(prod?.quantity ?? 0)),
          unit: String(prod?.unit || 'pcs').slice(0, 32),
        });
      }
    }
  }
  const productsSold = Array.from(soldMap.values())
    .sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold)
    .slice(0, 50);

  const lowStockProducts: ComputedLowStock[] = activeProducts
    .filter((p) => Number(p.quantity || 0) <= Number(p.minStockLevel || 0))
    .sort((a, b) => Number(a.quantity || 0) - Number(b.quantity || 0))
    .slice(0, 50)
    .map((p) => ({
      productId: p.id,
      name: String(p.name).slice(0, 140),
      sku: String(p.sku).slice(0, 64),
      quantity: round2(Number(p.quantity || 0)),
      minStockLevel: round2(Number(p.minStockLevel || 0)),
      unit: String(p.unit || 'pcs').slice(0, 32),
    }));

  const outOfStockCount = activeProducts.filter((p) => Number(p.quantity || 0) <= 0).length;
  const totalRemainingStockUnits = round2(
    activeProducts.reduce((acc, p) => acc + Math.max(0, Number(p.quantity || 0)), 0),
  );

  // Available stock value calculated strictly from products with reliable cost data (costPrice > 0)
  let productsWithCostCount = 0;
  let computedStockValue = 0;
  for (const prod of activeProducts) {
    const qty = Math.max(0, Number(prod.quantity || 0));
    const cost = typeof prod.costPrice === 'number' && Number.isFinite(prod.costPrice) ? prod.costPrice : 0;
    if (cost > 0) {
      productsWithCostCount += 1;
      computedStockValue += qty * cost;
    }
  }
  const hasReliableStockCostData = productsWithCostCount > 0;
  const availableStockValue = hasReliableStockCostData ? round2(computedStockValue) : null;

  // Smart Stock Forecasting based strictly on historical sales up to targetDate
  const lookback30Start = addDaysIso(targetDate, -29);
  const salesUpToReport = input.sales.filter((s) => {
    const d = (s.saleDate || '').slice(0, 10);
    return isIsoDateLike(d) && d <= targetDate;
  });
  const sales30d = salesUpToReport.filter((s) => (s.saleDate || '').slice(0, 10) >= lookback30Start);

  let earliestSaleDate: string | null = null;
  for (const s of salesUpToReport) {
    const d = s.saleDate.slice(0, 10);
    if (!earliestSaleDate || d < earliestSaleDate) earliestSaleDate = d;
  }
  const workspaceHistoryDays = earliestSaleDate ? diffDaysIso(earliestSaleDate, targetDate) + 1 : 0;
  const hasSufficientHistoryForSlowMovers =
    workspaceHistoryDays >= 14 && sales30d.length >= 5;

  interface ProdVelocityAcc {
    unitsSold30d: number;
    saleDates30d: Set<string>;
    earliestDate30d: string | null;
    lastSoldDate: string | null;
  }
  const velocityByProduct = new Map<string, ProdVelocityAcc>();

  for (const s of salesUpToReport) {
    const saleD = s.saleDate.slice(0, 10);
    const in30d = saleD >= lookback30Start;
    for (const item of s.items || []) {
      const qty = Math.max(0, Number(item.quantity || 0));
      if (qty <= 0) continue;
      let acc = velocityByProduct.get(item.productId);
      if (!acc) {
        acc = {
          unitsSold30d: 0,
          saleDates30d: new Set<string>(),
          earliestDate30d: null,
          lastSoldDate: null,
        };
        velocityByProduct.set(item.productId, acc);
      }
      if (!acc.lastSoldDate || saleD > acc.lastSoldDate) {
        acc.lastSoldDate = saleD;
      }
      if (in30d) {
        acc.unitsSold30d = round2(acc.unitsSold30d + qty);
        acc.saleDates30d.add(saleD);
        if (!acc.earliestDate30d || saleD < acc.earliestDate30d) {
          acc.earliestDate30d = saleD;
        }
      }
    }
  }

  // Compute median daily velocity among products that do have sufficient history
  const rawForecastRows = activeProducts.map((p) => {
    const qty = round2(Math.max(0, Number(p.quantity || 0)));
    const minLvl = round2(Math.max(0, Number(p.minStockLevel || 0)));
    const acc = velocityByProduct.get(p.id);
    const unitsSold30d = acc?.unitsSold30d ?? 0;
    const activeSaleDays30d = acc?.saleDates30d.size ?? 0;
    const lastSoldDate = acc?.lastSoldDate ?? null;

    // Require at least 2 distinct sale days in the 30-day lookback window to calculate velocity honestly
    const dataSufficiency: StockForecastDataSufficiency =
      activeSaleDays30d >= 2 && unitsSold30d > 0 ? 'sufficient' : 'insufficient_history';

    let avgDailyUnitsSold: number | null = null;
    let estimatedDaysRemaining: number | null = null;
    let suggestedRestockQty: number | null = null;

    if (dataSufficiency === 'sufficient' && acc?.earliestDate30d) {
      const spanDays = Math.max(7, Math.min(30, diffDaysIso(acc.earliestDate30d, targetDate) + 1));
      avgDailyUnitsSold = round2(unitsSold30d / spanDays);
      if (avgDailyUnitsSold > 0) {
        estimatedDaysRemaining = qty <= 0 ? 0 : round2(qty / avgDailyUnitsSold);
        const targetCoverUnits = Math.max(Math.ceil(avgDailyUnitsSold * 14), Math.ceil(minLvl * 1.5));
        if (qty <= 0 || qty <= minLvl || estimatedDaysRemaining <= 14) {
          suggestedRestockQty = Math.max(0, Math.ceil(targetCoverUnits - qty));
        } else {
          suggestedRestockQty = 0;
        }
      }
    }

    return {
      p,
      qty,
      minLvl,
      unitsSold30d,
      activeSaleDays30d,
      avgDailyUnitsSold,
      estimatedDaysRemaining,
      suggestedRestockQty,
      dataSufficiency,
      lastSoldDate,
    };
  });

  const activeVelocities = rawForecastRows
    .map((r) => r.avgDailyUnitsSold)
    .filter((v): v is number => v !== null && v > 0)
    .sort((a, b) => a - b);
  const medianVelocity =
    activeVelocities.length > 0 ? activeVelocities[Math.floor(activeVelocities.length / 2)] : 0;

  const allForecastItems: ComputedStockForecastItem[] = rawForecastRows.map((row) => {
    const {
      p,
      qty,
      minLvl,
      unitsSold30d,
      activeSaleDays30d,
      avgDailyUnitsSold,
      estimatedDaysRemaining,
      suggestedRestockQty,
      dataSufficiency,
      lastSoldDate,
    } = row;

    const isOutOfStock = qty <= 0;
    const isLowStock = qty > 0 && qty <= minLvl;
    const isRunningOutSoon =
      !isOutOfStock && estimatedDaysRemaining !== null && estimatedDaysRemaining <= 7;
    const isApproachingLow =
      !isOutOfStock &&
      !isLowStock &&
      ((minLvl > 0 && qty <= minLvl * 1.35) ||
        (estimatedDaysRemaining !== null && estimatedDaysRemaining <= 10));

    const isSlowMoving =
      hasSufficientHistoryForSlowMovers &&
      qty > 0 &&
      (unitsSold30d === 0 ||
        (avgDailyUnitsSold !== null && medianVelocity > 0 && avgDailyUnitsSold < medianVelocity * 0.25));

    let status: StockForecastStatus = 'healthy';
    if (isOutOfStock) status = 'out_of_stock';
    else if (isRunningOutSoon) status = 'running_out_soon';
    else if (isLowStock) status = 'low_stock';
    else if (isApproachingLow) status = 'approaching_low';
    else if (isSlowMoving) status = 'slow_moving';

    let priority: AlertPriorityLevel = 'low';
    if (isOutOfStock || (estimatedDaysRemaining !== null && estimatedDaysRemaining <= 3)) {
      priority = 'high';
    } else if (isLowStock || isRunningOutSoon || isApproachingLow || isSlowMoving) {
      priority = 'medium';
    }

    let note = '';
    if (isOutOfStock) {
      note =
        dataSufficiency === 'sufficient' && suggestedRestockQty
          ? `Out of stock. Historical demand suggests restocking ${suggestedRestockQty} ${p.unit} (14-day cover).`
          : 'Out of stock. Insufficient historical sales data to forecast restock quantity.';
    } else if (isRunningOutSoon && estimatedDaysRemaining !== null) {
      note = `Estimated ~${estimatedDaysRemaining} day(s) of stock left at ${avgDailyUnitsSold} ${p.unit}/day.${
        suggestedRestockQty ? ` Suggested restock: ${suggestedRestockQty} ${p.unit}.` : ''
      }`;
    } else if (isLowStock || isApproachingLow) {
      note =
        dataSufficiency === 'sufficient' && estimatedDaysRemaining !== null
          ? `Stock near threshold (${qty}/${minLvl} ${p.unit}), ~${estimatedDaysRemaining} day(s) remaining.`
          : `At or approaching minimum threshold (${qty}/${minLvl} ${p.unit}). Insufficient sales history for days-left forecast.`;
    } else if (isSlowMoving) {
      note =
        unitsSold30d === 0
          ? `No sales recorded in the last 30 days while ${qty} ${p.unit} remain in stock.`
          : `Unusually slow turnover (${unitsSold30d} ${p.unit} in 30 days vs median pace). Consider reviewing pricing or promotions.`;
    } else if (dataSufficiency === 'insufficient_history') {
      note = 'Insufficient historical sales data (fewer than 2 sale days in last 30 days) for demand forecasting.';
    } else {
      note = `Healthy stock (~${estimatedDaysRemaining} day(s) cover at ${avgDailyUnitsSold} ${p.unit}/day).`;
    }

    return {
      productId: p.id,
      name: String(p.name).slice(0, 140),
      sku: String(p.sku).slice(0, 64),
      unit: String(p.unit || 'pcs').slice(0, 32),
      currentStock: qty,
      minStockLevel: minLvl,
      unitsSold30d,
      activeSaleDays30d,
      avgDailyUnitsSold,
      estimatedDaysRemaining,
      suggestedRestockQty,
      dataSufficiency,
      status,
      isApproachingLow: isLowStock || isApproachingLow,
      isRunningOutSoon,
      isSlowMoving,
      lastSoldDate,
      priority,
      note,
      route: '/inventory',
    };
  });

  const priorityRank: Record<AlertPriorityLevel, number> = { high: 0, medium: 1, low: 2 };
  const statusRank: Record<StockForecastStatus, number> = {
    out_of_stock: 0,
    running_out_soon: 1,
    low_stock: 2,
    approaching_low: 3,
    slow_moving: 4,
    healthy: 5,
  };

  const stockForecasts = [...allForecastItems]
    .sort(
      (a, b) =>
        priorityRank[a.priority] - priorityRank[b.priority] ||
        statusRank[a.status] - statusRank[b.status] ||
        (a.estimatedDaysRemaining ?? 9999) - (b.estimatedDaysRemaining ?? 9999),
    )
    .slice(0, 50);

  const slowMovingProducts = allForecastItems.filter((f) => f.isSlowMoving).slice(0, 30);

  const stockForecastSummary: ComputedStockForecastSummary = {
    sufficientHistoryProductsCount: allForecastItems.filter((f) => f.dataSufficiency === 'sufficient').length,
    insufficientHistoryProductsCount: allForecastItems.filter(
      (f) => f.dataSufficiency === 'insufficient_history',
    ).length,
    approachingLowCount: allForecastItems.filter((f) => f.isApproachingLow).length,
    runningOutSoonCount: allForecastItems.filter((f) => f.isRunningOutSoon).length,
    slowMovingCount: slowMovingProducts.length,
    hasSufficientHistoryForSlowMovers,
  };

  // Baseline daily expense average from the 14 days prior to targetDate
  const lookbackStart = addDaysIso(targetDate, -14);
  const priorExpenses = input.expenses.filter((e) => {
    const d = (e.expenseDate || '').slice(0, 10);
    return d >= lookbackStart && d < targetDate;
  });
  const distinctPriorDays = new Set(priorExpenses.map((e) => e.expenseDate.slice(0, 10)));
  const priorTotal = priorExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0);
  const baselineDailyExpenseAvg =
    distinctPriorDays.size > 0 ? round2(priorTotal / distinctPriorDays.size) : 0;

  let expenseChangePct = 0;
  if (baselineDailyExpenseAvg > 0 && totalDailyExpenses > 0) {
    expenseChangePct = round2(
      ((totalDailyExpenses - baselineDailyExpenseAvg) / baselineDailyExpenseAvg) * 100,
    );
  }

  const catTotals = new Map<string, number>();
  for (const exp of dailyExpenses) {
    catTotals.set(exp.category, round2((catTotals.get(exp.category) ?? 0) + Number(exp.amount || 0)));
  }
  const expenseCategoriesToday = Array.from(catTotals.entries())
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount);

  // Debt Alerts Analysis (strictly grounded in actual customer sales with balanceDue > 0)
  const unpaidSales = input.sales.filter((s) => Number(s.balanceDue || 0) > 0);
  const outstandingDebts = round2(
    unpaidSales.reduce((acc, s) => acc + Number(s.balanceDue || 0), 0),
  );
  const unpaidPurchases = purchases.filter((p) => p.paymentStatus === 'unpaid');

  let overdueCount = 0;
  let overdueAmount = 0;
  let dueTodayCount = 0;
  let dueTodayAmount = 0;
  let approachingCount = 0;
  let approachingAmount = 0;
  let noDueDateCount = 0;
  let noDueDateAmount = 0;

  const debtAlertsAll: ComputedDebtAlertItem[] = unpaidSales.map((s) => {
    const amountDue = round2(Number(s.balanceDue || 0));
    const saleDate = (s.saleDate || targetDate).slice(0, 10);
    const cleanDueDate = isIsoDateLike(s.dueDate) ? s.dueDate.trim().slice(0, 10) : null;
    const phoneSuffix = s.customerPhone ? ` (${s.customerPhone})` : '';

    let status: DebtAlertStatus = 'no_due_date';
    let daysDelta = 0;
    let priority: AlertPriorityLevel = 'low';
    let recommendedAction = '';

    if (cleanDueDate) {
      daysDelta = diffDaysIso(cleanDueDate, targetDate); // >0 => overdue, 0 => due today, <0 => due in future
      if (daysDelta > 0) {
        status = 'overdue';
        priority = 'high';
        overdueCount += 1;
        overdueAmount = round2(overdueAmount + amountDue);
        recommendedAction = `Follow up immediately with ${s.customerName}${phoneSuffix} — invoice ${s.invoiceNumber} is ${daysDelta} day(s) overdue.`;
      } else if (daysDelta === 0) {
        status = 'due_today';
        priority = 'high';
        dueTodayCount += 1;
        dueTodayAmount = round2(dueTodayAmount + amountDue);
        recommendedAction = `Send a payment reminder to ${s.customerName}${phoneSuffix} today for invoice ${s.invoiceNumber}.`;
      } else if (daysDelta >= -7) {
        status = 'approaching';
        priority = 'medium';
        approachingCount += 1;
        approachingAmount = round2(approachingAmount + amountDue);
        recommendedAction = `Prepare courtesy reminder for ${s.customerName}${phoneSuffix}; due in ${Math.abs(daysDelta)} day(s) on ${cleanDueDate}.`;
      } else {
        // Due > 7 days away: still track under approaching/upcoming low priority if needed, or categorize cleanly
        status = 'approaching';
        priority = 'low';
        approachingCount += 1;
        approachingAmount = round2(approachingAmount + amountDue);
        recommendedAction = `Scheduled payment due on ${cleanDueDate} (${Math.abs(daysDelta)} day(s) remaining).`;
      }
    } else {
      const ageDays = Math.max(0, diffDaysIso(saleDate, targetDate));
      status = 'no_due_date';
      daysDelta = ageDays;
      priority = ageDays >= 14 ? 'medium' : 'low';
      noDueDateCount += 1;
      noDueDateAmount = round2(noDueDateAmount + amountDue);
      recommendedAction =
        ageDays >= 14
          ? `Contact ${s.customerName}${phoneSuffix} to settle ${s.invoiceNumber} (open ${ageDays} days; no due date set).`
          : `Confirm a repayment date with ${s.customerName}${phoneSuffix} for ${s.invoiceNumber} (no due date set).`;
    }

    return {
      saleId: s.id,
      invoiceNumber: s.invoiceNumber,
      customerName: s.customerName,
      ...(s.customerPhone ? { customerPhone: s.customerPhone } : {}),
      amountDue,
      saleDate,
      dueDate: cleanDueDate,
      status,
      daysDelta,
      priority,
      recommendedAction,
      route: `/reports?section=debts`,
    };
  });

  const debtStatusRank: Record<DebtAlertStatus, number> = {
    overdue: 0,
    due_today: 1,
    approaching: 2,
    no_due_date: 3,
  };

  debtAlertsAll.sort(
    (a, b) =>
      priorityRank[a.priority] - priorityRank[b.priority] ||
      debtStatusRank[a.status] - debtStatusRank[b.status] ||
      b.amountDue - a.amountDue,
  );

  const debtSummary: ComputedDebtSummary = {
    totalOutstandingDebt: outstandingDebts,
    openInvoicesCount: unpaidSales.length,
    overdueCount,
    overdueAmount,
    dueTodayCount,
    dueTodayAmount,
    approachingCount,
    approachingAmount,
    noDueDateCount,
    noDueDateAmount,
    alerts: debtAlertsAll.slice(0, 30),
  };

  // Important business changes & trends
  const importantChanges: string[] = [];
  if (overdueCount > 0) {
    importantChanges.push(
      `${overdueCount} overdue customer debt(s) totaling ${formatMoneySimple(overdueAmount, input.currency)} require urgent follow-up.`,
    );
  }
  if (dueTodayCount > 0) {
    importantChanges.push(
      `${dueTodayCount} customer invoice(s) totaling ${formatMoneySimple(dueTodayAmount, input.currency)} are due today (${targetDate}).`,
    );
  }
  if (outOfStockCount > 0) {
    importantChanges.push(`${outOfStockCount} product(s) are completely out of stock.`);
  }
  if (stockForecastSummary.runningOutSoonCount > 0) {
    importantChanges.push(
      `${stockForecastSummary.runningOutSoonCount} product(s) are forecast to run out within 7 days based on recent sales pace.`,
    );
  }
  if (lowStockProducts.length > outOfStockCount) {
    importantChanges.push(
      `${lowStockProducts.length - outOfStockCount} additional product(s) are at or below minimum stock levels.`,
    );
  }
  if (slowMovingProducts.length > 0) {
    importantChanges.push(
      `${slowMovingProducts.length} product(s) show unusually slow sales over the last 30 days.`,
    );
  }
  if (baselineDailyExpenseAvg > 0 && expenseChangePct >= 20) {
    importantChanges.push(
      `Daily expenses increased by ${expenseChangePct}% compared to your recent daily average (${formatMoneySimple(baselineDailyExpenseAvg, input.currency)}).`,
    );
  }
  if (salesChangePct !== null && Math.abs(salesChangePct) >= 15) {
    importantChanges.push(
      `Sales changed by ${salesChangePct > 0 ? '+' : ''}${salesChangePct}% vs previous day (${previousDayDate}: ${formatMoneySimple(prevTotalSales, input.currency)}).`,
    );
  } else if (dailySales.length > 0) {
    importantChanges.push(
      `${dailySales.length} sale transaction(s) recorded today totaling ${formatMoneySimple(totalDailySales, input.currency)}.`,
    );
  }
  if (unpaidSales.length > 0 && overdueCount === 0 && dueTodayCount === 0) {
    importantChanges.push(
      `${unpaidSales.length} customer invoice(s) have ${formatMoneySimple(outstandingDebts, input.currency)} balance due.`,
    );
  }
  if (unpaidPurchases.length > 0) {
    const unpaidSum = round2(unpaidPurchases.reduce((acc, p) => acc + Number(p.totalCost || 0), 0));
    importantChanges.push(
      `${unpaidPurchases.length} supplier purchase order(s) remain unpaid (${formatMoneySimple(unpaidSum, input.currency)}).`,
    );
  }

  const soonIso = addDaysIso(targetDate, 3);
  const dueShipments = shipments.filter(
    (s) => (s.status === 'pending' || s.status === 'in_transit') && s.scheduledDate <= soonIso,
  );
  if (dueShipments.length > 0) {
    importantChanges.push(
      `${dueShipments.length} cargo shipment(s) are scheduled or due within 3 days.`,
    );
  }

  const dueCrops = crops.filter(
    (c) =>
      c.status !== 'harvested' &&
      c.expectedHarvestDate >= targetDate &&
      c.expectedHarvestDate <= addDaysIso(targetDate, 7),
  );
  if (dueCrops.length > 0) {
    importantChanges.push(
      `${dueCrops.length} crop cycle(s) reach expected harvest within 7 days.`,
    );
  }

  if (importantChanges.length === 0) {
    importantChanges.push(
      `No critical stockouts, expense spikes, or overdue schedules detected on ${targetDate}.`,
    );
  }

  return {
    businessId: input.businessId,
    businessName: input.businessName,
    ownerId: input.ownerId,
    reportDate: targetDate,
    reportPeriod,
    timezone: input.timezone || 'Africa/Dar_es_Salaam',
    currency: input.currency || 'USD',
    totalDailySales,
    salesCount: dailySales.length,
    otherDailyIncome,
    dailyCogs,
    totalDailyExpenses,
    expensesCount: dailyExpenses.length,
    dailyProfitOrLoss,
    previousDaySummary,
    productsSold,
    lowStockProducts,
    totalRemainingStockUnits,
    availableStockValue,
    productsWithCostCount,
    hasReliableStockCostData,
    activeProductCount: activeProducts.length,
    outOfStockCount,
    baselineDailyExpenseAvg,
    expenseChangePct,
    outstandingDebts,
    unpaidSalesCount: unpaidSales.length,
    unpaidPurchasesCount: unpaidPurchases.length,
    debtSummary,
    stockForecasts,
    slowMovingProducts,
    stockForecastSummary,
    importantChanges: importantChanges.slice(0, 15),
    expenseCategoriesToday,
  };
}

export function buildFallbackDailyAiInsights(
  metrics: ComputedDailyReportMetrics,
  language = 'en',
) {
  const cur = metrics.currency;
  const salesStr = formatMoneySimple(metrics.totalDailySales, cur);
  const expStr = formatMoneySimple(metrics.totalDailyExpenses, cur);
  const profitStr = formatMoneySimple(metrics.dailyProfitOrLoss, cur);
  const prevSalesStr = formatMoneySimple(metrics.previousDaySummary.totalSales, cur);
  const isSw = language === 'sw';
  const isStarterStage =
    metrics.salesCount === 0 &&
    metrics.expensesCount === 0 &&
    metrics.previousDaySummary.salesCount === 0 &&
    metrics.previousDaySummary.expensesCount === 0 &&
    metrics.unpaidSalesCount === 0;

  const urgentDebts = metrics.debtSummary.alerts.filter(
    (d) => d.status === 'overdue' || d.status === 'due_today',
  );
  const restockForecasts = metrics.stockForecasts.filter(
    (f) => f.status !== 'healthy' && f.status !== 'slow_moving',
  );

  if (isSw) {
    const stockRecsSw: string[] = [];
    for (const f of restockForecasts.slice(0, 4)) {
      if (f.dataSufficiency === 'sufficient' && f.suggestedRestockQty && f.suggestedRestockQty > 0) {
        stockRecsSw.push(
          `Agiza tena ${f.name} (SKU ${f.sku}): imebaki ${f.currentStock} ${f.unit}${
            f.estimatedDaysRemaining !== null ? ` (~siku ${f.estimatedDaysRemaining})` : ''
          }; pendekezo la kuagiza: ${f.suggestedRestockQty} ${f.unit}.`,
        );
      } else {
        stockRecsSw.push(
          `Angalia ${f.name} (SKU ${f.sku}): imebaki ${f.currentStock} ${f.unit} dhidi ya kiwango cha chini ${f.minStockLevel}. Data ya mauzo ya kihistoria haitoshi kukadiria siku zilizobaki.`,
        );
      }
    }
    if (metrics.slowMovingProducts.length > 0) {
      const slow = metrics.slowMovingProducts[0];
      stockRecsSw.push(
        `Kagua ${slow.name} yenye mwendo mdogo wa mauzo (${slow.unitsSold30d} ${slow.unit} ndani ya siku 30, zimebaki ${slow.currentStock} ${slow.unit}).`,
      );
    }
    if (stockRecsSw.length === 0) {
      stockRecsSw.push(
        metrics.activeProductCount === 0
          ? 'Ongeza bidhaa za mwanzo kwenye Stoo ili uweze kufuatilia idadi zilizobaki na utabiri wa mahitaji.'
          : 'Stoo zote zinazotumika ziko juu ya kiwango cha chini kilichowekwa.',
      );
    }

    const suggestionsSw: string[] = [];
    if (urgentDebts.length > 0) {
      const firstDebt = urgentDebts[0];
      suggestionsSw.push(
        `Fuatilia mara moja deni la ${firstDebt.customerName} (${formatMoneySimple(firstDebt.amountDue, cur)}, ankara ${firstDebt.invoiceNumber}).`,
      );
    } else if (metrics.unpaidSalesCount > 0) {
      suggestionsSw.push(
        `Fuatilia ankara ${metrics.unpaidSalesCount} zenye salio la ${formatMoneySimple(metrics.outstandingDebts, cur)}.`,
      );
    }
    if (restockForecasts.length > 0) {
      suggestionsSw.push(
        `Weka oda za manunuzi kwa bidhaa ${restockForecasts.length} zinazokaribia kuisha au zilizo chini ya kiwango.`,
      );
    }
    if (metrics.slowMovingProducts.length > 0) {
      suggestionsSw.push(
        `Kagua bei au matangazo kwa bidhaa ${metrics.slowMovingProducts.length} zinazotoka taratibu.`,
      );
    }
    if (metrics.expenseChangePct >= 20) {
      suggestionsSw.push(
        `Kagua matumizi yaliyoongezeka kwa ${metrics.expenseChangePct}% (${expStr}) dhidi ya wastani wa kila siku.`,
      );
    }
    if (suggestionsSw.length === 0) {
      suggestionsSw.push(
        isStarterStage
          ? 'Sajili bidhaa zako na rekodi mauzo ya kwanza ili kufungua uchambuzi kamili wa kila siku.'
          : 'Endelea kurekodi mauzo na matumizi kila siku ili kuboresha utabiri wa stoo na mtiririko wa fedha.',
      );
    }

    return {
      headline: isStarterStage
        ? `Biashara yako iko mwanzoni · ${metrics.businessName} (${metrics.reportDate})`
        : `Ripoti ya Kila Siku · ${metrics.businessName} (${metrics.reportDate})`,
      dailyInsight: isStarterStage
        ? `Biashara yako iko mwanzoni — hakuna mauzo wala matumizi yaliyorekodiwa leo (${metrics.reportDate}). Kuna bidhaa ${metrics.activeProductCount} na jumla ya vipande ${metrics.totalRemainingStockUnits} stoo. Hivi ndivyo vya kufanya: sajili bidhaa zako kuu, weka bei za kuuza, na rekodi mauzo yako ya kwanza.`
        : `Mauzo ya leo ni ${salesStr} (${metrics.salesCount} ankara, jana ilikuwa ${prevSalesStr}), matumizi ${expStr}, na matokeo halisi ya leo ni ${profitStr}.`,
      salesAnalysis:
        metrics.productsSold.length > 0
          ? `Bidhaa ${metrics.productsSold.length} ziliuzwa leo. Kinara wa mauzo: ${metrics.productsSold[0].name} (${metrics.productsSold[0].unitsSold} ${metrics.productsSold[0].unit}).`
          : `Hakuna mauzo bado kwa tarehe ${metrics.reportDate} (jana ${metrics.previousDaySummary.reportDate}: ${prevSalesStr}).`,
      expenseAnalysis:
        metrics.expenseChangePct >= 20
          ? `Matumizi ya leo (${expStr}) yamepanda kwa ${metrics.expenseChangePct}% ukilinganisha na wastani wa hivi karibuni.`
          : metrics.expensesCount === 0
            ? `Matumizi ya leo ni ${expStr} (jana ${formatMoneySimple(metrics.previousDaySummary.totalExpenses, cur)}).`
            : `Matumizi ya leo ni ${expStr} (${metrics.expensesCount} rekodi).`,
      stockRecommendations: stockRecsSw.slice(0, 6),
      suggestions: suggestionsSw.slice(0, 5),
    };
  }

  const stockRecsEn: string[] = [];
  for (const f of restockForecasts.slice(0, 4)) {
    if (f.dataSufficiency === 'sufficient' && f.suggestedRestockQty && f.suggestedRestockQty > 0) {
      stockRecsEn.push(
        `Restock ${f.name} (SKU ${f.sku}): ${f.currentStock} ${f.unit} remaining${
          f.estimatedDaysRemaining !== null ? ` (~${f.estimatedDaysRemaining} days left)` : ''
        }; suggested reorder: ${f.suggestedRestockQty} ${f.unit}.`,
      );
    } else {
      stockRecsEn.push(
        `Review ${f.name} (SKU ${f.sku}): ${f.currentStock} ${f.unit} vs min ${f.minStockLevel} ${f.unit}. Insufficient historical sales data to forecast days remaining.`,
      );
    }
  }
  if (metrics.slowMovingProducts.length > 0) {
    const slow = metrics.slowMovingProducts[0];
    stockRecsEn.push(
      `Review slow-moving stock: ${slow.name} moved ${slow.unitsSold30d} ${slow.unit} in 30 days with ${slow.currentStock} ${slow.unit} on hand.`,
    );
  }
  if (stockRecsEn.length === 0) {
    stockRecsEn.push(
      metrics.activeProductCount === 0
        ? 'Add your starter inventory items and minimum stock thresholds to unlock demand forecasting.'
        : `All ${metrics.activeProductCount} active products are above minimum stock levels.`,
    );
  }

  const suggestionsEn: string[] = [];
  if (urgentDebts.length > 0) {
    const firstDebt = urgentDebts[0];
    suggestionsEn.push(
      `Follow up immediately with ${firstDebt.customerName} on invoice ${firstDebt.invoiceNumber} (${formatMoneySimple(firstDebt.amountDue, cur)} ${firstDebt.status === 'overdue' ? `${firstDebt.daysDelta} day(s) overdue` : 'due today'}).`,
    );
  } else if (metrics.unpaidSalesCount > 0) {
    suggestionsEn.push(
      `Follow up on ${metrics.unpaidSalesCount} unpaid customer invoice(s) totaling ${formatMoneySimple(metrics.outstandingDebts, cur)}.`,
    );
  }
  if (restockForecasts.length > 0) {
    suggestionsEn.push(
      `Restock ${restockForecasts.length} product(s) that are out of stock, below threshold, or running low based on sales velocity.`,
    );
  }
  if (metrics.slowMovingProducts.length > 0) {
    suggestionsEn.push(
      `Review pricing, bundles, or promotions for ${metrics.slowMovingProducts.length} slow-moving product(s).`,
    );
  }
  if (metrics.expenseChangePct >= 20) {
    suggestionsEn.push(
      `Monitor rising expenses: today's spending (${expStr}) is ${metrics.expenseChangePct}% above your recent daily average.`,
    );
  }
  if (suggestionsEn.length === 0) {
    suggestionsEn.push(
      isStarterStage
        ? 'Add your core products and record your first customer sale to unlock day-over-day trends and stock forecasts.'
        : 'Log daily sales and expenses before close of business to keep tomorrow’s AI forecast accurate.',
    );
  }

  return {
    headline: isStarterStage
      ? `Getting Started · ${metrics.businessName} (${metrics.reportDate})`
      : `Daily Business Report · ${metrics.businessName} (${metrics.reportDate})`,
    dailyInsight: isStarterStage
      ? `No sales or expenses have been logged yet for ${metrics.reportDate}. Your workspace is at the starting stage with ${metrics.totalRemainingStockUnits} stock units across ${metrics.activeProductCount} product(s). Start by adding products, recording your first sale, and logging operating expenses.`
      : `Today's sales reached ${salesStr} across ${metrics.salesCount} invoice(s) (previous day ${metrics.previousDaySummary.reportDate}: ${prevSalesStr}), operating expenses totaled ${expStr}, resulting in a daily net ${metrics.dailyProfitOrLoss >= 0 ? 'profit' : 'loss'} of ${profitStr}.`,
    salesAnalysis:
      metrics.productsSold.length > 0
        ? `${metrics.productsSold.length} distinct product(s) moved today, led by ${metrics.productsSold[0].name} (${metrics.productsSold[0].unitsSold} ${metrics.productsSold[0].unit}, ${formatMoneySimple(metrics.productsSold[0].revenue, cur)}).`
        : `Zero product sales recorded on ${metrics.reportDate} (previous day: ${prevSalesStr} across ${metrics.previousDaySummary.salesCount} invoice(s)).`,
    expenseAnalysis:
      metrics.expenseChangePct >= 20
        ? `Today's expenses (${expStr}) increased by ${metrics.expenseChangePct}% above your recent daily average of ${formatMoneySimple(metrics.baselineDailyExpenseAvg, cur)}.`
        : metrics.expensesCount === 0
          ? `Logged operating expenses for ${metrics.reportDate} total ${expStr} (previous day: ${formatMoneySimple(metrics.previousDaySummary.totalExpenses, cur)}).`
          : `Logged operating expenses for ${metrics.reportDate} total ${expStr} across ${metrics.expensesCount} entry/entries.`,
    stockRecommendations: stockRecsEn.slice(0, 6),
    suggestions: suggestionsEn.slice(0, 5),
  };
}

export interface GroundedDailySummaryInput {
  businessName: string;
  currency: string;
  totals: {
    revenue: number;
    expenses: number;
    netProfit: number;
    profitMarginPct?: number;
    outstandingDebts: number;
    salesCount: number;
    productCount: number;
    lowStockCount: number;
  };
  lowStockProducts?: Array<{
    name: string;
    quantity: number;
    minStockLevel: number;
    unit: string;
  }>;
}

export function buildGroundedDailySummaryBrief(
  snapshot: GroundedDailySummaryInput,
  language = 'en',
  todayDate = new Date().toISOString().slice(0, 10),
  focusArea: 'all' | 'cashflow' | 'inventory' | 'operations' = 'all',
) {
  const isSw = language === 'sw';
  const cur = snapshot.currency || 'USD';
  const salesCount = Number(snapshot.totals.salesCount || 0);
  const revenue = Number(snapshot.totals.revenue || 0);
  const expenses = Number(snapshot.totals.expenses || 0);
  const netProfit = Number(snapshot.totals.netProfit || 0);
  const productCount = Number(snapshot.totals.productCount || 0);
  const lowStockCount = Number(snapshot.totals.lowStockCount || 0);
  const debts = Number(snapshot.totals.outstandingDebts || 0);
  const isZeroActivity = salesCount === 0 && revenue === 0 && expenses === 0;

  if (isZeroActivity) {
    if (isSw) {
      return {
        headline: `Biashara yako iko mwanzoni — hatua za kuanza leo (${snapshot.businessName})`,
        executiveOverview:
          productCount === 0
            ? `Biashara yako (${snapshot.businessName}) bado iko mwanzoni na ina mauzo 0 na bidhaa 0 zilizorekodiwa kufikia ${todayDate}. Hivi ndivyo vya kufanya kuanza: sajili bidhaa zako stoo, rekodi mauzo ya kwanza, na fuatilia matumizi ya kila siku.`
            : `Biashara yako (${snapshot.businessName}) iko mwanzoni ikiwa na bidhaa ${productCount} stoo lakini mauzo 0 na matumizi 0 yaliyorekodiwa bado. Hivi ndivyo vya kufanya ili kuanza kuona mwenendo wa mapato na faida.`,
        financialTrends: [
          {
            title: 'Hali ya Mauzo ya Mwanzo',
            metricSummary: `${formatMoneySimple(0, cur)} · ankara 0`,
            direction: 'stable' as const,
            insight: 'Hakuna mauzo yaliyorekodiwa bado. Rekodi mauzo yako ya kwanza leo ili kuanza kufuatilia mapato.',
          },
          {
            title: 'Maandalizi ya Stoo',
            metricSummary: `Bidhaa ${productCount}`,
            direction: productCount === 0 ? ('attention' as const) : ('stable' as const),
            insight:
              productCount === 0
                ? 'Ongeza bidhaa zako kuu stoo pamoja na bei na kiasi kilichopo.'
                : `Una bidhaa ${productCount} tayari kwa mauzo kwenye orodha yako.`,
          },
          {
            title: 'Ufuatiliaji wa Matumizi',
            metricSummary: formatMoneySimple(0, cur),
            direction: 'stable' as const,
            insight: 'Rekodi gharama za uendeshaji mara zinapotokea ili faida halisi ikokotolewe kwa usahihi.',
          },
        ],
        operationalSuggestions: [
          {
            priority: 'high' as const,
            area: productCount === 0 ? ('inventory' as const) : ('sales' as const),
            action:
              productCount === 0
                ? 'Sajili bidhaa zako za kwanza kwenye Stoo (jina, gharama, na bei ya kuuza).'
                : 'Fungua moduli ya Mauzo na urekodi ankara au risiti yako ya kwanza.',
            expectedImpact: 'Hufungua ufuatiliaji halisi wa mapato na kiwango cha faida.',
          },
          {
            priority: 'medium' as const,
            area: 'expenses' as const,
            action: 'Weka gharama za mwanzo au za kila siku (usafiri, pango, au vifaa).',
            expectedImpact: 'Husaidia kupima salio la fedha na kuzuia matumizi yasiyofuatiliwa.',
          },
          {
            priority: 'low' as const,
            area: 'cashflow' as const,
            action: 'Kagua ripoti yako ya kila siku asubuhi na jioni baada ya kurekodi miamala ya leo.',
            expectedImpact: 'Hutoa picha wazi ya mwenendo wa biashara tangu siku ya kwanza.',
          },
        ],
        watchouts: [
          'Hakuna miamala iliyorekodiwa bado; ongeza mauzo ya kwanza ili kupata uchambuzi wa kina zaidi.',
        ],
        model: 'nexora-grounded-summary',
        language,
        todayDate,
        focusArea,
        generatedAt: new Date().toISOString(),
      };
    }

    return {
      headline: `Your business is getting started — daily action plan (${snapshot.businessName})`,
      executiveOverview:
        productCount === 0
          ? `${snapshot.businessName} currently has 0 sales and 0 products recorded through ${todayDate}. Here is how to begin: add your initial inventory items, log your first customer sale, and record operating expenses so your daily trends start tracking.`
          : `${snapshot.businessName} is at an early stage with ${productCount} active product(s) ready and 0 recorded sales or expenses yet. Log your first sale and daily costs to activate live revenue and margin analytics.`,
      financialTrends: [
        {
          title: 'Starting Sales Baseline',
          metricSummary: `${formatMoneySimple(0, cur)} · 0 sales`,
          direction: 'stable' as const,
          insight: 'No sales have been logged yet in this period. Recording your first sale starts live revenue tracking.',
        },
        {
          title: 'Catalog & Stock Readiness',
          metricSummary: `${productCount} product(s)`,
          direction: productCount === 0 ? ('attention' as const) : ('stable' as const),
          insight:
            productCount === 0
              ? 'No inventory items registered yet. Add your products and stock quantities to start selling.'
              : `${productCount} product(s) are already set up and ready for invoicing.`,
        },
        {
          title: 'Operating Cost Baseline',
          metricSummary: formatMoneySimple(0, cur),
          direction: 'stable' as const,
          insight: 'No expenses logged yet. Tracking daily costs keeps your net profit numbers realistic.',
        },
      ],
      operationalSuggestions: [
        {
          priority: 'high' as const,
          area: productCount === 0 ? ('inventory' as const) : ('sales' as const),
          action:
            productCount === 0
              ? 'Add your core products with unit costs and selling prices in Inventory.'
              : 'Record your first customer sale or invoice in Sales.',
          expectedImpact: 'Activates real-time revenue, stock deduction, and margin insights.',
        },
        {
          priority: 'medium' as const,
          area: 'expenses' as const,
          action: 'Log initial operating expenses such as transport, rent, or supplies.',
          expectedImpact: 'Ensures cash flow and net profit reflect true operating costs.',
        },
        {
          priority: 'low' as const,
          area: 'cashflow' as const,
          action: 'Review your morning and end-of-day totals after entering today’s first transactions.',
          expectedImpact: 'Builds clean historical baselines for future demand insights.',
        },
      ],
      watchouts: [
        'No sales activity has been logged yet—record your first transaction to unlock deeper trend tracking.',
      ],
      model: 'nexora-grounded-summary',
      language,
      todayDate,
      focusArea,
      generatedAt: new Date().toISOString(),
    };
  }

  const lowStockNames = (snapshot.lowStockProducts || []).slice(0, 3).map((p) => p.name).join(', ');
  if (isSw) {
    return {
      headline: `${snapshot.businessName}: Mauzo ${formatMoneySimple(revenue, cur)} · Faida Halisi ${formatMoneySimple(netProfit, cur)}`,
      executiveOverview: `Katika kipindi hiki, jumla ya mapato ni ${formatMoneySimple(revenue, cur)} (${salesCount} mauzo), matumizi ${formatMoneySimple(expenses, cur)}, na faida halisi ${formatMoneySimple(netProfit, cur)}. Kuna bidhaa ${productCount} zinazotumika stoo${lowStockCount > 0 ? ` na bidhaa ${lowStockCount} zinahitaji kuongezwa` : ''}.`,
      financialTrends: [
        {
          title: 'Mapato na Mauzo',
          metricSummary: `${formatMoneySimple(revenue, cur)} · ${salesCount} mauzo`,
          direction: revenue > 0 ? ('up' as const) : ('attention' as const),
          insight:
            salesCount === 0
              ? 'Hakuna mauzo bado katika kipindi hiki; matumizi ya uendeshaji tayari yameanza kurekodiwa.'
              : `Mauzo ${salesCount} yameingiza ${formatMoneySimple(revenue, cur)}.`,
        },
        {
          title: 'Matumizi na Faida Halisi',
          metricSummary: `${formatMoneySimple(netProfit, cur)} faida`,
          direction: netProfit >= 0 ? ('up' as const) : ('down' as const),
          insight: `Matumizi ya jumla ni ${formatMoneySimple(expenses, cur)} dhidi ya mapato ${formatMoneySimple(revenue, cur)}.`,
        },
        {
          title: 'Hali ya Stoo na Madeni',
          metricSummary: `${lowStockCount} stoo ndogo · ${formatMoneySimple(debts, cur)} madeni`,
          direction: lowStockCount > 0 || debts > 0 ? ('attention' as const) : ('stable' as const),
          insight:
            lowStockCount > 0
              ? `Bidhaa zifuatazo zinakaribia kuisha: ${lowStockNames || lowStockCount}.`
              : 'Kiwango cha stoo kiko imara kwa bidhaa zinazotumika.',
        },
      ],
      operationalSuggestions: [
        {
          priority: lowStockCount > 0 ? ('high' as const) : ('medium' as const),
          area: lowStockCount > 0 ? ('inventory' as const) : ('sales' as const),
          action:
            lowStockCount > 0
              ? `Agiza tena bidhaa zenye stoo ndogo (${lowStockNames || lowStockCount}).`
              : 'Endelea kukuza mauzo ya bidhaa zinazotoka kwa kasi zaidi.',
          expectedImpact: 'Hulinda mapato ya kila siku na kuepuka kukosa bidhaa.',
        },
        {
          priority: debts > 0 ? ('high' as const) : ('low' as const),
          area: 'cashflow' as const,
          action:
            debts > 0
              ? `Fuatilia malipo ya wateja yanayodaiwa yenye thamani ya ${formatMoneySimple(debts, cur)}.`
              : 'Endelea kufuatilia matumizi ya kila siku ili kuboresha faida.',
          expectedImpact: 'Huimarisha mzunguko wa fedha taslimu.',
        },
      ],
      watchouts: [
        ...(lowStockCount > 0 ? [`Bidhaa ${lowStockCount} ziko chini ya kiwango cha chini cha stoo.`] : []),
        ...(debts > 0 ? [`Salio la madeni ya wateja ni ${formatMoneySimple(debts, cur)}.`] : []),
      ],
      model: 'nexora-grounded-summary',
      language,
      todayDate,
      focusArea,
      generatedAt: new Date().toISOString(),
    };
  }

  return {
    headline: `${snapshot.businessName}: ${formatMoneySimple(revenue, cur)} Revenue · ${formatMoneySimple(netProfit, cur)} Net`,
    executiveOverview: `Recorded totals show ${formatMoneySimple(revenue, cur)} across ${salesCount} sale(s), ${formatMoneySimple(expenses, cur)} in expenses, and ${formatMoneySimple(netProfit, cur)} net ${netProfit >= 0 ? 'profit' : 'loss'}. ${productCount} active product(s) are tracked${lowStockCount > 0 ? `, with ${lowStockCount} running low` : ''}.`,
    financialTrends: [
      {
        title: 'Sales & Revenue',
        metricSummary: `${formatMoneySimple(revenue, cur)} · ${salesCount} sale(s)`,
        direction: revenue > 0 ? ('up' as const) : ('attention' as const),
        insight:
          salesCount === 0
            ? 'Expenses have been logged in this window with 0 sales recorded yet.'
            : `${salesCount} recorded sale(s) generated ${formatMoneySimple(revenue, cur)}.`,
      },
      {
        title: 'Expenses & Net Result',
        metricSummary: `${formatMoneySimple(netProfit, cur)} net`,
        direction: netProfit >= 0 ? ('up' as const) : ('down' as const),
        insight: `Operating expenses stand at ${formatMoneySimple(expenses, cur)} against ${formatMoneySimple(revenue, cur)} revenue.`,
      },
      {
        title: 'Inventory & Receivables',
        metricSummary: `${lowStockCount} low stock · ${formatMoneySimple(debts, cur)} due`,
        direction: lowStockCount > 0 || debts > 0 ? ('attention' as const) : ('stable' as const),
        insight:
          lowStockCount > 0
            ? `Low-stock attention needed on: ${lowStockNames || `${lowStockCount} item(s)`}.`
            : 'All active inventory items are above minimum reorder thresholds.',
      },
    ],
    operationalSuggestions: [
      {
        priority: lowStockCount > 0 ? ('high' as const) : ('medium' as const),
        area: lowStockCount > 0 ? ('inventory' as const) : ('sales' as const),
        action:
          lowStockCount > 0
            ? `Restock low-inventory SKUs (${lowStockNames || lowStockCount}).`
            : 'Focus daily promotions on your top-margin active products.',
        expectedImpact: 'Protects sales continuity and reduces stockout risk.',
      },
      {
        priority: debts > 0 ? ('high' as const) : ('low' as const),
        area: 'cashflow' as const,
        action:
          debts > 0
            ? `Follow up on ${formatMoneySimple(debts, cur)} in outstanding customer balances.`
            : 'Review daily expense categories to maintain healthy operating margins.',
        expectedImpact: 'Improves cash collection speed and working capital.',
      },
    ],
    watchouts: [
      ...(lowStockCount > 0 ? [`${lowStockCount} active product(s) are at or below minimum stock levels.`] : []),
      ...(debts > 0 ? [`${formatMoneySimple(debts, cur)} remains unpaid on customer invoices.`] : []),
    ],
    model: 'nexora-grounded-summary',
    language,
    todayDate,
    focusArea,
    generatedAt: new Date().toISOString(),
  };
}

export function buildNotificationPayloadsFromReport(
  metrics: ComputedDailyReportMetrics,
  reportId: string,
  categories: CalcNotificationCategories,
  language = 'en',
  now: Date = new Date(),
): GeneratedNotificationCandidate[] {
  const notifications: GeneratedNotificationCandidate[] = [];
  const { greetingPeriod } = getBusinessDateAndTime(metrics.timezone, now);
  const dateCompact = metrics.reportDate.replace(/-/g, '');
  const prefix = `notif_${metrics.businessId}_${dateCompact}`;

  const cur = metrics.currency;
  const salesStr = formatMoneySimple(metrics.totalDailySales, cur);
  const expStr = formatMoneySimple(metrics.totalDailyExpenses, cur);
  const profitStr = formatMoneySimple(metrics.dailyProfitOrLoss, cur);
  const prevSalesStr = formatMoneySimple(metrics.previousDaySummary.totalSales, cur);
  const isSw = language === 'sw';

  if (categories.dailySummary) {
    const greetingEn =
      greetingPeriod === 'morning'
        ? 'Good morning! Here is your business update.'
        : greetingPeriod === 'afternoon'
          ? 'Your daily business report is available.'
          : 'End-of-day business update is ready.';
    const greetingSw =
      greetingPeriod === 'morning'
        ? 'Habari za asubuhi! Huu hapa ni muhtasari wa biashara yako.'
        : 'Ripoti yako ya biashara ya kila siku iko tayari.';

    const priority: AlertPriorityLevel =
      metrics.dailyProfitOrLoss < 0 && (metrics.totalDailyExpenses > 0 || metrics.dailyCogs > 0)
        ? metrics.previousDaySummary.profitOrLoss < 0
          ? 'high'
          : 'medium'
        : 'low';

    const stockValPartEn =
      metrics.availableStockValue !== null
        ? ` Stock value: ${formatMoneySimple(metrics.availableStockValue, cur)}.`
        : '';
    const stockValPartSw =
      metrics.availableStockValue !== null
        ? ` Thamani ya stoo: ${formatMoneySimple(metrics.availableStockValue, cur)}.`
        : '';

    notifications.push({
      id: `${prefix}_daily_summary`,
      category: 'daily_summary',
      severity: priorityToSeverity(priority),
      priority,
      reportPeriod: metrics.reportPeriod,
      title: isSw ? greetingSw : greetingEn,
      message: isSw
        ? `${metrics.businessName}: Mauzo ${salesStr} (jana ${prevSalesStr}), Matumizi ${expStr}, Faida/Hasara ${profitStr}.${stockValPartSw}`
        : `${metrics.businessName}: Sales ${salesStr} (prev day ${prevSalesStr}), Expenses ${expStr}, Net ${profitStr}.${stockValPartEn}`,
      route: `/notifications?report=${reportId}`,
    });
  }

  if (categories.salesReports) {
    const topItem = metrics.productsSold[0];
    notifications.push({
      id: `${prefix}_sales_report`,
      category: 'sales_report',
      severity: 'info',
      priority: 'low',
      reportPeriod: metrics.reportPeriod,
      title: isSw ? 'Ripoti yako ya mauzo ya leo iko tayari.' : 'Your daily sales report is ready.',
      message: isSw
        ? `${metrics.salesCount} ankara · Jumla ${salesStr}${topItem ? ` · Kinara: ${topItem.name} (${topItem.unitsSold} ${topItem.unit})` : ''}.`
        : `${metrics.salesCount} invoice(s) totaling ${salesStr}${topItem ? ` · Top item: ${topItem.name} (${topItem.unitsSold} ${topItem.unit})` : ''}.`,
      route: `/notifications?report=${reportId}`,
    });
  }

  if (categories.lowStock && metrics.lowStockProducts.length > 0) {
    const firstNames = metrics.lowStockProducts
      .slice(0, 3)
      .map((p) => {
        const forecast = metrics.stockForecasts.find((f) => f.productId === p.productId);
        const daysPart =
          forecast && forecast.estimatedDaysRemaining !== null
            ? `, ~${forecast.estimatedDaysRemaining}d left`
            : '';
        return `${p.name} (${p.quantity} ${p.unit}${daysPart})`;
      })
      .join(', ');
    const urgentImminent =
      metrics.outOfStockCount > 0 ||
      metrics.stockForecasts.some(
        (f) => f.estimatedDaysRemaining !== null && f.estimatedDaysRemaining <= 3,
      );
    const priority: AlertPriorityLevel = urgentImminent ? 'high' : 'medium';

    notifications.push({
      id: `${prefix}_low_stock`,
      category: 'low_stock',
      severity: priorityToSeverity(priority),
      priority,
      reportPeriod: metrics.reportPeriod,
      title: isSw ? 'Stoo yako inakaribia kuisha.' : 'Your stock is running low.',
      message: isSw
        ? `Bidhaa ${metrics.lowStockProducts.length} ziko chini ya kiwango (${metrics.outOfStockCount} zimeisha): ${firstNames}.`
        : `${metrics.lowStockProducts.length} product(s) need restocking (${metrics.outOfStockCount} out of stock): ${firstNames}.`,
      route: '/inventory',
    });
  }

  // Smart stock forecasting alert for approaching runouts or unusually slow-moving stock not already covered by lowStock
  const forecastHighlights = metrics.stockForecasts.filter(
    (f) =>
      f.status === 'running_out_soon' ||
      f.status === 'approaching_low' ||
      f.status === 'slow_moving',
  );
  if (categories.lowStock && forecastHighlights.length > 0) {
    const runningSoon = forecastHighlights.filter((f) => f.status === 'running_out_soon');
    const approaching = forecastHighlights.filter((f) => f.status === 'approaching_low');
    const slow = forecastHighlights.filter((f) => f.status === 'slow_moving');
    const priority: AlertPriorityLevel = runningSoon.length > 0 ? 'high' : 'medium';

    const partsEn: string[] = [];
    const partsSw: string[] = [];
    if (runningSoon.length > 0) {
      const sample = runningSoon
        .slice(0, 2)
        .map((f) => `${f.name} (~${f.estimatedDaysRemaining}d)`)
        .join(', ');
      partsEn.push(`${runningSoon.length} likely to run out soon (${sample})`);
      partsSw.push(`bidhaa ${runningSoon.length} zinakaribia kuisha haraka (${sample})`);
    }
    if (approaching.length > 0) {
      partsEn.push(`${approaching.length} approaching low stock`);
      partsSw.push(`bidhaa ${approaching.length} zinakaribia kiwango cha chini`);
    }
    if (slow.length > 0) {
      partsEn.push(`${slow.length} unusually slow-moving`);
      partsSw.push(`bidhaa ${slow.length} zina mauzo taratibu`);
    }

    notifications.push({
      id: `${prefix}_stock_forecast`,
      category: 'stock_forecast',
      severity: priorityToSeverity(priority),
      priority,
      reportPeriod: metrics.reportPeriod,
      title: isSw
        ? 'Utabiri Mahiri wa Stoo na Mwenendo wa Bidhaa.'
        : 'Smart stock forecast & demand alert.',
      message: isSw
        ? `Uchambuzi wa mahitaji: ${partsSw.join('; ')}.`
        : `Demand analysis: ${partsEn.join('; ')}.`,
      route: '/inventory',
    });
  }

  if (categories.expenseAlerts && metrics.expenseChangePct >= 20 && metrics.totalDailyExpenses > 0) {
    const priority: AlertPriorityLevel = metrics.expenseChangePct >= 50 ? 'high' : 'medium';
    notifications.push({
      id: `${prefix}_expense_alert`,
      category: 'expense_alert',
      severity: priorityToSeverity(priority),
      priority,
      reportPeriod: metrics.reportPeriod,
      title: isSw ? 'Matumizi ya biashara yameongezeka.' : 'Your business expenses have increased.',
      message: isSw
        ? `Matumizi ya leo (${expStr}) yamezidi wastani wako wa hivi karibuni kwa ${metrics.expenseChangePct}%.`
        : `Today's expenses (${expStr}) are ${metrics.expenseChangePct}% higher than your recent daily average (${formatMoneySimple(metrics.baselineDailyExpenseAvg, cur)}).`,
      route: '/expenses',
    });
  }

  if (categories.payments && (metrics.unpaidSalesCount > 0 || metrics.unpaidPurchasesCount > 0)) {
    const debtStr = formatMoneySimple(metrics.outstandingDebts, cur);
    const { overdueCount, dueTodayCount, approachingCount, alerts } = metrics.debtSummary;
    const hasUrgentDebt = overdueCount > 0 || dueTodayCount > 0;
    const priority: AlertPriorityLevel = hasUrgentDebt
      ? 'high'
      : approachingCount > 0 || metrics.outstandingDebts > 0
        ? 'medium'
        : 'low';

    const topDebtCustomers = alerts
      .slice(0, 2)
      .map((d) => `${d.customerName} (${formatMoneySimple(d.amountDue, cur)})`)
      .join(', ');

    const breakdownPartsEn: string[] = [];
    const breakdownPartsSw: string[] = [];
    if (overdueCount > 0) {
      breakdownPartsEn.push(`${overdueCount} overdue`);
      breakdownPartsSw.push(`${overdueCount} zimechelewa`);
    }
    if (dueTodayCount > 0) {
      breakdownPartsEn.push(`${dueTodayCount} due today`);
      breakdownPartsSw.push(`${dueTodayCount} zinadaiwa leo`);
    }
    if (approachingCount > 0) {
      breakdownPartsEn.push(`${approachingCount} due soon`);
      breakdownPartsSw.push(`${approachingCount} zinakaribia`);
    }

    const breakdownEn = breakdownPartsEn.length > 0 ? ` (${breakdownPartsEn.join(', ')})` : '';
    const breakdownSw = breakdownPartsSw.length > 0 ? ` (${breakdownPartsSw.join(', ')})` : '';

    notifications.push({
      id: `${prefix}_payment_alert`,
      category: 'payment_alert',
      severity: priorityToSeverity(priority),
      priority,
      reportPeriod: metrics.reportPeriod,
      title: hasUrgentDebt
        ? isSw
          ? 'Tahadhari ya Haraka: Madeni Yaliyochelewa au Yanayodaiwa Leo.'
          : 'Urgent Debt Alert: Overdue & Due Today Balances.'
        : isSw
          ? 'Malipo na madeni yanayohitaji ufuatiliaji.'
          : 'Pending payments & invoices update.',
      message: isSw
        ? `Ankara ${metrics.unpaidSalesCount} zinadaiwa jumla ya ${debtStr}${breakdownSw}${topDebtCustomers ? `: ${topDebtCustomers}` : ''}.${metrics.unpaidPurchasesCount > 0 ? ` Oda ${metrics.unpaidPurchasesCount} za wasambazaji hazijalipwa.` : ''}`
        : `${metrics.unpaidSalesCount} customer invoice(s) totaling ${debtStr}${breakdownEn}${topDebtCustomers ? `: ${topDebtCustomers}` : ''}.${metrics.unpaidPurchasesCount > 0 ? ` ${metrics.unpaidPurchasesCount} unpaid supplier order(s).` : ''}`,
      route: '/reports?section=debts',
    });
  }

  return notifications;
}
