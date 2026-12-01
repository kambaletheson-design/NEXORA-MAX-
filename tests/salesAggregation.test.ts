import assert from 'node:assert/strict';
import {
  computeSalesAggregation,
  getTzDateKey,
  getWeekStartDateKey,
  mergeSalesRecords,
} from '../shared/salesAggregation.js';
import type { Sale } from '../src/types/domain.js';

function makeSale(overrides: Partial<Sale> = {}): Sale {
  return {
    id: 'sale_default',
    businessId: 'biz_alpha',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    invoiceNumber: 'INV-1001',
    customerName: 'Walk-in Customer',
    items: [
      {
        productId: 'prod_1',
        sku: 'NXR-0001',
        productName: 'Sukari 50kg',
        unit: 'pcs',
        quantity: 2,
        unitPrice: 120_000,
        costPrice: 100_000,
        lineTotal: 240_000,
      },
    ],
    subtotal: 240_000,
    discountAmount: 0,
    taxAmount: 0,
    totalAmount: 240_000,
    totalCost: 200_000,
    amountPaid: 240_000,
    balanceDue: 0,
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    saleDate: '2026-11-30',
    createdAt: '2026-11-30T09:00:00.000Z',
    updatedAt: '2026-11-30T09:00:00.000Z',
    ...overrides,
  };
}

