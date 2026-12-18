import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../api/_app.js';
import {
  buildScannerComparisonBrief,
  computeScannerReviewSummary,
  generateScannerSku,
  matchScannedProductsWithInventory,
  normalizeScannedItem,
  parseLocalizedNumber,
  validateScannerSaveReadiness,
} from '../shared/smartScannerEngine.js';
import type { Product } from '../src/types/domain';

const samplePngBase64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAP0uAwH7S9yZAAAAAElFTkSuQmCC';

const existingProducts: Product[] = [
  {
    id: 'p-sugar',
    businessId: 'biz-a',
    ownerId: 'u1',
    createdBy: 'u1',
    sku: 'SUG-001',
    name: 'Kilombero Sugar 1kg',
    category: 'Groceries',
    unit: 'kg',
    costPrice: 2800,
    sellingPrice: 3500,
    quantity: 40,
    minStockLevel: 10,
    status: 'active',
  },
  {
    id: 'p-rice',
    businessId: 'biz-a',
    ownerId: 'u1',
    createdBy: 'u1',
    sku: 'RIC-001',
    name: 'Mchele Super 5kg',
    category: 'Grains',
    unit: 'bag',
    costPrice: 12000,
    sellingPrice: 15000,
    quantity: 12,
    minStockLevel: 5,
    status: 'active',
  },
  {
    id: 'p-other-biz',
    businessId: 'biz-b',
    ownerId: 'u2',
    createdBy: 'u2',
    sku: 'OIL-999',
    name: 'Korie Cooking Oil 5L',
    category: 'Cooking',
    unit: 'bottle',
    costPrice: 18000,
    sellingPrice: 21000,
    quantity: 100,
    minStockLevel: 5,
    status: 'active',
  },
];

