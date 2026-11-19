import type {
  Expense,
  FinancialTransactionRecord,
  Product,
  Sale,
  SecurityAlertRecord,
  StockMovementRecord,
} from '../src/types/domain.js';

export interface InventoryIntelligenceItem {
  productId: string;
  name: string;
  sku: string;
  currentStock: number;
  minStock: number;
  unitsSoldPeriod: number;
  avgDailySales: number;
  velocity: 'fast' | 'steady' | 'slow';
  estimatedDaysToStockout: number | null;
  recommendedRestockQty: number;
  status: 'critical' | 'reorder' | 'healthy' | 'overstock';
}

export interface SalesForecastSummary {
  historicalDays: number;
  actualTotalSales: number;
  actualDailyAverage: number;
  estimatedNext30DaysLow: number;
  estimatedNext30DaysMid: number;
  estimatedNext30DaysHigh: number;
  trendDirection: 'up' | 'down' | 'stable' | 'insufficient_data';
  confidenceLevel: 'high' | 'moderate' | 'low';
  uncertaintyNoteEn: string;
  uncertaintyNoteSw: string;
}

export interface AdvisorRecommendation {
  id: string;
  category: 'profitability' | 'expenses' | 'inventory' | 'security';
  priority: 'high' | 'medium' | 'low';
  titleEn: string;
  titleSw: string;
  rationaleEn: string;
  rationaleSw: string;
  actionEn: string;
  actionSw: string;
  requiresHumanApproval: boolean;
}

export interface BusinessIntelligenceReport {
  inventory: {
    fastMoving: InventoryIntelligenceItem[];
    slowMoving: InventoryIntelligenceItem[];
    restockQueue: InventoryIntelligenceItem[];
    unusualStockMovementsCount: number;
  };
  forecast: SalesForecastSummary;
  advisor: AdvisorRecommendation[];
  fraudSummary: {
    openAlerts: number;
    stockDiscrepancies: number;
    suspiciousTransactions: number;
    recentFindings: Array<{
      id: string;
      title: string;
      severity: string;
      explanation: string;
    }>;
  };
}

