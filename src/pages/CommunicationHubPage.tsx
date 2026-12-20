import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Smartphone,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { ModuleHeader, ModuleStatCard, StatusBadge } from '../components/ui/ModuleChrome';
import {
  fetchBusinessCommSettingsApi,
  fetchCommunicationConfigApi,
  fetchCommunicationLogsApi,
  fetchCommunicationStatsApi,
  fetchCustomerPreferencesApi,
  retryCommunicationLogApi,
  saveBusinessCommSettingsApi,
  sendUnifiedCommunicationApi,
  testSmsConnectivityApi,
  upsertCustomerPreferenceApi,
} from '../services/communicationService';
import {
  fetchWhatsAppDiagnosticsApi,
  testWhatsAppConnectivityApi,
} from '../services/whatsappService';
import {
  buildSmsBusinessEventMessage,
  buildWhatsAppBusinessEventMessage,
  estimateSmsSegments,
} from '../../shared/communicationEngine';
import type {
  BusinessCommunicationSettings,
  CommunicationCategory,
  CommunicationConfigStatus,
  CommunicationDashboardStats,
  CommunicationDeliveryMode,
  CommunicationMessageRecord,
  CustomerCommunicationPreference,
  WhatsAppDiagnosticsResponse,
} from '../types/domain';

type HubTab = 'overview' | 'compose' | 'preferences' | 'settings';

