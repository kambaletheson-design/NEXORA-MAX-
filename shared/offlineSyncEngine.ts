import type {
  Business,
  Customer,
  DailyBusinessReport,
  Expense,
  ExpenseCategory,
  ExpenseObligationType,
  ExpensePaymentMethod,
  ExpensePaymentStatus,
  MarketplaceOrder,
  NxShipmentStatus,
  PaymentMethod,
  Product,
  Sale,
  SaleLineItem,
  Shipment,
  ShipmentEvent,
  SocialBusinessProfile,
  SocialPost,
  SocialPostType,
  SocialProductItem,
  SocialStatus,
  SocialStatusType,
  SocialVisibility,
  SupportedCurrency,
} from '../src/types/domain';
import {
  MAX_FINANCIAL_AMOUNT,
  safeAddMoney,
  safeRoundCurrency,
  safeSubtractMoney,
} from './inventoryHelpers';

export type OfflineOpType =
  | 'sale_create'
  | 'debt_payment'
  | 'product_create'
  | 'product_update'
  | 'stock_adjust'
  | 'expense_create'
  | 'expense_update'
  | 'customer_create'
  | 'customer_update'
  | 'order_create'
  | 'order_update'
  | 'shipment_create'
  | 'shipment_status_update'
  | 'shipment_gps_ping'
  | 'social_post_create'
  | 'social_status_create';

export type OfflineQueueStatus = 'pending' | 'syncing' | 'failed' | 'conflict' | 'synced';

export type OfflineModuleKey =
  | 'sales'
  | 'inventory'
  | 'expenses'
  | 'customers'
  | 'orders'
  | 'logistics'
  | 'social';

export interface QueuedOperationBaseSnapshot {
  updatedAtMs?: number | null;
  quantity?: number;
  amountPaid?: number;
  balanceDue?: number;
  status?: string;
  productQuantities?: Record<string, number>;
}

export interface OfflineQueuedOperation<TPayload = Record<string, unknown>> {
  id: string;
  clientTxId: string;
  scopeKey: string;
  uid: string;
  businessId: string;
  module: OfflineModuleKey;
  opType: OfflineOpType;
  entityId: string;
  summary: string;
  payload: TPayload;
  baseSnapshot?: QueuedOperationBaseSnapshot;
  status: OfflineQueueStatus;
  attemptCount: number;
  lastError?: string;
  createdAtMs: number;
  recordedOfflineAtIso: string;
  nextRetryAtMs: number;
  mediaBlobIds?: string[];
}

export type OfflineConflictType =
  | 'insufficient_stock'
  | 'concurrent_inventory_edit'
  | 'concurrent_record_edit'
  | 'terminal_state_on_server'
  | 'missing_server_record';

export interface OfflineConflictRecord {
  id: string;
  queueItemId: string;
  clientTxId: string;
  scopeKey: string;
  uid: string;
  businessId: string;
  module: OfflineModuleKey;
  opType: OfflineOpType;
  entityType: string;
  entityId: string;
  entityLabel: string;
  conflictType: OfflineConflictType;
  reason: string;
  localValues: Record<string, unknown>;
  serverValues: Record<string, unknown>;
  createdAtMs: number;
}

export interface WorkspaceOfflineSnapshot {
  scopeKey: string;
  uid: string;
  businessId: string;
  cachedAtIso: string;
  lastVerifiedSyncAtIso: string;
  approxBytes: number;
  data: {
    business: Business | null;
    products: Product[];
    sales: Sale[];
    expenses: Expense[];
    customers: Customer[];
    marketplaceOrders: MarketplaceOrder[];
    shipments: Shipment[];
    dailyReports: DailyBusinessReport[];
    socialPosts?: SocialPost[];
    socialProfiles?: SocialBusinessProfile[];
  };
}

export interface OfflinePendingSummary {
  totalPending: number;
  pendingSalesCount: number;
  pendingSalesRevenue: number;
  pendingExpensesCount: number;
  pendingExpensesTotal: number;
  pendingInventoryOps: number;
  pendingCustomersCount: number;
  pendingOrdersCount: number;
  pendingShipmentsCount: number;
  pendingGpsCount: number;
  pendingSocialCount: number;
}

