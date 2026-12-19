/**
 * NEXORA MAX — Unified WhatsApp & SMS Communication API Routes
 *
 * Central server-side orchestrator supporting:
 *  - whatsapp_only
 *  - sms_only
 *  - whatsapp_first_sms_fallback
 *  - both
 *
 * Reuses the existing Meta WhatsApp Cloud API credentials & collections
 * (whatsapp_messages, whatsapp_conversations, whatsapp_contacts) and integrates
 * real SMS gateway adapters (Beem Africa, Africa's Talking, Twilio).
 *
 * Zero mock delivery statuses. All credentials remain strictly server-side.
 */

import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  buildCommunicationIdempotencyKey,
  checkRecipientConsentForChannel,
  computeCommunicationStats,
  detectSmsOptInKeyword,
  detectSmsOptOutKeyword,
  estimateSmsSegments,
  formatCommunicationPhoneDigits,
  isPromotionalCategory,
  maskCommunicationPhone,
  normalizeCommunicationPhone,
  resolveChannelPlan,
  sanitizeSmsText,
  shouldFallbackToSms,
} from '../shared/communicationEngine.js';
import {
  buildWhatsAppConversationId,
  isWithinCustomerServiceWindow,
  WHATSAPP_TEMPLATE_NAMES,
} from '../shared/whatsappEngine.js';
import { SlidingWindowRateLimiter } from './_securityMiddleware.js';
import {
  checkSmsProviderConnectivity,
  dispatchSmsViaProvider,
  getSmsConfigStatus,
  resolveSmsEnvConfig,
  verifySmsWebhookAuth,
  type SmsEnvConfig,
} from './_smsGateway.js';
import {
  getWhatsAppConfigStatus,
  resolveWhatsAppEnvConfig,
  type WhatsAppEnvConfig,
} from './_whatsappRoutes.js';
import type {
  BusinessCommunicationSettings,
  CommunicationCategory,
  CommunicationChannel,
  CommunicationConfigStatus,
  CommunicationDeliveryMode,
  CommunicationMessageRecord,
  CustomerCommunicationPreference,
  WhatsAppContactRecord,
  WhatsAppConversationRecord,
  WhatsAppMessageRecord,
} from '../src/types/domain.js';

type CommModulePermission =
  | 'sales'
  | 'inventory'
  | 'finance'
  | 'customers'
  | 'reports'
  | 'logistics'
  | 'settings'
  | 'ai';

export interface VerifiedCommAccount {
  uid: string;
  email: string;
  emailVerified: boolean;
  disabled?: boolean;
}

export interface CommunicationGatewayDeps {
  fetchFn?: typeof fetch;
  nowMs?: () => number;
  smsEnv?: Partial<SmsEnvConfig>;
  whatsappEnv?: Partial<WhatsAppEnvConfig>;
  /** Feature flag to re-enable SMS channel (defaults to false; WhatsApp is sole active channel). */
  smsEnabled?: boolean;
  verifyToken?: (token: string) => Promise<VerifiedCommAccount | null>;
  verifyBusinessAccess?: (
    firestoreBase: string,
    token: string,
    uid: string,
    businessId: string,
    requiredPerm?: CommModulePermission,
  ) => Promise<
    { ok: true; ownerId: string; isOwner: boolean } | { ok: false; status: number; error: string }
  >;
  getServiceAccessToken?: () => Promise<string | null>;
  // Optional storage overrides for isolated unit/integration tests
  saveLogRecord?: (record: CommunicationMessageRecord, token?: string | null) => Promise<void>;
  getLogById?: (id: string, token?: string | null) => Promise<CommunicationMessageRecord | null>;
  findLogByIdempotencyKey?: (
    businessId: string,
    key: string,
    token?: string | null,
  ) => Promise<CommunicationMessageRecord | null>;
  findLogByProviderMessageId?: (
    providerMessageId: string,
    token?: string | null,
  ) => Promise<CommunicationMessageRecord | null>;
  listLogsByBusiness?: (businessId: string, token?: string | null) => Promise<CommunicationMessageRecord[]>;
  updateLogById?: (
    id: string,
    updates: Partial<CommunicationMessageRecord>,
    token?: string | null,
  ) => Promise<void>;
  getPreferenceById?: (id: string, token?: string | null) => Promise<CustomerCommunicationPreference | null>;
  savePreference?: (record: CustomerCommunicationPreference, token?: string | null) => Promise<void>;
  listPreferencesByBusiness?: (
    businessId: string,
    token?: string | null,
  ) => Promise<CustomerCommunicationPreference[]>;
  getSettingsByBusiness?: (
    businessId: string,
    token?: string | null,
  ) => Promise<BusinessCommunicationSettings | null>;
  saveSettings?: (record: BusinessCommunicationSettings, token?: string | null) => Promise<void>;
  hasWebhookEvent?: (eventId: string, token?: string | null) => Promise<boolean>;
  markWebhookEvent?: (eventId: string, token?: string | null) => Promise<void>;
  getLegacyWaContact?: (id: string, token?: string | null) => Promise<WhatsAppContactRecord | null>;
  saveWaMessage?: (record: WhatsAppMessageRecord, token?: string | null) => Promise<void>;
  upsertWaConversation?: (record: WhatsAppConversationRecord, token?: string | null) => Promise<void>;
}

const VALID_CATEGORIES = new Set<CommunicationCategory>([
  'sale_receipt',
  'receipt_correction',
  'payment_confirmation',
  'debt_created',
  'debt_reminder',
  'debt_payment_confirmation',
  'inventory_share',
  'scan_orodha_share',
  'marketplace_order_new',
  'marketplace_order_status',
  'tracking_link',
  'tracking_milestone',
  'connect_message',
  'new_customer',
  'business_announcement',
  'promotional_update',
  'business_event',
]);

const VALID_MODES = new Set<CommunicationDeliveryMode>([
  'whatsapp_only',
  'sms_only',
  'whatsapp_first_sms_fallback',
  'both',
]);

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function buildPrefDocId(businessId: string, phoneHash: string): string {
  return `${businessId}_${phoneHash.slice(0, 24)}`.replace(/[^A-Za-z0-9_-]/g, '_');
}

function buildContactDocId(businessId: string | undefined, digits: string): string {
  const hash = sha256Hex(digits).slice(0, 24);
  return businessId ? `biz_${businessId}_${hash}` : `global_${hash}`;
}

function encodeFsValue(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && (value as { __serverTimestamp?: boolean }).__serverTimestamp) {
    return { stringValue: new Date().toISOString() };
  }
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((v) => encodeFsValue(v)) } };
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = encodeFsValue(v);
    }
    return { mapValue: { fields: out } };
  }
  return { stringValue: String(value) };
}

function encodeFsFields(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = encodeFsValue(v);
  }
  return out;
}

function mapWaTemplateName(category: CommunicationCategory): string {
  if (category === 'tracking_link' || category === 'tracking_milestone') {
    return WHATSAPP_TEMPLATE_NAMES.shipment_created;
  }
  if (category === 'sale_receipt' || category === 'receipt_correction' || category === 'payment_confirmation') {
    return 'nexora_sales_receipt';
  }
  if (category === 'debt_created' || category === 'debt_reminder') {
    return 'nexora_debt_reminder';
  }
  if (category === 'debt_payment_confirmation') {
    return 'nexora_debt_payment_confirm';
  }
  return 'nexora_business_alert';
}

function mapTwilioOrGenericDlrStatus(raw: string): CommunicationMessageRecord['status'] | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'delivered' || s === 'delivrd' || s === 'success') return 'delivered';
  if (s === 'read') return 'read';
  if (s === 'sent' || s === 'submitted' || s === 'accepted' || s === 'buffered') return 'sent';
  if (s === 'queued' || s === 'pending' || s === 'sending') return 'queued';
  if (s === 'failed' || s === 'undelivered' || s === 'rejected' || s === 'expired' || s === 'error') {
    return 'failed';
  }
  return null;
}

