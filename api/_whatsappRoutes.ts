import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import {
  buildWhatsAppTemplatePayload,
  buildWhatsAppTrackingTextMessage,
  detectWhatsAppOptInKeyword,
  detectWhatsAppOptOutKeyword,
  formatWhatsAppPhoneDigits,
  isWithinCustomerServiceWindow,
  maskPhoneForDisplay,
  normalizeWhatsAppPhone,
  WHATSAPP_TEMPLATE_NAMES,
} from '../shared/whatsappEngine.js';
import {
  SlidingWindowRateLimiter,
  timingSafeSecretEqual,
} from './_securityMiddleware.js';
import type {
  Shipment,
  WhatsAppConfigStatus,
  WhatsAppContactRecord,
  WhatsAppMessageRecord,
  WhatsAppMilestoneKey,
} from '../src/types/domain.js';

export interface VerifiedWhatsAppAccount {
  uid: string;
  email: string;
  emailVerified: boolean;
  disabled: boolean;
}

export interface WhatsAppEnvConfig {
  accessToken: string;
  phoneNumberId: string;
  businessAccountId: string;
  appSecret: string;
  webhookVerifyToken: string;
  apiVersion: string;
  appUrl: string;
}

export interface WhatsAppGatewayDeps {
  envOverride?: Partial<WhatsAppEnvConfig>;
  verifyToken?: (token: string) => Promise<VerifiedWhatsAppAccount | null>;
  verifyBusinessAccess?: (
    firestoreBase: string,
    token: string,
    uid: string,
    businessId: string,
    requiredPerm?: 'logistics',
  ) => Promise<
    { ok: true; ownerId: string; isOwner: boolean } | { ok: false; status: number; error: string }
  >;
  getServiceAccessToken?: () => Promise<string | null>;
  fetchFn?: typeof fetch;
  nowMs?: () => number;
  getShipmentById?: (shipmentId: string, authToken: string) => Promise<Shipment | null>;
  getMessageById?: (id: string, authToken?: string | null) => Promise<WhatsAppMessageRecord | null>;
  findMessageByWamid?: (wamid: string, authToken?: string | null) => Promise<WhatsAppMessageRecord | null>;
  listMessagesByShipment?: (
    shipmentId: string,
    businessId: string,
    authToken?: string | null,
  ) => Promise<WhatsAppMessageRecord[]>;
  saveMessageRecord?: (record: WhatsAppMessageRecord, authToken?: string | null) => Promise<void>;
  updateMessageStatusById?: (
    id: string,
    updates: Partial<WhatsAppMessageRecord>,
    authToken?: string | null,
  ) => Promise<void>;
  getContactRecord?: (
    contactKey: string,
    authToken?: string | null,
  ) => Promise<WhatsAppContactRecord | null>;
  upsertContactRecord?: (
    record: WhatsAppContactRecord,
    authToken?: string | null,
  ) => Promise<void>;
  hasWebhookEventBeenProcessed?: (
    eventId: string,
    authToken?: string | null,
  ) => Promise<boolean>;
  markWebhookEventProcessed?: (
    eventId: string,
    summary: Record<string, unknown>,
    authToken?: string | null,
  ) => Promise<void>;
}

const sendTrackingSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  shipmentId: z.string().trim().min(1).max(128),
  trackingCode: z.string().trim().max(64).optional(),
  customerPhone: z.string().trim().min(5).max(32),
  dialCode: z.string().trim().max(8).optional(),
  recipientName: z.string().trim().max(120).optional(),
  businessName: z.string().trim().max(120).optional(),
  routeLabel: z.string().trim().max(160).optional(),
  publicUrl: z.string().trim().max(400).optional(),
  consentGranted: z.boolean(),
  language: z.string().trim().max(16).optional(),
  messageMode: z.enum(['template', 'text']).optional(),
  idempotencyKey: z.string().trim().max(160).optional(),
});

const notifyMilestoneSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  shipmentId: z.string().trim().min(1).max(128),
  trackingCode: z.string().trim().max(64).optional(),
  milestone: z.enum([
    'shipment_created',
    'picked_up',
    'in_transit',
    'out_for_delivery',
    'delayed',
    'delivered',
  ]),
  customerPhone: z.string().trim().min(5).max(32),
  dialCode: z.string().trim().max(8).optional(),
  recipientName: z.string().trim().max(120).optional(),
  businessName: z.string().trim().max(120).optional(),
  locationLabel: z.string().trim().max(160).optional(),
  routeLabel: z.string().trim().max(160).optional(),
  publicUrl: z.string().trim().max(400).optional(),
  consentGranted: z.boolean(),
  language: z.string().trim().max(16).optional(),
});

const optOutSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  customerPhone: z.string().trim().min(5).max(32),
  dialCode: z.string().trim().max(8).optional(),
  optedOut: z.boolean(),
  reason: z.string().trim().max(240).optional(),
});

