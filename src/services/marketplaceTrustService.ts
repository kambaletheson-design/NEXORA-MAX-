import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  buildProductReviewId,
  buildWishlistDocId,
  validateVerificationDocumentUpload,
  validateVerificationRequestInput,
  type TrustAppealStatus,
  type TrustModerationAction,
  type TrustReportCategory,
  type TrustReportStatus,
  type TrustReportTargetType,
  type VerificationDocumentType,
  type VerificationEntityType,
  type VerificationStatus,
} from '../../shared/marketplaceTrustEngine';
import { db, handleFirestoreError, OperationType, storage } from '../lib/firebase';
import type {
  MarketplaceListing,
  MarketplaceWishlistItem,
  ProductReview,
  SellerVerificationDocument,
  SellerVerificationRequest,
  TrustAppeal,
  TrustAuditLog,
  TrustReport,
  VerifiedSellerBadge,
} from '../types/domain';
import { adminModerateMarketplaceListing } from './firestoreService';

function makeTrustId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

// ---------------------------------------------------------------------------
// Immutable Trust Audit Log (append-only)
// ---------------------------------------------------------------------------
export async function logTrustAuditEvent(params: {
  actorUid: string;
  action: string;
  entityType: TrustAuditLog['entityType'];
  entityId: string;
  details: string;
}): Promise<void> {
  const logId = makeTrustId('tlog');
  try {
    await setDoc(doc(db, 'trust_audit_logs', logId), {
      id: logId,
      actorUid: params.actorUid,
      action: params.action.slice(0, 120),
      entityType: params.entityType,
      entityId: params.entityId.slice(0, 160),
      details: params.details.slice(0, 1000),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Audit logging must not block unrelated user feedback if transient network error occurs.
  }
}

export async function fetchTrustAuditLogsAdmin(limitCount = 60): Promise<TrustAuditLog[]> {
  try {
    const q = query(
      collection(db, 'trust_audit_logs'),
      orderBy('createdAt', 'desc'),
      limit(Math.max(1, Math.min(limitCount, 200))),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TrustAuditLog, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'trust_audit_logs');
  }
}

// ---------------------------------------------------------------------------
// Private Firestore-Synchronized Wishlist
// ---------------------------------------------------------------------------
export async function fetchUserWishlist(userId: string): Promise<MarketplaceWishlistItem[]> {
  try {
    const q = query(
      collection(db, 'marketplace_wishlists'),
      where('userId', '==', userId),
      limit(200),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<MarketplaceWishlistItem, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'marketplace_wishlists');
  }
}

export async function addToWishlist(
  userId: string,
  listing: MarketplaceListing,
): Promise<MarketplaceWishlistItem> {
  const docId = buildWishlistDocId(userId, listing.id);
  const thumb = listing.thumbnailUrl || (listing.imageUrls || [])[0] || '';
  const payload = {
    id: docId,
    userId,
    listingId: listing.id,
    businessId: listing.businessId,
    titleSnapshot: (listing.title || 'Product').slice(0, 160),
    ...(listing.currency ? { currencySnapshot: listing.currency } : {}),
    ...(Number.isFinite(listing.unitPrice) ? { unitPriceSnapshot: listing.unitPrice } : {}),
    ...(thumb ? { thumbnailSnapshot: thumb.slice(0, 500) } : {}),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'marketplace_wishlists', docId), payload);
    return {
      id: docId,
      userId,
      listingId: listing.id,
      businessId: listing.businessId,
      titleSnapshot: payload.titleSnapshot,
      currencySnapshot: listing.currency,
      unitPriceSnapshot: listing.unitPrice,
      thumbnailSnapshot: thumb || undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `marketplace_wishlists/${docId}`);
  }
}

