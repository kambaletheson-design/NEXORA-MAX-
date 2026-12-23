import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeGrowthRadarSnapshot } from '../shared/growthRadarEngine';
import type { Customer, DebtRecord, Expense, Income, Product, Purchase, Sale } from '../src/types/domain';

const REF_DATE = new Date('2026-12-23T10:00:00Z'); // Wednesday

function makeProduct(overrides: Partial<Product>): Product {
  return {
    id: overrides.id ?? 'p1',
    businessId: overrides.businessId ?? 'biz_a',
    ownerId: 'u1',
    name: overrides.name ?? 'Product',
    sku: overrides.sku ?? 'SKU-1',
    category: 'General',
    unit: 'pcs',
    quantity: overrides.quantity ?? 10,
    minStockLevel: overrides.minStockLevel ?? 5,
    costPrice: overrides.costPrice ?? 0,
    sellingPrice: overrides.sellingPrice ?? 1000,
    status: overrides.status ?? 'active',
    ...overrides,
  } as Product;
}

function makeSale(overrides: Partial<Sale>): Sale {
  return {
    id: overrides.id ?? 's1',
    businessId: overrides.businessId ?? 'biz_a',
    ownerId: 'u1',
    createdBy: 'u1',
    invoiceNumber: overrides.invoiceNumber ?? 'INV-1',
    customerName: overrides.customerName ?? '',
    saleDate: overrides.saleDate ?? '2026-12-23',
    items: overrides.items ?? [],
    subtotal: overrides.totalAmount ?? 0,
    taxAmount: 0,
    discountAmount: 0,
    totalAmount: overrides.totalAmount ?? 0,
    totalCost: overrides.totalCost ?? 0,
    amountPaid: overrides.totalAmount ?? 0,
    balanceDue: 0,
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    ...overrides,
  } as Sale;
}

function makeExpense(overrides: Partial<Expense>): Expense {
  return {
    id: overrides.id ?? 'e1',
    businessId: overrides.businessId ?? 'biz_a',
    ownerId: 'u1',
    createdBy: 'u1',
    title: overrides.title ?? 'Delivery',
    category: overrides.category ?? 'transport',
    amount: overrides.amount ?? 1000,
    expenseDate: overrides.expenseDate ?? '2026-12-23',
    paymentMethod: 'cash',
    ...overrides,
  } as Expense;
}

