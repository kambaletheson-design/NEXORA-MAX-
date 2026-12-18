import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { syncEntityMediaReferences } from './cloudinaryMediaService';
import {
  compute24HourExpiryIso,
  isSafeHttpUrl,
  isStatusActive,
  sanitizePublicText,
  toEpochMs,
} from '../../shared/nexoraSocialEngine';
import type {
  CommunityReportReason,
  CommunityReportStatus,
  SocialBlock,
  SocialBusinessProfile,
  SocialComment,
  SocialFollow,
  SocialInquiry,
  SocialInquiryStatus,
  SocialNotification,
  SocialNotificationType,
  SocialPost,
  SocialPostType,
  SocialProductItem,
  SocialReport,
  SocialStatus,
  SocialStatusType,
  SocialVisibility,
  SupportedCurrency,
} from '../types/domain';

function newDocId(): string {
  return doc(collection(db, '_ids')).id;
}

export function allocateSocialPostId(): string {
  return newDocId();
}

function clean<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

// Lightweight session cache to minimize redundant Firestore reads on mobile connections
const CACHE_TTL_MS = 45_000;
const profileCache = new Map<string, { data: SocialBusinessProfile; ts: number }>();
let profilesListCache: { data: SocialBusinessProfile[]; ts: number } | null = null;
const commentsCache = new Map<string, { data: SocialComment[]; ts: number }>();

export function invalidateSocialCaches() {
  profileCache.clear();
  profilesListCache = null;
  commentsCache.clear();
}

export function extractSocialErrorMessage(
  err: unknown,
  fallback = 'Could not complete social action. Please try again.',
): string {
  if (!err) return fallback;
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed?.error) {
      if (parsed.error.toLowerCase().includes('permission')) {
        return 'Permission denied. Verify your email and ensure your account is active.';
      }
      return parsed.error;
    }
  } catch {
    // Plain error message
  }
  return raw || fallback;
}

// ---------------------------------------------------------------------------
// Business Social Profiles
// ---------------------------------------------------------------------------

