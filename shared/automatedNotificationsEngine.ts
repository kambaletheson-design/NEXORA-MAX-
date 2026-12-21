/**
 * Shared pure engine for NEXORA MAX Automated Daily Briefings (Morning 07:00 / Evening 19:00),
 * Quiet Hours evaluation, timezone-aware idempotent scheduling, and Instant Event Notifications.
 *
 * ZERO hardcoded or mock financial figures: every figure comes strictly from authentic
 * Firestore records passed by the caller, formatted in the business's own currency.
 */

export const DEFAULT_MORNING_TIME = '07:00';
export const DEFAULT_EVENING_TIME = '19:00';
export const DEFAULT_QUIET_START = '22:00';
export const DEFAULT_QUIET_END = '06:00';
export const DEFAULT_NOTIFICATION_TIMEZONE = 'Africa/Dar_es_Salaam';

export type BriefingSlot = 'morning' | 'evening';

export type InstantEventType =
  | 'debt_payment_received'
  | 'low_stock_reached'
  | 'new_order_received'
  | 'shipment_status_changed'
  | 'debt_deadline_approaching'
  | 'important_business_activity';

export const ALL_INSTANT_EVENT_TYPES: InstantEventType[] = [
  'debt_payment_received',
  'low_stock_reached',
  'new_order_received',
  'shipment_status_changed',
  'debt_deadline_approaching',
  'important_business_activity',
];

export interface QuietHoursConfig {
  enabled: boolean;
  start: string; // HH:MM 24h local
  end: string; // HH:MM 24h local
}

export type InstantEventsConfig = Partial<Record<InstantEventType, boolean>>;

export const DEFAULT_INSTANT_EVENTS_CONFIG: Record<InstantEventType, boolean> = {
  debt_payment_received: true,
  low_stock_reached: true,
  new_order_received: true,
  shipment_status_changed: true,
  debt_deadline_approaching: true,
  important_business_activity: true,
};

export interface LocalClockParts {
  dateKey: string; // YYYY-MM-DD
  hour: number; // 0-23
  minute: number; // 0-59
  minutesOfDay: number; // 0-1439
  timezone: string;
}

export function normalizeLang(lang?: unknown): 'sw' | 'en' | 'fr' {
  const base = String(lang || '').trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'en' || base === 'fr' || base === 'sw') return base;
  return 'sw';
}

export function isValidHHMM(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

export function normalizeHHMM(value: unknown, fallback: string): string {
  if (isValidHHMM(value)) return value.trim();
  return isValidHHMM(fallback) ? fallback : '07:00';
}

export function hhmmToMinutes(hhmm: string): number {
  const clean = normalizeHHMM(hhmm, '00:00');
  const [h, m] = clean.split(':').map(Number);
  return h * 60 + m;
}

export function resolveSafeTimezone(tz?: unknown): string {
  const candidate = typeof tz === 'string' ? tz.trim() : '';
  if (!candidate) return DEFAULT_NOTIFICATION_TIMEZONE;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_NOTIFICATION_TIMEZONE;
  }
}

export function getLocalClockParts(now: Date, timezone?: string): LocalClockParts {
  const safeTz = resolveSafeTimezone(timezone);
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hourRaw = Number(map.hour ?? '0');
  const hour = hourRaw === 24 ? 0 : Math.max(0, Math.min(23, hourRaw));
  const minute = Math.max(0, Math.min(59, Number(map.minute ?? '0')));
  const year = map.year || '1970';
  const month = map.month || '01';
  const day = map.day || '01';
  return {
    dateKey: `${year}-${month}-${day}`,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
    timezone: safeTz,
  };
}

