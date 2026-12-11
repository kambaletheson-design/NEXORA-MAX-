import type { BusinessAnalytics } from '../src/lib/analytics.js';
import type {
  BusinessNotification,
  Customer,
  Expense,
  Income,
  MarketplaceOrder,
  Product,
  Sale,
  Shipment,
  SupportedLanguage,
} from '../src/types/domain.js';
import { getLocalizedStatusLabel, getStatusMeta } from './nexoraTrackEngine.js';

export interface TodayPerformanceSummary {
  todayDate: string;
  todaySalesRevenue: number;
  todaySalesCount: number;
  todayExpensesTotal: number;
  todayOtherIncome: number;
  todayEstimatedProfit: number;
  availableStockUnits: number;
  activeProductCount: number;
}

export type ActivityItemKind =
  | 'sale'
  | 'customer'
  | 'order'
  | 'inventory'
  | 'shipment'
  | 'expense'
  | 'notification';

export interface ActivityFeedItem {
  id: string;
  kind: ActivityItemKind;
  title: string;
  description: string;
  metaLabel: string;
  amountDisplay?: string;
  amountPositive?: boolean;
  dateStr: string;
  sortKey: string;
  route: string;
  saleId?: string;
  trackingCode?: string;
}

export interface GroundedInsightCard {
  id: string;
  title: string;
  detail: string;
  metric?: string;
  route: string;
  ctaLabel: string;
  tone: 'neutral' | 'positive' | 'warning';
}

export interface GlobalSearchResult {
  id: string;
  kind: 'product' | 'sale' | 'customer' | 'shipment' | 'order' | 'expense';
  title: string;
  subtitle: string;
  route: string;
}

function toIsoSortKey(val: unknown, fallbackDate: string): string {
  if (!val) return `${fallbackDate}T00:00:00.000Z`;
  if (typeof val === 'string') return val;
  if (typeof val === 'number') return new Date(val).toISOString();
  if (typeof val === 'object' && val !== null) {
    const maybe = val as { toDate?: () => Date; seconds?: number };
    if (typeof maybe.toDate === 'function') {
      try {
        return maybe.toDate().toISOString();
      } catch {
        return `${fallbackDate}T00:00:00.000Z`;
      }
    }
    if (typeof maybe.seconds === 'number') {
      return new Date(maybe.seconds * 1000).toISOString();
    }
  }
  return `${fallbackDate}T00:00:00.000Z`;
}

export function computeTodayPerformance(params: {
  sales: Sale[];
  expenses: Expense[];
  incomes: Income[];
  products: Product[];
  todayBizDate: string;
}): TodayPerformanceSummary {
  const { sales, expenses, incomes, products, todayBizDate } = params;

  const todaySales = sales.filter((s) => (s.saleDate || '').slice(0, 10) === todayBizDate);
  const todayExpenses = expenses.filter((e) => (e.expenseDate || '').slice(0, 10) === todayBizDate);
  const todayIncomes = incomes.filter((i) => (i.incomeDate || '').slice(0, 10) === todayBizDate);

  const todaySalesRevenue = todaySales.reduce((sum, s) => sum + Number(s.totalAmount || 0), 0);
  const todaySalesCogs = todaySales.reduce((sum, s) => sum + Number(s.totalCost || 0), 0);
  const todayExpensesTotal = todayExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const todayOtherIncome = todayIncomes.reduce((sum, i) => sum + Number(i.amount || 0), 0);

  const todayEstimatedProfit =
    todaySalesRevenue + todayOtherIncome - todaySalesCogs - todayExpensesTotal;

  const activeProducts = products.filter((p) => p.status !== 'archived');
  const availableStockUnits = activeProducts.reduce(
    (sum, p) => sum + Math.max(0, Number(p.quantity || 0)),
    0,
  );

  return {
    todayDate: todayBizDate,
    todaySalesRevenue,
    todaySalesCount: todaySales.length,
    todayExpensesTotal,
    todayOtherIncome,
    todayEstimatedProfit,
    availableStockUnits,
    activeProductCount: activeProducts.length,
  };
}

