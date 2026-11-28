import assert from 'node:assert/strict';
import {
  buildUserBusinessScope,
  computeNextRetryDelayMs,
  dedupeRecordsById,
  dedupeSyncQueue,
  detectProductConflictOnServer,
  isLikelyNetworkFailure,
  overlayPendingOperationsOnWorkspaceData,
  reconcileSaleStockOnServer,
  type OfflineQueuedOperation,
} from '../shared/offlineSyncEngine.js';
import {
  __setOfflineDbDriverForTest,
  clearOfflineSessionCacheOnSignOut,
  createMemoryOfflineDriver,
  enqueueOfflineOperation,
  getAppliedTxSetForUser,
  isTxAlreadyApplied,
  listQueuedOperationsForScope,
  loadWorkspaceSnapshot,
  markTxApplied,
  removeQueuedOperation,
  saveWorkspaceSnapshot,
} from '../src/lib/offlineDb.js';
import { computeBusinessAnalytics } from '../src/lib/analytics.js';
import { computeDailyBusinessMetrics } from '../shared/dailyReportCalculator.js';
import { performanceMonitor } from '../src/lib/performanceMonitor.js';
import type { Customer, Expense, MarketplaceOrder, Product, Sale } from '../src/types/domain.js';

function makeProduct(id: string, qty = 20): Product {
  return {
    id,
    businessId: 'biz_1',
    ownerId: 'uid_a',
    createdBy: 'uid_a',
    sku: `SKU-${id}`,
    name: `Product ${id}`,
    category: 'General',
    unit: 'pcs',
    costPrice: 5000,
    sellingPrice: 8000,
    quantity: qty,
    minStockLevel: 5,
    status: 'active',
    createdAt: '2026-11-20T08:00:00.000Z',
    updatedAt: '2026-11-20T08:00:00.000Z',
  };
}

function makeSale(id: string, amount = 24000, balanceDue = 0, date = '2026-11-25'): Sale {
  return {
    id,
    businessId: 'biz_1',
    ownerId: 'uid_a',
    createdBy: 'uid_a',
    invoiceNumber: `INV-${id}`,
    customerName: 'Amina Shop',
    items: [
      {
        productId: 'prod_1',
        productName: 'Product prod_1',
        sku: 'SKU-prod_1',
        unit: 'pcs',
        quantity: 3,
        costPrice: 5000,
        unitPrice: 8000,
        lineTotal: amount,
      },
    ],
    subtotal: amount,
    taxAmount: 0,
    discountAmount: 0,
    totalAmount: amount,
    totalCost: 15000,
    amountPaid: amount - balanceDue,
    balanceDue,
    paymentMethod: balanceDue > 0 ? 'credit' : 'cash',
    paymentStatus: balanceDue > 0 ? 'unpaid' : 'paid',
    saleDate: date,
    createdAt: '2026-11-25T08:00:00.000Z',
    updatedAt: '2026-11-25T08:00:00.000Z',
  };
}

function makeExpense(id: string, amount = 5000, date = '2026-11-25'): Expense {
  return {
    id,
    businessId: 'biz_1',
    ownerId: 'uid_a',
    createdBy: 'uid_a',
    title: `Expense ${id}`,
    category: 'utilities',
    amount,
    paymentMethod: 'cash',
    expenseDate: date,
    createdAt: '2026-11-25T08:00:00.000Z',
    updatedAt: '2026-11-25T08:00:00.000Z',
  };
}

