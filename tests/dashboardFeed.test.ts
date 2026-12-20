import assert from 'node:assert/strict';
import {
  buildGroundedGrowthInsights,
  buildRecentActivityFeed,
  computeTodayPerformance,
  searchWorkspaceRecords,
} from '../shared/dashboardFeed.js';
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
} from '../src/types/domain.js';

const fmt = (amount: number) => `TSh ${Math.round(amount).toLocaleString('en-US')}`;

const sampleProducts: Product[] = [
  {
    id: 'prod_1',
    businessId: 'biz_1',
    ownerId: 'uid_1',
    createdBy: 'uid_1',
    sku: 'SKU-101',
    name: 'Arabica Coffee Beans',
    category: 'Beverages',
    unit: 'kg',
    costPrice: 8000,
    sellingPrice: 12000,
    quantity: 4,
    minStockLevel: 10,
    status: 'active',
    updatedAt: '2026-11-21T09:00:00.000Z',
  },
  {
    id: 'prod_2',
    businessId: 'biz_1',
    ownerId: 'uid_1',
    createdBy: 'uid_1',
    sku: 'SKU-102',
    name: 'Maize Flour 25kg',
    category: 'Grains',
    unit: 'bags',
    costPrice: 30000,
    sellingPrice: 40000,
    quantity: 20,
    minStockLevel: 5,
    status: 'active',
    updatedAt: '2026-11-20T08:00:00.000Z',
  },
  {
    id: 'prod_arch',
    businessId: 'biz_1',
    ownerId: 'uid_1',
    createdBy: 'uid_1',
    sku: 'SKU-OLD',
    name: 'Archived Item',
    category: 'Misc',
    unit: 'pcs',
    costPrice: 100,
    sellingPrice: 200,
    quantity: 99,
    minStockLevel: 1,
    status: 'archived',
  },
];

const sampleSales: Sale[] = [
  {
    id: 'sale_1',
    businessId: 'biz_1',
    ownerId: 'uid_1',
    createdBy: 'uid_1',
    invoiceNumber: 'INV-1001',
    customerName: 'Amina Hassan',
    customerPhone: '+255712000111',
    items: [
      {
        productId: 'prod_2',
        productName: 'Maize Flour 25kg',
        sku: 'SKU-102',
        unit: 'bags',
        quantity: 2,
        unitPrice: 40000,
        costPrice: 30000,
        lineTotal: 80000,
      },
    ],
    subtotal: 80000,
    taxAmount: 0,
    discountAmount: 0,
    totalAmount: 80000,
    totalCost: 60000,
    amountPaid: 50000,
    balanceDue: 30000,
    paymentMethod: 'mobile_money',
    paymentStatus: 'partial',
    currency: 'TZS',
    saleDate: '2026-11-21',
    createdAt: '2026-11-21T10:15:00.000Z',
  },
  {
    id: 'sale_old',
    businessId: 'biz_1',
    ownerId: 'uid_1',
    createdBy: 'uid_1',
    invoiceNumber: 'INV-0999',
    customerName: 'Old Buyer',
    items: [],
    subtotal: 10000,
    taxAmount: 0,
    discountAmount: 0,
    totalAmount: 10000,
    totalCost: 6000,
    amountPaid: 10000,
    balanceDue: 0,
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    currency: 'TZS',
    saleDate: '2026-11-18',
    createdAt: '2026-11-18T11:00:00.000Z',
  },
];

const sampleExpenses: Expense[] = [
  {
    id: 'exp_1',
    businessId: 'biz_1',
    ownerId: 'uid_1',
    createdBy: 'uid_1',
    title: 'Fuel & Dispatch',
    category: 'transport',
    amount: 15000,
    paymentMethod: 'cash',
    currency: 'TZS',
    vendor: 'Lake Oil',
    expenseDate: '2026-11-21',
    createdAt: '2026-11-21T08:30:00.000Z',
  },
];

const sampleIncomes: Income[] = [
  {
    id: 'inc_1',
    businessId: 'biz_1',
    ownerId: 'uid_1',
    createdBy: 'uid_1',
    title: 'Delivery Commission',
    source: 'commission',
    amount: 10000,
    paymentMethod: 'mobile_money',
    currency: 'TZS',
    incomeDate: '2026-11-21',
  },
];