export async function removeFromWishlist(userId: string, listingId: string): Promise<void> {
  const docId = buildWishlistDocId(userId, listingId);
  try {
    await deleteDoc(doc(db, 'marketplace_wishlists', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `marketplace_wishlists/${docId}`);
  }
}

// ---------------------------------------------------------------------------
// Seller Verification & Private Document Handling
// ---------------------------------------------------------------------------
export async function uploadVerificationDocument(params: {
  uid: string;
  requestId: string;
  docType: VerificationDocumentType;
  file: File;
}): Promise<SellerVerificationDocument> {
  const validation = validateVerificationDocumentUpload({
    fileName: params.file.name,
    mimeType: params.file.type,
    sizeBytes: params.file.size,
  });
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid verification document.');
  }
  const uniqueName = `${Date.now()}_${validation.sanitizedFileName}`;
  const storagePath = `verification_documents/${params.uid}/${params.requestId}/${uniqueName}`;
  const storageRef = ref(storage, storagePath);
  await uploadBytes(storageRef, params.file, {
    contentType: params.file.type,
    customMetadata: {
      ownerUid: params.uid,
      docType: params.docType,
    },
  });
  return {
    type: params.docType,
    fileName: validation.sanitizedFileName,
    storagePath,
    mimeType: params.file.type,
    sizeBytes: params.file.size,
    uploadedAtIso: new Date().toISOString(),
  };
}

export async function getVerificationDocumentDownloadUrl(storagePath: string): Promise<string> {
  if (!storagePath.startsWith('verification_documents/')) {
    throw new Error('Invalid verification document path.');
  }
  return getDownloadURL(ref(storage, storagePath));
}

export async function submitSellerVerificationRequest(params: {
  requestId?: string;
  isResubmit?: boolean;
  businessId: string;
  businessName: string;
  ownerId: string;
  entityType: VerificationEntityType;
  legalName: string;
  country: string;
  city?: string;
  phone: string;
  registrationNumber?: string;
  taxId?: string;
  documents: SellerVerificationDocument[];
}): Promise<SellerVerificationRequest> {
  const check = validateVerificationRequestInput({
    entityType: params.entityType,
    legalName: params.legalName,
    country: params.country,
    city: params.city,
    phone: params.phone,
    registrationNumber: params.registrationNumber,
    taxId: params.taxId,
    documentCount: params.documents.length,
  });
  if (!check.valid) {
    throw new Error(check.error || 'Invalid verification request.');
  }

  const requestId = params.requestId || makeTrustId('sver');
  const submittedAtIso = new Date().toISOString();
  const cleanCity = params.city?.trim();
  const cleanReg = params.registrationNumber?.trim();
  const cleanTax = params.taxId?.trim();

  if (params.isResubmit && params.requestId) {
    try {
      await updateDoc(doc(db, 'seller_verification_requests', requestId), {
        entityType: params.entityType,
        legalName: params.legalName.trim(),
        country: params.country.trim(),
        ...(cleanCity ? { city: cleanCity } : {}),
        phone: params.phone.trim(),
        ...(cleanReg ? { registrationNumber: cleanReg } : {}),
        ...(cleanTax ? { taxId: cleanTax } : {}),
        documents: params.documents,
        status: 'pending' as VerificationStatus,
        submittedAtIso,
        updatedAt: serverTimestamp(),
      });
      await logTrustAuditEvent({
        actorUid: params.ownerId,
        action: 'verification_resubmitted',
        entityType: 'verification',
        entityId: requestId,
        details: `Resubmitted ${params.entityType} verification for ${params.businessName}`,
      });
      return {
        id: requestId,
        businessId: params.businessId,
        businessName: params.businessName,
        ownerId: params.ownerId,
        entityType: params.entityType,
        legalName: params.legalName.trim(),
        country: params.country.trim(),
        city: cleanCity,
        phone: params.phone.trim(),
        registrationNumber: cleanReg,
        taxId: cleanTax,
        documents: params.documents,
        status: 'pending',
        submittedAtIso,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `seller_verification_requests/${requestId}`);
    }
  }

  const payload = {
    id: requestId,
    businessId: params.businessId,
    businessName: params.businessName.trim().slice(0, 160),
    ownerId: params.ownerId,
    entityType: params.entityType,
    legalName: params.legalName.trim(),
    country: params.country.trim(),
    ...(cleanCity ? { city: cleanCity } : {}),
    phone: params.phone.trim(),
    ...(cleanReg ? { registrationNumber: cleanReg } : {}),
    ...(cleanTax ? { taxId: cleanTax } : {}),
    documents: params.documents,
    status: 'pending' as VerificationStatus,
    submittedAtIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'seller_verification_requests', requestId), payload);
    await logTrustAuditEvent({
      actorUid: params.ownerId,
      action: 'verification_submitted',
      entityType: 'verification',
      entityId: requestId,
      details: `Submitted ${params.entityType} verification for ${params.businessName}`,
    });
    return {
      ...payload,
      city: cleanCity,
      registrationNumber: cleanReg,
      taxId: cleanTax,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `seller_verification_requests/${requestId}`);
  }
}

