import { getAnalytics, isSupported, type Analytics } from 'firebase/analytics';
import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  setPersistence,
  type Auth,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
  type FirestoreSettings,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import { isDevLoggingEnabled, logDevError, logDevWarn } from './friendlyError';

const EXPECTED_PROJECT_ID = firebaseConfig.projectId;
const EXPECTED_AUTH_DOMAIN = firebaseConfig.authDomain;

function normalizeBucketName(raw?: string | null): string {
  return (raw || '').trim().replace(/^gs:\/\//i, '').replace(/\/+$/, '');
}

function isValidStorageBucketName(bucket: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/i.test(bucket);
}

function resolveConfiguredStorageBucket(): string {
  const defaultBucket = normalizeBucketName(firebaseConfig.storageBucket);
  let envBucket: string | undefined;
  try {
    envBucket = normalizeBucketName(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET);
  } catch {
    // Non-Vite runtime
  }
  if (!envBucket) return defaultBucket;
  if (!isValidStorageBucketName(envBucket)) {
    logDevWarn(
      'firebaseConfig',
      `Ignoring invalid VITE_FIREBASE_STORAGE_BUCKET ("${envBucket}"). Using "${defaultBucket}".`,
    );
    return defaultBucket;
  }
  return envBucket;
}

const RESOLVED_STORAGE_BUCKET = resolveConfiguredStorageBucket();

function resolveFirebaseConfig(): FirebaseOptions {
  let envProjectId: string | undefined;
  let envAuthDomain: string | undefined;
  let envApiKey: string | undefined;
  try {
    envProjectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim();
    envAuthDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim();
    envApiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim();
  } catch {
    // Non-Vite runtime
  }

  if (envProjectId && envProjectId !== EXPECTED_PROJECT_ID) {
    logDevWarn(
      'firebaseConfig',
      `Ignoring mismatched VITE_FIREBASE_PROJECT_ID ("${envProjectId}"). Locked to "${EXPECTED_PROJECT_ID}".`,
    );
  }
  if (envAuthDomain && envAuthDomain !== EXPECTED_AUTH_DOMAIN) {
    logDevWarn(
      'firebaseConfig',
      `Ignoring mismatched VITE_FIREBASE_AUTH_DOMAIN ("${envAuthDomain}"). Locked to "${EXPECTED_AUTH_DOMAIN}" to preserve OAuth redirect compatibility.`,
    );
  }
  if (envApiKey && envApiKey !== firebaseConfig.apiKey) {
    logDevWarn(
      'firebaseConfig',
      `Ignoring mismatched VITE_FIREBASE_API_KEY for project "${EXPECTED_PROJECT_ID}". Using configured Web App key.`,
    );
  }

  return {
    apiKey: firebaseConfig.apiKey,
    authDomain: EXPECTED_AUTH_DOMAIN,
    ...(firebaseConfig.databaseURL ? { databaseURL: firebaseConfig.databaseURL } : {}),
    projectId: EXPECTED_PROJECT_ID,
    storageBucket: RESOLVED_STORAGE_BUCKET,
    messagingSenderId: firebaseConfig.messagingSenderId,
    appId: firebaseConfig.appId,
    ...(firebaseConfig.measurementId ? { measurementId: firebaseConfig.measurementId } : {}),
  };
}

const resolvedConfig = resolveFirebaseConfig();
const app = getApps().length > 0 ? getApp() : initializeApp(resolvedConfig);

export const DEFAULT_FIREBASE_VAPID_KEY =
  'BIaf4aEmm8mSv-QxuuWajM4CQqNYzWiQRJpkXNJDNwXT28pnynfTjZmoS6i4vMWVS09B-VGTJTpngzB82hERtJ0';

export function getResolvedVapidPublicKey(): string {
  try {
    const envKey = import.meta.env.VITE_FIREBASE_VAPID_KEY?.trim();
    if (envKey) return envKey;
  } catch {
    // Non-Vite runtime
  }
  return DEFAULT_FIREBASE_VAPID_KEY;
}

export const firebaseProjectInfo = {
  projectId: EXPECTED_PROJECT_ID,
  authDomain: EXPECTED_AUTH_DOMAIN,
  databaseURL: firebaseConfig.databaseURL,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
  appId: firebaseConfig.appId,
  measurementId: firebaseConfig.measurementId,
} as const;

export function getAuthEnvironmentDiagnostics() {
  const hasWindow = typeof window !== 'undefined';
  const currentOrigin = hasWindow ? window.location.origin : '';
  const currentHost = hasWindow ? window.location.hostname.toLowerCase() : '';
  const isLocalhost =
    currentHost === 'localhost' ||
    currentHost === '127.0.0.1' ||
    currentHost === '0.0.0.0' ||
    currentHost.endsWith('.local');
  const isConfiguredDomain =
    currentHost === EXPECTED_AUTH_DOMAIN.toLowerCase() ||
    currentHost === `${EXPECTED_PROJECT_ID.toLowerCase()}.web.app` ||
    currentHost === `${EXPECTED_PROJECT_ID.toLowerCase()}.firebaseapp.com`;
  let isIframe = false;
  if (hasWindow) {
    try {
      isIframe = window.self !== window.top;
    } catch {
      isIframe = true;
    }
  }
  return {
    projectId: EXPECTED_PROJECT_ID,
    authDomain: EXPECTED_AUTH_DOMAIN,
    currentOrigin,
    currentHost,
    isLocalhost,
    isConfiguredDomain,
    isIframe,
  };
}

function canUseBrowserPersistentCache(): boolean {
  try {
    if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
      return false;
    }
    const probeKey = '__nexora_firestore_ls_probe__';
    window.localStorage.setItem(probeKey, '1');
    window.localStorage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

function initResilientFirestore(): Firestore {
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const baseSettings: FirestoreSettings = {
      experimentalAutoDetectLongPolling: true,
    };

    if (canUseBrowserPersistentCache()) {
      try {
        return initializeFirestore(
          app,
          {
            ...baseSettings,
            localCache: persistentLocalCache({
              tabManager: persistentMultipleTabManager(),
            }),
          },
          firebaseConfig.firestoreDatabaseId,
        );
      } catch {
        // Fall through to memory cache or already-initialized instance
      }
    }

    try {
      return initializeFirestore(
        app,
        {
          ...baseSettings,
          localCache: memoryLocalCache(),
        },
        firebaseConfig.firestoreDatabaseId,
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
  return getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

const RAW_STORAGE_BUCKET = RESOLVED_STORAGE_BUCKET;
const STORAGE_BUCKET_URL = RAW_STORAGE_BUCKET ? `gs://${RAW_STORAGE_BUCKET}` : undefined;

function initResilientAuth(): Auth {
  if (typeof window !== 'undefined') {
    try {
      return initializeAuth(app, {
        persistence: [
          indexedDBLocalPersistence,
          browserLocalPersistence,
          browserSessionPersistence,
        ],
        popupRedirectResolver: browserPopupRedirectResolver,
      });
    } catch {
      return getAuth(app);
    }
  }
  return getAuth(app);
}

export const db: Firestore = initResilientFirestore();
export const auth: Auth = initResilientAuth();
export const storage = STORAGE_BUCKET_URL ? getStorage(app, STORAGE_BUCKET_URL) : getStorage(app);
storage.maxUploadRetryTime = 120_000;
storage.maxOperationRetryTime = 45_000;

export const firebaseStorageInfo = {
  bucket: RAW_STORAGE_BUCKET,
  bucketUrl: STORAGE_BUCKET_URL || '',
} as const;

export function getCandidateStorageBuckets(): string[] {
  const candidates = [
    RAW_STORAGE_BUCKET,
    `${EXPECTED_PROJECT_ID}.firebasestorage.app`,
    `${EXPECTED_PROJECT_ID}.appspot.com`,
  ]
    .map((b) => normalizeBucketName(b))
    .filter((b) => Boolean(b) && isValidStorageBucketName(b));
  return Array.from(new Set(candidates));
}

export function getStorageForBucket(bucketName?: string) {
  const clean = normalizeBucketName(bucketName);
  if (!clean || clean === RAW_STORAGE_BUCKET) {
    return storage;
  }
  const instance = getStorage(app, `gs://${clean}`);
  instance.maxUploadRetryTime = 120_000;
  instance.maxOperationRetryTime = 45_000;
  return instance;
}
export let analytics: Analytics | null = null;
export const analyticsPromise: Promise<Analytics | null> =
  typeof window !== 'undefined' && firebaseConfig.measurementId
    ? isSupported()
        .then((supported) => {
          if (!supported) return null;
          analytics = getAnalytics(app);
          return analytics;
        })
        .catch(() => null)
    : Promise.resolve(null);
export const authPersistencePromise: Promise<void> =
  typeof window !== 'undefined'
    ? setPersistence(auth, indexedDBLocalPersistence)
        .catch(() => setPersistence(auth, browserLocalPersistence))
        .catch((err) => {
          logDevWarn('authPersistence', err);
        })
    : Promise.resolve();
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  if (isDevLoggingEnabled()) {
    console.error('Firestore Error: ', JSON.stringify(errInfo));
  }
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<{ ok: boolean; error?: string }> {
  const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (isBrowserOffline) {
    return { ok: false, error: 'offline' };
  }

  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
      return { ok: true };
    } catch (error) {
      const code =
        error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code.toLowerCase()
          : '';
      const message = error instanceof Error ? error.message : String(error);
      const isTransientOffline =
        message.toLowerCase().includes('the client is offline') || code === 'unavailable';

      if (!isTransientOffline) {
        // permission-denied / not-found confirms Firestore server reachability
        return { ok: true };
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { ok: false, error: message };
      }

      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 4000));
        continue;
      }

      if (message.toLowerCase().includes('the client is offline')) {
        logDevError('testFirestoreConnection', 'Please check your Firebase configuration.');
      } else {
        logDevWarn('testFirestoreConnection', `Transient Firestore connectivity issue: ${message}`);
      }
      return { ok: false, error: message };
    }
  }

  return { ok: false, error: 'offline' };
}

if (typeof window !== 'undefined') {
  const scheduleCheck = () => {
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      void testFirestoreConnection();
    }
  };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    window.addEventListener('online', scheduleCheck, { once: true });
  } else if ('requestIdleCallback' in window && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(scheduleCheck, { timeout: 5000 });
  } else {
    window.setTimeout(scheduleCheck, 3500);
  }
}
