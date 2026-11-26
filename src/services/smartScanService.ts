import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { storage } from '../lib/firebase';
import { optimizeImageForUpload } from '../lib/imageOptimizer';
import { roundCurrency } from '../lib/format';
import {
  adjustProductStock,
  createCustomer,
  createExpense,
  createIncome,
  createMarketplaceOrder,
  createProduct,
  createPurchase,
  createSmartScanHistoryRecord,
  createSupplier,
  receivePurchaseAtomic,
  recordSaleAtomic,
  recordScannedDebt,
  recordScannedOrder,
  updateCustomer,
  updateSupplier,
} from './firestoreService';
import { formatSmartScanItemsSummary } from '../../shared/smartScanHistory';
import {
  attachCatalogMatches,
  matchExistingCustomer,
  matchExistingSupplier,
  recalculateScanTotals,
  toExpensePaymentMethod,
  type SmartScanExtractionResult,
  type SmartScanMode,
  type SmartScanTargetForm,
} from '../../shared/smartScanEngine';
import type {
  Customer,
  MarketplaceListing,
  Product,
  Supplier,
  SupportedCurrency,
} from '../types/domain';

export interface PreparedScanImage {
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  blob: Blob;
  originalBytes: number;
  optimizedBytes: number;
}

const MAX_BASE64_CHARS = 1_800_000; // ~1.35MB binary cap for fast Android & Vercel upload

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to encode image.'));
    reader.readAsDataURL(blob);
  });
}

export async function prepareSmartScanImage(file: File): Promise<PreparedScanImage> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Unsupported image format. Please use JPG, PNG, or WEBP.');
  }

  let optimized = await optimizeImageForUpload(file, {
    maxDimension: 1400,
    quality: 0.8,
    preferWebp: false,
  });

  let dataUrl = await blobToDataUrl(optimized.blob);
  let base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';

  // Re-compress more aggressively for very large photos on low-bandwidth Android connections
  if (base64.length > MAX_BASE64_CHARS) {
    optimized = await optimizeImageForUpload(file, {
      maxDimension: 1080,
      quality: 0.68,
      preferWebp: false,
    });
    dataUrl = await blobToDataUrl(optimized.blob);
    base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
  }

  const mimeType: PreparedScanImage['mimeType'] =
    optimized.mimeType === 'image/png'
      ? 'image/png'
      : optimized.mimeType === 'image/webp'
        ? 'image/webp'
        : 'image/jpeg';

  return {
    dataUrl,
    base64,
    mimeType,
    blob: optimized.blob,
    originalBytes: optimized.originalBytes,
    optimizedBytes: optimized.optimizedBytes,
  };
}

export interface StoredScanImageRef {
  storagePath: string;
  downloadUrl: string;
}

export async function uploadSmartScanImageToStorage(params: {
  uid: string;
  businessId: string;
  scanId: string;
  blob: Blob;
  mimeType: PreparedScanImage['mimeType'];
}): Promise<StoredScanImageRef> {
  const ext =
    params.mimeType === 'image/png' ? 'png' : params.mimeType === 'image/webp' ? 'webp' : 'jpg';
  const safeScanId = params.scanId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `scan_${Date.now()}`;
  const storagePath = `smart_scans/${params.uid}/${params.businessId}/${safeScanId}.${ext}`;
  const objectRef = ref(storage, storagePath);
  await uploadBytes(objectRef, params.blob, {
    contentType: params.mimeType,
    cacheControl: 'private, max-age=3600',
  });
  const downloadUrl = await getDownloadURL(objectRef);
  return { storagePath, downloadUrl };
}

export async function deleteSmartScanImageFromStorage(storagePath: string): Promise<void> {
  if (!storagePath.startsWith('smart_scans/')) return;
  const objectRef = ref(storage, storagePath);
  await deleteObject(objectRef);
}

