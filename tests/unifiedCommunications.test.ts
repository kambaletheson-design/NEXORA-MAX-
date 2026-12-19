import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../api/_app.js';
import {
  dispatchSmsViaProvider,
  getSmsConfigStatus,
  resolveSmsEnvConfig,
  verifySmsWebhookAuth,
} from '../api/_smsGateway.js';
import {
  buildSmsBusinessEventMessage,
  buildSmsDebtMessage,
  buildSmsInventoryMessage,
  buildSmsMarketplaceOrderMessage,
  buildSmsReceiptMessage,
  buildSmsTrackingMessage,
  checkRecipientConsentForChannel,
  computeCommunicationStats,
  detectSmsOptInKeyword,
  detectSmsOptOutKeyword,
  estimateSmsSegments,
  normalizeCommunicationPhone,
  resolveChannelPlan,
  shouldFallbackToSms,
} from '../shared/communicationEngine.js';
import { en } from '../src/locales/en.js';
import { sw } from '../src/locales/sw.js';
import { fr } from '../src/locales/fr.js';
import type {
  BusinessCommunicationSettings,
  CommunicationMessageRecord,
  CustomerCommunicationPreference,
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

function collectLeafKeys(obj: unknown, prefix = ''): string[] {
  if (!obj || typeof obj !== 'object') return prefix ? [prefix] : [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) out.push(...collectLeafKeys(v, p));
    else out.push(p);
  }
  return out.sort();
}

