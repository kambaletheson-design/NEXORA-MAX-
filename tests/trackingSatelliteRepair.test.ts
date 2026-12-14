import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import {
  buildNasaGibsTileUrl,
  DEFAULT_ESRI_REFERENCE_LABELS_URL,
  DEFAULT_ESRI_SATELLITE_TILE_URL,
  getDefaultNasaGibsDateIso,
  resolveMapLayerConfig,
  resolveSentinelTileConfig,
  SATELLITE_IMAGERY_DISCLAIMER,
} from '../src/lib/mapConfig.ts';
import { evaluateGpsSignal } from '../shared/nexoraTrackEngine.ts';
import { registerGlobalTrackingRoutes } from '../api/_trackingRoutes.ts';
import type { LiveLocationRecord, Shipment } from '../src/types/domain.ts';

test('resolveMapLayerConfig returns real OSM, Esri Satellite, and Hybrid label layers', () => {
  const roadmap = resolveMapLayerConfig('roadmap', {});
  assert.equal(roadmap.isSatelliteImagery, false);
  assert.match(roadmap.base.urlTemplate, /tile\.openstreetmap\.org/);

  const satellite = resolveMapLayerConfig('satellite', {});
  assert.equal(satellite.isSatelliteImagery, true);
  assert.equal(satellite.base.urlTemplate, DEFAULT_ESRI_SATELLITE_TILE_URL);
  assert.equal(satellite.overlayLabels, undefined);

  const hybrid = resolveMapLayerConfig('hybrid', {});
  assert.equal(hybrid.isSatelliteImagery, true);
  assert.equal(hybrid.base.urlTemplate, DEFAULT_ESRI_SATELLITE_TILE_URL);
  assert.equal(hybrid.overlayLabels?.urlTemplate, DEFAULT_ESRI_REFERENCE_LABELS_URL);
});

test('NASA GIBS VIIRS URL uses safe 2-day default lag and validates explicit ISO date', () => {
  const nowMs = Date.parse('2026-12-14T12:00:00Z');
  const lagged = getDefaultNasaGibsDateIso(nowMs, 2);
  assert.equal(lagged, '2026-12-12');

  const explicit = buildNasaGibsTileUrl('2026-12-10');
  assert.equal(explicit.dateIso, '2026-12-10');
  assert.match(explicit.urlTemplate, /VIIRS_SNPP_CorrectedReflectance_TrueColor\/default\/2026-12-10/);
  assert.equal(explicit.maxNativeZoom, 9);

  const invalid = buildNasaGibsTileUrl('not-a-date');
  assert.match(invalid.dateIso, /^\d{4}-\d{2}-\d{2}$/);
});

test('resolveSentinelTileConfig sanitizes URLs and rejects insecure non-localhost HTTP', () => {
  assert.equal(resolveSentinelTileConfig({}).configured, false);
  assert.equal(
    resolveSentinelTileConfig({ VITE_SENTINEL_TILE_URL: 'http://evil.example.com/{z}/{x}/{y}.png' }).configured,
    false,
  );
  assert.equal(
    resolveSentinelTileConfig({ VITE_SENTINEL_TILE_URL: 'javascript:alert(1)' }).configured,
    false,
  );
  const ok = resolveSentinelTileConfig({
    VITE_SENTINEL_TILE_URL: 'https://sh.dataspace.copernicus.eu/ogc/wmts/test/{z}/{x}/{y}.png',
  });
  assert.equal(ok.configured, true);
  assert.match(ok.attribution, /Copernicus/);
});

test('evaluateGpsSignal never marks stale or missing timestamps as live', () => {
  const nowMs = Date.parse('2026-12-14T12:00:00Z');
  const stale = evaluateGpsSignal({
    liveGpsEnabled: true,
    gpsConsentGranted: true,
    lastGpsUpdateAt: '2026-12-14T11:40:00Z',
    hasCurrentCoords: true,
    nowMs,
  });
  assert.equal(stale.isLive, false);
  assert.equal(stale.reason, 'stale');

  const fresh = evaluateGpsSignal({
    liveGpsEnabled: true,
    gpsConsentGranted: true,
    lastGpsUpdateAt: '2026-12-14T11:58:00Z',
    hasCurrentCoords: true,
    nowMs,
  });
  assert.equal(fresh.isLive, true);

  const missingTs = evaluateGpsSignal({
    liveGpsEnabled: true,
    gpsConsentGranted: true,
    lastGpsUpdateAt: undefined,
    hasCurrentCoords: true,
    nowMs,
  });
  assert.equal(missingTs.isLive, false);
});