export function shiftIsoDate(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const utc = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  utc.setUTCDate(utc.getUTCDate() + deltaDays);
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function isQuietHoursActive(
  now: Date,
  timezone: string,
  quietHours?: QuietHoursConfig | null,
): boolean {
  if (!quietHours || !quietHours.enabled) return false;
  const startMin = hhmmToMinutes(normalizeHHMM(quietHours.start, DEFAULT_QUIET_START));
  const endMin = hhmmToMinutes(normalizeHHMM(quietHours.end, DEFAULT_QUIET_END));
  if (startMin === endMin) return false;

  const { minutesOfDay } = getLocalClockParts(now, timezone);
  if (startMin < endMin) {
    // Same-day window (e.g., 13:00 -> 15:00)
    return minutesOfDay >= startMin && minutesOfDay < endMin;
  }
  // Overnight window (e.g., 22:00 -> 06:00)
  return minutesOfDay >= startMin || minutesOfDay < endMin;
}

export function isDailySlotDue(params: {
  enabled?: boolean;
  targetTime?: string;
  defaultTime: string;
  timezone?: string;
  lastSentDate?: string;
  now: Date;
}): { due: boolean; dateKey: string; targetTime: string; minutesOfDay: number } {
  const targetTime = normalizeHHMM(params.targetTime, params.defaultTime);
  const clock = getLocalClockParts(params.now, params.timezone);
  if (params.enabled === false) {
    return { due: false, dateKey: clock.dateKey, targetTime, minutesOfDay: clock.minutesOfDay };
  }
  if (params.lastSentDate === clock.dateKey) {
    return { due: false, dateKey: clock.dateKey, targetTime, minutesOfDay: clock.minutesOfDay };
  }
  const targetMin = hhmmToMinutes(targetTime);
  const due = clock.minutesOfDay >= targetMin;
  return { due, dateKey: clock.dateKey, targetTime, minutesOfDay: clock.minutesOfDay };
}

export function isInstantEventEnabled(
  eventType: InstantEventType,
  config?: InstantEventsConfig | null,
): boolean {
  if (!config) return true;
  return config[eventType] !== false;
}

export function formatMoneyClean(amount: number, currency: string): string {
  const safeCur = (currency || 'TZS').trim().toUpperCase();
  const safeNum = Number.isFinite(amount) ? amount : 0;
  const zeroDec = safeCur === 'TZS' || safeCur === 'UGX' || safeCur === 'KES' || safeCur === 'RWF' || safeCur === 'BIF' || safeCur === 'JPY';
  const isWhole = Math.abs(safeNum - Math.round(safeNum)) < 0.005;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: zeroDec && isWhole ? 0 : 2,
    maximumFractionDigits: zeroDec && isWhole ? 0 : 2,
  }).format(safeNum);
  return `${safeCur} ${formatted}`;
}

export function buildBriefingDocId(businessId: string, slot: BriefingSlot, dateKey: string): string {
  const compact = dateKey.replace(/-/g, '');
  return `notif_${businessId}_${slot}_${compact}`;
}

export interface AutomatedBriefingNotification {
  id: string;
  slot: BriefingSlot;
  reportDate: string;
  title: string;
  message: string;
  pushBody: string;
  category: 'daily_summary';
  severity: 'info' | 'warning' | 'critical';
  priority: 'low' | 'medium' | 'high';
  route: string;
  fingerprint: string;
}

export interface MorningBriefingInput {
  businessId: string;
  businessName: string;
  currency: string;
  language?: string;
  reportDate: string; // local today YYYY-MM-DD
  previousDate: string; // local yesterday YYYY-MM-DD
  /** Null means no sales records exist for the workspace yet; 0 means genuine zero sales on previousDate. */
  previousDaySalesTotal: number | null;
  previousDaySalesCount: number;
  outstandingDebtTotal: number;
  outstandingDebtCount: number;
  approachingDebtsCount: number;
  overdueDebtsCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  pendingOrdersCount: number;
  activeShipmentsCount: number;
  delayedShipmentsCount: number;
}

