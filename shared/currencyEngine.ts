/**
 * NEXORA MAX — International Multi-Currency Engine (ISO 4217)
 *
 * Design Guarantees:
 * 1. Never hardcode fake exchange rates presented as live.
 * 2. Every transaction keeps its original amount and accounting currency untouched.
 * 3. Conversions require explicit verified rates + timestamp snapshot and prevent double conversion.
 * 4. Mixed-currency aggregations refuse to sum raw numbers without documented conversion.
 * 5. Consistent ISO 4217 decimal rounding across UI, reports, receipts, and API.
 */

export type CurrencyRegion = 'africa' | 'international';

export interface CurrencyDefinition {
  code: string;
  name: string;
  nativeName: string;
  symbol: string;
  region: CurrencyRegion;
  decimals: 0 | 2 | 3;
  countryHint: string;
  aliases: string[];
}

export const CORE_ISO_CURRENCIES: readonly CurrencyDefinition[] = [
  // African Currencies (12 required)
  { code: 'TZS', name: 'Tanzanian Shilling', nativeName: 'Shilingi ya Tanzania', symbol: 'TSh', region: 'africa', decimals: 0, countryHint: 'Tanzania', aliases: ['shilingi', 'tz', 'tanzania'] },
  { code: 'KES', name: 'Kenyan Shilling', nativeName: 'Shilingi ya Kenya', symbol: 'KSh', region: 'africa', decimals: 0, countryHint: 'Kenya', aliases: ['kenya', 'ke', 'ksh'] },
  { code: 'UGX', name: 'Ugandan Shilling', nativeName: 'Shilingi ya Uganda', symbol: 'USh', region: 'africa', decimals: 0, countryHint: 'Uganda', aliases: ['uganda', 'ug', 'ush'] },
  { code: 'RWF', name: 'Rwandan Franc', nativeName: 'Ifaranga ry’u Rwanda', symbol: 'FRw', region: 'africa', decimals: 0, countryHint: 'Rwanda', aliases: ['rwanda', 'rw', 'franc'] },
  { code: 'BIF', name: 'Burundian Franc', nativeName: 'Ifaranga ry’u Burundi', symbol: 'FBu', region: 'africa', decimals: 0, countryHint: 'Burundi', aliases: ['burundi', 'bi', 'franc'] },
  { code: 'CDF', name: 'Congolese Franc', nativeName: 'Franc congolais', symbol: 'FC', region: 'africa', decimals: 2, countryHint: 'DR Congo', aliases: ['congo', 'drc', 'cd', 'kinshasa', 'franc'] },
  { code: 'SSP', name: 'South Sudanese Pound', nativeName: 'South Sudanese Pound', symbol: 'SSP', region: 'africa', decimals: 2, countryHint: 'South Sudan', aliases: ['south sudan', 'juba', 'ss'] },
  { code: 'SOS', name: 'Somali Shilling', nativeName: 'Shilin Soomaali', symbol: 'Sh.So.', region: 'africa', decimals: 0, countryHint: 'Somalia', aliases: ['somalia', 'mogadishu', 'so'] },
  { code: 'ZAR', name: 'South African Rand', nativeName: 'South African Rand', symbol: 'R', region: 'africa', decimals: 2, countryHint: 'South Africa', aliases: ['rand', 'south africa', 'za'] },
  { code: 'NGN', name: 'Nigerian Naira', nativeName: 'Nigerian Naira', symbol: '₦', region: 'africa', decimals: 2, countryHint: 'Nigeria', aliases: ['naira', 'nigeria', 'ng'] },
  { code: 'GHS', name: 'Ghanaian Cedi', nativeName: 'Ghanaian Cedi', symbol: '₵', region: 'africa', decimals: 2, countryHint: 'Ghana', aliases: ['cedi', 'ghana', 'gh'] },
  { code: 'EGP', name: 'Egyptian Pound', nativeName: 'Egyptian Pound', symbol: 'E£', region: 'africa', decimals: 2, countryHint: 'Egypt', aliases: ['egypt', 'eg', 'pound'] },

  // International Currencies (11 required + preserved BRL/MXN)
  { code: 'USD', name: 'US Dollar', nativeName: 'US Dollar', symbol: '$', region: 'international', decimals: 2, countryHint: 'United States', aliases: ['dollar', 'dola', 'us', 'usa'] },
  { code: 'EUR', name: 'Euro', nativeName: 'Euro', symbol: '€', region: 'international', decimals: 2, countryHint: 'Eurozone', aliases: ['euro', 'eu', 'europe', 'yuro'] },
  { code: 'GBP', name: 'British Pound', nativeName: 'Pound Sterling', symbol: '£', region: 'international', decimals: 2, countryHint: 'United Kingdom', aliases: ['pound', 'sterling', 'uk', 'gb', 'pauni'] },
  { code: 'CAD', name: 'Canadian Dollar', nativeName: 'Canadian Dollar', symbol: 'CA$', region: 'international', decimals: 2, countryHint: 'Canada', aliases: ['canada', 'ca', 'dollar'] },
  { code: 'AUD', name: 'Australian Dollar', nativeName: 'Australian Dollar', symbol: 'A$', region: 'international', decimals: 2, countryHint: 'Australia', aliases: ['australia', 'au', 'dollar'] },
  { code: 'CHF', name: 'Swiss Franc', nativeName: 'Schweizer Franken', symbol: 'CHF', region: 'international', decimals: 2, countryHint: 'Switzerland', aliases: ['swiss', 'switzerland', 'ch', 'franc'] },
  { code: 'JPY', name: 'Japanese Yen', nativeName: '日本円', symbol: '¥', region: 'international', decimals: 0, countryHint: 'Japan', aliases: ['yen', 'japan', 'jp'] },
  { code: 'CNY', name: 'Chinese Yuan', nativeName: '人民币', symbol: 'CN¥', region: 'international', decimals: 2, countryHint: 'China', aliases: ['yuan', 'renminbi', 'rmb', 'china', 'cn'] },
  { code: 'AED', name: 'UAE Dirham', nativeName: 'درهم إماراتي', symbol: 'AED', region: 'international', decimals: 2, countryHint: 'United Arab Emirates', aliases: ['dirham', 'uae', 'dubai', 'ae'] },
  { code: 'SAR', name: 'Saudi Riyal', nativeName: 'ريال سعودي', symbol: 'SAR', region: 'international', decimals: 2, countryHint: 'Saudi Arabia', aliases: ['riyal', 'saudi', 'sa'] },
  { code: 'INR', name: 'Indian Rupee', nativeName: 'भारतीय रुपया', symbol: '₹', region: 'international', decimals: 2, countryHint: 'India', aliases: ['rupee', 'india', 'in'] },
  { code: 'BRL', name: 'Brazilian Real', nativeName: 'Real Brasileiro', symbol: 'R$', region: 'international', decimals: 2, countryHint: 'Brazil', aliases: ['real', 'brazil', 'br'] },
  { code: 'MXN', name: 'Mexican Peso', nativeName: 'Peso Mexicano', symbol: 'MX$', region: 'international', decimals: 2, countryHint: 'Mexico', aliases: ['peso', 'mexico', 'mx'] },
];

