import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  subscribeDeliveryTrackingLogs,
  subscribeSecurityAlerts,
} from '../../services/securityService';
import type { DeliveryTrackingLog, SecurityAlertRecord } from '../../types/domain';

export function NexoraGuardOverviewCard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, activeBusiness } = useAuth();
  const [alerts, setAlerts] = useState<SecurityAlertRecord[]>([]);
  const [trackingLogs, setTrackingLogs] = useState<DeliveryTrackingLog[]>([]);

  useEffect(() => {
    if (!user || !activeBusiness) return;
    const unsubAlerts = subscribeSecurityAlerts(
      activeBusiness.ownerId,
      activeBusiness.id,
      setAlerts,
    );
    const unsubTrack = subscribeDeliveryTrackingLogs(
      activeBusiness.ownerId,
      activeBusiness.id,
      setTrackingLogs,
    );
    return () => {
      unsubAlerts();
      unsubTrack();
    };
  }, [user, activeBusiness]);

  const metrics = useMemo(() => {
    const openAlerts = alerts.filter((a) => a.status === 'open' || a.status === 'investigating');
    const stockDiscrepancies = openAlerts.filter((a) => a.category === 'stock_discrepancy').length;
    const suspiciousTx = openAlerts.filter(
      (a) =>
        a.category === 'duplicate_transaction' ||
        a.category === 'unusual_cancellation' ||
        a.category === 'price_change' ||
        a.category === 'failed_transactions',
    ).length;
    const unauthorizedAttempts = openAlerts.filter(
      (a) => a.category === 'unauthorized_attempt',
    ).length;
    const confirmedDeliveries = trackingLogs.filter(
      (l) => l.eventType === 'delivery_confirmed',
    ).length;

    return {
      totalAlerts: openAlerts.length,
      stockDiscrepancies,
      suspiciousTx,
      unauthorizedAttempts,
      trackedEvents: trackingLogs.length,
      confirmedDeliveries,
    };
  }, [alerts, trackingLogs]);

  if (!user || !activeBusiness) return null;

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0" />
          <div>
            <h2 className="text-sm font-display font-bold text-slate-900 dark:text-slate-100">
              {t('guard.fullTitle')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('guard.subtitle')}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate('/security')}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
        >
          <span>{t('guard.openModule')}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-1">
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {t('guard.kpis.totalAlerts')}
          </div>
          <div className="mt-1 text-lg font-mono-tabular font-bold text-slate-900 dark:text-slate-100">
            {metrics.totalAlerts}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {t('guard.kpis.stockDiscrepancies')}
          </div>
          <div className="mt-1 text-lg font-mono-tabular font-bold text-slate-900 dark:text-slate-100">
            {metrics.stockDiscrepancies}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {t('guard.kpis.suspiciousTx')}
          </div>
          <div className="mt-1 text-lg font-mono-tabular font-bold text-slate-900 dark:text-slate-100">
            {metrics.suspiciousTx}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {t('guard.kpis.unauthorizedAttempts')}
          </div>
          <div className="mt-1 text-lg font-mono-tabular font-bold text-slate-900 dark:text-slate-100">
            {metrics.unauthorizedAttempts}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 col-span-2 sm:col-span-1">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {t('guard.kpis.deliveryStatus')}
          </div>
          <div className="mt-1 text-lg font-mono-tabular font-bold text-slate-900 dark:text-slate-100">
            {metrics.confirmedDeliveries} / {metrics.trackedEvents}
          </div>
        </div>
      </div>
    </section>
  );
}
