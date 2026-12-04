import type {
  DebtDashboardMetrics,
  DebtRecord,
  DebtPaymentRecord,
  DebtReminderItem,
  DebtReminderUrgency,
  DebtStatus,
  SupportedCurrency,
  SupportedLanguage,
} from '../src/types/domain';
import {
  safeAddMoney,
  safeRoundCurrency,
  safeSubtractMoney,
  toMinorUnits,
} from './inventoryHelpers';
import { formatDebtPushMessage } from './pushNotificationEngine';

export const LINKED_SALE_DEBT_PREFIX = 'debt_sale_';

export function getLinkedSaleDebtId(saleId: string): string {
  return `${LINKED_SALE_DEBT_PREFIX}${saleId}`;
}

export function isValidIsoDateYmd(dateStr: string | undefined | null): dateStr is string {
  if (typeof dateStr !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) return false;
  const parsed = new Date(`${dateStr.trim()}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === dateStr.trim();
}

export function diffDaysBetweenYmd(fromYmd: string, toYmd: string): number {
  const fromMs = Date.parse(`${fromYmd}T00:00:00Z`);
  const toMs = Date.parse(`${toYmd}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.round((toMs - fromMs) / 86_400_000);
}

export function formatDebtCurrency(amount: number, currency: SupportedCurrency = 'TZS'): string {
  const zeroDecimal = currency === 'TZS' || currency === 'UGX' || currency === 'KES' || currency === 'JPY';
  const rounded = safeRoundCurrency(amount);
  const formattedNumber = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: zeroDecimal && Math.abs(rounded - Math.round(rounded)) < 0.005 ? 0 : 2,
    maximumFractionDigits: zeroDecimal && Math.abs(rounded - Math.round(rounded)) < 0.005 ? 0 : 2,
  }).format(rounded);
  return `${currency} ${formattedNumber}`;
}

export function getTodayIsoInTimezone(timezone?: string, referenceDate: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'Africa/Dar_es_Salaam',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(referenceDate);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback to UTC ISO date
  }
  return referenceDate.toISOString().slice(0, 10);
}

/**
 * Classifies a debt into one of the 6 canonical statuses:
 * - paid (Limelipwa Kikamilifu / LIMELIPWA)
 * - overdue (Limechelewa)
 * - due_soon (Linakaribia Kulipwa — within 0..7 days inclusive)
 * - partial (Limelipwa Sehemu — partial payment made, >7 days remaining)
 * - new (Deni Jipya — registered today with 0 payments & >7 days remaining)
 * - pending (Linasubiri Malipo)
 */
export function classifyDebtStatus(params: {
  originalAmount: number;
  amountPaid: number;
  remainingBalance?: number;
  debtDate: string;
  dueDate: string;
  todayIso: string;
}): DebtStatus {
  const origMinor = BigInt(Math.max(0, toMinorUnits(params.originalAmount)));
  const paidMinor = BigInt(Math.max(0, toMinorUnits(params.amountPaid)));
  const remMinor =
    params.remainingBalance !== undefined
      ? BigInt(Math.max(0, toMinorUnits(params.remainingBalance)))
      : origMinor > paidMinor
        ? origMinor - paidMinor
        : 0n;

  if (remMinor <= 0n || origMinor <= 0n) {
    return 'paid';
  }

  if (isValidIsoDateYmd(params.dueDate) && isValidIsoDateYmd(params.todayIso)) {
    const daysRemaining = diffDaysBetweenYmd(params.todayIso, params.dueDate);
    if (daysRemaining < 0) return 'overdue';
    if (daysRemaining <= 7) return 'due_soon';
  }

  if (paidMinor > 0n) {
    return 'partial';
  }

  if (params.debtDate === params.todayIso) {
    return 'new';
  }

  return 'pending';
}

export interface AppliedDebtPaymentMath {
  valid: boolean;
  reason?: string;
  previousPaid: number;
  nextAmountPaid: number;
  previousBalance: number;
  nextRemainingBalance: number;
  isFullyPaid: boolean;
}

