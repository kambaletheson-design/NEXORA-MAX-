import assert from 'node:assert/strict';
import {
  computeSaleAmounts,
  MAX_FINANCIAL_AMOUNT,
  safeAddMoney,
  safeMultiplyMoney,
  safeRoundCurrency,
  safeSubtractMoney,
} from '../shared/inventoryHelpers.js';
import {
  buildUserBusinessScope,
  isLikelyNetworkFailure,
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
import {
  applyDebtPaymentMath,
  classifyDebtStatus,
  getLinkedSaleDebtId,
} from '../shared/debtEngine.js';
import {
  __setOfflineDbDriverForTest,
  isTxAlreadyApplied,
  markTxApplied,
} from '../src/lib/offlineDb.js';
import {
  containsSensitiveOrTechnicalDetails,
  getFriendlyErrorMessage,
} from '../src/lib/friendlyError.js';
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

  await test('5. computeSaleAmounts guarantees ZERO automatic tax across prices, discounts, partial/credit payments, and large TZS amounts', () => {
    // Even if legacy callers pass applyTax: true or taxRate: 16 / 18, NO tax is added.
    const calcPaid = computeSaleAmounts({
      lines: [
        { quantity: 12.5, unitPrice: 48_000 },
        { quantity: 3, unitPrice: 100_000_000.33 },
      ],
      discountAmount: 10_000,
      applyTax: true,
      taxRate: 16,
      paymentMethod: 'cash',
    });
    assert.equal(calcPaid.subtotal, 300_600_000.99);
    assert.equal(calcPaid.taxableBase, 300_590_000.99);
    assert.equal(calcPaid.taxRate, 0);
    assert.equal(calcPaid.taxAmount, 0);
    assert.equal(calcPaid.totalAmount, 300_590_000.99);
    assert.equal(calcPaid.amountPaid, calcPaid.totalAmount);
    assert.equal(calcPaid.balanceDue, 0);
    assert.equal(calcPaid.paymentStatus, 'paid');
    assert.equal(calcPaid.exceedsFinancialLimit, false);

    // Check multiple retail selling prices: customer pays exact selling price only.
    for (const unitPrice of [10_000, 250_500, 1_250_000]) {
      const simpleSale = computeSaleAmounts({
        lines: [{ quantity: 1, unitPrice }],
        applyTax: true,
        taxRate: 18,
        paymentMethod: 'cash',
      });
      assert.equal(simpleSale.taxAmount, 0);
      assert.equal(simpleSale.totalAmount, unitPrice);
      assert.equal(simpleSale.amountPaid, unitPrice);
    }

    const calcPartial = computeSaleAmounts({
      lines: [{ quantity: 1, unitPrice: 500_000 }],
      discountAmount: 50_000,
      applyTax: true,
      taxRate: 16,
      paymentMethod: 'cash',
      amountPaidInput: 150_000,
    });
    assert.equal(calcPartial.taxAmount, 0);
    assert.equal(calcPartial.totalAmount, 450_000);
    assert.equal(calcPartial.amountPaid, 150_000);
    assert.equal(calcPartial.balanceDue, 300_000);
    assert.equal(calcPartial.paymentStatus, 'partial');

    const calcUnpaid = computeSaleAmounts({
      lines: [{ quantity: 1, unitPrice: 500_000 }],
      discountAmount: 0,
      applyTax: true,
      taxRate: 16,
      paymentMethod: 'credit',
    });
    assert.equal(calcUnpaid.taxAmount, 0);
    assert.equal(calcUnpaid.paymentStatus, 'unpaid');
    assert.equal(calcUnpaid.amountPaid, 0);
    assert.equal(calcUnpaid.balanceDue, 500_000);

    const calcTooLarge = computeSaleAmounts({
      lines: [{ quantity: 1, unitPrice: MAX_FINANCIAL_AMOUNT + 1 }],
      discountAmount: 0,
      applyTax: false,
      taxRate: 0,
      paymentMethod: 'cash',
    });
    assert.equal(calcTooLarge.exceedsFinancialLimit, true);
  });

  await test('6. isLikelyNetworkFailure never treats permission-denied or validation errors as offline network drops', () => {
    assert.equal(isLikelyNetworkFailure({ code: 'permission-denied', message: 'Missing or insufficient permissions.' }), false);
    assert.equal(isLikelyNetworkFailure({ code: 'unauthenticated', message: 'User not signed in' }), false);
    assert.equal(isLikelyNetworkFailure({ code: 'invalid-argument', message: 'Bad field' }), false);
    assert.equal(isLikelyNetworkFailure({ code: 'failed-precondition', message: 'Precondition failed' }), false);
    assert.equal(isLikelyNetworkFailure(new Error('Insufficient stock for Sukari 50kg (Available: 2)')), false);
    assert.equal(isLikelyNetworkFailure(new Error('Selected product is no longer active for sale.')), false);
    assert.equal(isLikelyNetworkFailure({ code: 'unavailable', message: 'Failed to get document because the client is offline.' }), true);
    assert.equal(isLikelyNetworkFailure(new Error('network timeout')), true);
  });

  await test('7. Staff member offline sale overlay preserves business ownerId while recording createdBy as actorUid', () => {
    const scopeKey = buildUserBusinessScope('uid_staff', 'biz_1');
    const staffOp: OfflineQueuedOperation = {
      id: 'op_staff_sale',
      clientTxId: 'tx_staff_sale',
      scopeKey,
      uid: 'uid_staff',
      businessId: 'biz_1',
      module: 'sales',
      opType: 'sale_create',
      entityId: 'sale_staff_1',
      summary: 'Staff sale',
      payload: {
        saleId: 'sale_staff_1',
        invoiceNumber: 'INV-STAFF-01',
        customerName: 'Mteja',
        items: [
          {
            productId: 'prod_sugar',
            sku: 'NXR-0001',
            productName: 'Sukari 50kg',
            unit: 'bags',
            quantity: 1,
            unitPrice: 135_000,
            costPrice: 110_000,
            lineTotal: 135_000,
          },
        ],
        subtotal: 135_000,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 135_000,
        totalCost: 110_000,
        amountPaid: 135_000,
        balanceDue: 0,
        paymentMethod: 'cash',
        paymentStatus: 'paid',
        currency: 'TZS',
        saleDate: '2026-12-02',
        ownerId: 'uid_owner',
        actorUid: 'uid_staff',
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: 1_700_000_200_000,
      recordedOfflineAtIso: '2026-12-02T09:00:00.000Z',
      nextRetryAtMs: 1_700_000_200_000,
    };

    const overlaid = overlayPendingOperationsOnWorkspaceData({
      products: [makeProduct({ id: 'prod_sugar', quantity: 10 })],
      sales: [],
      expenses: [],
      customers: [],
      marketplaceOrders: [],
      shipments: [],
      queue: [staffOp],
      activeUid: 'uid_staff',
      activeBusinessId: 'biz_1',
    });

    assert.equal(overlaid.sales.length, 1);
    assert.equal(overlaid.sales[0].ownerId, 'uid_owner');
    assert.equal(overlaid.sales[0].createdBy, 'uid_staff');
    assert.equal(overlaid.products[0].quantity, 9);
  });

  await test('8. MKOPO credit sale with initial partial deposit computes exact Salio la Mkopo', () => {
    const mkopoPartial = computeSaleAmounts({
      lines: [{ quantity: 2, unitPrice: 135_000 }],
      discountAmount: 20_000,
      applyTax: false,
      taxRate: 0,
      paymentMethod: 'credit',
      amountPaidInput: 100_000,
    });
    assert.equal(mkopoPartial.totalAmount, 250_000);
    assert.equal(mkopoPartial.amountPaid, 100_000);
    assert.equal(mkopoPartial.balanceDue, 150_000);
    assert.equal(mkopoPartial.paymentStatus, 'partial');
  });

  await test('9. offlineDb switches cleanly to memory fallback when IndexedDB throws or is blocked', async () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    try {
      // Simulate synchronous IndexedDB security/private-mode exception
      (globalThis as { window?: unknown }).window = {
        setTimeout,
        clearTimeout,
        indexedDB: {
          open() {
            throw new Error('SecurityError: IndexedDB disabled in sandbox');
          },
        },
      };
      __setOfflineDbDriverForTest(null);
      assert.equal(await isTxAlreadyApplied('tx_fallback_sync_1'), false);
      await markTxApplied({
        clientTxId: 'tx_fallback_sync_1',
        uid: 'uid_owner',
        businessId: 'biz_1',
        opType: 'sale_create',
        entityId: 'sale_fallback_1',
        appliedAtMs: Date.now(),
      });
      assert.equal(await isTxAlreadyApplied('tx_fallback_sync_1'), true);

      // Simulate blocked IndexedDB open request (must resolve via onblocked fallback, never hang)
      (globalThis as { window?: unknown }).window = {
        setTimeout,
        clearTimeout,
        indexedDB: {
          open() {
            const req: Record<string, unknown> = {};
            setTimeout(() => {
              if (typeof req.onblocked === 'function') {
                (req.onblocked as () => void)();
              }
            }, 10);
            return req;
          },
        },
      };
      __setOfflineDbDriverForTest(null);
      assert.equal(await isTxAlreadyApplied('tx_fallback_blocked_1'), false);
      await markTxApplied({
        clientTxId: 'tx_fallback_blocked_1',
        uid: 'uid_owner',
        businessId: 'biz_1',
        opType: 'sale_create',
        entityId: 'sale_fallback_2',
        appliedAtMs: Date.now(),
      });
      assert.equal(await isTxAlreadyApplied('tx_fallback_blocked_1'), true);
    } finally {
      __setOfflineDbDriverForTest(null);
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });

  await test('10. Instant payment methods & credit sales maintain exact linked debt lifecycle', () => {
    for (const method of ['cash', 'mobile_money', 'bank_transfer', 'card'] as const) {
      const full = computeSaleAmounts({
        lines: [{ quantity: 3, unitPrice: 40_000 }],
        discountAmount: 0,
        applyTax: false,
        taxRate: 18,
        paymentMethod: method,
      });
      assert.equal(full.totalAmount, 120_000);
      assert.equal(full.amountPaid, 120_000);
      assert.equal(full.balanceDue, 0);
      assert.equal(full.paymentStatus, 'paid');
    }

    const creditSaleId = 'sale_credit_123';
    const linkedDebtId = getLinkedSaleDebtId(creditSaleId);
    assert.equal(linkedDebtId, 'debt_sale_sale_credit_123');

    const status = classifyDebtStatus({
      originalAmount: 500_000,
      amountPaid: 100_000,
      remainingBalance: 400_000,
      debtDate: '2026-12-01',
      dueDate: '2026-12-03',
      todayIso: '2026-12-03',
    });
    assert.equal(status, 'due_soon');

    const settled = applyDebtPaymentMath(500_000, 100_000, 400_000);
    assert.equal(settled.valid, true);
    assert.equal(settled.nextAmountPaid, 500_000);
    assert.equal(settled.nextRemainingBalance, 0);
    assert.equal(settled.isFullyPaid, true);
  });

  await test('11. Period aggregation (Today, Week, Month, Year, Transactions, Outstanding) isolates per business', () => {
    const biz1Today = makeSale({
      id: 'sale_b1_today',
      businessId: 'biz_1',
      saleDate: '2026-12-03',
      totalAmount: 200_000,
      amountPaid: 150_000,
      balanceDue: 50_000,
      paymentStatus: 'partial',
    });
    const biz1Week = makeSale({
      id: 'sale_b1_week',
      businessId: 'biz_1',
      saleDate: '2026-12-01',
      totalAmount: 300_000,
      amountPaid: 300_000,
      balanceDue: 0,
      paymentStatus: 'paid',
    });
    const biz1Year = makeSale({
      id: 'sale_b1_jan',
      businessId: 'biz_1',
      saleDate: '2026-01-15',
      totalAmount: 500_000,
      amountPaid: 500_000,
      balanceDue: 0,
      paymentStatus: 'paid',
    });
    const biz2Other = makeSale({
      id: 'sale_b2_today',
      businessId: 'biz_2',
      saleDate: '2026-12-03',
      totalAmount: 9_999_000,
      amountPaid: 0,
      balanceDue: 9_999_000,
      paymentStatus: 'unpaid',
    });

    const agg = computeSalesAggregation([biz1Today, biz1Week, biz1Year, biz2Other], {
      businessId: 'biz_1',
      timezone: 'Africa/Dar_es_Salaam',
      referenceDate: new Date('2026-12-03T10:00:00.000Z'),
    });

    assert.equal(agg.todaySalesTotal, 200_000);
    assert.equal(agg.weekSalesTotal, 500_000);
    assert.equal(agg.monthSalesTotal, 500_000);
    assert.equal(agg.yearSalesTotal, 1_000_000);
    assert.equal(agg.totalTransactionsCount, 3);
    assert.equal(agg.totalOutstandingPayments, 50_000);
  });

  await test('12. Friendly error sanitizer hides Firebase/UID/email details while keeping stock validation messages', () => {
    const rawPermErr = new Error(
      '{"error":"Missing or insufficient permissions.","authInfo":{"userId":"EtJj5pc1w6XqHPMnQ8vTN4O4Y8T2","email":"nexora.apphp@gmail.com"},"operationType":"create","path":"sales/sale_1"}',
    );
    const sanitized = getFriendlyErrorMessage(rawPermErr, {
      allowCleanValidationMessage: true,
      language: 'en',
      operation: 'write',
    });
    assert.equal(containsSensitiveOrTechnicalDetails(sanitized), false);
    assert.ok(!sanitized.includes('nexora.apphp@gmail.com'));
    assert.ok(!sanitized.includes('EtJj5pc1'));

    const stockErr = new Error('Insufficient stock for Sukari 50kg. Available: 2 bags');
    const cleanStockMsg = getFriendlyErrorMessage(stockErr, {
      allowCleanValidationMessage: true,
      language: 'en',
      operation: 'write',
    });
    assert.equal(cleanStockMsg, 'Insufficient stock for Sukari 50kg. Available: 2 bags');
  });

  console.log(`\nALL SALES SAVE FLOW TESTS PASSED (${passed}/${passed})`);
}

runSalesSaveFlowTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