export async function fetchMyVerificationRequests(
  ownerId: string,
): Promise<SellerVerificationRequest[]> {
  try {
    const q = query(
      collection(db, 'seller_verification_requests'),
      where('ownerId', '==', ownerId),
      limit(20),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SellerVerificationRequest, 'id'>) }))
      .sort((a, b) => (b.submittedAtIso || '').localeCompare(a.submittedAtIso || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'seller_verification_requests');
  }
}

export async function fetchAllVerificationRequestsAdmin(): Promise<SellerVerificationRequest[]> {
  try {
    const q = query(collection(db, 'seller_verification_requests'), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SellerVerificationRequest, 'id'>) }))
      .sort((a, b) => (b.submittedAtIso || '').localeCompare(a.submittedAtIso || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'seller_verification_requests');
  }
}

export async function reviewSellerVerificationAdmin(params: {
  request: SellerVerificationRequest;
  decision: Exclude<VerificationStatus, 'pending'>;
  reviewNotes: string;
  expiresAtIso?: string;
  adminUid: string;
}): Promise<void> {
  const reviewedAtIso = new Date().toISOString();
  const cleanNotes = params.reviewNotes.trim().slice(0, 1000);
  const cleanExpiry = params.expiresAtIso?.trim();
  const batch = writeBatch(db);

  batch.update(doc(db, 'seller_verification_requests', params.request.id), {
    status: params.decision,
    reviewedBy: params.adminUid,
    reviewedAtIso,
    reviewNotes: cleanNotes,
    ...(cleanExpiry ? { expiresAtIso: cleanExpiry } : {}),
    updatedAt: serverTimestamp(),
  });

  // Public badge contains ZERO PII (no ID numbers, no docs, no phone).
  batch.set(doc(db, 'verified_seller_badges', params.request.businessId), {
    businessId: params.request.businessId,
    ownerId: params.request.ownerId,
    businessName: params.request.businessName,
    entityType: params.request.entityType,
    country: params.request.country,
    status: params.decision,
    ...(params.decision === 'verified' ? { verifiedAtIso: reviewedAtIso } : {}),
    ...(cleanExpiry ? { expiresAtIso: cleanExpiry } : {}),
    verifiedBy: params.adminUid,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    await logTrustAuditEvent({
      actorUid: params.adminUid,
      action: `verification_${params.decision}`,
      entityType: 'verification',
      entityId: params.request.id,
      details: `${params.decision.toUpperCase()} for ${params.request.businessName}${cleanNotes ? ` — ${cleanNotes}` : ''}`,
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `seller_verification_requests/${params.request.id}`,
    );
  }
}

export async function fetchVerifiedSellerBadgesMap(): Promise<Map<string, VerifiedSellerBadge>> {
  const map = new Map<string, VerifiedSellerBadge>();
  try {
    const q = query(collection(db, 'verified_seller_badges'), limit(500));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const data = d.data() as VerifiedSellerBadge;
      map.set(d.id, { ...data, businessId: data.businessId || d.id });
    }
    return map;
  } catch {
    return map;
  }
}

export async function fetchVerifiedSellerBadge(
  businessId: string,
): Promise<VerifiedSellerBadge | null> {
  if (!businessId) return null;
  try {
    const snap = await getDoc(doc(db, 'verified_seller_badges', businessId));
    if (!snap.exists()) return null;
    const data = snap.data() as VerifiedSellerBadge;
    return { ...data, businessId: data.businessId || snap.id };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Genuine Product Reviews
// ---------------------------------------------------------------------------
export async function fetchProductReviews(
  listingId: string,
  includeHidden = false,
): Promise<ProductReview[]> {
  try {
    const q = query(
      collection(db, 'product_reviews'),
      where('listingId', '==', listingId),
      limit(200),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ProductReview, 'id'>) }))
      .filter((r) => includeHidden || r.moderationStatus !== 'hidden');
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'product_reviews');
  }
}