export function buildMorningBriefing(input: MorningBriefingInput): AutomatedBriefingNotification {
  const lang = normalizeLang(input.language);
  const biz = (input.businessName || 'NEXORA').trim();
  const cur = (input.currency || 'TZS').trim().toUpperCase();
  const prevSalesStr =
    input.previousDaySalesTotal === null
      ? lang === 'sw'
        ? 'hakuna rekodi bado'
        : lang === 'fr'
          ? 'aucune donnée'
          : 'no records yet'
      : `${formatMoneyClean(input.previousDaySalesTotal, cur)} (${input.previousDaySalesCount})`;
  const debtStr = formatMoneyClean(input.outstandingDebtTotal, cur);
  const hasUrgent =
    input.overdueDebtsCount > 0 || input.outOfStockCount > 0 || input.delayedShipmentsCount > 0;
  const hasWarnings =
    hasUrgent ||
    input.approachingDebtsCount > 0 ||
    input.lowStockCount > 0 ||
    input.pendingOrdersCount > 0;

  let title: string;
  let message: string;
  let pushBody: string;

  if (lang === 'sw') {
    title = `Muhtasari wa Asubuhi · ${biz} (${input.reportDate})`;
    const parts: string[] = [
      `Habari za asubuhi! Karibu NEXORAMAX. Huu hapa muhtasari wa biashara yako (${biz}).`,
      `Mauzo ya jana (${input.previousDate}): ${prevSalesStr}.`,
    ];
    if (input.outstandingDebtCount > 0) {
      parts.push(
        `Madeni yanayodaiwa: ${debtStr} (${input.outstandingDebtCount}${input.overdueDebtsCount > 0 ? `, yaliyochelewa: ${input.overdueDebtsCount}` : ''}${input.approachingDebtsCount > 0 ? `, yanakaribia: ${input.approachingDebtsCount}` : ''}).`,
      );
    }
    if (input.lowStockCount > 0 || input.outOfStockCount > 0) {
      parts.push(`Bidhaa chache: ${input.lowStockCount}${input.outOfStockCount > 0 ? `, zilizoisha: ${input.outOfStockCount}` : ''}.`);
    }
    if (input.pendingOrdersCount > 0 || input.activeShipmentsCount > 0) {
      parts.push(`Oda zinazosubiri: ${input.pendingOrdersCount}, Mizigo njiani: ${input.activeShipmentsCount}.`);
    }
    if (parts.length === 2) {
      parts.push('Kila kitu kipo shwari leo. Endelea na kazi njema!');
    }
    message = parts.join(' ');
    pushBody =
      hasWarnings
        ? `Habari za asubuhi! Karibu NEXORAMAX. ${biz}: Mauzo jana ${prevSalesStr}. ${input.outstandingDebtCount > 0 ? `Madeni: ${debtStr}. ` : ''}${input.lowStockCount > 0 ? `Bidhaa chache: ${input.lowStockCount}.` : ''}`.trim()
        : `Habari za asubuhi! Karibu NEXORAMAX. Huu hapa muhtasari wa biashara yako (${biz}).`;
  } else if (lang === 'fr') {
    title = `Briefing du matin · ${biz} (${input.reportDate})`;
    const parts: string[] = [
      `Bonjour ! NEXORA a préparé le briefing de ${biz}.`,
      `Ventes d'hier (${input.previousDate}) : ${prevSalesStr}.`,
    ];
    if (input.outstandingDebtCount > 0) {
      parts.push(
        `Créances en cours : ${debtStr} (${input.outstandingDebtCount}${input.overdueDebtsCount > 0 ? `, en retard : ${input.overdueDebtsCount}` : ''}${input.approachingDebtsCount > 0 ? `, échéance proche : ${input.approachingDebtsCount}` : ''}).`,
      );
    }
    if (input.lowStockCount > 0 || input.outOfStockCount > 0) {
      parts.push(`Stock faible : ${input.lowStockCount}${input.outOfStockCount > 0 ? `, rupture : ${input.outOfStockCount}` : ''}.`);
    }
    if (input.pendingOrdersCount > 0 || input.activeShipmentsCount > 0) {
      parts.push(`Commandes en attente : ${input.pendingOrdersCount}, Expéditions actives : ${input.activeShipmentsCount}.`);
    }
    if (parts.length === 2) {
      parts.push('Aucune alerte urgente ce matin.');
    }
    message = parts.join(' ');
    pushBody =
      hasWarnings
        ? `Bonjour ! ${biz} : ventes d'hier ${prevSalesStr}. ${input.outstandingDebtCount > 0 ? `Créances : ${debtStr}. ` : ''}${input.lowStockCount > 0 ? `Stock faible : ${input.lowStockCount}.` : ''}`.trim()
        : `Bonjour ! Votre briefing ${biz} du ${input.reportDate} est prêt.`;
  } else {
    title = `Morning Briefing · ${biz} (${input.reportDate})`;
    const parts: string[] = [
      `Good morning! Here is your ${biz} briefing for ${input.reportDate}.`,
      `Yesterday's sales (${input.previousDate}): ${prevSalesStr}.`,
    ];
    if (input.outstandingDebtCount > 0) {
      parts.push(
        `Outstanding debts: ${debtStr} (${input.outstandingDebtCount}${input.overdueDebtsCount > 0 ? `, overdue: ${input.overdueDebtsCount}` : ''}${input.approachingDebtsCount > 0 ? `, due soon: ${input.approachingDebtsCount}` : ''}).`,
      );
    }
    if (input.lowStockCount > 0 || input.outOfStockCount > 0) {
      parts.push(`Low-stock items: ${input.lowStockCount}${input.outOfStockCount > 0 ? `, out of stock: ${input.outOfStockCount}` : ''}.`);
    }
    if (input.pendingOrdersCount > 0 || input.activeShipmentsCount > 0) {
      parts.push(`Pending orders: ${input.pendingOrdersCount}, Active shipments: ${input.activeShipmentsCount}.`);
    }
    if (parts.length === 2) {
      parts.push('No urgent alerts this morning. Have a productive day!');
    }
    message = parts.join(' ');
    pushBody =
      hasWarnings
        ? `Good morning! ${biz}: Yesterday ${prevSalesStr}. ${input.outstandingDebtCount > 0 ? `Debts: ${debtStr}. ` : ''}${input.lowStockCount > 0 ? `Low stock: ${input.lowStockCount}.` : ''}`.trim()
        : `Good morning! Your ${biz} briefing for ${input.reportDate} is ready.`;
  }

  return {
    id: buildBriefingDocId(input.businessId, 'morning', input.reportDate),
    slot: 'morning',
    reportDate: input.reportDate,
    title: title.slice(0, 180),
    message: message.slice(0, 600),
    pushBody: pushBody.slice(0, 260),
    category: 'daily_summary',
    severity: hasUrgent ? 'critical' : hasWarnings ? 'warning' : 'info',
    priority: hasUrgent ? 'high' : hasWarnings ? 'medium' : 'low',
    route: `/notifications?slot=morning&date=${encodeURIComponent(input.reportDate)}`,
    fingerprint: `morning:${input.businessId}:${input.reportDate}`,
  };
}

