import assert from 'node:assert/strict';
import {
  buildLiveBusinessInfoCenter,
  computeWeeklyProductsAnalysis,
} from '../shared/weeklyProductsEngine.js';
import type {
  BusinessNotification,
  Customer,
  DebtPaymentRecord,
  DebtRecord,
  Expense,
  Product,
  Purchase,
  Sale,
  StockMovementRecord,
} from '../src/types/domain.js';

function makeSale(partial: Partial<Sale> & Pick<Sale, 'id' | 'businessId' | 'saleDate' | 'totalAmount'>): Sale {
  return {
    ownerId: 'u1',
    createdBy: 'u1',
    invoiceNumber: `INV-${partial.id}`,
    customerName: 'Walk-in',
    items: [],
    subtotal: partial.totalAmount,
    taxAmount: 0,
    discountAmount: 0,
    totalCost: 0,
    amountPaid: partial.totalAmount,
    balanceDue: 0,
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    ...partial,
  };
}

function makeProduct(partial: Partial<Product> & Pick<Product, 'id' | 'businessId' | 'name'>): Product {
  return {
    ownerId: 'u1',
    createdBy: 'u1',
    sku: partial.id.toUpperCase(),
    category: 'General',
    unit: 'pcs',
    costPrice: 500,
    sellingPrice: 1000,
    quantity: 10,
    minStockLevel: 5,
    status: 'active',
    ...partial,
  };
}

// Reference date: Wednesday 2026-12-09 (Week: 2026-12-07 Mon .. 2026-12-13 Sun; Prev: 2026-11-30 .. 2026-12-06)
const refDate = new Date('2026-12-09T10:00:00Z');

// 1. Multi-business isolation + ranking + declining + restock detection
const products: Product[] = [
  makeProduct({ id: 'p-rice', businessId: 'biz-a', name: 'Rice 5kg', quantity: 4, minStockLevel: 10 }),
  makeProduct({ id: 'p-oil', businessId: 'biz-a', name: 'Cooking Oil', quantity: 30, minStockLevel: 5 }),
  makeProduct({ id: 'p-sugar', businessId: 'biz-a', name: 'Sugar 1kg', quantity: 0, minStockLevel: 8 }),
  makeProduct({ id: 'p-other', businessId: 'biz-b', name: 'Business B Item', quantity: 2, minStockLevel: 5 }),
];

const sales: Sale[] = [
  // Current week biz-a
  makeSale({
    id: 's1',
    businessId: 'biz-a',
    saleDate: '2026-12-08',
    totalAmount: 100_000,
    items: [
      { productId: 'p-rice', sku: 'P-RICE', productName: 'Rice 5kg', unit: 'pcs', quantity: 10, unitPrice: 8000, costPrice: 5000, lineTotal: 80_000 },
      { productId: 'p-oil', sku: 'P-OIL', productName: 'Cooking Oil', unit: 'pcs', quantity: 2, unitPrice: 10000, costPrice: 7000, lineTotal: 20_000 },
    ],
  }),
  // Previous week biz-a (Oil was much higher -> declining!)
  makeSale({
    id: 's2',
    businessId: 'biz-a',
    saleDate: '2026-12-02',
    totalAmount: 110_000,
    items: [
      { productId: 'p-rice', sku: 'P-RICE', productName: 'Rice 5kg', unit: 'pcs', quantity: 5, unitPrice: 8000, costPrice: 5000, lineTotal: 40_000 },
      { productId: 'p-oil', sku: 'P-OIL', productName: 'Cooking Oil', unit: 'pcs', quantity: 7, unitPrice: 10000, costPrice: 7000, lineTotal: 70_000 },
    ],
  }),
  // Business B sale (MUST NOT leak into biz-a)
  makeSale({
    id: 's3',
    businessId: 'biz-b',
    saleDate: '2026-12-08',
    totalAmount: 999_999,
    items: [
      { productId: 'p-other', sku: 'P-OTHER', productName: 'Business B Item', unit: 'pcs', quantity: 50, unitPrice: 20000, costPrice: 10000, lineTotal: 999_999 },
    ],
  }),
];

