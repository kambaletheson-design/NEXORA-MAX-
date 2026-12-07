import assert from 'node:assert/strict';
import {
  aggregateMultiBusinessAlerts,
  classifySimpleAlertGroup,
  computeCustomerDebtPortfolio,
  evaluateSmartBusinessAlerts,
  normalizeSmartAlertCategory,
  reconcileSmartAlerts,
} from '../shared/smartAlertsEngine.js';
import type {
  Business,
  DailyBusinessReport,
  Expense,
  NotificationPreferences,
  Product,
  Purchase,
  Sale,
  Shipment,
  SmartAlertCategory,
  WeeklyBusinessReport,
} from '../src/types/domain.js';

function makeBusiness(overrides: Partial<Business> = {}): Business {
  return {
    id: 'biz_tzs',
    name: 'Nexora Supermarket',
    industry: 'Retail',
    country: 'Tanzania',
    currency: 'TZS',
    language: 'sw',
    timezone: 'Africa/Dar_es_Salaam',
    taxRate: 18,
    lowStockThreshold: 5,
    monthlyExpenseBudget: 1_000_000,
    ownerId: 'uid_owner',
    subscriptionPlan: 'professional',
    subscriptionStatus: 'active',
    ...overrides,
  };
}

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod_1',
    businessId: 'biz_tzs',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    sku: 'NXR-0001',
    name: 'Maziwa Fresh 1L',
    category: 'Dairy',
    unit: 'pcs',
    costPrice: 2000,
    sellingPrice: 3000,
    quantity: 10,
    minStockLevel: 5,
    status: 'active',
    ...overrides,
  };
}

function makeSale(overrides: Partial<Sale> = {}): Sale {
  return {
    id: 'sale_1',
    businessId: 'biz_tzs',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    invoiceNumber: 'INV-100',
    customerName: 'Baraka Juma',
    customerPhone: '+255712000111',
    items: [
      {
        productId: 'prod_1',
        sku: 'NXR-0001',
        productName: 'Maziwa Fresh 1L',
        unit: 'pcs',
        quantity: 10,
        unitPrice: 3000,
        costPrice: 2000,
        lineTotal: 30_000,
      },
    ],
    subtotal: 30_000,
    discountAmount: 0,
    taxAmount: 0,
    totalAmount: 30_000,
    totalCost: 20_000,
    amountPaid: 30_000,
    balanceDue: 0,
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    saleDate: '2026-11-30',
    ...overrides,
  };
}

function makePurchase(overrides: Partial<Purchase> = {}): Purchase {
  return {
    id: 'pur_1',
    businessId: 'biz_tzs',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    orderNumber: 'PO-001',
    supplierName: 'Azam Distributors',
    productId: 'prod_1',
    productName: 'Maziwa Fresh 1L',
    quantity: 50,
    unitCost: 2000,
    totalCost: 100_000,
    paymentStatus: 'unpaid',
    status: 'received',
    purchaseDate: '2026-11-20',
    dueDate: '2026-12-03',
    ...overrides,
  };
}

function makeExpense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: 'exp_1',
    businessId: 'biz_tzs',
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    title: 'Kodi ya Duka',
    category: 'rent',
    amount: 500_000,
    vendor: 'Mzee Salum',
    paymentMethod: 'bank_transfer',
    expenseDate: '2026-11-15',
    paymentStatus: 'paid',
    ...overrides,
  };
}

