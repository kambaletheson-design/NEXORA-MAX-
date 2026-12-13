import {
  buildUserBusinessScope,
  isScopeAuthorized,
  type OfflineConflictRecord,
  type OfflineQueuedOperation,
  type WorkspaceOfflineSnapshot,
} from '../../shared/offlineSyncEngine';

const DB_NAME = 'nexora_offline_v1';
const DB_VERSION = 2;

export const OFFLINE_STORAGE_BUDGET_BYTES = 50 * 1024 * 1024; // 50 MB soft cap for mobile phones
export const MAX_MEDIA_BLOB_BYTES = 25 * 1024 * 1024; // 25 MB max single media blob offline (matches social limit)

export interface OfflineMediaBlobRecord {
  id: string;
  scopeKey: string;
  uid: string;
  businessId: string;
  queueItemId: string;
  role: 'media' | 'poster' | 'product_image' | 'chat_media';
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  blob: Blob;
  createdAtMs: number;
}

export interface MessagingOutboxItem {
  id: string;
  clientMessageId: string;
  uid: string;
  scope: 'direct' | 'group';
  conversationOrGroupId: string;
  recipientUid?: string;
  peerProfile?: {
    uid: string;
    displayName: string;
    photoUrl?: string;
    businessName?: string;
    role?: string;
  };
  senderProfile: {
    uid: string;
    displayName: string;
    photoUrl?: string;
    businessName?: string;
    role?: string;
  };
  messageType: 'text' | 'image' | 'document' | 'voice' | 'video';
  text: string;
  mediaBlobId?: string;
  mediaName?: string;
  mediaMimeType?: string;
  mediaSizeBytes?: number;
  voiceDurationSec?: number;
  replyTo?: {
    messageId: string;
    senderUid: string;
    senderName: string;
    messageType: 'text' | 'image' | 'document' | 'voice' | 'video';
    preview: string;
  };
  sharedBusinessRef?: {
    entityType: 'product' | 'sale' | 'shipment' | 'debt';
    entityId: string;
    businessId: string;
    businessName: string;
    title: string;
    subtitle?: string;
    amountLabel?: string;
  };
  groupName?: string;
  language?: string;
  status: 'pending' | 'syncing' | 'failed';
  attemptCount: number;
  nextRetryAtMs?: number;
  permanentFailure?: boolean;
  lastError?: string;
  updatedAtMs?: number;
  createdAtMs: number;
  createdAtIso: string;
}

export interface AppliedTxRecord {
  clientTxId: string;
  uid: string;
  businessId: string;
  opType: string;
  entityId: string;
  appliedAtMs: number;
}

export interface OfflineStorageUsage {
  totalBytes: number;
  snapshotBytes: number;
  mediaBlobBytes: number;
  queueCount: number;
  conflictCount: number;
  budgetBytes: number;
}

export class OfflineQuotaExceededError extends Error {
  constructor(message = 'Local device offline storage is full. Free up storage or connect to sync queued media.') {
    super(message);
    this.name = 'OfflineQuotaExceededError';
  }
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    (typeof e.message === 'string' && e.message.toLowerCase().includes('quota'))
  );
}

// ---------------------------------------------------------------------------
// Pluggable Storage Backend (Native IndexedDB + Safe In-Memory Fallback)
// ---------------------------------------------------------------------------

interface OfflineDbDriver {
  get<T>(store: string, key: string): Promise<T | null>;
  getAll<T>(store: string): Promise<T[]>;
  put<T>(store: string, value: T): Promise<void>;
  delete(store: string, key: string): Promise<void>;
  clearStore(store: string): Promise<void>;
}

const STORE_NAMES = [
  'cached_snapshots',
  'sync_queue',
  'media_blobs',
  'conflicts',
  'applied_txs',
  'messaging_outbox',
] as const;

