import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { generateEntityId, roundCurrency } from '../lib/format';
import {
  canTransitionShipmentStatus,
  DEFAULT_TRACKING_PLANS,
  extractTrackingCodeFromInput,
  generateNxTrackingNumber,
  getStatusMeta,
  normalizeShipmentStatus,
  NX_MILESTONE_NOTIFICATION_STATUSES,
  sanitizePublicShipmentRecord,
} from '../../shared/nexoraTrackEngine';
import type {
  CarrierIntegration,
  CarrierMode,
  DeliveryAssignment,
  DeliveryAssignmentStatus,
  FcmDeviceToken,
  NotificationPreferences,
  NxShipmentStatus,
  PublicShipmentRecord,
  Shipment,
  ShipmentDimensions,
  ShipmentEvent,
  ShipmentProofOfDelivery,
  SupportedCurrency,
  SupportedLanguage,
  TrackingPlanConfig,
  TrackingPlanTier,
  TrackingSettings,
} from '../types/domain';

function clampStr(val: string | undefined | null, max: number): string {
  return (val || '').trim().slice(0, max);
}

function isValidLatLng(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function cleanTrackingDocId(raw: string): string {
  return extractTrackingCodeFromInput(raw);
}

function buildPublicBatchPayload(sanitized: PublicShipmentRecord): Record<string, unknown> {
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
  if (sanitized.deliveredAt) {
    payload.deliveredAt = sanitized.deliveredAt;
  }
  return payload;
}

// ---------------------------------------------------------------------------
// Real-time Subscriptions
// ---------------------------------------------------------------------------

export function subscribeShipmentEvents(
  ownerId: string,
  businessId: string,
  onData: (events: ShipmentEvent[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'shipment_events'),
    where('ownerId', '==', ownerId),
    where('businessId', '==', businessId),
    limit(250),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as ShipmentEvent)
        .sort((a, b) => (b.timestampIso || '').localeCompare(a.timestampIso || ''));
      onData(items);
    },
    (err) => {
      console.warn('shipment_events subscription error:', err);
      onData([]);
    },
  );
}

export function subscribeDeliveryAssignments(
  ownerId: string,
  businessId: string,
  onData: (items: DeliveryAssignment[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'delivery_assignments'),
    where('ownerId', '==', ownerId),
    where('businessId', '==', businessId),
    limit(250),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as DeliveryAssignment)
        .sort((a, b) => (b.scheduledWindowStart || '').localeCompare(a.scheduledWindowStart || ''));
      onData(items);
    },
    (err) => {
      console.warn('delivery_assignments subscription error:', err);
      onData([]);
    },
  );
}

export function subscribeCarrierIntegrations(
  ownerId: string,
  businessId: string,
  onData: (items: CarrierIntegration[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'carrier_integrations'),
    where('ownerId', '==', ownerId),
    where('businessId', '==', businessId),
    limit(250),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as CarrierIntegration)
        .sort((a, b) => a.carrierName.localeCompare(b.carrierName));
      onData(items);
    },
    (err) => {
      console.warn('carrier_integrations subscription error:', err);
      onData([]);
    },
  );
}

export function subscribeTrackingSettings(
  ownerId: string,
  businessId: string,
  onData: (settings: TrackingSettings | null) => void,
): Unsubscribe {
  const ref = doc(db, 'tracking_settings', businessId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const data = snap.data() as TrackingSettings;
      if (data.ownerId !== ownerId) {
        onData(null);
        return;
      }
      onData(data);
    },
    (err) => {
      console.warn('tracking_settings subscription error:', err);
      onData(null);
    },
  );
}

export function subscribeTrackingPlanConfigs(
  onData: (plans: TrackingPlanConfig[]) => void,
): Unsubscribe {
  return onSnapshot(
    collection(db, 'tracking_plan_configs'),
    (snap) => {
      if (snap.empty) {
        onData(DEFAULT_TRACKING_PLANS);
        return;
      }
      const byTier = new Map<TrackingPlanTier, TrackingPlanConfig>();
      for (const def of DEFAULT_TRACKING_PLANS) {
        byTier.set(def.tier, def);
      }
      for (const d of snap.docs) {
        const cfg = d.data() as TrackingPlanConfig;
        if (cfg && cfg.tier) {
          byTier.set(cfg.tier, cfg);
        }
      }
      const ordered = DEFAULT_TRACKING_PLANS.map((d) => byTier.get(d.tier) || d);
      onData(ordered);
    },
    () => {
      onData(DEFAULT_TRACKING_PLANS);
    },
  );
}

// ---------------------------------------------------------------------------
// Public Non-PII Lookup (Works without Authentication)
// ---------------------------------------------------------------------------

export async function getPublicShipmentByTrackingCode(
  rawCode: string,
): Promise<PublicShipmentRecord | null> {
  const code = cleanTrackingDocId(rawCode);
  if (!code || code.length < 3) return null;
  const snap = await getDoc(doc(db, 'public_shipments', code));
  if (!snap.exists()) return null;
  return snap.data() as PublicShipmentRecord;
}

// ---------------------------------------------------------------------------
// Notification Emitter (Firestore BusinessNotification + optional FCM Push)
// ---------------------------------------------------------------------------

