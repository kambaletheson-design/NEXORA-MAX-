import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import {
  buildInstantEventNotification,
  getLocalClockParts,
  type InstantEventPayloadInput,
} from '../../shared/automatedNotificationsEngine';

const OFFLINE_QUEUE_KEY = 'nexora_pending_instant_push_events_v1';
const MAX_OFFLINE_QUEUE = 50;

export interface EmitInstantEventParams extends InstantEventPayloadInput {
  ownerId: string;
}

export interface EmitInstantEventResult {
  ok: boolean;
  notificationId: string;
  pushStatus:
    | 'sent'
    | 'partial'
    | 'failed'
    | 'duplicate'
    | 'disabled'
    | 'quiet_hours'
    | 'push_disabled'
    | 'no_devices'
    | 'server_unconfigured'
    | 'queued_offline';
}

function readOfflineQueue(): EmitInstantEventParams[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as EmitInstantEventParams[]) : [];
  } catch {
    return [];
  }
}

function writeOfflineQueue(items: EmitInstantEventParams[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items.slice(-MAX_OFFLINE_QUEUE)));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function enqueueOfflineEvent(params: EmitInstantEventParams, notificationId: string): void {
  const existing = readOfflineQueue();
  const hasSame = existing.some((item) => {
    const built = buildInstantEventNotification(item);
    return built.id === notificationId;
  });
  if (!hasSame) {
    existing.push(params);
    writeOfflineQueue(existing);
  }
}

async function dispatchServerEvent(
  params: EmitInstantEventParams,
): Promise<{ ok: boolean; pushStatus: EmitInstantEventResult['pushStatus'] }> {
  const user = auth.currentUser;
  if (!user) return { ok: false, pushStatus: 'failed' };
  const token = await user.getIdToken();
  const res = await fetch('/api/notifications/event', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      businessId: params.businessId,
      businessName: params.businessName,
      eventType: params.eventType,
      entityId: params.entityId,
      dedupeKey: params.dedupeKey,
      language: params.language,
      currency: params.currency,
      amount: params.amount,
      customerName: params.customerName,
      productName: params.productName,
      quantity: params.quantity,
      minStockLevel: params.minStockLevel,
      orderNumber: params.orderNumber,
      trackingCode: params.trackingCode,
      statusLabel: params.statusLabel,
      dueDate: params.dueDate,
      detail: params.detail,
      route: params.route,
    }),
  });
  if (!res.ok) return { ok: false, pushStatus: 'failed' };
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    pushStatus?: EmitInstantEventResult['pushStatus'];
  };
  return {
    ok: Boolean(json.ok),
    pushStatus: json.pushStatus || 'failed',
  };
}

/**
 * Emits an authentic, idempotent instant business notification:
 * 1) Persists the in-app notification in Firestore (works offline via SDK cache).
 * 2) Triggers server-side FCM push via POST /api/notifications/event.
 * 3) If offline or network fails transiently, queues the push request to replay on reconnect.
 */
export async function emitInstantBusinessEvent(
  params: EmitInstantEventParams,
): Promise<EmitInstantEventResult> {
  const built = buildInstantEventNotification(params);
  const clock = getLocalClockParts(new Date());

  // Best-effort client-side in-app persistence (idempotent doc ID)
  try {
    const ref = doc(db, 'business_notifications', built.id);
    await setDoc(
      ref,
      {
        id: built.id,
        ownerId: params.ownerId,
        businessId: params.businessId,
        businessName: params.businessName.slice(0, 120),
        reportId: `evt_${clock.dateKey.replace(/-/g, '')}`,
        reportDate: clock.dateKey,
        category: built.category,
        severity: built.severity,
        priority: built.priority,
        status: 'active',
        title: built.title,
        message: built.message,
        route: built.route,
        fingerprint: built.fingerprint,
        isRead: false,
        pushDelivered: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch {
    // Server route will also persist using Admin credentials if online
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    enqueueOfflineEvent(params, built.id);
    return { ok: true, notificationId: built.id, pushStatus: 'queued_offline' };
  }

  try {
    const out = await dispatchServerEvent(params);
    if (!out.ok) {
      enqueueOfflineEvent(params, built.id);
      return { ok: false, notificationId: built.id, pushStatus: 'queued_offline' };
    }
    return { ok: true, notificationId: built.id, pushStatus: out.pushStatus };
  } catch {
    enqueueOfflineEvent(params, built.id);
    return { ok: true, notificationId: built.id, pushStatus: 'queued_offline' };
  }
}

export async function flushQueuedInstantPushEvents(): Promise<{
  attempted: number;
  flushed: number;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { attempted: 0, flushed: 0 };
  }
  const items = readOfflineQueue();
  if (items.length === 0) return { attempted: 0, flushed: 0 };

  const remaining: EmitInstantEventParams[] = [];
  let flushed = 0;

  for (const item of items) {
    try {
      const out = await dispatchServerEvent(item);
      if (out.ok) {
        flushed += 1;
      } else {
        remaining.push(item);
      }
    } catch {
      remaining.push(item);
    }
  }

  writeOfflineQueue(remaining);
  return { attempted: items.length, flushed };
}

let listenerRegistered = false;
export function registerInstantPushReconnectListener(): void {
  if (listenerRegistered || typeof window === 'undefined') return;
  listenerRegistered = true;
  window.addEventListener('online', () => {
    void flushQueuedInstantPushEvents();
  });
}
