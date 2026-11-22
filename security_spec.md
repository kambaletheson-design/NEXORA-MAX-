# NEXORA MAX Security Specification (Phase 1)

## 1. Data Invariants
1. **Tenant Isolation**: Every business record (`products`, `sales`, `expenses`, `ai_reports`, `audit_logs`) MUST reference an existing `/businesses/{businessId}` document and have `ownerId == business.ownerId`.
2. **Identity Integrity**: On creation, `createdBy` (or `actorUid` / `ownerId` for businesses) MUST strictly equal `request.auth.uid`.
3. **Verified Authentication**: All standard mutations require `request.auth != null && request.auth.token.email_verified == true`.
4. **PII Isolation**: User email and phone are stored in `/users/{userId}/private/info` and are readable/writable strictly by `request.auth.uid == userId` or verified admin.
5. **Privilege Escalation Prevention**: Users cannot assign themselves `'administrator'` role in `/users/{userId}` nor upgrade their `subscriptionPlan` in `/businesses/{businessId}` from the client.
6. **Temporal & Immutable Integrity**: `createdAt == request.time` on creation and `incoming().createdAt == existing().createdAt` on update; `ownerId` and `businessId` are immutable on updates.
7. **Terminal State Locking**: Once a `sale` reaches `paymentStatus == 'paid'` and `balanceDue == 0`, subsequent updates are blocked unless performed by an admin.
8. **Append-Only Audit Logs**: `audit_logs` cannot be updated or deleted by clients (`allow update, delete: if false;`).

## 2. Dirty Dozen Adversarial Payloads
1. **Unverified Write**: `create /businesses/biz_1` with `email_verified: false` -> `PERMISSION_DENIED`.
2. **Self-Admin Role Escalation**: `create /users/uid_1` with `role: "administrator"` -> `PERMISSION_DENIED`.
3. **Subscription Plan Spoofing**: `create /businesses/biz_1` with `subscriptionPlan: "enterprise"` -> `PERMISSION_DENIED`.
4. **Cross-Tenant Product Injection**: `create /products/prod_1` referencing `businessId: "other_users_biz"` -> `PERMISSION_DENIED`.
5. **Shadow / Ghost Field**: `create /products/prod_1` with extra field `isVerified: true` -> `PERMISSION_DENIED`.
6. **ID Poisoning**: `create /products/` with 300-char ID or invalid regex characters (`../admin`) -> `PERMISSION_DENIED`.
7. **Client Timestamp Forgery**: `create /expenses/exp_1` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> `PERMISSION_DENIED`.
8. **PII Blanket Read**: Authenticated user A reading `/users/userB/private/info` -> `PERMISSION_DENIED`.
9. **Blanket List Scraping**: `list /sales` without filtering `ownerId == request.auth.uid` -> `PERMISSION_DENIED`.
10. **Terminal State Tampering**: Updating a `sale` after `paymentStatus == 'paid'` -> `PERMISSION_DENIED`.
11. **Type / Value Poisoning**: Updating `product.sellingPrice` with a string `"1000"` or negative number `-50` -> `PERMISSION_DENIED`.
12. **Audit Log Tampering**: Updating or deleting any document in `/audit_logs/{logId}` -> `PERMISSION_DENIED`.

# NEXORA MAX Community Security Specification (Phase 2)

## 1. Community Invariants
1. **Verified Auth Only**: All Community writes (`community_posts`, `community_comments`, `community_likes`, `community_groups`, `community_group_members`, `community_messages`, `community_reports`, `community_blocks`) require `isVerifiedUser()`.
2. **Author & Admin Ownership**: Posts and comments may only be edited or deleted by `existing().authorUid == request.auth.uid` or `isAdmin()`.
3. **Bounded Engagement Counters**: Non-authors may update ONLY `likesCount` (+/-1), `commentsCount` (+/-1), or `sharesCount` (+1) on posts—never mutating `authorUid`, `title`, `content`, or `createdAt`.
4. **Private Messaging Participant Isolation**: Only `request.auth.uid in resource.data.participants` (or `isAdmin()`) may read/list conversations; only verified senders in `participants` may send messages in that conversation.
5. **Notification & Block Privacy**: Notifications and user blocks are strictly readable by their `recipientUid` / `blockerUid` (or `isAdmin()`).
6. **Moderation & Terminal Report Locking**: Only verified admins (`isAdmin()`) may list all moderation reports, change report statuses, or delete third-party posts/comments; resolved reports cannot be reverted.

