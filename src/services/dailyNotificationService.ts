import {
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { getApp } from 'firebase/app';
import { getMessaging, getToken, isSupported as isMessagingSupported, onMessage } from 'firebase/messaging';
import {
  auth,
  db,
  getResolvedVapidPublicKey,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import { logDevWarn } from '../lib/friendlyError';
import {
  DEFAULT_NOTIFICATION_CATEGORIES,
  type Business,
  type BusinessNotification,
  type Crop,
  type DailyBusinessAiInsights,
  type DailyBusinessReport,
  type DailyReportGenerationSource,
  type Expense,
  type FcmDeviceToken,
  type Income,
  type NotificationCategoriesConfig,
  type NotificationPreferences,
  type Product,
  type Purchase,
  type Sale,
  type Shipment,
  type SupportedLanguage,
} from '../types/domain';
import {
  buildFallbackDailyAiInsights,
  buildNotificationPayloadsFromReport,
  computeDailyBusinessMetrics,
  DEFAULT_DAILY_NOTIFICATION_TIME,
} from '../../shared/dailyReportCalculator';
import {
  appendBusinessContextToRoute,
  BRANDED_PUSH_TITLE,
  DEFAULT_TIMEZONE,
} from '../../shared/pushNotificationEngine';

function clampStr(val: string | undefined | null, maxLen: number): string {
  return (typeof val === 'string' ? val : String(val ?? '')).trim().slice(0, maxLen);
}

const SUPPORTED_CURRENCIES_SET = new Set([
  'TZS', 'KES', 'UGX', 'RWF', 'BIF', 'CDF', 'SSP', 'SOS', 'ZAR', 'NGN', 'GHS', 'EGP',
  'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY', 'CNY', 'AED', 'SAR', 'INR', 'BRL', 'MXN',
]);

function safeSupportedCurrency(currency: string | undefined | null): string {
  const upper = clampStr(currency, 8).toUpperCase();
  return SUPPORTED_CURRENCIES_SET.has(upper) ? upper : 'TZS';
}

const SUPPORTED_LANGUAGES_SET = new Set<SupportedLanguage>([
  'en', 'sw', 'fr', 'ar', 'es', 'pt', 'de', 'zh', 'ja', 'hi', 'it', 'ru', 'tr', 'id', 'ko',
]);

function safeSupportedLanguage(lang: string | undefined | null): SupportedLanguage {
  const clean = clampStr(lang, 8).toLowerCase().split(/[-_]/)[0] as SupportedLanguage;
  return SUPPORTED_LANGUAGES_SET.has(clean) ? clean : 'en';
}

function safeTimezone(timezone: string | undefined | null): string {
  const tz = clampStr(timezone, 64);
  return tz.length >= 2 ? tz : DEFAULT_TIMEZONE;
}

function safeBoundedNumber(value: unknown, min: number, max: number, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function safeBoundedInt(value: unknown, min: number, max: number, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(num)));
}

const ALLOWED_DAILY_REPORT_KEYS = new Set([
  'id', 'businessId', 'ownerId', 'reportDate', 'reportPeriod', 'timezone', 'currency',
  'totalDailySales', 'salesCount', 'otherDailyIncome', 'dailyCogs', 'totalDailyExpenses',
  'expensesCount', 'dailyProfitOrLoss', 'previousDaySummary', 'productsSold',
  'lowStockProducts', 'totalRemainingStockUnits', 'availableStockValue',
  'productsWithCostCount', 'hasReliableStockCostData', 'activeProductCount',
  'outOfStockCount', 'baselineDailyExpenseAvg', 'expenseChangePct',
  'outstandingDebts', 'unpaidSalesCount', 'debtSummary', 'stockForecasts',
  'slowMovingProducts', 'stockForecastSummary', 'importantChanges',
  'aiInsights', 'model', 'generationSource', 'createdAt', 'updatedAt',
]);

const ALLOWED_NOTIFICATION_PREF_KEYS = new Set([
  'id', 'ownerId', 'businessId', 'businessName', 'timezone', 'language',
  'currency', 'enabled', 'preferredTime', 'pushEnabled', 'categories',
  'monthlyExpenseBudget', 'expiryAlertDays', 'paymentReminderDays', 'salesDropThresholdPct',
  'lastSentDate', 'morningEnabled', 'morningTime', 'lastMorningSentDate',
  'eveningEnabled', 'eveningTime', 'lastEveningSentDate', 'lastMonthlyExpenseSummaryMonth',
  'quietHours', 'instantEvents', 'createdAt', 'updatedAt',
]);

const ALLOWED_FCM_TOKEN_KEYS = new Set([
  'id', 'ownerId', 'businessId', 'token', 'platform', 'userAgent',
  'enabled', 'createdAt', 'updatedAt',
]);

function hasValidTimestamp(value: unknown): boolean {
  return Boolean(value) && typeof (value as { toMillis?: unknown })?.toMillis === 'function';
}

function stripUndefinedValues<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedValues(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return value;
    }
    const cleaned: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry !== undefined) {
        cleaned[key] = stripUndefinedValues(entry);
      }
    }
    return cleaned as T;
  }
  return value;
}

function buildCleanUpdatePayload(
  existingData: Record<string, unknown> | undefined,
  updateFields: Record<string, unknown>,
  allowedKeys: Set<string>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...updateFields };
  if (existingData) {
    for (const key of Object.keys(existingData)) {
      if (!allowedKeys.has(key)) {
        payload[key] = deleteField();
      }
    }
  }
  return payload;
}

function assertVerifiedUser(): string {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.uid || !currentUser.emailVerified) {
    const authErr = new Error('Please sign in again with a verified account.');
    (authErr as Error & { code?: string }).code = 'unauthenticated';
    throw authErr;
  }
  return currentUser.uid;
}

