import type {
  GeofenceAlertEvent,
  GeofenceZone,
  GnssConstellation,
  GpsAdapterKey,
  GpsDevice,
  GpsSignalHealthState,
  SatelliteProviderCategory,
  VehicleOperationalStatus,
} from '../src/types/domain.js';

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
  {
    key: 'satellite_iot_iridium',
    label: 'Satellite IoT — Iridium SBD / Certus',
    protocolNote: 'Off-grid marine, cross-border & remote corridor satellite burst telemetry (IMEI, MOMSN, GNSS fix).',
    sampleWebhookPath: '/api/gps/ingest/satellite_iot_iridium',
    sampleFields: 'imei, momsn, lat/iridium_latitude, lng/iridium_longitude, altitude, gnssConstellation, satellites, transmit_time',
  },
  {
    key: 'satellite_iot_orbcomm',
    label: 'Satellite IoT — Orbcomm OGx / IsatData Pro',
    protocolNote: 'Orbcomm satellite M2M/trailer container tracking gateway JSON payloads.',
    sampleWebhookPath: '/api/gps/ingest/satellite_iot_orbcomm',
    sampleFields: 'mobileId/SIN, lat, lon, speed, heading, alt, gnss, messageUtc',
  },
  {
    key: 'satellite_iot_swarm',
    label: 'Satellite IoT — Swarm / LEO Low-Power',
    protocolNote: 'Swarm Space LEO satellite webhook packet for remote cargo & agricultural asset telemetry.',
    sampleWebhookPath: '/api/gps/ingest/satellite_iot_swarm',
    sampleFields: 'deviceId, packetId, lat, lng, alt, hdop, satellites, rxTime',
  },
];

export interface SatelliteDataProviderSpec {
  id: string;
  name: string;
  category: SatelliteProviderCategory;
  constellationsOrNetwork: string;
  status: 'active_builtin' | 'webhook_ready' | 'requires_credentials';
  summary: string;
  adapterKey?: GpsAdapterKey;
  docsNote: string;
}

