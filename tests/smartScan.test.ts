import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../api/_app.js';
import {
  attachCatalogMatches,
  checkDuplicateDocumentReference,
  computeBatchQueueStats,
  findFirstReviewableBatchItem,
  findNextReadyBatchItem,
  getNextQueuedBatchItem,
  MAX_SMART_SCAN_BATCH_SIZE,
  matchExistingCustomer,
  normalizeExpenseCategory,
  normalizePaymentMethod,
  recalculateScanTotals,
  reconcileBatchExtractionWithCatalog,
  sanitizeAndNormalizeAiExtraction,
  type BatchQueueItemLike,
} from '../shared/smartScanEngine.js';
import type { Customer, Expense, Product, Purchase, Sale } from '../src/types/domain.js';

async function withTestServer(
  app: ReturnType<typeof createApiApp>,
  fn: (baseUrl: string) => Promise<void>,
) {
  const server = http.createServer(app);
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  try {
    const { port } = server.address() as AddressInfo;
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolveClose, reject) =>
      server.close((err) => (err ? reject(err) : resolveClose())),
    );
  }
}

const SAMPLE_PRODUCTS: Product[] = [
  {
    id: 'prod_rice',
    businessId: 'biz_1',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    sku: 'RIC-005',
    name: 'Mchele 5kg',
    category: 'Grains',
    unit: 'bag',
    costPrice: 12000,
    sellingPrice: 15000,
    quantity: 18,
    minStockLevel: 5,
    status: 'active',
  },
  {
    id: 'prod_sugar',
    businessId: 'biz_1',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    sku: 'SUG-001',
    name: 'Sukari 1kg',
    category: 'Groceries',
    unit: 'kg',
    costPrice: 2800,
    sellingPrice: 3400,
    quantity: 40,
    minStockLevel: 10,
    status: 'active',
  },
  {
    id: 'prod_oil',
    businessId: 'biz_1',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    sku: 'OIL-2L',
    name: 'Cooking Oil 2L',
    category: 'Pantry',
    unit: 'btl',
    costPrice: 8500,
    sellingPrice: 10500,
    quantity: 12,
    minStockLevel: 4,
    status: 'active',
  },
];

const SAMPLE_CUSTOMERS: Customer[] = [
  {
    id: 'cust_1',
    businessId: 'biz_1',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    name: 'Amina Hassan',
    phone: '+255 713 222 333',
    email: 'amina@example.com',
    location: 'Kariakoo, Dar es Salaam',
    creditLimit: 500000,
  },
];

