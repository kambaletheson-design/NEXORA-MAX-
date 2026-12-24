import type {
  CompanyBranch,
  DeliveryTrackingLog,
  FleetFuelExpense,
  MaintenanceReminder,
  NxShipmentStatus,
  PublicShipmentEvent,
  PublicShipmentRecord,
  Shipment,
  ShipmentEvent,
  ShipmentStatus,
  TrackingPlanConfig,
  TrackingPlanTier,
  TrackingSettings,
  Vehicle,
  VehicleOperationalStatus,
  VehicleTrip,
} from '../src/types/domain.js';

export interface NxStatusMeta {
  code: NxShipmentStatus;
  stage: number;
  enLabel: string;
  swLabel: string;
  frLabel: string;
  group: 'pending' | 'transit' | 'delivered' | 'exception';
}

export const NX_SHIPMENT_STATUS_LIST: NxStatusMeta[] = [
  { code: 'shipment_created', stage: 1, enLabel: 'Created', swLabel: 'Mzigo Umeundwa', frLabel: 'Créé', group: 'pending' },
  { code: 'awaiting_pickup', stage: 2, enLabel: 'Awaiting Pickup', swLabel: 'Inasubiri Kuchukuliwa', frLabel: 'En attente de collecte', group: 'pending' },
  { code: 'package_received', stage: 3, enLabel: 'Package Received', swLabel: 'Kifurushi Kimepokelewa', frLabel: 'Colis reçu', group: 'pending' },
  { code: 'processing', stage: 4, enLabel: 'Processing', swLabel: 'Inachakatwa', frLabel: 'En traitement', group: 'pending' },
  { code: 'at_origin_warehouse', stage: 5, enLabel: 'At Origin Warehouse', swLabel: 'Ghala la Mwanzo', frLabel: 'À l’entrepôt d’origine', group: 'pending' },
  { code: 'picked_up', stage: 6, enLabel: 'Picked Up', swLabel: 'Imechukuliwa', frLabel: 'Collecté', group: 'transit' },
  { code: 'dispatched', stage: 7, enLabel: 'Dispatched', swLabel: 'Imetumwa', frLabel: 'Expédié', group: 'transit' },
  { code: 'in_transit', stage: 8, enLabel: 'In Transit', swLabel: 'Safarini', frLabel: 'En transit', group: 'transit' },
  { code: 'at_checkpoint', stage: 9, enLabel: 'At Checkpoint', swLabel: 'Kituo cha Ukaguzi', frLabel: 'Au point de contrôle', group: 'transit' },
  { code: 'arrived_at_facility', stage: 10, enLabel: 'Arrived at Transit Facility', swLabel: 'Imefika Kituo cha Mpito', frLabel: 'Arrivé au centre de transit', group: 'transit' },
  { code: 'out_for_delivery', stage: 11, enLabel: 'Out for Delivery', swLabel: 'Inapelekwa kwa Mpokeaji', frLabel: 'En cours de livraison', group: 'transit' },
  { code: 'delivered', stage: 12, enLabel: 'Delivered', swLabel: 'Imefikishwa', frLabel: 'Livré', group: 'delivered' },
  { code: 'delivery_attempt_failed', stage: 13, enLabel: 'Delivery Attempt Failed', swLabel: 'Jaribio la Uwasilishaji Limeshindwa', frLabel: 'Tentative de livraison échouée', group: 'exception' },
  { code: 'delayed', stage: 14, enLabel: 'Delayed', swLabel: 'Imecheleweshwa', frLabel: 'Retardé', group: 'exception' },
  { code: 'returned', stage: 15, enLabel: 'Returned', swLabel: 'Imerudishwa', frLabel: 'Retourné', group: 'exception' },
  { code: 'cancelled', stage: 16, enLabel: 'Cancelled', swLabel: 'Imeghairiwa', frLabel: 'Annulé', group: 'exception' },
];

export const NX_MILESTONE_NOTIFICATION_STATUSES = new Set<NxShipmentStatus>([
  'shipment_created',
  'awaiting_pickup',
  'picked_up',
  'dispatched',
  'in_transit',
  'at_checkpoint',
  'arrived_at_facility',
  'delayed',
  'out_for_delivery',
  'delivered',
  'cancelled',
]);

export const DEFAULT_GPS_STALE_THRESHOLD_SEC = 300; // 5 minutes

