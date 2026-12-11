import type {
  Business,
  BusinessNotification,
  BusinessNotificationCategory,
  BusinessNotificationSeverity,
  BusinessSmartAlertEvaluation,
  Customer,
  CustomerDebtPortfolio,
  DailyBusinessReport,
  DailyLowStockItem,
  DebtPaymentRecord,
  DebtRecord,
  ExpiringProductItem,
  Expense,
  ExpenseBudgetStatus,
  ExpenseObligationType,
  Income,
  MultiBusinessCurrencyAlertGroup,
  MultiBusinessSmartAlertPortfolio,
  NotificationCategoriesConfig,
  NotificationPreferences,
  ObligationReminderItem,
  Product,
  Purchase,
  Sale,
  Shipment,
  SimpleAlertCategory,
  SmartAlertCategory,
  SmartAlertDebtorRow,
  SupportedCurrency,
  SupportedLanguage,
  WeeklyBusinessReport,
} from '../src/types/domain.js';
import { getBusinessDateAndTime } from './dailyReportCalculator.js';
import {
  computeDebtDashboardMetrics,
  generateDebtReminders,
  getLinkedSaleDebtId,
} from './debtEngine.js';

export const DEFAULT_EXPIRY_ALERT_DAYS = 30;
export const DEFAULT_PAYMENT_REMINDER_DAYS = 7;
export const DEFAULT_SALES_DROP_THRESHOLD_PCT = 25;

const SEVERITY_RANK: Record<BusinessNotificationSeverity, number> = {
  critical: 5,
  warning: 4,
  upcoming: 3,
  info: 2,
  success: 1,
};

/**
 * Maps internal alert severity to the 3 simplified owner-facing categories
 * (Red: attention, Orange: reminder, Blue: update) while keeping positive
 * success notifications strictly separate (Green: success) so successes are
 * never classified as warnings.
 */
export function classifySimpleAlertGroup(
  alert: Pick<BusinessNotification, 'severity'>,
): SimpleAlertCategory {
  switch (alert.severity) {
    case 'critical':
      return 'attention';
    case 'warning':
    case 'upcoming':
      return 'reminder';
    case 'success':
      return 'success';
    case 'info':
    default:
      return 'update';
  }
}

