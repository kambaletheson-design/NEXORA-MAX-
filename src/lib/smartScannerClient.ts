import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db } from './firebase';
import { generateEntityId, roundCurrency, todayIsoDate } from './format';
import {
  cleanText,
  generateScannerSku,
  type ScannedDocumentSummary,
  type ScannedProductDraft,
  type ScannerDocumentType,
} from '../../shared/smartScannerEngine';
import type { Product, StockMovementType } from '../types/domain';

export interface CompressedScannerPage {
  id: string;
  label: string;
  mimeType: 'image/jpeg';
  dataBase64: string;
  previewUrl: string;
  byteSize: number;
  width: number;
  height: number;
}

export interface ScanInventoryApiResult {
  ok: boolean;
  businessId: string;
  model: string;
  documentSummary: ScannedDocumentSummary;
  items: ScannedProductDraft[];
}

export interface ScannerCommitFailure {
  tempId: string;
  name: string;
  error: string;
}

export interface ScannerCommitResult {
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  failedItems: ScannerCommitFailure[];
  importDate: string;
  sourceLabel: string;
}

const MAX_LONG_EDGE_PX = 1600;
const TARGET_MAX_BYTES = 460 * 1024;
const HARD_MAX_BYTES = 1800 * 1024;
const ALLOWED_INPUT_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

function base64ByteLength(base64: string): number {
  return Math.floor((base64.length * 3) / 4);
}