export const CORE_CURRENCY_CODES: readonly string[] = CORE_ISO_CURRENCIES.map((c) => c.code);

const CURRENCY_MAP = new Map<string, CurrencyDefinition>(
  CORE_ISO_CURRENCIES.map((c) => [c.code, c]),
);

export const ZERO_DECIMAL_CURRENCY_SET = new Set<string>(
  CORE_ISO_CURRENCIES.filter((c) => c.decimals === 0).map((c) => c.code),
);

/**
 * Allows extending the registry at runtime from HQ admin configuration
 * with additional valid ISO 4217 currencies without rewriting code.
 */
export function buildCurrencyCatalog(
  extraCurrencies: CurrencyDefinition[] = [],
): CurrencyDefinition[] {
  const seen = new Set<string>(CORE_CURRENCY_CODES);
  const extras = extraCurrencies.filter((c) => {
    const code = normalizeCurrencyCode(c.code);
    if (!code || seen.has(code)) return false;
    seen.add(code);
    return true;
  });
  return [...CORE_ISO_CURRENCIES, ...extras.map((c) => ({ ...c, code: normalizeCurrencyCode(c.code)! }))];
}

export function normalizeCurrencyCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(clean)) return null;
  return clean;
}

export function getCurrencyDefinition(code: string | undefined | null): CurrencyDefinition | undefined {
  const norm = normalizeCurrencyCode(code);
  return norm ? CURRENCY_MAP.get(norm) : undefined;
}

