import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { generateEntityId } from '../lib/format';
import {
  resolveCompanyId,
  validateCompanyProfileInput,
  type BusinessEntityType,
  type CompanyProfileInput,
} from '../../shared/companyEngine';
import type {
  Business,
  CompanyBranch,
  CompanyDepartment,
} from '../types/domain';

function clampStr(val: string | undefined | null, max: number): string {
  return (val || '').trim().slice(0, max);
}

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

export function subscribeBusinessBranches(
  businessId: string,
  onData: (branches: CompanyBranch[]) => void,
): Unsubscribe {
  if (!businessId) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'company_branches'),
    where('businessId', '==', businessId),
    limit(100),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as CompanyBranch)
        .filter((b) => b.businessId === businessId)
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name));
      onData(items);
    },
    (err) => {
      console.warn('company_branches subscription warning:', err);
      onData([]);
    },
  );
}

export function subscribeCompanyDepartments(
  businessId: string,
  onData: (departments: CompanyDepartment[]) => void,
): Unsubscribe {
  if (!businessId) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'company_departments'),
    where('businessId', '==', businessId),
    limit(100),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as CompanyDepartment)
        .filter((d) => d.businessId === businessId)
        .sort((a, b) => a.name.localeCompare(b.name));
      onData(items);
    },
    (err) => {
      console.warn('company_departments subscription warning:', err);
      onData([]);
    },
  );
}

// ---------------------------------------------------------------------------
// Business Entity Type Switching & Company Profile
// ---------------------------------------------------------------------------

export async function switchBusinessEntityTypeAtomic(params: {
  business: Business;
  nextType: BusinessEntityType;
  actorUid: string;
}): Promise<void> {
  const { business, nextType, actorUid } = params;
  if (business.ownerId !== actorUid) {
    throw new Error('Only the business owner can change the business type.');
  }
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  const patch: Record<string, unknown> = {
    businessEntityType: nextType,
    updatedAt: serverTimestamp(),
  };
  if (nextType === 'company') {
    patch.companyId = resolveCompanyId(business);
    if (!business.legalName) patch.legalName = clampStr(business.name, 160);
    if (!business.tradingName) patch.tradingName = clampStr(business.name, 120);
    if (!business.companyVerificationStatus) patch.companyVerificationStatus = 'unverified';
  }
  batch.update(doc(db, 'businesses', business.id), patch);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: business.id,
    ownerId: business.ownerId,
    actorUid,
    action: 'BUSINESS_ENTITY_TYPE_CHANGED',
    entityType: 'business',
    entityId: business.id,
    details: clampStr(
      `Switched workspace "${business.name}" to ${nextType} mode (existing data preserved)`,
      500,
    ),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${business.id}`);
  }
}

export async function updateCompanyProfileAtomic(params: {
  business: Business;
  input: CompanyProfileInput;
  actorUid: string;
}): Promise<void> {
  const { business, input, actorUid } = params;
  const validation = validateCompanyProfileInput(input);
  if (!validation.valid) {
    throw new Error(`Invalid company profile: ${validation.errors.join(', ')}`);
  }
  const s = validation.sanitized;
  const logId = generateEntityId('log');
  const batch = writeBatch(db);

  const patch: Record<string, unknown> = {
    companyId: resolveCompanyId(business),
    legalName: s.legalName ?? '',
    tradingName: s.tradingName ?? '',
    companyDescription: s.companyDescription ?? '',
    region: s.region ?? '',
    address: s.address ?? '',
    officialEmail: s.officialEmail ?? '',
    officialPhone: s.officialPhone ?? '',
    website: s.website ?? '',
    registrationNumber: s.registrationNumber ?? '',
    taxId: s.taxId ?? '',
    updatedAt: serverTimestamp(),
  };
  if (s.country) patch.country = s.country;
  if (s.logoUrl !== undefined) patch.logoUrl = s.logoUrl;

  batch.update(doc(db, 'businesses', business.id), patch);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: business.id,
    ownerId: business.ownerId,
    actorUid,
    action: 'COMPANY_PROFILE_UPDATED',
    entityType: 'business',
    entityId: business.id,
    details: clampStr(`Updated company profile for ${s.legalName || business.name}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${business.id}`);
  }
}

export async function submitCompanyVerificationRequestAtomic(params: {
  business: Business;
  registrationNumber: string;
  taxId?: string;
  evidenceUrl?: string;
  actorUid: string;
}): Promise<void> {
  const regNo = clampStr(params.registrationNumber, 80);
  if (regNo.length < 3) {
    throw new Error('Registration number is required to submit for verification review.');
  }
  const evidenceUrl = clampStr(params.evidenceUrl, 1500);
  if (evidenceUrl && !/^https?:\/\/.+/i.test(evidenceUrl)) {
    throw new Error('Verification evidence link must be a valid https:// URL.');
  }
  const logId = generateEntityId('log');
  const submittedAt = new Date().toISOString();
  const batch = writeBatch(db);

  // Never self-verify: always transition to 'pending_review' for authorized human review.
  const patch: Record<string, unknown> = {
    companyId: resolveCompanyId(params.business),
    registrationNumber: regNo,
    taxId: clampStr(params.taxId, 80),
    companyVerificationStatus: 'pending_review',
    verificationSubmittedAtIso: submittedAt,
    updatedAt: serverTimestamp(),
  };
  if (evidenceUrl) patch.verificationEvidenceUrl = evidenceUrl;

  batch.update(doc(db, 'businesses', params.business.id), patch);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.business.id,
    ownerId: params.business.ownerId,
    actorUid: params.actorUid,
    action: 'COMPANY_VERIFICATION_SUBMITTED',
    entityType: 'business',
    entityId: params.business.id,
    details: clampStr(`Submitted company registration (${regNo}) for human review`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${params.business.id}`);
  }
}