export interface EveningSummaryInput {
  businessId: string;
  businessName: string;
  currency: string;
  language?: string;
  reportDate: string; // local today YYYY-MM-DD
  salesTotal: number | null;
  salesCount: number;
  expensesTotal: number | null;
  expensesCount: number;
  /** Only populated when verified cost data exists for today's sales; null prevents fabricated profit figures. */
  netProfit?: number | null;
  hasReliableCostData?: boolean;
  debtPaymentsReceivedToday: number;
  debtPaymentsCountToday: number;
  outstandingDebtTotal: number;
  lowStockCount: number;
  stockMovementsToday: number;
  ordersTodayCount: number;
  shipmentsUpdatedToday: number;
}

export function buildEveningSummary(input: EveningSummaryInput): AutomatedBriefingNotification {
  const lang = normalizeLang(input.language);
  const biz = (input.businessName || 'NEXORA').trim();
  const cur = (input.currency || 'TZS').trim().toUpperCase();
  const salesStr =
    input.salesTotal === null
      ? lang === 'sw'
        ? 'hakuna rekodi'
        : lang === 'fr'
          ? 'aucune donnée'
          : 'no records'
      : `${formatMoneyClean(input.salesTotal, cur)} (${input.salesCount})`;
  const expStr =
    input.expensesTotal === null
      ? lang === 'sw'
        ? 'hakuna rekodi'
        : lang === 'fr'
          ? 'aucune donnée'
          : 'no records'
      : `${formatMoneyClean(input.expensesTotal, cur)} (${input.expensesCount})`;
  const collectedStr = formatMoneyClean(input.debtPaymentsReceivedToday, cur);
  const outstandingStr = formatMoneyClean(input.outstandingDebtTotal, cur);
  const verifiedProfit =
    input.hasReliableCostData === true &&
    typeof input.netProfit === 'number' &&
    Number.isFinite(input.netProfit)
      ? input.netProfit
      : null;
  const netKnown = verifiedProfit;

  let title: string;
  let message: string;
  let pushBody: string;

  if (lang === 'sw') {
    title = `Muhtasari wa Jioni · ${biz} (${input.reportDate})`;
    const parts = [
      `Habari za jioni! Huu hapa muhtasari wa biashara yako leo (${biz}, ${input.reportDate}).`,
      `Mauzo: ${salesStr}. Matumizi: ${expStr}.`,
    ];
    if (verifiedProfit !== null) {
      parts.push(`Faida halisi: ${formatMoneyClean(verifiedProfit, cur)}.`);
    }
    if (input.debtPaymentsCountToday > 0 || input.outstandingDebtTotal > 0) {
      parts.push(`Madeni yaliyolipwa leo: ${collectedStr} (${input.debtPaymentsCountToday}), Salio linalodaiwa: ${outstandingStr}.`);
    }
    if (input.lowStockCount > 0 || input.stockMovementsToday > 0) {
      parts.push(`Mabadiliko ya stoo: ${input.stockMovementsToday}, Bidhaa chache: ${input.lowStockCount}.`);
    }
    if (input.ordersTodayCount > 0 || input.shipmentsUpdatedToday > 0) {
      parts.push(`Oda leo: ${input.ordersTodayCount}, Masasisho ya mizigo: ${input.shipmentsUpdatedToday}.`);
    }
    message = parts.join(' ');
    pushBody = `Habari za jioni! Huu hapa muhtasari wa biashara yako leo. Mauzo ${salesStr}, Matumizi ${expStr}${verifiedProfit !== null ? `, Faida ${formatMoneyClean(verifiedProfit, cur)}` : ''}${input.debtPaymentsCountToday > 0 ? `, Madeni yaliyolipwa ${collectedStr}` : ''}.`;
  } else if (lang === 'fr') {
    title = `Résumé du soir · ${biz} (${input.reportDate})`;
    const parts = [
      `Bonsoir ! Voici le résumé de ${biz} pour aujourd'hui (${input.reportDate}).`,
      `Ventes : ${salesStr}. Dépenses : ${expStr}.`,
    ];
    if (verifiedProfit !== null) {
      parts.push(`Bénéfice net : ${formatMoneyClean(verifiedProfit, cur)}.`);
    }
    if (input.debtPaymentsCountToday > 0 || input.outstandingDebtTotal > 0) {
      parts.push(`Paiements de dettes reçus : ${collectedStr} (${input.debtPaymentsCountToday}), Solde restant : ${outstandingStr}.`);
    }
    if (input.lowStockCount > 0 || input.stockMovementsToday > 0) {
      parts.push(`Mouvements de stock : ${input.stockMovementsToday}, Stock faible : ${input.lowStockCount}.`);
    }
    if (input.ordersTodayCount > 0 || input.shipmentsUpdatedToday > 0) {
      parts.push(`Commandes : ${input.ordersTodayCount}, Mises à jour d'expéditions : ${input.shipmentsUpdatedToday}.`);
    }
    message = parts.join(' ');
    pushBody = `Bonsoir ! ${biz} : Ventes ${salesStr}, Dépenses ${expStr}${verifiedProfit !== null ? `, Bénéfice ${formatMoneyClean(verifiedProfit, cur)}` : ''}${input.debtPaymentsCountToday > 0 ? `, Recouvrements ${collectedStr}` : ''}.`;
  } else {
    title = `Evening Summary · ${biz} (${input.reportDate})`;
    const parts = [
      `Good evening! Here is your ${biz} summary for ${input.reportDate}.`,
      `Sales: ${salesStr}. Expenses: ${expStr}.`,
    ];
    if (verifiedProfit !== null) {
      parts.push(`Net profit: ${formatMoneyClean(verifiedProfit, cur)}.`);
    }
    if (input.debtPaymentsCountToday > 0 || input.outstandingDebtTotal > 0) {
      parts.push(`Debt payments received: ${collectedStr} (${input.debtPaymentsCountToday}), Outstanding: ${outstandingStr}.`);
    }
    if (input.lowStockCount > 0 || input.stockMovementsToday > 0) {
      parts.push(`Stock changes: ${input.stockMovementsToday}, Low stock: ${input.lowStockCount}.`);
    }
    if (input.ordersTodayCount > 0 || input.shipmentsUpdatedToday > 0) {
      parts.push(`Orders today: ${input.ordersTodayCount}, Shipment updates: ${input.shipmentsUpdatedToday}.`);
    }
    message = parts.join(' ');
    pushBody = `Good evening! ${biz}: Sales ${salesStr}, Expenses ${expStr}${verifiedProfit !== null ? `, Net profit ${formatMoneyClean(verifiedProfit, cur)}` : ''}${input.debtPaymentsCountToday > 0 ? `, Debts paid ${collectedStr}` : ''}.`;
  }

  return {
    id: buildBriefingDocId(input.businessId, 'evening', input.reportDate),
    slot: 'evening',
    reportDate: input.reportDate,
    title: title.slice(0, 180),
    message: message.slice(0, 600),
    pushBody: pushBody.slice(0, 260),
    category: 'daily_summary',
    severity: netKnown !== null && netKnown < 0 ? 'warning' : 'info',
    priority: netKnown !== null && netKnown < 0 ? 'medium' : 'low',
    route: `/reports?date=${encodeURIComponent(input.reportDate)}`,
    fingerprint: `evening:${input.businessId}:${input.reportDate}`,
  };
}

