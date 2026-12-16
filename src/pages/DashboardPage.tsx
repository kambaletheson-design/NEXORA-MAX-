import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bell,
  Bot,
  Boxes,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronDown,
  Circle,
  FileText,
  Home,
  Layers,
  LayoutDashboard,
  MapPin,
  MessageSquare,
  Package,
  Plus,
  Receipt,
  Rocket,
  ShoppingCart,
  Sparkles,
  TrendingUp,
  Truck,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { computeBusinessAnalytics } from '../lib/analytics';
import { computeOnboardingChecklist } from '../../shared/securityHardening';
import { computeSalesAggregation } from '../../shared/salesAggregation';
import {
  checkWeeklyReportingRollover,
  resolveWeeklyCycleTimezone,
} from '../../shared/weeklyCycleEngine';
import {
  buildGroundedGrowthInsights,
  buildRecentActivityFeed,
  computeTodayPerformance,
  type ActivityFeedItem,
  type ActivityItemKind,
} from '../../shared/dashboardFeed';
import { BusinessInfoCenter } from '../components/dashboard/BusinessInfoCenter';
import { GrowthEngineCard } from '../components/dashboard/GrowthEngineCard';
import { WeeklyTopProductsCard } from '../components/dashboard/WeeklyTopProductsCard';
import { RightInfoRail } from '../components/dashboard/RightInfoRail';
import { QuickActionsFab } from '../components/dashboard/QuickActionsFab';
import { BusinessAvatar } from '../components/business/BusinessAvatar';
import { BusinessSwitcherModal } from '../components/business/BusinessSwitcherModal';
import { CreateBusinessModal } from '../components/business/CreateBusinessModal';
import { MultiBusinessOverviewModal } from '../components/business/MultiBusinessOverviewModal';
import { NexoraConnectIcon } from '../components/messaging/NexoraConnectButton';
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
import { getModuleTheme, type ModuleKey } from '../lib/moduleTheme';
import type {
  BusinessModulePermission,
  DateRangePreset,
  Sale,
} from '../types/domain';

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

type FeedFilter = 'all' | 'sale' | 'customer' | 'order' | 'inventory' | 'shipment';

const FEED_ICON: Record<ActivityItemKind, typeof Receipt> = {
  sale: Receipt,
  customer: Users,
  order: ShoppingCart,
  inventory: Package,
  shipment: Truck,
  expense: Wallet,
  notification: Bell,
};

const FEED_MODULE: Record<ActivityItemKind, ModuleKey> = {
  sale: 'sales',
  customer: 'customers',
  order: 'marketplace',
  inventory: 'inventory',
  shipment: 'tracking',
  expense: 'finance',
  notification: 'reports',
};

const PAGE_SIZE = 8;

