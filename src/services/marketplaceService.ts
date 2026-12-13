import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  DEFAULT_MARKETPLACE_CATEGORIES,
  mergeMarketplaceCategories,
  slugifyCategoryName,
  type CategoryLike,
  type UploadValidationInput,
  type UploadValidationResult,
} from '../../shared/marketplaceEngine';
import type { MarketplaceCategory, MarketplaceListing, SellerReview } from '../types/domain';

// ---------------------------------------------------------------------------
// Server-side Upload Validation Helper
// ---------------------------------------------------------------------------

export async function validateUploadWithServer(
  input: UploadValidationInput,
): Promise<UploadValidationResult> {
  const user = auth.currentUser;
  if (!user) {
    return {
      valid: false,
      error: 'Please sign in before uploading media.',
      maxBytes: input.kind === 'video' ? 25 * 1024 * 1024 : 10 * 1024 * 1024,
      sanitizedFileName: '',
    };
  }

  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/marketplace/validate-upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(input),
    });
    const data = (await res.json()) as UploadValidationResult;
    if (!res.ok) {
      return {
        valid: false,
        error: data?.error || 'Server rejected this file for upload.',
        maxBytes: data?.maxBytes || (input.kind === 'video' ? 25 * 1024 * 1024 : 10 * 1024 * 1024),
        sanitizedFileName: data?.sanitizedFileName || '',
      };
    }
    return data;
  } catch {
    // Allow client-side validation to keep working when temporarily offline/local preview lacks server route
    return {
      valid: true,
      maxBytes: input.kind === 'video' ? 25 * 1024 * 1024 : 10 * 1024 * 1024,
      sanitizedFileName: input.fileName,
    };
  }
}

// ---------------------------------------------------------------------------
// Marketplace Categories (Default + Admin Managed)
// ---------------------------------------------------------------------------

export async function fetchMarketplaceCategories(): Promise<CategoryLike[]> {
  try {
    const snap = await getDocs(query(collection(db, 'marketplace_categories'), limit(100)));
    const adminRecords = snap.docs.map((d) => ({
      ...(d.data() as MarketplaceCategory),
      id: d.id,
    }));
    return mergeMarketplaceCategories(DEFAULT_MARKETPLACE_CATEGORIES, adminRecords);
  } catch {
    return DEFAULT_MARKETPLACE_CATEGORIES.map((c) => ({ ...c }));
  }
}

export async function fetchActiveMarketplaceCategories(): Promise<CategoryLike[]> {
  const all = await fetchMarketplaceCategories();
  return all.filter((c) => c.active !== false);
}

export async function saveMarketplaceCategoryAdmin(params: {
  id?: string;
  name: string;
  description?: string;
  active: boolean;
  sortOrder: number;
  adminUid: string;
}): Promise<string> {
  const cleanName = params.name.trim().slice(0, 80);
  if (cleanName.length < 2) {
    throw new Error('Category name must be at least 2 characters.');
  }
  const slug = slugifyCategoryName(cleanName);
  const id = params.id && /^[a-zA-Z0-9_-]{2,80}$/.test(params.id) ? params.id : slug;
  const path = `marketplace_categories/${id}`;

  try {
    await setDoc(
      doc(db, 'marketplace_categories', id),
      {
        id,
        name: cleanName,
        slug,
        description: (params.description || '').trim().slice(0, 300),
        active: Boolean(params.active),
        sortOrder: Number.isFinite(params.sortOrder) ? Math.max(0, Math.round(params.sortOrder)) : 99,
        updatedBy: params.adminUid,
        ...(params.id ? {} : { createdAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteMarketplaceCategoryAdmin(categoryId: string): Promise<void> {
  const path = `marketplace_categories/${categoryId}`;
  try {
    await deleteDoc(doc(db, 'marketplace_categories', categoryId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Seller Ratings & Reviews
// ---------------------------------------------------------------------------

export async function fetchSellerReviews(businessId: string): Promise<SellerReview[]> {
  if (!businessId) return [];
  const path = 'seller_reviews';
  try {
    const snap = await getDocs(
      query(
        collection(db, path),
        where('businessId', '==', businessId),
        limit(100),
      ),
    );
    const items = snap.docs.map((d) => ({ ...(d.data() as SellerReview), id: d.id }));
    return items.sort((a, b) => {
      const ta = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() || 0;
      const tb = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() || 0;
      return tb - ta;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function submitSellerReview(params: {
  businessId: string;
  businessOwnerId: string;
  reviewerUid: string;
  reviewerName: string;
  rating: number;
  comment: string;
  isUpdate?: boolean;
}): Promise<string> {
  if (params.reviewerUid === params.businessOwnerId) {
    throw new Error('You cannot review your own business.');
  }
  const safeRating = Math.min(5, Math.max(1, Math.round(params.rating)));
  const safeComment = params.comment.trim().slice(0, 1000);
  const reviewId = `${params.businessId}_${params.reviewerUid}`;
  const path = `seller_reviews/${reviewId}`;

  try {
    if (params.isUpdate) {
      await updateDoc(doc(db, 'seller_reviews', reviewId), {
        rating: safeRating,
        comment: safeComment,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'seller_reviews', reviewId), {
        id: reviewId,
        businessId: params.businessId,
        businessOwnerId: params.businessOwnerId,
        reviewerUid: params.reviewerUid,
        reviewerName: params.reviewerName.trim().slice(0, 120) || 'Buyer',
        rating: safeRating,
        comment: safeComment,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return reviewId;
  } catch (err) {
    handleFirestoreError(err, params.isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteSellerReview(reviewId: string): Promise<void> {
  const path = `seller_reviews/${reviewId}`;
  try {
    await deleteDoc(doc(db, 'seller_reviews', reviewId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Admin Listings Fetch
// ---------------------------------------------------------------------------

export async function fetchAllMarketplaceListingsAdmin(maxItems = 200): Promise<MarketplaceListing[]> {
  const path = 'marketplace_listings';
  try {
    const snap = await getDocs(query(collection(db, path), limit(maxItems)));
    return snap.docs.map((d) => ({ ...(d.data() as MarketplaceListing), id: d.id }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}
