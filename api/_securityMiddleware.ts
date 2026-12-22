import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

/**
 * Constant-time secret comparison hashed to fixed 256-bit digests so length never leaks.
 */
export function timingSafeSecretEqual(provided: string, expected: string): boolean {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (expected.length === 0) return false;
  const a = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Security headers compatible with AI Studio iframe embedding while enforcing MIME & privacy hardening.
 */
export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=(self)');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.removeHeader('X-Powered-By');

  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }

  next();
}

export function extractClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim().slice(0, 64);
  }
  if (Array.isArray(xff) && xff[0]) {
    return xff[0].split(',')[0].trim().slice(0, 64);
  }
  return (req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

interface RateBucket {
  timestamps: number[];
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, RateBucket>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly prefix: string;
  private lastPruneAt = 0;

  constructor(options: { windowMs: number; maxRequests: number; prefix: string }) {
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
    this.prefix = options.prefix;
  }

  check(key: string, nowMs = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSec: number;
    limit: number;
  } {
    const bucketKey = `${this.prefix}:${key}`;
    const cutoff = nowMs - this.windowMs;

    if (nowMs - this.lastPruneAt > Math.max(this.windowMs, 30_000)) {
      this.prune(cutoff);
      this.lastPruneAt = nowMs;
    }

    const existing = this.buckets.get(bucketKey);
    const active = existing ? existing.timestamps.filter((ts) => ts > cutoff) : [];

    if (active.length >= this.maxRequests) {
      const oldest = active[0] ?? nowMs;
      const retryAfterMs = Math.max(1000, this.windowMs - (nowMs - oldest));
      this.buckets.set(bucketKey, { timestamps: active });
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
        limit: this.maxRequests,
      };
    }

    active.push(nowMs);
    this.buckets.set(bucketKey, { timestamps: active });
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterSec: 0,
      limit: this.maxRequests,
    };
  }

  middleware() {
    return (req: Request, res: Response, next: NextFunction): void => {
      const ip = extractClientIp(req);
      const authHeader = req.headers.authorization || '';
      const tokenHash = authHeader.startsWith('Bearer ')
        ? crypto.createHash('sha256').update(authHeader.slice(7, 64)).digest('hex').slice(0, 12)
        : 'anon';
      const result = this.check(`${ip}:${tokenHash}`);

      res.setHeader('X-RateLimit-Limit', String(result.limit));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));

      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
        res.status(429).json({
          error: 'Too many requests. Please wait a moment before trying again.',
          retryAfterSec: result.retryAfterSec,
        });
        return;
      }

      next();
    };
  }

  reset(): void {
    this.buckets.clear();
  }

  private prune(cutoff: number): void {
    for (const [k, bucket] of this.buckets.entries()) {
      const kept = bucket.timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        this.buckets.delete(k);
      } else {
        bucket.timestamps = kept;
      }
    }
  }
}

export class IdempotencyGuard {
  private readonly cache = new Map<string, number>();
  private readonly ttlMs: number;

  constructor(ttlMs = 60_000) {
    this.ttlMs = ttlMs;
  }

  checkAndMark(scope: string, key: string | undefined, nowMs = Date.now()): boolean {
    if (!key || !key.trim()) return true;
    const normalized = key.trim().slice(0, 160);
    if (!/^[a-zA-Z0-9_.:-]{4,160}$/.test(normalized)) {
      return false;
    }

    for (const [k, exp] of this.cache.entries()) {
      if (exp <= nowMs) this.cache.delete(k);
    }

    const composite = `${scope}:${normalized}`;
    const existingExp = this.cache.get(composite);
    if (existingExp && existingExp > nowMs) {
      return false;
    }

    this.cache.set(composite, nowMs + this.ttlMs);
    return true;
  }

  middleware(scope: string) {
    return (req: Request, res: Response, next: NextFunction): void => {
      const rawKey = req.header('x-idempotency-key');
      if (!rawKey) {
        next();
        return;
      }
      if (!this.checkAndMark(scope, rawKey)) {
        res.status(409).json({
          error: 'Duplicate request suppressed. This action was already submitted.',
          duplicate: true,
        });
        return;
      }
      next();
    };
  }

  reset(): void {
    this.cache.clear();
  }
}

