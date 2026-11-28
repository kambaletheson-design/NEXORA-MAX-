import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, RefreshCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useOffline } from '../../contexts/OfflineContext';

export type MutationState = 'idle' | 'saving' | 'saved' | 'pending' | 'failed';

export interface MutationStatusInfo {
  state: MutationState;
  message?: string;
  entityId?: string;
  updatedAtIso?: string;
}

export function useMutationStatus() {
  const [status, setStatus] = useState<MutationStatusInfo>({ state: 'idle' });
  const autoHideTimerRef = useRef<number | null>(null);

  const clearTimer = () => {
    if (autoHideTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(autoHideTimerRef.current);
      autoHideTimerRef.current = null;
    }
  };

  useEffect(() => () => clearTimer(), []);

  const setSaving = useCallback((message?: string) => {
    clearTimer();
    setStatus({ state: 'saving', message, updatedAtIso: new Date().toISOString() });
  }, []);

  const setSaved = useCallback((message?: string, entityId?: string) => {
    clearTimer();
    setStatus({
      state: 'saved',
      message,
      entityId,
      updatedAtIso: new Date().toISOString(),
    });
    if (typeof window !== 'undefined') {
      autoHideTimerRef.current = window.setTimeout(() => {
        setStatus((prev) => (prev.state === 'saved' ? { state: 'idle' } : prev));
      }, 6000);
    }
  }, []);

  const setPending = useCallback((message?: string, entityId?: string) => {
    clearTimer();
    setStatus({
      state: 'pending',
      message,
      entityId,
      updatedAtIso: new Date().toISOString(),
    });
  }, []);

  const setFailed = useCallback((message: string) => {
    clearTimer();
    setStatus({
      state: 'failed',
      message,
      updatedAtIso: new Date().toISOString(),
    });
  }, []);

  const reset = useCallback(() => {
    clearTimer();
    setStatus({ state: 'idle' });
  }, []);

  return {
    status,
    setSaving,
    setSaved,
    setPending,
    setFailed,
    reset,
    applyOutcome: useCallback(
      (mode: 'synced' | 'queued_offline', labels: { saved: string; pending: string }, entityId?: string) => {
        if (mode === 'synced') {
          clearTimer();
          setStatus({
            state: 'saved',
            message: labels.saved,
            entityId,
            updatedAtIso: new Date().toISOString(),
          });
          if (typeof window !== 'undefined') {
            autoHideTimerRef.current = window.setTimeout(() => {
              setStatus((prev) => (prev.state === 'saved' ? { state: 'idle' } : prev));
            }, 6000);
          }
        } else {
          clearTimer();
          setStatus({
            state: 'pending',
            message: labels.pending,
            entityId,
            updatedAtIso: new Date().toISOString(),
          });
        }
      },
      [],
    ),
  };
}

export function MutationFeedbackBanner({
  status,
  onDismiss,
  onRetry,
}: {
  status: MutationStatusInfo;
  onDismiss?: () => void;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  const { setDrawerOpen } = useOffline();

  if (status.state === 'idle') return null;

  if (status.state === 'saving') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/90 dark:bg-teal-950/50 text-teal-900 dark:text-teal-200 text-xs font-medium"
      >
        <div className="flex items-center gap-2 min-w-0">
          <RefreshCw className="w-4 h-4 shrink-0 animate-spin text-teal-600 dark:text-teal-400" />
          <span className="truncate">
            {status.message || t('offline.mutationSaving', { defaultValue: 'Saving and confirming with server...' })}
          </span>
        </div>
      </div>
    );
  }

  if (status.state === 'saved') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 text-xs font-medium"
      >
        <div className="flex items-center gap-2 min-w-0">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span className="truncate">
            {status.message || t('offline.mutationSavedServer', { defaultValue: 'Saved and verified on server.' })}
          </span>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label={t('common.close')}
            className="p-1 rounded-md hover:bg-emerald-100 dark:hover:bg-emerald-900/50 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  }

  if (status.state === 'pending') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/50 text-amber-950 dark:text-amber-200 text-xs font-medium"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Clock className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="truncate">
            {status.message ||
              t('offline.mutationPendingOffline', {
                defaultValue: 'Saved offline — queued locally and awaiting server confirmation.',
              })}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="px-2.5 py-1 rounded-lg bg-amber-900/10 dark:bg-amber-900/50 hover:bg-amber-900/20 text-[11px] font-semibold"
          >
            {t('offline.viewQueueBtn')}
          </button>
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={t('common.close')}
              className="p-1 rounded-md hover:bg-amber-200/50 dark:hover:bg-amber-900/50"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200 text-xs font-medium"
    >
      <div className="flex items-center gap-2 min-w-0">
        <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
        <span className="break-words">
          {status.message || t('common.errorOccurred')}
        </span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="px-2.5 py-1 rounded-lg bg-rose-600 text-white hover:bg-rose-700 text-[11px] font-semibold"
          >
            {t('offline.retryBtn')}
          </button>
        )}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label={t('common.close')}
            className="p-1 rounded-md hover:bg-rose-200/50 dark:hover:bg-rose-900/50"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
