import {
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  increment,
  runTransaction,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  generateEntityId,
  generateInvoiceNumber,
  roundCurrency,
  safeAddMoney,
  safeMultiplyMoney,
  safeSubtractMoney,
  todayIsoDate,
} from '../lib/format';
import { computeSaleAmounts, MAX_FINANCIAL_AMOUNT } from '../../shared/inventoryHelpers';
import { optimizeImageForUpload } from '../lib/imageOptimizer';
import {
  inspectVideoAndExtractPoster,
  uploadBlobWithProgress,
} from '../lib/mediaOptimizer';
import {
  prepareProductImageBlob,
  uploadProductImageBlob,
} from './productMediaService';
import { compressVideoIfNeeded } from '../lib/videoCompressor';
import {
  compute24HourExpiryIso,
  isSafeHttpUrl,
  normalizeVideoMimeType,
  sanitizePublicText,
  validateSocialVideoFile,
} from '../../shared/nexoraSocialEngine';
import {
  generateNxTrackingNumber,
  getStatusMeta,
  normalizeShipmentStatus,
  sanitizePublicShipmentRecord,
  SERVER_TRACKING_CODE_SUFFIX_LENGTH,
} from '../../shared/nexoraTrackEngine';

function getDriverScopeFields(shipment: {
  assignedDriverUid?: string;
  assignedDriverEmail?: string;
}): Record<string, string> {
  const fields: Record<string, string> = {};
  const uid =
    typeof shipment.assignedDriverUid === 'string'
      ? shipment.assignedDriverUid.trim().slice(0, 128)
      : '';
  const email =
    typeof shipment.assignedDriverEmail === 'string'
      ? shipment.assignedDriverEmail.trim().slice(0, 254).toLowerCase()
      : '';
  if (uid) fields.assignedDriverUid = uid;
  if (email) fields.assignedDriverEmail = email;
  return fields;
}

function buildPublicBatchPayload(
  sanitized: ReturnType<typeof sanitizePublicShipmentRecord>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    trackingCode: sanitized.trackingCode,
    shipmentId: sanitized.shipmentId,
    status: sanitized.status,
    origin: sanitized.origin,
    destination: sanitized.destination,
    latestLocation: sanitized.latestLocation,
    events: sanitized.events,
    liveGpsActive: Boolean(sanitized.liveGpsActive),
    updatedAtIso: sanitized.updatedAtIso,
    updatedAt: serverTimestamp(),
  };
  if (sanitized.estimatedDeliveryDate) {
    payload.estimatedDeliveryDate = sanitized.estimatedDeliveryDate;
  }
  if (sanitized.carrierName) {
    payload.carrierName = sanitized.carrierName;
  }
  if (sanitized.externalTrackingNumber) {
    payload.externalTrackingNumber = sanitized.externalTrackingNumber;
  }
  if (typeof sanitized.originLat === 'number' && typeof sanitized.originLng === 'number') {
    payload.originLat = sanitized.originLat;
    payload.originLng = sanitized.originLng;
  }
  if (typeof sanitized.destinationLat === 'number' && typeof sanitized.destinationLng === 'number') {
    payload.destinationLat = sanitized.destinationLat;
    payload.destinationLng = sanitized.destinationLng;
  }
  if (typeof sanitized.currentLat === 'number' && typeof sanitized.currentLng === 'number') {
    payload.currentLat = sanitized.currentLat;
    payload.currentLng = sanitized.currentLng;
  }
  if (sanitized.lastGpsUpdateAt) {
    payload.lastGpsUpdateAt = sanitized.lastGpsUpdateAt;
  }
  if (
    typeof sanitized.gpsSpeedKmh === 'number' &&
    Number.isFinite(sanitized.gpsSpeedKmh) &&
    sanitized.gpsSpeedKmh >= 0 &&
    sanitized.gpsSpeedKmh <= 250
  ) {
    payload.gpsSpeedKmh = sanitized.gpsSpeedKmh;
  }
  if (sanitized.deliveredAt) {
    payload.deliveredAt = sanitized.deliveredAt;
  }
  if (sanitized.vehicleOperationalStatus) {
    payload.vehicleOperationalStatus = sanitized.vehicleOperationalStatus;
  }
  if (sanitized.gpsSignalHealth) {
    payload.gpsSignalHealth = sanitized.gpsSignalHealth;
  }
  if (typeof sanitized.gpsAccessRequiresAuthorization === 'boolean') {
    payload.gpsAccessRequiresAuthorization = sanitized.gpsAccessRequiresAuthorization;
  }
  return payload;
}
import {
  buildUserBusinessScope,
  computeNextRetryDelayMs,
  dedupeSyncQueue,
  detectGenericRecordConflict,
  detectProductConflictOnServer,
  extractTimestampMs,
  isLikelyNetworkFailure,
  reconcileSaleStockOnServer,
  validateQueuedOperation,
  type OfflineConflictRecord,
  type OfflineConflictType,
  type OfflineDebtCreatePayload,
  type OfflineDebtEntryPaymentPayload,
  type OfflineExpensePayload,
  type OfflineQueuedOperation,
  type OfflineSalePayload,
  type OfflineSocialPostPayload,
  type OfflineSocialStatusPayload,
  type QueuedOperationBaseSnapshot,
} from '../../shared/offlineSyncEngine';
import {
  applyDebtPaymentMath,
  classifyDebtStatus,
  getLinkedSaleDebtId,
  isValidIsoDateYmd,
} from '../../shared/debtEngine';
import {
  deleteConflictRecord,
  deleteOfflineMediaBlob,
  enqueueOfflineOperation,
  getAppliedTxSetForUser,
  getOfflineMediaBlob,
  isTxAlreadyApplied,
  listConflictsForScope,
  listQueuedOperationsForScope,
  markTxApplied,
  removeQueuedOperation,
  storeOfflineMediaBlob,
  updateQueuedOperation,
} from '../lib/offlineDb';
import { performanceMonitor } from '../lib/performanceMonitor';
import type {
  Customer,
  DebtPaymentMethod,
  DebtRecord,
  DebtType,
  Expense,
  MarketplaceListing,
  MarketplaceOrder,
  NxShipmentStatus,
  PaymentMethod,
  Product,
  Sale,
  SaleLineItem,
  Shipment,
  ShipmentEvent,
  ShipmentPrivacyMode,
  SocialBusinessProfile,
  SocialPost,
  SocialPostType,
  SocialProductItem,
  SocialStatus,
  SocialStatusType,
  SocialVisibility,
  SupportedCurrency,
  Vehicle,
} from '../types/domain';

function clampStr(val: string | undefined, max: number): string {
  return (val || '').trim().slice(0, max);
}

function cleanObj<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

export function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Races an online Firestore write against a fast network timeout on Android/weak networks
 * so stalled writes fall back cleanly to our deterministic IndexedDB outbox instead of spinning forever.
 */
async function withNetworkTimeout<T>(promise: Promise<T>, timeoutMs = 8500): Promise<T> {
  if (isNavigatorOffline()) {
    throw new Error('client is offline');
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Network timeout waiting for server confirmation'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function emitOfflineQueueEvent() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nexora:offline-queue-updated'));
  }
}

export interface OfflineMutationResult {
  entityId: string;
  mode: 'synced' | 'queued_offline';
  clientTxId: string;
  invoiceNumber?: string;
}

const inFlightClientTxIds = new Set<string>();

async function checkDuplicateSubmission(
  uid: string,
  businessId: string,
  clientTxId: string,
  fallbackEntityId: string,
): Promise<OfflineMutationResult | null> {
  if (inFlightClientTxIds.has(clientTxId)) {
    performanceMonitor.recordDedupedDuplicate(1);
    return { entityId: fallbackEntityId, mode: 'queued_offline', clientTxId };
  }
  try {
    const alreadyApplied = await isTxAlreadyApplied(clientTxId);
    if (alreadyApplied) {
      performanceMonitor.recordDedupedDuplicate(1);
      return { entityId: fallbackEntityId, mode: 'synced', clientTxId };
    }
    const queued = await listQueuedOperationsForScope(uid, businessId);
    const existingQueued = queued.find((op) => op.clientTxId === clientTxId);
    if (existingQueued) {
      performanceMonitor.recordDedupedDuplicate(1);
      return { entityId: existingQueued.entityId, mode: 'queued_offline', clientTxId };
    }
  } catch {
    // Local offline DB read errors must never block an online Firestore write
  }
  return null;
}

const VALID_SALE_DOC_KEYS = [
  'id',
  'businessId',
  'ownerId',
  'createdBy',
  'invoiceNumber',
  'customerName',
  'customerPhone',
  'items',
  'subtotal',
  'taxAmount',
  'discountAmount',
  'totalAmount',
  'totalCost',
  'amountPaid',
  'balanceDue',
  'paymentMethod',
  'paymentStatus',
  'currency',
  'saleDate',
  'dueDate',
  'linkedDebtId',
  'notes',
] as const;

function sanitizeSaleMirrorData(
  source: Record<string, unknown>,
  saleId: string,
  businessId: string,
  ownerId: string,
  actorUid: string,
): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const key of VALID_SALE_DOC_KEYS) {
    if (source[key] !== undefined) {
      safe[key] = source[key];
    }
  }
  safe.id = saleId;
  safe.businessId = businessId;
  safe.ownerId = ownerId;
  safe.createdBy = actorUid;
  return safe;
}

async function queueAndNotify<TPayload>(
  op: OfflineQueuedOperation<TPayload>,
): Promise<OfflineMutationResult> {
  const validation = validateQueuedOperation(op as OfflineQueuedOperation);
  if (!validation.valid) {
    throw new Error(validation.reason || 'Invalid offline operation payload.');
  }
  await enqueueOfflineOperation(op as OfflineQueuedOperation);
  emitOfflineQueueEvent();
  return {
    entityId: op.entityId,
    mode: 'queued_offline',
    clientTxId: op.clientTxId,
  };
}

// ---------------------------------------------------------------------------
// Offline-First Module Mutations (Try Live -> Deterministic Outbox Fallback)
// ---------------------------------------------------------------------------