async function runSalesAggregationTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('1. mergeSalesRecords combines subcollection and legacy sales without double-counting', () => {
    const subcollectionSales: Sale[] = [
      makeSale({
        id: 'sale_1',
        totalAmount: 500_000,
        updatedAt: '2026-11-30T10:00:00.000Z',
      }),
      makeSale({
        id: 'sale_2',
        totalAmount: 750_000,
        saleDate: '2026-11-29',
        updatedAt: '2026-11-29T11:00:00.000Z',
      }),
    ];
    const legacyTopLevelSales: Sale[] = [
      // Duplicate of sale_1 with older timestamp
      makeSale({
        id: 'sale_1',
        totalAmount: 450_000,
        updatedAt: '2026-11-30T09:00:00.000Z',
      }),
      // Legacy-only sale only present in top-level collection
      makeSale({
        id: 'sale_legacy_only',
        totalAmount: 300_000,
        saleDate: '2026-11-28',
        updatedAt: '2026-11-28T08:00:00.000Z',
      }),
    ];

    const merged = mergeSalesRecords(subcollectionSales, legacyTopLevelSales);
    assert.equal(merged.length, 3);
    const mergedSale1 = merged.find((s) => s.id === 'sale_1');
    assert.equal(mergedSale1?.totalAmount, 500_000);
    assert.ok(merged.some((s) => s.id === 'sale_legacy_only'));
  });

  await test('2. computeSalesAggregation calculates exact today/week/month/year totals & Dar es Salaam boundaries', () => {
    // 2026-11-30 is Monday in Africa/Dar_es_Salaam (UTC+3).
    // 2026-11-30T21:30:00Z is 2026-12-01 00:30 EAT, so use 2026-11-30T12:00:00Z (15:00 EAT)
    const refDate = new Date('2026-11-30T12:00:00.000Z');
    assert.equal(getTzDateKey(refDate, 'Africa/Dar_es_Salaam'), '2026-11-30');
    assert.equal(getWeekStartDateKey('2026-11-30'), '2026-11-30');
    assert.equal(getWeekStartDateKey('2026-11-29'), '2026-11-23');

    const sales: Sale[] = [
      makeSale({
        id: 's_today_1',
        saleDate: '2026-11-30',
        totalAmount: 1_500_000,
        amountPaid: 1_000_000,
        balanceDue: 500_000,
      }),
      makeSale({
        id: 's_today_2',
        saleDate: '2026-11-30',
        totalAmount: 3_500_000,
        amountPaid: 3_500_000,
        balanceDue: 0,
      }),
      makeSale({
        id: 's_earlier_month',
        saleDate: '2026-11-15',
        totalAmount: 12_000_000,
        amountPaid: 10_000_000,
        balanceDue: 2_000_000,
      }),
      makeSale({
        id: 's_earlier_year',
        saleDate: '2026-06-10',
        totalAmount: 300_000_000,
        amountPaid: 300_000_000,
        balanceDue: 0,
      }),
      makeSale({
        id: 's_prev_year',
        saleDate: '2025-12-20',
        totalAmount: 50_000_000,
        amountPaid: 50_000_000,
        balanceDue: 0,
      }),
    ];

    const summary = computeSalesAggregation(sales, {
      businessId: 'biz_alpha',
      timezone: 'Africa/Dar_es_Salaam',
      referenceDate: refDate,
    });

    assert.equal(summary.todayDateKey, '2026-11-30');
    assert.equal(summary.todaySalesTotal, 5_000_000);
    assert.equal(summary.todayTransactionsCount, 2);
    assert.equal(summary.weekSalesTotal, 5_000_000);
    assert.equal(summary.weekTransactionsCount, 2);
    assert.equal(summary.monthSalesTotal, 17_000_000);
    assert.equal(summary.monthTransactionsCount, 3);
    assert.equal(summary.yearSalesTotal, 317_000_000);
    assert.equal(summary.yearTransactionsCount, 4);
    assert.equal(summary.allTimeSalesTotal, 367_000_000);
    assert.equal(summary.totalTransactionsCount, 5);
    assert.equal(summary.totalAmountCollected, 364_500_000);
    assert.equal(summary.totalOutstandingPayments, 2_500_000);
    assert.equal(summary.unpaidTransactionsCount, 2);
  });

  await test('3. Supports billion-scale TZS transactions without floating point errors & enforces ISO Monday week spans', () => {
    // Wednesday 2026-12-02 -> Monday of this week is 2026-11-30
    const wednesdayRef = new Date('2026-12-02T09:00:00.000Z');
    const sales: Sale[] = [
      makeSale({
        id: 's_mon',
        saleDate: '2026-11-30',
        totalAmount: 1_000_000_000,
        amountPaid: 1_000_000_000,
        balanceDue: 0,
      }),
      makeSale({
        id: 's_wed',
        saleDate: '2026-12-02',
        totalAmount: 300_000_000.45,
        amountPaid: 100_000_000.15,
        balanceDue: 200_000_000.3,
      }),
      // Previous Sunday should NOT count inside this week (started Monday 2026-11-30)
      makeSale({
        id: 's_sun_prev',
        saleDate: '2026-11-29',
        totalAmount: 50_000_000,
        amountPaid: 50_000_000,
        balanceDue: 0,
      }),
    ];

    const summary = computeSalesAggregation(sales, {
      businessId: 'biz_alpha',
      timezone: 'Africa/Dar_es_Salaam',
      referenceDate: wednesdayRef,
    });

    assert.equal(summary.weekStartDateKey, '2026-11-30');
    assert.equal(summary.todaySalesTotal, 300_000_000.45);
    assert.equal(summary.weekSalesTotal, 1_300_000_000.45);
    assert.equal(summary.weekTransactionsCount, 2);
    assert.equal(summary.monthSalesTotal, 300_000_000.45);
    assert.equal(summary.yearSalesTotal, 1_350_000_000.45);
    assert.equal(summary.totalOutstandingPayments, 200_000_000.3);
  });

  await test('4. Isolates aggregated totals strictly per businessId in multi-business setups', () => {
    const refDate = new Date('2026-11-30T10:00:00.000Z');
    const mixedSales: Sale[] = [
      makeSale({
        id: 's_a1',
        businessId: 'biz_supermarket',
        saleDate: '2026-11-30',
        totalAmount: 5_000_000,
        amountPaid: 5_000_000,
        balanceDue: 0,
      }),
      makeSale({
        id: 's_b1',
        businessId: 'biz_transport',
        saleDate: '2026-11-30',
        totalAmount: 18_000_000,
        amountPaid: 10_000_000,
        balanceDue: 8_000_000,
      }),
    ];

    const supSummary = computeSalesAggregation(mixedSales, {
      businessId: 'biz_supermarket',
      referenceDate: refDate,
    });
    const transSummary = computeSalesAggregation(mixedSales, {
      businessId: 'biz_transport',
      referenceDate: refDate,
    });

    assert.equal(supSummary.todaySalesTotal, 5_000_000);
    assert.equal(supSummary.todayTransactionsCount, 1);
    assert.equal(supSummary.totalOutstandingPayments, 0);

    assert.equal(transSummary.todaySalesTotal, 18_000_000);
    assert.equal(transSummary.todayTransactionsCount, 1);
    assert.equal(transSummary.totalOutstandingPayments, 8_000_000);
  });

  console.log(`\nALL SALES AGGREGATION TESTS PASSED (${passed}/${passed})`);
}

runSalesAggregationTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
