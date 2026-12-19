import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  DEFAULT_EAC_HUBS,
  type CustomLocationOverride,
  type LogisticsHubCandidate,
} from '../../shared/eastAfricaLocations';
import { db } from '../lib/firebase';
import type {
  AuthorizedTransportCompanyRecord,
  CustomLocationRecord,
  DeliveryScopeTypeRef,
  LogisticsHubRecord,
  LogisticsHubType,
  Shipment,
} from '../types/domain';

function makeSafeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

// ---------------------------------------------------------------------------
// Global Logistics Hubs (Optional EAC Coordination Points)
// ---------------------------------------------------------------------------

export function subscribeLogisticsHubs(
  options: { includeInactive?: boolean } = {},
  onData: (hubs: LogisticsHubRecord[]) => void,
): Unsubscribe {
  const q = options.includeInactive
    ? query(collection(db, 'logistics_hubs'), limit(200))
    : query(collection(db, 'logistics_hubs'), where('active', '==', true), limit(200));

  return onSnapshot(
    q,
    (snap) => {
      const docs = snap.docs.map((d) => d.data() as LogisticsHubRecord);
      onData(docs.sort((a, b) => a.countryCode.localeCompare(b.countryCode) || a.name.localeCompare(b.name)));
    },
    (err) => {
      console.warn('logistics_hubs subscription warning:', err);
      onData([]);
    },
  );
}

export function mergeHubsWithDefaults(firestoreHubs: LogisticsHubRecord[]): LogisticsHubCandidate[] {
  const map = new Map<string, LogisticsHubCandidate>();
  for (const h of DEFAULT_EAC_HUBS) {
    map.set(h.code.toUpperCase(), h);
  }
  for (const fh of firestoreHubs) {
    map.set(fh.code.toUpperCase(), {
      id: fh.id,
      name: fh.name,
      code: fh.code,
      countryCode: fh.countryCode,
      countryName: fh.countryName,
      region: fh.region,
      district: fh.district,
      city: fh.city,
      address: fh.address,
      hubType: fh.hubType,
      active: fh.active,
      lat: fh.lat,
      lng: fh.lng,
      supportedCorridors: fh.supportedCorridors,
    });
  }
  return Array.from(map.values());
}

export async function saveLogisticsHubAdmin(params: {
  existing?: LogisticsHubRecord;
  name: string;
  code: string;
  countryCode: string;
  countryName: string;
  region: string;
  district?: string;
  city: string;
  address?: string;
  hubType: LogisticsHubType;
  supportedCorridors?: string[];
  lat?: number;
  lng?: number;
  phone?: string;
  active: boolean;
  actorUid: string;
}): Promise<string> {
  const id = params.existing?.id || makeSafeDocId('hub');
  const payload: Record<string, unknown> = {
    id,
    name: params.name.trim().slice(0, 120),
    code: params.code.trim().toUpperCase().slice(0, 24),
    countryCode: params.countryCode.trim().toUpperCase().slice(0, 2),
    countryName: params.countryName.trim().slice(0, 80),
    region: params.region.trim().slice(0, 100),
    city: params.city.trim().slice(0, 100),
    hubType: params.hubType,
    active: Boolean(params.active),
    createdBy: params.existing?.createdBy || params.actorUid,
    createdAt: params.existing?.createdAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.district?.trim()) payload.district = params.district.trim().slice(0, 100);
  if (params.address?.trim()) payload.address = params.address.trim().slice(0, 200);
  if (params.phone?.trim()) payload.phone = params.phone.trim().slice(0, 40);
  if (Array.isArray(params.supportedCorridors) && params.supportedCorridors.length > 0) {
    payload.supportedCorridors = params.supportedCorridors
      .map((c) => c.trim().toUpperCase().slice(0, 2))
      .filter((c) => c.length === 2)
      .slice(0, 25);
  }
  if (typeof params.lat === 'number' && Number.isFinite(params.lat) && params.lat >= -90 && params.lat <= 90) {
    payload.lat = Number(params.lat.toFixed(6));
  }
  if (typeof params.lng === 'number' && Number.isFinite(params.lng) && params.lng >= -180 && params.lng <= 180) {
    payload.lng = Number(params.lng.toFixed(6));
  }
  await setDoc(doc(db, 'logistics_hubs', id), payload, { merge: true });
  return id;
}