export function buildRecentActivityFeed(params: {
  sales: Sale[];
  customers: Customer[];
  marketplaceOrders: MarketplaceOrder[];
  products: Product[];
  shipments: Shipment[];
  expenses: Expense[];
  businessNotifications: BusinessNotification[];
  formatMoney: (amount: number, txCurrency?: Sale['currency']) => string;
  language: SupportedLanguage;
}): ActivityFeedItem[] {
  const {
    sales,
    customers,
    marketplaceOrders,
    products,
    shipments,
    expenses,
    businessNotifications,
    formatMoney,
    language,
  } = params;
  const isSw = language === 'sw';
  const items: ActivityFeedItem[] = [];

  for (const s of sales.slice(0, 25)) {
    const itemsSummary = s.items
      .slice(0, 2)
      .map((i) => `${i.productName} ×${i.quantity}`)
      .join(', ');
    const moreCount = s.items.length > 2 ? ` +${s.items.length - 2}` : '';
    items.push({
      id: `act_sale_${s.id}`,
      kind: 'sale',
      title: `${s.customerName || (isSw ? 'Mteja' : 'Customer')} — ${s.invoiceNumber}`,
      description: itemsSummary
        ? `${itemsSummary}${moreCount}`
        : isSw
          ? 'Mauzo yamekamilika'
          : 'Sale recorded',
      metaLabel: isSw ? 'Mauzo na Ankara' : 'Sale & Invoice',
      amountDisplay: `+${formatMoney(s.totalAmount, s.currency)}`,
      amountPositive: true,
      dateStr: s.saleDate,
      sortKey: toIsoSortKey(s.createdAt, s.saleDate || '1970-01-01'),
      route: '/sales',
      saleId: s.id,
    });
  }

  for (const c of customers.slice(0, 15)) {
    const dateFallback = '2026-01-01';
    items.push({
      id: `act_cust_${c.id}`,
      kind: 'customer',
      title: c.name,
      description:
        [c.phone, c.location, c.email].filter(Boolean).join(' · ') ||
        (isSw ? 'Mteja amesajiliwa kwenye CRM' : 'Customer added to CRM'),
      metaLabel: isSw ? 'Mteja Mpya' : 'Customer',
      dateStr: toIsoSortKey(c.createdAt, dateFallback).slice(0, 10),
      sortKey: toIsoSortKey(c.createdAt, dateFallback),
      route: '/crm',
    });
  }

  for (const o of marketplaceOrders.slice(0, 15)) {
    items.push({
      id: `act_ord_${o.id}`,
      kind: 'order',
      title: `${o.productTitle} (${o.orderNumber})`,
      description: `${o.buyerName} · ${o.quantity} ${isSw ? 'vipimo' : 'units'} · ${o.orderStatus}`,
      metaLabel: isSw ? 'Oda ya Soko la B2B' : 'Marketplace Order',
      amountDisplay: formatMoney(o.totalAmount, o.currency),
      amountPositive: true,
      dateStr: o.orderDate,
      sortKey: toIsoSortKey(o.createdAt, o.orderDate || '1970-01-01'),
      route: '/marketplace?tab=orders',
    });
  }

  for (const p of products.filter((prod) => prod.status !== 'archived').slice(0, 15)) {
    const sortKey = toIsoSortKey(p.updatedAt || p.createdAt, '2026-01-01');
    const lowStock = p.quantity <= p.minStockLevel;
    items.push({
      id: `act_inv_${p.id}`,
      kind: 'inventory',
      title: `${p.name} (${p.sku})`,
      description: lowStock
        ? isSw
          ? `Stoo iko chini: ${p.quantity} ${p.unit} zimebaki (kiwango ${p.minStockLevel})`
          : `Low stock alert: ${p.quantity} ${p.unit} left (min ${p.minStockLevel})`
        : isSw
          ? `Stoo iliyopo: ${p.quantity} ${p.unit} · Bei ${formatMoney(p.sellingPrice)}`
          : `In stock: ${p.quantity} ${p.unit} · Price ${formatMoney(p.sellingPrice)}`,
      metaLabel: isSw ? 'Stoo na Bidhaa' : 'Inventory Update',
      dateStr: sortKey.slice(0, 10),
      sortKey,
      route: '/inventory',
    });
  }

  for (const shp of shipments.slice(0, 20)) {
    const meta = getStatusMeta(shp.status);
    items.push({
      id: `act_shp_${shp.id}`,
      kind: 'shipment',
      title: `${shp.trackingCode} · ${shp.origin} → ${shp.destination}`,
      description: `${shp.cargoDescription} · ${getLocalizedStatusLabel(meta, language)}${
        shp.latestLocation ? ` (${shp.latestLocation})` : ''
      }`,
      metaLabel: 'NEXORA TRACK',
      dateStr: shp.scheduledDate,
      sortKey: toIsoSortKey(shp.updatedAt || shp.createdAt, shp.scheduledDate || '1970-01-01'),
      route: `/logistics?track=${encodeURIComponent(shp.trackingCode)}`,
      trackingCode: shp.trackingCode,
    });
  }

  for (const exp of expenses.slice(0, 15)) {
    items.push({
      id: `act_exp_${exp.id}`,
      kind: 'expense',
      title: exp.title,
      description: exp.vendor
        ? `${exp.vendor} · ${exp.category.replace(/_/g, ' ')}`
        : exp.category.replace(/_/g, ' '),
      metaLabel: isSw ? 'Matumizi' : 'Expense',
      amountDisplay: `-${formatMoney(exp.amount, exp.currency)}`,
      amountPositive: false,
      dateStr: exp.expenseDate,
      sortKey: toIsoSortKey(exp.createdAt, exp.expenseDate || '1970-01-01'),
      route: '/expenses',
    });
  }

  for (const n of businessNotifications.slice(0, 10)) {
    items.push({
      id: `act_notif_${n.id}`,
      kind: 'notification',
      title: n.title,
      description: n.message,
      metaLabel: isSw ? 'Arifa Muhimu' : 'Business Update',
      dateStr: (n.reportDate || '').slice(0, 10) || toIsoSortKey(n.createdAt, '2026-01-01').slice(0, 10),
      sortKey: toIsoSortKey(n.createdAt, n.reportDate || '2026-01-01'),
      route: n.route || '/notifications',
    });
  }

  items.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  return items;
}

