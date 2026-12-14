import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { computeBusinessBrainSnapshot } from '../shared/businessBrainEngine.js';
import { createApiApp } from '../api/_app.js';
import type { Customer, DebtRecord, Expense, Product, Sale } from '../src/types/domain.js';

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

function makeProduct(overrides: Partial<Product>): Product {
  return {
    id: 'p1',
    businessId: 'biz-a',
    ownerId: 'u1',
    createdBy: 'u1',
    name: 'Sugar 1kg',
    sku: 'SG-1',
    category: 'Grocery',
    costPrice: 0,
    sellingPrice: 3500,
    quantity: 10,
    minStockLevel: 5,
    status: 'active',
    unit: 'kg',
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-10T08:00:00Z',
    ...overrides,
  };
}

function makeSale(overrides: Partial<Sale>): Sale {
  return {
    id: 's1',
    businessId: 'biz-a',
    ownerId: 'u1',
    createdBy: 'u1',
    invoiceNumber: 'INV-1',
    customerName: 'Asha',
    items: [{ productId: 'p1', productName: 'Sugar 1kg', sku: 'SG-1', unit: 'kg', quantity: 2, unitPrice: 3500, costPrice: 0, lineTotal: 7000 }],
    subtotal: 7000,
    discountAmount: 0,
    taxAmount: 0,
    totalAmount: 7000,
    totalCost: 0,
    amountPaid: 7000,
    balanceDue: 0,
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    saleDate: '2026-12-14',
    createdAt: '2026-12-14T08:00:00Z',
    updatedAt: '2026-12-14T08:00:00Z',
    ...overrides,
  };
}

