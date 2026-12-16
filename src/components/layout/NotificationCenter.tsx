import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  BellRing,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  Info,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { ChromeSiteSettingsButton } from '../notifications/ChromeSiteSettingsButton';
import { classifySimpleAlertGroup } from '../../../shared/smartAlertsEngine';
import { groupNotificationsByDate } from '../../../shared/notificationGrouping';
import type {
  BusinessNotification,
  SimpleAlertCategory,
} from '../../types/domain';

type AlertFilterTab = 'all' | SimpleAlertCategory;

function simpleGroupConfig(group: SimpleAlertCategory) {
  switch (group) {
    case 'attention':
      return {
        icon: AlertCircle,
        surface: 'bg-red-50/75 dark:bg-red-950/35 border-red-200/90 dark:border-red-900/70',
        iconBox: 'bg-red-100 dark:bg-red-950/80 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800',
        labelText: 'text-red-700 dark:text-red-300',
      };
    case 'reminder':
      return {
        icon: Clock,
        surface: 'bg-orange-50/75 dark:bg-orange-950/30 border-orange-200/90 dark:border-orange-900/70',
        iconBox: 'bg-orange-100 dark:bg-orange-950/80 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-800',
        labelText: 'text-orange-700 dark:text-orange-300',
      };
    case 'success':
      return {
        icon: CheckCircle2,
        surface: 'bg-emerald-50/75 dark:bg-emerald-950/25 border-emerald-200/90 dark:border-emerald-900/60',
        iconBox: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
        labelText: 'text-emerald-700 dark:text-emerald-300',
      };
    case 'update':
    default:
      return {
        icon: Info,
        surface: 'bg-sky-50/75 dark:bg-sky-950/25 border-sky-200/90 dark:border-sky-900/60',
        iconBox: 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
        labelText: 'text-sky-700 dark:text-sky-300',
      };
  }
}