export function applyDebtPaymentMath(
  originalAmount: number,
  currentAmountPaid: number,
  paymentAmount: number,
): AppliedDebtPaymentMath {
  const safeOriginal = Math.max(0, safeRoundCurrency(originalAmount));
  const safeCurrentPaid = Math.max(0, Math.min(safeOriginal, safeRoundCurrency(currentAmountPaid)));
  const currentRemaining = Math.max(0, safeSubtractMoney(safeOriginal, safeCurrentPaid));
  const safePayment = safeRoundCurrency(paymentAmount);

  if (!Number.isFinite(safePayment) || toMinorUnits(safePayment) <= 0) {
    return {
      valid: false,
      reason: 'Payment amount must be greater than zero.',
      previousPaid: safeCurrentPaid,
      nextAmountPaid: safeCurrentPaid,
      previousBalance: currentRemaining,
      nextRemainingBalance: currentRemaining,
      isFullyPaid: currentRemaining === 0,
    };
  }

  if (toMinorUnits(safePayment) > toMinorUnits(currentRemaining)) {
    return {
      valid: false,
      reason: 'Payment exceeds remaining debt balance.',
      previousPaid: safeCurrentPaid,
      nextAmountPaid: safeCurrentPaid,
      previousBalance: currentRemaining,
      nextRemainingBalance: currentRemaining,
      isFullyPaid: false,
    };
  }

  const nextPaid = Math.min(safeOriginal, safeAddMoney(safeCurrentPaid, safePayment));
  const nextRemaining = Math.max(0, safeSubtractMoney(safeOriginal, nextPaid));
  const isFullyPaid = toMinorUnits(nextRemaining) <= 0;

  return {
    valid: true,
    previousPaid: safeCurrentPaid,
    nextAmountPaid: isFullyPaid ? safeOriginal : nextPaid,
    previousBalance: currentRemaining,
    nextRemainingBalance: isFullyPaid ? 0 : nextRemaining,
    isFullyPaid,
  };
}

/**
 * Generates proactive AI debt reminders for unpaid debts (`remainingBalance > 0`)
 * that are overdue, due today, due tomorrow (1 day), due within 3 days, or due within 7 days.
 * Settled debts (`remainingBalance <= 0`) immediately emit zero reminders.
 */