export async function deleteLogisticsHubAdmin(hubId: string): Promise<void> {
  await deleteDoc(doc(db, 'logistics_hubs', hubId));
}

export async function seedDefaultEacHubsAdmin(actorUid: string): Promise<number> {
  let count = 0;
  for (const h of DEFAULT_EAC_HUBS) {
    await setDoc(
      doc(db, 'logistics_hubs', h.id),
      {
        id: h.id,
        name: h.name,
        code: h.code,
        countryCode: h.countryCode,
        countryName: h.countryName,
        region: h.region,
        ...(h.district ? { district: h.district } : {}),
        city: h.city,
        hubType: h.hubType,
        ...(h.supportedCorridors ? { supportedCorridors: h.supportedCorridors } : {}),
        ...(typeof h.lat === 'number' ? { lat: h.lat } : {}),
        ...(typeof h.lng === 'number' ? { lng: h.lng } : {}),
        active: true,
        createdBy: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    count += 1;
  }
  return count;
}

// ---------------------------------------------------------------------------
// Global Custom Location Overrides (Admin-Added Missing Regions/Cities/Countries)
// ---------------------------------------------------------------------------

export function subscribeLocationOverrides(
  options: { includeInactive?: boolean } = {},
  onData: (entries: CustomLocationRecord[]) => void,
): Unsubscribe {
  const q = options.includeInactive
    ? query(collection(db, 'location_overrides'), limit(300))
    : query(collection(db, 'location_overrides'), where('active', '==', true), limit(300));

  return onSnapshot(
    q,
    (snap) => {
      const docs = snap.docs.map((d) => d.data() as CustomLocationRecord);
      onData(
        docs.sort((a, b) => a.countryCode.localeCompare(b.countryCode) || a.region.localeCompare(b.region)),
      );
    },
    (err) => {
      console.warn('location_overrides subscription warning:', err);
      onData([]);
    },
  );
}

export function toLocationOverrideEngineList(rows: CustomLocationRecord[]): CustomLocationOverride[] {
  return rows.map((r) => ({
    id: r.id,
    countryCode: r.countryCode,
    countryName: r.countryName,
    region: r.region,
    district: r.district,
    city: r.city,
    ward: r.ward,
    lat: r.lat,
    lng: r.lng,
    active: r.active,
  }));
}

export async function saveLocationOverrideAdmin(params: {
  existing?: CustomLocationRecord;
  countryCode: string;
  countryName?: string;
  region: string;
  district?: string;
  city?: string;
  ward?: string;
  lat?: number;
  lng?: number;
  active: boolean;
  actorUid: string;
}): Promise<string> {
  const id = params.existing?.id || makeSafeDocId('loc');
  const payload: Record<string, unknown> = {
    id,
    countryCode: params.countryCode.trim().toUpperCase().slice(0, 2),
    region: params.region.trim().slice(0, 100),
    active: Boolean(params.active),
    createdBy: params.existing?.createdBy || params.actorUid,
    createdAt: params.existing?.createdAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.countryName?.trim()) payload.countryName = params.countryName.trim().slice(0, 80);
  if (params.district?.trim()) payload.district = params.district.trim().slice(0, 100);
  if (params.city?.trim()) payload.city = params.city.trim().slice(0, 100);
  if (params.ward?.trim()) payload.ward = params.ward.trim().slice(0, 100);
  if (typeof params.lat === 'number' && Number.isFinite(params.lat) && params.lat >= -90 && params.lat <= 90) {
    payload.lat = Number(params.lat.toFixed(6));
  }
  if (typeof params.lng === 'number' && Number.isFinite(params.lng) && params.lng >= -180 && params.lng <= 180) {
    payload.lng = Number(params.lng.toFixed(6));
  }
  await setDoc(doc(db, 'location_overrides', id), payload, { merge: true });
  return id;
}

export async function deleteLocationOverrideAdmin(overrideId: string): Promise<void> {
  await deleteDoc(doc(db, 'location_overrides', overrideId));
}

// ---------------------------------------------------------------------------
// Global Authorized Transport Companies (Admin-Managed)
// ---------------------------------------------------------------------------

export function subscribeTransportCompanies(
  options: { includeInactive?: boolean } = {},
  onData: (rows: AuthorizedTransportCompanyRecord[]) => void,
): Unsubscribe {
  const q = options.includeInactive
    ? query(collection(db, 'transport_companies'), limit(200))
    : query(collection(db, 'transport_companies'), where('status', '==', 'active'), limit(200));

  return onSnapshot(
    q,
    (snap) => {
      const docs = snap.docs.map((d) => d.data() as AuthorizedTransportCompanyRecord);
      onData(docs.sort((a, b) => a.name.localeCompare(b.name)));
    },
    (err) => {
      console.warn('transport_companies subscription warning:', err);
      onData([]);
    },
  );
}

export async function saveTransportCompanyAdmin(params: {
  existing?: AuthorizedTransportCompanyRecord;
  name: string;
  code: string;
  countryCodes: string[];
  licenseNumber?: string;
  contactEmail?: string;
  contactPhone?: string;
  websiteUrl?: string;
  serviceTypes?: DeliveryScopeTypeRef[];
  status: 'active' | 'suspended' | 'pending_review';
  notes?: string;
  actorUid: string;
}): Promise<string> {
  const id = params.existing?.id || makeSafeDocId('trc');
  const payload: Record<string, unknown> = {
    id,
    name: params.name.trim().slice(0, 120),
    code: params.code.trim().toUpperCase().slice(0, 32),
    countryCodes: params.countryCodes
      .map((c) => c.trim().toUpperCase().slice(0, 2))
      .filter((c) => c.length === 2)
      .slice(0, 30),
    status: params.status,
    createdBy: params.existing?.createdBy || params.actorUid,
    createdAt: params.existing?.createdAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.licenseNumber?.trim()) payload.licenseNumber = params.licenseNumber.trim().slice(0, 80);
  if (params.contactEmail?.trim()) payload.contactEmail = params.contactEmail.trim().slice(0, 200);
  if (params.contactPhone?.trim()) payload.contactPhone = params.contactPhone.trim().slice(0, 40);
  if (params.websiteUrl?.trim()) payload.websiteUrl = params.websiteUrl.trim().slice(0, 300);
  if (Array.isArray(params.serviceTypes) && params.serviceTypes.length > 0) {
    payload.serviceTypes = params.serviceTypes.slice(0, 10);
  }
  if (params.notes?.trim()) payload.notes = params.notes.trim().slice(0, 500);
  await setDoc(doc(db, 'transport_companies', id), payload, { merge: true });
  return id;
}

export async function deleteTransportCompanyAdmin(companyId: string): Promise<void> {
  await deleteDoc(doc(db, 'transport_companies', companyId));
}

// ---------------------------------------------------------------------------
// Admin Shipment Activity & Delivery Failure Monitoring
// ---------------------------------------------------------------------------

export function subscribeAdminShipmentsOverview(
  onData: (shipments: Shipment[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'shipments'), limit(150));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => d.data() as Shipment);
      onData(
        rows.sort((a, b) => (b.createdAtIso || b.scheduledDate || '').localeCompare(a.createdAtIso || a.scheduledDate || '')),
      );
    },
    (err) => {
      console.warn('admin shipments monitor warning:', err);
      onData([]);
    },
  );
}
