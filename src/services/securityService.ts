import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { logDevWarn } from '../lib/friendlyError';
import { todayIsoDate } from '../lib/format';
import {
  DEFAULT_ROLE_PERMISSIONS,
  evaluateSecurityAnomalies,
  generateUniqueTransactionCode,
  type DetectedSecurityAlert,
} from '../../shared/securityEngine';
import type {
  DeliveryTrackingEventType,
  DeliveryTrackingLog,
  EmployeeAccessRecord,
  FinancialTransactionRecord,
  FinancialTxType,
  Product,
  Sale,
  SecurityAlertRecord,
  SecurityAlertStatus,
  SecurityPermissionMap,
  SecurityRole,
  StockMovementRecord,
  StockMovementType,
  SupportedCurrency,
} from '../types/domain';

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function clamp(val: string | undefined, max: number): string {
  return (val || '').trim().slice(0, max);
}

function tsMillis(val: unknown): number {
  return (val as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
}

export function subscribeStockMovements(
  ownerId: string,
  businessId: string,
  onData: (rows: StockMovementRecord[]) => void,
) {
  const q = query(
    collection(db, 'stock_movements'),
    where('ownerId', '==', ownerId),
    where('businessId', '==', businessId),
    limit(250),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as StockMovementRecord)
        .sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt) || b.id.localeCompare(a.id));
      onData(list);
    },
    (err) => {
      logDevWarn('stock_movements listener fallback', err);
      onData([]);
    },
  );
}

export function subscribeFinancialTransactions(
  ownerId: string,
  businessId: string,
  onData: (rows: FinancialTransactionRecord[]) => void,
) {
  const q = query(
    collection(db, 'financial_transactions'),
    where('ownerId', '==', ownerId),
    where('businessId', '==', businessId),
    limit(250),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as FinancialTransactionRecord)
        .sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt) || b.id.localeCompare(a.id));
      onData(list);
    },
    (err) => {
      logDevWarn('financial_transactions listener fallback', err);
      onData([]);
    },
  );
}

export function subscribeSecurityAlerts(
  ownerId: string,
  businessId: string,
  onData: (rows: SecurityAlertRecord[]) => void,
) {
  const q = query(
    collection(db, 'security_alerts'),
    where('ownerId', '==', ownerId),
    where('businessId', '==', businessId),
    limit(250),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as SecurityAlertRecord)
        .sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt) || b.id.localeCompare(a.id));
      onData(list);
    },
    (err) => {
      logDevWarn('security_alerts listener fallback', err);
      onData([]);
    },
  );
}

export function subscribeEmployeeAccessControls(
  ownerId: string,
  businessId: string,
  onData: (rows: EmployeeAccessRecord[]) => void,
) {
  const q = query(
    collection(db, 'employee_access_controls'),
    where('ownerId', '==', ownerId),
    where('businessId', '==', businessId),
    limit(250),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as EmployeeAccessRecord)
        .sort((a, b) => a.employeeName.localeCompare(b.employeeName));
      onData(list);
    },
    (err) => {
      logDevWarn('employee_access_controls listener fallback', err);
      onData([]);
    },
  );
}

export function subscribeDeliveryTrackingLogs(
  ownerId: string,
  businessId: string,
  onData: (rows: DeliveryTrackingLog[]) => void,
) {
  const q = query(
    collection(db, 'delivery_tracking_logs'),
    where('ownerId', '==', ownerId),
    where('businessId', '==', businessId),
    limit(250),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as DeliveryTrackingLog)
        .sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt) || b.id.localeCompare(a.id));
      onData(list);
    },
    (err) => {
      logDevWarn('delivery_tracking_logs listener fallback', err);
      onData([]);
    },
  );
}

/**
 * Records a permanent stock movement, updates product stock atomically,
 * writes an immutable audit log, and flags large unexplained reductions.
 */
