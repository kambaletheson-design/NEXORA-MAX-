export type NearbyRequestStatus = 'pending' | 'accepted' | 'declined' | 'revoked';
export type NearbyGpsSource = 'browser' | 'pwa' | 'device_api';
export type NearbySearchRadiusKm = 1 | 5 | 10 | 25 | 50 | 'all';

export const NEARBY_SEARCH_RADII: ReadonlyArray<NearbySearchRadiusKm> = [
  1,
  5,
  10,
  25,
  50,
  'all',
];

/** ~2.2 km coarse grid cell size so approximate discovery never exposes exact location. */
export const COARSE_GRID_DEGREES = 0.02;

export interface NearbyPresenceRecord {
  ownerUid: string;
  displayName: string;
  visibilityEnabled: boolean;
  consentGranted: boolean;
  areaLabel?: string;
  /** Coarse rounded grid cell (~2.2 km) stored ONLY when opted in with explicit consent. */
  coarseLat?: number;
  coarseLng?: number;
  approvedViewerUids: string[];
  gpsSource: NearbyGpsSource;
  status: 'active' | 'paused' | 'revoked';
  updatedAtIso: string;
}

export interface NearbyDirectoryEntry {
  presence: NearbyPresenceRecord;
  isAuthorized: boolean;
  distanceKind: 'exact' | 'approximate' | 'unknown';
  distanceKm: number | null;
  distanceLabel: string | null;
}

export interface NearbyLiveLocationRecord {
  ownerUid: string;
  displayName: string;
  lat: number;
  lng: number;
  accuracyMeters: number;
  speedKmh?: number;
  headingDeg?: number;
  timestampIso: string;
  gpsSource: NearbyGpsSource;
  isActive: boolean;
  spoofCheck: 'ok' | 'flagged';
  approvedViewerUids: string[];
}

export interface LocationShareRequestRecord {
  id: string;
  requesterUid: string;
  requesterName: string;
  targetUid: string;
  targetName: string;
  note?: string;
  status: NearbyRequestStatus;
  createdAtIso?: string;
  updatedAtIso?: string;
}

export interface RawGpsFixInput {
  lat: number;
  lng: number;
  accuracyMeters: number;
  timestampMs: number;
  speedMps?: number | null;
  headingDeg?: number | null;
}

export interface GpsFixValidationResult {
  valid: boolean;
  spoofFlagged: boolean;
  reason?:
    | 'invalid_coords'
    | 'null_island'
    | 'low_accuracy'
    | 'stale_timestamp'
    | 'future_timestamp'
    | 'implausible_speed'
    | 'teleport_jump'
    | 'suspicious_zero_accuracy';
  computedSpeedKmh?: number;
}

export const MAX_NEARBY_ACCURACY_METERS = 2000;
export const MAX_NEARBY_STALE_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_NEARBY_FUTURE_SKEW_MS = 60 * 1000; // 1 minute
export const MAX_PLAUSIBLE_SPEED_KMH = 220;
export const DEFAULT_STALE_SIGNAL_MS = 3 * 60 * 1000; // 3 minutes

export function buildLocationRequestId(requesterUid: string, targetUid: string): string {
  return `${requesterUid.trim()}_${targetUid.trim()}`;
}

export function canShowInNearbyDirectory(
  presence: NearbyPresenceRecord,
  viewerUid: string,
): boolean {
  if (!viewerUid || presence.ownerUid === viewerUid) return false;
  return presence.visibilityEnabled === true && presence.consentGranted === true;
}

export function canExposeExactNearbyLocation(
  live: NearbyLiveLocationRecord,
  viewerUid: string,
): boolean {
  if (!viewerUid) return false;
  if (live.ownerUid === viewerUid) return true;
  if (!live.isActive) return false;
  if (live.spoofCheck === 'flagged') return false;
  return Array.isArray(live.approvedViewerUids) && live.approvedViewerUids.includes(viewerUid);
}

export function coarsenLocationPoint(
  point: { lat: number; lng: number } | null | undefined,
): { coarseLat: number; coarseLng: number } | null {
  if (!point) return null;
  if (
    !Number.isFinite(point.lat) ||
    !Number.isFinite(point.lng) ||
    Math.abs(point.lat) > 90 ||
    Math.abs(point.lng) > 180
  ) {
    return null;
  }
  if (point.lat === 0 && point.lng === 0) return null;
  const coarseLat = Math.round(point.lat / COARSE_GRID_DEGREES) * COARSE_GRID_DEGREES;
  const coarseLng = Math.round(point.lng / COARSE_GRID_DEGREES) * COARSE_GRID_DEGREES;
  return {
    coarseLat: Math.max(-90, Math.min(90, Number(coarseLat.toFixed(2)))),
    coarseLng: Math.max(-180, Math.min(180, Number(coarseLng.toFixed(2)))),
  };
}

