import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../api/_app.js';
import {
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
  isValidWhatsAppPhone,
  isWithinCustomerServiceWindow,
  mapShipmentStatusToWhatsAppMilestone,
  maskPhoneForDisplay,
  normalizeWhatsAppPhone,
  WHATSAPP_CUSTOMER_SERVICE_WINDOW_MS,
  WHATSAPP_TEMPLATE_NAMES,
} from '../shared/whatsappEngine.js';
import { generateBrandedReceiptPdf } from '../shared/receiptPdf.js';
import { en } from '../src/locales/en.js';
import { sw } from '../src/locales/sw.js';
import { fr } from '../src/locales/fr.js';
import { GPSLogger } from '../src/services/gpsLogger.js';
import {
  flushOfflineGpsQueue,
  getLastGpsSyncAtIso,
  getQueuedOfflineGpsPings,
  queueOfflineGpsPing,
  setLastGpsSyncAtIso,
} from '../src/services/nexoraTrackService.js';
import type {
  Shipment,
  WhatsAppContactRecord,
  WhatsAppConversationRecord,
  WhatsAppMessageRecord,
} from '../src/types/domain.js';

async function withTestServer(
  app: ReturnType<typeof createApiApp>,
  fn: (baseUrl: string) => Promise<void>,
) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
}

function makeMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
}

function makeSampleShipment(overrides: Partial<Shipment> = {}): Shipment {
  return {
    id: 'shp_wa_1',
    businessId: 'biz_wa_1',
    ownerId: 'uid_owner_1',
    createdBy: 'uid_owner_1',
    trackingCode: 'NXR-2026-WA7788',
    cargoDescription: 'Electronics & Solar Batteries',
    weightKg: 45,
    origin: 'Dar es Salaam',
    destination: 'Arusha',
    deliveryFee: 180000,
    status: 'shipment_created',
    scheduledDate: '2026-12-17',
    recipientName: 'Amina Hassan',
    recipientPhone: '0712345678',
    recipientDialCode: '+255',
    assignedDriverUid: 'uid_driver_1',
    assignedDriverEmail: 'driver@nexora.test',
    driverName: 'Juma Driver',
    whatsappConsentGranted: true,
    ...overrides,
  };
}

function signMetaPayload(appSecret: string, rawBodyStr: string): string {
  const hex = crypto.createHmac('sha256', appSecret).update(rawBodyStr, 'utf8').digest('hex');
  return `sha256=${hex}`;
}

