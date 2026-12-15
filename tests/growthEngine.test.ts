import assert from 'node:assert/strict';
import { computeGrowthEngineSnapshot } from '../shared/growthEngine';
import type { DebtRecord, Expense, Product, Sale } from '../src/types/domain';

function makeProduct(overrides: Partial<Product> & { id: string; businessId: string; name: string }): Product {
  return {
    ownerId: 'owner-1',
    createdBy: 'owner-1',
    sku: overrides.id.toUpperCase(),
    category: 'General',
    unit: 'pcs',
    quantity: 20,
    minStockLevel: 5,
    costPrice: 1000,
    sellingPrice: 1500,
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeSale(overrides: Partial<Sale> & { id: string; businessId: string; totalAmount: number; saleDate: string }): Sale {
  return {
    ownerId: 'owner-1',
    createdBy: 'owner-1',
    invoiceNumber: overrides.id.toUpperCase(),
    customerName: 'Walk-in',
    items: [
      {
        productId: 'p1',
        sku: 'P1',
        productName: 'Sugar 1kg',
        unit: 'pcs',
        quantity: 1,
        unitPrice: overrides.totalAmount,
        costPrice: 1000,
        lineTotal: overrides.totalAmount,
      },
    ],
    subtotal: overrides.totalAmount,
    taxAmount: 0,
    discountAmount: 0,
    totalCost: 1000,
    amountPaid: overrides.totalAmount,
    balanceDue: 0,
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    createdAt: `${overrides.saleDate}T10:00:00.000Z`,
    ...overrides,
  };
}

function makeDebt(overrides: Partial<DebtRecord> & { id: string; businessId: string }): DebtRecord {
  return {
    ownerId: 'owner-1',
    createdBy: 'owner-1',
    debtType: 'customer',
    counterpartyName: 'Amina',
    originalAmount: 50000,
    amountPaid: 0,
    remainingBalance: 50000,
    debtDate: '2026-09-20',
    dueDate: '2026-10-01',
    status: 'overdue',
    createdAt: '2026-09-20T00:00:00.000Z',
    ...overrides,
  };
}

function run() {
  const refDate = new Date('2026-11-18T12:00:00.000Z'); // Wednesday

  // 1. Empty business must NOT invent scores or figures
  const emptySnap = computeGrowthEngineSnapshot({
    businessId: 'biz-empty',
    businessName: 'Empty Shop',
    currency: 'TZS',
    language: 'en',
    referenceDate: refDate,
    products: [],
    sales: [],
    expenses: [],
    debts: [],
    customers: [],
  });
  assert.equal(emptySnap.dataSufficiency, 'none');
  assert.equal(emptySnap.growthScore.available, false);
  assert.equal(emptySnap.growthScore.score, null);
  assert.equal(emptySnap.growthScore.grade, 'insufficient_data');
  assert.equal(emptySnap.salesTrend.currentWeekRevenue, 0);
  assert.equal(emptySnap.customerRetention.repeatRatePct, null);
  assert.ok(emptySnap.coachInsights.some((c) => c.id === 'coach_first_sales'));
  console.log('PASS 1: empty business never fabricates scores or figures');

  // 2. Missing cost prices must mark cost_margin factor unavailable and never guess profit
  const noCostProducts = [
    makeProduct({ id: 'p1', businessId: 'biz-nocost', name: 'Rice 5kg', costPrice: 0, sellingPrice: 12000, quantity: 15 }),
    makeProduct({ id: 'p2', businessId: 'biz-nocost', name: 'Flour 2kg', costPrice: 0, sellingPrice: 5000, quantity: 18 }),
  ];
  const noCostSales = [
    makeSale({
      id: 's1',
      businessId: 'biz-nocost',
      saleDate: '2026-11-16',
      totalAmount: 12000,
      totalCost: 0,
      items: [{ productId: 'p1', sku: 'P1', productName: 'Rice 5kg', unit: 'pcs', quantity: 1, unitPrice: 12000, costPrice: 0, lineTotal: 12000 }],
    }),
    makeSale({
      id: 's2',
      businessId: 'biz-nocost',
      saleDate: '2026-11-17',
      totalAmount: 10000,
      totalCost: 0,
      items: [{ productId: 'p2', sku: 'P2', productName: 'Flour 2kg', unit: 'pcs', quantity: 2, unitPrice: 5000, costPrice: 0, lineTotal: 10000 }],
    }),
    makeSale({
      id: 's3',
      businessId: 'biz-nocost',
      saleDate: '2026-11-10',
      totalAmount: 20000,
      totalCost: 0,
      items: [{ productId: 'p1', sku: 'P1', productName: 'Rice 5kg', unit: 'pcs', quantity: 2, unitPrice: 10000, costPrice: 0, lineTotal: 20000 }],
    }),
  ];
  const noCostSnap = computeGrowthEngineSnapshot({
    businessId: 'biz-nocost',
    businessName: 'No Cost Shop',
    currency: 'TZS',
    language: 'en',
    referenceDate: refDate,
    products: noCostProducts,
    sales: noCostSales,
    expenses: [],
    debts: [],
  });
  const costFactor = noCostSnap.growthScore.factors.find((f) => f.id === 'cost_margin');
  assert.ok(costFactor);
  assert.equal(costFactor.available, false);
  assert.equal(costFactor.score, null);
  assert.ok(noCostSnap.coachInsights.some((c) => c.id === 'coach_missing_cost'));
  assert.ok(noCostSnap.weeklyChallenges.some((c) => c.id === 'challenge_costs'));
  console.log('PASS 2: missing cost prices stay unavailable and emit honest warnings');

  // 3. Multi-business isolation
  const bizAProducts = [
    makeProduct({ id: 'a1', businessId: 'biz-a', name: 'Coffee Beans', costPrice: 4000, sellingPrice: 7000, quantity: 30, minStockLevel: 5 }),
    makeProduct({ id: 'a2', businessId: 'biz-a', name: 'Tea Leaves', costPrice: 2000, sellingPrice: 3500, quantity: 2, minStockLevel: 6 }),
  ];
  const bizBProducts = [
    makeProduct({ id: 'b1', businessId: 'biz-b', name: 'LEAKED_PRODUCT_B', costPrice: 500, sellingPrice: 900, quantity: 1 }),
  ];
  const bizASales = [
    // Previous week: 20,000 revenue
    makeSale({ id: 'sa1', businessId: 'biz-a', customerName: 'Juma Ally', saleDate: '2026-11-10', totalAmount: 20000, totalCost: 8000, items: [{ productId: 'a1', sku: 'A1', productName: 'Coffee Beans', unit: 'pcs', quantity: 2, unitPrice: 10000, costPrice: 4000, lineTotal: 20000 }] }),
    // Current week: 25,000 revenue (+25%)
    makeSale({ id: 'sa2', businessId: 'biz-a', customerName: 'Juma Ally', saleDate: '2026-11-17', totalAmount: 25000, totalCost: 12000, items: [{ productId: 'a1', sku: 'A1', productName: 'Coffee Beans', unit: 'pcs', quantity: 3, unitPrice: 8333, costPrice: 4000, lineTotal: 25000 }] }),
    // Cooling repeat customer (last purchased 26 days ago)
    makeSale({ id: 'sa3', businessId: 'biz-a', customerName: 'Neema M.', saleDate: '2026-10-01', totalAmount: 7000, totalCost: 4000, items: [{ productId: 'a1', sku: 'A1', productName: 'Coffee Beans', unit: 'pcs', quantity: 1, unitPrice: 7000, costPrice: 4000, lineTotal: 7000 }] }),
    makeSale({ id: 'sa4', businessId: 'biz-a', customerName: 'Neema M.', saleDate: '2026-10-23', totalAmount: 7000, totalCost: 4000, items: [{ productId: 'a1', sku: 'A1', productName: 'Coffee Beans', unit: 'pcs', quantity: 1, unitPrice: 7000, costPrice: 4000, lineTotal: 7000 }] }),
  ];
  const bizBSales = [
    makeSale({ id: 'sb1', businessId: 'biz-b', customerName: 'SECRET_B', saleDate: '2026-11-17', totalAmount: 999999, totalCost: 49500, items: [{ productId: 'b1', sku: 'B1', productName: 'LEAKED_PRODUCT_B', unit: 'pcs', quantity: 99, unitPrice: 10000, costPrice: 500, lineTotal: 999999 }] }),
  ];
  const bizExpenses: Expense[] = [
    {
      id: 'eb1',
      businessId: 'biz-b',
      ownerId: 'owner-2',
      createdBy: 'owner-2',
      title: 'B rent',
      category: 'rent',
      amount: 800000,
      paymentMethod: 'cash',
      expenseDate: '2026-11-15',
      createdAt: '2026-11-15T00:00:00Z',
    },
  ];
  const bizDebts: DebtRecord[] = [
    makeDebt({ id: 'da1', businessId: 'biz-a', remainingBalance: 15000, status: 'overdue' }),
    makeDebt({ id: 'db1', businessId: 'biz-b', remainingBalance: 500000, status: 'overdue' }),
  ];

  const snapEn = computeGrowthEngineSnapshot({
    businessId: 'biz-a',
    businessName: 'Alpha Roasters',
    currency: 'TZS',
    language: 'en',
    referenceDate: refDate,
    products: [...bizAProducts, ...bizBProducts],
    sales: [...bizASales, ...bizBSales],
    expenses: bizExpenses,
    debts: bizDebts,
  });

  assert.equal(snapEn.totalActiveProductsCount, 2);
  assert.equal(snapEn.salesTrend.currentWeekRevenue, 25000);
  assert.equal(snapEn.salesTrend.prevWeekRevenue, 20000);
  assert.equal(snapEn.growthScore.available, true);
  assert.ok(snapEn.growthScore.score !== null && snapEn.growthScore.score >= 0 && snapEn.growthScore.score <= 100);
  assert.ok(!JSON.stringify(snapEn).includes('LEAKED_PRODUCT_B'));
  assert.ok(!JSON.stringify(snapEn).includes('SECRET_B'));
  assert.ok(!JSON.stringify(snapEn).includes('999999'));
  console.log('PASS 3: strict multi-business isolation verified');

  // 4. Repeat & cooling (21+ days) customers + realistic +10% weekly challenge
  assert.equal(snapEn.customerRetention.totalTrackedBuyers, 2);
  assert.equal(snapEn.customerRetention.repeatBuyersCount, 2);
  assert.equal(snapEn.customerRetention.repeatRatePct, 100);
  assert.equal(snapEn.customerRetention.coolingCustomersCount, 1);
  assert.equal(snapEn.customerRetention.coolingCustomers[0].customerName, 'Neema M.');
  assert.ok(snapEn.customerRetention.coolingCustomers[0].daysSinceLastPurchase >= 21);

  const growthChallenge = snapEn.weeklyChallenges.find((c) => c.id === 'challenge_sales_growth');
  assert.ok(growthChallenge);
  assert.equal(growthChallenge.targetValue, 22000); // 20,000 * 1.1
  assert.equal(growthChallenge.status, 'completed'); // 25,000 >= 22,000
  assert.equal(snapEn.headlineInsight.severity, 'critical'); // overdue debt priority
  console.log('PASS 4: repeat/cooling customers and +10% weekly challenge verified');

  // 5. EN / SW / FR localization parity & distinct output
  const snapSw = computeGrowthEngineSnapshot({
    businessId: 'biz-a',
    businessName: 'Alpha Roasters',
    currency: 'TZS',
    language: 'sw',
    referenceDate: refDate,
    products: bizAProducts,
    sales: bizASales,
    expenses: [],
    debts: [makeDebt({ id: 'da1', businessId: 'biz-a', remainingBalance: 15000, status: 'overdue' })],
  });
  const snapFr = computeGrowthEngineSnapshot({
    businessId: 'biz-a',
    businessName: 'Alpha Roasters',
    currency: 'TZS',
    language: 'fr',
    referenceDate: refDate,
    products: bizAProducts,
    sales: bizASales,
    expenses: [],
    debts: [makeDebt({ id: 'da1', businessId: 'biz-a', remainingBalance: 15000, status: 'overdue' })],
  });

  assert.notEqual(snapEn.headlineInsight.text, snapSw.headlineInsight.text);
  assert.notEqual(snapEn.headlineInsight.text, snapFr.headlineInsight.text);
  assert.notEqual(snapSw.headlineInsight.text, snapFr.headlineInsight.text);
  assert.notEqual(snapEn.coachInsights[0].title, snapSw.coachInsights[0].title);
  assert.notEqual(snapEn.coachInsights[0].title, snapFr.coachInsights[0].title);
  assert.ok(snapSw.headlineInsight.text.toLowerCase().includes('madeni'));
  assert.ok(snapFr.headlineInsight.text.toLowerCase().includes('créances'));
  console.log('PASS 5: distinct EN / SW / FR localized Growth Engine insights verified');

  console.log('\nALL GROWTH ENGINE TESTS PASSED (5/5)');
}

run();