export function generateDebtReminders(
  debts: readonly DebtRecord[],
  opts: {
    todayIso: string;
    currency?: SupportedCurrency;
    language?: SupportedLanguage;
    businessId?: string;
  },
): DebtReminderItem[] {
  const lang = opts.language || 'sw';
  const defaultCurrency = opts.currency || 'TZS';
  const reminders: DebtReminderItem[] = [];

  for (const debt of debts) {
    if (opts.businessId && debt.businessId !== opts.businessId) continue;

    const remaining = Math.max(
      0,
      safeSubtractMoney(debt.originalAmount, debt.amountPaid),
    );
    if (toMinorUnits(remaining) <= 0 || debt.status === 'paid') continue;
    if (!isValidIsoDateYmd(debt.dueDate)) continue;

    const daysRemaining = diffDaysBetweenYmd(opts.todayIso, debt.dueDate);
    if (daysRemaining > 7) continue;

    const cur = debt.currency || defaultCurrency;
    const formattedAmt = formatDebtCurrency(remaining, cur);
    const counterparty = debt.counterpartyName.trim();
    const isCustomer = debt.debtType === 'customer';

    let urgency: DebtReminderUrgency;
    let severity: DebtReminderItem['severity'];
    let title: string;
    let message: string;
    let detailText: string;

    if (daysRemaining < 0) {
      const overdueDays = Math.abs(daysRemaining);
      urgency = 'overdue';
      severity = 'critical';
      title =
        lang === 'sw'
          ? isCustomer
            ? `Deni la Mteja Limechelewa · ${counterparty}`
            : `Deni la Biashara Limechelewa · ${counterparty}`
          : lang === 'fr'
            ? isCustomer
              ? `Dette client en retard · ${counterparty}`
              : `Dette entreprise en retard · ${counterparty}`
            : isCustomer
              ? `Overdue Customer Debt · ${counterparty}`
              : `Overdue Business Debt · ${counterparty}`;
      message =
        lang === 'sw'
          ? `DENI LIMECHELEWA: Malipo ya ${counterparty} hayajakamilika.`
          : lang === 'fr'
            ? `DETTE EN RETARD : Le paiement de ${counterparty} (${formattedAmt}) a ${overdueDays} jour(s) de retard.`
            : `OVERDUE DEBT: Payment for ${counterparty} (${formattedAmt}) is ${overdueDays} day(s) overdue.`;
      detailText =
        lang === 'sw'
          ? `Salio la ${formattedAmt} lilichelewa siku ${overdueDays} zilizopita (Mwisho: ${debt.dueDate}).`
          : lang === 'fr'
            ? `Solde restant de ${formattedAmt} en retard de ${overdueDays} jour(s) (${debt.dueDate}).`
            : `Remaining balance of ${formattedAmt} is ${overdueDays} day(s) past due (${debt.dueDate}).`;
    } else if (daysRemaining === 0) {
      urgency = 'due_today';
      severity = 'critical';
      title =
        lang === 'sw'
          ? `Leo ni Siku ya Malipo · ${counterparty}`
          : lang === 'fr'
            ? `Échéance aujourd'hui · ${counterparty}`
            : `Due Today · ${counterparty}`;
      message =
        lang === 'sw'
          ? `LEO NI SIKU YA MALIPO: Deni la ${counterparty} la ${formattedAmt} linatakiwa kulipwa leo.`
          : lang === 'fr'
            ? `ÉCHÉANCE AUJOURD'HUI : La dette de ${counterparty} (${formattedAmt}) doit être réglée aujourd'hui.`
            : `PAYMENT DUE TODAY: Debt for ${counterparty} of ${formattedAmt} is due today.`;
      detailText =
        lang === 'sw'
          ? isCustomer
            ? `Mfuate ${counterparty} kukamilisha malipo leo (${debt.dueDate}).`
            : `Kamilisha malipo kwa ${counterparty} leo (${debt.dueDate}).`
          : lang === 'fr'
            ? `Effectuez le suivi pour régler ${formattedAmt} aujourd'hui (${debt.dueDate}).`
            : `Follow up to settle ${formattedAmt} today (${debt.dueDate}).`;
    } else if (daysRemaining === 1) {
      urgency = 'due_1_day';
      severity = 'warning';
      title =
        lang === 'sw'
          ? `Kesho ni Mwisho wa Malipo · ${counterparty}`
          : lang === 'fr'
            ? `Échéance demain · ${counterparty}`
            : `Due Tomorrow · ${counterparty}`;
      message =
        lang === 'sw'
          ? `Tahadhari: Kesho ni siku ya mwisho ya kulipa deni la ${counterparty} (${formattedAmt}).`
          : lang === 'fr'
            ? `Alerte : Demain est le dernier jour pour payer la dette de ${counterparty} (${formattedAmt}).`
            : `Warning: Tomorrow is the final day to pay ${counterparty} (${formattedAmt}).`;
      detailText =
        lang === 'sw'
          ? `${counterparty} · Mwisho wa kulipa: ${debt.dueDate}.`
          : lang === 'fr'
            ? `${counterparty} · Date d'échéance : ${debt.dueDate}.`
            : `${counterparty} · Due date: ${debt.dueDate}.`;
    } else if (daysRemaining <= 3) {
      urgency = 'due_3_days';
      severity = 'warning';
      title =
        lang === 'sw'
          ? `Malipo Yanakaribia · ${counterparty}`
          : lang === 'fr'
            ? `Paiement imminent · ${counterparty}`
            : `Payment Approaching · ${counterparty}`;
      message =
        lang === 'sw'
          ? `Tahadhari: Malipo ya ${formattedAmt} yanakaribia. Siku ${daysRemaining} zimebaki.`
          : lang === 'fr'
            ? `Alerte : Le paiement de ${formattedAmt} pour ${counterparty} approche. ${daysRemaining} jour(s) restant(s).`
            : `Warning: Payment of ${formattedAmt} for ${counterparty} is approaching. ${daysRemaining} day(s) left.`;
      detailText =
        lang === 'sw'
          ? `${counterparty} · Mwisho wa kulipa: ${debt.dueDate}.`
          : lang === 'fr'
            ? `${counterparty} · Date d'échéance : ${debt.dueDate}.`
            : `${counterparty} · Due date: ${debt.dueDate}.`;
    } else {
      urgency = 'due_7_days';
      severity = 'upcoming';
      title =
        lang === 'sw'
          ? `Ukumbusho wa Deni · ${counterparty}`
          : lang === 'fr'
            ? `Rappel de dette · ${counterparty}`
            : `Debt Reminder · ${counterparty}`;
      message =
        lang === 'sw'
          ? `Ukumbusho: Deni la ${formattedAmt} linatakiwa kulipwa ndani ya siku ${daysRemaining}.`
          : lang === 'fr'
            ? `Rappel : La dette de ${formattedAmt} pour ${counterparty} arrive à échéance dans ${daysRemaining} jour(s).`
            : `Reminder: Debt of ${formattedAmt} for ${counterparty} is due within ${daysRemaining} day(s).`;
      detailText =
        lang === 'sw'
          ? `${counterparty} · Mwisho wa kulipa: ${debt.dueDate}.`
          : lang === 'fr'
            ? `${counterparty} · Date d'échéance : ${debt.dueDate}.`
            : `${counterparty} · Due date: ${debt.dueDate}.`;
    }

    const pushFormatted = formatDebtPushMessage({
      urgency,
      remainingBalance: remaining,
      currency: cur,
      counterpartyName: counterparty,
      dueDate: debt.dueDate,
      debtType: debt.debtType,
      language: lang,
    });

    reminders.push({
      id: `debt_rem_${debt.id}_${urgency}`,
      debtId: debt.id,
      businessId: debt.businessId,
      debtType: debt.debtType,
      counterpartyName: counterparty,
      ...(debt.phone ? { phone: debt.phone } : {}),
      remainingBalance: remaining,
      currency: cur,
      dueDate: debt.dueDate,
      daysRemaining,
      urgency,
      severity,
      title,
      message,
      pushBody: pushFormatted.body,
      detailText,
      route: `/debts?highlight=${encodeURIComponent(debt.id)}&businessId=${encodeURIComponent(debt.businessId)}`,
    });
  }

  const urgencyWeight: Record<DebtReminderUrgency, number> = {
    overdue: 0,
    due_today: 1,
    due_1_day: 2,
    due_3_days: 3,
    due_7_days: 4,
  };

  return reminders.sort((a, b) => {
    const wDiff = urgencyWeight[a.urgency] - urgencyWeight[b.urgency];
    if (wDiff !== 0) return wDiff;
    if (a.daysRemaining !== b.daysRemaining) return a.daysRemaining - b.daysRemaining;
    return b.remainingBalance - a.remainingBalance;
  });
}