export interface ShipmentNotifyContext {
  language?: SupportedLanguage;
  notificationPreferences?: NotificationPreferences | null;
  fcmTokens?: FcmDeviceToken[];
  notifyOnMilestones?: boolean;
}

export async function emitShipmentMilestoneNotification(params: {
  ownerId: string;
  businessId: string;
  trackingCode: string;
  status: NxShipmentStatus;
  location: string;
  origin: string;
  destination: string;
  ctx?: ShipmentNotifyContext;
}): Promise<void> {
  if (!NX_MILESTONE_NOTIFICATION_STATUSES.has(params.status)) return;
  if (params.ctx?.notifyOnMilestones === false) return;

  const lang = params.ctx?.language === 'sw' ? 'sw' : 'en';
  const meta = getStatusMeta(params.status);
  const label = lang === 'sw' ? meta.swLabel : meta.enLabel;
  const nowIso = new Date().toISOString();
  const reportDate = nowIso.slice(0, 10);
  const notifId = generateEntityId('ntf');
  const reportId = `trk_${params.trackingCode}_${params.status}`.slice(0, 120);

  const title =
    lang === 'sw'
      ? `NEXORA TRACK: ${params.trackingCode} — ${label}`
      : `NEXORA TRACK: ${params.trackingCode} — ${label}`;
  const message = clampStr(
    lang === 'sw'
      ? `Mzigo (${params.origin} → ${params.destination}) upo katika hatua ya "${label}" (${params.location}).`
      : `Shipment (${params.origin} → ${params.destination}) updated to "${label}" at ${params.location}.`,
    590,
  );
  const severity: 'info' | 'warning' | 'critical' =
    params.status === 'delayed' || params.status === 'delivery_attempt_failed'
      ? 'warning'
      : 'info';

  const route = `/logistics?tab=shipments&track=${encodeURIComponent(params.trackingCode)}`;
  let pushDelivered = false;

  try {
    const activeTokens = (params.ctx?.fcmTokens || [])
      .filter((t) => t.enabled && t.token)
      .map((t) => t.token);

    if (
      params.ctx?.notificationPreferences?.pushEnabled &&
      activeTokens.length > 0 &&
      auth.currentUser
    ) {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch('/api/notifications/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          title,
          body: message,
          category: 'shipment_update',
          route,
          tokens: activeTokens.slice(0, 20),
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { successCount?: number };
        pushDelivered = Number(json.successCount || 0) > 0;
      }
    }
  } catch {
    // Push backend is optional; in-app Firestore notification still persists cleanly
  }

  try {
    await setDoc(doc(db, 'business_notifications', notifId), {
      id: notifId,
      ownerId: params.ownerId,
      businessId: params.businessId,
      reportId,
      reportDate,
      category: 'shipment_update',
      severity,
      title: clampStr(title, 175),
      message,
      route: clampStr(route, 195),
      isRead: false,
      pushDelivered,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Unable to save shipment milestone notification:', err);
  }
}

// ---------------------------------------------------------------------------
// Shipment Lifecycle: Atomic Creation, Status Timeline, GPS, POD, Deletion
// ---------------------------------------------------------------------------

export interface CreateTrackedShipmentParams {
  businessId: string;
  ownerId: string;
  actorUid: string;
  actorName: string;
  existingShipments: Shipment[];
  cargoDescription: string;
  weightKg: number;
  dimensionsCm?: ShipmentDimensions;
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
  notifyCtx?: ShipmentNotifyContext;
}

export async function createTrackedShipmentAtomic(
  params: CreateTrackedShipmentParams,
): Promise<{ shipmentId: string; trackingCode: string }> {
  const shipmentId = generateEntityId('shp');
  const eventId = generateEntityId('ev');
  const logId = generateEntityId('log');
  const trackingCode = generateNxTrackingNumber(
    params.existingShipments.map((s) => s.trackingCode),
  );
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);

  const gpsConsentGranted = Boolean(params.gpsConsentGranted);
  const liveGpsEnabled = Boolean(params.liveGpsEnabled && gpsConsentGranted);
  const hasCurrentCoords = isValidLatLng(params.currentLat, params.currentLng);

  const payload: Record<string, unknown> = {
    id: shipmentId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    trackingCode,
    cargoDescription: clampStr(params.cargoDescription, 140),
    weightKg: Math.max(0.1, roundCurrency(params.weightKg)),
    origin: clampStr(params.origin, 120),
    destination: clampStr(params.destination, 120),
    latestLocation: clampStr(params.origin, 140),
    deliveryFee: Math.max(0, roundCurrency(params.deliveryFee)),
    status: 'shipment_created' as NxShipmentStatus,
    scheduledDate: params.scheduledDate,
    gpsConsentGranted,
    liveGpsEnabled,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (
    params.dimensionsCm &&
    params.dimensionsCm.lengthCm > 0 &&
    params.dimensionsCm.widthCm > 0 &&
    params.dimensionsCm.heightCm > 0
  ) {
    payload.dimensionsCm = {
      lengthCm: Math.min(10000, roundCurrency(params.dimensionsCm.lengthCm)),
      widthCm: Math.min(10000, roundCurrency(params.dimensionsCm.widthCm)),
      heightCm: Math.min(10000, roundCurrency(params.dimensionsCm.heightCm)),
    };
  }
  if (params.currency) payload.currency = params.currency;
  if (clampStr(params.senderName, 120)) payload.senderName = clampStr(params.senderName, 120);
  if (clampStr(params.senderPhone, 40)) payload.senderPhone = clampStr(params.senderPhone, 40);
  if (clampStr(params.senderAddress, 200)) payload.senderAddress = clampStr(params.senderAddress, 200);
  if (clampStr(params.recipientName, 120)) payload.recipientName = clampStr(params.recipientName, 120);
  if (clampStr(params.recipientPhone, 40)) payload.recipientPhone = clampStr(params.recipientPhone, 40);
  if (clampStr(params.recipientAddress, 200)) payload.recipientAddress = clampStr(params.recipientAddress, 200);
  if (clampStr(params.vehicleReg, 40)) payload.vehicleReg = clampStr(params.vehicleReg, 40);
  if (clampStr(params.driverName, 120)) payload.driverName = clampStr(params.driverName, 120);
  if (clampStr(params.carrierId, 128)) payload.carrierId = clampStr(params.carrierId, 128);
  if (clampStr(params.carrierName, 120)) payload.carrierName = clampStr(params.carrierName, 120);
  if (clampStr(params.externalTrackingNumber, 80)) {
    payload.externalTrackingNumber = clampStr(params.externalTrackingNumber, 80);
  }
  if (clampStr(params.estimatedDeliveryDate, 32)) {
    payload.estimatedDeliveryDate = clampStr(params.estimatedDeliveryDate, 32);
  }
  if (isValidLatLng(params.originLat, params.originLng)) {
    payload.originLat = Number(params.originLat.toFixed(6));
    payload.originLng = Number((params.originLng as number).toFixed(6));
  }
  if (isValidLatLng(params.destinationLat, params.destinationLng)) {
    payload.destinationLat = Number(params.destinationLat.toFixed(6));
    payload.destinationLng = Number((params.destinationLng as number).toFixed(6));
  }
  if (hasCurrentCoords) {
    payload.currentLat = Number((params.currentLat as number).toFixed(6));
    payload.currentLng = Number((params.currentLng as number).toFixed(6));
    if (liveGpsEnabled) {
      payload.lastGpsUpdateAt = nowIso;
    }
  }

  const initialEvent: ShipmentEvent = {
    id: eventId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    shipmentId,
    trackingCode,
    status: 'shipment_created',
    location: clampStr(params.origin, 140),
    description: clampStr(`Shipment ${trackingCode} created for ${params.origin} → ${params.destination}`, 400),
    source: 'manual',
    actorUid: params.actorUid,
    actorName: clampStr(params.actorName || 'NEXORA User', 120),
    timestampIso: nowIso,
  };

  batch.set(doc(db, 'shipments', shipmentId), payload);
  batch.set(doc(db, 'shipment_events', eventId), {
    ...initialEvent,
    createdAt: serverTimestamp(),
  });

  if (params.publishPublicTracking !== false) {
    const publicRec = sanitizePublicShipmentRecord({
      shipment: payload as unknown as Shipment,
      events: [initialEvent],
    });
    batch.set(doc(db, 'public_shipments', trackingCode), buildPublicBatchPayload(publicRec));
  }

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'SHIPMENT_CREATED',
    entityType: 'shipment',
    entityId: shipmentId,
    details: clampStr(`NEXORA TRACK ${trackingCode}: ${params.origin} -> ${params.destination}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `shipments/${shipmentId}`);
  }

  void emitShipmentMilestoneNotification({
    ownerId: params.ownerId,
    businessId: params.businessId,
    trackingCode,
    status: 'shipment_created',
    location: clampStr(params.origin, 120),
    origin: params.origin,
    destination: params.destination,
    ctx: params.notifyCtx,
  });

  return { shipmentId, trackingCode };
}

export async function transitionShipmentStatusAtomic(params: {
  shipment: Shipment;
  existingEvents: ShipmentEvent[];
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
  notifyCtx?: ShipmentNotifyContext;
}): Promise<void> {
  const { shipment } = params;
  const shipmentEvents = params.existingEvents
    .filter((e) => e.shipmentId === shipment.id)
    .sort((a, b) => a.timestampIso.localeCompare(b.timestampIso));
  const lastEvent = shipmentEvents[shipmentEvents.length - 1];

  const check = canTransitionShipmentStatus({
    currentStatus: shipment.status,
    nextStatus: params.nextStatus,
    lastEventStatus: lastEvent?.status,
    lastEventLocation: lastEvent?.location,
    nextLocation: params.location,
  });

  if (!check.allowed) {
    throw new Error(check.reason || 'Status transition not allowed.');
  }

  const nowIso = new Date().toISOString();
  const cleanLocation = clampStr(params.location || shipment.latestLocation || shipment.origin, 140);
  const meta = getStatusMeta(params.nextStatus);
  const cleanDesc = clampStr(
    params.description || `${meta.enLabel} at ${cleanLocation}`,
    400,
  );
  const eventId = generateEntityId('ev');
  const logId = generateEntityId('log');
  const trackingCodeUpper = shipment.trackingCode.trim().toUpperCase();
  const batch = writeBatch(db);

  const shipmentUpdates: Record<string, unknown> = {
    status: params.nextStatus,
    latestLocation: cleanLocation,
    updatedAt: serverTimestamp(),
  };

  if (params.nextStatus === 'delivered') {
    shipmentUpdates.deliveredAt = nowIso;
    shipmentUpdates.liveGpsEnabled = false;
  }
  if (params.estimatedDeliveryDate && params.estimatedDeliveryDate.trim()) {
    shipmentUpdates.estimatedDeliveryDate = clampStr(params.estimatedDeliveryDate, 32);
  }
  const hasGps = params.consentGranted === true && isValidLatLng(params.latitude, params.longitude);
  if (hasGps) {
    shipmentUpdates.currentLat = Number((params.latitude as number).toFixed(6));
    shipmentUpdates.currentLng = Number((params.longitude as number).toFixed(6));
    shipmentUpdates.gpsConsentGranted = true;
    shipmentUpdates.lastGpsUpdateAt = nowIso;
  }

  const nextEvent: ShipmentEvent = {
    id: eventId,
    businessId: shipment.businessId,
    ownerId: shipment.ownerId,
    shipmentId: shipment.id,
    trackingCode: trackingCodeUpper,
    status: params.nextStatus,
    location: cleanLocation,
    description: cleanDesc,
    source: params.source || 'manual',
    actorUid: params.actorUid,
    actorName: clampStr(params.actorName || 'NEXORA Staff', 120),
    timestampIso: nowIso,
    ...(hasGps
      ? {
          consentGranted: true,
          latitude: Number((params.latitude as number).toFixed(6)),
          longitude: Number((params.longitude as number).toFixed(6)),
        }
      : {}),
  };

  batch.update(doc(db, 'shipments', shipment.id), shipmentUpdates);
  batch.set(doc(db, 'shipment_events', eventId), {
    ...nextEvent,
    createdAt: serverTimestamp(),
  });

  if (params.publishPublicTracking !== false) {
    const mergedShipment: Shipment = {
      ...shipment,
      status: params.nextStatus,
      latestLocation: cleanLocation,
      deliveredAt: params.nextStatus === 'delivered' ? nowIso : shipment.deliveredAt,
      estimatedDeliveryDate:
        params.estimatedDeliveryDate?.trim() || shipment.estimatedDeliveryDate,
      ...(hasGps
        ? {
            currentLat: Number((params.latitude as number).toFixed(6)),
            currentLng: Number((params.longitude as number).toFixed(6)),
            gpsConsentGranted: true,
            lastGpsUpdateAt: nowIso,
          }
        : {}),
      ...(params.nextStatus === 'delivered' ? { liveGpsEnabled: false } : {}),
    };
    const publicRec = sanitizePublicShipmentRecord({
      shipment: mergedShipment,
      events: [...shipmentEvents, nextEvent],
    });
    batch.set(doc(db, 'public_shipments', trackingCodeUpper), buildPublicBatchPayload(publicRec));
  }

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: shipment.businessId,
    ownerId: shipment.ownerId,
    actorUid: params.actorUid,
    action: 'SHIPMENT_STATUS_UPDATED',
    entityType: 'shipment_event',
    entityId: shipment.id,
    details: clampStr(
      `${trackingCodeUpper} -> ${params.nextStatus} (${cleanLocation}) via ${params.source || 'manual'}`,
      500,
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${shipment.id}`);
  }

  void emitShipmentMilestoneNotification({
    ownerId: shipment.ownerId,
    businessId: shipment.businessId,
    trackingCode: trackingCodeUpper,
    status: params.nextStatus,
    location: cleanLocation,
    origin: shipment.origin,
    destination: shipment.destination,
    ctx: params.notifyCtx,
  });
}

export async function recordConsentedGpsPingAtomic(params: {
  shipment: Shipment;
  existingEvents: ShipmentEvent[];
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  locationNote?: string;
  actorUid: string;
  actorName: string;
  gpsConsentGranted: boolean;
  publishPublicTracking?: boolean;
}): Promise<void> {
  if (!params.gpsConsentGranted) {
    throw new Error('Explicit driver/operator GPS location consent is required before recording live coordinates.');
  }
  if (!isValidLatLng(params.latitude, params.longitude)) {
    throw new Error('Valid latitude (-90..90) and longitude (-180..180) are required.');
  }
  if (normalizeShipmentStatus(params.shipment.status) === 'delivered') {
    throw new Error('Delivered shipments cannot accept live GPS updates.');
  }

  const nowIso = new Date().toISOString();
  const lat = Number(params.latitude.toFixed(6));
  const lng = Number(params.longitude.toFixed(6));
  const trackingCodeUpper = params.shipment.trackingCode.trim().toUpperCase();
  const cleanNote = clampStr(
    params.locationNote || `Live GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
    140,
  );
  const trackingLogId = generateEntityId('gps');
  const batch = writeBatch(db);

  batch.update(doc(db, 'shipments', params.shipment.id), {
    currentLat: lat,
    currentLng: lng,
    latestLocation: cleanNote,
    liveGpsEnabled: true,
    gpsConsentGranted: true,
    lastGpsUpdateAt: nowIso,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'delivery_tracking_logs', trackingLogId), {
    id: trackingLogId,
    businessId: params.shipment.businessId,
    ownerId: params.shipment.ownerId,
    shipmentId: params.shipment.id,
    trackingCode: trackingCodeUpper,
    vehiclePlate: clampStr(params.shipment.vehicleReg, 40) || undefined,
    driverName: clampStr(params.shipment.driverName || params.actorName || 'Assigned Driver', 120),
    eventType: 'checkpoint',
    consentGranted: true,
    consentTimestamp: nowIso,
    latitude: lat,
    longitude: lng,
    ...(typeof params.accuracyMeters === 'number' && Number.isFinite(params.accuracyMeters)
      ? { accuracyMeters: Math.max(0, Math.min(100000, Math.round(params.accuracyMeters))) }
      : {}),
    locationNote: cleanNote,
    actorUid: params.actorUid,
    actorName: clampStr(params.actorName || 'NEXORA Staff', 120),
    createdAt: serverTimestamp(),
  });

  if (params.publishPublicTracking !== false) {
    const merged: Shipment = {
      ...params.shipment,
      currentLat: lat,
      currentLng: lng,
      latestLocation: cleanNote,
      liveGpsEnabled: true,
      gpsConsentGranted: true,
      lastGpsUpdateAt: nowIso,
    };
    const shipmentEvents = params.existingEvents.filter((e) => e.shipmentId === params.shipment.id);
    const publicRec = sanitizePublicShipmentRecord({
      shipment: merged,
      events: shipmentEvents,
    });
    batch.set(doc(db, 'public_shipments', trackingCodeUpper), buildPublicBatchPayload(publicRec));
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${params.shipment.id}`);
  }
}

