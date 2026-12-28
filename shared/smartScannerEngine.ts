import type { Product } from '../src/types/domain';
import { normalizeIsoDateCandidate } from './expiryEngine';

export type ScannerDocumentType =
  | 'handwritten_list'
  | 'printed_list'
  | 'supplier_invoice'
  | 'purchase_receipt'
  | 'stock_count_sheet'
  | 'product_package'
  | 'unknown';

export type ScannerConfidence = 'high' | 'medium' | 'low';

export type ScannerUncertainField =
  | 'name'
  | 'quantity'
  | 'costPrice'
  | 'sellingPrice'
  | 'lineTotal'
  | 'unit'
  | 'sku'
  | 'barcode'
  | 'batchNumber'
  | 'manufacturingDate'
  | 'bestBeforeDate'
  | 'expiryDate'
  | 'math_mismatch';

export type ScannerMergeAction = 'create' | 'add_stock' | 'replace_stock' | 'skip';

export interface ScannedProductMatchCandidate {
  productId: string;
  name: string;
  sku: string;
  currentQuantity: number;
  currentCostPrice: number;
  currentSellingPrice: number;
  currentUnit: string;
  currentCategory: string;
  matchType: 'sku_exact' | 'name_exact' | 'name_similar';
  score: number;
}

export interface ScannedProductDraft {
  tempId: string;
  businessId: string;
  name: string;
  quantity: number | null;
  unit: string;
  costPrice: number | null;
  sellingPrice: number | null;
  lineTotal: number | null;
  category: string;
  sku: string;
  barcode?: string;
  batchNumber?: string;
  manufacturingDate?: string;
  bestBeforeDate?: string;
  expiryDate?: string;
  ocrConfidencePercent?: number;
  retakeRecommended?: boolean;
  confidence: ScannerConfidence;
  uncertainFields: ScannerUncertainField[];
  rawLine?: string;
  note?: string;
  sourcePageIndex: number;
  sourceLabel: string;
  matchCandidate?: ScannedProductMatchCandidate;
  mergeAction: ScannerMergeAction;
  userConfirmedMerge: boolean;
  userConfirmedUncertain?: boolean;
  deleted?: boolean;
}

export interface ScannedDocumentSummary {
  documentType: ScannerDocumentType;
  supplierName: string;
  supplierPhone: string;
  invoiceNumber: string;
  documentDate: string;
  currency: string;
  subtotal: number | null;
  taxAmount: number | null;
  totalAmount: number | null;
  pageCount: number;
  warnings: string[];
  languageDetected: string;
}

export interface RawScannedItemInput {
  name?: unknown;
  quantity?: unknown;
  unit?: unknown;
  costPrice?: unknown;
  sellingPrice?: unknown;
  lineTotal?: unknown;
  category?: unknown;
  sku?: unknown;
  barcode?: unknown;
  batchNumber?: unknown;
  manufacturingDate?: unknown;
  bestBeforeDate?: unknown;
  expiryDate?: unknown;
  ocrConfidencePercent?: unknown;
  retakeRecommended?: unknown;
  confidence?: unknown;
  uncertainFields?: unknown;
  rawLine?: unknown;
  note?: unknown;
}

export interface ScannerReviewSummary {
  totalDetected: number;
  activeCount: number;
  deletedCount: number;
  skippedCount: number;
  newCount: number;
  duplicateCount: number;
  unconfirmedMergeCount: number;
  missingCostCount: number;
  missingSellingCount: number;
  missingAnyPriceCount: number;
  missingQuantityCount: number;
  uncertainCount: number;
  missingNameCount: number;
  readyToSaveCount: number;
  totalUnitsToAdd: number;
  totalPurchaseValue: number;
  totalSellingValue: number;
  currentInventoryProductCount: number;
  currentInventoryTotalUnits: number;
  missingPriceItems: ScannedProductDraft[];
  duplicateItems: ScannedProductDraft[];
}

export interface ScannerValidationResult {
  canSave: boolean;
  blockers: Array<{
    code:
      | 'EMPTY_LIST'
      | 'UNCONFIRMED_MERGES'
      | 'UNCONFIRMED_UNCERTAIN'
      | 'MISSING_NAMES'
      | 'NEGATIVE_VALUES'
      | 'BUSINESS_MISMATCH';
    count: number;
    message: string;
  }>;
}

const VALID_DOC_TYPES = new Set<ScannerDocumentType>([
  'handwritten_list',
  'printed_list',
  'supplier_invoice',
  'purchase_receipt',
  'stock_count_sheet',
  'product_package',
  'unknown',
]);

