import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildBusinessMemberId,
  BUSINESS_MODULE_PERMISSION_KEYS,
  normalizeMemberPermissions,
  ROLE_PERMISSION_PRESETS,
} from '../src/services/businessMemberService.js';
import { computeMultiBusinessPortfolio } from '../src/services/businessPortfolioService.js';
import type { Business, Expense, Income, Product, Sale } from '../src/types/domain.js';

function makeBusiness(overrides: Partial<Business> = {}): Business {
  return {
    id: 'biz_1',
    name: 'Kilimanjaro Supermarket',
    industry: 'Supermarket',
    country: 'Tanzania',
    currency: 'TZS',
    timezone: 'Africa/Dar_es_Salaam',
    taxRate: 18,
    lowStockThreshold: 10,
    ownerId: 'uid_owner',
    status: 'active',
    registeredAt: '2026-11-30',
    subscriptionPlan: 'professional',
    subscriptionStatus: 'active',
    createdAt: '2026-11-30T08:00:00.000Z',
    updatedAt: '2026-11-30T08:00:00.000Z',
    ...overrides,
  };
}

function makeSale(businessId: string, amount: number, cost = 0, balanceDue = 0): Sale {
  return {
    id: `sale_${businessId}_${amount}`,
    businessId,
    ownerId: 'uid_owner',
    createdBy: 'uid_owner',
    invoiceNumber: 'INV-100',
    customerName: 'Walk-in Customer',
    items: [],
    subtotal: amount,
    discountAmount: 0,
    taxAmount: 0,
    totalAmount: amount,
    totalCost: cost,
    amountPaid: amount - balanceDue,
    balanceDue,
    paymentMethod: 'cash',
    paymentStatus: balanceDue > 0 ? 'partial' : 'paid',
    saleDate: '2026-11-30',
    createdAt: '2026-11-30T08:00:00.000Z',
    updatedAt: '2026-11-30T08:00:00.000Z',
  };
}

async function runMultiBusinessTests() {
  let passed = 0;
  const test = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed += 1;
        console.log(`PASS: ${name}`);
      });

  await test('1. buildBusinessMemberId & permission normalization enforce strict booleans', () => {
    assert.equal(buildBusinessMemberId(' biz_abc ', ' uid_xyz '), 'biz_abc_uid_xyz');
    const normalized = normalizeMemberPermissions({ sales: true, inventory: false });
    for (const key of BUSINESS_MODULE_PERMISSION_KEYS) {
      assert.equal(typeof normalized[key], 'boolean');
    }
    assert.equal(normalized.sales, true);
    assert.equal(normalized.finance, false);
    assert.equal(normalized.settings, false);

    assert.equal(ROLE_PERMISSION_PRESETS.cashier.sales, true);
    assert.equal(ROLE_PERMISSION_PRESETS.cashier.finance, false);
    assert.equal(ROLE_PERMISSION_PRESETS.inventory_clerk.inventory, true);
    assert.equal(ROLE_PERMISSION_PRESETS.inventory_clerk.sales, false);
    assert.equal(ROLE_PERMISSION_PRESETS.accountant.finance, true);
    assert.equal(ROLE_PERMISSION_PRESETS.accountant.settings, false);
  });

  await test('2. computeMultiBusinessPortfolio isolates per-business metrics and groups strictly by currency', () => {
    const bizSup = makeBusiness({ id: 'biz_sup', name: 'Supermarket', currency: 'TZS' });
    const bizGrain = makeBusiness({ id: 'biz_grain', name: 'Grain Depot', currency: 'TZS' });
    const bizExport = makeBusiness({
      id: 'biz_usd',
      name: 'Cross-Border Cargo',
      currency: 'USD',
      status: 'inactive',
    });

    const summary = computeMultiBusinessPortfolio({
      businesses: [bizSup, bizGrain, bizExport],
      rolesByBusinessId: {
        biz_sup: 'owner',
        biz_grain: 'owner',
        biz_usd: 'manager',
      },
      salesByBusinessId: {
        biz_sup: [makeSale('biz_sup', 100_000_000, 70_000_000, 5_000_000)],
        biz_grain: [makeSale('biz_grain', 200_000_000, 150_000_000, 0)],
        biz_usd: [makeSale('biz_usd', 12_500, 8_000, 1_500)],
      },
      expensesByBusinessId: {
        biz_sup: [{ amount: 10_000_000 } as Expense],
        biz_grain: [{ amount: 15_000_000 } as Expense],
        biz_usd: [{ amount: 1_200 } as Expense],
      },
      incomesByBusinessId: {
        biz_sup: [{ amount: 2_000_000 } as Income],
        biz_grain: [],
        biz_usd: [],
      },
      productsByBusinessId: {
        biz_sup: [{ costPrice: 50_000, quantity: 100, status: 'active' } as Product],
        biz_grain: [
          { costPrice: 120_000, quantity: 500, status: 'active' } as Product,
          { costPrice: 999_999, quantity: 99, status: 'archived' } as Product,
        ],
        biz_usd: [{ costPrice: 200, quantity: 10, status: 'active' } as Product],
      },
    });

    assert.equal(summary.totalBusinesses, 3);
    assert.equal(summary.activeBusinesses, 2);
    assert.equal(summary.currencyGroups.length, 2);

    const tzsGroup = summary.currencyGroups.find((g) => g.currency === 'TZS');
    const usdGroup = summary.currencyGroups.find((g) => g.currency === 'USD');
    assert.ok(tzsGroup);
    assert.ok(usdGroup);

    // TZS group sums biz_sup + biz_grain, never mixing USD
    assert.equal(tzsGroup.businessCount, 2);
    assert.equal(tzsGroup.totalRevenue, 300_000_000);
    assert.equal(tzsGroup.totalExpenses, 25_000_000);
    // Profit: sup (100M - 70M + 2M - 10M = 22M) + grain (200M - 150M - 15M = 35M) = 57M
    assert.equal(tzsGroup.totalNetProfit, 57_000_000);
    // Inventory: sup (50k * 100 = 5M) + grain (120k * 500 = 60M, archived ignored) = 65M
    assert.equal(tzsGroup.totalInventoryValue, 65_000_000);
    assert.equal(tzsGroup.totalReceivables, 5_000_000);

    assert.equal(usdGroup.businessCount, 1);
    assert.equal(usdGroup.totalRevenue, 12_500);
    assert.equal(usdGroup.totalNetProfit, 3_300);
    assert.equal(usdGroup.totalReceivables, 1_500);

    const usdRow = summary.rows.find((r) => r.business.id === 'biz_usd');
    assert.equal(usdRow?.role, 'manager');
  });

  await test('3. firestore.rules enforces subcollection sales isolation, member permissions, and invite protections', () => {
    const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
    const rules = fs.readFileSync(rulesPath, 'utf8');

    assert.match(rules, /function isActiveBusinessMember\(businessId\)/);
    assert.match(rules, /function hasMemberPerm\(businessId,\s*perm\)/);
    assert.match(rules, /match \/businesses\/\{businessId\}[\s\S]*?match \/sales\/\{saleId\}/);
    assert.match(rules, /match \/business_members\/\{memberId\}/);
    assert.match(rules, /match \/business_invites\/\{inviteId\}/);
    assert.match(rules, /resource\.data\.memberEmail == request\.auth\.token\.email\.lower\(\)/);
  });

  console.log(`\nALL MULTI-BUSINESS TESTS PASSED (${passed}/${passed})`);
}

runMultiBusinessTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