export function createMemoryOfflineDriver(maxBytes = OFFLINE_STORAGE_BUDGET_BYTES): OfflineDbDriver {
  const stores = new Map<string, Map<string, unknown>>();
  for (const name of STORE_NAMES) {
    stores.set(name, new Map());
  }

  const keyFor = (store: string, value: Record<string, unknown>): string => {
    if (store === 'cached_snapshots') return String(value.scopeKey || '');
    if (store === 'applied_txs') return String(value.clientTxId || '');
    return String(value.id || '');
  };

  const estimateTotalBytes = () => {
    let total = 0;
    for (const [storeName, map] of stores.entries()) {
      for (const item of map.values()) {
        if (storeName === 'media_blobs') {
          total += Number((item as OfflineMediaBlobRecord).sizeBytes || 0);
        } else if (storeName === 'cached_snapshots') {
          total += Number((item as WorkspaceOfflineSnapshot).approxBytes || 1024);
        } else {
          total += 512;
        }
      }
    }
    return total;
  };

  return {
    async get<T>(store: string, key: string) {
      return (stores.get(store)?.get(key) as T) ?? null;
    },
    async getAll<T>(store: string) {
      return Array.from(stores.get(store)?.values() ?? []) as T[];
    },
    async put<T>(store: string, value: T) {
      const rec = value as unknown as Record<string, unknown>;
      const k = keyFor(store, rec);
      const map = stores.get(store);
      if (!map) return;

      const addedBytes =
        store === 'media_blobs'
          ? Number(rec.sizeBytes || 0)
          : store === 'cached_snapshots'
            ? Number(rec.approxBytes || 1024)
            : 512;
      if (!map.has(k) && estimateTotalBytes() + addedBytes > maxBytes) {
        throw new OfflineQuotaExceededError();
      }
      map.set(k, value);
    },
    async delete(store: string, key: string) {
      stores.get(store)?.delete(key);
    },
    async clearStore(store: string) {
      stores.get(store)?.clear();
    },
  };
}

function openIndexedDb(timeoutMs = 1500): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    let settled = false;
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(err);
    };

    const timer = window.setTimeout(() => {
      finishReject(new Error('IndexedDB open timeout'));
    }, timeoutMs);

    let req: IDBOpenDBRequest;
    try {
      req = window.indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      finishReject(err instanceof Error ? err : new Error('IndexedDB open failed'));
      return;
    }

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('cached_snapshots')) {
        db.createObjectStore('cached_snapshots', { keyPath: 'scopeKey' });
      }
      if (!db.objectStoreNames.contains('sync_queue')) {
        const q = db.createObjectStore('sync_queue', { keyPath: 'id' });
        q.createIndex('by_scope', 'scopeKey', { unique: false });
        q.createIndex('by_uid', 'uid', { unique: false });
        q.createIndex('by_clientTxId', 'clientTxId', { unique: true });
      }
      if (!db.objectStoreNames.contains('media_blobs')) {
        const m = db.createObjectStore('media_blobs', { keyPath: 'id' });
        m.createIndex('by_scope', 'scopeKey', { unique: false });
        m.createIndex('by_uid', 'uid', { unique: false });
      }
      if (!db.objectStoreNames.contains('conflicts')) {
        const c = db.createObjectStore('conflicts', { keyPath: 'id' });
        c.createIndex('by_scope', 'scopeKey', { unique: false });
        c.createIndex('by_uid', 'uid', { unique: false });
      }
      if (!db.objectStoreNames.contains('applied_txs')) {
        const a = db.createObjectStore('applied_txs', { keyPath: 'clientTxId' });
        a.createIndex('by_uid', 'uid', { unique: false });
      }
      if (!db.objectStoreNames.contains('messaging_outbox')) {
        const mo = db.createObjectStore('messaging_outbox', { keyPath: 'id' });
        mo.createIndex('by_uid', 'uid', { unique: false });
        mo.createIndex('by_conv', 'conversationOrGroupId', { unique: false });
      }
    };
    req.onblocked = () => {
      finishReject(new Error('IndexedDB open blocked'));
    };
    req.onsuccess = () => {
      if (settled) {
        try {
          req.result.close();
        } catch {
          // Ignore close failures on timed-out handle
        }
        return;
      }
      settled = true;
      window.clearTimeout(timer);
      resolve(req.result);
    };
    req.onerror = () => {
      finishReject(req.error || new Error('Failed to open IndexedDB'));
    };
  });
}

