import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useAuth } from './AuthContext';
import {
  clearOfflineSessionCacheOnSignOut,
  getOfflineStorageUsage,
  listConflictsForScope,
  listMessagingOutboxForUser,
  listQueuedOperationsForScope,
  OFFLINE_STORAGE_BUDGET_BYTES,
  removeQueuedOperation,
  updateQueuedOperation,
  type OfflineStorageUsage,
} from '../lib/offlineDb';
import {
  resolveOfflineConflict,
  syncPendingOperationsForScope,
  type SyncProgressUpdate,
} from '../services/offlineSyncService';
import { flushMessagingOutbox } from '../services/messagingService';
import { getQueuedOfflineGpsPings } from '../services/nexoraTrackService';
import type {
  OfflineConflictRecord,
  OfflineQueuedOperation,
} from '../../shared/offlineSyncEngine';

export type OfflineConnectionBadgeState =
  | 'online'
  | 'offline'
  | 'syncing'
  | 'failed'
  | 'conflict'
  | 'pending';

interface OfflineContextValue {
  connectionState: OfflineConnectionBadgeState;
  isOnline: boolean;
  syncing: boolean;
  syncProgress: SyncProgressUpdate | null;
  queue: OfflineQueuedOperation[];
  conflicts: OfflineConflictRecord[];
  gpsQueuedCount: number;
  messagingOutboxCount: number;
  totalPendingCount: number;
  lastVerifiedSyncAtIso: string | null;
  storageUsage: OfflineStorageUsage;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  lastSyncMessage: string | null;
  clearLastSyncMessage: () => void;
  syncNow: (forceAllFailed?: boolean) => Promise<void>;
  resolveConflict: (
    conflict: OfflineConflictRecord,
    resolution: 'keep_server' | 'apply_local' | 'apply_delta',
  ) => Promise<void>;
  discardQueuedItem: (id: string) => Promise<void>;
  retryQueuedItem: (id: string) => Promise<void>;
  clearReadSnapshotCache: () => Promise<void>;
}

const DEFAULT_USAGE: OfflineStorageUsage = {
  totalBytes: 0,
  snapshotBytes: 0,
  mediaBlobBytes: 0,
  queueCount: 0,
  conflictCount: 0,
  budgetBytes: OFFLINE_STORAGE_BUDGET_BYTES,
};

const OfflineContext = createContext<OfflineContextValue | undefined>(undefined);