const sampleCustomers: Customer[] = [
  {
    id: 'cust_1',
    businessId: 'biz_1',
    ownerId: 'uid_1',
    createdBy: 'uid_1',
    name: 'Amina Hassan',
    phone: '+255712000111',
    location: 'Arusha',
    creditLimit: 200000,
    createdAt: '2026-11-21T07:00:00.000Z',
  },
];

const sampleShipments: Shipment[] = [
  {
    id: 'shp_1',
    businessId: 'biz_1',
    ownerId: 'uid_1',
    createdBy: 'uid_1',
    trackingCode: 'NXR-2026-000001',
    cargoDescription: 'Coffee Sacks',
    weightKg: 350,
    origin: 'Arusha Depot',
    destination: 'Dar Port',
    status: 'delayed',
    latestLocation: 'Morogoro Check',
    deliveryFee: 120000,
    currency: 'TZS',
    scheduledDate: '2026-11-21',
    updatedAt: '2026-11-21T11:30:00.000Z',
  },
];

const sampleOrders: MarketplaceOrder[] = [
  {
    id: 'ord_1',
    businessId: 'biz_1',
    ownerId: 'uid_1',
    createdBy: 'uid_1',
    orderNumber: 'B2B-201',
    listingId: 'lst_1',
    productTitle: 'Green Tea Crates',
    buyerName: 'Kilimanjaro Traders',
    supplierName: 'Moshi Estate',
    quantity: 12,
    unitPrice: 20000,
    totalAmount: 240000,
    currency: 'TZS',
    paymentStatus: 'pending',
    orderStatus: 'confirmed',
    orderDate: '2026-11-21',
    createdAt: '2026-11-21T09:45:00.000Z',
  },
];

const sampleNotifications: BusinessNotification[] = [
  {
    id: 'notif_1',
    businessId: 'biz_1',
    ownerId: 'uid_1',
    reportId: 'rep_1',
    category: 'low_stock',
    severity: 'warning',
    title: 'Low stock alert',
    message: 'Arabica Coffee Beans dropped below threshold.',
    reportDate: '2026-11-21',
    isRead: false,
    pushDelivered: false,
    route: '/inventory',
    createdAt: '2026-11-21T06:00:00.000Z',
  },
];

// 1. Today's Performance calculations (excludes archived products and non-today records)
const todayPerf = computeTodayPerformance({
  sales: sampleSales,
  expenses: sampleExpenses,
  incomes: sampleIncomes,
  products: sampleProducts,
  todayBizDate: '2026-11-21',
});

assert.equal(todayPerf.todaySalesRevenue, 80000);
assert.equal(todayPerf.todaySalesCount, 1);
assert.equal(todayPerf.todayExpensesTotal, 15000);
assert.equal(todayPerf.todayOtherIncome, 10000);
// 80000 + 10000 - 60000 COGS - 15000 Expense = 15000
assert.equal(todayPerf.todayEstimatedProfit, 15000);
assert.equal(todayPerf.availableStockUnits, 24);
assert.equal(todayPerf.activeProductCount, 2);

// 2. Chronological activity feed across all modules (2 sales + 1 customer + 1 order + 2 products + 1 shipment + 1 expense + 1 notif = 9)
const feedEn = buildRecentActivityFeed({
  sales: sampleSales,
  customers: sampleCustomers,
  marketplaceOrders: sampleOrders,
  products: sampleProducts,
  shipments: sampleShipments,
  expenses: sampleExpenses,
  businessNotifications: sampleNotifications,
  formatMoney: fmt,
  language: 'en',
});

assert.equal(feedEn.length, 9);
assert.equal(feedEn[0].id, 'act_shp_shp_1');
assert.equal(feedEn[0].kind, 'shipment');
assert.equal(feedEn[0].trackingCode, 'NXR-2026-000001');
assert.equal(feedEn[1].id, 'act_sale_sale_1');
assert.equal(feedEn[1].saleId, 'sale_1');
assert.equal(feedEn[1].amountPositive, true);

const expItem = feedEn.find((item) => item.kind === 'expense');
assert.ok(expItem);
assert.equal(expItem.amountPositive, false);
assert.ok(expItem.amountDisplay?.startsWith('-'));

// Swahili translation branch check
const feedSw = buildRecentActivityFeed({
  sales: sampleSales,
  customers: sampleCustomers,
  marketplaceOrders: sampleOrders,
  products: sampleProducts,
  shipments: sampleShipments,
  expenses: sampleExpenses,
  businessNotifications: sampleNotifications,
  formatMoney: fmt,
  language: 'sw',
});
assert.equal(feedSw[1].metaLabel, 'Mauzo na Ankara');

