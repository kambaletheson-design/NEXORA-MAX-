/**
 * NEXORAMAX Business & Company Management Engine
 * Pure, framework-agnostic types, RBAC guards, validation, migration helpers,
 * and consolidated/branch/department financial analytics.
 *
 * Security Invariants:
 * - Missing `businessEntityType` ALWAYS defaults to 'individual' (zero silent conversion).
 * - Client code can NEVER set `companyVerificationStatus` to 'verified' or 'rejected'.
 * - Role assignment strictly enforces hierarchy ranking to prevent privilege escalation.
 * - Financial aggregations operate strictly on supplied real authorized records (zero mock data).
 */

export type BusinessEntityType = 'individual' | 'company';

export type CompanyVerificationStatus =
  | 'unverified'
  | 'pending_review'
  | 'verified'
  | 'rejected';

export type ExtendedBusinessMemberRole =
  | 'owner'
  | 'company_admin'
  | 'general_manager'
  | 'branch_manager'
  | 'accountant'
  | 'sales_manager'
  | 'cashier'
  | 'inventory_manager'
  | 'logistics_manager'
  | 'employee'
  // Legacy individual-business roles preserved for 100% backwards compatibility
  | 'manager'
  | 'inventory_clerk'
  | 'viewer';

export type AccessScope = 'company' | 'branch' | 'department' | 'self';

export interface MemberPermissionSet {
  sales: boolean;
  inventory: boolean;
  finance: boolean;
  customers: boolean;
  reports: boolean;
  logistics: boolean;
  ai: boolean;
  settings: boolean;
}

export const ALL_COMPANY_ASSIGNABLE_ROLES: ReadonlyArray<Exclude<ExtendedBusinessMemberRole, 'owner'>> = [
  'company_admin',
  'general_manager',
  'branch_manager',
  'accountant',
  'sales_manager',
  'cashier',
  'inventory_manager',
  'logistics_manager',
  'employee',
];

export const ALL_INDIVIDUAL_ASSIGNABLE_ROLES: ReadonlyArray<Exclude<ExtendedBusinessMemberRole, 'owner'>> = [
  'manager',
  'cashier',
  'inventory_clerk',
  'accountant',
  'viewer',
];

export const ALL_BUSINESS_MEMBER_ROLES: ReadonlyArray<ExtendedBusinessMemberRole> = [
  'owner',
  'company_admin',
  'general_manager',
  'branch_manager',
  'accountant',
  'sales_manager',
  'cashier',
  'inventory_manager',
  'logistics_manager',
  'employee',
  'manager',
  'inventory_clerk',
  'viewer',
];

export const COMPANY_ROLE_RANK: Record<ExtendedBusinessMemberRole, number> = {
  owner: 100,
  company_admin: 90,
  general_manager: 80,
  manager: 70,
  branch_manager: 65,
  accountant: 60,
  sales_manager: 55,
  inventory_manager: 55,
  logistics_manager: 55,
  inventory_clerk: 40,
  cashier: 35,
  employee: 25,
  viewer: 15,
};

export const COMPANY_ROLE_DEFAULT_SCOPE: Record<ExtendedBusinessMemberRole, AccessScope> = {
  owner: 'company',
  company_admin: 'company',
  general_manager: 'company',
  manager: 'company',
  branch_manager: 'branch',
  accountant: 'company',
  sales_manager: 'branch',
  inventory_manager: 'branch',
  logistics_manager: 'company',
  inventory_clerk: 'branch',
  cashier: 'branch',
  employee: 'department',
  viewer: 'branch',
};

export const EXTENDED_ROLE_PERMISSION_PRESETS: Record<
  Exclude<ExtendedBusinessMemberRole, 'owner'>,
  MemberPermissionSet
