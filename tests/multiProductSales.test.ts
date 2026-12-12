import assert from 'node:assert/strict';
import {
  computeSaleAmounts,
  safeAddMoney,
  safeMultiplyMoney,
  safeSubtractMoney,
} from '../shared/inventoryHelpers.js';
import {
  buildUserBusinessScope,
  overlayPendingOperationsOnWorkspaceData,
  reconcileSaleStockOnServer,
  type OfflineQueuedOperation,
  type OfflineSalePayload,
} from '../shared/offlineSyncEngine.js';
import { computeSalesAggregation, mergeSalesRecords } from '../shared/salesAggregation.js';
import { applyDebtPaymentMath, getLinkedSaleDebtId } from '../shared/debtEngine.js';
import type { Product, Sale, SaleLineItem } from '../src/types/domain.js';

function makeProduct(index: number, stock = 100, sellingPrice?: number): Product {
  const price = sellingPrice ?? (index + 1) * 1_500;
  return {
    id: `prod_${index + 1}`,
    businessId: 'biz_multi',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    sku: `SKU-${String(index + 1).padStart(3, '0')}`,
    name: `Product ${index + 1}`,
    category: index % 2 === 0 ? 'Groceries' : 'Electronics',
    unit: index % 3 === 0 ? 'kg' : 'pcs',
    costPrice: Math.round(price * 0.7),
    sellingPrice: price,
    quantity: stock,
    minStockLevel: 5,
    status: 'active',
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-01T08:00:00.000Z',
  };
}

function buildLineItems(products: Product[], qtyFn: (idx: number) => number): SaleLineItem[] {
  return products.map((p, idx) => {
    const qty = qtyFn(idx);
    return {
      productId: p.id,
      sku: p.sku,
      productName: p.name,
      unit: p.unit,
      quantity: qty,
      unitPrice: p.sellingPrice,
      costPrice: p.costPrice,
      lineTotal: safeMultiplyMoney(qty, p.sellingPrice),
    };
  });
}

