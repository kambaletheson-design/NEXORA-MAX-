import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { getApp } from 'firebase/app';
import { getMessaging, getToken, isSupported as isMessagingSupported, onMessage } from 'firebase/messaging';
import {
  db,
  getResolvedVapidPublicKey,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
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

function clampStr(val: string | undefined | null, maxLen: number): string {
  return (val || '').trim().slice(0, maxLen);
}

function hashTokenShort(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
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
  lastSentDate?: string;
}): Promise<NotificationPreferences> {
  const id = getPreferenceDocId(params.ownerId, params.business.id);
  const ref = doc(db, 'notification_preferences', id);
  const existing = await getDoc(ref);

  const cleanTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(params.preferredTime.trim())
    ? params.preferredTime.trim()
    : DEFAULT_DAILY_NOTIFICATION_TIME;

  const basePayload: Record<string, unknown> = {
    id,
    ownerId: params.ownerId,
    businessId: params.business.id,
    businessName: clampStr(params.business.name, 120) || 'NEXORA Workspace',
    timezone: clampStr(params.business.timezone, 64) || 'UTC',
    language: params.language,
    currency: params.business.currency,
    enabled: Boolean(params.enabled),
    preferredTime: cleanTime,
    pushEnabled: Boolean(params.pushEnabled),
    categories: {
      dailySummary: Boolean(params.categories.dailySummary),
      salesReports: Boolean(params.categories.salesReports),
      lowStock: Boolean(params.categories.lowStock),
      expenseAlerts: Boolean(params.categories.expenseAlerts),
      payments: Boolean(params.categories.payments),
    },
    updatedAt: serverTimestamp(),
  };

  if (params.lastSentDate) {
    basePayload.lastSentDate = params.lastSentDate.slice(0, 16);
  }

  try {
    if (existing.exists()) {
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
      if (params.lastSentDate) {
        updatePayload.lastSentDate = params.lastSentDate.slice(0, 16);
      }
      await updateDoc(ref, updatePayload);
      return {
        ...(existing.data() as NotificationPreferences),
        ...(updatePayload as Partial<NotificationPreferences>),
      };
    } else {
      await setDoc(ref, {
        ...basePayload,
        createdAt: serverTimestamp(),
      });
      return basePayload as unknown as NotificationPreferences;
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
  const timezone = params.business.timezone || 'UTC';
  const metrics = computeDailyBusinessMetrics({
    businessId: params.business.id,
    businessName: params.business.name,
    ownerId: params.ownerId,
    currency: params.business.currency,
    timezone,
    products: params.products,
    sales: params.sales,
    expenses: params.expenses,
    incomes: params.incomes,
    purchases: params.purchases,
    shipments: params.shipments,
    crops: params.crops,
  });

  let aiInsights: DailyBusinessAiInsights = buildFallbackDailyAiInsights(metrics, params.language);
  let model = 'deterministic-ledger-engine';

  try {
    const res = await fetch('/api/notifications/generate-daily', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        language: params.language,
        metrics,
      }),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        aiInsights?: DailyBusinessAiInsights;
        model?: string;
      };
      if (json.aiInsights && json.aiInsights.headline) {
        aiInsights = {
          headline: clampStr(json.aiInsights.headline, 200) || aiInsights.headline,
          dailyInsight: clampStr(json.aiInsights.dailyInsight, 1500) || aiInsights.dailyInsight,
          salesAnalysis: clampStr(json.aiInsights.salesAnalysis, 1500) || aiInsights.salesAnalysis,
          expenseAnalysis: clampStr(json.aiInsights.expenseAnalysis, 1500) || aiInsights.expenseAnalysis,
          stockRecommendations: (json.aiInsights.stockRecommendations || aiInsights.stockRecommendations)
            .slice(0, 10)
            .map((s) => clampStr(s, 300)),
          suggestions: (json.aiInsights.suggestions || aiInsights.suggestions)
            .slice(0, 10)
            .map((s) => clampStr(s, 300)),
        };
      }
      if (json.model) {
        model = clampStr(json.model, 80);
      }
    }
  } catch (err) {
    console.warn('Daily AI insights API fallback:', err);
  }

  const dateCompact = metrics.reportDate.replace(/-/g, '');
  const reportId = `rep_${params.business.id}_${dateCompact}`;
  const reportRef = doc(db, 'daily_business_reports', reportId);
  const existingReport = await getDoc(reportRef);

  const reportPayload: Record<string, unknown> = {
    id: reportId,
    businessId: params.business.id,
    ownerId: params.ownerId,
    reportDate: metrics.reportDate,
    reportPeriod: clampStr(metrics.reportPeriod, 64),
    timezone,
    currency: params.business.currency,
    totalDailySales: metrics.totalDailySales,
    salesCount: metrics.salesCount,
    otherDailyIncome: metrics.otherDailyIncome,
    dailyCogs: metrics.dailyCogs,
    totalDailyExpenses: metrics.totalDailyExpenses,
    expensesCount: metrics.expensesCount,
    dailyProfitOrLoss: metrics.dailyProfitOrLoss,
    previousDaySummary: metrics.previousDaySummary,
    productsSold: metrics.productsSold.slice(0, 50),
    lowStockProducts: metrics.lowStockProducts.slice(0, 50),
    totalRemainingStockUnits: metrics.totalRemainingStockUnits,
    availableStockValue: metrics.availableStockValue,
    productsWithCostCount: metrics.productsWithCostCount,
    hasReliableStockCostData: metrics.hasReliableStockCostData,
    activeProductCount: metrics.activeProductCount,
    outOfStockCount: metrics.outOfStockCount,
    baselineDailyExpenseAvg: metrics.baselineDailyExpenseAvg,
    expenseChangePct: metrics.expenseChangePct,
    outstandingDebts: metrics.outstandingDebts,
    unpaidSalesCount: metrics.unpaidSalesCount,
    debtSummary: {
      ...metrics.debtSummary,
      alerts: metrics.debtSummary.alerts.slice(0, 30),
    },
    stockForecasts: metrics.stockForecasts.slice(0, 50),
    slowMovingProducts: metrics.slowMovingProducts.slice(0, 30),
    stockForecastSummary: metrics.stockForecastSummary,
    importantChanges: metrics.importantChanges.slice(0, 15),
    aiInsights,
    model,
    generationSource: params.source,
    updatedAt: serverTimestamp(),
  };

  try {
    if (existingReport.exists()) {
      await updateDoc(reportRef, reportPayload);
    } else {
      await setDoc(reportRef, {
        ...reportPayload,
        createdAt: serverTimestamp(),
      });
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
    const existingNotif = await getDoc(notifRef);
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
      title: clampStr(cand.title, 180),
      message: clampStr(cand.message, 600),
      route: clampStr(cand.route, 200),
      isRead: existingNotif.exists() ? Boolean(existingNotif.data()?.isRead) : false,
      pushDelivered: existingNotif.exists() ? Boolean(existingNotif.data()?.pushDelivered) : false,
      updatedAt: serverTimestamp(),
    };

    try {
      if (existingNotif.exists()) {
        await updateDoc(notifRef, {
          title: baseNotif.title,
          message: baseNotif.message,
          severity: baseNotif.severity,
          priority: baseNotif.priority,
          reportPeriod: baseNotif.reportPeriod,
          route: baseNotif.route,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(notifRef, {
          ...baseNotif,
          createdAt: serverTimestamp(),
        });
      }
      persistedNotifications.push(baseNotif as unknown as BusinessNotification);
    } catch (error) {
      console.warn(`Skipped notification persistence for ${cand.id}:`, error);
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
      console.warn('FCM Service Worker registration warning:', swErr);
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
      const tokenId = `fcm_${params.ownerId}_${hashTokenShort(token)}`;
      const tokenRef = doc(db, 'fcm_tokens', tokenId);
      const existing = await getDoc(tokenRef);
      const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');

      const payload: Record<string, unknown> = {
        id: tokenId,
        ownerId: params.ownerId,
        businessId: params.businessId,
        token: clampStr(token, 1024),
        platform: isMobile ? 'mobile_web' : 'web',
        userAgent: clampStr(navigator.userAgent || '', 300),
        enabled: true,
        updatedAt: serverTimestamp(),
      };

      if (existing.exists()) {
        await updateDoc(tokenRef, {
          businessId: payload.businessId,
          token: payload.token,
          platform: payload.platform,
          userAgent: payload.userAgent,
          enabled: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(tokenRef, {
          ...payload,
          createdAt: serverTimestamp(),
        });
      }

      return {
        permission: 'granted',
        fcmToken: token,
        vapidConfigured: true,
        message: 'Firebase Cloud Messaging push notifications activated for this device.',
      };
    }
  } catch (err) {
    console.warn('FCM getToken failed, using browser Notification fallback:', err);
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
    console.warn('Could not disable FCM tokens:', error);
  }
}

export async function removePushToken(tokenId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'fcm_tokens', tokenId), {
      enabled: false,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `fcm_tokens/${tokenId}`);
  }
}

export async function subscribeForegroundPushMessages(
  callback: (payload: { title: string; body: string; route: string }) => void,
): Promise<() => void> {
  const supported = await isMessagingSupported().catch(() => false);
  if (!supported) return () => {};
  try {
    const messaging = getMessaging(getApp());
    return onMessage(messaging, (payload) => {
      const title =
        payload.notification?.title || payload.data?.title || 'NEXORA MAX Daily Business Update';
      const body =
        payload.notification?.body || payload.data?.body || 'Your daily business report is ready.';
      const route = payload.data?.route || '/notifications';
      callback({ title, body, route });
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