export interface PendingMediaPreviewMeta {
  queueItemId: string;
  clientTxId: string;
  opType: 'social_post_create' | 'social_status_create';
  status: OfflineQueueStatus;
  caption: string;
  postType?: SocialPostType;
  statusType?: SocialStatusType;
  businessName: string;
  createdAtMs: number;
  recordedOfflineAtIso: string;
  mediaBlobId?: string;
  posterBlobId?: string;
  uploadProgressPct?: number;
  lastError?: string;
}

export function roundOfflineMoney(val: number): number {
  return safeRoundCurrency(val);
}

export function buildUserBusinessScope(uid: string, businessId: string): string {
  const cleanUid = (uid || '').trim();
  const cleanBiz = (businessId || '').trim();
  if (!cleanUid || !cleanBiz) {
    throw new Error('Offline storage scope requires both authenticated user UID and businessId.');
  }
  return `${cleanUid}::${cleanBiz}`;
}

export function isScopeAuthorized(
  recordUid: string,
  recordBusinessId: string,
  activeUid: string | null | undefined,
  activeBusinessId: string | null | undefined,
): boolean {
  if (!activeUid || !activeBusinessId) return false;
  return recordUid === activeUid && recordBusinessId === activeBusinessId;
}

export function extractTimestampMs(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (val && typeof val === 'object') {
    const rec = val as { toMillis?: () => number; seconds?: number };
    if (typeof rec.toMillis === 'function') {
      const ms = rec.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof rec.seconds === 'number' && Number.isFinite(rec.seconds)) {
      return rec.seconds * 1000;
    }
  }
  return null;
}

export function computeNextRetryDelayMs(attemptCount: number, jitterMs?: number): number {
  const safeAttempt = Math.max(0, Math.min(10, Math.floor(attemptCount)));
  const base = Math.min(60_000, 2000 * Math.pow(2, safeAttempt));
  const jitter =
    typeof jitterMs === 'number' && Number.isFinite(jitterMs)
      ? Math.max(0, Math.min(1000, Math.round(jitterMs)))
      : Math.floor(Math.random() * 350);
  return Math.min(60_000, base + jitter);
}

export function isLikelyNetworkFailure(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('offline') ||
    msg.includes('unavailable') ||
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('client is offline') ||
    msg.includes('deadline-exceeded')
  );
}