function createIdbDriver(): OfflineDbDriver {
  let dbPromise: Promise<IDBDatabase> | null = null;
  let idbDisabled = false;
  const fallback = createMemoryOfflineDriver();

  const disableIdbForSession = () => {
    idbDisabled = true;
    dbPromise = null;
  };

  const getDb = async (): Promise<IDBDatabase | null> => {
    if (idbDisabled || typeof window === 'undefined' || !('indexedDB' in window)) return null;
    if (!dbPromise) {
      dbPromise = openIndexedDb()
        .then((db) => {
          db.onversionchange = () => {
            dbPromise = null;
            try {
              db.close();
            } catch {
              // Ignore close errors
            }
          };
          db.onclose = () => {
            dbPromise = null;
          };
          return db;
        })
        .catch(() => {
          disableIdbForSession();
          throw new Error('IDB_FALLBACK');
        });
    }
    try {
      return await dbPromise;
    } catch {
      return null;
    }
  };

  const runIdbOrFallback = async <R>(
    exec: (db: IDBDatabase) => Promise<R>,
    fallbackExec: () => Promise<R>,
  ): Promise<R> => {
    const db = await getDb();
    if (!db) return fallbackExec();
    try {
      return await exec(db);
    } catch (err) {
      if (isQuotaError(err)) {
        throw err;
      }
      disableIdbForSession();
      return fallbackExec();
    }
  };

  return {
    async get<T>(store: string, key: string): Promise<T | null> {
      return runIdbOrFallback(
        (db) =>
          new Promise((resolve, reject) => {
            const tx = db.transaction(store, 'readonly');
            const req = tx.objectStore(store).get(key);
            req.onsuccess = () => resolve((req.result as T) ?? null);
            req.onerror = () => reject(req.error);
            tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
          }),
        () => fallback.get<T>(store, key),
      );
    },
    async getAll<T>(store: string): Promise<T[]> {
      return runIdbOrFallback(
        (db) =>
          new Promise((resolve, reject) => {
            const tx = db.transaction(store, 'readonly');
            const req = tx.objectStore(store).getAll();
            req.onsuccess = () => resolve((req.result as T[]) || []);
            req.onerror = () => reject(req.error);
            tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
          }),
        () => fallback.getAll<T>(store),
      );
    },
    async put<T>(store: string, value: T): Promise<void> {
      return runIdbOrFallback(
        (db) =>
          new Promise((resolve, reject) => {
            const tx = db.transaction(store, 'readwrite');
            tx.objectStore(store).put(value);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
          }),
        () => fallback.put<T>(store, value),
      );
    },
    async delete(store: string, key: string): Promise<void> {
      return runIdbOrFallback(
        (db) =>
          new Promise((resolve, reject) => {
            const tx = db.transaction(store, 'readwrite');
            tx.objectStore(store).delete(key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
          }),
        () => fallback.delete(store, key),
      );
    },
    async clearStore(store: string): Promise<void> {
      return runIdbOrFallback(
        (db) =>
          new Promise((resolve, reject) => {
            const tx = db.transaction(store, 'readwrite');
            tx.objectStore(store).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
          }),
        () => fallback.clearStore(store),
      );
    },
  };
}

let activeDriver: OfflineDbDriver = createIdbDriver();

/**
 * Allows automated tests to plug a quota-bounded in-memory IndexedDB driver cleanly.
 */
export function __setOfflineDbDriverForTest(driver: OfflineDbDriver | null) {
  activeDriver = driver || createIdbDriver();
}

function approximateJsonBytes(obj: unknown): number {
  try {
    return JSON.stringify(obj).length * 2;
  } catch {
    return 4096;
  }
}

async function pruneOldNonEssentialCaches(): Promise<void> {
  try {
    const applied = await activeDriver.getAll<AppliedTxRecord>('applied_txs');
    const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
    for (const item of applied) {
      if (item.appliedAtMs < cutoff) {
        await activeDriver.delete('applied_txs', item.clientTxId);
      }
    }

    const snapshots = await activeDriver.getAll<WorkspaceOfflineSnapshot>('cached_snapshots');
    if (snapshots.length > 2) {
      const oldestFirst = [...snapshots].sort((a, b) =>
        (a.cachedAtIso || '').localeCompare(b.cachedAtIso || ''),
      );
      for (const snap of oldestFirst.slice(0, snapshots.length - 1)) {
        await activeDriver.delete('cached_snapshots', snap.scopeKey);
      }
    }
  } catch {
    // Non-fatal cleanup attempt
  }
}

// ---------------------------------------------------------------------------
// Snapshot Read/Write (Strictly Scoped by UID + BusinessId)
// ---------------------------------------------------------------------------

export async function saveWorkspaceSnapshot(params: {
  uid: string;
  businessId: string;
  data: WorkspaceOfflineSnapshot['data'];
  lastVerifiedSyncAtIso?: string;
}): Promise<void> {
  const scopeKey = buildUserBusinessScope(params.uid, params.businessId);
  const nowIso = new Date().toISOString();
  const trimmedData: WorkspaceOfflineSnapshot['data'] = {
    business: params.data.business,
    products: (params.data.products || []).slice(0, 500),
    sales: (params.data.sales || []).slice(0, 400),
    expenses: (params.data.expenses || []).slice(0, 400),
    customers: (params.data.customers || []).slice(0, 500),
    marketplaceOrders: (params.data.marketplaceOrders || []).slice(0, 300),
    shipments: (params.data.shipments || []).slice(0, 300),
    dailyReports: (params.data.dailyReports || []).slice(0, 30),
    weeklyReports: (params.data.weeklyReports || []).slice(0, 24),
    debts: (params.data.debts || []).slice(0, 400),
    debtPayments: (params.data.debtPayments || []).slice(0, 500),
    socialPosts: (params.data.socialPosts || []).slice(0, 40),
    socialProfiles: (params.data.socialProfiles || []).slice(0, 40),
  };

  const snapshot: WorkspaceOfflineSnapshot = {
    scopeKey,
    uid: params.uid,
    businessId: params.businessId,
    cachedAtIso: nowIso,
    lastVerifiedSyncAtIso: params.lastVerifiedSyncAtIso || nowIso,
    approxBytes: approximateJsonBytes(trimmedData),
    data: trimmedData,
  };

  try {
    await activeDriver.put('cached_snapshots', snapshot);
  } catch (err) {
    if (isQuotaError(err) || err instanceof OfflineQuotaExceededError) {
      await pruneOldNonEssentialCaches();
      try {
        await activeDriver.put('cached_snapshots', snapshot);
      } catch {
        // Skip caching full snapshot gracefully when disk is critically full
      }
    }
  }
}

export async function loadWorkspaceSnapshot(
  uid: string,
  businessId: string,
): Promise<WorkspaceOfflineSnapshot | null> {
  if (!uid || !businessId) return null;
  const scopeKey = buildUserBusinessScope(uid, businessId);
  const snap = await activeDriver.get<WorkspaceOfflineSnapshot>('cached_snapshots', scopeKey);
  if (!snap) return null;
  if (!isScopeAuthorized(snap.uid, snap.businessId, uid, businessId)) {
    return null;
  }
  return snap;
}

// ---------------------------------------------------------------------------
// Sync Queue Operations
// ---------------------------------------------------------------------------

export async function listQueuedOperationsForScope(
  uid: string,
  businessId: string,
): Promise<OfflineQueuedOperation[]> {
  if (!uid || !businessId) return [];
  const all = await activeDriver.getAll<OfflineQueuedOperation>('sync_queue');
  return all
    .filter((item) => isScopeAuthorized(item.uid, item.businessId, uid, businessId))
    .sort((a, b) => a.createdAtMs - b.createdAtMs);
}

export async function listAllQueuedOperationsForUser(uid: string): Promise<OfflineQueuedOperation[]> {
  if (!uid) return [];
  const all = await activeDriver.getAll<OfflineQueuedOperation>('sync_queue');
  return all.filter((item) => item.uid === uid).sort((a, b) => a.createdAtMs - b.createdAtMs);
}

export async function enqueueOfflineOperation(
  op: OfflineQueuedOperation,
): Promise<{ queued: boolean; deduplicated: boolean }> {
  const existing = await activeDriver.getAll<OfflineQueuedOperation>('sync_queue');
  const duplicate = existing.find((item) => item.clientTxId === op.clientTxId);
  if (duplicate) {
    return { queued: true, deduplicated: true };
  }
  const applied = await activeDriver.get<AppliedTxRecord>('applied_txs', op.clientTxId);
  if (applied) {
    return { queued: false, deduplicated: true };
  }

  try {
    await activeDriver.put('sync_queue', op);
    return { queued: true, deduplicated: false };
  } catch (err) {
    if (isQuotaError(err) || err instanceof OfflineQuotaExceededError) {
      await pruneOldNonEssentialCaches();
      try {
        await activeDriver.put('sync_queue', op);
        return { queued: true, deduplicated: false };
      } catch {
        throw new OfflineQuotaExceededError();
      }
    }
    throw err;
  }
}

export async function updateQueuedOperation(op: OfflineQueuedOperation): Promise<void> {
  await activeDriver.put('sync_queue', op);
}

export async function removeQueuedOperation(id: string): Promise<void> {
  const existing = await activeDriver.get<OfflineQueuedOperation>('sync_queue', id);
  if (existing?.mediaBlobIds?.length) {
    for (const blobId of existing.mediaBlobIds) {
      await activeDriver.delete('media_blobs', blobId);
    }
  }
  await activeDriver.delete('sync_queue', id);
}

// ---------------------------------------------------------------------------
// Offline Media Blobs (Social Photos/Videos)
// ---------------------------------------------------------------------------

export async function storeOfflineMediaBlob(record: OfflineMediaBlobRecord): Promise<void> {
  if (record.sizeBytes > MAX_MEDIA_BLOB_BYTES) {
    throw new OfflineQuotaExceededError(
      `Media file (${(record.sizeBytes / (1024 * 1024)).toFixed(1)} MB) exceeds the 25 MB offline queue limit.`,
    );
  }

  const usage = await getOfflineStorageUsage(record.uid, record.businessId);
  if (usage.totalBytes + record.sizeBytes > OFFLINE_STORAGE_BUDGET_BYTES) {
    await pruneOldNonEssentialCaches();
    const afterPrune = await getOfflineStorageUsage(record.uid, record.businessId);
    if (afterPrune.totalBytes + record.sizeBytes > OFFLINE_STORAGE_BUDGET_BYTES) {
      throw new OfflineQuotaExceededError(
        'Offline media storage budget (50 MB) reached. Sync existing queued items or free space first.',
      );
    }
  }

  try {
    await activeDriver.put('media_blobs', record);
  } catch (err) {
    if (isQuotaError(err) || err instanceof OfflineQuotaExceededError) {
      await pruneOldNonEssentialCaches();
      try {
        await activeDriver.put('media_blobs', record);
        return;
      } catch {
        throw new OfflineQuotaExceededError();
      }
    }
    throw err;
  }
}

export async function getOfflineMediaBlob(
  blobId: string,
  uid: string,
  businessId: string,
): Promise<OfflineMediaBlobRecord | null> {
  const rec = await activeDriver.get<OfflineMediaBlobRecord>('media_blobs', blobId);
  if (!rec) return null;
  if (!isScopeAuthorized(rec.uid, rec.businessId, uid, businessId)) {
    return null;
  }
  return rec;
}

export async function deleteOfflineMediaBlob(blobId: string): Promise<void> {
  await activeDriver.delete('media_blobs', blobId);
}

// ---------------------------------------------------------------------------
// Conflict Records & Applied Idempotency Registry
// ---------------------------------------------------------------------------

export async function listConflictsForScope(
  uid: string,
  businessId: string,
): Promise<OfflineConflictRecord[]> {
  if (!uid || !businessId) return [];
  const all = await activeDriver.getAll<OfflineConflictRecord>('conflicts');
  return all
    .filter((c) => isScopeAuthorized(c.uid, c.businessId, uid, businessId))
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
}

export async function saveConflictRecord(conflict: OfflineConflictRecord): Promise<void> {
  await activeDriver.put('conflicts', conflict);
}

export async function deleteConflictRecord(conflictId: string): Promise<void> {
  await activeDriver.delete('conflicts', conflictId);
}

export async function markTxApplied(rec: AppliedTxRecord): Promise<void> {
  try {
    await activeDriver.put('applied_txs', rec);
  } catch {
    await pruneOldNonEssentialCaches();
    await activeDriver.put('applied_txs', rec).catch(() => {});
  }
}

export async function isTxAlreadyApplied(clientTxId: string): Promise<boolean> {
  const rec = await activeDriver.get<AppliedTxRecord>('applied_txs', clientTxId);
  return Boolean(rec);
}

export async function getAppliedTxSetForUser(uid: string): Promise<Set<string>> {
  if (!uid) return new Set();
  const all = await activeDriver.getAll<AppliedTxRecord>('applied_txs');
  return new Set(all.filter((r) => r.uid === uid).map((r) => r.clientTxId));
}

// ---------------------------------------------------------------------------
// Storage Usage Telemetry & Logout Session Cleanup
// ---------------------------------------------------------------------------

export async function getOfflineStorageUsage(
  uid: string,
  businessId: string,
): Promise<OfflineStorageUsage> {
  if (!uid || !businessId) {
    return {
      totalBytes: 0,
      snapshotBytes: 0,
      mediaBlobBytes: 0,
      queueCount: 0,
      conflictCount: 0,
      budgetBytes: OFFLINE_STORAGE_BUDGET_BYTES,
    };
  }

  const [snapshots, queue, blobs, conflicts] = await Promise.all([
    activeDriver.getAll<WorkspaceOfflineSnapshot>('cached_snapshots'),
    activeDriver.getAll<OfflineQueuedOperation>('sync_queue'),
    activeDriver.getAll<OfflineMediaBlobRecord>('media_blobs'),
    activeDriver.getAll<OfflineConflictRecord>('conflicts'),
  ]);

  const snapshotBytes = snapshots
    .filter((s) => s.uid === uid)
    .reduce((sum, s) => sum + (s.approxBytes || 0), 0);
  const mediaBlobBytes = blobs
    .filter((b) => b.uid === uid)
    .reduce((sum, b) => sum + (b.sizeBytes || 0), 0);
  const scopedQueue = queue.filter((q) => isScopeAuthorized(q.uid, q.businessId, uid, businessId));
  const scopedConflicts = conflicts.filter((c) =>
    isScopeAuthorized(c.uid, c.businessId, uid, businessId),
  );

  return {
    totalBytes: snapshotBytes + mediaBlobBytes + scopedQueue.length * 1024,
    snapshotBytes,
    mediaBlobBytes,
    queueCount: scopedQueue.length,
    conflictCount: scopedConflicts.length,
    budgetBytes: OFFLINE_STORAGE_BUDGET_BYTES,
  };
}

/**
 * Clears readable cached PII snapshots immediately on user sign-out.
 * Optional `includePendingQueues` performs a full device wipe if requested by user/kiosk.
 */
export async function clearOfflineSessionCacheOnSignOut(
  uid: string,
  options: { includePendingQueues?: boolean } = {},
): Promise<void> {
  if (!uid) return;
  const snapshots = await activeDriver.getAll<WorkspaceOfflineSnapshot>('cached_snapshots');
  for (const s of snapshots) {
    if (s.uid === uid) {
      await activeDriver.delete('cached_snapshots', s.scopeKey);
    }
  }

  if (options.includePendingQueues) {
    const [queue, blobs, conflicts, applied, outbox] = await Promise.all([
      activeDriver.getAll<OfflineQueuedOperation>('sync_queue'),
      activeDriver.getAll<OfflineMediaBlobRecord>('media_blobs'),
      activeDriver.getAll<OfflineConflictRecord>('conflicts'),
      activeDriver.getAll<AppliedTxRecord>('applied_txs'),
      activeDriver.getAll<MessagingOutboxItem>('messaging_outbox'),
    ]);
    for (const q of queue) {
      if (q.uid === uid) await activeDriver.delete('sync_queue', q.id);
    }
    for (const b of blobs) {
      if (b.uid === uid) await activeDriver.delete('media_blobs', b.id);
    }
    for (const c of conflicts) {
      if (c.uid === uid) await activeDriver.delete('conflicts', c.id);
    }
    for (const a of applied) {
      if (a.uid === uid) await activeDriver.delete('applied_txs', a.clientTxId);
    }
    for (const m of outbox) {
      if (m.uid === uid) await activeDriver.delete('messaging_outbox', m.id);
    }
  }
}

// ---------------------------------------------------------------------------
// Offline Messaging Outbox (IndexedDB Cache + Auto-Sync Queue)
// ---------------------------------------------------------------------------

export async function getMessagingOutboxItem(id: string): Promise<MessagingOutboxItem | null> {
  if (!id) return null;
  return activeDriver.get<MessagingOutboxItem>('messaging_outbox', id);
}

export async function enqueueMessagingOutboxItem(
  item: MessagingOutboxItem,
): Promise<{ queued: boolean; deduplicated: boolean }> {
  const existingById = await activeDriver.get<MessagingOutboxItem>('messaging_outbox', item.id);
  if (existingById) {
    return { queued: true, deduplicated: true };
  }
  const all = await activeDriver.getAll<MessagingOutboxItem>('messaging_outbox');
  const duplicateByClientId = all.find(
    (cur) => cur.uid === item.uid && cur.clientMessageId === item.clientMessageId,
  );
  if (duplicateByClientId) {
    return { queued: true, deduplicated: true };
  }

  const normalized: MessagingOutboxItem = {
    ...item,
    nextRetryAtMs: item.nextRetryAtMs ?? item.createdAtMs,
    updatedAtMs: item.updatedAtMs ?? item.createdAtMs,
  };

  try {
    await activeDriver.put('messaging_outbox', normalized);
    return { queued: true, deduplicated: false };
  } catch (err) {
    if (isQuotaError(err) || err instanceof OfflineQuotaExceededError) {
      await pruneOldNonEssentialCaches();
      try {
        await activeDriver.put('messaging_outbox', normalized);
        return { queued: true, deduplicated: false };
      } catch {
        throw new OfflineQuotaExceededError();
      }
    }
    throw err;
  }
}

export async function listMessagingOutboxForUser(uid: string): Promise<MessagingOutboxItem[]> {
  if (!uid) return [];
  const all = await activeDriver.getAll<MessagingOutboxItem>('messaging_outbox');
  return all.filter((item) => item.uid === uid).sort((a, b) => a.createdAtMs - b.createdAtMs);
}

export async function listMessagingOutboxForThread(
  uid: string,
  conversationOrGroupId: string,
): Promise<MessagingOutboxItem[]> {
  if (!uid || !conversationOrGroupId) return [];
  const all = await listMessagingOutboxForUser(uid);
  return all.filter((item) => item.conversationOrGroupId === conversationOrGroupId);
}

export async function updateMessagingOutboxItem(item: MessagingOutboxItem): Promise<void> {
  await activeDriver.put('messaging_outbox', {
    ...item,
    updatedAtMs: Date.now(),
  });
}

export async function resetStaleSyncingMessagingOutbox(uid: string): Promise<number> {
  if (!uid) return 0;
  const items = await listMessagingOutboxForUser(uid);
  let resetCount = 0;
  for (const item of items) {
    if (item.status === 'syncing') {
      await activeDriver.put('messaging_outbox', {
        ...item,
        status: 'pending',
        updatedAtMs: Date.now(),
      });
      resetCount += 1;
    }
  }
  return resetCount;
}

export async function markAllRetryableOutboxPending(uid: string): Promise<number> {
  if (!uid) return 0;
  const items = await listMessagingOutboxForUser(uid);
  let resetCount = 0;
  const nowMs = Date.now();
  for (const item of items) {
    if (item.permanentFailure) continue;
    if (item.status === 'failed' || item.status === 'syncing') {
      await activeDriver.put('messaging_outbox', {
        ...item,
        status: 'pending',
        nextRetryAtMs: nowMs,
        updatedAtMs: nowMs,
      });
      resetCount += 1;
    }
  }
  return resetCount;
}

export async function retryMessagingOutboxItem(id: string, uid: string): Promise<boolean> {
  const existing = await activeDriver.get<MessagingOutboxItem>('messaging_outbox', id);
  if (!existing || existing.uid !== uid) return false;
  const nowMs = Date.now();
  await activeDriver.put('messaging_outbox', {
    ...existing,
    status: 'pending',
    attemptCount: 0,
    nextRetryAtMs: nowMs,
    permanentFailure: false,
    lastError: undefined,
    updatedAtMs: nowMs,
  });
  return true;
}

export async function removeMessagingOutboxItem(id: string): Promise<void> {
  const existing = await activeDriver.get<MessagingOutboxItem>('messaging_outbox', id);
  if (existing?.mediaBlobId) {
    await activeDriver.delete('media_blobs', existing.mediaBlobId);
  }
  await activeDriver.delete('messaging_outbox', id);
}
