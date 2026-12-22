import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  detectGpsSpoofingAnomaly,
  evaluateGeofenceAndDeviation,
  normalizeHardwareTelemetryPayload,
  validateTelemetryTimestampSkew,
} from '../shared/gpsGatewayEngine.js';
import {
  DEFAULT_GPS_STALE_THRESHOLD_SEC,
  evaluateGpsSignal,
} from '../shared/nexoraTrackEngine.js';
import {
  SUPPORTED_GPS_ADAPTERS,
  SATELLITE_DATA_PROVIDERS,
} from '../shared/gpsGatewayEngine.js';
import {
  canExposeLiveGpsToViewer,
  DEFAULT_ACCESS_TOKEN_TTL_HOURS,
} from '../shared/personalTrackingEngine.js';
import {
  canCollectDriverGps,
  computeGpsRetentionExpiryIso,
} from '../shared/driverGpsConsent.js';
import type {
  GeofenceAlertEvent,
  GeofenceZone,
  GpsAdapterKey,
  GpsDevice,
  GpsProvider,
  LiveLocationRecord,
  Shipment,
  ShipmentParticipant,
  TrackingInvite,
  TrackingPermission,
} from '../src/types/domain.js';
import {
  driverHeartbeatSchema,
  geofenceCreateSchema,
  gpsDeviceAssignSchema,
  gpsDeviceDisconnectSchema,
  gpsDeviceRegisterSchema,
  gpsProviderCreateSchema,
  SlidingWindowRateLimiter,
  timingSafeSecretEqual,
  trackingAccessCheckSchema,
  trackingRevokeSchema,
  trackingShareTokenCreateSchema,
} from './_securityMiddleware.js';

export interface VerifiedAccountLite {
  uid: string;
  email: string;
  emailVerified: boolean;
  disabled: boolean;
}

export interface TrackingGatewayDeps {
  verifyToken?: (token: string) => Promise<VerifiedAccountLite | null>;
  verifyBusinessAccess?: (
    firestoreBase: string,
    token: string,
    uid: string,
    businessId: string,
    requiredPerm?: 'logistics',
  ) => Promise<{ ok: true; ownerId: string; isOwner: boolean } | { ok: false; status: number; error: string }>;
  getServiceAccessToken?: () => Promise<string | null>;
  fetchFn?: typeof fetch;
  nowMs?: () => number;
  // Optional storage overrides for deterministic integration testing
  findDeviceByExternalId?: (externalId: string) => Promise<GpsDevice | null>;
  findProviderById?: (providerId: string) => Promise<GpsProvider | null>;
  findGeofencesByBusiness?: (businessId: string) => Promise<GeofenceZone[]>;
  fetchRouteHistory?: (params: {
    entityId: string;
    businessId?: string;
    limit?: number;
  }) => Promise<Array<Record<string, unknown>>>;
  persistDeviceTelemetryUpdate?: (params: {
    device: GpsDevice;
    liveLocation?: LiveLocationRecord | null;
    deviceUpdates: Partial<GpsDevice>;
    auditEvent?: {
      eventType:
        | 'invalid_device_auth'
        | 'replay_blocked'
        | 'gps_spoofing_flagged'
        | 'unauthorized_tracking_attempt'
        | 'expired_token_rejected'
        | 'revoked_access_rejected'
        | 'gps_consent_revoked'
        | 'device_registered'
        | 'device_disconnected'
        | 'geofence_breach'
        | 'route_deviation'
        | 'unusual_movement';
      severity: 'low' | 'medium' | 'high' | 'critical';
      details: string;
    };
  }) => Promise<void>;
  resolveTrackingAccessContext?: (params: {
    trackingCode: string;
    tokenHash?: string;
    viewerUid?: string;
    viewerEmail?: string;
  }) => Promise<{
    shipment: Shipment | null;
    participant?: ShipmentParticipant | null;
    invite?: TrackingInvite | null;
    permission?: TrackingPermission | null;
    tokenMatched?: boolean;
    liveLocation?: LiveLocationRecord | null;
    isLogisticsMember?: boolean;
  }>;
}

export function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

export function verifyHmacSha256Signature(params: {
  secret: string;
  payload: string;
  providedSignature: string;
}): boolean {
  const expected = crypto
    .createHmac('sha256', params.secret)
    .update(params.payload, 'utf8')
    .digest('hex');
  const cleanProvided = params.providedSignature.replace(/^sha256=/i, '').trim().toLowerCase();
  return timingSafeSecretEqual(expected, cleanProvided);
}

function encodeFsVal(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => encodeFsVal(item)) } };
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('__serverTimestamp' in obj) {
      return { timestampValue: new Date().toISOString() };
    }
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) fields[k] = encodeFsVal(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeFsFields(obj: Record<string, unknown>): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = encodeFsVal(v);
    }
  }
  return fields;
}

