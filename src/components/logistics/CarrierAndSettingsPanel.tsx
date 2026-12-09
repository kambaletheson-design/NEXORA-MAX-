import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Building2,
  Check,
  ExternalLink,
  Globe,
  Plus,
  Settings,
  ShieldCheck,
  Trash2,
  Truck,
  Users,
  X,
} from 'lucide-react';
import type {
  CarrierIntegration,
  CarrierMode,
  CompanyBranch,
  TrackingPlanConfig,
  TrackingPlanTier,
  TrackingSettings,
} from '../../types/domain';
import {
  calculatePerVehicleSubscriptionCost,
  checkVehicleQuota,
  DEFAULT_GPS_STALE_THRESHOLD_SEC,
} from '../../../shared/nexoraTrackEngine';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';

interface CarrierAndSettingsPanelProps {
  settings: TrackingSettings | null;
  plans: TrackingPlanConfig[];
  carriers: CarrierIntegration[];
  branches?: CompanyBranch[];
  vehiclesCount?: number;
  monthlyShipmentsCount: number;
  busy: boolean;
  onSaveSettings: (payload: {
    selectedPlan: TrackingPlanTier;
    defaultGpsIntervalSec: 30 | 60 | 180;
    gpsStaleThresholdSec: number;
    notifyOnMilestones: boolean;
    autoPublishPublicTracking: boolean;
    defaultOriginHub?: string;
    activeBranchId?: string;
    additionalVehiclesPaid?: number;
    enforceVehicleQuota?: boolean;
  }) => Promise<void>;
  onSaveCarrier: (payload: {
    existing?: CarrierIntegration;
    carrierCode: string;
    carrierName: string;
    mode: CarrierMode;
    supportedRegions: string;
    trackingUrlTemplate?: string;
    apiEndpoint?: string;
    status: 'active' | 'inactive';
    notes?: string;
  }) => Promise<void>;
  onDeleteCarrier: (carrier: CarrierIntegration) => Promise<void>;
  onCreateBranch?: (payload: {
    name: string;
    code: string;
    city: string;
    country: string;
    address?: string;
    managerName?: string;
    phone?: string;
    isPrimary?: boolean;
  }) => Promise<void>;
  onDeleteBranch?: (branch: CompanyBranch) => Promise<void>;
}