export function getCurrencyDecimals(code: string | undefined | null): number {
  const def = getCurrencyDefinition(code);
  if (def) return def.decimals;
  return 2;
}

export function roundForCurrency(amount: number, currencyCode: string): number {
  if (!Number.isFinite(amount)) return 0;
  const decimals = getCurrencyDecimals(currencyCode);
  const factor = Math.pow(10, decimals);
  // Epsilon prevents floating-point rounding drift such as 1.005 -> 1.00
  return Math.round((amount + Number.EPSILON * (amount >= 0 ? 1 : -1)) * factor) / factor;
}

export function searchCurrencies(
  query: string,
  catalog: readonly CurrencyDefinition[] = CORE_ISO_CURRENCIES,
  regionFilter?: CurrencyRegion | 'all',
): CurrencyDefinition[] {
  const q = query.trim().toLowerCase();
  const base =
    regionFilter && regionFilter !== 'all'
      ? catalog.filter((c) => c.region === regionFilter)
      : [...catalog];
  if (!q) return base;
  return base.filter(
    (c) =>
      c.code.toLowerCase().includes(q) ||
      c.name.toLowerCase().includes(q) ||
      c.nativeName.toLowerCase().includes(q) ||
      c.symbol.toLowerCase().includes(q) ||
      c.countryHint.toLowerCase().includes(q) ||
      c.aliases.some((alias) => alias.toLowerCase().includes(q)),
  );
}

export interface FxRateSnapshot {
  baseCurrency: string;
  rates: Record<string, number>;
  providerName: string;
  updatedAtIso: string;
  fetchedAtMs: number;
  stale: boolean;
  source: 'live' | 'cache' | 'unavailable';
  error?: string;
}

/**
 * Default stale threshold: 12 hours. Rates older than this are clearly flagged stale.
 */
export const FX_STALE_THRESHOLD_MS = 12 * 60 * 60 * 1000;

export function isFxSnapshotStale(
  fetchedAtMs: number | undefined | null,
  nowMs = Date.now(),
  thresholdMs = FX_STALE_THRESHOLD_MS,
): boolean {
  if (typeof fetchedAtMs !== 'number' || !Number.isFinite(fetchedAtMs) || fetchedAtMs <= 0) {
    return true;
  }
  return nowMs - fetchedAtMs > thresholdMs;
}

export function getCrossRate(
  fromCurrency: string,
  toCurrency: string,
  snapshot: FxRateSnapshot | null | undefined,
): { ok: true; rate: number; rateUpdatedAtIso: string; stale: boolean } | { ok: false; reason: 'same_currency_invalid' | 'missing_snapshot' | 'missing_rate' } {
  const from = normalizeCurrencyCode(fromCurrency);
  const to = normalizeCurrencyCode(toCurrency);
  if (!from || !to) {
    return { ok: false, reason: 'same_currency_invalid' };
  }
  if (from === to) {
    return {
      ok: true,
      rate: 1,
      rateUpdatedAtIso: snapshot?.updatedAtIso || '',
      stale: false,
    };
  }
  if (!snapshot || !snapshot.rates || snapshot.source === 'unavailable') {
    return { ok: false, reason: 'missing_snapshot' };
  }
  const base = normalizeCurrencyCode(snapshot.baseCurrency) || 'USD';
  const rFrom = from === base ? 1 : snapshot.rates[from];
  const rTo = to === base ? 1 : snapshot.rates[to];
  if (
    typeof rFrom !== 'number' ||
    !Number.isFinite(rFrom) ||
    rFrom <= 0 ||
    typeof rTo !== 'number' ||
    !Number.isFinite(rTo) ||
    rTo <= 0
  ) {
    return { ok: false, reason: 'missing_rate' };
  }
  return {
    ok: true,
    rate: rTo / rFrom,
    rateUpdatedAtIso: snapshot.updatedAtIso,
    stale: snapshot.stale || isFxSnapshotStale(snapshot.fetchedAtMs),
  };
}

export interface ConvertedAmountResult {
  ok: true;
  originalAmount: number;
  originalCurrency: string;
  convertedAmount: number;
  displayCurrency: string;
  rateUsed: number;
  rateUpdatedAtIso: string;
  stale: boolean;
  wasConverted: boolean;
}

