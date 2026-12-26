import assert from 'node:assert/strict';
import {
  BUSINESS_CATEGORIES,
  BUSINESS_CATEGORY_IDS,
  BUSINESS_STRUCTURES,
  BUSINESS_STRUCTURE_IDS,
  DEFAULT_CARD_ORDER,
  getDashboardPersonalization,
  getPostOnboardingRoute,
  mapStructureToEntityType,
  resolveBusinessCategoryFromData,
  resolveBusinessStructureFromData,
  resolveIndustryLabel,
  validateCategoryStep,
  validateStructureStep,
} from '../shared/businessOnboarding';
import { en } from '../src/locales/en';
import { sw } from '../src/locales/sw';
import { fr } from '../src/locales/fr';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

test('defines all 14 exact business categories', () => {
  assert.equal(BUSINESS_CATEGORIES.length, 14);
  assert.equal(BUSINESS_CATEGORY_IDS.length, 14);
  const expectedLabels = [
    'Retail Shop',
    'Supermarket',
    'Restaurant and Hotel',
    'Fashion and Clothing',
    'Transport and Logistics',
    'Professional Services',
    'Manufacturing and Industry',
    'Agriculture',
    'Wholesale and Distribution',
    'Construction and Real Estate',
    'Technology and IT',
    'Healthcare',
    'Education',
    'Other',
  ];
  assert.deepEqual(
    BUSINESS_CATEGORIES.map((c) => c.defaultIndustry),
    expectedLabels,
  );
});

test('validates category step and custom type for Other', () => {
  assert.equal(validateCategoryStep('', '').valid, false);
  assert.equal(validateCategoryStep('', '').reason, 'category_required');
  assert.equal(validateCategoryStep('retail_shop', '').valid, true);
  assert.equal(validateCategoryStep('other', '').valid, false);
  assert.equal(validateCategoryStep('other', 'a').reason, 'custom_type_required');
  assert.equal(validateCategoryStep('other', 'Solar Repair').valid, true);
  assert.equal(resolveIndustryLabel('other', 'Solar Repair'), 'Solar Repair');
  assert.equal(resolveIndustryLabel('transport_logistics'), 'Transport and Logistics');
});

test('defines all 3 structures with correct entity mapping and redirect route', () => {
  assert.deepEqual(BUSINESS_STRUCTURE_IDS, [
    'individual',
    'registered_company',
    'enterprise_multi_branch',
  ]);
  assert.equal(BUSINESS_STRUCTURES.length, 3);
  assert.equal(validateStructureStep('').valid, false);
  assert.equal(mapStructureToEntityType('individual'), 'individual');
  assert.equal(mapStructureToEntityType('registered_company'), 'company');
  assert.equal(mapStructureToEntityType('enterprise_multi_branch'), 'company');
  assert.equal(getPostOnboardingRoute('individual'), '/dashboard');
  assert.equal(getPostOnboardingRoute('registered_company'), '/company');
  assert.equal(getPostOnboardingRoute('enterprise_multi_branch'), '/company');
});

test('personalizes dashboard for Retail, Restaurant, Transport, and Services', () => {
  const retail = getDashboardPersonalization({
    businessCategory: 'retail_shop',
    businessStructure: 'individual',
    businessEntityType: 'individual',
  });
  assert.equal(retail.profile, 'retail');
  assert.equal(retail.highlightCompanyManagement, false);
  assert.deepEqual(retail.focusLinkIds, ['sales', 'inventory', 'debts', 'expenses']);

  const restaurant = getDashboardPersonalization({
    businessCategory: 'restaurant_hotel',
    businessStructure: 'individual',
  });
  assert.equal(restaurant.profile, 'restaurant');
  assert.deepEqual(restaurant.focusLinkIds, ['sales', 'inventory', 'expenses', 'customers']);

  const transport = getDashboardPersonalization({
    businessCategory: 'transport_logistics',
    businessStructure: 'individual',
  });
  assert.equal(transport.profile, 'transport');
  assert.equal(transport.cardOrder[0], 'tracking');
  assert.deepEqual(transport.focusLinkIds, ['tracking', 'sales', 'debts', 'expenses']);

  const services = getDashboardPersonalization({
    businessCategory: 'professional_services',
    businessStructure: 'individual',
  });
  assert.equal(services.profile, 'services');
  assert.deepEqual(services.focusLinkIds, ['customers', 'sales', 'debts', 'expenses']);
});

test('personalizes dashboard for Registered Company and Multi-Branch Enterprise', () => {
  const company = getDashboardPersonalization({
    businessCategory: 'wholesale_distribution',
    businessStructure: 'registered_company',
    businessEntityType: 'company',
  });
  assert.equal(company.highlightCompanyManagement, true);
  assert.equal(company.isMultiBranch, false);
  assert.deepEqual(company.focusLinkIds, ['company', 'branches', 'team', 'reports']);

  const enterprise = getDashboardPersonalization({
    businessCategory: 'manufacturing_industry',
    businessStructure: 'enterprise_multi_branch',
    businessEntityType: 'company',
  });
  assert.equal(enterprise.highlightCompanyManagement, true);
  assert.equal(enterprise.isMultiBranch, true);
  assert.deepEqual(enterprise.focusLinkIds, ['company', 'branches', 'team', 'reports']);
});

test('preserves legacy businesses safely without requiring new onboarding fields', () => {
  const legacyUnknown = getDashboardPersonalization({
    industry: 'General Trading Co',
  });
  assert.equal(legacyUnknown.categoryId, null);
  assert.equal(legacyUnknown.structureId, 'individual');
  assert.equal(legacyUnknown.hasPersonalizedFocus, false);
  assert.deepEqual(legacyUnknown.cardOrder, DEFAULT_CARD_ORDER);

  assert.equal(resolveBusinessCategoryFromData({ industry: 'Transport & Cargo' }), 'transport_logistics');
  assert.equal(resolveBusinessStructureFromData({ businessEntityType: 'company' }), 'registered_company');
  assert.equal(resolveBusinessStructureFromData({}), 'individual');
});

test('enforces EN/SW/FR exact copy and localization keys for onboarding', () => {
  assert.equal(en.onboarding.welcomeHeading, 'Welcome to NEXORAMAX');
  assert.equal(en.onboarding.categoryQuestion, 'What type of business do you operate?');
  assert.equal(en.onboarding.structureQuestion, 'How is your business organized?');

  for (const id of BUSINESS_CATEGORY_IDS) {
    assert.ok(en.onboarding.categories[id]?.trim().length > 0, `en missing category ${id}`);
    assert.ok(sw.onboarding.categories[id]?.trim().length > 0, `sw missing category ${id}`);
    assert.ok(fr.onboarding.categories[id]?.trim().length > 0, `fr missing category ${id}`);
  }
  for (const id of BUSINESS_STRUCTURE_IDS) {
    assert.ok(en.onboarding.structures[id]?.title?.trim().length > 0, `en missing structure ${id}`);
    assert.ok(sw.onboarding.structures[id]?.title?.trim().length > 0, `sw missing structure ${id}`);
    assert.ok(fr.onboarding.structures[id]?.title?.trim().length > 0, `fr missing structure ${id}`);
  }
});

console.log(`\nALL ${passed} BUSINESS ONBOARDING TESTS PASSED`);