function hashTokenShort(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

async function safeGetExistingDoc(ref: ReturnType<typeof doc>) {
  try {
    return await getDoc(ref);
  } catch {
    return null;
  }
}

async function safeGetExistingDocFromServer(ref: ReturnType<typeof doc>) {
  try {
    return await getDocFromServer(ref);
  } catch {
    return null;
  }
}

async function resolveAuthoritativeDocSnapshot(ref: ReturnType<typeof doc>) {
  if (typeof navigator === 'undefined' || navigator.onLine !== false) {
    const serverSnap = await safeGetExistingDocFromServer(ref);
    if (serverSnap) return { snap: serverSnap, fromServer: true as const };
  }
  const cacheSnap = await safeGetExistingDoc(ref);
  return { snap: cacheSnap, fromServer: false as const };
}

export function getPreferenceDocId(ownerId: string, businessId: string): string {
  return `${ownerId}_${businessId}`;
}

export async function upsertNotificationPreferences(params: {
  ownerId: string;
  business: Business;
  language: SupportedLanguage;
  enabled: boolean;
  preferredTime: string;
  pushEnabled: boolean;
  categories: NotificationCategoriesConfig;
  monthlyExpenseBudget?: number;
  expiryAlertDays?: number;
  paymentReminderDays?: number;
  salesDropThresholdPct?: number;
  lastSentDate?: string;
  morningEnabled?: boolean;
  morningTime?: string;
  eveningEnabled?: boolean;
  eveningTime?: string;
  quietHours?: {
    enabled: boolean;
    start: string;
    end: string;
  };
  instantEvents?: NotificationPreferences['instantEvents'];
}): Promise<NotificationPreferences> {
  assertVerifiedUser();

  const id = getPreferenceDocId(params.ownerId, params.business.id);
  const ref = doc(db, 'notification_preferences', id);
  const { snap: existing } = await resolveAuthoritativeDocSnapshot(ref);

  const cleanTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(params.preferredTime.trim())
    ? params.preferredTime.trim()
    : DEFAULT_DAILY_NOTIFICATION_TIME;

  const normalizedCategories: NotificationCategoriesConfig = {
    dailySummary: Boolean(params.categories.dailySummary),
    salesReports: Boolean(params.categories.salesReports),
    lowStock: Boolean(params.categories.lowStock),
    expenseAlerts: Boolean(params.categories.expenseAlerts),
    payments: Boolean(params.categories.payments),
    expiringStock: params.categories.expiringStock !== false,
    salesPerformance: params.categories.salesPerformance !== false,
    expenseBudget: params.categories.expenseBudget !== false,
    keyActivities: params.categories.keyActivities !== false,
    aiInsights: params.categories.aiInsights !== false,
    liveTracking: params.categories.liveTracking !== false,
    systemAnnouncements: params.categories.systemAnnouncements !== false,
  };

  const basePayload: Record<string, unknown> = {
    id,
    ownerId: params.ownerId,
    businessId: params.business.id,
    businessName: clampStr(params.business.name, 120) || 'NEXORA Workspace',
    timezone: safeTimezone(params.business.timezone),
    language: safeSupportedLanguage(params.language),
    currency: safeSupportedCurrency(params.business.currency),
    enabled: Boolean(params.enabled),
    preferredTime: cleanTime,
    pushEnabled: Boolean(params.pushEnabled),
    categories: normalizedCategories,
    updatedAt: serverTimestamp(),
  };

  const existingData = existing?.exists()
    ? (existing.data() as Record<string, unknown> | undefined)
    : undefined;

  if (
    typeof params.monthlyExpenseBudget === 'number' &&
    Number.isFinite(params.monthlyExpenseBudget)
  ) {
    basePayload.monthlyExpenseBudget = safeBoundedNumber(params.monthlyExpenseBudget, 0, 1e12, 0);
  } else if (typeof existingData?.monthlyExpenseBudget === 'number') {
    basePayload.monthlyExpenseBudget = safeBoundedNumber(existingData.monthlyExpenseBudget, 0, 1e12, 0);
  }

  if (typeof params.expiryAlertDays === 'number' && Number.isFinite(params.expiryAlertDays)) {
    basePayload.expiryAlertDays = safeBoundedInt(params.expiryAlertDays, 1, 365, 30);
  } else if (typeof existingData?.expiryAlertDays === 'number') {
    basePayload.expiryAlertDays = safeBoundedInt(existingData.expiryAlertDays, 1, 365, 30);
  }

  if (
    typeof params.paymentReminderDays === 'number' &&
    Number.isFinite(params.paymentReminderDays)
  ) {
    basePayload.paymentReminderDays = safeBoundedInt(params.paymentReminderDays, 1, 90, 7);
  } else if (typeof existingData?.paymentReminderDays === 'number') {
    basePayload.paymentReminderDays = safeBoundedInt(existingData.paymentReminderDays, 1, 90, 7);
  }

  if (
    typeof params.salesDropThresholdPct === 'number' &&
    Number.isFinite(params.salesDropThresholdPct)
  ) {
    basePayload.salesDropThresholdPct = safeBoundedNumber(params.salesDropThresholdPct, 5, 95, 25);
  } else if (typeof existingData?.salesDropThresholdPct === 'number') {
    basePayload.salesDropThresholdPct = safeBoundedNumber(existingData.salesDropThresholdPct, 5, 95, 25);
  }

  if (params.lastSentDate) {
    basePayload.lastSentDate = params.lastSentDate.slice(0, 16);
  } else if (typeof existingData?.lastSentDate === 'string' && existingData.lastSentDate) {
    basePayload.lastSentDate = existingData.lastSentDate.slice(0, 16);
  }
  if (typeof existingData?.lastMorningSentDate === 'string' && existingData.lastMorningSentDate) {
    basePayload.lastMorningSentDate = existingData.lastMorningSentDate.slice(0, 16);
  }
  if (typeof existingData?.lastEveningSentDate === 'string' && existingData.lastEveningSentDate) {
    basePayload.lastEveningSentDate = existingData.lastEveningSentDate.slice(0, 16);
  }
  if (
    typeof existingData?.lastMonthlyExpenseSummaryMonth === 'string' &&
    existingData.lastMonthlyExpenseSummaryMonth
  ) {
    basePayload.lastMonthlyExpenseSummaryMonth = existingData.lastMonthlyExpenseSummaryMonth.slice(0, 10);
  }
  const sanitizeTime = (val: unknown, fallback: string) =>
    typeof val === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(val.trim()) ? val.trim() : fallback;

  if (typeof params.morningEnabled === 'boolean') {
    basePayload.morningEnabled = params.morningEnabled;
  } else if (typeof existingData?.morningEnabled === 'boolean') {
    basePayload.morningEnabled = existingData.morningEnabled;
  }
  if (params.morningTime !== undefined) {
    basePayload.morningTime = sanitizeTime(params.morningTime, '07:00');
  } else if (typeof existingData?.morningTime === 'string') {
    basePayload.morningTime = sanitizeTime(existingData.morningTime, '07:00');
  }
  if (typeof params.eveningEnabled === 'boolean') {
    basePayload.eveningEnabled = params.eveningEnabled;
  } else if (typeof existingData?.eveningEnabled === 'boolean') {
    basePayload.eveningEnabled = existingData.eveningEnabled;
  }
  if (params.eveningTime !== undefined) {
    basePayload.eveningTime = sanitizeTime(params.eveningTime, '19:00');
  } else if (typeof existingData?.eveningTime === 'string') {
    basePayload.eveningTime = sanitizeTime(existingData.eveningTime, '19:00');
  }
  if (params.quietHours && typeof params.quietHours === 'object') {
    basePayload.quietHours = {
      enabled: Boolean(params.quietHours.enabled),
      start: sanitizeTime(params.quietHours.start, '22:00'),
      end: sanitizeTime(params.quietHours.end, '06:00'),
    };
  } else if (existingData?.quietHours && typeof existingData.quietHours === 'object') {
    const qh = existingData.quietHours as Record<string, unknown>;
    basePayload.quietHours = {
      enabled: Boolean(qh.enabled),
      start: sanitizeTime(qh.start, '22:00'),
      end: sanitizeTime(qh.end, '06:00'),
    };
  }
  if (params.instantEvents && typeof params.instantEvents === 'object') {
    basePayload.instantEvents = {
      debt_payment_received: params.instantEvents.debt_payment_received !== false,
      low_stock_reached: params.instantEvents.low_stock_reached !== false,
      new_order_received: params.instantEvents.new_order_received !== false,
      shipment_status_changed: params.instantEvents.shipment_status_changed !== false,
      debt_deadline_approaching: params.instantEvents.debt_deadline_approaching !== false,
      important_business_activity: params.instantEvents.important_business_activity !== false,
    };
  } else if (existingData?.instantEvents && typeof existingData.instantEvents === 'object') {
    basePayload.instantEvents = existingData.instantEvents;
  }

  const updatePayload: Record<string, unknown> = {
    businessName: basePayload.businessName,
    timezone: basePayload.timezone,
    language: basePayload.language,
    currency: basePayload.currency,
    enabled: basePayload.enabled,
    preferredTime: basePayload.preferredTime,
    pushEnabled: basePayload.pushEnabled,
    categories: basePayload.categories,
    updatedAt: serverTimestamp(),
  };
  if ('monthlyExpenseBudget' in basePayload) {
    updatePayload.monthlyExpenseBudget = basePayload.monthlyExpenseBudget;
  }
  if ('expiryAlertDays' in basePayload) {
    updatePayload.expiryAlertDays = basePayload.expiryAlertDays;
  }
  if ('paymentReminderDays' in basePayload) {
    updatePayload.paymentReminderDays = basePayload.paymentReminderDays;
  }
  if ('salesDropThresholdPct' in basePayload) {
    updatePayload.salesDropThresholdPct = basePayload.salesDropThresholdPct;
  }
  for (const key of [
    'lastSentDate',
    'lastMorningSentDate',
    'lastEveningSentDate',
    'lastMonthlyExpenseSummaryMonth',
    'morningEnabled',
    'morningTime',
    'eveningEnabled',
    'eveningTime',
    'quietHours',
    'instantEvents',
  ] as const) {
    if (key in basePayload) {
      updatePayload[key] = basePayload[key];
    }
  }

  try {
    if (existing?.exists()) {
      const existingData = existing.data() as Record<string, unknown> | undefined;
      if (hasValidTimestamp(existingData?.createdAt) || existing.metadata?.hasPendingWrites) {
        const cleanUpdate = buildCleanUpdatePayload(
          existingData,
          updatePayload,
          ALLOWED_NOTIFICATION_PREF_KEYS,
        );
        try {
          await updateDoc(ref, cleanUpdate);
        } catch (updateErr) {
          const serverCheck = await safeGetExistingDocFromServer(ref);
          if (serverCheck && !serverCheck.exists()) {
            await setDoc(ref, {
              ...basePayload,
              createdAt: serverTimestamp(),
            });
          } else {
            throw updateErr;
          }
        }
      } else {
        await setDoc(ref, {
          ...basePayload,
          createdAt: serverTimestamp(),
        });
      }
      return {
        ...(existing.data() as NotificationPreferences),
        ...(updatePayload as Partial<NotificationPreferences>),
      };
    }

    try {
      await setDoc(ref, {
        ...basePayload,
        createdAt: serverTimestamp(),
      });
      return basePayload as unknown as NotificationPreferences;
    } catch (createErr) {
      const serverCheck = await safeGetExistingDocFromServer(ref);
      if (serverCheck?.exists()) {
        const serverData = serverCheck.data() as Record<string, unknown> | undefined;
        const cleanUpdate = buildCleanUpdatePayload(
          serverData,
          updatePayload,
          ALLOWED_NOTIFICATION_PREF_KEYS,
        );
        await updateDoc(ref, cleanUpdate);
        return basePayload as unknown as NotificationPreferences;
      }
      throw createErr;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `notification_preferences/${id}`);
  }
}

export async function generateAndPersistDailyReport(params: {
  idToken: string;
  ownerId: string;
  business: Business;
  language: SupportedLanguage;
  preferences: NotificationPreferences | null;
  source: DailyReportGenerationSource;
  products: Product[];
  sales: Sale[];
  expenses: Expense[];
  incomes: Income[];
  purchases: Purchase[];
  shipments: Shipment[];
  crops: Crop[];
}): Promise<{ report: DailyBusinessReport; notifications: BusinessNotification[] }> {
  assertVerifiedUser();

  const timezone = safeTimezone(params.business.timezone);
  const currency = safeSupportedCurrency(params.business.currency);
  const metrics = computeDailyBusinessMetrics({
    businessId: params.business.id,
    businessName: params.business.name,
    ownerId: params.ownerId,
    currency,
    timezone,
    products: params.products,
    sales: params.sales,
    expenses: params.expenses,
    incomes: params.incomes,
    purchases: params.purchases,
    shipments: params.shipments,
    crops: params.crops,
  });

  const fallbackInsights = buildFallbackDailyAiInsights(metrics, params.language);
  let aiInsights: DailyBusinessAiInsights = fallbackInsights;
  let model = 'deterministic-ledger-engine';

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 28_000);
    let res: Response;
    try {
      res = await fetch('/api/notifications/generate-daily', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.idToken}`,
        },
        body: JSON.stringify({
          language: params.language,
          metrics,
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (res.ok) {
      const json = (await res.json().catch(() => null)) as {
        aiInsights?: DailyBusinessAiInsights;
        model?: string;
      } | null;
      if (json && json.aiInsights && json.aiInsights.headline) {
        aiInsights = {
          headline: clampStr(json.aiInsights.headline, 200) || fallbackInsights.headline,
          dailyInsight: clampStr(json.aiInsights.dailyInsight, 1500) || fallbackInsights.dailyInsight,
          salesAnalysis: clampStr(json.aiInsights.salesAnalysis, 1500) || fallbackInsights.salesAnalysis,
          expenseAnalysis: clampStr(json.aiInsights.expenseAnalysis, 1500) || fallbackInsights.expenseAnalysis,
          stockRecommendations: (
            Array.isArray(json.aiInsights.stockRecommendations)
              ? json.aiInsights.stockRecommendations
              : fallbackInsights.stockRecommendations
          )
            .slice(0, 10)
            .map((s) => clampStr(s, 300))
            .filter((s) => s.length > 0),
          suggestions: (
            Array.isArray(json.aiInsights.suggestions)
              ? json.aiInsights.suggestions
              : fallbackInsights.suggestions
          )
            .slice(0, 10)
            .map((s) => clampStr(s, 300))
            .filter((s) => s.length > 0),
        };
      }
      if (json?.model) {
        model = clampStr(json.model, 80) || 'deterministic-ledger-engine';
      }
    }
  } catch (err) {
    logDevWarn('Daily AI insights API fallback', err);
  }

  const sanitizedAiInsights: DailyBusinessAiInsights = {
    headline: clampStr(aiInsights.headline, 200) || clampStr(fallbackInsights.headline, 200) || 'Daily Business Report',
    dailyInsight: clampStr(aiInsights.dailyInsight, 1500) || clampStr(fallbackInsights.dailyInsight, 1500) || 'Daily report generated.',
    salesAnalysis: clampStr(aiInsights.salesAnalysis, 1500) || clampStr(fallbackInsights.salesAnalysis, 1500) || 'No sales recorded today.',
    expenseAnalysis: clampStr(aiInsights.expenseAnalysis, 1500) || clampStr(fallbackInsights.expenseAnalysis, 1500) || 'No expenses recorded today.',
    stockRecommendations: (Array.isArray(aiInsights.stockRecommendations) ? aiInsights.stockRecommendations : [])
      .slice(0, 10)
      .map((s) => clampStr(s, 300))
      .filter((s) => s.length > 0),
    suggestions: (Array.isArray(aiInsights.suggestions) ? aiInsights.suggestions : [])
      .slice(0, 10)
      .map((s) => clampStr(s, 300))
      .filter((s) => s.length > 0),
  };

  const normalizedReportDate = clampStr(metrics.reportDate, 10);
  const dateCompact = normalizedReportDate.replace(/-/g, '');
  const reportId = `rep_${params.business.id}_${dateCompact}`;
  const reportRef = doc(db, 'daily_business_reports', reportId);
  const { snap: existingReport } = await resolveAuthoritativeDocSnapshot(reportRef);

  const reportPayload: Record<string, unknown> = {
    id: reportId,
    businessId: params.business.id,
    ownerId: params.ownerId,
    reportDate: normalizedReportDate,
    reportPeriod: clampStr(metrics.reportPeriod, 64),
    timezone,
    currency,
    totalDailySales: safeBoundedNumber(metrics.totalDailySales, 0, 1e15),
    salesCount: safeBoundedInt(metrics.salesCount, 0, 1_000_000),
    otherDailyIncome: safeBoundedNumber(metrics.otherDailyIncome, 0, 1e15),
    dailyCogs: safeBoundedNumber(metrics.dailyCogs, 0, 1e15),
    totalDailyExpenses: safeBoundedNumber(metrics.totalDailyExpenses, 0, 1e15),
    expensesCount: safeBoundedInt(metrics.expensesCount, 0, 1_000_000),
    dailyProfitOrLoss: safeBoundedNumber(metrics.dailyProfitOrLoss, -1e15, 1e15),
    previousDaySummary: stripUndefinedValues(metrics.previousDaySummary),
    productsSold: stripUndefinedValues(metrics.productsSold.slice(0, 50)),
    lowStockProducts: stripUndefinedValues(metrics.lowStockProducts.slice(0, 50)),
    totalRemainingStockUnits: safeBoundedNumber(metrics.totalRemainingStockUnits, 0, 1e15),
    availableStockValue:
      metrics.availableStockValue === null
        ? null
        : safeBoundedNumber(metrics.availableStockValue, 0, 1e18),
    productsWithCostCount: safeBoundedInt(metrics.productsWithCostCount, 0, 1_000_000),
    hasReliableStockCostData: Boolean(metrics.hasReliableStockCostData),
    activeProductCount: safeBoundedInt(metrics.activeProductCount, 0, 1_000_000),
    outOfStockCount: safeBoundedInt(metrics.outOfStockCount, 0, 1_000_000),
    baselineDailyExpenseAvg: safeBoundedNumber(metrics.baselineDailyExpenseAvg, 0, 1e15),
    expenseChangePct: safeBoundedNumber(metrics.expenseChangePct, -100, 1e14),
    outstandingDebts: safeBoundedNumber(metrics.outstandingDebts, 0, 1e15),
    unpaidSalesCount: safeBoundedInt(metrics.unpaidSalesCount, 0, 1_000_000),
    debtSummary: stripUndefinedValues({
      ...metrics.debtSummary,
      alerts: metrics.debtSummary.alerts.slice(0, 30),
    }),
    stockForecasts: stripUndefinedValues(metrics.stockForecasts.slice(0, 50)),
    slowMovingProducts: stripUndefinedValues(metrics.slowMovingProducts.slice(0, 30)),
    stockForecastSummary: stripUndefinedValues(metrics.stockForecastSummary),
    importantChanges: stripUndefinedValues(metrics.importantChanges.slice(0, 15)),
    aiInsights: sanitizedAiInsights,
    model: clampStr(model, 80) || 'deterministic-ledger-engine',
    generationSource: params.source,
    updatedAt: serverTimestamp(),
  };

  try {
    if (existingReport?.exists()) {
      const existingData = existingReport.data() as Record<string, unknown> | undefined;
      const hasValidCreatedAt = hasValidTimestamp(existingData?.createdAt);
      const hasPendingWrite = existingReport.metadata?.hasPendingWrites === true;
      if (hasValidCreatedAt || hasPendingWrite) {
        const cleanUpdate = buildCleanUpdatePayload(
          existingData,
          reportPayload,
          ALLOWED_DAILY_REPORT_KEYS,
        );
        try {
          await updateDoc(reportRef, cleanUpdate);
        } catch (updateErr) {
          const serverCheck = await safeGetExistingDocFromServer(reportRef);
          if (serverCheck && !serverCheck.exists()) {
            await setDoc(reportRef, {
              ...reportPayload,
              createdAt: serverTimestamp(),
            });
          } else {
            throw updateErr;
          }
        }
      } else {
        await setDoc(reportRef, {
          ...reportPayload,
          createdAt: serverTimestamp(),
        });
      }
    } else {
      try {
        await setDoc(reportRef, {
          ...reportPayload,
          createdAt: serverTimestamp(),
        });
      } catch (createErr) {
        // Only fall back to updateDoc if the document already existed on server (e.g., created by scheduled job)
        const serverCheck = await safeGetExistingDocFromServer(reportRef);
        if (serverCheck?.exists()) {
          const serverData = serverCheck.data() as Record<string, unknown> | undefined;
          const cleanUpdate = buildCleanUpdatePayload(
            serverData,
            reportPayload,
            ALLOWED_DAILY_REPORT_KEYS,
          );
          await updateDoc(reportRef, cleanUpdate);
        } else {
          throw createErr;
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `daily_business_reports/${reportId}`);
  }

  const activeCategories: NotificationCategoriesConfig =
    params.preferences?.categories || DEFAULT_NOTIFICATION_CATEGORIES;
  const candidates = buildNotificationPayloadsFromReport(
    metrics,
    reportId,
    activeCategories,
    params.language,
  );

  const persistedNotifications: BusinessNotification[] = [];

  for (const cand of candidates) {
    const notifRef = doc(db, 'business_notifications', cand.id);
    const { snap: existingNotif } = await resolveAuthoritativeDocSnapshot(notifRef);
    const baseNotif: Record<string, unknown> = {
      id: cand.id,
      ownerId: params.ownerId,
      businessId: params.business.id,
      reportId,
      reportDate: metrics.reportDate,
      reportPeriod: clampStr(cand.reportPeriod, 64),
      category: cand.category,
      severity: cand.severity,
      priority: cand.priority,
      title: clampStr(cand.title, 180) || 'NEXORA Business Alert',
      message: clampStr(cand.message, 600) || 'Daily business update ready.',
      route: clampStr(cand.route, 200) || '/notifications',
      isRead: existingNotif?.exists() ? Boolean(existingNotif.data()?.isRead) : false,
      pushDelivered: existingNotif?.exists() ? Boolean(existingNotif.data()?.pushDelivered) : false,
      updatedAt: serverTimestamp(),
    };

    try {
      const notifUpdate = {
        title: baseNotif.title,
        message: baseNotif.message,
        severity: baseNotif.severity,
        priority: baseNotif.priority,
        reportPeriod: baseNotif.reportPeriod,
        route: baseNotif.route,
        updatedAt: serverTimestamp(),
      };
      if (existingNotif?.exists()) {
        try {
          await updateDoc(notifRef, notifUpdate);
        } catch (updateErr) {
          const serverCheck = await safeGetExistingDocFromServer(notifRef);
          if (serverCheck && !serverCheck.exists()) {
            await setDoc(notifRef, {
              ...baseNotif,
              createdAt: serverTimestamp(),
            });
          } else {
            throw updateErr;
          }
        }
      } else {
        try {
          await setDoc(notifRef, {
            ...baseNotif,
            createdAt: serverTimestamp(),
          });
        } catch (notifCreateErr) {
          const serverCheck = await safeGetExistingDocFromServer(notifRef);
          if (serverCheck?.exists()) {
            await updateDoc(notifRef, notifUpdate);
          } else {
            throw notifCreateErr;
          }
        }
      }
      persistedNotifications.push(baseNotif as unknown as BusinessNotification);
    } catch (error) {
      logDevWarn(`Skipped notification persistence for ${cand.id}`, error);
    }
  }

  // Record lastSentDate on preferences so automation won't duplicate today
  await upsertNotificationPreferences({
    ownerId: params.ownerId,
    business: params.business,
    language: params.language,
    enabled: params.preferences?.enabled ?? params.business.notifications?.dailyDigest ?? true,
    preferredTime: params.preferences?.preferredTime || DEFAULT_DAILY_NOTIFICATION_TIME,
    pushEnabled: params.preferences?.pushEnabled ?? false,
    categories: activeCategories,
    lastSentDate: metrics.reportDate,
    morningEnabled: params.preferences?.morningEnabled,
    morningTime: params.preferences?.morningTime,
    eveningEnabled: params.preferences?.eveningEnabled,
    eveningTime: params.preferences?.eveningTime,
    quietHours: params.preferences?.quietHours,
    instantEvents: params.preferences?.instantEvents,
  });

  return {
    report: {
      ...(reportPayload as unknown as DailyBusinessReport),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    notifications: persistedNotifications,
  };
}

export async function markBusinessNotificationAsRead(notif: BusinessNotification): Promise<void> {
  if (notif.isRead) return;
  try {
    await updateDoc(doc(db, 'business_notifications', notif.id), {
      isRead: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `business_notifications/${notif.id}`);
  }
}

export async function markAllBusinessNotificationsAsRead(
  notifications: BusinessNotification[],
): Promise<void> {
  const unread = notifications.filter((n) => !n.isRead);
  if (unread.length === 0) return;
  const batch = writeBatch(db);
  for (const n of unread.slice(0, 200)) {
    batch.update(doc(db, 'business_notifications', n.id), {
      isRead: true,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'business_notifications/batch_read');
  }
}

export type PushErrorCode =
  | 'unsupported_browser'
  | 'insecure_context'
  | 'iframe_blocked'
  | 'webview_unsupported'
  | 'push_manager_missing'
  | 'permission_denied_preexisting'
  | 'permission_denied_prompt'
  | 'permission_dismissed_or_suppressed'
  | 'permission_exception'
  | 'vapid_missing'
  | 'vapid_invalid'
  | 'sw_register_failed'
  | 'sw_activation_timeout'
  | 'fcm_unsupported'
  | 'fcm_get_token_failed'
  | 'no_token_returned'
  | 'firestore_save_failed';

export interface PushEnvironmentDiagnostics {
  origin: string;
  isSecureContext: boolean;
  isIframe: boolean;
  isAndroid: boolean;
  isWebView: boolean;
  isStandalone: boolean;
  isTwa: boolean;
  twaPackage: string | null;
  hasNotificationApi: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  permissionsApiState: 'granted' | 'denied' | 'prompt' | 'unavailable';
  vapidConfigured: boolean;
  vapidValidFormat: boolean;
  swState: 'activated' | 'installing' | 'waiting' | 'unregistered' | 'unsupported';
}

export interface EnablePushResult {
  permission: NotificationPermission | 'unsupported';
  fcmToken: string | null;
  vapidConfigured: boolean;
  message: string;
  errorCode?: PushErrorCode;
  errorDetail?: string;
  diagnostics?: PushEnvironmentDiagnostics;
}

const FCM_SW_URL = '/firebase-messaging-sw.js';
const FCM_SW_SCOPE = '/firebase-cloud-messaging-push-scope';

function isValidVapidPublicKeyFormat(key: string): boolean {
  const clean = key.trim();
  if (!clean || clean.length < 80 || clean.length > 100) return false;
  try {
    const padded = clean.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const raw = atob(padded + '='.repeat(padLen));
    return raw.length === 65 && raw.charCodeAt(0) === 4;
  } catch {
    return false;
  }
}

export async function queryPermissionsApiNotifications(): Promise<
  'granted' | 'denied' | 'prompt' | 'unavailable'
> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unavailable';
  }
  try {
    const status = await navigator.permissions.query({
      name: 'notifications' as PermissionName,
    });
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state;
    }
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}

export function getChromeSiteSettingsUrl(origin?: string): string {
  const resolvedOrigin =
    origin?.trim() ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://nexora-max-ebon.vercel.app');
  return `chrome://settings/content/siteDetails?site=${encodeURIComponent(resolvedOrigin)}`;
}

export async function copyChromeSiteSettingsUrl(
  origin?: string,
): Promise<{ url: string; copied: boolean; origin: string }> {
  const resolvedOrigin =
    origin?.trim() ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://nexora-max-ebon.vercel.app');
  const url = getChromeSiteSettingsUrl(resolvedOrigin);
  let copied = false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      copied = false;
    }
  }

  if (!copied && typeof document !== 'undefined') {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = url;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      copied = document.execCommand('copy');
      document.body.removeChild(textarea);
    } catch {
      copied = false;
    }
  }

  return { url, copied, origin: resolvedOrigin };
}

