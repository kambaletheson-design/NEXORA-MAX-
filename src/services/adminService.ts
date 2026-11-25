import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { checkIsAdminUser } from './communityService';
import type {
  AdminDashboardStats,
  AdminUserRecord,
  Business,
  CommunitySuspension,
  UserAccountStatus,
  UserPrivate,
  UserPublic,
} from '../types/domain';

export const OWNER_ADMIN_EMAIL = 'nexora.apphp@gmail.com';

export const EMPTY_ADMIN_STATS: AdminDashboardStats = {
  totalUsers: 0,
  newUsersToday: 0,
  newUsersThisMonth: 0,
  activeUsers: 0,
  totalBusinesses: 0,
  suspendedUsers: 0,
};

export interface AdminSessionCheckResult {
  authorized: boolean;
  uid?: string;
  email?: string;
  lastLoginAt?: string | null;
  checkedAt?: string;
  error?: string;
  status: number;
}

export interface AdminDashboardPayload {
  stats: AdminDashboardStats;
  users: AdminUserRecord[];
  businesses: Business[];
  error?: string;
}

function toTimestampMs(val: unknown): number | null {
  if (!val) return null;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (typeof val === 'object') {
    const maybeTs = val as { toMillis?: () => number; seconds?: number };
    if (typeof maybeTs.toMillis === 'function') {
      return maybeTs.toMillis();
    }
    if (typeof maybeTs.seconds === 'number') {
      return maybeTs.seconds * 1000;
    }
  }
  return null;
}

export async function verifyAdminSessionServer(): Promise<AdminSessionCheckResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return {
      authorized: false,
      status: 401,
      error: 'Authentication required to access the Admin Dashboard.',
    };
  }

  try {
    await currentUser.reload();
    if (!currentUser.emailVerified) {
      return {
        authorized: false,
        uid: currentUser.uid,
        email: currentUser.email || undefined,
        status: 403,
        error: 'Verified email address required for administrator access.',
      };
    }

    const allowed = await checkIsAdminUser(currentUser.uid, currentUser.email);
    if (!allowed) {
      return {
        authorized: false,
        uid: currentUser.uid,
        email: currentUser.email || undefined,
        status: 403,
        error: 'Forbidden: Authorized NEXORA MAX administrator access only.',
      };
    }

    return {
      authorized: true,
      uid: currentUser.uid,
      email: currentUser.email || undefined,
      lastLoginAt: currentUser.metadata.lastSignInTime || null,
      checkedAt: new Date().toISOString(),
      status: 200,
    };
  } catch (error) {
    return {
      authorized: false,
      status: 500,
      error: error instanceof Error ? error.message : 'Unable to verify administrator session.',
    };
  }
}

async function fetchPrivateUserMap(uids: string[]): Promise<Map<string, UserPrivate>> {
  const map = new Map<string, UserPrivate>();
  const batchSize = 10;

  for (let i = 0; i < uids.length; i += batchSize) {
    const slice = uids.slice(i, i + batchSize);
    const results = await Promise.all(
      slice.map(async (uid) => {
        try {
          const snap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
          if (snap.exists()) {
            return [uid, snap.data() as UserPrivate] as const;
          }
        } catch {
          // If a user hasn't created private/info yet or permissions restrict it, skip cleanly
        }
        return null;
      }),
    );
    for (const entry of results) {
      if (entry) {
        map.set(entry[0], entry[1]);
      }
    }
  }
  return map;
}