function canvasToJpegBase64(canvas: HTMLCanvasElement, quality: number): string {
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

/**
 * Compresses camera or gallery images on-device for fast, reliable Android uploads
 * while keeping small receipt numbers and handwriting legible for Gemini Vision.
 */
export async function compressImageForScanner(
  file: File,
  pageIndex: number,
  language = 'en',
): Promise<CompressedScannerPage> {
  const langBase = (language || 'en').trim().toLowerCase().split(/[-_]/)[0];

  if (!file || file.size === 0) {
    throw new Error(
      langBase === 'sw'
        ? 'Faili la picha halina data. Tafadhali jaribu tena.'
        : langBase === 'fr'
          ? 'Le fichier image est vide. Veuillez réessayer.'
          : 'The selected image file is empty. Please try again.',
    );
  }

  const mime = (file.type || '').toLowerCase();
  if (mime && !mime.startsWith('image/') && !ALLOWED_INPUT_TYPES.has(mime)) {
    throw new Error(
      langBase === 'sw'
        ? 'Aina hii ya faili haiungwi mkono. Tumia picha ya JPG, PNG, au WebP.'
        : langBase === 'fr'
          ? 'Format de fichier non pris en charge. Utilisez JPG, PNG ou WebP.'
          : 'Unsupported file type. Please upload a JPG, PNG, or WebP image.',
    );
  }

  if (file.size > 20 * 1024 * 1024) {
    throw new Error(
      langBase === 'sw'
        ? 'Picha ni kubwa sana (zaidi ya 20MB). Tafadhali punguza ukubwa au piga upya.'
        : langBase === 'fr'
          ? 'L’image dépasse 20 Mo. Veuillez choisir une photo plus légère.'
          : 'Image exceeds 20MB. Please choose a smaller photo.',
    );
  }

  let bitmap: ImageBitmap | null = null;
  let fallbackImg: HTMLImageElement | null = null;
  let fallbackUrl: string | null = null;

  try {
    let srcWidth = 0;
    let srcHeight = 0;

    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        srcWidth = bitmap.width;
        srcHeight = bitmap.height;
      } catch {
        bitmap = null;
      }
    }

    if (!bitmap) {
      fallbackUrl = URL.createObjectURL(file);
      fallbackImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Image decode failed'));
        img.src = fallbackUrl!;
      });
      srcWidth = fallbackImg.naturalWidth || fallbackImg.width;
      srcHeight = fallbackImg.naturalHeight || fallbackImg.height;
    }

    if (srcWidth < 64 || srcHeight < 64) {
      throw new Error(
        langBase === 'sw'
          ? 'Picha ni ndogo sana kusomeka. Tafadhali piga picha iliyo karibu na yenye mwanga.'
          : langBase === 'fr'
            ? 'Image trop petite pour être lue. Prenez une photo plus nette.'
            : 'Image resolution is too small to read. Please take a clearer photo.',
      );
    }

    let scale = 1;
    const longEdge = Math.max(srcWidth, srcHeight);
    if (longEdge > MAX_LONG_EDGE_PX) {
      scale = MAX_LONG_EDGE_PX / longEdge;
    }

    let width = Math.max(1, Math.round(srcWidth * scale));
    let height = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas compression unavailable on this device.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    if (bitmap) {
      ctx.drawImage(bitmap, 0, 0, width, height);
    } else if (fallbackImg) {
      ctx.drawImage(fallbackImg, 0, 0, width, height);
    }

    const qualities = [0.82, 0.72, 0.62, 0.5];
    let base64 = '';
    let byteSize = 0;

    for (const q of qualities) {
      base64 = canvasToJpegBase64(canvas, q);
      byteSize = base64ByteLength(base64);
      if (byteSize <= TARGET_MAX_BYTES) break;
    }

    // If still larger than target on ultra-detailed phone shots, step down canvas once
    if (byteSize > HARD_MAX_BYTES) {
      const shrink = 0.72;
      width = Math.max(320, Math.round(width * shrink));
      height = Math.max(320, Math.round(height * shrink));
      canvas.width = width;
      canvas.height = height;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      if (bitmap) {
        ctx.drawImage(bitmap, 0, 0, width, height);
      } else if (fallbackImg) {
        ctx.drawImage(fallbackImg, 0, 0, width, height);
      }
      base64 = canvasToJpegBase64(canvas, 0.68);
      byteSize = base64ByteLength(base64);
    }

    const previewUrl = `data:image/jpeg;base64,${base64}`;
    const safeLabel = cleanText(file.name.replace(/\.[^.]+$/, ''), 40) || `Page ${pageIndex + 1}`;

    return {
      id: generateEntityId('pg'),
      label: safeLabel,
      mimeType: 'image/jpeg',
      dataBase64: base64,
      previewUrl,
      byteSize,
      width,
      height,
    };
  } catch (err) {
    if (err instanceof Error && (err.message.includes('picha') || err.message.includes('Image') || err.message.includes('Unsupported'))) {
      throw err;
    }
    throw new Error(
      langBase === 'sw'
        ? 'Imeshindwa kusoma picha hii. Jaribu kupiga upya au kutumia JPG/PNG.'
        : langBase === 'fr'
          ? 'Impossible de lire cette image. Essayez JPG ou PNG.'
          : 'Could not read this image. Please try retaking or selecting a JPG/PNG photo.',
    );
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
    if (fallbackUrl) {
      URL.revokeObjectURL(fallbackUrl);
    }
  }
}

