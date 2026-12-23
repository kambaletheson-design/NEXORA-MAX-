import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Bell,
  BellOff,
  Loader2,
  Moon,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { GrowthRadarBriefingMode, GrowthRadarSnapshot } from '../../../shared/growthRadarEngine';
import { requestGrowthRadarAdvisor } from '../../lib/aiClient';
import { AiFormattedMessage } from '../ai/AiFormattedMessage';
import { useAuth } from '../../contexts/AuthContext';
import { logGrowthRadarAction } from '../../services/firestoreService';
import { DEFAULT_NOTIFICATION_CATEGORIES } from '../../types/domain';

interface GrowthRadarBriefingPanelProps {
  snapshot: GrowthRadarSnapshot;
  user: User | null;
  onNavigate: (path: string) => void;
}

export function GrowthRadarBriefingPanel({
  snapshot,
  user,
  onNavigate,
}: GrowthRadarBriefingPanelProps) {
  const { t } = useTranslation();
  const {
    activeBusiness,
    notificationPreferences,
    saveNotificationPreferences,
    language,
  } = useAuth();

  const [mode, setMode] = useState<GrowthRadarBriefingMode>('morning');
  const [aiNarrative, setAiNarrative] = useState<Partial<Record<GrowthRadarBriefingMode, string>>>({});
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsNotice, setPrefsNotice] = useState<string | null>(null);

  const briefing = snapshot.briefings[mode];
  const permissionSupported = typeof window !== 'undefined' && 'Notification' in window;
  const currentPermission = permissionSupported ? Notification.permission : 'denied';

  const morningEnabled = notificationPreferences?.morningEnabled ?? false;
  const eveningEnabled = notificationPreferences?.eveningEnabled ?? false;
  const morningTime = notificationPreferences?.morningTime || '07:00';
  const eveningTime = notificationPreferences?.eveningTime || '20:00';
  const pushEnabled = notificationPreferences?.pushEnabled ?? false;

  const handleGenerateAiBriefing = async () => {
    if (!user || aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    const question =
      mode === 'morning'
        ? t('growthRadar.briefing.aiMorningPrompt')
        : t('growthRadar.briefing.aiEveningPrompt');

    const res = await requestGrowthRadarAdvisor({
      user,
      businessId: snapshot.businessId,
      question,
      language,
      mode: mode === 'morning' ? 'morning_briefing' : 'evening_briefing',
      radarContext: snapshot.aiAdvisorContext,
    });
    if (res.ok) {
      setAiNarrative((prev) => ({ ...prev, [mode]: res.reply }));
      if (activeBusiness && user) {
        void logGrowthRadarAction({
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          action: 'GROWTH_RADAR_AI_ADVISOR_QUERIED',
          entityId: `briefing_${mode}`,
          details: `Generated ${mode} AI briefing narrative (${language})`,
        });
      }
    } else {
      setAiError(res.errorMessage || t('growthRadar.advisor.errorFallback'));
    }
    setAiLoading(false);
  };

  const handleToggleSchedule = async (patch: {
    morningEnabled?: boolean;
    eveningEnabled?: boolean;
    morningTime?: string;
    eveningTime?: string;
    pushEnabled?: boolean;
  }) => {
    if (savingPrefs || !activeBusiness || !user) return;
    setSavingPrefs(true);
    setPrefsNotice(null);

    try {
      // Only request browser notification permission when user explicitly enables push
      let nextPush = patch.pushEnabled ?? pushEnabled;
      if (patch.pushEnabled === true && permissionSupported && Notification.permission === 'default') {
        const result = await Notification.requestPermission();
        if (result !== 'granted') {
          nextPush = false;
          setPrefsNotice(t('growthRadar.briefing.permissionDenied'));
        }
      } else if (patch.pushEnabled === true && currentPermission !== 'granted') {
        nextPush = false;
        setPrefsNotice(t('growthRadar.briefing.permissionDenied'));
      }

      await saveNotificationPreferences({
        enabled: notificationPreferences?.enabled ?? true,
        preferredTime: notificationPreferences?.preferredTime || '08:00',
        categories: notificationPreferences?.categories || DEFAULT_NOTIFICATION_CATEGORIES,
        morningEnabled: patch.morningEnabled ?? morningEnabled,
        eveningEnabled: patch.eveningEnabled ?? eveningEnabled,
        morningTime: patch.morningTime ?? morningTime,
        eveningTime: patch.eveningTime ?? eveningTime,
        pushEnabled: nextPush,
      });

      void logGrowthRadarAction({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        action: 'GROWTH_RADAR_BRIEFING_PREFS_UPDATED',
        entityId: 'briefing_schedule',
        details: `Updated briefing schedule: morning=${patch.morningEnabled ?? morningEnabled} (${patch.morningTime ?? morningTime}), evening=${patch.eveningEnabled ?? eveningEnabled} (${patch.eveningTime ?? eveningTime}), push=${nextPush}`,
      });

      setPrefsNotice(t('growthRadar.briefing.prefsSaved'));
    } catch {
      setPrefsNotice(t('growthRadar.briefing.prefsError'));
    } finally {
      setSavingPrefs(false);
    }
  };

  const handlePreviewPushNotification = async () => {
    if (!permissionSupported || Notification.permission !== 'granted') {
      setPrefsNotice(t('growthRadar.briefing.permissionRequiredForPreview'));
      return;
    }
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && reg.showNotification) {
          await reg.showNotification(briefing.pushTitle, {
            body: briefing.pushBody,
            icon: '/pwa-192x192.png',
            tag: `growth-radar-${mode}-${briefing.dateKey}`,
            data: { url: '/growth-engine' },
          });
        } else {
          new Notification(briefing.pushTitle, { body: briefing.pushBody });
        }
      } else {
        new Notification(briefing.pushTitle, { body: briefing.pushBody });
      }
      if (activeBusiness && user) {
        void logGrowthRadarAction({
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          action: 'GROWTH_RADAR_BRIEFING_NOTIFIED',
          entityId: `preview_${mode}`,
          details: `Sent local preview ${mode} briefing notification`,
        });
      }
      setPrefsNotice(t('growthRadar.briefing.previewSent'));
    } catch {
      setPrefsNotice(t('growthRadar.briefing.permissionRequiredForPreview'));
    }
  };

  return (
    <div className="space-y-5">
      {/* Mode toggle + AI Polish */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => {
              setMode('morning');
              setAiError(null);
            }}
            className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[40px] rounded-lg text-xs sm:text-sm font-semibold transition-all ${
              mode === 'morning'
                ? 'bg-white dark:bg-slate-900 text-[#101B35] dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-white'
            }`}
          >
            <Sun className="w-4 h-4 shrink-0" />
            <span>{t('growthRadar.briefing.morningTab')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('evening');
              setAiError(null);
            }}
            className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[40px] rounded-lg text-xs sm:text-sm font-semibold transition-all ${
              mode === 'evening'
                ? 'bg-white dark:bg-slate-900 text-[#101B35] dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-[#101B35] dark:hover:text-white'
            }`}
          >
            <Moon className="w-4 h-4 shrink-0" />
            <span>{t('growthRadar.briefing.eveningTab')}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void handleGenerateAiBriefing()}
          disabled={aiLoading || !user}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#079B87] hover:bg-[#068271] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
        >
          {aiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          <span>{t('growthRadar.briefing.generateAiSummary')}</span>
        </button>
      </div>

      {/* Briefing header */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base sm:text-lg font-display font-bold text-[#101B35] dark:text-white">
            {briefing.greeting}
          </h3>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {briefing.dateKey} · {briefing.toneSummary}
          </span>
        </div>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
          {briefing.headline}
        </p>

        {aiError && (
          <div className="mt-3 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
            {aiError}
          </div>
        )}

        {aiNarrative[mode] && (
          <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#079B87] dark:text-teal-300">
              {t('growthRadar.briefing.aiSummaryLabel')}
            </p>
            <AiFormattedMessage text={aiNarrative[mode] || ''} />
          </div>
        )}
      </div>

      {/* Structured verified briefing sections */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {briefing.sections.map((section) => (
          <div
            key={section.id}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                    {section.title}
                  </h4>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {section.basis === 'actual'
                      ? t('growthRadar.basis.actual')
                      : t('growthRadar.basis.estimate')}
                  </span>
                </div>
                {section.highlightValue && (
                  <span className="font-mono tabular-nums text-sm font-bold text-[#101B35] dark:text-white whitespace-nowrap shrink-0">
                    {section.highlightValue}
                  </span>
                )}
              </div>
              <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                {section.items.map((item, idx) => (
                  <li key={`${section.id}-${idx}`} className="leading-relaxed">
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            <button
              type="button"
              onClick={() => onNavigate(section.actionPath)}
              className="self-start inline-flex items-center gap-1.5 text-xs font-semibold text-[#079B87] dark:text-teal-300 hover:underline min-h-[36px]"
            >
              <span>{t('growthRadar.openModule')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>

      {/* Opt-in Push Notification Schedule */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-[#079B87] dark:text-teal-300 flex items-center justify-center shrink-0">
              {pushEnabled && currentPermission === 'granted' ? (
                <Bell className="w-4 h-4" />
              ) : (
                <BellOff className="w-4 h-4" />
              )}
            </div>
            <div>
              <h4 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                {t('growthRadar.briefing.scheduleTitle')}
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t('growthRadar.briefing.scheduleSubtitle')}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={savingPrefs || !permissionSupported}
            onClick={() => void handleToggleSchedule({ pushEnabled: !(pushEnabled && currentPermission === 'granted') })}
            className={`px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              pushEnabled && currentPermission === 'granted'
                ? 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                : 'bg-[#101B35] dark:bg-teal-600 text-white hover:opacity-90'
            }`}
          >
            {pushEnabled && currentPermission === 'granted'
              ? t('growthRadar.briefing.disablePush')
              : t('growthRadar.briefing.enablePush')}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-3 cursor-pointer">
            <div className="flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={morningEnabled}
                onChange={(e) => void handleToggleSchedule({ morningEnabled: e.target.checked })}
                className="w-4 h-4 accent-[#079B87]"
              />
              <span className="text-xs font-semibold text-[#101B35] dark:text-white">
                {t('growthRadar.briefing.morningTab')}
              </span>
            </div>
            <input
              type="time"
              value={morningTime}
              onChange={(e) => void handleToggleSchedule({ morningTime: e.target.value })}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200"
            />
          </label>

          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-3 cursor-pointer">
            <div className="flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={eveningEnabled}
                onChange={(e) => void handleToggleSchedule({ eveningEnabled: e.target.checked })}
                className="w-4 h-4 accent-[#079B87]"
              />
              <span className="text-xs font-semibold text-[#101B35] dark:text-white">
                {t('growthRadar.briefing.eveningTab')}
              </span>
            </div>
            <input
              type="time"
              value={eveningTime}
              onChange={(e) => void handleToggleSchedule({ eveningTime: e.target.value })}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <span>
            {t('growthRadar.briefing.permissionStatusLabel')}:{' '}
            <strong className="font-semibold text-slate-700 dark:text-slate-200">
              {currentPermission}
            </strong>
          </span>
          {currentPermission === 'granted' && (
            <button
              type="button"
              onClick={() => void handlePreviewPushNotification()}
              className="text-xs font-semibold text-[#079B87] dark:text-teal-300 hover:underline min-h-[36px]"
            >
              {t('growthRadar.briefing.sendPreview')}
            </button>
          )}
        </div>

        {prefsNotice && (
          <p className="text-xs text-[#079B87] dark:text-teal-300 font-medium">{prefsNotice}</p>
        )}
      </div>
    </div>
  );
}
