import assert from 'node:assert/strict';
import {
  computeIndustryDashboardMetrics,
  isGenuineLiveGpsShipment,
  resolveIndustryDashboardKind,
} from '../shared/industryDashboards';
import { en } from '../src/locales/en';
import { sw } from '../src/locales/sw';
import { fr } from '../src/locales/fr';
import type { Shipment } from '../src/types/domain';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const baseShipment = (overrides: Partial<Shipment>): Shipment =>
  ({
    id: 'shp_1',
    businessId: 'biz_a',
    ownerId: 'u_1',
    createdBy: 'u_1',
    trackingCode: 'NX-100',
    cargoDescription: 'Boxes',
    weightKg: 10,
    origin: 'Dar',
    destination: 'Arusha',
    deliveryFee: 50000,
    status: 'in_transit',
    scheduledDate: '2026-12-25',
    ...overrides,
  }) as Shipment;

test('maps every business category and company structure to the correct industry dashboard kind', () => {
  assert.equal(resolveIndustryDashboardKind({ businessCategory: 'retail_shop' }), 'retail');
  assert.equal(resolveIndustryDashboardKind({ businessCategory: 'supermarket' }), 'supermarket');
  assert.equal(resolveIndustryDashboardKind({ businessCategory: 'restaurant_hotel' }), 'restaurant');
  assert.equal(resolveIndustryDashboardKind({ businessCategory: 'transport_logistics' }), 'transport');
  assert.equal(resolveIndustryDashboardKind({ businessCategory: 'professional_services' }), 'services');
  assert.equal(resolveIndustryDashboardKind({ businessCategory: 'technology_it' }), 'services');
  assert.equal(resolveIndustryDashboardKind({ businessCategory: 'manufacturing_industry' }), 'manufacturing');
  assert.equal(resolveIndustryDashboardKind({ businessCategory: 'agriculture' }), 'agriculture');
  assert.equal(resolveIndustryDashboardKind({ businessCategory: 'wholesale_distribution' }), 'wholesale');
  assert.equal(
    resolveIndustryDashboardKind({
      businessCategory: 'retail_shop',
      businessStructure: 'registered_company',
      businessEntityType: 'company',
    }),
    'company',
  );
  assert.equal(
    resolveIndustryDashboardKind({
      businessCategory: 'transport_logistics',
      businessStructure: 'enterprise_multi_branch',
      businessEntityType: 'company',
    }),
    'company',
  );
});

test('never treats unconsented, missing, zero, or stale shipments as live GPS', () => {
  assert.equal(isGenuineLiveGpsShipment(baseShipment({})), false);
  assert.equal(
    isGenuineLiveGpsShipment(
      baseShipment({
        liveGpsEnabled: true,
        gpsConsentGranted: false,
        currentLat: -6.8,
        currentLng: 39.2,
        lastGpsUpdateAt: '2026-12-25T10:00:00Z',
      }),
    ),
    false,
  );
  assert.equal(
    isGenuineLiveGpsShipment(
      baseShipment({
        liveGpsEnabled: true,
        gpsConsentGranted: true,
        currentLat: 0,
        currentLng: 0,
        lastGpsUpdateAt: '2026-12-25T10:00:00Z',
      }),
    ),
    false,
  );
  assert.equal(
    isGenuineLiveGpsShipment(
      baseShipment({
        liveGpsEnabled: true,
        gpsConsentGranted: true,
        currentLat: -6.816,
        currentLng: 39.289,
      }),
    ),
    false,
  );
  assert.equal(
    isGenuineLiveGpsShipment(
      baseShipment({
        liveGpsEnabled: true,
        gpsConsentGranted: true,
        currentLat: -6.816,
        currentLng: 39.289,
        lastGpsUpdateAt: '2026-12-25T10:00:00Z',
      }),
    ),
    true,
  );
});

