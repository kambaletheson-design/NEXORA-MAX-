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

export type MapLayerMode = 'roadmap' | 'satellite' | 'hybrid';

export const DEFAULT_ESRI_SATELLITE_TILE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const DEFAULT_ESRI_SATELLITE_ATTRIBUTION =
  'Imagery &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a>, Maxar, Earthstar Geographics, and the GIS User Community';

export const DEFAULT_ESRI_REFERENCE_LABELS_URL =
  'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';
export const DEFAULT_ESRI_REFERENCE_LABELS_ATTRIBUTION =
  'Labels &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a>';

export const NASA_GIBS_ATTRIBUTION =
  'Earth Observation &copy; <a href="https://earthdata.nasa.gov/eosdis/science-system-description/eosdis-components/gibs" target="_blank" rel="noopener noreferrer">NASA EOSDIS GIBS</a> (VIIRS)';

export const SATELLITE_IMAGERY_DISCLAIMER =
  'Satellite imagery provides geographic and environmental context only — not live vehicle tracking. Vehicle positions come solely from real GPS/GNSS telemetry.';

export interface ResolvedMapLayerBundle {
  mode: MapLayerMode;
  base: MapTileConfig;
  overlayLabels?: {
    urlTemplate: string;
    attribution: string;
    maxZoom: number;
    minZoom: number;
  };
  isSatelliteImagery: boolean;
  providerLabel: string;
}

/**
 * Returns YYYY-MM-DD lagged by `lagDays` (default 2) so NASA GIBS global daily
 * VIIRS reflectance tiles are reliably populated without 404 gaps.
 */
export function getDefaultNasaGibsDateIso(nowMs: number = Date.now(), lagDays: number = 2): string {
  const safeLag = Math.max(1, Math.min(14, Math.round(lagDays)));
  const d = new Date(nowMs - safeLag * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/**
 * Builds a legitimate NASA EOSDIS GIBS WMTS tile URL for global VIIRS true-color imagery.
 * Never returns fake data; tiles are public Earth observation composites (maxNativeZoom: 9).
 */
export function buildNasaGibsTileUrl(dateIso?: string): {
  urlTemplate: string;
  dateIso: string;
  attribution: string;
  maxNativeZoom: number;
  maxZoom: number;
} {
  const validDate =
    typeof dateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateIso.trim())
      ? dateIso.trim()
      : getDefaultNasaGibsDateIso();
  return {
    urlTemplate: `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_SNPP_CorrectedReflectance_TrueColor/default/${validDate}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`,
    dateIso: validDate,
    attribution: NASA_GIBS_ATTRIBUTION,
    maxNativeZoom: 9,
    maxZoom: 18,
  };
}

export function resolveSentinelTileConfig(
  envOverride?: Record<string, string | undefined>,
): { configured: boolean; urlTemplate: string; attribution: string } {
  let rawUrl = envOverride?.VITE_SENTINEL_TILE_URL;
  if (!envOverride) {
    try {
      rawUrl = import.meta.env.VITE_SENTINEL_TILE_URL;
    } catch {
      // Non-Vite runtime
    }
  }
  const safe = sanitizeTileUrl(rawUrl);
  if (!safe) {
    return { configured: false, urlTemplate: '', attribution: '' };
  }
  return {
    configured: true,
    urlTemplate: safe,
    attribution:
      'Copernicus Sentinel data &copy; <a href="https://dataspace.copernicus.eu/" target="_blank" rel="noopener noreferrer">ESA Copernicus</a>',
  };
}

export function resolveMapLayerConfig(
  mode: MapLayerMode,
  envOverride?: Record<string, string | undefined>,
): ResolvedMapLayerBundle {
  if (mode === 'roadmap') {
    return {
      mode: 'roadmap',
      base: resolveMapTileConfig(envOverride),
      isSatelliteImagery: false,
      providerLabel: 'OpenStreetMap',
    };
  }

  let rawSatUrl = envOverride?.VITE_SATELLITE_TILE_URL;
  if (!envOverride) {
    try {
      rawSatUrl = import.meta.env.VITE_SATELLITE_TILE_URL;
    } catch {
      // Non-Vite runtime
    }
  }
  const satUrl = sanitizeTileUrl(rawSatUrl) || DEFAULT_ESRI_SATELLITE_TILE_URL;
  const sentinel = resolveSentinelTileConfig(envOverride);

  const satBase: MapTileConfig = {
    urlTemplate: satUrl,
    attribution: satUrl.includes('arcgisonline.com')
      ? DEFAULT_ESRI_SATELLITE_ATTRIBUTION
      : sentinel.configured && satUrl === sentinel.urlTemplate
        ? sentinel.attribution
        : DEFAULT_ESRI_SATELLITE_ATTRIBUTION,
    maxZoom: satUrl.includes('arcgisonline.com') ? 18 : 19,
    minZoom: 2,
    detectRetina: false,
    updateWhenIdle: true,
    updateWhenZooming: false,
    keepBuffer: 2,
    isDefaultPublicOsm: false,
  };

  if (mode === 'hybrid') {
    return {
      mode: 'hybrid',
      base: satBase,
      overlayLabels: {
        urlTemplate: DEFAULT_ESRI_REFERENCE_LABELS_URL,
        attribution: DEFAULT_ESRI_REFERENCE_LABELS_ATTRIBUTION,
        maxZoom: 18,
        minZoom: 2,
      },
      isSatelliteImagery: true,
      providerLabel: 'Esri World Imagery + Labels',
    };
  }

  return {
    mode: 'satellite',
    base: satBase,
    isSatelliteImagery: true,
    providerLabel: satUrl.includes('arcgisonline.com') ? 'Esri World Imagery' : 'Satellite Imagery',
  };
}

