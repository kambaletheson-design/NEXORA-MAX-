import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp } from '../api/_app.js';
import { isWhatsAppGeneralMessagingEnabled } from '../api/_whatsappRoutes.js';
import { FEATURE_FLAGS } from '../src/config/featureFlags.js';
import {
  ALL_INSTANT_EVENT_TYPES,
  buildBriefingDocId,
  buildEveningSummary,
  buildInstantEventNotification,
  buildMorningBriefing,
  DEFAULT_EVENING_TIME,
  DEFAULT_MORNING_TIME,
  formatMoneyClean,
  getLocalClockParts,
  isDailySlotDue,
  isInstantEventEnabled,
  isQuietHoursActive,
  shiftIsoDate,
} from '../shared/automatedNotificationsEngine.js';
import { en } from '../src/locales/en.js';
import { sw } from '../src/locales/sw.js';
import { fr } from '../src/locales/fr.js';
import type { Shipment } from '../src/types/domain.js';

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

function makeSampleShipment(): Shipment {
  return {
    id: 'shp_track_only_1',
    businessId: 'biz_auto_1',
    ownerId: 'uid_owner_1',
    createdBy: 'uid_owner_1',
    trackingCode: 'NXR-2026-TRK101',
    cargoDescription: 'Coffee Beans',
    weightKg: 120,
    origin: 'Arusha',
    destination: 'Dar es Salaam',
    deliveryFee: 250000,
    status: 'shipment_created',
    scheduledDate: '2026-12-19',
    recipientName: 'Neema Juma',
    recipientPhone: '0712345678',
    recipientDialCode: '+255',
    whatsappConsentGranted: true,
  };
}