export const DEFAULT_TRACKING_PLANS: TrackingPlanConfig[] = [
  {
    id: 'FREE',
    tier: 'FREE',
    name: 'Free Track',
    monthlyUsd: 0,
    perVehicleMonthlyUsd: 0,
    includedVehicles: 2,
    maxVehicles: 2,
    maxMonthlyShipments: 50,
    liveGpsAllowed: false,
    carrierIntegrationAllowed: false,
    qrScannerAllowed: true,
    podAllowed: true,
    paymentCollectionEnabled: false,
    description: 'Core tracking numbers, QR labels, 12-stage timeline & public tracking portal.',
  },
  {
    id: 'PRO',
    tier: 'PRO',
    name: 'Pro Track',
    monthlyUsd: 29,
    perVehicleMonthlyUsd: 8,
    includedVehicles: 5,
    maxVehicles: 25,
    maxMonthlyShipments: 500,
    liveGpsAllowed: true,
    carrierIntegrationAllowed: true,
    qrScannerAllowed: true,
    podAllowed: true,
    paymentCollectionEnabled: false,
    description: 'Consented live GPS vehicle tracking, POD signature/photo capture & notifications.',
  },
  {
    id: 'BUSINESS',
    tier: 'BUSINESS',
    name: 'Business Fleet',
    monthlyUsd: 79,
    perVehicleMonthlyUsd: 6,
    includedVehicles: 15,
    maxVehicles: 150,
    maxMonthlyShipments: 5000,
    liveGpsAllowed: true,
    carrierIntegrationAllowed: true,
    qrScannerAllowed: true,
    podAllowed: true,
    paymentCollectionEnabled: false,
    description: 'Multi-driver delivery dispatch, carrier integrations & high-volume fleet analytics.',
  },
  {
    id: 'ENTERPRISE',
    tier: 'ENTERPRISE',
    name: 'Enterprise Global',
    monthlyUsd: 199,
    perVehicleMonthlyUsd: 4,
    includedVehicles: 50,
    maxVehicles: 2000,
    maxMonthlyShipments: 100000,
    liveGpsAllowed: true,
    carrierIntegrationAllowed: true,
    qrScannerAllowed: true,
    podAllowed: true,
    paymentCollectionEnabled: false,
    description: 'International corridor SLA, unlimited fleet capacity & custom carrier API workflows.',
  },
];

export function normalizeShipmentStatus(status: ShipmentStatus | string | undefined): NxShipmentStatus {
  if (status === 'pending') return 'shipment_created';
  const match = NX_SHIPMENT_STATUS_LIST.find((s) => s.code === status);
  return match ? match.code : 'shipment_created';
}

export function getStatusMeta(status: ShipmentStatus | string | undefined): NxStatusMeta {
  const normalized = normalizeShipmentStatus(status);
  return NX_SHIPMENT_STATUS_LIST.find((s) => s.code === normalized) || NX_SHIPMENT_STATUS_LIST[0];
}

export function getLocalizedStatusLabel(
  meta: NxStatusMeta,
  language: string | undefined,
): string {
  const base = (language || '').split('-')[0].toLowerCase();
  if (base === 'sw') return meta.swLabel;
  if (base === 'fr') return meta.frLabel;
  return meta.enLabel;
}

export function isTerminalShipmentStatus(status: ShipmentStatus | string | undefined): boolean {
  const normalized = normalizeShipmentStatus(status);
  return normalized === 'delivered' || normalized === 'cancelled' || normalized === 'returned';
}

const TRACKING_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateCryptographicToken(length: number): string {
  const bytes = new Uint8Array(length);
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes);
  } else {
    throw new Error('Secure Web Crypto API is required to generate non-guessable tracking references.');
  }
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += TRACKING_CODE_ALPHABET[bytes[i] % TRACKING_CODE_ALPHABET.length];
  }
  return out;
}

export const SERVER_TRACKING_CODE_SUFFIX_LENGTH = 6;

/**
 * Generates unique, non-guessable NEXORA TRACK numbers formatted as
 * NXR-YYYY-XXXXXX (6 or 10 unambiguous alphanumeric characters).
 * Default remains 10 for backwards compatibility; server-side creation uses 6 (e.g. NXR-2026-8K92PL).
 */
export function generateNxTrackingNumber(
  existingCodes: string[] = [],
  year: number = new Date().getFullYear(),
  suffixLength: number = 10,
): string {
  const safeLen = Math.max(6, Math.min(12, Math.floor(suffixLength)));
  const prefix = `NXR-${year}-`;
  const existingSet = new Set(existingCodes.map((c) => c.trim().toUpperCase()));

  for (let attempt = 0; attempt < 25; attempt += 1) {
    const candidate = `${prefix}${generateCryptographicToken(safeLen)}`;
    if (!existingSet.has(candidate)) {
      return candidate;
    }
  }
  return `${prefix}${generateCryptographicToken(Math.min(12, safeLen + 2))}`;
}

/**
 * Extracts a clean uppercase tracking code from a scanned QR value, URL, or manual input.
 */
export function extractTrackingCodeFromInput(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';

  // Support URLs like https://host/track/NXR-2026-000001 or /track/NXR-2026-000001?foo=bar
  const trackRouteMatch = trimmed.match(/\/track\/([a-zA-Z0-9_-]{2,64})/i);
  if (trackRouteMatch && trackRouteMatch[1]) {
    return trackRouteMatch[1].toUpperCase();
  }

  // Support JSON QR payload fallback { "trackingCode": "NXR-..." }
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { trackingCode?: string; trackingNumber?: string };
      const code = String(parsed.trackingCode || parsed.trackingNumber || '').trim();
      if (/^[a-zA-Z0-9_-]{2,64}$/.test(code)) {
        return code.toUpperCase();
      }
    } catch {
      // ignore invalid JSON
    }
  }

  const sanitized = trimmed.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return sanitized.toUpperCase();
}

/**
 * Strictly validates tracking codes (e.g. NXR-2026-000001, NXR-2026-00125, or valid alphanumeric tracking IDs).
 */
export function isValidTrackingCodeFormat(code: string): boolean {
  const clean = (code || '').trim().toUpperCase();
  if (!clean || clean.length < 5 || clean.length > 40) return false;
  if (clean.startsWith('NXR-')) {
    return /^NXR-\d{4}-[A-Z0-9]{3,12}$/.test(clean);
  }
  return /^[A-Z0-9][A-Z0-9_-]{4,38}[A-Z0-9]$/.test(clean);
}

