import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  FileText,
  Home,
  Layers,
  MapPin,
  MessageCircle,
  Package,
  Plus,
  Receipt,
  ShoppingCart,
  TrendingUp,
  Truck,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { computeBusinessAnalytics } from '../lib/analytics';
import { computeSalesAggregation } from '../../shared/salesAggregation';
import {
  checkWeeklyReportingRollover,
  resolveWeeklyCycleTimezone,
} from '../../shared/weeklyCycleEngine';
import { BusinessInfoCenter } from '../components/dashboard/BusinessInfoCenter';
import { GrowthEngineCard } from '../components/dashboard/GrowthEngineCard';
import { WeeklyTopProductsCard } from '../components/dashboard/WeeklyTopProductsCard';
import { QuickActionsFab } from '../components/dashboard/QuickActionsFab';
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
    profile,
    businesses,
    activeBusiness,
    isActiveBusinessOwner,
    activeBusinessRole,
    canAccessModule,
    regionalFormat,
    fmtMoney,
    fmtNum,
    fmtDate,
    todayBizDate,
    sales,
    verifiedWorkspace,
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

  const displayName =
    profile?.displayName?.trim() ||
    user?.displayName?.trim() ||
    t('homeFeed.defaultUser');
  const avatarInitials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'N';

  const trackingRoute = FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? '/logistics' : '/track';

  const mobileHeroCards: Array<{
    id: string;
    title: string;
    subtitle: string;
    icon: typeof BarChart3;
    gradient: string;
    shadow: string;
    badgeCount?: number;
    onClick: () => void;
  }> = [
    {
      id: 'dashboard',
      title: 'Dashboard',
      subtitle: 'Taarifa za Biashara',
      icon: BarChart3,
      gradient: 'from-[#2563EB] to-[#1D4ED8]',
      shadow: 'shadow-[0_8px_20px_rgba(37,99,235,0.28)]',
      onClick: () => switchDashboardView('analytics'),
    },
    {
      id: 'sales',
      title: 'Mauzo',
      subtitle: 'Rekodi Mauzo',
      icon: ShoppingCart,
      gradient: 'from-[#16A34A] to-[#15803D]',
      shadow: 'shadow-[0_8px_20px_rgba(22,163,74,0.28)]',
      onClick: () => navigate('/sales'),
    },
    {
      id: 'inventory',
      title: 'Stoo',
      subtitle: 'Dhibiti Bidhaa',
      icon: Package,
      gradient: 'from-[#F97316] to-[#EA580C]',
      shadow: 'shadow-[0_8px_20px_rgba(249,115,22,0.28)]',
      onClick: () => navigate('/inventory'),
    },
    {
      id: 'debts',
      title: 'Madeni',
      subtitle: 'Kufuatilia Madeni',
      icon: Wallet,
      gradient: 'from-[#7C3AED] to-[#6D28D9]',
      shadow: 'shadow-[0_8px_20px_rgba(124,58,237,0.28)]',
      onClick: () => navigate('/debts'),
    },
    {
      id: 'tracking',
      title: 'Fuatilia Mzigo',
      subtitle: 'Live Tracking',
      icon: Truck,
      gradient: 'from-[#0D9488] to-[#0F766E]',
      shadow: 'shadow-[0_8px_20px_rgba(13,148,136,0.28)]',
      onClick: () => navigate(trackingRoute),
    },
    {
      id: 'messages',
      title: 'Ujumbe',
      subtitle: 'Chat na Wateja',
      icon: MessageCircle,
      gradient: 'from-[#E11D48] to-[#DB2777]',
      shadow: 'shadow-[0_8px_20px_rgba(225,29,72,0.28)]',
      badgeCount: messagingUnreadCount > 0 ? messagingUnreadCount : undefined,
      onClick: () => navigate('/messages'),
    },
  ];

  return (
    <div className="space-y-5 sm:space-y-6">
      {viewMode === 'home' ? (
        /* Clean, Minimal Home Dashboard: Greeting + 6 Colorful Cards + Muhtasari wa Siku */
        <div className="space-y-5 pb-4">
          {/* Greeting Card */}
          <section
            aria-label={`Karibu ${displayName}`}
            className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[20px] p-4 sm:p-5 shadow-[0_4px_20px_rgba(16,27,53,0.06)] space-y-3"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              {user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={displayName}
                  className="w-14 h-14 rounded-full object-cover ring-2 ring-slate-100 dark:ring-slate-800 shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-[#101B35] text-white font-display font-bold text-lg flex items-center justify-center ring-2 ring-slate-100 dark:ring-slate-800 shrink-0">
                  {avatarInitials}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <h1 className="text-lg sm:text-xl font-display font-bold text-[#101B35] dark:text-white leading-tight truncate">
                  Karibu {displayName}
                </h1>
                <p className="text-xs sm:text-sm font-normal text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                  Biashara Yako Inakua!
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
                <span aria-hidden="true">✓</span>
                <span>Mfumo Salama</span>
              </span>
            </div>
          </section>

          {/* Main Grid: 2 Columns x 3 Rows, Colorful Rounded Cards */}
          <section
            aria-label="Huduma Kuu"
            className="grid grid-cols-2 md:grid-cols-3 gap-3.5"
          >
            {mobileHeroCards.map((card) => {
              const CardIcon = card.icon;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={card.onClick}
                  className={`group relative overflow-hidden rounded-[20px] bg-gradient-to-br ${card.gradient} ${card.shadow} p-4 sm:p-5 min-h-[132px] sm:min-h-[144px] flex flex-col items-start justify-between text-start text-white active:scale-[0.97] transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#101B35]`}
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-6 -end-6 w-24 h-24 rounded-full bg-white/15"
                  />
                  <div className="relative flex items-start justify-between w-full gap-2">
                    <div className="w-11 h-11 rounded-2xl bg-white/20 backdrop-blur-xs flex items-center justify-center shrink-0">
                      <CardIcon className="w-6 h-6 text-white" />
                    </div>
                    {card.badgeCount && card.badgeCount > 0 && (
                      <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-white text-rose-600 text-[11px] font-mono-tabular font-bold leading-[22px] text-center shadow-xs shrink-0">
                        {card.badgeCount > 99 ? '99+' : card.badgeCount}
                      </span>
                    )}
                  </div>
                  <div className="relative mt-3 min-w-0 w-full">
                    <div className="text-[15px] sm:text-base font-display font-bold text-white leading-tight truncate">
                      {card.title}
                    </div>
                    <div className="text-xs text-white/90 mt-0.5 leading-snug truncate">
                      {card.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </section>

          {/* Single Summary Section: Muhtasari wa Siku */}
          <section
            aria-label="Muhtasari wa Siku"
            className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[20px] p-4 sm:p-5 shadow-[0_4px_20px_rgba(16,27,53,0.06)] space-y-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-display font-bold text-[#101B35] dark:text-white">
                Muhtasari wa Siku
              </h2>
              <span className="text-xs font-mono-tabular text-slate-400 dark:text-slate-500">
                {todayBizDate}
              </span>
            </div>

            <div className="flex items-center justify-between gap-4 pt-1">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Jumla ya Mauzo Leo
                </div>
                <MoneyText
                  value={fmtMoney(salesAgg.todaySalesTotal)}
                  size="card"
                  className="text-xl sm:text-2xl text-[#101B35] dark:text-white mt-1"
                />
              </div>
              <div className="h-10 w-px bg-slate-200 dark:bg-slate-700 shrink-0" aria-hidden="true" />
              <div className="shrink-0 text-end">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Miamala
                </div>
                <div className="text-xl sm:text-2xl font-display font-bold font-mono-tabular text-[#079B87] dark:text-teal-400 mt-1">
                  {fmtNum(salesAgg.todayTransactionsCount)}
                </div>
              </div>
            </div>
          </section>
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
