import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_EXPIRY_ALERT_CONFIG,
  evaluateProductExpiry,
  normalizeIsoDateCandidate,
  summarizeInventoryExpiryAlerts,
} from '../shared/expiryEngine';
import {
  AGRI_SELLER_ROLE_TYPES,
  buildMultiSectorAiPromptRules,
  computeLivestockAlerts,
  detectBusinessSector,
  EAST_AFRICA_MARKETS,
  findPossibleDuplicateListing,
} from '../shared/agriLivestockEngine';
import { normalizeScannedItem } from '../shared/smartScannerEngine';
import { filterAndSortListings } from '../shared/marketplaceEngine';

test('expiryEngine strictly validates ISO and DD/MM/YYYY dates and never invents dates', () => {
  assert.equal(normalizeIsoDateCandidate('2027-06-15'), '2027-06-15');
  assert.equal(normalizeIsoDateCandidate('15/06/2027'), '2027-06-15');
  assert.equal(normalizeIsoDateCandidate('2027-02-30'), null);
  assert.equal(normalizeIsoDateCandidate('blurry'), null);
  assert.equal(normalizeIsoDateCandidate(''), null);
  assert.equal(normalizeIsoDateCandidate('06/27'), null);
});

test('expiryEngine enforces 90/30/7/Expired thresholds and blocks unreviewed expired sales', () => {
  const today = '2026-12-27';
  const expired = evaluateProductExpiry({ expiryDate: '2026-12-20' }, today, DEFAULT_EXPIRY_ALERT_CONFIG);
  assert.equal(expired.status, 'expired');
  assert.equal(expired.isSaleBlocked, true);
  assert.equal(expired.thresholdHit, 'expired');

  const reviewed = evaluateProductExpiry(
    { expiryDate: '2026-12-20', expiryReviewed: true },
    today,
    DEFAULT_EXPIRY_ALERT_CONFIG,
  );
  assert.equal(reviewed.status, 'expired');
  assert.equal(reviewed.isSaleBlocked, false);

  const c7 = evaluateProductExpiry({ bestBeforeDate: '2027-01-01' }, today, DEFAULT_EXPIRY_ALERT_CONFIG);
  assert.equal(c7.status, 'critical');
  assert.equal(c7.dateKind, 'best_before');
  assert.equal(c7.thresholdHit, '7');

  const c30 = evaluateProductExpiry({ expiryDate: '2027-01-20' }, today, DEFAULT_EXPIRY_ALERT_CONFIG);
  assert.equal(c30.status, 'warning');
  assert.equal(c30.thresholdHit, '30');

  const c90 = evaluateProductExpiry({ expiryDate: '2027-03-01' }, today, DEFAULT_EXPIRY_ALERT_CONFIG);
  assert.equal(c90.status, 'upcoming');
  assert.equal(c90.thresholdHit, '90');

  const summary = summarizeInventoryExpiryAlerts(
    [
      { id: '1', name: 'Milk', expiryDate: '2026-12-20', quantity: 5 },
      { id: '2', name: 'Yogurt', bestBeforeDate: '2027-01-01', quantity: 3 },
      { id: '3', name: 'Juice', expiryDate: '2027-01-20', quantity: 2 },
      { id: '4', name: 'Flour', expiryDate: '2027-03-01', quantity: 4 },
    ],
    today,
    DEFAULT_EXPIRY_ALERT_CONFIG,
  );
  assert.equal(summary.expired.length, 1);
  assert.equal(summary.critical.length, 1);
  assert.equal(summary.warning.length, 1);
  assert.equal(summary.upcoming.length, 1);
  assert.equal(summary.blockedForSaleCount, 1);
});