export interface InstantEventPayloadInput {
  businessId: string;
  businessName: string;
  eventType: InstantEventType;
  entityId: string;
  dedupeKey?: string;
  language?: string;
  currency?: string;
  amount?: number;
  customerName?: string;
  productName?: string;
  quantity?: number;
  minStockLevel?: number;
  orderNumber?: string;
  trackingCode?: string;
  statusLabel?: string;
  dueDate?: string;
  detail?: string;
  route?: string;
}

export interface InstantEventNotificationResult {
  id: string;
  title: string;
  message: string;
  category:
    | 'payment_alert'
    | 'low_stock'
    | 'key_activity'
    | 'shipment_update'
    | 'debt_alert';
  severity: 'info' | 'warning' | 'critical';
  priority: 'low' | 'medium' | 'high';
  route: string;
  fingerprint: string;
}

export function buildInstantEventNotification(
  input: InstantEventPayloadInput,
): InstantEventNotificationResult {
  const lang = normalizeLang(input.language);
  const biz = (input.businessName || 'NEXORA').trim();
  const cur = (input.currency || 'TZS').trim().toUpperCase();
  const safeEntity = (input.entityId || 'event').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const safeDedupe = (input.dedupeKey || 'v1').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  const id = `evt_${input.businessId}_${input.eventType}_${safeEntity}_${safeDedupe}`.slice(0, 120);
  const amtStr = typeof input.amount === 'number' && Number.isFinite(input.amount)
    ? formatMoneyClean(input.amount, cur)
    : '';
  const party = (input.customerName || '').trim();
  const prod = (input.productName || '').trim();

  switch (input.eventType) {
    case 'debt_payment_received':
      return {
        id,
        category: 'payment_alert',
        severity: 'info',
        priority: 'medium',
        route: input.route || '/debts',
        fingerprint: id,
        title:
          lang === 'sw'
            ? `Malipo ya Deni Yamepokelewa · ${biz}`
            : lang === 'fr'
              ? `Paiement de dette reçu · ${biz}`
              : `Debt Payment Received · ${biz}`,
        message:
          lang === 'sw'
            ? `${party || 'Mteja'} amelipa deni${amtStr ? ` la ${amtStr}` : ''}.`
            : lang === 'fr'
              ? `${party || 'Un client'} a effectué un paiement${amtStr ? ` de ${amtStr}` : ''}.`
              : `${party || 'A customer'} paid a debt${amtStr ? ` of ${amtStr}` : ''}.`,
      };

    case 'low_stock_reached':
      return {
        id,
        category: 'low_stock',
        severity: (input.quantity ?? 1) <= 0 ? 'critical' : 'warning',
        priority: (input.quantity ?? 1) <= 0 ? 'high' : 'medium',
        route: input.route || '/inventory',
        fingerprint: id,
        title:
          lang === 'sw'
            ? `Tahadhari ya Stoo Ndogo · ${biz}`
            : lang === 'fr'
              ? `Alerte de stock faible · ${biz}`
              : `Low Stock Alert · ${biz}`,
        message:
          lang === 'sw'
            ? `${prod || 'Bidhaa'} imefikia kiasi cha chini (${input.quantity ?? 0}${input.minStockLevel !== undefined ? ` / kiwango ${input.minStockLevel}` : ''}).`
            : lang === 'fr'
              ? `${prod || 'Un produit'} a atteint le seuil bas (${input.quantity ?? 0}${input.minStockLevel !== undefined ? ` / seuil ${input.minStockLevel}` : ''}).`
              : `${prod || 'A product'} reached low stock (${input.quantity ?? 0}${input.minStockLevel !== undefined ? ` / threshold ${input.minStockLevel}` : ''}).`,
      };

    case 'new_order_received':
      return {
        id,
        category: 'key_activity',
        severity: 'info',
        priority: 'high',
        route: input.route || '/marketplace?tab=orders',
        fingerprint: id,
        title:
          lang === 'sw'
            ? `Oda Mpya Imepokelewa · ${biz}`
            : lang === 'fr'
              ? `Nouvelle commande reçue · ${biz}`
              : `New Order Received · ${biz}`,
        message:
          lang === 'sw'
            ? `Oda mpya${input.orderNumber ? ` #${input.orderNumber}` : ''}${party ? ` kutoka kwa ${party}` : ''}${amtStr ? ` (${amtStr})` : ''}.`
            : lang === 'fr'
              ? `Nouvelle commande${input.orderNumber ? ` #${input.orderNumber}` : ''}${party ? ` de ${party}` : ''}${amtStr ? ` (${amtStr})` : ''}.`
              : `New order${input.orderNumber ? ` #${input.orderNumber}` : ''}${party ? ` from ${party}` : ''}${amtStr ? ` (${amtStr})` : ''}.`,
      };

    case 'shipment_status_changed':
      return {
        id,
        category: 'shipment_update',
        severity: input.statusLabel?.toLowerCase().includes('fail') || input.statusLabel?.toLowerCase().includes('delay') ? 'warning' : 'info',
        priority: 'medium',
        route:
          input.route ||
          (input.trackingCode ? `/track/${encodeURIComponent(input.trackingCode)}` : '/logistics'),
        fingerprint: id,
        title:
          lang === 'sw'
            ? `Hali ya Mzigo Imebadilika · ${input.trackingCode || biz}`
            : lang === 'fr'
              ? `Statut d'expédition mis à jour · ${input.trackingCode || biz}`
              : `Shipment Status Updated · ${input.trackingCode || biz}`,
        message:
          lang === 'sw'
            ? `Mzigo ${input.trackingCode || ''} sasa upo: ${input.statusLabel || 'imesasishwa'}.`
            : lang === 'fr'
              ? `Expédition ${input.trackingCode || ''} : ${input.statusLabel || 'mise à jour'}.`
              : `Shipment ${input.trackingCode || ''} is now: ${input.statusLabel || 'updated'}.`,
      };

    case 'debt_deadline_approaching':
      return {
        id,
        category: 'debt_alert',
        severity: 'warning',
        priority: 'high',
        route: input.route || '/debts',
        fingerprint: id,
        title:
          lang === 'sw'
            ? `Tarehe ya Kulipa Deni Inakaribia · ${biz}`
            : lang === 'fr'
              ? `Échéance de dette proche · ${biz}`
              : `Debt Payment Deadline Approaching · ${biz}`,
        message:
          lang === 'sw'
            ? `Deni la ${party || 'mteja'}${amtStr ? ` (${amtStr})` : ''} linakaribia mwisho${input.dueDate ? ` (${input.dueDate})` : ''}.`
            : lang === 'fr'
              ? `La dette de ${party || 'un client'}${amtStr ? ` (${amtStr})` : ''} approche de son échéance${input.dueDate ? ` (${input.dueDate})` : ''}.`
              : `Debt for ${party || 'a customer'}${amtStr ? ` (${amtStr})` : ''} is due soon${input.dueDate ? ` (${input.dueDate})` : ''}.`,
      };

    case 'important_business_activity':
    default:
      return {
        id,
        category: 'key_activity',
        severity: 'info',
        priority: 'medium',
        route: input.route || '/notifications',
        fingerprint: id,
        title:
          lang === 'sw'
            ? `Shughuli Muhimu ya Biashara · ${biz}`
            : lang === 'fr'
              ? `Activité importante · ${biz}`
              : `Important Business Activity · ${biz}`,
        message:
          (input.detail || '').trim() ||
          (lang === 'sw'
            ? `Kuna tukio muhimu linalohitaji umakini wako katika ${biz}.`
            : lang === 'fr'
              ? `Un événement important requiert votre attention dans ${biz}.`
              : `An important activity requires your attention in ${biz}.`),
      };
  }
}

