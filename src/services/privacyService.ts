import {
  EmailAuthProvider,
  deleteUser,
  multiFactor,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  type User,
} from 'firebase/auth';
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
import { auth, db, googleProvider } from '../lib/firebase';
import { clearAllNexoraDrafts } from '../lib/draftStorage';
import { buildPrivacyExportBundle } from '../../shared/securityHardening';
import type {
  AiConversation,
  AiReport,
  AuditLog,
  Business,
  Customer,
  DebtPaymentRecord,
  DebtRecord,
  Employee,
  Expense,
  Income,
  LoginActivityRecord,
  Product,
  Purchase,
  Sale,
  Shipment,
  SocialBusinessProfile,
  SocialPost,
  StockMovementRecord,
  Supplier,
  SupportedLanguage,
} from '../types/domain';

export function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Session';
  const ua = navigator.userAgent || '';

  let browser = 'Browser';
  if (ua.includes('Edg/')) browser = 'Microsoft Edge';
  else if (ua.includes('Chrome/') && !ua.includes('Chromium')) browser = 'Chrome';
  else if (ua.includes('Firefox/')) browser = 'Firefox';
  else if (ua.includes('Safari/') && !ua.includes('Chrome/')) browser = 'Safari';

  let os = 'Web';
  if (ua.includes('Android')) os = 'Android';
  else if (ua.includes('iPhone') || ua.includes('iPad')) os = 'iOS';
  else if (ua.includes('Windows')) os = 'Windows';
  else if (ua.includes('Mac OS')) os = 'macOS';
  else if (ua.includes('Linux')) os = 'Linux';

  return `${browser} · ${os}`.slice(0, 120);
}

export async function recordLoginActivity(params: {
  uid: string;
  eventType: LoginActivityRecord['eventType'];
  language: SupportedLanguage;
}): Promise<void> {
  if (!params.uid || !auth.currentUser?.emailVerified) return;
  const randomPart = Math.random().toString(36).slice(2, 8);
  const id = `lga_${Date.now()}_${randomPart}`;
  const timezone =
    typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
      : 'UTC';

  try {
    await setDoc(doc(db, 'login_activity', id), {
      id,
      ownerId: params.uid,
      eventType: params.eventType,
      deviceLabel: detectDeviceLabel(),
      timezone: timezone.slice(0, 80),
      language: params.language,
      timestampIso: new Date().toISOString(),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking audit trail write
  }
}

export function subscribeLoginActivity(
  ownerId: string,
  callback: (items: LoginActivityRecord[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'login_activity'), where('ownerId', '==', ownerId), limit(25));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as LoginActivityRecord), id: d.id }))
        .sort((a, b) => (b.timestampIso || '').localeCompare(a.timestampIso || ''))
        .slice(0, 25);
      callback(items);
    },
    () => {
      callback([]);
    },
  );
}

export async function updateUserIdleTimeout(uid: string, minutes: number): Promise<void> {
  const clamped = Math.max(0, Math.min(240, Math.round(minutes)));
  await updateDoc(doc(db, 'users', uid), {
    idleTimeoutMinutes: clamped,
    updatedAt: serverTimestamp(),
  });
}

export async function updateUserMfaStatus(uid: string, mfaEnrolled: boolean): Promise<void> {
  await updateDoc(doc(db, 'users', uid), {
    mfaEnrolled,
    updatedAt: serverTimestamp(),
  });
}

