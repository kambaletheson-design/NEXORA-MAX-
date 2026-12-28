export type ExpiryStatus = 'expired' | 'critical' | 'warning' | 'upcoming' | 'ok' | 'unknown';

export interface ExpiryAlertConfig {
  /** Alert threshold days sorted descending, e.g. [90, 30, 7]. */
  upcomingDays: number;
  warningDays: number;
  criticalDays: number;
  blockExpiredSale: boolean;
}

export const DEFAULT_EXPIRY_ALERT_CONFIG: ExpiryAlertConfig = {
  upcomingDays: 90,
  warningDays: 30,
  criticalDays: 7,
  blockExpiredSale: true,
};

export interface ProductExpiryLike {
  id: string;
  name: string;
  sku?: string;
  quantity: number;
  unit?: string;
  expiryDate?: string;
  bestBeforeDate?: string;
  manufacturingDate?: string;
  batchNumber?: string;
  barcode?: string;
  expiryReviewed?: boolean;
  status?: 'active' | 'archived';
}

export interface ProductExpiryEvaluation {
  status: ExpiryStatus;
  daysRemaining: number | null;
  referenceDate: string | null;
  dateKind: 'expiry' | 'best_before' | 'none';
  isExpired: boolean;
  isSaleBlocked: boolean;
  thresholdHit: 'expired' | '7' | '30' | '90' | null;
}

export function normalizeExpiryAlertConfig(
  raw?: Partial<ExpiryAlertConfig> | null,
): ExpiryAlertConfig {
  const clamp = (v: unknown, fallback: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(1, Math.min(365, Math.round(n)));
  };
  const criticalDays = clamp(raw?.criticalDays, DEFAULT_EXPIRY_ALERT_CONFIG.criticalDays);
  const warningDays = Math.max(
    criticalDays,
    clamp(raw?.warningDays, DEFAULT_EXPIRY_ALERT_CONFIG.warningDays),
  );
  const upcomingDays = Math.max(
    warningDays,
    clamp(raw?.upcomingDays, DEFAULT_EXPIRY_ALERT_CONFIG.upcomingDays),
  );
  return {
    upcomingDays,
    warningDays,
    criticalDays,
    blockExpiredSale:
      typeof raw?.blockExpiredSale === 'boolean'
        ? raw.blockExpiredSale
        : DEFAULT_EXPIRY_ALERT_CONFIG.blockExpiredSale,
  };
}

/**
 * Validates and normalizes an explicit ISO calendar date (YYYY-MM-DD).
 * Never invents missing dates or converts ambiguous strings silently.
 */
export function normalizeIsoDateCandidate(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (/^(\?+|-+|n\/a|none|null|unknown|missing)$/i.test(s)) return null;

  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (isValidCalendarDate(year, month, day)) {
      return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    }
    return null;
  }

  // Strictly match explicit DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmyMatch = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    if (isValidCalendarDate(year, month, day)) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return null;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1990 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function toUtcDayMs(isoDate: string): number | null {
  const norm = normalizeIsoDateCandidate(isoDate);
  if (!norm) return null;
  const [y, m, d] = norm.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function computeDaysUntilDate(
  targetIso: string | undefined | null,
  todayIso: string,
): number | null {
  if (!targetIso) return null;
  const targetMs = toUtcDayMs(targetIso);
  const todayMs = toUtcDayMs(todayIso);
  if (targetMs === null || todayMs === null) return null;
  return Math.round((targetMs - todayMs) / (24 * 60 * 60 * 1000));
}