export function buildGroundedGrowthInsights(params: {
  analytics: BusinessAnalytics;
  sales: Sale[];
  shipments: Shipment[];
  customers: Customer[];
  formatMoney: (amount: number, txCurrency?: Sale['currency']) => string;
  language: SupportedLanguage;
}): GroundedInsightCard[] {
  const { analytics, sales, shipments, customers, formatMoney, language } = params;
  const isSw = language === 'sw';
  const cards: GroundedInsightCard[] = [];

  if (analytics.lowStockProducts.length > 0) {
    const urgent = analytics.lowStockProducts[0];
    cards.push({
      id: 'insight_low_stock',
      title: isSw
        ? `${analytics.lowStockProducts.length} bidhaa zinahitaji kuongezwa stoo`
        : `${analytics.lowStockProducts.length} product(s) need restocking`,
      detail: isSw
        ? `"${urgent.name}" imebaki vipimo ${urgent.quantity} ${urgent.unit} (chini ya kiwango cha ${urgent.minStockLevel}).`
        : `"${urgent.name}" has ${urgent.quantity} ${urgent.unit} left (below minimum ${urgent.minStockLevel}).`,
      metric: `${urgent.quantity} ${urgent.unit}`,
      route: '/inventory',
      ctaLabel: isSw ? 'Kagua Stoo' : 'Restock Inventory',
      tone: 'warning',
    });
  }

  const unpaidSales = sales.filter((s) => s.balanceDue > 0);
  if (unpaidSales.length > 0 && analytics.outstandingDebts > 0) {
    cards.push({
      id: 'insight_debts',
      title: isSw ? 'Madeni ya wateja yanayosubiri malipo' : 'Customer balances ready to collect',
      detail: isSw
        ? `Ankara ${unpaidSales.length} bado zina salio la jumla ${formatMoney(analytics.outstandingDebts)}.`
        : `${unpaidSales.length} open invoice(s) total ${formatMoney(analytics.outstandingDebts)} in receivables.`,
      metric: formatMoney(analytics.outstandingDebts),
      route: '/sales',
      ctaLabel: isSw ? 'Rekodi Malipo' : 'Collect Payments',
      tone: 'warning',
    });
  }

  if (analytics.topProducts.length > 0) {
    const top = analytics.topProducts[0];
    cards.push({
      id: 'insight_top_seller',
      title: isSw ? `Bidhaa kinara: ${top.name}` : `Top-performing product: ${top.name}`,
      detail: isSw
        ? `Imeuza vipimo ${top.unitsSold} na kuingiza ${formatMoney(top.revenue)}. Hakikisha haikosekani stoo.`
        : `Generated ${formatMoney(top.revenue)} across ${top.unitsSold} units sold in this period.`,
      metric: formatMoney(top.revenue),
      route: '/sales',
      ctaLabel: isSw ? 'Tazama Mauzo' : 'View Sales',
      tone: 'positive',
    });
  }

  const delayedOrFailed = shipments.filter((s) => {
    const code = getStatusMeta(s.status).code;
    return code === 'delayed' || code === 'delivery_attempt_failed';
  });
  if (delayedOrFailed.length > 0) {
    cards.push({
      id: 'insight_logistics',
      title: isSw
        ? `Mizigo ${delayedOrFailed.length} inahitaji ufuatiliaji`
        : `${delayedOrFailed.length} shipment(s) require attention`,
      detail: isSw
        ? `${delayedOrFailed[0].trackingCode} (${delayedOrFailed[0].origin} → ${delayedOrFailed[0].destination}) imeripoti kuchelewa.`
        : `${delayedOrFailed[0].trackingCode} (${delayedOrFailed[0].origin} → ${delayedOrFailed[0].destination}) needs status follow-up.`,
      metric: delayedOrFailed[0].trackingCode,
      route: `/logistics?track=${encodeURIComponent(delayedOrFailed[0].trackingCode)}`,
      ctaLabel: isSw ? 'Fungua NEXORA TRACK' : 'Open NEXORA TRACK',
      tone: 'warning',
    });
  }

  if (cards.length === 0) {
    if (analytics.activeProductCount === 0) {
      cards.push({
        id: 'insight_start_inv',
        title: isSw ? 'Anza kwa kuongeza bidhaa yako ya kwanza' : 'Add your first product to begin',
        detail: isSw
          ? 'Weka bidhaa stoo ili mauzo, faida na tahadhari za stoo ndogo zianze kufanya kazi moja kwa moja.'
          : 'Cataloging your first item unlocks automatic stock deduction, profit tracking, and low-stock alerts.',
        route: '/inventory?new=1',
        ctaLabel: isSw ? 'Ongeza Bidhaa' : 'Add Product',
        tone: 'neutral',
      });
    } else if (customers.length === 0) {
      cards.push({
        id: 'insight_start_crm',
        title: isSw ? 'Jenga orodha yako ya wateja' : 'Build your customer directory',
        detail: isSw
          ? 'Sajili wateja wako wa kudumu ili kufuatilia historia ya manunuzi na vikomo vya mikopo kwa urahisi.'
          : 'Saving repeat buyers helps track order frequency, credit limits, and outstanding payments.',
        route: '/crm?new=1',
        ctaLabel: isSw ? 'Ongeza Mteja' : 'Add Customer',
        tone: 'neutral',
      });
    } else {
      cards.push({
        id: 'insight_all_healthy',
        title: isSw ? 'Biashara iko katika hali nzuri' : 'Operations look steady',
        detail: isSw
          ? `Una bidhaa ${analytics.activeProductCount} hai na wateja ${customers.length}. Muulize NEXORA AI uchambuzi wa ukuaji.`
          : `You have ${analytics.activeProductCount} active products and ${customers.length} customers. Ask NEXORA AI for tailored growth ideas.`,
        route: '/ai',
        ctaLabel: isSw ? 'Uliza NEXORA AI' : 'Open AI Assistant',
        tone: 'positive',
      });
    }
  }

  return cards.slice(0, 4);
}