test('isolates all metrics strictly by businessId and computes accurate financial totals', () => {
  const m = computeIndustryDashboardMetrics({
    business: {
      id: 'biz_a',
      businessCategory: 'supermarket',
      lowStockThreshold: 5,
    },
    todayBizDate: '2026-12-25',
    sales: [
      {
        id: 's1',
        businessId: 'biz_a',
        saleDate: '2026-12-25',
        totalAmount: 100000,
        totalCost: 60000,
        paymentMethod: 'cash',
      } as never,
      {
        id: 's2',
        businessId: 'biz_a',
        saleDate: '2026-12-24',
        totalAmount: 50000,
        totalCost: 30000,
        paymentMethod: 'mobile_money',
      } as never,
      {
        id: 's_other',
        businessId: 'biz_b',
        saleDate: '2026-12-25',
        totalAmount: 999999,
        totalCost: 100000,
        paymentMethod: 'card',
      } as never,
    ],
    expenses: [
      { id: 'e1', businessId: 'biz_a', expenseDate: '2026-12-25', amount: 15000, category: 'fuel', title: 'Truck fuel' } as never,
      { id: 'e_other', businessId: 'biz_b', expenseDate: '2026-12-25', amount: 500000, category: 'rent', title: 'Rent' } as never,
    ],
    incomes: [{ id: 'i1', businessId: 'biz_a', amount: 5000 } as never],
    products: [
      { id: 'p1', businessId: 'biz_a', name: 'Milk', sku: 'MLK', status: 'active', quantity: 2, minStockLevel: 5, costPrice: 1000, sellingPrice: 1500, unit: 'l' } as never,
      { id: 'p2', businessId: 'biz_a', name: 'Bread', sku: 'BRD', status: 'active', quantity: 20, minStockLevel: 5, costPrice: 500, sellingPrice: 800, unit: 'pcs' } as never,
      { id: 'p_other', businessId: 'biz_b', name: 'Other', sku: 'OTH', status: 'active', quantity: 0, minStockLevel: 5, costPrice: 9999, sellingPrice: 9999, unit: 'pcs' } as never,
    ],
    debts: [
      { id: 'd1', businessId: 'biz_a', status: 'pending', remainingBalance: 25000 } as never,
      { id: 'd2', businessId: 'biz_a', status: 'paid', remainingBalance: 10000 } as never,
      { id: 'd_other', businessId: 'biz_b', status: 'pending', remainingBalance: 888888 } as never,
    ],
    purchases: [{ id: 'pu1', businessId: 'biz_a', totalCost: 40000 } as never],
    customers: [{ id: 'c1', businessId: 'biz_a' } as never],
    suppliers: [{ id: 'sp1', businessId: 'biz_a' } as never],
    employees: [{ id: 'em1', businessId: 'biz_a' } as never],
    shipments: [
      baseShipment({
        id: 'sh1',
        liveGpsEnabled: true,
        gpsConsentGranted: true,
        currentLat: -6.8,
        currentLng: 39.2,
        lastGpsUpdateAt: '2026-12-25T10:00:00Z',
      }),
      baseShipment({ id: 'sh2', status: 'in_transit' }),
      baseShipment({ id: 'sh3', businessId: 'biz_b', status: 'in_transit' }),
    ],
    drivers: [],
    vehicles: [],
    farms: [],
    crops: [],
    harvests: [],
  });

  assert.equal(m.kind, 'supermarket');
  assert.equal(m.todaySalesTotal, 100000);
  assert.equal(m.todayTransactionsCount, 1);
  assert.equal(m.periodSalesTotal, 150000);
  assert.equal(m.periodExpensesTotal, 15000);
  assert.equal(m.netProfitEstimate, 150000 + 5000 - 90000 - 15000); // 50,000
  assert.equal(m.lowStockCount, 1);
  assert.equal(m.outstandingDebtsTotal, 25000);
  assert.equal(m.paymentBreakdown.length, 2);
  assert.equal(m.transport.activeShipments, 2);
  assert.equal(m.transport.genuineLiveGpsCount, 1);
  assert.equal(m.transport.withoutGpsCount, 1);
  assert.equal(m.transport.logisticsExpensesTotal, 15000);
});

test('keeps EN/SW/FR industryDashboard kinds and shortcut labels populated', () => {
  const kinds = [
    'retail',
    'supermarket',
    'restaurant',
    'transport',
    'company',
    'services',
    'manufacturing',
    'agriculture',
    'wholesale',
  ] as const;
  for (const k of kinds) {
    assert.ok(en.industryDashboard.kinds[k].title.length > 0);
    assert.ok(sw.industryDashboard.kinds[k].title.length > 0);
    assert.ok(fr.industryDashboard.kinds[k].title.length > 0);
  }
});

console.log(`\nALL ${passed} INDUSTRY DASHBOARD TESTS PASSED`);