export function validateQueuedOperation(
  op: OfflineQueuedOperation,
): { valid: boolean; reason?: string } {
  if (!op.id || !op.clientTxId || !op.uid || !op.businessId || !op.entityId) {
    return { valid: false, reason: 'Missing required transaction identity or tenant scope.' };
  }
  if (op.scopeKey !== buildUserBusinessScope(op.uid, op.businessId)) {
    return { valid: false, reason: 'Cross-tenant scope mismatch detected.' };
  }
  const p = (op.payload || {}) as Record<string, unknown>;

  switch (op.opType) {
    case 'sale_create': {
      const items = Array.isArray(p.items) ? p.items : [];
      if (items.length === 0) return { valid: false, reason: 'Sale requires at least one item.' };
      if (typeof p.customerName !== 'string' || !p.customerName.trim()) {
        return { valid: false, reason: 'Sale requires a customer name.' };
      }
      return { valid: true };
    }
    case 'debt_payment': {
      const amt = Number(p.paymentAmount);
      if (!Number.isFinite(amt) || amt <= 0) {
        return { valid: false, reason: 'Debt payment amount must be positive.' };
      }
      return { valid: true };
    }
    case 'product_create':
    case 'product_update': {
      const source = op.opType === 'product_update' ? (p.updates as Record<string, unknown>) || {} : p;
      const qty = Number(source.quantity);
      const price = Number(source.sellingPrice);
      const cost = Number(source.costPrice ?? 0);
      if (typeof source.name !== 'string' || !source.name.trim()) {
        return { valid: false, reason: 'Product name is required.' };
      }
      if (
        !Number.isFinite(qty) ||
        qty < 0 ||
        qty > MAX_FINANCIAL_AMOUNT ||
        !Number.isFinite(price) ||
        price < 0 ||
        price > MAX_FINANCIAL_AMOUNT ||
        !Number.isFinite(cost) ||
        cost < 0 ||
        cost > MAX_FINANCIAL_AMOUNT
      ) {
        return {
          valid: false,
          reason: 'Product cost, price, and quantity must be non-negative and within valid bounds.',
        };
      }
      return { valid: true };
    }
    case 'stock_adjust': {
      const qty = Number(p.newQuantity);
      if (!Number.isFinite(qty) || qty < 0) {
        return { valid: false, reason: 'Adjusted stock quantity cannot be negative.' };
      }
      return { valid: true };
    }
    case 'expense_create':
    case 'expense_update': {
      const source = op.opType === 'expense_update' ? (p.updates as Record<string, unknown>) || {} : p;
      const amt = Number(source.amount);
      if (!Number.isFinite(amt) || amt <= 0) {
        return { valid: false, reason: 'Expense amount must be greater than zero.' };
      }
      return { valid: true };
    }
    case 'customer_create':
    case 'customer_update': {
      const source = op.opType === 'customer_update' ? (p.updates as Record<string, unknown>) || {} : p;
      if (typeof source.name !== 'string' || !source.name.trim()) {
        return { valid: false, reason: 'Customer name is required.' };
      }
      return { valid: true };
    }
    case 'order_create': {
      const qty = Number(p.quantity);
      if (!Number.isFinite(qty) || qty <= 0) {
        return { valid: false, reason: 'Marketplace order quantity must be positive.' };
      }
      return { valid: true };
    }
    case 'order_update': {
      if (!p.orderStatus || !p.paymentStatus) {
        return { valid: false, reason: 'Order status and payment status are required.' };
      }
      return { valid: true };
    }
    case 'shipment_create': {
      if (typeof p.origin !== 'string' || typeof p.destination !== 'string' || !p.origin.trim() || !p.destination.trim()) {
        return { valid: false, reason: 'Shipment origin and destination are required.' };
      }
      return { valid: true };
    }
    case 'shipment_status_update': {
      if (typeof p.nextStatus !== 'string' || !p.nextStatus.trim()) {
        return { valid: false, reason: 'Target shipment status is required.' };
      }
      return { valid: true };
    }
    case 'shipment_gps_ping': {
      const lat = Number(p.latitude);
      const lng = Number(p.longitude);
      if (
        p.gpsConsentGranted !== true ||
        !Number.isFinite(lat) ||
        lat < -90 ||
        lat > 90 ||
        !Number.isFinite(lng) ||
        lng < -180 ||
        lng > 180
      ) {
        return { valid: false, reason: 'Valid coordinates and explicit GPS consent are required.' };
      }
      return { valid: true };
    }
    case 'social_post_create':
    case 'social_status_create': {
      if (typeof p.caption !== 'string' || !p.caption.trim()) {
        return { valid: false, reason: 'Caption is required for social post/status.' };
      }
      return { valid: true };
    }
    default:
      return { valid: false, reason: 'Unsupported offline operation type.' };
  }
}

export function dedupeSyncQueue(
  queue: OfflineQueuedOperation[],
  appliedTxIds: Set<string>,
): OfflineQueuedOperation[] {
  const seen = new Set<string>();
  const sorted = [...queue].sort((a, b) => a.createdAtMs - b.createdAtMs);
  const result: OfflineQueuedOperation[] = [];

  for (const item of sorted) {
    if (item.status === 'synced') continue;
    if (appliedTxIds.has(item.clientTxId)) continue;
    if (seen.has(item.clientTxId)) continue;
    seen.add(item.clientTxId);
    result.push(item);
  }
  return result;
}

