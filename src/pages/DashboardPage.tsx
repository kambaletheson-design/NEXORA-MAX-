import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  BadgeDollarSign,
  BarChart3,
  Boxes,
  Building2,
  FileText,
  Home,
  Layers,
  Lock,
  MapPin,
  MessageCircle,
  Package,
  Plus,
  Radar,
  Receipt,
  ShoppingCart,
  Store,
  TrendingUp,
  Truck,
  Wallet,
} from 'lucide-react';
import aiRobotImg from '../assets/images/nexora_ai_robot_1797426615247.jpg';
import { useAuth } from '../contexts/AuthContext';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { computeBusinessAnalytics } from '../lib/analytics';
import { computeSalesAggregation } from '../../shared/salesAggregation';
import {
  checkWeeklyReportingRollover,
  resolveWeeklyCycleTimezone,
} from '../../shared/weeklyCycleEngine';
import {
  canAccessCompanyManagement,
  isCompanyWorkspace,
} from '../../shared/companyEngine';
import { BusinessInfoCenter } from '../components/dashboard/BusinessInfoCenter';
import { GrowthEngineCard } from '../components/dashboard/GrowthEngineCard';
import { WeeklyTopProductsCard } from '../components/dashboard/WeeklyTopProductsCard';
import { QuickActionsFab } from '../components/dashboard/QuickActionsFab';
import { ProfileWelcomeCard } from '../components/profile/ProfileWelcomeCard';
import { resolveProfileWelcomeDisplay } from '../lib/profileCustomization';
import { BusinessAvatar } from '../components/business/BusinessAvatar';
import { BusinessSwitcherModal } from '../components/business/BusinessSwitcherModal';
import { CreateBusinessModal } from '../components/business/CreateBusinessModal';
import { MultiBusinessOverviewModal } from '../components/business/MultiBusinessOverviewModal';
import { AiSmartScannerModal } from '../components/inventory/AiSmartScannerModal';
import { InvoiceModal } from '../components/ui/InvoiceModal';
import { DashboardSkeleton } from '../components/ui/LoadingSkeleton';
import { DataFreshnessBar } from '../components/offline/DataFreshnessBar';
import { MoneyText } from '../components/ui/MoneyText';
import {
  ModuleHeader,
  ModuleStatCard,
  StatusBadge,
} from '../components/ui/ModuleChrome';
import type { DateRangePreset, Sale } from '../types/domain';

const RevenueTrendChart = lazy(() =>
  import('../components/ui/RevenueTrendChart').then((m) => ({ default: m.RevenueTrendChart })),
);
const DailyAiSummaryCard = lazy(() =>
  import('../components/dashboard/DailyAiSummaryCard').then((m) => ({
    default: m.DailyAiSummaryCard,
  })),
);
const NexoraAiAssistantWidget = lazy(() =>
  import('../components/dashboard/NexoraAiAssistantWidget').then((m) => ({
    default: m.NexoraAiAssistantWidget,
  })),
);
const NexoraGuardOverviewCard = lazy(() =>
  import('../components/dashboard/NexoraGuardOverviewCard').then((m) => ({
    default: m.NexoraGuardOverviewCard,
  })),
);

