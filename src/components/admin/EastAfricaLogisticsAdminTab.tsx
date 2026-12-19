import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Building2,
  Globe,
  MapPin,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Truck,
} from 'lucide-react';
import {
  DELIVERY_SCOPE_TYPES,
  EAST_AFRICA_COUNTRIES,
  getLocalizedCountryName,
  type DeliveryScopeType,
} from '../../../shared/eastAfricaLocations';
import {
  deleteLocationOverrideAdmin,
  deleteLogisticsHubAdmin,
  deleteTransportCompanyAdmin,
  saveLocationOverrideAdmin,
  saveLogisticsHubAdmin,
  saveTransportCompanyAdmin,
  seedDefaultEacHubsAdmin,
  subscribeAdminShipmentsOverview,
  subscribeLocationOverrides,
  subscribeLogisticsHubs,
  subscribeTransportCompanies,
} from '../../services/eastAfricaLogisticsService';
import { useAuth } from '../../contexts/AuthContext';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import { StatusBadge } from '../ui/ModuleChrome';
import type {
  AuthorizedTransportCompanyRecord,
  CustomLocationRecord,
  LogisticsHubRecord,
  LogisticsHubType,
  Shipment,
} from '../../types/domain';

type SubTab = 'hubs' | 'locations' | 'companies' | 'monitor';

const HUB_TYPES: LogisticsHubType[] = [
  'local_depot',
  'regional_hub',
  'border_gateway',
  'port_hub',
  'airport_hub',
];