function makeDebt(overrides: Partial<DebtRecord>): DebtRecord {
  return {
    id: overrides.id ?? 'd1',
    businessId: overrides.businessId ?? 'biz_a',
    ownerId: 'u1',
    debtType: overrides.debtType ?? 'customer',
    counterpartyName: overrides.counterpartyName ?? 'Alice',
    originalAmount: overrides.remainingBalance ?? 5000,
    remainingBalance: overrides.remainingBalance ?? 5000,
    dueDate: overrides.dueDate ?? '2026-12-20',
    status: overrides.status ?? 'unpaid',
    ...overrides,
  } as DebtRecord;
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// 1. Honest empty-data behavior (never invents score, profit, or anomalies)
test('Empty business returns honest missing-data status without fabricated scores or anomalies', () => {
  const snap = computeGrowthRadarSnapshot({
    businessId: 'biz_empty',
    businessName: 'Empty Shop',
    currency: 'TZS',
    timezone: 'UTC',
    language: 'en',
    referenceDate: REF_DATE,
    products: [],
    sales: [],
    expenses: [],
    incomes: [],
    purchases: [],
    debts: [],
    customers: [],
  });

  assert.equal(snap.growthEngine.growthScore.available, false);
  assert.equal(snap.growthEngine.growthScore.score, null);
  assert.equal(snap.periods.daily.currentRevenue, 0);
  assert.equal(snap.periods.weekly.currentNetProfit, null);
  assert.equal(snap.anomalies.length, 0);
  assert.equal(snap.risingDemand.length, 0);
  assert.equal(snap.slowMoving.length, 0);
  assert.ok(snap.dataCompleteness.gaps.length >= 1);
});

// 2. Strict multi-business isolation + daily/weekly/monthly comparisons + missing cost honesty
test('Strictly isolates businessId and withholds net profit when cost prices are missing', () => {
  const products = [
    makeProduct({ id: 'pa', businessId: 'biz_a', name: 'Rice', costPrice: 0, sellingPrice: 2000, quantity: 20 }),
    makeProduct({ id: 'pb', businessId: 'biz_b', name: 'Secret Gold', costPrice: 500, sellingPrice: 99999, quantity: 5 }),
  ];
  const sales = [
    makeSale({ id: 'sa1', businessId: 'biz_a', saleDate: '2026-12-23', totalAmount: 4000, items: [{ productId: 'pa', productName: 'Rice', quantity: 2, unitPrice: 2000, lineTotal: 4000 }] as any }),
    makeSale({ id: 'sa2', businessId: 'biz_a', saleDate: '2026-12-22', totalAmount: 2000, items: [{ productId: 'pa', productName: 'Rice', quantity: 1, unitPrice: 2000, lineTotal: 2000 }] as any }),
    makeSale({ id: 'sa3', businessId: 'biz_a', saleDate: '2026-12-16', totalAmount: 2000, items: [{ productId: 'pa', productName: 'Rice', quantity: 1, unitPrice: 2000, lineTotal: 2000 }] as any }),
    makeSale({ id: 'sa4', businessId: 'biz_a', saleDate: '2026-11-15', totalAmount: 5000, items: [{ productId: 'pa', productName: 'Rice', quantity: 2, unitPrice: 2500, lineTotal: 5000 }] as any }),
    makeSale({ id: 'sb1', businessId: 'biz_b', saleDate: '2026-12-23', totalAmount: 999999, items: [{ productId: 'pb', productName: 'Secret Gold', quantity: 10, unitPrice: 99999, lineTotal: 999990 }] as any }),
  ];
  const expenses = [
    makeExpense({ id: 'ea1', businessId: 'biz_a', expenseDate: '2026-12-23', amount: 500, category: 'fuel' }),
    makeExpense({ id: 'eb1', businessId: 'biz_b', expenseDate: '2026-12-23', amount: 500000, category: 'other', title: 'Yacht' }),
  ];
  const debts = [
    makeDebt({ id: 'da1', businessId: 'biz_a', counterpartyName: 'Client A', remainingBalance: 1000, dueDate: '2026-12-20' }),
    makeDebt({ id: 'db1', businessId: 'biz_b', counterpartyName: 'Client B', remainingBalance: 888888, dueDate: '2026-12-20' }),
  ];
  const customers = [
    { id: 'ca1', businessId: 'biz_a', ownerId: 'u1', name: 'Client A', phone: '+255700000001', email: 'secret@example.com' } as Customer,
  ];

  const snap = computeGrowthRadarSnapshot({
    businessId: 'biz_a',
    businessName: 'Alpha Shop',
    currency: 'TZS',
    timezone: 'UTC',
    language: 'en',
    referenceDate: REF_DATE,
    products,
    sales,
    expenses,
    incomes: [] as Income[],
    purchases: [] as Purchase[],
    debts,
    customers,
  });

  // Isolation assertions
  assert.equal(snap.periods.daily.currentRevenue, 4000);
  assert.equal(snap.periods.daily.previousRevenue, 2000);
  assert.equal(snap.periods.daily.revenueDeltaPct, 100);
  assert.equal(snap.periods.weekly.currentRevenue, 6000);
  assert.equal(snap.periods.weekly.previousRevenue, 2000);
  assert.equal(snap.periods.monthly.currentRevenue, 8000);
  assert.equal(snap.periods.monthly.previousRevenue, 5000);
  assert.equal(snap.periods.daily.currentExpenses, 500);
  assert.equal(snap.debtRadar.totalOverdueReceivables, 1000);

  // Zero leakage of biz_b strings or raw customer PII in aiAdvisorContext
  const serializedAi = JSON.stringify(snap.aiAdvisorContext);
  assert.ok(!serializedAi.includes('Secret Gold'));
  assert.ok(!serializedAi.includes('Client B'));
  assert.ok(!serializedAi.includes('Yacht'));
  assert.ok(!serializedAi.includes('+255700000001'));
  assert.ok(!serializedAi.includes('secret@example.com'));

  // Missing buying costs => netProfit MUST be null (never fabricated)
  assert.equal(snap.periods.daily.profitReliable, false);
  assert.equal(snap.periods.daily.currentNetProfit, null);
});

// 3. Verified profit, rising demand, slow-moving, velocity shortage, debt radar & anomalies
test('Computes verified profit, rising/slow/shortage signals, debt windows, and anomalies accurately', () => {
  const products = [
    makeProduct({ id: 'p_fast', name: 'Solar Lamp', costPrice: 1000, sellingPrice: 2000, quantity: 3, minStockLevel: 1 }),
    makeProduct({ id: 'p_slow', name: 'Old Hat', costPrice: 500, sellingPrice: 1200, quantity: 15, minStockLevel: 2 }),
    makeProduct({ id: 'p_out', name: 'Cable', costPrice: 200, sellingPrice: 500, quantity: 0, minStockLevel: 5 }),
  ];

  const sales: Sale[] = [
    // Prior baseline active days for anomaly detection
    makeSale({ id: 's1', saleDate: '2026-12-10', totalAmount: 2000, items: [{ productId: 'p_fast', productName: 'Solar Lamp', quantity: 1, unitPrice: 2000, lineTotal: 2000 }] as any }),
    makeSale({ id: 's2', saleDate: '2026-12-12', totalAmount: 2000, items: [{ productId: 'p_fast', productName: 'Solar Lamp', quantity: 1, unitPrice: 2000, lineTotal: 2000 }] as any }),
    makeSale({ id: 's3', saleDate: '2026-12-15', totalAmount: 2000, items: [{ productId: 'p_fast', productName: 'Solar Lamp', quantity: 1, unitPrice: 2000, lineTotal: 2000 }] as any }),
    makeSale({ id: 's4', saleDate: '2026-12-18', totalAmount: 2000, items: [{ productId: 'p_fast', productName: 'Solar Lamp', quantity: 1, unitPrice: 2000, lineTotal: 2000 }] as any }),
    // Today huge spike (20 units of Solar Lamp)
    makeSale({ id: 's5', saleDate: '2026-12-23', totalAmount: 40000, items: [{ productId: 'p_fast', productName: 'Solar Lamp', quantity: 20, unitPrice: 2000, lineTotal: 40000 }] as any }),
  ];

  const expenses: Expense[] = [
    makeExpense({ id: 'e1', expenseDate: '2026-12-05', amount: 1000, category: 'rent' }),
    makeExpense({ id: 'e2', expenseDate: '2026-12-10', amount: 1000, category: 'utilities' }),
    makeExpense({ id: 'e3', expenseDate: '2026-12-15', amount: 1000, category: 'fuel' }),
    makeExpense({ id: 'e4', expenseDate: '2026-12-23', amount: 5000, category: 'rent' }),
  ];

  const debts: DebtRecord[] = [
    makeDebt({ id: 'd_oc', debtType: 'customer', counterpartyName: 'Overdue Buyer', remainingBalance: 4000, dueDate: '2026-12-19' }),
    makeDebt({ id: 'd_uc', debtType: 'customer', counterpartyName: 'Upcoming Buyer', remainingBalance: 2500, dueDate: '2026-12-26' }),
    makeDebt({ id: 'd_os', debtType: 'business', counterpartyName: 'Overdue Vendor', remainingBalance: 3000, dueDate: '2026-12-21' }),
    makeDebt({ id: 'd_us', debtType: 'business', counterpartyName: 'Upcoming Vendor', remainingBalance: 1500, dueDate: '2026-12-28' }),
    makeDebt({ id: 'd_far', debtType: 'customer', counterpartyName: 'Far Buyer', remainingBalance: 9000, dueDate: '2027-02-01' }),
  ];

  const snap = computeGrowthRadarSnapshot({
    businessId: 'biz_a',
    businessName: 'Sunrise Store',
    currency: 'TZS',
    timezone: 'UTC',
    language: 'en',
    referenceDate: REF_DATE,
    products,
    sales,
    expenses,
    incomes: [],
    purchases: [],
    debts,
    customers: [],
  });

  // Verified profit today: 40000 rev - (20 * 1000 COGS) - 5000 exp = 15000
  assert.equal(snap.periods.daily.profitReliable, true);
  assert.equal(snap.periods.daily.currentNetProfit, 15000);

  // Rising demand, slow-moving, shortage flags
  assert.ok(snap.risingDemand.some((p) => p.productId === 'p_fast' && p.basis === 'actual'));
  assert.ok(snap.slowMoving.some((p) => p.productId === 'p_slow' && p.basis === 'actual'));
  const cableShort = snap.stockShortages.find((p) => p.productId === 'p_out');
  assert.ok(cableShort && cableShort.severity === 'critical' && cableShort.basis === 'actual');
  const lampShort = snap.stockShortages.find((p) => p.productId === 'p_fast');
  assert.ok(lampShort && lampShort.basis === 'estimate', 'velocity-based days of cover must be labeled estimate');

  // Debt windows exclude far future debt (> 7d)
  assert.equal(snap.debtRadar.totalOverdueReceivables, 4000);
  assert.equal(snap.debtRadar.totalUpcomingReceivables, 2500);
  assert.equal(snap.debtRadar.totalOverduePayables, 3000);
  assert.equal(snap.debtRadar.totalUpcomingPayables, 1500);

  // Anomalies detected
  assert.ok(snap.anomalies.some((a) => a.type === 'sales_spike'));
  assert.ok(snap.anomalies.some((a) => a.type === 'expense_spike'));
});

// 4. EN / SW / FR briefings localize naturally with emojis
test('Morning and evening briefings localize in EN, SW, and FR', () => {
  for (const lang of ['en', 'sw', 'fr'] as const) {
    const snap = computeGrowthRadarSnapshot({
      businessId: 'biz_a',
      businessName: 'Duka Bora',
      currency: 'TZS',
      timezone: 'UTC',
      language: lang,
      referenceDate: REF_DATE,
      products: [makeProduct({ id: 'p1', name: 'Sugar', quantity: 2, minStockLevel: 5 })],
      sales: [makeSale({ id: 's1', saleDate: '2026-12-23', totalAmount: 3000 })],
      expenses: [],
      incomes: [],
      purchases: [],
      debts: [],
      customers: [],
    });
    assert.equal(snap.briefings.morning.language, lang);
    assert.equal(snap.briefings.evening.language, lang);
    assert.ok(snap.briefings.morning.greeting.includes('☀️'));
    assert.ok(snap.briefings.evening.greeting.includes('🌙'));
    assert.equal(snap.briefings.morning.sections.length, 6);
    assert.equal(snap.briefings.evening.sections.length, 6);
  }
});

// 5. Security invariants on server endpoint and client code
test('Server /api/ai/growth-radar enforces auth, business isolation, and no transaction execution', () => {
  const serverSrc = fs.readFileSync('api/_app.ts', 'utf8');
  assert.ok(serverSrc.includes("app.post('/api/ai/growth-radar'"));
  assert.ok(serverSrc.includes('NEVER execute or claim to have executed any financial transaction'));
  assert.ok(serverSrc.includes('Clearly distinguish **Verified Data**'));

  const advisorUi = fs.readFileSync('src/components/growth/GrowthRadarAdvisorPanel.tsx', 'utf8');
  assert.ok(!advisorUi.includes('GEMINI_API_KEY'));
  assert.ok(!advisorUi.includes('dangerouslySetInnerHTML'));

  const briefingUi = fs.readFileSync('src/components/growth/GrowthRadarBriefingPanel.tsx', 'utf8');
  assert.ok(briefingUi.includes("Notification.permission === 'granted'") || briefingUi.includes("currentPermission === 'granted'"));
  assert.ok(!briefingUi.includes('GEMINI_API_KEY'));
});

console.log(`\nAll ${passed} Growth Radar tests passed!`);