export async function toggleLiveGpsTracking(params: {
  shipment: Shipment;
  existingEvents: ShipmentEvent[];
  liveGpsEnabled: boolean;
  gpsConsentGranted: boolean;
  actorUid: string;
}): Promise<void> {
  if (params.liveGpsEnabled && !params.gpsConsentGranted) {
    throw new Error('Explicit GPS consent must be confirmed before enabling live GPS tracking.');
  }
  if (normalizeShipmentStatus(params.shipment.status) === 'delivered') {
    throw new Error('Cannot alter GPS settings on a delivered shipment.');
  }

  const batch = writeBatch(db);
  const trackingCodeUpper = params.shipment.trackingCode.trim().toUpperCase();
  const logId = generateEntityId('log');

  batch.update(doc(db, 'shipments', params.shipment.id), {
    liveGpsEnabled: params.liveGpsEnabled,
    gpsConsentGranted: params.gpsConsentGranted,
    updatedAt: serverTimestamp(),
  });

  const publicSnap = await getDoc(doc(db, 'public_shipments', trackingCodeUpper));
  if (publicSnap.exists()) {
    const merged: Shipment = {
      ...params.shipment,
      liveGpsEnabled: params.liveGpsEnabled,
      gpsConsentGranted: params.gpsConsentGranted,
    };
    const shipmentEvents = params.existingEvents.filter((e) => e.shipmentId === params.shipment.id);
    const publicRec = sanitizePublicShipmentRecord({
      shipment: merged,
      events: shipmentEvents,
    });
    batch.set(doc(db, 'public_shipments', trackingCodeUpper), buildPublicBatchPayload(publicRec));
  }

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.shipment.businessId,
    ownerId: params.shipment.ownerId,
    actorUid: params.actorUid,
    action: params.liveGpsEnabled ? 'SHIPMENT_GPS_ENABLED' : 'SHIPMENT_GPS_PAUSED',
    entityType: 'shipment',
    entityId: params.shipment.id,
    details: clampStr(
      `Live GPS ${params.liveGpsEnabled ? 'enabled (consented)' : 'paused'} for ${trackingCodeUpper}`,
      500,
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${params.shipment.id}`);
  }
}

export async function completeProofOfDeliveryAtomic(params: {
  shipment: Shipment;
  existingEvents: ShipmentEvent[];
  linkedAssignments: DeliveryAssignment[];
  confirmedByName: string;
  location: string;
  notes?: string;
  signatureDataUrl?: string;
  photoDataUrl?: string;
  photoConsentGranted?: boolean;
  actorUid: string;
  actorName: string;
  notifyCtx?: ShipmentNotifyContext;
}): Promise<void> {
  if (normalizeShipmentStatus(params.shipment.status) === 'delivered') {
    throw new Error('This shipment already has completed delivery confirmation.');
  }
  const cleanRecipient = clampStr(params.confirmedByName, 120);
  if (!cleanRecipient) {
    throw new Error('Recipient confirmation name is required.');
  }
  if (params.photoDataUrl && !params.photoConsentGranted) {
    throw new Error('Photo capture requires explicit recipient/delivery photo consent.');
  }
  if (params.signatureDataUrl && params.signatureDataUrl.length > 145000) {
    throw new Error('Signature image exceeds maximum size limit. Please re-sign.');
  }
  if (params.photoDataUrl && params.photoDataUrl.length > 195000) {
    throw new Error('Proof photo exceeds maximum compressed size (195KB).');
  }

  const nowIso = new Date().toISOString();
  const cleanLocation = clampStr(params.location || params.shipment.destination, 140);
  const trackingCodeUpper = params.shipment.trackingCode.trim().toUpperCase();
  const eventId = generateEntityId('ev');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);

  const pod: ShipmentProofOfDelivery = {
    recipientConfirmed: true,
    confirmedByName: cleanRecipient,
    deliveredAt: nowIso,
    authorizedUserUid: params.actorUid,
    authorizedUserName: clampStr(params.actorName || 'NEXORA Staff', 120),
    ...(clampStr(params.notes, 500) ? { notes: clampStr(params.notes, 500) } : {}),
    ...(params.signatureDataUrl ? { signatureDataUrl: params.signatureDataUrl } : {}),
    ...(params.photoDataUrl && params.photoConsentGranted
      ? { photoConsentGranted: true, photoDataUrl: params.photoDataUrl }
      : {}),
  };

  batch.update(doc(db, 'shipments', params.shipment.id), {
    status: 'delivered',
    latestLocation: cleanLocation,
    deliveredAt: nowIso,
    liveGpsEnabled: false,
    proofOfDelivery: pod,
    updatedAt: serverTimestamp(),
  });

  const podEvent: ShipmentEvent = {
    id: eventId,
    businessId: params.shipment.businessId,
    ownerId: params.shipment.ownerId,
    shipmentId: params.shipment.id,
    trackingCode: trackingCodeUpper,
    status: 'delivered',
    location: cleanLocation,
    description: clampStr(
      `Delivered — Proof of Delivery confirmed by ${cleanRecipient}${pod.notes ? ` (${pod.notes})` : ''}`,
      400,
    ),
    source: 'pod',
    actorUid: params.actorUid,
    actorName: clampStr(params.actorName || 'NEXORA Staff', 120),
    timestampIso: nowIso,
  };

  batch.set(doc(db, 'shipment_events', eventId), {
    ...podEvent,
    createdAt: serverTimestamp(),
  });

  for (const assign of params.linkedAssignments) {
    if (assign.shipmentId === params.shipment.id) {
      batch.update(doc(db, 'delivery_assignments', assign.id), {
        status: 'delivered' as DeliveryAssignmentStatus,
        podCompleted: true,
        lastAttemptNotes: clampStr(params.notes || `POD confirmed by ${cleanRecipient}`, 500),
        updatedAt: serverTimestamp(),
      });
    }
  }

  const shipmentEvents = params.existingEvents.filter((e) => e.shipmentId === params.shipment.id);
  const publicRec = sanitizePublicShipmentRecord({
    shipment: {
      ...params.shipment,
      status: 'delivered',
      latestLocation: cleanLocation,
      deliveredAt: nowIso,
      liveGpsEnabled: false,
      proofOfDelivery: pod,
    },
    events: [...shipmentEvents, podEvent],
  });
  batch.set(doc(db, 'public_shipments', trackingCodeUpper), buildPublicBatchPayload(publicRec));

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.shipment.businessId,
    ownerId: params.shipment.ownerId,
    actorUid: params.actorUid,
    action: 'SHIPMENT_POD_DELIVERED',
    entityType: 'shipment_event',
    entityId: params.shipment.id,
    details: clampStr(`POD completed for ${trackingCodeUpper} (${cleanLocation})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${params.shipment.id}`);
  }

  void emitShipmentMilestoneNotification({
    ownerId: params.shipment.ownerId,
    businessId: params.shipment.businessId,
    trackingCode: trackingCodeUpper,
    status: 'delivered',
    location: cleanLocation,
    origin: params.shipment.origin,
    destination: params.shipment.destination,
    ctx: params.notifyCtx,
  });
}

export async function syncShipmentPublicRecord(
  shipment: Shipment,
  events: ShipmentEvent[],
): Promise<void> {
  const trackingCodeUpper = shipment.trackingCode.trim().toUpperCase();
  const shipmentEvents = events.filter((e) => e.shipmentId === shipment.id);
  const publicRec = sanitizePublicShipmentRecord({
    shipment,
    events: shipmentEvents,
  });
  try {
    await setDoc(doc(db, 'public_shipments', trackingCodeUpper), buildPublicBatchPayload(publicRec));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `public_shipments/${trackingCodeUpper}`);
  }
}

export async function deleteTrackedShipmentAtomic(
  shipment: Shipment,
  actorUid: string,
): Promise<void> {
  const logId = generateEntityId('log');
  const trackingCodeUpper = shipment.trackingCode.trim().toUpperCase();
  const publicRef = doc(db, 'public_shipments', trackingCodeUpper);
  const publicSnap = await getDoc(publicRef);

  const batch = writeBatch(db);
  batch.delete(doc(db, 'shipments', shipment.id));
  if (publicSnap.exists()) {
    batch.delete(publicRef);
  }
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: shipment.businessId,
    ownerId: shipment.ownerId,
    actorUid,
    action: 'SHIPMENT_DELETED',
    entityType: 'shipment',
    entityId: shipment.id,
    details: clampStr(`Deleted shipment ${trackingCodeUpper}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `shipments/${shipment.id}`);
  }
}