const VALID_UNCERTAIN_FIELDS = new Set<ScannerUncertainField>([
  'name',
  'quantity',
  'costPrice',
  'sellingPrice',
  'lineTotal',
  'unit',
  'sku',
  'barcode',
  'batchNumber',
  'manufacturingDate',
  'bestBeforeDate',
  'expiryDate',
  'math_mismatch',
]);

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function cleanText(raw: unknown, maxLen = 160): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Parses localized numeric & currency strings cleanly without ever turning
 * missing/unreadable text into 0. Explicit zero ("0", "0.00", "TZS 0") returns 0.
 */
export function parseLocalizedNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    return round2(raw);
  }
  const original = String(raw).trim();
  if (!original) return null;
  if (/^(\?+|-+|n\/a|none|null|unknown|missing|\.+)$/i.test(original)) {
    return null;
  }

  // Detect negative values (reject for inventory quantities/prices)
  if (/^-\s*\d/.test(original)) return null;

  // Handle shorthand suffixes like "25k" / "1.5k" / "2m"
  const compact = original
    .replace(/\/=|\b(tzs|tsh|kes|ksh|ugx|rwf|usd|eur|gbp|zar|ngn|ghs|xof|xaf|mad|egp|sar|aed)\b/gi, '')
    .replace(/[$€£¥₹]/g, '')
    .replace(/\s+/g, '')
    .trim();

  if (!compact) return null;

  const suffixMatch = compact.match(/^(\d+(?:[.,]\d+)?)([kKmM])$/);
  if (suffixMatch) {
    const base = Number(suffixMatch[1].replace(',', '.'));
    if (!Number.isFinite(base)) return null;
    const mult = suffixMatch[2].toLowerCase() === 'm' ? 1_000_000 : 1_000;
    return round2(base * mult);
  }

  // Strip stray trailing non-numeric characters (e.g., "pcs" accidentally attached)
  const numericOnly = compact.replace(/[^\d.,]/g, '');
  if (!numericOnly || !/\d/.test(numericOnly)) return null;

  let normalized = numericOnly;
  const commaCount = (normalized.match(/,/g) || []).length;
  const dotCount = (normalized.match(/\./g) || []).length;

  if (commaCount > 0 && dotCount > 0) {
    // Whichever separator appears last is treated as decimal separator
    const lastComma = normalized.lastIndexOf(',');
    const lastDot = normalized.lastIndexOf('.');
    if (lastComma > lastDot) {
      normalized = normalized.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = normalized.replace(/,/g, '');
    }
  } else if (commaCount > 0) {
    if (commaCount === 1) {
      const [intPart, fracPart] = normalized.split(',');
      // "15,000" -> thousands separator; "12,5" or "12,50" -> decimal separator
      if (fracPart.length === 3 && intPart.length >= 1) {
        normalized = intPart + fracPart;
      } else {
        normalized = `${intPart}.${fracPart}`;
      }
    } else {
      // Multiple commas: all thousands separators ("1,250,000")
      normalized = normalized.replace(/,/g, '');
    }
  } else if (dotCount > 0) {
    if (dotCount > 1) {
      // Multiple dots: all thousands separators ("1.250.000")
      normalized = normalized.replace(/\./g, '');
    } else {
      const [intPart, fracPart] = normalized.split('.');
      // Treat single dot followed by exactly 3 digits and >=1 leading digit as thousands
      // when intPart is non-zero (e.g. "15.000" -> 15000, while "0.500" -> 0.5)
      if (fracPart.length === 3 && intPart.length >= 1 && Number(intPart) >= 1) {
        normalized = intPart + fracPart;
      }
    }
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return round2(parsed);
}

export function normalizeScannerDocumentType(raw: unknown): ScannerDocumentType {
  const s = cleanText(raw, 40).toLowerCase().replace(/[\s-]+/g, '_');
  if (VALID_DOC_TYPES.has(s as ScannerDocumentType)) {
    return s as ScannerDocumentType;
  }
  if (s.includes('hand')) return 'handwritten_list';
  if (s.includes('receipt')) return 'purchase_receipt';
  if (s.includes('invoice')) return 'supplier_invoice';
  if (s.includes('stock') || s.includes('count')) return 'stock_count_sheet';
  if (s.includes('print') || s.includes('list')) return 'printed_list';
  return 'unknown';
}