const businessSnapshotSchema = z
  .object({
    businessId: z.string().trim().min(1).max(128).optional(),
    businessName: z.string().trim().min(1).max(160),
    industry: z.string().max(100).optional(),
    country: z.string().max(100).optional(),
    currency: z.string().max(12).optional(),
    timezone: z.string().max(64).optional(),
    dateRangeLabel: z.string().max(120).optional(),
  })
  .passthrough();

export const analyzeRequestSchema = z.object({
  businessId: z.string().trim().min(1).max(128).optional(),
  reportType: z.string().max(64).optional(),
  language: z.string().max(16).optional(),
  prompt: z.string().max(1000).optional(),
  businessContext: businessSnapshotSchema,
});

export const dailySummaryRequestSchema = z.object({
  businessId: z.string().trim().min(1).max(128).optional(),
  language: z.string().max(16).optional(),
  todayDate: z.string().max(32).optional(),
  focusArea: z.enum(['all', 'cashflow', 'inventory', 'operations']).optional(),
  businessContext: businessSnapshotSchema,
});

export const communityAiRequestSchema = z.object({
  action: z
    .enum([
      'ask',
      'growth_strategy',
      'solve_challenge',
      'business_ideas',
      'summarize_feed',
      'draft_post',
      'partnership_pitch',
      'qa_advice',
    ])
    .optional(),
  language: z.string().max(16).optional(),
  category: z.string().max(100).optional(),
  country: z.string().max(100).optional(),
  prompt: z.string().max(1500).optional(),
  contextText: z.string().max(10000).optional(),
});

export const aiChatRequestSchema = z.object({
  businessId: z.string().trim().min(1).max(128).optional(),
  message: z.string().trim().min(1).max(2000),
  language: z.string().max(16).optional(),
  stream: z.boolean().optional(),
  includeVisuals: z.boolean().optional(),
  image: z
    .object({
      data: z
        .string()
        .min(16)
        .max(5_500_000)
        .regex(/^[A-Za-z0-9+/=\r\n]+$/, 'Invalid base64 image data'),
      mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
      name: z.string().max(140).optional(),
    })
    .optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().max(8000),
      }),
    )
    .max(20)
    .optional(),
  businessContext: z.record(z.string(), z.unknown()).optional(),
  clientTimezone: z.string().trim().min(1).max(80).optional(),
  clientHour: z.number().int().min(0).max(23).optional(),
  clientLocalTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
});

export const generateDailyRequestSchema = z.object({
  language: z.string().max(16).optional(),
  metrics: z
    .object({
      businessId: z.string().trim().min(1).max(128),
      businessName: z.string().trim().min(1).max(160),
      ownerId: z.string().trim().min(1).max(128),
    })
    .passthrough(),
});

export const smartAlertAdviseSchema = z.object({
  businessId: z.string().trim().min(1).max(128),
  businessName: z.string().trim().min(1).max(160),
  ownerId: z.string().trim().min(1).max(128),
  language: z.string().max(16).optional(),
  currency: z.string().max(12).optional(),
  focusAlert: z
    .object({
      id: z.string().max(260),
      category: z.string().max(64),
      severity: z.enum(['critical', 'warning', 'upcoming', 'info', 'success']),
      title: z.string().max(220),
      message: z.string().max(700),
      metricValue: z.number().finite().optional(),
      dueDate: z.string().max(32).optional(),
    })
    .optional(),
  snapshot: z.record(z.string(), z.unknown()),
});

export const weeklyReportAnalyzeSchema = z.object({
  businessId: z.string().trim().min(1).max(128),
  language: z.string().max(16).optional(),
  report: z
    .object({
      weekStartDate: z.string().trim().min(8).max(20),
      weekEndDate: z.string().trim().min(8).max(20),
      businessName: z.string().trim().min(1).max(160),
      currency: z.string().max(12).optional(),
      totalSales: z.number().finite(),
      salesCount: z.number().finite(),
      totalExpenses: z.number().finite(),
      netProfit: z.number().finite(),
    })
    .passthrough(),
});

const pushTokenObjectSchema = z.object({
  id: z.string().max(160).optional(),
  token: z.string().trim().min(10).max(512),
});

export const sendPushRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(1000),
  route: z.string().max(300).optional(),
  category: z.string().max(64).optional(),
  businessId: z.string().max(128).optional(),
  notificationId: z.string().max(260).optional(),
  isTest: z.boolean().optional(),
  tokens: z.array(z.union([z.string().trim().min(10).max(512), pushTokenObjectSchema])).max(100).optional(),
});