export async function fetchSocialBusinessProfile(
  businessId: string,
  forceRefresh = false,
): Promise<SocialBusinessProfile | null> {
  if (!businessId) return null;
  const cached = profileCache.get(businessId);
  if (!forceRefresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }
  const path = `social_business_profiles/${businessId}`;
  try {
    const snap = await getDoc(doc(db, 'social_business_profiles', businessId));
    if (!snap.exists()) return null;
    const data = snap.data() as SocialBusinessProfile;
    profileCache.set(businessId, { data, ts: Date.now() });
    return data;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function fetchSocialBusinessProfiles(
  maxCount = 80,
  forceRefresh = false,
): Promise<SocialBusinessProfile[]> {
  if (!forceRefresh && profilesListCache && Date.now() - profilesListCache.ts < CACHE_TTL_MS) {
    return profilesListCache.data;
  }
  const path = 'social_business_profiles';
  try {
    const snap = await getDocs(query(collection(db, path), limit(maxCount)));
    const rows = snap.docs
      .map((d) => d.data() as SocialBusinessProfile)
      .sort((a, b) => (b.followerCount || 0) - (a.followerCount || 0));
    profilesListCache = { data: rows, ts: Date.now() };
    for (const row of rows) {
      profileCache.set(row.businessId, { data: row, ts: Date.now() });
    }
    return rows;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function upsertSocialBusinessProfile(params: {
  businessId: string;
  ownerId: string;
  businessName: string;
  logoUrl?: string;
  coverUrl?: string;
  bio: string;
  category: string;
  location: string;
  country: string;
  currency: SupportedCurrency;
  contactPhone?: string;
  contactWhatsApp?: string;
  contactEmail?: string;
  showContactPublicly?: boolean;
  inquiryEnabled: boolean;
}): Promise<SocialBusinessProfile> {
  const path = `social_business_profiles/${params.businessId}`;
  const ref = doc(db, 'social_business_profiles', params.businessId);
  const safeName = sanitizePublicText(params.businessName, 120);
  const businessName = safeName.length >= 2 ? safeName : `${safeName || 'Business'} Store`;
  const bio = sanitizePublicText(params.bio, 500);
  const category = sanitizePublicText(params.category, 80) || 'Retail';
  const location = sanitizePublicText(params.location, 120) || 'Main Hub';
  const country = sanitizePublicText(params.country, 80) || 'Global';
  const safeLogo = isSafeHttpUrl(params.logoUrl) ? params.logoUrl!.trim() : undefined;
  const safeCover = isSafeHttpUrl(params.coverUrl) ? params.coverUrl!.trim() : undefined;
  const contactPhone = (params.contactPhone || '').trim().slice(0, 40);
  const contactWhatsApp = (params.contactWhatsApp || '').trim().slice(0, 40);
  const contactEmail = (params.contactEmail || '').trim().slice(0, 160);
  const showContactPublicly = Boolean(params.showContactPublicly);

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      const payload = clean({
        id: params.businessId,
        businessId: params.businessId,
        ownerId: params.ownerId,
        businessName,
        ...(safeLogo ? { logoUrl: safeLogo } : {}),
        ...(safeCover ? { coverUrl: safeCover } : {}),
        bio,
        category,
        location,
        country,
        currency: params.currency,
        ...(contactPhone ? { contactPhone } : {}),
        ...(contactWhatsApp ? { contactWhatsApp } : {}),
        ...(contactEmail ? { contactEmail } : {}),
        showContactPublicly,
        followerCount: 0,
        postCount: 0,
        videoCount: 0,
        verified: false,
        inquiryEnabled: params.inquiryEnabled,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(ref, payload);
      invalidateSocialCaches();
      if (safeLogo) {
        void syncEntityMediaReferences({
          ownerId: params.ownerId,
          businessId: params.businessId,
          entityType: 'business_logo',
          entityId: params.businessId,
          nextUrls: [safeLogo],
        });
      }
      if (safeCover) {
        void syncEntityMediaReferences({
          ownerId: params.ownerId,
          businessId: params.businessId,
          entityType: 'business_cover',
          entityId: params.businessId,
          nextUrls: [safeCover],
        });
      }
      const created = await fetchSocialBusinessProfile(params.businessId, true);
      return created || (payload as unknown as SocialBusinessProfile);
    }

    const prevData = existing.data() as SocialBusinessProfile;
    const updatePayload = clean({
      businessName,
      ...(safeLogo ? { logoUrl: safeLogo } : {}),
      ...(safeCover ? { coverUrl: safeCover } : {}),
      bio,
      category,
      location,
      country,
      currency: params.currency,
      contactPhone,
      contactWhatsApp,
      contactEmail,
      showContactPublicly,
      inquiryEnabled: params.inquiryEnabled,
      updatedAt: serverTimestamp(),
    });
    await updateDoc(ref, updatePayload);
    if (safeLogo && safeLogo !== prevData.logoUrl) {
      void syncEntityMediaReferences({
        ownerId: params.ownerId,
        businessId: params.businessId,
        entityType: 'business_logo',
        entityId: params.businessId,
        nextUrls: [safeLogo],
        previousUrls: prevData.logoUrl ? [prevData.logoUrl] : [],
      });
    }
    if (safeCover && safeCover !== prevData.coverUrl) {
      void syncEntityMediaReferences({
        ownerId: params.ownerId,
        businessId: params.businessId,
        entityType: 'business_cover',
        entityId: params.businessId,
        nextUrls: [safeCover],
        previousUrls: prevData.coverUrl ? [prevData.coverUrl] : [],
      });
    }
    invalidateSocialCaches();
    const updated = await fetchSocialBusinessProfile(params.businessId, true);
    return updated!;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function adminSetSocialBusinessVerified(
  businessId: string,
  verified: boolean,
): Promise<void> {
  const path = `social_business_profiles/${businessId}`;
  try {
    await updateDoc(doc(db, 'social_business_profiles', businessId), {
      verified,
      updatedAt: serverTimestamp(),
    });
    invalidateSocialCaches();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Social Posts (Feed, Creation, Editing, Deletion)
// ---------------------------------------------------------------------------

export async function fetchSocialPostsFeed(params: {
  uid: string;
  limitCount?: number;
  followedBusinessIds?: string[];
}): Promise<SocialPost[]> {
  const maxItems = Math.min(100, Math.max(12, params.limitCount || 40));
  const path = 'social_posts';
  try {
    const [publicSnap, ownSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, path),
          where('moderationStatus', '==', 'active'),
          where('visibility', '==', 'public'),
          limit(maxItems),
        ),
      ),
      getDocs(
        query(collection(db, path), where('ownerId', '==', params.uid), limit(40)),
      ),
    ]);

    const byId = new Map<string, SocialPost>();
    for (const d of publicSnap.docs) {
      const post = d.data() as SocialPost;
      byId.set(post.id, post);
    }
    for (const d of ownSnap.docs) {
      const post = d.data() as SocialPost;
      if (post.moderationStatus === 'active') {
        byId.set(post.id, post);
      }
    }

    return Array.from(byId.values()).sort(
      (a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchSocialPostById(postId: string): Promise<SocialPost | null> {
  if (!postId) return null;
  const path = `social_posts/${postId}`;
  try {
    const snap = await getDoc(doc(db, 'social_posts', postId));
    if (!snap.exists()) return null;
    const post = snap.data() as SocialPost;
    return post.moderationStatus === 'active' ? post : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function createSocialPost(params: {
  postId?: string;
  businessId: string;
  ownerId: string;
  authorUid: string;
  businessName: string;
  businessLogoUrl?: string;
  businessVerified: boolean;
  type: SocialPostType;
  category: string;
  location: string;
  country: string;
  caption: string;
  description?: string;
  mediaUrl?: string;
  mediaUrls?: string[];
  posterUrl?: string;
  mediaMimeType?: string;
  mediaSizeBytes?: number;
  videoDurationSec?: number;
  products: SocialProductItem[];
  visibility: SocialVisibility;
}): Promise<SocialPost> {
  const postId = params.postId?.trim() || newDocId();
  const path = `social_posts/${postId}`;
  const shareCode = `nx_${postId.slice(0, 10)}`;

  // Idempotency guard: if a deterministic postId already committed during a prior attempt, return it
  if (params.postId) {
    try {
      const existingSnap = await getDocFromServer(doc(db, 'social_posts', postId));
      if (existingSnap.exists()) {
        return existingSnap.data() as SocialPost;
      }
    } catch {
      // Proceed to batch commit if pre-check is skipped/unavailable
    }
  }

  const sanitizedProducts: SocialProductItem[] = (params.products || [])
    .slice(0, 10)
    .filter((p) => p.name.trim().length > 0)
    .map((p) =>
      clean({
        id: p.id || newDocId(),
        name: sanitizePublicText(p.name, 120),
        price: Math.max(0, Number(p.price) || 0),
        currency: p.currency,
        availableQty: Math.max(0, Math.round(Number(p.availableQty) || 0)),
        description: sanitizePublicText(p.description, 400),
        category: sanitizePublicText(p.category || params.category, 80) || 'Retail',
        ...(isSafeHttpUrl(p.imageUrl) ? { imageUrl: p.imageUrl!.trim() } : {}),
        location: sanitizePublicText(p.location || params.location, 120),
      }),
    );

  // Single profile lookup for both verified status and atomic postCount/videoCount increment
  let profExists = false;
  let actualVerified = false;
  try {
    const profSnap = await getDoc(doc(db, 'social_business_profiles', params.businessId));
    if (profSnap.exists()) {
      profExists = true;
      actualVerified = Boolean((profSnap.data() as SocialBusinessProfile).verified);
    }
  } catch {
    profExists = false;
    actualVerified = false;
  }

  const safeBusinessName = sanitizePublicText(params.businessName, 120);
  const businessName = safeBusinessName.length >= 2 ? safeBusinessName : 'NEXORA Business';
  const caption = sanitizePublicText(params.caption, 600) || businessName;
  const description = sanitizePublicText(params.description, 2000);
  const safeMediaUrls = Array.from(
    new Set(
      [
        ...(Array.isArray(params.mediaUrls) ? params.mediaUrls : []),
        ...(params.mediaUrl ? [params.mediaUrl] : []),
      ]
        .filter((u): u is string => isSafeHttpUrl(u))
        .map((u) => u.trim()),
    ),
  ).slice(0, 6);
  const safeMediaUrl =
    params.type === 'photo'
      ? safeMediaUrls[0]
      : isSafeHttpUrl(params.mediaUrl)
        ? params.mediaUrl!.trim()
        : undefined;
  const safePosterUrl = isSafeHttpUrl(params.posterUrl) ? params.posterUrl!.trim() : undefined;
  const safeLogoUrl = isSafeHttpUrl(params.businessLogoUrl)
    ? params.businessLogoUrl!.trim()
    : undefined;

  if (params.type === 'video' && !safeMediaUrl) {
    throw new Error('Video upload did not return a confirmed storage URL. Post was not published.');
  }
  if (params.type === 'photo' && safeMediaUrls.length === 0) {
    throw new Error('Photo upload did not return a confirmed storage URL. Post was not published.');
  }

  const docData = clean({
    id: postId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    authorUid: params.authorUid,
    businessName,
    ...(safeLogoUrl ? { businessLogoUrl: safeLogoUrl } : {}),
    businessVerified: actualVerified,
    type: params.type,
    category: sanitizePublicText(params.category, 80) || 'Retail',
    location: sanitizePublicText(params.location, 120) || 'HQ',
    country: sanitizePublicText(params.country, 80) || 'Global',
    caption,
    ...(description ? { description } : {}),
    ...(safeMediaUrl ? { mediaUrl: safeMediaUrl } : {}),
    ...(params.type === 'photo' && safeMediaUrls.length > 0 ? { mediaUrls: safeMediaUrls } : {}),
    ...(safePosterUrl ? { posterUrl: safePosterUrl } : {}),
    ...(params.mediaMimeType ? { mediaMimeType: params.mediaMimeType.slice(0, 64) } : {}),
    ...(typeof params.mediaSizeBytes === 'number'
      ? { mediaSizeBytes: Math.max(0, Math.round(params.mediaSizeBytes)) }
      : {}),
    ...(typeof params.videoDurationSec === 'number'
      ? { videoDurationSec: Math.max(0, Math.min(120, params.videoDurationSec)) }
      : {}),
    products: sanitizedProducts,
    likesCount: 0,
    commentsCount: 0,
    savesCount: 0,
    sharesCount: 0,
    viewsCount: 0,
    shareCode,
    visibility: params.visibility,
    moderationStatus: 'active' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'social_posts', postId), docData);
    if (profExists) {
      batch.update(doc(db, 'social_business_profiles', params.businessId), {
        postCount: increment(1),
        ...(params.type === 'video' ? { videoCount: increment(1) } : {}),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    invalidateSocialCaches();
    void syncEntityMediaReferences({
      ownerId: params.ownerId,
      businessId: params.businessId,
      entityType: 'social_post',
      entityId: postId,
      nextUrls: [
        safeMediaUrl,
        ...safeMediaUrls,
        safePosterUrl,
        ...sanitizedProducts.map((p) => p.imageUrl),
      ],
    });
    if (params.visibility === 'public' || params.visibility === 'followers') {
      void notifyFollowersOfBusinessUpdate({
        businessId: params.businessId,
        businessOwnerId: params.ownerId,
        actorUid: params.authorUid,
        businessName,
        postId,
        preview: caption,
      });
    }
    return {
      ...(docData as unknown as SocialPost),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateSocialPost(
  postId: string,
  updates: {
    caption?: string;
    description?: string;
    category?: string;
    location?: string;
    country?: string;
    visibility?: SocialVisibility;
    products?: SocialProductItem[];
  },
): Promise<void> {
  const path = `social_posts/${postId}`;
  try {
    const payload = clean({
      ...(updates.caption !== undefined
        ? { caption: sanitizePublicText(updates.caption, 600) }
        : {}),
      ...(updates.description !== undefined
        ? { description: sanitizePublicText(updates.description, 2000) }
        : {}),
      ...(updates.category !== undefined
        ? { category: sanitizePublicText(updates.category, 80) }
        : {}),
      ...(updates.location !== undefined
        ? { location: sanitizePublicText(updates.location, 120) }
        : {}),
      ...(updates.country !== undefined
        ? { country: sanitizePublicText(updates.country, 80) }
        : {}),
      ...(updates.visibility !== undefined ? { visibility: updates.visibility } : {}),
      ...(updates.products !== undefined ? { products: updates.products.slice(0, 10) } : {}),
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'social_posts', postId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteSocialPost(postId: string): Promise<void> {
  const path = `social_posts/${postId}`;
  try {
    const existingSnap = await getDoc(doc(db, 'social_posts', postId)).catch(() => null);
    const existingData = existingSnap?.exists() ? (existingSnap.data() as SocialPost) : null;
    await deleteDoc(doc(db, 'social_posts', postId));
    invalidateSocialCaches();
    if (existingData) {
      void syncEntityMediaReferences({
        ownerId: existingData.ownerId,
        businessId: existingData.businessId,
        entityType: 'social_post',
        entityId: postId,
        nextUrls: [],
        previousUrls: [
          existingData.mediaUrl,
          ...(existingData.mediaUrls || []),
          existingData.posterUrl,
          ...(existingData.products || []).map((p) => p.imageUrl),
        ],
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Likes, Saves, Follows, Shares & Views (Atomic Batches)
// ---------------------------------------------------------------------------

export async function fetchUserSocialEngagement(uid: string): Promise<{
  likedPostIds: Set<string>;
  savedPostIds: Set<string>;
  followedBusinessIds: Set<string>;
}> {
  try {
    const [likesSnap, savesSnap, followsSnap] = await Promise.all([
      getDocs(query(collection(db, 'social_likes'), where('userId', '==', uid), limit(250))),
      getDocs(query(collection(db, 'social_saves'), where('userId', '==', uid), limit(250))),
      getDocs(query(collection(db, 'social_follows'), where('followerUid', '==', uid), limit(200))),
    ]);
    return {
      likedPostIds: new Set(likesSnap.docs.map((d) => String(d.data().postId))),
      savedPostIds: new Set(savesSnap.docs.map((d) => String(d.data().postId))),
      followedBusinessIds: new Set(followsSnap.docs.map((d) => String(d.data().businessId))),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'social_engagement');
  }
}

export async function toggleSocialLike(
  postId: string,
  uid: string,
  currentlyLiked: boolean,
  notify?: {
    recipientUid: string;
    actorName: string;
    businessId?: string;
    postPreview?: string;
  },
): Promise<boolean> {
  const likeId = `${postId}_${uid}`;
  const path = `social_likes/${likeId}`;
  try {
    const batch = writeBatch(db);
    const likeRef = doc(db, 'social_likes', likeId);
    const postRef = doc(db, 'social_posts', postId);
    if (currentlyLiked) {
      batch.delete(likeRef);
      batch.update(postRef, { likesCount: increment(-1) });
      await batch.commit();
      return false;
    } else {
      batch.set(likeRef, {
        id: likeId,
        postId,
        userId: uid,
        createdAt: serverTimestamp(),
      });
      batch.update(postRef, { likesCount: increment(1) });
      await batch.commit();
      if (notify && notify.recipientUid && notify.recipientUid !== uid) {
        void emitSocialNotification({
          recipientUid: notify.recipientUid,
          actorUid: uid,
          actorName: notify.actorName,
          type: 'like',
          postId,
          businessId: notify.businessId,
          preview: notify.postPreview || '',
        });
      }
      return true;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function toggleSocialSave(
  postId: string,
  uid: string,
  currentlySaved: boolean,
): Promise<boolean> {
  const saveId = `${postId}_${uid}`;
  const path = `social_saves/${saveId}`;
  try {
    const batch = writeBatch(db);
    const saveRef = doc(db, 'social_saves', saveId);
    const postRef = doc(db, 'social_posts', postId);
    if (currentlySaved) {
      batch.delete(saveRef);
      batch.update(postRef, { savesCount: increment(-1) });
      await batch.commit();
      return false;
    } else {
      batch.set(saveRef, {
        id: saveId,
        postId,
        userId: uid,
        createdAt: serverTimestamp(),
      });
      batch.update(postRef, { savesCount: increment(1) });
      await batch.commit();
      return true;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function toggleSocialFollow(params: {
  businessId: string;
  businessName: string;
  businessOwnerId: string;
  followerUid: string;
  followerName: string;
  currentlyFollowing: boolean;
  targetType?: 'business' | 'user';
  targetId?: string;
}): Promise<boolean> {
  const targetType: 'business' | 'user' = params.targetType === 'user' ? 'user' : 'business';
  const targetId = params.targetId || params.businessId;
  const followId = `${targetId}_${params.followerUid}`;
  const path = `social_follows/${followId}`;
  try {
    const followRef = doc(db, 'social_follows', followId);
    const targetRef =
      targetType === 'business'
        ? doc(db, 'social_business_profiles', targetId)
        : doc(db, 'messaging_profiles', targetId);

    const nextFollowingState = await runTransaction(db, async (tx) => {
      const [followSnap, targetSnap] = await Promise.all([tx.get(followRef), tx.get(targetRef)]);
      const alreadyFollowing = followSnap.exists();

      if (params.currentlyFollowing || alreadyFollowing) {
        if (!params.currentlyFollowing && alreadyFollowing) {
          // Already followed atomically — prevent duplicate follow
          return true;
        }
        if (alreadyFollowing) {
          tx.delete(followRef);
        }
        if (targetSnap.exists()) {
          const currentCount = Number((targetSnap.data() as { followerCount?: number }).followerCount || 0);
          tx.update(targetRef, { followerCount: Math.max(0, currentCount - 1) });
        }
        return false;
      }

      const followDoc: SocialFollow = clean({
        id: followId,
        businessId: params.businessId,
        businessName: sanitizePublicText(params.businessName, 120) || 'Member',
        businessOwnerId: params.businessOwnerId,
        followerUid: params.followerUid,
        followerName: sanitizePublicText(params.followerName, 100) || 'Member',
        targetType,
        targetId,
        createdAt: serverTimestamp(),
      });
      tx.set(followRef, followDoc);
      if (targetSnap.exists()) {
        const currentCount = Number((targetSnap.data() as { followerCount?: number }).followerCount || 0);
        tx.update(targetRef, { followerCount: currentCount + 1 });
      }
      return true;
    });

    invalidateSocialCaches();
    if (
      nextFollowingState &&
      !params.currentlyFollowing &&
      params.businessOwnerId &&
      params.businessOwnerId !== params.followerUid
    ) {
      void emitSocialNotification({
        recipientUid: params.businessOwnerId,
        actorUid: params.followerUid,
        actorName: params.followerName,
        type: 'follow',
        businessId: params.businessId,
        preview: params.businessName,
      });
    }
    return nextFollowingState;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function incrementPostShare(postId: string): Promise<void> {
  const path = `social_posts/${postId}`;
  try {
    await updateDoc(doc(db, 'social_posts', postId), {
      sharesCount: increment(1),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function incrementPostView(postId: string): Promise<void> {
  const path = `social_posts/${postId}`;
  try {
    await updateDoc(doc(db, 'social_posts', postId), {
      viewsCount: increment(1),
    });
  } catch {
    // Non-blocking analytics view counter; ignore transient permission/offline issues cleanly
  }
}

// ---------------------------------------------------------------------------
// Comments & Replies
// ---------------------------------------------------------------------------

export async function fetchPostComments(
  postId: string,
  forceRefresh = false,
): Promise<SocialComment[]> {
  const cached = commentsCache.get(postId);
  if (!forceRefresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }
  const path = 'social_comments';
  try {
    const snap = await getDocs(
      query(
        collection(db, path),
        where('postId', '==', postId),
        where('moderationStatus', '==', 'active'),
        limit(120),
      ),
    );
    const items = snap.docs
      .map((d) => d.data() as SocialComment)
      .sort((a, b) => toEpochMs(a.createdAt) - toEpochMs(b.createdAt));
    commentsCache.set(postId, { data: items, ts: Date.now() });
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function addPostComment(params: {
  postId: string;
  parentCommentId?: string;
  authorUid: string;
  authorName: string;
  authorBusinessName?: string;
  content: string;
  postOwnerId?: string;
  postBusinessId?: string;
  parentCommentAuthorUid?: string;
}): Promise<SocialComment> {
  const commentId = newDocId();
  const path = `social_comments/${commentId}`;
  const cleanContent = sanitizePublicText(params.content, 1500);
  if (!cleanContent) {
    throw new Error('Comment cannot be empty.');
  }

  const docData = clean({
    id: commentId,
    postId: params.postId,
    ...(params.parentCommentId ? { parentCommentId: params.parentCommentId } : {}),
    authorUid: params.authorUid,
    authorName: sanitizePublicText(params.authorName, 100) || 'User',
    ...(params.authorBusinessName
      ? { authorBusinessName: sanitizePublicText(params.authorBusinessName, 120) }
      : {}),
    content: cleanContent,
    moderationStatus: 'active' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'social_comments', commentId), docData);
    batch.update(doc(db, 'social_posts', params.postId), {
      commentsCount: increment(1),
    });
    await batch.commit();
    commentsCache.delete(params.postId);

    const notified = new Set<string>();
    if (params.parentCommentId && params.parentCommentAuthorUid && params.parentCommentAuthorUid !== params.authorUid) {
      notified.add(params.parentCommentAuthorUid);
      void emitSocialNotification({
        recipientUid: params.parentCommentAuthorUid,
        actorUid: params.authorUid,
        actorName: params.authorName,
        type: 'reply',
        postId: params.postId,
        businessId: params.postBusinessId,
        preview: cleanContent,
      });
    }
    if (
      params.postOwnerId &&
      params.postOwnerId !== params.authorUid &&
      !notified.has(params.postOwnerId)
    ) {
      void emitSocialNotification({
        recipientUid: params.postOwnerId,
        actorUid: params.authorUid,
        actorName: params.authorName,
        type: 'comment',
        postId: params.postId,
        businessId: params.postBusinessId,
        preview: cleanContent,
      });
    }

    return {
      ...(docData as unknown as SocialComment),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deletePostComment(postId: string, commentId: string): Promise<void> {
  const path = `social_comments/${commentId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'social_comments', commentId));
    batch.update(doc(db, 'social_posts', postId), {
      commentsCount: increment(-1),
    });
    await batch.commit();
    commentsCache.delete(postId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Business Statuses (Photo / Video / Text, Optional 24h Expiration, Views, Privacy)
// ---------------------------------------------------------------------------

export async function fetchSocialStatuses(params: {
  uid: string;
  limitCount?: number;
}): Promise<SocialStatus[]> {
  const path = 'social_statuses';
  const maxItems = Math.min(80, params.limitCount || 50);
  try {
    const [publicSnap, ownSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, path),
          where('moderationStatus', '==', 'active'),
          where('privacy', '==', 'public'),
          limit(maxItems),
        ),
      ),
      getDocs(
        query(collection(db, path), where('ownerId', '==', params.uid), limit(30)),
      ),
    ]);

    const byId = new Map<string, SocialStatus>();
    for (const d of publicSnap.docs) {
      const s = d.data() as SocialStatus;
      if (isStatusActive(s)) byId.set(s.id, s);
    }
    for (const d of ownSnap.docs) {
      const s = d.data() as SocialStatus;
      if (isStatusActive(s)) byId.set(s.id, s);
    }

    return Array.from(byId.values()).sort(
      (a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchMyOwnStatusesHistory(
  uid: string,
  limitCount = 50,
): Promise<SocialStatus[]> {
  const path = 'social_statuses';
  const maxItems = Math.min(80, Math.max(1, limitCount));
  try {
    const snap = await getDocs(
      query(collection(db, path), where('ownerId', '==', uid), limit(maxItems)),
    );
    return snap.docs
      .map((d) => d.data() as SocialStatus)
      .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createSocialStatus(params: {
  statusId?: string;
  businessId: string;
  ownerId: string;
  authorUid: string;
  businessName: string;
  businessLogoUrl?: string;
  statusType: SocialStatusType;
  mediaUrl?: string;
  posterUrl?: string;
  caption: string;
  textBgColor?: string;
  privacy: SocialVisibility;
  expiresIn24h: boolean;
}): Promise<SocialStatus> {
  const statusId = params.statusId?.trim() || newDocId();
  const path = `social_statuses/${statusId}`;
  if (params.statusId) {
    try {
      const existingSnap = await getDocFromServer(doc(db, 'social_statuses', statusId));
      if (existingSnap.exists()) {
        return existingSnap.data() as SocialStatus;
      }
    } catch {
      // Proceed to create
    }
  }
  const safeBusinessName = sanitizePublicText(params.businessName, 120) || 'NEXORA Business';
  const rawCaption = sanitizePublicText(params.caption, 400);
  if (params.statusType === 'text' && !rawCaption) {
    throw new Error('Status text message is required.');
  }
  const cleanCaption = rawCaption || safeBusinessName;
  const safeLogo = isSafeHttpUrl(params.businessLogoUrl)
    ? params.businessLogoUrl!.trim()
    : undefined;
  const safeMedia = isSafeHttpUrl(params.mediaUrl) ? params.mediaUrl!.trim() : undefined;
  const safePoster = isSafeHttpUrl(params.posterUrl) ? params.posterUrl!.trim() : undefined;

  if (params.statusType === 'photo' && !safeMedia) {
    throw new Error('Photo upload did not return a confirmed storage URL. Status was not published.');
  }
  if (params.statusType === 'video' && !safeMedia) {
    throw new Error('Video upload did not return a confirmed storage URL. Status was not published.');
  }

  const docData = clean({
    id: statusId,
    businessId: params.businessId,
    ownerId: params.ownerId,
    authorUid: params.authorUid,
    businessName: safeBusinessName,
    ...(safeLogo ? { businessLogoUrl: safeLogo } : {}),
    statusType: params.statusType,
    ...(safeMedia ? { mediaUrl: safeMedia } : {}),
    ...(safePoster ? { posterUrl: safePoster } : {}),
    caption: cleanCaption,
    ...(params.textBgColor ? { textBgColor: params.textBgColor.slice(0, 32) } : {}),
    privacy: params.privacy,
    ...(params.expiresIn24h ? { expiresAtIso: compute24HourExpiryIso() } : {}),
    viewsCount: 0,
    moderationStatus: 'active' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await setDoc(doc(db, 'social_statuses', statusId), docData);
    void syncEntityMediaReferences({
      ownerId: params.ownerId,
      businessId: params.businessId,
      entityType: 'social_status',
      entityId: statusId,
      nextUrls: [safeMedia, safePoster],
    });
    return {
      ...(docData as unknown as SocialStatus),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteSocialStatus(statusId: string): Promise<void> {
  const path = `social_statuses/${statusId}`;
  try {
    const snap = await getDoc(doc(db, 'social_statuses', statusId)).catch(() => null);
    const existing = snap?.exists() ? (snap.data() as SocialStatus) : null;
    await deleteDoc(doc(db, 'social_statuses', statusId));
    if (existing) {
      void syncEntityMediaReferences({
        ownerId: existing.ownerId,
        businessId: existing.businessId,
        entityType: 'social_status',
        entityId: statusId,
        nextUrls: [],
        previousUrls: [existing.mediaUrl, existing.posterUrl],
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function recordStatusView(statusId: string, viewerUid: string): Promise<boolean> {
  const viewId = `${statusId}_${viewerUid}`;
  const path = `social_status_views/${viewId}`;
  try {
    const viewRef = doc(db, 'social_status_views', viewId);
    const existing = await getDoc(viewRef);
    if (existing.exists()) return false;

    const batch = writeBatch(db);
    batch.set(viewRef, {
      id: viewId,
      statusId,
      viewerUid,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'social_statuses', statusId), {
      viewsCount: increment(1),
    });
    await batch.commit();
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Private Product Orders / Inquiries (Strict Sender <-> Business Owner Isolation)
// ---------------------------------------------------------------------------

export async function sendSocialInquiry(params: {
  postId?: string;
  productId?: string;
  productName: string;
  requestedQty: number;
  unitPrice?: number;
  currency: SupportedCurrency;
  businessId: string;
  recipientOwnerId: string;
  businessName: string;
  senderUid: string;
  senderName: string;
  senderLocation?: string;
  message: string;
}): Promise<SocialInquiry> {
  const inquiryId = newDocId();
  const path = `social_inquiries/${inquiryId}`;

  const docData = clean({
    id: inquiryId,
    ...(params.postId ? { postId: params.postId } : {}),
    ...(params.productId ? { productId: params.productId } : {}),
    productName: sanitizePublicText(params.productName, 140),
    requestedQty: Math.max(1, Math.round(params.requestedQty || 1)),
    ...(typeof params.unitPrice === 'number' ? { unitPrice: Math.max(0, params.unitPrice) } : {}),
    currency: params.currency,
    businessId: params.businessId,
    recipientOwnerId: params.recipientOwnerId,
    businessName: sanitizePublicText(params.businessName, 120),
    senderUid: params.senderUid,
    senderName: sanitizePublicText(params.senderName, 100) || 'Customer',
    ...(params.senderLocation
      ? { senderLocation: sanitizePublicText(params.senderLocation, 120) }
      : {}),
    message: sanitizePublicText(params.message, 1500),
    status: 'pending' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await setDoc(doc(db, 'social_inquiries', inquiryId), docData);
    return {
      ...(docData as unknown as SocialInquiry),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function fetchMySocialInquiries(uid: string): Promise<{
  incoming: SocialInquiry[];
  outgoing: SocialInquiry[];
}> {
  const path = 'social_inquiries';
  try {
    const [inSnap, outSnap] = await Promise.all([
      getDocs(query(collection(db, path), where('recipientOwnerId', '==', uid), limit(60))),
      getDocs(query(collection(db, path), where('senderUid', '==', uid), limit(60))),
    ]);

    const sortDesc = (rows: SocialInquiry[]) =>
      rows.sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));

    return {
      incoming: sortDesc(inSnap.docs.map((d) => d.data() as SocialInquiry)),
      outgoing: sortDesc(outSnap.docs.map((d) => d.data() as SocialInquiry)),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateSocialInquiryStatus(
  inquiryId: string,
  status: SocialInquiryStatus,
): Promise<void> {
  const path = `social_inquiries/${inquiryId}`;
  try {
    await updateDoc(doc(db, 'social_inquiries', inquiryId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Blocking, Reporting & Admin Moderation
// ---------------------------------------------------------------------------

export async function fetchUserSocialBlocks(uid: string): Promise<SocialBlock[]> {
  const path = 'social_blocks';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('blockerUid', '==', uid), limit(100)),
    );
    return snap.docs.map((d) => d.data() as SocialBlock);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function blockSocialBusinessOwner(params: {
  blockerUid: string;
  blockedOwnerUid: string;
  blockedBusinessName: string;
}): Promise<SocialBlock> {
  const blockId = `${params.blockerUid}_${params.blockedOwnerUid}`;
  const path = `social_blocks/${blockId}`;
  const blockDoc: SocialBlock = {
    id: blockId,
    blockerUid: params.blockerUid,
    blockedOwnerUid: params.blockedOwnerUid,
    blockedBusinessName: sanitizePublicText(params.blockedBusinessName, 120) || 'Business',
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'social_blocks', blockId), blockDoc);
    return blockDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function unblockSocialBusinessOwner(
  blockerUid: string,
  blockedOwnerUid: string,
): Promise<void> {
  const blockId = `${blockerUid}_${blockedOwnerUid}`;
  const path = `social_blocks/${blockId}`;
  try {
    await deleteDoc(doc(db, 'social_blocks', blockId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function submitSocialReport(params: {
  reporterUid: string;
  reporterName: string;
  targetType: 'post' | 'comment' | 'status' | 'business' | 'listing';
  targetId: string;
  targetOwnerId?: string;
  targetPreview: string;
  reason: CommunityReportReason;
  details?: string;
}): Promise<SocialReport> {
  const reportId = newDocId();
  const path = `social_reports/${reportId}`;
  const reportDoc = clean({
    id: reportId,
    reporterUid: params.reporterUid,
    reporterName: sanitizePublicText(params.reporterName, 100) || 'Member',
    targetType: params.targetType,
    targetId: params.targetId,
    ...(params.targetOwnerId ? { targetOwnerId: params.targetOwnerId } : {}),
    targetPreview: sanitizePublicText(params.targetPreview, 300) || 'Reported item',
    reason: params.reason,
    ...(params.details ? { details: sanitizePublicText(params.details, 600) } : {}),
    status: 'open' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await setDoc(doc(db, 'social_reports', reportId), reportDoc);
    return reportDoc as unknown as SocialReport;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function fetchSocialReportsAdmin(): Promise<SocialReport[]> {
  const path = 'social_reports';
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs
      .map((d) => d.data() as SocialReport)
      .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function resolveSocialReportAdmin(params: {
  reportId: string;
  status: CommunityReportStatus;
  moderatorNotes?: string;
  removeTargetPostId?: string;
  removeTargetStatusId?: string;
  removeTargetCommentId?: string;
  removeTargetListingId?: string;
}): Promise<void> {
  const path = `social_reports/${params.reportId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'social_reports', params.reportId), {
      status: params.status,
      ...(params.moderatorNotes
        ? { moderatorNotes: sanitizePublicText(params.moderatorNotes, 500) }
        : {}),
      updatedAt: serverTimestamp(),
    });
    if (params.removeTargetPostId) {
      batch.update(doc(db, 'social_posts', params.removeTargetPostId), {
        moderationStatus: 'removed',
        updatedAt: serverTimestamp(),
      });
    }
    if (params.removeTargetStatusId) {
      batch.update(doc(db, 'social_statuses', params.removeTargetStatusId), {
        moderationStatus: 'removed',
        updatedAt: serverTimestamp(),
      });
    }
    if (params.removeTargetCommentId) {
      batch.update(doc(db, 'social_comments', params.removeTargetCommentId), {
        moderationStatus: 'removed',
        updatedAt: serverTimestamp(),
      });
    }
    if (params.removeTargetListingId) {
      batch.update(doc(db, 'marketplace_listings', params.removeTargetListingId), {
        moderationStatus: 'removed',
        status: 'paused',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Social Notifications & Followers/Following Lists
// ---------------------------------------------------------------------------

export async function emitSocialNotification(params: {
  recipientUid: string;
  actorUid: string;
  actorName: string;
  type: SocialNotificationType;
  postId?: string;
  businessId?: string;
  preview?: string;
}): Promise<void> {
  if (!params.recipientUid || !params.actorUid || params.recipientUid === params.actorUid) {
    return;
  }
  const notificationId = newDocId();
  const payload = clean({
    id: notificationId,
    recipientUid: params.recipientUid,
    actorUid: params.actorUid,
    actorName: sanitizePublicText(params.actorName, 100) || 'Member',
    type: params.type,
    ...(params.postId ? { postId: params.postId } : {}),
    ...(params.businessId ? { businessId: params.businessId } : {}),
    preview: sanitizePublicText(params.preview || '', 220),
    isRead: false,
    createdAtIso: new Date().toISOString(),
    createdAt: serverTimestamp(),
  });
  try {
    await setDoc(doc(db, 'social_notifications', notificationId), payload);
  } catch {
    // Non-blocking notification write so the primary like/follow/comment remains atomic
  }
}

export function subscribeSocialNotifications(
  recipientUid: string,
  callback: (items: SocialNotification[]) => void,
): Unsubscribe {
  if (!recipientUid) {
    callback([]);
    return () => undefined;
  }
  const q = query(
    collection(db, 'social_notifications'),
    where('recipientUid', '==', recipientUid),
    limit(50),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as SocialNotification), id: d.id }))
        .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
      callback(items);
    },
    () => {
      callback([]);
    },
  );
}

export async function markSocialNotificationRead(notificationId: string): Promise<void> {
  if (!notificationId) return;
  try {
    await updateDoc(doc(db, 'social_notifications', notificationId), { isRead: true });
  } catch {
    // Ignore transient failure; next snapshot stays honest
  }
}

export async function notifyFollowersOfBusinessUpdate(params: {
  businessId: string;
  businessOwnerId: string;
  actorUid: string;
  businessName: string;
  postId: string;
  preview?: string;
}): Promise<void> {
  if (!params.businessId || !params.businessOwnerId) return;
  try {
    const followers = await fetchSocialFollowersForOwner(params.businessId, params.businessOwnerId);
    const targets = followers
      .map((f) => f.followerUid)
      .filter((uid) => Boolean(uid && uid !== params.actorUid && uid !== params.businessOwnerId))
      .slice(0, 25);
    await Promise.allSettled(
      targets.map((recipientUid) =>
        emitSocialNotification({
          recipientUid,
          actorUid: params.actorUid,
          actorName: params.businessName,
          type: 'post_update',
          postId: params.postId,
          businessId: params.businessId,
          preview: params.preview || '',
        }),
      ),
    );
  } catch {
    // Non-blocking fan-out so publishing posts never slows or fails
  }
}

export async function deleteSocialNotification(notificationId: string): Promise<void> {
  if (!notificationId) return;
  try {
    await deleteDoc(doc(db, 'social_notifications', notificationId));
  } catch {
    // Ignore transient failure
  }
}

export async function markAllSocialNotificationsRead(
  notifications: SocialNotification[],
): Promise<void> {
  const unread = notifications.filter((n) => !n.isRead);
  if (unread.length === 0) return;
  for (let i = 0; i < unread.length; i += 350) {
    const batch = writeBatch(db);
    for (const n of unread.slice(i, i + 350)) {
      batch.update(doc(db, 'social_notifications', n.id), { isRead: true });
    }
    await batch.commit();
  }
}

export async function fetchSocialFollowersForOwner(
  businessId: string,
  businessOwnerId: string,
): Promise<SocialFollow[]> {
  if (!businessId || !businessOwnerId) return [];
  const snap = await getDocs(
    query(
      collection(db, 'social_follows'),
      where('businessId', '==', businessId),
      where('businessOwnerId', '==', businessOwnerId),
      limit(120),
    ),
  );
  return snap.docs
    .map((d) => d.data() as SocialFollow)
    .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
}

export async function fetchSocialFollowingForUser(uid: string): Promise<SocialFollow[]> {
  if (!uid) return [];
  const snap = await getDocs(
    query(
      collection(db, 'social_follows'),
      where('followerUid', '==', uid),
      limit(120),
    ),
  );
  return snap.docs
    .map((d) => d.data() as SocialFollow)
    .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
}
