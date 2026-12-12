import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { optimizeImageForUpload } from '../lib/imageOptimizer';
import { sanitizeStorageSegment, uploadBlobWithRetry } from '../lib/storageUpload';
import { validateSocialImageFile } from '../../shared/nexoraSocialEngine';
import type {
  CommunityCategory,
  CommunityComment,
  CommunityConversation,
  CommunityGroup,
  CommunityNotification,
  CommunityPost,
  CommunityPostType,
  CommunityProfile,
  CommunityReportReason,
  CommunityReportStatus,
  UserRole,
} from '../types/domain';

function newDocId(): string {
  return doc(collection(db, '_ids')).id;
}

function clean<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

export function extractCommunityErrorMessage(err: unknown, fallback = 'Operation failed. Please try again.'): string {
  if (!err) return fallback;
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed?.error) {
      if (parsed.error.toLowerCase().includes('permission')) {
        return 'Permission denied or account restricted. Please verify your email and account status.';
      }
      return parsed.error;
    }
  } catch {
    // Plain error message
  }
  return raw || fallback;
}

export async function checkIsAdminUser(uid: string, email?: string | null): Promise<boolean> {
  if (email && email.toLowerCase() === 'nexora.apphp@gmail.com') {
    return true;
  }
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function upsertCommunityProfile(params: {
  uid: string;
  displayName: string;
  role: UserRole;
  country: string;
  businessName?: string;
  bio?: string;
  expertise?: string;
}) {
  const profileRef = doc(db, 'community_profiles', params.uid);
  const path = `community_profiles/${params.uid}`;
  try {
    const existingSnap = await getDoc(profileRef);
    const payload = clean({
      uid: params.uid,
      displayName: params.displayName.trim().slice(0, 100) || 'Member',
      role: params.role,
      country: params.country.trim().slice(0, 80) || 'Global',
      businessName: params.businessName?.trim() ? params.businessName.trim().slice(0, 120) : undefined,
      bio: params.bio?.trim() ? params.bio.trim().slice(0, 400) : undefined,
      expertise: params.expertise?.trim() ? params.expertise.trim().slice(0, 160) : undefined,
      updatedAt: serverTimestamp(),
    });

    if (!existingSnap.exists()) {
      await setDoc(profileRef, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(profileRef, payload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function uploadCommunityImage(
  file: File,
  uid: string,
  onProgress?: (pct: number) => void,
): Promise<string> {
  const validation = validateSocialImageFile(file);
  if (!validation.valid) {
    throw new Error(validation.message || 'Only image files (PNG, JPG, WebP, GIF) up to 8 MB are allowed.');
  }
  const optimized = await optimizeImageForUpload(file, {
    maxDimension: 1280,
    quality: 0.78,
    preferWebp: true,
  });
  const safeName = sanitizeStorageSegment(optimized.fileName, 'community.webp', 64);
  const path = `community_posts/${uid}/${Date.now()}_${safeName}`;
  return uploadBlobWithRetry({
    path,
    blob: optimized.blob,
    contentType: optimized.mimeType,
    expectedUid: uid,
    onProgress: onProgress ? (info) => onProgress(info.pct) : undefined,
  });
}

export async function createCommunityPost(params: {
  authorUid: string;
  authorName: string;
  authorRole: UserRole;
  authorBusinessName?: string;
  category: CommunityCategory;
  postType: CommunityPostType;
  country: string;
  groupId?: string;
  groupName?: string;
  groupOwnerUid?: string;
  title: string;
  content: string;
  imageUrl?: string;
  partnershipNeed?: string;
}): Promise<string> {
  const id = newDocId();
  const path = `community_posts/${id}`;
  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, 'community_posts', id),
      clean({
        id,
        authorUid: params.authorUid,
        authorName: params.authorName.trim().slice(0, 100),
        authorRole: params.authorRole,
        authorBusinessName: params.authorBusinessName?.trim()
          ? params.authorBusinessName.trim().slice(0, 120)
          : undefined,
        category: params.category,
        postType: params.postType,
        country: params.country.trim().slice(0, 80) || 'Global',
        groupId: params.groupId?.trim() || undefined,
        groupName: params.groupName?.trim() ? params.groupName.trim().slice(0, 120) : undefined,
        title: params.title.trim().slice(0, 180),
        content: params.content.trim().slice(0, 4000),
        imageUrl: params.imageUrl?.trim() ? params.imageUrl.trim().slice(0, 1500) : undefined,
        partnershipNeed: params.partnershipNeed?.trim()
          ? params.partnershipNeed.trim().slice(0, 200)
          : undefined,
        likesCount: 0,
        commentsCount: 0,
        sharesCount: 0,
        isResolved: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );

    if (params.groupId && params.groupOwnerUid && params.groupOwnerUid !== params.authorUid) {
      const notifId = newDocId();
      batch.set(doc(db, 'community_notifications', notifId), {
        id: notifId,
        recipientUid: params.groupOwnerUid,
        actorUid: params.authorUid,
        actorName: params.authorName.trim().slice(0, 100),
        type: 'group_activity',
        entityId: params.groupId,
        preview: `${params.groupName || 'Group'}: ${params.title.trim()}`.slice(0, 180),
        isRead: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCommunityPost(
  postId: string,
  patch: Partial<{
    title: string;
    content: string;
    category: CommunityCategory;
    postType: CommunityPostType;
    country: string;
    partnershipNeed: string;
    imageUrl: string;
  }>,
) {
  const path = `community_posts/${postId}`;
  try {
    await updateDoc(
      doc(db, 'community_posts', postId),
      clean({
        ...patch,
        title: patch.title?.trim().slice(0, 180),
        content: patch.content?.trim().slice(0, 4000),
        country: patch.country?.trim().slice(0, 80),
        partnershipNeed: patch.partnershipNeed?.trim().slice(0, 200),
        imageUrl: patch.imageUrl?.trim().slice(0, 1500),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCommunityPost(postId: string) {
  const path = `community_posts/${postId}`;
  try {
    await deleteDoc(doc(db, 'community_posts', postId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function toggleCommunityPostLike(
  post: CommunityPost,
  uid: string,
  isLiked: boolean,
  actorName?: string,
) {
  const likeId = `${post.id}_${uid}`;
  const path = `community_likes/${likeId}`;
  try {
    const batch = writeBatch(db);
    if (isLiked) {
      batch.delete(doc(db, 'community_likes', likeId));
      batch.update(doc(db, 'community_posts', post.id), {
        likesCount: Math.max(0, post.likesCount - 1),
      });
    } else {
      batch.set(doc(db, 'community_likes', likeId), {
        id: likeId,
        postId: post.id,
        userId: uid,
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'community_posts', post.id), {
        likesCount: post.likesCount + 1,
      });
      if (post.authorUid !== uid && actorName) {
        const notifId = newDocId();
        batch.set(doc(db, 'community_notifications', notifId), {
          id: notifId,
          recipientUid: post.authorUid,
          actorUid: uid,
          actorName: actorName.trim().slice(0, 100),
          type: 'like',
          entityId: post.id,
          preview: post.title.slice(0, 180),
          isRead: false,
          createdAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function shareCommunityPost(post: CommunityPost) {
  const path = `community_posts/${post.id}`;
  try {
    await updateDoc(doc(db, 'community_posts', post.id), {
      sharesCount: post.sharesCount + 1,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createCommunityComment(params: {
  post: CommunityPost;
  parentComment?: CommunityComment;
  authorUid: string;
  authorName: string;
  authorRole: UserRole;
  content: string;
}): Promise<string> {
  const commentId = newDocId();
  const path = `community_comments/${commentId}`;
  try {
    const batch = writeBatch(db);
    const trimmed = params.content.trim().slice(0, 2000);

    batch.set(
      doc(db, 'community_comments', commentId),
      clean({
        id: commentId,
        postId: params.post.id,
        parentCommentId: params.parentComment?.id || undefined,
        authorUid: params.authorUid,
        authorName: params.authorName.trim().slice(0, 100),
        authorRole: params.authorRole,
        content: trimmed,
        isAcceptedAnswer: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );

    batch.update(doc(db, 'community_posts', params.post.id), {
      commentsCount: params.post.commentsCount + 1,
    });

    const recipientUid = params.parentComment
      ? params.parentComment.authorUid
      : params.post.authorUid;

    if (recipientUid && recipientUid !== params.authorUid) {
      const notifId = newDocId();
      batch.set(doc(db, 'community_notifications', notifId), {
        id: notifId,
        recipientUid,
        actorUid: params.authorUid,
        actorName: params.authorName.trim().slice(0, 100),
        type: params.parentComment ? 'reply' : 'comment',
        entityId: params.post.id,
        preview: trimmed.slice(0, 180),
        isRead: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return commentId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteCommunityComment(comment: CommunityComment, post?: CommunityPost) {
  const path = `community_comments/${comment.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'community_comments', comment.id));
    if (post) {
      batch.update(doc(db, 'community_posts', post.id), {
        commentsCount: Math.max(0, post.commentsCount - 1),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function markQaBestAnswer(
  post: CommunityPost,
  comment: CommunityComment,
  actorUid: string,
  actorName: string,
) {
  const path = `community_posts/${post.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'community_comments', comment.id), {
      isAcceptedAnswer: true,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'community_posts', post.id), {
      isResolved: true,
      acceptedCommentId: comment.id,
      updatedAt: serverTimestamp(),
    });
    if (comment.authorUid !== actorUid) {
      const notifId = newDocId();
      batch.set(doc(db, 'community_notifications', notifId), {
        id: notifId,
        recipientUid: comment.authorUid,
        actorUid,
        actorName: actorName.trim().slice(0, 100),
        type: 'qa_accepted',
        entityId: post.id,
        preview: post.title.slice(0, 180),
        isRead: false,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createCommunityGroup(params: {
  name: string;
  description: string;
  category: CommunityCategory;
  country: string;
  createdBy: string;
  creatorName: string;
  creatorRole: UserRole;
}): Promise<string> {
  const groupId = newDocId();
  const membershipId = `${groupId}_${params.createdBy}`;
  const path = `community_groups/${groupId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'community_groups', groupId), {
      id: groupId,
      name: params.name.trim().slice(0, 120),
      description: params.description.trim().slice(0, 600),
      category: params.category,
      country: params.country.trim().slice(0, 80) || 'Global',
      createdBy: params.createdBy,
      creatorName: params.creatorName.trim().slice(0, 100),
      membersCount: 1,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'community_group_members', membershipId), {
      id: membershipId,
      groupId,
      userId: params.createdBy,
      userName: params.creatorName.trim().slice(0, 100),
      userRole: params.creatorRole,
      joinedAt: serverTimestamp(),
    });
    await batch.commit();
    return groupId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function toggleGroupMembership(
  group: CommunityGroup,
  user: { uid: string; displayName: string; role: UserRole },
  isMember: boolean,
) {
  const membershipId = `${group.id}_${user.uid}`;
  const path = `community_group_members/${membershipId}`;
  try {
    const batch = writeBatch(db);
    if (isMember) {
      batch.delete(doc(db, 'community_group_members', membershipId));
      batch.update(doc(db, 'community_groups', group.id), {
        membersCount: Math.max(0, group.membersCount - 1),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'community_group_members', membershipId), {
        id: membershipId,
        groupId: group.id,
        userId: user.uid,
        userName: user.displayName.trim().slice(0, 100),
        userRole: user.role,
        joinedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'community_groups', group.id), {
        membersCount: group.membersCount + 1,
        updatedAt: serverTimestamp(),
      });
      if (group.createdBy !== user.uid) {
        const notifId = newDocId();
        batch.set(doc(db, 'community_notifications', notifId), {
          id: notifId,
          recipientUid: group.createdBy,
          actorUid: user.uid,
          actorName: user.displayName.trim().slice(0, 100),
          type: 'group_activity',
          entityId: group.id,
          preview: group.name.slice(0, 180),
          isRead: false,
          createdAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function followBusinessOwner(
  me: { uid: string; displayName: string },
  target: { uid: string; displayName: string },
) {
  if (me.uid === target.uid) return;
  const followId = `${me.uid}_${target.uid}`;
  const path = `community_follows/${followId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'community_follows', followId), {
      id: followId,
      followerUid: me.uid,
      followerName: me.displayName.trim().slice(0, 100),
      followingUid: target.uid,
      followingName: target.displayName.trim().slice(0, 100),
      createdAt: serverTimestamp(),
    });
    const notifId = newDocId();
    batch.set(doc(db, 'community_notifications', notifId), {
      id: notifId,
      recipientUid: target.uid,
      actorUid: me.uid,
      actorName: me.displayName.trim().slice(0, 100),
      type: 'follow',
      entityId: me.uid,
      preview: target.displayName.trim().slice(0, 180),
      isRead: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function unfollowBusinessOwner(followerUid: string, followingUid: string) {
  const followId = `${followerUid}_${followingUid}`;
  const path = `community_follows/${followId}`;
  try {
    await deleteDoc(doc(db, 'community_follows', followId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function adminSuspendUser(
  uid: string,
  displayName: string,
  reason: string,
  adminUid: string,
) {
  const path = `community_suspensions/${uid}`;
  try {
    await setDoc(doc(db, 'community_suspensions', uid), {
      uid,
      displayName: displayName.trim().slice(0, 100) || 'Member',
      reason: reason.trim().slice(0, 400) || 'Community guidelines violation / spam',
      suspendedBy: adminUid,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function adminUnsuspendUser(uid: string) {
  const path = `community_suspensions/${uid}`;
  try {
    await deleteDoc(doc(db, 'community_suspensions', uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function adminDeleteGroup(groupId: string) {
  const path = `community_groups/${groupId}`;
  try {
    await deleteDoc(doc(db, 'community_groups', groupId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function adminUpdateGroup(
  groupId: string,
  patch: Partial<Pick<CommunityGroup, 'name' | 'description' | 'category' | 'country'>>,
) {
  const path = `community_groups/${groupId}`;
  try {
    await updateDoc(
      doc(db, 'community_groups', groupId),
      clean({
        ...patch,
        name: patch.name?.trim().slice(0, 120),
        description: patch.description?.trim().slice(0, 600),
        country: patch.country?.trim().slice(0, 80),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function getOrCreateConversation(
  me: CommunityProfile,
  other: CommunityProfile,
): Promise<string> {
  const participants = [me.uid, other.uid].sort();
  const convId = `${participants[0]}__${participants[1]}`;
  const convRef = doc(db, 'community_conversations', convId);
  const path = `community_conversations/${convId}`;
  try {
    const snap = await getDoc(convRef);
    const profiles = {
      [me.uid]: clean({
        displayName: me.displayName.slice(0, 100),
        role: me.role,
        country: me.country.slice(0, 80),
        businessName: me.businessName ? me.businessName.slice(0, 120) : undefined,
      }),
      [other.uid]: clean({
        displayName: other.displayName.slice(0, 100),
        role: other.role,
        country: other.country.slice(0, 80),
        businessName: other.businessName ? other.businessName.slice(0, 120) : undefined,
      }),
    };
    if (!snap.exists()) {
      await setDoc(convRef, {
        id: convId,
        participants,
        participantProfiles: profiles,
        lastMessage: '',
        lastSenderUid: me.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(convRef, {
        participantProfiles: profiles,
        updatedAt: serverTimestamp(),
      });
    }
    return convId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function sendPrivateMessage(params: {
  conversation: CommunityConversation;
  senderUid: string;
  senderName: string;
  text: string;
}) {
  const msgId = newDocId();
  const trimmed = params.text.trim().slice(0, 2000);
  if (!trimmed) return;
  const recipientUid =
    params.conversation.participants.find((p) => p !== params.senderUid) || params.senderUid;
  const path = `community_messages/${msgId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'community_messages', msgId), {
      id: msgId,
      conversationId: params.conversation.id,
      senderUid: params.senderUid,
      senderName: params.senderName.trim().slice(0, 100),
      recipientUid,
      text: trimmed,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'community_conversations', params.conversation.id), {
      lastMessage: trimmed.slice(0, 500),
      lastSenderUid: params.senderUid,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (recipientUid !== params.senderUid) {
      const notifId = newDocId();
      batch.set(doc(db, 'community_notifications', notifId), {
        id: notifId,
        recipientUid,
        actorUid: params.senderUid,
        actorName: params.senderName.trim().slice(0, 100),
        type: 'message',
        entityId: params.conversation.id,
        preview: trimmed.slice(0, 180),
        isRead: false,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function markNotificationRead(notifId: string) {
  const path = `community_notifications/${notifId}`;
  try {
    await updateDoc(doc(db, 'community_notifications', notifId), { isRead: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function markAllNotificationsRead(notifications: CommunityNotification[]) {
  const unread = notifications.filter((n) => !n.isRead);
  if (unread.length === 0) return;
  try {
    const batch = writeBatch(db);
    unread.slice(0, 400).forEach((n) => {
      batch.update(doc(db, 'community_notifications', n.id), { isRead: true });
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'community_notifications');
  }
}

export async function blockCommunityUser(
  blockerUid: string,
  blockedUid: string,
  blockedName: string,
) {
  const blockId = `${blockerUid}_${blockedUid}`;
  const path = `community_blocks/${blockId}`;
  try {
    await setDoc(doc(db, 'community_blocks', blockId), {
      id: blockId,
      blockerUid,
      blockedUid,
      blockedName: blockedName.trim().slice(0, 100),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function unblockCommunityUser(blockerUid: string, blockedUid: string) {
  const blockId = `${blockerUid}_${blockedUid}`;
  const path = `community_blocks/${blockId}`;
  try {
    await deleteDoc(doc(db, 'community_blocks', blockId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function submitContentReport(params: {
  reporterUid: string;
  reporterName: string;
  targetType: 'post' | 'comment' | 'user';
  targetId: string;
  targetAuthorUid?: string;
  targetPreview: string;
  reason: CommunityReportReason;
  details?: string;
}) {
  const id = newDocId();
  const path = `community_reports/${id}`;
  try {
    await setDoc(
      doc(db, 'community_reports', id),
      clean({
        id,
        reporterUid: params.reporterUid,
        reporterName: params.reporterName.trim().slice(0, 100),
        targetType: params.targetType,
        targetId: params.targetId.slice(0, 128),
        targetAuthorUid: params.targetAuthorUid?.slice(0, 128),
        targetPreview: params.targetPreview.trim().slice(0, 300) || 'Reported item',
        reason: params.reason,
        details: params.details?.trim() ? params.details.trim().slice(0, 600) : undefined,
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function adminUpdateReportStatus(
  reportId: string,
  status: CommunityReportStatus,
  moderatorNotes?: string,
) {
  const path = `community_reports/${reportId}`;
  try {
    await updateDoc(
      doc(db, 'community_reports', reportId),
      clean({
        status,
        moderatorNotes: moderatorNotes?.trim() ? moderatorNotes.trim().slice(0, 500) : undefined,
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export type CommunityAiAction =
  | 'ask'
  | 'growth_strategy'
  | 'solve_challenge'
  | 'business_ideas'
  | 'summarize_feed'
  | 'draft_post'
  | 'partnership_pitch'
  | 'qa_advice';

export async function callCommunityAi(payload: {
  action: CommunityAiAction;
  language: string;
  category?: string;
  country?: string;
  prompt?: string;
  contextText?: string;
}): Promise<{
  reply: string;
  suggestedTitle?: string;
  suggestedContent?: string;
  model: string;
}> {
  const currentUser = auth.currentUser;
  let token = await currentUser?.getIdToken();
  if (!token) {
    throw new Error('Authentication session expired. Please sign in again.');
  }
  const sendRequest = async (bearer: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 28_000);
    try {
      return await fetch('/api/ai/community', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bearer}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    let res = await sendRequest(token);
    if (res.status === 401 && currentUser) {
      token = await currentUser.getIdToken(true);
      res = await sendRequest(token);
    }
    const rawText = await res.text().catch(() => '');
    type CommunityAiResponse = {
      reply?: string;
      suggestedTitle?: string;
      suggestedContent?: string;
      model?: string;
      error?: string;
    };
    const parseCommunityJson = (text: string): CommunityAiResponse | null => {
      if (!text) return null;
      try {
        return JSON.parse(text) as CommunityAiResponse;
      } catch {
        return null;
      }
    };
    const data = parseCommunityJson(rawText);
    if (!res.ok || !data) {
      const vercelError = res.headers.get('x-vercel-error') || '';
      if (vercelError || rawText.includes('FUNCTION_INVOCATION_FAILED')) {
        throw new Error('AI server encountered a deployment error. Please try again shortly.');
      }
      throw new Error(data?.error || 'Community AI service is currently unavailable.');
    }
    return {
      reply: data.reply || '',
      suggestedTitle: data.suggestedTitle,
      suggestedContent: data.suggestedContent,
      model: data.model || 'gemini-4-hydrogen',
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Community AI timed out. Please try again.');
    }
    if (err instanceof Error) throw err;
    throw new Error('Community AI service is currently unavailable.');
  }
}