export function EastAfricaLogisticsAdminTab() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const actorUid = user?.uid || '';

  const [subTab, setSubTab] = useState<SubTab>('hubs');
  const [hubs, setHubs] = useState<LogisticsHubRecord[]>([]);
  const [overrides, setOverrides] = useState<CustomLocationRecord[]>([]);
  const [companies, setCompanies] = useState<AuthorizedTransportCompanyRecord[]>([]);
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Hub form
  const [hubForm, setHubForm] = useState({
    name: '',
    code: '',
    countryCode: 'TZ',
    region: '',
    district: '',
    city: '',
    hubType: 'regional_hub' as LogisticsHubType,
    corridors: 'TZ,KE',
    lat: '',
    lng: '',
    active: true,
  });

  // Location override form
  const [locForm, setLocForm] = useState({
    countryCode: 'TZ',
    countryName: '',
    region: '',
    district: '',
    city: '',
    ward: '',
    active: true,
  });

  // Transport company form
  const [coForm, setCoForm] = useState({
    name: '',
    code: '',
    countryCodes: 'TZ,KE',
    licenseNumber: '',
    contactEmail: '',
    contactPhone: '',
    status: 'active' as 'active' | 'suspended' | 'pending_review',
    notes: '',
  });

  const [monitorFilter, setMonitorFilter] = useState<'all' | 'exceptions' | DeliveryScopeType>('all');

  useEffect(() => {
    const u1 = subscribeLogisticsHubs({ includeInactive: true }, setHubs);
    const u2 = subscribeLocationOverrides({ includeInactive: true }, setOverrides);
    const u3 = subscribeTransportCompanies({ includeInactive: true }, setCompanies);
    const u4 = subscribeAdminShipmentsOverview(setShipments);
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, []);

  const flash = (msg: string) => {
    setNotice(msg);
    setError(null);
    window.setTimeout(() => setNotice(null), 3500);
  };

  const failureCount = useMemo(
    () =>
      shipments.filter((s) =>
        ['delivery_attempt_failed', 'delayed', 'returned', 'cancelled'].includes(s.status),
      ).length,
    [shipments],
  );

  const filteredShipments = useMemo(() => {
    if (monitorFilter === 'all') return shipments;
    if (monitorFilter === 'exceptions') {
      return shipments.filter((s) =>
        ['delivery_attempt_failed', 'delayed', 'returned', 'cancelled'].includes(s.status),
      );
    }
    return shipments.filter((s) => s.deliveryType === monitorFilter);
  }, [shipments, monitorFilter]);

  const handleSeedHubs = async () => {
    if (!actorUid) return;
    setBusy(true);
    setError(null);
    try {
      const count = await seedDefaultEacHubsAdmin(actorUid);
      flash(t('eacLogistics.admin.seededHubsNotice', { count }));
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveHub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorUid || !hubForm.name.trim() || !hubForm.code.trim() || !hubForm.region.trim() || !hubForm.city.trim()) {
      setError(t('common.required'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const countryName =
        EAST_AFRICA_COUNTRIES.find((c) => c.code === hubForm.countryCode)?.name || hubForm.countryCode;
      await saveLogisticsHubAdmin({
        name: hubForm.name,
        code: hubForm.code,
        countryCode: hubForm.countryCode,
        countryName,
        region: hubForm.region,
        district: hubForm.district || undefined,
        city: hubForm.city,
        hubType: hubForm.hubType,
        supportedCorridors: hubForm.corridors
          .split(',')
          .map((c) => c.trim().toUpperCase())
          .filter(Boolean),
        lat: hubForm.lat ? Number(hubForm.lat) : undefined,
        lng: hubForm.lng ? Number(hubForm.lng) : undefined,
        active: hubForm.active,
        actorUid,
      });
      setHubForm((f) => ({ ...f, name: '', code: '', region: '', district: '', city: '', lat: '', lng: '' }));
      flash(t('eacLogistics.admin.savedNotice'));
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorUid || !locForm.countryCode.trim() || !locForm.region.trim()) {
      setError(t('common.required'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveLocationOverrideAdmin({
        countryCode: locForm.countryCode,
        countryName: locForm.countryName || undefined,
        region: locForm.region,
        district: locForm.district || undefined,
        city: locForm.city || undefined,
        ward: locForm.ward || undefined,
        active: locForm.active,
        actorUid,
      });
      setLocForm((f) => ({ ...f, countryName: '', region: '', district: '', city: '', ward: '' }));
      flash(t('eacLogistics.admin.savedNotice'));
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorUid || !coForm.name.trim() || !coForm.code.trim()) {
      setError(t('common.required'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveTransportCompanyAdmin({
        name: coForm.name,
        code: coForm.code,
        countryCodes: coForm.countryCodes
          .split(',')
          .map((c) => c.trim().toUpperCase())
          .filter(Boolean),
        licenseNumber: coForm.licenseNumber || undefined,
        contactEmail: coForm.contactEmail || undefined,
        contactPhone: coForm.contactPhone || undefined,
        status: coForm.status,
        notes: coForm.notes || undefined,
        actorUid,
      });
      setCoForm((f) => ({
        ...f,
        name: '',
        code: '',
        licenseNumber: '',
        contactEmail: '',
        contactPhone: '',
        notes: '',
      }));
      flash(t('eacLogistics.admin.savedNotice'));
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-display font-bold flex items-center gap-2">
              <Globe className="w-5 h-5 text-[#079B87]" />
              <span>{t('eacLogistics.admin.title')}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('eacLogistics.admin.subtitle')}
            </p>
          </div>
          {notice && <StatusBadge tone="success">{notice}</StatusBadge>}
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="text-slate-500">{t('eacLogistics.admin.kpiCountries')}</div>
            <div className="text-lg font-display font-bold mt-0.5">{EAST_AFRICA_COUNTRIES.length}</div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="text-slate-500">{t('eacLogistics.admin.kpiHubs')}</div>
            <div className="text-lg font-display font-bold mt-0.5">{hubs.length}</div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="text-slate-500">{t('eacLogistics.admin.kpiCompanies')}</div>
            <div className="text-lg font-display font-bold mt-0.5">{companies.length}</div>
          </div>
          <div className="p-3 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900">
            <div className="text-rose-700 dark:text-rose-300">{t('eacLogistics.admin.kpiFailures')}</div>
            <div className="text-lg font-display font-bold text-rose-700 dark:text-rose-300 mt-0.5">{failureCount}</div>
          </div>
        </div>

        {/* Sub Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2 text-xs">
          {(
            [
              { id: 'hubs', label: t('eacLogistics.admin.tabHubs'), icon: MapPin },
              { id: 'locations', label: t('eacLogistics.admin.tabLocations'), icon: Globe },
              { id: 'companies', label: t('eacLogistics.admin.tabCompanies'), icon: Building2 },
              { id: 'monitor', label: t('eacLogistics.admin.tabMonitor'), icon: Truck },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = subTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors ${
                  active
                    ? 'bg-[#101B35] dark:bg-[#079B87] text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs">
            {error}
          </div>
        )}

        {/* TAB 1: Multi-Country Optional Hubs */}
        {subTab === 'hubs' && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-slate-500">{t('eacLogistics.optionalHubHint')}</p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSeedHubs()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-medium disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t('eacLogistics.admin.seedHubsBtn')}</span>
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveHub(e)} className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <input
                type="text"
                placeholder={t('eacLogistics.admin.hubNamePlaceholder')}
                value={hubForm.name}
                onChange={(e) => setHubForm((f) => ({ ...f, name: e.target.value }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="DAR-HUB"
                value={hubForm.code}
                onChange={(e) => setHubForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
              <select
                value={hubForm.countryCode}
                onChange={(e) => setHubForm((f) => ({ ...f, countryCode: e.target.value }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {EAST_AFRICA_COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {getLocalizedCountryName(c, i18n.language)} ({c.code})
                  </option>
                ))}
              </select>
              <select
                value={hubForm.hubType}
                onChange={(e) => setHubForm((f) => ({ ...f, hubType: e.target.value as LogisticsHubType }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {HUB_TYPES.map((ht) => (
                  <option key={ht} value={ht}>
                    {ht.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder={t('eacLogistics.admin.regionPlaceholder')}
                value={hubForm.region}
                onChange={(e) => setHubForm((f) => ({ ...f, region: e.target.value }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder={t('eacLogistics.admin.cityPlaceholder')}
                value={hubForm.city}
                onChange={(e) => setHubForm((f) => ({ ...f, city: e.target.value }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="TZ,KE,UG"
                value={hubForm.corridors}
                onChange={(e) => setHubForm((f) => ({ ...f, corridors: e.target.value }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#101B35] dark:bg-[#079B87] text-white font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('eacLogistics.admin.addHubBtn')}</span>
              </button>
            </form>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-start">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                  <tr>
                    <th className="py-2 px-3 text-start">Code</th>
                    <th className="py-2 px-3 text-start">Hub</th>
                    <th className="py-2 px-3 text-start">Country</th>
                    <th className="py-2 px-3 text-start">Type</th>
                    <th className="py-2 px-3 text-end">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {hubs.map((h) => (
                    <tr key={h.id}>
                      <td className="py-2 px-3 font-mono font-bold">{h.code}</td>
                      <td className="py-2 px-3">
                        <div className="font-medium">{h.name}</div>
                        <div className="text-[11px] text-slate-500">{h.city}, {h.region}</div>
                      </td>
                      <td className="py-2 px-3">{h.countryName} ({h.countryCode})</td>
                      <td className="py-2 px-3 capitalize">{h.hubType.replace(/_/g, ' ')}</td>
                      <td className="py-2 px-3 text-end">
                        <button
                          type="button"
                          onClick={() => void deleteLogisticsHubAdmin(h.id)}
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title={t('common.delete')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {hubs.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        {t('eacLogistics.admin.emptyHubs')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 2: Countries & Custom Location Overrides */}
        {subTab === 'locations' && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {EAST_AFRICA_COUNTRIES.map((c) => (
                <div key={c.code} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="font-semibold flex items-center justify-between">
                    <span className="truncate">{getLocalizedCountryName(c, i18n.language)}</span>
                    <span className="font-mono text-[10px] text-[#079B87]">{c.code}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {c.regions.length} {c.code === 'KE' ? 'counties' : c.code === 'SS' ? 'states/areas' : 'regions'}
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={(e) => void handleSaveLocation(e)} className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <input
                type="text"
                maxLength={2}
                placeholder="TZ"
                value={locForm.countryCode}
                onChange={(e) => setLocForm((f) => ({ ...f, countryCode: e.target.value.toUpperCase() }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
              <input
                type="text"
                placeholder={t('eacLogistics.admin.regionPlaceholder')}
                value={locForm.region}
                onChange={(e) => setLocForm((f) => ({ ...f, region: e.target.value }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="District"
                value={locForm.district}
                onChange={(e) => setLocForm((f) => ({ ...f, district: e.target.value }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder={t('eacLogistics.admin.cityPlaceholder')}
                value={locForm.city}
                onChange={(e) => setLocForm((f) => ({ ...f, city: e.target.value }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="Ward / Area"
                value={locForm.ward}
                onChange={(e) => setLocForm((f) => ({ ...f, ward: e.target.value }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#101B35] dark:bg-[#079B87] text-white font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('eacLogistics.admin.addLocationBtn')}</span>
              </button>
            </form>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-start">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                  <tr>
                    <th className="py-2 px-3 text-start">Country</th>
                    <th className="py-2 px-3 text-start">Region</th>
                    <th className="py-2 px-3 text-start">District</th>
                    <th className="py-2 px-3 text-start">City / Ward</th>
                    <th className="py-2 px-3 text-end">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {overrides.map((ov) => (
                    <tr key={ov.id}>
                      <td className="py-2 px-3 font-mono font-bold">{ov.countryCode}</td>
                      <td className="py-2 px-3">{ov.region}</td>
                      <td className="py-2 px-3">{ov.district || '—'}</td>
                      <td className="py-2 px-3">{[ov.city, ov.ward].filter(Boolean).join(' · ') || '—'}</td>
                      <td className="py-2 px-3 text-end">
                        <button
                          type="button"
                          onClick={() => void deleteLocationOverrideAdmin(ov.id)}
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {overrides.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-5 text-center text-slate-500">
                        {t('eacLogistics.admin.emptyOverrides')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: Authorized Transport Companies */}
        {subTab === 'companies' && (
          <div className="space-y-4 text-xs">
            <form onSubmit={(e) => void handleSaveCompany(e)} className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <input
                type="text"
                placeholder={t('eacLogistics.admin.companyNamePlaceholder')}
                value={coForm.name}
                onChange={(e) => setCoForm((f) => ({ ...f, name: e.target.value }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="CODE"
                value={coForm.code}
                onChange={(e) => setCoForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
              <input
                type="text"
                placeholder="TZ,KE,UG"
                value={coForm.countryCodes}
                onChange={(e) => setCoForm((f) => ({ ...f, countryCodes: e.target.value }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
              />
              <input
                type="text"
                placeholder="License #"
                value={coForm.licenseNumber}
                onChange={(e) => setCoForm((f) => ({ ...f, licenseNumber: e.target.value }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <select
                value={coForm.status}
                onChange={(e) => setCoForm((f) => ({ ...f, status: e.target.value as 'active' | 'suspended' | 'pending_review' }))}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="active">Active</option>
                <option value="pending_review">Pending Review</option>
                <option value="suspended">Suspended</option>
              </select>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#101B35] dark:bg-[#079B87] text-white font-semibold disabled:opacity-50"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{t('eacLogistics.admin.addCompanyBtn')}</span>
              </button>
            </form>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-start">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                  <tr>
                    <th className="py-2 px-3 text-start">Code</th>
                    <th className="py-2 px-3 text-start">Company</th>
                    <th className="py-2 px-3 text-start">Countries</th>
                    <th className="py-2 px-3 text-start">Status</th>
                    <th className="py-2 px-3 text-end">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {companies.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2 px-3 font-mono font-bold">{c.code}</td>
                      <td className="py-2 px-3">
                        <div className="font-medium">{c.name}</div>
                        {c.licenseNumber && <div className="text-[11px] text-slate-500">Lic: {c.licenseNumber}</div>}
                      </td>
                      <td className="py-2 px-3 font-mono">{c.countryCodes.join(', ')}</td>
                      <td className="py-2 px-3">
                        <StatusBadge tone={c.status === 'active' ? 'success' : c.status === 'suspended' ? 'danger' : 'warning'}>
                          {c.status.replace(/_/g, ' ')}
                        </StatusBadge>
                      </td>
                      <td className="py-2 px-3 text-end">
                        <button
                          type="button"
                          onClick={() => void deleteTransportCompanyAdmin(c.id)}
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {companies.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-5 text-center text-slate-500">
                        {t('eacLogistics.admin.emptyCompanies')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: Shipment Activity & Delivery Failure Monitor */}
        {subTab === 'monitor' && (
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setMonitorFilter('all')}
                className={`px-2.5 py-1 rounded-lg border ${monitorFilter === 'all' ? 'bg-slate-900 text-white border-slate-900' : 'border-slate-300 dark:border-slate-700'}`}
              >
                All ({shipments.length})
              </button>
              <button
                type="button"
                onClick={() => setMonitorFilter('exceptions')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border ${monitorFilter === 'exceptions' ? 'bg-rose-600 text-white border-rose-600' : 'border-rose-300 text-rose-700'}`}
              >
                <AlertTriangle className="w-3 h-3" />
                <span>Exceptions ({failureCount})</span>
              </button>
              {DELIVERY_SCOPE_TYPES.map((dt) => (
                <button
                  key={dt}
                  type="button"
                  onClick={() => setMonitorFilter(dt)}
                  className={`px-2.5 py-1 rounded-lg border ${monitorFilter === dt ? 'bg-[#079B87] text-white border-[#079B87]' : 'border-slate-200 dark:border-slate-700'}`}
                >
                  {t(`eacLogistics.deliveryTypes.${dt}`)}
                </button>
              ))}
            </div>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-start">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                  <tr>
                    <th className="py-2 px-3 text-start">Tracking</th>
                    <th className="py-2 px-3 text-start">Route</th>
                    <th className="py-2 px-3 text-start">Type</th>
                    <th className="py-2 px-3 text-start">Status</th>
                    <th className="py-2 px-3 text-start">GPS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredShipments.slice(0, 50).map((s) => (
                    <tr key={s.id}>
                      <td className="py-2 px-3 font-mono font-bold">{s.trackingCode}</td>
                      <td className="py-2 px-3">{s.origin} → {s.destination}</td>
                      <td className="py-2 px-3">
                        {s.deliveryType ? t(`eacLogistics.deliveryTypes.${s.deliveryType}`) : '—'}
                      </td>
                      <td className="py-2 px-3">
                        <StatusBadge
                          tone={
                            s.status === 'delivered'
                              ? 'success'
                              : ['delivery_attempt_failed', 'delayed', 'returned', 'cancelled'].includes(s.status)
                                ? 'danger'
                                : 'info'
                          }
                        >
                          {s.status.replace(/_/g, ' ')}
                        </StatusBadge>
                      </td>
                      <td className="py-2 px-3 text-[11px] text-slate-500">
                        {s.lastGpsUpdateAt ? new Date(s.lastGpsUpdateAt).toLocaleString() : 'No ping'}
                      </td>
                    </tr>
                  ))}
                  {filteredShipments.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-5 text-center text-slate-500">
                        {t('eacLogistics.admin.emptyShipments')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
