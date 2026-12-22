import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { generateEntityId } from '../lib/format';
import { computeSha256Hex } from '../../shared/nexoraTrackEngine';
import { DEFAULT_ACCESS_TOKEN_TTL_HOURS } from '../../shared/personalTrackingEngine';
import { createTrackedShipmentAtomic } from './nexoraTrackService';
import type {
  GeofenceZone,
  GpsAdapterKey,
  GpsDevice,
  GpsProvider,
  LiveLocationRecord,
  LogisticsAiAnalysisResult,
  LogisticsAiReportType,
  SecurityAuditLogRecord,
  ShipmentParticipant,
  SupportedCurrency,
  TrackingInvite,
} from '../types/domain';

async function getCallerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required.');
  return user.getIdToken();
}

export function subscribeGpsProviders(
  businessId: string,
  onData: (items: GpsProvider[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'gps_providers'),
    where('businessId', '==', businessId),
    limit(50),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as GpsProvider));
    },
    (err) => {
      console.warn('gps_providers listener fallback:', err);
      onData([]);
    },
  );
}

export function subscribeGpsDevices(
  businessId: string,
  onData: (items: GpsDevice[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'gps_devices'),
    where('businessId', '==', businessId),
    limit(150),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as GpsDevice));
    },
    (err) => {
      console.warn('gps_devices listener fallback:', err);
      onData([]);
    },
  );
}

export function subscribeLiveLocations(
  businessId: string,
  onData: (items: LiveLocationRecord[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'live_locations'),
    where('businessId', '==', businessId),
    limit(150),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as LiveLocationRecord));
    },
    (err) => {
      console.warn('live_locations listener fallback:', err);
      onData([]);
    },
  );
}

export function subscribeSecurityAuditLogs(
  businessId: string,
  onData: (items: SecurityAuditLogRecord[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'security_audit_logs'),
    where('businessId', '==', businessId),
    limit(80),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as SecurityAuditLogRecord)
        .sort((a, b) => (b.timestampUtc || '').localeCompare(a.timestampUtc || ''));
      onData(items);
    },
    (err) => {
      console.warn('security_audit_logs listener fallback:', err);
      onData([]);
    },
  );
}

export function subscribeMyTrackingInvites(
  uid: string,
  onData: (items: TrackingInvite[]) => void,
): Unsubscribe {
  if (!uid) {
    onData([]);
    return () => undefined;
  }
  const byInviter = new Map<string, TrackingInvite>();
  const byRecipient = new Map<string, TrackingInvite>();
  const emit = () => {
    const merged = new Map<string, TrackingInvite>();
    for (const [k, v] of byInviter) merged.set(k, v);
    for (const [k, v] of byRecipient) merged.set(k, v);
    onData(Array.from(merged.values()));
  };
  const u1 = onSnapshot(
    query(collection(db, 'tracking_invites'), where('inviterUid', '==', uid), limit(60)),
    (snap) => {
      byInviter.clear();
      snap.docs.forEach((d) => byInviter.set(d.id, d.data() as TrackingInvite));
      emit();
    },
    (err) => console.warn('tracking_invites (inviter) warning:', err),
  );
  const u2 = onSnapshot(
    query(collection(db, 'tracking_invites'), where('recipientUid', '==', uid), limit(60)),
    (snap) => {
      byRecipient.clear();
      snap.docs.forEach((d) => byRecipient.set(d.id, d.data() as TrackingInvite));
      emit();
    },
    (err) => console.warn('tracking_invites (recipient) warning:', err),
  );
  return () => {
    u1();
    u2();
  };
}

export function subscribeMyShipmentParticipants(
  uid: string,
  onData: (items: ShipmentParticipant[]) => void,
): Unsubscribe {
  if (!uid) {
    onData([]);
    return () => undefined;
  }
  const q = query(
    collection(db, 'shipment_participants'),
    where('uid', '==', uid),
    limit(100),
  );
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => d.data() as ShipmentParticipant)),
    (err) => {
      console.warn('shipment_participants warning:', err);
      onData([]);
    },
  );
}