export function registerGlobalTrackingRoutes(
  app: Express,
  ctx: {
    firestoreBase: string;
    projectId: string;
    databaseId: string;
    verifyFirebaseIdToken: (token: string) => Promise<VerifiedAccountLite | null>;
    verifyBusinessMemberPermission: (
      firestoreBase: string,
      token: string,
      uid: string,
      businessId: string,
      requiredPerm?: 'logistics',
      fetchImpl?: typeof fetch,
    ) => Promise<{ ok: true; ownerId: string; isOwner: boolean } | { ok: false; status: number; error: string }>;
    decodeFirestoreFields: (fields: Record<string, Record<string, unknown>> | undefined) => Record<string, unknown>;
    mintAdminAccessToken: () => Promise<string | null>;
    deps?: TrackingGatewayDeps;
  },
): void {
  const gpsIngestLimiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: 120,
    prefix: 'gps-ingest',
  });
  const trackingSensitiveLimiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: 60,
    prefix: 'track-api',
  });

  // In-memory replay nonce, last telemetry, and geofence presence guard (pruned continuously)
  const replayNonces = new Map<string, number>();
  const lastTelemetryByDeviceId = new Map<
    string,
    { lat: number; lng: number; timestampUtc: string }
  >();
  const lastGeofencePresenceByEntity = new Map<string, Set<string>>();

  const nowFn = () => (ctx.deps?.nowMs ? ctx.deps.nowMs() : Date.now());
  const fetchImpl = ctx.deps?.fetchFn ?? fetch;

  const loadBusinessGeofences = async (
    businessId: string,
    authToken?: string | null,
  ): Promise<GeofenceZone[]> => {
    if (ctx.deps?.findGeofencesByBusiness) {
      return ctx.deps.findGeofencesByBusiness(businessId);
    }
    if (!authToken) return [];
    try {
      const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'geofences' }],
            where: {
              compositeFilter: {
                op: 'AND',
                filters: [
                  { fieldFilter: { field: { fieldPath: 'businessId' }, op: 'EQUAL', value: { stringValue: businessId } } },
                  { fieldFilter: { field: { fieldPath: 'active' }, op: 'EQUAL', value: { booleanValue: true } } },
                ],
              },
            },
            limit: 60,
          },
        }),
      });
      if (!qRes.ok) return [];
      const rows = (await qRes.json().catch(() => [])) as Array<{
        document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
      }>;
      if (!Array.isArray(rows)) return [];
      return rows
        .filter((r) => r.document?.name)
        .map((r) => {
          const docId = r.document!.name!.split('/').pop() || '';
          const decoded = ctx.decodeFirestoreFields(r.document!.fields);
          return { ...(decoded as unknown as GeofenceZone), id: String(decoded.id || docId) };
        });
    } catch {
      return [];
    }
  };

  const pruneReplayNonces = (nowMs: number) => {
    for (const [key, exp] of replayNonces.entries()) {
      if (exp <= nowMs) replayNonces.delete(key);
    }
  };

  const requireVerifiedCaller = async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    const token = authHeader.slice(7).trim();
    const verifyFn = ctx.deps?.verifyToken ?? ctx.verifyFirebaseIdToken;
    const account = await verifyFn(token);
    if (!account) {
      res.status(401).json({ error: 'Invalid or expired authentication token.' });
      return null;
    }
    if (account.disabled) {
      res.status(403).json({ error: 'Account disabled.' });
      return null;
    }
    if (!account.emailVerified) {
      res.status(403).json({ error: 'Verified email required.' });
      return null;
    }
    return { token, account };
  };

  const writeAuditWithAuth = async (params: {
    authToken: string;
    businessId: string;
    ownerId: string;
    actorUid?: string;
    eventType:
      | 'invalid_device_auth'
      | 'replay_blocked'
      | 'gps_spoofing_flagged'
      | 'unauthorized_tracking_attempt'
      | 'expired_token_rejected'
      | 'revoked_access_rejected'
      | 'gps_consent_revoked'
      | 'device_registered'
      | 'device_disconnected'
      | 'geofence_breach'
      | 'route_deviation'
      | 'unusual_movement';
    severity: 'low' | 'medium' | 'high' | 'critical';
    targetId?: string;
    details: string;
  }) => {
    const nowIso = new Date(nowFn()).toISOString();
    const logId = `seclog_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const docData = {
      id: logId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      ...(params.actorUid ? { actorUid: params.actorUid } : {}),
      eventType: params.eventType,
      severity: params.severity,
      ...(params.targetId ? { targetId: params.targetId } : {}),
      details: params.details.slice(0, 500),
      timestampUtc: nowIso,
      createdAt: { __serverTimestamp: true },
    };
    await fetchImpl(
      `${ctx.firestoreBase}/documents/security_audit_logs/${encodeURIComponent(logId)}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.authToken}`,
        },
        body: JSON.stringify({ fields: encodeFsFields(docData) }),
      },
    ).catch(() => undefined);
  };

  // -------------------------------------------------------------------------
  // 1. Connect GPS Hardware Provider
  // -------------------------------------------------------------------------
  app.post('/api/gps/providers', trackingSensitiveLimiter.middleware(), async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = gpsProviderCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid GPS provider configuration.' });
        return;
      }

      const accessCheck = ctx.deps?.verifyBusinessAccess
        ? await ctx.deps.verifyBusinessAccess(
            ctx.firestoreBase,
            caller.token,
            caller.account.uid,
            parsed.data.businessId,
            'logistics',
          )
        : await ctx.verifyBusinessMemberPermission(
            ctx.firestoreBase,
            caller.token,
            caller.account.uid,
            parsed.data.businessId,
            'logistics',
            fetchImpl,
          );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }

      const providerId = `gprov_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const rawSecret = `nxp_${crypto.randomBytes(24).toString('hex')}`;
      const secretHash = sha256Hex(rawSecret);
      const secretPreview = `••••${rawSecret.slice(-6)}`;
      const webhookPath = `/api/gps/ingest/${parsed.data.adapter}`;

      const providerDoc = {
        id: providerId,
        businessId: parsed.data.businessId,
        ownerId: accessCheck.ownerId,
        name: parsed.data.name,
        adapter: parsed.data.adapter,
        webhookPath,
        ...(parsed.data.apiEndpoint ? { apiEndpoint: parsed.data.apiEndpoint } : {}),
        authMode: parsed.data.authMode,
        secretHash,
        secretPreview,
        status: 'active',
        createdBy: caller.account.uid,
        createdAt: { __serverTimestamp: true },
        updatedAt: { __serverTimestamp: true },
      };

      const fsRes = await fetchImpl(
        `${ctx.firestoreBase}/documents/gps_providers/${encodeURIComponent(providerId)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${caller.token}`,
          },
          body: JSON.stringify({ fields: encodeFsFields(providerDoc) }),
        },
      );
      if (!fsRes.ok) {
        res.status(502).json({ error: 'Unable to save GPS provider configuration.' });
        return;
      }

      res.json({
        provider: {
          ...providerDoc,
          createdAt: new Date(nowFn()).toISOString(),
          updatedAt: new Date(nowFn()).toISOString(),
        },
        webhookUrl: webhookPath,
        oneTimeSecret: rawSecret,
      });
    } catch (err) {
      console.error('GPS provider create error:', err);
      res.status(500).json({ error: 'Unable to register GPS provider.' });
    }
  });

  // -------------------------------------------------------------------------
  // 2. Register GPS Hardware Device
  // -------------------------------------------------------------------------
  app.post('/api/gps/devices', trackingSensitiveLimiter.middleware(), async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = gpsDeviceRegisterSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid GPS device registration data.' });
        return;
      }

      const accessCheck = ctx.deps?.verifyBusinessAccess
        ? await ctx.deps.verifyBusinessAccess(
            ctx.firestoreBase,
            caller.token,
            caller.account.uid,
            parsed.data.businessId,
            'logistics',
          )
        : await ctx.verifyBusinessMemberPermission(
            ctx.firestoreBase,
            caller.token,
            caller.account.uid,
            parsed.data.businessId,
            'logistics',
            fetchImpl,
          );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }

      const deviceId = `gdev_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const rawIngestToken = `nxdev_${crypto.randomBytes(24).toString('hex')}`;
      const ingestTokenHash = sha256Hex(rawIngestToken);
      const tokenPreview = `••••${rawIngestToken.slice(-6)}`;

      const deviceDoc = {
        id: deviceId,
        businessId: parsed.data.businessId,
        ownerId: accessCheck.ownerId,
        ...(parsed.data.providerId ? { providerId: parsed.data.providerId } : {}),
        adapter: parsed.data.adapter,
        deviceName: parsed.data.deviceName,
        hardwareImeiOrSerial: parsed.data.hardwareImeiOrSerial,
        ...(parsed.data.assignedVehicleId
          ? { assignedVehicleId: parsed.data.assignedVehicleId }
          : {}),
        ...(parsed.data.assignedVehicleReg
          ? { assignedVehicleReg: parsed.data.assignedVehicleReg }
          : {}),
        ingestTokenHash,
        tokenPreview,
        connectionStatus: 'offline',
        createdBy: caller.account.uid,
        createdAt: { __serverTimestamp: true },
        updatedAt: { __serverTimestamp: true },
      };

      const fsRes = await fetchImpl(
        `${ctx.firestoreBase}/documents/gps_devices/${encodeURIComponent(deviceId)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${caller.token}`,
          },
          body: JSON.stringify({ fields: encodeFsFields(deviceDoc) }),
        },
      );
      if (!fsRes.ok) {
        res.status(502).json({ error: 'Unable to save GPS device.' });
        return;
      }

      await writeAuditWithAuth({
        authToken: caller.token,
        businessId: parsed.data.businessId,
        ownerId: accessCheck.ownerId,
        actorUid: caller.account.uid,
        eventType: 'device_registered',
        severity: 'low',
        targetId: deviceId,
        details: `Registered GPS device ${parsed.data.deviceName} (${parsed.data.hardwareImeiOrSerial})`,
      });

      res.json({
        device: {
          ...deviceDoc,
          createdAt: new Date(nowFn()).toISOString(),
          updatedAt: new Date(nowFn()).toISOString(),
        },
        webhookUrl: `/api/gps/ingest/${parsed.data.adapter}`,
        oneTimeIngestToken: rawIngestToken,
      });
    } catch (err) {
      console.error('GPS device register error:', err);
      res.status(500).json({ error: 'Unable to register GPS device.' });
    }
  });

  // -------------------------------------------------------------------------
  // 3. Assign GPS Device to Vehicle
  // -------------------------------------------------------------------------
  app.post(
    '/api/gps/devices/:deviceId/assign',
    trackingSensitiveLimiter.middleware(),
    async (req, res) => {
      try {
        const caller = await requireVerifiedCaller(req, res);
        if (!caller) return;
        const deviceId = String(req.params.deviceId || '').trim();
        const parsed = gpsDeviceAssignSchema.safeParse(req.body);
        if (!parsed.success || !deviceId) {
          res.status(400).json({ error: 'Valid deviceId, businessId, vehicleId, and vehicleReg are required.' });
          return;
        }

        const accessCheck = ctx.deps?.verifyBusinessAccess
          ? await ctx.deps.verifyBusinessAccess(
              ctx.firestoreBase,
              caller.token,
              caller.account.uid,
              parsed.data.businessId,
              'logistics',
            )
          : await ctx.verifyBusinessMemberPermission(
              ctx.firestoreBase,
              caller.token,
              caller.account.uid,
              parsed.data.businessId,
              'logistics',
              fetchImpl,
            );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({ error: accessCheck.error });
          return;
        }

        const devRes = await fetchImpl(
          `${ctx.firestoreBase}/documents/gps_devices/${encodeURIComponent(deviceId)}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${caller.token}` },
          },
        );
        if (!devRes.ok) {
          res.status(404).json({ error: 'GPS device not found.' });
          return;
        }
        const devJson = (await devRes.json()) as {
          fields?: Record<string, Record<string, unknown>>;
        };
        const devData = ctx.decodeFirestoreFields(devJson.fields);
        if (devData.businessId !== parsed.data.businessId) {
          res.status(403).json({ error: 'Forbidden: Device belongs to another workspace.' });
          return;
        }

        await fetchImpl(
          `${ctx.firestoreBase}/documents/gps_devices/${encodeURIComponent(deviceId)}?updateMask.fieldPaths=assignedVehicleId&updateMask.fieldPaths=assignedVehicleReg&updateMask.fieldPaths=updatedAt`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${caller.token}`,
            },
            body: JSON.stringify({
              fields: encodeFsFields({
                assignedVehicleId: parsed.data.vehicleId,
                assignedVehicleReg: parsed.data.vehicleReg,
                updatedAt: { __serverTimestamp: true },
              }),
            }),
          },
        );

        await fetchImpl(
          `${ctx.firestoreBase}/documents/vehicles/${encodeURIComponent(parsed.data.vehicleId)}?updateMask.fieldPaths=gpsDeviceId&updateMask.fieldPaths=gpsDeviceName&updateMask.fieldPaths=gpsAdapter&updateMask.fieldPaths=gpsSourceType&updateMask.fieldPaths=updatedAt`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${caller.token}`,
            },
            body: JSON.stringify({
              fields: encodeFsFields({
                gpsDeviceId: deviceId,
                gpsDeviceName: String(devData.deviceName || ''),
                gpsAdapter: String(devData.adapter || 'custom_fleet_webhook'),
                gpsSourceType: 'gps_hardware',
                updatedAt: { __serverTimestamp: true },
              }),
            }),
          },
        );

        res.json({ ok: true, deviceId, vehicleId: parsed.data.vehicleId });
      } catch (err) {
        console.error('GPS device assign error:', err);
        res.status(500).json({ error: 'Unable to assign GPS device.' });
      }
    },
  );

  // -------------------------------------------------------------------------
  // 4. Disconnect GPS Device
  // -------------------------------------------------------------------------
  app.post(
    '/api/gps/devices/:deviceId/disconnect',
    trackingSensitiveLimiter.middleware(),
    async (req, res) => {
      try {
        const caller = await requireVerifiedCaller(req, res);
        if (!caller) return;
        const deviceId = String(req.params.deviceId || '').trim();
        const parsed = gpsDeviceDisconnectSchema.safeParse(req.body);
        if (!parsed.success || !deviceId) {
          res.status(400).json({ error: 'Valid deviceId and businessId required.' });
          return;
        }

        const accessCheck = ctx.deps?.verifyBusinessAccess
          ? await ctx.deps.verifyBusinessAccess(
              ctx.firestoreBase,
              caller.token,
              caller.account.uid,
              parsed.data.businessId,
              'logistics',
            )
          : await ctx.verifyBusinessMemberPermission(
              ctx.firestoreBase,
              caller.token,
              caller.account.uid,
              parsed.data.businessId,
              'logistics',
              fetchImpl,
            );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({ error: accessCheck.error });
          return;
        }

        await fetchImpl(
          `${ctx.firestoreBase}/documents/gps_devices/${encodeURIComponent(deviceId)}?updateMask.fieldPaths=connectionStatus&updateMask.fieldPaths=lastAnomalyReason&updateMask.fieldPaths=updatedAt`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${caller.token}`,
            },
            body: JSON.stringify({
              fields: encodeFsFields({
                connectionStatus: 'disconnected',
                lastAnomalyReason: parsed.data.reason || 'Disconnected by operator',
                updatedAt: { __serverTimestamp: true },
              }),
            }),
          },
        );

        await writeAuditWithAuth({
          authToken: caller.token,
          businessId: parsed.data.businessId,
          ownerId: accessCheck.ownerId,
          actorUid: caller.account.uid,
          eventType: 'device_disconnected',
          severity: 'medium',
          targetId: deviceId,
          details: `GPS device ${deviceId} disconnected: ${parsed.data.reason || 'Operator action'}`,
        });

        res.json({ ok: true, deviceId, connectionStatus: 'disconnected' });
      } catch (err) {
        console.error('GPS device disconnect error:', err);
        res.status(500).json({ error: 'Unable to disconnect GPS device.' });
      }
    },
  );

  // -------------------------------------------------------------------------
  // 5. Universal GPS Hardware Webhook Ingest Gateway
  // -------------------------------------------------------------------------
  const handleHardwareIngest = async (req: Request, res: Response) => {
    try {
      const adapterParam = String(
        req.params.adapter || req.body?.adapter || 'custom_fleet_webhook',
      ) as GpsAdapterKey;
      const allowedAdapters: GpsAdapterKey[] = [
        'teltonika_json',
        'traccar_osmand',
        'queclink_json',
        'concox_json',
        'custom_fleet_webhook',
        'satellite_iot_iridium',
        'satellite_iot_orbcomm',
        'satellite_iot_swarm',
      ];
      if (!allowedAdapters.includes(adapterParam)) {
        res.status(400).json({ errorCode: 'UNSUPPORTED_ADAPTER', error: 'Unsupported GPS adapter.' });
        return;
      }

      const nowMs = nowFn();
      const norm = normalizeHardwareTelemetryPayload(
        adapterParam,
        (req.body || {}) as Record<string, unknown>,
        nowMs,
      );
      if (norm.ok === false) {
        res.status(400).json({ errorCode: 'MALFORMED_TELEMETRY', error: norm.error });
        return;
      }
      const packet = norm.packet;

      // Resolve device record either via injected dep or Admin REST query
      let adminToken: string | null = null;
      let device: GpsDevice | null = null;
      if (ctx.deps?.findDeviceByExternalId) {
        device = await ctx.deps.findDeviceByExternalId(packet.deviceExternalId);
      } else {
        adminToken = ctx.deps?.getServiceAccessToken
          ? await ctx.deps.getServiceAccessToken()
          : await ctx.mintAdminAccessToken();
        if (!adminToken) {
          res.status(503).json({
            errorCode: 'GATEWAY_SERVICE_UNAVAILABLE',
            error: 'Hardware ingest requires server service credentials.',
          });
          return;
        }
        const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'gps_devices' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'hardwareImeiOrSerial' },
                  op: 'EQUAL',
                  value: { stringValue: packet.deviceExternalId },
                },
              },
              limit: 1,
            },
          }),
        });
        if (qRes.ok) {
          const rows = (await qRes.json().catch(() => [])) as Array<{
            document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
          }>;
          const hit = rows.find((r) => r.document?.name);
          if (hit?.document?.fields) {
            const docId = hit.document.name!.split('/').pop() || '';
            const decoded = ctx.decodeFirestoreFields(hit.document.fields);
            device = { ...(decoded as unknown as GpsDevice), id: String(decoded.id || docId) };
          }
        }
      }

      if (!device) {
        res.status(401).json({
          errorCode: 'INVALID_DEVICE_AUTH',
          error: 'Unrecognized GPS hardware device or missing authentication.',
        });
        return;
      }

      if (device.connectionStatus === 'disconnected') {
        res.status(403).json({
          errorCode: 'DEVICE_DISCONNECTED',
          error: 'This GPS hardware unit has been disconnected.',
        });
        return;
      }

      // Authenticate Bearer device token OR HMAC-SHA256 signature
      const authHeader = req.headers.authorization || '';
      const deviceTokenHeader = String(req.headers['x-nexora-device-token'] || '');
      const bearerToken = authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : deviceTokenHeader.trim();
      const hmacSig = String(req.headers['x-nexora-signature'] || '').trim();

      let authenticated = false;
      if (bearerToken && timingSafeSecretEqual(sha256Hex(bearerToken), device.ingestTokenHash)) {
        authenticated = true;
      } else if (hmacSig) {
        // Optional HMAC signature against device ingestTokenHash (as shared key) or provider secret
        const tsHeader = String(req.headers['x-nexora-timestamp'] || '');
        const signedPayload = tsHeader
          ? `${tsHeader}.${JSON.stringify(req.body || {})}`
          : JSON.stringify(req.body || {});
        if (
          verifyHmacSha256Signature({
            secret: device.ingestTokenHash,
            payload: signedPayload,
            providedSignature: hmacSig,
          })
        ) {
          authenticated = true;
        }
      }

      if (!authenticated) {
        if (ctx.deps?.persistDeviceTelemetryUpdate) {
          await ctx.deps.persistDeviceTelemetryUpdate({
            device,
            deviceUpdates: {},
            auditEvent: {
              eventType: 'invalid_device_auth',
              severity: 'high',
              details: `Rejected unauthenticated telemetry push for device ${device.id} (${packet.deviceExternalId}).`,
            },
          });
        } else if (adminToken) {
          await writeAuditWithAuth({
            authToken: adminToken,
            businessId: device.businessId,
            ownerId: device.ownerId,
            eventType: 'invalid_device_auth',
            severity: 'high',
            targetId: device.id,
            details: `Rejected unauthenticated telemetry push for device ${device.id}.`,
          });
        }
        res.status(401).json({
          errorCode: 'INVALID_DEVICE_AUTH',
          error: 'Device authentication failed.',
        });
        return;
      }

      // Timestamp skew check
      const skewCheck = validateTelemetryTimestampSkew({
        timestampUtc: packet.timestampUtc,
        nowMs,
      });
      if (!skewCheck.ok) {
        res.status(400).json({
          errorCode: skewCheck.reason,
          error: 'Telemetry timestamp outside acceptable window.',
        });
        return;
      }

      // Replay nonce / duplicate coordinate-timestamp check
      pruneReplayNonces(nowMs);
      const replayKey = packet.nonce
        ? `${device.id}:nonce:${packet.nonce}`
        : `${device.id}:ts:${packet.timestampUtc}:${packet.lat ?? 'x'}:${packet.lng ?? 'y'}`;
      if (replayNonces.has(replayKey)) {
        if (ctx.deps?.persistDeviceTelemetryUpdate) {
          await ctx.deps.persistDeviceTelemetryUpdate({
            device,
            deviceUpdates: {},
            auditEvent: {
              eventType: 'replay_blocked',
              severity: 'high',
              details: `Blocked replayed telemetry packet (${replayKey}) for device ${device.id}.`,
            },
          });
        }
        res.status(409).json({
          errorCode: 'REPLAY_BLOCKED',
          error: 'Duplicate or replayed telemetry packet rejected.',
        });
        return;
      }
      replayNonces.set(replayKey, nowMs + 30 * 60 * 1000);

      // Handle explicit GPS signal loss cleanly without inventing coordinates
      if (!packet.hasValidFix || packet.lat === null || packet.lng === null) {
        const commIso = new Date(nowMs).toISOString();
        const deviceUpdates: Partial<GpsDevice> = {
          connectionStatus: 'gps_signal_lost',
          lastCommunicationAtIso: commIso,
          ...(packet.batteryPct !== undefined ? { batteryPct: packet.batteryPct } : {}),
          lastAnomalyReason: packet.rejectionReason || 'GPS_SIGNAL_LOST',
        };
        if (ctx.deps?.persistDeviceTelemetryUpdate) {
          await ctx.deps.persistDeviceTelemetryUpdate({
            device,
            deviceUpdates,
            liveLocation: null,
          });
        } else if (adminToken) {
          await fetchImpl(
            `${ctx.firestoreBase}/documents/gps_devices/${encodeURIComponent(device.id)}?updateMask.fieldPaths=connectionStatus&updateMask.fieldPaths=lastCommunicationAtIso&updateMask.fieldPaths=lastAnomalyReason&updateMask.fieldPaths=updatedAt`,
            {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
              },
              body: JSON.stringify({
                fields: encodeFsFields({
                  ...deviceUpdates,
                  updatedAt: { __serverTimestamp: true },
                }),
              }),
            },
          );
          if (device.assignedVehicleId) {
            await fetchImpl(
              `${ctx.firestoreBase}/documents/vehicles/${encodeURIComponent(device.assignedVehicleId)}?updateMask.fieldPaths=operationalStatus&updateMask.fieldPaths=gpsSignalHealth&updateMask.fieldPaths=updatedAt`,
              {
                method: 'PATCH',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${adminToken}`,
                },
                body: JSON.stringify({
                  fields: encodeFsFields({
                    operationalStatus: 'gps_signal_lost',
                    gpsSignalHealth: 'gps_signal_lost',
                    updatedAt: { __serverTimestamp: true },
                  }),
                }),
              },
            );
          }
        }
        res.json({
          ok: true,
          deviceId: device.id,
          signalHealth: 'gps_signal_lost',
          operationalStatus: 'gps_signal_lost',
          storedCoordinates: false,
        });
        return;
      }

      // GPS Spoofing / Impossible speed jump detection
      const prevPoint =
        lastTelemetryByDeviceId.get(device.id) ||
        (typeof device.lastLat === 'number' &&
        typeof device.lastLng === 'number' &&
        device.lastValidFixAtIso
          ? {
              lat: device.lastLat,
              lng: device.lastLng,
              timestampUtc: device.lastValidFixAtIso,
            }
          : undefined);
      const spoofCheck = detectGpsSpoofingAnomaly({
        prevLat: prevPoint?.lat,
        prevLng: prevPoint?.lng,
        prevTimestampUtc: prevPoint?.timestampUtc,
        nextLat: packet.lat,
        nextLng: packet.lng,
        nextTimestampUtc: packet.timestampUtc,
        reportedSpeedKmh: packet.speedKmh,
      });
      if (spoofCheck.anomalous) {
        const anomalyMsg = `Flagged impossible GPS velocity (${spoofCheck.impliedSpeedKmh ?? 'N/A'} km/h, ${spoofCheck.reason})`;
        if (ctx.deps?.persistDeviceTelemetryUpdate) {
          await ctx.deps.persistDeviceTelemetryUpdate({
            device,
            deviceUpdates: {
              lastCommunicationAtIso: new Date(nowMs).toISOString(),
              lastAnomalyReason: anomalyMsg,
            },
            auditEvent: {
              eventType: 'gps_spoofing_flagged',
              severity: 'critical',
              details: anomalyMsg,
            },
          });
        } else if (adminToken) {
          await writeAuditWithAuth({
            authToken: adminToken,
            businessId: device.businessId,
            ownerId: device.ownerId,
            eventType: 'gps_spoofing_flagged',
            severity: 'critical',
            targetId: device.id,
            details: anomalyMsg,
          });
        }
        res.status(422).json({
          errorCode: 'GPS_SPOOFING_FLAGGED',
          error: 'Anomalous GPS jump or implausible speed detected and quarantined.',
          impliedSpeedKmh: spoofCheck.impliedSpeedKmh,
        });
        return;
      }

      lastTelemetryByDeviceId.set(device.id, {
        lat: packet.lat,
        lng: packet.lng,
        timestampUtc: packet.timestampUtc,
      });

      const commIso = new Date(nowMs).toISOString();
      const liveLocationId = device.assignedVehicleId || device.id;
      const liveLoc: LiveLocationRecord = {
        id: liveLocationId,
        entityType: 'vehicle',
        ...(device.assignedVehicleId ? { vehicleId: device.assignedVehicleId } : {}),
        deviceId: device.id,
        businessId: device.businessId,
        ownerId: device.ownerId,
        lat: packet.lat,
        lng: packet.lng,
        ...(packet.speedKmh !== undefined ? { speedKmh: packet.speedKmh } : {}),
        ...(packet.headingDeg !== undefined ? { headingDeg: packet.headingDeg } : {}),
        ...(packet.accuracyMeters !== undefined
          ? { accuracyMeters: packet.accuracyMeters }
          : {}),
        ...(packet.batteryPct !== undefined ? { batteryPct: packet.batteryPct } : {}),
        ...(packet.gnssConstellation ? { gnssConstellation: packet.gnssConstellation } : {}),
        ...(packet.satellitesCount !== undefined ? { satellitesCount: packet.satellitesCount } : {}),
        ...(packet.hdop !== undefined ? { hdop: packet.hdop } : {}),
        ...(packet.altitudeMeters !== undefined ? { altitudeMeters: packet.altitudeMeters } : {}),
        sourceType: 'gps_hardware',
        signalHealth: 'live',
        operationalStatus: packet.operationalStatus,
        consentGranted: true,
        timestampUtc: packet.timestampUtc,
      };

      const deviceUpdates: Partial<GpsDevice> = {
        connectionStatus: 'online',
        lastCommunicationAtIso: commIso,
        lastValidFixAtIso: packet.timestampUtc,
        lastLat: packet.lat,
        lastLng: packet.lng,
        ...(packet.speedKmh !== undefined ? { lastSpeedKmh: packet.speedKmh } : {}),
        ...(packet.headingDeg !== undefined ? { lastHeadingDeg: packet.headingDeg } : {}),
        ...(packet.accuracyMeters !== undefined
          ? { lastAccuracyMeters: packet.accuracyMeters }
          : {}),
        ...(packet.batteryPct !== undefined ? { batteryPct: packet.batteryPct } : {}),
        ...(packet.gnssConstellation ? { gnssConstellation: packet.gnssConstellation } : {}),
        ...(packet.satellitesCount !== undefined ? { satellitesCount: packet.satellitesCount } : {}),
        ...(packet.hdop !== undefined ? { hdop: packet.hdop } : {}),
        ...(packet.altitudeMeters !== undefined ? { altitudeMeters: packet.altitudeMeters } : {}),
        lastAnomalyReason: '',
      };

      const businessGeofences = await loadBusinessGeofences(device.businessId, adminToken);
      const prevInsideSet = lastGeofencePresenceByEntity.get(liveLocationId);
      const geoEval = evaluateGeofenceAndDeviation({
        entityId: liveLocationId,
        lat: packet.lat,
        lng: packet.lng,
        geofences: businessGeofences,
        previouslyInsideIds: prevInsideSet,
        timestampUtc: packet.timestampUtc,
      });
      lastGeofencePresenceByEntity.set(liveLocationId, new Set(geoEval.insideGeofenceIds));

      if (ctx.deps?.persistDeviceTelemetryUpdate) {
        await ctx.deps.persistDeviceTelemetryUpdate({
          device,
          deviceUpdates,
          liveLocation: liveLoc,
          ...(geoEval.alerts.length > 0
            ? {
                auditEvent: {
                  eventType:
                    geoEval.alerts[0].eventType === 'route_deviation'
                      ? 'route_deviation'
                      : 'geofence_breach',
                  severity: geoEval.alerts[0].severity,
                  details: geoEval.alerts[0].message,
                },
              }
            : {}),
        });
      } else if (adminToken) {
        const deviceUpdateMasks = [
          'connectionStatus',
          'lastCommunicationAtIso',
          'lastValidFixAtIso',
          'lastLat',
          'lastLng',
          'lastAnomalyReason',
          'updatedAt',
          ...(packet.speedKmh !== undefined ? ['lastSpeedKmh'] : []),
          ...(packet.headingDeg !== undefined ? ['lastHeadingDeg'] : []),
          ...(packet.accuracyMeters !== undefined ? ['lastAccuracyMeters'] : []),
          ...(packet.batteryPct !== undefined ? ['batteryPct'] : []),
          ...(packet.gnssConstellation ? ['gnssConstellation'] : []),
          ...(packet.satellitesCount !== undefined ? ['satellitesCount'] : []),
          ...(packet.hdop !== undefined ? ['hdop'] : []),
          ...(packet.altitudeMeters !== undefined ? ['altitudeMeters'] : []),
        ]
          .map((fp) => `updateMask.fieldPaths=${encodeURIComponent(fp)}`)
          .join('&');

        await fetchImpl(
          `${ctx.firestoreBase}/documents/gps_devices/${encodeURIComponent(device.id)}?${deviceUpdateMasks}`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              fields: encodeFsFields({
                ...deviceUpdates,
                updatedAt: { __serverTimestamp: true },
              }),
            }),
          },
        );

        await fetchImpl(
          `${ctx.firestoreBase}/documents/live_locations/${encodeURIComponent(liveLocationId)}`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              fields: encodeFsFields({
                ...liveLoc,
                updatedAt: { __serverTimestamp: true },
              }),
            }),
          },
        );

        if (device.assignedVehicleId) {
          await fetchImpl(
            `${ctx.firestoreBase}/documents/vehicles/${encodeURIComponent(device.assignedVehicleId)}?updateMask.fieldPaths=currentLat&updateMask.fieldPaths=currentLng&updateMask.fieldPaths=lastGpsUpdateAt&updateMask.fieldPaths=lastSpeedKmh&updateMask.fieldPaths=gpsAccuracyMeters&updateMask.fieldPaths=operationalStatus&updateMask.fieldPaths=gpsSignalHealth&updateMask.fieldPaths=gpsSourceType&updateMask.fieldPaths=updatedAt`,
            {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
              },
              body: JSON.stringify({
                fields: encodeFsFields({
                  currentLat: packet.lat,
                  currentLng: packet.lng,
                  lastGpsUpdateAt: packet.timestampUtc,
                  ...(packet.speedKmh !== undefined ? { lastSpeedKmh: packet.speedKmh } : {}),
                  ...(packet.accuracyMeters !== undefined
                    ? { gpsAccuracyMeters: packet.accuracyMeters }
                    : {}),
                  operationalStatus: packet.operationalStatus,
                  gpsSignalHealth: 'live',
                  gpsSourceType: 'gps_hardware',
                  updatedAt: { __serverTimestamp: true },
                }),
              }),
            },
          );
        }

        const chunkId = `tel_${device.id}_${nowMs.toString(36)}`;
        await fetchImpl(
          `${ctx.firestoreBase}/documents/telemetry_chunks/${encodeURIComponent(chunkId)}`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              fields: encodeFsFields({
                id: chunkId,
                entityId: liveLocationId,
                entityType: 'vehicle',
                businessId: device.businessId,
                ownerId: device.ownerId,
                lat: packet.lat,
                lng: packet.lng,
                ...(packet.speedKmh !== undefined ? { speedKmh: packet.speedKmh } : {}),
                ...(packet.headingDeg !== undefined ? { headingDeg: packet.headingDeg } : {}),
                ...(packet.accuracyMeters !== undefined
                  ? { accuracyMeters: packet.accuracyMeters }
                  : {}),
                ...(packet.batteryPct !== undefined ? { batteryPct: packet.batteryPct } : {}),
                ...(packet.gnssConstellation ? { gnssConstellation: packet.gnssConstellation } : {}),
                ...(packet.satellitesCount !== undefined ? { satellitesCount: packet.satellitesCount } : {}),
                ...(packet.hdop !== undefined ? { hdop: packet.hdop } : {}),
                ...(packet.altitudeMeters !== undefined ? { altitudeMeters: packet.altitudeMeters } : {}),
                sourceType: 'gps_hardware',
                timestampUtc: packet.timestampUtc,
                createdAt: { __serverTimestamp: true },
              }),
            }),
          },
        );

        for (const geoAlert of geoEval.alerts) {
          await writeAuditWithAuth({
            authToken: adminToken,
            businessId: device.businessId,
            ownerId: device.ownerId,
            eventType: geoAlert.eventType === 'route_deviation' ? 'route_deviation' : 'geofence_breach',
            severity: geoAlert.severity,
            targetId: liveLocationId,
            details: geoAlert.message,
          });
        }
      }

      res.json({
        ok: true,
        deviceId: device.id,
        adapter: packet.adapter,
        signalHealth: 'live',
        operationalStatus: packet.operationalStatus,
        timestampUtc: packet.timestampUtc,
        storedCoordinates: true,
        ...(packet.gnssConstellation ? { gnssConstellation: packet.gnssConstellation } : {}),
        ...(packet.satellitesCount !== undefined ? { satellitesCount: packet.satellitesCount } : {}),
        ...(geoEval.alerts.length > 0 ? { geofenceAlerts: geoEval.alerts } : {}),
      });
    } catch (err) {
      console.error('GPS ingest error:', err);
      res.status(500).json({ error: 'Unable to process GPS telemetry.' });
    }
  };

  app.post('/api/gps/ingest/:adapter', gpsIngestLimiter.middleware(), handleHardwareIngest);
  app.post('/api/gps/webhook', gpsIngestLimiter.middleware(), handleHardwareIngest);

  // -------------------------------------------------------------------------
  // 6. Generate Time-Limited Revocable Tracking Access Token
  // -------------------------------------------------------------------------
  app.post('/api/track/share-token', trackingSensitiveLimiter.middleware(), async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = trackingShareTokenCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid businessId, shipmentId, and trackingCode required.' });
        return;
      }

      const accessCheck = ctx.deps?.verifyBusinessAccess
        ? await ctx.deps.verifyBusinessAccess(
            ctx.firestoreBase,
            caller.token,
            caller.account.uid,
            parsed.data.businessId,
            'logistics',
          )
        : await ctx.verifyBusinessMemberPermission(
            ctx.firestoreBase,
            caller.token,
            caller.account.uid,
            parsed.data.businessId,
            'logistics',
            fetchImpl,
          );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }

      const rawToken = `nxtk_${crypto.randomBytes(24).toString('hex')}`;
      const tokenHash = sha256Hex(rawToken);
      const ttlHours = parsed.data.ttlHours ?? DEFAULT_ACCESS_TOKEN_TTL_HOURS;
      const nowMs = nowFn();
      const expiresAtIso = new Date(nowMs + ttlHours * 3600 * 1000).toISOString();
      const permId = `tperm_${parsed.data.shipmentId}_${tokenHash.slice(0, 16)}`;

      const permDoc = {
        id: permId,
        shipmentId: parsed.data.shipmentId,
        trackingCode: parsed.data.trackingCode.trim().toUpperCase(),
        businessId: parsed.data.businessId,
        ownerId: accessCheck.ownerId,
        subjectType: parsed.data.subjectType,
        tokenHash,
        consentGranted: true,
        active: true,
        expiresAtIso,
        updatedByUid: caller.account.uid,
        createdAt: { __serverTimestamp: true },
        updatedAt: { __serverTimestamp: true },
      };

      const fsRes = await fetchImpl(
        `${ctx.firestoreBase}/documents/tracking_permissions/${encodeURIComponent(permId)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${caller.token}`,
          },
          body: JSON.stringify({ fields: encodeFsFields(permDoc) }),
        },
      );
      if (!fsRes.ok) {
        res.status(502).json({ error: 'Unable to persist time-limited tracking permission.' });
        return;
      }

      res.json({
        permissionId: permId,
        shareToken: rawToken,
        shareUrl: `/track/${encodeURIComponent(parsed.data.trackingCode.trim().toUpperCase())}?token=${encodeURIComponent(rawToken)}`,
        expiresAtIso,
      });
    } catch (err) {
      console.error('Tracking share token create error:', err);
      res.status(500).json({ error: 'Unable to issue tracking share token.' });
    }
  });

  // -------------------------------------------------------------------------
  // 7. Privacy-Gated Tracking Access Verification
  // -------------------------------------------------------------------------
  app.post('/api/track/access', trackingSensitiveLimiter.middleware(), async (req, res) => {
    try {
      const parsed = trackingAccessCheckSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid trackingCode is required.' });
        return;
      }

      const trackingCode = parsed.data.trackingCode.trim().toUpperCase();
      const rawToken = parsed.data.token?.trim() || '';
      const tokenHash = rawToken ? sha256Hex(rawToken) : undefined;

      let viewer: VerifiedAccountLite | null = null;
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const idToken = authHeader.slice(7).trim();
        const verifyFn = ctx.deps?.verifyToken ?? ctx.verifyFirebaseIdToken;
        viewer = await verifyFn(idToken);
      }

      let shipment: Shipment | null = null;
      let participant: ShipmentParticipant | null = null;
      let invite: TrackingInvite | null = null;
      let permission: TrackingPermission | null = null;
      let tokenMatched = false;
      let liveLocation: LiveLocationRecord | null = null;
      let isLogisticsMember = false;

      let adminTokenMissingForTokenLookup = false;

      if (ctx.deps?.resolveTrackingAccessContext) {
        const resolved = await ctx.deps.resolveTrackingAccessContext({
          trackingCode,
          tokenHash,
          viewerUid: viewer?.uid,
          viewerEmail: viewer?.email,
        });
        shipment = resolved.shipment;
        participant = resolved.participant ?? null;
        invite = resolved.invite ?? null;
        permission = resolved.permission ?? null;
        tokenMatched = Boolean(resolved.tokenMatched);
        liveLocation = resolved.liveLocation ?? null;
        isLogisticsMember = Boolean(resolved.isLogisticsMember);
      } else {
        // Lookup public_shipments first to resolve shipmentId without leaking PII
        const pubRes = await fetchImpl(
          `${ctx.firestoreBase}/documents/public_shipments/${encodeURIComponent(trackingCode)}`,
          { method: 'GET' },
        );
        if (!pubRes.ok) {
          res.status(404).json({ error: 'Shipment tracking code not found.' });
          return;
        }
        const pubJson = (await pubRes.json()) as {
          fields?: Record<string, Record<string, unknown>>;
        };
        const pubData = ctx.decodeFirestoreFields(pubJson.fields);
        const shipmentId = String(pubData.shipmentId || '');
        const adminToken = ctx.deps?.getServiceAccessToken
          ? await ctx.deps.getServiceAccessToken()
          : await ctx.mintAdminAccessToken();
        const callerToken = authHeader && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : '';
        const queryToken = adminToken || callerToken;

        if (!adminToken && rawToken && !callerToken) {
          adminTokenMissingForTokenLookup = true;
        }

        if (queryToken && shipmentId) {
          const shpRes = await fetchImpl(
            `${ctx.firestoreBase}/documents/shipments/${encodeURIComponent(shipmentId)}`,
            {
              method: 'GET',
              headers: { Authorization: `Bearer ${queryToken}` },
            },
          );
          if (shpRes.ok) {
            const shpJson = (await shpRes.json()) as {
              fields?: Record<string, Record<string, unknown>>;
            };
            shipment = ctx.decodeFirestoreFields(shpJson.fields) as unknown as Shipment;
          }

          if (shipment && viewer?.uid && shipment.businessId && callerToken) {
            const memberCheck = ctx.deps?.verifyBusinessAccess
              ? await ctx.deps.verifyBusinessAccess(
                  ctx.firestoreBase,
                  callerToken,
                  viewer.uid,
                  shipment.businessId,
                  'logistics',
                )
              : await ctx.verifyBusinessMemberPermission(
                  ctx.firestoreBase,
                  callerToken,
                  viewer.uid,
                  shipment.businessId,
                  'logistics',
                  fetchImpl,
                );
            if (memberCheck.ok) {
              isLogisticsMember = true;
            }
          }

          if (viewer?.uid) {
            const partRes = await fetchImpl(
              `${ctx.firestoreBase}/documents/shipment_participants/${encodeURIComponent(`${shipmentId}_${viewer.uid}`)}`,
              {
                method: 'GET',
                headers: { Authorization: `Bearer ${queryToken}` },
              },
            );
            if (partRes.ok) {
              const partJson = (await partRes.json()) as {
                fields?: Record<string, Record<string, unknown>>;
              };
              participant = ctx.decodeFirestoreFields(
                partJson.fields,
              ) as unknown as ShipmentParticipant;
            }
          }

          if (tokenHash) {
            const permId = `tperm_${shipmentId}_${tokenHash.slice(0, 16)}`;
            const permRes = await fetchImpl(
              `${ctx.firestoreBase}/documents/tracking_permissions/${encodeURIComponent(permId)}`,
              {
                method: 'GET',
                headers: { Authorization: `Bearer ${queryToken}` },
              },
            );
            if (permRes.ok) {
              const permJson = (await permRes.json()) as {
                fields?: Record<string, Record<string, unknown>>;
              };
              permission = ctx.decodeFirestoreFields(
                permJson.fields,
              ) as unknown as TrackingPermission;
              if (permission.tokenHash && timingSafeSecretEqual(permission.tokenHash, tokenHash)) {
                tokenMatched = true;
              }
            } else if (!adminToken) {
              adminTokenMissingForTokenLookup = true;
            }
          }

          // Fetch real live_locations record from shipmentId or optional linked vehicleId
          if (shipment) {
            const linkedVehicleId = (shipment as unknown as { vehicleId?: string }).vehicleId;
            const candidateIds = Array.from(
              new Set(
                [shipmentId, shipment.id, linkedVehicleId].filter(
                  (v): v is string => typeof v === 'string' && v.trim().length > 0,
                ),
              ),
            );
            for (const candId of candidateIds) {
              const locRes = await fetchImpl(
                `${ctx.firestoreBase}/documents/live_locations/${encodeURIComponent(candId)}`,
                {
                  method: 'GET',
                  headers: { Authorization: `Bearer ${queryToken}` },
                },
              );
              if (locRes.ok) {
                const locJson = (await locRes.json()) as {
                  fields?: Record<string, Record<string, unknown>>;
                };
                const decodedLoc = ctx.decodeFirestoreFields(locJson.fields);
                if (
                  typeof decodedLoc.lat === 'number' &&
                  typeof decodedLoc.lng === 'number' &&
                  Number.isFinite(decodedLoc.lat) &&
                  Number.isFinite(decodedLoc.lng)
                ) {
                  liveLocation = decodedLoc as unknown as LiveLocationRecord;
                  break;
                }
              }
            }
          }
        }
      }

      if (!shipment) {
        if (adminTokenMissingForTokenLookup) {
          res.status(503).json({
            trackingCode,
            liveGpsAuthorized: false,
            reason: 'service_credentials_unavailable',
            connectionStatus: 'offline',
            privacyProtected: true,
            error: 'Server service credentials are required to validate share-link tokens.',
          });
          return;
        }
        // Without participant or valid token resolution, never expose live GPS coordinates
        res.status(rawToken ? 403 : 200).json({
          trackingCode,
          liveGpsAuthorized: false,
          reason: 'unauthorized_bare_code',
          connectionStatus: 'unauthorized',
          privacyProtected: true,
        });
        return;
      }

      const isOwner = Boolean(viewer?.uid && shipment.ownerId === viewer.uid);
      const isAssignedDriver = Boolean(
        viewer?.uid &&
          (shipment.assignedDriverUid === viewer.uid ||
            (viewer.email &&
              shipment.assignedDriverEmail &&
              shipment.assignedDriverEmail.toLowerCase() === viewer.email.toLowerCase())),
      );

      const decision = canExposeLiveGpsToViewer({
        shipment,
        isOwner,
        isLogisticsMember,
        isAssignedDriver,
        participant,
        invite,
        permission,
        verifiedTokenMatches: tokenMatched,
        nowMs: nowFn(),
      });

      if (!decision.allowed) {
        const statusCode =
          decision.reason === 'expired_token' || decision.reason === 'revoked_permission'
            ? 403
            : rawToken
              ? 403
              : 200;
        res.status(statusCode).json({
          trackingCode,
          liveGpsAuthorized: false,
          reason: decision.reason,
          connectionStatus: 'unauthorized',
          privacyProtected: true,
        });
        return;
      }

      const currentTimeMs = nowFn();
      const candidateLat = liveLocation?.lat ?? shipment.currentLat;
      const candidateLng = liveLocation?.lng ?? shipment.currentLng;
      const candidateTimestamp = liveLocation?.timestampUtc || shipment.lastGpsUpdateAt || '';
      const hasValidCoords =
        typeof candidateLat === 'number' &&
        typeof candidateLng === 'number' &&
        Number.isFinite(candidateLat) &&
        Number.isFinite(candidateLng) &&
        !(Math.abs(candidateLat) < 0.0001 && Math.abs(candidateLng) < 0.0001);

      const evalSignal = evaluateGpsSignal({
        liveGpsEnabled: Boolean(
          liveLocation?.signalHealth === 'live' || shipment.liveGpsEnabled,
        ),
        gpsConsentGranted: Boolean(
          liveLocation?.consentGranted || shipment.gpsConsentGranted,
        ),
        lastGpsUpdateAt: candidateTimestamp || undefined,
        hasCurrentCoords: hasValidCoords,
        nowMs: currentTimeMs,
        staleThresholdSec: DEFAULT_GPS_STALE_THRESHOLD_SEC,
      });

      const honestSignalHealth: LiveLocationRecord['signalHealth'] = evalSignal.isLive
        ? 'live'
        : evalSignal.reason === 'stale'
          ? 'gps_signal_lost'
          : 'offline';
      const connectionStatus: 'live' | 'stale' | 'offline' = evalSignal.isLive
        ? 'live'
        : evalSignal.reason === 'stale'
          ? 'stale'
          : 'offline';

      const linkedShipmentVehicleId = (shipment as unknown as { vehicleId?: string }).vehicleId;
      const responseLiveLocation: LiveLocationRecord | null = hasValidCoords
        ? {
            id: liveLocation?.id || shipment.id,
            entityType: liveLocation?.entityType || 'shipment',
            shipmentId: liveLocation?.shipmentId || shipment.id,
            ...(liveLocation?.vehicleId || linkedShipmentVehicleId
              ? { vehicleId: liveLocation?.vehicleId || linkedShipmentVehicleId }
              : {}),
            ...(liveLocation?.deviceId ? { deviceId: liveLocation.deviceId } : {}),
            businessId: liveLocation?.businessId || shipment.businessId,
            ownerId: liveLocation?.ownerId || shipment.ownerId,
            lat: candidateLat as number,
            lng: candidateLng as number,
            ...(typeof (liveLocation?.speedKmh ?? shipment.gpsSpeedKmh) === 'number'
              ? { speedKmh: liveLocation?.speedKmh ?? shipment.gpsSpeedKmh }
              : {}),
            ...(typeof liveLocation?.headingDeg === 'number'
              ? { headingDeg: liveLocation.headingDeg }
              : {}),
            ...(typeof (liveLocation?.accuracyMeters ?? shipment.gpsAccuracyMeters) === 'number'
              ? { accuracyMeters: liveLocation?.accuracyMeters ?? shipment.gpsAccuracyMeters }
              : {}),
            ...(typeof liveLocation?.batteryPct === 'number'
              ? { batteryPct: liveLocation.batteryPct }
              : {}),
            ...(liveLocation?.gnssConstellation
              ? { gnssConstellation: liveLocation.gnssConstellation }
              : {}),
            ...(typeof liveLocation?.satellitesCount === 'number'
              ? { satellitesCount: liveLocation.satellitesCount }
              : {}),
            sourceType: liveLocation?.sourceType || shipment.gpsSourceType || 'smartphone',
            signalHealth: honestSignalHealth,
            operationalStatus: evalSignal.isLive
              ? typeof (liveLocation?.speedKmh ?? shipment.gpsSpeedKmh) === 'number' &&
                Number(liveLocation?.speedKmh ?? shipment.gpsSpeedKmh) >= 3
                ? 'moving'
                : 'stopped'
              : honestSignalHealth === 'gps_signal_lost'
                ? 'gps_signal_lost'
                : 'offline',
            consentGranted: Boolean(
              liveLocation?.consentGranted || shipment.gpsConsentGranted,
            ),
            // Never fabricate current time when GPS timestamp is missing
            timestampUtc: candidateTimestamp,
          }
        : null;

      res.json({
        trackingCode,
        liveGpsAuthorized: true,
        reason: decision.reason,
        privacyProtected: false,
        connectionStatus,
        gpsAgeSeconds: evalSignal.ageSeconds,
        liveLocation: responseLiveLocation,
      });
    } catch (err) {
      console.error('Tracking access verify error:', err);
      res.status(500).json({ error: 'Unable to verify tracking authorization.' });
    }
  });

  // -------------------------------------------------------------------------
  // 8. Revoke Tracking Permission or Driver GPS Consent
  // -------------------------------------------------------------------------
  app.post(
    '/api/track/permissions/revoke',
    trackingSensitiveLimiter.middleware(),
    async (req, res) => {
      try {
        const caller = await requireVerifiedCaller(req, res);
        if (!caller) return;
        const parsed = trackingRevokeSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Valid revocation parameters required.' });
          return;
        }

        const nowIso = new Date(nowFn()).toISOString();
        const { businessId, shipmentId, permissionId, inviteId, revokeDriverConsent, reason } =
          parsed.data;

        if (permissionId) {
          await fetchImpl(
            `${ctx.firestoreBase}/documents/tracking_permissions/${encodeURIComponent(permissionId)}?updateMask.fieldPaths=active&updateMask.fieldPaths=consentGranted&updateMask.fieldPaths=revokedAtIso&updateMask.fieldPaths=revokedByUid&updateMask.fieldPaths=reason&updateMask.fieldPaths=updatedByUid&updateMask.fieldPaths=updatedAt`,
            {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${caller.token}`,
              },
              body: JSON.stringify({
                fields: encodeFsFields({
                  active: false,
                  consentGranted: false,
                  revokedAtIso: nowIso,
                  revokedByUid: caller.account.uid,
                  reason: reason || 'Revoked by authorized user',
                  updatedByUid: caller.account.uid,
                  updatedAt: { __serverTimestamp: true },
                }),
              }),
            },
          );
        }

        if (inviteId) {
          await fetchImpl(
            `${ctx.firestoreBase}/documents/tracking_invites/${encodeURIComponent(inviteId)}?updateMask.fieldPaths=status&updateMask.fieldPaths=updatedAt`,
            {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${caller.token}`,
              },
              body: JSON.stringify({
                fields: encodeFsFields({
                  status: 'revoked',
                  updatedAt: { __serverTimestamp: true },
                }),
              }),
            },
          );
        }

        if (revokeDriverConsent) {
          await fetchImpl(
            `${ctx.firestoreBase}/documents/shipments/${encodeURIComponent(shipmentId)}?updateMask.fieldPaths=liveGpsEnabled&updateMask.fieldPaths=gpsConsentGranted&updateMask.fieldPaths=driverConsentStatus&updateMask.fieldPaths=revokedAt&updateMask.fieldPaths=trackingSessionStatus&updateMask.fieldPaths=updatedAt`,
            {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${caller.token}`,
              },
              body: JSON.stringify({
                fields: encodeFsFields({
                  liveGpsEnabled: false,
                  gpsConsentGranted: false,
                  driverConsentStatus: 'revoked',
                  revokedAt: nowIso,
                  trackingSessionStatus: 'stopped',
                  updatedAt: { __serverTimestamp: true },
                }),
              }),
            },
          );
          // Clear cached live_locations entry so stale coordinates cannot be served after revocation
          const adminToken = ctx.deps?.getServiceAccessToken
            ? await ctx.deps.getServiceAccessToken()
            : await ctx.mintAdminAccessToken();
          await fetchImpl(
            `${ctx.firestoreBase}/documents/live_locations/${encodeURIComponent(shipmentId)}`,
            {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${adminToken || caller.token}` },
            },
          ).catch(() => null);
        }

        await writeAuditWithAuth({
          authToken: caller.token,
          businessId,
          ownerId: caller.account.uid,
          actorUid: caller.account.uid,
          eventType: 'gps_consent_revoked',
          severity: 'medium',
          targetId: shipmentId,
          details: `Tracking consent/permission revoked for ${shipmentId}: ${reason || 'User revoked'}`,
        });

        res.json({ ok: true, revokedAtIso: nowIso });
      } catch (err) {
        console.error('Tracking revoke error:', err);
        res.status(500).json({ error: 'Unable to revoke tracking permission.' });
      }
    },
  );

  // -------------------------------------------------------------------------
  // 9. Driver Smartphone Heartbeat & Anti-Spoof Gate
  // -------------------------------------------------------------------------
  app.post(
    '/api/track/driver-heartbeat',
    gpsIngestLimiter.middleware(),
    async (req, res) => {
      try {
        const caller = await requireVerifiedCaller(req, res);
        if (!caller) return;
        const parsed = driverHeartbeatSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Valid GPS coordinates and metadata required.' });
          return;
        }
        const body = parsed.data;
        if (!body.gpsConsentGranted) {
          res.status(403).json({
            errorCode: 'GPS_CONSENT_REQUIRED',
            error: 'Explicit driver GPS location consent is required.',
          });
          return;
        }

        // Server-side verification of shipment consent, active status, and driver assignment
        let resolvedOwnerId = caller.account.uid;
        if (body.shipmentId) {
          const shpRes = await fetchImpl(
            `${ctx.firestoreBase}/documents/shipments/${encodeURIComponent(body.shipmentId)}`,
            {
              method: 'GET',
              headers: { Authorization: `Bearer ${caller.token}` },
            },
          ).catch(() => null);
          if (shpRes && shpRes.status === 403) {
            res.status(403).json({
              errorCode: 'UNAUTHORIZED_DRIVER',
              error: 'You are not authorized to transmit GPS updates for this shipment.',
            });
            return;
          }
          if (shpRes?.ok) {
            const shpJson = (await shpRes.json().catch(() => ({}))) as {
              fields?: Record<string, Record<string, unknown>>;
            };
            if (shpJson.fields) {
              const shp = ctx.decodeFirestoreFields(shpJson.fields) as unknown as Shipment;
              if (shp.ownerId) {
                resolvedOwnerId = shp.ownerId;
              }
              const consentCheck = canCollectDriverGps(shp);
              if (!consentCheck.allowed) {
                res.status(403).json({
                  errorCode:
                    consentCheck.reason === 'shipment_terminal'
                      ? 'SHIPMENT_INACTIVE'
                      : 'GPS_CONSENT_REQUIRED',
                  error:
                    consentCheck.reason === 'shipment_terminal'
                      ? 'GPS tracking has stopped because this shipment is completed or cancelled.'
                      : 'Active driver GPS consent is required before transmitting coordinates.',
                });
                return;
              }
              const callerEmail = (caller.account.email || '').toLowerCase();
              const isAssigned =
                shp.ownerId === caller.account.uid ||
                shp.assignedDriverUid === caller.account.uid ||
                shp.driverId === caller.account.uid ||
                Boolean(
                  caller.account.emailVerified &&
                    callerEmail &&
                    shp.assignedDriverEmail &&
                    shp.assignedDriverEmail.toLowerCase() === callerEmail,
                );
              if (!isAssigned) {
                res.status(403).json({
                  errorCode: 'UNAUTHORIZED_DRIVER',
                  error: 'Only the assigned driver or shipment owner can transmit GPS coordinates.',
                });
                return;
              }
            }
          }
        }

        const nowMs = nowFn();
        const timestampUtc = body.timestampUtc || new Date(nowMs).toISOString();
        const retentionExpiresAtIso = computeGpsRetentionExpiryIso(timestampUtc);
        const entityKey = `drv_${caller.account.uid}_${body.shipmentId || body.vehicleId || 'active'}`;
        const prev = lastTelemetryByDeviceId.get(entityKey);
        const spoofCheck = detectGpsSpoofingAnomaly({
          prevLat: prev?.lat,
          prevLng: prev?.lng,
          prevTimestampUtc: prev?.timestampUtc,
          nextLat: body.lat,
          nextLng: body.lng,
          nextTimestampUtc: timestampUtc,
          reportedSpeedKmh: body.speedKmh,
        });
        if (spoofCheck.anomalous) {
          await writeAuditWithAuth({
            authToken: caller.token,
            businessId: body.businessId,
            ownerId: caller.account.uid,
            actorUid: caller.account.uid,
            eventType: 'gps_spoofing_flagged',
            severity: 'critical',
            targetId: body.shipmentId || body.vehicleId,
            details: `Driver heartbeat flagged for impossible speed (${spoofCheck.impliedSpeedKmh} km/h)`,
          });
          res.status(422).json({
            errorCode: 'GPS_SPOOFING_FLAGGED',
            error: 'Implausible GPS movement rejected.',
          });
          return;
        }

        lastTelemetryByDeviceId.set(entityKey, {
          lat: body.lat,
          lng: body.lng,
          timestampUtc,
        });

        const accuracyLost =
          typeof body.accuracyMeters === 'number' && body.accuracyMeters > 250;
        const signalHealth = accuracyLost ? 'gps_signal_lost' : 'live';
        const operationalStatus = accuracyLost
          ? 'gps_signal_lost'
          : typeof body.speedKmh === 'number' && body.speedKmh >= 3
            ? 'moving'
            : 'stopped';

        const drvEntityId = body.shipmentId || body.vehicleId || entityKey;
        let drvGeoAlerts: GeofenceAlertEvent[] = [];
        if (!accuracyLost) {
          const businessGeofences = await loadBusinessGeofences(body.businessId, caller.token);
          if (businessGeofences.length > 0) {
            const prevInside = lastGeofencePresenceByEntity.get(drvEntityId);
            const evalRes = evaluateGeofenceAndDeviation({
              entityId: drvEntityId,
              lat: body.lat,
              lng: body.lng,
              geofences: businessGeofences,
              previouslyInsideIds: prevInside,
              timestampUtc,
            });
            lastGeofencePresenceByEntity.set(drvEntityId, new Set(evalRes.insideGeofenceIds));
            drvGeoAlerts = evalRes.alerts;
            for (const alertItem of drvGeoAlerts) {
              await writeAuditWithAuth({
                authToken: caller.token,
                businessId: body.businessId,
                ownerId: caller.account.uid,
                actorUid: caller.account.uid,
                eventType: alertItem.eventType === 'route_deviation' ? 'route_deviation' : 'geofence_breach',
                severity: alertItem.severity,
                targetId: drvEntityId,
                details: alertItem.message,
              });
            }
          }
        }

        let persistedLiveLocation = false;
        if (body.shipmentId || body.vehicleId) {
          const locId = body.shipmentId || body.vehicleId!;
          const locPayload: Record<string, unknown> = {
            id: locId,
            entityType: body.shipmentId ? 'shipment' : 'vehicle',
            ...(body.shipmentId ? { shipmentId: body.shipmentId } : {}),
            ...(body.vehicleId ? { vehicleId: body.vehicleId } : {}),
            businessId: body.businessId,
            ownerId: resolvedOwnerId,
            assignedDriverUid: caller.account.uid,
            lat: body.lat,
            lng: body.lng,
            ...(body.speedKmh !== undefined ? { speedKmh: body.speedKmh } : {}),
            ...(body.headingDeg !== undefined ? { headingDeg: body.headingDeg } : {}),
            ...(body.accuracyMeters !== undefined ? { accuracyMeters: body.accuracyMeters } : {}),
            ...(body.batteryPct !== undefined ? { batteryPct: body.batteryPct } : {}),
            sourceType: 'smartphone',
            signalHealth,
            operationalStatus,
            consentGranted: true,
            timestampUtc,
            retentionExpiresAtIso,
            updatedAt: { __serverTimestamp: true },
          };
          const saveRes = await fetchImpl(
            `${ctx.firestoreBase}/documents/live_locations/${encodeURIComponent(locId)}`,
            {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${caller.token}`,
              },
              body: JSON.stringify({ fields: encodeFsFields(locPayload) }),
            },
          ).catch(() => null);
          if (saveRes?.ok) {
            persistedLiveLocation = true;
          }
        }

        res.json({
          ok: true,
          signalHealth,
          operationalStatus,
          timestampUtc,
          persistedLiveLocation,
          ...(drvGeoAlerts.length > 0 ? { geofenceAlerts: drvGeoAlerts } : {}),
        });
      } catch (err) {
        console.error('Driver heartbeat error:', err);
        res.status(500).json({ error: 'Unable to record driver GPS heartbeat.' });
      }
    },
  );

  // -------------------------------------------------------------------------
  // 10. Authorized Route History (Breadcrumb Telemetry Playback)
  // -------------------------------------------------------------------------
  app.get('/api/gps/history/:entityId', trackingSensitiveLimiter.middleware(), async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const entityId = String(req.params.entityId || '').trim();
      const businessId = String(req.query.businessId || '').trim();
      const limitNum = Math.max(10, Math.min(250, Number(req.query.limit || 150) || 150));
      if (!entityId || entityId.length > 160) {
        res.status(400).json({ error: 'Valid entityId is required.' });
        return;
      }

      if (businessId) {
        const accessCheck = ctx.deps?.verifyBusinessAccess
          ? await ctx.deps.verifyBusinessAccess(
              ctx.firestoreBase,
              caller.token,
              caller.account.uid,
              businessId,
              'logistics',
            )
          : await ctx.verifyBusinessMemberPermission(
              ctx.firestoreBase,
              caller.token,
              caller.account.uid,
              businessId,
              'logistics',
              fetchImpl,
            );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({ error: accessCheck.error });
          return;
        }
      } else {
        // Without a verified businessId scope, block arbitrary history scraping
        res.status(403).json({ error: 'Authorized business workspace context required for route history.' });
        return;
      }

      if (ctx.deps?.fetchRouteHistory) {
        const mocked = await ctx.deps.fetchRouteHistory({ entityId, businessId, limit: limitNum });
        res.json({ entityId, points: mocked.slice(0, limitNum) });
        return;
      }

      const filters: Array<Record<string, unknown>> = [
        { fieldFilter: { field: { fieldPath: 'entityId' }, op: 'EQUAL', value: { stringValue: entityId } } },
        { fieldFilter: { field: { fieldPath: 'businessId' }, op: 'EQUAL', value: { stringValue: businessId } } },
      ];
      const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${caller.token}`,
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'telemetry_chunks' }],
            where: { compositeFilter: { op: 'AND', filters } },
            limit: limitNum,
          },
        }),
      });
      const pointsMap = new Map<
        string,
        {
          lat: number;
          lng: number;
          speedKmh?: number;
          headingDeg?: number;
          accuracyMeters?: number;
          gnssConstellation?: string;
          satellitesCount?: number;
          sourceType: string;
          timestampUtc: string;
        }
      >();

      const pushPoint = (p: {
        lat: number;
        lng: number;
        speedKmh?: number;
        headingDeg?: number;
        accuracyMeters?: number;
        gnssConstellation?: string;
        satellitesCount?: number;
        sourceType: string;
        timestampUtc: string;
      }) => {
        if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng) || !p.timestampUtc) return;
        if (Math.abs(p.lat) < 0.0001 && Math.abs(p.lng) < 0.0001) return;
        const key = `${p.timestampUtc}|${p.lat.toFixed(5)}|${p.lng.toFixed(5)}`;
        if (!pointsMap.has(key)) {
          pointsMap.set(key, p);
        }
      };

      if (qRes.ok) {
        const rows = (await qRes.json().catch(() => [])) as Array<{
          document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
        }>;
        for (const r of rows) {
          if (!r.document?.fields) continue;
          const decoded = ctx.decodeFirestoreFields(r.document.fields);
          pushPoint({
            lat: Number(decoded.lat),
            lng: Number(decoded.lng),
            speedKmh: decoded.speedKmh !== undefined ? Number(decoded.speedKmh) : undefined,
            headingDeg: decoded.headingDeg !== undefined ? Number(decoded.headingDeg) : undefined,
            accuracyMeters: decoded.accuracyMeters !== undefined ? Number(decoded.accuracyMeters) : undefined,
            gnssConstellation: decoded.gnssConstellation ? String(decoded.gnssConstellation) : undefined,
            satellitesCount: decoded.satellitesCount !== undefined ? Number(decoded.satellitesCount) : undefined,
            sourceType: String(decoded.sourceType || 'gps_hardware'),
            timestampUtc: String(decoded.timestampUtc || ''),
          });
        }
      }

      // Also include consented smartphone GPS pings recorded in delivery_tracking_logs
      const logRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${caller.token}`,
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'delivery_tracking_logs' }],
            where: {
              compositeFilter: {
                op: 'AND',
                filters: [
                  { fieldFilter: { field: { fieldPath: 'shipmentId' }, op: 'EQUAL', value: { stringValue: entityId } } },
                  { fieldFilter: { field: { fieldPath: 'businessId' }, op: 'EQUAL', value: { stringValue: businessId } } },
                  { fieldFilter: { field: { fieldPath: 'consentGranted' }, op: 'EQUAL', value: { booleanValue: true } } },
                ],
              },
            },
            limit: limitNum,
          },
        }),
      }).catch(() => null);

      if (logRes?.ok) {
        const logRows = (await logRes.json().catch(() => [])) as Array<{
          document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
        }>;
        for (const r of logRows) {
          if (!r.document?.fields) continue;
          const decoded = ctx.decodeFirestoreFields(r.document.fields);
          if (decoded.consentGranted !== true) continue;
          const ts = String(decoded.consentTimestamp || '');
          pushPoint({
            lat: Number(decoded.latitude),
            lng: Number(decoded.longitude),
            accuracyMeters: decoded.accuracyMeters !== undefined ? Number(decoded.accuracyMeters) : undefined,
            sourceType: 'smartphone',
            timestampUtc: ts,
          });
        }
      }

      if (!qRes.ok && !logRes?.ok) {
        res.status(502).json({ error: 'Unable to load route telemetry history.' });
        return;
      }

      const points = Array.from(pointsMap.values())
        .sort((a, b) => a.timestampUtc.localeCompare(b.timestampUtc))
        .slice(-limitNum);

      res.json({ entityId, points });
    } catch (err) {
      console.error('GPS history fetch error:', err);
      res.status(500).json({ error: 'Unable to fetch route telemetry history.' });
    }
  });

  // -------------------------------------------------------------------------
  // 10b. Server-Side Driver GPS Consent Request & Owner Decision Push Delivery
  // -------------------------------------------------------------------------
  const sendFcmV1PushBatch = async (params: {
    adminToken: string;
    tokens: Array<{ id: string; token: string }>;
    title: string;
    body: string;
    route: string;
    businessId: string;
    shipmentId: string;
    category: string;
    notificationId: string;
  }): Promise<{ sentCount: number; failedCount: number; invalidTokenIds: string[] }> => {
    let sentCount = 0;
    let failedCount = 0;
    const invalidTokenIds: string[] = [];

    for (const entry of params.tokens.slice(0, 20)) {
      const fcmRes = await fetchImpl(
        `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(ctx.projectId)}/messages:send`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${params.adminToken}`,
          },
          body: JSON.stringify({
            message: {
              token: entry.token,
              data: {
                title: params.title,
                body: params.body,
                category: params.category,
                route: params.route,
                businessId: params.businessId,
                shipmentId: params.shipmentId,
                icon: '/pwa-192x192.png',
                notificationId: params.notificationId,
              },
              android: {
                priority: 'HIGH',
                ttl: '86400s',
              },
              webpush: {
                headers: {
                  Urgency: 'high',
                  TTL: '86400',
                },
                fcm_options: {
                  link: params.route,
                },
              },
            },
          }),
        },
      ).catch(() => null);

      if (fcmRes && fcmRes.ok) {
        sentCount += 1;
      } else {
        failedCount += 1;
        const errText = fcmRes ? await fcmRes.text().catch(() => '') : '';
        if (
          fcmRes &&
          (fcmRes.status === 404 ||
            errText.includes('UNREGISTERED') ||
            errText.includes('INVALID_ARGUMENT') ||
            errText.includes('SenderId'))
        ) {
          invalidTokenIds.push(entry.id);
        }
      }
    }

    if (invalidTokenIds.length > 0) {
      for (const tokId of invalidTokenIds) {
        await fetchImpl(
          `${ctx.firestoreBase}/documents/fcm_tokens/${encodeURIComponent(tokId)}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${params.adminToken}` },
          },
        ).catch(() => undefined);
      }
    }

    return { sentCount, failedCount, invalidTokenIds };
  };

  app.post(
    '/api/track/notify-driver-consent',
    trackingSensitiveLimiter.middleware(),
    async (req, res) => {
      try {
        const caller = await requireVerifiedCaller(req, res);
        if (!caller) return;

        const businessId = String(req.body?.businessId || '').trim();
        const shipmentId = String(req.body?.shipmentId || '').trim();
        const ownerBusinessName = String(req.body?.ownerBusinessName || '').trim().slice(0, 120);
        const langRaw = String(req.body?.language || 'sw').toLowerCase().slice(0, 2);
        const reason = String(req.body?.reason || '').trim().slice(0, 300);

        if (!businessId || !shipmentId) {
          res.status(400).json({ ok: false, error: 'businessId and shipmentId are required.' });
          return;
        }

        const accessCheck = ctx.deps?.verifyBusinessAccess
          ? await ctx.deps.verifyBusinessAccess(
              ctx.firestoreBase,
              caller.token,
              caller.account.uid,
              businessId,
              'logistics',
            )
          : await ctx.verifyBusinessMemberPermission(
              ctx.firestoreBase,
              caller.token,
              caller.account.uid,
              businessId,
              'logistics',
              fetchImpl,
            );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({ ok: false, error: accessCheck.error });
          return;
        }

        const shpRes = await fetchImpl(
          `${ctx.firestoreBase}/documents/shipments/${encodeURIComponent(shipmentId)}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${caller.token}` },
          },
        );
        if (!shpRes.ok) {
          res.status(404).json({ ok: false, error: 'Shipment not found or inaccessible.' });
          return;
        }
        const shpJson = (await shpRes.json().catch(() => ({}))) as {
          fields?: Record<string, Record<string, unknown>>;
        };
        const shp = ctx.decodeFirestoreFields(shpJson.fields) as unknown as Shipment;
        if (!shp || shp.businessId !== businessId) {
          res.status(403).json({ ok: false, error: 'Shipment does not belong to this workspace.' });
          return;
        }
        if (shp.status === 'delivered' || shp.status === 'cancelled' || shp.status === 'returned') {
          res.status(409).json({ ok: false, error: 'Cannot send tracking request for a closed shipment.' });
          return;
        }

        let targetDriverUid = String(shp.assignedDriverUid || '').trim();
        const targetDriverEmail = String(shp.assignedDriverEmail || '').trim().toLowerCase();
        if (!targetDriverUid && !targetDriverEmail) {
          res.status(400).json({
            ok: false,
            error: 'Assign a driver account email or UID before requesting GPS consent.',
          });
          return;
        }

        const adminToken = ctx.deps?.getServiceAccessToken
          ? await ctx.deps.getServiceAccessToken()
          : await ctx.mintAdminAccessToken();

        // Resolve driver UID from verified email via admin credentials when shipment only stores email
        if (!targetDriverUid && targetDriverEmail && adminToken) {
          const userQ = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              structuredQuery: {
                from: [{ collectionId: 'users' }],
                where: {
                  fieldFilter: {
                    field: { fieldPath: 'email' },
                    op: 'EQUAL',
                    value: { stringValue: targetDriverEmail },
                  },
                },
                limit: 1,
              },
            }),
          }).catch(() => null);
          if (userQ?.ok) {
            const rows = (await userQ.json().catch(() => [])) as Array<{
              document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
            }>;
            const hit = rows.find((r) => r.document?.name);
            if (hit?.document?.name) {
              targetDriverUid = hit.document.name.split('/').pop() || '';
            }
          }
        }

        const trackingCode = String(shp.trackingCode || req.body?.trackingCode || '').trim().toUpperCase();
        const route = `/driver?shipment=${encodeURIComponent(shipmentId)}&consent=1`;
        const notifId = `dntf_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
        const nowIso = new Date(nowFn()).toISOString();
        const expiresAtIso = new Date(nowFn() + 48 * 60 * 60 * 1000).toISOString();

        const title =
          langRaw === 'en'
            ? `NEXORA TRACK: GPS Consent Request (${trackingCode})`
            : langRaw === 'fr'
              ? `NEXORA TRACK : Demande GPS (${trackingCode})`
              : `NEXORA TRACK: Ombi la GPS (${trackingCode})`;
        const body =
          langRaw === 'en'
            ? `${ownerBusinessName || 'Shipment owner'} assigned you to ${shp.origin} → ${shp.destination}. Tap to accept or decline live GPS tracking.`
            : langRaw === 'fr'
              ? `${ownerBusinessName || 'Le propriétaire'} vous a assigné ${shp.origin} → ${shp.destination}. Touchez pour accepter ou refuser le suivi GPS.`
              : `${ownerBusinessName || 'Mmiliki wa mzigo'} amekupa mzigo ${shp.origin} → ${shp.destination}. Gusa kukubali au kukataa ufuatiliaji wa GPS.`;

        let pushSentCount = 0;
        let pushFailedCount = 0;
        let driverTokenCount = 0;
        const pushConfigured = Boolean(adminToken);

        if (adminToken && targetDriverUid) {
          const tokRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              structuredQuery: {
                from: [{ collectionId: 'fcm_tokens' }],
                where: {
                  compositeFilter: {
                    op: 'AND',
                    filters: [
                      { fieldFilter: { field: { fieldPath: 'ownerId' }, op: 'EQUAL', value: { stringValue: targetDriverUid } } },
                      { fieldFilter: { field: { fieldPath: 'enabled' }, op: 'EQUAL', value: { booleanValue: true } } },
                    ],
                  },
                },
                limit: 20,
              },
            }),
          }).catch(() => null);

          if (tokRes?.ok) {
            const rows = (await tokRes.json().catch(() => [])) as Array<{
              document?: { name?: string; fields?: { token?: { stringValue?: string } } };
            }>;
            const driverTokens = rows
              .map((row) => ({
                id: String(row.document?.name || '').split('/').pop() || '',
                token: String(row.document?.fields?.token?.stringValue || '').trim(),
              }))
              .filter((t) => t.id && t.token.length >= 10);
            driverTokenCount = driverTokens.length;
            if (driverTokens.length > 0) {
              const pushOutcome = await sendFcmV1PushBatch({
                adminToken,
                tokens: driverTokens,
                title,
                body,
                route,
                businessId,
                shipmentId,
                category: 'driver_gps_consent_request',
                notificationId: notifId,
              });
              pushSentCount = pushOutcome.sentCount;
              pushFailedCount = pushOutcome.failedCount;
            }
          }
        }

        // Always persist in-app driver_notifications record so drivers see the request in real time
        const docPayload: Record<string, unknown> = {
          id: notifId,
          ownerId: shp.ownerId,
          businessId,
          shipmentId,
          trackingCode,
          ...(targetDriverUid ? { assignedDriverUid: targetDriverUid } : {}),
          ...(targetDriverEmail ? { assignedDriverEmail: targetDriverEmail } : {}),
          ...(shp.driverName ? { driverName: String(shp.driverName).slice(0, 120) } : {}),
          ...(ownerBusinessName ? { ownerBusinessName } : {}),
          category: 'driver_gps_consent_request',
          title,
          message: body,
          route,
          ...(reason ? { reason } : {}),
          expectedDuration: shp.estimatedDeliveryDate
            ? `Until ${shp.estimatedDeliveryDate}`
            : 'Until delivery or revocation',
          expiresAtIso,
          isRead: false,
          pushDelivered: pushSentCount > 0,
        };

        const commitPath = `projects/${ctx.projectId}/databases/${ctx.databaseId}/documents/driver_notifications/${encodeURIComponent(notifId)}`;
        const saveRes = await fetchImpl(`${ctx.firestoreBase}/documents:commit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken || caller.token}`,
          },
          body: JSON.stringify({
            writes: [
              {
                update: {
                  name: commitPath,
                  fields: encodeFsFields(docPayload),
                },
                updateTransforms: [
                  { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                  { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
                ],
              },
            ],
          }),
        }).catch(() => null);

        res.json({
          ok: Boolean(saveRes?.ok || pushSentCount > 0),
          notificationId: notifId,
          inAppSaved: Boolean(saveRes?.ok),
          pushConfigured,
          driverTokenCount,
          pushSentCount,
          pushFailedCount,
          route,
          sentAtIso: nowIso,
        });
      } catch (err) {
        console.error('Notify driver consent error:', err);
        res.status(500).json({ ok: false, error: 'Unable to send driver consent notification.' });
      }
    },
  );

  app.post(
    '/api/track/notify-owner-consent',
    trackingSensitiveLimiter.middleware(),
    async (req, res) => {
      try {
        const caller = await requireVerifiedCaller(req, res);
        if (!caller) return;

        const shipmentId = String(req.body?.shipmentId || '').trim();
        const decision = String(req.body?.decision || '').trim();
        const driverName = String(req.body?.driverName || caller.account.email || 'Driver').trim().slice(0, 120);
        const langRaw = String(req.body?.language || 'sw').toLowerCase().slice(0, 2);

        if (!shipmentId || !['accepted', 'declined', 'revoked'].includes(decision)) {
          res.status(400).json({ ok: false, error: 'Valid shipmentId and decision required.' });
          return;
        }

        const shpRes = await fetchImpl(
          `${ctx.firestoreBase}/documents/shipments/${encodeURIComponent(shipmentId)}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${caller.token}` },
          },
        );
        if (!shpRes.ok) {
          res.status(404).json({ ok: false, error: 'Shipment not found or unauthorized.' });
          return;
        }
        const shpJson = (await shpRes.json().catch(() => ({}))) as {
          fields?: Record<string, Record<string, unknown>>;
        };
        const shp = ctx.decodeFirestoreFields(shpJson.fields) as unknown as Shipment;
        const callerEmail = (caller.account.email || '').toLowerCase();
        const isAssigned =
          shp.assignedDriverUid === caller.account.uid ||
          Boolean(callerEmail && shp.assignedDriverEmail?.toLowerCase() === callerEmail);
        if (!isAssigned && shp.ownerId !== caller.account.uid) {
          res.status(403).json({ ok: false, error: 'Only the assigned driver can send consent decision alerts.' });
          return;
        }

        const adminToken = ctx.deps?.getServiceAccessToken
          ? await ctx.deps.getServiceAccessToken()
          : await ctx.mintAdminAccessToken();
        if (!adminToken || !shp.ownerId) {
          res.json({ ok: true, pushConfigured: false, pushSentCount: 0 });
          return;
        }

        const tokRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'fcm_tokens' }],
              where: {
                compositeFilter: {
                  op: 'AND',
                  filters: [
                    { fieldFilter: { field: { fieldPath: 'ownerId' }, op: 'EQUAL', value: { stringValue: shp.ownerId } } },
                    { fieldFilter: { field: { fieldPath: 'enabled' }, op: 'EQUAL', value: { booleanValue: true } } },
                  ],
                },
              },
              limit: 20,
            },
          }),
        }).catch(() => null);

        if (!tokRes?.ok) {
          res.json({ ok: true, pushConfigured: true, pushSentCount: 0 });
          return;
        }
        const rows = (await tokRes.json().catch(() => [])) as Array<{
          document?: { name?: string; fields?: { token?: { stringValue?: string } } };
        }>;
        const ownerTokens = rows
          .map((row) => ({
            id: String(row.document?.name || '').split('/').pop() || '',
            token: String(row.document?.fields?.token?.stringValue || '').trim(),
          }))
          .filter((t) => t.id && t.token.length >= 10);

        if (ownerTokens.length === 0) {
          res.json({ ok: true, pushConfigured: true, pushSentCount: 0 });
          return;
        }

        const code = String(shp.trackingCode || '').toUpperCase();
        const title =
          decision === 'accepted'
            ? langRaw === 'en'
              ? `NEXORA TRACK: ${code} — Driver Accepted GPS`
              : langRaw === 'fr'
                ? `NEXORA TRACK : ${code} — GPS accepté`
                : `NEXORA TRACK: ${code} — Dereva Amekubali GPS`
            : decision === 'declined'
              ? langRaw === 'en'
                ? `NEXORA TRACK: ${code} — Driver Declined GPS`
                : langRaw === 'fr'
                  ? `NEXORA TRACK : ${code} — GPS refusé`
                  : `NEXORA TRACK: ${code} — Dereva Amekataa GPS`
              : langRaw === 'en'
                ? `NEXORA TRACK: ${code} — GPS Sharing Stopped`
                : langRaw === 'fr'
                  ? `NEXORA TRACK : ${code} — Partage GPS arrêté`
                  : `NEXORA TRACK: ${code} — GPS Imesitishwa`;
        const body = `${driverName} (${code}): ${
          decision === 'accepted'
            ? 'Accepted live GPS sharing.'
            : decision === 'declined'
              ? 'Declined GPS sharing. Manual milestone updates remain active.'
              : 'Stopped sharing live GPS location.'
        }`;
        const route = `/logistics?tab=shipments&track=${encodeURIComponent(code)}`;
        const pushOutcome = await sendFcmV1PushBatch({
          adminToken,
          tokens: ownerTokens,
          title,
          body,
          route,
          businessId: shp.businessId,
          shipmentId,
          category: 'shipment_update',
          notificationId: `oconsent_${shipmentId}_${Date.now().toString(36)}`,
        });

        res.json({
          ok: true,
          pushConfigured: true,
          pushSentCount: pushOutcome.sentCount,
          pushFailedCount: pushOutcome.failedCount,
        });
      } catch (err) {
        console.error('Notify owner consent error:', err);
        res.status(500).json({ ok: false, error: 'Unable to send owner consent push notification.' });
      }
    },
  );

  // -------------------------------------------------------------------------
  // 11. Geofencing & Route Corridor Zones CRUD
  // -------------------------------------------------------------------------
  app.post('/api/gps/geofences', trackingSensitiveLimiter.middleware(), async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = geofenceCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid geofence parameters required.' });
        return;
      }

      const data = parsed.data;
      const accessCheck = ctx.deps?.verifyBusinessAccess
        ? await ctx.deps.verifyBusinessAccess(
            ctx.firestoreBase,
            caller.token,
            caller.account.uid,
            data.businessId,
            'logistics',
          )
        : await ctx.verifyBusinessMemberPermission(
            ctx.firestoreBase,
            caller.token,
            caller.account.uid,
            data.businessId,
            'logistics',
            fetchImpl,
          );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }

      const geofenceId = `gf_${data.businessId.slice(0, 12)}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const docFieldsPayload: Record<string, unknown> = {
        id: geofenceId,
        businessId: data.businessId,
        ownerId: accessCheck.ownerId,
        name: data.name,
        centerLat: data.centerLat,
        centerLng: data.centerLng,
        radiusMeters: data.radiusMeters,
        alertOnEntry: data.alertOnEntry,
        alertOnExit: data.alertOnExit,
        active: true,
        ...(data.corridorOriginLat !== undefined ? { corridorOriginLat: data.corridorOriginLat } : {}),
        ...(data.corridorOriginLng !== undefined ? { corridorOriginLng: data.corridorOriginLng } : {}),
        ...(data.corridorDestLat !== undefined ? { corridorDestLat: data.corridorDestLat } : {}),
        ...(data.corridorDestLng !== undefined ? { corridorDestLng: data.corridorDestLng } : {}),
        ...(data.maxRouteDeviationMeters !== undefined
          ? { maxRouteDeviationMeters: data.maxRouteDeviationMeters }
          : {}),
      };

      const docPath = `projects/${ctx.projectId}/databases/${ctx.databaseId}/documents/geofences/${encodeURIComponent(geofenceId)}`;
      const fsRes = await fetchImpl(`${ctx.firestoreBase}/documents:commit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${caller.token}`,
        },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: docPath,
                fields: encodeFsFields(docFieldsPayload),
              },
              updateTransforms: [
                { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
                { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ],
            },
          ],
        }),
      });
      if (!fsRes.ok) {
        res.status(502).json({ error: 'Unable to save geofence rule.' });
        return;
      }

      const nowIso = new Date(nowFn()).toISOString();
      res.status(201).json({
        geofence: {
          ...docFieldsPayload,
          id: geofenceId,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      });
    } catch (err) {
      console.error('Geofence create error:', err);
      res.status(500).json({ error: 'Unable to create geofence.' });
    }
  });

  app.delete(
    '/api/gps/geofences/:geofenceId',
    trackingSensitiveLimiter.middleware(),
    async (req, res) => {
      try {
        const caller = await requireVerifiedCaller(req, res);
        if (!caller) return;
        const geofenceId = String(req.params.geofenceId || '').trim();
        const businessId = String(req.query.businessId || req.body?.businessId || '').trim();
        if (!geofenceId || !businessId) {
          res.status(400).json({ error: 'geofenceId and businessId are required.' });
          return;
        }
        const accessCheck = ctx.deps?.verifyBusinessAccess
          ? await ctx.deps.verifyBusinessAccess(
              ctx.firestoreBase,
              caller.token,
              caller.account.uid,
              businessId,
              'logistics',
            )
          : await ctx.verifyBusinessMemberPermission(
              ctx.firestoreBase,
              caller.token,
              caller.account.uid,
              businessId,
              'logistics',
              fetchImpl,
            );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({ error: accessCheck.error });
          return;
        }

        const delRes = await fetchImpl(
          `${ctx.firestoreBase}/documents/geofences/${encodeURIComponent(geofenceId)}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${caller.token}` },
          },
        );
        if (!delRes.ok && delRes.status !== 404) {
          res.status(502).json({ error: 'Unable to delete geofence.' });
          return;
        }

        res.json({ ok: true, geofenceId });
      } catch (err) {
        console.error('Geofence delete error:', err);
        res.status(500).json({ error: 'Unable to delete geofence.' });
      }
    },
  );

  // -------------------------------------------------------------------------
  // 12. Public Non-Secret Satellite Imagery & GPS Adapter Capabilities
  // -------------------------------------------------------------------------
  app.get('/api/satellite/config', (_req, res) => {
    const hasGoogleMapsKey = Boolean(
      (process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim(),
    );
    const hasSentinelHub = Boolean(
      (
        process.env.SENTINEL_HUB_INSTANCE_ID ||
        process.env.COPERNICUS_CLIENT_ID ||
        process.env.VITE_SENTINEL_TILE_URL ||
        ''
      ).trim(),
    );
    const hasNasaEarthdata = Boolean((process.env.NASA_EARTHDATA_TOKEN || '').trim());
    const hasPlanetLabs = Boolean((process.env.PLANET_API_KEY || '').trim());
    const hasServiceCredentials = Boolean(
      (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim(),
    );

    res.json({
      imageryDisclaimer:
        'Satellite imagery provides geographic and environmental context only. It is NOT live vehicle tracking. Live vehicle positions require real GPS/GNSS hardware or consented smartphone telemetry.',
      layers: [
        {
          id: 'osm_roadmap',
          name: 'OpenStreetMap Roads',
          provider: 'OpenStreetMap Foundation',
          type: 'roadmap',
          status: 'active_builtin',
          requiresCredentials: false,
        },
        {
          id: 'esri_world_imagery',
          name: 'Esri World Imagery (Satellite)',
          provider: 'Esri ArcGIS Online',
          type: 'satellite',
          status: 'active_builtin',
          requiresCredentials: false,
        },
        {
          id: 'esri_hybrid_labels',
          name: 'Esri World Imagery + Labels (Hybrid)',
          provider: 'Esri ArcGIS Online',
          type: 'hybrid',
          status: 'active_builtin',
          requiresCredentials: false,
        },
        {
          id: 'nasa_gibs_viirs',
          name: 'NASA GIBS VIIRS True Color',
          provider: 'NASA EOSDIS Worldview',
          type: 'earth_observation_overlay',
          status: 'active_builtin',
          requiresCredentials: false,
          note: 'Global daily Earth observation context layer (typically 2-day composite lag).',
        },
        {
          id: 'google_maps_platform',
          name: 'Google Maps Satellite / Routes',
          provider: 'Google Maps Platform',
          type: 'satellite',
          status: hasGoogleMapsKey ? 'configured' : 'requires_credentials',
          requiresCredentials: true,
          envVar: 'VITE_GOOGLE_MAPS_API_KEY',
        },
        {
          id: 'copernicus_sentinel_2',
          name: 'Copernicus Sentinel-2 / Sentinel Hub',
          provider: 'ESA Copernicus',
          type: 'earth_observation_overlay',
          status: hasSentinelHub ? 'configured' : 'requires_credentials',
          requiresCredentials: true,
          envVar: 'COPERNICUS_CLIENT_ID / SENTINEL_HUB_INSTANCE_ID / VITE_SENTINEL_TILE_URL',
        },
        {
          id: 'nasa_earthdata',
          name: 'NASA Earthdata Protected Feeds',
          provider: 'NASA EOSDIS',
          type: 'earth_observation_overlay',
          status: hasNasaEarthdata ? 'configured' : 'requires_credentials',
          requiresCredentials: true,
          envVar: 'NASA_EARTHDATA_TOKEN',
        },
        {
          id: 'planet_labs',
          name: 'Planet Labs Corridor Imagery',
          provider: 'Planet Labs',
          type: 'satellite_geospatial',
          status: hasPlanetLabs ? 'configured' : 'requires_credentials',
          requiresCredentials: true,
          envVar: 'PLANET_API_KEY',
        },
      ],
      hardwareGateway: {
        serviceCredentialsConfigured: hasServiceCredentials,
        requiredEnvVar: 'FIREBASE_SERVICE_ACCOUNT_JSON',
        adaptersCount: SUPPORTED_GPS_ADAPTERS.length,
        adapters: SUPPORTED_GPS_ADAPTERS.map((a) => ({
          key: a.key,
          label: a.label,
          webhookPath: a.sampleWebhookPath,
        })),
      },
      satelliteProviders: SATELLITE_DATA_PROVIDERS.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        status: p.status,
      })),
    });
  });
}