// ---------------------------------------------------------------------------
// Branch Management (reuses existing company_branches collection)
// ---------------------------------------------------------------------------

export async function createOrUpdateCompanyBranchAtomic(params: {
  business: Business;
  actorUid: string;
  existingBranch?: CompanyBranch;
  name: string;
  code: string;
  city: string;
  region?: string;
  country: string;
  address?: string;
  managerName?: string;
  managerUid?: string;
  managerEmail?: string;
  phone?: string;
  isPrimary?: boolean;
  status?: 'active' | 'inactive';
}): Promise<string> {
  const { business, actorUid, existingBranch } = params;
  const cleanName = clampStr(params.name, 120);
  const cleanCity = clampStr(params.city, 100);
  const cleanCountry = clampStr(params.country || business.country, 80);
  if (cleanName.length < 2 || cleanCity.length < 2) {
    throw new Error('Branch name and city are required.');
  }
  const cleanCode = clampStr(params.code.toUpperCase().replace(/[^A-Z0-9_-]/g, ''), 20) || 'BR';
  const companyId = resolveCompanyId(business);
  const logId = generateEntityId('log');
  const batch = writeBatch(db);

  if (existingBranch) {
    const patch: Record<string, unknown> = {
      companyId,
      name: cleanName,
      code: cleanCode,
      city: cleanCity,
      region: clampStr(params.region, 100),
      country: cleanCountry,
      address: clampStr(params.address, 200),
      managerName: clampStr(params.managerName, 120),
      managerUid: clampStr(params.managerUid, 128),
      managerEmail: clampStr(params.managerEmail, 254).toLowerCase(),
      phone: clampStr(params.phone, 40),
      isPrimary: Boolean(params.isPrimary),
      status: params.status || existingBranch.status,
      updatedAt: serverTimestamp(),
    };
    batch.update(doc(db, 'company_branches', existingBranch.id), patch);
    batch.set(doc(db, 'audit_logs', logId), {
      id: logId,
      businessId: business.id,
      ownerId: business.ownerId,
      actorUid,
      action: 'BRANCH_UPDATED',
      entityType: 'company_branch',
      entityId: existingBranch.id,
      details: clampStr(`Updated branch ${cleanName} [${cleanCode}]`, 500),
      createdAt: serverTimestamp(),
    });
    try {
      await batch.commit();
      return existingBranch.id;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `company_branches/${existingBranch.id}`);
    }
  }

  const id = generateEntityId('brn');
  const payload: Record<string, unknown> = {
    id,
    businessId: business.id,
    companyId,
    ownerId: business.ownerId,
    createdBy: actorUid,
    name: cleanName,
    code: cleanCode,
    city: cleanCity,
    country: cleanCountry,
    isPrimary: Boolean(params.isPrimary),
    status: params.status || 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (clampStr(params.region, 100)) payload.region = clampStr(params.region, 100);
  if (clampStr(params.address, 200)) payload.address = clampStr(params.address, 200);
  if (clampStr(params.managerName, 120)) payload.managerName = clampStr(params.managerName, 120);
  if (clampStr(params.managerUid, 128)) payload.managerUid = clampStr(params.managerUid, 128);
  if (clampStr(params.managerEmail, 254)) payload.managerEmail = clampStr(params.managerEmail, 254).toLowerCase();
  if (clampStr(params.phone, 40)) payload.phone = clampStr(params.phone, 40);

  batch.set(doc(db, 'company_branches', id), payload);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: business.id,
    ownerId: business.ownerId,
    actorUid,
    action: 'BRANCH_CREATED',
    entityType: 'company_branch',
    entityId: id,
    details: clampStr(`Created branch ${cleanName} [${cleanCode}] in ${cleanCity}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `company_branches/${id}`);
  }
}

export async function toggleBranchStatusAtomic(params: {
  branch: CompanyBranch;
  status: 'active' | 'inactive';
  actorUid: string;
}): Promise<void> {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.update(doc(db, 'company_branches', params.branch.id), {
    status: params.status,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.branch.businessId,
    ownerId: params.branch.ownerId,
    actorUid: params.actorUid,
    action: params.status === 'active' ? 'BRANCH_ACTIVATED' : 'BRANCH_DEACTIVATED',
    entityType: 'company_branch',
    entityId: params.branch.id,
    details: clampStr(`Set branch ${params.branch.name} status to ${params.status}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `company_branches/${params.branch.id}`);
  }
}

