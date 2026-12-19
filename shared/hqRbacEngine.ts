/**
 * NEXORA HQ — Internal Company RBAC & Department Engine
 *
 * Security Rules:
 * - Zero public default admin accounts.
 * - All permissions must be verified server-side and via Firestore security rules.
 * - Ordinary business customers NEVER receive HQ staff roles or permissions.
 */

export type HqRole =
  | 'ceo_super_admin'
  | 'technology_director'
  | 'finance_manager'
  | 'operations_manager'
  | 'marketing_manager'
  | 'customer_support_agent'
  | 'security_administrator';

export type HqDepartment =
  | 'executive'
  | 'technology'
  | 'customer_success'
  | 'marketing'
  | 'finance'
  | 'operations'
  | 'security';

export type HqPermission =
  | 'hq.overview.read'
  | 'hq.users.read'
  | 'hq.users.manage'
  | 'hq.businesses.read'
  | 'hq.staff.read'
  | 'hq.staff.manage'
  | 'hq.finance.read'
  | 'hq.finance.manage'
  | 'hq.currency.read'
  | 'hq.currency.manage'
  | 'hq.operations.read'
  | 'hq.operations.manage'
  | 'hq.support.read'
  | 'hq.support.manage'
  | 'hq.marketing.read'
  | 'hq.marketing.manage'
  | 'hq.technology.read'
  | 'hq.technology.manage'
  | 'hq.security.read'
  | 'hq.security.manage'
  | 'hq.audit.read';

export interface HqRoleDefinition {
  id: HqRole;
  department: HqDepartment;
  rank: number;
  labelKey: string;
  descKey: string;
  permissions: readonly HqPermission[];
}

export const HQ_ALL_PERMISSIONS: readonly HqPermission[] = [
  'hq.overview.read',
  'hq.users.read',
  'hq.users.manage',
  'hq.businesses.read',
  'hq.staff.read',
  'hq.staff.manage',
  'hq.finance.read',
  'hq.finance.manage',
  'hq.currency.read',
  'hq.currency.manage',
  'hq.operations.read',
  'hq.operations.manage',
  'hq.support.read',
  'hq.support.manage',
  'hq.marketing.read',
  'hq.marketing.manage',
  'hq.technology.read',
  'hq.technology.manage',
  'hq.security.read',
  'hq.security.manage',
  'hq.audit.read',
];

export const HQ_ROLE_DEFINITIONS: Record<HqRole, HqRoleDefinition> = {
  ceo_super_admin: {
    id: 'ceo_super_admin',
    department: 'executive',
    rank: 100,
    labelKey: 'hq.roles.ceo_super_admin',
    descKey: 'hq.roleDescs.ceo_super_admin',
    permissions: HQ_ALL_PERMISSIONS,
  },
  technology_director: {
    id: 'technology_director',
    department: 'technology',
    rank: 80,
    labelKey: 'hq.roles.technology_director',
    descKey: 'hq.roleDescs.technology_director',
    permissions: [
      'hq.overview.read',
      'hq.users.read',
      'hq.businesses.read',
      'hq.technology.read',
      'hq.technology.manage',
      'hq.currency.read',
      'hq.currency.manage',
      'hq.security.read',
      'hq.audit.read',
    ],
  },
  finance_manager: {
    id: 'finance_manager',
    department: 'finance',
    rank: 75,
    labelKey: 'hq.roles.finance_manager',
    descKey: 'hq.roleDescs.finance_manager',
    permissions: [
      'hq.overview.read',
      'hq.businesses.read',
      'hq.finance.read',
      'hq.finance.manage',
      'hq.currency.read',
      'hq.currency.manage',
      'hq.audit.read',
    ],
  },
  operations_manager: {
    id: 'operations_manager',
    department: 'operations',
    rank: 70,
    labelKey: 'hq.roles.operations_manager',
    descKey: 'hq.roleDescs.operations_manager',
    permissions: [
      'hq.overview.read',
      'hq.users.read',
      'hq.businesses.read',
      'hq.operations.read',
      'hq.operations.manage',
      'hq.support.read',
      'hq.currency.read',
    ],
  },
  marketing_manager: {
    id: 'marketing_manager',
    department: 'marketing',
    rank: 65,
    labelKey: 'hq.roles.marketing_manager',
    descKey: 'hq.roleDescs.marketing_manager',
    permissions: [
      'hq.overview.read',
      'hq.businesses.read',
      'hq.marketing.read',
      'hq.marketing.manage',
      'hq.currency.read',
    ],
  },
  customer_support_agent: {
    id: 'customer_support_agent',
    department: 'customer_success',
    rank: 50,
    labelKey: 'hq.roles.customer_support_agent',
    descKey: 'hq.roleDescs.customer_support_agent',
    permissions: [
      'hq.overview.read',
      'hq.users.read',
      'hq.businesses.read',
      'hq.support.read',
      'hq.support.manage',
      'hq.currency.read',
    ],
  },
  security_administrator: {
    id: 'security_administrator',
    department: 'security',
    rank: 85,
    labelKey: 'hq.roles.security_administrator',
    descKey: 'hq.roleDescs.security_administrator',
    permissions: [
      'hq.overview.read',
      'hq.users.read',
      'hq.users.manage',
      'hq.businesses.read',
      'hq.staff.read',
      'hq.staff.manage',
      'hq.security.read',
      'hq.security.manage',
      'hq.technology.read',
      'hq.currency.read',
      'hq.audit.read',
    ],
  },
};