async function runTests() {
  // 1. Localized number parsing (missing stays null, explicit 0 stays 0)
  assert.equal(parseLocalizedNumber('15,000'), 15000);
  assert.equal(parseLocalizedNumber('15.000'), 15000);
  assert.equal(parseLocalizedNumber('TZS 12,500/='), 12500);
  assert.equal(parseLocalizedNumber('12 500'), 12500);
  assert.equal(parseLocalizedNumber('1,250.50'), 1250.5);
  assert.equal(parseLocalizedNumber('25k'), 25000);
  assert.equal(parseLocalizedNumber('0'), 0);
  assert.equal(parseLocalizedNumber(0), 0);
  assert.equal(parseLocalizedNumber(''), null);
  assert.equal(parseLocalizedNumber('???'), null);
  assert.equal(parseLocalizedNumber('N/A'), null);
  assert.equal(parseLocalizedNumber(null), null);
  assert.equal(parseLocalizedNumber(undefined), null);
  assert.equal(parseLocalizedNumber('-500'), null);
  console.log('PASS: 1. Localized number parsing preserves null vs explicit zero cleanly');

  // 2. Printed, handwritten, missing prices, math mismatch, and large imports
  const handwritten = normalizeScannedItem({
    raw: {
      name: 'Sabuni ya unga ??',
      quantity: '10 paketi',
      unit: 'paketi',
      costPrice: null,
      sellingPrice: undefined,
      confidence: 'low',
    },
    tempId: 'hw-1',
    businessId: 'biz-a',
    sourcePageIndex: 0,
    sourceLabel: 'Handwritten note',
  });
  assert.equal(handwritten.unit, 'pack');
  assert.equal(handwritten.quantity, 10);
  assert.equal(handwritten.costPrice, null);
  assert.equal(handwritten.sellingPrice, null);
  assert.equal(handwritten.confidence, 'low');
  assert.ok(handwritten.uncertainFields.includes('name'));
  assert.ok(handwritten.uncertainFields.includes('costPrice'));
  assert.ok(handwritten.uncertainFields.includes('sellingPrice'));

  const mismatch = normalizeScannedItem({
    raw: {
      name: 'Mafuta Korie 5L',
      quantity: 4,
      unit: 'chupa',
      costPrice: 18000,
      lineTotal: 99000, // expected 72000 -> mismatch!
    },
    tempId: 'inv-1',
    businessId: 'biz-a',
    sourcePageIndex: 0,
    sourceLabel: 'Supplier invoice',
  });
  assert.equal(mismatch.unit, 'bottle');
  assert.ok(mismatch.uncertainFields.includes('math_mismatch'));
  assert.equal(mismatch.confidence, 'low');
  console.log('PASS: 2. Handwritten uncertainty, missing prices, and arithmetic mismatch flagging');

  // 3. Duplicate matching + strict multi-business isolation + mandatory merge confirmation
  const draftBatch = [
    normalizeScannedItem({
      raw: { name: 'Sugar 1kg', sku: 'SUG-001', quantity: 20, costPrice: 2900 },
      tempId: 'd-sku',
      businessId: 'biz-a',
      sourcePageIndex: 0,
      sourceLabel: 'Invoice 1',
    }),
    normalizeScannedItem({
      raw: { name: 'mchele super 5kg', quantity: 5, costPrice: 12500 },
      tempId: 'd-name',
      businessId: 'biz-a',
      sourcePageIndex: 0,
      sourceLabel: 'Invoice 1',
    }),
    normalizeScannedItem({
      // Same SKU as biz-b product -> MUST NOT MATCH biz-b!
      raw: { name: 'Korie Cooking Oil 5L', sku: 'OIL-999', quantity: 8, costPrice: 18200 },
      tempId: 'd-isolated',
      businessId: 'biz-a',
      sourcePageIndex: 0,
      sourceLabel: 'Invoice 1',
    }),
  ];

  const matched = matchScannedProductsWithInventory(draftBatch, existingProducts, 'biz-a');
  assert.equal(matched[0].matchCandidate?.productId, 'p-sugar');
  assert.equal(matched[0].matchCandidate?.matchType, 'sku_exact');
  assert.equal(matched[0].mergeAction, 'add_stock');
  assert.equal(matched[0].userConfirmedMerge, false);

  assert.equal(matched[1].matchCandidate?.productId, 'p-rice');
  assert.equal(matched[1].matchCandidate?.matchType, 'name_exact');

  // Cross-business product MUST NOT match
  assert.equal(matched[2].matchCandidate, undefined);
  assert.equal(matched[2].mergeAction, 'create');

  // Save validation blocks unconfirmed merges
  const blocked = validateScannerSaveReadiness(matched, 'biz-a', 'en');
  assert.equal(blocked.canSave, false);
  assert.ok(blocked.blockers.some((b) => b.code === 'UNCONFIRMED_MERGES' && b.count === 2));

  // Confirm merges -> ready to save
  const confirmed = matched.map((m) =>
    m.matchCandidate ? { ...m, userConfirmedMerge: true } : m,
  );
  const ready = validateScannerSaveReadiness(confirmed, 'biz-a', 'en');
  assert.equal(ready.canSave, true);

  // Wrong business check blocks mixed saves
  const crossBiz = [{ ...confirmed[0], businessId: 'biz-b' }];
  const bizBlocked = validateScannerSaveReadiness(crossBiz, 'biz-a', 'sw');
  assert.equal(bizBlocked.canSave, false);
  assert.ok(bizBlocked.blockers.some((b) => b.code === 'BUSINESS_MISMATCH'));
  console.log('PASS: 3. Duplicate matching, multi-business isolation, and mandatory merge confirmation');

  // 4. Large inventory import SKU uniqueness (150 items)
  const usedSkus = new Set<string>(existingProducts.map((p) => p.sku));
  for (let i = 0; i < 150; i += 1) {
    const sku = generateScannerSku(i % 2 === 0 ? 'Sukari Nyeupe' : 'Unga Ngano', usedSkus);
    assert.ok(sku.startsWith('SC-'));
  }
  assert.equal(usedSkus.size, existingProducts.length + 150);
  console.log('PASS: 4. Large inventory import generates 150 unique SKUs cleanly');

  // 5. MY BUSINESS BRAIN grounded briefs (EN, SW, FR)
  const summary = computeScannerReviewSummary(matched, existingProducts, 'biz-a');
  assert.equal(summary.totalDetected, 3);
  assert.equal(summary.duplicateCount, 2);
  assert.equal(summary.newCount, 1);
  assert.equal(summary.missingSellingCount, 3);
  const swMissing = buildScannerComparisonBrief({
    questionType: 'missing_prices',
    summary,
    docSummary: null,
    currency: 'TZS',
    language: 'sw',
  });
  assert.ok(swMissing.includes('3'));
  assert.ok(swMissing.toLowerCase().includes('bei ya kuuza'));
  const enCompare = buildScannerComparisonBrief({
    questionType: 'compare',
    summary,
    docSummary: null,
    currency: 'TZS',
    language: 'en',
  });
  assert.ok(enCompare.includes('2'));
  assert.ok(enCompare.includes('52')); // 40 + 12 existing units in biz-a (excludes biz-b's 100!)
  const frDetected = buildScannerComparisonBrief({
    questionType: 'detected',
    summary,
    docSummary: null,
    currency: 'TZS',
    language: 'fr',
  });
  assert.ok(frDetected.includes('3'));
  console.log('PASS: 5. MY BUSINESS BRAIN multilingual grounded scanner briefs (EN/SW/FR)');

  // 6. End-to-end HTTP tests for POST /api/ai/scan-inventory
  let capturedParts: unknown = null;
  const app = createApiApp({
    aiDeps: {
      verifyToken: async (token) => {
        if (token === 'valid-token') {
          return { uid: 'u1', email: 'owner@nexora.test', emailVerified: true, disabled: false };
        }
        if (token === 'unverified-token') {
          return { uid: 'u2', email: 'u2@nexora.test', emailVerified: false, disabled: false };
        }
        return null;
      },
      verifyBusinessAccess: async (_base, _tok, uid, businessId, module) => {
        assert.equal(module, 'inventory');
        if (uid === 'u1' && businessId === 'biz-a') {
          return { ok: true, ownerId: 'u1', isOwner: true };
        }
        return { ok: false, status: 403, error: 'Denied' };
      },
      generateContent: async (params) => {
        const contents = params.contents as { parts?: unknown[] };
        capturedParts = contents?.parts || null;
        return {
          modelVersion: 'gemini-4-hydrogen',
          text: JSON.stringify({
            documentType: 'supplier_invoice',
            supplierName: 'Kariakoo Traders Ltd',
            supplierPhone: '+255700111222',
            invoiceNumber: 'INV-2026-88',
            documentDate: '2026-12-15',
            currency: 'TZS',
            subtotal: 120000,
            taxAmount: null,
            totalAmount: 120000,
            languageDetected: 'sw',
            warnings: ['Last line had faded selling price.'],
            items: [
              {
                name: 'Kilombero Sugar 1kg',
                quantity: 20,
                unit: 'kg',
                costPrice: 2900,
                sellingPrice: null,
                lineTotal: 58000,
                category: 'Groceries',
                sku: 'SUG-001',
                confidence: 'high',
                uncertainFields: [],
                sourcePageIndex: 0,
              },
              {
                name: 'Sabuni ya mche',
                quantity: null,
                unit: 'pcs',
                costPrice: 1200,
                sellingPrice: null,
                lineTotal: null,
                category: 'Household',
                sku: '',
                confidence: 'low',
                uncertainFields: ['quantity'],
                rawLine: 'Sabuni ya mche ?? x 1200',
                sourcePageIndex: 0,
              },
            ],
          }),
        } as never;
      },
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/api/ai/scan-inventory`;

    // Auth required
    const r401 = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ businessId: 'biz-a' }),
    });
    assert.equal(r401.status, 401);

    // Unverified email blocked
    const r403Unv = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer unverified-token',
      },
      body: JSON.stringify({
        businessId: 'biz-a',
        images: [{ mimeType: 'image/png', dataBase64: samplePngBase64 }],
      }),
    });
    assert.equal(r403Unv.status, 403);

    // Cross-business access denied
    const r403Biz = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({
        businessId: 'biz-secret',
        images: [{ mimeType: 'image/png', dataBase64: samplePngBase64 }],
      }),
    });
    assert.equal(r403Biz.status, 403);

    // Unsupported MIME rejected
    const r400Mime = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({
        businessId: 'biz-a',
        images: [{ mimeType: 'image/svg+xml', dataBase64: samplePngBase64 }],
      }),
    });
    assert.equal(r400Mime.status, 400);

    // Valid multimodal scan succeeds & preserves nulls
    const r200 = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({
        businessId: 'biz-a',
        language: 'sw',
        existingCurrency: 'TZS',
        images: [{ mimeType: 'image/png', dataBase64: samplePngBase64, label: 'Invoice P1' }],
      }),
    });
    assert.equal(r200.status, 200);
    const body = (await r200.json()) as {
      ok: boolean;
      model: string;
      documentSummary: {
        documentType: string;
        supplierName: string;
        invoiceNumber: string;
        totalAmount: number;
      };
      items: Array<{ name: string; quantity: number | null; sellingPrice: number | null; confidence: string }>;
    };
    assert.equal(body.ok, true);
    assert.equal(body.model, 'gemini-4-hydrogen');
    assert.equal(body.documentSummary.documentType, 'supplier_invoice');
    assert.equal(body.documentSummary.supplierName, 'Kariakoo Traders Ltd');
    assert.equal(body.documentSummary.totalAmount, 120000);
    assert.equal(body.items.length, 2);
    assert.equal(body.items[0].name, 'Kilombero Sugar 1kg');
    assert.equal(body.items[0].sellingPrice, null);
    assert.equal(body.items[1].name, 'Sabuni ya mche');
    assert.equal(body.items[1].quantity, null);
    assert.equal(body.items[1].confidence, 'low');
    assert.ok(Array.isArray(capturedParts) && capturedParts.length === 2);

    console.log('PASS: 6. POST /api/ai/scan-inventory auth, RBAC, MIME validation, and multimodal extraction');
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }

  // 7. Uncertain / low-confidence row cannot save without explicit user edit or confirmation
  const uncertainReadyFail = validateScannerSaveReadiness([handwritten], 'biz-a', 'en');
  assert.equal(uncertainReadyFail.canSave, false);
  assert.ok(uncertainReadyFail.blockers.some((b) => b.code === 'UNCONFIRMED_UNCERTAIN'));

  const handwrittenConfirmed = {
    ...handwritten,
    name: 'Sabuni ya unga 500g',
    costPrice: 1500,
    sellingPrice: 2000,
    userConfirmedUncertain: true,
  };
  const uncertainReadyOk = validateScannerSaveReadiness([handwrittenConfirmed], 'biz-a', 'en');
  assert.equal(uncertainReadyOk.canSave, true);
  console.log('PASS: 7. Uncertain/low-confidence rows require explicit confirmation before saving');

  console.log('\nALL AI SMART SCANNER TESTS PASSED (7/7).');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