export function computeDebtDashboardMetrics(
  debts: readonly DebtRecord[],
  payments: readonly DebtPaymentRecord[],
  opts: {
    todayIso: string;
    businessId?: string;
  },
): DebtDashboardMetrics {
  let totalCustomerDebts = 0;
  let openCustomerDebtsCount = 0;
  let totalBusinessDebts = 0;
  let openBusinessDebtsCount = 0;
  let overdueCount = 0;
  let overdueAmount = 0;
  let dueSoonCount = 0;
  let dueSoonAmount = 0;
  let paidCount = 0;
  let paidAmount = 0;
  let paymentsReceivedTodayAmount = 0;
  let paymentsReceivedTodayCount = 0;

  for (const debt of debts) {
    if (opts.businessId && debt.businessId !== opts.businessId) continue;

    const remaining = Math.max(0, safeSubtractMoney(debt.originalAmount, debt.amountPaid));
    const status = classifyDebtStatus({
      originalAmount: debt.originalAmount,
      amountPaid: debt.amountPaid,
      remainingBalance: remaining,
      debtDate: debt.debtDate,
      dueDate: debt.dueDate,
      todayIso: opts.todayIso,
    });

    if (status === 'paid' || toMinorUnits(remaining) <= 0) {
      paidCount += 1;
      paidAmount = safeAddMoney(paidAmount, debt.originalAmount);
      continue;
    }

    if (debt.debtType === 'customer') {
      totalCustomerDebts = safeAddMoney(totalCustomerDebts, remaining);
      openCustomerDebtsCount += 1;
    } else {
      totalBusinessDebts = safeAddMoney(totalBusinessDebts, remaining);
      openBusinessDebtsCount += 1;
    }

    if (status === 'overdue') {
      overdueCount += 1;
      overdueAmount = safeAddMoney(overdueAmount, remaining);
    } else if (status === 'due_soon') {
      dueSoonCount += 1;
      dueSoonAmount = safeAddMoney(dueSoonAmount, remaining);
    }
  }

  for (const pay of payments) {
    if (opts.businessId && pay.businessId !== opts.businessId) continue;
    if (pay.paymentDate === opts.todayIso && pay.amountPaid > 0) {
      paymentsReceivedTodayAmount = safeAddMoney(paymentsReceivedTodayAmount, pay.amountPaid);
      paymentsReceivedTodayCount += 1;
    }
  }

  return {
    totalCustomerDebts,
    openCustomerDebtsCount,
    totalBusinessDebts,
    openBusinessDebtsCount,
    overdueCount,
    overdueAmount,
    dueSoonCount,
    dueSoonAmount,
    paidCount,
    paidAmount,
    paymentsReceivedTodayAmount,
    paymentsReceivedTodayCount,
  };
}
