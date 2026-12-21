import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
import { overlayPendingOperationsOnWorkspaceData } from '../shared/offlineSyncEngine.js';
import { getFriendlyErrorMessage } from '../src/lib/friendlyError.js';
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
  assert.ok(enKeys.length >= 48);
});

test('Exact Swahili voice prompt extracts 20,000 TZS fuel purchase for today and requires confirmation', () => {
  const draft = parseKiswahiliVoiceExpenseFallback(
    'Leo nimetumia shilingi 20,000 kununua mafuta.',
    'TZS',
    '2026-12-21',
  );
  assert.equal(draft.amount, 20_000);
  assert.equal(draft.category, 'fuel');
  assert.equal(draft.expenseDate, '2026-12-21');
  assert.equal(draft.currency, 'TZS');
  assert.equal(draft.needsConfirmation, true);
  assert.equal(draft.source, 'voice');
});

test('Large expense amounts (billions / half-trillion) calculate and parse accurately with zero automatic 16% tax', () => {
  const hugeAmt = 500_000_000_000;
  const rep = computeExpensePeriodReport(
    [
      { amount: hugeAmt, category: 'equipment', expenseDate: '2026-12-21' },
      { amount: 12_500_000, category: 'taxes', expenseDate: '2026-12-21' },
    ],
    [{ totalAmount: 600_000_000_000, totalCost: 50_000_000_000, saleDate: '2026-12-21', status: 'completed' }],
    [],
    'daily',
    '2026-12-21',
  );
  assert.equal(rep.operatingExpenses, 500_012_500_000);
  // Strict manual tax only: 600B - 50B COGS - 500.0125B opex = 49,987,500,000 (NO automatic 16% tax deducted!)
  assert.equal(rep.estimatedNetProfit, 49_987_500_000);

  const voiceBillion = parseKiswahiliVoiceExpenseFallback('Tumelipa kodi 1,500,000,000', 'TZS', '2026-12-21');
  assert.equal(voiceBillion.amount, 1_500_000_000);
  assert.equal(voiceBillion.category, 'rent');
  assert.equal(voiceBillion.needsConfirmation, true);

  const voiceSpaced = parseKiswahiliVoiceExpenseFallback('Paid fuel 2 500 000 000', 'TZS', '2026-12-21');
  assert.equal(voiceSpaced.amount, 2_500_000_000);
  assert.equal(voiceSpaced.category, 'fuel');
});