## 2. Community Adversarial Checks
1. **Unverified Post Creation**: `create /community_posts/post_1` with `email_verified: false` -> `PERMISSION_DENIED`.
2. **Third-Party Post Edit/Delete**: User B attempting to edit/delete User A's post -> `PERMISSION_DENIED`.
3. **Like Counter Manipulation**: Setting `likesCount: 9999` instead of `+1` -> `PERMISSION_DENIED`.
4. **Private Message Eavesdropping**: User C reading `/community_conversations/{uidA__uidB}` -> `PERMISSION_DENIED`.
5. **Non-Admin Report Resolution**: Non-admin attempting `update /community_reports/rep_1` -> `PERMISSION_DENIED`.
6. **Self-Follow or Spoofed Follow**: Creating `/community_follows/{uidA_uidA}` or setting `followerUid != request.auth.uid` -> `PERMISSION_DENIED`.
7. **Suspended User Write Bypass**: Suspended UID attempting `create /community_posts/post_2` or `create /community_comments/c_2` -> `PERMISSION_DENIED`.
8. **Non-Admin Suspension Tampering**: Non-admin attempting to create, list, or delete `/community_suspensions/{uid}` -> `PERMISSION_DENIED`.

# NEXORA MAX Admin Dashboard Security Specification (Phase 3)

## 1. Admin Dashboard Invariants
1. **Strict Admin Identity**: `isAdmin()` is true strictly for verified users whose UID exists in `/admins/{uid}` OR whose verified email is `nexora.apphp@gmail.com`.
2. **Backend Token & Role Verification**: All `/api/admin/*` endpoints verify the Firebase ID Token via Google Identity Toolkit (`accounts:lookup`) and enforce `emailVerified == true`, `!disabled`, and server-side admin verification (`401` unauthenticated, `403` non-admin).
3. **Zero PII Leakage**: Regular users (`!isAdmin()`) have `allow list: if false;` on `/users/{userId}/private` and `/users`; only owners (their own doc) or verified admins may read user profiles, private contact records, or business listings.
4. **Immutable Account Status for Normal Users**: Normal users must create their `/users/{userId}` document with `accountStatus == 'active'` (if supplied) and are blocked from altering `accountStatus`, `role`, `uid`, or `createdAt` on updates (`affectedKeys().hasOnly(['displayName', 'language', 'activeBusinessId', 'lastLoginAt', 'updatedAt'])`).
5. **Server-Enforced Login Timestamps**: When a user updates `lastLoginAt`, `incoming().lastLoginAt` must strictly equal `request.time`.
6. **Admin Marker Immutability**: `/admins/{adminId}` rejects all client writes (`allow list, create, update, delete: if false;`).

## 2. Admin Adversarial Checks
1. **Unauthenticated Admin API Call**: `GET /api/admin/session` without Bearer token -> HTTP `401`.
2. **Non-Admin Calling Admin API**: Normal verified user calling `GET /api/admin/session` or `POST /api/admin/users/:uid/status` -> HTTP `403`.
3. **Non-Admin Listing All Users**: Normal user calling `list /users` or `list /businesses` without `ownerId == request.auth.uid` -> `PERMISSION_DENIED`.
4. **Self-Status Tampering**: Normal user attempting `update /users/{uid}` setting `accountStatus: "active"` or `"suspended"` -> `PERMISSION_DENIED`.
5. **Client Admin Escalation**: Normal user attempting `create /admins/{uid}` -> `PERMISSION_DENIED`.

# NEXORA MAX AI Daily Business Notification System Security Specification (Phase 4)

## 1. Notification & Report Invariants
1. **Strict Tenant Isolation**: `notification_preferences`, `daily_business_reports`, `business_notifications`, and `fcm_tokens` MUST have `ownerId == request.auth.uid` and reference an owned `/businesses/{businessId}` document (`isBusinessOwner(businessId)`).
2. **Verified Email Required**: All reads/writes on preferences, reports, notifications, and FCM tokens require `isVerifiedUser()`.
3. **Immutable Ownership & Temporal Integrity**: `createdAt == request.time` on creation and immutable `id`, `ownerId`, `businessId`, and `createdAt` on updates.
4. **Controlled Field Mutability**: Users can update `isRead` on their own `business_notifications` without altering report metrics or other fields; updates to `notification_preferences` strictly validate `preferredTime` (`^([01]\\d|2[0-3]):[0-5]\\d$`), boolean category flags, and `timezone`.
5. **Protected Scheduled Cron Endpoint**: `GET`/`POST /api/notifications/cron` requires `Authorization: Bearer <CRON_SECRET>` when triggered externally; user-triggered `POST /api/notifications/generate-daily` requires a valid verified Firebase ID token.
6. **Zero Cross-User Token Hijacking**: Users can only read/write/delete their own `/fcm_tokens/{tokenId}` documents (`ownerId == request.auth.uid`).

## 2. Notification Adversarial Checks
1. **Cross-Tenant Report Read/Write**: User A attempting to read or create a `daily_business_reports` or `business_notifications` doc for User B's `businessId` -> `PERMISSION_DENIED`.
2. **Invalid Schedule Time Injection**: Setting `preferredTime: "99:99"` in `notification_preferences` -> `PERMISSION_DENIED`.
3. **Unauthenticated Cron Invocation**: Calling `/api/notifications/cron` without valid `CRON_SECRET` Bearer header -> HTTP `401`/`403`.
4. **FCM Token Theft**: User A reading or overwriting `/fcm_tokens/{userB_token}` -> `PERMISSION_DENIED`.

