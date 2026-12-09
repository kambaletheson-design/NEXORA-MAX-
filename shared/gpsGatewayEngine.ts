import type {
  GpsAdapterKey,
  GpsDevice,
  GpsSignalHealthState,
  VehicleOperationalStatus,
} from '../src/types/domain';

export interface GpsAdapterDescriptor {
  key: GpsAdapterKey;
  label: string;
  protocolNote: string;
  sampleWebhookPath: string;
  sampleFields: string;
}

export const SUPPORTED_GPS_ADAPTERS: readonly GpsAdapterDescriptor[] = [
  {
    key: 'teltonika_json',
    label: 'Teltonika (Codec8 JSON / FMB Webhook)',
    protocolNote: 'Teltonika FMB/FMC JSON webhook push with IMEI, coordinates, speed, angle & satellites.',
    sampleWebhookPath: '/api/gps/ingest/teltonika_json',
    sampleFields: 'imei, lat/latitude, lng/longitude, speed, angle, satellites, accuracy, timestamp, nonce',
  },
  {
    key: 'traccar_osmand',
    label: 'Traccar / OsmAnd JSON Gateway',
    protocolNote: 'Traccar server forwarding or OsmAnd JSON webhook payloads (lat, lon, speed, bearing, valid).',
    sampleWebhookPath: '/api/gps/ingest/traccar_osmand',
    sampleFields: 'deviceId/uniqueId, lat, lon, speed, bearing, accuracy, valid, batt, fixTime',
  },
  {
    key: 'queclink_json',
    label: 'Queclink (GV Series JSON Webhook)',
    protocolNote: 'Queclink gateway JSON telemetry push with IMEI, coordinates, azimuth & battery.',
    sampleWebhookPath: '/api/gps/ingest/queclink_json',
    sampleFields: 'imei, lat, lon, speed, azimuth, gpsAccuracy, batteryPct, sendTime',
  },
  {
    key: 'concox_json',
    label: 'Concox / Jimi (GT/VL Series JSON)',
    protocolNote: 'Concox/Jimi gateway JSON payload with IMEI, gpsFixed, coordinates, course & voltage.',
    sampleWebhookPath: '/api/gps/ingest/concox_json',
    sampleFields: 'imei, latitude, longitude, speed, course, gpsFixed, accuracy, battery, timestamp',
  },
  {
    key: 'custom_fleet_webhook',
    label: 'Generic Fleet / REST Webhook',
    protocolNote: 'Standard NEXORA MAX REST JSON telemetry webhook for fleet ERPs and custom GPS servers.',
    sampleWebhookPath: '/api/gps/ingest/custom_fleet_webhook',
    sampleFields: 'deviceId, lat, lng, speedKmh, headingDeg, accuracyMeters, batteryPct, timestampUtc, nonce',
  },
];

export const MAX_PLAUSIBLE_GROUND_SPEED_KMH = 220;
export const MAX_VALID_GPS_ACCURACY_METERS = 250;
export const DEFAULT_DEVICE_OFFLINE_SEC = 180;
export const MAX_TELEMETRY_FUTURE_SKEW_MS = 5 * 60 * 1000;
export const MAX_TELEMETRY_REPLAY_AGE_MS = 30 * 60 * 1000;

export interface NormalizedTelemetryPacket {
  deviceExternalId: string;
  adapter: GpsAdapterKey;
  lat: number | null;
  lng: number | null;
  hasValidFix: boolean;
  speedKmh?: number;
  headingDeg?: number;
  accuracyMeters?: number;
  batteryPct?: number;
  timestampUtc: string;
  nonce?: string;
  signalHealth: GpsSignalHealthState;
  operationalStatus: VehicleOperationalStatus;
  rejectionReason?: string;
}