export async function requestSmartScanExtraction(params: {
  idToken: string;
  businessId: string;
  imageBase64: string;
  mimeType: PreparedScanImage['mimeType'];
  mode: SmartScanMode;
  language: 'en' | 'sw';
  currency: SupportedCurrency;
  products: Product[];
}): Promise<SmartScanExtractionResult> {
  const res = await fetch('/api/ai/smart-scan', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({
      businessId: params.businessId,
      mode: params.mode,
      language: params.language,
      currency: params.currency,
      imageBase64: params.imageBase64,
      mimeType: params.mimeType,
    }),
  });

  const payload = (await res.json().catch(() => null)) as {
    extraction?: SmartScanExtractionResult;
    error?: string;
    blurryOrUnreadable?: boolean;
  } | null;

  if (!res.ok || !payload?.extraction) {
    const fallbackStatusError =
      res.status === 413
        ? params.language === 'sw'
          ? 'Picha ni kubwa mno kupakiwa. Tafadhali kata au piga picha ya karibu zaidi.'
          : 'Image file is too large for upload. Please crop closer or retake the photo.'
        : res.status === 502 || res.status === 504
          ? params.language === 'sw'
            ? 'Muda wa kusubiri huduma ya AI OCR umeisha. Tafadhali jaribu tena.'
            : 'OCR request timed out on the server. Please retry.'
          : params.language === 'sw'
            ? 'Imeshindwa kusoma nyaraka hii. Tafadhali jaribu tena.'
            : 'Unable to extract fields from this image. Please try again.';
    throw new Error(payload?.error || fallbackStatusError);
  }

  return attachCatalogMatches(recalculateScanTotals(payload.extraction), params.products);
}

export interface CommitSmartScanDeps {
  createProduct: typeof createProduct;
  adjustProductStock: typeof adjustProductStock;
  createPurchase: typeof createPurchase;
  receivePurchaseAtomic: typeof receivePurchaseAtomic;
  recordSaleAtomic: typeof recordSaleAtomic;
  createExpense: typeof createExpense;
  createIncome: typeof createIncome;
  createCustomer: typeof createCustomer;
  updateCustomer: typeof updateCustomer;
  createSupplier: typeof createSupplier;
  updateSupplier: typeof updateSupplier;
  createMarketplaceOrder: typeof createMarketplaceOrder;
  recordScannedDebt: typeof recordScannedDebt;
  recordScannedOrder: typeof recordScannedOrder;
  recordSmartScanHistory: typeof createSmartScanHistoryRecord;
}

export interface CommitSmartScanOptions {
  extraction: SmartScanExtractionResult;
  businessId: string;
  ownerId: string;
  actorUid: string;
  actorLabel?: string;
  currency: SupportedCurrency;
  todayBizDate: string;
  existingProducts: Product[];
  existingCustomers: Customer[];
  existingSuppliers?: Supplier[];
  selectedOrderListing?: MarketplaceListing;
  storedImageUrl?: string;
  receivePurchaseImmediately?: boolean;
  autoCreateMissingSaleProducts?: boolean;
  updateMatchedCustomer?: boolean;
  updateMatchedSupplier?: boolean;
  deps?: Partial<CommitSmartScanDeps>;
}

export interface CommitSmartScanSummary {
  targetForm: SmartScanTargetForm;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  summaryText: string;
  createdProducts?: Product[];
  updatedProductQuantities?: Record<string, number>;
  createdCustomer?: Customer;
  createdSupplier?: Supplier;
}

