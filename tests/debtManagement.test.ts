import assert from 'node:assert/strict';
import {
  applyDebtPaymentMath,
  classifyDebtStatus,
  computeDebtDashboardMetrics,
  generateDebtReminders,
  getLinkedSaleDebtId,
} from '../shared/debtEngine.js';
import {
  buildUserBusinessScope,
  overlayPendingOperationsOnWorkspaceData,
  validateQueuedOperation,
  type OfflineQueuedOperation,
  type OfflineSalePayload,
} from '../shared/offlineSyncEngine.js';
import { computeCustomerDebtPortfolio } from '../shared/smartAlertsEngine.js';
import type { DebtPaymentRecord, DebtRecord, Product, Sale } from '../src/types/domain.js';

function makeDebt(overrides: Partial<DebtRecord> = {}): DebtRecord {
  return {
    id: 'debt_1',
    businessId: 'biz_1',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    debtType: 'customer',
    counterpartyName: 'Juma Hassan',
    phone: '+255712000111',
    originalAmount: 500_000,
    amountPaid: 0,
    remainingBalance: 500_000,
    currency: 'TZS',
    debtDate: '2026-12-01',
    dueDate: '2026-12-20',
    status: 'pending',
    registeredAtIso: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

function makeProduct(): Product {
  return {
    id: 'prod_rice',
    businessId: 'biz_1',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    sku: 'NXR-0002',
    name: 'Mchele 50kg',
    category: 'Grains',
    unit: 'bags',
    costPrice: 90_000,
    sellingPrice: 120_000,
    quantity: 30,
    minStockLevel: 5,
    status: 'active',
  };
}

async function runDebtManagementTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('1. classifyDebtStatus classifies all 6 canonical statuses accurately', () => {
    assert.equal(
      classifyDebtStatus({
        originalAmount: 200_000,
        amountPaid: 0,
        debtDate: '2026-12-03',
        dueDate: '2026-12-25',
        todayIso: '2026-12-03',
      }),
      'new',
    );
    assert.equal(
      classifyDebtStatus({
        originalAmount: 200_000,
        amountPaid: 0,
        debtDate: '2026-12-01',
        dueDate: '2026-12-25',
        todayIso: '2026-12-03',
      }),
      'pending',
    );
    assert.equal(
      classifyDebtStatus({
        originalAmount: 200_000,
        amountPaid: 0,
        debtDate: '2026-12-01',
        dueDate: '2026-12-08',
        todayIso: '2026-12-03',
      }),
      'due_soon',
    );
    assert.equal(
      classifyDebtStatus({
        originalAmount: 200_000,
        amountPaid: 50_000,
        debtDate: '2026-11-15',
        dueDate: '2026-12-01',
        todayIso: '2026-12-03',
      }),
      'overdue',
    );
    assert.equal(
      classifyDebtStatus({
        originalAmount: 200_000,
        amountPaid: 50_000,
        debtDate: '2026-12-01',
        dueDate: '2026-12-25',
        todayIso: '2026-12-03',
      }),
      'partial',
    );
    assert.equal(
      classifyDebtStatus({
        originalAmount: 200_000,
        amountPaid: 200_000,
        debtDate: '2026-12-01',
        dueDate: '2026-11-20',
        todayIso: '2026-12-03',
      }),
      'paid',
    );
  });

  await test('2. applyDebtPaymentMath computes partial installments, exact full settlement, and rejects invalid/overpay amounts', () => {
    const p1 = applyDebtPaymentMath(500_000, 0, 200_000);
    assert.equal(p1.valid, true);
    assert.equal(p1.nextAmountPaid, 200_000);
    assert.equal(p1.nextRemainingBalance, 300_000);
    assert.equal(p1.isFullyPaid, false);

    const overpay = applyDebtPaymentMath(500_000, 200_000, 350_000);
    assert.equal(overpay.valid, false);

    const zeroPay = applyDebtPaymentMath(500_000, 200_000, 0);
    assert.equal(zeroPay.valid, false);

    const p2 = applyDebtPaymentMath(500_000, p1.nextAmountPaid, 300_000);
    assert.equal(p2.valid, true);
    assert.equal(p2.nextAmountPaid, 500_000);
    assert.equal(p2.nextRemainingBalance, 0);
    assert.equal(p2.isFullyPaid, true);
  });

  await test('3. generateDebtReminders enforces thresholds (7d, 3d, today, overdue) and immediately clears settled debts', () => {
    const debts: DebtRecord[] = [
      makeDebt({ id: 'd_overdue', counterpartyName: 'Overdue Co', debtType: 'customer', dueDate: '2026-12-01', originalAmount: 100_000, remainingBalance: 100_000 }),
      makeDebt({ id: 'd_today', counterpartyName: 'Today Ltd', debtType: 'business', dueDate: '2026-12-03', originalAmount: 200_000, remainingBalance: 200_000 }),
      makeDebt({ id: 'd_3d', counterpartyName: 'Three Days', debtType: 'customer', dueDate: '2026-12-05', originalAmount: 300_000, remainingBalance: 300_000 }),
      makeDebt({ id: 'd_7d', counterpartyName: 'Seven Days', debtType: 'customer', dueDate: '2026-12-09', originalAmount: 400_000, remainingBalance: 400_000 }),
      makeDebt({ id: 'd_far', counterpartyName: 'Far Future', debtType: 'customer', dueDate: '2026-12-30', originalAmount: 400_000, remainingBalance: 400_000 }),
      makeDebt({ id: 'd_paid', counterpartyName: 'Settled Shop', debtType: 'customer', dueDate: '2026-12-01', originalAmount: 500_000, amountPaid: 500_000, remainingBalance: 0, status: 'paid' }),
    ];

    const reminders = generateDebtReminders(debts, {
      todayIso: '2026-12-03',
      currency: 'TZS',
      language: 'sw',
      businessId: 'biz_1',
    });

    assert.equal(reminders.length, 4);
    assert.deepEqual(
      reminders.map((r) => [r.debtId, r.urgency]),
      [
        ['d_overdue', 'overdue'],
        ['d_today', 'due_today'],
        ['d_3d', 'due_3_days'],
        ['d_7d', 'due_7_days'],
      ],
    );
    assert.ok(reminders[0].title.includes('limechelewa'));
    assert.ok(reminders[0].message.includes('yamechelewa'));
    assert.ok(reminders[1].title.includes('linadaiwa leo'));
    assert.ok(reminders[1].message.includes('kulipwa leo'));
    assert.ok(reminders[2].message.includes('yanakaribia'));
    assert.ok(reminders[3].message.includes('ndani ya siku'));
    assert.ok(reminders.every((r) => typeof r.pushBody === 'string' && r.pushBody.length > 0));
    assert.equal(reminders.some((r) => r.debtId === 'd_paid' || r.debtId === 'd_far'), false);
  });

  await test('4. MKOPO credit sale with initial deposit creates linked DebtRecord + initial DebtPayment and settles bidirectionally offline', () => {
    const scopeKey = buildUserBusinessScope('uid_owner', 'biz_1');
    const salePayload: OfflineSalePayload = {
      saleId: 'sale_mkopo_1',
      invoiceNumber: 'NX-261203-1001',
      customerName: 'Asha Juma',
      customerPhone: '+255754111222',
      lineItems: [
        {
          productId: 'prod_rice',
          sku: 'NXR-0002',
          productName: 'Mchele 50kg',
          unit: 'bags',
          quantity: 5,
          unitPrice: 120_000,
          costPrice: 90_000,
          lineTotal: 600_000,
        },
      ],
      subtotal: 600_000,
      discountAmount: 0,
      taxAmount: 0,
      totalAmount: 600_000,
      totalCost: 450_000,
      amountPaid: 200_000,
      balanceDue: 400_000,
      paymentMethod: 'credit',
      paymentStatus: 'partial',
      currency: 'TZS',
      saleDate: '2026-12-03',
      dueDate: '2026-12-10',
      actorUid: 'uid_owner',
    };

    const opSale: OfflineQueuedOperation = {
      id: 'op_mkopo_sale',
      clientTxId: 'tx_mkopo_sale',
      scopeKey,
      uid: 'uid_owner',
      businessId: 'biz_1',
      module: 'sales',
      opType: 'sale_create',
      entityId: 'sale_mkopo_1',
      summary: 'MKOPO sale NX-261203-1001',
      payload: salePayload as unknown as Record<string, unknown>,
      status: 'pending',
      attemptCount: 0,
      createdAtMs: 1_700_000_000_000,
      recordedOfflineAtIso: '2026-12-03T08:00:00.000Z',
      nextRetryAtMs: 1_700_000_000_000,
    };

    const linkedDebtId = getLinkedSaleDebtId('sale_mkopo_1');
    const opDebtPay: OfflineQueuedOperation = {
      id: 'op_debt_settle',
      clientTxId: 'tx_debt_settle',
      scopeKey,
      uid: 'uid_owner',
      businessId: 'biz_1',
      module: 'debts',
      opType: 'debt_entry_payment',
      entityId: linkedDebtId,
      summary: 'Pay remaining 400,000',
      payload: {
        debtId: linkedDebtId,
        businessId: 'biz_1',
        ownerId: 'uid_owner',
        actorUid: 'uid_owner',
        debtType: 'customer',
        counterpartyName: 'Asha Juma',
        originalAmount: 600_000,
        previousAmountPaid: 200_000,
        amountPaid: 400_000,
        paymentMethod: 'mobile_money',
        paymentDate: '2026-12-03',
        saleId: 'sale_mkopo_1',
      },
      status: 'pending',
      attemptCount: 0,
      createdAtMs: 1_700_000_050_000,
      recordedOfflineAtIso: '2026-12-03T09:00:00.000Z',
      nextRetryAtMs: 1_700_000_050_000,
    };

    assert.equal(validateQueuedOperation(opSale).valid, true);
    assert.equal(validateQueuedOperation(opDebtPay).valid, true);

    const afterSaleOnly = overlayPendingOperationsOnWorkspaceData({
      products: [makeProduct()],
      sales: [],
      expenses: [],
      customers: [],
      marketplaceOrders: [],
      shipments: [],
      debts: [],
      debtPayments: [],
      queue: [opSale],
      activeUid: 'uid_owner',
      activeBusinessId: 'biz_1',
    });

    assert.equal(afterSaleOnly.products[0].quantity, 25);
    assert.equal(afterSaleOnly.sales[0].balanceDue, 400_000);
    assert.equal(afterSaleOnly.debts.length, 1);
    assert.equal(afterSaleOnly.debts[0].id, linkedDebtId);
    assert.equal(afterSaleOnly.debts[0].remainingBalance, 400_000);
    assert.equal(afterSaleOnly.debtPayments.length, 1);
    assert.equal(afterSaleOnly.debtPayments[0].amountPaid, 200_000);

    const afterSettlement = overlayPendingOperationsOnWorkspaceData({
      products: [makeProduct()],
      sales: [],
      expenses: [],
      customers: [],
      marketplaceOrders: [],
      shipments: [],
      debts: [],
      debtPayments: [],
      queue: [opSale, opDebtPay],
      activeUid: 'uid_owner',
      activeBusinessId: 'biz_1',
    });

    assert.equal(afterSettlement.debts[0].remainingBalance, 0);
    assert.equal(afterSettlement.debts[0].status, 'paid');
    assert.equal(afterSettlement.sales[0].balanceDue, 0);
    assert.equal(afterSettlement.sales[0].paymentStatus, 'paid');
    assert.equal(afterSettlement.debtPayments.length, 2);
    assert.deepEqual(
      afterSettlement.debtPayments.map((p) => p.amountPaid),
      [200_000, 400_000],
    );
    const activeRemindersAfterPaid = generateDebtReminders(afterSettlement.debts, {
      todayIso: '2026-12-03',
      businessId: 'biz_1',
    });
    assert.equal(activeRemindersAfterPaid.length, 0);
  });

  await test('5. computeCustomerDebtPortfolio avoids double counting linked credit sales & dedicated debts', () => {
    const linkedDebt = makeDebt({
      id: getLinkedSaleDebtId('sale_credit_99'),
      saleId: 'sale_credit_99',
      invoiceNumber: 'NX-261203-0099',
      debtType: 'customer',
      counterpartyName: 'Mteja Mwaminifu',
      originalAmount: 450_000,
      amountPaid: 150_000,
      remainingBalance: 300_000,
      dueDate: '2026-12-05',
      status: 'due_soon',
    });

    const linkedSale: Sale = {
      id: 'sale_credit_99',
      businessId: 'biz_1',
      ownerId: 'uid_owner',
      createdBy: 'uid_owner',
      invoiceNumber: 'NX-261203-0099',
      customerName: 'Mteja Mwaminifu',
      items: [],
      subtotal: 450_000,
      discountAmount: 0,
      taxAmount: 0,
      totalAmount: 450_000,
      totalCost: 300_000,
      amountPaid: 150_000,
      balanceDue: 300_000,
      paymentMethod: 'credit',
      paymentStatus: 'partial',
      currency: 'TZS',
      saleDate: '2026-12-03',
      dueDate: '2026-12-05',
      linkedDebtId: linkedDebt.id,
      createdAt: '2026-12-03T08:00:00.000Z',
      updatedAt: '2026-12-03T08:00:00.000Z',
    };

    const legacySale: Sale = {
      ...linkedSale,
      id: 'sale_legacy_100',
      invoiceNumber: 'NX-261203-0100',
      customerName: 'Mteja wa Zamani',
      totalAmount: 200_000,
      amountPaid: 0,
      balanceDue: 200_000,
      paymentStatus: 'unpaid',
      linkedDebtId: undefined,
    };

    const portfolio = computeCustomerDebtPortfolio({
      sales: [linkedSale, legacySale],
      debts: [linkedDebt],
      reportDate: '2026-12-03',
      currency: 'TZS',
    });

    assert.equal(portfolio.totalCustomerDebts, 500_000);
    assert.equal(portfolio.openDebtsCount, 2);
  });

  await test('6. Multi-business isolation keeps metrics and reminders scoped per businessId', () => {
    const debts: DebtRecord[] = [
      makeDebt({ id: 'd_b1_c', businessId: 'biz_1', debtType: 'customer', originalAmount: 800_000, amountPaid: 200_000, remainingBalance: 600_000, dueDate: '2026-12-01' }),
      makeDebt({ id: 'd_b1_b', businessId: 'biz_1', debtType: 'business', originalAmount: 300_000, amountPaid: 0, remainingBalance: 300_000, dueDate: '2026-12-04' }),
      makeDebt({ id: 'd_b1_p', businessId: 'biz_1', debtType: 'customer', originalAmount: 150_000, amountPaid: 150_000, remainingBalance: 0, status: 'paid', dueDate: '2026-12-01' }),
      makeDebt({ id: 'd_b2_c', businessId: 'biz_2', debtType: 'customer', originalAmount: 9_000_000, amountPaid: 0, remainingBalance: 9_000_000, dueDate: '2026-12-01' }),
    ];

    const payments: DebtPaymentRecord[] = [
      {
        id: 'pay_1',
        debtId: 'd_b1_c',
        businessId: 'biz_1',
        ownerId: 'uid_owner',
        createdBy: 'uid_owner',
        debtType: 'customer',
        counterpartyName: 'Juma Hassan',
        amountPaid: 200_000,
        paymentDate: '2026-12-03',
        paymentMethod: 'cash',
        remainingBalanceAfter: 600_000,
        recordedAtIso: '2026-12-03T10:00:00.000Z',
      },
      {
        id: 'pay_other',
        debtId: 'd_b2_c',
        businessId: 'biz_2',
        ownerId: 'uid_owner',
        createdBy: 'uid_owner',
        debtType: 'customer',
        counterpartyName: 'Other Biz',
        amountPaid: 900_000,
        paymentDate: '2026-12-03',
        paymentMethod: 'cash',
        remainingBalanceAfter: 8_100_000,
        recordedAtIso: '2026-12-03T10:00:00.000Z',
      },
    ];

    const m1 = computeDebtDashboardMetrics(debts, payments, {
      todayIso: '2026-12-03',
      businessId: 'biz_1',
    });

    assert.equal(m1.totalCustomerDebts, 600_000);
    assert.equal(m1.totalBusinessDebts, 300_000);
    assert.equal(m1.overdueAmount, 600_000);
    assert.equal(m1.dueSoonAmount, 300_000);
    assert.equal(m1.paidAmount, 150_000);
    assert.equal(m1.paymentsReceivedTodayAmount, 200_000);
    assert.equal(m1.paymentsReceivedTodayCount, 1);

    const remB1 = generateDebtReminders(debts, {
      todayIso: '2026-12-03',
      businessId: 'biz_1',
    });
    assert.equal(remB1.every((r) => r.businessId === 'biz_1'), true);
    assert.equal(remB1.length, 2);
  });

  console.log(`\nALL DEBT MANAGEMENT TESTS PASSED (${passed}/${passed})`);
}

runDebtManagementTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