async function runSmartScanTests() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  await test('1. Printed product list normalization, math, and inventory classification', () => {
    const extraction = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedLanguage: 'en',
        detectedDocumentType: 'product_list',
        overallConfidence: 'high',
        documentDate: '25/11/2026',
        currency: 'TZS',
        items: [
          {
            name: 'Cooking Oil 2L',
            sku: 'OIL-2L',
            quantity: 10,
            costPrice: 8500,
            sellingPrice: 10500,
            confidence: 'high',
          },
          {
            name: 'Unga wa Ngano 2kg',
            sku: '',
            quantity: 25,
            costPrice: 3200,
            sellingPrice: 4000,
            confidence: 'medium',
          },
        ],
      },
      { requestedMode: 'product_list', fallbackCurrency: 'TZS' },
    );

    assert.equal(extraction.detectedDocumentType, 'product_list');
    assert.equal(extraction.recommendedTargetForm, 'inventory');
    assert.equal(extraction.documentDate, '2026-11-25');
    assert.equal(extraction.items.length, 2);
    assert.equal(extraction.items[0].lineTotal, 85000);
    assert.equal(extraction.items[1].lineTotal, 80000);
    assert.equal(extraction.computedSubtotal, 165000);
    assert.equal(extraction.missingFields.length, 0);
  });

  await test('2. Handwritten Swahili/English product list & Swahili expense/payment normalization', () => {
    const extraction = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedLanguage: 'mixed',
        detectedDocumentType: 'product_list',
        overallConfidence: 'medium',
        paymentMethod: 'M-Pesa',
        items: [
          {
            name: 'Mchele 5kg',
            quantity: 4,
            costPrice: 12000,
            sellingPrice: 15000,
            unit: 'mfuko',
            confidence: 'medium',
            uncertainFields: ['sellingPrice'],
          },
          {
            name: 'Mafuta ya kupikia 1L',
            quantity: 6,
            costPrice: null,
            sellingPrice: 5500,
            confidence: 'low',
            missingFields: ['costPrice'],
          },
        ],
      },
      { requestedMode: 'auto', fallbackCurrency: 'TZS' },
    );

    assert.equal(extraction.detectedLanguage, 'mixed');
    assert.equal(extraction.paymentMethod, 'mobile_money');
    assert.equal(extraction.items[0].name, 'Mchele 5kg');
    assert.deepEqual(extraction.items[0].uncertainFields, ['sellingPrice']);
    // Must preserve null rather than fabricating costPrice
    assert.equal(extraction.items[1].costPrice, null);
    assert.equal(normalizePaymentMethod('TigoPesa'), 'mobile_money');
    assert.equal(normalizeExpenseCategory('', 'Malipo ya LUKU umeme dukani'), 'utilities');
    assert.equal(normalizeExpenseCategory('', 'Mafuta ya bodaboda delivery'), 'transport');
    assert.equal(normalizeExpenseCategory('', 'Kodi ya pango mwezi huu'), 'rent');
  });

  await test('3. Receipts & purchase invoices: tax/discount math, printed total discrepancy, and duplicate references', () => {
    const invoice = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedLanguage: 'en',
        detectedDocumentType: 'purchase_invoice',
        overallConfidence: 'high',
        documentNumber: 'INV-2026-441',
        documentDate: '2026-11-24',
        supplierName: 'Azam Wholesale Ltd',
        paymentMethod: 'bank',
        paymentStatus: 'unpaid',
        taxAmount: 2000,
        discountAmount: 1000,
        grandTotal: 150000, // Printed total differs from 10*12000 + 2000 - 1000 = 121000
        items: [
          {
            name: 'Mchele 5kg',
            quantity: 10,
            unitPrice: 12000,
            confidence: 'high',
          },
        ],
      },
      { requestedMode: 'invoice', fallbackCurrency: 'TZS' },
    );

    assert.equal(invoice.recommendedTargetForm, 'purchase');
    assert.equal(invoice.paymentMethod, 'bank_transfer');
    assert.equal(invoice.paymentStatus, 'unpaid');
    assert.equal(invoice.computedSubtotal, 120000);
    assert.equal(invoice.computedGrandTotal, 121000);
    assert.equal(invoice.totalDiscrepancyAmount, 29000);

    const existingPurchases: Purchase[] = [
      {
        id: 'po_1',
        businessId: 'biz_1',
        ownerId: 'uid_owner',
        createdBy: 'uid_owner',
        orderNumber: 'INV-2026-441',
        supplierName: 'Azam Wholesale Ltd',
        productId: 'prod_rice',
        productName: 'Mchele 5kg',
        quantity: 10,
        unitCost: 12000,
        totalCost: 120000,
        paymentStatus: 'paid',
        status: 'received',
        currency: 'TZS',
        purchaseDate: '2026-11-20',
      },
    ];
    const existingSales: Sale[] = [];
    const existingExpenses: Expense[] = [];

    const dup = checkDuplicateDocumentReference({
      documentNumber: 'inv-2026-441',
      targetForm: 'purchase',
      sales: existingSales,
      purchases: existingPurchases,
      expenses: existingExpenses,
    });
    assert.equal(dup.isDuplicate, true);
    assert.equal(dup.existingLabel, 'INV-2026-441');
  });

  await test('4. Customer document normalization & duplicate customer detection (phone, email, name)', () => {
    const custDoc = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedLanguage: 'sw',
        detectedDocumentType: 'customer_document',
        overallConfidence: 'high',
        customerName: 'Amina Hassan',
        customerPhone: '0713222333',
        customerEmail: '',
        customerLocation: 'Kariakoo',
        items: [],
      },
      { requestedMode: 'document', fallbackCurrency: 'TZS' },
    );
    assert.equal(custDoc.recommendedTargetForm, 'customer');
    assert.equal(custDoc.missingFields.length, 0);

    const byPhone = matchExistingCustomer('Another Name', '0713-222-333', '', SAMPLE_CUSTOMERS);
    assert.equal(byPhone.matchedCustomerId, 'cust_1');
    assert.equal(byPhone.matchReason, 'phone');

    const byEmail = matchExistingCustomer('Someone', '', 'AMINA@EXAMPLE.COM', SAMPLE_CUSTOMERS);
    assert.equal(byEmail.matchedCustomerId, 'cust_1');
    assert.equal(byEmail.matchReason, 'email');

    const byName = matchExistingCustomer('amina   hassan', '', '', SAMPLE_CUSTOMERS);
    assert.equal(byName.matchedCustomerId, 'cust_1');
    assert.equal(byName.matchReason, 'name');

    const fresh = matchExistingCustomer('Juma Said', '+255755999888', 'juma@example.com', SAMPLE_CUSTOMERS);
    assert.equal(fresh.matchedCustomerId, undefined);
    assert.equal(fresh.matchReason, 'none');
  });

  await test('5. Duplicate product matching prevents blind duplicates & preserves numeric corrections', () => {
    const raw = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedLanguage: 'mixed',
        detectedDocumentType: 'product_list',
        overallConfidence: 'medium',
        items: [
          {
            name: 'Cooking Oil Two Litre',
            sku: 'OIL-2L',
            quantity: 5,
            costPrice: 8500,
            sellingPrice: 10500,
          },
          {
            name: 'Sukari 1kg',
            sku: '',
            quantity: null, // Unreadable quantity
            costPrice: 2800,
            sellingPrice: 3400,
          },
          {
            name: 'Salt Iodized 500g',
            sku: 'SLT-500',
            quantity: 12,
            costPrice: -50, // Invalid negative value MUST normalize to null, never pass through
            sellingPrice: 1200,
          },
        ],
      },
      { requestedMode: 'product_list', fallbackCurrency: 'TZS' },
    );

    const matched = attachCatalogMatches(raw, SAMPLE_PRODUCTS);
    assert.equal(matched.items[0].matchedProductId, 'prod_oil');
    assert.equal(matched.items[0].matchType, 'exact_sku');
    assert.equal(matched.items[0].duplicateAction, 'restock');

    assert.equal(matched.items[1].matchedProductId, 'prod_sugar');
    assert.equal(matched.items[1].matchType, 'exact_name');
    assert.equal(matched.items[1].quantity, null);
    assert.ok(matched.items[1].missingFields.includes('quantity'));
    assert.ok(matched.missingFields.includes('lineItemDetails'));

    assert.equal(matched.items[2].matchedProductId, undefined);
    assert.equal(matched.items[2].matchType, 'none');
    assert.equal(matched.items[2].duplicateAction, 'create_new');
    assert.equal(matched.items[2].costPrice, null);

    // User manually corrects missing quantity & invalid cost price in review UI
    const corrected = recalculateScanTotals({
      ...matched,
      items: matched.items.map((row, idx) =>
        idx === 1
          ? { ...row, quantity: 10, unitPrice: 2800 }
          : idx === 2
            ? { ...row, costPrice: 900, unitPrice: 900 }
            : row,
      ),
    });

    assert.equal(corrected.items[1].lineTotal, 28000);
    assert.equal(corrected.items[2].lineTotal, 10800);
    assert.equal(corrected.computedSubtotal, 5 * 8500 + 28000 + 10800);
    assert.equal(corrected.missingFields.length, 0);
  });

  await test('6. POST /api/ai/smart-scan enforces auth, business isolation, validation, blurry 422 rejection, and error recovery', async () => {
    const validBase64 = Buffer.from('fake-jpeg-bytes').toString('base64');
    let nextAiMode: 'ok_swahili' | 'blurry' | 'empty' | 'network_fail' = 'ok_swahili';

    const app = createApiApp({
      rateLimits: { generalMaxPerMin: 200, sensitiveMaxPerMin: 100 },
      smartScanDeps: {
        verifyToken: async (token) => {
          if (token === 'owner-token') {
            return {
              uid: 'uid_owner',
              email: 'owner@example.com',
              emailVerified: true,
              disabled: false,
            };
          }
          if (token === 'unverified-token') {
            return {
              uid: 'uid_unverified',
              email: 'unverified@example.com',
              emailVerified: false,
              disabled: false,
            };
          }
          if (token === 'attacker-token') {
            return {
              uid: 'uid_attacker',
              email: 'attacker@example.com',
              emailVerified: true,
              disabled: false,
            };
          }
          return null;
        },
        fetchFn: async (input) => {
          const url = String(input);
          if (url.includes('/documents/businesses/biz_1')) {
            return new Response(
              JSON.stringify({ fields: { ownerId: { stringValue: 'uid_owner' } } }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response('{}', { status: 404 });
        },
        extractWithAiFn: async () => {
          if (nextAiMode === 'blurry') {
            return {
              blurryOrUnreadable: true,
              unreadableReason: 'Picha ina ukungu sana, maandishi hayasomi.',
              detectedLanguage: 'sw',
              detectedDocumentType: 'unknown',
              overallConfidence: 'low',
              items: [],
            };
          }
          if (nextAiMode === 'empty') {
            return {
              blurryOrUnreadable: false,
              detectedLanguage: 'unknown',
              detectedDocumentType: 'unknown',
              overallConfidence: 'low',
              items: [],
            };
          }
          if (nextAiMode === 'network_fail') {
            const err = new Error('Upstream Gemini timeout with sk-fake-secret-do-not-leak');
            throw err;
          }
          return {
            blurryOrUnreadable: false,
            detectedLanguage: 'sw',
            detectedDocumentType: 'sales_receipt',
            overallConfidence: 'high',
            documentNumber: 'RCPT-908',
            documentDate: '25/11/2026',
            customerName: 'Juma Ally',
            paymentMethod: 'cash',
            grandTotal: 25500,
            items: [
              { name: 'Mchele 5kg', quantity: 1, sellingPrice: 15000, confidence: 'high' },
              { name: 'Sukari 1kg', quantity: 3, sellingPrice: 3500, confidence: 'high' },
            ],
          };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // 401 Missing Bearer token
      const unauth = await fetch(`${baseUrl}/api/ai/smart-scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessId: 'biz_1', imageBase64: validBase64 }),
      });
      assert.equal(unauth.status, 401);

      // 403 Unverified user
      const unverified = await fetch(`${baseUrl}/api/ai/smart-scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer unverified-token',
        },
        body: JSON.stringify({ businessId: 'biz_1', imageBase64: validBase64 }),
      });
      assert.equal(unverified.status, 403);

      // 403 Cross-business access attempt
      const crossBiz = await fetch(`${baseUrl}/api/ai/smart-scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer attacker-token',
        },
        body: JSON.stringify({ businessId: 'biz_1', imageBase64: validBase64 }),
      });
      assert.equal(crossBiz.status, 403);

      // 400 Invalid MIME type / bad businessId
      const badMime = await fetch(`${baseUrl}/api/ai/smart-scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner-token',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          imageBase64: validBase64,
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(badMime.status, 400);

      // 200 Valid Swahili receipt extraction
      nextAiMode = 'ok_swahili';
      const ok = await fetch(`${baseUrl}/api/ai/smart-scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner-token',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          mode: 'receipt',
          language: 'sw',
          currency: 'TZS',
          imageBase64: validBase64,
          mimeType: 'image/jpeg',
        }),
      });
      assert.equal(ok.status, 200);
      const okBody = (await ok.json()) as {
        requiresVerification: boolean;
        extraction: {
          recommendedTargetForm: string;
          computedGrandTotal: number;
          items: Array<{ name: string }>;
        };
      };
      assert.equal(okBody.requiresVerification, true);
      assert.equal(okBody.extraction.recommendedTargetForm, 'sale');
      assert.equal(okBody.extraction.computedGrandTotal, 25500);
      assert.equal(okBody.extraction.items.length, 2);

      // 422 Blurry image rejection without inventing items
      nextAiMode = 'blurry';
      const blurry = await fetch(`${baseUrl}/api/ai/smart-scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner-token',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          mode: 'auto',
          language: 'sw',
          currency: 'TZS',
          imageBase64: validBase64,
        }),
      });
      assert.equal(blurry.status, 422);
      const blurryBody = (await blurry.json()) as { blurryOrUnreadable: boolean; extraction: { items: unknown[] } };
      assert.equal(blurryBody.blurryOrUnreadable, true);
      assert.equal(blurryBody.extraction.items.length, 0);

      // 422 Unreadable / empty extraction rejected
      nextAiMode = 'empty';
      const emptyRes = await fetch(`${baseUrl}/api/ai/smart-scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner-token',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          mode: 'auto',
          language: 'en',
          currency: 'USD',
          imageBase64: validBase64,
        }),
      });
      assert.equal(emptyRes.status, 422);

      // 500/502 sanitized upstream failure (no stack trace or secret leakage)
      nextAiMode = 'network_fail';
      const failed = await fetch(`${baseUrl}/api/ai/smart-scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner-token',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          mode: 'auto',
          language: 'en',
          currency: 'USD',
          imageBase64: validBase64,
        }),
      });
      assert.ok(failed.status >= 500);
      const failText = await failed.text();
      assert.equal(failText.includes('sk-fake-secret'), false);
    });
  });

  await test('7. Storage rules isolate NEXORA SMART SCAN images to verified owner only', () => {
    const storageRules = readFileSync(resolve(process.cwd(), 'storage.rules'), 'utf8');
    assert.ok(storageRules.includes('match /smart_scans/{uid}/{businessId}/{fileName}'));
    assert.ok(storageRules.includes('allow read: if isVerifiedOwner(uid);'));
    assert.ok(storageRules.includes('allow delete: if isVerifiedOwner(uid);'));
  });

  await test('8. Batch queue helpers enforce sequential ordering, accurate counters, and intra-batch deduplication', () => {
    assert.equal(MAX_SMART_SCAN_BATCH_SIZE, 25);

    const doc1Extraction = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedLanguage: 'sw',
        detectedDocumentType: 'product_list',
        overallConfidence: 'high',
        items: [{ name: 'Unga wa Sembe 2kg', quantity: 20, costPrice: 2400, sellingPrice: 3000 }],
      },
      { requestedMode: 'product_list', fallbackCurrency: 'TZS' },
    );

    const doc3Extraction = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedLanguage: 'en',
        detectedDocumentType: 'purchase_invoice',
        overallConfidence: 'high',
        supplierName: 'Kilimanjaro Millers',
        items: [{ name: 'Unga wa Sembe 2kg', quantity: 10, unitPrice: 2400 }],
      },
      { requestedMode: 'invoice', fallbackCurrency: 'TZS' },
    );

    const queue: BatchQueueItemLike[] = [
      { id: 'b1', status: 'saved', extraction: doc1Extraction },
      { id: 'b2', status: 'error', errorMessage: 'Blurry image' },
      { id: 'b3', status: 'ready', extraction: doc3Extraction },
      { id: 'b4', status: 'queued' },
      { id: 'b5', status: 'queued' },
    ];

    const stats = computeBatchQueueStats(queue);
    assert.equal(stats.total, 5);
    assert.equal(stats.saved, 1);
    assert.equal(stats.error, 1);
    assert.equal(stats.ready, 1);
    assert.equal(stats.queued, 2);
    assert.equal(stats.processedCount, 3);

    assert.equal(getNextQueuedBatchItem(queue)?.id, 'b4');
    assert.equal(findFirstReviewableBatchItem(queue)?.id, 'b3');
    assert.equal(findNextReadyBatchItem(queue, 'b3'), null);

    // Simulate item b1 having created "Unga wa Sembe 2kg" in workingProducts before committing b3
    const updatedWorkingCatalog: Product[] = [
      ...SAMPLE_PRODUCTS,
      {
        id: 'prod_sembe_new',
        businessId: 'biz_1',
        ownerId: 'uid_owner',
        createdBy: 'uid_owner',
        sku: 'SCN-UNGA-1001',
        name: 'Unga wa Sembe 2kg',
        category: 'Grains',
        unit: 'pcs',
        costPrice: 2400,
        sellingPrice: 3000,
        quantity: 20,
        minStockLevel: 5,
        status: 'active',
      },
    ];

    const reconciled = reconcileBatchExtractionWithCatalog(doc3Extraction, updatedWorkingCatalog);
    assert.equal(reconciled.items[0].matchedProductId, 'prod_sembe_new');
    assert.equal(reconciled.items[0].matchType, 'exact_name');
    assert.equal(reconciled.items[0].duplicateAction, 'restock');
  });

  await test('9. Sequential batch processing isolates individual 422 failures and completes remaining queued documents in order', async () => {
    const processedOrder: string[] = [];
    const app = createApiApp({
      rateLimits: { generalMaxPerMin: 200, sensitiveMaxPerMin: 100 },
      smartScanDeps: {
        verifyToken: async () => ({
          uid: 'uid_owner',
          email: 'owner@example.com',
          emailVerified: true,
          disabled: false,
        }),
        fetchFn: async () =>
          new Response(
            JSON.stringify({ fields: { ownerId: { stringValue: 'uid_owner' } } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        extractWithAiFn: async ({ mode }) => {
          processedOrder.push(mode);
          if (mode === 'receipt') {
            return {
              blurryOrUnreadable: true,
              unreadableReason: 'Receipt too dark.',
              detectedLanguage: 'en',
              detectedDocumentType: 'unknown',
              overallConfidence: 'low',
              items: [],
            };
          }
          if (mode === 'invoice') {
            return {
              blurryOrUnreadable: false,
              detectedLanguage: 'en',
              detectedDocumentType: 'purchase_invoice',
              overallConfidence: 'high',
              supplierName: 'Kibo Supply',
              documentNumber: 'INV-BATCH-2',
              items: [{ name: 'Sukari 1kg', quantity: 15, unitPrice: 2800 }],
            };
          }
          return {
            blurryOrUnreadable: false,
            detectedLanguage: 'sw',
            detectedDocumentType: 'product_list',
            overallConfidence: 'high',
            items: [{ name: 'Mchele 5kg', quantity: 5, costPrice: 12000, sellingPrice: 15000 }],
          };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const modes = ['product_list', 'receipt', 'invoice'] as const;
      const results: Array<{ mode: string; status: number }> = [];
      const b64 = Buffer.from('fake-batch-jpeg-image-bytes').toString('base64');

      // Sequential processing loop matching SmartScanPage runner
      for (const mode of modes) {
        const res = await fetch(`${baseUrl}/api/ai/smart-scan`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer owner-token',
          },
          body: JSON.stringify({
            businessId: 'biz_1',
            mode,
            language: 'en',
            currency: 'TZS',
            imageBase64: b64,
          }),
        });
        results.push({ mode, status: res.status });
      }

      assert.deepEqual(processedOrder, ['product_list', 'receipt', 'invoice']);
      assert.deepEqual(results, [
        { mode: 'product_list', status: 200 },
        { mode: 'receipt', status: 422 },
        { mode: 'invoice', status: 200 },
      ]);
    });
  });

  console.log(`\nALL ${passed} NEXORA SMART SCAN TESTS PASSED.`);
}

void runSmartScanTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
