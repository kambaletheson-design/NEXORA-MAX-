import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_COMPANY_ASSIGNABLE_ROLES,
  ALL_INDIVIDUAL_ASSIGNABLE_ROLES,
  EXTENDED_ROLE_PERMISSION_PRESETS,
  buildAiCompanyScopeContext,
  buildCompanyBranchReportCsv,
  canAccessCompanyManagement,
  canAssignRole,
  canEditCompanyProfile,
  canManageBranches,
  canManageDepartments,
  canManageMember,
  canSwitchBusinessEntityType,
  computeCompanyDashboardSummary,
  isClientAllowedVerificationStatus,
  isCompanyWorkspace,
  resolveBusinessEntityType,
  resolveCompanyId,
  validateCompanyProfileInput,
} from '../shared/companyEngine.js';
import { ROLE_PERMISSION_PRESETS } from '../src/services/businessMemberService.js';
import { en } from '../src/locales/en.js';
import { sw } from '../src/locales/sw.js';
import { fr } from '../src/locales/fr.js';

function runCompanyManagementTests() {
  let passed = 0;
  const results: Array<{ name: string; ok: boolean }> = [];
  const test = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  };

  console.log('Running NEXORAMAX Business & Company Management tests...\n');

  // 1. Legacy compatibility: missing businessEntityType defaults safely to individual
  test('1. Legacy business missing businessEntityType defaults to individual', () => {
    assert.equal(resolveBusinessEntityType(null), 'individual');
    assert.equal(resolveBusinessEntityType(undefined), 'individual');
    assert.equal(resolveBusinessEntityType({}), 'individual');
    assert.equal(resolveBusinessEntityType({ businessEntityType: undefined }), 'individual');
    assert.equal(resolveBusinessEntityType({ businessEntityType: 'individual' }), 'individual');
    assert.equal(resolveBusinessEntityType({ businessEntityType: 'company' }), 'company');
    assert.equal(isCompanyWorkspace({}), false);
    assert.equal(isCompanyWorkspace({ businessEntityType: 'individual' }), false);
    assert.equal(isCompanyWorkspace({ businessEntityType: 'company' }), true);
    assert.equal(
      canAccessCompanyManagement({
        business: { businessEntityType: undefined },
        role: 'owner',
        isPlatformAdmin: true,
      }),
      false,
      'Individual businesses must not show Company Management even for owner/admin',
    );
  });

  // 2. Company workspace creation & companyId resolution
  test('2. Company workspace resolves stable companyId and unlocks access for permitted roles', () => {
    assert.equal(resolveCompanyId({ id: 'biz_1' }), 'biz_1');
    assert.equal(resolveCompanyId({ id: 'biz_1', companyId: 'cmp_99' }), 'cmp_99');
    assert.equal(
      canAccessCompanyManagement({
        business: { businessEntityType: 'company' },
        role: 'owner',
      }),
      true,
    );
    assert.equal(
      canAccessCompanyManagement({
        business: { businessEntityType: 'company' },
        role: 'branch_manager',
      }),
      true,
    );
    assert.equal(
      canAccessCompanyManagement({
        business: { businessEntityType: 'company' },
        role: 'employee',
        permissions: { settings: false, reports: false },
      }),
      false,
    );
    assert.equal(
      canAccessCompanyManagement({
        business: { businessEntityType: 'company' },
        role: 'cashier',
        permissions: { sales: true, settings: false, reports: false },
      }),
      false,
    );
  });

  // 3. Company profile validation & anti-self-verification guard
  test('3. Company profile validates email/URL/legalName and blocks client self-verification', () => {
    const validRes = validateCompanyProfileInput({
      legalName: 'Kilimanjaro Holdings Ltd',
      tradingName: 'KiliMart',
      companyDescription: 'Regional wholesale & retail group',
      country: 'Tanzania',
      region: 'Dar es Salaam',
      address: 'Samora Ave, Plot 14',
      officialEmail: 'INFO@KILIMART.CO.TZ',
      officialPhone: '+255712345678',
      website: 'https://kilimart.co.tz',
      registrationNumber: 'BRELA-123456',
      taxId: '100-200-300',
      logoUrl: 'https://res.cloudinary.com/demo/image/upload/logo.png',
    });
    assert.equal(validRes.valid, true);
    assert.equal(validRes.errors.length, 0);
    assert.equal(validRes.sanitized.officialEmail, 'info@kilimart.co.tz');

    const badRes = validateCompanyProfileInput({
      legalName: 'X',
      officialEmail: 'not-an-email',
      website: 'javascript:alert(1)',
      logoUrl: 'ftp://bad.example/logo.png',
    });
    assert.equal(badRes.valid, false);
    assert.ok(badRes.errors.includes('legalName_too_short'));
    assert.ok(badRes.errors.includes('officialEmail_invalid'));
    assert.ok(badRes.errors.includes('website_invalid_url'));
    assert.ok(badRes.errors.includes('logoUrl_invalid_url'));

    // Verification statuses: client may ONLY request unverified or pending_review
    assert.equal(isClientAllowedVerificationStatus('unverified'), true);
    assert.equal(isClientAllowedVerificationStatus('pending_review'), true);
    assert.equal(isClientAllowedVerificationStatus('verified'), false);
    assert.equal(isClientAllowedVerificationStatus('rejected'), false);
  });

  // 4 & 5 & 8 & 9. Branch, Department, Tenant Isolation & Consolidated Reports
  const sharedFixtures = {
    branches: [
      {
        id: 'br_hq',
        businessId: 'cmp_a',
        name: 'HQ Dar',
        code: 'DAR-01',
        city: 'Dar es Salaam',
        country: 'Tanzania',
        managerName: 'Asha',
        isPrimary: true,
        status: 'active' as const,
      },
      {
        id: 'br_aru',
        businessId: 'cmp_a',
        name: 'Arusha Branch',
        code: 'ARU-02',
        city: 'Arusha',
        country: 'Tanzania',
        managerName: 'Juma',
        isPrimary: false,
        status: 'active' as const,
      },
      {
        id: 'br_foreign',
        businessId: 'cmp_b',
        name: 'Foreign Co Branch',
        code: 'FOR-99',
        city: 'Nairobi',
        country: 'Kenya',
        isPrimary: true,
        status: 'active' as const,
      },
    ],
    departments: [
      { id: 'dep_sales', businessId: 'cmp_a', name: 'Retail Sales', branchId: 'br_hq', status: 'active' as const },
      { id: 'dep_ops', businessId: 'cmp_a', name: 'Operations', branchId: 'br_aru', status: 'active' as const },
      { id: 'dep_foreign', businessId: 'cmp_b', name: 'Secret Dept', status: 'active' as const },
    ],
    sales: [
      { id: 's1', businessId: 'cmp_a', branchId: 'br_hq', departmentId: 'dep_sales', saleDate: '2026-12-01', totalAmount: 500000, totalCost: 300000, amountPaid: 400000 },
      { id: 's2', businessId: 'cmp_a', branchId: 'br_aru', departmentId: 'dep_ops', saleDate: '2026-12-05', totalAmount: 300000, totalCost: 150000, amountPaid: 300000 },
      { id: 's3', businessId: 'cmp_a', saleDate: '2026-12-06', totalAmount: 100000, totalCost: 40000, amountPaid: 100000 }, // legacy unassigned
      { id: 's_for', businessId: 'cmp_b', branchId: 'br_foreign', saleDate: '2026-12-05', totalAmount: 99999999, totalCost: 0, amountPaid: 99999999 }, // MUST BE ISOLATED
    ],
    expenses: [
      { id: 'e1', businessId: 'cmp_a', branchId: 'br_hq', departmentId: 'dep_sales', expenseDate: '2026-12-02', amount: 50000 },
      { id: 'e2', businessId: 'cmp_a', branchId: 'br_aru', departmentId: 'dep_ops', expenseDate: '2026-12-05', amount: 30000 },
      { id: 'e3', businessId: 'cmp_a', expenseDate: '2026-12-06', amount: 20000 }, // legacy unassigned
      { id: 'e_for', businessId: 'cmp_b', branchId: 'br_foreign', expenseDate: '2026-12-05', amount: 8888888 }, // MUST BE ISOLATED
    ],
    debts: [
      { id: 'd1', businessId: 'cmp_a', branchId: 'br_hq', debtType: 'customer' as const, remainingBalance: 100000, dueDate: '2026-11-01', status: 'open' }, // overdue
      { id: 'd2', businessId: 'cmp_a', branchId: 'br_aru', debtType: 'business' as const, remainingBalance: 40000, dueDate: '2027-01-15', status: 'open' },
      { id: 'd_for', businessId: 'cmp_b', debtType: 'customer' as const, remainingBalance: 5555555, status: 'open' }, // MUST BE ISOLATED
    ],
    products: [
      { id: 'p1', businessId: 'cmp_a', branchId: 'br_hq', costPrice: 1000, sellingPrice: 2000, quantity: 5, minStockLevel: 10, status: 'active' }, // low stock
      { id: 'p2', businessId: 'cmp_a', branchId: 'br_aru', costPrice: 2000, sellingPrice: 3500, quantity: 0, minStockLevel: 5, status: 'active' }, // out of stock
      { id: 'p_for', businessId: 'cmp_b', costPrice: 10000, sellingPrice: 20000, quantity: 100, minStockLevel: 5, status: 'active' }, // MUST BE ISOLATED
    ],
    members: [
      { id: 'm1', businessId: 'cmp_a', memberUid: 'u1', memberName: 'Asha', role: 'branch_manager' as const, branchId: 'br_hq', departmentId: 'dep_sales', status: 'active' as const },
      { id: 'm2', businessId: 'cmp_a', memberUid: 'u2', memberName: 'Juma', role: 'cashier' as const, branchId: 'br_aru', departmentId: 'dep_ops', status: 'active' as const },
      { id: 'm3', businessId: 'cmp_a', memberUid: 'u3', memberName: 'Old Staff', role: 'employee' as const, branchId: 'br_hq', status: 'suspended' as const },
      { id: 'm_for', businessId: 'cmp_b', memberUid: 'u9', memberName: 'Stranger', role: 'company_admin' as const, status: 'active' as const },
    ],
  };

  test('4. Branch aggregation & strict cross-company tenant isolation', () => {
    const summary = computeCompanyDashboardSummary({
      ...sharedFixtures,
      filters: { businessId: 'cmp_a', branchId: 'all', departmentId: 'all', todayIso: '2026-12-10' },
    });

    assert.equal(summary.totalSales, 900000, 'Must exclude cmp_b sales');
    assert.equal(summary.totalExpenses, 100000, 'Must exclude cmp_b expenses');
    assert.equal(summary.totalCogs, 490000);
    assert.equal(summary.grossProfit, 410000);
    assert.equal(summary.netProfit, 310000);
    assert.equal(summary.unassignedSalesTotal, 100000);
    assert.equal(summary.unassignedExpensesTotal, 20000);
    assert.equal(summary.customerReceivables, 100000);
    assert.equal(summary.businessPayables, 40000);
    assert.equal(summary.overdueDebtsCount, 1);
    assert.equal(summary.lowStockCount, 1);
    assert.equal(summary.outOfStockCount, 1);
    assert.equal(summary.activeBranchesCount, 2);
    assert.equal(summary.activeStaffCount, 2);
    assert.equal(summary.suspendedStaffCount, 1);

    // Branch performance table contains only cmp_a branches sorted by sales desc
    assert.equal(summary.branchPerformance.length, 2);
    assert.equal(summary.branchPerformance[0].branchId, 'br_hq');
    assert.equal(summary.branchPerformance[0].salesTotal, 500000);
    assert.equal(summary.branchPerformance[1].branchId, 'br_aru');
    assert.equal(summary.branchPerformance[1].salesTotal, 300000);
  });

  test('5. Department filtering and date range filtering work accurately', () => {
    const byDept = computeCompanyDashboardSummary({
      ...sharedFixtures,
      filters: { businessId: 'cmp_a', departmentId: 'dep_ops', todayIso: '2026-12-10' },
    });
    assert.equal(byDept.totalSales, 300000);
    assert.equal(byDept.totalExpenses, 30000);
    assert.equal(byDept.activeStaffCount, 1);

    const byDate = computeCompanyDashboardSummary({
      ...sharedFixtures,
      filters: { businessId: 'cmp_a', startDate: '2026-12-05', endDate: '2026-12-05', todayIso: '2026-12-10' },
    });
    assert.equal(byDate.totalSales, 300000);
    assert.equal(byDate.totalExpenses, 30000);
  });

  // 6. All 10 company roles + legacy individual roles preserved
  test('6. All company roles and legacy individual roles exist in shared & service presets', () => {
    assert.equal(ALL_COMPANY_ASSIGNABLE_ROLES.length, 9, '9 assignable company roles + owner = 10 company roles');
    for (const r of [...ALL_COMPANY_ASSIGNABLE_ROLES, ...ALL_INDIVIDUAL_ASSIGNABLE_ROLES]) {
      assert.ok(EXTENDED_ROLE_PERMISSION_PRESETS[r], `Missing preset for ${r}`);
      assert.deepEqual(ROLE_PERMISSION_PRESETS[r], EXTENDED_ROLE_PERMISSION_PRESETS[r]);
    }
    assert.equal(ROLE_PERMISSION_PRESETS.manager.sales, true);
    assert.equal(ROLE_PERMISSION_PRESETS.inventory_clerk.inventory, true);
    assert.equal(ROLE_PERMISSION_PRESETS.inventory_clerk.settings, false);
    assert.equal(ROLE_PERMISSION_PRESETS.viewer.reports, true);
    assert.equal(ROLE_PERMISSION_PRESETS.viewer.settings, false);
    assert.equal(ROLE_PERMISSION_PRESETS.viewer.finance, false);
  });

  // 7. RBAC anti-escalation guards
  test('7. RBAC prevents owner assignment, non-owner company_admin assignment, equal-rank edits & self-edits', () => {
    // Nobody assigns 'owner'
    assert.equal(canAssignRole({ actorRole: 'owner', targetRole: 'owner' }), false);
    // Owner can assign company_admin and all lower roles
    assert.equal(canAssignRole({ actorRole: 'owner', targetRole: 'company_admin' }), true);
    assert.equal(canAssignRole({ actorRole: 'owner', targetRole: 'branch_manager' }), true);
    // Company admin CANNOT assign company_admin or owner
    assert.equal(canAssignRole({ actorRole: 'company_admin', targetRole: 'company_admin' }), false);
    assert.equal(canAssignRole({ actorRole: 'company_admin', targetRole: 'general_manager' }), true);
    // Branch manager cannot assign general_manager or branch_manager
    assert.equal(canAssignRole({ actorRole: 'branch_manager', targetRole: 'general_manager' }), false);
    assert.equal(canAssignRole({ actorRole: 'branch_manager', targetRole: 'branch_manager' }), false);
    assert.equal(canAssignRole({ actorRole: 'branch_manager', targetRole: 'cashier' }), true);

    // Self-edit and owner-edit blocked
    assert.equal(
      canManageMember({
        actorUid: 'u_admin',
        actorRole: 'company_admin',
        targetMemberUid: 'u_admin',
        targetMemberRole: 'company_admin',
      }),
      false,
    );
    assert.equal(
      canManageMember({
        actorUid: 'u_admin',
        actorRole: 'company_admin',
        targetMemberUid: 'u_owner',
        targetMemberRole: 'owner',
      }),
      false,
    );
    assert.equal(
      canManageMember({
        actorUid: 'u_owner',
        actorRole: 'owner',
        targetMemberUid: 'u_admin',
        targetMemberRole: 'company_admin',
      }),
      true,
    );

    // Switch entity type is strictly owner or platform admin
    assert.equal(canSwitchBusinessEntityType({ isOwner: false }), false);
    assert.equal(canSwitchBusinessEntityType({ isOwner: true }), true);
    assert.equal(canEditCompanyProfile({ role: 'cashier' }), false);
    assert.equal(canEditCompanyProfile({ role: 'company_admin' }), true);
    assert.equal(canManageBranches({ role: 'cashier' }), false);
    assert.equal(canManageBranches({ role: 'general_manager' }), true);
    assert.equal(canManageDepartments({ role: 'viewer' }), false);
    assert.equal(canManageDepartments({ role: 'company_admin' }), true);
  });

  // 9. Consolidated CSV report includes unassigned row and neutralizes formula injection
  test('9. Consolidated CSV export includes legacy unassigned records and prevents formula injection', () => {
    const summary = computeCompanyDashboardSummary({
      ...sharedFixtures,
      filters: { businessId: 'cmp_a', todayIso: '2026-12-10' },
    });
    const csv = buildCompanyBranchReportCsv(summary, 'TZS', '=SUM(A1:A9) Co');
    assert.ok(csv.includes("'=SUM(A1:A9) Co"), 'Formula prefix must be neutralized');
    assert.ok(csv.includes('Head Office / Unassigned'), 'Unassigned legacy row must be included');
    assert.ok(csv.includes('HQ Dar'));
    assert.ok(csv.includes('Arusha Branch'));
    assert.ok(!csv.includes('Foreign Co Branch'), 'Foreign tenant must never leak into CSV');
  });

  // 10. AI scope context + Firestore rules static assertions + EN/SW/FR key parity
  test('10a. buildAiCompanyScopeContext enforces branch scope and allowed modules', () => {
    const bmScope = buildAiCompanyScopeContext({
      business: { id: 'cmp_a', businessEntityType: 'company' },
      role: 'branch_manager',
      membership: { branchId: 'br_aru', branchName: 'Arusha Branch', departmentId: 'dep_ops' },
      permissions: ROLE_PERMISSION_PRESETS.branch_manager,
      branches: sharedFixtures.branches,
      departments: sharedFixtures.departments,
    });
    assert.equal(bmScope.businessEntityType, 'company');
    assert.equal(bmScope.accessScope, 'branch');
    assert.equal(bmScope.assignedBranchId, 'br_aru');
    assert.equal(bmScope.branchCount, 2, 'Excludes cmp_b branch');
    assert.equal(bmScope.departmentCount, 2, 'Excludes cmp_b department');
    assert.ok(!bmScope.allowedModules.includes('settings'));
    assert.ok(bmScope.allowedModules.includes('sales'));

    const ownerScope = buildAiCompanyScopeContext({
      business: { id: 'cmp_a', businessEntityType: 'company' },
      role: 'owner',
      permissions: { ...ROLE_PERMISSION_PRESETS.company_admin, settings: true },
      branches: sharedFixtures.branches,
      departments: sharedFixtures.departments,
    });
    assert.equal(ownerScope.accessScope, 'company');
  });

  test('10b. firestore.rules enforces company_departments, audit_logs entityType, anti-self-verification, and anti-escalation', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    assert.ok(rules.includes('match /company_departments/{departmentId}'), 'Missing company_departments rule');
    assert.ok(rules.includes("'company_department'"), 'Missing company_department in audit_logs entityType allowlist');
    assert.ok(rules.includes('function isValidAssignableRole('), 'Missing assignable role helper');
    assert.ok(rules.includes('function isValidCompanyFields('), 'Missing company field allowlist helper');
    assert.ok(rules.includes('companyVerificationStatus'), 'Missing verification status rule check');
    assert.ok(rules.includes('businessEntityType'), 'Missing businessEntityType rule check');
    // Ensure rules file remains under 256 KB
    assert.ok(Buffer.byteLength(rules, 'utf8') < 256 * 1024, 'firestore.rules exceeds 256 KB');
  });

  test('10c. EN / SW / FR localization parity for company.* and multiBusiness.roles.*', () => {
    const enCompanyKeys = Object.keys((en as unknown as { company: Record<string, unknown> }).company).sort();
    const swCompanyKeys = Object.keys((sw as unknown as { company: Record<string, unknown> }).company).sort();
    const frCompanyKeys = Object.keys((fr as unknown as { company: Record<string, unknown> }).company).sort();
    assert.deepEqual(swCompanyKeys, enCompanyKeys, 'Swahili company.* keys differ from English');
    assert.deepEqual(frCompanyKeys, enCompanyKeys, 'French company.* keys differ from English');

    const enRoleKeys = Object.keys(en.multiBusiness.roles).sort();
    const swRoleKeys = Object.keys(sw.multiBusiness.roles).sort();
    const frRoleKeys = Object.keys(fr.multiBusiness.roles).sort();
    assert.deepEqual(swRoleKeys, enRoleKeys, 'Swahili multiBusiness.roles differ from English');
    assert.deepEqual(frRoleKeys, enRoleKeys, 'French multiBusiness.roles differ from English');
  });

  console.log(`\n${passed}/${results.length} Company Management tests passed.`);
}

runCompanyManagementTests();