> = {
  company_admin: {
    sales: true,
    inventory: true,
    finance: true,
    customers: true,
    reports: true,
    logistics: true,
    ai: true,
    settings: true,
  },
  general_manager: {
    sales: true,
    inventory: true,
    finance: true,
    customers: true,
    reports: true,
    logistics: true,
    ai: true,
    settings: false,
  },
  branch_manager: {
    sales: true,
    inventory: true,
    finance: true,
    customers: true,
    reports: true,
    logistics: true,
    ai: true,
    settings: false,
  },
  accountant: {
    sales: true,
    inventory: true,
    finance: true,
    customers: true,
    reports: true,
    logistics: false,
    ai: true,
    settings: false,
  },
  sales_manager: {
    sales: true,
    inventory: true,
    finance: false,
    customers: true,
    reports: true,
    logistics: false,
    ai: true,
    settings: false,
  },
  cashier: {
    sales: true,
    inventory: true,
    finance: false,
    customers: true,
    reports: false,
    logistics: false,
    ai: false,
    settings: false,
  },
  inventory_manager: {
    sales: false,
    inventory: true,
    finance: false,
    customers: false,
    reports: true,
    logistics: true,
    ai: false,
    settings: false,
  },
  logistics_manager: {
    sales: false,
    inventory: true,
    finance: false,
    customers: true,
    reports: true,
    logistics: true,
    ai: true,
    settings: false,
  },
  employee: {
    sales: true,
    inventory: true,
    finance: false,
    customers: true,
    reports: false,
    logistics: false,
    ai: false,
    settings: false,
  },
  // Legacy roles preserved identically
  manager: {
    sales: true,
    inventory: true,
    finance: true,
    customers: true,
    reports: true,
    logistics: true,
    ai: true,
    settings: false,
  },
  inventory_clerk: {
    sales: false,
    inventory: true,
    finance: false,
    customers: false,
    reports: false,
    logistics: true,
    ai: false,
    settings: false,
  },
  viewer: {
    sales: true,
    inventory: true,
    finance: false,
    customers: true,
    reports: true,
    logistics: false,
    ai: false,
    settings: false,
  },
};

export function resolveBusinessEntityType(
  biz?: { businessEntityType?: BusinessEntityType | string | null } | null,
): BusinessEntityType {
  return biz?.businessEntityType === 'company' ? 'company' : 'individual';
}

export function isCompanyWorkspace(
  biz?: { businessEntityType?: BusinessEntityType | string | null } | null,
): boolean {
  return resolveBusinessEntityType(biz) === 'company';
}

export function resolveCompanyId(
  biz?: { id: string; companyId?: string | null } | null,
): string {
  if (!biz) return '';
  return (biz.companyId || '').trim() || biz.id;
}

export function isClientAllowedVerificationStatus(
  status: string,
): status is 'unverified' | 'pending_review' {
  return status === 'unverified' || status === 'pending_review';
}

/**
 * Prevent privilege escalation:
 * - Only `owner` (or platform admin) can assign `company_admin`.
 * - Nobody can assign `owner` through staff management.
 * - Non-owners can only assign roles strictly lower than their own rank.
 */
export function canAssignRole(params: {
  actorRole: ExtendedBusinessMemberRole | null;
  targetRole: ExtendedBusinessMemberRole;
  isPlatformAdmin?: boolean;
}): boolean {
  if (params.targetRole === 'owner') return false;
  if (params.isPlatformAdmin) return true;
  if (!params.actorRole) return false;
  if (params.actorRole === 'owner') return true;
  if (params.targetRole === 'company_admin') return false;
  return COMPANY_ROLE_RANK[params.actorRole] > COMPANY_ROLE_RANK[params.targetRole];
}

export function canManageMember(params: {
  actorRole: ExtendedBusinessMemberRole | null;
  actorUid: string;
  targetMemberUid: string;
  targetMemberRole: ExtendedBusinessMemberRole;
  isPlatformAdmin?: boolean;
}): boolean {
  if (params.targetMemberRole === 'owner') return false;
  if (params.actorUid === params.targetMemberUid) return false;
  if (params.isPlatformAdmin) return true;
  if (!params.actorRole) return false;
  if (params.actorRole === 'owner') return true;
  return COMPANY_ROLE_RANK[params.actorRole] > COMPANY_ROLE_RANK[params.targetMemberRole];
}

