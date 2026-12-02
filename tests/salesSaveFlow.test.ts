import assert from 'node:assert/strict';
import {
  safeAddMoney,
  safeMultiplyMoney,
  safeRoundCurrency,
  safeSubtractMoney,
} from '../shared/inventoryHelpers.js';
import {
  buildUserBusinessScope,
  overlayPendingOperationsOnWorkspaceData,
  reconcileSaleStockOnServer,
  validateQueuedOperation,
  type OfflineQueuedOperation,
  type OfflineSalePayload,
} from '../shared/offlineSyncEngine.js';
import {
  computeSalesAggregation,
  mergeSalesRecords,
} from '../shared/salesAggregation.js';
import type { Product, Sale } from '../src/types/domain.js';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod_sugar',
    businessId: 'biz_1',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    sku: 'NXR-0001',
    name: 'Sukari 50kg',
    category: 'Food',
    unit: 'bags',
    costPrice: 110_000,
    sellingPrice: 135_000,
    quantity: 20,
    minStockLevel: 5,
    status: 'active',
    ...overrides,
  };
}

function makeSale(overrides: Partial<Sale> = {}): Sale {
  return {
    id: 'sale_1',
    businessId: 'biz_1',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    invoiceNumber: 'INV-2026-001',
    customerName: 'Amina Hassan',
    items: [
      {
        productId: 'prod_sugar',
        sku: 'NXR-0001',
        productName: 'Sukari 50kg',
        unit: 'bags',
        quantity: 2,
        unitPrice: 135_000,
        costPrice: 110_000,
        lineTotal: 270_000,
      },
    ],
    subtotal: 270_000,
    discountAmount: 0,
    taxAmount: 0,
    totalAmount: 270_000,
    totalCost: 220_000,
    amountPaid: 270_000,
    balanceDue: 0,
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    currency: 'TZS',
    saleDate: '2026-11-30',
    createdAt: '2026-11-30T08:00:00.000Z',
    updatedAt: '2026-11-30T08:00:00.000Z',
    ...overrides,
  };
}