export async function fetchAdminDashboardData(): Promise<AdminDashboardPayload> {
  const sessionCheck = await verifyAdminSessionServer();
  if (!sessionCheck.authorized) {
    return {
      stats: { ...EMPTY_ADMIN_STATS },
      users: [],
      businesses: [],
      error: sessionCheck.error || `Unauthorized (${sessionCheck.status})`,
    };
  }

  try {
    const [usersResult, businessesResult, suspensionsResult] = await Promise.allSettled([
      getDocs(query(collection(db, 'users'), limit(500))),
      getDocs(query(collection(db, 'businesses'), limit(500))),
      getDocs(query(collection(db, 'community_suspensions'), limit(500))),
    ]);

    const userDocs =
      usersResult.status === 'fulfilled'
        ? usersResult.value.docs.map((d) => d.data() as UserPublic)
        : [];

    const businesses =
      businessesResult.status === 'fulfilled'
        ? businessesResult.value.docs
            .map((d) => d.data() as Business)
            .sort((a, b) => (toTimestampMs(b.createdAt) || 0) - (toTimestampMs(a.createdAt) || 0))
        : [];

    const suspendedSet = new Set(
      suspensionsResult.status === 'fulfilled'
        ? suspensionsResult.value.docs.map((d) => (d.data() as CommunitySuspension).uid || d.id)
        : [],
    );

    const privateMap = await fetchPrivateUserMap(userDocs.map((u) => u.uid));

    const businessesByOwner = new Map<string, Business[]>();
    for (const biz of businesses) {
      const list = businessesByOwner.get(biz.ownerId) || [];
      list.push(biz);
      businessesByOwner.set(biz.ownerId, list);
    }

    const now = new Date();
    const startOfTodayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfMonthMs = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    const records: AdminUserRecord[] = userDocs.map((u) => {
      const priv = privateMap.get(u.uid);
      const email = priv?.email || (u.uid === auth.currentUser?.uid ? auth.currentUser.email || '' : '');
      const ownedBusinesses = businessesByOwner.get(u.uid) || [];
      const activeBiz = ownedBusinesses.find((b) => b.id === u.activeBusinessId) || ownedBusinesses[0];
      const isOwnerAccount = email.toLowerCase() === OWNER_ADMIN_EMAIL;
      const effectiveStatus: UserAccountStatus =
        !isOwnerAccount && (u.accountStatus === 'suspended' || suspendedSet.has(u.uid))
          ? 'suspended'
          : 'active';

      return {
        uid: u.uid,
        displayName: u.displayName || 'Nexora User',
        email,
        phone: priv?.phone,
        role: u.role,
        language: u.language,
        activeBusinessId: u.activeBusinessId,
        accountStatus: effectiveStatus,
        createdAtMs: toTimestampMs(u.createdAt),
        lastLoginAtMs: toTimestampMs(u.lastLoginAt) || toTimestampMs(u.updatedAt),
        updatedAtMs: toTimestampMs(u.updatedAt),
        businesses: ownedBusinesses,
        primaryBusinessName: activeBiz?.name || '',
        isOwnerAccount,
      };
    });

    records.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

    let newUsersToday = 0;
    let newUsersThisMonth = 0;
    let activeUsers = 0;
    let suspendedUsers = 0;

    for (const user of records) {
      if (user.createdAtMs !== null) {
        if (user.createdAtMs >= startOfTodayMs) newUsersToday += 1;
        if (user.createdAtMs >= startOfMonthMs) newUsersThisMonth += 1;
      }
      if (user.accountStatus === 'active') {
        activeUsers += 1;
      } else {
        suspendedUsers += 1;
      }
    }

    const partialFailures = [usersResult, businessesResult, suspensionsResult].filter(
      (r) => r.status === 'rejected',
    );

    return {
      stats: {
        totalUsers: records.length,
        newUsersToday,
        newUsersThisMonth,
        activeUsers,
        totalBusinesses: businesses.length,
        suspendedUsers,
      },
      users: records,
      businesses,
      error:
        partialFailures.length > 0
          ? 'Some Firestore records could not be loaded. Displaying available data.'
          : undefined,
    };
  } catch (error) {
    console.warn('Admin dashboard load warning:', error);
    return {
      stats: { ...EMPTY_ADMIN_STATS },
      users: [],
      businesses: [],
      error: error instanceof Error ? error.message : 'Unable to load admin records.',
    };
  }
}

export async function updateUserAccountStatusAdmin(
  targetUid: string,
  accountStatus: UserAccountStatus,
): Promise<{ uid: string; accountStatus: UserAccountStatus; updatedAt: string }> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Authentication required.');
  }

  const allowed = await checkIsAdminUser(currentUser.uid, currentUser.email);
  if (!allowed) {
    throw new Error('Forbidden: Authorized NEXORA MAX administrator access only.');
  }

  if (targetUid === currentUser.uid) {
    throw new Error('Administrators cannot suspend or modify their own active status.');
  }

  try {
    const privateSnap = await getDoc(doc(db, 'users', targetUid, 'private', 'info'));
    if (privateSnap.exists()) {
      const targetEmail = String((privateSnap.data() as UserPrivate).email || '')
        .trim()
        .toLowerCase();
      if (targetEmail === OWNER_ADMIN_EMAIL && accountStatus === 'suspended') {
        throw new Error('The authorized owner account cannot be suspended.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('owner account cannot be suspended')) {
      throw err;
    }
  }

  await updateDoc(doc(db, 'users', targetUid), {
    accountStatus,
    updatedAt: serverTimestamp(),
  });

  return {
    uid: targetUid,
    accountStatus,
    updatedAt: new Date().toISOString(),
  };
}
