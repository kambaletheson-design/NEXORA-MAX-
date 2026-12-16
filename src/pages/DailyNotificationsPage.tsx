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
  Building2,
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
  Search,
  Settings,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Trash2,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  ModuleHeader,
  StatusBadge,
} from '../components/ui/ModuleChrome';
import { CurrencyInput } from '../components/ui/CurrencyInput';
import { MoneyText } from '../components/ui/MoneyText';
import { ChromeSiteSettingsButton } from '../components/notifications/ChromeSiteSettingsButton';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db, getResolvedVapidPublicKey } from '../lib/firebase';
import { formatLiveTimezoneClock, MAX_FINANCIAL_AMOUNT } from '../lib/format';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import {
  getPushEnvironmentDiagnostics,
  removePushToken,
  type PushEnvironmentDiagnostics,
} from '../services/dailyNotificationService';
import {
  fetchAllBusinessesSmartAlertsPortfolio,
  requestSmartAlertAiAdvice,
  type SmartAlertAiAdviceResult,
} from '../services/smartAlertsService';
import {
  DEFAULT_DAILY_NOTIFICATION_TIME,
} from '../../shared/dailyReportCalculator';
import {
  DEFAULT_TIMEZONE,
  resolveAccuratePushStatus,
} from '../../shared/pushNotificationEngine';
import { groupNotificationsByDate } from '../../shared/notificationGrouping';
import {
  classifySimpleAlertGroup,
  DEFAULT_EXPIRY_ALERT_DAYS,
  DEFAULT_PAYMENT_REMINDER_DAYS,
  DEFAULT_SALES_DROP_THRESHOLD_PCT,
  normalizeSmartAlertCategory,
} from '../../shared/smartAlertsEngine';
import {
  DEFAULT_NOTIFICATION_CATEGORIES,
  type BusinessAlertPriority,
  type BusinessNotification,
  type BusinessNotificationCategory,
  type BusinessNotificationSeverity,
  type BusinessNotificationStatus,
  type MultiBusinessSmartAlertPortfolio,
  type NotificationCategoriesConfig,
  type SimpleAlertCategory,
  type SmartAlertCategory,
} from '../types/domain';

type PageTab = 'alerts' | 'all_businesses' | 'debts' | 'reports' | 'history' | 'settings';

const SMART_ALERT_CATEGORIES: readonly SmartAlertCategory[] = [
  'customer_debt',
  'payable_debt',
  'low_stock',
  'sales_performance',
  'expense_budget',
  'expiring_stock',
  'upcoming_payment',
  'business_report',
  'key_activity',
];

const SIMPLE_MAIN_GROUPS: readonly SimpleAlertCategory[] = [
  'attention',
  'reminder',
  'update',
];

const SIMPLE_GROUP_RANK: Record<SimpleAlertCategory, number> = {
  attention: 4,
  reminder: 3,
  update: 2,
  success: 1,
};

function getSimpleGroupVisual(group: SimpleAlertCategory) {
  switch (group) {
    case 'attention':
      return {
        icon: AlertCircle,
        cardBg: 'bg-red-50/75 dark:bg-red-950/30 border-red-200 dark:border-red-900/70',
        activeRing: 'ring-2 ring-red-500 border-red-400 dark:border-red-600',
        iconBox: 'bg-red-100 dark:bg-red-950/70 text-red-600 dark:text-red-400 border-red-200 dark:border-red-800',
        badge: 'bg-red-50 dark:bg-red-950/70 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800',
        countText: 'text-red-700 dark:text-red-300',
      };
    case 'reminder':
      return {
        icon: Clock,
        cardBg: 'bg-orange-50/75 dark:bg-orange-950/30 border-orange-200 dark:border-orange-900/70',
        activeRing: 'ring-2 ring-orange-500 border-orange-400 dark:border-orange-600',
        iconBox: 'bg-orange-100 dark:bg-orange-950/70 text-orange-600 dark:text-orange-400 border-orange-200 dark:border-orange-800',
        badge: 'bg-orange-50 dark:bg-orange-950/70 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-800',
        countText: 'text-orange-700 dark:text-orange-300',
      };
    case 'success':
      return {
        icon: CheckCircle2,
        cardBg: 'bg-emerald-50/75 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/70',
        activeRing: 'ring-2 ring-emerald-500 border-emerald-400 dark:border-emerald-600',
        iconBox: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800',
        badge: 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
        countText: 'text-emerald-700 dark:text-emerald-300',
      };
    case 'update':
    default:
      return {
        icon: Info,
        cardBg: 'bg-sky-50/75 dark:bg-sky-950/30 border-sky-200 dark:border-sky-900/70',
        activeRing: 'ring-2 ring-sky-500 border-sky-400 dark:border-sky-600',
        iconBox: 'bg-sky-100 dark:bg-sky-950/70 text-sky-600 dark:text-sky-400 border-sky-200 dark:border-sky-800',
        badge: 'bg-sky-50 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
        countText: 'text-sky-700 dark:text-sky-300',
      };
  }
}

