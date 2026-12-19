import {
  computeInventoryTotals,
  findDuplicateProduct,
  formatLiveNumericText,
  generateNextProductCode,
  MAX_FINANCIAL_AMOUNT,
  numberToEditableFormatted,
  parseFormattedMoneyInput,
  safeAddMoney,
  safeMultiplyMoney,
  safeRoundCurrency,
  safeSubtractMoney,
  safeSumMoney,
} from '../../shared/inventoryHelpers';
import {
  getDefaultLocaleForLanguage,
  type DateFormatOption,
  type NumberFormatLocale,
  type SupportedCurrency,
  type SupportedLanguage,
} from '../types/domain';

export {
  computeInventoryTotals,
  findDuplicateProduct,
  formatLiveNumericText,
  generateNextProductCode,
  MAX_FINANCIAL_AMOUNT,
  numberToEditableFormatted,
  parseFormattedMoneyInput,
  safeAddMoney,
  safeMultiplyMoney,
  safeRoundCurrency,
  safeSubtractMoney,
  safeSumMoney,
};

export interface RegionalFormatOptions {
  numberFormat?: NumberFormatLocale;
  dateFormat?: DateFormatOption;
  timezone?: string;
  language?: SupportedLanguage;
}

function resolveNumberIntlLocale(options?: RegionalFormatOptions): string {
  if (options?.numberFormat && options.numberFormat !== 'en-US') {
    return options.numberFormat;
  }
  if (options?.language) {
    return getDefaultLocaleForLanguage(options.language);
  }
  return options?.numberFormat || 'en-US';
}

function resolveDateIntlLocale(options?: RegionalFormatOptions): string {
  if (options?.language) {
    return getDefaultLocaleForLanguage(options.language);
  }
  return options?.numberFormat || 'en-US';
}

const ZERO_DECIMAL_CURRENCIES = new Set<string>(['KES', 'TZS', 'UGX', 'RWF', 'BIF', 'SOS', 'JPY']);

export function roundCurrency(value: number): number {
  return safeRoundCurrency(value);
}

export function formatCurrency(
  amount: number,
  currency: SupportedCurrency = 'TZS',
  options?: RegionalFormatOptions,
): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const locale = resolveNumberIntlLocale(options);
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: ZERO_DECIMAL_CURRENCIES.has(currency) ? 0 : 2,
      maximumFractionDigits: ZERO_DECIMAL_CURRENCIES.has(currency) ? 0 : 2,
    }).format(safe);
  } catch {
    return `${currency} ${ZERO_DECIMAL_CURRENCIES.has(currency) ? Math.round(safe) : safe.toFixed(2)}`;
  }
}

export function formatNumber(value: number, options?: RegionalFormatOptions): string {
  const safe = Number.isFinite(value) ? value : 0;
  const locale = resolveNumberIntlLocale(options);
  try {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(safe);
  } catch {
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(safe);
  }
}

export function toJsDate(val: unknown): Date | null {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
  if (typeof val === 'string' || typeof val === 'number') {
    const parsed = new Date(val);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (typeof val === 'object') {
    const rec = val as { toDate?: () => Date; seconds?: number };
    if (typeof rec.toDate === 'function') {
      const d = rec.toDate();
      return Number.isNaN(d.getTime()) ? null : d;
    }
    if (typeof rec.seconds === 'number') {
      const d = new Date(rec.seconds * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  return null;
}

function getDatePartsInTimezone(dObj: Date, timezone = 'UTC'): { y: string; m: string; d: string } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(dObj);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return { y, m, d };
  } catch {
    // Fallback to UTC if an unsupported timezone string is provided
  }
  const y = String(dObj.getUTCFullYear());
  const m = String(dObj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dObj.getUTCDate()).padStart(2, '0');
  return { y, m, d };
}

export function formatDateShort(isoDate: string, options?: RegionalFormatOptions): string {
  if (!isoDate) return '-';
  const tz = options?.timezone || 'UTC';
  const hasTime = isoDate.length > 10 && (isoDate.includes('T') || isoDate.includes(' '));

  let y: string | undefined;
  let m: string | undefined;
  let d: string | undefined;
  let dObj: Date;

  if (hasTime) {
    dObj = new Date(isoDate);
    if (Number.isNaN(dObj.getTime())) return isoDate;
    const tzParts = getDatePartsInTimezone(dObj, tz);
    if (tzParts) {
      y = tzParts.y;
      m = tzParts.m;
      d = tzParts.d;
    }
  } else {
    const clean = isoDate.slice(0, 10);
    const parts = clean.split('-');
    if (parts.length === 3) {
      [y, m, d] = parts;
    }
    dObj = new Date(`${clean}T12:00:00Z`);
    if (Number.isNaN(dObj.getTime())) return isoDate;
  }

  if (y && m && d && options?.dateFormat && options.dateFormat !== 'DD MMM YYYY') {
    if (options.dateFormat === 'YYYY-MM-DD') return `${y}-${m}-${d}`;
    if (options.dateFormat === 'DD/MM/YYYY') return `${d}/${m}/${y}`;
    if (options.dateFormat === 'MM/DD/YYYY') return `${m}/${d}/${y}`;
  }

  try {
    return new Intl.DateTimeFormat(resolveDateIntlLocale(options), {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: tz,
    }).format(dObj);
  } catch {
    return y && m && d ? `${y}-${m}-${d}` : isoDate;
  }
}

export function formatDateTime(val: unknown, options?: RegionalFormatOptions): string {
  const dObj = toJsDate(val);
  if (!dObj) return '-';
  const tz = options?.timezone || 'UTC';
  const locale = resolveDateIntlLocale(options);
  const datePart = formatDateShort(dObj.toISOString(), options);
  try {
    const timePart = new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: tz,
    }).format(dObj);
    return `${datePart}, ${timePart}`;
  } catch {
    return datePart;
  }
}

export function formatLiveTimezoneClock(timezone = 'UTC', locale: string = 'en-US'): string {
  const now = new Date();
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'medium',
      timeZone: timezone || 'UTC',
    }).format(now);
  } catch {
    return now.toISOString();
  }
}

export function todayIsoDate(timezone = 'UTC'): string {
  const parts = getDatePartsInTimezone(new Date(), timezone);
  if (parts) {
    return `${parts.y}-${parts.m}-${parts.d}`;
  }
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function generateEntityId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'id';
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  const ts = Date.now().toString(36);
  return `${cleanPrefix}_${ts}_${rand}`;
}

export function generateInvoiceNumber(prefix = 'NX'): string {
  const now = new Date();
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const seq = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${y}${m}${d}-${seq}`;
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number>>,
): void {
  const escapeCell = (cell: string | number) => {
    const str = String(cell ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