export async function getPushEnvironmentDiagnostics(): Promise<PushEnvironmentDiagnostics> {
  const hasWindow = typeof window !== 'undefined';
  const hasNav = typeof navigator !== 'undefined';
  const ua = hasNav ? navigator.userAgent || '' : '';
  const origin = hasWindow ? window.location.origin : '';
  const isSecureContext = hasWindow ? Boolean(window.isSecureContext) : false;

  let isIframe = false;
  if (hasWindow) {
    try {
      isIframe = window.self !== window.top;
    } catch {
      isIframe = true;
    }
  }

  const referrer = typeof document !== 'undefined' ? document.referrer || '' : '';
  const twaMatch = referrer.match(/^android-app:\/\/([^/?#]+)/i);
  const twaPackage = twaMatch ? twaMatch[1] : null;
  const isTwa = Boolean(twaPackage);
  const isAndroid = /Android/i.test(ua);
  const isWebView =
    isAndroid &&
    (/; wv\)/i.test(ua) || (/\bVersion\/\d+\.\d+/i.test(ua) && !/Chrome\/\d+/i.test(ua)));

  let isStandalone = false;
  if (hasWindow && typeof window.matchMedia === 'function') {
    try {
      isStandalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        window.matchMedia('(display-mode: fullscreen)').matches;
    } catch {
      isStandalone = false;
    }
  }

  const hasNotificationApi = hasWindow && typeof Notification !== 'undefined';
  const hasServiceWorker = hasNav && 'serviceWorker' in navigator;
  const hasPushManager = hasWindow && 'PushManager' in window;
  const notificationPermission: NotificationPermission | 'unsupported' = hasNotificationApi
    ? Notification.permission
    : 'unsupported';

  const permissionsApiState = await queryPermissionsApiNotifications();
  const vapidKey = getResolvedVapidPublicKey();
  const vapidConfigured = Boolean(vapidKey);
  const vapidValidFormat = vapidConfigured ? isValidVapidPublicKeyFormat(vapidKey) : false;

  let swState: PushEnvironmentDiagnostics['swState'] = hasServiceWorker
    ? 'unregistered'
    : 'unsupported';
  if (hasServiceWorker) {
    try {
      const reg = await navigator.serviceWorker.getRegistration(FCM_SW_SCOPE);
      if (reg?.active?.state === 'activated') {
        swState = 'activated';
      } else if (reg?.waiting) {
        swState = 'waiting';
      } else if (reg?.installing) {
        swState = 'installing';
      } else if (reg?.active) {
        swState = 'activated';
      }
    } catch {
      swState = 'unregistered';
    }
  }

  return {
    origin,
    isSecureContext,
    isIframe,
    isAndroid,
    isWebView,
    isStandalone,
    isTwa,
    twaPackage,
    hasNotificationApi,
    hasServiceWorker,
    hasPushManager,
    notificationPermission,
    permissionsApiState,
    vapidConfigured,
    vapidValidFormat,
    swState,
  };
}

/**
 * Calls Notification.requestPermission() synchronously inside the caller's user gesture
 * (no preceding awaits!) with support for both Promise and legacy callback signatures.
 */
function requestNotificationPermissionSafe(): Promise<NotificationPermission> {
  return new Promise<NotificationPermission>((resolve, reject) => {
    try {
      const maybePromise = Notification.requestPermission((cbResult) => {
        resolve(cbResult);
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve, reject);
      }
    } catch (err) {
      reject(err);
    }
  });
}

async function waitForServiceWorkerActive(
  registration: ServiceWorkerRegistration,
  timeoutMs = 10_000,
): Promise<ServiceWorkerRegistration> {
  if (registration.active?.state === 'activated') {
    return registration;
  }

  const pendingWorker = registration.installing || registration.waiting || registration.active;
  if (!pendingWorker) {
    return registration;
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      pendingWorker.removeEventListener('statechange', onStateChange);
      if (err) reject(err);
      else resolve();
    };

    const onStateChange = () => {
      if (pendingWorker.state === 'activated') {
        finish();
      } else if (pendingWorker.state === 'redundant') {
        finish(new Error('Service worker became redundant before activation.'));
      }
    };

    const timer = window.setTimeout(() => {
      if (registration.active?.state === 'activated') {
        finish();
      } else {
        finish(new Error(`Service worker activation timed out (state=${pendingWorker.state}).`));
      }
    }, timeoutMs);

    pendingWorker.addEventListener('statechange', onStateChange);
    onStateChange();
  });

  return registration;
}