export function computeBusinessIntelligence(params: {
  products: Product[];
  sales: Sale[];
  expenses: Expense[];
  stockMovements?: StockMovementRecord[];
  financialTransactions?: FinancialTransactionRecord[];
  securityAlerts?: SecurityAlertRecord[];
  lookbackDays?: number;
}): BusinessIntelligenceReport {
  const lookbackDays = Math.max(7, params.lookbackDays || 30);
  const { products, sales, expenses } = params;
  const stockMovements = params.stockMovements || [];
  const securityAlerts = params.securityAlerts || [];

  // 1. Smart Inventory Intelligence
  const unitsSoldByProduct = new Map<string, number>();
  for (const sale of sales) {
    for (const item of sale.items || []) {
      const prev = unitsSoldByProduct.get(item.productId) || 0;
      unitsSoldByProduct.set(item.productId, prev + Number(item.quantity || 0));
    }
  }

  const inventoryItems: InventoryIntelligenceItem[] = products.map((p) => {
    const sold = unitsSoldByProduct.get(p.id) || 0;
    const avgDailySales = Number((sold / lookbackDays).toFixed(2));
    const estimatedDaysToStockout =
      avgDailySales > 0 ? Math.max(0, Math.round(p.quantity / avgDailySales)) : null;

    let velocity: 'fast' | 'steady' | 'slow' = 'slow';
    if (sold >= 10 || avgDailySales >= 0.5) velocity = 'fast';
    else if (sold > 0) velocity = 'steady';

    const minStock = Number(p.minStockLevel ?? 5);
    const targetStock = Math.max(minStock * 2, Math.ceil(avgDailySales * 21));
    const recommendedRestockQty =
      p.quantity <= minStock || (estimatedDaysToStockout !== null && estimatedDaysToStockout <= 14)
        ? Math.max(0, targetStock - p.quantity)
        : 0;

    let status: 'critical' | 'reorder' | 'healthy' | 'overstock' = 'healthy';
    if (p.quantity <= 0 || (estimatedDaysToStockout !== null && estimatedDaysToStockout <= 5)) {
      status = 'critical';
    } else if (recommendedRestockQty > 0) {
      status = 'reorder';
    } else if (velocity === 'slow' && p.quantity > Math.max(20, minStock * 4)) {
      status = 'overstock';
    }

    return {
      productId: p.id,
      name: p.name,
      sku: p.sku,
      currentStock: p.quantity,
      minStock,
      unitsSoldPeriod: sold,
      avgDailySales,
      velocity,
      estimatedDaysToStockout,
      recommendedRestockQty,
      status,
    };
  });

  const fastMoving = [...inventoryItems]
    .filter((i) => i.unitsSoldPeriod > 0)
    .sort((a, b) => b.unitsSoldPeriod - a.unitsSoldPeriod)
    .slice(0, 6);

  const slowMoving = [...inventoryItems]
    .filter((i) => i.velocity === 'slow')
    .sort((a, b) => b.currentStock - a.currentStock)
    .slice(0, 6);

  const restockQueue = [...inventoryItems]
    .filter((i) => i.recommendedRestockQty > 0 || i.status === 'critical')
    .sort((a, b) => (a.estimatedDaysToStockout ?? 999) - (b.estimatedDaysToStockout ?? 999));

  const unusualStockMovementsCount = stockMovements.filter(
    (m) => m.quantityChange <= -10 && m.movementType === 'adjustment',
  ).length;

  // 2. Business Forecasting (Actuals vs AI Estimate with explicit uncertainty)
  const actualTotalSales = sales.reduce((sum, s) => sum + Number(s.totalAmount || 0), 0);
  const actualDailyAverage = lookbackDays > 0 ? actualTotalSales / lookbackDays : 0;

  let trendDirection: 'up' | 'down' | 'stable' | 'insufficient_data' = 'insufficient_data';
  let confidenceLevel: 'high' | 'moderate' | 'low' = 'low';
  let spreadPct = 0.25;

  if (sales.length >= 6) {
    const sortedSales = [...sales].sort((a, b) => (a.saleDate || '').localeCompare(b.saleDate || ''));
    const mid = Math.floor(sortedSales.length / 2);
    const firstHalf = sortedSales.slice(0, mid).reduce((s, x) => s + Number(x.totalAmount || 0), 0);
    const secondHalf = sortedSales.slice(mid).reduce((s, x) => s + Number(x.totalAmount || 0), 0);

    if (secondHalf > firstHalf * 1.08) trendDirection = 'up';
    else if (secondHalf < firstHalf * 0.92) trendDirection = 'down';
    else trendDirection = 'stable';

    confidenceLevel = sales.length >= 20 ? 'high' : 'moderate';
    spreadPct = sales.length >= 20 ? 0.12 : 0.18;
  } else if (sales.length > 0) {
    trendDirection = 'stable';
    confidenceLevel = 'low';
    spreadPct = 0.28;
  }

  const trendMultiplier =
    trendDirection === 'up' ? 1.06 : trendDirection === 'down' ? 0.94 : 1.0;
  const estimatedNext30DaysMid = Math.round(actualDailyAverage * 30 * trendMultiplier);
  const estimatedNext30DaysLow = Math.max(0, Math.round(estimatedNext30DaysMid * (1 - spreadPct)));
  const estimatedNext30DaysHigh = Math.round(estimatedNext30DaysMid * (1 + spreadPct));

  const forecast: SalesForecastSummary = {
    historicalDays: lookbackDays,
    actualTotalSales,
    actualDailyAverage: Math.round(actualDailyAverage),
    estimatedNext30DaysLow,
    estimatedNext30DaysMid,
    estimatedNext30DaysHigh,
    trendDirection,
    confidenceLevel,
    uncertaintyNoteEn:
      sales.length === 0
        ? 'No historical sales recorded yet. Estimates remain at 0 until actual sales are logged.'
        : `AI Estimate based on ${sales.length} actual sale(s) over ${lookbackDays} days (±${Math.round(spreadPct * 100)}% uncertainty range). Forecasts are directional estimates, never guaranteed results.`,
    uncertaintyNoteSw:
      sales.length === 0
        ? 'Hakuna mauzo ya kihistoria yaliyorekodiwa bado. Makadirio yanabaki 0 hadi mauzo halisi yarekodiwe.'
        : `Makadirio ya AI kulingana na mauzo halisi ${sales.length} ndani ya siku ${lookbackDays} (wigo wa kutokuwa na uhakika ±${Math.round(spreadPct * 100)}%). Makadirio si matokeo ya uhakika.`,
  };

  // 3. AI Business Advisor Recommendations (grounded in real records)
  const advisor: AdvisorRecommendation[] = [];
  const totalExpenses = expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);

  if (sales.length === 0) {
    advisor.push({
      id: 'adv-starter',
      category: 'profitability',
      priority: 'high',
      titleEn: 'Start Recording Daily Sales & Expenses',
      titleSw: 'Anza Kurekodi Mauzo na Matumizi ya Kila Siku',
      rationaleEn: 'Your ledger currently has 0 recorded sales. Logging transactions unlocks accurate profit margins and restock timelines.',
      rationaleSw: 'Daftari lako halina mauzo yaliyorekodiwa bado. Kurekodi miamala kutawezesha uchambuzi sahihi wa faida na ratiba ya kuagiza stoo.',
      actionEn: 'Record your first sale and opening inventory quantities with human verification.',
      actionSw: 'Rekodi mauzo yako ya kwanza na idadi ya stoo ya awali kwa uthibitisho wako.',
      requiresHumanApproval: true,
    });
  }

  if (restockQueue.length > 0) {
    const topItem = restockQueue[0];
    advisor.push({
      id: 'adv-restock',
      category: 'inventory',
      priority: topItem.status === 'critical' ? 'high' : 'medium',
      titleEn: `Review Restock for ${restockQueue.length} Low-Stock Product(s)`,
      titleSw: `Kagua Uagizaji wa Bidhaa ${restockQueue.length} Zenye Stoo Ndogo`,
      rationaleEn: `${topItem.name} has ${topItem.currentStock} unit(s) left (min threshold: ${topItem.minStock}).`,
      rationaleSw: `${topItem.name} ina vitengo ${topItem.currentStock} vilivyobaki (kiwango cha chini: ${topItem.minStock}).`,
      actionEn: `Approve a restock order of ~${topItem.recommendedRestockQty || topItem.minStock} unit(s) in Inventory or Purchases.`,
      actionSw: `Idhinisha oda ya kuongeza takriban vitengo ${topItem.recommendedRestockQty || topItem.minStock} kwenye Stoo au Manunuzi.`,
      requiresHumanApproval: true,
    });
  }

  if (actualTotalSales > 0 && totalExpenses > actualTotalSales * 0.65) {
    const ratio = Math.round((totalExpenses / actualTotalSales) * 100);
    advisor.push({
      id: 'adv-expenses',
      category: 'expenses',
      priority: 'high',
      titleEn: 'Operating Expenses Exceed 65% of Sales',
      titleSw: 'Matumizi ya Uendeshaji Yamezidi 65% ya Mauzo',
      rationaleEn: `Recorded expenses represent ${ratio}% of recorded sales revenue in this period.`,
      rationaleSw: `Matumizi yaliyorekodiwa ni ${ratio}% ya mapato ya mauzo katika kipindi hiki.`,
      actionEn: 'Audit your top expense categories and pause non-essential outflows after manager review.',
      actionSw: 'Kagua aina kuu za matumizi na punguza matumizi yasiyo ya lazima baada ya idhini ya meneja.',
      requiresHumanApproval: true,
    });
  }

  const openAlerts = securityAlerts.filter((a) => a.status === 'open' || a.status === 'investigating');
  if (openAlerts.length > 0) {
    advisor.push({
      id: 'adv-security',
      category: 'security',
      priority: 'high',
      titleEn: `Review ${openAlerts.length} Open NEXORA GUARD Alert(s)`,
      titleSw: `Kagua Tahadhari ${openAlerts.length} za NEXORA GUARD Zilizo Wazi`,
      rationaleEn: 'Unresolved stock or transaction anomalies require authorized human review (alerts never accuse staff automatically).',
      rationaleSw: 'Kasoro za stoo au miamala zinahitaji ukaguzi wa msimamizi (tahadhari hazimtuhumu mfanyakazi moja kwa moja).',
      actionEn: 'Open NEXORA GUARD to verify physical counts and document resolution notes.',
      actionSw: 'Fungua NEXORA GUARD ili kuthibitisha hesabu halisi na kuandika maelezo ya utatuzi.',
      requiresHumanApproval: true,
    });
  }

  const stockDiscrepancies = openAlerts.filter((a) => a.category === 'stock_discrepancy').length;
  const suspiciousTransactions = openAlerts.filter(
    (a) =>
      a.category === 'duplicate_transaction' ||
      a.category === 'unusual_cancellation' ||
      a.category === 'price_change' ||
      a.category === 'failed_transactions',
  ).length;

  return {
    inventory: {
      fastMoving,
      slowMoving,
      restockQueue,
      unusualStockMovementsCount,
    },
    forecast,
    advisor,
    fraudSummary: {
      openAlerts: openAlerts.length,
      stockDiscrepancies,
      suspiciousTransactions,
      recentFindings: openAlerts.slice(0, 5).map((a) => ({
        id: a.id,
        title: a.title,
        severity: a.severity,
        explanation: a.explanation,
      })),
    },
  };
}