// ---------------------------------------------------------------------------
// Delivery Assignments
// ---------------------------------------------------------------------------

export async function saveDeliveryAssignment(params: {
  existing?: DeliveryAssignment;
  businessId: string;
  ownerId: string;
  actorUid: string;
  shipment: Shipment;
  driverId?: string;
  driverName: string;
  vehicleId?: string;
  vehicleReg?: string;
  scheduledWindowStart: string;
  scheduledWindowEnd?: string;
  status: DeliveryAssignmentStatus;
  lastAttemptNotes?: string;
  incrementAttempt?: boolean;
}): Promise<string> {
  const id = params.existing?.id || generateEntityId('dlv');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  const attemptCount = params.existing
    ? Math.min(100, params.existing.attemptCount + (params.incrementAttempt ? 1 : 0))
    : params.status === 'attempted' || params.status === 'failed'
      ? 1
      : 0;

  if (params.existing) {
    const updatePayload: Record<string, unknown> = {
      driverName: clampStr(params.driverName, 120),
      scheduledWindowStart: params.scheduledWindowStart,
      attemptCount,
      status: params.status,
      podCompleted: params.status === 'delivered' ? true : params.existing.podCompleted,
      updatedAt: serverTimestamp(),
    };
    if (clampStr(params.driverId, 128)) updatePayload.driverId = clampStr(params.driverId, 128);
    if (clampStr(params.vehicleId, 128)) updatePayload.vehicleId = clampStr(params.vehicleId, 128);
    if (clampStr(params.vehicleReg, 40)) updatePayload.vehicleReg = clampStr(params.vehicleReg, 40);
    if (clampStr(params.scheduledWindowEnd, 32)) {
      updatePayload.scheduledWindowEnd = clampStr(params.scheduledWindowEnd, 32);
    }
    if (clampStr(params.lastAttemptNotes, 500)) {
      updatePayload.lastAttemptNotes = clampStr(params.lastAttemptNotes, 500);
    }
    batch.update(doc(db, 'delivery_assignments', id), updatePayload);
  } else {
    const createPayload: Record<string, unknown> = {
      id,
      businessId: params.businessId,
      ownerId: params.ownerId,
      shipmentId: params.shipment.id,
      trackingCode: params.shipment.trackingCode.trim().toUpperCase(),
      driverName: clampStr(params.driverName, 120),
      scheduledWindowStart: params.scheduledWindowStart,
      attemptCount,
      status: params.status,
      podCompleted: params.status === 'delivered',
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (clampStr(params.driverId, 128)) createPayload.driverId = clampStr(params.driverId, 128);
    if (clampStr(params.vehicleId, 128)) createPayload.vehicleId = clampStr(params.vehicleId, 128);
    if (clampStr(params.vehicleReg, 40)) createPayload.vehicleReg = clampStr(params.vehicleReg, 40);
    if (clampStr(params.scheduledWindowEnd, 32)) {
      createPayload.scheduledWindowEnd = clampStr(params.scheduledWindowEnd, 32);
    }
    if (clampStr(params.lastAttemptNotes, 500)) {
      createPayload.lastAttemptNotes = clampStr(params.lastAttemptNotes, 500);
    }
    batch.set(doc(db, 'delivery_assignments', id), createPayload);
  }

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: params.existing ? 'DELIVERY_ASSIGNMENT_UPDATED' : 'DELIVERY_ASSIGNMENT_CREATED',
    entityType: 'delivery_assignment',
    entityId: id,
    details: clampStr(
      `${params.shipment.trackingCode}: assigned ${params.driverName} (${params.status})`,
      500,
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `delivery_assignments/${id}`);
  }
}