export function canAccessCompanyManagement(params: {
  business?: { businessEntityType?: BusinessEntityType | string | null } | null;
  role: ExtendedBusinessMemberRole | null;
  permissions?: Partial<MemberPermissionSet> | null;
  isPlatformAdmin?: boolean;
}): boolean {
  if (!isCompanyWorkspace(params.business)) return false;
  if (params.isPlatformAdmin) return true;
  if (!params.role) return false;
  if (
    params.role === 'owner' ||
    params.role === 'company_admin' ||
    params.role === 'general_manager' ||
    params.role === 'branch_manager' ||
    params.role === 'accountant' ||
    params.role === 'sales_manager' ||
    params.role === 'inventory_manager' ||
    params.role === 'logistics_manager' ||
    params.role === 'manager'
  ) {
    return true;
  }
  return Boolean(params.permissions?.settings || params.permissions?.reports);
}

export function canEditCompanyProfile(params: {
  role: ExtendedBusinessMemberRole | null;
  permissions?: Partial<MemberPermissionSet> | null;
  isPlatformAdmin?: boolean;
}): boolean {
  if (params.isPlatformAdmin) return true;
  return (
    params.role === 'owner' ||
    params.role === 'company_admin' ||
    Boolean(params.permissions?.settings)
  );
}

export function canManageBranches(params: {
  role: ExtendedBusinessMemberRole | null;
  permissions?: Partial<MemberPermissionSet> | null;
  isPlatformAdmin?: boolean;
}): boolean {
  if (params.isPlatformAdmin) return true;
  return (
    params.role === 'owner' ||
    params.role === 'company_admin' ||
    params.role === 'general_manager' ||
    Boolean(params.permissions?.settings)
  );
}

export function canManageDepartments(params: {
  role: ExtendedBusinessMemberRole | null;
  permissions?: Partial<MemberPermissionSet> | null;
  isPlatformAdmin?: boolean;
}): boolean {
  if (params.isPlatformAdmin) return true;
  return (
    params.role === 'owner' ||
    params.role === 'company_admin' ||
    params.role === 'general_manager' ||
    params.role === 'branch_manager' ||
    Boolean(params.permissions?.settings)
  );
}

export function canSwitchBusinessEntityType(params: {
  isOwner: boolean;
  isPlatformAdmin?: boolean;
}): boolean {
  return params.isOwner || Boolean(params.isPlatformAdmin);
}

export type SensitiveCompanyAction =
  | 'switch_entity_type'
  | 'change_role'
  | 'suspend_member'
  | 'remove_member'
  | 'deactivate_branch'
  | 'delete_branch'
  | 'deactivate_department'
  | 'delete_department';

export function requiresSensitiveConfirmation(action: SensitiveCompanyAction): boolean {
  return [
    'switch_entity_type',
    'change_role',
    'suspend_member',
    'remove_member',
    'deactivate_branch',
    'delete_branch',
    'deactivate_department',
    'delete_department',
  ].includes(action);
}

export interface CompanyProfileInput {
  legalName?: string;
  tradingName?: string;
  companyDescription?: string;
  country?: string;
  region?: string;
  address?: string;
  officialEmail?: string;
  officialPhone?: string;
  website?: string;
  registrationNumber?: string;
  taxId?: string;
  logoUrl?: string;
}