export function normalizeUnitLabel(raw: unknown): string {
  const s = cleanText(raw, 32).toLowerCase();
  if (!s) return 'pcs';
  const map: Record<string, string> = {
    pc: 'pcs',
    pcs: 'pcs',
    piece: 'pcs',
    pieces: 'pcs',
    kipande: 'pcs',
    vipande: 'pcs',
    pkg: 'pack',
    pkt: 'pack',
    pack: 'pack',
    packs: 'pack',
    paketi: 'pack',
    ctn: 'carton',
    carton: 'carton',
    cartons: 'carton',
    katoni: 'carton',
    bx: 'box',
    box: 'box',
    boxes: 'box',
    boksi: 'box',
    kg: 'kg',
    kgs: 'kg',
    kilo: 'kg',
    kilogram: 'kg',
    kilograms: 'kg',
    g: 'g',
    gm: 'g',
    gram: 'g',
    grams: 'g',
    l: 'L',
    ltr: 'L',
    liter: 'L',
    litre: 'L',
    liters: 'L',
    litres: 'L',
    lita: 'L',
    ml: 'ml',
    bag: 'bag',
    bags: 'bag',
    gunia: 'bag',
    mfuko: 'bag',
    mifuko: 'bag',
    btl: 'bottle',
    bottle: 'bottle',
    bottles: 'bottle',
    chupa: 'bottle',
    doz: 'dozen',
    dozen: 'dozen',
    dazeni: 'dozen',
    tray: 'tray',
    trei: 'tray',
    sack: 'sack',
    sacks: 'sack',
    roll: 'roll',
    rolls: 'roll',
    set: 'set',
    pair: 'pair',
    jozi: 'pair',
  };
  return map[s] || cleanText(raw, 24);
}

export function normalizeProductNameKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeName(raw: string): string[] {
  const key = normalizeProductNameKey(raw);
  if (!key) return [];
  return key.split(' ').filter((t) => t.length >= 2);
}

function computeTokenSimilarity(a: string, b: string): number {
  const keyA = normalizeProductNameKey(a);
  const keyB = normalizeProductNameKey(b);
  if (!keyA || !keyB) return 0;
  if (keyA === keyB) return 1;

  const tokensA = new Set(tokenizeName(a));
  const tokensB = new Set(tokenizeName(b));
  if (tokensA.size === 0 || tokensB.size === 0) {
    return keyA.includes(keyB) || keyB.includes(keyA) ? 0.72 : 0;
  }

  let overlap = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) overlap += 1;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  const jaccard = union > 0 ? overlap / union : 0;
  const containment = overlap / Math.min(tokensA.size, tokensB.size);

  // Boost when all words of the shorter name appear in the longer name (e.g. "Sugar 1kg" vs "Kilombero Sugar 1kg")
  if (containment === 1 && Math.min(tokensA.size, tokensB.size) >= 2) {
    return round2(Math.max(jaccard, 0.82));
  }
  return round2(Math.max(jaccard, containment * 0.85));
}

export function normalizeScannedItem(params: {
  raw: RawScannedItemInput;
  tempId: string;
  businessId: string;
  sourcePageIndex: number;
  sourceLabel: string;
}): ScannedProductDraft {
  const { raw, tempId, businessId, sourcePageIndex, sourceLabel } = params;
  const name = cleanText(raw.name, 140);
  const quantity = parseLocalizedNumber(raw.quantity);
  const costPrice = parseLocalizedNumber(raw.costPrice);
  const sellingPrice = parseLocalizedNumber(raw.sellingPrice);
  const lineTotal = parseLocalizedNumber(raw.lineTotal);
  const unit = normalizeUnitLabel(raw.unit);
  const category = cleanText(raw.category, 64) || 'General';
  const sku = cleanText(raw.sku, 48).toUpperCase();
  const barcode = cleanText(raw.barcode, 64).replace(/\s+/g, '');
  const batchNumber = cleanText(raw.batchNumber, 64);
  const rawMfg = cleanText(raw.manufacturingDate, 32);
  const rawBb = cleanText(raw.bestBeforeDate, 32);
  const rawExp = cleanText(raw.expiryDate, 32);
  const manufacturingDate = rawMfg ? normalizeIsoDateCandidate(rawMfg) || '' : '';
  const bestBeforeDate = rawBb ? normalizeIsoDateCandidate(rawBb) || '' : '';
  const expiryDate = rawExp ? normalizeIsoDateCandidate(rawExp) || '' : '';
  const rawLine = cleanText(raw.rawLine, 240);
  const note = cleanText(raw.note, 200);

  const uncertainSet = new Set<ScannerUncertainField>();
  if (Array.isArray(raw.uncertainFields)) {
    for (const f of raw.uncertainFields) {
      const cleaned = cleanText(f, 32) as ScannerUncertainField;
      if (VALID_UNCERTAIN_FIELDS.has(cleaned)) uncertainSet.add(cleaned);
    }
  }
  if (rawMfg && !manufacturingDate) uncertainSet.add('manufacturingDate');
  if (rawBb && !bestBeforeDate) uncertainSet.add('bestBeforeDate');
  if (rawExp && !expiryDate) uncertainSet.add('expiryDate');

  if (!name || name.includes('?')) uncertainSet.add('name');
  if (quantity === null) uncertainSet.add('quantity');
  if (costPrice === null && sellingPrice === null) {
    uncertainSet.add('costPrice');
    uncertainSet.add('sellingPrice');
  }

  // Flag arithmetic mismatch when qty * costPrice differs markedly from printed lineTotal
  if (
    quantity !== null &&
    costPrice !== null &&
    lineTotal !== null &&
    quantity > 0 &&
    costPrice > 0 &&
    lineTotal > 0
  ) {
    const expected = quantity * costPrice;
    const diffRatio = Math.abs(expected - lineTotal) / Math.max(expected, lineTotal);
    if (diffRatio > 0.08) {
      uncertainSet.add('math_mismatch');
    }
  }

  const rawConf = cleanText(raw.confidence, 16).toLowerCase();
  let confidence: ScannerConfidence =
    rawConf === 'high' || rawConf === 'medium' || rawConf === 'low' ? rawConf : 'medium';

  if (uncertainSet.has('name') || uncertainSet.has('math_mismatch')) {
    confidence = 'low';
  } else if (quantity === null || (costPrice === null && sellingPrice === null)) {
    if (confidence === 'high') confidence = 'medium';
  }

  const rawPct = Number(raw.ocrConfidencePercent);
  const ocrConfidencePercent = Number.isFinite(rawPct)
    ? Math.max(0, Math.min(100, Math.round(rawPct)))
    : confidence === 'high'
      ? 92
      : confidence === 'medium'
        ? 72
        : 45;
  const retakeRecommended =
    Boolean(raw.retakeRecommended) ||
    ocrConfidencePercent < 60 ||
    uncertainSet.has('expiryDate') ||
    uncertainSet.has('bestBeforeDate');

  return {
    tempId,
    businessId,
    name,
    quantity,
    unit,
    costPrice,
    sellingPrice,
    lineTotal,
    category,
    sku,
    barcode: barcode || undefined,
    batchNumber: batchNumber || undefined,
    manufacturingDate: manufacturingDate || undefined,
    bestBeforeDate: bestBeforeDate || undefined,
    expiryDate: expiryDate || undefined,
    ocrConfidencePercent,
    retakeRecommended,
    confidence,
    uncertainFields: Array.from(uncertainSet),
    rawLine: rawLine || undefined,
    note: note || undefined,
    sourcePageIndex,
    sourceLabel: cleanText(sourceLabel, 80) || `Page ${sourcePageIndex + 1}`,
    mergeAction: 'create',
    userConfirmedMerge: false,
    userConfirmedUncertain: false,
    deleted: false,
  };
}

