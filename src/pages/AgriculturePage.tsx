import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { MAX_FINANCIAL_AMOUNT } from '../../shared/inventoryHelpers';
import { Brain, MapPin, Plus, Sprout, Trash2, TrendingUp, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { LivestockPanel } from '../components/agriculture/LivestockPanel';
import {
  createCrop,
  createFarm,
  createHarvest,
  deleteCrop,
  deleteFarm,
  deleteHarvest,
  updateCropStatus,
} from '../services/firestoreService';
import { roundCurrency } from '../lib/format';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import { getModuleTheme } from '../lib/moduleTheme';
import { ModuleHeader, ModuleStatCard, StatusBadge } from '../components/ui/ModuleChrome';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import type { Crop, Farm, Harvest } from '../types/domain';

const farmSchema = z.object({
  name: z.string().trim().min(1).max(120),
  location: z.string().trim().min(1).max(120),
  size: z.number().positive().max(10000000),
  sizeUnit: z.enum(['acres', 'hectares']),
  managerName: z.string().max(100).optional(),
});

const cropSchema = z.object({
  farmId: z.string().min(1),
  cropName: z.string().trim().min(1).max(100),
  variety: z.string().max(80).optional(),
  areaPlanted: z.number().positive().max(10000000),
  plantedDate: z.string().min(8).max(32),
  expectedHarvestDate: z.string().min(8).max(32),
});

const harvestSchema = z.object({
  farmName: z.string().trim().min(1).max(120),
  cropName: z.string().trim().min(1).max(100),
  quantity: z.number().positive().max(MAX_FINANCIAL_AMOUNT),
  unit: z.string().trim().min(1).max(32),
  qualityGrade: z.enum(['Grade A', 'Grade B', 'Grade C']),
  estimatedValue: z.number().min(0).max(MAX_FINANCIAL_AMOUNT),
  harvestDate: z.string().min(8).max(32),
});

export function AgriculturePage() {
  const { t } = useTranslation();
  const {
    user,
    activeBusiness,
    farms,
    crops,
    harvests,
    products,
    marketplaceListings,
    workspaceDataLoading,
    fmtMoney,
    fmtNum,
    fmtDate,
    todayBizDate,
  } = useAuth();

  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const [tab, setTab] = useState<'farms' | 'crops' | 'harvests' | 'livestock' | 'stock'>(
    initialTab === 'crops' ||
      initialTab === 'harvests' ||
      initialTab === 'livestock' ||
      initialTab === 'stock'
      ? initialTab
      : 'farms',
  );

  useEffect(() => {
    const qp = searchParams.get('tab');
    if (qp === 'farms' || qp === 'crops' || qp === 'harvests' || qp === 'livestock' || qp === 'stock') {
      setTab(qp);
    }
  }, [searchParams]);

  const selectTab = (next: 'farms' | 'crops' | 'harvests' | 'livestock' | 'stock') => {
    setTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };
  const [modalOpen, setModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'farm'; item: Farm }
    | { kind: 'crop'; item: Crop }
    | { kind: 'harvest'; item: Harvest }
    | null
  >(null);
  const agroTheme = getModuleTheme('agriculture');

  const farmForm = useForm<z.infer<typeof farmSchema>>({
    resolver: zodResolver(farmSchema),
    defaultValues: { name: '', location: '', size: 10, sizeUnit: 'hectares', managerName: '' },
  });

  const cropForm = useForm<z.infer<typeof cropSchema>>({
    resolver: zodResolver(cropSchema),
    defaultValues: {
      farmId: '',
      cropName: '',
      variety: '',
      areaPlanted: 5,
      plantedDate: todayBizDate,
      expectedHarvestDate: todayBizDate,
    },
  });

  const harvestForm = useForm<z.infer<typeof harvestSchema>>({
    resolver: zodResolver(harvestSchema),
    defaultValues: {
      farmName: '',
      cropName: '',
      quantity: 100,
      unit: 'kg',
      qualityGrade: 'Grade A',
      estimatedValue: 0,
      harvestDate: todayBizDate,
    },
  });

  const agroProducts = useMemo(() => {
    return products.filter(
      (p) =>
        p.status !== 'archived' &&
        /agri|farm|seed|fert|crop|grain|produce|feed|dairy|livestock/i.test(p.category + ' ' + p.name),
    );
  }, [products]);

  const agroListings = useMemo(
    () => marketplaceListings.filter((l) => l.listingType === 'agricultural'),
    [marketplaceListings],
  );

  const totalHarvestValue = useMemo(
    () => roundCurrency(harvests.reduce((a, h) => a + h.estimatedValue, 0)),
    [harvests],
  );

  const openModal = () => {
    setFormError(null);
    if (tab === 'farms') {
      farmForm.reset({ name: '', location: '', size: 10, sizeUnit: 'hectares', managerName: '' });
    } else if (tab === 'crops') {
      cropForm.reset({
        farmId: farms[0]?.id || '',
        cropName: '',
        variety: '',
        areaPlanted: 5,
        plantedDate: todayBizDate,
        expectedHarvestDate: todayBizDate,
      });
    } else if (tab === 'harvests') {
      harvestForm.reset({
        farmName: farms[0]?.name || '',
        cropName: crops[0]?.cropName || '',
        quantity: 100,
        unit: 'kg',
        qualityGrade: 'Grade A',
        estimatedValue: 0,
        harvestDate: todayBizDate,
      });
    }
    setModalOpen(true);
  };

  const onCreateFarm = async (vals: z.infer<typeof farmSchema>) => {
    if (!user || !activeBusiness) return;
    setFormError(null);
    setBusy(true);
    try {
      await createFarm({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        name: vals.name,
        location: vals.location,
        size: vals.size,
        sizeUnit: vals.sizeUnit,
        managerName: vals.managerName,
      });
      setModalOpen(false);
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const onCreateCrop = async (vals: z.infer<typeof cropSchema>) => {
    if (!user || !activeBusiness) return;
    const farm = farms.find((f) => f.id === vals.farmId);
    if (!farm) {
      setFormError(t('common.errorOccurred'));
      return;
    }
    setFormError(null);
    setBusy(true);
    try {
      await createCrop({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        farm,
        cropName: vals.cropName,
        variety: vals.variety,
        areaPlanted: vals.areaPlanted,
        plantedDate: vals.plantedDate,
        expectedHarvestDate: vals.expectedHarvestDate,
      });
      setModalOpen(false);
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const onCreateHarvest = async (vals: z.infer<typeof harvestSchema>) => {
    if (!user || !activeBusiness) return;
    setFormError(null);
    setBusy(true);
    try {
      await createHarvest({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        farmName: vals.farmName,
        cropName: vals.cropName,
        quantity: vals.quantity,
        unit: vals.unit,
        qualityGrade: vals.qualityGrade,
        estimatedValue: vals.estimatedValue,
        currency: activeBusiness.currency,
        harvestDate: vals.harvestDate,
      });
      setModalOpen(false);
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCropStatusChange = async (crop: Crop, status: Crop['status']) => {
    setPageError(null);
    setBusy(true);
    try {
      await updateCropStatus(crop, status);
    } catch (err) {
      setPageError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!user || !deleteTarget) return;
    setPageError(null);
    setBusy(true);
    try {
      if (deleteTarget.kind === 'farm') await deleteFarm(deleteTarget.item, user.uid);
      if (deleteTarget.kind === 'crop') await deleteCrop(deleteTarget.item, user.uid);
      if (deleteTarget.kind === 'harvest') await deleteHarvest(deleteTarget.item, user.uid);
      setDeleteTarget(null);
    } catch (err) {
      setPageError(getFriendlyErrorMessage(err));
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        module="agriculture"
        icon={Sprout}
        title={t('agriculture.title')}
        subtitle={t('agriculture.subtitle')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/ai"
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 text-xs font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-950/70 transition-colors"
            >
              <Brain className="w-4 h-4" />
              {t('agriUpgrade.askAiBtn', { defaultValue: 'Ask Agri & Livestock AI' })}
            </Link>
            {tab !== 'stock' && tab !== 'livestock' && (
              <button
                type="button"
                disabled={tab === 'crops' && farms.length === 0}
                onClick={openModal}
                className={`inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl disabled:opacity-50 text-xs font-semibold transition-colors ${agroTheme.primaryBtn}`}
              >
                <Plus className="w-4 h-4" />
                {tab === 'farms'
                  ? t('agriculture.addFarm')
                  : tab === 'crops'
                    ? t('agriculture.addCrop')
                    : t('agriculture.addHarvest')}
              </button>
            )}
          </div>
        }
      />

      {pageError && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{pageError}</span>
          <button type="button" onClick={() => setPageError(null)} className="p-1 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <ModuleStatCard
          module="agriculture"
          label={t('agriculture.farmsTab')}
          value={fmtNum(farms.length)}
          icon={MapPin}
          onClick={() => selectTab('farms')}
        />
        <ModuleStatCard
          module="agriculture"
          label={t('agriculture.cropsTab')}
          value={fmtNum(crops.length)}
          icon={Sprout}
          onClick={() => selectTab('crops')}
        />
        <ModuleStatCard
          module="sales"
          label={t('agriculture.estimatedValue')}
          value={fmtMoney(totalHarvestValue)}
          isMoney
          icon={TrendingUp}
          onClick={() => selectTab('harvests')}
        />
      </div>

      {/* Tabs */}
      <div className="inline-flex flex-wrap rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 gap-1">
        {(
          [
            { key: 'farms', label: t('agriculture.farmsTab') },
            { key: 'crops', label: t('agriculture.cropsTab') },
            { key: 'harvests', label: t('agriculture.harvestsTab') },
            { key: 'livestock', label: t('livestock.tabLabel', { defaultValue: 'Livestock' }) },
            { key: 'stock', label: t('agriculture.agroStockTab') },
          ] as const
        ).map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => selectTab(item.key)}
            className={`px-3.5 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors ${
              tab === item.key
                ? agroTheme.activeTab
                : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {workspaceDataLoading ? (
        <TableSkeleton />
      ) : tab === 'farms' ? (
        farms.length === 0 ? (
          <AgroEmpty text={t('common.noData')} />
        ) : (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4 text-start">{t('agriculture.farmName')}</th>
                  <th className="py-3 px-4 text-start">{t('agriculture.location')}</th>
                  <th className="py-3 px-4 text-end">{t('agriculture.size')}</th>
                  <th className="py-3 px-4 text-start">{t('agriculture.manager')}</th>
                  <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {farms.map((f) => (
                  <tr key={f.id}>
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">{f.name}</td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{f.location}</td>
                    <td className="py-3 px-4 text-end tabular-nums">
                      {fmtNum(f.size)} {f.sizeUnit}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{f.managerName || '-'}</td>
                    <td className="py-3 px-4 text-end">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ kind: 'farm', item: f })}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : tab === 'crops' ? (
        crops.length === 0 ? (
          <AgroEmpty text={t('common.noData')} />
        ) : (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4 text-start">{t('agriculture.cropName')}</th>
                  <th className="py-3 px-4 text-start">{t('agriculture.farmName')}</th>
                  <th className="py-3 px-4 text-end">{t('agriculture.areaPlanted')}</th>
                  <th className="py-3 px-4 text-start">{t('agriculture.plantedDate')}</th>
                  <th className="py-3 px-4 text-start">{t('agriculture.expectedHarvest')}</th>
                  <th className="py-3 px-4 text-start">{t('common.status')}</th>
                  <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {crops.map((c) => (
                  <tr key={c.id}>
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">
                      {c.cropName} {c.variety ? `(${c.variety})` : ''}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{c.farmName}</td>
                    <td className="py-3 px-4 text-end tabular-nums">{fmtNum(c.areaPlanted)}</td>
                    <td className="py-3 px-4 whitespace-nowrap">{fmtDate(c.plantedDate)}</td>
                    <td className="py-3 px-4 whitespace-nowrap">{fmtDate(c.expectedHarvestDate)}</td>
                    <td className="py-3 px-4">
                      <select
                        value={c.status}
                        disabled={busy}
                        onChange={(e) =>
                          void handleCropStatusChange(c, e.target.value as Crop['status'])
                        }
                        className={`text-xs font-semibold rounded-lg border px-2.5 py-1 disabled:opacity-50 ${
                          c.status === 'harvested'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                            : c.status === 'ready'
                              ? 'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                              : 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800'
                        }`}
                      >
                        <option value="growing">{t('agriculture.growing')}</option>
                        <option value="ready">{t('agriculture.ready')}</option>
                        <option value="harvested">{t('agriculture.harvested')}</option>
                      </select>
                    </td>
                    <td className="py-3 px-4 text-end">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ kind: 'crop', item: c })}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : tab === 'harvests' ? (
        harvests.length === 0 ? (
          <AgroEmpty text={t('common.noData')} />
        ) : (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4 text-start">{t('common.date')}</th>
                  <th className="py-3 px-4 text-start">{t('agriculture.cropName')}</th>
                  <th className="py-3 px-4 text-start">{t('agriculture.farmName')}</th>
                  <th className="py-3 px-4 text-end">{t('sales.qty')}</th>
                  <th className="py-3 px-4 text-start">{t('agriculture.qualityGrade')}</th>
                  <th className="py-3 px-4 text-end">{t('agriculture.estimatedValue')}</th>
                  <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {harvests.map((h) => (
                  <tr key={h.id}>
                    <td className="py-3 px-4 whitespace-nowrap">{fmtDate(h.harvestDate)}</td>
                    <td className="py-3 px-4 font-semibold">{h.cropName}</td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{h.farmName}</td>
                    <td className="py-3 px-4 text-end tabular-nums">
                      {fmtNum(h.quantity)} {h.unit}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge
                        tone={
                          h.qualityGrade === 'Grade A'
                            ? 'success'
                            : h.qualityGrade === 'Grade B'
                              ? 'info'
                              : 'warning'
                        }
                      >
                        {h.qualityGrade}
                      </StatusBadge>
                    </td>
                    <td className="py-3 px-4 text-end tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {fmtMoney(h.estimatedValue, h.currency)}
                    </td>
                    <td className="py-3 px-4 text-end">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ kind: 'harvest', item: h })}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : tab === 'livestock' ? (
        <LivestockPanel />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 nx-card-hover ${agroTheme.cardHoverBorder}`}>
            <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-slate-100 mb-3">
              {t('agriculture.agroStockTab')} ({fmtNum(agroProducts.length)})
            </h2>
            {agroProducts.length === 0 ? (
              <p className="text-xs text-slate-500">{t('common.noData')}</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {agroProducts.map((p) => (
                  <div key={p.id} className="py-2.5 flex justify-between text-sm">
                    <span>
                      {p.name} <span className="text-xs text-slate-400">({p.category})</span>
                    </span>
                    <span className="tabular-nums font-medium">
                      {fmtNum(p.quantity)} {p.unit}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 nx-card-hover ${agroTheme.cardHoverBorder}`}>
            <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-slate-100 mb-3">
              {t('marketplace.listingsTab')} ({fmtNum(agroListings.length)})
            </h2>
            {agroListings.length === 0 ? (
              <p className="text-xs text-slate-500">{t('common.noData')}</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {agroListings.map((l) => (
                  <div key={l.id} className="py-2.5 flex justify-between text-sm">
                    <span>
                      {l.title} <span className="text-xs text-slate-400">({l.originCountry})</span>
                    </span>
                    <span className="tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {fmtMoney(l.unitPrice, l.currency)} / {l.unit}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
            <div className={`h-1 w-full ${agroTheme.topBarClass}`} />
            <div className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-display font-bold text-[#101B35] dark:text-white">
                {tab === 'farms'
                  ? t('agriculture.addFarm')
                  : tab === 'crops'
                    ? t('agriculture.addCrop')
                    : t('agriculture.addHarvest')}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {formError}
              </div>
            )}

            {tab === 'farms' && (
              <form onSubmit={farmForm.handleSubmit(onCreateFarm)} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('agriculture.farmName')}</label>
                  <input
                    type="text"
                    {...farmForm.register('name')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {farmForm.formState.errors.name && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('agriculture.location')}</label>
                  <input
                    type="text"
                    {...farmForm.register('location')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {farmForm.formState.errors.location && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('agriculture.size')}</label>
                    <input
                      type="number"
                      step="0.1"
                      {...farmForm.register('size', { valueAsNumber: true })}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {farmForm.formState.errors.size && (
                      <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('inventory.unit')}</label>
                    <select
                      {...farmForm.register('sizeUnit')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="hectares">Hectares</option>
                      <option value="acres">Acres</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('agriculture.manager')}</label>
                  <input
                    type="text"
                    {...farmForm.register('managerName')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-50 ${agroTheme.primaryBtn}`}
                  >
                    {busy ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            )}

            {tab === 'crops' && (
              <form onSubmit={cropForm.handleSubmit(onCreateCrop)} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('agriculture.farmName')}</label>
                  <select
                    {...cropForm.register('farmId')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {farms.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                  {cropForm.formState.errors.farmId && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('agriculture.cropName')}</label>
                    <input
                      type="text"
                      {...cropForm.register('cropName')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {cropForm.formState.errors.cropName && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('agriculture.variety')}</label>
                    <input
                      type="text"
                      {...cropForm.register('variety')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('agriculture.areaPlanted')}</label>
                    <input
                      type="number"
                      step="0.1"
                      {...cropForm.register('areaPlanted', { valueAsNumber: true })}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {cropForm.formState.errors.areaPlanted && (
                      <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('agriculture.plantedDate')}</label>
                    <input
                      type="date"
                      {...cropForm.register('plantedDate')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {cropForm.formState.errors.plantedDate && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('agriculture.expectedHarvest')}</label>
                    <input
                      type="date"
                      {...cropForm.register('expectedHarvestDate')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {cropForm.formState.errors.expectedHarvestDate && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-50 ${agroTheme.primaryBtn}`}
                  >
                    {busy ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            )}

            {tab === 'harvests' && (
              <form onSubmit={harvestForm.handleSubmit(onCreateHarvest)} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('agriculture.farmName')}</label>
                    <input
                      type="text"
                      list="agro-farms-list"
                      {...harvestForm.register('farmName')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <datalist id="agro-farms-list">
                      {farms.map((f) => (
                        <option key={f.id} value={f.name} />
                      ))}
                    </datalist>
                    {harvestForm.formState.errors.farmName && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('agriculture.cropName')}</label>
                    <input
                      type="text"
                      list="agro-crops-list"
                      {...harvestForm.register('cropName')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <datalist id="agro-crops-list">
                      {Array.from(new Set(crops.map((c) => c.cropName))).map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                    {harvestForm.formState.errors.cropName && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('sales.qty')}</label>
                    <input
                      type="number"
                      step="0.01"
                      {...harvestForm.register('quantity', { valueAsNumber: true })}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {harvestForm.formState.errors.quantity && (
                      <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('inventory.unit')}</label>
                    <input
                      type="text"
                      {...harvestForm.register('unit')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {harvestForm.formState.errors.unit && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('agriculture.qualityGrade')}</label>
                    <select
                      {...harvestForm.register('qualityGrade')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="Grade A">Grade A</option>
                      <option value="Grade B">Grade B</option>
                      <option value="Grade C">Grade C</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('agriculture.estimatedValue')}</label>
                    <input
                      type="number"
                      step="0.01"
                      {...harvestForm.register('estimatedValue', { valueAsNumber: true })}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {harvestForm.formState.errors.estimatedValue && (
                      <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('common.date')}</label>
                    <input
                      type="date"
                      {...harvestForm.register('harvestDate')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {harvestForm.formState.errors.harvestDate && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-50 ${agroTheme.primaryBtn}`}
                  >
                    {busy ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('common.delete')}
        description={
          deleteTarget
            ? deleteTarget.kind === 'farm'
              ? deleteTarget.item.name
              : deleteTarget.item.cropName
            : ''
        }
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={busy}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

function AgroEmpty({ text }: { text: string }) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
      <Sprout className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
      <p className="text-sm text-slate-500 dark:text-slate-400">{text}</p>
    </div>
  );
}