async function runTests() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Morning (07:00) & Evening (19:00) schedules + duplicate prevention
  await test('1. Morning (07:00) & Evening (19:00) daily slots respect time and prevent duplicates', () => {
    assert.equal(DEFAULT_MORNING_TIME, '07:00');
    assert.equal(DEFAULT_EVENING_TIME, '19:00');

    // 2026-12-19 03:59 UTC == 06:59 EAT (Africa/Dar_es_Salaam UTC+3)
    const beforeMorning = new Date('2026-12-19T03:59:00.000Z');
    // 2026-12-19 04:05 UTC == 07:05 EAT
    const afterMorning = new Date('2026-12-19T04:05:00.000Z');
    // 2026-12-19 16:01 UTC == 19:01 EAT
    const afterEvening = new Date('2026-12-19T16:01:00.000Z');

    assert.equal(
      isDailySlotDue({
        enabled: true,
        targetTime: '07:00',
        defaultTime: DEFAULT_MORNING_TIME,
        timezone: 'Africa/Dar_es_Salaam',
        now: beforeMorning,
      }).due,
      false,
    );

    const morningDue = isDailySlotDue({
      enabled: true,
      targetTime: '07:00',
      defaultTime: DEFAULT_MORNING_TIME,
      timezone: 'Africa/Dar_es_Salaam',
      now: afterMorning,
    });
    assert.equal(morningDue.due, true);
    assert.equal(morningDue.dateKey, '2026-12-19');

    // Duplicate prevention: already sent today
    assert.equal(
      isDailySlotDue({
        enabled: true,
        targetTime: '07:00',
        defaultTime: DEFAULT_MORNING_TIME,
        timezone: 'Africa/Dar_es_Salaam',
        lastSentDate: '2026-12-19',
        now: afterMorning,
      }).due,
      false,
    );

    // Disabled slot
    assert.equal(
      isDailySlotDue({
        enabled: false,
        defaultTime: DEFAULT_MORNING_TIME,
        timezone: 'Africa/Dar_es_Salaam',
        now: afterMorning,
      }).due,
      false,
    );

    // Evening not due at 07:05 EAT, due at 19:01 EAT
    assert.equal(
      isDailySlotDue({
        enabled: true,
        defaultTime: DEFAULT_EVENING_TIME,
        timezone: 'Africa/Dar_es_Salaam',
        now: afterMorning,
      }).due,
      false,
    );
    assert.equal(
      isDailySlotDue({
        enabled: true,
        defaultTime: DEFAULT_EVENING_TIME,
        timezone: 'Africa/Dar_es_Salaam',
        now: afterEvening,
      }).due,
      true,
    );

    // Deterministic doc IDs prevent duplicates across retries
    assert.equal(
      buildBriefingDocId('biz_1', 'morning', '2026-12-19'),
      buildBriefingDocId('biz_1', 'morning', '2026-12-19'),
    );
    assert.notEqual(
      buildBriefingDocId('biz_1', 'morning', '2026-12-19'),
      buildBriefingDocId('biz_1', 'evening', '2026-12-19'),
    );
  });

  // 2. Timezone accuracy across EAC & global zones + date rollover
  await test('2. Timezone conversion works across Africa/Dar_es_Salaam, Nairobi, Kinshasa, Paris, and UTC', () => {
    // 2026-12-19 23:30 UTC
    const utcLate = new Date('2026-12-19T23:30:00.000Z');
    const dar = getLocalClockParts(utcLate, 'Africa/Dar_es_Salaam'); // UTC+3 -> 2026-12-20 02:30
    const nbo = getLocalClockParts(utcLate, 'Africa/Nairobi'); // UTC+3 -> 2026-12-20 02:30
    const kin = getLocalClockParts(utcLate, 'Africa/Kinshasa'); // UTC+1 -> 2026-12-20 00:30
    const par = getLocalClockParts(utcLate, 'Europe/Paris'); // UTC+1 -> 2026-12-20 00:30
    const utc = getLocalClockParts(utcLate, 'UTC'); // UTC -> 2026-12-19 23:30

    assert.equal(dar.dateKey, '2026-12-20');
    assert.equal(dar.hour, 2);
    assert.equal(nbo.dateKey, '2026-12-20');
    assert.equal(kin.dateKey, '2026-12-20');
    assert.equal(kin.hour, 0);
    assert.equal(par.dateKey, '2026-12-20');
    assert.equal(utc.dateKey, '2026-12-19');
    assert.equal(utc.hour, 23);

    // Date rollover helper
    assert.equal(shiftIsoDate('2026-12-20', -1), '2026-12-19');
    assert.equal(shiftIsoDate('2027-01-01', -1), '2026-12-31');
    // Invalid timezone safely falls back to Dar es Salaam
    assert.equal(getLocalClockParts(utcLate, 'Invalid/Nowhere').timezone, 'Africa/Dar_es_Salaam');
  });

  // 3. Quiet hours (overnight wrap & same-day window)
  await test('3. Quiet hours accurately hold push alerts overnight and during same-day windows', () => {
    const overnight = { enabled: true, start: '22:00', end: '06:00' };
    // 23:30 EAT (20:30 UTC) -> quiet
    assert.equal(isQuietHoursActive(new Date('2026-12-19T20:30:00.000Z'), 'Africa/Dar_es_Salaam', overnight), true);
    // 05:59 EAT (02:59 UTC) -> quiet
    assert.equal(isQuietHoursActive(new Date('2026-12-19T02:59:00.000Z'), 'Africa/Dar_es_Salaam', overnight), true);
    // 06:00 EAT (03:00 UTC) -> allowed
    assert.equal(isQuietHoursActive(new Date('2026-12-19T03:00:00.000Z'), 'Africa/Dar_es_Salaam', overnight), false);
    // 14:00 EAT (11:00 UTC) -> allowed
    assert.equal(isQuietHoursActive(new Date('2026-12-19T11:00:00.000Z'), 'Africa/Dar_es_Salaam', overnight), false);

    // Same-day quiet hours 13:00–15:00
    const sameDay = { enabled: true, start: '13:00', end: '15:00' };
    assert.equal(isQuietHoursActive(new Date('2026-12-19T10:30:00.000Z'), 'Africa/Dar_es_Salaam', sameDay), true);
    assert.equal(isQuietHoursActive(new Date('2026-12-19T12:00:00.000Z'), 'Africa/Dar_es_Salaam', sameDay), false);

    // Disabled quiet hours never suppress
    assert.equal(isQuietHoursActive(new Date('2026-12-19T20:30:00.000Z'), 'Africa/Dar_es_Salaam', { enabled: false, start: '22:00', end: '06:00' }), false);
    // Equal start/end means no window
    assert.equal(isQuietHoursActive(new Date('2026-12-19T20:30:00.000Z'), 'Africa/Dar_es_Salaam', { enabled: true, start: '00:00', end: '00:00' }), false);
  });

  // 4. All 6 instant event notifications & preference gating
  await test('4. All 6 instant event types produce localized, idempotent notifications and respect toggles', () => {
    assert.equal(ALL_INSTANT_EVENT_TYPES.length, 6);
    for (const eventType of ALL_INSTANT_EVENT_TYPES) {
      assert.equal(isInstantEventEnabled(eventType, undefined), true);
      assert.equal(isInstantEventEnabled(eventType, { [eventType]: false }), false);
      assert.equal(isInstantEventEnabled(eventType, { [eventType]: true }), true);

      for (const language of ['sw', 'en', 'fr'] as const) {
        const res = buildInstantEventNotification({
          businessId: 'biz_1',
          businessName: 'Mlimani Mart',
          eventType,
          entityId: 'ent_123',
          dedupeKey: 'v1',
          language,
          currency: 'KES',
          amount: 12500,
          customerName: 'Baraka',
          productName: 'Maize Flour 2kg',
          quantity: 2,
          minStockLevel: 10,
          orderNumber: 'ORD-77',
          trackingCode: 'NXR-2026-ABC',
          statusLabel: 'In Transit',
          dueDate: '2026-12-22',
        });
        assert.ok(res.title.length > 5);
        assert.ok(res.message.length > 5);
        assert.ok(res.route.startsWith('/'));
        assert.equal(res.id, res.fingerprint);
        // Same input yields identical ID (idempotent)
        const res2 = buildInstantEventNotification({
          businessId: 'biz_1',
          businessName: 'Mlimani Mart',
          eventType,
          entityId: 'ent_123',
          dedupeKey: 'v1',
          language,
          currency: 'KES',
          amount: 12500,
        });
        assert.equal(res.id, res2.id);
      }
    }
  });

  // 5. Multilingual morning/evening briefings, authentic null vs 0, and currency formatting
  await test('5. Morning & Evening briefings render EN/SW/FR, honor currency, and distinguish null from 0', () => {
    assert.equal(formatMoneyClean(150000, 'TZS'), 'TZS 150,000');
    assert.equal(formatMoneyClean(125.5, 'USD'), 'USD 125.50');

    const mNullEn = buildMorningBriefing({
      businessId: 'biz_1',
      businessName: 'Alpha Shop',
      currency: 'TZS',
      language: 'en',
      reportDate: '2026-12-19',
      previousDate: '2026-12-18',
      previousDaySalesTotal: null,
      previousDaySalesCount: 0,
      outstandingDebtTotal: 50000,
      outstandingDebtCount: 2,
      approachingDebtsCount: 1,
      overdueDebtsCount: 1,
      lowStockCount: 3,
      outOfStockCount: 1,
      pendingOrdersCount: 4,
      activeShipmentsCount: 2,
      delayedShipmentsCount: 0,
    });
    assert.match(mNullEn.message, /no records yet/i);
    assert.match(mNullEn.message, /TZS 50,000/);
    assert.equal(mNullEn.priority, 'high');

    const mZeroSw = buildMorningBriefing({
      businessId: 'biz_1',
      businessName: 'Alpha Shop',
      currency: 'KES',
      language: 'sw',
      reportDate: '2026-12-19',
      previousDate: '2026-12-18',
      previousDaySalesTotal: 0,
      previousDaySalesCount: 0,
      outstandingDebtTotal: 0,
      outstandingDebtCount: 0,
      approachingDebtsCount: 0,
      overdueDebtsCount: 0,
      lowStockCount: 0,
      outOfStockCount: 0,
      pendingOrdersCount: 0,
      activeShipmentsCount: 0,
      delayedShipmentsCount: 0,
    });
    assert.match(mZeroSw.message, /KES 0 \(0\)/);
    assert.ok(!mZeroSw.message.includes('hakuna rekodi bado'));

    const eFr = buildEveningSummary({
      businessId: 'biz_1',
      businessName: 'Boutique Nord',
      currency: 'USD',
      language: 'fr',
      reportDate: '2026-12-19',
      salesTotal: 420.5,
      salesCount: 6,
      expensesTotal: null,
      expensesCount: 0,
      debtPaymentsReceivedToday: 100,
      debtPaymentsCountToday: 1,
      outstandingDebtTotal: 250,
      lowStockCount: 2,
      stockMovementsToday: 5,
      ordersTodayCount: 3,
      shipmentsUpdatedToday: 1,
    });
    assert.match(eFr.message, /USD 420\.50/);
    assert.match(eFr.message, /aucune donnée/i);
    assert.match(eFr.message, /USD 100/);
  });

  // 6. WhatsApp Tracking-Only Enforcement & SMS Disabled
  await test('6. WhatsApp defaults to tracking-links-only (403 on general routes, 200 on send-tracking) & SMS is disabled', async () => {
    assert.equal(FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING, false);
    assert.equal(FEATURE_FLAGS.ENABLE_SMS_CHANNEL, false);
    assert.equal(isWhatsAppGeneralMessagingEnabled(), false);

    const shipment = makeSampleShipment();
    const app = createApiApp({
      whatsappGatewayDeps: {
        envOverride: {
          accessToken: 'EAAG_TEST_TRACK_ONLY',
          phoneNumberId: '100200300',
          businessAccountId: '400500600',
          appSecret: 'sec_test',
          webhookVerifyToken: 'ver_test',
          appUrl: 'https://nexora-max-ebon.vercel.app',
        },
        verifyToken: async () => ({
          uid: 'uid_owner_1',
          email: 'owner@nexora.test',
          emailVerified: true,
          disabled: false,
        }),
        verifyBusinessAccess: async () => ({ ok: true, ownerId: 'uid_owner_1', isOwner: true }),
        getShipmentById: async (id) => (id === shipment.id ? shipment : null),
        getMessageById: async () => null,
        saveMessageRecord: async () => {},
        listMessagesByShipment: async () => [],
        getContactRecord: async () => null,
        upsertContactRecord: async () => {},
        getConversationById: async () => null,
        upsertConversationRecord: async () => {},
        fetchFn: (async () =>
          new Response(
            JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: 'wamid.track.only.1' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )) as typeof fetch,
      },
      communicationGatewayDeps: {
        verifyToken: async () => ({
          uid: 'uid_owner_1',
          email: 'owner@nexora.test',
          emailVerified: true,
        }),
        verifyBusinessAccess: async () => ({ ok: true, ownerId: 'uid_owner_1', isOwner: true }),
      },
    });

    await withTestServer(app, async (baseUrl) => {
      const cfgRes = await fetch(`${baseUrl}/api/whatsapp/config`, {
        headers: { Authorization: 'Bearer tok' },
      });
      assert.equal(cfgRes.status, 200);
      const cfg = (await cfgRes.json()) as {
        trackingOnlyMode: boolean;
        generalMessagingEnabled: boolean;
      };
      assert.equal(cfg.trackingOnlyMode, true);
      assert.equal(cfg.generalMessagingEnabled, false);

      // General endpoints must return 403 WHATSAPP_TRACKING_ONLY_MODE
      for (const path of [
        '/api/whatsapp/send-receipt',
        '/api/whatsapp/send-debt-reminder',
        '/api/whatsapp/send-inventory',
        '/api/whatsapp/send-message',
      ]) {
        const res = await fetch(`${baseUrl}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
          body: JSON.stringify({
            businessId: 'biz_auto_1',
            customerPhone: '+255712345678',
            text: 'Hello',
            consentGranted: true,
          }),
        });
        assert.equal(res.status, 403, `Expected 403 on ${path}, got ${res.status}`);
        const json = (await res.json()) as { errorCode?: string };
        assert.equal(json.errorCode, 'WHATSAPP_TRACKING_ONLY_MODE');
      }

      // Unified communications non-tracking category must return 403
      const commRes = await fetch(`${baseUrl}/api/communications/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({
          businessId: 'biz_auto_1',
          category: 'sale_receipt',
          recipientPhone: '+255712345678',
          consentGranted: true,
        }),
      });
      assert.equal(commRes.status, 403);
      const commJson = (await commRes.json()) as { errorCode?: string };
      assert.equal(commJson.errorCode, 'WHATSAPP_TRACKING_ONLY_MODE');

      // Tracking link endpoint remains active
      const trackRes = await fetch(`${baseUrl}/api/whatsapp/send-tracking`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' },
        body: JSON.stringify({
          businessId: 'biz_auto_1',
          shipmentId: shipment.id,
          trackingCode: shipment.trackingCode,
          customerPhone: '0712345678',
          dialCode: '+255',
          recipientName: 'Neema Juma',
          businessName: 'Arusha Cargo',
          consentGranted: true,
          language: 'en',
        }),
      });
      assert.equal(trackRes.status, 200);
      const trackJson = (await trackRes.json()) as { ok: boolean; sent: boolean };
      assert.equal(trackJson.ok, true);
      assert.equal(trackJson.sent, true);
    });
  });

  // 7. Strict EN/SW/FR translation key parity for new blocks
  await test('7. whatsappTrackingOnly and autoNotif maintain strict EN/SW/FR key parity', () => {
    for (const block of ['whatsappTrackingOnly', 'autoNotif'] as const) {
      const enKeys = collectLeafKeys(en[block]);
      const swKeys = collectLeafKeys(sw[block]);
      const frKeys = collectLeafKeys(fr[block]);
      assert.ok(enKeys.length > 0);
      assert.deepEqual(swKeys, enKeys, `SW keys mismatch for ${block}`);
      assert.deepEqual(frKeys, enKeys, `FR keys mismatch for ${block}`);
    }
  });

  // 8. UI Removal: WhatsApp completely removed from NEXORA CONNECT; Business Hub & raw API errors hidden; NEXORA TRACK preserved
  await test('8. WhatsApp is completely removed from NEXORA CONNECT, Business Hub and raw errors stay hidden, and NEXORA TRACK sharing stays preserved', () => {
    const messagesSrc = fs.readFileSync('src/pages/MessagesPage.tsx', 'utf8');
    assert.ok(messagesSrc.includes('grid grid-cols-4 gap-1'));
    assert.ok(!/whatsapp/i.test(messagesSrc), 'Expected zero WhatsApp references in MessagesPage.tsx');
    assert.ok(!messagesSrc.includes('sendConnectWhatsAppMessageApi'));
    assert.ok(!messagesSrc.includes('fetchWhatsAppConversationsApi'));

    const moreSrc = fs.readFileSync('src/pages/MorePage.tsx', 'utf8');
    assert.ok(!moreSrc.includes("to: '/communications'"));
    assert.ok(!moreSrc.includes('WhatsApp Business Hub'));

    const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
    assert.ok(appSrc.includes('path="/communications"'));
    assert.ok(appSrc.includes('<Navigate to="/notifications/settings" replace />'));
    assert.ok(fs.existsSync('src/pages/CommunicationHubPage.tsx'));

    const modalSrc = fs.readFileSync('src/components/whatsapp/WhatsAppDispatchModal.tsx', 'utf8');
    assert.ok(modalSrc.includes('if (isBlockedByTrackingOnly) return null;'));
    assert.ok(!modalSrc.includes('tab=whatsapp'));
    assert.ok(!modalSrc.includes("'Meta Cloud API · Tracking Only'"));
    assert.ok(!modalSrc.includes("'WhatsApp Cloud API'"));

    const hubSrc = fs.readFileSync('src/pages/CommunicationHubPage.tsx', 'utf8');
    assert.ok(!hubSrc.includes('tab=whatsapp'));

    const wizardSrc = fs.readFileSync('src/components/logistics/SajiliMzigoWizard.tsx', 'utf8');
    assert.ok(wizardSrc.includes('sendTrackingLinkWhatsAppApi'));
    assert.ok(wizardSrc.includes('buildCustomerTrackingWhatsAppHref'));
    assert.ok(!wizardSrc.includes('waNotConfiguredFallback'));
    assert.ok(!wizardSrc.includes('waSendResult.error'));

    const drawerSrc = fs.readFileSync('src/components/logistics/ShipmentDetailDrawer.tsx', 'utf8');
    assert.ok(drawerSrc.includes('sendTrackingLinkWhatsAppApi'));
    assert.ok(!drawerSrc.includes('waNotConfiguredFallback'));
    assert.ok(!drawerSrc.includes('setWaNotice(res.error'));

    for (const filePath of [
      'src/pages/SalesPage.tsx',
      'src/pages/DebtsPage.tsx',
      'src/pages/InventoryPage.tsx',
      'src/pages/MarketplacePage.tsx',
      'src/pages/CrmPage.tsx',
      'src/components/ui/InvoiceModal.tsx',
      'src/components/inventory/AiSmartScannerModal.tsx',
    ]) {
      const content = fs.readFileSync(filePath, 'utf8');
      assert.ok(
        content.includes('FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING'),
        `Expected ${filePath} to gate non-tracking WhatsApp UI behind ENABLE_WHATSAPP_GENERAL_MESSAGING`,
      );
    }
  });

  // 9. Preference preservation, android_twa rule, and SW/EN greeting + honest netProfit
  await test('9. Notification preferences preserve morning/evening/quietHours/instantEvents, android_twa is permitted in rules, and evening netProfit requires verified cost data', () => {
    const svcSrc = fs.readFileSync('src/services/dailyNotificationService.ts', 'utf8');
    for (const requiredKey of [
      "'morningEnabled'",
      "'morningTime'",
      "'lastMorningSentDate'",
      "'eveningEnabled'",
      "'eveningTime'",
      "'lastEveningSentDate'",
      "'lastMonthlyExpenseSummaryMonth'",
      "'quietHours'",
      "'instantEvents'",
    ]) {
      assert.ok(svcSrc.includes(requiredKey), `Missing ${requiredKey} in ALLOWED_NOTIFICATION_PREF_KEYS`);
    }

    const rulesSrc = fs.readFileSync('firestore.rules', 'utf8');
    assert.ok(
      rulesSrc.includes("incoming().platform in ['web', 'mobile_web', 'android_twa']"),
      'firestore.rules must permit android_twa platform for FCM tokens',
    );

    const morningSw = buildMorningBriefing({
      businessId: 'biz_1',
      businessName: 'Duka Letu',
      currency: 'TZS',
      language: 'sw',
      reportDate: '2026-12-20',
      previousDate: '2026-12-19',
      previousDaySalesTotal: 100000,
      previousDaySalesCount: 3,
      outstandingDebtTotal: 20000,
      outstandingDebtCount: 1,
      approachingDebtsCount: 0,
      overdueDebtsCount: 0,
      lowStockCount: 1,
      outOfStockCount: 0,
      pendingOrdersCount: 0,
      activeShipmentsCount: 0,
      delayedShipmentsCount: 0,
    });
    assert.ok(morningSw.message.includes('Habari za asubuhi! Karibu NEXORAMAX.'));

    // Evening omits profit when cost data is missing/unverified
    const evNoCost = buildEveningSummary({
      businessId: 'biz_1',
      businessName: 'Duka Letu',
      currency: 'TZS',
      language: 'sw',
      reportDate: '2026-12-20',
      salesTotal: 200000,
      salesCount: 4,
      expensesTotal: 50000,
      expensesCount: 2,
      netProfit: 90000,
      hasReliableCostData: false,
      debtPaymentsReceivedToday: 0,
      debtPaymentsCountToday: 0,
      outstandingDebtTotal: 0,
      lowStockCount: 0,
      stockMovementsToday: 0,
      ordersTodayCount: 0,
      shipmentsUpdatedToday: 0,
    });
    assert.ok(!evNoCost.message.includes('Faida halisi'), 'Must not report netProfit without verified cost data');

    // Evening includes profit ONLY when cost data is verified
    const evWithCost = buildEveningSummary({
      businessId: 'biz_1',
      businessName: 'Duka Letu',
      currency: 'TZS',
      language: 'sw',
      reportDate: '2026-12-20',
      salesTotal: 200000,
      salesCount: 4,
      expensesTotal: 50000,
      expensesCount: 2,
      netProfit: 90000,
      hasReliableCostData: true,
      debtPaymentsReceivedToday: 0,
      debtPaymentsCountToday: 0,
      outstandingDebtTotal: 0,
      lowStockCount: 0,
      stockMovementsToday: 0,
      ordersTodayCount: 0,
      shipmentsUpdatedToday: 0,
    });
    assert.ok(evWithCost.message.includes('Faida halisi: TZS 90,000'));
    assert.ok(evWithCost.message.includes('Habari za jioni! Huu hapa muhtasari wa biashara yako leo'));
  });

  // 10. Server cron endpoint rejects unauthenticated requests without leaking data
  await test('10. /api/notifications/cron rejects unauthenticated requests with 401', async () => {
    const app = createApiApp();
    await withTestServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/notifications/cron`);
      assert.equal(res.status, 401);
    });
  });

  // 11. Service worker prevents duplicates (while surfacing urgent driver GPS consent requests) and validates same-origin navigation
  await test('11. firebase-messaging-sw.js guards against duplicates and validates same-origin routes', () => {
    const swSrc = fs.readFileSync('public/firebase-messaging-sw.js', 'utf8');
    assert.ok(swSrc.includes('if (payload && payload.notification)'));
    assert.ok(swSrc.includes('if (hasFocusedClient && !isDriverConsentReq)'));
    assert.ok(swSrc.includes('renotify: isDriverConsentReq'));
    assert.ok(swSrc.includes('requireInteraction: isDriverConsentReq'));
    assert.ok(swSrc.includes('u.origin !== self.location.origin'));
  });

  console.log(`\nALL ${passed} TESTS PASSED in automatedNotificationsAndWaTrackingOnly.test.ts`);
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