export function matchScannedProductsWithInventory(
  items: ScannedProductDraft[],
  existingProducts: Product[],
  businessId: string,
): ScannedProductDraft[] {
  const scopedProducts = (existingProducts || []).filter(
    (p) => p && p.businessId === businessId && p.status !== 'archived',
  );

  const bySku = new Map<string, Product>();
  const byName = new Map<string, Product>();
  for (const p of scopedProducts) {
    const skuKey = cleanText(p.sku, 64).toUpperCase();
    if (skuKey) bySku.set(skuKey, p);
    const nameKey = normalizeProductNameKey(p.name);
    if (nameKey) byName.set(nameKey, p);
  }

  return items.map((item) => {
    // Never match across different businesses
    if (item.businessId !== businessId) return item;

    let best: ScannedProductMatchCandidate | undefined;
    const itemSku = cleanText(item.sku, 64).toUpperCase();
    const itemNameKey = normalizeProductNameKey(item.name);

    if (itemSku && bySku.has(itemSku)) {
      const p = bySku.get(itemSku)!;
      best = {
        productId: p.id,
        name: p.name,
        sku: p.sku,
        currentQuantity: Number(p.quantity) || 0,
        currentCostPrice: Number(p.costPrice) || 0,
        currentSellingPrice: Number(p.sellingPrice) || 0,
        currentUnit: p.unit || 'pcs',
        currentCategory: p.category || 'General',
        matchType: 'sku_exact',
        score: 1,
      };
    } else if (itemNameKey && byName.has(itemNameKey)) {
      const p = byName.get(itemNameKey)!;
      best = {
        productId: p.id,
        name: p.name,
        sku: p.sku,
        currentQuantity: Number(p.quantity) || 0,
        currentCostPrice: Number(p.costPrice) || 0,
        currentSellingPrice: Number(p.sellingPrice) || 0,
        currentUnit: p.unit || 'pcs',
        currentCategory: p.category || 'General',
        matchType: 'name_exact',
        score: 0.98,
      };
    } else if (itemNameKey.length >= 3) {
      let bestScore = 0;
      let bestProd: Product | null = null;
      for (const p of scopedProducts) {
        const s = computeTokenSimilarity(item.name, p.name);
        if (s > bestScore) {
          bestScore = s;
          bestProd = p;
        }
      }
      if (bestProd && bestScore >= 0.72) {
        best = {
          productId: bestProd.id,
          name: bestProd.name,
          sku: bestProd.sku,
          currentQuantity: Number(bestProd.quantity) || 0,
          currentCostPrice: Number(bestProd.costPrice) || 0,
          currentSellingPrice: Number(bestProd.sellingPrice) || 0,
          currentUnit: bestProd.unit || 'pcs',
          currentCategory: bestProd.category || 'General',
          matchType: 'name_similar',
          score: bestScore,
        };
      }
    }

    if (!best) {
      const resetMerge =
        item.mergeAction === 'add_stock' || item.mergeAction === 'replace_stock';
      return {
        ...item,
        matchCandidate: undefined,
        mergeAction: resetMerge ? 'create' : item.mergeAction,
        userConfirmedMerge: false,
      };
    }

    // Recommend merging when matched, but ALWAYS require explicit user confirmation before saving!
    const keepUserChoice =
      item.matchCandidate?.productId === best.productId &&
      (item.mergeAction === 'add_stock' ||
        item.mergeAction === 'replace_stock' ||
        item.mergeAction === 'create' ||
        item.mergeAction === 'skip');

    return {
      ...item,
      matchCandidate: best,
      mergeAction: keepUserChoice ? item.mergeAction : 'add_stock',
      userConfirmedMerge: keepUserChoice ? item.userConfirmedMerge : false,
    };
  });
}