export function computeNearbyDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function computeCompassBearing(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): { degrees: number; cardinal: string } {
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const degrees = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const cardinal = dirs[Math.round(degrees / 45) % 8];
  return { degrees: Math.round(degrees), cardinal };
}

export function estimateTravelTimeMinutes(
  distanceKm: number,
  mode: 'driving' | 'motorcycle' | 'walking' = 'driving',
): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return 0;
  const speedKmh = mode === 'walking' ? 4.8 : mode === 'motorcycle' ? 35 : 45;
  return Math.max(1, Math.round((distanceKm / speedKmh) * 60));
}

export function formatDistanceBand(distanceKm: number): string {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return '—';
  if (distanceKm < 1) return `${Math.max(50, Math.round(distanceKm * 1000 / 50) * 50)} m`;
  if (distanceKm < 10) return `${distanceKm.toFixed(1)} km`;
  return `${Math.round(distanceKm)} km`;
}

/**
 * Coarse approximate distance band shown BEFORE location-sharing acceptance.
 * Intentionally avoids exact meters or decimals so users cannot triangulate someone.
 */
export function formatApproximateDistanceBand(distanceKm: number): string {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return '—';
  if (distanceKm < 2) return '< 2 km';
  if (distanceKm < 5) return '~2–5 km';
  if (distanceKm < 10) return '~5–10 km';
  if (distanceKm < 25) return '~10–25 km';
  if (distanceKm < 50) return '~25–50 km';
  return '> 50 km';
}

export function isWithinNearbyRadius(
  distanceKm: number | null,
  radius: NearbySearchRadiusKm,
  isApproximate: boolean,
): boolean {
  if (radius === 'all') return true;
  if (distanceKm === null || !Number.isFinite(distanceKm)) return false;
  // For a ~2.2 km coarse grid cell, allow 1 km filter to include same/bordering cell matches
  const effectiveMaxKm = isApproximate && radius === 1 ? 2.2 : radius;
  return distanceKm <= effectiveMaxKm;
}

export function filterNearbyDirectoryByRadius(params: {
  users: NearbyPresenceRecord[];
  authorizedLocations: NearbyLiveLocationRecord[];
  viewerUid: string;
  viewerOrigin: { lat: number; lng: number } | null;
  radius: NearbySearchRadiusKm;
  searchQuery?: string;
}): NearbyDirectoryEntry[] {
  const { users, authorizedLocations, viewerUid, viewerOrigin, radius } = params;
  const q = (params.searchQuery || '').trim().toLowerCase();

  const authMap = new Map<string, NearbyLiveLocationRecord>();
  for (const loc of authorizedLocations) {
    if (canExposeExactNearbyLocation(loc, viewerUid)) {
      authMap.set(loc.ownerUid, loc);
    }
  }

  const entries: NearbyDirectoryEntry[] = [];
  for (const presence of users) {
    if (!canShowInNearbyDirectory(presence, viewerUid)) continue;
    if (q) {
      const matchesName = presence.displayName.toLowerCase().includes(q);
      const matchesArea = (presence.areaLabel || '').toLowerCase().includes(q);
      if (!matchesName && !matchesArea) continue;
    }

    const authorizedLoc = authMap.get(presence.ownerUid);
    const isAuthorized = Boolean(authorizedLoc);

    let distanceKind: NearbyDirectoryEntry['distanceKind'] = 'unknown';
    let distanceKm: number | null = null;
    let distanceLabel: string | null = null;

    if (viewerOrigin && authorizedLoc) {
      distanceKm = computeNearbyDistanceKm(viewerOrigin, authorizedLoc);
      distanceKind = 'exact';
      distanceLabel = formatDistanceBand(distanceKm);
    } else if (
      viewerOrigin &&
      typeof presence.coarseLat === 'number' &&
      Number.isFinite(presence.coarseLat) &&
      typeof presence.coarseLng === 'number' &&
      Number.isFinite(presence.coarseLng) &&
      !(presence.coarseLat === 0 && presence.coarseLng === 0)
    ) {
      distanceKm = computeNearbyDistanceKm(viewerOrigin, {
        lat: presence.coarseLat,
        lng: presence.coarseLng,
      });
      distanceKind = 'approximate';
      distanceLabel = formatApproximateDistanceBand(distanceKm);
    }

    if (!isWithinNearbyRadius(distanceKm, radius, distanceKind === 'approximate')) {
      continue;
    }

    entries.push({
      presence,
      isAuthorized,
      distanceKind,
      distanceKm,
      distanceLabel,
    });
  }

  entries.sort((a, b) => {
    const aHas = a.distanceKm !== null;
    const bHas = b.distanceKm !== null;
    if (aHas && bHas) {
      const diff = (a.distanceKm as number) - (b.distanceKm as number);
      if (Math.abs(diff) > 0.05) return diff;
    } else if (aHas !== bHas) {
      return aHas ? -1 : 1;
    }
    return a.presence.displayName.localeCompare(b.presence.displayName);
  });

  return entries;
}

