import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  Copy,
  Link2,
  MapPin,
  Plus,
  Radio,
  Satellite,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Truck,
  Unplug,
  WifiOff,
  X,
} from 'lucide-react';
import {
  SATELLITE_DATA_PROVIDERS,
  SUPPORTED_GPS_ADAPTERS,
  evaluateGpsHealthState,
} from '../../../shared/gpsGatewayEngine';
import { formatUtcToLocalTimestamp } from '../../../shared/personalTrackingEngine';
import {
  assignGpsDeviceToVehicleApi,
  connectGpsProviderApi,
  createGeofenceApi,
  deleteGeofenceApi,
  disconnectGpsDeviceApi,
  registerGpsDeviceApi,
  requestLogisticsAiIntelligenceApi,
} from '../../services/gpsGatewayService';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import type {
  GeofenceZone,
  GpsAdapterKey,
  GpsDevice,
  GpsProvider,
  LogisticsAiAnalysisResult,
  LogisticsAiReportType,
  SecurityAuditLogRecord,
  Vehicle,
} from '../../types/domain';

interface GpsDeviceGatewayPanelProps {
  businessId: string;
  providers: GpsProvider[];
  devices: GpsDevice[];
  vehicles: Vehicle[];
  geofences?: GeofenceZone[];
  securityLogs: SecurityAuditLogRecord[];
  canManageDevices: boolean;
}

