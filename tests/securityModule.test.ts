import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  DEFAULT_ROLE_PERMISSIONS,
  evaluateSecurityAnomalies,
  generateUniqueTransactionCode,
  validateSensitiveOperation,
} from '../shared/securityEngine.js';
import { createApiApp } from '../api/_app.js';

async function runSecurityTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('generateUniqueTransactionCode produces unique NX-TXN codes', () => {
    const a = generateUniqueTransactionCode('NX-TXN', new Date('2026-11-19T10:00:00Z'));
    const b = generateUniqueTransactionCode('NX-TXN', new Date('2026-11-19T10:00:00Z'));
    assert.ok(a.startsWith('NX-TXN-20261119-'));
    assert.notEqual(a, b);
  });

  await test('evaluateSecurityAnomalies detects stock discrepancies, price variance, duplicates, cancellations, and failed attempts', () => {
    const alerts = evaluateSecurityAnomalies({
      products: [
        { id: 'p1', name: 'Sugar 50kg', sku: 'SUG-50', sellingPrice: 100000, quantity: 10 },
      ],
      sales: [
        {
          id: 's1',
          invoiceNumber: 'INV-501',
          saleDate: '2026-11-19',
          totalAmount: 50000,
          createdBy: 'uid_cashier',
          items: [{ productId: 'p1', productName: 'Sugar 50kg', unitPrice: 50000, quantity: 1 }],
        },
      ],
      stockMovements: [
        {
          id: 'm1',
          productId: 'p1',
          productName: 'Sugar 50kg',
          sku: 'SUG-50',
          movementType: 'adjustment',
          previousQuantity: 40,
          quantityChange: -25,
          newQuantity: 15,
          reason: 'Damaged bags',
          actorUid: 'uid_clerk',
          actorName: 'Clerk A',
        },
      ],
      financialTransactions: [
        {
          id: 't1',
          transactionCode: 'NX-TXN-1',
          txType: 'payment',
          amount: 25000,
          currency: 'TZS',
          counterparty: 'Juma Ltd',
          actorUid: 'u1',
          actorName: 'Cashier',
          status: 'completed',
          txDate: '2026-11-19',
        },
        {
          id: 't2',
          transactionCode: 'NX-TXN-2',
          txType: 'payment',
          amount: 25000,
          currency: 'TZS',
          counterparty: 'Juma Ltd',
          actorUid: 'u1',
          actorName: 'Cashier',
          status: 'completed',
          txDate: '2026-11-19',
        },
        {
          id: 't3',
          transactionCode: 'NX-TXN-3',
          txType: 'cancellation',
          amount: 10000,
          currency: 'TZS',
          counterparty: 'Buyer X',
          actorUid: 'u1',
          actorName: 'Cashier',
          status: 'cancelled',
          txDate: '2026-11-19',
        },
        {
          id: 't4',
          transactionCode: 'NX-TXN-4',
          txType: 'refund',
          amount: 12000,
          currency: 'TZS',
          counterparty: 'Buyer Y',
          actorUid: 'u1',
          actorName: 'Cashier',
          status: 'completed',
          txDate: '2026-11-19',
        },
        {
          id: 't5',
          transactionCode: 'NX-TXN-5',
          txType: 'cancellation',
          amount: 15000,
          currency: 'TZS',
          counterparty: 'Buyer Z',
          actorUid: 'u1',
          actorName: 'Cashier',
          status: 'cancelled',
          txDate: '2026-11-19',
        },
        {
          id: 't6',
          transactionCode: 'NX-TXN-6',
          txType: 'failed_attempt',
          amount: 5000,
          currency: 'TZS',
          counterparty: 'Card Terminal',
          actorUid: 'u1',
          actorName: 'Cashier',
          status: 'failed',
          txDate: '2026-11-19',
        },
        {
          id: 't7',
          transactionCode: 'NX-TXN-7',
          txType: 'failed_attempt',
          amount: 5000,
          currency: 'TZS',
          counterparty: 'Card Terminal',
          actorUid: 'u1',
          actorName: 'Cashier',
          status: 'failed',
          txDate: '2026-11-19',
        },
        {
          id: 't8',
          transactionCode: 'NX-TXN-8',
          txType: 'failed_attempt',
          amount: 5000,
          currency: 'TZS',
          counterparty: 'Card Terminal',
          actorUid: 'u1',
          actorName: 'Cashier',
          status: 'failed',
          txDate: '2026-11-19',
        },
      ],
    });

    const categories = new Set(alerts.map((a) => a.category));
    assert.ok(categories.has('stock_discrepancy'));
    assert.ok(categories.has('price_change'));
    assert.ok(categories.has('duplicate_transaction'));
    assert.ok(categories.has('unusual_cancellation'));
    assert.ok(categories.has('failed_transactions'));
    for (const alert of alerts) {
      assert.ok(alert.explanation.length > 10);
      assert.ok(!alert.explanation.toLowerCase().includes('is a fraudster'));
    }
  });

  await test('validateSensitiveOperation enforces RBAC, mandatory stock reasons, and owner approval gates', () => {
    const cashierDenied = validateSensitiveOperation({
      role: 'cashier',
      permissions: DEFAULT_ROLE_PERMISSIONS.cashier,
      requireApprovalForHighRisk: true,
      action: 'issue_refund',
      amount: 50000,
    });
    assert.equal(cashierDenied.allowed, false);

    const missingReason = validateSensitiveOperation({
      role: 'inventory_clerk',
      permissions: DEFAULT_ROLE_PERMISSIONS.inventory_clerk,
      requireApprovalForHighRisk: true,
      action: 'adjust_stock',
      reason: 'x',
      quantityChange: -5,
    });
    assert.equal(missingReason.allowed, false);

    const managerHighRisk = validateSensitiveOperation({
      role: 'manager',
      permissions: DEFAULT_ROLE_PERMISSIONS.manager,
      requireApprovalForHighRisk: true,
      action: 'void_sale',
      amount: 200000,
    });
    assert.equal(managerHighRisk.allowed, true);
    assert.equal(managerHighRisk.requiresOwnerApproval, true);
  });

  await test('Server security endpoints enforce Firebase authentication', async () => {
    const app = createApiApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const evalRes = await fetch(`${baseUrl}/api/security/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(evalRes.status, 401);

      const valRes = await fetch(`${baseUrl}/api/security/validate-action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'adjust_stock' }),
      });
      assert.equal(valRes.status, 401);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  console.log(`\nALL SECURITY MODULE TESTS PASSED (${passed} suites).`);
}

runSecurityTests().catch((err) => {
  console.error('SECURITY TEST FAILURE:', err);
  process.exit(1);
});
