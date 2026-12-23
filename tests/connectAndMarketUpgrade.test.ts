import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildDirectConversationId,
  buildNexoraConnectUrl,
  filterDirectoryProfilesForSearch,
  getCountryDialCodeLabel,
  getCountryFlagEmoji,
  normalizeNexoraConnectSource,
  resolveProfileAccountType,
} from '../shared/messagingEngine.js';
import { filterAndSortListings } from '../shared/marketplaceEngine.js';

function run(name: string, fn: () => void) {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    throw err;
  }
}

const rulesSrc = fs.readFileSync('firestore.rules', 'utf8');

run('1. direct_conversations rules handle resource == null on get for participants only & list requires participant', () => {
  assert.ok(rulesSrc.includes('match /direct_conversations/{convId}'), 'direct_conversations block must exist');
  assert.ok(rulesSrc.includes('allow get: if isSignedIn()'), 'must split allow get');
  assert.ok(rulesSrc.includes('resource == null'), 'must guard resource == null on get');
  assert.ok(
    rulesSrc.includes("convId.matches('^' + request.auth.uid + '__[a-zA-Z0-9_\\\\-]+$')"),
    'must restrict nonexistent convId get to caller prefix',
  );
  assert.ok(
    rulesSrc.includes("convId.matches('^[a-zA-Z0-9_\\\\-]+__' + request.auth.uid + '$')"),
    'must restrict nonexistent convId get to caller suffix',
  );
  assert.ok(
    rulesSrc.includes('allow list: if isSignedIn() && request.auth.uid in resource.data.participantUids;'),
    'must restrict list queries to participantUids',
  );
  assert.ok(
    !rulesSrc.includes('allow read, write: if true'),
    'must never use open read/write rules',
  );
});

run('2. direct_conversations/messages guards exists() before get() on read and create', () => {
  const convIdx = rulesSrc.indexOf('match /direct_conversations/{convId}');
  assert.ok(convIdx > -1, 'direct_conversations match block must exist');
  const idx = rulesSrc.indexOf('match /messages/{messageId}', convIdx);
  assert.ok(idx > -1, 'messages match block must exist inside direct_conversations');
  const slice = rulesSrc.slice(idx, idx + 1200);
  const existsChecks = slice.match(/exists\(\/databases\/\$\(database\)\/documents\/direct_conversations\/\$\(convId\)\)/g) || [];
  assert.ok(existsChecks.length >= 2, 'must guard exists() before get() on both read and create');
});

run('3. Global directory search filters by country, role, accountType, city, industry, and services', () => {
  const profiles = [
    {
      uid: 'u_me',
      displayName: 'Current User',
      role: 'business_owner',
      country: 'Tanzania',
    },
    {
      uid: 'u_tz_biz',
      displayName: 'Amina Hassan',
      businessName: 'Kilimanjaro Roasters',
      role: 'supplier',
      country: 'Tanzania',
      city: 'Arusha',
      industry: 'Coffee Export',
      services: 'Arabica wholesale beans',
      accountType: 'business' as const,
    },
    {
      uid: 'u_ke_driver',
      displayName: 'John Otieno',
      role: 'driver',
      country: 'Kenya',
      city: 'Mombasa',
      accountType: 'individual' as const,
    },
    {
      uid: 'u_fr_biz',
      displayName: 'Claire Dubois',
      businessName: 'Paris Freight SAS',
      role: 'logistics_manager',
      country: 'France',
      city: 'Lyon',
      services: 'Air cargo customs',
    },
  ];

  // Country filter
  assert.deepEqual(
    filterDirectoryProfilesForSearch(profiles, { currentUid: 'u_me', queryText: '', countryFilter: 'Kenya' }).map((p) => p.uid),
    ['u_ke_driver'],
  );

  // Account type inference + filter
  assert.equal(resolveProfileAccountType(profiles[3]), 'business');
  assert.equal(resolveProfileAccountType(profiles[2]), 'individual');
  assert.deepEqual(
    filterDirectoryProfilesForSearch(profiles, { currentUid: 'u_me', queryText: '', accountTypeFilter: 'business' }).map((p) => p.uid),
    ['u_tz_biz', 'u_fr_biz'],
  );

  // City & services search
  assert.deepEqual(
    filterDirectoryProfilesForSearch(profiles, { currentUid: 'u_me', queryText: 'arabica' }).map((p) => p.uid),
    ['u_tz_biz'],
  );
  assert.deepEqual(
    filterDirectoryProfilesForSearch(profiles, { currentUid: 'u_me', queryText: 'mombasa' }).map((p) => p.uid),
    ['u_ke_driver'],
  );

  // Block exclusion
  assert.deepEqual(
    filterDirectoryProfilesForSearch(profiles, {
      currentUid: 'u_me',
      queryText: '',
      blocks: [{ blockerUid: 'u_me', blockedUid: 'u_tz_biz' }],
    }).map((p) => p.uid),
    ['u_ke_driver', 'u_fr_biz'],
  );
});