async function runSmartAlertsTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  // 2026-11-30 12:00 UTC => 15:00 Africa/Dar_es_Salaam (2026-11-30)
  const refNow = new Date('2026-11-30T12:00:00.000Z');

  await test('1. Generates all 9 SmartAlertCategory types & all 5 semantic severities deterministically', () => {
    const biz = makeBusiness({ monthlyExpenseBudget: 1_000_000 });
    const products: Product[] = [
      makeProduct({ id: 'p_out', name: 'Mafuta 5L', quantity: 0, minStockLevel: 5 }), // critical low_stock
      makeProduct({
        id: 'p_exp_soon',
        name: 'Mtindi 500ml',
        quantity: 12,
        minStockLevel: 3,
        expiryDate: '2026-12-15', // 15 days out -> upcoming expiring_stock
      }),
    ];
    const sales: Sale[] = [
      // Prior 7 days: 2026-11-17..2026-11-23 (4 sales across 4 days totaling 800,000)
      makeSale({ id: 's_p1', saleDate: '2026-11-18', totalAmount: 200_000, amountPaid: 200_000 }),
      makeSale({ id: 's_p2', saleDate: '2026-11-19', totalAmount: 200_000, amountPaid: 200_000 }),
      makeSale({ id: 's_p3', saleDate: '2026-11-21', totalAmount: 200_000, amountPaid: 200_000 }),
      makeSale({ id: 's_p4', saleDate: '2026-11-22', totalAmount: 200_000, amountPaid: 200_000 }),
      // Recent 7 days: 2026-11-24..2026-11-30 (dropped to 150,000 -> critical/warning drop)
      makeSale({
        id: 's_debt_over',
        saleDate: '2026-11-25',
        customerName: 'Mussa Omari',
        totalAmount: 150_000,
        amountPaid: 50_000,
        balanceDue: 100_000,
        paymentMethod: 'credit',
        paymentStatus: 'partial',
        dueDate: '2026-11-27', // overdue
      }),
      // Paid credit invoice for key_activity success
      makeSale({
        id: 's_debt_paid',
        saleDate: '2026-11-10',
        customerName: 'Neema Ally',
        totalAmount: 90_000,
        amountPaid: 90_000,
        balanceDue: 0,
        paymentMethod: 'credit',
        paymentStatus: 'paid',
      }),
    ];
    const purchases: Purchase[] = [
      makePurchase({
        id: 'pur_upcoming',
        totalCost: 250_000,
        paymentStatus: 'unpaid',
        dueDate: '2026-12-03', // upcoming_payment + payable_debt warning
      }),
    ];
    const expenses: Expense[] = [
      makeExpense({ id: 'exp_1', amount: 850_000, expenseDate: '2026-11-10' }), // 85% budget -> warning expense_budget
    ];
    const shipments: Shipment[] = [
      {
        id: 'shp_1',
        businessId: 'biz_tzs',
        ownerId: 'uid_owner',
        createdBy: 'uid_owner',
        trackingCode: 'TRK-001',
        origin: 'Dar',
        destination: 'Arusha',
        driverName: 'Ali',
        cargoDescription: 'Retail inventory',
        weightKg: 250,
        deliveryFee: 50_000,
        status: 'delayed',
        scheduledDate: '2026-11-30',
      },
    ];
    const latestReport: DailyBusinessReport = {
      id: 'rep_biz_tzs_20261130',
      businessId: 'biz_tzs',
      ownerId: 'uid_owner',
      reportDate: '2026-11-30',
      timezone: 'Africa/Dar_es_Salaam',
      currency: 'TZS',
      totalDailySales: 0,
      salesCount: 0,
      otherDailyIncome: 0,
      dailyCogs: 0,
      totalDailyExpenses: 0,
      expensesCount: 0,
      dailyProfitOrLoss: 0,
      productsSold: [],
      lowStockProducts: [],
      totalRemainingStockUnits: 12,
      activeProductCount: 2,
      outOfStockCount: 1,
      baselineDailyExpenseAvg: 0,
      expenseChangePct: 0,
      outstandingDebts: 100_000,
      unpaidSalesCount: 1,
      importantChanges: [],
      aiInsights: {
        headline: 'Test',
        dailyInsight: 'Test',
        salesAnalysis: 'Test',
        expenseAnalysis: 'Test',
        stockRecommendations: [],
        suggestions: [],
      },
      model: 'deterministic',
      generationSource: 'manual',
    };

    const evaluation = evaluateSmartBusinessAlerts({
      business: biz,
      ownerId: 'uid_owner',
      products,
      sales,
      purchases,
      expenses,
      shipments,
      latestReport,
      language: 'sw',
      now: refNow,
    });

    const foundCategories = new Set<SmartAlertCategory>(
      evaluation.alerts.map((a) => normalizeSmartAlertCategory(a.category)),
    );
    const expectedCategories: SmartAlertCategory[] = [
      'customer_debt',
      'payable_debt',
      'low_stock',
      'sales_performance',
      'expense_budget',
      'expiring_stock',
      'upcoming_payment',
      'business_report',
      'key_activity',
    ];
    for (const cat of expectedCategories) {
      assert.ok(foundCategories.has(cat), `Missing expected alert category: ${cat}`);
    }

    assert.ok(evaluation.countsBySeverity.critical > 0);
    assert.ok(evaluation.countsBySeverity.warning > 0);
    assert.ok(evaluation.countsBySeverity.upcoming > 0);
    assert.ok(evaluation.countsBySeverity.info > 0);
    assert.ok(evaluation.countsBySeverity.success > 0);
  });

  await test('2. computeCustomerDebtPortfolio aggregates debtors, overdue/approaching/paid totals, and routes', () => {
    const portfolio = computeCustomerDebtPortfolio({
      reportDate: '2026-11-30',
      paymentReminderDays: 7,
      sales: [
        makeSale({
          id: 's1',
          customerName: 'Asha Bakari',
          customerPhone: '+255700111222',
          totalAmount: 500_000,
          amountPaid: 100_000,
          balanceDue: 400_000,
          paymentMethod: 'credit',
          paymentStatus: 'partial',
          dueDate: '2026-11-25', // overdue
        }),
        makeSale({
          id: 's2',
          customerName: 'Asha Bakari',
          totalAmount: 200_000,
          amountPaid: 0,
          balanceDue: 200_000,
          paymentMethod: 'credit',
          paymentStatus: 'unpaid',
          dueDate: '2026-12-02', // approaching
        }),
        makeSale({
          id: 's3',
          customerName: 'Hamisi Said',
          totalAmount: 150_000,
          amountPaid: 0,
          balanceDue: 150_000,
          paymentMethod: 'credit',
          paymentStatus: 'unpaid',
          dueDate: '2026-11-30', // due_today
        }),
        makeSale({
          id: 's4',
          customerName: 'Zainab Musa',
          totalAmount: 300_000,
          amountPaid: 300_000,
          balanceDue: 0,
          paymentMethod: 'credit',
          paymentStatus: 'paid',
        }),
      ],
    });

    assert.equal(portfolio.totalCustomerDebts, 750_000);
    assert.equal(portfolio.openDebtsCount, 3);
    assert.equal(portfolio.overdueAmount, 400_000);
    assert.equal(portfolio.dueTodayAmount, 150_000);
    assert.equal(portfolio.approachingAmount, 200_000);
    assert.equal(portfolio.paidDebtsAmount, 400_000); // 100k partial + 300k settled
    assert.equal(portfolio.paidInvoicesCount, 1);
    assert.equal(portfolio.debtors.length, 2);
    assert.equal(portfolio.debtors[0].customerName, 'Asha Bakari');
    assert.equal(portfolio.debtors[0].totalBalance, 600_000);
    assert.equal(portfolio.debtors[0].invoiceCount, 2);
    assert.ok(portfolio.debtors[0].route.includes('/reports?section=debts&customer=Asha%20Bakari'));
  });

  await test('3. Expiry alert thresholds (expired=critical, <=7d=warning, <=window=upcoming) & sales sufficiency guard', () => {
    const biz = makeBusiness({ monthlyExpenseBudget: 0 });
    const products: Product[] = [
      makeProduct({ id: 'p_dead', name: 'Yoghurt', quantity: 5, expiryDate: '2026-11-28' }), // -2d
      makeProduct({ id: 'p_7d', name: 'Mkate', quantity: 5, expiryDate: '2026-12-05' }), // +5d
      makeProduct({ id: 'p_20d', name: 'Juice', quantity: 5, expiryDate: '2026-12-20' }), // +20d
      makeProduct({ id: 'p_far', name: 'Sabuni', quantity: 5, expiryDate: '2027-06-01' }), // outside 30d
    ];
    // Only 1 prior sale (insufficient history -> no false sales drop alert)
    const sparseSales: Sale[] = [
      makeSale({ id: 's_only', saleDate: '2026-11-20', totalAmount: 500_000, amountPaid: 500_000 }),
    ];

    const ev = evaluateSmartBusinessAlerts({
      business: biz,
      ownerId: 'uid_owner',
      products,
      sales: sparseSales,
      purchases: [],
      expenses: [],
      now: refNow,
    });

    assert.equal(ev.expiringProducts.length, 3);
    assert.equal(ev.salesComparison.hasSufficientHistory, false);
    assert.equal(
      ev.alerts.some((a) => normalizeSmartAlertCategory(a.category) === 'sales_performance'),
      false,
    );

    const expAlerts = ev.alerts.filter(
      (a) => normalizeSmartAlertCategory(a.category) === 'expiring_stock',
    );
    assert.equal(expAlerts.find((a) => a.relatedEntityId === 'p_dead')?.severity, 'critical');
    assert.equal(expAlerts.find((a) => a.relatedEntityId === 'p_7d')?.severity, 'warning');
    assert.equal(expAlerts.find((a) => a.relatedEntityId === 'p_20d')?.severity, 'upcoming');
  });

  await test('4. Expense budget exceedance & 30d baseline daily spike fallback', () => {
    const overBiz = makeBusiness({ monthlyExpenseBudget: 500_000 });
    const overEv = evaluateSmartBusinessAlerts({
      business: overBiz,
      ownerId: 'uid_owner',
      products: [],
      sales: [],
      purchases: [],
      expenses: [makeExpense({ id: 'e_big', amount: 650_000, expenseDate: '2026-11-25' })],
      now: refNow,
    });
    assert.equal(overEv.budgetStatus.isBudgetExceeded, true);
    assert.equal(
      overEv.alerts.find((a) => a.category === 'expense_budget')?.severity,
      'critical',
    );

    // No monthly budget -> triggers spike alert when today >= 1.5x of >=3-day baseline
    const noBudgetBiz = makeBusiness({ monthlyExpenseBudget: 0 });
    const moderateSpikeEv = evaluateSmartBusinessAlerts({
      business: noBudgetBiz,
      ownerId: 'uid_owner',
      products: [],
      sales: [],
      purchases: [],
      expenses: [
        makeExpense({ id: 'e1', amount: 20_000, expenseDate: '2026-11-10' }),
        makeExpense({ id: 'e2', amount: 20_000, expenseDate: '2026-11-12' }),
        makeExpense({ id: 'e3', amount: 20_000, expenseDate: '2026-11-14' }),
        makeExpense({ id: 'e_today_mod', amount: 40_000, expenseDate: '2026-11-30' }),
      ],
      now: refNow,
    });
    assert.equal(moderateSpikeEv.budgetStatus.baselineDailyAvg, 20_000);
    assert.equal(
      moderateSpikeEv.alerts.find((a) => a.id === 'smart_biz_tzs_expense_budget_spike')?.severity,
      'warning',
    );

    // Extreme unusual spike >= 2.5x baseline escalates to critical (attention)
    const extremeSpikeEv = evaluateSmartBusinessAlerts({
      business: noBudgetBiz,
      ownerId: 'uid_owner',
      products: [],
      sales: [],
      purchases: [],
      expenses: [
        makeExpense({ id: 'e1', amount: 20_000, expenseDate: '2026-11-10' }),
        makeExpense({ id: 'e2', amount: 20_000, expenseDate: '2026-11-12' }),
        makeExpense({ id: 'e3', amount: 20_000, expenseDate: '2026-11-14' }),
        makeExpense({ id: 'e_today', amount: 60_000, expenseDate: '2026-11-30' }),
      ],
      now: refNow,
    });
    assert.equal(
      extremeSpikeEv.alerts.find((a) => a.id === 'smart_biz_tzs_expense_budget_spike')?.severity,
      'critical',
    );
  });

  await test('5. reconcileSmartAlerts deduplicates, preserves read/dismissed, resets on change, and auto-resolves cleared conditions', () => {
    const biz = makeBusiness();
    const ev = evaluateSmartBusinessAlerts({
      business: biz,
      ownerId: 'uid_owner',
      products: [makeProduct({ id: 'p_low', quantity: 2, minStockLevel: 5 })],
      sales: [],
      purchases: [],
      expenses: [],
      now: refNow,
    });
    const lowCandidate = ev.alerts.find((a) => a.category === 'low_stock')!;
    assert.ok(lowCandidate);

    const existing = [
      {
        ...lowCandidate,
        isRead: true,
        pushDelivered: true,
        status: 'active' as const,
      },
      {
        ...lowCandidate,
        id: 'smart_biz_tzs_low_stock_cleared',
        relatedEntityId: 'cleared_prod',
        status: 'active' as const,
        isRead: true,
        pushDelivered: true,
      },
    ];

    const plan = reconcileSmartAlerts({
      businessId: 'biz_tzs',
      candidates: [lowCandidate],
      existing,
      nowIso: '2026-11-30T12:00:00.000Z',
    });
    assert.equal(plan.toCreate.length, 0);
    assert.equal(plan.toUpdate.length, 0);
    assert.equal(plan.toResolve.length, 1);
    assert.equal(plan.toResolve[0].id, 'smart_biz_tzs_low_stock_cleared');

    // Material change in severity resets isRead & pushDelivered
    const escalatedCandidate = { ...lowCandidate, severity: 'critical' as const, fingerprint: 'changed' };
    const escalatedPlan = reconcileSmartAlerts({
      businessId: 'biz_tzs',
      candidates: [escalatedCandidate],
      existing: [existing[0]],
    });
    assert.equal(escalatedPlan.toUpdate.length, 1);
    assert.equal(escalatedPlan.toUpdate[0].isRead, false);
    assert.equal(escalatedPlan.toUpdate[0].pushDelivered, false);
  });

  await test('6. Multi-business alert portfolio separates currency groups (TZS vs USD) strictly', () => {
    const tzsEv = evaluateSmartBusinessAlerts({
      business: makeBusiness({ id: 'biz_tzs', name: 'Duka TZS', currency: 'TZS' }),
      ownerId: 'uid_owner',
      products: [],
      sales: [
        makeSale({
          id: 's_tzs',
          businessId: 'biz_tzs',
          totalAmount: 1_200_000,
          amountPaid: 200_000,
          balanceDue: 1_000_000,
          paymentMethod: 'credit',
          paymentStatus: 'partial',
          dueDate: '2026-11-28',
        }),
      ],
      purchases: [],
      expenses: [],
      now: refNow,
    });

    const usdEv = evaluateSmartBusinessAlerts({
      business: makeBusiness({ id: 'biz_usd', name: 'Cargo USD', currency: 'USD' }),
      ownerId: 'uid_owner',
      products: [],
      sales: [
        makeSale({
          id: 's_usd',
          businessId: 'biz_usd',
          totalAmount: 500,
          amountPaid: 0,
          balanceDue: 500,
          paymentMethod: 'credit',
          paymentStatus: 'unpaid',
          dueDate: '2026-11-29',
        }),
      ],
      purchases: [],
      expenses: [],
      now: refNow,
    });

    const prefs: Partial<NotificationPreferences> = { paymentReminderDays: 7 };
    assert.ok(prefs);

    const portfolio = aggregateMultiBusinessAlerts([tzsEv, usdEv], refNow);
    assert.equal(portfolio.totalBusinesses, 2);
    assert.equal(portfolio.currencyGroups.length, 2);
    const tzsGroup = portfolio.currencyGroups.find((g) => g.currency === 'TZS')!;
    const usdGroup = portfolio.currencyGroups.find((g) => g.currency === 'USD')!;
    assert.equal(tzsGroup.totalCustomerDebts, 1_000_000);
    assert.equal(usdGroup.totalCustomerDebts, 500);
    assert.equal(portfolio.businessesWithCriticalAlerts, 2);
  });

  await test('7. Simplified categories (attention/reminder/update + separate green success), weekly report updates, and trilingual support', () => {
    const weeklyReport: WeeklyBusinessReport = {
      id: 'weekly_biz_tzs_2026-11-23',
      ownerId: 'uid_owner',
      businessId: 'biz_tzs',
      businessName: 'Duka TZS',
      currency: 'TZS',
      timezone: 'Africa/Dar_es_Salaam',
      weekStartDate: '2026-11-23',
      weekEndDate: '2026-11-29',
      weekStartIso: '2026-11-22T21:00:00.000Z',
      weekEndIso: '2026-11-29T20:59:59.999Z',
      status: 'closed',
      generationSource: 'scheduled_cloud_function',
      totalSales: 950_000,
      salesCount: 18,
      otherIncome: 0,
      cogs: 520_000,
      totalExpenses: 210_000,
      expensesCount: 4,
      expenseByCategory: { rent: 210_000 },
      grossProfit: 430_000,
      netProfit: 220_000,
      profitMarginPct: 23.16,
      productsSold: [],
      outstandingCustomerDebts: 0,
      unpaidCustomerDebtsCount: 0,
      supplierDebts: 0,
      unpaidSupplierDebtsCount: 0,
      paymentsReceived: 420_000,
      paymentsReceivedCount: 6,
      supplierPaymentsMade: 0,
      inventoryMovements: {
        unitsSoldInWeek: 34,
        unitsPurchasedInWeek: 0,
        stockAdjustmentsAdded: 0,
        stockAdjustmentsRemoved: 0,
        movementsCount: 18,
        closingStockUnits: 120,
        stockCostValue: 600_000,
        stockRetailValue: 900_000,
        lowStockCount: 1,
        outOfStockCount: 1,
      },
      businessStats: {
        averageOrderValue: 52_777,
        collectionRatePct: 100,
        topSellingProduct: 'Mafuta 1L',
        topSellingUnits: 12,
        bestDayDate: '2026-11-28',
        bestDaySales: 310_000,
        activeSaleDays: 6,
      },
      txFingerprint: 'fp_test_weekly',
      syncRevision: 1,
      closedAtIso: '2026-11-30T00:05:00.000Z',
    };

    const swEv = evaluateSmartBusinessAlerts({
      business: makeBusiness(),
      ownerId: 'uid_owner',
      products: [makeProduct({ id: 'p_out', name: 'Mafuta 1L', quantity: 0, minStockLevel: 5 })],
      sales: [
        makeSale({
          id: 's_today',
          totalAmount: 180_000,
          amountPaid: 180_000,
          balanceDue: 0,
          paymentStatus: 'paid',
          saleDate: '2026-11-30',
        }),
      ],
      purchases: [],
      expenses: [],
      shipments: [
        {
          id: 'shp_ok',
          ownerId: 'uid_owner',
          businessId: 'biz_tzs',
          createdBy: 'uid_owner',
          trackingCode: 'TRK-100',
          origin: 'Dar',
          destination: 'Mwanza',
          driverName: 'Dereva',
          cargoDescription: 'Bidhaa',
          weightKg: 100,
          deliveryFee: 25_000,
          status: 'delivered',
          scheduledDate: '2026-11-30',
          createdAt: '2026-11-29T10:00:00.000Z',
          updatedAt: '2026-11-30T10:00:00.000Z',
        },
      ],
      latestWeeklyReport: weeklyReport,
      language: 'sw',
      now: refNow,
    });

    assert.ok(swEv.countsBySimpleGroup);
    assert.ok(swEv.countsBySimpleGroup!.attention >= 1);
    assert.ok(swEv.countsBySimpleGroup!.update >= 2);
    assert.ok(swEv.countsBySimpleGroup!.success >= 1);

    const weeklyAlert = swEv.alerts.find((a) => a.id.includes('weekly_report'));
    assert.ok(weeklyAlert);
    assert.equal(classifySimpleAlertGroup(weeklyAlert!), 'update');
    assert.equal(weeklyAlert!.title, 'Ripoti ya wiki imekamilika (2026-11-23 – 2026-11-29)');

    const salesAlert = swEv.alerts.find((a) => a.id.includes('sales_recorded'));
    assert.ok(salesAlert);
    assert.equal(classifySimpleAlertGroup(salesAlert!), 'update');
    assert.ok(salesAlert!.title.startsWith('Mauzo yamerekodiwa leo'));

    const deliveredAlert = swEv.alerts.find((a) => a.severity === 'success');
    assert.ok(deliveredAlert);
    assert.equal(classifySimpleAlertGroup(deliveredAlert!), 'success');
    // Success notifications must NEVER be classified as attention or reminder warnings
    assert.notEqual(classifySimpleAlertGroup(deliveredAlert!), 'attention');
    assert.notEqual(classifySimpleAlertGroup(deliveredAlert!), 'reminder');

    // Every alert has a populated timestamp string
    assert.ok(swEv.alerts.every((a) => typeof a.createdAt === 'string' && a.createdAt.length > 0));

    // Verify EN & FR translations
    const enEv = evaluateSmartBusinessAlerts({
      business: makeBusiness(),
      ownerId: 'uid_owner',
      products: [makeProduct({ id: 'p_out', name: 'Cooking Oil', quantity: 0, minStockLevel: 5 })],
      sales: [],
      purchases: [],
      expenses: [],
      latestWeeklyReport: weeklyReport,
      language: 'en',
      now: refNow,
    });
    assert.equal(
      enEv.alerts.find((a) => a.id.includes('weekly_report'))?.title,
      'Weekly report completed (2026-11-23 – 2026-11-29)',
    );

    const frEv = evaluateSmartBusinessAlerts({
      business: makeBusiness(),
      ownerId: 'uid_owner',
      products: [makeProduct({ id: 'p_out', name: 'Huile', quantity: 0, minStockLevel: 5 })],
      sales: [],
      purchases: [],
      expenses: [],
      latestWeeklyReport: weeklyReport,
      language: 'fr',
      now: refNow,
    });
    assert.equal(
      frEv.alerts.find((a) => a.id.includes('weekly_report'))?.title,
      'Rapport hebdomadaire terminé (2026-11-23 – 2026-11-29)',
    );
  });

  console.log(`\nALL SMART BUSINESS ALERTS TESTS PASSED (${passed}/${passed})`);
}

runSmartAlertsTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
