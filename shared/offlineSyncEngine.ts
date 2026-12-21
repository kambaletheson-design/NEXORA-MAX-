import type {
  Business,
  Customer,
  DailyBusinessReport,
  DebtPaymentMethod,
  DebtPaymentRecord,
  DebtRecord,
  DebtType,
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
  WeeklyBusinessReport,
} from '../src/types/domain.js';
import {
  applyDebtPaymentMath,
  classifyDebtStatus,
  getLinkedSaleDebtId,
} from './debtEngine.js';
import {
  MAX_FINANCIAL_AMOUNT,
  safeAddMoney,
  safeRoundCurrency,
  safeSubtractMoney,
} from './inventoryHelpers.js';

export type OfflineOpType =
  | 'sale_create'
  | 'debt_payment'
  | 'debt_create'
  | 'debt_entry_payment'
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
  | 'vehicle_create'
  | 'social_post_create'
  | 'social_status_create';

export type OfflineQueueStatus = 'pending' | 'syncing' | 'failed' | 'conflict' | 'synced';

export type OfflineModuleKey =
  | 'sales'
  | 'debts'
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
    weeklyReports?: WeeklyBusinessReport[];
    debts?: DebtRecord[];
    debtPayments?: DebtPaymentRecord[];
    socialPosts?: SocialPost[];
    socialProfiles?: SocialBusinessProfile[];
  };
}