export const SATELLITE_DATA_PROVIDERS: readonly SatelliteDataProviderSpec[] = [
  {
    id: 'multi_gnss_constellations',
    name: 'Multi-GNSS Positioning (GPS / Galileo / GLONASS / BeiDou)',
    category: 'gnss_positioning',
    constellationsOrNetwork: 'GPS + Galileo + GLONASS + BeiDou',
    status: 'active_builtin',
    summary: 'Automatically records receiver constellation, visible satellite count, HDOP dilution & altitude from hardware/driver receivers.',
    docsNote: 'Included in /api/gps/ingest/* and device registration.',
  },
  {
    id: 'google_maps_satellite_layer',
    name: 'High-Resolution Satellite & Hybrid Map Layer',
    category: 'satellite_imagery',
    constellationsOrNetwork: 'Google Maps Satellite / Hybrid',
    status: 'active_builtin',
    summary: 'Interactive Roadmap, Satellite, and Hybrid imagery toggle directly inside the live map viewer.',
    docsNote: 'Powered by Google Maps JavaScript API when Maps key is configured.',
  },
  {
    id: 'iridium_satellite_iot',
    name: 'Iridium SBD / Certus Satellite IoT',
    category: 'satellite_iot',
    constellationsOrNetwork: 'Iridium LEO Mesh',
    status: 'webhook_ready',
    adapterKey: 'satellite_iot_iridium',
    summary: 'Authenticated REST/HMAC ingest endpoint for remote areas without cellular coverage.',
    docsNote: 'Configure Iridium CloudConnect / RockBLOCK webhook to /api/gps/ingest/satellite_iot_iridium.',
  },
  {
    id: 'orbcomm_satellite_iot',
    name: 'Orbcomm Satellite Cold-Chain & Container IoT',
    category: 'satellite_iot',
    constellationsOrNetwork: 'Orbcomm OGx / IDP',
    status: 'webhook_ready',
    adapterKey: 'satellite_iot_orbcomm',
    summary: 'Authenticated ingest endpoint for refrigerated containers, rail & cross-border trailers.',
    docsNote: 'Forward Orbcomm JSON packets to /api/gps/ingest/satellite_iot_orbcomm.',
  },
  {
    id: 'swarm_leo_iot',
    name: 'Swarm Space LEO Satellite Webhook',
    category: 'satellite_iot',
    constellationsOrNetwork: 'Swarm LEO VHF Mesh',
    status: 'webhook_ready',
    adapterKey: 'satellite_iot_swarm',
    summary: 'Ultra-low-power satellite webhook gateway for remote logistics and agri-supply chain routes.',
    docsNote: 'Point Swarm Hive webhook to /api/gps/ingest/satellite_iot_swarm.',
  },
  {
    id: 'copernicus_sentinel_imagery',
    name: 'Copernicus Sentinel-2 / Sentinel Hub Earth Observation',
    category: 'satellite_imagery',
    constellationsOrNetwork: 'ESA Copernicus WMTS/STAC',
    status: 'requires_credentials',
    summary: 'Extensible provider adapter slot for corridor weather, flood & port congestion earth observation tiles.',
    docsNote: 'Requires operator Sentinel Hub OAuth credentials (not simulated).',
  },
  {
    id: 'planet_geospatial',
    name: 'Planet Labs / Geospatial Corridor DEM Adapter',
    category: 'satellite_geospatial',
    constellationsOrNetwork: 'PlanetScope & Elevation DEM',
    status: 'requires_credentials',
    summary: 'Extensible satellite geospatial data connector for high-frequency corridor verification.',
    docsNote: 'Requires operator API subscription credentials (never fabricated).',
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
  gnssConstellation?: GnssConstellation;
  satellitesCount?: number;
  hdop?: number;
  altitudeMeters?: number;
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

function normalizeGnssConstellation(raw: unknown): GnssConstellation | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return undefined;
  if (cleaned.includes('multi') || cleaned.includes('+')) return 'Multi-GNSS';
  if (cleaned.includes('galileo')) return 'Galileo';
  if (cleaned.includes('glonass')) return 'GLONASS';
  if (cleaned.includes('beidou') || cleaned.includes('bds')) return 'BeiDou';
  if (cleaned.includes('gps') || cleaned.includes('navstar')) return 'GPS';
  return 'Multi-GNSS';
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

/**
 * Computes minimum perpendicular distance (meters) from a coordinate to a polyline segment
 * using equirectangular local projection scaled by cos(lat) — accurate to <0.5% for fleet corridors.
 */
function pointToSegmentDistanceMeters(
  pLat: number,
  pLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
): number {
  const meanLatRad = (((aLat + bLat) / 2) * Math.PI) / 180;
  const metersPerDegLat = 111_320;
  const metersPerDegLng = 111_320 * Math.max(0.1, Math.cos(meanLatRad));

  const ax = (aLng - pLng) * metersPerDegLng;
  const ay = (aLat - pLat) * metersPerDegLat;
  const bx = (bLng - pLng) * metersPerDegLng;
  const by = (bLat - pLat) * metersPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0001) {
    return Math.round(Math.hypot(ax, ay));
  }
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
  const closestX = ax + t * dx;
  const closestY = ay + t * dy;
  return Math.round(Math.hypot(closestX, closestY));
}

export function evaluateGeofenceAndDeviation(params: {
  entityId: string;
  lat: number;
  lng: number;
  geofences: GeofenceZone[];
  previouslyInsideIds?: Set<string>;
  timestampUtc?: string;
}): {
  insideGeofenceIds: string[];
  alerts: GeofenceAlertEvent[];
} {
  if (!isValidGpsCoordinates(params.lat, params.lng)) {
    return { insideGeofenceIds: [], alerts: [] };
  }

  const ts = params.timestampUtc || new Date().toISOString();
  const insideGeofenceIds: string[] = [];
  const alerts: GeofenceAlertEvent[] = [];

  for (const fence of params.geofences) {
    if (!fence.active) continue;

    const distMeters = Math.round(
      haversineDistanceKm(params.lat, params.lng, fence.centerLat, fence.centerLng) * 1000,
    );
    const inside = distMeters <= Math.max(25, fence.radiusMeters);
    const wasInside = params.previouslyInsideIds ? params.previouslyInsideIds.has(fence.id) : false;

    if (inside) {
      insideGeofenceIds.push(fence.id);
      if (fence.alertOnEntry && (!params.previouslyInsideIds || !wasInside)) {
        alerts.push({
          geofenceId: fence.id,
          geofenceName: fence.name,
          entityId: params.entityId,
          eventType: 'geofence_entry',
          severity: 'medium',
          message: `Entered geofence zone "${fence.name}" (${distMeters} m from center).`,
          distanceMeters: distMeters,
          timestampUtc: ts,
        });
      }
    } else if (fence.alertOnExit && wasInside) {
      alerts.push({
        geofenceId: fence.id,
        geofenceName: fence.name,
        entityId: params.entityId,
        eventType: 'geofence_exit',
        severity: 'medium',
        message: `Exited geofence boundary "${fence.name}" (${(distMeters / 1000).toFixed(2)} km from center, limit ${(fence.radiusMeters / 1000).toFixed(2)} km).`,
        distanceMeters: distMeters,
        timestampUtc: ts,
      });
    }

    if (
      typeof fence.corridorOriginLat === 'number' &&
      typeof fence.corridorOriginLng === 'number' &&
      typeof fence.corridorDestLat === 'number' &&
      typeof fence.corridorDestLng === 'number' &&
      isValidGpsCoordinates(fence.corridorOriginLat, fence.corridorOriginLng) &&
      isValidGpsCoordinates(fence.corridorDestLat, fence.corridorDestLng)
    ) {
      const devMeters = pointToSegmentDistanceMeters(
        params.lat,
        params.lng,
        fence.corridorOriginLat,
        fence.corridorOriginLng,
        fence.corridorDestLat,
        fence.corridorDestLng,
      );
      const limitMeters = Math.max(100, fence.maxRouteDeviationMeters ?? fence.radiusMeters ?? 5000);
      if (devMeters > limitMeters) {
        alerts.push({
          geofenceId: fence.id,
          geofenceName: fence.name,
          entityId: params.entityId,
          eventType: 'route_deviation',
          severity: 'high',
          message: `Off-corridor deviation detected (${(devMeters / 1000).toFixed(2)} km from "${fence.name}", limit ${(limitMeters / 1000).toFixed(2)} km).`,
          distanceMeters: devMeters,
          timestampUtc: ts,
        });
      }
    }
  }

  return { insideGeofenceIds, alerts };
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
  let gnssConstellation: GnssConstellation | undefined = normalizeGnssConstellation(
    rawBody.gnssConstellation ?? rawBody.gnss ?? rawBody.constellation,
  );
  let satellitesCount: number | undefined = readFiniteNum(
    rawBody.satellites ?? rawBody.satellitesCount ?? rawBody.sat ?? rawBody.sats,
  );
  let hdopNum: number | undefined = readFiniteNum(rawBody.hdop);
  let altitudeMeters: number | undefined = readFiniteNum(
    rawBody.altitudeMeters ?? rawBody.altitude ?? rawBody.alt,
  );
  let rawTs: unknown;
  let explicitInvalidFix = false;
  const nonceRaw =
    typeof rawBody.nonce === 'string'
      ? rawBody.nonce
      : typeof rawBody.msgId === 'string'
        ? rawBody.msgId
        : typeof rawBody.momsn === 'string' || typeof rawBody.momsn === 'number'
          ? String(rawBody.momsn)
          : typeof rawBody.packetId === 'string' || typeof rawBody.packetId === 'number'
            ? String(rawBody.packetId)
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
      if (typeof satellitesCount === 'number' && satellitesCount <= 0) explicitInvalidFix = true;
      accuracyMeters = readFiniteNum(rawBody.accuracy ?? rawBody.accuracyMeters);
      if (accuracyMeters === undefined && typeof hdopNum === 'number') {
        accuracyMeters = Math.round(hdopNum * 5);
      }
      batteryPct = readFiniteNum(rawBody.battery ?? rawBody.batteryPct);
      gnssConstellation = gnssConstellation || 'Multi-GNSS';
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
      gnssConstellation = gnssConstellation || 'GPS';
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
      gnssConstellation = gnssConstellation || 'Multi-GNSS';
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
      gnssConstellation = gnssConstellation || 'BeiDou';
      rawTs = rawBody.timestamp ?? rawBody.gpsTime ?? rawBody.timestampUtc;
      break;
    }
    case 'satellite_iot_iridium': {
      deviceExternalId = String(rawBody.imei ?? rawBody.deviceId ?? rawBody.serial ?? '').trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude ?? rawBody.iridium_latitude);
      lngNum = readFiniteNum(rawBody.lng ?? rawBody.lon ?? rawBody.longitude ?? rawBody.iridium_longitude);
      speedKmh = readFiniteNum(rawBody.speedKmh ?? rawBody.speed);
      headingDeg = readFiniteNum(rawBody.headingDeg ?? rawBody.heading ?? rawBody.course);
      const cepKm = readFiniteNum(rawBody.iridium_cep);
      accuracyMeters =
        readFiniteNum(rawBody.accuracyMeters ?? rawBody.accuracy) ??
        (typeof hdopNum === 'number'
          ? Math.round(hdopNum * 5)
          : typeof cepKm === 'number'
            ? Math.round(cepKm * 1000)
            : undefined);
      batteryPct = readFiniteNum(rawBody.batteryPct ?? rawBody.battery);
      gnssConstellation = gnssConstellation || 'Multi-GNSS';
      rawTs = rawBody.transmit_time ?? rawBody.timestampUtc ?? rawBody.timestamp;
      break;
    }
    case 'satellite_iot_orbcomm': {
      deviceExternalId = String(
        rawBody.mobileId ?? rawBody.SIN ?? rawBody.imei ?? rawBody.deviceId ?? '',
      ).trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude);
      lngNum = readFiniteNum(rawBody.lon ?? rawBody.lng ?? rawBody.longitude);
      speedKmh = readFiniteNum(rawBody.speed ?? rawBody.speedKmh);
      headingDeg = readFiniteNum(rawBody.heading ?? rawBody.headingDeg);
      accuracyMeters = readFiniteNum(rawBody.accuracyMeters ?? rawBody.accuracy);
      batteryPct = readFiniteNum(rawBody.batteryPct ?? rawBody.battery);
      gnssConstellation = gnssConstellation || 'Multi-GNSS';
      rawTs = rawBody.messageUtc ?? rawBody.timestampUtc ?? rawBody.timestamp;
      break;
    }
    case 'satellite_iot_swarm': {
      deviceExternalId = String(rawBody.deviceId ?? rawBody.deviceName ?? rawBody.imei ?? '').trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude);
      lngNum = readFiniteNum(rawBody.lng ?? rawBody.lon ?? rawBody.longitude);
      speedKmh = readFiniteNum(rawBody.speedKmh ?? rawBody.speed);
      headingDeg = readFiniteNum(rawBody.headingDeg ?? rawBody.course ?? rawBody.heading);
      accuracyMeters =
        readFiniteNum(rawBody.accuracyMeters ?? rawBody.accuracy) ??
        (typeof hdopNum === 'number' ? Math.round(hdopNum * 5) : undefined);
      batteryPct = readFiniteNum(rawBody.batteryPct ?? rawBody.vbatPct ?? rawBody.battery);
      gnssConstellation = gnssConstellation || 'Multi-GNSS';
      rawTs = rawBody.rxTime ?? rawBody.timestampUtc ?? rawBody.timestamp;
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
  if (typeof satellitesCount === 'number') {
    satellitesCount = Math.max(0, Math.min(128, Math.round(satellitesCount)));
  }
  if (typeof hdopNum === 'number') {
    hdopNum = Math.max(0, Math.round(hdopNum * 100) / 100);
  }
  if (typeof altitudeMeters === 'number') {
    altitudeMeters = Math.round(altitudeMeters * 10) / 10;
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
      ...(gnssConstellation ? { gnssConstellation } : {}),
      ...(satellitesCount !== undefined ? { satellitesCount } : {}),
      ...(hdopNum !== undefined ? { hdop: hdopNum } : {}),
      ...(altitudeMeters !== undefined ? { altitudeMeters } : {}),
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
