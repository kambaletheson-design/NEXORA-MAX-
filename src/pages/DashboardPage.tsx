import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Bot,
  Boxes,
  CheckCircle2,
  ChevronDown,
  Circle,
  FileText,
  Package,
  Plus,
  Receipt,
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
import { computeBusinessAnalytics } from '../lib/analytics';
import { computeOnboardingChecklist } from '../../shared/securityHardening';
import {
  buildGroundedGrowthInsights,
  buildRecentActivityFeed,
  computeTodayPerformance,
  type ActivityFeedItem,
  type ActivityItemKind,
} from '../../shared/dashboardFeed';
import { RightInfoRail } from '../components/dashboard/RightInfoRail';
import { QuickActionsFab } from '../components/dashboard/QuickActionsFab';
import { InvoiceModal } from '../components/ui/InvoiceModal';
import { DashboardSkeleton } from '../components/ui/LoadingSkeleton';
import { DataFreshnessBar } from '../components/offline/DataFreshnessBar';
import { MoneyText } from '../components/ui/MoneyText';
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
    activeBusiness,
    regionalFormat,
    fmtMoney,
    fmtNum,
    fmtDate,
    todayBizDate,
    products,
    sales,
    incomes,
    purchases,
    expenses,
    customers,
    shipments,
    marketplaceOrders,
    businessNotifications,
    verifiedWorkspace,
    workspaceDataLoading,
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
    } catch {
      // Ignore storage failures
    }
  }, [activeBusiness?.id, viewMode]);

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
        marketplaceOrders,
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

  const quickActions = [
    {
      id: 'add_sale',
      label: t('homeFeed.quickActions.addSale'),
      icon: Plus,
      to: '/sales?new=1',
      primary: true,
    },
    {
      id: 'add_product',
      label: t('homeFeed.quickActions.addProduct'),
      icon: Package,
      to: '/inventory?new=1',
    },
    {
      id: 'add_customer',
      label: t('homeFeed.quickActions.addCustomer'),
      icon: UserPlus,
      to: '/crm?new=1',
    },
    {
      id: 'create_invoice',
      label: t('homeFeed.quickActions.createInvoice'),
      icon: FileText,
      to: '/sales?view=invoices&new=1',
    },
    {
      id: 'create_shipment',
      label: t('homeFeed.quickActions.createShipment'),
      icon: Truck,
      to: '/logistics?new=1',
    },
    {
      id: 'nexora_social',
      label: t('nav.social'),
      icon: Sparkles,
      to: '/social',
    },
  ];

  return (
    <div className="space-y-4">
      {/* Mode & Date Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
          <button
            type="button"
            onClick={() => switchDashboardView('home')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              viewMode === 'home'
                ? 'bg-slate-900 dark:bg-teal-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {t('homeFeed.tabs.homeFeed')}
          </button>
          <button
            type="button"
            onClick={() => switchDashboardView('analytics')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              viewMode === 'analytics'
                ? 'bg-slate-900 dark:bg-teal-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {t('homeFeed.tabs.analytics')}
          </button>
        </div>

        <div className="inline-flex items-center p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
          {(['7d', '30d', '90d', 'all'] as DateRangePreset[]).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setRange(preset)}
              className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                range === preset
                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {t(`dashboard.ranges.${preset}`)}
            </button>
          ))}
        </div>
      </div>

      <DataFreshnessBar />

      {viewMode === 'home' ? (
        /* Facebook-Inspired 2-Column Main Workspace (Central Feed + Right Info Sidebar) */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* CENTRAL HOME FEED */}
          <div className="lg:col-span-7 xl:col-span-8 space-y-4 min-w-0">
            {/* 1. Welcome & Quick Actions Card */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-teal-700 dark:text-teal-400">
                    {activeBusiness.name} · {activeBusiness.currency}
                  </div>
                  <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                    {t(`homeFeed.greeting.${greetingKey}`, {
                      name: profile?.displayName?.split(' ')[0] || t('homeFeed.defaultUser'),
                    })}
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                    {t('homeFeed.welcomeSubtitle')}
                  </p>
                </div>

                {/* Today's Performance Inline Strip */}
                <div className="flex items-center gap-4 sm:gap-5 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 shrink-0">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t('homeFeed.todaySales')}
                    </div>
                    <div className="text-sm sm:text-base font-display font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
                      {fmtMoney(todaySummary.todaySalesRevenue)}
                    </div>
                  </div>
                  <div className="h-7 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t('homeFeed.todayOrders')}
                    </div>
                    <div className="text-sm sm:text-base font-display font-bold font-mono-tabular text-teal-700 dark:text-teal-400">
                      {fmtNum(todaySummary.todaySalesCount)}
                    </div>
                  </div>
                </div>
              </div>

              {isStarterWorkspace && (
                <div className="px-3.5 py-2.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/70 dark:border-teal-900/60 text-xs text-teal-900 dark:text-teal-200">
                  {t('homeFeed.onboardingTip')}
                </div>
              )}

              {/* Quick Action Buttons */}
              <div className="pt-1 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
                {quickActions.map((act) => {
                  const Icon = act.icon;
                  return (
                    <button
                      key={act.id}
                      type="button"
                      onClick={() => navigate(act.to)}
                      className={`inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl text-xs font-semibold transition-colors whitespace-nowrap active:scale-[0.99] ${
                        act.primary
                          ? 'bg-slate-900 dark:bg-teal-600 text-white hover:bg-slate-800 dark:hover:bg-teal-700'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/80'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{act.label}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Dismissible 6-Step Getting Started Checklist */}
            {!checklistDismissed && !checklist.allDone && (
              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-3">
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

            {/* 2. Business Performance 4-Card Strip (Every card clickable) */}
            <section aria-label={t('homeFeed.performanceHeading')} className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t('homeFeed.performanceHeading')} · {t(`dashboard.ranges.${range}`)}
                </h2>
                <button
                  type="button"
                  onClick={() => switchDashboardView('analytics')}
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
                >
                  {t('homeFeed.viewFullAnalytics')}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                <button
                  type="button"
                  onClick={() => navigate('/sales')}
                  className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-500/60 dark:hover:border-teal-500/60 rounded-xl p-4 text-start transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="break-words">{t('homeFeed.cards.totalSales')}</span>
                    <TrendingUp className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                  </div>
                  <MoneyText
                    value={fmtMoney(analytics.revenue)}
                    size="card"
                    className="mt-2 text-slate-900 dark:text-slate-100"
                  />
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular break-words">
                    {fmtNum(analytics.salesCount)} {t('homeFeed.cards.invoicesCount')}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/expenses')}
                  className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-500/60 dark:hover:border-teal-500/60 rounded-xl p-4 text-start transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="break-words">{t('homeFeed.cards.expenses')}</span>
                    <ArrowDownRight className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  </div>
                  <MoneyText
                    value={fmtMoney(analytics.expensesTotal)}
                    size="card"
                    className="mt-2 text-slate-900 dark:text-slate-100"
                  />
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular break-words">
                    {fmtNum(analytics.filteredExpenses.length)} {t('homeFeed.cards.recordsCount')}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/reports')}
                  className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-500/60 dark:hover:border-teal-500/60 rounded-xl p-4 text-start transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="break-words">{t('homeFeed.cards.estimatedProfit')}</span>
                    <ArrowUpRight
                      className={`w-4 h-4 shrink-0 ${
                        analytics.netProfit >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    />
                  </div>
                  <MoneyText
                    value={fmtMoney(analytics.netProfit)}
                    size="card"
                    className={`mt-2 ${
                      analytics.netProfit >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  />
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular break-words">
                    {fmtNum(analytics.profitMarginPct)}% {t('homeFeed.cards.margin')}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/inventory')}
                  className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-500/60 dark:hover:border-teal-500/60 rounded-xl p-4 text-start transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="break-words">{t('homeFeed.cards.availableStock')}</span>
                    <Boxes className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" />
                  </div>
                  <MoneyText
                    value={fmtNum(todaySummary.availableStockUnits)}
                    size="card"
                    className="mt-2 text-slate-900 dark:text-slate-100"
                  />
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular break-words">
                    {fmtNum(todaySummary.activeProductCount)} {t('homeFeed.cards.productsActive')}
                  </div>
                </button>
              </div>
            </section>

            {/* 3. AI Business Insights Card */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <h2 className="text-sm sm:text-base font-display font-semibold text-slate-900 dark:text-slate-100">
                    {t('homeFeed.aiInsightsTitle')}
                  </h2>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowFullAiBrief((v) => !v)}
                    className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-400"
                  >
                    {showFullAiBrief ? t('homeFeed.hideDailyBrief') : t('homeFeed.showDailyBrief')}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/ai')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline"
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
                    className="p-4 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors flex flex-col justify-between gap-2"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {insight.title}
                        </span>
                        {insight.metric && (
                          <span className="text-xs font-mono-tabular font-semibold text-teal-700 dark:text-teal-400 shrink-0">
                            {insight.metric}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                        {insight.detail}
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400">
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
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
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
                      ['all', t('homeFeed.filters.all')],
                      ['sale', t('homeFeed.filters.sales')],
                      ['customer', t('homeFeed.filters.customers')],
                      ['order', t('homeFeed.filters.orders')],
                      ['inventory', t('homeFeed.filters.inventory')],
                      ['shipment', t('homeFeed.filters.shipments')],
                    ] as Array<[FeedFilter, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setFeedFilter(key);
                        setVisibleCount(PAGE_SIZE);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors shrink-0 ${
                        feedFilter === key
                          ? 'bg-slate-900 dark:bg-teal-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {pagedActivities.length === 0 ? (
                <div className="p-8 text-center space-y-3">
                  <Receipt className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
                  <div>
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      {t('homeFeed.emptyActivityTitle')}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {t('homeFeed.emptyActivityBody')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/sales?new=1')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-teal-700 transition-colors"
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
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleActivityClick(item)}
                          className="w-full px-4 sm:px-5 py-3.5 flex items-start justify-between gap-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0 mt-0.5">
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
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
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {t('dashboard.title')}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                {t('dashboard.subtitle')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/sales?new=1')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-teal-700 transition-colors whitespace-nowrap self-start sm:self-auto"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('dashboard.recordSale')}
            </button>
          </div>

          {/* 6 Primary KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            <div className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>{t('dashboard.kpis.revenue')}</span>
                <TrendingUp className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
              </div>
              <MoneyText
                value={fmtMoney(analytics.revenue)}
                size="kpi"
                className="mt-2 text-slate-900 dark:text-slate-100"
              />
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular break-words">
                {t('reports.cashInflows')}: {fmtMoney(analytics.cashCollected)}
              </div>
            </div>

            <div className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>{t('dashboard.kpis.expenses')}</span>
                <ArrowDownRight className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              </div>
              <MoneyText
                value={fmtMoney(analytics.expensesTotal)}
                size="kpi"
                className="mt-2 text-slate-900 dark:text-slate-100"
              />
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular break-words">
                {fmtNum(analytics.filteredExpenses.length)} · {t('reports.cogs')}:{' '}
                {fmtMoney(analytics.cogs)}
              </div>
            </div>

            <div className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>{t('dashboard.kpis.netProfit')}</span>
                <ArrowUpRight
                  className={`w-4 h-4 shrink-0 ${
                    analytics.netProfit >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                />
              </div>
              <MoneyText
                value={fmtMoney(analytics.netProfit)}
                size="kpi"
                className={`mt-2 ${
                  analytics.netProfit >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              />
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular break-words">
                {t('reports.profitMargin')}: {fmtNum(analytics.profitMarginPct)}% ·{' '}
                {t('reports.grossProfit')}: {fmtMoney(analytics.grossProfit)}
              </div>
            </div>

            <div className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>{t('dashboard.kpis.totalSales')}</span>
                <Receipt className="w-4 h-4 text-slate-500 shrink-0" />
              </div>
              <MoneyText
                value={fmtNum(analytics.salesCount)}
                size="kpi"
                className="mt-2 text-slate-900 dark:text-slate-100"
              />
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular break-words">
                {t('reports.grossSales')}: {fmtMoney(avgOrderValue)}
              </div>
            </div>

            <div className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>{t('dashboard.kpis.debts')}</span>
                <Wallet className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              </div>
              <MoneyText
                value={fmtMoney(analytics.outstandingDebts)}
                size="kpi"
                className="mt-2 text-slate-900 dark:text-slate-100"
              />
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular break-words">
                {fmtNum(verifiedWorkspace.sales.filter((s) => s.balanceDue > 0).length)} · {t('reports.debtLedgerTitle')}
              </div>
            </div>

            <div className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>{t('dashboard.kpis.stockValue')}</span>
                <Boxes className="w-4 h-4 text-slate-500 shrink-0" />
              </div>
              <MoneyText
                value={fmtMoney(analytics.stockCostValue)}
                size="kpi"
                className="mt-2 text-slate-900 dark:text-slate-100"
              />
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular break-words">
                {t('inventory.stockRetailTotal')}: {fmtMoney(analytics.stockRetailValue)} ·{' '}
                {fmtNum(analytics.activeProductCount)}
              </div>
            </div>
          </div>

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
                          <span
                            className={`text-xs font-medium ${
                              sale.paymentStatus === 'paid'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : sale.paymentStatus === 'partial'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {t(`sales.${sale.paymentStatus}`)}
                          </span>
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

      <QuickActionsFab />
    </div>
  );
}
