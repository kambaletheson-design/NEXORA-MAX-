import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../api/_app.js';
import { computeSalesAggregation } from '../shared/salesAggregation.js';
import {
  buildFallbackWeeklyAiAnalysis,
  buildWeeklyReportDocId,
  checkWeeklyReportingRollover,
  compareWeeklyReports,
  computeWeeklyBusinessReport,
  findWeeksNeedingClosureOrSync,
  getWeeklyCycleBounds,
  resolveWeeklyCycleTimezone,
  WEEKLY_CYCLE_TIMEZONE,
} from '../shared/weeklyCycleEngine.js';
import type {
  DebtPaymentRecord,
  DebtRecord,
  Expense,
  Income,
  Product,
  Purchase,
  Sale,
  StockMovementRecord,
} from '../src/types/domain.js';

async function withTestServer(
  app: ReturnType<typeof createApiApp>,
  fn: (baseUrl: string) => Promise<void>,
) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
}

async function runWeeklyCycleTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('getWeeklyCycleBounds & resolveWeeklyCycleTimezone enforce Monday 00:00 – Sunday 23:59:59 in Africa/Dar_es_Salaam', () => {
    assert.equal(resolveWeeklyCycleTimezone(undefined), WEEKLY_CYCLE_TIMEZONE);
    assert.equal(resolveWeeklyCycleTimezone(''), WEEKLY_CYCLE_TIMEZONE);
    assert.equal(resolveWeeklyCycleTimezone('UTC'), WEEKLY_CYCLE_TIMEZONE);
    assert.equal(resolveWeeklyCycleTimezone('Africa/Nairobi'), 'Africa/Nairobi');

    // 2026-12-06T20:59:59Z === 2026-12-06 23:59:59 EAT (Sunday final second, still same Mon-Sun week)
    const sundayNightEat = getWeeklyCycleBounds('2026-12-06T20:59:59Z', 'UTC');
    assert.equal(sundayNightEat.timezone, 'Africa/Dar_es_Salaam');
    assert.equal(sundayNightEat.weekStartDate, '2026-11-30');
    assert.equal(sundayNightEat.weekEndDate, '2026-12-06');
    assert.equal(sundayNightEat.weekStartIso, '2026-11-30T00:00:00');
    assert.equal(sundayNightEat.weekEndIso, '2026-12-06T23:59:59');

    // 2026-12-06T21:00:01Z === 2026-12-07 00:00:01 EAT (Monday opening second, new week begins)
    const mondayEarlyEat = getWeeklyCycleBounds('2026-12-06T21:00:01Z', WEEKLY_CYCLE_TIMEZONE);
    assert.equal(mondayEarlyEat.weekStartDate, '2026-12-07');
    assert.equal(mondayEarlyEat.weekEndDate, '2026-12-13');
    assert.equal(mondayEarlyEat.previousWeekStartDate, '2026-11-30');
    assert.equal(mondayEarlyEat.previousWeekEndDate, '2026-12-06');
  });

  await test('computeWeeklyBusinessReport calculates exact weekly financials, debts, payments, and inventory without mutating permanent records', () => {
    const products: Product[] = [
      {
        id: 'p1',
        businessId: 'biz-w1',
        ownerId: 'u1',
        createdBy: 'u1',
        sku: 'SUG-1',
        name: 'Sukari 1kg',
        category: 'Groceries',
        unit: 'kg',
        costPrice: 2500,
        sellingPrice: 3500,
        quantity: 42,
        minStockLevel: 10,
        status: 'active',
      },
      {
        id: 'p2',
        businessId: 'biz-w1',
        ownerId: 'u1',
        createdBy: 'u1',
        sku: 'OIL-5',
        name: 'Cooking Oil 5L',
        category: 'Groceries',
        unit: 'cans',
        costPrice: 18000,
        sellingPrice: 24000,
        quantity: 2,
        minStockLevel: 5,
        status: 'active',
      },
      // Separate business product (must never bleed into biz-w1 report)
      {
        id: 'p-other-biz',
        businessId: 'biz-other',
        ownerId: 'u1',
        createdBy: 'u1',
        sku: 'OTH-1',
        name: 'Other Biz Flour',
        category: 'Groceries',
        unit: 'kg',
        costPrice: 1000,
        sellingPrice: 2000,
        quantity: 999,
        minStockLevel: 5,
        status: 'active',
      },
    ];

    const sales: Sale[] = [
      {
        id: 's-week1-a',
        businessId: 'biz-w1',
        ownerId: 'u1',
        createdBy: 'u1',
        invoiceNumber: 'INV-101',
        customerName: 'Juma',
        items: [
          {
            productId: 'p1',
            sku: 'SUG-1',
            productName: 'Sukari 1kg',
            unit: 'kg',
            quantity: 10,
            unitPrice: 3500,
            costPrice: 2500,
            lineTotal: 35000,
          },
        ],
        subtotal: 35000,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 35000,
        totalCost: 25000,
        amountPaid: 35000,
        balanceDue: 0,
        paymentMethod: 'cash',
        paymentStatus: 'paid',
        saleDate: '2026-11-30',
      },
      {
        id: 's-week1-b',
        businessId: 'biz-w1',
        ownerId: 'u1',
        createdBy: 'u1',
        invoiceNumber: 'INV-102',
        customerName: 'Neema',
        items: [
          {
            productId: 'p2',
            sku: 'OIL-5',
            productName: 'Cooking Oil 5L',
            unit: 'cans',
            quantity: 2,
            unitPrice: 24000,
            costPrice: 18000,
            lineTotal: 48000,
          },
        ],
        subtotal: 48000,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 48000,
        totalCost: 36000,
        amountPaid: 20000,
        balanceDue: 28000,
        paymentMethod: 'mobile_money',
        paymentStatus: 'partial',
        linkedDebtId: 'debt-cust-1',
        saleDate: '2026-12-03',
      },
      // Sale in new week (should NOT leak into closed week 2026-11-30)
      {
        id: 's-week2-c',
        businessId: 'biz-w1',
        ownerId: 'u1',
        createdBy: 'u1',
        invoiceNumber: 'INV-201',
        customerName: 'Halima',
        items: [],
        subtotal: 99000,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 99000,
        totalCost: 60000,
        amountPaid: 99000,
        balanceDue: 0,
        paymentMethod: 'cash',
        paymentStatus: 'paid',
        saleDate: '2026-12-07',
      },
      // Sale from another business in week 1 (must strictly isolate)
      {
        id: 's-other-biz',
        businessId: 'biz-other',
        ownerId: 'u1',
        createdBy: 'u1',
        invoiceNumber: 'INV-OTH',
        customerName: 'Other Customer',
        items: [],
        subtotal: 500000,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 500000,
        totalCost: 200000,
        amountPaid: 500000,
        balanceDue: 0,
        paymentMethod: 'cash',
        paymentStatus: 'paid',
        saleDate: '2026-12-02',
      },
    ];

    const expenses: Expense[] = [
      {
        id: 'exp-1',
        businessId: 'biz-w1',
        ownerId: 'u1',
        createdBy: 'u1',
        title: 'Transport',
        category: 'transport',
        amount: 7000,
        paymentMethod: 'cash',
        expenseDate: '2026-12-02',
      },
      {
        id: 'exp-other-biz',
        businessId: 'biz-other',
        ownerId: 'u1',
        createdBy: 'u1',
        title: 'Other Rent',
        category: 'rent',
        amount: 120000,
        paymentMethod: 'cash',
        expenseDate: '2026-12-02',
      },
    ];

    const incomes: Income[] = [
      {
        id: 'inc-1',
        businessId: 'biz-w1',
        ownerId: 'u1',
        createdBy: 'u1',
        title: 'Packaging fee',
        source: 'service_fee',
        amount: 2000,
        paymentMethod: 'cash',
        incomeDate: '2026-12-04',
      },
    ];

    const purchases: Purchase[] = [
      {
        id: 'pur-1',
        businessId: 'biz-w1',
        ownerId: 'u1',
        createdBy: 'u1',
        orderNumber: 'PO-1',
        supplierName: 'Wholesale Co',
        productId: 'p1',
        productName: 'Sukari 1kg',
        quantity: 20,
        unitCost: 2500,
        totalCost: 50000,
        paymentStatus: 'unpaid',
        status: 'received',
        purchaseDate: '2026-12-01',
      },
    ];

    const debts: DebtRecord[] = [
      {
        id: 'debt-cust-1',
        businessId: 'biz-w1',
        ownerId: 'u1',
        createdBy: 'u1',
        debtType: 'customer',
        counterpartyName: 'Neema',
        originalAmount: 48000,
        amountPaid: 20000,
        remainingBalance: 28000,
        debtDate: '2026-12-03',
        dueDate: '2026-12-10',
        status: 'partial',
        saleId: 's-week1-b',
      },
      {
        id: 'debt-sup-1',
        businessId: 'biz-w1',
        ownerId: 'u1',
        createdBy: 'u1',
        debtType: 'business',
        counterpartyName: 'Wholesale Co',
        originalAmount: 50000,
        amountPaid: 0,
        remainingBalance: 50000,
        debtDate: '2026-12-01',
        dueDate: '2026-12-15',
        status: 'pending',
        saleId: 'pur-1',
      },
      {
        id: 'debt-other-biz',
        businessId: 'biz-other',
        ownerId: 'u1',
        createdBy: 'u1',
        debtType: 'customer',
        counterpartyName: 'Wrong Biz Debtor',
        originalAmount: 300000,
        amountPaid: 0,
        remainingBalance: 300000,
        debtDate: '2026-12-01',
        dueDate: '2026-12-20',
        status: 'pending',
      },
    ];

    const debtPayments: DebtPaymentRecord[] = [
      {
        id: 'pay_init_s-week1-b',
        debtId: 'debt-cust-1',
        businessId: 'biz-w1',
        ownerId: 'u1',
        createdBy: 'u1',
        debtType: 'customer',
        counterpartyName: 'Neema',
        amountPaid: 20000,
        paymentDate: '2026-12-03',
        paymentMethod: 'mobile_money',
        remainingBalanceAfter: 28000,
        saleId: 's-week1-b',
      },
    ];

    const stockMovements: StockMovementRecord[] = [
      {
        id: 'mv-1',
        businessId: 'biz-w1',
        ownerId: 'u1',
        productId: 'p1',
        productName: 'Sukari 1kg',
        sku: 'SUG-1',
        movementType: 'adjustment',
        previousQuantity: 40,
        quantityChange: 2,
        newQuantity: 42,
        reason: 'audit_recount',
        actorUid: 'u1',
        actorName: 'Owner',
        requiresApproval: false,
        createdAt: '2026-12-02T10:00:00Z',
      },
    ];

    const productsSnapshotBefore = JSON.stringify(products);
    const debtsSnapshotBefore = JSON.stringify(debts);
    const salesSnapshotBefore = JSON.stringify(sales);
    const expensesSnapshotBefore = JSON.stringify(expenses);

    const report = computeWeeklyBusinessReport({
      businessId: 'biz-w1',
      ownerId: 'u1',
      businessName: 'Duka La Jirani',
      currency: 'TZS',
      timezone: WEEKLY_CYCLE_TIMEZONE,
      weekStartDate: '2026-11-30',
      status: 'closed',
      generationSource: 'auto_catchup',
      sales,
      expenses,
      incomes,
      purchases,
      products,
      debts,
      debtPayments,
      stockMovements,
    });

    assert.equal(report.id, 'wrep_biz-w1_20261130');
    assert.equal(report.totalSales, 83000);
    assert.equal(report.salesCount, 2);
    assert.equal(report.cogs, 61000);
    assert.equal(report.grossProfit, 22000);
    assert.equal(report.otherIncome, 2000);
    assert.equal(report.totalExpenses, 7000);
    assert.equal(report.netProfit, 17000); // 22000 + 2000 - 7000
    assert.equal(report.paymentsReceived, 55000); // 35000 cash + 20000 pay_init
    assert.equal(report.outstandingCustomerDebts, 28000); // single source, no double counting
    assert.equal(report.supplierDebts, 50000);
    assert.equal(report.inventoryMovements.unitsSoldInWeek, 12);
    assert.equal(report.inventoryMovements.unitsPurchasedInWeek, 20);
    assert.equal(report.inventoryMovements.stockAdjustmentsAdded, 2);
    assert.equal(report.inventoryMovements.closingStockUnits, 44);
    assert.equal(report.inventoryMovements.lowStockCount, 1);

    // Confirm permanent product quantities, debts, sales, and expenses were completely untouched
    assert.equal(JSON.stringify(products), productsSnapshotBefore);
    assert.equal(JSON.stringify(debts), debtsSnapshotBefore);
    assert.equal(JSON.stringify(sales), salesSnapshotBefore);
    assert.equal(JSON.stringify(expenses), expensesSnapshotBefore);

    // Check deterministic comparison & fallback Swahili/French/English insights + Firestore key bound (<= 45)
    const week2Report = computeWeeklyBusinessReport({
      businessId: 'biz-w1',
      ownerId: 'u1',
      businessName: 'Duka La Jirani',
      currency: 'TZS',
      timezone: WEEKLY_CYCLE_TIMEZONE,
      weekStartDate: '2026-12-07',
      status: 'closed',
      sales,
      expenses,
      incomes,
      purchases,
      products,
      debts,
      debtPayments,
      previousWeekReport: report,
      existingAiInsights: buildFallbackWeeklyAiAnalysis(report, 'sw'),
    });
    assert.ok(Object.keys(week2Report).length + 2 <= 45, 'Weekly report + Firestore timestamps must stay within rules key bound');
    const cmp = compareWeeklyReports(week2Report, report);
    assert.equal(cmp.salesDelta, 16000); // 99000 - 83000

    const swFallback = buildFallbackWeeklyAiAnalysis(report, 'sw');
    assert.equal(swFallback.language, 'sw');
    assert.ok(swFallback.executiveSummary.includes('83,000'));
    assert.ok(swFallback.recommendations.length >= 2);
  });

  await test('Monday opening resets weekly counters & filters cleanly without losing prior reports or permanent data', () => {
    const mondayMorning = new Date('2026-12-06T21:05:00Z'); // Monday 2026-12-07 00:05 EAT
    const sameWeekRollover = checkWeeklyReportingRollover('2026-12-07', 'UTC', mondayMorning);
    assert.equal(sameWeekRollover.rolledOver, false);
    assert.equal(sameWeekRollover.currentWeekStartDate, '2026-12-07');

    const newWeekRollover = checkWeeklyReportingRollover('2026-11-30', 'UTC', mondayMorning);
    assert.equal(newWeekRollover.rolledOver, true);
    assert.equal(newWeekRollover.currentWeekStartDate, '2026-12-07');
    assert.equal(newWeekRollover.currentWeekEndDate, '2026-12-13');

    // Sales from previous week must not count in the brand-new Monday weekly counter, while all-time total & unpaid balances remain preserved
    const salesBeforeNewSale: Sale[] = [
      {
        id: 's-prev-week',
        businessId: 'biz-roll',
        ownerId: 'u1',
        createdBy: 'u1',
        invoiceNumber: 'INV-10',
        customerName: 'Khadija',
        items: [],
        subtotal: 45000,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 45000,
        totalCost: 30000,
        amountPaid: 20000,
        balanceDue: 25000,
        paymentMethod: 'cash',
        paymentStatus: 'partial',
        saleDate: '2026-12-06',
      },
    ];
    const mondayStartSummary = computeSalesAggregation(salesBeforeNewSale, {
      businessId: 'biz-roll',
      timezone: WEEKLY_CYCLE_TIMEZONE,
      referenceDate: mondayMorning,
    });
    assert.equal(mondayStartSummary.weekSalesTotal, 0);
    assert.equal(mondayStartSummary.weekTransactionsCount, 0);
    assert.equal(mondayStartSummary.allTimeSalesTotal, 45000);
    assert.equal(mondayStartSummary.totalOutstandingPayments, 25000);
  });

  await test('findWeeksNeedingClosureOrSync prevents duplicates and detects offline post-close reconciliation via txFingerprint', () => {
    const baseSales: Sale[] = [
      {
        id: 's-old',
        businessId: 'biz-w2',
        ownerId: 'u1',
        createdBy: 'u1',
        invoiceNumber: 'INV-1',
        customerName: 'Asha',
        items: [],
        subtotal: 10000,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 10000,
        totalCost: 5000,
        amountPaid: 10000,
        balanceDue: 0,
        paymentMethod: 'cash',
        paymentStatus: 'paid',
        saleDate: '2026-11-18', // Wednesday of week 2026-11-16
      },
      // Unrelated business transaction on 2026-11-02 must NOT trigger closure for biz-w2
      {
        id: 's-unrelated-biz',
        businessId: 'biz-other',
        ownerId: 'u1',
        createdBy: 'u1',
        invoiceNumber: 'INV-X',
        customerName: 'Someone',
        items: [],
        subtotal: 9000,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 9000,
        totalCost: 4000,
        amountPaid: 9000,
        balanceDue: 0,
        paymentMethod: 'cash',
        paymentStatus: 'paid',
        saleDate: '2026-11-02',
      },
    ];

    const discovery = findWeeksNeedingClosureOrSync({
      businessId: 'biz-w2',
      sales: baseSales,
      expenses: [],
      incomes: [],
      purchases: [],
      debtPayments: [],
      existingClosedReports: [{ weekStartDate: '2026-11-23', txFingerprint: 'abc' }],
      referenceDate: new Date('2026-12-08T09:00:00Z'), // Week 2026-12-07..2026-12-13
      timezone: WEEKLY_CYCLE_TIMEZONE,
    });

    assert.deepEqual(discovery.missingWeekStarts, ['2026-11-16', '2026-11-30']);
    assert.equal(discovery.currentWeekBounds.weekStartDate, '2026-12-07');
    assert.equal(buildWeeklyReportDocId('biz-w2', '2026-11-16'), 'wrep_biz-w2_20261116');

    // Re-running once missing weeks are closed returns zero duplicates
    const afterClose = findWeeksNeedingClosureOrSync({
      businessId: 'biz-w2',
      sales: baseSales,
      expenses: [],
      incomes: [],
      purchases: [],
      debtPayments: [],
      existingClosedReports: [
        { weekStartDate: '2026-11-16', txFingerprint: 'fp1' },
        { weekStartDate: '2026-11-23', txFingerprint: 'abc' },
        { weekStartDate: '2026-11-30', txFingerprint: 'fp3' },
      ],
      referenceDate: new Date('2026-12-08T09:00:00Z'),
      timezone: WEEKLY_CYCLE_TIMEZONE,
    });
    assert.deepEqual(afterClose.missingWeekStarts, []);

    // Offline queued sale from 2026-11-19 syncs later -> txFingerprint changes so existing report updates cleanly instead of duplicating
    const initialW1 = computeWeeklyBusinessReport({
      businessId: 'biz-w2',
      ownerId: 'u1',
      businessName: 'Biz Two',
      currency: 'TZS',
      timezone: WEEKLY_CYCLE_TIMEZONE,
      weekStartDate: '2026-11-16',
      status: 'closed',
      sales: baseSales,
      expenses: [],
      incomes: [],
      purchases: [],
      products: [],
      debts: [],
      debtPayments: [],
    });
    const syncedOfflineW1 = computeWeeklyBusinessReport({
      businessId: 'biz-w2',
      ownerId: 'u1',
      businessName: 'Biz Two',
      currency: 'TZS',
      timezone: WEEKLY_CYCLE_TIMEZONE,
      weekStartDate: '2026-11-16',
      status: 'closed',
      generationSource: 'offline_reconcile',
      sales: [
        ...baseSales,
        {
          id: 's-offline-queued',
          businessId: 'biz-w2',
          ownerId: 'u1',
          createdBy: 'u1',
          invoiceNumber: 'INV-OFF-1',
          customerName: 'Musa',
          items: [],
          subtotal: 15000,
          taxAmount: 0,
          discountAmount: 0,
          totalAmount: 15000,
          totalCost: 8000,
          amountPaid: 15000,
          balanceDue: 0,
          paymentMethod: 'cash',
          paymentStatus: 'paid',
          saleDate: '2026-11-19',
        },
      ],
      expenses: [],
      incomes: [],
      purchases: [],
      products: [],
      debts: [],
      debtPayments: [],
    });
    assert.equal(syncedOfflineW1.id, initialW1.id);
    assert.notEqual(syncedOfflineW1.txFingerprint, initialW1.txFingerprint);
    assert.equal(syncedOfflineW1.totalSales, 25000);
  });

  await test('POST /api/weekly-reports/analyze enforces auth/permissions and returns grounded AI insights', async () => {
    const app = createApiApp({
      aiDeps: {
        verifyToken: async () => ({
          uid: 'user-owner',
          email: 'owner@example.com',
          emailVerified: true,
          disabled: false,
        }),
        verifyBusinessAccess: async () => ({
          ok: true,
          ownerId: 'user-owner',
          isOwner: true,
        }),
        generateContent: async () => ({
          text: JSON.stringify({
            headline: 'Mauzo yaliongezeka hadi TZS 83,000 wiki hii',
            executiveSummary: 'Wiki imefungwa na faida halisi ya TZS 17,000.',
            salesTrendDirection: 'rose',
            salesComparisonNote: 'Mauzo yameongezeka kwa 15% kuliko wiki iliyopita.',
            topProductsSummary: 'Sukari 1kg ndiyo iliyouza zaidi (10 kg).',
            expenseTrendNote: 'Gharama zilikuwa TZS 7,000 pekee.',
            debtObservation: 'Madeni ya wateja ni TZS 28,000.',
            recommendations: [
              'Fuatilia deni la Neema la TZS 28,000.',
              'Ongeza stoo ya Cooking Oil 5L.',
            ],
          }),
        }),
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const unauthRes = await fetch(`${baseUrl}/api/weekly-reports/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(unauthRes.status, 401);

      const res = await fetch(`${baseUrl}/api/weekly-reports/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-valid' },
        body: JSON.stringify({
          businessId: 'biz-w1',
          language: 'sw',
          report: {
            weekStartDate: '2026-11-30',
            weekEndDate: '2026-12-06',
            businessName: 'Duka La Jirani',
            currency: 'TZS',
            totalSales: 83000,
            salesCount: 2,
            otherIncome: 2000,
            cogs: 61000,
            grossProfit: 22000,
            totalExpenses: 7000,
            expensesCount: 1,
            netProfit: 17000,
            profitMarginPct: 20.5,
            paymentsReceived: 55000,
            paymentsReceivedCount: 2,
            outstandingCustomerDebts: 28000,
            unpaidCustomerDebtsCount: 1,
            supplierDebts: 50000,
            unpaidSupplierDebtsCount: 1,
            supplierPaymentsMade: 0,
            expenseByCategory: { transport: 7000 },
            productsSold: [
              {
                productId: 'p1',
                productName: 'Sukari 1kg',
                unitsSold: 10,
                revenue: 35000,
                cogs: 25000,
                remainingStock: 42,
              },
            ],
          },
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        source: string;
        insights: { headline: string; language: string; recommendations: string[] };
      };
      assert.equal(body.source, 'ai');
      assert.equal(body.insights.language, 'sw');
      assert.ok(body.insights.headline.includes('83,000'));
      assert.equal(body.insights.recommendations.length, 2);
    });
  });

  console.log(`\nALL WEEKLY BUSINESS CYCLE TESTS PASSED (${passed} suites).`);
}

runWeeklyCycleTests().catch((err) => {
  console.error('WEEKLY CYCLE TEST FAILURE:', err);
  process.exit(1);
});
