import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { generateEntityId } from '../lib/format';
import type {
  LivestockHealthStatus,
  LivestockRecord,
  LivestockSpecies,
} from '../../shared/agriLivestockEngine';

function clamp(raw: unknown, max: number): string {
  return String(raw ?? '').trim().slice(0, max);
}

/**
 * Maps Firestore livestock_records document fields (which match the compact deployed
 * firestore.rules allowlist) onto the canonical LivestockRecord interface.
 */
function fromFirestoreLivestock(data: Record<string, unknown>): LivestockRecord {
  return {
    id: String(data.id || ''),
    businessId: String(data.businessId || ''),
    ownerId: String(data.ownerId || ''),
    createdBy: String(data.createdBy || ''),
    name: String(data.name || ''),
    species: (data.species as LivestockSpecies) || 'cattle',
    breed: data.breed ? String(data.breed) : undefined,
    count: Number(data.count) || 0,
    tagOrBatch: data.tagNumber ? String(data.tagNumber) : undefined,
    feedingPlan: data.feedingPlan ? String(data.feedingPlan) : undefined,
    healthStatus: (data.healthStatus as LivestockHealthStatus) || 'healthy',
    vaccinationDueDate: data.nextVaccinationDate ? String(data.nextVaccinationDate) : undefined,
    nextVetVisitDate: data.vetAppointmentDate ? String(data.vetAppointmentDate) : undefined,
    breedingNotes: data.breedingNotes ? String(data.breedingNotes) : undefined,
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

export function subscribeLivestockRecords(
  businessId: string,
  onData: (rows: LivestockRecord[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'livestock_records'),
    where('businessId', '==', businessId),
  );
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs
        .map((d) => fromFirestoreLivestock(d.data() as Record<string, unknown>))
        .sort((a, b) => a.name.localeCompare(b.name));
      onData(rows);
    },
    (err) => {
      console.error('[livestockService] subscribe error:', err);
      onError?.(err);
    },
  );
}

export async function createLivestockRecord(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  name: string;
  species: LivestockSpecies;
  breed?: string;
  tagOrBatch?: string;
  count: number;
  healthStatus: LivestockHealthStatus;
  feedingPlan?: string;
  breedingNotes?: string;
  vaccinationDueDate?: string;
  nextVetVisitDate?: string;
}): Promise<string> {
  const id = generateEntityId('lvst');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.set(doc(db, 'livestock_records', id), {
    id,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    name: clamp(params.name, 120),
    species: params.species,
    breed: clamp(params.breed, 80),
    tagNumber: clamp(params.tagOrBatch, 64),
    count: Math.max(0, Math.round(Number(params.count) || 0)),
    healthStatus: params.healthStatus,
    feedingPlan: clamp(params.feedingPlan, 400),
    breedingNotes: clamp(params.breedingNotes, 400),
    lastVaccinationDate: '',
    nextVaccinationDate: clamp(params.vaccinationDueDate, 32),
    vetAppointmentDate: clamp(params.nextVetVisitDate, 32),
    vetNotes: '',
    location: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'LIVESTOCK_CREATED',
    entityType: 'livestock',
    entityId: id,
    details: clamp(`Added livestock record ${params.name} (${params.species}, qty ${params.count})`, 480),
    createdAt: serverTimestamp(),
  });
  await batch.commit();
  return id;
}

export async function updateLivestockRecord(
  record: LivestockRecord,
  updates: Partial<{
    name: string;
    species: LivestockSpecies;
    breed: string;
    tagOrBatch: string;
    count: number;
    healthStatus: LivestockHealthStatus;
    feedingPlan: string;
    breedingNotes: string;
    vaccinationDueDate: string;
    nextVetVisitDate: string;
  }>,
  actorUid: string,
): Promise<void> {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.update(doc(db, 'livestock_records', record.id), {
    name: clamp(updates.name ?? record.name, 120),
    species: updates.species ?? record.species,
    breed: clamp(updates.breed ?? record.breed ?? '', 80),
    tagNumber: clamp(updates.tagOrBatch ?? record.tagOrBatch ?? '', 64),
    count: Math.max(0, Math.round(Number(updates.count ?? record.count) || 0)),
    healthStatus: updates.healthStatus ?? record.healthStatus,
    feedingPlan: clamp(updates.feedingPlan ?? record.feedingPlan ?? '', 400),
    breedingNotes: clamp(updates.breedingNotes ?? record.breedingNotes ?? '', 400),
    nextVaccinationDate: clamp(updates.vaccinationDueDate ?? record.vaccinationDueDate ?? '', 32),
    vetAppointmentDate: clamp(updates.nextVetVisitDate ?? record.nextVetVisitDate ?? '', 32),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: record.businessId,
    ownerId: record.ownerId,
    actorUid,
    action: 'LIVESTOCK_UPDATED',
    entityType: 'livestock',
    entityId: record.id,
    details: clamp(`Updated livestock record ${updates.name ?? record.name}`, 480),
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function deleteLivestockRecord(
  record: LivestockRecord,
  actorUid: string,
): Promise<void> {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'livestock_records', record.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: record.businessId,
    ownerId: record.ownerId,
    actorUid,
    action: 'LIVESTOCK_DELETED',
    entityType: 'livestock',
    entityId: record.id,
    details: clamp(`Deleted livestock record ${record.name}`, 480),
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function setProductExpiryReviewed(
  product: { id: string; businessId: string; ownerId: string; name: string },
  reviewed: boolean,
  actorUid: string,
): Promise<void> {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.update(doc(db, 'products', product.id), {
    expiryReviewed: reviewed,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: product.businessId,
    ownerId: product.ownerId,
    actorUid,
    action: reviewed ? 'EXPIRY_REVIEWED' : 'EXPIRY_REVIEW_CLEARED',
    entityType: 'product',
    entityId: product.id,
    details: clamp(
      `${reviewed ? 'Reviewed' : 'Cleared review on'} expired product ${product.name}`,
      480,
    ),
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}