export async function fetchAllProductReviewsAdmin(limitCount = 100): Promise<ProductReview[]> {
  try {
    const q = query(collection(db, 'product_reviews'), limit(limitCount));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProductReview, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'product_reviews');
  }
}

export async function findCompletedOrderForListing(
  buyerUid: string,
  listingId: string,
): Promise<string | null> {
  try {
    const q = query(
      collection(db, 'marketplace_orders'),
      where('ownerId', '==', buyerUid),
      where('listingId', '==', listingId),
      where('orderStatus', '==', 'completed'),
      limit(1),
    );
    const snap = await getDocs(q);
    return snap.empty ? null : snap.docs[0].id;
  } catch {
    return null;
  }
}

export async function submitProductReview(params: {
  listing: MarketplaceListing;
  reviewerUid: string;
  reviewerName: string;
  rating: number;
  comment: string;
  completedOrderId?: string | null;
  isEdit?: boolean;
}): Promise<ProductReview> {
  const reviewId = buildProductReviewId(params.listing.id, params.reviewerUid);
  const safeRating = Math.min(5, Math.max(1, Math.round(params.rating)));
  const cleanComment = params.comment.trim().slice(0, 1000);
  const verifiedPurchase = Boolean(params.completedOrderId && params.completedOrderId.trim());

  if (params.isEdit) {
    try {
      await updateDoc(doc(db, 'product_reviews', reviewId), {
        rating: safeRating,
        comment: cleanComment,
        updatedAt: serverTimestamp(),
      });
      return {
        id: reviewId,
        listingId: params.listing.id,
        businessId: params.listing.businessId,
        sellerOwnerId: params.listing.ownerId,
        reviewerUid: params.reviewerUid,
        reviewerName: params.reviewerName,
        rating: safeRating,
        comment: cleanComment,
        verifiedPurchase,
        orderId: verifiedPurchase ? params.completedOrderId || undefined : undefined,
        moderationStatus: 'active',
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `product_reviews/${reviewId}`);
    }
  }

  const payload = {
    id: reviewId,
    listingId: params.listing.id,
    businessId: params.listing.businessId,
    sellerOwnerId: params.listing.ownerId,
    reviewerUid: params.reviewerUid,
    reviewerName: params.reviewerName.trim().slice(0, 120) || 'Buyer',
    rating: safeRating,
    comment: cleanComment,
    ...(verifiedPurchase ? { orderId: params.completedOrderId!.trim() } : {}),
    verifiedPurchase,
    moderationStatus: 'active' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'product_reviews', reviewId), payload);
    return {
      ...payload,
      orderId: verifiedPurchase ? params.completedOrderId!.trim() : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `product_reviews/${reviewId}`);
  }
}