export function evaluateProductExpiry(
  product: Pick<ProductExpiryLike, 'expiryDate' | 'bestBeforeDate' | 'expiryReviewed'>,
  todayIso: string,
  config: ExpiryAlertConfig = DEFAULT_EXPIRY_ALERT_CONFIG,
): ProductExpiryEvaluation {
  const expIso = normalizeIsoDateCandidate(product.expiryDate);
  const bbIso = normalizeIsoDateCandidate(product.bestBeforeDate);
  const referenceDate = expIso || bbIso || null;
  const dateKind: ProductExpiryEvaluation['dateKind'] = expIso
    ? 'expiry'
    : bbIso
      ? 'best_before'
      : 'none';

  if (!referenceDate) {
    return {
      status: 'unknown',
      daysRemaining: null,
      referenceDate: null,
      dateKind: 'none',
      isExpired: false,
      isSaleBlocked: false,
      thresholdHit: null,
    };
  }

  const daysRemaining = computeDaysUntilDate(referenceDate, todayIso);
  if (daysRemaining === null) {
    return {
      status: 'unknown',
      daysRemaining: null,
      referenceDate: null,
      dateKind: 'none',
      isExpired: false,
      isSaleBlocked: false,
      thresholdHit: null,
    };
  }

  if (daysRemaining < 0) {
    return {
      status: 'expired',
      daysRemaining,
      referenceDate,
      dateKind,
      isExpired: true,
      isSaleBlocked: config.blockExpiredSale && !product.expiryReviewed,
      thresholdHit: 'expired',
    };
  }

  if (daysRemaining <= config.criticalDays) {
    return {
      status: 'critical',
      daysRemaining,
      referenceDate,
      dateKind,
      isExpired: false,
      isSaleBlocked: false,
      thresholdHit: '7',
    };
  }

  if (daysRemaining <= config.warningDays) {
    return {
      status: 'warning',
      daysRemaining,
      referenceDate,
      dateKind,
      isExpired: false,
      isSaleBlocked: false,
      thresholdHit: '30',
    };
  }

  if (daysRemaining <= config.upcomingDays) {
    return {
      status: 'upcoming',
      daysRemaining,
      referenceDate,
      dateKind,
      isExpired: false,
      isSaleBlocked: false,
      thresholdHit: '90',
    };
  }

  return {
    status: 'ok',
    daysRemaining,
    referenceDate,
    dateKind,
    isExpired: false,
    isSaleBlocked: false,
    thresholdHit: null,
  };
}

export interface InventoryExpirySummary {
  expired: Array<{ product: ProductExpiryLike; evaluation: ProductExpiryEvaluation }>;
  critical: Array<{ product: ProductExpiryLike; evaluation: ProductExpiryEvaluation }>;
  warning: Array<{ product: ProductExpiryLike; evaluation: ProductExpiryEvaluation }>;
  upcoming: Array<{ product: ProductExpiryLike; evaluation: ProductExpiryEvaluation }>;
  totalAlertCount: number;
  blockedForSaleCount: number;
}

export function summarizeInventoryExpiryAlerts<T extends ProductExpiryLike>(
  products: T[],
  todayIso: string,
  config: ExpiryAlertConfig = DEFAULT_EXPIRY_ALERT_CONFIG,
): InventoryExpirySummary {
  const expired: InventoryExpirySummary['expired'] = [];
  const critical: InventoryExpirySummary['critical'] = [];
  const warning: InventoryExpirySummary['warning'] = [];
  const upcoming: InventoryExpirySummary['upcoming'] = [];
  let blockedForSaleCount = 0;

  for (const p of products) {
    if (!p || p.status === 'archived') continue;
    const ev = evaluateProductExpiry(p, todayIso, config);
    if (ev.isSaleBlocked) blockedForSaleCount += 1;
    if (ev.status === 'expired') expired.push({ product: p, evaluation: ev });
    else if (ev.status === 'critical') critical.push({ product: p, evaluation: ev });
    else if (ev.status === 'warning') warning.push({ product: p, evaluation: ev });
    else if (ev.status === 'upcoming') upcoming.push({ product: p, evaluation: ev });
  }

  const byDaysAsc = (
    a: { evaluation: ProductExpiryEvaluation },
    b: { evaluation: ProductExpiryEvaluation },
  ) => (a.evaluation.daysRemaining ?? 99999) - (b.evaluation.daysRemaining ?? 99999);

  expired.sort(byDaysAsc);
  critical.sort(byDaysAsc);
  warning.sort(byDaysAsc);
  upcoming.sort(byDaysAsc);

  return {
    expired,
    critical,
    warning,
    upcoming,
    totalAlertCount: expired.length + critical.length + warning.length + upcoming.length,
    blockedForSaleCount,
  };
}
