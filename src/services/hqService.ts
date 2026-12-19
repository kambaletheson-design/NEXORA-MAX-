import { auth } from '../lib/firebase';
import type {
  HqAuditLogRecord,
  HqCampaignRecord,
  HqDepartment,
  HqExpenseRecord,
  HqPermission,
  HqRole,
  HqStaffMember,
  HqSupportTicket,
} from '../../shared/hqRbacEngine';

async function hqFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required for NEXORA HQ.');
  const token = await user.getIdToken();
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (HTTP ${res.status})`);
  }
  return data;
}

export interface HqSessionInfo {
  authorized: boolean;
  uid: string;
  email: string;
  displayName: string;
  role: HqRole;
  department: HqDepartment;
  permissions: HqPermission[];
  source: string;
  verifiedAtIso: string;
}

export interface HqOverviewData {
  generatedAtIso: string;
  dataSources: Record<string, boolean>;
  users: {
    total: number;
    active: number;
    suspended: number;
    newToday: number;
    newThisWeek: number;
    newThisMonth: number;
    dailyActive: number;
    weeklyActive: number;
    monthlyActive: number;
  };
  businesses: {
    total: number;
    plansBreakdown: Record<string, number>;
    statusBreakdown: Record<string, number>;
    currencyDistribution: Record<string, number>;
    countryDistribution: Record<string, number>;
  };
  support: {
    totalTickets: number;
    openTickets: number;
    resolvedTickets: number;
  };
  companyFinance: {
    verifiedPlatformRevenue: number | null;
    revenueNote: string;
    expensesByCurrency: Record<string, number>;
    expenseCount: number;
  };
  marketing: {
    totalCampaigns: number;
    activeCampaigns: number;
  };
  staff: {
    activeInternalStaff: number;
  };
  systemHealth: {
    firebaseProjectConfigured: boolean;
    geminiConfigured: boolean;
    fxProviderConfigured: boolean;
    cloudinaryConfigured: boolean;
    whatsappTrackingConfigured: boolean;
  };
  recentAuditLogs: HqAuditLogRecord[];
}

export const verifyHqSession = () => hqFetch<HqSessionInfo>('/api/hq/me');
export const fetchHqOverview = () => hqFetch<HqOverviewData>('/api/hq/overview');
export const fetchHqStaff = () => hqFetch<{ staff: HqStaffMember[] }>('/api/hq/staff');
export const assignHqStaffRole = (payload: {
  uid: string;
  email: string;
  displayName: string;
  role: HqRole;
  department?: HqDepartment;
}) => hqFetch<{ staff: HqStaffMember }>('/api/hq/staff', { method: 'POST', body: JSON.stringify(payload) });

export const revokeHqStaffRole = (uid: string) =>
  hqFetch<{ ok: boolean; uid: string; status: string }>(`/api/hq/staff/${encodeURIComponent(uid)}`, {
    method: 'DELETE',
  });

export interface HqFinanceSummary {
  expenses: HqExpenseRecord[];
  expensesByCurrency: Record<string, number>;
  planCounts: Record<string, number>;
  subscriptionPaymentsConnected: boolean;
  revenueNote: string;
}

export const fetchHqFinanceSummary = () => hqFetch<HqFinanceSummary>('/api/hq/finance/summary');
export const createHqExpense = (payload: {
  title: string;
  category: HqExpenseRecord['category'];
  amount: number;
  currency: string;
  expenseDate?: string;
  vendor?: string;
  notes?: string;
}) => hqFetch<{ expense: HqExpenseRecord }>('/api/hq/finance/expenses', { method: 'POST', body: JSON.stringify(payload) });

export const fetchHqTickets = () => hqFetch<{ tickets: HqSupportTicket[] }>('/api/hq/support/tickets');
export const createHqTicket = (payload: {
  subject: string;
  customerEmail?: string;
  businessName?: string;
  department?: HqDepartment;
  priority?: HqSupportTicket['priority'];
  notes?: string;
}) => hqFetch<{ ticket: HqSupportTicket }>('/api/hq/support/tickets', { method: 'POST', body: JSON.stringify(payload) });
export const updateHqTicketStatus = (id: string, status: HqSupportTicket['status'], notes?: string) =>
  hqFetch<{ ticket: HqSupportTicket }>(`/api/hq/support/tickets/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ status, notes }),
  });

export const fetchHqCampaigns = () => hqFetch<{ campaigns: HqCampaignRecord[] }>('/api/hq/marketing/campaigns');
export const createHqCampaign = (payload: {
  name: string;
  channel: HqCampaignRecord['channel'];
  status: HqCampaignRecord['status'];
  budgetAmount: number;
  budgetCurrency: string;
  startDate?: string;
  notes?: string;
}) => hqFetch<{ campaign: HqCampaignRecord }>('/api/hq/marketing/campaigns', { method: 'POST', body: JSON.stringify(payload) });

export interface HqCurrencyConfig {
  defaultDisplayCurrency: string;
  enabledCurrencies: string[];
  providerConfigured: boolean;
  providerHost: string;
  apiKeyConfigured: boolean;
  updatedAtIso: string;
  updatedByEmail: string;
}

export const fetchHqCurrencyConfig = () => hqFetch<HqCurrencyConfig>('/api/hq/currency-config');
export const updateHqCurrencyConfig = (payload: {
  defaultDisplayCurrency: string;
  enabledCurrencies: string[];
}) => hqFetch<{ config: HqCurrencyConfig }>('/api/hq/currency-config', { method: 'PUT', body: JSON.stringify(payload) });

export const fetchHqAuditLogs = () => hqFetch<{ logs: HqAuditLogRecord[] }>('/api/hq/audit-logs');