export async function respondToProductReview(params: {
  reviewId: string;
  sellerResponse: string;
}): Promise<string> {
  const respondedAt = new Date().toISOString();
  const cleanResponse = params.sellerResponse.trim().slice(0, 1000);
  try {
    await updateDoc(doc(db, 'product_reviews', params.reviewId), {
      sellerResponse: cleanResponse,
      sellerRespondedAtIso: respondedAt,
      updatedAt: serverTimestamp(),
    });
    return respondedAt;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `product_reviews/${params.reviewId}`);
  }
}

export async function moderateProductReviewAdmin(params: {
  reviewId: string;
  moderationStatus: 'active' | 'hidden';
  moderationNotes?: string;
  adminUid: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'product_reviews', params.reviewId), {
      moderationStatus: params.moderationStatus,
      ...(params.moderationNotes ? { moderationNotes: params.moderationNotes.trim().slice(0, 600) } : {}),
      updatedAt: serverTimestamp(),
    });
    await logTrustAuditEvent({
      actorUid: params.adminUid,
      action: `review_${params.moderationStatus}`,
      entityType: 'review',
      entityId: params.reviewId,
      details: params.moderationNotes?.trim() || `Review set to ${params.moderationStatus}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `product_reviews/${params.reviewId}`);
  }
}

export async function deleteProductReview(reviewId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'product_reviews', reviewId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `product_reviews/${reviewId}`);
  }
}

// ---------------------------------------------------------------------------
// Confidential Fraud Reporting & Appeals
// ---------------------------------------------------------------------------
export async function submitTrustReport(params: {
  reporterUid: string;
  reporterName: string;
  targetType: TrustReportTargetType;
  targetId: string;
  targetOwnerId?: string;
  targetPreview: string;
  category: TrustReportCategory;
  description: string;
  evidenceUrls?: string[];
}): Promise<TrustReport> {
  const reportId = makeTrustId('trep');
  const cleanEvidence = (params.evidenceUrls || [])
    .map((u) => u.trim())
    .filter(Boolean)
    .slice(0, 5);
  const payload = {
    id: reportId,
    reporterUid: params.reporterUid,
    reporterName: params.reporterName.trim().slice(0, 120) || 'Member',
    targetType: params.targetType,
    targetId: params.targetId.trim(),
    ...(params.targetOwnerId ? { targetOwnerId: params.targetOwnerId } : {}),
    targetPreview: params.targetPreview.trim().slice(0, 200),
    category: params.category,
    description: params.description.trim().slice(0, 1500),
    ...(cleanEvidence.length > 0 ? { evidenceUrls: cleanEvidence } : {}),
    status: 'open' as TrustReportStatus,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'trust_reports', reportId), payload);
    await logTrustAuditEvent({
      actorUid: params.reporterUid,
      action: 'report_submitted',
      entityType: 'report',
      entityId: reportId,
      details: `${params.category} report on ${params.targetType} (${params.targetId})`,
    });
    return {
      ...payload,
      targetOwnerId: params.targetOwnerId,
      evidenceUrls: cleanEvidence.length > 0 ? cleanEvidence : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `trust_reports/${reportId}`);
  }
}

export async function fetchAllTrustReportsAdmin(): Promise<TrustReport[]> {
  try {
    const q = query(collection(db, 'trust_reports'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TrustReport, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'trust_reports');
  }
}

export async function updateTrustReportAdmin(params: {
  report: TrustReport;
  status: TrustReportStatus;
  actionTaken: TrustModerationAction;
  moderatorNotes: string;
  adminUid: string;
}): Promise<void> {
  const reviewedAtIso = new Date().toISOString();
  const cleanNotes = params.moderatorNotes.trim().slice(0, 1200);
  try {
    await updateDoc(doc(db, 'trust_reports', params.report.id), {
      status: params.status,
      actionTaken: params.actionTaken,
      moderatorNotes: cleanNotes,
      reviewedBy: params.adminUid,
      reviewedAtIso,
      updatedAt: serverTimestamp(),
    });

    // Execute explicit human-selected enforcement action (never automatic bans).
    if (params.actionTaken === 'listing_hidden' && params.report.targetType === 'product') {
      await adminModerateMarketplaceListing({
        listingId: params.report.targetId,
        moderationStatus: 'removed',
      });
    } else if (params.actionTaken === 'review_hidden' && params.report.targetType === 'review') {
      await moderateProductReviewAdmin({
        reviewId: params.report.targetId,
        moderationStatus: 'hidden',
        moderationNotes: cleanNotes || 'Hidden following moderation review',
        adminUid: params.adminUid,
      });
    } else if (
      params.actionTaken === 'verification_revoked' &&
      params.report.targetType === 'seller'
    ) {
      const badgeRef = doc(db, 'verified_seller_badges', params.report.targetId);
      const badgeSnap = await getDoc(badgeRef);
      if (badgeSnap.exists()) {
        await updateDoc(badgeRef, {
          status: 'rejected',
          verifiedBy: params.adminUid,
          updatedAt: serverTimestamp(),
        });
      }
    }

    await logTrustAuditEvent({
      actorUid: params.adminUid,
      action: `report_${params.status}`,
      entityType: 'report',
      entityId: params.report.id,
      details: `Action: ${params.actionTaken}${cleanNotes ? ` — ${cleanNotes}` : ''}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `trust_reports/${params.report.id}`);
  }
}

