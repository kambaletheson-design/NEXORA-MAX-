import type { BusinessNotification } from '../src/types/domain.js';

export interface NotificationDateGroup {
  dateKey: string; // YYYY-MM-DD in local time (or 'unknown')
  label: string;
  items: BusinessNotification[];
}

function toValidDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'object' && value !== null) {
    const rec = value as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof rec.toDate === 'function') {
      try {
        const d = rec.toDate();
        return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
      } catch {
        return null;
      }
    }
    const secs = typeof rec.seconds === 'number' ? rec.seconds : rec._seconds;
    if (typeof secs === 'number' && Number.isFinite(secs)) {
      const d = new Date(secs * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const [y, m, day] = trimmed.split('-').map(Number);
      const d = new Date(y, m - 1, day, 12, 0, 0);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function formatLocalYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function resolveNotificationDateKey(notif: Pick<BusinessNotification, 'updatedAt' | 'createdAt' | 'reportDate'>): {
  dateKey: string;
  sortMs: number;
} {
  const primary = toValidDate(notif.updatedAt) || toValidDate(notif.createdAt);
  if (primary) {
    return { dateKey: formatLocalYmd(primary), sortMs: primary.getTime() };
  }
  const fallback = toValidDate(notif.reportDate);
  if (fallback) {
    return { dateKey: formatLocalYmd(fallback), sortMs: fallback.getTime() };
  }
  return { dateKey: 'unknown', sortMs: 0 };
}

export function formatNotificationDateGroupLabel(
  dateKey: string,
  options: {
    todayLabel: string;
    yesterdayLabel: string;
    unknownLabel?: string;
    locale?: string;
    now?: Date;
  },
): string {
  if (!dateKey || dateKey === 'unknown' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return options.unknownLabel || options.todayLabel;
  }
  const now = options.now || new Date();
  const todayKey = formatLocalYmd(now);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayKey = formatLocalYmd(yesterday);

  if (dateKey === todayKey) return options.todayLabel;
  if (dateKey === yesterdayKey) return options.yesterdayLabel;

  const [y, m, d] = dateKey.split('-').map(Number);
  const target = new Date(y, m - 1, d, 12, 0, 0);
  try {
    return new Intl.DateTimeFormat(options.locale || 'en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: y !== now.getFullYear() ? 'numeric' : undefined,
    }).format(target);
  } catch {
    return dateKey;
  }
}

export function groupNotificationsByDate(
  items: BusinessNotification[],
  options: {
    todayLabel: string;
    yesterdayLabel: string;
    unknownLabel?: string;
    locale?: string;
    now?: Date;
  },
): NotificationDateGroup[] {
  const bucketMap = new Map<string, Array<{ notif: BusinessNotification; sortMs: number }>>();

  for (const notif of items) {
    const { dateKey, sortMs } = resolveNotificationDateKey(notif);
    const list = bucketMap.get(dateKey);
    if (list) {
      list.push({ notif, sortMs });
    } else {
      bucketMap.set(dateKey, [{ notif, sortMs }]);
    }
  }

  const keys = Array.from(bucketMap.keys()).sort((a, b) => {
    if (a === 'unknown' && b === 'unknown') return 0;
    if (a === 'unknown') return 1;
    if (b === 'unknown') return -1;
    return b.localeCompare(a);
  });

  return keys.map((dateKey) => {
    const entries = bucketMap.get(dateKey) || [];
    entries.sort((a, b) => b.sortMs - a.sortMs);
    return {
      dateKey,
      label: formatNotificationDateGroupLabel(dateKey, options),
      items: entries.map((e) => e.notif),
    };
  });
}