export interface ExpenseSummaryNotification {
  id: string;
  period: 'daily' | 'monthly';
  reportDate: string; // YYYY-MM-DD for daily, YYYY-MM for monthly
  category: 'expense_alert';
  severity: 'info' | 'warning';
  priority: 'low' | 'medium';
  title: string;
  message: string;
  pushBody: string;
  route: string;
  fingerprint: string;
}

export function isMonthlyExpenseSummaryDue(params: {
  enabled?: boolean;
  timezone?: string;
  lastSentMonth?: string;
  now: Date;
}): { due: boolean; monthKey: string; prevMonthKey: string } {
  const clock = getLocalClockParts(params.now, params.timezone);
  const [yStr, mStr, dStr] = clock.dateKey.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  const prevMonthKey = `${prevY}-${String(prevM).padStart(2, '0')}`;
  const monthKey = `${y}-${String(m).padStart(2, '0')}`;

  if (params.enabled === false) {
    return { due: false, monthKey, prevMonthKey };
  }
  if (d !== 1 || params.lastSentMonth === prevMonthKey) {
    return { due: false, monthKey, prevMonthKey };
  }
  return { due: true, monthKey, prevMonthKey };
}

export function buildDailyExpenseSummary(input: {
  businessId: string;
  businessName: string;
  currency: string;
  language?: string;
  reportDate: string; // YYYY-MM-DD
  operatingExpenses: number;
  inventoryPurchases: number;
  expenseCount: number;
  topCategoryLabel?: string | null;
}): ExpenseSummaryNotification {
  const lang = normalizeLang(input.language);
  const id = `notif_${input.businessId}_daily_exp_${input.reportDate.replace(/-/g, '')}`;
  const opStr = formatMoneyClean(input.operatingExpenses, input.currency);
  const invStr = formatMoneyClean(input.inventoryPurchases, input.currency);
  const biz = input.businessName || 'NEXORA';
  const topCat = input.topCategoryLabel ? input.topCategoryLabel.trim() : '';

  if (lang === 'sw') {
    const body =
      input.expenseCount === 0
        ? `Hakuna matumizi yaliyorekodiwa leo (${input.reportDate}).`
        : `Matumizi ya uendeshaji: ${opStr}${input.inventoryPurchases > 0 ? ` | Mzigo: ${invStr}` : ''} (${input.expenseCount} rekodi)${topCat ? `. Kubwa: ${topCat}.` : '.'}`;
    return {
      id,
      period: 'daily',
      reportDate: input.reportDate,
      category: 'expense_alert',
      severity: 'info',
      priority: 'low',
      title: `Muhtasari wa Matumizi ya Leo · ${biz}`,
      message: body,
      pushBody: body,
      route: '/expenses',
      fingerprint: id,
    };
  }
  if (lang === 'fr') {
    const body =
      input.expenseCount === 0
        ? `Aucune dépense enregistrée aujourd'hui (${input.reportDate}).`
        : `Charges d'exploitation : ${opStr}${input.inventoryPurchases > 0 ? ` | Stock : ${invStr}` : ''} (${input.expenseCount} entrées)${topCat ? `. Majeure : ${topCat}.` : '.'}`;
    return {
      id,
      period: 'daily',
      reportDate: input.reportDate,
      category: 'expense_alert',
      severity: 'info',
      priority: 'low',
      title: `Résumé des dépenses du jour · ${biz}`,
      message: body,
      pushBody: body,
      route: '/expenses',
      fingerprint: id,
    };
  }
  const body =
    input.expenseCount === 0
      ? `No expenses recorded today (${input.reportDate}).`
      : `Operating expenses: ${opStr}${input.inventoryPurchases > 0 ? ` | Inventory purchases: ${invStr}` : ''} (${input.expenseCount} entries)${topCat ? `. Top category: ${topCat}.` : '.'}`;
  return {
    id,
    period: 'daily',
    reportDate: input.reportDate,
    category: 'expense_alert',
    severity: 'info',
    priority: 'low',
    title: `Daily Expense Summary · ${biz}`,
    message: body,
    pushBody: body,
    route: '/expenses',
    fingerprint: id,
  };
}

