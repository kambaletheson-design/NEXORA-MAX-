import assert from 'node:assert/strict';
import {
  ALL_EXPENSE_CATEGORIES,
  PRIMARY_EXPENSE_CATEGORIES,
  computeExpensePeriodReport,
  computeMonthlyExpenseTrend,
  findPotentialDuplicateExpense,
  isInventoryPurchaseCategory,
  normalizeExpenseCategory,
  parseKiswahiliVoiceExpenseFallback,
  validateReceiptUpload,
} from '../shared/expenseEngine.js';
import {
  buildDailyExpenseSummary,
  buildMonthlyExpenseSummary,
  isMonthlyExpenseSummaryDue,
} from '../shared/automatedNotificationsEngine.js';
import { en } from '../src/locales/en.js';
import { sw } from '../src/locales/sw.js';
import { fr } from '../src/locales/fr.js';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

console.log('NEXORA Expense Management Tests');

test('Includes all required business expense categories plus legacy compatibility', () => {
  const required = [
    'rent',
    'salaries',
    'electricity',
    'water',
    'internet',
    'transport',
    'fuel',
    'advertising',
    'supplies',
    'repairs',
    'taxes',
    'licenses',
    'packaging',
    'other',
    'inventory_purchase',
  ];
  for (const cat of required) {
    assert.ok(
      (ALL_EXPENSE_CATEGORIES as readonly string[]).includes(cat),
      `Missing canonical category: ${cat}`,
    );
    assert.ok(
      (PRIMARY_EXPENSE_CATEGORIES as readonly string[]).includes(cat),
      `Missing primary category: ${cat}`,
    );
  }
  assert.equal(normalizeExpenseCategory('kodi ya duka'), 'rent');
  assert.equal(normalizeExpenseCategory('umeme'), 'electricity');
  assert.equal(normalizeExpenseCategory('maji'), 'water');
  assert.equal(normalizeExpenseCategory('intaneti'), 'internet');
  assert.equal(normalizeExpenseCategory('mafuta'), 'fuel');
  assert.equal(normalizeExpenseCategory('leseni'), 'licenses');
  assert.equal(normalizeExpenseCategory('vifungashio'), 'packaging');
  assert.equal(normalizeExpenseCategory('emballage'), 'packaging');
  assert.equal(normalizeExpenseCategory('payroll'), 'payroll');
  assert.equal(normalizeExpenseCategory('taxes_fees'), 'taxes_fees');
  assert.equal(isInventoryPurchaseCategory('inventory_purchase'), true);
  assert.equal(isInventoryPurchaseCategory('rent'), false);
});

test('Receipt upload validation accepts JPEG/PNG/WebP up to 8MB and rejects invalid types/oversize', () => {
  assert.equal(validateReceiptUpload('image/jpeg', 150_000).valid, true);
  assert.equal(validateReceiptUpload('image/png', 2_000_000).valid, true);
  assert.equal(validateReceiptUpload('image/webp', 500_000).valid, true);
  assert.equal(validateReceiptUpload('application/pdf', 100_000).reason, 'unsupported_type');
  assert.equal(validateReceiptUpload('image/jpeg', 0).reason, 'empty');
  assert.equal(validateReceiptUpload('image/png', 9 * 1024 * 1024).reason, 'too_large');
});

test('STRICT no-double-counting: inventory_purchase is excluded from operating expenses and net profit alongside COGS', () => {
  const expenses = [
    { amount: 200_000, category: 'rent', expenseDate: '2026-12-10' },
    { amount: 50_000, category: 'electricity', expenseDate: '2026-12-12' },
    { amount: 600_000, category: 'inventory_purchase', expenseDate: '2026-12-11' },
  ];
  const sales = [
    { totalAmount: 1_000_000, totalCost: 450_000, saleDate: '2026-12-15', status: 'completed' },
  ];
  const incomes = [{ amount: 100_000, incomeDate: '2026-12-16' }];

  const report = computeExpensePeriodReport(
    expenses,
    sales,
    incomes,
    'monthly',
    '2026-12-20',
    'Africa/Dar_es_Salaam',
  );

  assert.equal(report.totalExpenses, 850_000);
  assert.equal(report.operatingExpenses, 250_000);
  assert.equal(report.inventoryPurchases, 600_000);
  assert.equal(report.salesRevenue, 1_000_000);
  assert.equal(report.otherIncome, 100_000);
  assert.equal(report.totalIncome, 1_100_000);
  assert.equal(report.salesCogs, 450_000);
  assert.equal(report.costReliability, 'complete');
  // 1,100,000 income - 450,000 COGS - 250,000 operating expenses = 400,000 (inventory_purchase NOT subtracted again!)
  assert.equal(report.estimatedNetProfit, 400_000);
  assert.equal(report.majorOperatingCategory?.category, 'rent');
});