export async function submitTrustAppeal(params: {
  reportId?: string;
  verificationRequestId?: string;
  appellantUid: string;
  appellantName: string;
  reason: string;
}): Promise<TrustAppeal> {
  const appealId = makeTrustId('tapp');
  const payload = {
    id: appealId,
    ...(params.reportId ? { reportId: params.reportId } : {}),
    ...(params.verificationRequestId
      ? { verificationRequestId: params.verificationRequestId }
      : {}),
    appellantUid: params.appellantUid,
    appellantName: params.appellantName.trim().slice(0, 120) || 'Member',
    reason: params.reason.trim().slice(0, 1500),
    status: 'submitted' as TrustAppealStatus,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'trust_appeals', appealId), payload);
    await logTrustAuditEvent({
      actorUid: params.appellantUid,
      action: 'appeal_submitted',
      entityType: 'appeal',
      entityId: appealId,
      details: `Appeal submitted for ${params.verificationRequestId || params.reportId || 'moderation decision'}`,
    });
    return {
      ...payload,
      reportId: params.reportId,
      verificationRequestId: params.verificationRequestId,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `trust_appeals/${appealId}`);
  }
}

export async function fetchMyTrustAppeals(appellantUid: string): Promise<TrustAppeal[]> {
  try {
    const q = query(
      collection(db, 'trust_appeals'),
      where('appellantUid', '==', appellantUid),
      limit(30),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TrustAppeal, 'id'>) }));
  } catch {
    return [];
  }
}

export async function fetchAllTrustAppealsAdmin(): Promise<TrustAppeal[]> {
  try {
    const q = query(collection(db, 'trust_appeals'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TrustAppeal, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'trust_appeals');
  }
}

export async function resolveTrustAppealAdmin(params: {
  appealId: string;
  status: TrustAppealStatus;
  moderatorNotes: string;
  adminUid: string;
}): Promise<void> {
  const reviewedAtIso = new Date().toISOString();
  const cleanNotes = params.moderatorNotes.trim().slice(0, 1200);
  try {
    await updateDoc(doc(db, 'trust_appeals', params.appealId), {
      status: params.status,
      moderatorNotes: cleanNotes,
      reviewedBy: params.adminUid,
      reviewedAtIso,
      updatedAt: serverTimestamp(),
    });
    await logTrustAuditEvent({
      actorUid: params.adminUid,
      action: `appeal_${params.status}`,
      entityType: 'appeal',
      entityId: params.appealId,
      details: cleanNotes || `Appeal marked ${params.status}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `trust_appeals/${params.appealId}`);
  }
}