// 3. Grounded growth insights (data-driven vs empty onboarding fallback)
const analyticsFixture: BusinessAnalytics = {
  salesRevenue: 90000,
  otherIncomeTotal: 10000,
  revenue: 100000,
  cashCollected: 70000,
  cogs: 66000,
  grossProfit: 24000,
  expensesTotal: 15000,
  operatingExpensesTotal: 15000,
  inventoryPurchaseExpensesTotal: 0,
  purchasesTotal: 0,
  netProfit: 19000,
  profitMarginPct: 19,
  outstandingDebts: 30000,
  stockCostValue: 632000,
  stockRetailValue: 848000,
  salesCount: 2,
  activeProductCount: 2,
  lowStockProducts: [sampleProducts[0]],
  topProducts: [
    {
      productId: 'prod_2',
      name: 'Maize Flour 25kg',
      sku: 'SKU-102',
      unitsSold: 2,
      revenue: 80000,
      currentStock: 20,
    },
  ],
  expenseByCategory: [],
  trendSeries: [],
  filteredSales: sampleSales,
  filteredIncomes: sampleIncomes,
  filteredExpenses: sampleExpenses,
};

const activeInsights = buildGroundedGrowthInsights({
  analytics: analyticsFixture,
  sales: sampleSales,
  shipments: sampleShipments,
  customers: sampleCustomers,
  formatMoney: fmt,
  language: 'en',
});

assert.equal(activeInsights.length, 4);
assert.equal(activeInsights[0].id, 'insight_low_stock');
assert.equal(activeInsights[1].id, 'insight_debts');
assert.equal(activeInsights[2].id, 'insight_top_seller');
assert.equal(activeInsights[3].id, 'insight_logistics');

const emptyInsights = buildGroundedGrowthInsights({
  analytics: {
    ...analyticsFixture,
    activeProductCount: 0,
    lowStockProducts: [],
    topProducts: [],
    outstandingDebts: 0,
  },
  sales: [],
  shipments: [],
  customers: [],
  formatMoney: fmt,
  language: 'en',
});
assert.equal(emptyInsights.length, 1);
assert.equal(emptyInsights[0].id, 'insight_start_inv');
assert.equal(emptyInsights[0].route, '/inventory?new=1');

// 4. Global workspace search across products, sales, customers, shipments, orders, expenses
const prodMatches = searchWorkspaceRecords({
  query: 'arabica',
  products: sampleProducts,
  sales: sampleSales,
  customers: sampleCustomers,
  shipments: sampleShipments,
  marketplaceOrders: sampleOrders,
  expenses: sampleExpenses,
  formatMoney: fmt,
  language: 'en',
});
assert.equal(prodMatches.length, 1);
assert.equal(prodMatches[0].kind, 'product');
assert.equal(prodMatches[0].route, '/inventory');

const archivedMatches = searchWorkspaceRecords({
  query: 'Archived Item',
  products: sampleProducts,
  sales: sampleSales,
  customers: sampleCustomers,
  shipments: sampleShipments,
  marketplaceOrders: sampleOrders,
  expenses: sampleExpenses,
  formatMoney: fmt,
  language: 'en',
});
assert.equal(archivedMatches.length, 0);

const trackMatches = searchWorkspaceRecords({
  query: 'NXR-2026-000001',
  products: sampleProducts,
  sales: sampleSales,
  customers: sampleCustomers,
  shipments: sampleShipments,
  marketplaceOrders: sampleOrders,
  expenses: sampleExpenses,
  formatMoney: fmt,
  language: 'en',
});
assert.equal(trackMatches.length, 1);
assert.equal(trackMatches[0].kind, 'shipment');
assert.equal(trackMatches[0].route, '/logistics?track=NXR-2026-000001');

const multiMatches = searchWorkspaceRecords({
  query: 'Amina',
  products: sampleProducts,
  sales: sampleSales,
  customers: sampleCustomers,
  shipments: sampleShipments,
  marketplaceOrders: sampleOrders,
  expenses: sampleExpenses,
  formatMoney: fmt,
  language: 'en',
});
assert.equal(multiMatches.length, 2);
assert.ok(multiMatches.some((r) => r.kind === 'sale'));
assert.ok(multiMatches.some((r) => r.kind === 'customer'));

console.log('dashboardFeed tests passed!');
