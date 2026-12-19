import assert from 'node:assert/strict';
import {
  DEFAULT_EAC_HUBS,
  EAC_COUNTRY_CODES,
  EAST_AFRICA_COUNTRIES,
  classifyDeliveryType,
  formatStructuredLocationLabel,
  getAvailableCountries,
  getCountryConfig,
  getMergedAreas,
  getMergedCities,
  getMergedDistricts,
  getMergedRegions,
  isLocalDeliveryType,
  searchEastAfricaLocations,
  suggestLogisticsHubs,
  validateStructuredLocation,
  type CustomLocationOverride,
} from '../shared/eastAfricaLocations';
import { sanitizePublicShipmentRecord } from '../shared/nexoraTrackEngine';
import { en } from '../src/locales/en';
import { sw } from '../src/locales/sw';
import { fr } from '../src/locales/fr';
import type { Shipment } from '../src/types/domain';

function collectKeyPaths(obj: Record<string, unknown>, prefix = ''): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out.push(...collectKeyPaths(v as Record<string, unknown>, path));
    } else {
      out.push(path);
    }
  }
  return out.sort();
}

function run() {
  // 1. All 8 EAC partner countries present
  assert.deepEqual(
    [...EAC_COUNTRY_CODES].sort(),
    ['BI', 'CD', 'KE', 'RW', 'SO', 'SS', 'TZ', 'UG'],
  );
  for (const code of EAC_COUNTRY_CODES) {
    const cfg = getCountryConfig(code);
    assert.ok(cfg, `Missing country config for ${code}`);
    assert.equal(cfg.isEacPartner, true);
    assert.ok(cfg.regions.length > 0, `${code} must have regions`);
  }

  // 2. Accurate administrative division counts (no fabricated regions)
  const tz = getCountryConfig('TZ')!;
  const tzMainland = tz.regions.filter((r) => r.subGroup === 'Mainland');
  const tzZanzibar = tz.regions.filter((r) => r.subGroup === 'Zanzibar');
  assert.equal(tzMainland.length, 26, 'Tanzania has 26 official Mainland regions');
  assert.equal(tzZanzibar.length, 5, 'Tanzania has 5 official Zanzibar regions');
  assert.equal(tz.regions.length, 31, 'Tanzania total official regions = 31');
  assert.equal(new Set(tz.regions.map((r) => r.name)).size, 31, 'No duplicate TZ regions');
  for (const r of tz.regions) {
    assert.ok(r.name.trim().length > 0, 'Empty TZ region name');
    assert.ok(r.districts.length > 0, `TZ region ${r.name} must have districts`);
  }

  const ke = getCountryConfig('KE')!;
  assert.equal(ke.regions.length, 47, 'Kenya has 47 official counties');

  const rw = getCountryConfig('RW')!;
  assert.equal(rw.regions.length, 5, 'Rwanda has 5 provinces');
  const rwDistricts = rw.regions.reduce((sum, r) => sum + r.districts.length, 0);
  assert.equal(rwDistricts, 30, 'Rwanda has 30 official districts');

  const bi = getCountryConfig('BI')!;
  assert.equal(bi.regions.length, 5, 'Burundi has 5 reformed official provinces (2025)');

  const cd = getCountryConfig('CD')!;
  assert.equal(cd.regions.length, 26, 'DRC has 26 official provinces');

  const ss = getCountryConfig('SS')!;
  assert.equal(ss.regions.length, 13, 'South Sudan has 10 states + 3 administrative areas');

  const so = getCountryConfig('SO')!;
  assert.equal(so.regions.length, 18, 'Somalia has 18 regions');

  // 3. Cascading filters + admin custom location overrides + cross-EAC search
  const overrides: CustomLocationOverride[] = [
    {
      id: 'ov-1',
      countryCode: 'TZ',
      region: 'Dar es Salaam',
      district: 'Ilala',
      city: 'Dar es Salaam',
      ward: 'Gerezani',
      active: true,
    },
    {
      id: 'ov-2',
      countryCode: 'ET',
      countryName: 'Ethiopia',
      region: 'Addis Ababa',
      district: 'Bole',
      city: 'Addis Ababa',
      active: true,
    },
  ];
  const countriesWithOverride = getAvailableCountries(overrides);
  assert.ok(countriesWithOverride.length >= EAST_AFRICA_COUNTRIES.length + 1);
  assert.ok(countriesWithOverride.some((c) => c.code === 'ET'));

  const tzRegions = getMergedRegions('TZ', overrides);
  assert.ok(tzRegions.some((r) => r.name === 'Dar es Salaam'));
  const darDistricts = getMergedDistricts('TZ', 'Dar es Salaam', overrides);
  assert.ok(darDistricts.some((d) => d.name === 'Ilala'));
  const ilalaCities = getMergedCities('TZ', 'Dar es Salaam', 'Ilala', overrides);
  assert.ok(ilalaCities.includes('Dar es Salaam'));
  const ilalaAreas = getMergedAreas('TZ', 'Dar es Salaam', 'Ilala', overrides);
  assert.ok(ilalaAreas.includes('Gerezani'));

  const searchHits = searchEastAfricaLocations('Kariakoo', undefined, overrides);
  assert.ok(searchHits.length > 0, 'Should find Kariakoo in TZ search');
  assert.equal(searchHits[0].countryCode, 'TZ');

  const addisHits = searchEastAfricaLocations('Addis Ababa', undefined, overrides);
  assert.ok(addisHits.some((h) => h.countryCode === 'ET'));

  // 4. Manual entry validation & label formatting
  const validManual = validateStructuredLocation({
    countryCode: 'TZ',
    countryName: 'Tanzania',
    region: 'Mwanza',
    city: 'Kisesa',
    street: 'Near Bus Stand',
    isManualEntry: true,
  });
  assert.equal(validManual.valid, true);
  assert.equal(validManual.missingFields.length, 0);

  const invalidMissingRegion = validateStructuredLocation({
    countryCode: 'KE',
    city: 'Nairobi',
  });
  assert.equal(invalidMissingRegion.valid, false);
  assert.ok(invalidMissingRegion.missingFields.includes('region'));

  const formatted = formatStructuredLocationLabel({
    street: 'Gate B',
    ward: 'Kariakoo',
    city: 'Dar es Salaam',
    district: 'Ilala',
    region: 'Dar es Salaam',
    countryName: 'Tanzania',
  });
  assert.ok(formatted.includes('Kariakoo'));
  assert.ok(formatted.includes('Tanzania'));

  // 5. Delivery type classification
  assert.equal(
    classifyDeliveryType(
      { countryCode: 'TZ', region: 'Dar es Salaam', district: 'Ilala', city: 'Dar es Salaam', ward: 'Kariakoo' },
      { countryCode: 'TZ', region: 'Dar es Salaam', district: 'Temeke', city: 'Dar es Salaam', ward: 'Mbagala' },
    ),
    'same_city',
  );
  assert.equal(
    classifyDeliveryType(
      { countryCode: 'TZ', region: 'Arusha', district: 'Arusha City', city: 'Arusha' },
      { countryCode: 'TZ', region: 'Arusha', district: 'Longido', city: 'Longido' },
    ),
    'inter_district',
  );
  assert.equal(
    classifyDeliveryType(
      { countryCode: 'TZ', region: 'Dar es Salaam', city: 'Dar es Salaam' },
      { countryCode: 'TZ', region: 'Mwanza', city: 'Mwanza' },
    ),
    'inter_regional',
  );
  assert.equal(
    classifyDeliveryType(
      { countryCode: 'TZ', region: 'Arusha', city: 'Arusha' },
      { countryCode: 'KE', region: 'Nairobi', city: 'Nairobi' },
    ),
    'cross_border',
  );
  assert.equal(
    classifyDeliveryType(
      { countryCode: 'UG', region: 'Central', city: 'Kampala' },
      { countryCode: 'RW', region: 'Kigali', city: 'Kigali' },
    ),
    'cross_border',
  );
  assert.equal(
    classifyDeliveryType(
      { countryCode: 'RW', region: 'Kigali', city: 'Kigali' },
      { countryCode: 'BI', region: 'Bujumbura', city: 'Bujumbura' },
    ),
    'cross_border',
  );
  assert.equal(
    classifyDeliveryType(
      { countryCode: 'TZ', region: 'Kigoma', city: 'Kigoma' },
      { countryCode: 'CD', region: 'South Kivu', city: 'Bukavu' },
    ),
    'cross_border',
  );
  assert.equal(
    classifyDeliveryType(
      { countryCode: 'SS', region: 'Central Equatoria', city: 'Juba' },
      { countryCode: 'UG', region: 'Central', city: 'Kampala' },
    ),
    'cross_border',
  );
  assert.equal(
    classifyDeliveryType(
      { countryCode: 'TZ', region: 'Dar es Salaam', city: 'Dar es Salaam' },
      { countryCode: 'AE', region: 'Dubai', city: 'Dubai' },
    ),
    'international',
  );

  // 6. Smart hubs: NEVER forced/suggested for local deliveries; suggested optionally for long-distance/cross-border
  assert.equal(isLocalDeliveryType('same_city'), true);
  assert.equal(isLocalDeliveryType('same_region'), true);
  assert.equal(isLocalDeliveryType('inter_district'), true);
  assert.equal(isLocalDeliveryType('inter_regional'), false);
  assert.equal(isLocalDeliveryType('cross_border'), false);
  assert.equal(isLocalDeliveryType('international'), false);

  assert.deepEqual(
    suggestLogisticsHubs({
      pickup: { countryCode: 'TZ', region: 'Dar es Salaam', district: 'Ilala', city: 'Dar es Salaam' },
      destination: { countryCode: 'TZ', region: 'Dar es Salaam', district: 'Temeke', city: 'Dar es Salaam' },
    }),
    [],
    'Same-city delivery must never suggest a hub',
  );
  assert.deepEqual(
    suggestLogisticsHubs({
      pickup: { countryCode: 'TZ', region: 'Arusha', district: 'Arusha City', city: 'Arusha' },
      destination: { countryCode: 'TZ', region: 'Arusha', district: 'Longido', city: 'Longido' },
    }),
    [],
    'Inter-district delivery must never suggest a hub',
  );

  const interRegHubs = suggestLogisticsHubs({
    pickup: { countryCode: 'TZ', region: 'Dar es Salaam', city: 'Dar es Salaam' },
    destination: { countryCode: 'TZ', region: 'Mwanza', city: 'Mwanza' },
  });
  assert.ok(interRegHubs.length > 0, 'Inter-regional route should offer optional hubs');

  const tzKeHubs = suggestLogisticsHubs({
    pickup: { countryCode: 'TZ', region: 'Arusha', city: 'Arusha' },
    destination: { countryCode: 'KE', region: 'Nairobi', city: 'Nairobi' },
  });
  assert.ok(tzKeHubs.length > 0, 'Cross-border TZ->KE should suggest optional border/corridor hubs');
  assert.ok(DEFAULT_EAC_HUBS.length >= 10, 'Should provide EAC coordination hubs');

  // 7. PII-safe public tracking projection
  const sampleShipment: Shipment = {
    id: 'shp-test-eac-1',
    ownerId: 'uid-owner-1',
    createdBy: 'uid-owner-1',
    businessId: 'biz-1',
    trackingCode: 'NX-EAC-9991',
    senderName: 'Secret Sender',
    senderPhone: '+255700000001',
    recipientName: 'Secret Recipient',
    recipientPhone: '+254700000002',
    pickupContactName: 'Private Gatekeeper',
    pickupContactPhone: '+255711111111',
    origin: 'Kariakoo, Dar es Salaam',
    destination: 'Westlands, Nairobi',
    pickupLocation: {
      countryCode: 'TZ',
      countryName: 'Tanzania',
      region: 'Dar es Salaam',
      district: 'Ilala',
      city: 'Dar es Salaam',
      ward: 'Kariakoo',
      street: 'Private Plot 42 Secret Alley',
    },
    destinationLocation: {
      countryCode: 'KE',
      countryName: 'Kenya',
      region: 'Nairobi',
      district: 'Westlands',
      city: 'Nairobi',
      street: 'Private Apt 8B',
    },
    deliveryType: 'cross_border',
    hubOptional: true,
    cargoDescription: 'Electronics',
    weightKg: 12,
    deliveryFee: 50000,
    scheduledDate: '2026-12-20',
    status: 'in_transit',
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
  };
  const publicRec = sanitizePublicShipmentRecord({
    shipment: sampleShipment,
    events: [],
    nowMs: Date.parse('2026-12-19T10:05:00.000Z'),
  });
  const serialized = JSON.stringify(publicRec);
  assert.equal(publicRec.deliveryType, 'cross_border');
  assert.equal(publicRec.hubOptional, true);
  assert.equal(publicRec.pickupSummary, 'Dar es Salaam, Tanzania');
  assert.equal(publicRec.destinationSummary, 'Nairobi, Kenya');
  assert.ok(!serialized.includes('Secret Sender'));
  assert.ok(!serialized.includes('+255700000001'));
  assert.ok(!serialized.includes('Secret Recipient'));
  assert.ok(!serialized.includes('+254700000002'));
  assert.ok(!serialized.includes('Private Gatekeeper'));
  assert.ok(!serialized.includes('+255711111111'));
  assert.ok(!serialized.includes('Private Plot 42'));
  assert.ok(!serialized.includes('Private Apt 8B'));

  // 8. EN / SW / FR translation key parity for eacLogistics
  const enKeys = collectKeyPaths(en.eacLogistics as unknown as Record<string, unknown>);
  const swKeys = collectKeyPaths(sw.eacLogistics as unknown as Record<string, unknown>);
  const frKeys = collectKeyPaths(fr.eacLogistics as unknown as Record<string, unknown>);
  assert.deepEqual(swKeys, enKeys, 'Swahili eacLogistics keys must match English');
  assert.deepEqual(frKeys, enKeys, 'French eacLogistics keys must match English');
  assert.ok(enKeys.length >= 45, `Expected comprehensive eacLogistics keys, got ${enKeys.length}`);

  console.log(`eastAfricaLogistics.test.ts passed (${enKeys.length} i18n keys verified across EN/SW/FR).`);
}

run();
