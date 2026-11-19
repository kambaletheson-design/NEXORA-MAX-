import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  buildFallbackDailyAiInsights,
  buildGroundedDailySummaryBrief,
  buildNotificationPayloadsFromReport,
  computeDailyBusinessMetrics,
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

  await test('isValidPreferredTime validates HH:MM 24h strings strictly', () => {
    assert.equal(isValidPreferredTime('08:00'), true);
    assert.equal(isValidPreferredTime('23:59'), true);
    assert.equal(isValidPreferredTime('00:05'), true);
    assert.equal(isValidPreferredTime('24:00'), false);
    assert.equal(isValidPreferredTime('8:00'), false);
    assert.equal(isValidPreferredTime('invalid'), false);
  });

  await test('isScheduleDue handles timezones and same-day deduplication accurately', () => {
    // 2026-05-10T05:15:00Z is 08:15 in Africa/Nairobi (UTC+3), 01:15 in America/New_York (EDT UTC-4)
    const nowUtc = new Date('2026-05-10T05:15:00.000Z');
    const nairobi = getBusinessDateAndTime('Africa/Nairobi', nowUtc);
    assert.equal(nairobi.isoDate, '2026-05-10');
    assert.equal(nairobi.timeHHMM, '08:15');
    assert.equal(nairobi.greetingPeriod, 'morning');

    const ny = getBusinessDateAndTime('America/New_York', nowUtc);
    assert.equal(ny.isoDate, '2026-05-10');
    assert.equal(ny.timeHHMM, '01:15');

    // Due at 08:00 in Nairobi when not sent today
    assert.equal(isScheduleDue('08:00', 'Africa/Nairobi', '2026-05-09', nowUtc), true);
    // Already sent today -> not due
    assert.equal(isScheduleDue('08:00', 'Africa/Nairobi', '2026-05-10', nowUtc), false);
    // Not due yet at 08:00 in New York (currently 01:15 local)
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
          status: 'active',
        },
        {
          id: 'p2',
          sku: 'SUGAR-2',
          name: 'Refined Sugar 2kg',
          unit: 'pcs',
          quantity: 3,
          minStockLevel: 10,
          status: 'active',
        },
        {
          id: 'p3',
          sku: 'OIL-1',
          name: 'Cooking Oil 1L',
          unit: 'bottles',
          quantity: 0,
          minStockLevel: 8,
          status: 'active',
        },
        {
          id: 'p_arch',
          sku: 'OLD-1',
          name: 'Archived Item',
          unit: 'pcs',
          quantity: 50,
          minStockLevel: 5,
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
          saleDate: '2026-05-08',
          totalAmount: 8000,
          totalCost: 5000,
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
    assert.equal(metrics.activeProductCount, 3);
    // Remaining active stock = 12 + 3 + 0 = 15 (archived 50 excluded)
    assert.equal(metrics.totalRemainingStockUnits, 15);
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

  await test('computeDailyBusinessMetrics returns strict zeros on empty workspace ledger', () => {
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

    const fallback = buildFallbackDailyAiInsights(empty, 'en');
    assert.ok(fallback.dailyInsight.includes('No sales or expenses'));
  });

  await test('buildNotificationPayloadsFromReport produces exact required notifications and respects category toggles', () => {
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
        },
      ],
      sales: [
        {
          id: 's1',
          invoiceNumber: 'INV-1',
          customerName: 'Buyer A',
          saleDate: '2026-05-10',
          totalAmount: 100,
          totalCost: 60,
          balanceDue: 20,
          items: [{ productId: 'p1', productName: 'Product A', sku: 'SKU-1', quantity: 2, lineTotal: 100 }],
        },
      ],
      expenses: [
        { id: 'e1', title: 'Rent', category: 'rent', amount: 300, expenseDate: '2026-05-10' },
        { id: 'e0', title: 'Prior', category: 'rent', amount: 100, expenseDate: '2026-05-05' },
      ],
    });

    const morningNow = new Date('2026-05-10T08:00:00.000Z');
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
    assert.ok(filtered[0].title.includes('Ripoti'));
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

  await test('API /api/health automatically detects VITE_GEMINI_API_KEY without user prompts', async () => {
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

      process.env.VITE_GEMINI_API_KEY = 'MY_GEMINI_API_KEY';
      const placeholderRes = await fetch(`${baseUrl}/api/health`);
      const placeholderJson = (await placeholderRes.json()) as { aiConfigured?: boolean };
      assert.equal(placeholderJson.aiConfigured, false);

      process.env.VITE_GEMINI_API_KEY = 'test-vercel-injected-key';
      const viteKeyRes = await fetch(`${baseUrl}/api/health`);
      const viteKeyJson = (await viteKeyRes.json()) as { aiConfigured?: boolean };
      assert.equal(viteKeyJson.aiConfigured, true);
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

  await test('getResolvedGeminiApiKeys returns both GEMINI_API_KEY and VITE_GEMINI_API_KEY in fallback order', () => {
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevVite = process.env.VITE_GEMINI_API_KEY;
    const prevGoogle = process.env.GOOGLE_API_KEY;

    try {
      process.env.GEMINI_API_KEY = 'primary-gemini-key';
      process.env.VITE_GEMINI_API_KEY = 'secondary-vite-key';
      delete process.env.GOOGLE_API_KEY;
      assert.deepEqual(getResolvedGeminiApiKeys(), ['primary-gemini-key', 'secondary-vite-key']);

      process.env.GEMINI_API_KEY = 'same-key';
      process.env.VITE_GEMINI_API_KEY = 'same-key';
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

  console.log(`\nALL DAILY NOTIFICATION TESTS PASSED (${passed} suites).`);
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