export function reconcileSaleStockOnServer(params: {
  baseQty: number;
  serverQty: number;
  soldQty: number;
}): {
  ok: boolean;
  nextQty: number;
  reconciledDelta: boolean;
  conflictType?: OfflineConflictType;
  reason?: string;
} {
  const safeServer = roundOfflineMoney(params.serverQty);
  const safeSold = roundOfflineMoney(params.soldQty);
  const safeBase = roundOfflineMoney(params.baseQty);

  if (safeServer < safeSold) {
    return {
      ok: false,
      nextQty: safeServer,
      reconciledDelta: false,
      conflictType: 'insufficient_stock',
      reason: `Server stock (${safeServer}) is lower than offline sold quantity (${safeSold}). Another device reduced stock while offline.`,
    };
  }

  return {
    ok: true,
    nextQty: Math.max(0, roundOfflineMoney(safeServer - safeSold)),
    reconciledDelta: safeServer !== safeBase,
  };
}

export function detectProductConflictOnServer(params: {
  opType: 'product_update' | 'stock_adjust';
  baseSnapshot?: QueuedOperationBaseSnapshot;
  serverProduct: Product | null;
}): { hasConflict: boolean; conflictType?: OfflineConflictType; reason?: string } {
  if (!params.serverProduct) {
    return {
      hasConflict: true,
      conflictType: 'missing_server_record',
      reason: 'This product was deleted on the server while you were offline.',
    };
  }
  const serverQty = roundOfflineMoney(params.serverProduct.quantity);
  const baseQty =
    typeof params.baseSnapshot?.quantity === 'number'
      ? roundOfflineMoney(params.baseSnapshot.quantity)
      : null;
  const serverUpdatedMs = extractTimestampMs(params.serverProduct.updatedAt);
  const baseUpdatedMs = params.baseSnapshot?.updatedAtMs ?? null;

  if (baseQty !== null && serverQty !== baseQty) {
    return {
      hasConflict: true,
      conflictType: 'concurrent_inventory_edit',
      reason: `Server stock changed from ${baseQty} to ${serverQty} ${params.serverProduct.unit} while you were offline.`,
    };
  }
  if (
    params.opType === 'product_update' &&
    baseUpdatedMs !== null &&
    serverUpdatedMs !== null &&
    serverUpdatedMs > baseUpdatedMs
  ) {
    return {
      hasConflict: true,
      conflictType: 'concurrent_record_edit',
      reason: 'Product details were updated by another session while you were offline.',
    };
  }
  return { hasConflict: false };
}

export function detectGenericRecordConflict(params: {
  baseUpdatedAtMs?: number | null;
  serverRecord: { updatedAt?: unknown; status?: string; orderStatus?: string } | null;
  terminalStatuses?: string[];
}): { hasConflict: boolean; conflictType?: OfflineConflictType; reason?: string } {
  if (!params.serverRecord) {
    return {
      hasConflict: true,
      conflictType: 'missing_server_record',
      reason: 'The record no longer exists on the server.',
    };
  }
  const currentState = params.serverRecord.orderStatus || params.serverRecord.status || '';
  if (params.terminalStatuses && params.terminalStatuses.includes(currentState)) {
    return {
      hasConflict: true,
      conflictType: 'terminal_state_on_server',
      reason: `Server record is already marked "${currentState}" and cannot be overwritten.`,
    };
  }
  const serverMs = extractTimestampMs(params.serverRecord.updatedAt);
  if (
    typeof params.baseUpdatedAtMs === 'number' &&
    serverMs !== null &&
    serverMs > params.baseUpdatedAtMs
  ) {
    return {
      hasConflict: true,
      conflictType: 'concurrent_record_edit',
      reason: 'A newer edit was saved on the server while your device was offline.',
    };
  }
  return { hasConflict: false };
}

export interface OfflineSalePayload {
  saleId: string;
  invoiceNumber: string;
  customerName: string;
  customerPhone?: string;
  lineItems: SaleLineItem[];
  subtotal: number;
  taxAmount: number;
  discountAmount: number;
  totalAmount: number;
  totalCost: number;
  amountPaid: number;
  balanceDue: number;
  paymentMethod: PaymentMethod;
  paymentStatus: Sale['paymentStatus'];
  currency?: SupportedCurrency;
  saleDate: string;
  dueDate?: string;
  notes?: string;
  actorUid: string;
}

