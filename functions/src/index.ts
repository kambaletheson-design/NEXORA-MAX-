import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore, type DocumentData, type DocumentSnapshot } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const PROJECT_ID = 'nexora-max';
const FIRESTORE_DATABASE_ID = 'ai-studio-68bedab8-3aba-4d9e-9578-e9742d015323';
const DEFAULT_TIMEZONE = 'Africa/Dar_es_Salaam';
const BRANDED_PUSH_TITLE = 'NEXORA MAX';

const app = initializeApp({ projectId: PROJECT_ID });
const db = getFirestore(app, FIRESTORE_DATABASE_ID);
const messaging = getMessaging(app);

interface NotificationCategories {
  dailySummary: boolean;
  salesReports: boolean;
  lowStock: boolean;
  expenseAlerts: boolean;
  payments: boolean;
  expiringStock?: boolean;
  salesPerformance?: boolean;
  expenseBudget?: boolean;
  keyActivities?: boolean;
}

interface PrefDoc {
  id: string;
  ownerId: string;
  businessId: string;
  businessName: string;
  timezone: string;
  language: string;
  currency: string;
  enabled: boolean;
  preferredTime: string;
  pushEnabled: boolean;
  categories: NotificationCategories;
  lastSentDate?: string;
  morningEnabled?: boolean;
  morningTime?: string;
  lastMorningSentDate?: string;
  eveningEnabled?: boolean;
  eveningTime?: string;
  lastEveningSentDate?: string;
  quietHours?: {
    enabled?: boolean;
    start?: string;
    end?: string;
  };
  instantEvents?: Record<string, boolean>;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function formatMoneySimple(amount: number, currency: string): string {
  const zeroDec = currency === 'KES' || currency === 'TZS' || currency === 'UGX' || currency === 'JPY';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: zeroDec ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(Number.isFinite(amount) ? amount : 0);
  } catch {
    return `${currency} ${round2(amount)}`;
  }
}