export function computeScannerReviewSummary(
  items: ScannedProductDraft[],
  existingProducts: Product[],
  businessId: string,
): ScannerReviewSummary {
  const scopedExisting = (existingProducts || []).filter(
    (p) => p && p.businessId === businessId && p.status !== 'archived',
  );
  const currentInventoryTotalUnits = round2(
    scopedExisting.reduce((sum, p) => sum + (Number(p.quantity) || 0), 0),
  );

  const visible = items.filter((i) => !i.deleted);
  const active = visible.filter((i) => i.mergeAction !== 'skip');

  const missingPriceItems = active.filter(
    (i) => i.costPrice === null || i.sellingPrice === null,
  );
  const duplicateItems = active.filter((i) => Boolean(i.matchCandidate));

  let totalUnitsToAdd = 0;
  let totalPurchaseValue = 0;
  let totalSellingValue = 0;

  for (const item of active) {
    const qty = item.quantity !== null && Number.isFinite(item.quantity) ? item.quantity : 0;
    totalUnitsToAdd += qty;
    if (item.costPrice !== null && Number.isFinite(item.costPrice) && item.quantity !== null) {
      totalPurchaseValue += item.costPrice * item.quantity;
    } else if (item.lineTotal !== null && Number.isFinite(item.lineTotal)) {
      totalPurchaseValue += item.lineTotal;
    }
    if (item.sellingPrice !== null && Number.isFinite(item.sellingPrice) && item.quantity !== null) {
      totalSellingValue += item.sellingPrice * item.quantity;
    }
  }

  const unconfirmedMergeCount = active.filter(
    (i) =>
      i.matchCandidate &&
      (i.mergeAction === 'add_stock' || i.mergeAction === 'replace_stock') &&
      !i.userConfirmedMerge,
  ).length;

  return {
    totalDetected: visible.length,
    activeCount: active.length,
    deletedCount: items.filter((i) => i.deleted).length,
    skippedCount: visible.filter((i) => i.mergeAction === 'skip').length,
    newCount: active.filter((i) => i.mergeAction === 'create').length,
    duplicateCount: duplicateItems.length,
    unconfirmedMergeCount,
    missingCostCount: active.filter((i) => i.costPrice === null).length,
    missingSellingCount: active.filter((i) => i.sellingPrice === null).length,
    missingAnyPriceCount: missingPriceItems.length,
    missingQuantityCount: active.filter((i) => i.quantity === null).length,
    uncertainCount: active.filter(
      (i) => i.confidence === 'low' || i.uncertainFields.length > 0,
    ).length,
    missingNameCount: active.filter((i) => !cleanText(i.name, 140)).length,
    readyToSaveCount: active.length,
    totalUnitsToAdd: round2(totalUnitsToAdd),
    totalPurchaseValue: round2(totalPurchaseValue),
    totalSellingValue: round2(totalSellingValue),
    currentInventoryProductCount: scopedExisting.length,
    currentInventoryTotalUnits,
    missingPriceItems,
    duplicateItems,
  };
}

