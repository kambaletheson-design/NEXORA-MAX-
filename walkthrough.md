# Security Summary

This walkthrough documents the system-wide reliability audit, authentication & registration security repair, and NEXORA TRACK map configuration improvements applied to NEXORA MAX.

## Verified Repairs & Improvements

1. **NEXORA TRACK Map Configuration & Attribution**
   - Removed all developer configuration instructions (`VITE_MAP_TILE_URL`, tile hosting setup hints, and routing-provider error notices) from customer-facing views (`TransitRouteMap`, `PublicTrackPage`, `DriverPortalPage`, and localization strings).
   - Configured Leaflet + OpenStreetMap (`https://tile.openstreetmap.org/{z}/{x}/{y}.png`) as the automatic default via deployment environment variables with visible `© OpenStreetMap contributors` attribution preserved.
   - Displayed only relevant shipment tracking details (live GPS checkpoints, corridor/road distance, and arrival status).

2. **Server-Side Road Routing Proxy & Secret Protection**
   - Removed `VITE_ROUTING_API_KEY` and client-side `Authorization` headers from `src/lib/mapConfig.ts`, `src/lib/routeProvider.ts`, and `.env.example` so commercial routing credentials are never bundled into frontend JavaScript.
   - Added `POST /api/logistics/route` in `api/_app.ts` reading server-side `ROUTING_PROVIDER_TYPE`, `ROUTING_PROVIDER_URL`, and `ROUTING_API_KEY` environment variables, protected by request schema validation (`logisticsRouteRequestSchema`), rate limiting, and upstream target validation (`sanitizeServerRoutingUrl`).

3. **Production Asset & Push Notification Fixes**
   - Updated `src/pages/AuthPage.tsx` to use a static Vite ES module import for `nexora_auth_architecture_1794678215321.jpg` instead of an unbundled `/src/assets/...` path that would 404 in production builds.
   - Updated `public/firebase-messaging-sw.js` to fall back to `/pwa-192x192.png` instead of `/favicon.svg` (which did not exist in `/public`).
   - Cleaned up developer `VITE_FIREBASE_VAPID_KEY` messages in `dailyNotificationService.ts` and locale files.

4. **External Link Hardening & Auth Timer Efficiency**
   - Enforced `https:`/`http:` URL validation in `src/components/logistics/CarrierAndSettingsPanel.tsx` before rendering carrier tracking links.
   - Guarded `setIdleWarningSecondsLeft` updates in `src/contexts/AuthContext.tsx` to prevent unnecessary 1-second timer state churn.

5. **NEXORA SOCIAL Video Performance, Cancellation & Upload Deduplication**
   - Released HTML5 video decoder buffers (`pause()`, `removeAttribute('src')`, `load()`) inside `inspectVideoAndExtractPoster` (`src/lib/mediaOptimizer.ts`) to prevent Android browser RAM accumulation across repeated video selections.
   - Resumed suspended mobile `AudioContext` instances and throttled canvas frame blitting and progress emissions to `targetFps` in `src/lib/videoCompressor.ts`.
   - Throttled Firebase Storage `state_changed` progress callbacks and wired `AbortSignal` cancellation to active Storage `UploadTask` instances in `src/lib/mediaOptimizer.ts`.
   - Guarded `retry()` in `src/services/socialUploadPipeline.ts` so concurrent retries on active or paused jobs reuse the in-flight run without spawning duplicate Storage uploads.
   - Added duplicate-submit guards, disabled mid-upload close buttons, and unmount `AbortController` cleanup in `StatusComposerModal` (`src/components/social/SocialStatusModals.tsx`) and `SocialComposerModal` (`src/components/social/SocialComposerModal.tsx`).

6. **Database Query Bounds & Toast Timer Cleanup**
   - Added Firestore `limit(...)` bounds to `community_likes`, `community_reports`, and `community_suspensions` listeners in `src/pages/CommunityPage.tsx`, and to `users`, `businesses`, and `community_suspensions` queries in `src/services/adminService.ts`.
   - Cleared overlapping toast auto-dismiss timeouts on repeated triggers and component unmount in `src/pages/SocialPage.tsx` and `src/pages/CommunityPage.tsx`.