async function withTrackingServer(
  opts: {
    shipment?: Shipment | null;
    liveLocation?: LiveLocationRecord | null;
    nowMs?: number;
  },
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());
  registerGlobalTrackingRoutes(app, {
    firestoreBase: 'https://firestore.example.invalid/v1/projects/p/databases/d',
    projectId: 'p',
    databaseId: 'd',
    verifyFirebaseIdToken: async (token) =>
      token === 'owner-token'
        ? { uid: 'owner-1', email: 'owner@example.com', emailVerified: true, disabled: false }
        : null,
    verifyBusinessMemberPermission: async () => ({ ok: false, status: 403, error: 'denied' }),
    decodeFirestoreFields: () => ({}),
    mintAdminAccessToken: async () => null,
    deps: {
      nowMs: () => opts.nowMs ?? Date.parse('2026-12-14T12:00:00Z'),
      resolveTrackingAccessContext: async () => ({
        shipment: opts.shipment ?? null,
        liveLocation: opts.liveLocation ?? null,
        isLogisticsMember: false,
      }),
    },
  });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('GET /api/satellite/config exposes non-secret provider metadata and imagery disclaimer', async () => {
  await withTrackingServer({}, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/satellite/config`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      imageryDisclaimer: string;
      layers: Array<{ id: string; status: string }>;
      hardwareGateway: { adaptersCount: number };
    };
    assert.match(data.imageryDisclaimer, /NOT live vehicle tracking/i);
    assert.ok(data.layers.some((l) => l.id === 'esri_world_imagery' && l.status === 'active_builtin'));
    assert.ok(data.layers.some((l) => l.id === 'nasa_gibs_viirs' && l.status === 'active_builtin'));
    assert.ok(data.hardwareGateway.adaptersCount >= 8);
    assert.match(SATELLITE_IMAGERY_DISCLAIMER, /not live vehicle tracking/i);
  });
});

test('POST /api/track/access reports stale GPS honestly and never fabricates timestampUtc as now', async () => {
  const nowMs = Date.parse('2026-12-14T12:00:00Z');
  const staleShipment = {
    id: 'shp-1',
    trackingCode: 'NXR-2026-ABC123',
    businessId: 'biz-1',
    ownerId: 'owner-1',
    origin: 'Dar es Salaam',
    destination: 'Dodoma',
    status: 'in_transit',
    liveGpsEnabled: true,
    gpsConsentGranted: true,
    currentLat: -6.7924,
    currentLng: 39.2083,
    lastGpsUpdateAt: '2026-12-14T10:00:00Z',
  } as unknown as Shipment;

  await withTrackingServer({ shipment: staleShipment, nowMs }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/track/access`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner-token',
      },
      body: JSON.stringify({ trackingCode: 'NXR-2026-ABC123' }),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      liveGpsAuthorized: boolean;
      connectionStatus: string;
      liveLocation: LiveLocationRecord | null;
    };
    assert.equal(data.liveGpsAuthorized, true);
    assert.equal(data.connectionStatus, 'stale');
    assert.equal(data.liveLocation?.signalHealth, 'gps_signal_lost');
    assert.equal(data.liveLocation?.timestampUtc, '2026-12-14T10:00:00Z');
  });

  const missingTsShipment = {
    ...staleShipment,
    lastGpsUpdateAt: undefined,
  } as unknown as Shipment;

  await withTrackingServer({ shipment: missingTsShipment, nowMs }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/track/access`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner-token',
      },
      body: JSON.stringify({ trackingCode: 'NXR-2026-ABC123' }),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      connectionStatus: string;
      liveLocation: LiveLocationRecord | null;
    };
    assert.equal(data.connectionStatus, 'offline');
    assert.equal(data.liveLocation?.timestampUtc, '');
    assert.notEqual(data.liveLocation?.signalHealth, 'live');
  });
});