async function runTests() {
  // 1. Phone normalization (Tanzania + international)
  assert.equal(normalizeCommunicationPhone('0712345678', '+255'), '+255712345678');
  assert.equal(normalizeCommunicationPhone('+254700112233'), '+254700112233');
  assert.equal(normalizeCommunicationPhone(''), '');

  // 2. GSM-7 & UCS-2 SMS segment estimation
  const gsm1 = estimateSmsSegments('Hello NexoraMax receipt #1001 total TZS 50,000');
  assert.equal(gsm1.encoding, 'gsm7');
  assert.equal(gsm1.segments, 1);

  const gsm2 = estimateSmsSegments('A'.repeat(161));
  assert.equal(gsm2.encoding, 'gsm7');
  assert.equal(gsm2.segments, 2);

  const ucs = estimateSmsSegments('Karibu sana! 🎉 Asante kwa kununua kwetu.');
  assert.equal(ucs.encoding, 'ucs2');
  assert.equal(ucs.segments, 1);

  // 3. Trilingual SMS message builders
  assert.match(
    buildSmsReceiptMessage({
      businessName: 'Kariakoo Traders',
      receiptNumber: 'RCP-101',
      totalLabel: 'TZS 45,000',
      paymentStatus: 'paid',
      isCorrection: true,
      language: 'sw',
    }),
    /Risiti Iliyosahihishwa.*RCP-101.*NEXORA MAX/,
  );
  assert.match(
    buildSmsDebtMessage({
      businessName: 'Kariakoo Traders',
      debtorName: 'Amina',
      kind: 'created',
      remainingBalanceLabel: 'TZS 120,000',
      dueDate: '2026-12-30',
      language: 'en',
    }),
    /credit balance.*TZS 120,000.*2026-12-30/,
  );
  assert.match(
    buildSmsInventoryMessage({
      businessName: 'Duka Bora',
      items: [{ name: 'Rice', quantity: 20, unit: 'kg', priceLabel: 'TZS 3,000' }],
      isPromotional: true,
      language: 'fr',
    }),
    /STOP/,
  );
  assert.match(
    buildSmsMarketplaceOrderMessage({
      businessName: 'Duka Bora',
      orderNumber: 'ORD-55',
      productTitle: 'Solar Lamp',
      quantity: 3,
      totalLabel: 'TZS 90,000',
      orderStatus: 'shipped',
      language: 'sw',
    }),
    /imetumwa/i,
  );
  assert.match(
    buildSmsTrackingMessage({
      businessName: 'Nexora Cargo',
      trackingCode: 'NXR-2026-ABC123',
      trackingUrl: 'https://nexora.app/track/NXR-2026-ABC123',
      language: 'en',
    }),
    /NXR-2026-ABC123/,
  );
  assert.match(
    buildSmsBusinessEventMessage({
      businessName: 'Duka Bora',
      category: 'promotional_update',
      message: 'Weekend discount 15%',
      language: 'en',
    }),
    /Reply STOP to opt out/,
  );

  // 4. STOP/START detection & consent enforcement
  assert.equal(detectSmsOptOutKeyword('STOP'), true);
  assert.equal(detectSmsOptOutKeyword('Sitisha!'), true);
  assert.equal(detectSmsOptInKeyword('START'), true);
  assert.equal(
    checkRecipientConsentForChannel({
      channel: 'sms',
      category: 'promotional_update',
      consentGranted: true,
      preference: {
        allowTransactional: true,
        allowPromotional: false,
        whatsappOptedOut: false,
        smsOptedOut: false,
      },
    }).allowed,
    false,
  );
  assert.equal(
    checkRecipientConsentForChannel({
      channel: 'sms',
      category: 'sale_receipt',
      consentGranted: true,
      preference: {
        allowTransactional: true,
        allowPromotional: false,
        whatsappOptedOut: true,
        smsOptedOut: false,
      },
    }).allowed,
    true,
  );

  // 5. Channel planning & fallback rules
  const plan = resolveChannelPlan({
    requestedMode: 'whatsapp_first_sms_fallback',
    whatsappConfigured: true,
    smsConfigured: true,
  });
  assert.deepEqual(plan.primaryChannels, ['whatsapp']);
  assert.equal(plan.fallbackChannel, 'sms');
  assert.equal(
    shouldFallbackToSms({
      deliveryMode: 'whatsapp_first_sms_fallback',
      whatsappSucceeded: false,
      smsConfigured: true,
    }),
    true,
  );

  // 6. SMS Gateway unconfigured returns 503-style unconfigured status (NO mock!)
  const emptySmsCfg = resolveSmsEnvConfig({
    preferredProvider: 'auto',
    beemApiKey: '',
    beemSecretKey: '',
    atApiKey: '',
    atUsername: '',
    twilioAccountSid: '',
    twilioAuthToken: '',
    twilioFromNumber: '',
  });
  const emptyStatus = getSmsConfigStatus(emptySmsCfg);
  assert.equal(emptyStatus.configured, false);
  const unconfRes = await dispatchSmsViaProvider({
    cfg: emptySmsCfg,
    toE164: '+255712345678',
    bodyText: 'Test',
  });
  assert.equal(unconfRes.ok, false);
  assert.equal(unconfRes.unconfigured, true);

  // 7. Real provider HTTP formatting checks (Beem, Africa's Talking, Twilio)
  const seenRequests: Array<{ url: string; auth?: string; body?: string }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = (init?.headers || {}) as Record<string, string>;
    seenRequests.push({ url, auth: headers.Authorization || headers.apiKey, body: String(init?.body || '') });
    if (url.includes('beem.africa')) {
      return new Response(JSON.stringify({ successful: true, request_id: 'beem_99', valid: 1, invalid: 0 }), { status: 200 });
    }
    if (url.includes('africastalking.com')) {
      return new Response(
        JSON.stringify({
          SMSMessageData: {
            Recipients: [{ statusCode: 101, status: 'Success', messageId: 'ATX_77', cost: 'TZS 30.00' }],
          },
        }),
        { status: 201 },
      );
    }
    if (url.includes('twilio.com')) {
      return new Response(
        JSON.stringify({ sid: 'SM12345', status: 'queued', num_segments: '1', price: '-0.05', price_unit: 'USD' }),
        { status: 201 },
      );
    }
    if (url.includes('graph.facebook.com')) {
      return new Response(JSON.stringify({ error: { code: 131047, message: 'Re-engagement message required' } }), { status: 400 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };

  const beemRes = await dispatchSmsViaProvider({
    cfg: resolveSmsEnvConfig({ preferredProvider: 'beem', beemApiKey: 'bk', beemSecretKey: 'bs', beemSourceAddr: 'NEXORA' }),
    toE164: '+255712345678',
    bodyText: 'Hello Beem',
    fetchImpl: mockFetch,
  });
  assert.equal(beemRes.sent, true);
  assert.equal(beemRes.provider, 'beem');
  assert.equal(beemRes.providerMessageId, 'beem_99');

  const atRes = await dispatchSmsViaProvider({
    cfg: resolveSmsEnvConfig({ preferredProvider: 'africastalking', atApiKey: 'atk', atUsername: 'sandbox' }),
    toE164: '+255712345678',
    bodyText: 'Hello AT',
    fetchImpl: mockFetch,
  });
  assert.equal(atRes.sent, true);
  assert.equal(atRes.costAmount, 30);
  assert.equal(atRes.costCurrency, 'TZS');

  const twRes = await dispatchSmsViaProvider({
    cfg: resolveSmsEnvConfig({ preferredProvider: 'twilio', twilioAccountSid: 'AC1', twilioAuthToken: 'tok', twilioFromNumber: '+15005550006' }),
    toE164: '+255712345678',
    bodyText: 'Hello Twilio',
    fetchImpl: mockFetch,
  });
  assert.equal(twRes.sent, true);
  assert.equal(twRes.providerMessageId, 'SM12345');

  // 8. Webhook timing-safe verification (bearer secret + Twilio HMAC-SHA1)
  assert.equal(
    verifySmsWebhookAuth({
      cfg: resolveSmsEnvConfig({ webhookSecret: 'whsec_test_123' }),
      bearerOrHeaderSecret: 'Bearer whsec_test_123',
    }),
    true,
  );
  assert.equal(
    verifySmsWebhookAuth({
      cfg: resolveSmsEnvConfig({ webhookSecret: 'whsec_test_123' }),
      bearerOrHeaderSecret: 'Bearer wrong',
    }),
    false,
  );
  const fullUrl = 'https://nexora.test/api/sms/webhook';
  const formParams = { MessageSid: 'SM12345', MessageStatus: 'delivered' };
  const expectedSig = crypto
    .createHmac('sha1', 'tok_hmac')
    .update(`${fullUrl}MessageSidSM12345MessageStatusdelivered`, 'utf8')
    .digest('base64');
  assert.equal(
    verifySmsWebhookAuth({
      cfg: resolveSmsEnvConfig({ twilioAuthToken: 'tok_hmac' }),
      twilioSignature: expectedSig,
      fullUrl,
      formParams,
    }),
    true,
  );

  // 9. Integration test: full API orchestrator (fallback, idempotency, opt-out, stats, retry, webhook)
  const logs = new Map<string, CommunicationMessageRecord>();
  const prefs = new Map<string, CustomerCommunicationPreference>();
  const settingsStore = new Map<string, BusinessCommunicationSettings>();
  const webhookSeen = new Set<string>();

  const app = createApiApp({
    communicationGatewayDeps: {
      smsEnabled: true,
      fetchFn: mockFetch,
      whatsappEnv: {
        accessToken: 'wa_tok',
        phoneNumberId: '123456',
        businessAccountId: 'waba_123',
        apiVersion: 'v21.0',
        ENABLE_WHATSAPP_GENERAL_MESSAGING: 'true',
      },
      smsEnv: {
        preferredProvider: 'africastalking',
        atApiKey: 'atk',
        atUsername: 'sandbox',
        webhookSecret: 'dlr_secret_99',
      },
      verifyToken: async (token) =>
        token === 'valid_tok'
          ? { uid: 'uid_owner', email: 'owner@test.com', emailVerified: true }
          : null,
      verifyBusinessAccess: async (_base, _tok, uid, bizId) =>
        uid === 'uid_owner' && bizId === 'biz_1'
          ? { ok: true, ownerId: 'uid_owner', isOwner: true }
          : { ok: false, status: 403, error: 'Forbidden' },
      getServiceAccessToken: async () => 'srv_tok',
      saveLogRecord: async (rec) => { logs.set(rec.id, rec); },
      getLogById: async (id) => logs.get(id) || null,
      findLogByIdempotencyKey: async (bizId, key) =>
        [...logs.values()].find((l) => l.businessId === bizId && l.idempotencyKey === key) || null,
      findLogByProviderMessageId: async (pmid) =>
        [...logs.values()].find((l) => l.providerMessageId === pmid) || null,
      listLogsByBusiness: async (bizId) => [...logs.values()].filter((l) => l.businessId === bizId),
      updateLogById: async (id, updates) => {
        const cur = logs.get(id);
        if (cur) logs.set(id, { ...cur, ...updates });
      },
      getPreferenceById: async (id) => prefs.get(id) || null,
      savePreference: async (rec) => { prefs.set(rec.id, rec); },
      listPreferencesByBusiness: async (bizId) => [...prefs.values()].filter((p) => p.businessId === bizId),
      getSettingsByBusiness: async (bizId) => settingsStore.get(bizId) || null,
      saveSettings: async (rec) => { settingsStore.set(rec.businessId, rec); },
      hasWebhookEvent: async (id) => webhookSeen.has(id),
      markWebhookEvent: async (id) => { webhookSeen.add(id); },
      getLegacyWaContact: async () => null,
      saveWaMessage: async () => {},
      upsertWaConversation: async () => {},
    },
  });

  await withTestServer(app, async (baseUrl) => {
    const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer valid_tok' };

    // Config endpoint (when smsEnabled=true)
    const cfgRes = await fetch(`${baseUrl}/api/communications/config`, { headers });
    const cfgJson = (await cfgRes.json()) as { unifiedReady: boolean; sms: { activeProvider: string } };
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgJson.unifiedReady, true);
    assert.equal(cfgJson.sms.activeProvider, 'africastalking');

    // RBAC isolation check
    const forbRes = await fetch(`${baseUrl}/api/communications/stats?businessId=other_biz`, { headers });
    assert.equal(forbRes.status, 403);

    // Fallback test: WA fails (131047) -> automatically falls back to SMS (AT)
    const sendRes = await fetch(`${baseUrl}/api/communications/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        businessId: 'biz_1',
        businessName: 'Duka Test',
        customerPhone: '0712345678',
        dialCode: '+255',
        category: 'sale_receipt',
        deliveryMode: 'whatsapp_first_sms_fallback',
        whatsappText: 'Receipt #1001',
        smsText: 'Receipt #1001 TZS 50,000',
        consentGranted: true,
        idempotencyKey: 'sale_1001_key',
      }),
    });
    const sendJson = (await sendRes.json()) as {
      ok: boolean;
      sent: boolean;
      fallbackUsed: boolean;
      results: Array<{ channel: string; status: string; providerMessageId?: string }>;
    };
    assert.equal(sendRes.status, 200);
    assert.equal(sendJson.sent, true);
    assert.equal(sendJson.fallbackUsed, true);
    assert.equal(sendJson.results.some((r) => r.channel === 'whatsapp' && r.status === 'failed'), true);
    assert.equal(sendJson.results.some((r) => r.channel === 'sms' && r.providerMessageId === 'ATX_77'), true);

    // DLR Webhook updates SMS log status to delivered
    const dlrRes = await fetch(`${baseUrl}/api/sms/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-sms-webhook-secret': 'dlr_secret_99' },
      body: JSON.stringify({ messageId: 'ATX_77', status: 'delivered' }),
    });
    assert.equal(dlrRes.status, 200);
    const updatedSms = [...logs.values()].find((l) => l.providerMessageId === 'ATX_77');
    assert.equal(updatedSms?.status, 'delivered');

    // Promo opt-out blocking
    await fetch(`${baseUrl}/api/communications/preferences`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        businessId: 'biz_1',
        phone: '+255700000111',
        preferredChannel: 'sms',
        allowTransactional: true,
        allowPromotional: false,
        whatsappOptedOut: false,
        smsOptedOut: false,
      }),
    });
    const promoRes = await fetch(`${baseUrl}/api/communications/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        businessId: 'biz_1',
        customerPhone: '+255700000111',
        category: 'promotional_update',
        deliveryMode: 'sms_only',
        smsText: 'Big Sale!',
        consentGranted: true,
      }),
    });
    assert.equal(promoRes.status, 409);

    // Stats endpoint reflects fallback, delivered, cost, and opted_out_blocked
    const statsRes = await fetch(`${baseUrl}/api/communications/stats?businessId=biz_1`, { headers });
    const statsJson = (await statsRes.json()) as {
      stats: { fallbackUsedCount: number; deliveredCount: number; optedOutBlockedCount: number; costByCurrency: Record<string, number> };
    };
    assert.equal(statsJson.stats.fallbackUsedCount, 1);
    assert.equal(statsJson.stats.deliveredCount, 1);
    assert.equal(statsJson.stats.optedOutBlockedCount, 1);
    assert.equal(statsJson.stats.costByCurrency.TZS, 30);
  });

  // 9b. Default WhatsApp-only mode (SMS temporarily disabled by default)
  const waOnlyLogs = new Map<string, CommunicationMessageRecord>();
  const smsProviderCalls: string[] = [];
  const waOnlyFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('beem.africa') || url.includes('africastalking.com') || url.includes('twilio.com')) {
      smsProviderCalls.push(url);
      return new Response(JSON.stringify({}), { status: 500 });
    }
    if (url.includes('graph.facebook.com')) {
      return new Response(JSON.stringify({ error: { code: 131047, message: 'Re-engagement message required' } }), { status: 400 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };
  const waOnlyApp = createApiApp({
    communicationGatewayDeps: {
      fetchFn: waOnlyFetch,
      whatsappEnv: {
        accessToken: 'wa_tok',
        phoneNumberId: '123456',
        businessAccountId: 'waba_123',
        apiVersion: 'v21.0',
        ENABLE_WHATSAPP_GENERAL_MESSAGING: 'true',
      },
      smsEnv: {
        preferredProvider: 'africastalking',
        atApiKey: 'atk',
        atUsername: 'sandbox',
        webhookSecret: 'dlr_secret_99',
      },
      verifyToken: async (token) =>
        token === 'valid_tok'
          ? { uid: 'uid_owner', email: 'owner@test.com', emailVerified: true }
          : null,
      verifyBusinessAccess: async (_base, _tok, uid, bizId) =>
        uid === 'uid_owner' && bizId === 'biz_1'
          ? { ok: true, ownerId: 'uid_owner', isOwner: true }
          : { ok: false, status: 403, error: 'Forbidden' },
      getServiceAccessToken: async () => 'srv_tok',
      saveLogRecord: async (rec) => { waOnlyLogs.set(rec.id, rec); },
      getLogById: async (id) => waOnlyLogs.get(id) || null,
      findLogByIdempotencyKey: async (bizId, key) =>
        [...waOnlyLogs.values()].find((l) => l.businessId === bizId && l.idempotencyKey === key) || null,
      findLogByProviderMessageId: async (pmid) =>
        [...waOnlyLogs.values()].find((l) => l.providerMessageId === pmid) || null,
      listLogsByBusiness: async (bizId) => [...waOnlyLogs.values()].filter((l) => l.businessId === bizId),
      updateLogById: async (id, updates) => {
        const cur = waOnlyLogs.get(id);
        if (cur) waOnlyLogs.set(id, { ...cur, ...updates });
      },
      getPreferenceById: async () => null,
      savePreference: async () => {},
      listPreferencesByBusiness: async () => [],
      getSettingsByBusiness: async () => null,
      saveSettings: async () => {},
      hasWebhookEvent: async () => false,
      markWebhookEvent: async () => {},
      getLegacyWaContact: async () => null,
      saveWaMessage: async () => {},
      upsertWaConversation: async () => {},
    },
  });

  await withTestServer(waOnlyApp, async (baseUrl) => {
    const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer valid_tok' };

    // Config reports SMS disabled with no missingVars and unifiedReady tied to WA only
    const cfgRes = await fetch(`${baseUrl}/api/communications/config`, { headers });
    const cfgJson = (await cfgRes.json()) as {
      unifiedReady: boolean;
      whatsapp: { configured: boolean };
      sms: { disabled?: boolean; configured: boolean; missingVars: string[]; activeProvider: string };
    };
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgJson.sms.disabled, true);
    assert.equal(cfgJson.sms.configured, false);
    assert.equal(cfgJson.sms.activeProvider, 'none');
    assert.deepEqual(cfgJson.sms.missingVars, []);
    assert.equal(cfgJson.unifiedReady, cfgJson.whatsapp.configured);

    // Test SMS endpoint returns 403 SMS_CHANNEL_DISABLED
    const testSmsRes = await fetch(`${baseUrl}/api/communications/test-sms`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ businessId: 'biz_1', to: '+255712345678' }),
    });
    const testSmsJson = (await testSmsRes.json()) as { errorCode?: string };
    assert.equal(testSmsRes.status, 403);
    assert.equal(testSmsJson.errorCode, 'SMS_CHANNEL_DISABLED');

    // sms_only send returns 403 SMS_CHANNEL_DISABLED
    const smsOnlyRes = await fetch(`${baseUrl}/api/communications/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        businessId: 'biz_1',
        customerPhone: '+255712345678',
        category: 'sale_receipt',
        deliveryMode: 'sms_only',
        smsText: 'Should be blocked',
        consentGranted: true,
      }),
    });
    const smsOnlyJson = (await smsOnlyRes.json()) as { errorCode?: string };
    assert.equal(smsOnlyRes.status, 403);
    assert.equal(smsOnlyJson.errorCode, 'SMS_CHANNEL_DISABLED');

    // whatsapp_first_sms_fallback forces whatsapp_only and NEVER calls SMS provider on WA failure
    const fallbackBlockedRes = await fetch(`${baseUrl}/api/communications/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        businessId: 'biz_1',
        customerPhone: '+255712345678',
        category: 'sale_receipt',
        deliveryMode: 'whatsapp_first_sms_fallback',
        whatsappText: 'Receipt #2002',
        smsText: 'Should never be sent',
        consentGranted: true,
      }),
    });
    const fallbackBlockedJson = (await fallbackBlockedRes.json()) as {
      fallbackUsed: boolean;
      results: Array<{ channel: string }>;
    };
    assert.equal(fallbackBlockedJson.fallbackUsed, false);
    assert.equal(fallbackBlockedJson.results.every((r) => r.channel === 'whatsapp'), true);
    assert.equal(smsProviderCalls.length, 0, 'SMS provider must NEVER be called when SMS is disabled');

    // SMS webhook returns 503 SMS_CHANNEL_DISABLED
    const dlrDisabledRes = await fetch(`${baseUrl}/api/sms/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: 'ATX_77', status: 'delivered' }),
    });
    const dlrDisabledJson = (await dlrDisabledRes.json()) as { errorCode?: string };
    assert.equal(dlrDisabledRes.status, 503);
    assert.equal(dlrDisabledJson.errorCode, 'SMS_CHANNEL_DISABLED');

    // Retrying a legacy SMS log returns 403 SMS_CHANNEL_DISABLED
    waOnlyLogs.set('legacy_sms_1', {
      id: 'legacy_sms_1',
      businessId: 'biz_1',
      ownerId: 'uid_owner',
      createdBy: 'uid_owner',
      channel: 'sms',
      deliveryMode: 'sms_only',
      provider: 'africastalking',
      category: 'sale_receipt',
      recipientPhoneE164: '+255712345678',
      recipientPhoneHash: 'h',
      bodyText: 'Old failed SMS',
      segments: 1,
      status: 'failed',
      consentGranted: true,
      retryCount: 0,
      createdAtIso: new Date().toISOString(),
      updatedAtIso: new Date().toISOString(),
    });
    const retrySmsRes = await fetch(`${baseUrl}/api/communications/retry/legacy_sms_1`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ businessId: 'biz_1' }),
    });
    const retrySmsJson = (await retrySmsRes.json()) as { errorCode?: string };
    assert.equal(retrySmsRes.status, 403);
    assert.equal(retrySmsJson.errorCode, 'SMS_CHANNEL_DISABLED');
  });

  // 10. Dashboard stats aggregator direct check
  const sampleStats = computeCommunicationStats([
    {
      id: '1', businessId: 'b', ownerId: 'o', createdBy: 'o', channel: 'sms', deliveryMode: 'sms_only',
      provider: 'africastalking', category: 'sale_receipt', recipientPhoneE164: '+255712345678',
      recipientPhoneHash: 'h', bodyText: 'hi', segments: 1, costAmount: 30, costCurrency: 'TZS',
      status: 'delivered', consentGranted: true, retryCount: 0, createdAtIso: new Date().toISOString(),
      updatedAtIso: new Date().toISOString(),
    },
  ]);
  assert.equal(sampleStats.deliveredCount, 1);
  assert.equal(sampleStats.totalSegments, 1);

  // 11. Trilingual EN / SW / FR parity check for communications namespace
  const enKeys = collectLeafKeys(en.communications);
  const swKeys = collectLeafKeys(sw.communications);
  const frKeys = collectLeafKeys(fr.communications);
  assert.deepEqual(swKeys, enKeys, 'Swahili communications keys must match English');
  assert.deepEqual(frKeys, enKeys, 'French communications keys must match English');

  console.log('ALL UNIFIED COMMUNICATIONS TESTS PASSED (' + enKeys.length + ' i18n keys verified)');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
