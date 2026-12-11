import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  buildFallbackDailyAiInsights,
  buildGroundedDailySummaryBrief,
  buildNotificationPayloadsFromReport,
  computeDailyBusinessMetrics,
  DEFAULT_DAILY_NOTIFICATION_TIME,
  getBusinessDateAndTime,
  isScheduleDue,
  isValidPreferredTime,
} from '../shared/dailyReportCalculator.js';
import { createApiApp, getResolvedGeminiApiKeys } from '../api/_app.js';

async function runTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('isValidPreferredTime validates HH:MM 24h strings strictly and defaults to 07:00 AM', () => {
    assert.equal(DEFAULT_DAILY_NOTIFICATION_TIME, '07:00');
    assert.equal(isValidPreferredTime('07:00'), true);
    assert.equal(isValidPreferredTime('08:00'), true);
    assert.equal(isValidPreferredTime('23:59'), true);
    assert.equal(isValidPreferredTime('00:05'), true);
    assert.equal(isValidPreferredTime('24:00'), false);
    assert.equal(isValidPreferredTime('8:00'), false);
    assert.equal(isValidPreferredTime('invalid'), false);
  });

  await test('isScheduleDue handles 7:00 AM boundaries across timezones and prevents duplicates', () => {
    // 2026-05-10T04:00:00Z is 07:00 in Africa/Dar_es_Salaam (UTC+3), 00:00 in America/New_York (EDT UTC-4), 13:00 in Asia/Tokyo (UTC+9)
    const exact7AmDar = new Date('2026-05-10T04:00:00.000Z');
    const dar = getBusinessDateAndTime('Africa/Dar_es_Salaam', exact7AmDar);
    assert.equal(dar.isoDate, '2026-05-10');
    assert.equal(dar.timeHHMM, '07:00');
    assert.equal(dar.greetingPeriod, 'morning');

    const before7AmDar = new Date('2026-05-10T03:59:00.000Z');
    assert.equal(isScheduleDue('07:00', 'Africa/Dar_es_Salaam', '2026-05-09', before7AmDar), false);
    assert.equal(isScheduleDue('07:00', 'Africa/Dar_es_Salaam', '2026-05-09', exact7AmDar), true);
    // Already sent today -> strict deduplication
    assert.equal(isScheduleDue('07:00', 'Africa/Dar_es_Salaam', '2026-05-10', exact7AmDar), false);
    // Fallback when invalid preferredTime is passed defaults to 07:00
    assert.equal(isScheduleDue('invalid', 'Africa/Dar_es_Salaam', '2026-05-09', before7AmDar), false);
    assert.equal(isScheduleDue('invalid', 'Africa/Dar_es_Salaam', '2026-05-09', exact7AmDar), true);
    // Tokyo is 13:00 -> due; New York is 00:00 -> not due
    assert.equal(isScheduleDue('07:00', 'Asia/Tokyo', '2026-05-09', exact7AmDar), true);
    assert.equal(isScheduleDue('07:00', 'America/New_York', '2026-05-09', exact7AmDar), false);

    // 2026-05-10T05:15:00Z is 08:15 in Africa/Nairobi (UTC+3), 01:15 in America/New_York (EDT UTC-4)
    const nowUtc = new Date('2026-05-10T05:15:00.000Z');
    const nairobi = getBusinessDateAndTime('Africa/Nairobi', nowUtc);
    assert.equal(nairobi.isoDate, '2026-05-10');
    assert.equal(nairobi.timeHHMM, '08:15');
    assert.equal(nairobi.greetingPeriod, 'morning');

    const ny = getBusinessDateAndTime('America/New_York', nowUtc);
    assert.equal(ny.isoDate, '2026-05-10');
    assert.equal(ny.timeHHMM, '01:15');

    assert.equal(isScheduleDue('08:00', 'Africa/Nairobi', '2026-05-09', nowUtc), true);
    assert.equal(isScheduleDue('08:00', 'Africa/Nairobi', '2026-05-10', nowUtc), false);
    assert.equal(isScheduleDue('08:00', 'America/New_York', '2026-05-09', nowUtc), false);
  });

  await test('computeDailyBusinessMetrics calculates exact ledger metrics with zero invented data', () => {
    const metrics = computeDailyBusinessMetrics({
      businessId: 'biz_alpha',
      businessName: 'Zuri AgroMart',
      ownerId: 'user_owner_1',
      currency: 'KES',
      timezone: 'Africa/Nairobi',
      reportDate: '2026-05-10',
      products: [
        {
          id: 'p1',
          sku: 'MAIZE-50',
          name: 'Maize Flour 50kg',
          unit: 'bags',
          quantity: 12,
          minStockLevel: 5,
          costPrice: 2000,
          status: 'active',
        },
        {
          id: 'p2',
          sku: 'SUGAR-2',
          name: 'Refined Sugar 2kg',
          unit: 'pcs',
          quantity: 3,
          minStockLevel: 10,
          costPrice: 300,
          status: 'active',
        },
        {
          id: 'p3',
          sku: 'OIL-1',
          name: 'Cooking Oil 1L',
          unit: 'bottles',
          quantity: 0,
          minStockLevel: 8,
          costPrice: 400,
          status: 'active',
        },
        {
          id: 'p_arch',
          sku: 'OLD-1',
          name: 'Archived Item',
          unit: 'pcs',
          quantity: 50,
          minStockLevel: 5,
          costPrice: 100,
          status: 'archived',
        },
      ],
      sales: [
        {
          id: 's1',
          invoiceNumber: 'INV-101',
          customerName: 'Amina Wholesale',
          saleDate: '2026-05-10',
          totalAmount: 15000,
          totalCost: 9000,
          balanceDue: 4000,
          items: [
            {
              productId: 'p1',
              productName: 'Maize Flour 50kg',
              sku: 'MAIZE-50',
              quantity: 5,
              lineTotal: 12500,
            },
            {
              productId: 'p2',
              productName: 'Refined Sugar 2kg',
              sku: 'SUGAR-2',
              quantity: 5,
              lineTotal: 2500,
            },
          ],
        },
        {
          id: 's_prev',
          invoiceNumber: 'INV-099',
          customerName: 'Past Customer',
          saleDate: '2026-05-09',
          totalAmount: 10000,
          totalCost: 6000,
          balanceDue: 0,
          items: [],
        },
      ],
      expenses: [
        { id: 'e1', title: 'Fuel', category: 'transport', amount: 3000, expenseDate: '2026-05-10' },
        { id: 'e2', title: 'Packaging', category: 'supplies', amount: 1500, expenseDate: '2026-05-10' },
        { id: 'e_p1', title: 'Old Exp 1', category: 'utilities', amount: 1000, expenseDate: '2026-05-08' },
        { id: 'e_p2', title: 'Old Exp 2', category: 'utilities', amount: 2000, expenseDate: '2026-05-05' },
      ],
      incomes: [{ id: 'inc1', title: 'Delivery fee', amount: 500, incomeDate: '2026-05-10' }],
      purchases: [
        {
          id: 'pur1',
          orderNumber: 'PO-12',
          supplierName: 'Rift Millers',
          productName: 'Maize Flour 50kg',
          totalCost: 7000,
          paymentStatus: 'unpaid',
          purchaseDate: '2026-05-09',
        },
      ],
      shipments: [
        {
          id: 'sh1',
          trackingCode: 'TRK-88',
          origin: 'Nakuru',
          destination: 'Nairobi',
          status: 'in_transit',
          scheduledDate: '2026-05-11',
        },
      ],
    });

    assert.equal(metrics.totalDailySales, 15000);
    assert.equal(metrics.salesCount, 1);
    assert.equal(metrics.otherDailyIncome, 500);
    assert.equal(metrics.dailyCogs, 9000);
    assert.equal(metrics.totalDailyExpenses, 4500);
    assert.equal(metrics.expensesCount, 2);
    // Profit = 15000 + 500 - 9000 - 4500 = 2000
    assert.equal(metrics.dailyProfitOrLoss, 2000);
    // Day-over-day vs 2026-05-09 (10000 sales, 6000 cogs, 0 exp -> 4000 profit)
    assert.equal(metrics.previousDaySummary.reportDate, '2026-05-09');
    assert.equal(metrics.previousDaySummary.totalSales, 10000);
    assert.equal(metrics.previousDaySummary.salesDelta, 5000);
    assert.equal(metrics.previousDaySummary.salesChangePct, 50);
    assert.equal(metrics.previousDaySummary.profitOrLoss, 4000);
    assert.equal(metrics.previousDaySummary.profitDelta, -2000);

    assert.equal(metrics.activeProductCount, 3);
    // Remaining active stock = 12 + 3 + 0 = 15 (archived 50 excluded)
    assert.equal(metrics.totalRemainingStockUnits, 15);
    // Stock cost value = 12*2000 + 3*300 + 0*400 = 24900 (archived excluded)
    assert.equal(metrics.hasReliableStockCostData, true);
    assert.equal(metrics.productsWithCostCount, 3);
    assert.equal(metrics.availableStockValue, 24900);

    assert.equal(metrics.outOfStockCount, 1);
    assert.equal(metrics.lowStockProducts.length, 2);
    assert.equal(metrics.productsSold.length, 2);
    assert.equal(metrics.productsSold[0].productId, 'p1');
    // Baseline over 2 prior days: (1000 + 2000) / 2 = 1500; today = 4500 -> +200%
    assert.equal(metrics.baselineDailyExpenseAvg, 1500);
    assert.equal(metrics.expenseChangePct, 200);
    assert.equal(metrics.outstandingDebts, 4000);
    assert.equal(metrics.unpaidSalesCount, 1);
    assert.equal(metrics.unpaidPurchasesCount, 1);
    assert.ok(metrics.importantChanges.some((c) => c.includes('out of stock')));
    assert.ok(metrics.importantChanges.some((c) => c.includes('200%')));
  });

  await test('debtSummary categorizes overdue, due_today, approaching, and unscheduled debts honestly', () => {
    const metrics = computeDailyBusinessMetrics({
      businessId: 'biz_debts',
      businessName: 'Mambo Traders',
      ownerId: 'owner_debts',
      currency: 'TZS',
      timezone: 'Africa/Dar_es_Salaam',
      reportDate: '2026-05-10',
      products: [],
      expenses: [],
      sales: [
        {
          id: 's_over',
          invoiceNumber: 'INV-201',
          customerName: 'Juma Hardware',
          customerPhone: '+255712000111',
          saleDate: '2026-04-20',
          dueDate: '2026-05-05',
          totalAmount: 100000,
          totalCost: 60000,
          balanceDue: 65000,
          items: [],
        },
        {
          id: 's_today',
          invoiceNumber: 'INV-202',
          customerName: 'Asha MiniMart',
          saleDate: '2026-05-01',
          dueDate: '2026-05-10',
          totalAmount: 50000,
          totalCost: 30000,
          balanceDue: 50000,
          items: [],
        },
        {
          id: 's_soon',
          invoiceNumber: 'INV-203',
          customerName: 'Kariakoo Supplies',
          saleDate: '2026-05-08',
          dueDate: '2026-05-14',
          totalAmount: 40000,
          totalCost: 20000,
          balanceDue: 40000,
          items: [],
        },
        {
          id: 's_nodate',
          invoiceNumber: 'INV-204',
          customerName: 'Mwinyi Kiosk',
          saleDate: '2026-05-09',
          totalAmount: 25000,
          totalCost: 15000,
          balanceDue: 25000,
          items: [],
        },
      ],
    });

    assert.equal(metrics.debtSummary.openInvoicesCount, 4);
    assert.equal(metrics.debtSummary.totalOutstandingDebt, 180000);
    assert.equal(metrics.debtSummary.overdueCount, 1);
    assert.equal(metrics.debtSummary.overdueAmount, 65000);
    assert.equal(metrics.debtSummary.dueTodayCount, 1);
    assert.equal(metrics.debtSummary.dueTodayAmount, 50000);
    assert.equal(metrics.debtSummary.approachingCount, 1);
    assert.equal(metrics.debtSummary.approachingAmount, 40000);
    assert.equal(metrics.debtSummary.noDueDateCount, 1);
    assert.equal(metrics.debtSummary.noDueDateAmount, 25000);

    const overdueItem = metrics.debtSummary.alerts.find((a) => a.saleId === 's_over');
    assert.equal(overdueItem?.priority, 'high');
    assert.equal(overdueItem?.daysDelta, 5);
    assert.ok(overdueItem?.recommendedAction.includes('Juma Hardware'));
    assert.ok(overdueItem?.recommendedAction.includes('+255712000111'));

    const todayItem = metrics.debtSummary.alerts.find((a) => a.saleId === 's_today');
    assert.equal(todayItem?.priority, 'high');
    assert.equal(todayItem?.status, 'due_today');

    const soonItem = metrics.debtSummary.alerts.find((a) => a.saleId === 's_soon');
    assert.equal(soonItem?.priority, 'medium');
    assert.equal(soonItem?.daysDelta, -4);

    const noDateItem = metrics.debtSummary.alerts.find((a) => a.saleId === 's_nodate');
    assert.equal(noDateItem?.dueDate, null);
    assert.equal(noDateItem?.status, 'no_due_date');
    assert.equal(noDateItem?.priority, 'low');
  });

  await test('smart stock forecasting computes demand velocity when sufficient and returns nulls when insufficient history', () => {
    const products = [
      {
        id: 'p_fast',
        sku: 'FAST-1',
        name: 'Fast Rice 5kg',
        unit: 'bags',
        quantity: 12,
        minStockLevel: 5,
        status: 'active',
      },
      {
        id: 'p_slow',
        sku: 'SLOW-1',
        name: 'Slow Kettle',
        unit: 'pcs',
        quantity: 30,
        minStockLevel: 3,
        status: 'active',
      },
      {
        id: 'p_new',
        sku: 'NEW-1',
        name: 'New Mug (1 sale day)',
        unit: 'pcs',
        quantity: 8,
        minStockLevel: 2,
        status: 'active',
      },
    ];

    // 5+ sales spanning >= 14 days so slow-movers check activates
    const sales = [
      {
        id: 'h1',
        invoiceNumber: 'INV-1',
        customerName: 'C1',
        saleDate: '2026-04-15',
        totalAmount: 100,
        totalCost: 60,
        balanceDue: 0,
        items: [{ productId: 'p_fast', productName: 'Fast Rice 5kg', sku: 'FAST-1', quantity: 20, lineTotal: 100 }],
      },
      {
        id: 'h2',
        invoiceNumber: 'INV-2',
        customerName: 'C2',
        saleDate: '2026-04-22',
        totalAmount: 100,
        totalCost: 60,
        balanceDue: 0,
        items: [{ productId: 'p_fast', productName: 'Fast Rice 5kg', sku: 'FAST-1', quantity: 20, lineTotal: 100 }],
      },
      {
        id: 'h3',
        invoiceNumber: 'INV-3',
        customerName: 'C3',
        saleDate: '2026-04-29',
        totalAmount: 100,
        totalCost: 60,
        balanceDue: 0,
        items: [{ productId: 'p_fast', productName: 'Fast Rice 5kg', sku: 'FAST-1', quantity: 20, lineTotal: 100 }],
      },
      {
        id: 'h4',
        invoiceNumber: 'INV-4',
        customerName: 'C4',
        saleDate: '2026-05-04',
        totalAmount: 100,
        totalCost: 60,
        balanceDue: 0,
        items: [{ productId: 'p_fast', productName: 'Fast Rice 5kg', sku: 'FAST-1', quantity: 20, lineTotal: 100 }],
      },
      {
        id: 'h5',
        invoiceNumber: 'INV-5',
        customerName: 'C5',
        saleDate: '2026-05-09',
        totalAmount: 150,
        totalCost: 90,
        balanceDue: 0,
        items: [
          { productId: 'p_fast', productName: 'Fast Rice 5kg', sku: 'FAST-1', quantity: 24, lineTotal: 100 },
          { productId: 'p_new', productName: 'New Mug (1 sale day)', sku: 'NEW-1', quantity: 2, lineTotal: 50 },
        ],
      },
    ];

    const metrics = computeDailyBusinessMetrics({
      businessId: 'biz_forecast',
      businessName: 'Coastal Supply',
      ownerId: 'owner_f',
      currency: 'USD',
      timezone: 'UTC',
      reportDate: '2026-05-10',
      products,
      sales,
      expenses: [],
    });

    // No costPrice on any product -> availableStockValue must be strictly null
    assert.equal(metrics.hasReliableStockCostData, false);
    assert.equal(metrics.availableStockValue, null);

    const fastForecast = metrics.stockForecasts.find((f) => f.productId === 'p_fast');
    assert.equal(fastForecast?.dataSufficiency, 'sufficient');
    assert.equal(fastForecast?.status, 'running_out_soon');
    assert.equal(fastForecast?.priority, 'high');
    assert.ok(fastForecast?.avgDailyUnitsSold !== null && fastForecast.avgDailyUnitsSold > 0);
    assert.ok(fastForecast?.estimatedDaysRemaining !== null && fastForecast.estimatedDaysRemaining <= 4);
    assert.ok(fastForecast?.suggestedRestockQty !== null && fastForecast.suggestedRestockQty > 0);

    // Only 1 distinct sale day for p_new -> strictly null forecast values (never fabricated)
    const newForecast = metrics.stockForecasts.find((f) => f.productId === 'p_new');
    assert.equal(newForecast?.dataSufficiency, 'insufficient_history');
    assert.equal(newForecast?.avgDailyUnitsSold, null);
    assert.equal(newForecast?.estimatedDaysRemaining, null);
    assert.equal(newForecast?.suggestedRestockQty, null);

    // Slow mover identified since workspace history >= 14 days and >= 5 invoices
    assert.equal(metrics.stockForecastSummary.hasSufficientHistoryForSlowMovers, true);
    assert.ok(metrics.slowMovingProducts.some((s) => s.productId === 'p_slow'));
  });

  await test('computeDailyBusinessMetrics returns strict zeros and nulls on empty workspace ledger', () => {
    const empty = computeDailyBusinessMetrics({
      businessId: 'biz_empty',
      businessName: 'New Store',
      ownerId: 'user_2',
      currency: 'USD',
      timezone: 'UTC',
      reportDate: '2026-05-10',
      products: [],
      sales: [],
      expenses: [],
    });
    assert.equal(empty.totalDailySales, 0);
    assert.equal(empty.totalDailyExpenses, 0);
    assert.equal(empty.dailyProfitOrLoss, 0);
    assert.equal(empty.productsSold.length, 0);
    assert.equal(empty.totalRemainingStockUnits, 0);
    assert.equal(empty.availableStockValue, null);
    assert.equal(empty.hasReliableStockCostData, false);
    assert.equal(empty.stockForecastSummary.hasSufficientHistoryForSlowMovers, false);

    const fallback = buildFallbackDailyAiInsights(empty, 'en');
    assert.ok(fallback.dailyInsight.includes('No sales or expenses'));
  });

  await test('buildNotificationPayloadsFromReport produces exact required notifications, priorities, and respects category toggles', () => {
    const metrics = computeDailyBusinessMetrics({
      businessId: 'biz_alpha',
      businessName: 'Zuri AgroMart',
      ownerId: 'user_owner_1',
      currency: 'USD',
      timezone: 'UTC',
      reportDate: '2026-05-10',
      products: [
        {
          id: 'p1',
          sku: 'SKU-1',
          name: 'Product A',
          unit: 'pcs',
          quantity: 2,
          minStockLevel: 5,
          costPrice: 10,
        },
        {
          id: 'p2',
          sku: 'SKU-2',
          name: 'Product B Approaching',
          unit: 'pcs',
          quantity: 6,
          minStockLevel: 5,
          costPrice: 15,
        },
      ],
      sales: [
        {
          id: 's0',
          invoiceNumber: 'INV-0',
          customerName: 'Early Buyer',
          saleDate: '2026-05-05',
          totalAmount: 150,
          totalCost: 90,
          balanceDue: 0,
          items: [{ productId: 'p2', productName: 'Product B Approaching', sku: 'SKU-2', quantity: 6, lineTotal: 150 }],
        },
        {
          id: 's1',
          invoiceNumber: 'INV-1',
          customerName: 'Buyer A',
          saleDate: '2026-05-10',
          dueDate: '2026-05-10',
          totalAmount: 100,
          totalCost: 60,
          balanceDue: 20,
          items: [
            { productId: 'p1', productName: 'Product A', sku: 'SKU-1', quantity: 2, lineTotal: 50 },
            { productId: 'p2', productName: 'Product B Approaching', sku: 'SKU-2', quantity: 2, lineTotal: 50 },
          ],
        },
      ],
      expenses: [
        { id: 'e1', title: 'Rent', category: 'rent', amount: 300, expenseDate: '2026-05-10' },
        { id: 'e0', title: 'Prior', category: 'rent', amount: 100, expenseDate: '2026-05-05' },
      ],
    });

    const morningNow = new Date('2026-05-10T07:05:00.000Z');
    const allEnabled = buildNotificationPayloadsFromReport(
      metrics,
      'rep_biz_alpha_20260510',
      {
        dailySummary: true,
        salesReports: true,
        lowStock: true,
        expenseAlerts: true,
        payments: true,
      },
      'en',
      morningNow,
    );

    const titles = allEnabled.map((n) => n.title);
    assert.ok(titles.includes('Good morning! Here is your business update.'));
    assert.ok(titles.includes('Your daily sales report is ready.'));
    assert.ok(titles.includes('Your stock is running low.'));
    assert.ok(titles.includes('Your business expenses have increased.'));
    assert.ok(allEnabled.some((n) => n.category === 'payment_alert'));
    assert.ok(allEnabled.some((n) => n.category === 'stock_forecast'));

    const debtNotif = allEnabled.find((n) => n.category === 'payment_alert');
    assert.equal(debtNotif?.priority, 'high');
    assert.equal(debtNotif?.route, '/reports?section=debts');
    assert.ok(debtNotif?.reportPeriod.includes('2026-05-10'));

    const filtered = buildNotificationPayloadsFromReport(
      metrics,
      'rep_biz_alpha_20260510',
      {
        dailySummary: false,
        salesReports: true,
        lowStock: false,
        expenseAlerts: false,
        payments: false,
      },
      'sw',
      morningNow,
    );
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].category, 'sales_report');
    assert.equal(filtered[0].priority, 'low');
    assert.ok(filtered[0].title.includes('Ripoti'));
  });

  await test('multi-business metrics remain strictly isolated per businessId and ownerId', () => {
    const bizA = computeDailyBusinessMetrics({
      businessId: 'biz_A',
      businessName: 'Alpha Bakery',
      ownerId: 'owner_A',
      currency: 'USD',
      timezone: 'UTC',
      reportDate: '2026-05-10',
      products: [{ id: 'pa', sku: 'BREAD', name: 'Bread', unit: 'pcs', quantity: 5, minStockLevel: 2 }],
      sales: [{ id: 'sa', invoiceNumber: 'A-1', customerName: 'Cust A', saleDate: '2026-05-10', totalAmount: 400, totalCost: 200, balanceDue: 100, items: [] }],
      expenses: [],
    });
    const bizB = computeDailyBusinessMetrics({
      businessId: 'biz_B',
      businessName: 'Beta Hardware',
      ownerId: 'owner_B',
      currency: 'KES',
      timezone: 'Africa/Nairobi',
      reportDate: '2026-05-10',
      products: [],
      sales: [],
      expenses: [],
    });

    assert.equal(bizA.ownerId, 'owner_A');
    assert.equal(bizA.totalDailySales, 400);
    assert.equal(bizB.ownerId, 'owner_B');
    assert.equal(bizB.totalDailySales, 0);
    assert.equal(bizB.outstandingDebts, 0);
    assert.equal(bizB.activeProductCount, 0);
  });

  await test('API endpoints enforce Firebase auth, reject unauthenticated cron requests, and respond cleanly', async () => {
    const app = createApiApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as { status?: string; firebaseProjectId?: string };
      assert.equal(healthJson.status, 'ok');
      assert.equal(healthJson.firebaseProjectId, 'nexora-max');

      const genNoAuth = await fetch(`${baseUrl}/api/notifications/generate-daily`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(genNoAuth.status, 401);

      const genBadJwt = await fetch(`${baseUrl}/api/notifications/generate-daily`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer forged.jwt.token',
        },
        body: JSON.stringify({ businessId: 'b1' }),
      });
      assert.equal(genBadJwt.status, 401);

      const cronNoAuth = await fetch(`${baseUrl}/api/notifications/cron`, {
        method: 'GET',
      });
      assert.equal(cronNoAuth.status, 401);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  await test('API /api/health detects server-side GEMINI_API_KEY and ignores client VITE_GEMINI_API_KEY', async () => {
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevVite = process.env.VITE_GEMINI_API_KEY;
    const prevGoogle = process.env.GOOGLE_API_KEY;

    const app = createApiApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      delete process.env.GEMINI_API_KEY;
      delete process.env.VITE_GEMINI_API_KEY;
      delete process.env.GOOGLE_API_KEY;

      const noKeyRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(noKeyRes.status, 200);
      const noKeyJson = (await noKeyRes.json()) as { aiConfigured?: boolean };
      assert.equal(noKeyJson.aiConfigured, false);

      process.env.GEMINI_API_KEY = 'MY_GEMINI_API_KEY';
      const placeholderRes = await fetch(`${baseUrl}/api/health`);
      const placeholderJson = (await placeholderRes.json()) as { aiConfigured?: boolean };
      assert.equal(placeholderJson.aiConfigured, false);

      process.env.VITE_GEMINI_API_KEY = 'should-never-be-read-on-server';
      delete process.env.GEMINI_API_KEY;
      const viteIgnoredRes = await fetch(`${baseUrl}/api/health`);
      const viteIgnoredJson = (await viteIgnoredRes.json()) as { aiConfigured?: boolean };
      assert.equal(viteIgnoredJson.aiConfigured, false);

      process.env.GEMINI_API_KEY = 'test-vercel-injected-key';
      const geminiKeyRes = await fetch(`${baseUrl}/api/health`);
      const geminiKeyJson = (await geminiKeyRes.json()) as {
        aiConfigured?: boolean;
        aiPrimaryEnvSet?: boolean;
      };
      assert.equal(geminiKeyJson.aiConfigured, true);
      assert.equal(geminiKeyJson.aiPrimaryEnvSet, true);
    } finally {
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevVite === undefined) delete process.env.VITE_GEMINI_API_KEY;
      else process.env.VITE_GEMINI_API_KEY = prevVite;
      if (prevGoogle === undefined) delete process.env.GOOGLE_API_KEY;
      else process.env.GOOGLE_API_KEY = prevGoogle;

      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  await test('getResolvedGeminiApiKeys returns server GEMINI_API_KEY first and falls back to GOOGLE_API_KEY', () => {
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevVite = process.env.VITE_GEMINI_API_KEY;
    const prevGoogle = process.env.GOOGLE_API_KEY;

    try {
      process.env.GEMINI_API_KEY = 'primary-gemini-key';
      process.env.GOOGLE_API_KEY = 'secondary-google-key';
      process.env.VITE_GEMINI_API_KEY = 'ignored-vite-key';
      assert.deepEqual(getResolvedGeminiApiKeys(), ['primary-gemini-key', 'secondary-google-key']);

      process.env.GEMINI_API_KEY = 'same-key';
      process.env.GOOGLE_API_KEY = 'same-key';
      assert.deepEqual(getResolvedGeminiApiKeys(), ['same-key']);
    } finally {
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevVite === undefined) delete process.env.VITE_GEMINI_API_KEY;
      else process.env.VITE_GEMINI_API_KEY = prevVite;
      if (prevGoogle === undefined) delete process.env.GOOGLE_API_KEY;
      else process.env.GOOGLE_API_KEY = prevGoogle;
    }
  });

  await test('buildGroundedDailySummaryBrief produces helpful starter summary with 0 sales in Swahili and English', () => {
    const zeroSnapshot = {
      businessName: 'Mwangaza Shop',
      currency: 'TZS',
      totals: {
        revenue: 0,
        expenses: 0,
        netProfit: 0,
        outstandingDebts: 0,
        salesCount: 0,
        productCount: 0,
        lowStockCount: 0,
      },
    };

    const swBrief = buildGroundedDailySummaryBrief(zeroSnapshot, 'sw', '2026-11-19', 'all');
    assert.ok(swBrief.headline.includes('Biashara yako iko mwanzoni'));
    assert.ok(swBrief.executiveOverview.includes('Hivi ndivyo vya kufanya'));
    assert.ok(swBrief.operationalSuggestions.length >= 2);

    const enBrief = buildGroundedDailySummaryBrief(zeroSnapshot, 'en', '2026-11-19', 'all');
    assert.ok(enBrief.headline.includes('getting started'));
    assert.ok(enBrief.operationalSuggestions.length >= 2);
  });

  await test('computeDailyBusinessMetrics & fallback insights stay within Firestore bounds for multi-billion TZS records', () => {
    const metrics = computeDailyBusinessMetrics({
      businessId: 'biz_tzs_large',
      businessName: 'Kilimanjaro Wholesale',
      ownerId: 'owner_tzs',
      currency: 'TZS',
      timezone: 'Africa/Dar_es_Salaam',
      reportDate: '2026-11-28',
      products: [
        {
          id: 'p_big',
          sku: 'NXR-0001',
          name: 'Heavy Machinery Unit',
          unit: 'units',
          quantity: 100000,
          minStockLevel: 10,
          costPrice: 300_000_000,
          status: 'active',
        },
      ],
      sales: [
        {
          id: 's_big_1',
          invoiceNumber: 'INV-9001',
          customerName: 'Mega Distributor',
          saleDate: '2026-11-28',
          totalAmount: 800_000_000_000,
          totalCost: 600_000_000_000,
          balanceDue: 0,
          items: [
            {
              productId: 'p_big',
              productName: 'Heavy Machinery Unit',
              sku: 'NXR-0001',
              quantity: 2,
              lineTotal: 800_000_000_000,
            },
          ],
        },
        {
          id: 's_big_2',
          invoiceNumber: 'INV-9002',
          customerName: 'National Depot',
          saleDate: '2026-11-28',
          totalAmount: 500_000_000_000,
          totalCost: 350_000_000_000,
          balanceDue: 500_000_000_000,
          items: [],
        },
      ],
      expenses: [
        { id: 'e_old', title: 'Stationery', category: 'other', amount: 100, expenseDate: '2026-11-27' },
        { id: 'e_new', title: 'Fleet Purchase', category: 'equipment', amount: 1_000_000_000, expenseDate: '2026-11-28' },
      ],
    });

    assert.equal(metrics.totalDailySales, 1_300_000_000_000);
    assert.equal(metrics.availableStockValue, 30_000_000_000_000);
    assert.ok(metrics.expenseChangePct > 1_000_000);
    assert.ok(metrics.expenseChangePct <= 1e14);

    const insights = buildFallbackDailyAiInsights(metrics, 'sw');
    assert.ok(insights.headline.length >= 1 && insights.headline.length <= 200);
    assert.ok(insights.dailyInsight.length >= 1 && insights.dailyInsight.length <= 1500);
    assert.ok(insights.salesAnalysis.length >= 1 && insights.salesAnalysis.length <= 1500);
    assert.ok(insights.expenseAnalysis.length >= 1 && insights.expenseAnalysis.length <= 1500);
  });

  await test('daily_business_reports payload matches every firestore.rules isValidDailyBusinessReport invariant & ownership rule', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const rulesText = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');

    assert.match(
      rulesText,
      /function isBusinessOwner\(businessId\)[\s\S]*?exists\(\/databases\/\$\(database\)\/documents\/businesses\/\$\(businessId\)\)[\s\S]*?get\(\/databases\/\$\(database\)\/documents\/businesses\/\$\(businessId\)\)\.data\.ownerId == request\.auth\.uid/,
      'isBusinessOwner must check persisted businesses doc via exists() + get() first',
    );

    const requiredKeys = [
      'id', 'businessId', 'ownerId', 'reportDate', 'timezone', 'currency',
      'totalDailySales', 'salesCount', 'otherDailyIncome', 'dailyCogs',
      'totalDailyExpenses', 'expensesCount', 'dailyProfitOrLoss', 'productsSold',
      'lowStockProducts', 'totalRemainingStockUnits', 'activeProductCount',
      'outOfStockCount', 'baselineDailyExpenseAvg', 'expenseChangePct',
      'outstandingDebts', 'unpaidSalesCount', 'importantChanges', 'aiInsights',
      'model', 'generationSource',
    ];
    const allowedKeys = new Set([
      ...requiredKeys,
      'reportPeriod', 'previousDaySummary', 'availableStockValue',
      'productsWithCostCount', 'hasReliableStockCostData', 'debtSummary',
      'stockForecasts', 'slowMovingProducts', 'stockForecastSummary',
    ]);

    const scenarios = [
      {
        label: 'starter-empty',
        metrics: computeDailyBusinessMetrics({
          businessId: 'biz_mwgydr05_acd37720349e4a7e',
          businessName: 'Starter Shop',
          ownerId: 'EtJj5pc1w6XqHPMnQ8vTN4O4Y8T2',
          currency: 'TZS',
          timezone: 'Africa/Dar_es_Salaam',
          reportDate: '2026-11-30',
          products: [],
          sales: [],
          expenses: [],
        }),
      },
      {
        label: 'active-tzs',
        metrics: computeDailyBusinessMetrics({
          businessId: 'biz_mwgydr05_acd37720349e4a7e',
          businessName: 'Active Shop',
          ownerId: 'EtJj5pc1w6XqHPMnQ8vTN4O4Y8T2',
          currency: 'TZS',
          timezone: 'Africa/Dar_es_Salaam',
          reportDate: '2026-11-30',
          products: [
            { id: 'prod_1', sku: 'NXR-0001', name: 'Mchele', unit: 'kg', quantity: 5, minStockLevel: 10, costPrice: 2000, status: 'active' },
          ],
          sales: [
            {
              id: 'sale_1',
              invoiceNumber: 'INV-1',
              customerName: 'Asha',
              saleDate: '2026-11-30',
              totalAmount: 15000,
              totalCost: 10000,
              balanceDue: 5000,
              dueDate: '2026-11-29',
              items: [{ productId: 'prod_1', productName: 'Mchele', sku: 'NXR-0001', quantity: 5, lineTotal: 15000 }],
            },
          ],
          expenses: [{ id: 'exp_1', title: 'Usafiri', category: 'transport', amount: 3000, expenseDate: '2026-11-30' }],
        }),
      },
    ];

    const assertNoUndefined = (val: unknown, trail: string) => {
      assert.notEqual(val, undefined, `Unexpected undefined at ${trail}`);
      if (Array.isArray(val)) {
        val.forEach((item, idx) => assertNoUndefined(item, `${trail}[${idx}]`));
      } else if (val && typeof val === 'object') {
        for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
          assertNoUndefined(v, `${trail}.${k}`);
        }
      }
    };

    for (const { label, metrics } of scenarios) {
      const insights = buildFallbackDailyAiInsights(metrics, 'sw');
      const reportId = `rep_${metrics.businessId}_${metrics.reportDate.replace(/-/g, '')}`;
      const payload: Record<string, unknown> = {
        id: reportId,
        businessId: metrics.businessId,
        ownerId: metrics.ownerId,
        reportDate: metrics.reportDate,
        reportPeriod: metrics.reportPeriod,
        timezone: metrics.timezone,
        currency: metrics.currency,
        totalDailySales: metrics.totalDailySales,
        salesCount: metrics.salesCount,
        otherDailyIncome: metrics.otherDailyIncome,
        dailyCogs: metrics.dailyCogs,
        totalDailyExpenses: metrics.totalDailyExpenses,
        expensesCount: metrics.expensesCount,
        dailyProfitOrLoss: metrics.dailyProfitOrLoss,
        previousDaySummary: metrics.previousDaySummary,
        productsSold: metrics.productsSold.slice(0, 50),
        lowStockProducts: metrics.lowStockProducts.slice(0, 50),
        totalRemainingStockUnits: metrics.totalRemainingStockUnits,
        availableStockValue: metrics.availableStockValue,
        productsWithCostCount: metrics.productsWithCostCount,
        hasReliableStockCostData: metrics.hasReliableStockCostData,
        activeProductCount: metrics.activeProductCount,
        outOfStockCount: metrics.outOfStockCount,
        baselineDailyExpenseAvg: metrics.baselineDailyExpenseAvg,
        expenseChangePct: metrics.expenseChangePct,
        outstandingDebts: metrics.outstandingDebts,
        unpaidSalesCount: metrics.unpaidSalesCount,
        debtSummary: { ...metrics.debtSummary, alerts: metrics.debtSummary.alerts.slice(0, 30) },
        stockForecasts: metrics.stockForecasts.slice(0, 50),
        slowMovingProducts: metrics.slowMovingProducts.slice(0, 30),
        stockForecastSummary: metrics.stockForecastSummary,
        importantChanges: metrics.importantChanges.slice(0, 15),
        aiInsights: insights,
        model: 'deterministic-ledger-engine',
        generationSource: 'auto_catchup',
      };

      assertNoUndefined(payload, label);
      for (const reqKey of requiredKeys) {
        assert.ok(reqKey in payload, `${label}: missing required key ${reqKey}`);
      }
      for (const k of Object.keys(payload)) {
        assert.ok(allowedKeys.has(k), `${label}: unexpected key ${k}`);
      }
      assert.match(String(payload.id), /^[a-zA-Z0-9_-]{3,260}$/);
      assert.equal(String(payload.reportDate).length, 10);
      assert.ok(String(payload.reportPeriod).length <= 64);
      assert.equal(insights.headline.length >= 1 && insights.headline.length <= 200, true);
      assert.equal(insights.dailyInsight.length >= 1 && insights.dailyInsight.length <= 1500, true);
      assert.equal(insights.salesAnalysis.length >= 1 && insights.salesAnalysis.length <= 1500, true);
      assert.equal(insights.expenseAnalysis.length >= 1 && insights.expenseAnalysis.length <= 1500, true);
      assert.ok(insights.stockRecommendations.length <= 10);
      assert.ok(insights.suggestions.length <= 10);
    }
  });

  console.log(`\nALL DAILY NOTIFICATION TESTS PASSED (${passed} suites).`);
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