export function getEnrolledMfaInfo(user: User | null): {
  enrolledCount: number;
  factors: Array<{ uid: string; displayName: string; factorId: string }>;
} {
  if (!user) return { enrolledCount: 0, factors: [] };
  try {
    const enrolled = multiFactor(user).enrolledFactors || [];
    return {
      enrolledCount: enrolled.length,
      factors: enrolled.map((f) => ({
        uid: f.uid,
        displayName: f.displayName || f.factorId,
        factorId: f.factorId,
      })),
    };
  } catch {
    return { enrolledCount: 0, factors: [] };
  }
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function fetchOwnerDocs<T>(collectionName: string, ownerId: string): Promise<T[]> {
  try {
    const snap = await getDocs(
      query(collection(db, collectionName), where('ownerId', '==', ownerId)),
    );
    return snap.docs.map((d) => ({ ...(d.data() as Record<string, unknown>), id: d.id })) as T[];
  } catch {
    return [];
  }
}

export async function exportOwnerWorkspaceData(params: {
  format: 'json' | 'csv';
  user: {
    uid: string;
    displayName: string;
    email: string;
    role: string;
    language: string;
  };
  businesses: Business[];
  activeBusinessId: string | null;
}): Promise<{ counts: Record<string, number> }> {
  const [
    products,
    sales,
    debts,
    debtPayments,
    incomes,
    expenses,
    purchases,
    customers,
    suppliers,
    employees,
    stockMovements,
    shipments,
    aiReports,
    aiConversations,
    socialPosts,
    socialBusinessProfiles,
    auditLogs,
    loginActivity,
  ] = await Promise.all([
    fetchOwnerDocs<Product>('products', params.user.uid),
    fetchOwnerDocs<Sale>('sales', params.user.uid),
    fetchOwnerDocs<DebtRecord>('debts', params.user.uid),
    fetchOwnerDocs<DebtPaymentRecord>('debt_payments', params.user.uid),
    fetchOwnerDocs<Income>('incomes', params.user.uid),
    fetchOwnerDocs<Expense>('expenses', params.user.uid),
    fetchOwnerDocs<Purchase>('purchases', params.user.uid),
    fetchOwnerDocs<Customer>('customers', params.user.uid),
    fetchOwnerDocs<Supplier>('suppliers', params.user.uid),
    fetchOwnerDocs<Employee>('employees', params.user.uid),
    fetchOwnerDocs<StockMovementRecord>('stock_movements', params.user.uid),
    fetchOwnerDocs<Shipment>('shipments', params.user.uid),
    fetchOwnerDocs<AiReport>('ai_reports', params.user.uid),
    fetchOwnerDocs<AiConversation>('ai_conversations', params.user.uid),
    fetchOwnerDocs<SocialPost>('social_posts', params.user.uid),
    fetchOwnerDocs<SocialBusinessProfile>('social_business_profiles', params.user.uid),
    fetchOwnerDocs<AuditLog>('audit_logs', params.user.uid),
    fetchOwnerDocs<LoginActivityRecord>('login_activity', params.user.uid),
  ]);

  const bundle = buildPrivacyExportBundle({
    user: params.user,
    businesses: params.businesses,
    activeBusinessId: params.activeBusinessId,
    products,
    sales,
    debts,
    debtPayments,
    incomes,
    expenses,
    purchases,
    customers,
    suppliers,
    employees,
    stockMovements,
    shipments,
    aiReports,
    aiConversations,
    socialPosts,
    socialBusinessProfiles,
    auditLogs,
    loginActivity,
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  if (params.format === 'csv') {
    downloadTextFile(
      `nexora-max-export-${dateTag}.csv`,
      bundle.csvString,
      'text/csv;charset=utf-8',
    );
  } else {
    downloadTextFile(
      `nexora-max-export-${dateTag}.json`,
      bundle.jsonString,
      'application/json;charset=utf-8',
    );
  }

  return {
    counts: bundle.counts,
  };
}

async function deleteCollectionByOwner(collectionName: string, ownerId: string): Promise<void> {
  try {
    const snap = await getDocs(
      query(collection(db, collectionName), where('ownerId', '==', ownerId)),
    );
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 350) {
      const batch = writeBatch(db);
      const chunk = docs.slice(i, i + 350);
      for (const d of chunk) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }
  } catch {
    // Skip collections protected by immutable ledger rules or already absent
  }
}

export async function deleteUserAccountAndWorkspaceData(params: {
  user: User;
  password?: string;
}): Promise<void> {
  const { user, password } = params;
  const usesPasswordProvider = user.providerData.some((p) => p.providerId === 'password');

  if (usesPasswordProvider && user.email) {
    if (!password || !password.trim()) {
      throw new Error('PASSWORD_REQUIRED_FOR_REAUTH');
    }
    const credential = EmailAuthProvider.credential(user.email, password);
    await reauthenticateWithCredential(user, credential);
  } else {
    await reauthenticateWithPopup(user, googleProvider);
  }

  // Delete operational collections BEFORE businesses so ownership rules pass cleanly
  const operationalCollections = [
    'products',
    'purchases',
    'incomes',
    'expenses',
    'customers',
    'suppliers',
    'employees',
    'farms',
    'crops',
    'harvests',
    'vehicles',
    'drivers',
    'delivery_assignments',
    'carrier_integrations',
    'shipments',
    'marketplace_listings',
    'marketplace_orders',
    'ai_reports',
    'ai_conversations',
    'aiChats',
    'employee_access_controls',
    'notification_preferences',
    'daily_business_reports',
    'business_notifications',
    'fcm_tokens',
    'tracking_settings',
    'login_activity',
  ];

  // Clean up AI conversation message subcollections before deleting parent threads
  try {
    const convSnap = await getDocs(
      query(collection(db, 'ai_conversations'), where('ownerId', '==', user.uid)),
    );
    for (const convDoc of convSnap.docs) {
      try {
        const msgSnap = await getDocs(
          query(
            collection(db, 'ai_conversations', convDoc.id, 'messages'),
            where('ownerId', '==', user.uid),
          ),
        );
        for (let i = 0; i < msgSnap.docs.length; i += 350) {
          const batch = writeBatch(db);
          for (const d of msgSnap.docs.slice(i, i + 350)) {
            batch.delete(d.ref);
          }
          await batch.commit();
        }
      } catch {
        // Continue deleting remaining user data cleanly
      }
    }
  } catch {
    // Ignore if absent
  }

  for (const colName of operationalCollections) {
    await deleteCollectionByOwner(colName, user.uid);
  }

  await deleteCollectionByOwner('businesses', user.uid);

  try {
    await deleteDoc(doc(db, 'community_profiles', user.uid));
  } catch {
    // Ignore if absent
  }
  try {
    await deleteDoc(doc(db, 'users', user.uid, 'private', 'info'));
  } catch {
    // Ignore if absent
  }
  try {
    await deleteDoc(doc(db, 'users', user.uid));
  } catch {
    // Ignore if absent
  }

  clearAllNexoraDrafts();
  try {
    window.sessionStorage.clear();
  } catch {
    // Ignore sessionStorage failures
  }

  await deleteUser(user);
}
