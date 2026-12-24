import {
  collection,
  deleteField,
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
  computeSha256Hex,
  DEFAULT_TRACKING_PLANS,
  deriveVehicleOperationalStatus,
  extractTrackingCodeFromInput,
  getStatusMeta,
  isTerminalShipmentStatus,
  isValidTrackingCodeFormat,
  normalizeShipmentStatus,
  NX_MILESTONE_NOTIFICATION_STATUSES,
  sanitizePublicShipmentRecord,
} from '../../shared/nexoraTrackEngine';
import {
  createShipmentOfflineFirst,
  transitionShipmentStatusOfflineFirst,
} from './offlineSyncService';
import { mapShipmentStatusToWhatsAppMilestone } from '../../shared/whatsappEngine';
import { notifyShipmentMilestoneWhatsAppApi } from './whatsappService';
import {
  notifyDriverConsentRequestApi,
  notifyOwnerConsentDecisionApi,
} from './gpsGatewayService';
import {
  canCollectDriverGps,
  computeGpsRetentionExpiryIso,
} from '../../shared/driverGpsConsent';
import type {
  CarrierIntegration,
  CarrierMode,
  DeliveryAssignment,
  DeliveryAssignmentStatus,
  DriverGpsConsentStatus,
  FcmDeviceToken,
  NotificationPreferences,
  NxShipmentStatus,
  PublicShipmentRecord,
  Shipment,
  ShipmentDimensions,
  ShipmentEvent,
  ShipmentPrivacyMode,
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

function cleanEmail(val: string | undefined | null): string {
  return clampStr(val, 254).toLowerCase();
}

function getDriverScopeFields(shipment: {
  assignedDriverUid?: string;
  assignedDriverEmail?: string;
}): Record<string, string> {
  const fields: Record<string, string> = {};
  const uid = clampStr(shipment.assignedDriverUid, 128);
  const email = cleanEmail(shipment.assignedDriverEmail);
  if (uid) fields.assignedDriverUid = uid;
  if (email) fields.assignedDriverEmail = email;
  return fields;
}

function isActorAssignedDriver(
  shipment: Shipment,
  actorUid: string,
  actorEmail?: string | null,
): boolean {
  if (shipment.ownerId === actorUid) return true;
  if (shipment.assignedDriverUid && shipment.assignedDriverUid === actorUid) return true;
  const cleanActorEmail = cleanEmail(actorEmail);
  const cleanAssigned = cleanEmail(shipment.assignedDriverEmail);
  if (cleanActorEmail && cleanAssigned && cleanActorEmail === cleanAssigned) return true;
  return false;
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
  if (typeof sanitized.customerConfirmed === 'boolean') {
    payload.customerConfirmed = sanitized.customerConfirmed;
  }
  if (sanitized.customerConfirmedAt) {
    payload.customerConfirmedAt = sanitized.customerConfirmedAt;
  }
  return payload;
}

// ---------------------------------------------------------------------------
// Real-time Subscriptions
// ---------------------------------------------------------------------------

export function subscribeShipmentEvents(
  _ownerId: string,
  businessId: string,
  onData: (events: ShipmentEvent[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'shipment_events'),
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
  _ownerId: string,
  businessId: string,
  onData: (items: DeliveryAssignment[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'delivery_assignments'),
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
  _ownerId: string,
  businessId: string,
  onData: (items: CarrierIntegration[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'carrier_integrations'),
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
  _ownerId: string,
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
      if (data.businessId && data.businessId !== businessId) {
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
  if (!code || !isValidTrackingCodeFormat(code)) return null;
  const snap = await getDoc(doc(db, 'public_shipments', code));
  if (!snap.exists()) return null;
  return snap.data() as PublicShipmentRecord;
}

// ---------------------------------------------------------------------------
// Notification Emitter (Firestore BusinessNotification + optional FCM Push)
// ---------------------------------------------------------------------------

export interface ShipmentNotifyContext {
  language?: SupportedLanguage;
  businessName?: string;
  notificationPreferences?: NotificationPreferences | null;
  fcmTokens?: FcmDeviceToken[];
  notifyOnMilestones?: boolean;
}

export async function emitShipmentMilestoneNotification(params: {
  ownerId: string;
  businessId: string;
  shipmentId?: string;
  trackingCode: string;
  status: NxShipmentStatus;
  location: string;
  origin: string;
  destination: string;
  customTitle?: string;
  customMessage?: string;
  forceMilestone?: boolean;
  ctx?: ShipmentNotifyContext;
}): Promise<void> {
  if (!params.forceMilestone && !NX_MILESTONE_NOTIFICATION_STATUSES.has(params.status)) return;
  if (params.ctx?.notifyOnMilestones === false) return;

  const lang = params.ctx?.language === 'sw' ? 'sw' : params.ctx?.language === 'fr' ? 'fr' : 'en';
  const meta = getStatusMeta(params.status);
  const label = lang === 'sw' ? meta.swLabel : lang === 'fr' ? (meta.frLabel || meta.enLabel) : meta.enLabel;
  const nowIso = new Date().toISOString();
  const reportDate = nowIso.slice(0, 10);
  const notifId = generateEntityId('ntf');
  const reportId = `trk_${params.trackingCode}_${params.status}`.slice(0, 120);

  const title =
    params.customTitle ||
    `NEXORA TRACK: ${params.trackingCode} — ${label}`;
  const message = clampStr(
    params.customMessage ||
      (lang === 'sw'
        ? `Mzigo (${params.origin} → ${params.destination}) upo katika hatua ya "${label}" (${params.location}).`
        : lang === 'fr'
          ? `Expédition (${params.origin} → ${params.destination}) mise à jour : "${label}" à ${params.location}.`
          : `Shipment (${params.origin} → ${params.destination}) updated to "${label}" at ${params.location}.`),
    590,
  );
  const severity: 'info' | 'warning' | 'critical' =
    params.status === 'delayed' ||
    params.status === 'delivery_attempt_failed' ||
    params.status === 'cancelled'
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
    const payload: Record<string, unknown> = {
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
    };
    if (clampStr(params.shipmentId, 128)) {
      payload.shipmentId = clampStr(params.shipmentId, 128);
    }
    await setDoc(doc(db, 'business_notifications', notifId), payload);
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
  shipmentName?: string;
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
  assignedDriverUid?: string;
  assignedDriverEmail?: string;
  carrierId?: string;
  carrierName?: string;
  externalTrackingNumber?: string;
  deliveryFee: number;
  currency?: SupportedCurrency;
  scheduledDate: string;
  estimatedDeliveryDate?: string;
  branchId?: string;
  tripId?: string;
  recipientConfirmPin?: string;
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
  whatsappConsentGranted?: boolean;
  pickupLocation?: {
    countryCode: string;
    countryName: string;
    region: string;
    district?: string;
    city?: string;
    ward?: string;
    street?: string;
    isManualEntry?: boolean;
    lat?: number;
    lng?: number;
  };
  destinationLocation?: {
    countryCode: string;
    countryName: string;
    region: string;
    district?: string;
    city?: string;
    ward?: string;
    street?: string;
    isManualEntry?: boolean;
    lat?: number;
    lng?: number;
  };
  pickupContactName?: string;
  pickupContactPhone?: string;
  deliveryType?: 'same_city' | 'same_region' | 'inter_district' | 'inter_regional' | 'cross_border' | 'international';
  packageCount?: number;
  deliveryInstructions?: string;
  photoUrl?: string;
  requiresHub?: boolean;
  suggestedHubId?: string;
  hubOptional?: boolean;
  notifyCtx?: ShipmentNotifyContext;
}

export async function requestServerTrackingCode(businessId: string): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    const authErr = new Error('Authentication required to generate a shipment tracking code.');
    (authErr as Error & { status?: number }).status = 401;
    throw authErr;
  }

  const idToken = await currentUser.getIdToken();
  const res = await fetch('/api/logistics/tracking-code', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ businessId }),
  });

  if (!res.ok) {
    let errMsg = 'Unable to generate unique tracking code on server.';
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) errMsg = payload.error;
    } catch {
      // ignore non-JSON error body
    }
    const apiErr = new Error(errMsg);
    (apiErr as Error & { status?: number }).status = res.status;
    throw apiErr;
  }

  const data = (await res.json()) as { trackingCode?: string };
  const cleanCode = (data.trackingCode || '').trim().toUpperCase();
  if (!cleanCode || !isValidTrackingCodeFormat(cleanCode)) {
    throw new Error('Server returned an invalid tracking code format.');
  }
  return cleanCode;
}