function cleanEnvVal(raw: string | undefined): string {
  return String(raw || '')
    .trim()
    .replace(/^["']|["']$/g, '');
}

export function resolveWhatsAppEnvConfig(override?: Partial<WhatsAppEnvConfig>): WhatsAppEnvConfig {
  const rawAppUrl = cleanEnvVal(override?.appUrl ?? process.env.APP_URL);
  const safeAppUrl =
    rawAppUrl && rawAppUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(rawAppUrl)
      ? rawAppUrl.replace(/\/+$/, '')
      : 'https://nexora-max-ebon.vercel.app';
  const rawVersion = cleanEnvVal(override?.apiVersion ?? process.env.WHATSAPP_API_VERSION);
  return {
    accessToken: cleanEnvVal(override?.accessToken ?? process.env.WHATSAPP_ACCESS_TOKEN),
    phoneNumberId: cleanEnvVal(override?.phoneNumberId ?? process.env.WHATSAPP_PHONE_NUMBER_ID),
    businessAccountId: cleanEnvVal(
      override?.businessAccountId ?? process.env.WHATSAPP_BUSINESS_ACCOUNT_ID,
    ),
    appSecret: cleanEnvVal(override?.appSecret ?? process.env.WHATSAPP_APP_SECRET),
    webhookVerifyToken: cleanEnvVal(
      override?.webhookVerifyToken ?? process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    ),
    apiVersion: /^v\d+\.\d+$/.test(rawVersion) ? rawVersion : 'v21.0',
    appUrl: safeAppUrl,
  };
}

export function getWhatsAppConfigStatus(cfg: WhatsAppEnvConfig): WhatsAppConfigStatus {
  const missingVars: string[] = [];
  if (!cfg.accessToken) missingVars.push('WHATSAPP_ACCESS_TOKEN');
  if (!cfg.phoneNumberId) missingVars.push('WHATSAPP_PHONE_NUMBER_ID');
  if (!cfg.businessAccountId) missingVars.push('WHATSAPP_BUSINESS_ACCOUNT_ID');
  if (!cfg.appSecret) missingVars.push('WHATSAPP_APP_SECRET');
  if (!cfg.webhookVerifyToken) missingVars.push('WHATSAPP_WEBHOOK_VERIFY_TOKEN');

  return {
    configured: Boolean(cfg.accessToken && cfg.phoneNumberId && cfg.businessAccountId),
    webhookConfigured: Boolean(cfg.appSecret && cfg.webhookVerifyToken),
    signatureVerificationConfigured: Boolean(cfg.appSecret),
    apiVersion: cfg.apiVersion,
    missingVars,
    webhookPath: '/api/whatsapp/webhook',
  };
}

export function verifyMetaWebhookSignature(params: {
  appSecret: string;
  rawBody: Buffer | undefined;
  signatureHeader: string | undefined;
}): boolean {
  if (!params.appSecret || !params.rawBody || !Buffer.isBuffer(params.rawBody)) {
    return false;
  }
  const sigHeader = String(params.signatureHeader || '').trim();
  if (!sigHeader.toLowerCase().startsWith('sha256=')) {
    return false;
  }
  const providedHex = sigHeader.slice(7).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(providedHex)) {
    return false;
  }
  const expectedHex = crypto
    .createHmac('sha256', params.appSecret)
    .update(params.rawBody)
    .digest('hex');

  return crypto.timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(providedHex, 'hex'));
}

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function buildMessageIdempotencyId(params: {
  businessId: string;
  shipmentId: string;
  milestone: WhatsAppMilestoneKey;
  recipientDigits: string;
  customKey?: string;
}): string {
  const seed = params.customKey
    ? `custom:${params.businessId}:${params.customKey}`
    : `${params.businessId}:${params.shipmentId}:${params.milestone}:${params.recipientDigits}`;
  return `wamsg_${sha256Hex(seed).slice(0, 32)}`;
}

function buildContactDocId(businessId: string | undefined, phoneDigits: string): string {
  const scope = businessId ? businessId.trim() : 'global';
  return `wac_${sha256Hex(`${scope}:${phoneDigits}`).slice(0, 28)}`;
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
    if (v !== undefined) fields[k] = encodeFsVal(v);
  }
  return fields;
}