const analysis = computeWeeklyProductsAnalysis({
  businessId: 'biz-a',
  timezone: 'Africa/Dar_es_Salaam',
  sales,
  products,
  weekOffset: 0,
  referenceDate: refDate,
});

assert.equal(analysis.weekStartDate, '2026-12-07');
assert.equal(analysis.weekEndDate, '2026-12-13');
assert.equal(analysis.prevWeekStartDate, '2026-11-30');
assert.equal(analysis.prevWeekEndDate, '2026-12-06');
assert.equal(analysis.totalRevenue, 100_000);
assert.equal(analysis.prevTotalRevenue, 110_000);
assert.equal(analysis.totalUnitsSold, 12);
assert.equal(analysis.topProducts[0].productId, 'p-rice');
assert.equal(analysis.topProducts[0].rank, 1);
assert.equal(analysis.topProducts[0].prevRank, 2);
assert.equal(analysis.topProducts[0].rankDelta, 1);
assert.equal(analysis.topProducts[0].trend, 'rising');
assert.equal(analysis.decliningProducts.length, 1);
assert.equal(analysis.decliningProducts[0].productId, 'p-oil');
assert.equal(analysis.restockProducts.some((p) => p.productId === 'p-sugar' && p.stockStatus === 'out'), true);
assert.equal(analysis.restockProducts.some((p) => p.productId === 'p-rice' && p.stockStatus === 'low'), true);
assert.equal(analysis.restockProducts.some((p) => p.productId === 'p-other'), false);
assert.equal(analysis.dailyComparison.length, 7);
console.log('PASS: weeklyProductsEngine ranking, declining, restock, and multi-business isolation');

// 2. Empty week returns honest zero results (no fake data)
const emptyAnalysis = computeWeeklyProductsAnalysis({
  businessId: 'biz-empty',
  timezone: 'Africa/Dar_es_Salaam',
  sales,
  products,
  weekOffset: 0,
  referenceDate: refDate,
});
assert.equal(emptyAnalysis.hasCurrentSales, false);
assert.equal(emptyAnalysis.totalRevenue, 0);
assert.equal(emptyAnalysis.topProducts.length, 0);
assert.equal(emptyAnalysis.decliningProducts.length, 0);
assert.equal(emptyAnalysis.restockProducts.length, 0);
console.log('PASS: weeklyProductsEngine empty workspace returns zero invented figures');

// 3. Timezone boundary check (2026-12-06T22:30:00Z is Monday 2026-12-07 01:30 in Africa/Dar_es_Salaam!)
const midnightSale = makeSale({
  id: 's-tz',
  businessId: 'biz-tz',
  saleDate: '',
  totalAmount: 50_000,
  createdAt: '2026-12-06T22:30:00Z',
  items: [
    { productId: 'p-tz', sku: 'TZ1', productName: 'TZ Product', unit: 'pcs', quantity: 1, unitPrice: 50_000, costPrice: 20_000, lineTotal: 50_000 },
  ],
});
const tzEat = computeWeeklyProductsAnalysis({
  businessId: 'biz-tz',
  timezone: 'Africa/Dar_es_Salaam',
  sales: [midnightSale],
  products: [],
  weekOffset: 0,
  referenceDate: refDate,
});
assert.equal(tzEat.totalRevenue, 50_000);
assert.equal(tzEat.dailyComparison[0].revenue, 50_000); // Monday in EAT!
console.log('PASS: weeklyProductsEngine respects Africa/Dar_es_Salaam midnight week boundary');

// 4. Live Business Info Center period filtering, deduplication, and multi-business isolation
const notifications: BusinessNotification[] = [
  {
    id: 'n1',
    ownerId: 'u1',
    businessId: 'biz-a',
    reportId: 'r1',
    reportDate: '2026-12-09',
    category: 'low_stock',
    severity: 'warning',
    title: 'Low stock: Rice 5kg',
    message: 'Only 4 left.',
    route: '/inventory',
    isRead: false,
    pushDelivered: false,
  },
  {
    id: 'n-other',
    ownerId: 'u1',
    businessId: 'biz-b',
    reportId: 'r2',
    reportDate: '2026-12-09',
    category: 'low_stock',
    severity: 'critical',
    title: 'Secret Biz B Alert',
    message: 'Must not show.',
    route: '/inventory',
    isRead: false,
    pushDelivered: false,
  },
];