function buildPermissionDeniedMessage(diag: PushEnvironmentDiagnostics, preExisting: boolean): string {
  const ctx = diag.isTwa
    ? `Android TWA (${diag.twaPackage || 'verified app'})`
    : diag.isStandalone
      ? 'installed app'
      : 'browser';
  const permPair =
    diag.permissionsApiState !== 'unavailable'
      ? `Notification.permission="${diag.notificationPermission}", Permissions API="${diag.permissionsApiState}"`
      : `Notification.permission="${diag.notificationPermission}"`;

  if (diag.isTwa) {
    return preExisting
      ? `Notifications are blocked for ${diag.origin} inside ${ctx} (${permPair}). Open App Info > Permissions > Notifications AND Chrome Site Settings for this domain to allow notifications. If already enabled in Android, verify the installed APK signing SHA-256 matches assetlinks.json (Play App Signing key) and Notification Delegation is enabled in the TWA build.`
      : `Permission was denied inside ${ctx} (${permPair}). Enable notifications for ${diag.origin} in Chrome Site Settings and verify Digital Asset Links / Notification Delegation for this APK signing certificate.`;
  }

  return preExisting
    ? `Browser notifications are blocked for ${diag.origin} (${permPair}). Enable notifications in your browser site settings and tap Enable again.`
    : `Notification permission was denied by the ${ctx} (${permPair}). Please allow notifications for ${diag.origin} in site settings.`;
}

