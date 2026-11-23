import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  ArrowLeft,
  BadgeCheck,
  Ban,
  Building2,
  Calendar,
  CheckCircle2,
  Eye,
  Globe,
  LayoutDashboard,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Truck,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  fetchAdminDashboardData,
  verifyAdminSessionServer,
  type AdminDashboardPayload,
} from '../services/adminService';
import {
  fetchAllTrackingPlanConfigs,
  saveTrackingPlanConfigAdmin,
} from '../services/nexoraTrackService';
import {
  adminSetSocialBusinessVerified,
  fetchSocialBusinessProfiles,
  fetchSocialReportsAdmin,
  resolveSocialReportAdmin,
} from '../services/nexoraSocialService';
import { DEFAULT_TRACKING_PLANS } from '../../shared/nexoraTrackEngine';
import { AdminUserDetailModal } from '../components/admin/AdminUserDetailModal';
import {
  LANGUAGE_OPTIONS,
  type AdminUserRecord,
  type SocialBusinessProfile,
  type SocialReport,
  type SupportedLanguage,
  type TrackingPlanConfig,
  type UserAccountStatus,
} from '../types/domain';

type AdminTab = 'overview' | 'users' | 'businesses' | 'tracking_plans' | 'social_moderation';
type DateFilterPreset = 'all' | 'today' | 'last7days' | 'thisMonth' | 'custom';
type StatusFilter = 'all' | 'active' | 'suspended';

