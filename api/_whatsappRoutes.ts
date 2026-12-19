import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { generateBrandedReceiptPdf } from '../shared/receiptPdf.js';
import {
  buildWhatsAppBusinessTemplatePayload,
  buildWhatsAppConversationId,
  buildWhatsAppDebtPaymentConfirmTextMessage,
  buildWhatsAppDebtReminderTextMessage,
  buildWhatsAppInventoryShareTextMessage,
  buildWhatsAppReceiptTextMessage,
  buildWhatsAppTemplatePayload,
  buildWhatsAppTrackingTextMessage,
  detectWhatsAppOptInKeyword,
  detectWhatsAppOptOutKeyword,
  formatWhatsAppPhoneDigits,
  isWithinCustomerServiceWindow,
  maskPhoneForDisplay,
  normalizeWhatsAppPhone,
  WHATSAPP_BUSINESS_TEMPLATE_NAMES,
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
  WhatsAppConversationRecord,
  WhatsAppMessageCategory,
  WhatsAppMessageRecord,
  WhatsAppMilestoneKey,
} from '../src/types/domain.js';

export type WhatsAppModulePermission =
  | 'sales'
  | 'inventory'
  | 'finance'
  | 'customers'
  | 'reports'
  | 'logistics'
  | 'ai'
  | 'settings';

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
  ENABLE_WHATSAPP_GENERAL_MESSAGING?: string;
}

export interface WhatsAppGatewayDeps {
  envOverride?: Partial<WhatsAppEnvConfig>;
  verifyToken?: (token: string) => Promise<VerifiedWhatsAppAccount | null>;
  verifyBusinessAccess?: (
    firestoreBase: string,
    token: string,
    uid: string,
    businessId: string,
    requiredPerm?: WhatsAppModulePermission,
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
  listMessagesByEntity?: (params: {
    businessId: string;
    relatedEntityType?: string;
    relatedEntityId?: string;
    conversationId?: string;
    authToken?: string | null;
  }) => Promise<WhatsAppMessageRecord[]>;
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
  getConversationById?: (
    conversationId: string,
    authToken?: string | null,
  ) => Promise<WhatsAppConversationRecord | null>;
  upsertConversationRecord?: (
    record: WhatsAppConversationRecord,
    authToken?: string | null,
  ) => Promise<void>;
  listConversationsByBusiness?: (
    businessId: string,
    authToken?: string | null,
  ) => Promise<WhatsAppConversationRecord[]>;
  findConversationsByPhoneHash?: (
    phoneHash: string,
    authToken?: string | null,
  ) => Promise<WhatsAppConversationRecord[]>;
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

const BUSINESS_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

const sendTrackingSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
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
  businessId: z.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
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

const receiptItemSchema = z.object({
  productName: z.string().trim().min(1).max(140),
  sku: z.string().trim().max(64).optional(),
  quantity: z.number().finite().positive(),
  unit: z.string().trim().max(32).optional(),
  unitPriceLabel: z.string().trim().min(1).max(60),
  lineTotalLabel: z.string().trim().min(1).max(60),
});

const sendReceiptSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
  saleId: z.string().trim().min(1).max(128),
  receiptNumber: z.string().trim().min(1).max(64),
  businessName: z.string().trim().min(1).max(120),
  businessSubtitle: z.string().trim().max(160).optional(),
  businessPhone: z.string().trim().max(40).optional(),
  businessLocation: z.string().trim().max(160).optional(),
  businessLogoUrl: z.string().trim().max(1200).optional(),
  customerName: z.string().trim().min(1).max(120),
  customerPhone: z.string().trim().min(5).max(32),
  dialCode: z.string().trim().max(8).optional(),
  saleDate: z.string().trim().min(4).max(32),
  saleDateTime: z.string().trim().max(64).optional(),
  timezone: z.string().trim().max(64).optional(),
  paymentStatus: z.enum(['paid', 'partial', 'unpaid']),
  paymentMethodLabel: z.string().trim().min(1).max(60),
  items: z.array(receiptItemSchema).min(1).max(100),
  subtotalLabel: z.string().trim().min(1).max(60),
  discountLabel: z.string().trim().max(60).optional(),
  taxLabel: z.string().trim().max(60).optional(),
  totalLabel: z.string().trim().min(1).max(60),
  amountPaidLabel: z.string().trim().min(1).max(60),
  balanceDueLabel: z.string().trim().max(60).optional(),
  dueDate: z.string().trim().max(32).optional(),
  notes: z.string().trim().max(500).optional(),
  consentGranted: z.boolean(),
  attachPdf: z.boolean().optional(),
  language: z.string().trim().max(16).optional(),
  idempotencyKey: z.string().trim().max(160).optional(),
});

const sendDebtSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
  debtId: z.string().trim().min(1).max(128),
  kind: z.enum(['reminder', 'payment_confirmation']).default('reminder'),
  businessName: z.string().trim().min(1).max(120),
  debtorName: z.string().trim().min(1).max(120),
  customerPhone: z.string().trim().min(5).max(32),
  dialCode: z.string().trim().max(8).optional(),
  remainingBalanceLabel: z.string().trim().min(1).max(60),
  dueDate: z.string().trim().max(32).optional(),
  isOverdue: z.boolean().optional(),
  daysDelta: z.number().finite().optional(),
  invoiceNumber: z.string().trim().max(64).optional(),
  customNote: z.string().trim().max(240).optional(),
  amountPaidLabel: z.string().trim().max(60).optional(),
  isSettled: z.boolean().optional(),
  paymentDate: z.string().trim().max(32).optional(),
  paymentMethodLabel: z.string().trim().max(60).optional(),
  consentGranted: z.boolean(),
  language: z.string().trim().max(16).optional(),
  idempotencyKey: z.string().trim().max(160).optional(),
});

const sendInventorySchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
  businessName: z.string().trim().min(1).max(120),
  customerPhone: z.string().trim().min(5).max(32),
  dialCode: z.string().trim().max(8).optional(),
  recipientName: z.string().trim().max(120).optional(),
  title: z.string().trim().max(120).optional(),
  note: z.string().trim().max(240).optional(),
  relatedEntityId: z.string().trim().max(128).optional(),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(140),
        quantity: z.number().finite().min(0),
        unit: z.string().trim().max(32).optional(),
        priceLabel: z.string().trim().min(1).max(60),
      }),
    )
    .min(1)
    .max(60),
  consentGranted: z.boolean(),
  language: z.string().trim().max(16).optional(),
  idempotencyKey: z.string().trim().max(160).optional(),
});

const sendConnectMessageSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
  businessName: z.string().trim().max(120).optional(),
  conversationId: z.string().trim().max(160).optional(),
  customerPhone: z.string().trim().min(5).max(32),
  dialCode: z.string().trim().max(8).optional(),
  customerName: z.string().trim().max(120).optional(),
  text: z.string().trim().max(4096).optional(),
  mediaUrl: z.string().trim().max(1200).optional(),
  mediaType: z.enum(['document', 'image']).optional(),
  filename: z.string().trim().max(140).optional(),
  messageMode: z.enum(['auto', 'text', 'template']).optional(),
  consentGranted: z.boolean(),
  language: z.string().trim().max(16).optional(),
  idempotencyKey: z.string().trim().max(160).optional(),
});

const retryMessageSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
});

const optOutSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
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
  const variables = {
    WHATSAPP_ACCESS_TOKEN: Boolean(cfg.accessToken),
    WHATSAPP_PHONE_NUMBER_ID: Boolean(cfg.phoneNumberId),
    WHATSAPP_BUSINESS_ACCOUNT_ID: Boolean(cfg.businessAccountId),
    WHATSAPP_APP_SECRET: Boolean(cfg.appSecret),
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: Boolean(cfg.webhookVerifyToken),
  };

  const missingSendingVars: string[] = [];
  if (!variables.WHATSAPP_ACCESS_TOKEN) missingSendingVars.push('WHATSAPP_ACCESS_TOKEN');
  if (!variables.WHATSAPP_PHONE_NUMBER_ID) missingSendingVars.push('WHATSAPP_PHONE_NUMBER_ID');

  const missingWebhookVars: string[] = [];
  if (!variables.WHATSAPP_APP_SECRET) missingWebhookVars.push('WHATSAPP_APP_SECRET');
  if (!variables.WHATSAPP_WEBHOOK_VERIFY_TOKEN) missingWebhookVars.push('WHATSAPP_WEBHOOK_VERIFY_TOKEN');

  const missingVars: string[] = [];
  if (!variables.WHATSAPP_ACCESS_TOKEN) missingVars.push('WHATSAPP_ACCESS_TOKEN');
  if (!variables.WHATSAPP_PHONE_NUMBER_ID) missingVars.push('WHATSAPP_PHONE_NUMBER_ID');
  if (!variables.WHATSAPP_BUSINESS_ACCOUNT_ID) missingVars.push('WHATSAPP_BUSINESS_ACCOUNT_ID');
  if (!variables.WHATSAPP_APP_SECRET) missingVars.push('WHATSAPP_APP_SECRET');
  if (!variables.WHATSAPP_WEBHOOK_VERIFY_TOKEN) missingVars.push('WHATSAPP_WEBHOOK_VERIFY_TOKEN');

  const sendingConfigured = variables.WHATSAPP_ACCESS_TOKEN && variables.WHATSAPP_PHONE_NUMBER_ID;
  const generalMessagingEnabled = isWhatsAppGeneralMessagingEnabled();

  return {
    // Outgoing Meta Cloud API messaging requires only access token + phone number ID.
    configured: sendingConfigured,
    sendingConfigured,
    businessAccountConfigured: variables.WHATSAPP_BUSINESS_ACCOUNT_ID,
    webhookConfigured: variables.WHATSAPP_APP_SECRET && variables.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    webhookVerifyConfigured: variables.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    signatureVerificationConfigured: variables.WHATSAPP_APP_SECRET,
    apiVersion: cfg.apiVersion,
    missingVars,
    missingSendingVars,
    missingWebhookVars,
    webhookPath: '/api/whatsapp/webhook',
    trackingOnlyMode: !generalMessagingEnabled,
    generalMessagingEnabled,
    variables,
  };
}