export interface ConvertedAmountFailure {
  ok: false;
  originalAmount: number;
  originalCurrency: string;
  displayCurrency: string;
  reason: 'invalid_amount' | 'missing_snapshot' | 'missing_rate' | 'double_conversion_blocked' | 'same_currency_invalid';
}

export interface MonetaryRecordLike {
  amount: number;
  currency: string;
  alreadyConverted?: boolean;
  originalAmount?: number;
  originalCurrency?: string;
}

/**
 * Converts a monetary amount from its original accounting currency into a target display currency.
 * - Never mutates the original record.
 * - Refuses to convert an already-converted value to prevent double conversion.
 * - Uses consistent ISO 4217 rounding.
 */
export function convertAmountSafe(
  record: MonetaryRecordLike,
  targetCurrency: string,
  snapshot: FxRateSnapshot | null | undefined,
): ConvertedAmountResult | ConvertedAmountFailure {
  const from = normalizeCurrencyCode(record.currency);
  const to = normalizeCurrencyCode(targetCurrency);
  if (!from || !to) {
    return {
      ok: false,
      originalAmount: Number.isFinite(record.amount) ? record.amount : 0,
      originalCurrency: String(record.currency || ''),
      displayCurrency: String(targetCurrency || ''),
      reason: 'same_currency_invalid',
    };
  }
  if (!Number.isFinite(record.amount)) {
    return {
      ok: false,
      originalAmount: 0,
      originalCurrency: from,
      displayCurrency: to,
      reason: 'invalid_amount',
    };
  }
  if (record.alreadyConverted) {
    // Only allow pass-through if target matches current currency; block cascading re-conversion
    if (from === to) {
      return {
        ok: true,
        originalAmount: typeof record.originalAmount === 'number' ? record.originalAmount : record.amount,
        originalCurrency: record.originalCurrency || from,
        convertedAmount: roundForCurrency(record.amount, to),
        displayCurrency: to,
        rateUsed: 1,
        rateUpdatedAtIso: snapshot?.updatedAtIso || '',
        stale: false,
        wasConverted: false,
      };
    }
    return {
      ok: false,
      originalAmount: typeof record.originalAmount === 'number' ? record.originalAmount : record.amount,
      originalCurrency: record.originalCurrency || from,
      displayCurrency: to,
      reason: 'double_conversion_blocked',
    };
  }
  if (from === to) {
    return {
      ok: true,
      originalAmount: record.amount,
      originalCurrency: from,
      convertedAmount: roundForCurrency(record.amount, to),
      displayCurrency: to,
      rateUsed: 1,
      rateUpdatedAtIso: snapshot?.updatedAtIso || '',
      stale: false,
      wasConverted: false,
    };
  }
  const cross = getCrossRate(from, to, snapshot);
  if (cross.ok === false) {
    return {
      ok: false,
      originalAmount: record.amount,
      originalCurrency: from,
      displayCurrency: to,
      reason: cross.reason,
    };
  }
  return {
    ok: true,
    originalAmount: record.amount,
    originalCurrency: from,
    convertedAmount: roundForCurrency(record.amount * cross.rate, to),
    displayCurrency: to,
    rateUsed: cross.rate,
    rateUpdatedAtIso: cross.rateUpdatedAtIso,
    stale: cross.stale,
    wasConverted: true,
  };
}

export interface CurrencyBreakdownBucket {
  currency: string;
  count: number;
  originalTotal: number;
  convertedTotal: number | null;
  rateUsed: number | null;
}

export interface SafeAggregateResult {
  targetCurrency: string;
  totalConverted: number | null;
  isCompleteConversion: boolean;
  hasMixedCurrencies: boolean;
  rateUpdatedAtIso: string | null;
  stale: boolean;
  missingCurrencies: string[];
  breakdown: CurrencyBreakdownBucket[];
}

/**
 * Safely aggregates monetary entries without silently summing mixed currencies.
 * If any foreign currency lacks a verified FX rate, `totalConverted` returns `null`
 * and `missingCurrencies` lists the unconverted currencies while preserving original buckets.
 */
