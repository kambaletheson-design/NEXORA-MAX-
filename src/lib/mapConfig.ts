export interface MapTileConfig {
  urlTemplate: string;
  attribution: string;
  subdomains?: string | string[];
  maxZoom: number;
  minZoom: number;
  detectRetina: boolean;
  updateWhenIdle: boolean;
  updateWhenZooming: boolean;
  keepBuffer: number;
  isDefaultPublicOsm: boolean;
}

export const DEFAULT_OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const DEFAULT_OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

function sanitizeTileUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^["']|["']$/g, '');
  if (!trimmed) return null;
  try {
    const testCandidate = trimmed
      .replace(/\{s\}/g, 'a')
      .replace(/\{x\}/g, '0')
      .replace(/\{y\}/g, '0')
      .replace(/\{z\}/g, '0');
    const parsed = new URL(testCandidate);
    if (parsed.protocol === 'https:') {
      return trimmed;
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

function parseMaxZoom(raw: string | undefined): number {
  if (!raw) return 19;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 19;
  return Math.max(10, Math.min(20, Math.round(n)));
}

function parseSubdomains(raw: string | undefined): string | string[] {
  if (!raw) return '';
  const cleaned = raw.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return '';
  if (cleaned.includes(',')) {
    return cleaned
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return cleaned;
}

export function resolveMapTileConfig(envOverride?: Record<string, string | undefined>): MapTileConfig {
  let rawTileUrl: string | undefined = envOverride?.VITE_MAP_TILE_URL;
  let rawAttr: string | undefined = envOverride?.VITE_MAP_TILE_ATTRIBUTION;
  let rawSubdomains: string | undefined = envOverride?.VITE_MAP_TILE_SUBDOMAINS;
  let rawMaxZoom: string | undefined = envOverride?.VITE_MAP_MAX_ZOOM;
  if (!envOverride) {
    try {
      rawTileUrl = import.meta.env.VITE_MAP_TILE_URL;
      rawAttr = import.meta.env.VITE_MAP_TILE_ATTRIBUTION;
      rawSubdomains = import.meta.env.VITE_MAP_TILE_SUBDOMAINS;
      rawMaxZoom = import.meta.env.VITE_MAP_MAX_ZOOM;
    } catch {
      // Non-Vite runtime
    }
  }

  const configuredUrl = sanitizeTileUrl(rawTileUrl);
  const urlTemplate = configuredUrl || DEFAULT_OSM_TILE_URL;
  const isDefaultPublicOsm = urlTemplate.includes('tile.openstreetmap.org');

  const rawAttribution = rawAttr?.trim().replace(/^["']|["']$/g, '');
  const attribution = rawAttribution || DEFAULT_OSM_ATTRIBUTION;

  return {
    urlTemplate,
    attribution,
    subdomains: parseSubdomains(rawSubdomains),
    maxZoom: parseMaxZoom(rawMaxZoom),
    minZoom: 2,
    // Low-bandwidth optimization for Android & metered mobile networks
    detectRetina: false,
    updateWhenIdle: true,
    updateWhenZooming: false,
    keepBuffer: 2,
    isDefaultPublicOsm,
  };
}

export function getMapTileConfig(): MapTileConfig {
  return resolveMapTileConfig();
}

export type RoutingProviderType = 'osrm' | 'openrouteservice' | 'custom_geojson' | 'none';

export interface RoutingProviderConfig {
  enabled: boolean;
  providerType: RoutingProviderType;
  baseUrl: string;
}

function sanitizeRoutingUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    // Reject public demo OSRM server as an unconfigured/commercial dependency
    if (parsed.hostname === 'router.project-osrm.org') {
      return null;
    }
    if (parsed.protocol === 'https:') {
      return trimmed;
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveRoutingProviderConfig(
  envOverride?: Record<string, string | undefined>,
): RoutingProviderConfig {
  let envType: string | undefined = envOverride?.VITE_ROUTING_PROVIDER_TYPE;
  let envUrl: string | undefined = envOverride?.VITE_ROUTING_PROVIDER_URL;
  if (!envOverride) {
    try {
      envType = import.meta.env.VITE_ROUTING_PROVIDER_TYPE;
      envUrl = import.meta.env.VITE_ROUTING_PROVIDER_URL;
    } catch {
      // Non-Vite runtime
    }
  }

  const rawType = (envType || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .toLowerCase();
  const baseUrl = sanitizeRoutingUrl(envUrl);

  if (!baseUrl) {
    return {
      enabled: false,
      providerType: 'none',
      baseUrl: '',
    };
  }

  const providerType: RoutingProviderType =
    rawType === 'osrm' || rawType === 'openrouteservice' || rawType === 'custom_geojson'
      ? rawType
      : 'osrm';

  return {
    enabled: true,
    providerType,
    baseUrl,
  };
}

export function getRoutingProviderConfig(): RoutingProviderConfig {
  return resolveRoutingProviderConfig();
}