export function formatEtaLabel(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '< 1 min';
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

export function buildExternalNavigationUrl(
  dest: { lat: number; lng: number },
  origin?: { lat: number; lng: number } | null,
  mode: 'driving' | 'two-wheeler' | 'walking' = 'driving',
): string {
  const params = new URLSearchParams({
    api: '1',
    destination: `${dest.lat.toFixed(6)},${dest.lng.toFixed(6)}`,
    travelmode: mode,
  });
  if (origin && Number.isFinite(origin.lat) && Number.isFinite(origin.lng)) {
    params.set('origin', `${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`);
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function validateNearbyGpsFix(
  fix: RawGpsFixInput,
  previousFix: { lat: number; lng: number; timestampMs: number } | null,
  nowMs: number = Date.now(),
): GpsFixValidationResult {
  if (
    !Number.isFinite(fix.lat) ||
    !Number.isFinite(fix.lng) ||
    Math.abs(fix.lat) > 90 ||
    Math.abs(fix.lng) > 180
  ) {
    return { valid: false, spoofFlagged: true, reason: 'invalid_coords' };
  }

  if (fix.lat === 0 && fix.lng === 0) {
    return { valid: false, spoofFlagged: true, reason: 'null_island' };
  }

  if (!Number.isFinite(fix.accuracyMeters) || fix.accuracyMeters < 0 || fix.accuracyMeters > MAX_NEARBY_ACCURACY_METERS) {
    return { valid: false, spoofFlagged: false, reason: 'low_accuracy' };
  }

  if (!Number.isFinite(fix.timestampMs) || nowMs - fix.timestampMs > MAX_NEARBY_STALE_MS) {
    return { valid: false, spoofFlagged: false, reason: 'stale_timestamp' };
  }

  if (fix.timestampMs - nowMs > MAX_NEARBY_FUTURE_SKEW_MS) {
    return { valid: false, spoofFlagged: true, reason: 'future_timestamp' };
  }

  if (typeof fix.speedMps === 'number' && Number.isFinite(fix.speedMps)) {
    const reportedKmh = fix.speedMps * 3.6;
    if (reportedKmh < 0 || reportedKmh > MAX_PLAUSIBLE_SPEED_KMH) {
      return {
        valid: false,
        spoofFlagged: true,
        reason: 'implausible_speed',
        computedSpeedKmh: Math.round(reportedKmh),
      };
    }
  }

  // Flag suspicious mock-location signature (exact 0m accuracy while moving)
  if (fix.accuracyMeters === 0 && typeof fix.speedMps === 'number' && fix.speedMps > 2) {
    return { valid: false, spoofFlagged: true, reason: 'suspicious_zero_accuracy' };
  }

  if (previousFix && Number.isFinite(previousFix.timestampMs)) {
    const elapsedSec = (fix.timestampMs - previousFix.timestampMs) / 1000;
    if (elapsedSec >= 2) {
      const distKm = computeNearbyDistanceKm(previousFix, fix);
      const speedKmh = (distKm / elapsedSec) * 3600;
      if (distKm > 0.5 && speedKmh > MAX_PLAUSIBLE_SPEED_KMH) {
        return {
          valid: false,
          spoofFlagged: true,
          reason: 'teleport_jump',
          computedSpeedKmh: Math.round(speedKmh),
        };
      }
      return { valid: true, spoofFlagged: false, computedSpeedKmh: Math.round(speedKmh) };
    }
  }

  return {
    valid: true,
    spoofFlagged: false,
    computedSpeedKmh:
      typeof fix.speedMps === 'number' && Number.isFinite(fix.speedMps) && fix.speedMps >= 0
        ? Math.round(fix.speedMps * 3.6)
        : undefined,
  };
}

export function isNearbySignalFresh(timestampIso: string | undefined, nowMs = Date.now()): boolean {
  if (!timestampIso) return false;
  const parsed = Date.parse(timestampIso);
  if (!Number.isFinite(parsed)) return false;
  return nowMs - parsed <= DEFAULT_STALE_SIGNAL_MS;
}

export function sanitizeAreaLabel(raw: string | undefined): string {
  if (!raw) return '';
  // Strip digits-heavy street numbers / phone-like sequences so private addresses/phones are never stored here
  return raw
    .replace(/\+?\d[\d\s\-()]{5,}\d/g, '')
    .trim()
    .slice(0, 80);
}