export function OfflineProvider({ children }: { children: React.ReactNode }) {
  const { user, activeBusiness, isOnline, lastLiveSyncAtIso } = useAuth();

  const [queue, setQueue] = useState<OfflineQueuedOperation[]>([]);
  const [conflicts, setConflicts] = useState<OfflineConflictRecord[]>([]);
  const [gpsQueuedCount, setGpsQueuedCount] = useState(0);
  const [messagingOutboxCount, setMessagingOutboxCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<SyncProgressUpdate | null>(null);
  const [lastVerifiedSyncAtIso, setLastVerifiedSyncAtIso] = useState<string | null>(null);
  const [storageUsage, setStorageUsage] = useState<OfflineStorageUsage>(DEFAULT_USAGE);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [lastSyncMessage, setLastSyncMessage] = useState<string | null>(null);

  const syncingRef = useRef(false);
  const wasOnlineRef = useRef(isOnline);

  const uid = user?.uid || '';
  const businessId = activeBusiness?.id || '';

  const refreshLocalState = useCallback(async () => {
    if (!uid) {
      setQueue([]);
      setConflicts([]);
      setGpsQueuedCount(0);
      setMessagingOutboxCount(0);
      setStorageUsage(DEFAULT_USAGE);
      return;
    }
    const msgOutbox = await listMessagingOutboxForUser(uid);
    setMessagingOutboxCount(msgOutbox.length);

    if (!businessId) {
      setQueue([]);
      setConflicts([]);
      setGpsQueuedCount(getQueuedOfflineGpsPings(uid).length);
      setStorageUsage(DEFAULT_USAGE);
      return;
    }
    const [q, c, usage] = await Promise.all([
      listQueuedOperationsForScope(uid, businessId),
      listConflictsForScope(uid, businessId),
      getOfflineStorageUsage(uid, businessId),
    ]);
    setQueue(q);
    setConflicts(c);
    setStorageUsage(usage);
    setGpsQueuedCount(getQueuedOfflineGpsPings(uid).length);
  }, [uid, businessId]);

  useEffect(() => {
    void refreshLocalState();
  }, [refreshLocalState]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handler = () => {
      void refreshLocalState();
    };
    window.addEventListener('nexora:offline-queue-updated', handler);
    window.addEventListener('nexora:messaging-outbox-updated', handler);
    return () => {
      window.removeEventListener('nexora:offline-queue-updated', handler);
      window.removeEventListener('nexora:messaging-outbox-updated', handler);
    };
  }, [refreshLocalState]);

  const effectiveLastSyncIso = lastVerifiedSyncAtIso || lastLiveSyncAtIso;

  const syncNow = useCallback(
    async (forceAllFailed = false) => {
      if (!uid || !navigator.onLine || syncingRef.current) {
        return;
      }
      syncingRef.current = true;
      setSyncing(true);
      setSyncProgress(null);

      try {
        let totalSynced = 0;
        let totalConflicts = 0;
        let totalFailed = 0;

        if (businessId) {
          const result = await syncPendingOperationsForScope({
            uid,
            businessId,
            forceAllFailed,
            onProgress: (p) => setSyncProgress(p),
          });
          if (result.lastVerifiedSyncAtIso) {
            setLastVerifiedSyncAtIso(result.lastVerifiedSyncAtIso);
          }
          totalSynced += result.syncedCount;
          totalConflicts += result.conflictCount;
          totalFailed += result.failedCount;
        }

        const msgResult = await flushMessagingOutbox(uid, { force: forceAllFailed });
        totalSynced += msgResult.syncedCount;
        totalFailed += msgResult.failedCount;

        if (totalSynced > 0 || totalConflicts > 0 || totalFailed > 0) {
          if (totalConflicts > 0) {
            setLastSyncMessage(
              `${totalSynced} synced · ${totalConflicts} conflict(s) require your decision.`,
            );
          } else if (totalFailed > 0) {
            setLastSyncMessage(
              `${totalSynced} synced · ${totalFailed} item(s) waiting for retry.`,
            );
          } else if (totalSynced > 0) {
            setLastSyncMessage(`${totalSynced} offline record(s) synchronized cleanly.`);
          }
          if (totalSynced > 0 && typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('nexora:offline-sync-completed', {
                detail: { syncedCount: totalSynced, businessId },
              }),
            );
          }
        }
      } finally {
        syncingRef.current = false;
        setSyncing(false);
        setSyncProgress(null);
        await refreshLocalState();
      }
    },
    [uid, businessId, refreshLocalState],
  );

  // Auto-sync when connectivity returns
  useEffect(() => {
    const transitionedOnline = !wasOnlineRef.current && isOnline;
    wasOnlineRef.current = isOnline;
    if (transitionedOnline && uid && businessId) {
      void syncNow(true);
    }
  }, [isOnline, uid, businessId, syncNow]);

  // Auto-sync when online & pending actionable items arrive (e.g. startup or reconnect)
  useEffect(() => {
    if (!isOnline || !uid || !businessId || syncing) return;
    const now = Date.now();
    const hasDueActionable = queue.some(
      (q) => q.status === 'pending' || (q.status === 'failed' && q.nextRetryAtMs <= now),
    );
    if (!hasDueActionable) return;
    const timer = window.setTimeout(() => {
      void syncNow(false);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [isOnline, uid, businessId, queue, syncing, syncNow]);

  // Exponential backoff timer for retryable failed operations
  useEffect(() => {
    if (!isOnline || !uid || !businessId) return;
    const nextRetryMs = queue
      .filter((q) => q.status === 'failed' && q.nextRetryAtMs > Date.now() && q.nextRetryAtMs < Date.now() + 300_000)
      .map((q) => q.nextRetryAtMs)
      .sort((a, b) => a - b)[0];
    if (!nextRetryMs) return;
    const delay = Math.max(1500, nextRetryMs - Date.now());
    const timer = window.setTimeout(() => {
      void syncNow(false);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [isOnline, uid, businessId, queue, syncNow]);

  // Auto-sync on tab visibility restore
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine && uid && businessId) {
        void syncNow(false);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [uid, businessId, syncNow]);

  const handleResolveConflict = useCallback(
    async (
      conflict: OfflineConflictRecord,
      resolution: 'keep_server' | 'apply_local' | 'apply_delta',
    ) => {
      await resolveOfflineConflict({ conflict, resolution });
      await refreshLocalState();
      if (navigator.onLine) {
        void syncNow(false);
      }
    },
    [refreshLocalState, syncNow],
  );

  const handleDiscardQueuedItem = useCallback(
    async (id: string) => {
      await removeQueuedOperation(id);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('nexora:offline-queue-updated'));
      }
      await refreshLocalState();
    },
    [refreshLocalState],
  );

  const handleRetryQueuedItem = useCallback(
    async (id: string) => {
      const target = queue.find((q) => q.id === id);
      if (!target) return;
      await updateQueuedOperation({
        ...target,
        status: 'pending',
        nextRetryAtMs: Date.now(),
        lastError: undefined,
      });
      await refreshLocalState();
      if (navigator.onLine) {
        void syncNow(true);
      }
    },
    [queue, refreshLocalState, syncNow],
  );

  const clearReadSnapshotCache = useCallback(async () => {
    if (!uid) return;
    await clearOfflineSessionCacheOnSignOut(uid, { includePendingQueues: false });
    await refreshLocalState();
  }, [uid, refreshLocalState]);

  const totalPendingCount = useMemo(
    () => queue.filter((q) => q.status !== 'conflict').length + gpsQueuedCount + messagingOutboxCount,
    [queue, gpsQueuedCount, messagingOutboxCount],
  );

  const connectionState: OfflineConnectionBadgeState = useMemo(() => {
    if (conflicts.length > 0) return 'conflict';
    if (syncing) return 'syncing';
    if (!isOnline) return 'offline';
    if (queue.some((q) => q.status === 'failed')) return 'failed';
    if (totalPendingCount > 0) return 'pending';
    return 'online';
  }, [conflicts.length, syncing, isOnline, queue, totalPendingCount]);

  const clearLastSyncMessage = useCallback(() => {
    setLastSyncMessage(null);
  }, []);

  const providerValue = useMemo<OfflineContextValue>(
    () => ({
      connectionState,
      isOnline,
      syncing,
      syncProgress,
      queue,
      conflicts,
      gpsQueuedCount,
      messagingOutboxCount,
      totalPendingCount,
      lastVerifiedSyncAtIso: effectiveLastSyncIso,
      storageUsage,
      drawerOpen,
      setDrawerOpen,
      lastSyncMessage,
      clearLastSyncMessage,
      syncNow,
      resolveConflict: handleResolveConflict,
      discardQueuedItem: handleDiscardQueuedItem,
      retryQueuedItem: handleRetryQueuedItem,
      clearReadSnapshotCache,
    }),
    [
      connectionState,
      isOnline,
      syncing,
      syncProgress,
      queue,
      conflicts,
      gpsQueuedCount,
      messagingOutboxCount,
      totalPendingCount,
      effectiveLastSyncIso,
      storageUsage,
      drawerOpen,
      lastSyncMessage,
      clearLastSyncMessage,
      syncNow,
      handleResolveConflict,
      handleDiscardQueuedItem,
      handleRetryQueuedItem,
      clearReadSnapshotCache,
    ],
  );

  return (
    <OfflineContext.Provider value={providerValue}>
      {children}
    </OfflineContext.Provider>
  );
}

export function useOffline() {
  const ctx = useContext(OfflineContext);
  if (!ctx) {
    throw new Error('useOffline must be used inside OfflineProvider');
  }
  return ctx;
}
