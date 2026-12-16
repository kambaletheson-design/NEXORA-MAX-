import type {
  BusinessNotification,
  BusinessNotificationCategory,
  DebtReminderUrgency,
  DebtType,
  NotificationCategoriesConfig,
  SupportedCurrency,
  SupportedLanguage,
} from '../src/types/domain.js';
import { safeRoundCurrency } from './inventoryHelpers.js';

export const DEFAULT_TIMEZONE = 'Africa/Dar_es_Salaam';
export const BRANDED_PUSH_TITLE = 'NEXORA MAX';

export function normalizePushLanguage(lang?: unknown): 'sw' | 'en' | 'fr' {
  if (lang === 'en' || lang === 'fr' || lang === 'sw') return lang;
  return 'sw';
}

function formatMoneyAmount(amount: number, currency: SupportedCurrency = 'TZS'): string {
  const zeroDecimal =
    currency === 'TZS' || currency === 'UGX' || currency === 'KES' || currency === 'JPY';
  const rounded = safeRoundCurrency(amount);
  const formattedNumber = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: zeroDecimal && Math.abs(rounded - Math.round(rounded)) < 0.005 ? 0 : 2,
    maximumFractionDigits: zeroDecimal && Math.abs(rounded - Math.round(rounded)) < 0.005 ? 0 : 2,
  }).format(rounded);
  return `${currency} ${formattedNumber}`;
}

export function formatDebtPushMessage(params: {
  urgency: DebtReminderUrgency;
  remainingBalance: number;
  currency?: SupportedCurrency;
  counterpartyName: string;
  dueDate?: string;
  debtType?: DebtType;
  language?: SupportedLanguage;
}): { title: string; body: string } {
  const lang = normalizePushLanguage(params.language);
  const cur = params.currency || 'TZS';
  const formattedAmt = formatMoneyAmount(params.remainingBalance, cur);
  const party = (params.counterpartyName || '').trim();

  if (lang === 'sw') {
    switch (params.urgency) {
      case 'due_7_days':
        return {
          title: BRANDED_PUSH_TITLE,
          body: `Ukumbusho: Deni lako la ${formattedAmt} linatakiwa kulipwa ndani ya siku 7.`,
        };
      case 'due_3_days':
        return {
          title: BRANDED_PUSH_TITLE,
          body: 'Tahadhari: Siku 3 zimebaki kabla ya tarehe ya kulipa deni.',
        };
      case 'due_1_day':
        return {
          title: BRANDED_PUSH_TITLE,
          body: 'Kesho ni siku ya mwisho ya kulipa deni lako.',
        };
      case 'due_today':
        return {
          title: BRANDED_PUSH_TITLE,
          body: 'Leo ni siku ya kulipa deni lako.',
        };
      case 'overdue':
      default:
        return {
          title: BRANDED_PUSH_TITLE,
          body: 'Deni lako limechelewa. Fungua NEXORA MAX kuona maelezo.',
        };
    }
  }

  if (lang === 'fr') {
    switch (params.urgency) {
      case 'due_7_days':
        return {
          title: BRANDED_PUSH_TITLE,
          body: `Rappel : Votre dette de ${formattedAmt} (${party}) doit être réglée sous 7 jours.`,
        };
      case 'due_3_days':
        return {
          title: BRANDED_PUSH_TITLE,
          body: `Alerte : Il reste 3 jours avant l'échéance de la dette (${formattedAmt}).`,
        };
      case 'due_1_day':
        return {
          title: BRANDED_PUSH_TITLE,
          body: `Demain est le dernier jour pour régler votre dette (${formattedAmt}).`,
        };
      case 'due_today':
        return {
          title: BRANDED_PUSH_TITLE,
          body: `Aujourd'hui est la date d'échéance de votre dette (${formattedAmt}).`,
        };
      case 'overdue':
      default:
        return {
          title: BRANDED_PUSH_TITLE,
          body: 'Votre dette est en retard. Ouvrez NEXORA MAX pour voir les détails.',
        };
    }
  }

  switch (params.urgency) {
    case 'due_7_days':
      return {
        title: BRANDED_PUSH_TITLE,
        body: `Reminder: Your debt of ${formattedAmt} (${party}) is due within 7 days.`,
      };
    case 'due_3_days':
      return {
        title: BRANDED_PUSH_TITLE,
        body: `Alert: 3 days remaining before debt due date (${formattedAmt}).`,
      };
    case 'due_1_day':
      return {
        title: BRANDED_PUSH_TITLE,
        body: `Tomorrow is the final due date for your debt (${formattedAmt}).`,
      };
    case 'due_today':
      return {
        title: BRANDED_PUSH_TITLE,
        body: `Today is the due date for your debt (${formattedAmt}).`,
      };
    case 'overdue':
    default:
      return {
        title: BRANDED_PUSH_TITLE,
        body: 'Your debt is overdue. Open NEXORA MAX to view details.',
      };
  }
}

