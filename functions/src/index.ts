import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const PROJECT_ID = 'nexora-max';
const FIRESTORE_DATABASE_ID = 'ai-studio-68bedab8-3aba-4d9e-9578-e9742d015323';

const app = initializeApp({ projectId: PROJECT_ID });
const db = getFirestore(app, FIRESTORE_DATABASE_ID);
const messaging = getMessaging(app);

interface NotificationCategories {
  dailySummary: boolean;
  salesReports: boolean;
  lowStock: boolean;
  expenseAlerts: boolean;
  payments: boolean;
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

function getDateAndTimeInTz(timezone = 'UTC', now: Date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'UTC',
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
    // Fallback UTC
  }
  const hour = now.getUTCHours();
  const minute = now.getUTCMinutes();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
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

function isDueNow(pref: PrefDoc, now: Date): { due: boolean; reportDate: string; greetingPeriod: string } {
  const tz = pref.timezone || 'UTC';
  const { isoDate, hour, minute, greetingPeriod } = getDateAndTimeInTz(tz, now);
  if (!pref.enabled) return { due: false, reportDate: isoDate, greetingPeriod };
  if (pref.lastSentDate && pref.lastSentDate.slice(0, 10) >= isoDate) {
    return { due: false, reportDate: isoDate, greetingPeriod };
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((pref.preferredTime || '08:00').trim());
  const targetH = match ? Number(match[1]) : 8;
  const targetM = match ? Number(match[2]) : 0;
  const due = hour * 60 + minute >= targetH * 60 + targetM;
  return { due, reportDate: isoDate, greetingPeriod };
}

async function generateAiInsightsServer(metrics: Record<string, unknown>, language: string) {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.VITE_GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
  ];
  const keys: string[] = [];
  for (const c of candidates) {
    const cleaned = (c || '').trim().replace(/^['"]|['"]$/g, '');
    if (cleaned && cleaned !== 'MY_GEMINI_API_KEY' && cleaned !== 'MY_VITE_GEMINI_API_KEY' && !keys.includes(cleaned)) {
      keys.push(cleaned);
    }
  }
  if (keys.length === 0) return null;

  const tryClient = async (apiKey: string, vertexai: boolean) => {
    const ai = new GoogleGenAI({ apiKey, ...(vertexai ? { vertexai: true } : {}) });
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Analyze this daily business report JSON strictly and respond in language code "${language}":\n${JSON.stringify(metrics)}`,
      config: {
        systemInstruction:
          'You are the NEXORA MAX AI Business Assistant. NEVER invent, estimate, or alter any business figure not present in the JSON metrics. Even if sales and expenses are 0, NEVER say unavailable; warmly explain that the business is at an early stage (e.g. "Biashara yako iko mwanzoni, hivi ndivyo vya kufanya..." in Swahili) and provide practical first-step recommendations alongside factual daily insights, sales performance analysis, expense analysis, and stock recommendations.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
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
    const raw = (response.text || '').trim();
    return raw ? JSON.parse(raw) : null;
  };

  for (const apiKey of keys) {
    try {
      const result = await tryClient(apiKey, false);
      if (result) return result;
    } catch {
      if (apiKey.startsWith('AQ.')) {
        try {
          const vertexResult = await tryClient(apiKey, true);
          if (vertexResult) return vertexResult;
        } catch {
          // Try next configured key
        }
      }
    }
  }

  return null;
}

async function sendPushToOwner(
  ownerId: string,
  title: string,
  body: string,
  route: string,
  notificationId: string,
): Promise<boolean> {
  const tokensSnap = await db
    .collection('fcm_tokens')
    .where('ownerId', '==', ownerId)
    .where('enabled', '==', true)
    .get();

  const tokenDocs = tokensSnap.docs
    .map((d) => ({ id: d.id, token: String(d.data().token || '') }))
    .filter((t) => t.token.length >= 10);

  if (tokenDocs.length === 0) return false;

  const response = await messaging.sendEachForMulticast({
    tokens: tokenDocs.map((t) => t.token),
    notification: { title, body },
    data: { title, body, route, notificationId },
    webpush: {
      fcmOptions: { link: route },
    },
  });

  const invalidTokenIds: string[] = [];
  response.responses.forEach((resp, idx) => {
    if (!resp.success) {
      const code = resp.error?.code || '';
      if (
        code.includes('registration-token-not-registered') ||
        code.includes('invalid-registration-token')
      ) {
        invalidTokenIds.push(tokenDocs[idx].id);
      }
    }
  });

  if (invalidTokenIds.length > 0) {
    const batch = db.batch();
    invalidTokenIds.forEach((id) => {
      batch.update(db.collection('fcm_tokens').doc(id), {
        enabled: false,
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
    await batch.commit();
  }

  return response.successCount > 0;
}

export const scheduledDailyBusinessNotifications = onSchedule(
  {
    schedule: 'every 15 minutes',
    timeZone: 'UTC',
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
      if (!scheduleState.due) continue;

      const bizSnap = await db.collection('businesses').doc(pref.businessId).get();
      if (!bizSnap.exists || bizSnap.data()?.ownerId !== pref.ownerId) {
        continue;
      }
      const bizData = bizSnap.data()!;
      const currency = String(bizData.currency || pref.currency || 'USD');
      const timezone = String(bizData.timezone || pref.timezone || 'UTC');
      const language = String(bizData.language || pref.language || 'en');
      const reportDate = scheduleState.reportDate;

      // Query strictly this owner's & business's real Firestore records
      const [productsSnap, salesSnap, expensesSnap, incomesSnap, purchasesSnap] = await Promise.all([
        db.collection('products').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
        db.collection('sales').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
        db.collection('expenses').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
        db.collection('incomes').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
        db.collection('purchases').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
      ]);

      const products = productsSnap.docs.map((d) => d.data());
      const sales = salesSnap.docs.map((d) => d.data());
      const expenses = expensesSnap.docs.map((d) => d.data());
      const incomes = incomesSnap.docs.map((d) => d.data());
      const purchases = purchasesSnap.docs.map((d) => d.data());

      const dailySales = sales.filter((s) => String(s.saleDate || '').slice(0, 10) === reportDate);
      const dailyExpenses = expenses.filter((e) => String(e.expenseDate || '').slice(0, 10) === reportDate);
      const dailyIncomes = incomes.filter((i) => String(i.incomeDate || '').slice(0, 10) === reportDate);

      const totalDailySales = round2(dailySales.reduce((a, s) => a + Number(s.totalAmount || 0), 0));
      const otherDailyIncome = round2(dailyIncomes.reduce((a, i) => a + Number(i.amount || 0), 0));
      const dailyCogs = round2(dailySales.reduce((a, s) => a + Number(s.totalCost || 0), 0));
      const totalDailyExpenses = round2(dailyExpenses.reduce((a, e) => a + Number(e.amount || 0), 0));
      const dailyProfitOrLoss = round2(totalDailySales + otherDailyIncome - dailyCogs - totalDailyExpenses);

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

      const unpaidSales = sales.filter((s) => Number(s.balanceDue || 0) > 0);
      const outstandingDebts = round2(unpaidSales.reduce((a, s) => a + Number(s.balanceDue || 0), 0));
      const unpaidPurchasesCount = purchases.filter((p) => p.paymentStatus === 'unpaid').length;

      const importantChanges: string[] = [];
      if (outOfStockCount > 0) importantChanges.push(`${outOfStockCount} product(s) are out of stock.`);
      if (lowStockProducts.length > outOfStockCount) {
        importantChanges.push(`${lowStockProducts.length - outOfStockCount} product(s) are running low.`);
      }
      if (expenseChangePct >= 20 && totalDailyExpenses > 0) {
        importantChanges.push(`Daily expenses increased by ${expenseChangePct}% vs recent daily average.`);
      }
      if (unpaidSales.length > 0) {
        importantChanges.push(`${unpaidSales.length} customer invoice(s) total ${formatMoneySimple(outstandingDebts, currency)} due.`);
      }
      if (importantChanges.length === 0) {
        importantChanges.push(`Operations steady with no stockouts or expense spikes on ${reportDate}.`);
      }

      const metricsSummary = {
        businessName: String(bizData.name || pref.businessName),
        reportDate,
        currency,
        totalDailySales,
        salesCount: dailySales.length,
        totalDailyExpenses,
        expensesCount: dailyExpenses.length,
        dailyProfitOrLoss,
        productsSold,
        lowStockProducts,
        totalRemainingStockUnits,
        activeProductCount: activeProducts.length,
        expenseChangePct,
        outstandingDebts,
        importantChanges,
      };

      const aiGenerated = await generateAiInsightsServer(metricsSummary, language);
      const salesStr = formatMoneySimple(totalDailySales, currency);
      const expStr = formatMoneySimple(totalDailyExpenses, currency);
      const profitStr = formatMoneySimple(dailyProfitOrLoss, currency);

      const aiInsights = aiGenerated || {
        headline: `Daily Business Report · ${metricsSummary.businessName} (${reportDate})`,
        dailyInsight: `Sales: ${salesStr} (${dailySales.length} invoices), Expenses: ${expStr}, Net Profit/Loss: ${profitStr}.`,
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

      const dateCompact = reportDate.replace(/-/g, '');
      const reportId = `rep_${pref.businessId}_${dateCompact}`;

      await db.collection('daily_business_reports').doc(reportId).set({
        id: reportId,
        businessId: pref.businessId,
        ownerId: pref.ownerId,
        reportDate,
        timezone,
        currency,
        totalDailySales,
        salesCount: dailySales.length,
        otherDailyIncome,
        dailyCogs,
        totalDailyExpenses,
        expensesCount: dailyExpenses.length,
        dailyProfitOrLoss,
        productsSold,
        lowStockProducts,
        totalRemainingStockUnits,
        activeProductCount: activeProducts.length,
        outOfStockCount,
        baselineDailyExpenseAvg,
        expenseChangePct,
        outstandingDebts,
        unpaidSalesCount: unpaidSales.length,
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
        title: string;
        message: string;
        route: string;
      }> = [];

      if (cats.dailySummary) {
        notificationsToCreate.push({
          id: `${notifPrefix}_daily_summary`,
          category: 'daily_summary',
          severity: dailyProfitOrLoss < 0 ? 'warning' : 'info',
          title:
            scheduleState.greetingPeriod === 'morning'
              ? 'Good morning! Here is your business update.'
              : 'Your daily business report is available.',
          message: `${metricsSummary.businessName}: Sales ${salesStr}, Expenses ${expStr}, Net Profit/Loss ${profitStr}.`,
          route: `/notifications?report=${reportId}`,
        });
      }
      if (cats.salesReports) {
        notificationsToCreate.push({
          id: `${notifPrefix}_sales_report`,
          category: 'sales_report',
          severity: 'info',
          title: 'Your daily sales report is ready.',
          message: `${dailySales.length} invoice(s) totaling ${salesStr}.`,
          route: `/notifications?report=${reportId}`,
        });
      }
      if (cats.lowStock && lowStockProducts.length > 0) {
        notificationsToCreate.push({
          id: `${notifPrefix}_low_stock`,
          category: 'low_stock',
          severity: outOfStockCount > 0 ? 'critical' : 'warning',
          title: 'Your stock is running low.',
          message: `${lowStockProducts.length} product(s) are at or below minimum stock levels.`,
          route: '/inventory',
        });
      }
      if (cats.expenseAlerts && expenseChangePct >= 20 && totalDailyExpenses > 0) {
        notificationsToCreate.push({
          id: `${notifPrefix}_expense_alert`,
          category: 'expense_alert',
          severity: 'warning',
          title: 'Your business expenses have increased.',
          message: `Today's expenses (${expStr}) are ${expenseChangePct}% above recent daily average.`,
          route: '/expenses',
        });
      }
      if (cats.payments && (unpaidSales.length > 0 || unpaidPurchasesCount > 0)) {
        notificationsToCreate.push({
          id: `${notifPrefix}_payment_alert`,
          category: 'payment_alert',
          severity: 'warning',
          title: 'Pending payments & invoices update.',
          message: `${unpaidSales.length} customer invoice(s) due (${formatMoneySimple(outstandingDebts, currency)}).`,
          route: '/reports?section=debts',
        });
      }

      for (const notif of notificationsToCreate) {
        await db.collection('business_notifications').doc(notif.id).set({
          id: notif.id,
          ownerId: pref.ownerId,
          businessId: pref.businessId,
          reportId,
          reportDate,
          category: notif.category,
          severity: notif.severity,
          title: notif.title.slice(0, 180),
          message: notif.message.slice(0, 600),
          route: notif.route,
          isRead: false,
          pushDelivered: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      await prefDoc.ref.update({
        lastSentDate: reportDate,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  },
);

export const sendDailyReportPush = onDocumentCreated(
  {
    document: 'business_notifications/{notificationId}',
    database: FIRESTORE_DATABASE_ID,
  },
  async (event) => {
    const data = event.data?.data();
    if (!data || data.pushDelivered) return;

    const ownerId = String(data.ownerId || '');
    const businessId = String(data.businessId || '');
    if (!ownerId || !businessId) return;

    const prefSnap = await db
      .collection('notification_preferences')
      .doc(`${ownerId}_${businessId}`)
      .get();
    if (prefSnap.exists && prefSnap.data()?.pushEnabled === false) {
      return;
    }

    const delivered = await sendPushToOwner(
      ownerId,
      String(data.title || 'NEXORA MAX Business Update'),
      String(data.message || 'Your daily business report is available.'),
      String(data.route || '/notifications'),
      String(data.id || event.params.notificationId),
    );

    if (delivered) {
      await event.data!.ref.update({
        pushDelivered: true,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  },
);