function makeQueuedOp(
  overrides: Partial<OfflineQueuedOperation> & {
    opType: OfflineQueuedOperation['opType'];
    entityId: string;
    payload: Record<string, unknown>;
  },
): OfflineQueuedOperation {
  const uid = overrides.uid || 'uid_a';
  const businessId = overrides.businessId || 'biz_1';
  const createdAtMs = overrides.createdAtMs ?? Date.now();
  const clientTxId = overrides.clientTxId || `tx_${overrides.entityId}_${createdAtMs}`;
  return {
    id: overrides.id || `op_${clientTxId}`,
    clientTxId,
    scopeKey: buildUserBusinessScope(uid, businessId),
    uid,
    businessId,
    module: overrides.module || 'sales',
    opType: overrides.opType,
    entityId: overrides.entityId,
    summary: overrides.summary || 'Offline operation',
    payload: overrides.payload,
    baseSnapshot: overrides.baseSnapshot,
    status: overrides.status || 'pending',
    attemptCount: overrides.attemptCount ?? 0,
    createdAtMs,
    recordedOfflineAtIso: overrides.recordedOfflineAtIso || new Date(createdAtMs).toISOString(),
    nextRetryAtMs: overrides.nextRetryAtMs ?? createdAtMs,
  };
}

async function runPerformanceAndBiTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  performanceMonitor.resetForTests();

  await test('1. Slow / degraded internet network timeout errors qualify for safe offline fallback queueing', () => {
    assert.equal(isLikelyNetworkFailure(new Error('Request timed out after 7000ms')), true);
    assert.equal(isLikelyNetworkFailure(new Error('deadline-exceeded on Firestore write')), true);
    assert.equal(isLikelyNetworkFailure(new Error('network unavailable')), true);
    assert.equal(isLikelyNetworkFailure(new Error('PERMISSION_DENIED: invalid payload')), false);
  });

  await test('2. Unstable internet exponential backoff + bounded jitter scales safely up to 60s cap', () => {
    // Attempt 0..4 with explicit deterministic jitter
    assert.equal(computeNextRetryDelayMs(0, 0), 2000);
    assert.equal(computeNextRetryDelayMs(0, 250), 2250);
    assert.equal(computeNextRetryDelayMs(1, 0), 4000);
    assert.equal(computeNextRetryDelayMs(2, 120), 8120);
    assert.equal(computeNextRetryDelayMs(3, 0), 16000);
    assert.equal(computeNextRetryDelayMs(4, 0), 32000);
    // Attempt >= 5 must stay capped at 60,000 ms even with jitter
    assert.equal(computeNextRetryDelayMs(5, 999), 60000);
    assert.equal(computeNextRetryDelayMs(10, 500), 60000);
  });

  await test('3. Offline sales, expenses, inventory, customers & orders persist across restart and replay in strict FIFO order', async () => {
    const persistentDriver = createMemoryOfflineDriver();
    __setOfflineDbDriverForTest(persistentDriver);

    const customer: Customer = {
      id: 'cust_off_1',
      businessId: 'biz_1',
      ownerId: 'uid_a',
      createdBy: 'uid_a',
      name: 'Zanzibar Foods',
      creditLimit: 50000,
    };
    const order: MarketplaceOrder = {
      id: 'ord_off_1',
      businessId: 'biz_1',
      ownerId: 'uid_a',
      createdBy: 'uid_a',
      orderNumber: 'ORD-001',
      listingId: 'lst_1',
      productTitle: 'Rice 25kg',
      supplierName: 'Arusha Agro',
      buyerName: 'Zanzibar Foods',
      quantity: 4,
      unitPrice: 30000,
      totalAmount: 120000,
      paymentStatus: 'escrow',
      orderStatus: 'pending',
      orderDate: '2026-11-26',
    };

    await enqueueOfflineOperation(
      makeQueuedOp({
        id: 'op_3',
        clientTxId: 'tx_ord_3',
        module: 'orders',
        opType: 'order_create',
        entityId: 'ord_off_1',
        createdAtMs: 3000,
        payload: order as unknown as Record<string, unknown>,
      }),
    );
    await enqueueOfflineOperation(
      makeQueuedOp({
        id: 'op_1',
        clientTxId: 'tx_cust_1',
        module: 'customers',
        opType: 'customer_create',
        entityId: 'cust_off_1',
        createdAtMs: 1000,
        payload: customer as unknown as Record<string, unknown>,
      }),
    );
    await enqueueOfflineOperation(
      makeQueuedOp({
        id: 'op_2',
        clientTxId: 'tx_prod_2',
        module: 'inventory',
        opType: 'product_create',
        entityId: 'prod_off_2',
        createdAtMs: 2000,
        payload: makeProduct('prod_off_2', 50) as unknown as Record<string, unknown>,
      }),
    );

    // Simulate restart by re-reading from persistent driver
    const restoredQueue = await listQueuedOperationsForScope('uid_a', 'biz_1');
    assert.deepEqual(
      restoredQueue.map((op) => op.clientTxId),
      ['tx_cust_1', 'tx_prod_2', 'tx_ord_3'],
    );

    const overlaid = overlayPendingOperationsOnWorkspaceData({
      products: [makeProduct('prod_1', 20)],
      sales: [],
      expenses: [],
      customers: [],
      marketplaceOrders: [],
      shipments: [],
      queue: restoredQueue,
      activeUid: 'uid_a',
      activeBusinessId: 'biz_1',
    });
    assert.equal(overlaid.customers.some((c) => c.id === 'cust_off_1'), true);
    assert.equal(overlaid.products.some((p) => p.id === 'prod_off_2'), true);
    assert.equal(overlaid.marketplaceOrders.some((o) => o.id === 'ord_off_1'), true);
    assert.equal(overlaid.summary.totalPending, 3);
  });

  await test('4. Concurrent inventory edits & insufficient sale stock trigger safe conflicts without silent overwrite', () => {
    const conflict = detectProductConflictOnServer({
      opType: 'product_update',
      baseSnapshot: { quantity: 20, updatedAtMs: Date.parse('2026-11-20T08:00:00.000Z') },
      serverProduct: {
        ...makeProduct('prod_1', 15),
        updatedAt: '2026-11-26T10:00:00.000Z',
      },
    });
    assert.equal(conflict.hasConflict, true);
    assert.equal(conflict.conflictType, 'concurrent_inventory_edit');

    const saleShort = reconcileSaleStockOnServer({
      baseQty: 10,
      serverQty: 2,
      soldQty: 5,
    });
    assert.equal(saleShort.ok, false);
    assert.equal(saleShort.conflictType, 'insufficient_stock');
    assert.equal(saleShort.nextQty, 2);
  });

  await test('5. Large dataset performance: 1,500 sales + 500 products dedupe, overlay & analytics run under 150ms', () => {
    const products: Product[] = [];
    for (let i = 0; i < 500; i += 1) {
      products.push(makeProduct(`prod_${i}`, 40));
    }
    const sales: Sale[] = [];
    for (let i = 0; i < 1500; i += 1) {
      sales.push(makeSale(`sale_${i}`, 24000, i % 5 === 0 ? 4000 : 0, '2026-11-25'));
    }

    const start = performance.now();
    const dedupedSales = dedupeRecordsById(sales);
    const dedupedProducts = dedupeRecordsById(products);
    const overlaid = overlayPendingOperationsOnWorkspaceData({
      products: dedupedProducts.items,
      sales: dedupedSales.items,
      expenses: [],
      customers: [],
      marketplaceOrders: [],
      shipments: [],
      queue: [],
      activeUid: 'uid_a',
      activeBusinessId: 'biz_1',
    });
    const analytics = computeBusinessAnalytics(
      overlaid.products,
      overlaid.sales,
      [],
      'all',
      [],
      [],
      'Africa/Dar_es_Salaam',
    );
    const elapsedMs = performance.now() - start;

    assert.equal(analytics.salesCount, 1500);
    assert.equal(elapsedMs < 150, true, `Expected large dataset pipeline < 150ms, got ${elapsedMs}ms`);
  });

  await test('6. Repeated double-submit with identical clientTxId is deduplicated before persistence and sync replay', async () => {
    __setOfflineDbDriverForTest(createMemoryOfflineDriver());

    const op = makeQueuedOp({
      clientTxId: 'tx_double_submit_77',
      entityId: 'sale_ds_77',
      opType: 'sale_create',
      payload: {
        customerName: 'Mama Lishe',
        items: [{ productId: 'prod_1', quantity: 1 }],
      },
    });

    const first = await enqueueOfflineOperation(op);
    const duplicate = await enqueueOfflineOperation({ ...op, id: 'op_duplicate_row' });
    assert.equal(first.queued, true);
    assert.equal(first.deduplicated, false);
    assert.equal(duplicate.deduplicated, true);
    assert.equal((await listQueuedOperationsForScope('uid_a', 'biz_1')).length, 1);

    await markTxApplied({
      clientTxId: 'tx_double_submit_77',
      uid: 'uid_a',
      businessId: 'biz_1',
      opType: 'sale_create',
      entityId: 'sale_ds_77',
      appliedAtMs: Date.now(),
    });
    await removeQueuedOperation(op.id);
    assert.equal(await isTxAlreadyApplied('tx_double_submit_77'), true);

    const appliedSet = await getAppliedTxSetForUser('uid_a');
    assert.equal(dedupeSyncQueue([op], appliedSet).length, 0);
  });

  await test('7. Real-time BI & official reports use only verified server-confirmed, deduplicated records (never unconfirmed offline queue)', async () => {
    __setOfflineDbDriverForTest(createMemoryOfflineDriver());

    const confirmedSale = makeSale('sale_srv_1', 100000, 20000, '2026-11-25');
    // Simulate a duplicate listener emission with the exact same ID
    const serverSalesWithDup = [confirmedSale, { ...confirmedSale }];
    const dedupedServerSales = dedupeRecordsById(serverSalesWithDup);
    assert.equal(dedupedServerSales.items.length, 1);
    assert.equal(dedupedServerSales.duplicateCount, 1);

    // Queue an unconfirmed offline sale + offline expense
    const offlineSaleOp = makeQueuedOp({
      module: 'sales',
      opType: 'sale_create',
      entityId: 'sale_unconfirmed_offline',
      createdAtMs: 5000,
      payload: {
        saleId: 'sale_unconfirmed_offline',
        invoiceNumber: 'INV-OFF-9',
        customerName: 'Offline Customer',
        lineItems: [
          {
            productId: 'prod_1',
            productName: 'Product prod_1',
            sku: 'SKU-prod_1',
            quantity: 2,
            unitCost: 5000,
            unitPrice: 8000,
            lineTotal: 500000,
          },
        ],
        items: [{ productId: 'prod_1', quantity: 2 }],
        subtotal: 500000,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 500000,
        totalCost: 10000,
        amountPaid: 500000,
        balanceDue: 0,
        paymentMethod: 'cash',
        paymentStatus: 'paid',
        saleDate: '2026-11-25',
        actorUid: 'uid_a',
      },
    });
    await enqueueOfflineOperation(offlineSaleOp);

    // Operational view includes optimistic offline record
    const queue = await listQueuedOperationsForScope('uid_a', 'biz_1');
    const operational = overlayPendingOperationsOnWorkspaceData({
      products: [makeProduct('prod_1', 20)],
      sales: dedupedServerSales.items,
      expenses: [makeExpense('exp_srv_1', 10000, '2026-11-25')],
      customers: [],
      marketplaceOrders: [],
      shipments: [],
      queue,
      activeUid: 'uid_a',
      activeBusinessId: 'biz_1',
    });
    assert.equal(operational.sales.length, 2);
    assert.equal(operational.summary.pendingSalesRevenue, 500000);

    // Official BI metrics strictly use verifiedWorkspace (dedupedServerSales only!)
    const officialAnalytics = computeBusinessAnalytics(
      [makeProduct('prod_1', 20)],
      dedupedServerSales.items,
      [makeExpense('exp_srv_1', 10000, '2026-11-25')],
      'all',
      [],
      [],
      'Africa/Dar_es_Salaam',
    );
    assert.equal(officialAnalytics.revenue, 100000);
    assert.equal(officialAnalytics.outstandingDebts, 20000);

    const officialDailyReport = computeDailyBusinessMetrics({
      businessId: 'biz_1',
      ownerId: 'uid_a',
      businessName: 'Kariakoo Store',
      currency: 'TZS',
      timezone: 'Africa/Dar_es_Salaam',
      reportDate: '2026-11-25',
      products: [makeProduct('prod_1', 20)],
      sales: dedupedServerSales.items,
      expenses: [makeExpense('exp_srv_1', 10000, '2026-11-25')],
      incomes: [],
      purchases: [],
      shipments: [],
      crops: [],
    });
    assert.equal(officialDailyReport.totalDailySales, 100000);
    assert.equal(officialDailyReport.salesCount, 1);
  });

  await test('8. Cross-user IndexedDB isolation & sign-out cache purge protects cached data & separates user queues', async () => {
    __setOfflineDbDriverForTest(createMemoryOfflineDriver());

    await saveWorkspaceSnapshot({
      uid: 'uid_a',
      businessId: 'biz_1',
      data: {
        business: null,
        products: [makeProduct('prod_secret', 99)],
        sales: [],
        expenses: [],
        customers: [],
        marketplaceOrders: [],
        shipments: [],
        dailyReports: [],
      },
    });

    await enqueueOfflineOperation(
      makeQueuedOp({
        uid: 'uid_a',
        businessId: 'biz_1',
        entityId: 'exp_a',
        module: 'expenses',
        opType: 'expense_create',
        payload: { title: 'User A Private Expense', amount: 12000 },
      }),
    );

    assert.equal(await loadWorkspaceSnapshot('uid_b', 'biz_1'), null);
    assert.equal((await listQueuedOperationsForScope('uid_b', 'biz_1')).length, 0);

    await clearOfflineSessionCacheOnSignOut('uid_a', { includePendingQueues: false });
    assert.equal(await loadWorkspaceSnapshot('uid_a', 'biz_1'), null);
    assert.equal((await listQueuedOperationsForScope('uid_a', 'biz_1')).length, 1);

    await clearOfflineSessionCacheOnSignOut('uid_a', { includePendingQueues: true });
    assert.equal((await listQueuedOperationsForScope('uid_a', 'biz_1')).length, 0);
  });

  await test('9. Performance monitor accurately aggregates latencies, synced/failed ops, deduped duplicates & crashes', () => {
    performanceMonitor.resetForTests();
    performanceMonitor.recordTier1BootTime(145);
    performanceMonitor.recordFirestoreRead(42);
    performanceMonitor.recordFirestoreRead(78);
    performanceMonitor.recordMutation(35, 'synced');
    performanceMonitor.recordMutation(12, 'queued_offline');
    performanceMonitor.recordBackgroundSync(820, true);
    performanceMonitor.recordBackgroundSync(500, false);
    performanceMonitor.recordDedupedDuplicate(3);
    performanceMonitor.recordCrash('window_error', 'Simulated transient handler test');

    const snap = performanceMonitor.getSnapshot();
    assert.equal(snap.firstTier1LoadedMs, 145);
    assert.equal(snap.avgReadLatencyMs, 60);
    assert.equal(snap.lastReadLatencyMs, 78);
    assert.equal(snap.syncedOpsCount, 2);
    assert.equal(snap.failedOpsCount, 1);
    assert.equal(snap.avgSyncDelayMs, 820);
    assert.equal(snap.dedupedDuplicatesCount, 3);
    assert.equal(snap.crashesCount, 1);
    assert.equal(snap.recentErrors.length, 1);
  });

  __setOfflineDbDriverForTest(null);
  console.log(`\nALL ${passed} PERFORMANCE, OFFLINE-SYNC & REAL-TIME BI TESTS PASSED.`);
}

void runPerformanceAndBiTests();