function tr(
  lang: SupportedLanguage,
  text: { sw: string; en: string; fr: string },
): string {
  if (lang === 'sw') return text.sw;
  if (lang === 'fr') return text.fr;
  return text.en;
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const dt = new Date(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate.slice(0, 10);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function diffDaysIso(earlierIso: string, laterIso: string): number {
  const a = new Date(`${earlierIso.slice(0, 10)}T12:00:00Z`).getTime();
  const b = new Date(`${laterIso.slice(0, 10)}T12:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function isIsoDateLike(value?: string | null): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value.trim());
}

function sanitizeEntityKey(raw: string): string {
  const clean = (raw || 'item')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (clean || 'item').slice(0, 64);
}

function formatMoney(amount: number, currency: string): string {
  const zeroDec =
    currency === 'TZS' || currency === 'KES' || currency === 'UGX' || currency === 'JPY';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'TZS',
      minimumFractionDigits: zeroDec ? 0 : 2,
      maximumFractionDigits: zeroDec ? 0 : 2,
    }).format(Number.isFinite(amount) ? amount : 0);
  } catch {
    return `${currency || 'TZS'} ${round2(amount)}`;
  }
}

export function normalizeSmartAlertCategory(
  category: BusinessNotificationCategory,
): SmartAlertCategory {
  switch (category) {
    case 'customer_debt':
    case 'debt_alert':
      return 'customer_debt';
    case 'payable_debt':
      return 'payable_debt';
    case 'low_stock':
    case 'stock_forecast':
      return 'low_stock';
    case 'sales_performance':
    case 'sales_report':
      return 'sales_performance';
    case 'expense_budget':
    case 'expense_alert':
      return 'expense_budget';
    case 'expiring_stock':
      return 'expiring_stock';
    case 'upcoming_payment':
    case 'payment_alert':
      return 'upcoming_payment';
    case 'business_report':
    case 'daily_summary':
      return 'business_report';
    case 'key_activity':
    case 'shipment_update':
    default:
      return 'key_activity';
  }
}

function isCategoryEnabled(
  category: SmartAlertCategory,
  cats?: Partial<NotificationCategoriesConfig> | null,
): boolean {
  if (!cats) return true;
  switch (category) {
    case 'customer_debt':
    case 'payable_debt':
    case 'upcoming_payment':
      return cats.payments !== false;
    case 'low_stock':
      return cats.lowStock !== false;
    case 'expiring_stock':
      return cats.expiringStock !== false && cats.lowStock !== false;
    case 'sales_performance':
      return cats.salesPerformance !== false && cats.salesReports !== false;
    case 'expense_budget':
      return cats.expenseBudget !== false && cats.expenseAlerts !== false;
    case 'business_report':
      return cats.dailySummary !== false;
    case 'key_activity':
      return cats.keyActivities !== false;
    default:
      return true;
  }
}

function inferObligationType(category: string, explicit?: ExpenseObligationType): ExpenseObligationType {
  if (explicit) return explicit;
  if (category === 'rent') return 'rent';
  if (category === 'utilities') return 'utility';
  if (category === 'taxes_fees') return 'tax';
  if (category === 'inventory_purchase') return 'supplier';
  return 'other';
}

export function computeCustomerDebtPortfolio(params: {
  sales: Sale[];
  debts?: DebtRecord[];
  customers?: Customer[];
  reportDate: string;
  paymentReminderDays?: number;
  currency?: SupportedCurrency;
}): CustomerDebtPortfolio {
  const reminderDays = Math.max(1, Math.min(90, Math.round(params.paymentReminderDays || DEFAULT_PAYMENT_REMINDER_DAYS)));
  const targetDate = params.reportDate.slice(0, 10);
  const customerPhoneMap = new Map<string, string>();
  for (const c of params.customers || []) {
    if (c.name && c.phone) {
      customerPhoneMap.set(c.name.trim().toLowerCase(), c.phone.trim());
    }
  }

  let totalCustomerDebts = 0;
  let openDebtsCount = 0;
  let overdueAmount = 0;
  let overdueCount = 0;
  let dueTodayAmount = 0;
  let dueTodayCount = 0;
  let approachingAmount = 0;
  let approachingCount = 0;
  let noDueDateAmount = 0;
  let noDueDateCount = 0;
  let paidDebtsAmount = 0;
  let paidInvoicesCount = 0;

  const debtorBuckets = new Map<
    string,
    {
      customerKey: string;
      customerName: string;
      customerPhone?: string;
      totalBalance: number;
      overdueBalance: number;
      dueSoonBalance: number;
      noDueDateBalance: number;
      invoiceCount: number;
      overdueInvoicesCount: number;
      dueTodayHit: boolean;
      nextDueDate: string | null;
      oldestDueDate: string | null;
      invoiceIds: string[];
      dedicatedDebtId?: string;
    }
  >();

  const linkedSaleIds = new Set<string>();
  const linkedDebtIds = new Set<string>();

  for (const debt of params.debts || []) {
    linkedDebtIds.add(debt.id);
    if (debt.saleId) {
      linkedSaleIds.add(debt.saleId);
    }
    if (debt.debtType !== 'customer') continue;

    const orig = round2(Math.max(0, Number(debt.originalAmount) || 0));
    const paid = round2(Math.max(0, Number(debt.amountPaid) || 0));
    const rem = round2(Math.max(0, orig - paid));

    if (paid > 0) {
      paidDebtsAmount = round2(paidDebtsAmount + paid);
    }
    if (rem <= 0 || debt.status === 'paid') {
      paidInvoicesCount += 1;
      continue;
    }

    openDebtsCount += 1;
    totalCustomerDebts = round2(totalCustomerDebts + rem);

    const customerName = (debt.counterpartyName || 'Customer').trim() || 'Customer';
    const customerKey = customerName.toLowerCase();
    const customerPhone =
      (debt.phone || '').trim() || customerPhoneMap.get(customerKey) || undefined;

    let bucket = debtorBuckets.get(customerKey);
    if (!bucket) {
      bucket = {
        customerKey,
        customerName,
        customerPhone,
        totalBalance: 0,
        overdueBalance: 0,
        dueSoonBalance: 0,
        noDueDateBalance: 0,
        invoiceCount: 0,
        overdueInvoicesCount: 0,
        dueTodayHit: false,
        nextDueDate: null,
        oldestDueDate: null,
        invoiceIds: [],
        dedicatedDebtId: debt.id,
      };
      debtorBuckets.set(customerKey, bucket);
    }

    bucket.totalBalance = round2(bucket.totalBalance + rem);
    bucket.invoiceCount += 1;
    bucket.invoiceIds.push(debt.saleId || debt.id);
    if (!bucket.dedicatedDebtId) bucket.dedicatedDebtId = debt.id;
    if (!bucket.customerPhone && customerPhone) {
      bucket.customerPhone = customerPhone;
    }

    const dueIso = isIsoDateLike(debt.dueDate) ? debt.dueDate.trim().slice(0, 10) : null;
    if (!dueIso) {
      noDueDateCount += 1;
      noDueDateAmount = round2(noDueDateAmount + rem);
      bucket.noDueDateBalance = round2(bucket.noDueDateBalance + rem);
      continue;
    }

    if (!bucket.oldestDueDate || dueIso < bucket.oldestDueDate) {
      bucket.oldestDueDate = dueIso;
    }

    const daysUntil = diffDaysIso(targetDate, dueIso);
    if (daysUntil < 0) {
      overdueCount += 1;
      overdueAmount = round2(overdueAmount + rem);
      bucket.overdueBalance = round2(bucket.overdueBalance + rem);
      bucket.overdueInvoicesCount += 1;
    } else if (daysUntil === 0) {
      dueTodayCount += 1;
      dueTodayAmount = round2(dueTodayAmount + rem);
      bucket.dueSoonBalance = round2(bucket.dueSoonBalance + rem);
      bucket.dueTodayHit = true;
      if (!bucket.nextDueDate || dueIso < bucket.nextDueDate) {
        bucket.nextDueDate = dueIso;
      }
    } else if (daysUntil <= reminderDays) {
      approachingCount += 1;
      approachingAmount = round2(approachingAmount + rem);
      bucket.dueSoonBalance = round2(bucket.dueSoonBalance + rem);
      if (!bucket.nextDueDate || dueIso < bucket.nextDueDate) {
        bucket.nextDueDate = dueIso;
      }
    } else if (!bucket.nextDueDate || dueIso < bucket.nextDueDate) {
      bucket.nextDueDate = dueIso;
    }
  }

  for (const sale of params.sales) {
    if (
      linkedSaleIds.has(sale.id) ||
      linkedDebtIds.has(getLinkedSaleDebtId(sale.id)) ||
      (sale.linkedDebtId && linkedDebtIds.has(sale.linkedDebtId))
    ) {
      continue;
    }

    const balanceDue = round2(Math.max(0, Number(sale.balanceDue) || 0));
    const amountPaid = round2(Math.max(0, Number(sale.amountPaid) || 0));

    // Settled / paid debt invoices (credit sales settled, partial payments already collected, or dated-due invoices settled)
    const isDebtRelatedPaid =
      (sale.paymentStatus === 'paid' &&
        (sale.paymentMethod === 'credit' || isIsoDateLike(sale.dueDate))) ||
      (sale.paymentStatus === 'partial' && amountPaid > 0);
    if (isDebtRelatedPaid && amountPaid > 0) {
      paidDebtsAmount = round2(paidDebtsAmount + amountPaid);
      if (sale.paymentStatus === 'paid') {
        paidInvoicesCount += 1;
      }
    }

    if (balanceDue <= 0) continue;

    openDebtsCount += 1;
    totalCustomerDebts = round2(totalCustomerDebts + balanceDue);

    const customerName = (sale.customerName || 'Walk-in Customer').trim() || 'Walk-in Customer';
    const customerKey = customerName.toLowerCase();
    const customerPhone =
      (sale.customerPhone || '').trim() || customerPhoneMap.get(customerKey) || undefined;

    let bucket = debtorBuckets.get(customerKey);
    if (!bucket) {
      bucket = {
        customerKey,
        customerName,
        customerPhone,
        totalBalance: 0,
        overdueBalance: 0,
        dueSoonBalance: 0,
        noDueDateBalance: 0,
        invoiceCount: 0,
        overdueInvoicesCount: 0,
        dueTodayHit: false,
        nextDueDate: null,
        oldestDueDate: null,
        invoiceIds: [],
      };
      debtorBuckets.set(customerKey, bucket);
    }

    bucket.totalBalance = round2(bucket.totalBalance + balanceDue);
    bucket.invoiceCount += 1;
    bucket.invoiceIds.push(sale.id);
    if (!bucket.customerPhone && customerPhone) {
      bucket.customerPhone = customerPhone;
    }

    const dueIso = isIsoDateLike(sale.dueDate) ? sale.dueDate.trim().slice(0, 10) : null;
    if (!dueIso) {
      noDueDateCount += 1;
      noDueDateAmount = round2(noDueDateAmount + balanceDue);
      bucket.noDueDateBalance = round2(bucket.noDueDateBalance + balanceDue);
      continue;
    }

    if (!bucket.oldestDueDate || dueIso < bucket.oldestDueDate) {
      bucket.oldestDueDate = dueIso;
    }

    const daysUntil = diffDaysIso(targetDate, dueIso);
    if (daysUntil < 0) {
      overdueCount += 1;
      overdueAmount = round2(overdueAmount + balanceDue);
      bucket.overdueBalance = round2(bucket.overdueBalance + balanceDue);
      bucket.overdueInvoicesCount += 1;
    } else if (daysUntil === 0) {
      dueTodayCount += 1;
      dueTodayAmount = round2(dueTodayAmount + balanceDue);
      bucket.dueSoonBalance = round2(bucket.dueSoonBalance + balanceDue);
      bucket.dueTodayHit = true;
      if (!bucket.nextDueDate || dueIso < bucket.nextDueDate) {
        bucket.nextDueDate = dueIso;
      }
    } else if (daysUntil <= reminderDays) {
      approachingCount += 1;
      approachingAmount = round2(approachingAmount + balanceDue);
      bucket.dueSoonBalance = round2(bucket.dueSoonBalance + balanceDue);
      if (!bucket.nextDueDate || dueIso < bucket.nextDueDate) {
        bucket.nextDueDate = dueIso;
      }
    } else {
      if (!bucket.nextDueDate || dueIso < bucket.nextDueDate) {
        bucket.nextDueDate = dueIso;
      }
    }
  }

  const debtors: SmartAlertDebtorRow[] = Array.from(debtorBuckets.values())
    .map((b) => {
      const status: SmartAlertDebtorRow['status'] =
        b.overdueBalance > 0
          ? 'overdue'
          : b.dueTodayHit
            ? 'due_today'
            : b.dueSoonBalance > 0 || b.nextDueDate !== null
              ? 'approaching'
              : 'no_due_date';

      return {
        customerKey: b.customerKey,
        customerName: b.customerName,
        customerPhone: b.customerPhone,
        totalBalance: b.totalBalance,
        overdueBalance: b.overdueBalance,
        dueSoonBalance: b.dueSoonBalance,
        noDueDateBalance: b.noDueDateBalance,
        invoiceCount: b.invoiceCount,
        overdueInvoicesCount: b.overdueInvoicesCount,
        nextDueDate: b.nextDueDate,
        oldestDueDate: b.oldestDueDate,
        invoiceIds: b.invoiceIds,
        status,
        route: b.dedicatedDebtId
          ? `/debts?highlight=${encodeURIComponent(b.dedicatedDebtId)}`
          : `/reports?section=debts&customer=${encodeURIComponent(b.customerName)}`,
      };
    })
    .sort(
      (a, b) =>
        b.overdueBalance - a.overdueBalance ||
        b.dueSoonBalance - a.dueSoonBalance ||
        b.totalBalance - a.totalBalance,
    );

  return {
    totalCustomerDebts,
    openDebtsCount,
    overdueAmount,
    overdueCount,
    dueTodayAmount,
    dueTodayCount,
    approachingAmount,
    approachingCount,
    noDueDateAmount,
    noDueDateCount,
    paidDebtsAmount,
    paidInvoicesCount,
    debtors,
  };
}

export function evaluateSmartBusinessAlerts(input: {
  business: Business;
  ownerId: string;
  products: Product[];
  sales: Sale[];
  purchases: Purchase[];
  expenses: Expense[];
  debts?: DebtRecord[];
  debtPayments?: DebtPaymentRecord[];
  incomes?: Income[];
  shipments?: Shipment[];
  customers?: Customer[];
  latestReport?: DailyBusinessReport | null;
  latestWeeklyReport?: WeeklyBusinessReport | null;
  preferences?: NotificationPreferences | null;
  language?: SupportedLanguage;
  now?: Date;
  respectCategoryPreferences?: boolean;
}): BusinessSmartAlertEvaluation {
  const now = input.now ?? new Date();
  const evaluatedAtIso = now.toISOString();
  const timezone = input.preferences?.timezone || input.business.timezone || 'Africa/Dar_es_Salaam';
  const currency: SupportedCurrency =
    input.business.currency || input.preferences?.currency || 'TZS';
  const lang: SupportedLanguage =
    input.language || input.preferences?.language || input.business.language || 'sw';
  const reportDate = getBusinessDateAndTime(timezone, now).isoDate;
  const businessName = input.business.name;
  const businessId = input.business.id;

  const expiryAlertDays = Math.max(
    1,
    Math.min(365, Math.round(input.preferences?.expiryAlertDays || DEFAULT_EXPIRY_ALERT_DAYS)),
  );
  const paymentReminderDays = Math.max(
    1,
    Math.min(90, Math.round(input.preferences?.paymentReminderDays || DEFAULT_PAYMENT_REMINDER_DAYS)),
  );
  const salesDropThresholdPct = Math.max(
    5,
    Math.min(95, Number(input.preferences?.salesDropThresholdPct || DEFAULT_SALES_DROP_THRESHOLD_PCT)),
  );
  const configuredBudget =
    Number(input.preferences?.monthlyExpenseBudget) > 0
      ? Number(input.preferences?.monthlyExpenseBudget)
      : Number(input.business.monthlyExpenseBudget) > 0
        ? Number(input.business.monthlyExpenseBudget)
        : null;

  const candidateAlerts: BusinessNotification[] = [];
  const catConfig = input.preferences?.categories;
  const respectPrefs = input.respectCategoryPreferences !== false;

  const pushAlert = (alert: Omit<BusinessNotification, 'ownerId' | 'businessId' | 'businessName' | 'currency' | 'reportDate' | 'isRead' | 'pushDelivered' | 'status'>) => {
    const normalized = normalizeSmartAlertCategory(alert.category);
    if (respectPrefs && !isCategoryEnabled(normalized, catConfig)) {
      return;
    }
    candidateAlerts.push({
      ...alert,
      ownerId: input.ownerId,
      businessId,
      businessName,
      currency,
      reportDate,
      status: 'active',
      isRead: false,
      pushDelivered: false,
      createdAt: alert.createdAt ?? evaluatedAtIso,
      updatedAt: alert.updatedAt ?? evaluatedAtIso,
    });
  };

  // -------------------------------------------------------------------------
  // 1. CUSTOMER DEBT MONITORING (Madeni ya Wateja)
  // -------------------------------------------------------------------------
  const debtPortfolio = computeCustomerDebtPortfolio({
    sales: input.sales,
    debts: input.debts,
    customers: input.customers,
    reportDate,
    paymentReminderDays,
    currency,
  });

  const hasCustomerDebtDocs = Boolean(
    input.debts?.some((d) => d.debtType === 'customer' && Number(d.remainingBalance) > 0),
  );

  if (debtPortfolio.totalCustomerDebts > 0) {
    const overdueTag =
      debtPortfolio.overdueAmount > 0
        ? tr(lang, {
            sw: ` Kati yake ${formatMoney(debtPortfolio.overdueAmount, currency)} (${debtPortfolio.overdueCount}) yamechelewa.`,
            en: ` ${formatMoney(debtPortfolio.overdueAmount, currency)} (${debtPortfolio.overdueCount}) overdue.`,
            fr: ` Dont ${formatMoney(debtPortfolio.overdueAmount, currency)} (${debtPortfolio.overdueCount}) en retard.`,
          })
        : debtPortfolio.dueTodayAmount > 0
          ? tr(lang, {
              sw: ` Kati yake ${formatMoney(debtPortfolio.dueTodayAmount, currency)} yanadaiwa leo.`,
              en: ` ${formatMoney(debtPortfolio.dueTodayAmount, currency)} due today.`,
              fr: ` Dont ${formatMoney(debtPortfolio.dueTodayAmount, currency)} à payer aujourd'hui.`,
            })
          : debtPortfolio.approachingAmount > 0
            ? tr(lang, {
                sw: ` Kati yake ${formatMoney(debtPortfolio.approachingAmount, currency)} yanakaribia kulipwa.`,
                en: ` ${formatMoney(debtPortfolio.approachingAmount, currency)} due soon.`,
                fr: ` Dont ${formatMoney(debtPortfolio.approachingAmount, currency)} à échéance proche.`,
              })
            : '';

    const summarySeverity: BusinessNotificationSeverity =
      debtPortfolio.overdueAmount > 0 || debtPortfolio.dueTodayAmount > 0
        ? 'critical'
        : debtPortfolio.approachingAmount > 0
          ? 'upcoming'
          : 'warning';

    pushAlert({
      id: `smart_${businessId}_customer_debt_summary`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: 'customer_debt',
      severity: summarySeverity,
      priority: summarySeverity === 'critical' ? 'high' : 'medium',
      relatedEntityType: 'business',
      relatedEntityId: businessId,
      metricValue: debtPortfolio.totalCustomerDebts,
      fingerprint: `cust_debt_sum:${debtPortfolio.totalCustomerDebts}:${debtPortfolio.overdueAmount}:${debtPortfolio.openDebtsCount}`,
      title:
        summarySeverity === 'critical'
          ? tr(lang, {
              sw: `Deni la mteja limechelewa (${formatMoney(debtPortfolio.overdueAmount > 0 ? debtPortfolio.overdueAmount : debtPortfolio.dueTodayAmount, currency)})`,
              en: `Overdue customer debts (${formatMoney(debtPortfolio.overdueAmount > 0 ? debtPortfolio.overdueAmount : debtPortfolio.dueTodayAmount, currency)})`,
              fr: `Dettes clients en retard (${formatMoney(debtPortfolio.overdueAmount > 0 ? debtPortfolio.overdueAmount : debtPortfolio.dueTodayAmount, currency)})`,
            })
          : tr(lang, {
              sw: `Madeni ya wateja: ${formatMoney(debtPortfolio.totalCustomerDebts, currency)}`,
              en: `Customer debts: ${formatMoney(debtPortfolio.totalCustomerDebts, currency)}`,
              fr: `Créances clients : ${formatMoney(debtPortfolio.totalCustomerDebts, currency)}`,
            }),
      message: tr(lang, {
        sw: `Una wateja wenye madeni ya jumla ${formatMoney(debtPortfolio.totalCustomerDebts, currency)} (${debtPortfolio.openDebtsCount} ankara).${overdueTag}`,
        en: `You have ${debtPortfolio.openDebtsCount} unpaid customer invoice(s) totaling ${formatMoney(debtPortfolio.totalCustomerDebts, currency)}.${overdueTag}`,
        fr: `Vous avez ${debtPortfolio.openDebtsCount} facture(s) client impayée(s) pour ${formatMoney(debtPortfolio.totalCustomerDebts, currency)}.${overdueTag}`,
      }),
      recommendedAction: tr(lang, {
        sw: 'Fungua orodha ya madeni na fuatilia malipo kwanza.',
        en: 'Open the debt list and follow up on overdue payments first.',
        fr: 'Ouvrez la liste des dettes et relancez les paiements en retard.',
      }),
      route: hasCustomerDebtDocs ? '/debts?type=customer' : '/reports?section=debts',
    });

    // Top urgent individual debtors (up to 4)
    const urgentDebtors = debtPortfolio.debtors
      .filter((d) => d.overdueBalance > 0 || d.dueSoonBalance > 0 || d.status === 'due_today')
      .slice(0, 4);

    for (const debtor of urgentDebtors) {
      const debtorSev: BusinessNotificationSeverity =
        debtor.overdueBalance > 0 || debtor.status === 'due_today' ? 'critical' : 'upcoming';
      const dueStr = debtor.oldestDueDate || debtor.nextDueDate || undefined;
      pushAlert({
        id: `smart_${businessId}_customer_debt_${sanitizeEntityKey(debtor.customerKey)}`,
        reportId: `smart_${businessId}_${reportDate}`,
        category: 'customer_debt',
        severity: debtorSev,
        priority: debtorSev === 'critical' ? 'high' : 'medium',
        relatedEntityType: 'customer',
        relatedEntityId: debtor.invoiceIds[0] || debtor.customerKey,
        metricValue: debtor.totalBalance,
        dueDate: dueStr,
        fingerprint: `debtor:${debtor.customerKey}:${debtor.totalBalance}:${debtor.overdueBalance}:${dueStr || ''}`,
        title:
          debtor.overdueBalance > 0
            ? tr(lang, {
                sw: `Deni la mteja limechelewa · ${debtor.customerName}`,
                en: `Customer debt overdue · ${debtor.customerName}`,
                fr: `Dette client en retard · ${debtor.customerName}`,
              })
            : tr(lang, {
                sw: `Malipo ya deni yanakaribia · ${debtor.customerName}`,
                en: `Debt payment due soon · ${debtor.customerName}`,
                fr: `Paiement de dette proche · ${debtor.customerName}`,
              }),
        message:
          debtor.overdueBalance > 0
            ? tr(lang, {
                sw: `${debtor.customerName} anadaiwa ${formatMoney(debtor.totalBalance, currency)} (${formatMoney(debtor.overdueBalance, currency)} imechelewa${dueStr ? ` tangu ${dueStr}` : ''}).`,
                en: `${debtor.customerName} owes ${formatMoney(debtor.totalBalance, currency)} (${formatMoney(debtor.overdueBalance, currency)} overdue${dueStr ? ` since ${dueStr}` : ''}).`,
                fr: `${debtor.customerName} doit ${formatMoney(debtor.totalBalance, currency)} (${formatMoney(debtor.overdueBalance, currency)} en retard${dueStr ? ` depuis ${dueStr}` : ''}).`,
              })
            : tr(lang, {
                sw: `${debtor.customerName} anadaiwa ${formatMoney(debtor.totalBalance, currency)}${dueStr ? ` (mwisho ${dueStr})` : ''}.`,
                en: `${debtor.customerName} owes ${formatMoney(debtor.totalBalance, currency)}${dueStr ? ` (due ${dueStr})` : ''}.`,
                fr: `${debtor.customerName} doit ${formatMoney(debtor.totalBalance, currency)}${dueStr ? ` (échéance ${dueStr})` : ''}.`,
              }),
        recommendedAction: debtor.customerPhone
          ? tr(lang, {
              sw: `Wasiliana na ${debtor.customerName} (${debtor.customerPhone}) kukusanya malipo.`,
              en: `Contact ${debtor.customerName} (${debtor.customerPhone}) to collect payment.`,
              fr: `Contactez ${debtor.customerName} (${debtor.customerPhone}) pour encaisser.`,
            })
          : tr(lang, {
              sw: `Kagua deni la ${debtor.customerName} kwenye daftari la madeni.`,
              en: `Review ${debtor.customerName}'s invoices in the debt ledger.`,
              fr: `Consultez les factures de ${debtor.customerName} dans les dettes.`,
            }),
        route: debtor.route,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 2 & 7. PAYABLE DEBTS & UPCOMING PAYMENT REMINDERS (Madeni ya Kulipa & Malipo Yanayokaribia)
  // -------------------------------------------------------------------------
  const obligationItems: ObligationReminderItem[] = [];

  for (const p of input.purchases) {
    if (p.paymentStatus !== 'unpaid') continue;
    const dueIso = isIsoDateLike(p.dueDate) ? p.dueDate.slice(0, 10) : null;
    const daysDelta = dueIso ? diffDaysIso(reportDate, dueIso) : null;
    const status: ObligationReminderItem['status'] =
      daysDelta === null
        ? 'unscheduled_unpaid'
        : daysDelta < 0
          ? 'overdue'
          : daysDelta === 0
            ? 'due_today'
            : 'upcoming';

    obligationItems.push({
      id: p.id,
      sourceType: 'purchase',
      obligationType: 'supplier',
      title: `${p.orderNumber} · ${p.productName}`,
      counterparty: p.supplierName,
      amount: round2(Number(p.totalCost) || 0),
      dueDate: dueIso,
      daysDelta,
      status,
      route: `/purchases?highlight=${encodeURIComponent(p.id)}`,
    });
  }

  for (const e of input.expenses) {
    const payStatus = e.paymentStatus || 'paid';
    if (payStatus !== 'unpaid' && payStatus !== 'pending') continue;
    const dueIso = isIsoDateLike(e.dueDate) ? e.dueDate.slice(0, 10) : null;
    const daysDelta = dueIso ? diffDaysIso(reportDate, dueIso) : null;
    const status: ObligationReminderItem['status'] =
      daysDelta === null
        ? 'unscheduled_unpaid'
        : daysDelta < 0
          ? 'overdue'
          : daysDelta === 0
            ? 'due_today'
            : 'upcoming';

    obligationItems.push({
      id: e.id,
      sourceType: 'expense',
      obligationType: inferObligationType(e.category, e.obligationType),
      title: e.title,
      counterparty: e.vendor || e.category,
      amount: round2(Number(e.amount) || 0),
      dueDate: dueIso,
      daysDelta,
      status,
      route: `/expenses?highlight=${encodeURIComponent(e.id)}`,
    });
  }

  for (const d of input.debts || []) {
    if (d.debtType !== 'business') continue;
    const rem = round2(Math.max(0, Number(d.originalAmount) - Number(d.amountPaid)));
    if (rem <= 0 || d.status === 'paid') continue;
    const dueIso = isIsoDateLike(d.dueDate) ? d.dueDate.slice(0, 10) : null;
    const daysDelta = dueIso ? diffDaysIso(reportDate, dueIso) : null;
    const status: ObligationReminderItem['status'] =
      daysDelta === null
        ? 'unscheduled_unpaid'
        : daysDelta < 0
          ? 'overdue'
          : daysDelta === 0
            ? 'due_today'
            : 'upcoming';

    obligationItems.push({
      id: d.id,
      sourceType: 'debt',
      obligationType: 'other',
      title: tr(lang, {
        sw: `Deni la biashara · ${d.counterpartyName}`,
        en: `Business debt · ${d.counterpartyName}`,
        fr: `Dette entreprise · ${d.counterpartyName}`,
      }),
      counterparty: d.counterpartyName,
      amount: rem,
      dueDate: dueIso,
      daysDelta,
      status,
      route: `/debts?highlight=${encodeURIComponent(d.id)}`,
    });
  }

  obligationItems.sort((a, b) => {
    const rank = { overdue: 0, due_today: 1, upcoming: 2, unscheduled_unpaid: 3 };
    return rank[a.status] - rank[b.status] || b.amount - a.amount;
  });

  const overdueObligations = obligationItems.filter((item) => item.status === 'overdue');
  const upcomingObligations = obligationItems.filter(
    (item) =>
      item.status === 'due_today' ||
      (item.status === 'upcoming' &&
        item.daysDelta !== null &&
        item.daysDelta <= paymentReminderDays),
  );
  const totalPayableAmount = round2(
    obligationItems.reduce((sum, item) => sum + item.amount, 0),
  );
  const overduePayableAmount = round2(
    overdueObligations.reduce((sum, item) => sum + item.amount, 0),
  );
  const upcomingPayableAmount = round2(
    upcomingObligations.reduce((sum, item) => sum + item.amount, 0),
  );

  // Payable Debts alert (unpaid supplier orders or overdue obligations)
  if (totalPayableAmount > 0) {
    const hasOverduePayable = overdueObligations.length > 0;
    const topCounterparties = Array.from(
      new Set(obligationItems.slice(0, 3).map((item) => item.counterparty)),
    ).join(', ');
    pushAlert({
      id: `smart_${businessId}_payable_debt_summary`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: 'payable_debt',
      severity: hasOverduePayable ? 'critical' : 'warning',
      priority: hasOverduePayable ? 'high' : 'medium',
      relatedEntityType: obligationItems[0].sourceType,
      relatedEntityId: obligationItems[0].id,
      metricValue: totalPayableAmount,
      dueDate: overdueObligations[0]?.dueDate || undefined,
      fingerprint: `payable:${totalPayableAmount}:${overduePayableAmount}:${obligationItems.length}`,
      title: hasOverduePayable
        ? tr(lang, {
            sw: `Malipo ya biashara yamechelewa (${formatMoney(overduePayableAmount, currency)})`,
            en: `Overdue business payments (${formatMoney(overduePayableAmount, currency)})`,
            fr: `Paiements en retard (${formatMoney(overduePayableAmount, currency)})`,
          })
        : tr(lang, {
            sw: `Malipo yanayosubiriwa: ${formatMoney(totalPayableAmount, currency)}`,
            en: `Pending payments: ${formatMoney(totalPayableAmount, currency)}`,
            fr: `Paiements en attente : ${formatMoney(totalPayableAmount, currency)}`,
          }),
      message: tr(lang, {
        sw: `Biashara ina malipo ${obligationItems.length} ya kulipa (${topCounterparties}) yenye jumla ya ${formatMoney(totalPayableAmount, currency)}.`,
        en: `You have ${obligationItems.length} unpaid bill(s) or supplier balance(s) (${topCounterparties}) totaling ${formatMoney(totalPayableAmount, currency)}.`,
        fr: `Vous avez ${obligationItems.length} facture(s) à régler (${topCounterparties}) pour ${formatMoney(totalPayableAmount, currency)}.`,
      }),
      recommendedAction: tr(lang, {
        sw: 'Fungua rekodi kuangalia ankara ambazo hazijalipwa.',
        en: 'Open records to review unpaid supplier orders and bills.',
        fr: 'Ouvrez les dossiers pour vérifier les factures impayées.',
      }),
      route: obligationItems[0].route,
    });
  }

  // Upcoming Payment Reminders (Malipo Yanayokaribia: rent, loans, suppliers, taxes, utilities)
  for (const item of upcomingObligations.slice(0, 5)) {
    const isDueToday = item.status === 'due_today';
    pushAlert({
      id: `smart_${businessId}_upcoming_payment_${sanitizeEntityKey(item.id)}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: 'upcoming_payment',
      severity: isDueToday ? 'warning' : 'upcoming',
      priority: isDueToday ? 'high' : 'medium',
      relatedEntityType: item.sourceType,
      relatedEntityId: item.id,
      metricValue: item.amount,
      dueDate: item.dueDate || undefined,
      fingerprint: `upcoming:${item.id}:${item.amount}:${item.dueDate || ''}:${item.status}`,
      title: isDueToday
        ? tr(lang, {
            sw: `Malipo yanapaswa kulipwa leo · ${item.title}`,
            en: `Payment due today · ${item.title}`,
            fr: `Paiement dû aujourd'hui · ${item.title}`,
          })
        : tr(lang, {
            sw: `Malipo ya deni yanakaribia · ${item.title}`,
            en: `Upcoming payment · ${item.title}`,
            fr: `Paiement à venir · ${item.title}`,
          }),
      message: isDueToday
        ? tr(lang, {
            sw: `Malipo ya ${item.counterparty} (${formatMoney(item.amount, currency)}) yanatakiwa kulipwa leo (${item.dueDate}).`,
            en: `Payment to ${item.counterparty} (${formatMoney(item.amount, currency)}) is due today (${item.dueDate}).`,
            fr: `Le paiement à ${item.counterparty} (${formatMoney(item.amount, currency)}) est dû aujourd'hui (${item.dueDate}).`,
          })
        : tr(lang, {
            sw: `Malipo ya ${item.counterparty} (${formatMoney(item.amount, currency)}) yanakaribia — siku ${item.daysDelta} zimebaki (${item.dueDate}).`,
            en: `Payment to ${item.counterparty} (${formatMoney(item.amount, currency)}) is due in ${item.daysDelta} day(s) (${item.dueDate}).`,
            fr: `Le paiement à ${item.counterparty} (${formatMoney(item.amount, currency)}) est dû dans ${item.daysDelta} jour(s) (${item.dueDate}).`,
          }),
      recommendedAction: tr(lang, {
        sw: 'Andaa malipo na uweke alama imelipwa ukikamilisha.',
        en: 'Prepare payment and mark it paid once settled.',
        fr: 'Préparez le règlement et marquez-le comme payé une fois effectué.',
      }),
      route: item.route,
    });
  }

  // -------------------------------------------------------------------------
  // 3. INVENTORY LOW STOCK & OUT-OF-STOCK ALERTS (Stoo Ndogo)
  // -------------------------------------------------------------------------
  const activeProducts = input.products.filter((p) => p.status !== 'archived');
  const lowStockProducts: DailyLowStockItem[] = activeProducts
    .filter((p) => Number(p.quantity) <= Number(p.minStockLevel))
    .map((p) => ({
      productId: p.id,
      name: p.name,
      sku: p.sku,
      quantity: round2(Number(p.quantity) || 0),
      minStockLevel: round2(Number(p.minStockLevel) || 0),
      unit: p.unit,
    }))
    .sort((a, b) => a.quantity - b.quantity);

  for (const item of lowStockProducts.slice(0, 6)) {
    const isOut = item.quantity <= 0;
    pushAlert({
      id: `smart_${businessId}_low_stock_${sanitizeEntityKey(item.productId)}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: 'low_stock',
      severity: isOut ? 'critical' : 'warning',
      priority: isOut ? 'high' : 'medium',
      relatedEntityType: 'product',
      relatedEntityId: item.productId,
      metricValue: item.quantity,
      fingerprint: `stock:${item.productId}:${item.quantity}:${item.minStockLevel}`,
      title: isOut
        ? tr(lang, {
            sw: `Bidhaa ya ${item.name} imeisha stoo`,
            en: `${item.name} is out of stock`,
            fr: `${item.name} est en rupture de stock`,
          })
        : tr(lang, {
            sw: `Bidhaa ya ${item.name} imekaribia kuisha`,
            en: `${item.name} is running low`,
            fr: `Stock faible : ${item.name}`,
          }),
      message: isOut
        ? tr(lang, {
            sw: `${item.name} imebaki 0 ${item.unit}. Agiza mzigo mpya mapema ili usikose wateja.`,
            en: `${item.name} has 0 ${item.unit} left. Restock soon to avoid missed sales.`,
            fr: `${item.name} n'a plus de stock (0 ${item.unit}). Réapprovisionnez rapidement.`,
          })
        : tr(lang, {
            sw: `${item.name} imebaki ${item.quantity} ${item.unit} (kiwango cha chini ni ${item.minStockLevel} ${item.unit}).`,
            en: `Only ${item.quantity} ${item.unit} left for ${item.name} (minimum is ${item.minStockLevel} ${item.unit}).`,
            fr: `Il reste ${item.quantity} ${item.unit} de ${item.name} (seuil minimum : ${item.minStockLevel} ${item.unit}).`,
          }),
      recommendedAction: tr(lang, {
        sw: 'Fungua stoo kuongeza mzigo au kuweka oda mpya.',
        en: 'Open inventory to restock this product.',
        fr: 'Ouvrez le stock pour réapprovisionner ce produit.',
      }),
      route: `/inventory?highlight=${encodeURIComponent(item.productId)}`,
    });
  }

  // -------------------------------------------------------------------------
  // 6. PRODUCT EXPIRY ALERTS (Bidhaa Zinazokaribia Kuisha Muda)
  // -------------------------------------------------------------------------
  const expiringProducts: ExpiringProductItem[] = [];
  for (const p of activeProducts) {
    if (Number(p.quantity) <= 0 || !isIsoDateLike(p.expiryDate)) continue;
    const expiryIso = p.expiryDate.slice(0, 10);
    const daysRemaining = diffDaysIso(reportDate, expiryIso);
    if (daysRemaining > expiryAlertDays) continue;

    const status: ExpiringProductItem['status'] =
      daysRemaining <= 0
        ? 'expired'
        : daysRemaining <= 7
          ? 'expiring_critical'
          : 'expiring_soon';

    expiringProducts.push({
      productId: p.id,
      name: p.name,
      sku: p.sku,
      quantity: round2(Number(p.quantity) || 0),
      unit: p.unit,
      expiryDate: expiryIso,
      daysRemaining,
      status,
      route: `/inventory?highlight=${encodeURIComponent(p.id)}`,
    });
  }
  expiringProducts.sort((a, b) => a.daysRemaining - b.daysRemaining);

  for (const exp of expiringProducts.slice(0, 6)) {
    const sev: BusinessNotificationSeverity =
      exp.daysRemaining <= 0
        ? 'critical'
        : exp.daysRemaining <= 7
          ? 'warning'
          : 'upcoming';
    pushAlert({
      id: `smart_${businessId}_expiring_stock_${sanitizeEntityKey(exp.productId)}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: 'expiring_stock',
      severity: sev,
      priority: exp.daysRemaining <= 7 ? 'high' : 'medium',
      relatedEntityType: 'product',
      relatedEntityId: exp.productId,
      metricValue: exp.daysRemaining,
      dueDate: exp.expiryDate,
      fingerprint: `expiry:${exp.productId}:${exp.expiryDate}:${exp.daysRemaining <= 0 ? 'exp' : exp.daysRemaining <= 7 ? 'w' : 'u'}`,
      title:
        exp.daysRemaining <= 0
          ? tr(lang, {
              sw: `Bidhaa ya ${exp.name} muda wake umeisha`,
              en: `Expired product · ${exp.name}`,
              fr: `Produit expiré · ${exp.name}`,
            })
          : tr(lang, {
              sw: `Bidhaa ya ${exp.name} inakaribia kuisha muda`,
              en: `Expiring soon · ${exp.name}`,
              fr: `Expire bientôt · ${exp.name}`,
            }),
      message:
        exp.daysRemaining <= 0
          ? tr(lang, {
              sw: `${exp.name} (${exp.quantity} ${exp.unit}) ilipita muda wake ${exp.expiryDate}. Ondoa kwenye mauzo.`,
              en: `${exp.name} (${exp.quantity} ${exp.unit}) expired on ${exp.expiryDate}. Remove from sale.`,
              fr: `${exp.name} (${exp.quantity} ${exp.unit}) a expiré le ${exp.expiryDate}. Retirez-le de la vente.`,
            })
          : tr(lang, {
              sw: `${exp.name} (${exp.quantity} ${exp.unit}) inaisha muda baada ya siku ${exp.daysRemaining} (${exp.expiryDate}).`,
              en: `${exp.name} (${exp.quantity} ${exp.unit}) expires in ${exp.daysRemaining} day(s) (${exp.expiryDate}).`,
              fr: `${exp.name} (${exp.quantity} ${exp.unit}) expire dans ${exp.daysRemaining} jour(s) (${exp.expiryDate}).`,
            }),
      recommendedAction:
        exp.daysRemaining <= 0
          ? tr(lang, {
              sw: 'Kagua mzigo huu na usiuze bidhaa zilizopitwa na muda.',
              en: 'Inspect this batch and stop selling expired units.',
              fr: 'Vérifiez ce lot et cessez la vente des unités expirées.',
            })
          : tr(lang, {
              sw: 'Uza mzigo huu kwanza au weka ofa kabla ya muda kuisha.',
              en: 'Sell this batch first or offer a clearance discount.',
              fr: 'Vendez ce lot en priorité ou proposez une remise.',
            }),
      route: exp.route,
    });
  }

  // -------------------------------------------------------------------------
  // 4. SALES PERFORMANCE MONITORING (Mauzo Kushuka / Kuongezeka - Strict Sufficiency Guard)
  // -------------------------------------------------------------------------
  const recentStart = addDaysIso(reportDate, -6); // 7-day rolling including today
  const prevEnd = addDaysIso(reportDate, -7);
  const prevStart = addDaysIso(reportDate, -13);

  const recentSales = input.sales.filter((s) => {
    const d = (s.saleDate || '').slice(0, 10);
    return d >= recentStart && d <= reportDate;
  });
  const previousSales = input.sales.filter((s) => {
    const d = (s.saleDate || '').slice(0, 10);
    return d >= prevStart && d <= prevEnd;
  });

  const recentWindowRevenue = round2(
    recentSales.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0),
  );
  const previousWindowRevenue = round2(
    previousSales.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0),
  );
  const previousActiveSaleDays = new Set(
    previousSales.map((s) => (s.saleDate || '').slice(0, 10)).filter(Boolean),
  ).size;
  const totalActiveSaleDays = new Set(
    input.sales.map((s) => (s.saleDate || '').slice(0, 10)).filter(Boolean),
  ).size;

  // Strict data sufficiency guard: only trigger drop/surge if prior 7-day baseline has real history
  const hasSufficientHistory =
    previousWindowRevenue > 0 &&
    (previousSales.length >= 3 || previousActiveSaleDays >= 3);

  const salesChangePct = hasSufficientHistory
    ? round2(((recentWindowRevenue - previousWindowRevenue) / previousWindowRevenue) * 100)
    : null;

  if (hasSufficientHistory && salesChangePct !== null) {
    if (salesChangePct <= -salesDropThresholdPct) {
      const dropPctAbs = Math.abs(salesChangePct);
      const sev: BusinessNotificationSeverity = dropPctAbs >= 45 ? 'critical' : 'warning';
      pushAlert({
        id: `smart_${businessId}_sales_performance_drop`,
        reportId: `smart_${businessId}_${reportDate}`,
        category: 'sales_performance',
        severity: sev,
        priority: sev === 'critical' ? 'high' : 'medium',
        relatedEntityType: 'business',
        relatedEntityId: businessId,
        metricValue: salesChangePct,
        fingerprint: `sales_drop:${Math.round(dropPctAbs)}:${recentWindowRevenue}:${previousWindowRevenue}`,
        title: tr(lang, {
          sw: `Mauzo yameshuka kwa ${dropPctAbs.toFixed(0)}%`,
          en: `Sales dropped by ${dropPctAbs.toFixed(0)}%`,
          fr: `Baisse des ventes de ${dropPctAbs.toFixed(0)}%`,
        }),
        message: tr(lang, {
          sw: `Mauzo ya siku 7 (${formatMoney(recentWindowRevenue, currency)}) yameshuka kuliko wiki iliyopita (${formatMoney(previousWindowRevenue, currency)}).`,
          en: `Sales over the last 7 days (${formatMoney(recentWindowRevenue, currency)}) are lower than the prior week (${formatMoney(previousWindowRevenue, currency)}).`,
          fr: `Les ventes des 7 derniers jours (${formatMoney(recentWindowRevenue, currency)}) ont baissé par rapport à la semaine précédente (${formatMoney(previousWindowRevenue, currency)}).`,
        }),
        recommendedAction: tr(lang, {
          sw: 'Kagua bidhaa zilizouzwa chini na uhakikishe stoo ipo ya kutosha.',
          en: 'Check slow items and make sure fast-moving products are in stock.',
          fr: 'Vérifiez vos produits phares et leur disponibilité en stock.',
        }),
        route: '/sales',
      });
    } else if (salesChangePct >= 20 && recentWindowRevenue > 0) {
      pushAlert({
        id: `smart_${businessId}_sales_performance_surge`,
        reportId: `smart_${businessId}_${reportDate}`,
        category: 'sales_performance',
        severity: 'success',
        priority: 'low',
        relatedEntityType: 'business',
        relatedEntityId: businessId,
        metricValue: salesChangePct,
        fingerprint: `sales_up:${Math.round(salesChangePct)}:${recentWindowRevenue}`,
        title: tr(lang, {
          sw: `Mauzo yamepanda kwa +${salesChangePct.toFixed(0)}%`,
          en: `Sales grew by +${salesChangePct.toFixed(0)}%`,
          fr: `Ventes en hausse de +${salesChangePct.toFixed(0)}%`,
        }),
        message: tr(lang, {
          sw: `Mauzo ya siku 7 (${formatMoney(recentWindowRevenue, currency)}) yamepanda ukilinganisha na wiki iliyopita (${formatMoney(previousWindowRevenue, currency)}).`,
          en: `Last 7 days sales (${formatMoney(recentWindowRevenue, currency)}) increased vs prior week (${formatMoney(previousWindowRevenue, currency)}).`,
          fr: `Les ventes des 7 derniers jours (${formatMoney(recentWindowRevenue, currency)}) ont augmenté par rapport à la semaine précédente (${formatMoney(previousWindowRevenue, currency)}).`,
        }),
        recommendedAction: tr(lang, {
          sw: 'Endeleza upatikanaji wa stoo kwa bidhaa zinazotoka haraka.',
          en: 'Keep fast-moving products well stocked.',
          fr: 'Maintenez le stock sur vos articles les plus vendus.',
        }),
        route: '/sales',
      });
    }
  }

  // -------------------------------------------------------------------------
  // 5. EXPENSE & MONTHLY BUDGET MONITORING (Matumizi Kuongezeka)
  // -------------------------------------------------------------------------
  const monthKey = reportDate.slice(0, 7);
  const currentMonthExpenses = round2(
    input.expenses
      .filter((e) => (e.expenseDate || '').slice(0, 7) === monthKey)
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0),
  );
  const todayExpenses = round2(
    input.expenses
      .filter((e) => (e.expenseDate || '').slice(0, 10) === reportDate)
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0),
  );

  const histStart = addDaysIso(reportDate, -30);
  const histEnd = addDaysIso(reportDate, -1);
  const histExpenses = input.expenses.filter((e) => {
    const d = (e.expenseDate || '').slice(0, 10);
    return d >= histStart && d <= histEnd;
  });
  const histExpenseDays = new Set(
    histExpenses.map((e) => (e.expenseDate || '').slice(0, 10)).filter(Boolean),
  ).size;
  const histExpenseTotal = round2(
    histExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0),
  );
  const baselineDailyAvg =
    histExpenseDays >= 3 ? round2(histExpenseTotal / histExpenseDays) : 0;

  const budgetUtilizationPct =
    configuredBudget && configuredBudget > 0
      ? round2((currentMonthExpenses / configuredBudget) * 100)
      : null;
  const isBudgetExceeded =
    budgetUtilizationPct !== null && currentMonthExpenses >= configuredBudget!;
  const isBudgetApproaching =
    budgetUtilizationPct !== null &&
    !isBudgetExceeded &&
    budgetUtilizationPct >= 80;

  if (configuredBudget && configuredBudget > 0 && budgetUtilizationPct !== null) {
    if (isBudgetExceeded) {
      pushAlert({
        id: `smart_${businessId}_expense_budget_monthly`,
        reportId: `smart_${businessId}_${reportDate}`,
        category: 'expense_budget',
        severity: 'critical',
        priority: 'high',
        relatedEntityType: 'business',
        relatedEntityId: businessId,
        metricValue: currentMonthExpenses,
        fingerprint: `budget_over:${monthKey}:${currentMonthExpenses}:${configuredBudget}`,
        title: tr(lang, {
          sw: `Matumizi yamezidi bajeti ya mwezi (${budgetUtilizationPct.toFixed(0)}%)`,
          en: `Monthly expenses exceeded budget (${budgetUtilizationPct.toFixed(0)}%)`,
          fr: `Budget mensuel dépassé (${budgetUtilizationPct.toFixed(0)}%)`,
        }),
        message: tr(lang, {
          sw: `Matumizi ya mwezi ${monthKey} (${formatMoney(currentMonthExpenses, currency)}) yamezidi bajeti uliyojiwekea (${formatMoney(configuredBudget, currency)}).`,
          en: `Expenses in ${monthKey} (${formatMoney(currentMonthExpenses, currency)}) exceeded your ${formatMoney(configuredBudget, currency)} limit.`,
          fr: `Les dépenses de ${monthKey} (${formatMoney(currentMonthExpenses, currency)}) dépassent le plafond de ${formatMoney(configuredBudget, currency)}.`,
        }),
        recommendedAction: tr(lang, {
          sw: 'Kagua matumizi makubwa ya mwezi huu na upunguze gharama zisizo za lazima.',
          en: 'Review major expenses this month and pause non-essential spending.',
          fr: 'Vérifiez vos principales dépenses et limitez les coûts non essentiels.',
        }),
        route: '/expenses',
      });
    } else if (isBudgetApproaching) {
      pushAlert({
        id: `smart_${businessId}_expense_budget_monthly`,
        reportId: `smart_${businessId}_${reportDate}`,
        category: 'expense_budget',
        severity: 'warning',
        priority: 'medium',
        relatedEntityType: 'business',
        relatedEntityId: businessId,
        metricValue: currentMonthExpenses,
        fingerprint: `budget_near:${monthKey}:${currentMonthExpenses}:${configuredBudget}`,
        title: tr(lang, {
          sw: `Matumizi yanakaribia bajeti ya mwezi (${budgetUtilizationPct.toFixed(0)}%)`,
          en: `Approaching monthly expense limit (${budgetUtilizationPct.toFixed(0)}%)`,
          fr: `Budget mensuel presque atteint (${budgetUtilizationPct.toFixed(0)}%)`,
        }),
        message: tr(lang, {
          sw: `Matumizi ya mwezi ${monthKey} yamefikia ${formatMoney(currentMonthExpenses, currency)} kati ya ${formatMoney(configuredBudget, currency)}.`,
          en: `Expenses in ${monthKey} reached ${formatMoney(currentMonthExpenses, currency)} of your ${formatMoney(configuredBudget, currency)} monthly limit.`,
          fr: `Les dépenses de ${monthKey} atteignent ${formatMoney(currentMonthExpenses, currency)} sur ${formatMoney(configuredBudget, currency)}.`,
        }),
        recommendedAction: tr(lang, {
          sw: 'Fuatilia matumizi yaliyosalia hadi mwisho wa mwezi.',
          en: 'Keep an eye on remaining expenses through month end.',
          fr: 'Surveillez les dépenses restantes jusqu’à la fin du mois.',
        }),
        route: '/expenses',
      });
    }
  } else if (baselineDailyAvg > 0 && todayExpenses >= baselineDailyAvg * 1.5) {
    const spikePct = round2(((todayExpenses - baselineDailyAvg) / baselineDailyAvg) * 100);
    const isExtremeSpike = todayExpenses >= baselineDailyAvg * 2.5;
    pushAlert({
      id: `smart_${businessId}_expense_budget_spike`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: 'expense_budget',
      severity: isExtremeSpike ? 'critical' : 'warning',
      priority: isExtremeSpike ? 'high' : 'medium',
      relatedEntityType: 'business',
      relatedEntityId: businessId,
      metricValue: todayExpenses,
      fingerprint: `exp_spike:${reportDate}:${todayExpenses}:${baselineDailyAvg}`,
      title: tr(lang, {
        sw: `Matumizi ya leo yamezidi kawaida (+${spikePct.toFixed(0)}%)`,
        en: `Unusual expense spike today (+${spikePct.toFixed(0)}%)`,
        fr: `Dépenses inhabituelles aujourd'hui (+${spikePct.toFixed(0)}%)`,
      }),
      message: tr(lang, {
        sw: `Matumizi ya leo (${formatMoney(todayExpenses, currency)}) yapo juu sana kuliko wastani wako wa kawaida (${formatMoney(baselineDailyAvg, currency)}).`,
        en: `Today's expenses (${formatMoney(todayExpenses, currency)}) are higher than your usual daily average (${formatMoney(baselineDailyAvg, currency)}).`,
        fr: `Les dépenses d'aujourd'hui (${formatMoney(todayExpenses, currency)}) dépassent votre moyenne habituelle (${formatMoney(baselineDailyAvg, currency)}).`,
      }),
      recommendedAction: tr(lang, {
        sw: 'Fungua matumizi kuhakiki risiti za leo.',
        en: 'Open Expenses to verify today’s entries.',
        fr: 'Ouvrez les Dépenses pour vérifier les reçus du jour.',
      }),
      route: '/expenses',
    });
  }

  // -------------------------------------------------------------------------
  // 8. BUSINESS REPORTS & DAILY UPDATES (Ripoti za Wiki, Ripoti za Siku, Mauzo)
  // -------------------------------------------------------------------------
  const todaySalesList = input.sales.filter((s) => (s.saleDate || '').slice(0, 10) === reportDate);
  const todaySalesTotal = round2(
    todaySalesList.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0),
  );
  const hasTodayReport = Boolean(
    input.latestReport && input.latestReport.reportDate === reportDate,
  );

  if (input.latestWeeklyReport && input.latestWeeklyReport.status === 'closed') {
    const wr = input.latestWeeklyReport;
    pushAlert({
      id: `smart_${businessId}_weekly_report_${wr.weekStartDate}`,
      reportId: wr.id,
      category: 'business_report',
      severity: 'info',
      priority: 'low',
      relatedEntityType: 'report',
      relatedEntityId: wr.id,
      metricValue: wr.totalSales,
      fingerprint: `weekly:${wr.id}:${wr.txFingerprint || `${wr.totalSales}:${wr.totalExpenses}`}`,
      title: tr(lang, {
        sw: `Ripoti ya wiki imekamilika (${wr.weekStartDate} – ${wr.weekEndDate})`,
        en: `Weekly report completed (${wr.weekStartDate} – ${wr.weekEndDate})`,
        fr: `Rapport hebdomadaire terminé (${wr.weekStartDate} – ${wr.weekEndDate})`,
      }),
      message: tr(lang, {
        sw: `Mauzo: ${formatMoney(wr.totalSales, currency)} · Matumizi: ${formatMoney(wr.totalExpenses, currency)} · Faida halisi: ${formatMoney(wr.netProfit, currency)}.`,
        en: `Sales: ${formatMoney(wr.totalSales, currency)} · Expenses: ${formatMoney(wr.totalExpenses, currency)} · Net profit: ${formatMoney(wr.netProfit, currency)}.`,
        fr: `Ventes : ${formatMoney(wr.totalSales, currency)} · Dépenses : ${formatMoney(wr.totalExpenses, currency)} · Bénéfice net : ${formatMoney(wr.netProfit, currency)}.`,
      }),
      recommendedAction: tr(lang, {
        sw: 'Fungua ripoti ya wiki kuona muhtasari kamili wa biashara.',
        en: 'Open weekly report to review full performance.',
        fr: 'Ouvrez le rapport hebdomadaire pour voir les détails.',
      }),
      route: '/reports?section=weekly',
    });
  }

  if (hasTodayReport && input.latestReport) {
    const r = input.latestReport;
    const isProfit = r.dailyProfitOrLoss > 0 && r.totalDailySales > 0;
    pushAlert({
      id: `smart_${businessId}_business_report_${reportDate}`,
      reportId: r.id,
      category: 'business_report',
      severity: isProfit ? 'success' : 'info',
      priority: 'low',
      relatedEntityType: 'report',
      relatedEntityId: r.id,
      metricValue: r.dailyProfitOrLoss,
      fingerprint: `rep:${r.id}:${r.totalDailySales}:${r.totalDailyExpenses}`,
      title: isProfit
        ? tr(lang, {
            sw: `Faida ya biashara leo (${reportDate})`,
            en: `Profitable business day (${reportDate})`,
            fr: `Journée rentable (${reportDate})`,
          })
        : tr(lang, {
            sw: `Ripoti ya siku iko tayari (${reportDate})`,
            en: `Daily report is ready (${reportDate})`,
            fr: `Rapport du jour prêt (${reportDate})`,
          }),
      message: tr(lang, {
        sw: `Mauzo: ${formatMoney(r.totalDailySales, currency)} · Matumizi: ${formatMoney(r.totalDailyExpenses, currency)} · Faida/Hasara: ${formatMoney(r.dailyProfitOrLoss, currency)}.`,
        en: `Sales: ${formatMoney(r.totalDailySales, currency)} · Expenses: ${formatMoney(r.totalDailyExpenses, currency)} · Net: ${formatMoney(r.dailyProfitOrLoss, currency)}.`,
        fr: `Ventes : ${formatMoney(r.totalDailySales, currency)} · Dépenses : ${formatMoney(r.totalDailyExpenses, currency)} · Net : ${formatMoney(r.dailyProfitOrLoss, currency)}.`,
      }),
      recommendedAction: tr(lang, {
        sw: 'Fungua ripoti kuona maelezo kamili na ushauri wa AI.',
        en: 'Open the report to see complete figures and insights.',
        fr: 'Ouvrez le rapport pour voir les chiffres complets.',
      }),
      route: `/notifications?tab=reports&reportDate=${reportDate}`,
    });
  } else if (todaySalesList.length > 0 || todayExpenses > 0) {
    pushAlert({
      id: `smart_${businessId}_business_report_pending_${reportDate}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: 'business_report',
      severity: 'info',
      priority: 'low',
      relatedEntityType: 'business',
      relatedEntityId: businessId,
      metricValue: todaySalesTotal,
      fingerprint: `rep_pending:${reportDate}:${todaySalesList.length}:${todayExpenses}`,
      title: tr(lang, {
        sw: 'Ripoti ya leo iko tayari kutengenezwa',
        en: 'Today’s report is ready to generate',
        fr: 'Le rapport du jour est prêt à être généré',
      }),
      message: tr(lang, {
        sw: `Kuna miamala ${todaySalesList.length} ya mauzo leo (${formatMoney(todaySalesTotal, currency)}). Hifadhi ripoti ya leo.`,
        en: `${todaySalesList.length} sale(s) (${formatMoney(todaySalesTotal, currency)}) recorded today. Save today’s report.`,
        fr: `${todaySalesList.length} vente(s) (${formatMoney(todaySalesTotal, currency)}) enregistrée(s) aujourd'hui.`,
      }),
      recommendedAction: tr(lang, {
        sw: 'Fungua ripoti ya leo kuhifadhi muhtasari.',
        en: 'Open reports to generate today’s summary.',
        fr: 'Ouvrez les rapports pour générer le résumé du jour.',
      }),
      route: '/notifications?tab=reports',
    });
  }

  if (todaySalesList.length > 0 && todaySalesTotal > 0) {
    pushAlert({
      id: `smart_${businessId}_sales_recorded_${reportDate}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: 'sales_report',
      severity: 'info',
      priority: 'low',
      relatedEntityType: 'sale',
      relatedEntityId: todaySalesList[0].id,
      metricValue: todaySalesTotal,
      fingerprint: `sales_today:${reportDate}:${todaySalesList.length}:${todaySalesTotal}`,
      title: tr(lang, {
        sw: `Mauzo yamerekodiwa leo (${formatMoney(todaySalesTotal, currency)})`,
        en: `Sales recorded today (${formatMoney(todaySalesTotal, currency)})`,
        fr: `Ventes enregistrées aujourd'hui (${formatMoney(todaySalesTotal, currency)})`,
      }),
      message: tr(lang, {
        sw: `Miamala ${todaySalesList.length} ya mauzo imehifadhiwa leo kwa jumla ya ${formatMoney(todaySalesTotal, currency)}.`,
        en: `${todaySalesList.length} sale transaction(s) recorded today totaling ${formatMoney(todaySalesTotal, currency)}.`,
        fr: `${todaySalesList.length} vente(s) enregistrée(s) aujourd'hui pour ${formatMoney(todaySalesTotal, currency)}.`,
      }),
      recommendedAction: tr(lang, {
        sw: 'Fungua mauzo kuona risiti na rekodi zote.',
        en: 'Open Sales to review today’s invoices.',
        fr: 'Ouvrez les Ventes pour consulter les factures du jour.',
      }),
      route: '/sales',
    });
  }

  // -------------------------------------------------------------------------
  // 9. KEY BUSINESS ACTIVITIES & SUCCESSES (Malipo & Shughuli Muhimu)
  // -------------------------------------------------------------------------
  const debtReminders = generateDebtReminders(input.debts || [], {
    todayIso: reportDate,
    currency,
    language: lang,
    businessId,
  });
  const unifiedDebtMetrics = computeDebtDashboardMetrics(
    input.debts || [],
    input.debtPayments || [],
    { todayIso: reportDate, businessId },
  );

  if (unifiedDebtMetrics.paymentsReceivedTodayAmount > 0) {
    pushAlert({
      id: `smart_${businessId}_key_activity_payments_today_${reportDate}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: 'key_activity',
      severity: 'success',
      priority: 'low',
      relatedEntityType: 'business',
      relatedEntityId: businessId,
      metricValue: unifiedDebtMetrics.paymentsReceivedTodayAmount,
      fingerprint: `pay_today:${reportDate}:${unifiedDebtMetrics.paymentsReceivedTodayAmount}:${unifiedDebtMetrics.paymentsReceivedTodayCount}`,
      title: tr(lang, {
        sw: `Malipo yamepokelewa leo: ${formatMoney(unifiedDebtMetrics.paymentsReceivedTodayAmount, currency)}`,
        en: `Payments received today: ${formatMoney(unifiedDebtMetrics.paymentsReceivedTodayAmount, currency)}`,
        fr: `Paiements reçus aujourd'hui : ${formatMoney(unifiedDebtMetrics.paymentsReceivedTodayAmount, currency)}`,
      }),
      message: tr(lang, {
        sw: `Umepokea malipo ${unifiedDebtMetrics.paymentsReceivedTodayCount} ya madeni leo yenye jumla ya ${formatMoney(unifiedDebtMetrics.paymentsReceivedTodayAmount, currency)}.`,
        en: `Received ${unifiedDebtMetrics.paymentsReceivedTodayCount} debt payment(s) today totaling ${formatMoney(unifiedDebtMetrics.paymentsReceivedTodayAmount, currency)}.`,
        fr: `${unifiedDebtMetrics.paymentsReceivedTodayCount} paiement(s) de dette reçu(s) aujourd'hui pour ${formatMoney(unifiedDebtMetrics.paymentsReceivedTodayAmount, currency)}.`,
      }),
      recommendedAction: tr(lang, {
        sw: 'Fungua rekodi za madeni kuona risiti zilizohifadhiwa.',
        en: 'Open Debts to view recorded payment receipts.',
        fr: 'Ouvrez les Dettes pour consulter les reçus enregistrés.',
      }),
      route: '/debts',
    });
  } else if (debtPortfolio.paidDebtsAmount > 0 && debtPortfolio.paidInvoicesCount > 0) {
    pushAlert({
      id: `smart_${businessId}_key_activity_paid_debts`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: 'key_activity',
      severity: 'success',
      priority: 'low',
      relatedEntityType: 'business',
      relatedEntityId: businessId,
      metricValue: debtPortfolio.paidDebtsAmount,
      fingerprint: `paid_debts:${debtPortfolio.paidDebtsAmount}:${debtPortfolio.paidInvoicesCount}`,
      title: tr(lang, {
        sw: `Malipo ya madeni yamepokelewa: ${formatMoney(debtPortfolio.paidDebtsAmount, currency)}`,
        en: `Debt payments collected: ${formatMoney(debtPortfolio.paidDebtsAmount, currency)}`,
        fr: `Paiements de dettes encaissés : ${formatMoney(debtPortfolio.paidDebtsAmount, currency)}`,
      }),
      message: tr(lang, {
        sw: `Wateja wamelipa jumla ya ${formatMoney(debtPortfolio.paidDebtsAmount, currency)} (${debtPortfolio.paidInvoicesCount} ankara zilizokamilika).`,
        en: `${formatMoney(debtPortfolio.paidDebtsAmount, currency)} collected across ${debtPortfolio.paidInvoicesCount} settled customer invoice(s).`,
        fr: `${formatMoney(debtPortfolio.paidDebtsAmount, currency)} encaissés sur ${debtPortfolio.paidInvoicesCount} facture(s) soldée(s).`,
      }),
      recommendedAction: tr(lang, {
        sw: 'Fungua daftari la madeni kuangalia historia ya malipo.',
        en: 'Open the debt ledger to review payment history.',
        fr: 'Ouvrez le registre des dettes pour voir l’historique.',
      }),
      route: '/reports?section=debts',
    });
  }

  const delayedShipments = (input.shipments || []).filter(
    (sh) => sh.status === 'delayed' || sh.status === 'delivery_attempt_failed',
  );
  if (delayedShipments.length > 0) {
    const first = delayedShipments[0];
    pushAlert({
      id: `smart_${businessId}_key_activity_shipment_delay`,
      reportId: `smart_${businessId}_${reportDate}`,
      shipmentId: first.id,
      category: 'key_activity',
      severity: 'warning',
      priority: 'medium',
      relatedEntityType: 'shipment',
      relatedEntityId: first.id,
      metricValue: delayedShipments.length,
      fingerprint: `ship_delay:${delayedShipments.length}:${first.id}:${first.status}`,
      title: tr(lang, {
        sw: `Mzigo unahitaji ufuatiliaji (${delayedShipments.length})`,
        en: `Shipment follow-up needed (${delayedShipments.length})`,
        fr: `Suivi d'expédition requis (${delayedShipments.length})`,
      }),
      message: tr(lang, {
        sw: `Mzigo ${first.trackingCode} (${first.origin} → ${first.destination}) umechelewa na unahitaji ufuatiliaji.`,
        en: `Shipment ${first.trackingCode} (${first.origin} → ${first.destination}) is delayed and needs follow-up.`,
        fr: `L'expédition ${first.trackingCode} (${first.origin} → ${first.destination}) est retardée.`,
      }),
      recommendedAction: tr(lang, {
        sw: 'Fungua ufuatiliaji wa mizigo kuwasiliana na dereva au mteja.',
        en: 'Open Tracking to coordinate with the driver or customer.',
        fr: 'Ouvrez le Suivi pour contacter le chauffeur ou le client.',
      }),
      route: '/logistics',
    });
  } else {
    const recentDelivered = (input.shipments || []).filter(
      (sh) =>
        sh.status === 'delivered' &&
        ((sh.deliveredAt || '').slice(0, 10) === reportDate ||
          (sh.scheduledDate || '').slice(0, 10) === reportDate),
    );
    if (recentDelivered.length > 0) {
      const first = recentDelivered[0];
      pushAlert({
        id: `smart_${businessId}_key_activity_shipment_delivered`,
        reportId: `smart_${businessId}_${reportDate}`,
        shipmentId: first.id,
        category: 'key_activity',
        severity: 'success',
        priority: 'low',
        relatedEntityType: 'shipment',
        relatedEntityId: first.id,
        metricValue: recentDelivered.length,
        fingerprint: `ship_ok:${reportDate}:${recentDelivered.length}:${first.id}`,
        title: tr(lang, {
          sw: `Mizigo ${recentDelivered.length} imefikishwa salama`,
          en: `${recentDelivered.length} shipment(s) delivered`,
          fr: `${recentDelivered.length} expédition(s) livrée(s)`,
        }),
        message: tr(lang, {
          sw: `Mzigo ${first.trackingCode} (${first.destination}) umethibitishwa kufika salama.`,
          en: `Shipment ${first.trackingCode} (${first.destination}) confirmed delivered.`,
          fr: `L'expédition ${first.trackingCode} (${first.destination}) a bien été livrée.`,
        }),
        recommendedAction: tr(lang, {
          sw: 'Fungua rekodi ya mzigo kuona uthibitisho wa kupokelewa.',
          en: 'Open Tracking to view delivery confirmation.',
          fr: 'Ouvrez le Suivi pour voir la preuve de livraison.',
        }),
        route: '/logistics',
      });
    }
  }

  for (const rem of debtReminders.slice(0, 6)) {
    pushAlert({
      id: `smart_${businessId}_debt_rem_${sanitizeEntityKey(rem.debtId)}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: rem.debtType === 'customer' ? 'customer_debt' : 'upcoming_payment',
      severity: rem.severity,
      priority: rem.severity === 'critical' ? 'high' : 'medium',
      relatedEntityType: 'debt',
      relatedEntityId: rem.debtId,
      metricValue: rem.remainingBalance,
      dueDate: rem.dueDate,
      fingerprint: `debt_rem:${rem.debtId}:${rem.urgency}:${rem.remainingBalance}:${rem.dueDate}`,
      title: rem.title,
      message: rem.message,
      recommendedAction: rem.detailText,
      route: rem.route,
    });
  }

  // Sort alerts by priority: Red (attention) -> Orange (reminder) -> Blue (update) -> Green (success)
  const alerts = candidateAlerts.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      Math.abs(Number(b.metricValue) || 0) - Math.abs(Number(a.metricValue) || 0),
  );

  const countsBySeverity: Record<BusinessNotificationSeverity, number> = {
    critical: 0,
    warning: 0,
    upcoming: 0,
    info: 0,
    success: 0,
  };
  const countsBySimpleGroup: Record<SimpleAlertCategory, number> = {
    attention: 0,
    reminder: 0,
    update: 0,
    success: 0,
  };
  for (const al of alerts) {
    countsBySeverity[al.severity] = (countsBySeverity[al.severity] || 0) + 1;
    const grp = classifySimpleAlertGroup(al);
    countsBySimpleGroup[grp] = (countsBySimpleGroup[grp] || 0) + 1;
  }

  return {
    businessId,
    businessName,
    currency,
    timezone,
    reportDate,
    alerts,
    debtPortfolio,
    obligationsSummary: {
      totalPayableAmount,
      overdueCount: overdueObligations.length,
      overdueAmount: overduePayableAmount,
      upcomingCount: upcomingObligations.length,
      upcomingAmount: upcomingPayableAmount,
      items: obligationItems,
    },
    expiringProducts,
    lowStockProducts,
    budgetStatus: {
      monthKey,
      currentMonthExpenses,
      monthlyBudget: configuredBudget,
      budgetUtilizationPct,
      baselineDailyAvg,
      todayExpenses,
      isBudgetExceeded,
      isBudgetApproaching,
    },
    salesComparison: {
      hasSufficientHistory,
      recentWindowRevenue,
      previousWindowRevenue,
      changePct: salesChangePct,
      activeSaleDays: totalActiveSaleDays,
    },
    countsBySeverity,
    countsBySimpleGroup,
    debtReminders,
    unifiedDebtMetrics,
    evaluatedAtIso,
  };
}

export interface ReconcileSmartAlertsPlan {
  toCreate: BusinessNotification[];
  toUpdate: BusinessNotification[];
  toResolve: BusinessNotification[];
}

/**
 * Reconciles deterministic smart alert candidates against persisted `business_notifications`
 * documents for a business:
 * - Preserves `isRead` & `pushDelivered` when the alert fingerprint is unchanged (or dismissed).
 * - Resets `isRead = false` & `pushDelivered = false` only if an existing alert's fingerprint changed materially (or was previously resolved and recurred).
 * - Automatically resolves active `smart_*` alerts whose condition no longer triggers.
 */
export function reconcileSmartAlerts(params: {
  businessId: string;
  candidates: BusinessNotification[];
  existing: BusinessNotification[];
  nowIso?: string;
}): ReconcileSmartAlertsPlan {
  const nowIso = params.nowIso || new Date().toISOString();
  const smartPrefix = `smart_${params.businessId}_`;
  const existingMap = new Map(params.existing.map((doc) => [doc.id, doc]));
  const candidateIds = new Set(params.candidates.map((c) => c.id));

  const toCreate: BusinessNotification[] = [];
  const toUpdate: BusinessNotification[] = [];
  const toResolve: BusinessNotification[] = [];

  for (const candidate of params.candidates) {
    const prev = existingMap.get(candidate.id);
    if (!prev) {
      toCreate.push({
        ...candidate,
        status: 'active',
        isRead: false,
        pushDelivered: false,
      });
      continue;
    }

    // Respect explicit user dismissal while the exact same fingerprint remains unchanged
    if (prev.status === 'dismissed' && prev.fingerprint === candidate.fingerprint) {
      continue;
    }

    const materiallyChanged =
      prev.status === 'resolved' ||
      prev.fingerprint !== candidate.fingerprint ||
      prev.severity !== candidate.severity;

    if (
      materiallyChanged ||
      prev.title !== candidate.title ||
      prev.message !== candidate.message ||
      prev.route !== candidate.route
    ) {
      toUpdate.push({
        ...candidate,
        status: 'active',
        isRead: materiallyChanged ? false : Boolean(prev.isRead),
        pushDelivered: materiallyChanged ? false : Boolean(prev.pushDelivered),
      });
    }
  }

  for (const doc of params.existing) {
    if (!doc.id.startsWith(smartPrefix)) continue;
    if (doc.businessId !== params.businessId) continue;
    if (doc.status === 'resolved' || doc.status === 'dismissed') continue;
    if (!candidateIds.has(doc.id)) {
      toResolve.push({
        ...doc,
        status: 'resolved',
        resolvedAtIso: nowIso,
        resolvedBy: 'system_auto',
      });
    }
  }

  return { toCreate, toUpdate, toResolve };
}

export function aggregateMultiBusinessAlerts(
  evaluations: BusinessSmartAlertEvaluation[],
  now: Date = new Date(),
): MultiBusinessSmartAlertPortfolio {
  const allAlerts: BusinessNotification[] = [];
  const countsBySeverity: Record<BusinessNotificationSeverity, number> = {
    critical: 0,
    warning: 0,
    upcoming: 0,
    info: 0,
    success: 0,
  };
  const currencyMap = new Map<SupportedCurrency, MultiBusinessCurrencyAlertGroup>();
  let businessesWithCriticalAlerts = 0;

  for (const ev of evaluations) {
    if (ev.countsBySeverity.critical > 0) {
      businessesWithCriticalAlerts += 1;
    }

    for (const al of ev.alerts) {
      allAlerts.push(al);
      countsBySeverity[al.severity] = (countsBySeverity[al.severity] || 0) + 1;
    }

    let grp = currencyMap.get(ev.currency);
    if (!grp) {
      grp = {
        currency: ev.currency,
        businessCount: 0,
        totalCustomerDebts: 0,
        overdueCustomerDebts: 0,
        paidCustomerDebts: 0,
        totalPayablesAndObligations: 0,
        currentMonthExpenses: 0,
      };
      currencyMap.set(ev.currency, grp);
    }

    grp.businessCount += 1;
    grp.totalCustomerDebts = round2(grp.totalCustomerDebts + ev.debtPortfolio.totalCustomerDebts);
    grp.overdueCustomerDebts = round2(grp.overdueCustomerDebts + ev.debtPortfolio.overdueAmount);
    grp.paidCustomerDebts = round2(grp.paidCustomerDebts + ev.debtPortfolio.paidDebtsAmount);
    grp.totalPayablesAndObligations = round2(
      grp.totalPayablesAndObligations + ev.obligationsSummary.totalPayableAmount,
    );
    grp.currentMonthExpenses = round2(
      grp.currentMonthExpenses + ev.budgetStatus.currentMonthExpenses,
    );
  }

  allAlerts.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      Math.abs(Number(b.metricValue) || 0) - Math.abs(Number(a.metricValue) || 0),
  );

  return {
    evaluations,
    allAlerts,
    currencyGroups: Array.from(currencyMap.values()).sort(
      (a, b) => b.businessCount - a.businessCount || a.currency.localeCompare(b.currency),
    ),
    countsBySeverity,
    totalBusinesses: evaluations.length,
    businessesWithCriticalAlerts,
    generatedAtIso: now.toISOString(),
  };
}