export function isWhatsAppGeneralMessagingEnabled(
  envOverride?: Record<string, string | undefined>,
): boolean {
  const raw = (
    envOverride?.ENABLE_WHATSAPP_GENERAL_MESSAGING ??
    process.env.ENABLE_WHATSAPP_GENERAL_MESSAGING ??
    ''
  )
    .trim()
    .toLowerCase();
  return raw === 'true';
}

const TRACKING_ONLY_MILESTONES = new Set([
  'shipment_created',
  'picked_up',
  'in_transit',
  'at_hub',
  'out_for_delivery',
  'delivered',
  'delayed',
  'exception',
  'cancelled',
]);

function sendWhatsAppTrackingOnlyBlocked(res: Response, langInput?: unknown) {
  const langBase = String(langInput || 'en').trim().toLowerCase().split(/[-_]/)[0];
  const msg =
    langBase === 'sw'
      ? 'WhatsApp inatumika kwa muda kwa viungo vya ufuatiliaji wa mizigo (NEXORA TRACK) pekee. Arifa za biashara zinatumwa kupitia NEXORA na Push Notifications.'
      : langBase === 'fr'
        ? 'WhatsApp est temporairement réservé aux liens de suivi de colis (NEXORA TRACK). Les alertes métier sont envoyées via NEXORA et les notifications push.'
        : 'WhatsApp is temporarily restricted to NEXORA TRACK shipment tracking links only. Business summaries and alerts are delivered via NEXORA in-app and push notifications.';
  res.status(403).json({
    ok: false,
    sent: false,
    disabled: true,
    trackingOnlyMode: true,
    errorCode: 'WHATSAPP_TRACKING_ONLY_MODE',
    error: msg,
  });
}

