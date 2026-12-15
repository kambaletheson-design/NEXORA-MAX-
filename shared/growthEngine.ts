import {
  computeBusinessBrainSnapshot,
  type BusinessBrainSnapshot,
  type CostReliabilityStatus,
} from './businessBrainEngine';
import {
  computeWeeklyProductsAnalysis,
  type WeeklyProductMetric,
  type WeeklyProductsAnalysis,
} from './weeklyProductsEngine';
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

export type GrowthDataSufficiency = 'none' | 'limited' | 'sufficient';
export type GrowthGrade = 'strong' | 'steady' | 'needs_attention' | 'insufficient_data';
export type GrowthTrendDirection = 'up' | 'down' | 'flat' | 'insufficient';
export type GrowthChallengeStatus = 'completed' | 'in_progress' | 'pending';
export type GrowthCoachArea = 'sales' | 'inventory' | 'expenses' | 'debts' | 'customers' | 'data';
export type GrowthSeverity = 'critical' | 'warning' | 'info' | 'positive';

export interface GrowthScoreFactor {
  id: 'sales_momentum' | 'inventory_health' | 'debt_health' | 'cost_margin' | 'customer_retention';
  available: boolean;
  score: number | null; // 0..100 when available
  weight: number;
  status: 'improving' | 'steady' | 'attention' | 'unavailable';
  valueLabel: string;
  explanation: string;
}

export interface GrowthCoachRecommendation {
  id: string;
  area: GrowthCoachArea;
  severity: GrowthSeverity;
  title: string;
  recommendation: string;
  whyItMatters: string;
  evidence: string;
  actionPath: string;
}

export interface GrowthCustomerSummary {
  customerKey: string;
  customerName: string;
  orderCount: number;
  totalSpent: number;
  lastPurchaseDate: string;
  daysSinceLastPurchase: number;
  status: 'active' | 'cooling' | 'inactive';
}

export interface GrowthRetentionInsights {
  hasEnoughData: boolean;
  totalTrackedBuyers: number;
  repeatBuyersCount: number;
  repeatRatePct: number | null;
  activeCustomersCount: number;
  coolingCustomersCount: number;
  topRepeatCustomers: GrowthCustomerSummary[];
  coolingCustomers: GrowthCustomerSummary[];
  suggestions: string[];
}

export interface GrowthChallenge {
  id: string;
  area: GrowthCoachArea;
  title: string;
  description: string;
  currentValue: number;
  targetValue: number;
  progressPct: number;
  unitLabel: string;
  status: GrowthChallengeStatus;
  actionPath: string;
}

