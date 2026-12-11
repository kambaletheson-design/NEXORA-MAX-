import type { Sale } from '../src/types/domain.js';
import { safeRoundCurrency, safeSumMoney } from './inventoryHelpers.js';

export const DEFAULT_SALES_TIMEZONE = 'Africa/Dar_es_Salaam';

export interface SalesAggregationSummary {
  timezone: string;
  todayDateKey: string;
  weekStartDateKey: string;
  monthKey: string;
  yearKey: string;
  todaySalesTotal: number;
  todayTransactionsCount: number;
  weekSalesTotal: number;
  weekTransactionsCount: number;
  monthSalesTotal: number;
  monthTransactionsCount: number;
  yearSalesTotal: number;
  yearTransactionsCount: number;
  allTimeSalesTotal: number;
  totalTransactionsCount: number;
  totalAmountCollected: number;
  totalOutstandingPayments: number;
  unpaidTransactionsCount: number;
}

export function extractTimestampValueMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof val === 'object') {
    const obj = val as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: number;
      _seconds?: number;
    };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : 0;
    }
    if (typeof obj.toDate === 'function') {
      const d = obj.toDate();
      return d instanceof Date ? d.getTime() : 0;
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      return obj.seconds * 1000;
    }
    if (typeof obj._seconds === 'number' && Number.isFinite(obj._seconds)) {
      return obj._seconds * 1000;
    }
  }
  return 0;
}

export function getTzDateKey(
  input: Date | string | number | unknown = new Date(),
  timezone: string = DEFAULT_SALES_TIMEZONE,
): string {
  const safeTz = timezone && timezone.trim().length >= 2 ? timezone.trim() : DEFAULT_SALES_TIMEZONE;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
  }

  let dateObj: Date;
  if (input instanceof Date) {
    dateObj = input;
  } else {
    const ms = extractTimestampValueMs(input);
    dateObj = ms > 0 ? new Date(ms) : new Date();
  }
  if (Number.isNaN(dateObj.getTime())) {
    dateObj = new Date();
  }

  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: safeTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(dateObj);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) {
      return `${y}-${m}-${d}`;
    }
  } catch {
    // Fallback to UTC if an unsupported IANA timezone string is provided
  }
  return dateObj.toISOString().slice(0, 10);
}

export function getWeekStartDateKey(todayKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayKey);
  if (!match) return todayKey;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month, day));
  const dow = utc.getUTCDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const diffToMonday = dow === 0 ? 6 : dow - 1;
  utc.setUTCDate(utc.getUTCDate() - diffToMonday);
  return utc.toISOString().slice(0, 10);
}

/**
 * Merges individual sales transactions stored in the `businesses/{businessId}/sales`
 * subcollection with top-level `sales` records, deduplicating by `sale.id` so no
 * transaction is ever double-counted while preserving all legacy and new records.
 */
export function mergeSalesRecords(
  subcollectionSales: readonly Sale[],
  legacyTopLevelSales: readonly Sale[],
): Sale[] {
  const byId = new Map<string, Sale>();

  for (const sale of legacyTopLevelSales) {
    if (!sale || !sale.id) continue;
    byId.set(sale.id, sale);
  }

  for (const subSale of subcollectionSales) {
    if (!subSale || !subSale.id) continue;
    const existing = byId.get(subSale.id);
    if (!existing) {
      byId.set(subSale.id, subSale);
      continue;
    }
    const existingMs = extractTimestampValueMs(existing.updatedAt ?? existing.createdAt);
    const subMs = extractTimestampValueMs(subSale.updatedAt ?? subSale.createdAt);
    if (subMs >= existingMs) {
      byId.set(subSale.id, subSale);
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const dateCmp = String(b.saleDate || '').localeCompare(String(a.saleDate || ''));
    if (dateCmp !== 0) return dateCmp;
    const bMs = extractTimestampValueMs(b.createdAt ?? b.updatedAt);
    const aMs = extractTimestampValueMs(a.createdAt ?? a.updatedAt);
    if (bMs !== aMs) return bMs - aMs;
    return String(b.invoiceNumber || b.id).localeCompare(String(a.invoiceNumber || a.id));
  });
}

