import { CheckCircle2, Clock, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import { useOffline } from '../../contexts/OfflineContext';

export function DataFreshnessBar() {
  const { t } = useTranslation();
  const {
    dataFreshnessMode,
    cachedAtIso,
    lastLiveSyncAtIso,
    offlinePendingSummary,
    fmtDateTime,
    fmtMoney,
  } = useAuth();
  const { setDrawerOpen, totalPendingCount } = useOffline();

  const isCached = dataFreshnessMode === 'cached';
  const hasPending = offlinePendingSummary.totalPending > 0 || totalPendingCount > 0;

  if (!isCached && !hasPending && !lastLiveSyncAtIso) return null;

  const deltaParts: string[] = [];
  if (offlinePendingSummary.pendingSalesCount > 0) {
    deltaParts.push(
      `+${offlinePendingSummary.pendingSalesCount} sale(s) (${fmtMoney(offlinePendingSummary.pendingSalesRevenue)})`,
    );
  }
  if (offlinePendingSummary.pendingExpensesCount > 0) {
    deltaParts.push(
      `+${offlinePendingSummary.pendingExpensesCount} expense(s) (${fmtMoney(offlinePendingSummary.pendingExpensesTotal)})`,
    );
  }
  if (offlinePendingSummary.pendingInventoryOps > 0) {
    deltaParts.push(`${offlinePendingSummary.pendingInventoryOps} inventory edit(s)`);
  }
  if (offlinePendingSummary.pendingCustomersCount > 0) {
    deltaParts.push(`${offlinePendingSummary.pendingCustomersCount} customer(s)`);
  }
  if (offlinePendingSummary.pendingOrdersCount > 0) {
    deltaParts.push(`${offlinePendingSummary.pendingOrdersCount} order(s)`);
  }
  if (offlinePendingSummary.pendingShipmentsCount > 0) {
    deltaParts.push(`${offlinePendingSummary.pendingShipmentsCount} shipment(s)`);
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
      <div className="flex flex-wrap items-center gap-2.5 min-w-0">
        {isCached ? (
          <span className="inline-flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
            <span>
              {cachedAtIso
                ? t('offline.cachedAsOf', { time: fmtDateTime(cachedAtIso) })
                : t('offline.statusOffline')}
            </span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{t('offline.liveSyncedBadge')}</span>
            {lastLiveSyncAtIso && (
              <span className="font-normal text-slate-500 dark:text-slate-400 font-mono-tabular">
                · {fmtDateTime(lastLiveSyncAtIso)}
              </span>
            )}
          </span>
        )}

        {hasPending && deltaParts.length > 0 && (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 font-mono-tabular">
            <Clock className="w-3 h-3 shrink-0" />
            <span>
              {t('offline.pendingOfflineDelta', { details: deltaParts.join(' · ') })}
            </span>
          </span>
        )}
      </div>

      {hasPending && (
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
        >
          {t('offline.viewQueueBtn')} ({totalPendingCount || offlinePendingSummary.totalPending})
        </button>
      )}
    </div>
  );
}
