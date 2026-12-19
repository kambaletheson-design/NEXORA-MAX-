import assert from 'node:assert/strict';
import {
  aggregateMonetaryEntries,
  buildCurrencyCatalog,
  convertAmountSafe,
  CORE_CURRENCY_CODES,
  CORE_ISO_CURRENCIES,
  detectMentionedCurrencies,
  formatExchangeRatePair,
  getCrossRate,
  isFxSnapshotStale,
  roundForCurrency,
  searchCurrencies,
  type FxRateSnapshot,
} from '../shared/currencyEngine.js';
import {
  canAssignHqRole,
  canRevokeHqRole,
  getHqPermissionsForRole,
  hasHqPermission,
  HQ_DEPARTMENTS,
  HQ_ROLES,
  isHqRole,
} from '../shared/hqRbacEngine.js';
import { en } from '../src/locales/en.js';
import { sw } from '../src/locales/sw.js';
import { fr } from '../src/locales/fr.js';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const sampleSnapshot: FxRateSnapshot = {
  baseCurrency: 'USD',
  rates: {
    USD: 1,
    TZS: 2650,
    KES: 129.5,
    UGX: 3700,
    RWF: 1380,
    EUR: 0.92,
    GBP: 0.79,
    JPY: 155,
  },
  providerName: 'test-verified-provider',
  updatedAtIso: new Date().toISOString(),
  fetchedAtMs: Date.now(),
  stale: false,
  source: 'live',
};

// 1. All 12 African + 11 International ISO 4217 currencies present
test('includes all 12 African and 11 International required ISO currencies', () => {
  const requiredAfrican = ['TZS', 'KES', 'UGX', 'RWF', 'BIF', 'CDF', 'SSP', 'SOS', 'ZAR', 'NGN', 'GHS', 'EGP'];
  const requiredIntl = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY', 'CNY', 'AED', 'SAR', 'INR'];
  for (const c of [...requiredAfrican, ...requiredIntl]) {
    assert.ok(CORE_CURRENCY_CODES.includes(c), `Missing currency ${c}`);
  }
  assert.ok(CORE_ISO_CURRENCIES.length >= 23);
});

// 2. Extensible currency catalog supports additional ISO codes
test('buildCurrencyCatalog extends registry without duplicating core codes', () => {
  const extended = buildCurrencyCatalog([
    { code: 'ZMW', name: 'Zambian Kwacha', nativeName: 'Kwacha', symbol: 'ZK', region: 'africa', decimals: 2, countryHint: 'Zambia', aliases: ['kwacha'] },
    { code: 'USD', name: 'Duplicate USD', nativeName: 'USD', symbol: '$', region: 'international', decimals: 2, countryHint: 'US', aliases: [] },
  ]);
  assert.equal(extended.filter((c) => c.code === 'USD').length, 1);
  assert.equal(extended.filter((c) => c.code === 'ZMW').length, 1);
});

// 3. Currency search filters by code, country, symbol, and region
test('searchCurrencies finds currencies accurately by code, name, country, and region', () => {
  assert.equal(searchCurrencies('rwanda')[0]?.code, 'RWF');
  assert.equal(searchCurrencies('naira')[0]?.code, 'NGN');
  assert.equal(searchCurrencies('eur', undefined, 'international')[0]?.code, 'EUR');
  assert.equal(searchCurrencies('eur', undefined, 'africa').length, 0);
  assert.ok(searchCurrencies('', undefined, 'africa').length >= 12);
});

// 4. Consistent ISO rounding
test('roundForCurrency respects 0-decimal and 2-decimal ISO rules', () => {
  assert.equal(roundForCurrency(2650.7, 'TZS'), 2651);
  assert.equal(roundForCurrency(155.2, 'JPY'), 155);
  assert.equal(roundForCurrency(1380.49, 'RWF'), 1380);
  assert.equal(roundForCurrency(12.345, 'USD'), 12.35);
  assert.equal(roundForCurrency(19.999, 'EUR'), 20);
});

// 5. Cross-rate and conversion preserve original record immutability
test('convertAmountSafe converts accurately without mutating original record', () => {
  const orig = { amount: 100, currency: 'USD' };
  const result = convertAmountSafe(orig, 'TZS', sampleSnapshot);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.originalAmount, 100);
    assert.equal(result.originalCurrency, 'USD');
    assert.equal(result.convertedAmount, 265000);
    assert.equal(result.displayCurrency, 'TZS');
    assert.equal(result.wasConverted, true);
  }
  assert.equal(orig.amount, 100);
  assert.equal(orig.currency, 'USD');
});

// 6. Double-conversion protection
test('convertAmountSafe blocks cascading double conversion', () => {
  const blocked = convertAmountSafe(
    { amount: 265000, currency: 'TZS', alreadyConverted: true, originalAmount: 100, originalCurrency: 'USD' },
    'KES',
    sampleSnapshot,
  );
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.reason, 'double_conversion_blocked');
  }
});

// 7. Unavailable FX snapshot fails honestly without inventing rates
test('missing or unavailable FX snapshot refuses conversion instead of inventing rates', () => {
  const unavailable: FxRateSnapshot = {
    baseCurrency: 'USD',
    rates: {},
    providerName: 'unavailable',
    updatedAtIso: '',
    fetchedAtMs: 0,
    stale: true,
    source: 'unavailable',
  };
  const cross = getCrossRate('USD', 'TZS', unavailable);
  assert.equal(cross.ok, false);
  const conv = convertAmountSafe({ amount: 50, currency: 'USD' }, 'TZS', unavailable);
  assert.equal(conv.ok, false);
});