function buildPermissionSuppressedMessage(diag: PushEnvironmentDiagnostics): string {
  const permPair =
    diag.permissionsApiState !== 'unavailable'
      ? `Notification.permission="${diag.notificationPermission}", Permissions API="${diag.permissionsApiState}"`
      : `Notification.permission="${diag.notificationPermission}"`;

  if (diag.isTwa) {
    return `The notification prompt did not grant permission in Android TWA (${permPair}) on ${diag.origin}. Even when Android App Notifications are enabled, Chrome requires either (1) TWA Notification Delegation enabled in the APK build with matching Play App Signing SHA-256 in assetlinks.json, or (2) Chrome Site Settings permission for ${diag.origin} set to Allow.`;
  }

  return `The browser did not grant notification permission (${permPair}) on ${diag.origin}. The prompt may have been dismissed, ignored, or suppressed by browser/site settings. Tap Enable again and choose Allow.`;
}

export async function registerWebPushDevice(params: {
  ownerId: string;
  businessId: string;
}): Promise<EnablePushResult> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return {
      permission: 'unsupported',
      fcmToken: null,
      vapidConfigured: false,
      errorCode: 'unsupported_browser',
      message: 'The Notification API is not available in this browser or runtime.',
    };
  }

  const vapidKey = getResolvedVapidPublicKey();
  const vapidConfigured = Boolean(vapidKey);
  const vapidValidFormat = vapidConfigured ? isValidVapidPublicKeyFormat(vapidKey) : false;

  // Synchronous pre-checks BEFORE calling Notification.requestPermission()
  // so we never break the user gesture token required by Chrome / Android TWA.
  let isIframe = false;
  try {
    isIframe = window.self !== window.top;
  } catch {
    isIframe = true;
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isAndroid = /Android/i.test(ua);
  const isWebView =
    isAndroid &&
    (/; wv\)/i.test(ua) || (/\bVersion\/\d+\.\d+/i.test(ua) && !/Chrome\/\d+/i.test(ua)));

  if (!window.isSecureContext) {
    const diagnostics = await getPushEnvironmentDiagnostics();
    return {
      permission: Notification.permission,
      fcmToken: null,
      vapidConfigured,
      errorCode: 'insecure_context',
      errorDetail: `origin=${window.location.origin}`,
      diagnostics,
      message: `Push notifications require HTTPS (secure context). Current origin: ${window.location.origin}.`,
    };
  }

  if (isIframe) {
    const diagnostics = await getPushEnvironmentDiagnostics();
    return {
      permission: Notification.permission,
      fcmToken: null,
      vapidConfigured,
      errorCode: 'iframe_blocked',
      errorDetail: `origin=${window.location.origin}`,
      diagnostics,
      message: `Browsers block notification prompts inside embedded preview iframes. Open ${window.location.origin} directly in Chrome or the installed NexoraMax app.`,
    };
  }

  if (isWebView || !('PushManager' in window)) {
    const diagnostics = await getPushEnvironmentDiagnostics();
    return {
      permission: Notification.permission,
      fcmToken: null,
      vapidConfigured,
      errorCode: isWebView ? 'webview_unsupported' : 'push_manager_missing',
      errorDetail: `isWebView=${isWebView}, hasPushManager=${'PushManager' in window}`,
      diagnostics,
      message: isWebView
        ? 'This app is currently running inside an Android WebView, which does not support Web Push / FCM. Open via Google Chrome or a verified Chrome Trusted Web Activity (TWA).'
        : 'This browser does not expose PushManager, which is required for Firebase Cloud Messaging web push.',
    };
  }

  let permission: NotificationPermission = Notification.permission;
  if (permission === 'denied') {
    const diagnostics = await getPushEnvironmentDiagnostics();
    return {
      permission: 'denied',
      fcmToken: null,
      vapidConfigured,
      errorCode: 'permission_denied_preexisting',
      errorDetail: `Notification.permission=denied, permissionsApi=${diagnostics.permissionsApiState}`,
      diagnostics,
      message: buildPermissionDeniedMessage(diagnostics, true),
    };
  }

  if (permission === 'default') {
    try {
      // Called immediately with zero preceding awaits to keep the user gesture active!
      permission = await requestNotificationPermissionSafe();
    } catch (permErr) {
      const errMsg = permErr instanceof Error ? permErr.message : String(permErr);
      const diagnostics = await getPushEnvironmentDiagnostics();
      return {
        permission: Notification.permission,
        fcmToken: null,
        vapidConfigured,
        errorCode: 'permission_exception',
        errorDetail: errMsg,
        diagnostics,
        message: `Failed while requesting notification permission: ${errMsg}`,
      };
    }
  }

  if (permission !== 'granted') {
    const diagnostics = await getPushEnvironmentDiagnostics();
    const isDenied = permission === 'denied';
    return {
      permission,
      fcmToken: null,
      vapidConfigured,
      errorCode: isDenied ? 'permission_denied_prompt' : 'permission_dismissed_or_suppressed',
      errorDetail: `returned=${permission}, Notification.permission=${diagnostics.notificationPermission}, permissionsApi=${diagnostics.permissionsApiState}`,
      diagnostics,
      message: isDenied
        ? buildPermissionDeniedMessage(diagnostics, false)
        : buildPermissionSuppressedMessage(diagnostics),
    };
  }

  if (!vapidConfigured || !vapidValidFormat) {
    const diagnostics = await getPushEnvironmentDiagnostics();
    return {
      permission: 'granted',
      fcmToken: null,
      vapidConfigured,
      errorCode: vapidConfigured ? 'vapid_invalid' : 'vapid_missing',
      errorDetail: vapidConfigured
        ? `length=${vapidKey.length} (expected 65-byte uncompressed P-256 base64url key)`
        : 'Push public key is empty',
      diagnostics,
      message: vapidConfigured
        ? 'The configured Web Push public key has an invalid format.'
        : 'Web Push public key is not configured for this environment.',
    };
  }

  if (!('serviceWorker' in navigator)) {
    const diagnostics = await getPushEnvironmentDiagnostics();
    return {
      permission: 'granted',
      fcmToken: null,
      vapidConfigured: true,
      errorCode: 'sw_register_failed',
      errorDetail: 'navigator.serviceWorker unavailable',
      diagnostics,
      message: 'Service workers are not available in this browser, so FCM push tokens cannot be created.',
    };
  }

  let swRegistration: ServiceWorkerRegistration;
  try {
    swRegistration = await navigator.serviceWorker.register(FCM_SW_URL, {
      scope: FCM_SW_SCOPE,
      updateViaCache: 'none',
    });
  } catch (swErr) {
    const errMsg = swErr instanceof Error ? swErr.message : String(swErr);
    logDevWarn('FCM Service Worker registration', swErr);
    const diagnostics = await getPushEnvironmentDiagnostics();
    return {
      permission: 'granted',
      fcmToken: null,
      vapidConfigured: true,
      errorCode: 'sw_register_failed',
      errorDetail: errMsg,
      diagnostics,
      message: `Failed to register Firebase Messaging Service Worker (${FCM_SW_URL}): ${errMsg}`,
    };
  }

  try {
    swRegistration = await waitForServiceWorkerActive(swRegistration, 12_000);
  } catch (activeErr) {
    const errMsg = activeErr instanceof Error ? activeErr.message : String(activeErr);
    logDevWarn('FCM Service Worker activation', activeErr);
    const diagnostics = await getPushEnvironmentDiagnostics();
    return {
      permission: 'granted',
      fcmToken: null,
      vapidConfigured: true,
      errorCode: 'sw_activation_timeout',
      errorDetail: errMsg,
      diagnostics,
      message: `Firebase Messaging Service Worker did not finish activating: ${errMsg}`,
    };
  }

  const messagingSupported = await isMessagingSupported().catch(() => false);
  if (!messagingSupported) {
    const diagnostics = await getPushEnvironmentDiagnostics();
    return {
      permission: 'granted',
      fcmToken: null,
      vapidConfigured: true,
      errorCode: 'fcm_unsupported',
      errorDetail: 'firebase/messaging isSupported() returned false',
      diagnostics,
      message: 'Permission granted, but Firebase Cloud Messaging is not supported by this browser engine.',
    };
  }

  let token = '';
  try {
    const messaging = getMessaging(getApp());
    token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swRegistration,
    });
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
        ? (err as { code: string }).code
        : '';
    const msg = err instanceof Error ? err.message : String(err);
    const detail = code ? `${code}: ${msg}` : msg;
    logDevWarn('FCM getToken failed', err);
    const diagnostics = await getPushEnvironmentDiagnostics();
    return {
      permission: 'granted',
      fcmToken: null,
      vapidConfigured: true,
      errorCode: 'fcm_get_token_failed',
      errorDetail: detail,
      diagnostics,
      message: `Permission granted, but FCM token registration failed (${detail}).`,
    };
  }

  if (!token || token.length < 10) {
    const diagnostics = await getPushEnvironmentDiagnostics();
    return {
      permission: 'granted',
      fcmToken: null,
      vapidConfigured: true,
      errorCode: 'no_token_returned',
      errorDetail: 'getToken() returned an empty token string',
      diagnostics,
      message: 'Permission granted, but Firebase returned an empty FCM registration token.',
    };
  }

  try {
    const tokenOwnerUid = auth.currentUser?.uid || params.ownerId;
    const tokenId = `fcm_${tokenOwnerUid}_${hashTokenShort(token)}`;
    const tokenRef = doc(db, 'fcm_tokens', tokenId);
    const existing = await safeGetExistingDoc(tokenRef);
    const platform = diagnosticsPlatformTag();

    const payload: Record<string, unknown> = {
      id: tokenId,
      ownerId: tokenOwnerUid,
      businessId: params.businessId,
      token: clampStr(token, 1024),
      platform,
      userAgent: clampStr(navigator.userAgent || '', 300),
      enabled: true,
      updatedAt: serverTimestamp(),
    };

    const tokenUpdate = {
      businessId: payload.businessId,
      token: payload.token,
      platform: payload.platform,
      userAgent: payload.userAgent,
      enabled: true,
      updatedAt: serverTimestamp(),
    };
    if (existing?.exists()) {
      const existingTokenData = existing.data() as Record<string, unknown> | undefined;
      const cleanUpdate = buildCleanUpdatePayload(
        existingTokenData,
        tokenUpdate,
        ALLOWED_FCM_TOKEN_KEYS,
      );
      await updateDoc(tokenRef, cleanUpdate);
    } else {
      try {
        await setDoc(tokenRef, {
          ...payload,
          createdAt: serverTimestamp(),
        });
      } catch (tokenCreateErr) {
        const serverCheck = await safeGetExistingDocFromServer(tokenRef);
        if (serverCheck?.exists()) {
          const serverData = serverCheck.data() as Record<string, unknown> | undefined;
          const cleanUpdate = buildCleanUpdatePayload(
            serverData,
            tokenUpdate,
            ALLOWED_FCM_TOKEN_KEYS,
          );
          await updateDoc(tokenRef, cleanUpdate);
        } else {
          throw tokenCreateErr;
        }
      }
    }

    // Remove previous rotated token document for this browser device if token changed
    try {
      const storageKey = `nexora_last_fcm_token_id_${tokenOwnerUid}`;
      const prevTokenId = window.localStorage.getItem(storageKey);
      if (prevTokenId && prevTokenId !== tokenId) {
        await deleteDoc(doc(db, 'fcm_tokens', prevTokenId)).catch(() => {});
      }
      window.localStorage.setItem(storageKey, tokenId);
    } catch {
      // Ignore storage / cleanup failures
    }

    const diagnostics = await getPushEnvironmentDiagnostics();
    return {
      permission: 'granted',
      fcmToken: token,
      vapidConfigured: true,
      diagnostics,
      message: 'Firebase Cloud Messaging push notifications activated for this device.',
    };
  } catch (saveErr) {
    const errMsg = saveErr instanceof Error ? saveErr.message : String(saveErr);
    logDevWarn('FCM token Firestore save failed', saveErr);
    const diagnostics = await getPushEnvironmentDiagnostics();
    return {
      permission: 'granted',
      fcmToken: token,
      vapidConfigured: true,
      errorCode: 'firestore_save_failed',
      errorDetail: errMsg,
      diagnostics,
      message: `FCM token was generated, but saving it to Firestore failed: ${errMsg}`,
    };
  }
}