async function runTests() {
  const counts = [1, 2, 5, 10, 50];
  let passed = 0;

  for (const count of counts) {
    const products = Array.from({ length: count }, (_, i) => makeProduct(i, 50));
    const lineItems = buildLineItems(products, (i) => (i % 4 === 0 ? 1.5 : (i % 3) + 1));

    const expectedSubtotal = lineItems.reduce((sum, li) => safeAddMoney(sum, li.lineTotal), 0);
    const expectedUnits = lineItems.reduce((sum, li) => safeAddMoney(sum, li.quantity), 0);
    const discount = count >= 5 ? 5_000 : 0;
    const expectedTotal = safeSubtractMoney(expectedSubtotal, discount);

    // 1. Verify exact math (zero automatic tax, even if legacy taxRate passed)
    const calc = computeSaleAmounts({
      lines: lineItems,
      discountAmount: discount,
      taxRate: 16,
      applyTax: true,
      paymentMethod: count === 10 ? 'credit' : count === 5 ? 'cash' : 'mobile_money',
      amountPaidInput: count === 10 ? 0 : count === 5 ? 10_000 : '',
    });

    assert.equal(calc.distinctItems, count, `${count} products: distinctItems mismatch`);
    assert.equal(calc.totalUnits, expectedUnits, `${count} products: totalUnits mismatch`);
    assert.equal(calc.subtotal, expectedSubtotal, `${count} products: subtotal mismatch`);
    assert.equal(calc.taxAmount, 0, `${count} products: automatic tax must be 0`);
    assert.equal(calc.totalAmount, expectedTotal, `${count} products: totalAmount mismatch`);

    if (count === 10) {
      assert.equal(calc.paymentStatus, 'unpaid');
      assert.equal(calc.amountPaid, 0);
      assert.equal(calc.balanceDue, expectedTotal);

      // Verify subsequent credit payment updates remaining debt accurately
      const debtMath = applyDebtPaymentMath(expectedTotal, 0, 25_000);
      assert.equal(debtMath.valid, true);
      assert.equal(debtMath.nextAmountPaid, 25_000);
      assert.equal(debtMath.nextRemainingBalance, safeSubtractMoney(expectedTotal, 25_000));
      assert.equal(debtMath.isFullyPaid, false);
    } else if (count === 5) {
      assert.equal(calc.paymentStatus, 'partial');
      assert.equal(calc.amountPaid, 10_000);
      assert.equal(calc.balanceDue, safeSubtractMoney(expectedTotal, 10_000));
    } else {
      assert.equal(calc.paymentStatus, 'paid');
      assert.equal(calc.amountPaid, expectedTotal);
      assert.equal(calc.balanceDue, 0);
    }

    // 2. Verify stock deduction on every product in the cart via reconcileSaleStockOnServer
    for (let i = 0; i < products.length; i += 1) {
      const p = products[i];
      const rec = reconcileSaleStockOnServer({
        baseQty: p.quantity,
        serverQty: p.quantity,
        soldQty: lineItems[i].quantity,
      });
      assert.equal(rec.ok, true, `${p.id}: stock reconciliation failed`);
      assert.equal(
        rec.nextQty,
        safeSubtractMoney(p.quantity, lineItems[i].quantity),
        `${p.id}: wrong remaining stock`,
      );
    }

    // 3. Verify pending offline overlay keeps ALL items intact, deducts every stock balance once, and never duplicates sale
    const saleId = `sale_multi_${count}`;
    const payload: OfflineSalePayload = {
      saleId,
      invoiceNumber: `INV-TEST-${count}`,
      customerName: count === 10 ? 'Credit Customer' : 'Walk-in Customer',
      lineItems,
      subtotal: calc.subtotal,
      taxAmount: 0,
      discountAmount: calc.discountAmount,
      totalAmount: calc.totalAmount,
      totalCost: lineItems.reduce((s, li) => safeAddMoney(s, safeMultiplyMoney(li.quantity, li.costPrice)), 0),
      amountPaid: calc.amountPaid,
      balanceDue: calc.balanceDue,
      paymentMethod: count === 10 ? 'credit' : 'cash',
      paymentStatus: calc.paymentStatus,
      currency: 'TZS',
      saleDate: '2026-12-12',
      dueDate: count === 10 ? '2026-12-30' : undefined,
      actorUid: 'uid_owner',
    };

    const queuedOp: OfflineQueuedOperation = {
      id: `op_${saleId}`,
      clientTxId: `tx_${saleId}`,
      scopeKey: buildUserBusinessScope('uid_owner', 'biz_multi'),
      uid: 'uid_owner',
      businessId: 'biz_multi',
      module: 'sales',
      opType: 'sale_create',
      entityId: saleId,
      summary: `Multi-product sale (${count} items)`,
      payload: {
        ...payload,
        items: lineItems,
        ownerId: 'uid_owner',
      } as unknown as Record<string, unknown>,
      status: 'pending',
      attemptCount: 0,
      createdAtMs: 1_700_000_000_000,
      recordedOfflineAtIso: '2026-12-12T08:00:00.000Z',
      nextRetryAtMs: 1_700_000_000_000,
    };

    const overlaid = overlayPendingOperationsOnWorkspaceData({
      products,
      sales: [],
      expenses: [],
      customers: [],
      marketplaceOrders: [],
      shipments: [],
      debts: [],
      debtPayments: [],
      queue: [queuedOp, queuedOp], // duplicate queued copy should NOT double-deduct or duplicate sale
      activeUid: 'uid_owner',
      activeBusinessId: 'biz_multi',
    });

    assert.equal(overlaid.sales.length, 1, `${count} products: duplicate sale prevented`);
    assert.equal(overlaid.sales[0].items.length, count, `${count} products: all receipt items saved`);
    if (count === 10) {
      assert.equal(overlaid.debts.length, 1, 'credit sale creates linked debt');
      assert.equal(overlaid.debts[0].id, getLinkedSaleDebtId(saleId));
      assert.equal(overlaid.debts[0].remainingBalance, expectedTotal);
    }
    for (let i = 0; i < count; i += 1) {
      assert.equal(
        overlaid.sales[0].items[i].quantity,
        lineItems[i].quantity,
        `${count} products: line item qty preserved`,
      );
      assert.equal(
        overlaid.sales[0].items[i].lineTotal,
        lineItems[i].lineTotal,
        `${count} products: line item total preserved`,
      );
      const updatedProd = overlaid.products.find((p) => p.id === products[i].id)!;
      assert.equal(
        updatedProd.quantity,
        safeSubtractMoney(products[i].quantity, lineItems[i].quantity),
        `${count} products: inventory deducted once accurately`,
      );
    }

    // 4. Verify dual-source merge deduplicates identical transactions cleanly
    const saleDoc: Sale = overlaid.sales[0];
    const merged = mergeSalesRecords([saleDoc], [saleDoc]);
    assert.equal(merged.length, 1, `${count} products: mergeSalesRecords deduplicated`);

    // 5. Verify daily/weekly/monthly aggregation matches exact transaction total
    const agg = computeSalesAggregation(merged, {
      businessId: 'biz_multi',
      timezone: 'Africa/Dar_es_Salaam',
      referenceDate: new Date('2026-12-12T10:00:00.000Z'),
    });
    assert.equal(agg.todaySalesTotal, expectedTotal);
    assert.equal(agg.weekSalesTotal, expectedTotal);
    assert.equal(agg.monthSalesTotal, expectedTotal);
    assert.equal(agg.totalTransactionsCount, 1);

    console.log(`PASS: multi-product transaction with ${count} products (${expectedUnits} units, total ${expectedTotal})`);
    passed += 1;
  }

  // 6. Overselling prevention test
  const oversell = reconcileSaleStockOnServer({
    baseQty: 2,
    serverQty: 2,
    soldQty: 4,
  });
  assert.equal(oversell.ok, false, 'oversell must be rejected');
  console.log('PASS: oversell rejected inside multi-product transaction');
  passed += 1;

  console.log(`ALL MULTI-PRODUCT SALES TESTS PASSED (${passed}/${counts.length + 1})`);
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