// ---------------------------------------------------------------------------
// Department Management (company_departments)
// ---------------------------------------------------------------------------

export async function createOrUpdateCompanyDepartmentAtomic(params: {
  business: Business;
  actorUid: string;
  existingDepartment?: CompanyDepartment;
  name: string;
  code?: string;
  description?: string;
  branchId?: string;
  branchName?: string;
  managerName?: string;
  managerUid?: string;
  status?: 'active' | 'inactive';
}): Promise<string> {
  const { business, actorUid, existingDepartment } = params;
  const cleanName = clampStr(params.name, 100);
  if (cleanName.length < 2) {
    throw new Error('Department name must be at least 2 characters.');
  }
  const companyId = resolveCompanyId(business);
  const logId = generateEntityId('log');
  const batch = writeBatch(db);

  if (existingDepartment) {
    const patch: Record<string, unknown> = {
      name: cleanName,
      code: clampStr(params.code, 24).toUpperCase(),
      description: clampStr(params.description, 400),
      branchId: clampStr(params.branchId, 260),
      branchName: clampStr(params.branchName, 120),
      managerName: clampStr(params.managerName, 120),
      managerUid: clampStr(params.managerUid, 128),
      status: params.status || existingDepartment.status,
      updatedAt: serverTimestamp(),
    };
    batch.update(doc(db, 'company_departments', existingDepartment.id), patch);
    batch.set(doc(db, 'audit_logs', logId), {
      id: logId,
      businessId: business.id,
      ownerId: business.ownerId,
      actorUid,
      action: 'DEPARTMENT_UPDATED',
      entityType: 'company_department',
      entityId: existingDepartment.id,
      details: clampStr(`Updated department ${cleanName}`, 500),
      createdAt: serverTimestamp(),
    });
    try {
      await batch.commit();
      return existingDepartment.id;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `company_departments/${existingDepartment.id}`);
    }
  }

  const id = generateEntityId('dpt');
  const payload: Record<string, unknown> = {
    id,
    businessId: business.id,
    companyId,
    ownerId: business.ownerId,
    createdBy: actorUid,
    name: cleanName,
    status: params.status || 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (clampStr(params.code, 24)) payload.code = clampStr(params.code, 24).toUpperCase();
  if (clampStr(params.description, 400)) payload.description = clampStr(params.description, 400);
  if (clampStr(params.branchId, 260)) payload.branchId = clampStr(params.branchId, 260);
  if (clampStr(params.branchName, 120)) payload.branchName = clampStr(params.branchName, 120);
  if (clampStr(params.managerName, 120)) payload.managerName = clampStr(params.managerName, 120);
  if (clampStr(params.managerUid, 128)) payload.managerUid = clampStr(params.managerUid, 128);

  batch.set(doc(db, 'company_departments', id), payload);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: business.id,
    ownerId: business.ownerId,
    actorUid,
    action: 'DEPARTMENT_CREATED',
    entityType: 'company_department',
    entityId: id,
    details: clampStr(`Created department ${cleanName}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `company_departments/${id}`);
  }
}

export async function toggleDepartmentStatusAtomic(params: {
  department: CompanyDepartment;
  status: 'active' | 'inactive';
  actorUid: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'company_departments', params.department.id), {
      status: params.status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `company_departments/${params.department.id}`);
  }
}

export async function deleteCompanyDepartmentAtomic(params: {
  department: CompanyDepartment;
  actorUid: string;
}): Promise<void> {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'company_departments', params.department.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.department.businessId,
    ownerId: params.department.ownerId,
    actorUid: params.actorUid,
    action: 'DEPARTMENT_DELETED',
    entityType: 'company_department',
    entityId: params.department.id,
    details: clampStr(`Deleted department ${params.department.name}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `company_departments/${params.department.id}`);
  }
}