export interface TransitionCheckResult {
  allowed: boolean;
  reason?: string;
}

export function canTransitionShipmentStatus(params: {
  currentStatus: ShipmentStatus;
  nextStatus: NxShipmentStatus;
  lastEventStatus?: NxShipmentStatus;
  lastEventLocation?: string;
  nextLocation?: string;
}): TransitionCheckResult {
  const currentNorm = normalizeShipmentStatus(params.currentStatus);
  if (currentNorm === 'delivered') {
    return {
      allowed: false,
      reason: 'Delivered shipments are finalized and cannot be modified or cancelled.',
    };
  }
  if (currentNorm === 'cancelled') {
    return {
      allowed: false,
      reason: 'Cancelled shipments are permanently closed and cannot be resumed or delivered.',
    };
  }
  if (currentNorm === 'returned') {
    return {
      allowed: false,
      reason: 'Returned shipments are finalized and locked against further status updates.',
    };
  }
  const cleanNextLoc = (params.nextLocation || '').trim().toLowerCase();
  const cleanPrevLoc = (params.lastEventLocation || '').trim().toLowerCase();
  if (
    params.lastEventStatus === params.nextStatus &&
    cleanNextLoc &&
    cleanPrevLoc &&
    cleanNextLoc === cleanPrevLoc
  ) {
    return {
      allowed: false,
      reason: 'Duplicate status update blocked: this checkpoint status and location were already recorded.',
    };
  }
  return { allowed: true };
}

export interface GpsFreshnessEvaluation {
  isLive: boolean;
  ageSeconds: number | null;
  reason: 'active' | 'disabled' | 'no_consent' | 'missing' | 'stale';
}

/**
 * Evaluates whether live GPS coordinates are actively shared, consented, and fresh.
 * Never reports stale/outdated or non-consented coordinates as live.
 */
export function evaluateGpsSignal(params: {
  liveGpsEnabled?: boolean;
  gpsConsentGranted?: boolean;
  lastGpsUpdateAt?: string | null;
  hasCurrentCoords?: boolean;
  nowMs?: number;
  staleThresholdSec?: number;
}): GpsFreshnessEvaluation {
  if (!params.gpsConsentGranted) {
    return { isLive: false, ageSeconds: null, reason: 'no_consent' };
  }
  if (!params.liveGpsEnabled) {
    return { isLive: false, ageSeconds: null, reason: 'disabled' };
  }
  if (!params.hasCurrentCoords || !params.lastGpsUpdateAt) {
    return { isLive: false, ageSeconds: null, reason: 'missing' };
  }
  const tsMs = Date.parse(params.lastGpsUpdateAt);
  if (Number.isNaN(tsMs)) {
    return { isLive: false, ageSeconds: null, reason: 'missing' };
  }
  const nowMs = params.nowMs ?? Date.now();
  const ageSeconds = Math.max(0, Math.round((nowMs - tsMs) / 1000));
  const maxSec = params.staleThresholdSec ?? DEFAULT_GPS_STALE_THRESHOLD_SEC;
  if (ageSeconds > maxSec) {
    return { isLive: false, ageSeconds, reason: 'stale' };
  }
  return { isLive: true, ageSeconds, reason: 'active' };
}

/**
 * Strips all private customer, sender, recipient, financial, and internal actor PII
 * before writing or rendering a PublicShipmentRecord.
 */