const debtPayments: DebtPaymentRecord[] = [
  {
    id: 'dp1',
    debtId: 'd1',
    businessId: 'biz-a',
    ownerId: 'u1',
    createdBy: 'u1',
    debtType: 'customer',
    counterpartyName: 'Asha Juma',
    amountPaid: 25_000,
    paymentDate: '2026-12-09',
    paymentMethod: 'mobile_money',
    remainingBalanceAfter: 10_000,
  },
];

const movements: StockMovementRecord[] = [
  {
    id: 'mv1',
    businessId: 'biz-a',
    ownerId: 'u1',
    productId: 'p-rice',
    productName: 'Rice 5kg',
    sku: 'P-RICE',
    movementType: 'adjustment',
    previousQuantity: 10,
    quantityChange: -6,
    newQuantity: 4,
    reason: 'Manual recount',
    actorUid: 'u1',
    actorName: 'Owner',
    requiresApproval: false,
    createdAt: '2026-12-09T08:00:00Z',
  },
];

const customers: Customer[] = [
  { id: 'c1', businessId: 'biz-a', ownerId: 'u1', createdBy: 'u1', name: 'Musa Ali', creditLimit: 0, createdAt: '2026-12-09T07:00:00Z' },
];
const debts: DebtRecord[] = [
  {
    id: 'd1',
    businessId: 'biz-a',
    ownerId: 'u1',
    createdBy: 'u1',
    debtType: 'customer',
    counterpartyName: 'Asha Juma',
    originalAmount: 35_000,
    amountPaid: 25_000,
    remainingBalance: 10_000,
    debtDate: '2026-12-01',
    dueDate: '2026-12-05',
    status: 'partial',
  },
];
const expenses: Expense[] = [];
const purchases: Purchase[] = [];

const infoToday = buildLiveBusinessInfoCenter({
  businessId: 'biz-a',
  timezone: 'Africa/Dar_es_Salaam',
  period: 'today',
  businessNotifications: notifications,
  sales,
  expenses,
  products,
  purchases,
  customers,
  debts,
  debtPayments,
  stockMovements: movements,
  formatMoney: (v) => `TZS ${v.toLocaleString('en-US')}`,
  language: 'sw',
  referenceDate: refDate,
});

assert.equal(infoToday.unreadPersistedCount, 1);
assert.equal(infoToday.overdueDebtsCount, 1);
assert.equal(infoToday.openCustomerDebtsTotal, 10_000);
assert.equal(infoToday.lowStockCount, 2); // p-rice + p-sugar
assert.equal(infoToday.items.some((i) => i.id === 'n-other'), false);
assert.equal(infoToday.items.some((i) => i.category === 'debts' && i.id === 'evt_dp_dp1'), true);
assert.equal(infoToday.items.some((i) => i.category === 'inventory' && i.id === 'evt_mv_mv1'), true);
assert.equal(infoToday.items.some((i) => i.category === 'customers' && i.id === 'evt_cust_c1'), true);
assert.equal(infoToday.periodSalesRevenue, 0); // s1 was on 2026-12-08 (yesterday)

const infoWeek = buildLiveBusinessInfoCenter({
  businessId: 'biz-a',
  timezone: 'Africa/Dar_es_Salaam',
  period: 'week',
  businessNotifications: notifications,
  sales,
  expenses,
  products,
  purchases,
  customers,
  debts,
  debtPayments,
  stockMovements: movements,
  formatMoney: (v) => `TZS ${v.toLocaleString('en-US')}`,
  language: 'sw',
  referenceDate: refDate,
});
assert.equal(infoWeek.periodSalesRevenue, 100_000);
assert.equal(infoWeek.periodSalesCount, 1);
console.log('PASS: buildLiveBusinessInfoCenter period filtering, isolation, and real event synthesis');
console.log('ALL WEEKLY PRODUCTS & BUSINESS INFO TESTS PASSED.');
