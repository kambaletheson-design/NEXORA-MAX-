import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, ArrowUpRight, Bell, CheckCircle2, Clock } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { CurrencyInput } from './CurrencyInput';
import { TimezoneSelector } from './TimezoneSelector';
import { formatLiveTimezoneClock, MAX_FINANCIAL_AMOUNT } from '../../lib/format';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import {
  DEFAULT_EXPIRY_ALERT_DAYS,
  DEFAULT_PAYMENT_REMINDER_DAYS,
  DEFAULT_SALES_DROP_THRESHOLD_PCT,
} from '../../../shared/smartAlertsEngine';
import {
  DEFAULT_DAILY_NOTIFICATION_TIME,
  isValidPreferredTime,
} from '../../../shared/dailyReportCalculator';
import { DEFAULT_TIMEZONE } from '../../../shared/pushNotificationEngine';
import {
  DEFAULT_BUSINESS_NOTIFICATIONS,
  DEFAULT_NOTIFICATION_CATEGORIES,
  type BusinessNotifications,
  type NotificationCategoriesConfig,
} from '../../types/domain';

interface NotificationPreferencesProps {
  highlighted?: boolean;
}

const PRESET_MORNING_TIMES = ['06:00', '07:00', '08:00', '09:00'] as const;

export function NotificationPreferences({ highlighted = false }: NotificationPreferencesProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    activeBusiness,
    notificationPreferences,
    saveNotificationPreferences,
    updateActiveBusinessSettings,
  } = useAuth();

  const resolvedEnabled = notificationPreferences?.enabled ?? true;
  const resolvedTime =
    notificationPreferences?.preferredTime &&
    isValidPreferredTime(notificationPreferences.preferredTime)
      ? notificationPreferences.preferredTime
      : DEFAULT_DAILY_NOTIFICATION_TIME;
  const resolvedPush = notificationPreferences?.pushEnabled ?? false;
  const resolvedCategories: NotificationCategoriesConfig = {
    ...DEFAULT_NOTIFICATION_CATEGORIES,
    ...(notificationPreferences?.categories || {}),
  };
  const resolvedOpsNotifs: BusinessNotifications = {
    ...DEFAULT_BUSINESS_NOTIFICATIONS,
    ...(activeBusiness?.notifications || {}),
  };
  const activeTimezone =
    activeBusiness?.timezone || notificationPreferences?.timezone || DEFAULT_TIMEZONE;

  const [enabled, setEnabled] = useState(resolvedEnabled);
  const [preferredTime, setPreferredTime] = useState(resolvedTime);
  const [categories, setCategories] = useState<NotificationCategoriesConfig>(resolvedCategories);
  const [opsNotifs, setOpsNotifs] = useState<BusinessNotifications>(resolvedOpsNotifs);

  const initialBudget =
    notificationPreferences?.monthlyExpenseBudget ?? activeBusiness?.monthlyExpenseBudget ?? 0;
  const initialExpiryDays = notificationPreferences?.expiryAlertDays ?? DEFAULT_EXPIRY_ALERT_DAYS;
  const initialPaymentDays =
    notificationPreferences?.paymentReminderDays ?? DEFAULT_PAYMENT_REMINDER_DAYS;
  const initialSalesDropPct =
    notificationPreferences?.salesDropThresholdPct ?? DEFAULT_SALES_DROP_THRESHOLD_PCT;

  const [monthlyBudget, setMonthlyBudget] = useState<number | ''>(initialBudget);
  const [expiryAlertDays, setExpiryAlertDays] = useState<number>(initialExpiryDays);
  const [paymentReminderDays, setPaymentReminderDays] = useState<number>(initialPaymentDays);
  const [salesDropThresholdPct, setSalesDropThresholdPct] = useState<number>(initialSalesDropPct);

  const [busy, setBusy] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [liveClock, setLiveClock] = useState(() =>
    formatLiveTimezoneClock(activeTimezone, activeBusiness?.numberFormat || 'en-US'),
  );

  useEffect(() => {
    setEnabled(resolvedEnabled);
    setPreferredTime(resolvedTime);
    setCategories(resolvedCategories);
    setMonthlyBudget(
      notificationPreferences?.monthlyExpenseBudget ?? activeBusiness?.monthlyExpenseBudget ?? 0,
    );
    setExpiryAlertDays(notificationPreferences?.expiryAlertDays ?? DEFAULT_EXPIRY_ALERT_DAYS);
    setPaymentReminderDays(
      notificationPreferences?.paymentReminderDays ?? DEFAULT_PAYMENT_REMINDER_DAYS,
    );
    setSalesDropThresholdPct(
      notificationPreferences?.salesDropThresholdPct ?? DEFAULT_SALES_DROP_THRESHOLD_PCT,
    );
  }, [
    notificationPreferences?.enabled,
    notificationPreferences?.preferredTime,
    notificationPreferences?.categories,
    notificationPreferences?.monthlyExpenseBudget,
    notificationPreferences?.expiryAlertDays,
    notificationPreferences?.paymentReminderDays,
    notificationPreferences?.salesDropThresholdPct,
    activeBusiness?.monthlyExpenseBudget,
  ]);

  useEffect(() => {
    setOpsNotifs({
      ...DEFAULT_BUSINESS_NOTIFICATIONS,
      ...(activeBusiness?.notifications || {}),
    });
  }, [activeBusiness?.notifications]);

  useEffect(() => {
    const nf = activeBusiness?.numberFormat || 'en-US';
    setLiveClock(formatLiveTimezoneClock(activeTimezone, nf));
    const timer = window.setInterval(() => {
      setLiveClock(formatLiveTimezoneClock(activeTimezone, nf));
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [activeTimezone, activeBusiness?.numberFormat]);

  if (!activeBusiness) return null;

  const showSaved = (msg?: string) => {
    setSavedNotice(msg || t('settings.notificationPreferences.savedSuccess'));
    window.setTimeout(() => setSavedNotice(null), 2500);
  };

  const normalizedThresholds = () => ({
    monthlyExpenseBudget:
      monthlyBudget === '' || !Number.isFinite(Number(monthlyBudget))
        ? 0
        : Math.max(0, Math.min(MAX_FINANCIAL_AMOUNT, Number(monthlyBudget))),
    expiryAlertDays: Math.max(1, Math.min(365, Math.round(Number(expiryAlertDays) || DEFAULT_EXPIRY_ALERT_DAYS))),
    paymentReminderDays: Math.max(
      1,
      Math.min(90, Math.round(Number(paymentReminderDays) || DEFAULT_PAYMENT_REMINDER_DAYS)),
    ),
    salesDropThresholdPct: Math.max(
      5,
      Math.min(95, Math.round(Number(salesDropThresholdPct) || DEFAULT_SALES_DROP_THRESHOLD_PCT)),
    ),
  });

  const persistDailyPrefs = async (next: {
    enabled: boolean;
    preferredTime: string;
    categories: NotificationCategoriesConfig;
    timezone?: string;
    opsPatch?: Partial<BusinessNotifications>;
    syncBusinessBudget?: boolean;
  }) => {
    if (busy) return;
    setErrorMsg(null);
    setSavedNotice(null);
    setBusy(true);
    try {
      const thresholds = normalizedThresholds();
      await saveNotificationPreferences({
        enabled: next.enabled,
        preferredTime: next.preferredTime,
        pushEnabled: resolvedPush,
        categories: next.categories,
        timezone: next.timezone || activeTimezone,
        ...thresholds,
      });

      if (next.opsPatch || next.syncBusinessBudget) {
        const settingsPatch: Parameters<typeof updateActiveBusinessSettings>[0] = {};
        if (next.opsPatch) {
          const mergedOps: BusinessNotifications = {
            ...opsNotifs,
            ...next.opsPatch,
          };
          setOpsNotifs(mergedOps);
          settingsPatch.notifications = mergedOps;
        }
        if (next.syncBusinessBudget) {
          settingsPatch.monthlyExpenseBudget = thresholds.monthlyExpenseBudget;
        }
        await updateActiveBusinessSettings(settingsPatch);
      }
      showSaved();
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDailyMaster = () => {
    const nextEnabled = !enabled;
    setEnabled(nextEnabled);
    void persistDailyPrefs({
      enabled: nextEnabled,
      preferredTime,
      categories,
    });
  };

  const handleSaveTime = (timeToSave = preferredTime) => {
    const clean = timeToSave.trim();
    if (!isValidPreferredTime(clean)) {
      setErrorMsg(t('settings.notificationPreferences.invalidTime'));
      return;
    }
    setPreferredTime(clean);
    void persistDailyPrefs({
      enabled,
      preferredTime: clean,
      categories,
    });
  };

  const handleSaveThresholds = () => {
    const clean = isValidPreferredTime(preferredTime.trim())
      ? preferredTime.trim()
      : DEFAULT_DAILY_NOTIFICATION_TIME;
    void persistDailyPrefs({
      enabled,
      preferredTime: clean,
      categories,
      syncBusinessBudget: true,
    });
  };

  const handleTimezoneChange = async (nextTz: string) => {
    if (busy) return;
    setErrorMsg(null);
    setSavedNotice(null);
    setBusy(true);
    try {
      const thresholds = normalizedThresholds();
      await updateActiveBusinessSettings({ timezone: nextTz });
      await saveNotificationPreferences({
        enabled,
        preferredTime: isValidPreferredTime(preferredTime)
          ? preferredTime
          : DEFAULT_DAILY_NOTIFICATION_TIME,
        pushEnabled: resolvedPush,
        categories,
        timezone: nextTz,
        ...thresholds,
      });
      showSaved(`${t('settings.instantSaved')} (${nextTz})`);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCategory = (key: keyof NotificationCategoriesConfig) => {
    const nextVal = !(categories[key] !== false);
    const nextCategories: NotificationCategoriesConfig = {
      ...categories,
      [key]: nextVal,
    };
    setCategories(nextCategories);

    let opsPatch: Partial<BusinessNotifications> | undefined;
    if (key === 'dailySummary') opsPatch = { dailyDigest: nextVal };
    else if (key === 'payments') opsPatch = { debts: nextVal };
    else if (key === 'lowStock') opsPatch = { lowStock: nextVal };

    void persistDailyPrefs({
      enabled,
      preferredTime: isValidPreferredTime(preferredTime)
        ? preferredTime
        : DEFAULT_DAILY_NOTIFICATION_TIME,
      categories: nextCategories,
      opsPatch,
    });
  };

  const handleToggleOrders = async () => {
    if (busy) return;
    setErrorMsg(null);
    setSavedNotice(null);
    setBusy(true);
    try {
      const mergedOps: BusinessNotifications = {
        ...opsNotifs,
        orders: !opsNotifs.orders,
      };
      setOpsNotifs(mergedOps);
      await updateActiveBusinessSettings({ notifications: mergedOps });
      showSaved();
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const categoryRows: Array<{
    key: keyof NotificationCategoriesConfig;
    label: string;
    desc: string;
  }> = [
    {
      key: 'dailySummary',
      label: t('settings.notificationPreferences.dailySummaryLabel'),
      desc: t('dailyNotifications.catDailySummaryDesc'),
    },
    {
      key: 'payments',
      label: t('settings.notificationPreferences.debtAlertsLabel'),
      desc: t('dailyNotifications.catPaymentsDesc'),
    },
    {
      key: 'lowStock',
      label: t('settings.notificationPreferences.stockForecastsLabel'),
      desc: t('dailyNotifications.catLowStockDesc'),
    },
    {
      key: 'expiringStock',
      label: t('smartAlerts.settings.catExpiringStock'),
      desc: t('smartAlerts.settings.catExpiringStockDesc'),
    },
    {
      key: 'salesReports',
      label: t('settings.notificationPreferences.salesReportsLabel'),
      desc: t('dailyNotifications.catSalesReportsDesc'),
    },
    {
      key: 'salesPerformance',
      label: t('smartAlerts.settings.catSalesPerformance'),
      desc: t('smartAlerts.settings.catSalesPerformanceDesc'),
    },
    {
      key: 'expenseAlerts',
      label: t('settings.notificationPreferences.expenseAlertsLabel'),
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
  ];

  return (
    <section
      id="section-notifications"
      aria-labelledby="notification-preferences-heading"
      className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 space-y-5 scroll-mt-20 ${
        highlighted ? 'ring-2 ring-teal-500/70' : ''
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex items-start gap-2.5 min-w-0">
          <Bell className="w-4 h-4 text-teal-600 dark:text-teal-400 mt-1 shrink-0" />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold tracking-wider uppercase text-teal-700 dark:text-teal-400">
              {t('settings.notificationPreferences.mipangilioTitle', {
                defaultValue: 'MIPANGILIO YA TAARIFA',
              })}
            </div>
            <h2
              id="notification-preferences-heading"
              className="text-base font-display font-semibold text-slate-900 dark:text-slate-100 mt-0.5"
            >
              {t('settings.notificationPreferences.title')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('settings.notificationPreferences.subtitle')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {savedNotice && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{savedNotice}</span>
            </span>
          )}
          <button
            type="button"
            onClick={() => navigate('/alerts?tab=settings')}
            className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            <span>{t('settings.notificationPreferences.openAlertsCenter')}</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Master Automated Delivery Switch */}
      <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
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
          aria-checked={enabled}
          aria-label={t('dailyNotifications.enableMaster')}
          disabled={busy}
          onClick={handleToggleDailyMaster}
          className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-50 ${
            enabled ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
              enabled
                ? 'translate-x-5 rtl:-translate-x-5'
                : 'translate-x-0.5 rtl:-translate-x-0.5'
            }`}
          />
        </button>
      </div>

      {/* Preferred Daily Delivery Time & Local Timezone */}
      <div className="space-y-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium text-slate-900 dark:text-slate-100">
            {t('settings.notificationPreferences.deliveryScheduleTitle')}
          </h3>
          <div className="inline-flex items-center gap-1.5 text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
            <Clock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
            <span>
              {t('settings.notificationPreferences.localClockPreview', {
                clock: liveClock,
              })}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Delivery Time Control */}
          <div className="space-y-2">
            <label
              htmlFor="profile-notif-delivery-time"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              {t('settings.notificationPreferences.preferredTimeLabel')}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="profile-notif-delivery-time"
                type="time"
                value={preferredTime}
                disabled={busy}
                onChange={(e) => setPreferredTime(e.target.value)}
                className="flex-1 min-w-0 px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSaveTime(preferredTime)}
                className="px-4 min-h-[44px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-95 transition-opacity disabled:opacity-50 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
              >
                {t('common.save')}
              </button>
            </div>

            {/* Interactive Morning Quick-Preset Buttons */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {PRESET_MORNING_TIMES.map((preset) => {
                const isSelected = preferredTime === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={busy}
                    onClick={() => handleSaveTime(preset)}
                    className={`flex-1 py-1.5 px-2 text-xs font-mono-tabular font-medium rounded-md transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                      isSelected
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Local Timezone Selector */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t('settings.notificationPreferences.timezoneLabel')}
            </label>
            <TimezoneSelector
              value={activeTimezone}
              onChange={(tz) => void handleTimezoneChange(tz)}
              ariaLabel={t('settings.notificationPreferences.timezoneLabel')}
              searchPlaceholder={t('settings.searchTimezone')}
            />
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('dailyNotifications.preferredTimeDesc', {
                tz: activeTimezone,
                clock: liveClock,
              })}
            </p>
          </div>
        </div>
      </div>

      {/* Category Toggles */}
      <div className="space-y-3">
        <h3 className="text-xs font-semibold tracking-wide text-slate-500 dark:text-slate-400">
          {t('dailyNotifications.categoriesHeading')}
        </h3>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {categoryRows.map((cat) => {
            const checked = categories[cat.key] !== false;
            return (
              <div
                key={cat.key}
                className="py-3.5 first:pt-0 flex items-center justify-between gap-4"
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
                  aria-label={cat.label}
                  disabled={busy}
                  onClick={() => handleToggleCategory(cat.key)}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-50 ${
                    checked ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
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

          {/* Order & Shipment Operational Updates Toggle */}
          <div className="py-3.5 last:pb-0 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {t('settings.notifyOrders')}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t('settings.notifyOrdersDesc')}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={opsNotifs.orders}
              aria-label={t('settings.notifyOrders')}
              disabled={busy}
              onClick={() => void handleToggleOrders()}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-50 ${
                opsNotifs.orders ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                  opsNotifs.orders
                    ? 'translate-x-5 rtl:-translate-x-5'
                    : 'translate-x-0.5 rtl:-translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Smart Alert Thresholds */}
      <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold tracking-wide text-slate-500 dark:text-slate-400 uppercase">
            {t('smartAlerts.settings.thresholdsHeading')}
          </h3>
          <button
            type="button"
            disabled={busy}
            onClick={handleSaveThresholds}
            className="px-4 min-h-[38px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-95 transition-opacity disabled:opacity-50"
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
              value={monthlyBudget}
              onValueChange={(val) => setMonthlyBudget(val)}
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('smartAlerts.settings.monthlyBudgetHint')}
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pref-expiry-days"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              {t('smartAlerts.settings.expiryDaysLabel')}
            </label>
            <input
              id="pref-expiry-days"
              type="number"
              min={1}
              max={365}
              value={expiryAlertDays}
              onChange={(e) => setExpiryAlertDays(Number(e.target.value) || DEFAULT_EXPIRY_ALERT_DAYS)}
              className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pref-payment-days"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              {t('smartAlerts.settings.paymentDaysLabel')}
            </label>
            <input
              id="pref-payment-days"
              type="number"
              min={1}
              max={90}
              value={paymentReminderDays}
              onChange={(e) =>
                setPaymentReminderDays(Number(e.target.value) || DEFAULT_PAYMENT_REMINDER_DAYS)
              }
              className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pref-sales-drop-pct"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              {t('smartAlerts.settings.salesDropPctLabel')}
            </label>
            <input
              id="pref-sales-drop-pct"
              type="number"
              min={5}
              max={95}
              value={salesDropThresholdPct}
              onChange={(e) =>
                setSalesDropThresholdPct(Number(e.target.value) || DEFAULT_SALES_DROP_THRESHOLD_PCT)
              }
              className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