test('Missing sale COGS pauses estimatedNetProfit instead of fabricating profit', () => {
  const report = computeExpensePeriodReport(
    [{ amount: 40_000, category: 'fuel', expenseDate: '2026-12-20' }],
    [{ totalAmount: 200_000, saleDate: '2026-12-20', status: 'completed' }], // no totalCost!
    [],
    'daily',
    '2026-12-20',
    'Africa/Dar_es_Salaam',
  );
  assert.equal(report.costReliability, 'missing');
  assert.equal(report.salesWithMissingCost, 1);
  assert.equal(report.estimatedNetProfit, null);
});

test('Daily, weekly, and monthly periods slice dates accurately', () => {
  const expenses = [
    { amount: 10_000, category: 'water', expenseDate: '2026-12-20' }, // Sun Dec 20 (same week as Mon Dec 14)
    { amount: 20_000, category: 'internet', expenseDate: '2026-12-15' }, // Tue Dec 15
    { amount: 30_000, category: 'repairs', expenseDate: '2026-12-02' }, // Earlier same month
    { amount: 90_000, category: 'rent', expenseDate: '2026-11-28' }, // Previous month
  ];
  const daily = computeExpensePeriodReport(expenses, [], [], 'daily', '2026-12-20');
  const weekly = computeExpensePeriodReport(expenses, [], [], 'weekly', '2026-12-20');
  const monthly = computeExpensePeriodReport(expenses, [], [], 'monthly', '2026-12-20');

  assert.equal(daily.operatingExpenses, 10_000);
  assert.equal(weekly.operatingExpenses, 30_000);
  assert.equal(monthly.operatingExpenses, 60_000);
});

test('Kiswahili voice parser extracts category, amount, payment method and ALWAYS requires confirmation', () => {
  const d1 = parseKiswahiliVoiceExpenseFallback(
    'Nimelipa umeme elfu hamsini kwa M-Pesa',
    'TZS',
    '2026-12-20',
  );
  assert.equal(d1.category, 'electricity');
  assert.equal(d1.amount, 50_000);
  assert.equal(d1.paymentMethod, 'mpesa');
  assert.equal(d1.needsConfirmation, true);
  assert.equal(d1.source, 'voice');

  const dTigo = parseKiswahiliVoiceExpenseFallback(
    'Nimenunua vifungashio elfu ishirini kwa Tigo Pesa',
    'TZS',
    '2026-12-20',
  );
  assert.equal(dTigo.category, 'packaging');
  assert.equal(dTigo.amount, 20_000);
  assert.equal(dTigo.paymentMethod, 'tigo_pesa');
  assert.equal(dTigo.needsConfirmation, true);

  const d2 = parseKiswahiliVoiceExpenseFallback('Mafuta laki mbili jana CRDB', 'TZS', '2026-12-20');
  assert.equal(d2.category, 'fuel');
  assert.equal(d2.amount, 200_000);
  assert.equal(d2.paymentMethod, 'bank_transfer');
  assert.equal(d2.expenseDate, '2026-12-19');
  assert.equal(d2.needsConfirmation, true);

  const d3 = parseKiswahiliVoiceExpenseFallback('Paid water bill', 'KES', '2026-12-20');
  assert.equal(d3.category, 'water');
  assert.equal(d3.amount, null);
  assert.equal(d3.confidence, 'low');
  assert.equal(d3.needsConfirmation, true);
});

test('Custom date range report computes period-over-period change accurately', () => {
  const expenses = [
    { amount: 120_000, category: 'rent', expenseDate: '2026-12-10' },
    { amount: 30_000, category: 'fuel', expenseDate: '2026-12-12' },
    { amount: 100_000, category: 'rent', expenseDate: '2026-12-03' },
  ];
  const custom = computeExpensePeriodReport(
    expenses,
    [],
    [],
    'custom',
    '2026-12-14',
    'Africa/Dar_es_Salaam',
    { startDateIso: '2026-12-08', endDateIso: '2026-12-14' },
  );
  assert.equal(custom.operatingExpenses, 150_000);
  assert.equal(custom.previousOperatingExpenses, 100_000);
  assert.equal(custom.operatingChangePct, 50);
  const rentItem = custom.categoryBreakdown.find((c) => c.category === 'rent');
  assert.equal(rentItem?.previousTotal, 100_000);
  assert.equal(rentItem?.changePct, 20);
  const fuelItem = custom.categoryBreakdown.find((c) => c.category === 'fuel');
  assert.equal(fuelItem?.previousTotal, 0);
  assert.equal(fuelItem?.changePct, null);
});

