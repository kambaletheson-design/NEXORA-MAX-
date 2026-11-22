export interface GpsPoint {
  lat: number;
  lng: number;
}

export function haversineDistanceKm(a: GpsPoint, b: GpsPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface GpsThrottleDecisionParams {
  lastSentAtMs: number | null;
  lastSentLat: number | null;
  lastSentLng: number | null;
  nextLat: number;
  nextLng: number;
  nowMs: number;
  minIntervalMs?: number;
  minDistanceMeters?: number;
  maxHeartbeatMs?: number;
}

/**
 * Battery & Firestore-write optimizer: requires minimum elapsed interval AND
 * meaningful movement (>= 25m default), or periodic heartbeat (>= 3m) when parked.
 */
export function shouldDispatchGpsUpdate(params: GpsThrottleDecisionParams): boolean {
  const minIntervalMs = params.minIntervalMs ?? 30_000;
  const minDistanceMeters = params.minDistanceMeters ?? 25;
  const maxHeartbeatMs = params.maxHeartbeatMs ?? 180_000;

  if (
    params.lastSentAtMs === null ||
    params.lastSentLat === null ||
    params.lastSentLng === null
  ) {
    return true;
  }

  const elapsedMs = Math.max(0, params.nowMs - params.lastSentAtMs);
  if (elapsedMs < minIntervalMs) {
    return false;
  }

  const movedMeters =
    haversineDistanceKm(
      { lat: params.lastSentLat, lng: params.lastSentLng },
      { lat: params.nextLat, lng: params.nextLng },
    ) * 1000;

  if (movedMeters >= minDistanceMeters) {
    return true;
  }

  return elapsedMs >= maxHeartbeatMs;
}

export function computeDerivedSpeedKmh(params: {
  rawSpeedMps: number | null | undefined;
  prevLat?: number | null;
  prevLng?: number | null;
  prevAtMs?: number | null;
  nextLat: number;
  nextLng: number;
  nowMs: number;
}): number | undefined {
  if (
    typeof params.rawSpeedMps === 'number' &&
    Number.isFinite(params.rawSpeedMps) &&
    params.rawSpeedMps >= 0
  ) {
    const kmh = params.rawSpeedMps * 3.6;
    return Math.min(200, Math.round(kmh * 10) / 10);
  }

  if (
    typeof params.prevLat === 'number' &&
    typeof params.prevLng === 'number' &&
    typeof params.prevAtMs === 'number'
  ) {
    const elapsedSec = (params.nowMs - params.prevAtMs) / 1000;
    if (elapsedSec >= 5) {
      const distKm = haversineDistanceKm(
        { lat: params.prevLat, lng: params.prevLng },
        { lat: params.nextLat, lng: params.nextLng },
      );
      const kmh = distKm / (elapsedSec / 3600);
      if (Number.isFinite(kmh) && kmh >= 0 && kmh <= 200) {
        return Math.round(kmh * 10) / 10;
      }
    }
  }
  return undefined;
}
