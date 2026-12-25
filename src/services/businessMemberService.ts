import {
  collection,
  deleteDoc,
  doc,
  getDocs,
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
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { generateEntityId } from '../lib/format';
import {
  EXTENDED_ROLE_PERMISSION_PRESETS,
  resolveCompanyId,
} from '../../shared/companyEngine';
import type {
  Business,
  BusinessInvite,
  BusinessMember,
  BusinessMemberPermissions,
  BusinessMemberRole,
} from '../types/domain';

export const BUSINESS_MODULE_PERMISSION_KEYS = [
  'sales',
  'inventory',
  'finance',
  'customers',
  'reports',
  'logistics',
  'ai',
  'settings',
] as const;

export const FULL_OWNER_PERMISSIONS: BusinessMemberPermissions = {
  sales: true,
  inventory: true,
  finance: true,
  customers: true,
  reports: true,
  logistics: true,
  ai: true,
  settings: true,
};

export const DEFAULT_BUSINESS_MEMBER_PERMISSIONS: BusinessMemberPermissions = {
  sales: true,
  inventory: true,
  finance: false,
  customers: true,
  reports: false,
  logistics: false,
  ai: false,
  settings: false,
};

export const ROLE_PERMISSION_PRESETS: Record<
  Exclude<BusinessMemberRole, 'owner'>,
  BusinessMemberPermissions
> = EXTENDED_ROLE_PERMISSION_PRESETS;

export function normalizeMemberPermissions(
  perms?: Partial<BusinessMemberPermissions> | null,
): BusinessMemberPermissions {
  return {
    sales: Boolean(perms?.sales),
    inventory: Boolean(perms?.inventory),
    finance: Boolean(perms?.finance),
    customers: Boolean(perms?.customers),
    reports: Boolean(perms?.reports),
    logistics: Boolean(perms?.logistics),
    ai: Boolean(perms?.ai),
    settings: Boolean(perms?.settings),
  };
}

export function buildBusinessMemberId(businessId: string, uid: string): string {
  return `${businessId.trim()}_${uid.trim()}`;
}

function clampStr(val: string | undefined, max: number): string {
  return (val || '').trim().slice(0, max);
}

export async function inviteStaffMember(params: {
  business: Business;
  memberEmail: string;
  memberName?: string;
  role: Exclude<BusinessMemberRole, 'owner'>;
  permissions?: BusinessMemberPermissions;
  branchId?: string;
  branchName?: string;
  departmentId?: string;
  departmentName?: string;
  invitedByUid: string;
  invitedByName: string;
}): Promise<string> {
  const emailLower = clampStr(params.memberEmail, 254).toLowerCase();
  if (!emailLower || !emailLower.includes('@')) {
    throw new Error('Weka barua pepe sahihi ya mfanyakazi.');
  }

  // Prevent duplicate pending invites for same business & email
  const existingInvitesSnap = await getDocs(
    query(
      collection(db, 'business_invites'),
      where('businessId', '==', params.business.id),
      where('memberEmail', '==', emailLower),
      where('status', '==', 'pending'),
      limit(5),
    ),
  ).catch(() => null);

  if (existingInvitesSnap && !existingInvitesSnap.empty) {
    throw new Error('Mwaliko wa barua pepe hii tayari upo na unasubiri kukubaliwa.');
  }

  const inviteId = generateEntityId('inv');
  const perms = normalizeMemberPermissions(
    params.permissions || ROLE_PERMISSION_PRESETS[params.role] || DEFAULT_BUSINESS_MEMBER_PERMISSIONS,
  );
  const businessName = clampStr(params.business.name, 120) || 'NEXORA Workspace';
  const invitedByName = clampStr(params.invitedByName, 120) || 'Owner';

  const inviteDoc: Record<string, unknown> = {
    id: inviteId,
    businessId: params.business.id,
    businessName,
    companyId: resolveCompanyId(params.business),
    ownerId: params.business.ownerId,
    memberEmail: emailLower,
    role: params.role,
    permissions: perms,
    status: 'pending',
    invitedBy: params.invitedByUid,
    invitedByName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (params.memberName && params.memberName.trim()) {
    inviteDoc.memberName = clampStr(params.memberName, 120);
  }
  if (params.branchId && params.branchId.trim()) {
    inviteDoc.branchId = clampStr(params.branchId, 260);
    if (params.branchName) inviteDoc.branchName = clampStr(params.branchName, 120);
  }
  if (params.departmentId && params.departmentId.trim()) {
    inviteDoc.departmentId = clampStr(params.departmentId, 260);
    if (params.departmentName) inviteDoc.departmentName = clampStr(params.departmentName, 120);
  }

  try {
    await setDoc(doc(db, 'business_invites', inviteId), inviteDoc);
    try {
      const logId = generateEntityId('log');
      await setDoc(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: params.business.id,
        ownerId: params.business.ownerId,
        actorUid: params.invitedByUid,
        action: 'STAFF_INVITE_CREATED',
        entityType: 'business',
        entityId: inviteId,
        details: clampStr(`Invited ${emailLower} as ${params.role}`, 500),
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking audit log
    }
    return inviteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `business_invites/${inviteId}`);
  }
}

export async function acceptBusinessInvite(params: {
  invite: BusinessInvite;
  uid: string;
  userEmail: string;
  userName: string;
}): Promise<string> {
  const emailLower = clampStr(params.userEmail, 254).toLowerCase();
  if (!emailLower || emailLower !== params.invite.memberEmail.toLowerCase()) {
    throw new Error('Huna ruhusa ya kukubali mwaliko huu kwa akaunti hii.');
  }

  const memberId = buildBusinessMemberId(params.invite.businessId, params.uid);
  const acceptedAtIso = new Date().toISOString();
  const safeName =
    clampStr(params.userName || params.invite.memberName || emailLower.split('@')[0], 120) ||
    'NEXORA Staff';
  const perms = normalizeMemberPermissions(params.invite.permissions);

  const batch = writeBatch(db);
  batch.update(doc(db, 'business_invites', params.invite.id), {
    status: 'accepted',
    acceptedUid: params.uid,
    acceptedAt: acceptedAtIso,
    updatedAt: serverTimestamp(),
  });

  const memberPayload: Record<string, unknown> = {
    id: memberId,
    businessId: params.invite.businessId,
    businessName: clampStr(params.invite.businessName, 120) || 'NEXORA Workspace',
    ownerId: params.invite.ownerId,
    memberUid: params.uid,
    memberEmail: emailLower,
    memberName: safeName,
    role: params.invite.role,
    permissions: perms,
    status: 'active',
    invitedBy: params.invite.invitedBy,
    inviteId: params.invite.id,
    joinedAt: acceptedAtIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.invite.companyId) memberPayload.companyId = params.invite.companyId;
  if (params.invite.branchId) {
    memberPayload.branchId = params.invite.branchId;
    if (params.invite.branchName) memberPayload.branchName = params.invite.branchName;
  }
  if (params.invite.departmentId) {
    memberPayload.departmentId = params.invite.departmentId;
    if (params.invite.departmentName) memberPayload.departmentName = params.invite.departmentName;
  }
  batch.set(doc(db, 'business_members', memberId), memberPayload);

  batch.update(doc(db, 'users', params.uid), {
    activeBusinessId: params.invite.businessId,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return params.invite.businessId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `business_members/${memberId}`);
  }
}

export async function revokeBusinessInvite(inviteId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'business_invites', inviteId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `business_invites/${inviteId}`);
  }
}