export function searchWorkspaceRecords(params: {
  query: string;
  products: Product[];
  sales: Sale[];
  customers: Customer[];
  shipments: Shipment[];
  marketplaceOrders: MarketplaceOrder[];
  expenses: Expense[];
  formatMoney: (amount: number, txCurrency?: Sale['currency']) => string;
  language: SupportedLanguage;
}): GlobalSearchResult[] {
  const q = params.query.trim().toLowerCase();
  if (!q) return [];
  const isSw = params.language === 'sw';
  const results: GlobalSearchResult[] = [];

  for (const p of params.products) {
    if (p.status === 'archived') continue;
    if (
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q)
    ) {
      results.push({
        id: `srch_p_${p.id}`,
        kind: 'product',
        title: p.name,
        subtitle: `${p.sku} · ${p.quantity} ${p.unit} · ${params.formatMoney(p.sellingPrice)}`,
        route: '/inventory',
      });
    }
    if (results.length >= 16) break;
  }

  for (const s of params.sales) {
    if (
      s.invoiceNumber.toLowerCase().includes(q) ||
      s.customerName.toLowerCase().includes(q) ||
      (s.customerPhone || '').toLowerCase().includes(q)
    ) {
      results.push({
        id: `srch_s_${s.id}`,
        kind: 'sale',
        title: `${s.invoiceNumber} — ${s.customerName}`,
        subtitle: `${s.saleDate} · ${params.formatMoney(s.totalAmount, s.currency)}`,
        route: '/sales',
      });
    }
    if (results.length >= 16) break;
  }

  for (const c of params.customers) {
    if (
      c.name.toLowerCase().includes(q) ||
      (c.phone || '').toLowerCase().includes(q) ||
      (c.location || '').toLowerCase().includes(q)
    ) {
      results.push({
        id: `srch_c_${c.id}`,
        kind: 'customer',
        title: c.name,
        subtitle: [c.phone, c.location].filter(Boolean).join(' · ') || (isSw ? 'Mteja' : 'Customer'),
        route: '/crm',
      });
    }
    if (results.length >= 16) break;
  }

  for (const shp of params.shipments) {
    if (
      shp.trackingCode.toLowerCase().includes(q) ||
      shp.cargoDescription.toLowerCase().includes(q) ||
      shp.origin.toLowerCase().includes(q) ||
      shp.destination.toLowerCase().includes(q)
    ) {
      const meta = getStatusMeta(shp.status);
      results.push({
        id: `srch_shp_${shp.id}`,
        kind: 'shipment',
        title: `${shp.trackingCode} · ${shp.cargoDescription}`,
        subtitle: `${shp.origin} → ${shp.destination} · ${getLocalizedStatusLabel(meta, params.language)}`,
        route: `/logistics?track=${encodeURIComponent(shp.trackingCode)}`,
      });
    }
    if (results.length >= 16) break;
  }

  for (const ord of params.marketplaceOrders) {
    if (
      ord.orderNumber.toLowerCase().includes(q) ||
      ord.productTitle.toLowerCase().includes(q) ||
      ord.buyerName.toLowerCase().includes(q)
    ) {
      results.push({
        id: `srch_ord_${ord.id}`,
        kind: 'order',
        title: `${ord.orderNumber} · ${ord.productTitle}`,
        subtitle: `${ord.buyerName} · ${params.formatMoney(ord.totalAmount, ord.currency)}`,
        route: '/marketplace?tab=orders',
      });
    }
    if (results.length >= 16) break;
  }

  for (const exp of params.expenses) {
    if (exp.title.toLowerCase().includes(q) || (exp.vendor || '').toLowerCase().includes(q)) {
      results.push({
        id: `srch_exp_${exp.id}`,
        kind: 'expense',
        title: exp.title,
        subtitle: `${exp.expenseDate} · ${params.formatMoney(exp.amount, exp.currency)}`,
        route: '/expenses',
      });
    }
    if (results.length >= 16) break;
  }

  return results.slice(0, 12);
}