export async function createTrackedShipmentAtomic(
  params: CreateTrackedShipmentParams,
): Promise<{ shipmentId: string; trackingCode: string }> {
  let result: { shipmentId: string; trackingCode: string; mode: 'synced' | 'queued_offline' };
  try {
    result = await createShipmentOfflineFirst({
      ...params,
      resolveTrackingCodeFn: () => requestServerTrackingCode(params.businessId),
      liveCommitFn: async ({ shipmentId, trackingCode }) => {
        const collisionSnap = await getDoc(doc(db, 'public_shipments', trackingCode));
        if (collisionSnap.exists()) {
          throw new Error('Tracking code collision detected. Please retry shipment creation.');
        }
        const eventId = generateEntityId('ev');
        const logId = generateEntityId('log');
        const nowIso = new Date().toISOString();
        const cleanPin = clampStr(params.recipientConfirmPin, 32);
        const recipientConfirmCodeHash = cleanPin
          ? await computeSha256Hex(`${trackingCode}:${cleanPin}`)
          : '';
        const batch = writeBatch(db);

        const hasAssignedExternalDriver = Boolean(
          (params.assignedDriverUid && params.assignedDriverUid !== params.actorUid) ||
            params.assignedDriverEmail ||
            (params.driverName && params.assignedDriverUid !== params.actorUid),
        );
        const gpsConsentGranted = hasAssignedExternalDriver
          ? false
          : Boolean(params.gpsConsentGranted);
        const liveGpsEnabled = Boolean(params.liveGpsEnabled && gpsConsentGranted);
        const hasCurrentCoords = isValidLatLng(params.currentLat, params.currentLng);
        const driverScope = getDriverScopeFields({
          assignedDriverUid: params.assignedDriverUid,
          assignedDriverEmail: params.assignedDriverEmail,
        });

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
          createdAtIso: nowIso,
          gpsConsentGranted,
          liveGpsEnabled,
          ...(hasAssignedExternalDriver
            ? {
                driverConsentStatus: 'pending' as DriverGpsConsentStatus,
                trackingSessionStatus: 'pending_consent',
              }
            : {}),
          shipmentType: params.shipmentType || 'business',
          gpsPrivacyMode: params.gpsPrivacyMode || 'authorized_only',
          ...driverScope,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        if (clampStr(params.shipmentName, 120)) {
          payload.shipmentName = clampStr(params.shipmentName, 120);
        }
        if (clampStr(params.recipientUid, 128)) payload.recipientUid = clampStr(params.recipientUid, 128);
        if (clampStr(params.recipientEmail, 254)) payload.recipientEmail = clampStr(params.recipientEmail, 254).toLowerCase();
        if (clampStr(params.senderDialCode, 12)) payload.senderDialCode = clampStr(params.senderDialCode, 12);
        if (clampStr(params.recipientDialCode, 12)) payload.recipientDialCode = clampStr(params.recipientDialCode, 12);
        if (params.gpsSourceType) payload.gpsSourceType = params.gpsSourceType;
        if (clampStr(params.branchId, 128)) payload.branchId = clampStr(params.branchId, 128);
        if (clampStr(params.tripId, 128)) payload.tripId = clampStr(params.tripId, 128);
        if (params.whatsappConsentGranted) {
          payload.whatsappConsentGranted = true;
          payload.whatsappConsentUpdatedAtIso = nowIso;
        }
        if (recipientConfirmCodeHash) {
          payload.recipientConfirmCodeHash = recipientConfirmCodeHash;
        }
        // Optional East Africa structured logistics fields (preserve clean non-empty keys only)
        if (params.pickupLocation?.countryCode && params.pickupLocation?.region) {
          const pl: Record<string, unknown> = {
            countryCode: params.pickupLocation.countryCode.trim().toUpperCase().slice(0, 2),
            countryName: (params.pickupLocation.countryName || params.pickupLocation.countryCode).trim().slice(0, 80),
            region: params.pickupLocation.region.trim().slice(0, 100),
          };
          if (clampStr(params.pickupLocation.district, 100)) pl.district = clampStr(params.pickupLocation.district, 100);
          if (clampStr(params.pickupLocation.city, 100)) pl.city = clampStr(params.pickupLocation.city, 100);
          if (clampStr(params.pickupLocation.ward, 100)) pl.ward = clampStr(params.pickupLocation.ward, 100);
          if (clampStr(params.pickupLocation.street, 200)) pl.street = clampStr(params.pickupLocation.street, 200);
          if (typeof params.pickupLocation.isManualEntry === 'boolean') pl.isManualEntry = params.pickupLocation.isManualEntry;
          if (isValidLatLng(params.pickupLocation.lat, params.pickupLocation.lng)) {
            pl.lat = Number((params.pickupLocation.lat as number).toFixed(6));
            pl.lng = Number((params.pickupLocation.lng as number).toFixed(6));
          }
          payload.pickupLocation = pl;
        }
        if (params.destinationLocation?.countryCode && params.destinationLocation?.region) {
          const dl: Record<string, unknown> = {
            countryCode: params.destinationLocation.countryCode.trim().toUpperCase().slice(0, 2),
            countryName: (params.destinationLocation.countryName || params.destinationLocation.countryCode).trim().slice(0, 80),
            region: params.destinationLocation.region.trim().slice(0, 100),
          };
          if (clampStr(params.destinationLocation.district, 100)) dl.district = clampStr(params.destinationLocation.district, 100);
          if (clampStr(params.destinationLocation.city, 100)) dl.city = clampStr(params.destinationLocation.city, 100);
          if (clampStr(params.destinationLocation.ward, 100)) dl.ward = clampStr(params.destinationLocation.ward, 100);
          if (clampStr(params.destinationLocation.street, 200)) dl.street = clampStr(params.destinationLocation.street, 200);
          if (typeof params.destinationLocation.isManualEntry === 'boolean') dl.isManualEntry = params.destinationLocation.isManualEntry;
          if (isValidLatLng(params.destinationLocation.lat, params.destinationLocation.lng)) {
            dl.lat = Number((params.destinationLocation.lat as number).toFixed(6));
            dl.lng = Number((params.destinationLocation.lng as number).toFixed(6));
          }
          payload.destinationLocation = dl;
        }
        if (clampStr(params.pickupContactName, 120)) payload.pickupContactName = clampStr(params.pickupContactName, 120);
        if (clampStr(params.pickupContactPhone, 40)) payload.pickupContactPhone = clampStr(params.pickupContactPhone, 40);
        if (params.deliveryType) payload.deliveryType = params.deliveryType;
        if (typeof params.packageCount === 'number' && Number.isFinite(params.packageCount) && params.packageCount >= 1) {
          payload.packageCount = Math.min(100000, Math.round(params.packageCount));
        }
        if (clampStr(params.deliveryInstructions, 500)) payload.deliveryInstructions = clampStr(params.deliveryInstructions, 500);
        if (clampStr(params.photoUrl, 1500)) payload.photoUrl = clampStr(params.photoUrl, 1500);
        if (typeof params.requiresHub === 'boolean') payload.requiresHub = params.requiresHub;
        if (clampStr(params.suggestedHubId, 128)) payload.suggestedHubId = clampStr(params.suggestedHubId, 128);
        if (typeof params.hubOptional === 'boolean') payload.hubOptional = params.hubOptional;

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
          if (liveGpsEnabled) payload.lastGpsUpdateAt = nowIso;
        }

        const initialEvent: ShipmentEvent = {
          id: eventId,
          businessId: params.businessId,
          ownerId: params.ownerId,
          shipmentId,
          trackingCode,
          ...driverScope,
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

        await batch.commit();
      },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'shipments');
  }

  if (result.mode === 'synced') {
    void emitShipmentMilestoneNotification({
      ownerId: params.ownerId,
      businessId: params.businessId,
      shipmentId: result.shipmentId,
      trackingCode: result.trackingCode,
      status: 'shipment_created',
      location: clampStr(params.origin, 120),
      origin: params.origin,
      destination: params.destination,
      ctx: params.notifyCtx,
    });
    const assignedOtherDriver = Boolean(
      (params.assignedDriverUid && params.assignedDriverUid !== params.actorUid) ||
        params.assignedDriverEmail,
    );
    if (assignedOtherDriver) {
      void notifyDriverConsentRequestApi({
        businessId: params.businessId,
        shipmentId: result.shipmentId,
        trackingCode: result.trackingCode,
        ownerBusinessName: params.notifyCtx?.businessName,
        language: params.notifyCtx?.language,
      }).catch(() => undefined);
    }
  }

  return { shipmentId: result.shipmentId, trackingCode: result.trackingCode };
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

  const cleanLocation = clampStr(params.location || shipment.latestLocation || shipment.origin, 140);
  const trackingCodeUpper = shipment.trackingCode.trim().toUpperCase();

  let syncedMode: 'synced' | 'queued_offline' = 'synced';
  try {
    const res = await transitionShipmentStatusOfflineFirst({
      shipment,
      nextStatus: params.nextStatus,
      location: cleanLocation,
      description: params.description,
      source: params.source,
      actorUid: params.actorUid,
      actorName: params.actorName,
      latitude: params.latitude,
      longitude: params.longitude,
      consentGranted: params.consentGranted,
      estimatedDeliveryDate: params.estimatedDeliveryDate,
      publishPublicTracking: params.publishPublicTracking,
      liveCommitFn: async () => {
        const nowIso = new Date().toISOString();
        const meta = getStatusMeta(params.nextStatus);
        const cleanDesc = clampStr(
          params.description || `${meta.enLabel} at ${cleanLocation}`,
          400,
        );
        const eventId = generateEntityId('ev');
        const logId = generateEntityId('log');
        const driverScope = getDriverScopeFields(shipment);
        const batch = writeBatch(db);

        const shipmentUpdates: Record<string, unknown> = {
          status: params.nextStatus,
          latestLocation: cleanLocation,
          updatedAt: serverTimestamp(),
        };

        if (params.nextStatus === 'delivered') {
          shipmentUpdates.deliveredAt = nowIso;
          shipmentUpdates.liveGpsEnabled = false;
          shipmentUpdates.trackingSessionStatus = 'completed';
        } else if (params.nextStatus === 'cancelled') {
          shipmentUpdates.liveGpsEnabled = false;
          shipmentUpdates.trackingSessionStatus = 'cancelled';
        } else if (params.nextStatus === 'returned') {
          shipmentUpdates.liveGpsEnabled = false;
          shipmentUpdates.trackingSessionStatus = 'completed';
        }
        if (params.estimatedDeliveryDate && params.estimatedDeliveryDate.trim() && params.actorUid === shipment.ownerId) {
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
          ...driverScope,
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
          const isTerminalTarget = isTerminalShipmentStatus(params.nextStatus);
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
            ...(isTerminalTarget ? { liveGpsEnabled: false } : {}),
          };
          const publicRec = sanitizePublicShipmentRecord({
            shipment: mergedShipment,
            events: [...shipmentEvents, nextEvent],
          });
          batch.set(doc(db, 'public_shipments', trackingCodeUpper), buildPublicBatchPayload(publicRec));
        }

        if (params.actorUid === shipment.ownerId) {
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
        }
        await batch.commit();
      },
    });
    syncedMode = res.mode;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${shipment.id}`);
  }

  if (syncedMode === 'synced') {
    void emitShipmentMilestoneNotification({
      ownerId: shipment.ownerId,
      businessId: shipment.businessId,
      shipmentId: shipment.id,
      trackingCode: trackingCodeUpper,
      status: params.nextStatus,
      location: cleanLocation,
      origin: shipment.origin,
      destination: shipment.destination,
      ctx: params.notifyCtx,
    });

    const waMilestone = mapShipmentStatusToWhatsAppMilestone(params.nextStatus);
    if (
      waMilestone &&
      waMilestone !== 'shipment_created' &&
      shipment.whatsappConsentGranted &&
      shipment.recipientPhone
    ) {
      void notifyShipmentMilestoneWhatsAppApi({
        businessId: shipment.businessId,
        shipmentId: shipment.id,
        trackingCode: trackingCodeUpper,
        milestone: waMilestone,
        customerPhone: shipment.recipientPhone,
        dialCode: shipment.recipientDialCode,
        recipientName: shipment.recipientName,
        businessName: params.notifyCtx?.businessName,
        locationLabel: cleanLocation,
        routeLabel: `${shipment.origin} -> ${shipment.destination}`,
        consentGranted: true,
        language: params.notifyCtx?.language,
      }).catch(() => undefined);
    }
  }
}

export async function recordConsentedGpsPingAtomic(params: {
  pingId?: string;
  shipment: Shipment;
  existingEvents: ShipmentEvent[];
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  speedKmh?: number;
  capturedAtIso?: string;
  locationNote?: string;
  actorUid: string;
  actorName: string;
  gpsConsentGranted: boolean;
  publishPublicTracking?: boolean;
  vehicleId?: string;
  tripId?: string;
}): Promise<{ saved: boolean; skippedReason?: 'null_island' | 'stale_timestamp' }> {
  if (!params.gpsConsentGranted || !canCollectDriverGps(params.shipment).allowed) {
    throw new Error('Explicit driver/operator GPS location consent is required before recording live coordinates.');
  }
  if (!isValidLatLng(params.latitude, params.longitude)) {
    throw new Error('Valid latitude (-90..90) and longitude (-180..180) are required.');
  }
  if (isTerminalShipmentStatus(params.shipment.status)) {
    throw new Error('Delivered, cancelled, or returned shipments cannot accept live GPS updates.');
  }

  const pingIso =
    params.capturedAtIso && !Number.isNaN(Date.parse(params.capturedAtIso))
      ? params.capturedAtIso.slice(0, 40)
      : new Date().toISOString();

  // Enforce strict timestamp monotonicity and reject Null Island (0,0) or duplicate fixes
  if (Math.abs(params.latitude) < 0.0001 && Math.abs(params.longitude) < 0.0001) {
    return { saved: false, skippedReason: 'null_island' };
  }
  const incomingMs = Date.parse(pingIso);
  const existingLatestMs = Date.parse(params.shipment.lastGpsUpdateAt || '');
  if (Number.isFinite(incomingMs) && Number.isFinite(existingLatestMs) && incomingMs <= existingLatestMs) {
    return { saved: false, skippedReason: 'stale_timestamp' };
  }

  const lat = Number(params.latitude.toFixed(6));
  const lng = Number(params.longitude.toFixed(6));
  const trackingCodeUpper = params.shipment.trackingCode.trim().toUpperCase();
  const cleanNote = clampStr(
    params.locationNote || `Live GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
    140,
  );
  const sanitizedPingId = params.pingId
    ? params.pingId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 96)
    : '';
  const trackingLogId = sanitizedPingId || generateEntityId('gps');
  const driverScope = getDriverScopeFields(params.shipment);
  const safeAccuracy =
    typeof params.accuracyMeters === 'number' && Number.isFinite(params.accuracyMeters)
      ? Math.max(0, Math.min(100000, Math.round(params.accuracyMeters)))
      : undefined;
  const safeSpeed =
    typeof params.speedKmh === 'number' && Number.isFinite(params.speedKmh)
      ? Math.max(0, Math.min(250, Math.round(params.speedKmh * 10) / 10))
      : undefined;
  const opStatus = deriveVehicleOperationalStatus({
    shipmentStatus: params.shipment.status,
    liveGpsEnabled: true,
    gpsConsentGranted: true,
    lastGpsUpdateAt: pingIso,
    hasCurrentCoords: true,
    speedKmh: safeSpeed,
    accuracyMeters: safeAccuracy,
  });
  const batch = writeBatch(db);

  const shipmentUpdate: Record<string, unknown> = {
    currentLat: lat,
    currentLng: lng,
    latestLocation: cleanNote,
    liveGpsEnabled: true,
    gpsConsentGranted: true,
    trackingSessionStatus: 'active',
    lastGpsUpdateAt: pingIso,
    updatedAt: serverTimestamp(),
  };
  if (safeAccuracy !== undefined) shipmentUpdate.gpsAccuracyMeters = safeAccuracy;
  if (safeSpeed !== undefined) shipmentUpdate.gpsSpeedKmh = safeSpeed;

  batch.update(doc(db, 'shipments', params.shipment.id), shipmentUpdate);

  const logDoc: Record<string, unknown> = {
    id: trackingLogId,
    businessId: params.shipment.businessId,
    ownerId: params.shipment.ownerId,
    shipmentId: params.shipment.id,
    trackingCode: trackingCodeUpper,
    ...driverScope,
    driverName: clampStr(params.shipment.driverName || params.actorName || 'Assigned Driver', 120),
    eventType: 'checkpoint',
    consentGranted: true,
    consentTimestamp: pingIso,
    latitude: lat,
    longitude: lng,
    locationNote: cleanNote,
    actorUid: params.actorUid,
    actorName: clampStr(params.actorName || 'NEXORA Staff', 120),
    createdAt: serverTimestamp(),
  };
  if (clampStr(params.shipment.vehicleReg, 40)) {
    logDoc.vehiclePlate = clampStr(params.shipment.vehicleReg, 40);
  }
  if (safeAccuracy !== undefined) {
    logDoc.accuracyMeters = safeAccuracy;
  }
  batch.set(doc(db, 'delivery_tracking_logs', trackingLogId), logDoc);

  if (params.publishPublicTracking !== false) {
    const merged: Shipment = {
      ...params.shipment,
      currentLat: lat,
      currentLng: lng,
      latestLocation: cleanNote,
      liveGpsEnabled: true,
      gpsConsentGranted: true,
      lastGpsUpdateAt: pingIso,
      ...(safeAccuracy !== undefined ? { gpsAccuracyMeters: safeAccuracy } : {}),
      ...(safeSpeed !== undefined ? { gpsSpeedKmh: safeSpeed } : {}),
    };
    const shipmentEvents = params.existingEvents.filter((e) => e.shipmentId === params.shipment.id);
    const publicRec = sanitizePublicShipmentRecord({
      shipment: merged,
      events: shipmentEvents,
    });
    batch.set(doc(db, 'public_shipments', trackingCodeUpper), buildPublicBatchPayload({
      ...publicRec,
      vehicleOperationalStatus: opStatus,
    }));
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${params.shipment.id}`);
  }

  // Best-effort sync to linked vehicle & active trip telemetry when present
  const resolvedTripId = clampStr(params.tripId || params.shipment.tripId, 128);
  const resolvedVehicleId = clampStr(params.vehicleId, 128);
  if (resolvedVehicleId || resolvedTripId) {
    try {
      const auxBatch = writeBatch(db);
      if (resolvedVehicleId) {
        auxBatch.update(doc(db, 'vehicles', resolvedVehicleId), {
          operationalStatus: opStatus,
          currentLat: lat,
          currentLng: lng,
          lastGpsUpdateAt: pingIso,
          ...(safeSpeed !== undefined ? { lastSpeedKmh: safeSpeed } : {}),
          ...(safeAccuracy !== undefined ? { gpsAccuracyMeters: safeAccuracy } : {}),
          updatedAt: serverTimestamp(),
        });
      }
      if (resolvedTripId) {
        auxBatch.update(doc(db, 'vehicle_trips', resolvedTripId), {
          currentLat: lat,
          currentLng: lng,
          lastGpsUpdateAt: pingIso,
          liveGpsActive: true,
          gpsConsentGranted: true,
          ...(safeSpeed !== undefined ? { lastSpeedKmh: safeSpeed } : {}),
          updatedAt: serverTimestamp(),
        });
      }
      await auxBatch.commit();
    } catch {
      // Non-fatal if linked vehicle or trip is absent or inaccessible
    }
  }

  return { saved: true };
}

export async function toggleLiveGpsTracking(params: {
  shipment: Shipment;
  existingEvents: ShipmentEvent[];
  liveGpsEnabled: boolean;
  gpsConsentGranted: boolean;
  driverConsentStatus?: DriverGpsConsentStatus;
  actorUid: string;
}): Promise<void> {
  if (params.liveGpsEnabled && !params.gpsConsentGranted) {
    throw new Error('Explicit GPS consent must be confirmed before enabling live GPS tracking.');
  }
  if (isTerminalShipmentStatus(params.shipment.status)) {
    throw new Error('Cannot alter GPS settings on a delivered, cancelled, or returned shipment.');
  }

  const nowIso = new Date().toISOString();
  const nextConsentStatus: DriverGpsConsentStatus | undefined =
    params.driverConsentStatus ||
    (params.liveGpsEnabled && params.gpsConsentGranted
      ? 'accepted'
      : !params.gpsConsentGranted
        ? 'revoked'
        : params.shipment.driverConsentStatus);
  const nextSessionStatus =
    params.liveGpsEnabled && params.gpsConsentGranted
      ? 'active'
      : nextConsentStatus === 'revoked' || nextConsentStatus === 'declined'
        ? 'stopped'
        : 'paused';

  const batch = writeBatch(db);
  const trackingCodeUpper = params.shipment.trackingCode.trim().toUpperCase();
  const logId = generateEntityId('log');

  const patch: Record<string, unknown> = {
    liveGpsEnabled: params.liveGpsEnabled,
    gpsConsentGranted: params.gpsConsentGranted,
    trackingSessionStatus: nextSessionStatus,
    updatedAt: serverTimestamp(),
  };
  if (nextConsentStatus) {
    patch.driverConsentStatus = nextConsentStatus;
  }
  if (nextConsentStatus === 'accepted' && params.gpsConsentGranted) {
    patch.consentAt = params.shipment.consentAt || nowIso;
    patch.gpsRetentionExpiresAtIso = computeGpsRetentionExpiryIso(nowIso);
  }
  if (nextConsentStatus === 'revoked') {
    patch.revokedAt = nowIso;
  }

  batch.update(doc(db, 'shipments', params.shipment.id), patch);

  const publicSnap = await getDoc(doc(db, 'public_shipments', trackingCodeUpper));
  if (publicSnap.exists()) {
    const merged: Shipment = {
      ...params.shipment,
      liveGpsEnabled: params.liveGpsEnabled,
      gpsConsentGranted: params.gpsConsentGranted,
      ...(nextConsentStatus ? { driverConsentStatus: nextConsentStatus } : {}),
      trackingSessionStatus: nextSessionStatus,
    };
    const shipmentEvents = params.existingEvents.filter((e) => e.shipmentId === params.shipment.id);
    const publicRec = sanitizePublicShipmentRecord({
      shipment: merged,
      events: shipmentEvents,
    });
    batch.set(doc(db, 'public_shipments', trackingCodeUpper), buildPublicBatchPayload(publicRec));
  }

  if (params.actorUid === params.shipment.ownerId) {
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
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${params.shipment.id}`);
  }
}