test('smartScannerEngine preserves packaging fields and flags unclear dates for retake', () => {
  const item = normalizeScannedItem({
    raw: {
      name: 'Kilombero Rice 1kg',
      quantity: 10,
      costPrice: 2500,
      barcode: '6201234567890',
      batchNumber: 'LOT-42A',
      manufacturingDate: '01/05/2026',
      bestBeforeDate: 'blurry??',
      expiryDate: '2027-05-01',
      ocrConfidencePercent: 84,
    },
    tempId: 'tmp_1',
    businessId: 'biz_1',
    sourcePageIndex: 0,
    sourceLabel: 'Label 1',
  });
  assert.equal(item.barcode, '6201234567890');
  assert.equal(item.batchNumber, 'LOT-42A');
  assert.equal(item.manufacturingDate, '2026-05-01');
  assert.equal(item.bestBeforeDate, undefined);
  assert.equal(item.expiryDate, '2027-05-01');
  assert.equal(item.uncertainFields.includes('bestBeforeDate'), true);
  assert.equal(item.retakeRecommended, true);
});

test('agriLivestockEngine covers 7 seller roles, East Africa markets, vet alerts, duplicates, and AI rules', () => {
  assert.equal(AGRI_SELLER_ROLE_TYPES.length, 7);
  assert.ok(EAST_AFRICA_MARKETS.some((m) => m.code === 'TZ'));
  assert.ok(EAST_AFRICA_MARKETS.some((m) => m.code === 'KE'));

  const alerts = computeLivestockAlerts(
    [
      {
        id: 'l1',
        businessId: 'b1',
        ownerId: 'u1',
        createdBy: 'u1',
        name: 'Dairy Herd A',
        species: 'cattle',
        count: 12,
        healthStatus: 'vet_required',
        vaccinationDueDate: '2026-12-20',
        nextVetVisitDate: '2026-12-30',
      },
    ],
    '2026-12-27',
  );
  assert.ok(alerts.some((a) => a.kind === 'vet_required'));
  assert.ok(alerts.some((a) => a.kind === 'vaccination_overdue'));
  assert.ok(alerts.some((a) => a.kind === 'vet_visit_due'));

  const dup = findPossibleDuplicateListing(
    [
      {
        id: 'lst_1',
        businessId: 'b1',
        title: 'Fresh Maize 100kg',
        category: 'Agriculture',
        unit: 'bag',
        status: 'active',
      },
    ],
    {
      businessId: 'b1',
      title: 'fresh  maize 100kg',
      category: 'Agriculture',
      unit: 'bag',
    },
  );
  assert.equal(dup?.id, 'lst_1');

  assert.equal(detectBusinessSector('Livestock Farm', ''), 'livestock');
  assert.equal(detectBusinessSector('Agriculture', ''), 'agriculture');
  const rules = buildMultiSectorAiPromptRules('livestock').join('\n');
  assert.match(rules, /veterinar/i);
  const agriRules = buildMultiSectorAiPromptRules('agriculture').join('\n');
  assert.match(agriRules, /weather/i);
});

test('marketplaceEngine filters Agri Connect sellerRoleType, region, district, and negotiable', () => {
  const listings = [
    {
      id: 'a1',
      businessId: 'b1',
      title: 'Grade A Coffee Beans',
      category: 'Agriculture',
      listingType: 'agricultural' as const,
      unitPrice: 8000,
      availableQty: 50,
      sellerName: 'Kilimanjaro Coop',
      originCountry: 'Tanzania',
      region: 'Arusha',
      district: 'Karatu',
      sellerRoleType: 'crop_farmer',
      negotiable: true,
      status: 'active' as const,
    },
    {
      id: 'a2',
      businessId: 'b2',
      title: 'Hybrid Maize Seed',
      category: 'Inputs',
      listingType: 'agricultural' as const,
      unitPrice: 5000,
      availableQty: 120,
      sellerName: 'AgroSupply Ltd',
      originCountry: 'Kenya',
      region: 'Nakuru',
      district: 'Naivasha',
      sellerRoleType: 'input_supplier',
      negotiable: false,
      status: 'active' as const,
    },
  ];
  const res = filterAndSortListings(listings, {
    sellerRoleType: 'crop_farmer',
    region: 'arusha',
    district: 'karatu',
    negotiable: 'yes',
  });
  assert.equal(res.length, 1);
  assert.equal(res[0].id, 'a1');
});
