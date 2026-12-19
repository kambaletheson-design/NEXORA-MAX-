import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { HqLayout, type HqNavSection } from '../components/hq/HqLayout';
import { CurrencySelector } from '../components/ui/CurrencySelector';
import {
  assignHqStaffRole,
  createHqCampaign,
  createHqExpense,
  createHqTicket,
  fetchHqAuditLogs,
  fetchHqCampaigns,
  fetchHqCurrencyConfig,
  fetchHqFinanceSummary,
  fetchHqOverview,
  fetchHqStaff,
  fetchHqTickets,
  revokeHqStaffRole,
  updateHqCurrencyConfig,
  updateHqTicketStatus,
  verifyHqSession,
  type HqCurrencyConfig,
  type HqFinanceSummary,
  type HqOverviewData,
  type HqSessionInfo,
} from '../services/hqService';
import {
  fetchFxRateHistory,
  fetchLiveFxRates,
  getSavedDisplayCurrency,
  refreshLiveFxRates,
  saveDisplayCurrency,
  type FxHistoryPoint,
} from '../services/fxService';
import {
  CORE_ISO_CURRENCIES,
  formatExchangeRatePair,
  type FxRateSnapshot,
} from '../../shared/currencyEngine';
import {
  hasHqPermission,
  HQ_ROLES,
  type HqAuditLogRecord,
  type HqCampaignRecord,
  type HqExpenseRecord,
  type HqRole,
  type HqStaffMember,
  type HqSupportTicket,
} from '../../shared/hqRbacEngine';
import { formatCurrency } from '../lib/format';
import type { SupportedCurrency } from '../types/domain';