// ---------------------------------------------------------------------------
// Personal Shipment Registration & Recipient Invite Workflow
// ---------------------------------------------------------------------------

export async function registerPersonalShipmentWithInvite(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  actorName: string;
  actorEmail?: string | null;
  existingShipments: Parameters<typeof createTrackedShipmentAtomic>[0]['existingShipments'];
  shipmentName?: string;
  cargoDescription: string;
  weightKg: number;
  origin: string;
  destination: string;
  originLat?: number;
  originLng?: number;
  destinationLat?: number;
  destinationLng?: number;
  senderName: string;
  senderPhone?: string;
  senderDialCode?: string;
  recipientName: string;
  recipientPhone?: string;
  recipientDialCode?: string;
  recipientEmail?: string;
  driverName?: string;
  assignedDriverEmail?: string;
  vehicleReg?: string;
  carrierName?: string;
  deliveryFee?: number;
  currency?: SupportedCurrency;
  scheduledDate: string;
  estimatedDeliveryDate?: string;
  recipientConfirmPin?: string;
  gpsConsentGranted: boolean;
  whatsappConsentGranted?: boolean;
  sendRecipientInvite: boolean;
  pickupLocation?: Parameters<typeof createTrackedShipmentAtomic>[0]['pickupLocation'];
  destinationLocation?: Parameters<typeof createTrackedShipmentAtomic>[0]['destinationLocation'];
  pickupContactName?: string;
  pickupContactPhone?: string;
  deliveryType?: Parameters<typeof createTrackedShipmentAtomic>[0]['deliveryType'];
  packageCount?: number;
  deliveryInstructions?: string;
  photoUrl?: string;
  requiresHub?: boolean;
  suggestedHubId?: string;
  hubOptional?: boolean;
}): Promise<{
  shipmentId: string;
  trackingCode: string;
  shareToken?: string;
  shareUrl?: string;
  inviteId?: string;
}> {
  const { shipmentId, trackingCode } = await createTrackedShipmentAtomic({
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    actorName: params.actorName,
    existingShipments: params.existingShipments,
    shipmentName: params.shipmentName,
    cargoDescription: params.cargoDescription,
    weightKg: params.weightKg,
    senderName: params.senderName,
    senderPhone: params.senderPhone,
    recipientName: params.recipientName,
    recipientPhone: params.recipientPhone,
    recipientEmail: params.recipientEmail,
    senderDialCode: params.senderDialCode,
    recipientDialCode: params.recipientDialCode,
    origin: params.origin,
    destination: params.destination,
    originLat: params.originLat,
    originLng: params.originLng,
    destinationLat: params.destinationLat,
    destinationLng: params.destinationLng,
    driverName: params.driverName,
    assignedDriverEmail: params.assignedDriverEmail,
    vehicleReg: params.vehicleReg,
    carrierName: params.carrierName,
    deliveryFee: params.deliveryFee ?? 0,
    currency: params.currency,
    scheduledDate: params.scheduledDate,
    estimatedDeliveryDate: params.estimatedDeliveryDate,
    recipientConfirmPin: params.recipientConfirmPin,
    gpsConsentGranted: params.gpsConsentGranted,
    whatsappConsentGranted: Boolean(params.whatsappConsentGranted),
    pickupLocation: params.pickupLocation,
    destinationLocation: params.destinationLocation,
    pickupContactName: params.pickupContactName,
    pickupContactPhone: params.pickupContactPhone,
    deliveryType: params.deliveryType,
    packageCount: params.packageCount,
    deliveryInstructions: params.deliveryInstructions,
    photoUrl: params.photoUrl,
    requiresHub: params.requiresHub,
    suggestedHubId: params.suggestedHubId,
    hubOptional: params.hubOptional,
    liveGpsEnabled: false,
    publishPublicTracking: true,
    shipmentType: 'personal',
    gpsPrivacyMode: 'authorized_only',
  });

  // Record sender participant document
  try {
    const senderParticipantId = `${shipmentId}_${params.actorUid}`;
    const batch = writeBatch(db);
    batch.set(doc(db, 'shipment_participants', senderParticipantId), {
      id: senderParticipantId,
      shipmentId,
      trackingCode,
      businessId: params.businessId,
      ownerId: params.ownerId,
      uid: params.actorUid,
      ...(params.actorEmail ? { email: params.actorEmail.toLowerCase() } : {}),
      ...(params.senderPhone ? { phone: params.senderPhone } : {}),
      displayName: params.senderName || params.actorName,
      role: 'sender',
      status: 'accepted',
      canViewLiveGps: true,
      canConfirmDelivery: false,
      invitedByUid: params.actorUid,
      acceptedAtIso: new Date().toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    let inviteId: string | undefined;
    if (params.sendRecipientInvite && params.recipientName.trim()) {
      inviteId = generateEntityId('tinv');
      const rawInviteSeed = `${trackingCode}:${shipmentId}:${Date.now()}:${Math.random()}`;
      const tokenHash = await computeSha256Hex(rawInviteSeed);
      const expiresAtIso = new Date(
        Date.now() + DEFAULT_ACCESS_TOKEN_TTL_HOURS * 3600 * 1000,
      ).toISOString();
      batch.set(doc(db, 'tracking_invites', inviteId), {
        id: inviteId,
        shipmentId,
        trackingCode,
        businessId: params.businessId,
        ownerId: params.ownerId,
        inviterUid: params.actorUid,
        inviterName: params.senderName || params.actorName,
        origin: params.origin,
        destination: params.destination,
        recipientName: params.recipientName.trim().slice(0, 120),
        ...(params.recipientEmail ? { recipientEmail: params.recipientEmail.trim().toLowerCase() } : {}),
        ...(params.recipientPhone ? { recipientPhone: params.recipientPhone.trim().slice(0, 40) } : {}),
        tokenHash,
        expiresAtIso,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (err) {
    // Non-fatal if offline; queue/main shipment is already saved safely
    console.warn('Participant/invite auxiliary write deferred:', err);
  }

  // Request time-limited share token from backend when online
  let shareToken: string | undefined;
  let shareUrl: string | undefined;
  try {
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      const tokRes = await createShareTokenApi({
        businessId: params.businessId,
        shipmentId,
        trackingCode,
        ttlHours: DEFAULT_ACCESS_TOKEN_TTL_HOURS,
      });
      shareToken = tokRes.shareToken;
      shareUrl = tokRes.shareUrl;
    }
  } catch {
    // Offline or fallback: milestone link without token still works safely
  }

  return {
    shipmentId,
    trackingCode,
    shareToken,
    shareUrl,
  };
}

export async function respondToTrackingInvite(params: {
  invite: TrackingInvite;
  decision: 'accepted' | 'declined';
  actorUid: string;
  actorName: string;
  actorEmail?: string | null;
}): Promise<void> {
  const { invite, decision, actorUid, actorName, actorEmail } = params;
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.update(doc(db, 'tracking_invites', invite.id), {
    status: decision,
    recipientUid: actorUid,
    respondedAtIso: nowIso,
    respondedByUid: actorUid,
    updatedAt: serverTimestamp(),
  });

  if (decision === 'accepted') {
    const participantId = `${invite.shipmentId}_${actorUid}`;
    batch.set(doc(db, 'shipment_participants', participantId), {
      id: participantId,
      shipmentId: invite.shipmentId,
      trackingCode: invite.trackingCode,
      businessId: invite.businessId,
      ownerId: invite.ownerId,
      uid: actorUid,
      ...(actorEmail ? { email: actorEmail.toLowerCase() } : {}),
      displayName: actorName || invite.recipientName,
      role: 'recipient',
      status: 'accepted',
      canViewLiveGps: true,
      canConfirmDelivery: true,
      invitedByUid: invite.inviterUid,
      acceptedAtIso: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tracking_invites/${invite.id}`);
  }
}

// ---------------------------------------------------------------------------
// Backend Gateway & Security API Wrappers
// ---------------------------------------------------------------------------

export async function connectGpsProviderApi(params: {
  businessId: string;
  name: string;
  adapter: GpsAdapterKey;
  authMode: 'bearer_token' | 'hmac_sha256';
  apiEndpoint?: string;
}): Promise<{ provider: GpsProvider; webhookUrl: string; oneTimeSecret: string }> {
  const token = await getCallerToken();
  const res = await fetch('/api/gps/providers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    provider?: GpsProvider;
    webhookUrl?: string;
    oneTimeSecret?: string;
    error?: string;
  };
  if (!res.ok || !data.provider || !data.oneTimeSecret) {
    throw new Error(data.error || 'Unable to connect GPS provider.');
  }
  return {
    provider: data.provider,
    webhookUrl: data.webhookUrl || `/api/gps/ingest/${params.adapter}`,
    oneTimeSecret: data.oneTimeSecret,
  };
}

export async function registerGpsDeviceApi(params: {
  businessId: string;
  providerId?: string;
  adapter: GpsAdapterKey;
  deviceName: string;
  hardwareImeiOrSerial: string;
  assignedVehicleId?: string;
  assignedVehicleReg?: string;
}): Promise<{ device: GpsDevice; webhookUrl: string; oneTimeIngestToken: string }> {
  const token = await getCallerToken();
  const res = await fetch('/api/gps/devices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    device?: GpsDevice;
    webhookUrl?: string;
    oneTimeIngestToken?: string;
    error?: string;
  };
  if (!res.ok || !data.device || !data.oneTimeIngestToken) {
    throw new Error(data.error || 'Unable to register GPS hardware device.');
  }
  return {
    device: data.device,
    webhookUrl: data.webhookUrl || `/api/gps/ingest/${params.adapter}`,
    oneTimeIngestToken: data.oneTimeIngestToken,
  };
}

export async function assignGpsDeviceToVehicleApi(params: {
  businessId: string;
  deviceId: string;
  vehicleId: string;
  vehicleReg: string;
}): Promise<void> {
  const token = await getCallerToken();
  const res = await fetch(`/api/gps/devices/${encodeURIComponent(params.deviceId)}/assign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      businessId: params.businessId,
      vehicleId: params.vehicleId,
      vehicleReg: params.vehicleReg,
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Unable to assign GPS device to vehicle.');
  }
}

export async function disconnectGpsDeviceApi(params: {
  businessId: string;
  deviceId: string;
  reason?: string;
}): Promise<void> {
  const token = await getCallerToken();
  const res = await fetch(`/api/gps/devices/${encodeURIComponent(params.deviceId)}/disconnect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ businessId: params.businessId, reason: params.reason }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Unable to disconnect GPS device.');
  }
}

export async function createShareTokenApi(params: {
  businessId: string;
  shipmentId: string;
  trackingCode: string;
  ttlHours?: number;
}): Promise<{ permissionId: string; shareToken: string; shareUrl: string; expiresAtIso: string }> {
  const token = await getCallerToken();
  const res = await fetch('/api/track/share-token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    permissionId?: string;
    shareToken?: string;
    shareUrl?: string;
    expiresAtIso?: string;
    error?: string;
  };
  if (!res.ok || !data.shareToken || !data.shareUrl || !data.expiresAtIso) {
    throw new Error(data.error || 'Unable to generate secure tracking link.');
  }
  return {
    permissionId: data.permissionId || '',
    shareToken: data.shareToken,
    shareUrl: data.shareUrl,
    expiresAtIso: data.expiresAtIso,
  };
}

export async function verifyTrackingAccessApi(params: {
  trackingCode: string;
  token?: string;
}): Promise<{
  liveGpsAuthorized: boolean;
  reason: string;
  privacyProtected: boolean;
  connectionStatus?: 'live' | 'stale' | 'offline' | 'unauthorized';
  gpsAgeSeconds?: number | null;
  liveLocation?: LiveLocationRecord | null;
}> {
  let idToken: string | null = null;
  try {
    idToken = auth.currentUser ? await auth.currentUser.getIdToken() : null;
  } catch {
    idToken = null;
  }
  const res = await fetch('/api/track/access', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    liveGpsAuthorized?: boolean;
    reason?: string;
    privacyProtected?: boolean;
    connectionStatus?: 'live' | 'stale' | 'offline' | 'unauthorized';
    gpsAgeSeconds?: number | null;
    liveLocation?: LiveLocationRecord | null;
  };
  return {
    liveGpsAuthorized: Boolean(data.liveGpsAuthorized),
    reason: data.reason || (res.status === 403 ? 'expired_or_revoked' : 'unauthorized_bare_code'),
    privacyProtected: data.privacyProtected ?? !data.liveGpsAuthorized,
    connectionStatus: data.connectionStatus,
    gpsAgeSeconds: data.gpsAgeSeconds ?? null,
    liveLocation: data.liveLocation ?? null,
  };
}

export async function revokeTrackingAccessApi(params: {
  businessId: string;
  shipmentId: string;
  trackingCode: string;
  permissionId?: string;
  inviteId?: string;
  revokeDriverConsent?: boolean;
  reason?: string;
}): Promise<void> {
  const token = await getCallerToken();
  const res = await fetch('/api/track/permissions/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Unable to revoke tracking permission.');
  }
}

export async function sendDriverHeartbeatApi(params: {
  businessId: string;
  shipmentId?: string;
  vehicleId?: string;
  tripId?: string;
  lat: number;
  lng: number;
  speedKmh?: number;
  headingDeg?: number;
  accuracyMeters?: number;
  batteryPct?: number;
  gpsConsentGranted: boolean;
}): Promise<{ ok: boolean; signalHealth: string; operationalStatus: string }> {
  const token = await getCallerToken();
  const res = await fetch('/api/track/driver-heartbeat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    signalHealth?: string;
    operationalStatus?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Driver telemetry verification failed.');
  }
  return {
    ok: Boolean(data.ok),
    signalHealth: data.signalHealth || 'live',
    operationalStatus: data.operationalStatus || 'moving',
  };
}

export function subscribeGeofences(
  businessId: string,
  onData: (items: GeofenceZone[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'geofences'),
    where('businessId', '==', businessId),
    limit(60),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as GeofenceZone));
    },
    (err) => {
      console.warn('geofences listener fallback:', err);
      onData([]);
    },
  );
}

export async function createGeofenceApi(params: {
  businessId: string;
  name: string;
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  alertOnEntry?: boolean;
  alertOnExit?: boolean;
  corridorOriginLat?: number;
  corridorOriginLng?: number;
  corridorDestLat?: number;
  corridorDestLng?: number;
  maxRouteDeviationMeters?: number;
}): Promise<GeofenceZone> {
  const token = await getCallerToken();
  const res = await fetch('/api/gps/geofences', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    geofence?: GeofenceZone;
    error?: string;
  };
  if (!res.ok || !data.geofence) {
    throw new Error(data.error || 'Unable to create geofence rule.');
  }
  return data.geofence;
}

export async function deleteGeofenceApi(params: {
  businessId: string;
  geofenceId: string;
}): Promise<void> {
  const token = await getCallerToken();
  const res = await fetch(
    `/api/gps/geofences/${encodeURIComponent(params.geofenceId)}?businessId=${encodeURIComponent(params.businessId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Unable to delete geofence rule.');
  }
}

export interface RouteHistoryPoint {
  lat: number;
  lng: number;
  speedKmh?: number;
  headingDeg?: number;
  gnssConstellation?: string;
  satellitesCount?: number;
  sourceType?: string;
  timestampUtc: string;
}

export async function fetchRouteHistoryApi(params: {
  entityId: string;
  businessId: string;
  limit?: number;
}): Promise<RouteHistoryPoint[]> {
  const token = await getCallerToken();
  const q = new URLSearchParams({
    businessId: params.businessId,
    limit: String(params.limit ?? 150),
  });
  const res = await fetch(
    `/api/gps/history/${encodeURIComponent(params.entityId)}?${q.toString()}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  const data = (await res.json().catch(() => ({}))) as {
    points?: RouteHistoryPoint[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to fetch route history.');
  }
  return Array.isArray(data.points) ? data.points : [];
}

export async function requestLogisticsAiIntelligenceApi(params: {
  businessId: string;
  reportType: LogisticsAiReportType;
  language?: string;
  trackingCode?: string;
  vehicleId?: string;
}): Promise<LogisticsAiAnalysisResult> {
  const token = await getCallerToken();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 28_000);
  let res: Response;
  try {
    res = await fetch('/api/ai/logistics-intelligence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(params),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Logistics AI request timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  const rawText = await res.text().catch(() => '');
  let data: (Partial<LogisticsAiAnalysisResult> & { error?: string }) = {};
  if (rawText) {
    try {
      data = JSON.parse(rawText) as typeof data;
    } catch {
      data = {};
    }
  }
  if (!res.ok || !data.summary) {
    if (res.headers.get('x-vercel-error') || rawText.includes('FUNCTION_INVOCATION_FAILED')) {
      throw new Error('AI server encountered a deployment error. Please try again shortly.');
    }
    throw new Error(data.error || 'Unable to generate logistics intelligence.');
  }
  return data as LogisticsAiAnalysisResult;
}

export async function notifyDriverConsentRequestApi(params: {
  businessId: string;
  shipmentId: string;
  trackingCode?: string;
  ownerBusinessName?: string;
  language?: string;
  reason?: string;
}): Promise<{
  ok: boolean;
  inAppSaved: boolean;
  pushSentCount: number;
  pushFailedCount: number;
  driverTokenCount: number;
  pushConfigured: boolean;
  notificationId?: string;
  error?: string;
}> {
  const token = await getCallerToken();
  const res = await fetch('/api/track/notify-driver-consent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    inAppSaved?: boolean;
    pushSentCount?: number;
    pushFailedCount?: number;
    driverTokenCount?: number;
    pushConfigured?: boolean;
    notificationId?: string;
    error?: string;
  };
  return {
    ok: Boolean(res.ok && data.ok),
    inAppSaved: Boolean(data.inAppSaved),
    pushSentCount: Number(data.pushSentCount || 0),
    pushFailedCount: Number(data.pushFailedCount || 0),
    driverTokenCount: Number(data.driverTokenCount || 0),
    pushConfigured: Boolean(data.pushConfigured),
    notificationId: data.notificationId,
    error: !res.ok ? data.error || 'Unable to notify driver.' : undefined,
  };
}

export async function notifyOwnerConsentDecisionApi(params: {
  shipmentId: string;
  decision: 'accepted' | 'declined' | 'revoked';
  driverName?: string;
  language?: string;
}): Promise<{
  ok: boolean;
  pushSentCount: number;
  pushConfigured: boolean;
}> {
  const token = await getCallerToken();
  const res = await fetch('/api/track/notify-owner-consent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    pushSentCount?: number;
    pushConfigured?: boolean;
  };
  return {
    ok: Boolean(res.ok && data.ok),
    pushSentCount: Number(data.pushSentCount || 0),
    pushConfigured: Boolean(data.pushConfigured),
  };
}