function readFiniteNum(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim().length > 0) {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function parseTelemetryTimestampUtc(raw: unknown, fallbackNowMs: number): {
  timestampUtc: string;
  parsedMs: number;
  valid: boolean;
} {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // Support seconds or milliseconds epoch
    const ms = raw < 10_000_000_000 ? raw * 1000 : raw;
    if (ms > 946_684_800_000 && ms < 4_102_444_800_000) {
      return { timestampUtc: new Date(ms).toISOString(), parsedMs: ms, valid: true };
    }
    return { timestampUtc: new Date(fallbackNowMs).toISOString(), parsedMs: fallbackNowMs, valid: false };
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const trimmed = raw.trim();
    if (/^\d{10,13}$/.test(trimmed)) {
      return parseTelemetryTimestampUtc(Number(trimmed), fallbackNowMs);
    }
    const ms = Date.parse(trimmed);
    if (!Number.isNaN(ms)) {
      return { timestampUtc: new Date(ms).toISOString(), parsedMs: ms, valid: true };
    }
    return { timestampUtc: new Date(fallbackNowMs).toISOString(), parsedMs: fallbackNowMs, valid: false };
  }
  return { timestampUtc: new Date(fallbackNowMs).toISOString(), parsedMs: fallbackNowMs, valid: true };
}

