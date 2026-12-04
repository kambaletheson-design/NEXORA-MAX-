import assert from 'node:assert/strict';
import {
  appendBusinessContextToRoute,
  BRANDED_PUSH_TITLE,
  buildBrandedFcmPayload,
  classifyFcmErrorDisposal,
  DEFAULT_TIMEZONE,
  formatDebtPushMessage,
  isNotificationCategoryEnabled,
  resolvePushCategoryPrefix,
} from '../shared/pushNotificationEngine.js';
import { generateDebtReminders, getTodayIsoInTimezone } from '../shared/debtEngine.js';
import { evaluateSmartBusinessAlerts, reconcileSmartAlerts } from '../shared/smartAlertsEngine.js';
import type { Business, BusinessNotification, DebtRecord } from '../src/types/domain.js';

function makeBusiness(overrides: Partial<Business> = {}): Business {
  return {
    id: 'biz_push_1',
    name: 'Kilimanjaro Traders',
    industry: 'Retail',
    country: 'Tanzania',
    currency: 'TZS',
    language: 'sw',
    timezone: DEFAULT_TIMEZONE,
    taxRate: 18,
    lowStockThreshold: 5,
    ownerId: 'uid_owner',
    subscriptionPlan: 'professional',
    subscriptionStatus: 'active',
    ...overrides,
  };
}