export const HQ_ROLES: readonly HqRole[] = Object.keys(HQ_ROLE_DEFINITIONS) as HqRole[];

export const HQ_DEPARTMENTS: readonly {
  id: HqDepartment;
  labelKey: string;
  descKey: string;
  readPerm: HqPermission;
}[] = [
  { id: 'executive', labelKey: 'hq.departments.executive', descKey: 'hq.deptDescs.executive', readPerm: 'hq.overview.read' },
  { id: 'technology', labelKey: 'hq.departments.technology', descKey: 'hq.deptDescs.technology', readPerm: 'hq.technology.read' },
  { id: 'customer_success', labelKey: 'hq.departments.customer_success', descKey: 'hq.deptDescs.customer_success', readPerm: 'hq.support.read' },
  { id: 'marketing', labelKey: 'hq.departments.marketing', descKey: 'hq.deptDescs.marketing', readPerm: 'hq.marketing.read' },
  { id: 'finance', labelKey: 'hq.departments.finance', descKey: 'hq.deptDescs.finance', readPerm: 'hq.finance.read' },
  { id: 'operations', labelKey: 'hq.departments.operations', descKey: 'hq.deptDescs.operations', readPerm: 'hq.operations.read' },
  { id: 'security', labelKey: 'hq.departments.security', descKey: 'hq.deptDescs.security', readPerm: 'hq.security.read' },
];

export function isHqRole(value: unknown): value is HqRole {
  return typeof value === 'string' && value in HQ_ROLE_DEFINITIONS;
}

export function isHqDepartment(value: unknown): value is HqDepartment {
  return HQ_DEPARTMENTS.some((d) => d.id === value);
}

export function getHqPermissionsForRole(role: HqRole | null | undefined): HqPermission[] {
  if (!role || !isHqRole(role)) return [];
  return [...HQ_ROLE_DEFINITIONS[role].permissions];
}

export function hasHqPermission(
  role: HqRole | null | undefined,
  permission: HqPermission,
  explicitOverrides?: readonly string[] | null,
): boolean {
  if (!role || !isHqRole(role)) return false;
  if (HQ_ROLE_DEFINITIONS[role].permissions.includes(permission)) return true;
  if (Array.isArray(explicitOverrides) && explicitOverrides.includes(permission)) return true;
  return false;
}

export function canAssignHqRole(
  actorRole: HqRole | null | undefined,
  targetRole: HqRole,
): boolean {
  if (!actorRole || !isHqRole(actorRole)) return false;
  if (actorRole === 'ceo_super_admin') return true;
  if (actorRole === 'security_administrator') {
    // Security administrators cannot grant or revoke CEO / Super Admin privileges
    return targetRole !== 'ceo_super_admin';
  }
  return false;
}

export function canRevokeHqRole(
  actorUid: string,
  targetUid: string,
  actorRole: HqRole | null | undefined,
  targetRole: HqRole,
): { allowed: boolean; reason?: string } {
  if (actorUid === targetUid) {
    return { allowed: false, reason: 'Cannot revoke your own HQ access.' };
  }
  if (!canAssignHqRole(actorRole, targetRole)) {
    return { allowed: false, reason: 'Insufficient role privilege to modify this staff role.' };
  }
  return { allowed: true };
}

export type HqAuditAction =
  | 'staff_role_assigned'
  | 'staff_role_updated'
  | 'staff_role_revoked'
  | 'user_status_changed'
  | 'hq_expense_recorded'
  | 'hq_campaign_updated'
  | 'support_ticket_updated'
  | 'fx_config_updated'
  | 'fx_rates_refreshed'
  | 'security_event_acknowledged'
  | 'hq_login_verified';

export interface HqStaffMember {
  uid: string;
  email: string;
  displayName: string;
  role: HqRole;
  department: HqDepartment;
  status: 'active' | 'revoked';
  assignedByUid: string;
  assignedByEmail: string;
  assignedAtIso: string;
  updatedAtIso: string;
}

export interface HqAuditLogRecord {
  id: string;
  action: HqAuditAction;
  actorUid: string;
  actorEmail: string;
  actorRole: HqRole;
  targetId?: string;
  targetLabel?: string;
  summary: string;
  metadata?: Record<string, string | number | boolean | null>;
  createdAtIso: string;
}

export interface HqSupportTicket {
  id: string;
  subject: string;
  customerEmail?: string;
  businessName?: string;
  department: HqDepartment;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  notes?: string;
  assignedToUid?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface HqExpenseRecord {
  id: string;
  title: string;
  category: 'infrastructure' | 'payroll' | 'marketing' | 'operations' | 'legal' | 'software' | 'other';
  amount: number;
  currency: string;
  expenseDate: string;
  vendor?: string;
  notes?: string;
  recordedByUid: string;
  createdAtIso: string;
}

export interface HqCampaignRecord {
  id: string;
  name: string;
  channel: 'organic' | 'referral' | 'social' | 'partnership' | 'event' | 'paid';
  status: 'planned' | 'active' | 'paused' | 'completed';
  budgetAmount: number;
  budgetCurrency: string;
  startDate: string;
  endDate?: string;
  notes?: string;
  createdAtIso: string;
  updatedAtIso: string;
}