export function isValidGpsCoordinates(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  // Treat null-island (0, 0) as uninitialized / no GPS lock
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

export function haversineDistanceKm(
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
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return Math.round(r * c * 1000) / 1000;
}

export function validateTelemetryTimestampSkew(params: {
  timestampUtc: string;
  nowMs?: number;
  maxFutureSkewMs?: number;
  maxPastAgeMs?: number;
}): { ok: boolean; reason?: 'TIMESTAMP_FUTURE_SKEW' | 'TIMESTAMP_TOO_OLD' | 'TIMESTAMP_INVALID' } {
  const parsed = Date.parse(params.timestampUtc);
  if (Number.isNaN(parsed)) {
    return { ok: false, reason: 'TIMESTAMP_INVALID' };
  }
  const nowMs = params.nowMs ?? Date.now();
  const maxFuture = params.maxFutureSkewMs ?? MAX_TELEMETRY_FUTURE_SKEW_MS;
  const maxPast = params.maxPastAgeMs ?? MAX_TELEMETRY_REPLAY_AGE_MS;
  if (parsed - nowMs > maxFuture) {
    return { ok: false, reason: 'TIMESTAMP_FUTURE_SKEW' };
  }
  if (nowMs - parsed > maxPast) {
    return { ok: false, reason: 'TIMESTAMP_TOO_OLD' };
  }
  return { ok: true };
}

export function detectGpsSpoofingAnomaly(params: {
  prevLat?: number;
  prevLng?: number;
  prevTimestampUtc?: string;
  nextLat: number;
  nextLng: number;
  nextTimestampUtc: string;
  reportedSpeedKmh?: number;
}): {
  anomalous: boolean;
  reason?: 'IMPOSSIBLE_SPEED_JUMP' | 'REPORTED_SPEED_EXCEEDED';
  impliedSpeedKmh?: number;
  distanceJumpKm?: number;
} {
  if (
    typeof params.reportedSpeedKmh === 'number' &&
    Number.isFinite(params.reportedSpeedKmh) &&
    params.reportedSpeedKmh > MAX_PLAUSIBLE_GROUND_SPEED_KMH
  ) {
    return {
      anomalous: true,
      reason: 'REPORTED_SPEED_EXCEEDED',
      impliedSpeedKmh: Math.round(params.reportedSpeedKmh * 10) / 10,
    };
  }

  if (
    typeof params.prevLat === 'number' &&
    typeof params.prevLng === 'number' &&
    params.prevTimestampUtc &&
    isValidGpsCoordinates(params.prevLat, params.prevLng) &&
    isValidGpsCoordinates(params.nextLat, params.nextLng)
  ) {
    const prevMs = Date.parse(params.prevTimestampUtc);
    const nextMs = Date.parse(params.nextTimestampUtc);
    if (!Number.isNaN(prevMs) && !Number.isNaN(nextMs) && nextMs > prevMs) {
      const distanceKm = haversineDistanceKm(
        params.prevLat,
        params.prevLng,
        params.nextLat,
        params.nextLng,
      );
      const elapsedHours = Math.max((nextMs - prevMs) / 3_600_000, 1 / 3600);
      const impliedSpeedKmh = Math.round((distanceKm / elapsedHours) * 10) / 10;
      if (distanceKm > 2 && impliedSpeedKmh > MAX_PLAUSIBLE_GROUND_SPEED_KMH) {
        return {
          anomalous: true,
          reason: 'IMPOSSIBLE_SPEED_JUMP',
          impliedSpeedKmh,
          distanceJumpKm: distanceKm,
        };
      }
      return { anomalous: false, impliedSpeedKmh, distanceJumpKm: distanceKm };
    }
  }

  return { anomalous: false };
}

export function normalizeHardwareTelemetryPayload(
  adapter: GpsAdapterKey,
  rawBody: Record<string, unknown>,
  nowMs: number = Date.now(),
): { ok: true; packet: NormalizedTelemetryPacket } | { ok: false; error: string } {
  if (!rawBody || typeof rawBody !== 'object') {
    return { ok: false, error: 'Invalid telemetry JSON object.' };
  }

  let deviceExternalId = '';
  let latNum: number | undefined;
  let lngNum: number | undefined;
  let speedKmh: number | undefined;
  let headingDeg: number | undefined;
  let accuracyMeters: number | undefined;
  let batteryPct: number | undefined;
  let rawTs: unknown;
  let explicitInvalidFix = false;
  const nonceRaw =
    typeof rawBody.nonce === 'string'
      ? rawBody.nonce
      : typeof rawBody.msgId === 'string'
        ? rawBody.msgId
        : typeof rawBody.sequence === 'string' || typeof rawBody.sequence === 'number'
          ? String(rawBody.sequence)
          : undefined;

  switch (adapter) {
    case 'teltonika_json': {
      deviceExternalId = String(rawBody.imei ?? rawBody.deviceId ?? rawBody.id ?? '').trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude);
      lngNum = readFiniteNum(rawBody.lng ?? rawBody.lon ?? rawBody.longitude);
      speedKmh = readFiniteNum(rawBody.speed ?? rawBody.spd ?? rawBody.speedKmh);
      headingDeg = readFiniteNum(rawBody.angle ?? rawBody.heading ?? rawBody.headingDeg);
      const sats = readFiniteNum(rawBody.satellites ?? rawBody.sat);
      if (typeof sats === 'number' && sats <= 0) explicitInvalidFix = true;
      accuracyMeters = readFiniteNum(rawBody.accuracy ?? rawBody.accuracyMeters);
      if (accuracyMeters === undefined) {
        const hdop = readFiniteNum(rawBody.hdop);
        if (typeof hdop === 'number') accuracyMeters = Math.round(hdop * 5);
      }
      batteryPct = readFiniteNum(rawBody.battery ?? rawBody.batteryPct);
      rawTs = rawBody.timestamp ?? rawBody.timestampUtc ?? rawBody.ts;
      break;
    }
    case 'traccar_osmand': {
      deviceExternalId = String(
        rawBody.uniqueId ?? rawBody.deviceId ?? rawBody.id ?? rawBody.imei ?? '',
      ).trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude);
      lngNum = readFiniteNum(rawBody.lon ?? rawBody.lng ?? rawBody.longitude);
      const rawSpeed = readFiniteNum(rawBody.speed ?? rawBody.speedKmh);
      if (typeof rawSpeed === 'number') {
        speedKmh =
          rawBody.speedUnit === 'knots'
            ? Math.round(rawSpeed * 1.852 * 10) / 10
            : rawSpeed;
      }
      headingDeg = readFiniteNum(rawBody.bearing ?? rawBody.heading ?? rawBody.course);
      accuracyMeters = readFiniteNum(rawBody.accuracy ?? rawBody.accuracyMeters);
      batteryPct = readFiniteNum(rawBody.batt ?? rawBody.battery ?? rawBody.batteryPct);
      if (rawBody.valid === false || rawBody.valid === 'false' || rawBody.valid === 0) {
        explicitInvalidFix = true;
      }
      rawTs = rawBody.fixTime ?? rawBody.timestamp ?? rawBody.deviceTime ?? rawBody.timestampUtc;
      break;
    }
    case 'queclink_json': {
      deviceExternalId = String(rawBody.imei ?? rawBody.uniqueId ?? rawBody.deviceId ?? '').trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude);
      lngNum = readFiniteNum(rawBody.lon ?? rawBody.lng ?? rawBody.longitude);
      speedKmh = readFiniteNum(rawBody.speed ?? rawBody.speedKmh);
      headingDeg = readFiniteNum(rawBody.azimuth ?? rawBody.heading ?? rawBody.course);
      accuracyMeters = readFiniteNum(rawBody.gpsAccuracy ?? rawBody.accuracy);
      batteryPct = readFiniteNum(rawBody.batteryPct ?? rawBody.bat ?? rawBody.battery);
      if (rawBody.gpsValid === false || rawBody.fixStatus === 0) {
        explicitInvalidFix = true;
      }
      rawTs = rawBody.sendTime ?? rawBody.utcTime ?? rawBody.timestamp ?? rawBody.timestampUtc;
      break;
    }
    case 'concox_json': {
      deviceExternalId = String(rawBody.imei ?? rawBody.deviceId ?? '').trim();
      latNum = readFiniteNum(rawBody.latitude ?? rawBody.lat);
      lngNum = readFiniteNum(rawBody.longitude ?? rawBody.lng ?? rawBody.lon);
      speedKmh = readFiniteNum(rawBody.speed ?? rawBody.speedKmh);
      headingDeg = readFiniteNum(rawBody.course ?? rawBody.heading);
      accuracyMeters = readFiniteNum(rawBody.accuracy ?? rawBody.accuracyMeters);
      batteryPct = readFiniteNum(rawBody.voltagePct ?? rawBody.battery ?? rawBody.batteryPct);
      if (rawBody.gpsFixed === false || rawBody.gpsFixed === 0) {
        explicitInvalidFix = true;
      }
      rawTs = rawBody.timestamp ?? rawBody.gpsTime ?? rawBody.timestampUtc;
      break;
    }
    case 'custom_fleet_webhook':
    default: {
      deviceExternalId = String(
        rawBody.deviceId ?? rawBody.imei ?? rawBody.hardwareImeiOrSerial ?? rawBody.id ?? '',
      ).trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude);
      lngNum = readFiniteNum(rawBody.lng ?? rawBody.lon ?? rawBody.longitude);
      speedKmh = readFiniteNum(rawBody.speedKmh ?? rawBody.speed);
      headingDeg = readFiniteNum(rawBody.headingDeg ?? rawBody.heading ?? rawBody.bearing);
      accuracyMeters = readFiniteNum(rawBody.accuracyMeters ?? rawBody.accuracy);
      batteryPct = readFiniteNum(rawBody.batteryPct ?? rawBody.battery);
      if (rawBody.signalLost === true || rawBody.gpsValid === false) {
        explicitInvalidFix = true;
      }
      rawTs = rawBody.timestampUtc ?? rawBody.timestamp;
      break;
    }
  }

  if (!deviceExternalId || deviceExternalId.length > 80) {
    return { ok: false, error: 'Missing or invalid hardware deviceId / IMEI.' };
  }

  const tsEval = parseTelemetryTimestampUtc(rawTs, nowMs);
  if (!tsEval.valid) {
    return { ok: false, error: 'Invalid telemetry timestamp format.' };
  }

  if (typeof headingDeg === 'number') {
    headingDeg = ((headingDeg % 360) + 360) % 360;
  }
  if (typeof batteryPct === 'number') {
    batteryPct = Math.max(0, Math.min(100, Math.round(batteryPct)));
  }
  if (typeof speedKmh === 'number') {
    if (speedKmh < 0) speedKmh = 0;
    speedKmh = Math.round(speedKmh * 10) / 10;
  }

  const coordsValid = isValidGpsCoordinates(latNum, lngNum);
  const accuracyPoor =
    typeof accuracyMeters === 'number' && accuracyMeters > MAX_VALID_GPS_ACCURACY_METERS;
  const hasValidFix = coordsValid && !explicitInvalidFix && !accuracyPoor;

  const signalHealth: GpsSignalHealthState = hasValidFix ? 'live' : 'gps_signal_lost';
  let operationalStatus: VehicleOperationalStatus = 'gps_signal_lost';
  if (hasValidFix) {
    operationalStatus = typeof speedKmh === 'number' && speedKmh >= 3 ? 'moving' : 'stopped';
  }

  return {
    ok: true,
    packet: {
      deviceExternalId,
      adapter,
      lat: coordsValid ? Number((latNum as number).toFixed(6)) : null,
      lng: coordsValid ? Number((lngNum as number).toFixed(6)) : null,
      hasValidFix,
      ...(speedKmh !== undefined ? { speedKmh } : {}),
      ...(headingDeg !== undefined ? { headingDeg: Math.round(headingDeg) } : {}),
      ...(accuracyMeters !== undefined ? { accuracyMeters: Math.round(accuracyMeters) } : {}),
      ...(batteryPct !== undefined ? { batteryPct } : {}),
      timestampUtc: tsEval.timestampUtc,
      ...(nonceRaw ? { nonce: nonceRaw.slice(0, 120) } : {}),
      signalHealth,
      operationalStatus,
      ...(!hasValidFix
        ? {
            rejectionReason: explicitInvalidFix
              ? 'DEVICE_REPORTED_NO_FIX'
              : accuracyPoor
                ? 'POOR_GPS_ACCURACY'
                : 'MISSING_COORDINATES',
          }
        : {}),
    },
  };
}