test('Monthly expense trend returns 6 ordered months without double-counting stock purchases', () => {
  const trend = computeMonthlyExpenseTrend(
    [
      { amount: 200_000, category: 'rent', expenseDate: '2026-12-05' },
      { amount: 500_000, category: 'inventory_purchase', expenseDate: '2026-12-06' },
      { amount: 150_000, category: 'electricity', expenseDate: '2026-11-10' },
    ],
    [{ totalAmount: 900_000, totalCost: 400_000, saleDate: '2026-12-12', status: 'completed' }],
    [{ amount: 100_000, incomeDate: '2026-12-14' }],
    6,
    '2026-12-20',
    'Africa/Dar_es_Salaam',
  );
  assert.equal(trend.length, 6);
  assert.equal(trend[5].monthKey, '2026-12');
  assert.equal(trend[5].operatingExpenses, 200_000);
  assert.equal(trend[5].inventoryPurchases, 500_000);
  assert.equal(trend[5].income, 1_000_000);
  // 1,000,000 - 400,000 COGS - 200,000 opex = 400,000 (stock NOT double-counted)
  assert.equal(trend[5].estimatedNetProfit, 400_000);
  assert.equal(trend[4].monthKey, '2026-11');
  assert.equal(trend[4].operatingExpenses, 150_000);
});

test('Duplicate expense detector flags true duplicates and ignores distinct or self edits', () => {
  const existing = [
    { id: 'exp_1', title: 'Kodi ya duka', amount: 200_000, category: 'rent', expenseDate: '2026-12-20' },
  ];
  const dup = findPotentialDuplicateExpense(existing, {
    title: 'kodi ya duka',
    amount: 200_000,
    category: 'rent',
    expenseDate: '2026-12-20',
  });
  assert.equal(dup?.id, 'exp_1');

  const diffAmt = findPotentialDuplicateExpense(existing, {
    title: 'Kodi ya duka',
    amount: 250_000,
    category: 'rent',
    expenseDate: '2026-12-20',
  });
  assert.equal(diffAmt, null);

  const selfEdit = findPotentialDuplicateExpense(existing, {
    id: 'exp_1',
    title: 'Kodi ya duka',
    amount: 200_000,
    category: 'rent',
    expenseDate: '2026-12-20',
  });
  assert.equal(selfEdit, null);
});

test('Daily & monthly expense push summary builders support SW/EN/FR with zero fake figures', () => {
  const dailySw = buildDailyExpenseSummary({
    businessId: 'biz_1',
    businessName: 'Duka Bora',
    currency: 'TZS',
    language: 'sw',
    reportDate: '2026-12-20',
    operatingExpenses: 50_000,
    inventoryPurchases: 120_000,
    expenseCount: 2,
    topCategoryLabel: 'electricity',
  });
  assert.match(dailySw.message, /50,000/);
  assert.match(dailySw.message, /120,000/);
  assert.equal(dailySw.route, '/expenses');

  const monthlyFr = buildMonthlyExpenseSummary({
    businessId: 'biz_1',
    businessName: 'Boutique Plus',
    currency: 'USD',
    language: 'fr',
    monthKey: '2026-11',
    operatingExpenses: 0,
    inventoryPurchases: 0,
    expenseCount: 0,
  });
  assert.match(monthlyFr.message, /Aucune dépense/);

  const dueDec1 = isMonthlyExpenseSummaryDue({
    enabled: true,
    timezone: 'Africa/Dar_es_Salaam',
    now: new Date('2026-12-01T09:00:00+03:00'),
  });
  assert.equal(dueDec1.due, true);
  assert.equal(dueDec1.prevMonthKey, '2026-11');

  const alreadySent = isMonthlyExpenseSummaryDue({
    enabled: true,
    timezone: 'Africa/Dar_es_Salaam',
    lastSentMonth: '2026-11',
    now: new Date('2026-12-01T09:00:00+03:00'),
  });
  assert.equal(alreadySent.due, false);

  const notFirstDay = isMonthlyExpenseSummaryDue({
    enabled: true,
    timezone: 'Africa/Dar_es_Salaam',
    now: new Date('2026-12-02T09:00:00+03:00'),
  });
  assert.equal(notFirstDay.due, false);
});

test('EN / SW / FR expense locale keys have 100% parity', () => {
  const flattenKeys = (obj: Record<string, unknown>, prefix = ''): string[] => {
    const out: string[] = [];
    for (const [k, v] of Object.entries(obj)) {
      const next = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        out.push(...flattenKeys(v as Record<string, unknown>, next));
      } else {
        out.push(next);
      }
    }
    return out.sort();
  };
  const enKeys = flattenKeys(en.expenses as unknown as Record<string, unknown>);
  const swKeys = flattenKeys(sw.expenses as unknown as Record<string, unknown>);
  const frKeys = flattenKeys(fr.expenses as unknown as Record<string, unknown>);
  assert.deepEqual(swKeys, enKeys, 'SW expense keys must match EN');
  assert.deepEqual(frKeys, enKeys, 'FR expense keys must match EN');
  assert.ok(enKeys.length >= 45);
});

console.log(`\nAll ${passed} expense management tests passed.`);
