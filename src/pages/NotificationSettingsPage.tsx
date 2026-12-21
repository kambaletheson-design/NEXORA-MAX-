import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  ArrowLeft,
  BellOff,
  BellRing,
  Bot,
  CheckCircle2,
  Download,
  FileBarChart,
  Megaphone,
  Package,
  RefreshCw,
  ShoppingBag,
  Smartphone,
  Trash2,
  Truck,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { ChromeSiteSettingsButton } from '../components/notifications/ChromeSiteSettingsButton';
import {
  getPushEnvironmentDiagnostics,
  removePushToken,
  type PushEnvironmentDiagnostics,
} from '../services/dailyNotificationService';
import { getResolvedVapidPublicKey } from '../lib/firebase';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import { DEFAULT_DAILY_NOTIFICATION_TIME } from '../../shared/dailyReportCalculator';
import {
  DEFAULT_TIMEZONE,
  resolveAccuratePushStatus,
  type AccuratePushStatus,
} from '../../shared/pushNotificationEngine';
import {
  ALL_INSTANT_EVENT_TYPES,
  DEFAULT_EVENING_TIME,
  DEFAULT_INSTANT_EVENTS_CONFIG,
  DEFAULT_MORNING_TIME,
  DEFAULT_QUIET_END,
  DEFAULT_QUIET_START,
  type InstantEventType,
} from '../../shared/automatedNotificationsEngine';
import { registerInstantPushReconnectListener } from '../services/instantNotificationService';
import {
  DEFAULT_NOTIFICATION_CATEGORIES,
  type NotificationCategoriesConfig,
  type SupportedLanguage,
} from '../types/domain';

const TIMEZONE_OPTIONS = [
  'Africa/Dar_es_Salaam',
  'Africa/Nairobi',
  'Africa/Kampala',
  'Africa/Kigali',
  'Africa/Bujumbura',
  'Africa/Kinshasa',
  'Africa/Lubumbashi',
  'Africa/Juba',
  'Africa/Mogadishu',
  'Africa/Addis_Ababa',
  'Africa/Johannesburg',
  'Africa/Lagos',
  'Europe/London',
  'Europe/Paris',
  'UTC',
];

interface CategoryToggleRow {
  id: string;
  labelKey: string;
  descKey: string;
  icon: typeof ShoppingBag;
  iconClass: string;
  isOn: (cats: NotificationCategoriesConfig) => boolean;
  toggle: (cats: NotificationCategoriesConfig, next: boolean) => NotificationCategoriesConfig;
}

const SEVEN_CATEGORY_ROWS: CategoryToggleRow[] = [
  {
    id: 'sales',
    labelKey: 'dailyNotifications.categorySalesLabel',
    descKey: 'dailyNotifications.categorySalesDesc',
    icon: ShoppingBag,
    iconClass: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800',
    isOn: (c) => c.salesReports !== false && c.salesPerformance !== false,
    toggle: (c, next) => ({ ...c, salesReports: next, salesPerformance: next }),
  },
  {
    id: 'inventory',
    labelKey: 'dailyNotifications.categoryInventoryLabel',
    descKey: 'dailyNotifications.categoryInventoryDesc',
    icon: Package,
    iconClass: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800',
    isOn: (c) => c.lowStock !== false,
    toggle: (c, next) => ({ ...c, lowStock: next, expiringStock: next }),
  },
  {
    id: 'debts',
    labelKey: 'dailyNotifications.categoryDebtsLabel',
    descKey: 'dailyNotifications.categoryDebtsDesc',
    icon: Wallet,
    iconClass: 'bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 border-purple-200 dark:border-purple-800',
    isOn: (c) => c.payments !== false,
    toggle: (c, next) => ({ ...c, payments: next }),
  },
  {
    id: 'reports',
    labelKey: 'dailyNotifications.categoryReportsLabel',
    descKey: 'dailyNotifications.categoryReportsDesc',
    icon: FileBarChart,
    iconClass: 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800',
    isOn: (c) => c.dailySummary !== false,
    toggle: (c, next) => ({ ...c, dailySummary: next }),
  },
  {
    id: 'ai_insights',
    labelKey: 'dailyNotifications.catAiInsights',
    descKey: 'dailyNotifications.catAiInsightsDesc',
    icon: Bot,
    iconClass: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800',
    isOn: (c) => c.aiInsights !== false,
    toggle: (c, next) => ({ ...c, aiInsights: next }),
  },
  {
    id: 'live_tracking',
    labelKey: 'dailyNotifications.catLiveTracking',
    descKey: 'dailyNotifications.catLiveTrackingDesc',
    icon: Truck,
    iconClass: 'bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 border-teal-200 dark:border-teal-800',
    isOn: (c) => c.liveTracking !== false,
    toggle: (c, next) => ({ ...c, liveTracking: next }),
  },
  {
    id: 'system_announcements',
    labelKey: 'dailyNotifications.catSystemAnnouncements',
    descKey: 'dailyNotifications.catSystemAnnouncementsDesc',
    icon: Megaphone,
    iconClass: 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border-rose-200 dark:border-rose-800',
    isOn: (c) => c.systemAnnouncements !== false,
    toggle: (c, next) => ({ ...c, systemAnnouncements: next }),
  },
];

