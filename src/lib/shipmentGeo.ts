import type { DeliveryTrackingLog, Shipment } from '../types/domain';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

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

export function isQuotaExceededMapsError(err: unknown): boolean {
  if (!err) return false;
  const raw =
    typeof err === 'string'
      ? err
      : err instanceof Error
        ? `${err.name} ${err.message}`
        : JSON.stringify(err);
  const upper = raw.toUpperCase();
  return (
    upper.includes('OVER_QUERY_LIMIT') ||
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('OVERQUOTAMAPERROR') ||
    upper.includes('QUOTAEXCEEDEDERROR') ||
    /\b429\b/.test(upper)
  );
}
