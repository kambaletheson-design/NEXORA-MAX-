import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { updateProfile } from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  generateEntityId,
  generateInvoiceNumber,
  roundCurrency,
  safeAddMoney,
  safeMultiplyMoney,
  safeSubtractMoney,
  todayIsoDate,
} from '../lib/format';
import { prepareProductImageBlob } from './productMediaService';
import { uploadBlobWithProgress } from '../lib/mediaOptimizer';
import { optimizeImageForUpload } from '../lib/imageOptimizer';
import {
  buildUserProfilePicturePath,
  sanitizeStorageSegment,
} from '../lib/storageUpload';
import { syncEntityMediaReferences } from './cloudinaryMediaService';
import { isSafeHttpUrl, validateSocialImageFile } from '../../shared/nexoraSocialEngine';
import { reconcileDebtNotificationsAfterMutation } from './smartAlertsService';
import { emitInstantBusinessEvent } from './instantNotificationService';
import {
  generateNxTrackingNumber,
  SERVER_TRACKING_CODE_SUFFIX_LENGTH,
} from '../../shared/nexoraTrackEngine';
import {
  applyDebtPaymentMath,
  classifyDebtStatus,
  getLinkedSaleDebtId,
  isValidIsoDateYmd,
} from '../../shared/debtEngine';
import {
  adjustProductStockOfflineFirst,
  createCustomerOfflineFirst,
  createDebtOfflineFirst,
  createExpenseOfflineFirst,
  createMarketplaceOrderOfflineFirst,
  createProductOfflineFirst,
  createVehicleOfflineFirst,
  recordDebtEntryPaymentOfflineFirst,
  recordDebtPaymentOfflineFirst,
  recordSaleOfflineFirst,
  updateCustomerOfflineFirst,
  updateExpenseOfflineFirst,
  updateMarketplaceOrderOfflineFirst,
  updateProductOfflineFirst,
  type OfflineMutationResult,
} from './offlineSyncService';
export type { OfflineMutationResult };
import {
  FIELD_LIMITS,
  type AiReportType,
  type Business,
  type BusinessNotifications,
  type Crop,
  type Customer,
  type DateFormatOption,
  type DebtPaymentMethod,
  type DebtRecord,
  type DebtType,
  type Driver,
  type Employee,
  type Expense,
  type ExpenseCategory,
  type ExpenseCustomCategory,
  type ExpenseObligationType,
  type ExpensePaymentMethod,
  type ExpensePaymentStatus,
  type Farm,
  type Harvest,
  type Income,
  type IncomePaymentMethod,
  type IncomeSource,
  type MarketplaceListing,
  type MarketplaceOrder,
  type NumberFormatLocale,
  type PaymentMethod,
  type Product,
  type Purchase,
  type ReferralRecord,
  type Sale,
  type SaleLineItem,
  type Shipment,
  type Supplier,
  type SupportedCurrency,
  type SupportedLanguage,
  type UserRole,
  type Vehicle,
} from '../types/domain';

function clampStr(val: string, max: number): string {
  return val.trim().slice(0, max);
}