export function AdminDashboardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    emailVerified,
    isAdmin,
    adminReady,
    businesses: ownBusinesses,
    theme,
    toggleTheme,
    language,
    changeLanguage,
    logout,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [serverVerified, setServerVerified] = useState<boolean | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<AdminDashboardPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [datePreset, setDatePreset] = useState<DateFilterPreset>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedUser, setSelectedUser] = useState<AdminUserRecord | null>(null);
  const [trackingPlans, setTrackingPlans] = useState<TrackingPlanConfig[]>(DEFAULT_TRACKING_PLANS);
  const [savingTier, setSavingTier] = useState<string | null>(null);
  const [planSavedMsg, setPlanSavedMsg] = useState('');
  const [socialProfiles, setSocialProfiles] = useState<SocialBusinessProfile[]>([]);
  const [socialReports, setSocialReports] = useState<SocialReport[]>([]);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setServerError(null);

    try {
      const check = await verifyAdminSessionServer();
      if (!check.authorized) {
        setServerVerified(false);
        setServerError(check.error || t('admin.accessDeniedBody'));
        setData(null);
        return;
      }
      setServerVerified(true);
      const [payload, plansList, socialProfs, socialReps] = await Promise.all([
        fetchAdminDashboardData(),
        fetchAllTrackingPlanConfigs(),
        fetchSocialBusinessProfiles(100, true).catch(() => [] as SocialBusinessProfile[]),
        fetchSocialReportsAdmin().catch(() => [] as SocialReport[]),
      ]);
      setData(payload);
      setTrackingPlans(plansList);
      setSocialProfiles(socialProfs);
      setSocialReports(socialReps);
      if (payload.error) {
        setLoadError(payload.error);
      }
    } catch (err) {
      setData({
        stats: {
          totalUsers: 0,
          newUsersToday: 0,
          newUsersThisMonth: 0,
          activeUsers: 0,
          totalBusinesses: 0,
          suspendedUsers: 0,
        },
        users: [],
        businesses: [],
      });
      setLoadError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (!adminReady) return;
    if (!user || !emailVerified || !isAdmin) {
      setServerVerified(false);
      setLoading(false);
      return;
    }
    void loadDashboard();
  }, [adminReady, user, emailVerified, isAdmin, loadDashboard]);

  const formatTimestamp = useCallback(
    (ms: number | null): string => {
      if (ms === null) return '—';
      try {
        return new Intl.DateTimeFormat(language || 'en-US', {
          year: 'numeric',
          month: 'short',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(ms));
      } catch {
        return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
      }
    },
    [language],
  );

  const ownerNameByUid = useMemo(() => {
    const map = new Map<string, { name: string; email: string }>();
    for (const u of data?.users || []) {
      map.set(u.uid, { name: u.displayName, email: u.email });
    }
    return map;
  }, [data?.users]);

  const filteredUsers = useMemo(() => {
    const allUsers = data?.users || [];
    const q = searchQuery.trim().toLowerCase();

    const now = new Date();
    const todayStartMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const last7StartMs = todayStartMs - 6 * 24 * 60 * 60 * 1000;
    const monthStartMs = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    const customFromMs = customFrom ? new Date(`${customFrom}T00:00:00`).getTime() : null;
    const customToMs = customTo ? new Date(`${customTo}T23:59:59.999`).getTime() : null;

    return allUsers.filter((u) => {
      if (statusFilter !== 'all' && u.accountStatus !== statusFilter) {
        return false;
      }

      if (datePreset !== 'all') {
        if (u.createdAtMs === null) return false;
        if (datePreset === 'today' && u.createdAtMs < todayStartMs) return false;
        if (datePreset === 'last7days' && u.createdAtMs < last7StartMs) return false;
        if (datePreset === 'thisMonth' && u.createdAtMs < monthStartMs) return false;
        if (datePreset === 'custom') {
          if (customFromMs !== null && !Number.isNaN(customFromMs) && u.createdAtMs < customFromMs) {
            return false;
          }
          if (customToMs !== null && !Number.isNaN(customToMs) && u.createdAtMs > customToMs) {
            return false;
          }
        }
      }

      if (q) {
        const matchesName = u.displayName.toLowerCase().includes(q);
        const matchesEmail = u.email.toLowerCase().includes(q);
        const matchesBusiness = u.businesses.some((b) => b.name.toLowerCase().includes(q));
        if (!matchesName && !matchesEmail && !matchesBusiness) {
          return false;
        }
      }

      return true;
    });
  }, [data?.users, searchQuery, statusFilter, datePreset, customFrom, customTo]);

  const filteredBusinesses = useMemo(() => {
    const allBiz = data?.businesses || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allBiz;
    return allBiz.filter((b) => {
      const owner = ownerNameByUid.get(b.ownerId);
      return (
        b.name.toLowerCase().includes(q) ||
        b.industry.toLowerCase().includes(q) ||
        b.country.toLowerCase().includes(q) ||
        (owner?.name || '').toLowerCase().includes(q) ||
        (owner?.email || '').toLowerCase().includes(q)
      );
    });
  }, [data?.businesses, searchQuery, ownerNameByUid]);

  const handleStatusUpdated = (uid: string, nextStatus: UserAccountStatus) => {
    setData((prev) => {
      if (!prev) return prev;
      const nextUsers = prev.users.map((u) =>
        u.uid === uid ? { ...u, accountStatus: nextStatus } : u,
      );
      const activeUsers = nextUsers.filter((u) => u.accountStatus === 'active').length;
      const suspendedUsers = nextUsers.filter((u) => u.accountStatus === 'suspended').length;
      return {
        ...prev,
        users: nextUsers,
        stats: {
          ...prev.stats,
          activeUsers,
          suspendedUsers,
        },
      };
    });
    setSelectedUser((prev) => (prev && prev.uid === uid ? { ...prev, accountStatus: nextStatus } : prev));
  };

  const resetFilters = () => {
    setSearchQuery('');
    setDatePreset('all');
    setCustomFrom('');
    setCustomTo('');
    setStatusFilter('all');
  };

  if (!adminReady || (isAdmin && serverVerified === null && loading)) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 flex items-center justify-center p-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex items-center gap-3 text-sm font-medium">
          <ShieldCheck className="w-5 h-5 text-teal-600 dark:text-teal-400" />
          <span>{t('admin.verifyingSession')}</span>
        </div>
      </div>
    );
  }

  // Strict authorization gate for non-admin or failed server verification
  if (!user || !emailVerified || !isAdmin || serverVerified === false) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-7 space-y-5">
          <div className="w-11 h-11 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-display font-bold">{t('admin.accessDeniedTitle')}</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
              {serverError || t('admin.accessDeniedBody')}
            </p>
            {user?.email && (
              <div className="mt-3 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-600 dark:text-slate-300">
                {user.email}
              </div>
            )}
          </div>

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={() => navigate(ownBusinesses.length > 0 ? '/dashboard' : '/onboarding')}
              className="w-full py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-teal-700 transition-colors"
            >
              {t('admin.returnWorkspace')}
            </button>
            <button
              type="button"
              onClick={() => void logout().then(() => navigate('/admin/login'))}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>{t('admin.switchAccount')}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: t('admin.nav.overview'), icon: LayoutDashboard },
    { id: 'users', label: t('admin.nav.users'), icon: Users },
    { id: 'businesses', label: t('admin.nav.businesses'), icon: Building2 },
    { id: 'tracking_plans', label: t('admin.nav.trackingPlans'), icon: Truck },
    { id: 'social_moderation', label: t('nav.social'), icon: Sparkles },
  ];

  const stats = data?.stats || {
    totalUsers: 0,
    newUsersToday: 0,
    newUsersThisMonth: 0,
    activeUsers: 0,
    totalBusinesses: 0,
    suspendedUsers: 0,
  };

  const statCards = [
    {
      id: 'totalUsers',
      label: t('admin.stats.totalUsers'),
      value: stats.totalUsers,
      icon: Users,
      accent: 'text-slate-900 dark:text-slate-100',
      iconBg: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
    },
    {
      id: 'newToday',
      label: t('admin.stats.newToday'),
      value: stats.newUsersToday,
      icon: UserPlus,
      accent: 'text-teal-700 dark:text-teal-400',
      iconBg: 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400',
    },
    {
      id: 'newMonth',
      label: t('admin.stats.newMonth'),
      value: stats.newUsersThisMonth,
      icon: Calendar,
      accent: 'text-slate-900 dark:text-slate-100',
      iconBg: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
    },
    {
      id: 'activeUsers',
      label: t('admin.stats.activeUsers'),
      value: stats.activeUsers,
      icon: Activity,
      accent: 'text-emerald-700 dark:text-emerald-400',
      iconBg: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400',
    },
    {
      id: 'totalBusinesses',
      label: t('admin.stats.totalBusinesses'),
      value: stats.totalBusinesses,
      icon: Building2,
      accent: 'text-slate-900 dark:text-slate-100',
      iconBg: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
    },
  ];

  const showUsersSection = activeTab === 'overview' || activeTab === 'users';
  const showBusinessesSection = activeTab === 'businesses';
  const showTrackingPlansSection = activeTab === 'tracking_plans';
  const showSocialModerationSection = activeTab === 'social_moderation';

  const handleToggleSocialVerified = async (prof: SocialBusinessProfile) => {
    const next = !prof.verified;
    await adminSetSocialBusinessVerified(prof.businessId, next);
    setSocialProfiles((prev) =>
      prev.map((p) => (p.businessId === prof.businessId ? { ...p, verified: next } : p)),
    );
  };

  const handleResolveSocialReport = async (
    rep: SocialReport,
    action: 'remove' | 'dismiss',
  ) => {
    await resolveSocialReportAdmin({
      reportId: rep.id,
      status: action === 'remove' ? 'resolved' : 'dismissed',
      moderatorNotes: action === 'remove' ? 'Content removed by admin' : 'Dismissed by admin',
      removeTargetPostId: action === 'remove' && rep.targetType === 'post' ? rep.targetId : undefined,
      removeTargetStatusId:
        action === 'remove' && rep.targetType === 'status' ? rep.targetId : undefined,
      removeTargetCommentId:
        action === 'remove' && rep.targetType === 'comment' ? rep.targetId : undefined,
    });
    setSocialReports((prev) =>
      prev.map((r) =>
        r.id === rep.id ? { ...r, status: action === 'remove' ? 'resolved' : 'dismissed' } : r,
      ),
    );
  };

  const handlePlanFieldChange = (
    tier: TrackingPlanConfig['tier'],
    patch: Partial<TrackingPlanConfig>,
  ) => {
    setTrackingPlans((prev) => prev.map((p) => (p.tier === tier ? { ...p, ...patch } : p)));
  };

  const handleSaveTrackingPlan = async (plan: TrackingPlanConfig) => {
    if (!user) return;
    setSavingTier(plan.tier);
    setPlanSavedMsg('');
    try {
      await saveTrackingPlanConfigAdmin(plan, user.uid);
      setPlanSavedMsg(t('admin.trackingPlans.saved'));
    } finally {
      setSavingTier(null);
    }
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar Navigation */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 sticky top-0 h-screen bg-white dark:bg-slate-900 border-e border-slate-200 dark:border-slate-800">
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-slate-900 dark:bg-teal-600 text-white flex items-center justify-center font-display font-bold text-sm">
              N
            </div>
            <div>
              <div className="font-display font-bold text-sm tracking-tight leading-none">
                NEXORA MAX
              </div>
              <div className="text-[11px] font-medium text-teal-700 dark:text-teal-400 mt-0.5">
                {t('admin.title')}
              </div>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1.5 overflow-y-auto" aria-label="Admin Navigation">
          <div className="px-3 pt-1 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {t('admin.portalName')}
          </div>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-teal-600 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}

          <div className="pt-4 mt-4 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => navigate(ownBusinesses.length > 0 ? '/dashboard' : '/onboarding')}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span className="truncate">{t('admin.nav.backToWorkspace')}</span>
            </button>
          </div>
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
          <div className="px-2 py-1 space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-teal-700 dark:text-teal-400">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{t('admin.verifiedBadge')}</span>
            </div>
            <div className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
              {user.email}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void logout().then(() => navigate('/admin/login'))}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-red-600 dark:hover:text-red-400 transition-colors"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>{t('common.signOut')}</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-14 lg:h-16 px-4 sm:px-6 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 sticky top-0 z-30">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="lg:hidden w-7 h-7 rounded-md bg-slate-900 dark:bg-teal-600 text-white flex items-center justify-center font-display font-bold text-xs shrink-0">
              N
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-display font-bold text-slate-900 dark:text-slate-100 truncate">
                {t('admin.title')}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadDashboard()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{t('admin.refresh')}</span>
            </button>

            <div className="relative inline-flex items-center">
              <Globe className="w-3.5 h-3.5 text-slate-500 absolute start-2 pointer-events-none" />
              <select
                aria-label={t('common.language')}
                value={language}
                onChange={(e) => void changeLanguage(e.target.value as SupportedLanguage)}
                className="ps-7 pe-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.nativeName}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              className="w-9 h-9 flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              aria-label={theme === 'dark' ? t('common.lightMode') : t('common.darkMode')}
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => void logout().then(() => navigate('/admin/login'))}
              className="lg:hidden w-9 h-9 flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-red-600"
              aria-label={t('common.signOut')}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Mobile Tab Switcher */}
        <div className="lg:hidden px-4 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-teal-600'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => navigate(ownBusinesses.length > 0 ? '/dashboard' : '/onboarding')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{t('admin.nav.backToWorkspace')}</span>
          </button>
        </div>

        {/* Workspace Container */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto space-y-6">
          {/* Header Banner */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 dark:text-teal-400">
                <ShieldCheck className="w-4 h-4" />
                <span>{t('admin.verifiedBadge')}</span>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                {t('admin.subtitle')}
              </p>
            </div>
            {stats.suspendedUsers > 0 && (
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs font-medium text-rose-700 dark:text-rose-300">
                <Ban className="w-3.5 h-3.5" />
                <span className="font-mono-tabular">
                  {t('admin.stats.suspendedUsers')}: {stats.suspendedUsers}
                </span>
              </div>
            )}
          </div>

          {loadError && (
            <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300 flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{loadError}</span>
            </div>
          )}

          {/* Statistics Cards */}
          <section aria-label="Dashboard Statistics">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              {statCards.map((card) => {
                const Icon = card.icon;
                return (
                  <div
                    key={card.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {card.label}
                      </div>
                      <div
                        className={`text-2xl font-display font-bold font-mono-tabular mt-2 ${card.accent}`}
                      >
                        {loading ? '—' : card.value.toLocaleString()}
                      </div>
                    </div>
                    <div
                      className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${card.iconBg}`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Search & Filters Toolbar */}
          {(showUsersSection || showBusinessesSection) && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className={showUsersSection ? 'md:col-span-5' : 'md:col-span-10'}>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  {t('common.search')}
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t('admin.filters.searchPlaceholder')}
                    className="w-full ps-9 pe-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              </div>

              {showUsersSection && (
                <>
                  <div className="md:col-span-3">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {t('admin.filters.dateRange')}
                    </label>
                    <select
                      value={datePreset}
                      onChange={(e) => setDatePreset(e.target.value as DateFilterPreset)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                    >
                      <option value="all">{t('admin.filters.allDates')}</option>
                      <option value="today">{t('admin.filters.today')}</option>
                      <option value="last7days">{t('admin.filters.last7Days')}</option>
                      <option value="thisMonth">{t('admin.filters.thisMonth')}</option>
                      <option value="custom">{t('admin.filters.customRange')}</option>
                    </select>
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {t('admin.filters.statusLabel')}
                    </label>
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                    >
                      <option value="all">{t('admin.filters.allStatuses')}</option>
                      <option value="active">{t('admin.filters.activeOnly')}</option>
                      <option value="suspended">{t('admin.filters.suspendedOnly')}</option>
                    </select>
                  </div>
                </>
              )}

              <div className="md:col-span-2 flex justify-end">
                <button
                  type="button"
                  onClick={resetFilters}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('admin.filters.clear')}
                </button>
              </div>
            </div>

            {showUsersSection && datePreset === 'custom' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {t('admin.filters.from')}
                  </label>
                  <input
                    type="date"
                    value={customFrom}
                    onChange={(e) => setCustomFrom(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {t('admin.filters.to')}
                  </label>
                  <input
                    type="date"
                    value={customTo}
                    onChange={(e) => setCustomTo(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
                  />
                </div>
              </div>
            )}
          </section>
          )}

          {/* Users Management Table */}
          {showUsersSection && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  <h2 className="text-base font-display font-semibold">
                    {t('admin.nav.users')}
                  </h2>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {t('admin.table.showingCount', {
                    shown: filteredUsers.length,
                    total: stats.totalUsers,
                  })}
                </span>
              </div>

              {loading && !data ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t('common.loading')}
                </div>
              ) : filteredUsers.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t('admin.table.empty')}
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-start border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs font-semibold text-slate-600 dark:text-slate-300">
                          <th className="py-3 px-4 text-start">{t('admin.table.fullName')}</th>
                          <th className="py-3 px-4 text-start">{t('admin.table.email')}</th>
                          <th className="py-3 px-4 text-start">{t('admin.table.businessName')}</th>
                          <th className="py-3 px-4 text-start">{t('admin.table.accountStatus')}</th>
                          <th className="py-3 px-4 text-start">{t('admin.table.registeredAt')}</th>
                          <th className="py-3 px-4 text-start">{t('admin.table.lastLogin')}</th>
                          <th className="py-3 px-4 text-end">{t('admin.table.actions')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                        {filteredUsers.map((u) => (
                          <tr
                            key={u.uid}
                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <td className="py-3.5 px-4">
                              <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                                <span>{u.displayName}</span>
                                {u.isOwnerAccount && (
                                  <ShieldCheck
                                    className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0"
                                    aria-label={t('admin.verifiedBadge')}
                                  />
                                )}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                {t(`roles.${u.role}`, { defaultValue: u.role })}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300 text-xs">
                              {u.email || '—'}
                            </td>
                            <td className="py-3.5 px-4">
                              {u.primaryBusinessName ? (
                                <div className="text-slate-800 dark:text-slate-200 font-medium text-xs">
                                  {u.primaryBusinessName}
                                  {u.businesses.length > 1 && (
                                    <span className="text-slate-400 ms-1.5 font-mono-tabular">
                                      {t('admin.table.moreBusinesses', {
                                        count: u.businesses.length - 1,
                                      })}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs text-slate-400">
                                  {t('admin.table.noBusinesses')}
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-4">
                              {u.accountStatus === 'active' ? (
                                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  {t('admin.status.active')}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900">
                                  <Ban className="w-3.5 h-3.5" />
                                  {t('admin.status.suspended')}
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-xs font-mono-tabular text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {formatTimestamp(u.createdAtMs)}
                            </td>
                            <td className="py-3.5 px-4 text-xs font-mono-tabular text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {u.lastLoginAtMs ? formatTimestamp(u.lastLoginAtMs) : t('admin.table.never')}
                            </td>
                            <td className="py-3.5 px-4 text-end">
                              <button
                                type="button"
                                onClick={() => setSelectedUser(u)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>{t('admin.table.viewDetails')}</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Card List */}
                  <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
                    {filteredUsers.map((u) => (
                      <div key={u.uid} className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                              <span className="truncate">{u.displayName}</span>
                              {u.isOwnerAccount && (
                                <ShieldCheck className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                              )}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {u.email || '—'}
                            </div>
                          </div>
                          {u.accountStatus === 'active' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900 shrink-0">
                              <CheckCircle2 className="w-3 h-3" />
                              {t('admin.status.active')}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900 shrink-0">
                              <Ban className="w-3 h-3" />
                              {t('admin.status.suspended')}
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <div className="text-slate-400">{t('admin.table.businessName')}</div>
                            <div className="font-medium text-slate-700 dark:text-slate-200 truncate">
                              {u.primaryBusinessName || t('admin.table.noBusinesses')}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-400">{t('admin.table.registeredAt')}</div>
                            <div className="font-mono-tabular text-slate-700 dark:text-slate-200">
                              {formatTimestamp(u.createdAtMs)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-1">
                          <span className="text-[11px] font-mono-tabular text-slate-400">
                            {t('admin.table.lastLogin')}:{' '}
                            {u.lastLoginAtMs ? formatTimestamp(u.lastLoginAtMs) : t('admin.table.never')}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedUser(u)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{t('admin.table.viewDetails')}</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          )}

          {/* Registered Businesses Directory */}
          {showBusinessesSection && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-base font-display font-semibold">
                  {t('admin.businessesTable.title')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('admin.businessesTable.subtitle')}
                </p>
              </div>

              {filteredBusinesses.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t('admin.businessesTable.empty')}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-start border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs font-semibold text-slate-600 dark:text-slate-300">
                        <th className="py-3 px-4 text-start">{t('admin.businessesTable.businessName')}</th>
                        <th className="py-3 px-4 text-start">{t('admin.businessesTable.owner')}</th>
                        <th className="py-3 px-4 text-start">{t('admin.businessesTable.industry')}</th>
                        <th className="py-3 px-4 text-start">{t('admin.businessesTable.country')}</th>
                        <th className="py-3 px-4 text-start">{t('admin.businessesTable.currency')}</th>
                        <th className="py-3 px-4 text-start">{t('admin.businessesTable.plan')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                      {filteredBusinesses.map((biz) => {
                        const owner = ownerNameByUid.get(biz.ownerId);
                        return (
                          <tr key={biz.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                              {biz.name}
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                                {owner?.name || biz.ownerId}
                              </div>
                              {owner?.email && (
                                <div className="text-xs text-slate-500 dark:text-slate-400">
                                  {owner.email}
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                              {biz.industry}
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                              {biz.country}
                            </td>
                            <td className="py-3.5 px-4 text-xs font-mono-tabular text-slate-700 dark:text-slate-200">
                              {biz.currency}
                            </td>
                            <td className="py-3.5 px-4">
                              <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 uppercase font-mono-tabular">
                                {biz.subscriptionPlan}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
          {/* NEXORA TRACK Plans Configuration */}
          {showTrackingPlansSection && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-display font-semibold">
                    {t('admin.trackingPlans.title')}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {t('admin.trackingPlans.subtitle')}
                  </p>
                </div>
                {planSavedMsg && (
                  <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    {planSavedMsg}
                  </span>
                )}
              </div>

              <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                {trackingPlans.map((plan) => (
                  <div
                    key={plan.tier}
                    className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-display font-bold text-sm">{plan.name}</span>
                        <span className="ms-2 text-[11px] font-mono text-slate-400">{plan.tier}</span>
                      </div>
                      <button
                        type="button"
                        disabled={savingTier === plan.tier}
                        onClick={() => void handleSaveTrackingPlan(plan)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-teal-700 disabled:opacity-50"
                      >
                        {savingTier === plan.tier ? '...' : t('common.save')}
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div>
                        <label className="block text-slate-500 mb-1">
                          {t('admin.trackingPlans.monthlyUsd')}
                        </label>
                        <input
                          type="number"
                          min="0"
                          value={plan.monthlyUsd}
                          onChange={(e) =>
                            handlePlanFieldChange(plan.tier, {
                              monthlyUsd: Number(e.target.value || 0),
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-500 mb-1">
                          {t('admin.trackingPlans.maxShipments')}
                        </label>
                        <input
                          type="number"
                          min="1"
                          value={plan.maxMonthlyShipments}
                          onChange={(e) =>
                            handlePlanFieldChange(plan.tier, {
                              maxMonthlyShipments: Math.max(1, Number(e.target.value || 1)),
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono-tabular"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs text-slate-500 mb-1">
                        {t('common.notes')}
                      </label>
                      <input
                        type="text"
                        value={plan.description}
                        onChange={(e) =>
                          handlePlanFieldChange(plan.tier, { description: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={plan.liveGpsAllowed}
                          onChange={(e) =>
                            handlePlanFieldChange(plan.tier, { liveGpsAllowed: e.target.checked })
                          }
                          className="rounded border-slate-300 text-teal-600"
                        />
                        <span>Live GPS</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={plan.qrScannerAllowed}
                          onChange={(e) =>
                            handlePlanFieldChange(plan.tier, { qrScannerAllowed: e.target.checked })
                          }
                          className="rounded border-slate-300 text-teal-600"
                        />
                        <span>QR Scanner</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={plan.podAllowed}
                          onChange={(e) =>
                            handlePlanFieldChange(plan.tier, { podAllowed: e.target.checked })
                          }
                          className="rounded border-slate-300 text-teal-600"
                        />
                        <span>POD Capture</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={plan.carrierIntegrationAllowed}
                          onChange={(e) =>
                            handlePlanFieldChange(plan.tier, {
                              carrierIntegrationAllowed: e.target.checked,
                            })
                          }
                          className="rounded border-slate-300 text-teal-600"
                        />
                        <span>Carrier Links</span>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* NEXORA SOCIAL Verification & Moderation */}
          {showSocialModerationSection && (
            <div className="space-y-6">
              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-base font-display font-semibold">
                    {t('social.brand')} — {t('social.verifiedBadge')}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Only administrators can grant or revoke official verification badges.
                  </p>
                </div>

                {socialProfiles.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No social business profiles published yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {socialProfiles.map((prof) => (
                      <div
                        key={prof.businessId}
                        className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                            <span>{prof.businessName}</span>
                            {prof.verified && (
                              <BadgeCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                            )}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {prof.category} · {prof.location}, {prof.country} ·{' '}
                            <span className="font-mono-tabular">
                              {prof.followerCount || 0} followers
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleToggleSocialVerified(prof)}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                            prof.verified
                              ? 'border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                              : 'border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 hover:bg-teal-100'
                          }`}
                        >
                          {prof.verified
                            ? t('social.profileModal.unverifyAdminBtn')
                            : t('social.profileModal.verifyAdminBtn')}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-base font-display font-semibold">
                    {t('social.moderation.adminReportsTitle')}
                  </h2>
                </div>

                {socialReports.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No social reports in queue.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {socialReports.map((rep) => (
                      <div
                        key={rep.id}
                        className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            [{rep.targetType}] {rep.reason} ·{' '}
                            <span className="uppercase text-teal-700 dark:text-teal-400">
                              {rep.status}
                            </span>
                          </div>
                          <div className="text-xs text-slate-600 dark:text-slate-300">
                            {rep.targetPreview}
                          </div>
                          {rep.details && (
                            <div className="text-[11px] text-slate-500">{rep.details}</div>
                          )}
                        </div>

                        {rep.status === 'open' && (
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleResolveSocialReport(rep, 'dismiss')}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                            >
                              {t('social.moderation.dismissBtn')}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleResolveSocialReport(rep, 'remove')}
                              className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                            >
                              {t('social.moderation.resolveRemoveBtn')}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </main>
      </div>

      {selectedUser && (
        <AdminUserDetailModal
          user={selectedUser}
          formatTimestamp={formatTimestamp}
          onClose={() => setSelectedUser(null)}
          onStatusChanged={handleStatusUpdated}
        />
      )}
    </div>
  );
}