export function sanitizePublicShipmentRecord(params: {
  shipment: Shipment;
  events: ShipmentEvent[];
  trackingLogs?: DeliveryTrackingLog[];
  nowMs?: number;
  staleThresholdSec?: number;
  allowPublicLiveGps?: boolean;
}): PublicShipmentRecord {
  const { shipment, events } = params;
  const normalizedStatus = normalizeShipmentStatus(shipment.status);
  const sortedEvents = [...events]
    .sort((a, b) => a.timestampIso.localeCompare(b.timestampIso))
    .slice(-25);

  const publicEvents: PublicShipmentEvent[] = sortedEvents.map((ev) => {
    const cleanLoc = ev.location.trim().slice(0, 120);
    const safeDesc =
      ev.source === 'pod'
        ? `Delivered — Proof of Delivery verified at ${cleanLoc}`.slice(0, 240)
        : ev.description.trim().slice(0, 240);
    return {
      status: normalizeShipmentStatus(ev.status),
      location: cleanLoc,
      description: safeDesc,
      timestampIso: ev.timestampIso,
    };
  });

  const latestEv = publicEvents[publicEvents.length - 1];
  const latestLocation =
    (shipment.latestLocation || latestEv?.location || shipment.origin || '').trim().slice(0, 120);

  const consentInactive =
    shipment.driverConsentStatus === 'pending' ||
    shipment.driverConsentStatus === 'declined' ||
    shipment.driverConsentStatus === 'revoked' ||
    !shipment.gpsConsentGranted;

  const isPrivacyLocked =
    shipment.gpsPrivacyMode !== 'public_with_consent' ||
    params.allowPublicLiveGps === false ||
    isTerminalShipmentStatus(normalizedStatus) ||
    consentInactive;

  const hasCoords = typeof shipment.currentLat === 'number' && typeof shipment.currentLng === 'number';
  const gpsEval = evaluateGpsSignal({
    liveGpsEnabled: consentInactive ? false : shipment.liveGpsEnabled,
    gpsConsentGranted: consentInactive ? false : shipment.gpsConsentGranted,
    lastGpsUpdateAt: shipment.lastGpsUpdateAt,
    hasCurrentCoords: hasCoords,
    nowMs: params.nowMs,
    staleThresholdSec: params.staleThresholdSec,
  });

  const gpsAccuracyLost =
    typeof shipment.gpsAccuracyMeters === 'number' && shipment.gpsAccuracyMeters > 250;

  const record: PublicShipmentRecord = {
    trackingCode: shipment.trackingCode.trim().toUpperCase(),
    shipmentId: shipment.id,
    status: normalizedStatus,
    origin: shipment.origin.trim().slice(0, 120),
    destination: shipment.destination.trim().slice(0, 120),
    latestLocation: latestLocation || shipment.origin.trim().slice(0, 120),
    events: publicEvents,
    liveGpsActive: isPrivacyLocked ? false : gpsEval.isLive && !gpsAccuracyLost,
    gpsAccessRequiresAuthorization: isPrivacyLocked,
    gpsSignalHealth: !gpsEval.isLive ? 'offline' : gpsAccuracyLost ? 'gps_signal_lost' : 'live',
    updatedAtIso: new Date(params.nowMs ?? Date.now()).toISOString(),
  };

  if (shipment.estimatedDeliveryDate) {
    record.estimatedDeliveryDate = shipment.estimatedDeliveryDate.slice(0, 32);
  }
  if (shipment.carrierName) {
    record.carrierName = shipment.carrierName.slice(0, 120);
  }
  if (shipment.externalTrackingNumber) {
    record.externalTrackingNumber = shipment.externalTrackingNumber.slice(0, 80);
  }
  if (typeof shipment.originLat === 'number' && typeof shipment.originLng === 'number') {
    record.originLat = shipment.originLat;
    record.originLng = shipment.originLng;
  }
  if (typeof shipment.destinationLat === 'number' && typeof shipment.destinationLng === 'number') {
    record.destinationLat = shipment.destinationLat;
    record.destinationLng = shipment.destinationLng;
  }
  if (!isPrivacyLocked && hasCoords && shipment.gpsConsentGranted) {
    record.currentLat = shipment.currentLat;
    record.currentLng = shipment.currentLng;
    if (shipment.lastGpsUpdateAt) {
      record.lastGpsUpdateAt = shipment.lastGpsUpdateAt;
    }
    if (
      gpsEval.isLive &&
      typeof shipment.gpsSpeedKmh === 'number' &&
      Number.isFinite(shipment.gpsSpeedKmh) &&
      shipment.gpsSpeedKmh >= 0 &&
      shipment.gpsSpeedKmh <= 250
    ) {
      record.gpsSpeedKmh = Math.round(shipment.gpsSpeedKmh * 10) / 10;
    }
  }
  if (shipment.deliveredAt || shipment.proofOfDelivery?.deliveredAt) {
    record.deliveredAt = (shipment.deliveredAt || shipment.proofOfDelivery?.deliveredAt || '').slice(0, 32);
  }
  record.vehicleOperationalStatus = deriveVehicleOperationalStatus({
    shipmentStatus: normalizedStatus,
    liveGpsEnabled: isPrivacyLocked ? false : shipment.liveGpsEnabled,
    gpsConsentGranted: consentInactive ? false : shipment.gpsConsentGranted,
    lastGpsUpdateAt: isPrivacyLocked ? undefined : shipment.lastGpsUpdateAt,
    hasCurrentCoords: isPrivacyLocked ? false : hasCoords,
    speedKmh: isPrivacyLocked ? undefined : shipment.gpsSpeedKmh,
    accuracyMeters: isPrivacyLocked ? undefined : shipment.gpsAccuracyMeters,
    nowMs: params.nowMs,
    staleThresholdSec: params.staleThresholdSec,
  });
  if (shipment.customerConfirmedAt) {
    record.customerConfirmed = true;
    record.customerConfirmedAt = shipment.customerConfirmedAt.slice(0, 40);
  }
  if (shipment.deliveryType) {
    record.deliveryType = shipment.deliveryType;
  }
  if (shipment.pickupLocation?.countryCode && shipment.pickupLocation?.region) {
    const parts = [
      shipment.pickupLocation.city || shipment.pickupLocation.district,
      shipment.pickupLocation.region,
      shipment.pickupLocation.countryName || shipment.pickupLocation.countryCode,
    ]
      .filter(Boolean)
      .map((v) => String(v).trim());
    record.pickupSummary = Array.from(new Set(parts)).join(', ').slice(0, 120);
  }
  if (shipment.destinationLocation?.countryCode && shipment.destinationLocation?.region) {
    const parts = [
      shipment.destinationLocation.city || shipment.destinationLocation.district,
      shipment.destinationLocation.region,
      shipment.destinationLocation.countryName || shipment.destinationLocation.countryCode,
    ]
      .filter(Boolean)
      .map((v) => String(v).trim());
    record.destinationSummary = Array.from(new Set(parts)).join(', ').slice(0, 120);
  }
  if (typeof shipment.hubOptional === 'boolean') {
    record.hubOptional = shipment.hubOptional;
  }

  return record;
}

