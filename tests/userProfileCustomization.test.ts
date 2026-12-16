import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  PROFILE_LIMITS,
  resolveProfileWelcomeDisplay,
  sanitizeProfileField,
  sanitizeProfilePhotoUrl,
} from '../src/lib/profileCustomization';
import { en } from '../src/locales/en';
import { sw } from '../src/locales/sw';
import { fr } from '../src/locales/fr';

// 1. Field sanitization & length clamping
assert.equal(sanitizeProfileField('  Ediga   Kato  ', PROFILE_LIMITS.DISPLAY_NAME_MAX), 'Ediga Kato');
assert.equal(sanitizeProfileField('A'.repeat(200), PROFILE_LIMITS.TAGLINE_MAX).length, 160);
assert.equal(sanitizeProfileField('B'.repeat(200), PROFILE_LIMITS.BUSINESS_NAME_MAX).length, 120);
assert.equal(sanitizeProfilePhotoUrl('https://firebasestorage.googleapis.com/v0/b/nexora/avatar.webp'), 'https://firebasestorage.googleapis.com/v0/b/nexora/avatar.webp');
assert.equal(sanitizeProfilePhotoUrl('javascript:alert(1)'), '');
assert.equal(sanitizeProfilePhotoUrl('data:image/png;base64,abc'), '');
console.log('PASS: 1. Profile fields and photo URLs sanitize and clamp safely');

// 2. Live preview & Dashboard display resolution precedence
const customResolved = resolveProfileWelcomeDisplay({
  draftDisplayName: '  Amina Hassan  ',
  profileDisplayName: 'Old Name',
  authDisplayName: 'Auth Name',
  draftBusinessName: 'Kibo Fresh Ltd',
  activeBusinessName: 'Old Shop',
  draftTagline: 'Fresh produce delivered every morning.',
  profileTagline: 'Old tagline',
  draftPhotoUrl: 'https://cdn.example.com/amina.webp',
  defaultDisplayName: 'Mfanyabiashara',
  defaultTagline: 'Jukwaa Moja. Huduma Nyingi.',
});
assert.equal(customResolved.displayName, 'Amina Hassan');
assert.equal(customResolved.businessName, 'Kibo Fresh Ltd');
assert.equal(customResolved.tagline, 'Fresh produce delivered every morning.');
assert.equal(customResolved.photoUrl, 'https://cdn.example.com/amina.webp');
assert.equal(customResolved.hasCustomTagline, true);

const fallbackResolved = resolveProfileWelcomeDisplay({
  profileDisplayName: 'Baraka Juma',
  activeBusinessName: 'Baraka Hardware',
  profileTagline: '',
  defaultDisplayName: 'Entrepreneur',
  defaultTagline: 'One Platform. Multiple Services.',
});
assert.equal(fallbackResolved.displayName, 'Baraka Juma');
assert.equal(fallbackResolved.businessName, 'Baraka Hardware');
assert.equal(fallbackResolved.tagline, 'One Platform. Multiple Services.');
assert.equal(fallbackResolved.photoUrl, '');
assert.equal(fallbackResolved.hasCustomTagline, false);
console.log('PASS: 2. Welcome card display resolution prioritizes custom profile and falls back cleanly');

// 3. Language translations for Dashboard welcome card and My Profile UI
assert.equal(sw.homeFeed.welcomeUser, 'Karibu, {{name}}');
assert.equal(en.homeFeed.welcomeUser, 'Welcome, {{name}}');
assert.equal(fr.homeFeed.welcomeUser, 'Bienvenue, {{name}}');
assert.ok(sw.settings.myProfileTab && en.settings.myProfileTab && fr.settings.myProfileTab);
assert.ok(sw.settings.takePhotoCamera && en.settings.takePhotoCamera && fr.settings.takePhotoCamera);
assert.ok(sw.settings.previewTitle && en.settings.previewTitle && fr.settings.previewTitle);
console.log('PASS: 3. Swahili, English, and French profile translations verified');

// 4. Security rules, storage rules, and service persistence wiring
const rulesSrc = fs.readFileSync('firestore.rules', 'utf8');
assert.ok(
  rulesSrc.includes("'photoUrl', 'tagline', 'businessName'"),
  'firestore.rules must allow owner updates to photoUrl, tagline, and businessName',
);
assert.ok(
  rulesSrc.includes("data.get('tagline', '') is string && data.get('tagline', '').size() <= 160"),
  'firestore.rules must enforce tagline max length',
);

const storageRulesSrc = fs.readFileSync('storage.rules', 'utf8');
assert.ok(
  storageRulesSrc.includes('match /profile_pictures/{uid}/{fileName}'),
  'storage.rules must lock profile_pictures/{uid}/{fileName} to owner',
);

const serviceSrc = fs.readFileSync('src/services/firestoreService.ts', 'utf8');
assert.ok(
  serviceSrc.includes("doc(db, 'users', params.uid)") && serviceSrc.includes('photoUrl: clampStr(photoURL, 1500)'),
  'uploadUserProfilePhoto must persist photoUrl to users/{uid} in Firestore',
);

const photoPickerSrc = fs.readFileSync('src/components/profile/ProfilePhotoPicker.tsx', 'utf8');
assert.ok(photoPickerSrc.includes('capture="user"'), 'ProfilePhotoPicker must keep camera capture ready for reactivation');
assert.ok(
  photoPickerSrc.includes('accept="image/jpeg,image/png,image/webp,image/gif"'),
  'ProfilePhotoPicker must keep phone gallery upload ready for reactivation',
);
assert.ok(
  photoPickerSrc.includes('if (!uploadEnabled)') && photoPickerSrc.includes('getInitials(displayName)'),
  'ProfilePhotoPicker must render clean circular initials avatar when uploadEnabled is false',
);

const flagsSrc = fs.readFileSync('src/config/featureFlags.ts', 'utf8');
assert.ok(
  flagsSrc.includes('ENABLE_PROFILE_PHOTO_UPLOAD: false'),
  'ENABLE_PROFILE_PHOTO_UPLOAD must be temporarily false while Storage billing is unconfigured',
);

const settingsSrc = fs.readFileSync('src/pages/ProfileSettingsPage.tsx', 'utf8');
assert.ok(
  settingsSrc.includes('FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD') &&
    settingsSrc.includes("profileForm.register('displayName')") &&
    settingsSrc.includes("profileForm.register('businessName')") &&
    settingsSrc.includes("profileForm.register('tagline')"),
  'ProfileSettingsPage must keep displayName, businessName, and tagline editable while gating photo upload',
);

const welcomeCardSrc = fs.readFileSync('src/components/profile/ProfileWelcomeCard.tsx', 'utf8');
assert.ok(
  welcomeCardSrc.includes('preferInitialsFallback') && welcomeCardSrc.includes('getProfileInitials(displayName)'),
  'ProfileWelcomeCard must support circular initials fallback without altering Dashboard defaults',
);

console.log('PASS: 4. Firestore rules, Storage rules, gated photo upload, initials avatar, and Firestore sync verified');
