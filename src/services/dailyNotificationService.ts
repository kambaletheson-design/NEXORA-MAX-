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
  'USD', 'KES', 'TZS', 'UGX', 'EUR', 'GBP', 'NGN', 'ZAR', 'JPY', 'CNY', 'INR', 'BRL', 'AED', 'SAR', 'CAD', 'AUD', 'CHF', 'MXN',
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
  'lastSentDate', 'createdAt', 'updatedAt',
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
  if (params.lastSentDate) {
    updatePayload.lastSentDate = params.lastSentDate.slice(0, 16);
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

export interface EnablePushResult {
  permission: NotificationPermission | 'unsupported';
  fcmToken: string | null;
  vapidConfigured: boolean;
  message: string;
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
      message: 'Browser notifications are not supported in this environment.',
    };
  }

  const vapidKey = getResolvedVapidPublicKey();

  let permission: NotificationPermission = Notification.permission;
  if (permission === 'denied') {
    return {
      permission: 'denied',
      fcmToken: null,
      vapidConfigured: Boolean(vapidKey),
      message:
        'Browser notifications are blocked for this site. Please enable notifications in your browser site settings.',
    };
  }
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }

  if (permission !== 'granted') {
    return {
      permission,
      fcmToken: null,
      vapidConfigured: Boolean(vapidKey),
      message: 'Notification permission was not granted by the browser.',
    };
  }

  let swRegistration: ServiceWorkerRegistration | undefined;
  if ('serviceWorker' in navigator) {
    try {
      swRegistration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
        scope: '/firebase-cloud-messaging-push-scope',
      });
    } catch (swErr) {
      logDevWarn('FCM Service Worker registration', swErr);
    }
  }

  const messagingSupported = await isMessagingSupported().catch(() => false);
  if (!messagingSupported || !vapidKey) {
    return {
      permission: 'granted',
      fcmToken: null,
      vapidConfigured: Boolean(vapidKey),
      message: vapidKey
        ? 'Permission granted; browser messaging fallback active.'
        : 'Browser notifications enabled.',
    };
  }

  try {
    const messaging = getMessaging(getApp());
    const token = await getToken(messaging, {
      vapidKey,
      ...(swRegistration ? { serviceWorkerRegistration: swRegistration } : {}),
    });

    if (token && token.length >= 10) {
      const tokenOwnerUid = auth.currentUser?.uid || params.ownerId;
      const tokenId = `fcm_${tokenOwnerUid}_${hashTokenShort(token)}`;
      const tokenRef = doc(db, 'fcm_tokens', tokenId);
      const existing = await safeGetExistingDoc(tokenRef);
      const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');

      const payload: Record<string, unknown> = {
        id: tokenId,
        ownerId: tokenOwnerUid,
        businessId: params.businessId,
        token: clampStr(token, 1024),
        platform: isMobile ? 'mobile_web' : 'web',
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

      return {
        permission: 'granted',
        fcmToken: token,
        vapidConfigured: true,
        message: 'Firebase Cloud Messaging push notifications activated for this device.',
      };
    }
  } catch (err) {
    logDevWarn('FCM getToken failed, using browser Notification fallback', err);
  }

  return {
    permission: 'granted',
    fcmToken: null,
    vapidConfigured: Boolean(vapidKey),
    message: 'Browser notification permission granted.',
  };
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

export function showBrowserNotificationSafe(title: string, body: string, route = '/notifications') {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;
  try {
    const notif = new Notification(title, {
      body,
      tag: `nexora-${route}`,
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
          void reg.showNotification(title, { body, data: { route } });
        }
      });
    }
  }
}