test('Offline overlay preserves staff/owner IDs, cleans updated fields, and strictly isolates businesses', () => {
  const bizAResult = overlayPendingOperationsOnWorkspaceData({
    products: [],
    sales: [],
    expenses: [
      {
        id: 'exp_existing',
        businessId: 'biz_A',
        ownerId: 'owner_1',
        createdBy: 'owner_1',
        title: 'Old Rent',
        category: 'rent',
        amount: 100_000,
        paymentMethod: 'cash',
        expenseDate: '2026-12-20',
        expenseTime: '09:00',
        customCategoryLabel: 'Main Shop',
      },
    ],
    customers: [],
    marketplaceOrders: [],
    shipments: [],
    queue: [
      {
        id: 'op_1',
        clientTxId: 'tx_1',
        scopeKey: 'staff_2::biz_A',
        uid: 'staff_2',
        businessId: 'biz_A',
        module: 'expenses',
        opType: 'expense_create',
        entityId: 'exp_offline_a',
        summary: 'Fuel',
        payload: {
          ownerId: 'owner_1',
          actorUid: 'staff_2',
          title: 'Mafuta',
          category: 'fuel',
          amount: 20_000,
          paymentMethod: 'cash',
          expenseDate: '2026-12-21',
        },
        status: 'pending',
        attemptCount: 0,
        createdAtMs: 1000,
        recordedOfflineAtIso: '2026-12-21T08:00:00.000Z',
        nextRetryAtMs: 1000,
      },
      {
        id: 'op_2',
        clientTxId: 'tx_2',
        scopeKey: 'staff_2::biz_A',
        uid: 'staff_2',
        businessId: 'biz_A',
        module: 'expenses',
        opType: 'expense_update',
        entityId: 'exp_existing',
        summary: 'Edit Rent',
        payload: {
          expenseId: 'exp_existing',
          updates: {
            title: 'Updated Rent',
            expenseTime: '',
            customCategoryLabel: '',
          },
        },
        status: 'pending',
        attemptCount: 0,
        createdAtMs: 2000,
        recordedOfflineAtIso: '2026-12-21T08:05:00.000Z',
        nextRetryAtMs: 2000,
      },
      {
        id: 'op_3',
        clientTxId: 'tx_3',
        scopeKey: 'staff_2::biz_B',
        uid: 'staff_2',
        businessId: 'biz_B',
        module: 'expenses',
        opType: 'expense_create',
        entityId: 'exp_offline_b',
        summary: 'Water B',
        payload: {
          ownerId: 'owner_1',
          actorUid: 'staff_2',
          title: 'Water B',
          category: 'water',
          amount: 15_000,
          paymentMethod: 'mpesa',
          expenseDate: '2026-12-21',
        },
        status: 'pending',
        attemptCount: 0,
        createdAtMs: 3000,
        recordedOfflineAtIso: '2026-12-21T08:10:00.000Z',
        nextRetryAtMs: 3000,
      },
    ],
    activeUid: 'staff_2',
    activeBusinessId: 'biz_A',
  });

  // Biz A sees its created expense with preserved ownerId & actorUid, plus its update — NEVER Biz B!
  assert.equal(bizAResult.expenses.length, 2);
  const createdA = bizAResult.expenses.find((e) => e.id === 'exp_offline_a');
  assert.equal(createdA?.ownerId, 'owner_1');
  assert.equal(createdA?.createdBy, 'staff_2');
  assert.equal(createdA?.amount, 20_000);
  const updatedA = bizAResult.expenses.find((e) => e.id === 'exp_existing');
  assert.equal(updatedA?.title, 'Updated Rent');
  assert.equal('expenseTime' in (updatedA || {}), false);
  assert.equal('customCategoryLabel' in (updatedA || {}), false);
  assert.equal(bizAResult.expenses.some((e) => e.id === 'exp_offline_b'), false);
  assert.equal(bizAResult.summary.pendingExpensesCount, 2);
  assert.equal(bizAResult.summary.pendingExpensesTotal, 20_000);
});

test('Office supplies, electricity and water, and communication synonyms normalize cleanly', () => {
  assert.equal(normalizeExpenseCategory('office supplies'), 'supplies');
  assert.equal(normalizeExpenseCategory('vifaa vya ofisi'), 'supplies');
  assert.equal(normalizeExpenseCategory('electricity and water'), 'utilities');
  assert.equal(normalizeExpenseCategory('umeme na maji'), 'utilities');
  assert.equal(normalizeExpenseCategory('communication'), 'internet');
  assert.equal(normalizeExpenseCategory('mawasiliano'), 'internet');
  assert.equal(normalizeExpenseCategory('marketing and advertising'), 'advertising');
});

