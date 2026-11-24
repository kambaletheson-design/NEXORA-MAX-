import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useOffline } from '../../contexts/OfflineContext';

export function ConnectionStatusBadge({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const {
    connectionState,
    totalPendingCount,
    conflicts,
    setDrawerOpen,
  } = useOffline();

  let label = t('offline.statusOnline');
  let badgeClass =
    'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/70';
  let Icon = CheckCircle2;
  let iconSpin = false;

  if (connectionState === 'conflict') {
    label = t('offline.statusConflict', { count: conflicts.length });
    badgeClass =
      'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-950/80';
    Icon = AlertTriangle;
  } else if (connectionState === 'syncing') {
    label = t('offline.statusSyncing');
    badgeClass =
      'border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-950/80';
    Icon = RefreshCw;
    iconSpin = true;
  } else if (connectionState === 'offline') {
    label =
      totalPendingCount > 0
        ? `${t('offline.statusOffline')} (${totalPendingCount})`
        : t('offline.statusOffline');
    badgeClass =
      'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/80';
    Icon = WifiOff;
  } else if (connectionState === 'failed') {
    label = t('offline.statusFailed');
    badgeClass =
      'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-950/80';
    Icon = XCircle;
  } else if (connectionState === 'pending') {
    label = t('offline.statusPending', { count: totalPendingCount });
    badgeClass =
      'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/80';
    Icon = Clock;
  }

  return (
    <button
      type="button"
      onClick={() => setDrawerOpen(true)}
      aria-label={`${t('offline.connectionHeading')}: ${label}`}
      title={`${t('offline.connectionHeading')}: ${label}`}
      className={`inline-flex items-center gap-1.5 px-2.5 h-9 sm:h-10 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 font-mono-tabular ${badgeClass}`}
    >
      <Icon className={`w-3.5 h-3.5 shrink-0 ${iconSpin ? 'animate-spin' : ''}`} />
      <span className={compact ? 'hidden sm:inline' : ''}>{label}</span>
      {compact && totalPendingCount > 0 && (
        <span className="sm:hidden text-[11px] font-bold">{totalPendingCount}</span>
      )}
    </button>
  );
}
