import type { LatLngPoint } from './shipmentGeo';
import {
  getRoutingProviderConfig,
  type RoutingProviderConfig,
} from './mapConfig';

export interface RoadRouteResult {
  coordinates: LatLngPoint[];
  distanceKm: number;
  durationMinutes: number;
  providerLabel: string;
}

const ROUTE_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 60;

interface CachedRouteEntry {
  expiresAt: number;
  value: RoadRouteResult | null;
}

const routeCache = new Map<string, CachedRouteEntry>();

function buildRouteCacheKey(points: LatLngPoint[], config: RoutingProviderConfig): string {
  const coordKey = points
    .map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`)
    .join('|');
  return `${config.providerType}:${config.baseUrl}:${coordKey}`;
}

export function clearRouteCache(): void {
  routeCache.clear();
}

function isValidCoordPair(pt: LatLngPoint): boolean {
  return (
    Number.isFinite(pt.lat) &&
    Number.isFinite(pt.lng) &&
    pt.lat >= -90 &&
    pt.lat <= 90 &&
    pt.lng >= -180 &&
    pt.lng <= 180
  );
}

function extractGeoJsonLineCoordinates(rawCoords: unknown): LatLngPoint[] {
  if (!Array.isArray(rawCoords)) return [];
  const points: LatLngPoint[] = [];
  for (const item of rawCoords) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const lng = Number(item[0]);
    const lat = Number(item[1]);
    if (isValidCoordPair({ lat, lng })) {
      points.push({ lat, lng });
    }
  }
  return points;
}

/**
 * Fetches genuine road geometry between ordered waypoints using a configured external routing provider.
 * Returns `null` when routing is unconfigured or unavailable — never fabricates straight-line polylines.
 */
export async function fetchRoadRoute(params: {
  waypoints: LatLngPoint[];
  configOverride?: RoutingProviderConfig;
  signal?: AbortSignal;
}): Promise<RoadRouteResult | null> {
  const cleanPoints = params.waypoints.filter(isValidCoordPair);
  if (cleanPoints.length < 2) return null;

  const config = params.configOverride || getRoutingProviderConfig();
  if (!config.enabled || config.providerType === 'none' || !config.baseUrl) {
    return null;
  }

  const cacheKey = buildRouteCacheKey(cleanPoints, config);
  const cached = routeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  const onExternalAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onExternalAbort);

  try {
    let result: RoadRouteResult | null = null;

    if (config.providerType === 'openrouteservice') {
      const endpoint = `${config.baseUrl}/v2/directions/driving-car/geojson`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(config.apiKey ? { Authorization: config.apiKey } : {}),
        },
        body: JSON.stringify({
          coordinates: cleanPoints.map((p) => [p.lng, p.lat]),
        }),
        signal: controller.signal,
      });

      if (res.ok) {
        const json = (await res.json()) as {
          features?: Array<{
            geometry?: { coordinates?: unknown };
            properties?: { summary?: { distance?: number; duration?: number } };
          }>;
        };
        const feat = json.features?.[0];
        const coords = extractGeoJsonLineCoordinates(feat?.geometry?.coordinates);
        const meters = Number(feat?.properties?.summary?.distance || 0);
        const seconds = Number(feat?.properties?.summary?.duration || 0);
        if (coords.length >= 2 && meters > 0) {
          result = {
            coordinates: coords,
            distanceKm: Math.round((meters / 1000) * 10) / 10,
            durationMinutes: Math.max(1, Math.round(seconds / 60)),
            providerLabel: 'OpenRouteService',
          };
        }
      }
    } else {
      // OSRM / Custom GeoJSON compatible API: /route/v1/driving/lng1,lat1;lng2,lat2?overview=full&geometries=geojson
      const coordsPath = cleanPoints.map((p) => `${p.lng},${p.lat}`).join(';');
      const query = new URLSearchParams({
        overview: 'full',
        geometries: 'geojson',
      });
      const url = `${config.baseUrl}/route/v1/driving/${coordsPath}?${query.toString()}`;
      const res = await fetch(url, {
        method: 'GET',
        headers: config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : undefined,
        signal: controller.signal,
      });

      if (res.ok) {
        const json = (await res.json()) as {
          routes?: Array<{
            geometry?: { coordinates?: unknown };
            distance?: number;
            duration?: number;
          }>;
        };
        const route = json.routes?.[0];
        const coords = extractGeoJsonLineCoordinates(route?.geometry?.coordinates);
        const meters = Number(route?.distance || 0);
        const seconds = Number(route?.duration || 0);
        if (coords.length >= 2 && meters > 0) {
          result = {
            coordinates: coords,
            distanceKm: Math.round((meters / 1000) * 10) / 10,
            durationMinutes: Math.max(1, Math.round(seconds / 60)),
            providerLabel: config.providerType === 'osrm' ? 'OSRM Road Routing' : 'Road Routing API',
          };
        }
      }
    }

    if (routeCache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = routeCache.keys().next().value;
      if (firstKey) routeCache.delete(firstKey);
    }
    routeCache.set(cacheKey, {
      expiresAt: Date.now() + ROUTE_CACHE_TTL_MS,
      value: result,
    });
    return result;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }
}