export function registerWhatsAppRoutes(
  app: Express,
  ctx: {
    firestoreBase: string;
    verifyFirebaseIdToken: (token: string) => Promise<VerifiedWhatsAppAccount | null>;
    verifyBusinessMemberPermission: (
      firestoreBase: string,
      token: string,
      uid: string,
      businessId: string,
      requiredPerm?: 'logistics',
      fetchImpl?: typeof fetch,
    ) => Promise<
      { ok: true; ownerId: string; isOwner: boolean } | { ok: false; status: number; error: string }
    >;
    decodeFirestoreFields: (
      fields: Record<string, Record<string, unknown>> | undefined,
    ) => Record<string, unknown>;
    mintAdminAccessToken: () => Promise<string | null>;
    deps?: WhatsAppGatewayDeps;
  },
): void {
  const fetchImpl = ctx.deps?.fetchFn ?? fetch;
  const nowFn = () => (ctx.deps?.nowMs ? ctx.deps.nowMs() : Date.now());
  const webhookRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: 180,
    prefix: 'wa-webhook',
  });

  const requireVerifiedCaller = async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ errorCode: 'UNAUTHORIZED', error: 'Authentication required.' });
      return null;
    }
    const token = authHeader.slice(7).trim();
    const verifyFn = ctx.deps?.verifyToken ?? ctx.verifyFirebaseIdToken;
    const account = await verifyFn(token);
    if (!account) {
      res.status(401).json({
        errorCode: 'UNAUTHORIZED',
        error: 'Invalid or expired authentication token.',
      });
      return null;
    }
    if (account.disabled) {
      res.status(403).json({ errorCode: 'ACCOUNT_DISABLED', error: 'Account disabled.' });
      return null;
    }
    if (!account.emailVerified) {
      res.status(403).json({
        errorCode: 'EMAIL_NOT_VERIFIED',
        error: 'Verified email required.',
      });
      return null;
    }
    return { token, account };
  };

  const verifyLogisticsAccess = async (
    authToken: string,
    uid: string,
    businessId: string,
  ) => {
    if (ctx.deps?.verifyBusinessAccess) {
      return ctx.deps.verifyBusinessAccess(ctx.firestoreBase, authToken, uid, businessId, 'logistics');
    }
    return ctx.verifyBusinessMemberPermission(
      ctx.firestoreBase,
      authToken,
      uid,
      businessId,
      'logistics',
      fetchImpl,
    );
  };

  const getAdminToken = async (): Promise<string | null> => {
    if (ctx.deps?.getServiceAccessToken) {
      return ctx.deps.getServiceAccessToken();
    }
    return ctx.mintAdminAccessToken();
  };

  const loadShipment = async (shipmentId: string, authToken: string): Promise<Shipment | null> => {
    if (ctx.deps?.getShipmentById) {
      return ctx.deps.getShipmentById(shipmentId, authToken);
    }
    const res = await fetchImpl(
      `${ctx.firestoreBase}/documents/shipments/${encodeURIComponent(shipmentId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${authToken}` },
      },
    );
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as {
      name?: string;
      fields?: Record<string, Record<string, unknown>>;
    } | null;
    if (!json?.fields) return null;
    const decoded = ctx.decodeFirestoreFields(json.fields);
    return { ...(decoded as unknown as Shipment), id: String(decoded.id || shipmentId) };
  };

  const loadMessageById = async (
    msgId: string,
    authToken?: string | null,
  ): Promise<WhatsAppMessageRecord | null> => {
    if (ctx.deps?.getMessageById) {
      return ctx.deps.getMessageById(msgId, authToken);
    }
    if (!authToken) return null;
    const res = await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_messages/${encodeURIComponent(msgId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${authToken}` },
      },
    );
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as {
      fields?: Record<string, Record<string, unknown>>;
    } | null;
    if (!json?.fields) return null;
    return {
      ...(ctx.decodeFirestoreFields(json.fields) as unknown as WhatsAppMessageRecord),
      id: msgId,
    };
  };

  const findMessageByWamid = async (
    wamid: string,
    authToken?: string | null,
  ): Promise<WhatsAppMessageRecord | null> => {
    if (ctx.deps?.findMessageByWamid) {
      return ctx.deps.findMessageByWamid(wamid, authToken);
    }
    if (!authToken || !wamid) return null;
    const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'whatsapp_messages' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'wamid' },
              op: 'EQUAL',
              value: { stringValue: wamid },
            },
          },
          limit: 1,
        },
      }),
    });
    if (!qRes.ok) return null;
    const rows = (await qRes.json().catch(() => [])) as Array<{
      document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
    }>;
    const hit = rows.find((r) => r.document?.name);
    if (!hit?.document?.fields) return null;
    const docId = hit.document.name!.split('/').pop() || '';
    const decoded = ctx.decodeFirestoreFields(hit.document.fields);
    return { ...(decoded as unknown as WhatsAppMessageRecord), id: String(decoded.id || docId) };
  };

  const saveMessageRecord = async (
    record: WhatsAppMessageRecord,
    authToken?: string | null,
  ): Promise<void> => {
    if (ctx.deps?.saveMessageRecord) {
      await ctx.deps.saveMessageRecord(record, authToken);
      return;
    }
    if (!authToken) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_messages/${encodeURIComponent(record.id)}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          fields: encodeFsFields({
            ...record,
            createdAt: { __serverTimestamp: true },
            updatedAt: { __serverTimestamp: true },
          }),
        }),
      },
    );
  };

  const updateMessageStatus = async (
    msgId: string,
    updates: Partial<WhatsAppMessageRecord>,
    authToken?: string | null,
  ): Promise<void> => {
    if (ctx.deps?.updateMessageStatusById) {
      await ctx.deps.updateMessageStatusById(msgId, updates, authToken);
      return;
    }
    if (!authToken) return;
    const updateKeys = Object.keys(updates).filter(
      (k) => (updates as Record<string, unknown>)[k] !== undefined,
    );
    const maskParams = [...updateKeys, 'updatedAt']
      .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
      .join('&');
    await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_messages/${encodeURIComponent(msgId)}?${maskParams}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          fields: encodeFsFields({
            ...updates,
            updatedAt: { __serverTimestamp: true },
          }),
        }),
      },
    );
  };

  const loadContactRecord = async (
    contactKey: string,
    authToken?: string | null,
  ): Promise<WhatsAppContactRecord | null> => {
    if (ctx.deps?.getContactRecord) {
      return ctx.deps.getContactRecord(contactKey, authToken);
    }
    if (!authToken) return null;
    const res = await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_contacts/${encodeURIComponent(contactKey)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${authToken}` },
      },
    );
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as {
      fields?: Record<string, Record<string, unknown>>;
    } | null;
    if (!json?.fields) return null;
    return {
      ...(ctx.decodeFirestoreFields(json.fields) as unknown as WhatsAppContactRecord),
      id: contactKey,
    };
  };

  const upsertContactRecord = async (
    record: WhatsAppContactRecord,
    authToken?: string | null,
  ): Promise<void> => {
    if (ctx.deps?.upsertContactRecord) {
      await ctx.deps.upsertContactRecord(record, authToken);
      return;
    }
    if (!authToken) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_contacts/${encodeURIComponent(record.id)}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          fields: encodeFsFields({
            ...record,
            createdAt: { __serverTimestamp: true },
            updatedAt: { __serverTimestamp: true },
          }),
        }),
      },
    );
  };

  const isWebhookProcessed = async (
    eventId: string,
    authToken?: string | null,
  ): Promise<boolean> => {
    if (ctx.deps?.hasWebhookEventBeenProcessed) {
      return ctx.deps.hasWebhookEventBeenProcessed(eventId, authToken);
    }
    if (!authToken) return false;
    const res = await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_webhook_events/${encodeURIComponent(eventId)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${authToken}` },
      },
    );
    return res.ok;
  };

  const markWebhookProcessed = async (
    eventId: string,
    summary: Record<string, unknown>,
    authToken?: string | null,
  ): Promise<void> => {
    if (ctx.deps?.markWebhookEventProcessed) {
      await ctx.deps.markWebhookEventProcessed(eventId, summary, authToken);
      return;
    }
    if (!authToken) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_webhook_events/${encodeURIComponent(eventId)}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          fields: encodeFsFields({
            id: eventId,
            ...summary,
            processedAtIso: new Date(nowFn()).toISOString(),
            createdAt: { __serverTimestamp: true },
          }),
        }),
      },
    );
  };

  const dispatchWhatsAppCloudMessage = async (params: {
    cfg: WhatsAppEnvConfig;
    authToken: string;
    callerUid: string;
    ownerId: string;
    businessId: string;
    shipment: Shipment;
    milestone: WhatsAppMilestoneKey;
    customerPhone: string;
    dialCode?: string;
    recipientName?: string;
    businessName?: string;
    locationLabel?: string;
    routeLabel?: string;
    publicUrl?: string;
    consentGranted: boolean;
    language?: string;
    messageMode?: 'template' | 'text';
    customIdempotencyKey?: string;
  }): Promise<{ httpStatus: number; body: Record<string, unknown> }> => {
    if (!params.consentGranted) {
      return {
        httpStatus: 400,
        body: {
          ok: false,
          sent: false,
          errorCode: 'CONSENT_REQUIRED',
          error: 'Explicit customer WhatsApp notification consent is required before sending.',
        },
      };
    }

    const e164 = normalizeWhatsAppPhone(params.customerPhone, params.dialCode);
    const digits = formatWhatsAppPhoneDigits(params.customerPhone, params.dialCode);
    if (!e164 || !digits) {
      return {
        httpStatus: 400,
        body: {
          ok: false,
          sent: false,
          errorCode: 'INVALID_WHATSAPP_PHONE',
          error: 'Valid customer WhatsApp phone number in international format is required.',
        },
      };
    }

    const phoneHash = sha256Hex(e164);
    const contactId = buildContactDocId(params.businessId, digits);
    const globalContactId = buildContactDocId(undefined, digits);
    const [bizContact, globalContact] = await Promise.all([
      loadContactRecord(contactId, params.authToken),
      loadContactRecord(globalContactId, params.authToken),
    ]);

    if (bizContact?.optedOut || globalContact?.optedOut) {
      const msgId = buildMessageIdempotencyId({
        businessId: params.businessId,
        shipmentId: params.shipment.id,
        milestone: params.milestone,
        recipientDigits: digits,
        customKey: params.customIdempotencyKey,
      });
      return {
        httpStatus: 409,
        body: {
          ok: false,
          sent: false,
          optedOut: true,
          messageId: msgId,
          status: 'opted_out_blocked',
          errorCode: 'RECIPIENT_OPTED_OUT',
          error: 'Recipient has opted out of WhatsApp updates (STOP).',
        },
      };
    }

    const msgId = buildMessageIdempotencyId({
      businessId: params.businessId,
      shipmentId: params.shipment.id,
      milestone: params.milestone,
      recipientDigits: digits,
      customKey: params.customIdempotencyKey,
    });

    const existingMsg = await loadMessageById(msgId, params.authToken);
    if (
      existingMsg &&
      (existingMsg.status === 'sent' ||
        existingMsg.status === 'delivered' ||
        existingMsg.status === 'read')
    ) {
      return {
        httpStatus: 200,
        body: {
          ok: true,
          sent: true,
          duplicatePrevented: true,
          messageId: existingMsg.id,
          wamid: existingMsg.wamid,
          status: existingMsg.status,
          templateName: existingMsg.templateName,
        },
      };
    }

    const cfgStatus = getWhatsAppConfigStatus(params.cfg);
    if (!cfgStatus.configured) {
      return {
        httpStatus: 503,
        body: {
          ok: false,
          sent: false,
          unconfigured: true,
          errorCode: 'WHATSAPP_NOT_CONFIGURED',
          error: `WhatsApp Cloud API credentials are not fully configured (${cfgStatus.missingVars.join(', ')}).`,
          missingVars: cfgStatus.missingVars,
        },
      };
    }

    const trackingUpper = String(params.shipment.trackingCode || '').trim().toUpperCase();
    const resolvedPublicUrl =
      params.publicUrl && /^https:\/\//i.test(params.publicUrl)
        ? params.publicUrl
        : `${params.cfg.appUrl}/track/${encodeURIComponent(trackingUpper)}`;
    const routeLabel =
      params.routeLabel || `${params.shipment.origin} -> ${params.shipment.destination}`;

    const lastInboundIso = bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso;
    const within24h = isWithinCustomerServiceWindow(lastInboundIso, nowFn());
    const useFreeformText = params.messageMode === 'text' && within24h;

    const templateName = WHATSAPP_TEMPLATE_NAMES[params.milestone];
    const metaRequestBody = useFreeformText
      ? {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: digits,
          type: 'text',
          text: {
            preview_url: true,
            body: buildWhatsAppTrackingTextMessage({
              businessName: params.businessName,
              recipientName: params.recipientName || params.shipment.recipientName,
              trackingCode: trackingUpper,
              routeLabel,
              trackingUrl: resolvedPublicUrl,
              language: params.language,
            }),
          },
        }
      : buildWhatsAppTemplatePayload({
          milestone: params.milestone,
          toDigits: digits,
          trackingCode: trackingUpper,
          recipientName: params.recipientName || params.shipment.recipientName,
          businessName: params.businessName,
          routeLabel,
          locationLabel: params.locationLabel || params.shipment.latestLocation || routeLabel,
          trackingUrl: resolvedPublicUrl,
          language: params.language,
        });

    const nowIso = new Date(nowFn()).toISOString();
    const endpoint = `https://graph.facebook.com/${params.cfg.apiVersion}/${encodeURIComponent(
      params.cfg.phoneNumberId,
    )}/messages`;

    let metaRes: globalThis.Response;
    try {
      metaRes = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.cfg.accessToken}`,
        },
        body: JSON.stringify(metaRequestBody),
      });
    } catch {
      const failRecord: WhatsAppMessageRecord = {
        id: msgId,
        businessId: params.businessId,
        ownerId: params.ownerId,
        shipmentId: params.shipment.id,
        trackingCode: trackingUpper,
        milestone: params.milestone,
        recipientPhoneE164: e164,
        recipientPhoneHash: phoneHash,
        templateName: useFreeformText ? 'freeform_24h_text' : templateName,
        messageType: useFreeformText ? 'text' : 'template',
        status: 'failed',
        consentGranted: true,
        sentByUid: params.callerUid,
        publicUrl: resolvedPublicUrl,
        errorCode: 'META_NETWORK_ERROR',
        errorMessage: 'Unable to reach Meta Graph API.',
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      await saveMessageRecord(failRecord, params.authToken);
      return {
        httpStatus: 502,
        body: {
          ok: false,
          sent: false,
          messageId: msgId,
          status: 'failed',
          errorCode: 'META_NETWORK_ERROR',
          error: 'Unable to reach Meta WhatsApp Cloud API.',
        },
      };
    }

    const metaJson = (await metaRes.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string; message_status?: string }>;
      error?: { code?: number; message?: string; error_subcode?: number; fbtrace_id?: string };
    };

    if (!metaRes.ok || !metaJson.messages?.[0]?.id) {
      const errCode = String(metaJson.error?.code || metaRes.status || 'META_API_ERROR');
      const errMsg = String(
        metaJson.error?.message || `Meta WhatsApp API returned HTTP ${metaRes.status}.`,
      ).slice(0, 300);
      const failRecord: WhatsAppMessageRecord = {
        id: msgId,
        businessId: params.businessId,
        ownerId: params.ownerId,
        shipmentId: params.shipment.id,
        trackingCode: trackingUpper,
        milestone: params.milestone,
        recipientPhoneE164: e164,
        recipientPhoneHash: phoneHash,
        templateName: useFreeformText ? 'freeform_24h_text' : templateName,
        messageType: useFreeformText ? 'text' : 'template',
        status: 'failed',
        consentGranted: true,
        sentByUid: params.callerUid,
        publicUrl: resolvedPublicUrl,
        errorCode: errCode,
        errorMessage: errMsg,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      await saveMessageRecord(failRecord, params.authToken);
      return {
        httpStatus: metaRes.status >= 400 && metaRes.status < 500 ? metaRes.status : 502,
        body: {
          ok: false,
          sent: false,
          messageId: msgId,
          status: 'failed',
          errorCode: errCode,
          error: errMsg,
        },
      };
    }

    const wamid = String(metaJson.messages[0].id);
    const successRecord: WhatsAppMessageRecord = {
      id: msgId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      shipmentId: params.shipment.id,
      trackingCode: trackingUpper,
      milestone: params.milestone,
      recipientPhoneE164: e164,
      recipientPhoneHash: phoneHash,
      templateName: useFreeformText ? 'freeform_24h_text' : templateName,
      messageType: useFreeformText ? 'text' : 'template',
      wamid,
      status: 'sent',
      consentGranted: true,
      sentByUid: params.callerUid,
      publicUrl: resolvedPublicUrl,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };
    await saveMessageRecord(successRecord, params.authToken);

    return {
      httpStatus: 200,
      body: {
        ok: true,
        sent: true,
        messageId: msgId,
        wamid,
        status: 'sent',
        templateName: successRecord.templateName,
        recipientMasked: maskPhoneForDisplay(e164),
      },
    };
  };

  // 1. Safe server-side config readiness check (never returns tokens/secrets)
  app.get('/api/whatsapp/config', async (req, res) => {
    const caller = await requireVerifiedCaller(req, res);
    if (!caller) return;
    const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
    res.json(getWhatsAppConfigStatus(cfg));
  });

  // 2. Live Meta Graph API connectivity test (verifies phone number ID + token)
  app.post('/api/whatsapp/test-connectivity', async (req, res) => {
    const caller = await requireVerifiedCaller(req, res);
    if (!caller) return;
    const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
    const status = getWhatsAppConfigStatus(cfg);
    if (!cfg.accessToken || !cfg.phoneNumberId) {
      res.status(503).json({
        ok: false,
        configured: false,
        missingVars: status.missingVars,
        error: 'WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID must be configured on the server.',
      });
      return;
    }

    try {
      const graphUrl = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(
        cfg.phoneNumberId,
      )}?fields=display_phone_number,verified_name,quality_rating`;
      const graphRes = await fetchImpl(graphUrl, {
        method: 'GET',
        headers: { Authorization: `Bearer ${cfg.accessToken}` },
      });
      const graphJson = (await graphRes.json().catch(() => ({}))) as {
        display_phone_number?: string;
        verified_name?: string;
        quality_rating?: string;
        error?: { message?: string; code?: number };
      };
      if (!graphRes.ok) {
        res.status(502).json({
          ok: false,
          configured: status.configured,
          error: graphJson.error?.message || `Meta Graph API returned HTTP ${graphRes.status}.`,
        });
        return;
      }
      res.json({
        ok: true,
        configured: status.configured,
        displayPhoneNumber: graphJson.display_phone_number,
        verifiedName: graphJson.verified_name,
        qualityRating: graphJson.quality_rating,
      });
    } catch {
      res.status(502).json({
        ok: false,
        configured: status.configured,
        error: 'Failed to reach Meta Graph API.',
      });
    }
  });

  // 3. Send initial tracking link via official WhatsApp Cloud API
  app.post('/api/whatsapp/send-tracking', async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = sendTrackingSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: 'INVALID_REQUEST',
          error: 'Valid businessId, shipmentId, customerPhone, and consentGranted are required.',
        });
        return;
      }

      const accessCheck = await verifyLogisticsAccess(
        caller.token,
        caller.account.uid,
        parsed.data.businessId,
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({
          ok: false,
          sent: false,
          errorCode: 'FORBIDDEN',
          error: accessCheck.error,
        });
        return;
      }

      const shipment = await loadShipment(parsed.data.shipmentId, caller.token);
      if (!shipment || shipment.businessId !== parsed.data.businessId) {
        res.status(404).json({
          ok: false,
          sent: false,
          errorCode: 'SHIPMENT_NOT_FOUND',
          error: 'Shipment not found in this business workspace.',
        });
        return;
      }

      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const outcome = await dispatchWhatsAppCloudMessage({
        cfg,
        authToken: caller.token,
        callerUid: caller.account.uid,
        ownerId: accessCheck.ownerId,
        businessId: parsed.data.businessId,
        shipment,
        milestone: 'shipment_created',
        customerPhone: parsed.data.customerPhone,
        dialCode: parsed.data.dialCode,
        recipientName: parsed.data.recipientName,
        businessName: parsed.data.businessName,
        routeLabel: parsed.data.routeLabel,
        publicUrl: parsed.data.publicUrl,
        consentGranted: parsed.data.consentGranted,
        language: parsed.data.language,
        messageMode: parsed.data.messageMode,
        customIdempotencyKey: parsed.data.idempotencyKey,
      });

      res.status(outcome.httpStatus).json(outcome.body);
    } catch (err) {
      console.error('WhatsApp send-tracking error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({
        ok: false,
        sent: false,
        errorCode: 'WHATSAPP_SERVER_ERROR',
        error: 'Unable to process WhatsApp tracking dispatch.',
      });
    }
  });

  // 4. Send automated milestone update via Meta-approved WhatsApp template
  app.post('/api/whatsapp/notify-milestone', async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = notifyMilestoneSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: 'INVALID_REQUEST',
          error: 'Valid businessId, shipmentId, milestone, customerPhone, and consentGranted required.',
        });
        return;
      }

      const shipment = await loadShipment(parsed.data.shipmentId, caller.token);
      if (!shipment || shipment.businessId !== parsed.data.businessId) {
        res.status(404).json({
          ok: false,
          sent: false,
          errorCode: 'SHIPMENT_NOT_FOUND',
          error: 'Shipment not found in this business workspace.',
        });
        return;
      }

      // Allow assigned logistics driver OR authorized business logistics member
      const isAssignedDriver =
        (shipment.assignedDriverUid && shipment.assignedDriverUid === caller.account.uid) ||
        (shipment.assignedDriverEmail &&
          shipment.assignedDriverEmail.toLowerCase() === caller.account.email.toLowerCase());

      let ownerId = shipment.ownerId;
      if (!isAssignedDriver) {
        const accessCheck = await verifyLogisticsAccess(
          caller.token,
          caller.account.uid,
          parsed.data.businessId,
        );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({
            ok: false,
            sent: false,
            errorCode: 'FORBIDDEN',
            error: accessCheck.error,
          });
          return;
        }
        ownerId = accessCheck.ownerId;
      }

      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const outcome = await dispatchWhatsAppCloudMessage({
        cfg,
        authToken: caller.token,
        callerUid: caller.account.uid,
        ownerId,
        businessId: parsed.data.businessId,
        shipment,
        milestone: parsed.data.milestone,
        customerPhone: parsed.data.customerPhone,
        dialCode: parsed.data.dialCode,
        recipientName: parsed.data.recipientName,
        businessName: parsed.data.businessName,
        locationLabel: parsed.data.locationLabel,
        routeLabel: parsed.data.routeLabel,
        publicUrl: parsed.data.publicUrl,
        consentGranted: parsed.data.consentGranted,
        language: parsed.data.language,
        messageMode: 'template',
      });

      res.status(outcome.httpStatus).json(outcome.body);
    } catch (err) {
      console.error('WhatsApp milestone notify error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({
        ok: false,
        sent: false,
        errorCode: 'WHATSAPP_SERVER_ERROR',
        error: 'Unable to process WhatsApp milestone notification.',
      });
    }
  });

  // 5. Business opt-out / opt-in toggle for a recipient phone
  app.post('/api/whatsapp/opt-out', async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = optOutSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ errorCode: 'INVALID_REQUEST', error: 'Invalid opt-out payload.' });
        return;
      }

      const accessCheck = await verifyLogisticsAccess(
        caller.token,
        caller.account.uid,
        parsed.data.businessId,
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ errorCode: 'FORBIDDEN', error: accessCheck.error });
        return;
      }

      const e164 = normalizeWhatsAppPhone(parsed.data.customerPhone, parsed.data.dialCode);
      const digits = formatWhatsAppPhoneDigits(parsed.data.customerPhone, parsed.data.dialCode);
      if (!e164 || !digits) {
        res.status(400).json({ errorCode: 'INVALID_WHATSAPP_PHONE', error: 'Invalid phone number.' });
        return;
      }

      const nowIso = new Date(nowFn()).toISOString();
      const contactId = buildContactDocId(parsed.data.businessId, digits);
      const existing = await loadContactRecord(contactId, caller.token);
      const updated: WhatsAppContactRecord = {
        id: contactId,
        businessId: parsed.data.businessId,
        ownerId: accessCheck.ownerId,
        phoneE164: e164,
        phoneHash: sha256Hex(e164),
        optedOut: parsed.data.optedOut,
        ...(parsed.data.optedOut ? { optedOutAtIso: nowIso } : {}),
        ...(parsed.data.reason ? { optedOutReason: parsed.data.reason } : {}),
        ...(existing?.lastInboundAtIso ? { lastInboundAtIso: existing.lastInboundAtIso } : {}),
        updatedAtIso: nowIso,
      };
      await upsertContactRecord(updated, caller.token);
      res.json({ ok: true, optedOut: updated.optedOut, contactId });
    } catch {
      res.status(500).json({ errorCode: 'WHATSAPP_SERVER_ERROR', error: 'Unable to update opt-out state.' });
    }
  });

  // 6. Query WhatsApp delivery status logs for a shipment
  app.get('/api/whatsapp/status/:shipmentId', async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const shipmentId = String(req.params.shipmentId || '').trim();
      const businessId = String(req.query.businessId || '').trim();
      if (!shipmentId || !businessId) {
        res.status(400).json({ error: 'shipmentId and businessId are required.' });
        return;
      }
      const accessCheck = await verifyLogisticsAccess(caller.token, caller.account.uid, businessId);
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }

      if (ctx.deps?.listMessagesByShipment) {
        const messages = await ctx.deps.listMessagesByShipment(shipmentId, businessId, caller.token);
        res.json({ messages });
        return;
      }

      const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${caller.token}`,
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'whatsapp_messages' }],
            where: {
              compositeFilter: {
                op: 'AND',
                filters: [
                  {
                    fieldFilter: {
                      field: { fieldPath: 'businessId' },
                      op: 'EQUAL',
                      value: { stringValue: businessId },
                    },
                  },
                  {
                    fieldFilter: {
                      field: { fieldPath: 'shipmentId' },
                      op: 'EQUAL',
                      value: { stringValue: shipmentId },
                    },
                  },
                ],
              },
            },
            limit: 40,
          },
        }),
      });
      if (!qRes.ok) {
        res.json({ messages: [] });
        return;
      }
      const rows = (await qRes.json().catch(() => [])) as Array<{
        document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
      }>;
      const messages = rows
        .filter((r) => r.document?.name && r.document?.fields)
        .map((r) => {
          const docId = r.document!.name!.split('/').pop() || '';
          const decoded = ctx.decodeFirestoreFields(r.document!.fields);
          return {
            ...(decoded as unknown as WhatsAppMessageRecord),
            id: String(decoded.id || docId),
          };
        })
        .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));

      res.json({ messages });
    } catch {
      res.status(500).json({ error: 'Unable to fetch WhatsApp delivery logs.' });
    }
  });

  // 7. Meta Webhook verification challenge (GET /api/whatsapp/webhook)
  app.get('/api/whatsapp/webhook', webhookRateLimiter.middleware(), (req, res) => {
    const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
    const mode = String(req.query['hub.mode'] || '');
    const token = String(req.query['hub.verify_token'] || '');
    const challenge = String(req.query['hub.challenge'] || '');

    if (!cfg.webhookVerifyToken) {
      res.status(503).json({
        errorCode: 'WEBHOOK_NOT_CONFIGURED',
        error: 'WHATSAPP_WEBHOOK_VERIFY_TOKEN is not configured on the server.',
      });
      return;
    }

    if (
      mode === 'subscribe' &&
      challenge &&
      timingSafeSecretEqual(token, cfg.webhookVerifyToken)
    ) {
      res.status(200).type('text/plain').send(challenge);
      return;
    }

    res.status(403).json({
      errorCode: 'WEBHOOK_VERIFY_FAILED',
      error: 'Webhook verification failed.',
    });
  });

  // 8. Meta Webhook event ingestion (POST /api/whatsapp/webhook)
  app.post('/api/whatsapp/webhook', webhookRateLimiter.middleware(), async (req, res) => {
    try {
      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      if (!cfg.appSecret) {
        res.status(503).json({
          errorCode: 'WEBHOOK_SECRET_MISSING',
          error: 'WHATSAPP_APP_SECRET is not configured.',
        });
        return;
      }

      const reqWithRaw = req as Request & { rawBody?: Buffer };
      const sigHeader = req.header('x-hub-signature-256');
      if (
        !verifyMetaWebhookSignature({
          appSecret: cfg.appSecret,
          rawBody: reqWithRaw.rawBody,
          signatureHeader: sigHeader,
        })
      ) {
        res.status(401).json({
          errorCode: 'INVALID_WEBHOOK_SIGNATURE',
          error: 'Invalid or missing X-Hub-Signature-256.',
        });
        return;
      }

      const body = (req.body || {}) as {
        object?: string;
        entry?: Array<{
          id?: string;
          changes?: Array<{
            field?: string;
            value?: {
              statuses?: Array<{
                id?: string;
                status?: string;
                timestamp?: string;
                recipient_id?: string;
                errors?: Array<{ code?: number; title?: string; message?: string }>;
              }>;
              messages?: Array<{
                id?: string;
                from?: string;
                timestamp?: string;
                type?: string;
                text?: { body?: string };
              }>;
            };
          }>;
        }>;
      };

      const adminToken = await getAdminToken();
      let processedCount = 0;
      let duplicateCount = 0;

      for (const entry of body.entry || []) {
        for (const change of entry.changes || []) {
          const value = change.value;
          if (!value) continue;

          // A. Handle outbound delivery status updates (sent, delivered, read, failed)
          for (const statusItem of value.statuses || []) {
            const wamid = String(statusItem.id || '').trim();
            const rawStatus = String(statusItem.status || '').trim().toLowerCase();
            if (!wamid || !rawStatus) continue;

            const eventId = `waevt_${sha256Hex(`status:${wamid}:${rawStatus}`).slice(0, 28)}`;
            if (await isWebhookProcessed(eventId, adminToken)) {
              duplicateCount += 1;
              continue;
            }

            const existingMsg = await findMessageByWamid(wamid, adminToken);
            if (existingMsg) {
              const eventTsIso = statusItem.timestamp
                ? new Date(Number(statusItem.timestamp) * 1000 || nowFn()).toISOString()
                : new Date(nowFn()).toISOString();

              const mappedStatus: WhatsAppMessageRecord['status'] =
                rawStatus === 'read'
                  ? 'read'
                  : rawStatus === 'delivered'
                    ? 'delivered'
                    : rawStatus === 'failed'
                      ? 'failed'
                      : 'sent';

              const updates: Partial<WhatsAppMessageRecord> = {
                status: mappedStatus,
                updatedAtIso: new Date(nowFn()).toISOString(),
              };
              if (mappedStatus === 'delivered') updates.deliveredAtIso = eventTsIso;
              if (mappedStatus === 'read') updates.readAtIso = eventTsIso;
              if (mappedStatus === 'failed' && statusItem.errors?.[0]) {
                updates.errorCode = String(statusItem.errors[0].code || 'META_DELIVERY_FAILED');
                updates.errorMessage = String(
                  statusItem.errors[0].message || statusItem.errors[0].title || 'Delivery failed',
                ).slice(0, 300);
              }

              await updateMessageStatus(existingMsg.id, updates, adminToken);
            }

            await markWebhookProcessed(
              eventId,
              { kind: 'status', wamid, status: rawStatus },
              adminToken,
            );
            processedCount += 1;
          }

          // B. Handle inbound messages (24h service window + STOP/START opt-out/opt-in)
          for (const inbound of value.messages || []) {
            const inboundId = String(inbound.id || '').trim();
            const fromDigits = String(inbound.from || '').replace(/\D/g, '');
            if (!fromDigits) continue;

            const eventId = `waevt_${sha256Hex(
              `inbound:${inboundId || `${fromDigits}:${inbound.timestamp || ''}`}`,
            ).slice(0, 28)}`;
            if (await isWebhookProcessed(eventId, adminToken)) {
              duplicateCount += 1;
              continue;
            }

            const e164 = `+${fromDigits}`;
            const nowIso = inbound.timestamp
              ? new Date(Number(inbound.timestamp) * 1000 || nowFn()).toISOString()
              : new Date(nowFn()).toISOString();
            const textBody = inbound.text?.body || '';
            const isOptOut = detectWhatsAppOptOutKeyword(textBody);
            const isOptIn = detectWhatsAppOptInKeyword(textBody);

            const globalContactId = buildContactDocId(undefined, fromDigits);
            const existingGlobal = await loadContactRecord(globalContactId, adminToken);
            const updatedContact: WhatsAppContactRecord = {
              id: globalContactId,
              phoneE164: e164,
              phoneHash: sha256Hex(e164),
              optedOut: isOptOut ? true : isOptIn ? false : Boolean(existingGlobal?.optedOut),
              ...(isOptOut ? { optedOutAtIso: nowIso, optedOutReason: 'Customer replied STOP' } : {}),
              lastInboundAtIso: nowIso,
              updatedAtIso: new Date(nowFn()).toISOString(),
            };
            await upsertContactRecord(updatedContact, adminToken);

            await markWebhookProcessed(
              eventId,
              {
                kind: 'inbound',
                phoneHash: sha256Hex(e164),
                optedOut: updatedContact.optedOut,
              },
              adminToken,
            );
            processedCount += 1;
          }
        }
      }

      res.status(200).json({
        received: true,
        processedCount,
        duplicateCount,
      });
    } catch (err) {
      console.error('WhatsApp webhook error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({
        errorCode: 'WEBHOOK_PROCESSING_ERROR',
        error: 'Unable to process WhatsApp webhook event.',
      });
    }
  });
}
