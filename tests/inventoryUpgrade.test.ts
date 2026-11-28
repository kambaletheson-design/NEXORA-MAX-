import assert from 'node:assert/strict';
import {
  computeInventoryTotals,
  findDuplicateProduct,
  formatLiveNumericText,
  generateNextProductCode,
  MAX_FINANCIAL_AMOUNT,
  numberToEditableFormatted,
  parseFormattedMoneyInput,
  safeAddMoney,
  safeMultiplyMoney,
  safeRoundCurrency,
  safeSubtractMoney,
  safeSumMoney,
} from '../shared/inventoryHelpers.js';
import {
  buildUserBusinessScope,
  overlayPendingOperationsOnWorkspaceData,
  validateQueuedOperation,
  type OfflineQueuedOperation,
} from '../shared/offlineSyncEngine.js';
import { computeBusinessAnalytics } from '../src/lib/analytics.js';
import { formatCurrency } from '../src/lib/format.js';
import type { Product } from '../src/types/domain.js';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod_1',
    businessId: 'biz_tz',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    sku: 'NXR-0001',
    name: 'Mchele 50kg',
    category: 'Jumla',
    unit: 'pcs',
    costPrice: 120000,
    sellingPrice: 150000,
    quantity: 10,
    minStockLevel: 5,
    status: 'active',
    dateAdded: '2026-11-28',
    createdAt: '2026-11-28T07:00:00.000Z',
    updatedAt: '2026-11-28T07:00:00.000Z',
    ...overrides,
  };
}

function makeProductOp(
  overrides: Partial<OfflineQueuedOperation> & {
    opType: 'product_create' | 'product_update';
    entityId: string;
    payload: Record<string, unknown>;
  },
): OfflineQueuedOperation {
  const uid = overrides.uid || 'uid_owner';
  const businessId = overrides.businessId || 'biz_tz';
  const createdAtMs = overrides.createdAtMs ?? Date.now();
  const clientTxId = overrides.clientTxId || `tx_${overrides.entityId}_${createdAtMs}`;
  return {
    id: overrides.id || `op_${clientTxId}`,
    clientTxId,
    scopeKey: buildUserBusinessScope(uid, businessId),
    uid,
    businessId,
    module: 'inventory',
    opType: overrides.opType,
    entityId: overrides.entityId,
    summary: overrides.summary || 'Offline inventory op',
    payload: overrides.payload,
    status: overrides.status || 'pending',
    attemptCount: overrides.attemptCount ?? 0,
    createdAtMs,
    recordedOfflineAtIso: overrides.recordedOfflineAtIso || new Date(createdAtMs).toISOString(),
    nextRetryAtMs: overrides.nextRetryAtMs ?? createdAtMs,
  };
}

