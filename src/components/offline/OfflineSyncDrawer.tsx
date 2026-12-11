import { useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  HardDrive,
  MapPin,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Trash2,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useOffline } from '../../contexts/OfflineContext';
import { performanceMonitor } from '../../lib/performanceMonitor';
import { PWAInstallButton } from './PWAInstallButton';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function summarizeConflictValues(values: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof values.name === 'string') parts.push(values.name);
  if (typeof values.quantity === 'number') parts.push(`Qty: ${values.quantity}`);
  if (typeof values.sellingPrice === 'number') parts.push(`Price: ${values.sellingPrice}`);
  if (typeof values.status === 'string') parts.push(`Status: ${values.status}`);
  if (typeof values.amountPaid === 'number') parts.push(`Paid: ${values.amountPaid}`);
  if (typeof values.balanceDue === 'number') parts.push(`Due: ${values.balanceDue}`);
  if (typeof values.requestedQty === 'number') parts.push(`Requested: ${values.requestedQty}`);
  if (typeof values.availableOnServer === 'number') {
    parts.push(`On Server: ${values.availableOnServer}`);
  }
  if (parts.length > 0) return parts.join(' · ');
  return Object.entries(values)
    .filter(([, v]) => v !== undefined && v !== null && typeof v !== 'object')
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${String(v)}`)
    .join(' · ');
}

export function OfflineSyncDrawer() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { fmtDateTime } = useAuth();
  const {
    connectionState,
    isOnline,
    syncing,
    syncProgress,
    queue,
    conflicts,
    gpsQueuedCount,
    messagingOutboxCount,
    totalPendingCount,
    lastVerifiedSyncAtIso,
    storageUsage,
    drawerOpen,
    setDrawerOpen,
    syncNow,
    resolveConflict,
    discardQueuedItem,
    retryQueuedItem,
    clearReadSnapshotCache,
  } = useOffline();

  const [busyConflictId, setBusyConflictId] = useState<string | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const perf = useSyncExternalStore(performanceMonitor.subscribe, performanceMonitor.getSnapshot);
  const failedOpsCount = queue.filter((q) => q.status === 'failed').length;

  if (!drawerOpen) return null;

  const usagePct =
    storageUsage.budgetBytes > 0
      ? Math.min(100, Math.round((storageUsage.totalBytes / storageUsage.budgetBytes) * 100))
      : 0;
  const highUsage = usagePct >= 80;

  const progressPct =
    syncProgress && syncProgress.total > 0
      ? Math.min(100, Math.round((syncProgress.completed / syncProgress.total) * 100))
      : 0;

  const handleResolve = async (
    conflict: (typeof conflicts)[number],
    resolution: 'keep_server' | 'apply_local' | 'apply_delta',
  ) => {
    setBusyConflictId(conflict.id);
    try {
      await resolveConflict(conflict, resolution);
    } finally {
      setBusyConflictId(null);
    }
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    try {
      await clearReadSnapshotCache();
    } finally {
      setClearingCache(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={t('offline.drawerTitle')}
    >
      <div
        className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
        onClick={() => setDrawerOpen(false)}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-lg h-full bg-white dark:bg-slate-900 border-s border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
              {t('offline.drawerTitle')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('offline.drawerSubtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label={t('common.close')}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Connection & Action Summary Card */}
          <section className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {connectionState === 'offline' ? (
                  <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                ) : connectionState === 'conflict' || connectionState === 'failed' ? (
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                ) : connectionState === 'syncing' ? (
                  <RefreshCw className="w-4 h-4 text-teal-600 animate-spin" />
                ) : connectionState === 'pending' ? (
                  <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                )}
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t(`offline.status${connectionState.charAt(0).toUpperCase()}${connectionState.slice(1)}` as const, {
                    count: connectionState === 'conflict' ? conflicts.length : totalPendingCount,
                  })}
                </span>
              </div>
              <PWAInstallButton />
            </div>

            <div className="text-xs text-slate-500 dark:text-slate-400">
              {t('offline.lastVerifiedSync')}:{' '}
              <span className="font-medium text-slate-800 dark:text-slate-200 font-mono-tabular">
                {lastVerifiedSyncAtIso
                  ? fmtDateTime(lastVerifiedSyncAtIso)
                  : t('offline.neverSynced')}
              </span>
            </div>

            {syncing && syncProgress && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px] font-medium text-teal-700 dark:text-teal-300">
                  <span className="truncate pe-2">
                    {t('offline.syncingProgress', {
                      done: syncProgress.completed,
                      total: syncProgress.total,
                    })}{' '}
                    ({syncProgress.currentSummary})
                  </span>
                  <span className="font-mono-tabular shrink-0">{progressPct}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-teal-600 transition-all duration-200"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={!isOnline || syncing || totalPendingCount === 0}
                onClick={() => void syncNow(true)}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-teal-700 disabled:opacity-45 transition-colors whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>
                  {failedOpsCount > 0
                    ? `${t('offline.retryAllFailedBtn', { defaultValue: 'Retry All Failed' })} (${failedOpsCount})`
                    : t('offline.syncNowBtn')}
                </span>
              </button>

              <button
                type="button"
                disabled={clearingCache || storageUsage.snapshotBytes === 0}
                onClick={() => void handleClearCache()}
                className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5 text-slate-500" />
                <span>{t('offline.clearCacheBtn')}</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('offline.clearCacheConfirmNote')}
            </p>
          </section>

          {/* Conflicts Section */}
          {conflicts.length > 0 && (
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-400 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>
                  {t('offline.conflictsTitle')} ({conflicts.length})
                </span>
              </h3>

              <div className="space-y-3">
                {conflicts.map((conflict) => {
                  const isBusy = busyConflictId === conflict.id;
                  const canDelta =
                    conflict.conflictType === 'concurrent_inventory_edit' ||
                    conflict.opType === 'stock_adjust';
                  const canApplyLocal = conflict.conflictType !== 'terminal_state_on_server';

                  return (
                    <div
                      key={conflict.id}
                      className="p-3.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950/30 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                            {conflict.entityLabel}
                          </div>
                          <p className="text-[11px] text-rose-800 dark:text-rose-200 mt-0.5">
                            {conflict.reason}
                          </p>
                        </div>
                        <span className="text-[10px] font-mono-tabular uppercase px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200 shrink-0">
                          {conflict.module}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                          <div className="font-semibold text-slate-500 dark:text-slate-400">
                            {t('offline.conflictServerLabel')}
                          </div>
                          <div className="text-slate-900 dark:text-slate-100 mt-0.5 font-mono-tabular break-words">
                            {summarizeConflictValues(conflict.serverValues)}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                          <div className="font-semibold text-teal-700 dark:text-teal-400">
                            {t('offline.conflictLocalLabel')}
                          </div>
                          <div className="text-slate-900 dark:text-slate-100 mt-0.5 font-mono-tabular break-words">
                            {summarizeConflictValues(conflict.localValues)}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleResolve(conflict, 'keep_server')}
                          className="px-3 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                        >
                          {t('offline.keepServerBtn')}
                        </button>
                        {canApplyLocal && (
                          <button
                            type="button"
                            disabled={isBusy || !isOnline}
                            onClick={() => void handleResolve(conflict, 'apply_local')}
                            className="px-3 min-h-[36px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-teal-700 disabled:opacity-50"
                          >
                            {t('offline.applyLocalBtn')}
                          </button>
                        )}
                        {canDelta && (
                          <button
                            type="button"
                            disabled={isBusy || !isOnline}
                            onClick={() => void handleResolve(conflict, 'apply_delta')}
                            className="px-3 min-h-[36px] rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-50"
                          >
                            {t('offline.applyDeltaBtn')}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Queued GPS Pings Banner */}
          {gpsQueuedCount > 0 && (
            <section className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/40 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <MapPin className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-amber-950 dark:text-amber-100">
                    {t('offline.queuedGpsTitle')} ({gpsQueuedCount})
                  </div>
                  <p className="text-[11px] text-amber-900 dark:text-amber-200 mt-0.5">
                    {t('offline.queuedGpsNote', { count: gpsQueuedCount })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  navigate('/driver');
                }}
                className="px-2.5 min-h-[34px] rounded-lg bg-amber-900/10 dark:bg-amber-900/40 text-amber-950 dark:text-amber-100 text-[11px] font-semibold shrink-0 whitespace-nowrap"
              >
                {t('offline.openDriverConsole')}
              </button>
            </section>
          )}

          {/* Queued Offline Messages Banner */}
          {messagingOutboxCount > 0 && (
            <section className="p-3.5 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <MessageSquare className="w-4 h-4 text-[#079B87] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#101B35] dark:text-teal-100">
                    {t('nexoraConnect.brandTitle')} ({messagingOutboxCount})
                  </div>
                  <p className="text-[11px] text-[#066B5D] dark:text-teal-200 mt-0.5">
                    {t('messages.outboxBannerPending', { count: messagingOutboxCount })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  navigate('/messages');
                }}
                className="px-2.5 min-h-[34px] rounded-lg bg-[#079B87] text-white text-[11px] font-semibold shrink-0 whitespace-nowrap"
              >
                {t('common.open', { defaultValue: 'Open' })}
              </button>
            </section>
          )}

          {/* Pending Operations Queue */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                {t('offline.pendingOpsTitle')} ({queue.length})
              </h3>
            </div>

            {queue.length === 0 ? (
              <div className="p-5 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
                {t('offline.noPendingOps')}
              </div>
            ) : (
              <div className="space-y-2">
                {queue.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {item.summary}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2 mt-0.5">
                          <span className="uppercase font-mono-tabular text-[10px]">
                            {item.module}
                          </span>
                          <span>·</span>
                          <span>{fmtDateTime(item.recordedOfflineAtIso)}</span>
                          {item.attemptCount > 0 && (
                            <>
                              <span>·</span>
                              <span className="font-mono-tabular">
                                {t('offline.attemptsLabel', { count: item.attemptCount })}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${
                          item.status === 'failed'
                            ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                            : item.status === 'syncing'
                              ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300'
                              : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {item.status === 'failed' ? (
                          <XCircle className="w-3 h-3" />
                        ) : item.status === 'syncing' ? (
                          <RefreshCw className="w-3 h-3 animate-spin" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        {item.status}
                      </span>
                    </div>

                    {item.lastError && (
                      <div className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/30 rounded-lg px-2.5 py-1.5">
                        {item.lastError}
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={!isOnline || syncing}
                        onClick={() => void retryQueuedItem(item.id)}
                        className="inline-flex items-center gap-1 px-2.5 min-h-[32px] rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{t('offline.retryBtn')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={syncing && item.status === 'syncing'}
                        onClick={() => void discardQueuedItem(item.id)}
                        className="inline-flex items-center gap-1 px-2.5 min-h-[32px] rounded-lg border border-rose-200 dark:border-rose-900/70 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-45"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{t('offline.discardBtn')}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Local Storage Budget */}
          <section className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-slate-500" />
                <span>{t('offline.storageUsageTitle')}</span>
              </span>
              <span className="font-mono-tabular text-slate-600 dark:text-slate-300">
                {formatBytes(storageUsage.totalBytes)} / {formatBytes(storageUsage.budgetBytes)} (
                {usagePct}%)
              </span>
            </div>

            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all ${highUsage ? 'bg-amber-500' : 'bg-teal-600'}`}
                style={{ width: `${usagePct}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                {t('offline.storageSnapshots')}: {formatBytes(storageUsage.snapshotBytes)}
              </span>
              <span>
                {t('offline.storageMedia')}: {formatBytes(storageUsage.mediaBlobBytes)}
              </span>
            </div>

            {highUsage && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300 pt-0.5">
                {t('offline.storageHighWarning')}
              </p>
            )}
          </section>

          {/* Engine Telemetry & Performance Health */}
          <section className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                <span>{t('offline.telemetryTitle', { defaultValue: 'Sync & Engine Performance' })}</span>
              </span>
              <span className="text-[10px] font-mono-tabular uppercase px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                {perf.device.tier === 'low_end_android'
                  ? t('offline.deviceTierLowEnd')
                  : t('offline.deviceTierStandard')}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
              <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">{t('offline.metricInitialBoot')}</div>
                <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {perf.firstTier1LoadedMs !== null
                    ? `${perf.firstTier1LoadedMs} ms`
                    : perf.fcpMs !== null
                      ? `${perf.fcpMs} ms (FCP)`
                      : '—'}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">{t('offline.metricAvgWriteLatency')}</div>
                <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {perf.avgMutationLatencyMs !== null ? `${perf.avgMutationLatencyMs} ms` : '—'}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">{t('offline.metricAvgSyncDelay')}</div>
                <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {perf.avgSyncDelayMs !== null ? `${perf.avgSyncDelayMs} ms` : '—'}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">{t('offline.metricFirestoreRead')}</div>
                <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {perf.avgReadLatencyMs !== null ? `${perf.avgReadLatencyMs} ms` : '—'}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">{t('offline.metricSyncedFailed')}</div>
                <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {perf.syncedOpsCount} / {perf.failedOpsCount}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">{t('offline.metricDupesCrashes')}</div>
                <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {perf.dedupedDuplicatesCount} / {perf.crashesCount}
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