async function runSalesSaveFlowTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('1. Exact sale arithmetic handles discounts, taxes, partial payments, and large TZS amounts', () => {
    const line1 = safeMultiplyMoney(12.5, 48_000); // 600,000
    const line2 = safeMultiplyMoney(3, 100_000_000.33); // 300,000,000.99
    const subtotal = safeAddMoney(line1, line2);
    const discount = 10_000;
    const taxableBase = Math.max(0, safeSubtractMoney(subtotal, discount));
    const taxAmount = safeRoundCurrency(safeMultiplyMoney(taxableBase, 0.18));
    const totalAmount = safeAddMoney(taxableBase, taxAmount);
    const amountPaid = 100_000_000;
    const balanceDue = Math.max(0, safeSubtractMoney(totalAmount, amountPaid));

    assert.equal(line1, 600_000);
    assert.equal(line2, 300_000_000.99);
    assert.equal(subtotal, 300_600_000.99);
    assert.equal(taxableBase, 300_590_000.99);
    assert.equal(safeAddMoney(amountPaid, balanceDue), totalAmount);
    assert.ok(balanceDue > 0);
  });

  await test('2. reconcileSaleStockOnServer rejects overselling & prevents negative stock', () => {
    const blocked = reconcileSaleStockOnServer({
      baseQty: 10,
      serverQty: 3,
      soldQty: 5,
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.conflictType, 'insufficient_stock');
    assert.equal(blocked.nextQty, 3);

    const exactZero = reconcileSaleStockOnServer({
      baseQty: 5,
      serverQty: 5,
      soldQty: 5,
    });
    assert.equal(exactZero.ok, true);
    assert.equal(exactZero.nextQty, 0);
    assert.equal(exactZero.reconciledDelta, false);

    const concurrentOk = reconcileSaleStockOnServer({
      baseQty: 20,
      serverQty: 14,
      soldQty: 4,
    });
    assert.equal(concurrentOk.ok, true);
    assert.equal(concurrentOk.nextQty, 10);
    assert.equal(concurrentOk.reconciledDelta, true);
  });

  await test('3. Offline queued sale validation & optimistic inventory deduction overlay', () => {
    const scopeKey = buildUserBusinessScope('uid_owner', 'biz_1');
    const invalidOp: OfflineQueuedOperation = {
      id: 'op_invalid',
      clientTxId: 'tx_invalid',
      scopeKey,
      uid: 'uid_owner',
      businessId: 'biz_1',
      module: 'sales',
      opType: 'sale_create',
      entityId: 'sale_offline_bad',
      summary: 'Bad sale',
      payload: { items: [], customerName: '   ' },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: 1_700_000_000_000,
      recordedOfflineAtIso: '2026-11-30T10:00:00.000Z',
      nextRetryAtMs: 1_700_000_000_000,
    };
    assert.equal(validateQueuedOperation(invalidOp).valid, false);

    const salePayload: OfflineSalePayload & { items: Sale['items'] } = {
      saleId: 'sale_offline_1',
      invoiceNumber: 'INV-OFF-101',
      customerName: 'Juma Mwinyi',
      lineItems: [
        {
          productId: 'prod_sugar',
          sku: 'NXR-0001',
          productName: 'Sukari 50kg',
          unit: 'bags',
          quantity: 4,
          unitPrice: 135_000,
          costPrice: 110_000,
          lineTotal: 540_000,
        },
      ],
      items: [
        {
          productId: 'prod_sugar',
          sku: 'NXR-0001',
          productName: 'Sukari 50kg',
          unit: 'bags',
          quantity: 4,
          unitPrice: 135_000,
          costPrice: 110_000,
          lineTotal: 540_000,
        },
      ],
      subtotal: 540_000,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: 540_000,
      totalCost: 440_000,
      amountPaid: 300_000,
      balanceDue: 240_000,
      paymentMethod: 'cash',
      paymentStatus: 'partial',
      currency: 'TZS',
      saleDate: '2026-11-30',
      dueDate: '2026-12-07',
      actorUid: 'uid_owner',
    };

    const validOp: OfflineQueuedOperation = {
      id: 'op_valid',
      clientTxId: 'tx_valid',
      scopeKey,
      uid: 'uid_owner',
      businessId: 'biz_1',
      module: 'sales',
      opType: 'sale_create',
      entityId: 'sale_offline_1',
      summary: 'Offline sale INV-OFF-101',
      payload: salePayload as unknown as Record<string, unknown>,
      status: 'pending',
      attemptCount: 0,
      createdAtMs: 1_700_000_100_000,
      recordedOfflineAtIso: '2026-11-30T10:05:00.000Z',
      nextRetryAtMs: 1_700_000_100_000,
    };
    assert.equal(validateQueuedOperation(validOp).valid, true);

    const otherTenantOp: OfflineQueuedOperation = {
      ...validOp,
      id: 'op_other_biz',
      clientTxId: 'tx_other_biz',
      businessId: 'biz_2',
      scopeKey: buildUserBusinessScope('uid_owner', 'biz_2'),
      entityId: 'sale_other_biz',
    };

    const overlaid = overlayPendingOperationsOnWorkspaceData({
      products: [makeProduct({ id: 'prod_sugar', quantity: 20 })],
      sales: [makeSale({ id: 'sale_existing', totalAmount: 270_000 })],
      expenses: [],
      customers: [],
      marketplaceOrders: [],
      shipments: [],
      queue: [validOp, otherTenantOp],
      activeUid: 'uid_owner',
      activeBusinessId: 'biz_1',
    });

    assert.equal(overlaid.sales.length, 2);
    assert.equal(overlaid.products[0].quantity, 16);
    assert.equal(overlaid.summary.pendingSalesCount, 1);
    assert.equal(overlaid.summary.pendingSalesRevenue, 540_000);
    assert.ok(overlaid.pendingRecordIds.has('sale_offline_1'));
    assert.ok(!overlaid.pendingRecordIds.has('sale_other_biz'));
  });

  await test('4. Dual-source mergeSalesRecords & aggregation preserve exact per-sale records', () => {
    const subSales: Sale[] = [
      makeSale({
        id: 'sale_dual',
        totalAmount: 900_000,
        amountPaid: 900_000,
        balanceDue: 0,
        updatedAt: '2026-11-30T12:00:00.000Z',
      }),
    ];
    const topSales: Sale[] = [
      makeSale({
        id: 'sale_dual',
        totalAmount: 850_000,
        updatedAt: '2026-11-30T11:00:00.000Z',
      }),
      makeSale({
        id: 'sale_legacy_credit',
        totalAmount: 400_000,
        amountPaid: 100_000,
        balanceDue: 300_000,
        paymentMethod: 'credit',
        paymentStatus: 'partial',
        updatedAt: '2026-11-30T09:00:00.000Z',
      }),
    ];

    const merged = mergeSalesRecords(subSales, topSales);
    assert.equal(merged.length, 2);
    const agg = computeSalesAggregation(merged, {
      businessId: 'biz_1',
      timezone: 'Africa/Dar_es_Salaam',
      referenceDate: new Date('2026-11-30T13:00:00.000Z'),
    });
    assert.equal(agg.todaySalesTotal, 1_300_000);
    assert.equal(agg.totalTransactionsCount, 2);
    assert.equal(agg.totalOutstandingPayments, 300_000);
  });

  console.log(`\nALL SALES SAVE FLOW TESTS PASSED (${passed}/${passed})`);
}

runSalesSaveFlowTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