export const messagingNotifyRequestSchema = z.object({
  eventType: z.enum(['direct_message', 'group_message', 'group_invite']),
  targetId: z.string().trim().min(1).max(180),
  messageId: z.string().trim().min(1).max(180),
  messageType: z.enum(['text', 'image', 'document', 'voice', 'video']).optional(),
  text: z.string().max(500).optional(),
  mediaName: z.string().max(220).optional(),
  groupName: z.string().max(120).optional(),
  senderName: z.string().trim().min(1).max(120),
  recipientUid: z.string().trim().min(1).max(128).optional(),
  targetUids: z.array(z.string().trim().min(1).max(128)).max(50).optional(),
  language: z.string().max(16).optional(),
});

export const securityEvaluateRequestSchema = z.object({
  ownerId: z.string().trim().min(1).max(128).optional(),
  businessId: z.string().trim().min(1).max(128).optional(),
  products: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
  sales: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
  stockMovements: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
  financialTransactions: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
});

export const securityValidateActionRequestSchema = z.object({
  role: z.enum(['owner', 'manager', 'cashier', 'inventory_clerk', 'driver', 'auditor']).optional(),
  permissions: z
    .object({
      adjust_stock: z.boolean().optional(),
      void_sale: z.boolean().optional(),
      issue_refund: z.boolean().optional(),
      edit_price: z.boolean().optional(),
      resolve_alert: z.boolean().optional(),
      manage_access: z.boolean().optional(),
      view_audit_logs: z.boolean().optional(),
      track_delivery: z.boolean().optional(),
    })
    .optional(),
  requireApprovalForHighRisk: z.boolean().optional(),
  action: z
    .enum([
      'adjust_stock',
      'void_sale',
      'issue_refund',
      'edit_price',
      'resolve_alert',
      'manage_access',
      'view_audit_logs',
      'track_delivery',
    ])
    .optional(),
  reason: z.string().max(400).optional(),
  amount: z.number().finite().optional(),
  quantityChange: z.number().finite().optional(),
});

export const adminUserStatusSchema = z.object({
  accountStatus: z.enum(['active', 'suspended']),
});

export const logisticsRouteRequestSchema = z.object({
  waypoints: z
    .array(
      z.object({
        lat: z.number().finite().min(-90).max(90),
        lng: z.number().finite().min(-180).max(180),
      }),
    )
    .min(2)
    .max(10),
});

export const trackingCodeIssueRequestSchema = z.object({
  businessId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9_-]{1,128}$/, 'Invalid businessId format'),
});

export const gpsAdapterEnum = z.enum([
  'teltonika_json',
  'traccar_osmand',
  'queclink_json',
  'concox_json',
  'custom_fleet_webhook',
  'satellite_iot_iridium',
  'satellite_iot_orbcomm',
  'satellite_iot_swarm',
]);

export const gpsProviderCreateSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  name: z.string().trim().min(2).max(120),
  adapter: gpsAdapterEnum,
  authMode: z.enum(['bearer_token', 'hmac_sha256']).default('bearer_token'),
  apiEndpoint: z.string().trim().max(300).optional(),
});

export const gpsDeviceRegisterSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  providerId: z.string().trim().max(128).optional(),
  adapter: gpsAdapterEnum,
  deviceName: z.string().trim().min(2).max(120),
  hardwareImeiOrSerial: z.string().trim().min(2).max(80).regex(/^[a-zA-Z0-9_.:-]+$/),
  assignedVehicleId: z.string().trim().max(128).optional(),
  assignedVehicleReg: z.string().trim().max(40).optional(),
});

export const gpsDeviceAssignSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  vehicleId: z.string().trim().min(1).max(128),
  vehicleReg: z.string().trim().min(1).max(40),
});

export const gpsDeviceDisconnectSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  reason: z.string().trim().max(240).optional(),
});

export const geofenceCreateSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  name: z.string().trim().min(2).max(120),
  centerLat: z.number().finite().min(-90).max(90),
  centerLng: z.number().finite().min(-180).max(180),
  radiusMeters: z.number().finite().min(50).max(100000),
  alertOnEntry: z.boolean().default(true),
  alertOnExit: z.boolean().default(true),
  corridorOriginLat: z.number().finite().min(-90).max(90).optional(),
  corridorOriginLng: z.number().finite().min(-180).max(180).optional(),
  corridorDestLat: z.number().finite().min(-90).max(90).optional(),
  corridorDestLng: z.number().finite().min(-180).max(180).optional(),
  maxRouteDeviationMeters: z.number().finite().min(100).max(100000).optional(),
});

export const logisticsAiIntelligenceSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  reportType: z.enum([
    'route_analysis',
    'eta_analysis',
    'unusual_movement',
    'shipment_status',
    'vehicle_activity',
    'delivery_performance',
  ]),
  language: z.string().max(16).optional(),
  trackingCode: z.string().trim().max(64).optional(),
  vehicleId: z.string().trim().max(128).optional(),
});

export function sealSensitiveCredential(
  plaintext: string,
  envKey = process.env.NEXORA_DATA_ENCRYPTION_KEY,
): { ok: true; sealed: string } | { ok: false; reason: 'encryption_key_missing' | 'invalid_input' } {
  if (!plaintext || typeof plaintext !== 'string') {
    return { ok: false, reason: 'invalid_input' };
  }
  const secret = (envKey || '').trim();
  if (!secret || secret.length < 16) {
    return { ok: false, reason: 'encryption_key_missing' };
  }
  const key = crypto.createHash('sha256').update(secret, 'utf8').digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ok: true,
    sealed: `v1:${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`,
  };
}

export function unsealSensitiveCredential(
  sealed: string,
  envKey = process.env.NEXORA_DATA_ENCRYPTION_KEY,
): { ok: true; plaintext: string } | { ok: false; reason: 'encryption_key_missing' | 'invalid_payload' | 'decryption_failed' } {
  const secret = (envKey || '').trim();
  if (!secret || secret.length < 16) {
    return { ok: false, reason: 'encryption_key_missing' };
  }
  if (!sealed || typeof sealed !== 'string') {
    return { ok: false, reason: 'invalid_payload' };
  }
  const parts = sealed.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    return { ok: false, reason: 'invalid_payload' };
  }
  try {
    const key = crypto.createHash('sha256').update(secret, 'utf8').digest();
    const iv = Buffer.from(parts[1], 'base64url');
    const authTag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return { ok: true, plaintext: decrypted.toString('utf8') };
  } catch {
    return { ok: false, reason: 'decryption_failed' };
  }
}

export const trackingShareTokenCreateSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  shipmentId: z.string().trim().min(1).max(128),
  trackingCode: z.string().trim().min(2).max(64),
  ttlHours: z.number().finite().min(1).max(720).optional(),
  subjectType: z.enum(['recipient', 'share_link']).default('share_link'),
});

export const trackingAccessCheckSchema = z.object({
  trackingCode: z.string().trim().min(2).max(64),
  token: z.string().trim().max(256).optional(),
});

export const trackingRevokeSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  shipmentId: z.string().trim().min(1).max(128),
  trackingCode: z.string().trim().min(2).max(64),
  permissionId: z.string().trim().max(260).optional(),
  inviteId: z.string().trim().max(260).optional(),
  revokeDriverConsent: z.boolean().optional(),
  reason: z.string().trim().max(240).optional(),
});

export const driverHeartbeatSchema = z.object({
  businessId: z.string().trim().min(1).max(128),
  shipmentId: z.string().trim().max(128).optional(),
  vehicleId: z.string().trim().max(128).optional(),
  tripId: z.string().trim().max(128).optional(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  speedKmh: z.number().finite().min(0).max(400).optional(),
  headingDeg: z.number().finite().min(0).max(360).optional(),
  accuracyMeters: z.number().finite().min(0).max(50000).optional(),
  batteryPct: z.number().finite().min(0).max(100).optional(),
  gpsConsentGranted: z.boolean(),
  timestampUtc: z.string().trim().max(40).optional(),
});

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'router.project-osrm.org' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.internal') ||
    host.endsWith('.local')
  ) {
    return true;
  }

  // IPv4 literal private/loopback/link-local ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }

  // IPv6 loopback / unique local / link-local
  if (
    host === '::1' ||
    host === '::' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80:')
  ) {
    return true;
  }

  return false;
}

export function sanitizeServerRoutingUrl(
  raw: string | undefined,
  allowLocalDev = process.env.NODE_ENV !== 'production',
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const hostname = parsed.hostname.toLowerCase();
    if (
      allowLocalDev &&
      parsed.protocol === 'http:' &&
      (hostname === 'localhost' || hostname === '127.0.0.1')
    ) {
      return trimmed;
    }
    if (parsed.protocol !== 'https:') {
      return null;
    }
    if (hostname === 'localhost' || isPrivateOrBlockedHost(hostname)) {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}