export async function upsertUserProfile(params: {
  uid: string;
  displayName: string;
  email: string;
  role: UserRole;
  language: SupportedLanguage;
  phone?: string;
  tagline?: string;
  businessName?: string;
  photoUrl?: string;
  isNewUser: boolean;
}) {
  const userRef = doc(db, 'users', params.uid);
  const privateRef = doc(db, 'users', params.uid, 'private', 'info');

  const safeName = clampStr(params.displayName || 'Nexora User', FIELD_LIMITS.DISPLAY_NAME_MAX);
  const safeEmail = clampStr(params.email, 254).toLowerCase();
  const safePhone =
    params.phone !== undefined ? clampStr(params.phone, FIELD_LIMITS.PHONE_MAX) : undefined;
  const safeTagline = params.tagline !== undefined ? clampStr(params.tagline, 160) : undefined;
  const safeBusinessName =
    params.businessName !== undefined ? clampStr(params.businessName, 120) : undefined;
  const safePhotoUrl = params.photoUrl !== undefined ? clampStr(params.photoUrl, 1500) : undefined;

  if (params.isNewUser) {
    try {
      await runTransaction(db, async (tx) => {
        const userSnap = await tx.get(userRef);
        const privateSnap = safeEmail.length >= 3 ? await tx.get(privateRef) : null;

        if (!userSnap.exists()) {
          const newDoc: Record<string, unknown> = {
            uid: params.uid,
            displayName: safeName,
            role: params.role,
            language: params.language,
            accountStatus: 'active',
            lastLoginAt: serverTimestamp(),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (safePhotoUrl) newDoc.photoUrl = safePhotoUrl;
          if (safeTagline) newDoc.tagline = safeTagline;
          if (safeBusinessName) newDoc.businessName = safeBusinessName;
          tx.set(userRef, newDoc);
        } else {
          const existingUpdate: Record<string, unknown> = {
            displayName: safeName,
            language: params.language,
            lastLoginAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (safePhotoUrl !== undefined) existingUpdate.photoUrl = safePhotoUrl;
          if (safeTagline !== undefined) existingUpdate.tagline = safeTagline;
          if (safeBusinessName !== undefined) existingUpdate.businessName = safeBusinessName;
          tx.update(userRef, existingUpdate);
        }

        if (safeEmail.length >= 3) {
          const privatePayload: Record<string, unknown> = {
            uid: params.uid,
            email: safeEmail,
            updatedAt: serverTimestamp(),
          };
          if (safePhone && safePhone.length > 0) {
            privatePayload.phone = safePhone;
          }
          if (!privateSnap?.exists()) {
            tx.set(privateRef, privatePayload);
          } else {
            const updatePayload: Record<string, unknown> = {
              email: safeEmail,
              updatedAt: serverTimestamp(),
            };
            if (safePhone && safePhone.length > 0) {
              updatePayload.phone = safePhone;
            }
            tx.update(privateRef, updatePayload);
          }
        }
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
    }
    if (auth.currentUser && auth.currentUser.uid === params.uid) {
      await updateProfile(auth.currentUser, {
        displayName: safeName,
        ...(safePhotoUrl !== undefined ? { photoURL: safePhotoUrl } : {}),
      }).catch(() => undefined);
    }
    return;
  }

  const batch = writeBatch(db);
  const publicUpdate: Record<string, unknown> = {
    displayName: safeName,
    language: params.language,
    updatedAt: serverTimestamp(),
  };
  if (safeTagline !== undefined) {
    publicUpdate.tagline = safeTagline;
  }
  if (safeBusinessName !== undefined) {
    publicUpdate.businessName = safeBusinessName;
  }
  if (safePhotoUrl !== undefined) {
    publicUpdate.photoUrl = safePhotoUrl;
  }
  batch.update(userRef, publicUpdate);
  if (safeEmail.length >= 3 || safePhone !== undefined) {
    const privateUpdate: Record<string, unknown> = {
      uid: params.uid,
      updatedAt: serverTimestamp(),
    };
    if (safeEmail.length >= 3) {
      privateUpdate.email = safeEmail;
    }
    if (safePhone !== undefined) {
      privateUpdate.phone = safePhone;
    }
    batch.set(privateRef, privateUpdate, { merge: true });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
  }

  if (auth.currentUser && auth.currentUser.uid === params.uid) {
    await updateProfile(auth.currentUser, {
      displayName: safeName,
      ...(safePhotoUrl !== undefined ? { photoURL: safePhotoUrl } : {}),
    }).catch(() => undefined);
  }
}

export async function recordUserLogin(uid: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      lastLoginAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking session login timestamp update
  }
}

export async function updateUserLanguage(uid: string, language: SupportedLanguage) {
  try {
    await updateDoc(doc(db, 'users', uid), {
      language,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function setActiveBusiness(uid: string, businessId: string) {
  try {
    await updateDoc(doc(db, 'users', uid), {
      activeBusinessId: businessId,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function uploadBusinessLogoFile(params: {
  uid: string;
  businessId?: string;
  file: File;
  onProgress?: (pct: number) => void;
}): Promise<string> {
  const prepared = await prepareProductImageBlob(params.file);
  const safeName = sanitizeStorageSegment(prepared.fileName, 'logo.webp', 64);
  const bizSegment = sanitizeStorageSegment(params.businessId || 'biz', 'biz', 40);
  const path = `social_media/${params.uid}/logos/${bizSegment}_${Date.now()}_${safeName}`;
  return uploadBlobWithProgress(path, prepared.blob, prepared.mimeType, params.onProgress, {
    expectedUid: params.uid,
  });
}

export async function uploadUserProfilePhoto(params: {
  uid: string;
  file: File;
  onProgress?: (pct: number) => void;
}): Promise<string> {
  const validation = validateSocialImageFile(params.file);
  if (!validation.valid) {
    const err = new Error(
      validation.message || 'Please select a valid JPG, PNG, WebP, or GIF image (max 8 MB).',
    ) as Error & { code: string };
    err.code =
      validation.errorCode === 'file_too_large'
        ? 'storage/quota-exceeded'
        : 'storage/invalid-argument';
    throw err;
  }
  const optimized = await optimizeImageForUpload(params.file, {
    maxDimension: 512,
    quality: 0.82,
    preferWebp: true,
  });
  const path = buildUserProfilePicturePath(params.uid, optimized.fileName);
  const photoURL = await uploadBlobWithProgress(path, optimized.blob, optimized.mimeType, params.onProgress, {
    expectedUid: params.uid,
  });
  if (!isSafeHttpUrl(photoURL)) {
    throw new Error('Profile picture upload did not return a valid storage URL.');
  }
  if (auth.currentUser && auth.currentUser.uid === params.uid) {
    await updateProfile(auth.currentUser, { photoURL });
  }
  const userRef = doc(db, 'users', params.uid);
  const existingUserSnap = await getDoc(userRef).catch(() => null);
  const previousPhotoUrl = existingUserSnap?.exists()
    ? String((existingUserSnap.data() as { photoUrl?: string }).photoUrl || '')
    : '';

  // Persist to Firestore users/{uid} so real-time listeners across Dashboard & Settings update immediately
  try {
    await updateDoc(userRef, {
      photoUrl: clampStr(photoURL, 1500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code !== 'not-found') {
      throw err;
    }
  }
  // Keep public messaging/social profile photo coherent with personal account identity
  try {
    await updateDoc(doc(db, 'messaging_profiles', params.uid), {
      photoUrl: clampStr(photoURL, 1500),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking if messaging profile has not been initialized yet
  }
  void syncEntityMediaReferences({
    ownerId: params.uid,
    entityType: 'user_avatar',
    entityId: params.uid,
    nextUrls: [photoURL],
    previousUrls: previousPhotoUrl ? [previousPhotoUrl] : [],
  });
  return photoURL;
}

export async function removeUserProfilePhoto(uid: string): Promise<void> {
  const userRef = doc(db, 'users', uid);
  const existingUserSnap = await getDoc(userRef).catch(() => null);
  const previousPhotoUrl = existingUserSnap?.exists()
    ? String((existingUserSnap.data() as { photoUrl?: string }).photoUrl || '')
    : '';

  if (auth.currentUser && auth.currentUser.uid === uid) {
    await updateProfile(auth.currentUser, { photoURL: '' });
  }
  try {
    await updateDoc(userRef, {
      photoUrl: '',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code !== 'not-found') {
      throw err;
    }
  }
  try {
    await updateDoc(doc(db, 'messaging_profiles', uid), {
      photoUrl: '',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking if messaging profile does not exist
  }
  if (previousPhotoUrl) {
    void syncEntityMediaReferences({
      ownerId: uid,
      entityType: 'user_avatar',
      entityId: uid,
      nextUrls: [],
      previousUrls: [previousPhotoUrl],
    });
  }
}

export async function createBusinessWorkspace(params: {
  uid: string;
  name: string;
  industry: string;
  country?: string;
  currency?: SupportedCurrency;
  language?: SupportedLanguage;
  timezone?: string;
  dateFormat?: DateFormatOption;
  numberFormat?: NumberFormatLocale;
  taxRate?: number;
  lowStockThreshold?: number;
  phone?: string;
  location?: string;
  logoUrl?: string;
  status?: 'active' | 'inactive' | 'archived';
  businessEntityType?: 'individual' | 'company';
  businessCategory?: string;
  customBusinessType?: string;
  businessStructure?: 'individual' | 'registered_company' | 'enterprise_multi_branch';
  region?: string;
  legalName?: string;
  tradingName?: string;
  registrationNumber?: string;
  taxId?: string;
  switchOnCreate?: boolean;
}): Promise<string> {
  const businessId = generateEntityId('biz');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  const resolvedCurrency: SupportedCurrency = params.currency || 'TZS';
  const resolvedTimezone =
    params.timezone && params.timezone.trim().length >= 2
      ? clampStr(params.timezone, FIELD_LIMITS.TIMEZONE_MAX)
      : 'Africa/Dar_es_Salaam';
  const resolvedCountry = clampStr(params.country || 'Tanzania', FIELD_LIMITS.COUNTRY_MAX) || 'Tanzania';
  const resolvedTaxRate = Math.max(0, Math.min(100, roundCurrency(params.taxRate ?? 0)));
  const resolvedLowStock = Math.max(0, Math.min(100000, Math.round(params.lowStockThreshold ?? 5)));
  const resolvedStatus = params.status || 'active';
  const resolvedEntityType: 'individual' | 'company' =
    params.businessEntityType === 'company' ||
    params.businessStructure === 'registered_company' ||
    params.businessStructure === 'enterprise_multi_branch'
      ? 'company'
      : 'individual';

  const bizPayload: Record<string, unknown> = {
    id: businessId,
    name: clampStr(params.name, FIELD_LIMITS.BUSINESS_NAME_MAX),
    industry: clampStr(params.industry, FIELD_LIMITS.INDUSTRY_MAX),
    country: resolvedCountry,
    currency: resolvedCurrency,
    timezone: resolvedTimezone,
    taxRate: resolvedTaxRate,
    lowStockThreshold: resolvedLowStock,
    ownerId: params.uid,
    status: resolvedStatus,
    registeredAt: todayIsoDate(resolvedTimezone),
    businessEntityType: resolvedEntityType,
    subscriptionPlan: 'free',
    subscriptionStatus: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (params.businessCategory?.trim()) {
    bizPayload.businessCategory = clampStr(params.businessCategory.trim(), 40);
  }
  if (params.businessCategory === 'other' && params.customBusinessType?.trim()) {
    bizPayload.customBusinessType = clampStr(params.customBusinessType.trim(), 80);
  }
  if (params.businessStructure) {
    bizPayload.businessStructure = params.businessStructure;
  }

  if (resolvedEntityType === 'company') {
    bizPayload.companyId = businessId;
    bizPayload.legalName = clampStr(params.legalName || params.name, 160);
    bizPayload.tradingName = clampStr(params.tradingName || params.name, 120);
    bizPayload.companyVerificationStatus = 'unverified';
    if (params.registrationNumber?.trim()) {
      bizPayload.registrationNumber = clampStr(params.registrationNumber, 80);
    }
    if (params.taxId?.trim()) {
      bizPayload.taxId = clampStr(params.taxId, 80);
    }
  }

  if (params.language) {
    bizPayload.language = params.language;
  }
  if (params.dateFormat) {
    bizPayload.dateFormat = params.dateFormat;
  }
  if (params.numberFormat) {
    bizPayload.numberFormat = params.numberFormat;
  }
  if (params.phone && params.phone.trim()) {
    bizPayload.phone = clampStr(params.phone, FIELD_LIMITS.PHONE_MAX);
  }
  if (params.location && params.location.trim()) {
    bizPayload.location = clampStr(params.location, 140);
  }
  if (params.region && params.region.trim()) {
    bizPayload.region = clampStr(params.region, 100);
  }
  if (params.logoUrl && params.logoUrl.trim()) {
    bizPayload.logoUrl = clampStr(params.logoUrl, 1500);
  }

  batch.set(doc(db, 'businesses', businessId), bizPayload);

  if (params.switchOnCreate !== false) {
    batch.update(doc(db, 'users', params.uid), {
      activeBusinessId: businessId,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    try {
      await setDoc(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId,
        ownerId: params.uid,
        actorUid: params.uid,
        action: 'BUSINESS_CREATED',
        entityType: 'business',
        entityId: businessId,
        details: clampStr(`Created workspace ${params.name} (${resolvedCurrency})`, 500),
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking audit trail write after workspace creation
    }
    void markReferralBusinessCreated(params.uid, businessId).catch(() => undefined);
    return businessId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `businesses/${businessId}`);
  }
}

export async function updateBusinessWorkspace(
  business: Business,
  updates: {
    name: string;
    industry: string;
    country: string;
    currency: SupportedCurrency;
    language?: SupportedLanguage;
    timezone?: string;
    dateFormat?: DateFormatOption;
    numberFormat?: NumberFormatLocale;
    taxRate: number;
    lowStockThreshold: number;
    monthlyExpenseBudget?: number;
    phone?: string;
    location?: string;
    logoUrl?: string;
    status?: 'active' | 'inactive' | 'archived';
    notifications?: BusinessNotifications;
  },
  actorUid: string,
) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);

  const bizUpdate: Record<string, unknown> = {
    name: clampStr(updates.name, FIELD_LIMITS.BUSINESS_NAME_MAX),
    industry: clampStr(updates.industry, FIELD_LIMITS.INDUSTRY_MAX),
    country: clampStr(updates.country, FIELD_LIMITS.COUNTRY_MAX),
    currency: updates.currency,
    taxRate: Math.max(0, Math.min(100, roundCurrency(updates.taxRate))),
    lowStockThreshold: Math.max(0, Math.min(100000, Math.round(updates.lowStockThreshold))),
    updatedAt: serverTimestamp(),
  };

  if (typeof updates.monthlyExpenseBudget === 'number' && Number.isFinite(updates.monthlyExpenseBudget)) {
    bizUpdate.monthlyExpenseBudget = Math.max(0, roundCurrency(updates.monthlyExpenseBudget));
  }

  if (updates.language) {
    bizUpdate.language = updates.language;
  }
  if (updates.timezone && updates.timezone.trim().length >= 2) {
    bizUpdate.timezone = clampStr(updates.timezone, FIELD_LIMITS.TIMEZONE_MAX);
  }
  if (updates.dateFormat) {
    bizUpdate.dateFormat = updates.dateFormat;
  }
  if (updates.numberFormat) {
    bizUpdate.numberFormat = updates.numberFormat;
  }
  if (updates.phone !== undefined) {
    bizUpdate.phone = clampStr(updates.phone, FIELD_LIMITS.PHONE_MAX);
  }
  if (updates.location !== undefined) {
    bizUpdate.location = clampStr(updates.location, 140);
  }
  if (updates.logoUrl !== undefined) {
    bizUpdate.logoUrl = clampStr(updates.logoUrl, 1500);
  }
  if (updates.status !== undefined) {
    bizUpdate.status = updates.status;
  }
  if (updates.notifications) {
    bizUpdate.notifications = {
      lowStock: Boolean(updates.notifications.lowStock),
      debts: Boolean(updates.notifications.debts),
      orders: Boolean(updates.notifications.orders),
      dailyDigest: Boolean(updates.notifications.dailyDigest),
    };
  }

  batch.update(doc(db, 'businesses', business.id), bizUpdate);

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: business.id,
    ownerId: business.ownerId,
    actorUid,
    action: 'BUSINESS_UPDATED',
    entityType: 'business',
    entityId: business.id,
    details: clampStr(`Updated business settings for ${updates.name} (${updates.currency})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    if (updates.logoUrl !== undefined && updates.logoUrl !== business.logoUrl) {
      void syncEntityMediaReferences({
        ownerId: business.ownerId,
        businessId: business.id,
        entityType: 'business_logo',
        entityId: business.id,
        nextUrls: [updates.logoUrl],
        previousUrls: business.logoUrl ? [business.logoUrl] : [],
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${business.id}`);
  }
}

export async function updateBusinessSettingsPartial(
  business: Business,
  patch: Partial<{
    name: string;
    industry: string;
    country: string;
    currency: SupportedCurrency;
    language: SupportedLanguage;
    timezone: string;
    dateFormat: DateFormatOption;
    numberFormat: NumberFormatLocale;
    taxRate: number;
    lowStockThreshold: number;
    monthlyExpenseBudget?: number;
    phone: string;
    location: string;
    logoUrl: string;
    status: 'active' | 'inactive' | 'archived';
    businessCategory: string;
    customBusinessType: string;
    notifications: BusinessNotifications;
  }>,
  actorUid: string,
) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  const bizUpdate: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (patch.name !== undefined) bizUpdate.name = clampStr(patch.name, FIELD_LIMITS.BUSINESS_NAME_MAX);
  if (patch.industry !== undefined) bizUpdate.industry = clampStr(patch.industry, FIELD_LIMITS.INDUSTRY_MAX);
  if (patch.country !== undefined) bizUpdate.country = clampStr(patch.country, FIELD_LIMITS.COUNTRY_MAX);
  if (patch.currency !== undefined) bizUpdate.currency = patch.currency;
  if (patch.language !== undefined) bizUpdate.language = patch.language;
  if (patch.timezone !== undefined && patch.timezone.trim().length >= 2) {
    bizUpdate.timezone = clampStr(patch.timezone, FIELD_LIMITS.TIMEZONE_MAX);
  }
  if (patch.dateFormat !== undefined) bizUpdate.dateFormat = patch.dateFormat;
  if (patch.numberFormat !== undefined) bizUpdate.numberFormat = patch.numberFormat;
  if (patch.phone !== undefined) bizUpdate.phone = clampStr(patch.phone, FIELD_LIMITS.PHONE_MAX);
  if (patch.location !== undefined) bizUpdate.location = clampStr(patch.location, 160);
  if (patch.logoUrl !== undefined) bizUpdate.logoUrl = clampStr(patch.logoUrl, 1500);
  if (patch.status !== undefined) bizUpdate.status = patch.status;
  if (patch.businessCategory !== undefined) {
    bizUpdate.businessCategory = clampStr(patch.businessCategory, 40);
  }
  if (patch.customBusinessType !== undefined) {
    bizUpdate.customBusinessType = clampStr(patch.customBusinessType, 80);
  }
  if (patch.taxRate !== undefined) {
    bizUpdate.taxRate = Math.max(0, Math.min(100, roundCurrency(patch.taxRate)));
  }
  if (patch.lowStockThreshold !== undefined) {
    bizUpdate.lowStockThreshold = Math.max(0, Math.min(100000, Math.round(patch.lowStockThreshold)));
  }
  if (patch.monthlyExpenseBudget !== undefined && Number.isFinite(patch.monthlyExpenseBudget)) {
    bizUpdate.monthlyExpenseBudget = Math.max(0, roundCurrency(patch.monthlyExpenseBudget));
  }
  if (patch.notifications !== undefined) {
    bizUpdate.notifications = {
      lowStock: Boolean(patch.notifications.lowStock),
      debts: Boolean(patch.notifications.debts),
      orders: Boolean(patch.notifications.orders),
      dailyDigest: Boolean(patch.notifications.dailyDigest),
    };
  }

  batch.update(doc(db, 'businesses', business.id), bizUpdate);

  const changedKeys = Object.keys(patch).join(', ');
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: business.id,
    ownerId: business.ownerId,
    actorUid,
    action: 'BUSINESS_SETTINGS_CHANGED',
    entityType: 'business',
    entityId: business.id,
    details: clampStr(
      `Updated ${changedKeys} for ${business.name}${patch.currency ? ` -> ${patch.currency}` : ''}${patch.timezone ? ` -> ${patch.timezone}` : ''}`,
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

export async function createProduct(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  costPrice: number;
  sellingPrice: number;
  quantity: number;
  minStockLevel: number;
  supplierName?: string;
  imageUrl?: string;
  imageFile?: File | null;
  dateAdded?: string;
  expiryDate?: string;
  manufacturingDate?: string;
  bestBeforeDate?: string;
  batchNumber?: string;
  barcode?: string;
  onUploadProgress?: (pct: number) => void;
  clientTxId?: string;
}): Promise<OfflineMutationResult> {
  const resolvedDateAdded = (params.dateAdded || todayIsoDate()).slice(0, 32);
  const cleanExpiryDate =
    params.expiryDate && params.expiryDate.trim().length >= 8
      ? clampStr(params.expiryDate, 32)
      : undefined;
  try {
    return await createProductOfflineFirst({
      ...params,
      dateAdded: resolvedDateAdded,
      expiryDate: cleanExpiryDate,
      liveCommitFn: async (productId, resolvedImageUrl) => {
        const logId = generateEntityId('log');
        const batch = writeBatch(db);
        const payload: Record<string, unknown> = {
          id: productId,
          businessId: params.businessId,
          ownerId: params.ownerId,
          createdBy: params.actorUid,
          sku: clampStr(params.sku, FIELD_LIMITS.SKU_MAX),
          name: clampStr(params.name, FIELD_LIMITS.PRODUCT_NAME_MAX),
          category: clampStr(params.category, FIELD_LIMITS.CATEGORY_MAX),
          unit: clampStr(params.unit, FIELD_LIMITS.UNIT_MAX),
          costPrice: Math.max(0, roundCurrency(params.costPrice)),
          sellingPrice: Math.max(0, roundCurrency(params.sellingPrice)),
          quantity: Math.max(0, roundCurrency(params.quantity)),
          minStockLevel: Math.max(0, roundCurrency(params.minStockLevel)),
          dateAdded: resolvedDateAdded,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (cleanExpiryDate) {
          payload.expiryDate = cleanExpiryDate;
        }
        if (params.manufacturingDate?.trim()) {
          payload.manufacturingDate = clampStr(params.manufacturingDate.trim(), 32);
        }
        if (params.bestBeforeDate?.trim()) {
          payload.bestBeforeDate = clampStr(params.bestBeforeDate.trim(), 32);
        }
        if (params.batchNumber?.trim()) {
          payload.batchNumber = clampStr(params.batchNumber.trim(), 64);
        }
        if (params.barcode?.trim()) {
          payload.barcode = clampStr(params.barcode.trim(), 64);
        }
        if (params.supplierName && params.supplierName.trim()) {
          payload.supplierName = clampStr(params.supplierName, FIELD_LIMITS.SUPPLIER_NAME_MAX);
        }
        if (resolvedImageUrl && resolvedImageUrl.trim()) {
          payload.imageUrl = clampStr(resolvedImageUrl, 1500);
        }
        batch.set(doc(db, 'products', productId), payload);
        batch.set(doc(db, 'audit_logs', logId), {
          id: logId,
          businessId: params.businessId,
          ownerId: params.ownerId,
          actorUid: params.actorUid,
          action: 'PRODUCT_CREATED',
          entityType: 'product',
          entityId: productId,
          details: clampStr(`Added product ${params.sku}: ${params.name} (Qty: ${params.quantity})`, 500),
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'products');
  }
}

export async function updateProduct(
  product: Product,
  updates: {
    sku: string;
    name: string;
    category: string;
    unit: string;
    costPrice: number;
    sellingPrice: number;
    quantity: number;
    minStockLevel: number;
    supplierName?: string;
    imageUrl?: string;
    expiryDate?: string;
    manufacturingDate?: string;
    bestBeforeDate?: string;
    batchNumber?: string;
    barcode?: string;
    expiryReviewed?: boolean;
    status: 'active' | 'archived';
  },
  actorUid: string,
  clientTxId?: string,
  imageFile?: File | null,
  onUploadProgress?: (pct: number) => void,
): Promise<OfflineMutationResult> {
  try {
    return await updateProductOfflineFirst({
      product,
      updates,
      imageFile,
      onUploadProgress,
      actorUid,
      clientTxId,
      liveCommitFn: async (resolvedImageUrl) => {
        const logId = generateEntityId('log');
        const batch = writeBatch(db);
        const updatePayload: Record<string, unknown> = {
          sku: clampStr(updates.sku, FIELD_LIMITS.SKU_MAX),
          name: clampStr(updates.name, FIELD_LIMITS.PRODUCT_NAME_MAX),
          category: clampStr(updates.category, FIELD_LIMITS.CATEGORY_MAX),
          unit: clampStr(updates.unit, FIELD_LIMITS.UNIT_MAX),
          costPrice: Math.max(0, roundCurrency(updates.costPrice)),
          sellingPrice: Math.max(0, roundCurrency(updates.sellingPrice)),
          quantity: Math.max(0, roundCurrency(updates.quantity)),
          minStockLevel: Math.max(0, roundCurrency(updates.minStockLevel)),
          status: updates.status,
          updatedAt: serverTimestamp(),
        };
        if (updates.supplierName !== undefined) {
          updatePayload.supplierName = clampStr(updates.supplierName, FIELD_LIMITS.SUPPLIER_NAME_MAX);
        }
        if (resolvedImageUrl !== undefined) {
          updatePayload.imageUrl = clampStr(resolvedImageUrl, 1500);
        }
        if (updates.expiryDate !== undefined) {
          const cleanExp = updates.expiryDate.trim();
          updatePayload.expiryDate =
            cleanExp.length >= 8 ? clampStr(cleanExp, 32) : deleteField();
        }
        if (updates.manufacturingDate !== undefined) {
          const cleanMfg = updates.manufacturingDate.trim();
          updatePayload.manufacturingDate =
            cleanMfg.length >= 8 ? clampStr(cleanMfg, 32) : deleteField();
        }
        if (updates.bestBeforeDate !== undefined) {
          const cleanBb = updates.bestBeforeDate.trim();
          updatePayload.bestBeforeDate =
            cleanBb.length >= 8 ? clampStr(cleanBb, 32) : deleteField();
        }
        if (updates.batchNumber !== undefined) {
          const cleanBatch = updates.batchNumber.trim();
          updatePayload.batchNumber = cleanBatch ? clampStr(cleanBatch, 64) : deleteField();
        }
        if (updates.barcode !== undefined) {
          const cleanBar = updates.barcode.trim();
          updatePayload.barcode = cleanBar ? clampStr(cleanBar, 64) : deleteField();
        }
        if (updates.expiryReviewed !== undefined) {
          updatePayload.expiryReviewed = Boolean(updates.expiryReviewed);
        }
        batch.update(doc(db, 'products', product.id), updatePayload);
        batch.set(doc(db, 'audit_logs', logId), {
          id: logId,
          businessId: product.businessId,
          ownerId: product.ownerId,
          actorUid,
          action: 'PRODUCT_UPDATED',
          entityType: 'product',
          entityId: product.id,
          details: clampStr(`Updated ${updates.name} (Stock: ${updates.quantity} ${updates.unit})`, 500),
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${product.id}`);
  }
}

export async function adjustProductStock(
  product: Product,
  newQuantity: number,
  reason: string,
  actorUid: string,
  clientTxId?: string,
): Promise<OfflineMutationResult> {
  try {
    return await adjustProductStockOfflineFirst({
      product,
      newQuantity,
      reason,
      actorUid,
      clientTxId,
      liveCommitFn: async () => {
        const logId = generateEntityId('log');
        const batch = writeBatch(db);
        const clampedQty = Math.max(0, roundCurrency(newQuantity));
        batch.update(doc(db, 'products', product.id), {
          quantity: clampedQty,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'audit_logs', logId), {
          id: logId,
          businessId: product.businessId,
          ownerId: product.ownerId,
          actorUid,
          action: 'STOCK_ADJUSTED',
          entityType: 'product',
          entityId: product.id,
          details: clampStr(
            `Adjusted ${product.name} stock from ${product.quantity} to ${clampedQty} ${product.unit}. Reason: ${reason}`,
            500,
          ),
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${product.id}`);
  }
}

export async function deleteProduct(product: Product, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'products', product.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: product.businessId,
    ownerId: product.ownerId,
    actorUid,
    action: 'PRODUCT_DELETED',
    entityType: 'product',
    entityId: product.id,
    details: clampStr(`Deleted product ${product.name} (${product.sku})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `products/${product.id}`);
  }
}

const VALID_SALE_DOC_FIELDS = [
  'id',
  'businessId',
  'ownerId',
  'createdBy',
  'invoiceNumber',
  'customerName',
  'customerPhone',
  'items',
  'subtotal',
  'taxAmount',
  'discountAmount',
  'totalAmount',
  'totalCost',
  'amountPaid',
  'balanceDue',
  'paymentMethod',
  'paymentStatus',
  'currency',
  'saleDate',
  'dueDate',
  'linkedDebtId',
  'notes',
] as const;

function sanitizeSaleMirrorFields(
  source: Record<string, unknown>,
  saleId: string,
  businessId: string,
  ownerId: string,
  actorUid: string,
): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const field of VALID_SALE_DOC_FIELDS) {
    if (source[field] !== undefined) {
      safe[field] = source[field];
    }
  }
  safe.id = saleId;
  safe.businessId = businessId;
  safe.ownerId = ownerId;
  safe.createdBy = actorUid;
  return safe;
}

export async function recordSaleAtomic(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  actorName?: string;
  customerName: string;
  customerPhone?: string;
  items: Array<{ product: Product; quantity: number; unitPrice: number }>;
  taxRate: number;
  discountAmount: number;
  amountPaid: number;
  paymentMethod: PaymentMethod;
  currency?: SupportedCurrency;
  timezone?: string;
  saleDate: string;
  dueDate?: string;
  notes?: string;
  clientTxId?: string;
}): Promise<OfflineMutationResult> {
  if (!params.businessId || !params.ownerId || !params.actorUid) {
    throw new Error('Business and user context are required to record a sale.');
  }
  if (params.items.length === 0) {
    throw new Error('At least one product line item is required.');
  }
  if (params.items.length > 100) {
    throw new Error('Maximum 100 product lines are allowed per sale.');
  }

  try {
    return await recordSaleOfflineFirst({
      ...params,
      liveCommitFn: async (saleData) => {
        const logId = generateEntityId('log');
        const qtyByProductId = new Map<string, number>();
        for (const item of saleData.lineItems) {
          qtyByProductId.set(
            item.productId,
            safeAddMoney(qtyByProductId.get(item.productId) ?? 0, item.quantity),
          );
        }
        const uniqueProdIds = Array.from(qtyByProductId.keys());
        const topSaleRef = doc(db, 'sales', saleData.saleId);
        const subSaleRef = doc(db, 'businesses', params.businessId, 'sales', saleData.saleId);
        const linkedDebtId = getLinkedSaleDebtId(saleData.saleId);
        const linkedDebtRef = doc(db, 'debts', linkedDebtId);

        await runTransaction(db, async (tx) => {
          // 1. Perform all reads first inside transaction
          const [topSaleSnap, subSaleSnap, linkedDebtSnap, ...prodSnaps] = await Promise.all([
            tx.get(topSaleRef),
            tx.get(subSaleRef),
            tx.get(linkedDebtRef),
            ...uniqueProdIds.map((prodId) => tx.get(doc(db, 'products', prodId))),
          ]);

          // 2. Server-side idempotency guard: never deduct stock twice for the same saleId
          if (topSaleSnap.exists() && subSaleSnap.exists()) {
            return;
          }
          if (topSaleSnap.exists() && !subSaleSnap.exists()) {
            tx.set(subSaleRef, {
              ...sanitizeSaleMirrorFields(
                topSaleSnap.data() as Record<string, unknown>,
                saleData.saleId,
                params.businessId,
                params.ownerId,
                params.actorUid,
              ),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            return;
          }
          if (subSaleSnap.exists() && !topSaleSnap.exists()) {
            tx.set(topSaleRef, {
              ...sanitizeSaleMirrorFields(
                subSaleSnap.data() as Record<string, unknown>,
                saleData.saleId,
                params.businessId,
                params.ownerId,
                params.actorUid,
              ),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            return;
          }

          // 3. Validate live stock on server and enrich line item metadata
          const liveProductById = new Map<string, Product>();
          const nextStockByProdId = new Map<string, number>();

          for (let idx = 0; idx < uniqueProdIds.length; idx += 1) {
            const prodId = uniqueProdIds[idx];
            const soldQty = qtyByProductId.get(prodId) ?? 0;
            const prodSnap = prodSnaps[idx];
            if (!prodSnap.exists()) {
              throw new Error('Selected product could not be found in inventory.');
            }
            const liveProd = prodSnap.data() as Product;
            if (liveProd.businessId !== params.businessId) {
              throw new Error('Selected product does not belong to this business.');
            }
            if (liveProd.status === 'archived') {
              throw new Error(`Selected product ${liveProd.name} is archived and cannot be sold.`);
            }
            const liveQty = Math.max(0, roundCurrency(Number(liveProd.quantity) || 0));
            if (liveQty < soldQty) {
              throw new Error(
                `Insufficient stock for ${liveProd.name}. Available: ${liveQty} ${liveProd.unit || 'pcs'}`,
              );
            }
            liveProductById.set(prodId, liveProd);
            nextStockByProdId.set(prodId, Math.max(0, safeSubtractMoney(liveQty, soldQty)));
          }

          const safeLineItems: SaleLineItem[] = saleData.lineItems.map((item) => {
            const liveProd = liveProductById.get(item.productId);
            const resolvedCost = Number.isFinite(Number(item.costPrice))
              ? Math.max(0, roundCurrency(Number(item.costPrice)))
              : Math.max(0, roundCurrency(Number(liveProd?.costPrice) || 0));
            return {
              productId: item.productId,
              sku: clampStr(item.sku || liveProd?.sku || item.productId.slice(0, 16), FIELD_LIMITS.SKU_MAX) || 'ITEM',
              productName: clampStr(item.productName || liveProd?.name || 'Product', FIELD_LIMITS.PRODUCT_NAME_MAX) || 'Product',
              unit: clampStr(item.unit || liveProd?.unit || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs',
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              costPrice: resolvedCost,
              lineTotal: item.lineTotal,
            };
          });

          const totalCost = safeLineItems.reduce(
            (sum, li) => safeAddMoney(sum, safeMultiplyMoney(li.quantity, li.costPrice)),
            0,
          );

          // 4. Perform atomic writes (deduct stock + immutable stock movement history + save sale in both scopes + audit log)
          const lowStockAlerts: Array<{
            productId: string;
            productName: string;
            remainingQty: number;
            minStockLevel: number;
          }> = [];
          const safeActorName = clampStr(params.actorName || 'Seller', 120) || 'Seller';
          for (const [prodId, remainingQty] of nextStockByProdId.entries()) {
            const liveProd = liveProductById.get(prodId)!;
            const prevQty = Math.max(0, roundCurrency(Number(liveProd.quantity) || 0));
            const soldQty = qtyByProductId.get(prodId) ?? 0;
            const minLvl = Math.max(0, roundCurrency(Number(liveProd.minStockLevel) || 0));
            if (remainingQty <= minLvl && prevQty > minLvl) {
              lowStockAlerts.push({
                productId: prodId,
                productName: clampStr(liveProd.name || 'Product', FIELD_LIMITS.PRODUCT_NAME_MAX) || 'Product',
                remainingQty,
                minStockLevel: minLvl,
              });
            }
            tx.update(doc(db, 'products', prodId), {
              quantity: remainingQty,
              updatedAt: serverTimestamp(),
            });

            const safeProdKey = prodId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'item';
            const movementId = `stm_sale_${saleData.saleId}_${safeProdKey}`;
            tx.set(doc(db, 'stock_movements', movementId), {
              id: movementId,
              businessId: params.businessId,
              ownerId: params.ownerId,
              productId: prodId,
              productName: clampStr(liveProd.name || 'Product', FIELD_LIMITS.PRODUCT_NAME_MAX) || 'Product',
              sku: clampStr(liveProd.sku || prodId.slice(0, 16), FIELD_LIMITS.SKU_MAX) || 'ITEM',
              movementType: 'sale',
              previousQuantity: prevQty,
              quantityChange: -soldQty,
              newQuantity: remainingQty,
              reason: clampStr(`Sale ${saleData.invoiceNumber} (${saleData.customerName})`, 240),
              actorUid: params.actorUid,
              actorName: safeActorName,
              requiresApproval: false,
              createdAt: serverTimestamp(),
            });
          }

          const safeCustomerName =
            clampStr(saleData.customerName, FIELD_LIMITS.CUSTOMER_NAME_MAX) || 'Walk-in Customer';
          const resolvedDueDate =
            saleData.dueDate && isValidIsoDateYmd(saleData.dueDate.trim())
              ? clampStr(saleData.dueDate, 32)
              : saleData.saleDate;
          const hasDebtBalance = saleData.balanceDue > 0;

          const salePayload: Record<string, unknown> = {
            id: saleData.saleId,
            businessId: params.businessId,
            ownerId: params.ownerId,
            createdBy: params.actorUid,
            invoiceNumber: saleData.invoiceNumber,
            customerName: safeCustomerName,
            items: safeLineItems,
            subtotal: saleData.subtotal,
            taxAmount: saleData.taxAmount,
            discountAmount: saleData.discountAmount,
            totalAmount: saleData.totalAmount,
            totalCost,
            amountPaid: saleData.amountPaid,
            balanceDue: saleData.balanceDue,
            paymentMethod: saleData.paymentMethod,
            paymentStatus: saleData.paymentStatus,
            saleDate: saleData.saleDate,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (saleData.currency) salePayload.currency = saleData.currency;
          if (saleData.dueDate && saleData.dueDate.trim().length >= 8) {
            salePayload.dueDate = resolvedDueDate;
          }
          if (hasDebtBalance) {
            salePayload.linkedDebtId = linkedDebtId;
          }
          if (saleData.customerPhone && saleData.customerPhone.trim()) {
            salePayload.customerPhone = clampStr(saleData.customerPhone, FIELD_LIMITS.PHONE_MAX);
          }
          if (saleData.notes && saleData.notes.trim()) {
            salePayload.notes = clampStr(saleData.notes, FIELD_LIMITS.NOTES_MAX);
          }

          tx.set(topSaleRef, salePayload);
          tx.set(subSaleRef, salePayload);

          if (hasDebtBalance && !linkedDebtSnap.exists()) {
            const registeredAtIso = new Date().toISOString();
            const initPayMethod: DebtPaymentMethod =
              saleData.paymentMethod === 'credit' ? 'cash' : saleData.paymentMethod;
            const debtStatus = classifyDebtStatus({
              originalAmount: saleData.totalAmount,
              amountPaid: saleData.amountPaid,
              remainingBalance: saleData.balanceDue,
              debtDate: saleData.saleDate,
              dueDate: resolvedDueDate,
              todayIso: todayIsoDate(params.timezone || 'UTC'),
            });
            const debtPayload: Record<string, unknown> = {
              id: linkedDebtId,
              businessId: params.businessId,
              ownerId: params.ownerId,
              createdBy: params.actorUid,
              debtType: 'customer',
              counterpartyName: safeCustomerName,
              originalAmount: saleData.totalAmount,
              amountPaid: saleData.amountPaid,
              remainingBalance: saleData.balanceDue,
              debtDate: saleData.saleDate,
              dueDate: resolvedDueDate,
              status: debtStatus,
              saleId: saleData.saleId,
              invoiceNumber: saleData.invoiceNumber,
              registeredAtIso,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            if (saleData.currency) debtPayload.currency = saleData.currency;
            if (saleData.customerPhone && saleData.customerPhone.trim()) {
              debtPayload.phone = clampStr(saleData.customerPhone, FIELD_LIMITS.PHONE_MAX);
            }
            if (saleData.notes && saleData.notes.trim()) {
              debtPayload.notes = clampStr(saleData.notes, FIELD_LIMITS.NOTES_MAX);
            }
            if (saleData.amountPaid > 0) {
              debtPayload.lastPaymentDate = saleData.saleDate;
              debtPayload.lastPaymentMethod = initPayMethod;
            }
            tx.set(linkedDebtRef, debtPayload);

            if (saleData.amountPaid > 0) {
              const initPayId = `pay_init_${saleData.saleId}`;
              const initPayPayload: Record<string, unknown> = {
                id: initPayId,
                debtId: linkedDebtId,
                businessId: params.businessId,
                ownerId: params.ownerId,
                createdBy: params.actorUid,
                debtType: 'customer',
                counterpartyName: safeCustomerName,
                amountPaid: saleData.amountPaid,
                paymentDate: saleData.saleDate,
                paymentMethod: initPayMethod,
                remainingBalanceAfter: saleData.balanceDue,
                saleId: saleData.saleId,
                notes: clampStr(`Initial deposit on ${saleData.invoiceNumber}`, 500),
                recordedAtIso: registeredAtIso,
                createdAt: serverTimestamp(),
              };
              if (saleData.currency) initPayPayload.currency = saleData.currency;
              tx.set(doc(db, 'debt_payments', initPayId), initPayPayload);
            }
          }

          tx.set(doc(db, 'audit_logs', logId), {
            id: logId,
            businessId: params.businessId,
            ownerId: params.ownerId,
            actorUid: params.actorUid,
            action: 'SALE_RECORDED',
            entityType: 'sale',
            entityId: saleData.saleId,
            details: clampStr(
              `Invoice ${saleData.invoiceNumber} for ${saleData.customerName}: total ${saleData.totalAmount} (${saleData.paymentStatus})`,
              500,
            ),
            createdAt: serverTimestamp(),
          });
          return lowStockAlerts;
        }).then((triggeredLowStock) => {
          void emitInstantBusinessEvent({
            ownerId: params.ownerId,
            businessId: params.businessId,
            businessName: 'NEXORA MAX',
            eventType: 'new_order_received',
            entityId: saleData.saleId,
            dedupeKey: saleData.saleId,
            currency: saleData.currency,
            amount: saleData.totalAmount,
            customerName: saleData.customerName,
            orderNumber: saleData.invoiceNumber,
            route: '/sales',
          }).catch(() => undefined);

          for (const ls of triggeredLowStock || []) {
            void emitInstantBusinessEvent({
              ownerId: params.ownerId,
              businessId: params.businessId,
              businessName: 'NEXORA MAX',
              eventType: 'low_stock_reached',
              entityId: ls.productId,
              dedupeKey: `${saleData.saleId}_${ls.remainingQty}`,
              productName: ls.productName,
              quantity: ls.remainingQty,
              minStockLevel: ls.minStockLevel,
              route: '/inventory',
            }).catch(() => undefined);
          }
        });
      },
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith('Insufficient stock') ||
        error.message.startsWith('At least one product') ||
        error.message.startsWith('Maximum 100') ||
        error.message.startsWith('Selected product') ||
        error.message.startsWith('Business and user') ||
        error.message.startsWith('Enter a valid') ||
        error.message.startsWith('Discount cannot') ||
        error.message.startsWith('Amount paid cannot') ||
        error.message.startsWith('Sale amount exceeds'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, 'sales');
  }
}

export async function recordDebtPaymentAtomic(
  sale: Sale,
  paymentAmount: number,
  paymentMethod: PaymentMethod,
  actorUid: string,
  clientTxId?: string,
): Promise<OfflineMutationResult> {
  if (sale.paymentStatus === 'paid') {
    throw new Error('This invoice is already fully paid.');
  }
  const safePayment = Math.max(0.01, roundCurrency(paymentAmount));

  try {
    return await recordDebtPaymentOfflineFirst({
      sale,
      paymentAmount: safePayment,
      paymentMethod,
      actorUid,
      clientTxId,
      liveCommitFn: async () => {
        const topSaleRef = doc(db, 'sales', sale.id);
        const subRef = doc(db, 'businesses', sale.businessId, 'sales', sale.id);
        const linkedDebtId = sale.linkedDebtId || getLinkedSaleDebtId(sale.id);
        const linkedDebtRef = doc(db, 'debts', linkedDebtId);
        const logId = generateEntityId('log');
        const payId = generateEntityId('dpay');
        const safeDebtPayMethod: DebtPaymentMethod =
          paymentMethod === 'credit' ? 'cash' : paymentMethod;
        const payDate = todayIsoDate();
        const recordedAtIso = new Date().toISOString();

        await runTransaction(db, async (tx) => {
          const [topSnap, subSnap, linkedDebtSnap] = await Promise.all([
            tx.get(topSaleRef),
            tx.get(subRef),
            tx.get(linkedDebtRef),
          ]);
          const liveSale = topSnap.exists()
            ? (topSnap.data() as Sale)
            : subSnap.exists()
              ? (subSnap.data() as Sale)
              : null;
          if (!liveSale) {
            throw new Error('Invoice record could not be found.');
          }
          if (liveSale.paymentStatus === 'paid' || liveSale.balanceDue <= 0) {
            return;
          }
          const newPaid = Math.min(liveSale.totalAmount, safeAddMoney(liveSale.amountPaid, safePayment));
          const newBalance = Math.max(0, safeSubtractMoney(liveSale.totalAmount, newPaid));
          const newStatus: Sale['paymentStatus'] = newBalance === 0 ? 'paid' : 'partial';
          const paymentPatch = {
            amountPaid: newPaid,
            balanceDue: newBalance,
            paymentStatus: newStatus,
            paymentMethod,
            updatedAt: serverTimestamp(),
          };
          if (topSnap.exists()) {
            tx.update(topSaleRef, paymentPatch);
          }
          if (subSnap.exists()) {
            tx.update(subRef, paymentPatch);
          }

          if (linkedDebtSnap.exists()) {
            const liveDebt = linkedDebtSnap.data() as DebtRecord;
            if (liveDebt.remainingBalance > 0) {
              const debtMath = applyDebtPaymentMath(
                liveDebt.originalAmount,
                liveDebt.amountPaid,
                Math.min(safePayment, liveDebt.remainingBalance),
              );
              if (debtMath.valid) {
                tx.update(linkedDebtRef, {
                  amountPaid: debtMath.nextAmountPaid,
                  remainingBalance: debtMath.nextRemainingBalance,
                  status: classifyDebtStatus({
                    originalAmount: liveDebt.originalAmount,
                    amountPaid: debtMath.nextAmountPaid,
                    remainingBalance: debtMath.nextRemainingBalance,
                    debtDate: liveDebt.debtDate,
                    dueDate: liveDebt.dueDate,
                    todayIso: payDate,
                  }),
                  lastPaymentDate: payDate,
                  lastPaymentMethod: safeDebtPayMethod,
                  updatedAt: serverTimestamp(),
                });
                const payPayload: Record<string, unknown> = {
                  id: payId,
                  debtId: liveDebt.id,
                  businessId: liveSale.businessId,
                  ownerId: liveSale.ownerId,
                  createdBy: actorUid,
                  debtType: liveDebt.debtType,
                  counterpartyName: liveDebt.counterpartyName,
                  amountPaid: Math.min(safePayment, debtMath.previousBalance),
                  paymentDate: payDate,
                  paymentMethod: safeDebtPayMethod,
                  remainingBalanceAfter: debtMath.nextRemainingBalance,
                  saleId: liveSale.id,
                  notes: clampStr(`Payment for ${liveSale.invoiceNumber}`, 500),
                  recordedAtIso,
                  createdAt: serverTimestamp(),
                };
                if (liveDebt.currency || liveSale.currency) {
                  payPayload.currency = liveDebt.currency || liveSale.currency;
                }
                tx.set(doc(db, 'debt_payments', payId), payPayload);
              }
            }
          }

          tx.set(doc(db, 'audit_logs', logId), {
            id: logId,
            businessId: liveSale.businessId,
            ownerId: liveSale.ownerId,
            actorUid,
            action: 'DEBT_PAYMENT_RECORDED',
            entityType: 'sale',
            entityId: liveSale.id,
            details: clampStr(
              `Received ${safePayment} on ${liveSale.invoiceNumber}. Remaining balance: ${newBalance}`,
              500,
            ),
            createdAt: serverTimestamp(),
          });
        });
        void emitInstantBusinessEvent({
          ownerId: sale.ownerId,
          businessId: sale.businessId,
          businessName: 'NEXORA MAX',
          eventType: 'debt_payment_received',
          entityId: sale.id,
          dedupeKey: payId,
          currency: sale.currency,
          amount: safePayment,
          customerName: sale.customerName,
          route: '/debts',
        }).catch(() => undefined);
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Invoice record')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `sales/${sale.id}`);
  }
}

// ---------------------------------------------------------------------------
// Smart Debt Management (Madeni ya Wateja & Madeni ya Biashara)
// ---------------------------------------------------------------------------

export async function createDebtAtomic(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  debtType: DebtType;
  counterpartyName: string;
  phone?: string;
  originalAmount: number;
  currency?: SupportedCurrency;
  debtDate: string;
  dueDate: string;
  notes?: string;
  whatsappReminderOptIn?: boolean;
  autoReminderEnabled?: boolean;
  clientTxId?: string;
}): Promise<OfflineMutationResult> {
  const safeName = clampStr(params.counterpartyName, FIELD_LIMITS.CUSTOMER_NAME_MAX);
  if (!safeName) {
    throw new Error('Counterparty name is required.');
  }
  const safeAmount = roundCurrency(Number(params.originalAmount));
  if (!Number.isFinite(safeAmount) || safeAmount <= 0) {
    throw new Error('Debt amount must be greater than zero.');
  }
  if (!isValidIsoDateYmd(params.debtDate) || !isValidIsoDateYmd(params.dueDate)) {
    throw new Error('Valid debt date and due date are required.');
  }
  if (params.dueDate < params.debtDate) {
    throw new Error('Payment due date cannot be earlier than the debt date.');
  }

  try {
    return await createDebtOfflineFirst({
      businessId: params.businessId,
      ownerId: params.ownerId,
      actorUid: params.actorUid,
      debtType: params.debtType,
      counterpartyName: safeName,
      phone: params.phone,
      originalAmount: safeAmount,
      currency: params.currency,
      debtDate: params.debtDate,
      dueDate: params.dueDate,
      notes: params.notes,
      whatsappReminderOptIn: params.whatsappReminderOptIn,
      autoReminderEnabled: params.autoReminderEnabled,
      clientTxId: params.clientTxId,
      liveCommitFn: async (debtId, registeredAtIso) => {
        const logId = generateEntityId('log');
        const initialStatus = classifyDebtStatus({
          originalAmount: safeAmount,
          amountPaid: 0,
          remainingBalance: safeAmount,
          debtDate: params.debtDate,
          dueDate: params.dueDate,
          todayIso: todayIsoDate(),
        });

        const payload: Record<string, unknown> = {
          id: debtId,
          businessId: params.businessId,
          ownerId: params.ownerId,
          createdBy: params.actorUid,
          debtType: params.debtType,
          counterpartyName: safeName,
          originalAmount: safeAmount,
          amountPaid: 0,
          remainingBalance: safeAmount,
          debtDate: params.debtDate,
          dueDate: params.dueDate,
          status: initialStatus,
          registeredAtIso,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (params.currency) payload.currency = params.currency;
        if (params.phone && params.phone.trim()) {
          payload.phone = clampStr(params.phone, FIELD_LIMITS.PHONE_MAX);
        }
        if (params.notes && params.notes.trim()) {
          payload.notes = clampStr(params.notes, FIELD_LIMITS.NOTES_MAX);
        }
        if (typeof params.whatsappReminderOptIn === 'boolean') {
          payload.whatsappReminderOptIn = params.whatsappReminderOptIn;
        }
        if (typeof params.autoReminderEnabled === 'boolean') {
          payload.autoReminderEnabled = params.autoReminderEnabled;
        }

        const batch = writeBatch(db);
        batch.set(doc(db, 'debts', debtId), payload);
        batch.set(doc(db, 'audit_logs', logId), {
          id: logId,
          businessId: params.businessId,
          ownerId: params.ownerId,
          actorUid: params.actorUid,
          action: 'DEBT_RECORDED',
          entityType: 'debt',
          entityId: debtId,
          details: clampStr(
            `Recorded ${params.debtType} debt for ${safeName}: ${safeAmount} (due ${params.dueDate})`,
            500,
          ),
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      },
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('required') ||
        error.message.includes('greater than zero') ||
        error.message.includes('earlier than'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, 'debts');
  }
}

export async function recordDebtEntryPaymentAtomic(params: {
  debt: DebtRecord;
  amountPaid: number;
  paymentMethod: DebtPaymentMethod;
  paymentDate: string;
  notes?: string;
  actorUid: string;
  clientTxId?: string;
}): Promise<OfflineMutationResult> {
  const mathCheck = applyDebtPaymentMath(
    params.debt.originalAmount,
    params.debt.amountPaid,
    params.amountPaid,
  );
  if (!mathCheck.valid) {
    throw new Error(mathCheck.reason || 'Invalid debt payment amount.');
  }
  const safePayDate = isValidIsoDateYmd(params.paymentDate) ? params.paymentDate : todayIsoDate();
  const safePayAmt = roundCurrency(params.amountPaid);

  try {
    const result = await recordDebtEntryPaymentOfflineFirst({
      debt: params.debt,
      amountPaid: safePayAmt,
      paymentMethod: params.paymentMethod,
      paymentDate: safePayDate,
      notes: params.notes,
      actorUid: params.actorUid,
      clientTxId: params.clientTxId,
      liveCommitFn: async (paymentId, recordedAtIso) => {
        const debtRef = doc(db, 'debts', params.debt.id);
        const paymentRef = doc(db, 'debt_payments', paymentId);
        const logId = generateEntityId('log');

        await runTransaction(db, async (tx) => {
          const [paySnap, debtSnap] = await Promise.all([tx.get(paymentRef), tx.get(debtRef)]);
          if (paySnap.exists()) return;
          if (!debtSnap.exists()) {
            throw new Error('Debt record could not be found.');
          }
          const liveDebt = debtSnap.data() as DebtRecord;
          const topSaleRef = liveDebt.saleId ? doc(db, 'sales', liveDebt.saleId) : null;
          const subSaleRef = liveDebt.saleId
            ? doc(db, 'businesses', liveDebt.businessId, 'sales', liveDebt.saleId)
            : null;
          const [topSaleSnap, subSaleSnap] = await Promise.all([
            topSaleRef ? tx.get(topSaleRef) : Promise.resolve(null),
            subSaleRef ? tx.get(subSaleRef) : Promise.resolve(null),
          ]);

          if (liveDebt.remainingBalance <= 0 || liveDebt.status === 'paid') {
            throw new Error('This debt is already fully paid.');
          }
          const txMath = applyDebtPaymentMath(
            liveDebt.originalAmount,
            liveDebt.amountPaid,
            safePayAmt,
          );
          if (!txMath.valid) {
            throw new Error(txMath.reason || 'Payment exceeds remaining debt balance.');
          }

          const nextStatus = classifyDebtStatus({
            originalAmount: liveDebt.originalAmount,
            amountPaid: txMath.nextAmountPaid,
            remainingBalance: txMath.nextRemainingBalance,
            debtDate: liveDebt.debtDate,
            dueDate: liveDebt.dueDate,
            todayIso: todayIsoDate(),
          });

          tx.update(debtRef, {
            amountPaid: txMath.nextAmountPaid,
            remainingBalance: txMath.nextRemainingBalance,
            status: nextStatus,
            lastPaymentDate: safePayDate,
            lastPaymentMethod: params.paymentMethod,
            updatedAt: serverTimestamp(),
          });

          const paymentPayload: Record<string, unknown> = {
            id: paymentId,
            debtId: liveDebt.id,
            businessId: liveDebt.businessId,
            ownerId: liveDebt.ownerId,
            createdBy: params.actorUid,
            debtType: liveDebt.debtType,
            counterpartyName: liveDebt.counterpartyName,
            amountPaid: safePayAmt,
            paymentDate: safePayDate,
            paymentMethod: params.paymentMethod,
            remainingBalanceAfter: txMath.nextRemainingBalance,
            recordedAtIso,
            createdAt: serverTimestamp(),
          };
          if (liveDebt.currency) paymentPayload.currency = liveDebt.currency;
          if (liveDebt.saleId) paymentPayload.saleId = liveDebt.saleId;
          if (params.notes && params.notes.trim()) {
            paymentPayload.notes = clampStr(params.notes, FIELD_LIMITS.NOTES_MAX);
          }
          tx.set(paymentRef, paymentPayload);

          const salePatch = {
            amountPaid: txMath.nextAmountPaid,
            balanceDue: txMath.nextRemainingBalance,
            paymentStatus: txMath.isFullyPaid ? ('paid' as const) : ('partial' as const),
            paymentMethod: params.paymentMethod,
            updatedAt: serverTimestamp(),
          };
          if (topSaleRef && topSaleSnap?.exists()) {
            tx.update(topSaleRef, salePatch);
          }
          if (subSaleRef && subSaleSnap?.exists()) {
            tx.update(subSaleRef, salePatch);
          }

          tx.set(doc(db, 'audit_logs', logId), {
            id: logId,
            businessId: liveDebt.businessId,
            ownerId: liveDebt.ownerId,
            actorUid: params.actorUid,
            action: 'DEBT_PAYMENT_RECORDED',
            entityType: 'debt_payment',
            entityId: paymentId,
            details: clampStr(
              `Paid ${safePayAmt} for ${liveDebt.counterpartyName}. Remaining balance: ${txMath.nextRemainingBalance}`,
              500,
            ),
            createdAt: serverTimestamp(),
          });
        });
      },
    });
    if (mathCheck.isFullyPaid) {
      void reconcileDebtNotificationsAfterMutation({
        debtId: params.debt.id,
        businessId: params.debt.businessId,
        isPaid: true,
      });
    }
    return result;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Debt record') ||
        error.message.includes('fully paid') ||
        error.message.includes('exceeds') ||
        error.message.includes('greater than zero'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `debts/${params.debt.id}`);
  }
}

export async function updateDebtDetails(
  debt: DebtRecord,
  updates: {
    counterpartyName: string;
    phone?: string;
    dueDate: string;
    notes?: string;
    whatsappReminderOptIn?: boolean;
    autoReminderEnabled?: boolean;
  },
  actorUid: string,
) {
  const safeName = clampStr(updates.counterpartyName, FIELD_LIMITS.CUSTOMER_NAME_MAX);
  if (!safeName) {
    throw new Error('Counterparty name is required.');
  }
  if (!isValidIsoDateYmd(updates.dueDate) || updates.dueDate < debt.debtDate) {
    throw new Error('Payment due date cannot be earlier than the debt date.');
  }

  const nextStatus = classifyDebtStatus({
    originalAmount: debt.originalAmount,
    amountPaid: debt.amountPaid,
    remainingBalance: debt.remainingBalance,
    debtDate: debt.debtDate,
    dueDate: updates.dueDate,
    todayIso: todayIsoDate(),
  });

  const batch = writeBatch(db);
  const logId = generateEntityId('log');
  const debtPatch: Record<string, unknown> = {
    counterpartyName: safeName,
    phone: updates.phone?.trim() ? clampStr(updates.phone, FIELD_LIMITS.PHONE_MAX) : deleteField(),
    dueDate: updates.dueDate,
    status: nextStatus,
    notes: updates.notes?.trim() ? clampStr(updates.notes, FIELD_LIMITS.NOTES_MAX) : deleteField(),
    updatedAt: serverTimestamp(),
  };
  if (typeof updates.whatsappReminderOptIn === 'boolean') {
    debtPatch.whatsappReminderOptIn = updates.whatsappReminderOptIn;
  }
  if (typeof updates.autoReminderEnabled === 'boolean') {
    debtPatch.autoReminderEnabled = updates.autoReminderEnabled;
  }
  batch.update(doc(db, 'debts', debt.id), debtPatch);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: debt.businessId,
    ownerId: debt.ownerId,
    actorUid,
    action: 'DEBT_UPDATED',
    entityType: 'debt',
    entityId: debt.id,
    details: clampStr(`Updated debt details for ${safeName} (due ${updates.dueDate})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    if (updates.dueDate !== debt.dueDate) {
      void reconcileDebtNotificationsAfterMutation({
        debtId: debt.id,
        businessId: debt.businessId,
        dueDateChanged: true,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `debts/${debt.id}`);
  }
}

export async function updateSaleWhatsAppReceiptStatus(params: {
  saleId: string;
  businessId: string;
  receiptNumber?: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  sentAtIso?: string;
}): Promise<void> {
  const patch: Record<string, unknown> = {
    receiptWhatsAppStatus: params.status,
    updatedAt: serverTimestamp(),
  };
  if (params.receiptNumber) patch.receiptNumber = clampStr(params.receiptNumber, 64);
  if (params.sentAtIso) patch.receiptWhatsAppSentAtIso = clampStr(params.sentAtIso, 64);

  const topRef = doc(db, 'sales', params.saleId);
  const subRef = doc(db, 'businesses', params.businessId, 'sales', params.saleId);
  await Promise.allSettled([updateDoc(topRef, patch), updateDoc(subRef, patch)]);
}

export async function updateDebtWhatsAppStatus(params: {
  debtId: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  kind: 'reminder' | 'payment_confirmation';
  sentAtIso?: string;
}): Promise<void> {
  const nowIso = params.sentAtIso || new Date().toISOString();
  const patch: Record<string, unknown> = {
    lastWhatsappStatus: params.status,
    updatedAt: serverTimestamp(),
  };
  if (params.kind === 'reminder') {
    patch.lastWhatsappReminderAtIso = nowIso;
  } else {
    patch.lastWhatsappPaymentConfirmAtIso = nowIso;
  }
  await updateDoc(doc(db, 'debts', params.debtId), patch).catch(() => undefined);
}

export async function deleteDebt(debt: DebtRecord, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'debts', debt.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: debt.businessId,
    ownerId: debt.ownerId,
    actorUid,
    action: 'DEBT_DELETED',
    entityType: 'debt',
    entityId: debt.id,
    details: clampStr(`Deleted ${debt.debtType} debt record for ${debt.counterpartyName}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    void reconcileDebtNotificationsAfterMutation({
      debtId: debt.id,
      businessId: debt.businessId,
      deleted: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `debts/${debt.id}`);
  }
}

// ---------------------------------------------------------------------------
// Purchases (POs + Atomic Stock Receive)
// ---------------------------------------------------------------------------
export async function createPurchase(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  supplierName: string;
  product: Product;
  quantity: number;
  unitCost: number;
  paymentStatus: 'paid' | 'unpaid';
  currency?: SupportedCurrency;
  purchaseDate: string;
  dueDate?: string;
  notes?: string;
}): Promise<string> {
  const purchaseId = generateEntityId('po');
  const logId = generateEntityId('log');
  const orderNumber = generateInvoiceNumber('PO');
  const batch = writeBatch(db);

  const qty = Math.max(0.01, roundCurrency(params.quantity));
  const unitCost = Math.max(0, roundCurrency(params.unitCost));
  const totalCost = safeMultiplyMoney(qty, unitCost);

  const payload: Record<string, unknown> = {
    id: purchaseId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    orderNumber,
    supplierName: clampStr(params.supplierName, FIELD_LIMITS.SUPPLIER_NAME_MAX),
    productId: params.product.id,
    productName: clampStr(params.product.name, FIELD_LIMITS.PRODUCT_NAME_MAX),
    quantity: qty,
    unitCost,
    totalCost,
    paymentStatus: params.paymentStatus,
    status: 'ordered',
    purchaseDate: params.purchaseDate,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (params.currency) {
    payload.currency = params.currency;
  }
  if (params.dueDate && params.dueDate.trim().length >= 8) {
    payload.dueDate = clampStr(params.dueDate, 32);
  }
  if (params.notes && params.notes.trim()) {
    payload.notes = clampStr(params.notes, FIELD_LIMITS.NOTES_MAX);
  }

  batch.set(doc(db, 'purchases', purchaseId), payload);

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'PURCHASE_CREATED',
    entityType: 'purchase',
    entityId: purchaseId,
    details: clampStr(`PO ${orderNumber}: ${qty} ${params.product.unit} of ${params.product.name}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return purchaseId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `purchases/${purchaseId}`);
  }
}

export async function receivePurchaseAtomic(
  purchase: Purchase,
  product: Product | undefined,
  actorUid: string,
) {
  if (purchase.status === 'received') return;
  const logId = generateEntityId('log');
  const batch = writeBatch(db);

  batch.update(doc(db, 'purchases', purchase.id), {
    status: 'received',
    updatedAt: serverTimestamp(),
  });

  if (product) {
    batch.update(doc(db, 'products', product.id), {
      quantity: safeAddMoney(product.quantity, purchase.quantity),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: purchase.businessId,
    ownerId: purchase.ownerId,
    actorUid,
    action: 'PURCHASE_RECEIVED',
    entityType: 'purchase',
    entityId: purchase.id,
    details: clampStr(`Received PO ${purchase.orderNumber} (+${purchase.quantity} ${purchase.productName})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `purchases/${purchase.id}`);
  }
}

export async function updatePurchasePaymentStatus(
  purchase: Purchase,
  paymentStatus: 'paid' | 'unpaid',
) {
  try {
    await updateDoc(doc(db, 'purchases', purchase.id), {
      paymentStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `purchases/${purchase.id}`);
  }
}

export async function deletePurchase(purchase: Purchase, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'purchases', purchase.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: purchase.businessId,
    ownerId: purchase.ownerId,
    actorUid,
    action: 'PURCHASE_DELETED',
    entityType: 'purchase',
    entityId: purchase.id,
    details: clampStr(`Deleted PO ${purchase.orderNumber}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `purchases/${purchase.id}`);
  }
}

// ---------------------------------------------------------------------------
// Income Tracking
// ---------------------------------------------------------------------------
export async function createIncome(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  title: string;
  source: IncomeSource;
  amount: number;
  payer?: string;
  paymentMethod: IncomePaymentMethod;
  currency?: SupportedCurrency;
  incomeDate: string;
  notes?: string;
}): Promise<string> {
  const incomeId = generateEntityId('inc');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  const safeAmount = Math.max(0.01, roundCurrency(params.amount));

  const payload: Record<string, unknown> = {
    id: incomeId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    title: clampStr(params.title, FIELD_LIMITS.EXPENSE_TITLE_MAX),
    source: params.source,
    amount: safeAmount,
    paymentMethod: params.paymentMethod,
    incomeDate: params.incomeDate,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (params.currency) {
    payload.currency = params.currency;
  }
  if (params.payer && params.payer.trim()) {
    payload.payer = clampStr(params.payer, 120);
  }
  if (params.notes && params.notes.trim()) {
    payload.notes = clampStr(params.notes, FIELD_LIMITS.NOTES_MAX);
  }

  batch.set(doc(db, 'incomes', incomeId), payload);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'INCOME_RECORDED',
    entityType: 'income',
    entityId: incomeId,
    details: clampStr(`Recorded income ${params.title} (${params.source}): ${safeAmount}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return incomeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `incomes/${incomeId}`);
  }
}

export async function updateIncome(
  income: Income,
  updates: {
    title: string;
    source: IncomeSource;
    amount: number;
    payer?: string;
    paymentMethod: IncomePaymentMethod;
    incomeDate: string;
    notes?: string;
  },
  actorUid: string,
) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  const safeAmount = Math.max(0.01, roundCurrency(updates.amount));

  const payload: Record<string, unknown> = {
    title: clampStr(updates.title, FIELD_LIMITS.EXPENSE_TITLE_MAX),
    source: updates.source,
    amount: safeAmount,
    paymentMethod: updates.paymentMethod,
    incomeDate: updates.incomeDate,
    updatedAt: serverTimestamp(),
  };
  if (updates.payer !== undefined) {
    payload.payer = clampStr(updates.payer, 120);
  }
  if (updates.notes !== undefined) {
    payload.notes = clampStr(updates.notes, FIELD_LIMITS.NOTES_MAX);
  }

  batch.update(doc(db, 'incomes', income.id), payload);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: income.businessId,
    ownerId: income.ownerId,
    actorUid,
    action: 'INCOME_UPDATED',
    entityType: 'income',
    entityId: income.id,
    details: clampStr(`Updated income ${updates.title}: ${safeAmount}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `incomes/${income.id}`);
  }
}

export async function deleteIncome(income: Income, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'incomes', income.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: income.businessId,
    ownerId: income.ownerId,
    actorUid,
    action: 'INCOME_DELETED',
    entityType: 'income',
    entityId: income.id,
    details: clampStr(`Deleted income ${income.title} (${income.amount})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `incomes/${income.id}`);
  }
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------
export async function createExpense(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  title: string;
  category: ExpenseCategory;
  amount: number;
  vendor?: string;
  paymentMethod: ExpensePaymentMethod;
  reference?: string;
  currency?: SupportedCurrency;
  expenseDate: string;
  expenseTime?: string;
  customCategoryLabel?: string;
  dueDate?: string;
  paymentStatus?: ExpensePaymentStatus;
  obligationType?: ExpenseObligationType;
  notes?: string;
  receiptUrl?: string;
  receiptPublicId?: string;
  inputSource?: Expense['inputSource'];
  clientTxId?: string;
}): Promise<OfflineMutationResult> {
  const cleanDueDate =
    params.dueDate && params.dueDate.trim().length >= 8
      ? clampStr(params.dueDate, 32)
      : undefined;
  try {
    return await createExpenseOfflineFirst({
      ...params,
      dueDate: cleanDueDate,
      liveCommitFn: async (expenseId) => {
        const logId = generateEntityId('log');
        const batch = writeBatch(db);
        const safeAmount = Math.max(0.01, roundCurrency(params.amount));
        const payload: Record<string, unknown> = {
          id: expenseId,
          businessId: params.businessId,
          ownerId: params.ownerId,
          createdBy: params.actorUid,
          title: clampStr(params.title, FIELD_LIMITS.EXPENSE_TITLE_MAX),
          category: params.category,
          amount: safeAmount,
          paymentMethod: params.paymentMethod,
          expenseDate: params.expenseDate,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (params.currency) payload.currency = params.currency;
        if (params.expenseTime && params.expenseTime.trim()) payload.expenseTime = clampStr(params.expenseTime, 12);
        if (params.customCategoryLabel && params.customCategoryLabel.trim()) {
          payload.customCategoryLabel = clampStr(params.customCategoryLabel, 60);
        }
        if (params.vendor && params.vendor.trim()) payload.vendor = clampStr(params.vendor, FIELD_LIMITS.VENDOR_MAX);
        if (params.reference && params.reference.trim()) {
          payload.reference = clampStr(params.reference, FIELD_LIMITS.REFERENCE_MAX);
        }
        if (cleanDueDate) payload.dueDate = cleanDueDate;
        if (params.paymentStatus) payload.paymentStatus = params.paymentStatus;
        if (params.obligationType) payload.obligationType = params.obligationType;
        if (params.notes && params.notes.trim()) payload.notes = clampStr(params.notes, FIELD_LIMITS.NOTES_MAX);
        if (params.receiptUrl && params.receiptUrl.trim()) payload.receiptUrl = clampStr(params.receiptUrl, 600);
        if (params.receiptPublicId && params.receiptPublicId.trim()) payload.receiptPublicId = clampStr(params.receiptPublicId, 240);
        if (params.inputSource) payload.inputSource = params.inputSource;

        batch.set(doc(db, 'expenses', expenseId), payload);
        batch.set(doc(db, 'audit_logs', logId), {
          id: logId,
          businessId: params.businessId,
          ownerId: params.ownerId,
          actorUid: params.actorUid,
          action: 'EXPENSE_RECORDED',
          entityType: 'expense',
          entityId: expenseId,
          details: clampStr(`Logged expense ${params.title} (${params.category}): ${safeAmount}`, 500),
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'expenses');
  }
}

export async function updateExpense(
  expense: Expense,
  updates: {
    title: string;
    category: ExpenseCategory;
    amount: number;
    vendor?: string;
    paymentMethod: ExpensePaymentMethod;
    reference?: string;
    expenseDate: string;
    expenseTime?: string;
    customCategoryLabel?: string;
    dueDate?: string;
    paymentStatus?: ExpensePaymentStatus;
    obligationType?: ExpenseObligationType;
    notes?: string;
    receiptUrl?: string;
    receiptPublicId?: string;
    inputSource?: Expense['inputSource'];
  },
  actorUid: string,
  clientTxId?: string,
): Promise<OfflineMutationResult> {
  try {
    return await updateExpenseOfflineFirst({
      expense,
      updates,
      actorUid,
      clientTxId,
      liveCommitFn: async () => {
        const logId = generateEntityId('log');
        const batch = writeBatch(db);
        const safeAmount = Math.max(0.01, roundCurrency(updates.amount));
        const payload: Record<string, unknown> = {
          title: clampStr(updates.title, FIELD_LIMITS.EXPENSE_TITLE_MAX),
          category: updates.category,
          amount: safeAmount,
          paymentMethod: updates.paymentMethod,
          expenseDate: updates.expenseDate,
          updatedAt: serverTimestamp(),
        };
        if (updates.vendor !== undefined) payload.vendor = clampStr(updates.vendor, FIELD_LIMITS.VENDOR_MAX);
        if (updates.reference !== undefined) {
          payload.reference = clampStr(updates.reference, FIELD_LIMITS.REFERENCE_MAX);
        }
        if (updates.expenseTime !== undefined) {
          const cleanTime = updates.expenseTime.trim();
          payload.expenseTime = cleanTime ? clampStr(cleanTime, 12) : deleteField();
        }
        if (updates.customCategoryLabel !== undefined) {
          const cleanCustom = updates.customCategoryLabel.trim();
          payload.customCategoryLabel = cleanCustom ? clampStr(cleanCustom, 60) : deleteField();
        }
        if (updates.dueDate !== undefined) {
          const cleanDue = updates.dueDate.trim();
          payload.dueDate = cleanDue.length >= 8 ? clampStr(cleanDue, 32) : deleteField();
        }
        if (updates.paymentStatus !== undefined) {
          payload.paymentStatus = updates.paymentStatus;
        }
        if (updates.obligationType !== undefined) {
          payload.obligationType = updates.obligationType;
        }
        if (updates.notes !== undefined) payload.notes = clampStr(updates.notes, FIELD_LIMITS.NOTES_MAX);
        if (updates.receiptUrl !== undefined) {
          payload.receiptUrl = updates.receiptUrl.trim() ? clampStr(updates.receiptUrl, 600) : deleteField();
        }
        if (updates.receiptPublicId !== undefined) {
          payload.receiptPublicId = updates.receiptPublicId.trim()
            ? clampStr(updates.receiptPublicId, 240)
            : deleteField();
        }
        if (updates.inputSource !== undefined) {
          payload.inputSource = updates.inputSource;
        }

        batch.update(doc(db, 'expenses', expense.id), payload);
        batch.set(doc(db, 'audit_logs', logId), {
          id: logId,
          businessId: expense.businessId,
          ownerId: expense.ownerId,
          actorUid,
          action: 'EXPENSE_UPDATED',
          entityType: 'expense',
          entityId: expense.id,
          details: clampStr(`Updated expense ${updates.title}: ${safeAmount}`, 500),
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `expenses/${expense.id}`);
  }
}

export async function deleteExpense(expense: Expense, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'expenses', expense.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: expense.businessId,
    ownerId: expense.ownerId,
    actorUid,
    action: 'EXPENSE_DELETED',
    entityType: 'expense',
    entityId: expense.id,
    details: clampStr(`Deleted expense ${expense.title} (${expense.amount})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `expenses/${expense.id}`);
  }
}

export async function listCustomExpenseCategories(
  businessId: string,
  ownerId?: string,
): Promise<ExpenseCustomCategory[]> {
  try {
    const constraints = [where('businessId', '==', businessId)];
    if (ownerId) {
      constraints.push(where('ownerId', '==', ownerId));
    }
    const q = query(
      collection(db, 'expense_categories'),
      ...constraints,
      limit(60),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as ExpenseCustomCategory)
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'expense_categories');
    return [];
  }
}

export async function createCustomExpenseCategory(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  name: string;
}): Promise<ExpenseCustomCategory> {
  const cleanName = clampStr(params.name, 60);
  if (!cleanName) throw new Error('Category name is required.');
  const catId = generateEntityId('ecat');
  const record: ExpenseCustomCategory = {
    id: catId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    name: cleanName,
  };
  try {
    await setDoc(doc(db, 'expense_categories', catId), {
      ...record,
      createdAt: serverTimestamp(),
    });
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `expense_categories/${catId}`);
    throw error;
  }
}

export async function deleteCustomExpenseCategory(catId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'expense_categories', catId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `expense_categories/${catId}`);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Customers, Suppliers, Employees
// ---------------------------------------------------------------------------
export async function createCustomer(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  name: string;
  phone?: string;
  email?: string;
  location?: string;
  creditLimit: number;
  clientTxId?: string;
}): Promise<OfflineMutationResult> {
  try {
    return await createCustomerOfflineFirst({
      ...params,
      liveCommitFn: async (id) => {
        const logId = generateEntityId('log');
        const batch = writeBatch(db);
        const payload: Record<string, unknown> = {
          id,
          businessId: params.businessId,
          ownerId: params.ownerId,
          createdBy: params.actorUid,
          name: clampStr(params.name, 120),
          creditLimit: Math.max(0, roundCurrency(params.creditLimit)),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (params.phone && params.phone.trim()) payload.phone = clampStr(params.phone, 40);
        if (params.email && params.email.trim()) payload.email = clampStr(params.email, 120);
        if (params.location && params.location.trim()) payload.location = clampStr(params.location, 120);

        batch.set(doc(db, 'customers', id), payload);
        batch.set(doc(db, 'audit_logs', logId), {
          id: logId,
          businessId: params.businessId,
          ownerId: params.ownerId,
          actorUid: params.actorUid,
          action: 'CUSTOMER_CREATED',
          entityType: 'customer',
          entityId: id,
          details: clampStr(`Added customer ${params.name}`, 500),
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'customers');
  }
}

export async function updateCustomer(
  customer: Customer,
  updates: { name: string; phone?: string; email?: string; location?: string; creditLimit: number },
  clientTxId?: string,
  actorUid?: string,
): Promise<OfflineMutationResult> {
  try {
    return await updateCustomerOfflineFirst({
      customer,
      updates,
      actorUid,
      clientTxId,
      liveCommitFn: async () => {
        const payload: Record<string, unknown> = {
          name: clampStr(updates.name, 120),
          creditLimit: Math.max(0, roundCurrency(updates.creditLimit)),
          updatedAt: serverTimestamp(),
        };
        if (updates.phone !== undefined) payload.phone = clampStr(updates.phone, 40);
        if (updates.email !== undefined) payload.email = clampStr(updates.email, 120);
        if (updates.location !== undefined) payload.location = clampStr(updates.location, 120);
        await updateDoc(doc(db, 'customers', customer.id), payload);
      },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `customers/${customer.id}`);
  }
}

export async function deleteCustomer(customer: Customer, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'customers', customer.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: customer.businessId,
    ownerId: customer.ownerId,
    actorUid,
    action: 'CUSTOMER_DELETED',
    entityType: 'customer',
    entityId: customer.id,
    details: clampStr(`Deleted customer ${customer.name}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `customers/${customer.id}`);
  }
}

export async function createSupplier(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  name: string;
  category: string;
  phone?: string;
  email?: string;
  country?: string;
  verified: boolean;
}): Promise<string> {
  const id = generateEntityId('sup');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);

  const payload: Record<string, unknown> = {
    id,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    name: clampStr(params.name, 120),
    category: clampStr(params.category, 80),
    verified: Boolean(params.verified),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.phone && params.phone.trim()) payload.phone = clampStr(params.phone, 40);
  if (params.email && params.email.trim()) payload.email = clampStr(params.email, 120);
  if (params.country && params.country.trim()) payload.country = clampStr(params.country, 80);

  batch.set(doc(db, 'suppliers', id), payload);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'SUPPLIER_CREATED',
    entityType: 'supplier',
    entityId: id,
    details: clampStr(`Added supplier ${params.name} (${params.category})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `suppliers/${id}`);
  }
}

export async function updateSupplier(
  supplier: Supplier,
  updates: {
    name: string;
    category: string;
    phone?: string;
    email?: string;
    country?: string;
    verified: boolean;
  },
) {
  const payload: Record<string, unknown> = {
    name: clampStr(updates.name, 120),
    category: clampStr(updates.category, 80),
    verified: Boolean(updates.verified),
    updatedAt: serverTimestamp(),
  };
  if (updates.phone !== undefined) payload.phone = clampStr(updates.phone, 40);
  if (updates.email !== undefined) payload.email = clampStr(updates.email, 120);
  if (updates.country !== undefined) payload.country = clampStr(updates.country, 80);

  try {
    await updateDoc(doc(db, 'suppliers', supplier.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `suppliers/${supplier.id}`);
  }
}

export async function deleteSupplier(supplier: Supplier, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'suppliers', supplier.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: supplier.businessId,
    ownerId: supplier.ownerId,
    actorUid,
    action: 'SUPPLIER_DELETED',
    entityType: 'supplier',
    entityId: supplier.id,
    details: clampStr(`Deleted supplier ${supplier.name}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `suppliers/${supplier.id}`);
  }
}

export async function createEmployee(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  fullName: string;
  jobTitle: string;
  department: string;
  phone?: string;
  monthlySalary: number;
}): Promise<string> {
  const id = generateEntityId('emp');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);

  const payload: Record<string, unknown> = {
    id,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    fullName: clampStr(params.fullName, 120),
    jobTitle: clampStr(params.jobTitle, 80),
    department: clampStr(params.department, 80),
    monthlySalary: Math.max(0, roundCurrency(params.monthlySalary)),
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.phone && params.phone.trim()) payload.phone = clampStr(params.phone, 40);

  batch.set(doc(db, 'employees', id), payload);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'EMPLOYEE_CREATED',
    entityType: 'employee',
    entityId: id,
    details: clampStr(`Added employee ${params.fullName} (${params.jobTitle})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `employees/${id}`);
  }
}

export async function updateEmployee(
  employee: Employee,
  updates: {
    fullName: string;
    jobTitle: string;
    department: string;
    phone?: string;
    monthlySalary: number;
    status: 'active' | 'inactive';
  },
) {
  const payload: Record<string, unknown> = {
    fullName: clampStr(updates.fullName, 120),
    jobTitle: clampStr(updates.jobTitle, 80),
    department: clampStr(updates.department, 80),
    monthlySalary: Math.max(0, roundCurrency(updates.monthlySalary)),
    status: updates.status,
    updatedAt: serverTimestamp(),
  };
  if (updates.phone !== undefined) payload.phone = clampStr(updates.phone, 40);

  try {
    await updateDoc(doc(db, 'employees', employee.id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `employees/${employee.id}`);
  }
}

export async function deleteEmployee(employee: Employee, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'employees', employee.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: employee.businessId,
    ownerId: employee.ownerId,
    actorUid,
    action: 'EMPLOYEE_DELETED',
    entityType: 'employee',
    entityId: employee.id,
    details: clampStr(`Removed employee ${employee.fullName}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `employees/${employee.id}`);
  }
}

// ---------------------------------------------------------------------------
// Agriculture (Farms, Crops, Harvests)
// ---------------------------------------------------------------------------
export async function createFarm(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  name: string;
  location: string;
  size: number;
  sizeUnit: 'acres' | 'hectares';
  managerName?: string;
}): Promise<string> {
  const id = generateEntityId('farm');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);

  const payload: Record<string, unknown> = {
    id,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    name: clampStr(params.name, 120),
    location: clampStr(params.location, 120),
    size: Math.max(0.01, roundCurrency(params.size)),
    sizeUnit: params.sizeUnit,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.managerName && params.managerName.trim()) {
    payload.managerName = clampStr(params.managerName, 100);
  }

  batch.set(doc(db, 'farms', id), payload);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'FARM_REGISTERED',
    entityType: 'farm',
    entityId: id,
    details: clampStr(`Registered farm ${params.name} (${params.size} ${params.sizeUnit})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `farms/${id}`);
  }
}

export async function deleteFarm(farm: Farm, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'farms', farm.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: farm.businessId,
    ownerId: farm.ownerId,
    actorUid,
    action: 'FARM_DELETED',
    entityType: 'farm',
    entityId: farm.id,
    details: clampStr(`Deleted farm ${farm.name}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `farms/${farm.id}`);
  }
}

export async function createCrop(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  farm: Farm;
  cropName: string;
  variety?: string;
  areaPlanted: number;
  plantedDate: string;
  expectedHarvestDate: string;
}): Promise<string> {
  const id = generateEntityId('crop');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);

  const payload: Record<string, unknown> = {
    id,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    farmId: params.farm.id,
    farmName: clampStr(params.farm.name, 120),
    cropName: clampStr(params.cropName, 100),
    areaPlanted: Math.max(0.01, roundCurrency(params.areaPlanted)),
    plantedDate: params.plantedDate,
    expectedHarvestDate: params.expectedHarvestDate,
    status: 'growing',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.variety && params.variety.trim()) {
    payload.variety = clampStr(params.variety, 80);
  }

  batch.set(doc(db, 'crops', id), payload);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'CROP_PLANTED',
    entityType: 'crop',
    entityId: id,
    details: clampStr(`Planted ${params.cropName} on ${params.farm.name}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `crops/${id}`);
  }
}

export async function updateCropStatus(crop: Crop, status: Crop['status']) {
  try {
    await updateDoc(doc(db, 'crops', crop.id), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `crops/${crop.id}`);
  }
}

export async function deleteCrop(crop: Crop, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'crops', crop.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: crop.businessId,
    ownerId: crop.ownerId,
    actorUid,
    action: 'CROP_DELETED',
    entityType: 'crop',
    entityId: crop.id,
    details: clampStr(`Deleted crop ${crop.cropName} (${crop.farmName})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `crops/${crop.id}`);
  }
}

export async function createHarvest(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  farmName: string;
  cropName: string;
  quantity: number;
  unit: string;
  qualityGrade: 'Grade A' | 'Grade B' | 'Grade C';
  estimatedValue: number;
  currency?: SupportedCurrency;
  harvestDate: string;
}): Promise<string> {
  const id = generateEntityId('harv');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);

  const payload: Record<string, unknown> = {
    id,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    farmName: clampStr(params.farmName, 120),
    cropName: clampStr(params.cropName, 100),
    quantity: Math.max(0.01, roundCurrency(params.quantity)),
    unit: clampStr(params.unit, 32),
    qualityGrade: params.qualityGrade,
    estimatedValue: Math.max(0, roundCurrency(params.estimatedValue)),
    harvestDate: params.harvestDate,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.currency) {
    payload.currency = params.currency;
  }

  batch.set(doc(db, 'harvests', id), payload);

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'HARVEST_RECORDED',
    entityType: 'harvest',
    entityId: id,
    details: clampStr(`Harvested ${params.quantity} ${params.unit} of ${params.cropName} (${params.qualityGrade})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `harvests/${id}`);
  }
}

export async function deleteHarvest(harvest: Harvest, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'harvests', harvest.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: harvest.businessId,
    ownerId: harvest.ownerId,
    actorUid,
    action: 'HARVEST_DELETED',
    entityType: 'harvest',
    entityId: harvest.id,
    details: clampStr(`Deleted harvest ${harvest.cropName} (${harvest.quantity} ${harvest.unit})`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `harvests/${harvest.id}`);
  }
}

// ---------------------------------------------------------------------------
// Logistics (Vehicles, Drivers, Shipments)
// ---------------------------------------------------------------------------
export async function createVehicle(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  registration: string;
  vehicleType: string;
  capacityKg: number;
  branchId?: string;
  branchName?: string;
  odometerKm?: number;
  assignedDriverUid?: string;
  assignedDriverName?: string;
}): Promise<string> {
  const res = await createVehicleOfflineFirst({
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    registration: params.registration,
    vehicleType: params.vehicleType,
    capacityKg: params.capacityKg,
    branchId: params.branchId,
    branchName: params.branchName,
    odometerKm: params.odometerKm,
    assignedDriverUid: params.assignedDriverUid,
    assignedDriverName: params.assignedDriverName,
    liveCommitFn: async (vehicleId: string) => {
      const logId = generateEntityId('log');
      const batch = writeBatch(db);

      const vehiclePayload: Record<string, unknown> = {
        id: vehicleId,
        businessId: params.businessId,
        ownerId: params.ownerId,
        createdBy: params.actorUid,
        registration: clampStr(params.registration, 40),
        vehicleType: clampStr(params.vehicleType, 60),
        capacityKg: Math.max(1, roundCurrency(params.capacityKg)),
        status: 'available',
        operationalStatus: 'offline',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const cleanBranchId = clampStr(params.branchId || '', 128);
      const cleanBranchName = clampStr(params.branchName || '', 120);
      const cleanDrvUid = clampStr(params.assignedDriverUid || '', 128);
      const cleanDrvName = clampStr(params.assignedDriverName || '', 120);
      if (cleanBranchId) vehiclePayload.branchId = cleanBranchId;
      if (cleanBranchName) vehiclePayload.branchName = cleanBranchName;
      if (
        typeof params.odometerKm === 'number' &&
        Number.isFinite(params.odometerKm) &&
        params.odometerKm >= 0
      ) {
        vehiclePayload.odometerKm = Math.round(params.odometerKm);
      }
      if (cleanDrvUid) vehiclePayload.assignedDriverUid = cleanDrvUid;
      if (cleanDrvName) vehiclePayload.assignedDriverName = cleanDrvName;

      batch.set(doc(db, 'vehicles', vehicleId), vehiclePayload);

      batch.set(doc(db, 'audit_logs', logId), {
        id: logId,
        businessId: params.businessId,
        ownerId: params.ownerId,
        actorUid: params.actorUid,
        action: 'VEHICLE_REGISTERED',
        entityType: 'vehicle',
        entityId: vehicleId,
        details: clampStr(
          `Registered vehicle ${params.registration} (${params.vehicleType})`,
          500,
        ),
        createdAt: serverTimestamp(),
      });

      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `vehicles/${vehicleId}`);
      }
    },
  });

  return res.vehicleId;
}

export async function updateVehicleStatus(vehicle: Vehicle, status: Vehicle['status']) {
  try {
    await updateDoc(doc(db, 'vehicles', vehicle.id), {
      status,
      ...(status === 'maintenance' ? { operationalStatus: 'offline' } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `vehicles/${vehicle.id}`);
  }
}

export async function deleteVehicle(vehicle: Vehicle, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'vehicles', vehicle.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: vehicle.businessId,
    ownerId: vehicle.ownerId,
    actorUid,
    action: 'VEHICLE_DELETED',
    entityType: 'vehicle',
    entityId: vehicle.id,
    details: clampStr(`Deleted vehicle ${vehicle.registration}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `vehicles/${vehicle.id}`);
  }
}

export async function createDriver(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  fullName: string;
  phone: string;
  licenseNo: string;
  driverEmail?: string;
  accountUid?: string;
}): Promise<string> {
  const id = generateEntityId('drv');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  const cleanEmail = clampStr(params.driverEmail || '', 254).toLowerCase();
  const cleanAccountUid = clampStr(params.accountUid || '', 128);

  const driverPayload: Record<string, unknown> = {
    id,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    fullName: clampStr(params.fullName, 120),
    phone: clampStr(params.phone, 40),
    licenseNo: clampStr(params.licenseNo, 60),
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (cleanEmail) driverPayload.driverEmail = cleanEmail;
  if (cleanAccountUid) driverPayload.accountUid = cleanAccountUid;

  batch.set(doc(db, 'drivers', id), driverPayload);

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'DRIVER_ADDED',
    entityType: 'driver',
    entityId: id,
    details: clampStr(`Added driver ${params.fullName}${cleanEmail ? ` (${cleanEmail})` : ''}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `drivers/${id}`);
  }
}

export async function updateDriverStatus(driver: Driver, status: Driver['status']) {
  try {
    await updateDoc(doc(db, 'drivers', driver.id), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `drivers/${driver.id}`);
  }
}

export async function deleteDriver(driver: Driver, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'drivers', driver.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: driver.businessId,
    ownerId: driver.ownerId,
    actorUid,
    action: 'DRIVER_DELETED',
    entityType: 'driver',
    entityId: driver.id,
    details: clampStr(`Deleted driver ${driver.fullName}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `drivers/${driver.id}`);
  }
}

function isValidLatLng(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export async function createShipment(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  cargoDescription: string;
  weightKg: number;
  origin: string;
  destination: string;
  originLat?: number;
  originLng?: number;
  destinationLat?: number;
  destinationLng?: number;
  currentLat?: number;
  currentLng?: number;
  vehicleReg?: string;
  driverName?: string;
  deliveryFee: number;
  currency?: SupportedCurrency;
  scheduledDate: string;
}): Promise<string> {
  const id = generateEntityId('shp');
  const logId = generateEntityId('log');
  const trackingCode = generateNxTrackingNumber([], undefined, SERVER_TRACKING_CODE_SUFFIX_LENGTH);
  const batch = writeBatch(db);

  const payload: Record<string, unknown> = {
    id,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    trackingCode,
    cargoDescription: clampStr(params.cargoDescription, 140),
    weightKg: Math.max(0.1, roundCurrency(params.weightKg)),
    origin: clampStr(params.origin, 120),
    destination: clampStr(params.destination, 120),
    deliveryFee: Math.max(0, roundCurrency(params.deliveryFee)),
    status: 'pending',
    scheduledDate: params.scheduledDate,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.currency) payload.currency = params.currency;
  if (params.vehicleReg && params.vehicleReg.trim()) payload.vehicleReg = clampStr(params.vehicleReg, 40);
  if (params.driverName && params.driverName.trim()) payload.driverName = clampStr(params.driverName, 120);
  if (isValidLatLng(params.originLat, params.originLng)) {
    payload.originLat = Number(params.originLat.toFixed(6));
    payload.originLng = Number((params.originLng as number).toFixed(6));
  }
  if (isValidLatLng(params.destinationLat, params.destinationLng)) {
    payload.destinationLat = Number(params.destinationLat.toFixed(6));
    payload.destinationLng = Number((params.destinationLng as number).toFixed(6));
  }
  if (isValidLatLng(params.currentLat, params.currentLng)) {
    payload.currentLat = Number(params.currentLat.toFixed(6));
    payload.currentLng = Number((params.currentLng as number).toFixed(6));
  }

  batch.set(doc(db, 'shipments', id), payload);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'SHIPMENT_CREATED',
    entityType: 'shipment',
    entityId: id,
    details: clampStr(`Shipment ${trackingCode}: ${params.origin} -> ${params.destination}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `shipments/${id}`);
  }
}

export async function updateShipmentCoordinates(
  shipment: Shipment,
  coords: {
    originLat?: number;
    originLng?: number;
    destinationLat?: number;
    destinationLng?: number;
    currentLat?: number;
    currentLng?: number;
  },
  actorUid: string,
) {
  if (shipment.status === 'delivered') {
    throw new Error('Delivered shipments cannot be modified.');
  }
  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (isValidLatLng(coords.originLat, coords.originLng)) {
    updates.originLat = Number(coords.originLat.toFixed(6));
    updates.originLng = Number((coords.originLng as number).toFixed(6));
  }
  if (isValidLatLng(coords.destinationLat, coords.destinationLng)) {
    updates.destinationLat = Number(coords.destinationLat.toFixed(6));
    updates.destinationLng = Number((coords.destinationLng as number).toFixed(6));
  }
  if (isValidLatLng(coords.currentLat, coords.currentLng)) {
    updates.currentLat = Number(coords.currentLat.toFixed(6));
    updates.currentLng = Number((coords.currentLng as number).toFixed(6));
  }

  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.update(doc(db, 'shipments', shipment.id), updates);
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: shipment.businessId,
    ownerId: shipment.ownerId,
    actorUid,
    action: 'SHIPMENT_ROUTE_UPDATED',
    entityType: 'shipment',
    entityId: shipment.id,
    details: clampStr(`Updated route coordinates for shipment ${shipment.trackingCode}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${shipment.id}`);
  }
}

export async function updateShipmentStatus(
  shipment: Shipment,
  status: Shipment['status'],
  actorUid: string,
) {
  if (shipment.status === 'delivered') return;
  const logId = generateEntityId('log');
  const batch = writeBatch(db);

  batch.update(doc(db, 'shipments', shipment.id), {
    status,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: shipment.businessId,
    ownerId: shipment.ownerId,
    actorUid,
    action: 'SHIPMENT_STATUS_UPDATED',
    entityType: 'shipment',
    entityId: shipment.id,
    details: clampStr(`Shipment ${shipment.trackingCode} marked ${status}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    void emitInstantBusinessEvent({
      ownerId: shipment.ownerId,
      businessId: shipment.businessId,
      businessName: 'NEXORA MAX',
      eventType: 'shipment_status_changed',
      entityId: shipment.id,
      dedupeKey: status,
      trackingCode: shipment.trackingCode,
      statusLabel: status.replace(/_/g, ' '),
      route: `/logistics?shipment=${encodeURIComponent(shipment.id)}`,
    }).catch(() => undefined);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `shipments/${shipment.id}`);
  }
}

export async function deleteShipment(shipment: Shipment, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'shipments', shipment.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: shipment.businessId,
    ownerId: shipment.ownerId,
    actorUid,
    action: 'SHIPMENT_DELETED',
    entityType: 'shipment',
    entityId: shipment.id,
    details: clampStr(`Deleted shipment ${shipment.trackingCode}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `shipments/${shipment.id}`);
  }
}

// ---------------------------------------------------------------------------
// B2B Marketplace (Listings + Orders)
// ---------------------------------------------------------------------------
export async function createMarketplaceListing(params: {
  id?: string;
  businessId: string;
  ownerId: string;
  actorUid: string;
  title: string;
  category: string;
  listingType: MarketplaceListing['listingType'];
  unit: string;
  unitPrice: number;
  availableQty: number;
  minOrderQty: number;
  sellerName: string;
  originCountry: string;
  currency?: SupportedCurrency;
  description?: string;
  imageUrls?: string[];
  thumbnailUrl?: string;
  videoUrl?: string;
  videoPosterUrl?: string;
  city?: string;
  region?: string;
  district?: string;
  sellerRoleType?: MarketplaceListing['sellerRoleType'];
  negotiable?: boolean;
  deliveryOptions?: string;
  agriSubcategory?: string;
  contactPhone?: string;
  contactEmail?: string;
  contactWhatsApp?: string;
  availability?: MarketplaceListing['availability'];
}): Promise<string> {
  const id = params.id && /^[a-zA-Z0-9_-]{3,128}$/.test(params.id) ? params.id : generateEntityId('lst');
  const logId = generateEntityId('log');
  const batch = writeBatch(db);

  const safeImages = (params.imageUrls || [])
    .map((u) => String(u || '').trim())
    .filter((u) => u.startsWith('https://') || u.startsWith('http://'))
    .slice(0, 8);

  const payload: Record<string, unknown> = {
    id,
    businessId: params.businessId,
    ownerId: params.ownerId,
    createdBy: params.actorUid,
    title: clampStr(params.title, 140),
    category: clampStr(params.category, 80),
    listingType: params.listingType,
    unit: clampStr(params.unit, 32),
    unitPrice: Math.max(0, roundCurrency(params.unitPrice)),
    availableQty: Math.max(0, roundCurrency(params.availableQty)),
    minOrderQty: Math.max(1, roundCurrency(params.minOrderQty)),
    sellerName: clampStr(params.sellerName, 120),
    originCountry: clampStr(params.originCountry, 80),
    status: params.availableQty <= 0 && params.availability !== 'made_to_order' ? 'sold_out' : 'active',
    moderationStatus: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.currency) payload.currency = params.currency;
  if (params.description?.trim()) payload.description = clampStr(params.description.trim(), 2000);
  if (safeImages.length > 0) {
    payload.imageUrls = safeImages;
    payload.thumbnailUrl = (params.thumbnailUrl && params.thumbnailUrl.startsWith('https://'))
      ? params.thumbnailUrl.slice(0, 1500)
      : safeImages[0];
  }
  if (params.videoUrl && params.videoUrl.startsWith('https://')) {
    payload.videoUrl = params.videoUrl.slice(0, 1500);
  }
  if (params.videoPosterUrl && params.videoPosterUrl.startsWith('https://')) {
    payload.videoPosterUrl = params.videoPosterUrl.slice(0, 1500);
  }
  if (params.city?.trim()) payload.city = clampStr(params.city.trim(), 100);
  if (params.region?.trim()) payload.region = clampStr(params.region.trim(), 80);
  if (params.district?.trim()) payload.district = clampStr(params.district.trim(), 80);
  if (params.sellerRoleType) payload.sellerRoleType = params.sellerRoleType;
  if (typeof params.negotiable === 'boolean') payload.negotiable = params.negotiable;
  if (params.deliveryOptions?.trim()) payload.deliveryOptions = clampStr(params.deliveryOptions.trim(), 160);
  if (params.agriSubcategory?.trim()) payload.agriSubcategory = clampStr(params.agriSubcategory.trim(), 64);
  if (params.contactPhone?.trim()) payload.contactPhone = clampStr(params.contactPhone.trim(), 40);
  if (params.contactEmail?.trim()) payload.contactEmail = clampStr(params.contactEmail.trim(), 160);
  if (params.contactWhatsApp?.trim()) payload.contactWhatsApp = clampStr(params.contactWhatsApp.trim(), 40);
  if (params.availability) payload.availability = params.availability;

  batch.set(doc(db, 'marketplace_listings', id), payload);

  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    actorUid: params.actorUid,
    action: 'LISTING_PUBLISHED',
    entityType: 'listing',
    entityId: id,
    details: clampStr(`Published marketplace listing ${params.title}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    void syncEntityMediaReferences({
      ownerId: params.ownerId,
      businessId: params.businessId,
      entityType: 'marketplace_listing',
      entityId: id,
      nextUrls: [...safeImages, params.thumbnailUrl, params.videoUrl, params.videoPosterUrl],
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `marketplace_listings/${id}`);
  }
}

export async function updateMarketplaceListing(
  listingId: string,
  patch: Partial<
    Pick<
      MarketplaceListing,
      | 'title'
      | 'category'
      | 'listingType'
      | 'unit'
      | 'unitPrice'
      | 'availableQty'
      | 'minOrderQty'
      | 'originCountry'
      | 'currency'
      | 'status'
      | 'description'
      | 'imageUrls'
      | 'thumbnailUrl'
      | 'videoUrl'
      | 'videoPosterUrl'
      | 'city'
      | 'region'
      | 'district'
      | 'sellerRoleType'
      | 'negotiable'
      | 'deliveryOptions'
      | 'agriSubcategory'
      | 'contactPhone'
      | 'contactEmail'
      | 'contactWhatsApp'
      | 'availability'
    >
  >,
): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.title !== undefined) payload.title = clampStr(patch.title, 140);
  if (patch.category !== undefined) payload.category = clampStr(patch.category, 80);
  if (patch.listingType !== undefined) payload.listingType = patch.listingType;
  if (patch.unit !== undefined) payload.unit = clampStr(patch.unit, 32);
  if (patch.unitPrice !== undefined) payload.unitPrice = Math.max(0, roundCurrency(patch.unitPrice));
  if (patch.availableQty !== undefined) payload.availableQty = Math.max(0, roundCurrency(patch.availableQty));
  if (patch.minOrderQty !== undefined) payload.minOrderQty = Math.max(1, roundCurrency(patch.minOrderQty));
  if (patch.originCountry !== undefined) payload.originCountry = clampStr(patch.originCountry, 80);
  if (patch.currency !== undefined) payload.currency = patch.currency;
  if (patch.status !== undefined) payload.status = patch.status;
  if (patch.description !== undefined) payload.description = clampStr(patch.description.trim(), 2000);
  if (patch.imageUrls !== undefined) {
    const safeImages = patch.imageUrls
      .map((u) => String(u || '').trim())
      .filter((u) => u.startsWith('https://') || u.startsWith('http://'))
      .slice(0, 8);
    payload.imageUrls = safeImages;
    payload.thumbnailUrl = safeImages[0] || '';
  }
  if (patch.thumbnailUrl !== undefined) payload.thumbnailUrl = patch.thumbnailUrl.slice(0, 1500);
  if (patch.videoUrl !== undefined) payload.videoUrl = patch.videoUrl.slice(0, 1500);
  if (patch.videoPosterUrl !== undefined) payload.videoPosterUrl = patch.videoPosterUrl.slice(0, 1500);
  if (patch.city !== undefined) payload.city = clampStr(patch.city.trim(), 100);
  if (patch.region !== undefined) payload.region = clampStr(patch.region.trim(), 80);
  if (patch.district !== undefined) payload.district = clampStr(patch.district.trim(), 80);
  if (patch.sellerRoleType !== undefined) payload.sellerRoleType = patch.sellerRoleType;
  if (typeof patch.negotiable === 'boolean') payload.negotiable = patch.negotiable;
  if (patch.deliveryOptions !== undefined) payload.deliveryOptions = clampStr(patch.deliveryOptions.trim(), 160);
  if (patch.agriSubcategory !== undefined) payload.agriSubcategory = clampStr(patch.agriSubcategory.trim(), 64);
  if (patch.contactPhone !== undefined) payload.contactPhone = clampStr(patch.contactPhone.trim(), 40);
  if (patch.contactEmail !== undefined) payload.contactEmail = clampStr(patch.contactEmail.trim(), 160);
  if (patch.contactWhatsApp !== undefined) payload.contactWhatsApp = clampStr(patch.contactWhatsApp.trim(), 40);
  if (patch.availability !== undefined) payload.availability = patch.availability;

  const hasMediaPatch =
    patch.imageUrls !== undefined ||
    patch.thumbnailUrl !== undefined ||
    patch.videoUrl !== undefined ||
    patch.videoPosterUrl !== undefined;
  let existingListing: MarketplaceListing | null = null;
  if (hasMediaPatch) {
    const snap = await getDoc(doc(db, 'marketplace_listings', listingId)).catch(() => null);
    existingListing = snap?.exists() ? (snap.data() as MarketplaceListing) : null;
  }

  try {
    await updateDoc(doc(db, 'marketplace_listings', listingId), payload);
    if (hasMediaPatch && existingListing) {
      const nextImages = patch.imageUrls !== undefined ? (payload.imageUrls as string[]) : (existingListing.imageUrls || []);
      const nextThumb = patch.thumbnailUrl !== undefined ? patch.thumbnailUrl : (payload.thumbnailUrl as string | undefined) ?? existingListing.thumbnailUrl;
      const nextVideo = patch.videoUrl !== undefined ? patch.videoUrl : existingListing.videoUrl;
      const nextPoster = patch.videoPosterUrl !== undefined ? patch.videoPosterUrl : existingListing.videoPosterUrl;
      void syncEntityMediaReferences({
        ownerId: existingListing.ownerId,
        businessId: existingListing.businessId,
        entityType: 'marketplace_listing',
        entityId: listingId,
        nextUrls: [...nextImages, nextThumb, nextVideo, nextPoster],
        previousUrls: [
          ...(existingListing.imageUrls || []),
          existingListing.thumbnailUrl,
          existingListing.videoUrl,
          existingListing.videoPosterUrl,
        ],
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `marketplace_listings/${listingId}`);
  }
}

export async function adminModerateMarketplaceListing(params: {
  listingId: string;
  moderationStatus: 'active' | 'removed';
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'marketplace_listings', params.listingId), {
      moderationStatus: params.moderationStatus,
      status: params.moderationStatus === 'removed' ? 'paused' : 'active',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `marketplace_listings/${params.listingId}`);
  }
}

export async function toggleListingStatus(listing: MarketplaceListing) {
  try {
    await updateDoc(doc(db, 'marketplace_listings', listing.id), {
      status: listing.status === 'active' ? 'paused' : 'active',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `marketplace_listings/${listing.id}`);
  }
}

export async function deleteMarketplaceListing(listing: MarketplaceListing, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'marketplace_listings', listing.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: listing.businessId,
    ownerId: listing.ownerId,
    actorUid,
    action: 'LISTING_DELETED',
    entityType: 'listing',
    entityId: listing.id,
    details: clampStr(`Deleted listing ${listing.title}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    // Clean up Cloudinary media safely using reference counting after Firestore delete commits
    void syncEntityMediaReferences({
      ownerId: listing.ownerId,
      businessId: listing.businessId,
      entityType: 'marketplace_listing',
      entityId: listing.id,
      nextUrls: [],
      previousUrls: [
        ...(listing.imageUrls || []),
        listing.thumbnailUrl,
        listing.videoUrl,
        listing.videoPosterUrl,
      ],
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `marketplace_listings/${listing.id}`);
  }
}

export async function createMarketplaceOrder(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  listing: MarketplaceListing;
  buyerName: string;
  quantity: number;
  currency?: SupportedCurrency;
  orderDate: string;
  clientTxId?: string;
}): Promise<OfflineMutationResult> {
  try {
    return await createMarketplaceOrderOfflineFirst({
      ...params,
      liveCommitFn: async (id, orderNumber) => {
        const logId = generateEntityId('log');
        const batch = writeBatch(db);
        const qty = Math.max(1, roundCurrency(params.quantity));
        const totalAmount = roundCurrency(qty * params.listing.unitPrice);
        const payload: Record<string, unknown> = {
          id,
          businessId: params.businessId,
          ownerId: params.ownerId,
          createdBy: params.actorUid,
          orderNumber,
          listingId: params.listing.id,
          productTitle: clampStr(params.listing.title, 140),
          buyerName: clampStr(params.buyerName, 120),
          supplierName: clampStr(params.listing.sellerName, 120),
          quantity: qty,
          unitPrice: params.listing.unitPrice,
          totalAmount,
          paymentStatus: 'pending',
          orderStatus: 'pending',
          orderDate: params.orderDate,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        const orderCurrency = params.currency || params.listing.currency;
        if (orderCurrency) payload.currency = orderCurrency;

        batch.set(doc(db, 'marketplace_orders', id), payload);
        batch.set(doc(db, 'audit_logs', logId), {
          id: logId,
          businessId: params.businessId,
          ownerId: params.ownerId,
          actorUid: params.actorUid,
          action: 'MARKETPLACE_ORDER_CREATED',
          entityType: 'order',
          entityId: id,
          details: clampStr(`Order ${orderNumber}: ${qty} x ${params.listing.title} for ${params.buyerName}`, 500),
          createdAt: serverTimestamp(),
        });
        await batch.commit();
        void emitInstantBusinessEvent({
          ownerId: params.ownerId,
          businessId: params.businessId,
          businessName: 'NEXORA MAX',
          eventType: 'new_order_received',
          entityId: id,
          dedupeKey: orderNumber,
          currency: params.listing.currency,
          amount: Math.max(0, roundCurrency(qty * Number(params.listing.unitPrice || 0))),
          customerName: params.buyerName,
          orderNumber,
          route: '/marketplace?tab=orders',
        }).catch(() => undefined);
      },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'marketplace_orders');
  }
}

export async function updateMarketplaceOrder(
  order: MarketplaceOrder,
  updates: {
    paymentStatus: MarketplaceOrder['paymentStatus'];
    orderStatus: MarketplaceOrder['orderStatus'];
  },
  actorUid: string,
  clientTxId?: string,
): Promise<OfflineMutationResult> {
  if (order.orderStatus === 'completed') {
    return {
      entityId: order.id,
      mode: 'synced',
      clientTxId: clientTxId || `tx_uord_${order.id}_completed`,
    };
  }
  try {
    return await updateMarketplaceOrderOfflineFirst({
      order,
      updates,
      actorUid,
      clientTxId,
      liveCommitFn: async () => {
        const logId = generateEntityId('log');
        const batch = writeBatch(db);
        batch.update(doc(db, 'marketplace_orders', order.id), {
          paymentStatus: updates.paymentStatus,
          orderStatus: updates.orderStatus,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'audit_logs', logId), {
          id: logId,
          businessId: order.businessId,
          ownerId: order.ownerId,
          actorUid,
          action: 'MARKETPLACE_ORDER_UPDATED',
          entityType: 'order',
          entityId: order.id,
          details: clampStr(
            `Order ${order.orderNumber}: status ${updates.orderStatus}, payment ${updates.paymentStatus}`,
            500,
          ),
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `marketplace_orders/${order.id}`);
  }
}

export async function deleteMarketplaceOrder(order: MarketplaceOrder, actorUid: string) {
  const logId = generateEntityId('log');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'marketplace_orders', order.id));
  batch.set(doc(db, 'audit_logs', logId), {
    id: logId,
    businessId: order.businessId,
    ownerId: order.ownerId,
    actorUid,
    action: 'MARKETPLACE_ORDER_DELETED',
    entityType: 'order',
    entityId: order.id,
    details: clampStr(`Deleted order ${order.orderNumber}`, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `marketplace_orders/${order.id}`);
  }
}

// ---------------------------------------------------------------------------
// AI Reports
// ---------------------------------------------------------------------------
export async function saveAiReport(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  reportType: AiReportType;
  prompt: string;
  summary: string;
  model: string;
}): Promise<string> {
  const reportId = generateEntityId('ai');
  try {
    await setDoc(doc(db, 'ai_reports', reportId), {
      id: reportId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      createdBy: params.actorUid,
      reportType: params.reportType,
      prompt: clampStr(params.prompt, FIELD_LIMITS.AI_PROMPT_MAX),
      summary: clampStr(params.summary, FIELD_LIMITS.AI_SUMMARY_MAX),
      model: clampStr(params.model, 80),
      createdAt: serverTimestamp(),
    });
    return reportId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `ai_reports/${reportId}`);
  }
}

export async function deleteAiReport(reportId: string) {
  try {
    await deleteDoc(doc(db, 'ai_reports', reportId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `ai_reports/${reportId}`);
  }
}

// ---------------------------------------------------------------------------
// Referrals (Viral Invite Attribution)
// ---------------------------------------------------------------------------
function deriveReferralDisplayCode(uid: string): string {
  const cleaned = uid.trim().replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `NXR-${cleaned.slice(0, 6) || 'MEMBER'}`;
}

export async function recordReferralSignup(params: {
  referrerUid: string;
  referredUid: string;
  referredDisplayName?: string;
}): Promise<void> {
  const referrerUid = params.referrerUid.trim();
  const referredUid = params.referredUid.trim();
  if (!referrerUid || !referredUid || referrerUid === referredUid) return;

  const refDoc = doc(db, 'referrals', referredUid);
  try {
    const existing = await getDoc(refDoc);
    if (existing.exists()) return;
    await setDoc(refDoc, {
      id: referredUid,
      referrerUid,
      referredUid,
      referralCode: deriveReferralDisplayCode(referrerUid),
      status: 'signed_up',
      businessCreated: false,
      ...(params.referredDisplayName?.trim()
        ? { referredDisplayName: clampStr(params.referredDisplayName, 80) }
        : {}),
      createdAtIso: new Date().toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking viral attribution write
  }
}

export async function markReferralBusinessCreated(
  referredUid: string,
  businessId: string,
): Promise<void> {
  const cleanUid = referredUid.trim();
  const cleanBiz = businessId.trim();
  if (!cleanUid || !cleanBiz) return;

  try {
    const refDoc = doc(db, 'referrals', cleanUid);
    const snap = await getDoc(refDoc);
    if (!snap.exists()) return;
    await updateDoc(refDoc, {
      status: 'business_created',
      businessCreated: true,
      businessId: cleanBiz,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking referral status upgrade
  }
}

export function subscribeMyReferrals(
  referrerUid: string,
  onData: (rows: ReferralRecord[]) => void,
): Unsubscribe {
  if (!referrerUid.trim()) {
    onData([]);
    return () => undefined;
  }
  const q = query(
    collection(db, 'referrals'),
    where('referrerUid', '==', referrerUid.trim()),
    orderBy('createdAt', 'desc'),
    limit(50),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ ...(d.data() as ReferralRecord), id: d.id })));
    },
    () => {
      onData([]);
    },
  );
}

/**
 * Records significant NEXORA GROWTH RADAR actions (recommendation opened,
 * briefing schedule changed, AI advisory generated) in the business-isolated
 * immutable `audit_logs` collection using the existing allowed `ai_report` entityType.
 */
export async function logGrowthRadarAction(params: {
  businessId: string;
  ownerId: string;
  actorUid: string;
  action:
    | 'GROWTH_RADAR_RECOMMENDATION_OPENED'
    | 'GROWTH_RADAR_BRIEFING_PREFS_UPDATED'
    | 'GROWTH_RADAR_AI_ADVISOR_QUERIED'
    | 'GROWTH_RADAR_BRIEFING_NOTIFIED';
  entityId?: string;
  details: string;
}): Promise<void> {
  if (!params.businessId || !params.ownerId || !params.actorUid) return;
  const logId = generateEntityId('log');
  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      id: logId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      actorUid: params.actorUid,
      action: params.action,
      entityType: 'ai_report',
      entityId: clampStr(params.entityId || 'growth_radar', 120),
      details: clampStr(params.details, 500),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking audit write — never break user workflow
  }
}

