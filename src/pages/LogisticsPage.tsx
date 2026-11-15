import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, Trash2, Truck, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  createDriver,
  createShipment,
  createVehicle,
  deleteDriver,
  deleteShipment,
  deleteVehicle,
  updateDriverStatus,
  updateShipmentStatus,
  updateVehicleStatus,
} from '../services/firestoreService';
import { roundCurrency } from '../lib/format';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import type { Driver, Shipment, Vehicle } from '../types/domain';

const shipmentSchema = z.object({
  cargoDescription: z.string().trim().min(1).max(140),
  weightKg: z.number().positive().max(10000000),
  origin: z.string().trim().min(1).max(120),
  destination: z.string().trim().min(1).max(120),
  vehicleReg: z.string().max(40).optional(),
  driverName: z.string().max(120).optional(),
  deliveryFee: z.number().min(0).max(1000000000),
  scheduledDate: z.string().min(8).max(32),
});

const vehicleSchema = z.object({
  registration: z.string().trim().min(1).max(40),
  vehicleType: z.string().trim().min(1).max(60),
  capacityKg: z.number().positive().max(10000000),
});

const driverSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(3).max(40),
  licenseNo: z.string().trim().min(2).max(60),
});

export function LogisticsPage() {
  const { t } = useTranslation();
  const {
    user,
    activeBusiness,
    shipments,
    vehicles,
    drivers,
    workspaceDataLoading,
    fmtMoney,
    fmtNum,
    fmtDate,
    todayBizDate,
  } = useAuth();

  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const [tab, setTab] = useState<'shipments' | 'deliveries' | 'vehicles' | 'drivers'>(
    initialTab === 'vehicles' || initialTab === 'drivers' || initialTab === 'deliveries'
      ? initialTab
      : 'shipments',
  );

  useEffect(() => {
    const qp = searchParams.get('tab');
    if (qp === 'shipments' || qp === 'deliveries' || qp === 'vehicles' || qp === 'drivers') {
      setTab(qp);
    }
  }, [searchParams]);

  const selectTab = (next: 'shipments' | 'deliveries' | 'vehicles' | 'drivers') => {
    setTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };
  const [modalOpen, setModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'shipment'; item: Shipment }
    | { kind: 'vehicle'; item: Vehicle }
    | { kind: 'driver'; item: Driver }
    | null
  >(null);

  const shpForm = useForm<z.infer<typeof shipmentSchema>>({
    resolver: zodResolver(shipmentSchema),
    defaultValues: {
      cargoDescription: '',
      weightKg: 500,
      origin: '',
      destination: '',
      vehicleReg: '',
      driverName: '',
      deliveryFee: 0,
      scheduledDate: todayBizDate,
    },
  });

  const vehForm = useForm<z.infer<typeof vehicleSchema>>({
    resolver: zodResolver(vehicleSchema),
    defaultValues: { registration: '', vehicleType: 'Box Truck', capacityKg: 5000 },
  });

  const drvForm = useForm<z.infer<typeof driverSchema>>({
    resolver: zodResolver(driverSchema),
    defaultValues: { fullName: '', phone: '', licenseNo: '' },
  });

  const stats = useMemo(() => {
    const active = shipments.filter((s) => s.status === 'pending' || s.status === 'in_transit').length;
    const totalFees = roundCurrency(shipments.reduce((a, s) => a + s.deliveryFee, 0));
    return { active, totalFees };
  }, [shipments]);

  const visibleShipments = useMemo(() => {
    if (tab === 'deliveries') {
      return shipments.filter((s) => s.status !== 'cancelled');
    }
    return shipments;
  }, [shipments, tab]);

  const openModal = () => {
    setFormError(null);
    if (tab === 'shipments' || tab === 'deliveries') {
      shpForm.reset({
        cargoDescription: '',
        weightKg: 500,
        origin: '',
        destination: '',
        vehicleReg: vehicles[0]?.registration || '',
        driverName: drivers[0]?.fullName || '',
        deliveryFee: 0,
        scheduledDate: todayBizDate,
      });
    } else if (tab === 'vehicles') {
      vehForm.reset({ registration: '', vehicleType: 'Box Truck', capacityKg: 5000 });
    } else {
      drvForm.reset({ fullName: '', phone: '', licenseNo: '' });
    }
    setModalOpen(true);
  };

  const onCreateShipment = async (vals: z.infer<typeof shipmentSchema>) => {
    if (!user || !activeBusiness) return;
    setFormError(null);
    setBusy(true);
    try {
      await createShipment({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        cargoDescription: vals.cargoDescription,
        weightKg: vals.weightKg,
        origin: vals.origin,
        destination: vals.destination,
        vehicleReg: vals.vehicleReg,
        driverName: vals.driverName,
        deliveryFee: vals.deliveryFee,
        currency: activeBusiness.currency,
        scheduledDate: vals.scheduledDate,
      });
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const onCreateVehicle = async (vals: z.infer<typeof vehicleSchema>) => {
    if (!user || !activeBusiness) return;
    setFormError(null);
    setBusy(true);
    try {
      await createVehicle({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        registration: vals.registration,
        vehicleType: vals.vehicleType,
        capacityKg: vals.capacityKg,
      });
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const onCreateDriver = async (vals: z.infer<typeof driverSchema>) => {
    if (!user || !activeBusiness) return;
    setFormError(null);
    setBusy(true);
    try {
      await createDriver({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        fullName: vals.fullName,
        phone: vals.phone,
        licenseNo: vals.licenseNo,
      });
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleShipmentStatusChange = async (s: Shipment, status: Shipment['status']) => {
    if (!user) return;
    setPageError(null);
    setBusy(true);
    try {
      await updateShipmentStatus(s, status, user.uid);
    } catch (err) {
      setPageError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleVehicleStatusChange = async (v: Vehicle, status: Vehicle['status']) => {
    setPageError(null);
    setBusy(true);
    try {
      await updateVehicleStatus(v, status);
    } catch (err) {
      setPageError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleDriverStatusChange = async (d: Driver, status: Driver['status']) => {
    setPageError(null);
    setBusy(true);
    try {
      await updateDriverStatus(d, status);
    } catch (err) {
      setPageError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!user || !deleteTarget) return;
    setPageError(null);
    setBusy(true);
    try {
      if (deleteTarget.kind === 'shipment') await deleteShipment(deleteTarget.item, user.uid);
      if (deleteTarget.kind === 'vehicle') await deleteVehicle(deleteTarget.item, user.uid);
      if (deleteTarget.kind === 'driver') await deleteDriver(deleteTarget.item, user.uid);
      setDeleteTarget(null);
    } catch (err) {
      setPageError(err instanceof Error ? err.message : t('common.errorOccurred'));
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            {t('logistics.title')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {t('logistics.subtitle')}
          </p>
        </div>
        <button
          type="button"
          onClick={openModal}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold"
        >
          <Plus className="w-4 h-4" />
          {tab === 'shipments' || tab === 'deliveries'
            ? t('logistics.addShipment')
            : tab === 'vehicles'
              ? t('logistics.addVehicle')
              : t('logistics.addDriver')}
        </button>
      </div>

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
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('logistics.in_transit')}</p>
          <p className="text-xl font-display font-bold tabular-nums mt-1">{fmtNum(stats.active)}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('logistics.vehiclesTab')}</p>
          <p className="text-xl font-display font-bold tabular-nums mt-1">{fmtNum(vehicles.length)}</p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('logistics.deliveryFee')}</p>
          <p className="text-xl font-display font-bold tabular-nums text-teal-700 dark:text-teal-400 mt-1">
            {fmtMoney(stats.totalFees)}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="inline-flex flex-wrap rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 gap-1">
        {(
          [
            { key: 'shipments', label: t('logistics.shipmentsTab') },
            { key: 'deliveries', label: t('more.items.deliveries') },
            { key: 'vehicles', label: t('logistics.vehiclesTab') },
            { key: 'drivers', label: t('logistics.driversTab') },
          ] as const
        ).map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => selectTab(item.key)}
            className={`px-3.5 min-h-[40px] rounded-md text-xs font-medium transition-colors ${
              tab === item.key
                ? 'bg-slate-900 dark:bg-teal-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {workspaceDataLoading ? (
        <TableSkeleton />
      ) : tab === 'shipments' || tab === 'deliveries' ? (
        visibleShipments.length === 0 ? (
          <LogisticsEmpty text={t('common.noData')} />
        ) : (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4 text-start">{t('logistics.trackingCode')}</th>
                  <th className="py-3 px-4 text-start">{t('common.date')}</th>
                  <th className="py-3 px-4 text-start">{t('logistics.cargo')}</th>
                  <th className="py-3 px-4 text-start">{t('logistics.origin')} → {t('logistics.destination')}</th>
                  <th className="py-3 px-4 text-end">{t('logistics.deliveryFee')}</th>
                  <th className="py-3 px-4 text-start">{t('common.status')}</th>
                  <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {visibleShipments.map((s) => (
                  <tr key={s.id}>
                    <td className="py-3 px-4 font-mono text-xs font-semibold">{s.trackingCode}</td>
                    <td className="py-3 px-4 whitespace-nowrap">{fmtDate(s.scheduledDate)}</td>
                    <td className="py-3 px-4 font-medium">
                      {s.cargoDescription}{' '}
                      <span className="text-xs text-slate-400">({fmtNum(s.weightKg)} kg)</span>
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                      {s.origin} → {s.destination}
                    </td>
                    <td className="py-3 px-4 text-end tabular-nums font-semibold">
                      {fmtMoney(s.deliveryFee, s.currency)}
                    </td>
                    <td className="py-3 px-4">
                      {s.status === 'delivered' ? (
                        <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                          {t('logistics.delivered')}
                        </span>
                      ) : (
                        <select
                          value={s.status}
                          disabled={busy}
                          onChange={(e) =>
                            void handleShipmentStatusChange(s, e.target.value as Shipment['status'])
                          }
                          className="text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 disabled:opacity-50"
                        >
                          <option value="pending">{t('logistics.pending')}</option>
                          <option value="in_transit">{t('logistics.in_transit')}</option>
                          <option value="delivered">{t('logistics.delivered')}</option>
                          <option value="cancelled">{t('logistics.cancelled')}</option>
                        </select>
                      )}
                    </td>
                    <td className="py-3 px-4 text-end">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ kind: 'shipment', item: s })}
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
      ) : tab === 'vehicles' ? (
        vehicles.length === 0 ? (
          <LogisticsEmpty text={t('common.noData')} />
        ) : (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4 text-start">{t('logistics.registration')}</th>
                  <th className="py-3 px-4 text-start">{t('logistics.vehicleType')}</th>
                  <th className="py-3 px-4 text-end">{t('logistics.capacityKg')}</th>
                  <th className="py-3 px-4 text-start">{t('common.status')}</th>
                  <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {vehicles.map((v) => (
                  <tr key={v.id}>
                    <td className="py-3 px-4 font-mono font-semibold">{v.registration}</td>
                    <td className="py-3 px-4">{v.vehicleType}</td>
                    <td className="py-3 px-4 text-end tabular-nums">{fmtNum(v.capacityKg)} kg</td>
                    <td className="py-3 px-4">
                      <select
                        value={v.status}
                        disabled={busy}
                        onChange={(e) =>
                          void handleVehicleStatusChange(v, e.target.value as Vehicle['status'])
                        }
                        className="text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 disabled:opacity-50"
                      >
                        <option value="available">{t('logistics.available')}</option>
                        <option value="in_transit">{t('logistics.in_transit')}</option>
                        <option value="maintenance">{t('logistics.maintenance')}</option>
                      </select>
                    </td>
                    <td className="py-3 px-4 text-end">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ kind: 'vehicle', item: v })}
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
      ) : drivers.length === 0 ? (
        <LogisticsEmpty text={t('common.noData')} />
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4 text-start">{t('auth.fullName')}</th>
                <th className="py-3 px-4 text-start">{t('sales.customerPhone')}</th>
                <th className="py-3 px-4 text-start">{t('logistics.licenseNo')}</th>
                <th className="py-3 px-4 text-start">{t('common.status')}</th>
                <th className="py-3 px-4 text-end">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {drivers.map((d) => (
                <tr key={d.id}>
                  <td className="py-3 px-4 font-semibold">{d.fullName}</td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{d.phone}</td>
                  <td className="py-3 px-4 font-mono text-xs">{d.licenseNo}</td>
                  <td className="py-3 px-4">
                    <select
                      value={d.status}
                      disabled={busy}
                      onChange={(e) =>
                        void handleDriverStatusChange(d, e.target.value as Driver['status'])
                      }
                      className="text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 disabled:opacity-50"
                    >
                      <option value="active">{t('partners.active')}</option>
                      <option value="on_route">{t('logistics.in_transit')}</option>
                      <option value="off_duty">{t('partners.inactive')}</option>
                    </select>
                  </td>
                  <td className="py-3 px-4 text-end">
                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ kind: 'driver', item: d })}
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
      )}

      {/* Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-display font-bold">
                {tab === 'shipments' || tab === 'deliveries'
                  ? t('logistics.addShipment')
                  : tab === 'vehicles'
                    ? t('logistics.addVehicle')
                    : t('logistics.addDriver')}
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

            {(tab === 'shipments' || tab === 'deliveries') && (
              <form onSubmit={shpForm.handleSubmit(onCreateShipment)} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('logistics.cargo')}</label>
                  <input
                    type="text"
                    {...shpForm.register('cargoDescription')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {shpForm.formState.errors.cargoDescription && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('logistics.origin')}</label>
                    <input
                      type="text"
                      {...shpForm.register('origin')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {shpForm.formState.errors.origin && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('logistics.destination')}</label>
                    <input
                      type="text"
                      {...shpForm.register('destination')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {shpForm.formState.errors.destination && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('logistics.weightKg')}</label>
                    <input
                      type="number"
                      step="0.1"
                      {...shpForm.register('weightKg', { valueAsNumber: true })}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {shpForm.formState.errors.weightKg && (
                      <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('logistics.deliveryFee')}</label>
                    <input
                      type="number"
                      step="0.01"
                      {...shpForm.register('deliveryFee', { valueAsNumber: true })}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {shpForm.formState.errors.deliveryFee && (
                      <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('common.date')}</label>
                    <input
                      type="date"
                      {...shpForm.register('scheduledDate')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {shpForm.formState.errors.scheduledDate && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('logistics.registration')}</label>
                    <input
                      type="text"
                      list="logistics-vehicles-list"
                      {...shpForm.register('vehicleReg')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <datalist id="logistics-vehicles-list">
                      {vehicles.map((v) => (
                        <option key={v.id} value={v.registration} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('logistics.driversTab')}</label>
                    <input
                      type="text"
                      list="logistics-drivers-list"
                      {...shpForm.register('driverName')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <datalist id="logistics-drivers-list">
                      {drivers.map((d) => (
                        <option key={d.id} value={d.fullName} />
                      ))}
                    </datalist>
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
                    className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {busy ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            )}

            {tab === 'vehicles' && (
              <form onSubmit={vehForm.handleSubmit(onCreateVehicle)} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('logistics.registration')}</label>
                  <input
                    type="text"
                    {...vehForm.register('registration')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {vehForm.formState.errors.registration && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('logistics.vehicleType')}</label>
                    <input
                      type="text"
                      {...vehForm.register('vehicleType')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {vehForm.formState.errors.vehicleType && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('logistics.capacityKg')}</label>
                    <input
                      type="number"
                      {...vehForm.register('capacityKg', { valueAsNumber: true })}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {vehForm.formState.errors.capacityKg && (
                      <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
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
                    className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {busy ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            )}

            {tab === 'drivers' && (
              <form onSubmit={drvForm.handleSubmit(onCreateDriver)} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('auth.fullName')}</label>
                  <input
                    type="text"
                    {...drvForm.register('fullName')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {drvForm.formState.errors.fullName && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('sales.customerPhone')}</label>
                    <input
                      type="text"
                      {...drvForm.register('phone')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {drvForm.formState.errors.phone && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('logistics.licenseNo')}</label>
                    <input
                      type="text"
                      {...drvForm.register('licenseNo')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {drvForm.formState.errors.licenseNo && (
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
                    className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {busy ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('common.delete')}
        description={
          deleteTarget
            ? deleteTarget.kind === 'shipment'
              ? deleteTarget.item.trackingCode
              : deleteTarget.kind === 'vehicle'
                ? deleteTarget.item.registration
                : deleteTarget.item.fullName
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

function LogisticsEmpty({ text }: { text: string }) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
      <Truck className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
      <p className="text-sm text-slate-500 dark:text-slate-400">{text}</p>
    </div>
  );
}