export async function respondToDriverGpsConsentAtomic(params: {
  shipment: Shipment;
  existingEvents: ShipmentEvent[];
  decision: 'accepted' | 'declined' | 'revoked';
  actorUid: string;
  actorEmail?: string | null;
  actorName: string;
  reason?: string;
  notifyCtx?: ShipmentNotifyContext;
}): Promise<{ timestampIso: string }> {
  const { shipment, decision } = params;
  if (!isActorAssignedDriver(shipment, params.actorUid, params.actorEmail)) {
    throw new Error('Only the assigned driver or shipment owner can update GPS consent.');
  }
  if (isTerminalShipmentStatus(shipment.status)) {
    throw new Error('Cannot change GPS consent on a delivered, cancelled, or returned shipment.');
  }

  const nowIso = new Date().toISOString();
  const accepted = decision === 'accepted';
  const trackingCodeUpper = shipment.trackingCode.trim().toUpperCase();
  const eventId = generateEntityId('ev');
  const secLogId = generateEntityId('secaudit');
  const driverScope = getDriverScopeFields(shipment);
  const trackingSessionStatus = accepted ? 'idle' : 'stopped';
  const retentionExpiresAtIso = accepted ? computeGpsRetentionExpiryIso(nowIso) : undefined;

  const shipmentPatch: Record<string, unknown> = {
    driverConsentStatus: decision,
    gpsConsentGranted: accepted,
    liveGpsEnabled: false,
    trackingSessionStatus,
    driverId: shipment.assignedDriverUid || params.actorUid,
    updatedAt: serverTimestamp(),
  };
  if (accepted) {
    shipmentPatch.consentAt = nowIso;
    shipmentPatch.gpsRetentionExpiresAtIso = retentionExpiresAtIso;
  } else {
    shipmentPatch.revokedAt = nowIso;
  }

  const description =
    decision === 'accepted'
      ? `Driver ${params.actorName} accepted GPS location sharing for this trip.`
      : decision === 'declined'
        ? `Driver ${params.actorName} declined GPS sharing. Tracking will continue via manual shipment updates.`
        : `Driver ${params.actorName} stopped sharing live GPS location.`;

  const batch = writeBatch(db);
  batch.update(doc(db, 'shipments', shipment.id), shipmentPatch);

  const consentEvent: ShipmentEvent = {
    id: eventId,
    businessId: shipment.businessId,
    ownerId: shipment.ownerId,
    shipmentId: shipment.id,
    trackingCode: trackingCodeUpper,
    ...driverScope,
    status: normalizeShipmentStatus(shipment.status),
    location: clampStr(shipment.latestLocation || shipment.origin, 140),
    description: clampStr(params.reason ? `${description} (${params.reason})` : description, 400),
    source: 'manual',
    actorUid: params.actorUid,
    actorName: clampStr(params.actorName || shipment.driverName || 'Driver', 120),
    timestampIso: nowIso,
  };
  batch.set(doc(db, 'shipment_events', eventId), {
    ...consentEvent,
    createdAt: serverTimestamp(),
  });

  // Security audit log (strictly append-only)
  const auditEventType =
    decision === 'accepted'
      ? 'gps_consent_accepted'
      : decision === 'declined'
        ? 'gps_consent_declined'
        : 'gps_consent_revoked';
  batch.set(doc(db, 'security_audit_logs', secLogId), {
    id: secLogId,
    businessId: shipment.businessId,
    ownerId: shipment.ownerId,
    actorUid: params.actorUid,
    eventType: auditEventType,
    severity: decision === 'accepted' ? 'low' : 'medium',
    targetId: shipment.id,
    details: clampStr(description, 400),
    timestampUtc: nowIso,
    createdAt: serverTimestamp(),
  });

  const publicSnap = await getDoc(doc(db, 'public_shipments', trackingCodeUpper));
  if (publicSnap.exists()) {
    const merged: Shipment = {
      ...shipment,
      driverConsentStatus: decision,
      gpsConsentGranted: accepted,
      liveGpsEnabled: false,
      trackingSessionStatus,
    };
    const shipmentEvents = params.existingEvents.filter((e) => e.shipmentId === shipment.id);
    const publicRec = sanitizePublicShipmentRecord({
      shipment: merged,
      events: [...shipmentEvents, consentEvent],
    });
    batch.set(doc(db, 'public_shipments', trackingCodeUpper), buildPublicBatchPayload(publicRec));
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${shipment.id}`);
  }

  // Notify shipment owner via existing in-app/push notification infrastructure (NO WhatsApp for GPS consent)
  const titleSuffix =
    decision === 'accepted'
      ? 'GPS Consent Accepted'
      : decision === 'declined'
        ? 'GPS Consent Declined'
        : 'GPS Sharing Stopped';
  void emitShipmentMilestoneNotification({
    ownerId: shipment.ownerId,
    businessId: shipment.businessId,
    shipmentId: shipment.id,
    trackingCode: trackingCodeUpper,
    status: normalizeShipmentStatus(shipment.status),
    location: shipment.latestLocation || shipment.origin,
    origin: shipment.origin,
    destination: shipment.destination,
    forceMilestone: true,
    customTitle: `NEXORA TRACK: ${trackingCodeUpper} — ${titleSuffix}`,
    customMessage: description,
    ctx: params.notifyCtx,
  });

  // Also send server-side FCM push alert to the shipment owner's registered devices
  void notifyOwnerConsentDecisionApi({
    shipmentId: shipment.id,
    decision,
    driverName: params.actorName || shipment.driverName || 'Driver',
    language: params.notifyCtx?.language,
  }).catch(() => undefined);

  return { timestampIso: nowIso };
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
  if (isTerminalShipmentStatus(params.shipment.status)) {
    throw new Error('Delivered, cancelled, or returned shipments cannot complete delivery.');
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
  const driverScope = getDriverScopeFields(params.shipment);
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
    ...driverScope,
    status: 'delivered',
    location: cleanLocation,
    description: clampStr(
      `Delivered — Proof of Delivery verified at ${cleanLocation}`,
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

  if (params.actorUid === params.shipment.ownerId) {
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
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${params.shipment.id}`);
  }

  void emitShipmentMilestoneNotification({
    ownerId: params.shipment.ownerId,
    businessId: params.shipment.businessId,
    shipmentId: params.shipment.id,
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
  assignedDriverUid?: string;
  assignedDriverEmail?: string;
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
  const driverScope = getDriverScopeFields({
    assignedDriverUid: params.assignedDriverUid ?? params.shipment.assignedDriverUid,
    assignedDriverEmail: params.assignedDriverEmail ?? params.shipment.assignedDriverEmail,
  });

  if (params.existing) {
    const updatePayload: Record<string, unknown> = {
      driverName: clampStr(params.driverName, 120),
      scheduledWindowStart: params.scheduledWindowStart,
      attemptCount,
      status: params.status,
      podCompleted: params.status === 'delivered' ? true : params.existing.podCompleted,
      updatedAt: serverTimestamp(),
      ...driverScope,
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
      ...driverScope,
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
  activeBranchId?: string;
  additionalVehiclesPaid?: number;
  enforceVehicleQuota?: boolean;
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
    if (clampStr(params.activeBranchId, 128)) {
      updatePayload.activeBranchId = clampStr(params.activeBranchId, 128);
    }
    if (typeof params.additionalVehiclesPaid === 'number' && Number.isFinite(params.additionalVehiclesPaid)) {
      updatePayload.additionalVehiclesPaid = Math.max(0, Math.min(5000, Math.round(params.additionalVehiclesPaid)));
    }
    if (typeof params.enforceVehicleQuota === 'boolean') {
      updatePayload.enforceVehicleQuota = params.enforceVehicleQuota;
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
    if (clampStr(params.activeBranchId, 128)) {
      createPayload.activeBranchId = clampStr(params.activeBranchId, 128);
    }
    if (typeof params.additionalVehiclesPaid === 'number' && Number.isFinite(params.additionalVehiclesPaid)) {
      createPayload.additionalVehiclesPaid = Math.max(0, Math.min(5000, Math.round(params.additionalVehiclesPaid)));
    }
    if (typeof params.enforceVehicleQuota === 'boolean') {
      createPayload.enforceVehicleQuota = params.enforceVehicleQuota;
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
  if (typeof plan.perVehicleMonthlyUsd === 'number' && Number.isFinite(plan.perVehicleMonthlyUsd)) {
    payload.perVehicleMonthlyUsd = Math.max(0, Math.min(10000, roundCurrency(plan.perVehicleMonthlyUsd)));
  }
  if (typeof plan.includedVehicles === 'number' && Number.isFinite(plan.includedVehicles)) {
    payload.includedVehicles = Math.max(0, Math.min(10000, Math.round(plan.includedVehicles)));
  }
  if (typeof plan.maxVehicles === 'number' && Number.isFinite(plan.maxVehicles)) {
    payload.maxVehicles = Math.max(1, Math.min(100000, Math.round(plan.maxVehicles)));
  }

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

// ---------------------------------------------------------------------------
// Driver Account Portal Operations, Subscriptions & Offline GPS Queue
// ---------------------------------------------------------------------------

export async function updateShipmentDriverAssignmentAtomic(params: {
  shipment: Shipment;
  driverName?: string;
  assignedDriverEmail?: string;
  assignedDriverUid?: string;
  vehicleReg?: string;
  linkedAssignments?: DeliveryAssignment[];
  actorUid: string;
  notifyCtx?: ShipmentNotifyContext;
}): Promise<void> {
  if (isTerminalShipmentStatus(params.shipment.status)) {
    throw new Error('Delivered, cancelled, or returned shipments cannot change driver assignment.');
  }
  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  const cleanName = clampStr(params.driverName, 120);
  const cleanAssignedEmail = cleanEmail(params.assignedDriverEmail);
  const cleanUid = clampStr(params.assignedDriverUid, 128);
  const cleanVehicle = clampStr(params.vehicleReg, 40);

  updates.driverName = cleanName || deleteField();
  updates.driverId = cleanUid || deleteField();
  updates.assignedDriverEmail = cleanAssignedEmail || deleteField();
  updates.assignedDriverUid = cleanUid || deleteField();
  if (cleanName) {
    // New driver assignment always requires fresh explicit GPS consent before any tracking begins
    updates.driverConsentStatus = 'pending';
    updates.gpsConsentGranted = false;
    updates.liveGpsEnabled = false;
    updates.trackingSessionStatus = 'pending_consent';
  }
  if (params.vehicleReg !== undefined) {
    updates.vehicleReg = cleanVehicle || deleteField();
  }

  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.update(doc(db, 'shipments', params.shipment.id), updates);

  // Sync non-terminal delivery assignments linked to this shipment so previous drivers lose access cleanly
  for (const assign of params.linkedAssignments || []) {
    if (assign.shipmentId === params.shipment.id && assign.status !== 'delivered') {
      const assignPatch: Record<string, unknown> = {
        driverName: cleanName || 'Unassigned',
        assignedDriverEmail: cleanAssignedEmail || deleteField(),
        assignedDriverUid: cleanUid || deleteField(),
        updatedAt: serverTimestamp(),
      };
      if (params.vehicleReg !== undefined) {
        assignPatch.vehicleReg = cleanVehicle || deleteField();
      }
      batch.update(doc(db, 'delivery_assignments', assign.id), assignPatch);
    }
  }

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.shipment.businessId,
    ownerId: params.shipment.ownerId,
    actorUid: params.actorUid,
    action: 'SHIPMENT_DRIVER_ASSIGNED',
    entityType: 'shipment',
    entityId: params.shipment.id,
    details: clampStr(
      `${params.shipment.trackingCode}: driver=${cleanName || 'Unassigned'} (${cleanAssignedEmail || cleanUid || 'no account link'})`,
      500,
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${params.shipment.id}`);
  }

  if (cleanName) {
    void emitShipmentMilestoneNotification({
      ownerId: params.shipment.ownerId,
      businessId: params.shipment.businessId,
      shipmentId: params.shipment.id,
      trackingCode: params.shipment.trackingCode.trim().toUpperCase(),
      status: normalizeShipmentStatus(params.shipment.status),
      location: params.shipment.latestLocation || params.shipment.origin,
      origin: params.shipment.origin,
      destination: params.shipment.destination,
      forceMilestone: true,
      customTitle: `NEXORA TRACK: ${params.shipment.trackingCode} — GPS Consent Requested`,
      customMessage: `Driver ${cleanName}${cleanAssignedEmail ? ` (${cleanAssignedEmail})` : ''} assigned to shipment ${params.shipment.trackingCode} (${params.shipment.origin} → ${params.shipment.destination}). Awaiting explicit driver GPS sharing consent.`,
      ctx: params.notifyCtx,
    });
    if (cleanUid || cleanAssignedEmail) {
      void notifyDriverConsentRequestApi({
        businessId: params.shipment.businessId,
        shipmentId: params.shipment.id,
        trackingCode: params.shipment.trackingCode.trim().toUpperCase(),
        ownerBusinessName: params.notifyCtx?.businessName,
        language: params.notifyCtx?.language,
      }).catch(() => undefined);
    }
  }
}

export async function acceptAssignedShipmentAtomic(params: {
  shipment: Shipment;
  existingEvents: ShipmentEvent[];
  linkedAssignments: DeliveryAssignment[];
  actorUid: string;
  actorEmail?: string | null;
  actorName: string;
  locationNote?: string;
  tripId?: string;
  vehicleId?: string;
  latitude?: number;
  longitude?: number;
  speedKmh?: number;
  accuracyMeters?: number;
  publishPublicTracking?: boolean;
  notifyCtx?: ShipmentNotifyContext;
}): Promise<void> {
  const { shipment } = params;
  if (!isActorAssignedDriver(shipment, params.actorUid, params.actorEmail)) {
    throw new Error('Only the assigned driver or business owner can accept this shipment.');
  }
  if (isTerminalShipmentStatus(shipment.status)) {
    throw new Error('Delivered, cancelled, or returned shipments cannot be accepted.');
  }

  const currentNorm = normalizeShipmentStatus(shipment.status);
  const nextStatus: NxShipmentStatus =
    currentNorm === 'shipment_created' ||
    currentNorm === 'awaiting_pickup' ||
    currentNorm === 'package_received' ||
    currentNorm === 'processing' ||
    currentNorm === 'at_origin_warehouse'
      ? 'picked_up'
      : currentNorm;

  const nowIso = new Date().toISOString();
  const cleanLocation = clampStr(
    params.locationNote || shipment.latestLocation || shipment.origin,
    140,
  );
  const trackingCodeUpper = shipment.trackingCode.trim().toUpperCase();
  const eventId = generateEntityId('ev');
  const driverScope = getDriverScopeFields(shipment);
  const batch = writeBatch(db);

  batch.update(doc(db, 'shipments', shipment.id), {
    status: nextStatus,
    latestLocation: cleanLocation,
    updatedAt: serverTimestamp(),
  });

  const acceptEvent: ShipmentEvent = {
    id: eventId,
    businessId: shipment.businessId,
    ownerId: shipment.ownerId,
    shipmentId: shipment.id,
    trackingCode: trackingCodeUpper,
    ...driverScope,
    status: nextStatus,
    location: cleanLocation,
    description: clampStr(
      `Driver ${params.actorName || shipment.driverName || 'Driver'} accepted and picked up shipment at ${cleanLocation}`,
      400,
    ),
    source: 'manual',
    actorUid: params.actorUid,
    actorName: clampStr(params.actorName || shipment.driverName || 'Assigned Driver', 120),
    timestampIso: nowIso,
  };

  batch.set(doc(db, 'shipment_events', eventId), {
    ...acceptEvent,
    createdAt: serverTimestamp(),
  });

  for (const assign of params.linkedAssignments) {
    if (assign.shipmentId === shipment.id && assign.status === 'scheduled') {
      batch.update(doc(db, 'delivery_assignments', assign.id), {
        status: 'accepted' as DeliveryAssignmentStatus,
        updatedAt: serverTimestamp(),
      });
    }
  }

  if (params.publishPublicTracking !== false) {
    const shipmentEvents = params.existingEvents.filter((e) => e.shipmentId === shipment.id);
    const merged: Shipment = {
      ...shipment,
      status: nextStatus,
      latestLocation: cleanLocation,
    };
    const publicRec = sanitizePublicShipmentRecord({
      shipment: merged,
      events: [...shipmentEvents, acceptEvent],
    });
    batch.set(doc(db, 'public_shipments', trackingCodeUpper), buildPublicBatchPayload(publicRec));
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${shipment.id}`);
  }

  const hasGps =
    typeof params.latitude === 'number' &&
    Number.isFinite(params.latitude) &&
    params.latitude >= -90 &&
    params.latitude <= 90 &&
    typeof params.longitude === 'number' &&
    Number.isFinite(params.longitude) &&
    params.longitude >= -180 &&
    params.longitude <= 180;
  const safeSpeed =
    typeof params.speedKmh === 'number' && Number.isFinite(params.speedKmh) && params.speedKmh >= 0
      ? Number(params.speedKmh.toFixed(1))
      : undefined;
  const safeAccuracy =
    typeof params.accuracyMeters === 'number' && Number.isFinite(params.accuracyMeters) && params.accuracyMeters >= 0
      ? Math.round(params.accuracyMeters)
      : undefined;

  const resolvedTripId = clampStr(params.tripId || shipment.tripId, 128);
  const resolvedVehicleId = clampStr(params.vehicleId, 128);
  if (hasGps && (resolvedVehicleId || resolvedTripId)) {
    const opStatus = deriveVehicleOperationalStatus({
      shipmentStatus: nextStatus,
      liveGpsEnabled: true,
      gpsConsentGranted: true,
      lastGpsUpdateAt: nowIso,
      speedKmh: safeSpeed,
    });
    try {
      const auxBatch = writeBatch(db);
      if (resolvedVehicleId) {
        auxBatch.update(doc(db, 'vehicles', resolvedVehicleId), {
          status: 'in_transit',
          operationalStatus: opStatus,
          currentLat: Number((params.latitude as number).toFixed(6)),
          currentLng: Number((params.longitude as number).toFixed(6)),
          lastGpsUpdateAt: nowIso,
          ...(safeSpeed !== undefined ? { lastSpeedKmh: safeSpeed } : {}),
          ...(safeAccuracy !== undefined ? { gpsAccuracyMeters: safeAccuracy } : {}),
          ...(resolvedTripId ? { activeTripId: resolvedTripId } : {}),
          updatedAt: serverTimestamp(),
        });
      }
      if (resolvedTripId) {
        auxBatch.update(doc(db, 'vehicle_trips', resolvedTripId), {
          status: 'active',
          gpsConsentGranted: true,
          liveGpsActive: true,
          currentLat: Number((params.latitude as number).toFixed(6)),
          currentLng: Number((params.longitude as number).toFixed(6)),
          lastGpsUpdateAt: nowIso,
          ...(safeSpeed !== undefined ? { lastSpeedKmh: safeSpeed } : {}),
          updatedAt: serverTimestamp(),
        });
      }
      await auxBatch.commit();
    } catch {
      // Non-fatal
    }
  }

  void emitShipmentMilestoneNotification({
    ownerId: shipment.ownerId,
    businessId: shipment.businessId,
    shipmentId: shipment.id,
    trackingCode: trackingCodeUpper,
    status: nextStatus,
    location: cleanLocation,
    origin: shipment.origin,
    destination: shipment.destination,
    forceMilestone: true,
    customTitle: `NEXORA TRACK: ${trackingCodeUpper} — Driver Accepted`,
    customMessage: `${params.actorName || shipment.driverName || 'Driver'} accepted shipment ${trackingCodeUpper} at ${cleanLocation}.`,
    ctx: params.notifyCtx,
  });
}

export async function cancelShipmentAtomic(params: {
  shipment: Shipment;
  existingEvents: ShipmentEvent[];
  reason?: string;
  actorUid: string;
  actorName: string;
  publishPublicTracking?: boolean;
  notifyCtx?: ShipmentNotifyContext;
}): Promise<void> {
  const currentNorm = normalizeShipmentStatus(params.shipment.status);
  if (currentNorm === 'delivered') {
    throw new Error('Delivered shipments cannot be cancelled.');
  }
  if (currentNorm === 'cancelled') {
    throw new Error('Shipment is already cancelled.');
  }
  if (currentNorm === 'returned') {
    throw new Error('Returned shipments are already finalized.');
  }
  const cleanLocation = clampStr(
    params.shipment.latestLocation || params.shipment.origin,
    140,
  );
  const cleanReason = clampStr(
    params.reason || `Shipment ${params.shipment.trackingCode} cancelled by ${params.actorName}`,
    360,
  );
  await transitionShipmentStatusAtomic({
    shipment: params.shipment,
    existingEvents: params.existingEvents,
    nextStatus: 'cancelled',
    location: cleanLocation,
    description: cleanReason,
    source: 'manual',
    actorUid: params.actorUid,
    actorName: params.actorName,
    publishPublicTracking: params.publishPublicTracking,
    notifyCtx: params.notifyCtx,
  });
}

export async function startAssignedDeliveryAtomic(params: {
  shipment: Shipment;
  existingEvents: ShipmentEvent[];
  linkedAssignments: DeliveryAssignment[];
  actorUid: string;
  actorEmail?: string | null;
  actorName: string;
  gpsConsentGranted: boolean;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  speedKmh?: number;
  locationNote?: string;
  publishPublicTracking?: boolean;
  notifyCtx?: ShipmentNotifyContext;
  vehicleId?: string;
  tripId?: string;
}): Promise<void> {
  const { shipment } = params;
  if (!isActorAssignedDriver(shipment, params.actorUid, params.actorEmail)) {
    throw new Error('Only the business owner or the assigned driver can start this delivery.');
  }
  if (isTerminalShipmentStatus(shipment.status)) {
    throw new Error('Delivered, cancelled, or returned shipments cannot be started.');
  }
  const currentNorm = normalizeShipmentStatus(shipment.status);

  const nextStatus: NxShipmentStatus =
    currentNorm === 'picked_up' || currentNorm === 'dispatched' || currentNorm === 'in_transit'
      ? 'in_transit'
      : currentNorm === 'at_checkpoint' || currentNorm === 'arrived_at_facility' || currentNorm === 'out_for_delivery'
        ? currentNorm
        : 'in_transit';

  const nowIso = new Date().toISOString();
  const hasGps = params.gpsConsentGranted === true && isValidLatLng(params.latitude, params.longitude);
  const cleanLocation = clampStr(
    params.locationNote ||
      (hasGps
        ? `In Transit GPS (${(params.latitude as number).toFixed(4)}, ${(params.longitude as number).toFixed(4)})`
        : shipment.latestLocation || shipment.origin),
    140,
  );
  const trackingCodeUpper = shipment.trackingCode.trim().toUpperCase();
  const eventId = generateEntityId('ev');
  const gpsLogId = generateEntityId('gps');
  const driverScope = getDriverScopeFields(shipment);
  const safeAccuracy =
    hasGps && typeof params.accuracyMeters === 'number' && Number.isFinite(params.accuracyMeters)
      ? Math.max(0, Math.min(100000, Math.round(params.accuracyMeters)))
      : undefined;
  const safeSpeed =
    hasGps && typeof params.speedKmh === 'number' && Number.isFinite(params.speedKmh)
      ? Math.max(0, Math.min(250, Math.round(params.speedKmh * 10) / 10))
      : undefined;

  const batch = writeBatch(db);
  const shipmentUpdate: Record<string, unknown> = {
    status: nextStatus,
    latestLocation: cleanLocation,
    gpsConsentGranted: Boolean(params.gpsConsentGranted),
    liveGpsEnabled: Boolean(params.gpsConsentGranted),
    updatedAt: serverTimestamp(),
  };

  if (hasGps) {
    shipmentUpdate.currentLat = Number((params.latitude as number).toFixed(6));
    shipmentUpdate.currentLng = Number((params.longitude as number).toFixed(6));
    shipmentUpdate.lastGpsUpdateAt = nowIso;
    if (safeAccuracy !== undefined) shipmentUpdate.gpsAccuracyMeters = safeAccuracy;
    if (safeSpeed !== undefined) shipmentUpdate.gpsSpeedKmh = safeSpeed;
  }

  batch.update(doc(db, 'shipments', shipment.id), shipmentUpdate);

  const nextEvent: ShipmentEvent = {
    id: eventId,
    businessId: shipment.businessId,
    ownerId: shipment.ownerId,
    shipmentId: shipment.id,
    trackingCode: trackingCodeUpper,
    ...driverScope,
    status: nextStatus,
    location: cleanLocation,
    description: clampStr(
      hasGps
        ? `Driver started delivery with live consented GPS at ${cleanLocation}`
        : `Driver started delivery at ${cleanLocation}`,
      400,
    ),
    source: hasGps ? 'gps_update' : 'manual',
    actorUid: params.actorUid,
    actorName: clampStr(params.actorName || shipment.driverName || 'Assigned Driver', 120),
    timestampIso: nowIso,
    ...(hasGps
      ? {
          consentGranted: true,
          latitude: Number((params.latitude as number).toFixed(6)),
          longitude: Number((params.longitude as number).toFixed(6)),
        }
      : {}),
  };

  batch.set(doc(db, 'shipment_events', eventId), {
    ...nextEvent,
    createdAt: serverTimestamp(),
  });

  if (hasGps) {
    const gpsDoc: Record<string, unknown> = {
      id: gpsLogId,
      businessId: shipment.businessId,
      ownerId: shipment.ownerId,
      shipmentId: shipment.id,
      trackingCode: trackingCodeUpper,
      ...driverScope,
      driverName: clampStr(shipment.driverName || params.actorName || 'Assigned Driver', 120),
      eventType: 'departure',
      consentGranted: true,
      consentTimestamp: nowIso,
      latitude: Number((params.latitude as number).toFixed(6)),
      longitude: Number((params.longitude as number).toFixed(6)),
      locationNote: cleanLocation,
      actorUid: params.actorUid,
      actorName: clampStr(params.actorName || 'Assigned Driver', 120),
      createdAt: serverTimestamp(),
    };
    if (clampStr(shipment.vehicleReg, 40)) {
      gpsDoc.vehiclePlate = clampStr(shipment.vehicleReg, 40);
    }
    if (safeAccuracy !== undefined) gpsDoc.accuracyMeters = safeAccuracy;
    batch.set(doc(db, 'delivery_tracking_logs', gpsLogId), gpsDoc);
  }

  for (const assign of params.linkedAssignments) {
    if (assign.shipmentId === shipment.id && (assign.status === 'scheduled' || assign.status === 'accepted')) {
      batch.update(doc(db, 'delivery_assignments', assign.id), {
        status: 'dispatched' as DeliveryAssignmentStatus,
        updatedAt: serverTimestamp(),
      });
    }
  }

  if (params.publishPublicTracking !== false) {
    const shipmentEvents = params.existingEvents.filter((e) => e.shipmentId === shipment.id);
    const merged: Shipment = {
      ...shipment,
      status: nextStatus,
      latestLocation: cleanLocation,
      gpsConsentGranted: Boolean(params.gpsConsentGranted),
      liveGpsEnabled: Boolean(params.gpsConsentGranted),
      ...(hasGps
        ? {
            currentLat: Number((params.latitude as number).toFixed(6)),
            currentLng: Number((params.longitude as number).toFixed(6)),
            lastGpsUpdateAt: nowIso,
            ...(safeAccuracy !== undefined ? { gpsAccuracyMeters: safeAccuracy } : {}),
            ...(safeSpeed !== undefined ? { gpsSpeedKmh: safeSpeed } : {}),
          }
        : {}),
    };
    const publicRec = sanitizePublicShipmentRecord({
      shipment: merged,
      events: [...shipmentEvents, nextEvent],
    });
    batch.set(doc(db, 'public_shipments', trackingCodeUpper), buildPublicBatchPayload(publicRec));
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${shipment.id}`);
  }

  void emitShipmentMilestoneNotification({
    ownerId: shipment.ownerId,
    businessId: shipment.businessId,
    shipmentId: shipment.id,
    trackingCode: trackingCodeUpper,
    status: nextStatus,
    location: cleanLocation,
    origin: shipment.origin,
    destination: shipment.destination,
    ctx: params.notifyCtx,
  });
}

const DRIVER_CACHE_PREFIX = 'nexora_driver_cache_v1_';
const OFFLINE_GPS_QUEUE_PREFIX = 'nexora_offline_gps_queue_v1_';
const OFFLINE_GPS_SYNC_AT_PREFIX = 'nexora_offline_gps_sync_at_v1_';
const OFFLINE_GPS_APPLIED_PREFIX = 'nexora_offline_gps_applied_v1_';

export interface OfflineQueuedGpsPing {
  id: string;
  shipmentId: string;
  trackingCode: string;
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  speedKmh?: number;
  locationNote?: string;
  capturedAtIso: string;
  gpsConsentGranted: boolean;
}

function readDriverCache(uid: string): Shipment[] {
  if (typeof window === 'undefined' || !uid) return [];
  try {
    const raw = window.localStorage.getItem(`${DRIVER_CACHE_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Shipment[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeDriverCache(uid: string, shipments: Shipment[]): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(
      `${DRIVER_CACHE_PREFIX}${uid}`,
      JSON.stringify(shipments.slice(0, 100)),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function clearDriverOfflineStorage(uid: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.removeItem(`${DRIVER_CACHE_PREFIX}${uid}`);
  } catch {
    // ignore
  }
}

export function getLastGpsSyncAtIso(uid: string): string | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const val = window.localStorage.getItem(`${OFFLINE_GPS_SYNC_AT_PREFIX}${uid}`);
    return val && !Number.isNaN(Date.parse(val)) ? val : null;
  } catch {
    return null;
  }
}

export function setLastGpsSyncAtIso(uid: string, iso: string): void {
  if (typeof window === 'undefined' || !uid || !iso) return;
  try {
    window.localStorage.setItem(`${OFFLINE_GPS_SYNC_AT_PREFIX}${uid}`, iso);
  } catch {
    // ignore storage quota errors
  }
}

function getAppliedGpsPingIds(uid: string): Set<string> {
  if (typeof window === 'undefined' || !uid) return new Set();
  try {
    const raw = window.localStorage.getItem(`${OFFLINE_GPS_APPLIED_PREFIX}${uid}`);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as string[];
    return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function saveAppliedGpsPingIds(uid: string, ids: Set<string>): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    const trimmed = Array.from(ids).slice(-200);
    window.localStorage.setItem(`${OFFLINE_GPS_APPLIED_PREFIX}${uid}`, JSON.stringify(trimmed));
  } catch {
    // ignore
  }
}

export function getQueuedOfflineGpsPings(uid: string): OfflineQueuedGpsPing[] {
  if (typeof window === 'undefined' || !uid) return [];
  try {
    const raw = window.localStorage.getItem(`${OFFLINE_GPS_QUEUE_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as OfflineQueuedGpsPing[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function queueOfflineGpsPing(uid: string, ping: OfflineQueuedGpsPing): OfflineQueuedGpsPing[] {
  if (!ping.gpsConsentGranted) return getQueuedOfflineGpsPings(uid);
  const existing = getQueuedOfflineGpsPings(uid);
  const appliedIds = getAppliedGpsPingIds(uid);
  if (appliedIds.has(ping.id) || existing.some((item) => item.id === ping.id)) {
    return existing;
  }
  const next = [...existing, ping].slice(-100);
  if (typeof window !== 'undefined' && uid) {
    try {
      window.localStorage.setItem(`${OFFLINE_GPS_QUEUE_PREFIX}${uid}`, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

function saveOfflineGpsQueue(uid: string, queue: OfflineQueuedGpsPing[]): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    if (queue.length === 0) {
      window.localStorage.removeItem(`${OFFLINE_GPS_QUEUE_PREFIX}${uid}`);
    } else {
      window.localStorage.setItem(`${OFFLINE_GPS_QUEUE_PREFIX}${uid}`, JSON.stringify(queue));
    }
  } catch {
    // ignore storage quota errors
  }
}

export async function flushOfflineGpsQueue(params: {
  uid: string;
  shipments: Shipment[];
  existingEvents: ShipmentEvent[];
  actorName: string;
}): Promise<{ flushedCount: number; remainingCount: number; syncedAtIso: string | null }> {
  const queue = getQueuedOfflineGpsPings(params.uid);
  if (queue.length === 0) {
    return {
      flushedCount: 0,
      remainingCount: 0,
      syncedAtIso: getLastGpsSyncAtIso(params.uid),
    };
  }

  // Sort chronologically so an older offline ping never overwrites a newer one
  const sortedQueue = [...queue].sort((a, b) =>
    (a.capturedAtIso || '').localeCompare(b.capturedAtIso || ''),
  );

  const appliedIds = getAppliedGpsPingIds(params.uid);
  let flushedCount = 0;
  let lastSyncedIso = getLastGpsSyncAtIso(params.uid);
  const remaining: OfflineQueuedGpsPing[] = [];
  const shipmentById = new Map(params.shipments.map((s) => [s.id, s]));

  for (let i = 0; i < sortedQueue.length; i += 1) {
    const item = sortedQueue[i];
    if (appliedIds.has(item.id)) {
      continue;
    }
    const target = shipmentById.get(item.shipmentId);
    if (!target) continue;
    if (isTerminalShipmentStatus(target.status)) continue;
    if (!item.gpsConsentGranted) continue;
    if (!canCollectDriverGps(target).allowed) continue;

    // Never overwrite a newer live GPS fix with an older cached offline ping
    const pingMs = Date.parse(item.capturedAtIso || '');
    const latestMs = Date.parse(target.lastGpsUpdateAt || '');
    if (Number.isFinite(pingMs) && Number.isFinite(latestMs) && pingMs < latestMs) {
      appliedIds.add(item.id);
      flushedCount += 1;
      continue;
    }
    // Reject Null Island (0, 0) coordinates
    if (Math.abs(item.latitude) < 0.0001 && Math.abs(item.longitude) < 0.0001) {
      appliedIds.add(item.id);
      continue;
    }

    try {
      await recordConsentedGpsPingAtomic({
        pingId: item.id,
        shipment: target,
        existingEvents: params.existingEvents,
        latitude: item.latitude,
        longitude: item.longitude,
        accuracyMeters: item.accuracyMeters,
        speedKmh: item.speedKmh,
        capturedAtIso: item.capturedAtIso,
        locationNote: item.locationNote,
        actorUid: params.uid,
        actorName: params.actorName,
        gpsConsentGranted: true,
      });
      appliedIds.add(item.id);
      shipmentById.set(target.id, {
        ...target,
        currentLat: item.latitude,
        currentLng: item.longitude,
        lastGpsUpdateAt: item.capturedAtIso,
      });
      flushedCount += 1;
      lastSyncedIso = new Date().toISOString();
    } catch {
      remaining.push(...sortedQueue.slice(i));
      break;
    }
  }

  saveAppliedGpsPingIds(params.uid, appliedIds);
  saveOfflineGpsQueue(params.uid, remaining);
  if (lastSyncedIso) {
    setLastGpsSyncAtIso(params.uid, lastSyncedIso);
  }
  return { flushedCount, remainingCount: remaining.length, syncedAtIso: lastSyncedIso };
}

export function subscribeDriverAssignedShipments(
  uid: string,
  email: string | null | undefined,
  onData: (shipments: Shipment[]) => void,
): Unsubscribe {
  const cached = readDriverCache(uid);
  if (cached.length > 0) {
    onData(cached);
  }

  const byUidMap = new Map<string, Shipment>();
  const byEmailMap = new Map<string, Shipment>();
  const byWorkspaceMap = new Map<string, Shipment>();
  const normalizedEmail = cleanEmail(email);

  const emitMerged = () => {
    const merged = new Map<string, Shipment>();
    for (const [id, s] of byUidMap) merged.set(id, s);
    for (const [id, s] of byEmailMap) merged.set(id, s);
    for (const [id, s] of byWorkspaceMap) merged.set(id, s);
    const list = Array.from(merged.values()).sort((a, b) =>
      (b.scheduledDate || '').localeCompare(a.scheduledDate || ''),
    );
    writeDriverCache(uid, list);
    onData(list);
  };

  const unsubs: Unsubscribe[] = [];

  if (uid) {
    const qUid = query(
      collection(db, 'shipments'),
      where('assignedDriverUid', '==', uid),
      limit(100),
    );
    unsubs.push(
      onSnapshot(
        qUid,
        (snap) => {
          byUidMap.clear();
          snap.docs.forEach((d) => byUidMap.set(d.id, d.data() as Shipment));
          emitMerged();
        },
        (err) => {
          console.warn('driver assigned shipments (uid) subscription warning:', err);
        },
      ),
    );

    const qWorkspace = query(
      collection(db, 'shipments'),
      where('businessId', '==', `transporter_${uid}`),
      limit(100),
    );
    unsubs.push(
      onSnapshot(
        qWorkspace,
        (snap) => {
          byWorkspaceMap.clear();
          snap.docs.forEach((d) => byWorkspaceMap.set(d.id, d.data() as Shipment));
          emitMerged();
        },
        (err) => {
          console.warn('driver standalone transporter shipments warning:', err);
        },
      ),
    );
  }

  if (normalizedEmail) {
    const qEmail = query(
      collection(db, 'shipments'),
      where('assignedDriverEmail', '==', normalizedEmail),
      limit(100),
    );
    unsubs.push(
      onSnapshot(
        qEmail,
        (snap) => {
          byEmailMap.clear();
          snap.docs.forEach((d) => byEmailMap.set(d.id, d.data() as Shipment));
          emitMerged();
        },
        (err) => {
          console.warn('driver assigned shipments (email) subscription warning:', err);
        },
      ),
    );
  }

  return () => {
    unsubs.forEach((u) => u());
  };
}

export function subscribeDriverAssignments(
  uid: string,
  email: string | null | undefined,
  onData: (assignments: DeliveryAssignment[]) => void,
): Unsubscribe {
  const byUidMap = new Map<string, DeliveryAssignment>();
  const byEmailMap = new Map<string, DeliveryAssignment>();
  const byWorkspaceMap = new Map<string, DeliveryAssignment>();
  const normalizedEmail = cleanEmail(email);

  const emitMerged = () => {
    const merged = new Map<string, DeliveryAssignment>();
    for (const [id, item] of byUidMap) merged.set(id, item);
    for (const [id, item] of byEmailMap) merged.set(id, item);
    for (const [id, item] of byWorkspaceMap) merged.set(id, item);
    onData(
      Array.from(merged.values()).sort((a, b) =>
        (b.scheduledWindowStart || '').localeCompare(a.scheduledWindowStart || ''),
      ),
    );
  };

  const unsubs: Unsubscribe[] = [];
  if (uid) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'delivery_assignments'), where('assignedDriverUid', '==', uid), limit(100)),
        (snap) => {
          byUidMap.clear();
          snap.docs.forEach((d) => byUidMap.set(d.id, d.data() as DeliveryAssignment));
          emitMerged();
        },
        (err) => console.warn('driver delivery_assignments (uid) warning:', err),
      ),
    );
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'delivery_assignments'),
          where('businessId', '==', `transporter_${uid}`),
          limit(100),
        ),
        (snap) => {
          byWorkspaceMap.clear();
          snap.docs.forEach((d) => byWorkspaceMap.set(d.id, d.data() as DeliveryAssignment));
          emitMerged();
        },
        (err) => console.warn('driver delivery_assignments (workspace) warning:', err),
      ),
    );
  }
  if (normalizedEmail) {
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'delivery_assignments'),
          where('assignedDriverEmail', '==', normalizedEmail),
          limit(100),
        ),
        (snap) => {
          byEmailMap.clear();
          snap.docs.forEach((d) => byEmailMap.set(d.id, d.data() as DeliveryAssignment));
          emitMerged();
        },
        (err) => console.warn('driver delivery_assignments (email) warning:', err),
      ),
    );
  }

  return () => {
    unsubs.forEach((u) => u());
  };
}

export function subscribeDriverShipmentEvents(
  uid: string,
  email: string | null | undefined,
  onData: (events: ShipmentEvent[]) => void,
): Unsubscribe {
  const byUidMap = new Map<string, ShipmentEvent>();
  const byEmailMap = new Map<string, ShipmentEvent>();
  const byWorkspaceMap = new Map<string, ShipmentEvent>();
  const normalizedEmail = cleanEmail(email);

  const emitMerged = () => {
    const merged = new Map<string, ShipmentEvent>();
    for (const [id, ev] of byUidMap) merged.set(id, ev);
    for (const [id, ev] of byEmailMap) merged.set(id, ev);
    for (const [id, ev] of byWorkspaceMap) merged.set(id, ev);
    onData(
      Array.from(merged.values()).sort((a, b) =>
        (b.timestampIso || '').localeCompare(a.timestampIso || ''),
      ),
    );
  };

  const unsubs: Unsubscribe[] = [];
  if (uid) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'shipment_events'), where('assignedDriverUid', '==', uid), limit(150)),
        (snap) => {
          byUidMap.clear();
          snap.docs.forEach((d) => byUidMap.set(d.id, d.data() as ShipmentEvent));
          emitMerged();
        },
        (err) => console.warn('driver shipment_events (uid) warning:', err),
      ),
    );
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'shipment_events'),
          where('businessId', '==', `transporter_${uid}`),
          limit(150),
        ),
        (snap) => {
          byWorkspaceMap.clear();
          snap.docs.forEach((d) => byWorkspaceMap.set(d.id, d.data() as ShipmentEvent));
          emitMerged();
        },
        (err) => console.warn('driver shipment_events (workspace) warning:', err),
      ),
    );
  }
  if (normalizedEmail) {
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'shipment_events'),
          where('assignedDriverEmail', '==', normalizedEmail),
          limit(150),
        ),
        (snap) => {
          byEmailMap.clear();
          snap.docs.forEach((d) => byEmailMap.set(d.id, d.data() as ShipmentEvent));
          emitMerged();
        },
        (err) => console.warn('driver shipment_events (email) warning:', err),
      ),
    );
  }

  return () => {
    unsubs.forEach((u) => u());
  };
}

export interface DriverConsentNotification {
  id: string;
  ownerId: string;
  businessId: string;
  shipmentId: string;
  trackingCode: string;
  assignedDriverUid?: string;
  assignedDriverEmail?: string;
  driverName?: string;
  ownerBusinessName?: string;
  category: 'driver_gps_consent_request' | 'driver_shipment_assigned';
  title: string;
  message: string;
  route: string;
  reason?: string;
  expectedDuration?: string;
  expiresAtIso?: string;
  isRead: boolean;
  respondedStatus?: 'accepted' | 'declined' | 'revoked';
  respondedAtIso?: string;
  pushDelivered: boolean;
}

export function subscribeDriverConsentNotifications(
  uid: string,
  email: string | null | undefined,
  onData: (items: DriverConsentNotification[]) => void,
): Unsubscribe {
  const byUidMap = new Map<string, DriverConsentNotification>();
  const byEmailMap = new Map<string, DriverConsentNotification>();
  const normalizedEmail = cleanEmail(email);

  const emitMerged = () => {
    const merged = new Map<string, DriverConsentNotification>();
    for (const [id, item] of byUidMap) merged.set(id, item);
    for (const [id, item] of byEmailMap) merged.set(id, item);
    const list = Array.from(merged.values()).sort((a, b) =>
      (b.expiresAtIso || '').localeCompare(a.expiresAtIso || ''),
    );
    onData(list);
  };

  const unsubs: Unsubscribe[] = [];
  if (uid) {
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'driver_notifications'),
          where('assignedDriverUid', '==', uid),
          limit(50),
        ),
        (snap) => {
          byUidMap.clear();
          snap.docs.forEach((d) => byUidMap.set(d.id, d.data() as DriverConsentNotification));
          emitMerged();
        },
        (err) => console.warn('driver_notifications (uid) warning:', err),
      ),
    );
  }
  if (normalizedEmail) {
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'driver_notifications'),
          where('assignedDriverEmail', '==', normalizedEmail),
          limit(50),
        ),
        (snap) => {
          byEmailMap.clear();
          snap.docs.forEach((d) => byEmailMap.set(d.id, d.data() as DriverConsentNotification));
          emitMerged();
        },
        (err) => console.warn('driver_notifications (email) warning:', err),
      ),
    );
  }

  return () => {
    unsubs.forEach((u) => u());
  };
}

export async function markDriverNotificationResponded(
  notificationId: string,
  decision: 'accepted' | 'declined' | 'revoked',
): Promise<void> {
  if (!notificationId) return;
  try {
    await updateDoc(doc(db, 'driver_notifications', notificationId), {
      isRead: true,
      respondedStatus: decision,
      respondedAtIso: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if already deleted or offline
  }
}