function diagnosticsPlatformTag(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const ref = typeof document !== 'undefined' ? document.referrer || '' : '';
  if (ref.startsWith('android-app://')) return 'android_twa';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return 'mobile_web';
  return 'web';
}

export async function refreshPushTokenIfGranted(params: {
  ownerId: string;
  businessId: string;
}): Promise<EnablePushResult | null> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return null;
  if (Notification.permission !== 'granted') return null;
  if (!getResolvedVapidPublicKey()) return null;
  return registerWebPushDevice(params);
}

export async function disablePushTokensForUser(tokens: FcmDeviceToken[]): Promise<void> {
  const active = tokens.filter((t) => t.enabled);
  if (active.length === 0) return;
  const batch = writeBatch(db);
  for (const t of active) {
    batch.update(doc(db, 'fcm_tokens', t.id), {
      enabled: false,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    logDevWarn('Could not disable FCM tokens', error);
  }
}

export async function deletePushToken(tokenId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'fcm_tokens', tokenId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `fcm_tokens/${tokenId}`);
  }
}

export async function removePushToken(tokenId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'fcm_tokens', tokenId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `fcm_tokens/${tokenId}`);
  }
}

export async function subscribeForegroundPushMessages(
  callback: (payload: {
    title: string;
    body: string;
    route: string;
    businessId?: string;
    notificationId?: string;
  }) => void,
): Promise<() => void> {
  const supported = await isMessagingSupported().catch(() => false);
  if (!supported) return () => {};
  try {
    const messaging = getMessaging(getApp());
    return onMessage(messaging, (payload) => {
      const title =
        payload.notification?.title || payload.data?.title || BRANDED_PUSH_TITLE;
      const body =
        payload.notification?.body || payload.data?.body || 'Your daily business report is ready.';
      const businessId = payload.data?.businessId || undefined;
      const notificationId = payload.data?.notificationId || undefined;
      const route = appendBusinessContextToRoute(
        payload.data?.route || '/notifications',
        businessId,
      );
      callback({ title, body, route, businessId, notificationId });
    });
  } catch {
    return () => {};
  }
}

export function showBrowserNotificationSafe(
  title: string,
  body: string,
  route = '/notifications',
  notificationId?: string,
) {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;
  const tag = notificationId ? `nexora_${notificationId}`.slice(0, 120) : `nexora-${route}`.slice(0, 120);
  const icon = '/pwa-192x192.png';
  try {
    const notif = new Notification(title, {
      body,
      icon,
      badge: icon,
      tag,
    });
    notif.onclick = () => {
      window.focus();
      if (window.location.pathname !== route.split('?')[0]) {
        window.history.pushState({}, '', route);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
      notif.close();
    };
  } catch {
    // Some mobile browsers require ServiceWorkerRegistration.showNotification
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.getRegistration().then((reg) => {
        if (reg) {
          void reg.showNotification(title, {
            body,
            icon,
            badge: icon,
            tag,
            data: { route, notificationId: notificationId || '' },
          });
        }
      });
    }
  }
}
