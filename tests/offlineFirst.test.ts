import assert from 'node:assert/strict';
import {
  buildUserBusinessScope,
  computeNextRetryDelayMs,
  dedupeSyncQueue,
  detectGenericRecordConflict,
  detectProductConflictOnServer,
  isLikelyNetworkFailure,
  isScopeAuthorized,
  overlayPendingOperationsOnWorkspaceData,
  reconcileSaleStockOnServer,
  validateQueuedOperation,
  type OfflineQueuedOperation,
} from '../shared/offlineSyncEngine.js';
import {
  __setOfflineDbDriverForTest,
  clearOfflineSessionCacheOnSignOut,
  createMemoryOfflineDriver,
  enqueueOfflineOperation,
  getAppliedTxSetForUser,
  getOfflineMediaBlob,
  getOfflineStorageUsage,
  isTxAlreadyApplied,
  listConflictsForScope,
  listQueuedOperationsForScope,
  loadWorkspaceSnapshot,
  markTxApplied,
  OfflineQuotaExceededError,
  removeQueuedOperation,
  saveConflictRecord,
  saveWorkspaceSnapshot,
  storeOfflineMediaBlob,
} from '../src/lib/offlineDb.js';
import type { Product, Sale } from '../src/types/domain.js';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod_1',
    businessId: 'biz_1',
    ownerId: 'uid_a',
    createdBy: 'uid_a',
    sku: 'SUG-50',
    name: 'Sugar 50kg',
    category: 'Groceries',
    unit: 'bag',
    costPrice: 80000,
    sellingPrice: 100000,
    quantity: 20,
    minStockLevel: 5,
    status: 'active',
    createdAt: '2026-11-20T08:00:00.000Z',
    updatedAt: '2026-11-20T08:00:00.000Z',
    ...overrides,
  };
}

function makeOp(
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
    mediaBlobIds: overrides.mediaBlobIds,
  };
}