test('Firestore rules define isStr and every called helper, keep strict isolation, and align expense schemas', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  // Never allow open read/write anywhere in rules
  assert.equal(
    /allow\s+read\s*,\s*write\s*:\s*if\s+true\b/.test(rules),
    false,
    'firestore.rules must NEVER use allow read, write: if true',
  );

  // Explicit helper definitions called by expenses & expense_categories
  for (const helper of [
    'isStr',
    'isNum',
    'isOptStr',
    'isValidExpenseBody',
    'canBizCreate',
    'canBizRead2',
    'canBizUpdate',
    'canBizDelete',
    'isBusinessOwner',
    'matchesBusinessOwner',
    'hasMemberPerm',
    'hasAnyMemberPerm2',
  ]) {
    assert.match(rules, new RegExp(`function\\s+${helper}\\s*\\(`), `Missing helper: ${helper}`);
  }

  // Every non-builtin function call in firestore.rules must be defined
  const defs = new Set([...rules.matchAll(/\bfunction\s+([a-zA-Z_]\w*)\s*\(/g)].map((m) => m[1]));
  const builtins = new Set([
    'if','exists','get','getAfter','math','abs','ceil','floor','round','isNaN','isInfinite','pow','sqrt','max','min',
    'timestamp','date','duration','value','size','matches','split','trim','lower','upper','replace','join','hasAll','hasAny','hasOnly','keys','values','toSet','union','intersection','difference','concat','removeAll','existsAfter','path','string','int','float','bool','list','map','set','latlng','debug','hashing','sha256','md5','crc32','crc32c','toUtf8','toHexString','toBase64','time','year','month','day','hours','minutes','seconds','nanos','dayOfWeek','dayOfYear','toMillis','allow','match','service','rules_version','return','let','in','is','true','false','null','request','resource','database','auth','uid','token','email','email_verified','firebase','sign_in_provider','data','id','writeFields','affectedKeys','addedKeys','removedKeys','changedKeys','diff','unchangedKeys','has',
  ]);
  const missing: string[] = [];
  rules.split('\n').forEach((line, idx) => {
    const cleaned = line.replace(/\/\/.*$/, '').replace(/'[^']*'/g, "''");
    for (const m of cleaned.matchAll(/(?<![.\w])([a-zA-Z_]\w*)\s*\(/g)) {
      if (!defs.has(m[1]) && !builtins.has(m[1])) {
        missing.push(`${m[1]}@${idx + 1}`);
      }
    }
  });
  assert.deepEqual(missing, [], `Undefined functions in firestore.rules: ${missing.join(', ')}`);

  // expense_categories allow create must NOT call canBizCreate('finance') (which requires updatedAt)
  const catBlockMatch = rules.match(/match\s+\/expense_categories\/\{catId\}\s*\{[\s\S]*?\n\s*\}/);
  assert.ok(catBlockMatch, 'Missing match /expense_categories/{catId}');
  assert.equal(catBlockMatch[0].includes("canBizCreate('finance')"), false);
  assert.match(catBlockMatch[0], /matchesBusinessOwner\(incoming\(\)\)/);
  assert.match(catBlockMatch[0], /incoming\(\)\.createdBy\s*==\s*request\.auth\.uid/);
  assert.match(catBlockMatch[0], /incoming\(\)\.createdAt\s*==\s*request\.time/);

  // expenses block preserves strict verified auth + finance/reports rules
  const expBlockMatch = rules.match(/match\s+\/expenses\/\{expenseId\}\s*\{[\s\S]*?\n\s*\}/);
  assert.ok(expBlockMatch, 'Missing match /expenses/{expenseId}');
  assert.match(expBlockMatch[0], /allow read:\s*if canBizRead2\('finance',\s*'reports'\)/);
  assert.match(expBlockMatch[0], /allow create:\s*if isVerifiedUser\(\)/);
  assert.match(expBlockMatch[0], /canBizCreate\('finance'\)/);
  assert.match(expBlockMatch[0], /canBizUpdate\('finance'/);
  assert.match(expBlockMatch[0], /'expenseTime'/);
  assert.match(expBlockMatch[0], /'customCategoryLabel'/);
  assert.match(expBlockMatch[0], /allow delete:\s*if canBizDelete\(\)/);

  // canBizRead2 proves ownership via ownerId or businesses/{businessId}.ownerId
  const readHelperMatch = rules.match(/function\s+canBizRead2\([^)]*\)\s*\{[\s\S]*?\}/);
  assert.ok(readHelperMatch, 'Missing canBizRead2');
  assert.match(readHelperMatch[0], /isBusinessOwner\(resource\.data\.businessId\)/);
  assert.match(readHelperMatch[0], /resource\.data\.ownerId\s*==\s*request\.auth\.uid/);
});

test('TZS 5,000 expense totals in reports, prevents duplicate entries, and isolates two businesses', () => {
  const bizAExpenses = [
    {
      id: 'exp_5000_a',
      businessId: 'biz_A',
      ownerId: 'owner_A',
      title: 'Usafiri sokoni',
      category: 'transport' as const,
      amount: 5_000,
      paymentMethod: 'cash' as const,
      expenseDate: '2026-12-21',
      expenseTime: '09:30',
    },
  ];
  const bizBExpenses = [
    {
      id: 'exp_99000_b',
      businessId: 'biz_B',
      ownerId: 'owner_B',
      title: 'Kodi B',
      category: 'rent' as const,
      amount: 99_000,
      paymentMethod: 'bank_transfer' as const,
      expenseDate: '2026-12-21',
    },
  ];

  const reportA = computeExpensePeriodReport(bizAExpenses, [], [], 'daily', '2026-12-21');
  const reportB = computeExpensePeriodReport(bizBExpenses, [], [], 'daily', '2026-12-21');
  assert.equal(reportA.totalExpenses, 5_000);
  assert.equal(reportA.operatingExpenses, 5_000);
  assert.equal(reportA.expenseCount, 1);
  assert.equal(reportB.totalExpenses, 99_000);

  // Duplicate check catches an accidental second TZS 5,000 entry on the same day
  const dup = findPotentialDuplicateExpense(bizAExpenses, {
    title: 'usafiri sokoni',
    amount: 5_000,
    category: 'transport',
    expenseDate: '2026-12-21',
  });
  assert.equal(dup?.id, 'exp_5000_a');

  // Offline overlay strictly excludes Biz B expense from Biz A
  const isolated = overlayPendingOperationsOnWorkspaceData({
    products: [],
    sales: [],
    expenses: bizAExpenses.map((e) => ({ ...e, createdBy: 'owner_A' })),
    customers: [],
    marketplaceOrders: [],
    shipments: [],
    queue: [
      {
        id: 'op_b_only',
        clientTxId: 'tx_b',
        scopeKey: 'owner_B::biz_B',
        uid: 'owner_B',
        businessId: 'biz_B',
        module: 'expenses',
        opType: 'expense_create',
        entityId: 'exp_b_queued',
        summary: 'Biz B Water',
        payload: {
          ownerId: 'owner_B',
          actorUid: 'owner_B',
          title: 'Biz B Water',
          category: 'water',
          amount: 12_000,
          paymentMethod: 'mpesa',
          expenseDate: '2026-12-21',
        },
        status: 'pending',
        attemptCount: 0,
        createdAtMs: 5000,
        recordedOfflineAtIso: '2026-12-21T09:30:00.000Z',
        nextRetryAtMs: 5000,
      },
    ],
    activeUid: 'owner_A',
    activeBusinessId: 'biz_A',
  });
  assert.equal(isolated.expenses.length, 1);
  assert.equal(isolated.expenses[0].id, 'exp_5000_a');
});

test('getFriendlyErrorMessage distinguishes write permission and unverified-email errors from read errors', () => {
  const createErr = new Error(
    JSON.stringify({
      error: 'Missing or insufficient permissions.',
      authInfo: { userId: 'uid_test', email: 'test@example.com', emailVerified: true },
      operationType: 'create',
      path: 'expenses',
    }),
  );
  assert.equal(
    getFriendlyErrorMessage(createErr, { language: 'sw' }),
    'Huna ruhusa ya kuhifadhi au kubadilisha taarifa hizi.',
  );

  const updateErr = new Error(
    JSON.stringify({
      error: 'Missing or insufficient permissions.',
      authInfo: { userId: 'uid_test', email: 'test@example.com', emailVerified: true },
      operationType: 'update',
      path: 'expenses/exp_1',
    }),
  );
  assert.equal(
    getFriendlyErrorMessage(updateErr, { language: 'en' }),
    'You do not have permission to save or update this information.',
  );

  const unverifiedErr = new Error(
    JSON.stringify({
      error: 'Missing or insufficient permissions.',
      authInfo: { userId: 'uid_test', email: 'test@example.com', emailVerified: false },
      operationType: 'create',
      path: 'expenses',
    }),
  );
  assert.equal(
    getFriendlyErrorMessage(unverifiedErr, { language: 'sw' }),
    'Tafadhali thibitisha barua pepe yako kwanza ili uweze kuhifadhi au kubadilisha taarifa hizi.',
  );
  assert.equal(getFriendlyErrorMessage(unverifiedErr, { language: 'sw' }).includes('uid_test'), false);
  assert.equal(getFriendlyErrorMessage(unverifiedErr, { language: 'sw' }).includes('test@example.com'), false);
});

console.log(`\nAll ${passed} expense management tests passed.`);