export function resolveSaleDateKey(
  sale: Pick<Sale, 'saleDate' | 'createdAt' | 'updatedAt'>,
  timezone: string = DEFAULT_SALES_TIMEZONE,
): string {
  const rawDate = (sale.saleDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    return rawDate;
  }
  if (rawDate) {
    return getTzDateKey(rawDate, timezone);
  }
  return getTzDateKey(sale.createdAt ?? sale.updatedAt ?? new Date(), timezone);
}

export function computeSalesAggregation(
  sales: readonly Sale[],
  options: {
    businessId?: string;
    timezone?: string;
    referenceDate?: Date;
  } = {},
): SalesAggregationSummary {
  const timezone =
    options.timezone && options.timezone.trim().length >= 2
      ? options.timezone.trim()
      : DEFAULT_SALES_TIMEZONE;
  const refDate = options.referenceDate || new Date();
  const todayDateKey = getTzDateKey(refDate, timezone);
  const weekStartDateKey = getWeekStartDateKey(todayDateKey);
  const monthKey = todayDateKey.slice(0, 7);
  const yearKey = todayDateKey.slice(0, 4);

  const scopedSales = options.businessId
    ? sales.filter((s) => s.businessId === options.businessId)
    : [...sales];

  const todaySales: Sale[] = [];
  const weekSales: Sale[] = [];
  const monthSales: Sale[] = [];
  const yearSales: Sale[] = [];
  const unpaidSales: Sale[] = [];

  for (const sale of scopedSales) {
    const saleKey = resolveSaleDateKey(sale, timezone);
    if (saleKey === todayDateKey) {
      todaySales.push(sale);
    }
    if (saleKey >= weekStartDateKey && saleKey <= todayDateKey) {
      weekSales.push(sale);
    }
    if (saleKey.startsWith(monthKey)) {
      monthSales.push(sale);
    }
    if (saleKey.startsWith(yearKey)) {
      yearSales.push(sale);
    }
    if (Number(sale.balanceDue || 0) > 0) {
      unpaidSales.push(sale);
    }
  }

  return {
    timezone,
    todayDateKey,
    weekStartDateKey,
    monthKey,
    yearKey,
    todaySalesTotal: safeRoundCurrency(safeSumMoney(todaySales, (s) => Math.max(0, Number(s.totalAmount) || 0))),
    todayTransactionsCount: todaySales.length,
    weekSalesTotal: safeRoundCurrency(safeSumMoney(weekSales, (s) => Math.max(0, Number(s.totalAmount) || 0))),
    weekTransactionsCount: weekSales.length,
    monthSalesTotal: safeRoundCurrency(safeSumMoney(monthSales, (s) => Math.max(0, Number(s.totalAmount) || 0))),
    monthTransactionsCount: monthSales.length,
    yearSalesTotal: safeRoundCurrency(safeSumMoney(yearSales, (s) => Math.max(0, Number(s.totalAmount) || 0))),
    yearTransactionsCount: yearSales.length,
    allTimeSalesTotal: safeRoundCurrency(safeSumMoney(scopedSales, (s) => Math.max(0, Number(s.totalAmount) || 0))),
    totalTransactionsCount: scopedSales.length,
    totalAmountCollected: safeRoundCurrency(safeSumMoney(scopedSales, (s) => Math.max(0, Number(s.amountPaid) || 0))),
    totalOutstandingPayments: safeRoundCurrency(
      safeSumMoney(unpaidSales, (s) => Math.max(0, Number(s.balanceDue) || 0)),
    ),
    unpaidTransactionsCount: unpaidSales.length,
  };
}