function makeDebt(overrides: Partial<DebtRecord> = {}): DebtRecord {
  return {
    id: 'debt_push_1',
    businessId: 'biz_push_1',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    debtType: 'customer',
    counterpartyName: 'Neema Suppliers',
    phone: '+255713123456',
    originalAmount: 150_000,
    amountPaid: 0,
    remainingBalance: 150_000,
    currency: 'TZS',
    debtDate: '2026-12-01',
    dueDate: '2026-12-10',
    status: 'pending',
    registeredAtIso: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

async function runPushNotificationSystemTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('1. Default timezone is strictly Africa/Dar_es_Salaam (never UTC)', () => {
    assert.equal(DEFAULT_TIMEZONE, 'Africa/Dar_es_Salaam');
    // At 2026-12-03T22:15:00Z, UTC is still 2026-12-03, while Dar es Salaam (UTC+3) is already 2026-12-04
    const lateUtc = new Date('2026-12-03T22:15:00.000Z');
    assert.equal(getTodayIsoInTimezone(undefined, lateUtc), '2026-12-04');
  });

  await test('2. formatDebtPushMessage emits exact Swahili strings and EN/FR parity for all 5 urgency tiers', () => {
    const sw7 = formatDebtPushMessage({
      urgency: 'due_7_days',
      remainingBalance: 250_000,
      currency: 'TZS',
      counterpartyName: 'Amina',
      language: 'sw',
    });
    assert.equal(sw7.title, BRANDED_PUSH_TITLE);
    assert.equal(
      sw7.body,
      'Ukumbusho: Deni lako la TZS 250,000 linatakiwa kulipwa ndani ya siku 7.',
    );

    const sw3 = formatDebtPushMessage({
      urgency: 'due_3_days',
      remainingBalance: 250_000,
      currency: 'TZS',
      counterpartyName: 'Amina',
      language: 'sw',
    });
    assert.equal(sw3.body, 'Tahadhari: Siku 3 zimebaki kabla ya tarehe ya kulipa deni.');

    const sw1 = formatDebtPushMessage({
      urgency: 'due_1_day',
      remainingBalance: 250_000,
      currency: 'TZS',
      counterpartyName: 'Amina',
      language: 'sw',
    });
    assert.equal(sw1.body, 'Kesho ni siku ya mwisho ya kulipa deni lako.');

    const sw0 = formatDebtPushMessage({
      urgency: 'due_today',
      remainingBalance: 250_000,
      currency: 'TZS',
      counterpartyName: 'Amina',
      language: 'sw',
    });
    assert.equal(sw0.body, 'Leo ni siku ya kulipa deni lako.');

    const swOver = formatDebtPushMessage({
      urgency: 'overdue',
      remainingBalance: 250_000,
      currency: 'TZS',
      counterpartyName: 'Amina',
      language: 'sw',
    });
    assert.equal(swOver.body, 'Deni lako limechelewa. Fungua NEXORA MAX kuona maelezo.');

    const en0 = formatDebtPushMessage({
      urgency: 'due_today',
      remainingBalance: 250_000,
      currency: 'TZS',
      counterpartyName: 'Amina',
      language: 'en',
    });
    const fr0 = formatDebtPushMessage({
      urgency: 'due_today',
      remainingBalance: 250_000,
      currency: 'TZS',
      counterpartyName: 'Amina',
      language: 'fr',
    });
    assert.equal(en0.title, 'NEXORA MAX');
    assert.equal(fr0.title, 'NEXORA MAX');
    assert.ok(en0.body.includes('Today is the due date'));
    assert.ok(fr0.body.includes("Aujourd'hui est la date d'échéance"));
  });

  await test('3. Automated 7d/3d/1d/0d/overdue debt reminders suppress settled debts and resolve rescheduled or deleted debts', () => {
    const today = '2026-12-03';
    const debts: DebtRecord[] = [
      makeDebt({ id: 'd_7', dueDate: '2026-12-10' }), // +7 days
      makeDebt({ id: 'd_3', dueDate: '2026-12-06' }), // +3 days
      makeDebt({ id: 'd_1', dueDate: '2026-12-04' }), // +1 day
      makeDebt({ id: 'd_0', dueDate: '2026-12-03' }), // today
      makeDebt({ id: 'd_over', dueDate: '2026-12-01' }), // -2 days
      makeDebt({
        id: 'd_settled',
        dueDate: '2026-12-01',
        amountPaid: 150_000,
        remainingBalance: 0,
        status: 'paid',
      }),
    ];

    const reminders = generateDebtReminders(debts, {
      todayIso: today,
      currency: 'TZS',
      language: 'sw',
      businessId: 'biz_push_1',
    });

    assert.deepEqual(
      reminders.map((r) => [r.debtId, r.urgency]),
      [
        ['d_over', 'overdue'],
        ['d_0', 'due_today'],
        ['d_1', 'due_1_day'],
        ['d_3', 'due_3_days'],
        ['d_7', 'due_7_days'],
      ],
    );
    assert.ok(reminders[0].pushBody?.includes('Deni lako limechelewa'));
    assert.ok(reminders[1].pushBody?.includes('Leo ni siku ya kulipa deni lako.'));
    assert.ok(reminders[2].pushBody?.includes('Kesho ni siku ya mwisho'));
    assert.ok(reminders[3].pushBody?.includes('Siku 3 zimebaki'));
    assert.ok(reminders[4].pushBody?.includes('ndani ya siku 7'));

    // Smart alerts evaluation generates persisted reminder alerts; rescheduling/settling/deleting resolves them automatically
    const business = makeBusiness();
    const evalActive = evaluateSmartBusinessAlerts({
      business,
      ownerId: 'uid_owner',
      products: [],
      sales: [],
      purchases: [],
      expenses: [],
      debts: [makeDebt({ id: 'd_resched', dueDate: '2026-12-04' })],
      now: new Date('2026-12-03T09:00:00.000Z'),
    });
    const planCreate = reconcileSmartAlerts({
      businessId: business.id,
      candidates: evalActive.alerts,
      existing: [],
      nowIso: '2026-12-03T09:00:00.000Z',
    });
    assert.ok(planCreate.toCreate.length >= 1);
    const createdDocs: BusinessNotification[] = planCreate.toCreate;

    // Reschedule due date far into the future (>7 days) or delete debt => active smart alerts auto-resolve
    const evalAfterReschedule = evaluateSmartBusinessAlerts({
      business,
      ownerId: 'uid_owner',
      products: [],
      sales: [],
      purchases: [],
      expenses: [],
      debts: [makeDebt({ id: 'd_resched', dueDate: '2027-01-20' })],
      now: new Date('2026-12-03T09:00:00.000Z'),
    });
    const planResolveReschedule = reconcileSmartAlerts({
      businessId: business.id,
      candidates: evalAfterReschedule.alerts,
      existing: createdDocs,
      nowIso: '2026-12-03T10:00:00.000Z',
    });
    assert.ok(
      planResolveReschedule.toResolve.some((n) => n.relatedEntityId === 'd_resched'),
      'Rescheduled debt reminder must auto-resolve',
    );

    const evalAfterDelete = evaluateSmartBusinessAlerts({
      business,
      ownerId: 'uid_owner',
      products: [],
      sales: [],
      purchases: [],
      expenses: [],
      debts: [],
      now: new Date('2026-12-03T09:00:00.000Z'),
    });
    const planResolveDelete = reconcileSmartAlerts({
      businessId: business.id,
      candidates: evalAfterDelete.alerts,
      existing: createdDocs,
      nowIso: '2026-12-03T10:05:00.000Z',
    });
    assert.equal(planResolveDelete.toResolve.length, createdDocs.length);
    assert.equal(planResolveDelete.toResolve[0].status, 'resolved');
  });

  await test('4. Branded NEXORA MAX push payloads include ?businessId= deep-link switching and prefix localization', () => {
    assert.equal(
      appendBusinessContextToRoute('/debts?highlight=debt_1', 'biz_99'),
      '/debts?highlight=debt_1&businessId=biz_99',
    );
    assert.equal(
      appendBusinessContextToRoute('/notifications?businessId=biz_99', 'biz_99'),
      '/notifications?businessId=biz_99',
    );

    assert.equal(resolvePushCategoryPrefix('customer_debt', 'sw'), '🔴 MADENI:');
    assert.equal(resolvePushCategoryPrefix('customer_debt', 'en'), '🔴 DEBTS:');
    assert.equal(resolvePushCategoryPrefix('customer_debt', 'fr'), '🔴 DETTES:');
    assert.equal(resolvePushCategoryPrefix('low_stock', 'fr'), '🟠 STOCK:');

    const payload = buildBrandedFcmPayload({
      notification: {
        id: 'notif_1',
        businessId: 'biz_push_1',
        businessName: 'Kilimanjaro Traders',
        category: 'customer_debt',
        severity: 'critical',
        title: 'Deni Leo',
        message: 'Leo ni siku ya kulipa deni lako.',
        route: '/debts?highlight=d_0',
        relatedEntityId: 'd_0',
        reportDate: '2026-12-03',
        fingerprint: 'fp_1',
      },
      language: 'sw',
    });

    assert.equal(payload.title, 'NEXORA MAX');
    assert.equal(payload.body, '🔴 MADENI: [Kilimanjaro Traders] Leo ni siku ya kulipa deni lako.');
    assert.equal(payload.route, '/debts?highlight=d_0&businessId=biz_push_1');
    assert.equal(payload.data.businessId, 'biz_push_1');
    assert.equal(payload.data.route, '/debts?highlight=d_0&businessId=biz_push_1');
  });

  await test('5. Category opt-out filtering & FCM fatal vs transient token error disposal', () => {
    assert.equal(isNotificationCategoryEnabled('customer_debt', { payments: false }), false);
    assert.equal(isNotificationCategoryEnabled('payable_debt', { payments: false }), false);
    assert.equal(isNotificationCategoryEnabled('low_stock', { lowStock: false }), false);
    assert.equal(isNotificationCategoryEnabled('sales_report', { salesReports: false }), false);
    assert.equal(isNotificationCategoryEnabled('customer_debt', { payments: true }), true);

    assert.equal(classifyFcmErrorDisposal(404, 'UNREGISTERED').disposition, 'prune_token');
    assert.equal(
      classifyFcmErrorDisposal(400, 'INVALID_ARGUMENT: registration token not registered').disposition,
      'prune_token',
    );
    assert.equal(
      classifyFcmErrorDisposal(403, 'SENDER_ID_MISMATCH').disposition,
      'prune_token',
    );
    assert.equal(classifyFcmErrorDisposal(503, 'UNAVAILABLE').disposition, 'retryable');
    assert.equal(classifyFcmErrorDisposal(429, 'QUOTA_EXCEEDED').disposition, 'retryable');
  });

  console.log(`\nALL PUSH NOTIFICATION SYSTEM TESTS PASSED (${passed}/${passed})`);
}

runPushNotificationSystemTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