export function DashboardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    user,
    isAdmin,
    profile,
    businesses,
    activeBusiness,
    isActiveBusinessOwner,
    activeBusinessRole,
    activeBusinessPermissions,
    canAccessModule,
    regionalFormat,
    fmtMoney,
    fmtNum,
    fmtDate,
    todayBizDate,
    sales,
    verifiedWorkspace,
    offlinePendingSummary,
    workspaceDataLoading,
    messagingUnreadCount,
  } = useAuth();

  const viewMode: 'home' | 'analytics' =
    searchParams.get('view') === 'analytics' ? 'analytics' : 'home';

  const [range, setRange] = useState<DateRangePreset>('30d');
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [createBizOpen, setCreateBizOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  useEffect(() => {
    if (!activeBusiness?.id) return;
    try {
      if (viewMode === 'analytics') {
        window.localStorage.setItem(`nexora_analytics_explored_${activeBusiness.id}`, '1');
      }

      const epochKey = `nexora_weekly_filter_epoch_${activeBusiness.id}`;
      const prevEpoch = window.localStorage.getItem(epochKey);
      const tz = resolveWeeklyCycleTimezone(activeBusiness.timezone);
      const rollover = checkWeeklyReportingRollover(prevEpoch, tz);
      if (!prevEpoch || rollover.rolledOver) {
        window.localStorage.setItem(epochKey, rollover.currentWeekStartDate);
      }
      if (rollover.rolledOver) {
        setRange('week');
      }
    } catch {
      // Ignore storage failures
    }
  }, [activeBusiness?.id, activeBusiness?.timezone, todayBizDate, viewMode]);

  const analytics = useMemo(
    () =>
      computeBusinessAnalytics(
        verifiedWorkspace.products,
        verifiedWorkspace.sales,
        verifiedWorkspace.expenses,
        range,
        verifiedWorkspace.incomes,
        verifiedWorkspace.purchases,
        activeBusiness?.timezone || 'UTC',
      ),
    [
      verifiedWorkspace.products,
      verifiedWorkspace.sales,
      verifiedWorkspace.expenses,
      range,
      verifiedWorkspace.incomes,
      verifiedWorkspace.purchases,
      activeBusiness?.timezone,
    ],
  );

  const salesAgg = useMemo(
    () =>
      computeSalesAggregation(sales, {
        businessId: activeBusiness?.id,
        timezone: resolveWeeklyCycleTimezone(activeBusiness?.timezone),
      }),
    [sales, activeBusiness?.id, activeBusiness?.timezone, todayBizDate],
  );

  // Real day-over-day % change and 7-day sales sparkline computed strictly from Firestore sales
  const todaySparklineData = useMemo(() => {
    const tz = resolveWeeklyCycleTimezone(activeBusiness?.timezone);
    const fmtDay = (d: Date): string => {
      try {
        return new Intl.DateTimeFormat('en-CA', {
          timeZone: tz,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(d);
      } catch {
        return d.toISOString().slice(0, 10);
      }
    };

    const days: string[] = [];
    const now = new Date();
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date(now.getTime() - i * 86_400_000);
      days.push(fmtDay(d));
    }
    const totalsByDay = new Map<string, number>(days.map((k) => [k, 0]));
    for (const s of sales) {
      if (activeBusiness?.id && s.businessId && s.businessId !== activeBusiness.id) continue;
      const dayKey = (s.saleDate || '').slice(0, 10);
      if (totalsByDay.has(dayKey)) {
        totalsByDay.set(dayKey, (totalsByDay.get(dayKey) || 0) + (Number(s.totalAmount) || 0));
      }
    }
    const series = days.map((k) => totalsByDay.get(k) || 0);
    const yesterdayTotal = series[5] || 0;
    const todayTotal = Number(salesAgg.todaySalesTotal) || series[6] || 0;
    series[6] = todayTotal;

    let pctDelta: number | null = null;
    if (yesterdayTotal > 0) {
      pctDelta = Math.round(((todayTotal - yesterdayTotal) / yesterdayTotal) * 100);
    }

    const maxVal = Math.max(...series, 1);
    const width = 84;
    const height = 28;
    const points = series
      .map((val, idx) => {
        const x = (idx / 6) * width;
        const y = height - 3 - (val / maxVal) * (height - 6);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

    return {
      series,
      yesterdayTotal,
      todayTotal,
      pctDelta,
      points,
      hasSalesInWindow: series.some((v) => v > 0),
    };
  }, [sales, activeBusiness?.id, activeBusiness?.timezone, salesAgg.todaySalesTotal]);

  const todayExpenseSummary = useMemo(() => {
    let total = 0;
    let count = 0;
    for (const exp of verifiedWorkspace?.expenses || []) {
      if (exp.expenseDate && exp.expenseDate.slice(0, 10) === todayBizDate) {
        total += Number(exp.amount || 0);
        count += 1;
      }
    }
    return { total, count };
  }, [verifiedWorkspace?.expenses, todayBizDate]);

  if (!activeBusiness) return null;
  if (workspaceDataLoading) return <DashboardSkeleton />;

  const switchDashboardView = (next: 'home' | 'analytics') => {
    if (next === 'analytics') {
      setSearchParams({ view: 'analytics' }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  const avgOrderValue =
    analytics.salesCount > 0 ? analytics.revenue / analytics.salesCount : 0;

  const bizStatus = activeBusiness.status || 'active';

  const resolvedProfile = resolveProfileWelcomeDisplay({
    profileDisplayName: profile?.displayName,
    authDisplayName: user?.displayName,
    activeBusinessName: activeBusiness?.name,
    profileBusinessName: profile?.businessName,
    profileTagline: profile?.tagline,
    profilePhotoUrl: profile?.photoUrl,
    authPhotoUrl: user?.photoURL,
    defaultDisplayName: t('homeFeed.defaultUser'),
    defaultTagline: t('homeFeed.defaultTagline'),
  });
  const displayName = resolvedProfile.displayName;

  const trackingRoute = FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? '/logistics' : '/track';

  const mobileHeroCards: Array<{
    id: string;
    title: string;
    icon: typeof Store;
    hasTrackingPin?: boolean;
    gradient: string;
    shadow: string;
    badgeCount?: number;
    onClick: () => void;
  }> = [
    {
      id: 'business',
      title: t('dashboardHome.myBusiness'),
      icon: Store,
      gradient: 'from-[#2563EB] to-[#1D4ED8]',
      shadow: 'shadow-[0_8px_20px_rgba(37,99,235,0.22)]',
      onClick: () => switchDashboardView('analytics'),
    },
    {
      id: 'sales',
      title: t('dashboardHome.sales'),
      icon: ShoppingCart,
      gradient: 'from-[#16A34A] to-[#15803D]',
      shadow: 'shadow-[0_8px_20px_rgba(22,163,74,0.22)]',
      onClick: () => navigate('/sales'),
    },
    {
      id: 'inventory',
      title: t('dashboardHome.inventory'),
      icon: Package,
      gradient: 'from-[#F97316] to-[#EA580C]',
      shadow: 'shadow-[0_8px_20px_rgba(249,115,22,0.22)]',
      onClick: () => navigate('/inventory'),
    },
    {
      id: 'debts',
      title: t('dashboardHome.debts'),
      icon: BadgeDollarSign,
      gradient: 'from-[#7C3AED] to-[#6D28D9]',
      shadow: 'shadow-[0_8px_20px_rgba(124,58,237,0.22)]',
      onClick: () => navigate('/debts'),
    },
    {
      id: 'tracking',
      title: t('dashboardHome.tracking'),
      icon: Truck,
      hasTrackingPin: true,
      gradient: 'from-[#0D9488] to-[#0F766E]',
      shadow: 'shadow-[0_8px_20px_rgba(13,148,136,0.22)]',
      onClick: () => navigate(trackingRoute),
    },
    {
      id: 'messages',
      title: t('dashboardHome.messages'),
      icon: MessageCircle,
      gradient: 'from-[#E11D48] to-[#DB2777]',
      shadow: 'shadow-[0_8px_20px_rgba(225,29,72,0.22)]',
      badgeCount: messagingUnreadCount > 0 ? messagingUnreadCount : undefined,
      onClick: () => navigate('/messages'),
    },
  ];

  const canViewGrowthRadar =
    canAccessModule('reports') ||
    canAccessModule('ai') ||
    canAccessModule('sales') ||
    canAccessModule('inventory') ||
    canAccessModule('finance');
  const growthRadarPlanCode = (activeBusiness.subscriptionPlan || 'free').toLowerCase();
  const growthRadarPlanLabel =
    growthRadarPlanCode.charAt(0).toUpperCase() + growthRadarPlanCode.slice(1);

  const isCompanyMode = isCompanyWorkspace(activeBusiness);
  const showCompanyDashboardEntry = canAccessCompanyManagement({
    business: activeBusiness,
    role: activeBusinessRole,
    permissions: activeBusinessPermissions,
    isPlatformAdmin: isAdmin,
  });
  const showCompanySetupEntry = !isCompanyMode && isActiveBusinessOwner;

  const isTrendUp = todaySparklineData.pctDelta !== null && todaySparklineData.pctDelta >= 0;
  const isTrendDown = todaySparklineData.pctDelta !== null && todaySparklineData.pctDelta < 0;

  return (
    <div className="space-y-4 sm:space-y-5">
      {viewMode === 'home' ? (
        <div className="space-y-4 pt-2 sm:pt-2.5 pb-4 max-w-3xl mx-auto lg:max-w-none">
          {/* HERO CARD (Connected to User Profile) */}
          <ProfileWelcomeCard
            displayName={displayName}
            businessName={resolvedProfile.businessName}
            tagline={resolvedProfile.hasCustomTagline ? resolvedProfile.tagline : undefined}
            photoUrl={resolvedProfile.photoUrl}
            greetingText={t('homeFeed.welcomeUser', { name: displayName })}
            defaultTaglineText={t('homeFeed.defaultTagline')}
            securityBadgeText={t('homeFeed.securityBadge')}
            editProfileLabel={t('homeFeed.editProfileBtn')}
            onEditProfile={() => navigate('/settings?section=profile')}
          />

          {/* MAIN MODULE CARDS (Exact original 2x3 grid) */}
          <section
            aria-label={t('dashboardHome.quickModulesAria')}
            className="grid grid-cols-2 min-[380px]:grid-cols-3 gap-2.5 sm:gap-3.5"
          >
            {mobileHeroCards.map((card) => {
              const CardIcon = card.icon;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={card.onClick}
                  className={`group relative overflow-hidden rounded-[20px] bg-gradient-to-br ${card.gradient} ${card.shadow} p-3 sm:p-4 min-h-[118px] sm:min-h-[132px] flex flex-col items-center justify-center text-center text-white active:scale-[0.96] transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#101B35]`}
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-5 -end-5 w-16 h-16 rounded-full bg-white/15"
                  />
                  {card.badgeCount && card.badgeCount > 0 && (
                    <span className="absolute top-2 end-2 min-w-[20px] h-[20px] px-1 rounded-full bg-white text-rose-600 text-[10px] font-mono-tabular font-extrabold leading-[20px] text-center shadow-xs">
                      {card.badgeCount > 99 ? '99+' : card.badgeCount}
                    </span>
                  )}
                  <div className="relative flex items-center justify-center mb-2">
                    <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-white/20 flex items-center justify-center">
                      <CardIcon className="w-6 h-6 text-white" strokeWidth={2.2} />
                    </div>
                    {card.hasTrackingPin && (
                      <MapPin
                        className="absolute -top-1 -end-1 w-4 h-4 text-white fill-[#0F766E] drop-shadow-xs"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <div className="relative text-[12px] sm:text-sm font-display font-bold text-white leading-tight line-clamp-2">
                    {card.title}
                  </div>
                </button>
              );
            })}
          </section>

          {/* MATUMIZI (EXPENSES) & GROWTH RADAR — EQUAL-WIDTH, EQUAL-HEIGHT ROW */}
          <section
            aria-label={`${t('dashboardHome.expenses')} & ${t('dashboardHome.growthRadarTitle')}`}
            className="grid grid-cols-2 items-stretch gap-2.5 sm:gap-3.5"
          >
            {/* Existing Matumizi (Expenses) Card */}
            <button
              type="button"
              onClick={() => navigate('/expenses')}
              className="group relative overflow-hidden h-full w-full rounded-[20px] bg-gradient-to-br from-[#F59E0B] via-[#EAB308] to-[#D97706] shadow-[0_8px_22px_rgba(245,158,11,0.28)] px-3 sm:px-5 py-3.5 sm:py-4 min-h-[104px] sm:min-h-[88px] flex flex-col sm:flex-row items-center sm:justify-between justify-center gap-2 sm:gap-3 text-center sm:text-start text-white active:scale-[0.98] transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#101B35] min-w-0"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-6 -end-6 w-20 h-20 rounded-full bg-white/15"
              />
              <div className="relative flex flex-col sm:flex-row items-center gap-1.5 sm:gap-3.5 min-w-0 w-full sm:w-auto sm:flex-1">
                <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-white/25 flex items-center justify-center shrink-0">
                  <Wallet className="w-5 h-5 sm:w-6 sm:h-6 text-white" strokeWidth={2.2} />
                </div>
                <div className="min-w-0 w-full sm:flex-1">
                  <div className="text-[13px] sm:text-base font-display font-extrabold text-white leading-snug break-words">
                    {t('dashboardHome.expenses')}
                  </div>
                  <div className="text-[11px] sm:text-xs font-medium text-amber-50/95 leading-snug break-words mt-0.5 font-mono-tabular">
                    {todayExpenseSummary.count > 0
                      ? fmtMoney(todayExpenseSummary.total)
                      : offlinePendingSummary.pendingExpensesCount > 0
                        ? `${fmtNum(offlinePendingSummary.pendingExpensesCount)} ${t('offline.pendingSyncBadge')}`
                        : t('expenses.reports.daily')}
                  </div>
                </div>
              </div>
              <div className="relative hidden sm:flex w-8 h-8 rounded-full bg-white/20 items-center justify-center shrink-0 group-hover:bg-white/30 transition-colors">
                <ArrowRight className="w-4 h-4 text-white rtl:rotate-180" aria-hidden="true" />
              </div>
            </button>

            {/* Separate Growth Radar Button (preserves role/plan access without activating Premium) */}
            <button
              type="button"
              onClick={() => navigate(canViewGrowthRadar ? '/growth-radar' : '/plans')}
              aria-label={
                canViewGrowthRadar
                  ? t('dashboardHome.growthRadarTitle')
                  : `${t('dashboardHome.growthRadarTitle')} — ${t('growthRadar.restrictedAccess')}`
              }
              className={`group relative overflow-hidden h-full w-full rounded-[20px] px-3 sm:px-5 py-3.5 sm:py-4 min-h-[104px] sm:min-h-[88px] flex flex-col sm:flex-row items-center sm:justify-between justify-center gap-2 sm:gap-3 text-center sm:text-start text-white active:scale-[0.98] transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#101B35] min-w-0 ${
                canViewGrowthRadar
                  ? 'bg-gradient-to-br from-[#079B87] via-[#0F766E] to-[#101B35] shadow-[0_8px_22px_rgba(7,155,135,0.28)]'
                  : 'bg-gradient-to-br from-slate-600 to-slate-800 shadow-[0_8px_20px_rgba(15,23,42,0.22)]'
              }`}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-6 -end-6 w-20 h-20 rounded-full bg-white/12"
              />
              <div className="relative flex flex-col sm:flex-row items-center gap-1.5 sm:gap-3.5 min-w-0 w-full sm:w-auto sm:flex-1">
                <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-white/20 flex items-center justify-center shrink-0">
                  {canViewGrowthRadar ? (
                    <Radar className="w-5 h-5 sm:w-6 sm:h-6 text-white" strokeWidth={2.2} />
                  ) : (
                    <Lock className="w-5 h-5 sm:w-6 sm:h-6 text-white" strokeWidth={2.2} />
                  )}
                </div>
                <div className="min-w-0 w-full sm:flex-1">
                  <div className="text-[13px] sm:text-base font-display font-extrabold text-white leading-snug break-words">
                    GROWTH RADAR
                  </div>
                  <div className="text-[11px] sm:text-xs font-medium text-teal-50/90 leading-snug break-words mt-0.5 capitalize">
                    {canViewGrowthRadar ? growthRadarPlanLabel : t('growthRadar.viewAccessStatus')}
                  </div>
                </div>
              </div>
              <div className="relative hidden sm:flex w-8 h-8 rounded-full bg-white/20 items-center justify-center shrink-0 group-hover:bg-white/30 transition-colors">
                <ArrowRight className="w-4 h-4 text-white rtl:rotate-180" aria-hidden="true" />
              </div>
            </button>
          </section>

          {/* SALES SUMMARY CARD (White, rounded 20px, REAL Firestore data + mini sparkline) */}
          <section
            aria-label={t('dashboardHome.todaySales')}
            onClick={() => navigate('/sales')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                navigate('/sales');
              }
            }}
            className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[20px] p-4 sm:p-5 shadow-[0_4px_20px_rgba(16,27,53,0.06)] flex items-center justify-between gap-2.5 sm:gap-3 cursor-pointer hover:border-emerald-200 dark:hover:border-emerald-800 transition-colors min-w-0"
          >
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-[#16A34A] dark:text-emerald-400 flex items-center justify-center shrink-0">
                <BarChart3 className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={2.2} aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {t('dashboardHome.todaySales')}
                </div>
                <MoneyText
                  value={fmtMoney(salesAgg.todaySalesTotal)}
                  size="kpi"
                  className="font-extrabold text-[#101B35] dark:text-white mt-0.5"
                />
              </div>
            </div>

            <div className="flex flex-col items-end gap-1 shrink-0">
              {todaySparklineData.pctDelta !== null ? (
                <span
                  className={`inline-flex items-center gap-0.5 text-xs font-bold font-mono-tabular ${
                    isTrendUp
                      ? 'text-[#16A34A] dark:text-emerald-400'
                      : isTrendDown
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <span aria-hidden="true">{isTrendUp ? '↑' : isTrendDown ? '↓' : '•'}</span>
                  <span>{Math.abs(todaySparklineData.pctDelta)}%</span>
                </span>
              ) : (
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {t('dashboardHome.transactionsCount', { count: salesAgg.todayTransactionsCount })}
                </span>
              )}

              <svg
                aria-hidden="true"
                viewBox="0 0 84 28"
                className="w-[76px] h-[26px] overflow-visible"
              >
                <polyline
                  fill="none"
                  stroke={
                    isTrendDown
                      ? '#E11D48'
                      : todaySparklineData.hasSalesInWindow
                        ? '#16A34A'
                        : '#94A3B8'
                  }
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={todaySparklineData.points}
                />
              </svg>
            </div>
          </section>

          {/* AI ASSISTANT CARD (Exact original lavender background, rounded 20px) */}
          <section
            aria-label={t('dashboardHome.aiTitle')}
            onClick={() => navigate('/ai?tab=chat')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                navigate('/ai?tab=chat');
              }
            }}
            className="bg-[#EDE9FE] dark:bg-violet-950/45 border border-violet-200/80 dark:border-violet-800/60 rounded-[20px] p-3.5 sm:p-4 shadow-[0_4px_18px_rgba(109,40,217,0.1)] flex items-center justify-between gap-3 cursor-pointer hover:border-violet-300 dark:hover:border-violet-700 active:scale-[0.99] transition-all"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl overflow-hidden bg-[#EDE9FE] dark:bg-violet-900/50 shrink-0 ring-2 ring-white/80 dark:ring-violet-700/50">
                <img
                  src={aiRobotImg}
                  alt={t('dashboardHome.aiTitle')}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="min-w-0">
                <h2 className="text-[14px] sm:text-base font-display font-extrabold text-[#101B35] dark:text-white leading-tight truncate">
                  {t('dashboardHome.aiTitle')}
                </h2>
                <p className="text-xs sm:text-[13px] text-violet-900/80 dark:text-violet-200/90 mt-0.5 truncate">
                  {t('dashboardHome.aiPrompt')}
                </p>
              </div>
            </div>

            <span className="inline-flex items-center gap-1 px-3.5 py-2 min-h-[44px] rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold shadow-sm whitespace-nowrap shrink-0">
              <span>{t('dashboardHome.askNow')}</span>
              <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" aria-hidden="true" />
            </span>
          </section>

          {/* COMPANY MANAGEMENT ENTRY (Visible to authorized company users & business owners only; preserves existing cards above) */}
          {(showCompanyDashboardEntry || showCompanySetupEntry) && (
            <section
              aria-label={
                showCompanyDashboardEntry
                  ? t('company.dashboardEntryTitle')
                  : t('company.dashboardSetupTitle')
              }
              onClick={() => navigate('/company')}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  navigate('/company');
                }
              }}
              className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-[20px] p-3.5 sm:p-4 shadow-[0_2px_12px_rgba(16,27,53,0.04)] flex items-center justify-between gap-3 cursor-pointer hover:border-indigo-300 dark:hover:border-indigo-700 active:scale-[0.99] transition-all"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/80 dark:border-indigo-800/70 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <Building2 className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="text-[14px] sm:text-base font-display font-bold text-[#101B35] dark:text-white leading-tight truncate">
                      {showCompanyDashboardEntry
                        ? t('company.dashboardEntryTitle')
                        : t('company.dashboardSetupTitle')}
                    </h2>
                    {showCompanyDashboardEntry && activeBusiness.companyVerificationStatus && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                        {t(`company.profile.statuses.${activeBusiness.companyVerificationStatus}`)}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {showCompanyDashboardEntry
                      ? t('company.dashboardEntrySubtitle')
                      : t('company.dashboardSetupSubtitle')}
                  </p>
                </div>
              </div>

              <span className="inline-flex items-center gap-1 px-3.5 py-2 min-h-[40px] rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-xs font-semibold whitespace-nowrap shrink-0">
                <span>
                  {showCompanyDashboardEntry
                    ? t('company.openDashboardBtn')
                    : t('company.setupCompanyBtn')}
                </span>
                <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" aria-hidden="true" />
              </span>
            </section>
          )}
        </div>
      ) : (
        /* PRESERVED FULL ANALYTICS & LEDGER DASHBOARD VIEW */
        <div className="space-y-6">
          {/* Multi-Business Switcher Header Card */}
          <section
            aria-label={t('multiBusiness.switchBtn')}
            className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4 shadow-[0_2px_10px_rgba(16,27,53,0.04)] flex flex-col lg:flex-row lg:items-center justify-between gap-3.5"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <BusinessAvatar
                name={activeBusiness.name}
                logoUrl={activeBusiness.logoUrl}
                size="md"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm sm:text-base font-display font-bold text-[#101B35] dark:text-white truncate">
                    {activeBusiness.name}
                  </span>
                  <StatusBadge
                    tone={
                      bizStatus === 'active'
                        ? 'success'
                        : bizStatus === 'inactive'
                          ? 'warning'
                          : 'neutral'
                    }
                  >
                    {bizStatus === 'active'
                      ? t('multiBusiness.statusActive')
                      : bizStatus === 'inactive'
                        ? t('multiBusiness.statusInactive')
                        : t('multiBusiness.statusArchived')}
                  </StatusBadge>
                  <StatusBadge tone={isActiveBusinessOwner ? 'info' : 'neutral'}>
                    {isActiveBusinessOwner
                      ? t('multiBusiness.ownedLabel')
                      : activeBusinessRole
                        ? t(`multiBusiness.roles.${activeBusinessRole}`)
                        : t('multiBusiness.staffLabel')}
                  </StatusBadge>
                </div>

                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {activeBusiness.industry}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono font-semibold text-[#079B87] dark:text-teal-400">
                    {activeBusiness.currency}
                  </span>
                  {activeBusiness.location && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 truncate">
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span className="truncate">{activeBusiness.location}</span>
                      </span>
                    </>
                  )}
                  {businesses.length > 1 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {fmtNum(businesses.length)} {t('multiBusiness.badgeActive')}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSwitcherOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors shadow-xs"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                <span>{t('multiBusiness.switchBtn')}</span>
              </button>

              <button
                type="button"
                onClick={() => setCreateBizOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 text-xs font-semibold text-[#079B87] dark:text-teal-300 hover:bg-teal-100/80 dark:hover:bg-teal-900/40 transition-colors"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>{t('multiBusiness.addNewBtn')}</span>
              </button>

              {(showCompanyDashboardEntry || showCompanySetupEntry) && (
                <button
                  type="button"
                  onClick={() => navigate('/company')}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/30 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/80 dark:hover:bg-indigo-900/40 transition-colors"
                >
                  <Building2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {showCompanyDashboardEntry
                      ? t('company.dashboardEntryTitle')
                      : t('company.dashboardSetupTitle')}
                  </span>
                </button>
              )}

              {businesses.length > 1 && (
                <button
                  type="button"
                  onClick={() => setOverviewOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                >
                  <Layers className="w-3.5 h-3.5 text-[#079B87] shrink-0" />
                  <span>{t('multiBusiness.overviewBtn')}</span>
                </button>
              )}
            </div>
          </section>

          {/* View Tabs & Reporting Period Filters */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div
              role="tablist"
              aria-label={t('homeFeed.tabs.homeFeed')}
              className="inline-flex items-center p-1 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(16,27,53,0.04)] max-w-full overflow-x-auto"
            >
              <button
                type="button"
                role="tab"
                aria-selected={false}
                onClick={() => switchDashboardView('home')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap text-slate-600 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-slate-100"
              >
                <Home className="w-3.5 h-3.5 shrink-0" />
                <span>{t('homeFeed.tabs.homeFeed')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected
                onClick={() => switchDashboardView('analytics')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap bg-[#101B35] dark:bg-[#079B87] text-white shadow-2xs"
              >
                <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                <span>{t('homeFeed.tabs.analytics')}</span>
              </button>
            </div>

            <div className="inline-flex items-center p-1 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(16,27,53,0.04)] max-w-full overflow-x-auto">
              {(['week', ...(['7d', '30d', '90d', 'all'] as DateRangePreset[])] as DateRangePreset[]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setRange(preset)}
                  className={`px-2.5 sm:px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    range === preset
                      ? 'bg-teal-50 dark:bg-teal-950/60 text-[#079B87] dark:text-teal-300 font-semibold border border-teal-200/80 dark:border-teal-800'
                      : 'text-slate-600 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-slate-100 border border-transparent'
                  }`}
                >
                  {t(`dashboard.ranges.${preset}`)}
                </button>
              ))}
            </div>
          </div>

          <DataFreshnessBar />
          <ModuleHeader
            module="dashboard"
            icon={TrendingUp}
            title={t('dashboard.title')}
            subtitle={t('dashboard.subtitle')}
            actions={
              <button
                type="button"
                onClick={() => navigate('/sales?new=1')}
                className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                {t('dashboard.recordSale')}
              </button>
            }
          />

          {/* 6 Colorful Module-Matched KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            <ModuleStatCard
              module="sales"
              label={t('dashboard.kpis.revenue')}
              value={fmtMoney(analytics.revenue)}
              isMoney
              icon={TrendingUp}
              subtext={`${t('reports.cashInflows')}: ${fmtMoney(analytics.cashCollected)}`}
              onClick={() => navigate('/sales')}
            />
            <ModuleStatCard
              module="finance"
              label={t('dashboard.kpis.expenses')}
              value={fmtMoney(analytics.expensesTotal)}
              isMoney
              icon={ArrowDownRight}
              subtext={`${fmtNum(analytics.filteredExpenses.length)} · ${t('reports.cogs')}: ${fmtMoney(analytics.cogs)}`}
              onClick={() => navigate('/expenses')}
            />
            <ModuleStatCard
              module="dashboard"
              label={t('dashboard.kpis.netProfit')}
              value={fmtMoney(analytics.netProfit)}
              isMoney
              icon={ArrowUpRight}
              valueClassName={
                analytics.netProfit >= 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }
              subtext={`${t('reports.profitMargin')}: ${fmtNum(analytics.profitMarginPct)}% · ${t('reports.grossProfit')}: ${fmtMoney(analytics.grossProfit)}`}
              onClick={() => navigate('/reports')}
            />
            <ModuleStatCard
              module="reports"
              label={t('dashboard.kpis.totalSales')}
              value={fmtNum(analytics.salesCount)}
              icon={Receipt}
              subtext={`${t('reports.grossSales')}: ${fmtMoney(avgOrderValue)}`}
              onClick={() => navigate('/sales')}
            />
            <ModuleStatCard
              module="debts"
              label={t('dashboard.kpis.debts')}
              value={fmtMoney(analytics.outstandingDebts)}
              isMoney
              icon={Wallet}
              subtext={`${fmtNum(verifiedWorkspace.sales.filter((s) => s.balanceDue > 0).length)} · ${t('reports.debtLedgerTitle')}`}
              onClick={() => navigate('/debts')}
            />
            <ModuleStatCard
              module="inventory"
              label={t('dashboard.kpis.stockValue')}
              value={fmtMoney(analytics.stockCostValue)}
              isMoney
              icon={Boxes}
              subtext={`${t('inventory.stockRetailTotal')}: ${fmtMoney(analytics.stockRetailValue)} · ${fmtNum(analytics.activeProductCount)}`}
              onClick={() => navigate('/inventory')}
            />
          </div>

          <GrowthEngineCard />
          <BusinessInfoCenter />
          <WeeklyTopProductsCard />

          <Suspense
            fallback={
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-xs text-slate-500">
                {t('common.loading')}
              </div>
            }
          >
            <DailyAiSummaryCard analytics={analytics} range={range} />
            <NexoraAiAssistantWidget />
            <NexoraGuardOverviewCard />

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
                <h2 className="text-base font-display font-semibold text-slate-900 dark:text-slate-100">
                  {t('dashboard.trendTitle')}
                </h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigate('/inventory')}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {t('dashboard.addProduct')}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/expenses')}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {t('dashboard.recordExpense')}
                  </button>
                </div>
              </div>
              <RevenueTrendChart
                data={analytics.trendSeries}
                currency={activeBusiness.currency}
                regionalFormat={regionalFormat}
                emptyText={t('dashboard.emptyTrend')}
              />
            </div>
          </Suspense>

          {/* Best Sellers & Low Stock Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-base font-display font-semibold">
                  {t('dashboard.topProductsTitle')}
                </h2>
                <button
                  type="button"
                  onClick={() => navigate('/sales')}
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
                >
                  {t('nav.sales')}
                </button>
              </div>
              {analytics.topProducts.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t('dashboard.emptySales')}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="text-start py-2.5 px-5 font-medium">{t('inventory.name')}</th>
                        <th className="text-end py-2.5 px-4 font-medium">{t('sales.qty')}</th>
                        <th className="text-end py-2.5 px-4 font-medium">{t('inventory.quantity')}</th>
                        <th className="text-end py-2.5 px-5 font-medium">{t('dashboard.kpis.revenue')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {analytics.topProducts.map((p) => (
                        <tr key={p.productId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-5">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {p.name}
                            </div>
                            <div className="text-xs font-mono text-slate-500">{p.sku}</div>
                          </td>
                          <td className="py-2.5 px-4 text-end font-mono-tabular">
                            {fmtNum(p.unitsSold)}
                          </td>
                          <td className="py-2.5 px-4 text-end font-mono-tabular">
                            {fmtNum(p.currentStock)}
                          </td>
                          <td className="py-2.5 px-5 text-end font-mono-tabular font-medium">
                            {fmtMoney(p.revenue)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-base font-display font-semibold">
                  {t('dashboard.lowStockTitle')}
                </h2>
                <button
                  type="button"
                  onClick={() => navigate('/inventory')}
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
                >
                  {t('nav.inventory')}
                </button>
              </div>
              {analytics.lowStockProducts.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t('dashboard.emptyLowStock')}
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {analytics.lowStockProducts.slice(0, 6).map((item) => (
                    <div
                      key={item.id}
                      className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">{item.name}</div>
                        <div className="text-xs text-slate-500 font-mono">
                          {item.sku} · {t('inventory.minStock')}: {fmtNum(item.minStockLevel)}{' '}
                          {item.unit}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <AlertTriangle
                          className={`w-4 h-4 ${
                            item.quantity <= 0 ? 'text-red-600' : 'text-amber-600'
                          }`}
                        />
                        <span
                          className={`text-sm font-mono-tabular font-semibold ${
                            item.quantity <= 0
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {fmtNum(item.quantity)} {item.unit}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Recent Sales */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-display font-semibold">
                {t('dashboard.recentSalesTitle')}
              </h2>
              <button
                type="button"
                onClick={() => navigate('/sales')}
                className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
              >
                {t('nav.sales')}
              </button>
            </div>
            {analytics.filteredSales.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                {t('dashboard.emptySales')}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="text-start py-2.5 px-5 font-medium">{t('sales.invoiceNo')}</th>
                      <th className="text-start py-2.5 px-4 font-medium">
                        {t('sales.customerName')}
                      </th>
                      <th className="text-start py-2.5 px-4 font-medium">{t('common.date')}</th>
                      <th className="text-start py-2.5 px-4 font-medium">{t('common.status')}</th>
                      <th className="text-end py-2.5 px-4 font-medium">{t('sales.total')}</th>
                      <th className="text-end py-2.5 px-5 font-medium">{t('sales.viewInvoice')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {analytics.filteredSales.slice(0, 6).map((sale) => (
                      <tr
                        key={sale.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-2.5 px-5 font-mono-tabular font-medium">
                          {sale.invoiceNumber}
                        </td>
                        <td className="py-2.5 px-4">{sale.customerName}</td>
                        <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400">
                          {fmtDate(sale.saleDate)}
                        </td>
                        <td className="py-2.5 px-4">
                          <StatusBadge
                            tone={
                              sale.paymentStatus === 'paid'
                                ? 'success'
                                : sale.paymentStatus === 'partial'
                                  ? 'warning'
                                  : 'danger'
                            }
                          >
                            {t(`sales.${sale.paymentStatus}`)}
                          </StatusBadge>
                        </td>
                        <td className="py-2.5 px-4 text-end font-mono-tabular font-medium">
                          {fmtMoney(sale.totalAmount, sale.currency)}
                        </td>
                        <td className="py-2.5 px-5 text-end">
                          <button
                            type="button"
                            onClick={() => setSelectedSale(sale)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            {t('sales.viewInvoice')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      <InvoiceModal
        sale={selectedSale}
        business={activeBusiness}
        onClose={() => setSelectedSale(null)}
      />

      <BusinessSwitcherModal
        open={switcherOpen}
        onClose={() => setSwitcherOpen(false)}
        onOpenCreate={() => setCreateBizOpen(true)}
        onOpenOverview={() => setOverviewOpen(true)}
      />

      <CreateBusinessModal
        open={createBizOpen}
        onClose={() => setCreateBizOpen(false)}
      />

      <MultiBusinessOverviewModal
        open={overviewOpen}
        onClose={() => setOverviewOpen(false)}
      />

      <AiSmartScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onViewInventory={() => {
          setScannerOpen(false);
          navigate('/inventory');
        }}
        onOpenBusinessBrainChat={() => {
          setScannerOpen(false);
          navigate('/ai?tab=chat');
        }}
      />

      {viewMode === 'analytics' && (
        <QuickActionsFab
          onScanOrodha={canAccessModule('inventory') ? () => setScannerOpen(true) : undefined}
        />
      )}
    </div>
  );
}
