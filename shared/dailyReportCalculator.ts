export interface CalcProductInput {
  id: string;
  sku: string;
  name: string;
  unit: string;
  quantity: number;
  minStockLevel: number;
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
  items: CalcSaleItemInput[];
  totalAmount: number;
  totalCost: number;
  balanceDue: number;
  saleDate: string;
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

export interface ComputedDailyReportMetrics {
  businessId: string;
  businessName: string;
  ownerId: string;
  reportDate: string;
  timezone: string;
  currency: string;
  totalDailySales: number;
  salesCount: number;
  otherDailyIncome: number;
  dailyCogs: number;
  totalDailyExpenses: number;
  expensesCount: number;
  dailyProfitOrLoss: number;
  productsSold: ComputedProductSold[];
  lowStockProducts: ComputedLowStock[];
  totalRemainingStockUnits: number;
  activeProductCount: number;
  outOfStockCount: number;
  baselineDailyExpenseAvg: number;
  expenseChangePct: number;
  outstandingDebts: number;
  unpaidSalesCount: number;
  unpaidPurchasesCount: number;
  importantChanges: string[];
  expenseCategoriesToday: Array<{ category: string; amount: number }>;
}

export interface GeneratedNotificationCandidate {
  id: string;
  category: 'daily_summary' | 'sales_report' | 'low_stock' | 'expense_alert' | 'payment_alert';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  route: string;
}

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
  timezone = 'UTC',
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
      timeZone: timezone || 'UTC',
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
 * Returns false if already sent today (`lastSentDate === todayIso`) or preferred time hasn't arrived yet.
 */
export function isScheduleDue(
  preferredTime: string,
  timezone = 'UTC',
  lastSentDate?: string,
  now: Date = new Date(),
): boolean {
  const { isoDate, hour, minute } = getBusinessDateAndTime(timezone, now);
  if (lastSentDate && lastSentDate.slice(0, 10) >= isoDate) {
    return false;
  }
  const cleanTime = isValidPreferredTime(preferredTime) ? preferredTime.trim() : '08:00';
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
  const incomes = input.incomes || [];
  const purchases = input.purchases || [];
  const shipments = input.shipments || [];
  const crops = input.crops || [];

  const dailySales = input.sales.filter((s) => (s.saleDate || '').slice(0, 10) === targetDate);
  const dailyExpenses = input.expenses.filter((e) => (e.expenseDate || '').slice(0, 10) === targetDate);
  const dailyIncomes = incomes.filter((i) => (i.incomeDate || '').slice(0, 10) === targetDate);

  const totalDailySales = round2(dailySales.reduce((acc, s) => acc + Number(s.totalAmount || 0), 0));
  const otherDailyIncome = round2(dailyIncomes.reduce((acc, i) => acc + Number(i.amount || 0), 0));
  const dailyCogs = round2(dailySales.reduce((acc, s) => acc + Number(s.totalCost || 0), 0));
  const totalDailyExpenses = round2(dailyExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0));
  const dailyProfitOrLoss = round2(totalDailySales + otherDailyIncome - dailyCogs - totalDailyExpenses);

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

  // Baseline daily expense average from the 14 days prior to targetDate (excluding days with 0 data only if at least 1 day recorded)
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

  const unpaidSales = input.sales.filter((s) => Number(s.balanceDue || 0) > 0);
  const outstandingDebts = round2(
    unpaidSales.reduce((acc, s) => acc + Number(s.balanceDue || 0), 0),
  );
  const unpaidPurchases = purchases.filter((p) => p.paymentStatus === 'unpaid');

  const importantChanges: string[] = [];
  if (outOfStockCount > 0) {
    importantChanges.push(`${outOfStockCount} product(s) are completely out of stock.`);
  }
  if (lowStockProducts.length > outOfStockCount) {
    importantChanges.push(
      `${lowStockProducts.length - outOfStockCount} additional product(s) are at or below minimum stock levels.`,
    );
  }
  if (baselineDailyExpenseAvg > 0 && expenseChangePct >= 20) {
    importantChanges.push(
      `Daily expenses increased by ${expenseChangePct}% compared to your recent daily average (${formatMoneySimple(baselineDailyExpenseAvg, input.currency)}).`,
    );
  }
  if (dailySales.length > 0) {
    importantChanges.push(
      `${dailySales.length} sale transaction(s) recorded today totaling ${formatMoneySimple(totalDailySales, input.currency)}.`,
    );
  }
  if (unpaidSales.length > 0) {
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
    timezone: input.timezone || 'UTC',
    currency: input.currency || 'USD',
    totalDailySales,
    salesCount: dailySales.length,
    otherDailyIncome,
    dailyCogs,
    totalDailyExpenses,
    expensesCount: dailyExpenses.length,
    dailyProfitOrLoss,
    productsSold,
    lowStockProducts,
    totalRemainingStockUnits,
    activeProductCount: activeProducts.length,
    outOfStockCount,
    baselineDailyExpenseAvg,
    expenseChangePct,
    outstandingDebts,
    unpaidSalesCount: unpaidSales.length,
    unpaidPurchasesCount: unpaidPurchases.length,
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
  const isSw = language === 'sw';
  const isStarterStage = metrics.salesCount === 0 && metrics.expensesCount === 0;

  if (isSw) {
    return {
      headline: isStarterStage
        ? `Biashara yako iko mwanzoni · ${metrics.businessName} (${metrics.reportDate})`
        : `Ripoti ya Kila Siku · ${metrics.businessName} (${metrics.reportDate})`,
      dailyInsight: isStarterStage
        ? `Biashara yako iko mwanzoni — hakuna mauzo wala matumizi yaliyorekodiwa leo (${metrics.reportDate}). Kuna bidhaa ${metrics.activeProductCount} na jumla ya vipande ${metrics.totalRemainingStockUnits} stoo. Hivi ndivyo vya kufanya: sajili bidhaa zako kuu, weka bei za kuuza, na rekodi mauzo yako ya kwanza.`
        : `Mauzo ya leo ni ${salesStr} (${metrics.salesCount} ankara), matumizi ${expStr}, na matokeo halisi ya leo ni ${profitStr}.`,
      salesAnalysis:
        metrics.productsSold.length > 0
          ? `Bidhaa ${metrics.productsSold.length} ziliuzwa leo. Kinara wa mauzo: ${metrics.productsSold[0].name} (${metrics.productsSold[0].unitsSold} ${metrics.productsSold[0].unit}).`
          : `Hakuna mauzo bado kwa tarehe ${metrics.reportDate}. Anza kwa kurekodi ankara au risiti ya kwanza ya mteja ili kupima mwenendo wa mapato.`,
      expenseAnalysis:
        metrics.expenseChangePct >= 20
          ? `Matumizi ya leo (${expStr}) yamepanda kwa ${metrics.expenseChangePct}% ukilinganisha na wastani wa hivi karibuni.`
          : metrics.expensesCount === 0
            ? `Matumizi ya leo ni ${expStr}. Rekodi gharama za uendeshaji (kama usafiri, pango, au umeme) ili kufuatilia faida halisi.`
            : `Matumizi ya leo ni ${expStr} (${metrics.expensesCount} rekodi).`,
      stockRecommendations:
        metrics.lowStockProducts.length > 0
          ? metrics.lowStockProducts
              .slice(0, 4)
              .map(
                (p) =>
                  `Agiza tena ${p.name} (SKU ${p.sku}): imebaki ${p.quantity} ${p.unit} dhidi ya kiwango cha chini ${p.minStockLevel}.`,
              )
          : metrics.activeProductCount === 0
            ? ['Ongeza bidhaa za mwanzo kwenye Stoo ili uweze kufuatilia idadi zilizobaki na tahadhari za kuisha.']
            : ['Stoo zote zinazotumika ziko juu ya kiwango cha chini kilichowekwa.'],
      suggestions: isStarterStage
        ? [
            metrics.activeProductCount === 0
              ? 'Sajili bidhaa zako na bei za ununuzi/uuzaji kwenye moduli ya Stoo.'
              : `Una bidhaa ${metrics.activeProductCount} tayari stoo — rekodi mauzo yako ya kwanza kwenye Mauzo.`,
            'Rekodi matumizi ya kila siku na fuatilia muhtasari wa AI ili kuona mwenendo wa faida mapema.',
          ]
        : [
            metrics.unpaidSalesCount > 0
              ? `Fuatilia ankara ${metrics.unpaidSalesCount} zenye salio la ${formatMoneySimple(metrics.outstandingDebts, cur)}.`
              : 'Hakuna madeni ya wateja yanayohitaji ufuatiliaji wa haraka.',
            metrics.lowStockProducts.length > 0
              ? `Weka oda za manunuzi kwa bidhaa ${metrics.lowStockProducts.length} zenye stoo ndogo kabla hazijaisha.`
              : 'Endelea kufuatilia mauzo na matumizi kila siku kwa usahihi.',
          ],
    };
  }

  return {
    headline: isStarterStage
      ? `Getting Started · ${metrics.businessName} (${metrics.reportDate})`
      : `Daily Business Report · ${metrics.businessName} (${metrics.reportDate})`,
    dailyInsight: isStarterStage
      ? `No sales or expenses have been logged yet for ${metrics.reportDate}. Your workspace is at the starting stage with ${metrics.totalRemainingStockUnits} stock units across ${metrics.activeProductCount} product(s). Start by adding products, recording your first sale, and logging operating expenses.`
      : `Today's sales reached ${salesStr} across ${metrics.salesCount} invoice(s), operating expenses totaled ${expStr}, resulting in a daily net ${metrics.dailyProfitOrLoss >= 0 ? 'profit' : 'loss'} of ${profitStr}.`,
    salesAnalysis:
      metrics.productsSold.length > 0
        ? `${metrics.productsSold.length} distinct product(s) moved today, led by ${metrics.productsSold[0].name} (${metrics.productsSold[0].unitsSold} ${metrics.productsSold[0].unit}, ${formatMoneySimple(metrics.productsSold[0].revenue, cur)}).`
        : `Zero product sales have been recorded so far on ${metrics.reportDate}. Record your first customer sale to begin tracking revenue velocity.`,
    expenseAnalysis:
      metrics.expenseChangePct >= 20
        ? `Today's expenses (${expStr}) increased by ${metrics.expenseChangePct}% above your recent daily average of ${formatMoneySimple(metrics.baselineDailyExpenseAvg, cur)}.`
        : metrics.expensesCount === 0
          ? `Logged operating expenses for ${metrics.reportDate} total ${expStr}. Log transport, supplies, or rent costs as they occur to keep margins accurate.`
          : `Logged operating expenses for ${metrics.reportDate} total ${expStr} across ${metrics.expensesCount} entry/entries.`,
    stockRecommendations:
      metrics.lowStockProducts.length > 0
        ? metrics.lowStockProducts
            .slice(0, 4)
            .map(
              (p) =>
                `Restock ${p.name} (SKU ${p.sku}): ${p.quantity} ${p.unit} left vs minimum threshold ${p.minStockLevel} ${p.unit}.`,
            )
        : metrics.activeProductCount === 0
          ? ['Add your starter inventory items and minimum stock thresholds to unlock automatic reorder alerts.']
          : [`All ${metrics.activeProductCount} active products are above minimum stock levels.`],
    suggestions: isStarterStage
      ? [
          metrics.activeProductCount === 0
            ? 'Add your core products with cost and selling prices in Inventory.'
            : `You have ${metrics.activeProductCount} active product(s) ready — create your first invoice in Sales.`,
          'Log daily operating costs in Expenses so cash flow and net profit update automatically.',
        ]
      : [
          metrics.unpaidSalesCount > 0
            ? `Follow up on ${metrics.unpaidSalesCount} unpaid customer invoice(s) totaling ${formatMoneySimple(metrics.outstandingDebts, cur)}.`
            : 'All customer invoices are currently settled.',
          metrics.lowStockProducts.length > 0
            ? `Create supplier purchase orders for ${metrics.lowStockProducts.length} low-stock SKU(s) to prevent lost sales.`
            : 'Log daily sales and expenses before close of business to keep tomorrow’s AI forecast accurate.',
        ],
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
            action: 'Kagua ripoti yako ya kila siku jioni baada ya kurekodi miamala ya leo.',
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
          action: 'Review your end-of-day totals after entering today’s first transactions.',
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

    notifications.push({
      id: `${prefix}_daily_summary`,
      category: 'daily_summary',
      severity: metrics.dailyProfitOrLoss < 0 ? 'warning' : 'info',
      title: isSw ? greetingSw : greetingEn,
      message: isSw
        ? `${metrics.businessName}: Mauzo ${salesStr}, Matumizi ${expStr}, Faida/Hasara ${profitStr}. Stoo iliyobaki: vipande ${metrics.totalRemainingStockUnits}.`
        : `${metrics.businessName}: Sales ${salesStr}, Expenses ${expStr}, Net Profit/Loss ${profitStr}. Remaining stock: ${metrics.totalRemainingStockUnits} units.`,
      route: `/notifications?report=${reportId}`,
    });
  }

  if (categories.salesReports) {
    const topItem = metrics.productsSold[0];
    notifications.push({
      id: `${prefix}_sales_report`,
      category: 'sales_report',
      severity: 'info',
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
      .map((p) => `${p.name} (${p.quantity} ${p.unit})`)
      .join(', ');
    notifications.push({
      id: `${prefix}_low_stock`,
      category: 'low_stock',
      severity: metrics.outOfStockCount > 0 ? 'critical' : 'warning',
      title: isSw ? 'Stoo yako inakaribia kuisha.' : 'Your stock is running low.',
      message: isSw
        ? `Bidhaa ${metrics.lowStockProducts.length} ziko chini ya kiwango (${metrics.outOfStockCount} zimeisha): ${firstNames}.`
        : `${metrics.lowStockProducts.length} product(s) need restocking (${metrics.outOfStockCount} out of stock): ${firstNames}.`,
      route: '/inventory',
    });
  }

  if (categories.expenseAlerts && metrics.expenseChangePct >= 20 && metrics.totalDailyExpenses > 0) {
    notifications.push({
      id: `${prefix}_expense_alert`,
      category: 'expense_alert',
      severity: 'warning',
      title: isSw ? 'Matumizi ya biashara yameongezeka.' : 'Your business expenses have increased.',
      message: isSw
        ? `Matumizi ya leo (${expStr}) yamezidi wastani wako wa hivi karibuni kwa ${metrics.expenseChangePct}%.`
        : `Today's expenses (${expStr}) are ${metrics.expenseChangePct}% higher than your recent daily average (${formatMoneySimple(metrics.baselineDailyExpenseAvg, cur)}).`,
      route: '/expenses',
    });
  }

  if (categories.payments && (metrics.unpaidSalesCount > 0 || metrics.unpaidPurchasesCount > 0)) {
    const debtStr = formatMoneySimple(metrics.outstandingDebts, cur);
    notifications.push({
      id: `${prefix}_payment_alert`,
      category: 'payment_alert',
      severity: metrics.outstandingDebts > 0 ? 'warning' : 'info',
      title: isSw ? 'Malipo na madeni yanayohitaji ufuatiliaji.' : 'Pending payments & invoices update.',
      message: isSw
        ? `Ankara ${metrics.unpaidSalesCount} zinadaiwa (${debtStr}) na oda ${metrics.unpaidPurchasesCount} za wasambazaji hazijalipwa.`
        : `${metrics.unpaidSalesCount} customer invoice(s) due (${debtStr}) and ${metrics.unpaidPurchasesCount} unpaid supplier order(s).`,
      route: '/reports?section=debts',
    });
  }

  return notifications;
}