function statusBadgeStyle(status: AccuratePushStatus): string {
  switch (status) {
    case 'ENABLED':
      return 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300';
    case 'DENIED':
      return 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300';
    case 'NOT CONFIGURED':
      return 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200';
    case 'DISABLED':
    default:
      return 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300';
  }
}

export function NotificationSettingsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    language,
    activeBusiness,
    notificationPreferences,
    saveNotificationPreferences,
    fcmTokens,
    pushPermissionState,
    enablePushNotifications,
    disablePushNotifications,
    fmtDateTime,
  } = useAuth();
  const { canInstall, isInstalled, promptInstall } = usePWAInstall();

  const [draftCats, setDraftCats] = useState<NotificationCategoriesConfig>(() => ({
    ...DEFAULT_NOTIFICATION_CATEGORIES,
    ...(notificationPreferences?.categories || {}),
  }));
  const [draftPush, setDraftPush] = useState<boolean>(
    Boolean(notificationPreferences?.pushEnabled),
  );
  const [morningEnabled, setMorningEnabled] = useState<boolean>(
    notificationPreferences?.morningEnabled !== false,
  );
  const [morningTime, setMorningTime] = useState<string>(
    notificationPreferences?.morningTime || DEFAULT_MORNING_TIME,
  );
  const [eveningEnabled, setEveningEnabled] = useState<boolean>(
    notificationPreferences?.eveningEnabled !== false,
  );
  const [eveningTime, setEveningTime] = useState<string>(
    notificationPreferences?.eveningTime || DEFAULT_EVENING_TIME,
  );
  const [quietEnabled, setQuietEnabled] = useState<boolean>(
    Boolean(notificationPreferences?.quietHours?.enabled),
  );
  const [quietStart, setQuietStart] = useState<string>(
    notificationPreferences?.quietHours?.start || DEFAULT_QUIET_START,
  );
  const [quietEnd, setQuietEnd] = useState<string>(
    notificationPreferences?.quietHours?.end || DEFAULT_QUIET_END,
  );
  const [notifTimezone, setNotifTimezone] = useState<string>(
    notificationPreferences?.timezone || activeBusiness?.timezone || DEFAULT_TIMEZONE,
  );
  const [notifLang, setNotifLang] = useState<SupportedLanguage>(
    (notificationPreferences?.language as SupportedLanguage) || language || 'sw',
  );
  const [instantEvents, setInstantEvents] = useState<Record<InstantEventType, boolean>>(() => ({
    ...DEFAULT_INSTANT_EVENTS_CONFIG,
    ...(notificationPreferences?.instantEvents || {}),
  }));
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [pushBusy, setPushBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<{
    tone: 'ok' | 'warn' | 'err' | 'info';
    text: string;
    detail?: string;
  } | null>(null);

  const [diagnostics, setDiagnostics] = useState<PushEnvironmentDiagnostics | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const [serverConfigured, setServerConfigured] = useState<boolean | null>(null);
  const [removingTokenId, setRemovingTokenId] = useState<string | null>(null);

  useEffect(() => {
    registerInstantPushReconnectListener();
  }, []);

  useEffect(() => {
    setDraftCats({
      ...DEFAULT_NOTIFICATION_CATEGORIES,
      ...(notificationPreferences?.categories || {}),
    });
    setDraftPush(Boolean(notificationPreferences?.pushEnabled));
    setMorningEnabled(notificationPreferences?.morningEnabled !== false);
    setMorningTime(notificationPreferences?.morningTime || DEFAULT_MORNING_TIME);
    setEveningEnabled(notificationPreferences?.eveningEnabled !== false);
    setEveningTime(notificationPreferences?.eveningTime || DEFAULT_EVENING_TIME);
    setQuietEnabled(Boolean(notificationPreferences?.quietHours?.enabled));
    setQuietStart(notificationPreferences?.quietHours?.start || DEFAULT_QUIET_START);
    setQuietEnd(notificationPreferences?.quietHours?.end || DEFAULT_QUIET_END);
    setNotifTimezone(
      notificationPreferences?.timezone || activeBusiness?.timezone || DEFAULT_TIMEZONE,
    );
    setNotifLang((notificationPreferences?.language as SupportedLanguage) || language || 'sw');
    setInstantEvents({
      ...DEFAULT_INSTANT_EVENTS_CONFIG,
      ...(notificationPreferences?.instantEvents || {}),
    });
  }, [notificationPreferences, activeBusiness?.timezone, language]);

  const refreshStatus = async () => {
    setDiagBusy(true);
    try {
      const diag = await getPushEnvironmentDiagnostics();
      setDiagnostics(diag);
      if (user) {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/notifications/push-status', {
          headers: { Authorization: `Bearer ${idToken}` },
        }).catch(() => null);
        if (res && res.ok) {
          const data = (await res.json().catch(() => null)) as { configured?: boolean } | null;
          setServerConfigured(Boolean(data?.configured));
        }
      }
    } finally {
      setDiagBusy(false);
    }
  };

  useEffect(() => {
    void refreshStatus();
  }, [user?.uid]);

  const activeTokens = fcmTokens.filter((tok) => tok.enabled);
  const vapidConfigured = Boolean(getResolvedVapidPublicKey());
  const pushStatus = resolveAccuratePushStatus({
    permission: diagnostics ? diagnostics.notificationPermission : pushPermissionState,
    vapidConfigured: diagnostics ? diagnostics.vapidConfigured : vapidConfigured,
    vapidValidFormat: diagnostics ? diagnostics.vapidValidFormat : vapidConfigured,
    isSupportedEnvironment: diagnostics
      ? diagnostics.isSecureContext &&
        !diagnostics.isIframe &&
        !diagnostics.isWebView &&
        diagnostics.hasPushManager
      : pushPermissionState !== 'unsupported',
    pushEnabled: Boolean(draftPush && notificationPreferences?.pushEnabled !== false),
    activeTokenCount: activeTokens.length,
    serverConfigured,
  });

  const persistFullPreferences = async (overrides?: {
    categories?: NotificationCategoriesConfig;
    instantEvents?: Record<InstantEventType, boolean>;
  }) => {
    if (!activeBusiness) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await saveNotificationPreferences({
        enabled: notificationPreferences?.enabled ?? true,
        preferredTime: morningTime || DEFAULT_DAILY_NOTIFICATION_TIME,
        pushEnabled: draftPush,
        categories: overrides?.categories || draftCats,
        timezone: notifTimezone || activeBusiness.timezone || DEFAULT_TIMEZONE,
        language: notifLang,
        morningEnabled,
        morningTime,
        eveningEnabled,
        eveningTime,
        quietHours: {
          enabled: quietEnabled,
          start: quietStart,
          end: quietEnd,
        },
        instantEvents: overrides?.instantEvents || instantEvents,
      });
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2200);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleCategory = async (row: CategoryToggleRow) => {
    if (!activeBusiness) return;
    const currentlyOn = row.isOn(draftCats);
    const nextCats = row.toggle(draftCats, !currentlyOn);
    setDraftCats(nextCats);
    await persistFullPreferences({ categories: nextCats });
  };

  const handleToggleInstantEvent = async (eventKey: InstantEventType) => {
    const next = { ...instantEvents, [eventKey]: !instantEvents[eventKey] };
    setInstantEvents(next);
    await persistFullPreferences({ instantEvents: next });
  };

  const detectedTz =
    typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIMEZONE
      : DEFAULT_TIMEZONE;
  const timezoneChoices = Array.from(new Set([detectedTz, notifTimezone, ...TIMEZONE_OPTIONS]));

  const handleEnablePush = async () => {
    setPushBusy(true);
    setPushFeedback(null);
    setErrorMsg(null);
    try {
      const res = await enablePushNotifications();
      if (res.permission === 'granted' && res.fcmToken && res.errorCode !== 'firestore_save_failed') {
        setDraftPush(true);
        setPushFeedback({ tone: 'ok', text: res.message });
      } else if (res.permission === 'denied') {
        setPushFeedback({
          tone: 'err',
          text: res.message,
          detail: res.errorCode ? `code=${res.errorCode}` : undefined,
        });
      } else {
        setPushFeedback({
          tone: 'warn',
          text: res.message,
          detail: res.errorCode ? `code=${res.errorCode}` : undefined,
        });
      }
      void refreshStatus();
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    setPushBusy(true);
    setPushFeedback(null);
    setErrorMsg(null);
    try {
      await disablePushNotifications();
      setDraftPush(false);
      setPushFeedback({ tone: 'info', text: t('dailyNotifications.pushDisabledNotice') });
      void refreshStatus();
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendTest = async () => {
    if (!user || !activeBusiness || testBusy) return;
    if (activeTokens.length === 0) {
      setPushFeedback({ tone: 'warn', text: t('dailyNotifications.pushTestNoDevices') });
      return;
    }
    setTestBusy(true);
    setPushFeedback(null);
    try {
      const idToken = await user.getIdToken();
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
          title: `NEXORA MAX · ${activeBusiness.name}`,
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
        await Promise.allSettled(json.invalidTokenIds.map((id) => removePushToken(id)));
      }
      if (res.status === 503 || json.mode === 'missing_service_account') {
        setServerConfigured(false);
        setPushFeedback({ tone: 'warn', text: t('dailyNotifications.pushTestUnconfigured') });
      } else if (res.ok && Number(json.sentCount || json.successCount || 0) > 0) {
        setPushFeedback({
          tone: 'ok',
          text: t('dailyNotifications.pushTestSuccess', {
            count: Number(json.sentCount || json.successCount || 0),
          }),
        });
      } else {
        setPushFeedback({
          tone: 'err',
          text: json.error || t('dailyNotifications.pushTestFailed'),
        });
      }
    } catch {
      setPushFeedback({ tone: 'err', text: t('dailyNotifications.pushTestFailed') });
    } finally {
      setTestBusy(false);
    }
  };

  const handleRemoveDevice = async (tokenId: string) => {
    setRemovingTokenId(tokenId);
    try {
      await removePushToken(tokenId);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setRemovingTokenId(null);
    }
  };

  if (!activeBusiness) return null;

  return (
    <div className="space-y-6 max-w-4xl mx-auto overflow-x-hidden pb-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/notifications')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
            <span>{t('dailyNotifications.backToNotificationsBtn')}</span>
          </button>
          <h1 className="text-xl sm:text-2xl font-display font-bold text-slate-900 dark:text-slate-100">
            {t('dailyNotifications.dedicatedSettingsTitle')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            {t('dailyNotifications.dedicatedSettingsSubtitle')}
          </p>
        </div>
        {savedNotice && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4" />
            <span>{t('dailyNotifications.savedPrefsToast')}</span>
          </span>
        )}
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Push Status & Controls Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-display font-semibold text-slate-900 dark:text-slate-100">
                {t('dailyNotifications.pushTitle')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-xl">
                {t('dailyNotifications.pushSubtitle')}
              </p>
            </div>
          </div>

          <div className="flex flex-col items-start sm:items-end gap-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t('dailyNotifications.pushStateLabel')}
            </div>
            <span
              className={`inline-flex items-center px-3 py-1 rounded-md text-xs font-bold tracking-wide border ${statusBadgeStyle(pushStatus)}`}
            >
              {pushStatus}
            </span>
          </div>
        </div>

        {pushStatus === 'NOT CONFIGURED' && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
            {t('dailyNotifications.pushNotConfiguredHint')}
          </div>
        )}

        {pushStatus === 'DENIED' && (
          <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 space-y-2.5">
            <div className="flex items-start gap-2 text-xs font-semibold text-rose-900 dark:text-rose-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{t('dailyNotifications.pushDeniedGuideTitle')}</span>
            </div>
            <ol className="list-decimal list-inside space-y-1 text-xs text-rose-800 dark:text-rose-300">
              <li>{t('dailyNotifications.pushDeniedGuideStep1')}</li>
              <li>{t('dailyNotifications.pushDeniedGuideStep2')}</li>
              <li>{t('dailyNotifications.pushDeniedGuideStep3')}</li>
            </ol>
            <ChromeSiteSettingsButton
              origin={diagnostics?.origin}
              onRecheck={() => void refreshStatus()}
            />
          </div>
        )}

        {pushFeedback && (
          <div
            className={`p-3.5 rounded-xl border text-xs leading-relaxed space-y-1 break-words ${
              pushFeedback.tone === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                : pushFeedback.tone === 'warn'
                  ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                  : pushFeedback.tone === 'err'
                    ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                    : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <div>{pushFeedback.text}</div>
            {pushFeedback.detail && (
              <div className="font-mono text-[11px] opacity-80">{pushFeedback.detail}</div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          {pushStatus !== 'ENABLED' ? (
            <button
              type="button"
              onClick={() => void handleEnablePush()}
              disabled={pushBusy || pushPermissionState === 'unsupported'}
              className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors disabled:opacity-50"
            >
              <BellRing className="w-4 h-4" />
              <span>{t('dailyNotifications.enableNotificationsBtn')}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleDisablePush()}
              disabled={pushBusy}
              className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <BellOff className="w-4 h-4" />
              <span>{t('dailyNotifications.disableNotificationsBtn')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleSendTest()}
            disabled={testBusy || activeTokens.length === 0}
            className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 text-xs font-semibold text-teal-700 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950/70 disabled:opacity-50"
          >
            <BellRing className={`w-4 h-4 ${testBusy ? 'animate-pulse' : ''}`} />
            <span>{t('dailyNotifications.sendPushTestBtn')}</span>
          </button>

          <button
            type="button"
            onClick={() => void refreshStatus()}
            disabled={diagBusy}
            className="inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${diagBusy ? 'animate-spin' : ''}`} />
            <span>{t('dailyNotifications.pushDiagnosticsRefresh')}</span>
          </button>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {t('dailyNotifications.apkTestReminder')}
        </p>

        {/* Registered Devices */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            {t('dailyNotifications.activeDevices')} ({activeTokens.length})
          </div>
          {activeTokens.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('dailyNotifications.noDevicesRegistered')}
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {activeTokens.map((tok) => (
                <div
                  key={tok.id}
                  className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-mono text-slate-700 dark:text-slate-200 truncate">
                      {tok.platform} · {tok.token.slice(0, 14)}…
                    </div>
                    {Boolean(tok.updatedAt) && (
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        {fmtDateTime(tok.updatedAt)}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                      {t('dailyNotifications.deviceActiveLabel')}
                    </span>
                    <button
                      type="button"
                      disabled={removingTokenId === tok.id}
                      onClick={() => void handleRemoveDevice(tok.id)}
                      aria-label={t('dailyNotifications.deviceRemoveLabel')}
                      title={t('dailyNotifications.deviceRemoveLabel')}
                      className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* PWA Installation Guidance for reliable Android / iOS / Desktop push notifications */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
            <Download className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
            <span>
              {isInstalled
                ? t('offline.pwaInstalled', { defaultValue: 'Installed as App' })
                : language === 'sw'
                  ? 'Sakinisha Programu ya NEXORAMAX (PWA)'
                  : language === 'fr'
                    ? 'Installer l’application NEXORAMAX (PWA)'
                    : 'Install NEXORAMAX App (PWA)'}
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
            {isInstalled
              ? language === 'sw'
                ? 'Programu imesakinishwa kwenye kifaa hiki kwa ajili ya arifa bora za Android, PWA na kompyuta.'
                : language === 'fr'
                  ? 'Application installée sur cet appareil pour recevoir les notifications push de manière optimale.'
                  : 'App is installed on this device for optimal Android, PWA, and desktop notification delivery.'
              : language === 'sw'
                ? 'Kwa arifa za uhakika hata programu ikiwa imefungwa: Android Chrome (Menyu ⋮ → Sakinisha programu / Add to Home screen). iPhone Safari (Shiriki → Add to Home Screen, iOS 16.4+).'
                : language === 'fr'
                  ? 'Pour des notifications fiables même lorsque l’app est fermée : Android Chrome (Menu ⋮ → Installer l’application). iPhone Safari (Partager → Sur l’écran d’accueil, iOS 16.4+).'
                  : 'For reliable notifications even when the app is closed: Android Chrome (Menu ⋮ → Install app / Add to Home screen). iPhone Safari (Share → Add to Home Screen, iOS 16.4+).'}
          </p>
        </div>
        {isInstalled ? (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300 shrink-0 self-start sm:self-center">
            <CheckCircle2 className="w-4 h-4" />
            <span>{t('offline.pwaInstalled', { defaultValue: 'Installed' })}</span>
          </span>
        ) : canInstall ? (
          <button
            type="button"
            onClick={() => void promptInstall()}
            className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition-colors shrink-0 self-start sm:self-center"
          >
            <Download className="w-4 h-4" />
            <span>{t('offline.installAppBtn', { defaultValue: 'Install App' })}</span>
          </button>
        ) : null}
      </div>

      {/* Automated Morning (07:00) & Evening (19:00) Briefings, Quiet Hours, Timezone & Language */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-display font-semibold text-slate-900 dark:text-slate-100">
              {t('autoNotif.scheduleTitle', { defaultValue: 'Automated Daily Briefings' })}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('autoNotif.channelNote', {
                defaultValue: 'Delivered via NEXORA In-App + Firebase Push (FCM). No WhatsApp or SMS dependency.',
              })}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => void persistFullPreferences()}
            className="px-4 min-h-[40px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-50"
          >
            {saving ? t('common.saving', { defaultValue: 'Saving...' }) : t('autoNotif.saveScheduleBtn', { defaultValue: 'Save schedule' })}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t('autoNotif.morningLabel', { defaultValue: 'Morning briefing' })}
              </span>
              <input
                type="checkbox"
                checked={morningEnabled}
                onChange={(e) => setMorningEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#079B87]"
              />
            </div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400">
              {t('autoNotif.deliveryTimeLabel', { defaultValue: 'Local delivery time' })}
              <input
                type="time"
                value={morningTime}
                disabled={!morningEnabled}
                onChange={(e) => setMorningTime(e.target.value)}
                className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono disabled:opacity-50"
              />
            </label>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t('autoNotif.eveningLabel', { defaultValue: 'Evening summary' })}
              </span>
              <input
                type="checkbox"
                checked={eveningEnabled}
                onChange={(e) => setEveningEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#079B87]"
              />
            </div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400">
              {t('autoNotif.deliveryTimeLabel', { defaultValue: 'Local delivery time' })}
              <input
                type="time"
                value={eveningTime}
                disabled={!eveningEnabled}
                onChange={(e) => setEveningTime(e.target.value)}
                className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono disabled:opacity-50"
              />
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
            {t('autoNotif.timezoneLabel', { defaultValue: 'Timezone' })}
            <select
              value={notifTimezone}
              onChange={(e) => setNotifTimezone(e.target.value)}
              className="mt-1 w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            >
              {timezoneChoices.map((tz) => (
                <option key={tz} value={tz}>
                  {tz === detectedTz ? `${tz} (local)` : tz}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-medium text-slate-700 dark:text-slate-200">
            {t('autoNotif.languageLabel', { defaultValue: 'Notification language' })}
            <select
              value={notifLang}
              onChange={(e) => setNotifLang(e.target.value as SupportedLanguage)}
              className="mt-1 w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            >
              <option value="sw">Kiswahili</option>
              <option value="en">English</option>
              <option value="fr">Français</option>
            </select>
          </label>
        </div>

        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t('autoNotif.quietHoursTitle', { defaultValue: 'Quiet hours' })}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('autoNotif.quietHoursDesc', { defaultValue: 'Hold push alerts during quiet hours; in-app notifications are still saved.' })}
              </div>
            </div>
            <input
              type="checkbox"
              checked={quietEnabled}
              onChange={(e) => setQuietEnabled(e.target.checked)}
              className="w-4 h-4 accent-[#079B87]"
            />
          </div>
          {quietEnabled && (
            <div className="grid grid-cols-2 gap-3 pt-1">
              <label className="block text-[11px] text-slate-500">
                {t('autoNotif.quietStart', { defaultValue: 'Start' })}
                <input
                  type="time"
                  value={quietStart}
                  onChange={(e) => setQuietStart(e.target.value)}
                  className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </label>
              <label className="block text-[11px] text-slate-500">
                {t('autoNotif.quietEnd', { defaultValue: 'End' })}
                <input
                  type="time"
                  value={quietEnd}
                  onChange={(e) => setQuietEnd(e.target.value)}
                  className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                />
              </label>
            </div>
          )}
        </div>

        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            {t('autoNotif.instantEventsTitle', { defaultValue: 'Instant event notifications' })}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {ALL_INSTANT_EVENT_TYPES.map((evKey) => (
              <label
                key={evKey}
                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/30 text-xs cursor-pointer"
              >
                <span className="font-medium text-slate-800 dark:text-slate-100">
                  {t(`autoNotif.events.${evKey}`, { defaultValue: evKey.replace(/_/g, ' ') })}
                </span>
                <input
                  type="checkbox"
                  checked={instantEvents[evKey] !== false}
                  disabled={saving}
                  onChange={() => void handleToggleInstantEvent(evKey)}
                  className="w-4 h-4 accent-[#079B87]"
                />
              </label>
            ))}
          </div>
        </div>
      </div>

      {/* 7 Independent Category Toggles */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
          <h2 className="text-base font-display font-semibold text-slate-900 dark:text-slate-100">
            {t('dailyNotifications.categoryGroupTitle')}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {activeBusiness.name}
          </p>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {SEVEN_CATEGORY_ROWS.map((row) => {
            const Icon = row.icon;
            const checked = row.isOn(draftCats);
            return (
              <div
                key={row.id}
                className="py-3.5 first:pt-0 last:pb-0 flex items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${row.iconClass}`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {t(row.labelKey)}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {t(row.descKey)}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={checked}
                  disabled={saving}
                  onClick={() => void handleToggleCategory(row)}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:opacity-50 ${
                    checked ? 'bg-[#079B87]' : 'bg-slate-300 dark:bg-slate-700'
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
  );
}