export interface GrowthEngineSnapshot {
  businessId: string;
  businessName: string;
  currency: string;
  timezone: string;
  language: SupportedLanguage;
  generatedAtIso: string;
  dataSufficiency: GrowthDataSufficiency;
  costReliability: CostReliabilityStatus;
  totalRecordedSalesCount: number;
  totalActiveProductsCount: number;
  growthScore: {
    available: boolean;
    score: number | null;
    grade: GrowthGrade;
    trendDirection: GrowthTrendDirection;
    whatIsImproving: string[];
    whatNeedsAttention: string[];
    factors: GrowthScoreFactor[];
  };
  salesTrend: {
    weekStartDate: string;
    weekEndDate: string;
    currentWeekRevenue: number;
    prevWeekRevenue: number;
    revenueDeltaPct: number | null;
    currentWeekOrders: number;
    prevWeekOrders: number;
    monthRevenue: number;
    dailySeries: Array<{
      date: string;
      currentRevenue: number;
      prevRevenue: number;
    }>;
  };
  headlineInsight: {
    severity: GrowthSeverity;
    text: string;
    actionPath: string;
  };
  coachInsights: GrowthCoachRecommendation[];
  productOpportunities: {
    bestSelling: WeeklyProductMetric[];
    declining: WeeklyProductMetric[];
    restock: WeeklyProductMetric[];
  };
  customerRetention: GrowthRetentionInsights;
  weeklyChallenges: GrowthChallenge[];
  challengesCompletedCount: number;
  challengesTotalCount: number;
  aiContextSnapshot: Record<string, unknown>;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function safeMoney(n: unknown): number {
  const v = Number(n);
  return Number.isFinite(v) ? v : 0;
}

function parseIsoDayMs(iso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
  const parsed = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

function resolveSaleDay(sale: Sale): string {
  const d = typeof sale.saleDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(sale.saleDate)
    ? sale.saleDate.slice(0, 10)
    : '';
  if (d) return d;
  const created = sale.createdAt as unknown;
  if (typeof created === 'string' && /^\d{4}-\d{2}-\d{2}/.test(created)) {
    return created.slice(0, 10);
  }
  if (created && typeof created === 'object' && 'toDate' in created && typeof (created as { toDate?: () => Date }).toDate === 'function') {
    const dt = (created as { toDate: () => Date }).toDate();
    if (dt instanceof Date && !Number.isNaN(dt.getTime())) {
      return dt.toISOString().slice(0, 10);
    }
  }
  if (typeof created === 'number' && Number.isFinite(created)) {
    return new Date(created).toISOString().slice(0, 10);
  }
  return '';
}

function normalizeText(lang: SupportedLanguage) {
  if (lang === 'sw') {
    return {
      insufficientHeadline: 'Rekodi mauzo na bidhaa zaidi ili NEXORA GROWTH ENGINE ianze kuchambua mwelekeo wa ukuaji wa biashara yako.',
      noSalesFactor: 'Hakuna mauzo ya kutosha bado',
      noPrevWeek: 'Wiki ya kwanza ya takwimu',
      salesUp: (pct: number) => `Mauzo ya wiki hii yamepanda kwa ${pct}% ukilinganisha na wiki iliyopita.`,
      salesDown: (pct: number) => `Mauzo ya wiki hii yameshuka kwa ${Math.abs(pct)}% ukilinganisha na wiki iliyopita.`,
      salesFlat: 'Mauzo ya wiki hii yako sawa na wiki iliyopita.',
      invGood: (ok: number, total: number) => `${ok}/${total} bidhaa zina stoo salama.`,
      invNeed: (low: number) => `${low} bidhaa zinahitaji kuongezwa stoo.`,
      debtGood: 'Hakuna madeni ya wateja yaliyochelewa.',
      debtOverdue: (cnt: number) => `${cnt} madeni ya wateja yamechelewa kulipwa.`,
      costMissing: 'Bei ya kununulia (cost price) haipo kwa bidhaa nyingi; faida halisi haiwezi kuhesabiwa kwa usahihi.',
      costReliable: (pct: number) => `Kiwango cha faida halisi ni ${pct}%.`,
      custInsufficient: 'Bado hakuna rekodi za kutosha za wateja wanaorudia kununua.',
      custRepeat: (repeat: number, total: number, pct: number) => `${repeat}/${total} wateja (${pct}%) wamenunua zaidi ya mara moja.`,
      labels: {
        salesMomentum: 'Mwenendo wa mauzo',
        inventoryHealth: 'Afya ya stoo',
        debtHealth: 'Ukusanyaji wa madeni',
        costMargin: 'Bei za gharama na faida',
        customerRetention: 'Wateja wanaorudia',
        orders: 'oda',
        items: 'bidhaa',
        debts: 'madeni',
        customers: 'wateja',
        salesUnit: 'mauzo',
      },
      coach: {
        recordFirstSalesTitle: 'Anza kurekodi mauzo ya kila siku',
        recordFirstSalesRec: 'Weka angalau mauzo 3 halisi wiki hii ili kufungua uchambuzi wa mwenendo, bidhaa bora na ushauri wa AI.',
        recordFirstSalesWhy: 'Takwimu halisi za mauzo ndizo msingi wa maamuzi sahihi ya stoo, bei na ukuaji.',
        addCostsTitle: 'Kamilisha bei za kununulia (cost prices)',
        addCostsRec: (cnt: number) => `Ongeza bei ya kununulia kwenye bidhaa ${cnt} ili kuona faida halisi bila makisio.`,
        addCostsWhy: 'Kujua faida halisi kunakusaidia kutambua bidhaa zinazoleta pesa kweli badala ya mapato pekee.',
        restockTitle: 'Ongeza stoo kwa bidhaa zinazoisha haraka',
        restockRec: (names: string) => `Kagua na uagize tena: ${names}.`,
        restockWhy: 'Kuishiwa na bidhaa zinazotoka haraka kunakufanya upoteze mauzo ya moja kwa moja kwa washindani.',
        overdueDebtTitle: 'Fuatilia madeni yaliyochelewa',
        overdueDebtRec: (cnt: number) => `Tuma ukumbusho wa kirafiki kwa wateja ${cnt} wenye madeni yaliyopita tarehe ya mwisho.`,
        overdueDebtWhy: 'Kukusanya madeni kwa wakati kunaimarisha mzunguko wa fedha (cash flow) wa kununua stoo mpya.',
        decliningTitle: 'Kagua bidhaa zilizoshuka mauzo',
        decliningRec: (names: string) => `Kagua bei, mwonekano au upatikanaji wa: ${names}.`,
        decliningWhy: 'Kugundua bidhaa zinazoshuka mapema kunakuwezesha kurekebisha kabla mtaji haujakwama stoo.',
        expensesHighTitle: 'Dhibiti matumizi yanayokula mapato',
        expensesHighRec: (pct: number) => `Matumizi ya mwezi huu yamefikia ${pct}% ya mapato. Kagua matumizi makubwa zaidi na upunguze yasiyo ya lazima.`,
        expensesHighWhy: 'Kupunguza matumizi yasiyo ya lazima kunaongeza faida ya biashara moja kwa moja bila kuhitaji mauzo zaidi.',
        coolingCustTitle: 'Wasiliana na wateja waliotulia kununua',
        coolingCustRec: (cnt: number) => `Wateja ${cnt} wa zamani hawajanunua kwa zaidi ya siku 21. Watumie ujumbe au ofa ndogo.`,
        coolingCustWhy: 'Ni rahisi na nafuu zaidi kumrudisha mteja anayekujua kuliko kutafuta mteja mpya.',
        steadyTitle: 'Endelea na kasi nzuri ya mauzo',
        steadyRec: 'Endelea kurekodi mauzo, matumizi na stoo kila siku ili kulinda faida na kubaini fursa za upanuzi.',
        steadyWhy: 'Ufuatiliaji wa kila siku unakupa picha sahihi ya biashara wakati wote.',
      },
      retentionSuggestions: {
        noData: 'Weka jina la mteja unapokata risiti za mauzo ili mfumo utambue wateja wanaorudia.',
        lowRepeat: 'Tuma ujumbe wa shukrani au ofa ndogo kwa wateja wapya ndani ya siku 7 baada ya ununuzi wa kwanza.',
        cooling: (cnt: number) => `Fuatilia wateja ${cnt} wanaorudia ambao hawajanunua hivi karibuni na uulize kama wanahitaji mzigo mpya.`,
        strong: 'Tunza wateja wako waaminifu kwa kuwajulisha mapema bidhaa mpya au punguzo la jumla.',
      },
      challenges: {
        firstSalesTitle: 'Rekodi mauzo 3 halisi wiki hii',
        firstSalesDesc: 'Anza kujenga msingi wa takwimu halisi za biashara yako.',
        salesGrowthTitle: 'Fikia lengo la mauzo ya wiki hii',
        salesGrowthDesc: (target: string) => `Lengo la uhalisia la +10% juu ya wiki iliyopita (${target}).`,
        restockTitle: 'Jaza stoo za bidhaa zilizopungua',
        restockDesc: 'Rudisha bidhaa zenye stoo ndogo juu ya kiwango cha chini cha tahadhari.',
        costTitle: 'Kamilisha bei za kununulia',
        costDesc: 'Weka bei halisi ya kununulia kwenye bidhaa zinazokosa ili kupata faida sahihi.',
        debtTitle: 'Punguza madeni yaliyochelewa',
        debtDesc: 'Fuatilia na ukusanye angalau sehemu ya madeni yaliyopita tarehe ya mwisho.',
        repeatTitle: 'Wasiliana na wateja waaminifu',
        repeatDesc: 'Fanya angalau mteja 1 wa zamani arudi kununua wiki hii.',
      },
      headline: {
        overdue: (cnt: number) => `Una madeni ${cnt} yaliyochelewa — kuyakusanya mapema kutaimarisha mzunguko wako wa fedha.`,
        restock: (name: string) => `Bidhaa "${name}" inaisha stoo haraka — panga kuiongeza mapema ili usipoteze mauzo.`,
        costMissing: 'Ongeza bei za kununulia (cost prices) kwenye bidhaa zako ili MY BUSINESS BRAIN ihesabu faida halisi.',
        salesUp: (pct: number) => `Hongera — mauzo ya wiki hii yamepanda kwa ${pct}% ukilinganisha na wiki iliyopita.`,
        salesDown: (pct: number) => `Mauzo ya wiki hii yameshuka kwa ${Math.abs(pct)}% — fungua maarifa kuona bidhaa za kuangalia.`,
        steady: 'Biashara yako inaendelea vizuri. Fungua NEXORA GROWTH ENGINE kuona fursa na malengo ya wiki.',
      },
    };
  }
  if (lang === 'fr') {
    return {
      insufficientHeadline: 'Enregistrez davantage de ventes et de produits pour permettre à NEXORA GROWTH ENGINE d’analyser votre croissance réelle.',
      noSalesFactor: 'Pas encore assez de ventes enregistrées',
      noPrevWeek: 'Première semaine de données',
      salesUp: (pct: number) => `Les ventes de la semaine ont progressé de ${pct} % par rapport à la semaine précédente.`,
      salesDown: (pct: number) => `Les ventes de la semaine ont reculé de ${Math.abs(pct)} % par rapport à la semaine précédente.`,
      salesFlat: 'Les ventes de cette semaine sont stables par rapport à la semaine précédente.',
      invGood: (ok: number, total: number) => `${ok}/${total} produits disposent d’un stock suffisant.`,
      invNeed: (low: number) => `${low} produits nécessitent un réapprovisionnement.`,
      debtGood: 'Aucune créance client en retard.',
      debtOverdue: (cnt: number) => `${cnt} créances clients sont en retard.`,
      costMissing: 'Les prix d’achat manquent sur plusieurs produits ; le bénéfice net ne peut pas être calculé de façon fiable.',
      costReliable: (pct: number) => `La marge bénéficiaire nette vérifiée est de ${pct} %.`,
      custInsufficient: 'Pas encore assez d’historique pour identifier les clients fidèles.',
      custRepeat: (repeat: number, total: number, pct: number) => `${repeat}/${total} clients (${pct} %) ont acheté plus d’une fois.`,
      labels: {
        salesMomentum: 'Dynamique des ventes',
        inventoryHealth: 'Santé du stock',
        debtHealth: 'Recouvrement des dettes',
        costMargin: 'Prix de revient et marge',
        customerRetention: 'Fidélisation clients',
        orders: 'commandes',
        items: 'produits',
        debts: 'créances',
        customers: 'clients',
        salesUnit: 'ventes',
      },
      coach: {
        recordFirstSalesTitle: 'Enregistrez vos premières ventes',
        recordFirstSalesRec: 'Saisissez au moins 3 ventes réelles cette semaine pour débloquer les tendances, opportunités et conseils IA.',
        recordFirstSalesWhy: 'Des ventes réelles permettent de prendre de bonnes décisions de stock, de prix et de croissance.',
        addCostsTitle: 'Complétez les prix d’achat (coûts)',
        addCostsRec: (cnt: number) => `Ajoutez le prix d’achat pour ${cnt} produits afin de connaître votre bénéfice net exact.`,
        addCostsWhy: 'Suivre les marges réelles évite de confondre chiffre d’affaires et rentabilité.',
        restockTitle: 'Réapprovisionnez les produits critiques',
        restockRec: (names: string) => `Planifiez le réapprovisionnement pour : ${names}.`,
        restockWhy: 'Une rupture sur vos meilleures ventes fait perdre du revenu immédiat.',
        overdueDebtTitle: 'Relancez les dettes en retard',
        overdueDebtRec: (cnt: number) => `Envoyez un rappel courtois aux ${cnt} clients ayant une facture échue.`,
        overdueDebtWhy: 'Accélérer les encaissements libère de la trésorerie pour financer le stock.',
        decliningTitle: 'Vérifiez les produits en baisse',
        decliningRec: (names: string) => `Analysez le prix, la visibilité ou la disponibilité de : ${names}.`,
        decliningWhy: 'Agir tôt évite d’immobiliser du capital dans des articles qui ralentissent.',
        expensesHighTitle: 'Maîtrisez les dépenses élevées',
        expensesHighRec: (pct: number) => `Les dépenses représentent ${pct} % du revenu mensuel. Revoyez les postes principaux.`,
        expensesHighWhy: 'Réduire les coûts superflus augmente directement votre marge nette.',
        coolingCustTitle: 'Réactivez les clients inactifs',
        coolingCustRec: (cnt: number) => `${cnt} clients fidèles n’ont pas acheté depuis plus de 21 jours. Proposez un suivi ou une offre.`,
        coolingCustWhy: 'Fidéliser un client existant coûte moins cher que d’en acquérir un nouveau.',
        steadyTitle: 'Maintenez votre régularité',
        steadyRec: 'Continuez à enregistrer ventes, dépenses et stocks chaque jour pour repérer les leviers de croissance.',
        steadyWhy: 'Des données quotidiennes fiables renforcent chaque recommandation IA.',
      },
      retentionSuggestions: {
        noData: 'Associez un nom de client à chaque vente pour identifier automatiquement vos acheteurs récurrents.',
        lowRepeat: 'Envoyez un message de remerciement ou une petite offre dans les 7 jours suivant le premier achat.',
        cooling: (cnt: number) => `Relancez les ${cnt} clients fidèles devenus inactifs afin d’anticiper leur prochain besoin.`,
        strong: 'Informez vos meilleurs clients en avant-première des nouveaux arrivages ou tarifs groupés.',
      },
      challenges: {
        firstSalesTitle: 'Enregistrer 3 ventes réelles cette semaine',
        firstSalesDesc: 'Construisez une base de données fiable pour suivre votre progression.',
        salesGrowthTitle: 'Atteindre l’objectif hebdomadaire',
        salesGrowthDesc: (target: string) => `Objectif réaliste de +10 % par rapport à la semaine précédente (${target}).`,
        restockTitle: 'Reconstituer le stock faible',
        restockDesc: 'Ramenez tous les produits critiques au-dessus de leur seuil minimum.',
        costTitle: 'Compléter les prix d’achat',
        costDesc: 'Renseignez les prix d’achat manquants pour calculer un bénéfice fiable.',
        debtTitle: 'Réduire les dettes en retard',
        debtDesc: 'Relancez et encaissez au moins une partie des créances échues.',
        repeatTitle: 'Réengager un client fidèle',
        repeatDesc: 'Obtenez au moins 1 commande d’un client déjà connu cette semaine.',
      },
      headline: {
        overdue: (cnt: number) => `${cnt} créances sont en retard — les recouvrer tôt renforcera votre trésorerie.`,
        restock: (name: string) => `« ${name} » s’écoule rapidement — prévoyez un réapprovisionnement pour éviter la rupture.`,
        costMissing: 'Ajoutez vos prix d’achat dans Inventaire pour calculer un bénéfice net fiable.',
        salesUp: (pct: number) => `Les ventes de la semaine progressent de ${pct} % par rapport à la semaine précédente.`,
        salesDown: (pct: number) => `Les ventes de la semaine reculent de ${Math.abs(pct)} % — consultez les opportunités produit.`,
        steady: 'Votre activité est stable. Ouvrez NEXORA GROWTH ENGINE pour consulter vos objectifs et conseils.',
      },
    };
  }
  return {
    insufficientHeadline: 'Record a few more sales and products so NEXORA GROWTH ENGINE can measure your real business growth.',
    noSalesFactor: 'Not enough sales recorded yet',
    noPrevWeek: 'First week of data',
    salesUp: (pct: number) => `This week’s sales are up ${pct}% compared to the previous week.`,
    salesDown: (pct: number) => `This week’s sales are down ${Math.abs(pct)}% compared to the previous week.`,
    salesFlat: 'This week’s sales are steady compared to the previous week.',
    invGood: (ok: number, total: number) => `${ok}/${total} active products are above low-stock thresholds.`,
    invNeed: (low: number) => `${low} active products need restocking soon.`,
    debtGood: 'No overdue customer debts right now.',
    debtOverdue: (cnt: number) => `${cnt} customer debts are currently overdue.`,
    costMissing: 'Product cost prices are missing on most items; net profit cannot be reliably calculated yet.',
    costReliable: (pct: number) => `Verified net profit margin is ${pct}%.`,
    custInsufficient: 'Not enough customer sales history yet to measure repeat buyers.',
    custRepeat: (repeat: number, total: number, pct: number) => `${repeat}/${total} buyers (${pct}%) purchased more than once.`,
    labels: {
      salesMomentum: 'Sales momentum',
      inventoryHealth: 'Inventory health',
      debtHealth: 'Debt collection',
      costMargin: 'Cost & margin clarity',
      customerRetention: 'Customer retention',
      orders: 'orders',
      items: 'items',
      debts: 'debts',
      customers: 'customers',
      salesUnit: 'sales',
    },
    coach: {
      recordFirstSalesTitle: 'Record your first real sales',
      recordFirstSalesRec: 'Log at least 3 real sales this week to unlock trend tracking, product rankings, and tailored AI coaching.',
      recordFirstSalesWhy: 'Real sales records are required for accurate growth insights—NexoraMax never invents figures.',
      addCostsTitle: 'Complete missing product cost prices',
      addCostsRec: (cnt: number) => `Add purchase costs for ${cnt} products so net profit can be measured accurately.`,
      addCostsWhy: 'Knowing true profit margin helps you focus on products that actually earn money, not just revenue.',
      restockTitle: 'Restock fast-moving low-stock items',
      restockRec: (names: string) => `Review and reorder: ${names}.`,
      restockWhy: 'Stockouts on popular products cause immediate lost sales to competitors.',
      overdueDebtTitle: 'Follow up on overdue receivables',
      overdueDebtRec: (cnt: number) => `Send a polite payment reminder to ${cnt} overdue customer accounts.`,
      overdueDebtWhy: 'Collecting overdue balances frees cash flow to replenish inventory without borrowing.',
      decliningTitle: 'Investigate declining products',
      decliningRec: (names: string) => `Review pricing, placement, or availability for: ${names}.`,
      decliningWhy: 'Spotting slowing products early helps prevent cash from sitting idle in stock.',
      expensesHighTitle: 'Tighten high operating expenses',
      expensesHighRec: (pct: number) => `This month’s expenses are ${pct}% of revenue. Audit your largest expense categories.`,
      expensesHighWhy: 'Trimming non-essential costs raises net profit immediately without requiring extra sales volume.',
      coolingCustTitle: 'Re-engage quiet repeat customers',
      coolingCustRec: (cnt: number) => `${cnt} repeat customers have not ordered in over 21 days. Reach out with a quick check-in.`,
      coolingCustWhy: 'Retaining a proven customer is faster and cheaper than acquiring a new one.',
      steadyTitle: 'Keep recording daily momentum',
      steadyRec: 'Maintain consistent daily sales, expense, and stock logging to uncover new expansion opportunities.',
      steadyWhy: 'Clean, up-to-date records make every MY BUSINESS BRAIN insight sharper and more reliable.',
    },
    retentionSuggestions: {
      noData: 'Attach a customer name when recording sales so NexoraMax can automatically spot repeat buyers.',
      lowRepeat: 'Follow up with first-time buyers within 7 days to thank them and suggest a complementary item.',
      cooling: (cnt: number) => `Check in with ${cnt} cooling repeat customers to ask when they expect to reorder.`,
      strong: 'Reward loyal repeat buyers with early notice on restocks or small bundle discounts.',
    },
    challenges: {
      firstSalesTitle: 'Record 3 real sales this week',
      firstSalesDesc: 'Establish a verified sales baseline for accurate weekly growth tracking.',
      salesGrowthTitle: 'Reach this week’s sales target',
      salesGrowthDesc: (target: string) => `Realistic +10% target above last week (${target}).`,
      restockTitle: 'Replenish low-stock products',
      restockDesc: 'Bring low or out-of-stock items back above their minimum threshold.',
      costTitle: 'Complete missing cost prices',
      costDesc: 'Add real purchase costs so net profit can be calculated accurately.',
      debtTitle: 'Reduce overdue customer debts',
      debtDesc: 'Follow up and collect overdue customer balances this week.',
      repeatTitle: 'Re-engage a repeat customer',
      repeatDesc: 'Record at least 1 order from an existing repeat buyer this week.',
    },
    headline: {
      overdue: (cnt: number) => `You have ${cnt} overdue customer debts — collecting them promptly strengthens cash flow.`,
      restock: (name: string) => `"${name}" is running low on stock — plan a reorder early to avoid lost sales.`,
      costMissing: 'Add missing product cost prices in Inventory so MY BUSINESS BRAIN can calculate reliable net profit.',
      salesUp: (pct: number) => `This week’s sales are up ${pct}% compared to last week.`,
      salesDown: (pct: number) => `This week’s sales are down ${Math.abs(pct)}% — open Growth Insights to review slowing items.`,
      steady: 'Operations are steady. Open NEXORA GROWTH ENGINE for weekly goals and tailored recommendations.',
    },
  };
}

/**
 * Pure, deterministic growth intelligence engine scoped strictly to `businessId`.
 * Reuses `computeBusinessBrainSnapshot` and `computeWeeklyProductsAnalysis`.
 * Never fabricates sales, customers, profits, or scores when data is missing.
 */
export function computeGrowthEngineSnapshot(params: {
  businessId: string;
  businessName: string;
  currency?: string;
  timezone?: string;
  language?: string | null;
  referenceDate?: Date;
  products: Product[];
  sales: Sale[];
  expenses: Expense[];
  incomes?: Income[];
  purchases?: Purchase[];
  debts?: DebtRecord[];
  customers?: Customer[];
}): GrowthEngineSnapshot {
  const {
    businessId,
    businessName,
    currency = 'TZS',
    timezone = 'Africa/Dar_es_Salaam',
    referenceDate = new Date(),
  } = params;
  const lang = normalizeSupportedLanguage(params.language || 'en', 'en');
  const txt = normalizeText(lang);

  // Strict multi-business isolation
  const bizProducts = (params.products || []).filter(
    (p) => p && (!p.businessId || p.businessId === businessId) && p.status !== 'archived',
  );
  const bizSales = (params.sales || []).filter(
    (s) => s && (!s.businessId || s.businessId === businessId),
  );
  const bizExpenses = (params.expenses || []).filter(
    (e) => e && (!e.businessId || e.businessId === businessId),
  );
  const bizIncomes = (params.incomes || []).filter(
    (i) => i && (!i.businessId || i.businessId === businessId),
  );
  const bizPurchases = (params.purchases || []).filter(
    (p) => p && (!p.businessId || p.businessId === businessId),
  );
  const bizDebts = (params.debts || []).filter(
    (d) => d && (!d.businessId || d.businessId === businessId),
  );
  const bizCustomers = (params.customers || []).filter(
    (c) => c && (!c.businessId || c.businessId === businessId),
  );

  const brain: BusinessBrainSnapshot = computeBusinessBrainSnapshot({
    businessId,
    businessName,
    currency,
    timezone,
    language: lang,
    products: bizProducts,
    sales: bizSales,
    expenses: bizExpenses,
    incomes: bizIncomes,
    purchases: bizPurchases,
    debts: bizDebts,
    customers: bizCustomers,
  });

  const weekly: WeeklyProductsAnalysis = computeWeeklyProductsAnalysis({
    businessId,
    timezone,
    sales: bizSales,
    products: bizProducts,
    weekOffset: 0,
    referenceDate,
  });

  const todayMs = referenceDate.getTime();
  const dataSufficiency: GrowthDataSufficiency =
    bizSales.length === 0
      ? 'none'
      : bizSales.length < 3 || bizProducts.length === 0
        ? 'limited'
        : 'sufficient';

  // ---- Customer Retention Analysis (real records only) ----
  const customerMap = new Map<
    string,
    { name: string; orders: number; totalSpent: number; lastDate: string }
  >();

  for (const s of bizSales) {
    const rawName = String(s.customerName || '').trim();
    const rawPhone = String(s.customerPhone || '').trim();
    if (!rawPhone && (!rawName || /^walk[\s-]?in|^cash customer|^mteja wa kawaida/i.test(rawName))) {
      continue;
    }
    const key = rawPhone || rawName.toLowerCase();
    const saleDate = resolveSaleDay(s) || weekly.weekStartDate;
    const amt = safeMoney(s.totalAmount);
    const existing = customerMap.get(key);
    if (existing) {
      existing.orders += 1;
      existing.totalSpent += amt;
      if (saleDate > existing.lastDate) existing.lastDate = saleDate;
    } else {
      customerMap.set(key, {
        name: rawName || bizCustomers.find((c) => c.phone && c.phone.trim() === rawPhone)?.name || rawPhone,
        orders: 1,
        totalSpent: amt,
        lastDate: saleDate,
      });
    }
  }

  const buyerList: GrowthCustomerSummary[] = Array.from(customerMap.entries()).map(
    ([customerKey, entry]) => {
      const lastMs = parseIsoDayMs(entry.lastDate);
      const daysSince =
        lastMs !== null ? Math.max(0, Math.floor((todayMs - lastMs) / 86_400_000)) : 0;
      const status: 'active' | 'cooling' | 'inactive' =
        daysSince <= 14 ? 'active' : daysSince <= 35 ? 'cooling' : 'inactive';
      return {
        customerKey,
        customerName: entry.name,
        orderCount: entry.orders,
        totalSpent: round1(entry.totalSpent),
        lastPurchaseDate: entry.lastDate,
        daysSinceLastPurchase: daysSince,
        status,
      };
    },
  );

  const repeatBuyers = buyerList
    .filter((b) => b.orderCount >= 2)
    .sort((a, b) => b.orderCount - a.orderCount || b.totalSpent - a.totalSpent);
  const coolingCustomers = repeatBuyers
    .filter((b) => b.daysSinceLastPurchase >= 21)
    .sort((a, b) => b.daysSinceLastPurchase - a.daysSinceLastPurchase);
  const repeatRatePct =
    buyerList.length > 0 ? round1((repeatBuyers.length / buyerList.length) * 100) : null;

  const retentionSuggestions: string[] = [];
  if (buyerList.length === 0) {
    retentionSuggestions.push(txt.retentionSuggestions.noData);
  } else {
    if (repeatRatePct !== null && repeatRatePct < 35) {
      retentionSuggestions.push(txt.retentionSuggestions.lowRepeat);
    }
    if (coolingCustomers.length > 0) {
      retentionSuggestions.push(txt.retentionSuggestions.cooling(coolingCustomers.length));
    }
    if (repeatBuyers.length > 0) {
      retentionSuggestions.push(txt.retentionSuggestions.strong);
    }
  }

  // ---- Transparent Growth Score Factors (NEVER invent missing data) ----
  const factors: GrowthScoreFactor[] = [];

  // 1. Sales Momentum (week-over-week revenue)
  let salesMomentumScore: number | null = null;
  let salesMomentumStatus: GrowthScoreFactor['status'] = 'unavailable';
  let salesMomentumText = txt.noSalesFactor;
  if (weekly.prevTotalRevenue > 0) {
    const pct = weekly.revenueDeltaPct ?? 0;
    salesMomentumScore = Math.round(clamp(55 + pct * 1.1, 15, 100));
    salesMomentumStatus = pct >= 5 ? 'improving' : pct >= -5 ? 'steady' : 'attention';
    salesMomentumText =
      pct > 0 ? txt.salesUp(round1(pct)) : pct < 0 ? txt.salesDown(round1(pct)) : txt.salesFlat;
  } else if (weekly.totalRevenue > 0) {
    salesMomentumScore = null; // cannot compare growth % without previous week baseline
    salesMomentumStatus = 'unavailable';
    salesMomentumText = txt.noPrevWeek;
  }
  factors.push({
    id: 'sales_momentum',
    available: salesMomentumScore !== null,
    score: salesMomentumScore,
    weight: 30,
    status: salesMomentumStatus,
    valueLabel:
      weekly.revenueDeltaPct !== null
        ? `${weekly.revenueDeltaPct > 0 ? '+' : ''}${round1(weekly.revenueDeltaPct)}%`
        : '—',
    explanation: salesMomentumText,
  });

  // 2. Inventory Health
  const lowOrOutCount = bizProducts.filter((p) => {
    const qty = safeMoney(p.quantity);
    const min = Math.max(1, safeMoney(p.minStockLevel));
    return qty <= min;
  }).length;
  const healthyInvCount = Math.max(0, bizProducts.length - lowOrOutCount);
  const invScore =
    bizProducts.length > 0 ? Math.round((healthyInvCount / bizProducts.length) * 100) : null;
  factors.push({
    id: 'inventory_health',
    available: invScore !== null,
    score: invScore,
    weight: 25,
    status:
      invScore === null ? 'unavailable' : invScore >= 80 ? 'improving' : invScore >= 55 ? 'steady' : 'attention',
    valueLabel: bizProducts.length > 0 ? `${healthyInvCount}/${bizProducts.length}` : '—',
    explanation:
      bizProducts.length === 0
        ? txt.noSalesFactor
        : lowOrOutCount === 0
          ? txt.invGood(healthyInvCount, bizProducts.length)
          : txt.invNeed(lowOrOutCount),
  });

  // 3. Debt Collection Health
  const openCustomerDebts = bizDebts.filter(
    (d) =>
      d.debtType === 'customer' &&
      d.status !== 'paid' &&
      safeMoney(d.remainingBalance) > 0,
  );
  const overdueCustomerDebts = openCustomerDebts.filter((d) => d.status === 'overdue');
  const debtScore =
    bizSales.length === 0 && openCustomerDebts.length === 0
      ? null
      : openCustomerDebts.length === 0
        ? 100
        : Math.round(
            ((openCustomerDebts.length - overdueCustomerDebts.length) /
              openCustomerDebts.length) *
              100,
          );
  factors.push({
    id: 'debt_health',
    available: debtScore !== null,
    score: debtScore,
    weight: 20,
    status:
      debtScore === null
        ? 'unavailable'
        : overdueCustomerDebts.length === 0
          ? 'improving'
          : debtScore >= 60
            ? 'steady'
            : 'attention',
    valueLabel:
      debtScore !== null ? `${overdueCustomerDebts.length} ${txt.labels.debts}` : '—',
    explanation:
      debtScore === null
        ? txt.noSalesFactor
        : overdueCustomerDebts.length === 0
          ? txt.debtGood
          : txt.debtOverdue(overdueCustomerDebts.length),
  });

  // 4. Cost & Profit Clarity (STRICT: never fake profit if costReliability is missing)
  const productsMissingCost = bizProducts.filter((p) => safeMoney(p.costPrice) <= 0);
  const monthNetProfit = brain.currentMonth.netProfit;
  const monthMarginPct =
    monthNetProfit !== null && brain.currentMonth.totalRevenue > 0
      ? round1((monthNetProfit / brain.currentMonth.totalRevenue) * 100)
      : null;
  const costReliability = brain.currentMonth.costReliability;
  const costFactorAvailable =
    costReliability !== 'no_sales' &&
    costReliability !== 'missing' &&
    monthMarginPct !== null;
  const costScore = costFactorAvailable
    ? Math.round(clamp(50 + monthMarginPct * 1.5, 10, 100))
    : null;
  factors.push({
    id: 'cost_margin',
    available: costScore !== null,
    score: costScore,
    weight: 15,
    status:
      costScore === null ? 'unavailable' : monthMarginPct! >= 15 ? 'improving' : monthMarginPct! >= 5 ? 'steady' : 'attention',
    valueLabel: monthMarginPct !== null ? `${monthMarginPct}%` : '—',
    explanation: costFactorAvailable
      ? txt.costReliable(monthMarginPct!)
      : txt.costMissing,
  });

  // 5. Customer Retention
  const retentionAvailable = buyerList.length >= 2 && repeatRatePct !== null;
  const retentionScore = retentionAvailable
    ? Math.round(clamp(repeatRatePct * 1.6, 10, 100))
    : null;
  factors.push({
    id: 'customer_retention',
    available: retentionScore !== null,
    score: retentionScore,
    weight: 10,
    status:
      retentionScore === null ? 'unavailable' : repeatRatePct! >= 35 ? 'improving' : repeatRatePct! >= 15 ? 'steady' : 'attention',
    valueLabel: repeatRatePct !== null ? `${repeatRatePct}%` : '—',
    explanation: retentionAvailable
      ? txt.custRepeat(repeatBuyers.length, buyerList.length, repeatRatePct!)
      : txt.custInsufficient,
  });

  const activeFactors = factors.filter((f) => f.available && f.score !== null);
  const weightSum = activeFactors.reduce((sum, f) => sum + f.weight, 0);
  const scoreAvailable = dataSufficiency !== 'none' && activeFactors.length >= 2 && weightSum > 0;
  const finalScore = scoreAvailable
    ? Math.round(activeFactors.reduce((sum, f) => sum + f.score! * f.weight, 0) / weightSum)
    : null;

  const grade: GrowthGrade =
    finalScore === null
      ? 'insufficient_data'
      : finalScore >= 75
        ? 'strong'
        : finalScore >= 50
          ? 'steady'
          : 'needs_attention';

  const trendDirection: GrowthTrendDirection =
    weekly.revenueDeltaPct === null
      ? 'insufficient'
      : weekly.revenueDeltaPct > 3
        ? 'up'
        : weekly.revenueDeltaPct < -3
          ? 'down'
          : 'flat';

  const whatIsImproving = activeFactors
    .filter((f) => f.status === 'improving')
    .map((f) => f.explanation);
  const whatNeedsAttention = factors
    .filter((f) => f.status === 'attention' || (f.id === 'cost_margin' && costReliability === 'missing' && bizProducts.length > 0))
    .map((f) => f.explanation);

  // ---- AI Business Coach Recommendations (real data grounded) ----
  const coachInsights: GrowthCoachRecommendation[] = [];

  if (bizSales.length === 0) {
    coachInsights.push({
      id: 'coach_first_sales',
      area: 'sales',
      severity: 'info',
      title: txt.coach.recordFirstSalesTitle,
      recommendation: txt.coach.recordFirstSalesRec,
      whyItMatters: txt.coach.recordFirstSalesWhy,
      evidence: `0 ${txt.labels.salesUnit}`,
      actionPath: '/sales',
    });
  }

  if (overdueCustomerDebts.length > 0) {
    const overdueAmt = overdueCustomerDebts.reduce((s, d) => s + safeMoney(d.remainingBalance), 0);
    coachInsights.push({
      id: 'coach_overdue_debts',
      area: 'debts',
      severity: 'critical',
      title: txt.coach.overdueDebtTitle,
      recommendation: txt.coach.overdueDebtRec(overdueCustomerDebts.length),
      whyItMatters: txt.coach.overdueDebtWhy,
      evidence: `${overdueCustomerDebts.length} ${txt.labels.debts} · ${currency} ${round1(overdueAmt).toLocaleString()}`,
      actionPath: '/debts',
    });
  }

  if (weekly.restockProducts.length > 0) {
    const topRestockNames = weekly.restockProducts
      .slice(0, 3)
      .map((p) => p.productName)
      .join(', ');
    coachInsights.push({
      id: 'coach_restock',
      area: 'inventory',
      severity: 'warning',
      title: txt.coach.restockTitle,
      recommendation: txt.coach.restockRec(topRestockNames),
      whyItMatters: txt.coach.restockWhy,
      evidence: `${weekly.restockProducts.length} ${txt.labels.items}`,
      actionPath: '/inventory',
    });
  }

  if (productsMissingCost.length > 0 && bizProducts.length > 0) {
    coachInsights.push({
      id: 'coach_missing_cost',
      area: 'data',
      severity: 'warning',
      title: txt.coach.addCostsTitle,
      recommendation: txt.coach.addCostsRec(productsMissingCost.length),
      whyItMatters: txt.coach.addCostsWhy,
      evidence: `${productsMissingCost.length}/${bizProducts.length} ${txt.labels.items}`,
      actionPath: '/inventory',
    });
  }

  if (weekly.decliningProducts.length > 0) {
    const declNames = weekly.decliningProducts
      .slice(0, 3)
      .map((p) => p.productName)
      .join(', ');
    coachInsights.push({
      id: 'coach_declining',
      area: 'sales',
      severity: 'warning',
      title: txt.coach.decliningTitle,
      recommendation: txt.coach.decliningRec(declNames),
      whyItMatters: txt.coach.decliningWhy,
      evidence: `${weekly.decliningProducts.length} ${txt.labels.items}`,
      actionPath: '/reports',
    });
  }

  if (
    brain.currentMonth.totalRevenue > 0 &&
    brain.currentMonth.expensesTotal > 0
  ) {
    const expRatio = round1((brain.currentMonth.expensesTotal / brain.currentMonth.totalRevenue) * 100);
    if (expRatio >= 65) {
      coachInsights.push({
        id: 'coach_expenses',
        area: 'expenses',
        severity: 'warning',
        title: txt.coach.expensesHighTitle,
        recommendation: txt.coach.expensesHighRec(expRatio),
        whyItMatters: txt.coach.expensesHighWhy,
        evidence: `${expRatio}%`,
        actionPath: '/expenses',
      });
    }
  }

  if (coolingCustomers.length > 0) {
    coachInsights.push({
      id: 'coach_cooling_customers',
      area: 'customers',
      severity: 'info',
      title: txt.coach.coolingCustTitle,
      recommendation: txt.coach.coolingCustRec(coolingCustomers.length),
      whyItMatters: txt.coach.coolingCustWhy,
      evidence: `${coolingCustomers.length} ${txt.labels.customers}`,
      actionPath: '/crm',
    });
  }

  if (coachInsights.length === 0) {
    coachInsights.push({
      id: 'coach_steady',
      area: 'sales',
      severity: 'positive',
      title: txt.coach.steadyTitle,
      recommendation: txt.coach.steadyRec,
      whyItMatters: txt.coach.steadyWhy,
      evidence: `${weekly.totalUnitsSold} ${txt.labels.items}`,
      actionPath: '/sales',
    });
  }

  // ---- Weekly Growth Challenges (realistic targets from real data) ----
  const weeklyChallenges: GrowthChallenge[] = [];

  if (weekly.prevTotalRevenue > 0) {
    const targetRev = Math.ceil(weekly.prevTotalRevenue * 1.1);
    const pct = Math.min(100, Math.round((weekly.totalRevenue / targetRev) * 100));
    weeklyChallenges.push({
      id: 'challenge_sales_growth',
      area: 'sales',
      title: txt.challenges.salesGrowthTitle,
      description: txt.challenges.salesGrowthDesc(`${currency} ${targetRev.toLocaleString()}`),
      currentValue: round1(weekly.totalRevenue),
      targetValue: targetRev,
      progressPct: pct,
      unitLabel: currency,
      status: pct >= 100 ? 'completed' : weekly.totalRevenue > 0 ? 'in_progress' : 'pending',
      actionPath: '/sales',
    });
  } else {
    const weekOrders = bizSales.filter((s) => {
      const d = resolveSaleDay(s);
      return d >= weekly.weekStartDate && d <= weekly.weekEndDate;
    }).length;
    const targetOrders = 3;
    const pct = Math.min(100, Math.round((weekOrders / targetOrders) * 100));
    weeklyChallenges.push({
      id: 'challenge_first_sales',
      area: 'sales',
      title: txt.challenges.firstSalesTitle,
      description: txt.challenges.firstSalesDesc,
      currentValue: weekOrders,
      targetValue: targetOrders,
      progressPct: pct,
      unitLabel: txt.labels.salesUnit,
      status: pct >= 100 ? 'completed' : weekOrders > 0 ? 'in_progress' : 'pending',
      actionPath: '/sales',
    });
  }

  if (bizProducts.length > 0) {
    const pct = Math.round((healthyInvCount / bizProducts.length) * 100);
    weeklyChallenges.push({
      id: 'challenge_restock',
      area: 'inventory',
      title: txt.challenges.restockTitle,
      description: txt.challenges.restockDesc,
      currentValue: healthyInvCount,
      targetValue: bizProducts.length,
      progressPct: pct,
      unitLabel: txt.labels.items,
      status: pct >= 100 ? 'completed' : healthyInvCount > 0 ? 'in_progress' : 'pending',
      actionPath: '/inventory',
    });
  }

  if (productsMissingCost.length > 0 && bizProducts.length > 0) {
    const withCost = bizProducts.length - productsMissingCost.length;
    const pct = Math.round((withCost / bizProducts.length) * 100);
    weeklyChallenges.push({
      id: 'challenge_costs',
      area: 'data',
      title: txt.challenges.costTitle,
      description: txt.challenges.costDesc,
      currentValue: withCost,
      targetValue: bizProducts.length,
      progressPct: pct,
      unitLabel: txt.labels.items,
      status: pct >= 100 ? 'completed' : withCost > 0 ? 'in_progress' : 'pending',
      actionPath: '/inventory',
    });
  }

  if (openCustomerDebts.length > 0) {
    const onTime = openCustomerDebts.length - overdueCustomerDebts.length;
    const pct = Math.round((onTime / openCustomerDebts.length) * 100);
    weeklyChallenges.push({
      id: 'challenge_debts',
      area: 'debts',
      title: txt.challenges.debtTitle,
      description: txt.challenges.debtDesc,
      currentValue: onTime,
      targetValue: openCustomerDebts.length,
      progressPct: pct,
      unitLabel: txt.labels.debts,
      status: pct >= 100 ? 'completed' : onTime > 0 ? 'in_progress' : 'pending',
      actionPath: '/debts',
    });
  }

  if (repeatBuyers.length > 0) {
    const repeatKeys = new Set(repeatBuyers.map((r) => r.customerKey));
    const weekRepeatOrders = bizSales.filter((s) => {
      const d = resolveSaleDay(s);
      if (d < weekly.weekStartDate || d > weekly.weekEndDate) return false;
      const key = String(s.customerPhone || '').trim() || String(s.customerName || '').trim().toLowerCase();
      return Boolean(key && repeatKeys.has(key));
    }).length;
    const pct = Math.min(100, weekRepeatOrders >= 1 ? 100 : 0);
    weeklyChallenges.push({
      id: 'challenge_repeat',
      area: 'customers',
      title: txt.challenges.repeatTitle,
      description: txt.challenges.repeatDesc,
      currentValue: weekRepeatOrders,
      targetValue: 1,
      progressPct: pct,
      unitLabel: txt.labels.orders,
      status: pct >= 100 ? 'completed' : 'pending',
      actionPath: '/crm',
    });
  }

  // ---- Headline Insight for compact Dashboard card ----
  let headlineInsight: GrowthEngineSnapshot['headlineInsight'];
  if (dataSufficiency === 'none') {
    headlineInsight = {
      severity: 'info',
      text: txt.insufficientHeadline,
      actionPath: '/growth-engine',
    };
  } else if (overdueCustomerDebts.length > 0) {
    headlineInsight = {
      severity: 'critical',
      text: txt.headline.overdue(overdueCustomerDebts.length),
      actionPath: '/growth-engine',
    };
  } else if (weekly.restockProducts.length > 0) {
    headlineInsight = {
      severity: 'warning',
      text: txt.headline.restock(weekly.restockProducts[0].productName),
      actionPath: '/growth-engine',
    };
  } else if (costReliability === 'missing' && bizProducts.length > 0) {
    headlineInsight = {
      severity: 'warning',
      text: txt.headline.costMissing,
      actionPath: '/growth-engine',
    };
  } else if (weekly.revenueDeltaPct !== null && weekly.revenueDeltaPct > 3) {
    headlineInsight = {
      severity: 'positive',
      text: txt.headline.salesUp(round1(weekly.revenueDeltaPct)),
      actionPath: '/growth-engine',
    };
  } else if (weekly.revenueDeltaPct !== null && weekly.revenueDeltaPct < -3) {
    headlineInsight = {
      severity: 'warning',
      text: txt.headline.salesDown(round1(weekly.revenueDeltaPct)),
      actionPath: '/growth-engine',
    };
  } else {
    headlineInsight = {
      severity: 'positive',
      text: txt.headline.steady,
      actionPath: '/growth-engine',
    };
  }

  const weekOrdersCount = bizSales.filter((s) => {
    const d = resolveSaleDay(s);
    return d >= weekly.weekStartDate && d <= weekly.weekEndDate;
  }).length;
  const prevWeekOrdersCount = bizSales.filter((s) => {
    const d = resolveSaleDay(s);
    return d >= weekly.prevWeekStartDate && d <= weekly.prevWeekEndDate;
  }).length;

  const aiContextSnapshot: Record<string, unknown> = {
    growthEngine: {
      businessName,
      currency,
      dataSufficiency,
      costReliability,
      growthScore: finalScore,
      grade,
      weekRevenue: weekly.totalRevenue,
      prevWeekRevenue: weekly.prevTotalRevenue,
      revenueDeltaPct: weekly.revenueDeltaPct,
      monthRevenue: brain.currentMonth.totalRevenue,
      monthExpenses: brain.currentMonth.expensesTotal,
      monthNetProfit: brain.currentMonth.netProfit,
      overdueCustomerDebtsCount: overdueCustomerDebts.length,
      lowStockCount: lowOrOutCount,
      productsMissingCostCount: productsMissingCost.length,
      topProducts: weekly.topProducts.slice(0, 5).map((p) => ({
        name: p.productName,
        unitsSold: p.unitsSold,
        revenue: p.revenue,
        currentStock: p.currentStock,
      })),
      decliningProducts: weekly.decliningProducts.slice(0, 5).map((p) => ({
        name: p.productName,
        unitsSold: p.unitsSold,
        prevUnitsSold: p.prevUnitsSold,
        deltaPct: p.revenueDeltaPct,
      })),
      restockProducts: weekly.restockProducts.slice(0, 5).map((p) => ({
        name: p.productName,
        currentStock: p.currentStock,
        minThreshold: p.minStockLevel,
        daysOfCover: p.daysOfCover,
      })),
      customerRetention: {
        totalTrackedBuyers: buyerList.length,
        repeatBuyersCount: repeatBuyers.length,
        repeatRatePct,
        coolingCustomersCount: coolingCustomers.length,
      },
    },
  };

  return {
    businessId,
    businessName,
    currency,
    timezone,
    language: lang,
    generatedAtIso: referenceDate.toISOString(),
    dataSufficiency,
    costReliability,
    totalRecordedSalesCount: bizSales.length,
    totalActiveProductsCount: bizProducts.length,
    growthScore: {
      available: scoreAvailable,
      score: finalScore,
      grade,
      trendDirection,
      whatIsImproving,
      whatNeedsAttention,
      factors,
    },
    salesTrend: {
      weekStartDate: weekly.weekStartDate,
      weekEndDate: weekly.weekEndDate,
      currentWeekRevenue: round1(weekly.totalRevenue),
      prevWeekRevenue: round1(weekly.prevTotalRevenue),
      revenueDeltaPct: weekly.revenueDeltaPct !== null ? round1(weekly.revenueDeltaPct) : null,
      currentWeekOrders: weekOrdersCount,
      prevWeekOrders: prevWeekOrdersCount,
      monthRevenue: round1(brain.currentMonth.totalRevenue),
      dailySeries: (weekly.dailyComparison || []).map((d) => ({
        date: d.dateKey,
        currentRevenue: round1(d.revenue),
        prevRevenue: round1(d.prevRevenue),
      })),
    },
    headlineInsight,
    coachInsights,
    productOpportunities: {
      bestSelling: weekly.topProducts.slice(0, 8),
      declining: weekly.decliningProducts.slice(0, 8),
      restock: weekly.restockProducts.slice(0, 8),
    },
    customerRetention: {
      hasEnoughData: buyerList.length >= 1,
      totalTrackedBuyers: buyerList.length,
      repeatBuyersCount: repeatBuyers.length,
      repeatRatePct,
      activeCustomersCount: buyerList.filter((b) => b.status === 'active').length,
      coolingCustomersCount: coolingCustomers.length,
      topRepeatCustomers: repeatBuyers.slice(0, 8),
      coolingCustomers: coolingCustomers.slice(0, 6),
      suggestions: retentionSuggestions,
    },
    weeklyChallenges,
    challengesCompletedCount: weeklyChallenges.filter((c) => c.status === 'completed').length,
    challengesTotalCount: weeklyChallenges.length,
    aiContextSnapshot,
  };
}