export function DailyNotificationsPage() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const {
    user,
    businesses,
    switchBusiness,
    activeBusiness,
    language,
    fmtMoney,
    fmtNum,
    fmtDate,
    fmtDateTime,
    notificationPreferences,
    dailyReports,
    businessNotifications,
    smartAlertEvaluation,
    fcmTokens,
    unreadBusinessNotifCount,
    generatingDailyReport,
    pushPermissionState,
    saveNotificationPreferences,
    updateActiveBusinessSettings,
    generateDailyReportNow,
    markBusinessNotificationRead,
    markAllBusinessNotificationsRead,
    resolveAlert,
    dismissAlert,
    deleteAlert,
    enablePushNotifications,
    disablePushNotifications,
  } = useAuth();

  const urlParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const initialTab = ((): PageTab => {
    if (urlParams.get('report')) return 'reports';
    const param = urlParams.get('tab');
    if (
      param === 'alerts' ||
      param === 'all_businesses' ||
      param === 'debts' ||
      param === 'reports' ||
      param === 'history' ||
      param === 'settings'
    ) {
      return param;
    }
    return 'alerts';
  })();

  const [activeTab, setActiveTab] = useState<PageTab>(initialTab);
  const [selectedReportId, setSelectedReportId] = useState<string>(urlParams.get('report') || '');
  const [filterDate, setFilterDate] = useState<string>('');

  // Smart Alerts tab filters & state
  const initialGroup = ((): 'all' | SimpleAlertCategory => {
    const g = urlParams.get('group');
    if (g === 'attention' || g === 'reminder' || g === 'update' || g === 'success') {
      return g;
    }
    return 'all';
  })();
  const [groupFilter, setGroupFilter] = useState<'all' | SimpleAlertCategory>(initialGroup);
  const [readFilter, setReadFilter] = useState<'all' | 'unread' | 'read'>('all');
  const [alertCategoryFilter, setAlertCategoryFilter] = useState<'all' | SmartAlertCategory>('all');
  const [alertSearch, setAlertSearch] = useState('');
  const [localClosedIds, setLocalClosedIds] = useState<Record<string, 'resolved' | 'dismissed'>>({});
  const [localReadIds, setLocalReadIds] = useState<Record<string, boolean>>({});
  const [alertBusyId, setAlertBusyId] = useState<string | null>(null);

  // AI Alert Advisor state
  const [aiPortfolioAdvice, setAiPortfolioAdvice] = useState<SmartAlertAiAdviceResult | null>(null);
  const [aiPortfolioBusy, setAiPortfolioBusy] = useState(false);
  const [aiAdviceByAlertId, setAiAdviceByAlertId] = useState<Record<string, SmartAlertAiAdviceResult>>({});
  const [aiAlertBusyId, setAiAlertBusyId] = useState<string | null>(null);
  const [aiErrorMsg, setAiErrorMsg] = useState<string | null>(null);
  const [pushTestBusy, setPushTestBusy] = useState(false);

  // Multi-business portfolio state
  const [multiPortfolio, setMultiPortfolio] = useState<MultiBusinessSmartAlertPortfolio | null>(null);
  const [multiLoading, setMultiLoading] = useState(false);
  const [multiError, setMultiError] = useState<string | null>(null);
  const [switchingBizId, setSwitchingBizId] = useState<string | null>(null);

  // History filters
  const [historyScope, setHistoryScope] = useState<'active' | 'all'>('active');
  const [ownedHistoryNotifications, setOwnedHistoryNotifications] = useState<
    BusinessNotification[]
  >([]);
  const [historyLoadingAll, setHistoryLoadingAll] = useState(false);
  const [historyCategoryFilter, setHistoryCategoryFilter] = useState<
    'all' | BusinessNotificationCategory
  >('all');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<
    'all' | BusinessNotificationStatus
  >('all');
  const [unreadOnly, setUnreadOnly] = useState(false);

  // Preferences & notifications state
  const [prefSaving, setPrefSaving] = useState(false);
  const [prefSavedNotice, setPrefSavedNotice] = useState(false);
  const [reportSavedNotice, setReportSavedNotice] = useState(false);
  const [pushStatusMsg, setPushStatusMsg] = useState<string | null>(null);
  const [pushStatusTone, setPushStatusTone] = useState<'info' | 'ok' | 'warn' | 'err'>('info');
  const [pushErrorMeta, setPushErrorMeta] = useState<{ code?: string; detail?: string } | null>(
    null,
  );
  const [pushDiagnostics, setPushDiagnostics] = useState<PushEnvironmentDiagnostics | null>(null);
  const [pushDiagBusy, setPushDiagBusy] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [liveClock, setLiveClock] = useState<string>(() =>
    formatLiveTimezoneClock(
      activeBusiness?.timezone || DEFAULT_TIMEZONE,
      activeBusiness?.numberFormat || 'en-US',
    ),
  );

  useEffect(() => {
    const tabParam = urlParams.get('tab');
    if (
      tabParam === 'alerts' ||
      tabParam === 'all_businesses' ||
      tabParam === 'debts' ||
      tabParam === 'reports' ||
      tabParam === 'history' ||
      tabParam === 'settings'
    ) {
      setActiveTab(tabParam);
    }
    const repParam = urlParams.get('report');
    if (repParam) {
      setSelectedReportId(repParam);
      setActiveTab('reports');
    }
    const gParam = urlParams.get('group');
    if (
      gParam === 'attention' ||
      gParam === 'reminder' ||
      gParam === 'update' ||
      gParam === 'success'
    ) {
      setGroupFilter(gParam);
    }
  }, [urlParams]);

  useEffect(() => {
    setLocalClosedIds({});
    setLocalReadIds({});
    setAiPortfolioAdvice(null);
    setAiAdviceByAlertId({});
    setAiErrorMsg(null);
  }, [activeBusiness?.id]);

  useEffect(() => {
    const tz = activeBusiness?.timezone || DEFAULT_TIMEZONE;
    const nf = activeBusiness?.numberFormat || 'en-US';
    setLiveClock(formatLiveTimezoneClock(tz, nf));
    const timer = window.setInterval(() => {
      setLiveClock(formatLiveTimezoneClock(tz, nf));
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [activeBusiness?.timezone, activeBusiness?.numberFormat]);

  useEffect(() => {
    if (activeTab !== 'history' || historyScope !== 'all' || !user) return;
    let active = true;
    setHistoryLoadingAll(true);
    void getDocs(
      query(collection(db, 'business_notifications'), where('ownerId', '==', user.uid), limit(150)),
    )
      .then((snap) => {
        if (!active) return;
        const rows = snap.docs
          .map((d) => d.data() as BusinessNotification)
          .sort(
            (a, b) =>
              (b.reportDate || '').localeCompare(a.reportDate || '') || b.id.localeCompare(a.id),
          );
        setOwnedHistoryNotifications(rows);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setHistoryLoadingAll(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab, historyScope, user?.uid]);

  // Load multi-business smart alerts portfolio on demand
  const loadMultiBusinessPortfolio = async () => {
    if (!user || businesses.length === 0) return;
    setMultiLoading(true);
    setMultiError(null);
    try {
      const result = await fetchAllBusinessesSmartAlertsPortfolio({
        businesses,
        uid: user.uid,
        language,
        activeEvaluation: smartAlertEvaluation,
      });
      setMultiPortfolio(result);
    } catch (err) {
      setMultiError(getFriendlyErrorMessage(err));
    } finally {
      setMultiLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'all_businesses') {
      void loadMultiBusinessPortfolio();
    }
  }, [activeTab, businesses, activeBusiness?.id, language, smartAlertEvaluation]);

  // Merge deterministic live alerts with persisted notification statuses
  const persistedById = useMemo(() => {
    const map = new Map<string, BusinessNotification>();
    for (const item of businessNotifications) {
      map.set(item.id, item);
    }
    return map;
  }, [businessNotifications]);

  const activeAlerts = useMemo(() => {
    const live = smartAlertEvaluation?.alerts || [];
    const merged: BusinessNotification[] = [];
    const seen = new Set<string>();

    for (const candidate of live) {
      const persisted = persistedById.get(candidate.id);
      const effectiveStatus = localClosedIds[candidate.id] || persisted?.status || candidate.status || 'active';
      if (effectiveStatus === 'resolved' || effectiveStatus === 'dismissed') {
        seen.add(candidate.id);
        continue;
      }
      merged.push({
        ...candidate,
        isRead: localReadIds[candidate.id] ?? persisted?.isRead ?? candidate.isRead,
        status: effectiveStatus,
        aiExplanation: persisted?.aiExplanation || candidate.aiExplanation,
      });
      seen.add(candidate.id);
    }

    for (const persisted of businessNotifications) {
      if (seen.has(persisted.id)) continue;
      const effectiveStatus = localClosedIds[persisted.id] || persisted.status || 'active';
      if (effectiveStatus === 'resolved' || effectiveStatus === 'dismissed') continue;
      merged.push({
        ...persisted,
        isRead: localReadIds[persisted.id] ?? persisted.isRead,
        status: effectiveStatus,
      });
      seen.add(persisted.id);
    }

    return merged.sort((a, b) => {
      const grpA = classifySimpleAlertGroup(a);
      const grpB = classifySimpleAlertGroup(b);
      const rankDiff = (SIMPLE_GROUP_RANK[grpB] || 0) - (SIMPLE_GROUP_RANK[grpA] || 0);
      if (rankDiff !== 0) return rankDiff;
      if (a.isRead !== b.isRead) return a.isRead ? 1 : -1;
      const tsA =
        typeof a.updatedAt === 'string'
          ? a.updatedAt
          : typeof a.createdAt === 'string'
            ? a.createdAt
            : a.reportDate || '';
      const tsB =
        typeof b.updatedAt === 'string'
          ? b.updatedAt
          : typeof b.createdAt === 'string'
            ? b.createdAt
            : b.reportDate || '';
      return tsB.localeCompare(tsA);
    });
  }, [smartAlertEvaluation?.alerts, businessNotifications, persistedById, localClosedIds, localReadIds]);

  const activeCountsByGroup = useMemo(() => {
    const counts: Record<SimpleAlertCategory, number> = {
      attention: 0,
      reminder: 0,
      update: 0,
      success: 0,
    };
    for (const item of activeAlerts) {
      const grp = classifySimpleAlertGroup(item);
      counts[grp] = (counts[grp] || 0) + 1;
    }
    return counts;
  }, [activeAlerts]);

  const activeUnreadCount = useMemo(
    () => activeAlerts.filter((a) => !a.isRead).length,
    [activeAlerts],
  );

  const displayAlertsSource = useMemo(() => {
    if (readFilter !== 'read') return activeAlerts;
    const seen = new Set(activeAlerts.map((a) => a.id));
    const readActive = activeAlerts.filter((a) => a.isRead);
    const readStored = businessNotifications.filter(
      (n) => !seen.has(n.id) && n.status !== 'dismissed' && (n.isRead || localReadIds[n.id]),
    );
    return [...readActive, ...readStored];
  }, [activeAlerts, businessNotifications, localReadIds, readFilter]);

  const filteredActiveAlerts = useMemo(() => {
    const q = alertSearch.trim().toLowerCase();
    return displayAlertsSource.filter((item) => {
      if (readFilter === 'unread' && item.isRead) return false;
      if (readFilter === 'read' && !item.isRead && !localReadIds[item.id]) return false;
      if (groupFilter !== 'all' && classifySimpleAlertGroup(item) !== groupFilter) return false;
      if (
        alertCategoryFilter !== 'all' &&
        normalizeSmartAlertCategory(item.category) !== alertCategoryFilter
      ) {
        return false;
      }
      if (q) {
        const haystack = [
          item.title,
          item.message,
          item.recommendedAction || '',
          item.dueDate || '',
          item.businessName || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    displayAlertsSource,
    readFilter,
    localReadIds,
    groupFilter,
    alertCategoryFilter,
    alertSearch,
  ]);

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
    const sourceList =
      historyScope === 'all' && ownedHistoryNotifications.length > 0
        ? ownedHistoryNotifications
        : businessNotifications;
    return sourceList.filter((n) => {
      if (historyCategoryFilter !== 'all') {
        const normalizedFilter = normalizeSmartAlertCategory(historyCategoryFilter);
        const normalizedItem = normalizeSmartAlertCategory(n.category);
        if (n.category !== historyCategoryFilter && normalizedItem !== normalizedFilter) {
          return false;
        }
      }
      if (historyStatusFilter !== 'all') {
        const itemStatus = n.status || 'active';
        if (itemStatus !== historyStatusFilter) return false;
      }
      if (unreadOnly && n.isRead) return false;
      return true;
    });
  }, [
    historyScope,
    ownedHistoryNotifications,
    businessNotifications,
    historyCategoryFilter,
    historyStatusFilter,
    unreadOnly,
  ]);

  const groupedHistoryNotifications = useMemo(
    () =>
      groupNotificationsByDate(filteredNotifications, {
        todayLabel: t('dailyNotifications.dateToday'),
        yesterdayLabel: t('dailyNotifications.dateYesterday'),
        unknownLabel: t('dailyNotifications.dateEarlier'),
        locale: i18n.language || 'en',
      }),
    [filteredNotifications, t, i18n.language],
  );

  const currentPrefs = {
    enabled: notificationPreferences?.enabled ?? true,
    preferredTime: notificationPreferences?.preferredTime || DEFAULT_DAILY_NOTIFICATION_TIME,
    pushEnabled: notificationPreferences?.pushEnabled ?? false,
    categories: {
      ...DEFAULT_NOTIFICATION_CATEGORIES,
      ...(notificationPreferences?.categories || {}),
    },
    monthlyExpenseBudget:
      notificationPreferences?.monthlyExpenseBudget ?? activeBusiness?.monthlyExpenseBudget ?? 0,
    expiryAlertDays: notificationPreferences?.expiryAlertDays ?? DEFAULT_EXPIRY_ALERT_DAYS,
    paymentReminderDays: notificationPreferences?.paymentReminderDays ?? DEFAULT_PAYMENT_REMINDER_DAYS,
    salesDropThresholdPct:
      notificationPreferences?.salesDropThresholdPct ?? DEFAULT_SALES_DROP_THRESHOLD_PCT,
  };

  const [draftEnabled, setDraftEnabled] = useState(currentPrefs.enabled);
  const [draftTime, setDraftTime] = useState(currentPrefs.preferredTime);
  const [draftPush, setDraftPush] = useState(currentPrefs.pushEnabled);
  const [draftCats, setDraftCats] = useState<NotificationCategoriesConfig>(currentPrefs.categories);
  const [draftBudget, setDraftBudget] = useState<number | ''>(currentPrefs.monthlyExpenseBudget);
  const [draftExpiryDays, setDraftExpiryDays] = useState<number>(currentPrefs.expiryAlertDays);
  const [draftPaymentDays, setDraftPaymentDays] = useState<number>(currentPrefs.paymentReminderDays);
  const [draftSalesDropPct, setDraftSalesDropPct] = useState<number>(
    currentPrefs.salesDropThresholdPct,
  );

  useEffect(() => {
    setDraftEnabled(currentPrefs.enabled);
    setDraftTime(currentPrefs.preferredTime);
    setDraftPush(currentPrefs.pushEnabled);
    setDraftCats(currentPrefs.categories);
    setDraftBudget(currentPrefs.monthlyExpenseBudget);
    setDraftExpiryDays(currentPrefs.expiryAlertDays);
    setDraftPaymentDays(currentPrefs.paymentReminderDays);
    setDraftSalesDropPct(currentPrefs.salesDropThresholdPct);
  }, [
    notificationPreferences?.enabled,
    notificationPreferences?.preferredTime,
    notificationPreferences?.pushEnabled,
    notificationPreferences?.categories,
    notificationPreferences?.monthlyExpenseBudget,
    notificationPreferences?.expiryAlertDays,
    notificationPreferences?.paymentReminderDays,
    notificationPreferences?.salesDropThresholdPct,
    activeBusiness?.monthlyExpenseBudget,
  ]);

  const buildThresholdsPatch = () => ({
    monthlyExpenseBudget:
      draftBudget === '' || !Number.isFinite(Number(draftBudget))
        ? 0
        : Math.max(0, Math.min(MAX_FINANCIAL_AMOUNT, Number(draftBudget))),
    expiryAlertDays: Math.max(
      1,
      Math.min(365, Math.round(Number(draftExpiryDays) || DEFAULT_EXPIRY_ALERT_DAYS)),
    ),
    paymentReminderDays: Math.max(
      1,
      Math.min(90, Math.round(Number(draftPaymentDays) || DEFAULT_PAYMENT_REMINDER_DAYS)),
    ),
    salesDropThresholdPct: Math.max(
      5,
      Math.min(95, Math.round(Number(draftSalesDropPct) || DEFAULT_SALES_DROP_THRESHOLD_PCT)),
    ),
  });

  const handleSavePrefs = async (
    next: {
      enabled: boolean;
      preferredTime: string;
      pushEnabled: boolean;
      categories: NotificationCategoriesConfig;
    },
    syncBusinessBudget = false,
  ) => {
    setPrefSaving(true);
    setActionError(null);
    try {
      const thresholds = buildThresholdsPatch();
      await saveNotificationPreferences({
        ...next,
        ...thresholds,
        timezone: activeBusiness?.timezone || DEFAULT_TIMEZONE,
      });
      if (syncBusinessBudget) {
        await updateActiveBusinessSettings({
          monthlyExpenseBudget: thresholds.monthlyExpenseBudget,
        });
      }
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

  const refreshPushDiagnostics = async () => {
    setPushDiagBusy(true);
    try {
      const diag = await getPushEnvironmentDiagnostics();
      setPushDiagnostics(diag);
    } finally {
      setPushDiagBusy(false);
    }
  };

  useEffect(() => {
    if (activeTab !== 'settings') return;
    void refreshPushDiagnostics();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshPushDiagnostics();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [activeTab]);

  const handleEnablePush = async () => {
    setPushBusy(true);
    setPushStatusMsg(null);
    setPushErrorMeta(null);
    setActionError(null);
    try {
      const res = await enablePushNotifications();
      setPushStatusMsg(res.message);
      if (res.diagnostics) {
        setPushDiagnostics(res.diagnostics);
      } else {
        void refreshPushDiagnostics();
      }
      if (res.errorCode || res.errorDetail) {
        setPushErrorMeta({ code: res.errorCode, detail: res.errorDetail });
      }
      if (res.permission === 'granted' && res.fcmToken && !res.errorCode) {
        setPushStatusTone('ok');
        setDraftPush(true);
      } else if (res.permission === 'granted') {
        setPushStatusTone('warn');
      } else {
        setPushStatusTone('err');
      }
    } catch (err) {
      setPushStatusTone('err');
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    setPushBusy(true);
    setPushStatusMsg(null);
    setPushErrorMeta(null);
    setActionError(null);
    try {
      await disablePushNotifications();
      setDraftPush(false);
      setPushStatusTone('info');
      setPushStatusMsg(t('dailyNotifications.pushDisabledNotice'));
      void refreshPushDiagnostics();
    } catch (err) {
      setPushStatusTone('err');
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setPushBusy(false);
    }
  };

  const handleMarkAlertRead = async (alert: BusinessNotification) => {
    setLocalReadIds((prev) => ({ ...prev, [alert.id]: true }));
    if (persistedById.has(alert.id) && !alert.isRead) {
      try {
        await markBusinessNotificationRead(alert);
      } catch (err) {
        setActionError(getFriendlyErrorMessage(err));
      }
    }
  };

  const handleResolveAlert = async (alert: BusinessNotification) => {
    setAlertBusyId(alert.id);
    setActionError(null);
    setLocalClosedIds((prev) => ({ ...prev, [alert.id]: 'resolved' }));
    try {
      if (persistedById.has(alert.id)) {
        await resolveAlert(alert.id);
      }
    } catch (err) {
      setLocalClosedIds((prev) => {
        const copy = { ...prev };
        delete copy[alert.id];
        return copy;
      });
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setAlertBusyId(null);
    }
  };

  const handleDismissAlert = async (alert: BusinessNotification) => {
    setAlertBusyId(alert.id);
    setActionError(null);
    setLocalClosedIds((prev) => ({ ...prev, [alert.id]: 'dismissed' }));
    try {
      if (persistedById.has(alert.id)) {
        await dismissAlert(alert.id);
      }
    } catch (err) {
      setLocalClosedIds((prev) => {
        const copy = { ...prev };
        delete copy[alert.id];
        return copy;
      });
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setAlertBusyId(null);
    }
  };

  const handleDeleteAlert = async (alert: BusinessNotification) => {
    setAlertBusyId(alert.id);
    setActionError(null);
    setLocalClosedIds((prev) => ({ ...prev, [alert.id]: 'dismissed' }));
    try {
      if (persistedById.has(alert.id)) {
        await deleteAlert(alert.id);
      }
    } catch (err) {
      setLocalClosedIds((prev) => {
        const copy = { ...prev };
        delete copy[alert.id];
        return copy;
      });
      setActionError(getFriendlyErrorMessage(err));
    } finally {
      setAlertBusyId(null);
    }
  };

  const handleSendPushTest = async () => {
    if (!user || !activeBusiness || pushTestBusy) return;
    if (activeTokens.length === 0) {
      setPushStatusMsg(t('dailyNotifications.pushTestNoDevices'));
      return;
    }
    setPushTestBusy(true);
    setPushStatusMsg(null);
    setActionError(null);
    try {
      const idToken = await user.getIdToken();
      const testTitle = `NEXORA MAX · ${activeBusiness.name}`;
      const testBody =
        language === 'sw'
          ? 'Jaribio la arifa za push limefika kwa mafanikio.'
          : language === 'fr'
            ? 'Notification push de test reçue avec succès.'
            : 'Push notification test delivered successfully.';
      const res = await fetch('/api/notifications/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          title: testTitle,
          body: testBody,
          category: 'system',
          route: '/notifications/settings',
          businessId: activeBusiness.id,
          isTest: true,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        sentCount?: number;
        successCount?: number;
        invalidTokenIds?: string[];
        mode?: string;
        error?: string;
      };
      if (Array.isArray(json.invalidTokenIds) && json.invalidTokenIds.length > 0) {
        await Promise.allSettled(json.invalidTokenIds.map((tokId) => removePushToken(tokId)));
      }
      if (res.status === 503 || json.mode === 'missing_service_account') {
        setPushStatusMsg(t('dailyNotifications.pushTestUnconfigured'));
      } else if (res.ok && Number(json.sentCount || json.successCount || 0) > 0) {
        setPushStatusMsg(
          t('dailyNotifications.pushTestSuccess', {
            count: Number(json.sentCount || json.successCount || 0),
          }),
        );
      } else {
        setPushStatusMsg(json.error || t('dailyNotifications.pushTestFailed'));
      }
    } catch {
      setPushStatusMsg(t('dailyNotifications.pushTestFailed'));
    } finally {
      setPushTestBusy(false);
    }
  };

  const handleAnalyzePortfolioWithAi = async () => {
    if (!user || !activeBusiness || !smartAlertEvaluation) return;
    setAiPortfolioBusy(true);
    setAiErrorMsg(null);
    try {
      const idToken = await user.getIdToken();
      const res = await requestSmartAlertAiAdvice({
        idToken,
        businessId: activeBusiness.id,
        businessName: activeBusiness.name,
        ownerId: activeBusiness.ownerId,
        language,
        currency: activeBusiness.currency,
        evaluation: smartAlertEvaluation,
      });
      setAiPortfolioAdvice(res);
    } catch (err) {
      setAiErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setAiPortfolioBusy(false);
    }
  };

  const handleExplainSingleAlertWithAi = async (alert: BusinessNotification) => {
    if (!user || !activeBusiness || !smartAlertEvaluation) return;
    if (aiAdviceByAlertId[alert.id]) {
      setAiAdviceByAlertId((prev) => {
        const next = { ...prev };
        delete next[alert.id];
        return next;
      });
      return;
    }
    setAiAlertBusyId(alert.id);
    setAiErrorMsg(null);
    try {
      const idToken = await user.getIdToken();
      const res = await requestSmartAlertAiAdvice({
        idToken,
        businessId: activeBusiness.id,
        businessName: activeBusiness.name,
        ownerId: activeBusiness.ownerId,
        language,
        currency: activeBusiness.currency,
        evaluation: smartAlertEvaluation,
        focusAlert: alert,
      });
      setAiAdviceByAlertId((prev) => ({ ...prev, [alert.id]: res }));
    } catch (err) {
      setAiErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setAiAlertBusyId(null);
    }
  };

  const formatAlertMetric = (alert: BusinessNotification): string | null => {
    if (typeof alert.metricValue !== 'number' || !Number.isFinite(alert.metricValue)) return null;
    const normCat = normalizeSmartAlertCategory(alert.category);
    if (normCat === 'sales_performance') {
      return `${alert.metricValue > 0 ? '+' : ''}${Math.round(alert.metricValue)}%`;
    }
    if (normCat === 'expiring_stock') {
      return `${fmtNum(alert.metricValue)}d`;
    }
    if (normCat === 'low_stock') {
      return fmtNum(alert.metricValue);
    }
    if (normCat === 'key_activity' && !alert.currency) {
      return fmtNum(alert.metricValue);
    }
    return fmtMoney(alert.metricValue, alert.currency || activeBusiness?.currency || 'TZS');
  };

  const resolvedVapidKey = getResolvedVapidPublicKey();
  const vapidConfigured = Boolean(resolvedVapidKey);
  const activeTokens = fcmTokens.filter((tok) => tok.enabled);
  const accuratePushStatus = resolveAccuratePushStatus({
    permission: pushPermissionState,
    vapidConfigured: pushDiagnostics ? pushDiagnostics.vapidConfigured : vapidConfigured,
    vapidValidFormat: pushDiagnostics ? pushDiagnostics.vapidValidFormat : vapidConfigured,
    isSupportedEnvironment: pushDiagnostics
      ? pushDiagnostics.isSecureContext &&
        !pushDiagnostics.isIframe &&
        !pushDiagnostics.isWebView &&
        pushDiagnostics.hasPushManager
      : pushPermissionState !== 'unsupported',
    pushEnabled: Boolean(draftPush && notificationPreferences?.pushEnabled !== false),
    activeTokenCount: activeTokens.length,
  });

  if (!activeBusiness) return null;

  const debtPortfolio = smartAlertEvaluation?.debtPortfolio;
  const obligationsSummary = smartAlertEvaluation?.obligationsSummary;

  return (
    <div className="space-y-6 max-w-6xl overflow-x-hidden">
      <ModuleHeader
        module="reports"
        icon={BellRing}
        title={t('smartAlerts.headerTitle')}
        subtitle={t('smartAlerts.headerSubtitle')}
        badge={
          activeCountsByGroup.attention > 0 ? (
            <StatusBadge tone="danger">
              {activeCountsByGroup.attention} {t('smartAlerts.simpleGroups.attention')}
            </StatusBadge>
          ) : unreadBusinessNotifCount > 0 ? (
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

      {/* Top Navigation Tabs (6 sections) */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          {
            id: 'alerts' as PageTab,
            label: t('smartAlerts.tabs.alerts'),
            icon: ShieldAlert,
            count: activeAlerts.length > 0 ? activeAlerts.length : undefined,
          },
          {
            id: 'all_businesses' as PageTab,
            label: t('smartAlerts.tabs.allBusinesses'),
            icon: Building2,
            count: businesses.length > 1 ? businesses.length : undefined,
          },
          {
            id: 'debts' as PageTab,
            label: t('smartAlerts.tabs.debts'),
            icon: Wallet,
            count:
              debtPortfolio && debtPortfolio.openDebtsCount > 0
                ? debtPortfolio.openDebtsCount
                : undefined,
          },
          {
            id: 'reports' as PageTab,
            label: t('smartAlerts.tabs.reports'),
            icon: FileBarChart,
            count: dailyReports.length,
          },
          {
            id: 'history' as PageTab,
            label: t('smartAlerts.tabs.history'),
            icon: History,
            count: unreadBusinessNotifCount > 0 ? unreadBusinessNotifCount : undefined,
          },
          {
            id: 'settings' as PageTab,
            label: t('smartAlerts.tabs.settings'),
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
              className={`inline-flex items-center gap-2 px-3.5 min-h-[42px] rounded-lg border text-xs font-semibold transition-colors ${
                isActive
                  ? 'bg-[#4F46E5] text-white border-[#4F46E5] shadow-xs'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-indigo-50/40 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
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

      {/* TAB 1: SMART BUSINESS ALERT CENTER */}
      {activeTab === 'alerts' && (
        <div className="space-y-6">
          {/* 3 Main Alert Categories */}
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {SIMPLE_MAIN_GROUPS.map((grp) => {
                const vis = getSimpleGroupVisual(grp);
                const Icon = vis.icon;
                const isSelected = groupFilter === grp;
                return (
                  <button
                    key={grp}
                    type="button"
                    onClick={() => setGroupFilter(isSelected ? 'all' : grp)}
                    className={`text-start rounded-xl border p-4 transition-all nx-card-hover ${vis.cardBg} ${
                      isSelected ? vis.activeRing : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${vis.iconBox}`}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <span className={`text-2xl font-display font-bold font-mono-tabular ${vis.countText}`}>
                        {fmtNum(activeCountsByGroup[grp])}
                      </span>
                    </div>
                    <div className="mt-2.5 text-sm font-display font-bold text-slate-900 dark:text-slate-100">
                      {t(`smartAlerts.simpleGroups.${grp}`)}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                      {t(`smartAlerts.simpleGroups.${grp}Hint`)}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Separate Positive Milestones Card (Green — never classified as a warning) */}
            {(activeCountsByGroup.success > 0 || groupFilter === 'success') && (
              <button
                type="button"
                onClick={() => setGroupFilter(groupFilter === 'success' ? 'all' : 'success')}
                className={`w-full text-start rounded-xl border p-3.5 transition-all flex items-center justify-between gap-3 ${
                  getSimpleGroupVisual('success').cardBg
                } ${groupFilter === 'success' ? getSimpleGroupVisual('success').activeRing : ''}`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                      getSimpleGroupVisual('success').iconBox
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-display font-bold text-emerald-900 dark:text-emerald-100">
                      {t('smartAlerts.simpleGroups.success')}
                    </div>
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-300 truncate">
                      {t('smartAlerts.simpleGroups.successHint')}
                    </div>
                  </div>
                </div>
                <span className="text-xl font-display font-bold font-mono-tabular text-emerald-700 dark:text-emerald-300 shrink-0">
                  {fmtNum(activeCountsByGroup.success)}
                </span>
              </button>
            )}
          </div>

          {/* Read Filter Tabs (All / Unread / Read) + Search + Category Filter + Mark All Read */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                {(
                  [
                    { id: 'all', label: t('smartAlerts.readFilters.all') },
                    { id: 'unread', label: t('smartAlerts.readFilters.unread') },
                    { id: 'read', label: t('smartAlerts.readFilters.read') },
                  ] as const
                ).map((rf) => (
                  <button
                    key={rf.id}
                    type="button"
                    onClick={() => setReadFilter(rf.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      readFilter === rf.id
                        ? 'bg-white dark:bg-slate-900 text-[#101B35] dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {rf.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeUnreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextMap: Record<string, boolean> = { ...localReadIds };
                      for (const al of activeAlerts) {
                        nextMap[al.id] = true;
                      }
                      setLocalReadIds(nextMap);
                      void markAllBusinessNotificationsRead();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>{t('notificationCenter.markAllRead')}</span>
                  </button>
                )}

                {(groupFilter !== 'all' ||
                  readFilter !== 'all' ||
                  alertCategoryFilter !== 'all' ||
                  alertSearch.trim()) && (
                  <button
                    type="button"
                    onClick={() => {
                      setGroupFilter('all');
                      setReadFilter('all');
                      setAlertCategoryFilter('all');
                      setAlertSearch('');
                    }}
                    className="inline-flex items-center gap-1 px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{t('smartAlerts.simpleGroups.all')}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col md:flex-row md:items-center gap-2.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={alertSearch}
                  onChange={(e) => setAlertSearch(e.target.value)}
                  placeholder={t('smartAlerts.searchPlaceholder')}
                  className="w-full ps-9 pe-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-[#079B87]/30 focus:border-[#079B87]"
                />
              </div>

              <select
                value={alertCategoryFilter}
                onChange={(e) =>
                  setAlertCategoryFilter(e.target.value as 'all' | SmartAlertCategory)
                }
                aria-label={t('smartAlerts.categories.all')}
                className="px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#079B87]/30 shrink-0"
              >
                <option value="all">{t('smartAlerts.categories.all')}</option>
                {SMART_ALERT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {t(`smartAlerts.categories.${cat}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Smart AI Risk Advisor */}
          <div className="bg-white dark:bg-slate-900 border border-cyan-200/90 dark:border-cyan-900/60 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#06B6D4] to-[#079B87] text-white flex items-center justify-center shrink-0">
                  <Bot className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-display font-bold text-[#101B35] dark:text-slate-100">
                    {t('smartAlerts.aiAdvisor.title')}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {activeBusiness.name} · {fmtNum(activeAlerts.length)} {t('smartAlerts.tabs.alerts')}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={aiPortfolioBusy || !smartAlertEvaluation}
                onClick={() => void handleAnalyzePortfolioWithAi()}
                className="inline-flex items-center justify-center gap-2 px-4 min-h-[40px] rounded-xl bg-[#079B87] hover:bg-teal-700 text-white text-xs font-semibold transition-colors disabled:opacity-60 shrink-0"
              >
                <Sparkles className={`w-4 h-4 ${aiPortfolioBusy ? 'animate-spin' : ''}`} />
                <span>
                  {aiPortfolioBusy
                    ? t('smartAlerts.aiAdvisor.analyzing')
                    : t('smartAlerts.aiAdvisor.analyzeAllBtn')}
                </span>
              </button>
            </div>

            {aiErrorMsg && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{aiErrorMsg}</span>
              </div>
            )}

            {aiPortfolioAdvice && (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusBadge
                    tone={
                      aiPortfolioAdvice.riskLevel === 'high'
                        ? 'danger'
                        : aiPortfolioAdvice.riskLevel === 'medium'
                          ? 'warning'
                          : 'success'
                    }
                  >
                    {aiPortfolioAdvice.riskLevel === 'high'
                      ? t('smartAlerts.aiAdvisor.riskHigh')
                      : aiPortfolioAdvice.riskLevel === 'medium'
                        ? t('smartAlerts.aiAdvisor.riskMedium')
                        : t('smartAlerts.aiAdvisor.riskLow')}
                  </StatusBadge>
                  <span className="text-[11px] font-mono text-slate-400">
                    {aiPortfolioAdvice.model}
                  </span>
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  {aiPortfolioAdvice.summary}
                </p>

                {aiPortfolioAdvice.immediateActions.length > 0 && (
                  <ul className="space-y-1.5 pt-1">
                    {aiPortfolioAdvice.immediateActions.map((act, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200"
                      >
                        <CheckCircle2 className="w-4 h-4 text-[#079B87] shrink-0 mt-0.5" />
                        <span>{act}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Actionable Alerts List */}
          {filteredActiveAlerts.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
              <div className="w-12 h-12 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h3 className="text-base font-display font-semibold text-[#101B35] dark:text-slate-100">
                {t('smartAlerts.noAlertsTitle')}
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {t('smartAlerts.noAlertsBody')}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredActiveAlerts.map((alert) => {
                const simpleGroup = classifySimpleAlertGroup(alert);
                const vis = getSimpleGroupVisual(simpleGroup);
                const GroupIcon = vis.icon;
                const formattedMetric = formatAlertMetric(alert);
                const singleAdvice = aiAdviceByAlertId[alert.id];
                const isExplaining = aiAlertBusyId === alert.id;
                const isBusy = alertBusyId === alert.id;
                const timestamp = alert.updatedAt || alert.createdAt || alert.reportDate;

                return (
                  <div
                    key={alert.id}
                    className={`rounded-xl border p-4 sm:p-5 transition-colors space-y-3 ${vis.cardBg}`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div
                          className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${vis.iconBox}`}
                        >
                          <GroupIcon className="w-5 h-5" />
                        </div>
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${vis.badge}`}
                            >
                              <GroupIcon className="w-3 h-3" />
                              <span>{t(`smartAlerts.simpleGroups.${simpleGroup}`)}</span>
                            </span>
                            {timestamp && (
                              <span className="font-mono-tabular text-slate-500 dark:text-slate-400">
                                {fmtDateTime(timestamp)}
                              </span>
                            )}
                            {!alert.isRead && (
                              <span className="text-[11px] font-semibold text-[#079B87] dark:text-teal-400">
                                · {t('notificationCenter.unreadLabel')}
                              </span>
                            )}
                          </div>

                          <h3 className="text-sm sm:text-base font-display font-bold text-[#101B35] dark:text-slate-100">
                            {alert.title}
                          </h3>

                          <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                            {alert.message}
                          </p>

                          {alert.recommendedAction && (
                            <div className="p-2.5 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700/80 text-xs text-slate-700 dark:text-slate-200">
                              <span className="font-semibold text-[#101B35] dark:text-slate-100">
                                {t('smartAlerts.aiAdvisor.recommendedAction')}:{' '}
                              </span>
                              <span>{alert.recommendedAction}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {formattedMetric && (
                        <div className="lg:text-end shrink-0 ps-13 lg:ps-0">
                          <div className="text-base sm:text-lg font-display font-bold font-mono-tabular text-[#101B35] dark:text-slate-100">
                            {formattedMetric}
                          </div>
                        </div>
                      )}
                    </div>

                    {singleAdvice && (
                      <div className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-cyan-200 dark:border-cyan-900/70 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[#079B87] dark:text-cyan-400">
                            <Bot className="w-4 h-4" />
                            <span>{t('smartAlerts.aiAdvisor.title')}</span>
                          </span>
                          <span className="font-mono text-[11px] text-slate-400">
                            {singleAdvice.model}
                          </span>
                        </div>
                        <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                          {singleAdvice.summary}
                        </p>
                        {singleAdvice.immediateActions.length > 0 && (
                          <ul className="space-y-1">
                            {singleAdvice.immediateActions.map((act, idx) => (
                              <li
                                key={idx}
                                className="flex items-start gap-1.5 text-xs text-slate-600 dark:text-slate-300"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#079B87] shrink-0 mt-0.5" />
                                <span>{act}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isExplaining}
                        onClick={() => void handleExplainSingleAlertWithAi(alert)}
                        className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-white dark:bg-slate-900 border border-cyan-200 dark:border-cyan-800 text-xs font-semibold text-[#079B87] dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        <Sparkles className={`w-3.5 h-3.5 ${isExplaining ? 'animate-spin' : ''}`} />
                        <span>
                          {isExplaining
                            ? t('smartAlerts.aiAdvisor.analyzing')
                            : t('smartAlerts.aiAdvisor.explainBtn')}
                        </span>
                      </button>

                      {alert.route && (
                        <button
                          type="button"
                          onClick={() => {
                            void handleMarkAlertRead(alert);
                            navigate(alert.route);
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] rounded-lg bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-teal-700 text-white text-xs font-semibold"
                        >
                          <span>{t('smartAlerts.actions.openModule')}</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {!alert.isRead && (
                        <button
                          type="button"
                          onClick={() => void handleMarkAlertRead(alert)}
                          className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{t('smartAlerts.actions.markRead')}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleResolveAlert(alert)}
                        className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        <span>{t('smartAlerts.actions.resolve')}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDismissAlert(alert)}
                        className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>{t('smartAlerts.actions.dismiss')}</span>
                      </button>

                      {persistedById.has(alert.id) && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeleteAlert(alert)}
                          className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/60 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{t('smartAlerts.actions.delete')}</span>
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

      {/* TAB 2: MULTI-BUSINESS SMART ALERTS PORTFOLIO */}
      {activeTab === 'all_businesses' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-display font-bold text-[#101B35] dark:text-slate-100">
                {t('smartAlerts.allBusinessesTitle')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t('smartAlerts.allBusinessesSubtitle')}
              </p>
            </div>
            <button
              type="button"
              disabled={multiLoading}
              onClick={() => void loadMultiBusinessPortfolio()}
              className="inline-flex items-center gap-2 px-3.5 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 self-start sm:self-center"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${multiLoading ? 'animate-spin' : ''}`} />
              <span>{t('common.refresh', { defaultValue: 'Refresh' })}</span>
            </button>
          </div>

          {multiError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{multiError}</span>
            </div>
          )}

          {multiLoading && !multiPortfolio ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
              <RefreshCw className="w-6 h-6 text-[#4F46E5] animate-spin mx-auto" />
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t('smartAlerts.loadingMultiBiz')}
              </p>
            </div>
          ) : multiPortfolio ? (
            <>
              {/* Currency-Separated Portfolio Groups */}
              <div className="space-y-3">
                {multiPortfolio.currencyGroups.map((grp) => (
                  <div
                    key={grp.currency}
                    className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                      <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-slate-100">
                        {t('smartAlerts.currencyGroupLabel', { currency: grp.currency })}
                      </h3>
                      <StatusBadge tone="indigo">
                        {t('smartAlerts.businessesCount', { count: grp.businessCount })}
                      </StatusBadge>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          {t('smartAlerts.debtMonitor.totalCustomerDebts')}
                        </div>
                        <MoneyText
                          value={fmtMoney(grp.totalCustomerDebts, grp.currency)}
                          size="card"
                          className="mt-1 text-[#101B35] dark:text-slate-100"
                        />
                      </div>

                      <div className="p-3 rounded-lg bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60">
                        <div className="text-[11px] font-medium text-red-700 dark:text-red-400">
                          {t('smartAlerts.debtMonitor.overdueDebts')}
                        </div>
                        <MoneyText
                          value={fmtMoney(grp.overdueCustomerDebts, grp.currency)}
                          size="card"
                          className="mt-1 text-red-700 dark:text-red-300"
                        />
                      </div>

                      <div className="p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60">
                        <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          {t('smartAlerts.debtMonitor.paidDebts')}
                        </div>
                        <MoneyText
                          value={fmtMoney(grp.paidCustomerDebts, grp.currency)}
                          size="card"
                          className="mt-1 text-emerald-700 dark:text-emerald-300"
                        />
                      </div>

                      <div className="p-3 rounded-lg bg-orange-50/70 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-900/60">
                        <div className="text-[11px] font-medium text-orange-700 dark:text-orange-400">
                          {t('smartAlerts.categories.payable_debt')}
                        </div>
                        <MoneyText
                          value={fmtMoney(grp.totalPayablesAndObligations, grp.currency)}
                          size="card"
                          className="mt-1 text-orange-700 dark:text-orange-300"
                        />
                      </div>

                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          {t('smartAlerts.categories.expense_budget')}
                        </div>
                        <MoneyText
                          value={fmtMoney(grp.currentMonthExpenses, grp.currency)}
                          size="card"
                          className="mt-1 text-[#101B35] dark:text-slate-100"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Per-Business Breakdown Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {multiPortfolio.evaluations.map((ev) => {
                  const isCurrent = ev.businessId === activeBusiness.id;
                  return (
                    <div
                      key={ev.businessId}
                      className={`bg-white dark:bg-slate-900 border rounded-xl p-5 space-y-4 nx-card-hover ${
                        isCurrent
                          ? 'border-[#079B87] dark:border-teal-600'
                          : 'border-slate-200/90 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-display font-bold text-[#101B35] dark:text-slate-100 truncate">
                              {ev.businessName}
                            </h3>
                            <StatusBadge tone="neutral">{ev.currency}</StatusBadge>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono-tabular">
                            {fmtDate(ev.reportDate)} · {ev.timezone}
                          </p>
                        </div>

                        <button
                          type="button"
                          disabled={switchingBizId === ev.businessId}
                          onClick={async () => {
                            if (!isCurrent) {
                              setSwitchingBizId(ev.businessId);
                              try {
                                await switchBusiness(ev.businessId);
                              } finally {
                                setSwitchingBizId(null);
                              }
                            }
                            setActiveTab('alerts');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-teal-700 text-white text-xs font-semibold shrink-0 disabled:opacity-50"
                        >
                          <span>{t('smartAlerts.actions.switchBusiness')}</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div className="p-2.5 rounded-lg bg-red-50/80 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60">
                          <div className="text-[11px] text-red-700 dark:text-red-400 font-medium truncate">
                            {t('smartAlerts.simpleGroups.attention')}
                          </div>
                          <div className="text-base font-display font-bold font-mono-tabular text-red-700 dark:text-red-300 mt-0.5">
                            {fmtNum(ev.countsBySimpleGroup?.attention ?? ev.countsBySeverity.critical)}
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-orange-50/80 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-900/60">
                          <div className="text-[11px] text-orange-700 dark:text-orange-400 font-medium truncate">
                            {t('smartAlerts.simpleGroups.reminder')}
                          </div>
                          <div className="text-base font-display font-bold font-mono-tabular text-orange-700 dark:text-orange-300 mt-0.5">
                            {fmtNum(
                              ev.countsBySimpleGroup?.reminder ??
                                ev.countsBySeverity.warning + ev.countsBySeverity.upcoming,
                            )}
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-sky-50/80 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/60">
                          <div className="text-[11px] text-sky-700 dark:text-sky-400 font-medium truncate">
                            {t('smartAlerts.simpleGroups.update')}
                          </div>
                          <div className="text-base font-display font-bold font-mono-tabular text-sky-700 dark:text-sky-300 mt-0.5">
                            {fmtNum(ev.countsBySimpleGroup?.update ?? ev.countsBySeverity.info)}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 pt-1 text-xs border-t border-slate-100 dark:border-slate-800">
                        <div>
                          <div className="text-slate-500 dark:text-slate-400">
                            {t('smartAlerts.debtMonitor.totalCustomerDebts')}
                          </div>
                          <div className="font-mono-tabular font-semibold text-[#101B35] dark:text-slate-100 mt-0.5">
                            {fmtMoney(ev.debtPortfolio.totalCustomerDebts, ev.currency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500 dark:text-slate-400">
                            {t('smartAlerts.categories.payable_debt')}
                          </div>
                          <div className="font-mono-tabular font-semibold text-[#101B35] dark:text-slate-100 mt-0.5">
                            {fmtMoney(ev.obligationsSummary.totalPayableAmount, ev.currency)}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* TAB 3: DEBT & PAYABLES MONITORING */}
      {activeTab === 'debts' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-display font-bold text-[#101B35] dark:text-slate-100">
                {t('smartAlerts.debtMonitor.title')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t('smartAlerts.debtMonitor.subtitle')}
              </p>
            </div>

            <button
              type="button"
              onClick={() => navigate('/debts')}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-orange-700 dark:text-orange-400 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 self-start sm:self-center"
            >
              <span>{t('smartAlerts.debtMonitor.openLedgerBtn')}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* 4 Debt KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-4 space-y-1.5 nx-card-hover">
              <div className="text-xs font-semibold text-[#101B35] dark:text-slate-300">
                {t('smartAlerts.debtMonitor.totalCustomerDebts')}
              </div>
              <MoneyText
                value={fmtMoney(debtPortfolio?.totalCustomerDebts ?? 0, activeBusiness.currency)}
                size="kpi"
                className="text-[#101B35] dark:text-slate-100"
              />
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                {t('dailyNotifications.kpis.invoicesCount', {
                  count: debtPortfolio?.openDebtsCount ?? 0,
                })}
              </div>
            </div>

            <div className="bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-900/70 rounded-xl p-4 space-y-1.5 nx-card-hover">
              <div className="text-xs font-semibold text-red-700 dark:text-red-400">
                {t('smartAlerts.debtMonitor.overdueDebts')}
              </div>
              <MoneyText
                value={fmtMoney(debtPortfolio?.overdueAmount ?? 0, activeBusiness.currency)}
                size="kpi"
                className="text-red-700 dark:text-red-300"
              />
              <div className="text-xs text-red-600/80 dark:text-red-400 font-mono-tabular">
                {t('dailyNotifications.kpis.invoicesCount', {
                  count: debtPortfolio?.overdueCount ?? 0,
                })}
              </div>
            </div>

            <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 rounded-xl p-4 space-y-1.5 nx-card-hover">
              <div className="text-xs font-semibold text-amber-800 dark:text-amber-400">
                {t('smartAlerts.debtMonitor.approachingDebts')}
              </div>
              <MoneyText
                value={fmtMoney(
                  (debtPortfolio?.dueTodayAmount ?? 0) + (debtPortfolio?.approachingAmount ?? 0),
                  activeBusiness.currency,
                )}
                size="kpi"
                className="text-amber-800 dark:text-amber-300"
              />
              <div className="text-xs text-amber-700/80 dark:text-amber-400 font-mono-tabular">
                {t('dailyNotifications.kpis.invoicesCount', {
                  count:
                    (debtPortfolio?.dueTodayCount ?? 0) + (debtPortfolio?.approachingCount ?? 0),
                })}
              </div>
            </div>

            <div className="bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/70 rounded-xl p-4 space-y-1.5 nx-card-hover">
              <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                {t('smartAlerts.debtMonitor.paidDebts')}
              </div>
              <MoneyText
                value={fmtMoney(debtPortfolio?.paidDebtsAmount ?? 0, activeBusiness.currency)}
                size="kpi"
                className="text-emerald-700 dark:text-emerald-300"
              />
              <div className="text-xs text-emerald-700/80 dark:text-emerald-400 font-mono-tabular">
                {t('dailyNotifications.kpis.invoicesCount', {
                  count: debtPortfolio?.paidInvoicesCount ?? 0,
                })}
              </div>
            </div>
          </div>

          {/* Orodha ya Wateja Wanaodaiwa */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-slate-100">
                {t('smartAlerts.debtMonitor.debtorsListTitle')}
              </h3>
              <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                {fmtNum(debtPortfolio?.debtors.length ?? 0)}
              </span>
            </div>

            {!debtPortfolio || debtPortfolio.debtors.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                {t('smartAlerts.debtMonitor.debtorsEmpty')}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="text-start px-5 py-3 font-medium">
                        {t('smartAlerts.debtMonitor.customerCol')}
                      </th>
                      <th className="text-end px-4 py-3 font-medium">
                        {t('smartAlerts.debtMonitor.invoicesCol')}
                      </th>
                      <th className="text-end px-4 py-3 font-medium">
                        {t('smartAlerts.debtMonitor.balanceCol')}
                      </th>
                      <th className="text-end px-4 py-3 font-medium">
                        {t('smartAlerts.debtMonitor.overdueCol')}
                      </th>
                      <th className="text-end px-4 py-3 font-medium">
                        {t('smartAlerts.debtMonitor.nextDueCol')}
                      </th>
                      <th className="text-end px-5 py-3 font-medium">
                        {t('smartAlerts.debtMonitor.actionCol')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {debtPortfolio.debtors.map((row) => (
                      <tr key={row.customerKey} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-3.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-[#101B35] dark:text-slate-100">
                              {row.customerName}
                            </span>
                            <StatusBadge
                              tone={
                                row.status === 'overdue'
                                  ? 'danger'
                                  : row.status === 'due_today' || row.status === 'approaching'
                                    ? 'warning'
                                    : 'neutral'
                              }
                            >
                              {row.status === 'overdue'
                                ? t('smartAlerts.debtMonitor.overdueDebts')
                                : row.status === 'due_today'
                                  ? t('dailyNotifications.debtAlertsSection.dueTodayLabel')
                                  : row.status === 'approaching'
                                    ? t('smartAlerts.debtMonitor.approachingDebts')
                                    : t('dailyNotifications.debtAlertsSection.noDueDateLabel')}
                            </StatusBadge>
                          </div>
                          {row.customerPhone && (
                            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular mt-0.5">
                              {row.customerPhone}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-end font-mono-tabular">
                          {fmtNum(row.invoiceCount)}
                        </td>
                        <td className="px-4 py-3.5 text-end font-mono-tabular font-bold text-[#101B35] dark:text-slate-100 whitespace-nowrap">
                          {fmtMoney(row.totalBalance, activeBusiness.currency)}
                        </td>
                        <td className="px-4 py-3.5 text-end font-mono-tabular font-semibold text-red-600 dark:text-red-400 whitespace-nowrap">
                          {row.overdueBalance > 0
                            ? fmtMoney(row.overdueBalance, activeBusiness.currency)
                            : '—'}
                        </td>
                        <td className="px-4 py-3.5 text-end font-mono-tabular text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {row.nextDueDate
                            ? fmtDate(row.nextDueDate)
                            : t('dailyNotifications.debtAlertsSection.notSet')}
                        </td>
                        <td className="px-5 py-3.5 text-end whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                `/reports?section=debts&customer=${encodeURIComponent(row.customerName)}`,
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#4F46E5] dark:text-indigo-400 hover:bg-indigo-50/50 dark:hover:bg-slate-800"
                          >
                            <span>{t('smartAlerts.debtMonitor.openLedgerBtn')}</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Madeni ya Kulipa & Malipo Yanayokaribia */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-slate-100">
                  {t('smartAlerts.debtMonitor.payablesTitle')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('smartAlerts.debtMonitor.payablesSubtitle')}
                </p>
              </div>
              <div className="text-sm font-display font-bold font-mono-tabular text-[#101B35] dark:text-slate-100">
                {fmtMoney(obligationsSummary?.totalPayableAmount ?? 0, activeBusiness.currency)}
              </div>
            </div>

            {!obligationsSummary || obligationsSummary.items.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                {t('smartAlerts.debtMonitor.payablesEmpty')}
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {obligationsSummary.items.map((item) => (
                  <div
                    key={`${item.sourceType}_${item.id}`}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <StatusBadge
                          tone={
                            item.status === 'overdue'
                              ? 'danger'
                              : item.status === 'due_today' || item.status === 'upcoming'
                                ? 'warning'
                                : 'neutral'
                          }
                        >
                          {item.status === 'overdue'
                            ? t('smartAlerts.debtMonitor.overdueDebts')
                            : item.status === 'due_today'
                              ? t('dailyNotifications.debtAlertsSection.dueTodayLabel')
                              : item.status === 'upcoming'
                                ? t('smartAlerts.categories.upcoming_payment')
                                : t('smartAlerts.obligations.statusUnpaid')}
                        </StatusBadge>
                        <span className="font-semibold text-[#101B35] dark:text-slate-100">
                          {item.title}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          · {t(`smartAlerts.obligations.types.${item.obligationType}`)}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                        {item.counterparty}
                        {item.dueDate ? ` · ${fmtDate(item.dueDate)}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <div className="text-sm font-display font-bold font-mono-tabular text-[#101B35] dark:text-slate-100">
                        {fmtMoney(item.amount, activeBusiness.currency)}
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate(item.route)}
                        className="inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#101B35] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <span>{t('smartAlerts.actions.openModule')}</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: DAILY REPORTS (Preserved Intact) */}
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

              {/* 6 Business Performance Summary KPIs */}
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

      {/* TAB 5: NOTIFICATION HISTORY */}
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
              {businesses.length > 1 && (
                <select
                  value={historyScope}
                  onChange={(e) => setHistoryScope(e.target.value as 'active' | 'all')}
                  className="px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium"
                >
                  <option value="active">{activeBusiness.name}</option>
                  <option value="all">
                    {t('smartAlerts.tabs.allBusinesses')} ({businesses.length})
                  </option>
                </select>
              )}

              <select
                value={historyCategoryFilter}
                onChange={(e) =>
                  setHistoryCategoryFilter(e.target.value as 'all' | BusinessNotificationCategory)
                }
                className="px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium"
              >
                <option value="all">{t('dailyNotifications.allCategories')}</option>
                {SMART_ALERT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {t(`smartAlerts.categories.${cat}`)}
                  </option>
                ))}
                <option value="stock_forecast">
                  {t('dailyNotifications.categoryLabels.stock_forecast')}
                </option>
                <option value="shipment_update">
                  {t('dailyNotifications.categoryLabels.shipment_update')}
                </option>
              </select>

              <select
                value={historyStatusFilter}
                onChange={(e) =>
                  setHistoryStatusFilter(e.target.value as 'all' | BusinessNotificationStatus)
                }
                className="px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium"
              >
                <option value="all">{t('smartAlerts.severities.all')}</option>
                <option value="active">Active</option>
                <option value="resolved">{t('smartAlerts.actions.resolve')}</option>
                <option value="dismissed">{t('smartAlerts.actions.dismiss')}</option>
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

          {historyLoadingAll && historyScope === 'all' ? (
            <div className="p-10 text-center space-y-2">
              <RefreshCw className="w-6 h-6 text-teal-600 animate-spin mx-auto" />
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('common.loading')}</p>
            </div>
          ) : filteredNotifications.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Bell className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t('dailyNotifications.emptyHistory')}
              </p>
            </div>
          ) : (
            <div>
              {groupedHistoryNotifications.map((dateGroup) => (
                <div key={dateGroup.dateKey}>
                  <div className="px-4 sm:px-5 py-2 bg-slate-50 dark:bg-slate-800/70 border-y border-slate-200 dark:border-slate-800 first:border-t-0">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      {dateGroup.label}
                    </span>
                    <span className="ml-2 text-[11px] font-mono-tabular text-slate-400">
                      ({dateGroup.items.length})
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {dateGroup.items.map((notif) => {
                      const simpleGroup = classifySimpleAlertGroup(notif);
                      const vis = getSimpleGroupVisual(simpleGroup);
                      const GroupIcon = vis.icon;
                      const normCat = normalizeSmartAlertCategory(notif.category);
                      const catLabel = t(`dailyNotifications.categoryLabels.${notif.category}`, {
                        defaultValue: t(`smartAlerts.categories.${normCat}`),
                      });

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
                              if (notif.businessId && notif.businessId !== activeBusiness.id) {
                                void switchBusiness(notif.businessId);
                              }
                              navigate(
                                notif.reportId && !notif.route
                                  ? `/alerts?tab=reports&report=${notif.reportId}`
                                  : notif.route || '/alerts',
                              );
                            }}
                            className="flex-1 text-start flex items-start gap-3 min-w-0"
                          >
                            <div
                              className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${vis.iconBox}`}
                            >
                              <GroupIcon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span
                                  className={`px-1.5 py-0.5 rounded border text-[11px] font-semibold ${vis.badge}`}
                                >
                                  {t(`smartAlerts.simpleGroups.${simpleGroup}`)}
                                </span>
                                <span className="font-semibold text-[#101B35] dark:text-slate-100 text-sm">
                                  {notif.title}
                                </span>
                                {notif.status && notif.status !== 'active' && (
                                  <StatusBadge tone={notif.status === 'resolved' ? 'success' : 'neutral'}>
                                    {notif.status === 'resolved'
                                      ? t('smartAlerts.actions.resolve')
                                      : t('smartAlerts.actions.dismiss')}
                                  </StatusBadge>
                                )}
                                {!notif.isRead && (
                                  <span className="text-[11px] font-semibold text-[#079B87] dark:text-teal-400">
                                    · {t('notificationCenter.unreadLabel')}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                                {notif.message}
                              </p>
                              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular">
                                {notif.businessName && (
                                  <span className="font-sans font-semibold text-slate-700 dark:text-slate-200">
                                    {notif.businessName}
                                  </span>
                                )}
                                <span>{catLabel}</span>
                                <span>· {notif.reportPeriod || fmtDate(notif.reportDate)}</span>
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
                                  if (notif.businessId && notif.businessId !== activeBusiness.id) {
                                    void switchBusiness(notif.businessId);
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
                            <button
                              type="button"
                              disabled={alertBusyId === notif.id}
                              onClick={() => void handleDeleteAlert(notif)}
                              aria-label={t('notificationCenter.deleteLabel')}
                              title={t('notificationCenter.deleteLabel')}
                              className="inline-flex items-center justify-center w-9 min-h-[38px] rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: SETTINGS, THRESHOLDS & PUSH */}
      {activeTab === 'settings' && (
        <div className="space-y-6">
          {/* Schedule, Thresholds & Categories */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <div className="text-[11px] font-semibold tracking-wider uppercase text-teal-700 dark:text-teal-400">
                  {t('settings.notificationPreferences.mipangilioTitle')}
                </div>
                <h2 className="text-base font-display font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {t('dailyNotifications.settingsTitle')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('dailyNotifications.settingsSubtitle')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {prefSavedNotice && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{t('dailyNotifications.savedPrefsToast')}</span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => navigate('/notifications/settings')}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-teal-700 dark:text-teal-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>{t('dailyNotifications.openDedicatedSettingsBtn')}</span>
                </button>
              </div>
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
                    tz: activeBusiness.timezone || DEFAULT_TIMEZONE,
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

            {/* Smart Alert Thresholds */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t('smartAlerts.settings.thresholdsHeading')}
                </h3>
                <button
                  type="button"
                  disabled={prefSaving}
                  onClick={() =>
                    void handleSavePrefs(
                      {
                        enabled: draftEnabled,
                        preferredTime: draftTime,
                        pushEnabled: draftPush,
                        categories: draftCats,
                      },
                      true,
                    )
                  }
                  className="px-4 min-h-[38px] rounded-lg bg-[#4F46E5] hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {t('common.save')}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t('smartAlerts.settings.monthlyBudgetLabel')} ({activeBusiness.currency})
                  </label>
                  <CurrencyInput
                    allowZero
                    allowDecimals={false}
                    currencyPrefix={activeBusiness.currency}
                    value={draftBudget}
                    onValueChange={(val) => setDraftBudget(val)}
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {t('smartAlerts.settings.monthlyBudgetHint')}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="alert-expiry-days"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    {t('smartAlerts.settings.expiryDaysLabel')}
                  </label>
                  <input
                    id="alert-expiry-days"
                    type="number"
                    min={1}
                    max={365}
                    value={draftExpiryDays}
                    onChange={(e) =>
                      setDraftExpiryDays(Number(e.target.value) || DEFAULT_EXPIRY_ALERT_DAYS)
                    }
                    className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#6366F1]/30 focus:border-[#6366F1]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="alert-payment-days"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    {t('smartAlerts.settings.paymentDaysLabel')}
                  </label>
                  <input
                    id="alert-payment-days"
                    type="number"
                    min={1}
                    max={90}
                    value={draftPaymentDays}
                    onChange={(e) =>
                      setDraftPaymentDays(Number(e.target.value) || DEFAULT_PAYMENT_REMINDER_DAYS)
                    }
                    className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#6366F1]/30 focus:border-[#6366F1]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="alert-sales-drop-pct"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    {t('smartAlerts.settings.salesDropPctLabel')}
                  </label>
                  <input
                    id="alert-sales-drop-pct"
                    type="number"
                    min={5}
                    max={95}
                    value={draftSalesDropPct}
                    onChange={(e) =>
                      setDraftSalesDropPct(
                        Number(e.target.value) || DEFAULT_SALES_DROP_THRESHOLD_PCT,
                      )
                    }
                    className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#6366F1]/30 focus:border-[#6366F1]"
                  />
                </div>
              </div>
            </div>

            {/* Category Toggles (All 9 Smart Alert Switches) */}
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
                      key: 'payments',
                      label: t('dailyNotifications.catPayments'),
                      desc: t('dailyNotifications.catPaymentsDesc'),
                    },
                    {
                      key: 'lowStock',
                      label: t('dailyNotifications.catLowStock'),
                      desc: t('dailyNotifications.catLowStockDesc'),
                    },
                    {
                      key: 'expiringStock',
                      label: t('smartAlerts.settings.catExpiringStock'),
                      desc: t('smartAlerts.settings.catExpiringStockDesc'),
                    },
                    {
                      key: 'salesReports',
                      label: t('dailyNotifications.catSalesReports'),
                      desc: t('dailyNotifications.catSalesReportsDesc'),
                    },
                    {
                      key: 'salesPerformance',
                      label: t('smartAlerts.settings.catSalesPerformance'),
                      desc: t('smartAlerts.settings.catSalesPerformanceDesc'),
                    },
                    {
                      key: 'expenseAlerts',
                      label: t('dailyNotifications.catExpenseAlerts'),
                      desc: t('dailyNotifications.catExpenseAlertsDesc'),
                    },
                    {
                      key: 'expenseBudget',
                      label: t('smartAlerts.settings.catExpenseBudget'),
                      desc: t('smartAlerts.settings.catExpenseBudgetDesc'),
                    },
                    {
                      key: 'keyActivities',
                      label: t('smartAlerts.settings.catKeyActivities'),
                      desc: t('smartAlerts.settings.catKeyActivitiesDesc'),
                    },
                    {
                      key: 'aiInsights',
                      label: t('dailyNotifications.catAiInsights'),
                      desc: t('dailyNotifications.catAiInsightsDesc'),
                    },
                    {
                      key: 'liveTracking',
                      label: t('dailyNotifications.catLiveTracking'),
                      desc: t('dailyNotifications.catLiveTrackingDesc'),
                    },
                    {
                      key: 'systemAnnouncements',
                      label: t('dailyNotifications.catSystemAnnouncements'),
                      desc: t('dailyNotifications.catSystemAnnouncementsDesc'),
                    },
                  ] as Array<{
                    key: keyof NotificationCategoriesConfig;
                    label: string;
                    desc: string;
                  }>
                ).map((cat) => {
                  const checked = draftCats[cat.key] !== false;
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

              <div className="flex flex-col items-end gap-1">
                <span
                  className={`inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-bold tracking-wide border ${
                    accuratePushStatus === 'ENABLED'
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                      : accuratePushStatus === 'DENIED'
                        ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                        : accuratePushStatus === 'NOT CONFIGURED'
                          ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                          : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {accuratePushStatus}
                </span>
                <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                  {t('dailyNotifications.permissionStatus')}:{' '}
                  <span className="font-semibold text-slate-800 dark:text-slate-200 uppercase">
                    {pushPermissionState}
                  </span>
                </div>
              </div>
            </div>

            {pushStatusMsg && (
              <div
                className={`p-3.5 rounded-xl border text-xs leading-relaxed space-y-1 break-words ${
                  pushStatusTone === 'ok'
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                    : pushStatusTone === 'warn'
                      ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                      : pushStatusTone === 'err'
                        ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                        : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                <div>{pushStatusMsg}</div>
                {pushErrorMeta && (pushErrorMeta.code || pushErrorMeta.detail) && (
                  <div className="font-mono text-[11px] opacity-85 pt-0.5 break-all">
                    {pushErrorMeta.code ? `code=${pushErrorMeta.code}` : ''}
                    {pushErrorMeta.code && pushErrorMeta.detail ? ' · ' : ''}
                    {pushErrorMeta.detail || ''}
                  </div>
                )}
              </div>
            )}

            {!vapidConfigured && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200">
                {t('dailyNotifications.vapidHint')}
              </div>
            )}

            {(pushPermissionState === 'denied' ||
              pushDiagnostics?.notificationPermission === 'denied') && (
              <ChromeSiteSettingsButton
                origin={pushDiagnostics?.origin}
                onRecheck={() => void refreshPushDiagnostics()}
              />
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

              <button
                type="button"
                onClick={() => void handleSendPushTest()}
                disabled={pushTestBusy || activeTokens.length === 0}
                className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 text-xs font-semibold text-teal-700 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950/70 disabled:opacity-50"
              >
                <BellRing className={`w-4 h-4 ${pushTestBusy ? 'animate-pulse' : ''}`} />
                <span>{t('dailyNotifications.sendPushTestBtn')}</span>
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
            {pushDiagnostics && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {t('dailyNotifications.pushDiagnosticsTitle')}
                  </div>
                  <button
                    type="button"
                    disabled={pushDiagBusy}
                    onClick={() => void refreshPushDiagnostics()}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#079B87] dark:text-teal-400 hover:underline disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${pushDiagBusy ? 'animate-spin' : ''}`} />
                    <span>{t('dailyNotifications.pushDiagnosticsRefresh')}</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px] font-mono">
                  <div className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 truncate">
                    <span className="text-slate-500 dark:text-slate-400">origin: </span>
                    <span className="text-slate-800 dark:text-slate-100">{pushDiagnostics.origin}</span>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 truncate">
                    <span className="text-slate-500 dark:text-slate-400">runtime: </span>
                    <span className="text-slate-800 dark:text-slate-100">
                      {pushDiagnostics.isTwa
                        ? `TWA (${pushDiagnostics.twaPackage})`
                        : pushDiagnostics.isWebView
                          ? 'Android WebView'
                          : pushDiagnostics.isIframe
                            ? 'Iframe'
                            : pushDiagnostics.isStandalone
                              ? 'Standalone PWA'
                              : pushDiagnostics.isAndroid
                                ? 'Android Browser'
                                : 'Browser'}
                    </span>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 truncate">
                    <span className="text-slate-500 dark:text-slate-400">Notification.permission: </span>
                    <span className="text-slate-800 dark:text-slate-100 font-semibold">
                      {pushDiagnostics.notificationPermission}
                    </span>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 truncate">
                    <span className="text-slate-500 dark:text-slate-400">Permissions API: </span>
                    <span className="text-slate-800 dark:text-slate-100 font-semibold">
                      {pushDiagnostics.permissionsApiState}
                    </span>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 truncate">
                    <span className="text-slate-500 dark:text-slate-400">SW / PushManager: </span>
                    <span className="text-slate-800 dark:text-slate-100">
                      {pushDiagnostics.swState} / {pushDiagnostics.hasPushManager ? 'yes' : 'no'}
                    </span>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 truncate">
                    <span className="text-slate-500 dark:text-slate-400">HTTPS / VAPID: </span>
                    <span className="text-slate-800 dark:text-slate-100">
                      {pushDiagnostics.isSecureContext ? 'yes' : 'no'} /{' '}
                      {pushDiagnostics.vapidConfigured
                        ? pushDiagnostics.vapidValidFormat
                          ? 'valid'
                          : 'invalid'
                        : 'missing'}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