async function runInventoryUpgradeTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('1. Sequential NXR-XXXX product code generation ignores legacy SKUs and respects pending offline codes', () => {
    assert.equal(generateNextProductCode([]), 'NXR-0001');
    assert.equal(
      generateNextProductCode([
        makeProduct({ sku: 'LEGACY-99' }),
        makeProduct({ id: 'p2', sku: 'NXR-0001' }),
        makeProduct({ id: 'p3', sku: 'nxr-0004' }),
      ]),
      'NXR-0005',
    );
    assert.equal(
      generateNextProductCode(
        [makeProduct({ id: 'p1', sku: 'NXR-0002' })],
        ['NXR-0003', 'NXR-0007'],
      ),
      'NXR-0008',
    );
  });

  await test('2. Duplicate product guard catches case-insensitive name & code collisions while skipping archived/self', () => {
    const products: Product[] = [
      makeProduct({ id: 'p1', name: 'Sukari 50kg', sku: 'NXR-0001', status: 'active' }),
      makeProduct({ id: 'p2', name: 'Mafuta 20L', sku: 'NXR-0002', status: 'archived' }),
    ];

    const dupName = findDuplicateProduct(products, { name: '  sukari 50kg ', sku: 'NXR-0003' });
    assert.equal(dupName?.field, 'name');
    assert.equal(dupName?.existing.id, 'p1');

    const dupCode = findDuplicateProduct(products, { name: 'Chumvi', sku: 'nxr-0001' });
    assert.equal(dupCode?.field, 'sku');

    // Editing same product should not flag itself as duplicate
    assert.equal(findDuplicateProduct(products, { name: 'Sukari 50kg', sku: 'NXR-0001' }, 'p1'), null);

    // Archived products can be reused
    assert.equal(findDuplicateProduct(products, { name: 'Mafuta 20L', sku: 'NXR-0002' }), null);
  });

  await test('3. Large TZS parsing, live comma formatting, and default TZS currency formatting', () => {
    assert.equal(parseFormattedMoneyInput('300,000,000'), 300_000_000);
    assert.equal(parseFormattedMoneyInput('TZS 1,250,000,000'), 1_250_000_000);
    assert.equal(parseFormattedMoneyInput('1 000 000'), 1_000_000);
    assert.equal(parseFormattedMoneyInput(''), 0);

    assert.equal(formatLiveNumericText('300000000'), '300,000,000');
    assert.equal(formatLiveNumericText('1000000000.5'), '1,000,000,000.5');
    assert.equal(formatLiveNumericText('1250.', true, 2), '1,250.');
    assert.equal(formatLiveNumericText('1250.99', false), '125,099');
    assert.equal(numberToEditableFormatted(300_000_000), '300,000,000');

    const formattedDefault = formatCurrency(300_000_000);
    assert.match(formattedDefault, /TZS/);
    assert.match(formattedDefault, /300,000,000/);

    const formattedBillion = formatCurrency(1_000_000_000, 'TZS');
    assert.match(formattedBillion, /1,000,000,000/);
  });

  await test('4. Exact integer-minor-unit math eliminates IEEE-754 float drift and handles billions', () => {
    assert.equal(safeAddMoney(0.1, 0.2), 0.3);
    assert.equal(safeSubtractMoney(1.0, 0.9), 0.1);
    assert.equal(safeRoundCurrency(1.005), 1.01);

    assert.equal(safeMultiplyMoney(300_000_000, 3), 900_000_000);
    assert.equal(safeMultiplyMoney(1_000_000_000, 12), 12_000_000_000);
    assert.equal(
      safeSumMoney(
        [{ v: 300_000_000 }, { v: 700_000_000 }, { v: 1_000_000_000 }],
        (x) => x.v,
      ),
      2_000_000_000,
    );

    const invTotals = computeInventoryTotals([
      makeProduct({ id: 'p1', quantity: 4, costPrice: 250_000_000, sellingPrice: 300_000_000, minStockLevel: 5 }),
      makeProduct({ id: 'p2', quantity: 10, costPrice: 100_000_000, sellingPrice: 150_000_000, minStockLevel: 5 }),
      makeProduct({ id: 'p3', quantity: 50, costPrice: 999_999, sellingPrice: 1_500_000, status: 'archived' }),
    ]);

    assert.equal(invTotals.count, 2);
    assert.equal(invTotals.costValue, 2_000_000_000);
    assert.equal(invTotals.retailValue, 2_700_000_000);
    assert.equal(invTotals.lowStockCount, 1);
    assert.equal(invTotals.totalUnits, 14);
  });

  await test('5. Offline product create/update validation & workspace overlay support large TZS amounts and metadata', () => {
    const createOp = makeProductOp({
      opType: 'product_create',
      entityId: 'prod_off_tz',
      payload: {
        businessId: 'biz_tz',
        ownerId: 'uid_owner',
        actorUid: 'uid_owner',
        sku: 'NXR-0002',
        name: 'Trekta Kubwa',
        category: 'Jumla',
        unit: 'pcs',
        costPrice: 250_000_000,
        sellingPrice: 300_000_000,
        quantity: 4,
        minStockLevel: 1,
        imageUrl: 'https://example.com/tractor.jpg',
        dateAdded: '2026-11-28',
      },
    });
    assert.equal(validateQueuedOperation(createOp).valid, true);

    const overCapOp = makeProductOp({
      opType: 'product_create',
      entityId: 'prod_over',
      payload: {
        name: 'Too Expensive',
        costPrice: MAX_FINANCIAL_AMOUNT + 1,
        sellingPrice: 100,
        quantity: 1,
      },
    });
    assert.equal(validateQueuedOperation(overCapOp).valid, false);

    const overlay = overlayPendingOperationsOnWorkspaceData({
      products: [makeProduct({ id: 'p1', sku: 'NXR-0001', quantity: 10, costPrice: 100_000, sellingPrice: 150_000 })],
      sales: [],
      expenses: [],
      customers: [],
      marketplaceOrders: [],
      shipments: [],
      queue: [createOp],
      activeUid: 'uid_owner',
      activeBusinessId: 'biz_tz',
    });

    assert.equal(overlay.products.length, 2);
    const created = overlay.products.find((p) => p.id === 'prod_off_tz');
    assert.ok(created);
    assert.equal(created.sku, 'NXR-0002');
    assert.equal(created.imageUrl, 'https://example.com/tractor.jpg');
    assert.equal(created.dateAdded, '2026-11-28');

    const analytics = computeBusinessAnalytics(overlay.products, [], [], 'all');
    assert.equal(analytics.stockCostValue, 1_001_000_000);
    assert.equal(analytics.stockRetailValue, 1_201_500_000);
  });

  console.log(`\nALL INVENTORY UPGRADE TESTS PASSED (${passed}/${passed})`);
}

runInventoryUpgradeTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