// ---------------------------------------------------------------------------
// Global Carrier Integrations & Tracking Settings
// ---------------------------------------------------------------------------

export async function saveCarrierIntegration(params: {
  existing?: CarrierIntegration;
  businessId: string;
  ownerId: string;
  actorUid: string;
  carrierCode: string;
  carrierName: string;
  mode: CarrierMode;
  supportedRegions: string;
  trackingUrlTemplate?: string;
  apiEndpoint?: string;
  status: 'active' | 'inactive';
  notes?: string;
}): Promise<string> {
  const id = params.existing?.id || generateEntityId('car');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  const cleanCode = clampStr(params.carrierCode.toUpperCase().replace(/[^A-Z0-9_-]/g, ''), 32);

  if (params.existing) {
    const updatePayload: Record<string, unknown> = {
      carrierName: clampStr(params.carrierName, 120),
      mode: params.mode,
      supportedRegions: clampStr(params.supportedRegions, 200),
      status: params.status,
      updatedAt: serverTimestamp(),
    };
    if (clampStr(params.trackingUrlTemplate, 300)) {
      updatePayload.trackingUrlTemplate = clampStr(params.trackingUrlTemplate, 300);
    }
    if (clampStr(params.apiEndpoint, 300)) {
      updatePayload.apiEndpoint = clampStr(params.apiEndpoint, 300);
    }
    if (clampStr(params.notes, 500)) {
      updatePayload.notes = clampStr(params.notes, 500);
    }
    batch.update(doc(db, 'carrier_integrations', id), updatePayload);
  } else {
    const createPayload: Record<string, unknown> = {
      id,
      businessId: params.businessId,
      ownerId: params.ownerId,
      carrierCode: cleanCode || 'CARRIER',
      carrierName: clampStr(params.carrierName, 120),
      mode: params.mode,
      supportedRegions: clampStr(params.supportedRegions, 200),
      status: params.status,
      createdBy: params.actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (clampStr(params.trackingUrlTemplate, 300)) {
      createPayload.trackingUrlTemplate = clampStr(params.trackingUrlTemplate, 300);
    }
    if (clampStr(params.apiEndpoint, 300)) {
      createPayload.apiEndpoint = clampStr(params.apiEndpoint, 300);
    }
    if (clampStr(params.notes, 500)) {
      createPayload.notes = clampStr(params.notes, 500);
    }
    batch.set(doc(db, 'carrier_integrations', id), createPayload);
  }

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: params.existing ? 'CARRIER_UPDATED' : 'CARRIER_ADDED',
    entityType: 'carrier_integration',
    entityId: id,
    details: clampStr(`Carrier ${params.carrierName} (${params.mode})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `carrier_integrations/${id}`);
  }
}

export async function deleteCarrierIntegration(
  carrier: CarrierIntegration,
  actorUid: string,
): Promise<void> {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'carrier_integrations', carrier.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: carrier.businessId,
    ownerId: carrier.ownerId,
    actorUid,
    action: 'CARRIER_DELETED',
    entityType: 'carrier_integration',
    entityId: carrier.id,
    details: clampStr(`Removed carrier ${carrier.carrierName}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `carrier_integrations/${carrier.id}`);
  }
}