export function appendBusinessContextToRoute(route: string, businessId?: string): string {
  const cleanRoute = (route || '').trim() || '/notifications';
  const normalizedRoute = cleanRoute.startsWith('/') ? cleanRoute : `/${cleanRoute}`;
  if (!businessId || !businessId.trim()) return normalizedRoute;

  const [pathPart, queryPart = ''] = normalizedRoute.split('?');
  const params = new URLSearchParams(queryPart);
  if (!params.get('businessId')) {
    params.set('businessId', businessId.trim());
  }
  const qs = params.toString();
  return qs ? `${pathPart}?${qs}` : pathPart;
}

export function resolvePushCategoryPrefix(
  category: BusinessNotificationCategory,
  language?: SupportedLanguage,
): string {
  const lang = normalizePushLanguage(language);

  switch (category) {
    case 'customer_debt':
    case 'debt_alert':
      return lang === 'sw' ? '🔴 MADENI:' : lang === 'fr' ? '🔴 DETTES:' : '🔴 DEBTS:';
    case 'payable_debt':
    case 'upcoming_payment':
    case 'payment_alert':
      return lang === 'sw' ? '🟡 MALIPO:' : lang === 'fr' ? '🟡 PAIEMENTS:' : '🟡 PAYMENTS:';
    case 'low_stock':
    case 'stock_forecast':
    case 'expiring_stock':
      return lang === 'sw' ? '🟠 STOO:' : lang === 'fr' ? '🟠 STOCK:' : '🟠 INVENTORY:';
    case 'sales_performance':
    case 'sales_report':
    case 'business_report':
    case 'daily_summary':
      return lang === 'sw' ? '🟢 MAUZO:' : lang === 'fr' ? '🟢 VENTES:' : '🟢 SALES:';
    case 'expense_budget':
    case 'expense_alert':
    case 'key_activity':
    case 'shipment_update':
      return lang === 'sw' ? '🚚 MZIGO:' : lang === 'fr' ? '🚚 LIVRAISON:' : '🚚 TRACKING:';
    case 'system_announcement':
      return lang === 'sw' ? '📢 MFUMO:' : lang === 'fr' ? '📢 SYSTÈME:' : '📢 SYSTEM:';
    case 'ai_insight':
    default:
      return '🔵 AI:';
  }
}

export type AccuratePushStatus = 'ENABLED' | 'DISABLED' | 'DENIED' | 'NOT CONFIGURED';

export function resolveAccuratePushStatus(params: {
  permission: NotificationPermission | 'unsupported';
  vapidConfigured: boolean;
  vapidValidFormat?: boolean;
  isSupportedEnvironment?: boolean;
  pushEnabled: boolean;
  activeTokenCount: number;
  serverConfigured?: boolean | null;
}): AccuratePushStatus {
  const envOk = params.isSupportedEnvironment !== false && params.permission !== 'unsupported';
  const vapidOk = params.vapidConfigured && params.vapidValidFormat !== false;
  const serverOk = params.serverConfigured !== false;

  if (!envOk || !vapidOk || !serverOk) {
    return 'NOT CONFIGURED';
  }
  if (params.permission === 'denied') {
    return 'DENIED';
  }
  if (params.permission === 'granted' && params.pushEnabled && params.activeTokenCount > 0) {
    return 'ENABLED';
  }
  return 'DISABLED';
}