export interface OfflineExpensePayload {
  expenseId?: string;
  title: string;
  category: ExpenseCategory;
  amount: number;
  vendor?: string;
  paymentMethod: ExpensePaymentMethod;
  reference?: string;
  currency?: SupportedCurrency;
  expenseDate: string;
  dueDate?: string;
  paymentStatus?: ExpensePaymentStatus;
  obligationType?: ExpenseObligationType;
  notes?: string;
  actorUid?: string;
  updates?: Partial<Expense>;
}

export interface OfflineSocialPostPayload {
  postId: string;
  shareCode: string;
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
  products: SocialProductItem[];
  visibility: SocialVisibility;
  videoDurationSec?: number;
  mediaMimeType?: string;
  mediaSizeBytes?: number;
  mediaBlobId?: string;
  posterBlobId?: string;
  uploadedMediaUrl?: string;
  uploadedPosterUrl?: string;
}

export interface OfflineSocialStatusPayload {
  statusId: string;
  businessId: string;
  ownerId: string;
  authorUid: string;
  businessName: string;
  businessLogoUrl?: string;
  statusType: SocialStatusType;
  caption: string;
  textBgColor?: string;
  privacy: SocialVisibility;
  expiresIn24h: boolean;
  mediaBlobId?: string;
  posterBlobId?: string;
  uploadedMediaUrl?: string;
  uploadedPosterUrl?: string;
}