export async function saveTrackingSettings(params: {
  existing: TrackingSettings | null;
  businessId: string;
  ownerId: string;
  actorUid: string;
  selectedPlan: TrackingPlanTier;
  defaultGpsIntervalSec: 30 | 60 | 180;
  gpsStaleThresholdSec: number;
  notifyOnMilestones: boolean;
  autoPublishPublicTracking: boolean;
  defaultOriginHub?: string;
}): Promise<void> {
  const ref = doc(db, 'tracking_settings', params.businessId);
  const logId = generateEntityId('log');
  const safeStale = Math.max(60, Math.min(3600, Math.round(params.gpsStaleThresholdSec)));
  const batch = writeBatch(db);

  if (params.existing) {
    const updatePayload: Record<string, unknown> = {
      selectedPlan: params.selectedPlan,
      defaultGpsIntervalSec: params.defaultGpsIntervalSec,
      gpsStaleThresholdSec: safeStale,
      notifyOnMilestones: params.notifyOnMilestones,
      autoPublishPublicTracking: params.autoPublishPublicTracking,
      updatedAt: serverTimestamp(),
    };
    if (clampStr(params.defaultOriginHub, 120)) {
      updatePayload.defaultOriginHub = clampStr(params.defaultOriginHub, 120);
    }
    batch.update(ref, updatePayload);
  } else {
    const createPayload: Record<string, unknown> = {
      id: params.businessId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      selectedPlan: params.selectedPlan,
      defaultGpsIntervalSec: params.defaultGpsIntervalSec,
      gpsStaleThresholdSec: safeStale,
      notifyOnMilestones: params.notifyOnMilestones,
      autoPublishPublicTracking: params.autoPublishPublicTracking,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (clampStr(params.defaultOriginHub, 120)) {
      createPayload.defaultOriginHub = clampStr(params.defaultOriginHub, 120);
    }
    batch.set(ref, createPayload);
  }

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'TRACKING_SETTINGS_UPDATED',
    entityType: 'tracking_settings',
    entityId: params.businessId,
    details: clampStr(
      `Plan ${params.selectedPlan}, GPS ${params.defaultGpsIntervalSec}s, public tracking ${params.autoPublishPublicTracking}`,
      500,
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `tracking_settings/${params.businessId}`);
  }
}

