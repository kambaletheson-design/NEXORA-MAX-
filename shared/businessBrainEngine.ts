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
} from '../src/types/domain.js';

export type CostReliabilityStatus = 'no_sales' | 'reliable' | 'partial' | 'missing';
export type BrainDataBasis = 'actual' | 'estimated' | 'incomplete';
export type BrainAlertSeverity = 'critical' | 'warning' | 'info';

export interface BrainPeriodMetrics {
  label: string;
  startDate: string;
  endDate: string;
  salesCount: number;
  salesRevenue: number;
  otherIncome: number;
  totalRevenue: number;
  cashCollected: number;
  expensesTotal: number;
  operatingExpensesTotal?: number;
  inventoryPurchaseTotal?: number;
  expensesCount: number;
  cogs: number | null;
  grossProfit: number | null;
  netProfit: number | null;
  profitMarginPct: number | null;
  salesWithCostCount: number;
  costCoveragePct: number;
  costReliability: CostReliabilityStatus;
  basis: BrainDataBasis;
}

export interface BrainUpcomingDebtItem {
  id: string;
  debtType: 'customer' | 'business';
  counterpartyName: string;
  remainingBalance: number;
  dueDate: string | null;
  daysUntilDue: number | null;
  urgency: 'overdue' | 'due_today' | 'due_soon' | 'upcoming' | 'no_due_date';
}

export interface BrainTopProductItem {
  productId: string;
  name: string;
  sku: string;
  unitsSold: number;
  revenue: number;
  currentStock: number | null;
  unit: string;
  hasCostData: boolean;
}

export interface BrainDailyTrendPoint {
  date: string;
  salesRevenue: number;
  expensesTotal: number;
  salesCount: number;
}

export interface BrainProactiveAlert {
  id: string;
  category:
    | 'low_stock'
    | 'debt_deadline'
    | 'sales_change'
    | 'expense_spike'
    | 'missing_records';
  severity: BrainAlertSeverity;
  title: string;
  detail: string;
  metricValue: string;
  route: string;
}

export interface BrainGrowthRecommendation {
  id: string;
  category: 'sales' | 'inventory' | 'debts' | 'expenses' | 'profitability' | 'data_quality';
  priority: 'high' | 'medium' | 'low';
  basis: BrainDataBasis;
  title: string;
  observation: string;
  supportingData: string;
  whyItMatters: string;
  suggestedAction: string;
  route: string;
}

export interface BusinessBrainSnapshot {
  businessId: string;
  businessName: string;
  currency: string;
  timezone: string;
  todayDate: string;
  generatedAt: string;
  dataSource: 'firestore_live' | 'firestore_partial' | 'client_snapshot';
  today: BrainPeriodMetrics;
  currentWeek: BrainPeriodMetrics;
  rolling7d: BrainPeriodMetrics;
  currentMonth: BrainPeriodMetrics;
  rolling30d: BrainPeriodMetrics;
  previousMonth: BrainPeriodMetrics;
  inventory: {
    activeProductsCount: number;
    totalUnitsInStock: number;
    lowStockCount: number;
    outOfStockCount: number;
    productsWithCostCount: number;
    productsMissingCostCount: number;
    stockRetailValue: number;
    stockCostValue: number | null;
    stockCostBasis: BrainDataBasis;
    lowStockItems: Array<{
      productId: string;
      name: string;
      sku: string;
      quantity: number;
      minStockLevel: number;
      unit: string;
    }>;
  };
  debts: {
    customerReceivablesTotal: number;
    customerOpenCount: number;
    customerOverdueCount: number;
    customerOverdueTotal: number;
    businessPayablesTotal: number;
    businessOpenCount: number;
    businessOverdueCount: number;
    businessOverdueTotal: number;
    creditSalesReceivablesTotal: number;
    upcomingDeadlines: BrainUpcomingDebtItem[];
    missingDueDateCount: number;
  };
  expenses: {
    topCategories30d: Array<{
      category: string;
      amount: number;
      percentage: number;
    }>;
    recent7dTotal: number;
    previous7dTotal: number;
    changePct: number | null;
  };
  salesTrend: {
    recent7dTotal: number;
    previous7dTotal: number;
    changePct: number | null;
    daily7d: BrainDailyTrendPoint[];
  };
  topProducts30d: BrainTopProductItem[];
  missingRecords: {
    productsMissingCostCount: number;
    customersMissingPhoneCount: number;
    debtsMissingDueDateCount: number;
    noProductsYet: boolean;
    noSalesYet: boolean;
    noExpensesYet: boolean;
  };
  proactiveAlerts: BrainProactiveAlert[];
  growthAdvisor: BrainGrowthRecommendation[];
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function formatAmount(amount: number, currency: string): string {
  const zeroDec = ['TZS', 'KES', 'UGX', 'RWF', 'JPY', 'KRW'].includes(currency.toUpperCase());
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'TZS',
      minimumFractionDigits: zeroDec ? 0 : 2,
      maximumFractionDigits: zeroDec ? 0 : 2,
    }).format(Number.isFinite(amount) ? amount : 0);
  } catch {
    return `${currency || ''} ${round2(amount).toLocaleString('en-US')}`.trim();
  }
}

function isIsoDateLike(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v.trim());
}