export function aggregateMonetaryEntries(
  entries: Array<{ amount: number; currency: string }>,
  targetCurrency: string,
  snapshot: FxRateSnapshot | null | undefined,
): SafeAggregateResult {
  const target = normalizeCurrencyCode(targetCurrency) || 'USD';
  const buckets = new Map<string, { count: number; total: number }>();

  for (const e of entries) {
    if (!Number.isFinite(e.amount)) continue;
    const cur = normalizeCurrencyCode(e.currency);
    if (!cur) continue;
    const prev = buckets.get(cur) || { count: 0, total: 0 };
    buckets.set(cur, { count: prev.count + 1, total: prev.total + e.amount });
  }

  const breakdown: CurrencyBreakdownBucket[] = [];
  const missingCurrencies: string[] = [];
  let sumConverted = 0;
  let anyStale = false;
  let rateUpdatedAtIso: string | null = snapshot?.updatedAtIso || null;

  for (const [cur, agg] of buckets.entries()) {
    const roundedOrig = roundForCurrency(agg.total, cur);
    if (cur === target) {
      breakdown.push({
        currency: cur,
        count: agg.count,
        originalTotal: roundedOrig,
        convertedTotal: roundedOrig,
        rateUsed: 1,
      });
      sumConverted += roundedOrig;
    } else {
      const conv = convertAmountSafe({ amount: roundedOrig, currency: cur }, target, snapshot);
      if (conv.ok) {
        breakdown.push({
          currency: cur,
          count: agg.count,
          originalTotal: roundedOrig,
          convertedTotal: conv.convertedAmount,
          rateUsed: conv.rateUsed,
        });
        sumConverted += conv.convertedAmount;
        if (conv.stale) anyStale = true;
        if (conv.rateUpdatedAtIso) rateUpdatedAtIso = conv.rateUpdatedAtIso;
      } else {
        missingCurrencies.push(cur);
        breakdown.push({
          currency: cur,
          count: agg.count,
          originalTotal: roundedOrig,
          convertedTotal: null,
          rateUsed: null,
        });
      }
    }
  }

  const hasMixedCurrencies = buckets.size > 1;
  const isCompleteConversion = missingCurrencies.length === 0;

  return {
    targetCurrency: target,
    totalConverted: isCompleteConversion ? roundForCurrency(sumConverted, target) : null,
    isCompleteConversion,
    hasMixedCurrencies,
    rateUpdatedAtIso: hasMixedCurrencies ? rateUpdatedAtIso : null,
    stale: anyStale,
    missingCurrencies,
    breakdown: breakdown.sort((a, b) => a.currency.localeCompare(b.currency)),
  };
}

/**
 * Formats a concise exchange rate display string (e.g., "1 USD = 2,650 TZS").
 */
export function formatExchangeRatePair(
  fromCurrency: string,
  toCurrency: string,
  rate: number,
  locale = 'en-US',
): string {
  if (!Number.isFinite(rate) || rate <= 0) return '—';
  const maxFrac = rate >= 100 ? 0 : rate >= 1 ? 4 : 6;
  try {
    const formatted = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 0,
      maximumFractionDigits: maxFrac,
    }).format(rate);
    return `1 ${fromCurrency.toUpperCase()} = ${formatted} ${toCurrency.toUpperCase()}`;
  } catch {
    return `1 ${fromCurrency.toUpperCase()} = ${rate.toFixed(maxFrac)} ${toCurrency.toUpperCase()}`;
  }
}

/**
 * Detects currency codes or common symbols mentioned in natural language text
 * (useful for NEXORA AI multilingual & multi-currency parsing).
 */
export function detectMentionedCurrencies(text: string): string[] {
  if (!text) return [];
  const found = new Set<string>();
  const upper = text.toUpperCase();
  for (const def of CORE_ISO_CURRENCIES) {
    const codeRegex = new RegExp(`\\b${def.code}\\b`, 'i');
    if (codeRegex.test(upper)) {
      found.add(def.code);
      continue;
    }
    const lower = text.toLowerCase();
    if (def.symbol.length >= 1 && ['$', '€', '£', '₦', '₵', '¥', '₹'].includes(def.symbol) && text.includes(def.symbol)) {
      found.add(def.code);
      continue;
    }
    if (def.symbol.length >= 2 && lower.includes(def.symbol.toLowerCase())) {
      found.add(def.code);
      continue;
    }
    if (lower.includes(def.name.toLowerCase())) {
      found.add(def.code);
    }
  }
  return Array.from(found);
}