export function evaluateGpsHealthState(params: {
  gpsConsentGranted?: boolean;
  liveGpsEnabled?: boolean;
  deviceConnectionStatus?: GpsDevice['connectionStatus'];
  lastCommunicationAtIso?: string | null;
  lastValidFixAtIso?: string | null;
  accuracyMeters?: number;
  hasCurrentCoords?: boolean;
  staleThresholdSec?: number;
  nowMs?: number;
}): {
  state: GpsSignalHealthState;
  lastUpdatedUtc: string | null;
  ageSeconds: number | null;
} {
  const nowMs = params.nowMs ?? Date.now();
  const maxSec = params.staleThresholdSec ?? DEFAULT_DEVICE_OFFLINE_SEC;
  const lastCommIso = params.lastCommunicationAtIso || params.lastValidFixAtIso || null;
  const lastFixIso = params.lastValidFixAtIso || null;

  if (params.deviceConnectionStatus === 'disconnected' || params.gpsConsentGranted === false) {
    return { state: 'offline', lastUpdatedUtc: lastCommIso, ageSeconds: null };
  }

  if (params.deviceConnectionStatus === 'offline') {
    return { state: 'offline', lastUpdatedUtc: lastCommIso, ageSeconds: null };
  }

  if (lastCommIso) {
    const commMs = Date.parse(lastCommIso);
    if (!Number.isNaN(commMs)) {
      const commAgeSec = Math.max(0, Math.round((nowMs - commMs) / 1000));
      if (commAgeSec > maxSec) {
        return { state: 'offline', lastUpdatedUtc: lastCommIso, ageSeconds: commAgeSec };
      }
      if (
        params.deviceConnectionStatus === 'gps_signal_lost' ||
        !params.hasCurrentCoords ||
        (typeof params.accuracyMeters === 'number' &&
          params.accuracyMeters > MAX_VALID_GPS_ACCURACY_METERS)
      ) {
        return { state: 'gps_signal_lost', lastUpdatedUtc: lastCommIso, ageSeconds: commAgeSec };
      }
      if (lastFixIso) {
        const fixMs = Date.parse(lastFixIso);
        if (!Number.isNaN(fixMs)) {
          const fixAgeSec = Math.max(0, Math.round((nowMs - fixMs) / 1000));
          if (fixAgeSec > maxSec) {
            return { state: 'gps_signal_lost', lastUpdatedUtc: lastCommIso, ageSeconds: commAgeSec };
          }
        }
      }
      if (params.liveGpsEnabled !== false) {
        return { state: 'live', lastUpdatedUtc: lastFixIso || lastCommIso, ageSeconds: commAgeSec };
      }
    }
  }

  return { state: 'offline', lastUpdatedUtc: lastCommIso, ageSeconds: null };
}