function StatBlock({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5">
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-1.5 text-2xl font-bold tracking-tight text-[#0F1E3A] dark:text-white tabular-nums font-mono">
        {value}
      </div>
      {sub && <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{sub}</div>}
    </div>
  );
}

export function HqPortalPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, language } = useAuth();

  const [session, setSession] = useState<HqSessionInfo | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);

  const [section, setSection] = useState<HqNavSection>('executive');
  const [displayCurrency, setDisplayCurrency] = useState<SupportedCurrency>(
    () => getSavedDisplayCurrency('TZS') as SupportedCurrency,
  );
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Module Data States
  const [overview, setOverview] = useState<HqOverviewData | null>(null);
  const [staff, setStaff] = useState<HqStaffMember[]>([]);
  const [finance, setFinance] = useState<HqFinanceSummary | null>(null);
  const [tickets, setTickets] = useState<HqSupportTicket[]>([]);
  const [campaigns, setCampaigns] = useState<HqCampaignRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<HqAuditLogRecord[]>([]);
  const [fxSnapshot, setFxSnapshot] = useState<FxRateSnapshot | null>(null);
  const [fxHistory, setFxHistory] = useState<FxHistoryPoint[]>([]);
  const [fxConfig, setFxConfig] = useState<HqCurrencyConfig | null>(null);
  const [loadingData, setLoadingData] = useState(false);

  // Forms
  const [newStaff, setNewStaff] = useState({
    uid: '',
    email: '',
    displayName: '',
    role: 'customer_support_agent' as HqRole,
  });
  const [newExpense, setNewExpense] = useState({
    title: '',
    category: 'infrastructure' as HqExpenseRecord['category'],
    amount: '',
    currency: 'USD' as SupportedCurrency,
    vendor: '',
  });
  const [newTicket, setNewTicket] = useState({
    subject: '',
    customerEmail: '',
    businessName: '',
    priority: 'medium' as HqSupportTicket['priority'],
  });
  const [newCampaign, setNewCampaign] = useState({
    name: '',
    channel: 'organic' as HqCampaignRecord['channel'],
    status: 'active' as HqCampaignRecord['status'],
    budgetAmount: '',
    budgetCurrency: 'USD' as SupportedCurrency,
  });
  const [fxSearch, setFxSearch] = useState('');

  const showToast = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 4500);
  }, []);

  const handleDisplayCurrencyChange = useCallback((cur: SupportedCurrency) => {
    setDisplayCurrency(cur);
    saveDisplayCurrency(cur);
  }, []);

  // Verify HQ access strictly on server
  useEffect(() => {
    let active = true;
    async function check() {
      if (!user) {
        setAuthError(t('hq.accessDeniedBody', 'Authorized NEXORA HQ personnel only.'));
        setChecking(false);
        return;
      }
      try {
        const info = await verifyHqSession();
        if (!active) return;
        setSession(info);
        setAuthError(null);
      } catch (err) {
        if (!active) return;
        setSession(null);
        setAuthError(
          err instanceof Error
            ? err.message
            : t('hq.accessDeniedBody', 'Authorized NEXORA HQ personnel only.'),
        );
      } finally {
        if (active) setChecking(false);
      }
    }
    void check();
    return () => {
      active = false;
    };
  }, [user, t]);

  const loadSectionData = useCallback(
    async (target: HqNavSection, activeSession: HqSessionInfo) => {
      setLoadingData(true);
      try {
        if (target === 'executive' || target === 'technology' || target === 'operations' || target === 'security') {
          const data = await fetchHqOverview();
          setOverview(data);
        } else if (target === 'staff' && hasHqPermission(activeSession.role, 'hq.staff.read')) {
          const res = await fetchHqStaff();
          setStaff(res.staff);
        } else if (target === 'finance' && hasHqPermission(activeSession.role, 'hq.finance.read')) {
          const res = await fetchHqFinanceSummary();
          setFinance(res);
        } else if (target === 'customer_success' && hasHqPermission(activeSession.role, 'hq.support.read')) {
          const res = await fetchHqTickets();
          setTickets(res.tickets);
        } else if (target === 'marketing' && hasHqPermission(activeSession.role, 'hq.marketing.read')) {
          const res = await fetchHqCampaigns();
          setCampaigns(res.campaigns);
        } else if (target === 'audit' && hasHqPermission(activeSession.role, 'hq.audit.read')) {
          const res = await fetchHqAuditLogs();
          setAuditLogs(res.logs);
        } else if (target === 'currency') {
          const [snap, hist, cfg] = await Promise.all([
            fetchLiveFxRates('USD'),
            fetchFxRateHistory(12),
            fetchHqCurrencyConfig().catch(() => null),
          ]);
          setFxSnapshot(snap);
          setFxHistory(hist);
          if (cfg) setFxConfig(cfg);
        }
      } catch (err) {
        showToast('err', err instanceof Error ? err.message : 'Failed to load HQ data.');
      } finally {
        setLoadingData(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    if (session) {
      void loadSectionData(section, session);
    }
  }, [session, section, loadSectionData]);

  const filteredCurrencies = useMemo(() => {
    const q = fxSearch.trim().toLowerCase();
    if (!q) return CORE_ISO_CURRENCIES;
    return CORE_ISO_CURRENCIES.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.countryHint.toLowerCase().includes(q),
    );
  }, [fxSearch]);

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#060D1A] text-slate-300">
        <div className="flex items-center gap-3 text-sm font-medium">
          <div className="w-8 h-8 rounded-lg bg-[#1E4B8E] text-white flex items-center justify-center font-bold">
            NX
          </div>
          <span>{t('hq.verifyingAccess', 'Verifying NEXORA HQ authorization...')}</span>
        </div>
      </div>
    );
  }

  if (!session || authError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#060D1A] p-6">
        <div className="max-w-md w-full bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-2xl p-7 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-[#0F1E3A] dark:text-white">
            {t('hq.accessDeniedTitle', 'NEXORA HQ Access Restricted')}
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {authError || t('hq.accessDeniedBody', 'This internal portal is restricted to authorized NEXORA HQ staff only.')}
          </p>
          <button
            type="button"
            onClick={() => navigate('/hub')}
            className="w-full py-2.5 px-4 rounded-xl bg-[#0F1E3A] dark:bg-[#1E4B8E] text-white text-xs font-semibold hover:opacity-95 transition-opacity"
          >
            {t('hq.backToApp', 'Return to NEXORA MAX')}
          </button>
        </div>
      </div>
    );
  }

  const handleAssignStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await assignHqStaffRole(newStaff);
      setNewStaff({ uid: '', email: '', displayName: '', role: 'customer_support_agent' });
      showToast('ok', t('hq.staffAssigned', 'Staff role assigned and audited.'));
      await loadSectionData('staff', session);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to assign staff role.');
    }
  };

  const handleRevokeStaff = async (uid: string) => {
    try {
      await revokeHqStaffRole(uid);
      showToast('ok', t('hq.staffRevoked', 'Staff access revoked and audited.'));
      await loadSectionData('staff', session);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to revoke staff role.');
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await createHqExpense({
        title: newExpense.title,
        category: newExpense.category,
        amount: Number(newExpense.amount),
        currency: newExpense.currency,
        vendor: newExpense.vendor,
      });
      setNewExpense({ title: '', category: 'infrastructure', amount: '', currency: 'USD', vendor: '' });
      showToast('ok', t('hq.expenseSaved', 'Company expense recorded.'));
      await loadSectionData('finance', session);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to save expense.');
    }
  };

  const handleAddTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await createHqTicket(newTicket);
      setNewTicket({ subject: '', customerEmail: '', businessName: '', priority: 'medium' });
      showToast('ok', t('hq.ticketCreated', 'Support ticket logged.'));
      await loadSectionData('customer_success', session);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to log ticket.');
    }
  };

  const handleAddCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await createHqCampaign({
        name: newCampaign.name,
        channel: newCampaign.channel,
        status: newCampaign.status,
        budgetAmount: Number(newCampaign.budgetAmount || 0),
        budgetCurrency: newCampaign.budgetCurrency,
      });
      setNewCampaign({ name: '', channel: 'organic', status: 'active', budgetAmount: '', budgetCurrency: 'USD' });
      showToast('ok', t('hq.campaignSaved', 'Campaign saved.'));
      await loadSectionData('marketing', session);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to save campaign.');
    }
  };

  const handleRefreshFx = async () => {
    try {
      const fresh = await refreshLiveFxRates('USD');
      setFxSnapshot(fresh);
      const hist = await fetchFxRateHistory(12);
      setFxHistory(hist);
      showToast('ok', t('currency.ratesRefreshed', 'Exchange rates refreshed from live provider.'));
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Live FX refresh failed.');
    }
  };

  const handleUpdateDefaultCurrency = async (cur: SupportedCurrency) => {
    if (!fxConfig) return;
    try {
      await updateHqCurrencyConfig({
        defaultDisplayCurrency: cur,
        enabledCurrencies: fxConfig.enabledCurrencies,
      });
      setFxConfig({ ...fxConfig, defaultDisplayCurrency: cur });
      showToast('ok', `${t('currency.defaultUpdated', 'Platform default currency updated to')} ${cur}`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to update default currency.');
    }
  };

  return (
    <HqLayout
      activeSection={section}
      onSelectSection={setSection}
      staffRole={session.role}
      staffEmail={session.email}
      staffName={session.displayName}
      displayCurrency={displayCurrency}
      onChangeDisplayCurrency={handleDisplayCurrencyChange}
    >
      {toast && (
        <div
          role="status"
          className={`mb-4 px-4 py-3 rounded-xl border text-xs font-medium flex items-center gap-2 ${
            toast.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          {toast.kind === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <XCircle className="w-4 h-4 shrink-0" />}
          <span>{toast.text}</span>
        </div>
      )}

      {loadingData && (
        <div className="mb-4 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          <span>{t('common.loading', 'Loading...')}</span>
        </div>
      )}

      {/* ── EXECUTIVE OVERVIEW ─────────────────────────────────────────────── */}
      {section === 'executive' && overview && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <StatBlock label={t('hq.kpi.totalUsers', 'Total Users')} value={overview.users.total} sub={`${overview.users.active} active · ${overview.users.suspended} suspended`} />
            <StatBlock label={t('hq.kpi.businesses', 'Registered Businesses')} value={overview.businesses.total} sub={`${overview.staff.activeInternalStaff} HQ staff`} />
            <StatBlock label={t('hq.kpi.mau', 'Monthly Active')} value={overview.users.monthlyActive} sub={`DAU ${overview.users.dailyActive} · WAU ${overview.users.weeklyActive}`} />
            <StatBlock label={t('hq.kpi.openTickets', 'Open Support Tickets')} value={overview.support.openTickets} sub={`${overview.support.resolvedTickets} resolved`} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-[#0F1E3A] dark:text-white">
                {t('hq.sections.subscriptions', 'Subscription Distribution')}
              </h2>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {Object.entries(overview.businesses.plansBreakdown).map(([plan, count]) => (
                  <div key={plan} className="py-2.5 flex items-center justify-between">
                    <span className="capitalize text-slate-600 dark:text-slate-300 font-medium">{plan}</span>
                    <span className="font-mono tabular-nums font-bold text-[#0F1E3A] dark:text-white">{count}</span>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                {overview.companyFinance.revenueNote}
              </p>
            </div>

            <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-[#0F1E3A] dark:text-white">
                {t('hq.sections.currencyDistribution', 'Business Accounting Currencies')}
              </h2>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-56 overflow-y-auto">
                {Object.keys(overview.businesses.currencyDistribution).length === 0 ? (
                  <p className="py-4 text-slate-500">{t('common.noData', 'No businesses recorded yet.')}</p>
                ) : (
                  Object.entries(overview.businesses.currencyDistribution)
                    .sort((a, b) => b[1] - a[1])
                    .map(([cur, count]) => (
                      <div key={cur} className="py-2.5 flex items-center justify-between">
                        <span className="font-mono font-semibold text-[#1E4B8E] dark:text-sky-400">{cur}</span>
                        <span className="font-mono tabular-nums font-bold">{count}</span>
                      </div>
                    ))
                )}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#0F1E3A] dark:text-white">
              {t('hq.sections.recentActivity', 'Recent HQ Administrative Activity')}
            </h2>
            {overview.recentAuditLogs.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">{t('hq.noAuditLogs', 'No administrative audit events recorded yet.')}</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {overview.recentAuditLogs.slice(0, 8).map((log) => (
                  <div key={log.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                    <div>
                      <span className="font-semibold text-[#0F1E3A] dark:text-slate-100">{log.summary}</span>
                      <span className="text-slate-400 ms-2">· {log.actorEmail}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 shrink-0">
                      {log.createdAtIso.slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── STAFF & ROLES ──────────────────────────────────────────────────── */}
      {section === 'staff' && (
        <div className="space-y-6">
          {hasHqPermission(session.role, 'hq.staff.manage') && (
            <form onSubmit={handleAssignStaff} className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2 text-sm font-bold text-[#0F1E3A] dark:text-white">
                <UserPlus className="w-4 h-4 text-[#1E4B8E]" />
                <span>{t('hq.assignStaffTitle', 'Assign Internal Staff Role')}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input
                  required
                  value={newStaff.uid}
                  onChange={(e) => setNewStaff((p) => ({ ...p, uid: e.target.value }))}
                  placeholder="Firebase User UID"
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  required
                  type="email"
                  value={newStaff.email}
                  onChange={(e) => setNewStaff((p) => ({ ...p, email: e.target.value }))}
                  placeholder="staff@nexora.co"
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  value={newStaff.displayName}
                  onChange={(e) => setNewStaff((p) => ({ ...p, displayName: e.target.value }))}
                  placeholder={t('hq.fullNamePlaceholder', 'Full Name')}
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <select
                  value={newStaff.role}
                  onChange={(e) => setNewStaff((p) => ({ ...p, role: e.target.value as HqRole }))}
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {HQ_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {t(`hq.roles.${r}`, r.replace(/_/g, ' '))}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#0F1E3A] dark:bg-[#1E4B8E] text-white text-xs font-semibold hover:opacity-95"
              >
                {t('hq.assignRoleBtn', 'Assign Role')}
              </button>
            </form>
          )}

          <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-xs text-start">
              <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="px-4 py-3 text-start font-semibold">{t('hq.table.staff', 'Staff')}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t('hq.table.role', 'Role')}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t('hq.table.department', 'Department')}</th>
                  <th className="px-4 py-3 text-start font-semibold">{t('hq.table.status', 'Status')}</th>
                  <th className="px-4 py-3 text-end font-semibold">{t('common.actions', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {staff.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      {t('hq.noStaffYet', 'No internal staff records assigned yet.')}
                    </td>
                  </tr>
                ) : (
                  staff.map((m) => (
                    <tr key={m.uid}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#0F1E3A] dark:text-white">{m.displayName}</div>
                        <div className="text-[11px] text-slate-500">{m.email}</div>
                      </td>
                      <td className="px-4 py-3 font-medium">{t(`hq.roles.${m.role}`, m.role)}</td>
                      <td className="px-4 py-3">{t(`hq.departments.${m.department}`, m.department)}</td>
                      <td className="px-4 py-3 capitalize font-medium">{m.status}</td>
                      <td className="px-4 py-3 text-end">
                        {m.status === 'active' && hasHqPermission(session.role, 'hq.staff.manage') && (
                          <button
                            type="button"
                            onClick={() => void handleRevokeStaff(m.uid)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{t('hq.revokeBtn', 'Revoke')}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── FINANCE & ADMINISTRATION ───────────────────────────────────────── */}
      {section === 'finance' && finance && (
        <div className="space-y-6">
          <div className="bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 rounded-xl p-4 text-xs text-sky-900 dark:text-sky-200">
            {finance.revenueNote}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {Object.entries(finance.planCounts).map(([plan, count]) => (
              <StatBlock key={plan} label={`${plan.toUpperCase()} Plan`} value={count} sub="Customer businesses" />
            ))}
          </div>

          {hasHqPermission(session.role, 'hq.finance.manage') && (
            <form onSubmit={handleAddExpense} className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2 text-sm font-bold text-[#0F1E3A] dark:text-white">
                <Plus className="w-4 h-4 text-[#1E4B8E]" />
                <span>{t('hq.recordCompanyExpense', 'Record Internal Company Expense')}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <input
                  required
                  value={newExpense.title}
                  onChange={(e) => setNewExpense((p) => ({ ...p, title: e.target.value }))}
                  placeholder="Expense title"
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={newExpense.amount}
                  onChange={(e) => setNewExpense((p) => ({ ...p, amount: e.target.value }))}
                  placeholder="Amount"
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <CurrencySelector
                  value={newExpense.currency}
                  onChange={(cur) => setNewExpense((p) => ({ ...p, currency: cur }))}
                  compact={false}
                />
                <select
                  value={newExpense.category}
                  onChange={(e) => setNewExpense((p) => ({ ...p, category: e.target.value as HqExpenseRecord['category'] }))}
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {['infrastructure', 'payroll', 'marketing', 'operations', 'legal', 'software', 'other'].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <button type="submit" className="px-4 py-2 rounded-lg bg-[#0F1E3A] dark:bg-[#1E4B8E] text-white text-xs font-semibold">
                  {t('common.save', 'Save')}
                </button>
              </div>
            </form>
          )}

          <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="px-4 py-3 text-start">{t('hq.table.date', 'Date')}</th>
                  <th className="px-4 py-3 text-start">{t('hq.table.title', 'Title')}</th>
                  <th className="px-4 py-3 text-start">{t('hq.table.category', 'Category')}</th>
                  <th className="px-4 py-3 text-end">{t('hq.table.amount', 'Amount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {finance.expenses.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                      {t('hq.noExpensesYet', 'No company expenses recorded yet.')}
                    </td>
                  </tr>
                ) : (
                  finance.expenses.map((exp) => (
                    <tr key={exp.id}>
                      <td className="px-4 py-3 font-mono text-slate-500">{exp.expenseDate}</td>
                      <td className="px-4 py-3 font-medium">{exp.title}</td>
                      <td className="px-4 py-3 capitalize">{exp.category}</td>
                      <td className="px-4 py-3 text-end font-mono tabular-nums font-bold">
                        {formatCurrency(exp.amount, exp.currency as SupportedCurrency, { language })}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── CURRENCY & LIVE FX ADMINISTRATION ──────────────────────────────── */}
      {section === 'currency' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-bold text-[#0F1E3A] dark:text-white">
                <Coins className="w-4 h-4 text-[#1E4B8E]" />
                <span>{t('currency.fxStatusTitle', 'Live Exchange Rate Provider')}</span>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {fxSnapshot?.source === 'unavailable'
                  ? fxSnapshot.error || 'Exchange rates currently unavailable.'
                  : `${fxSnapshot?.providerName || '—'} · ${fxSnapshot?.updatedAtIso ? fxSnapshot.updatedAtIso.slice(0, 19).replace('T', ' ') : '—'} UTC · ${fxSnapshot?.stale ? 'STALE' : 'FRESH'}`}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {fxConfig && hasHqPermission(session.role, 'hq.currency.manage') && (
                <div className="w-48">
                  <CurrencySelector
                    compact
                    value={fxConfig.defaultDisplayCurrency as SupportedCurrency}
                    onChange={(cur) => void handleUpdateDefaultCurrency(cur)}
                  />
                </div>
              )}
              <button
                type="button"
                onClick={() => void handleRefreshFx()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F1E3A] dark:bg-[#1E4B8E] text-white text-xs font-semibold hover:opacity-95"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t('currency.refreshRates', 'Refresh Live Rates')}</span>
              </button>
            </div>
          </div>

          {fxSnapshot?.error && (
            <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{fxSnapshot.error}</span>
            </div>
          )}

          <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-[#0F1E3A] dark:text-white">
                {t('currency.supportedCurrenciesTitle', 'Supported ISO 4217 Currencies')} ({CORE_ISO_CURRENCIES.length})
              </h2>
              <input
                type="search"
                value={fxSearch}
                onChange={(e) => setFxSearch(e.target.value)}
                placeholder={t('currency.searchPlaceholder', 'Search code, name, country...')}
                className="sm:w-64 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5 text-start">ISO</th>
                    <th className="px-3 py-2.5 text-start">Currency</th>
                    <th className="px-3 py-2.5 text-start">Region / Country</th>
                    <th className="px-3 py-2.5 text-end">Rate vs USD</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredCurrencies.map((c) => {
                    const rate = fxSnapshot?.rates?.[c.code];
                    return (
                      <tr key={c.code}>
                        <td className="px-3 py-2.5 font-mono font-bold text-[#1E4B8E] dark:text-sky-400">{c.code}</td>
                        <td className="px-3 py-2.5">{c.name} ({c.symbol})</td>
                        <td className="px-3 py-2.5 text-slate-500">{c.countryHint}</td>
                        <td className="px-3 py-2.5 text-end font-mono tabular-nums">
                          {c.code === 'USD'
                            ? '1.0000'
                            : typeof rate === 'number'
                              ? formatExchangeRatePair('USD', c.code, rate)
                              : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {fxHistory.length > 0 && (
            <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
              <h3 className="text-sm font-bold text-[#0F1E3A] dark:text-white">
                {t('currency.historyTitle', 'Recent FX Snapshots')}
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {fxHistory.slice(0, 6).map((h) => (
                  <div key={h.id} className="py-2 flex items-center justify-between">
                    <span className="font-mono text-slate-600 dark:text-slate-300">{h.providerName} · {h.baseCurrency}</span>
                    <span className="font-mono text-slate-500">{h.updatedAtIso.slice(0, 19).replace('T', ' ')}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── TECHNOLOGY & ENGINEERING ───────────────────────────────────────── */}
      {section === 'technology' && overview && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[
            { label: 'Firebase Firestore & Auth', ok: overview.systemHealth.firebaseProjectConfigured },
            { label: 'NEXORA AI Server Key', ok: overview.systemHealth.geminiConfigured },
            { label: 'FX Exchange Rate Service', ok: overview.systemHealth.fxProviderConfigured },
            { label: 'Cloudinary Media Pipeline', ok: overview.systemHealth.cloudinaryConfigured },
            { label: 'WhatsApp Tracking-Link Backend', ok: overview.systemHealth.whatsappTrackingConfigured },
          ].map((svc) => (
            <div key={svc.label} className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#0F1E3A] dark:text-white">{svc.label}</span>
              <span className={`inline-flex items-center gap-1 text-xs font-bold ${svc.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                {svc.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                <span>{svc.ok ? 'Configured' : 'Needs Setup'}</span>
              </span>
            </div>
          ))}
        </div>
      )}

      {/* ── CUSTOMER SUCCESS ───────────────────────────────────────────────── */}
      {section === 'customer_success' && (
        <div className="space-y-6">
          {hasHqPermission(session.role, 'hq.support.manage') && (
            <form onSubmit={handleAddTicket} className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <input
                required
                value={newTicket.subject}
                onChange={(e) => setNewTicket((p) => ({ ...p, subject: e.target.value }))}
                placeholder="Ticket subject"
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                value={newTicket.customerEmail}
                onChange={(e) => setNewTicket((p) => ({ ...p, customerEmail: e.target.value }))}
                placeholder="Customer email"
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                value={newTicket.businessName}
                onChange={(e) => setNewTicket((p) => ({ ...p, businessName: e.target.value }))}
                placeholder="Business name"
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <select
                value={newTicket.priority}
                onChange={(e) => setNewTicket((p) => ({ ...p, priority: e.target.value as HqSupportTicket['priority'] }))}
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {['low', 'medium', 'high', 'urgent'].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#0F1E3A] dark:bg-[#1E4B8E] text-white text-xs font-semibold">
                {t('hq.createTicketBtn', 'Log Ticket')}
              </button>
            </form>
          )}
          <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
            {tickets.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500">{t('hq.noTicketsYet', 'No support tickets logged yet.')}</p>
            ) : (
              tickets.map((tk) => (
                <div key={tk.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-[#0F1E3A] dark:text-white">{tk.subject}</div>
                    <div className="text-slate-500">{tk.businessName || '—'} · {tk.customerEmail || '—'} · Priority: {tk.priority}</div>
                  </div>
                  <select
                    value={tk.status}
                    onChange={(e) =>
                      void updateHqTicketStatus(tk.id, e.target.value as HqSupportTicket['status']).then(() =>
                        loadSectionData('customer_success', session),
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    {['open', 'in_progress', 'resolved', 'closed'].map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ── MARKETING & GROWTH ─────────────────────────────────────────────── */}
      {section === 'marketing' && (
        <div className="space-y-6">
          {hasHqPermission(session.role, 'hq.marketing.manage') && (
            <form onSubmit={handleAddCampaign} className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <input
                required
                value={newCampaign.name}
                onChange={(e) => setNewCampaign((p) => ({ ...p, name: e.target.value }))}
                placeholder="Campaign name"
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <select
                value={newCampaign.channel}
                onChange={(e) => setNewCampaign((p) => ({ ...p, channel: e.target.value as HqCampaignRecord['channel'] }))}
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {['organic', 'referral', 'social', 'partnership', 'event', 'paid'].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <input
                type="number"
                min="0"
                step="0.01"
                value={newCampaign.budgetAmount}
                onChange={(e) => setNewCampaign((p) => ({ ...p, budgetAmount: e.target.value }))}
                placeholder="Budget"
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
              <CurrencySelector
                value={newCampaign.budgetCurrency}
                onChange={(cur) => setNewCampaign((p) => ({ ...p, budgetCurrency: cur }))}
              />
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#0F1E3A] dark:bg-[#1E4B8E] text-white text-xs font-semibold">
                {t('common.save', 'Save')}
              </button>
            </form>
          )}
          <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
            {campaigns.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500">{t('hq.noCampaignsYet', 'No marketing campaigns recorded yet.')}</p>
            ) : (
              campaigns.map((c) => (
                <div key={c.id} className="p-4 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-[#0F1E3A] dark:text-white">{c.name}</div>
                    <div className="text-slate-500 capitalize">{c.channel} · {c.status}</div>
                  </div>
                  <div className="font-mono tabular-nums font-bold">
                    {formatCurrency(c.budgetAmount, c.budgetCurrency as SupportedCurrency, { language })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ── OPERATIONS & LOGISTICS ─────────────────────────────────────────── */}
      {section === 'operations' && overview && (
        <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-sm font-bold text-[#0F1E3A] dark:text-white">
            {t('hq.sections.operationsTitle', 'Operations & NEXORA TRACK Countries')}
          </h2>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {Object.keys(overview.businesses.countryDistribution).length === 0 ? (
              <p className="py-4 text-slate-500">{t('common.noData', 'No active regional data yet.')}</p>
            ) : (
              Object.entries(overview.businesses.countryDistribution)
                .sort((a, b) => b[1] - a[1])
                .map(([country, count]) => (
                  <div key={country} className="py-2.5 flex items-center justify-between">
                    <span className="font-medium">{country}</span>
                    <span className="font-mono tabular-nums font-bold">{count}</span>
                  </div>
                ))
            )}
          </div>
          <button
            type="button"
            onClick={() => navigate('/admin')}
            className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {t('hq.openLegacyAdmin', 'Open Legacy Logistics & Moderation Console')}
          </button>
        </div>
      )}

      {/* ── SECURITY & COMPLIANCE ──────────────────────────────────────────── */}
      {section === 'security' && overview && (
        <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-[#0F1E3A] dark:text-white">
            <ShieldCheck className="w-5 h-5 text-[#1E4B8E]" />
            <span>{t('hq.sections.securityTitle', 'Security & Access Control Posture')}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <StatBlock label="Active Accounts" value={overview.users.active} />
            <StatBlock label="Suspended Accounts" value={overview.users.suspended} />
            <StatBlock label="Active HQ Staff" value={overview.staff.activeInternalStaff} />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            All NEXORA HQ endpoints enforce server-side Firebase ID token verification, verified email status, internal RBAC permissions, and immutable audit logging. Customer passwords are never stored or visible to HQ personnel.
          </p>
        </div>
      )}

      {/* ── AUDIT LOGS ─────────────────────────────────────────────────────── */}
      {section === 'audit' && (
        <div className="bg-white dark:bg-[#0D192E] border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="px-4 py-3 text-start">Time (UTC)</th>
                <th className="px-4 py-3 text-start">Action</th>
                <th className="px-4 py-3 text-start">Actor</th>
                <th className="px-4 py-3 text-start">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    {t('hq.noAuditLogs', 'No audit events recorded yet.')}
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-3 font-mono text-slate-500 whitespace-nowrap">
                      {log.createdAtIso.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">{log.action}</td>
                    <td className="px-4 py-3">{log.actorEmail}</td>
                    <td className="px-4 py-3">{log.summary}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </HqLayout>
  );
}