export async function recordControlledStockMovement(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  actorName: string;
  product: Product;
  movementType: StockMovementType;
  quantityChange: number;
  reason: string;
  idToken?: string;
}): Promise<{ movementId: string; newQuantity: number }> {
  const cleanReason = clamp(params.reason, 300);
  if (cleanReason.length < 3) {
    throw new Error('A clear reason (at least 3 characters) is required for every stock movement.');
  }

  const prevQty = Number(params.product.quantity || 0);
  const delta = Number(params.quantityChange || 0);
  const newQty = Math.max(0, Number((prevQty + delta).toFixed(2)));
  const movementId = makeId('stm');
  const auditId = makeId('aud');
  const requiresApproval = Math.abs(delta) >= 20;

  try {
    const batch = writeBatch(db);
    const movementRef = doc(db, 'stock_movements', movementId);
    batch.set(movementRef, {
      id: movementId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      productId: params.product.id,
      productName: clamp(params.product.name, 140),
      sku: clamp(params.product.sku, 64),
      movementType: params.movementType,
      previousQuantity: prevQty,
      quantityChange: delta,
      newQuantity: newQty,
      reason: cleanReason,
      actorUid: params.actorUid,
      actorName: clamp(params.actorName, 120) || 'Owner',
      requiresApproval,
      approvedBy: params.actorUid,
      createdAt: serverTimestamp(),
    });

    const productRef = doc(db, 'products', params.product.id);
    batch.update(productRef, {
      quantity: newQty,
      updatedAt: serverTimestamp(),
    });

    const auditRef = doc(db, 'audit_logs', auditId);
    batch.set(auditRef, {
      id: auditId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      actorUid: params.actorUid,
      action: `stock_${params.movementType}`,
      entityType: 'product',
      entityId: params.product.id,
      details: `${params.product.name} (${params.product.sku}): ${prevQty} -> ${newQty} (${delta >= 0 ? '+' : ''}${delta}). Reason: ${cleanReason}`.slice(
        0,
        400,
      ),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return { movementId, newQuantity: newQty };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stock_movements/${movementId}`);
    throw err;
  }
}

export async function recordTrackedFinancialTransaction(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  actorName: string;
  txType: FinancialTxType;
  amount: number;
  currency: SupportedCurrency;
  counterparty: string;
  referenceId?: string;
  status: 'completed' | 'failed' | 'cancelled' | 'pending_approval';
  txDate: string;
  notes?: string;
}): Promise<{ id: string; transactionCode: string }> {
  const id = makeId('ftx');
  const transactionCode = generateUniqueTransactionCode('NX-TXN');
  const auditId = makeId('aud');

  try {
    const batch = writeBatch(db);
    const txPayload: Record<string, unknown> = {
      id,
      transactionCode,
      businessId: params.businessId,
      ownerId: params.ownerId,
      txType: params.txType,
      amount: Math.max(0, Number(params.amount || 0)),
      currency: params.currency,
      counterparty: clamp(params.counterparty, 140) || 'Counterparty',
      actorUid: params.actorUid,
      actorName: clamp(params.actorName, 120) || 'Owner',
      status: params.status,
      txDate: clamp(params.txDate, 32) || new Date().toISOString().slice(0, 10),
      createdAt: serverTimestamp(),
    };
    if (params.referenceId?.trim()) {
      txPayload.referenceId = clamp(params.referenceId, 128);
    }
    if (params.notes?.trim()) {
      txPayload.notes = clamp(params.notes, 400);
    }

    batch.set(doc(db, 'financial_transactions', id), txPayload);
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      actorUid: params.actorUid,
      action: `tx_${params.txType}`,
      entityType: 'sale',
      entityId: id,
      details: `${transactionCode} · ${params.txType} (${params.status}) ${params.currency} ${params.amount} — ${clamp(params.counterparty, 80)}`.slice(
        0,
        400,
      ),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return { id, transactionCode };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `financial_transactions/${id}`);
    throw err;
  }
}

/**
 * Runs the server-side anti-fraud evaluation endpoint (with deterministic fallback)
 * and persists any newly detected alerts into Firestore without duplicating existing fingerprints.
 */
export async function runBusinessSecurityScan(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  idToken: string;
  timezone?: string;
  products: Product[];
  sales: Sale[];
  stockMovements: StockMovementRecord[];
  financialTransactions: FinancialTransactionRecord[];
  existingAlerts: SecurityAlertRecord[];
}): Promise<{ detectedCount: number; newlyCreatedCount: number }> {
  const evalPayload = {
    ownerId: params.ownerId,
    products: params.products.map((p) => ({
      id: p.id,
      name: p.name,
      sku: p.sku,
      sellingPrice: p.sellingPrice,
      quantity: p.quantity,
    })),
    sales: params.sales.map((s) => ({
      id: s.id,
      invoiceNumber: s.invoiceNumber,
      saleDate: s.saleDate,
      totalAmount: s.totalAmount,
      discountAmount: s.discountAmount,
      createdBy: s.createdBy,
      items: (s.items || []).map((i) => ({
        productId: i.productId,
        productName: i.productName,
        unitPrice: i.unitPrice,
        quantity: i.quantity,
      })),
    })),
    stockMovements: params.stockMovements.map((m) => ({
      id: m.id,
      productId: m.productId,
      productName: m.productName,
      sku: m.sku,
      movementType: m.movementType,
      previousQuantity: m.previousQuantity,
      quantityChange: m.quantityChange,
      newQuantity: m.newQuantity,
      reason: m.reason,
      actorUid: m.actorUid,
      actorName: m.actorName,
    })),
    financialTransactions: params.financialTransactions.map((t) => ({
      id: t.id,
      transactionCode: t.transactionCode,
      txType: t.txType,
      amount: t.amount,
      currency: t.currency,
      counterparty: t.counterparty,
      referenceId: t.referenceId,
      actorUid: t.actorUid,
      actorName: t.actorName,
      status: t.status,
      txDate: t.txDate,
      notes: t.notes,
    })),
  };

  let detected: DetectedSecurityAlert[] = [];
  try {
    const res = await fetch('/api/security/evaluate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify(evalPayload),
    });
    if (res.ok) {
      const json = (await res.json()) as { alerts?: DetectedSecurityAlert[] };
      if (Array.isArray(json.alerts)) {
        detected = json.alerts;
      }
    } else {
      detected = evaluateSecurityAnomalies(evalPayload);
    }
  } catch {
    detected = evaluateSecurityAnomalies(evalPayload);
  }

  const existingFingerprints = new Set(params.existingAlerts.map((a) => a.fingerprint));
  const freshAlerts = detected.filter((a) => !existingFingerprints.has(a.fingerprint));

  if (freshAlerts.length > 0) {
    const batch = writeBatch(db);
    for (const alert of freshAlerts.slice(0, 25)) {
      const alertId = makeId('sec');
      const docPayload: Record<string, unknown> = {
        id: alertId,
        businessId: params.businessId,
        ownerId: params.ownerId,
        fingerprint: clamp(alert.fingerprint, 160),
        category: alert.category,
        severity: alert.severity,
        title: clamp(alert.title, 200),
        explanation: clamp(alert.explanation, 1000),
        evidence: clamp(alert.evidence, 800),
        relatedEntityType: alert.relatedEntityType,
        relatedEntityId: clamp(alert.relatedEntityId, 128),
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (alert.actorUid) docPayload.actorUid = clamp(alert.actorUid, 128);
      if (alert.actorName) docPayload.actorName = clamp(alert.actorName, 120);

      batch.set(doc(db, 'security_alerts', alertId), docPayload);

      if (alert.severity === 'high' || alert.severity === 'critical') {
        const notifId = `notif_guard_${alertId}`;
        batch.set(doc(db, 'business_notifications', notifId), {
          id: notifId,
          ownerId: params.ownerId,
          businessId: params.businessId,
          reportId: alertId,
          reportDate: todayIsoDate(params.timezone || 'UTC'),
          category: alert.category === 'stock_discrepancy' ? 'low_stock' : 'payment_alert',
          severity: alert.severity === 'critical' ? 'critical' : 'warning',
          title: `NEXORA GUARD: ${clamp(alert.title, 120)}`,
          message: clamp(alert.explanation, 300),
          route: '/security',
          isRead: false,
          pushDelivered: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const auditId = makeId('aud');
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      actorUid: params.actorUid,
      action: 'security_scan_completed',
      entityType: 'business',
      entityId: params.businessId,
      details: `Anti-fraud scan completed: ${detected.length} total anomaly flag(s), ${freshAlerts.length} new alert(s) logged for review.`,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  }

  return {
    detectedCount: detected.length,
    newlyCreatedCount: freshAlerts.length,
  };
}

export async function updateSecurityAlertStatus(params: {
  alert: SecurityAlertRecord;
  actorUid: string;
  status: SecurityAlertStatus;
  resolutionNotes: string;
}): Promise<void> {
  try {
    const batch = writeBatch(db);
    const updateData: Record<string, unknown> = {
      status: params.status,
      resolutionNotes: clamp(params.resolutionNotes, 600),
      updatedAt: serverTimestamp(),
    };
    if (params.status === 'resolved' || params.status === 'dismissed') {
      updateData.resolvedBy = params.actorUid;
      updateData.resolvedAt = serverTimestamp();
    }

    batch.update(doc(db, 'security_alerts', params.alert.id), updateData);

    const auditId = makeId('aud');
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      businessId: params.alert.businessId,
      ownerId: params.alert.ownerId,
      actorUid: params.actorUid,
      action: `security_alert_${params.status}`,
      entityType: 'business',
      entityId: params.alert.id,
      details: `Alert "${params.alert.title}" updated to ${params.status}. Notes: ${clamp(params.resolutionNotes, 200)}`.slice(
        0,
        400,
      ),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `security_alerts/${params.alert.id}`);
    throw err;
  }
}

export async function saveEmployeeAccessControl(params: {
  id?: string;
  businessId: string;
  ownerId: string;
  actorUid: string;
  employeeName: string;
  employeeEmail: string;
  role: SecurityRole;
  permissions?: SecurityPermissionMap;
  requireApprovalForHighRisk: boolean;
  status: 'active' | 'suspended';
}): Promise<string> {
  const id = params.id || makeId('empacc');
  const perms = params.permissions || DEFAULT_ROLE_PERMISSIONS[params.role];

  try {
    if (params.id) {
      await updateDoc(doc(db, 'employee_access_controls', id), {
        employeeName: clamp(params.employeeName, 120),
        employeeEmail: clamp(params.employeeEmail.toLowerCase(), 254),
        role: params.role,
        permissions: perms,
        requireApprovalForHighRisk: Boolean(params.requireApprovalForHighRisk),
        status: params.status,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'employee_access_controls', id), {
        id,
        businessId: params.businessId,
        ownerId: params.ownerId,
        employeeName: clamp(params.employeeName, 120),
        employeeEmail: clamp(params.employeeEmail.toLowerCase(), 254),
        role: params.role,
        permissions: perms,
        requireApprovalForHighRisk: Boolean(params.requireApprovalForHighRisk),
        status: params.status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const auditId = makeId('aud');
    await setDoc(doc(db, 'audit_logs', auditId), {
      id: auditId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      actorUid: params.actorUid,
      action: params.id ? 'employee_access_updated' : 'employee_access_created',
      entityType: 'employee',
      entityId: id,
      details: `${clamp(params.employeeName, 80)} (${params.role}, ${params.status}) — high-risk approval: ${params.requireApprovalForHighRisk ? 'required' : 'off'}`.slice(
        0,
        400,
      ),
      createdAt: serverTimestamp(),
    });

    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `employee_access_controls/${id}`);
    throw err;
  }
}

export async function removeEmployeeAccessControl(
  access: EmployeeAccessRecord,
  actorUid: string,
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'employee_access_controls', access.id));
    const auditId = makeId('aud');
    await setDoc(doc(db, 'audit_logs', auditId), {
      id: auditId,
      businessId: access.businessId,
      ownerId: access.ownerId,
      actorUid,
      action: 'employee_access_removed',
      entityType: 'employee',
      entityId: access.id,
      details: `Removed access profile for ${access.employeeName} (${access.employeeEmail}).`.slice(0, 400),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `employee_access_controls/${access.id}`);
    throw err;
  }
}

/**
 * Records a delivery checkpoint or GPS location update ONLY with explicit informed consent.
 */
export async function recordDeliveryTrackingEvent(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  actorName: string;
  shipmentId: string;
  trackingCode: string;
  vehicleId?: string;
  vehiclePlate?: string;
  driverName: string;
  eventType: DeliveryTrackingEventType;
  consentGranted: boolean;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  locationNote: string;
}): Promise<string> {
  const hasCoords = typeof params.latitude === 'number' && typeof params.longitude === 'number';
  if (hasCoords && !params.consentGranted) {
    throw new Error('Explicit informed driver/operator consent is required before recording GPS coordinates.');
  }

  const id = makeId('trk');
  const auditId = makeId('aud');
  const consentTimestamp = new Date().toISOString();

  try {
    const payload: Record<string, unknown> = {
      id,
      businessId: params.businessId,
      ownerId: params.ownerId,
      shipmentId: clamp(params.shipmentId, 128),
      trackingCode: clamp(params.trackingCode, 64),
      driverName: clamp(params.driverName, 120),
      eventType: params.eventType,
      consentGranted: Boolean(params.consentGranted),
      consentTimestamp,
      locationNote: clamp(params.locationNote, 300) || 'Checkpoint recorded',
      actorUid: params.actorUid,
      actorName: clamp(params.actorName, 120) || 'Operator',
      createdAt: serverTimestamp(),
    };
    if (params.vehicleId?.trim()) payload.vehicleId = clamp(params.vehicleId, 128);
    if (params.vehiclePlate?.trim()) payload.vehiclePlate = clamp(params.vehiclePlate, 40);
    if (hasCoords) {
      payload.latitude = Number(params.latitude!.toFixed(6));
      payload.longitude = Number(params.longitude!.toFixed(6));
      if (typeof params.accuracyMeters === 'number') {
        payload.accuracyMeters = Math.round(params.accuracyMeters);
      }
    }

    const batch = writeBatch(db);
    batch.set(doc(db, 'delivery_tracking_logs', id), payload);
    batch.set(doc(db, 'audit_logs', auditId), {
      id: auditId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      actorUid: params.actorUid,
      action: `delivery_${params.eventType}`,
      entityType: 'shipment',
      entityId: clamp(params.shipmentId, 128),
      details: `${params.trackingCode} (${params.driverName}): ${params.eventType} — ${clamp(params.locationNote, 180)}${hasCoords ? ` [GPS consented]` : ''}`.slice(
        0,
        400,
      ),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `delivery_tracking_logs/${id}`);
    throw err;
  }
}
