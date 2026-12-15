import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { generateEntityId } from '../lib/format';

export type FeedbackCategory = 'general' | 'bug' | 'improvement' | 'praise';
export type FeedbackStatus = 'new' | 'reviewed' | 'resolved';

export const FEEDBACK_FEATURE_KEYS = [
  'dashboard',
  'sales',
  'inventory',
  'debts',
  'ai',
  'scanner',
  'growth_engine',
  'live_tracking',
  'connect',
] as const;

export type FeedbackFeatureKey = (typeof FEEDBACK_FEATURE_KEYS)[number];

export interface UserFeedbackRecord {
  id: string;
  userId: string;
  businessId?: string;
  category: FeedbackCategory;
  rating: number;
  mostHelpfulFeatures?: string[];
  message: string;
  language: string;
  appRoute?: string;
  status: FeedbackStatus;
  createdAt?: unknown;
}

export interface SubmitFeedbackInput {
  userId: string;
  businessId?: string;
  category: FeedbackCategory;
  rating: number;
  mostHelpfulFeatures?: string[];
  message: string;
  language: string;
  appRoute?: string;
}

export function validateFeedbackInput(input: SubmitFeedbackInput): {
  valid: boolean;
  error?: string;
  sanitizedMessage: string;
  sanitizedRating: number;
  sanitizedFeatures: string[];
} {
  const sanitizedMessage = String(input.message || '').trim().slice(0, 2000);
  const sanitizedRating = Math.round(Number(input.rating));
  const allowedFeatures = new Set<string>(FEEDBACK_FEATURE_KEYS);
  const sanitizedFeatures = Array.from(
    new Set(
      (input.mostHelpfulFeatures || [])
        .map((f) => String(f || '').trim())
        .filter((f) => f.length > 0 && f.length <= 40 && allowedFeatures.has(f)),
    ),
  ).slice(0, 10);

  if (!input.userId) {
    return { valid: false, error: 'Authentication required.', sanitizedMessage, sanitizedRating, sanitizedFeatures };
  }
  if (!Number.isInteger(sanitizedRating) || sanitizedRating < 1 || sanitizedRating > 5) {
    return { valid: false, error: 'Rating must be between 1 and 5.', sanitizedMessage, sanitizedRating, sanitizedFeatures };
  }
  if (sanitizedMessage.length < 1) {
    return { valid: false, error: 'Please enter your feedback message.', sanitizedMessage, sanitizedRating, sanitizedFeatures };
  }

  return { valid: true, sanitizedMessage, sanitizedRating, sanitizedFeatures };
}

export async function submitUserFeedback(input: SubmitFeedbackInput): Promise<UserFeedbackRecord> {
  const check = validateFeedbackInput(input);
  if (!check.valid) {
    throw new Error(check.error || 'Invalid feedback.');
  }

  const id = generateEntityId('fb');
  const lang = String(input.language || 'en').trim().slice(0, 10) || 'en';
  const payload: Record<string, unknown> = {
    id,
    userId: input.userId,
    category: input.category,
    rating: check.sanitizedRating,
    message: check.sanitizedMessage,
    language: lang,
    status: 'new',
    createdAt: serverTimestamp(),
  };

  if (input.businessId && input.businessId.trim().length > 0) {
    payload.businessId = input.businessId.trim();
  }
  if (check.sanitizedFeatures.length > 0) {
    payload.mostHelpfulFeatures = check.sanitizedFeatures;
  }
  if (input.appRoute && input.appRoute.trim().length > 0) {
    payload.appRoute = input.appRoute.trim().slice(0, 120);
  }

  try {
    await setDoc(doc(db, 'user_feedback', id), payload);
    return {
      id,
      userId: input.userId,
      businessId: input.businessId,
      category: input.category,
      rating: check.sanitizedRating,
      mostHelpfulFeatures: check.sanitizedFeatures,
      message: check.sanitizedMessage,
      language: lang,
      appRoute: input.appRoute,
      status: 'new',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `user_feedback/${id}`);
  }
}

export async function fetchMyUserFeedback(userId: string): Promise<UserFeedbackRecord[]> {
  if (!userId) return [];
  try {
    const q = query(
      collection(db, 'user_feedback'),
      where('userId', '==', userId),
      orderBy('createdAt', 'desc'),
      limit(25),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserFeedbackRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'user_feedback');
  }
}
