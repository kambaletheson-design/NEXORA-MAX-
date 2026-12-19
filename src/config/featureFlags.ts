import { USER_ROLES, type UserRole } from '../types/domain';

/**
 * Controlled product feature flags for gradual rollout.
 * Disabled modules preserve all backend routes, Firestore collections,
 * GPS hardware integrations, and existing user records so they can be
 * re-enabled by flipping the flag to `true`.
 */
export const FEATURE_FLAGS = {
  ENABLE_LOGISTICS_MODULE: false,
  ENABLE_DELIVERY_MODULE: false,
  ENABLE_TRANSPORTATION_MODULE: false,
  ENABLE_LIVE_TRACKING: true,
  ENABLE_NEXORA_SOCIAL: true,
  ENABLE_MARKETPLACE: true,
  ENABLE_COMMUNITY: false,
  ENABLE_AGRICULTURE_MODULE: false,
  ENABLE_PROFILE_PHOTO_UPLOAD: true,
  /** Temporarily disabled — FCM Push + In-App Notifications handle daily summaries and alerts. */
  ENABLE_SMS_CHANNEL: false,
  /** Temporarily disabled — WhatsApp Cloud API is restricted strictly to NEXORA TRACK shipment tracking links. */
  ENABLE_WHATSAPP_GENERAL_MESSAGING: false,
} as const;

export function isWhatsAppTrackingOnlyMode(): boolean {
  return !FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING;
}

export function isLiveTrackingOnlyMode(): boolean {
  return (
    FEATURE_FLAGS.ENABLE_LIVE_TRACKING &&
    !FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE &&
    !FEATURE_FLAGS.ENABLE_DELIVERY_MODULE &&
    !FEATURE_FLAGS.ENABLE_TRANSPORTATION_MODULE
  );
}

/**
 * Signup/onboarding role selector options filtered by active modules.
 * The underlying `USER_ROLES` enum and Zod schemas remain intact so
 * existing driver/logistics accounts continue working unchanged.
 */
export const VISIBLE_SIGNUP_ROLES: UserRole[] = USER_ROLES.filter((role) => {
  if (role === 'driver' && !FEATURE_FLAGS.ENABLE_TRANSPORTATION_MODULE) return false;
  if (role === 'logistics_manager' && !FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE) return false;
  return true;
});