export async function saveTrackingPlanConfigAdmin(
  plan: TrackingPlanConfig,
  adminUid: string,
): Promise<void> {
  const payload: Record<string, unknown> = {
    id: plan.tier,
    tier: plan.tier,
    name: clampStr(plan.name, 80),
    monthlyUsd: Math.max(0, Math.min(100000, roundCurrency(plan.monthlyUsd))),
    maxMonthlyShipments: Math.max(1, Math.min(10000000, Math.round(plan.maxMonthlyShipments))),
    liveGpsAllowed: Boolean(plan.liveGpsAllowed),
    carrierIntegrationAllowed: Boolean(plan.carrierIntegrationAllowed),
    qrScannerAllowed: Boolean(plan.qrScannerAllowed),
    podAllowed: Boolean(plan.podAllowed),
    paymentCollectionEnabled: Boolean(plan.paymentCollectionEnabled),
    description: clampStr(plan.description, 400),
    updatedBy: adminUid,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'tracking_plan_configs', plan.tier), payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `tracking_plan_configs/${plan.tier}`);
  }
}

export async function fetchAllTrackingPlanConfigs(): Promise<TrackingPlanConfig[]> {
  try {
    const snap = await getDocs(collection(db, 'tracking_plan_configs'));
    if (snap.empty) return DEFAULT_TRACKING_PLANS;
    const map = new Map<TrackingPlanTier, TrackingPlanConfig>();
    for (const d of DEFAULT_TRACKING_PLANS) map.set(d.tier, d);
    for (const docSnap of snap.docs) {
      const cfg = docSnap.data() as TrackingPlanConfig;
      if (cfg && cfg.tier) map.set(cfg.tier, cfg);
    }
    return DEFAULT_TRACKING_PLANS.map((d) => map.get(d.tier) || d);
  } catch {
    return DEFAULT_TRACKING_PLANS;
  }
}