export function CommunicationHubPage() {
  const { t, i18n } = useTranslation();
  const { activeBusiness, customers, fmtNum, fmtDateTime } = useAuth();
  const smsEnabled = FEATURE_FLAGS.ENABLE_SMS_CHANNEL;
  const businessId = activeBusiness?.id || '';

  const [tab, setTab] = useState<HubTab>('overview');
  const [loading, setLoading] = useState(false);
  const [config, setConfig] = useState<CommunicationConfigStatus | null>(null);
  const [waDiag, setWaDiag] = useState<WhatsAppDiagnosticsResponse | null>(null);
  const [stats, setStats] = useState<CommunicationDashboardStats | null>(null);
  const [logs, setLogs] = useState<CommunicationMessageRecord[]>([]);
  const [preferences, setPreferences] = useState<CustomerCommunicationPreference[]>([]);
  const [settings, setSettings] = useState<BusinessCommunicationSettings | null>(null);

  // Filters
  const [channelFilter, setChannelFilter] = useState(smsEnabled ? 'all' : 'whatsapp');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [testingWa, setTestingWa] = useState(false);
  const [waTestBanner, setWaTestBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingSms, setTestingSms] = useState(false);
  const [smsTestBanner, setSmsTestBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(null);

  // Quick Compose state
  const [composePhone, setComposePhone] = useState('');
  const [composeName, setComposeName] = useState('');
  const [composeMode, setComposeMode] = useState<CommunicationDeliveryMode>(
    smsEnabled ? 'whatsapp_first_sms_fallback' : 'whatsapp_only',
  );
  const [composeCategory, setComposeCategory] = useState<CommunicationCategory>('business_announcement');
  const [composeTitle, setComposeTitle] = useState('');
  const [composeMessage, setComposeMessage] = useState('');
  const [composeConsent, setComposeConsent] = useState(false);
  const [composeSending, setComposeSending] = useState(false);

  // Preference edit state
  const [prefPhone, setPrefPhone] = useState('');
  const [prefName, setPrefName] = useState('');
  const [prefChannel, setPrefChannel] = useState<'whatsapp' | 'sms' | 'both'>('whatsapp');
  const [prefTx, setPrefTx] = useState(true);
  const [prefPromo, setPrefPromo] = useState(false);
  const [prefWaOptOut, setPrefWaOptOut] = useState(false);
  const [prefSmsOptOut, setPrefSmsOptOut] = useState(false);
  const [prefSaving, setPrefSaving] = useState(false);

  // Settings form state
  const [settingsSaving, setSettingsSaving] = useState(false);

  const loadAll = useCallback(async () => {
    if (!businessId) return;
    setLoading(true);
    try {
      const [cfgRes, diagRes, statsRes, logsRes, prefRes, setRes] = await Promise.all([
        fetchCommunicationConfigApi(),
        fetchWhatsAppDiagnosticsApi(),
        fetchCommunicationStatsApi(businessId),
        fetchCommunicationLogsApi({
          businessId,
          channel: smsEnabled ? channelFilter : 'whatsapp',
          status: statusFilter,
          search: search.trim() || undefined,
          limit: 150,
        }),
        fetchCustomerPreferencesApi(businessId),
        fetchBusinessCommSettingsApi(businessId),
      ]);
      if (cfgRes.ok) {
        setConfig({
          whatsapp: cfgRes.whatsapp,
          sms: cfgRes.sms,
          unifiedReady: cfgRes.unifiedReady,
        });
      }
      if (diagRes) setWaDiag(diagRes);
      if (statsRes.ok && statsRes.stats) setStats(statsRes.stats);
      if (logsRes.ok) setLogs(logsRes.logs);
      if (prefRes.ok) setPreferences(prefRes.preferences);
      if (setRes.ok && setRes.settings) {
        setSettings(setRes.settings);
        setComposeMode(smsEnabled ? setRes.settings.defaultDeliveryMode : 'whatsapp_only');
      }
    } finally {
      setLoading(false);
    }
  }, [businessId, channelFilter, statusFilter, search, smsEnabled]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const smsPreview = useMemo(() => {
    if (!smsEnabled || !composeMessage.trim()) return '';
    return buildSmsBusinessEventMessage({
      businessName: activeBusiness?.name || 'NEXORA MAX',
      category:
        composeCategory === 'promotional_update'
          ? 'promotional_update'
          : composeCategory === 'new_customer'
            ? 'new_customer'
            : 'business_announcement',
      recipientName: composeName || undefined,
      title: composeTitle || undefined,
      message: composeMessage,
      language: i18n.language || 'en',
    });
  }, [smsEnabled, activeBusiness?.name, composeCategory, composeName, composeTitle, composeMessage, i18n.language]);

  const smsSeg = useMemo(() => estimateSmsSegments(smsPreview), [smsPreview]);

  const handleRetry = async (logId: string) => {
    setRetryingId(logId);
    setStatusBanner(null);
    try {
      const res = await retryCommunicationLogApi(logId);
      setStatusBanner({
        ok: res.sent,
        text: res.sent
          ? t('communications.hub.retrySuccess', { defaultValue: 'Retry sent successfully.' })
          : res.error || t('communications.hub.retryFailed', { defaultValue: 'Retry failed.' }),
      });
      await loadAll();
    } finally {
      setRetryingId(null);
    }
  };

  const handleTestWhatsApp = async () => {
    setTestingWa(true);
    setWaTestBanner(null);
    try {
      const res = await testWhatsAppConnectivityApi();
      setWaTestBanner({
        ok: res.ok,
        text: res.ok
          ? `${res.verifiedName || 'Meta Cloud API'}${res.displayPhoneNumber ? ` · ${res.displayPhoneNumber}` : ''}${res.qualityRating ? ` (${res.qualityRating})` : ''}`
          : res.missingVars?.length
            ? `Missing server env: ${res.missingVars.join(', ')}`
            : res.error || 'WhatsApp Cloud API connectivity check failed.',
      });
    } finally {
      setTestingWa(false);
    }
  };

  const handleTestSms = async () => {
    if (!smsEnabled) return;
    setTestingSms(true);
    setSmsTestBanner(null);
    try {
      const res = await testSmsConnectivityApi();
      setSmsTestBanner({
        ok: res.ok,
        text: res.ok
          ? `${res.provider.toUpperCase()}: ${res.balanceLabel || 'Connected'}`
          : res.error || 'SMS gateway check failed.',
      });
    } finally {
      setTestingSms(false);
    }
  };

  const handleComposeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessId || !composePhone.trim() || !composeMessage.trim() || !composeConsent) return;
    setComposeSending(true);
    setStatusBanner(null);
    try {
      const waText = buildWhatsAppBusinessEventMessage({
        businessName: activeBusiness?.name || 'NEXORA MAX',
        category:
          composeCategory === 'promotional_update'
            ? 'promotional_update'
            : composeCategory === 'new_customer'
              ? 'new_customer'
              : 'business_announcement',
        recipientName: composeName || undefined,
        title: composeTitle || undefined,
        message: composeMessage,
        language: i18n.language || 'en',
      });
      const res = await sendUnifiedCommunicationApi({
        businessId,
        businessName: activeBusiness?.name || 'NEXORA MAX',
        customerPhone: composePhone.trim(),
        recipientName: composeName.trim() || undefined,
        category: composeCategory,
        deliveryMode: smsEnabled ? composeMode : 'whatsapp_only',
        whatsappText: waText,
        ...(smsEnabled ? { smsText: smsPreview } : {}),
        consentGranted: composeConsent,
        isPromotional: composeCategory === 'promotional_update',
        language: i18n.language || 'en',
      });
      setStatusBanner({
        ok: res.sent,
        text: res.sent
          ? `Sent via ${res.results.filter((r) => r.status === 'sent' || r.status === 'queued' || r.status === 'delivered').map((r) => r.channel.toUpperCase()).join(' + ')}`
          : res.error || res.results.map((r) => `${r.channel}: ${r.error || r.status}`).join(' | '),
      });
      if (res.sent) {
        setComposeMessage('');
        setComposeTitle('');
      }
      await loadAll();
    } finally {
      setComposeSending(false);
    }
  };

  const handleSavePreference = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessId || !prefPhone.trim()) return;
    setPrefSaving(true);
    setStatusBanner(null);
    try {
      const res = await upsertCustomerPreferenceApi({
        businessId,
        phone: prefPhone.trim(),
        customerName: prefName.trim() || undefined,
        preferredChannel: smsEnabled ? prefChannel : 'whatsapp',
        allowTransactional: prefTx,
        allowPromotional: prefPromo,
        whatsappOptedOut: prefWaOptOut,
        smsOptedOut: smsEnabled ? prefSmsOptOut : false,
      });
      setStatusBanner({
        ok: res.ok,
        text: res.ok
          ? t('communications.hub.prefSaved', { defaultValue: 'Customer preferences saved.' })
          : res.error || 'Failed to save preferences.',
      });
      if (res.ok) {
        setPrefPhone('');
        setPrefName('');
        await loadAll();
      }
    } finally {
      setPrefSaving(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessId || !settings) return;
    setSettingsSaving(true);
    setStatusBanner(null);
    try {
      const res = await saveBusinessCommSettingsApi({
        businessId,
        defaultDeliveryMode: smsEnabled ? settings.defaultDeliveryMode : 'whatsapp_only',
        enableSmsFallback: smsEnabled ? settings.enableSmsFallback : false,
        autoSendReceipts: settings.autoSendReceipts,
        autoSendDebtAlerts: settings.autoSendDebtAlerts,
        autoSendOrderUpdates: settings.autoSendOrderUpdates,
        autoSendTrackingLinks: settings.autoSendTrackingLinks,
        ...(smsEnabled ? { smsSenderIdLabel: settings.smsSenderIdLabel } : {}),
      });
      setStatusBanner({
        ok: res.ok,
        text: res.ok
          ? t('communications.hub.settingsSaved', { defaultValue: 'Channel settings saved.' })
          : res.error || 'Failed to save settings.',
      });
      if (res.ok && res.settings) setSettings(res.settings);
    } finally {
      setSettingsSaving(false);
    }
  };

  const statusTone = (status: CommunicationMessageRecord['status']) => {
    if (status === 'delivered' || status === 'read') return 'success' as const;
    if (status === 'sent' || status === 'queued' || status === 'pending') return 'info' as const;
    if (status === 'opted_out_blocked') return 'warning' as const;
    return 'danger' as const;
  };

  if (!FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING) {
    return <Navigate to="/notifications/settings" replace />;
  }

  if (!activeBusiness) {
    return (
      <div className="p-8 text-center text-sm text-slate-500">
        {t('whatsappBiz.inbox.noBusinessSelected')}
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-6xl">
      <ModuleHeader
        module="messages"
        icon={MessageCircle}
        title={t('communications.hub.title', { defaultValue: 'WhatsApp Business Hub' })}
        subtitle={t('communications.hub.subtitle', {
          defaultValue: 'Official Meta WhatsApp Cloud API messaging, delivery analytics, retries, and consent preferences.',
        })}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/messages?tab=whatsapp"
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
              <span>{t('communications.hub.openInboxBtn', { defaultValue: 'WA Inbox' })}</span>
              <ExternalLink className="w-3 h-3 opacity-60" />
            </Link>
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{t('common.refresh', { defaultValue: 'Refresh' })}</span>
            </button>
          </div>
        }
      />

      {!FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
        <div
          role="status"
          className="p-4 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="space-y-0.5 max-w-3xl">
            <div className="font-semibold">
              {t('whatsappTrackingOnly.hubTitle', {
                defaultValue: 'WhatsApp Tracking Links Only Mode',
              })}
            </div>
            <p className="opacity-90">
              {t('whatsappTrackingOnly.bannerFull', {
                defaultValue:
                  'WhatsApp is temporarily limited to NEXORA TRACK shipment tracking links only. Receipts, debt reminders, inventory updates, and summaries are paused on WhatsApp. Use NEXORA Push & In-App Notifications for daily business alerts.',
              })}
            </p>
          </div>
          <Link
            to="/notifications/settings"
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white font-semibold shrink-0"
          >
            <span>{t('whatsappTrackingOnly.openPushSettingsBtn', { defaultValue: 'Push Settings' })}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        {(
          [
            { id: 'overview', icon: Activity, label: t('communications.hub.tabOverview', { defaultValue: 'Overview & Logs' }) },
            { id: 'compose', icon: Send, label: t('communications.hub.tabCompose', { defaultValue: 'Send Message' }) },
            { id: 'preferences', icon: Users, label: t('communications.hub.tabPreferences', { defaultValue: 'Customer Preferences' }) },
            { id: 'settings', icon: Settings2, label: t('communications.hub.tabSettings', { defaultValue: 'Settings' }) },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                tab === item.id
                  ? 'bg-[#101B35] text-white dark:bg-[#079B87]'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {statusBanner && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center gap-2 ${
            statusBanner.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200'
          }`}
        >
          {statusBanner.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* TAB 1: OVERVIEW & LOGS */}
      {tab === 'overview' && (
        <div className="space-y-5">
          {/* WhatsApp Provider Readiness Card (SMS hidden while disabled) */}
          <div className={`grid grid-cols-1 ${smsEnabled ? 'md:grid-cols-2' : ''} gap-4`}>
            <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
              {(() => {
                const waStatus = waDiag || config?.whatsapp;
                const sendingReady = Boolean(waStatus?.sendingConfigured ?? waStatus?.configured);
                const webhookReady = Boolean(waStatus?.webhookConfigured);
                const missingSending = waStatus?.missingSendingVars || [];
                const missingWebhook = waStatus?.missingWebhookVars || [];
                const varEntries: Array<[string, boolean]> = waStatus?.variables
                  ? [
                      ['WHATSAPP_ACCESS_TOKEN', waStatus.variables.WHATSAPP_ACCESS_TOKEN],
                      ['WHATSAPP_PHONE_NUMBER_ID', waStatus.variables.WHATSAPP_PHONE_NUMBER_ID],
                      ['WHATSAPP_BUSINESS_ACCOUNT_ID', waStatus.variables.WHATSAPP_BUSINESS_ACCOUNT_ID],
                      ['WHATSAPP_APP_SECRET', waStatus.variables.WHATSAPP_APP_SECRET],
                      ['WHATSAPP_WEBHOOK_VERIFY_TOKEN', waStatus.variables.WHATSAPP_WEBHOOK_VERIFY_TOKEN],
                    ]
                  : [];
                return (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <MessageCircle className="w-4 h-4 text-emerald-600" />
                          <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
                            Meta WhatsApp Cloud API
                          </h3>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {sendingReady
                            ? `API ${waStatus?.apiVersion || 'v21.0'} · Sending ready${webhookReady ? ' · Webhook ready' : ` · Webhook missing: ${missingWebhook.join(', ') || 'check secrets'}`}`
                            : `Missing sending env: ${(missingSending.length ? missingSending : ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID']).join(', ')}`}
                        </p>
                      </div>
                      <StatusBadge tone={sendingReady ? 'success' : 'warning'}>
                        {sendingReady ? 'Sending Ready' : 'Missing Sending Vars'}
                      </StatusBadge>
                    </div>

                    {varEntries.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {varEntries.map(([name, present]) => (
                          <span
                            key={name}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono ${
                              present
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70'
                                : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70'
                            }`}
                          >
                            <span>{present ? '✓' : '✗'}</span>
                            <span>{name}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    {waDiag && waDiag.caseMismatchHints.length > 0 && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300">
                        Case mismatch detected on server env: {waDiag.caseMismatchHints.join(', ')}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        disabled={testingWa}
                        onClick={() => void handleTestWhatsApp()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        {testingWa ? <Loader2 className="w-3 h-3 animate-spin" /> : <ShieldCheck className="w-3 h-3 text-[#079B87]" />}
                        <span>{t('communications.hub.testWaBtn', { defaultValue: 'Verify WhatsApp Connection' })}</span>
                      </button>
                      {waTestBanner && (
                        <span className={`text-[11px] font-medium truncate ${waTestBanner.ok ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {waTestBanner.text}
                        </span>
                      )}
                    </div>
                    {waDiag?.runtime && (
                      <p className="text-[10px] font-mono text-slate-400">
                        Runtime: {waDiag.runtime.isVercel ? `Vercel (${waDiag.runtime.vercelEnv})` : waDiag.runtime.nodeEnv}
                        {waDiag.runtime.region !== 'unknown' ? ` · ${waDiag.runtime.region}` : ''}
                      </p>
                    )}
                  </>
                );
              })()}
            </div>

            {smsEnabled && (
              <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Smartphone className="w-4 h-4 text-sky-600" />
                      <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
                        SMS Gateway ({config?.sms.activeProvider?.toUpperCase() || 'NONE'})
                      </h3>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {config?.sms.configured
                        ? `Mode: ${config.sms.mode}${config.sms.senderId ? ` · Sender: ${config.sms.senderId}` : ''}`
                        : 'Configure SMS gateway environment variables on the server.'}
                    </p>
                  </div>
                  <StatusBadge tone={config?.sms.configured ? 'success' : 'warning'}>
                    {config?.sms.configured ? config.sms.mode : 'Unconfigured'}
                  </StatusBadge>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={testingSms}
                    onClick={() => void handleTestSms()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {testingSms ? <Loader2 className="w-3 h-3 animate-spin" /> : <ShieldCheck className="w-3 h-3 text-[#079B87]" />}
                    <span>Test SMS Gateway</span>
                  </button>
                  {smsTestBanner && (
                    <span className={`text-[11px] font-medium truncate ${smsTestBanner.ok ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {smsTestBanner.text}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* KPI Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3.5">
            <ModuleStatCard module="messages" label={t('communications.stats.totalSent', { defaultValue: 'Total Sent' })} value={fmtNum(stats?.whatsappCount || 0)} />
            <ModuleStatCard module="messages" label={t('communications.stats.delivered', { defaultValue: 'Delivered' })} value={fmtNum(stats?.deliveredCount || 0)} />
            <ModuleStatCard module="messages" label={t('communications.stats.read', { defaultValue: 'Read' })} value={fmtNum(stats?.readCount || 0)} />
            <ModuleStatCard module="messages" label={t('communications.stats.pending', { defaultValue: 'Pending' })} value={fmtNum(stats?.pendingCount || 0)} />
            <ModuleStatCard module="messages" label={t('communications.stats.failed', { defaultValue: 'Failed' })} value={fmtNum(stats?.failedCount || 0)} />
            <ModuleStatCard module="messages" label={t('communications.stats.optedOut', { defaultValue: 'Opted-Out Blocked' })} value={fmtNum(stats?.optedOutBlockedCount || 0)} />
          </div>

          {/* Delivery History Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('communications.hub.searchPlaceholder', { defaultValue: 'Search phone, customer, or message...' })}
                  className="w-full ps-8 pe-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                />
              </div>
              {smsEnabled && (
                <select
                  value={channelFilter}
                  onChange={(e) => setChannelFilter(e.target.value)}
                  className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                >
                  <option value="all">All Channels</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="sms">SMS</option>
                </select>
              )}
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              >
                <option value="all">All Statuses</option>
                <option value="delivered">Delivered</option>
                <option value="read">Read</option>
                <option value="sent">Sent</option>
                <option value="pending">Pending</option>
                <option value="failed">Failed</option>
                <option value="opted_out_blocked">Opted-out Blocked</option>
              </select>
            </div>

            {logs.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                {t('communications.hub.emptyLogs', { defaultValue: 'No WhatsApp communication logs recorded yet for this business.' })}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold text-start">Recipient</th>
                      <th className="px-4 py-2.5 font-semibold text-start">Category</th>
                      <th className="px-4 py-2.5 font-semibold text-start">Status</th>
                      <th className="px-4 py-2.5 font-semibold text-start">Time</th>
                      <th className="px-4 py-2.5 font-semibold text-end">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {logs.map((row) => (
                      <tr key={row.id}>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#101B35] dark:text-slate-100">
                            {row.recipientName || '—'}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-slate-500">
                            {row.recipientPhoneMasked || row.recipientPhoneE164}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium">{row.category.replace(/_/g, ' ')}</div>
                          {row.errorMessage && (
                            <div className="text-[11px] text-rose-600 dark:text-rose-400 truncate max-w-[260px]">
                              {row.errorMessage}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge tone={statusTone(row.status)}>{row.status}</StatusBadge>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-slate-500">
                          {fmtDateTime(row.createdAtIso)}
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap">
                          {row.status === 'failed' && row.channel === 'whatsapp' && (
                            <button
                              type="button"
                              disabled={retryingId === row.id}
                              onClick={() => void handleRetry(row.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold disabled:opacity-50"
                            >
                              {retryingId === row.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
                              <span>Retry</span>
                            </button>
                          )}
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

      {/* TAB 2: QUICK COMPOSE */}
      {tab === 'compose' && (
        <form
          onSubmit={handleComposeSubmit}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 max-w-2xl"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">WhatsApp Number *</label>
              <input
                type="tel"
                required
                value={composePhone}
                onChange={(e) => setComposePhone(e.target.value)}
                placeholder="+255 712 345 678"
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Recipient Name</label>
              <input
                type="text"
                list="comm-customers-list"
                value={composeName}
                onChange={(e) => {
                  const val = e.target.value;
                  setComposeName(val);
                  const found = customers.find((c) => c.name === val);
                  if (found?.phone && !composePhone) setComposePhone(found.phone);
                }}
                placeholder="Optional customer name"
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
              />
              <datalist id="comm-customers-list">
                {customers.map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
            </div>
          </div>

          <div className={`grid grid-cols-1 ${smsEnabled ? 'sm:grid-cols-2' : ''} gap-3`}>
            <div>
              <label className="block text-xs font-semibold mb-1">Notification Type</label>
              <select
                value={composeCategory}
                onChange={(e) => setComposeCategory(e.target.value as CommunicationCategory)}
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
              >
                <option value="business_announcement">Business Announcement</option>
                <option value="new_customer">New Customer Welcome</option>
                <option value="payment_confirmation">Payment Update</option>
                <option value="business_event">General Business Event</option>
                <option value="promotional_update">Promotional Update (Requires Opt-in)</option>
              </select>
            </div>
            {smsEnabled && (
              <div>
                <label className="block text-xs font-semibold mb-1">Delivery Mode</label>
                <select
                  value={composeMode}
                  onChange={(e) => setComposeMode(e.target.value as CommunicationDeliveryMode)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                >
                  <option value="whatsapp_first_sms_fallback">WhatsApp + SMS Fallback</option>
                  <option value="whatsapp_only">WhatsApp Only</option>
                  <option value="sms_only">SMS Only</option>
                  <option value="both">Both (WhatsApp & SMS)</option>
                </select>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Title (optional)</label>
            <input
              type="text"
              value={composeTitle}
              onChange={(e) => setComposeTitle(e.target.value)}
              placeholder="e.g. Holiday Hours / Special Offer"
              className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold">Message *</label>
              {smsEnabled && smsPreview && (
                <span className="text-[11px] font-mono-tabular text-slate-500">
                  {smsSeg.charCount} chars · {smsSeg.segments} SMS ({smsSeg.encoding.toUpperCase()})
                </span>
              )}
            </div>
            <textarea
              required
              rows={4}
              maxLength={480}
              value={composeMessage}
              onChange={(e) => setComposeMessage(e.target.value)}
              placeholder="Write your WhatsApp message..."
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
            />
          </div>

          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer text-xs">
            <input
              type="checkbox"
              checked={composeConsent}
              onChange={(e) => setComposeConsent(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#079B87]"
            />
            <span>
              I confirm this customer consented to receive this{' '}
              {composeCategory === 'promotional_update' ? 'promotional WhatsApp message' : 'WhatsApp business notification'}.
            </span>
          </label>

          <button
            type="submit"
            disabled={!FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING || composeSending || !composeConsent}
            className="inline-flex items-center gap-2 px-5 min-h-[44px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold disabled:opacity-50"
          >
            {composeSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>
              {!FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING
                ? t('whatsappTrackingOnly.composeDisabledBtn', { defaultValue: 'Paused (Tracking Links Only)' })
                : composeSending
                  ? 'Sending...'
                  : 'Send via WhatsApp'}
            </span>
          </button>
        </form>
      )}

      {/* TAB 3: CUSTOMER PREFERENCES */}
      {tab === 'preferences' && (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
          <form
            onSubmit={handleSavePreference}
            className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3.5"
          >
            <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
              Add / Update Customer Consent
            </h3>
            <input
              type="tel"
              required
              value={prefPhone}
              onChange={(e) => setPrefPhone(e.target.value)}
              placeholder="+255 712 345 678"
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono-tabular"
            />
            <input
              type="text"
              value={prefName}
              onChange={(e) => setPrefName(e.target.value)}
              placeholder="Customer name (optional)"
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
            />
            {smsEnabled && (
              <div>
                <label className="block text-[11px] font-semibold mb-1">Preferred Channel</label>
                <select
                  value={prefChannel}
                  onChange={(e) => setPrefChannel(e.target.value as 'whatsapp' | 'sms' | 'both')}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                >
                  <option value="whatsapp">WhatsApp</option>
                  <option value="sms">SMS</option>
                  <option value="both">Both (WhatsApp + SMS)</option>
                </select>
              </div>
            )}
            <div className="space-y-2 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={prefTx} onChange={(e) => setPrefTx(e.target.checked)} className="accent-[#079B87]" />
                <span>Allow transactional WhatsApp alerts (receipts, orders, tracking)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={prefPromo} onChange={(e) => setPrefPromo(e.target.checked)} className="accent-[#079B87]" />
                <span>Allow promotional & product updates</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={prefWaOptOut} onChange={(e) => setPrefWaOptOut(e.target.checked)} className="accent-rose-600" />
                <span>Opted out of WhatsApp (STOP)</span>
              </label>
              {smsEnabled && (
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={prefSmsOptOut} onChange={(e) => setPrefSmsOptOut(e.target.checked)} className="accent-rose-600" />
                  <span>Opted out of SMS (STOP)</span>
                </label>
              )}
            </div>
            <button
              type="submit"
              disabled={prefSaving}
              className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{prefSaving ? 'Saving...' : 'Save Preference'}</span>
            </button>
          </form>

          <div className="lg:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            {preferences.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No custom customer preferences recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {preferences.map((p) => (
                  <div key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-semibold text-[#101B35] dark:text-white">
                        {p.customerName || p.phoneMasked || p.phoneE164}
                      </div>
                      <div className="text-[11px] font-mono-tabular text-slate-500">
                        {p.phoneMasked || p.phoneE164}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <StatusBadge tone={p.allowTransactional ? 'success' : 'neutral'}>
                        TX: {p.allowTransactional ? 'ON' : 'OFF'}
                      </StatusBadge>
                      <StatusBadge tone={p.allowPromotional ? 'info' : 'neutral'}>
                        Promo: {p.allowPromotional ? 'ON' : 'OFF'}
                      </StatusBadge>
                      {p.whatsappOptedOut && <StatusBadge tone="danger">WA STOP</StatusBadge>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: SETTINGS */}
      {tab === 'settings' && settings && (
        <form
          onSubmit={handleSaveSettings}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 max-w-xl"
        >
          {smsEnabled && (
            <>
              <div>
                <label className="block text-xs font-semibold mb-1">Default Delivery Mode</label>
                <select
                  value={settings.defaultDeliveryMode}
                  onChange={(e) =>
                    setSettings({ ...settings, defaultDeliveryMode: e.target.value as CommunicationDeliveryMode })
                  }
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
                >
                  <option value="whatsapp_first_sms_fallback">WhatsApp Primary + SMS Fallback</option>
                  <option value="whatsapp_only">WhatsApp Only</option>
                  <option value="sms_only">SMS Only</option>
                  <option value="both">Both (WhatsApp + SMS)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">SMS Sender ID Label (optional, max 11 chars)</label>
                <input
                  type="text"
                  maxLength={11}
                  value={settings.smsSenderIdLabel || ''}
                  onChange={(e) => setSettings({ ...settings, smsSenderIdLabel: e.target.value })}
                  placeholder="NEXORAMAX"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-mono"
                />
              </div>
              <label className="flex items-center gap-2 cursor-pointer text-xs">
                <input
                  type="checkbox"
                  checked={settings.enableSmsFallback}
                  onChange={(e) => setSettings({ ...settings, enableSmsFallback: e.target.checked })}
                  className="accent-[#079B87]"
                />
                <span>Enable automatic SMS fallback when WhatsApp delivery fails</span>
              </label>
            </>
          )}
          <div className="space-y-2.5 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoSendReceipts}
                onChange={(e) => setSettings({ ...settings, autoSendReceipts: e.target.checked })}
                className="accent-[#079B87]"
              />
              <span>Default on: Sales Receipts via WhatsApp</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoSendDebtAlerts}
                onChange={(e) => setSettings({ ...settings, autoSendDebtAlerts: e.target.checked })}
                className="accent-[#079B87]"
              />
              <span>Default on: Debt Reminders via WhatsApp</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoSendOrderUpdates}
                onChange={(e) => setSettings({ ...settings, autoSendOrderUpdates: e.target.checked })}
                className="accent-[#079B87]"
              />
              <span>Default on: Marketplace Order Updates via WhatsApp</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoSendTrackingLinks}
                onChange={(e) => setSettings({ ...settings, autoSendTrackingLinks: e.target.checked })}
                className="accent-[#079B87]"
              />
              <span>Default on: NEXORA TRACK Links via WhatsApp</span>
            </label>
          </div>
          <button
            type="submit"
            disabled={settingsSaving}
            className="inline-flex items-center gap-2 px-5 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{settingsSaving ? 'Saving...' : 'Save Settings'}</span>
          </button>
        </form>
      )}
    </div>
  );
}
