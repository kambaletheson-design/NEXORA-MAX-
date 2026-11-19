import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { computeBusinessIntelligence } from '../shared/businessIntelligence.js';
import { createApiApp } from '../api/_app.js';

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
          items: [{ productId: 'p1', productName: 'Maize Flour 25kg', sku: 'MZ-25', unit: 'bags', quantity: 20, unitPrice: 28000, costPrice: 20000, lineTotal: 560000 }],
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
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'How are my sales?' }),
      });
      assert.equal(res.status, 401);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  console.log(`\nALL NEXORA AI TESTS PASSED (${passed} suites).`);
}

runNexoraAiTests().catch((err) => {
  console.error('NEXORA AI TEST FAILURE:', err);
  process.exit(1);
});