function getDateAndTimeInTz(timezone = DEFAULT_TIMEZONE, now: Date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || DEFAULT_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);

    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    const hRaw = parts.find((p) => p.type === 'hour')?.value;
    const minRaw = parts.find((p) => p.type === 'minute')?.value;

    if (y && m && d && hRaw && minRaw) {
      const hour = Number(hRaw) % 24;
      const minute = Number(minRaw);
      const greetingPeriod = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
      return { isoDate: `${y}-${m}-${d}`, hour, minute, greetingPeriod };
    }
  } catch {
    // Fallback to DEFAULT_TIMEZONE below
  }
  const darTime = new Date(now.getTime() + 3 * 3600 * 1000);
  const hour = darTime.getUTCHours();
  const minute = darTime.getUTCMinutes();
  const y = darTime.getUTCFullYear();
  const m = String(darTime.getUTCMonth() + 1).padStart(2, '0');
  const d = String(darTime.getUTCDate()).padStart(2, '0');
  return {
    isoDate: `${y}-${m}-${d}`,
    hour,
    minute,
    greetingPeriod: hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening',
  };
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const dt = new Date(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getMondayWeekStartIso(isoDate: string): string {
  const dt = new Date(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate.slice(0, 10);
  const dow = dt.getUTCDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return dt.toISOString().slice(0, 10);
}

const DEFAULT_DAILY_NOTIFICATION_TIME = '07:00';
const DEFAULT_EVENING_NOTIFICATION_TIME = '19:00';

function parseHHMMMinutes(val: unknown, fallback: string): number {
  const clean = typeof val === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(val.trim())
    ? val.trim()
    : fallback;
  const [h, m] = clean.split(':').map(Number);
  return h * 60 + m;
}

function isQuietHoursActiveFn(
  now: Date,
  timezone: string,
  quietHours?: { enabled?: boolean; start?: string; end?: string } | null,
): boolean {
  if (!quietHours || !quietHours.enabled) return false;
  const startMin = parseHHMMMinutes(quietHours.start, '22:00');
  const endMin = parseHHMMMinutes(quietHours.end, '06:00');
  if (startMin === endMin) return false;
  const { hour, minute } = getDateAndTimeInTz(timezone, now);
  const mins = hour * 60 + minute;
  return startMin < endMin ? mins >= startMin && mins < endMin : mins >= startMin || mins < endMin;
}

function isSlotDueNow(params: {
  enabled?: boolean;
  targetTime?: string;
  defaultTime: string;
  timezone?: string;
  lastSentDate?: string;
  now: Date;
}): { due: boolean; dateKey: string } {
  const { isoDate, hour, minute } = getDateAndTimeInTz(params.timezone || DEFAULT_TIMEZONE, params.now);
  if (params.enabled === false) return { due: false, dateKey: isoDate };
  if (params.lastSentDate && params.lastSentDate.slice(0, 10) >= isoDate) {
    return { due: false, dateKey: isoDate };
  }
  const targetMin = parseHHMMMinutes(params.targetTime, params.defaultTime);
  return { due: hour * 60 + minute >= targetMin, dateKey: isoDate };
}

function diffDaysIso(earlierIso: string, laterIso: string): number {
  const a = new Date(`${earlierIso.slice(0, 10)}T12:00:00Z`).getTime();
  const b = new Date(`${laterIso.slice(0, 10)}T12:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function isIsoDateLike(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value.trim());
}

function normalizeLang(lang: unknown): 'sw' | 'en' | 'fr' {
  if (lang === 'en' || lang === 'fr' || lang === 'sw') return lang;
  return 'sw';
}

function isCategoryEnabledFn(
  category: string,
  categories?: Partial<NotificationCategories> | null,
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
      return categories.payments !== false;
    case 'key_activity':
    case 'shipment_update':
      return categories.keyActivities !== false;
    default:
      return true;
  }
}

function resolvePushCategoryPrefix(category: string, lang: 'sw' | 'en' | 'fr'): string {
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
    default:
      return '🔵 AI:';
  }
}

function appendBusinessContextToRoute(route: string, businessId?: string): string {
  const cleanRoute = (route || '').trim() || '/notifications';
  const normalized = cleanRoute.startsWith('/') ? cleanRoute : `/${cleanRoute}`;
  if (!businessId) return normalized;
  if (normalized.includes('businessId=')) return normalized;
  const sep = normalized.includes('?') ? '&' : '?';
  return `${normalized}${sep}businessId=${encodeURIComponent(businessId)}`;
}

function formatDebtPushBodyFn(params: {
  daysRemaining: number;
  remainingBalance: number;
  currency: string;
  counterpartyName: string;
  language: 'sw' | 'en' | 'fr';
}): string {
  const amt = formatMoneySimple(params.remainingBalance, params.currency || 'TZS');
  if (params.language === 'sw') {
    if (params.daysRemaining < 0) return 'Deni lako limechelewa. Fungua NEXORA MAX kuona maelezo.';
    if (params.daysRemaining === 0) return 'Leo ni siku ya kulipa deni lako.';
    if (params.daysRemaining === 1) return 'Kesho ni siku ya mwisho ya kulipa deni lako.';
    if (params.daysRemaining <= 3) return 'Tahadhari: Siku 3 zimebaki kabla ya tarehe ya kulipa deni.';
    return `Ukumbusho: Deni lako la ${amt} linatakiwa kulipwa ndani ya siku 7.`;
  }
  if (params.language === 'fr') {
    if (params.daysRemaining < 0) return 'Votre dette est en retard. Ouvrez NEXORA MAX pour voir les détails.';
    if (params.daysRemaining === 0) return `Aujourd'hui est la date d'échéance de votre dette (${amt}).`;
    if (params.daysRemaining === 1) return `Demain est le dernier jour pour régler votre dette (${amt}).`;
    if (params.daysRemaining <= 3) return `Alerte : Il reste 3 jours avant l'échéance de la dette (${amt}).`;
    return `Rappel : Votre dette de ${amt} (${params.counterpartyName}) doit être réglée sous 7 jours.`;
  }
  if (params.daysRemaining < 0) return 'Your debt is overdue. Open NEXORA MAX to view details.';
  if (params.daysRemaining === 0) return `Today is the due date for your debt (${amt}).`;
  if (params.daysRemaining === 1) return `Tomorrow is the final due date for your debt (${amt}).`;
  if (params.daysRemaining <= 3) return `Alert: 3 days remaining before debt due date (${amt}).`;
  return `Reminder: Your debt of ${amt} (${params.counterpartyName}) is due within 7 days.`;
}

function isDueNow(pref: PrefDoc, now: Date): { due: boolean; reportDate: string; greetingPeriod: string } {
  const tz = pref.timezone || DEFAULT_TIMEZONE;
  const { isoDate, hour, minute, greetingPeriod } = getDateAndTimeInTz(tz, now);
  if (!pref.enabled) return { due: false, reportDate: isoDate, greetingPeriod };
  if (pref.lastSentDate && pref.lastSentDate.slice(0, 10) >= isoDate) {
    return { due: false, reportDate: isoDate, greetingPeriod };
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((pref.preferredTime || DEFAULT_DAILY_NOTIFICATION_TIME).trim());
  const targetH = match ? Number(match[1]) : 7;
  const targetM = match ? Number(match[2]) : 0;
  const due = hour * 60 + minute >= targetH * 60 + targetM;
  return { due, reportDate: isoDate, greetingPeriod };
}

async function generateAiInsightsServer(metrics: Record<string, unknown>, language: string) {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
  ];
  const keys: string[] = [];
  for (const c of candidates) {
    const cleaned = (c || '').trim().replace(/^['"]|['"]$/g, '');
    if (cleaned && cleaned !== 'MY_GEMINI_API_KEY' && cleaned !== 'YOUR_GEMINI_API_KEY' && !keys.includes(cleaned)) {
      keys.push(cleaned);
    }
  }
  if (keys.length === 0) return null;

  const tryClient = async (apiKey: string, vertexai: boolean, model: string) => {
    const ai = new GoogleGenAI({
      apiKey,
      ...(vertexai ? { vertexai: true } : {}),
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const isPrimary = model === 'gemini-4-hydrogen';
    const requestPromise = ai.models.generateContent({
      model,
      contents: `Analyze this daily business report JSON strictly and respond in language code "${language}":\n${JSON.stringify(metrics)}`,
      config: {
        systemInstruction:
          'You are the NEXORA MAX AI Business Assistant. NEVER invent, estimate, or alter any transaction, customer, debt, inventory item, or stock forecast figure not present in the JSON metrics. If hasReliableDailyCostData === false or dailyProfitOrLoss === null, DO NOT invent or quote a profit figure; state plainly that product cost prices are missing. If dataSufficiency === "insufficient_history", explicitly state that historical sales data is insufficient rather than inventing days left or restock quantities. When verified records exist, reference today vs previousDaySummary, debtSummary overdue/due-today follow-ups, stockForecasts restock quantities & slowMovingProducts, and rising expenses. Even if sales and expenses are 0, NEVER say unavailable; warmly explain that the business is at an early stage (e.g. "Biashara yako iko mwanzoni, hivi ndivyo vya kufanya..." in Swahili) and provide practical first-step recommendations.',
        ...(isPrimary ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headline: { type: Type.STRING },
            dailyInsight: { type: Type.STRING },
            salesAnalysis: { type: Type.STRING },
            expenseAnalysis: { type: Type.STRING },
            stockRecommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
            suggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: [
            'headline',
            'dailyInsight',
            'salesAnalysis',
            'expenseAnalysis',
            'stockRecommendations',
            'suggestions',
          ],
        },
      },
    });
    const response = await Promise.race([
      requestPromise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Gemini timeout (${model})`)), 15_000),
      ),
    ]);
    const raw = (response.text || '').trim();
    return raw ? JSON.parse(raw) : null;
  };

  const modelsToTry = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
  for (const apiKey of keys) {
    const preferVertex = apiKey.startsWith('AQ.');
    for (const model of modelsToTry) {
      try {
        const result = await tryClient(apiKey, preferVertex, model);
        if (result) return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message.slice(0, 180) : 'unknown_error';
        console.warn(`[NEXORA Functions AI] attempt failed model=${model} vertex=${preferVertex}: ${msg}`);
        if (preferVertex) {
          try {
            const devResult = await tryClient(apiKey, false, model);
            if (devResult) return devResult;
          } catch (devErr) {
            const devMsg = devErr instanceof Error ? devErr.message.slice(0, 180) : 'unknown_error';
            console.warn(`[NEXORA Functions AI] fallback dev failed model=${model}: ${devMsg}`);
          }
        }
      }
    }
  }

  return null;
}

async function sendPushToOwner(params: {
  ownerId: string;
  businessId: string;
  businessName: string;
  category: string;
  rawBody: string;
  route: string;
  notificationId: string;
  language: 'sw' | 'en' | 'fr';
}): Promise<boolean> {
  const tokensSnap = await db
    .collection('fcm_tokens')
    .where('ownerId', '==', params.ownerId)
    .where('enabled', '==', true)
    .get();

  const tokenDocs = tokensSnap.docs
    .map((d) => ({ id: d.id, token: String(d.data().token || '') }))
    .filter((t) => t.token.length >= 10);

  if (tokenDocs.length === 0) return false;

  const prefix = resolvePushCategoryPrefix(params.category, params.language);
  const bizTag = params.businessName ? `[${params.businessName}] ` : '';
  const body = /^(🔴|🟠|🟡|🟢|🔵)\s/.test(params.rawBody)
    ? `${bizTag}${params.rawBody}`
    : `${prefix} ${bizTag}${params.rawBody}`;
  const route = appendBusinessContextToRoute(params.route, params.businessId);
  const tag = `nexora_${params.notificationId}`.slice(0, 120);

  let response = await messaging.sendEachForMulticast({
    tokens: tokenDocs.map((t) => t.token),
    notification: { title: BRANDED_PUSH_TITLE, body },
    data: {
      title: BRANDED_PUSH_TITLE,
      body,
      route,
      notificationId: params.notificationId,
      businessId: params.businessId,
      businessName: params.businessName,
      category: params.category,
      icon: '/pwa-192x192.png',
    },
    android: {
      priority: 'high',
      ttl: 86400 * 1000,
    },
    webpush: {
      headers: {
        Urgency: 'high',
        TTL: '86400',
      },
      notification: {
        title: BRANDED_PUSH_TITLE,
        body,
        icon: '/pwa-192x192.png',
        tag,
      },
      fcmOptions: { link: route },
    },
  });

  const retryTokenDocs: typeof tokenDocs = [];
  const invalidTokenIds: string[] = [];
  response.responses.forEach((resp, idx) => {
    if (!resp.success) {
      const code = String(resp.error?.code || '').toLowerCase();
      if (
        code.includes('registration-token-not-registered') ||
        code.includes('invalid-registration-token') ||
        code.includes('mismatch-sender-id') ||
        code.includes('invalid-argument')
      ) {
        invalidTokenIds.push(tokenDocs[idx].id);
      } else if (
        code.includes('internal-error') ||
        code.includes('unavailable') ||
        code.includes('quota-exceeded')
      ) {
        retryTokenDocs.push(tokenDocs[idx]);
      }
    }
  });

  if (retryTokenDocs.length > 0) {
    await new Promise((r) => setTimeout(r, 500));
    const retryResp = await messaging.sendEachForMulticast({
      tokens: retryTokenDocs.map((t) => t.token),
      notification: { title: BRANDED_PUSH_TITLE, body },
      data: {
        title: BRANDED_PUSH_TITLE,
        body,
        route,
        notificationId: params.notificationId,
        businessId: params.businessId,
        businessName: params.businessName,
        category: params.category,
        icon: '/pwa-192x192.png',
      },
      android: {
        priority: 'high',
        ttl: 86400 * 1000,
      },
      webpush: {
        headers: {
          Urgency: 'high',
          TTL: '86400',
        },
        notification: {
          title: BRANDED_PUSH_TITLE,
          body,
          icon: '/pwa-192x192.png',
          tag,
        },
        fcmOptions: { link: route },
      },
    });
    if (retryResp.successCount > 0) {
      response = {
        ...response,
        successCount: response.successCount + retryResp.successCount,
        failureCount: Math.max(0, response.failureCount - retryResp.successCount),
      };
    }
  }

  if (invalidTokenIds.length > 0) {
    const batch = db.batch();
    invalidTokenIds.forEach((id) => {
      batch.delete(db.collection('fcm_tokens').doc(id));
    });
    await batch.commit();
  }

  const logId = `dlog_${params.notificationId.slice(0, 64)}_${Date.now()}`;
  await db.collection('notification_delivery_logs').doc(logId).set({
    id: logId,
    ownerId: params.ownerId,
    businessId: params.businessId,
    notificationId: params.notificationId,
    category: params.category,
    title: BRANDED_PUSH_TITLE,
    body: body.slice(0, 500),
    route,
    totalTargets: tokenDocs.length,
    successCount: response.successCount,
    prunedCount: invalidTokenIds.length,
    failedCount: response.failureCount,
    status:
      response.successCount > 0
        ? response.failureCount > 0
          ? 'partial'
          : 'sent'
        : 'failed',
    createdAt: FieldValue.serverTimestamp(),
  });

  return response.successCount > 0;
}

export const scheduledDailyBusinessNotifications = onSchedule(
  {
    schedule: 'every 15 minutes',
    timeZone: DEFAULT_TIMEZONE,
    memory: '512MiB',
  },
  async () => {
    const now = new Date();
    const prefsSnap = await db
      .collection('notification_preferences')
      .where('enabled', '==', true)
      .get();

    for (const prefDoc of prefsSnap.docs) {
      const pref = prefDoc.data() as PrefDoc;
      if (!pref.ownerId || !pref.businessId) continue;

      // Skip suspended accounts
      const userSnap = await db.collection('users').doc(pref.ownerId).get();
      if (userSnap.exists && userSnap.data()?.accountStatus === 'suspended') {
        continue;
      }

      const scheduleState = isDueNow(pref, now);
      const morningSlot = isSlotDueNow({
        enabled: pref.morningEnabled !== false,
        targetTime: pref.morningTime,
        defaultTime: DEFAULT_DAILY_NOTIFICATION_TIME,
        timezone: pref.timezone || DEFAULT_TIMEZONE,
        lastSentDate: pref.lastMorningSentDate,
        now,
      });
      const eveningSlot = isSlotDueNow({
        enabled: pref.eveningEnabled !== false,
        targetTime: pref.eveningTime,
        defaultTime: DEFAULT_EVENING_NOTIFICATION_TIME,
        timezone: pref.timezone || DEFAULT_TIMEZONE,
        lastSentDate: pref.lastEveningSentDate,
        now,
      });
      if (!scheduleState.due && !morningSlot.due && !eveningSlot.due) continue;

      const bizSnap = await db.collection('businesses').doc(pref.businessId).get();
      if (!bizSnap.exists || bizSnap.data()?.ownerId !== pref.ownerId) {
        continue;
      }
      const bizData = bizSnap.data()!;
      const currency = String(bizData.currency || pref.currency || 'TZS');
      const timezone = String(bizData.timezone || pref.timezone || DEFAULT_TIMEZONE);
      const language = normalizeLang(bizData.language || pref.language);
      const reportDate = morningSlot.dateKey || scheduleState.reportDate;
      const previousDayDate = addDaysIso(reportDate, -1);
      const reportPeriod = `${reportDate} (vs ${previousDayDate})`;
      const quietNow = isQuietHoursActiveFn(now, timezone, pref.quietHours);

      // Prevent duplicate report generation on same local date while still running due morning/evening slots
      const dateCompact = reportDate.replace(/-/g, '');
      const reportId = `rep_${pref.businessId}_${dateCompact}`;
      const existingReportSnap = await db.collection('daily_business_reports').doc(reportId).get();
      const skipDailyReportBuild =
        !scheduleState.due ||
        (existingReportSnap.exists && Boolean(pref.lastSentDate && pref.lastSentDate.slice(0, 10) === reportDate));
      if (skipDailyReportBuild && !(morningSlot.due && !quietNow) && !(eveningSlot.due && !quietNow)) {
        continue;
      }

      // Query strictly this owner's & business's real Firestore records (including subcollection sales + debts)
      const [
        productsSnap,
        subSalesSnap,
        topSalesSnap,
        expensesSnap,
        incomesSnap,
        purchasesSnap,
        debtsSnap,
        debtPaymentsSnap,
        stockMovementsSnap,
        weeklyReportsSnap,
      ] = await Promise.all([
        db.collection('products').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
        db.collection('businesses').doc(pref.businessId).collection('sales').get(),
        db.collection('sales').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
        db.collection('expenses').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
        db.collection('incomes').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
        db.collection('purchases').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
        db.collection('debts').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
        db.collection('debt_payments').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
        db.collection('stock_movements').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
        db.collection('weekly_business_reports').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
      ]);

      const products = productsSnap.docs.map((d) => ({ ...d.data(), id: String(d.data().id || d.id) }));
      const salesMap = new Map<string, DocumentData>();
      for (const d of topSalesSnap.docs) {
        const rec = { ...d.data(), id: String(d.data().id || d.id) };
        salesMap.set(rec.id, rec);
      }
      for (const d of subSalesSnap.docs) {
        const rec = { ...d.data(), id: String(d.data().id || d.id) };
        salesMap.set(rec.id, rec);
      }
      const sales = Array.from(salesMap.values());
      const expenses = expensesSnap.docs.map((d) => ({ ...d.data(), id: String(d.data().id || d.id) }));
      const incomes = incomesSnap.docs.map((d) => ({ ...d.data(), id: String(d.data().id || d.id) }));
      const purchases = purchasesSnap.docs.map((d) => ({ ...d.data(), id: String(d.data().id || d.id) }));
      const debts = debtsSnap.docs.map((d) => ({ ...d.data(), id: String(d.data().id || d.id) }));
      const debtPayments = debtPaymentsSnap.docs.map((d) => ({ ...d.data(), id: String(d.data().id || d.id) }));
      const stockMovements = stockMovementsSnap.docs.map((d) => ({ ...d.data(), id: String(d.data().id || d.id) }));
      const existingWeeklyByStart = new Map<string, DocumentData>();
      for (const d of weeklyReportsSnap.docs) {
        const wd = d.data();
        if (wd.status === 'closed' && typeof wd.weekStartDate === 'string') {
          existingWeeklyByStart.set(wd.weekStartDate, wd);
        }
      }

      const dailySales = sales.filter((s) => String(s.saleDate || '').slice(0, 10) === reportDate);
      const dailyExpenses = expenses.filter((e) => String(e.expenseDate || '').slice(0, 10) === reportDate);
      const dailyIncomes = incomes.filter((i) => String(i.incomeDate || '').slice(0, 10) === reportDate);

      const totalDailySales = round2(dailySales.reduce((a, s) => a + Number(s.totalAmount || 0), 0));
      const otherDailyIncome = round2(dailyIncomes.reduce((a, i) => a + Number(i.amount || 0), 0));
      const hasReliableDailyCostData =
        dailySales.length === 0 || dailySales.every((s) => Number(s.totalCost || 0) > 0);
      const dailyCogs = hasReliableDailyCostData
        ? round2(dailySales.reduce((a, s) => a + Number(s.totalCost || 0), 0))
        : null;
      const totalDailyExpenses = round2(dailyExpenses.reduce((a, e) => a + Number(e.amount || 0), 0));
      const dailyProfitOrLoss =
        dailyCogs !== null
          ? round2(totalDailySales + otherDailyIncome - dailyCogs - totalDailyExpenses)
          : null;

      const prevSales = sales.filter((s) => String(s.saleDate || '').slice(0, 10) === previousDayDate);
      const prevExpenses = expenses.filter((e) => String(e.expenseDate || '').slice(0, 10) === previousDayDate);
      const prevIncomes = incomes.filter((i) => String(i.incomeDate || '').slice(0, 10) === previousDayDate);
      const prevTotalSales = round2(prevSales.reduce((a, s) => a + Number(s.totalAmount || 0), 0));
      const prevOtherIncome = round2(prevIncomes.reduce((a, i) => a + Number(i.amount || 0), 0));
      const hasReliablePrevCostData =
        prevSales.length === 0 || prevSales.every((s) => Number(s.totalCost || 0) > 0);
      const prevCogs = hasReliablePrevCostData
        ? round2(prevSales.reduce((a, s) => a + Number(s.totalCost || 0), 0))
        : null;
      const prevTotalExpenses = round2(prevExpenses.reduce((a, e) => a + Number(e.amount || 0), 0));
      const prevProfitOrLoss =
        prevCogs !== null
          ? round2(prevTotalSales + prevOtherIncome - prevCogs - prevTotalExpenses)
          : null;

      const previousDaySummary = {
        reportDate: previousDayDate,
        totalSales: prevTotalSales,
        salesCount: prevSales.length,
        otherIncome: prevOtherIncome,
        cogs: prevCogs,
        totalExpenses: prevTotalExpenses,
        expensesCount: prevExpenses.length,
        profitOrLoss: prevProfitOrLoss,
        salesDelta: round2(totalDailySales - prevTotalSales),
        salesChangePct:
          prevTotalSales > 0 ? round2(((totalDailySales - prevTotalSales) / prevTotalSales) * 100) : null,
        expensesDelta: round2(totalDailyExpenses - prevTotalExpenses),
        expensesChangePct:
          prevTotalExpenses > 0 ? round2(((totalDailyExpenses - prevTotalExpenses) / prevTotalExpenses) * 100) : null,
        profitDelta:
          dailyProfitOrLoss !== null && prevProfitOrLoss !== null
            ? round2(dailyProfitOrLoss - prevProfitOrLoss)
            : null,
      };

      const activeProducts = products.filter((p) => p.status !== 'archived');
      const productById = new Map(activeProducts.map((p) => [String(p.id), p]));

      const soldMap = new Map<string, { productId: string; name: string; sku: string; unitsSold: number; revenue: number; remainingStock: number; unit: string }>();
      for (const s of dailySales) {
        const items = Array.isArray(s.items) ? s.items : [];
        for (const item of items) {
          const pid = String(item.productId || '');
          const prod = productById.get(pid);
          const prev = soldMap.get(pid);
          if (prev) {
            prev.unitsSold = round2(prev.unitsSold + Number(item.quantity || 0));
            prev.revenue = round2(prev.revenue + Number(item.lineTotal || 0));
          } else {
            soldMap.set(pid, {
              productId: pid,
              name: String(item.productName || prod?.name || 'Item').slice(0, 140),
              sku: String(item.sku || prod?.sku || 'SKU').slice(0, 64),
              unitsSold: round2(Number(item.quantity || 0)),
              revenue: round2(Number(item.lineTotal || 0)),
              remainingStock: round2(Number(prod?.quantity ?? 0)),
              unit: String(prod?.unit || 'pcs').slice(0, 32),
            });
          }
        }
      }

      const productsSold = Array.from(soldMap.values()).slice(0, 50);
      const lowStockProducts = activeProducts
        .filter((p) => Number(p.quantity || 0) <= Number(p.minStockLevel || 0))
        .slice(0, 50)
        .map((p) => ({
          productId: String(p.id),
          name: String(p.name).slice(0, 140),
          sku: String(p.sku).slice(0, 64),
          quantity: round2(Number(p.quantity || 0)),
          minStockLevel: round2(Number(p.minStockLevel || 0)),
          unit: String(p.unit || 'pcs').slice(0, 32),
        }));

      const outOfStockCount = activeProducts.filter((p) => Number(p.quantity || 0) <= 0).length;
      const totalRemainingStockUnits = round2(
        activeProducts.reduce((a, p) => a + Math.max(0, Number(p.quantity || 0)), 0),
      );

      let productsWithCostCount = 0;
      let computedStockValue = 0;
      for (const p of activeProducts) {
        const q = Math.max(0, Number(p.quantity || 0));
        const c = typeof p.costPrice === 'number' && Number.isFinite(p.costPrice) ? p.costPrice : 0;
        if (c > 0) {
          productsWithCostCount += 1;
          computedStockValue += q * c;
        }
      }
      const hasReliableStockCostData = productsWithCostCount > 0;
      const availableStockValue = hasReliableStockCostData ? round2(computedStockValue) : null;

      // Smart Stock Forecasting (30-day lookback, honest insufficient history)
      const lookback30Start = addDaysIso(reportDate, -29);
      const salesUpToReport = sales.filter((s) => {
        const d = String(s.saleDate || '').slice(0, 10);
        return isIsoDateLike(d) && d <= reportDate;
      });
      const sales30d = salesUpToReport.filter((s) => String(s.saleDate || '').slice(0, 10) >= lookback30Start);
      let earliestSaleDate: string | null = null;
      for (const s of salesUpToReport) {
        const d = String(s.saleDate || '').slice(0, 10);
        if (!earliestSaleDate || d < earliestSaleDate) earliestSaleDate = d;
      }
      const workspaceHistoryDays = earliestSaleDate ? diffDaysIso(earliestSaleDate, reportDate) + 1 : 0;
      const hasSufficientHistoryForSlowMovers = workspaceHistoryDays >= 14 && sales30d.length >= 5;

      const velMap = new Map<string, { units30d: number; dates30d: Set<string>; earliest30d: string | null; lastSoldDate: string | null }>();
      for (const s of salesUpToReport) {
        const saleD = String(s.saleDate || '').slice(0, 10);
        const in30d = saleD >= lookback30Start;
        const items = Array.isArray(s.items) ? s.items : [];
        for (const item of items) {
          const pid = String(item.productId || '');
          const qty = Math.max(0, Number(item.quantity || 0));
          if (!pid || qty <= 0) continue;
          let acc = velMap.get(pid);
          if (!acc) {
            acc = { units30d: 0, dates30d: new Set(), earliest30d: null, lastSoldDate: null };
            velMap.set(pid, acc);
          }
          if (!acc.lastSoldDate || saleD > acc.lastSoldDate) acc.lastSoldDate = saleD;
          if (in30d) {
            acc.units30d = round2(acc.units30d + qty);
            acc.dates30d.add(saleD);
            if (!acc.earliest30d || saleD < acc.earliest30d) acc.earliest30d = saleD;
          }
        }
      }

      const rawForecastRows = activeProducts.map((p) => {
        const pid = String(p.id);
        const qty = round2(Math.max(0, Number(p.quantity || 0)));
        const minLvl = round2(Math.max(0, Number(p.minStockLevel || 0)));
        const acc = velMap.get(pid);
        const unitsSold30d = acc?.units30d ?? 0;
        const activeSaleDays30d = acc?.dates30d.size ?? 0;
        const lastSoldDate = acc?.lastSoldDate ?? null;
        const dataSufficiency = activeSaleDays30d >= 2 && unitsSold30d > 0 ? 'sufficient' : 'insufficient_history';
        let avgDailyUnitsSold: number | null = null;
        let estimatedDaysRemaining: number | null = null;
        let suggestedRestockQty: number | null = null;

        if (dataSufficiency === 'sufficient' && acc?.earliest30d) {
          const spanDays = Math.max(7, Math.min(30, diffDaysIso(acc.earliest30d, reportDate) + 1));
          avgDailyUnitsSold = round2(unitsSold30d / spanDays);
          if (avgDailyUnitsSold > 0) {
            estimatedDaysRemaining = qty <= 0 ? 0 : round2(qty / avgDailyUnitsSold);
            const targetCoverUnits = Math.max(Math.ceil(avgDailyUnitsSold * 14), Math.ceil(minLvl * 1.5));
            suggestedRestockQty = qty <= 0 || qty <= minLvl || estimatedDaysRemaining <= 14
              ? Math.max(0, Math.ceil(targetCoverUnits - qty))
              : 0;
          }
        }
        return { p, pid, qty, minLvl, unitsSold30d, activeSaleDays30d, avgDailyUnitsSold, estimatedDaysRemaining, suggestedRestockQty, dataSufficiency, lastSoldDate };
      });

      const activeVelocities = rawForecastRows
        .map((r) => r.avgDailyUnitsSold)
        .filter((v): v is number => v !== null && v > 0)
        .sort((a, b) => a - b);
      const medianVelocity = activeVelocities.length > 0 ? activeVelocities[Math.floor(activeVelocities.length / 2)] : 0;

      const stockForecastAll = rawForecastRows.map((row) => {
        const unit = String(row.p.unit || 'pcs').slice(0, 32);
        const isOut = row.qty <= 0;
        const isLow = row.qty > 0 && row.qty <= row.minLvl;
        const isRunningSoon = !isOut && row.estimatedDaysRemaining !== null && row.estimatedDaysRemaining <= 7;
        const isApproaching =
          !isOut &&
          !isLow &&
          ((row.minLvl > 0 && row.qty <= row.minLvl * 1.35) ||
            (row.estimatedDaysRemaining !== null && row.estimatedDaysRemaining <= 10));
        const isSlow =
          hasSufficientHistoryForSlowMovers &&
          row.qty > 0 &&
          (row.unitsSold30d === 0 || (row.avgDailyUnitsSold !== null && medianVelocity > 0 && row.avgDailyUnitsSold < medianVelocity * 0.25));

        const status = isOut
          ? 'out_of_stock'
          : isRunningSoon
            ? 'running_out_soon'
            : isLow
              ? 'low_stock'
              : isApproaching
                ? 'approaching_low'
                : isSlow
                  ? 'slow_moving'
                  : 'healthy';
        const priority: 'high' | 'medium' | 'low' =
          isOut || (row.estimatedDaysRemaining !== null && row.estimatedDaysRemaining <= 3)
            ? 'high'
            : isLow || isRunningSoon || isApproaching || isSlow
              ? 'medium'
              : 'low';

        let note = '';
        if (isOut) {
          note =
            row.dataSufficiency === 'sufficient' && row.suggestedRestockQty
              ? `Out of stock. Historical demand suggests restocking ${row.suggestedRestockQty} ${unit}.`
              : 'Out of stock. Insufficient historical sales data to forecast restock quantity.';
        } else if (isRunningSoon && row.estimatedDaysRemaining !== null) {
          note = `Estimated ~${row.estimatedDaysRemaining} day(s) of stock left at ${row.avgDailyUnitsSold} ${unit}/day.`;
        } else if (isLow || isApproaching) {
          note =
            row.dataSufficiency === 'sufficient' && row.estimatedDaysRemaining !== null
              ? `Near minimum threshold (${row.qty}/${row.minLvl} ${unit}), ~${row.estimatedDaysRemaining} day(s) remaining.`
              : `At or approaching minimum threshold (${row.qty}/${row.minLvl} ${unit}). Insufficient sales history for days-left forecast.`;
        } else if (isSlow) {
          note = `Unusually slow turnover (${row.unitsSold30d} ${unit} in 30 days). Consider reviewing pricing or promotions.`;
        } else if (row.dataSufficiency === 'insufficient_history') {
          note = 'Insufficient historical sales data (fewer than 2 sale days in last 30 days) for demand forecasting.';
        } else {
          note = `Healthy stock (~${row.estimatedDaysRemaining} day(s) cover at ${row.avgDailyUnitsSold} ${unit}/day).`;
        }

        return {
          productId: row.pid,
          name: String(row.p.name).slice(0, 140),
          sku: String(row.p.sku).slice(0, 64),
          unit,
          currentStock: row.qty,
          minStockLevel: row.minLvl,
          unitsSold30d: row.unitsSold30d,
          activeSaleDays30d: row.activeSaleDays30d,
          avgDailyUnitsSold: row.avgDailyUnitsSold,
          estimatedDaysRemaining: row.estimatedDaysRemaining,
          suggestedRestockQty: row.suggestedRestockQty,
          dataSufficiency: row.dataSufficiency,
          status,
          isApproachingLow: isLow || isApproaching,
          isRunningOutSoon: isRunningSoon,
          isSlowMoving: isSlow,
          lastSoldDate: row.lastSoldDate,
          priority,
          note,
          route: '/inventory',
        };
      });

      const prioRank: Record<string, number> = { high: 0, medium: 1, low: 2 };
      const stockForecasts = [...stockForecastAll]
        .sort((a, b) => prioRank[a.priority] - prioRank[b.priority] || (a.estimatedDaysRemaining ?? 9999) - (b.estimatedDaysRemaining ?? 9999))
        .slice(0, 50);
      const slowMovingProducts = stockForecastAll.filter((f) => f.isSlowMoving).slice(0, 30);
      const stockForecastSummary = {
        sufficientHistoryProductsCount: stockForecastAll.filter((f) => f.dataSufficiency === 'sufficient').length,
        insufficientHistoryProductsCount: stockForecastAll.filter((f) => f.dataSufficiency === 'insufficient_history').length,
        approachingLowCount: stockForecastAll.filter((f) => f.isApproachingLow).length,
        runningOutSoonCount: stockForecastAll.filter((f) => f.isRunningOutSoon).length,
        slowMovingCount: slowMovingProducts.length,
        hasSufficientHistoryForSlowMovers,
      };

      const lookbackStart = addDaysIso(reportDate, -14);
      const priorExpenses = expenses.filter((e) => {
        const d = String(e.expenseDate || '').slice(0, 10);
        return d >= lookbackStart && d < reportDate;
      });
      const distinctPriorDays = new Set(priorExpenses.map((e) => String(e.expenseDate || '').slice(0, 10)));
      const priorTotal = priorExpenses.reduce((a, e) => a + Number(e.amount || 0), 0);
      const baselineDailyExpenseAvg =
        distinctPriorDays.size > 0 ? round2(priorTotal / distinctPriorDays.size) : 0;
      const expenseChangePct =
        baselineDailyExpenseAvg > 0 && totalDailyExpenses > 0
          ? round2(((totalDailyExpenses - baselineDailyExpenseAvg) / baselineDailyExpenseAvg) * 100)
          : 0;

      // Debt Alerts Analysis
      const unpaidSales = sales.filter((s) => Number(s.balanceDue || 0) > 0);
      const outstandingDebts = round2(unpaidSales.reduce((a, s) => a + Number(s.balanceDue || 0), 0));
      const unpaidPurchasesCount = purchases.filter((p) => p.paymentStatus === 'unpaid').length;

      let overdueCount = 0;
      let overdueAmount = 0;
      let dueTodayCount = 0;
      let dueTodayAmount = 0;
      let approachingCount = 0;
      let approachingAmount = 0;
      let noDueDateCount = 0;
      let noDueDateAmount = 0;

      const debtAlertsAll = unpaidSales.map((s) => {
        const amountDue = round2(Number(s.balanceDue || 0));
        const saleDate = String(s.saleDate || reportDate).slice(0, 10);
        const cleanDueDate = isIsoDateLike(s.dueDate) ? s.dueDate.trim().slice(0, 10) : null;
        const custName = String(s.customerName || 'Customer').slice(0, 120);
        const inv = String(s.invoiceNumber || '');
        let status: 'overdue' | 'due_today' | 'approaching' | 'no_due_date' = 'no_due_date';
        let daysDelta = 0;
        let priority: 'high' | 'medium' | 'low' = 'low';
        let recommendedAction = '';

        if (cleanDueDate) {
          daysDelta = diffDaysIso(cleanDueDate, reportDate);
          if (daysDelta > 0) {
            status = 'overdue';
            priority = 'high';
            overdueCount += 1;
            overdueAmount = round2(overdueAmount + amountDue);
            recommendedAction = `Follow up immediately with ${custName} — invoice ${inv} is ${daysDelta} day(s) overdue.`;
          } else if (daysDelta === 0) {
            status = 'due_today';
            priority = 'high';
            dueTodayCount += 1;
            dueTodayAmount = round2(dueTodayAmount + amountDue);
            recommendedAction = `Send a payment reminder to ${custName} today for invoice ${inv}.`;
          } else {
            status = 'approaching';
            priority = daysDelta >= -7 ? 'medium' : 'low';
            approachingCount += 1;
            approachingAmount = round2(approachingAmount + amountDue);
            recommendedAction = `Prepare reminder for ${custName}; due on ${cleanDueDate} (${Math.abs(daysDelta)} day(s) left).`;
          }
        } else {
          const ageDays = Math.max(0, diffDaysIso(saleDate, reportDate));
          status = 'no_due_date';
          daysDelta = ageDays;
          priority = ageDays >= 14 ? 'medium' : 'low';
          noDueDateCount += 1;
          noDueDateAmount = round2(noDueDateAmount + amountDue);
          recommendedAction = `Confirm repayment date with ${custName} for invoice ${inv} (no due date set).`;
        }

        return {
          saleId: String(s.id || ''),
          invoiceNumber: inv,
          customerName: custName,
          ...(s.customerPhone ? { customerPhone: String(s.customerPhone) } : {}),
          amountDue,
          saleDate,
          dueDate: cleanDueDate,
          status,
          daysDelta,
          priority,
          recommendedAction,
          route: '/reports?section=debts',
        };
      });

      debtAlertsAll.sort((a, b) => prioRank[a.priority] - prioRank[b.priority] || b.amountDue - a.amountDue);
      const debtSummary = {
        totalOutstandingDebt: outstandingDebts,
        openInvoicesCount: unpaidSales.length,
        overdueCount,
        overdueAmount,
        dueTodayCount,
        dueTodayAmount,
        approachingCount,
        approachingAmount,
        noDueDateCount,
        noDueDateAmount,
        alerts: debtAlertsAll.slice(0, 30),
      };

      const importantChanges: string[] = [];
      if (overdueCount > 0) {
        importantChanges.push(`${overdueCount} overdue customer debt(s) totaling ${formatMoneySimple(overdueAmount, currency)} require follow-up.`);
      }
      if (dueTodayCount > 0) {
        importantChanges.push(`${dueTodayCount} customer invoice(s) totaling ${formatMoneySimple(dueTodayAmount, currency)} are due today.`);
      }
      if (outOfStockCount > 0) importantChanges.push(`${outOfStockCount} product(s) are out of stock.`);
      if (stockForecastSummary.runningOutSoonCount > 0) {
        importantChanges.push(`${stockForecastSummary.runningOutSoonCount} product(s) are forecast to run out within 7 days.`);
      }
      if (lowStockProducts.length > outOfStockCount) {
        importantChanges.push(`${lowStockProducts.length - outOfStockCount} product(s) are running low.`);
      }
      if (slowMovingProducts.length > 0) {
        importantChanges.push(`${slowMovingProducts.length} product(s) show unusually slow sales over the last 30 days.`);
      }
      if (expenseChangePct >= 20 && totalDailyExpenses > 0) {
        importantChanges.push(`Daily expenses increased by ${expenseChangePct}% vs recent daily average.`);
      }
      if (unpaidSales.length > 0 && overdueCount === 0 && dueTodayCount === 0) {
        importantChanges.push(`${unpaidSales.length} customer invoice(s) total ${formatMoneySimple(outstandingDebts, currency)} due.`);
      }
      if (importantChanges.length === 0) {
        importantChanges.push(`Operations steady with no stockouts or expense spikes on ${reportDate}.`);
      }

      const metricsSummary = {
        businessName: String(bizData.name || pref.businessName),
        reportDate,
        reportPeriod,
        currency,
        totalDailySales,
        salesCount: dailySales.length,
        totalDailyExpenses,
        expensesCount: dailyExpenses.length,
        dailyProfitOrLoss,
        previousDaySummary,
        productsSold,
        lowStockProducts,
        totalRemainingStockUnits,
        availableStockValue,
        productsWithCostCount,
        activeProductCount: activeProducts.length,
        expenseChangePct,
        outstandingDebts,
        debtSummary,
        stockForecasts: stockForecasts.slice(0, 15),
        slowMovingProducts: slowMovingProducts.slice(0, 10),
        importantChanges,
      };

      const aiGenerated = await generateAiInsightsServer(metricsSummary, language);
      const salesStr = formatMoneySimple(totalDailySales, currency);
      const expStr = formatMoneySimple(totalDailyExpenses, currency);
      const profitStr =
        dailyProfitOrLoss !== null
          ? formatMoneySimple(dailyProfitOrLoss, currency)
          : 'Unavailable (missing cost price)';
      const prevSalesStr = formatMoneySimple(prevTotalSales, currency);

      const aiInsights = aiGenerated || {
        headline: `Daily Business Report · ${metricsSummary.businessName} (${reportDate})`,
        dailyInsight: `Sales: ${salesStr} (${dailySales.length} invoices; prev day ${prevSalesStr}), Expenses: ${expStr}, Net Profit/Loss: ${profitStr}.`,
        salesAnalysis:
          productsSold.length > 0
            ? `Top sold today: ${productsSold[0].name} (${productsSold[0].unitsSold} ${productsSold[0].unit}).`
            : `No product sales recorded yet on ${reportDate}.`,
        expenseAnalysis:
          expenseChangePct >= 20
            ? `Expenses increased by ${expenseChangePct}% above recent daily average.`
            : `Logged expenses total ${expStr}.`,
        stockRecommendations:
          lowStockProducts.length > 0
            ? lowStockProducts.slice(0, 4).map((p) => `Restock ${p.name}: ${p.quantity} ${p.unit} remaining.`)
            : [`All ${activeProducts.length} active products are healthy.`],
        suggestions: importantChanges.slice(0, 3),
      };

      await db.collection('daily_business_reports').doc(reportId).set({
        id: reportId,
        businessId: pref.businessId,
        ownerId: pref.ownerId,
        reportDate,
        reportPeriod,
        timezone,
        currency,
        totalDailySales,
        salesCount: dailySales.length,
        otherDailyIncome,
        dailyCogs,
        totalDailyExpenses,
        expensesCount: dailyExpenses.length,
        dailyProfitOrLoss,
        hasReliableDailyCostData,
        previousDaySummary,
        productsSold,
        lowStockProducts,
        totalRemainingStockUnits,
        availableStockValue,
        productsWithCostCount,
        hasReliableStockCostData,
        activeProductCount: activeProducts.length,
        outOfStockCount,
        baselineDailyExpenseAvg,
        expenseChangePct,
        outstandingDebts,
        unpaidSalesCount: unpaidSales.length,
        debtSummary,
        stockForecasts,
        slowMovingProducts,
        stockForecastSummary,
        importantChanges: importantChanges.slice(0, 15),
        aiInsights,
        model: aiGenerated ? 'gemini-4-hydrogen' : 'deterministic-ledger-engine',
        generationSource: 'scheduled_cloud_function',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      const cats = pref.categories || {
        dailySummary: true,
        salesReports: true,
        lowStock: true,
        expenseAlerts: true,
        payments: true,
      };
      const notifPrefix = `notif_${pref.businessId}_${dateCompact}`;
      const notificationsToCreate: Array<{
        id: string;
        category: string;
        severity: string;
        priority: 'high' | 'medium' | 'low';
        title: string;
        message: string;
        route: string;
      }> = [];

      if (cats.dailySummary) {
        const prio: 'high' | 'medium' | 'low' =
          dailyProfitOrLoss !== null &&
          dailyProfitOrLoss < 0 &&
          (totalDailyExpenses > 0 || (dailyCogs ?? 0) > 0)
            ? prevProfitOrLoss !== null && prevProfitOrLoss < 0
              ? 'high'
              : 'medium'
            : 'low';
        notificationsToCreate.push({
          id: `${notifPrefix}_daily_summary`,
          category: 'daily_summary',
          severity: prio === 'high' ? 'critical' : prio === 'medium' ? 'warning' : 'info',
          priority: prio,
          title:
            scheduleState.greetingPeriod === 'morning'
              ? 'Good morning! Here is your business update.'
              : 'Your daily business report is available.',
          message: `${metricsSummary.businessName}: Sales ${salesStr} (prev ${prevSalesStr}), Expenses ${expStr}, Net Profit/Loss ${profitStr}.`,
          route: `/notifications?report=${reportId}`,
        });
      }
      if (cats.salesReports) {
        notificationsToCreate.push({
          id: `${notifPrefix}_sales_report`,
          category: 'sales_report',
          severity: 'info',
          priority: 'low',
          title: 'Your daily sales report is ready.',
          message: `${dailySales.length} invoice(s) totaling ${salesStr}.`,
          route: `/notifications?report=${reportId}`,
        });
      }
      if (cats.lowStock && lowStockProducts.length > 0) {
        const prio: 'high' | 'medium' = outOfStockCount > 0 ? 'high' : 'medium';
        notificationsToCreate.push({
          id: `${notifPrefix}_low_stock`,
          category: 'low_stock',
          severity: prio === 'high' ? 'critical' : 'warning',
          priority: prio,
          title: 'Your stock is running low.',
          message: `${lowStockProducts.length} product(s) are at or below minimum stock levels.`,
          route: '/inventory',
        });
      }
      const forecastHighlights = stockForecasts.filter(
        (f) => f.status === 'running_out_soon' || f.status === 'approaching_low' || f.status === 'slow_moving',
      );
      if (cats.lowStock && forecastHighlights.length > 0) {
        const runningSoon = forecastHighlights.filter((f) => f.status === 'running_out_soon');
        const prio: 'high' | 'medium' = runningSoon.length > 0 ? 'high' : 'medium';
        notificationsToCreate.push({
          id: `${notifPrefix}_stock_forecast`,
          category: 'stock_forecast',
          severity: prio === 'high' ? 'critical' : 'warning',
          priority: prio,
          title: 'Smart stock forecast & demand alert.',
          message: `${runningSoon.length} likely to run out soon; ${slowMovingProducts.length} slow-moving product(s).`,
          route: '/inventory',
        });
      }
      if (cats.expenseAlerts && expenseChangePct >= 20 && totalDailyExpenses > 0) {
        const prio: 'high' | 'medium' = expenseChangePct >= 50 ? 'high' : 'medium';
        notificationsToCreate.push({
          id: `${notifPrefix}_expense_alert`,
          category: 'expense_alert',
          severity: prio === 'high' ? 'critical' : 'warning',
          priority: prio,
          title: 'Your business expenses have increased.',
          message: `Today's expenses (${expStr}) are ${expenseChangePct}% above recent daily average.`,
          route: '/expenses',
        });
      }
      if (cats.payments && (unpaidSales.length > 0 || unpaidPurchasesCount > 0)) {
        const hasUrgent = overdueCount > 0 || dueTodayCount > 0;
        const prio: 'high' | 'medium' = hasUrgent ? 'high' : 'medium';
        notificationsToCreate.push({
          id: `${notifPrefix}_payment_alert`,
          category: 'payment_alert',
          severity: prio === 'high' ? 'critical' : 'warning',
          priority: prio,
          title: hasUrgent ? 'Urgent Debt Alert: Overdue & Due Today Balances.' : 'Pending payments & invoices update.',
          message: `${unpaidSales.length} customer invoice(s) due (${formatMoneySimple(outstandingDebts, currency)}).`,
          route: '/reports?section=debts',
        });
      }

      // Automated Debt Reminders (7d, 3d, 1d, 0d, overdue) + Paid Debt Auto-Resolution
      for (const debt of debts) {
        const debtId = String(debt.id || '');
        if (!debtId) continue;
        const origAmt = Number(debt.originalAmount || 0);
        const paidAmt = Number(debt.amountPaid || 0);
        const remaining = round2(Math.max(0, origAmt - paidAmt));
        const reminderDocId = `smart_${pref.businessId}_debt_rem_${debtId.toLowerCase().replace(/[^a-z0-9_-]+/g, '_')}`;

        if (remaining <= 0 || debt.status === 'paid') {
          const existingRem = await db.collection('business_notifications').doc(reminderDocId).get();
          if (existingRem.exists && existingRem.data()?.status === 'active') {
            await existingRem.ref.update({
              status: 'resolved',
              isRead: true,
              resolvedAtIso: now.toISOString(),
              resolvedBy: 'system_auto',
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
          continue;
        }

        if (!isIsoDateLike(debt.dueDate) || !isCategoryEnabledFn('customer_debt', cats)) continue;
        const dueYmd = String(debt.dueDate).slice(0, 10);
        const daysRemaining = diffDaysIso(reportDate, dueYmd);
        if (daysRemaining > 7) continue;

        const urgencyTag =
          daysRemaining < 0
            ? 'overdue'
            : daysRemaining === 0
              ? 'due_today'
              : daysRemaining === 1
                ? 'due_1_day'
                : daysRemaining <= 3
                  ? 'due_3_days'
                  : 'due_7_days';
        const debtCur = String(debt.currency || currency || 'TZS');
        const counterparty = String(debt.counterpartyName || 'Customer');
        const pushMsg = formatDebtPushBodyFn({
          daysRemaining,
          remainingBalance: remaining,
          currency: debtCur,
          counterpartyName: counterparty,
          language,
        });
        const sev = daysRemaining <= 0 ? 'critical' : daysRemaining <= 3 ? 'warning' : 'upcoming';
        const prio: 'high' | 'medium' = daysRemaining <= 0 ? 'high' : 'medium';
        const fp = `debt_rem:${debtId}:${urgencyTag}:${remaining}:${dueYmd}`;
        const remRef = db.collection('business_notifications').doc(reminderDocId);
        const remSnap = await remRef.get();
        const prevFp = remSnap.exists ? String(remSnap.data()?.fingerprint || '') : '';
        if (!remSnap.exists || prevFp !== fp || remSnap.data()?.status === 'resolved') {
          await remRef.set(
            {
              id: reminderDocId,
              ownerId: pref.ownerId,
              businessId: pref.businessId,
              businessName: metricsSummary.businessName,
              reportId: `smart_${pref.businessId}_${reportDate}`,
              reportDate,
              reportPeriod,
              category: debt.debtType === 'customer' ? 'customer_debt' : 'upcoming_payment',
              severity: sev,
              priority: prio,
              status: 'active',
              relatedEntityType: 'debt',
              relatedEntityId: debtId,
              metricValue: remaining,
              currency: debtCur,
              dueDate: dueYmd,
              fingerprint: fp,
              title: `${counterparty} · ${formatMoneySimple(remaining, debtCur)}`,
              message: pushMsg.slice(0, 600),
              route: `/debts?highlight=${encodeURIComponent(debtId)}&businessId=${encodeURIComponent(pref.businessId)}`,
              isRead: false,
              pushDelivered: false,
              createdAt: remSnap.exists && remSnap.data()?.createdAt ? remSnap.data()!.createdAt : FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
        }
      }

      for (const notif of notificationsToCreate) {
        const notifRef = db.collection('business_notifications').doc(notif.id);
        const existingNotifSnap = await notifRef.get();
        if (existingNotifSnap.exists) {
          continue;
        }
        await notifRef.set({
          id: notif.id,
          ownerId: pref.ownerId,
          businessId: pref.businessId,
          businessName: metricsSummary.businessName,
          reportId,
          reportDate,
          reportPeriod,
          category: notif.category,
          severity: notif.severity,
          priority: notif.priority,
          status: 'active',
          title: notif.title.slice(0, 180),
          message: notif.message.slice(0, 600),
          route: appendBusinessContextToRoute(notif.route, pref.businessId),
          isRead: false,
          pushDelivered: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      // Automatic Monday–Sunday Weekly Closing (Africa/Dar_es_Salaam, never modifying permanent business records)
      const weeklyTz = timezone && timezone !== 'UTC' ? timezone : DEFAULT_TIMEZONE;
      const weeklyTodayKey = getDateAndTimeInTz(weeklyTz, now).isoDate;
      const currentWeekStart = getMondayWeekStartIso(weeklyTodayKey);
      const candidateActivityDates: string[] = [];
      for (const s of sales) {
        const d = String(s.saleDate || '').slice(0, 10);
        if (isIsoDateLike(d) && d < currentWeekStart) candidateActivityDates.push(d);
      }
      for (const e of expenses) {
        const d = String(e.expenseDate || '').slice(0, 10);
        if (isIsoDateLike(d) && d < currentWeekStart) candidateActivityDates.push(d);
      }
      for (const inc of incomes) {
        const d = String(inc.incomeDate || '').slice(0, 10);
        if (isIsoDateLike(d) && d < currentWeekStart) candidateActivityDates.push(d);
      }
      for (const pur of purchases) {
        const d = String(pur.purchaseDate || '').slice(0, 10);
        if (isIsoDateLike(d) && d < currentWeekStart) candidateActivityDates.push(d);
      }
      for (const dp of debtPayments) {
        const d = String(dp.paymentDate || '').slice(0, 10);
        if (isIsoDateLike(d) && d < currentWeekStart) candidateActivityDates.push(d);
      }
      if (candidateActivityDates.length > 0) {
        candidateActivityDates.sort();
        const prevWeekStart = addDaysIso(currentWeekStart, -7);
        const earliestStart = getMondayWeekStartIso(candidateActivityDates[0]);
        const floorStart = addDaysIso(prevWeekStart, -21);
        let cursorWeek = earliestStart > floorStart ? earliestStart : floorStart;

        const openCustomerDebts = debts.filter(
          (d) => d.debtType === 'customer' && d.status !== 'paid' && Number(d.remainingBalance || 0) > 0,
        );
        const openBusinessDebts = debts.filter(
          (d) => d.debtType === 'business' && d.status !== 'paid' && Number(d.remainingBalance || 0) > 0,
        );
        const linkedSaleDebtIds = new Set(openCustomerDebts.map((d) => String(d.saleId || '')).filter(Boolean));
        const linkedPurchaseIds = new Set(openBusinessDebts.map((d) => String(d.saleId || '')).filter(Boolean));
        const unlinkedUnpaidSalesAmt = round2(
          sales
            .filter((s) => Number(s.balanceDue || 0) > 0 && !linkedSaleDebtIds.has(String(s.id || '')))
            .reduce((a, s) => a + Number(s.balanceDue || 0), 0),
        );
        const unlinkedUnpaidPurAmt = round2(
          purchases
            .filter((p) => p.paymentStatus === 'unpaid' && !linkedPurchaseIds.has(String(p.id || '')))
            .reduce((a, p) => a + Number(p.totalCost || 0), 0),
        );
        const snapshotCustDebts = round2(
          openCustomerDebts.reduce((a, d) => a + Number(d.remainingBalance || 0), 0) + unlinkedUnpaidSalesAmt,
        );
        const snapshotSupDebts = round2(
          openBusinessDebts.reduce((a, d) => a + Number(d.remainingBalance || 0), 0) + unlinkedUnpaidPurAmt,
        );

        let guard = 0;
        while (cursorWeek <= prevWeekStart && guard < 12) {
          if (!existingWeeklyByStart.has(cursorWeek)) {
            const wEnd = addDaysIso(cursorWeek, 6);
            const wSales = sales.filter((s) => {
              const k = String(s.saleDate || '').slice(0, 10);
              return k >= cursorWeek && k <= wEnd;
            });
            const wExpenses = expenses.filter((e) => {
              const k = String(e.expenseDate || '').slice(0, 10);
              return k >= cursorWeek && k <= wEnd;
            });
            const wIncomes = incomes.filter((i) => {
              const k = String(i.incomeDate || '').slice(0, 10);
              return k >= cursorWeek && k <= wEnd;
            });
            const wPurchases = purchases.filter((p) => {
              const k = String(p.purchaseDate || '').slice(0, 10);
              return k >= cursorWeek && k <= wEnd;
            });
            const wCustPay = debtPayments.filter((dp) => {
              const k = String(dp.paymentDate || '').slice(0, 10);
              return dp.debtType === 'customer' && k >= cursorWeek && k <= wEnd;
            });
            const wSupPay = debtPayments.filter((dp) => {
              const k = String(dp.paymentDate || '').slice(0, 10);
              return dp.debtType === 'business' && k >= cursorWeek && k <= wEnd;
            });

            const wTotalSales = round2(wSales.reduce((a, s) => a + Number(s.totalAmount || 0), 0));
            const wOtherIncome = round2(wIncomes.reduce((a, i) => a + Number(i.amount || 0), 0));
            const wCogs = round2(wSales.reduce((a, s) => a + Number(s.totalCost || 0), 0));
            const wTotalExpenses = round2(wExpenses.reduce((a, e) => a + Number(e.amount || 0), 0));
            const wGrossProfit = round2(wTotalSales - wCogs);
            const wNetProfit = round2(wGrossProfit + wOtherIncome - wTotalExpenses);
            const wMarginPct = wTotalSales > 0 ? Math.round((wNetProfit / wTotalSales) * 1000) / 10 : 0;

            const wExpenseByCat: Record<string, number> = {};
            for (const exp of wExpenses) {
              const c = String(exp.category || 'other');
              wExpenseByCat[c] = round2((wExpenseByCat[c] || 0) + Number(exp.amount || 0));
            }

            const wProdMap = new Map<string, { productId: string; productName: string; sku: string; unit: string; unitsSold: number; revenue: number; cogs: number; remainingStock: number }>();
            const wDailyMap = new Map<string, number>();
            let wUnitsSold = 0;
            for (const s of wSales) {
              const sk = String(s.saleDate || '').slice(0, 10);
              wDailyMap.set(sk, round2((wDailyMap.get(sk) || 0) + Number(s.totalAmount || 0)));
              const items = Array.isArray(s.items) ? s.items : [];
              for (const it of items) {
                const pid = String(it.productId || it.productName || 'item');
                const q = Math.max(0, Number(it.quantity || 0));
                const rev = Math.max(0, Number(it.lineTotal || 0));
                const prod = productById.get(pid);
                const uc = Number(it.costPrice || prod?.costPrice || 0);
                wUnitsSold += q;
                const ex = wProdMap.get(pid);
                if (ex) {
                  ex.unitsSold = round2(ex.unitsSold + q);
                  ex.revenue = round2(ex.revenue + rev);
                  ex.cogs = round2(ex.cogs + uc * q);
                } else {
                  wProdMap.set(pid, {
                    productId: pid,
                    productName: String(it.productName || prod?.name || 'Item'),
                    sku: String(prod?.sku || it.sku || ''),
                    unit: String(prod?.unit || 'pcs'),
                    unitsSold: q,
                    revenue: round2(rev),
                    cogs: round2(uc * q),
                    remainingStock: round2(Number(prod?.quantity || 0)),
                  });
                }
              }
            }
            const wProductsSold = Array.from(wProdMap.values())
              .sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue)
              .slice(0, 40);

            let bestDayDate: string | null = null;
            let bestDaySales = 0;
            for (const [dk, dv] of wDailyMap.entries()) {
              if (dv > bestDaySales) {
                bestDaySales = dv;
                bestDayDate = dk;
              }
            }

            const wPaymentsReceived = round2(wCustPay.reduce((a, p) => a + Number(p.amountPaid || 0), 0));
            const wSupplierPayments = round2(wSupPay.reduce((a, p) => a + Number(p.amountPaid || 0), 0));
            const wUnitsPurchased = wPurchases.reduce((a, p) => a + Math.max(0, Number(p.quantity || 0)), 0);

            const wDocId = `wrep_${pref.businessId}_${cursorWeek.replace(/-/g, '')}`;
            const prevDoc = existingWeeklyByStart.get(addDaysIso(cursorWeek, -7));
            const prevWeekComparison = prevDoc
              ? {
                  previousWeekStartDate: String(prevDoc.weekStartDate),
                  previousWeekEndDate: String(prevDoc.weekEndDate),
                  salesDelta: round2(wTotalSales - Number(prevDoc.totalSales || 0)),
                  salesChangePct:
                    Number(prevDoc.totalSales || 0) > 0
                      ? Math.round(((wTotalSales - Number(prevDoc.totalSales || 0)) / Number(prevDoc.totalSales || 0)) * 1000) / 10
                      : wTotalSales > 0
                        ? 100
                        : 0,
                  expensesDelta: round2(wTotalExpenses - Number(prevDoc.totalExpenses || 0)),
                  expensesChangePct:
                    Number(prevDoc.totalExpenses || 0) > 0
                      ? Math.round(((wTotalExpenses - Number(prevDoc.totalExpenses || 0)) / Number(prevDoc.totalExpenses || 0)) * 1000) / 10
                      : wTotalExpenses > 0
                        ? 100
                        : 0,
                  netProfitDelta: round2(wNetProfit - Number(prevDoc.netProfit || 0)),
                  netProfitChangePct:
                    Number(prevDoc.netProfit || 0) !== 0
                      ? Math.round(((wNetProfit - Number(prevDoc.netProfit || 0)) / Math.abs(Number(prevDoc.netProfit || 0))) * 1000) / 10
                      : wNetProfit > 0
                        ? 100
                        : 0,
                  salesCountDelta: wSales.length - Number(prevDoc.salesCount || 0),
                  paymentsReceivedDelta: round2(wPaymentsReceived - Number(prevDoc.paymentsReceived || 0)),
                }
              : undefined;

            const weeklyPayload = {
              id: wDocId,
              businessId: pref.businessId,
              ownerId: pref.ownerId,
              businessName: metricsSummary.businessName,
              timezone: weeklyTz,
              currency,
              weekStartDate: cursorWeek,
              weekEndDate: wEnd,
              weekStartIso: `${cursorWeek}T00:00:00`,
              weekEndIso: `${wEnd}T23:59:59`,
              status: 'closed',
              generationSource: 'scheduled_cloud_function',
              totalSales: wTotalSales,
              salesCount: wSales.length,
              otherIncome: wOtherIncome,
              cogs: wCogs,
              totalExpenses: wTotalExpenses,
              expensesCount: wExpenses.length,
              expenseByCategory: wExpenseByCat,
              grossProfit: wGrossProfit,
              netProfit: wNetProfit,
              profitMarginPct: wMarginPct,
              productsSold: wProductsSold,
              outstandingCustomerDebts: snapshotCustDebts,
              unpaidCustomerDebtsCount: openCustomerDebts.length,
              supplierDebts: snapshotSupDebts,
              unpaidSupplierDebtsCount: openBusinessDebts.length,
              paymentsReceived: wPaymentsReceived,
              paymentsReceivedCount: wCustPay.length,
              supplierPaymentsMade: wSupplierPayments,
              inventoryMovements: {
                unitsSoldInWeek: wUnitsSold,
                unitsPurchasedInWeek: wUnitsPurchased,
                stockAdjustmentsAdded: 0,
                stockAdjustmentsRemoved: 0,
                movementsCount: stockMovements.length,
                closingStockUnits: totalRemainingStockUnits,
                stockCostValue: availableStockValue ?? 0,
                stockRetailValue: round2(
                  activeProducts.reduce(
                    (a, p) => a + Math.max(0, Number(p.quantity || 0)) * Math.max(0, Number(p.sellingPrice || 0)),
                    0,
                  ),
                ),
                lowStockCount: lowStockProducts.length,
                outOfStockCount,
              },
              businessStats: {
                averageOrderValue: wSales.length > 0 ? round2(wTotalSales / wSales.length) : 0,
                collectionRatePct:
                  wTotalSales > 0 ? Math.min(100, Math.round((wPaymentsReceived / wTotalSales) * 1000) / 10) : 0,
                topSellingProduct: wProductsSold[0]?.productName || null,
                topSellingUnits: wProductsSold[0]?.unitsSold || 0,
                bestDayDate,
                bestDaySales: round2(bestDaySales),
                activeSaleDays: wDailyMap.size,
              },
              ...(prevWeekComparison ? { previousWeekComparison: prevWeekComparison } : {}),
              txFingerprint: `cf_${cursorWeek}_${wTotalSales}_${wSales.length}_${wTotalExpenses}`,
              syncRevision: 1,
              closedAtIso: now.toISOString(),
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            };
            await db.collection('weekly_business_reports').doc(wDocId).set(weeklyPayload, { merge: true });
            existingWeeklyByStart.set(cursorWeek, weeklyPayload);

            const weeklyNotifId = `notif_${pref.businessId}_weekly_${cursorWeek.replace(/-/g, '')}`;
            const wNotifRef = db.collection('business_notifications').doc(weeklyNotifId);
            const wNotifSnap = await wNotifRef.get();
            if (!wNotifSnap.exists) {
              await wNotifRef.set({
                id: weeklyNotifId,
                ownerId: pref.ownerId,
                businessId: pref.businessId,
                businessName: metricsSummary.businessName,
                reportId: wDocId,
                reportDate,
                reportPeriod: `${cursorWeek} – ${wEnd}`,
                category: 'business_report',
                severity: wNetProfit < 0 ? 'warning' : 'info',
                priority: wNetProfit < 0 ? 'medium' : 'low',
                status: 'active',
                title:
                  language === 'sw'
                    ? `Ripoti ya Wiki Imefungwa (${cursorWeek} – ${wEnd})`
                    : language === 'fr'
                      ? `Rapport hebdomadaire clôturé (${cursorWeek} – ${wEnd})`
                      : `Weekly Report Closed (${cursorWeek} – ${wEnd})`,
                message:
                  language === 'sw'
                    ? `${metricsSummary.businessName}: Mauzo ${formatMoneySimple(wTotalSales, currency)}, Matumizi ${formatMoneySimple(wTotalExpenses, currency)}, Faida ${formatMoneySimple(wNetProfit, currency)}.`
                    : language === 'fr'
                      ? `${metricsSummary.businessName} : Ventes ${formatMoneySimple(wTotalSales, currency)}, Dépenses ${formatMoneySimple(wTotalExpenses, currency)}, Bénéfice net ${formatMoneySimple(wNetProfit, currency)}.`
                      : `${metricsSummary.businessName}: Sales ${formatMoneySimple(wTotalSales, currency)}, Expenses ${formatMoneySimple(wTotalExpenses, currency)}, Net Profit ${formatMoneySimple(wNetProfit, currency)}.`,
                route: appendBusinessContextToRoute('/reports?section=weekly', pref.businessId),
                isRead: false,
                pushDelivered: false,
                createdAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp(),
              });
            }
          }
          cursorWeek = addDaysIso(cursorWeek, 7);
          guard += 1;
        }
      }

      const slotUpdates: Record<string, unknown> = {
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (!skipDailyReportBuild) {
        slotUpdates.lastSentDate = reportDate;
      }

      const bizDisplayName = metricsSummary.businessName;
      // Separate Morning (07:00 local) Briefing — authentic Firestore totals only
      if (morningSlot.due && !quietNow && cats.dailySummary !== false) {
        const morningId = `notif_${pref.businessId}_morning_${dateCompact}`;
        const mRef = db.collection('business_notifications').doc(morningId);
        if (!(await mRef.get()).exists) {
          const prevSalesStrM =
            sales.length === 0
              ? language === 'sw' ? 'hakuna rekodi bado' : language === 'fr' ? 'aucune donnée' : 'no records yet'
              : `${formatMoneySimple(prevTotalSales, currency)} (${prevSales.length})`;
          const mMsg =
            language === 'sw'
              ? `Habari za asubuhi! Karibu NEXORAMAX. Huu hapa muhtasari wa biashara yako (${bizDisplayName}). Mauzo ya jana (${previousDayDate}): ${prevSalesStrM}. Madeni: ${formatMoneySimple(outstandingDebts, currency)}. Bidhaa chache: ${lowStockProducts.length}.`
              : language === 'fr'
                ? `Bonjour ! Voici le briefing de ${bizDisplayName}. Ventes d'hier (${previousDayDate}) : ${prevSalesStrM}. Créances : ${formatMoneySimple(outstandingDebts, currency)}. Stock faible : ${lowStockProducts.length}.`
                : `Good morning! Here is your ${bizDisplayName} briefing. Yesterday's sales (${previousDayDate}): ${prevSalesStrM}. Outstanding debts: ${formatMoneySimple(outstandingDebts, currency)}. Low stock: ${lowStockProducts.length}.`;
          await mRef.set({
            id: morningId,
            ownerId: pref.ownerId,
            businessId: pref.businessId,
            businessName: bizDisplayName,
            reportId,
            reportDate,
            reportPeriod: `morning:${reportDate}`,
            category: 'daily_summary',
            severity: overdueCount > 0 || outOfStockCount > 0 ? 'warning' : 'info',
            priority: overdueCount > 0 || outOfStockCount > 0 ? 'high' : 'low',
            status: 'active',
            title:
              language === 'sw'
                ? `Muhtasari wa Asubuhi · ${bizDisplayName} (${reportDate})`
                : language === 'fr'
                  ? `Briefing du matin · ${bizDisplayName} (${reportDate})`
                  : `Morning Briefing · ${bizDisplayName} (${reportDate})`,
            message: mMsg.slice(0, 600),
            route: appendBusinessContextToRoute(`/notifications?slot=morning&date=${encodeURIComponent(reportDate)}`, pref.businessId),
            fingerprint: `morning:${pref.businessId}:${reportDate}`,
            isRead: false,
            pushDelivered: false,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        slotUpdates.lastMorningSentDate = reportDate;
      }

      // Separate Evening (19:00 local) Summary — profit ONLY when verified cost data exists
      if (eveningSlot.due && !quietNow && cats.dailySummary !== false) {
        const eveningId = `notif_${pref.businessId}_evening_${dateCompact}`;
        const eRef = db.collection('business_notifications').doc(eveningId);
        if (!(await eRef.get()).exists) {
          const eSalesStr = sales.length === 0 ? (language === 'sw' ? 'hakuna rekodi' : 'no records') : `${salesStr} (${dailySales.length})`;
          const eExpStr = expenses.length === 0 ? (language === 'sw' ? 'hakuna rekodi' : 'no records') : `${expStr} (${dailyExpenses.length})`;
          const eProfitBit =
            hasReliableDailyCostData && dailyProfitOrLoss !== null
              ? language === 'sw'
                ? ` Faida halisi: ${formatMoneySimple(dailyProfitOrLoss, currency)}.`
                : language === 'fr'
                  ? ` Bénéfice net : ${formatMoneySimple(dailyProfitOrLoss, currency)}.`
                  : ` Net profit: ${formatMoneySimple(dailyProfitOrLoss, currency)}.`
              : '';
          const eDebtPaidToday = round2(
            debtPayments
              .filter((p) => String(p.paymentDate || '').slice(0, 10) === reportDate && p.debtType === 'customer')
              .reduce((a, p) => a + Number(p.amountPaid || 0), 0),
          );
          const eMsg =
            language === 'sw'
              ? `Habari za jioni! Huu hapa muhtasari wa biashara yako leo (${bizDisplayName}, ${reportDate}). Mauzo: ${eSalesStr}. Matumizi: ${eExpStr}.${eProfitBit}${eDebtPaidToday > 0 ? ` Madeni yaliyolipwa: ${formatMoneySimple(eDebtPaidToday, currency)}.` : ''} Bidhaa chache: ${lowStockProducts.length}.`
              : language === 'fr'
                ? `Bonsoir ! Voici le résumé de ${bizDisplayName} aujourd'hui (${reportDate}). Ventes : ${eSalesStr}. Dépenses : ${eExpStr}.${eProfitBit}${eDebtPaidToday > 0 ? ` Recouvrements : ${formatMoneySimple(eDebtPaidToday, currency)}.` : ''} Stock faible : ${lowStockProducts.length}.`
                : `Good evening! Here is your ${bizDisplayName} summary for ${reportDate}. Sales: ${eSalesStr}. Expenses: ${eExpStr}.${eProfitBit}${eDebtPaidToday > 0 ? ` Debt payments received: ${formatMoneySimple(eDebtPaidToday, currency)}.` : ''} Low stock: ${lowStockProducts.length}.`;
          await eRef.set({
            id: eveningId,
            ownerId: pref.ownerId,
            businessId: pref.businessId,
            businessName: bizDisplayName,
            reportId,
            reportDate,
            reportPeriod: `evening:${reportDate}`,
            category: 'daily_summary',
            severity: hasReliableDailyCostData && dailyProfitOrLoss !== null && dailyProfitOrLoss < 0 ? 'warning' : 'info',
            priority: hasReliableDailyCostData && dailyProfitOrLoss !== null && dailyProfitOrLoss < 0 ? 'medium' : 'low',
            status: 'active',
            title:
              language === 'sw'
                ? `Muhtasari wa Jioni · ${bizDisplayName} (${reportDate})`
                : language === 'fr'
                  ? `Résumé du soir · ${bizDisplayName} (${reportDate})`
                  : `Evening Summary · ${bizDisplayName} (${reportDate})`,
            message: eMsg.slice(0, 600),
            route: appendBusinessContextToRoute(`/reports?date=${encodeURIComponent(reportDate)}`, pref.businessId),
            fingerprint: `evening:${pref.businessId}:${reportDate}`,
            isRead: false,
            pushDelivered: false,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        slotUpdates.lastEveningSentDate = reportDate;
      }

      if (Object.keys(slotUpdates).length > 1) {
        await prefDoc.ref.update(slotUpdates);
      }
    }
  },
);

async function dispatchNotificationPushFromSnapshot(
  snap: DocumentSnapshot,
  notificationId: string,
) {
  const data = snap.data();
  if (!data || data.pushDelivered) return;
  if (data.status === 'resolved' || data.status === 'dismissed') return;

  const ownerId = String(data.ownerId || '');
  const businessId = String(data.businessId || '');
  const category = String(data.category || 'business_report');
  if (!ownerId || !businessId) return;

  const prefSnap = await db
    .collection('notification_preferences')
    .doc(`${ownerId}_${businessId}`)
    .get();
  const prefData = prefSnap.exists ? (prefSnap.data() as Partial<PrefDoc>) : null;
  if (prefData && prefData.pushEnabled === false) {
    return;
  }
  if (prefData?.categories && !isCategoryEnabledFn(category, prefData.categories)) {
    return;
  }
  const effectiveTz = String(prefData?.timezone || DEFAULT_TIMEZONE);
  if (isQuietHoursActiveFn(new Date(), effectiveTz, prefData?.quietHours)) {
    const qLogId = `dlog_${String(data.id || notificationId).slice(0, 58)}_quiet_${Date.now()}`;
    await db.collection('notification_delivery_logs').doc(qLogId).set({
      id: qLogId,
      ownerId,
      businessId,
      notificationId: String(data.id || notificationId),
      category,
      title: String(data.title || BRANDED_PUSH_TITLE).slice(0, 140),
      body: String(data.message || '').slice(0, 500),
      route: String(data.route || '/notifications'),
      totalTargets: 0,
      successCount: 0,
      prunedCount: 0,
      failedCount: 0,
      status: 'skipped_quiet_hours',
      createdAt: FieldValue.serverTimestamp(),
    });
    return;
  }

  let businessName = String(data.businessName || prefData?.businessName || '');
  if (!businessName) {
    const bizSnap = await db.collection('businesses').doc(businessId).get();
    if (bizSnap.exists) businessName = String(bizSnap.data()?.name || '');
  }

  const language = normalizeLang(prefData?.language);
  const delivered = await sendPushToOwner({
    ownerId,
    businessId,
    businessName,
    category,
    rawBody: String(data.message || data.title || 'NEXORA MAX update'),
    route: String(data.route || '/notifications'),
    notificationId: String(data.id || notificationId),
    language,
  });

  if (delivered) {
    await snap.ref.update({
      pushDelivered: true,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
}

export const sendDailyReportPush = onDocumentCreated(
  {
    document: 'business_notifications/{notificationId}',
    database: FIRESTORE_DATABASE_ID,
  },
  async (event) => {
    if (!event.data) return;
    await dispatchNotificationPushFromSnapshot(event.data, event.params.notificationId);
  },
);

export const sendUpdatedBusinessNotificationPush = onDocumentUpdated(
  {
    document: 'business_notifications/{notificationId}',
    database: FIRESTORE_DATABASE_ID,
  },
  async (event) => {
    const after = event.data?.after;
    const before = event.data?.before;
    if (!after || !before) return;
    const afterData = after.data();
    const beforeData = before.data();
    if (!afterData || afterData.pushDelivered) return;
    if (
      beforeData?.fingerprint === afterData.fingerprint &&
      beforeData?.status === afterData.status &&
      beforeData?.pushDelivered === afterData.pushDelivered
    ) {
      return;
    }
    await dispatchNotificationPushFromSnapshot(after, event.params.notificationId);
  },
);

function formatMessagingPreviewFn(params: {
  messageType: string;
  text?: string;
  mediaName?: string;
  language: 'sw' | 'en' | 'fr';
}): string {
  const cleanText = String(params.text || '').trim();
  if (params.messageType === 'image') {
    const label = params.language === 'sw' ? 'Picha' : 'Photo';
    return cleanText ? `📷 ${label}: ${cleanText}`.slice(0, 140) : `📷 ${label}`;
  }
  if (params.messageType === 'document') {
    const label = params.language === 'sw' ? 'Nyaraka' : 'Document';
    const name = String(params.mediaName || '').trim();
    return name ? `📄 ${name}`.slice(0, 140) : `📄 ${label}`;
  }
  if (params.messageType === 'voice') {
    const label =
      params.language === 'sw'
        ? 'Ujumbe wa sauti'
        : params.language === 'fr'
          ? 'Message vocal'
          : 'Voice message';
    return `🎤 ${label}`;
  }
  return cleanText.slice(0, 140);
}

async function isMessagingPairBlocked(uidA: string, uidB: string): Promise<boolean> {
  if (!uidA || !uidB || uidA === uidB) return false;
  const [abSnap, baSnap] = await Promise.all([
    db.collection('messaging_blocks').doc(`${uidA}_${uidB}`).get(),
    db.collection('messaging_blocks').doc(`${uidB}_${uidA}`).get(),
  ]);
  return abSnap.exists || baSnap.exists;
}

async function sendMessagingMulticastPush(params: {
  recipientUids: string[];
  body: string;
  route: string;
  tag: string;
  category: string;
  notificationId: string;
}): Promise<number> {
  const uniqueUids = Array.from(new Set(params.recipientUids.filter(Boolean))).slice(0, 100);
  if (uniqueUids.length === 0) return 0;

  const tokenDocs: Array<{ id: string; token: string }> = [];
  for (let i = 0; i < uniqueUids.length; i += 10) {
    const chunk = uniqueUids.slice(i, i + 10);
    const snap = await db
      .collection('fcm_tokens')
      .where('ownerId', 'in', chunk)
      .where('enabled', '==', true)
      .get();
    snap.docs.forEach((d) => {
      const tok = String(d.data().token || '');
      if (tok.length >= 10) tokenDocs.push({ id: d.id, token: tok });
    });
  }

  if (tokenDocs.length === 0) return 0;

  const response = await messaging.sendEachForMulticast({
    tokens: tokenDocs.map((t) => t.token),
    notification: {
      title: BRANDED_PUSH_TITLE,
      body: params.body.slice(0, 260),
    },
    data: {
      title: BRANDED_PUSH_TITLE,
      body: params.body.slice(0, 260),
      route: params.route,
      category: params.category,
      notificationId: params.notificationId,
      icon: '/pwa-192x192.png',
    },
    android: {
      priority: 'high',
      ttl: 86400 * 1000,
    },
    webpush: {
      headers: {
        Urgency: 'high',
        TTL: '86400',
      },
      notification: {
        title: BRANDED_PUSH_TITLE,
        body: params.body.slice(0, 260),
        icon: '/pwa-192x192.png',
        tag: params.tag.slice(0, 100),
      },
      fcmOptions: { link: params.route },
    },
  });

  const invalidIds: string[] = [];
  response.responses.forEach((resp, idx) => {
    if (!resp.success) {
      const code = String(resp.error?.code || '').toLowerCase();
      if (
        code.includes('registration-token-not-registered') ||
        code.includes('invalid-registration-token') ||
        code.includes('mismatch-sender-id') ||
        code.includes('invalid-argument')
      ) {
        invalidIds.push(tokenDocs[idx].id);
      }
    }
  });

  if (invalidIds.length > 0) {
    const batch = db.batch();
    invalidIds.forEach((id) => batch.delete(db.collection('fcm_tokens').doc(id)));
    await batch.commit();
  }

  return response.successCount;
}

export const sendDirectMessagePush = onDocumentCreated(
  {
    document: 'direct_conversations/{conversationId}/messages/{messageId}',
    database: FIRESTORE_DATABASE_ID,
  },
  async (event) => {
    const data = event.data?.data();
    if (!data || data.isDeleted) return;

    const conversationId = event.params.conversationId;
    const messageId = event.params.messageId;
    const senderUid = String(data.senderUid || '');
    const senderName = String(data.senderName || 'NEXORA User').trim();

    const convSnap = await db.collection('direct_conversations').doc(conversationId).get();
    if (!convSnap.exists) return;
    const participants = Array.isArray(convSnap.data()?.participantUids)
      ? (convSnap.data()?.participantUids as string[])
      : [];
    const recipientUid = participants.find((u) => u && u !== senderUid) || '';
    if (!recipientUid) return;

    if (await isMessagingPairBlocked(senderUid, recipientUid)) return;

    const recSnap = await db.collection('users').doc(recipientUid).get();
    const lang = normalizeLang(recSnap.exists ? recSnap.data()?.preferredLanguage : 'sw');
    const preview = formatMessagingPreviewFn({
      messageType: String(data.messageType || 'text'),
      text: typeof data.text === 'string' ? data.text : undefined,
      mediaName: typeof data.mediaName === 'string' ? data.mediaName : undefined,
      language: lang,
    });

    await sendMessagingMulticastPush({
      recipientUids: [recipientUid],
      body: `💬 ${senderName}: ${preview}`,
      route: `/messages?chat=${encodeURIComponent(conversationId)}`,
      tag: `nexora_dm_${conversationId}`,
      category: 'messaging_direct',
      notificationId: messageId,
    });
  },
);

export const sendGroupMessagePush = onDocumentCreated(
  {
    document: 'business_groups/{groupId}/messages/{messageId}',
    database: FIRESTORE_DATABASE_ID,
  },
  async (event) => {
    const data = event.data?.data();
    if (!data || data.isDeleted) return;

    const groupId = event.params.groupId;
    const messageId = event.params.messageId;
    const senderUid = String(data.senderUid || '');
    const senderName = String(data.senderName || 'NEXORA User').trim();

    const [groupSnap, membershipsSnap] = await Promise.all([
      db.collection('business_groups').doc(groupId).get(),
      db
        .collection('group_memberships')
        .where('groupId', '==', groupId)
        .where('status', '==', 'active')
        .get(),
    ]);

    const groupName = String(groupSnap.data()?.name || 'Business Group').trim();
    const candidateUids = membershipsSnap.docs
      .map((d) => String(d.data().uid || ''))
      .filter((u) => u && u !== senderUid);

    if (candidateUids.length === 0) return;

    const recipientUids: string[] = [];
    for (const uid of candidateUids.slice(0, 50)) {
      if (!(await isMessagingPairBlocked(senderUid, uid))) {
        recipientUids.push(uid);
      }
    }
    if (recipientUids.length === 0) return;

    const preview = formatMessagingPreviewFn({
      messageType: String(data.messageType || 'text'),
      text: typeof data.text === 'string' ? data.text : undefined,
      mediaName: typeof data.mediaName === 'string' ? data.mediaName : undefined,
      language: 'sw',
    });

    await sendMessagingMulticastPush({
      recipientUids,
      body: `💬 [${groupName}] ${senderName}: ${preview}`,
      route: `/messages?group=${encodeURIComponent(groupId)}`,
      tag: `nexora_grp_${groupId}`,
      category: 'messaging_group',
      notificationId: messageId,
    });
  },
);

export const sendGroupInvitePush = onDocumentCreated(
  {
    document: 'group_invites/{inviteId}',
    database: FIRESTORE_DATABASE_ID,
  },
  async (event) => {
    const data = event.data?.data();
    if (!data || data.status !== 'pending') return;

    const inviteeUid = String(data.inviteeUid || '');
    const inviterUid = String(data.inviterUid || '');
    const inviterName = String(data.inviterName || 'NEXORA User').trim();
    const groupId = String(data.groupId || '');
    const groupName = String(data.groupName || 'Business Group').trim();
    if (!inviteeUid || !groupId) return;

    if (await isMessagingPairBlocked(inviterUid, inviteeUid)) return;

    const recSnap = await db.collection('users').doc(inviteeUid).get();
    const lang = normalizeLang(recSnap.exists ? recSnap.data()?.preferredLanguage : 'sw');
    const body =
      lang === 'sw'
        ? `💬 ${inviterName} amekualika kujiunga na kikundi "${groupName}".`
        : lang === 'fr'
          ? `💬 ${inviterName} vous a invité à rejoindre le groupe « ${groupName} ».`
          : `💬 ${inviterName} invited you to join "${groupName}".`;

    await sendMessagingMulticastPush({
      recipientUids: [inviteeUid],
      body,
      route: `/messages?tab=invites&group=${encodeURIComponent(groupId)}`,
      tag: `nexora_msg_inv_${groupId}`,
      category: 'messaging_invite',
      notificationId: `inv_${event.params.inviteId}`,
    });
  },
);