export function buildMonthlyExpenseSummary(input: {
  businessId: string;
  businessName: string;
  currency: string;
  language?: string;
  monthKey: string; // YYYY-MM
  operatingExpenses: number;
  inventoryPurchases: number;
  expenseCount: number;
  topCategoryLabel?: string | null;
  topCategoryAmount?: number;
}): ExpenseSummaryNotification {
  const lang = normalizeLang(input.language);
  const id = `notif_${input.businessId}_monthly_exp_${input.monthKey.replace(/-/g, '')}`;
  const opStr = formatMoneyClean(input.operatingExpenses, input.currency);
  const invStr = formatMoneyClean(input.inventoryPurchases, input.currency);
  const biz = input.businessName || 'NEXORA';
  const topDetail =
    input.topCategoryLabel && Number(input.topCategoryAmount || 0) > 0
      ? `${input.topCategoryLabel} (${formatMoneyClean(Number(input.topCategoryAmount), input.currency)})`
      : input.topCategoryLabel || '';

  if (lang === 'sw') {
    const body =
      input.expenseCount === 0
        ? `Hakuna matumizi yaliyorekodiwa kwa mwezi ${input.monthKey}.`
        : `Mwezi ${input.monthKey} — Uendeshaji: ${opStr}${input.inventoryPurchases > 0 ? ` | Manunuzi ya mzigo: ${invStr}` : ''} (${input.expenseCount} rekodi)${topDetail ? `. Sehemu kubwa: ${topDetail}.` : '.'}`;
    return {
      id,
      period: 'monthly',
      reportDate: input.monthKey,
      category: 'expense_alert',
      severity: 'info',
      priority: 'medium',
      title: `Muhtasari wa Matumizi ya Mwezi ${input.monthKey} · ${biz}`,
      message: body,
      pushBody: body,
      route: '/expenses',
      fingerprint: id,
    };
  }
  if (lang === 'fr') {
    const body =
      input.expenseCount === 0
        ? `Aucune dépense enregistrée pour ${input.monthKey}.`
        : `${input.monthKey} — Exploitation : ${opStr}${input.inventoryPurchases > 0 ? ` | Achats stock : ${invStr}` : ''} (${input.expenseCount} entrées)${topDetail ? `. Catégorie majeure : ${topDetail}.` : '.'}`;
    return {
      id,
      period: 'monthly',
      reportDate: input.monthKey,
      category: 'expense_alert',
      severity: 'info',
      priority: 'medium',
      title: `Résumé mensuel des dépenses ${input.monthKey} · ${biz}`,
      message: body,
      pushBody: body,
      route: '/expenses',
      fingerprint: id,
    };
  }
  const body =
    input.expenseCount === 0
      ? `No expenses recorded for ${input.monthKey}.`
      : `${input.monthKey} — Operating: ${opStr}${input.inventoryPurchases > 0 ? ` | Inventory purchases: ${invStr}` : ''} (${input.expenseCount} entries)${topDetail ? `. Top category: ${topDetail}.` : '.'}`;
  return {
    id,
    period: 'monthly',
    reportDate: input.monthKey,
    category: 'expense_alert',
    severity: 'info',
    priority: 'medium',
    title: `Monthly Expense Summary ${input.monthKey} · ${biz}`,
    message: body,
    pushBody: body,
    route: '/expenses',
    fingerprint: id,
  };
}