export function resolveDateInTimezone(date: Date, timezone: string): string {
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
    // Fallback to UTC
  }
  return date.toISOString().slice(0, 10);
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const dt = new Date(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate.slice(0, 10);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso.slice(0, 10)}T12:00:00Z`).getTime();
  const b = new Date(`${toIso.slice(0, 10)}T12:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function getMondayStartIso(isoDate: string): string {
  const dt = new Date(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate.slice(0, 10);
  const dow = dt.getUTCDay();
  const diff = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function getMonthBounds(isoDate: string): { start: string; end: string; prevStart: string; prevEnd: string } {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return { start: isoDate, end: isoDate, prevStart: isoDate, prevEnd: isoDate };
  }
  const start = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const end = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  const prevMonthDate = new Date(Date.UTC(year, month - 2, 1));
  const py = prevMonthDate.getUTCFullYear();
  const pm = prevMonthDate.getUTCMonth() + 1;
  const prevStart = `${String(py).padStart(4, '0')}-${String(pm).padStart(2, '0')}-01`;
  const prevLastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  const prevEnd = `${String(py).padStart(4, '0')}-${String(pm).padStart(2, '0')}-${String(prevLastDay).padStart(2, '0')}`;
  return { start, end, prevStart, prevEnd };
}

function resolveRecordDate(raw: unknown, createdAt: unknown, tz: string): string {
  if (isIsoDateLike(raw)) return raw.trim().slice(0, 10);
  if (typeof createdAt === 'string' && createdAt.trim()) {
    const parsed = new Date(createdAt);
    if (!Number.isNaN(parsed.getTime())) {
      return resolveDateInTimezone(parsed, tz);
    }
    if (isIsoDateLike(createdAt)) return createdAt.trim().slice(0, 10);
  }
  return '';
}

function evaluateSaleCost(sale: Sale, productById: Map<string, Product>): { hasReliableCost: boolean; costTotal: number } {
  const items = Array.isArray(sale.items) ? sale.items : [];
  if (items.length > 0) {
    let allItemsHaveCost = true;
    let sumCost = 0;
    for (const item of items) {
      const qty = Math.max(0, Number(item.quantity || 0));
      const directCost = Number(item.costPrice);
      const prodCost = Number(productById.get(item.productId || '')?.costPrice);
      if (Number.isFinite(directCost) && directCost > 0) {
        sumCost += qty * directCost;
      } else if (Number.isFinite(prodCost) && prodCost > 0) {
        sumCost += qty * prodCost;
      } else if (qty > 0) {
        allItemsHaveCost = false;
      }
    }
    if (allItemsHaveCost && sumCost > 0) {
      return { hasReliableCost: true, costTotal: round2(sumCost) };
    }
    const explicitTotalCost = Number(sale.totalCost);
    if (Number.isFinite(explicitTotalCost) && explicitTotalCost > 0) {
      return { hasReliableCost: true, costTotal: round2(explicitTotalCost) };
    }
    return { hasReliableCost: false, costTotal: round2(sumCost) };
  }
  const explicitTotalCost = Number(sale.totalCost);
  if (Number.isFinite(explicitTotalCost) && explicitTotalCost > 0) {
    return { hasReliableCost: true, costTotal: round2(explicitTotalCost) };
  }
  return { hasReliableCost: false, costTotal: 0 };
}

function computePeriodMetrics(params: {
  label: string;
  startDate: string;
  endDate: string;
  sales: Array<{ sale: Sale; date: string }>;
  expenses: Array<{ expense: Expense; date: string }>;
  incomes: Array<{ income: Income; date: string }>;
  productById: Map<string, Product>;
}): BrainPeriodMetrics {
  const { label, startDate, endDate, productById } = params;
  const pSales = params.sales.filter((x) => x.date >= startDate && x.date <= endDate);
  const pExpenses = params.expenses.filter((x) => x.date >= startDate && x.date <= endDate);
  const pIncomes = params.incomes.filter((x) => x.date >= startDate && x.date <= endDate);

  const salesRevenue = round2(pSales.reduce((a, x) => a + Math.max(0, Number(x.sale.totalAmount || 0)), 0));
  const otherIncome = round2(pIncomes.reduce((a, x) => a + Math.max(0, Number(x.income.amount || 0)), 0));
  const totalRevenue = round2(salesRevenue + otherIncome);
  const cashCollected = round2(
    pSales.reduce((a, x) => a + Math.max(0, Number(x.sale.amountPaid || 0)), 0) + otherIncome,
  );
  const expensesTotal = round2(pExpenses.reduce((a, x) => a + Math.max(0, Number(x.expense.amount || 0)), 0));
  const inventoryPurchaseTotal = round2(
    pExpenses
      .filter((x) => x.expense.category === 'inventory_purchase')
      .reduce((a, x) => a + Math.max(0, Number(x.expense.amount || 0)), 0),
  );
  const operatingExpensesTotal = round2(Math.max(0, expensesTotal - inventoryPurchaseTotal));

  let salesWithCostCount = 0;
  let knownCostSum = 0;
  for (const x of pSales) {
    const evalCost = evaluateSaleCost(x.sale, productById);
    if (evalCost.hasReliableCost) {
      salesWithCostCount += 1;
      knownCostSum += evalCost.costTotal;
    }
  }

  let costReliability: CostReliabilityStatus = 'no_sales';
  let basis: BrainDataBasis = 'actual';
  let costCoveragePct = 0;
  let cogs: number | null = 0;
  let grossProfit: number | null = 0;
  // Exclude inventory_purchase from P&L net profit because sold stock is already deducted via COGS.
  let netProfit: number | null = round2(otherIncome - operatingExpensesTotal);
  let profitMarginPct: number | null = totalRevenue > 0 ? round2((netProfit / totalRevenue) * 100) : null;

  if (pSales.length > 0) {
    costCoveragePct = round2((salesWithCostCount / pSales.length) * 100);
    if (salesWithCostCount === pSales.length) {
      costReliability = 'reliable';
      basis = 'actual';
      cogs = round2(knownCostSum);
      grossProfit = round2(salesRevenue - cogs);
      netProfit = round2(grossProfit + otherIncome - operatingExpensesTotal);
      profitMarginPct = totalRevenue > 0 ? round2((netProfit / totalRevenue) * 100) : null;
    } else if (salesWithCostCount > 0) {
      costReliability = 'partial';
      basis = 'estimated';
      cogs = round2(knownCostSum);
      grossProfit = round2(salesRevenue - cogs);
      netProfit = round2(grossProfit + otherIncome - operatingExpensesTotal);
      profitMarginPct = totalRevenue > 0 ? round2((netProfit / totalRevenue) * 100) : null;
    } else {
      costReliability = 'missing';
      basis = 'incomplete';
      cogs = null;
      grossProfit = null;
      netProfit = null;
      profitMarginPct = null;
    }
  }

  return {
    label,
    startDate,
    endDate,
    salesCount: pSales.length,
    salesRevenue,
    otherIncome,
    totalRevenue,
    cashCollected,
    expensesTotal,
    operatingExpensesTotal,
    inventoryPurchaseTotal,
    expensesCount: pExpenses.length,
    cogs,
    grossProfit,
    netProfit,
    profitMarginPct,
    salesWithCostCount,
    costCoveragePct,
    costReliability,
    basis,
  };
}

function localizedCopy(lang: SupportedLanguage) {
  if (lang === 'sw') {
    return {
      lowStockTitle: (n: number) => `Bidhaa ${n} ziko chini ya kiwango au zimeisha`,
      outOfStockDetail: (names: string) => `Zimeisha au ziko karibu kuisha: ${names}.`,
      debtOverdueTitle: (n: number) => `Madeni ${n} yamechelewa au yanaisha leo`,
      debtDueSoonTitle: (n: number) => `Madeni ${n} yanatakiwa kulipwa ndani ya siku 7`,
      salesUpTitle: (pct: number) => `Mauzo yameongezeka kwa ${pct}% (siku 7)`,
      salesDownTitle: (pct: number) => `Mauzo yameshuka kwa ${Math.abs(pct)}% (siku 7)`,
      expenseSpikeTitle: (pct: number) => `Matumizi yamepanda kwa ${pct}% (siku 7)`,
      missingCostTitle: (n: number) => `Bidhaa ${n} hazina bei ya kununulia (cost price)`,
      missingDueTitle: (n: number) => `Madeni ${n} hayana tarehe ya kulipwa`,
      missingPhoneTitle: (n: number) => `Wateja ${n} hawana namba ya simu`,
      noSalesTitle: 'Hakuna mauzo yaliyorekodiwa bado',
      noProductsTitle: 'Hakuna bidhaa zilizosajiliwa bado',
      advMissingCost: {
        title: 'Kamilisha bei ya gharama (cost price) ili kupata faida sahihi',
        observation: (missing: number, total: number) => `Bidhaa ${missing} kati ya ${total} hazina bei ya manunuzi iliyoaminika.`,
        why: 'Bila bei halisi ya gharama, AI haiwezi kuhesabu faida halisi ya biashara bila kutoa takwimu zisizo sahihi.',
        action: 'Fungua Stoo na weka bei halisi ya kununulia kwa kila bidhaa unayouza.',
      },
      advLowStock: {
        title: 'Agiza upya bidhaa zinazokaribia kuisha stoo',
        observation: (name: string, qty: number, min: number, unit: string) => `${name} ina ${qty} ${unit} pekee (kiwango cha chini: ${min}).`,
        why: 'Kuishiwa bidhaa zinazouzwa kunapoteza mauzo na kuwafanya wateja kuhamia kwa washindani.',
        action: 'Kagua orodha ya stoo ndogo na panga manunuzi mapya baada ya kuthibitisha.',
      },
      advCustomerDebt: {
        title: 'Fuatilia madeni ya wateja yaliyo wazi',
        observation: (amt: string, count: number, overdue: number) => `Wateja wanadaiwa ${amt} kwenye ankara ${count} (${overdue} zimechelewa).`,
        why: 'Kukusanya madeni kwa wakati kunaongeza mtiririko wa pesa na uwezo wa kuongeza stoo.',
        action: 'Tuma vikumbusho vya heshima kwa wateja waliochelewa kupitia NEXORA CONNECT au simu.',
      },
      advExpenseSpike: {
        title: 'Kagua ongezeko la matumizi ya wiki hii',
        observation: (pct: number, curr: string, prev: string) => `Matumizi ya siku 7 zilizopita (${curr}) yamepanda kwa ${pct}% kutoka ${prev}.`,
        why: 'Ongezeko la ghafla la matumizi linapunguza faida na pesa za uendeshaji.',
        action: 'Fungua Matumizi na kagua aina kubwa za gharama zilizoongezeka wiki hii.',
      },
      advSalesDrop: {
        title: 'Chunguza kushuka kwa mauzo ya wiki hii',
        observation: (pct: number, curr: string, prev: string) => `Mauzo ya siku 7 zilizopita (${curr}) yameshuka kwa ${Math.abs(pct)}% kutoka ${prev}.`,
        why: 'Kutambua sababu mapema kunasaidia kurejesha kasi ya mauzo kabla mwezi haujaisha.',
        action: 'Kagua bidhaa zinazouza zaidi, upatikanaji wa stoo, na fuatilia wateja wa kawaida.',
      },
      advTopSeller: {
        title: 'Linda upatikanaji wa bidhaa zinazoongoza kwa mauzo',
        observation: (name: string, units: number, unit: string, rev: string) => `${name} imeongoza katika siku 30 zilizopita kwa kuuzwa ${units} ${unit} (${rev}).`,
        why: 'Bidhaa zinazoongoza ndizo zinazoleta sehemu kubwa ya mapato yako ya kila mwezi.',
        action: 'Hakikisha bidhaa hii haikosi stoo na fikiria kuongeza wateja wa jumla.',
      },
      advFirstSteps: {
        title: 'Anza kuijenga historia ya biashara yako',
        observation: 'Bado hakuna miamala ya kutosha ya mauzo kuchambua mwenendo.',
        why: 'Kurekodi mauzo, gharama, na stoo halisi kunamwezesha Mshauri wa AI kutoa ushauri wa kina.',
        action: 'Sajili bidhaa zenye bei ya gharama na rekodi mauzo ya leo.',
      },
    };
  }
  if (lang === 'fr') {
    return {
      lowStockTitle: (n: number) => `${n} produit(s) en stock faible ou épuisé`,
      outOfStockDetail: (names: string) => `Produits concernés : ${names}.`,
      debtOverdueTitle: (n: number) => `${n} dette(s) en retard ou dues aujourd’hui`,
      debtDueSoonTitle: (n: number) => `${n} dette(s) à échéance sous 7 jours`,
      salesUpTitle: (pct: number) => `Ventes en hausse de ${pct}% (7 j)`,
      salesDownTitle: (pct: number) => `Ventes en baisse de ${Math.abs(pct)}% (7 j)`,
      expenseSpikeTitle: (pct: number) => `Dépenses en hausse de ${pct}% (7 j)`,
      missingCostTitle: (n: number) => `${n} produit(s) sans prix de revient`,
      missingDueTitle: (n: number) => `${n} dette(s) sans date d’échéance`,
      missingPhoneTitle: (n: number) => `${n} client(s) sans téléphone`,
      noSalesTitle: 'Aucune vente enregistrée',
      noProductsTitle: 'Aucun produit enregistré',
      advMissingCost: {
        title: 'Renseignez les prix de revient pour fiabiliser la marge',
        observation: (missing: number, total: number) => `${missing} produit(s) sur ${total} n’ont pas de prix d’achat fiable.`,
        why: 'Sans coût réel, l’IA ne calcule pas de bénéfice afin d’éviter des chiffres trompeurs.',
        action: 'Ouvrez Stock et saisissez le coût d’achat réel pour chaque produit.',
      },
      advLowStock: {
        title: 'Réapprovisionnez les produits critiques',
        observation: (name: string, qty: number, min: number, unit: string) => `${name} : ${qty} ${unit} restant(s) (seuil min : ${min}).`,
        why: 'Une rupture de stock fait perdre des ventes immédiates.',
        action: 'Validez une commande de réapprovisionnement depuis Stock ou Achats.',
      },
      advCustomerDebt: {
        title: 'Relancez les créances clients ouvertes',
        observation: (amt: string, count: number, overdue: number) => `Les clients doivent ${amt} sur ${count} dossier(s) (${overdue} en retard).`,
        why: 'Un encaissement rapide sécurise votre trésorerie.',
        action: 'Contactez en priorité les clients en retard via NEXORA CONNECT.',
      },
      advExpenseSpike: {
        title: 'Vérifiez la hausse des dépenses cette semaine',
        observation: (pct: number, curr: string, prev: string) => `Les dépenses des 7 derniers jours (${curr}) ont augmenté de ${pct}% vs ${prev}.`,
        why: 'Une hausse soudaine pèse sur votre trésorerie.',
        action: 'Ouvrez Dépenses pour auditer les postes qui ont augmenté.',
      },
      advSalesDrop: {
        title: 'Analysez le ralentissement des ventes',
        observation: (pct: number, curr: string, prev: string) => `Les ventes des 7 derniers jours (${curr}) reculent de ${Math.abs(pct)}% vs ${prev}.`,
        why: 'Réagir tôt permet de redresser le chiffre d’affaires mensuel.',
        action: 'Vérifiez vos meilleures ventes, vos stocks et relancez vos clients fidèles.',
      },
      advTopSeller: {
        title: 'Sécurisez vos meilleures ventes',
        observation: (name: string, units: number, unit: string, rev: string) => `${name} domine sur 30 jours avec ${units} ${unit} vendues (${rev}).`,
        why: 'Vos produits phares portent l’essentiel du revenu mensuel.',
        action: 'Maintenez un stock de sécurité sur cet article.',
      },
      advFirstSteps: {
        title: 'Construisez votre historique commercial',
        observation: 'Pas encore assez de ventes pour analyser les tendances.',
        why: 'Des données réelles permettent des recommandations fiables.',
        action: 'Ajoutez vos produits avec prix de revient et enregistrez vos ventes du jour.',
      },
    };
  }
  return {
    lowStockTitle: (n: number) => `${n} product(s) low or out of stock`,
    outOfStockDetail: (names: string) => `Priority items: ${names}.`,
    debtOverdueTitle: (n: number) => `${n} debt(s) overdue or due today`,
    debtDueSoonTitle: (n: number) => `${n} debt(s) due within 7 days`,
    salesUpTitle: (pct: number) => `Sales rose ${pct}% (last 7 days)`,
    salesDownTitle: (pct: number) => `Sales dropped ${Math.abs(pct)}% (last 7 days)`,
    expenseSpikeTitle: (pct: number) => `Expenses jumped ${pct}% (last 7 days)`,
    missingCostTitle: (n: number) => `${n} product(s) missing cost price`,
    missingDueTitle: (n: number) => `${n} open debt(s) missing a due date`,
    missingPhoneTitle: (n: number) => `${n} customer(s) missing phone number`,
    noSalesTitle: 'No sales recorded yet',
    noProductsTitle: 'No products added yet',
    advMissingCost: {
      title: 'Add reliable cost prices to unlock true P&L',
      observation: (missing: number, total: number) => `${missing} of ${total} active product(s) do not have a reliable purchase cost price.`,
      why: 'Without accurate cost data, profit cannot be calculated honestly — hiding true margins.',
      action: 'Open Inventory and enter each product’s real unit cost price.',
    },
    advLowStock: {
      title: 'Restock products running critically low',
      observation: (name: string, qty: number, min: number, unit: string) => `${name} has ${qty} ${unit} left (minimum level: ${min}).`,
      why: 'Stockouts on active items directly cause lost revenue and send buyers elsewhere.',
      action: 'Review low-stock items in Inventory and approve a replenishment order.',
    },
    advCustomerDebt: {
      title: 'Prioritize collecting open customer receivables',
      observation: (amt: string, count: number, overdue: number) => `Customers currently owe ${amt} across ${count} open record(s) (${overdue} overdue).`,
      why: 'Faster collections improve working capital so you can restock without borrowing.',
      action: 'Follow up with overdue customers first via NEXORA CONNECT or phone.',
    },
    advExpenseSpike: {
      title: 'Audit this week’s expense increase',
      observation: (pct: number, curr: string, prev: string) => `Operating expenses in the last 7 days (${curr}) rose ${pct}% vs prior 7 days (${prev}).`,
      why: 'Unchecked cost spikes quietly erode cash flow and operating sustainability.',
      action: 'Open Expenses and verify which categories drove the jump before approving new spend.',
    },
    advSalesDrop: {
      title: 'Investigate the 7-day sales decline',
      observation: (pct: number, curr: string, prev: string) => `Sales over the last 7 days (${curr}) dropped ${Math.abs(pct)}% compared to the prior 7 days (${prev}).`,
      why: 'Catching a slowdown early helps recover monthly revenue before closing.',
      action: 'Check top-seller stock levels, pricing, and re-engage repeat buyers.',
    },
    advTopSeller: {
      title: 'Protect availability of your top-selling product',
      observation: (name: string, units: number, unit: string, rev: string) => `${name} led the past 30 days with ${units} ${unit} sold (${rev} revenue).`,
      why: 'Your top SKU drives a disproportionate share of cash inflow and customer retention.',
      action: 'Keep extra buffer stock for this SKU and feature it in repeat-order follow-ups.',
    },
    advFirstSteps: {
      title: 'Build your live business record history',
      observation: 'There are not enough recorded sales yet to detect meaningful business trends.',
      why: 'Grounded insights and growth recommendations only come from verified sales, stock, and expense entries.',
      action: 'Add your products with real cost prices and log today’s sales.',
    },
  };
}

export function computeBusinessBrainSnapshot(params: {
  businessId: string;
  businessName: string;
  currency: string;
  timezone?: string;
  todayDate?: string;
  dataSource?: 'firestore_live' | 'firestore_partial' | 'client_snapshot';
  products: Product[];
  sales: Sale[];
  expenses: Expense[];
  incomes?: Income[];
  purchases?: Purchase[];
  debts?: DebtRecord[];
  customers?: Customer[];
  language?: string | null;
}): BusinessBrainSnapshot {
  const lang = normalizeSupportedLanguage(params.language || 'en', 'en');
  const copy = localizedCopy(lang);
  const timezone = params.timezone || 'Africa/Dar_es_Salaam';
  const currency = params.currency || 'TZS';
  const todayDate = isIsoDateLike(params.todayDate)
    ? params.todayDate.trim().slice(0, 10)
    : resolveDateInTimezone(new Date(), timezone);

  const activeProducts = (params.products || []).filter((p) => p && p.status !== 'archived');
  const productById = new Map<string, Product>(activeProducts.map((p) => [p.id, p]));

  const datedSales = (params.sales || [])
    .filter((s) => s && (!s.businessId || s.businessId === params.businessId))
    .map((sale) => ({ sale, date: resolveRecordDate(sale.saleDate, sale.createdAt, timezone) }))
    .filter((x) => Boolean(x.date));

  const datedExpenses = (params.expenses || [])
    .filter((e) => e && (!e.businessId || e.businessId === params.businessId))
    .map((expense) => ({ expense, date: resolveRecordDate(expense.expenseDate, expense.createdAt, timezone) }))
    .filter((x) => Boolean(x.date));

  const datedIncomes = (params.incomes || [])
    .filter((i) => i && (!i.businessId || i.businessId === params.businessId))
    .map((income) => ({ income, date: resolveRecordDate(income.incomeDate, income.createdAt, timezone) }))
    .filter((x) => Boolean(x.date));

  const weekStart = getMondayStartIso(todayDate);
  const weekEnd = addDaysIso(weekStart, 6);
  const rolling7Start = addDaysIso(todayDate, -6);
  const prev7Start = addDaysIso(todayDate, -13);
  const prev7End = addDaysIso(todayDate, -7);
  const rolling30Start = addDaysIso(todayDate, -29);
  const monthBounds = getMonthBounds(todayDate);

  const today = computePeriodMetrics({ label: 'today', startDate: todayDate, endDate: todayDate, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });
  const currentWeek = computePeriodMetrics({ label: 'current_week', startDate: weekStart, endDate: weekEnd, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });
  const rolling7d = computePeriodMetrics({ label: 'rolling_7d', startDate: rolling7Start, endDate: todayDate, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });
  const prev7d = computePeriodMetrics({ label: 'previous_7d', startDate: prev7Start, endDate: prev7End, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });
  const currentMonth = computePeriodMetrics({ label: 'current_month', startDate: monthBounds.start, endDate: monthBounds.end, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });
  const rolling30d = computePeriodMetrics({ label: 'rolling_30d', startDate: rolling30Start, endDate: todayDate, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });
  const previousMonth = computePeriodMetrics({ label: 'previous_month', startDate: monthBounds.prevStart, endDate: monthBounds.prevEnd, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });

  let totalUnitsInStock = 0;
  let productsWithCostCount = 0;
  let stockRetailValue = 0;
  let knownStockCostValue = 0;
  const lowStockAll = [];
  let outOfStockCount = 0;

  for (const p of activeProducts) {
    const qty = Math.max(0, Number(p.quantity || 0));
    const minLvl = Math.max(0, Number(p.minStockLevel || 0));
    const sellPrice = Math.max(0, Number(p.sellingPrice || 0));
    const costPrice = Number(p.costPrice);
    totalUnitsInStock += qty;
    stockRetailValue += qty * sellPrice;
    if (Number.isFinite(costPrice) && costPrice > 0) {
      productsWithCostCount += 1;
      knownStockCostValue += qty * costPrice;
    }
    if (qty <= 0) outOfStockCount += 1;
    if (qty <= minLvl) {
      lowStockAll.push({ productId: p.id, name: p.name, sku: p.sku || '', quantity: round2(qty), minStockLevel: round2(minLvl), unit: p.unit || 'pcs' });
    }
  }
  lowStockAll.sort((a, b) => a.quantity - b.quantity);
  const productsMissingCostCount = Math.max(0, activeProducts.length - productsWithCostCount);
  const stockCostBasis: BrainDataBasis =
    activeProducts.length === 0 ? 'actual' : productsWithCostCount === activeProducts.length ? 'actual' : productsWithCostCount > 0 ? 'estimated' : 'incomplete';

  const prodMap = new Map<string, BrainTopProductItem>();
  const sales30d = datedSales.filter((x) => x.date >= rolling30Start && x.date <= todayDate);
  for (const x of sales30d) {
    const items = Array.isArray(x.sale.items) ? x.sale.items : [];
    for (const item of items) {
      const pid = item.productId || item.productName || 'item';
      const prod = productById.get(item.productId || '');
      const hasCost =
        (Number.isFinite(Number(item.costPrice)) && Number(item.costPrice) > 0) ||
        (Number.isFinite(Number(prod?.costPrice)) && Number(prod?.costPrice) > 0);
      const prev = prodMap.get(pid);
      if (prev) {
        prev.unitsSold = round2(prev.unitsSold + Math.max(0, Number(item.quantity || 0)));
        prev.revenue = round2(prev.revenue + Math.max(0, Number(item.lineTotal || 0)));
        prev.hasCostData = prev.hasCostData && hasCost;
      } else {
        prodMap.set(pid, {
          productId: pid,
          name: item.productName || prod?.name || 'Item',
          sku: item.sku || prod?.sku || '',
          unitsSold: round2(Math.max(0, Number(item.quantity || 0))),
          revenue: round2(Math.max(0, Number(item.lineTotal || 0))),
          currentStock: prod ? round2(Math.max(0, Number(prod.quantity || 0))) : null,
          unit: item.unit || prod?.unit || 'pcs',
          hasCostData: hasCost,
        });
      }
    }
  }
  const topProducts30d = Array.from(prodMap.values()).sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold).slice(0, 8);

  const openDebts = (params.debts || []).filter(
    (d) => d && (!d.businessId || d.businessId === params.businessId) && d.status !== 'paid' && Number(d.remainingBalance || 0) > 0,
  );
  const openCustomerDebts = openDebts.filter((d) => d.debtType === 'customer');
  const openBusinessDebts = openDebts.filter((d) => d.debtType === 'business');

  const classifyDebt = (d: DebtRecord): BrainUpcomingDebtItem => {
    const cleanDue = isIsoDateLike(d.dueDate) ? d.dueDate.trim().slice(0, 10) : null;
    if (!cleanDue) {
      return { id: d.id, debtType: d.debtType === 'business' ? 'business' : 'customer', counterpartyName: d.counterpartyName || 'Unknown', remainingBalance: round2(Number(d.remainingBalance || 0)), dueDate: null, daysUntilDue: null, urgency: 'no_due_date' };
    }
    const daysUntilDue = diffDaysIso(todayDate, cleanDue);
    const urgency: BrainUpcomingDebtItem['urgency'] =
      daysUntilDue < 0 ? 'overdue' : daysUntilDue === 0 ? 'due_today' : daysUntilDue <= 7 ? 'due_soon' : 'upcoming';
    return { id: d.id, debtType: d.debtType === 'business' ? 'business' : 'customer', counterpartyName: d.counterpartyName || 'Unknown', remainingBalance: round2(Number(d.remainingBalance || 0)), dueDate: cleanDue, daysUntilDue, urgency };
  };

  const classifiedDebts = openDebts.map(classifyDebt);
  const customerOverdue = classifiedDebts.filter((d) => d.debtType === 'customer' && d.urgency === 'overdue');
  const businessOverdue = classifiedDebts.filter((d) => d.debtType === 'business' && d.urgency === 'overdue');
  const missingDueDateCount = classifiedDebts.filter((d) => d.urgency === 'no_due_date').length;
  const urgencyRank: Record<BrainUpcomingDebtItem['urgency'], number> = { overdue: 0, due_today: 1, due_soon: 2, upcoming: 3, no_due_date: 4 };
  const upcomingDeadlines = [...classifiedDebts]
    .sort((a, b) => {
      const rDiff = urgencyRank[a.urgency] - urgencyRank[b.urgency];
      if (rDiff !== 0) return rDiff;
      if (a.daysUntilDue !== null && b.daysUntilDue !== null) return a.daysUntilDue - b.daysUntilDue;
      return b.remainingBalance - a.remainingBalance;
    })
    .slice(0, 10);

  const creditSalesReceivablesTotal = round2(
    (params.sales || []).filter((s) => s && (!s.businessId || s.businessId === params.businessId)).reduce((a, s) => a + Math.max(0, Number(s.balanceDue || 0)), 0),
  );

  const exp30d = datedExpenses.filter((x) => x.date >= rolling30Start && x.date <= todayDate);
  const expCatMap = new Map<string, number>();
  for (const x of exp30d) {
    const cat = String(x.expense.category || 'other');
    expCatMap.set(cat, round2((expCatMap.get(cat) || 0) + Math.max(0, Number(x.expense.amount || 0))));
  }
  const topCategories30d = Array.from(expCatMap.entries())
    .map(([category, amount]) => ({ category, amount, percentage: rolling30d.expensesTotal > 0 ? round2((amount / rolling30d.expensesTotal) * 100) : 0 }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 6);

  const expChangePct = prev7d.expensesTotal > 0 ? round2(((rolling7d.expensesTotal - prev7d.expensesTotal) / prev7d.expensesTotal) * 100) : null;
  const salesChangePct = prev7d.salesRevenue > 0 ? round2(((rolling7d.salesRevenue - prev7d.salesRevenue) / prev7d.salesRevenue) * 100) : null;

  const daily7d: BrainDailyTrendPoint[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const date = addDaysIso(todayDate, offset);
    const daySales = datedSales.filter((x) => x.date === date);
    const dayExp = datedExpenses.filter((x) => x.date === date);
    daily7d.push({
      date,
      salesRevenue: round2(daySales.reduce((a, x) => a + Math.max(0, Number(x.sale.totalAmount || 0)), 0)),
      expensesTotal: round2(dayExp.reduce((a, x) => a + Math.max(0, Number(x.expense.amount || 0)), 0)),
      salesCount: daySales.length,
    });
  }

  const customers = (params.customers || []).filter((c) => c && (!c.businessId || c.businessId === params.businessId));
  const customersMissingPhoneCount = customers.filter((c) => !String(c.phone || '').trim()).length;
  const missingRecords = {
    productsMissingCostCount,
    customersMissingPhoneCount,
    debtsMissingDueDateCount: missingDueDateCount,
    noProductsYet: activeProducts.length === 0,
    noSalesYet: datedSales.length === 0,
    noExpensesYet: datedExpenses.length === 0,
  };

  const proactiveAlerts: BrainProactiveAlert[] = [];
  if (lowStockAll.length > 0) {
    const sample = lowStockAll.slice(0, 3).map((i) => `${i.name} (${i.quantity} ${i.unit})`).join(', ');
    proactiveAlerts.push({ id: 'alert-low-stock', category: 'low_stock', severity: outOfStockCount > 0 ? 'critical' : 'warning', title: copy.lowStockTitle(lowStockAll.length), detail: copy.outOfStockDetail(sample), metricValue: `${lowStockAll.length} item(s)`, route: '/inventory' });
  }
  const urgentDebts = classifiedDebts.filter((d) => d.urgency === 'overdue' || d.urgency === 'due_today');
  const dueSoonDebts = classifiedDebts.filter((d) => d.urgency === 'due_soon');
  if (urgentDebts.length > 0) {
    const totalUrgent = round2(urgentDebts.reduce((a, d) => a + d.remainingBalance, 0));
    proactiveAlerts.push({ id: 'alert-debt-urgent', category: 'debt_deadline', severity: 'critical', title: copy.debtOverdueTitle(urgentDebts.length), detail: urgentDebts.slice(0, 3).map((d) => `${d.counterpartyName} (${formatAmount(d.remainingBalance, currency)})`).join(', '), metricValue: formatAmount(totalUrgent, currency), route: '/debts' });
  } else if (dueSoonDebts.length > 0) {
    const totalSoon = round2(dueSoonDebts.reduce((a, d) => a + d.remainingBalance, 0));
    proactiveAlerts.push({ id: 'alert-debt-soon', category: 'debt_deadline', severity: 'warning', title: copy.debtDueSoonTitle(dueSoonDebts.length), detail: dueSoonDebts.slice(0, 3).map((d) => `${d.counterpartyName} (${d.dueDate})`).join(', '), metricValue: formatAmount(totalSoon, currency), route: '/debts' });
  }
  if (salesChangePct !== null && Math.abs(salesChangePct) >= 20) {
    proactiveAlerts.push({ id: 'alert-sales-change', category: 'sales_change', severity: salesChangePct < 0 ? 'warning' : 'info', title: salesChangePct < 0 ? copy.salesDownTitle(salesChangePct) : copy.salesUpTitle(salesChangePct), detail: `${formatAmount(rolling7d.salesRevenue, currency)} vs ${formatAmount(prev7d.salesRevenue, currency)}`, metricValue: `${salesChangePct > 0 ? '+' : ''}${salesChangePct}%`, route: '/sales' });
  }
  if (expChangePct !== null && expChangePct >= 25 && rolling7d.expensesTotal > 0) {
    proactiveAlerts.push({ id: 'alert-expense-spike', category: 'expense_spike', severity: 'warning', title: copy.expenseSpikeTitle(expChangePct), detail: `${formatAmount(rolling7d.expensesTotal, currency)} vs ${formatAmount(prev7d.expensesTotal, currency)}`, metricValue: `+${expChangePct}%`, route: '/expenses' });
  }
  if (productsMissingCostCount > 0) {
    proactiveAlerts.push({ id: 'alert-missing-cost', category: 'missing_records', severity: 'warning', title: copy.missingCostTitle(productsMissingCostCount), detail: `${productsWithCostCount}/${activeProducts.length} active products have verified cost prices.`, metricValue: `${productsMissingCostCount}`, route: '/inventory' });
  }
  if (missingDueDateCount > 0) {
    proactiveAlerts.push({ id: 'alert-missing-due', category: 'missing_records', severity: 'info', title: copy.missingDueTitle(missingDueDateCount), detail: `${missingDueDateCount} open debt record(s) need payment dates for deadline reminders.`, metricValue: `${missingDueDateCount}`, route: '/debts' });
  }
  if (customersMissingPhoneCount > 0) {
    proactiveAlerts.push({ id: 'alert-missing-phone', category: 'missing_records', severity: 'info', title: copy.missingPhoneTitle(customersMissingPhoneCount), detail: `${customersMissingPhoneCount}/${customers.length} customer profiles lack a phone number.`, metricValue: `${customersMissingPhoneCount}`, route: '/customers' });
  }
  if (missingRecords.noProductsYet) {
    proactiveAlerts.push({ id: 'alert-no-products', category: 'missing_records', severity: 'info', title: copy.noProductsTitle, detail: 'Add products with selling & cost prices to unlock inventory and margin tracking.', metricValue: '0', route: '/inventory' });
  }
  if (missingRecords.noSalesYet) {
    proactiveAlerts.push({ id: 'alert-no-sales', category: 'missing_records', severity: 'info', title: copy.noSalesTitle, detail: 'Record your first sale to enable daily, weekly, and monthly trend analysis.', metricValue: '0', route: '/sales' });
  }

  const growthAdvisor: BrainGrowthRecommendation[] = [];
  if (datedSales.length === 0) {
    growthAdvisor.push({ id: 'grow-first-steps', category: 'data_quality', priority: 'high', basis: 'incomplete', title: copy.advFirstSteps.title, observation: copy.advFirstSteps.observation, supportingData: `Products: ${activeProducts.length}, Sales: 0, Expenses: ${datedExpenses.length}.`, whyItMatters: copy.advFirstSteps.why, suggestedAction: copy.advFirstSteps.action, route: activeProducts.length === 0 ? '/inventory' : '/sales' });
  }
  if (productsMissingCostCount > 0 && activeProducts.length > 0) {
    growthAdvisor.push({ id: 'grow-missing-cost', category: 'profitability', priority: 'high', basis: 'incomplete', title: copy.advMissingCost.title, observation: copy.advMissingCost.observation(productsMissingCostCount, activeProducts.length), supportingData: `Cost coverage (30d sales): ${rolling30d.costCoveragePct}% (${rolling30d.salesWithCostCount}/${rolling30d.salesCount} sales).`, whyItMatters: copy.advMissingCost.why, suggestedAction: copy.advMissingCost.action, route: '/inventory' });
  }
  if (lowStockAll.length > 0) {
    const topLow = lowStockAll[0];
    growthAdvisor.push({ id: 'grow-low-stock', category: 'inventory', priority: topLow.quantity <= 0 ? 'high' : 'medium', basis: 'actual', title: copy.advLowStock.title, observation: copy.advLowStock.observation(topLow.name, topLow.quantity, topLow.minStockLevel, topLow.unit), supportingData: `${lowStockAll.length} item(s) at or below minimum stock (${outOfStockCount} out of stock).`, whyItMatters: copy.advLowStock.why, suggestedAction: copy.advLowStock.action, route: '/inventory' });
  }
  const custDebtTotal = round2(openCustomerDebts.reduce((a, d) => a + Number(d.remainingBalance || 0), 0));
  if (custDebtTotal > 0) {
    growthAdvisor.push({ id: 'grow-customer-debts', category: 'debts', priority: customerOverdue.length > 0 ? 'high' : 'medium', basis: 'actual', title: copy.advCustomerDebt.title, observation: copy.advCustomerDebt.observation(formatAmount(custDebtTotal, currency), openCustomerDebts.length, customerOverdue.length), supportingData: `Overdue: ${formatAmount(round2(customerOverdue.reduce((a, d) => a + d.remainingBalance, 0)), currency)} (${customerOverdue.length} debt(s)).`, whyItMatters: copy.advCustomerDebt.why, suggestedAction: copy.advCustomerDebt.action, route: '/debts' });
  }
  if (expChangePct !== null && expChangePct >= 25 && rolling7d.expensesTotal > 0) {
    growthAdvisor.push({ id: 'grow-expense-spike', category: 'expenses', priority: 'high', basis: 'actual', title: copy.advExpenseSpike.title, observation: copy.advExpenseSpike.observation(expChangePct, formatAmount(rolling7d.expensesTotal, currency), formatAmount(prev7d.expensesTotal, currency)), supportingData: topCategories30d[0] ? `Top 30d category: ${topCategories30d[0].category} (${formatAmount(topCategories30d[0].amount, currency)}, ${topCategories30d[0].percentage}%).` : `7d expense count: ${rolling7d.expensesCount}.`, whyItMatters: copy.advExpenseSpike.why, suggestedAction: copy.advExpenseSpike.action, route: '/expenses' });
  }
  if (salesChangePct !== null && salesChangePct <= -20) {
    growthAdvisor.push({ id: 'grow-sales-drop', category: 'sales', priority: 'high', basis: 'actual', title: copy.advSalesDrop.title, observation: copy.advSalesDrop.observation(salesChangePct, formatAmount(rolling7d.salesRevenue, currency), formatAmount(prev7d.salesRevenue, currency)), supportingData: `Sales count: ${rolling7d.salesCount} (last 7d) vs ${prev7d.salesCount} (previous 7d).`, whyItMatters: copy.advSalesDrop.why, suggestedAction: copy.advSalesDrop.action, route: '/sales' });
  }
  if (topProducts30d.length > 0) {
    const leader = topProducts30d[0];
    growthAdvisor.push({ id: 'grow-top-seller', category: 'sales', priority: 'medium', basis: leader.hasCostData ? 'actual' : 'estimated', title: copy.advTopSeller.title, observation: copy.advTopSeller.observation(leader.name, leader.unitsSold, leader.unit, formatAmount(leader.revenue, currency)), supportingData: `Remaining stock: ${leader.currentStock ?? 'unknown'} ${leader.unit}. Cost recorded: ${leader.hasCostData ? 'yes' : 'no'}.`, whyItMatters: copy.advTopSeller.why, suggestedAction: copy.advTopSeller.action, route: '/inventory' });
  }

  return {
    businessId: params.businessId,
    businessName: params.businessName,
    currency,
    timezone,
    todayDate,
    generatedAt: new Date().toISOString(),
    dataSource: params.dataSource || 'client_snapshot',
    today,
    currentWeek,
    rolling7d,
    currentMonth,
    rolling30d,
    previousMonth,
    inventory: {
      activeProductsCount: activeProducts.length,
      totalUnitsInStock: round2(totalUnitsInStock),
      lowStockCount: lowStockAll.length,
      outOfStockCount,
      productsWithCostCount,
      productsMissingCostCount,
      stockRetailValue: round2(stockRetailValue),
      stockCostValue: productsWithCostCount > 0 ? round2(knownStockCostValue) : null,
      stockCostBasis,
      lowStockItems: lowStockAll.slice(0, 12),
    },
    debts: {
      customerReceivablesTotal: custDebtTotal,
      customerOpenCount: openCustomerDebts.length,
      customerOverdueCount: customerOverdue.length,
      customerOverdueTotal: round2(customerOverdue.reduce((a, d) => a + d.remainingBalance, 0)),
      businessPayablesTotal: round2(openBusinessDebts.reduce((a, d) => a + Number(d.remainingBalance || 0), 0)),
      businessOpenCount: openBusinessDebts.length,
      businessOverdueCount: businessOverdue.length,
      businessOverdueTotal: round2(businessOverdue.reduce((a, d) => a + d.remainingBalance, 0)),
      creditSalesReceivablesTotal,
      upcomingDeadlines,
      missingDueDateCount,
    },
    expenses: { topCategories30d, recent7dTotal: rolling7d.expensesTotal, previous7dTotal: prev7d.expensesTotal, changePct: expChangePct },
    salesTrend: { recent7dTotal: rolling7d.salesRevenue, previous7dTotal: prev7d.salesRevenue, changePct: salesChangePct, daily7d },
    topProducts30d,
    missingRecords,
    proactiveAlerts,
    growthAdvisor,
  };
}