export interface ReliableEtaEstimate {
  available: boolean;
  etaIso?: string;
  remainingKm?: number;
  durationMinutes?: number;
  speedKmh?: number;
  reason:
    | 'reliable'
    | 'terminal'
    | 'no_destination_coords'
    | 'no_live_gps'
    | 'stale_gps'
    | 'insufficient_speed';
}

function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Computes an Estimated Time of Arrival ONLY when live consented GPS, destination
 * coordinates, non-terminal transit status, and reliable observed vehicle speed exist.
 * Never fabricates or guesses an ETA when routing/GPS evidence is missing or stale.
 */
export function computeReliableEtaEstimate(params: {
  status: ShipmentStatus | string | undefined;
  liveGpsActive?: boolean;
  lastGpsUpdateAt?: string | null;
  currentLat?: number;
  currentLng?: number;
  destinationLat?: number;
  destinationLng?: number;
  speedKmh?: number;
  nowMs?: number;
  staleThresholdSec?: number;
}): ReliableEtaEstimate {
  if (isTerminalShipmentStatus(params.status)) {
    return { available: false, reason: 'terminal' };
  }
  if (
    typeof params.destinationLat !== 'number' ||
    typeof params.destinationLng !== 'number' ||
    !Number.isFinite(params.destinationLat) ||
    !Number.isFinite(params.destinationLng)
  ) {
    return { available: false, reason: 'no_destination_coords' };
  }
  const hasCurrent =
    typeof params.currentLat === 'number' &&
    typeof params.currentLng === 'number' &&
    Number.isFinite(params.currentLat) &&
    Number.isFinite(params.currentLng);

  const gpsEval = evaluateGpsSignal({
    liveGpsEnabled: Boolean(params.liveGpsActive),
    gpsConsentGranted: Boolean(params.liveGpsActive || params.lastGpsUpdateAt),
    lastGpsUpdateAt: params.lastGpsUpdateAt,
    hasCurrentCoords: hasCurrent,
    nowMs: params.nowMs,
    staleThresholdSec: params.staleThresholdSec,
  });

  if (!gpsEval.isLive) {
    return {
      available: false,
      reason: gpsEval.reason === 'stale' ? 'stale_gps' : 'no_live_gps',
    };
  }

  const remainingKm = Number(
    haversineDistanceKm(
      params.currentLat as number,
      params.currentLng as number,
      params.destinationLat,
      params.destinationLng,
    ).toFixed(1),
  );

  const observedSpeed = params.speedKmh;
  if (
    typeof observedSpeed !== 'number' ||
    !Number.isFinite(observedSpeed) ||
    observedSpeed < 5 ||
    observedSpeed > 140
  ) {
    return {
      available: false,
      remainingKm,
      reason: 'insufficient_speed',
    };
  }

  // Apply realistic 1.25x road-winding factor over straight-line Haversine distance
  const effectiveRoadKm = remainingKm * 1.25;
  const durationMinutes = Math.max(1, Math.round((effectiveRoadKm / observedSpeed) * 60));
  const baseMs = params.nowMs ?? Date.now();
  const etaIso = new Date(baseMs + durationMinutes * 60_000).toISOString();

  return {
    available: true,
    etaIso,
    remainingKm,
    durationMinutes,
    speedKmh: Math.round(observedSpeed),
    reason: 'reliable',
  };
}

export const TYPICAL_FREIGHT_SPEED_KMH = 55;

export interface RouteEtaCountdownEstimate {
  available: boolean;
  mode?: 'live_observed' | 'typical_corridor';
  basisPoint?: 'current' | 'origin';
  remainingKm?: number;
  effectiveRoadKm?: number;
  speedKmh?: number;
  durationMinutes?: number;
  baseAtIso?: string;
  etaIso?: string;
  reason: 'ready' | 'terminal' | 'no_routing_data';
}