# NEXORA MAX NEXORA TRACK Security Specification (Phase 5)

## 1. NEXORA TRACK Invariants
1. **Zero-PII Public Tracking**: `/public_shipments/{trackingCode}` contains strictly status, non-PII origin/destination cities, latest location, ETA, and timeline checkpoints. No sender/recipient names, phones, addresses, fees, or owner UIDs are permitted in the strict field whitelist (`hasOnly`), and `allow list: if false;` prevents enumeration/scraping.
2. **Terminal Shipment State Lock**: Once a shipment reaches `status == 'delivered'`, client updates are blocked in `firestore.rules` (`existing().status != 'delivered'`).
3. **Immutable Shipment History**: `/shipment_events/{eventId}` is append-only (`allow update: if false;`) and tied to verified `actorUid == request.auth.uid` and `isBusinessOwner(businessId)`.
4. **Anti-Covert GPS & Photo Consent Enforcement**: `liveGpsEnabled == true` on `/shipments/{shipmentId}`, GPS coordinates on `/shipment_events/{eventId}`, and POD photos in `proofOfDelivery` are rejected unless explicit consent flags (`gpsConsentGranted == true` / `photoConsentGranted == true`) are present.
5. **Admin-Only Tracking Plan Pricing**: `/tracking_plan_configs/{tierId}` rejects all client writes from non-admin users (`allow create, update, delete: if isAdmin();`).

## 2. NEXORA TRACK Adversarial Checks
1. **Public Tracking Enumeration**: Anonymous or signed-in user calling `list /public_shipments` -> `PERMISSION_DENIED`.
2. **PII Injection into Public Tracking**: Authenticated owner writing `recipientPhone` or `ownerId` into `/public_shipments/{trackingCode}` -> `PERMISSION_DENIED`.
3. **Covert GPS Write Without Consent**: Setting `liveGpsEnabled: true` on `/shipments/{id}` with `gpsConsentGranted: false` -> `PERMISSION_DENIED`.
4. **Post-Delivery Tampering**: Updating status or fee of a `delivered` shipment -> `PERMISSION_DENIED`.
5. **Plan Price Tampering**: Non-admin attempting `update /tracking_plan_configs/PRO` -> `PERMISSION_DENIED`.

# NEXORA MAX NEXORA SOCIAL Security Specification (Phase 6)

## 1. NEXORA SOCIAL Invariants
1. **Verified Auth & Non-Suspended Writes**: All social publishing, interactions, comments, statuses, inquiries, blocks, and reports require `isVerifiedUser()` and `isNotSuspended()`.
2. **Strict Business Ownership & Spoofing Prevention**: Creating or editing `social_business_profiles`, `social_posts`, and `social_statuses` requires `ownerId == request.auth.uid` and `isBusinessOwner(businessId)`.
3. **Admin-Only Verification Badge**: Business owners must create profiles with `verified == false` and cannot modify `verified` or `businessVerified` on updates; only `isAdmin()` may grant or revoke `verified: true`.
4. **Atomic Engagement Counters**: `likesCount`, `savesCount`, `followerCount`, and `viewsCount` increments/decrements on posts, profiles, and statuses are strictly coupled to `existsAfter` / `!existsAfter` of the user's corresponding `/social_likes`, `/social_saves`, `/social_follows`, or `/social_status_views` marker document.
5. **Private Buyer Inquiries (Zero Public PII)**: `social_posts`, `social_business_profiles`, `social_statuses`, and `social_comments` disallow phone/email/PII fields. Private product inquiries live exclusively in `/social_inquiries/{inquiryId}`, readable only by `senderUid`, `recipientOwnerId`, or `isAdmin()`.
6. **Followers-Only Privacy & Moderation Isolation**: Posts/statuses with `visibility == 'followers'` require an active `/social_follows/{businessId}_{uid}` record (or owner/admin). Blocks (`/social_blocks/{blockerUid}_{blockedOwnerUid}`) and moderation reports (`/social_reports/{reportId}`) are strictly scoped.

## 2. NEXORA SOCIAL Adversarial Checks
1. **Verified Badge Spoofing**: Business owner creating a profile with `verified: true` or toggling `verified: true` on update -> `PERMISSION_DENIED`.
2. **Cross-Tenant Post Spoofing**: User A creating a `social_posts` doc claiming `businessId` owned by User B -> `PERMISSION_DENIED`.
3. **Fake Like / Follower Counter Inflation**: Calling `update /social_posts/{id}` with `likesCount: 5000` without an atomic `/social_likes/{id}_{uid}` write -> `PERMISSION_DENIED`.
4. **Private Inquiry Eavesdropping**: User C calling `get` or `list` on `/social_inquiries` belonging to User A & Business B -> `PERMISSION_DENIED`.
5. **Followers-Only Bypass**: Non-follower attempting `get /social_posts/{id}` where `visibility == 'followers'` -> `PERMISSION_DENIED`.
6. **Non-Admin Moderation Tampering**: Non-admin attempting `update /social_reports/{id}` or deleting another business's post -> `PERMISSION_DENIED`.