export interface OfflinePendingSummary {
  totalPending: number;
  pendingSalesCount: number;
  pendingSalesRevenue: number;
  pendingDebtsCount: number;
  pendingDebtPaymentsCount: number;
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
  const code =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code.toLowerCase()
      : '';
  const serverResponse =
    err && typeof err === 'object' && 'customData' in err
      ? String((err as { customData?: { serverResponse?: unknown } }).customData?.serverResponse || '').toLowerCase()
      : '';
  if (
    code === 'permission-denied' ||
    code === 'unauthenticated' ||
    code === 'invalid-argument' ||
    code === 'failed-precondition' ||
    code === 'already-exists' ||
    code === 'resource-exhausted' ||
    code === 'storage/unauthorized' ||
    code === 'storage/unauthenticated' ||
    code === 'storage/bucket-not-found' ||
    code === 'storage/project-not-found' ||
    code === 'storage/app-not-authorized' ||
    code === 'storage/no-default-bucket' ||
    code === 'storage/invalid-argument' ||
    code === 'storage/quota-exceeded' ||
    code === 'storage/canceled' ||
    code === 'auth/email-not-verified' ||
    code === 'auth/unauthenticated' ||
    code === 'auth/user-token-expired'
  ) {
    return false;
  }
  if (
    code === 'storage/unknown' &&
    (/"code"\s*:\s*(404|403|401)\b/.test(serverResponse) ||
      serverResponse.includes('not found') ||
      serverResponse.includes('specified bucket does not exist') ||
      serverResponse.includes('permission denied'))
  ) {
    return false;
  }
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  if (
    msg.includes('permission_denied') ||
    msg.includes('permission-denied') ||
    msg.includes('insufficient permissions') ||
    msg.includes('insufficient stock') ||
    msg.includes('specified bucket does not exist') ||
    msg.includes('storage bucket is not configured') ||
    msg.includes('verify your email') ||
    msg.includes('email not verified')
  ) {
    return false;
  }
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'storage/retry-limit-exceeded' ||
    code === 'auth/network-request-failed' ||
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
      const items =
        Array.isArray(p.items) && p.items.length > 0
          ? p.items
          : Array.isArray(p.lineItems)
            ? p.lineItems
            : [];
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
    case 'debt_create': {
      const amt = Number(p.originalAmount);
      if (typeof p.counterpartyName !== 'string' || !p.counterpartyName.trim()) {
        return { valid: false, reason: 'Counterparty name is required for a debt record.' };
      }
      if (p.debtType !== 'customer' && p.debtType !== 'business') {
        return { valid: false, reason: 'Debt type must be customer or business.' };
      }
      if (!Number.isFinite(amt) || amt <= 0 || amt > MAX_FINANCIAL_AMOUNT) {
        return { valid: false, reason: 'Debt amount must be greater than zero.' };
      }
      if (typeof p.debtDate !== 'string' || p.debtDate.trim().length < 8 || typeof p.dueDate !== 'string' || p.dueDate.trim().length < 8) {
        return { valid: false, reason: 'Debt date and due date are required.' };
      }
      return { valid: true };
    }
    case 'debt_entry_payment': {
      const amt = Number(p.amountPaid);
      if (typeof p.debtId !== 'string' || !p.debtId.trim()) {
        return { valid: false, reason: 'Debt ID is required for a debt payment.' };
      }
      if (!Number.isFinite(amt) || amt <= 0 || amt > MAX_FINANCIAL_AMOUNT) {
        return { valid: false, reason: 'Debt payment amount must be greater than zero.' };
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
    case 'vehicle_create': {
      const cap = Number(p.capacityKg);
      if (
        typeof p.registration !== 'string' ||
        !p.registration.trim() ||
        typeof p.vehicleType !== 'string' ||
        !p.vehicleType.trim() ||
        !Number.isFinite(cap) ||
        cap <= 0
      ) {
        return {
          valid: false,
          reason: 'Vehicle registration, type, and positive capacity are required.',
        };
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
  expenseTime?: string;
  customCategoryLabel?: string;
  dueDate?: string;
  paymentStatus?: ExpensePaymentStatus;
  obligationType?: ExpenseObligationType;
  notes?: string;
  receiptUrl?: string;
  receiptPublicId?: string;
  inputSource?: Expense['inputSource'];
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
  mediaBlobIds?: string[];
  posterBlobId?: string;
  uploadedMediaUrl?: string;
  uploadedMediaUrls?: string[];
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

export interface OfflineDebtCreatePayload {
  debtId: string;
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
  registeredAtIso: string;
}

export interface OfflineDebtEntryPaymentPayload {
  paymentId: string;
  debtId: string;
  ownerId: string;
  actorUid: string;
  debtType: DebtType;
  counterpartyName: string;
  amountPaid: number;
  currency?: SupportedCurrency;
  paymentDate: string;
  paymentMethod: DebtPaymentMethod;
  saleId?: string;
  notes?: string;
  recordedAtIso: string;
}

export function overlayPendingOperationsOnWorkspaceData(params: {
  products: Product[];
  sales: Sale[];
  expenses: Expense[];
  customers: Customer[];
  marketplaceOrders: MarketplaceOrder[];
  shipments: Shipment[];
  debts?: DebtRecord[];
  debtPayments?: DebtPaymentRecord[];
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
  debts: DebtRecord[];
  debtPayments: DebtPaymentRecord[];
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
  const debtsMap = new Map((params.debts || []).map((d) => [d.id, { ...d }]));
  const debtPaymentsMap = new Map((params.debtPayments || []).map((dp) => [dp.id, { ...dp }]));

  const summary: OfflinePendingSummary = {
    totalPending: 0,
    pendingSalesCount: 0,
    pendingSalesRevenue: 0,
    pendingDebtsCount: 0,
    pendingDebtPaymentsCount: 0,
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
        const resolvedLineItems: SaleLineItem[] =
          Array.isArray(sp.lineItems) && sp.lineItems.length > 0
            ? sp.lineItems
            : Array.isArray(p.items)
              ? (p.items as SaleLineItem[])
              : [];
        const hasCreditBalance = Number(sp.balanceDue) > 0;
        const linkedDebtId = hasCreditBalance ? getLinkedSaleDebtId(op.entityId) : undefined;
        const resolvedOwner =
          typeof p.ownerId === 'string' && p.ownerId.trim() ? p.ownerId : op.uid;
        const resolvedActor =
          typeof sp.actorUid === 'string' && sp.actorUid.trim() ? sp.actorUid : op.uid;
        const saleDoc: Sale = {
          id: op.entityId,
          businessId: op.businessId,
          ownerId: resolvedOwner,
          createdBy: resolvedActor,
          invoiceNumber: sp.invoiceNumber,
          customerName: sp.customerName,
          ...(sp.customerPhone ? { customerPhone: sp.customerPhone } : {}),
          items: resolvedLineItems,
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
          ...(linkedDebtId ? { linkedDebtId } : {}),
          ...(sp.notes ? { notes: sp.notes } : {}),
          createdAt: op.recordedOfflineAtIso,
          updatedAt: op.recordedOfflineAtIso,
        };
        if (!salesMap.has(op.entityId)) {
          salesMap.set(op.entityId, saleDoc);
          for (const item of resolvedLineItems) {
            const target = productsMap.get(item.productId);
            if (target) {
              target.quantity = Math.max(0, safeSubtractMoney(target.quantity, item.quantity));
            }
          }
          summary.pendingSalesCount += 1;
          summary.pendingSalesRevenue = safeAddMoney(summary.pendingSalesRevenue, sp.totalAmount);

          if (linkedDebtId && !debtsMap.has(linkedDebtId)) {
            const todayIso = op.recordedOfflineAtIso.slice(0, 10);
            const resolvedDueDate = sp.dueDate || sp.saleDate;
            const initialPayMethod: DebtPaymentMethod =
              sp.paymentMethod === 'credit' ? 'cash' : sp.paymentMethod;
            debtsMap.set(linkedDebtId, {
              id: linkedDebtId,
              businessId: op.businessId,
              ownerId: resolvedOwner,
              createdBy: resolvedActor,
              debtType: 'customer',
              counterpartyName: sp.customerName,
              ...(sp.customerPhone ? { phone: sp.customerPhone } : {}),
              originalAmount: sp.totalAmount,
              amountPaid: sp.amountPaid,
              remainingBalance: sp.balanceDue,
              ...(sp.currency ? { currency: sp.currency } : {}),
              debtDate: sp.saleDate,
              dueDate: resolvedDueDate,
              status: classifyDebtStatus({
                originalAmount: sp.totalAmount,
                amountPaid: sp.amountPaid,
                remainingBalance: sp.balanceDue,
                debtDate: sp.saleDate,
                dueDate: resolvedDueDate,
                todayIso,
              }),
              saleId: op.entityId,
              invoiceNumber: sp.invoiceNumber,
              ...(sp.notes ? { notes: sp.notes } : {}),
              registeredAtIso: op.recordedOfflineAtIso,
              ...(sp.amountPaid > 0
                ? { lastPaymentDate: sp.saleDate, lastPaymentMethod: initialPayMethod }
                : {}),
              createdAt: op.recordedOfflineAtIso,
              updatedAt: op.recordedOfflineAtIso,
            });
            pendingRecordIds.add(linkedDebtId);

            if (sp.amountPaid > 0) {
              const initPayId = `pay_init_${op.entityId}`;
              if (!debtPaymentsMap.has(initPayId)) {
                debtPaymentsMap.set(initPayId, {
                  id: initPayId,
                  debtId: linkedDebtId,
                  businessId: op.businessId,
                  ownerId: resolvedOwner,
                  createdBy: resolvedActor,
                  debtType: 'customer',
                  counterpartyName: sp.customerName,
                  amountPaid: sp.amountPaid,
                  ...(sp.currency ? { currency: sp.currency } : {}),
                  paymentDate: sp.saleDate,
                  paymentMethod: initialPayMethod,
                  remainingBalanceAfter: sp.balanceDue,
                  saleId: op.entityId,
                  recordedAtIso: op.recordedOfflineAtIso,
                  createdAt: op.recordedOfflineAtIso,
                });
              }
            }
          }
        }
        break;
      }
      case 'debt_payment': {
        const existing = salesMap.get(op.entityId);
        const amt = Number(p.paymentAmount);
        if (existing && Number.isFinite(amt) && amt > 0) {
          const newPaid = Math.min(existing.totalAmount, safeAddMoney(existing.amountPaid, amt));
          const newBal = Math.max(0, safeSubtractMoney(existing.totalAmount, newPaid));
          const nextMethod = (p.paymentMethod as PaymentMethod) || existing.paymentMethod;
          salesMap.set(op.entityId, {
            ...existing,
            amountPaid: newPaid,
            balanceDue: newBal,
            paymentStatus: newBal === 0 ? 'paid' : 'partial',
            paymentMethod: nextMethod,
          });
          const linkedDebtId = existing.linkedDebtId || getLinkedSaleDebtId(op.entityId);
          const existingDebt = debtsMap.get(linkedDebtId);
          if (existingDebt && existingDebt.remainingBalance > 0) {
            const math = applyDebtPaymentMath(
              existingDebt.originalAmount,
              existingDebt.amountPaid,
              amt,
            );
            if (math.valid) {
              const todayIso = op.recordedOfflineAtIso.slice(0, 10);
              const payMethod: DebtPaymentMethod =
                nextMethod === 'credit' ? 'cash' : nextMethod;
              debtsMap.set(linkedDebtId, {
                ...existingDebt,
                amountPaid: math.nextAmountPaid,
                remainingBalance: math.nextRemainingBalance,
                status: classifyDebtStatus({
                  originalAmount: existingDebt.originalAmount,
                  amountPaid: math.nextAmountPaid,
                  remainingBalance: math.nextRemainingBalance,
                  debtDate: existingDebt.debtDate,
                  dueDate: existingDebt.dueDate,
                  todayIso,
                }),
                lastPaymentDate: todayIso,
                lastPaymentMethod: payMethod,
              });
              const payId = `dpay_${op.clientTxId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}`;
              if (!debtPaymentsMap.has(payId)) {
                debtPaymentsMap.set(payId, {
                  id: payId,
                  debtId: linkedDebtId,
                  businessId: op.businessId,
                  ownerId: existingDebt.ownerId,
                  createdBy: op.uid,
                  debtType: existingDebt.debtType,
                  counterpartyName: existingDebt.counterpartyName,
                  amountPaid: amt,
                  ...(existingDebt.currency ? { currency: existingDebt.currency } : {}),
                  paymentDate: todayIso,
                  paymentMethod: payMethod,
                  remainingBalanceAfter: math.nextRemainingBalance,
                  saleId: op.entityId,
                  recordedAtIso: op.recordedOfflineAtIso,
                  createdAt: op.recordedOfflineAtIso,
                });
              }
            }
          }
        }
        break;
      }
      case 'debt_create': {
        const dp = p as unknown as OfflineDebtCreatePayload;
        if (!debtsMap.has(op.entityId)) {
          const todayIso = op.recordedOfflineAtIso.slice(0, 10);
          const safeOrig = Math.max(0.01, roundOfflineMoney(Number(dp.originalAmount) || 0));
          debtsMap.set(op.entityId, {
            id: op.entityId,
            businessId: op.businessId,
            ownerId: dp.ownerId || op.uid,
            createdBy: dp.actorUid || op.uid,
            debtType: dp.debtType,
            counterpartyName: dp.counterpartyName,
            ...(dp.phone ? { phone: dp.phone } : {}),
            originalAmount: safeOrig,
            amountPaid: 0,
            remainingBalance: safeOrig,
            ...(dp.currency ? { currency: dp.currency } : {}),
            debtDate: dp.debtDate,
            dueDate: dp.dueDate,
            status: classifyDebtStatus({
              originalAmount: safeOrig,
              amountPaid: 0,
              remainingBalance: safeOrig,
              debtDate: dp.debtDate,
              dueDate: dp.dueDate,
              todayIso,
            }),
            ...(dp.notes ? { notes: dp.notes } : {}),
            ...(typeof dp.whatsappReminderOptIn === 'boolean'
              ? { whatsappReminderOptIn: dp.whatsappReminderOptIn }
              : {}),
            ...(typeof dp.autoReminderEnabled === 'boolean'
              ? { autoReminderEnabled: dp.autoReminderEnabled }
              : {}),
            registeredAtIso: dp.registeredAtIso || op.recordedOfflineAtIso,
            createdAt: op.recordedOfflineAtIso,
            updatedAt: op.recordedOfflineAtIso,
          });
          summary.pendingDebtsCount += 1;
        }
        break;
      }
      case 'debt_entry_payment': {
        const dpp = p as unknown as OfflineDebtEntryPaymentPayload;
        const targetDebtId = dpp.debtId || op.entityId;
        const payId = dpp.paymentId || op.entityId;
        const targetDebt = debtsMap.get(targetDebtId);
        const amt = Number(dpp.amountPaid);
        if (targetDebt && Number.isFinite(amt) && amt > 0 && !debtPaymentsMap.has(payId)) {
          const math = applyDebtPaymentMath(
            targetDebt.originalAmount,
            targetDebt.amountPaid,
            amt,
          );
          if (math.valid) {
            const todayIso = op.recordedOfflineAtIso.slice(0, 10);
            debtsMap.set(targetDebtId, {
              ...targetDebt,
              amountPaid: math.nextAmountPaid,
              remainingBalance: math.nextRemainingBalance,
              status: classifyDebtStatus({
                originalAmount: targetDebt.originalAmount,
                amountPaid: math.nextAmountPaid,
                remainingBalance: math.nextRemainingBalance,
                debtDate: targetDebt.debtDate,
                dueDate: targetDebt.dueDate,
                todayIso,
              }),
              lastPaymentDate: dpp.paymentDate || todayIso,
              lastPaymentMethod: dpp.paymentMethod,
            });
            pendingRecordIds.add(targetDebtId);
            debtPaymentsMap.set(payId, {
              id: payId,
              debtId: targetDebtId,
              businessId: op.businessId,
              ownerId: dpp.ownerId || targetDebt.ownerId,
              createdBy: dpp.actorUid || op.uid,
              debtType: targetDebt.debtType,
              counterpartyName: targetDebt.counterpartyName,
              amountPaid: roundOfflineMoney(amt),
              ...(targetDebt.currency ? { currency: targetDebt.currency } : {}),
              paymentDate: dpp.paymentDate || todayIso,
              paymentMethod: dpp.paymentMethod,
              remainingBalanceAfter: math.nextRemainingBalance,
              ...(targetDebt.saleId ? { saleId: targetDebt.saleId } : {}),
              ...(dpp.notes ? { notes: dpp.notes } : {}),
              recordedAtIso: dpp.recordedAtIso || op.recordedOfflineAtIso,
              createdAt: op.recordedOfflineAtIso,
            });
            if (targetDebt.saleId) {
              const linkedSale = salesMap.get(targetDebt.saleId);
              if (linkedSale) {
                salesMap.set(targetDebt.saleId, {
                  ...linkedSale,
                  amountPaid: math.nextAmountPaid,
                  balanceDue: math.nextRemainingBalance,
                  paymentStatus: math.isFullyPaid ? 'paid' : 'partial',
                  paymentMethod: dpp.paymentMethod,
                });
              }
            }
            summary.pendingDebtPaymentsCount += 1;
          }
        }
        break;
      }
      case 'expense_create': {
        const ep = p as unknown as OfflineExpensePayload & { ownerId?: string };
        const resolvedOwner =
          typeof ep.ownerId === 'string' && ep.ownerId.trim() ? ep.ownerId : op.uid;
        const resolvedActor =
          typeof ep.actorUid === 'string' && ep.actorUid.trim() ? ep.actorUid : op.uid;
        const expDoc: Expense = {
          id: op.entityId,
          businessId: op.businessId,
          ownerId: resolvedOwner,
          createdBy: resolvedActor,
          title: ep.title,
          category: ep.category,
          ...(ep.customCategoryLabel ? { customCategoryLabel: ep.customCategoryLabel } : {}),
          amount: ep.amount,
          vendor: ep.vendor,
          paymentMethod: ep.paymentMethod,
          reference: ep.reference,
          currency: ep.currency,
          expenseDate: ep.expenseDate,
          ...(ep.expenseTime ? { expenseTime: ep.expenseTime } : {}),
          ...(ep.dueDate ? { dueDate: ep.dueDate } : {}),
          ...(ep.paymentStatus ? { paymentStatus: ep.paymentStatus } : {}),
          ...(ep.obligationType ? { obligationType: ep.obligationType } : {}),
          notes: ep.notes,
          ...(ep.receiptUrl ? { receiptUrl: ep.receiptUrl } : {}),
          ...(ep.receiptPublicId ? { receiptPublicId: ep.receiptPublicId } : {}),
          ...(ep.inputSource ? { inputSource: ep.inputSource } : {}),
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
          if (updates.dueDate === '') delete nextExp.dueDate;
          if (updates.expenseTime === '') delete nextExp.expenseTime;
          if (updates.customCategoryLabel === '') delete nextExp.customCategoryLabel;
          if (updates.receiptUrl === '') delete nextExp.receiptUrl;
          if (updates.receiptPublicId === '') delete nextExp.receiptPublicId;
          expensesMap.set(op.entityId, nextExp);
          summary.pendingExpensesCount += 1;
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
      case 'vehicle_create': {
        summary.pendingShipmentsCount += 1;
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
    debts: Array.from(debtsMap.values()).sort(
      (a, b) => a.dueDate.localeCompare(b.dueDate) || b.debtDate.localeCompare(a.debtDate),
    ),
    debtPayments: Array.from(debtPaymentsMap.values()).sort(
      (a, b) => b.paymentDate.localeCompare(a.paymentDate) || b.id.localeCompare(a.id),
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
