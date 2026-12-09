import type { DeliveryTrackingLog, Shipment } from '../types/domain';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface HubCoordPreset {
  label: string;
  lat: number;
  lng: number;
}

export const COMMON_HUB_COORDS: HubCoordPreset[] = [
  { label: 'Dar es Salaam (Port / Kariakoo)', lat: -6.8161, lng: 39.2804 },
  { label: 'Arusha Central Hub', lat: -3.3869, lng: 36.6830 },
  { label: 'Mwanza Lake Zone Hub', lat: -2.5164, lng: 32.9175 },
  { label: 'Dodoma Capital Hub', lat: -6.1630, lng: 35.7516 },
  { label: 'Mbeya Southern Highlands', lat: -8.9094, lng: 33.4608 },
  { label: 'Tanga Port Hub', lat: -5.0689, lng: 39.0988 },
  { label: 'Morogoro Transit Junction', lat: -6.8278, lng: 37.6591 },
  { label: 'Nairobi Industrial Area', lat: -1.3032, lng: 36.8548 },
  { label: 'Mombasa Port', lat: -4.0435, lng: 39.6682 },
  { label: 'Kampala Freight Depot', lat: 0.3476, lng: 32.5825 },
  { label: 'Kigali Logistics Hub', lat: -1.9441, lng: 30.0619 },
  { label: 'Lusaka Corridor Depot', lat: -15.3875, lng: 28.3228 },
];

export interface ResolvedShipmentCoordinates {
  origin?: LatLngPoint;
  destination?: LatLngPoint;
  current?: LatLngPoint;
  currentSource: 'shipment' | 'tracking_log' | 'none';
  latestCheckpointNote?: string;
}

export function isValidLat(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -90 && value <= 90;
}

export function isValidLng(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -180 && value <= 180;
}

export function isValidCoordPair(lat: unknown, lng: unknown): boolean {
  return isValidLat(lat) && isValidLng(lng);
}

export function parseOptionalCoord(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(6)) : undefined;
}

export function formatCoordPair(point: LatLngPoint): string {
  return `${point.lat.toFixed(4)}, ${point.lng.toFixed(4)}`;
}

/**
 * Resolves origin, destination, and live checkpoint coordinates strictly from
 * the shipment document and consented delivery_tracking_logs entries.
 * Never fabricates or guesses coordinates.
 */
export function resolveShipmentCoordinates(
  shipment: Shipment,
  trackingLogs: DeliveryTrackingLog[] = [],
): ResolvedShipmentCoordinates {
  const origin =
    isValidLat(shipment.originLat) && isValidLng(shipment.originLng)
      ? { lat: shipment.originLat, lng: shipment.originLng }
      : undefined;

  const destination =
    isValidLat(shipment.destinationLat) && isValidLng(shipment.destinationLng)
      ? { lat: shipment.destinationLat, lng: shipment.destinationLng }
      : undefined;

  const consentedLog = trackingLogs.find(
    (log) =>
      log.consentGranted === true &&
      (log.shipmentId === shipment.id || log.trackingCode === shipment.trackingCode) &&
      isValidLat(log.latitude) &&
      isValidLng(log.longitude),
  );

  if (isValidLat(shipment.currentLat) && isValidLng(shipment.currentLng)) {
    return {
      origin,
      destination,
      current: { lat: shipment.currentLat, lng: shipment.currentLng },
      currentSource: 'shipment',
      latestCheckpointNote: consentedLog?.locationNote,
    };
  }

  if (consentedLog && isValidLat(consentedLog.latitude) && isValidLng(consentedLog.longitude)) {
    return {
      origin,
      destination,
      current: { lat: consentedLog.latitude, lng: consentedLog.longitude },
      currentSource: 'tracking_log',
      latestCheckpointNote: consentedLog.locationNote,
    };
  }

  return {
    origin,
    destination,
    currentSource: 'none',
  };
}

export function hasRouteEndpoints(coords: ResolvedShipmentCoordinates): boolean {
  return Boolean(coords.origin && coords.destination);
}

export function hasAnyCoordinate(coords: ResolvedShipmentCoordinates): boolean {
  return Boolean(coords.origin || coords.destination || coords.current);
}

/**
 * Great-circle Haversine distance in kilometers between two recorded coordinates.
 */
export function computeHaversineKm(a: LatLngPoint, b: LatLngPoint): number {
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

/**
 * Builds the ordered list of real recorded coordinate points along a shipment corridor.
 * Strictly returns only recorded points (never invents intermediate waypoints).
 */
export function buildRecordedRoutePoints(coords: ResolvedShipmentCoordinates): LatLngPoint[] {
  const pts: LatLngPoint[] = [];
  if (coords.origin) pts.push(coords.origin);
  if (coords.current) {
    const sameAsOrigin =
      coords.origin &&
      Math.abs(coords.current.lat - coords.origin.lat) < 0.0002 &&
      Math.abs(coords.current.lng - coords.origin.lng) < 0.0002;
    const sameAsDest =
      coords.destination &&
      Math.abs(coords.current.lat - coords.destination.lat) < 0.0002 &&
      Math.abs(coords.current.lng - coords.destination.lng) < 0.0002;
    if (!sameAsOrigin && !sameAsDest) {
      pts.push(coords.current);
    }
  }
  if (coords.destination) pts.push(coords.destination);
  return pts;
}

/**
 * Calculates total direct corridor distance across recorded endpoints/checkpoints (in km).
 */
export function computeDirectCorridorKm(coords: ResolvedShipmentCoordinates): number | null {
  const pts = buildRecordedRoutePoints(coords);
  if (pts.length < 2) return null;
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) {
    total += computeHaversineKm(pts[i - 1], pts[i]);
  }
  return Number(total.toFixed(1));
}

