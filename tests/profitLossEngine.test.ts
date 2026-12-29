import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeCompleteProfitLossReport,
  getPnlPeriodBounds,
  resolvePnlAccessScope,
} from '../shared/profitLossEngine.js';
import type { FxRateSnapshot } from '../shared/currencyEngine.js';
import type {
  Business,
  BusinessMember,
  BusinessMemberPermissions,
  CompanyBranch,
  DebtPaymentRecord,
  DebtRecord,
  Expense,
  Income,
  Product,
  Purchase,
  Sale,
} from '../src/types/domain.js';

const BASE_BIZ: Business = {
  id: 'biz-1',
  ownerId: 'owner-1',
  companyId: 'comp-1',
  name: 'Nexora Mart',
  industry: 'Retail',
  country: 'Tanzania',
  currency: 'TZS',
  timezone: 'Africa/Dar_es_Salaam',
  taxRate: 0,
  lowStockThreshold: 5,
  subscriptionPlan: 'professional',
  subscriptionStatus: 'active',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const EMPTY_PERMS: BusinessMemberPermissions = {
  sales: false,
  inventory: false,
  finance: false,
  customers: false,
  reports: false,
  logistics: false,
  ai: false,
  settings: false,
};

function makeProduct(overrides: Partial<Product>): Product {
  return {
    id: 'p1',
    businessId: 'biz-1',
    ownerId: 'owner-1',
    createdBy: 'owner-1',
    name: 'Sugar 1kg',
    sku: 'SUG-1',
    category: 'Groceries',
    unit: 'bag',
    costPrice: 2000,
    sellingPrice: 3000,
    quantity: 50,
    minStockLevel: 5,
    status: 'active',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeSale(overrides: Partial<Sale>): Sale {
  return {
    id: 's1',
    businessId: 'biz-1',
    ownerId: 'owner-1',
    createdBy: 'owner-1',
    invoiceNumber: 'INV-001',
    customerName: 'Asha',
    items: [
      {
        productId: 'p1',
        productName: 'Sugar 1kg',
        sku: 'SUG-1',
        unit: 'bag',
        quantity: 10,
        unitPrice: 3000,
        costPrice: 2000,
        lineTotal: 30000,
      },
    ],
    subtotal: 30000,
    discountAmount: 0,
    taxAmount: 0,
    totalAmount: 30000,
    totalCost: 20000,
    amountPaid: 30000,
    balanceDue: 0,
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    currency: 'TZS',
    saleDate: '2026-12-15',
    createdAt: '2026-12-15T09:00:00Z',
    updatedAt: '2026-12-15T09:00:00Z',
    ...overrides,
  };
}

function makeExpense(overrides: Partial<Expense>): Expense {
  return {
    id: 'e1',
    businessId: 'biz-1',
    ownerId: 'owner-1',
    createdBy: 'owner-1',
    title: 'Shop Rent',
    category: 'rent',
    amount: 5000,
    currency: 'TZS',
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    expenseDate: '2026-12-15',
    createdAt: '2026-12-15T10:00:00Z',
    updatedAt: '2026-12-15T10:00:00Z',
    ...overrides,
  };
}

test('Gross profit and net profit exact formulas with other income and other applicable costs', () => {
  const products = [
    makeProduct({ id: 'p1', name: 'Sugar', costPrice: 2000, sellingPrice: 3000 }),
    makeProduct({ id: 'p2', name: 'Oil', costPrice: 4000, sellingPrice: 7000 }),
  ];
  const sales: Sale[] = [
    makeSale({
      id: 's1',
      totalAmount: 100000,
      totalCost: 60000,
      amountPaid: 100000,
      balanceDue: 0,
      items: [
        {
          productId: 'p1',
          productName: 'Sugar',
          sku: 'SUG-1',
          unit: 'bag',
          quantity: 10,
          unitPrice: 3000,
          costPrice: 2000,
          lineTotal: 30000,
        },
        {
          productId: 'p2',
          productName: 'Oil',
          sku: 'OIL-1',
          unit: 'bottle',
          quantity: 10,
          unitPrice: 7000,
          costPrice: 4000,
          lineTotal: 70000,
        },
      ],
    }),
  ];
  const incomes: Income[] = [
    {
      id: 'i1',
      businessId: 'biz-1',
      ownerId: 'owner-1',
      createdBy: 'owner-1',
      title: 'Parcel delivery fee',
      source: 'service_fee',
      paymentMethod: 'cash',
      amount: 10000,
      currency: 'TZS',
      incomeDate: '2026-12-16',
      createdAt: '2026-12-16T10:00:00Z',
      updatedAt: '2026-12-16T10:00:00Z',
    },
  ];
  const expenses: Expense[] = [
    makeExpense({ id: 'e1', category: 'rent', amount: 15000 }),
    makeExpense({ id: 'e2', category: 'taxes', amount: 5000 }),
  ];

  const report = computeCompleteProfitLossReport({
    businessId: BASE_BIZ.id,
    businessName: BASE_BIZ.name,
    currency: 'TZS',
    granularity: 'monthly',
    referenceDate: '2026-12-20',
    products,
    sales,
    incomes,
    expenses,
  });

  const cur = report.activeBucket.current;
  assert.equal(cur.totalSales, 100000);
  assert.equal(cur.otherIncome, 10000);
  assert.equal(cur.totalRevenue, 110000);
  assert.equal(cur.cogs, 60000);
  assert.equal(cur.grossProfit, 40000);
  assert.equal(cur.grossMarginPct, 40);
  assert.equal(cur.coreOperatingExpenses, 15000);
  assert.equal(cur.otherApplicableCosts, 5000);
  assert.equal(cur.totalOperatingExpenses, 20000);
  assert.equal(cur.netProfit, 30000);
  assert.equal(cur.netLoss, 0);
  assert.equal(cur.isLoss, false);
  assert.equal(cur.reliability, 'actual');
  assert.equal(cur.productProfitability[0]?.name, 'Oil');
  assert.equal(cur.productProfitability[0]?.grossProfit, 30000);
});

test('Negative result sets isLoss=true and positive netLoss magnitude', () => {
  const report = computeCompleteProfitLossReport({
    businessId: BASE_BIZ.id,
    businessName: BASE_BIZ.name,
    currency: 'TZS',
    granularity: 'monthly',
    referenceDate: '2026-12-20',
    products: [makeProduct({})],
    sales: [makeSale({ totalAmount: 30000, totalCost: 20000 })],
    expenses: [makeExpense({ amount: 25000 })],
  });

  const cur = report.activeBucket.current;
  assert.equal(cur.grossProfit, 10000);
  assert.equal(cur.netProfit, -15000);
  assert.equal(cur.netLoss, 15000);
  assert.equal(cur.isLoss, true);
});

test('Missing cost data returns null COGS/GP/NP and incomplete reliability instead of fake profit', () => {
  const report = computeCompleteProfitLossReport({
    businessId: BASE_BIZ.id,
    businessName: BASE_BIZ.name,
    currency: 'TZS',
    granularity: 'monthly',
    referenceDate: '2026-12-20',
    products: [makeProduct({ id: 'p-nocost', costPrice: 0 })],
    sales: [
      makeSale({
        totalAmount: 50000,
        totalCost: 0,
        items: [
          {
            productId: 'p-nocost',
            productName: 'Mystery Box',
            sku: 'M-1',
            unit: 'box',
            quantity: 2,
            unitPrice: 25000,
            costPrice: 0,
            lineTotal: 50000,
          },
        ],
      }),
    ],
    expenses: [makeExpense({ amount: 5000 })],
  });

  const cur = report.activeBucket.current;
  assert.equal(cur.cogs, null);
  assert.equal(cur.grossProfit, null);
  assert.equal(cur.netProfit, null);
  assert.equal(cur.reliability, 'incomplete');
  assert.equal(cur.costReliability, 'missing');
  assert.equal(cur.salesMissingCostCount, 1);
  assert.ok(report.dataQuality.disclosures.length > 0);
});

test('Catalog cost fallback labels reliability as estimated', () => {
  const report = computeCompleteProfitLossReport({
    businessId: BASE_BIZ.id,
    businessName: BASE_BIZ.name,
    currency: 'TZS',
    granularity: 'monthly',
    referenceDate: '2026-12-20',
    products: [makeProduct({ id: 'p1', costPrice: 2000 })],
    sales: [
      makeSale({
        totalAmount: 30000,
        totalCost: 0,
        items: [
          {
            productId: 'p1',
            productName: 'Sugar 1kg',
            sku: 'SUG-1',
            unit: 'bag',
            quantity: 10,
            unitPrice: 3000,
            costPrice: 0,
            lineTotal: 30000,
          },
        ],
      }),
    ],
  });

  const cur = report.activeBucket.current;
  assert.equal(cur.cogs, 20000);
  assert.equal(cur.grossProfit, 10000);
  assert.equal(cur.reliability, 'estimated');
  assert.equal(cur.salesWithEstimatedCostCount, 1);
});

test('Anti-double-counting excludes inventory_purchase expenses and POs from OpEx', () => {
  const purchases: Purchase[] = [
    {
      id: 'po-1',
      businessId: 'biz-1',
      ownerId: 'owner-1',
      createdBy: 'owner-1',
      orderNumber: 'PO-1',
      supplierName: 'Wholesale Co',
      productId: 'p1',
      productName: 'Sugar 1kg',
      quantity: 100,
      unitCost: 2000,
      totalCost: 200000,
      paymentStatus: 'unpaid',
      status: 'received',
      currency: 'TZS',
      purchaseDate: '2026-12-10',
      createdAt: '2026-12-10T09:00:00Z',
      updatedAt: '2026-12-10T09:00:00Z',
    },
  ];
  const expenses: Expense[] = [
    makeExpense({ id: 'e1', category: 'rent', amount: 10000 }),
    makeExpense({ id: 'e2', category: 'inventory_purchase', amount: 80000 }),
  ];

  const report = computeCompleteProfitLossReport({
    businessId: BASE_BIZ.id,
    businessName: BASE_BIZ.name,
    currency: 'TZS',
    granularity: 'monthly',
    referenceDate: '2026-12-20',
    products: [makeProduct({})],
    sales: [
      makeSale({
        totalAmount: 100000,
        totalCost: 60000,
        items: [
          {
            productId: 'p1',
            productName: 'Sugar 1kg',
            sku: 'SUG-1',
            unit: 'bag',
            quantity: 30,
            unitPrice: 3333.33,
            costPrice: 2000,
            lineTotal: 100000,
          },
        ],
      }),
    ],
    expenses,
    purchases,
  });

  const cur = report.activeBucket.current;
  assert.equal(cur.coreOperatingExpenses, 10000);
  assert.equal(cur.totalOperatingExpenses, 10000);
  assert.equal(cur.netProfit, 30000);
  assert.equal(cur.inventoryMemo.inventoryPurchaseExpenses, 80000);
  assert.equal(cur.inventoryMemo.recordedPurchasesTotal, 200000);
  assert.equal(cur.inventoryMemo.recordedPurchasesUnpaid, 200000);
  assert.equal(cur.inventoryMemo.doubleCountPrevented, true);
  assert.equal(report.activeBucket.payables.fromUnpaidPurchases, 200000);
});

test('Cash vs credit, standalone debt payments, and deduplicated receivables vs payables', () => {
  const sales: Sale[] = [
    makeSale({
      id: 's-cash',
      totalAmount: 50000,
      totalCost: 30000,
      amountPaid: 50000,
      balanceDue: 0,
      paymentStatus: 'paid',
      saleDate: '2026-12-10',
    }),
    makeSale({
      id: 's-credit-linked',
      totalAmount: 100000,
      totalCost: 60000,
      amountPaid: 20000,
      balanceDue: 80000,
      paymentStatus: 'partial',
      saleDate: '2026-12-12',
    }),
    makeSale({
      id: 's-credit-unlinked',
      totalAmount: 40000,
      totalCost: 20000,
      amountPaid: 0,
      balanceDue: 40000,
      paymentStatus: 'unpaid',
      saleDate: '2026-12-14',
    }),
  ];

  const debts: DebtRecord[] = [
    {
      id: 'd-cust-linked',
      businessId: 'biz-1',
      ownerId: 'owner-1',
      createdBy: 'owner-1',
      debtType: 'customer',
      counterpartyName: 'Asha',
      originalAmount: 100000,
      amountPaid: 20000,
      remainingBalance: 80000,
      currency: 'TZS',
      saleId: 's-credit-linked',
      debtDate: '2026-12-12',
      dueDate: '2026-12-01',
      status: 'overdue',
      createdAt: '2026-12-12T00:00:00Z',
      updatedAt: '2026-12-12T00:00:00Z',
    },
    {
      id: 'd-biz-1',
      businessId: 'biz-1',
      ownerId: 'owner-1',
      createdBy: 'owner-1',
      debtType: 'business',
      counterpartyName: 'Supplier X',
      originalAmount: 70000,
      amountPaid: 10000,
      remainingBalance: 60000,
      currency: 'TZS',
      debtDate: '2026-12-05',
      dueDate: '2026-12-30',
      status: 'partial',
      createdAt: '2026-12-05T00:00:00Z',
      updatedAt: '2026-12-05T00:00:00Z',
    },
  ];

  const debtPayments: DebtPaymentRecord[] = [
    {
      id: 'dp-linked-initial',
      businessId: 'biz-1',
      ownerId: 'owner-1',
      createdBy: 'owner-1',
      debtId: 'd-cust-linked',
      debtType: 'customer',
      saleId: 's-credit-linked',
      counterpartyName: 'Asha',
      amountPaid: 20000,
      remainingBalanceAfter: 80000,
      currency: 'TZS',
      paymentMethod: 'cash',
      paymentDate: '2026-12-12',
      createdAt: '2026-12-12T09:05:00Z',
    },
    {
      id: 'dp-standalone',
      businessId: 'biz-1',
      ownerId: 'owner-1',
      createdBy: 'owner-1',
      debtId: 'd-cust-linked',
      debtType: 'customer',
      counterpartyName: 'Asha',
      amountPaid: 15000,
      remainingBalanceAfter: 65000,
      currency: 'TZS',
      paymentMethod: 'mobile_money',
      paymentDate: '2026-12-18',
      createdAt: '2026-12-18T12:00:00Z',
    },
  ];

  const expenses: Expense[] = [
    makeExpense({ id: 'e-unpaid', amount: 12000, paymentStatus: 'pending' }),
  ];

  const report = computeCompleteProfitLossReport({
    businessId: BASE_BIZ.id,
    businessName: BASE_BIZ.name,
    currency: 'TZS',
    granularity: 'monthly',
    referenceDate: '2026-12-20',
    products: [makeProduct({})],
    sales,
    debts,
    debtPayments,
    expenses,
  });

  const cc = report.activeBucket.current.cashCredit;
  assert.equal(cc.cashFromImmediateSales, 50000);
  assert.equal(cc.downPaymentsOnCreditSales, 20000);
  assert.equal(cc.standaloneDebtPaymentsCollected, 15000);
  assert.equal(cc.totalCashReceived, 85000);
  assert.equal(cc.creditSalesIssued, 140000);
  assert.equal(cc.creditSalesCount, 2);

  assert.equal(report.activeBucket.receivables.fromDebtLedger, 80000);
  assert.equal(report.activeBucket.receivables.fromUnlinkedCreditSales, 40000);
  assert.equal(report.activeBucket.receivables.totalOutstanding, 120000);
  assert.equal(report.activeBucket.receivables.overdueAmount, 80000);

  assert.equal(report.activeBucket.payables.fromBusinessDebts, 60000);
  assert.equal(report.activeBucket.payables.fromUnpaidExpenses, 12000);
  assert.equal(report.activeBucket.payables.totalOutstanding, 72000);
});

test('Daily, weekly (Mon-Sun), monthly, yearly period bounds and comparisons', () => {
  const daily = getPnlPeriodBounds('daily', '2026-12-16');
  assert.equal(daily.current.start, '2026-12-16');
  assert.equal(daily.previous.start, '2026-12-15');
  assert.equal(daily.series.length, 14);

  const weekly = getPnlPeriodBounds('weekly', '2026-12-16');
  assert.equal(weekly.current.start, '2026-12-14');
  assert.equal(weekly.current.end, '2026-12-20');
  assert.equal(weekly.previous.start, '2026-12-07');
  assert.equal(weekly.previous.end, '2026-12-13');
  assert.equal(weekly.series.length, 8);

  const monthly = getPnlPeriodBounds('monthly', '2026-12-16');
  assert.equal(monthly.current.start, '2026-12-01');
  assert.equal(monthly.current.end, '2026-12-31');
  assert.equal(monthly.previous.start, '2026-11-01');
  assert.equal(monthly.previous.end, '2026-11-30');
  assert.equal(monthly.series.length, 12);

  const yearly = getPnlPeriodBounds('yearly', '2026-12-16');
  assert.equal(yearly.current.start, '2026-01-01');
  assert.equal(yearly.current.end, '2026-12-31');
  assert.equal(yearly.previous.start, '2025-01-01');
  assert.equal(yearly.previous.end, '2025-12-31');
  assert.equal(yearly.series.length, 5);

  const report = computeCompleteProfitLossReport({
    businessId: BASE_BIZ.id,
    businessName: BASE_BIZ.name,
    currency: 'TZS',
    granularity: 'monthly',
    referenceDate: '2026-12-20',
    products: [makeProduct({})],
    sales: [
      makeSale({ id: 'prev', saleDate: '2026-11-10', totalAmount: 100000, totalCost: 60000 }),
      makeSale({ id: 'cur', saleDate: '2026-12-10', totalAmount: 150000, totalCost: 90000 }),
    ],
  });
  assert.equal(report.activeBucket.comparison.totalSales.previous, 100000);
  assert.equal(report.activeBucket.comparison.totalSales.current, 150000);
  assert.equal(report.activeBucket.comparison.totalSales.delta, 50000);
  assert.equal(report.activeBucket.comparison.totalSales.changePct, 50);
});

test('Multi-currency isolation never mixes TZS and USD; FX consolidates only with verified rates', () => {
  const sales: Sale[] = [
    makeSale({
      id: 's-tzs',
      currency: 'TZS',
      totalAmount: 250000,
      totalCost: 150000,
      items: [
        {
          productId: 'p1',
          productName: 'Sugar',
          sku: 'SUG-1',
          unit: 'bag',
          quantity: 10,
          unitPrice: 25000,
          costPrice: 15000,
          lineTotal: 250000,
        },
      ],
    }),
    makeSale({
      id: 's-usd',
      currency: 'USD',
      totalAmount: 100,
      totalCost: 60,
      items: [
        {
          productId: 'p1',
          productName: 'Sugar',
          sku: 'SUG-1',
          unit: 'bag',
          quantity: 10,
          unitPrice: 10,
          costPrice: 6,
          lineTotal: 100,
        },
      ],
    }),
  ];

  const isolated = computeCompleteProfitLossReport({
    businessId: BASE_BIZ.id,
    businessName: BASE_BIZ.name,
    currency: 'TZS',
    granularity: 'monthly',
    referenceDate: '2026-12-20',
    products: [makeProduct({})],
    sales,
  });
  assert.equal(isolated.dataQuality.hasMixedCurrencies, true);
  assert.deepEqual(isolated.availableCurrencies.sort(), ['TZS', 'USD']);
  assert.equal(isolated.currencyBuckets.TZS?.current.totalSales, 250000);
  assert.equal(isolated.currencyBuckets.USD?.current.totalSales, 100);
  assert.equal(isolated.isConsolidatedFx, false);

  const fx: FxRateSnapshot = {
    baseCurrency: 'USD',
    rates: { USD: 1, TZS: 2500 },
    providerName: 'TestFX',
    updatedAtIso: '2026-12-20T08:00:00Z',
    fetchedAtMs: Date.now(),
    stale: false,
    source: 'live',
  };
  const consolidated = computeCompleteProfitLossReport({
    businessId: BASE_BIZ.id,
    businessName: BASE_BIZ.name,
    currency: 'TZS',
    granularity: 'monthly',
    referenceDate: '2026-12-20',
    products: [makeProduct({})],
    sales,
    consolidateWithFx: true,
    fxSnapshot: fx,
    targetCurrency: 'TZS',
  });
  assert.equal(consolidated.isConsolidatedFx, true);
  assert.equal(consolidated.activeBucket.current.totalSales, 500000);
  assert.equal(consolidated.activeBucket.current.cogs, 300000);
  assert.equal(consolidated.activeBucket.current.grossProfit, 200000);

  const missingFx = computeCompleteProfitLossReport({
    businessId: BASE_BIZ.id,
    businessName: BASE_BIZ.name,
    currency: 'TZS',
    granularity: 'monthly',
    referenceDate: '2026-12-20',
    products: [makeProduct({})],
    sales: [
      ...sales,
      makeSale({
        id: 's-eur',
        currency: 'EUR',
        totalAmount: 50,
        totalCost: 30,
        items: [
          {
            productId: 'p1',
            productName: 'Sugar',
            sku: 'SUG-1',
            unit: 'bag',
            quantity: 5,
            unitPrice: 10,
            costPrice: 6,
            lineTotal: 50,
          },
        ],
      }),
    ],
    consolidateWithFx: true,
    fxSnapshot: fx,
    targetCurrency: 'TZS',
  });
  assert.equal(missingFx.isConsolidatedFx, false);
  assert.deepEqual(missingFx.dataQuality.missingFxCurrencies, ['EUR']);

  // Foreign currency sale missing line costPrice MUST NOT fall back to TZS catalog costPrice
  const foreignNoCost = computeCompleteProfitLossReport({
    businessId: BASE_BIZ.id,
    businessName: BASE_BIZ.name,
    currency: 'TZS',
    granularity: 'monthly',
    referenceDate: '2026-12-20',
    products: [makeProduct({ id: 'p1', costPrice: 2000 })],
    sales: [
      makeSale({
        id: 's-usd-nocost',
        currency: 'USD',
        totalAmount: 100,
        totalCost: 0,
        items: [
          {
            productId: 'p1',
            productName: 'Sugar',
            sku: 'SUG-1',
            unit: 'bag',
            quantity: 10,
            unitPrice: 10,
            costPrice: 0,
            lineTotal: 100,
          },
        ],
      }),
    ],
  });
  assert.equal(foreignNoCost.currencyBuckets.USD?.current.cogs, null);
  assert.equal(foreignNoCost.currencyBuckets.USD?.current.reliability, 'incomplete');
});

test('Branch and RBAC scoping restricts employees to assigned branch and enforces permissions', () => {
  const branches: CompanyBranch[] = [
    {
      id: 'br-a',
      companyId: 'comp-1',
      businessId: 'biz-1',
      ownerId: 'owner-1',
      createdBy: 'owner-1',
      name: 'Branch A',
      code: 'BR-A',
      city: 'Dar es Salaam',
      country: 'Tanzania',
      isPrimary: true,
      status: 'active',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ];
  const ownerScope = resolvePnlAccessScope({
    business: BASE_BIZ,
    userUid: 'owner-1',
    role: 'owner',
    permissions: EMPTY_PERMS,
    membership: null,
    branches,
  });
  assert.equal(ownerScope.canViewPnl, true);
  assert.equal(ownerScope.canExport, true);
  assert.equal(ownerScope.canSwitchBranches, true);
  assert.equal(ownerScope.lockedBranchId, null);

  const branchMember: BusinessMember = {
    id: 'biz-1_emp-1',
    businessId: 'biz-1',
    businessName: 'Nexora Mart',
    ownerId: 'owner-1',
    memberUid: 'emp-1',
    memberName: 'Employee',
    memberEmail: 'emp@test.com',
    role: 'branch_manager',
    branchId: 'br-a',
    status: 'active',
    permissions: { ...EMPTY_PERMS, reports: true },
    invitedBy: 'owner-1',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
  const empScope = resolvePnlAccessScope({
    business: BASE_BIZ,
    userUid: 'emp-1',
    role: 'branch_manager',
    permissions: branchMember.permissions,
    membership: branchMember,
    branches,
  });
  assert.equal(empScope.canViewPnl, true);
  assert.equal(empScope.canExport, true);
  assert.equal(empScope.canSwitchBranches, false);
  assert.equal(empScope.lockedBranchId, 'br-a');

  const cashierScope = resolvePnlAccessScope({
    business: BASE_BIZ,
    userUid: 'cashier-1',
    role: 'cashier',
    permissions: { ...EMPTY_PERMS, sales: true },
    membership: {
      ...branchMember,
      id: 'biz-1_cashier-1',
      memberUid: 'cashier-1',
      role: 'cashier',
      permissions: { ...EMPTY_PERMS, sales: true },
    },
    branches,
  });
  assert.equal(cashierScope.canViewPnl, false);
  assert.equal(cashierScope.canExport, false);

  const branchReport = computeCompleteProfitLossReport({
    businessId: BASE_BIZ.id,
    businessName: BASE_BIZ.name,
    branchId: 'br-a',
    currency: 'TZS',
    granularity: 'monthly',
    referenceDate: '2026-12-20',
    products: [makeProduct({})],
    sales: [
      makeSale({ id: 'sa', branchId: 'br-a', totalAmount: 30000, totalCost: 20000 }),
      makeSale({ id: 'sb', branchId: 'br-b', totalAmount: 90000, totalCost: 60000 }),
    ],
  });
  assert.equal(branchReport.activeBucket.current.totalSales, 30000);
});