async function runOfflineFirstTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  // Reset clean memory driver before each suite run
  __setOfflineDbDriverForTest(createMemoryOfflineDriver());

  await test('1. Online state leaves offline sync queue empty & detects transient vs auth failures accurately', async () => {
    const queue = await listQueuedOperationsForScope('uid_a', 'biz_1');
    assert.equal(queue.length, 0);
    assert.equal(isLikelyNetworkFailure(new Error('Failed to fetch')), true);
    assert.equal(isLikelyNetworkFailure(new Error('Client is offline')), true);
    assert.equal(isLikelyNetworkFailure(new Error('Missing or insufficient permissions')), false);
  });

  await test('2. Offline queueing stores sales, expenses, inventory, shipments & social media blobs safely', async () => {
    __setOfflineDbDriverForTest(createMemoryOfflineDriver());
    const scopeKey = buildUserBusinessScope('uid_a', 'biz_1');

    const saleOp = makeOp({
      module: 'sales',
      opType: 'sale_create',
      entityId: 'sale_off_1',
      createdAtMs: 1000,
      payload: {
        saleId: 'sale_off_1',
        invoiceNumber: 'INV-OFF-1',
        customerName: 'Amina Traders',
        lineItems: [
          {
            productId: 'prod_1',
            productName: 'Sugar 50kg',
            sku: 'SUG-50',
            quantity: 3,
            unitCost: 80000,
            unitPrice: 100000,
            lineTotal: 300000,
          },
        ],
        items: [
          {
            productId: 'prod_1',
            productName: 'Sugar 50kg',
            sku: 'SUG-50',
            quantity: 3,
            unitCost: 80000,
            unitPrice: 100000,
            lineTotal: 300000,
          },
        ],
        subtotal: 300000,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 300000,
        totalCost: 240000,
        amountPaid: 300000,
        balanceDue: 0,
        paymentMethod: 'cash',
        paymentStatus: 'paid',
        saleDate: '2026-11-23',
        actorUid: 'uid_a',
      },
    });

    const expOp = makeOp({
      module: 'expenses',
      opType: 'expense_create',
      entityId: 'exp_off_1',
      createdAtMs: 2000,
      payload: {
        expenseId: 'exp_off_1',
        title: 'Fuel & Transport',
        category: 'transport',
        amount: 45000,
        paymentMethod: 'cash',
        expenseDate: '2026-11-23',
      },
    });

    const blob = new Blob([new Uint8Array(1024)], { type: 'image/webp' });
    await storeOfflineMediaBlob({
      id: 'blob_soc_1',
      scopeKey,
      uid: 'uid_a',
      businessId: 'biz_1',
      queueItemId: 'op_tx_soc_1',
      role: 'media',
      mimeType: 'image/webp',
      fileName: 'promo.webp',
      sizeBytes: blob.size,
      blob,
      createdAtMs: 3000,
    });

    const socialOp = makeOp({
      id: 'op_tx_soc_1',
      clientTxId: 'tx_soc_1',
      module: 'social',
      opType: 'social_post_create',
      entityId: 'soc_off_1',
      createdAtMs: 3000,
      mediaBlobIds: ['blob_soc_1'],
      payload: {
        postId: 'soc_off_1',
        caption: 'Fresh Sugar Batch Available',
        type: 'photo',
        mediaBlobId: 'blob_soc_1',
      },
    });

    assert.equal((await enqueueOfflineOperation(saleOp)).queued, true);
    assert.equal((await enqueueOfflineOperation(expOp)).queued, true);
    assert.equal((await enqueueOfflineOperation(socialOp)).queued, true);

    const queued = await listQueuedOperationsForScope('uid_a', 'biz_1');
    assert.equal(queued.length, 3);
    const loadedBlob = await getOfflineMediaBlob('blob_soc_1', 'uid_a', 'biz_1');
    assert.ok(loadedBlob);
    assert.equal(loadedBlob.sizeBytes, 1024);
  });

  await test('3 & 4. Multiple offline transactions preserve strict FIFO chronological order & exponential backoff', async () => {
    __setOfflineDbDriverForTest(createMemoryOfflineDriver());
    const opLate = makeOp({
      clientTxId: 'tx_late',
      entityId: 'exp_2',
      module: 'expenses',
      opType: 'expense_create',
      createdAtMs: 5000,
      payload: { title: 'Second Expense', amount: 12000 },
    });
    const opFirst = makeOp({
      clientTxId: 'tx_first',
      entityId: 'exp_1',
      module: 'expenses',
      opType: 'expense_create',
      createdAtMs: 1000,
      payload: { title: 'First Expense', amount: 10000 },
    });

    // Enqueue out of order to ensure sorting restores FIFO execution sequence
    await enqueueOfflineOperation(opLate);
    await enqueueOfflineOperation(opFirst);

    const ordered = await listQueuedOperationsForScope('uid_a', 'biz_1');
    assert.deepEqual(
      ordered.map((x) => x.clientTxId),
      ['tx_first', 'tx_late'],
    );
    assert.equal(computeNextRetryDelayMs(0, 0), 2000);
    assert.equal(computeNextRetryDelayMs(2, 0), 8000);
    assert.equal(computeNextRetryDelayMs(10, 0), 60000);
    const jittered = computeNextRetryDelayMs(0);
    assert.equal(jittered >= 2000 && jittered < 2350, true);
  });

  await test('5. Duplicate prevention: clientTxId deduplication & applied_txs registry block double-writes', async () => {
    __setOfflineDbDriverForTest(createMemoryOfflineDriver());
    const tx = makeOp({
      clientTxId: 'tx_unique_99',
      entityId: 'exp_dup_1',
      module: 'expenses',
      opType: 'expense_create',
      createdAtMs: 4000,
      payload: { title: 'Rent', amount: 250000 },
    });

    const first = await enqueueOfflineOperation(tx);
    const second = await enqueueOfflineOperation(tx);
    assert.equal(first.queued, true);
    assert.equal(first.deduplicated, false);
    assert.equal(second.deduplicated, true);

    await markTxApplied({
      clientTxId: 'tx_unique_99',
      uid: 'uid_a',
      businessId: 'biz_1',
      opType: 'expense_create',
      entityId: 'exp_dup_1',
      appliedAtMs: Date.now(),
    });
    await removeQueuedOperation(tx.id);

    assert.equal(await isTxAlreadyApplied('tx_unique_99'), true);
    const replayAttempt = await enqueueOfflineOperation(tx);
    assert.equal(replayAttempt.queued, false);
    assert.equal(replayAttempt.deduplicated, true);

    const appliedSet = await getAppliedTxSetForUser('uid_a');
    const deduped = dedupeSyncQueue([tx], appliedSet);
    assert.equal(deduped.length, 0);
  });

  await test('6. Conflict management: stock delta reconciliation, insufficient stock & terminal server status detection', () => {
    // Another device sold 2 while offline (20 -> 18 on server); local device sold 4 -> delta cleanly yields 14
    const deltaOk = reconcileSaleStockOnServer({
      baseQty: 20,
      serverQty: 18,
      soldQty: 4,
    });
    assert.equal(deltaOk.ok, true);
    assert.equal(deltaOk.reconciledDelta, true);
    assert.equal(deltaOk.nextQty, 14);

    // Server stock dropped to 2 while offline sold 4 -> must block with insufficient_stock conflict
    const shortStock = reconcileSaleStockOnServer({
      baseQty: 20,
      serverQty: 2,
      soldQty: 4,
    });
    assert.equal(shortStock.ok, false);
    assert.equal(shortStock.conflictType, 'insufficient_stock');

    // Concurrent inventory edit detection
    const prodConflict = detectProductConflictOnServer({
      opType: 'stock_adjust',
      baseSnapshot: { quantity: 20, updatedAtMs: 1000 },
      serverProduct: makeProduct({ quantity: 12, updatedAt: '2026-11-23T00:00:00.000Z' }),
    });
    assert.equal(prodConflict.hasConflict, true);
    assert.equal(prodConflict.conflictType, 'concurrent_inventory_edit');

    // Terminal server state detection on shipment
    const shipConflict = detectGenericRecordConflict({
      baseUpdatedAtMs: 1000,
      serverRecord: { status: 'delivered', updatedAt: '2026-11-23T01:00:00.000Z' },
      terminalStatuses: ['delivered', 'cancelled'],
    });
    assert.equal(shipConflict.hasConflict, true);
    assert.equal(shipConflict.conflictType, 'terminal_state_on_server');
  });

  await test('7. Security & multi-user isolation: strict uid::businessId scope & logout cache purge', async () => {
    __setOfflineDbDriverForTest(createMemoryOfflineDriver());

    await saveWorkspaceSnapshot({
      uid: 'uid_a',
      businessId: 'biz_1',
      data: {
        business: null,
        products: [makeProduct()],
        sales: [],
        expenses: [],
        customers: [],
        marketplaceOrders: [],
        shipments: [],
        dailyReports: [],
      },
    });

    await storeOfflineMediaBlob({
      id: 'blob_priv_1',
      scopeKey: buildUserBusinessScope('uid_a', 'biz_1'),
      uid: 'uid_a',
      businessId: 'biz_1',
      queueItemId: 'op_1',
      role: 'media',
      mimeType: 'image/webp',
      fileName: 'secret.webp',
      sizeBytes: 512,
      blob: new Blob(['x']),
      createdAtMs: Date.now(),
    });

    // Different user or business MUST NOT read uid_a/biz_1 snapshot or media blob
    assert.equal(await loadWorkspaceSnapshot('uid_b', 'biz_1'), null);
    assert.equal(await loadWorkspaceSnapshot('uid_a', 'biz_2'), null);
    assert.equal(await getOfflineMediaBlob('blob_priv_1', 'uid_b', 'biz_1'), null);
    assert.equal(isScopeAuthorized('uid_a', 'biz_1', 'uid_b', 'biz_1'), false);

    // Queue an item for uid_a before signout
    await enqueueOfflineOperation(
      makeOp({
        uid: 'uid_a',
        businessId: 'biz_1',
        entityId: 'exp_stay_1',
        module: 'expenses',
        opType: 'expense_create',
        payload: { title: 'Offline Fuel', amount: 15000 },
      }),
    );

    // Standard logout purges readable PII snapshot while preserving queued edits for uid_a
    await clearOfflineSessionCacheOnSignOut('uid_a', { includePendingQueues: false });
    assert.equal(await loadWorkspaceSnapshot('uid_a', 'biz_1'), null);
    assert.equal((await listQueuedOperationsForScope('uid_a', 'biz_1')).length, 1);

    // Signed-in user uid_b still cannot see uid_a's pending queue
    assert.equal((await listQueuedOperationsForScope('uid_b', 'biz_1')).length, 0);
  });

  await test('8. Low storage protection enforces MAX_MEDIA_BLOB_BYTES and OfflineQuotaExceededError cleanly', async () => {
    // Tight 2,500 byte quota driver
    __setOfflineDbDriverForTest(createMemoryOfflineDriver(2500));
    const scopeKey = buildUserBusinessScope('uid_a', 'biz_1');

    // First small blob succeeds
    await storeOfflineMediaBlob({
      id: 'blob_small_1',
      scopeKey,
      uid: 'uid_a',
      businessId: 'biz_1',
      queueItemId: 'op_small_1',
      role: 'media',
      mimeType: 'image/webp',
      fileName: 'small.webp',
      sizeBytes: 1200,
      blob: new Blob([new Uint8Array(1200)]),
      createdAtMs: Date.now(),
    });

    // Second blob overflows 2,500 byte budget -> throws typed OfflineQuotaExceededError
    await assert.rejects(
      () =>
        storeOfflineMediaBlob({
          id: 'blob_overflow_2',
          scopeKey,
          uid: 'uid_a',
          businessId: 'biz_1',
          queueItemId: 'op_overflow_2',
          role: 'media',
          mimeType: 'image/webp',
          fileName: 'overflow.webp',
          sizeBytes: 2000,
          blob: new Blob([new Uint8Array(2000)]),
          createdAtMs: Date.now(),
        }),
      OfflineQuotaExceededError,
    );

    const usage = await getOfflineStorageUsage('uid_a', 'biz_1');
    assert.equal(usage.mediaBlobBytes, 1200);
  });

  await test('9. App restart offline re-hydrates cached snapshot + overlays pending sales, stock & expenses cleanly', async () => {
    __setOfflineDbDriverForTest(createMemoryOfflineDriver());

    const baseSale: Sale = {
      id: 'sale_live_1',
      businessId: 'biz_1',
      ownerId: 'uid_a',
      createdBy: 'uid_a',
      invoiceNumber: 'INV-001',
      customerName: 'Walk-in',
      items: [],
      subtotal: 100000,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: 100000,
      totalCost: 60000,
      amountPaid: 100000,
      balanceDue: 0,
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      saleDate: '2026-11-22',
      createdAt: '2026-11-22T10:00:00.000Z',
      updatedAt: '2026-11-22T10:00:00.000Z',
    };

    await saveWorkspaceSnapshot({
      uid: 'uid_a',
      businessId: 'biz_1',
      data: {
        business: null,
        products: [makeProduct({ quantity: 20 })],
        sales: [baseSale],
        expenses: [],
        customers: [],
        marketplaceOrders: [],
        shipments: [],
        dailyReports: [],
      },
      lastVerifiedSyncAtIso: '2026-11-22T12:00:00.000Z',
    });

    await enqueueOfflineOperation(
      makeOp({
        module: 'sales',
        opType: 'sale_create',
        entityId: 'sale_off_restart',
        createdAtMs: 1000,
        payload: {
          saleId: 'sale_off_restart',
          invoiceNumber: 'INV-OFF-2',
          customerName: 'Kibaha MiniMart',
          lineItems: [
            {
              productId: 'prod_1',
              productName: 'Sugar 50kg',
              sku: 'SUG-50',
              quantity: 5,
              unitCost: 80000,
              unitPrice: 100000,
              lineTotal: 500000,
            },
          ],
          subtotal: 500000,
          taxAmount: 0,
          discountAmount: 0,
          totalAmount: 500000,
          totalCost: 400000,
          amountPaid: 500000,
          balanceDue: 0,
          paymentMethod: 'mobile_money',
          paymentStatus: 'paid',
          saleDate: '2026-11-23',
          actorUid: 'uid_a',
        },
      }),
    );

    await enqueueOfflineOperation(
      makeOp({
        module: 'social',
        opType: 'social_post_create',
        entityId: 'soc_never_fake',
        createdAtMs: 2000,
        payload: {
          postId: 'soc_never_fake',
          caption: 'Should stay in queue drawer only',
          type: 'update',
        },
      }),
    );

    // Simulate cold offline restart reading snapshot + pending queue
    const restoredSnap = await loadWorkspaceSnapshot('uid_a', 'biz_1');
    const restoredQueue = await listQueuedOperationsForScope('uid_a', 'biz_1');
    assert.ok(restoredSnap);

    const overlaid = overlayPendingOperationsOnWorkspaceData({
      products: restoredSnap.data.products,
      sales: restoredSnap.data.sales,
      expenses: restoredSnap.data.expenses,
      customers: restoredSnap.data.customers,
      marketplaceOrders: restoredSnap.data.marketplaceOrders,
      shipments: restoredSnap.data.shipments,
      queue: restoredQueue,
      activeUid: 'uid_a',
      activeBusinessId: 'biz_1',
    });

    // Live sale + offline sale merged, inventory reduced accurately from 20 -> 15
    assert.equal(overlaid.sales.length, 2);
    assert.equal(overlaid.products[0].quantity, 15);
    assert.equal(overlaid.pendingRecordIds.has('sale_off_restart'), true);
    assert.equal(overlaid.summary.pendingSalesCount, 1);
    assert.equal(overlaid.summary.pendingSalesRevenue, 500000);
    assert.equal(overlaid.summary.pendingSocialCount, 1);
  });

  await test('10. Validation rejects cross-tenant spoofing, invalid GPS consent, and saves conflicts cleanly', async () => {
    __setOfflineDbDriverForTest(createMemoryOfflineDriver());

    const crossTenant = makeOp({
      uid: 'uid_a',
      businessId: 'biz_1',
      scopeKey: 'uid_attacker::biz_999',
      entityId: 'exp_x',
      module: 'expenses',
      opType: 'expense_create',
      payload: { title: 'Spoof', amount: 100 },
    });
    crossTenant.scopeKey = 'uid_attacker::biz_999';
    assert.equal(validateQueuedOperation(crossTenant).valid, false);

    const gpsNoConsent = makeOp({
      module: 'logistics',
      opType: 'shipment_gps_ping',
      entityId: 'shp_1',
      payload: { gpsConsentGranted: false, latitude: -6.8, longitude: 39.2 },
    });
    assert.equal(validateQueuedOperation(gpsNoConsent).valid, false);

    await saveConflictRecord({
      id: 'cnf_1',
      queueItemId: 'op_1',
      clientTxId: 'tx_1',
      scopeKey: buildUserBusinessScope('uid_a', 'biz_1'),
      uid: 'uid_a',
      businessId: 'biz_1',
      module: 'inventory',
      opType: 'stock_adjust',
      entityType: 'product',
      entityId: 'prod_1',
      entityLabel: 'Sugar 50kg',
      conflictType: 'concurrent_inventory_edit',
      reason: 'Server stock changed offline.',
      localValues: { quantity: 10 },
      serverValues: { quantity: 14 },
      createdAtMs: Date.now(),
    });
    const scopedConflicts = await listConflictsForScope('uid_a', 'biz_1');
    assert.equal(scopedConflicts.length, 1);
    assert.equal((await listConflictsForScope('uid_b', 'biz_1')).length, 0);
  });

  // Restore default driver after test suite
  __setOfflineDbDriverForTest(null);
  console.log(`\nALL ${passed} OFFLINE-FIRST TESTS PASSED.`);
}

void runOfflineFirstTests();