function isValidLatLng(lat: unknown, lng: unknown): boolean {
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

/**
 * Computes a dynamic Estimated Arrival countdown target whenever genuine routing coordinates
 * exist (destination + live/recorded current position OR origin corridor coordinates).
 * Uses live observed GPS speed when available and live; otherwise falls back cleanly to a
 * transparent typical freight speed (55 km/h default). Never invents missing coordinates.
 */
export function computeRouteEtaCountdown(params: {
  status: ShipmentStatus | string | undefined;
  liveGpsActive?: boolean;
  lastGpsUpdateAt?: string | null;
  currentLat?: number;
  currentLng?: number;
  originLat?: number;
  originLng?: number;
  destinationLat?: number;
  destinationLng?: number;
  observedSpeedKmh?: number;
  typicalSpeedKmh?: number;
  anchorMs?: number;
  nowMs?: number;
  staleThresholdSec?: number;
}): RouteEtaCountdownEstimate {
  if (isTerminalShipmentStatus(params.status)) {
    return { available: false, reason: 'terminal' };
  }

  if (!isValidLatLng(params.destinationLat, params.destinationLng)) {
    return { available: false, reason: 'no_routing_data' };
  }
  const destLat = params.destinationLat as number;
  const destLng = params.destinationLng as number;

  const hasCurrent = isValidLatLng(params.currentLat, params.currentLng);
  const hasOrigin = isValidLatLng(params.originLat, params.originLng);
  if (!hasCurrent && !hasOrigin) {
    return { available: false, reason: 'no_routing_data' };
  }

  const basisPoint: 'current' | 'origin' = hasCurrent ? 'current' : 'origin';
  const startLat = (hasCurrent ? params.currentLat : params.originLat) as number;
  const startLng = (hasCurrent ? params.currentLng : params.originLng) as number;

  const gpsEval = evaluateGpsSignal({
    liveGpsEnabled: Boolean(params.liveGpsActive),
    gpsConsentGranted: Boolean(params.liveGpsActive || params.lastGpsUpdateAt),
    lastGpsUpdateAt: params.lastGpsUpdateAt,
    hasCurrentCoords: hasCurrent,
    nowMs: params.nowMs,
    staleThresholdSec: params.staleThresholdSec,
  });

  const hasReliableObservedSpeed =
    gpsEval.isLive &&
    basisPoint === 'current' &&
    typeof params.observedSpeedKmh === 'number' &&
    Number.isFinite(params.observedSpeedKmh) &&
    params.observedSpeedKmh >= 5 &&
    params.observedSpeedKmh <= 140;

  const mode: 'live_observed' | 'typical_corridor' = hasReliableObservedSpeed
    ? 'live_observed'
    : 'typical_corridor';

  const fallbackSpeed =
    typeof params.typicalSpeedKmh === 'number' &&
    Number.isFinite(params.typicalSpeedKmh) &&
    params.typicalSpeedKmh >= 5 &&
    params.typicalSpeedKmh <= 140
      ? Math.round(params.typicalSpeedKmh)
      : TYPICAL_FREIGHT_SPEED_KMH;

  const speedKmh = hasReliableObservedSpeed
    ? Math.round(params.observedSpeedKmh as number)
    : fallbackSpeed;

  const remainingKm = Number(
    haversineDistanceKm(
      startLat,
      startLng,
      destLat,
      destLng,
    ).toFixed(1),
  );
  const effectiveRoadKm = Number((remainingKm * 1.25).toFixed(1));
  const durationMinutes =
    remainingKm < 0.2 ? 1 : Math.max(1, Math.round((effectiveRoadKm / speedKmh) * 60));

  const nowMs = params.nowMs ?? Date.now();
  const parsedLastPingMs =
    basisPoint === 'current' && params.lastGpsUpdateAt ? Date.parse(params.lastGpsUpdateAt) : NaN;
  const baseMs = Number.isFinite(parsedLastPingMs) && parsedLastPingMs <= nowMs + 300_000
    ? parsedLastPingMs
    : params.anchorMs ?? nowMs;

  return {
    available: true,
    mode,
    basisPoint,
    remainingKm,
    effectiveRoadKm,
    speedKmh,
    durationMinutes,
    baseAtIso: new Date(baseMs).toISOString(),
    etaIso: new Date(baseMs + durationMinutes * 60_000).toISOString(),
    reason: 'ready',
  };
}

export interface CountdownParts {
  totalSeconds: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  overdue: boolean;
}

export function formatCountdownParts(etaIso: string, nowMs: number = Date.now()): CountdownParts {
  const targetMs = Date.parse(etaIso);
  if (!Number.isFinite(targetMs)) {
    return { totalSeconds: 0, days: 0, hours: 0, minutes: 0, seconds: 0, overdue: false };
  }
  const diffSec = Math.floor((targetMs - nowMs) / 1000);
  if (diffSec <= 0) {
    return { totalSeconds: 0, days: 0, hours: 0, minutes: 0, seconds: 0, overdue: true };
  }
  const days = Math.floor(diffSec / 86_400);
  const hours = Math.floor((diffSec % 86_400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;
  return { totalSeconds: diffSec, days, hours, minutes, seconds, overdue: false };
}

export interface LogisticsDashboardKpis {
  totalShipments: number;
  inTransitCount: number;
  pendingCount: number;
  deliveredCount: number;
  delayedCount: number;
  activeVehiclesCount: number;
  monthlyShipmentsCount: number;
}

export function computeLogisticsDashboardKpis(
  shipments: Shipment[],
  vehicles: Vehicle[],
  currentMonthPrefix: string = new Date().toISOString().slice(0, 7),
): LogisticsDashboardKpis {
  let inTransitCount = 0;
  let pendingCount = 0;
  let deliveredCount = 0;
  let delayedCount = 0;
  let monthlyShipmentsCount = 0;

  for (const s of shipments) {
    const meta = getStatusMeta(s.status);
    if (meta.group === 'transit') inTransitCount += 1;
    else if (meta.group === 'pending') pendingCount += 1;
    else if (meta.group === 'delivered') deliveredCount += 1;
    else if (meta.code === 'delayed' || meta.code === 'delivery_attempt_failed') delayedCount += 1;

    if ((s.scheduledDate || '').startsWith(currentMonthPrefix)) {
      monthlyShipmentsCount += 1;
    }
  }

  const activeVehiclesCount = vehicles.filter((v) => v.status !== 'maintenance').length;

  return {
    totalShipments: shipments.length,
    inTransitCount,
    pendingCount,
    deliveredCount,
    delayedCount,
    activeVehiclesCount,
    monthlyShipmentsCount,
  };
}

export function getSuggestedNextStatus(current: ShipmentStatus): NxShipmentStatus {
  const norm = normalizeShipmentStatus(current);
  switch (norm) {
    case 'shipment_created':
      return 'awaiting_pickup';
    case 'awaiting_pickup':
    case 'package_received':
    case 'processing':
    case 'at_origin_warehouse':
      return 'picked_up';
    case 'picked_up':
    case 'dispatched':
      return 'in_transit';
    case 'in_transit':
      return 'at_checkpoint';
    case 'at_checkpoint':
    case 'arrived_at_facility':
      return 'out_for_delivery';
    case 'out_for_delivery':
    case 'delivery_attempt_failed':
    case 'delayed':
      return 'delivered';
    default:
      return norm;
  }
}

export function getPlanConfigByTier(
  tier: TrackingPlanTier | undefined,
  plans: TrackingPlanConfig[],
): TrackingPlanConfig {
  const pool = plans.length > 0 ? plans : DEFAULT_TRACKING_PLANS;
  return pool.find((p) => p.tier === tier) || pool[0];
}

export function deriveVehicleOperationalStatus(params: {
  tripStatus?: VehicleTrip['status'];
  shipmentStatus?: ShipmentStatus | string;
  liveGpsEnabled?: boolean;
  gpsConsentGranted?: boolean;
  lastGpsUpdateAt?: string | null;
  hasCurrentCoords?: boolean;
  speedKmh?: number;
  accuracyMeters?: number;
  gpsSignalLost?: boolean;
  nowMs?: number;
  staleThresholdSec?: number;
}): VehicleOperationalStatus {
  const normStatus = params.shipmentStatus
    ? normalizeShipmentStatus(params.shipmentStatus)
    : undefined;
  if (
    params.tripStatus === 'completed' ||
    normStatus === 'delivered' ||
    normStatus === 'arrived_at_facility'
  ) {
    return 'arrived';
  }
  if (params.gpsSignalLost) {
    return 'gps_signal_lost';
  }
  if (typeof params.accuracyMeters === 'number' && params.accuracyMeters > 250) {
    return 'gps_signal_lost';
  }
  const signal = evaluateGpsSignal({
    liveGpsEnabled: params.liveGpsEnabled,
    gpsConsentGranted: params.gpsConsentGranted,
    lastGpsUpdateAt: params.lastGpsUpdateAt,
    hasCurrentCoords: Boolean(params.hasCurrentCoords),
    nowMs: params.nowMs,
    staleThresholdSec: params.staleThresholdSec,
  });
  if (!signal.isLive) {
    return 'offline';
  }
  if (typeof params.speedKmh === 'number' && Number.isFinite(params.speedKmh)) {
    return params.speedKmh >= 3 ? 'moving' : 'stopped';
  }
  return params.tripStatus === 'active' || normStatus === 'in_transit' || normStatus === 'out_for_delivery'
    ? 'moving'
    : 'stopped';
}

export interface PerVehicleBillingSummary {
  baseMonthlyUsd: number;
  perVehicleMonthlyUsd: number;
  includedVehicles: number;
  maxVehicles: number;
  activeVehicles: number;
  billableExtraVehicles: number;
  extraVehiclesCostUsd: number;
  totalMonthlyUsd: number;
}

export function calculatePerVehicleSubscriptionCost(params: {
  plan: TrackingPlanConfig;
  activeVehicleCount: number;
}): PerVehicleBillingSummary {
  const baseMonthlyUsd = Math.max(0, Number(params.plan.monthlyUsd || 0));
  const perVehicleMonthlyUsd = Math.max(0, Number(params.plan.perVehicleMonthlyUsd ?? 0));
  const includedVehicles = Math.max(1, Math.round(params.plan.includedVehicles ?? 2));
  const maxVehicles = Math.max(includedVehicles, Math.round(params.plan.maxVehicles ?? 50));
  const activeVehicles = Math.max(0, Math.round(params.activeVehicleCount));
  const billableExtraVehicles = Math.max(0, activeVehicles - includedVehicles);
  const extraVehiclesCostUsd = Number((billableExtraVehicles * perVehicleMonthlyUsd).toFixed(2));
  const totalMonthlyUsd = Number((baseMonthlyUsd + extraVehiclesCostUsd).toFixed(2));
  return {
    baseMonthlyUsd,
    perVehicleMonthlyUsd,
    includedVehicles,
    maxVehicles,
    activeVehicles,
    billableExtraVehicles,
    extraVehiclesCostUsd,
    totalMonthlyUsd,
  };
}

export interface VehicleQuotaCheck {
  allowed: boolean;
  limit: number;
  used: number;
  remaining: number;
  reason?: string;
}

export function checkVehicleQuota(params: {
  plan: TrackingPlanConfig;
  settings?: TrackingSettings | null;
  currentVehicleCount: number;
}): VehicleQuotaCheck {
  const planMax = Math.max(1, Math.round(params.plan.maxVehicles ?? 5));
  const extraPaid = Math.max(0, Math.round(params.settings?.additionalVehiclesPaid ?? 0));
  const limit = planMax + extraPaid;
  const used = Math.max(0, Math.round(params.currentVehicleCount));
  const remaining = Math.max(0, limit - used);
  if (params.settings?.enforceVehicleQuota === false) {
    return { allowed: true, limit, used, remaining };
  }
  if (used >= limit) {
    return {
      allowed: false,
      limit,
      used,
      remaining: 0,
      reason: `Vehicle limit (${used}/${limit}) reached for the ${params.plan.name} plan.`,
    };
  }
  return { allowed: true, limit, used, remaining };
}

export interface FleetPerformanceReport {
  totalVehicles: number;
  movingCount: number;
  stoppedCount: number;
  offlineCount: number;
  arrivedCount: number;
  totalTrips: number;
  activeTrips: number;
  completedTrips: number;
  totalDistanceKm: number;
  totalFuelLiters: number;
  totalFuelCost: number;
  maintenanceOverdueCount: number;
  maintenanceDueSoonCount: number;
  deliverySuccessRatePct: number;
}

export function computeFleetPerformanceReport(params: {
  vehicles: Vehicle[];
  trips: VehicleTrip[];
  shipments: Shipment[];
  fuelExpenses: FleetFuelExpense[];
  maintenanceReminders: MaintenanceReminder[];
  branches?: CompanyBranch[];
  branchIdFilter?: string;
  nowMs?: number;
}): FleetPerformanceReport {
  const nowMs = params.nowMs ?? Date.now();
  const branchFilter = params.branchIdFilter?.trim() || '';
  const vehicles = branchFilter
    ? params.vehicles.filter((v) => v.branchId === branchFilter)
    : params.vehicles;
  const vehicleIds = new Set(vehicles.map((v) => v.id));

  const trips = branchFilter
    ? params.trips.filter((t) => t.branchId === branchFilter || vehicleIds.has(t.vehicleId))
    : params.trips;
  const shipments = branchFilter
    ? params.shipments.filter((s) => s.branchId === branchFilter)
    : params.shipments;
  const fuelExpenses = branchFilter
    ? params.fuelExpenses.filter((f) => vehicleIds.has(f.vehicleId))
    : params.fuelExpenses;
  const reminders = branchFilter
    ? params.maintenanceReminders.filter((m) => vehicleIds.has(m.vehicleId))
    : params.maintenanceReminders;

  let movingCount = 0;
  let stoppedCount = 0;
  let offlineCount = 0;
  let arrivedCount = 0;

  for (const v of vehicles) {
    const activeTrip = trips.find((t) => t.vehicleId === v.id && t.status === 'active');
    const derived =
      v.operationalStatus ||
      deriveVehicleOperationalStatus({
        tripStatus: activeTrip?.status,
        liveGpsEnabled: Boolean(activeTrip?.liveGpsActive || v.lastGpsUpdateAt),
        gpsConsentGranted: Boolean(activeTrip?.gpsConsentGranted || v.lastGpsUpdateAt),
        lastGpsUpdateAt: v.lastGpsUpdateAt || activeTrip?.lastGpsUpdateAt,
        hasCurrentCoords:
          typeof v.currentLat === 'number' && typeof v.currentLng === 'number',
        speedKmh: v.lastSpeedKmh ?? activeTrip?.lastSpeedKmh,
        nowMs,
      });
    if (derived === 'moving') movingCount += 1;
    else if (derived === 'stopped') stoppedCount += 1;
    else if (derived === 'arrived') arrivedCount += 1;
    else offlineCount += 1;
  }

  let totalDistanceKm = 0;
  let activeTrips = 0;
  let completedTrips = 0;
  for (const t of trips) {
    if (t.status === 'active') activeTrips += 1;
    else if (t.status === 'completed') completedTrips += 1;
    if (
      typeof t.startOdometerKm === 'number' &&
      typeof t.endOdometerKm === 'number' &&
      t.endOdometerKm >= t.startOdometerKm
    ) {
      totalDistanceKm += t.endOdometerKm - t.startOdometerKm;
    }
  }

  let totalFuelLiters = 0;
  let totalFuelCost = 0;
  for (const f of fuelExpenses) {
    totalFuelLiters += Math.max(0, Number(f.liters || 0));
    totalFuelCost += Math.max(0, Number(f.totalCost || 0));
  }

  let maintenanceOverdueCount = 0;
  let maintenanceDueSoonCount = 0;
  const todayIso = new Date(nowMs).toISOString().slice(0, 10);
  const soonIso = new Date(nowMs + 7 * 86_400_000).toISOString().slice(0, 10);
  for (const r of reminders) {
    if (r.status === 'completed') continue;
    if (r.status === 'overdue' || r.dueDate < todayIso) maintenanceOverdueCount += 1;
    else if (r.status === 'due_soon' || r.dueDate <= soonIso) maintenanceDueSoonCount += 1;
  }

  const finalized = shipments.filter((s) => isTerminalShipmentStatus(s.status));
  const delivered = finalized.filter((s) => normalizeShipmentStatus(s.status) === 'delivered');
  const deliverySuccessRatePct =
    finalized.length > 0 ? Math.round((delivered.length / finalized.length) * 100) : 100;

  return {
    totalVehicles: vehicles.length,
    movingCount,
    stoppedCount,
    offlineCount,
    arrivedCount,
    totalTrips: trips.length,
    activeTrips,
    completedTrips,
    totalDistanceKm: Math.round(totalDistanceKm * 10) / 10,
    totalFuelLiters: Math.round(totalFuelLiters * 10) / 10,
    totalFuelCost: Math.round(totalFuelCost * 100) / 100,
    maintenanceOverdueCount,
    maintenanceDueSoonCount,
    deliverySuccessRatePct,
  };
}

export async function computeSha256Hex(raw: string): Promise<string> {
  const normalized = raw.trim();
  const encoder = new TextEncoder();
  const data = encoder.encode(normalized);
  if (globalThis.crypto?.subtle) {
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', data);
    const bytes = Array.from(new Uint8Array(hashBuffer));
    return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('Web Crypto subtle digest is unavailable.');
}
