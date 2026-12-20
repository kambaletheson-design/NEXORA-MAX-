import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { computeBusinessIntelligence } from '../shared/businessIntelligence.js';
import { computeBusinessBrainSnapshot } from '../shared/businessBrainEngine.js';
import { computeWeeklyBusinessReport } from '../shared/weeklyCycleEngine.js';
import { createApiApp, runGeminiGenerateContent, stripMarkdownForChat } from '../api/_app.js';
import { aiChatRequestSchema } from '../api/_securityMiddleware.js';
import { buildBusinessAiSnapshot, computeBusinessAnalytics } from '../src/lib/analytics.js';
import { formatAiErrorForUser, normalizeAiLanguage } from '../src/lib/aiClient.js';
import type { Business, DebtRecord, Expense, Product, Sale } from '../src/types/domain.js';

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

async function runNexoraAiTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('computeBusinessIntelligence computes fast/slow movers, restock queue, and uncertainty-bounded forecast', () => {
    const report = computeBusinessIntelligence({
      products: [
        {
          id: 'p1',
          businessId: 'b1',
          ownerId: 'u1',
          createdBy: 'u1',
          name: 'Maize Flour 25kg',
          sku: 'MZ-25',
          category: 'Grains',
          costPrice: 20000,
          sellingPrice: 28000,
          quantity: 4,
          minStockLevel: 10,
          status: 'active',
          unit: 'bags',
          createdAt: '2026-11-01',
          updatedAt: '2026-11-19',
        },
        {
          id: 'p2',
          businessId: 'b1',
          ownerId: 'u1',
          createdBy: 'u1',
          name: 'Heavy Tarp',
          sku: 'TRP-1',
          category: 'Hardware',
          costPrice: 15000,
          sellingPrice: 25000,
          quantity: 60,
          minStockLevel: 5,
          status: 'active',
          unit: 'pcs',
          createdAt: '2026-11-01',
          updatedAt: '2026-11-19',
        },
      ],
      sales: [
        {
          id: 's1',
          businessId: 'b1',
          ownerId: 'u1',
          createdBy: 'u1',
          invoiceNumber: 'INV-1',
          customerName: 'Amina',
          items: [
            {
              productId: 'p1',
              productName: 'Maize Flour 25kg',
              sku: 'MZ-25',
              unit: 'bags',
              quantity: 20,
              unitPrice: 28000,
              costPrice: 20000,
              lineTotal: 560000,
            },
          ],
          subtotal: 560000,
          discountAmount: 0,
          taxAmount: 0,
          totalAmount: 560000,
          totalCost: 400000,
          amountPaid: 560000,
          balanceDue: 0,
          paymentMethod: 'cash',
          paymentStatus: 'paid',
          saleDate: '2026-11-10',
          createdAt: '2026-11-10',
          updatedAt: '2026-11-10',
        },
      ],
      expenses: [
        {
          id: 'e1',
          businessId: 'b1',
          ownerId: 'u1',
          createdBy: 'u1',
          title: 'Shop Rent',
          category: 'rent',
          amount: 420000,
          paymentMethod: 'bank_transfer',
          expenseDate: '2026-11-12',
          createdAt: '2026-11-12',
          updatedAt: '2026-11-12',
        },
      ],
      lookbackDays: 30,
    });

    assert.equal(report.inventory.fastMoving[0].productId, 'p1');
    assert.equal(report.inventory.slowMoving[0].productId, 'p2');
    assert.ok(report.inventory.restockQueue.length >= 1);
    assert.ok(report.forecast.estimatedNext30DaysLow <= report.forecast.estimatedNext30DaysMid);
    assert.ok(report.forecast.estimatedNext30DaysMid <= report.forecast.estimatedNext30DaysHigh);
    assert.ok(report.advisor.every((r) => r.requiresHumanApproval));
  });

  await test('computeBusinessIntelligence works with 0 sales and never invents numbers', () => {
    const report = computeBusinessIntelligence({
      products: [],
      sales: [],
      expenses: [],
      lookbackDays: 30,
    });
    assert.equal(report.forecast.actualTotalSales, 0);
    assert.equal(report.forecast.estimatedNext30DaysMid, 0);
    assert.equal(report.forecast.trendDirection, 'insufficient_data');
    assert.ok(report.advisor.some((r) => r.id === 'adv-starter'));
  });

  await test('POST /api/ai/chat enforces Firebase authentication', async () => {
    const app = createApiApp();
    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'How are my sales?' }),
      });
      assert.equal(res.status, 401);
      const body = (await res.json()) as { errorCode?: string };
      assert.equal(body.errorCode, 'AUTH_REQUIRED');
    });
  });

  await test('aiChatRequestSchema and POST /api/ai/chat support long multi-turn conversation history (>2500 chars)', async () => {
    const longReply = 'Uchambuzi wa kina: '.repeat(180); // ~3,420 chars
    const schemaResult = aiChatRequestSchema.safeParse({
      businessId: 'biz-1',
      message: 'Pendekeza hatua 3 za kuongeza faida.',
      language: 'sw',
      history: [
        { role: 'user', text: 'Hali ya biashara ikoje?' },
        { role: 'assistant', text: longReply },
      ],
      businessContext: { businessId: 'biz-1', businessName: 'Duka Kuu' },
    });
    assert.equal(schemaResult.success, true);

    let capturedContents: unknown = null;
    let capturedSystemInstruction = '';
    const app = createApiApp({
      aiDeps: {
        verifyToken: async () => ({
          uid: 'user-owner',
          email: 'owner@example.com',
          emailVerified: true,
          disabled: false,
        }),
        verifyBusinessAccess: async (_base, _tok, uid, businessId) => {
          assert.equal(uid, 'user-owner');
          assert.equal(businessId, 'biz-1');
          return { ok: true, ownerId: 'user-owner', isOwner: true };
        },
        generateContent: async (params) => {
          capturedContents = params.contents;
          capturedSystemInstruction = String(params.config?.systemInstruction || '');
          return { text: 'Hatua ya 1: Fuatilia madeni ya wateja leo.' };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({
          businessId: 'biz-1',
          message: 'Pendekeza hatua 3 za kuongeza faida.',
          language: 'sw',
          history: [
            { role: 'user', text: 'Hali ya biashara ikoje?' },
            { role: 'assistant', text: longReply },
          ],
          businessContext: {
            businessId: 'biz-1',
            businessName: 'Duka Kuu',
            currency: 'TZS',
            todayMetrics: { salesCount: 2, revenue: 120000 },
          },
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { reply?: string; language?: string; isEstimateNote?: string };
      assert.equal(body.language, 'sw');
      assert.ok(body.reply?.includes('Fuatilia madeni'));
      assert.ok(body.isEstimateNote?.includes('Takwimu halisi'));
      assert.ok(capturedSystemInstruction.includes('Swahili'));
      assert.ok(Array.isArray(capturedContents));
      assert.equal((capturedContents as Array<{ role: string }>).length, 3);
      assert.equal((capturedContents as Array<{ role: string }>)[1].role, 'model');
    });
  });

  await test('AI endpoints strictly enforce business-level data isolation across /chat, /analyze, and /daily-summary', async () => {
    const app = createApiApp({
      aiDeps: {
        verifyToken: async () => ({
          uid: 'user-a',
          email: 'usera@example.com',
          emailVerified: true,
          disabled: false,
        }),
        verifyBusinessAccess: async (_base, _tok, uid, businessId) => {
          if (uid === 'user-a' && businessId === 'biz-b') {
            return { ok: false, status: 403, error: 'Forbidden: Business access denied.' };
          }
          return { ok: true, ownerId: uid, isOwner: true };
        },
        generateContent: async () => ({ text: 'Should never be called for unauthorized business' }),
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // Missing businessId with populated context is rejected
      const missingBizRes = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({
          message: 'Nionyeshe mapato',
          language: 'sw',
          businessContext: { businessName: 'Secret Biz', currency: 'TZS' },
        }),
      });
      assert.equal(missingBizRes.status, 400);

      // Cross-business chat query blocked with 403 BUSINESS_ACCESS_DENIED
      const chatRes = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({
          businessId: 'biz-b',
          message: 'How much profit?',
          language: 'en',
          businessContext: { businessId: 'biz-b', businessName: 'Business B' },
        }),
      });
      assert.equal(chatRes.status, 403);
      const chatBody = (await chatRes.json()) as { errorCode?: string };
      assert.equal(chatBody.errorCode, 'BUSINESS_ACCESS_DENIED');

      // Cross-business analyze blocked with 403
      const analyzeRes = await fetch(`${baseUrl}/api/ai/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({
          businessId: 'biz-b',
          reportType: 'daily_brief',
          language: 'en',
          prompt: 'Daily brief',
          businessContext: { businessId: 'biz-b', businessName: 'Business B', currency: 'TZS' },
        }),
      });
      assert.equal(analyzeRes.status, 403);

      // Cross-business daily-summary blocked with 403
      const dailyRes = await fetch(`${baseUrl}/api/ai/daily-summary`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({
          businessId: 'biz-b',
          language: 'en',
          businessContext: { businessId: 'biz-b', businessName: 'Business B', currency: 'TZS' },
        }),
      });
      assert.equal(dailyRes.status, 403);
    });
  });

  await test('POST /api/ai/chat propagates real upstream error codes (429, 503, 504) instead of masking with fake replies', async () => {
    let nextError: Error = new Error('placeholder');
    const app = createApiApp({
      aiDeps: {
        verifyToken: async () => ({
          uid: 'user-owner',
          email: 'owner@example.com',
          emailVerified: true,
          disabled: false,
        }),
        verifyBusinessAccess: async () => ({ ok: true, ownerId: 'user-owner', isOwner: true }),
        generateContent: async () => {
          throw nextError;
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const sendReq = () =>
        fetch(`${baseUrl}/api/ai/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer test-token',
          },
          body: JSON.stringify({
            businessId: 'biz-1',
            message: 'Test',
            language: 'sw',
            businessContext: { businessId: 'biz-1', businessName: 'Duka' },
          }),
        });

      nextError = Object.assign(new Error('Quota limit reached'), { status: 429, statusCode: 429 });
      const res429 = await sendReq();
      assert.equal(res429.status, 429);
      const body429 = (await res429.json()) as { errorCode?: string; reply?: string };
      assert.equal(body429.errorCode, 'AI_RATE_LIMIT');
      assert.equal(body429.reply, undefined);

      nextError = Object.assign(
        new Error(
          JSON.stringify({
            error: {
              code: 503,
              message: 'This model is currently experiencing high demand.',
              status: 'UNAVAILABLE',
            },
          }),
        ),
        { status: 503 },
      );
      const res503 = await sendReq();
      assert.equal(res503.status, 503);
      const body503 = (await res503.json()) as { errorCode?: string; reply?: string };
      assert.equal(body503.errorCode, 'AI_UNAVAILABLE');
      assert.equal(body503.reply, undefined);

      nextError = new Error('Gemini request timed out after 20000ms');
      const res504 = await sendReq();
      assert.equal(res504.status, 504);
      const body504 = (await res504.json()) as { errorCode?: string; reply?: string };
      assert.equal(body504.errorCode, 'AI_TIMEOUT');
      assert.equal(body504.reply, undefined);
    });
  });

  await test('POST /api/ai/chat supports English, Kiswahili, and French cleanly', async () => {
    const seenInstructions: string[] = [];
    const app = createApiApp({
      aiDeps: {
        verifyToken: async () => ({
          uid: 'u1',
          email: 'u1@example.com',
          emailVerified: true,
          disabled: false,
        }),
        verifyBusinessAccess: async () => ({ ok: true, ownerId: 'u1', isOwner: true }),
        generateContent: async (params) => {
          seenInstructions.push(String(params.config?.systemInstruction || ''));
          return { text: 'Réponse vérifiée' };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      for (const lang of ['en', 'sw', 'fr'] as const) {
        const res = await fetch(`${baseUrl}/api/ai/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer test-token',
          },
          body: JSON.stringify({
            businessId: 'biz-1',
            message: 'Status?',
            language: lang,
            businessContext: { businessId: 'biz-1', businessName: 'Boutique' },
          }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as { language?: string; isEstimateNote?: string };
        assert.equal(body.language, lang);
        assert.ok(Boolean(body.isEstimateNote));
      }
      assert.ok(seenInstructions[0].includes('English'));
      assert.ok(seenInstructions[1].includes('Swahili'));
      assert.ok(seenInstructions[2].includes('French'));
    });
  });

  await test('buildBusinessAiSnapshot accurately computes todayMetrics, weeklyMetrics, and MADENI YA WATEJA/BIASHARA', () => {
    const business: Business = {
      id: 'biz-snap-1',
      ownerId: 'u1',
      name: 'Kilimo Traders',
      industry: 'Retail',
      country: 'Tanzania',
      currency: 'TZS',
      timezone: 'UTC',
      taxRate: 0,
      lowStockThreshold: 5,
      subscriptionPlan: 'starter',
      subscriptionStatus: 'active',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const todayDate = new Date().toISOString().slice(0, 10);
    const oldDate = '2026-01-05';
    const products: Product[] = [
      {
        id: 'p-rice',
        businessId: 'biz-snap-1',
        ownerId: 'u1',
        createdBy: 'u1',
        name: 'Rice 50kg',
        sku: 'RC-50',
        category: 'Food',
        costPrice: 80000,
        sellingPrice: 100000,
        quantity: 2,
        minStockLevel: 5,
        status: 'active',
        unit: 'bags',
        createdAt: oldDate,
        updatedAt: todayDate,
      },
    ];
    const sales: Sale[] = [
      {
        id: 's-today',
        businessId: 'biz-snap-1',
        ownerId: 'u1',
        createdBy: 'u1',
        invoiceNumber: 'INV-T1',
        customerName: 'Juma',
        items: [
          {
            productId: 'p-rice',
            productName: 'Rice 50kg',
            sku: 'RC-50',
            unit: 'bags',
            quantity: 3,
            unitPrice: 100000,
            costPrice: 80000,
            lineTotal: 300000,
          },
        ],
        subtotal: 300000,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 300000,
        totalCost: 240000,
        amountPaid: 200000,
        balanceDue: 100000,
        paymentMethod: 'cash',
        paymentStatus: 'partial',
        saleDate: todayDate,
        createdAt: `${todayDate}T09:00:00Z`,
        updatedAt: `${todayDate}T09:00:00Z`,
      },
      {
        id: 's-old',
        businessId: 'biz-snap-1',
        ownerId: 'u1',
        createdBy: 'u1',
        invoiceNumber: 'INV-OLD',
        customerName: 'Zamani',
        items: [
          {
            productId: 'p-rice',
            productName: 'Rice 50kg',
            sku: 'RC-50',
            unit: 'bags',
            quantity: 10,
            unitPrice: 100000,
            costPrice: 80000,
            lineTotal: 1000000,
          },
        ],
        subtotal: 1000000,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 1000000,
        totalCost: 800000,
        amountPaid: 1000000,
        balanceDue: 0,
        paymentMethod: 'cash',
        paymentStatus: 'paid',
        saleDate: oldDate,
        createdAt: `${oldDate}T09:00:00Z`,
        updatedAt: `${oldDate}T09:00:00Z`,
      },
    ];
    const expenses: Expense[] = [
      {
        id: 'e-today',
        businessId: 'biz-snap-1',
        ownerId: 'u1',
        createdBy: 'u1',
        title: 'Transport',
        category: 'transport',
        amount: 20000,
        paymentMethod: 'cash',
        expenseDate: todayDate,
        createdAt: `${todayDate}T10:00:00Z`,
        updatedAt: `${todayDate}T10:00:00Z`,
      },
    ];
    const debts: DebtRecord[] = [
      {
        id: 'd-cust',
        businessId: 'biz-snap-1',
        ownerId: 'u1',
        createdBy: 'u1',
        debtType: 'customer',
        counterpartyName: 'Asha',
        originalAmount: 150000,
        amountPaid: 50000,
        remainingBalance: 100000,
        debtDate: todayDate,
        dueDate: '2026-01-10',
        status: 'overdue',
        createdAt: todayDate,
        updatedAt: todayDate,
      },
      {
        id: 'd-biz',
        businessId: 'biz-snap-1',
        ownerId: 'u1',
        createdBy: 'u1',
        debtType: 'business',
        counterpartyName: 'Supplier Wholesale Ltd',
        originalAmount: 250000,
        amountPaid: 0,
        remainingBalance: 250000,
        debtDate: todayDate,
        dueDate: '2099-01-10',
        status: 'pending',
        createdAt: todayDate,
        updatedAt: todayDate,
      },
    ];

    const analytics = computeBusinessAnalytics(products, sales, expenses, '30d', [], [], 'UTC');
    const snapshot = buildBusinessAiSnapshot(business, analytics, '30d', {
      products,
      sales,
      expenses,
      debts,
      todayDate,
    });

    assert.equal(snapshot.businessId, 'biz-snap-1');
    assert.equal(snapshot.todayMetrics.revenue, 300000);
    assert.equal(snapshot.todayMetrics.netProfit, 40000);
    assert.equal(snapshot.weeklyMetrics?.revenue, 300000);
    assert.equal(snapshot.weeklyMetrics?.topProductsByUnits[0]?.name, 'Rice 50kg');
    assert.equal(snapshot.debtSummary.customerDebts.label, 'Customer Receivables');
    assert.equal(snapshot.debtSummary.customerDebts.totalAmount, 100000);
    assert.equal(snapshot.debtSummary.customerDebts.overdueCount, 1);
    assert.equal(snapshot.debtSummary.businessDebts.label, 'Business Payables');
    assert.equal(snapshot.debtSummary.businessDebts.totalAmount, 250000);
  });

  await test('inventory_purchase expenses are never double-counted with COGS across analytics, business brain, and weekly report', () => {
    const todayDate = '2026-12-20';
    const business: Business = {
      id: 'biz-nodbl',
      ownerId: 'u1',
      name: 'No Double Count Shop',
      industry: 'retail',
      country: 'TZ',
      currency: 'TZS',
      timezone: 'Africa/Dar_es_Salaam',
      taxRate: 0,
      lowStockThreshold: 5,
      subscriptionPlan: 'starter',
      subscriptionStatus: 'active',
      createdAt: todayDate,
      updatedAt: todayDate,
    };
    const products: Product[] = [
      {
        id: 'p-1',
        businessId: 'biz-nodbl',
        ownerId: 'u1',
        createdBy: 'u1',
        name: 'Sugar 1kg',
        sku: 'SUG-1',
        category: 'Groceries',
        unit: 'kg',
        costPrice: 2000,
        sellingPrice: 3000,
        quantity: 100,
        minStockLevel: 10,
        status: 'active',
        createdAt: todayDate,
        updatedAt: todayDate,
      },
    ];
    const sales: Sale[] = [
      {
        id: 's-1',
        businessId: 'biz-nodbl',
        ownerId: 'u1',
        createdBy: 'u1',
        invoiceNumber: 'INV-1',
        customerName: 'Walk-in Customer',
        saleDate: todayDate,
        items: [
          {
            productId: 'p-1',
            productName: 'Sugar 1kg',
            sku: 'SUG-1',
            unit: 'kg',
            quantity: 10,
            unitPrice: 3000,
            costPrice: 2000,
            lineTotal: 30000,
          },
        ],
        subtotal: 30000,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 30000,
        totalCost: 20000,
        amountPaid: 30000,
        balanceDue: 0,
        paymentStatus: 'paid',
        paymentMethod: 'cash',
        createdAt: todayDate,
        updatedAt: todayDate,
      },
    ];
    const expenses: Expense[] = [
      {
        id: 'e-op',
        businessId: 'biz-nodbl',
        ownerId: 'u1',
        createdBy: 'u1',
        title: 'Shop LUKU',
        category: 'electricity',
        amount: 3000,
        expenseDate: todayDate,
        paymentMethod: 'mpesa',
        createdAt: todayDate,
        updatedAt: todayDate,
      },
      {
        id: 'e-stock',
        businessId: 'biz-nodbl',
        ownerId: 'u1',
        createdBy: 'u1',
        title: 'Wholesale stock restock',
        category: 'inventory_purchase',
        amount: 50000,
        expenseDate: todayDate,
        paymentMethod: 'bank_transfer',
        createdAt: todayDate,
        updatedAt: todayDate,
      },
    ];

    // Gross profit = 30,000 - 20,000 = 10,000. Operating expense = 3,000. Net profit = 7,000 (NOT -43,000!).
    const analytics = computeBusinessAnalytics(
      products,
      sales,
      expenses,
      '30d',
      [],
      [],
      'Africa/Dar_es_Salaam',
      new Date(`${todayDate}T12:00:00Z`),
    );
    assert.equal(analytics.expensesTotal, 53000);
    assert.equal(analytics.inventoryPurchaseExpensesTotal, 50000);
    assert.equal(analytics.operatingExpensesTotal, 3000);
    assert.equal(analytics.netProfit, 7000);
    assert.equal(analytics.trendSeries[0]?.netProfit, 7000);

    const snapshot = buildBusinessAiSnapshot(business, analytics, '30d', {
      products,
      sales,
      expenses,
      todayDate,
    });
    assert.equal(snapshot.todayMetrics.netProfit, 7000);
    assert.equal(snapshot.todayMetrics.operatingExpenses, 3000);
    assert.equal(snapshot.todayMetrics.inventoryPurchaseExpenses, 50000);

    const brain = computeBusinessBrainSnapshot({
      businessId: 'biz-nodbl',
      businessName: business.name,
      currency: 'TZS',
      timezone: 'Africa/Dar_es_Salaam',
      todayDate,
      dataSource: 'firestore_live',
      products,
      sales,
      expenses,
      incomes: [],
      purchases: [],
      debts: [],
      customers: [],
    });
    assert.equal(brain.currentMonth.expensesTotal, 53000);
    assert.equal(brain.currentMonth.operatingExpensesTotal, 3000);
    assert.equal(brain.currentMonth.inventoryPurchaseTotal, 50000);
    assert.equal(brain.currentMonth.netProfit, 7000);

    const weekly = computeWeeklyBusinessReport({
      businessId: 'biz-nodbl',
      ownerId: 'u1',
      businessName: business.name,
      currency: 'TZS',
      timezone: 'Africa/Dar_es_Salaam',
      weekStartDate: '2026-12-14',
      status: 'open',
      generationSource: 'manual',
      sales,
      expenses,
      incomes: [],
      purchases: [],
      products,
      debts: [],
      debtPayments: [],
    });
    assert.equal(weekly.totalExpenses, 53000);
    assert.equal(weekly.netProfit, 7000);
  });

  await test('formatAiErrorForUser provides clear localized messages for EN, SW, and FR', () => {
    assert.equal(normalizeAiLanguage('fr-FR'), 'fr');
    assert.equal(normalizeAiLanguage('sw-TZ'), 'sw');
    assert.equal(normalizeAiLanguage('en-US'), 'en');

    const cases = [
      { isNetworkOffline: true },
      { isTimeout: true, status: 504 },
      { status: 401, errorCode: 'AUTH_INVALID' },
      { status: 403, errorCode: 'BUSINESS_ACCESS_DENIED' },
      { status: 429, errorCode: 'AI_RATE_LIMIT' },
      { status: 503, errorCode: 'AI_UNAVAILABLE' },
      { status: 400, errorCode: 'AI_INVALID_REQUEST' },
    ];
    for (const lang of ['en', 'sw', 'fr'] as const) {
      for (const c of cases) {
        const msg = formatAiErrorForUser({ ...c, language: lang });
        assert.ok(msg.length > 20);
        assert.ok(!msg.includes('undefined'));
        assert.ok(!msg.includes('Samahani, sijaweza kukamilisha jibu'));
      }
    }
  });

  await test('POST /api/ai/chat merges server-verified Firestore business context and coalesces duplicate requests', async () => {
    let generateCalls = 0;
    let capturedSystemInstruction = '';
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
        fetchBusinessContext: async ({ businessId }) => ({
          businessId,
          businessName: 'Biashara Halisi Ltd',
          currency: 'TZS',
          serverGroundingVerified: true,
          weeklyCycle: {
            timezone: 'Africa/Dar_es_Salaam',
            currentWeek: {
              weekStartDate: '2026-11-30',
              weekEndDate: '2026-12-06',
              totalSales: 850000,
              salesCount: 12,
              totalExpenses: 120000,
              netProfit: 290000,
              profitMarginPct: 34.1,
              paymentsReceived: 760000,
              outstandingCustomerDebts: 195000,
              supplierDebts: 80000,
            },
            recentClosedWeeks: [],
          },
          debtSummary: {
            customerDebts: { label: 'MADENI YA WATEJA', totalAmount: 195000, openCount: 3, overdueCount: 1 },
            businessDebts: { label: 'MADENI YA BIASHARA', totalAmount: 80000, openCount: 1, overdueCount: 0 },
          },
          topProducts: [{ name: 'Mchele Super 50kg', unitsSold: 18, revenue: 540000 }],
        }),
        generateContent: async (params) => {
          generateCalls += 1;
          capturedSystemInstruction = String(params.config?.systemInstruction ?? '');
          await new Promise((r) => setTimeout(r, 40));
          return {
            text: 'Wiki hii faida yako halisi ni TZS 290,000, bidhaa iliyouzwa zaidi ni Mchele Super 50kg (vipande 18), na madeni ya wateja ni TZS 195,000.',
          };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const payload = {
        businessId: 'biz-ground-1',
        message: 'Nimepata faida kiasi gani wiki hii?',
        language: 'sw',
        businessContext: { businessId: 'biz-ground-1', businessName: 'Biashara Halisi Ltd' },
      };

      const [res1, res2] = await Promise.all([
        fetch(`${baseUrl}/api/ai/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fake-token' },
          body: JSON.stringify(payload),
        }),
        fetch(`${baseUrl}/api/ai/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fake-token' },
          body: JSON.stringify(payload),
        }),
      ]);

      assert.equal(res1.status, 200);
      assert.equal(res2.status, 200);
      assert.equal(generateCalls, 1);
      const b1 = (await res1.json()) as { reply: string };
      const b2 = (await res2.json()) as { reply: string };
      assert.equal(b1.reply, b2.reply);
      assert.ok(capturedSystemInstruction.includes('850000'));
      assert.ok(capturedSystemInstruction.includes('Mchele Super 50kg'));
      assert.ok(capturedSystemInstruction.includes('MADENI YA WATEJA'));
    });
  });

  await test('POST /api/ai/chat maps network/timeout failures cleanly to 503/504 and oversized payloads to 413', async () => {
    const networkFailApp = createApiApp({
      aiDeps: {
        verifyToken: async () => ({ uid: 'u1', email: 'u1@example.com', emailVerified: true, disabled: false }),
        verifyBusinessAccess: async () => ({ ok: true, ownerId: 'u1', isOwner: true }),
        fetchBusinessContext: async ({ clientContext }) => clientContext,
        generateContent: async () => {
          throw new Error('TypeError: fetch failed: other side closed');
        },
      },
    });
    await withTestServer(networkFailApp, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({ businessId: 'b1', message: 'Test', language: 'sw' }),
      });
      assert.equal(res.status, 503);
      const body = (await res.json()) as { errorCode?: string };
      assert.equal(body.errorCode, 'AI_UNAVAILABLE');
    });

    const timeoutApp = createApiApp({
      aiDeps: {
        verifyToken: async () => ({ uid: 'u1', email: 'u1@example.com', emailVerified: true, disabled: false }),
        verifyBusinessAccess: async () => ({ ok: true, ownerId: 'u1', isOwner: true }),
        fetchBusinessContext: async ({ clientContext }) => clientContext,
        generateContent: async () => {
          const err = new Error('The operation was aborted due to timeout');
          err.name = 'AbortError';
          throw err;
        },
      },
    });
    await withTestServer(timeoutApp, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({ businessId: 'b1', message: 'Test', language: 'sw' }),
      });
      assert.equal(res.status, 504);
      const body = (await res.json()) as { errorCode?: string };
      assert.equal(body.errorCode, 'AI_TIMEOUT');
    });
  });

  await test('POST /api/ai/chat compacts >26KB contexts while keeping weeklyCycle and smartAlertsSnapshot, and handles all 5 Swahili benchmark questions', async () => {
    let lastSystemInstruction = '';
    const app = createApiApp({
      aiDeps: {
        verifyToken: async () => ({ uid: 'u1', email: 'u1@example.com', emailVerified: true, disabled: false }),
        verifyBusinessAccess: async () => ({ ok: true, ownerId: 'u1', isOwner: true }),
        fetchBusinessContext: async ({ clientContext }) => clientContext,
        generateContent: async (params) => {
          lastSystemInstruction = String(params.config?.systemInstruction ?? '');
          const promptText = JSON.stringify(params.contents);
          return { text: `Jibu sahihi kwa: ${promptText.slice(0, 60)}` };
        },
      },
    });

    const largeProducts = Array.from({ length: 120 }, (_, i) => ({
      name: `Bidhaa Ndefu ${i} - `.repeat(8),
      unitsSold: i + 1,
      revenue: (i + 1) * 10000,
    }));

    const swQuestions = [
      'Nimepata faida kiasi gani wiki hii?',
      'Bidhaa gani imeuzwa zaidi?',
      'Nina madeni kiasi gani?',
      'Hali ya biashara yangu ikoje?',
      'Nifanye nini kuboresha mauzo?',
    ];

    await withTestServer(app, async (baseUrl) => {
      for (const question of swQuestions) {
        const res = await fetch(`${baseUrl}/api/ai/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
          body: JSON.stringify({
            businessId: 'b-large',
            message: question,
            language: 'sw',
            businessContext: {
              businessId: 'b-large',
              businessName: 'Duka Kubwa',
              currency: 'TZS',
              topProducts: largeProducts,
              weeklyCycle: {
                timezone: 'Africa/Dar_es_Salaam',
                currentWeek: {
                  weekStartDate: '2026-11-30',
                  weekEndDate: '2026-12-06',
                  totalSales: 1200000,
                  netProfit: 340000,
                },
              },
              smartAlertsSnapshot: {
                salesComparison: { changePct: 14.5, recentWindowRevenue: 1200000, previousWindowRevenue: 1048000 },
              },
            },
          }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as { reply?: string };
        assert.ok(body.reply && body.reply.length > 10);
        assert.ok(lastSystemInstruction.includes('weeklyCycle'));
        assert.ok(lastSystemInstruction.includes('salesComparison'));
      }
    });
  });

  await test('runGeminiGenerateContent falls back cleanly ONCE to gemini-3.5-flash-lite on 503/500 INTERNAL/empty response and strips thinkingConfig', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'test-gemini-key-for-unit-fallback';
    try {
      const seenModels: Array<{ model: string; hasThinking: boolean }> = [];
      const mockClient = {
        models: {
          generateContent: async (params: { model: string; config?: Record<string, unknown> }) => {
            seenModels.push({
              model: params.model,
              hasThinking: Boolean(params.config && 'thinkingConfig' in params.config),
            });
            if (params.model === 'gemini-4-hydrogen') {
              throw Object.assign(
                new Error(
                  JSON.stringify({
                    error: {
                      code: 500,
                      message: 'Internal error encountered.',
                      status: 'INTERNAL',
                    },
                  }),
                ),
                { status: 500 },
              );
            }
            return { text: 'Jibu kamili kutoka fallback model.' };
          },
        },
      };

      const res = await runGeminiGenerateContent(
        {
          model: 'gemini-4-hydrogen',
          contents: [{ role: 'user', parts: [{ text: 'Nina madeni kiasi gani?' }] }],
          config: {
            systemInstruction: 'Test instruction',
            // @ts-expect-error testing thinkingConfig stripping
            thinkingConfig: { thinkingLevel: 'LOW' },
          },
        },
        {
          maxAttempts: 2,
          clientFactory: () => mockClient as never,
        },
      );

      assert.equal(res.text, 'Jibu kamili kutoka fallback model.');
      assert.equal((res as { modelVersion?: string }).modelVersion, 'gemini-3.5-flash-lite');
      assert.deepEqual(seenModels, [
        { model: 'gemini-4-hydrogen', hasThinking: true },
        { model: 'gemini-3.5-flash-lite', hasThinking: false },
      ]);

      // Empty text on primary also triggers single clean fallback without duplicate calls
      seenModels.length = 0;
      const emptyPrimaryClient = {
        models: {
          generateContent: async (params: { model: string; config?: Record<string, unknown> }) => {
            seenModels.push({
              model: params.model,
              hasThinking: Boolean(params.config && 'thinkingConfig' in params.config),
            });
            if (params.model === 'gemini-4-hydrogen') {
              return { text: '' };
            }
            return { text: 'Fallback baada ya jibu tupu.' };
          },
        },
      };
      const emptyRes = await runGeminiGenerateContent(
        {
          model: 'gemini-4-hydrogen',
          contents: [{ role: 'user', parts: [{ text: 'Nimeuza kiasi gani leo?' }] }],
        },
        { maxAttempts: 2, clientFactory: () => emptyPrimaryClient as never },
      );
      assert.equal(emptyRes.text, 'Fallback baada ya jibu tupu.');
      assert.equal(seenModels.length, 2);

      // DOMException AbortError (e.g. fetch timeout abort) triggers clean fallback without leaking raw DOMException
      seenModels.length = 0;
      const abortPrimaryClient = {
        models: {
          generateContent: async (params: { model: string; config?: Record<string, unknown> }) => {
            seenModels.push({
              model: params.model,
              hasThinking: Boolean(params.config && 'thinkingConfig' in params.config),
            });
            if (params.model === 'gemini-4-hydrogen') {
              throw new DOMException('This operation was aborted', 'AbortError');
            }
            return { text: 'Daily insights via flash-lite fallback.' };
          },
        },
      };
      const abortRes = await runGeminiGenerateContent(
        {
          model: 'gemini-4-hydrogen',
          contents: [{ role: 'user', parts: [{ text: 'Daily insights JSON' }] }],
          config: {
            // @ts-expect-error testing thinkingConfig stripping
            thinkingConfig: { thinkingLevel: 'LOW' },
          },
        },
        { maxAttempts: 2, clientFactory: () => abortPrimaryClient as never },
      );
      assert.equal(abortRes.text, 'Daily insights via flash-lite fallback.');
      assert.equal((abortRes as { modelVersion?: string }).modelVersion, 'gemini-3.5-flash-lite');
      assert.deepEqual(seenModels, [
        { model: 'gemini-4-hydrogen', hasThinking: true },
        { model: 'gemini-3.5-flash-lite', hasThinking: false },
      ]);
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  await test('POST /api/ai/chat reclassifies upstream Gemini 500 INTERNAL as 503 AI_UNAVAILABLE with stage info', async () => {
    const app = createApiApp({
      aiDeps: {
        verifyToken: async () => ({ uid: 'u1', email: 'u1@example.com', emailVerified: true, disabled: false }),
        verifyBusinessAccess: async () => ({ ok: true, ownerId: 'u1', isOwner: true }),
        fetchBusinessContext: async ({ clientContext }) => clientContext,
        generateContent: async () => {
          throw Object.assign(
            new Error(
              JSON.stringify({
                error: { code: 500, message: 'Internal error encountered.', status: 'INTERNAL' },
              }),
            ),
            { status: 500 },
          );
        },
      },
    });
    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({ businessId: 'b1', message: 'Nina madeni kiasi gani?', language: 'sw' }),
      });
      assert.equal(res.status, 503);
      const body = (await res.json()) as { errorCode?: string; stage?: string; errorStatus?: string };
      assert.equal(body.errorCode, 'AI_UNAVAILABLE');
      assert.equal(body.stage, 'gemini_generate');
      assert.equal(body.errorStatus, 'INTERNAL');
    });
  });

  await test('stripMarkdownForChat removes Markdown headings, bold/italic, tables, and bullets while preserving numbers and IDs', () => {
    const raw = `## Muhtasari wa Mauzo 🚀

**Faida Halisi:** TZS 120,000

- Mzigo: \`NXR-2026-K9M4P7Q2X8\`
- Bidhaa: *maize_flour_25kg*

| Kipengele | Thamani |
| --- | --- |
| Mauzo | TZS 500,000 |`;

    const cleaned = stripMarkdownForChat(raw);
    assert.equal(cleaned.includes('##'), false);
    assert.equal(cleaned.includes('**'), false);
    assert.equal(cleaned.includes('|'), false);
    assert.equal(cleaned.includes('`'), false);
    assert.equal(cleaned.includes('🚀'), false);
    assert.ok(cleaned.includes('NXR-2026-K9M4P7Q2X8'));
    assert.ok(cleaned.includes('maize_flour_25kg'));
    assert.ok(cleaned.includes('TZS 120,000'));
  });

  await test('POST /api/ai/chat supports standalone Global AI conversations without businessId and returns plain conversational text', async () => {
    let seenSystemInstruction = '';
    const app = createApiApp({
      aiDeps: {
        verifyToken: async () => ({ uid: 'u-global', email: 'global@example.com', emailVerified: true, disabled: false }),
        verifyBusinessAccess: async () => {
          throw new Error('Should not verify business access when businessId is omitted');
        },
        fetchBusinessContext: async () => {
          throw new Error('Should not fetch business context when businessId is omitted');
        },
        generateContent: async (params) => {
          seenSystemInstruction = String(params.config?.systemInstruction ?? '');
          return {
            text: '**Nitrogen fixation** helps legumes *thrive* without heavy fertilizer.',
            modelVersion: 'gemini-2.5-flash',
          };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({
          message: 'Explain crop rotation briefly',
          language: 'en',
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { reply?: string; isEstimateNote?: unknown };
      assert.equal(body.reply, 'Nitrogen fixation helps legumes thrive without heavy fertilizer.');
      assert.equal(body.isEstimateNote, undefined);
      assert.ok(seenSystemInstruction.includes('Never use Markdown formatting'));
      assert.ok(seenSystemInstruction.includes('global AI assistant inside NEXORA MAX'));
    });
  });

  await test('formatAiErrorForUser distinguishes Vercel, Firebase, Auth, Network, Server Unreachable, Rate Limit, and Timeout errors in Swahili', () => {
    const offline = formatAiErrorForUser({ errorCode: 'NETWORK_OFFLINE', isNetworkOffline: true, language: 'sw' });
    const unreachable = formatAiErrorForUser({ errorCode: 'SERVER_UNREACHABLE', language: 'sw' });
    const vercel = formatAiErrorForUser({ errorCode: 'VERCEL_SERVER_ERROR', status: 500, language: 'sw' });
    const fbAuth = formatAiErrorForUser({ errorCode: 'FIREBASE_AUTH_ERROR', status: 401, language: 'sw' });
    const fbDb = formatAiErrorForUser({ errorCode: 'FIREBASE_ERROR', status: 503, language: 'sw' });
    const notConfigured = formatAiErrorForUser({ errorCode: 'AI_NOT_CONFIGURED', status: 503, language: 'sw' });
    const rateLimit = formatAiErrorForUser({ errorCode: 'AI_RATE_LIMIT', status: 429, language: 'sw' });
    const timeout = formatAiErrorForUser({ errorCode: 'AI_TIMEOUT', isTimeout: true, status: 504, language: 'sw' });

    const all = [offline, unreachable, vercel, fbAuth, fbDb, notConfigured, rateLimit, timeout];
    for (const msg of all) {
      assert.ok(msg.length > 20, `Expected descriptive message, got: ${msg}`);
    }
    assert.equal(new Set(all).size, all.length, 'Every error category must return a distinct user-facing message');
    assert.ok(vercel.toLowerCase().includes('vercel'));
    assert.ok(fbDb.toLowerCase().includes('firebase'));
    assert.ok(fbAuth.toLowerCase().includes('firebase'));
    assert.ok(!unreachable.toLowerCase().includes('hakuna muunganisho wa intaneti'));
  });

  await test('POST /api/ai/chat SSE streaming emits status, delta, and done events cleanly', async () => {
    const parsed = aiChatRequestSchema.safeParse({
      message: 'Mauzo ya leo?',
      language: 'sw',
      stream: true,
    });
    assert.equal(parsed.success, true);

    const app = createApiApp({
      aiDeps: {
        verifyToken: async () => ({ uid: 'u-stream', email: 'stream@example.com', emailVerified: true, disabled: false }),
        generateContentStream: async (_params, opts) => {
          opts?.onChunk('**Mauzo** ya leo ');
          opts?.onChunk('ni TZS 50,000.');
          return { text: '**Mauzo** ya leo ni TZS 50,000.', modelVersion: 'gemini-4-hydrogen' };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          Authorization: 'Bearer tok',
        },
        body: JSON.stringify({
          message: 'Mauzo ya leo?',
          language: 'sw',
          stream: true,
        }),
      });
      assert.equal(res.status, 200);
      assert.ok((res.headers.get('content-type') || '').includes('text/event-stream'));
      const raw = await res.text();
      assert.ok(raw.includes('event: status'));
      assert.ok(raw.includes('event: delta'));
      assert.ok(raw.includes('event: done'));
      assert.ok(raw.includes('Mauzo ya leo ni TZS 50,000.'));
      assert.ok(!raw.includes('"reply":"**Mauzo**'));
    });
  });

  await test('POST /api/ai/chat SSE streaming emits event: error when provider fails', async () => {
    const app = createApiApp({
      aiDeps: {
        verifyToken: async () => ({ uid: 'u-stream-err', email: 'err@example.com', emailVerified: true, disabled: false }),
        generateContentStream: async () => {
          throw new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Quota exceeded"}}');
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({ message: 'Hi', language: 'en', stream: true }),
      });
      assert.equal(res.status, 200);
      const raw = await res.text();
      assert.ok(raw.includes('event: error'));
      assert.ok(raw.includes('AI_RATE_LIMIT'));
    });
  });

  console.log(`\nALL NEXORA AI TESTS PASSED (${passed} suites).`);
}

runNexoraAiTests().catch((err) => {
  console.error('NEXORA AI TEST FAILURE:', err);
  process.exit(1);
});
