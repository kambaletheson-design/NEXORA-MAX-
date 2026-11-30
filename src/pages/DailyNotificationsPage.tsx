import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BellOff,
  BellRing,
  Bot,
  Calendar,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileBarChart,
  History,
  Info,
  Package,
  RefreshCw,
  Settings,
  Smartphone,
  Sparkles,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  ModuleBarDistributionChart,
  ModuleHeader,
  StatusBadge,
} from '../components/ui/ModuleChrome';
import { getResolvedVapidPublicKey } from '../lib/firebase';
import { formatLiveTimezoneClock } from '../lib/format';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import { removePushToken } from '../services/dailyNotificationService';
import { MoneyText } from '../components/ui/MoneyText';
import {
  DEFAULT_DAILY_NOTIFICATION_TIME,
  severityToPriority,
} from '../../shared/dailyReportCalculator';
import {
  DEFAULT_NOTIFICATION_CATEGORIES,
  type BusinessAlertPriority,
  type BusinessNotificationCategory,
  type NotificationCategoriesConfig,
} from '../types/domain';

type PageTab = 'reports' | 'history' | 'settings';

export function DailyNotificationsPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const {
    activeBusiness,
    fmtMoney,
    fmtNum,
    fmtDate,
    fmtDateTime,
    notificationPreferences,
    dailyReports,
    businessNotifications,
    fcmTokens,
    unreadBusinessNotifCount,
    generatingDailyReport,
    pushPermissionState,
    saveNotificationPreferences,
    generateDailyReportNow,
    markBusinessNotificationRead,
    markAllBusinessNotificationsRead,
    enablePushNotifications,
    disablePushNotifications,
  } = useAuth();

  const urlParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const initialTab = ((): PageTab => {
    const param = urlParams.get('tab');
    if (param === 'history' || param === 'settings' || param === 'reports') return param;
    return 'reports';
  })();

  const [activeTab, setActiveTab] = useState<PageTab>(initialTab);
  const [selectedReportId, setSelectedReportId] = useState<string>(urlParams.get('report') || '');
  const [filterDate, setFilterDate] = useState<string>('');
  const [historyCategoryFilter, setHistoryCategoryFilter] = useState<
    'all' | BusinessNotificationCategory
  >('all');
  const [unreadOnly, setUnreadOnly] = useState(false);

  const [prefSaving, setPrefSaving] = useState(false);
  const [prefSavedNotice, setPrefSavedNotice] = useState(false);
  const [reportSavedNotice, setReportSavedNotice] = useState(false);
  const [pushStatusMsg, setPushStatusMsg] = useState<string | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [liveClock, setLiveClock] = useState<string>(() =>
    formatLiveTimezoneClock(activeBusiness?.timezone || 'UTC', activeBusiness?.numberFormat || 'en-US'),
  );

  useEffect(() => {
    const tabParam = urlParams.get('tab');
    if (tabParam === 'history' || tabParam === 'settings' || tabParam === 'reports') {
      setActiveTab(tabParam);
    }
    const repParam = urlParams.get('report');
    if (repParam) {
      setSelectedReportId(repParam);
      setActiveTab('reports');
    }
  }, [urlParams]);

  useEffect(() => {
    const tz = activeBusiness?.timezone || 'UTC';
    const nf = activeBusiness?.numberFormat || 'en-US';
    setLiveClock(formatLiveTimezoneClock(tz, nf));
    const timer = window.setInterval(() => {
      setLiveClock(formatLiveTimezoneClock(tz, nf));
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [activeBusiness?.timezone, activeBusiness?.numberFormat]);

  const activeReport = useMemo(() => {
    if (dailyReports.length === 0) return null;
    if (filterDate) {
      return dailyReports.find((r) => r.reportDate === filterDate) || null;
    }
    if (selectedReportId) {
      const found = dailyReports.find((r) => r.id === selectedReportId);
      if (found) return found;
    }
    return dailyReports[0];
  }, [dailyReports, selectedReportId, filterDate]);

  const filteredNotifications = useMemo(() => {
    return businessNotifications.filter((n) => {
      if (historyCategoryFilter !== 'all' && n.category !== historyCategoryFilter) return false;
      if (unreadOnly && n.isRead) return false;
      return true;
    });
  }, [businessNotifications, historyCategoryFilter, unreadOnly]);

  const currentPrefs = {
    enabled: notificationPreferences?.enabled ?? true,
    preferredTime: notificationPreferences?.preferredTime || DEFAULT_DAILY_NOTIFICATION_TIME,
    pushEnabled: notificationPreferences?.pushEnabled ?? false,
    categories: notificationPreferences?.categories || DEFAULT_NOTIFICATION_CATEGORIES,
  };

  const [draftEnabled, setDraftEnabled] = useState(currentPrefs.enabled);
  const [draftTime, setDraftTime] = useState(currentPrefs.preferredTime);
  const [draftPush, setDraftPush] = useState(currentPrefs.pushEnabled);
  const [draftCats, setDraftCats] = useState<NotificationCategoriesConfig>(currentPrefs.categories);

  useEffect(() => {
    setDraftEnabled(currentPrefs.enabled);
    setDraftTime(currentPrefs.preferredTime);
    setDraftPush(currentPrefs.pushEnabled);
    setDraftCats(currentPrefs.categories);
  }, [
    notificationPreferences?.enabled,
    notificationPreferences?.preferredTime,
    notificationPreferences?.pushEnabled,
    notificationPreferences?.categories,
  ]);

  const handleSavePrefs = async (next: {
    enabled: boolean;
    preferredTime: string;
    pushEnabled: boolean;
    categories: NotificationCategoriesConfig;
  }) => {
    setPrefSaving(true);
    setActionError(null);
    try {
      await saveNotificationPreferences(next);
      setPrefSavedNotice(true);
      window.setTimeout(() => setPrefSavedNotice(false), 2500);
    } catch (err) {
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setPrefSaving(false);
    }
  };

  const handleGenerateNow = async () => {
    setActionError(null);
    setReportSavedNotice(false);
    try {
      const result = await generateDailyReportNow('manual');
      if (result?.report) {
        setFilterDate('');
        setSelectedReportId(result.report.id);
        setActiveTab('reports');
        setReportSavedNotice(true);
        window.setTimeout(() => setReportSavedNotice(false), 3500);
      }
    } catch (err) {
      setActionError(getFriendlyErrorMessage(err, { context: 'report' }));
    }
  };

  const handleEnablePush = async () => {
    setPushBusy(true);
    setPushStatusMsg(null);
    setActionError(null);
    try {
      const res = await enablePushNotifications();
      setPushStatusMsg(res.message);
      if (res.permission === 'granted') {
        setDraftPush(true);
      }
    } catch (err) {
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    setPushBusy(true);
    setPushStatusMsg(null);
    setActionError(null);
    try {
      await disablePushNotifications();
      setDraftPush(false);
      setPushStatusMsg(t('dailyNotifications.pushDisabledNotice'));
    } catch (err) {
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setPushBusy(false);
    }
  };

  const resolvedVapidKey = getResolvedVapidPublicKey();
  const vapidConfigured = Boolean(resolvedVapidKey);
  const activeTokens = fcmTokens.filter((tok) => tok.enabled);

  if (!activeBusiness) return null;

  return (
    <div className="space-y-6 max-w-6xl overflow-x-hidden">
      <ModuleHeader
        module="reports"
        icon={BellRing}
        title={t('dailyNotifications.title')}
        subtitle={t('dailyNotifications.subtitle')}
        badge={
          unreadBusinessNotifCount > 0 ? (
            <StatusBadge tone="indigo">
              {unreadBusinessNotifCount} {t('notificationCenter.unreadLabel')}
            </StatusBadge>
          ) : undefined
        }
        actions={
          <button
            type="button"
            onClick={() => void handleGenerateNow()}
            disabled={generatingDailyReport}
            className="inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#4F46E5] hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition-colors disabled:opacity-60 shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${generatingDailyReport ? 'animate-spin' : ''}`} />
            <span>
              {generatingDailyReport
                ? t('dailyNotifications.generating')
                : t('dailyNotifications.generateNow')}
            </span>
          </button>
        }
      />

      {actionError && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {reportSavedNotice && (
        <div
          role="status"
          className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{t('dailyNotifications.reportSavedNotice')}</span>
        </div>
      )}

      {/* Top Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          {
            id: 'reports' as PageTab,
            label: t('dailyNotifications.tabs.reports'),
            icon: FileBarChart,
            count: dailyReports.length,
          },
          {
            id: 'history' as PageTab,
            label: t('dailyNotifications.tabs.history'),
            icon: History,
            count: unreadBusinessNotifCount > 0 ? unreadBusinessNotifCount : undefined,
          },
          {
            id: 'settings' as PageTab,
            label: t('dailyNotifications.tabs.settings'),
            icon: Settings,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 min-h-[42px] rounded-lg border text-xs font-semibold transition-colors ${
                isActive
                  ? 'bg-[#4F46E5] text-white border-[#4F46E5] shadow-xs'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-indigo-50/40 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && tab.count > 0 && (
                <span
                  className={`font-mono-tabular text-[11px] px-1.5 py-0.5 rounded ${
                    isActive
                      ? 'bg-white/20 text-white'
                      : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: DAILY REPORTS */}
      {activeTab === 'reports' && (
        <div className="space-y-6">
          {dailyReports.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-10 text-center space-y-4">
              <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-[#6366F1] dark:text-indigo-400 flex items-center justify-center mx-auto">
                <Bot className="w-6 h-6" />
              </div>
              <div className="max-w-md mx-auto space-y-1.5">
                <h2 className="text-base font-display font-semibold text-[#101B35] dark:text-slate-100">
                  {t('dailyNotifications.noReportsTitle')}
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {t('dailyNotifications.noReportsBody')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleGenerateNow()}
                disabled={generatingDailyReport}
                className="inline-flex items-center gap-2 px-5 min-h-[44px] rounded-xl bg-[#4F46E5] hover:bg-indigo-700 text-white text-sm font-semibold shadow-xs"
              >
                <Sparkles className="w-4 h-4" />
                <span>{t('dailyNotifications.generateNow')}</span>
              </button>
            </div>
          ) : !activeReport ? (
            <div className="space-y-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#6366F1] dark:text-indigo-400 shrink-0" />
                  <label
                    htmlFor="report-date-filter"
                    className="text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    {t('dailyNotifications.filterByDate')}:
                  </label>
                  <input
                    id="report-date-filter"
                    type="date"
                    value={filterDate}
                    onChange={(e) => setFilterDate(e.target.value)}
                    className="px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#6366F1]/30 focus:border-[#6366F1]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setFilterDate('')}
                  className="px-3.5 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:bg-indigo-50/50 dark:hover:bg-slate-800"
                >
                  {t('dailyNotifications.clearDateFilter')}
                </button>
              </div>
              <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-10 text-center space-y-4">
                <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-[#6366F1] dark:text-indigo-400 flex items-center justify-center mx-auto">
                  <Calendar className="w-6 h-6" />
                </div>
                <div className="max-w-md mx-auto space-y-1.5">
                  <h2 className="text-base font-display font-semibold text-[#101B35] dark:text-slate-100">
                    {t('dailyNotifications.noReportForDate')}
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {t('dailyNotifications.noReportForDateBody')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setFilterDate('')}
                    className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {t('dailyNotifications.clearDateFilter')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleGenerateNow()}
                    disabled={generatingDailyReport}
                    className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#4F46E5] hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>{t('dailyNotifications.generateNow')}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Report Date, Period & Selector */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2.5 text-sm">
                    <Clock className="w-4 h-4 text-[#6366F1] dark:text-indigo-400 shrink-0" />
                    <span className="font-semibold text-[#101B35] dark:text-slate-100">
                      {activeReport.aiInsights.headline}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular ps-6">
                    <span>
                      {t('dailyNotifications.reportDateLabel')}: {fmtDate(activeReport.reportDate)}
                    </span>
                    <span>
                      {t('dailyNotifications.reportPeriodLabel')}:{' '}
                      {activeReport.reportPeriod || fmtDate(activeReport.reportDate)}
                    </span>
                    <span>{activeReport.timezone}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <label
                    htmlFor="report-date-filter"
                    className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0"
                  >
                    {t('dailyNotifications.filterByDate')}:
                  </label>
                  <input
                    id="report-date-filter"
                    type="date"
                    value={filterDate}
                    onChange={(e) => setFilterDate(e.target.value)}
                    className="px-2.5 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#6366F1]/30 focus:border-[#6366F1]"
                  />
                  <label
                    htmlFor="report-select"
                    className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0"
                  >
                    {t('dailyNotifications.selectReport')}:
                  </label>
                  <select
                    id="report-select"
                    value={activeReport.id}
                    onChange={(e) => {
                      setFilterDate('');
                      setSelectedReportId(e.target.value);
                    }}
                    className="px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#6366F1]/30 focus:border-[#6366F1]"
                  >
                    {dailyReports.map((r) => (
                      <option key={r.id} value={r.id}>
                        {fmtDate(r.reportDate)} · {fmtMoney(r.totalDailySales, r.currency)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* 6 Business Performance Summary KPIs (Today vs Prev Day, Debts, Stock Value & Units) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-4 space-y-1.5 nx-card-hover hover:border-emerald-300 dark:hover:border-emerald-700">
                  <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    {t('dailyNotifications.kpis.dailySales')}
                  </div>
                  <MoneyText
                    value={fmtMoney(activeReport.totalDailySales, activeReport.currency)}
                    size="kpi"
                    className="text-[#101B35] dark:text-slate-100"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      {t('dailyNotifications.kpis.invoicesCount', { count: activeReport.salesCount })}
                    </span>
                    {activeReport.previousDaySummary && (
                      <span className="font-mono-tabular break-words">
                        {t('dailyNotifications.kpis.vsPreviousDay', {
                          date: fmtDate(activeReport.previousDaySummary.reportDate),
                        })}
                        : {fmtMoney(activeReport.previousDaySummary.totalSales, activeReport.currency)}
                        {activeReport.previousDaySummary.salesChangePct !== null && (
                          <span
                            className={`ms-1 font-semibold ${
                              activeReport.previousDaySummary.salesChangePct >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            ({activeReport.previousDaySummary.salesChangePct > 0 ? '+' : ''}
                            {activeReport.previousDaySummary.salesChangePct}%)
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                </div>

                <div className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-4 space-y-1.5 nx-card-hover hover:border-violet-300 dark:hover:border-violet-700">
                  <div className="text-xs font-semibold text-violet-700 dark:text-violet-400">
                    {t('dailyNotifications.kpis.dailyExpenses')}
                  </div>
                  <MoneyText
                    value={fmtMoney(activeReport.totalDailyExpenses, activeReport.currency)}
                    size="kpi"
                    className="text-[#101B35] dark:text-slate-100"
                  />
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1">
                      <span>
                        {t('dailyNotifications.kpis.expensesCount', {
                          count: activeReport.expensesCount,
                        })}
                      </span>
                      {activeReport.expenseChangePct !== 0 && (
                        <span
                          className={`font-mono-tabular inline-flex items-center ${
                            activeReport.expenseChangePct > 0
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {activeReport.expenseChangePct > 0 ? (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowDownRight className="w-3.5 h-3.5" />
                          )}
                          {activeReport.expenseChangePct > 0 ? '+' : ''}
                          {activeReport.expenseChangePct}%
                        </span>
                      )}
                    </span>
                    {activeReport.previousDaySummary && (
                      <span className="font-mono-tabular break-words">
                        {t('dailyNotifications.kpis.vsPreviousDay', {
                          date: fmtDate(activeReport.previousDaySummary.reportDate),
                        })}
                        : {fmtMoney(activeReport.previousDaySummary.totalExpenses, activeReport.currency)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-4 space-y-1.5 nx-card-hover hover:border-indigo-300 dark:hover:border-indigo-700">
                  <div className="text-xs font-semibold text-indigo-700 dark:text-indigo-400">
                    {t('dailyNotifications.kpis.dailyProfitLoss')}
                  </div>
                  <MoneyText
                    value={fmtMoney(activeReport.dailyProfitOrLoss, activeReport.currency)}
                    size="kpi"
                    className={
                      activeReport.dailyProfitOrLoss >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular break-words">
                    <span>COGS {fmtMoney(activeReport.dailyCogs, activeReport.currency)}</span>
                    {activeReport.previousDaySummary && (
                      <span>
                        {t('dailyNotifications.kpis.vsPreviousDay', {
                          date: fmtDate(activeReport.previousDaySummary.reportDate),
                        })}
                        : {fmtMoney(activeReport.previousDaySummary.profitOrLoss, activeReport.currency)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-4 space-y-1.5 nx-card-hover hover:border-amber-300 dark:hover:border-amber-700">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                      {t('dailyNotifications.kpis.outstandingDebts')}
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate('/reports?section=debts')}
                      className="text-[11px] font-semibold text-[#4F46E5] dark:text-indigo-400 hover:underline inline-flex items-center gap-1 shrink-0"
                    >
                      <span>{t('dailyNotifications.debtAlertsSection.openDebtBtn')}</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                  <MoneyText
                    value={fmtMoney(activeReport.outstandingDebts, activeReport.currency)}
                    size="kpi"
                    className={
                      (activeReport.debtSummary?.overdueCount ?? 0) +
                        (activeReport.debtSummary?.dueTodayCount ?? 0) >
                      0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-[#101B35] dark:text-slate-100'
                    }
                  />
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {t('dailyNotifications.kpis.debtOpenSummary', {
                      count: activeReport.unpaidSalesCount,
                      urgent:
                        (activeReport.debtSummary?.overdueCount ?? 0) +
                        (activeReport.debtSummary?.dueTodayCount ?? 0),
                    })}
                  </div>
                </div>

                <div className="min-w-0 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-4 space-y-1.5 nx-card-hover hover:border-blue-300 dark:hover:border-blue-700">
                  <div className="text-xs font-semibold text-[#2563EB] dark:text-blue-400">
                    {t('dailyNotifications.kpis.stockValue')}
                  </div>
                  {activeReport.hasReliableStockCostData &&
                  activeReport.availableStockValue !== null &&
                  activeReport.availableStockValue !== undefined ? (
                    <>
                      <MoneyText
                        value={fmtMoney(activeReport.availableStockValue, activeReport.currency)}
                        size="kpi"
                        className="text-[#101B35] dark:text-slate-100"
                      />
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                        {t('dailyNotifications.kpis.stockValueCoverage', {
                          costed: activeReport.productsWithCostCount ?? 0,
                          total: activeReport.activeProductCount,
                        })}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-base font-display font-semibold text-slate-500 dark:text-slate-400 pt-1">
                        {t('dailyNotifications.kpis.stockValueUnavailable')}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {t('dailyNotifications.kpis.activeProducts', {
                          count: activeReport.activeProductCount,
                        })}
                      </div>
                    </>
                  )}
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-4 space-y-1.5 nx-card-hover hover:border-blue-300 dark:hover:border-blue-700">
                  <div className="text-xs font-semibold text-[#2563EB] dark:text-blue-400">
                    {t('dailyNotifications.kpis.remainingStock')}
                  </div>
                  <div className="text-2xl font-display font-bold font-mono-tabular text-[#101B35] dark:text-slate-100">
                    {fmtNum(activeReport.totalRemainingStockUnits)}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
                    <span>
                      {t('dailyNotifications.kpis.activeProducts', {
                        count: activeReport.activeProductCount,
                      })}
                    </span>
                    {activeReport.outOfStockCount > 0 && (
                      <span className="font-mono-tabular font-semibold text-rose-600 dark:text-rose-400">
                        {activeReport.outOfStockCount} {t('inventory.outOfStock')}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* AI Business Advice & Verified Ledger Analysis */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#06B6D4] to-[#079B87] text-white flex items-center justify-center shrink-0">
                      <Bot className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-display font-bold text-[#101B35] dark:text-slate-100">
                        {t('dailyNotifications.aiAssistantTitle')}
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t('dailyNotifications.groundedBadge')} · {activeReport.model}
                      </p>
                    </div>
                  </div>
                  <StatusBadge tone="indigo" className="font-mono-tabular">
                    {activeReport.reportPeriod || fmtDate(activeReport.reportDate)}
                  </StatusBadge>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="text-xs font-semibold text-teal-700 dark:text-teal-400 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{t('dailyNotifications.dailyInsightLabel')}</span>
                    </div>
                    <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                      {activeReport.aiInsights.dailyInsight}
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>{t('dailyNotifications.salesAnalysisLabel')}</span>
                    </div>
                    <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                      {activeReport.aiInsights.salesAnalysis}
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      <span>{t('dailyNotifications.expenseAnalysisLabel')}</span>
                    </div>
                    <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                      {activeReport.aiInsights.expenseAnalysis}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {t('dailyNotifications.stockRecsLabel')}
                    </h3>
                    <ul className="space-y-2 text-sm text-slate-700 dark:text-slate-200">
                      {activeReport.aiInsights.stockRecommendations.map((rec, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <Package className="w-4 h-4 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
                          <span>{rec}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {t('dailyNotifications.suggestionsLabel')}
                    </h3>
                    <ul className="space-y-2 text-sm text-slate-700 dark:text-slate-200">
                      {activeReport.aiInsights.suggestions.map((sug, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                          <span>{sug}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>

              {/* Customer Debt Alerts Panel */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Wallet className="w-4 h-4 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
                    <div>
                      <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                        {t('dailyNotifications.debtAlertsSection.title')}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {t('dailyNotifications.debtAlertsSection.subtitle')}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => navigate('/reports?section=debts')}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 self-start sm:self-center"
                  >
                    <span>{t('dailyNotifications.debtAlertsSection.openDebtBtn')}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                  <div className="p-3.5 min-w-0">
                    <div className="text-[11px] font-medium text-rose-700 dark:text-rose-400">
                      {t('dailyNotifications.debtAlertsSection.overdueLabel')}
                    </div>
                    <MoneyText
                      value={fmtMoney(activeReport.debtSummary?.overdueAmount ?? 0, activeReport.currency)}
                      size="card"
                      className="mt-1 text-slate-900 dark:text-slate-100"
                    />
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                      {t('dailyNotifications.kpis.invoicesCount', {
                        count: activeReport.debtSummary?.overdueCount ?? 0,
                      })}
                    </div>
                  </div>

                  <div className="p-3.5 min-w-0">
                    <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                      {t('dailyNotifications.debtAlertsSection.dueTodayLabel')}
                    </div>
                    <MoneyText
                      value={fmtMoney(activeReport.debtSummary?.dueTodayAmount ?? 0, activeReport.currency)}
                      size="card"
                      className="mt-1 text-slate-900 dark:text-slate-100"
                    />
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                      {t('dailyNotifications.kpis.invoicesCount', {
                        count: activeReport.debtSummary?.dueTodayCount ?? 0,
                      })}
                    </div>
                  </div>

                  <div className="p-3.5 min-w-0">
                    <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      {t('dailyNotifications.debtAlertsSection.approachingLabel')}
                    </div>
                    <MoneyText
                      value={fmtMoney(activeReport.debtSummary?.approachingAmount ?? 0, activeReport.currency)}
                      size="card"
                      className="mt-1 text-slate-900 dark:text-slate-100"
                    />
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                      {t('dailyNotifications.kpis.invoicesCount', {
                        count: activeReport.debtSummary?.approachingCount ?? 0,
                      })}
                    </div>
                  </div>

                  <div className="p-3.5 min-w-0">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {t('dailyNotifications.debtAlertsSection.noDueDateLabel')}
                    </div>
                    <MoneyText
                      value={fmtMoney(activeReport.debtSummary?.noDueDateAmount ?? 0, activeReport.currency)}
                      size="card"
                      className="mt-1 text-slate-900 dark:text-slate-100"
                    />
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                      {t('dailyNotifications.kpis.invoicesCount', {
                        count: activeReport.debtSummary?.noDueDateCount ?? 0,
                      })}
                    </div>
                  </div>
                </div>

                {!activeReport.debtSummary || activeReport.debtSummary.alerts.length === 0 ? (
                  <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                    {activeReport.outstandingDebts > 0
                      ? `${t('dailyNotifications.kpis.outstandingDebts')}: ${fmtMoney(activeReport.outstandingDebts, activeReport.currency)} (${t('dailyNotifications.kpis.invoicesCount', { count: activeReport.unpaidSalesCount })})`
                      : t('dailyNotifications.debtAlertsSection.noDebts')}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {activeReport.debtSummary.alerts.slice(0, 12).map((debt) => {
                      const priClass =
                        debt.priority === 'high'
                          ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                          : debt.priority === 'medium'
                            ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';

                      const statusText =
                        debt.status === 'overdue'
                          ? t('dailyNotifications.debtAlertsSection.daysOverdue', { count: debt.daysDelta })
                          : debt.status === 'due_today'
                            ? t('dailyNotifications.debtAlertsSection.dueTodayLabel')
                            : debt.status === 'approaching'
                              ? t('dailyNotifications.debtAlertsSection.daysUntilDue', {
                                  count: Math.abs(debt.daysDelta),
                                })
                              : t('dailyNotifications.debtAlertsSection.daysOpen', {
                                  count: debt.daysDelta,
                                });

                      return (
                        <div
                          key={debt.saleId}
                          className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase tracking-wide ${priClass}`}
                              >
                                {t(`dailyNotifications.priorityLabels.${debt.priority}`)}
                              </span>
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                {debt.customerName}
                              </span>
                              {debt.customerPhone && (
                                <span className="text-slate-500 dark:text-slate-400 font-mono-tabular">
                                  {debt.customerPhone}
                                </span>
                              )}
                              <span className="text-slate-400 dark:text-slate-500 font-mono">
                                {debt.invoiceNumber}
                              </span>
                              <span className="font-mono-tabular text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                · {statusText}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300">
                              {debt.recommendedAction}
                            </p>
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                            <div className="text-end">
                              <div className="text-sm font-display font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
                                {fmtMoney(debt.amountDue, activeReport.currency)}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                                {debt.dueDate
                                  ? fmtDate(debt.dueDate)
                                  : t('dailyNotifications.debtAlertsSection.notSet')}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                navigate(`/sales?search=${encodeURIComponent(debt.invoiceNumber)}`)
                              }
                              aria-label={t('dailyNotifications.openRecord')}
                              title={t('dailyNotifications.openRecord')}
                              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Smart Stock Forecasting Panel */}
              {activeReport.stockForecasts && activeReport.stockForecasts.length > 0 && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <Package className="w-4 h-4 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
                      <div>
                        <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                          {t('dailyNotifications.stockForecastSection.title')}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {t('dailyNotifications.stockForecastSection.subtitle')}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => navigate('/inventory')}
                      className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 self-start sm:self-center"
                    >
                      <span>{t('dailyNotifications.stockForecastSection.manageStockBtn')}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="text-start px-5 py-3 font-medium">
                            {t('dailyNotifications.productCol')}
                          </th>
                          <th className="text-end px-4 py-3 font-medium">
                            {t('dailyNotifications.remainingStockCol')}
                          </th>
                          <th className="text-end px-4 py-3 font-medium">
                            {t('dailyNotifications.stockForecastSection.demandRateCol')}
                          </th>
                          <th className="text-end px-4 py-3 font-medium">
                            {t('dailyNotifications.stockForecastSection.estDaysLeftCol')}
                          </th>
                          <th className="text-end px-5 py-3 font-medium">
                            {t('dailyNotifications.stockForecastSection.restockCol')}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {activeReport.stockForecasts.slice(0, 15).map((item) => {
                          const priClass =
                            item.priority === 'high'
                              ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                              : item.priority === 'medium'
                                ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';

                          return (
                            <tr key={item.productId}>
                              <td className="px-5 py-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase tracking-wide ${priClass}`}
                                  >
                                    {t(`dailyNotifications.priorityLabels.${item.priority}`)}
                                  </span>
                                  <span className="font-medium text-slate-900 dark:text-slate-100">
                                    {item.name}
                                  </span>
                                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                    · {t(`dailyNotifications.stockForecastSection.statusLabels.${item.status}`)}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                  <span className="font-mono">{item.sku}</span> · {item.note}
                                </div>
                              </td>
                              <td className="px-4 py-3 text-end font-mono-tabular whitespace-nowrap">
                                <div className="font-semibold text-slate-900 dark:text-slate-100">
                                  {fmtNum(item.currentStock)} {item.unit}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  min {fmtNum(item.minStockLevel)}
                                </div>
                              </td>
                              <td className="px-4 py-3 text-end font-mono-tabular whitespace-nowrap">
                                <div>
                                  {fmtNum(item.unitsSold30d)} {item.unit}
                                </div>
                                {item.avgDailyUnitsSold !== null && (
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {item.avgDailyUnitsSold}/d
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3 text-end font-mono-tabular whitespace-nowrap">
                                {item.estimatedDaysRemaining !== null ? (
                                  <span
                                    className={`font-semibold ${
                                      item.estimatedDaysRemaining <= 3
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : item.estimatedDaysRemaining <= 7
                                          ? 'text-amber-600 dark:text-amber-400'
                                          : 'text-slate-700 dark:text-slate-200'
                                    }`}
                                  >
                                    ~{fmtNum(item.estimatedDaysRemaining)}d
                                  </span>
                                ) : (
                                  <span className="text-[11px] font-sans text-slate-400 dark:text-slate-500">
                                    {t('dailyNotifications.stockForecastSection.insufficientHistory')}
                                  </span>
                                )}
                              </td>
                              <td className="px-5 py-3 text-end font-mono-tabular whitespace-nowrap">
                                {item.suggestedRestockQty !== null && item.suggestedRestockQty > 0 ? (
                                  <span className="font-semibold text-teal-700 dark:text-teal-400">
                                    +{fmtNum(item.suggestedRestockQty)} {item.unit}
                                  </span>
                                ) : (
                                  <span className="text-slate-400 dark:text-slate-500">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Slow-moving stock sub-panel */}
                  <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                      {t('dailyNotifications.stockForecastSection.slowMoversTitle')}
                    </div>
                    {activeReport.stockForecastSummary &&
                    !activeReport.stockForecastSummary.hasSufficientHistoryForSlowMovers ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t('dailyNotifications.stockForecastSection.slowMoversInsufficient')}
                      </p>
                    ) : activeReport.slowMovingProducts && activeReport.slowMovingProducts.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {activeReport.slowMovingProducts.slice(0, 8).map((slow) => (
                          <div
                            key={slow.productId}
                            className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs flex items-center gap-2"
                          >
                            <span className="font-medium text-slate-800 dark:text-slate-100">
                              {slow.name}
                            </span>
                            <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
                              {fmtNum(slow.unitsSold30d)} / 30d · {fmtNum(slow.currentStock)} {slow.unit}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t('dailyNotifications.noLowStock')}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Products Sold & Stock + Important Changes */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Products Sold Table */}
                <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                      {t('dailyNotifications.productsSoldTitle', {
                        date: fmtDate(activeReport.reportDate),
                      })}
                    </h3>
                  </div>

                  {activeReport.productsSold.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      {t('dailyNotifications.noProductsSold')}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400">
                          <tr>
                            <th className="text-start px-5 py-3 font-medium">
                              {t('dailyNotifications.productCol')}
                            </th>
                            <th className="text-end px-4 py-3 font-medium">
                              {t('dailyNotifications.unitsSoldCol')}
                            </th>
                            <th className="text-end px-4 py-3 font-medium">
                              {t('dailyNotifications.revenueCol')}
                            </th>
                            <th className="text-end px-5 py-3 font-medium">
                              {t('dailyNotifications.remainingStockCol')}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                          {activeReport.productsSold.map((item) => (
                            <tr key={item.productId}>
                              <td className="px-5 py-3">
                                <div className="font-medium text-slate-900 dark:text-slate-100">
                                  {item.name}
                                </div>
                                <div className="text-xs text-slate-500 font-mono">{item.sku}</div>
                              </td>
                              <td className="px-4 py-3 text-end font-mono-tabular">
                                {fmtNum(item.unitsSold)} {item.unit}
                              </td>
                              <td className="px-4 py-3 text-end font-mono-tabular font-medium">
                                {fmtMoney(item.revenue, activeReport.currency)}
                              </td>
                              <td className="px-5 py-3 text-end font-mono-tabular text-slate-600 dark:text-slate-300">
                                {fmtNum(item.remainingStock)} {item.unit}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Watchlist & Important Changes */}
                <div className="space-y-4">
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                    <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                      {t('dailyNotifications.importantChangesTitle')}
                    </h3>
                    <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
                      {activeReport.importantChanges.map((change, idx) => (
                        <li key={idx} className="flex items-start gap-2 leading-relaxed">
                          <Info className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                          <span>{change}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                        {t('dailyNotifications.lowStockTitle')}
                      </h3>
                      <span className="font-mono-tabular text-xs font-semibold text-amber-600 dark:text-amber-400">
                        {activeReport.lowStockProducts.length}
                      </span>
                    </div>

                    {activeReport.lowStockProducts.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t('dailyNotifications.noLowStock')}
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200 dark:divide-slate-800">
                        {activeReport.lowStockProducts.slice(0, 8).map((p) => (
                          <div
                            key={p.productId}
                            className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                {p.name}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono">{p.sku}</div>
                            </div>
                            <div
                              className={`font-mono-tabular font-semibold shrink-0 ${
                                p.quantity <= 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {fmtNum(p.quantity)} / {fmtNum(p.minStockLevel)} {p.unit}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2: NOTIFICATION HISTORY */}
      {activeTab === 'history' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-display font-semibold text-slate-900 dark:text-slate-100">
                {t('dailyNotifications.historyTitle')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t('dailyNotifications.historySubtitle')}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={historyCategoryFilter}
                onChange={(e) =>
                  setHistoryCategoryFilter(e.target.value as 'all' | BusinessNotificationCategory)
                }
                className="px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium"
              >
                <option value="all">{t('dailyNotifications.allCategories')}</option>
                <option value="daily_summary">
                  {t('dailyNotifications.categoryLabels.daily_summary')}
                </option>
                <option value="sales_report">
                  {t('dailyNotifications.categoryLabels.sales_report')}
                </option>
                <option value="low_stock">
                  {t('dailyNotifications.categoryLabels.low_stock')}
                </option>
                <option value="stock_forecast">
                  {t('dailyNotifications.categoryLabels.stock_forecast')}
                </option>
                <option value="expense_alert">
                  {t('dailyNotifications.categoryLabels.expense_alert')}
                </option>
                <option value="payment_alert">
                  {t('dailyNotifications.categoryLabels.payment_alert')}
                </option>
                <option value="debt_alert">
                  {t('dailyNotifications.categoryLabels.debt_alert')}
                </option>
                <option value="shipment_update">
                  {t('dailyNotifications.categoryLabels.shipment_update')}
                </option>
              </select>

              <label className="inline-flex items-center gap-2 px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={unreadOnly}
                  onChange={(e) => setUnreadOnly(e.target.checked)}
                  className="rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                />
                <span>{t('dailyNotifications.unreadOnly')}</span>
              </label>

              {unreadBusinessNotifCount > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllBusinessNotificationsRead()}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>{t('notificationCenter.markAllRead')}</span>
                </button>
              )}
            </div>
          </div>

          {filteredNotifications.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Bell className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t('dailyNotifications.emptyHistory')}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {filteredNotifications.map((notif) => {
                const priority: BusinessAlertPriority =
                  notif.priority ?? severityToPriority(notif.severity);
                const priorityBadgeClass =
                  priority === 'high'
                    ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                    : priority === 'medium'
                      ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';

                return (
                    <div
                      key={notif.id}
                      className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                        notif.isRead
                          ? 'bg-white dark:bg-slate-900'
                          : 'bg-indigo-50/45 dark:bg-indigo-950/20'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (!notif.isRead) {
                            void markBusinessNotificationRead(notif);
                          }
                          navigate(
                            notif.reportId
                              ? `/notifications?tab=reports&report=${notif.reportId}`
                              : notif.route || '/notifications',
                          );
                        }}
                        className="flex-1 text-start flex items-start gap-3 min-w-0"
                      >
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                            priority === 'high'
                              ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400'
                              : priority === 'medium'
                                ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400'
                                : 'bg-indigo-50 dark:bg-indigo-950/50 text-[#6366F1] dark:text-indigo-400'
                          }`}
                        >
                          <BellRing className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase tracking-wide ${priorityBadgeClass}`}
                            >
                              {t(`dailyNotifications.priorityLabels.${priority}`)}
                            </span>
                            <span className="font-semibold text-[#101B35] dark:text-slate-100 text-sm">
                              {notif.title}
                            </span>
                            {!notif.isRead && (
                              <span className="text-[11px] font-semibold text-[#4F46E5] dark:text-indigo-400">
                                · {t('notificationCenter.unreadLabel')}
                              </span>
                            )}
                          </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {notif.message}
                        </p>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                          <span>{t(`dailyNotifications.categoryLabels.${notif.category}`)}</span>
                          <span>
                            · {notif.reportPeriod || fmtDate(notif.reportDate)}
                          </span>
                          {Boolean(notif.updatedAt || notif.createdAt) && (
                            <span>· {fmtDateTime(notif.updatedAt || notif.createdAt)}</span>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                      {notif.route && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!notif.isRead) {
                              void markBusinessNotificationRead(notif);
                            }
                            navigate(notif.route);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <span>{t('dailyNotifications.openRecord')}</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {!notif.isRead && (
                        <button
                          type="button"
                          onClick={() => void markBusinessNotificationRead(notif)}
                          className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{t('notificationCenter.markRead')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SETTINGS & PUSH */}
      {activeTab === 'settings' && (
        <div className="space-y-6">
          {/* Schedule & Categories */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h2 className="text-base font-display font-semibold text-slate-900 dark:text-slate-100">
                  {t('dailyNotifications.settingsTitle')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('dailyNotifications.settingsSubtitle')}
                </p>
              </div>
              {prefSavedNotice && (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t('dailyNotifications.savedPrefsToast')}</span>
                </span>
              )}
            </div>

            {/* Master Enable Switch */}
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {t('dailyNotifications.enableMaster')}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('dailyNotifications.enableMasterDesc')}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draftEnabled}
                disabled={prefSaving}
                onClick={() => {
                  const nextVal = !draftEnabled;
                  setDraftEnabled(nextVal);
                  void handleSavePrefs({
                    enabled: nextVal,
                    preferredTime: draftTime,
                    pushEnabled: draftPush,
                    categories: draftCats,
                  });
                }}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1] disabled:opacity-50 ${
                  draftEnabled ? 'bg-[#4F46E5]' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                    draftEnabled
                      ? 'translate-x-5 rtl:-translate-x-5'
                      : 'translate-x-0.5 rtl:-translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            {/* Preferred Time */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="min-w-0">
                <label
                  htmlFor="preferred-notif-time"
                  className="text-sm font-medium text-slate-900 dark:text-slate-100 block"
                >
                  {t('dailyNotifications.preferredTime')}
                </label>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('dailyNotifications.preferredTimeDesc', {
                    tz: activeBusiness.timezone || 'UTC',
                    clock: liveClock,
                  })}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <input
                  id="preferred-notif-time"
                  type="time"
                  value={draftTime}
                  onChange={(e) => setDraftTime(e.target.value)}
                  className="px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#6366F1]/30 focus:border-[#6366F1]"
                />
                <button
                  type="button"
                  disabled={prefSaving}
                  onClick={() =>
                    void handleSavePrefs({
                      enabled: draftEnabled,
                      preferredTime: draftTime,
                      pushEnabled: draftPush,
                      categories: draftCats,
                    })
                  }
                  className="px-4 min-h-[44px] rounded-lg bg-[#4F46E5] hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {t('common.save')}
                </button>
              </div>
            </div>

            {/* Category Toggles */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('dailyNotifications.categoriesHeading')}
              </h3>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {(
                  [
                    {
                      key: 'dailySummary',
                      label: t('dailyNotifications.catDailySummary'),
                      desc: t('dailyNotifications.catDailySummaryDesc'),
                    },
                    {
                      key: 'salesReports',
                      label: t('dailyNotifications.catSalesReports'),
                      desc: t('dailyNotifications.catSalesReportsDesc'),
                    },
                    {
                      key: 'lowStock',
                      label: t('dailyNotifications.catLowStock'),
                      desc: t('dailyNotifications.catLowStockDesc'),
                    },
                    {
                      key: 'expenseAlerts',
                      label: t('dailyNotifications.catExpenseAlerts'),
                      desc: t('dailyNotifications.catExpenseAlertsDesc'),
                    },
                    {
                      key: 'payments',
                      label: t('dailyNotifications.catPayments'),
                      desc: t('dailyNotifications.catPaymentsDesc'),
                    },
                  ] as Array<{
                    key: keyof NotificationCategoriesConfig;
                    label: string;
                    desc: string;
                  }>
                ).map((cat) => {
                  const checked = draftCats[cat.key];
                  return (
                    <div
                      key={cat.key}
                      className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                          {cat.label}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {cat.desc}
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={checked}
                        disabled={prefSaving}
                        onClick={() => {
                          const nextCats = { ...draftCats, [cat.key]: !checked };
                          setDraftCats(nextCats);
                          void handleSavePrefs({
                            enabled: draftEnabled,
                            preferredTime: draftTime,
                            pushEnabled: draftPush,
                            categories: nextCats,
                          });
                        }}
                        className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1] disabled:opacity-50 ${
                          checked ? 'bg-[#4F46E5]' : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                            checked
                              ? 'translate-x-5 rtl:-translate-x-5'
                              : 'translate-x-0.5 rtl:-translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Push Notifications (FCM) */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-[#6366F1] dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-display font-semibold text-slate-900 dark:text-slate-100">
                    {t('dailyNotifications.pushTitle')}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-2xl">
                    {t('dailyNotifications.pushSubtitle')}
                  </p>
                </div>
              </div>

              <div className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                {t('dailyNotifications.permissionStatus')}:{' '}
                <span className="font-semibold text-slate-900 dark:text-slate-100 uppercase">
                  {pushPermissionState}
                </span>
              </div>
            </div>

            {pushStatusMsg && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200">
                {pushStatusMsg}
              </div>
            )}

            {!vapidConfigured && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200">
                {t('dailyNotifications.vapidHint')}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              {!draftPush || pushPermissionState !== 'granted' ? (
                <button
                  type="button"
                  onClick={() => void handleEnablePush()}
                  disabled={pushBusy || pushPermissionState === 'unsupported'}
                  className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-[#4F46E5] hover:bg-indigo-700 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  <BellRing className="w-4 h-4" />
                  <span>{t('dailyNotifications.enablePushBtn')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleDisablePush()}
                  disabled={pushBusy}
                  className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <BellOff className="w-4 h-4" />
                  <span>{t('dailyNotifications.disablePushBtn')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleGenerateNow()}
                disabled={generatingDailyReport}
                className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`w-4 h-4 ${generatingDailyReport ? 'animate-spin' : ''}`} />
                <span>{t('dailyNotifications.sendTestBtn')}</span>
              </button>
            </div>

            {activeTokens.length > 0 && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  {t('dailyNotifications.activeDevices')} ({activeTokens.length})
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {activeTokens.map((tok) => (
                    <div
                      key={tok.id}
                      className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs flex items-center justify-between gap-2"
                    >
                      <span className="truncate font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {tok.platform} · {tok.token.slice(0, 16)}…
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                          {t('dailyNotifications.deviceActiveLabel')}
                        </span>
                        <button
                          type="button"
                          onClick={() => void removePushToken(tok.id)}
                          className="text-[11px] text-rose-600 dark:text-rose-400 hover:underline"
                        >
                          {t('dailyNotifications.deviceRemoveLabel')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