async function runTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve().then(fn).then(() => { passed += 1; console.log(`PASS: ${name}`); });

  await test('Cost-reliability gate withholds profit when reliable cost data is missing', () => {
    const snap = computeBusinessBrainSnapshot({
      businessId: 'biz-a',
      businessName: 'Duka La A',
      currency: 'TZS',
      timezone: 'Africa/Dar_es_Salaam',
      todayDate: '2026-12-14',
      products: [makeProduct({ costPrice: 0 })],
      sales: [makeSale({ totalAmount: 70000, totalCost: 0 })],
      expenses: [],
      language: 'en',
    });
    assert.equal(snap.today.salesRevenue, 70000);
    assert.equal(snap.today.costReliability, 'missing');
    assert.equal(snap.today.basis, 'incomplete');
    assert.equal(snap.today.grossProfit, null);
    assert.equal(snap.today.netProfit, null);
    assert.equal(snap.today.profitMarginPct, null);
    assert.ok(snap.proactiveAlerts.some((a) => a.id === 'alert-missing-cost'));
    assert.ok(snap.growthAdvisor.some((r) => r.id === 'grow-missing-cost'));
  });

  await test('Cost-reliability gate labels partial cost as estimated and reliable cost as actual', () => {
    const pCost = makeProduct({ id: 'p-cost', costPrice: 2000, sellingPrice: 3500 });
    const pNoCost = makeProduct({ id: 'p-nocost', costPrice: 0, sellingPrice: 3500 });
    const partialSnap = computeBusinessBrainSnapshot({
      businessId: 'biz-a',
      businessName: 'Duka La A',
      currency: 'TZS',
      timezone: 'Africa/Dar_es_Salaam',
      todayDate: '2026-12-14',
      products: [pCost, pNoCost],
      sales: [
        makeSale({ id: 's1', totalAmount: 7000, totalCost: 4000, items: [{ productId: 'p-cost', productName: 'Sugar', sku: 'S1', unit: 'kg', quantity: 2, unitPrice: 3500, costPrice: 2000, lineTotal: 7000 }] }),
        makeSale({ id: 's2', totalAmount: 7000, totalCost: 0, items: [{ productId: 'p-nocost', productName: 'Salt', sku: 'S2', unit: 'kg', quantity: 2, unitPrice: 3500, costPrice: 0, lineTotal: 7000 }] }),
      ],
      expenses: [],
    });
    assert.equal(partialSnap.today.costReliability, 'partial');
    assert.equal(partialSnap.today.basis, 'estimated');
    assert.equal(partialSnap.today.costCoveragePct, 50);

    const reliableSnap = computeBusinessBrainSnapshot({
      businessId: 'biz-a',
      businessName: 'Duka La A',
      currency: 'TZS',
      timezone: 'Africa/Dar_es_Salaam',
      todayDate: '2026-12-14',
      products: [pCost],
      sales: [makeSale({ id: 's1', totalAmount: 7000, totalCost: 4000, items: [{ productId: 'p-cost', productName: 'Sugar', sku: 'S1', unit: 'kg', quantity: 2, unitPrice: 3500, costPrice: 2000, lineTotal: 7000 }] })],
      expenses: [{ id: 'e1', businessId: 'biz-a', ownerId: 'u1', createdBy: 'u1', title: 'Delivery', category: 'transport', amount: 1000, paymentMethod: 'cash', expenseDate: '2026-12-14', createdAt: '2026-12-14T09:00:00Z', updatedAt: '2026-12-14T09:00:00Z' }],
    });
    assert.equal(reliableSnap.today.costReliability, 'reliable');
    assert.equal(reliableSnap.today.basis, 'actual');
    assert.equal(reliableSnap.today.grossProfit, 3000);
    assert.equal(reliableSnap.today.netProfit, 2000);
  });

  await test('Proactive alerts, debt deadlines, growth advisor structure, and multi-business isolation work accurately', () => {
    const debts: DebtRecord[] = [
      { id: 'd-overdue', businessId: 'biz-a', ownerId: 'u1', createdBy: 'u1', debtType: 'customer', counterpartyName: 'Juma', originalAmount: 100000, amountPaid: 0, remainingBalance: 100000, debtDate: '2026-12-01', dueDate: '2026-12-10', status: 'overdue', createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-10T08:00:00Z' },
      { id: 'd-other-biz', businessId: 'biz-b', ownerId: 'u2', createdBy: 'u2', debtType: 'customer', counterpartyName: 'SECRET OTHER BIZ', originalAmount: 999999, amountPaid: 0, remainingBalance: 999999, debtDate: '2026-12-01', dueDate: '2026-12-10', status: 'overdue', createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-10T08:00:00Z' },
    ];
    const customers: Customer[] = [
      { id: 'c1', businessId: 'biz-a', ownerId: 'u1', createdBy: 'u1', name: 'No Phone Customer', phone: '', creditLimit: 0, createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-01T08:00:00Z' },
    ];
    const expenses: Expense[] = [
      { id: 'e-prev', businessId: 'biz-a', ownerId: 'u1', createdBy: 'u1', title: 'Power', category: 'utilities', amount: 20000, paymentMethod: 'cash', expenseDate: '2026-12-05', createdAt: '2026-12-05T08:00:00Z', updatedAt: '2026-12-05T08:00:00Z' },
      { id: 'e-now', businessId: 'biz-a', ownerId: 'u1', createdBy: 'u1', title: 'Repairs', category: 'other', amount: 60000, paymentMethod: 'cash', expenseDate: '2026-12-12', createdAt: '2026-12-12T08:00:00Z', updatedAt: '2026-12-12T08:00:00Z' },
    ];
    const sales: Sale[] = [
      makeSale({ id: 's-prev', saleDate: '2026-12-04', totalAmount: 200000, totalCost: 100000 }),
      makeSale({ id: 's-now', saleDate: '2026-12-13', totalAmount: 80000, totalCost: 40000 }),
      makeSale({ id: 's-other-biz', businessId: 'biz-b', saleDate: '2026-12-14', totalAmount: 5000000, totalCost: 0 }),
    ];
    const snap = computeBusinessBrainSnapshot({
      businessId: 'biz-a',
      businessName: 'Biz A',
      currency: 'TZS',
      timezone: 'Africa/Dar_es_Salaam',
      todayDate: '2026-12-14',
      products: [makeProduct({ quantity: 0, minStockLevel: 5, costPrice: 2000 })],
      sales,
      expenses,
      debts,
      customers,
      language: 'en',
    });
    assert.equal(snap.today.salesRevenue, 0);
    assert.equal(snap.debts.customerReceivablesTotal, 100000);
    assert.equal(snap.debts.upcomingDeadlines[0]?.urgency, 'overdue');
    assert.ok(snap.proactiveAlerts.some((a) => a.category === 'low_stock' && a.severity === 'critical'));
    assert.ok(snap.proactiveAlerts.some((a) => a.category === 'debt_deadline' && a.severity === 'critical'));
    assert.ok(snap.proactiveAlerts.some((a) => a.category === 'expense_spike'));
    assert.ok(snap.proactiveAlerts.some((a) => a.category === 'sales_change'));
    assert.ok(snap.proactiveAlerts.some((a) => a.id === 'alert-missing-phone'));
    assert.ok(snap.growthAdvisor.length >= 4);
    for (const rec of snap.growthAdvisor) {
      assert.ok(rec.observation.length > 5 && rec.supportingData.length > 5 && rec.whyItMatters.length > 5 && rec.suggestedAction.length > 5);
    }
  });

  await test('POST /api/ai/business-brain enforces auth, cross-business isolation, and honest AI_NOT_CONFIGURED status', async () => {
    const appUnauth = createApiApp();
    await withTestServer(appUnauth, async (baseUrl) => {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { cronConfigured?: unknown; pushServerConfigured?: unknown };
      assert.equal(typeof health.cronConfigured, 'boolean');
      assert.equal(typeof health.pushServerConfigured, 'boolean');
      const unauthRes = await fetch(`${baseUrl}/api/ai/business-brain`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ businessId: 'biz-a' }) });
      assert.equal(unauthRes.status, 401);
      assert.equal(((await unauthRes.json()) as { errorCode?: string }).errorCode, 'AUTH_REQUIRED');
    });

    const appBlocked = createApiApp({
      aiDeps: {
        verifyToken: async () => ({ uid: 'u1', email: 'u1@example.com', emailVerified: true, disabled: false }),
        verifyBusinessAccess: async () => ({ ok: false, status: 403, error: 'Forbidden' }),
      },
    });
    await withTestServer(appBlocked, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ai/business-brain`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' }, body: JSON.stringify({ businessId: 'biz-other' }) });
      assert.equal(res.status, 403);
      assert.equal(((await res.json()) as { errorCode?: string }).errorCode, 'BUSINESS_ACCESS_DENIED');
    });

    const prevGemini = process.env.GEMINI_API_KEY;
    const prevGoogle = process.env.GOOGLE_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    try {
      const appNoKey = createApiApp({
        aiDeps: {
          verifyToken: async () => ({ uid: 'u1', email: 'u1@example.com', emailVerified: true, disabled: false }),
          verifyBusinessAccess: async () => ({ ok: true, ownerId: 'u1', isOwner: true }),
          fetchBusinessContext: async () => ({
            serverVerifiedSource: 'firestore_live',
            businessBrain: computeBusinessBrainSnapshot({ businessId: 'biz-a', businessName: 'Duka', currency: 'TZS', todayDate: '2026-12-14', dataSource: 'firestore_live', products: [], sales: [], expenses: [] }),
          }),
        },
      });
      await withTestServer(appNoKey, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/ai/business-brain`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' }, body: JSON.stringify({ businessId: 'biz-a', includeBriefing: true, language: 'en' }) });
        assert.equal(res.status, 200);
        const body = (await res.json()) as { briefing?: string | null; aiStatus?: { configured?: boolean; errorCode?: string }; businessBrain?: { businessId?: string } };
        assert.equal(body.businessBrain?.businessId, 'biz-a');
        assert.equal(body.briefing, null);
        assert.equal(body.aiStatus?.configured, false);
        assert.equal(body.aiStatus?.errorCode, 'AI_NOT_CONFIGURED');
      });
    } finally {
      if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
      if (prevGoogle !== undefined) process.env.GOOGLE_API_KEY = prevGoogle;
    }

    const appWithAi = createApiApp({
      aiDeps: {
        verifyToken: async () => ({ uid: 'u1', email: 'u1@example.com', emailVerified: true, disabled: false }),
        verifyBusinessAccess: async () => ({ ok: true, ownerId: 'u1', isOwner: true }),
        fetchBusinessContext: async () => ({
          serverVerifiedSource: 'firestore_live',
          businessBrain: computeBusinessBrainSnapshot({ businessId: 'biz-a', businessName: 'Duka', currency: 'TZS', todayDate: '2026-12-14', dataSource: 'firestore_live', products: [makeProduct({ costPrice: 2000 })], sales: [makeSale({ totalAmount: 14000, totalCost: 8000 })], expenses: [] }),
        }),
        generateContent: async () => ({ text: '**Today** you sold TZS 14,000 with reliable cost data.', modelVersion: 'gemini-4-hydrogen' }),
      },
    });
    await withTestServer(appWithAi, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/ai/business-brain`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' }, body: JSON.stringify({ businessId: 'biz-a', includeBriefing: true, language: 'en' }) });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { briefing?: string | null; aiStatus?: { configured?: boolean } };
      assert.equal(body.aiStatus?.configured, true);
      assert.equal(body.briefing, 'Today you sold TZS 14,000 with reliable cost data.');
    });
  });

  console.log(`\nALL BUSINESS BRAIN TESTS PASSED (${passed} suites).`);
}

runTests().catch((err) => { console.error('BUSINESS BRAIN TEST FAILURE:', err); process.exit(1); });