export function overlayPendingOperationsOnWorkspaceData(params: {
  products: Product[];
  sales: Sale[];
  expenses: Expense[];
  customers: Customer[];
  marketplaceOrders: MarketplaceOrder[];
  shipments: Shipment[];
  queue: OfflineQueuedOperation[];
  activeUid: string | null | undefined;
  activeBusinessId: string | null | undefined;
}): {
  products: Product[];
  sales: Sale[];
  expenses: Expense[];
  customers: Customer[];
  marketplaceOrders: MarketplaceOrder[];
  shipments: Shipment[];
  pendingRecordIds: Set<string>;
  summary: OfflinePendingSummary;
} {
  const pendingRecordIds = new Set<string>();
  const productsMap = new Map(params.products.map((p) => [p.id, { ...p }]));
  const salesMap = new Map(params.sales.map((s) => [s.id, { ...s }]));
  const expensesMap = new Map(params.expenses.map((e) => [e.id, { ...e }]));
  const customersMap = new Map(params.customers.map((c) => [c.id, { ...c }]));
  const ordersMap = new Map(params.marketplaceOrders.map((o) => [o.id, { ...o }]));
  const shipmentsMap = new Map(params.shipments.map((s) => [s.id, { ...s }]));

  const summary: OfflinePendingSummary = {
    totalPending: 0,
    pendingSalesCount: 0,
    pendingSalesRevenue: 0,
    pendingExpensesCount: 0,
    pendingExpensesTotal: 0,
    pendingInventoryOps: 0,
    pendingCustomersCount: 0,
    pendingOrdersCount: 0,
    pendingShipmentsCount: 0,
    pendingGpsCount: 0,
    pendingSocialCount: 0,
  };

  const scopedOps = params.queue
    .filter(
      (op) =>
        op.status !== 'synced' &&
        isScopeAuthorized(op.uid, op.businessId, params.activeUid, params.activeBusinessId),
    )
    .sort((a, b) => a.createdAtMs - b.createdAtMs);

  for (const op of scopedOps) {
    summary.totalPending += 1;
    pendingRecordIds.add(op.entityId);
    const p = (op.payload || {}) as Record<string, unknown>;

    switch (op.opType) {
      case 'product_create': {
        const prod = p as unknown as Product;
        productsMap.set(op.entityId, {
          ...prod,
          id: op.entityId,
          businessId: op.businessId,
          ownerId: op.uid,
          dateAdded: prod.dateAdded || op.recordedOfflineAtIso.slice(0, 10),
          status: prod.status || 'active',
        });
        summary.pendingInventoryOps += 1;
        break;
      }
      case 'product_update': {
        const existing = productsMap.get(op.entityId);
        const updates = (p.updates || {}) as Partial<Product>;
        if (existing) {
          const nextProd: Product = {
            ...existing,
            ...updates,
            imageUrl: updates.imageUrl ?? existing.imageUrl,
            dateAdded: updates.dateAdded ?? existing.dateAdded,
          };
          if (updates.expiryDate === '') {
            delete nextProd.expiryDate;
          }
          productsMap.set(op.entityId, nextProd);
        }
        summary.pendingInventoryOps += 1;
        break;
      }
      case 'stock_adjust': {
        const existing = productsMap.get(op.entityId);
        const newQty = Number(p.newQuantity);
        if (existing && Number.isFinite(newQty)) {
          productsMap.set(op.entityId, { ...existing, quantity: Math.max(0, roundOfflineMoney(newQty)) });
        }
        summary.pendingInventoryOps += 1;
        break;
      }
      case 'sale_create': {
        const sp = p as unknown as OfflineSalePayload;
        const saleDoc: Sale = {
          id: op.entityId,
          businessId: op.businessId,
          ownerId: op.uid,
          createdBy: op.uid,
          invoiceNumber: sp.invoiceNumber,
          customerName: sp.customerName,
          ...(sp.customerPhone ? { customerPhone: sp.customerPhone } : {}),
          items: sp.lineItems,
          subtotal: sp.subtotal,
          taxAmount: sp.taxAmount,
          discountAmount: sp.discountAmount,
          totalAmount: sp.totalAmount,
          totalCost: sp.totalCost,
          amountPaid: sp.amountPaid,
          balanceDue: sp.balanceDue,
          paymentMethod: sp.paymentMethod,
          paymentStatus: sp.paymentStatus,
          currency: sp.currency,
          saleDate: sp.saleDate,
          ...(sp.dueDate ? { dueDate: sp.dueDate } : {}),
          ...(sp.notes ? { notes: sp.notes } : {}),
          createdAt: op.recordedOfflineAtIso,
          updatedAt: op.recordedOfflineAtIso,
        };
        if (!salesMap.has(op.entityId)) {
          salesMap.set(op.entityId, saleDoc);
          for (const item of sp.lineItems || []) {
            const target = productsMap.get(item.productId);
            if (target) {
              target.quantity = Math.max(0, safeSubtractMoney(target.quantity, item.quantity));
            }
          }
          summary.pendingSalesCount += 1;
          summary.pendingSalesRevenue = safeAddMoney(summary.pendingSalesRevenue, sp.totalAmount);
        }
        break;
      }
      case 'debt_payment': {
        const existing = salesMap.get(op.entityId);
        const amt = Number(p.paymentAmount);
        if (existing && Number.isFinite(amt) && amt > 0) {
          const newPaid = Math.min(existing.totalAmount, safeAddMoney(existing.amountPaid, amt));
          const newBal = Math.max(0, safeSubtractMoney(existing.totalAmount, newPaid));
          salesMap.set(op.entityId, {
            ...existing,
            amountPaid: newPaid,
            balanceDue: newBal,
            paymentStatus: newBal === 0 ? 'paid' : 'partial',
            paymentMethod: (p.paymentMethod as PaymentMethod) || existing.paymentMethod,
          });
        }
        break;
      }
      case 'expense_create': {
        const ep = p as unknown as OfflineExpensePayload;
        const expDoc: Expense = {
          id: op.entityId,
          businessId: op.businessId,
          ownerId: op.uid,
          createdBy: op.uid,
          title: ep.title,
          category: ep.category,
          amount: ep.amount,
          vendor: ep.vendor,
          paymentMethod: ep.paymentMethod,
          reference: ep.reference,
          currency: ep.currency,
          expenseDate: ep.expenseDate,
          ...(ep.dueDate ? { dueDate: ep.dueDate } : {}),
          ...(ep.paymentStatus ? { paymentStatus: ep.paymentStatus } : {}),
          ...(ep.obligationType ? { obligationType: ep.obligationType } : {}),
          notes: ep.notes,
          createdAt: op.recordedOfflineAtIso,
          updatedAt: op.recordedOfflineAtIso,
        };
        if (!expensesMap.has(op.entityId)) {
          expensesMap.set(op.entityId, expDoc);
          summary.pendingExpensesCount += 1;
          summary.pendingExpensesTotal = roundOfflineMoney(summary.pendingExpensesTotal + ep.amount);
        }
        break;
      }
      case 'expense_update': {
        const existing = expensesMap.get(op.entityId);
        const updates = (p.updates || {}) as Partial<Expense>;
        if (existing) {
          const nextExp: Expense = { ...existing, ...updates };
          if (updates.dueDate === '') {
            delete nextExp.dueDate;
          }
          expensesMap.set(op.entityId, nextExp);
        }
        break;
      }
      case 'customer_create': {
        const custDoc = p as unknown as Customer;
        if (!customersMap.has(op.entityId)) {
          customersMap.set(op.entityId, {
            ...custDoc,
            id: op.entityId,
            businessId: op.businessId,
            ownerId: op.uid,
            createdBy: op.uid,
          });
          summary.pendingCustomersCount += 1;
        }
        break;
      }
      case 'customer_update': {
        const existing = customersMap.get(op.entityId);
        const updates = (p.updates || {}) as Partial<Customer>;
        if (existing) {
          customersMap.set(op.entityId, { ...existing, ...updates });
        }
        break;
      }
      case 'order_create': {
        const ordDoc = p as unknown as MarketplaceOrder;
        if (!ordersMap.has(op.entityId)) {
          ordersMap.set(op.entityId, {
            ...ordDoc,
            id: op.entityId,
            businessId: op.businessId,
            ownerId: op.uid,
            createdBy: op.uid,
          });
          summary.pendingOrdersCount += 1;
        }
        break;
      }
      case 'order_update': {
        const existing = ordersMap.get(op.entityId);
        if (existing) {
          ordersMap.set(op.entityId, {
            ...existing,
            orderStatus: (p.orderStatus as MarketplaceOrder['orderStatus']) || existing.orderStatus,
            paymentStatus: (p.paymentStatus as MarketplaceOrder['paymentStatus']) || existing.paymentStatus,
          });
        }
        break;
      }
      case 'shipment_create': {
        const shp = p.shipmentDoc as Shipment | undefined;
        if (shp && !shipmentsMap.has(op.entityId)) {
          shipmentsMap.set(op.entityId, shp);
          summary.pendingShipmentsCount += 1;
        }
        break;
      }
      case 'shipment_status_update': {
        const existing = shipmentsMap.get(op.entityId);
        if (existing && typeof p.nextStatus === 'string') {
          shipmentsMap.set(op.entityId, {
            ...existing,
            status: p.nextStatus as NxShipmentStatus,
            latestLocation: (p.location as string) || existing.latestLocation,
          });
          summary.pendingShipmentsCount += 1;
        }
        break;
      }
      case 'shipment_gps_ping': {
        summary.pendingGpsCount += 1;
        break;
      }
      case 'social_post_create':
      case 'social_status_create': {
        // Social posts/statuses are NEVER injected into published feeds until confirmed online!
        summary.pendingSocialCount += 1;
        break;
      }
    }
  }

  return {
    products: Array.from(productsMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
    sales: Array.from(salesMap.values()).sort(
      (a, b) => b.saleDate.localeCompare(a.saleDate) || b.id.localeCompare(a.id),
    ),
    expenses: Array.from(expensesMap.values()).sort(
      (a, b) => b.expenseDate.localeCompare(a.expenseDate) || b.id.localeCompare(a.id),
    ),
    customers: Array.from(customersMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
    marketplaceOrders: Array.from(ordersMap.values()).sort((a, b) =>
      b.orderDate.localeCompare(a.orderDate),
    ),
    shipments: Array.from(shipmentsMap.values()).sort((a, b) =>
      b.scheduledDate.localeCompare(a.scheduledDate),
    ),
    pendingRecordIds,
    summary,
  };
}

export function dedupeRecordsById<T extends { id: string }>(items: T[]): {
  items: T[];
  duplicateCount: number;
} {
  const seen = new Map<string, T>();
  let duplicateCount = 0;
  for (const item of items) {
    if (!item || !item.id) continue;
    if (seen.has(item.id)) {
      duplicateCount += 1;
    }
    seen.set(item.id, item);
  }
  return {
    items: Array.from(seen.values()),
    duplicateCount,
  };
}