export interface CompanyProfileValidationResult {
  valid: boolean;
  errors: string[];
  sanitized: CompanyProfileInput;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateCompanyProfileInput(
  input: CompanyProfileInput,
): CompanyProfileValidationResult {
  const errors: string[] = [];
  const trim = (v: string | undefined, max: number) => (v || '').trim().slice(0, max);

  const sanitized: CompanyProfileInput = {
    legalName: trim(input.legalName, 160),
    tradingName: trim(input.tradingName, 120),
    companyDescription: trim(input.companyDescription, 1200),
    country: trim(input.country, 80),
    region: trim(input.region, 100),
    address: trim(input.address, 220),
    officialEmail: trim(input.officialEmail, 254).toLowerCase(),
    officialPhone: trim(input.officialPhone, 40),
    website: trim(input.website, 240),
    registrationNumber: trim(input.registrationNumber, 80),
    taxId: trim(input.taxId, 80),
    logoUrl: trim(input.logoUrl, 1500),
  };

  if (sanitized.legalName && sanitized.legalName.length < 2) {
    errors.push('legalName_too_short');
  }
  if (sanitized.officialEmail && !EMAIL_RE.test(sanitized.officialEmail)) {
    errors.push('officialEmail_invalid');
  }
  if (sanitized.website && !/^https?:\/\/.+/i.test(sanitized.website)) {
    errors.push('website_invalid_url');
  }
  if (sanitized.logoUrl && !/^https?:\/\/.+/i.test(sanitized.logoUrl)) {
    errors.push('logoUrl_invalid_url');
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitized,
  };
}

// ---------------------------------------------------------------------------
// Consolidated & Branch/Department Analytics (Strictly Real Records)
// ---------------------------------------------------------------------------

export interface ScopedSaleLike {
  id: string;
  businessId: string;
  branchId?: string;
  departmentId?: string;
  saleDate: string;
  totalAmount: number;
  totalCost?: number;
  amountPaid?: number;
  balanceDue?: number;
  paymentStatus?: string;
}

export interface ScopedExpenseLike {
  id: string;
  businessId: string;
  branchId?: string;
  departmentId?: string;
  expenseDate: string;
  amount: number;
}

export interface ScopedDebtLike {
  id: string;
  businessId: string;
  branchId?: string;
  departmentId?: string;
  debtType: 'customer' | 'business';
  remainingBalance: number;
  debtDate?: string;
  dueDate?: string;
  status: string;
}

export interface ScopedProductLike {
  id: string;
  businessId: string;
  branchId?: string;
  departmentId?: string;
  costPrice: number;
  sellingPrice: number;
  quantity: number;
  minStockLevel: number;
  status?: string;
}

export interface ScopedBranchLike {
  id: string;
  businessId: string;
  name: string;
  code: string;
  city: string;
  region?: string;
  country: string;
  managerName?: string;
  managerUid?: string;
  isPrimary: boolean;
  status: 'active' | 'inactive';
}

export interface ScopedDepartmentLike {
  id: string;
  businessId: string;
  name: string;
  code?: string;
  branchId?: string;
  managerName?: string;
  status: 'active' | 'inactive';
}

export interface ScopedMemberLike {
  id: string;
  businessId: string;
  memberUid: string;
  memberName: string;
  role: ExtendedBusinessMemberRole;
  branchId?: string;
  departmentId?: string;
  status: 'active' | 'suspended';
}

export interface CompanyFilterOptions {
  businessId: string;
  branchId?: string; // 'all' | specific branch id | 'unassigned'
  departmentId?: string; // 'all' | specific department id
  startDate?: string; // YYYY-MM-DD inclusive
  endDate?: string; // YYYY-MM-DD inclusive
  todayIso?: string;
}

export interface CompanyBranchPerformanceRow {
  branchId: string;
  branchName: string;
  branchCode: string;
  city: string;
  managerName: string;
  status: 'active' | 'inactive';
  isPrimary: boolean;
  salesTotal: number;
  salesCount: number;
  expensesTotal: number;
  cogsTotal: number;
  netProfit: number;
  receivablesTotal: number;
  inventoryValue: number;
  productCount: number;
  staffCount: number;
}

export interface CompanyDepartmentSummaryRow {
  departmentId: string;
  departmentName: string;
  branchId: string;
  managerName: string;
  status: 'active' | 'inactive';
  salesTotal: number;
  expensesTotal: number;
  staffCount: number;
}

export interface CompanyDashboardSummary {
  totalSales: number;
  salesCount: number;
  totalAmountPaid: number;
  totalCogs: number;
  totalExpenses: number;
  grossProfit: number;
  netProfit: number;
  customerReceivables: number;
  businessPayables: number;
  overdueDebtsCount: number;
  overdueDebtsTotal: number;
  inventoryCostValue: number;
  inventoryRetailValue: number;
  totalStockUnits: number;
  activeProductsCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  activeBranchesCount: number;
  activeDepartmentsCount: number;
  activeStaffCount: number;
  suspendedStaffCount: number;
  unassignedSalesTotal: number;
  unassignedExpensesTotal: number;
  branchPerformance: CompanyBranchPerformanceRow[];
  departmentSummary: CompanyDepartmentSummaryRow[];
}

function inDateRange(dateStr: string | undefined, startDate?: string, endDate?: string): boolean {
  if (!startDate && !endDate) return true;
  if (!dateStr) return false;
  const d = dateStr.slice(0, 10);
  if (startDate && d < startDate) return false;
  if (endDate && d > endDate) return false;
  return true;
}

function matchesScopeFilter(
  rec: { businessId: string; branchId?: string; departmentId?: string },
  opts: CompanyFilterOptions,
): boolean {
  // Strict tenant isolation guard
  if (rec.businessId !== opts.businessId) return false;
  if (opts.branchId && opts.branchId !== 'all') {
    if (opts.branchId === 'unassigned') {
      if (rec.branchId && rec.branchId.trim().length > 0) return false;
    } else if ((rec.branchId || '') !== opts.branchId) {
      return false;
    }
  }
  if (opts.departmentId && opts.departmentId !== 'all') {
    if ((rec.departmentId || '') !== opts.departmentId) return false;
  }
  return true;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export function computeCompanyDashboardSummary(params: {
  sales: ScopedSaleLike[];
  expenses: ScopedExpenseLike[];
  debts: ScopedDebtLike[];
  products: ScopedProductLike[];
  branches: ScopedBranchLike[];
  departments: ScopedDepartmentLike[];
  members: ScopedMemberLike[];
  filters: CompanyFilterOptions;
}): CompanyDashboardSummary {
  const { filters } = params;
  const bizId = filters.businessId;
  const today = filters.todayIso || new Date().toISOString().slice(0, 10);

  const filteredSales = params.sales.filter(
    (s) =>
      matchesScopeFilter(s, filters) &&
      inDateRange(s.saleDate, filters.startDate, filters.endDate),
  );
  const filteredExpenses = params.expenses.filter(
    (e) =>
      matchesScopeFilter(e, filters) &&
      inDateRange(e.expenseDate, filters.startDate, filters.endDate),
  );
  const filteredDebts = params.debts.filter((d) => matchesScopeFilter(d, filters));
  const filteredProducts = params.products.filter(
    (p) => matchesScopeFilter(p, filters) && (p.status || 'active') !== 'archived',
  );

  const bizBranches = params.branches.filter((b) => b.businessId === bizId);
  const bizDepartments = params.departments.filter((d) => d.businessId === bizId);
  const bizMembers = params.members.filter((m) => m.businessId === bizId);

  let totalSales = 0;
  let totalAmountPaid = 0;
  let totalCogs = 0;
  for (const s of filteredSales) {
    totalSales += Number(s.totalAmount) || 0;
    totalAmountPaid += Number(s.amountPaid) || 0;
    totalCogs += Number(s.totalCost) || 0;
  }

  let totalExpenses = 0;
  for (const e of filteredExpenses) {
    totalExpenses += Number(e.amount) || 0;
  }

  let customerReceivables = 0;
  let businessPayables = 0;
  let overdueDebtsCount = 0;
  let overdueDebtsTotal = 0;
  for (const d of filteredDebts) {
    const rem = Math.max(0, Number(d.remainingBalance) || 0);
    if (d.status === 'paid' || rem <= 0) continue;
    if (d.debtType === 'customer') customerReceivables += rem;
    else businessPayables += rem;

    if (d.status === 'overdue' || (d.dueDate && d.dueDate.slice(0, 10) < today)) {
      overdueDebtsCount += 1;
      overdueDebtsTotal += rem;
    }
  }

  let inventoryCostValue = 0;
  let inventoryRetailValue = 0;
  let totalStockUnits = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  for (const p of filteredProducts) {
    const qty = Math.max(0, Number(p.quantity) || 0);
    const cost = Math.max(0, Number(p.costPrice) || 0);
    const price = Math.max(0, Number(p.sellingPrice) || 0);
    const min = Math.max(0, Number(p.minStockLevel) || 0);
    totalStockUnits += qty;
    inventoryCostValue += qty * cost;
    inventoryRetailValue += qty * price;
    if (qty === 0) outOfStockCount += 1;
    else if (qty <= min) lowStockCount += 1;
  }

  // Per-branch comparison using full date-filtered company records (isolated to bizId)
  const dateSalesAll = params.sales.filter(
    (s) => s.businessId === bizId && inDateRange(s.saleDate, filters.startDate, filters.endDate),
  );
  const dateExpensesAll = params.expenses.filter(
    (e) => e.businessId === bizId && inDateRange(e.expenseDate, filters.startDate, filters.endDate),
  );
  const bizDebtsAll = params.debts.filter((d) => d.businessId === bizId);
  const bizProductsAll = params.products.filter(
    (p) => p.businessId === bizId && (p.status || 'active') !== 'archived',
  );

  const branchPerformance: CompanyBranchPerformanceRow[] = bizBranches.map((branch) => {
    const bSales = dateSalesAll.filter((s) => s.branchId === branch.id);
    const bExpenses = dateExpensesAll.filter((e) => e.branchId === branch.id);
    const bDebts = bizDebtsAll.filter(
      (d) => d.branchId === branch.id && d.debtType === 'customer' && d.status !== 'paid',
    );
    const bProducts = bizProductsAll.filter((p) => p.branchId === branch.id);
    const bStaff = bizMembers.filter(
      (m) => m.status === 'active' && m.branchId === branch.id,
    );

    const salesTotal = round2(bSales.reduce((acc, s) => acc + (Number(s.totalAmount) || 0), 0));
    const cogsTotal = round2(bSales.reduce((acc, s) => acc + (Number(s.totalCost) || 0), 0));
    const expensesTotal = round2(bExpenses.reduce((acc, e) => acc + (Number(e.amount) || 0), 0));
    const receivablesTotal = round2(
      bDebts.reduce((acc, d) => acc + Math.max(0, Number(d.remainingBalance) || 0), 0),
    );
    const inventoryValue = round2(
      bProducts.reduce(
        (acc, p) => acc + Math.max(0, Number(p.quantity) || 0) * Math.max(0, Number(p.costPrice) || 0),
        0,
      ),
    );

    return {
      branchId: branch.id,
      branchName: branch.name,
      branchCode: branch.code,
      city: branch.city,
      managerName: branch.managerName || '',
      status: branch.status,
      isPrimary: branch.isPrimary,
      salesTotal,
      salesCount: bSales.length,
      expensesTotal,
      cogsTotal,
      netProfit: round2(salesTotal - cogsTotal - expensesTotal),
      receivablesTotal,
      inventoryValue,
      productCount: bProducts.length,
      staffCount: bStaff.length,
    };
  });
  branchPerformance.sort((a, b) => b.salesTotal - a.salesTotal || a.branchName.localeCompare(b.branchName));

  const departmentSummary: CompanyDepartmentSummaryRow[] = bizDepartments.map((dept) => {
    const dSales = dateSalesAll.filter((s) => s.departmentId === dept.id);
    const dExpenses = dateExpensesAll.filter((e) => e.departmentId === dept.id);
    const dStaff = bizMembers.filter((m) => m.status === 'active' && m.departmentId === dept.id);
    return {
      departmentId: dept.id,
      departmentName: dept.name,
      branchId: dept.branchId || '',
      managerName: dept.managerName || '',
      status: dept.status,
      salesTotal: round2(dSales.reduce((acc, s) => acc + (Number(s.totalAmount) || 0), 0)),
      expensesTotal: round2(dExpenses.reduce((acc, e) => acc + (Number(e.amount) || 0), 0)),
      staffCount: dStaff.length,
    };
  });

  const unassignedSalesTotal = round2(
    dateSalesAll
      .filter((s) => !s.branchId)
      .reduce((acc, s) => acc + (Number(s.totalAmount) || 0), 0),
  );
  const unassignedExpensesTotal = round2(
    dateExpensesAll
      .filter((e) => !e.branchId)
      .reduce((acc, e) => acc + (Number(e.amount) || 0), 0),
  );

  const scopedMembers = bizMembers.filter((m) => {
    if (filters.branchId && filters.branchId !== 'all' && filters.branchId !== 'unassigned') {
      if (m.branchId !== filters.branchId) return false;
    }
    if (filters.departmentId && filters.departmentId !== 'all') {
      if (m.departmentId !== filters.departmentId) return false;
    }
    return true;
  });

  const grossProfit = round2(totalSales - totalCogs);
  const netProfit = round2(grossProfit - totalExpenses);

  return {
    totalSales: round2(totalSales),
    salesCount: filteredSales.length,
    totalAmountPaid: round2(totalAmountPaid),
    totalCogs: round2(totalCogs),
    totalExpenses: round2(totalExpenses),
    grossProfit,
    netProfit,
    customerReceivables: round2(customerReceivables),
    businessPayables: round2(businessPayables),
    overdueDebtsCount,
    overdueDebtsTotal: round2(overdueDebtsTotal),
    inventoryCostValue: round2(inventoryCostValue),
    inventoryRetailValue: round2(inventoryRetailValue),
    totalStockUnits: round2(totalStockUnits),
    activeProductsCount: filteredProducts.length,
    lowStockCount,
    outOfStockCount,
    activeBranchesCount: bizBranches.filter((b) => b.status === 'active').length,
    activeDepartmentsCount: bizDepartments.filter((d) => d.status === 'active').length,
    activeStaffCount: scopedMembers.filter((m) => m.status === 'active').length,
    suspendedStaffCount: scopedMembers.filter((m) => m.status === 'suspended').length,
    unassignedSalesTotal,
    unassignedExpensesTotal,
    branchPerformance,
    departmentSummary,
  };
}

function escapeCsvCell(value: string | number): string {
  const s = String(value ?? '');
  // Neutralize spreadsheet formula injection
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCompanyBranchReportCsv(
  summary: CompanyDashboardSummary,
  currency: string,
  companyName: string,
): string {
  const header = [
    'Company',
    'Branch',
    'Code',
    'City',
    'Manager',
    'Status',
    `Sales (${currency})`,
    'Sales Count',
    `COGS (${currency})`,
    `Expenses (${currency})`,
    `Net Profit (${currency})`,
    `Receivables (${currency})`,
    `Inventory Value (${currency})`,
    'Staff Count',
  ];

  const rows = summary.branchPerformance.map((r) => [
    companyName,
    r.branchName,
    r.branchCode,
    r.city,
    r.managerName || '-',
    r.status,
    r.salesTotal,
    r.salesCount,
    r.cogsTotal,
    r.expensesTotal,
    r.netProfit,
    r.receivablesTotal,
    r.inventoryValue,
    r.staffCount,
  ]);

  if (summary.unassignedSalesTotal > 0 || summary.unassignedExpensesTotal > 0) {
    rows.push([
      companyName,
      'Head Office / Unassigned',
      'HQ',
      '-',
      '-',
      'active',
      summary.unassignedSalesTotal,
      0,
      0,
      summary.unassignedExpensesTotal,
      round2(summary.unassignedSalesTotal - summary.unassignedExpensesTotal),
      0,
      0,
      0,
    ]);
  }

  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}

export interface AiCompanyScopeContext {
  businessEntityType: BusinessEntityType;
  companyId: string;
  userRole: ExtendedBusinessMemberRole;
  accessScope: AccessScope;
  assignedBranchId: string | null;
  assignedBranchName: string | null;
  assignedDepartmentId: string | null;
  branchCount: number;
  departmentCount: number;
  allowedModules: string[];
}

export function buildAiCompanyScopeContext(params: {
  business: {
    id: string;
    companyId?: string;
    businessEntityType?: BusinessEntityType;
  };
  role: ExtendedBusinessMemberRole | null;
  membership?: {
    branchId?: string;
    branchName?: string;
    departmentId?: string;
  } | null;
  permissions: MemberPermissionSet;
  branches: ScopedBranchLike[];
  departments: ScopedDepartmentLike[];
}): AiCompanyScopeContext {
  const effectiveRole: ExtendedBusinessMemberRole = params.role || 'viewer';
  const entityType = resolveBusinessEntityType(params.business);
  const accessScope: AccessScope =
    effectiveRole === 'owner' || effectiveRole === 'company_admin' || effectiveRole === 'general_manager'
      ? 'company'
      : params.membership?.branchId
        ? 'branch'
        : COMPANY_ROLE_DEFAULT_SCOPE[effectiveRole];

  const allowedModules = (Object.entries(params.permissions) as Array<[string, boolean]>)
    .filter(([, enabled]) => enabled)
    .map(([key]) => key);

  return {
    businessEntityType: entityType,
    companyId: resolveCompanyId(params.business),
    userRole: effectiveRole,
    accessScope,
    assignedBranchId: params.membership?.branchId || null,
    assignedBranchName: params.membership?.branchName || null,
    assignedDepartmentId: params.membership?.departmentId || null,
    branchCount: params.branches.filter((b) => b.businessId === params.business.id && b.status === 'active').length,
    departmentCount: params.departments.filter((d) => d.businessId === params.business.id && d.status === 'active').length,
    allowedModules,
  };
}
