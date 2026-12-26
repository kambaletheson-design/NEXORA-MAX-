import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteField,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  buildLocationRequestId,
  sanitizeAreaLabel,
  type LocationShareRequestRecord,
  type NearbyGpsSource,
  type NearbyLiveLocationRecord,
  type NearbyPresenceRecord,
} from '../../shared/nearbyEngine';

export function detectClientGpsSource(): NearbyGpsSource {
  if (typeof window === 'undefined') return 'browser';
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone ? 'pwa' : 'browser';
}

export function subscribeMyNearbyPresence(
  uid: string,
  onUpdate: (record: NearbyPresenceRecord | null) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  return onSnapshot(
    doc(db, 'nearby_presence', uid),
    (snap) => {
      onUpdate(snap.exists() ? (snap.data() as NearbyPresenceRecord) : null);
    },
    (err) => onError?.(err),
  );
}

export function subscribeOptedInNearbyUsers(
  myUid: string,
  onUpdate: (users: NearbyPresenceRecord[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'nearby_presence'),
    where('visibilityEnabled', '==', true),
    where('consentGranted', '==', true),
    limit(60),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as NearbyPresenceRecord)
        .filter((u) => u.ownerUid !== myUid && u.visibilityEnabled && u.consentGranted)
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
      onUpdate(list);
    },
    (err) => onError?.(err),
  );
}

export function subscribeAuthorizedNearbyLiveLocations(
  myUid: string,
  onUpdate: (locations: NearbyLiveLocationRecord[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'nearby_live_locations'),
    where('isActive', '==', true),
    where('approvedViewerUids', 'array-contains', myUid),
    limit(50),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as NearbyLiveLocationRecord)
        .filter((loc) => loc.isActive && loc.spoofCheck !== 'flagged' && loc.ownerUid !== myUid);
      onUpdate(list);
    },
    (err) => onError?.(err),
  );
}

export function subscribeIncomingShareRequests(
  myUid: string,
  onUpdate: (reqs: LocationShareRequestRecord[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'location_share_requests'),
    where('targetUid', '==', myUid),
    limit(50),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as LocationShareRequestRecord)
        .sort((a, b) => (b.updatedAtIso || '').localeCompare(a.updatedAtIso || ''));
      onUpdate(list);
    },
    (err) => onError?.(err),
  );
}

export function subscribeOutgoingShareRequests(
  myUid: string,
  onUpdate: (reqs: LocationShareRequestRecord[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'location_share_requests'),
    where('requesterUid', '==', myUid),
    limit(50),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as LocationShareRequestRecord)
        .sort((a, b) => (b.updatedAtIso || '').localeCompare(a.updatedAtIso || ''));
      onUpdate(list);
    },
    (err) => onError?.(err),
  );
}