export function registerCommunicationRoutes(
  app: Express,
  ctx: {
    firestoreBase: string;
    verifyFirebaseIdToken: (token: string) => Promise<VerifiedCommAccount | null>;
    verifyBusinessMemberPermission: (
      firestoreBase: string,
      token: string,
      uid: string,
      businessId: string,
      requiredPerm?: CommModulePermission,
      fetchImpl?: typeof fetch,
    ) => Promise<
      { ok: true; ownerId: string; isOwner: boolean } | { ok: false; status: number; error: string }
    >;
    decodeFirestoreFields: (
      fields: Record<string, Record<string, unknown>> | undefined,
    ) => Record<string, unknown>;
    mintAdminAccessToken: () => Promise<string | null>;
    deps?: CommunicationGatewayDeps;
  },
): void {
  const fetchImpl = ctx.deps?.fetchFn ?? fetch;
  const nowFn = () => (ctx.deps?.nowMs ? ctx.deps.nowMs() : Date.now());
  const isSmsEnabled = () =>
    typeof ctx.deps?.smsEnabled === 'boolean'
      ? ctx.deps.smsEnabled
      : process.env.ENABLE_SMS_CHANNEL === 'true';

  const sendRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: 60,
    prefix: 'comm-send',
  });
  const webhookRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: 240,
    prefix: 'sms-webhook',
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
    requiredPerm?: CommModulePermission,
  ) => {
    if (ctx.deps?.verifyBusinessAccess) {
      return ctx.deps.verifyBusinessAccess(ctx.firestoreBase, authToken, uid, businessId, requiredPerm);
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

  const verifyCommAccess = async (authToken: string, uid: string, businessId: string) => {
    const candidates: CommModulePermission[] = ['sales', 'customers', 'finance', 'inventory', 'logistics', 'settings', 'reports'];
    for (const perm of candidates) {
      const check = await verifyBusinessAccess(authToken, uid, businessId, perm);
      if (check.ok) return check;
    }
    return verifyBusinessAccess(authToken, uid, businessId, 'settings');
  };

  const getAdminToken = async (fallback?: string): Promise<string | null> => {
    if (ctx.deps?.getServiceAccessToken) {
      const t = await ctx.deps.getServiceAccessToken();
      if (t) return t;
    }
    try {
      const t = await ctx.mintAdminAccessToken();
      if (t) return t;
    } catch {
      // ignore and fall back
    }
    return fallback || null;
  };

  // Firestore helpers
  const saveLog = async (record: CommunicationMessageRecord, token?: string | null) => {
    if (ctx.deps?.saveLogRecord) {
      await ctx.deps.saveLogRecord(record, token);
      return;
    }
    if (!token) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_logs/${encodeURIComponent(record.id)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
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

  const updateLog = async (
    id: string,
    updates: Partial<CommunicationMessageRecord>,
    token?: string | null,
  ) => {
    if (ctx.deps?.updateLogById) {
      await ctx.deps.updateLogById(id, updates, token);
      return;
    }
    if (!token) return;
    const keys = Object.keys(updates).filter(
      (k) => (updates as Record<string, unknown>)[k] !== undefined,
    );
    const mask = [...keys, 'updatedAt']
      .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
      .join('&');
    await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_logs/${encodeURIComponent(id)}?${mask}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          fields: encodeFsFields({ ...updates, updatedAt: { __serverTimestamp: true } }),
        }),
      },
    );
  };

  const getLogById = async (
    id: string,
    token?: string | null,
  ): Promise<CommunicationMessageRecord | null> => {
    if (ctx.deps?.getLogById) return ctx.deps.getLogById(id, token);
    if (!token) return null;
    const r = await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_logs/${encodeURIComponent(id)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!r.ok) return null;
    const json = (await r.json().catch(() => null)) as {
      fields?: Record<string, Record<string, unknown>>;
    } | null;
    if (!json?.fields) return null;
    const decoded = ctx.decodeFirestoreFields(json.fields);
    return { ...(decoded as unknown as CommunicationMessageRecord), id: String(decoded.id || id) };
  };

  const findLogByIdempotencyKey = async (
    businessId: string,
    key: string,
    token?: string | null,
  ): Promise<CommunicationMessageRecord | null> => {
    if (ctx.deps?.findLogByIdempotencyKey) {
      return ctx.deps.findLogByIdempotencyKey(businessId, key, token);
    }
    if (!token) return null;
    const r = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'communication_logs' }],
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
                    field: { fieldPath: 'idempotencyKey' },
                    op: 'EQUAL',
                    value: { stringValue: key },
                  },
                },
              ],
            },
          },
          limit: 1,
        },
      }),
    });
    if (!r.ok) return null;
    const rows = (await r.json().catch(() => [])) as Array<{
      document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
    }>;
    const hit = rows.find((row) => row.document?.fields);
    if (!hit?.document?.fields) return null;
    const docId = hit.document.name?.split('/').pop() || '';
    const decoded = ctx.decodeFirestoreFields(hit.document.fields);
    return { ...(decoded as unknown as CommunicationMessageRecord), id: String(decoded.id || docId) };
  };

  const findLogByProviderMessageId = async (
    providerMessageId: string,
    token?: string | null,
  ): Promise<CommunicationMessageRecord | null> => {
    if (ctx.deps?.findLogByProviderMessageId) {
      return ctx.deps.findLogByProviderMessageId(providerMessageId, token);
    }
    if (!token) return null;
    const r = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'communication_logs' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'providerMessageId' },
              op: 'EQUAL',
              value: { stringValue: providerMessageId },
            },
          },
          limit: 1,
        },
      }),
    });
    if (!r.ok) return null;
    const rows = (await r.json().catch(() => [])) as Array<{
      document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
    }>;
    const hit = rows.find((row) => row.document?.fields);
    if (!hit?.document?.fields) return null;
    const docId = hit.document.name?.split('/').pop() || '';
    const decoded = ctx.decodeFirestoreFields(hit.document.fields);
    return { ...(decoded as unknown as CommunicationMessageRecord), id: String(decoded.id || docId) };
  };

  const listLogsByBusiness = async (
    businessId: string,
    token?: string | null,
  ): Promise<CommunicationMessageRecord[]> => {
    if (ctx.deps?.listLogsByBusiness) return ctx.deps.listLogsByBusiness(businessId, token);
    if (!token) return [];
    const r = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'communication_logs' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'businessId' },
              op: 'EQUAL',
              value: { stringValue: businessId },
            },
          },
          limit: 500,
        },
      }),
    });
    if (!r.ok) return [];
    const rows = (await r.json().catch(() => [])) as Array<{
      document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
    }>;
    return rows
      .filter((row) => row.document?.fields)
      .map((row) => {
        const docId = row.document!.name?.split('/').pop() || '';
        const decoded = ctx.decodeFirestoreFields(row.document!.fields);
        return {
          ...(decoded as unknown as CommunicationMessageRecord),
          id: String(decoded.id || docId),
        };
      })
      .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
  };

  const getPreference = async (
    id: string,
    token?: string | null,
  ): Promise<CustomerCommunicationPreference | null> => {
    if (ctx.deps?.getPreferenceById) return ctx.deps.getPreferenceById(id, token);
    if (!token) return null;
    const r = await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_preferences/${encodeURIComponent(id)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!r.ok) return null;
    const json = (await r.json().catch(() => null)) as {
      fields?: Record<string, Record<string, unknown>>;
    } | null;
    if (!json?.fields) return null;
    const decoded = ctx.decodeFirestoreFields(json.fields);
    return {
      ...(decoded as unknown as CustomerCommunicationPreference),
      id: String(decoded.id || id),
    };
  };

  const savePreference = async (
    record: CustomerCommunicationPreference,
    token?: string | null,
  ) => {
    if (ctx.deps?.savePreference) {
      await ctx.deps.savePreference(record, token);
      return;
    }
    if (!token) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_preferences/${encodeURIComponent(record.id)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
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

  const listPreferences = async (
    businessId: string,
    token?: string | null,
  ): Promise<CustomerCommunicationPreference[]> => {
    if (ctx.deps?.listPreferencesByBusiness) {
      return ctx.deps.listPreferencesByBusiness(businessId, token);
    }
    if (!token) return [];
    const r = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'communication_preferences' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'businessId' },
              op: 'EQUAL',
              value: { stringValue: businessId },
            },
          },
          limit: 300,
        },
      }),
    });
    if (!r.ok) return [];
    const rows = (await r.json().catch(() => [])) as Array<{
      document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
    }>;
    return rows
      .filter((row) => row.document?.fields)
      .map((row) => {
        const docId = row.document!.name?.split('/').pop() || '';
        const decoded = ctx.decodeFirestoreFields(row.document!.fields);
        return {
          ...(decoded as unknown as CustomerCommunicationPreference),
          id: String(decoded.id || docId),
        };
      })
      .sort((a, b) => (b.updatedAtIso || '').localeCompare(a.updatedAtIso || ''));
  };

  const getSettings = async (
    businessId: string,
    token?: string | null,
  ): Promise<BusinessCommunicationSettings | null> => {
    if (ctx.deps?.getSettingsByBusiness) return ctx.deps.getSettingsByBusiness(businessId, token);
    if (!token) return null;
    const r = await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_settings/${encodeURIComponent(businessId)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!r.ok) return null;
    const json = (await r.json().catch(() => null)) as {
      fields?: Record<string, Record<string, unknown>>;
    } | null;
    if (!json?.fields) return null;
    const decoded = ctx.decodeFirestoreFields(json.fields);
    return {
      ...(decoded as unknown as BusinessCommunicationSettings),
      id: String(decoded.id || businessId),
    };
  };

  const saveSettings = async (record: BusinessCommunicationSettings, token?: string | null) => {
    if (ctx.deps?.saveSettings) {
      await ctx.deps.saveSettings(record, token);
      return;
    }
    if (!token) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_settings/${encodeURIComponent(record.businessId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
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

  const getLegacyWaContact = async (
    id: string,
    token?: string | null,
  ): Promise<WhatsAppContactRecord | null> => {
    if (ctx.deps?.getLegacyWaContact) return ctx.deps.getLegacyWaContact(id, token);
    if (!token) return null;
    const r = await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_contacts/${encodeURIComponent(id)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!r.ok) return null;
    const json = (await r.json().catch(() => null)) as {
      fields?: Record<string, Record<string, unknown>>;
    } | null;
    if (!json?.fields) return null;
    return {
      ...(ctx.decodeFirestoreFields(json.fields) as unknown as WhatsAppContactRecord),
      id,
    };
  };

  const syncWhatsAppThread = async (
    msg: WhatsAppMessageRecord,
    conv: WhatsAppConversationRecord,
    token?: string | null,
  ) => {
    if (ctx.deps?.saveWaMessage) await ctx.deps.saveWaMessage(msg, token);
    else if (token) {
      await fetchImpl(
        `${ctx.firestoreBase}/documents/whatsapp_messages/${encodeURIComponent(msg.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            fields: encodeFsFields({
              ...msg,
              createdAt: { __serverTimestamp: true },
              updatedAt: { __serverTimestamp: true },
            }),
          }),
        },
      ).catch(() => {});
    }
    if (ctx.deps?.upsertWaConversation) await ctx.deps.upsertWaConversation(conv, token);
    else if (token) {
      await fetchImpl(
        `${ctx.firestoreBase}/documents/whatsapp_conversations/${encodeURIComponent(conv.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            fields: encodeFsFields({
              ...conv,
              createdAt: { __serverTimestamp: true },
              updatedAt: { __serverTimestamp: true },
            }),
          }),
        },
      ).catch(() => {});
    }
  };

  const hasWebhookEvent = async (eventId: string, token?: string | null): Promise<boolean> => {
    if (ctx.deps?.hasWebhookEvent) return ctx.deps.hasWebhookEvent(eventId, token);
    if (!token) return false;
    const r = await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_webhook_events/${encodeURIComponent(eventId)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    return r.ok;
  };

  const markWebhookEvent = async (eventId: string, token?: string | null) => {
    if (ctx.deps?.markWebhookEvent) {
      await ctx.deps.markWebhookEvent(eventId, token);
      return;
    }
    if (!token) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_webhook_events/${encodeURIComponent(eventId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          fields: encodeFsFields({ id: eventId, processedAtIso: new Date(nowFn()).toISOString() }),
        }),
      },
    );
  };

  // Internal helper: send single WhatsApp message via official Meta Cloud API
  const executeWhatsAppChannel = async (params: {
    waCfg: WhatsAppEnvConfig;
    ownerId: string;
    callerUid: string;
    businessId: string;
    businessName: string;
    e164: string;
    digits: string;
    phoneHash: string;
    recipientName?: string;
    category: CommunicationCategory;
    deliveryMode: CommunicationDeliveryMode;
    isPromotional: boolean;
    bodyText: string;
    relatedEntityType?: string;
    relatedEntityId?: string;
    consentGranted: boolean;
    idempotencyKey: string;
    language: string;
    existingContact?: WhatsAppContactRecord | null;
    adminToken: string | null;
  }): Promise<CommunicationMessageRecord> => {
    const nowIso = new Date(nowFn()).toISOString();
    const logId = `comlog_${nowFn()}_${crypto.randomBytes(5).toString('hex')}`;
    const conversationId = buildWhatsAppConversationId(params.businessId, params.phoneHash);
    const waStatus = getWhatsAppConfigStatus(params.waCfg);

    const baseLog: CommunicationMessageRecord = {
      id: logId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      createdBy: params.callerUid,
      channel: 'whatsapp',
      deliveryMode: params.deliveryMode,
      provider: waStatus.sendingConfigured ? 'meta_whatsapp_cloud' : 'none',
      category: params.category,
      isPromotional: params.isPromotional,
      recipientPhoneE164: params.e164,
      recipientPhoneMasked: maskCommunicationPhone(params.e164),
      recipientPhoneHash: params.phoneHash,
      ...(params.recipientName ? { recipientName: params.recipientName } : {}),
      bodyText: params.bodyText,
      status: 'failed',
      conversationId,
      ...(params.relatedEntityType ? { relatedEntityType: params.relatedEntityType } : {}),
      ...(params.relatedEntityId ? { relatedEntityId: params.relatedEntityId } : {}),
      consentGranted: params.consentGranted,
      idempotencyKey: params.idempotencyKey,
      retryCount: 0,
      language: params.language,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    if (!waStatus.sendingConfigured) {
      const rec: CommunicationMessageRecord = {
        ...baseLog,
        errorCode: 'WHATSAPP_NOT_CONFIGURED',
        errorMessage: `WhatsApp Cloud API sending credentials are missing (${waStatus.missingSendingVars.join(', ')}).`,
        failedAtIso: nowIso,
      };
      await saveLog(rec, params.adminToken);
      return rec;
    }

    const withinWindow = isWithinCustomerServiceWindow(params.existingContact?.lastInboundAtIso, nowFn());
    const templateName = mapWaTemplateName(params.category);

    const metaBody = withinWindow
      ? {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: params.digits,
          type: 'text',
          text: { preview_url: true, body: params.bodyText.slice(0, 4096) },
        }
      : {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: params.digits,
          type: 'template',
          template: {
            name: templateName,
            language: {
              code: params.language.startsWith('sw')
                ? 'sw'
                : params.language.startsWith('fr')
                  ? 'fr'
                  : 'en_US',
            },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: (params.businessName || 'NEXORA MAX').slice(0, 120) },
                  { type: 'text', text: params.bodyText.slice(0, 900) },
                ],
              },
            ],
          },
        };

    try {
      const endpoint = `https://graph.facebook.com/${params.waCfg.apiVersion}/${encodeURIComponent(
        params.waCfg.phoneNumberId,
      )}/messages`;
      const resp = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.waCfg.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(metaBody),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string; message_status?: string }>;
        error?: { code?: number; message?: string; error_data?: { details?: string } };
      };
      if (!resp.ok || !json.messages?.[0]?.id) {
        const rec: CommunicationMessageRecord = {
          ...baseLog,
          templateName: withinWindow ? undefined : templateName,
          withinServiceWindow: withinWindow,
          errorCode: `META_${json.error?.code || resp.status}`,
          errorMessage:
            json.error?.error_data?.details ||
            json.error?.message ||
            `WhatsApp Cloud API rejected request (HTTP ${resp.status}).`,
          failedAtIso: nowIso,
        };
        await saveLog(rec, params.adminToken);
        return rec;
      }

      const wamid = json.messages[0].id!;
      const waMsgId = `wamsg_${nowFn()}_${crypto.randomBytes(4).toString('hex')}`;
      const rec: CommunicationMessageRecord = {
        ...baseLog,
        status: 'sent',
        providerMessageId: wamid,
        whatsappMessageId: waMsgId,
        templateName: withinWindow ? undefined : templateName,
        withinServiceWindow: withinWindow,
        sentAtIso: nowIso,
      };
      await saveLog(rec, params.adminToken);

      // Sync to existing NEXORA CONNECT WhatsApp inbox collections
      await syncWhatsAppThread(
        {
          id: waMsgId,
          businessId: params.businessId,
          ownerId: params.ownerId,
          sentByUid: params.callerUid,
          conversationId,
          direction: 'outbound',
          category: 'connect_message',
          messageType: withinWindow ? 'text' : 'template',
          recipientPhoneE164: params.e164,
          recipientPhoneHash: params.phoneHash,
          ...(params.recipientName ? { recipientName: params.recipientName } : {}),
          bodyText: params.bodyText,
          templateName: withinWindow ? 'session_text' : templateName,
          status: 'sent',
          wamid,
          consentGranted: params.consentGranted,
          relatedEntityId: params.relatedEntityId || '',
          retryCount: 0,
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
        },
        {
          id: conversationId,
          businessId: params.businessId,
          ownerId: params.ownerId,
          customerPhoneE164: params.e164,
          customerPhoneHash: params.phoneHash,
          customerName: params.recipientName || maskCommunicationPhone(params.e164),
          lastMessagePreview: params.bodyText.slice(0, 120),
          lastDirection: 'outbound',
          lastCategory: 'connect_message',
          lastStatus: 'sent',
          lastMessageAtIso: nowIso,
          ...(params.existingContact?.lastInboundAtIso
            ? { lastInboundAtIso: params.existingContact.lastInboundAtIso }
            : {}),
          unreadCount: 0,
          optedOut: false,
          updatedAtIso: nowIso,
        },
        params.adminToken,
      );

      return rec;
    } catch (err) {
      const rec: CommunicationMessageRecord = {
        ...baseLog,
        errorCode: 'WHATSAPP_NETWORK_ERROR',
        errorMessage: err instanceof Error ? err.message : 'Unable to reach Meta WhatsApp Cloud API.',
        failedAtIso: nowIso,
      };
      await saveLog(rec, params.adminToken);
      return rec;
    }
  };

  // Internal helper: send single SMS message via real SMS Gateway adapter
  const executeSmsChannel = async (params: {
    smsCfg: SmsEnvConfig;
    ownerId: string;
    callerUid: string;
    businessId: string;
    e164: string;
    phoneHash: string;
    recipientName?: string;
    category: CommunicationCategory;
    deliveryMode: CommunicationDeliveryMode;
    isPromotional: boolean;
    bodyText: string;
    relatedEntityType?: string;
    relatedEntityId?: string;
    consentGranted: boolean;
    idempotencyKey: string;
    language: string;
    customSenderId?: string;
    fallbackUsed?: boolean;
    fallbackFromLogId?: string;
    adminToken: string | null;
  }): Promise<CommunicationMessageRecord> => {
    const nowIso = new Date(nowFn()).toISOString();
    const logId = `comlog_${nowFn()}_${crypto.randomBytes(5).toString('hex')}`;
    const safeBody = sanitizeSmsText(params.bodyText, 640);
    const est = estimateSmsSegments(safeBody);

    const smsRes = await dispatchSmsViaProvider({
      cfg: params.smsCfg,
      toE164: params.e164,
      bodyText: safeBody,
      customSenderId: params.customSenderId,
      referenceId: logId,
      fetchImpl,
    });

    const rec: CommunicationMessageRecord = {
      id: logId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      createdBy: params.callerUid,
      channel: 'sms',
      deliveryMode: params.deliveryMode,
      ...(params.fallbackUsed ? { fallbackUsed: true } : {}),
      ...(params.fallbackFromLogId ? { fallbackFromLogId: params.fallbackFromLogId } : {}),
      provider: smsRes.provider,
      category: params.category,
      isPromotional: params.isPromotional,
      recipientPhoneE164: params.e164,
      recipientPhoneMasked: maskCommunicationPhone(params.e164),
      recipientPhoneHash: params.phoneHash,
      ...(params.recipientName ? { recipientName: params.recipientName } : {}),
      bodyText: safeBody,
      segments: smsRes.segments || est.segments,
      encoding: smsRes.encoding || est.encoding,
      ...(smsRes.costAmount !== undefined ? { costAmount: smsRes.costAmount } : {}),
      ...(smsRes.costCurrency ? { costCurrency: smsRes.costCurrency } : {}),
      status: smsRes.sent ? smsRes.status : 'failed',
      ...(smsRes.providerMessageId ? { providerMessageId: smsRes.providerMessageId } : {}),
      ...(params.relatedEntityType ? { relatedEntityType: params.relatedEntityType } : {}),
      ...(params.relatedEntityId ? { relatedEntityId: params.relatedEntityId } : {}),
      consentGranted: params.consentGranted,
      idempotencyKey: params.idempotencyKey,
      ...(smsRes.errorCode ? { errorCode: smsRes.errorCode } : {}),
      ...(smsRes.error ? { errorMessage: smsRes.error } : {}),
      retryCount: 0,
      language: params.language,
      ...(smsRes.sent ? { sentAtIso: nowIso } : { failedAtIso: nowIso }),
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    await saveLog(rec, params.adminToken);
    return rec;
  };

  // =========================================================================
  // 1. GET /api/communications/config — combined WhatsApp + SMS readiness
  // =========================================================================
  app.get('/api/communications/config', async (req: Request, res: Response) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');

    const waStatus = getWhatsAppConfigStatus(resolveWhatsAppEnvConfig(ctx.deps?.whatsappEnv));
    const smsEnabled = isSmsEnabled();
    const smsStatus = smsEnabled
      ? getSmsConfigStatus(resolveSmsEnvConfig(ctx.deps?.smsEnv))
      : {
          configured: false,
          disabled: true,
          activeProvider: 'none' as const,
          availableProviders: [],
          webhookSecretConfigured: false,
          missingVars: [],
          mode: 'unconfigured' as const,
        };
    const status: CommunicationConfigStatus = {
      whatsapp: waStatus,
      sms: smsStatus,
      unifiedReady: waStatus.sendingConfigured || (smsEnabled && smsStatus.configured),
    };
    res.json({ ok: true, ...status });
  });

  // =========================================================================
  // 2. POST /api/communications/test-sms — real SMS balance/connectivity test
  // =========================================================================
  app.post('/api/communications/test-sms', async (req: Request, res: Response) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;

    if (!isSmsEnabled()) {
      res.status(403).json({
        ok: false,
        provider: 'none',
        disabled: true,
        errorCode: 'SMS_CHANNEL_DISABLED',
        error: 'SMS channel is temporarily disabled. WhatsApp is the active channel.',
      });
      return;
    }

    const rl = sendRateLimiter.check(`test-sms:${auth.account.uid}`);
    if (!rl.allowed) {
      res.status(429).json({ ok: false, errorCode: 'RATE_LIMITED', error: 'Too many requests.' });
      return;
    }

    const smsCfg = resolveSmsEnvConfig(ctx.deps?.smsEnv);
    const check = await checkSmsProviderConnectivity(smsCfg, fetchImpl);
    res.status(check.unconfigured ? 503 : check.ok ? 200 : 502).json(check);
  });

  // =========================================================================
  // 3. POST /api/communications/send — unified multi-channel dispatcher
  // =========================================================================
  app.post('/api/communications/send', async (req: Request, res: Response) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;

    const rl = sendRateLimiter.check(`send:${auth.account.uid}`);
    if (!rl.allowed) {
      res.status(429).json({ ok: false, errorCode: 'RATE_LIMITED', error: 'Too many send attempts.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const businessId = String(body.businessId || '').trim();
    const businessName = String(body.businessName || 'NEXORA MAX').trim();
    const customerPhone = String(body.customerPhone || '').trim();
    const dialCode = body.dialCode ? String(body.dialCode).trim() : undefined;
    const recipientName = body.recipientName ? String(body.recipientName).trim().slice(0, 120) : undefined;
    const rawCategory = String(body.category || 'business_event').trim() as CommunicationCategory;
    const category: CommunicationCategory = VALID_CATEGORIES.has(rawCategory)
      ? rawCategory
      : 'business_event';
    const rawMode = body.deliveryMode ? String(body.deliveryMode).trim() : '';
    const requestedMode = VALID_MODES.has(rawMode as CommunicationDeliveryMode)
      ? (rawMode as CommunicationDeliveryMode)
      : undefined;
    const whatsappText = String(body.whatsappText || body.message || '').trim();
    const smsText = String(body.smsText || body.message || body.whatsappText || '').trim();
    const relatedEntityType = body.relatedEntityType ? String(body.relatedEntityType).trim() : undefined;
    const relatedEntityId = body.relatedEntityId ? String(body.relatedEntityId).trim() : undefined;
    const consentGranted = body.consentGranted === true;
    const isPromotional = Boolean(body.isPromotional || isPromotionalCategory(category));
    const language = String(body.language || 'en').trim();
    const customIdempotencyKey = body.idempotencyKey ? String(body.idempotencyKey).trim() : undefined;

    if (!businessId) {
      res.status(400).json({ ok: false, errorCode: 'BUSINESS_REQUIRED', error: 'businessId is required.' });
      return;
    }
    if (!isSmsEnabled() && String(body.deliveryMode || '').trim() === 'sms_only') {
      res.status(403).json({
        ok: false,
        sent: false,
        disabled: true,
        errorCode: 'SMS_CHANNEL_DISABLED',
        error: 'SMS channel is temporarily disabled.',
      });
      return;
    }
    const generalWaEnabled =
      String(ctx.deps?.whatsappEnv?.ENABLE_WHATSAPP_GENERAL_MESSAGING ?? process.env.ENABLE_WHATSAPP_GENERAL_MESSAGING ?? '')
        .trim()
        .toLowerCase() === 'true';
    const isTrackingCategory =
      category === 'tracking_link' ||
      category === 'tracking_milestone' ||
      relatedEntityType === 'shipment' ||
      String(rawCategory).startsWith('shipment_') ||
      String(rawCategory).startsWith('tracking_');
    if (!generalWaEnabled && !isTrackingCategory) {
      res.status(403).json({
        ok: false,
        sent: false,
        disabled: true,
        trackingOnlyMode: true,
        errorCode: 'WHATSAPP_TRACKING_ONLY_MODE',
        error: 'WhatsApp is temporarily restricted to NEXORA TRACK shipment tracking links only. Business notifications use NEXORA in-app and FCM push notifications.',
      });
      return;
    }
    if (!whatsappText && !smsText) {
      res.status(400).json({ ok: false, errorCode: 'MESSAGE_REQUIRED', error: 'Message content is required.' });
      return;
    }
    if (!consentGranted) {
      res.status(400).json({
        ok: false,
        errorCode: 'CONSENT_REQUIRED',
        error: 'Explicit customer consent is required before sending.',
      });
      return;
    }

    const access = await verifyCommAccess(auth.token, auth.account.uid, businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, errorCode: 'FORBIDDEN', error: access.error });
      return;
    }

    const e164 = normalizeCommunicationPhone(customerPhone, dialCode);
    const digits = formatCommunicationPhoneDigits(e164);
    if (!e164 || !digits) {
      res.status(400).json({
        ok: false,
        errorCode: 'INVALID_PHONE',
        error: 'Valid international or local phone number is required.',
      });
      return;
    }

    const phoneHash = sha256Hex(e164);
    const adminToken = await getAdminToken(auth.token);
    const prefId = buildPrefDocId(businessId, phoneHash);

    const [preference, settings, bizWaContact, globalWaContact] = await Promise.all([
      getPreference(prefId, adminToken),
      getSettings(businessId, adminToken),
      getLegacyWaContact(buildContactDocId(businessId, digits), adminToken),
      getLegacyWaContact(buildContactDocId(undefined, digits), adminToken),
    ]);

    const legacyWaOptedOut = Boolean(bizWaContact?.optedOut || globalWaContact?.optedOut);
    const waCfg = resolveWhatsAppEnvConfig(ctx.deps?.whatsappEnv);
    const smsEnabled = isSmsEnabled();
    const smsCfg = resolveSmsEnvConfig(ctx.deps?.smsEnv);
    const waConfigured = getWhatsAppConfigStatus(waCfg).sendingConfigured;
    const smsConfigured = smsEnabled && getSmsConfigStatus(smsCfg).configured;

    if (!smsEnabled && requestedMode === 'sms_only') {
      res.status(403).json({
        ok: false,
        sent: false,
        disabled: true,
        errorCode: 'SMS_CHANNEL_DISABLED',
        error: 'SMS channel is temporarily disabled. Please send via WhatsApp.',
      });
      return;
    }

    const effectiveRequestedMode: CommunicationDeliveryMode | undefined = smsEnabled
      ? requestedMode || settings?.defaultDeliveryMode || undefined
      : 'whatsapp_only';

    const plan = resolveChannelPlan({
      requestedMode: effectiveRequestedMode,
      customerPreference: smsEnabled ? preference : { preferredChannel: 'whatsapp' },
      whatsappConfigured: waConfigured,
      smsConfigured,
    });

    const results: CommunicationMessageRecord[] = [];
    let fallbackUsed = false;

    const runChannel = async (
      channel: CommunicationChannel,
      isFallback = false,
      fallbackFromLogId?: string,
    ): Promise<CommunicationMessageRecord> => {
      const idempotencyKey = buildCommunicationIdempotencyKey({
        businessId,
        channel,
        category,
        recipientPhoneE164: e164,
        relatedEntityId,
        callerKey: customIdempotencyKey,
      });

      // Check idempotency to prevent duplicate sends
      const existingDup = await findLogByIdempotencyKey(businessId, idempotencyKey, adminToken);
      if (existingDup && (existingDup.status === 'sent' || existingDup.status === 'delivered' || existingDup.status === 'read')) {
        return existingDup;
      }

      // Check consent & opt-out per channel
      const consentCheck = checkRecipientConsentForChannel({
        channel,
        category,
        consentGranted,
        isPromotional,
        preference,
        legacyWhatsappOptedOut: legacyWaOptedOut,
      });

      if (!consentCheck.allowed) {
        const nowIso = new Date(nowFn()).toISOString();
        const blocked: CommunicationMessageRecord = {
          id: `comlog_${nowFn()}_${crypto.randomBytes(5).toString('hex')}`,
          businessId,
          ownerId: access.ownerId,
          createdBy: auth.account.uid,
          channel,
          deliveryMode: plan.effectiveMode,
          ...(isFallback ? { fallbackUsed: true, fallbackFromLogId } : {}),
          provider: 'none',
          category,
          isPromotional,
          recipientPhoneE164: e164,
          recipientPhoneMasked: maskCommunicationPhone(e164),
          recipientPhoneHash: phoneHash,
          ...(recipientName ? { recipientName } : {}),
          bodyText: channel === 'sms' ? sanitizeSmsText(smsText) : whatsappText,
          status: 'opted_out_blocked',
          ...(relatedEntityType ? { relatedEntityType } : {}),
          ...(relatedEntityId ? { relatedEntityId } : {}),
          consentGranted,
          idempotencyKey,
          errorCode: consentCheck.errorCode,
          errorMessage: consentCheck.reason,
          retryCount: 0,
          language,
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
        };
        await saveLog(blocked, adminToken);
        return blocked;
      }

      if (channel === 'whatsapp') {
        return executeWhatsAppChannel({
          waCfg,
          ownerId: access.ownerId,
          callerUid: auth.account.uid,
          businessId,
          businessName,
          e164,
          digits,
          phoneHash,
          recipientName,
          category,
          deliveryMode: plan.effectiveMode,
          isPromotional,
          bodyText: whatsappText || smsText,
          relatedEntityType,
          relatedEntityId,
          consentGranted,
          idempotencyKey,
          language,
          existingContact: bizWaContact || globalWaContact,
          adminToken,
        });
      }

      return executeSmsChannel({
        smsCfg,
        ownerId: access.ownerId,
        callerUid: auth.account.uid,
        businessId,
        e164,
        phoneHash,
        recipientName,
        category,
        deliveryMode: plan.effectiveMode,
        isPromotional,
        bodyText: smsText || whatsappText,
        relatedEntityType,
        relatedEntityId,
        consentGranted,
        idempotencyKey,
        language,
        customSenderId: settings?.smsSenderIdLabel,
        fallbackUsed: isFallback,
        fallbackFromLogId,
        adminToken,
      });
    };

    for (const ch of plan.primaryChannels) {
      results.push(await runChannel(ch, false));
    }

    // Automatic fallback: WhatsApp failed → try SMS if configured & permitted
    const waAttempt = results.find((r) => r.channel === 'whatsapp');
    const waSucceeded = Boolean(
      waAttempt && (waAttempt.status === 'sent' || waAttempt.status === 'delivered' || waAttempt.status === 'read' || waAttempt.status === 'queued'),
    );
    if (
      plan.fallbackChannel === 'sms' &&
      waAttempt &&
      shouldFallbackToSms({
        deliveryMode: plan.effectiveMode,
        whatsappSucceeded: waSucceeded,
        whatsappOptedOut: waAttempt.status === 'opted_out_blocked',
        whatsappErrorCode: waAttempt.errorCode,
        smsConfigured,
      })
    ) {
      fallbackUsed = true;
      results.push(await runChannel('sms', true, waAttempt.id));
    }

    const anySent = results.some(
      (r) => r.status === 'sent' || r.status === 'delivered' || r.status === 'read' || r.status === 'queued',
    );
    const anyOptedOut = results.some((r) => r.status === 'opted_out_blocked');
    const allUnconfigured =
      results.length > 0 &&
      results.every((r) => r.errorCode === 'WHATSAPP_NOT_CONFIGURED' || r.errorCode === 'SMS_NOT_CONFIGURED');

    res.status(anySent ? 200 : allUnconfigured ? 503 : anyOptedOut ? 409 : 502).json({
      ok: anySent,
      sent: anySent,
      deliveryMode: plan.effectiveMode,
      fallbackUsed,
      optedOut: anyOptedOut && !anySent,
      unconfigured: allUnconfigured,
      results: results.map((r) => ({
        logId: r.id,
        channel: r.channel,
        provider: r.provider,
        status: r.status,
        fallbackUsed: Boolean(r.fallbackUsed),
        providerMessageId: r.providerMessageId,
        conversationId: r.conversationId,
        segments: r.segments,
        encoding: r.encoding,
        costAmount: r.costAmount,
        costCurrency: r.costCurrency,
        errorCode: r.errorCode,
        error: r.errorMessage,
      })),
    });
  });

  // =========================================================================
  // 4. POST /api/communications/retry/:logId — safe retry for failed log
  // =========================================================================
  app.post('/api/communications/retry/:logId', async (req: Request, res: Response) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;

    const rl = sendRateLimiter.check(`retry:${auth.account.uid}`);
    if (!rl.allowed) {
      res.status(429).json({ ok: false, errorCode: 'RATE_LIMITED', error: 'Too many retry requests.' });
      return;
    }

    const logId = String(req.params.logId || '').trim();
    const adminToken = await getAdminToken(auth.token);
    const existing = await getLogById(logId, adminToken);
    if (!existing) {
      res.status(404).json({ ok: false, errorCode: 'NOT_FOUND', error: 'Communication log not found.' });
      return;
    }

    const access = await verifyCommAccess(auth.token, auth.account.uid, existing.businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, errorCode: 'FORBIDDEN', error: access.error });
      return;
    }
    const generalWaEnabledRetry =
      String(ctx.deps?.whatsappEnv?.ENABLE_WHATSAPP_GENERAL_MESSAGING ?? process.env.ENABLE_WHATSAPP_GENERAL_MESSAGING ?? '')
        .trim()
        .toLowerCase() === 'true';
    const isTrackingRetry =
      existing.category === 'tracking_link' ||
      existing.category === 'tracking_milestone' ||
      existing.relatedEntityType === 'shipment' ||
      String(existing.category || '').startsWith('shipment_') ||
      String(existing.category || '').startsWith('tracking_');
    if (!generalWaEnabledRetry && !isTrackingRetry) {
      res.status(403).json({
        ok: false,
        sent: false,
        disabled: true,
        trackingOnlyMode: true,
        errorCode: 'WHATSAPP_TRACKING_ONLY_MODE',
        error: 'WhatsApp is temporarily restricted to NEXORA TRACK shipment tracking links only.',
      });
      return;
    }
    if (existing.status === 'opted_out_blocked') {
      res.status(409).json({
        ok: false,
        errorCode: 'OPTED_OUT',
        error: 'Cannot retry a message blocked by customer opt-out.',
      });
      return;
    }
    if (existing.retryCount >= 5) {
      res.status(409).json({
        ok: false,
        errorCode: 'MAX_RETRIES',
        error: 'Maximum safe retry limit reached for this message.',
      });
      return;
    }

    const nowIso = new Date(nowFn()).toISOString();
    if (existing.channel === 'sms') {
      if (!isSmsEnabled()) {
        res.status(403).json({
          ok: false,
          sent: false,
          disabled: true,
          errorCode: 'SMS_CHANNEL_DISABLED',
          error: 'SMS channel is temporarily disabled. Retries for SMS messages are paused.',
        });
        return;
      }
      const smsCfg = resolveSmsEnvConfig(ctx.deps?.smsEnv);
      const retryRes = await dispatchSmsViaProvider({
        cfg: smsCfg,
        toE164: existing.recipientPhoneE164,
        bodyText: existing.bodyText,
        referenceId: existing.id,
        fetchImpl,
      });
      await updateLog(
        existing.id,
        {
          status: retryRes.sent ? retryRes.status : 'failed',
          provider: retryRes.provider,
          providerMessageId: retryRes.providerMessageId,
          costAmount: retryRes.costAmount,
          costCurrency: retryRes.costCurrency,
          errorCode: retryRes.errorCode,
          errorMessage: retryRes.error,
          retryCount: existing.retryCount + 1,
          ...(retryRes.sent ? { sentAtIso: nowIso } : { failedAtIso: nowIso }),
          updatedAtIso: nowIso,
        },
        adminToken,
      );
      res.status(retryRes.sent ? 200 : retryRes.unconfigured ? 503 : 502).json({
        ok: retryRes.sent,
        sent: retryRes.sent,
        status: retryRes.sent ? retryRes.status : 'failed',
        error: retryRes.error,
      });
      return;
    }

    // WhatsApp retry
    const waCfg = resolveWhatsAppEnvConfig(ctx.deps?.whatsappEnv);
    const waStatus = getWhatsAppConfigStatus(waCfg);
    if (!waStatus.sendingConfigured) {
      res.status(503).json({
        ok: false,
        sent: false,
        unconfigured: true,
        errorCode: 'WHATSAPP_NOT_CONFIGURED',
        error: `WhatsApp Cloud API sending credentials are missing (${waStatus.missingSendingVars.join(', ')}).`,
        missingVars: waStatus.missingSendingVars,
      });
      return;
    }
    const digits = formatCommunicationPhoneDigits(existing.recipientPhoneE164);
    const retryWa = await executeWhatsAppChannel({
      waCfg,
      ownerId: existing.ownerId,
      callerUid: auth.account.uid,
      businessId: existing.businessId,
      businessName: 'NEXORA MAX',
      e164: existing.recipientPhoneE164,
      digits,
      phoneHash: existing.recipientPhoneHash,
      recipientName: existing.recipientName,
      category: existing.category,
      deliveryMode: existing.deliveryMode,
      isPromotional: Boolean(existing.isPromotional),
      bodyText: existing.bodyText,
      relatedEntityType: existing.relatedEntityType,
      relatedEntityId: existing.relatedEntityId,
      consentGranted: existing.consentGranted,
      idempotencyKey: `${existing.idempotencyKey || existing.id}:retry:${existing.retryCount + 1}`,
      language: existing.language || 'en',
      adminToken,
    });
    await updateLog(
      existing.id,
      { retryCount: existing.retryCount + 1, updatedAtIso: nowIso },
      adminToken,
    );
    res.status(retryWa.status === 'sent' ? 200 : 502).json({
      ok: retryWa.status === 'sent',
      sent: retryWa.status === 'sent',
      status: retryWa.status,
      newLogId: retryWa.id,
      error: retryWa.errorMessage,
    });
  });

  // =========================================================================
  // 5. GET /api/communications/logs — filterable delivery history
  // =========================================================================
  app.get('/api/communications/logs', async (req: Request, res: Response) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;

    const businessId = String(req.query.businessId || '').trim();
    if (!businessId) {
      res.status(400).json({ ok: false, error: 'businessId is required.' });
      return;
    }
    const access = await verifyCommAccess(auth.token, auth.account.uid, businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }

    const channelFilter = String(req.query.channel || '').trim();
    const statusFilter = String(req.query.status || '').trim();
    const categoryFilter = String(req.query.category || '').trim();
    const search = String(req.query.search || '').trim().toLowerCase();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));

    const adminToken = await getAdminToken(auth.token);
    const allLogs = await listLogsByBusiness(businessId, adminToken);
    const filtered = allLogs.filter((l) => {
      if (channelFilter && channelFilter !== 'all' && l.channel !== channelFilter) return false;
      if (statusFilter && statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (categoryFilter && categoryFilter !== 'all' && l.category !== categoryFilter) return false;
      if (search) {
        const hay = `${l.recipientName || ''} ${l.recipientPhoneE164 || ''} ${l.bodyText || ''} ${l.category || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    res.json({ ok: true, logs: filtered.slice(0, limit), total: filtered.length });
  });

  // =========================================================================
  // 6. GET /api/communications/stats — server-aggregated KPI dashboard
  // =========================================================================
  app.get('/api/communications/stats', async (req: Request, res: Response) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;

    const businessId = String(req.query.businessId || '').trim();
    if (!businessId) {
      res.status(400).json({ ok: false, error: 'businessId is required.' });
      return;
    }
    const access = await verifyCommAccess(auth.token, auth.account.uid, businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }

    const adminToken = await getAdminToken(auth.token);
    const logs = await listLogsByBusiness(businessId, adminToken);
    const stats = computeCommunicationStats(logs, nowFn());
    res.json({ ok: true, stats });
  });

  // =========================================================================
  // 7. GET / PUT /api/communications/preferences — customer preferences
  // =========================================================================
  app.get('/api/communications/preferences', async (req: Request, res: Response) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;

    const businessId = String(req.query.businessId || '').trim();
    if (!businessId) {
      res.status(400).json({ ok: false, error: 'businessId is required.' });
      return;
    }
    const access = await verifyCommAccess(auth.token, auth.account.uid, businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const adminToken = await getAdminToken(auth.token);
    const preferences = await listPreferences(businessId, adminToken);
    res.json({ ok: true, preferences });
  });

  app.put('/api/communications/preferences', async (req: Request, res: Response) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const businessId = String(body.businessId || '').trim();
    const phone = String(body.phone || '').trim();
    const dialCode = body.dialCode ? String(body.dialCode).trim() : undefined;
    if (!businessId || !phone) {
      res.status(400).json({ ok: false, error: 'businessId and phone are required.' });
      return;
    }
    const access = await verifyCommAccess(auth.token, auth.account.uid, businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const e164 = normalizeCommunicationPhone(phone, dialCode);
    if (!e164) {
      res.status(400).json({ ok: false, error: 'Valid phone number is required.' });
      return;
    }

    const phoneHash = sha256Hex(e164);
    const prefId = buildPrefDocId(businessId, phoneHash);
    const adminToken = await getAdminToken(auth.token);
    const existing = await getPreference(prefId, adminToken);
    const nowIso = new Date(nowFn()).toISOString();

    const rawPreferred = String(body.preferredChannel || existing?.preferredChannel || 'whatsapp');
    const preferredChannel: CustomerCommunicationPreference['preferredChannel'] = !isSmsEnabled()
      ? 'whatsapp'
      : rawPreferred === 'sms' || rawPreferred === 'both'
        ? rawPreferred
        : 'whatsapp';

    const record: CustomerCommunicationPreference = {
      id: prefId,
      businessId,
      ownerId: access.ownerId,
      phoneE164: e164,
      phoneMasked: maskCommunicationPhone(e164),
      phoneHash,
      ...(body.customerId ? { customerId: String(body.customerId) } : existing?.customerId ? { customerId: existing.customerId } : {}),
      ...(body.customerName ? { customerName: String(body.customerName).slice(0, 120) } : existing?.customerName ? { customerName: existing.customerName } : {}),
      preferredChannel,
      allowTransactional:
        typeof body.allowTransactional === 'boolean'
          ? body.allowTransactional
          : existing?.allowTransactional !== false,
      allowPromotional:
        typeof body.allowPromotional === 'boolean'
          ? body.allowPromotional
          : existing?.allowPromotional === true,
      whatsappOptedOut:
        typeof body.whatsappOptedOut === 'boolean'
          ? body.whatsappOptedOut
          : Boolean(existing?.whatsappOptedOut),
      smsOptedOut:
        typeof body.smsOptedOut === 'boolean'
          ? body.smsOptedOut
          : Boolean(existing?.smsOptedOut),
      ...(body.optOutReason ? { optOutReason: String(body.optOutReason).slice(0, 160) } : {}),
      updatedBy: auth.account.uid,
      createdAtIso: existing?.createdAtIso || nowIso,
      updatedAtIso: nowIso,
    };

    await savePreference(record, adminToken);
    res.json({ ok: true, preference: record });
  });

  // =========================================================================
  // 8. GET / PUT /api/communications/settings — business defaults
  // =========================================================================
  app.get('/api/communications/settings', async (req: Request, res: Response) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;

    const businessId = String(req.query.businessId || '').trim();
    if (!businessId) {
      res.status(400).json({ ok: false, error: 'businessId is required.' });
      return;
    }
    const access = await verifyCommAccess(auth.token, auth.account.uid, businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const adminToken = await getAdminToken(auth.token);
    const existing = await getSettings(businessId, adminToken);
    const nowIso = new Date(nowFn()).toISOString();
    const smsEnabled = isSmsEnabled();
    res.json({
      ok: true,
      settings: existing
        ? {
            ...existing,
            defaultDeliveryMode: smsEnabled ? existing.defaultDeliveryMode : 'whatsapp_only',
            enableSmsFallback: smsEnabled ? existing.enableSmsFallback : false,
          }
        : {
            id: businessId,
            businessId,
            ownerId: access.ownerId,
            defaultDeliveryMode: smsEnabled ? 'whatsapp_first_sms_fallback' : 'whatsapp_only',
            enableSmsFallback: smsEnabled,
            autoSendReceipts: false,
            autoSendDebtAlerts: false,
            autoSendOrderUpdates: false,
            autoSendTrackingLinks: false,
            createdAtIso: nowIso,
            updatedAtIso: nowIso,
          },
    });
  });

  app.put('/api/communications/settings', async (req: Request, res: Response) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const businessId = String(body.businessId || '').trim();
    if (!businessId) {
      res.status(400).json({ ok: false, error: 'businessId is required.' });
      return;
    }
    const access = await verifyBusinessAccess(auth.token, auth.account.uid, businessId, 'settings');
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const adminToken = await getAdminToken(auth.token);
    const existing = await getSettings(businessId, adminToken);
    const nowIso = new Date(nowFn()).toISOString();
    const smsEnabled = isSmsEnabled();

    const rawMode = String(
      body.defaultDeliveryMode || existing?.defaultDeliveryMode || 'whatsapp_only',
    );
    const defaultDeliveryMode: CommunicationDeliveryMode = !smsEnabled
      ? 'whatsapp_only'
      : VALID_MODES.has(rawMode as CommunicationDeliveryMode)
        ? (rawMode as CommunicationDeliveryMode)
        : 'whatsapp_first_sms_fallback';

    const record: BusinessCommunicationSettings = {
      id: businessId,
      businessId,
      ownerId: access.ownerId,
      defaultDeliveryMode,
      enableSmsFallback: smsEnabled
        ? typeof body.enableSmsFallback === 'boolean'
          ? body.enableSmsFallback
          : existing?.enableSmsFallback !== false
        : false,
      autoSendReceipts: Boolean(body.autoSendReceipts ?? existing?.autoSendReceipts ?? false),
      autoSendDebtAlerts: Boolean(body.autoSendDebtAlerts ?? existing?.autoSendDebtAlerts ?? false),
      autoSendOrderUpdates: Boolean(body.autoSendOrderUpdates ?? existing?.autoSendOrderUpdates ?? false),
      autoSendTrackingLinks: Boolean(body.autoSendTrackingLinks ?? existing?.autoSendTrackingLinks ?? false),
      ...(smsEnabled && body.smsSenderIdLabel
        ? { smsSenderIdLabel: String(body.smsSenderIdLabel).trim().slice(0, 11) }
        : existing?.smsSenderIdLabel
          ? { smsSenderIdLabel: existing.smsSenderIdLabel }
          : {}),
      updatedBy: auth.account.uid,
      createdAtIso: existing?.createdAtIso || nowIso,
      updatedAtIso: nowIso,
    };

    await saveSettings(record, adminToken);
    res.json({ ok: true, settings: record });
  });

  // =========================================================================
  // 9. POST /api/sms/webhook — secure DLR & inbound STOP/START webhook
  // =========================================================================
  app.post('/api/sms/webhook', async (req: Request, res: Response) => {
    if (!isSmsEnabled()) {
      res.status(503).json({
        ok: false,
        disabled: true,
        errorCode: 'SMS_CHANNEL_DISABLED',
        error: 'SMS webhook is temporarily disabled.',
      });
      return;
    }

    const rl = webhookRateLimiter.check(`sms-dlr:${req.ip || 'unknown'}`);
    if (!rl.allowed) {
      res.status(429).json({ ok: false, error: 'Too many webhook requests.' });
      return;
    }

    const smsCfg = resolveSmsEnvConfig(ctx.deps?.smsEnv);
    const body = (req.body || {}) as Record<string, unknown>;
    const formParams: Record<string, string> = {};
    for (const [k, v] of Object.entries(body)) {
      if (v !== undefined && v !== null) formParams[k] = String(v);
    }

    const fullUrl = `${req.protocol}://${req.get('host') || ''}${req.originalUrl}`;
    const authorized = verifySmsWebhookAuth({
      cfg: smsCfg,
      bearerOrHeaderSecret: String(
        req.headers['x-sms-webhook-secret'] || req.headers.authorization || '',
      ),
      queryToken: String(req.query.token || ''),
      twilioSignature: String(req.headers['x-twilio-signature'] || ''),
      fullUrl,
      formParams,
    });

    if (!authorized) {
      res.status(401).json({ ok: false, error: 'Invalid SMS webhook signature or secret.' });
      return;
    }

    const providerMsgId = String(
      body.MessageSid || body.id || body.request_id || body.messageId || '',
    ).trim();
    const rawStatus = String(body.MessageStatus || body.status || body.dlr_status || '').trim();
    const inboundText = String(body.Body || body.text || body.message || '').trim();
    const fromPhone = String(body.From || body.from || body.dest_addr || '').trim();

    const eventId = sha256Hex(`${providerMsgId}:${rawStatus}:${fromPhone}:${inboundText}`).slice(0, 32);
    const adminToken = await getAdminToken();
    if (await hasWebhookEvent(eventId, adminToken)) {
      res.json({ ok: true, duplicate: true });
      return;
    }
    await markWebhookEvent(eventId, adminToken);

    const nowIso = new Date(nowFn()).toISOString();

    // Delivery receipt status update
    if (providerMsgId && rawStatus) {
      const mapped = mapTwilioOrGenericDlrStatus(rawStatus);
      const log = await findLogByProviderMessageId(providerMsgId, adminToken);
      if (log && mapped) {
        await updateLog(
          log.id,
          {
            status: mapped,
            ...(mapped === 'delivered' ? { deliveredAtIso: nowIso } : {}),
            ...(mapped === 'failed' ? { failedAtIso: nowIso, errorMessage: String(body.ErrorMessage || body.failureReason || rawStatus) } : {}),
            updatedAtIso: nowIso,
          },
          adminToken,
        );
      }
    }

    // Inbound STOP / START opt-out handling
    if (fromPhone && inboundText) {
      const e164 = normalizeCommunicationPhone(fromPhone);
      if (e164) {
        const isStop = detectSmsOptOutKeyword(inboundText);
        const isStart = detectSmsOptInKeyword(inboundText);
        if (isStop || isStart) {
          const phoneHash = sha256Hex(e164);
          // Mark any existing business preferences for this phone
          const bizId = String(body.businessId || '').trim();
          if (bizId) {
            const prefId = buildPrefDocId(bizId, phoneHash);
            const existing = await getPreference(prefId, adminToken);
            if (existing) {
              await savePreference(
                {
                  ...existing,
                  smsOptedOut: isStop,
                  allowPromotional: isStop ? false : existing.allowPromotional,
                  optOutReason: isStop ? 'Inbound SMS STOP keyword' : undefined,
                  updatedAtIso: nowIso,
                },
                adminToken,
              );
            }
          }
        }
      }
    }

    res.json({ ok: true });
  });
}