function detectWhatsAppEnvCaseMismatches(): string[] {
  const expected = new Set([
    'WHATSAPP_ACCESS_TOKEN',
    'WHATSAPP_PHONE_NUMBER_ID',
    'WHATSAPP_BUSINESS_ACCOUNT_ID',
    'WHATSAPP_APP_SECRET',
    'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
  ]);
  const expectedLower = new Set([...expected].map((k) => k.toLowerCase()));
  const hints: string[] = [];
  for (const key of Object.keys(process.env)) {
    const trimmed = key.trim();
    if (!expected.has(trimmed) && expectedLower.has(trimmed.toLowerCase())) {
      hints.push(trimmed);
    }
  }
  return hints;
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
  scopeKey: string;
  recipientDigits: string;
  customKey?: string;
}): string {
  const seed = params.customKey
    ? `custom:${params.businessId}:${params.customKey}`
    : `${params.businessId}:${params.scopeKey}:${params.recipientDigits}`;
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

function isAllowedLogoUrl(rawUrl: string | undefined): rawUrl is string {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'res.cloudinary.com' ||
      host === 'firebasestorage.googleapis.com' ||
      host.endsWith('.googleusercontent.com')
    );
  } catch {
    return false;
  }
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
      requiredPerm?: WhatsAppModulePermission,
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

  const verifyBusinessAccess = async (
    authToken: string,
    uid: string,
    businessId: string,
    requiredPerm?: WhatsAppModulePermission,
  ) => {
    if (ctx.deps?.verifyBusinessAccess) {
      return ctx.deps.verifyBusinessAccess(
        ctx.firestoreBase,
        authToken,
        uid,
        businessId,
        requiredPerm,
      );
    }
    return ctx.verifyBusinessMemberPermission(
      ctx.firestoreBase,
      authToken,
      uid,
      businessId,
      requiredPerm,
      fetchImpl,
    );
  };

  const verifyFinanceOrSalesAccess = async (
    authToken: string,
    uid: string,
    businessId: string,
  ) => {
    const fin = await verifyBusinessAccess(authToken, uid, businessId, 'finance');
    if (fin.ok) return fin;
    const sales = await verifyBusinessAccess(authToken, uid, businessId, 'sales');
    if (sales.ok) return sales;
    return verifyBusinessAccess(authToken, uid, businessId, 'customers');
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
    if (!Array.isArray(rows)) return null;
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

  const loadConversationById = async (
    conversationId: string,
    authToken?: string | null,
  ): Promise<WhatsAppConversationRecord | null> => {
    if (ctx.deps?.getConversationById) {
      return ctx.deps.getConversationById(conversationId, authToken);
    }
    if (!authToken) return null;
    const res = await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_conversations/${encodeURIComponent(conversationId)}`,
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
    const decoded = ctx.decodeFirestoreFields(json.fields);
    return {
      ...(decoded as unknown as WhatsAppConversationRecord),
      id: String(decoded.id || conversationId),
    };
  };

  const upsertConversationRecord = async (
    record: WhatsAppConversationRecord,
    authToken?: string | null,
  ): Promise<void> => {
    if (ctx.deps?.upsertConversationRecord) {
      await ctx.deps.upsertConversationRecord(record, authToken);
      return;
    }
    if (!authToken) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_conversations/${encodeURIComponent(record.id)}`,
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

  const listConversationsByBusiness = async (
    businessId: string,
    authToken?: string | null,
  ): Promise<WhatsAppConversationRecord[]> => {
    if (ctx.deps?.listConversationsByBusiness) {
      return ctx.deps.listConversationsByBusiness(businessId, authToken);
    }
    if (!authToken) return [];
    const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'whatsapp_conversations' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'businessId' },
              op: 'EQUAL',
              value: { stringValue: businessId },
            },
          },
          limit: 100,
        },
      }),
    });
    if (!qRes.ok) return [];
    const rows = (await qRes.json().catch(() => [])) as Array<{
      document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
    }>;
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r) => r.document?.name && r.document?.fields)
      .map((r) => {
        const docId = r.document!.name!.split('/').pop() || '';
        const decoded = ctx.decodeFirestoreFields(r.document!.fields);
        return {
          ...(decoded as unknown as WhatsAppConversationRecord),
          id: String(decoded.id || docId),
        };
      })
      .sort((a, b) => (b.lastMessageAtIso || '').localeCompare(a.lastMessageAtIso || ''));
  };

  const findConversationsByPhoneHash = async (
    phoneHash: string,
    authToken?: string | null,
  ): Promise<WhatsAppConversationRecord[]> => {
    if (ctx.deps?.findConversationsByPhoneHash) {
      return ctx.deps.findConversationsByPhoneHash(phoneHash, authToken);
    }
    if (!authToken || !phoneHash) return [];
    const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'whatsapp_conversations' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'customerPhoneHash' },
              op: 'EQUAL',
              value: { stringValue: phoneHash },
            },
          },
          limit: 15,
        },
      }),
    });
    if (!qRes.ok) return [];
    const rows = (await qRes.json().catch(() => [])) as Array<{
      document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
    }>;
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r) => r.document?.name && r.document?.fields)
      .map((r) => {
        const docId = r.document!.name!.split('/').pop() || '';
        const decoded = ctx.decodeFirestoreFields(r.document!.fields);
        return {
          ...(decoded as unknown as WhatsAppConversationRecord),
          id: String(decoded.id || docId),
        };
      })
      .sort((a, b) => (b.lastMessageAtIso || '').localeCompare(a.lastMessageAtIso || ''));
  };

  const listMessagesForFilter = async (params: {
    businessId: string;
    relatedEntityType?: string;
    relatedEntityId?: string;
    conversationId?: string;
    shipmentId?: string;
    authToken?: string | null;
  }): Promise<WhatsAppMessageRecord[]> => {
    if (params.shipmentId && ctx.deps?.listMessagesByShipment) {
      return ctx.deps.listMessagesByShipment(
        params.shipmentId,
        params.businessId,
        params.authToken,
      );
    }
    if (ctx.deps?.listMessagesByEntity) {
      return ctx.deps.listMessagesByEntity({
        businessId: params.businessId,
        relatedEntityType: params.relatedEntityType,
        relatedEntityId: params.relatedEntityId,
        conversationId: params.conversationId,
        authToken: params.authToken,
      });
    }
    if (!params.authToken) return [];
    const filters: Array<Record<string, unknown>> = [
      {
        fieldFilter: {
          field: { fieldPath: 'businessId' },
          op: 'EQUAL',
          value: { stringValue: params.businessId },
        },
      },
    ];
    if (params.shipmentId) {
      filters.push({
        fieldFilter: {
          field: { fieldPath: 'shipmentId' },
          op: 'EQUAL',
          value: { stringValue: params.shipmentId },
        },
      });
    } else if (params.conversationId) {
      filters.push({
        fieldFilter: {
          field: { fieldPath: 'conversationId' },
          op: 'EQUAL',
          value: { stringValue: params.conversationId },
        },
      });
    } else if (params.relatedEntityId) {
      filters.push({
        fieldFilter: {
          field: { fieldPath: 'relatedEntityId' },
          op: 'EQUAL',
          value: { stringValue: params.relatedEntityId },
        },
      });
    }
    const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.authToken}`,
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'whatsapp_messages' }],
          where:
            filters.length === 1
              ? filters[0]
              : {
                  compositeFilter: {
                    op: 'AND',
                    filters,
                  },
                },
          limit: 100,
        },
      }),
    });
    if (!qRes.ok) return [];
    const rows = (await qRes.json().catch(() => [])) as Array<{
      document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
    }>;
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r) => r.document?.name && r.document?.fields)
      .map((r) => {
        const docId = r.document!.name!.split('/').pop() || '';
        const decoded = ctx.decodeFirestoreFields(r.document!.fields);
        return {
          ...(decoded as unknown as WhatsAppMessageRecord),
          id: String(decoded.id || docId),
        };
      })
      .filter((msg) => {
        if (
          params.relatedEntityType &&
          msg.relatedEntityType &&
          msg.relatedEntityType !== params.relatedEntityType
        ) {
          return false;
        }
        return true;
      });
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

  const uploadMediaToWhatsAppCloud = async (params: {
    cfg: WhatsAppEnvConfig;
    bytes: Uint8Array;
    mimeType: string;
    filename: string;
  }): Promise<{ ok: true; mediaId: string } | { ok: false; error: string }> => {
    try {
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append(
        'file',
        new Blob([Buffer.from(params.bytes)], { type: params.mimeType }),
        params.filename,
      );
      const endpoint = `https://graph.facebook.com/${params.cfg.apiVersion}/${encodeURIComponent(
        params.cfg.phoneNumberId,
      )}/media`;
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.cfg.accessToken}`,
        },
        body: form,
      });
      const json = (await res.json().catch(() => ({}))) as {
        id?: string;
        error?: { message?: string };
      };
      if (!res.ok || !json.id) {
        return {
          ok: false,
          error: json.error?.message || `Media upload returned HTTP ${res.status}`,
        };
      }
      return { ok: true, mediaId: String(json.id) };
    } catch {
      return { ok: false, error: 'Failed to upload receipt PDF to Meta Cloud API.' };
    }
  };

  const fetchLogoBytesBestEffort = async (
    logoUrl?: string,
  ): Promise<{ bytes: Uint8Array; mimeType: string } | null> => {
    if (!isAllowedLogoUrl(logoUrl)) return null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      try {
        const res = await fetchImpl(logoUrl, { signal: controller.signal });
        if (!res.ok) return null;
        const ct = String(res.headers.get('content-type') || '').toLowerCase();
        if (!ct.includes('png') && !ct.includes('jpeg') && !ct.includes('jpg')) return null;
        const arr = new Uint8Array(await res.arrayBuffer());
        if (arr.byteLength === 0 || arr.byteLength > 1_500_000) return null;
        return { bytes: arr, mimeType: ct };
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return null;
    }
  };

  const syncConversationAfterMessage = async (params: {
    msg: WhatsAppMessageRecord;
    customerName?: string;
    previewText: string;
    optedOut?: boolean;
    lastInboundAtIso?: string;
    incrementUnread?: boolean;
    authToken?: string | null;
  }) => {
    if (!params.msg.conversationId) return;
    const existing = await loadConversationById(params.msg.conversationId, params.authToken);
    const nowIso = params.msg.updatedAtIso || new Date(nowFn()).toISOString();
    const record: WhatsAppConversationRecord = {
      id: params.msg.conversationId,
      businessId: params.msg.businessId,
      ownerId: params.msg.ownerId,
      customerPhoneE164: params.msg.recipientPhoneE164,
      customerPhoneHash: params.msg.recipientPhoneHash,
      customerName:
        (params.customerName && params.customerName.trim()) ||
        existing?.customerName ||
        maskPhoneForDisplay(params.msg.recipientPhoneE164),
      optedOut: params.optedOut !== undefined ? params.optedOut : Boolean(existing?.optedOut),
      ...(params.lastInboundAtIso || existing?.lastInboundAtIso
        ? { lastInboundAtIso: params.lastInboundAtIso || existing?.lastInboundAtIso }
        : {}),
      lastMessageAtIso: params.msg.createdAtIso || nowIso,
      lastMessagePreview: String(params.previewText || '').replace(/\s+/g, ' ').trim().slice(0, 140),
      lastDirection: params.msg.direction === 'inbound' ? 'inbound' : 'outbound',
      lastCategory: params.msg.category,
      lastStatus: params.msg.status,
      unreadCount: params.incrementUnread
        ? Math.max(1, Number(existing?.unreadCount || 0) + 1)
        : Number(existing?.unreadCount || 0),
      ...(existing?.linkedCustomerId ? { linkedCustomerId: existing.linkedCustomerId } : {}),
      updatedAtIso: nowIso,
    };
    await upsertConversationRecord(record, params.authToken);
  };

  const dispatchGenericWhatsAppPayload = async (params: {
    cfg: WhatsAppEnvConfig;
    authToken: string;
    callerUid: string;
    ownerId: string;
    businessId: string;
    category: WhatsAppMessageCategory;
    relatedEntityType: WhatsAppMessageRecord['relatedEntityType'];
    relatedEntityId: string;
    customerPhone: string;
    dialCode?: string;
    customerName?: string;
    consentGranted: boolean;
    idempotencyScopeKey: string;
    customIdempotencyKey?: string;
    messageType: WhatsAppMessageRecord['messageType'];
    templateName: string;
    bodyText?: string;
    mediaId?: string;
    mediaUrl?: string;
    mediaType?: WhatsAppMessageRecord['mediaType'];
    filename?: string;
    receiptNumber?: string;
    amountLabel?: string;
    withinServiceWindow: boolean;
    metaRequestBody: Record<string, unknown>;
    existingContactOpts?: { optedOut: boolean; lastInboundAtIso?: string };
    extraRecordFields?: Partial<WhatsAppMessageRecord>;
  }): Promise<{ httpStatus: number; body: Record<string, unknown>; record?: WhatsAppMessageRecord }> => {
    if (!params.consentGranted) {
      return {
        httpStatus: 400,
        body: {
          ok: false,
          sent: false,
          errorCode: 'CONSENT_REQUIRED',
          error: 'Explicit customer WhatsApp consent is required before sending.',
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
    const conversationId = buildWhatsAppConversationId(params.businessId, phoneHash);
    const contactId = buildContactDocId(params.businessId, digits);
    const globalContactId = buildContactDocId(undefined, digits);
    const [bizContact, globalContact] = params.existingContactOpts
      ? [null, null]
      : await Promise.all([
          loadContactRecord(contactId, params.authToken),
          loadContactRecord(globalContactId, params.authToken),
        ]);

    const optedOut = params.existingContactOpts
      ? params.existingContactOpts.optedOut
      : Boolean(bizContact?.optedOut || globalContact?.optedOut);

    const msgId = buildMessageIdempotencyId({
      businessId: params.businessId,
      scopeKey: params.idempotencyScopeKey,
      recipientDigits: digits,
      customKey: params.customIdempotencyKey,
    });

    if (optedOut) {
      return {
        httpStatus: 409,
        body: {
          ok: false,
          sent: false,
          optedOut: true,
          messageId: msgId,
          conversationId,
          status: 'opted_out_blocked',
          errorCode: 'RECIPIENT_OPTED_OUT',
          error: 'Recipient has opted out of WhatsApp updates (STOP).',
        },
      };
    }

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
          conversationId,
          wamid: existingMsg.wamid,
          status: existingMsg.status,
          templateName: existingMsg.templateName,
          withinServiceWindow: existingMsg.withinServiceWindow,
        },
        record: existingMsg,
      };
    }

    const cfgStatus = getWhatsAppConfigStatus(params.cfg);
    if (!cfgStatus.sendingConfigured) {
      return {
        httpStatus: 503,
        body: {
          ok: false,
          sent: false,
          unconfigured: true,
          errorCode: 'WHATSAPP_NOT_CONFIGURED',
          error: `WhatsApp Cloud API sending credentials are missing (${cfgStatus.missingSendingVars.join(', ')}).`,
          missingVars: cfgStatus.missingSendingVars,
        },
      };
    }

    const nowIso = new Date(nowFn()).toISOString();
    const endpoint = `https://graph.facebook.com/${params.cfg.apiVersion}/${encodeURIComponent(
      params.cfg.phoneNumberId,
    )}/messages`;

    const buildRecord = (
      status: WhatsAppMessageRecord['status'],
      opts?: { wamid?: string; errorCode?: string; errorMessage?: string },
    ): WhatsAppMessageRecord => ({
      id: msgId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      category: params.category,
      direction: 'outbound',
      conversationId,
      relatedEntityType: params.relatedEntityType,
      relatedEntityId: params.relatedEntityId,
      ...(params.customerName ? { recipientName: params.customerName } : {}),
      recipientPhoneE164: e164,
      recipientPhoneHash: phoneHash,
      templateName: params.templateName,
      messageType: params.messageType,
      ...(params.bodyText ? { bodyText: params.bodyText.slice(0, 2000) } : {}),
      ...(params.mediaUrl ? { mediaUrl: params.mediaUrl } : {}),
      ...(params.mediaType ? { mediaType: params.mediaType } : {}),
      ...(params.mediaId ? { mediaId: params.mediaId } : {}),
      ...(params.filename ? { filename: params.filename } : {}),
      ...(params.receiptNumber ? { receiptNumber: params.receiptNumber } : {}),
      ...(params.amountLabel ? { amountLabel: params.amountLabel } : {}),
      ...(opts?.wamid ? { wamid: opts.wamid } : {}),
      status,
      consentGranted: true,
      withinServiceWindow: params.withinServiceWindow,
      sentByUid: params.callerUid,
      ...(opts?.errorCode ? { errorCode: opts.errorCode } : {}),
      ...(opts?.errorMessage ? { errorMessage: opts.errorMessage } : {}),
      ...(params.extraRecordFields || {}),
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    });

    let metaRes: globalThis.Response;
    try {
      metaRes = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.cfg.accessToken}`,
        },
        body: JSON.stringify(params.metaRequestBody),
      });
    } catch {
      const failRecord = buildRecord('failed', {
        errorCode: 'META_NETWORK_ERROR',
        errorMessage: 'Unable to reach Meta Graph API.',
      });
      await saveMessageRecord(failRecord, params.authToken);
      await syncConversationAfterMessage({
        msg: failRecord,
        customerName: params.customerName,
        previewText: params.bodyText || params.filename || params.templateName,
        lastInboundAtIso:
          params.existingContactOpts?.lastInboundAtIso ||
          bizContact?.lastInboundAtIso ||
          globalContact?.lastInboundAtIso,
        authToken: params.authToken,
      });
      return {
        httpStatus: 502,
        body: {
          ok: false,
          sent: false,
          messageId: msgId,
          conversationId,
          status: 'failed',
          errorCode: 'META_NETWORK_ERROR',
          error: 'Unable to reach Meta WhatsApp Cloud API.',
        },
        record: failRecord,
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
      const failRecord = buildRecord('failed', { errorCode: errCode, errorMessage: errMsg });
      await saveMessageRecord(failRecord, params.authToken);
      await syncConversationAfterMessage({
        msg: failRecord,
        customerName: params.customerName,
        previewText: params.bodyText || params.filename || params.templateName,
        lastInboundAtIso:
          params.existingContactOpts?.lastInboundAtIso ||
          bizContact?.lastInboundAtIso ||
          globalContact?.lastInboundAtIso,
        authToken: params.authToken,
      });
      return {
        httpStatus: metaRes.status >= 400 && metaRes.status < 500 ? metaRes.status : 502,
        body: {
          ok: false,
          sent: false,
          messageId: msgId,
          conversationId,
          status: 'failed',
          errorCode: errCode,
          error: errMsg,
        },
        record: failRecord,
      };
    }

    const wamid = String(metaJson.messages[0].id);
    const successRecord = buildRecord('sent', { wamid });
    await saveMessageRecord(successRecord, params.authToken);
    await syncConversationAfterMessage({
      msg: successRecord,
      customerName: params.customerName,
      previewText: params.bodyText || params.filename || params.templateName,
      lastInboundAtIso:
        params.existingContactOpts?.lastInboundAtIso ||
        bizContact?.lastInboundAtIso ||
        globalContact?.lastInboundAtIso,
      authToken: params.authToken,
    });

    return {
      httpStatus: 200,
      body: {
        ok: true,
        sent: true,
        messageId: msgId,
        conversationId,
        wamid,
        status: 'sent',
        templateName: successRecord.templateName,
        withinServiceWindow: params.withinServiceWindow,
        recipientMasked: maskPhoneForDisplay(e164),
      },
      record: successRecord,
    };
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
    const e164 = normalizeWhatsAppPhone(params.customerPhone, params.dialCode);
    const digits = formatWhatsAppPhoneDigits(params.customerPhone, params.dialCode);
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

    const contactId = buildContactDocId(params.businessId, digits);
    const globalContactId = buildContactDocId(undefined, digits);
    const [bizContact, globalContact] = await Promise.all([
      loadContactRecord(contactId, params.authToken),
      loadContactRecord(globalContactId, params.authToken),
    ]);
    const lastInboundIso = bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso;
    const within24h = isWithinCustomerServiceWindow(lastInboundIso, nowFn());
    const useFreeformText = params.messageMode === 'text' && within24h;

    const trackingUpper = String(params.shipment.trackingCode || '').trim().toUpperCase();
    const resolvedPublicUrl =
      params.publicUrl && /^https:\/\//i.test(params.publicUrl)
        ? params.publicUrl
        : `${params.cfg.appUrl}/track/${encodeURIComponent(trackingUpper)}`;
    const routeLabel =
      params.routeLabel || `${params.shipment.origin} -> ${params.shipment.destination}`;
    const previewBody = buildWhatsAppTrackingTextMessage({
      businessName: params.businessName,
      recipientName: params.recipientName || params.shipment.recipientName,
      trackingCode: trackingUpper,
      routeLabel,
      trackingUrl: resolvedPublicUrl,
      language: params.language,
    });
    const templateName = WHATSAPP_TEMPLATE_NAMES[params.milestone];
    const metaRequestBody = useFreeformText
      ? {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: digits,
          type: 'text',
          text: {
            preview_url: true,
            body: previewBody,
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

    const outcome = await dispatchGenericWhatsAppPayload({
      cfg: params.cfg,
      authToken: params.authToken,
      callerUid: params.callerUid,
      ownerId: params.ownerId,
      businessId: params.businessId,
      category: params.milestone === 'shipment_created' ? 'tracking_link' : 'tracking_milestone',
      relatedEntityType: 'shipment',
      relatedEntityId: params.shipment.id,
      customerPhone: params.customerPhone,
      dialCode: params.dialCode,
      customerName: params.recipientName || params.shipment.recipientName,
      consentGranted: params.consentGranted,
      idempotencyScopeKey: `${params.shipment.id}:${params.milestone}`,
      customIdempotencyKey: params.customIdempotencyKey,
      messageType: useFreeformText ? 'text' : 'template',
      templateName: useFreeformText ? 'freeform_24h_text' : templateName,
      bodyText: previewBody,
      withinServiceWindow: within24h,
      metaRequestBody,
      existingContactOpts: {
        optedOut: Boolean(bizContact?.optedOut || globalContact?.optedOut),
        lastInboundAtIso: lastInboundIso,
      },
      extraRecordFields: {
        shipmentId: params.shipment.id,
        trackingCode: trackingUpper,
        milestone: params.milestone,
        publicUrl: resolvedPublicUrl,
      },
    });
    return { httpStatus: outcome.httpStatus, body: outcome.body };
  };

  // 1. Safe server-side config readiness check (never returns tokens/secrets)
  app.get('/api/whatsapp/config', async (req, res) => {
    const caller = await requireVerifiedCaller(req, res);
    if (!caller) return;
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
    res.json(getWhatsAppConfigStatus(cfg));
  });

  // 1b. Secure server-side diagnostics (variable NAMES only, never values)
  app.get('/api/whatsapp/diagnostics', async (req, res) => {
    const caller = await requireVerifiedCaller(req, res);
    if (!caller) return;
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
    const status = getWhatsAppConfigStatus(cfg);
    res.json({
      ok: true,
      ...status,
      checkedAtIso: new Date(nowFn()).toISOString(),
      runtime: {
        isVercel: Boolean(process.env.VERCEL),
        vercelEnv: String(process.env.VERCEL_ENV || 'unknown'),
        nodeEnv: String(process.env.NODE_ENV || 'unknown'),
        region: String(process.env.VERCEL_REGION || 'unknown'),
      },
      caseMismatchHints: detectWhatsAppEnvCaseMismatches(),
    });
  });

  // 2. Live Meta Graph API connectivity test (verifies phone number ID + token)
  app.post('/api/whatsapp/test-connectivity', async (req, res) => {
    const caller = await requireVerifiedCaller(req, res);
    if (!caller) return;
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
    const status = getWhatsAppConfigStatus(cfg);
    if (!status.sendingConfigured) {
      res.status(503).json({
        ok: false,
        configured: false,
        sendingConfigured: false,
        webhookConfigured: status.webhookConfigured,
        missingVars: status.missingSendingVars,
        error: `Missing required sending variables: ${status.missingSendingVars.join(', ')}.`,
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
          configured: status.sendingConfigured,
          sendingConfigured: status.sendingConfigured,
          webhookConfigured: status.webhookConfigured,
          error: graphJson.error?.message || `Meta Graph API returned HTTP ${graphRes.status}.`,
        });
        return;
      }
      res.json({
        ok: true,
        configured: status.sendingConfigured,
        sendingConfigured: status.sendingConfigured,
        webhookConfigured: status.webhookConfigured,
        displayPhoneNumber: graphJson.display_phone_number,
        verifiedName: graphJson.verified_name,
        qualityRating: graphJson.quality_rating,
      });
    } catch {
      res.status(502).json({
        ok: false,
        configured: status.sendingConfigured,
        sendingConfigured: status.sendingConfigured,
        webhookConfigured: status.webhookConfigured,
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

      const accessCheck = await verifyBusinessAccess(
        caller.token,
        caller.account.uid,
        parsed.data.businessId,
        'logistics',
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
        const accessCheck = await verifyBusinessAccess(
          caller.token,
          caller.account.uid,
          parsed.data.businessId,
          'logistics',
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

  // 4b. Send Branded Business Receipt (PDF + formatted summary) via WhatsApp Cloud API
  app.post('/api/whatsapp/send-receipt', async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      if (!isWhatsAppGeneralMessagingEnabled(ctx.deps?.envOverride)) {
        sendWhatsAppTrackingOnlyBlocked(res, (req.body as { language?: string } | undefined)?.language);
        return;
      }
      const parsed = sendReceiptSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: 'INVALID_REQUEST',
          error: 'Valid sale receipt details, customerPhone, and consentGranted are required.',
        });
        return;
      }
      const d = parsed.data;
      const accessCheck = await verifyBusinessAccess(
        caller.token,
        caller.account.uid,
        d.businessId,
        'sales',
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

      const digits = formatWhatsAppPhoneDigits(d.customerPhone, d.dialCode);
      const e164 = normalizeWhatsAppPhone(d.customerPhone, d.dialCode);
      if (!digits || !e164) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: 'INVALID_WHATSAPP_PHONE',
          error: 'Valid customer WhatsApp phone number is required.',
        });
        return;
      }

      const contactId = buildContactDocId(d.businessId, digits);
      const globalContactId = buildContactDocId(undefined, digits);
      const [bizContact, globalContact] = await Promise.all([
        loadContactRecord(contactId, caller.token),
        loadContactRecord(globalContactId, caller.token),
      ]);
      const lastInboundIso = bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso;
      const within24h = isWithinCustomerServiceWindow(lastInboundIso, nowFn());
      const optedOut = Boolean(bizContact?.optedOut || globalContact?.optedOut);

      const summaryBody = buildWhatsAppReceiptTextMessage({
        businessName: d.businessName,
        receiptNumber: d.receiptNumber,
        customerName: d.customerName,
        customerPhone: e164,
        saleDate: d.saleDate,
        saleTimeLabel: d.saleDateTime,
        paymentStatus: d.paymentStatus,
        paymentMethodLabel: d.paymentMethodLabel,
        items: d.items,
        totalLabel: d.totalLabel,
        amountPaidLabel: d.amountPaidLabel,
        balanceDueLabel: d.balanceDueLabel,
        language: d.language,
      });

      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const cfgStatus = getWhatsAppConfigStatus(cfg);
      if (optedOut) {
        res.status(409).json({
          ok: false,
          sent: false,
          optedOut: true,
          status: 'opted_out_blocked',
          errorCode: 'RECIPIENT_OPTED_OUT',
          error: 'Customer has opted out of WhatsApp updates (STOP).',
        });
        return;
      }
      if (!cfgStatus.sendingConfigured) {
        res.status(503).json({
          ok: false,
          sent: false,
          unconfigured: true,
          errorCode: 'WHATSAPP_NOT_CONFIGURED',
          error: `WhatsApp Cloud API sending credentials are missing (${cfgStatus.missingSendingVars.join(', ')}).`,
          missingVars: cfgStatus.missingSendingVars,
        });
        return;
      }

      const safeFilename = `${d.receiptNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_Receipt.pdf`;
      let mediaId: string | undefined;
      if (within24h && d.attachPdf !== false) {
        const logoResult = await fetchLogoBytesBestEffort(d.businessLogoUrl);
        const pdfBytes = await generateBrandedReceiptPdf({
          businessName: d.businessName,
          businessSubtitle: d.businessSubtitle,
          businessPhone: d.businessPhone,
          businessLocation: d.businessLocation,
          logoBytes: logoResult?.bytes || null,
          logoMimeType: logoResult?.mimeType || null,
          receiptNumber: d.receiptNumber,
          saleDate: d.saleDate,
          saleDateTime: d.saleDateTime,
          timezone: d.timezone,
          customerName: d.customerName,
          customerPhone: e164,
          paymentStatus: d.paymentStatus,
          paymentMethodLabel: d.paymentMethodLabel,
          items: d.items,
          subtotalLabel: d.subtotalLabel,
          discountLabel: d.discountLabel,
          taxLabel: d.taxLabel,
          totalLabel: d.totalLabel,
          amountPaidLabel: d.amountPaidLabel,
          balanceDueLabel: d.balanceDueLabel,
          dueDate: d.dueDate,
          notes: d.notes,
          language: d.language,
        });
        const uploaded = await uploadMediaToWhatsAppCloud({
          cfg,
          bytes: pdfBytes,
          mimeType: 'application/pdf',
          filename: safeFilename,
        });
        if (uploaded.ok) {
          mediaId = uploaded.mediaId;
        }
      }

      const sendAsPdf = Boolean(within24h && mediaId);
      const useFreeText = Boolean(within24h && !sendAsPdf);
      const metaRequestBody = sendAsPdf
        ? {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: digits,
            type: 'document',
            document: {
              id: mediaId,
              filename: safeFilename,
              caption: summaryBody.slice(0, 1024),
            },
          }
        : useFreeText
          ? {
              messaging_product: 'whatsapp',
              recipient_type: 'individual',
              to: digits,
              type: 'text',
              text: { preview_url: false, body: summaryBody },
            }
          : buildWhatsAppBusinessTemplatePayload({
              templateKey: 'receipt',
              toDigits: digits,
              language: d.language,
              bodyParameters: [
                d.customerName,
                d.businessName,
                d.receiptNumber,
                d.totalLabel,
                d.paymentStatus.toUpperCase(),
              ],
            });

      const outcome = await dispatchGenericWhatsAppPayload({
        cfg,
        authToken: caller.token,
        callerUid: caller.account.uid,
        ownerId: accessCheck.ownerId,
        businessId: d.businessId,
        category: 'receipt',
        relatedEntityType: 'sale',
        relatedEntityId: d.saleId,
        customerPhone: d.customerPhone,
        dialCode: d.dialCode,
        customerName: d.customerName,
        consentGranted: d.consentGranted,
        idempotencyScopeKey: `receipt:${d.saleId}`,
        customIdempotencyKey: d.idempotencyKey,
        messageType: sendAsPdf ? 'document' : useFreeText ? 'text' : 'template',
        templateName: sendAsPdf
          ? 'freeform_24h_pdf_receipt'
          : useFreeText
            ? 'freeform_24h_text'
            : WHATSAPP_BUSINESS_TEMPLATE_NAMES.receipt,
        bodyText: summaryBody,
        mediaId,
        mediaType: sendAsPdf ? 'document' : undefined,
        filename: sendAsPdf ? safeFilename : undefined,
        receiptNumber: d.receiptNumber,
        amountLabel: d.totalLabel,
        withinServiceWindow: within24h,
        metaRequestBody,
        existingContactOpts: { optedOut, lastInboundAtIso: lastInboundIso },
      });

      res.status(outcome.httpStatus).json({
        ...outcome.body,
        pdfAttached: sendAsPdf,
      });
    } catch (err) {
      console.error('WhatsApp send-receipt error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({
        ok: false,
        sent: false,
        errorCode: 'WHATSAPP_SERVER_ERROR',
        error: 'Unable to send WhatsApp business receipt.',
      });
    }
  });

  // 4c. Send Automated/Manual Debt Reminder or Payment Confirmation via WhatsApp Cloud API
  app.post('/api/whatsapp/send-debt-reminder', async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      if (!isWhatsAppGeneralMessagingEnabled(ctx.deps?.envOverride)) {
        sendWhatsAppTrackingOnlyBlocked(res, (req.body as { language?: string } | undefined)?.language);
        return;
      }
      const parsed = sendDebtSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: 'INVALID_REQUEST',
          error: 'Valid debt details, customerPhone, and consentGranted are required.',
        });
        return;
      }
      const d = parsed.data;
      const accessCheck = await verifyFinanceOrSalesAccess(
        caller.token,
        caller.account.uid,
        d.businessId,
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

      const digits = formatWhatsAppPhoneDigits(d.customerPhone, d.dialCode);
      if (!digits) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: 'INVALID_WHATSAPP_PHONE',
          error: 'Valid customer WhatsApp phone number is required.',
        });
        return;
      }

      const contactId = buildContactDocId(d.businessId, digits);
      const globalContactId = buildContactDocId(undefined, digits);
      const [bizContact, globalContact] = await Promise.all([
        loadContactRecord(contactId, caller.token),
        loadContactRecord(globalContactId, caller.token),
      ]);
      const lastInboundIso = bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso;
      const within24h = isWithinCustomerServiceWindow(lastInboundIso, nowFn());
      const optedOut = Boolean(bizContact?.optedOut || globalContact?.optedOut);

      const isPaymentConfirm = d.kind === 'payment_confirmation';
      const todayYmd = new Date(nowFn()).toISOString().slice(0, 10);
      const bodyText = isPaymentConfirm
        ? buildWhatsAppDebtPaymentConfirmTextMessage({
            businessName: d.businessName,
            debtorName: d.debtorName,
            amountPaidLabel: d.amountPaidLabel || d.remainingBalanceLabel,
            remainingBalanceLabel: d.remainingBalanceLabel,
            isSettled: Boolean(d.isSettled),
            paymentDate: d.paymentDate || todayYmd,
            paymentMethodLabel: d.paymentMethodLabel,
            invoiceNumber: d.invoiceNumber,
            language: d.language,
          })
        : buildWhatsAppDebtReminderTextMessage({
            businessName: d.businessName,
            debtorName: d.debtorName,
            remainingBalanceLabel: d.remainingBalanceLabel,
            dueDate: d.dueDate || todayYmd,
            isOverdue: d.isOverdue,
            daysDelta: d.daysDelta,
            invoiceNumber: d.invoiceNumber,
            customNote: d.customNote,
            language: d.language,
          });

      const templateKey = isPaymentConfirm ? 'debt_payment_confirmation' : 'debt_reminder';
      const templateName = WHATSAPP_BUSINESS_TEMPLATE_NAMES[templateKey];
      const metaRequestBody = within24h
        ? {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: digits,
            type: 'text',
            text: { preview_url: false, body: bodyText },
          }
        : buildWhatsAppBusinessTemplatePayload({
            templateKey,
            toDigits: digits,
            language: d.language,
            bodyParameters: isPaymentConfirm
              ? [
                  d.debtorName,
                  d.businessName,
                  d.amountPaidLabel || d.remainingBalanceLabel,
                  d.remainingBalanceLabel,
                ]
              : [
                  d.debtorName,
                  d.businessName,
                  d.remainingBalanceLabel,
                  d.dueDate || todayYmd,
                ],
          });

      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const outcome = await dispatchGenericWhatsAppPayload({
        cfg,
        authToken: caller.token,
        callerUid: caller.account.uid,
        ownerId: accessCheck.ownerId,
        businessId: d.businessId,
        category: isPaymentConfirm ? 'debt_payment_confirmation' : 'debt_reminder',
        relatedEntityType: 'debt',
        relatedEntityId: d.debtId,
        customerPhone: d.customerPhone,
        dialCode: d.dialCode,
        customerName: d.debtorName,
        consentGranted: d.consentGranted,
        idempotencyScopeKey: isPaymentConfirm
          ? `debtpay:${d.debtId}:${todayYmd}:${d.amountPaidLabel || 'paid'}`
          : `debtrem:${d.debtId}:${todayYmd}`,
        customIdempotencyKey: d.idempotencyKey,
        messageType: within24h ? 'text' : 'template',
        templateName: within24h ? 'freeform_24h_text' : templateName,
        bodyText,
        amountLabel: isPaymentConfirm ? d.amountPaidLabel : d.remainingBalanceLabel,
        withinServiceWindow: within24h,
        metaRequestBody,
        existingContactOpts: { optedOut, lastInboundAtIso: lastInboundIso },
      });

      res.status(outcome.httpStatus).json(outcome.body);
    } catch (err) {
      console.error('WhatsApp send-debt-reminder error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({
        ok: false,
        sent: false,
        errorCode: 'WHATSAPP_SERVER_ERROR',
        error: 'Unable to send WhatsApp debt notification.',
      });
    }
  });

  // 4d. Send Inventory / Smart Scan Product List via WhatsApp Cloud API
  app.post('/api/whatsapp/send-inventory', async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      if (!isWhatsAppGeneralMessagingEnabled(ctx.deps?.envOverride)) {
        sendWhatsAppTrackingOnlyBlocked(res, (req.body as { language?: string } | undefined)?.language);
        return;
      }
      const parsed = sendInventorySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: 'INVALID_REQUEST',
          error: 'Valid inventory items, customerPhone, and consentGranted are required.',
        });
        return;
      }
      const d = parsed.data;
      const accessCheck = await verifyBusinessAccess(
        caller.token,
        caller.account.uid,
        d.businessId,
        'inventory',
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

      const digits = formatWhatsAppPhoneDigits(d.customerPhone, d.dialCode);
      if (!digits) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: 'INVALID_WHATSAPP_PHONE',
          error: 'Valid recipient WhatsApp phone number is required.',
        });
        return;
      }

      const contactId = buildContactDocId(d.businessId, digits);
      const globalContactId = buildContactDocId(undefined, digits);
      const [bizContact, globalContact] = await Promise.all([
        loadContactRecord(contactId, caller.token),
        loadContactRecord(globalContactId, caller.token),
      ]);
      const lastInboundIso = bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso;
      const within24h = isWithinCustomerServiceWindow(lastInboundIso, nowFn());
      const optedOut = Boolean(bizContact?.optedOut || globalContact?.optedOut);

      const bodyText = buildWhatsAppInventoryShareTextMessage({
        businessName: d.businessName,
        title: d.title,
        items: d.items,
        note: d.note,
        language: d.language,
      });

      const metaRequestBody = within24h
        ? {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: digits,
            type: 'text',
            text: { preview_url: false, body: bodyText },
          }
        : buildWhatsAppBusinessTemplatePayload({
            templateKey: 'inventory_share',
            toDigits: digits,
            language: d.language,
            bodyParameters: [
              d.recipientName || 'Customer',
              d.businessName,
              String(d.items.length),
              d.items
                .slice(0, 5)
                .map((it) => `${it.name} (${it.priceLabel})`)
                .join(', '),
            ],
          });

      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const outcome = await dispatchGenericWhatsAppPayload({
        cfg,
        authToken: caller.token,
        callerUid: caller.account.uid,
        ownerId: accessCheck.ownerId,
        businessId: d.businessId,
        category: 'inventory_share',
        relatedEntityType: 'inventory',
        relatedEntityId: d.relatedEntityId || `inv_${d.businessId}`,
        customerPhone: d.customerPhone,
        dialCode: d.dialCode,
        customerName: d.recipientName,
        consentGranted: d.consentGranted,
        idempotencyScopeKey: `inv:${d.relatedEntityId || sha256Hex(bodyText).slice(0, 12)}`,
        customIdempotencyKey: d.idempotencyKey,
        messageType: within24h ? 'text' : 'template',
        templateName: within24h ? 'freeform_24h_text' : WHATSAPP_BUSINESS_TEMPLATE_NAMES.inventory_share,
        bodyText,
        withinServiceWindow: within24h,
        metaRequestBody,
        existingContactOpts: { optedOut, lastInboundAtIso: lastInboundIso },
      });

      res.status(outcome.httpStatus).json(outcome.body);
    } catch (err) {
      console.error('WhatsApp send-inventory error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({
        ok: false,
        sent: false,
        errorCode: 'WHATSAPP_SERVER_ERROR',
        error: 'Unable to share inventory list via WhatsApp.',
      });
    }
  });

  // 4e. NEXORA CONNECT — List customer WhatsApp conversations scoped to business
  app.get('/api/whatsapp/conversations', async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const businessId = String(req.query.businessId || '').trim();
      if (!businessId || !BUSINESS_ID_REGEX.test(businessId)) {
        res.status(400).json({ error: 'Valid businessId is required.' });
        return;
      }
      const accessCheck = await verifyBusinessAccess(caller.token, caller.account.uid, businessId);
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }
      const conversations = await listConversationsByBusiness(businessId, caller.token);
      res.json({ conversations });
    } catch {
      res.status(500).json({ error: 'Unable to load WhatsApp conversations.' });
    }
  });

  // 4f. NEXORA CONNECT — Load messages for a WhatsApp conversation (+ mark read)
  app.get('/api/whatsapp/conversations/:conversationId/messages', async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const conversationId = String(req.params.conversationId || '').trim();
      const businessId = String(req.query.businessId || '').trim();
      if (!conversationId || !businessId || !BUSINESS_ID_REGEX.test(businessId)) {
        res.status(400).json({ error: 'conversationId and businessId are required.' });
        return;
      }
      const accessCheck = await verifyBusinessAccess(caller.token, caller.account.uid, businessId);
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }

      const conv = await loadConversationById(conversationId, caller.token);
      if (conv && conv.businessId !== businessId) {
        res.status(403).json({ error: 'Forbidden: Conversation belongs to another workspace.' });
        return;
      }

      const messages = (
        await listMessagesForFilter({
          businessId,
          conversationId,
          authToken: caller.token,
        })
      ).sort((a, b) => (a.createdAtIso || '').localeCompare(b.createdAtIso || ''));

      let resolvedConv = conv;
      if (conv && conv.unreadCount > 0 && req.query.markRead !== '0') {
        resolvedConv = {
          ...conv,
          unreadCount: 0,
          updatedAtIso: new Date(nowFn()).toISOString(),
        };
        await upsertConversationRecord(resolvedConv, caller.token);
      }

      res.json({
        conversation: resolvedConv,
        withinServiceWindow: isWithinCustomerServiceWindow(resolvedConv?.lastInboundAtIso, nowFn()),
        messages,
      });
    } catch {
      res.status(500).json({ error: 'Unable to load WhatsApp conversation messages.' });
    }
  });

  // 4g. NEXORA CONNECT — Send reply or media to customer WhatsApp thread
  app.post('/api/whatsapp/send-message', async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      if (!isWhatsAppGeneralMessagingEnabled(ctx.deps?.envOverride)) {
        sendWhatsAppTrackingOnlyBlocked(res, (req.body as { language?: string } | undefined)?.language);
        return;
      }
      const parsed = sendConnectMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: 'INVALID_REQUEST',
          error: 'Valid businessId, customerPhone, consentGranted, and message content are required.',
        });
        return;
      }
      const d = parsed.data;
      const langBase = String(d.language || 'en').trim().toLowerCase().split(/[-_]/)[0];
      const errLang: 'en' | 'sw' | 'fr' =
        langBase === 'sw' ? 'sw' : langBase === 'fr' ? 'fr' : 'en';

      const cleanText = (d.text || '').trim();
      const cleanMediaUrl = (d.mediaUrl || '').trim();
      const hasAttachment = cleanMediaUrl.length > 0;

      if (!cleanText && !hasAttachment) {
        const emptyMsg =
          errLang === 'sw'
            ? 'Tafadhali andika ujumbe au ambatanisha picha/hati inayokubalika kabla ya kutuma.'
            : errLang === 'fr'
              ? 'Veuillez saisir un message ou joindre une image/un document pris en charge avant d’envoyer.'
              : 'Message text or media attachment is required.';
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: 'EMPTY_MESSAGE',
          error: emptyMsg,
        });
        return;
      }

      let resolvedMediaType: 'image' | 'document' | undefined;
      if (hasAttachment) {
        let parsedMediaUrl: URL | null = null;
        try {
          parsedMediaUrl = new URL(cleanMediaUrl);
        } catch {
          parsedMediaUrl = null;
        }
        if (!parsedMediaUrl || parsedMediaUrl.protocol !== 'https:') {
          const urlErr =
            errLang === 'sw'
              ? 'Kiungo cha kiambatisho lazima kiwe HTTPS halali.'
              : errLang === 'fr'
                ? 'Le lien de la pièce jointe doit être une URL HTTPS publique valide.'
                : 'Attachment URL must be a valid public HTTPS link.';
          res.status(400).json({
            ok: false,
            sent: false,
            errorCode: 'INVALID_MEDIA_URL',
            error: urlErr,
          });
          return;
        }
        if (d.mediaType === 'image' || d.mediaType === 'document') {
          resolvedMediaType = d.mediaType;
        } else {
          const lowerPath = parsedMediaUrl.pathname.toLowerCase();
          resolvedMediaType = /\.(jpe?g|png)$/.test(lowerPath) ? 'image' : 'document';
        }
      }

      const accessCheck = await verifyBusinessAccess(caller.token, caller.account.uid, d.businessId);
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({
          ok: false,
          sent: false,
          errorCode: 'FORBIDDEN',
          error: accessCheck.error,
        });
        return;
      }

      const e164 = normalizeWhatsAppPhone(d.customerPhone, d.dialCode);
      const digits = formatWhatsAppPhoneDigits(d.customerPhone, d.dialCode);
      if (!e164 || !digits) {
        const phoneErr =
          errLang === 'sw'
            ? 'Namba sahihi ya WhatsApp ya mteja inahitajika.'
            : errLang === 'fr'
              ? 'Un numéro WhatsApp client valide est requis.'
              : 'Valid customer WhatsApp phone number is required.';
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: 'INVALID_WHATSAPP_PHONE',
          error: phoneErr,
        });
        return;
      }

      const phoneHash = sha256Hex(e164);
      const conversationId = d.conversationId || buildWhatsAppConversationId(d.businessId, phoneHash);
      const [conv, bizContact, globalContact] = await Promise.all([
        loadConversationById(conversationId, caller.token),
        loadContactRecord(buildContactDocId(d.businessId, digits), caller.token),
        loadContactRecord(buildContactDocId(undefined, digits), caller.token),
      ]);
      const lastInboundIso =
        conv?.lastInboundAtIso || bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso;
      const within24h = isWithinCustomerServiceWindow(lastInboundIso, nowFn());
      const optedOut = Boolean(bizContact?.optedOut || globalContact?.optedOut || conv?.optedOut);

      const mode = d.messageMode || 'auto';
      if (mode === 'text' && !within24h) {
        const windowErr =
          errLang === 'sw'
            ? 'Dirisha la saa 24 limefungwa. Tuma ujumbe wa kiolezo kilichoidhinishwa kuanzisha tena mazungumzo.'
            : errLang === 'fr'
              ? 'La fenêtre client de 24 h est fermée. Envoyez un modèle approuvé pour relancer la conversation.'
              : '24-hour customer service window has closed. Send a template update to re-open the conversation.';
        res.status(409).json({
          ok: false,
          sent: false,
          outsideServiceWindow: true,
          conversationId,
          errorCode: 'OUTSIDE_24H_WINDOW',
          error: windowErr,
        });
        return;
      }

      const useTemplate = mode === 'template' || (!within24h && mode === 'auto');
      let messageType: WhatsAppMessageRecord['messageType'] = 'text';
      let metaRequestBody: Record<string, unknown>;

      if (useTemplate) {
        messageType = 'template';
        const templateBodyText = cleanText || d.filename || 'New message from business';
        metaRequestBody = buildWhatsAppBusinessTemplatePayload({
          templateKey: 'connect_message',
          toDigits: digits,
          language: d.language,
          bodyParameters: [
            d.customerName || conv?.customerName || 'Customer',
            d.businessName || 'NEXORA MAX Business',
            templateBodyText,
          ],
        });
      } else if (hasAttachment && resolvedMediaType === 'image') {
        messageType = 'image';
        metaRequestBody = {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: digits,
          type: 'image',
          image: {
            link: cleanMediaUrl,
            ...(cleanText ? { caption: cleanText.slice(0, 1024) } : {}),
          },
        };
      } else if (hasAttachment && resolvedMediaType === 'document') {
        messageType = 'document';
        metaRequestBody = {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: digits,
          type: 'document',
          document: {
            link: cleanMediaUrl,
            ...(d.filename ? { filename: d.filename } : {}),
            ...(cleanText ? { caption: cleanText.slice(0, 1024) } : {}),
          },
        };
      } else {
        messageType = 'text';
        metaRequestBody = {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: digits,
          type: 'text',
          text: { preview_url: true, body: cleanText },
        };
      }

      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const outcome = await dispatchGenericWhatsAppPayload({
        cfg,
        authToken: caller.token,
        callerUid: caller.account.uid,
        ownerId: accessCheck.ownerId,
        businessId: d.businessId,
        category: 'connect_message',
        relatedEntityType: 'conversation',
        relatedEntityId: conversationId,
        customerPhone: e164,
        dialCode: d.dialCode,
        customerName: d.customerName || conv?.customerName,
        consentGranted: d.consentGranted,
        idempotencyScopeKey: `connect:${conversationId}:${nowFn()}:${sha256Hex(`${messageType}|${cleanText}|${cleanMediaUrl}`).slice(0, 12)}`,
        customIdempotencyKey: d.idempotencyKey,
        messageType,
        templateName: useTemplate ? WHATSAPP_BUSINESS_TEMPLATE_NAMES.connect_message : 'freeform_24h_text',
        bodyText: cleanText || (hasAttachment ? d.filename || '' : ''),
        ...(hasAttachment && resolvedMediaType
          ? {
              mediaUrl: cleanMediaUrl,
              mediaType: resolvedMediaType,
              ...(d.filename ? { filename: d.filename } : {}),
            }
          : {}),
        withinServiceWindow: within24h,
        metaRequestBody,
        existingContactOpts: { optedOut, lastInboundAtIso: lastInboundIso },
      });

      res.status(outcome.httpStatus).json({
        ...outcome.body,
        usedTemplate: useTemplate,
        outsideServiceWindow: !within24h,
      });
    } catch (err) {
      console.error('WhatsApp send-message error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({
        ok: false,
        sent: false,
        errorCode: 'WHATSAPP_SERVER_ERROR',
        error: 'Unable to send WhatsApp message.',
      });
    }
  });

  // 4h. Safe Retry for a previously failed WhatsApp dispatch
  app.post('/api/whatsapp/retry/:messageId', async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const messageId = String(req.params.messageId || '').trim();
      const parsed = retryMessageSchema.safeParse(req.body);
      if (!messageId || !parsed.success) {
        res.status(400).json({ ok: false, sent: false, errorCode: 'INVALID_REQUEST', error: 'messageId and businessId are required.' });
        return;
      }

      const accessCheck = await verifyBusinessAccess(
        caller.token,
        caller.account.uid,
        parsed.data.businessId,
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ ok: false, sent: false, errorCode: 'FORBIDDEN', error: accessCheck.error });
        return;
      }

      const existing = await loadMessageById(messageId, caller.token);
      if (!existing || existing.businessId !== parsed.data.businessId) {
        res.status(404).json({ ok: false, sent: false, errorCode: 'MESSAGE_NOT_FOUND', error: 'Message record not found.' });
        return;
      }
      if (
        !isWhatsAppGeneralMessagingEnabled(ctx.deps?.envOverride) &&
        !existing.shipmentId &&
        !TRACKING_ONLY_MILESTONES.has(String(existing.milestone || ''))
      ) {
        sendWhatsAppTrackingOnlyBlocked(
          res,
          (existing as { language?: string }).language,
        );
        return;
      }
      if (existing.status !== 'failed') {
        res.status(409).json({
          ok: false,
          sent: existing.status === 'sent' || existing.status === 'delivered' || existing.status === 'read',
          status: existing.status,
          errorCode: 'RETRY_NOT_ALLOWED',
          error: 'Only failed WhatsApp messages can be retried.',
        });
        return;
      }

      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const cfgStatus = getWhatsAppConfigStatus(cfg);
      if (!cfgStatus.sendingConfigured) {
        res.status(503).json({
          ok: false,
          sent: false,
          unconfigured: true,
          errorCode: 'WHATSAPP_NOT_CONFIGURED',
          error: `WhatsApp Cloud API sending credentials are missing (${cfgStatus.missingSendingVars.join(', ')}).`,
          missingVars: cfgStatus.missingSendingVars,
        });
        return;
      }

      const digits = formatWhatsAppPhoneDigits(existing.recipientPhoneE164);
      if (!digits) {
        res.status(400).json({ ok: false, sent: false, errorCode: 'INVALID_WHATSAPP_PHONE', error: 'Invalid recipient phone.' });
        return;
      }

      const [bizContact, globalContact] = await Promise.all([
        loadContactRecord(buildContactDocId(existing.businessId, digits), caller.token),
        loadContactRecord(buildContactDocId(undefined, digits), caller.token),
      ]);
      if (bizContact?.optedOut || globalContact?.optedOut) {
        res.status(409).json({
          ok: false,
          sent: false,
          optedOut: true,
          errorCode: 'RECIPIENT_OPTED_OUT',
          error: 'Recipient has opted out (STOP).',
        });
        return;
      }

      const within24h = isWithinCustomerServiceWindow(
        bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso,
        nowFn(),
      );
      const metaRequestBody = within24h && existing.bodyText
        ? {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: digits,
            type: 'text',
            text: { preview_url: Boolean(existing.publicUrl), body: existing.bodyText },
          }
        : buildWhatsAppBusinessTemplatePayload({
            templateKey:
              existing.category === 'receipt'
                ? 'receipt'
                : existing.category === 'debt_reminder'
                  ? 'debt_reminder'
                  : existing.category === 'debt_payment_confirmation'
                    ? 'debt_payment_confirmation'
                    : existing.category === 'inventory_share'
                      ? 'inventory_share'
                      : 'connect_message',
            toDigits: digits,
            bodyParameters: [
              existing.recipientName || 'Customer',
              existing.receiptNumber || existing.trackingCode || 'NEXORA MAX',
              existing.bodyText || existing.amountLabel || 'Update',
            ],
          });

      const endpoint = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(
        cfg.phoneNumberId,
      )}/messages`;
      const metaRes = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.accessToken}`,
        },
        body: JSON.stringify(metaRequestBody),
      });
      const metaJson = (await metaRes.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
        error?: { code?: number; message?: string };
      };
      const nowIso = new Date(nowFn()).toISOString();
      if (!metaRes.ok || !metaJson.messages?.[0]?.id) {
        const errCode = String(metaJson.error?.code || metaRes.status || 'META_API_ERROR');
        const errMsg = String(metaJson.error?.message || `Meta WhatsApp API returned HTTP ${metaRes.status}.`).slice(0, 300);
        await updateMessageStatus(
          existing.id,
          {
            status: 'failed',
            retryCount: Number(existing.retryCount || 0) + 1,
            errorCode: errCode,
            errorMessage: errMsg,
            updatedAtIso: nowIso,
          },
          caller.token,
        );
        res.status(metaRes.status >= 400 && metaRes.status < 500 ? metaRes.status : 502).json({
          ok: false,
          sent: false,
          messageId: existing.id,
          status: 'failed',
          errorCode: errCode,
          error: errMsg,
        });
        return;
      }

      const wamid = String(metaJson.messages[0].id);
      await updateMessageStatus(
        existing.id,
        {
          status: 'sent',
          wamid,
          retryCount: Number(existing.retryCount || 0) + 1,
          errorCode: '',
          errorMessage: '',
          updatedAtIso: nowIso,
        },
        caller.token,
      );
      if (existing.conversationId) {
        const conv = await loadConversationById(existing.conversationId, caller.token);
        if (conv) {
          await upsertConversationRecord({ ...conv, lastStatus: 'sent', updatedAtIso: nowIso }, caller.token);
        }
      }

      res.json({
        ok: true,
        sent: true,
        messageId: existing.id,
        wamid,
        status: 'sent',
      });
    } catch {
      res.status(500).json({ ok: false, sent: false, errorCode: 'WHATSAPP_SERVER_ERROR', error: 'Retry failed.' });
    }
  });

  // 4i. Generic entity status logs lookup (Sales receipts, Debts, Inventory, Tracking)
  app.get('/api/whatsapp/entity-status', async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const businessId = String(req.query.businessId || '').trim();
      const relatedEntityType = String(req.query.relatedEntityType || '').trim() || undefined;
      const relatedEntityId = String(req.query.relatedEntityId || '').trim() || undefined;
      if (!businessId || !BUSINESS_ID_REGEX.test(businessId)) {
        res.status(400).json({ error: 'Valid businessId is required.' });
        return;
      }
      const accessCheck = await verifyBusinessAccess(caller.token, caller.account.uid, businessId);
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }
      const messages = (
        await listMessagesForFilter({
          businessId,
          relatedEntityType,
          relatedEntityId,
          authToken: caller.token,
        })
      ).sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
      res.json({ messages });
    } catch {
      res.status(500).json({ error: 'Unable to fetch WhatsApp entity logs.' });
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

      const accessCheck = await verifyBusinessAccess(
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
      const accessCheck = await verifyBusinessAccess(
        caller.token,
        caller.account.uid,
        businessId,
        'logistics',
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }

      const messages = (
        await listMessagesForFilter({
          businessId,
          shipmentId,
          authToken: caller.token,
        })
      ).sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));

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
              contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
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
                image?: { caption?: string; id?: string; mime_type?: string };
                document?: { caption?: string; filename?: string; id?: string; mime_type?: string };
                button?: { text?: string };
                interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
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

          // Build profile name map from Meta contacts array
          const profileNameByDigits = new Map<string, string>();
          for (const c of value.contacts || []) {
            const digits = String(c.wa_id || '').replace(/\D/g, '');
            const nm = String(c.profile?.name || '').trim();
            if (digits && nm) profileNameByDigits.set(digits, nm);
          }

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
              if (existingMsg.conversationId) {
                const conv = await loadConversationById(existingMsg.conversationId, adminToken);
                if (conv) {
                  await upsertConversationRecord(
                    { ...conv, lastStatus: mappedStatus, updatedAtIso: new Date(nowFn()).toISOString() },
                    adminToken,
                  );
                }
              }
            }

            await markWebhookProcessed(
              eventId,
              { kind: 'status', wamid, status: rawStatus },
              adminToken,
            );
            processedCount += 1;
          }

          // B. Handle inbound messages (24h service window + STOP/START opt-out/opt-in + NEXORA CONNECT inbox)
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
            const phoneHash = sha256Hex(e164);
            const nowIso = inbound.timestamp
              ? new Date(Number(inbound.timestamp) * 1000 || nowFn()).toISOString()
              : new Date(nowFn()).toISOString();

            const rawType = String(inbound.type || 'text').toLowerCase();
            const textBody =
              inbound.text?.body ||
              inbound.image?.caption ||
              inbound.document?.caption ||
              inbound.button?.text ||
              inbound.interactive?.button_reply?.title ||
              inbound.interactive?.list_reply?.title ||
              (rawType === 'image'
                ? '[Image received]'
                : rawType === 'document'
                  ? `[Document: ${inbound.document?.filename || 'file'}]`
                  : rawType === 'audio'
                    ? '[Voice message]'
                    : `[${rawType}]`);

            const isOptOut = detectWhatsAppOptOutKeyword(textBody);
            const isOptIn = detectWhatsAppOptInKeyword(textBody);
            const senderDisplay = profileNameByDigits.get(fromDigits);

            const globalContactId = buildContactDocId(undefined, fromDigits);
            const existingGlobal = await loadContactRecord(globalContactId, adminToken);
            const updatedContact: WhatsAppContactRecord = {
              id: globalContactId,
              phoneE164: e164,
              phoneHash,
              ...(senderDisplay ? { customerName: senderDisplay } : {}),
              optedOut: isOptOut ? true : isOptIn ? false : Boolean(existingGlobal?.optedOut),
              ...(isOptOut ? { optedOutAtIso: nowIso, optedOutReason: 'Customer replied STOP' } : {}),
              lastInboundAtIso: nowIso,
              updatedAtIso: new Date(nowFn()).toISOString(),
            };
            await upsertContactRecord(updatedContact, adminToken);

            // Scope inbound customer reply cleanly into existing business conversation(s) matching this customer
            const matchingConvs = await findConversationsByPhoneHash(phoneHash, adminToken);
            for (const conv of matchingConvs) {
              const inboundMsgId = `wamsg_${sha256Hex(`in:${conv.id}:${inboundId || nowIso}`).slice(0, 32)}`;
              const inboundMsg: WhatsAppMessageRecord = {
                id: inboundMsgId,
                businessId: conv.businessId,
                ownerId: conv.ownerId,
                category: 'inbound',
                direction: 'inbound',
                conversationId: conv.id,
                relatedEntityType: 'conversation',
                relatedEntityId: conv.id,
                recipientName: senderDisplay || conv.customerName,
                recipientPhoneE164: e164,
                recipientPhoneHash: phoneHash,
                templateName: 'inbound_customer_message',
                messageType:
                  rawType === 'image' ? 'image' : rawType === 'document' ? 'document' : 'text',
                bodyText: textBody.slice(0, 2000),
                ...(inbound.document?.filename ? { filename: inbound.document.filename } : {}),
                ...(inboundId ? { wamid: inboundId } : {}),
                status: 'delivered',
                consentGranted: !updatedContact.optedOut,
                withinServiceWindow: true,
                sentByUid: 'whatsapp_customer',
                createdAtIso: nowIso,
                updatedAtIso: new Date(nowFn()).toISOString(),
              };
              await saveMessageRecord(inboundMsg, adminToken);
              await syncConversationAfterMessage({
                msg: inboundMsg,
                customerName: senderDisplay || conv.customerName,
                previewText: textBody,
                optedOut: updatedContact.optedOut,
                lastInboundAtIso: nowIso,
                incrementUnread: true,
                authToken: adminToken,
              });
            }

            await markWebhookProcessed(
              eventId,
              {
                kind: 'inbound',
                phoneHash,
                optedOut: updatedContact.optedOut,
                conversationsMatched: matchingConvs.length,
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
