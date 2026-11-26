import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../api/_app.js';
import {
  attachCatalogMatches,
  changeScanTargetCategory,
  checkDuplicateDocumentReference,
  computeBatchQueueStats,
  findFirstReviewableBatchItem,
  findNextReadyBatchItem,
  getNextQueuedBatchItem,
  MAX_SMART_SCAN_BATCH_SIZE,
  matchExistingCustomer,
  matchExistingSupplier,
  normalizeDocumentCategory,
  normalizeExpenseCategory,
  normalizeIncomeSource,
  normalizePaymentMethod,
  recalculateScanTotals,
  reconcileBatchExtractionWithCatalog,
  sanitizeAndNormalizeAiExtraction,
  SMART_SCAN_DOCUMENT_CATEGORIES,
  type BatchQueueItemLike,
} from '../shared/smartScanEngine.js';
import { commitSmartScanToModule } from '../src/services/smartScanService.js';
import {
  buildSmartScanHistoryEntries,
  filterSmartScanHistoryEntries,
  getSmartScanTargetRoute,
} from '../shared/smartScanHistory.js';
import type {
  AuditLog,
  Customer,
  Expense,
  Income,
  MarketplaceListing,
  MarketplaceOrder,
  Product,
  Purchase,
  Sale,
  SmartScanHistoryRecord,
  Supplier,
} from '../src/types/domain.js';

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

  await test('10. All 12 business document categories, content-based invoice/receipt disambiguation, and unknown manual gate', () => {
    assert.equal(SMART_SCAN_DOCUMENT_CATEGORIES.length, 12);
    assert.equal(normalizeDocumentCategory('Oda'), 'orders');
    assert.equal(normalizeDocumentCategory('Matumizi'), 'expenses');
    assert.equal(normalizeDocumentCategory('Kipato'), 'income');
    assert.equal(normalizeDocumentCategory('Mauzo'), 'sales');
    assert.equal(normalizeDocumentCategory('Wateja'), 'customers');
    assert.equal(normalizeDocumentCategory('Madeni'), 'debts');
    assert.equal(normalizeDocumentCategory('Stoo'), 'inventory');
    assert.equal(normalizeDocumentCategory('Manunuzi'), 'purchases');
    assert.equal(normalizeDocumentCategory('Wasambazaji'), 'suppliers');
    assert.equal(normalizeDocumentCategory('Ankara'), 'invoices');
    assert.equal(normalizeDocumentCategory('Risiti'), 'receipts');

    // Invoice content disambiguation: customer invoice -> sale
    const customerInv = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedCategory: 'invoices',
        invoiceDirection: 'sale',
        customerName: 'Neema Mushi',
        documentNumber: 'INV-CUST-88',
        paymentStatus: 'unpaid',
        items: [{ name: 'Mchele 5kg', quantity: 2, sellingPrice: 15000 }],
      },
      { requestedMode: 'auto', fallbackCurrency: 'TZS' },
    );
    assert.equal(customerInv.detectedCategory, 'invoices');
    assert.equal(customerInv.recommendedTargetForm, 'sale');

    // Receipt content disambiguation: rental/commission receipt -> income
    const incomeRcpt = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedCategory: 'receipts',
        receiptDirection: 'income',
        incomeTitle: 'Agency Commission Q4',
        incomeSource: 'kamisheni',
        incomePayer: 'Kilimanjaro Distributors',
        grandTotal: 185000,
        paymentEvidenceFound: true,
        paymentEvidenceText: 'Paid via CRDB Bank ref 9912',
      },
      { requestedMode: 'auto', fallbackCurrency: 'TZS' },
    );
    assert.equal(incomeRcpt.detectedCategory, 'receipts');
    assert.equal(incomeRcpt.recommendedTargetForm, 'income');
    assert.equal(incomeRcpt.incomeSource, 'commission');
    assert.equal(normalizeIncomeSource('ruzuku'), 'grant_subsidy');

    // Other / Unknown forces manual selection (never silently saved)
    const unknownDoc = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedCategory: 'other_unknown',
        classificationConfidence: 'low',
        classificationReason: 'Handwritten note mentions numbers without clear business direction.',
        notes: 'Amana 45,000 - tarehe 24/11',
        grandTotal: 45000,
      },
      { requestedMode: 'auto', fallbackCurrency: 'TZS' },
    );
    assert.equal(unknownDoc.detectedCategory, 'other_unknown');
    assert.equal(unknownDoc.recommendedTargetForm, 'unassigned');
    assert.equal(unknownDoc.requiresManualCategorySelection, true);
    assert.ok(unknownDoc.missingFields.includes('targetCategory'));
  });

  await test('11. Strict financial & payment evidence enforcement across debts, orders, invoices, and receipts', () => {
    // AI says paid, but explicitly reports no payment proof -> downgraded to unknown with warning
    const noProof = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedCategory: 'invoices',
        invoiceDirection: 'purchase',
        supplierName: 'Bakhresa Flour Ltd',
        paymentStatus: 'paid',
        paymentEvidenceFound: false,
        items: [{ name: 'Unga 25kg', quantity: 5, unitPrice: 38000 }],
      },
      { requestedMode: 'invoice', fallbackCurrency: 'TZS' },
    );
    assert.equal(noProof.paymentStatus, 'unknown');
    assert.equal(noProof.paymentEvidenceFound, false);
    assert.ok(noProof.warnings.some((w) => w.toLowerCase().includes('payment proof')));

    // Ambiguous debt saying "paid" with no payment evidence text -> kept unpaid
    const ambiguousDebt = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedCategory: 'debts',
        debtDirection: 'receivable',
        debtPartyName: 'Salim Bakery',
        debtOriginalAmount: 250000,
        debtOutstandingAmount: 150000,
        debtDueDate: '30/11/2026',
        paymentStatus: 'paid',
        paymentEvidenceFound: undefined,
        paymentEvidenceText: '',
      },
      { requestedMode: 'auto', fallbackCurrency: 'TZS' },
    );
    assert.equal(ambiguousDebt.recommendedTargetForm, 'debt');
    assert.equal(ambiguousDebt.paymentStatus, 'unpaid');
    assert.equal(ambiguousDebt.debtDueDate, '2026-11-30');
    assert.equal(ambiguousDebt.debtOriginalAmount, 250000);
    assert.equal(ambiguousDebt.debtOutstandingAmount, 150000);

    // Order NEVER auto-completes (even if upstream payload asks for 'completed')
    const orderDoc = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedCategory: 'orders',
        customerName: 'Fatma Omar',
        customerPhone: '+255712000111',
        orderStatus: 'completed',
        deliveryAddress: 'Sinza Mori, Dar es Salaam',
        deliveryDate: '27/11/2026',
        deliveryDetails: 'Call before arrival',
        paymentStatus: 'paid',
        items: [{ name: 'Mchele 5kg', quantity: 4, sellingPrice: 15000 }],
      },
      { requestedMode: 'auto', fallbackCurrency: 'TZS' },
    );
    assert.equal(orderDoc.recommendedTargetForm, 'order');
    assert.equal(orderDoc.orderStatus, 'pending');
    assert.equal(orderDoc.paymentStatus, 'unknown');
    assert.equal(orderDoc.deliveryDate, '2026-11-27');
  });

  await test('12. Category switching (changeScanTargetCategory), supplier deduplication, and extended document duplicate check', () => {
    const unknownOrExpense = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedCategory: 'expenses',
        vendorName: 'Tanesco Regional Office',
        expenseTitle: 'Payment Receipt',
        grandTotal: 90000,
        documentNumber: 'REF-INC-77',
        paymentEvidenceFound: true,
        paymentEvidenceText: 'Paid via M-Pesa',
      },
      { requestedMode: 'receipt', fallbackCurrency: 'TZS' },
    );

    const switchedToIncome = changeScanTargetCategory(unknownOrExpense, 'income', SAMPLE_PRODUCTS);
    assert.equal(switchedToIncome.recommendedTargetForm, 'income');
    assert.equal(switchedToIncome.detectedCategory, 'income');
    assert.equal(switchedToIncome.requiresManualCategorySelection, false);
    assert.equal(switchedToIncome.incomePayer, 'Tanesco Regional Office');
    assert.equal(switchedToIncome.grandTotal, 90000);

    const switchedToDebt = changeScanTargetCategory(unknownOrExpense, 'debt', SAMPLE_PRODUCTS);
    assert.equal(switchedToDebt.recommendedTargetForm, 'debt');
    assert.equal(switchedToDebt.debtOriginalAmount, 90000);
    assert.equal(switchedToDebt.debtOutstandingAmount, 90000);

    const suppliers: Supplier[] = [
      {
        id: 'sup_1',
        businessId: 'biz_1',
        ownerId: 'uid_owner',
        createdBy: 'uid_owner',
        name: 'Kilimanjaro Wholesalers',
        category: 'Wholesale',
        phone: '+255 754 111 222',
        email: 'orders@kiliwholesale.co.tz',
        country: 'Tanzania',
        verified: true,
      },
    ];
    assert.equal(
      matchExistingSupplier('Other', '0754111222', '', suppliers).matchedSupplierId,
      'sup_1',
    );
    assert.equal(
      matchExistingSupplier('KILIMANJARO WHOLESALERS', '', '', suppliers).matchReason,
      'name',
    );

    const incomes: Income[] = [
      {
        id: 'inc_1',
        businessId: 'biz_1',
        ownerId: 'uid_owner',
        createdBy: 'uid_owner',
        title: 'Rental Income',
        source: 'rental',
        amount: 500000,
        paymentMethod: 'bank_transfer',
        currency: 'TZS',
        incomeDate: '2026-11-20',
        notes: 'Ref #REF-INC-77',
      },
    ];
    const mOrders: MarketplaceOrder[] = [
      {
        id: 'mo_1',
        businessId: 'biz_1',
        ownerId: 'uid_owner',
        createdBy: 'uid_owner',
        orderNumber: 'ORD-5501',
        listingId: 'lst_1',
        productTitle: 'Mchele 5kg',
        buyerName: 'Ali',
        supplierName: 'Kilimanjaro Wholesalers',
        quantity: 2,
        unitPrice: 15000,
        totalAmount: 30000,
        currency: 'TZS',
        paymentStatus: 'pending',
        orderStatus: 'pending',
        orderDate: '2026-11-24',
      },
    ];
    assert.equal(
      checkDuplicateDocumentReference({
        documentNumber: 'REF-INC-77',
        targetForm: 'income',
        sales: [],
        purchases: [],
        expenses: [],
        incomes,
      }).isDuplicate,
      true,
    );
    assert.equal(
      checkDuplicateDocumentReference({
        documentNumber: 'ORD-5501',
        targetForm: 'order',
        sales: [],
        purchases: [],
        expenses: [],
        marketplaceOrders: mOrders,
      }).isDuplicate,
      true,
    );
  });

  await test('13. commitSmartScanToModule blocks unassigned, saves Orders/Income/Debts/Suppliers accurately, prevents duplicates, and records actor audit tag', async () => {
    const calls: {
      incomes: Array<Record<string, unknown>>;
      suppliers: Array<Record<string, unknown>>;
      debts: Array<Record<string, unknown>>;
      orders: Array<Record<string, unknown>>;
      marketplaceOrders: Array<Record<string, unknown>>;
    } = {
      incomes: [],
      suppliers: [],
      debts: [],
      orders: [],
      marketplaceOrders: [],
    };

    const mockDeps = {
      createIncome: async (input: unknown) => {
        calls.incomes.push(input as Record<string, unknown>);
        return 'inc_created';
      },
      createSupplier: async (input: unknown) => {
        calls.suppliers.push(input as Record<string, unknown>);
        return 'sup_created';
      },
      recordScannedDebt: async (input: unknown) => {
        calls.debts.push(input as Record<string, unknown>);
        return 'debt_created';
      },
      recordScannedOrder: async (input: unknown) => {
        calls.orders.push(input as Record<string, unknown>);
        return 'ord_created';
      },
      createMarketplaceOrder: async (input: unknown) => {
        calls.marketplaceOrders.push(input as Record<string, unknown>);
        return 'mo_created';
      },
      recordSmartScanHistory: async () => 'scan_mock_13',
    };

    // Unassigned must fail cleanly without touching Firestore
    const unassigned = sanitizeAndNormalizeAiExtraction(
      { blurryOrUnreadable: false, detectedCategory: 'other_unknown', notes: 'Note' },
      { requestedMode: 'auto', fallbackCurrency: 'TZS' },
    );
    await assert.rejects(
      () =>
        commitSmartScanToModule({
          extraction: unassigned,
          businessId: 'biz_1',
          ownerId: 'uid_owner',
          actorUid: 'uid_owner',
          actorLabel: 'Asha Owner',
          currency: 'TZS',
          todayBizDate: '2026-11-26',
          existingProducts: SAMPLE_PRODUCTS,
          existingCustomers: SAMPLE_CUSTOMERS,
          deps: mockDeps,
        }),
      /choose the document category/i,
    );

    // Income commit
    const incomeExtraction = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedCategory: 'income',
        incomeTitle: 'Delivery Fee Payout',
        incomeSource: 'service_fee',
        incomePayer: 'Kariakoo Traders',
        grandTotal: 75000,
        paymentMethod: 'mobile_money',
        documentNumber: 'INC-2026-9',
      },
      { requestedMode: 'auto', fallbackCurrency: 'TZS' },
    );
    const incRes = await commitSmartScanToModule({
      extraction: incomeExtraction,
      businessId: 'biz_1',
      ownerId: 'uid_owner',
      actorUid: 'uid_owner',
      actorLabel: 'Asha Owner',
      currency: 'TZS',
      todayBizDate: '2026-11-26',
      existingProducts: SAMPLE_PRODUCTS,
      existingCustomers: SAMPLE_CUSTOMERS,
      deps: mockDeps,
    });
    assert.equal(incRes.targetForm, 'income');
    assert.equal(calls.incomes.length, 1);
    assert.ok(String(calls.incomes[0].notes).includes('Confirmed by Asha Owner'));

    // Debt commit (explicitPaidEvidence must stay false when paymentEvidenceFound is false)
    const debtExtraction = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedCategory: 'debts',
        debtDirection: 'payable',
        debtPartyName: 'Mbeya Grain Depot',
        debtOriginalAmount: 420000,
        debtOutstandingAmount: 220000,
        debtDueDate: '2026-12-10',
        paymentStatus: 'paid',
        paymentEvidenceFound: false,
      },
      { requestedMode: 'auto', fallbackCurrency: 'TZS' },
    );
    await commitSmartScanToModule({
      extraction: debtExtraction,
      businessId: 'biz_1',
      ownerId: 'uid_owner',
      actorUid: 'uid_owner',
      actorLabel: 'Asha Owner',
      currency: 'TZS',
      todayBizDate: '2026-11-26',
      existingProducts: SAMPLE_PRODUCTS,
      existingCustomers: SAMPLE_CUSTOMERS,
      deps: mockDeps,
    });
    assert.equal(calls.debts.length, 1);
    assert.equal(calls.debts[0].direction, 'payable');
    assert.equal(calls.debts[0].explicitPaidEvidence, false);
    assert.equal(calls.debts[0].actorLabel, 'Asha Owner');

    // Order commit (standalone pending order)
    const orderExtraction = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedCategory: 'orders',
        customerName: 'Hassan Mwinyi',
        customerPhone: '+255718333444',
        deliveryAddress: 'Mwenge Tower',
        deliveryDate: '2026-11-28',
        items: [{ name: 'Mchele 5kg', quantity: 3, sellingPrice: 15000 }],
      },
      { requestedMode: 'auto', fallbackCurrency: 'TZS' },
    );
    await commitSmartScanToModule({
      extraction: orderExtraction,
      businessId: 'biz_1',
      ownerId: 'uid_owner',
      actorUid: 'uid_owner',
      actorLabel: 'Asha Owner',
      currency: 'TZS',
      todayBizDate: '2026-11-26',
      existingProducts: SAMPLE_PRODUCTS,
      existingCustomers: SAMPLE_CUSTOMERS,
      deps: mockDeps,
    });
    assert.equal(calls.orders.length, 1);
    assert.equal(calls.orders[0].orderStatus, 'pending');
    assert.equal(calls.orders[0].amountPaid, 0);

    // Order commit linked to a marketplace listing
    const listing: MarketplaceListing = {
      id: 'lst_1',
      businessId: 'biz_1',
      ownerId: 'uid_owner',
      createdBy: 'uid_owner',
      title: 'Mchele 5kg',
      category: 'Grains',
      listingType: 'wholesale',
      unit: 'bag',
      unitPrice: 15000,
      availableQty: 20,
      minOrderQty: 1,
      sellerName: 'Kilimanjaro Wholesalers',
      originCountry: 'Tanzania',
      currency: 'TZS',
      status: 'active',
    };
    await commitSmartScanToModule({
      extraction: orderExtraction,
      businessId: 'biz_1',
      ownerId: 'uid_owner',
      actorUid: 'uid_owner',
      actorLabel: 'Asha Owner',
      currency: 'TZS',
      todayBizDate: '2026-11-26',
      existingProducts: SAMPLE_PRODUCTS,
      existingCustomers: SAMPLE_CUSTOMERS,
      selectedOrderListing: listing,
      deps: mockDeps,
    });
    assert.equal(calls.marketplaceOrders.length, 1);

    // Supplier commit + duplicate supplier guard
    const supExtraction = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedCategory: 'suppliers',
        supplierName: 'Mwanza Foods Co',
        supplierPhone: '+255766100200',
        supplierCategory: 'Wholesale',
        supplierCountry: 'Tanzania',
      },
      { requestedMode: 'auto', fallbackCurrency: 'TZS' },
    );
    const supRes = await commitSmartScanToModule({
      extraction: supExtraction,
      businessId: 'biz_1',
      ownerId: 'uid_owner',
      actorUid: 'uid_owner',
      actorLabel: 'Asha Owner',
      currency: 'TZS',
      todayBizDate: '2026-11-26',
      existingProducts: SAMPLE_PRODUCTS,
      existingCustomers: SAMPLE_CUSTOMERS,
      existingSuppliers: [],
      deps: mockDeps,
    });
    assert.equal(supRes.createdCount, 1);
    assert.equal(calls.suppliers.length, 1);

    await assert.rejects(
      () =>
        commitSmartScanToModule({
          extraction: supExtraction,
          businessId: 'biz_1',
          ownerId: 'uid_owner',
          actorUid: 'uid_owner',
          actorLabel: 'Asha Owner',
          currency: 'TZS',
          todayBizDate: '2026-11-26',
          existingProducts: SAMPLE_PRODUCTS,
          existingCustomers: SAMPLE_CUSTOMERS,
          existingSuppliers: supRes.createdSupplier ? [supRes.createdSupplier] : [],
          deps: mockDeps,
        }),
      /already exists/i,
    );
  });

  await test('14. POST /api/ai/smart-scan returns 200 for readable other_unknown (requiring manual category) and classifies orders/debts', async () => {
    const validBase64 = Buffer.from('fake-scan-bytes').toString('base64');
    let scenario: 'unknown_readable' | 'debt_doc' = 'unknown_readable';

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
        extractWithAiFn: async () => {
          if (scenario === 'unknown_readable') {
            return {
              blurryOrUnreadable: false,
              detectedLanguage: 'sw',
              detectedCategory: 'other_unknown',
              classificationConfidence: 'low',
              classificationReason: 'Note mentions amount only without clear category.',
              requiresManualCategorySelection: true,
              grandTotal: 12000,
              notes: 'Kumbukumbu ya 12,000',
              items: [],
            };
          }
          return {
            blurryOrUnreadable: false,
            detectedLanguage: 'sw',
            detectedCategory: 'debts',
            classificationConfidence: 'high',
            classificationReason: 'Document states Deni la Mteja and due date.',
            debtDirection: 'receivable',
            debtPartyName: 'Bakari Juma',
            debtOriginalAmount: 95000,
            debtOutstandingAmount: 95000,
            debtDueDate: '2026-12-05',
            paymentStatus: 'unpaid',
            paymentEvidenceFound: false,
            items: [],
          };
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      scenario = 'unknown_readable';
      const unknownRes = await fetch(`${baseUrl}/api/ai/smart-scan`, {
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
      assert.equal(unknownRes.status, 200);
      const unknownBody = (await unknownRes.json()) as {
        extraction: {
          detectedCategory: string;
          recommendedTargetForm: string;
          requiresManualCategorySelection: boolean;
        };
      };
      assert.equal(unknownBody.extraction.detectedCategory, 'other_unknown');
      assert.equal(unknownBody.extraction.recommendedTargetForm, 'unassigned');
      assert.equal(unknownBody.extraction.requiresManualCategorySelection, true);

      scenario = 'debt_doc';
      const debtRes = await fetch(`${baseUrl}/api/ai/smart-scan`, {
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
      assert.equal(debtRes.status, 200);
      const debtBody = (await debtRes.json()) as {
        extraction: {
          detectedCategory: string;
          recommendedTargetForm: string;
          debtPartyName: string;
          debtOutstandingAmount: number;
        };
      };
      assert.equal(debtBody.extraction.detectedCategory, 'debts');
      assert.equal(debtBody.extraction.recommendedTargetForm, 'debt');
      assert.equal(debtBody.extraction.debtPartyName, 'Bakari Juma');
      assert.equal(debtBody.extraction.debtOutstandingAmount, 95000);
    });
  });

  await test('15. Smart Scan History records, deduplicates backfill, filters by group & search, and routes to modules', async () => {
    const historyCalls: Array<Record<string, unknown>> = [];
    const mockDepsWithHistory = {
      createIncome: async () => 'inc_hist_1',
      recordSmartScanHistory: async (input: unknown) => {
        historyCalls.push(input as Record<string, unknown>);
        return 'scan_hist_1';
      },
    };

    const incExtraction = sanitizeAndNormalizeAiExtraction(
      {
        blurryOrUnreadable: false,
        detectedCategory: 'income',
        incomeTitle: 'Shop Rent Sublease',
        incomeSource: 'rental',
        incomePayer: 'Zainab Traders',
        grandTotal: 320000,
        paymentMethod: 'bank_transfer',
        documentNumber: 'RENT-102',
        paymentEvidenceFound: true,
        paymentEvidenceText: 'Paid via NMB Bank',
      },
      { requestedMode: 'auto', fallbackCurrency: 'TZS' },
    );

    await commitSmartScanToModule({
      extraction: incExtraction,
      businessId: 'biz_1',
      ownerId: 'uid_owner',
      actorUid: 'uid_owner',
      actorLabel: 'Asha Owner',
      currency: 'TZS',
      todayBizDate: '2026-11-26',
      existingProducts: SAMPLE_PRODUCTS,
      existingCustomers: SAMPLE_CUSTOMERS,
      storedImageUrl: 'https://storage.googleapis.com/nexora-test/scan.jpg',
      deps: mockDepsWithHistory,
    });

    assert.equal(historyCalls.length, 1);
    assert.equal(historyCalls[0].targetForm, 'income');
    assert.equal(historyCalls[0].documentNumber, 'RENT-102');
    assert.equal(historyCalls[0].confirmedBy, 'Asha Owner');
    assert.equal(historyCalls[0].imageUrl, 'https://storage.googleapis.com/nexora-test/scan.jpg');

    const persisted: SmartScanHistoryRecord[] = [
      {
        id: 'scan_hist_1',
        scanId: incExtraction.scanId,
        businessId: 'biz_1',
        ownerId: 'uid_owner',
        createdBy: 'uid_owner',
        detectedCategory: 'income',
        targetForm: 'income',
        title: 'Shop Rent Sublease · Zainab Traders',
        documentNumber: 'RENT-102',
        documentDate: '2026-11-26',
        counterpartyName: 'Zainab Traders',
        summaryText: 'Income recorded',
        totalAmount: 320000,
        currency: 'TZS',
        paymentStatus: 'paid',
        paymentEvidenceFound: true,
        itemCount: 0,
        imageUrl: 'https://storage.googleapis.com/nexora-test/scan.jpg',
        confirmedBy: 'Asha Owner',
        confirmedAtIso: '2026-11-26T10:15:00.000Z',
      },
    ];

    const ledgerIncomes: Income[] = [
      {
        id: 'inc_hist_1',
        businessId: 'biz_1',
        ownerId: 'uid_owner',
        createdBy: 'uid_owner',
        title: 'Shop Rent Sublease',
        source: 'rental',
        amount: 320000,
        payer: 'Zainab Traders',
        paymentMethod: 'bank_transfer',
        currency: 'TZS',
        incomeDate: '2026-11-26',
        notes: 'Ref #RENT-102 · Confirmed by Asha Owner',
      },
    ];

    const backfilledSales: Sale[] = [
      {
        id: 'sale_bf_1',
        businessId: 'biz_1',
        ownerId: 'uid_owner',
        createdBy: 'uid_owner',
        invoiceNumber: 'INV-9001',
        customerName: 'Juma Ally',
        items: [
          {
            productId: 'prod_rice',
            sku: 'RICE-5KG',
            productName: 'Mchele 5kg',
            unit: 'bag',
            quantity: 2,
            unitPrice: 15000,
            costPrice: 12000,
            lineTotal: 30000,
          },
        ],
        subtotal: 30000,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 30000,
        totalCost: 24000,
        amountPaid: 30000,
        balanceDue: 0,
        paymentMethod: 'cash',
        paymentStatus: 'paid',
        currency: 'TZS',
        saleDate: '2026-11-25',
        notes: 'NEXORA SMART SCAN · Confirmed by Musa Staff',
      },
    ];

    const auditLogs: AuditLog[] = [
      {
        id: 'log_1',
        businessId: 'biz_1',
        ownerId: 'uid_owner',
        actorUid: 'uid_owner',
        action: 'SMART_SCAN_INVENTORY_SAVED',
        entityType: 'product',
        entityId: 'prod_rice',
        details: 'Restocked Mchele 5kg ×10 · Confirmed by Asha Owner',
      },
    ];

    const entries = buildSmartScanHistoryEntries({
      smartScans: persisted,
      incomes: ledgerIncomes,
      sales: backfilledSales,
      auditLogs,
      language: 'en',
    });

    // Duplicate income backfill (RENT-102) must be deduplicated against persisted smart_scans record
    assert.equal(entries.length, 3);
    assert.equal(entries[0].id, 'scan_hist_1');
    assert.equal(entries[0].source, 'smart_scans');

    const salesOnly = filterSmartScanHistoryEntries(entries, { group: 'sales_orders', query: '' });
    assert.equal(salesOnly.length, 1);
    assert.equal(salesOnly[0].documentNumber, 'INV-9001');
    assert.equal(salesOnly[0].confirmedBy, 'Musa Staff');

    const searchMatched = filterSmartScanHistoryEntries(entries, { group: 'all', query: 'mchele' });
    assert.equal(searchMatched.length, 2);

    assert.equal(getSmartScanTargetRoute('inventory'), '/inventory');
    assert.equal(getSmartScanTargetRoute('supplier'), '/partners?tab=suppliers');
    assert.equal(getSmartScanTargetRoute('debt'), '/reports');
  });

  await test('16. X-NEXORA-DEBUG: true returns pre-defined valid JSON on /api/ai/scan-stock and /api/ai/smart-scan while enforcing auth & ownership', async () => {
    const validBase64 = Buffer.from('debug-mock-jpeg-bytes').toString('base64');
    let aiCallCount = 0;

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
          aiCallCount += 1;
          throw new Error('Gemini should NOT be called when X-NEXORA-DEBUG: true is set');
        },
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // Unauthenticated debug request must STILL return 401
      const unauthScanStock = await fetch(`${baseUrl}/api/ai/scan-stock`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-NEXORA-DEBUG': 'true',
        },
        body: JSON.stringify({ imageBase64: validBase64, mimeType: 'image/jpeg' }),
      });
      assert.equal(unauthScanStock.status, 401);

      const unauthSmartScan = await fetch(`${baseUrl}/api/ai/smart-scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-NEXORA-DEBUG': 'true',
        },
        body: JSON.stringify({ businessId: 'biz_1', imageBase64: validBase64 }),
      });
      assert.equal(unauthSmartScan.status, 401);

      // Cross-business debug request must STILL return 403
      const crossBizDebug = await fetch(`${baseUrl}/api/ai/smart-scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer attacker-token',
          'X-NEXORA-DEBUG': 'true',
        },
        body: JSON.stringify({ businessId: 'biz_1', imageBase64: validBase64 }),
      });
      assert.equal(crossBizDebug.status, 403);

      // Authenticated /api/ai/scan-stock with X-NEXORA-DEBUG: true returns pre-defined items
      const stockRes = await fetch(`${baseUrl}/api/ai/scan-stock`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner-token',
          'X-NEXORA-DEBUG': 'true',
        },
        body: JSON.stringify({ imageBase64: validBase64, mimeType: 'image/jpeg' }),
      });
      assert.equal(stockRes.status, 200);
      const stockBody = (await stockRes.json()) as {
        items: Array<{ name: string; quantity: number; costPrice: number; sellingPrice: number }>;
        model: string;
        requiresVerification: boolean;
        debugMock?: boolean;
      };
      assert.equal(stockBody.debugMock, true);
      assert.equal(stockBody.model, 'nexora-debug-mock');
      assert.equal(stockBody.requiresVerification, true);
      assert.equal(stockBody.items.length, 2);
      assert.ok(stockBody.items[0].name.length > 0);

      // Authenticated /api/ai/smart-scan with X-NEXORA-DEBUG: true (receipt mode -> sales)
      const receiptRes = await fetch(`${baseUrl}/api/ai/smart-scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner-token',
          'X-NEXORA-DEBUG': 'true',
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
      assert.equal(receiptRes.status, 200);
      const receiptBody = (await receiptRes.json()) as {
        debugMock?: boolean;
        requiresVerification: boolean;
        extraction: {
          model: string;
          detectedCategory: string;
          recommendedTargetForm: string;
          computedGrandTotal: number;
          items: Array<{ name: string }>;
        };
      };
      assert.equal(receiptBody.debugMock, true);
      assert.equal(receiptBody.requiresVerification, true);
      assert.equal(receiptBody.extraction.model, 'nexora-debug-mock');
      assert.equal(receiptBody.extraction.detectedCategory, 'sales');
      assert.equal(receiptBody.extraction.recommendedTargetForm, 'sale');
      assert.equal(receiptBody.extraction.computedGrandTotal, 40500);
      assert.equal(receiptBody.extraction.items.length, 2);

      // Authenticated /api/ai/smart-scan with X-NEXORA-DEBUG: true (product_list mode -> inventory)
      const listRes = await fetch(`${baseUrl}/api/ai/smart-scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner-token',
          'X-NEXORA-DEBUG': 'true',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          mode: 'product_list',
          language: 'en',
          currency: 'TZS',
          imageBase64: validBase64,
          mimeType: 'image/jpeg',
        }),
      });
      assert.equal(listRes.status, 200);
      const listBody = (await listRes.json()) as {
        extraction: {
          detectedCategory: string;
          recommendedTargetForm: string;
          items: Array<{ name: string }>;
        };
      };
      assert.equal(listBody.extraction.detectedCategory, 'inventory');
      assert.equal(listBody.extraction.recommendedTargetForm, 'inventory');
      assert.equal(listBody.extraction.items.length, 2);

      // Authenticated /api/ai/smart-scan with X-NEXORA-DEBUG: true (invoice mode -> purchase)
      const invRes = await fetch(`${baseUrl}/api/ai/smart-scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner-token',
          'X-NEXORA-DEBUG': 'true',
        },
        body: JSON.stringify({
          businessId: 'biz_1',
          mode: 'invoice',
          language: 'en',
          currency: 'TZS',
          imageBase64: validBase64,
          mimeType: 'image/jpeg',
        }),
      });
      assert.equal(invRes.status, 200);
      const invBody = (await invRes.json()) as {
        extraction: {
          detectedCategory: string;
          recommendedTargetForm: string;
          computedGrandTotal: number;
        };
      };
      assert.equal(invBody.extraction.detectedCategory, 'invoices');
      assert.equal(invBody.extraction.recommendedTargetForm, 'purchase');
      assert.equal(invBody.extraction.computedGrandTotal, 94000);
      assert.equal(aiCallCount, 0);
    });
  });

  console.log(`\nALL ${passed} NEXORA SMART SCAN TESTS PASSED.`);
}

void runSmartScanTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