function buildGeneratedSku(name: string): string {
  const prefix = name
    .trim()
    .slice(0, 4)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, 'X')
    .padEnd(2, 'X');
  return `SCN-${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
}

function appendConfirmedNote(base: string | undefined, actorLabel: string): string {
  const clean = (base || '').trim();
  const auditTag = `Confirmed by ${actorLabel}`;
  if (!clean) return auditTag;
  return `${clean} · ${auditTag}`.slice(0, 500);
}

export async function commitSmartScanToModule(
  opts: CommitSmartScanOptions,
): Promise<CommitSmartScanSummary> {
  const normalized = recalculateScanTotals(opts.extraction);
  const target = normalized.recommendedTargetForm;

  if (target === 'unassigned') {
    throw new Error(
      'Please choose the document category and target NEXORA form before saving.',
    );
  }

  const writers: CommitSmartScanDeps = {
    createProduct,
    adjustProductStock,
    createPurchase,
    receivePurchaseAtomic,
    recordSaleAtomic,
    createExpense,
    createIncome,
    createCustomer,
    updateCustomer,
    createSupplier,
    updateSupplier,
    createMarketplaceOrder,
    recordScannedDebt,
    recordScannedOrder,
    recordSmartScanHistory: createSmartScanHistoryRecord,
    ...opts.deps,
  };

  const selectedItems = normalized.items.filter((i) => i.selected && i.name.trim());
  const docDate = normalized.documentDate || opts.todayBizDate;
  const actorLabel = opts.actorLabel?.trim() || opts.actorUid;
  const productById = new Map<string, Product>(opts.existingProducts.map((p) => [p.id, p]));

  const resolveHistoryCounterparty = (): string | undefined => {
    if (target === 'purchase' || target === 'supplier') {
      return normalized.supplierName.trim() || normalized.vendorName.trim() || undefined;
    }
    if (target === 'sale' || target === 'order' || target === 'customer') {
      return normalized.customerName.trim() || undefined;
    }
    if (target === 'expense') {
      return normalized.vendorName.trim() || normalized.supplierName.trim() || undefined;
    }
    if (target === 'income') {
      return normalized.incomePayer.trim() || normalized.customerName.trim() || undefined;
    }
    if (target === 'debt') {
      return (
        normalized.debtPartyName.trim() ||
        normalized.customerName.trim() ||
        normalized.supplierName.trim() ||
        undefined
      );
    }
    return normalized.supplierName.trim() || normalized.customerName.trim() || undefined;
  };

  const resolveHistoryTitle = (fallbackSummary: string): string => {
    const party = resolveHistoryCounterparty();
    const docRef = normalized.documentNumber.trim();
    if (target === 'expense' && normalized.expenseTitle.trim()) {
      return party ? `${normalized.expenseTitle.trim()} · ${party}` : normalized.expenseTitle.trim();
    }
    if (target === 'income' && normalized.incomeTitle.trim()) {
      return party ? `${normalized.incomeTitle.trim()} · ${party}` : normalized.incomeTitle.trim();
    }
    if (party && docRef) return `${party} · ${docRef}`;
    if (party) return party;
    if (selectedItems.length > 0) {
      return selectedItems.length === 1
        ? selectedItems[0].name.trim()
        : `${selectedItems[0].name.trim()} +${selectedItems.length - 1}`;
    }
    if (docRef) return `Document #${docRef}`;
    return fallbackSummary;
  };

  const resolveHistoryAmount = (): number => {
    if (target === 'debt') {
      return roundCurrency(
        normalized.debtOutstandingAmount ??
          normalized.debtOriginalAmount ??
          normalized.grandTotal ??
          normalized.computedGrandTotal ??
          0,
      );
    }
    if (target === 'expense' || target === 'income') {
      return roundCurrency(normalized.grandTotal ?? normalized.computedGrandTotal ?? 0);
    }
    if (target === 'customer' || target === 'supplier') {
      return 0;
    }
    return roundCurrency(normalized.computedGrandTotal || normalized.grandTotal || 0);
  };

  const persistScanHistory = async (summary: CommitSmartScanSummary): Promise<CommitSmartScanSummary> => {
    if (summary.targetForm === 'unassigned') return summary;
    try {
      await writers.recordSmartScanHistory({
        scanId: normalized.scanId,
        businessId: opts.businessId,
        ownerId: opts.ownerId,
        actorUid: opts.actorUid,
        detectedCategory: normalized.detectedCategory,
        targetForm: summary.targetForm,
        title: resolveHistoryTitle(summary.summaryText),
        documentNumber: normalized.documentNumber.trim() || undefined,
        documentDate: docDate,
        counterpartyName: resolveHistoryCounterparty(),
        summaryText: summary.summaryText,
        totalAmount: resolveHistoryAmount(),
        currency: opts.currency,
        paymentStatus: normalized.paymentStatus,
        paymentEvidenceFound: normalized.paymentEvidenceFound,
        itemCount: selectedItems.length,
        itemsSummary: formatSmartScanItemsSummary(selectedItems),
        imageUrl: opts.storedImageUrl,
        confirmedBy: actorLabel,
        confirmedAtIso: new Date().toISOString(),
        notes: normalized.notes.trim() || undefined,
      });
    } catch {
      // History metadata write is secondary; never fail a confirmed primary ledger write
    }
    return summary;
  };

  if (target === 'inventory') {
    if (selectedItems.length === 0) {
      throw new Error('Select at least one valid product row before saving.');
    }
    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const createdProducts: Product[] = [];
    const updatedProductQuantities: Record<string, number> = {};

    for (const row of selectedItems) {
      const qty = Math.max(0, roundCurrency(row.quantity ?? 0));
      const cost = Math.max(0, roundCurrency(row.costPrice ?? row.unitPrice ?? 0));
      const sell = Math.max(0, roundCurrency(row.sellingPrice ?? row.unitPrice ?? cost));

      if (row.matchedProductId && row.duplicateAction === 'skip') {
        skippedCount += 1;
        continue;
      }

      if (row.matchedProductId && row.duplicateAction === 'restock') {
        const existing = productById.get(row.matchedProductId);
        if (existing) {
          const nextQty = roundCurrency(existing.quantity + qty);
          await writers.adjustProductStock(
            existing,
            nextQty,
            `NEXORA SMART SCAN stock update (${normalized.documentNumber || normalized.scanId}) · Confirmed by ${actorLabel}`,
            opts.actorUid,
          );
          updatedProductQuantities[existing.id] = nextQty;
          productById.set(existing.id, { ...existing, quantity: nextQty });
          updatedCount += 1;
          continue;
        }
      }

      const sku = row.sku.trim() || buildGeneratedSku(row.name);
      const newProdId = await writers.createProduct({
        businessId: opts.businessId,
        ownerId: opts.ownerId,
        actorUid: opts.actorUid,
        sku,
        name: row.name.trim(),
        category: row.category.trim() || 'General',
        unit: row.unit.trim() || 'pcs',
        costPrice: cost,
        sellingPrice: sell,
        quantity: qty,
        minStockLevel: 5,
        supplierName: normalized.supplierName || undefined,
      });
      const createdProd: Product = {
        id: newProdId,
        businessId: opts.businessId,
        ownerId: opts.ownerId,
        createdBy: opts.actorUid,
        sku,
        name: row.name.trim(),
        category: row.category.trim() || 'General',
        unit: row.unit.trim() || 'pcs',
        costPrice: cost,
        sellingPrice: sell,
        quantity: qty,
        minStockLevel: 5,
        supplierName: normalized.supplierName || undefined,
        status: 'active',
      };
      createdProducts.push(createdProd);
      productById.set(newProdId, createdProd);
      createdCount += 1;
    }

    return persistScanHistory({
      targetForm: 'inventory',
      createdCount,
      updatedCount,
      skippedCount,
      summaryText: `${createdCount} created, ${updatedCount} restocked, ${skippedCount} skipped`,
      createdProducts,
      updatedProductQuantities,
    });
  }

  if (target === 'purchase') {
    if (selectedItems.length === 0) {
      throw new Error('At least one purchased item is required.');
    }
    const supplier = normalized.supplierName.trim() || normalized.vendorName.trim() || 'Scanned Supplier';
    // Strict financial rule: only mark paid when explicit payment proof exists
    const purchasePaidStatus: 'paid' | 'unpaid' =
      normalized.paymentStatus === 'paid' && normalized.paymentEvidenceFound
        ? 'paid'
        : 'unpaid';

    let createdCount = 0;
    let updatedCount = 0;
    const createdProducts: Product[] = [];
    const updatedProductQuantities: Record<string, number> = {};

    for (const row of selectedItems) {
      const qty = Math.max(0.01, roundCurrency(row.quantity ?? 1));
      const unitCost = Math.max(0, roundCurrency(row.costPrice ?? row.unitPrice ?? 0));
      let product = row.matchedProductId ? productById.get(row.matchedProductId) : undefined;

      if (!product) {
        const sku = row.sku.trim() || buildGeneratedSku(row.name);
        const newProdId = await writers.createProduct({
          businessId: opts.businessId,
          ownerId: opts.ownerId,
          actorUid: opts.actorUid,
          sku,
          name: row.name.trim(),
          category: row.category.trim() || 'General',
          unit: row.unit.trim() || 'pcs',
          costPrice: unitCost,
          sellingPrice: Math.max(unitCost, roundCurrency(row.sellingPrice ?? unitCost)),
          quantity: 0,
          minStockLevel: 5,
          supplierName: supplier,
        });
        product = {
          id: newProdId,
          businessId: opts.businessId,
          ownerId: opts.ownerId,
          createdBy: opts.actorUid,
          sku,
          name: row.name.trim(),
          category: row.category.trim() || 'General',
          unit: row.unit.trim() || 'pcs',
          costPrice: unitCost,
          sellingPrice: Math.max(unitCost, roundCurrency(row.sellingPrice ?? unitCost)),
          quantity: 0,
          minStockLevel: 5,
          supplierName: supplier,
          status: 'active',
        };
        createdProducts.push(product);
        productById.set(product.id, product);
      }

      const poId = await writers.createPurchase({
        businessId: opts.businessId,
        ownerId: opts.ownerId,
        actorUid: opts.actorUid,
        supplierName: supplier,
        product,
        quantity: qty,
        unitCost,
        paymentStatus: purchasePaidStatus,
        currency: opts.currency,
        purchaseDate: docDate,
        notes: appendConfirmedNote(
          [
            normalized.documentNumber ? `Invoice #${normalized.documentNumber}` : '',
            normalized.notes,
          ]
            .filter(Boolean)
            .join(' · '),
          actorLabel,
        ),
      });

      if (opts.receivePurchaseImmediately) {
        await writers.receivePurchaseAtomic(
          {
            id: poId,
            businessId: opts.businessId,
            ownerId: opts.ownerId,
            createdBy: opts.actorUid,
            orderNumber: normalized.documentNumber || poId,
            supplierName: supplier,
            productId: product.id,
            productName: product.name,
            quantity: qty,
            unitCost,
            totalCost: roundCurrency(qty * unitCost),
            paymentStatus: purchasePaidStatus,
            status: 'ordered',
            currency: opts.currency,
            purchaseDate: docDate,
          },
          product,
          opts.actorUid,
        );
        const nextQty = roundCurrency(product.quantity + qty);
        product = { ...product, quantity: nextQty };
        productById.set(product.id, product);
        updatedProductQuantities[product.id] = nextQty;
        updatedCount += 1;
      }
      createdCount += 1;
    }

    return persistScanHistory({
      targetForm: 'purchase',
      createdCount,
      updatedCount,
      skippedCount: 0,
      summaryText: `${createdCount} purchase order(s) created`,
      createdProducts,
      updatedProductQuantities,
    });
  }

  if (target === 'sale') {
    if (selectedItems.length === 0) {
      throw new Error('At least one sold item is required to record a sale.');
    }
    const saleItems: Array<{ product: Product; quantity: number; unitPrice: number }> = [];
    const createdProducts: Product[] = [];
    const updatedProductQuantities: Record<string, number> = {};

    for (const row of selectedItems) {
      const qty = Math.max(0.01, roundCurrency(row.quantity ?? 1));
      const unitPrice = Math.max(0, roundCurrency(row.sellingPrice ?? row.unitPrice ?? 0));
      let product = row.matchedProductId ? productById.get(row.matchedProductId) : undefined;

      if (!product) {
        if (!opts.autoCreateMissingSaleProducts) {
          throw new Error(
            `Product "${row.name}" is not linked to an inventory item. Link it or enable auto-add before saving.`,
          );
        }
        const sku = row.sku.trim() || buildGeneratedSku(row.name);
        const newId = await writers.createProduct({
          businessId: opts.businessId,
          ownerId: opts.ownerId,
          actorUid: opts.actorUid,
          sku,
          name: row.name.trim(),
          category: row.category.trim() || 'General',
          unit: row.unit.trim() || 'pcs',
          costPrice: Math.max(0, roundCurrency(row.costPrice ?? unitPrice)),
          sellingPrice: unitPrice,
          quantity: qty,
          minStockLevel: 5,
        });
        product = {
          id: newId,
          businessId: opts.businessId,
          ownerId: opts.ownerId,
          createdBy: opts.actorUid,
          sku,
          name: row.name.trim(),
          category: row.category.trim() || 'General',
          unit: row.unit.trim() || 'pcs',
          costPrice: Math.max(0, roundCurrency(row.costPrice ?? unitPrice)),
          sellingPrice: unitPrice,
          quantity: qty,
          minStockLevel: 5,
          status: 'active',
        };
        createdProducts.push(product);
        productById.set(product.id, product);
      }

      saleItems.push({ product, quantity: qty, unitPrice });
      updatedProductQuantities[product.id] = Math.max(
        0,
        roundCurrency(product.quantity - qty),
      );
    }

    const totalVal = normalized.computedGrandTotal || normalized.grandTotal || 0;
    const paidVal =
      normalized.paymentStatus === 'paid' && normalized.paymentEvidenceFound
        ? totalVal
        : normalized.paymentStatus === 'partial'
          ? roundCurrency(totalVal / 2)
          : 0;

    await writers.recordSaleAtomic({
      businessId: opts.businessId,
      ownerId: opts.ownerId,
      actorUid: opts.actorUid,
      customerName: normalized.customerName.trim() || 'Walk-in Customer',
      customerPhone: normalized.customerPhone.trim() || undefined,
      items: saleItems,
      taxRate: 0,
      discountAmount: Math.max(0, roundCurrency(normalized.discountAmount ?? 0)),
      amountPaid: paidVal,
      paymentMethod: normalized.paymentMethod,
      currency: opts.currency,
      saleDate: docDate,
      notes: appendConfirmedNote(
        [
          normalized.documentNumber ? `Scanned Receipt #${normalized.documentNumber}` : '',
          normalized.notes,
        ]
          .filter(Boolean)
          .join(' · '),
        actorLabel,
      ),
    });

    return persistScanHistory({
      targetForm: 'sale',
      createdCount: 1,
      updatedCount: 0,
      skippedCount: 0,
      summaryText: 'Sale recorded',
      createdProducts,
      updatedProductQuantities,
    });
  }

  if (target === 'order') {
    const cleanCustomer = normalized.customerName.trim();
    if (!cleanCustomer) {
      throw new Error('Customer name is required to record an order.');
    }
    const orderTotal = roundCurrency(
      normalized.computedGrandTotal || normalized.grandTotal || 0,
    );
    if (selectedItems.length === 0 && orderTotal <= 0) {
      throw new Error('Add at least one order item or a positive order total before saving.');
    }

    if (opts.selectedOrderListing) {
      const qty = Math.max(1, roundCurrency(selectedItems[0]?.quantity ?? 1));
      await writers.createMarketplaceOrder({
        businessId: opts.businessId,
        ownerId: opts.ownerId,
        actorUid: opts.actorUid,
        listing: opts.selectedOrderListing,
        buyerName: cleanCustomer,
        quantity: qty,
        currency: opts.currency,
        orderDate: docDate,
      });
      return persistScanHistory({
        targetForm: 'order',
        createdCount: 1,
        updatedCount: 0,
        skippedCount: 0,
        summaryText: `Marketplace order for "${cleanCustomer}" created (pending)`,
      });
    }

    const orderItems = selectedItems.map((row) => ({
      productId: row.matchedProductId,
      name: row.name.trim(),
      sku: row.sku.trim() || undefined,
      quantity: Math.max(0.01, roundCurrency(row.quantity ?? 1)),
      unitPrice: Math.max(
        0,
        roundCurrency(row.sellingPrice ?? row.unitPrice ?? row.costPrice ?? 0),
      ),
    }));

    // Strict accuracy: Orders NEVER automatically complete/settle unless explicit deposit evidence
    const paidDeposit =
      normalized.paymentStatus === 'paid' && normalized.paymentEvidenceFound
        ? orderTotal
        : normalized.paymentStatus === 'partial' && normalized.paymentEvidenceFound
          ? roundCurrency(orderTotal / 2)
          : 0;

    await writers.recordScannedOrder({
      businessId: opts.businessId,
      ownerId: opts.ownerId,
      actorUid: opts.actorUid,
      actorLabel,
      customerName: cleanCustomer,
      customerPhone: normalized.customerPhone.trim() || undefined,
      orderNumber: normalized.documentNumber.trim() || undefined,
      items: orderItems,
      fallbackTotalAmount: orderTotal,
      taxAmount: Math.max(0, roundCurrency(normalized.taxAmount ?? 0)),
      discountAmount: Math.max(0, roundCurrency(normalized.discountAmount ?? 0)),
      paymentMethod: normalized.paymentMethod,
      amountPaid: paidDeposit,
      currency: opts.currency,
      orderDate: docDate,
      orderStatus: normalized.orderStatus === 'cancelled' ? 'cancelled' : 'pending',
      deliveryAddress: normalized.deliveryAddress.trim() || undefined,
      deliveryDate: normalized.deliveryDate.trim() || undefined,
      deliveryDetails: normalized.deliveryDetails.trim() || undefined,
      notes: normalized.notes.trim() || undefined,
    });

    return persistScanHistory({
      targetForm: 'order',
      createdCount: 1,
      updatedCount: 0,
      skippedCount: 0,
      summaryText: `Order for "${cleanCustomer}" saved (pending)`,
    });
  }

  if (target === 'expense') {
    const amount = roundCurrency(normalized.grandTotal ?? normalized.computedGrandTotal ?? 0);
    if (amount <= 0) {
      throw new Error('Expense amount must be greater than zero.');
    }
    const title =
      normalized.expenseTitle.trim() ||
      (normalized.vendorName.trim() ? `${normalized.vendorName.trim()} Receipt` : 'Scanned Expense');

    await writers.createExpense({
      businessId: opts.businessId,
      ownerId: opts.ownerId,
      actorUid: opts.actorUid,
      title,
      category: normalized.expenseCategory,
      amount,
      vendor: normalized.vendorName.trim() || undefined,
      paymentMethod: toExpensePaymentMethod(normalized.paymentMethod),
      reference: normalized.documentNumber.trim() || undefined,
      currency: opts.currency,
      expenseDate: docDate,
      notes: appendConfirmedNote(normalized.notes, actorLabel),
    });

    return persistScanHistory({
      targetForm: 'expense',
      createdCount: 1,
      updatedCount: 0,
      skippedCount: 0,
      summaryText: `Expense "${title}" saved`,
    });
  }

  if (target === 'income') {
    const amount = roundCurrency(normalized.grandTotal ?? normalized.computedGrandTotal ?? 0);
    if (amount <= 0) {
      throw new Error('Income amount must be greater than zero.');
    }
    const title =
      normalized.incomeTitle.trim() ||
      (normalized.incomePayer.trim()
        ? `Income from ${normalized.incomePayer.trim()}`
        : 'Scanned Income');

    await writers.createIncome({
      businessId: opts.businessId,
      ownerId: opts.ownerId,
      actorUid: opts.actorUid,
      title,
      source: normalized.incomeSource,
      amount,
      payer: normalized.incomePayer.trim() || undefined,
      paymentMethod: toExpensePaymentMethod(normalized.paymentMethod),
      currency: opts.currency,
      incomeDate: docDate,
      notes: appendConfirmedNote(
        [
          normalized.documentNumber ? `Ref #${normalized.documentNumber}` : '',
          normalized.notes,
        ]
          .filter(Boolean)
          .join(' · '),
        actorLabel,
      ),
    });

    return persistScanHistory({
      targetForm: 'income',
      createdCount: 1,
      updatedCount: 0,
      skippedCount: 0,
      summaryText: `Income "${title}" saved`,
    });
  }

  if (target === 'debt') {
    const partyName =
      normalized.debtPartyName.trim() ||
      (normalized.debtDirection === 'payable'
        ? normalized.supplierName.trim() || normalized.vendorName.trim()
        : normalized.customerName.trim());
    if (!partyName) {
      throw new Error('Debtor or creditor name is required to record a debt.');
    }
    const originalAmt = roundCurrency(
      normalized.debtOriginalAmount ?? normalized.grandTotal ?? normalized.computedGrandTotal ?? 0,
    );
    if (originalAmt <= 0) {
      throw new Error('Original debt amount must be greater than zero.');
    }
    const outstandingAmt = roundCurrency(
      normalized.debtOutstandingAmount ?? originalAmt,
    );

    await writers.recordScannedDebt({
      businessId: opts.businessId,
      ownerId: opts.ownerId,
      actorUid: opts.actorUid,
      actorLabel,
      direction: normalized.debtDirection,
      partyName,
      partyPhone:
        normalized.debtDirection === 'payable'
          ? normalized.supplierPhone.trim() || undefined
          : normalized.customerPhone.trim() || undefined,
      originalAmount: originalAmt,
      outstandingAmount: outstandingAmt,
      debtDate: docDate,
      dueDate: normalized.debtDueDate.trim() || undefined,
      description: normalized.debtDescription.trim() || normalized.notes.trim() || undefined,
      currency: opts.currency,
      explicitPaidEvidence:
        normalized.paymentStatus === 'paid' && normalized.paymentEvidenceFound,
    });

    return persistScanHistory({
      targetForm: 'debt',
      createdCount: 1,
      updatedCount: 0,
      skippedCount: 0,
      summaryText: `${normalized.debtDirection === 'payable' ? 'Payable' : 'Receivable'} debt for "${partyName}" recorded`,
    });
  }

  if (target === 'supplier') {
    const cleanSupName = normalized.supplierName.trim() || normalized.vendorName.trim();
    if (!cleanSupName) {
      throw new Error('Supplier name is required.');
    }
    const existingSuppliers = opts.existingSuppliers || [];
    const existingSupMatch = matchExistingSupplier(
      cleanSupName,
      normalized.supplierPhone,
      normalized.supplierEmail,
      existingSuppliers,
    );
    if (existingSupMatch.matchedSupplierId) {
      const existingSup = existingSuppliers.find(
        (s) => s.id === existingSupMatch.matchedSupplierId,
      );
      if (existingSup && opts.updateMatchedSupplier) {
        await writers.updateSupplier(existingSup, {
          name: cleanSupName,
          category: normalized.supplierCategory.trim() || existingSup.category || 'Wholesale',
          phone: normalized.supplierPhone.trim() || existingSup.phone,
          email: normalized.supplierEmail.trim() || existingSup.email,
          country: normalized.supplierCountry.trim() || existingSup.country,
          verified: existingSup.verified,
        });
        return persistScanHistory({
          targetForm: 'supplier',
          createdCount: 0,
          updatedCount: 1,
          skippedCount: 0,
          summaryText: `Updated existing supplier "${existingSup.name}"`,
        });
      }
      throw new Error(`Supplier "${existingSupMatch.matchedSupplierName}" already exists.`);
    }

    const newSupId = await writers.createSupplier({
      businessId: opts.businessId,
      ownerId: opts.ownerId,
      actorUid: opts.actorUid,
      name: cleanSupName,
      category: normalized.supplierCategory.trim() || 'Wholesale',
      phone: normalized.supplierPhone.trim() || undefined,
      email: normalized.supplierEmail.trim() || undefined,
      country: normalized.supplierCountry.trim() || undefined,
      verified: false,
    });

    return persistScanHistory({
      targetForm: 'supplier',
      createdCount: 1,
      updatedCount: 0,
      skippedCount: 0,
      summaryText: `Supplier "${cleanSupName}" created`,
      createdSupplier: {
        id: newSupId,
        businessId: opts.businessId,
        ownerId: opts.ownerId,
        createdBy: opts.actorUid,
        name: cleanSupName,
        category: normalized.supplierCategory.trim() || 'Wholesale',
        phone: normalized.supplierPhone.trim() || undefined,
        email: normalized.supplierEmail.trim() || undefined,
        country: normalized.supplierCountry.trim() || undefined,
        verified: false,
      },
    });
  }

  // customer
  const cleanName = normalized.customerName.trim();
  if (!cleanName) {
    throw new Error('Customer name is required.');
  }
  const existingMatch = matchExistingCustomer(
    cleanName,
    normalized.customerPhone,
    normalized.customerEmail,
    opts.existingCustomers,
  );
  if (existingMatch.matchedCustomerId) {
    const existingCust = opts.existingCustomers.find((c) => c.id === existingMatch.matchedCustomerId);
    if (existingCust && opts.updateMatchedCustomer) {
      await writers.updateCustomer(existingCust, {
        name: cleanName,
        phone: normalized.customerPhone.trim() || existingCust.phone,
        email: normalized.customerEmail.trim() || existingCust.email,
        location: normalized.customerLocation.trim() || existingCust.location,
        creditLimit: existingCust.creditLimit ?? 0,
      });
      return persistScanHistory({
        targetForm: 'customer',
        createdCount: 0,
        updatedCount: 1,
        skippedCount: 0,
        summaryText: `Updated existing customer "${existingCust.name}"`,
      });
    }
    throw new Error(`Customer "${existingMatch.matchedCustomerName}" already exists.`);
  }

  const newCustomerId = await writers.createCustomer({
    businessId: opts.businessId,
    ownerId: opts.ownerId,
    actorUid: opts.actorUid,
    name: cleanName,
    phone: normalized.customerPhone.trim() || undefined,
    email: normalized.customerEmail.trim() || undefined,
    location: normalized.customerLocation.trim() || undefined,
    creditLimit: 0,
  });

  return persistScanHistory({
    targetForm: 'customer',
    createdCount: 1,
    updatedCount: 0,
    skippedCount: 0,
    summaryText: `Customer "${cleanName}" created`,
    createdCustomer: {
      id: newCustomerId,
      businessId: opts.businessId,
      ownerId: opts.ownerId,
      createdBy: opts.actorUid,
      name: cleanName,
      phone: normalized.customerPhone.trim() || undefined,
      email: normalized.customerEmail.trim() || undefined,
      location: normalized.customerLocation.trim() || undefined,
      creditLimit: 0,
    },
  });
}

const SMART_SCAN_HANDOFF_KEY = 'nexora_smart_scan_handoff_v1';

export function saveSmartScanHandoff(
  businessId: string,
  extraction: SmartScanExtractionResult,
): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(
      `${SMART_SCAN_HANDOFF_KEY}_${businessId}`,
      JSON.stringify(extraction),
    );
  } catch {
    // Ignore storage quota issues
  }
}

export function consumeSmartScanHandoff(
  businessId: string,
): SmartScanExtractionResult | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(`${SMART_SCAN_HANDOFF_KEY}_${businessId}`);
    if (!raw) return null;
    window.sessionStorage.removeItem(`${SMART_SCAN_HANDOFF_KEY}_${businessId}`);
    return JSON.parse(raw) as SmartScanExtractionResult;
  } catch {
    return null;
  }
}