// 8. Stale FX detection
test('isFxSnapshotStale detects outdated rate timestamps', () => {
  assert.equal(isFxSnapshotStale(Date.now()), false);
  assert.equal(isFxSnapshotStale(Date.now() - 13 * 60 * 60 * 1000), true);
  assert.equal(isFxSnapshotStale(0), true);
});

// 9. Mixed-currency aggregation refuses silent summing on missing rates
test('aggregateMonetaryEntries guards mixed currencies and documents missing rates', () => {
  const complete = aggregateMonetaryEntries(
    [
      { amount: 100, currency: 'USD' },
      { amount: 265000, currency: 'TZS' },
    ],
    'USD',
    sampleSnapshot,
  );
  assert.equal(complete.hasMixedCurrencies, true);
  assert.equal(complete.isCompleteConversion, true);
  assert.equal(complete.totalConverted, 200);

  const incomplete = aggregateMonetaryEntries(
    [
      { amount: 100, currency: 'USD' },
      { amount: 50000, currency: 'SOS' },
    ],
    'USD',
    sampleSnapshot,
  );
  assert.equal(incomplete.isCompleteConversion, false);
  assert.equal(incomplete.totalConverted, null);
  assert.deepEqual(incomplete.missingCurrencies, ['SOS']);
});

// 10. Currency mention detection and FX pair formatting
test('detectMentionedCurrencies and formatExchangeRatePair work cleanly', () => {
  assert.ok(detectMentionedCurrencies('Invoice for 500 USD and 20000 TZS').includes('USD'));
  assert.ok(detectMentionedCurrencies('Price is €45').includes('EUR'));
  assert.equal(formatExchangeRatePair('USD', 'TZS', 2650), '1 USD = 2,650 TZS');
});

// 11. All 7 HQ internal roles & 7 departments exist
test('defines all 7 required NEXORA HQ internal roles and 7 departments', () => {
  assert.equal(HQ_ROLES.length, 7);
  assert.equal(HQ_DEPARTMENTS.length, 7);
  assert.equal(isHqRole('ceo_super_admin'), true);
  assert.equal(isHqRole('business_owner'), false);
  assert.equal(isHqRole('random_customer'), false);
});

// 12. Strict RBAC separation for HQ roles
test('enforces strict role permissions and prevents privilege escalation', () => {
  assert.equal(hasHqPermission('customer_support_agent', 'hq.support.manage'), true);
  assert.equal(hasHqPermission('customer_support_agent', 'hq.staff.manage'), false);
  assert.equal(hasHqPermission('customer_support_agent', 'hq.finance.manage'), false);
  assert.equal(hasHqPermission('finance_manager', 'hq.finance.manage'), true);
  assert.equal(hasHqPermission('finance_manager', 'hq.currency.manage'), true);
  assert.equal(hasHqPermission('finance_manager', 'hq.staff.manage'), false);
  assert.equal(canAssignHqRole('ceo_super_admin', 'security_administrator'), true);
  assert.equal(canAssignHqRole('security_administrator', 'customer_support_agent'), true);
  assert.equal(canAssignHqRole('security_administrator', 'ceo_super_admin'), false);
  assert.equal(canAssignHqRole('marketing_manager', 'finance_manager'), false);
  assert.ok(getHqPermissionsForRole('ceo_super_admin').includes('hq.audit.read'));
});

// 13. Self-revocation and privilege guardrails
test('canRevokeHqRole blocks self-revocation and unauthorized downgrades', () => {
  assert.equal(canRevokeHqRole('u1', 'u1', 'ceo_super_admin', 'ceo_super_admin').allowed, false);
  assert.equal(canRevokeHqRole('sec1', 'ceo1', 'security_administrator', 'ceo_super_admin').allowed, false);
  assert.equal(canRevokeHqRole('ceo1', 'sup1', 'ceo_super_admin', 'customer_support_agent').allowed, true);
});

// 14. Three-language parity for hq and currency keys (SW / EN / FR)
test('maintains 100% EN/SW/FR key parity for hq and currency namespaces and preserves brand names', () => {
  const flattenKeys = (obj: Record<string, unknown>, prefix = ''): string[] => {
    const out: string[] = [];
    for (const [k, v] of Object.entries(obj)) {
      const full = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        out.push(...flattenKeys(v as Record<string, unknown>, full));
      } else {
        out.push(full);
      }
    }
    return out.sort();
  };
  const enHq = flattenKeys(en.hq as unknown as Record<string, unknown>);
  const swHq = flattenKeys(sw.hq as unknown as Record<string, unknown>);
  const frHq = flattenKeys(fr.hq as unknown as Record<string, unknown>);
  assert.deepEqual(swHq, enHq);
  assert.deepEqual(frHq, enHq);

  const enCur = flattenKeys(en.currency as unknown as Record<string, unknown>);
  const swCur = flattenKeys(sw.currency as unknown as Record<string, unknown>);
  const frCur = flattenKeys(fr.currency as unknown as Record<string, unknown>);
  assert.deepEqual(swCur, enCur);
  assert.deepEqual(frCur, enCur);

  assert.ok(sw.hq.backToApp.includes('NEXORA MAX'));
  assert.ok(fr.hq.backToApp.includes('NEXORA MAX'));
  assert.ok(sw.hq.accessDeniedTitle.includes('NEXORA HQ'));
  assert.ok(fr.hq.accessDeniedTitle.includes('NEXORA HQ'));
});

console.log(`\nALL ${passed} TESTS PASSED`);