export function GpsDeviceGatewayPanel({
  businessId,
  providers,
  devices,
  vehicles,
  geofences = [],
  securityLogs,
  canManageDevices,
}: GpsDeviceGatewayPanelProps) {
  const { t, i18n } = useTranslation();

  const [providerModalOpen, setProviderModalOpen] = useState(false);
  const [deviceModalOpen, setDeviceModalOpen] = useState(false);
  const [geofenceModalOpen, setGeofenceModalOpen] = useState(false);

  const [providerName, setProviderName] = useState('');
  const [providerAdapter, setProviderAdapter] = useState<GpsAdapterKey>('teltonika_json');
  const [providerAuthMode, setProviderAuthMode] = useState<'bearer_token' | 'hmac_sha256'>('bearer_token');
  const [providerEndpoint, setProviderEndpoint] = useState('');

  const [deviceProviderId, setDeviceProviderId] = useState('');
  const [deviceAdapter, setDeviceAdapter] = useState<GpsAdapterKey>('teltonika_json');
  const [deviceName, setDeviceName] = useState('');
  const [deviceImei, setDeviceImei] = useState('');
  const [deviceVehicleId, setDeviceVehicleId] = useState('');

  const [gfName, setGfName] = useState('');
  const [gfLat, setGfLat] = useState('-6.7924');
  const [gfLng, setGfLng] = useState('39.2083');
  const [gfRadius, setGfRadius] = useState('1000');
  const [gfAlertEntry, setGfAlertEntry] = useState(true);
  const [gfAlertExit, setGfAlertExit] = useState(true);

  const [aiReportType, setAiReportType] = useState<LogisticsAiReportType>('route_analysis');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState<LogisticsAiAnalysisResult | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [oneTimeSecretBanner, setOneTimeSecretBanner] = useState<{
    label: string;
    webhookUrl: string;
    secret: string;
  } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const handleConnectProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await connectGpsProviderApi({
        businessId,
        name: providerName.trim(),
        adapter: providerAdapter,
        authMode: providerAuthMode,
        apiEndpoint: providerEndpoint.trim() || undefined,
      });
      setOneTimeSecretBanner({
        label: res.provider.name,
        webhookUrl: res.webhookUrl,
        secret: res.oneTimeSecret,
      });
      setProviderModalOpen(false);
      setProviderName('');
      setProviderEndpoint('');
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const matchedVehicle = vehicles.find((v) => v.id === deviceVehicleId);
      const res = await registerGpsDeviceApi({
        businessId,
        providerId: deviceProviderId || undefined,
        adapter: deviceAdapter,
        deviceName: deviceName.trim(),
        hardwareImeiOrSerial: deviceImei.trim(),
        assignedVehicleId: matchedVehicle?.id,
        assignedVehicleReg: matchedVehicle?.registration,
      });
      setOneTimeSecretBanner({
        label: `${res.device.deviceName} (${res.device.hardwareImeiOrSerial})`,
        webhookUrl: res.webhookUrl,
        secret: res.oneTimeIngestToken,
      });
      setDeviceModalOpen(false);
      setDeviceName('');
      setDeviceImei('');
      setDeviceVehicleId('');
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAssignVehicle = async (device: GpsDevice, nextVehicleId: string) => {
    const vehicle = vehicles.find((v) => v.id === nextVehicleId);
    if (!vehicle) return;
    setError(null);
    setBusy(true);
    try {
      await assignGpsDeviceToVehicleApi({
        businessId,
        deviceId: device.id,
        vehicleId: vehicle.id,
        vehicleReg: vehicle.registration,
      });
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async (device: GpsDevice) => {
    setError(null);
    setBusy(true);
    try {
      await disconnectGpsDeviceApi({
        businessId,
        deviceId: device.id,
        reason: 'Disconnected by fleet operator',
      });
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const copySecret = async () => {
    if (!oneTimeSecretBanner) return;
    try {
      await navigator.clipboard.writeText(oneTimeSecretBanner.secret);
      setCopiedSecret(true);
      window.setTimeout(() => setCopiedSecret(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleCreateGeofence = async (e: React.FormEvent) => {
    e.preventDefault();
    const centerLat = Number(gfLat);
    const centerLng = Number(gfLng);
    const radiusMeters = Number(gfRadius);
    if (
      !gfName.trim() ||
      !Number.isFinite(centerLat) ||
      !Number.isFinite(centerLng) ||
      !Number.isFinite(radiusMeters) ||
      radiusMeters < 50
    ) {
      setError('Valid geofence name, coordinates, and radius (>= 50 m) are required.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await createGeofenceApi({
        businessId,
        name: gfName.trim(),
        centerLat,
        centerLng,
        radiusMeters,
        alertOnEntry: gfAlertEntry,
        alertOnExit: gfAlertExit,
      });
      setGeofenceModalOpen(false);
      setGfName('');
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteGeofence = async (geofenceId: string) => {
    setError(null);
    setBusy(true);
    try {
      await deleteGeofenceApi({ businessId, geofenceId });
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRunLogisticsAi = async () => {
    setAiError(null);
    setAiLoading(true);
    try {
      const res = await requestLogisticsAiIntelligenceApi({
        businessId,
        reportType: aiReportType,
        language: i18n.language,
      });
      setAiResult(res);
    } catch (err) {
      setAiError(getFriendlyErrorMessage(err));
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-display font-bold flex items-center gap-2 text-[#101B35] dark:text-white">
              <Server className="w-4 h-4 text-[#079B87]" />
              <span>{t('logistics.nx.gpsGatewayTitle')}</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-2xl">
              {t('logistics.nx.gpsGatewaySubtitle')}
            </p>
          </div>
          {canManageDevices && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setProviderModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold"
              >
                <Link2 className="w-3.5 h-3.5 text-[#079B87]" />
                <span>{t('logistics.nx.connectProviderBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setDeviceModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('logistics.nx.registerDeviceBtn')}</span>
              </button>
            </div>
          )}
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {oneTimeSecretBanner && (
          <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-800 space-y-2 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-amber-600" />
                <span>
                  {t('logistics.nx.oneTimeSecretTitle')} — {oneTimeSecretBanner.label}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOneTimeSecretBanner(null)}
                className="p-1 rounded text-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/40"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-amber-800 dark:text-amber-300">{t('logistics.nx.oneTimeSecretBody')}</p>
            <div className="text-[11px] font-mono bg-white dark:bg-slate-950 p-2.5 rounded-lg border border-amber-200 dark:border-amber-800 space-y-1 break-all">
              <div>
                <span className="text-slate-500">{t('logistics.nx.webhookEndpointLabel')}:</span>{' '}
                {`${window.location.origin}${oneTimeSecretBanner.webhookUrl}`}
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="font-bold select-all">{oneTimeSecretBanner.secret}</span>
                <button
                  type="button"
                  onClick={() => void copySecret()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600 text-white font-sans font-semibold shrink-0"
                >
                  {copiedSecret ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedSecret ? t('logistics.nx.copiedCode') : t('logistics.nx.copyCode')}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Connected Providers Strip */}
        <div className="space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            GPS Providers ({providers.length})
          </p>
          {providers.length === 0 ? (
            <p className="text-xs text-slate-500">{t('logistics.nx.noProvidersYet')}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              {providers.map((p) => (
                <div
                  key={p.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#101B35] dark:text-white truncate">{p.name}</span>
                    <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-mono text-[10px] uppercase">
                      {p.status}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500">
                    {p.adapter} · {p.authMode}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Registered Devices Table */}
        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            GPS Devices ({devices.length})
          </p>
          {devices.length === 0 ? (
            <p className="text-xs text-slate-500">{t('logistics.nx.noDevicesYet')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 px-3 text-start">{t('logistics.nx.deviceNameLabel')}</th>
                    <th className="py-2.5 px-3 text-start">{t('logistics.nx.adapterLabel')}</th>
                    <th className="py-2.5 px-3 text-start">{t('logistics.nx.assignVehicleLabel')}</th>
                    <th className="py-2.5 px-3 text-start">{t('common.status')}</th>
                    <th className="py-2.5 px-3 text-start">{t('logistics.nx.lastUpdatedUtcLabel')}</th>
                    <th className="py-2.5 px-3 text-end">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {devices.map((d) => {
                    const health = evaluateGpsHealthState({
                      gpsConsentGranted: true,
                      liveGpsEnabled: d.connectionStatus !== 'disconnected',
                      deviceConnectionStatus: d.connectionStatus,
                      lastCommunicationAtIso: d.lastCommunicationAtIso,
                      lastValidFixAtIso: d.lastValidFixAtIso,
                      accuracyMeters: d.lastAccuracyMeters,
                      hasCurrentCoords: typeof d.lastLat === 'number' && typeof d.lastLng === 'number',
                    });
                    const statusBadge =
                      d.connectionStatus === 'disconnected'
                        ? {
                            label: 'DISCONNECTED',
                            cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
                            icon: Unplug,
                          }
                        : health.state === 'live'
                          ? {
                              label: 'LIVE',
                              cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
                              icon: Radio,
                            }
                          : health.state === 'gps_signal_lost'
                            ? {
                                label: 'GPS SIGNAL LOST',
                                cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
                                icon: AlertTriangle,
                              }
                            : {
                                label: 'OFFLINE',
                                cls: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
                                icon: WifiOff,
                              };
                    const BadgeIcon = statusBadge.icon;

                    return (
                      <tr key={d.id}>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-[#101B35] dark:text-white">{d.deviceName}</div>
                          <div className="font-mono text-[11px] text-slate-500">{d.hardwareImeiOrSerial}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">{d.adapter}</td>
                        <td className="py-2.5 px-3">
                          {canManageDevices && d.connectionStatus !== 'disconnected' ? (
                            <select
                              value={d.assignedVehicleId || ''}
                              disabled={busy}
                              onChange={(e) => void handleAssignVehicle(d, e.target.value)}
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                            >
                              <option value="">{t('logistics.nx.unassignedVehicle')}</option>
                              {vehicles.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.registration} ({v.vehicleType})
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-mono">
                              <Truck className="w-3 h-3 text-slate-400" />
                              {d.assignedVehicleReg || t('logistics.nx.unassignedVehicle')}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold ${statusBadge.cls}`}
                          >
                            <BadgeIcon className="w-3 h-3" />
                            <span>{statusBadge.label}</span>
                          </span>
                          {d.lastAnomalyReason && (
                            <div className="text-[10px] font-mono text-rose-600 mt-0.5">
                              ⚠ {d.lastAnomalyReason}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {formatUtcToLocalTimestamp(d.lastCommunicationAtIso || d.lastValidFixAtIso, i18n.language)}
                          {typeof d.lastLat === 'number' && typeof d.lastLng === 'number' && (
                            <div className="text-[10px] text-slate-400">
                              {d.lastLat.toFixed(4)}, {d.lastLng.toFixed(4)}
                            </div>
                          )}
                          {(d.gnssConstellation || typeof d.satellitesCount === 'number' || typeof d.hdop === 'number') && (
                            <div className="text-[10px] text-teal-700 dark:text-teal-400">
                              {[
                                d.gnssConstellation,
                                typeof d.satellitesCount === 'number' ? `${d.satellitesCount} sats` : null,
                                typeof d.hdop === 'number' ? `HDOP ${d.hdop}` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-end">
                          {canManageDevices && d.connectionStatus !== 'disconnected' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDisconnect(d)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-semibold disabled:opacity-50"
                            >
                              <Unplug className="w-3 h-3" />
                              <span>{t('logistics.nx.disconnectBtn')}</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Supported Hardware Adapters Reference (Honest Protocol Docs) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
        <h4 className="font-display font-bold text-sm flex items-center gap-2 text-[#101B35] dark:text-white">
          <Activity className="w-4 h-4 text-[#079B87]" />
          <span>{t('logistics.nx.supportedAdaptersTitle')}</span>
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {SUPPORTED_GPS_ADAPTERS.map((adp) => (
            <div
              key={adp.key}
              className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950 space-y-1"
            >
              <div className="font-bold text-[#101B35] dark:text-white">{adp.label}</div>
              <p className="text-slate-600 dark:text-slate-300 leading-snug">{adp.protocolNote}</p>
              <div className="font-mono text-[10px] text-teal-700 dark:text-teal-400">
                POST {adp.sampleWebhookPath}
              </div>
              <div className="font-mono text-[10px] text-slate-400">{adp.sampleFields}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Satellite Data & Multi-GNSS Providers */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-display font-bold text-sm flex items-center gap-2 text-[#101B35] dark:text-white">
            <Satellite className="w-4 h-4 text-[#079B87]" />
            <span>{t('logistics.nx.satelliteProvidersTitle')}</span>
          </h4>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {SATELLITE_DATA_PROVIDERS.map((sat) => {
            const badgeCls =
              sat.status === 'active_builtin'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                : sat.status === 'webhook_ready'
                  ? 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800'
                  : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800';
            const badgeLabel =
              sat.status === 'active_builtin'
                ? t('logistics.nx.satStatusBuiltin')
                : sat.status === 'webhook_ready'
                  ? t('logistics.nx.satStatusWebhook')
                  : t('logistics.nx.satStatusRequiresCreds');
            return (
              <div
                key={sat.id}
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-bold text-[#101B35] dark:text-white leading-snug">{sat.name}</span>
                  <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] shrink-0 ${badgeCls}`}>
                    {badgeLabel}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-slate-500">{sat.constellationsOrNetwork}</div>
                <p className="text-slate-600 dark:text-slate-300 leading-snug">{sat.summary}</p>
                <p className="text-[10px] text-slate-400">{sat.docsNote}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Geofence & Corridor Rules */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-display font-bold text-sm flex items-center gap-2 text-[#101B35] dark:text-white">
              <MapPin className="w-4 h-4 text-amber-600" />
              <span>
                {t('logistics.nx.geofenceRulesTitle')} ({geofences.length})
              </span>
            </h4>
            <p className="text-slate-500 mt-0.5">{t('logistics.nx.geofenceRulesSubtitle')}</p>
          </div>
          {canManageDevices && (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setGeofenceModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101B35] text-white font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('logistics.nx.addGeofenceBtn')}</span>
            </button>
          )}
        </div>
        {geofences.length === 0 ? (
          <p className="text-slate-500">{t('logistics.nx.noGeofencesYet')}</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {geofences.map((gf) => (
              <div
                key={gf.id}
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 flex items-start justify-between gap-2"
              >
                <div className="space-y-1 min-w-0">
                  <div className="font-bold text-[#101B35] dark:text-white truncate">{gf.name}</div>
                  <div className="font-mono text-[11px] text-slate-500">
                    {gf.centerLat.toFixed(4)}, {gf.centerLng.toFixed(4)} · {gf.radiusMeters} m
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {gf.alertOnEntry ? 'Entry ✓' : ''} {gf.alertOnExit ? 'Exit ✓' : ''}
                  </div>
                </div>
                {canManageDevices && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteGeofence(gf.id)}
                    aria-label={t('common.delete')}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* NEXORA AI Logistics Intelligence */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="font-display font-bold text-sm flex items-center gap-2 text-[#101B35] dark:text-white">
              <Bot className="w-4 h-4 text-[#0891B2]" />
              <span>{t('logistics.nx.aiIntelligenceTitle')}</span>
            </h4>
            <p className="text-slate-500 mt-0.5">{t('logistics.nx.aiIntelligenceSubtitle')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={aiReportType}
              onChange={(e) => setAiReportType(e.target.value as LogisticsAiReportType)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium"
            >
              <option value="route_analysis">{t('logistics.nx.aiReport_route_analysis')}</option>
              <option value="eta_analysis">{t('logistics.nx.aiReport_eta_analysis')}</option>
              <option value="unusual_movement">{t('logistics.nx.aiReport_unusual_movement')}</option>
              <option value="shipment_status">{t('logistics.nx.aiReport_shipment_status')}</option>
              <option value="vehicle_activity">{t('logistics.nx.aiReport_vehicle_activity')}</option>
              <option value="delivery_performance">{t('logistics.nx.aiReport_delivery_performance')}</option>
            </select>
            <button
              type="button"
              disabled={aiLoading}
              onClick={() => void handleRunLogisticsAi()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0891B2] hover:bg-cyan-700 text-white font-semibold disabled:opacity-50"
            >
              <Bot className="w-3.5 h-3.5" />
              <span>{aiLoading ? '...' : t('logistics.nx.runAiAnalysisBtn')}</span>
            </button>
          </div>
        </div>
        {aiError && (
          <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300">
            {aiError}
          </div>
        )}
        {aiResult && (
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#101B35] dark:text-white">
                {t(`logistics.nx.aiReport_${aiResult.reportType}`)}
              </span>
              <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                {aiResult.source === 'ai' ? 'NEXORA AI' : 'VERIFIED TELEMETRY FALLBACK'} ·{' '}
                {formatUtcToLocalTimestamp(aiResult.generatedAtIso, i18n.language)}
              </span>
            </div>
            <p className="text-slate-700 dark:text-slate-200 leading-relaxed">{aiResult.summary}</p>
            {aiResult.highlights.length > 0 && (
              <ul className="list-disc ps-4 space-y-0.5 text-slate-600 dark:text-slate-300">
                {aiResult.highlights.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            )}
            {aiResult.warnings.length > 0 && (
              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-300 space-y-0.5">
                {aiResult.warnings.map((w, i) => (
                  <p key={i}>⚠ {w}</p>
                ))}
              </div>
            )}
            {aiResult.recommendations.length > 0 && (
              <div className="text-teal-800 dark:text-teal-300 space-y-0.5">
                {aiResult.recommendations.map((r, i) => (
                  <p key={i}>→ {r}</p>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Security & Anti-Fraud Audit Trail */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
        <h4 className="font-display font-bold text-sm flex items-center gap-2 text-[#101B35] dark:text-white">
          <ShieldAlert className="w-4 h-4 text-amber-600" />
          <span>
            {t('logistics.nx.securityAuditTitle')} ({securityLogs.length})
          </span>
        </h4>
        {securityLogs.length === 0 ? (
          <p className="text-slate-500">{t('logistics.nx.noSecurityAlertsYet')}</p>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-60 overflow-y-auto">
            {securityLogs.slice(0, 20).map((log) => (
              <div key={log.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <span
                    className={`inline-block px-1.5 py-0.5 rounded font-mono text-[10px] font-bold ${
                      log.severity === 'critical' || log.severity === 'high'
                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                        : log.severity === 'medium'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {log.eventType}
                  </span>
                  <p className="text-slate-700 dark:text-slate-200">{log.details}</p>
                </div>
                <span className="font-mono text-[11px] text-slate-400">
                  {formatUtcToLocalTimestamp(log.timestampUtc, i18n.language)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Connect Provider Modal */}
      {providerModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-xl text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold">{t('logistics.nx.connectProviderBtn')}</h3>
              <button type="button" onClick={() => setProviderModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleConnectProvider(e)} className="space-y-3">
              <div>
                <label className="block font-semibold mb-1">{t('logistics.nx.providerNameLabel')}</label>
                <input
                  type="text"
                  required
                  value={providerName}
                  onChange={(e) => setProviderName(e.target.value)}
                  placeholder="Dar Fleet Traccar Server"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{t('logistics.nx.adapterLabel')}</label>
                <select
                  value={providerAdapter}
                  onChange={(e) => setProviderAdapter(e.target.value as GpsAdapterKey)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  {SUPPORTED_GPS_ADAPTERS.map((a) => (
                    <option key={a.key} value={a.key}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{t('logistics.nx.authModeLabel')}</label>
                <select
                  value={providerAuthMode}
                  onChange={(e) => setProviderAuthMode(e.target.value as 'bearer_token' | 'hmac_sha256')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  <option value="bearer_token">Bearer Token</option>
                  <option value="hmac_sha256">HMAC-SHA256 Signature</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProviderModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#079B87] text-white font-semibold disabled:opacity-50"
                >
                  {busy ? '...' : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Register GPS Hardware Device Modal */}
      {deviceModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-xl text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold">{t('logistics.nx.registerDeviceBtn')}</h3>
              <button type="button" onClick={() => setDeviceModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleRegisterDevice(e)} className="space-y-3">
              <div>
                <label className="block font-semibold mb-1">{t('logistics.nx.deviceNameLabel')}</label>
                <input
                  type="text"
                  required
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  placeholder="Scania R450 Tracker #1"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{t('logistics.nx.imeiSerialLabel')}</label>
                <input
                  type="text"
                  required
                  value={deviceImei}
                  onChange={(e) => setDeviceImei(e.target.value)}
                  placeholder="359632109482112"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{t('logistics.nx.adapterLabel')}</label>
                <select
                  value={deviceAdapter}
                  onChange={(e) => setDeviceAdapter(e.target.value as GpsAdapterKey)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  {SUPPORTED_GPS_ADAPTERS.map((a) => (
                    <option key={a.key} value={a.key}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
              {providers.length > 0 && (
                <div>
                  <label className="block font-semibold mb-1">{t('logistics.nx.providerNameLabel')}</label>
                  <select
                    value={deviceProviderId}
                    onChange={(e) => setDeviceProviderId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  >
                    <option value="">Direct Device Webhook</option>
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block font-semibold mb-1">{t('logistics.nx.assignVehicleLabel')}</label>
                <select
                  value={deviceVehicleId}
                  onChange={(e) => setDeviceVehicleId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  <option value="">{t('logistics.nx.unassignedVehicle')}</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.registration} ({v.vehicleType})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDeviceModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#079B87] text-white font-semibold disabled:opacity-50"
                >
                  {busy ? '...' : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Create Geofence Modal */}
      {geofenceModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-xl text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold">{t('logistics.nx.addGeofenceBtn')}</h3>
              <button type="button" onClick={() => setGeofenceModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreateGeofence(e)} className="space-y-3">
              <div>
                <label className="block font-semibold mb-1">{t('logistics.nx.geofenceNameLabel')}</label>
                <input
                  type="text"
                  required
                  value={gfName}
                  onChange={(e) => setGfName(e.target.value)}
                  placeholder="Dar Port Perimeter"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold mb-1">Latitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    required
                    value={gfLat}
                    onChange={(e) => setGfLat(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Longitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    required
                    value={gfLng}
                    onChange={(e) => setGfLng(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">{t('logistics.nx.geofenceRadiusLabel')}</label>
                <input
                  type="number"
                  min={50}
                  max={100000}
                  required
                  value={gfRadius}
                  onChange={(e) => setGfRadius(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono"
                />
              </div>
              <div className="flex flex-wrap gap-4 pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gfAlertEntry}
                    onChange={(e) => setGfAlertEntry(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300"
                  />
                  <span>{t('logistics.nx.alertOnEntryLabel')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gfAlertExit}
                    onChange={(e) => setGfAlertExit(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300"
                  />
                  <span>{t('logistics.nx.alertOnExitLabel')}</span>
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setGeofenceModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#079B87] text-white font-semibold disabled:opacity-50"
                >
                  {busy ? '...' : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