export async function scanInventoryImagesWithAi(params: {
  businessId: string;
  pages: CompressedScannerPage[];
  language: string;
  existingCurrency: string;
  documentTypeHint: ScannerDocumentType;
}): Promise<ScanInventoryApiResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to use AI Smart Scanner.');
  }
  const idToken = await user.getIdToken();

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 38_000);

  try {
    const res = await fetch('/api/ai/scan-inventory', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        businessId: params.businessId,
        language: params.language,
        existingCurrency: params.existingCurrency,
        documentTypeHint: params.documentTypeHint,
        images: params.pages.map((p) => ({
          mimeType: p.mimeType,
          dataBase64: p.dataBase64,
          label: p.label,
        })),
      }),
    });

    const data = (await res.json().catch(() => ({}))) as Partial<ScanInventoryApiResult> & {
      error?: string;
      errorCode?: string;
    };

    if (!res.ok || !data.ok) {
      const msg =
        data.error ||
        (res.status === 413
          ? 'Uploaded images are too large. Try scanning fewer pages at once.'
          : res.status === 503
            ? 'AI scanner service is temporarily unavailable. Please retry.'
            : 'Unable to scan image right now. Please try again.');
      throw new Error(msg);
    }

    return {
      ok: true,
      businessId: String(data.businessId || params.businessId),
      model: String(data.model || 'gemini-4-hydrogen'),
      documentSummary: data.documentSummary!,
      items: Array.isArray(data.items) ? data.items : [],
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Scanning took too long. Please try again with fewer pages or a stronger connection.');
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

function docTypeShortLabel(docType: ScannerDocumentType): string {
  switch (docType) {
    case 'handwritten_list':
      return 'Handwritten list';
    case 'printed_list':
      return 'Printed list';
    case 'supplier_invoice':
      return 'Supplier invoice';
    case 'purchase_receipt':
      return 'Purchase receipt';
    case 'stock_count_sheet':
      return 'Stock-count sheet';
    case 'product_package':
      return 'Product package';
    default:
      return 'Scanned document';
  }
}

/**
 * Commits user-confirmed scanned products into the existing Firebase schema
 * (`products`, `stock_movements`, `audit_logs`) using chunked batches for
 * large imports while strictly preserving business isolation and existing records.
 * Receipts/invoices are NEVER recorded as completed sales.
 */
export async function commitScannedInventoryBatch(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  actorName: string;
  timezone?: string;
  items: ScannedProductDraft[];
  existingProducts: Product[];
  documentSummary: ScannedDocumentSummary | null;
  sourceLabel?: string;
  onProgress?: (done: number, total: number) => void;
}): Promise<ScannerCommitResult> {
  const {
    businessId,
    ownerId,
    actorUid,
    actorName,
    timezone = 'Africa/Dar_es_Salaam',
    items,
    existingProducts,
    documentSummary,
    onProgress,
  } = params;

  const importDate = todayIsoDate(timezone);
  const docLabel = cleanText(
    params.sourceLabel ||
      [
        docTypeShortLabel(documentSummary?.documentType || 'unknown'),
        documentSummary?.supplierName ? `· ${documentSummary.supplierName}` : '',
        documentSummary?.invoiceNumber ? `#${documentSummary.invoiceNumber}` : '',
      ]
        .filter(Boolean)
        .join(' '),
    120,
  );
  const sourceReasonPrefix = `AI Smart Scanner (${docLabel}, ${importDate})`;

  const scopedProducts = existingProducts.filter((p) => p && p.businessId === businessId);
  const existingById = new Map<string, Product>(scopedProducts.map((p) => [p.id, p]));
  const usedSkus = new Set<string>(
    scopedProducts.map((p) => cleanText(p.sku, 64).toUpperCase()).filter(Boolean),
  );

  const visibleItems = items.filter((i) => !i.deleted);
  const toProcess = visibleItems.filter((i) => i.mergeAction !== 'skip');
  const skippedCount = visibleItems.filter((i) => i.mergeAction === 'skip').length;

  let createdCount = 0;
  let updatedCount = 0;
  const failedItems: ScannerCommitFailure[] = [];

  // Firestore max batch size is 500 ops; each item creates up to 3 ops (product + stock_movement + audit_log)
  const CHUNK_SIZE = 100;
  let processedSoFar = 0;

  for (let start = 0; start < toProcess.length; start += CHUNK_SIZE) {
    const chunk = toProcess.slice(start, start + CHUNK_SIZE);
    const batch = writeBatch(db);
    let opsInBatch = 0;
    const batchCreates: ScannedProductDraft[] = [];
    const batchUpdates: ScannedProductDraft[] = [];

    for (const item of chunk) {
      if (item.businessId !== businessId) {
        failedItems.push({
          tempId: item.tempId,
          name: item.name || '(Unnamed)',
          error: 'Business mismatch blocked to protect inventory isolation.',
        });
        continue;
      }

      const cleanName = cleanText(item.name, 140);
      if (!cleanName) {
        failedItems.push({
          tempId: item.tempId,
          name: '(Unnamed)',
          error: 'Product name is required.',
        });
        continue;
      }

      const isMerge = item.mergeAction === 'add_stock' || item.mergeAction === 'replace_stock';
      if (isMerge && item.matchCandidate) {
        if (!item.userConfirmedMerge) {
          failedItems.push({
            tempId: item.tempId,
            name: cleanName,
            error: 'Duplicate merge requires explicit confirmation.',
          });
          continue;
        }
        const existing = existingById.get(item.matchCandidate.productId);
        if (!existing || existing.businessId !== businessId) {
          failedItems.push({
            tempId: item.tempId,
            name: cleanName,
            error: 'Matched existing product no longer exists in this business.',
          });
          continue;
        }

        const prevQty = Math.max(0, Number(existing.quantity) || 0);
        const scannedQty = item.quantity !== null && Number.isFinite(item.quantity) ? Math.max(0, item.quantity) : 0;
        const nextQty =
          item.mergeAction === 'add_stock'
            ? roundCurrency(prevQty + scannedQty)
            : roundCurrency(scannedQty);
        const qtyDelta = roundCurrency(nextQty - prevQty);

        // Preserve existing fields when scanned values are null/missing!
        const productUpdates: Record<string, unknown> = {
          quantity: nextQty,
          updatedAt: serverTimestamp(),
        };
        if (item.costPrice !== null && Number.isFinite(item.costPrice) && item.costPrice >= 0) {
          productUpdates.costPrice = roundCurrency(item.costPrice);
        }
        if (item.sellingPrice !== null && Number.isFinite(item.sellingPrice) && item.sellingPrice >= 0) {
          productUpdates.sellingPrice = roundCurrency(item.sellingPrice);
        }
        if (documentSummary?.supplierName && !existing.supplierName) {
          productUpdates.supplierName = cleanText(documentSummary.supplierName, 120);
        }
        if (item.barcode) productUpdates.barcode = cleanText(item.barcode, 64);
        if (item.batchNumber) productUpdates.batchNumber = cleanText(item.batchNumber, 64);
        if (item.manufacturingDate) productUpdates.manufacturingDate = cleanText(item.manufacturingDate, 32);
        if (item.bestBeforeDate) productUpdates.bestBeforeDate = cleanText(item.bestBeforeDate, 32);
        if (item.expiryDate) {
          productUpdates.expiryDate = cleanText(item.expiryDate, 32);
          productUpdates.expiryReviewed = false;
        }

        batch.update(doc(db, 'products', existing.id), productUpdates);

        const movementType: StockMovementType =
          item.mergeAction === 'add_stock' ? 'purchase' : 'adjustment';
        const movementId = generateEntityId('stm');
        batch.set(doc(db, 'stock_movements', movementId), {
          id: movementId,
          businessId,
          ownerId,
          productId: existing.id,
          productName: cleanText(existing.name, 140),
          sku: cleanText(existing.sku, 64),
          movementType,
          previousQuantity: prevQty,
          quantityChange: qtyDelta,
          newQuantity: nextQty,
          reason: cleanText(
            `${sourceReasonPrefix} · ${item.mergeAction === 'add_stock' ? 'Restock merge' : 'Stock count update'}`,
            280,
          ),
          actorUid,
          actorName: cleanText(actorName, 120) || 'Owner',
          requiresApproval: false,
          approvedBy: actorUid,
          createdAt: serverTimestamp(),
        });

        const auditId = generateEntityId('log');
        batch.set(doc(db, 'audit_logs', auditId), {
          id: auditId,
          businessId,
          ownerId,
          actorUid,
          action: 'STOCK_ADJUSTED',
          entityType: 'product',
          entityId: existing.id,
          details: cleanText(
            `${sourceReasonPrefix}: ${existing.name} ${prevQty} -> ${nextQty} (${qtyDelta >= 0 ? '+' : ''}${qtyDelta})`,
            480,
          ),
          createdAt: serverTimestamp(),
        });

        opsInBatch += 3;
        batchUpdates.push(item);
      } else {
        // Create new product record strictly respecting firestore.rules key allowlist
        const productId = generateEntityId('prod');
        const requestedSku = cleanText(item.sku, 48).toUpperCase();
        let finalSku = requestedSku;
        if (!finalSku || usedSkus.has(finalSku)) {
          finalSku = generateScannerSku(cleanName, usedSkus);
        } else {
          usedSkus.add(finalSku);
        }

        const safeQty =
          item.quantity !== null && Number.isFinite(item.quantity)
            ? Math.max(0, roundCurrency(item.quantity))
            : 0;
        const safeCost =
          item.costPrice !== null && Number.isFinite(item.costPrice)
            ? Math.max(0, roundCurrency(item.costPrice))
            : 0;
        const safeSell =
          item.sellingPrice !== null && Number.isFinite(item.sellingPrice)
            ? Math.max(0, roundCurrency(item.sellingPrice))
            : 0;
        const safeUnit = cleanText(item.unit, 24) || 'pcs';
        const safeCategory = cleanText(item.category, 64) || 'General';

        const productPayload: Record<string, unknown> = {
          id: productId,
          businessId,
          ownerId,
          createdBy: actorUid,
          sku: finalSku,
          name: cleanName,
          category: safeCategory,
          unit: safeUnit,
          costPrice: safeCost,
          sellingPrice: safeSell,
          quantity: safeQty,
          minStockLevel: 5,
          dateAdded: importDate,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (documentSummary?.supplierName) {
          productPayload.supplierName = cleanText(documentSummary.supplierName, 120);
        }
        if (item.barcode) productPayload.barcode = cleanText(item.barcode, 64);
        if (item.batchNumber) productPayload.batchNumber = cleanText(item.batchNumber, 64);
        if (item.manufacturingDate) productPayload.manufacturingDate = cleanText(item.manufacturingDate, 32);
        if (item.bestBeforeDate) productPayload.bestBeforeDate = cleanText(item.bestBeforeDate, 32);
        if (item.expiryDate) productPayload.expiryDate = cleanText(item.expiryDate, 32);

        batch.set(doc(db, 'products', productId), productPayload);

        const movementId = generateEntityId('stm');
        batch.set(doc(db, 'stock_movements', movementId), {
          id: movementId,
          businessId,
          ownerId,
          productId,
          productName: cleanName,
          sku: finalSku,
          movementType: 'add',
          previousQuantity: 0,
          quantityChange: safeQty,
          newQuantity: safeQty,
          reason: cleanText(`${sourceReasonPrefix} · New product import`, 280),
          actorUid,
          actorName: cleanText(actorName, 120) || 'Owner',
          requiresApproval: false,
          approvedBy: actorUid,
          createdAt: serverTimestamp(),
        });

        const auditId = generateEntityId('log');
        batch.set(doc(db, 'audit_logs', auditId), {
          id: auditId,
          businessId,
          ownerId,
          actorUid,
          action: 'PRODUCT_CREATED',
          entityType: 'product',
          entityId: productId,
          details: cleanText(
            `${sourceReasonPrefix}: Added ${finalSku} ${cleanName} (Qty: ${safeQty})`,
            480,
          ),
          createdAt: serverTimestamp(),
        });

        opsInBatch += 3;
        batchCreates.push(item);
      }
    }

    if (opsInBatch > 0) {
      try {
        await batch.commit();
        createdCount += batchCreates.length;
        updatedCount += batchUpdates.length;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Batch save failed';
        for (const it of [...batchCreates, ...batchUpdates]) {
          failedItems.push({ tempId: it.tempId, name: it.name, error: msg });
        }
      }
    }

    processedSoFar += chunk.length;
    onProgress?.(processedSoFar, toProcess.length);
  }

  return {
    createdCount,
    updatedCount,
    skippedCount,
    failedItems,
    importDate,
    sourceLabel: docLabel,
  };
}