export async function recordSaleOfflineFirst(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  customerName: string;
  customerPhone?: string;
  items: Array<{ product: Product; quantity: number; unitPrice: number }>;
  taxRate: number;
  discountAmount: number;
  amountPaid: number;
  paymentMethod: PaymentMethod;
  currency?: SupportedCurrency;
  saleDate: string;
  dueDate?: string;
  notes?: string;
  clientTxId?: string;
  liveCommitFn: (saleData: OfflineSalePayload) => Promise<void>;
}): Promise<OfflineMutationResult> {
  if (params.items.length === 0) {
    throw new Error('At least one product line item is required.');
  }
  if (params.items.length > 100) {
    throw new Error('Maximum 100 product lines are allowed per sale.');
  }
  if (!params.businessId || !params.ownerId || !params.actorUid) {
    throw new Error('Business and user context are required to record a sale.');
  }
  const saleId = params.clientTxId
    ? `sale_${params.clientTxId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 44)}`
    : generateEntityId('sale');
  const invoiceNumber = generateInvoiceNumber();
  const clientTxId = params.clientTxId || `tx_${saleId}`;
  const scopeActorUid = params.actorUid || params.ownerId;
  const duplicate = await checkDuplicateSubmission(scopeActorUid, params.businessId, clientTxId, saleId);
  if (duplicate) return duplicate;
  inFlightClientTxIds.add(clientTxId);
  const startedAtMs = Date.now();
  try {
    const baseProductQuantities: Record<string, number> = {};
    const qtyByProductId = new Map<string, number>();

    const lineItems: SaleLineItem[] = params.items.map((entry) => {
      const rawQty = Number(entry.quantity);
      if (!Number.isFinite(rawQty) || rawQty <= 0) {
        throw new Error(`Enter a valid quantity greater than 0 for ${entry.product.name}.`);
      }
      const rawPrice = Number(entry.unitPrice);
      if (!Number.isFinite(rawPrice) || rawPrice < 0) {
        throw new Error(`Enter a valid unit price for ${entry.product.name}.`);
      }
      const qty = Math.max(0.01, roundCurrency(rawQty));
      const unitPrice = Math.max(0, roundCurrency(rawPrice));
      const rawCost = Number(entry.product.costPrice);
      const safeCostPrice = Number.isFinite(rawCost) && rawCost >= 0 ? roundCurrency(rawCost) : 0;
      const safeSku = clampStr(entry.product.sku, 64) || entry.product.id.slice(0, 16);
      const safeName = clampStr(entry.product.name, 140) || 'Product';
      const safeUnit = clampStr(entry.product.unit, 32) || 'pcs';
      const lineTotal = safeMultiplyMoney(qty, unitPrice);
      qtyByProductId.set(
        entry.product.id,
        safeAddMoney(qtyByProductId.get(entry.product.id) ?? 0, qty),
      );
      const availableProdQty = Math.max(0, roundCurrency(Number(entry.product.quantity) || 0));
      baseProductQuantities[entry.product.id] = availableProdQty;
      return {
        productId: entry.product.id,
        sku: safeSku,
        productName: safeName,
        unit: safeUnit,
        quantity: qty,
        unitPrice,
        costPrice: safeCostPrice,
        lineTotal,
      };
    });

    for (const [prodId, soldQty] of qtyByProductId.entries()) {
      const product = params.items.find((i) => i.product.id === prodId)!.product;
      if (product.status === 'archived') {
        throw new Error(`Selected product ${product.name} is archived and cannot be sold.`);
      }
      const availableQty = Math.max(0, roundCurrency(Number(product.quantity) || 0));
      if (soldQty > availableQty) {
        throw new Error(
          `Insufficient stock for ${product.name}. Available: ${availableQty} ${product.unit || 'pcs'}`,
        );
      }
    }

    const totalCost = lineItems.reduce(
      (sum, item) => safeAddMoney(sum, safeMultiplyMoney(item.quantity, item.costPrice)),
      0,
    );
    const rawDiscount = Number(params.discountAmount);
    const safeDiscount = Number.isFinite(rawDiscount) && rawDiscount >= 0 ? roundCurrency(rawDiscount) : 0;
    const rawPaid = Number(params.amountPaid);

    if (Number.isFinite(rawPaid) && roundCurrency(rawPaid) < 0) {
      throw new Error('Amount paid cannot be negative.');
    }

    const preliminaryAmounts = computeSaleAmounts({
      lines: lineItems,
      discountAmount: safeDiscount,
      taxRate: 0,
      applyTax: false,
      paymentMethod: params.paymentMethod,
      amountPaidInput: Number.isFinite(rawPaid) ? rawPaid : 0,
    });

    if (safeDiscount > preliminaryAmounts.subtotal) {
      throw new Error('Discount cannot exceed subtotal.');
    }
    if (Number.isFinite(rawPaid) && roundCurrency(rawPaid) > preliminaryAmounts.totalAmount) {
      throw new Error('Amount paid cannot exceed total amount.');
    }
    if (preliminaryAmounts.exceedsFinancialLimit || totalCost > MAX_FINANCIAL_AMOUNT) {
      throw new Error('Sale amount exceeds supported transaction limit.');
    }

    const {
      subtotal,
      discountAmount,
      taxAmount,
      totalAmount,
      amountPaid,
      balanceDue,
      paymentStatus,
    } = preliminaryAmounts;

    const rawSaleDate = clampStr(params.saleDate, 32);
    const safeSaleDate = rawSaleDate.length >= 8 ? rawSaleDate : todayIsoDate();
    const trimmedDue = params.dueDate?.trim() ? clampStr(params.dueDate, 32) : '';
    if (params.paymentMethod === 'credit') {
      if (!isValidIsoDateYmd(trimmedDue) || trimmedDue < safeSaleDate) {
        throw new Error('Enter a valid payment due date on or after the sale date.');
      }
    }
    const safeCustomerName = clampStr(params.customerName, 120) || 'Walk-in Customer';

    const saleData: OfflineSalePayload = cleanObj({
      saleId,
      invoiceNumber,
      customerName: safeCustomerName,
      customerPhone: params.customerPhone?.trim() ? clampStr(params.customerPhone, 40) : undefined,
      lineItems,
      subtotal,
      taxAmount,
      discountAmount,
      totalAmount,
      totalCost,
      amountPaid,
      balanceDue,
      paymentMethod: params.paymentMethod,
      paymentStatus,
      currency: params.currency,
      saleDate: safeSaleDate,
      dueDate: params.dueDate?.trim() && params.dueDate.trim().length >= 8 ? clampStr(params.dueDate, 32) : undefined,
      notes: params.notes?.trim() ? clampStr(params.notes, 500) : undefined,
      actorUid: params.actorUid,
    });

    if (!isNavigatorOffline()) {
      let syncedLive = false;
      try {
        await withNetworkTimeout(params.liveCommitFn(saleData), 15000);
        syncedLive = true;
      } catch (err) {
        if (!isLikelyNetworkFailure(err)) {
          performanceMonitor.recordMutation(Date.now() - startedAtMs, 'failed');
          throw err;
        }
      }
      if (syncedLive) {
        try {
          await markTxApplied({
            clientTxId,
            uid: scopeActorUid,
            businessId: params.businessId,
            opType: 'sale_create',
            entityId: saleId,
            appliedAtMs: Date.now(),
          });
        } catch {
          // Non-fatal: Firestore transaction has already been confirmed
        }
        performanceMonitor.recordMutation(Date.now() - startedAtMs, 'synced');
        return { entityId: saleId, mode: 'synced', clientTxId, invoiceNumber };
      }
    }

    const nowMs = Date.now();
    const queued = await queueAndNotify({
      id: `op_${clientTxId}`,
      clientTxId,
      scopeKey: buildUserBusinessScope(scopeActorUid, params.businessId),
      uid: scopeActorUid,
      businessId: params.businessId,
      module: 'sales',
      opType: 'sale_create',
      entityId: saleId,
      summary: `${invoiceNumber} · ${saleData.customerName} (${totalAmount})`,
      payload: {
        ...saleData,
        ownerId: params.ownerId,
        items: lineItems,
      },
      baseSnapshot: {
        productQuantities: baseProductQuantities,
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: nowMs,
      recordedOfflineAtIso: new Date(nowMs).toISOString(),
      nextRetryAtMs: nowMs,
    });
    performanceMonitor.recordMutation(Date.now() - startedAtMs, 'queued_offline');
    return { ...queued, invoiceNumber };
  } finally {
    inFlightClientTxIds.delete(clientTxId);
  }
}

export async function recordDebtPaymentOfflineFirst(params: {
  sale: Sale;
  paymentAmount: number;
  paymentMethod: PaymentMethod;
  actorUid: string;
  clientTxId?: string;
  liveCommitFn: () => Promise<void>;
}): Promise<OfflineMutationResult> {
  const clientTxId =
    params.clientTxId ||
    `tx_pay_${params.sale.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const scopeActorUid = params.actorUid || params.sale.ownerId;
  const duplicate = await checkDuplicateSubmission(
    scopeActorUid,
    params.sale.businessId,
    clientTxId,
    params.sale.id,
  );
  if (duplicate) return duplicate;
  inFlightClientTxIds.add(clientTxId);
  const startedAtMs = Date.now();
  try {
    if (!isNavigatorOffline()) {
      let syncedLive = false;
      try {
        await withNetworkTimeout(params.liveCommitFn());
        syncedLive = true;
      } catch (err) {
        if (!isLikelyNetworkFailure(err)) {
          performanceMonitor.recordMutation(Date.now() - startedAtMs, 'failed');
          throw err;
        }
      }
      if (syncedLive) {
        try {
          await markTxApplied({
            clientTxId,
            uid: scopeActorUid,
            businessId: params.sale.businessId,
            opType: 'debt_payment',
            entityId: params.sale.id,
            appliedAtMs: Date.now(),
          });
        } catch {
          // Non-fatal: Firestore transaction has already been confirmed
        }
        performanceMonitor.recordMutation(Date.now() - startedAtMs, 'synced');
        return { entityId: params.sale.id, mode: 'synced', clientTxId };
      }
    }

    const nowMs = Date.now();
    const queued = await queueAndNotify({
      id: `op_${clientTxId}`,
      clientTxId,
      scopeKey: buildUserBusinessScope(scopeActorUid, params.sale.businessId),
      uid: scopeActorUid,
      businessId: params.sale.businessId,
      module: 'sales',
      opType: 'debt_payment',
      entityId: params.sale.id,
      summary: `Payment ${roundCurrency(params.paymentAmount)} on ${params.sale.invoiceNumber}`,
      payload: {
        saleId: params.sale.id,
        ownerId: params.sale.ownerId,
        invoiceNumber: params.sale.invoiceNumber,
        paymentAmount: roundCurrency(params.paymentAmount),
        paymentMethod: params.paymentMethod,
        actorUid: scopeActorUid,
      },
      baseSnapshot: {
        updatedAtMs: extractTimestampMs(params.sale.updatedAt),
        amountPaid: params.sale.amountPaid,
        balanceDue: params.sale.balanceDue,
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: nowMs,
      recordedOfflineAtIso: new Date(nowMs).toISOString(),
      nextRetryAtMs: nowMs,
    });
    performanceMonitor.recordMutation(Date.now() - startedAtMs, 'queued_offline');
    return queued;
  } finally {
    inFlightClientTxIds.delete(clientTxId);
  }
}

export async function createDebtOfflineFirst(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  debtType: DebtType;
  counterpartyName: string;
  phone?: string;
  originalAmount: number;
  currency?: SupportedCurrency;
  debtDate: string;
  dueDate: string;
  notes?: string;
  whatsappReminderOptIn?: boolean;
  autoReminderEnabled?: boolean;
  clientTxId?: string;
  liveCommitFn: (debtId: string, registeredAtIso: string) => Promise<void>;
}): Promise<OfflineMutationResult> {
  const debtId = params.clientTxId
    ? `debt_${params.clientTxId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 44)}`
    : generateEntityId('debt');
  const clientTxId = params.clientTxId || `tx_${debtId}`;
  const scopeActorUid = params.actorUid || params.ownerId;
  const duplicate = await checkDuplicateSubmission(scopeActorUid, params.businessId, clientTxId, debtId);
  if (duplicate) return duplicate;
  inFlightClientTxIds.add(clientTxId);
  const startedAtMs = Date.now();
  const registeredAtIso = new Date(startedAtMs).toISOString();

  try {
    if (!isNavigatorOffline()) {
      try {
        await withNetworkTimeout(params.liveCommitFn(debtId, registeredAtIso));
        await markTxApplied({
          clientTxId,
          uid: scopeActorUid,
          businessId: params.businessId,
          opType: 'debt_create',
          entityId: debtId,
          appliedAtMs: Date.now(),
        });
        performanceMonitor.recordMutation(Date.now() - startedAtMs, 'synced');
        return { entityId: debtId, mode: 'synced', clientTxId };
      } catch (err) {
        if (!isLikelyNetworkFailure(err)) {
          performanceMonitor.recordMutation(Date.now() - startedAtMs, 'failed');
          throw err;
        }
      }
    }

    const safeAmount = Math.max(0.01, roundCurrency(params.originalAmount));
    const nowMs = Date.now();
    const queued = await queueAndNotify<OfflineDebtCreatePayload>({
      id: `op_${clientTxId}`,
      clientTxId,
      scopeKey: buildUserBusinessScope(scopeActorUid, params.businessId),
      uid: scopeActorUid,
      businessId: params.businessId,
      module: 'debts',
      opType: 'debt_create',
      entityId: debtId,
      summary: `${params.debtType === 'customer' ? 'Customer' : 'Business'} debt: ${clampStr(params.counterpartyName, 60)} (${safeAmount})`,
      payload: cleanObj({
        debtId,
        ownerId: params.ownerId,
        actorUid: scopeActorUid,
        debtType: params.debtType,
        counterpartyName: clampStr(params.counterpartyName, 120),
        phone: params.phone?.trim() ? clampStr(params.phone, 40) : undefined,
        originalAmount: safeAmount,
        currency: params.currency,
        debtDate: clampStr(params.debtDate, 32),
        dueDate: clampStr(params.dueDate, 32),
        notes: params.notes?.trim() ? clampStr(params.notes, 500) : undefined,
        whatsappReminderOptIn: params.whatsappReminderOptIn,
        autoReminderEnabled: params.autoReminderEnabled,
        registeredAtIso,
      }),
      status: 'pending',
      attemptCount: 0,
      createdAtMs: nowMs,
      recordedOfflineAtIso: registeredAtIso,
      nextRetryAtMs: nowMs,
    });
    performanceMonitor.recordMutation(Date.now() - startedAtMs, 'queued_offline');
    return queued;
  } finally {
    inFlightClientTxIds.delete(clientTxId);
  }
}

export async function recordDebtEntryPaymentOfflineFirst(params: {
  debt: DebtRecord;
  amountPaid: number;
  paymentMethod: DebtPaymentMethod;
  paymentDate: string;
  notes?: string;
  actorUid: string;
  clientTxId?: string;
  liveCommitFn: (paymentId: string, recordedAtIso: string) => Promise<void>;
}): Promise<OfflineMutationResult> {
  const paymentId = params.clientTxId
    ? `dpay_${params.clientTxId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 44)}`
    : generateEntityId('dpay');
  const clientTxId = params.clientTxId || `tx_${paymentId}`;
  const scopeActorUid = params.actorUid || params.debt.ownerId;
  const duplicate = await checkDuplicateSubmission(
    scopeActorUid,
    params.debt.businessId,
    clientTxId,
    paymentId,
  );
  if (duplicate) return duplicate;
  inFlightClientTxIds.add(clientTxId);
  const startedAtMs = Date.now();
  const recordedAtIso = new Date(startedAtMs).toISOString();

  try {
    if (!isNavigatorOffline()) {
      try {
        await withNetworkTimeout(params.liveCommitFn(paymentId, recordedAtIso));
        await markTxApplied({
          clientTxId,
          uid: scopeActorUid,
          businessId: params.debt.businessId,
          opType: 'debt_entry_payment',
          entityId: paymentId,
          appliedAtMs: Date.now(),
        });
        performanceMonitor.recordMutation(Date.now() - startedAtMs, 'synced');
        return { entityId: paymentId, mode: 'synced', clientTxId };
      } catch (err) {
        if (!isLikelyNetworkFailure(err)) {
          performanceMonitor.recordMutation(Date.now() - startedAtMs, 'failed');
          throw err;
        }
      }
    }

    const safePaid = Math.max(0.01, roundCurrency(params.amountPaid));
    const nowMs = Date.now();
    const queued = await queueAndNotify<OfflineDebtEntryPaymentPayload>({
      id: `op_${clientTxId}`,
      clientTxId,
      scopeKey: buildUserBusinessScope(scopeActorUid, params.debt.businessId),
      uid: scopeActorUid,
      businessId: params.debt.businessId,
      module: 'debts',
      opType: 'debt_entry_payment',
      entityId: paymentId,
      summary: `Debt payment ${safePaid} for ${clampStr(params.debt.counterpartyName, 60)}`,
      payload: cleanObj({
        paymentId,
        debtId: params.debt.id,
        ownerId: params.debt.ownerId,
        actorUid: scopeActorUid,
        debtType: params.debt.debtType,
        counterpartyName: params.debt.counterpartyName,
        amountPaid: safePaid,
        currency: params.debt.currency,
        paymentDate: clampStr(params.paymentDate, 32),
        paymentMethod: params.paymentMethod,
        saleId: params.debt.saleId,
        notes: params.notes?.trim() ? clampStr(params.notes, 500) : undefined,
        recordedAtIso,
      }),
      baseSnapshot: {
        updatedAtMs: extractTimestampMs(params.debt.updatedAt),
        amountPaid: params.debt.amountPaid,
        balanceDue: params.debt.remainingBalance,
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: nowMs,
      recordedOfflineAtIso: recordedAtIso,
      nextRetryAtMs: nowMs,
    });
    performanceMonitor.recordMutation(Date.now() - startedAtMs, 'queued_offline');
    return queued;
  } finally {
    inFlightClientTxIds.delete(clientTxId);
  }
}

export async function createProductOfflineFirst(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  costPrice: number;
  sellingPrice: number;
  quantity: number;
  minStockLevel: number;
  supplierName?: string;
  imageUrl?: string;
  imageFile?: File | null;
  dateAdded?: string;
  expiryDate?: string;
  onUploadProgress?: (pct: number) => void;
  clientTxId?: string;
  liveCommitFn: (productId: string, resolvedImageUrl?: string) => Promise<void>;
}): Promise<OfflineMutationResult> {
  const productId = params.clientTxId
    ? `prod_${params.clientTxId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 44)}`
    : generateEntityId('prod');
  const clientTxId = params.clientTxId || `tx_${productId}`;
  const scopeActorUid = params.actorUid || params.ownerId;
  const duplicate = await checkDuplicateSubmission(scopeActorUid, params.businessId, clientTxId, productId);
  if (duplicate) return duplicate;
  inFlightClientTxIds.add(clientTxId);
  const startedAtMs = Date.now();
  const resolvedDateAdded = (params.dateAdded || todayIsoDate()).slice(0, 32);

  try {
    let preparedMedia: Awaited<ReturnType<typeof prepareProductImageBlob>> | null = null;
    if (params.imageFile) {
      preparedMedia = await prepareProductImageBlob(params.imageFile);
    }

    let uploadedUrl = params.imageUrl?.trim() ? clampStr(params.imageUrl, 1500) : undefined;

    if (!isNavigatorOffline()) {
      try {
        if (preparedMedia && !uploadedUrl) {
          uploadedUrl = await uploadProductImageBlob({
            uid: scopeActorUid,
            productId,
            blob: preparedMedia.blob,
            mimeType: preparedMedia.mimeType,
            fileName: preparedMedia.fileName,
            onProgress: params.onUploadProgress,
            timeoutMs: 45_000,
          });
        }
        await withNetworkTimeout(params.liveCommitFn(productId, uploadedUrl));
        await markTxApplied({
          clientTxId,
          uid: scopeActorUid,
          businessId: params.businessId,
          opType: 'product_create',
          entityId: productId,
          appliedAtMs: Date.now(),
        });
        performanceMonitor.recordMutation(Date.now() - startedAtMs, 'synced');
        return { entityId: productId, mode: 'synced', clientTxId };
      } catch (err) {
        if (!isLikelyNetworkFailure(err)) {
          performanceMonitor.recordMutation(Date.now() - startedAtMs, 'failed');
          throw err;
        }
      }
    }

    const nowMs = Date.now();
    const queueItemId = `op_${clientTxId}`;
    const scopeKey = buildUserBusinessScope(scopeActorUid, params.businessId);
    let imageBlobId: string | undefined;
    const mediaBlobIds: string[] = [];

    if (preparedMedia && !uploadedUrl) {
      imageBlobId = `blob_${productId}_${nowMs}`;
      await storeOfflineMediaBlob({
        id: imageBlobId,
        scopeKey,
        uid: scopeActorUid,
        businessId: params.businessId,
        queueItemId,
        role: 'product_image',
        mimeType: preparedMedia.mimeType,
        fileName: preparedMedia.fileName,
        sizeBytes: preparedMedia.sizeBytes,
        blob: preparedMedia.blob,
        createdAtMs: nowMs,
      });
      mediaBlobIds.push(imageBlobId);
    }

    const queued = await queueAndNotify({
      id: queueItemId,
      clientTxId,
      scopeKey,
      uid: scopeActorUid,
      businessId: params.businessId,
      module: 'inventory',
      opType: 'product_create',
      entityId: productId,
      summary: `New Product ${params.sku}: ${params.name}`,
      payload: {
        id: productId,
        businessId: params.businessId,
        ownerId: params.ownerId,
        createdBy: scopeActorUid,
        sku: clampStr(params.sku, 64),
        name: clampStr(params.name, 140),
        category: clampStr(params.category, 80),
        unit: clampStr(params.unit, 32),
        costPrice: Math.max(0, roundCurrency(params.costPrice)),
        sellingPrice: Math.max(0, roundCurrency(params.sellingPrice)),
        quantity: Math.max(0, roundCurrency(params.quantity)),
        minStockLevel: Math.max(0, roundCurrency(params.minStockLevel)),
        supplierName: params.supplierName?.trim() ? clampStr(params.supplierName, 120) : undefined,
        ...(uploadedUrl ? { imageUrl: uploadedUrl, uploadedImageUrl: uploadedUrl } : {}),
        ...(imageBlobId ? { imageBlobId } : {}),
        dateAdded: resolvedDateAdded,
        ...(params.expiryDate && params.expiryDate.trim().length >= 8
          ? { expiryDate: clampStr(params.expiryDate, 32) }
          : {}),
        status: 'active',
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: nowMs,
      recordedOfflineAtIso: new Date(nowMs).toISOString(),
      nextRetryAtMs: nowMs,
      ...(mediaBlobIds.length > 0 ? { mediaBlobIds } : {}),
    });
    performanceMonitor.recordMutation(Date.now() - startedAtMs, 'queued_offline');
    return queued;
  } finally {
    inFlightClientTxIds.delete(clientTxId);
  }
}

export async function updateProductOfflineFirst(params: {
  product: Product;
  updates: {
    sku: string;
    name: string;
    category: string;
    unit: string;
    costPrice: number;
    sellingPrice: number;
    quantity: number;
    minStockLevel: number;
    supplierName?: string;
    imageUrl?: string;
    expiryDate?: string;
    status: 'active' | 'archived';
  };
  imageFile?: File | null;
  onUploadProgress?: (pct: number) => void;
  actorUid: string;
  clientTxId?: string;
  liveCommitFn: (resolvedImageUrl?: string) => Promise<void>;
}): Promise<OfflineMutationResult> {
  const clientTxId =
    params.clientTxId ||
    `tx_up_${params.product.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const scopeActorUid = params.actorUid || params.product.ownerId;
  const duplicate = await checkDuplicateSubmission(
    scopeActorUid,
    params.product.businessId,
    clientTxId,
    params.product.id,
  );
  if (duplicate) return duplicate;
  inFlightClientTxIds.add(clientTxId);
  const startedAtMs = Date.now();

  try {
    let preparedMedia: Awaited<ReturnType<typeof prepareProductImageBlob>> | null = null;
    if (params.imageFile) {
      preparedMedia = await prepareProductImageBlob(params.imageFile);
    }

    let resolvedImageUrl =
      params.updates.imageUrl !== undefined
        ? params.updates.imageUrl.trim()
          ? clampStr(params.updates.imageUrl, 1500)
          : ''
        : params.product.imageUrl;

    if (!isNavigatorOffline()) {
      try {
        if (preparedMedia) {
          resolvedImageUrl = await uploadProductImageBlob({
            uid: scopeActorUid,
            productId: params.product.id,
            blob: preparedMedia.blob,
            mimeType: preparedMedia.mimeType,
            fileName: preparedMedia.fileName,
            onProgress: params.onUploadProgress,
            timeoutMs: 45_000,
          });
        }
        await withNetworkTimeout(params.liveCommitFn(resolvedImageUrl));
        await markTxApplied({
          clientTxId,
          uid: scopeActorUid,
          businessId: params.product.businessId,
          opType: 'product_update',
          entityId: params.product.id,
          appliedAtMs: Date.now(),
        });
        performanceMonitor.recordMutation(Date.now() - startedAtMs, 'synced');
        return { entityId: params.product.id, mode: 'synced', clientTxId };
      } catch (err) {
        if (!isLikelyNetworkFailure(err)) {
          performanceMonitor.recordMutation(Date.now() - startedAtMs, 'failed');
          throw err;
        }
      }
    }

    const nowMs = Date.now();
    const queueItemId = `op_${clientTxId}`;
    const scopeKey = buildUserBusinessScope(scopeActorUid, params.product.businessId);
    let imageBlobId: string | undefined;
    const mediaBlobIds: string[] = [];

    if (preparedMedia) {
      imageBlobId = `blob_${params.product.id}_${nowMs}`;
      await storeOfflineMediaBlob({
        id: imageBlobId,
        scopeKey,
        uid: scopeActorUid,
        businessId: params.product.businessId,
        queueItemId,
        role: 'product_image',
        mimeType: preparedMedia.mimeType,
        fileName: preparedMedia.fileName,
        sizeBytes: preparedMedia.sizeBytes,
        blob: preparedMedia.blob,
        createdAtMs: nowMs,
      });
      mediaBlobIds.push(imageBlobId);
    }

    const queued = await queueAndNotify({
      id: queueItemId,
      clientTxId,
      scopeKey,
      uid: scopeActorUid,
      businessId: params.product.businessId,
      module: 'inventory',
      opType: 'product_update',
      entityId: params.product.id,
      summary: `Update ${params.updates.name} (Qty: ${params.updates.quantity})`,
      payload: {
        productId: params.product.id,
        ownerId: params.product.ownerId,
        updates: {
          ...params.updates,
          quantity: Math.max(0, roundCurrency(params.updates.quantity)),
          sellingPrice: Math.max(0, roundCurrency(params.updates.sellingPrice)),
          costPrice: Math.max(0, roundCurrency(params.updates.costPrice)),
          minStockLevel: Math.max(0, roundCurrency(params.updates.minStockLevel)),
          ...(resolvedImageUrl !== undefined ? { imageUrl: resolvedImageUrl } : {}),
        },
        ...(imageBlobId ? { imageBlobId } : {}),
        actorUid: scopeActorUid,
      },
      baseSnapshot: {
        updatedAtMs: extractTimestampMs(params.product.updatedAt),
        quantity: params.product.quantity,
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: nowMs,
      recordedOfflineAtIso: new Date(nowMs).toISOString(),
      nextRetryAtMs: nowMs,
      ...(mediaBlobIds.length > 0 ? { mediaBlobIds } : {}),
    });
    performanceMonitor.recordMutation(Date.now() - startedAtMs, 'queued_offline');
    return queued;
  } finally {
    inFlightClientTxIds.delete(clientTxId);
  }
}

export async function adjustProductStockOfflineFirst(params: {
  product: Product;
  newQuantity: number;
  reason: string;
  actorUid: string;
  clientTxId?: string;
  liveCommitFn: () => Promise<void>;
}): Promise<OfflineMutationResult> {
  const clientTxId =
    params.clientTxId ||
    `tx_stk_${params.product.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const scopeActorUid = params.actorUid || params.product.ownerId;
  const duplicate = await checkDuplicateSubmission(
    scopeActorUid,
    params.product.businessId,
    clientTxId,
    params.product.id,
  );
  if (duplicate) return duplicate;
  inFlightClientTxIds.add(clientTxId);
  const startedAtMs = Date.now();

  try {
    if (!isNavigatorOffline()) {
      try {
        await withNetworkTimeout(params.liveCommitFn());
        await markTxApplied({
          clientTxId,
          uid: scopeActorUid,
          businessId: params.product.businessId,
          opType: 'stock_adjust',
          entityId: params.product.id,
          appliedAtMs: Date.now(),
        });
        performanceMonitor.recordMutation(Date.now() - startedAtMs, 'synced');
        return { entityId: params.product.id, mode: 'synced', clientTxId };
      } catch (err) {
        if (!isLikelyNetworkFailure(err)) {
          performanceMonitor.recordMutation(Date.now() - startedAtMs, 'failed');
          throw err;
        }
      }
    }

    const clampedQty = Math.max(0, roundCurrency(params.newQuantity));
    const delta = roundCurrency(clampedQty - params.product.quantity);
    const nowMs = Date.now();
    const queued = await queueAndNotify({
      id: `op_${clientTxId}`,
      clientTxId,
      scopeKey: buildUserBusinessScope(scopeActorUid, params.product.businessId),
      uid: scopeActorUid,
      businessId: params.product.businessId,
      module: 'inventory',
      opType: 'stock_adjust',
      entityId: params.product.id,
      summary: `Stock ${params.product.name}: ${params.product.quantity} → ${clampedQty}`,
      payload: {
        productId: params.product.id,
        ownerId: params.product.ownerId,
        productName: params.product.name,
        sku: params.product.sku,
        unit: params.product.unit,
        previousQuantity: params.product.quantity,
        newQuantity: clampedQty,
        quantityDelta: delta,
        reason: params.reason || 'Adjustment',
        actorUid: scopeActorUid,
      },
      baseSnapshot: {
        updatedAtMs: extractTimestampMs(params.product.updatedAt),
        quantity: params.product.quantity,
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: nowMs,
      recordedOfflineAtIso: new Date(nowMs).toISOString(),
      nextRetryAtMs: nowMs,
    });
    performanceMonitor.recordMutation(Date.now() - startedAtMs, 'queued_offline');
    return queued;
  } finally {
    inFlightClientTxIds.delete(clientTxId);
  }
}

export async function createExpenseOfflineFirst(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  title: string;
  category: Expense['category'];
  amount: number;
  vendor?: string;
  paymentMethod: Expense['paymentMethod'];
  reference?: string;
  currency?: SupportedCurrency;
  expenseDate: string;
  expenseTime?: string;
  customCategoryLabel?: string;
  dueDate?: string;
  paymentStatus?: Expense['paymentStatus'];
  obligationType?: Expense['obligationType'];
  notes?: string;
  receiptUrl?: string;
  receiptPublicId?: string;
  inputSource?: Expense['inputSource'];
  clientTxId?: string;
  liveCommitFn: (expenseId: string) => Promise<void>;
}): Promise<OfflineMutationResult> {
  const expenseId = params.clientTxId
    ? `exp_${params.clientTxId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 44)}`
    : generateEntityId('exp');
  const clientTxId = params.clientTxId || `tx_${expenseId}`;
  const scopeActorUid = params.actorUid || params.ownerId;
  const duplicate = await checkDuplicateSubmission(scopeActorUid, params.businessId, clientTxId, expenseId);
  if (duplicate) return duplicate;
  inFlightClientTxIds.add(clientTxId);
  const startedAtMs = Date.now();

  try {
    if (!isNavigatorOffline()) {
      try {
        await withNetworkTimeout(params.liveCommitFn(expenseId));
        await markTxApplied({
          clientTxId,
          uid: scopeActorUid,
          businessId: params.businessId,
          opType: 'expense_create',
          entityId: expenseId,
          appliedAtMs: Date.now(),
        });
        performanceMonitor.recordMutation(Date.now() - startedAtMs, 'synced');
        return { entityId: expenseId, mode: 'synced', clientTxId };
      } catch (err) {
        if (!isLikelyNetworkFailure(err)) {
          performanceMonitor.recordMutation(Date.now() - startedAtMs, 'failed');
          throw err;
        }
      }
    }

    const safeAmount = Math.max(0.01, roundCurrency(params.amount));
    const nowMs = Date.now();
    const queued = await queueAndNotify<OfflineExpensePayload & { ownerId?: string }>({
      id: `op_${clientTxId}`,
      clientTxId,
      scopeKey: buildUserBusinessScope(scopeActorUid, params.businessId),
      uid: scopeActorUid,
      businessId: params.businessId,
      module: 'expenses',
      opType: 'expense_create',
      entityId: expenseId,
      summary: `Expense: ${params.title} (${safeAmount})`,
      payload: {
        expenseId,
        ownerId: params.ownerId,
        title: clampStr(params.title, 140),
        category: params.category,
        amount: safeAmount,
        vendor: params.vendor?.trim() ? clampStr(params.vendor, 120) : undefined,
        paymentMethod: params.paymentMethod,
        reference: params.reference?.trim() ? clampStr(params.reference, 80) : undefined,
        currency: params.currency,
        expenseDate: params.expenseDate,
        expenseTime: params.expenseTime?.trim() ? clampStr(params.expenseTime, 12) : undefined,
        customCategoryLabel: params.customCategoryLabel?.trim()
          ? clampStr(params.customCategoryLabel, 60)
          : undefined,
        dueDate:
          params.dueDate && params.dueDate.trim().length >= 8
            ? clampStr(params.dueDate, 32)
            : undefined,
        paymentStatus: params.paymentStatus,
        obligationType: params.obligationType,
        notes: params.notes?.trim() ? clampStr(params.notes, 500) : undefined,
        receiptUrl: params.receiptUrl?.trim() ? clampStr(params.receiptUrl, 600) : undefined,
        receiptPublicId: params.receiptPublicId?.trim() ? clampStr(params.receiptPublicId, 240) : undefined,
        inputSource: params.inputSource,
        actorUid: scopeActorUid,
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: nowMs,
      recordedOfflineAtIso: new Date(nowMs).toISOString(),
      nextRetryAtMs: nowMs,
    });
    performanceMonitor.recordMutation(Date.now() - startedAtMs, 'queued_offline');
    return queued;
  } finally {
    inFlightClientTxIds.delete(clientTxId);
  }
}

export async function updateExpenseOfflineFirst(params: {
  expense: Expense;
  updates: {
    title: string;
    category: Expense['category'];
    amount: number;
    vendor?: string;
    paymentMethod: Expense['paymentMethod'];
    reference?: string;
    expenseDate: string;
    expenseTime?: string;
    customCategoryLabel?: string;
    dueDate?: string;
    paymentStatus?: Expense['paymentStatus'];
    obligationType?: Expense['obligationType'];
    notes?: string;
    receiptUrl?: string;
    receiptPublicId?: string;
    inputSource?: Expense['inputSource'];
  };
  actorUid: string;
  clientTxId?: string;
  liveCommitFn: () => Promise<void>;
}): Promise<OfflineMutationResult> {
  const clientTxId =
    params.clientTxId ||
    `tx_uexp_${params.expense.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const scopeActorUid = params.actorUid || params.expense.ownerId;
  const duplicate = await checkDuplicateSubmission(
    scopeActorUid,
    params.expense.businessId,
    clientTxId,
    params.expense.id,
  );
  if (duplicate) return duplicate;
  inFlightClientTxIds.add(clientTxId);
  const startedAtMs = Date.now();

  try {
    if (!isNavigatorOffline()) {
      try {
        await withNetworkTimeout(params.liveCommitFn());
        await markTxApplied({
          clientTxId,
          uid: scopeActorUid,
          businessId: params.expense.businessId,
          opType: 'expense_update',
          entityId: params.expense.id,
          appliedAtMs: Date.now(),
        });
        performanceMonitor.recordMutation(Date.now() - startedAtMs, 'synced');
        return { entityId: params.expense.id, mode: 'synced', clientTxId };
      } catch (err) {
        if (!isLikelyNetworkFailure(err)) {
          performanceMonitor.recordMutation(Date.now() - startedAtMs, 'failed');
          throw err;
        }
      }
    }

    const nowMs = Date.now();
    const queued = await queueAndNotify({
      id: `op_${clientTxId}`,
      clientTxId,
      scopeKey: buildUserBusinessScope(scopeActorUid, params.expense.businessId),
      uid: scopeActorUid,
      businessId: params.expense.businessId,
      module: 'expenses',
      opType: 'expense_update',
      entityId: params.expense.id,
      summary: `Update expense: ${params.updates.title}`,
      payload: {
        expenseId: params.expense.id,
        ownerId: params.expense.ownerId,
        updates: {
          ...params.updates,
          amount: Math.max(0.01, roundCurrency(params.updates.amount)),
        },
        actorUid: scopeActorUid,
      },
      baseSnapshot: {
        updatedAtMs: extractTimestampMs(params.expense.updatedAt),
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: nowMs,
      recordedOfflineAtIso: new Date(nowMs).toISOString(),
      nextRetryAtMs: nowMs,
    });
    performanceMonitor.recordMutation(Date.now() - startedAtMs, 'queued_offline');
    return queued;
  } finally {
    inFlightClientTxIds.delete(clientTxId);
  }
}

export async function createCustomerOfflineFirst(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  name: string;
  phone?: string;
  email?: string;
  location?: string;
  creditLimit: number;
  clientTxId?: string;
  liveCommitFn: (customerId: string) => Promise<void>;
}): Promise<OfflineMutationResult> {
  const customerId = params.clientTxId
    ? `cust_${params.clientTxId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 44)}`
    : generateEntityId('cust');
  const clientTxId = params.clientTxId || `tx_${customerId}`;
  const scopeActorUid = params.actorUid || params.ownerId;
  const duplicate = await checkDuplicateSubmission(scopeActorUid, params.businessId, clientTxId, customerId);
  if (duplicate) return duplicate;
  inFlightClientTxIds.add(clientTxId);
  const startedAtMs = Date.now();

  try {
    if (!isNavigatorOffline()) {
      try {
        await withNetworkTimeout(params.liveCommitFn(customerId));
        await markTxApplied({
          clientTxId,
          uid: scopeActorUid,
          businessId: params.businessId,
          opType: 'customer_create',
          entityId: customerId,
          appliedAtMs: Date.now(),
        });
        performanceMonitor.recordMutation(Date.now() - startedAtMs, 'synced');
        return { entityId: customerId, mode: 'synced', clientTxId };
      } catch (err) {
        if (!isLikelyNetworkFailure(err)) {
          performanceMonitor.recordMutation(Date.now() - startedAtMs, 'failed');
          throw err;
        }
      }
    }

    const nowMs = Date.now();
    const queued = await queueAndNotify({
      id: `op_${clientTxId}`,
      clientTxId,
      scopeKey: buildUserBusinessScope(scopeActorUid, params.businessId),
      uid: scopeActorUid,
      businessId: params.businessId,
      module: 'customers',
      opType: 'customer_create',
      entityId: customerId,
      summary: `Customer: ${params.name}`,
      payload: {
        id: customerId,
        businessId: params.businessId,
        ownerId: params.ownerId,
        createdBy: scopeActorUid,
        name: clampStr(params.name, 120),
        phone: params.phone?.trim() ? clampStr(params.phone, 40) : undefined,
        email: params.email?.trim() ? clampStr(params.email, 120) : undefined,
        location: params.location?.trim() ? clampStr(params.location, 120) : undefined,
        creditLimit: Math.max(0, roundCurrency(params.creditLimit)),
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: nowMs,
      recordedOfflineAtIso: new Date(nowMs).toISOString(),
      nextRetryAtMs: nowMs,
    });
    performanceMonitor.recordMutation(Date.now() - startedAtMs, 'queued_offline');
    return queued;
  } finally {
    inFlightClientTxIds.delete(clientTxId);
  }
}

export async function updateCustomerOfflineFirst(params: {
  customer: Customer;
  updates: { name: string; phone?: string; email?: string; location?: string; creditLimit: number };
  actorUid?: string;
  clientTxId?: string;
  liveCommitFn: () => Promise<void>;
}): Promise<OfflineMutationResult> {
  const clientTxId =
    params.clientTxId ||
    `tx_ucust_${params.customer.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const scopeActorUid = params.actorUid || params.customer.ownerId;
  const duplicate = await checkDuplicateSubmission(
    scopeActorUid,
    params.customer.businessId,
    clientTxId,
    params.customer.id,
  );
  if (duplicate) return duplicate;
  inFlightClientTxIds.add(clientTxId);
  const startedAtMs = Date.now();

  try {
    if (!isNavigatorOffline()) {
      try {
        await withNetworkTimeout(params.liveCommitFn());
        await markTxApplied({
          clientTxId,
          uid: scopeActorUid,
          businessId: params.customer.businessId,
          opType: 'customer_update',
          entityId: params.customer.id,
          appliedAtMs: Date.now(),
        });
        performanceMonitor.recordMutation(Date.now() - startedAtMs, 'synced');
        return { entityId: params.customer.id, mode: 'synced', clientTxId };
      } catch (err) {
        if (!isLikelyNetworkFailure(err)) {
          performanceMonitor.recordMutation(Date.now() - startedAtMs, 'failed');
          throw err;
        }
      }
    }

    const nowMs = Date.now();
    const queued = await queueAndNotify({
      id: `op_${clientTxId}`,
      clientTxId,
      scopeKey: buildUserBusinessScope(scopeActorUid, params.customer.businessId),
      uid: scopeActorUid,
      businessId: params.customer.businessId,
      module: 'customers',
      opType: 'customer_update',
      entityId: params.customer.id,
      summary: `Update customer: ${params.updates.name}`,
      payload: {
        customerId: params.customer.id,
        ownerId: params.customer.ownerId,
        actorUid: scopeActorUid,
        updates: params.updates,
      },
      baseSnapshot: {
        updatedAtMs: extractTimestampMs(params.customer.updatedAt),
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: nowMs,
      recordedOfflineAtIso: new Date(nowMs).toISOString(),
      nextRetryAtMs: nowMs,
    });
    performanceMonitor.recordMutation(Date.now() - startedAtMs, 'queued_offline');
    return queued;
  } finally {
    inFlightClientTxIds.delete(clientTxId);
  }
}

export async function createMarketplaceOrderOfflineFirst(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  listing: MarketplaceListing;
  buyerName: string;
  quantity: number;
  currency?: SupportedCurrency;
  orderDate: string;
  clientTxId?: string;
  liveCommitFn: (orderId: string, orderNumber: string) => Promise<void>;
}): Promise<OfflineMutationResult> {
  const orderId = params.clientTxId
    ? `ord_${params.clientTxId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 44)}`
    : generateEntityId('ord');
  const orderNumber = generateInvoiceNumber('MKT');
  const clientTxId = params.clientTxId || `tx_${orderId}`;
  const scopeActorUid = params.actorUid || params.ownerId;
  const duplicate = await checkDuplicateSubmission(scopeActorUid, params.businessId, clientTxId, orderId);
  if (duplicate) return duplicate;
  inFlightClientTxIds.add(clientTxId);
  const startedAtMs = Date.now();

  try {
    if (!isNavigatorOffline()) {
      try {
        await withNetworkTimeout(params.liveCommitFn(orderId, orderNumber));
        await markTxApplied({
          clientTxId,
          uid: scopeActorUid,
          businessId: params.businessId,
          opType: 'order_create',
          entityId: orderId,
          appliedAtMs: Date.now(),
        });
        performanceMonitor.recordMutation(Date.now() - startedAtMs, 'synced');
        return { entityId: orderId, mode: 'synced', clientTxId };
      } catch (err) {
        if (!isLikelyNetworkFailure(err)) {
          performanceMonitor.recordMutation(Date.now() - startedAtMs, 'failed');
          throw err;
        }
      }
    }

    const qty = Math.max(1, roundCurrency(params.quantity));
    const totalAmount = roundCurrency(qty * params.listing.unitPrice);
    const nowMs = Date.now();
    const queued = await queueAndNotify({
      id: `op_${clientTxId}`,
      clientTxId,
      scopeKey: buildUserBusinessScope(scopeActorUid, params.businessId),
      uid: scopeActorUid,
      businessId: params.businessId,
      module: 'orders',
      opType: 'order_create',
      entityId: orderId,
      summary: `Order ${orderNumber}: ${qty} x ${params.listing.title}`,
      payload: {
        id: orderId,
        businessId: params.businessId,
        ownerId: params.ownerId,
        createdBy: scopeActorUid,
        orderNumber,
        listingId: params.listing.id,
        productTitle: clampStr(params.listing.title, 140),
        buyerName: clampStr(params.buyerName, 120),
        supplierName: clampStr(params.listing.sellerName, 120),
        quantity: qty,
        unitPrice: params.listing.unitPrice,
        totalAmount,
        paymentStatus: 'pending',
        orderStatus: 'pending',
        orderDate: params.orderDate,
        currency: params.currency || params.listing.currency,
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: nowMs,
      recordedOfflineAtIso: new Date(nowMs).toISOString(),
      nextRetryAtMs: nowMs,
    });
    performanceMonitor.recordMutation(Date.now() - startedAtMs, 'queued_offline');
    return queued;
  } finally {
    inFlightClientTxIds.delete(clientTxId);
  }
}

export async function updateMarketplaceOrderOfflineFirst(params: {
  order: MarketplaceOrder;
  updates: {
    paymentStatus: MarketplaceOrder['paymentStatus'];
    orderStatus: MarketplaceOrder['orderStatus'];
  };
  actorUid: string;
  clientTxId?: string;
  liveCommitFn: () => Promise<void>;
}): Promise<OfflineMutationResult> {
  const clientTxId =
    params.clientTxId ||
    `tx_uord_${params.order.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const scopeActorUid = params.actorUid || params.order.ownerId;
  const duplicate = await checkDuplicateSubmission(
    scopeActorUid,
    params.order.businessId,
    clientTxId,
    params.order.id,
  );
  if (duplicate) return duplicate;
  inFlightClientTxIds.add(clientTxId);
  const startedAtMs = Date.now();

  try {
    if (!isNavigatorOffline()) {
      try {
        await withNetworkTimeout(params.liveCommitFn());
        await markTxApplied({
          clientTxId,
          uid: scopeActorUid,
          businessId: params.order.businessId,
          opType: 'order_update',
          entityId: params.order.id,
          appliedAtMs: Date.now(),
        });
        performanceMonitor.recordMutation(Date.now() - startedAtMs, 'synced');
        return { entityId: params.order.id, mode: 'synced', clientTxId };
      } catch (err) {
        if (!isLikelyNetworkFailure(err)) {
          performanceMonitor.recordMutation(Date.now() - startedAtMs, 'failed');
          throw err;
        }
      }
    }

    const nowMs = Date.now();
    const queued = await queueAndNotify({
      id: `op_${clientTxId}`,
      clientTxId,
      scopeKey: buildUserBusinessScope(scopeActorUid, params.order.businessId),
      uid: scopeActorUid,
      businessId: params.order.businessId,
      module: 'orders',
      opType: 'order_update',
      entityId: params.order.id,
      summary: `Order ${params.order.orderNumber} → ${params.updates.orderStatus}`,
      payload: {
        orderId: params.order.id,
        ownerId: params.order.ownerId,
        orderNumber: params.order.orderNumber,
        paymentStatus: params.updates.paymentStatus,
        orderStatus: params.updates.orderStatus,
        actorUid: scopeActorUid,
      },
      baseSnapshot: {
        updatedAtMs: extractTimestampMs(params.order.updatedAt),
        status: params.order.orderStatus,
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: nowMs,
      recordedOfflineAtIso: new Date(nowMs).toISOString(),
      nextRetryAtMs: nowMs,
    });
    performanceMonitor.recordMutation(Date.now() - startedAtMs, 'queued_offline');
    return queued;
  } finally {
    inFlightClientTxIds.delete(clientTxId);
  }
}

// ---------------------------------------------------------------------------
// NEXORA TRACK Offline-First Mutations
// ---------------------------------------------------------------------------

export async function createShipmentOfflineFirst(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  actorName: string;
  existingShipments: Shipment[];
  shipmentName?: string;
  cargoDescription: string;
  weightKg: number;
  dimensionsCm?: { lengthCm: number; widthCm: number; heightCm: number };
  senderName?: string;
  senderPhone?: string;
  senderAddress?: string;
  recipientName?: string;
  recipientPhone?: string;
  recipientAddress?: string;
  origin: string;
  destination: string;
  originLat?: number;
  originLng?: number;
  destinationLat?: number;
  destinationLng?: number;
  currentLat?: number;
  currentLng?: number;
  vehicleReg?: string;
  driverName?: string;
  assignedDriverUid?: string;
  assignedDriverEmail?: string;
  carrierId?: string;
  carrierName?: string;
  externalTrackingNumber?: string;
  deliveryFee: number;
  currency?: SupportedCurrency;
  scheduledDate: string;
  estimatedDeliveryDate?: string;
  gpsConsentGranted?: boolean;
  liveGpsEnabled?: boolean;
  publishPublicTracking?: boolean;
  shipmentType?: 'personal' | 'business';
  gpsPrivacyMode?: ShipmentPrivacyMode;
  recipientUid?: string;
  recipientEmail?: string;
  senderDialCode?: string;
  recipientDialCode?: string;
  gpsSourceType?: 'smartphone' | 'gps_hardware' | 'fleet_webhook';
  resolveTrackingCodeFn?: () => Promise<string>;
  liveCommitFn: (preset: { shipmentId: string; trackingCode: string }) => Promise<void>;
}): Promise<{ shipmentId: string; trackingCode: string; mode: 'synced' | 'queued_offline' }> {
  const shipmentId = generateEntityId('shp');
  const existingCodes = params.existingShipments.map((s) => s.trackingCode);
  let trackingCode: string | null = null;

  if (!isNavigatorOffline() && params.resolveTrackingCodeFn) {
    try {
      const candidate = (await withNetworkTimeout(params.resolveTrackingCodeFn())).trim().toUpperCase();
      if (
        candidate &&
        !existingCodes.some((c) => c.trim().toUpperCase() === candidate)
      ) {
        trackingCode = candidate;
      }
    } catch (err) {
      const status = typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : 0;
      if (status === 400 || status === 401 || status === 403 || status === 404 || !isLikelyNetworkFailure(err)) {
        throw err;
      }
    }
  }

  if (!trackingCode) {
    trackingCode = generateNxTrackingNumber(
      existingCodes,
      undefined,
      SERVER_TRACKING_CODE_SUFFIX_LENGTH,
    );
  }

  const clientTxId = `tx_${shipmentId}`;
  const scopeActorUid = params.actorUid || params.ownerId;

  if (!isNavigatorOffline()) {
    try {
      await withNetworkTimeout(params.liveCommitFn({ shipmentId, trackingCode }));
      await markTxApplied({
        clientTxId,
        uid: scopeActorUid,
        businessId: params.businessId,
        opType: 'shipment_create',
        entityId: shipmentId,
        appliedAtMs: Date.now(),
      });
      return { shipmentId, trackingCode, mode: 'synced' };
    } catch (err) {
      if (!isLikelyNetworkFailure(err)) throw err;
    }
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const shipmentDoc: Shipment = cleanObj({
    id: shipmentId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: scopeActorUid,
    trackingCode,
    ...(params.shipmentName ? { shipmentName: clampStr(params.shipmentName, 120) } : {}),
    cargoDescription: clampStr(params.cargoDescription, 140),
    weightKg: Math.max(0.1, roundCurrency(params.weightKg)),
    ...(params.dimensionsCm ? { dimensionsCm: params.dimensionsCm } : {}),
    ...(params.senderName ? { senderName: clampStr(params.senderName, 120) } : {}),
    ...(params.senderPhone ? { senderPhone: clampStr(params.senderPhone, 40) } : {}),
    ...(params.senderAddress ? { senderAddress: clampStr(params.senderAddress, 200) } : {}),
    ...(params.recipientName ? { recipientName: clampStr(params.recipientName, 120) } : {}),
    ...(params.recipientPhone ? { recipientPhone: clampStr(params.recipientPhone, 40) } : {}),
    ...(params.recipientAddress ? { recipientAddress: clampStr(params.recipientAddress, 200) } : {}),
    origin: clampStr(params.origin, 120),
    destination: clampStr(params.destination, 120),
    latestLocation: clampStr(params.origin, 140),
    originLat: params.originLat,
    originLng: params.originLng,
    destinationLat: params.destinationLat,
    destinationLng: params.destinationLng,
    currentLat: params.currentLat,
    currentLng: params.currentLng,
    vehicleReg: params.vehicleReg,
    driverName: params.driverName,
    ...getDriverScopeFields({
      assignedDriverUid: params.assignedDriverUid,
      assignedDriverEmail: params.assignedDriverEmail,
    }),
    carrierId: params.carrierId,
    carrierName: params.carrierName,
    externalTrackingNumber: params.externalTrackingNumber,
    deliveryFee: Math.max(0, roundCurrency(params.deliveryFee)),
    currency: params.currency,
    status: 'shipment_created' as NxShipmentStatus,
    scheduledDate: params.scheduledDate,
    estimatedDeliveryDate: params.estimatedDeliveryDate,
    createdAtIso: nowIso,
    gpsConsentGranted: Boolean(params.gpsConsentGranted),
    liveGpsEnabled: false,
    shipmentType: params.shipmentType || 'business',
    gpsPrivacyMode: params.gpsPrivacyMode || 'authorized_only',
    ...(params.recipientUid ? { recipientUid: clampStr(params.recipientUid, 128) } : {}),
    ...(params.recipientEmail ? { recipientEmail: clampStr(params.recipientEmail, 254).toLowerCase() } : {}),
    ...(params.senderDialCode ? { senderDialCode: clampStr(params.senderDialCode, 12) } : {}),
    ...(params.recipientDialCode ? { recipientDialCode: clampStr(params.recipientDialCode, 12) } : {}),
    ...(params.gpsSourceType ? { gpsSourceType: params.gpsSourceType } : {}),
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  await queueAndNotify({
    id: `op_${clientTxId}`,
    clientTxId,
    scopeKey: buildUserBusinessScope(scopeActorUid, params.businessId),
    uid: scopeActorUid,
    businessId: params.businessId,
    module: 'logistics',
    opType: 'shipment_create',
    entityId: shipmentId,
    summary: `Shipment ${trackingCode}: ${params.origin} → ${params.destination}`,
    payload: {
      shipmentId,
      ownerId: params.ownerId,
      trackingCode,
      actorUid: scopeActorUid,
      actorName: params.actorName,
      origin: params.origin,
      destination: params.destination,
      publishPublicTracking: params.publishPublicTracking ?? true,
      shipmentDoc,
    },
    status: 'pending',
    attemptCount: 0,
    createdAtMs: nowMs,
    recordedOfflineAtIso: nowIso,
    nextRetryAtMs: nowMs,
  });

  return { shipmentId, trackingCode, mode: 'queued_offline' };
}

export async function transitionShipmentStatusOfflineFirst(params: {
  shipment: Shipment;
  nextStatus: NxShipmentStatus;
  location: string;
  description: string;
  source?: ShipmentEvent['source'];
  actorUid: string;
  actorName: string;
  latitude?: number;
  longitude?: number;
  consentGranted?: boolean;
  estimatedDeliveryDate?: string;
  publishPublicTracking?: boolean;
  liveCommitFn: () => Promise<void>;
}): Promise<OfflineMutationResult> {
  const clientTxId = `tx_shpst_${params.shipment.id}_${params.nextStatus}_${Date.now()}`;
  const scopeActorUid = params.actorUid || params.shipment.ownerId;
  if (!isNavigatorOffline()) {
    try {
      await withNetworkTimeout(params.liveCommitFn());
      return { entityId: params.shipment.id, mode: 'synced', clientTxId };
    } catch (err) {
      if (!isLikelyNetworkFailure(err)) throw err;
    }
  }

  const nowMs = Date.now();
  return queueAndNotify({
    id: `op_${clientTxId}`,
    clientTxId,
    scopeKey: buildUserBusinessScope(scopeActorUid, params.shipment.businessId),
    uid: scopeActorUid,
    businessId: params.shipment.businessId,
    module: 'logistics',
    opType: 'shipment_status_update',
    entityId: params.shipment.id,
    summary: `${params.shipment.trackingCode} → ${getStatusMeta(params.nextStatus).enLabel}`,
    payload: {
      shipmentId: params.shipment.id,
      trackingCode: params.shipment.trackingCode,
      nextStatus: params.nextStatus,
      location: params.location,
      description: params.description,
      source: params.source || 'manual',
      actorUid: params.actorUid,
      actorName: params.actorName,
      latitude: params.latitude,
      longitude: params.longitude,
      consentGranted: params.consentGranted,
      estimatedDeliveryDate: params.estimatedDeliveryDate,
      publishPublicTracking: params.publishPublicTracking ?? true,
      shipmentSnapshot: params.shipment,
    },
    baseSnapshot: {
      updatedAtMs: extractTimestampMs(params.shipment.updatedAt),
      status: params.shipment.status,
    },
    status: 'pending',
    attemptCount: 0,
    createdAtMs: nowMs,
    recordedOfflineAtIso: new Date(nowMs).toISOString(),
    nextRetryAtMs: nowMs,
  });
}

export async function createVehicleOfflineFirst(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  registration: string;
  vehicleType: string;
  capacityKg: number;
  branchId?: string;
  branchName?: string;
  odometerKm?: number;
  assignedDriverUid?: string;
  assignedDriverName?: string;
  liveCommitFn: (vehicleId: string) => Promise<void>;
}): Promise<{ vehicleId: string; mode: 'synced' | 'queued_offline' }> {
  const vehicleId = generateEntityId('veh');
  const clientTxId = `tx_${vehicleId}`;
  const scopeActorUid = params.actorUid || params.ownerId;

  if (!isNavigatorOffline()) {
    try {
      await withNetworkTimeout(params.liveCommitFn(vehicleId));
      await markTxApplied({
        clientTxId,
        uid: scopeActorUid,
        businessId: params.businessId,
        opType: 'vehicle_create',
        entityId: vehicleId,
        appliedAtMs: Date.now(),
      });
      return { vehicleId, mode: 'synced' };
    } catch (err) {
      if (!isLikelyNetworkFailure(err)) throw err;
    }
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const vehicleDoc: Vehicle = cleanObj({
    id: vehicleId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: scopeActorUid,
    registration: clampStr(params.registration, 40),
    vehicleType: clampStr(params.vehicleType, 60),
    capacityKg: Math.max(1, roundCurrency(params.capacityKg)),
    status: 'available' as const,
    operationalStatus: 'offline' as const,
    ...(params.branchId ? { branchId: clampStr(params.branchId, 128) } : {}),
    ...(params.branchName ? { branchName: clampStr(params.branchName, 120) } : {}),
    ...(typeof params.odometerKm === 'number' && Number.isFinite(params.odometerKm) && params.odometerKm >= 0
      ? { odometerKm: Math.round(params.odometerKm) }
      : {}),
    ...(params.assignedDriverUid ? { assignedDriverUid: clampStr(params.assignedDriverUid, 128) } : {}),
    ...(params.assignedDriverName ? { assignedDriverName: clampStr(params.assignedDriverName, 120) } : {}),
    createdAt: nowIso,
    updatedAt: nowIso,
  }) as Vehicle;

  await queueAndNotify({
    id: `op_${clientTxId}`,
    clientTxId,
    scopeKey: buildUserBusinessScope(scopeActorUid, params.businessId),
    uid: scopeActorUid,
    businessId: params.businessId,
    module: 'logistics',
    opType: 'vehicle_create',
    entityId: vehicleId,
    summary: `Vehicle ${vehicleDoc.registration} (${vehicleDoc.vehicleType})`,
    payload: {
      vehicleId,
      ownerId: params.ownerId,
      registration: vehicleDoc.registration,
      vehicleType: vehicleDoc.vehicleType,
      capacityKg: vehicleDoc.capacityKg,
      vehicleDoc,
    },
    status: 'pending',
    attemptCount: 0,
    createdAtMs: nowMs,
    recordedOfflineAtIso: nowIso,
    nextRetryAtMs: nowMs,
  });

  return { vehicleId, mode: 'queued_offline' };
}

// ---------------------------------------------------------------------------
// NEXORA SOCIAL Offline Media & Post Queuing
// ---------------------------------------------------------------------------

export async function queueOfflineSocialPost(params: {
  postId?: string;
  businessId: string;
  ownerId: string;
  authorUid: string;
  businessName: string;
  businessLogoUrl?: string;
  businessVerified: boolean;
  type: SocialPostType;
  category: string;
  location: string;
  country: string;
  caption: string;
  description?: string;
  selectedFile: File | null;
  selectedFiles?: File[];
  videoDurationSec?: number;
  preCompressedVideoBlob?: Blob;
  preCompressedMimeType?: string;
  preExtractedPosterBlob?: Blob | null;
  preExtractedPosterMimeType?: string;
  uploadedMediaUrl?: string;
  uploadedMediaUrls?: string[];
  uploadedPosterUrl?: string;
  products: SocialProductItem[];
  visibility: SocialVisibility;
}): Promise<{ queueItemId: string; clientTxId: string; postId: string }> {
  const postId = params.postId?.trim() || generateEntityId('socp');
  const shareCode = `nx_${postId.slice(0, 10)}`;
  const clientTxId = `tx_${postId}`;
  const queueItemId = `op_${clientTxId}`;
  const scopeActorUid = params.authorUid || params.ownerId;
  const scopeKey = buildUserBusinessScope(scopeActorUid, params.businessId);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  let mediaBlobId: string | undefined;
  let posterBlobId: string | undefined;
  let mediaMimeType: string | undefined = params.preCompressedMimeType;
  let mediaSizeBytes: number | undefined = params.preCompressedVideoBlob?.size;
  let durationSec = params.videoDurationSec;
  const mediaBlobIds: string[] = [];
  const uploadedPhotoUrls = Array.isArray(params.uploadedMediaUrls)
    ? [...params.uploadedMediaUrls]
    : params.uploadedMediaUrl && params.type === 'photo'
      ? [params.uploadedMediaUrl]
      : [];

  const photoFiles =
    params.type === 'photo'
      ? (params.selectedFiles && params.selectedFiles.length > 0
          ? params.selectedFiles
          : params.selectedFile
            ? [params.selectedFile]
            : []
        ).slice(0, 6)
      : [];

  if (params.type === 'photo' && photoFiles.length > 0) {
    let totalBytes = 0;
    for (let i = 0; i < photoFiles.length; i++) {
      if (isSafeHttpUrl(uploadedPhotoUrls[i])) {
        continue;
      }
      const optimized = await optimizeImageForUpload(photoFiles[i], {
        maxDimension: 1280,
        quality: 0.78,
        preferWebp: true,
      });
      const id = i === 0 ? `blob_${postId}_img` : `blob_${postId}_img_${i}`;
      if (i === 0) {
        mediaBlobId = id;
        mediaMimeType = optimized.mimeType;
      }
      totalBytes += optimized.optimizedBytes;
      await storeOfflineMediaBlob({
        id,
        scopeKey,
        uid: scopeActorUid,
        businessId: params.businessId,
        queueItemId,
        role: 'media',
        mimeType: optimized.mimeType,
        fileName: optimized.fileName,
        sizeBytes: optimized.optimizedBytes,
        blob: optimized.blob,
        createdAtMs: nowMs,
      });
      mediaBlobIds.push(id);
    }
    if (totalBytes > 0) mediaSizeBytes = totalBytes;
  } else if (params.type === 'video' && (params.preCompressedVideoBlob || params.selectedFile)) {
    let finalVideoBlob: Blob | undefined = params.preCompressedVideoBlob;
    let finalMimeType = params.preCompressedMimeType;
    let posterBlob: Blob | null = params.preExtractedPosterBlob ?? null;
    let posterMimeType = params.preExtractedPosterMimeType || 'image/jpeg';

    if (!params.uploadedMediaUrl) {
      if (!finalVideoBlob && params.selectedFile) {
        const meta = await inspectVideoAndExtractPoster(params.selectedFile);
        if (meta.posterPreviewUrl) URL.revokeObjectURL(meta.posterPreviewUrl);
        durationSec = Math.round(meta.durationSec * 10) / 10;
        posterBlob = posterBlob ?? meta.posterBlob;
        posterMimeType = meta.posterMimeType || posterMimeType;

        const compressed = await compressVideoIfNeeded(params.selectedFile, meta);
        const check = validateSocialVideoFile(
          { size: compressed.sizeBytes, type: compressed.mimeType, name: params.selectedFile.name },
          meta.durationSec,
        );
        if (!check.valid) {
          throw new Error(check.message || 'Video exceeds the 25 MB limit for offline queueing.');
        }
        finalVideoBlob = compressed.blob;
        finalMimeType = compressed.mimeType;
      }

      if (finalVideoBlob) {
        const normalizedMime = normalizeVideoMimeType(
          params.selectedFile?.name || 'video.mp4',
          finalMimeType || params.selectedFile?.type || 'video/mp4',
        );
        const vidExt = normalizedMime === 'video/webm' ? 'webm' : normalizedMime === 'video/quicktime' ? 'mov' : 'mp4';
        mediaBlobId = `blob_${postId}_vid`;
        mediaMimeType = normalizedMime;
        mediaSizeBytes = finalVideoBlob.size;
        await storeOfflineMediaBlob({
          id: mediaBlobId,
          scopeKey,
          uid: scopeActorUid,
          businessId: params.businessId,
          queueItemId,
          role: 'media',
          mimeType: normalizedMime,
          fileName: params.selectedFile?.name || `${postId}.${vidExt}`,
          sizeBytes: finalVideoBlob.size,
          blob: finalVideoBlob,
          createdAtMs: nowMs,
        });
        mediaBlobIds.push(mediaBlobId);
      }
    }

    if (!params.uploadedPosterUrl && posterBlob) {
      posterBlobId = `blob_${postId}_poster`;
      const posterExt = posterMimeType === 'image/webp' ? 'webp' : 'jpg';
      await storeOfflineMediaBlob({
        id: posterBlobId,
        scopeKey,
        uid: scopeActorUid,
        businessId: params.businessId,
        queueItemId,
        role: 'poster',
        mimeType: posterMimeType,
        fileName: `poster.${posterExt}`,
        sizeBytes: posterBlob.size,
        blob: posterBlob,
        createdAtMs: nowMs,
      });
      mediaBlobIds.push(posterBlobId);
    }
  }

  const payload: OfflineSocialPostPayload = {
    postId,
    shareCode,
    businessId: params.businessId,
    ownerId: params.ownerId,
    authorUid: scopeActorUid,
    businessName: params.businessName,
    businessLogoUrl: params.businessLogoUrl,
    businessVerified: params.businessVerified,
    type: params.type,
    category: params.category,
    location: params.location,
    country: params.country,
    caption: params.caption,
    description: params.description,
    products: params.products,
    visibility: params.visibility,
    videoDurationSec: durationSec,
    mediaMimeType,
    mediaSizeBytes,
    mediaBlobId,
    ...(mediaBlobIds.length > 0 ? { mediaBlobIds } : {}),
    posterBlobId,
    ...(params.uploadedMediaUrl ? { uploadedMediaUrl: params.uploadedMediaUrl } : {}),
    ...(uploadedPhotoUrls.length > 0 ? { uploadedMediaUrls: uploadedPhotoUrls } : {}),
    ...(params.uploadedPosterUrl ? { uploadedPosterUrl: params.uploadedPosterUrl } : {}),
  };

  await queueAndNotify({
    id: queueItemId,
    clientTxId,
    scopeKey,
    uid: scopeActorUid,
    businessId: params.businessId,
    module: 'social',
    opType: 'social_post_create',
    entityId: postId,
    summary: `Social ${params.type}: ${clampStr(params.caption, 42)}`,
    payload,
    status: 'pending',
    attemptCount: 0,
    createdAtMs: nowMs,
    recordedOfflineAtIso: nowIso,
    nextRetryAtMs: nowMs,
    mediaBlobIds,
  });

  return { queueItemId, clientTxId, postId };
}

export async function queueOfflineSocialStatus(params: {
  statusId?: string;
  businessId: string;
  ownerId: string;
  authorUid: string;
  businessName: string;
  businessLogoUrl?: string;
  statusType: SocialStatusType;
  selectedFile: File | null;
  preCompressedVideoBlob?: Blob;
  preCompressedMimeType?: string;
  preExtractedPosterBlob?: Blob | null;
  preExtractedPosterMimeType?: string;
  uploadedMediaUrl?: string;
  uploadedPosterUrl?: string;
  caption: string;
  textBgColor?: string;
  privacy: SocialVisibility;
  expiresIn24h: boolean;
}): Promise<{ queueItemId: string; clientTxId: string; statusId: string }> {
  const statusId = params.statusId?.trim() || generateEntityId('socs');
  const clientTxId = `tx_${statusId}`;
  const queueItemId = `op_${clientTxId}`;
  const scopeActorUid = params.authorUid || params.ownerId;
  const scopeKey = buildUserBusinessScope(scopeActorUid, params.businessId);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  let mediaBlobId: string | undefined;
  let posterBlobId: string | undefined;
  const mediaBlobIds: string[] = [];

  if (params.statusType === 'photo' && params.selectedFile && !params.uploadedMediaUrl) {
    const optimized = await optimizeImageForUpload(params.selectedFile, {
      maxDimension: 1280,
      quality: 0.78,
      preferWebp: true,
    });
    if (!optimized.blob || optimized.blob.size <= 0) {
      throw new Error('Selected image file is empty and cannot be queued.');
    }
    mediaBlobId = `blob_${statusId}_img`;
    await storeOfflineMediaBlob({
      id: mediaBlobId,
      scopeKey,
      uid: scopeActorUid,
      businessId: params.businessId,
      queueItemId,
      role: 'media',
      mimeType: optimized.mimeType,
      fileName: optimized.fileName,
      sizeBytes: optimized.optimizedBytes,
      blob: optimized.blob,
      createdAtMs: nowMs,
    });
    mediaBlobIds.push(mediaBlobId);
  } else if (
    params.statusType === 'video' &&
    !params.uploadedMediaUrl &&
    (params.preCompressedVideoBlob || params.selectedFile)
  ) {
    let finalBlob = params.preCompressedVideoBlob;
    let finalMime = params.preCompressedMimeType;
    let posterBlob: Blob | null = params.preExtractedPosterBlob ?? null;
    let posterMimeType = params.preExtractedPosterMimeType || 'image/jpeg';

    if (!finalBlob && params.selectedFile) {
      const meta = await inspectVideoAndExtractPoster(params.selectedFile);
      if (meta.posterPreviewUrl) URL.revokeObjectURL(meta.posterPreviewUrl);
      posterBlob = posterBlob ?? meta.posterBlob;
      posterMimeType = meta.posterMimeType || posterMimeType;
      const compressed = await compressVideoIfNeeded(params.selectedFile, meta);
      finalBlob = compressed.blob;
      finalMime = compressed.mimeType;
    }

    if (finalBlob) {
      if (finalBlob.size <= 0) {
        throw new Error('Selected video file is empty and cannot be queued.');
      }
      const normalizedMime = normalizeVideoMimeType(
        params.selectedFile?.name || 'status.mp4',
        finalMime || params.selectedFile?.type || 'video/mp4',
      );
      const vidExt = normalizedMime === 'video/webm' ? 'webm' : normalizedMime === 'video/quicktime' ? 'mov' : 'mp4';
      mediaBlobId = `blob_${statusId}_vid`;
      await storeOfflineMediaBlob({
        id: mediaBlobId,
        scopeKey,
        uid: scopeActorUid,
        businessId: params.businessId,
        queueItemId,
        role: 'media',
        mimeType: normalizedMime,
        fileName: params.selectedFile?.name || `${statusId}.${vidExt}`,
        sizeBytes: finalBlob.size,
        blob: finalBlob,
        createdAtMs: nowMs,
      });
      mediaBlobIds.push(mediaBlobId);
    }

    if (!params.uploadedPosterUrl && posterBlob) {
      posterBlobId = `blob_${statusId}_poster`;
      const posterExt = posterMimeType === 'image/webp' ? 'webp' : 'jpg';
      await storeOfflineMediaBlob({
        id: posterBlobId,
        scopeKey,
        uid: scopeActorUid,
        businessId: params.businessId,
        queueItemId,
        role: 'poster',
        mimeType: posterMimeType,
        fileName: `poster.${posterExt}`,
        sizeBytes: posterBlob.size,
        blob: posterBlob,
        createdAtMs: nowMs,
      });
      mediaBlobIds.push(posterBlobId);
    }
  }

  const payload: OfflineSocialStatusPayload = {
    statusId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    authorUid: scopeActorUid,
    businessName: params.businessName,
    businessLogoUrl: params.businessLogoUrl,
    statusType: params.statusType,
    caption: params.caption,
    textBgColor: params.textBgColor,
    privacy: params.privacy,
    expiresIn24h: params.expiresIn24h,
    mediaBlobId,
    posterBlobId,
    ...(params.uploadedMediaUrl ? { uploadedMediaUrl: params.uploadedMediaUrl } : {}),
    ...(params.uploadedPosterUrl ? { uploadedPosterUrl: params.uploadedPosterUrl } : {}),
  };

  await queueAndNotify({
    id: queueItemId,
    clientTxId,
    scopeKey,
    uid: scopeActorUid,
    businessId: params.businessId,
    module: 'social',
    opType: 'social_status_create',
    entityId: statusId,
    summary: `Social Status: ${clampStr(params.caption, 42)}`,
    payload,
    status: 'pending',
    attemptCount: 0,
    createdAtMs: nowMs,
    recordedOfflineAtIso: nowIso,
    nextRetryAtMs: nowMs,
    mediaBlobIds,
  });

  return { queueItemId, clientTxId, statusId };
}

// ---------------------------------------------------------------------------
// Synchronization Engine & Conflict Resolution
// ---------------------------------------------------------------------------

export interface SyncProgressUpdate {
  total: number;
  completed: number;
  currentOpId: string;
  currentSummary: string;
  mediaPct?: number;
}

export interface SyncFlushResult {
  syncedCount: number;
  conflictCount: number;
  failedCount: number;
  remainingCount: number;
  lastVerifiedSyncAtIso: string | null;
}

function isPermanentAuthOrRuleError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('permission-denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('unauthenticated')
  );
}

async function createConflictFromOp(params: {
  op: OfflineQueuedOperation;
  entityType: string;
  entityLabel: string;
  conflictType: OfflineConflictType;
  reason: string;
  localValues: Record<string, unknown>;
  serverValues: Record<string, unknown>;
}): Promise<OfflineConflictRecord> {
  const conflict: OfflineConflictRecord = {
    id: `cfl_${params.op.id}`,
    queueItemId: params.op.id,
    clientTxId: params.op.clientTxId,
    scopeKey: params.op.scopeKey,
    uid: params.op.uid,
    businessId: params.op.businessId,
    module: params.op.module,
    opType: params.op.opType,
    entityType: params.entityType,
    entityId: params.op.entityId,
    entityLabel: params.entityLabel,
    conflictType: params.conflictType,
    reason: params.reason,
    localValues: params.localValues,
    serverValues: params.serverValues,
    createdAtMs: Date.now(),
  };

  const { saveConflictRecord } = await import('../lib/offlineDb');
  await saveConflictRecord(conflict);
  await updateQueuedOperation({
    ...params.op,
    status: 'conflict',
    lastError: params.reason,
  });
  return conflict;
}

async function replaySingleOperationToFirestore(
  op: OfflineQueuedOperation,
  onMediaPct?: (pct: number) => void,
): Promise<'synced' | 'conflict'> {
  const p = (op.payload || {}) as Record<string, unknown>;
  const resolvedOwnerId = String(p.ownerId || op.uid);
  const resolvedActorUid = String(p.actorUid || p.createdBy || op.uid);

  switch (op.opType) {
    case 'product_create': {
      const existingSnap = await getDocFromServer(doc(db, 'products', op.entityId));
      if (existingSnap.exists()) return 'synced';

      let resolvedImageUrl =
        typeof p.uploadedImageUrl === 'string' && p.uploadedImageUrl
          ? p.uploadedImageUrl
          : typeof p.imageUrl === 'string' && p.imageUrl
            ? p.imageUrl
            : undefined;
      const imageBlobId = typeof p.imageBlobId === 'string' ? p.imageBlobId : undefined;

      if (!resolvedImageUrl && imageBlobId) {
        const blobRec = await getOfflineMediaBlob(imageBlobId, op.uid, op.businessId);
        if (blobRec) {
          resolvedImageUrl = await uploadProductImageBlob({
            uid: op.uid,
            productId: op.entityId,
            blob: blobRec.blob,
            mimeType: blobRec.mimeType,
            fileName: blobRec.fileName,
            onProgress: onMediaPct,
          });
          await updateQueuedOperation({
            ...op,
            payload: { ...p, imageUrl: resolvedImageUrl, uploadedImageUrl: resolvedImageUrl },
          });
        }
      }

      const batch = writeBatch(db);
      const logId = generateEntityId('log');
      const prodDoc = cleanObj({
        id: op.entityId,
        businessId: op.businessId,
        ownerId: resolvedOwnerId,
        createdBy: String(p.createdBy || resolvedActorUid),
        sku: clampStr(String(p.sku || ''), 64),
        name: clampStr(String(p.name || ''), 140),
        category: clampStr(String(p.category || 'General'), 80),
        unit: clampStr(String(p.unit || 'pcs'), 32),
        costPrice: Math.max(0, roundCurrency(Number(p.costPrice || 0))),
        sellingPrice: Math.max(0, roundCurrency(Number(p.sellingPrice || 0))),
        quantity: Math.max(0, roundCurrency(Number(p.quantity || 0))),
        minStockLevel: Math.max(0, roundCurrency(Number(p.minStockLevel || 0))),
        ...(p.supplierName ? { supplierName: clampStr(String(p.supplierName), 120) } : {}),
        ...(resolvedImageUrl ? { imageUrl: clampStr(resolvedImageUrl, 1500) } : {}),
        dateAdded: clampStr(String(p.dateAdded || op.recordedOfflineAtIso.slice(0, 10)), 32),
        ...(typeof p.expiryDate === 'string' && p.expiryDate.trim().length >= 8
          ? { expiryDate: clampStr(p.expiryDate, 32) }
          : {}),
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'products', op.entityId), prodDoc);
      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: op.businessId,
        ownerId: resolvedOwnerId,
        actorUid: resolvedActorUid,
        action: 'PRODUCT_CREATED',
        entityType: 'product',
        entityId: op.entityId,
        details: clampStr(`Synced offline product ${prodDoc.sku}: ${prodDoc.name}`, 500),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      if (imageBlobId) {
        await deleteOfflineMediaBlob(imageBlobId).catch(() => {});
      }
      return 'synced';
    }

    case 'product_update': {
      const serverSnap = await getDocFromServer(doc(db, 'products', op.entityId));
      const serverProd = serverSnap.exists() ? (serverSnap.data() as Product) : null;
      const conflictCheck = detectProductConflictOnServer({
        opType: 'product_update',
        baseSnapshot: op.baseSnapshot,
        serverProduct: serverProd,
      });
      if (conflictCheck.hasConflict) {
        const updates = (p.updates || {}) as Record<string, unknown>;
        await createConflictFromOp({
          op,
          entityType: 'product',
          entityLabel: String(updates.name || serverProd?.name || op.entityId),
          conflictType: conflictCheck.conflictType!,
          reason: conflictCheck.reason!,
          localValues: updates,
          serverValues: serverProd ? (serverProd as unknown as Record<string, unknown>) : {},
        });
        return 'conflict';
      }

      const updates = (p.updates || {}) as Product;
      let resolvedImageUrl =
        typeof p.uploadedImageUrl === 'string' && p.uploadedImageUrl
          ? p.uploadedImageUrl
          : updates.imageUrl;
      const imageBlobId = typeof p.imageBlobId === 'string' ? p.imageBlobId : undefined;

      if (imageBlobId && typeof p.uploadedImageUrl !== 'string') {
        const blobRec = await getOfflineMediaBlob(imageBlobId, op.uid, op.businessId);
        if (blobRec) {
          resolvedImageUrl = await uploadProductImageBlob({
            uid: op.uid,
            productId: op.entityId,
            blob: blobRec.blob,
            mimeType: blobRec.mimeType,
            fileName: blobRec.fileName,
            onProgress: onMediaPct,
          });
          await updateQueuedOperation({
            ...op,
            payload: {
              ...p,
              uploadedImageUrl: resolvedImageUrl,
              updates: { ...updates, imageUrl: resolvedImageUrl },
            },
          });
        }
      }

      const batch = writeBatch(db);
      const logId = generateEntityId('log');
      batch.update(
        doc(db, 'products', op.entityId),
        cleanObj({
          sku: clampStr(updates.sku, 64),
          name: clampStr(updates.name, 140),
          category: clampStr(updates.category, 80),
          unit: clampStr(updates.unit, 32),
          costPrice: Math.max(0, roundCurrency(updates.costPrice)),
          sellingPrice: Math.max(0, roundCurrency(updates.sellingPrice)),
          quantity: Math.max(0, roundCurrency(updates.quantity)),
          minStockLevel: Math.max(0, roundCurrency(updates.minStockLevel)),
          ...(updates.supplierName !== undefined ? { supplierName: clampStr(updates.supplierName, 120) } : {}),
          ...(resolvedImageUrl !== undefined ? { imageUrl: clampStr(resolvedImageUrl, 1500) } : {}),
          ...(updates.expiryDate !== undefined
            ? {
                expiryDate:
                  updates.expiryDate.trim().length >= 8
                    ? clampStr(updates.expiryDate, 32)
                    : deleteField(),
              }
            : {}),
          status: updates.status || 'active',
          updatedAt: serverTimestamp(),
        }),
      );
      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: op.businessId,
        ownerId: serverProd?.ownerId || resolvedOwnerId,
        actorUid: resolvedActorUid,
        action: 'PRODUCT_UPDATED',
        entityType: 'product',
        entityId: op.entityId,
        details: clampStr(`Synced offline update ${updates.name} (Qty: ${updates.quantity})`, 500),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      if (imageBlobId) {
        await deleteOfflineMediaBlob(imageBlobId).catch(() => {});
      }
      return 'synced';
    }

    case 'stock_adjust': {
      const serverSnap = await getDocFromServer(doc(db, 'products', op.entityId));
      const serverProd = serverSnap.exists() ? (serverSnap.data() as Product) : null;
      const conflictCheck = detectProductConflictOnServer({
        opType: 'stock_adjust',
        baseSnapshot: op.baseSnapshot,
        serverProduct: serverProd,
      });
      if (conflictCheck.hasConflict) {
        await createConflictFromOp({
          op,
          entityType: 'product',
          entityLabel: String(p.productName || serverProd?.name || op.entityId),
          conflictType: conflictCheck.conflictType!,
          reason: conflictCheck.reason!,
          localValues: {
            quantity: Number(p.newQuantity),
            quantityDelta: Number(p.quantityDelta),
            reason: String(p.reason || 'Adjustment'),
          },
          serverValues: serverProd ? { quantity: serverProd.quantity, unit: serverProd.unit } : {},
        });
        return 'conflict';
      }
      const newQty = Math.max(0, roundCurrency(Number(p.newQuantity)));
      const batch = writeBatch(db);
      const logId = generateEntityId('log');
      batch.update(doc(db, 'products', op.entityId), {
        quantity: newQty,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: op.businessId,
        ownerId: serverProd?.ownerId || resolvedOwnerId,
        actorUid: resolvedActorUid,
        action: 'STOCK_ADJUSTED',
        entityType: 'product',
        entityId: op.entityId,
        details: clampStr(`Synced offline stock adjust to ${newQty}. Reason: ${String(p.reason || '')}`, 500),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      return 'synced';
    }

    case 'vehicle_create': {
      const existingSnap = await getDocFromServer(doc(db, 'vehicles', op.entityId));
      if (existingSnap.exists()) return 'synced';
      const veh = p.vehicleDoc as Vehicle;
      const vehOwnerId = String(veh.ownerId || resolvedOwnerId);
      const logId = generateEntityId('log');
      const batch = writeBatch(db);
      const payload = cleanObj({
        ...veh,
        ownerId: vehOwnerId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'vehicles', op.entityId), payload);
      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: op.businessId,
        ownerId: vehOwnerId,
        actorUid: resolvedActorUid,
        action: 'VEHICLE_REGISTERED',
        entityType: 'vehicle',
        entityId: op.entityId,
        details: clampStr(`Synced offline vehicle ${veh.registration} (${veh.vehicleType})`, 500),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      return 'synced';
    }

    case 'sale_create': {
      const subSaleRef = doc(db, 'businesses', op.businessId, 'sales', op.entityId);
      const topSaleRef = doc(db, 'sales', op.entityId);
      const linkedDebtId = getLinkedSaleDebtId(op.entityId);
      const linkedDebtRef = doc(db, 'debts', linkedDebtId);
      const sp = p as unknown as OfflineSalePayload;
      const rawLineItems =
        Array.isArray(sp.lineItems) && sp.lineItems.length > 0
          ? sp.lineItems
          : Array.isArray(p.items)
            ? (p.items as SaleLineItem[])
            : [];
      const qtyByProduct = new Map<string, number>();
      const normalizedLineItems: SaleLineItem[] = rawLineItems.map((item) => {
        const qty = Math.max(0.01, roundCurrency(Number(item.quantity) || 0));
        const unitPrice = Math.max(0, roundCurrency(Number(item.unitPrice) || 0));
        const costPrice = Number.isFinite(Number(item.costPrice))
          ? Math.max(0, roundCurrency(Number(item.costPrice)))
          : 0;
        qtyByProduct.set(item.productId, safeAddMoney(qtyByProduct.get(item.productId) ?? 0, qty));
        return {
          productId: item.productId,
          sku: clampStr(item.sku, 64) || item.productId.slice(0, 16),
          productName: clampStr(item.productName, 140) || 'Product',
          unit: clampStr(item.unit, 32) || 'pcs',
          quantity: qty,
          unitPrice,
          costPrice,
          lineTotal: safeMultiplyMoney(qty, unitPrice),
        };
      });
      const uniqueProdIds = Array.from(qtyByProduct.keys());

      type SaleReplayTxResult =
        | { status: 'synced' }
        | {
            status: 'conflict';
            entityLabel: string;
            conflictType: OfflineConflictType;
            reason: string;
            localValues: Record<string, unknown>;
            serverValues: Record<string, unknown>;
          };

      const txResult = await runTransaction<SaleReplayTxResult>(db, async (tx) => {
        const [existingTopSnap, existingSubSnap, existingDebtSnap] = await Promise.all([
          tx.get(topSaleRef),
          tx.get(subSaleRef),
          tx.get(linkedDebtRef),
        ]);

        if (existingTopSnap.exists() && existingSubSnap.exists()) {
          return { status: 'synced' };
        }
        if (existingTopSnap.exists() && !existingSubSnap.exists()) {
          tx.set(subSaleRef, {
            ...sanitizeSaleMirrorData(
              existingTopSnap.data() as Record<string, unknown>,
              op.entityId,
              op.businessId,
              resolvedOwnerId,
              sp.actorUid || resolvedActorUid,
            ),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          return { status: 'synced' };
        }
        if (existingSubSnap.exists() && !existingTopSnap.exists()) {
          tx.set(topSaleRef, {
            ...sanitizeSaleMirrorData(
              existingSubSnap.data() as Record<string, unknown>,
              op.entityId,
              op.businessId,
              resolvedOwnerId,
              sp.actorUid || resolvedActorUid,
            ),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          return { status: 'synced' };
        }

        const prodSnaps = await Promise.all(
          uniqueProdIds.map((prodId) => tx.get(doc(db, 'products', prodId))),
        );
        const nextQtyByProduct = new Map<string, number>();

        for (let idx = 0; idx < uniqueProdIds.length; idx += 1) {
          const prodId = uniqueProdIds[idx];
          const soldQty = qtyByProduct.get(prodId) ?? 0;
          const prodSnap = prodSnaps[idx];
          if (!prodSnap.exists()) {
            return {
              status: 'conflict',
              entityLabel: `${sp.invoiceNumber} (${sp.customerName})`,
              conflictType: 'missing_server_record',
              reason: `Product ${prodId} referenced in offline sale no longer exists on server.`,
              localValues: { invoiceNumber: sp.invoiceNumber, totalAmount: sp.totalAmount },
              serverValues: {},
            };
          }
          const serverProd = prodSnap.data() as Product;
          const baseQty = op.baseSnapshot?.productQuantities?.[prodId] ?? serverProd.quantity;
          const rec = reconcileSaleStockOnServer({
            baseQty,
            serverQty: serverProd.quantity,
            soldQty,
          });
          if (!rec.ok) {
            return {
              status: 'conflict',
              entityLabel: `${sp.invoiceNumber} — ${serverProd.name}`,
              conflictType: rec.conflictType!,
              reason: rec.reason!,
              localValues: {
                soldQty,
                invoiceNumber: sp.invoiceNumber,
                totalAmount: sp.totalAmount,
                productId: prodId,
                productName: serverProd.name,
              },
              serverValues: { serverQty: serverProd.quantity, unit: serverProd.unit },
            };
          }
          nextQtyByProduct.set(prodId, rec.nextQty);
        }

        for (const [prodId, nextQty] of nextQtyByProduct.entries()) {
          tx.update(doc(db, 'products', prodId), {
            quantity: nextQty,
            updatedAt: serverTimestamp(),
          });
        }

        const totalAmt = roundCurrency(Number(sp.totalAmount) || 0);
        const amtPaid = roundCurrency(Number(sp.amountPaid) || 0);
        const balDue = roundCurrency(Number(sp.balanceDue) || 0);
        const safeSaleDate =
          sp.saleDate?.trim() && sp.saleDate.trim().length >= 8
            ? clampStr(sp.saleDate, 32)
            : op.recordedOfflineAtIso.slice(0, 10);
        const safeDueDate =
          sp.dueDate?.trim() && sp.dueDate.trim().length >= 8
            ? clampStr(sp.dueDate, 32)
            : safeSaleDate;
        const safeCustomer = clampStr(sp.customerName, 120) || 'Walk-in Customer';
        const hasDebtBalance = balDue > 0;

        const salePayload = cleanObj({
          id: op.entityId,
          businessId: op.businessId,
          ownerId: resolvedOwnerId,
          createdBy: sp.actorUid || resolvedActorUid,
          invoiceNumber: sp.invoiceNumber,
          customerName: safeCustomer,
          ...(sp.customerPhone?.trim() ? { customerPhone: clampStr(sp.customerPhone, 40) } : {}),
          items: normalizedLineItems,
          subtotal: roundCurrency(Number(sp.subtotal) || 0),
          taxAmount: roundCurrency(Number(sp.taxAmount) || 0),
          discountAmount: roundCurrency(Number(sp.discountAmount) || 0),
          totalAmount: totalAmt,
          totalCost: roundCurrency(Number(sp.totalCost) || 0),
          amountPaid: amtPaid,
          balanceDue: balDue,
          paymentMethod: sp.paymentMethod,
          paymentStatus: sp.paymentStatus,
          ...(sp.currency ? { currency: sp.currency } : {}),
          saleDate: safeSaleDate,
          ...(sp.dueDate?.trim() && sp.dueDate.trim().length >= 8
            ? { dueDate: safeDueDate }
            : {}),
          ...(hasDebtBalance ? { linkedDebtId } : {}),
          ...(sp.notes?.trim() ? { notes: clampStr(sp.notes, 500) } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        tx.set(topSaleRef, salePayload);
        tx.set(subSaleRef, salePayload);

        if (hasDebtBalance && !existingDebtSnap.exists()) {
          const initPayMethod: DebtPaymentMethod =
            sp.paymentMethod === 'credit' ? 'cash' : sp.paymentMethod;
          const debtStatus = classifyDebtStatus({
            originalAmount: totalAmt,
            amountPaid: amtPaid,
            remainingBalance: balDue,
            debtDate: safeSaleDate,
            dueDate: safeDueDate,
            todayIso: op.recordedOfflineAtIso.slice(0, 10),
          });
          tx.set(
            linkedDebtRef,
            cleanObj({
              id: linkedDebtId,
              businessId: op.businessId,
              ownerId: resolvedOwnerId,
              createdBy: sp.actorUid || resolvedActorUid,
              debtType: 'customer',
              counterpartyName: safeCustomer,
              ...(sp.customerPhone?.trim() ? { phone: clampStr(sp.customerPhone, 40) } : {}),
              originalAmount: totalAmt,
              amountPaid: amtPaid,
              remainingBalance: balDue,
              ...(sp.currency ? { currency: sp.currency } : {}),
              debtDate: safeSaleDate,
              dueDate: safeDueDate,
              status: debtStatus,
              saleId: op.entityId,
              invoiceNumber: sp.invoiceNumber,
              ...(sp.notes?.trim() ? { notes: clampStr(sp.notes, 500) } : {}),
              registeredAtIso: op.recordedOfflineAtIso,
              ...(amtPaid > 0
                ? { lastPaymentDate: safeSaleDate, lastPaymentMethod: initPayMethod }
                : {}),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
          );

          if (amtPaid > 0) {
            const initPayId = `pay_init_${op.entityId}`;
            tx.set(
              doc(db, 'debt_payments', initPayId),
              cleanObj({
                id: initPayId,
                debtId: linkedDebtId,
                businessId: op.businessId,
                ownerId: resolvedOwnerId,
                createdBy: sp.actorUid || resolvedActorUid,
                debtType: 'customer',
                counterpartyName: safeCustomer,
                amountPaid: amtPaid,
                ...(sp.currency ? { currency: sp.currency } : {}),
                paymentDate: safeSaleDate,
                paymentMethod: initPayMethod,
                remainingBalanceAfter: balDue,
                saleId: op.entityId,
                notes: clampStr(`Initial deposit on ${sp.invoiceNumber}`, 500),
                recordedAtIso: op.recordedOfflineAtIso,
                createdAt: serverTimestamp(),
              }),
            );
          }
        }

        const logId = generateEntityId('log');
        tx.set(doc(db, 'audit_logs', logId), {
          id: logId,
          businessId: op.businessId,
          ownerId: resolvedOwnerId,
          actorUid: resolvedActorUid,
          action: 'SALE_RECORDED',
          entityType: 'sale',
          entityId: op.entityId,
          details: clampStr(
            `Synced offline invoice ${sp.invoiceNumber} (recorded ${op.recordedOfflineAtIso}): ${sp.totalAmount}`,
            500,
          ),
          createdAt: serverTimestamp(),
        });

        return { status: 'synced' };
      });

      if (txResult.status === 'conflict') {
        await createConflictFromOp({
          op,
          entityType: 'sale',
          entityLabel: txResult.entityLabel,
          conflictType: txResult.conflictType,
          reason: txResult.reason,
          localValues: txResult.localValues,
          serverValues: txResult.serverValues,
        });
        return 'conflict';
      }

      return 'synced';
    }

    case 'debt_payment': {
      const topSaleRef = doc(db, 'sales', op.entityId);
      const subSaleRef = doc(db, 'businesses', op.businessId, 'sales', op.entityId);
      const linkedDebtRef = doc(db, 'debts', getLinkedSaleDebtId(op.entityId));
      const payDocId = `dpay_${op.clientTxId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36)}`;
      const payDocRef = doc(db, 'debt_payments', payDocId);

      const [saleSnap, subSaleSnap, linkedDebtSnap, existingPaySnap] = await Promise.all([
        getDocFromServer(topSaleRef),
        getDocFromServer(subSaleRef).catch(() => null),
        getDocFromServer(linkedDebtRef).catch(() => null),
        getDocFromServer(payDocRef).catch(() => null),
      ]);
      if (!saleSnap.exists()) {
        await createConflictFromOp({
          op,
          entityType: 'sale',
          entityLabel: String(p.invoiceNumber || op.entityId),
          conflictType: 'missing_server_record',
          reason: 'Invoice no longer exists on server.',
          localValues: p,
          serverValues: {},
        });
        return 'conflict';
      }
      const serverSale = saleSnap.data() as Sale;
      if (serverSale.paymentStatus === 'paid' || serverSale.balanceDue <= 0) {
        return 'synced'; // Already paid cleanly; avoid over-collecting
      }
      const amt = Math.max(0.01, roundCurrency(Number(p.paymentAmount)));
      const newPaid = Math.min(serverSale.totalAmount, safeAddMoney(serverSale.amountPaid, amt));
      const newBalance = Math.max(0, safeSubtractMoney(serverSale.totalAmount, newPaid));
      const newStatus: Sale['paymentStatus'] = newBalance === 0 ? 'paid' : 'partial';
      const rawMethod = (p.paymentMethod as PaymentMethod) || serverSale.paymentMethod;
      const safeDebtPayMethod: DebtPaymentMethod = rawMethod === 'credit' ? 'cash' : rawMethod;

      const paymentPatch = {
        amountPaid: newPaid,
        balanceDue: newBalance,
        paymentStatus: newStatus,
        paymentMethod: rawMethod,
        updatedAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      const logId = generateEntityId('log');
      batch.update(topSaleRef, paymentPatch);
      if (subSaleSnap?.exists()) {
        batch.update(subSaleRef, paymentPatch);
      }

      if (linkedDebtSnap?.exists()) {
        const serverDebt = linkedDebtSnap.data() as DebtRecord;
        const payDate = op.recordedOfflineAtIso.slice(0, 10) || todayIsoDate();
        const debtMath = applyDebtPaymentMath(
          serverDebt.originalAmount,
          serverDebt.amountPaid,
          Math.min(amt, serverDebt.remainingBalance),
        );
        if (debtMath.valid) {
          batch.update(linkedDebtRef, {
            amountPaid: debtMath.nextAmountPaid,
            remainingBalance: debtMath.nextRemainingBalance,
            status: classifyDebtStatus({
              originalAmount: serverDebt.originalAmount,
              amountPaid: debtMath.nextAmountPaid,
              remainingBalance: debtMath.nextRemainingBalance,
              debtDate: serverDebt.debtDate,
              dueDate: serverDebt.dueDate,
              todayIso: todayIsoDate(),
            }),
            lastPaymentDate: payDate,
            lastPaymentMethod: safeDebtPayMethod,
            updatedAt: serverTimestamp(),
          });
          if (!existingPaySnap?.exists()) {
            batch.set(
              payDocRef,
              cleanObj({
                id: payDocId,
                debtId: serverDebt.id,
                businessId: op.businessId,
                ownerId: serverDebt.ownerId || resolvedOwnerId,
                createdBy: resolvedActorUid,
                debtType: serverDebt.debtType,
                counterpartyName: serverDebt.counterpartyName,
                amountPaid: Math.min(amt, debtMath.previousBalance),
                ...(serverDebt.currency ? { currency: serverDebt.currency } : {}),
                paymentDate: payDate,
                paymentMethod: safeDebtPayMethod,
                remainingBalanceAfter: debtMath.nextRemainingBalance,
                saleId: op.entityId,
                notes: clampStr(`Payment for ${serverSale.invoiceNumber}`, 500),
                recordedAtIso: op.recordedOfflineAtIso,
                createdAt: serverTimestamp(),
              }),
            );
          }
        }
      }

      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: op.businessId,
        ownerId: serverSale.ownerId || resolvedOwnerId,
        actorUid: resolvedActorUid,
        action: 'DEBT_PAYMENT_RECORDED',
        entityType: 'sale',
        entityId: op.entityId,
        details: clampStr(`Synced offline payment ${amt} on ${serverSale.invoiceNumber}`, 500),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      return 'synced';
    }

    case 'debt_create': {
      const existingSnap = await getDocFromServer(doc(db, 'debts', op.entityId));
      if (existingSnap.exists()) return 'synced';
      const dp = p as unknown as OfflineDebtCreatePayload;
      const safeOrig = Math.max(0.01, roundCurrency(dp.originalAmount));
      const initialStatus = classifyDebtStatus({
        originalAmount: safeOrig,
        amountPaid: 0,
        remainingBalance: safeOrig,
        debtDate: dp.debtDate,
        dueDate: dp.dueDate,
        todayIso: todayIsoDate(),
      });
      const batch = writeBatch(db);
      const logId = generateEntityId('log');
      batch.set(
        doc(db, 'debts', op.entityId),
        cleanObj({
          id: op.entityId,
          businessId: op.businessId,
          ownerId: resolvedOwnerId,
          createdBy: dp.actorUid || resolvedActorUid,
          debtType: dp.debtType,
          counterpartyName: clampStr(dp.counterpartyName, 120),
          ...(dp.phone ? { phone: clampStr(dp.phone, 40) } : {}),
          originalAmount: safeOrig,
          amountPaid: 0,
          remainingBalance: safeOrig,
          ...(dp.currency ? { currency: dp.currency } : {}),
          debtDate: clampStr(dp.debtDate, 32),
          dueDate: clampStr(dp.dueDate, 32),
          status: initialStatus,
          ...(dp.notes ? { notes: clampStr(dp.notes, 500) } : {}),
          ...(typeof dp.whatsappReminderOptIn === 'boolean'
            ? { whatsappReminderOptIn: dp.whatsappReminderOptIn }
            : {}),
          ...(typeof dp.autoReminderEnabled === 'boolean'
            ? { autoReminderEnabled: dp.autoReminderEnabled }
            : {}),
          registeredAtIso: dp.registeredAtIso || op.recordedOfflineAtIso,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: op.businessId,
        ownerId: resolvedOwnerId,
        actorUid: resolvedActorUid,
        action: 'DEBT_RECORDED',
        entityType: 'debt',
        entityId: op.entityId,
        details: clampStr(
          `Synced offline ${dp.debtType} debt for ${dp.counterpartyName}: ${safeOrig}`,
          500,
        ),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      return 'synced';
    }

    case 'debt_entry_payment': {
      const dpp = p as unknown as OfflineDebtEntryPaymentPayload;
      const paymentId = dpp.paymentId || op.entityId;
      const debtRef = doc(db, 'debts', dpp.debtId);
      const paymentRef = doc(db, 'debt_payments', paymentId);

      type DebtPayReplayResult =
        | { status: 'synced' }
        | { status: 'conflict'; reason: string; serverValues: Record<string, unknown> };

      const txResult = await runTransaction<DebtPayReplayResult>(db, async (tx) => {
        const [paySnap, debtSnap] = await Promise.all([tx.get(paymentRef), tx.get(debtRef)]);
        if (paySnap.exists()) {
          return { status: 'synced' };
        }
        if (!debtSnap.exists()) {
          return {
            status: 'conflict',
            reason: 'Target debt record no longer exists on server.',
            serverValues: {},
          };
        }
        const liveDebt = debtSnap.data() as DebtRecord;
        const saleId = liveDebt.saleId || dpp.saleId;
        const topSaleRef = saleId ? doc(db, 'sales', saleId) : null;
        const subSaleRef = saleId ? doc(db, 'businesses', op.businessId, 'sales', saleId) : null;
        const [topSaleSnap, subSaleSnap] = await Promise.all([
          topSaleRef ? tx.get(topSaleRef) : Promise.resolve(null),
          subSaleRef ? tx.get(subSaleRef) : Promise.resolve(null),
        ]);

        if (liveDebt.remainingBalance <= 0 || liveDebt.status === 'paid') {
          return { status: 'synced' };
        }

        const safeAmt = Math.min(
          Math.max(0.01, roundCurrency(Number(dpp.amountPaid))),
          liveDebt.remainingBalance,
        );
        const math = applyDebtPaymentMath(
          liveDebt.originalAmount,
          liveDebt.amountPaid,
          safeAmt,
        );
        if (!math.valid) {
          return {
            status: 'conflict',
            reason: math.reason || 'Payment exceeds remaining debt balance on server.',
            serverValues: { remainingBalance: liveDebt.remainingBalance },
          };
        }

        const safeDate =
          typeof dpp.paymentDate === 'string' && dpp.paymentDate.trim().length >= 8
            ? clampStr(dpp.paymentDate, 32)
            : todayIsoDate();
        const nextStatus = classifyDebtStatus({
          originalAmount: liveDebt.originalAmount,
          amountPaid: math.nextAmountPaid,
          remainingBalance: math.nextRemainingBalance,
          debtDate: liveDebt.debtDate,
          dueDate: liveDebt.dueDate,
          todayIso: todayIsoDate(),
        });

        tx.update(debtRef, {
          amountPaid: math.nextAmountPaid,
          remainingBalance: math.nextRemainingBalance,
          status: nextStatus,
          lastPaymentDate: safeDate,
          lastPaymentMethod: dpp.paymentMethod,
          updatedAt: serverTimestamp(),
        });

        tx.set(
          paymentRef,
          cleanObj({
            id: paymentId,
            debtId: liveDebt.id,
            businessId: op.businessId,
            ownerId: liveDebt.ownerId || resolvedOwnerId,
            createdBy: dpp.actorUid || resolvedActorUid,
            debtType: liveDebt.debtType,
            counterpartyName: liveDebt.counterpartyName,
            amountPaid: safeAmt,
            ...(liveDebt.currency ? { currency: liveDebt.currency } : {}),
            paymentDate: safeDate,
            paymentMethod: dpp.paymentMethod,
            remainingBalanceAfter: math.nextRemainingBalance,
            ...(saleId ? { saleId } : {}),
            ...(dpp.notes ? { notes: clampStr(dpp.notes, 500) } : {}),
            recordedAtIso: dpp.recordedAtIso || op.recordedOfflineAtIso,
            createdAt: serverTimestamp(),
          }),
        );

        const salePatch = {
          amountPaid: math.nextAmountPaid,
          balanceDue: math.nextRemainingBalance,
          paymentStatus: math.isFullyPaid ? ('paid' as const) : ('partial' as const),
          paymentMethod: dpp.paymentMethod,
          updatedAt: serverTimestamp(),
        };
        if (topSaleRef && topSaleSnap?.exists()) {
          tx.update(topSaleRef, salePatch);
        }
        if (subSaleRef && subSaleSnap?.exists()) {
          tx.update(subSaleRef, salePatch);
        }

        const logId = generateEntityId('log');
        tx.set(doc(db, 'audit_logs', logId), {
          id: logId,
          businessId: op.businessId,
          ownerId: liveDebt.ownerId || resolvedOwnerId,
          actorUid: resolvedActorUid,
          action: 'DEBT_PAYMENT_RECORDED',
          entityType: 'debt_payment',
          entityId: paymentId,
          details: clampStr(
            `Synced offline payment ${safeAmt} for ${liveDebt.counterpartyName}. Remaining: ${math.nextRemainingBalance}`,
            500,
          ),
          createdAt: serverTimestamp(),
        });

        return { status: 'synced' };
      });

      if (txResult.status === 'conflict') {
        await createConflictFromOp({
          op,
          entityType: 'debt',
          entityLabel: String(dpp.counterpartyName || dpp.debtId),
          conflictType: 'missing_server_record',
          reason: txResult.reason,
          localValues: p,
          serverValues: txResult.serverValues,
        });
        return 'conflict';
      }
      return 'synced';
    }

    case 'expense_create': {
      const existingSnap = await getDocFromServer(doc(db, 'expenses', op.entityId));
      if (existingSnap.exists()) return 'synced';
      const ep = p as unknown as OfflineExpensePayload;
      const safeAmount = Math.max(0.01, roundCurrency(ep.amount));
      const batch = writeBatch(db);
      const logId = generateEntityId('log');
      batch.set(
        doc(db, 'expenses', op.entityId),
        cleanObj({
          id: op.entityId,
          businessId: op.businessId,
          ownerId: resolvedOwnerId,
          createdBy: ep.actorUid || resolvedActorUid,
          title: clampStr(ep.title, 140),
          category: ep.category,
          ...(ep.customCategoryLabel?.trim()
            ? { customCategoryLabel: clampStr(ep.customCategoryLabel, 60) }
            : {}),
          amount: safeAmount,
          ...(ep.vendor ? { vendor: clampStr(ep.vendor, 120) } : {}),
          paymentMethod: ep.paymentMethod,
          ...(ep.reference ? { reference: clampStr(ep.reference, 80) } : {}),
          ...(ep.currency ? { currency: ep.currency } : {}),
          expenseDate: ep.expenseDate,
          ...(ep.expenseTime?.trim() ? { expenseTime: clampStr(ep.expenseTime, 12) } : {}),
          ...(ep.dueDate && ep.dueDate.trim().length >= 8 ? { dueDate: clampStr(ep.dueDate, 32) } : {}),
          ...(ep.paymentStatus ? { paymentStatus: ep.paymentStatus } : {}),
          ...(ep.obligationType ? { obligationType: ep.obligationType } : {}),
          ...(ep.notes ? { notes: clampStr(ep.notes, 500) } : {}),
          ...(ep.receiptUrl ? { receiptUrl: clampStr(ep.receiptUrl, 600) } : {}),
          ...(ep.receiptPublicId ? { receiptPublicId: clampStr(ep.receiptPublicId, 240) } : {}),
          ...(ep.inputSource ? { inputSource: ep.inputSource } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: op.businessId,
        ownerId: resolvedOwnerId,
        actorUid: resolvedActorUid,
        action: 'EXPENSE_RECORDED',
        entityType: 'expense',
        entityId: op.entityId,
        details: clampStr(`Synced offline expense ${ep.title}: ${safeAmount}`, 500),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      return 'synced';
    }

    case 'expense_update': {
      const serverSnap = await getDocFromServer(doc(db, 'expenses', op.entityId));
      const serverExp = serverSnap.exists() ? (serverSnap.data() as Expense) : null;
      const cfl = detectGenericRecordConflict({
        baseUpdatedAtMs: op.baseSnapshot?.updatedAtMs,
        serverRecord: serverExp,
      });
      if (cfl.hasConflict) {
        const updates = (p.updates || {}) as Record<string, unknown>;
        await createConflictFromOp({
          op,
          entityType: 'expense',
          entityLabel: String(updates.title || serverExp?.title || op.entityId),
          conflictType: cfl.conflictType!,
          reason: cfl.reason!,
          localValues: updates,
          serverValues: serverExp ? (serverExp as unknown as Record<string, unknown>) : {},
        });
        return 'conflict';
      }
      const updates = (p.updates || {}) as Expense;
      const batch = writeBatch(db);
      const logId = generateEntityId('log');
      batch.update(
        doc(db, 'expenses', op.entityId),
        cleanObj({
          title: clampStr(updates.title, 140),
          category: updates.category,
          ...(updates.customCategoryLabel !== undefined
            ? {
                customCategoryLabel: updates.customCategoryLabel.trim()
                  ? clampStr(updates.customCategoryLabel, 60)
                  : deleteField(),
              }
            : {}),
          amount: Math.max(0.01, roundCurrency(updates.amount)),
          ...(updates.vendor !== undefined ? { vendor: clampStr(updates.vendor, 120) } : {}),
          paymentMethod: updates.paymentMethod,
          ...(updates.reference !== undefined ? { reference: clampStr(updates.reference, 80) } : {}),
          expenseDate: updates.expenseDate,
          ...(updates.expenseTime !== undefined
            ? {
                expenseTime: updates.expenseTime.trim()
                  ? clampStr(updates.expenseTime, 12)
                  : deleteField(),
              }
            : {}),
          ...(updates.dueDate !== undefined
            ? {
                dueDate:
                  updates.dueDate.trim().length >= 8
                    ? clampStr(updates.dueDate, 32)
                    : deleteField(),
              }
            : {}),
          ...(updates.paymentStatus !== undefined ? { paymentStatus: updates.paymentStatus } : {}),
          ...(updates.obligationType !== undefined ? { obligationType: updates.obligationType } : {}),
          ...(updates.notes !== undefined ? { notes: clampStr(updates.notes, 500) } : {}),
          ...(updates.receiptUrl !== undefined
            ? {
                receiptUrl: updates.receiptUrl.trim()
                  ? clampStr(updates.receiptUrl, 600)
                  : deleteField(),
              }
            : {}),
          ...(updates.receiptPublicId !== undefined
            ? {
                receiptPublicId: updates.receiptPublicId.trim()
                  ? clampStr(updates.receiptPublicId, 240)
                  : deleteField(),
              }
            : {}),
          ...(updates.inputSource !== undefined ? { inputSource: updates.inputSource } : {}),
          updatedAt: serverTimestamp(),
        }),
      );
      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: op.businessId,
        ownerId: serverExp?.ownerId || resolvedOwnerId,
        actorUid: resolvedActorUid,
        action: 'EXPENSE_UPDATED',
        entityType: 'expense',
        entityId: op.entityId,
        details: clampStr(`Synced offline expense edit ${updates.title}`, 500),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      return 'synced';
    }

    case 'customer_create': {
      const existingSnap = await getDocFromServer(doc(db, 'customers', op.entityId));
      if (existingSnap.exists()) return 'synced';
      const batch = writeBatch(db);
      const logId = generateEntityId('log');
      batch.set(
        doc(db, 'customers', op.entityId),
        cleanObj({
          id: op.entityId,
          businessId: op.businessId,
          ownerId: resolvedOwnerId,
          createdBy: String(p.createdBy || resolvedActorUid),
          name: clampStr(String(p.name || ''), 120),
          ...(p.phone ? { phone: clampStr(String(p.phone), 40) } : {}),
          ...(p.email ? { email: clampStr(String(p.email), 120) } : {}),
          ...(p.location ? { location: clampStr(String(p.location), 120) } : {}),
          creditLimit: Math.max(0, roundCurrency(Number(p.creditLimit || 0))),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: op.businessId,
        ownerId: resolvedOwnerId,
        actorUid: resolvedActorUid,
        action: 'CUSTOMER_CREATED',
        entityType: 'customer',
        entityId: op.entityId,
        details: clampStr(`Synced offline customer ${String(p.name || '')}`, 500),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      return 'synced';
    }

    case 'customer_update': {
      const serverSnap = await getDocFromServer(doc(db, 'customers', op.entityId));
      const serverCust = serverSnap.exists() ? (serverSnap.data() as Customer) : null;
      const cfl = detectGenericRecordConflict({
        baseUpdatedAtMs: op.baseSnapshot?.updatedAtMs,
        serverRecord: serverCust,
      });
      if (cfl.hasConflict) {
        const updates = (p.updates || {}) as Record<string, unknown>;
        await createConflictFromOp({
          op,
          entityType: 'customer',
          entityLabel: String(updates.name || serverCust?.name || op.entityId),
          conflictType: cfl.conflictType!,
          reason: cfl.reason!,
          localValues: updates,
          serverValues: serverCust ? (serverCust as unknown as Record<string, unknown>) : {},
        });
        return 'conflict';
      }
      const updates = (p.updates || {}) as Customer;
      const batch = writeBatch(db);
      batch.update(
        doc(db, 'customers', op.entityId),
        cleanObj({
          name: clampStr(updates.name, 120),
          ...(updates.phone !== undefined ? { phone: clampStr(updates.phone, 40) } : {}),
          ...(updates.email !== undefined ? { email: clampStr(updates.email, 120) } : {}),
          ...(updates.location !== undefined ? { location: clampStr(updates.location, 120) } : {}),
          creditLimit: Math.max(0, roundCurrency(updates.creditLimit ?? 0)),
          updatedAt: serverTimestamp(),
        }),
      );
      await batch.commit();
      return 'synced';
    }

    case 'order_create': {
      const existingSnap = await getDocFromServer(doc(db, 'marketplace_orders', op.entityId));
      if (existingSnap.exists()) return 'synced';
      const batch = writeBatch(db);
      const logId = generateEntityId('log');
      batch.set(
        doc(db, 'marketplace_orders', op.entityId),
        cleanObj({
          id: op.entityId,
          businessId: op.businessId,
          ownerId: resolvedOwnerId,
          createdBy: String(p.createdBy || resolvedActorUid),
          orderNumber: String(p.orderNumber),
          listingId: String(p.listingId),
          productTitle: clampStr(String(p.productTitle || ''), 140),
          buyerName: clampStr(String(p.buyerName || ''), 120),
          supplierName: clampStr(String(p.supplierName || ''), 120),
          quantity: Math.max(1, roundCurrency(Number(p.quantity || 1))),
          unitPrice: Math.max(0, roundCurrency(Number(p.unitPrice || 0))),
          totalAmount: Math.max(0, roundCurrency(Number(p.totalAmount || 0))),
          ...(p.currency ? { currency: p.currency } : {}),
          paymentStatus: 'pending',
          orderStatus: 'pending',
          orderDate: String(p.orderDate),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: op.businessId,
        ownerId: resolvedOwnerId,
        actorUid: resolvedActorUid,
        action: 'MARKETPLACE_ORDER_CREATED',
        entityType: 'order',
        entityId: op.entityId,
        details: clampStr(`Synced offline order ${String(p.orderNumber)}`, 500),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      return 'synced';
    }

    case 'order_update': {
      const serverSnap = await getDocFromServer(doc(db, 'marketplace_orders', op.entityId));
      const serverOrder = serverSnap.exists() ? (serverSnap.data() as MarketplaceOrder) : null;
      const cfl = detectGenericRecordConflict({
        baseUpdatedAtMs: op.baseSnapshot?.updatedAtMs,
        serverRecord: serverOrder,
        terminalStatuses: ['completed', 'cancelled'],
      });
      if (cfl.hasConflict) {
        await createConflictFromOp({
          op,
          entityType: 'order',
          entityLabel: String(p.orderNumber || op.entityId),
          conflictType: cfl.conflictType!,
          reason: cfl.reason!,
          localValues: { orderStatus: p.orderStatus, paymentStatus: p.paymentStatus },
          serverValues: serverOrder
            ? { orderStatus: serverOrder.orderStatus, paymentStatus: serverOrder.paymentStatus }
            : {},
        });
        return 'conflict';
      }
      const batch = writeBatch(db);
      const logId = generateEntityId('log');
      batch.update(doc(db, 'marketplace_orders', op.entityId), {
        orderStatus: p.orderStatus,
        paymentStatus: p.paymentStatus,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: op.businessId,
        ownerId: serverOrder?.ownerId || resolvedOwnerId,
        actorUid: resolvedActorUid,
        action: 'MARKETPLACE_ORDER_UPDATED',
        entityType: 'order',
        entityId: op.entityId,
        details: clampStr(`Synced offline order update ${String(p.orderNumber)}`, 500),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      return 'synced';
    }

    case 'shipment_create': {
      const existingSnap = await getDocFromServer(doc(db, 'shipments', op.entityId));
      if (existingSnap.exists()) return 'synced';
      const shp = p.shipmentDoc as Shipment;
      const shpOwnerId = String(shp.ownerId || resolvedOwnerId);
      const eventId = generateEntityId('ev');
      const logId = generateEntityId('log');
      const batch = writeBatch(db);
      const payload = cleanObj({
        ...shp,
        ownerId: shpOwnerId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'shipments', op.entityId), payload);
      const initEv: ShipmentEvent = {
        id: eventId,
        businessId: op.businessId,
        ownerId: shpOwnerId,
        shipmentId: op.entityId,
        trackingCode: shp.trackingCode,
        ...getDriverScopeFields(shp),
        status: 'shipment_created',
        location: shp.origin,
        description: clampStr(`Shipment ${shp.trackingCode} synced from offline record`, 400),
        source: 'manual',
        actorUid: resolvedActorUid,
        actorName: String(p.actorName || 'NEXORA User'),
        timestampIso: op.recordedOfflineAtIso,
      };
      batch.set(doc(db, 'shipment_events', eventId), {
        ...initEv,
        createdAt: serverTimestamp(),
      });
      if (p.publishPublicTracking !== false) {
        const publicRec = sanitizePublicShipmentRecord({ shipment: shp, events: [initEv] });
        batch.set(doc(db, 'public_shipments', shp.trackingCode), buildPublicBatchPayload(publicRec));
      }
      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: op.businessId,
        ownerId: shpOwnerId,
        actorUid: resolvedActorUid,
        action: 'SHIPMENT_CREATED',
        entityType: 'shipment',
        entityId: op.entityId,
        details: clampStr(`Synced offline shipment ${shp.trackingCode}`, 500),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      return 'synced';
    }

    case 'shipment_status_update': {
      const serverSnap = await getDocFromServer(doc(db, 'shipments', op.entityId));
      const serverShp = serverSnap.exists() ? (serverSnap.data() as Shipment) : null;
      const cfl = detectGenericRecordConflict({
        baseUpdatedAtMs: op.baseSnapshot?.updatedAtMs,
        serverRecord: serverShp,
        terminalStatuses: ['delivered', 'cancelled', 'returned'],
      });
      if (cfl.hasConflict) {
        await createConflictFromOp({
          op,
          entityType: 'shipment',
          entityLabel: String(p.trackingCode || op.entityId),
          conflictType: cfl.conflictType!,
          reason: cfl.reason!,
          localValues: { status: p.nextStatus, location: p.location },
          serverValues: serverShp
            ? { status: serverShp.status, latestLocation: serverShp.latestLocation }
            : {},
        });
        return 'conflict';
      }
      const nextStatus = p.nextStatus as NxShipmentStatus;
      const cleanLoc = clampStr(String(p.location || serverShp!.latestLocation || serverShp!.origin), 140);
      const eventId = generateEntityId('ev');
      const trackingCodeUpper = serverShp!.trackingCode.trim().toUpperCase();
      const batch = writeBatch(db);
      const shpUpdates: Record<string, unknown> = {
        status: nextStatus,
        latestLocation: cleanLoc,
        updatedAt: serverTimestamp(),
      };
      if (nextStatus === 'delivered') {
        shpUpdates.deliveredAt = op.recordedOfflineAtIso;
        shpUpdates.liveGpsEnabled = false;
      } else if (nextStatus === 'cancelled' || nextStatus === 'returned') {
        shpUpdates.liveGpsEnabled = false;
      }
      batch.update(doc(db, 'shipments', op.entityId), shpUpdates);
      const nextEvent: ShipmentEvent = {
        id: eventId,
        businessId: serverShp!.businessId,
        ownerId: serverShp!.ownerId,
        shipmentId: serverShp!.id,
        trackingCode: trackingCodeUpper,
        ...getDriverScopeFields(serverShp!),
        status: nextStatus,
        location: cleanLoc,
        description: clampStr(String(p.description || `${getStatusMeta(nextStatus).enLabel} (${cleanLoc})`), 400),
        source: (p.source as ShipmentEvent['source']) || 'manual',
        actorUid: String(p.actorUid || op.uid),
        actorName: clampStr(String(p.actorName || 'NEXORA Staff'), 120),
        timestampIso: op.recordedOfflineAtIso,
      };
      batch.set(doc(db, 'shipment_events', eventId), {
        ...nextEvent,
        createdAt: serverTimestamp(),
      });
      if (p.publishPublicTracking !== false) {
        const publicRec = sanitizePublicShipmentRecord({
          shipment: {
            ...serverShp!,
            status: nextStatus,
            latestLocation: cleanLoc,
            ...(nextStatus === 'delivered'
              ? { deliveredAt: op.recordedOfflineAtIso, liveGpsEnabled: false }
              : nextStatus === 'cancelled' || nextStatus === 'returned'
                ? { liveGpsEnabled: false }
                : {}),
          },
          events: [nextEvent],
        });
        batch.set(doc(db, 'public_shipments', trackingCodeUpper), buildPublicBatchPayload(publicRec));
      }
      await batch.commit();
      return 'synced';
    }

    case 'social_post_create': {
      const sp = p as unknown as OfflineSocialPostPayload;
      const existingSnap = await getDocFromServer(doc(db, 'social_posts', sp.postId));
      if (existingSnap.exists()) return 'synced';

      let mediaUrl: string | undefined = sp.uploadedMediaUrl;
      let posterUrl: string | undefined = sp.uploadedPosterUrl;
      const mediaUrls: string[] = Array.isArray(sp.uploadedMediaUrls)
        ? sp.uploadedMediaUrls.filter((u) => isSafeHttpUrl(u))
        : mediaUrl && isSafeHttpUrl(mediaUrl)
          ? [mediaUrl]
          : [];

      const persistSocialMediaUrls = async () => {
        await updateQueuedOperation({
          ...op,
          payload: {
            ...op.payload,
            ...(mediaUrl ? { uploadedMediaUrl: mediaUrl } : {}),
            ...(mediaUrls.length > 0 ? { uploadedMediaUrls: mediaUrls } : {}),
            ...(posterUrl ? { uploadedPosterUrl: posterUrl } : {}),
          },
        }).catch(() => {});
      };

      if (sp.type === 'video' && !posterUrl && sp.posterBlobId) {
        const posterRec = await getOfflineMediaBlob(sp.posterBlobId, op.uid, op.businessId);
        if (posterRec) {
          const posterExt = posterRec.mimeType === 'image/webp' ? 'webp' : 'jpg';
          try {
            posterUrl = await uploadBlobWithProgress(
              `social_media/${sp.authorUid}/posts/posters/${sp.postId}.${posterExt}`,
              posterRec.blob,
              posterRec.mimeType || 'image/jpeg',
              (pct) => onMediaPct?.(Math.round(pct * 0.15)),
              { expectedUid: sp.authorUid },
            );
            await persistSocialMediaUrls();
          } catch (posterErr) {
            const code = String((posterErr as { code?: unknown } | null)?.code || '');
            const msg = String((posterErr as { message?: unknown } | null)?.message || '').toLowerCase();
            if (
              code.includes('unauthorized') ||
              code.includes('unauthenticated') ||
              code.includes('bucket-not-found') ||
              msg.includes('404') ||
              msg.includes('bucket')
            ) {
              throw posterErr;
            }
            posterUrl = undefined;
          }
        }
      }

      if (sp.type === 'photo' && Array.isArray(sp.mediaBlobIds) && sp.mediaBlobIds.length > 0) {
        const photoBlobIds = sp.mediaBlobIds.filter((id) => !id.endsWith('_poster')).slice(0, 6);
        for (let i = 0; i < photoBlobIds.length; i++) {
          if (isSafeHttpUrl(mediaUrls[i])) continue;
          const blobRec = await getOfflineMediaBlob(photoBlobIds[i], op.uid, op.businessId);
          if (!blobRec) {
            throw new Error('Queued photo attachment is missing from local storage.');
          }
          const uploaded = await uploadBlobWithProgress(
            `social_media/${sp.authorUid}/posts/${sp.postId}_${i}_${blobRec.fileName}`,
            blobRec.blob,
            blobRec.mimeType || 'image/webp',
            (pct) =>
              onMediaPct?.(Math.round(((i + pct / 100) / Math.max(1, photoBlobIds.length)) * 100)),
            { expectedUid: sp.authorUid },
          );
          if (!isSafeHttpUrl(uploaded)) {
            throw new Error('Photo upload did not return a confirmed storage URL.');
          }
          mediaUrls[i] = uploaded;
          if (!mediaUrl) mediaUrl = uploaded;
          await persistSocialMediaUrls();
        }
      } else if (!mediaUrl && sp.mediaBlobId) {
        const blobRec = await getOfflineMediaBlob(sp.mediaBlobId, op.uid, op.businessId);
        if (!blobRec) {
          throw new Error('Queued media attachment is missing from local storage.');
        }
        if (sp.type === 'video') {
          const mime = normalizeVideoMimeType(blobRec.fileName, blobRec.mimeType);
          const ext = mime === 'video/webm' ? 'webm' : mime === 'video/quicktime' ? 'mov' : 'mp4';
          mediaUrl = await uploadBlobWithProgress(
            `social_media/${sp.authorUid}/posts/videos/${sp.postId}.${ext}`,
            blobRec.blob,
            mime,
            (pct) => onMediaPct?.(posterUrl ? 15 + Math.round(pct * 0.85) : pct),
            { expectedUid: sp.authorUid },
          );
        } else {
          mediaUrl = await uploadBlobWithProgress(
            `social_media/${sp.authorUid}/posts/${sp.postId}_${blobRec.fileName}`,
            blobRec.blob,
            blobRec.mimeType || 'image/webp',
            onMediaPct,
            { expectedUid: sp.authorUid },
          );
          if (isSafeHttpUrl(mediaUrl) && !mediaUrls.includes(mediaUrl)) {
            mediaUrls.unshift(mediaUrl);
          }
        }
        await persistSocialMediaUrls();
      }

      if (sp.type === 'video' && !isSafeHttpUrl(mediaUrl)) {
        throw new Error('Video upload did not return a confirmed storage URL. Will retry.');
      }
      if (sp.type === 'photo' && mediaUrls.filter((u) => isSafeHttpUrl(u)).length === 0) {
        throw new Error('Photo upload did not return a confirmed storage URL. Will retry.');
      }

      const finalMediaUrls =
        sp.type === 'photo' ? mediaUrls.filter((u) => isSafeHttpUrl(u)).slice(0, 6) : [];
      const finalPrimaryUrl =
        sp.type === 'photo' ? finalMediaUrls[0] : mediaUrl;

      let actualVerified = false;
      try {
        const profSnap = await getDoc(doc(db, 'social_business_profiles', sp.businessId));
        if (profSnap.exists()) {
          actualVerified = Boolean((profSnap.data() as SocialBusinessProfile).verified);
        }
      } catch {
        actualVerified = false;
      }

      const postData = cleanObj({
        id: sp.postId,
        businessId: sp.businessId,
        ownerId: sp.ownerId,
        authorUid: sp.authorUid,
        businessName: sanitizePublicText(sp.businessName, 120) || 'NEXORA Business',
        ...(isSafeHttpUrl(sp.businessLogoUrl) ? { businessLogoUrl: sp.businessLogoUrl } : {}),
        businessVerified: actualVerified,
        type: sp.type,
        category: sanitizePublicText(sp.category, 80) || 'Retail',
        location: sanitizePublicText(sp.location, 120) || 'HQ',
        country: sanitizePublicText(sp.country, 80) || 'Global',
        caption: sanitizePublicText(sp.caption, 600) || sp.businessName,
        ...(sp.description ? { description: sanitizePublicText(sp.description, 2000) } : {}),
        ...(finalPrimaryUrl ? { mediaUrl: finalPrimaryUrl } : {}),
        ...(finalMediaUrls.length > 0 ? { mediaUrls: finalMediaUrls } : {}),
        ...(posterUrl ? { posterUrl } : {}),
        ...(sp.mediaMimeType ? { mediaMimeType: sp.mediaMimeType.slice(0, 64) } : {}),
        ...(typeof sp.mediaSizeBytes === 'number' ? { mediaSizeBytes: Math.round(sp.mediaSizeBytes) } : {}),
        ...(typeof sp.videoDurationSec === 'number'
          ? { videoDurationSec: Math.max(0, Math.min(120, sp.videoDurationSec)) }
          : {}),
        products: (sp.products || []).slice(0, 10).map((item) =>
          cleanObj({
            id: item.id,
            name: sanitizePublicText(item.name, 120),
            price: Math.max(0, Number(item.price) || 0),
            currency: item.currency,
            availableQty: Math.max(0, Math.round(Number(item.availableQty) || 0)),
            description: sanitizePublicText(item.description, 400),
            category: sanitizePublicText(item.category || sp.category, 80) || 'Retail',
            ...(isSafeHttpUrl(item.imageUrl) ? { imageUrl: item.imageUrl } : {}),
            location: sanitizePublicText(item.location || sp.location, 120),
          }),
        ),
        likesCount: 0,
        commentsCount: 0,
        savesCount: 0,
        sharesCount: 0,
        viewsCount: 0,
        shareCode: sp.shareCode,
        visibility: sp.visibility,
        moderationStatus: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const batch = writeBatch(db);
      batch.set(doc(db, 'social_posts', sp.postId), postData);
      const profSnap = await getDoc(doc(db, 'social_business_profiles', sp.businessId));
      if (profSnap.exists()) {
        batch.update(doc(db, 'social_business_profiles', sp.businessId), {
          postCount: increment(1),
          ...(sp.type === 'video' ? { videoCount: increment(1) } : {}),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      return 'synced';
    }

    case 'social_status_create': {
      const ss = p as unknown as OfflineSocialStatusPayload;
      const existingSnap = await getDocFromServer(doc(db, 'social_statuses', ss.statusId));
      if (existingSnap.exists()) return 'synced';

      let mediaUrl: string | undefined = ss.uploadedMediaUrl;
      let posterUrl: string | undefined = ss.uploadedPosterUrl;

      const persistStatusMediaUrls = async () => {
        await updateQueuedOperation({
          ...op,
          payload: {
            ...op.payload,
            ...(mediaUrl ? { uploadedMediaUrl: mediaUrl } : {}),
            ...(posterUrl ? { uploadedPosterUrl: posterUrl } : {}),
          },
        }).catch(() => {});
      };

      if (ss.statusType === 'video' && !posterUrl && ss.posterBlobId) {
        const posterRec = await getOfflineMediaBlob(ss.posterBlobId, op.uid, op.businessId);
        if (posterRec) {
          const posterExt = posterRec.mimeType === 'image/webp' ? 'webp' : 'jpg';
          try {
            posterUrl = await uploadBlobWithProgress(
              `social_media/${ss.authorUid}/statuses/posters/${ss.statusId}.${posterExt}`,
              posterRec.blob,
              posterRec.mimeType || 'image/jpeg',
              (pct) => onMediaPct?.(Math.round(pct * 0.15)),
              { expectedUid: ss.authorUid },
            );
            await persistStatusMediaUrls();
          } catch (posterErr) {
            const code = String((posterErr as { code?: unknown } | null)?.code || '');
            const msg = String((posterErr as { message?: unknown } | null)?.message || '').toLowerCase();
            if (
              code.includes('unauthorized') ||
              code.includes('unauthenticated') ||
              code.includes('bucket-not-found') ||
              msg.includes('404') ||
              msg.includes('bucket')
            ) {
              throw posterErr;
            }
            posterUrl = undefined;
          }
        }
      }

      if (!mediaUrl && ss.mediaBlobId) {
        const blobRec = await getOfflineMediaBlob(ss.mediaBlobId, op.uid, op.businessId);
        if (!blobRec) throw new Error('Queued status media missing from local storage.');
        if (ss.statusType === 'video') {
          const mime = normalizeVideoMimeType(blobRec.fileName, blobRec.mimeType);
          const ext = mime === 'video/webm' ? 'webm' : mime === 'video/quicktime' ? 'mov' : 'mp4';
          mediaUrl = await uploadBlobWithProgress(
            `social_media/${ss.authorUid}/statuses/videos/${ss.statusId}.${ext}`,
            blobRec.blob,
            mime,
            (pct) => onMediaPct?.(posterUrl ? 15 + Math.round(pct * 0.85) : pct),
            { expectedUid: ss.authorUid },
          );
        } else {
          mediaUrl = await uploadBlobWithProgress(
            `social_media/${ss.authorUid}/statuses/${ss.statusId}_${blobRec.fileName}`,
            blobRec.blob,
            blobRec.mimeType,
            onMediaPct,
            { expectedUid: ss.authorUid },
          );
        }
        await persistStatusMediaUrls();
      }

      if ((ss.statusType === 'photo' || ss.statusType === 'video') && !isSafeHttpUrl(mediaUrl)) {
        throw new Error('Status media upload did not return a confirmed storage URL.');
      }

      const statusDoc = cleanObj({
        id: ss.statusId,
        businessId: ss.businessId,
        ownerId: ss.ownerId,
        authorUid: ss.authorUid,
        businessName: sanitizePublicText(ss.businessName, 120) || 'NEXORA Business',
        ...(isSafeHttpUrl(ss.businessLogoUrl) ? { businessLogoUrl: ss.businessLogoUrl } : {}),
        statusType: ss.statusType,
        ...(mediaUrl ? { mediaUrl } : {}),
        ...(posterUrl ? { posterUrl } : {}),
        caption: sanitizePublicText(ss.caption, 400) || ss.businessName,
        ...(ss.textBgColor ? { textBgColor: ss.textBgColor } : {}),
        privacy: ss.privacy,
        ...(ss.expiresIn24h ? { expiresAtIso: compute24HourExpiryIso() } : {}),
        viewsCount: 0,
        moderationStatus: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const batch = writeBatch(db);
      batch.set(doc(db, 'social_statuses', ss.statusId), statusDoc);
      await batch.commit();
      return 'synced';
    }

    default:
      return 'synced';
  }
}

let activeSyncInFlight: Promise<SyncFlushResult> | null = null;

export async function syncPendingOperationsForScope(params: {
  uid: string;
  businessId: string;
  forceAllFailed?: boolean;
  onProgress?: (progress: SyncProgressUpdate) => void;
}): Promise<SyncFlushResult> {
  if (activeSyncInFlight) return activeSyncInFlight;

  activeSyncInFlight = (async (): Promise<SyncFlushResult> => {
    if (!params.uid || !params.businessId || isNavigatorOffline()) {
      const existing = await listQueuedOperationsForScope(params.uid, params.businessId);
      return {
        syncedCount: 0,
        conflictCount: existing.filter((x) => x.status === 'conflict').length,
        failedCount: existing.filter((x) => x.status === 'failed').length,
        remainingCount: existing.length,
        lastVerifiedSyncAtIso: null,
      };
    }

    const [rawQueue, appliedSet] = await Promise.all([
      listQueuedOperationsForScope(params.uid, params.businessId),
      getAppliedTxSetForUser(params.uid),
    ]);

    const actionable = dedupeSyncQueue(rawQueue, appliedSet).filter((item) => {
      if (item.status === 'conflict') return false;
      if (!params.forceAllFailed && item.status === 'failed' && item.nextRetryAtMs > Date.now()) {
        return false;
      }
      return true;
    });

    let syncedCount = 0;
    let conflictCount = 0;
    let failedCount = 0;
    let lastVerifiedSyncAtIso: string | null = null;

    for (let i = 0; i < actionable.length; i += 1) {
      const op = actionable[i];
      if (isNavigatorOffline()) break;

      const validation = validateQueuedOperation(op);
      if (!validation.valid) {
        await updateQueuedOperation({
          ...op,
          status: 'failed',
          lastError: validation.reason || 'Validation rejected before sync.',
          attemptCount: op.attemptCount + 1,
          nextRetryAtMs: Date.now() + 86_400_000,
        });
        failedCount += 1;
        emitOfflineQueueEvent();
        continue;
      }

      await updateQueuedOperation({ ...op, status: 'syncing' });
      emitOfflineQueueEvent();

      params.onProgress?.({
        total: actionable.length,
        completed: i,
        currentOpId: op.id,
        currentSummary: op.summary,
      });

      try {
        const outcome = await replaySingleOperationToFirestore(op, (mediaPct) => {
          params.onProgress?.({
            total: actionable.length,
            completed: i,
            currentOpId: op.id,
            currentSummary: op.summary,
            mediaPct,
          });
        });

        if (outcome === 'conflict') {
          conflictCount += 1;
          emitOfflineQueueEvent();
          continue;
        }

        await markTxApplied({
          clientTxId: op.clientTxId,
          uid: op.uid,
          businessId: op.businessId,
          opType: op.opType,
          entityId: op.entityId,
          appliedAtMs: Date.now(),
        });
        await removeQueuedOperation(op.id);
        syncedCount += 1;
        lastVerifiedSyncAtIso = new Date().toISOString();
        performanceMonitor.recordBackgroundSync(Date.now() - op.createdAtMs, true);
        emitOfflineQueueEvent();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (isLikelyNetworkFailure(err)) {
          const nextAttempt = op.attemptCount + 1;
          await updateQueuedOperation({
            ...op,
            status: 'pending',
            attemptCount: nextAttempt,
            lastError: 'Connection interrupted during sync — waiting for network.',
            nextRetryAtMs: Date.now() + computeNextRetryDelayMs(nextAttempt),
          });
          emitOfflineQueueEvent();
          break;
        }

        const nextAttempt = op.attemptCount + 1;
        const permFail = isPermanentAuthOrRuleError(err);
        await updateQueuedOperation({
          ...op,
          status: 'failed',
          attemptCount: nextAttempt,
          lastError: permFail
            ? 'Server authorization or rule validation rejected this queued change.'
            : msg.slice(0, 260),
          nextRetryAtMs: permFail
            ? Date.now() + 86_400_000
            : Date.now() + computeNextRetryDelayMs(nextAttempt),
        });
        failedCount += 1;
        performanceMonitor.recordBackgroundSync(Date.now() - op.createdAtMs, false);
        emitOfflineQueueEvent();
      }
    }

    const remaining = await listQueuedOperationsForScope(params.uid, params.businessId);
    const conflicts = await listConflictsForScope(params.uid, params.businessId);
    return {
      syncedCount,
      conflictCount: Math.max(conflictCount, conflicts.length),
      failedCount: remaining.filter((x) => x.status === 'failed').length || failedCount,
      remainingCount: remaining.length,
      lastVerifiedSyncAtIso,
    };
  })().finally(() => {
    activeSyncInFlight = null;
  });

  return activeSyncInFlight;
}

export async function resolveOfflineConflict(params: {
  conflict: OfflineConflictRecord;
  resolution: 'keep_server' | 'apply_local' | 'apply_delta';
}): Promise<void> {
  const { conflict, resolution } = params;
  const queueList = await listQueuedOperationsForScope(conflict.uid, conflict.businessId);
  const op = queueList.find((q) => q.id === conflict.queueItemId);

  if (resolution === 'keep_server') {
    await deleteConflictRecord(conflict.id);
    if (op) {
      await markTxApplied({
        clientTxId: op.clientTxId,
        uid: op.uid,
        businessId: op.businessId,
        opType: op.opType,
        entityId: op.entityId,
        appliedAtMs: Date.now(),
      });
      await removeQueuedOperation(op.id);
    }
    emitOfflineQueueEvent();
    return;
  }

  if (!op) {
    await deleteConflictRecord(conflict.id);
    emitOfflineQueueEvent();
    return;
  }

  if (isNavigatorOffline()) {
    throw new Error('Reconnect to the internet to apply conflict resolution to the server.');
  }

  try {
    if (resolution === 'apply_delta' && op.opType === 'stock_adjust') {
      const serverSnap = await getDocFromServer(doc(db, 'products', op.entityId));
      if (!serverSnap.exists()) {
        throw new Error('Product no longer exists on server.');
      }
      const serverProd = serverSnap.data() as Product;
      const p = op.payload as Record<string, unknown>;
      const delta = Number(p.quantityDelta || 0);
      const nextQty = Math.max(0, roundCurrency(serverProd.quantity + delta));
      const batch = writeBatch(db);
      const logId = generateEntityId('log');
      batch.update(doc(db, 'products', op.entityId), {
        quantity: nextQty,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: op.businessId,
        ownerId: String(p.ownerId || serverProd.ownerId || op.uid),
        actorUid: String(p.actorUid || op.uid),
        action: 'STOCK_ADJUSTED',
        entityType: 'product',
        entityId: op.entityId,
        details: clampStr(
          `Conflict resolved (delta ${delta >= 0 ? `+${delta}` : delta}): ${serverProd.quantity} → ${nextQty}`,
          500,
        ),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
    } else if (resolution === 'apply_local') {
      // Force-apply using fresh server baseSnapshot so conflict gate accepts the user's explicit override
      const clearedOp: OfflineQueuedOperation = {
        ...op,
        status: 'pending',
        baseSnapshot: undefined,
      };
      if (clearedOp.opType === 'product_update' || clearedOp.opType === 'stock_adjust') {
        const snap = await getDocFromServer(doc(db, 'products', op.entityId));
        if (snap.exists()) {
          const sp = snap.data() as Product;
          clearedOp.baseSnapshot = {
            quantity: sp.quantity,
            updatedAtMs: extractTimestampMs(sp.updatedAt),
          };
        }
      } else if (
        clearedOp.opType === 'expense_update' ||
        clearedOp.opType === 'customer_update' ||
        clearedOp.opType === 'order_update' ||
        clearedOp.opType === 'shipment_status_update'
      ) {
        const col =
          clearedOp.opType === 'expense_update'
            ? 'expenses'
            : clearedOp.opType === 'customer_update'
              ? 'customers'
              : clearedOp.opType === 'order_update'
                ? 'marketplace_orders'
                : 'shipments';
        const snap = await getDocFromServer(doc(db, col, op.entityId));
        if (snap.exists()) {
          clearedOp.baseSnapshot = {
            updatedAtMs: extractTimestampMs(snap.data().updatedAt),
          };
        }
      }
      const res = await replaySingleOperationToFirestore(clearedOp);
      if (res === 'conflict') {
        throw new Error('Server still rejects this change (e.g. insufficient stock).');
      }
    }

    await deleteConflictRecord(conflict.id);
    await markTxApplied({
      clientTxId: op.clientTxId,
      uid: op.uid,
      businessId: op.businessId,
      opType: op.opType,
      entityId: op.entityId,
      appliedAtMs: Date.now(),
    });
    await removeQueuedOperation(op.id);
    emitOfflineQueueEvent();
  } catch (err) {
    if (err instanceof Error && err.message.includes('insufficient')) throw err;
    handleFirestoreError(err, OperationType.WRITE, `${conflict.entityType}/${conflict.entityId}`);
  }
}