export async function saveNearbyVisibilitySettings(params: {
  ownerUid: string;
  displayName: string;
  visibilityEnabled: boolean;
  consentGranted: boolean;
  areaLabel?: string;
  coarseLocation?: { coarseLat: number; coarseLng: number } | null;
  existingApprovedUids?: string[];
  gpsSource?: NearbyGpsSource;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const safeName = params.displayName.trim().slice(0, 80) || 'NEXORA User';
  const safeArea = sanitizeAreaLabel(params.areaLabel);
  const enabled = params.visibilityEnabled && params.consentGranted;
  await setDoc(doc(db, 'nearby_presence', params.ownerUid), {
    ownerUid: params.ownerUid,
    displayName: safeName,
    visibilityEnabled: enabled,
    consentGranted: params.consentGranted,
    areaLabel: safeArea,
    ...(enabled && params.coarseLocation
      ? {
          coarseLat: params.coarseLocation.coarseLat,
          coarseLng: params.coarseLocation.coarseLng,
        }
      : {}),
    approvedViewerUids: (params.existingApprovedUids || []).slice(0, 50),
    gpsSource: params.gpsSource || detectClientGpsSource(),
    status: enabled ? 'active' : 'paused',
    updatedAtIso: nowIso,
    updatedAt: serverTimestamp(),
  });
}

export async function publishNearbyLiveLocation(params: {
  ownerUid: string;
  displayName: string;
  lat: number;
  lng: number;
  accuracyMeters: number;
  speedKmh?: number;
  headingDeg?: number;
  gpsSource?: NearbyGpsSource;
  approvedViewerUids: string[];
  isActive: boolean;
  spoofCheck: 'ok' | 'flagged';
}): Promise<void> {
  const nowIso = new Date().toISOString();
  await setDoc(doc(db, 'nearby_live_locations', params.ownerUid), {
    ownerUid: params.ownerUid,
    displayName: params.displayName.trim().slice(0, 80) || 'NEXORA User',
    lat: Number(params.lat.toFixed(6)),
    lng: Number(params.lng.toFixed(6)),
    accuracyMeters: Math.max(0, Math.min(5000, Math.round(params.accuracyMeters))),
    speedKmh:
      typeof params.speedKmh === 'number' && Number.isFinite(params.speedKmh)
        ? Math.max(0, Math.round(params.speedKmh))
        : 0,
    headingDeg:
      typeof params.headingDeg === 'number' && Number.isFinite(params.headingDeg)
        ? Math.round(params.headingDeg)
        : 0,
    timestampIso: nowIso,
    gpsSource: params.gpsSource || detectClientGpsSource(),
    isActive: params.isActive,
    spoofCheck: params.spoofCheck,
    approvedViewerUids: params.approvedViewerUids.slice(0, 50),
    updatedAt: serverTimestamp(),
  });
}

export async function stopNearbySharingImmediately(params: {
  ownerUid: string;
  displayName: string;
  hasLiveDoc: boolean;
  revokeAllViewers?: boolean;
  areaLabel?: string;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  const presenceRef = doc(db, 'nearby_presence', params.ownerUid);
  batch.set(
    presenceRef,
    {
      ownerUid: params.ownerUid,
      displayName: params.displayName.trim().slice(0, 80) || 'NEXORA User',
      visibilityEnabled: false,
      consentGranted: false,
      areaLabel: sanitizeAreaLabel(params.areaLabel),
      coarseLat: deleteField(),
      coarseLng: deleteField(),
      ...(params.revokeAllViewers ? { approvedViewerUids: [] } : {}),
      gpsSource: detectClientGpsSource(),
      status: params.revokeAllViewers ? 'revoked' : 'paused',
      updatedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  if (params.hasLiveDoc) {
    batch.update(doc(db, 'nearby_live_locations', params.ownerUid), {
      isActive: false,
      ...(params.revokeAllViewers ? { approvedViewerUids: [] } : {}),
      timestampIso: nowIso,
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
}

export async function sendLocationShareRequest(params: {
  requesterUid: string;
  requesterName: string;
  targetUid: string;
  targetName: string;
  note?: string;
  existingStatus?: LocationShareRequestRecord['status'];
}): Promise<void> {
  const id = buildLocationRequestId(params.requesterUid, params.targetUid);
  const nowIso = new Date().toISOString();
  const ref = doc(db, 'location_share_requests', id);

  if (params.existingStatus === 'declined' || params.existingStatus === 'revoked') {
    await updateDoc(ref, {
      status: 'pending',
      note: (params.note || '').trim().slice(0, 160),
      updatedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    });
    return;
  }

  await setDoc(ref, {
    id,
    requesterUid: params.requesterUid,
    requesterName: params.requesterName.trim().slice(0, 80) || 'NEXORA User',
    targetUid: params.targetUid,
    targetName: params.targetName.trim().slice(0, 80) || 'NEXORA User',
    note: (params.note || '').trim().slice(0, 160),
    status: 'pending',
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function respondToLocationShareRequest(params: {
  request: LocationShareRequestRecord;
  decision: 'accepted' | 'declined' | 'revoked';
  myDisplayName: string;
  hasLiveDoc: boolean;
  visibilityEnabled: boolean;
  consentGranted: boolean;
  areaLabel?: string;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  const reqRef = doc(db, 'location_share_requests', params.request.id);
  const presenceRef = doc(db, 'nearby_presence', params.request.targetUid);

  batch.update(reqRef, {
    status: params.decision,
    updatedAtIso: nowIso,
    updatedAt: serverTimestamp(),
  });

  if (params.decision === 'accepted') {
    batch.set(
      presenceRef,
      {
        ownerUid: params.request.targetUid,
        displayName: params.myDisplayName.trim().slice(0, 80) || 'NEXORA User',
        visibilityEnabled: params.visibilityEnabled,
        consentGranted: params.consentGranted,
        areaLabel: sanitizeAreaLabel(params.areaLabel),
        approvedViewerUids: arrayUnion(params.request.requesterUid),
        gpsSource: detectClientGpsSource(),
        status: params.visibilityEnabled && params.consentGranted ? 'active' : 'paused',
        updatedAtIso: nowIso,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    if (params.hasLiveDoc) {
      batch.update(doc(db, 'nearby_live_locations', params.request.targetUid), {
        approvedViewerUids: arrayUnion(params.request.requesterUid),
        updatedAt: serverTimestamp(),
      });
    }
  } else {
    batch.set(
      presenceRef,
      {
        ownerUid: params.request.targetUid,
        approvedViewerUids: arrayRemove(params.request.requesterUid),
        updatedAtIso: nowIso,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    if (params.hasLiveDoc) {
      batch.update(doc(db, 'nearby_live_locations', params.request.targetUid), {
        approvedViewerUids: arrayRemove(params.request.requesterUid),
        updatedAt: serverTimestamp(),
      });
    }
  }

  await batch.commit();
}

export async function revokeViewerFromNearbySharing(params: {
  ownerUid: string;
  viewerUid: string;
  hasLiveDoc: boolean;
  requestId?: string;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.set(
    doc(db, 'nearby_presence', params.ownerUid),
    {
      ownerUid: params.ownerUid,
      approvedViewerUids: arrayRemove(params.viewerUid),
      updatedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
  if (params.hasLiveDoc) {
    batch.update(doc(db, 'nearby_live_locations', params.ownerUid), {
      approvedViewerUids: arrayRemove(params.viewerUid),
      updatedAt: serverTimestamp(),
    });
  }
  if (params.requestId) {
    batch.update(doc(db, 'location_share_requests', params.requestId), {
      status: 'revoked',
      updatedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
}

export async function cancelOutgoingLocationRequest(requestId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  await updateDoc(doc(db, 'location_share_requests', requestId), {
    status: 'revoked',
    updatedAtIso: nowIso,
    updatedAt: serverTimestamp(),
  });
}


