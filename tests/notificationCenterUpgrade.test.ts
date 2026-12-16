import assert from 'node:assert/strict';
import { groupNotificationsByDate } from '../shared/notificationGrouping.js';
import {
  isNotificationCategoryEnabled,
  resolveAccuratePushStatus,
} from '../shared/pushNotificationEngine.js';
import type { BusinessNotification } from '../src/types/domain.js';

function makeNotif(id: string, reportDate: string, updatedAt?: string): BusinessNotification {
  return {
    id,
    ownerId: 'u1',
    businessId: 'b1',
    reportId: 'r1',
    reportDate,
    category: 'sales_report',
    severity: 'info',
    title: `Title ${id}`,
    message: `Message ${id}`,
    route: '/sales',
    isRead: false,
    pushDelivered: false,
    updatedAt,
  };
}

// 1. Date grouping tests
const now = new Date('2026-12-16T14:00:00Z');
const items = [
  makeNotif('old1', '2026-12-10', '2026-12-10T09:00:00Z'),
  makeNotif('today1', '2026-12-16', '2026-12-16T08:00:00Z'),
  makeNotif('yest1', '2026-12-15', '2026-12-15T12:00:00Z'),
  makeNotif('today2', '2026-12-16', '2026-12-16T11:30:00Z'),
];

const groups = groupNotificationsByDate(items, {
  todayLabel: 'Today',
  yesterdayLabel: 'Yesterday',
  locale: 'en-US',
  now,
});

assert.equal(groups.length, 3);
assert.equal(groups[0].label, 'Today');
assert.deepEqual(
  groups[0].items.map((x) => x.id),
  ['today2', 'today1'],
);
assert.equal(groups[1].label, 'Yesterday');
assert.equal(groups[1].items[0].id, 'yest1');
assert.equal(groups[2].items[0].id, 'old1');

// 2. Honest 4-state push status tests (never fake ENABLED)
assert.equal(
  resolveAccuratePushStatus({
    permission: 'granted',
    vapidConfigured: true,
    vapidValidFormat: true,
    isSupportedEnvironment: true,
    pushEnabled: true,
    activeTokenCount: 1,
    serverConfigured: true,
  }),
  'ENABLED',
);

assert.equal(
  resolveAccuratePushStatus({
    permission: 'granted',
    vapidConfigured: true,
    vapidValidFormat: true,
    isSupportedEnvironment: true,
    pushEnabled: true,
    activeTokenCount: 1,
    serverConfigured: false,
  }),
  'NOT CONFIGURED',
);

assert.equal(
  resolveAccuratePushStatus({
    permission: 'granted',
    vapidConfigured: false,
    pushEnabled: true,
    activeTokenCount: 2,
  }),
  'NOT CONFIGURED',
);

assert.equal(
  resolveAccuratePushStatus({
    permission: 'denied',
    vapidConfigured: true,
    vapidValidFormat: true,
    isSupportedEnvironment: true,
    pushEnabled: false,
    activeTokenCount: 0,
  }),
  'DENIED',
);

assert.equal(
  resolveAccuratePushStatus({
    permission: 'granted',
    vapidConfigured: true,
    vapidValidFormat: true,
    isSupportedEnvironment: true,
    pushEnabled: true,
    activeTokenCount: 0,
  }),
  'DISABLED',
);

assert.equal(
  resolveAccuratePushStatus({
    permission: 'default',
    vapidConfigured: true,
    vapidValidFormat: true,
    isSupportedEnvironment: true,
    pushEnabled: false,
    activeTokenCount: 0,
  }),
  'DISABLED',
);

// 3. Independent 7-category preference gating
const prefs = {
  salesReports: false,
  lowStock: true,
  payments: false,
  dailySummary: true,
  aiInsights: false,
  liveTracking: false,
  systemAnnouncements: true,
};
assert.equal(isNotificationCategoryEnabled('sales_report', prefs), false);
assert.equal(isNotificationCategoryEnabled('low_stock', prefs), true);
assert.equal(isNotificationCategoryEnabled('debt_alert', prefs), false);
assert.equal(isNotificationCategoryEnabled('business_report', prefs), true);
assert.equal(isNotificationCategoryEnabled('ai_insight', prefs), false);
assert.equal(isNotificationCategoryEnabled('shipment_update', prefs), false);
assert.equal(isNotificationCategoryEnabled('system_announcement', prefs), true);
assert.equal(isNotificationCategoryEnabled('system_announcement', undefined), true);

console.log('notificationCenterUpgrade.test.ts PASSED');