export async function updateBusinessMemberPermissions(params: {
  member: BusinessMember;
  role: Exclude<BusinessMemberRole, 'owner'>;
  permissions: BusinessMemberPermissions;
  status: 'active' | 'suspended';
  branchId?: string;
  branchName?: string;
  departmentId?: string;
  departmentName?: string;
}): Promise<void> {
  const patch: Record<string, unknown> = {
    role: params.role,
    permissions: normalizeMemberPermissions(params.permissions),
    status: params.status,
    updatedAt: serverTimestamp(),
  };
  if (params.branchId !== undefined) {
    patch.branchId = clampStr(params.branchId, 260);
    patch.branchName = clampStr(params.branchName, 120);
  }
  if (params.departmentId !== undefined) {
    patch.departmentId = clampStr(params.departmentId, 260);
    patch.departmentName = clampStr(params.departmentName, 120);
  }
  try {
    await updateDoc(doc(db, 'business_members', params.member.id), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `business_members/${params.member.id}`);
  }
}

export async function removeOrLeaveBusinessMember(memberId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'business_members', memberId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `business_members/${memberId}`);
  }
}

export function subscribeBusinessTeam(
  businessId: string,
  onMembers: (members: BusinessMember[]) => void,
  onInvites: (invites: BusinessInvite[]) => void,
): Unsubscribe {
  const unsubMembers = onSnapshot(
    query(collection(db, 'business_members'), where('businessId', '==', businessId), limit(100)),
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as BusinessMember)
        .sort((a, b) => a.memberName.localeCompare(b.memberName));
      onMembers(items);
    },
    () => {
      onMembers([]);
    },
  );

  const unsubInvites = onSnapshot(
    query(collection(db, 'business_invites'), where('businessId', '==', businessId), limit(100)),
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as BusinessInvite)
        .sort((a, b) => (a.status === 'pending' ? -1 : 1) - (b.status === 'pending' ? -1 : 1));
      onInvites(items);
    },
    () => {
      onInvites([]);
    },
  );

  return () => {
    unsubMembers();
    unsubInvites();
  };
}