async function runTests() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // ---------------------------------------------------------------------------
  // 1. Shared WhatsApp Engine Pure Helpers
  // ---------------------------------------------------------------------------
  await test('1. Phone normalization, masking, opt-out/opt-in detection, CSW 24h window & templates', () => {
    assert.equal(normalizeWhatsAppPhone('0712 345 678', '+255'), '+255712345678');
    assert.equal(normalizeWhatsAppPhone('+254 700-112233'), '+254700112233');
    assert.equal(normalizeWhatsAppPhone('00255712345678'), '+255712345678');
    assert.equal(normalizeWhatsAppPhone('123'), null);
    assert.equal(normalizeWhatsAppPhone('000000000'), null);
    assert.equal(formatWhatsAppPhoneDigits('0712345678', '+255'), '255712345678');
    assert.equal(isValidWhatsAppPhone('0712345678', '+255'), true);
    assert.equal(isValidWhatsAppPhone('abc', '+255'), false);
    assert.equal(maskPhoneForDisplay('+255712345678'), '+***5678');

    assert.equal(detectWhatsAppOptOutKeyword('STOP'), true);
    assert.equal(detectWhatsAppOptOutKeyword('acha kutuma!'), true);
    assert.equal(detectWhatsAppOptOutKeyword('Hello thank you'), false);
    assert.equal(detectWhatsAppOptInKeyword('START'), true);
    assert.equal(detectWhatsAppOptInKeyword('endelea tafadhali'), true);

    const nowMs = Date.UTC(2026, 11, 17, 12, 0, 0);
    assert.equal(
      isWithinCustomerServiceWindow(new Date(nowMs - 2 * 3600 * 1000).toISOString(), nowMs),
      true,
    );
    assert.equal(
      isWithinCustomerServiceWindow(
        new Date(nowMs - WHATSAPP_CUSTOMER_SERVICE_WINDOW_MS - 1000).toISOString(),
        nowMs,
      ),
      false,
    );
    assert.equal(isWithinCustomerServiceWindow(undefined, nowMs), false);

    assert.equal(mapShipmentStatusToWhatsAppMilestone('pending'), 'shipment_created');
    assert.equal(mapShipmentStatusToWhatsAppMilestone('dispatched'), 'picked_up');
    assert.equal(mapShipmentStatusToWhatsAppMilestone('in_transit'), 'in_transit');
    assert.equal(mapShipmentStatusToWhatsAppMilestone('out_for_delivery'), 'out_for_delivery');
    assert.equal(mapShipmentStatusToWhatsAppMilestone('delayed'), 'delayed');
    assert.equal(mapShipmentStatusToWhatsAppMilestone('delivered'), 'delivered');

    const msgSw = buildWhatsAppTrackingTextMessage({
      businessName: 'Kariakoo Express',
      recipientName: 'Amina',
      trackingCode: 'nxr-2026-wa7788',
      routeLabel: 'Dar -> Arusha',
      trackingUrl: 'https://nexora-max-ebon.vercel.app/track/NXR-2026-WA7788',
      language: 'sw',
    });
    assert.ok(msgSw.includes('NXR-2026-WA7788'));
    assert.ok(msgSw.includes('STOP'));

    const tpl = buildWhatsAppTemplatePayload({
      milestone: 'in_transit',
      toDigits: '255712345678',
      trackingCode: 'NXR-2026-WA7788',
      recipientName: 'Amina',
      businessName: 'Kariakoo Express',
      locationLabel: 'Morogoro',
      trackingUrl: 'https://nexora-max-ebon.vercel.app/track/NXR-2026-WA7788',
      language: 'sw',
    });
    assert.equal(tpl.messaging_product, 'whatsapp');
    assert.equal(tpl.type, 'template');
    assert.equal(tpl.template.name, WHATSAPP_TEMPLATE_NAMES.in_transit);
    assert.equal(tpl.template.language.code, 'sw');
    assert.equal(tpl.template.components[0].parameters.length, 5);
  });

  // ---------------------------------------------------------------------------
  // 2. WhatsApp Config, Connectivity & Secret Isolation
  // ---------------------------------------------------------------------------
  await test('2. GET /api/whatsapp/config enforces auth and never leaks credentials; test-connectivity checks Meta Graph API', async () => {
    const missingEnvApp = createApiApp({
      whatsappGatewayDeps: {
        envOverride: {
          accessToken: '',
          phoneNumberId: '',
          businessAccountId: '',
          appSecret: '',
          webhookVerifyToken: '',
        },
        verifyToken: async () => ({
          uid: 'uid_owner_1',
          email: 'owner@nexora.test',
          emailVerified: true,
          disabled: false,
        }),
      },
    });

    await withTestServer(missingEnvApp, async (baseUrl) => {
      const unauthRes = await fetch(`${baseUrl}/api/whatsapp/config`);
      assert.equal(unauthRes.status, 401);

      const cfgRes = await fetch(`${baseUrl}/api/whatsapp/config`, {
        headers: { Authorization: 'Bearer valid_tok' },
      });
      assert.equal(cfgRes.status, 200);
      const cfgBody = (await cfgRes.json()) as {
        configured: boolean;
        missingVars: string[];
        webhookPath: string;
      };
      assert.equal(cfgBody.configured, false);
      assert.ok(cfgBody.missingVars.includes('WHATSAPP_ACCESS_TOKEN'));
      assert.equal(cfgBody.webhookPath, '/api/whatsapp/webhook');

      const conn503 = await fetch(`${baseUrl}/api/whatsapp/test-connectivity`, {
        method: 'POST',
        headers: { Authorization: 'Bearer valid_tok' },
      });
      assert.equal(conn503.status, 503);
    });

    const configuredApp = createApiApp({
      whatsappGatewayDeps: {
        envOverride: {
          accessToken: 'EAAG_SUPER_SECRET_TOKEN',
          phoneNumberId: '1234567890',
          businessAccountId: '9876543210',
          appSecret: 'meta_app_secret_xyz',
          webhookVerifyToken: 'verify_tok_xyz',
        },
        verifyToken: async () => ({
          uid: 'uid_owner_1',
          email: 'owner@nexora.test',
          emailVerified: true,
          disabled: false,
        }),
        fetchFn: (async () =>
          new Response(
            JSON.stringify({
              display_phone_number: '+255 712 000 111',
              verified_name: 'NEXORA MAX Logistics',
              quality_rating: 'GREEN',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )) as typeof fetch,
      },
    });

    await withTestServer(configuredApp, async (baseUrl) => {
      const cfgRes = await fetch(`${baseUrl}/api/whatsapp/config`, {
        headers: { Authorization: 'Bearer valid_tok' },
      });
      assert.equal(cfgRes.status, 200);
      const rawText = await cfgRes.text();
      assert.ok(!rawText.includes('EAAG_SUPER_SECRET_TOKEN'));
      assert.ok(!rawText.includes('meta_app_secret_xyz'));
      assert.ok(!rawText.includes('verify_tok_xyz'));
      const cfgParsed = JSON.parse(rawText) as { configured: boolean; webhookConfigured: boolean };
      assert.equal(cfgParsed.configured, true);
      assert.equal(cfgParsed.webhookConfigured, true);

      const connOk = await fetch(`${baseUrl}/api/whatsapp/test-connectivity`, {
        method: 'POST',
        headers: { Authorization: 'Bearer valid_tok' },
      });
      assert.equal(connOk.status, 200);
      const connJson = (await connOk.json()) as { ok: boolean; verifiedName?: string };
      assert.equal(connJson.ok, true);
      assert.equal(connJson.verifiedName, 'NEXORA MAX Logistics');
      assert.match(cfgRes.headers.get('cache-control') || '', /no-store/i);

      // Diagnostics endpoint requires auth and never leaks secret values
      const diagUnauth = await fetch(`${baseUrl}/api/whatsapp/diagnostics`);
      assert.equal(diagUnauth.status, 401);
      const diagRes = await fetch(`${baseUrl}/api/whatsapp/diagnostics`, {
        headers: { Authorization: 'Bearer valid_tok' },
      });
      assert.equal(diagRes.status, 200);
      assert.match(diagRes.headers.get('cache-control') || '', /no-store/i);
      const diagText = await diagRes.text();
      assert.ok(!diagText.includes('EAAG_SUPER_SECRET_TOKEN'));
      assert.ok(!diagText.includes('meta_app_secret_xyz'));
      assert.ok(!diagText.includes('verify_tok_xyz'));
      const diagJson = JSON.parse(diagText) as {
        ok: boolean;
        sendingConfigured: boolean;
        webhookConfigured: boolean;
        variables: Record<string, boolean>;
      };
      assert.equal(diagJson.ok, true);
      assert.equal(diagJson.sendingConfigured, true);
      assert.equal(diagJson.webhookConfigured, true);
      assert.equal(diagJson.variables.WHATSAPP_ACCESS_TOKEN, true);
      assert.equal(diagJson.variables.WHATSAPP_PHONE_NUMBER_ID, true);
    });

    // Sending-only config: missing WABA ID and webhook vars MUST NOT block outgoing messages
    const sendOnlyApp = createApiApp({
      whatsappGatewayDeps: {
        envOverride: {
          accessToken: 'EAAG_SEND_ONLY_TOKEN',
          phoneNumberId: '555666777',
          businessAccountId: '',
          appSecret: '',
          webhookVerifyToken: '',
          ENABLE_WHATSAPP_GENERAL_MESSAGING: 'true',
        },
        verifyToken: async () => ({
          uid: 'uid_owner_1',
          email: 'owner@nexora.test',
          emailVerified: true,
          disabled: false,
        }),
        verifyBusinessAccess: async () => ({ ok: true, ownerId: 'uid_owner_1', isOwner: true }),
        getConversationById: async () => null,
        upsertConversationRecord: async () => {},
        getContactRecord: async () => null,
        upsertContactRecord: async () => {},
        getMessageById: async () => null,
        saveMessageRecord: async () => {},
        fetchFn: (async () =>
          new Response(
            JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: 'wamid.sendonly.1' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )) as typeof fetch,
      },
    });
    await withTestServer(sendOnlyApp, async (baseUrl) => {
      const cfgRes = await fetch(`${baseUrl}/api/whatsapp/config`, {
        headers: { Authorization: 'Bearer valid_tok' },
      });
      const cfgJson = (await cfgRes.json()) as {
        configured: boolean;
        sendingConfigured: boolean;
        businessAccountConfigured: boolean;
        webhookConfigured: boolean;
        missingSendingVars: string[];
        missingWebhookVars: string[];
      };
      assert.equal(cfgJson.configured, true);
      assert.equal(cfgJson.sendingConfigured, true);
      assert.equal(cfgJson.businessAccountConfigured, false);
      assert.equal(cfgJson.webhookConfigured, false);
      assert.deepEqual(cfgJson.missingSendingVars, []);
      assert.deepEqual(cfgJson.missingWebhookVars, ['WHATSAPP_APP_SECRET', 'WHATSAPP_WEBHOOK_VERIFY_TOKEN']);

      const sendRes = await fetch(`${baseUrl}/api/whatsapp/send-message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid_tok' },
        body: JSON.stringify({
          businessId: 'biz_1',
          customerPhone: '+255712345678',
          text: 'Hello without webhook vars!',
          messageMode: 'auto',
          consentGranted: true,
        }),
      });
      assert.equal(sendRes.status, 200);
      const sendJson = (await sendRes.json()) as { sent: boolean };
      assert.equal(sendJson.sent, true);

      // Webhook endpoints still enforce their own required variables
      const whGet = await fetch(`${baseUrl}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=t&hub.challenge=c`);
      assert.equal(whGet.status, 503);
      const whPost = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(whPost.status, 503);
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Automatic Tracking Link Send, Consent, Duplicate Prevention & Opt-Out
  // ---------------------------------------------------------------------------
  await test('3. POST /api/whatsapp/send-tracking validates consent, avoids duplicates, blocks opt-out, and dispatches Meta Cloud API', async () => {
    const messagesById = new Map<string, WhatsAppMessageRecord>();
    const conversationsById = new Map<string, WhatsAppConversationRecord>();
    const contactsById = new Map<string, WhatsAppContactRecord>();
    const metaPayloads: Array<Record<string, unknown>> = [];
    const shipment = makeSampleShipment();

    const app = createApiApp({
      whatsappGatewayDeps: {
        envOverride: {
          accessToken: 'EAAG_SECRET_TEST',
          phoneNumberId: '100200300',
          businessAccountId: '400500600',
          appSecret: 'app_secret_test_key',
          webhookVerifyToken: 'verify_secret_test',
          appUrl: 'https://nexora-max-ebon.vercel.app',
        },
        verifyToken: async (tok) =>
          tok === 'owner_tok'
            ? { uid: 'uid_owner_1', email: 'owner@nexora.test', emailVerified: true, disabled: false }
            : tok === 'outsider_tok'
              ? { uid: 'uid_outsider', email: 'other@nexora.test', emailVerified: true, disabled: false }
              : null,
        verifyBusinessAccess: async (_b, _t, uid, bizId) =>
          uid === 'uid_owner_1' && bizId === 'biz_wa_1'
            ? { ok: true, ownerId: 'uid_owner_1', isOwner: true }
            : { ok: false, status: 403, error: 'Forbidden' },
        getShipmentById: async (id) => (id === shipment.id ? shipment : null),
        getMessageById: async (id) => messagesById.get(id) ?? null,
        saveMessageRecord: async (rec) => {
          messagesById.set(rec.id, rec);
        },
        listMessagesByShipment: async (shpId, bizId) =>
          Array.from(messagesById.values()).filter(
            (m) => m.shipmentId === shpId && m.businessId === bizId,
          ),
        getContactRecord: async (key) => contactsById.get(key) ?? null,
        upsertContactRecord: async (rec) => {
          contactsById.set(rec.id, rec);
        },
        getConversationById: async (id) => conversationsById.get(id) ?? null,
        upsertConversationRecord: async (rec) => {
          conversationsById.set(rec.id, rec);
        },
        fetchFn: (async (url, init) => {
          const parsedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          if (String(url).includes('graph.facebook.com')) {
            metaPayloads.push(parsedBody);
          }
          return new Response(
            JSON.stringify({
              messaging_product: 'whatsapp',
              messages: [{ id: `wamid.HBgLMjU1NzEyMzQ1Njc4${metaPayloads.length}` }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }) as typeof fetch,
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // Unauthenticated -> 401
      const noAuth = await fetch(`${baseUrl}/api/whatsapp/send-tracking`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          shipmentId: shipment.id,
          customerPhone: '0712345678',
          dialCode: '+255',
          consentGranted: true,
        }),
      });
      assert.equal(noAuth.status, 401);

      // Outsider -> 403
      const forbidden = await fetch(`${baseUrl}/api/whatsapp/send-tracking`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer outsider_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          shipmentId: shipment.id,
          customerPhone: '0712345678',
          dialCode: '+255',
          consentGranted: true,
        }),
      });
      assert.equal(forbidden.status, 403);

      // Missing customer consent -> 400
      const noConsent = await fetch(`${baseUrl}/api/whatsapp/send-tracking`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          shipmentId: shipment.id,
          customerPhone: '0712345678',
          dialCode: '+255',
          consentGranted: false,
        }),
      });
      assert.equal(noConsent.status, 400);
      const noConsentJson = (await noConsent.json()) as { errorCode: string };
      assert.equal(noConsentJson.errorCode, 'CONSENT_REQUIRED');

      // Authorized first dispatch -> 200 & calls Meta Graph API once
      const sendOk = await fetch(`${baseUrl}/api/whatsapp/send-tracking`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          shipmentId: shipment.id,
          trackingCode: shipment.trackingCode,
          customerPhone: '0712345678',
          dialCode: '+255',
          recipientName: 'Amina Hassan',
          businessName: 'Kariakoo Traders',
          consentGranted: true,
          language: 'sw',
        }),
      });
      assert.equal(sendOk.status, 200);
      const sendBody = (await sendOk.json()) as {
        ok: boolean;
        sent: boolean;
        wamid: string;
        templateName: string;
      };
      assert.equal(sendBody.ok, true);
      assert.equal(sendBody.sent, true);
      assert.ok(sendBody.wamid.startsWith('wamid.'));
      assert.equal(sendBody.templateName, WHATSAPP_TEMPLATE_NAMES.shipment_created);
      assert.equal(metaPayloads.length, 1);
      assert.equal(metaPayloads[0].to, '255712345678');
      assert.equal(metaPayloads[0].type, 'template');

      // Duplicate dispatch with same milestone/recipient -> prevented without hitting Meta API
      const dupRes = await fetch(`${baseUrl}/api/whatsapp/send-tracking`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          shipmentId: shipment.id,
          customerPhone: '0712345678',
          dialCode: '+255',
          consentGranted: true,
        }),
      });
      assert.equal(dupRes.status, 200);
      const dupBody = (await dupRes.json()) as { duplicatePrevented: boolean; wamid: string };
      assert.equal(dupBody.duplicatePrevented, true);
      assert.equal(dupBody.wamid, sendBody.wamid);
      assert.equal(metaPayloads.length, 1);

      // Delivery logs query returns the persisted message
      const statusRes = await fetch(
        `${baseUrl}/api/whatsapp/status/${shipment.id}?businessId=biz_wa_1`,
        { headers: { Authorization: 'Bearer owner_tok' } },
      );
      assert.equal(statusRes.status, 200);
      const statusJson = (await statusRes.json()) as { messages: WhatsAppMessageRecord[] };
      assert.equal(statusJson.messages.length, 1);
      assert.equal(statusJson.messages[0].status, 'sent');

      // Opt-out via API blocks subsequent custom/milestone sends (409 RECIPIENT_OPTED_OUT)
      const optOutRes = await fetch(`${baseUrl}/api/whatsapp/opt-out`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          customerPhone: '0712345678',
          dialCode: '+255',
          optedOut: true,
          reason: 'Customer preference',
        }),
      });
      assert.equal(optOutRes.status, 200);

      const blockedRes = await fetch(`${baseUrl}/api/whatsapp/send-tracking`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          shipmentId: shipment.id,
          customerPhone: '0712345678',
          dialCode: '+255',
          consentGranted: true,
          idempotencyKey: 'manual_resend_after_optout',
        }),
      });
      assert.equal(blockedRes.status, 409);
      const blockedJson = (await blockedRes.json()) as { errorCode: string; optedOut: boolean };
      assert.equal(blockedJson.errorCode, 'RECIPIENT_OPTED_OUT');
      assert.equal(blockedJson.optedOut, true);
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Meta Webhook Verification, HMAC-SHA256 Signatures, Lifecycle & STOP/START
  // ---------------------------------------------------------------------------
  await test('4. Meta Webhook GET verification, X-Hub-Signature-256 HMAC validation, status lifecycle & STOP/START', async () => {
    const appSecret = 'meta_prod_app_secret_9911';
    const verifyToken = 'nexora_webhook_verify_secret_77';
    const nowFixedMs = Date.UTC(2026, 11, 17, 14, 0, 0);

    const messagesById = new Map<string, WhatsAppMessageRecord>([
      [
        'wamsg_seed_1',
        {
          id: 'wamsg_seed_1',
          businessId: 'biz_wa_1',
          ownerId: 'uid_owner_1',
          shipmentId: 'shp_wa_1',
          trackingCode: 'NXR-2026-WA7788',
          milestone: 'shipment_created',
          recipientPhoneE164: '+255712345678',
          recipientPhoneHash: 'hash_255712345678',
          templateName: 'nexora_shipment_registered',
          messageType: 'template',
          wamid: 'wamid.test.lifecycle.1',
          status: 'sent',
          consentGranted: true,
          sentByUid: 'uid_owner_1',
          publicUrl: 'https://nexora-max-ebon.vercel.app/track/NXR-2026-WA7788',
          createdAtIso: '2026-12-17T13:55:00.000Z',
          updatedAtIso: '2026-12-17T13:55:00.000Z',
        },
      ],
    ]);
    const contactsById = new Map<string, WhatsAppContactRecord>();
    const processedEvents = new Set<string>();
    const shipment = makeSampleShipment();
    const metaPayloads: Array<Record<string, unknown>> = [];

    const app = createApiApp({
      whatsappGatewayDeps: {
        envOverride: {
          accessToken: 'EAAG_SECRET_LIVE_LIKE',
          phoneNumberId: '100200300',
          businessAccountId: '400500600',
          appSecret,
          webhookVerifyToken: verifyToken,
        },
        nowMs: () => nowFixedMs,
        verifyToken: async () => ({
          uid: 'uid_driver_1',
          email: 'driver@nexora.test',
          emailVerified: true,
          disabled: false,
        }),
        verifyBusinessAccess: async () => ({ ok: false, status: 403, error: 'Not owner' }),
        getServiceAccessToken: async () => 'service_admin_tok',
        getShipmentById: async () => shipment,
        getMessageById: async (id) => messagesById.get(id) ?? null,
        findMessageByWamid: async (wamid) =>
          Array.from(messagesById.values()).find((m) => m.wamid === wamid) ?? null,
        saveMessageRecord: async (rec) => {
          messagesById.set(rec.id, rec);
        },
        updateMessageStatusById: async (id, updates) => {
          const cur = messagesById.get(id);
          if (cur) messagesById.set(id, { ...cur, ...updates });
        },
        getContactRecord: async (id) => contactsById.get(id) ?? null,
        upsertContactRecord: async (rec) => {
          contactsById.set(rec.id, rec);
        },
        getConversationById: async () => null,
        upsertConversationRecord: async () => undefined,
        findConversationsByPhoneHash: async () => [],
        hasWebhookEventBeenProcessed: async (eventId) => processedEvents.has(eventId),
        markWebhookEventProcessed: async (eventId) => {
          processedEvents.add(eventId);
        },
        fetchFn: (async (url, init) => {
          if (String(url).includes('graph.facebook.com')) {
            metaPayloads.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
          }
          return new Response(
            JSON.stringify({ messages: [{ id: `wamid.driver.${metaPayloads.length}` }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }) as typeof fetch,
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // A. Webhook GET challenge handshake
      const badChallenge = await fetch(
        `${baseUrl}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345`,
      );
      assert.equal(badChallenge.status, 403);

      const okChallenge = await fetch(
        `${baseUrl}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(
          verifyToken,
        )}&hub.challenge=CHALLENGE_9988`,
      );
      assert.equal(okChallenge.status, 200);
      assert.equal(await okChallenge.text(), 'CHALLENGE_9988');

      // B. Webhook POST rejects missing/invalid signature
      const statusPayloadStr = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [
                    {
                      id: 'wamid.test.lifecycle.1',
                      status: 'delivered',
                      timestamp: String(Math.floor(nowFixedMs / 1000)),
                    },
                    {
                      id: 'wamid.test.lifecycle.1',
                      status: 'read',
                      timestamp: String(Math.floor(nowFixedMs / 1000) + 5),
                    },
                  ],
                },
              },
            ],
          },
        ],
      });

      const missingSig = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: statusPayloadStr,
      });
      assert.equal(missingSig.status, 401);

      const badSig = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': `sha256=${'a'.repeat(64)}`,
        },
        body: statusPayloadStr,
      });
      assert.equal(badSig.status, 401);

      // Valid HMAC-SHA256 updates status -> delivered -> read
      const validHookRes = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaPayload(appSecret, statusPayloadStr),
        },
        body: statusPayloadStr,
      });
      assert.equal(validHookRes.status, 200);
      const hookJson = (await validHookRes.json()) as {
        processedCount: number;
        duplicateCount: number;
      };
      assert.equal(hookJson.processedCount, 2);
      assert.equal(hookJson.duplicateCount, 0);
      assert.equal(messagesById.get('wamsg_seed_1')?.status, 'read');
      assert.ok(messagesById.get('wamsg_seed_1')?.deliveredAtIso);
      assert.ok(messagesById.get('wamsg_seed_1')?.readAtIso);

      // Replaying the same webhook event deduplicates
      const replayRes = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaPayload(appSecret, statusPayloadStr),
        },
        body: statusPayloadStr,
      });
      const replayJson = (await replayRes.json()) as {
        processedCount: number;
        duplicateCount: number;
      };
      assert.equal(replayJson.processedCount, 0);
      assert.equal(replayJson.duplicateCount, 2);

      // C. Inbound STOP toggles global opt-out, then inbound START re-opts-in & opens 24h CSW
      const stopBody = JSON.stringify({
        entry: [
          {
            changes: [
              {
                value: {
                  messages: [
                    {
                      id: 'wamid.inbound.stop.1',
                      from: '255712345678',
                      timestamp: String(Math.floor(nowFixedMs / 1000)),
                      type: 'text',
                      text: { body: 'ACHA' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      const stopRes = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaPayload(appSecret, stopBody),
        },
        body: stopBody,
      });
      assert.equal(stopRes.status, 200);
      assert.equal(Array.from(contactsById.values())[0]?.optedOut, true);

      // Assigned driver milestone notification is blocked while opted out
      const driverBlocked = await fetch(`${baseUrl}/api/whatsapp/notify-milestone`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer driver_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          shipmentId: shipment.id,
          milestone: 'in_transit',
          customerPhone: '0712345678',
          dialCode: '+255',
          locationLabel: 'Morogoro',
          consentGranted: true,
        }),
      });
      assert.equal(driverBlocked.status, 409);

      // Customer replies START -> clears opt-out & allows driver milestone template notification
      const startBody = JSON.stringify({
        entry: [
          {
            changes: [
              {
                value: {
                  messages: [
                    {
                      id: 'wamid.inbound.start.1',
                      from: '255712345678',
                      timestamp: String(Math.floor(nowFixedMs / 1000) + 60),
                      type: 'text',
                      text: { body: 'START' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      const startRes = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaPayload(appSecret, startBody),
        },
        body: startBody,
      });
      assert.equal(startRes.status, 200);
      assert.equal(Array.from(contactsById.values())[0]?.optedOut, false);

      const driverOk = await fetch(`${baseUrl}/api/whatsapp/notify-milestone`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer driver_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          shipmentId: shipment.id,
          milestone: 'in_transit',
          customerPhone: '0712345678',
          dialCode: '+255',
          locationLabel: 'Morogoro Checkpoint',
          consentGranted: true,
          language: 'sw',
        }),
      });
      assert.equal(driverOk.status, 200);
      assert.equal(metaPayloads.length, 1);
      assert.equal(
        (metaPayloads[0].template as { name?: string })?.name,
        WHATSAPP_TEMPLATE_NAMES.in_transit,
      );
    });
  });

  // ---------------------------------------------------------------------------
  // 5. Offline-First GPS Queue Idempotency, Chronological Order & Sync Time
  // ---------------------------------------------------------------------------
  await test('5. Offline GPS queue deduplicates ping IDs, skips stale timestamps/Null Island, and persists lastGpsSyncAtIso', async () => {
    const origWindow = (globalThis as { window?: unknown }).window;
    const memStorage = makeMemoryStorage();
    (globalThis as { window?: unknown }).window = { localStorage: memStorage };

    try {
      const uid = 'uid_driver_offline_test';
      assert.equal(getLastGpsSyncAtIso(uid), null);
      setLastGpsSyncAtIso(uid, '2026-12-17T08:00:00.000Z');
      assert.equal(getLastGpsSyncAtIso(uid), '2026-12-17T08:00:00.000Z');

      // Unconsented ping is never queued
      queueOfflineGpsPing(uid, {
        id: 'ping_noconsent',
        shipmentId: 'shp_1',
        trackingCode: 'NXR-2026-1',
        latitude: -6.8,
        longitude: 39.2,
        capturedAtIso: '2026-12-17T08:01:00.000Z',
        gpsConsentGranted: false,
      });
      assert.equal(getQueuedOfflineGpsPings(uid).length, 0);

      // Duplicate ping ID is deduplicated
      queueOfflineGpsPing(uid, {
        id: 'ping_dup_1',
        shipmentId: 'shp_1',
        trackingCode: 'NXR-2026-1',
        latitude: -6.81,
        longitude: 39.22,
        capturedAtIso: '2026-12-17T08:05:00.000Z',
        gpsConsentGranted: true,
      });
      queueOfflineGpsPing(uid, {
        id: 'ping_dup_1',
        shipmentId: 'shp_1',
        trackingCode: 'NXR-2026-1',
        latitude: -6.81,
        longitude: 39.22,
        capturedAtIso: '2026-12-17T08:05:00.000Z',
        gpsConsentGranted: true,
      });
      assert.equal(getQueuedOfflineGpsPings(uid).length, 1);

      // Stale ping (older than shipment.lastGpsUpdateAt) & Null Island (0,0) are discarded cleanly during flush
      queueOfflineGpsPing(uid, {
        id: 'ping_null_island',
        shipmentId: 'shp_1',
        trackingCode: 'NXR-2026-1',
        latitude: 0,
        longitude: 0,
        capturedAtIso: '2026-12-17T09:00:00.000Z',
        gpsConsentGranted: true,
      });
      const shipmentNewer = makeSampleShipment({
        id: 'shp_1',
        lastGpsUpdateAt: '2026-12-17T08:30:00.000Z',
      });
      const flushRes = await flushOfflineGpsQueue({
        uid,
        shipments: [shipmentNewer],
        existingEvents: [],
        actorName: 'Juma Driver',
      });
      assert.equal(flushRes.remainingCount, 0);
      assert.equal(getQueuedOfflineGpsPings(uid).length, 0);

      // GPSLogger routes offline coordinates cleanly to queueOfflineFix when offline or network fails
      const queuedViaLogger: string[] = [];
      const logger = new GPSLogger({
        getCurrentUser: () => ({
          uid: 'uid_driver_1',
          email: 'driver@nexora.test',
          emailVerified: true,
        }),
        getShipmentById: async () => makeSampleShipment(),
        isOnline: () => false,
        queueOfflineFix: (_uid, shp, coords) => {
          queuedViaLogger.push(`${shp.id}:${coords.latitude},${coords.longitude}`);
        },
      });
      const loggerRes = await logger.persistAuthorizedCoordinates({
        shipmentId: 'shp_wa_1',
        consentGranted: true,
        existingEvents: [],
        coordinates: {
          latitude: -6.7924,
          longitude: 39.2083,
          accuracy: 12,
          capturedAtIso: '2026-12-17T10:00:00.000Z',
        },
        queueOfflineOnFailure: true,
      });
      assert.equal(loggerRes.persistedMode, 'offline_queued');
      assert.equal(queuedViaLogger.length, 1);
    } finally {
      (globalThis as { window?: unknown }).window = origWindow;
    }
  });

  // ---------------------------------------------------------------------------
  // 6. Firestore Rules & UI Consent / Secret Isolation Verification
  // ---------------------------------------------------------------------------
  await test('6. Firestore security rules, consent UI, and secret isolation boundaries hold', () => {
    const rulesSrc = fs.readFileSync('firestore.rules', 'utf8');
    assert.ok(
      rulesSrc.includes('match /whatsapp_messages/{messageId}') ||
        (rulesSrc.includes('function isWaColl(c)') && rulesSrc.includes("'whatsapp_messages'")),
    );
    assert.ok(
      rulesSrc.includes('match /whatsapp_webhook_events/{eventId}') ||
        (rulesSrc.includes('allow read, write: if false;') && !rulesSrc.includes("'whatsapp_webhook_events'")),
    );
    assert.ok(
      rulesSrc.includes('match /whatsapp_contacts/{contactId}') ||
        (rulesSrc.includes('function isWaColl(c)') && rulesSrc.includes("'whatsapp_contacts'")),
    );
    assert.ok(rulesSrc.includes('allow read, write: if false;'));
    assert.ok(rulesSrc.includes('whatsappConsentGranted'));

    const envExample = fs.readFileSync('.env.example', 'utf8');
    assert.ok(envExample.includes('WHATSAPP_ACCESS_TOKEN'));
    assert.ok(envExample.includes('WHATSAPP_PHONE_NUMBER_ID'));
    assert.ok(envExample.includes('WHATSAPP_BUSINESS_ACCOUNT_ID'));
    assert.ok(envExample.includes('WHATSAPP_APP_SECRET'));
    assert.ok(envExample.includes('WHATSAPP_WEBHOOK_VERIFY_TOKEN'));
    assert.ok(!envExample.includes('VITE_WHATSAPP'));

    const wizardSrc = fs.readFileSync('src/components/logistics/SajiliMzigoWizard.tsx', 'utf8');
    assert.ok(wizardSrc.includes('whatsappConsentGranted'));
    assert.ok(wizardSrc.includes('sendTrackingLinkWhatsAppApi'));
    assert.ok(!wizardSrc.includes('WHATSAPP_ACCESS_TOKEN'));

    const drawerSrc = fs.readFileSync('src/components/logistics/ShipmentDetailDrawer.tsx', 'utf8');
    assert.ok(drawerSrc.includes('fetchShipmentWhatsAppLogsApi'));
    assert.ok(drawerSrc.includes('sendTrackingLinkWhatsAppApi'));
    assert.ok(
      rulesSrc.includes('match /whatsapp_conversations/{conversationId}') ||
        (rulesSrc.includes('function isWaColl(c)') && rulesSrc.includes("'whatsapp_conversations'")),
    );
  });

  // ---------------------------------------------------------------------------
  // 7. Branded Receipt PDF Generator & Business Message Builders
  // ---------------------------------------------------------------------------
  await test('7. generateBrandedReceiptPdf creates valid PDF bytes and trilingual business text builders format accurately', async () => {
    const pdfBytes = await generateBrandedReceiptPdf({
      businessName: 'Kariakoo Traders Ltd',
      businessSubtitle: 'Retail & Wholesale · Wholesale Electronics',
      businessPhone: '+255712345678',
      businessLocation: 'Dar es Salaam',
      receiptNumber: 'RCP-2026-0042',
      saleDate: '2026-12-18',
      customerName: 'Amina Hassan',
      customerPhone: '+255755112233',
      paymentStatus: 'partial',
      paymentMethodLabel: 'M-Pesa / Mobile Money',
      items: [
        {
          productName: 'Kilombero Sugar 1kg',
          sku: 'SUG-001',
          quantity: 4,
          unit: 'kg',
          unitPriceLabel: 'TZS 3,500',
          lineTotalLabel: 'TZS 14,000',
        },
        {
          productName: 'Mchele Super 5kg',
          sku: 'RIC-005',
          quantity: 2,
          unit: 'bag',
          unitPriceLabel: 'TZS 15,000',
          lineTotalLabel: 'TZS 30,000',
        },
      ],
      subtotalLabel: 'TZS 44,000',
      discountLabel: 'TZS 2,000',
      taxLabel: 'TZS 0',
      totalLabel: 'TZS 42,000',
      amountPaidLabel: 'TZS 30,000',
      balanceDueLabel: 'TZS 12,000',
      dueDate: '2026-12-25',
      language: 'sw',
    });
    const pdfHeader = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
    assert.equal(pdfHeader, '%PDF-');
    assert.ok(pdfBytes.length > 1000);

    const receiptMsg = buildWhatsAppReceiptTextMessage({
      businessName: 'Kariakoo Traders Ltd',
      receiptNumber: 'RCP-2026-0042',
      customerName: 'Amina Hassan',
      saleDate: '2026-12-18',
      totalLabel: 'TZS 42,000',
      amountPaidLabel: 'TZS 30,000',
      balanceDueLabel: 'TZS 12,000',
      paymentStatus: 'partial',
      paymentMethodLabel: 'Mobile Money',
      items: [
        {
          productName: 'Kilombero Sugar 1kg',
          quantity: 4,
          unitPriceLabel: 'TZS 3,500',
          lineTotalLabel: 'TZS 14,000',
        },
      ],
      language: 'en',
    });
    assert.ok(receiptMsg.includes('RCP-2026-0042'));
    assert.ok(receiptMsg.includes('TZS 42,000'));
    assert.ok(receiptMsg.includes('NEXORA MAX'));

    const reminderMsg = buildWhatsAppDebtReminderTextMessage({
      businessName: 'Kariakoo Traders Ltd',
      debtorName: 'Juma Ally',
      remainingBalanceLabel: 'TZS 85,000',
      dueDate: '2026-12-16',
      isOverdue: true,
      daysDelta: -2,
      language: 'sw',
    });
    assert.ok(reminderMsg.includes('TZS 85,000'));
    assert.ok(reminderMsg.includes('Juma Ally'));

    const confirmMsg = buildWhatsAppDebtPaymentConfirmTextMessage({
      businessName: 'Kariakoo Traders Ltd',
      debtorName: 'Juma Ally',
      amountPaidLabel: 'TZS 85,000',
      remainingBalanceLabel: 'TZS 0',
      isSettled: true,
      paymentDate: '2026-12-18',
      paymentMethodLabel: 'Cash',
      language: 'fr',
    });
    assert.ok(confirmMsg.includes('TZS 85,000'));

    const invShareMsg = buildWhatsAppInventoryShareTextMessage({
      businessName: 'Kariakoo Traders Ltd',
      title: 'Weekly Stock Catalog',
      items: [{ name: 'Kilombero Sugar', quantity: 40, unit: 'kg', priceLabel: 'TZS 3,500' }],
      language: 'en',
    });
    assert.ok(invShareMsg.includes('Kilombero Sugar'));
    assert.ok(invShareMsg.includes('TZS 3,500'));
  });

  // ---------------------------------------------------------------------------
  // 8. Business Automation Routes: Receipts, Debt Reminders, Inventory, Connect Inbox & Retry
  // ---------------------------------------------------------------------------
  await test('8. Business WhatsApp routes handle PDF receipt, debt reminder/confirm, inventory, 24h inbox, retry, and inbound conversations', async () => {
    const messagesById = new Map<string, WhatsAppMessageRecord>();
    const conversationsById = new Map<string, WhatsAppConversationRecord>();
    const contactsById = new Map<string, WhatsAppContactRecord>();
    const processedEvents = new Set<string>();
    const metaCalls: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    let nowFixedMs = Date.UTC(2026, 11, 18, 10, 0, 0);
    const appSecret = 'biz_app_secret_001';

    const app = createApiApp({
      whatsappGatewayDeps: {
        envOverride: {
          accessToken: 'EAAG_BIZ_SECRET',
          phoneNumberId: '9988776655',
          businessAccountId: '5544332211',
          appSecret,
          webhookVerifyToken: 'biz_verify_001',
          appUrl: 'https://nexora-max-ebon.vercel.app',
          ENABLE_WHATSAPP_GENERAL_MESSAGING: 'true',
        },
        nowMs: () => nowFixedMs,
        verifyToken: async (tok) =>
          tok === 'owner_tok'
            ? { uid: 'uid_owner_1', email: 'owner@nexora.test', emailVerified: true, disabled: false }
            : null,
        verifyBusinessAccess: async (_b, _t, uid, bizId) =>
          uid === 'uid_owner_1' && bizId === 'biz_wa_1'
            ? { ok: true, ownerId: 'uid_owner_1', isOwner: true }
            : { ok: false, status: 403, error: 'Forbidden' },
        getServiceAccessToken: async () => 'service_admin_tok',
        getMessageById: async (id) => messagesById.get(id) ?? null,
        findMessageByWamid: async (wamid) =>
          Array.from(messagesById.values()).find((m) => m.wamid === wamid) ?? null,
        saveMessageRecord: async (rec) => {
          messagesById.set(rec.id, rec);
        },
        updateMessageStatusById: async (id, updates) => {
          const cur = messagesById.get(id);
          if (cur) messagesById.set(id, { ...cur, ...updates });
        },
        getContactRecord: async (id) => contactsById.get(id) ?? null,
        upsertContactRecord: async (rec) => {
          contactsById.set(rec.id, rec);
        },
        getConversationById: async (id) => conversationsById.get(id) ?? null,
        upsertConversationRecord: async (rec) => {
          conversationsById.set(rec.id, rec);
        },
        listConversationsByBusiness: async (bizId) =>
          Array.from(conversationsById.values()).filter((c) => c.businessId === bizId),
        listMessagesByEntity: async ({ businessId, relatedEntityType, relatedEntityId, conversationId }) =>
          Array.from(messagesById.values()).filter(
            (m) =>
              m.businessId === businessId &&
              (!relatedEntityType || m.relatedEntityType === relatedEntityType) &&
              (!relatedEntityId || m.relatedEntityId === relatedEntityId) &&
              (!conversationId || m.conversationId === conversationId),
          ),
        findConversationsByPhoneHash: async (phoneHash) =>
          Array.from(conversationsById.values()).filter((c) => c.customerPhoneHash === phoneHash),
        hasWebhookEventBeenProcessed: async (eid) => processedEvents.has(eid),
        markWebhookEventProcessed: async (eid) => {
          processedEvents.add(eid);
        },
        fetchFn: (async (url, init) => {
          const urlStr = String(url);
          if (urlStr.endsWith('/media')) {
            metaCalls.push({ url: urlStr, body: null });
            return new Response(JSON.stringify({ id: 'media_pdf_123' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          const bodyObj =
            typeof init?.body === 'string'
              ? (JSON.parse(init.body) as Record<string, unknown>)
              : null;
          metaCalls.push({ url: urlStr, body: bodyObj });
          if (metaCalls.length === 999) {
            return new Response(JSON.stringify({ error: { message: 'Temporary error' } }), {
              status: 500,
            });
          }
          return new Response(
            JSON.stringify({ messages: [{ id: `wamid.biz.${metaCalls.length}` }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }) as typeof fetch,
      },
    });

    await withTestServer(app, async (baseUrl) => {
      // A. Receipt outside 24h CSW falls back cleanly to template (no PDF document upload)
      const rcptOutside = await fetch(`${baseUrl}/api/whatsapp/send-receipt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          saleId: 'sale_1',
          receiptNumber: 'RCP-001',
          businessName: 'Kariakoo Traders',
          customerName: 'Neema Mushi',
          customerPhone: '0712999888',
          dialCode: '+255',
          saleDate: '2026-12-18',
          paymentStatus: 'paid',
          paymentMethodLabel: 'Cash',
          items: [
            {
              productName: 'Sugar 1kg',
              quantity: 2,
              unit: 'kg',
              unitPriceLabel: 'TZS 3,500',
              lineTotalLabel: 'TZS 7,000',
            },
          ],
          subtotalLabel: 'TZS 7,000',
          totalLabel: 'TZS 7,000',
          amountPaidLabel: 'TZS 7,000',
          consentGranted: true,
          attachPdf: true,
          language: 'en',
        }),
      });
      assert.equal(rcptOutside.status, 200);
      const rcptOutsideJson = (await rcptOutside.json()) as {
        sent: boolean;
        conversationId: string;
        pdfAttached: boolean;
        withinServiceWindow: boolean;
      };
      assert.equal(rcptOutsideJson.sent, true);
      assert.equal(rcptOutsideJson.withinServiceWindow, false);
      assert.equal(rcptOutsideJson.pdfAttached, false);

      // B. Send-message inside NEXORA CONNECT blocks free-form text when outside 24h CSW
      const convId = rcptOutsideJson.conversationId;
      const blockedText = await fetch(`${baseUrl}/api/whatsapp/send-message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          conversationId: convId,
          customerPhone: '+255712999888',
          customerName: 'Neema Mushi',
          text: 'Free text outside 24h',
          messageMode: 'text',
          consentGranted: true,
        }),
      });
      assert.equal(blockedText.status, 409);
      const blockedTextJson = (await blockedText.json()) as { errorCode: string };
      assert.equal(blockedTextJson.errorCode, 'OUTSIDE_24H_WINDOW');

      // C. Customer sends inbound WhatsApp message via webhook -> populates conversation + opens 24h CSW
      const inboundStr = JSON.stringify({
        entry: [
          {
            changes: [
              {
                value: {
                  contacts: [{ wa_id: '255712999888', profile: { name: 'Neema Mushi' } }],
                  messages: [
                    {
                      id: 'wamid.inbound.neema.1',
                      from: '255712999888',
                      timestamp: String(Math.floor(nowFixedMs / 1000)),
                      type: 'text',
                      text: { body: 'Asante, tafadhali nitumie risiti ya PDF.' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      const hookInbound = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256': signMetaPayload(appSecret, inboundStr),
        },
        body: inboundStr,
      });
      assert.equal(hookInbound.status, 200);

      // Verify conversations endpoint returns unread thread & thread messages include inbound reply
      const convListRes = await fetch(
        `${baseUrl}/api/whatsapp/conversations?businessId=biz_wa_1`,
        { headers: { Authorization: 'Bearer owner_tok' } },
      );
      assert.equal(convListRes.status, 200);
      const convListJson = (await convListRes.json()) as {
        conversations: WhatsAppConversationRecord[];
        totalUnread: number;
      };
      assert.equal(convListJson.conversations.length, 1);
      assert.equal(convListJson.conversations[0].id, convId);
      assert.equal(convListJson.conversations[0].unreadCount, 1);

      const threadRes = await fetch(
        `${baseUrl}/api/whatsapp/conversations/${encodeURIComponent(convId)}/messages?businessId=biz_wa_1&markRead=true`,
        { headers: { Authorization: 'Bearer owner_tok' } },
      );
      assert.equal(threadRes.status, 200);
      const threadJson = (await threadRes.json()) as {
        conversation: WhatsAppConversationRecord;
        messages: WhatsAppMessageRecord[];
      };
      assert.equal(threadJson.conversation.unreadCount, 0);
      assert.ok(threadJson.messages.some((m) => m.direction === 'inbound'));

      // D. Now inside 24h CSW: send-receipt uploads branded A4 PDF and sends document message!
      const rcptInside = await fetch(`${baseUrl}/api/whatsapp/send-receipt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          saleId: 'sale_2',
          receiptNumber: 'RCP-002',
          businessName: 'Kariakoo Traders',
          customerName: 'Neema Mushi',
          customerPhone: '0712999888',
          dialCode: '+255',
          saleDate: '2026-12-18',
          paymentStatus: 'paid',
          paymentMethodLabel: 'Mobile Money',
          items: [
            {
              productName: 'Sugar 1kg',
              quantity: 5,
              unit: 'kg',
              unitPriceLabel: 'TZS 3,500',
              lineTotalLabel: 'TZS 17,500',
            },
          ],
          subtotalLabel: 'TZS 17,500',
          totalLabel: 'TZS 17,500',
          amountPaidLabel: 'TZS 17,500',
          consentGranted: true,
          attachPdf: true,
          language: 'sw',
        }),
      });
      assert.equal(rcptInside.status, 200);
      const rcptInsideJson = (await rcptInside.json()) as {
        sent: boolean;
        pdfAttached: boolean;
        withinServiceWindow: boolean;
      };
      assert.equal(rcptInsideJson.sent, true);
      assert.equal(rcptInsideJson.withinServiceWindow, true);
      assert.equal(rcptInsideJson.pdfAttached, true);

      // E. Debt reminder + payment confirmation + Inventory share + free-form Connect reply
      const debtRemRes = await fetch(`${baseUrl}/api/whatsapp/send-debt-reminder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          debtId: 'debt_1',
          kind: 'reminder',
          businessName: 'Kariakoo Traders',
          debtorName: 'Neema Mushi',
          customerPhone: '0712999888',
          dialCode: '+255',
          remainingBalanceLabel: 'TZS 20,000',
          dueDate: '2026-12-20',
          consentGranted: true,
          language: 'sw',
        }),
      });
      assert.equal(debtRemRes.status, 200);

      const debtPayRes = await fetch(`${baseUrl}/api/whatsapp/send-debt-reminder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          debtId: 'debt_1',
          kind: 'payment_confirmation',
          businessName: 'Kariakoo Traders',
          debtorName: 'Neema Mushi',
          customerPhone: '0712999888',
          dialCode: '+255',
          amountPaidLabel: 'TZS 20,000',
          remainingBalanceLabel: 'TZS 0',
          isSettled: true,
          paymentMethodLabel: 'Cash',
          consentGranted: true,
          language: 'sw',
        }),
      });
      assert.equal(debtPayRes.status, 200);

      const invRes = await fetch(`${baseUrl}/api/whatsapp/send-inventory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          businessName: 'Kariakoo Traders',
          customerPhone: '0712999888',
          dialCode: '+255',
          title: 'Daily Price List',
          items: [{ name: 'Rice 5kg', quantity: 10, unit: 'bag', priceLabel: 'TZS 15,000' }],
          consentGranted: true,
          language: 'en',
        }),
      });
      assert.equal(invRes.status, 200);

      const connectReply = await fetch(`${baseUrl}/api/whatsapp/send-message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          conversationId: convId,
          customerPhone: '+255712999888',
          customerName: 'Neema Mushi',
          text: 'Risiti yako na uthibitisho wa malipo vimetumwa.',
          messageMode: 'text',
          consentGranted: true,
        }),
      });
      assert.equal(connectReply.status, 200);
      const lastTextCall = metaCalls[metaCalls.length - 1]?.body as Record<string, unknown>;
      assert.equal(lastTextCall?.type, 'text');
      assert.equal(lastTextCall?.image, undefined);
      assert.equal(lastTextCall?.document, undefined);

      // E2. Empty submission rejected in EN, SW, FR
      for (const [lang, expectedRegex] of [
        ['en', /Message text or media attachment/i],
        ['sw', /andika ujumbe au ambatanisha/i],
        ['fr', /saisir un message ou joindre/i],
      ] as const) {
        const emptyRes = await fetch(`${baseUrl}/api/whatsapp/send-message`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
          body: JSON.stringify({
            businessId: 'biz_wa_1',
            customerPhone: '+255712999888',
            text: '   ',
            messageMode: 'auto',
            consentGranted: true,
            language: lang,
          }),
        });
        assert.equal(emptyRes.status, 400);
        const emptyJson = (await emptyRes.json()) as { errorCode: string; error: string };
        assert.equal(emptyJson.errorCode, 'EMPTY_MESSAGE');
        assert.match(emptyJson.error, expectedRegex);
      }

      // E3. Non-HTTPS mediaUrl rejected
      const badMediaRes = await fetch(`${baseUrl}/api/whatsapp/send-message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          conversationId: convId,
          customerPhone: '+255712999888',
          mediaUrl: 'http://insecure.example.com/photo.jpg',
          mediaType: 'image',
          messageMode: 'auto',
          consentGranted: true,
          language: 'en',
        }),
      });
      assert.equal(badMediaRes.status, 400);
      const badMediaJson = (await badMediaRes.json()) as { errorCode: string };
      assert.equal(badMediaJson.errorCode, 'INVALID_MEDIA_URL');

      // E4. Media-only image accepted inside 24h CSW (no caption when text empty)
      const imgOnlyRes = await fetch(`${baseUrl}/api/whatsapp/send-message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          conversationId: convId,
          customerPhone: '+255712999888',
          mediaUrl: 'https://res.cloudinary.com/demo/image/upload/v1/sample.jpg',
          mediaType: 'image',
          filename: 'sample.jpg',
          messageMode: 'auto',
          consentGranted: true,
        }),
      });
      assert.equal(imgOnlyRes.status, 200);
      const lastImgCall = metaCalls[metaCalls.length - 1]?.body as {
        type?: string;
        image?: { link?: string; caption?: string };
      };
      assert.equal(lastImgCall?.type, 'image');
      assert.equal(lastImgCall?.image?.link, 'https://res.cloudinary.com/demo/image/upload/v1/sample.jpg');
      assert.equal(lastImgCall?.image?.caption, undefined);

      // E5. Media-only PDF document accepted inside 24h CSW
      const docOnlyRes = await fetch(`${baseUrl}/api/whatsapp/send-message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          conversationId: convId,
          customerPhone: '+255712999888',
          mediaUrl: 'https://res.cloudinary.com/demo/raw/upload/v1/invoice.pdf',
          mediaType: 'document',
          filename: 'invoice.pdf',
          messageMode: 'auto',
          consentGranted: true,
        }),
      });
      assert.equal(docOnlyRes.status, 200);
      const lastDocCall = metaCalls[metaCalls.length - 1]?.body as {
        type?: string;
        document?: { link?: string; filename?: string };
      };
      assert.equal(lastDocCall?.type, 'document');
      assert.equal(lastDocCall?.document?.filename, 'invoice.pdf');

      // E6. Missing consent rejected
      const noConsentRes = await fetch(`${baseUrl}/api/whatsapp/send-message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          customerPhone: '+255799111222',
          text: 'Hello!',
          messageMode: 'auto',
          consentGranted: false,
        }),
      });
      assert.equal(noConsentRes.status, 400);
      const noConsentJson = (await noConsentRes.json()) as { errorCode: string };
      assert.equal(noConsentJson.errorCode, 'CONSENT_REQUIRED');

      // E7. New customer outside 24h window with messageMode='auto' uses approved template with message text
      const newCustRes = await fetch(`${baseUrl}/api/whatsapp/send-message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({
          businessId: 'biz_wa_1',
          businessName: 'Kariakoo Traders',
          customerPhone: '+255799333444',
          customerName: 'Juma',
          text: 'Habari Juma, oda yako ipo tayari.',
          messageMode: 'auto',
          consentGranted: true,
          language: 'sw',
        }),
      });
      assert.equal(newCustRes.status, 200);
      const newCustJson = (await newCustRes.json()) as {
        sent: boolean;
        usedTemplate: boolean;
        outsideServiceWindow: boolean;
      };
      assert.equal(newCustJson.sent, true);
      assert.equal(newCustJson.usedTemplate, true);
      assert.equal(newCustJson.outsideServiceWindow, true);
      const lastTplCall = metaCalls[metaCalls.length - 1]?.body as {
        type?: string;
        template?: { name?: string };
      };
      assert.equal(lastTplCall?.type, 'template');
      assert.equal(lastTplCall?.template?.name, 'nexora_customer_connect_update');

      // F. Retry failed message updates status to sent
      messagesById.set('wamsg_failed_seed', {
        id: 'wamsg_failed_seed',
        businessId: 'biz_wa_1',
        ownerId: 'uid_owner_1',
        category: 'connect_message',
        direction: 'outbound',
        conversationId: convId,
        relatedEntityType: 'conversation',
        relatedEntityId: convId,
        recipientName: 'Neema Mushi',
        recipientPhoneE164: '+255712999888',
        recipientPhoneHash: 'hash_neema',
        templateName: '',
        messageType: 'text',
        bodyText: 'Retry hello from business!',
        status: 'failed',
        consentGranted: true,
        withinServiceWindow: true,
        sentByUid: 'uid_owner_1',
        errorCode: 'META_500',
        errorMessage: 'Temporary upstream timeout',
        createdAtIso: new Date(nowFixedMs).toISOString(),
        updatedAtIso: new Date(nowFixedMs).toISOString(),
      });
      const retryRes = await fetch(`${baseUrl}/api/whatsapp/retry/wamsg_failed_seed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner_tok' },
        body: JSON.stringify({ businessId: 'biz_wa_1' }),
      });
      assert.equal(retryRes.status, 200);
      assert.equal(messagesById.get('wamsg_failed_seed')?.status, 'sent');
    });
  });

  // ---------------------------------------------------------------------------
  // 9. Locale Key Parity & Frontend Secret Isolation Sweep
  // ---------------------------------------------------------------------------
  await test('9. Trilingual locale parity (en/sw/fr) for whatsappBiz and zero server secrets in src/', () => {
    const flattenKeys = (obj: unknown, prefix = ''): string[] => {
      if (!obj || typeof obj !== 'object') return [prefix];
      return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
        flattenKeys(v, prefix ? `${prefix}.${k}` : k),
      );
    };
    const enKeys = flattenKeys(en.whatsappBiz).sort();
    const swKeys = flattenKeys(sw.whatsappBiz).sort();
    const frKeys = flattenKeys(fr.whatsappBiz).sort();
    assert.deepEqual(swKeys, enKeys);
    assert.deepEqual(frKeys, enKeys);
    assert.equal(en.messages.tabs.whatsapp, 'WhatsApp');
    assert.equal(sw.messages.tabs.whatsapp, 'WhatsApp');
    assert.equal(fr.messages.tabs.whatsapp, 'WhatsApp');

    const modalSrc = fs.readFileSync('src/components/whatsapp/WhatsAppDispatchModal.tsx', 'utf8');
    const waServiceSrc = fs.readFileSync('src/services/whatsappService.ts', 'utf8');
    const msgSrc = fs.readFileSync('src/pages/MessagesPage.tsx', 'utf8');
    for (const s of [modalSrc, waServiceSrc, msgSrc]) {
      assert.ok(!s.includes('WHATSAPP_ACCESS_TOKEN'));
      assert.ok(!s.includes('WHATSAPP_APP_SECRET'));
      assert.ok(!s.includes('WHATSAPP_WEBHOOK_VERIFY_TOKEN'));
    }
  });

  console.log(`\nALL WHATSAPP CLOUD API & OFFLINE GPS TESTS PASSED (${passed}/${passed}).`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
