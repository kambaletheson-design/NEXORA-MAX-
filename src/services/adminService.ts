import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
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
    const token = await currentUser.getIdToken();
    const res = await fetch('/api/admin/session', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    const payload = (await res.json().catch(() => ({}))) as {
      authorized?: boolean;
      uid?: string;
      email?: string;
      lastLoginAt?: string | null;
      checkedAt?: string;
      error?: string;
    };
    return {
      authorized: res.ok && Boolean(payload.authorized),
      uid: payload.uid,
      email: payload.email,
      lastLoginAt: payload.lastLoginAt,
      checkedAt: payload.checkedAt,
      error: payload.error,
      status: res.status,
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
    throw new Error(sessionCheck.error || `Unauthorized (${sessionCheck.status})`);
  }

  try {
    const [usersSnap, businessesSnap, suspensionsSnap] = await Promise.all([
      getDocs(collection(db, 'users')),
      getDocs(collection(db, 'businesses')),
      getDocs(collection(db, 'community_suspensions')),
    ]);

    const userDocs = usersSnap.docs.map((d) => d.data() as UserPublic);
    const businesses = businessesSnap.docs
      .map((d) => d.data() as Business)
      .sort((a, b) => (toTimestampMs(b.createdAt) || 0) - (toTimestampMs(a.createdAt) || 0));

    const suspendedSet = new Set(
      suspensionsSnap.docs.map((d) => (d.data() as CommunitySuspension).uid || d.id),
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
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admin_dashboard/users');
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

  const token = await currentUser.getIdToken();
  const res = await fetch(`/api/admin/users/${encodeURIComponent(targetUid)}/status`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ accountStatus }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    uid?: string;
    accountStatus?: UserAccountStatus;
    updatedAt?: string;
    error?: string;
  };

  if (!res.ok) {
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }

  return {
    uid: data.uid || targetUid,
    accountStatus: data.accountStatus || accountStatus,
    updatedAt: data.updatedAt || new Date().toISOString(),
  };
}