run('4. Country flag & international dial code helpers work accurately', () => {
  assert.equal(getCountryFlagEmoji('Tanzania'), '🇹🇿');
  assert.equal(getCountryDialCodeLabel('Tanzania'), '+255');
  assert.equal(getCountryFlagEmoji('France'), '🇫🇷');
  assert.equal(getCountryDialCodeLabel('France'), '+33');
  assert.equal(getCountryFlagEmoji('Unknown Land'), '🌍');
  assert.equal(getCountryDialCodeLabel('Unknown Land'), '');
});

run('5. NEXORA MARKET to NEXORA CONNECT direct seller contact URL includes dm, product, and marketplace source', () => {
  assert.equal(normalizeNexoraConnectSource('marketplace'), 'marketplace');
  const url = buildNexoraConnectUrl({
    from: 'marketplace',
    dm: 'seller_uid_42',
    product: 'Solar Water Pump 5HP',
  });
  assert.equal(url, '/messages?from=marketplace&dm=seller_uid_42&product=Solar+Water+Pump+5HP');
  assert.equal(buildDirectConversationId('user_b', 'user_a'), 'user_a__user_b');
});

run('6. MARKET currency & city filters exclude non-matching listings and keep active-only visibility', () => {
  const listings = [
    {
      id: 'l1',
      businessId: 'biz_1',
      ownerId: 'seller_1',
      title: 'Solar Panel 450W',
      category: 'Electronics',
      listingType: 'wholesale' as const,
      unitPrice: 120,
      availableQty: 50,
      sellerName: 'TZ Solar',
      originCountry: 'Tanzania',
      city: 'Dar es Salaam',
      currency: 'USD',
      status: 'active' as const,
    },
    {
      id: 'l2',
      businessId: 'biz_2',
      ownerId: 'seller_2',
      title: 'Avocado Export Crate',
      category: 'Agriculture',
      listingType: 'agricultural' as const,
      unitPrice: 3500,
      availableQty: 20,
      sellerName: 'Kenya Farms',
      originCountry: 'Kenya',
      city: 'Nairobi',
      currency: 'KES',
      status: 'active' as const,
    },
    {
      id: 'l3',
      businessId: 'biz_3',
      ownerId: 'seller_3',
      title: 'Hidden Paused Item',
      category: 'Electronics',
      listingType: 'wholesale' as const,
      unitPrice: 50,
      availableQty: 10,
      sellerName: 'Other Seller',
      originCountry: 'Tanzania',
      city: 'Dar es Salaam',
      currency: 'USD',
      status: 'paused' as const,
    },
  ];

  assert.deepEqual(
    filterAndSortListings(listings, { currency: 'KES' }).map((l) => l.id),
    ['l2'],
  );
  assert.deepEqual(
    filterAndSortListings(listings, { city: 'dar', currency: 'USD' }).map((l) => l.id),
    ['l1'],
  );
});

run('7. MessagesPage.tsx has zero WhatsApp references and handles access_denied cleanly', () => {
  const messagesSrc = fs.readFileSync('src/pages/MessagesPage.tsx', 'utf8');
  assert.ok(!/whatsapp/i.test(messagesSrc), 'MessagesPage must not contain WhatsApp references');
  assert.ok(messagesSrc.includes("threadStatus === 'access_denied'"), 'MessagesPage must render access_denied state');
  assert.ok(messagesSrc.includes('hasMoreMessages'), 'MessagesPage must support message pagination');
});

console.log('ALL 7 CONNECT & MARKET UPGRADE TESTS PASSED');