export function CarrierAndSettingsPanel({
  settings,
  plans,
  carriers,
  branches = [],
  vehiclesCount = 0,
  monthlyShipmentsCount,
  busy,
  onSaveSettings,
  onSaveCarrier,
  onDeleteCarrier,
  onCreateBranch,
  onDeleteBranch,
}: CarrierAndSettingsPanelProps) {
  const { t } = useTranslation();

  const [selectedPlan, setSelectedPlan] = useState<TrackingPlanTier>(
    settings?.selectedPlan || 'FREE',
  );
  const [defaultGpsIntervalSec, setDefaultGpsIntervalSec] = useState<30 | 60 | 180>(
    settings?.defaultGpsIntervalSec || 60,
  );
  const [gpsStaleThresholdSec, setGpsStaleThresholdSec] = useState<number>(
    settings?.gpsStaleThresholdSec || DEFAULT_GPS_STALE_THRESHOLD_SEC,
  );
  const [notifyOnMilestones, setNotifyOnMilestones] = useState<boolean>(
    settings?.notifyOnMilestones ?? true,
  );
  const [autoPublishPublicTracking, setAutoPublishPublicTracking] = useState<boolean>(
    settings?.autoPublishPublicTracking ?? true,
  );
  const [defaultOriginHub, setDefaultOriginHub] = useState<string>(
    settings?.defaultOriginHub || '',
  );
  const [activeBranchId, setActiveBranchId] = useState<string>(
    settings?.activeBranchId || '',
  );
  const [additionalVehiclesPaid, setAdditionalVehiclesPaid] = useState<number>(
    settings?.additionalVehiclesPaid ?? 0,
  );
  const [enforceVehicleQuota, setEnforceVehicleQuota] = useState<boolean>(
    settings?.enforceVehicleQuota ?? false,
  );
  const [settingsSaved, setSettingsSaved] = useState(false);

  const [branchForm, setBranchForm] = useState({
    name: '',
    code: '',
    city: '',
    country: 'Tanzania',
    managerName: '',
    isPrimary: false,
  });

  useEffect(() => {
    if (!settings) return;
    setSelectedPlan(settings.selectedPlan);
    setDefaultGpsIntervalSec(settings.defaultGpsIntervalSec);
    setGpsStaleThresholdSec(settings.gpsStaleThresholdSec);
    setNotifyOnMilestones(settings.notifyOnMilestones);
    setAutoPublishPublicTracking(settings.autoPublishPublicTracking);
    setDefaultOriginHub(settings.defaultOriginHub || '');
    setActiveBranchId(settings.activeBranchId || '');
    setAdditionalVehiclesPaid(settings.additionalVehiclesPaid ?? 0);
    setEnforceVehicleQuota(settings.enforceVehicleQuota ?? false);
  }, [settings]);

  const [carrierModalOpen, setCarrierModalOpen] = useState(false);
  const [editingCarrier, setEditingCarrier] = useState<CarrierIntegration | undefined>(undefined);
  const [carrierCode, setCarrierCode] = useState('');
  const [carrierName, setCarrierName] = useState('');
  const [mode, setMode] = useState<CarrierMode>('manual_verified');
  const [supportedRegions, setSupportedRegions] = useState('');
  const [trackingUrlTemplate, setTrackingUrlTemplate] = useState('');
  const [apiEndpoint, setApiEndpoint] = useState('');
  const [carrierStatus, setCarrierStatus] = useState<'active' | 'inactive'>('active');
  const [notes, setNotes] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activePlanObj =
    plans.find((p) => p.tier === selectedPlan) || plans[0];
  const vehicleBillingPreview = activePlanObj
    ? calculatePerVehicleSubscriptionCost({
        plan: activePlanObj,
        activeVehicleCount: vehiclesCount,
      })
    : null;
  const quotaCheck = activePlanObj
    ? checkVehicleQuota({
        plan: activePlanObj,
        settings: settings
          ? {
              ...settings,
              additionalVehiclesPaid,
              enforceVehicleQuota,
            }
          : ({
              id: 'preview',
              businessId: '',
              ownerId: '',
              selectedPlan,
              defaultGpsIntervalSec,
              gpsStaleThresholdSec,
              notifyOnMilestones,
              autoPublishPublicTracking,
              additionalVehiclesPaid,
              enforceVehicleQuota,
            } satisfies TrackingSettings),
        currentVehicleCount: vehiclesCount,
      })
    : null;

  const openCarrierModal = (existing?: CarrierIntegration) => {
    setErrorMsg(null);
    setEditingCarrier(existing);
    setCarrierCode(existing?.carrierCode || '');
    setCarrierName(existing?.carrierName || '');
    setMode(existing?.mode || 'manual_verified');
    setSupportedRegions(existing?.supportedRegions || 'East Africa');
    setTrackingUrlTemplate(existing?.trackingUrlTemplate || '');
    setApiEndpoint(existing?.apiEndpoint || '');
    setCarrierStatus(existing?.status || 'active');
    setNotes(existing?.notes || '');
    setCarrierModalOpen(true);
  };

  const handleSaveSettingsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await onSaveSettings({
        selectedPlan,
        defaultGpsIntervalSec,
        gpsStaleThresholdSec,
        notifyOnMilestones,
        autoPublishPublicTracking,
        defaultOriginHub: defaultOriginHub.trim() || undefined,
        activeBranchId: activeBranchId || undefined,
        additionalVehiclesPaid,
        enforceVehicleQuota,
      });
      setSettingsSaved(true);
      window.setTimeout(() => setSettingsSaved(false), 2500);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    }
  };

  const handleSaveCarrierSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!carrierCode.trim() || !carrierName.trim() || !supportedRegions.trim()) {
      setErrorMsg(t('common.required'));
      return;
    }
    try {
      await onSaveCarrier({
        existing: editingCarrier,
        carrierCode: carrierCode.trim(),
        carrierName: carrierName.trim(),
        mode,
        supportedRegions: supportedRegions.trim(),
        trackingUrlTemplate: trackingUrlTemplate.trim() || undefined,
        apiEndpoint: apiEndpoint.trim() || undefined,
        status: carrierStatus,
        notes: notes.trim() || undefined,
      });
      setCarrierModalOpen(false);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Workspace Tracking Settings */}
      <form
        onSubmit={(e) => void handleSaveSettingsSubmit(e)}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Settings className="w-5 h-5 text-teal-600" />
            <div>
              <h2 className="text-base font-display font-bold">{t('logistics.nx.settingsHeading')}</h2>
              <p className="text-xs text-slate-500">{t('logistics.nx.settingsSub')}</p>
            </div>
          </div>
          {settingsSaved && (
            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              {t('common.saved')}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium mb-1">
              {t('logistics.nx.selectedPlanLabel')}
            </label>
            <select
              value={selectedPlan}
              onChange={(e) => setSelectedPlan(e.target.value as TrackingPlanTier)}
              className="w-full px-3 min-h-[40px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {plans.map((p) => (
                <option key={p.tier} value={p.tier}>
                  {p.name} (${p.monthlyUsd}/mo · {p.maxMonthlyShipments} shipments)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">
              {t('logistics.nx.gpsIntervalLabel')}
            </label>
            <select
              value={defaultGpsIntervalSec}
              onChange={(e) => setDefaultGpsIntervalSec(Number(e.target.value) as 30 | 60 | 180)}
              className="w-full px-3 min-h-[40px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value={30}>30s (High precision)</option>
              <option value={60}>60s (Balanced)</option>
              <option value={180}>180s (Battery saver)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">
              {t('logistics.nx.staleTimeoutLabel')}
            </label>
            <input
              type="number"
              min={60}
              max={3600}
              value={gpsStaleThresholdSec}
              onChange={(e) => setGpsStaleThresholdSec(Number(e.target.value) || 300)}
              className="w-full px-3 min-h-[40px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">
              {t('logistics.nx.defaultHubLabel')}
            </label>
            <input
              type="text"
              value={defaultOriginHub}
              onChange={(e) => setDefaultOriginHub(e.target.value)}
              placeholder="Dar es Salaam Central Hub"
              className="w-full px-3 min-h-[40px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          {branches.length > 0 && (
            <div>
              <label className="block text-xs font-medium mb-1">
                {t('logistics.nx.branchLabel')}
              </label>
              <select
                value={activeBranchId}
                onChange={(e) => setActiveBranchId(e.target.value)}
                className="w-full px-3 min-h-[40px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">{t('logistics.nx.allBranches')}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} [{b.code}]
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium mb-1">Extra Paid Vehicle Slots</label>
            <input
              type="number"
              min={0}
              max={500}
              value={additionalVehiclesPaid}
              onChange={(e) => setAdditionalVehiclesPaid(Math.max(0, Number(e.target.value) || 0))}
              className="w-full px-3 min-h-[40px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-4 pt-1 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={notifyOnMilestones}
              onChange={(e) => setNotifyOnMilestones(e.target.checked)}
              className="rounded border-slate-300 text-teal-600"
            />
            <span>{t('logistics.nx.notifyMilestonesLabel')}</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={autoPublishPublicTracking}
              onChange={(e) => setAutoPublishPublicTracking(e.target.checked)}
              className="rounded border-slate-300 text-teal-600"
            />
            <span>{t('logistics.nx.autoPublishPublicLabel')}</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={enforceVehicleQuota}
              onChange={(e) => setEnforceVehicleQuota(e.target.checked)}
              className="rounded border-slate-300 text-teal-600"
            />
            <span>Enforce Vehicle Fleet Quota</span>
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold disabled:opacity-50"
          >
            {busy ? '...' : t('common.save')}
          </button>
        </div>
      </form>

      {/* Tracking Plans Tiers */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-display font-bold flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-teal-600" />
              <span>{t('logistics.nx.plansHeading')}</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('logistics.nx.monthlyUsageLabel', { count: monthlyShipmentsCount })}
            </p>
          </div>
          <span className="text-[11px] px-2.5 py-1 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300 font-medium">
            {t('logistics.nx.billingDormantNotice')}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {plans.map((plan) => {
            const isActive = selectedPlan === plan.tier;
            return (
              <div
                key={plan.tier}
                className={`rounded-xl p-4 border flex flex-col justify-between ${
                  isActive
                    ? 'border-teal-600 ring-1 ring-teal-600/20 bg-teal-50/30 dark:bg-teal-950/15'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-display font-bold text-sm">{plan.name}</span>
                    <span className="text-[11px] font-mono text-slate-500">{plan.tier}</span>
                  </div>
                  <div className="text-xl font-display font-bold font-mono-tabular">
                    ${plan.monthlyUsd}
                    <span className="text-xs font-normal text-slate-500">/mo</span>
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">{plan.description}</p>
                  <ul className="space-y-1.5 pt-2 text-xs text-slate-700 dark:text-slate-300">
                    <li className="flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span>{plan.maxMonthlyShipments.toLocaleString()} shipments / mo</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span>QR Labels & Scanner: {plan.qrScannerAllowed ? 'Yes' : 'No'}</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span>Live Consented GPS: {plan.liveGpsAllowed ? 'Yes' : 'No'}</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span>Carrier Integrations: {plan.carrierIntegrationAllowed ? 'Yes' : 'No'}</span>
                    </li>
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedPlan(plan.tier)}
                  className={`mt-4 w-full py-2 rounded-lg text-xs font-semibold transition-colors ${
                    isActive
                      ? 'bg-teal-700 text-white'
                      : 'border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {isActive ? t('logistics.nx.currentTierBtn') : t('logistics.nx.selectTierBtn')}
                </button>
              </div>
            );
          })}
        </div>

        {/* Per-Vehicle Commercial Pricing & Quota Preview */}
        {vehicleBillingPreview && quotaCheck && (
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="space-y-1">
              <div className="font-semibold flex items-center gap-1.5 text-slate-900 dark:text-slate-100">
                <Truck className="w-4 h-4 text-teal-600" />
                <span>{t('logistics.nx.perVehicleCalcTitle')}</span>
              </div>
              <p className="text-slate-500">
                {t('logistics.nx.perVehicleAddonLabel', {
                  base: vehicleBillingPreview.baseMonthlyUsd,
                  included: vehicleBillingPreview.includedVehicles,
                  extra: vehicleBillingPreview.billableExtraVehicles,
                  rate: vehicleBillingPreview.perVehicleMonthlyUsd,
                })}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
              <span className="px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                {t('logistics.nx.activeVehiclesQuotaLabel', {
                  count: vehiclesCount,
                  max: quotaCheck.limit,
                })}
              </span>
              <span className="px-2.5 py-1 rounded bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 font-bold">
                {t('logistics.nx.estMonthlyVehicleTotal', {
                  tier: selectedPlan,
                  total: vehicleBillingPreview.totalMonthlyUsd,
                })}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Regional Branches & Hubs */}
      {onCreateBranch && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Building2 className="w-5 h-5 text-teal-600" />
              <div>
                <h3 className="text-base font-display font-bold">{t('logistics.nx.branchesTitle')}</h3>
                <p className="text-xs text-slate-500">{t('logistics.nx.branchesSubtitle')}</p>
              </div>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!branchForm.name.trim() || !branchForm.city.trim()) return;
              setErrorMsg(null);
              try {
                await onCreateBranch({
                  name: branchForm.name.trim(),
                  code: branchForm.code.trim() || branchForm.city.trim().slice(0, 3).toUpperCase(),
                  city: branchForm.city.trim(),
                  country: branchForm.country.trim() || 'Tanzania',
                  managerName: branchForm.managerName.trim() || undefined,
                  isPrimary: branchForm.isPrimary,
                });
                setBranchForm({
                  name: '',
                  code: '',
                  city: '',
                  country: 'Tanzania',
                  managerName: '',
                  isPrimary: false,
                });
              } catch (err) {
                setErrorMsg(getFriendlyErrorMessage(err));
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end"
          >
            <div>
              <label className="block text-[11px] font-medium mb-1">{t('logistics.nx.branchNameLabel')}</label>
              <input
                type="text"
                required
                value={branchForm.name}
                onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })}
                placeholder="Arusha North Depot"
                className="w-full px-3 min-h-[38px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium mb-1">{t('logistics.nx.branchCodeLabel')}</label>
              <input
                type="text"
                value={branchForm.code}
                onChange={(e) => setBranchForm({ ...branchForm, code: e.target.value.toUpperCase() })}
                placeholder="ARK"
                className="w-full px-3 min-h-[38px] text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium mb-1">{t('logistics.nx.branchCityLabel')}</label>
              <input
                type="text"
                required
                value={branchForm.city}
                onChange={(e) => setBranchForm({ ...branchForm, city: e.target.value })}
                placeholder="Arusha"
                className="w-full px-3 min-h-[38px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium mb-1">{t('logistics.nx.branchCountryLabel')}</label>
              <input
                type="text"
                value={branchForm.country}
                onChange={(e) => setBranchForm({ ...branchForm, country: e.target.value })}
                className="w-full px-3 min-h-[38px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="inline-flex items-center gap-1.5 text-xs pb-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={branchForm.isPrimary}
                  onChange={(e) => setBranchForm({ ...branchForm, isPrimary: e.target.checked })}
                  className="rounded border-slate-300 text-teal-600"
                />
                <span>HQ</span>
              </label>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-3.5 min-h-[38px] rounded-lg bg-[#101B35] dark:bg-teal-600 text-white text-xs font-semibold disabled:opacity-50"
            >
              + {t('logistics.nx.addBranchBtn')}
            </button>
          </form>

          {branches.length === 0 ? (
            <p className="text-xs text-slate-500">{t('logistics.nx.noBranchesYet')}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {branches.map((br) => (
                <div
                  key={br.id}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs"
                >
                  <span className="font-mono font-bold text-teal-700 dark:text-teal-400">
                    {br.code}
                  </span>
                  <span className="font-medium">{br.name}</span>
                  <span className="text-slate-400">
                    · {br.city}, {br.country}
                  </span>
                  {br.isPrimary && (
                    <span className="px-1.5 py-0.5 rounded bg-teal-100 dark:bg-teal-900/50 text-teal-800 dark:text-teal-300 text-[10px] font-bold">
                      HQ
                    </span>
                  )}
                  {onDeleteBranch && (
                    <button
                      type="button"
                      onClick={() => void onDeleteBranch(br)}
                      className="text-slate-400 hover:text-rose-600"
                      title={t('common.delete')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Logistics Role Access Control Summary */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Users className="w-5 h-5 text-teal-600" />
          <div>
            <h3 className="text-base font-display font-bold">{t('logistics.nx.rbacTitle')}</h3>
            <p className="text-xs text-slate-500">{t('logistics.nx.rbacSubtitle')}</p>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
            <span className="font-semibold text-slate-900 dark:text-slate-100 block">
              {t('logistics.nx.roleAdminLabel')}
            </span>
            <p className="text-slate-500">{t('logistics.nx.roleAdminDesc')}</p>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
            <span className="font-semibold text-slate-900 dark:text-slate-100 block">
              {t('logistics.nx.roleDispatcherLabel')}
            </span>
            <p className="text-slate-500">{t('logistics.nx.roleDispatcherDesc')}</p>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
            <span className="font-semibold text-slate-900 dark:text-slate-100 block">
              {t('logistics.nx.roleDriverLabel')}
            </span>
            <p className="text-slate-500">{t('logistics.nx.roleDriverDesc')}</p>
          </div>
        </div>
      </div>

      {/* Global Carrier Integrations */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Globe className="w-5 h-5 text-teal-600" />
            <div>
              <h3 className="text-base font-display font-bold">{t('logistics.nx.carriersTitle')}</h3>
              <p className="text-xs text-slate-500">{t('logistics.nx.carriersSubtitle')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openCarrierModal()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('logistics.nx.addCarrierBtn')}</span>
          </button>
        </div>

        {carriers.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
            {t('logistics.nx.noCarriersYet')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-3 text-start">{t('logistics.nx.carrierCode')}</th>
                  <th className="py-2.5 px-3 text-start">{t('logistics.nx.carrierName')}</th>
                  <th className="py-2.5 px-3 text-start">{t('logistics.nx.carrierRegions')}</th>
                  <th className="py-2.5 px-3 text-start">{t('logistics.nx.carrierMode')}</th>
                  <th className="py-2.5 px-3 text-start">{t('common.status')}</th>
                  <th className="py-2.5 px-3 text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {carriers.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2.5 px-3 font-mono text-xs font-bold">{c.carrierCode}</td>
                    <td className="py-2.5 px-3 font-medium">
                      <div>{c.carrierName}</div>
                      {c.trackingUrlTemplate && (
                        <div className="text-[11px] text-slate-400 font-mono truncate max-w-[240px]">
                          {c.trackingUrlTemplate}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-600 dark:text-slate-300">
                      {c.supportedRegions}
                    </td>
                    <td className="py-2.5 px-3 text-xs">
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[11px]">
                        {c.mode === 'manual_verified' ? 'Manual Verified' : 'API Ready'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-xs capitalize">{c.status}</td>
                    <td className="py-2.5 px-3 text-end">
                      <div className="inline-flex items-center gap-1">
                        {(() => {
                          if (!c.trackingUrlTemplate) return null;
                          const candidate = c.trackingUrlTemplate.replace('{trackingCode}', '').trim();
                          let isSafeUrl = false;
                          try {
                            const parsed = new URL(candidate);
                            isSafeUrl = parsed.protocol === 'https:' || parsed.protocol === 'http:';
                          } catch {
                            isSafeUrl = false;
                          }
                          if (!isSafeUrl) return null;
                          return (
                            <a
                              href={candidate}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 rounded text-slate-500 hover:text-teal-700"
                              title="Open carrier site"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => openCarrierModal(c)}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium"
                        >
                          {t('common.edit')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteCarrier(c)}
                          className="p-1.5 rounded text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add/Edit Carrier Modal */}
      {carrierModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold">
                {editingCarrier ? t('common.edit') : t('logistics.nx.addCarrierBtn')}
              </h3>
              <button
                type="button"
                onClick={() => setCarrierModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveCarrierSubmit(e)} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('logistics.nx.carrierCode')}
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingCarrier)}
                    value={carrierCode}
                    onChange={(e) => setCarrierCode(e.target.value)}
                    placeholder="DHL_EA"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('logistics.nx.carrierMode')}
                  </label>
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value as CarrierMode)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="manual_verified">Manual Verified</option>
                    <option value="api_ready">API Webhook Ready</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  {t('logistics.nx.carrierName')}
                </label>
                <input
                  type="text"
                  required
                  value={carrierName}
                  onChange={(e) => setCarrierName(e.target.value)}
                  placeholder="DHL Express East Africa"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  {t('logistics.nx.carrierRegions')}
                </label>
                <input
                  type="text"
                  required
                  value={supportedRegions}
                  onChange={(e) => setSupportedRegions(e.target.value)}
                  placeholder="Tanzania, Kenya, Uganda, UAE"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  {t('logistics.nx.trackingUrlTemplate')}
                </label>
                <input
                  type="url"
                  value={trackingUrlTemplate}
                  onChange={(e) => setTrackingUrlTemplate(e.target.value)}
                  placeholder="https://carrier.example.com/track/{trackingCode}"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              {mode === 'api_ready' && (
                <div>
                  <label className="block text-xs font-medium mb-1">API Endpoint (Optional)</label>
                  <input
                    type="url"
                    value={apiEndpoint}
                    onChange={(e) => setApiEndpoint(e.target.value)}
                    placeholder="https://api.carrier.example.com/v1/tracking"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                    {t('logistics.nx.apiHonestyNotice')}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('common.status')}</label>
                  <select
                    value={carrierStatus}
                    onChange={(e) => setCarrierStatus(e.target.value as 'active' | 'inactive')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('common.notes')}</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCarrierModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold disabled:opacity-50"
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