export function isNotificationCategoryEnabled(
  category: BusinessNotificationCategory | string,
  categories?: Partial<NotificationCategoriesConfig> | null,
): boolean {
  if (!categories) return true;
  switch (category) {
    case 'daily_summary':
    case 'business_report':
      return categories.dailySummary !== false;
    case 'sales_report':
    case 'sales_performance':
      return categories.salesReports !== false && categories.salesPerformance !== false;
    case 'low_stock':
    case 'stock_forecast':
    case 'inventory':
      return categories.lowStock !== false;
    case 'expiring_stock':
      return categories.expiringStock !== false && categories.lowStock !== false;
    case 'expense_alert':
    case 'expense_budget':
      return categories.expenseAlerts !== false && categories.expenseBudget !== false;
    case 'payment_alert':
    case 'upcoming_payment':
    case 'payable_debt':
    case 'customer_debt':
    case 'debt_alert':
    case 'customers':
      return categories.payments !== false;
    case 'shipment_update':
    case 'live_tracking':
      return categories.liveTracking !== false;
    case 'ai_insight':
      return categories.aiInsights !== false;
    case 'system_announcement':
    case 'system':
      return categories.systemAnnouncements !== false;
    case 'key_activity':
      return categories.keyActivities !== false;
    default:
      return true;
  }
}

export function buildBrandedFcmPayload(params: {
  notification: Pick<
    BusinessNotification,
    | 'id'
    | 'businessId'
    | 'businessName'
    | 'category'
    | 'severity'
    | 'title'
    | 'message'
    | 'route'
    | 'relatedEntityId'
    | 'reportDate'
    | 'fingerprint'
  >;
  pushBodyOverride?: string;
  language?: SupportedLanguage;
}): {
  title: string;
  body: string;
  route: string;
  tag: string;
  icon: string;
  data: Record<string, string>;
} {
  const { notification } = params;
  const prefix = resolvePushCategoryPrefix(notification.category, params.language);
  const rawBody = (params.pushBodyOverride || notification.message || notification.title || '').trim();
  const hasPrefix = /^(🔴|🟠|🟡|🟢|🔵)\s/.test(rawBody);
  const bizTag = notification.businessName ? `[${notification.businessName}] ` : '';
  const body = hasPrefix ? `${bizTag}${rawBody}` : `${prefix} ${bizTag}${rawBody}`;
  const route = appendBusinessContextToRoute(notification.route, notification.businessId);
  const tag = `nexora_${notification.id}_${notification.reportDate || 'today'}`.slice(0, 120);
  const icon = '/pwa-192x192.png';

  return {
    title: BRANDED_PUSH_TITLE,
    body,
    route,
    tag,
    icon,
    data: {
      title: BRANDED_PUSH_TITLE,
      body,
      route,
      notificationId: String(notification.id || ''),
      businessId: String(notification.businessId || ''),
      businessName: String(notification.businessName || ''),
      relatedEntityId: String(notification.relatedEntityId || ''),
      category: String(notification.category || 'business_report'),
      severity: String(notification.severity || 'info'),
      fingerprint: String(notification.fingerprint || ''),
      icon,
    },
  };
}

export function classifyFcmErrorDisposal(
  httpStatus: number,
  errorText: string,
): { disposition: 'prune_token' | 'retryable' | 'fatal'; reason: string } {
  const upper = (errorText || '').toUpperCase();
  const lower = (errorText || '').toLowerCase();

  if (
    upper.includes('UNREGISTERED') ||
    lower.includes('registration-token-not-registered') ||
    lower.includes('invalid-registration-token') ||
    upper.includes('SENDER_ID_MISMATCH') ||
    lower.includes('mismatch-sender-id') ||
    (httpStatus === 400 && (upper.includes('INVALID_ARGUMENT') || lower.includes('not a valid fcm registration token'))) ||
    httpStatus === 404
  ) {
    return { disposition: 'prune_token', reason: 'invalid_or_unregistered_token' };
  }

  if (
    httpStatus === 429 ||
    httpStatus >= 500 ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('INTERNAL') ||
    upper.includes('QUOTA_EXCEEDED')
  ) {
    return { disposition: 'retryable', reason: `transient_http_${httpStatus}` };
  }

  return { disposition: 'fatal', reason: `http_${httpStatus}` };
}