7. **Registration, Login & Session Persistence Audit Repair**
   - Updated `src/lib/firebase.ts` to initialize Firebase Auth with IndexedDB-first persistence (`indexedDBLocalPersistence`, falling back to `browserLocalPersistence` and `browserSessionPersistence`) and `browserPopupRedirectResolver` so sessions survive page reloads and Android/PWA restarts reliably.
   - Made new user profile creation in `src/services/firestoreService.ts` (`upsertUserProfile`) transactional (`runTransaction`) with normalized lowercase emails and a `private/info` email length guard, preventing duplicate user profiles or accidental overwrites of `createdAt`, `role`, or `accountStatus`.
   - Updated `src/contexts/AuthContext.tsx` to verify missing profile snapshots against the Firestore server (`getDocFromServer`) before auto-creating a profile (preventing cold offline cache misses from overwriting existing accounts), clear stale pending registration values (`nexora_pending_role`, `nexora_pending_name`) once profiles load, purge temporary auth session keys on logout, and fix the inactivity auto-logout timer reference.
   - Updated `src/pages/AuthPage.tsx` and `src/pages/AdminLoginPage.tsx` to invoke `signInWithPopup` synchronously on click (preserving transient user activation on Android mobile browsers), guard redirect fallback behind top-level window checks (`window.self === window.top`), localize all form validation and error messages (`en`, `sw`, `fr`, plus expanded `getFriendlyAuthErrorMessage`), and normalize email inputs across login, signup, and password reset.
   - Added a 45-second verification email resend cooldown in `src/pages/VerifyEmailPage.tsx` and excluded `/__/` Firebase Auth handler paths from the PWA service worker fallback (`vite.config.ts`).
   - Hardened `canBizUpdate` in `firestore.rules` to require verified admin claims (`isAdmin()`), deployed the updated rules, and enforced active verified-account checks (`disabled` and `emailVerified`) on `GET /api/notifications/push-status` in `api/_app.ts`.

---

## PoC Verification

All checks were executed against the final codebase (`npx tsx`, `npx eslint`, and Vite/TypeScript build):

1. **Routing Credential & Client Bundle Isolation**
   - Verified `src/lib/mapConfig.ts`, `src/lib/routeProvider.ts`, `src/components/logistics/TransitRouteMap.tsx`, `src/pages/PublicTrackPage.tsx`, and `src/pages/DriverPortalPage.tsx` contain zero references to `VITE_ROUTING_API_KEY` or `VITE_MAP_TILE_URL` UI prompts.
   - Verified `tests/costEfficiencyAndMaps.test.ts` confirms `POST /api/logistics/route` validates waypoint coordinates (`400` on invalid input) and safely returns `{ configured: false, route: null }` when no routing provider is configured.

2. **Upstream URL Validation (Internal Network & Metadata Protection)**
   - Verified `sanitizeServerRoutingUrl` in `api/_securityMiddleware.ts` blocks `http://169.254.169.254/...`, `https://127.0.0.1:8080`, `https://10.0.0.5/...`, and `https://router.project-osrm.org`, while allowing valid commercial `https://` routing endpoints.

3. **Video Upload Deduplication & Mobile Decoder Cleanup**
   - Verified `tests/socialVideoUpload.test.ts` confirms `retry()` called during an active or paused upload resumes/reuses the existing task without starting a second Storage upload or duplicate post publish, and confirms decoder cleanup, frame-rate throttling, and `AbortSignal` wiring.

4. **Authentication, Registration & Server Access Verification**
   - Ran `tests/authAuditAndRepair.test.ts` (5/5 passed): verified password complexity rules, friendly EN/SW error mapping without internal leakage, 100% EN/SW/FR auth locale parity, source invariants, and live HTTP Express rejection (`401`) on unauthenticated and forged-token requests across all protected `/api/*` endpoints.
   - Executed live non-destructive verification against Firebase Auth (`nexora-max`) and the running server on port 3000: verified new registration, duplicate email rejection (`EMAIL_EXISTS`), invalid-password rejection, valid login token issuance, server-side rejection of unauthenticated (`401`), unverified (`403`), and non-admin (`403`) sessions, password reset dispatch, and clean deletion of the ephemeral test account.

5. **Firestore Rules, TypeScript Check & Full Module Regression Suite**
   - Ran `npx eslint firestore.rules` (0 errors, 0 warnings) and deployed rules via Firebase RPC.
   - Ran `npx tsc --noEmit` and regression suites (`friendlyError`, `entryServicesHub`, `securityModule`, `offlineFirst`, `driverTrackingAndRules`, `multiBusiness`, `salesSaveFlow`, `messagingSystem`) — all passed.
   - Co-executed `npm run build` (`vite build` + Workbox PWA precache generation) and `npm run lint` cleanly with 0 errors.