export function validateScannerSaveReadiness(
  items: ScannedProductDraft[],
  activeBusinessId: string,
  language = 'en',
): ScannerValidationResult {
  const base = (language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  const blockers: ScannerValidationResult['blockers'] = [];
  const active = items.filter((i) => !i.deleted && i.mergeAction !== 'skip');

  if (active.length === 0) {
    blockers.push({
      code: 'EMPTY_LIST',
      count: 0,
      message:
        base === 'sw'
          ? 'Hakuna bidhaa zilizochaguliwa za kuhifadhi.'
          : base === 'fr'
            ? 'Aucun produit sélectionné à enregistrer.'
            : 'No products are selected to save.',
    });
  }

  const wrongBiz = active.filter((i) => i.businessId !== activeBusinessId);
  if (wrongBiz.length > 0) {
    blockers.push({
      code: 'BUSINESS_MISMATCH',
      count: wrongBiz.length,
      message:
        base === 'sw'
          ? 'Baadhi ya bidhaa zinahusu biashara nyingine. Tafadhali skani upya kwa biashara hii.'
          : base === 'fr'
            ? 'Certains produits appartiennent à une autre entreprise. Veuillez rescanner.'
            : 'Some items belong to a different business. Please rescan for the active business.',
    });
  }

  const missingNames = active.filter((i) => !cleanText(i.name, 140));
  if (missingNames.length > 0) {
    blockers.push({
      code: 'MISSING_NAMES',
      count: missingNames.length,
      message:
        base === 'sw'
          ? `Bidhaa ${missingNames.length} hazina jina. Tafadhali jaza au futa kabla ya kuhifadhi.`
          : base === 'fr'
            ? `${missingNames.length} produit(s) sans nom. Veuillez compléter ou supprimer.`
            : `${missingNames.length} item(s) are missing a product name. Fill in or delete before saving.`,
    });
  }

  const negatives = active.filter(
    (i) =>
      (i.quantity !== null && i.quantity < 0) ||
      (i.costPrice !== null && i.costPrice < 0) ||
      (i.sellingPrice !== null && i.sellingPrice < 0),
  );
  if (negatives.length > 0) {
    blockers.push({
      code: 'NEGATIVE_VALUES',
      count: negatives.length,
      message:
        base === 'sw'
          ? 'Idadi na bei haziwezi kuwa chini ya sifuri.'
          : base === 'fr'
            ? 'Les quantités et prix ne peuvent pas être négatifs.'
            : 'Quantities and prices cannot be negative.',
    });
  }

  const unconfirmedMerges = active.filter(
    (i) =>
      i.matchCandidate &&
      (i.mergeAction === 'add_stock' || i.mergeAction === 'replace_stock') &&
      !i.userConfirmedMerge,
  );
  if (unconfirmedMerges.length > 0) {
    blockers.push({
      code: 'UNCONFIRMED_MERGES',
      count: unconfirmedMerges.length,
      message:
        base === 'sw'
          ? `Thibitisha kuunganisha bidhaa ${unconfirmedMerges.length} zilizopo kabla ya kuhifadhi.`
          : base === 'fr'
            ? `Confirmez la fusion de ${unconfirmedMerges.length} produit(s) existant(s) avant d'enregistrer.`
            : `Please confirm merging ${unconfirmedMerges.length} matched existing product(s) before saving.`,
    });
  }

  const unconfirmedUncertain = active.filter(
    (i) => (i.confidence === 'low' || i.uncertainFields.length > 0) && !i.userConfirmedUncertain,
  );
  if (unconfirmedUncertain.length > 0) {
    blockers.push({
      code: 'UNCONFIRMED_UNCERTAIN',
      count: unconfirmedUncertain.length,
      message:
        base === 'sw'
          ? `Kagua, hariri au thibitisha bidhaa ${unconfirmedUncertain.length} zenye uhakika mdogo kabla ya kuhifadhi.`
          : base === 'fr'
            ? `Vérifiez, corrigez ou confirmez ${unconfirmedUncertain.length} produit(s) incertain(s) avant d'enregistrer.`
            : `Please edit or confirm ${unconfirmedUncertain.length} uncertain/low-confidence item(s) before saving.`,
    });
  }

  return { canSave: blockers.length === 0, blockers };
}

/**
 * Generates an instant, grounded explanation of the scanned draft for
 * MY BUSINESS BRAIN questions without inventing any numbers.
 */
export function buildScannerComparisonBrief(params: {
  questionType: 'detected' | 'missing_prices' | 'compare' | 'overview';
  summary: ScannerReviewSummary;
  docSummary: ScannedDocumentSummary | null;
  currency: string;
  language: string;
}): string {
  const { questionType, summary, docSummary, currency, language } = params;
  const base = (language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  const cur = currency || docSummary?.currency || 'TZS';
  const fmt = (n: number) => `${cur} ${round2(n).toLocaleString('en-US')}`;

  if (questionType === 'detected') {
    if (base === 'sw') {
      return [
        `Jumla ya bidhaa **${summary.totalDetected}** zimegunduliwa kwenye picha ulizopakia (${summary.activeCount} zipo tayari kukaguliwa, ${summary.skippedCount} zimeachwa).`,
        `- Bidhaa mpya: **${summary.newCount}**`,
        `- Zinazofanana na stoo iliyopo: **${summary.duplicateCount}**`,
        `- Zinazohitaji ukaguzi (hazina bei, idadi, au maandishi si wazi): **${summary.uncertainCount}**`,
        summary.missingNameCount > 0
          ? `- Bidhaa zisizo na jina wazi: **${summary.missingNameCount}**`
          : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    if (base === 'fr') {
      return [
        `**${summary.totalDetected}** produit(s) détecté(s) (${summary.activeCount} actif(s), ${summary.skippedCount} ignoré(s)).`,
        `- Nouveaux produits : **${summary.newCount}**`,
        `- Correspondances existantes : **${summary.duplicateCount}**`,
        `- À vérifier (prix, quantité ou texte incertain) : **${summary.uncertainCount}**`,
      ].join('\n');
    }
    return [
      `**${summary.totalDetected}** product(s) detected across your scanned page(s) (${summary.activeCount} active, ${summary.skippedCount} skipped).`,
      `- New products: **${summary.newCount}**`,
      `- Matches in current inventory: **${summary.duplicateCount}**`,
      `- Items needing review (missing or uncertain details): **${summary.uncertainCount}**`,
    ].join('\n');
  }

  if (questionType === 'missing_prices') {
    if (summary.missingPriceItems.length === 0) {
      return base === 'sw'
        ? 'Bidhaa zote zinazowekwa zina bei ya ununuzi na bei ya kuuza. Hakuna bei inayokosekana.'
        : base === 'fr'
          ? 'Tous les produits actifs disposent d’un prix d’achat et de vente.'
          : 'All active scanned items have both a purchase price and a selling price recorded.';
    }
    const sample = summary.missingPriceItems
      .slice(0, 10)
      .map((i) => {
        const missing: string[] = [];
        if (i.costPrice === null) {
          missing.push(base === 'sw' ? 'bei ya ununuzi' : base === 'fr' ? "prix d'achat" : 'purchase price');
        }
        if (i.sellingPrice === null) {
          missing.push(base === 'sw' ? 'bei ya kuuza' : base === 'fr' ? 'prix de vente' : 'selling price');
        }
        return `- **${i.name || '(Unnamed)'}**: ${missing.join(' & ')}`;
      })
      .join('\n');

    if (base === 'sw') {
      return `Bidhaa **${summary.missingAnyPriceCount}** hazina bei kamili (hatujaweka sifuri badala yake):\n${sample}\n\nTafadhali jaza bei kabla ya kuhifadhi ili hesabu za faida na thamani ya stoo ziwe sahihi.`;
    }
    if (base === 'fr') {
      return `**${summary.missingAnyPriceCount}** produit(s) ont des prix manquants (laissés vides plutôt que mis à zéro) :\n${sample}`;
    }
    return `**${summary.missingAnyPriceCount}** product(s) are missing prices (kept blank instead of defaulted to zero):\n${sample}\n\nPlease fill in any known prices before saving so stock valuation and profit margins stay accurate.`;
  }

  if (questionType === 'compare') {
    const dupLines = summary.duplicateItems
      .slice(0, 8)
      .map((i) => {
        const m = i.matchCandidate!;
        const delta = i.quantity !== null ? `+${i.quantity}` : '?';
        return `- **${i.name}** → ${m.name} (${base === 'sw' ? 'stoo sasa' : base === 'fr' ? 'stock actuel' : 'current'}: ${m.currentQuantity} ${m.currentUnit}, ${base === 'sw' ? 'mpya' : base === 'fr' ? 'scanné' : 'scanned'}: ${delta} ${i.unit})`;
      })
      .join('\n');

    if (base === 'sw') {
      return [
        `Ulinganisho na stoo yako ya sasa (**${summary.currentInventoryProductCount}** bidhaa, **${summary.currentInventoryTotalUnits}** vipimo):`,
        `- Bidhaa mpya ambazo hazipo stoo: **${summary.newCount}**`,
        `- Bidhaa zinazofanana na zilizopo: **${summary.duplicateCount}** (${summary.unconfirmedMergeCount} hazijathibitishwa bado)`,
        `- Jumla ya vipimo vinavyoongezeka: **${summary.totalUnitsToAdd}**`,
        summary.totalPurchaseValue > 0
          ? `- Thamani ya ununuzi iliyogunduliwa: **${fmt(summary.totalPurchaseValue)}**`
          : '',
        dupLines ? `\nMifano ya zinazofanana:\n${dupLines}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    if (base === 'fr') {
      return [
        `Comparaison avec votre inventaire actuel (**${summary.currentInventoryProductCount}** produits, **${summary.currentInventoryTotalUnits}** unités) :`,
        `- Nouveaux produits : **${summary.newCount}**`,
        `- Correspondances existantes : **${summary.duplicateCount}** (${summary.unconfirmedMergeCount} à confirmer)`,
        `- Unités à ajouter : **${summary.totalUnitsToAdd}**`,
        dupLines ? `\nCorrespondances principales :\n${dupLines}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    return [
      `Comparison against your current inventory (**${summary.currentInventoryProductCount}** products, **${summary.currentInventoryTotalUnits}** total units):`,
      `- New products not yet in stock: **${summary.newCount}**`,
      `- Matches with existing inventory: **${summary.duplicateCount}** (${summary.unconfirmedMergeCount} awaiting your merge confirmation)`,
      `- Total units in scanned list: **${summary.totalUnitsToAdd}**`,
      summary.totalPurchaseValue > 0
        ? `- Estimated purchase value from scanned figures: **${fmt(summary.totalPurchaseValue)}**`
        : '',
      dupLines ? `\nMatched items:\n${dupLines}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  // overview
  const supplierLine = docSummary?.supplierName
    ? base === 'sw'
      ? `Msambazaji: **${docSummary.supplierName}**`
      : base === 'fr'
        ? `Fournisseur : **${docSummary.supplierName}**`
        : `Supplier: **${docSummary.supplierName}**`
    : '';
  const totalLine =
    docSummary?.totalAmount !== null && docSummary?.totalAmount !== undefined
      ? base === 'sw'
        ? `Jumla ya hati: **${fmt(docSummary.totalAmount)}** (haitarekodiwa kama mauzo)`
        : base === 'fr'
          ? `Total du document : **${fmt(docSummary.totalAmount)}** (non enregistré comme vente)`
          : `Document total: **${fmt(docSummary.totalAmount)}** (will not be recorded as a sale)`
      : '';

  return [
    buildScannerComparisonBrief({ questionType: 'detected', summary, docSummary, currency, language }),
    supplierLine,
    totalLine,
    summary.missingAnyPriceCount > 0
      ? buildScannerComparisonBrief({
          questionType: 'missing_prices',
          summary,
          docSummary,
          currency,
          language,
        })
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function buildScannerContextForAiChat(params: {
  items: ScannedProductDraft[];
  docSummary: ScannedDocumentSummary | null;
  summary: ScannerReviewSummary;
}): string {
  const { items, docSummary, summary } = params;
  const active = items.filter((i) => !i.deleted).slice(0, 60);
  return JSON.stringify({
    smartScannerDraft: {
      documentType: docSummary?.documentType || 'unknown',
      supplierName: docSummary?.supplierName || null,
      invoiceNumber: docSummary?.invoiceNumber || null,
      documentDate: docSummary?.documentDate || null,
      documentTotal: docSummary?.totalAmount ?? null,
      summary: {
        totalDetected: summary.totalDetected,
        activeCount: summary.activeCount,
        newCount: summary.newCount,
        duplicateCount: summary.duplicateCount,
        missingCostCount: summary.missingCostCount,
        missingSellingCount: summary.missingSellingCount,
        missingQuantityCount: summary.missingQuantityCount,
        totalUnitsToAdd: summary.totalUnitsToAdd,
        totalPurchaseValue: summary.totalPurchaseValue,
        currentInventoryProductCount: summary.currentInventoryProductCount,
        currentInventoryTotalUnits: summary.currentInventoryTotalUnits,
      },
      items: active.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        unit: i.unit,
        costPrice: i.costPrice,
        sellingPrice: i.sellingPrice,
        lineTotal: i.lineTotal,
        category: i.category,
        sku: i.sku || null,
        confidence: i.confidence,
        uncertainFields: i.uncertainFields,
        matchedExisting: i.matchCandidate
          ? {
              name: i.matchCandidate.name,
              sku: i.matchCandidate.sku,
              currentQuantity: i.matchCandidate.currentQuantity,
              currentCostPrice: i.matchCandidate.currentCostPrice,
              currentSellingPrice: i.matchCandidate.currentSellingPrice,
              matchType: i.matchCandidate.matchType,
            }
          : null,
        mergeAction: i.mergeAction,
      })),
    },
  });
}

export function generateScannerSku(
  productName: string,
  usedSkus: Set<string>,
  seqStart = 1,
): string {
  const cleanPrefix = normalizeProductNameKey(productName)
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w.slice(0, 3).toUpperCase())
    .join('');
  const prefix = cleanPrefix || 'ITM';
  let seq = seqStart;
  while (seq < seqStart + 5000) {
    const candidate = `SC-${prefix}-${String(seq).padStart(3, '0')}`;
    if (!usedSkus.has(candidate)) {
      usedSkus.add(candidate);
      return candidate;
    }
    seq += 1;
  }
  const fallback = `SC-${Date.now().toString(36).toUpperCase().slice(-6)}`;
  usedSkus.add(fallback);
  return fallback;
}