export function NotificationCenter() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    activeBusiness,
    fmtNum,
    fmtDateTime,
    businessNotifications,
    smartAlertEvaluation,
    markBusinessNotificationRead,
    markAllBusinessNotificationsRead,
    resolveAlert,
    dismissAlert,
    deleteAlert,
    pushPermissionState,
    notificationPreferences,
    enablePushNotifications,
  } = useAuth();

  const [open, setOpen] = useState(false);
  const [pushEnabling, setPushEnabling] = useState(false);
  const [pushInlineMsg, setPushInlineMsg] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);
  const [filterTab, setFilterTab] = useState<AlertFilterTab>('all');
  const [localReadIds, setLocalReadIds] = useState<string[]>([]);
  const [localDismissedIds, setLocalDismissedIds] = useState<string[]>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const storageKey = useMemo(() => {
    if (!user || !activeBusiness) return '';
    return `nexora_smart_bell_v2:${activeBusiness.id}:${user.uid}`;
  }, [user, activeBusiness]);

  useEffect(() => {
    if (!storageKey || typeof window === 'undefined') {
      setLocalReadIds([]);
      setLocalDismissedIds([]);
      return;
    }
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) {
        setLocalReadIds([]);
        setLocalDismissedIds([]);
        return;
      }
      const parsed = JSON.parse(raw) as { readIds?: string[]; dismissedIds?: string[] };
      setLocalReadIds(Array.isArray(parsed.readIds) ? parsed.readIds : []);
      setLocalDismissedIds(Array.isArray(parsed.dismissedIds) ? parsed.dismissedIds : []);
    } catch {
      setLocalReadIds([]);
      setLocalDismissedIds([]);
    }
  }, [storageKey]);

  const persistLocalState = (readIds: string[], dismissedIds: string[]) => {
    if (!storageKey || typeof window === 'undefined') return;
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          readIds: readIds.slice(-200),
          dismissedIds: dismissedIds.slice(-200),
        }),
      );
    } catch {
      // Ignore quota failure
    }
  };

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const persistedMap = useMemo(
    () => new Map(businessNotifications.map((n) => [n.id, n])),
    [businessNotifications],
  );
  const localReadSet = useMemo(() => new Set(localReadIds), [localReadIds]);
  const localDismissedSet = useMemo(() => new Set(localDismissedIds), [localDismissedIds]);

  const mergedAlerts = useMemo<BusinessNotification[]>(() => {
    const map = new Map<string, BusinessNotification>();
    for (const live of smartAlertEvaluation?.alerts || []) {
      const persisted = persistedMap.get(live.id);
      if (persisted?.status === 'resolved' || persisted?.status === 'dismissed') {
        if (persisted.fingerprint === live.fingerprint) {
          continue;
        }
      }
      map.set(live.id, {
        ...live,
        isRead: Boolean(persisted?.isRead || localReadSet.has(live.id)),
      });
    }

    for (const stored of businessNotifications) {
      if (stored.status === 'resolved' || stored.status === 'dismissed') continue;
      if (!map.has(stored.id)) {
        map.set(stored.id, {
          ...stored,
          isRead: Boolean(stored.isRead || localReadSet.has(stored.id)),
        });
      }
    }

    return Array.from(map.values()).filter((a) => !localDismissedSet.has(a.id));
  }, [smartAlertEvaluation, persistedMap, businessNotifications, localReadSet, localDismissedSet]);

  const filteredAlerts = useMemo(() => {
    if (filterTab === 'all') return mergedAlerts;
    return mergedAlerts.filter((a) => classifySimpleAlertGroup(a) === filterTab);
  }, [mergedAlerts, filterTab]);

  const groupedAlerts = useMemo(
    () =>
      groupNotificationsByDate(filteredAlerts.slice(0, 30), {
        todayLabel: t('dailyNotifications.dateToday'),
        yesterdayLabel: t('dailyNotifications.dateYesterday'),
        unknownLabel: t('dailyNotifications.dateEarlier'),
        locale: i18n.language || 'en',
      }),
    [filteredAlerts, t, i18n.language],
  );

  const unreadCount = useMemo(
    () => mergedAlerts.filter((a) => !a.isRead).length,
    [mergedAlerts],
  );

  const handleMarkRead = (alert: BusinessNotification) => {
    const nextRead = Array.from(new Set([...localReadIds, alert.id]));
    setLocalReadIds(nextRead);
    persistLocalState(nextRead, localDismissedIds);
    if (persistedMap.has(alert.id) && !persistedMap.get(alert.id)?.isRead) {
      void markBusinessNotificationRead(persistedMap.get(alert.id)!);
    }
  };

  const handleResolveOrDismiss = (alert: BusinessNotification) => {
    const nextRead = Array.from(new Set([...localReadIds, alert.id]));
    const nextDismissed = Array.from(new Set([...localDismissedIds, alert.id]));
    setLocalReadIds(nextRead);
    setLocalDismissedIds(nextDismissed);
    persistLocalState(nextRead, nextDismissed);
    if (persistedMap.has(alert.id)) {
      void resolveAlert(alert.id);
    }
  };

  const handleDismiss = (alert: BusinessNotification) => {
    const nextRead = Array.from(new Set([...localReadIds, alert.id]));
    const nextDismissed = Array.from(new Set([...localDismissedIds, alert.id]));
    setLocalReadIds(nextRead);
    setLocalDismissedIds(nextDismissed);
    persistLocalState(nextRead, nextDismissed);
    if (persistedMap.has(alert.id)) {
      void dismissAlert(alert.id);
    }
  };

  const handleMarkAllRead = () => {
    const allIds = mergedAlerts.map((a) => a.id);
    const nextRead = Array.from(new Set([...localReadIds, ...allIds]));
    setLocalReadIds(nextRead);
    persistLocalState(nextRead, localDismissedIds);
    void markAllBusinessNotificationsRead();
  };

  const handleDelete = (alert: BusinessNotification) => {
    const nextRead = Array.from(new Set([...localReadIds, alert.id]));
    const nextDismissed = Array.from(new Set([...localDismissedIds, alert.id]));
    setLocalReadIds(nextRead);
    setLocalDismissedIds(nextDismissed);
    persistLocalState(nextRead, nextDismissed);
    if (persistedMap.has(alert.id)) {
      void deleteAlert(alert.id).catch(() => {
        // Error surfaced by Firestore handler; keep UI consistent
      });
    }
  };

  const handleEnablePushInline = async () => {
    if (pushEnabling) return;
    setPushEnabling(true);
    setPushInlineMsg(null);
    try {
      const res = await enablePushNotifications();
      const suffix = res.errorCode ? ` [${res.errorCode}]` : '';
      if (res.permission === 'granted' && res.fcmToken && !res.errorCode) {
        setPushInlineMsg({ tone: 'ok', text: res.message });
      } else if (res.permission === 'granted') {
        setPushInlineMsg({ tone: 'warn', text: `${res.message}${suffix}` });
      } else {
        setPushInlineMsg({ tone: 'err', text: `${res.message}${suffix}` });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPushInlineMsg({ tone: 'err', text: msg });
    } finally {
      setPushEnabling(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={t('smartAlerts.headerTitle')}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`relative w-9 h-9 min-[360px]:w-10 min-[360px]:h-10 flex items-center justify-center rounded-xl border transition-all duration-150 shrink-0 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87] ${
          open
            ? 'border-[#101B35] bg-[#101B35] text-white dark:border-[#079B87] dark:bg-[#079B87] shadow-sm'
            : 'border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-800/80 text-[#101B35] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-[0_1px_2px_rgba(16,27,53,0.05)]'
        }`}
      >
        <Bell className="w-[18px] h-[18px]" />
        {unreadCount > 0 && (
          <span
            aria-label={`${unreadCount} ${t('notificationCenter.unreadLabel')}`}
            className="absolute -top-1 -end-1 min-w-[19px] h-[19px] px-1 rounded-full bg-red-600 text-white text-[10px] font-mono-tabular font-bold leading-[19px] text-center ring-2 ring-white dark:ring-slate-900 shadow-xs"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t('smartAlerts.headerTitle')}
          className="fixed inset-x-3 top-[62px] sm:absolute sm:inset-auto sm:end-0 sm:top-full sm:mt-2.5 sm:w-[430px] z-50 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-700/90 rounded-2xl shadow-[0_18px_48px_rgba(16,27,53,0.18)] overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between gap-2 bg-gradient-to-r from-[#101B35] to-[#13294B] text-white">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center text-teal-300 shrink-0">
                <Bell className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-xs sm:text-[13px] font-display font-bold tracking-wide truncate">
                  {t('smartAlerts.headerTitle')}
                </h2>
                <div className="mt-0.5 text-[11px] text-slate-300 font-mono-tabular">
                  {fmtNum(unreadCount)} {t('notificationCenter.unreadLabel')} ·{' '}
                  {fmtNum(mergedAlerts.length)} {t('notificationCenter.activeLabel')}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-teal-200 hover:bg-white/10 whitespace-nowrap"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>{t('notificationCenter.markAllRead')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate('/notifications/settings');
                }}
                aria-label={t('notificationCenter.settingsLink')}
                title={t('notificationCenter.settingsLink')}
                className="p-1.5 rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <Settings className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Appropriate opt-in push prompt (only on user tap, never auto-prompted on load) */}
          {(pushPermissionState === 'default' ||
            pushPermissionState === 'denied' ||
            (pushPermissionState === 'granted' && !notificationPreferences?.pushEnabled) ||
            pushInlineMsg !== null) && (
            <div className="border-b border-teal-200/80 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/35">
              {(pushPermissionState === 'default' ||
                (pushPermissionState === 'granted' && !notificationPreferences?.pushEnabled)) && (
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <BellRing className="w-4 h-4 text-[#079B87] shrink-0" />
                    <span className="text-[11px] font-medium text-slate-800 dark:text-slate-100 leading-tight">
                      {t('notificationCenter.enablePushBannerTitle')}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={pushEnabling}
                    onClick={() => void handleEnablePushInline()}
                    className="px-2.5 py-1 rounded-lg bg-[#079B87] hover:bg-[#067F6F] text-white text-[11px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {pushEnabling ? '...' : t('notificationCenter.enablePushBannerBtn')}
                  </button>
                </div>
              )}
              {pushPermissionState === 'denied' && (
                <div className="px-3.5 py-2.5 space-y-2">
                  <div className="flex items-center gap-2 text-[11px] font-medium text-rose-800 dark:text-rose-200 leading-tight">
                    <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span>{t('dailyNotifications.pushDeniedGuideTitle')}</span>
                  </div>
                  <ChromeSiteSettingsButton compact />
                </div>
              )}
              {pushInlineMsg && (
                <div
                  className={`px-3.5 pb-2.5 pt-1 text-[11px] leading-snug break-words ${
                    pushInlineMsg.tone === 'ok'
                      ? 'text-emerald-800 dark:text-emerald-300'
                      : pushInlineMsg.tone === 'warn'
                        ? 'text-amber-800 dark:text-amber-300'
                        : 'text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {pushInlineMsg.text}
                </div>
              )}
            </div>
          )}

          {/* Simplified Filter Tabs */}
          <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
            <div className="flex items-center gap-1 overflow-x-auto p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(
                [
                  { id: 'all', label: t('smartAlerts.readFilters.all'), activeCls: 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs' },
                  { id: 'attention', label: t('smartAlerts.simpleGroups.attentionShort'), activeCls: 'bg-white dark:bg-slate-900 text-red-700 dark:text-red-300 shadow-xs' },
                  { id: 'reminder', label: t('smartAlerts.simpleGroups.reminderShort'), activeCls: 'bg-white dark:bg-slate-900 text-orange-700 dark:text-orange-300 shadow-xs' },
                  { id: 'update', label: t('smartAlerts.simpleGroups.updateShort'), activeCls: 'bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 shadow-xs' },
                  { id: 'success', label: t('smartAlerts.simpleGroups.successShort'), activeCls: 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-xs' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`flex-1 min-w-fit px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    filterTab === tab.id
                      ? tab.activeCls
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Alert List */}
          {filteredAlerts.length === 0 ? (
            <div className="px-5 py-8 text-center space-y-2">
              <div className="w-10 h-10 mx-auto rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {t('smartAlerts.noAlertsTitle')}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('smartAlerts.noAlertsBody')}
              </p>
            </div>
          ) : (
            <div className="max-h-[360px] overflow-y-auto p-2.5 space-y-3">
              {groupedAlerts.map((dateGroup) => (
                <div key={dateGroup.dateKey} className="space-y-2">
                  <div className="sticky top-0 z-10 px-1 py-0.5 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {dateGroup.label}
                    </span>
                  </div>
                  {dateGroup.items.map((alert) => {
                    const group = classifySimpleAlertGroup(alert);
                    const grpCfg = simpleGroupConfig(group);
                    const GrpIcon = grpCfg.icon;
                    const timestamp = alert.updatedAt || alert.createdAt || alert.reportDate;

                    return (
                      <div
                        key={alert.id}
                        className={`rounded-xl border p-3 transition-colors ${grpCfg.surface} ${
                          alert.isRead ? 'opacity-75' : ''
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              handleMarkRead(alert);
                              setOpen(false);
                              navigate(alert.route || '/alerts');
                            }}
                            className="flex-1 flex items-start gap-2.5 text-start min-w-0"
                          >
                            <div
                              className={`mt-0.5 w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${grpCfg.iconBox}`}
                            >
                              <GrpIcon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span className={`font-semibold ${grpCfg.labelText}`}>
                                  {t(`smartAlerts.simpleGroups.${group}`)}
                                </span>
                                {timestamp && (
                                  <>
                                    <span aria-hidden="true" className="text-slate-400">·</span>
                                    <span className="font-mono-tabular text-slate-500 dark:text-slate-400">
                                      {fmtDateTime(timestamp)}
                                    </span>
                                  </>
                                )}
                              </div>
                              <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-slate-100 line-clamp-1">
                                {alert.title}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">
                                {alert.message}
                              </div>
                              <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[#079B87] dark:text-teal-400">
                                <span>{t('smartAlerts.actions.openModule')}</span>
                                <ArrowRight className="w-3 h-3 rtl:rotate-180" />
                              </div>
                            </div>
                          </button>

                          <div className="flex flex-col items-end gap-1 shrink-0">
                            {!alert.isRead && (
                              <button
                                type="button"
                                onClick={() => handleMarkRead(alert)}
                                aria-label={t('smartAlerts.actions.markRead')}
                                title={t('smartAlerts.actions.markRead')}
                                className="p-1 rounded-md text-slate-500 hover:text-teal-700 dark:hover:text-teal-300 hover:bg-white/70 dark:hover:bg-slate-800"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleResolveOrDismiss(alert)}
                              aria-label={t('smartAlerts.actions.resolve')}
                              title={t('smartAlerts.actions.resolve')}
                              className="p-1 rounded-md text-slate-500 hover:text-emerald-700 dark:hover:text-emerald-300 hover:bg-white/70 dark:hover:bg-slate-800"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDismiss(alert)}
                              aria-label={t('smartAlerts.actions.dismiss')}
                              title={t('smartAlerts.actions.dismiss')}
                              className="p-1 rounded-md text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-white/70 dark:hover:bg-slate-800"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                            {persistedMap.has(alert.id) && (
                              <button
                                type="button"
                                onClick={() => handleDelete(alert)}
                                aria-label={t('notificationCenter.deleteLabel')}
                                title={t('notificationCenter.deleteLabel')}
                                className="p-1 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-white/70 dark:hover:bg-slate-800"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}

          {/* Footer CTA */}
          <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/alerts');
              }}
              className="w-full py-2 px-3 rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold text-center transition-colors whitespace-nowrap"
            >
              {t('smartAlerts.openCenterBtn')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

