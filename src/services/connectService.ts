import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { sanitizePublicText, isSafeHttpUrl, toEpochMs } from '../../shared/nexoraSocialEngine';
import type { ConnectRequestRecord } from '../types/domain';
import { emitSocialNotification } from './nexoraSocialService';

export type ConnectionRelationshipState =
  | 'none'
  | 'outgoing_pending'
  | 'incoming_pending'
  | 'connected'
  | 'declined';

export function buildConnectPairId(uidA: string, uidB: string): string {
  const a = String(uidA || '').trim();
  const b = String(uidB || '').trim();
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

export function resolveConnectionRelationship(
  requests: ConnectRequestRecord[],
  myUid: string,
  targetUid: string,
): { state: ConnectionRelationshipState; request?: ConnectRequestRecord } {
  if (!myUid || !targetUid || myUid === targetUid) {
    return { state: 'none' };
  }
  const pairId = buildConnectPairId(myUid, targetUid);
  const match = requests.find(
    (r) =>
      r.id === pairId ||
      ((r.requesterUid === myUid && r.recipientUid === targetUid) ||
        (r.requesterUid === targetUid && r.recipientUid === myUid)),
  );
  if (!match) return { state: 'none' };
  if (match.status === 'accepted') return { state: 'connected', request: match };
  if (match.status === 'declined') return { state: 'declined', request: match };
  return {
    state: match.requesterUid === myUid ? 'outgoing_pending' : 'incoming_pending',
    request: match,
  };
}

export async function sendConnectRequest(params: {
  requesterUid: string;
  requesterName: string;
  requesterPhotoUrl?: string;
  requesterBusinessName?: string;
  recipientUid: string;
  recipientName: string;
  recipientPhotoUrl?: string;
  recipientBusinessName?: string;
  note?: string;
}): Promise<ConnectRequestRecord> {
  if (!params.requesterUid || !params.recipientUid) {
    throw new Error('Both requester and recipient accounts are required.');
  }
  if (params.requesterUid === params.recipientUid) {
    throw new Error('You cannot send a connection request to yourself.');
  }

  const pairId = buildConnectPairId(params.requesterUid, params.recipientUid);
  const pairRef = doc(db, 'connect_requests', pairId);
  const participants =
    params.requesterUid < params.recipientUid
      ? [params.requesterUid, params.recipientUid]
      : [params.recipientUid, params.requesterUid];

  const payload: Record<string, unknown> = {
    id: pairId,
    participantUids: participants,
    requesterUid: params.requesterUid,
    requesterName: sanitizePublicText(params.requesterName, 100) || 'Member',
    ...(isSafeHttpUrl(params.requesterPhotoUrl)
      ? { requesterPhotoUrl: params.requesterPhotoUrl!.trim() }
      : {}),
    ...(params.requesterBusinessName
      ? { requesterBusinessName: sanitizePublicText(params.requesterBusinessName, 120) }
      : {}),
    recipientUid: params.recipientUid,
    recipientName: sanitizePublicText(params.recipientName, 100) || 'Member',
    ...(isSafeHttpUrl(params.recipientPhotoUrl)
      ? { recipientPhotoUrl: params.recipientPhotoUrl!.trim() }
      : {}),
    ...(params.recipientBusinessName
      ? { recipientBusinessName: sanitizePublicText(params.recipientBusinessName, 120) }
      : {}),
    status: 'pending' as const,
    ...(params.note ? { note: sanitizePublicText(params.note, 280) } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    let shouldNotify = false;
    let finalRecord: ConnectRequestRecord | null = null;

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(pairRef);
      if (snap.exists()) {
        const existing = snap.data() as ConnectRequestRecord;
        if (existing.status === 'accepted') {
          finalRecord = existing;
          return;
        }
        if (existing.status === 'pending') {
          // If the other person already requested us, auto-accept symmetrically!
          if (existing.requesterUid === params.recipientUid && existing.recipientUid === params.requesterUid) {
            tx.update(pairRef, {
              status: 'accepted',
              updatedAt: serverTimestamp(),
            });
            finalRecord = { ...existing, status: 'accepted' };
            return;
          }
          finalRecord = existing;
          return;
        }
        // Re-sending after decline: update cleanly
        tx.set(pairRef, payload);
        shouldNotify = true;
        finalRecord = payload as unknown as ConnectRequestRecord;
        return;
      }

      tx.set(pairRef, payload);
      shouldNotify = true;
      finalRecord = payload as unknown as ConnectRequestRecord;
    });

    if (shouldNotify) {
      void emitSocialNotification({
        recipientUid: params.recipientUid,
        actorUid: params.requesterUid,
        actorName: params.requesterName,
        type: 'connect_request',
        preview: params.requesterBusinessName
          ? `${params.requesterName} (${params.requesterBusinessName})`
          : params.requesterName,
      });
    }

    return (
      finalRecord || {
        ...(payload as unknown as ConnectRequestRecord),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `connect_requests/${pairId}`);
  }
}

export async function acceptConnectRequest(params: {
  requestId: string;
  responderUid: string;
  responderName: string;
  responderBusinessName?: string;
}): Promise<void> {
  if (!params.requestId || !params.responderUid) return;
  const pairRef = doc(db, 'connect_requests', params.requestId);
  try {
    let requesterUid = '';
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(pairRef);
      if (!snap.exists()) {
        throw new Error('Connection request was not found.');
      }
      const existing = snap.data() as ConnectRequestRecord;
      if (existing.recipientUid !== params.responderUid) {
        throw new Error('Only the recipient can accept this connection request.');
      }
      requesterUid = existing.requesterUid;
      if (existing.status === 'accepted') return;
      tx.update(pairRef, {
        status: 'accepted',
        updatedAt: serverTimestamp(),
      });
    });

    if (requesterUid && requesterUid !== params.responderUid) {
      void emitSocialNotification({
        recipientUid: requesterUid,
        actorUid: params.responderUid,
        actorName: params.responderName,
        type: 'connect_accepted',
        preview: params.responderBusinessName
          ? `${params.responderName} (${params.responderBusinessName})`
          : params.responderName,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `connect_requests/${params.requestId}`);
  }
}

export async function declineConnectRequest(params: {
  requestId: string;
  responderUid: string;
}): Promise<void> {
  if (!params.requestId || !params.responderUid) return;
  const pairRef = doc(db, 'connect_requests', params.requestId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(pairRef);
      if (!snap.exists()) return;
      const existing = snap.data() as ConnectRequestRecord;
      if (existing.recipientUid !== params.responderUid) {
        throw new Error('Only the recipient can decline this connection request.');
      }
      tx.update(pairRef, {
        status: 'declined',
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `connect_requests/${params.requestId}`);
  }
}

export async function removeConnectionOrCancelRequest(requestId: string): Promise<void> {
  if (!requestId) return;
  try {
    await deleteDoc(doc(db, 'connect_requests', requestId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `connect_requests/${requestId}`);
  }
}

export function subscribeMyConnectRequests(
  uid: string,
  callback: (requests: ConnectRequestRecord[]) => void,
): Unsubscribe {
  if (!uid) {
    callback([]);
    return () => undefined;
  }
  const q = query(
    collection(db, 'connect_requests'),
    where('participantUids', 'array-contains', uid),
    limit(150),
  );
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((d) => ({ ...(d.data() as ConnectRequestRecord), id: d.id }))
        .sort((a, b) => toEpochMs(b.updatedAt || b.createdAt) - toEpochMs(a.updatedAt || a.createdAt));
      callback(rows);
    },
    () => {
      callback([]);
    },
  );
}