function getGreetingKey(): 'morning' | 'afternoon' | 'evening' {
  const hour = new Date().getHours();
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

export function DashboardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    user,
    emailVerified,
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
    products,
    sales,
    expenses,
    customers,
    shipments,
    marketplaceOrders,
    businessNotifications,
    verifiedWorkspace,
    workspaceDataLoading,
    messagingUnreadCount,
    language,
  } = useAuth();

  const viewMode: 'home' | 'analytics' =
    searchParams.get('view') === 'analytics' ? 'analytics' : 'home';

  const [range, setRange] = useState<DateRangePreset>('30d');
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [showFullAiBrief, setShowFullAiBrief] = useState(false);
  const [checklistDismissed, setChecklistDismissed] = useState(false);
  const [analyticsExplored, setAnalyticsExplored] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [createBizOpen, setCreateBizOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  useEffect(() => {
    if (!activeBusiness?.id) return;
    try {
      setChecklistDismissed(
        window.localStorage.getItem(`nexora_checklist_dismissed_${activeBusiness.id}`) === '1',
      );
      if (viewMode === 'analytics') {
        window.localStorage.setItem(`nexora_analytics_explored_${activeBusiness.id}`, '1');
        setAnalyticsExplored(true);
      } else {
        setAnalyticsExplored(
          window.localStorage.getItem(`nexora_analytics_explored_${activeBusiness.id}`) === '1',
        );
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
        setFeedFilter('all');
        setVisibleCount(PAGE_SIZE);
      }
    } catch {
      // Ignore storage failures
    }
  }, [activeBusiness?.id, activeBusiness?.timezone, todayBizDate, viewMode]);

  const checklist = useMemo(
    () =>
      computeOnboardingChecklist({
        uid: user?.uid,
        emailVerified,
        businessId: activeBusiness?.id,
        businessName: activeBusiness?.name,
        currency: activeBusiness?.currency,
        productsCount: products.length,
        salesCount: sales.length,
        exploredAnalytics: viewMode === 'analytics' || analyticsExplored,
      }),
    [
      user?.uid,
      emailVerified,
      activeBusiness?.id,
      activeBusiness?.name,
      activeBusiness?.currency,
      products.length,
      sales.length,
      viewMode,
      analyticsExplored,
    ],
  );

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

  const todaySummary = useMemo(
    () =>
      computeTodayPerformance({
        sales: verifiedWorkspace.sales,
        expenses: verifiedWorkspace.expenses,
        incomes: verifiedWorkspace.incomes,
        products: verifiedWorkspace.products,
        todayBizDate,
      }),
    [
      verifiedWorkspace.sales,
      verifiedWorkspace.expenses,
      verifiedWorkspace.incomes,
      verifiedWorkspace.products,
      todayBizDate,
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

  const growthInsights = useMemo(
    () =>
      buildGroundedGrowthInsights({
        analytics,
        sales: verifiedWorkspace.sales,
        shipments: verifiedWorkspace.shipments,
        customers: verifiedWorkspace.customers,
        formatMoney: fmtMoney,
        language,
      }),
    [
      analytics,
      verifiedWorkspace.sales,
      verifiedWorkspace.shipments,
      verifiedWorkspace.customers,
      fmtMoney,
      language,
    ],
  );

  const allActivities = useMemo(
    () =>
      buildRecentActivityFeed({
        sales,
        customers,
        marketplaceOrders: FEATURE_FLAGS.ENABLE_MARKETPLACE ? marketplaceOrders : [],
        products,
        shipments,
        expenses,
        businessNotifications,
        formatMoney: fmtMoney,
        language,
      }),
    [
      sales,
      customers,
      marketplaceOrders,
      products,
      shipments,
      expenses,
      businessNotifications,
      fmtMoney,
      language,
    ],
  );

  const filteredActivities = useMemo(() => {
    if (feedFilter === 'all') return allActivities;
    return allActivities.filter((item) => item.kind === feedFilter);
  }, [allActivities, feedFilter]);

  const pagedActivities = useMemo(
    () => filteredActivities.slice(0, visibleCount),
    [filteredActivities, visibleCount],
  );

  const salesById = useMemo(() => {
    const map = new Map<string, Sale>();
    for (const s of sales) map.set(s.id, s);
    return map;
  }, [sales]);

  if (!activeBusiness) return null;
  if (workspaceDataLoading) return <DashboardSkeleton />;

  const switchDashboardView = (next: 'home' | 'analytics') => {
    if (next === 'analytics') {
      setSearchParams({ view: 'analytics' }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  const handleActivityClick = (item: ActivityFeedItem) => {
    if (item.saleId) {
      const found = salesById.get(item.saleId);
      if (found) {
        setSelectedSale(found);
        return;
      }
    }
    navigate(item.route);
  };

  const greetingKey = getGreetingKey();
  const isStarterWorkspace =
    sales.length === 0 && products.length === 0 && expenses.length === 0 && shipments.length === 0;

  const avgOrderValue =
    analytics.salesCount > 0 ? analytics.revenue / analytics.salesCount : 0;

  const quickActionItems: Array<{
    id: string;
    label: string;
    icon: typeof Plus;
    to: string;
    module: ModuleKey;
    perm: BusinessModulePermission;
    primary?: boolean;
  }> = [
    {
      id: 'add_sale',
      label: t('homeFeed.quickActions.addSale'),
      icon: Plus,
      to: '/sales?new=1',
      module: 'sales',
      perm: 'sales',
      primary: true,
    },
    {
      id: 'scan_orodha',
      label: t('smartScanner.scanOrodha'),
      icon: Camera,
      to: '/inventory?scan=1',
      module: 'inventory',
      perm: 'inventory',
    },
    {
      id: 'add_product',
      label: t('homeFeed.quickActions.addProduct'),
      icon: Package,
      to: '/inventory?new=1',
      module: 'inventory',
      perm: 'inventory',
    },
    {
      id: 'add_customer',
      label: t('homeFeed.quickActions.addCustomer'),
      icon: UserPlus,
      to: '/crm?new=1',
      module: 'customers',
      perm: 'customers',
    },
    {
      id: 'create_invoice',
      label: t('homeFeed.quickActions.createInvoice'),
      icon: FileText,
      to: '/sales?view=invoices&new=1',
      module: 'sales',
      perm: 'sales',
    },
    {
      id: 'open_debts',
      label: t('homeFeed.nav.debts'),
      icon: Wallet,
      to: '/debts',
      module: 'debts',
      perm: 'sales',
    },
    {
      id: 'ask_ai',
      label: t('homeFeed.nav.aiAssistant'),
      icon: Bot,
      to: '/ai',
      module: 'ai',
      perm: 'ai',
    },
    {
      id: 'open_connect',
      label: t('nexoraConnect.brandTitle'),
      icon: MessageSquare,
      to: '/messages',
      module: 'messages',
      perm: 'sales',
    },
    {
      id: 'create_shipment',
      label: FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE
        ? t('homeFeed.quickActions.createShipment')
        : t('liveTracking.quickAction'),
      icon: FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? Truck : MapPin,
      to: FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? '/logistics?new=1' : '/track?register=1',
      module: 'tracking',
      perm: FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? 'logistics' : 'sales',
    },
    ...(FEATURE_FLAGS.ENABLE_NEXORA_SOCIAL
      ? [{
          id: 'nexora_social',
          label: t('nav.social'),
          icon: Sparkles,
          to: '/social',
          module: 'ai' as const,
          perm: 'ai' as const,
        }]
      : []),
  ];
  const quickActions = quickActionItems.filter((act) => {
    if (act.id === 'open_connect') return true;
    if (act.id === 'open_debts') {
      return (
        canAccessModule('sales') ||
        canAccessModule('finance') ||
        canAccessModule('reports') ||
        canAccessModule('customers')
      );
    }
    return canAccessModule(act.perm);
  });

  const bizStatus = activeBusiness.status || 'active';

  const canAccessDebts =
    canAccessModule('sales') ||
    canAccessModule('finance') ||
    canAccessModule('reports') ||
    canAccessModule('customers');

  const canAccessGrowthEngine =
    canAccessModule('reports') ||
    canAccessModule('ai') ||
    canAccessModule('sales') ||
    canAccessModule('inventory') ||
    canAccessModule('finance');

  const mainFeatureCards: Array<{
    id: string;
    title: string;
    desc: string;
    icon: typeof LayoutDashboard;
    iconCls: string;
    badgeCount?: number;
    onClick: () => void;
    visible: boolean;
  }> = [
    {
      id: 'business_dashboard',
      title: t('homeFeed.mainFeatures.items.businessDashboard.title'),
      desc: t('homeFeed.mainFeatures.items.businessDashboard.desc'),
      icon: LayoutDashboard,
      iconCls:
        'bg-slate-100 dark:bg-slate-800 text-[#101B35] dark:text-slate-100 border-slate-200/90 dark:border-slate-700',
      onClick: () => switchDashboardView('analytics'),
      visible: true,
    },
    {
      id: 'sales',
      title: t('homeFeed.mainFeatures.items.sales.title'),
      desc: t('homeFeed.mainFeatures.items.sales.desc'),
      icon: Receipt,
      iconCls:
        'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/80',
      onClick: () => navigate('/sales'),
      visible: canAccessModule('sales'),
    },
    {
      id: 'inventory',
      title: t('homeFeed.mainFeatures.items.inventory.title'),
      desc: t('homeFeed.mainFeatures.items.inventory.desc'),
      icon: Boxes,
      iconCls:
        'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200/80 dark:border-blue-800/80',
      onClick: () => navigate('/inventory'),
      visible: canAccessModule('inventory'),
    },
    {
      id: 'debts',
      title: t('homeFeed.mainFeatures.items.debts.title'),
      desc: t('homeFeed.mainFeatures.items.debts.desc'),
      icon: Wallet,
      iconCls:
        'bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border-violet-200/80 dark:border-violet-800/80',
      onClick: () => navigate('/debts'),
      visible: canAccessDebts,
    },
    {
      id: 'scan_orodha',
      title: t('homeFeed.mainFeatures.items.scanOrodha.title'),
      desc: t('homeFeed.mainFeatures.items.scanOrodha.desc'),
      icon: Camera,
      iconCls:
        'bg-teal-50 dark:bg-teal-950/60 text-[#079B87] dark:text-teal-300 border-teal-200/80 dark:border-teal-800/80',
      onClick: () => setScannerOpen(true),
      visible: canAccessModule('inventory'),
    },
    {
      id: 'growth_engine',
      title: t('homeFeed.mainFeatures.items.growthEngine.title'),
      desc: t('homeFeed.mainFeatures.items.growthEngine.desc'),
      icon: Rocket,
      iconCls:
        'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300 border-cyan-200/80 dark:border-cyan-800/80',
      onClick: () => navigate('/growth-engine'),
      visible: canAccessGrowthEngine,
    },
    {
      id: 'live_tracking',
      title: t('homeFeed.mainFeatures.items.liveTracking.title'),
      desc: t('homeFeed.mainFeatures.items.liveTracking.desc'),
      icon: FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? Truck : MapPin,
      iconCls:
        'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/80',
      onClick: () =>
        navigate(FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? '/logistics' : '/track'),
      visible: FEATURE_FLAGS.ENABLE_LIVE_TRACKING || FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE,
    },
    {
      id: 'nexora_connect',
      title: t('homeFeed.mainFeatures.items.nexoraConnect.title'),
      desc: t('homeFeed.mainFeatures.items.nexoraConnect.desc'),
      icon: NexoraConnectIcon as unknown as typeof LayoutDashboard,
      iconCls:
        'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200/80 dark:border-indigo-800/80',
      badgeCount: messagingUnreadCount > 0 ? messagingUnreadCount : undefined,
      onClick: () => navigate('/messages'),
      visible: true,
    },
  ].filter((card) => card.visible);

  return (
    <div className="space-y-4 sm:space-y-5">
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

      {/* Business Overview Tabs & Reporting Period Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="tablist"
          aria-label={t('homeFeed.tabs.homeFeed')}
          className="inline-flex items-center p-1 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(16,27,53,0.04)] max-w-full overflow-x-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'home'}
            onClick={() => switchDashboardView('home')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              viewMode === 'home'
                ? 'bg-[#101B35] dark:bg-[#079B87] text-white shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-slate-100'
            }`}
          >
            <Home className="w-3.5 h-3.5 shrink-0" />
            <span>{t('homeFeed.tabs.homeFeed')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'analytics'}
            onClick={() => switchDashboardView('analytics')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              viewMode === 'analytics'
                ? 'bg-[#101B35] dark:bg-[#079B87] text-white shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-slate-100'
            }`}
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

      {viewMode === 'home' ? (
        /* 2-Column Main Workspace (Central Feed + Right Info Sidebar) */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* CENTRAL HOME FEED */}
          <div className="lg:col-span-7 xl:col-span-8 space-y-4 min-w-0">
            {/* 1. Premium NEXORA MAX Welcome Hero, Daily Business Summary & Quick Actions */}
            <section className="relative overflow-hidden bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl shadow-[0_4px_18px_rgba(16,27,53,0.06)]">
              {/* Deep Navy Branded Welcome Banner */}
              <div className="relative overflow-hidden bg-gradient-to-br from-[#101B35] via-[#132245] to-[#0E3148] text-white p-4 sm:p-6">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-14 -end-12 w-56 h-56 rounded-full bg-[#079B87]/25 blur-3xl"
                />
                <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold text-teal-300">
                      <span className="tracking-wider uppercase text-white/90">NEXORA MAX</span>
                      <span aria-hidden="true" className="text-white/40">·</span>
                      <span className="truncate max-w-[180px] sm:max-w-none">{activeBusiness.name}</span>
                      <span aria-hidden="true" className="text-white/40">·</span>
                      <span className="font-mono text-teal-200">{activeBusiness.currency}</span>
                      <span aria-hidden="true" className="text-white/40 hidden sm:inline">·</span>
                      <span className="font-mono-tabular text-slate-300 hidden sm:inline">
                        {todayBizDate}
                      </span>
                    </div>
                    <h1 className="text-xl sm:text-2xl lg:text-[26px] font-display font-bold tracking-tight text-white leading-tight">
                      {t(`homeFeed.greeting.${greetingKey}`, {
                        name: profile?.displayName?.split(' ')[0] || t('homeFeed.defaultUser'),
                      })}
                    </h1>
                    <p className="text-xs sm:text-sm text-slate-300 max-w-xl leading-relaxed">
                      {t('homeFeed.welcomeSubtitle')}
                    </p>
                  </div>

                  {/* Today's Performance Inline KPI Box (Live from Saved Sales Records) */}
                  <div className="flex items-center gap-4 sm:gap-5 px-4 py-3 rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 shrink-0 max-w-full">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-slate-300">
                        {t('salesSummary.todayTotal')}
                      </div>
                      <MoneyText
                        value={fmtMoney(salesAgg.todaySalesTotal)}
                        size="card"
                        className="text-white mt-0.5"
                      />
                    </div>
                    <div className="h-8 w-px bg-white/20 shrink-0" aria-hidden="true" />
                    <div className="shrink-0">
                      <div className="text-[11px] font-medium text-slate-300">
                        {t('salesSummary.transactionsShort')}
                      </div>
                      <div className="text-base sm:text-lg font-display font-bold font-mono-tabular text-teal-300 mt-0.5">
                        {fmtNum(salesAgg.todayTransactionsCount)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-4 sm:p-5 space-y-4">
                {/* Daily Business Summary 4-Tile Band */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {t('settings.notificationPreferences.dailySummaryLabel')} · {todayBizDate}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowFullAiBrief((v) => !v)}
                      className="text-xs font-semibold text-[#079B87] dark:text-teal-400 hover:underline whitespace-nowrap"
                    >
                      {showFullAiBrief ? t('homeFeed.hideDailyBrief') : t('homeFeed.showDailyBrief')}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <button
                      type="button"
                      onClick={() => navigate('/sales')}
                      className="p-3.5 rounded-2xl bg-slate-50/80 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 text-start hover:border-emerald-400 dark:hover:border-emerald-600 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/25 active:scale-[0.99] transition-all"
                    >
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                        {t('homeFeed.todaySales')}
                      </div>
                      <MoneyText
                        value={fmtMoney(todaySummary.todaySalesRevenue)}
                        size="card"
                        className="text-emerald-700 dark:text-emerald-400 mt-1"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/expenses')}
                      className="p-3.5 rounded-2xl bg-slate-50/80 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 text-start hover:border-violet-400 dark:hover:border-violet-600 hover:bg-violet-50/40 dark:hover:bg-violet-950/25 active:scale-[0.99] transition-all"
                    >
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                        {t('homeFeed.cards.expenses')}
                      </div>
                      <MoneyText
                        value={fmtMoney(todaySummary.todayExpensesTotal)}
                        size="card"
                        className="text-violet-700 dark:text-violet-400 mt-1"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/reports')}
                      className="p-3.5 rounded-2xl bg-slate-50/80 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 text-start hover:border-[#079B87] hover:bg-teal-50/40 dark:hover:bg-teal-950/25 active:scale-[0.99] transition-all"
                    >
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                        {t('homeFeed.cards.estimatedProfit')}
                      </div>
                      <MoneyText
                        value={fmtMoney(todaySummary.todayEstimatedProfit)}
                        size="card"
                        className={
                          todaySummary.todayEstimatedProfit >= 0
                            ? 'text-[#079B87] dark:text-teal-400 mt-1'
                            : 'text-rose-600 dark:text-rose-400 mt-1'
                        }
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/inventory')}
                      className="p-3.5 rounded-2xl bg-slate-50/80 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 text-start hover:border-blue-400 dark:hover:border-blue-600 hover:bg-blue-50/40 dark:hover:bg-blue-950/25 active:scale-[0.99] transition-all"
                    >
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                        {t('homeFeed.cards.availableStock')}
                      </div>
                      <div className="text-sm sm:text-base font-display font-bold font-mono-tabular text-[#2563EB] dark:text-blue-400 mt-1">
                        {fmtNum(todaySummary.availableStockUnits)}
                      </div>
                    </button>
                  </div>
                </div>

                {isStarterWorkspace && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-teal-50/80 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-900/60 text-xs text-teal-900 dark:text-teal-200">
                    {t('homeFeed.onboardingTip')}
                  </div>
                )}

                {/* Module-Colored Quick Action Buttons */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
                  {quickActions.map((act) => {
                    const Icon = act.icon;
                    const modTheme = getModuleTheme(act.module);
                    const isScanOrodha = act.id === 'scan_orodha';
                    return (
                      <button
                        key={act.id}
                        type="button"
                        onClick={() => {
                          if (isScanOrodha) {
                            setScannerOpen(true);
                          } else {
                            navigate(act.to);
                          }
                        }}
                        title={isScanOrodha ? t('smartScanner.scanOrodhaHint') : undefined}
                        className={`inline-flex items-center gap-1.5 px-3.5 min-h-[44px] sm:min-h-[42px] rounded-xl text-xs font-semibold transition-all duration-150 whitespace-nowrap active:scale-[0.98] border ${
                          isScanOrodha
                            ? 'bg-[#079B87] hover:bg-[#068271] text-white border-transparent shadow-xs font-bold tracking-wide focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87] focus-visible:ring-offset-2'
                            : act.primary
                              ? `${modTheme.primaryBtn} border-transparent shadow-xs`
                              : `${modTheme.softBtn}`
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{act.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 1b. Main Features Visual Launcher (9 Core Sections + Featured MY BUSINESS BRAIN Card) */}
            <section aria-label={t('homeFeed.mainFeatures.heading')} className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
                <div>
                  <h2 className="text-sm sm:text-base font-display font-bold tracking-tight text-[#101B35] dark:text-white">
                    {t('homeFeed.mainFeatures.heading')}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('homeFeed.mainFeatures.subtitle')}
                  </p>
                </div>
              </div>

              {/* Distinctive Flagship MY BUSINESS BRAIN Entry Card */}
              {canAccessModule('ai') && (
                <button
                  type="button"
                  onClick={() => navigate('/ai')}
                  className="group relative w-full overflow-hidden rounded-2xl bg-gradient-to-br from-[#101B35] via-[#13254B] to-[#0B3C49] border border-teal-500/30 p-4 sm:p-5 text-start text-white shadow-[0_6px_22px_rgba(16,27,53,0.14)] hover:shadow-[0_10px_28px_rgba(7,155,135,0.22)] active:scale-[0.99] transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87] focus-visible:ring-offset-2"
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-10 -end-10 w-44 h-44 rounded-full bg-[#079B87]/30 blur-2xl group-hover:bg-[#079B87]/40 transition-colors"
                  />
                  <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                      <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#079B87] to-[#06B6D4] text-white flex items-center justify-center shrink-0 shadow-[0_4px_14px_rgba(7,155,135,0.4)]">
                        <Bot className="w-6 h-6" />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-base sm:text-lg font-display font-bold tracking-tight text-white">
                            {t('homeFeed.mainFeatures.items.myBusinessBrain.title')}
                          </span>
                          <span aria-hidden="true" className="text-teal-300/70">·</span>
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-300">
                            <Sparkles className="w-3 h-3" />
                            {t('homeFeed.mainFeatures.aiBadge')}
                          </span>
                        </div>
                        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-xl">
                          {t('homeFeed.mainFeatures.items.myBusinessBrain.desc')}
                        </p>
                      </div>
                    </div>

                    <span className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-xl bg-[#079B87] group-hover:bg-[#068A78] text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 shadow-sm transition-colors">
                      <span>{t('homeFeed.mainFeatures.aiCta')}</span>
                      <ArrowRight className="w-4 h-4 rtl:rotate-180 group-hover:translate-x-0.5 transition-transform" />
                    </span>
                  </div>
                </button>
              )}

              {/* 8 Core Feature Cards (2-col mobile touch-friendly grid -> 4-col desktop) */}
              <div className="grid grid-cols-2 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {mainFeatureCards.map((card) => {
                  const CardIcon = card.icon;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={card.onClick}
                      className="group relative flex flex-col justify-between p-3.5 sm:p-4 min-h-[116px] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-[0_2px_10px_rgba(16,27,53,0.04)] hover:shadow-[0_6px_18px_rgba(16,27,53,0.08)] hover:border-slate-300 dark:hover:border-slate-700 text-start active:scale-[0.98] transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87]"
                    >
                      <div className="flex items-start justify-between gap-2 w-full">
                        <div
                          className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105 ${card.iconCls}`}
                        >
                          <CardIcon className="w-5 h-5" />
                        </div>
                        {card.badgeCount && card.badgeCount > 0 ? (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-indigo-600 text-white text-[10px] font-mono-tabular font-bold leading-5 text-center shrink-0">
                            {card.badgeCount > 99 ? '99+' : card.badgeCount}
                          </span>
                        ) : (
                          <ArrowRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 group-hover:text-[#079B87] group-hover:translate-x-0.5 rtl:rotate-180 transition-all shrink-0 mt-1" />
                        )}
                      </div>
                      <div className="mt-3 min-w-0">
                        <div className="text-xs sm:text-[13px] font-display font-bold text-[#101B35] dark:text-white leading-snug line-clamp-2">
                          {card.title}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2 leading-snug">
                          {card.desc}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Dismissible 6-Step Getting Started Checklist */}
            {!checklistDismissed && !checklist.allDone && (
              <section className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-[0_2px_10px_rgba(16,27,53,0.04)] space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                        {t('checklist.title')}
                      </h2>
                      <span className="text-xs font-mono-tabular font-semibold text-teal-700 dark:text-teal-400">
                        {checklist.completedCount}/{checklist.totalCount} ({checklist.percentage}%)
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {t('checklist.subtitle')}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={t('checklist.dismiss')}
                    onClick={() => {
                      setChecklistDismissed(true);
                      try {
                        window.localStorage.setItem(
                          `nexora_checklist_dismissed_${activeBusiness.id}`,
                          '1',
                        );
                      } catch {
                        // Ignore storage failures
                      }
                    }}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-teal-600 transition-all"
                    style={{ width: `${checklist.percentage}%` }}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {checklist.steps.map((step) => (
                    <button
                      key={step.id}
                      type="button"
                      onClick={() => {
                        if (step.id === 'explore_analytics') {
                          switchDashboardView('analytics');
                        } else {
                          navigate(step.route);
                        }
                      }}
                      className={`flex items-center gap-2 px-3 min-h-[42px] rounded-lg border text-start text-xs transition-colors ${
                        step.completed
                          ? 'border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-800 hover:border-teal-500/60 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {step.completed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <Circle className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <span className={step.completed ? 'line-through opacity-80' : 'font-medium'}>
                        {t(`checklist.steps.${step.id}`)}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* 2. Live Sales Period Totals (Calculated from Saved Individual Transactions) */}
            {canAccessModule('sales') && (
              <section aria-label={t('salesSummary.periodOverviewTitle')} className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {t('salesSummary.periodOverviewTitle')}
                    </h2>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 hidden sm:inline">
                      · {t('salesSummary.recordedFromTransactions')}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    {canAccessModule('reports') && (
                      <button
                        type="button"
                        onClick={() => navigate('/reports?section=weekly')}
                        className="text-xs font-semibold text-[#4F46E5] dark:text-indigo-400 hover:underline"
                      >
                        {t('reports.weekly.archivedHeading')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => navigate('/sales')}
                      className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      {t('salesSummary.viewSalesHistory')}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                  <ModuleStatCard
                    module="sales"
                    label={t('salesSummary.todayTotal')}
                    value={fmtMoney(salesAgg.todaySalesTotal)}
                    isMoney
                    icon={Receipt}
                    subtext={`${t('salesSummary.transactionsShort')}: ${fmtNum(salesAgg.todayTransactionsCount)}`}
                    onClick={() => navigate('/sales')}
                  />
                  <ModuleStatCard
                    module="sales"
                    label={t('salesSummary.weekTotal')}
                    value={fmtMoney(salesAgg.weekSalesTotal)}
                    isMoney
                    icon={Calendar}
                    subtext={`${t('salesSummary.transactionsShort')}: ${fmtNum(salesAgg.weekTransactionsCount)}`}
                    onClick={() => navigate('/sales')}
                  />
                  <ModuleStatCard
                    module="reports"
                    label={t('salesSummary.monthTotal')}
                    value={fmtMoney(salesAgg.monthSalesTotal)}
                    isMoney
                    icon={TrendingUp}
                    subtext={`${t('salesSummary.transactionsShort')}: ${fmtNum(salesAgg.monthTransactionsCount)}`}
                    onClick={() => navigate('/sales')}
                  />
                  <ModuleStatCard
                    module="dashboard"
                    label={t('salesSummary.yearTotal')}
                    value={fmtMoney(salesAgg.yearSalesTotal)}
                    isMoney
                    icon={TrendingUp}
                    subtext={`${t('salesSummary.transactionsShort')}: ${fmtNum(salesAgg.yearTransactionsCount)}`}
                    onClick={() => navigate('/sales')}
                  />
                  <ModuleStatCard
                    module="sales"
                    label={t('salesSummary.transactionsLabel')}
                    value={fmtNum(salesAgg.totalTransactionsCount)}
                    icon={Receipt}
                    subtext={`${t('salesSummary.todayTotal')}: ${fmtNum(salesAgg.todayTransactionsCount)}`}
                    onClick={() => navigate('/sales')}
                  />
                  <ModuleStatCard
                    module="tracking"
                    label={t('salesSummary.outstandingPayments')}
                    value={fmtMoney(salesAgg.totalOutstandingPayments)}
                    isMoney
                    icon={Wallet}
                    valueClassName={
                      salesAgg.totalOutstandingPayments > 0
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-[#101B35] dark:text-white'
                    }
                    subtext={`${fmtNum(salesAgg.unpaidTransactionsCount)} ${t('salesSummary.transactionsShort')}`}
                    onClick={() => navigate('/sales')}
                  />
                </div>
              </section>
            )}

            {/* 3. Colorful Business Performance 4-Card Strip */}
            <section aria-label={t('homeFeed.performanceHeading')} className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t('homeFeed.performanceHeading')} · {t(`dashboard.ranges.${range}`)}
                </h2>
                <button
                  type="button"
                  onClick={() => switchDashboardView('analytics')}
                  className="text-xs font-semibold text-[#079B87] dark:text-teal-400 hover:underline"
                >
                  {t('homeFeed.viewFullAnalytics')}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                <ModuleStatCard
                  module="sales"
                  label={t('homeFeed.cards.totalSales')}
                  value={fmtMoney(analytics.revenue)}
                  isMoney
                  icon={TrendingUp}
                  subtext={`${fmtNum(analytics.salesCount)} ${t('homeFeed.cards.invoicesCount')}`}
                  onClick={() => navigate('/sales')}
                />
                <ModuleStatCard
                  module="finance"
                  label={t('homeFeed.cards.expenses')}
                  value={fmtMoney(analytics.expensesTotal)}
                  isMoney
                  icon={ArrowDownRight}
                  subtext={`${fmtNum(analytics.filteredExpenses.length)} ${t('homeFeed.cards.recordsCount')}`}
                  onClick={() => navigate('/expenses')}
                />
                <ModuleStatCard
                  module="dashboard"
                  label={t('homeFeed.cards.estimatedProfit')}
                  value={fmtMoney(analytics.netProfit)}
                  isMoney
                  icon={ArrowUpRight}
                  valueClassName={
                    analytics.netProfit >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }
                  subtext={`${fmtNum(analytics.profitMarginPct)}% ${t('homeFeed.cards.margin')}`}
                  onClick={() => navigate('/reports')}
                />
                <ModuleStatCard
                  module="inventory"
                  label={t('homeFeed.cards.availableStock')}
                  value={fmtNum(todaySummary.availableStockUnits)}
                  icon={Boxes}
                  subtext={`${fmtNum(todaySummary.activeProductCount)} ${t('homeFeed.cards.productsActive')}`}
                  onClick={() => navigate('/inventory')}
                />
              </div>
            </section>

            {/* 3a. Compact NEXORA GROWTH ENGINE Card */}
            <GrowthEngineCard />

            {/* 3b. Live Business Information Center (TAARIFA ZA BIASHARA) */}
            <BusinessInfoCenter />

            {/* 3c. Live Weekly Top Products (BIDHAA ZINAZOFANYA VIZURI KILA WIKI) */}
            <WeeklyTopProductsCard />

            {/* 4. AI Business Insights Card (Cyan & Teal #06B6D4 / #079B87) */}
            <section className="relative bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_2px_10px_rgba(16,27,53,0.04)]">
              <div aria-hidden="true" className="h-1 w-full bg-gradient-to-r from-[#06B6D4] to-[#079B87]" />
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/90 dark:border-slate-800 bg-gradient-to-r from-cyan-50/50 via-white to-teal-50/40 dark:from-cyan-950/20 dark:via-slate-900 dark:to-teal-950/15 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-cyan-50 dark:bg-cyan-950/60 border border-cyan-200 dark:border-cyan-800 text-cyan-800 dark:text-cyan-300 flex items-center justify-center shrink-0">
                    <Sparkles className="w-3.5 h-3.5" />
                  </div>
                  <h2 className="text-sm sm:text-base font-display font-bold text-[#101B35] dark:text-slate-100">
                    {t('homeFeed.aiInsightsTitle')}
                  </h2>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowFullAiBrief((v) => !v)}
                    className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-cyan-700 dark:hover:text-cyan-400"
                  >
                    {showFullAiBrief ? t('homeFeed.hideDailyBrief') : t('homeFeed.showDailyBrief')}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/ai')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-700 dark:text-cyan-400 hover:underline"
                  >
                    <Bot className="w-3.5 h-3.5" />
                    <span>{t('homeFeed.openAiAdvisor')}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 dark:divide-slate-800">
                {growthInsights.slice(0, 2).map((insight) => (
                  <button
                    key={insight.id}
                    type="button"
                    onClick={() => navigate(insight.route)}
                    className="p-4 text-start hover:bg-cyan-50/30 dark:hover:bg-slate-800/50 transition-colors flex flex-col justify-between gap-2"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#101B35] dark:text-slate-100">
                          {insight.title}
                        </span>
                        {insight.metric && (
                          <span className="text-xs font-mono-tabular font-semibold text-[#079B87] dark:text-teal-400 shrink-0">
                            {insight.metric}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                        {insight.detail}
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-700 dark:text-cyan-400">
                      <span>{insight.ctaLabel}</span>
                      <ArrowRight className="w-3 h-3 rtl:rotate-180" />
                    </span>
                  </button>
                ))}
              </div>
            </section>

            {showFullAiBrief && (
              <Suspense
                fallback={
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-xs text-slate-500">
                    {t('common.loading')}
                  </div>
                }
              >
                <DailyAiSummaryCard analytics={analytics} range={range} />
              </Suspense>
            )}

            {/* 4. Recent Activity Feed */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden shadow-[0_2px_10px_rgba(16,27,53,0.04)]">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm sm:text-base font-display font-semibold text-slate-900 dark:text-slate-100">
                      {t('homeFeed.recentActivityTitle')}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t('homeFeed.recentActivitySubtitle')}
                    </p>
                  </div>
                  <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                    {fmtNum(filteredActivities.length)}
                  </span>
                </div>

                {/* Activity Type Filter Tabs */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {(
                    [
                      ['all', t('homeFeed.filters.all'), 'dashboard'],
                      ['sale', t('homeFeed.filters.sales'), 'sales'],
                      ['customer', t('homeFeed.filters.customers'), 'customers'],
                      ...(FEATURE_FLAGS.ENABLE_MARKETPLACE
                        ? [['order', t('homeFeed.filters.orders'), 'marketplace'] as [FeedFilter, string, ModuleKey]]
                        : []),
                      ['inventory', t('homeFeed.filters.inventory'), 'inventory'],
                      [
                        'shipment',
                        FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE
                          ? t('homeFeed.filters.shipments')
                          : t('liveTracking.filterLabel'),
                        'tracking',
                      ],
                    ] as Array<[FeedFilter, string, ModuleKey]>
                  ).map(([key, label, modKey]) => {
                    const modTheme = getModuleTheme(modKey);
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setFeedFilter(key);
                          setVisibleCount(PAGE_SIZE);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors shrink-0 border ${
                          feedFilter === key
                            ? modTheme.activeTab
                            : 'bg-slate-100 dark:bg-slate-800 border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {pagedActivities.length === 0 ? (
                <div className="p-8 text-center space-y-3">
                  <Receipt className="w-8 h-8 text-emerald-300 dark:text-emerald-700 mx-auto" />
                  <div>
                    <p className="text-sm font-medium text-[#101B35] dark:text-slate-200">
                      {t('homeFeed.emptyActivityTitle')}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {t('homeFeed.emptyActivityBody')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/sales?new=1')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('homeFeed.quickActions.addSale')}</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {pagedActivities.map((item) => {
                      const Icon = FEED_ICON[item.kind];
                      const itemTheme = getModuleTheme(FEED_MODULE[item.kind]);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleActivityClick(item)}
                          className="w-full px-4 sm:px-5 py-3.5 flex items-start justify-between gap-3 text-start hover:bg-slate-50/90 dark:hover:bg-slate-800/50 transition-colors"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <div
                              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${itemTheme.iconBoxClass}`}
                            >
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-semibold text-[#101B35] dark:text-slate-100 truncate">
                                {item.title}
                              </div>
                              <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-2">
                                {item.description}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                                {item.metaLabel} · {fmtDate(item.dateStr)}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 pt-0.5 max-w-[46%] sm:max-w-none">
                            {item.amountDisplay && (
                              <span
                                className={`text-xs sm:text-sm font-mono-tabular font-semibold text-end break-words ${
                                  item.amountPositive
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {item.amountDisplay}
                              </span>
                            )}
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400 rtl:rotate-180 shrink-0" />
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {filteredActivities.length > visibleCount && (
                    <div className="p-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900">
                      <button
                        type="button"
                        onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                        className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors flex items-center justify-center gap-1.5"
                      >
                        <span>
                          {t('homeFeed.showMoreCount', {
                            count: filteredActivities.length - visibleCount,
                          })}
                        </span>
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>

            {/* 4b. Recent Sales History (Responsive Mobile Cards + Desktop Table) */}
            {canAccessModule('sales') && (() => {
              const recentSalesList = (
                analytics.filteredSales.length > 0 ? analytics.filteredSales : sales
              ).slice(0, 5);
              return (
                <section
                  aria-label={t('dashboard.recentSalesTitle')}
                  className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(16,27,53,0.03)]"
                >
                  <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-emerald-50/40 dark:bg-emerald-950/15 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <Receipt className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-sm sm:text-base font-display font-bold text-[#101B35] dark:text-slate-100 truncate">
                          {t('dashboard.recentSalesTitle')}
                        </h2>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {t(`dashboard.ranges.${range}`)} · {fmtNum(recentSalesList.length)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate('/sales')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      <span>{t('salesSummary.viewSalesHistory')}</span>
                      <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                    </button>
                  </div>

                  {recentSalesList.length === 0 ? (
                    <div className="p-6 text-center space-y-2.5">
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t('dashboard.emptySales')}
                      </p>
                      <button
                        type="button"
                        onClick={() => navigate('/sales?new=1')}
                        className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t('homeFeed.quickActions.addSale')}</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Mobile Stacked Sales Rows */}
                      <div className="sm:hidden divide-y divide-slate-100 dark:divide-slate-800">
                        {recentSalesList.map((sale) => (
                          <button
                            key={sale.id}
                            type="button"
                            onClick={() => setSelectedSale(sale)}
                            className="w-full px-4 py-3 flex items-center justify-between gap-3 text-start hover:bg-emerald-50/30 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="text-xs font-semibold text-[#101B35] dark:text-slate-100 truncate">
                                {sale.customerName}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                <span>{sale.invoiceNumber}</span>
                                <span aria-hidden="true">·</span>
                                <span>{fmtDate(sale.saleDate)}</span>
                              </div>
                            </div>
                            <div className="flex flex-col items-end gap-1 shrink-0">
                              <span className="text-xs font-mono-tabular font-bold text-[#101B35] dark:text-slate-100">
                                {fmtMoney(sale.totalAmount, sale.currency)}
                              </span>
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
                            </div>
                          </button>
                        ))}
                      </div>

                      {/* Desktop Compact Table */}
                      <div className="hidden sm:block overflow-x-auto">
                        <table className="w-full text-xs sm:text-sm">
                          <thead className="bg-slate-50/90 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
                            <tr>
                              <th className="text-start py-2.5 px-4 font-medium">
                                {t('sales.invoiceNo')}
                              </th>
                              <th className="text-start py-2.5 px-4 font-medium">
                                {t('sales.customerName')}
                              </th>
                              <th className="text-start py-2.5 px-4 font-medium">
                                {t('common.date')}
                              </th>
                              <th className="text-start py-2.5 px-4 font-medium">
                                {t('common.status')}
                              </th>
                              <th className="text-end py-2.5 px-4 font-medium">
                                {t('sales.total')}
                              </th>
                              <th className="text-end py-2.5 px-4 font-medium">
                                {t('sales.viewInvoice')}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {recentSalesList.map((sale) => (
                              <tr
                                key={sale.id}
                                className="hover:bg-emerald-50/25 dark:hover:bg-slate-800/40 transition-colors"
                              >
                                <td className="py-2.5 px-4 font-mono-tabular font-semibold text-[#101B35] dark:text-slate-100 whitespace-nowrap">
                                  {sale.invoiceNumber}
                                </td>
                                <td className="py-2.5 px-4 text-slate-700 dark:text-slate-200 truncate max-w-[160px]">
                                  {sale.customerName}
                                </td>
                                <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400 whitespace-nowrap">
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
                                <td className="py-2.5 px-4 text-end font-mono-tabular font-semibold text-[#101B35] dark:text-slate-100 whitespace-nowrap">
                                  {fmtMoney(sale.totalAmount, sale.currency)}
                                </td>
                                <td className="py-2.5 px-4 text-end whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedSale(sale)}
                                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#079B87] dark:text-teal-400 hover:underline"
                                  >
                                    <FileText className="w-3.5 h-3.5" />
                                    <span>{t('sales.viewInvoice')}</span>
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </section>
              );
            })()}

            {/* 5. Lazy-Loaded Revenue Trend Snapshot */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between gap-3 mb-3">
                <h2 className="text-sm sm:text-base font-display font-semibold text-slate-900 dark:text-slate-100">
                  {t('dashboard.trendTitle')}
                </h2>
                <button
                  type="button"
                  onClick={() => navigate('/reports')}
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline whitespace-nowrap"
                >
                  {t('homeFeed.nav.reports')}
                </button>
              </div>
              <Suspense
                fallback={
                  <div className="h-56 flex items-center justify-center text-xs text-slate-500">
                    {t('common.loading')}
                  </div>
                }
              >
                <RevenueTrendChart
                  data={analytics.trendSeries}
                  currency={activeBusiness.currency}
                  regionalFormat={regionalFormat}
                  emptyText={t('dashboard.emptyTrend')}
                />
              </Suspense>
            </section>
          </div>

          {/* RIGHT INFORMATION PANEL */}
          <div className="lg:col-span-5 xl:col-span-4 min-w-0 lg:sticky lg:top-20">
            <RightInfoRail analytics={analytics} growthInsights={growthInsights} />
          </div>
        </div>
      ) : (
        /* PRESERVED FULL ANALYTICS & LEDGER DASHBOARD VIEW */
        <div className="space-y-6">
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

      <QuickActionsFab
        onScanOrodha={canAccessModule('inventory') ? () => setScannerOpen(true) : undefined}
      />
    </div>
  );
}
