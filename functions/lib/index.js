"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendGroupInvitePush = exports.sendGroupMessagePush = exports.sendDirectMessagePush = exports.sendUpdatedBusinessNotificationPush = exports.sendDailyReportPush = exports.scheduledDailyBusinessNotifications = void 0;
const app_1 = require("firebase-admin/app");
const firestore_1 = require("firebase-admin/firestore");
const messaging_1 = require("firebase-admin/messaging");
const firestore_2 = require("firebase-functions/v2/firestore");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const genai_1 = require("@google/genai");
const PROJECT_ID = 'nexora-max';
const FIRESTORE_DATABASE_ID = 'ai-studio-68bedab8-3aba-4d9e-9578-e9742d015323';
const DEFAULT_TIMEZONE = 'Africa/Dar_es_Salaam';
const BRANDED_PUSH_TITLE = 'NEXORA MAX';
const app = (0, app_1.initializeApp)({ projectId: PROJECT_ID });
const db = (0, firestore_1.getFirestore)(app, FIRESTORE_DATABASE_ID);
const messaging = (0, messaging_1.getMessaging)(app);
function round2(n) {
    if (!Number.isFinite(n))
        return 0;
    return Math.round(n * 100) / 100;
}
function formatMoneySimple(amount, currency) {
    const zeroDec = currency === 'KES' || currency === 'TZS' || currency === 'UGX' || currency === 'JPY';
    try {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency,
            minimumFractionDigits: zeroDec ? 0 : 2,
            maximumFractionDigits: 2,
        }).format(Number.isFinite(amount) ? amount : 0);
    }
    catch {
        return `${currency} ${round2(amount)}`;
    }
}
function getDateAndTimeInTz(timezone = DEFAULT_TIMEZONE, now = new Date()) {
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
    }
    catch {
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
function addDaysIso(isoDate, deltaDays) {
    const dt = new Date(`${isoDate.slice(0, 10)}T12:00:00Z`);
    if (Number.isNaN(dt.getTime()))
        return isoDate;
    dt.setUTCDate(dt.getUTCDate() + deltaDays);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}
const DEFAULT_DAILY_NOTIFICATION_TIME = '07:00';
function diffDaysIso(earlierIso, laterIso) {
    const a = new Date(`${earlierIso.slice(0, 10)}T12:00:00Z`).getTime();
    const b = new Date(`${laterIso.slice(0, 10)}T12:00:00Z`).getTime();
    if (Number.isNaN(a) || Number.isNaN(b))
        return 0;
    return Math.round((b - a) / 86_400_000);
}
function isIsoDateLike(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value.trim());
}
function normalizeLang(lang) {
    if (lang === 'en' || lang === 'fr' || lang === 'sw')
        return lang;
    return 'sw';
}
function isCategoryEnabledFn(category, categories) {
    if (!categories)
        return true;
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
function resolvePushCategoryPrefix(category, lang) {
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
function appendBusinessContextToRoute(route, businessId) {
    const cleanRoute = (route || '').trim() || '/notifications';
    const normalized = cleanRoute.startsWith('/') ? cleanRoute : `/${cleanRoute}`;
    if (!businessId)
        return normalized;
    if (normalized.includes('businessId='))
        return normalized;
    const sep = normalized.includes('?') ? '&' : '?';
    return `${normalized}${sep}businessId=${encodeURIComponent(businessId)}`;
}
function formatDebtPushBodyFn(params) {
    const amt = formatMoneySimple(params.remainingBalance, params.currency || 'TZS');
    if (params.language === 'sw') {
        if (params.daysRemaining < 0)
            return 'Deni lako limechelewa. Fungua NEXORA MAX kuona maelezo.';
        if (params.daysRemaining === 0)
            return 'Leo ni siku ya kulipa deni lako.';
        if (params.daysRemaining === 1)
            return 'Kesho ni siku ya mwisho ya kulipa deni lako.';
        if (params.daysRemaining <= 3)
            return 'Tahadhari: Siku 3 zimebaki kabla ya tarehe ya kulipa deni.';
        return `Ukumbusho: Deni lako la ${amt} linatakiwa kulipwa ndani ya siku 7.`;
    }
    if (params.language === 'fr') {
        if (params.daysRemaining < 0)
            return 'Votre dette est en retard. Ouvrez NEXORA MAX pour voir les détails.';
        if (params.daysRemaining === 0)
            return `Aujourd'hui est la date d'échéance de votre dette (${amt}).`;
        if (params.daysRemaining === 1)
            return `Demain est le dernier jour pour régler votre dette (${amt}).`;
        if (params.daysRemaining <= 3)
            return `Alerte : Il reste 3 jours avant l'échéance de la dette (${amt}).`;
        return `Rappel : Votre dette de ${amt} (${params.counterpartyName}) doit être réglée sous 7 jours.`;
    }
    if (params.daysRemaining < 0)
        return 'Your debt is overdue. Open NEXORA MAX to view details.';
    if (params.daysRemaining === 0)
        return `Today is the due date for your debt (${amt}).`;
    if (params.daysRemaining === 1)
        return `Tomorrow is the final due date for your debt (${amt}).`;
    if (params.daysRemaining <= 3)
        return `Alert: 3 days remaining before debt due date (${amt}).`;
    return `Reminder: Your debt of ${amt} (${params.counterpartyName}) is due within 7 days.`;
}
function isDueNow(pref, now) {
    const tz = pref.timezone || DEFAULT_TIMEZONE;
    const { isoDate, hour, minute, greetingPeriod } = getDateAndTimeInTz(tz, now);
    if (!pref.enabled)
        return { due: false, reportDate: isoDate, greetingPeriod };
    if (pref.lastSentDate && pref.lastSentDate.slice(0, 10) >= isoDate) {
        return { due: false, reportDate: isoDate, greetingPeriod };
    }
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((pref.preferredTime || DEFAULT_DAILY_NOTIFICATION_TIME).trim());
    const targetH = match ? Number(match[1]) : 7;
    const targetM = match ? Number(match[2]) : 0;
    const due = hour * 60 + minute >= targetH * 60 + targetM;
    return { due, reportDate: isoDate, greetingPeriod };
}
async function generateAiInsightsServer(metrics, language) {
    const candidates = [
        process.env.GEMINI_API_KEY,
        process.env.VITE_GEMINI_API_KEY,
        process.env.GOOGLE_API_KEY,
    ];
    const keys = [];
    for (const c of candidates) {
        const cleaned = (c || '').trim().replace(/^['"]|['"]$/g, '');
        if (cleaned && cleaned !== 'MY_GEMINI_API_KEY' && cleaned !== 'MY_VITE_GEMINI_API_KEY' && !keys.includes(cleaned)) {
            keys.push(cleaned);
        }
    }
    if (keys.length === 0)
        return null;
    const tryClient = async (apiKey, vertexai) => {
        const ai = new genai_1.GoogleGenAI({ apiKey, ...(vertexai ? { vertexai: true } : {}) });
        const response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: `Analyze this daily business report JSON strictly and respond in language code "${language}":\n${JSON.stringify(metrics)}`,
            config: {
                systemInstruction: 'You are the NEXORA MAX AI Business Assistant. NEVER invent, estimate, or alter any transaction, customer, debt, inventory item, or stock forecast figure not present in the JSON metrics. If dataSufficiency === "insufficient_history", explicitly state that historical sales data is insufficient rather than inventing days left or restock quantities. When verified records exist, reference today vs previousDaySummary, debtSummary overdue/due-today follow-ups, stockForecasts restock quantities & slowMovingProducts, and rising expenses. Even if sales and expenses are 0, NEVER say unavailable; warmly explain that the business is at an early stage (e.g. "Biashara yako iko mwanzoni, hivi ndivyo vya kufanya..." in Swahili) and provide practical first-step recommendations.',
                thinkingConfig: { thinkingLevel: genai_1.ThinkingLevel.LOW },
                responseMimeType: 'application/json',
                responseSchema: {
                    type: genai_1.Type.OBJECT,
                    properties: {
                        headline: { type: genai_1.Type.STRING },
                        dailyInsight: { type: genai_1.Type.STRING },
                        salesAnalysis: { type: genai_1.Type.STRING },
                        expenseAnalysis: { type: genai_1.Type.STRING },
                        stockRecommendations: { type: genai_1.Type.ARRAY, items: { type: genai_1.Type.STRING } },
                        suggestions: { type: genai_1.Type.ARRAY, items: { type: genai_1.Type.STRING } },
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
            if (result)
                return result;
        }
        catch {
            if (apiKey.startsWith('AQ.')) {
                try {
                    const vertexResult = await tryClient(apiKey, true);
                    if (vertexResult)
                        return vertexResult;
                }
                catch {
                    // Try next configured key
                }
            }
        }
    }
    return null;
}
async function sendPushToOwner(params) {
    const tokensSnap = await db
        .collection('fcm_tokens')
        .where('ownerId', '==', params.ownerId)
        .where('enabled', '==', true)
        .get();
    const tokenDocs = tokensSnap.docs
        .map((d) => ({ id: d.id, token: String(d.data().token || '') }))
        .filter((t) => t.token.length >= 10);
    if (tokenDocs.length === 0)
        return false;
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
        webpush: {
            notification: {
                title: BRANDED_PUSH_TITLE,
                body,
                icon: '/pwa-192x192.png',
                tag,
            },
            fcmOptions: { link: route },
        },
    });
    const retryTokenDocs = [];
    const invalidTokenIds = [];
    response.responses.forEach((resp, idx) => {
        if (!resp.success) {
            const code = String(resp.error?.code || '').toLowerCase();
            if (code.includes('registration-token-not-registered') ||
                code.includes('invalid-registration-token') ||
                code.includes('mismatch-sender-id') ||
                code.includes('invalid-argument')) {
                invalidTokenIds.push(tokenDocs[idx].id);
            }
            else if (code.includes('internal-error') ||
                code.includes('unavailable') ||
                code.includes('quota-exceeded')) {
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
            webpush: {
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
        status: response.successCount > 0
            ? response.failureCount > 0
                ? 'partial'
                : 'sent'
            : 'failed',
        createdAt: firestore_1.FieldValue.serverTimestamp(),
    });
    return response.successCount > 0;
}
exports.scheduledDailyBusinessNotifications = (0, scheduler_1.onSchedule)({
    schedule: 'every 15 minutes',
    timeZone: DEFAULT_TIMEZONE,
    memory: '512MiB',
}, async () => {
    const now = new Date();
    const prefsSnap = await db
        .collection('notification_preferences')
        .where('enabled', '==', true)
        .get();
    for (const prefDoc of prefsSnap.docs) {
        const pref = prefDoc.data();
        if (!pref.ownerId || !pref.businessId)
            continue;
        // Skip suspended accounts
        const userSnap = await db.collection('users').doc(pref.ownerId).get();
        if (userSnap.exists && userSnap.data()?.accountStatus === 'suspended') {
            continue;
        }
        const scheduleState = isDueNow(pref, now);
        if (!scheduleState.due)
            continue;
        const bizSnap = await db.collection('businesses').doc(pref.businessId).get();
        if (!bizSnap.exists || bizSnap.data()?.ownerId !== pref.ownerId) {
            continue;
        }
        const bizData = bizSnap.data();
        const currency = String(bizData.currency || pref.currency || 'TZS');
        const timezone = String(bizData.timezone || pref.timezone || DEFAULT_TIMEZONE);
        const language = normalizeLang(bizData.language || pref.language);
        const reportDate = scheduleState.reportDate;
        const previousDayDate = addDaysIso(reportDate, -1);
        const reportPeriod = `${reportDate} (vs ${previousDayDate})`;
        // Prevent duplicate report/notification generation on same local date
        const dateCompact = reportDate.replace(/-/g, '');
        const reportId = `rep_${pref.businessId}_${dateCompact}`;
        const existingReportSnap = await db.collection('daily_business_reports').doc(reportId).get();
        if (existingReportSnap.exists && pref.lastSentDate && pref.lastSentDate.slice(0, 10) === reportDate) {
            continue;
        }
        // Query strictly this owner's & business's real Firestore records (including subcollection sales + debts)
        const [productsSnap, subSalesSnap, topSalesSnap, expensesSnap, incomesSnap, purchasesSnap, debtsSnap] = await Promise.all([
            db.collection('products').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
            db.collection('businesses').doc(pref.businessId).collection('sales').get(),
            db.collection('sales').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
            db.collection('expenses').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
            db.collection('incomes').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
            db.collection('purchases').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
            db.collection('debts').where('ownerId', '==', pref.ownerId).where('businessId', '==', pref.businessId).get(),
        ]);
        const products = productsSnap.docs.map((d) => d.data());
        const salesMap = new Map();
        for (const d of topSalesSnap.docs) {
            const rec = d.data();
            salesMap.set(String(rec.id || d.id), rec);
        }
        for (const d of subSalesSnap.docs) {
            const rec = d.data();
            salesMap.set(String(rec.id || d.id), rec);
        }
        const sales = Array.from(salesMap.values());
        const expenses = expensesSnap.docs.map((d) => d.data());
        const incomes = incomesSnap.docs.map((d) => d.data());
        const purchases = purchasesSnap.docs.map((d) => d.data());
        const debts = debtsSnap.docs.map((d) => d.data());
        const dailySales = sales.filter((s) => String(s.saleDate || '').slice(0, 10) === reportDate);
        const dailyExpenses = expenses.filter((e) => String(e.expenseDate || '').slice(0, 10) === reportDate);
        const dailyIncomes = incomes.filter((i) => String(i.incomeDate || '').slice(0, 10) === reportDate);
        const totalDailySales = round2(dailySales.reduce((a, s) => a + Number(s.totalAmount || 0), 0));
        const otherDailyIncome = round2(dailyIncomes.reduce((a, i) => a + Number(i.amount || 0), 0));
        const dailyCogs = round2(dailySales.reduce((a, s) => a + Number(s.totalCost || 0), 0));
        const totalDailyExpenses = round2(dailyExpenses.reduce((a, e) => a + Number(e.amount || 0), 0));
        const dailyProfitOrLoss = round2(totalDailySales + otherDailyIncome - dailyCogs - totalDailyExpenses);
        const prevSales = sales.filter((s) => String(s.saleDate || '').slice(0, 10) === previousDayDate);
        const prevExpenses = expenses.filter((e) => String(e.expenseDate || '').slice(0, 10) === previousDayDate);
        const prevIncomes = incomes.filter((i) => String(i.incomeDate || '').slice(0, 10) === previousDayDate);
        const prevTotalSales = round2(prevSales.reduce((a, s) => a + Number(s.totalAmount || 0), 0));
        const prevOtherIncome = round2(prevIncomes.reduce((a, i) => a + Number(i.amount || 0), 0));
        const prevCogs = round2(prevSales.reduce((a, s) => a + Number(s.totalCost || 0), 0));
        const prevTotalExpenses = round2(prevExpenses.reduce((a, e) => a + Number(e.amount || 0), 0));
        const prevProfitOrLoss = round2(prevTotalSales + prevOtherIncome - prevCogs - prevTotalExpenses);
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
            salesChangePct: prevTotalSales > 0 ? round2(((totalDailySales - prevTotalSales) / prevTotalSales) * 100) : null,
            expensesDelta: round2(totalDailyExpenses - prevTotalExpenses),
            expensesChangePct: prevTotalExpenses > 0 ? round2(((totalDailyExpenses - prevTotalExpenses) / prevTotalExpenses) * 100) : null,
            profitDelta: round2(dailyProfitOrLoss - prevProfitOrLoss),
        };
        const activeProducts = products.filter((p) => p.status !== 'archived');
        const productById = new Map(activeProducts.map((p) => [String(p.id), p]));
        const soldMap = new Map();
        for (const s of dailySales) {
            const items = Array.isArray(s.items) ? s.items : [];
            for (const item of items) {
                const pid = String(item.productId || '');
                const prod = productById.get(pid);
                const prev = soldMap.get(pid);
                if (prev) {
                    prev.unitsSold = round2(prev.unitsSold + Number(item.quantity || 0));
                    prev.revenue = round2(prev.revenue + Number(item.lineTotal || 0));
                }
                else {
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
        const totalRemainingStockUnits = round2(activeProducts.reduce((a, p) => a + Math.max(0, Number(p.quantity || 0)), 0));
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
        let earliestSaleDate = null;
        for (const s of salesUpToReport) {
            const d = String(s.saleDate || '').slice(0, 10);
            if (!earliestSaleDate || d < earliestSaleDate)
                earliestSaleDate = d;
        }
        const workspaceHistoryDays = earliestSaleDate ? diffDaysIso(earliestSaleDate, reportDate) + 1 : 0;
        const hasSufficientHistoryForSlowMovers = workspaceHistoryDays >= 14 && sales30d.length >= 5;
        const velMap = new Map();
        for (const s of salesUpToReport) {
            const saleD = String(s.saleDate || '').slice(0, 10);
            const in30d = saleD >= lookback30Start;
            const items = Array.isArray(s.items) ? s.items : [];
            for (const item of items) {
                const pid = String(item.productId || '');
                const qty = Math.max(0, Number(item.quantity || 0));
                if (!pid || qty <= 0)
                    continue;
                let acc = velMap.get(pid);
                if (!acc) {
                    acc = { units30d: 0, dates30d: new Set(), earliest30d: null, lastSoldDate: null };
                    velMap.set(pid, acc);
                }
                if (!acc.lastSoldDate || saleD > acc.lastSoldDate)
                    acc.lastSoldDate = saleD;
                if (in30d) {
                    acc.units30d = round2(acc.units30d + qty);
                    acc.dates30d.add(saleD);
                    if (!acc.earliest30d || saleD < acc.earliest30d)
                        acc.earliest30d = saleD;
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
            let avgDailyUnitsSold = null;
            let estimatedDaysRemaining = null;
            let suggestedRestockQty = null;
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
            .filter((v) => v !== null && v > 0)
            .sort((a, b) => a - b);
        const medianVelocity = activeVelocities.length > 0 ? activeVelocities[Math.floor(activeVelocities.length / 2)] : 0;
        const stockForecastAll = rawForecastRows.map((row) => {
            const unit = String(row.p.unit || 'pcs').slice(0, 32);
            const isOut = row.qty <= 0;
            const isLow = row.qty > 0 && row.qty <= row.minLvl;
            const isRunningSoon = !isOut && row.estimatedDaysRemaining !== null && row.estimatedDaysRemaining <= 7;
            const isApproaching = !isOut &&
                !isLow &&
                ((row.minLvl > 0 && row.qty <= row.minLvl * 1.35) ||
                    (row.estimatedDaysRemaining !== null && row.estimatedDaysRemaining <= 10));
            const isSlow = hasSufficientHistoryForSlowMovers &&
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
            const priority = isOut || (row.estimatedDaysRemaining !== null && row.estimatedDaysRemaining <= 3)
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
            }
            else if (isRunningSoon && row.estimatedDaysRemaining !== null) {
                note = `Estimated ~${row.estimatedDaysRemaining} day(s) of stock left at ${row.avgDailyUnitsSold} ${unit}/day.`;
            }
            else if (isLow || isApproaching) {
                note =
                    row.dataSufficiency === 'sufficient' && row.estimatedDaysRemaining !== null
                        ? `Near minimum threshold (${row.qty}/${row.minLvl} ${unit}), ~${row.estimatedDaysRemaining} day(s) remaining.`
                        : `At or approaching minimum threshold (${row.qty}/${row.minLvl} ${unit}). Insufficient sales history for days-left forecast.`;
            }
            else if (isSlow) {
                note = `Unusually slow turnover (${row.unitsSold30d} ${unit} in 30 days). Consider reviewing pricing or promotions.`;
            }
            else if (row.dataSufficiency === 'insufficient_history') {
                note = 'Insufficient historical sales data (fewer than 2 sale days in last 30 days) for demand forecasting.';
            }
            else {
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
        const prioRank = { high: 0, medium: 1, low: 2 };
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
        const baselineDailyExpenseAvg = distinctPriorDays.size > 0 ? round2(priorTotal / distinctPriorDays.size) : 0;
        const expenseChangePct = baselineDailyExpenseAvg > 0 && totalDailyExpenses > 0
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
            let status = 'no_due_date';
            let daysDelta = 0;
            let priority = 'low';
            let recommendedAction = '';
            if (cleanDueDate) {
                daysDelta = diffDaysIso(cleanDueDate, reportDate);
                if (daysDelta > 0) {
                    status = 'overdue';
                    priority = 'high';
                    overdueCount += 1;
                    overdueAmount = round2(overdueAmount + amountDue);
                    recommendedAction = `Follow up immediately with ${custName} — invoice ${inv} is ${daysDelta} day(s) overdue.`;
                }
                else if (daysDelta === 0) {
                    status = 'due_today';
                    priority = 'high';
                    dueTodayCount += 1;
                    dueTodayAmount = round2(dueTodayAmount + amountDue);
                    recommendedAction = `Send a payment reminder to ${custName} today for invoice ${inv}.`;
                }
                else {
                    status = 'approaching';
                    priority = daysDelta >= -7 ? 'medium' : 'low';
                    approachingCount += 1;
                    approachingAmount = round2(approachingAmount + amountDue);
                    recommendedAction = `Prepare reminder for ${custName}; due on ${cleanDueDate} (${Math.abs(daysDelta)} day(s) left).`;
                }
            }
            else {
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
        const importantChanges = [];
        if (overdueCount > 0) {
            importantChanges.push(`${overdueCount} overdue customer debt(s) totaling ${formatMoneySimple(overdueAmount, currency)} require follow-up.`);
        }
        if (dueTodayCount > 0) {
            importantChanges.push(`${dueTodayCount} customer invoice(s) totaling ${formatMoneySimple(dueTodayAmount, currency)} are due today.`);
        }
        if (outOfStockCount > 0)
            importantChanges.push(`${outOfStockCount} product(s) are out of stock.`);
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
        const profitStr = formatMoneySimple(dailyProfitOrLoss, currency);
        const prevSalesStr = formatMoneySimple(prevTotalSales, currency);
        const aiInsights = aiGenerated || {
            headline: `Daily Business Report · ${metricsSummary.businessName} (${reportDate})`,
            dailyInsight: `Sales: ${salesStr} (${dailySales.length} invoices; prev day ${prevSalesStr}), Expenses: ${expStr}, Net Profit/Loss: ${profitStr}.`,
            salesAnalysis: productsSold.length > 0
                ? `Top sold today: ${productsSold[0].name} (${productsSold[0].unitsSold} ${productsSold[0].unit}).`
                : `No product sales recorded yet on ${reportDate}.`,
            expenseAnalysis: expenseChangePct >= 20
                ? `Expenses increased by ${expenseChangePct}% above recent daily average.`
                : `Logged expenses total ${expStr}.`,
            stockRecommendations: lowStockProducts.length > 0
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
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        const cats = pref.categories || {
            dailySummary: true,
            salesReports: true,
            lowStock: true,
            expenseAlerts: true,
            payments: true,
        };
        const notifPrefix = `notif_${pref.businessId}_${dateCompact}`;
        const notificationsToCreate = [];
        if (cats.dailySummary) {
            const prio = dailyProfitOrLoss < 0 && (totalDailyExpenses > 0 || dailyCogs > 0)
                ? prevProfitOrLoss < 0
                    ? 'high'
                    : 'medium'
                : 'low';
            notificationsToCreate.push({
                id: `${notifPrefix}_daily_summary`,
                category: 'daily_summary',
                severity: prio === 'high' ? 'critical' : prio === 'medium' ? 'warning' : 'info',
                priority: prio,
                title: scheduleState.greetingPeriod === 'morning'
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
            const prio = outOfStockCount > 0 ? 'high' : 'medium';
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
        const forecastHighlights = stockForecasts.filter((f) => f.status === 'running_out_soon' || f.status === 'approaching_low' || f.status === 'slow_moving');
        if (cats.lowStock && forecastHighlights.length > 0) {
            const runningSoon = forecastHighlights.filter((f) => f.status === 'running_out_soon');
            const prio = runningSoon.length > 0 ? 'high' : 'medium';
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
            const prio = expenseChangePct >= 50 ? 'high' : 'medium';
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
            const prio = hasUrgent ? 'high' : 'medium';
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
            if (!debtId)
                continue;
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
                        updatedAt: firestore_1.FieldValue.serverTimestamp(),
                    });
                }
                continue;
            }
            if (!isIsoDateLike(debt.dueDate) || !isCategoryEnabledFn('customer_debt', cats))
                continue;
            const dueYmd = String(debt.dueDate).slice(0, 10);
            const daysRemaining = diffDaysIso(reportDate, dueYmd);
            if (daysRemaining > 7)
                continue;
            const urgencyTag = daysRemaining < 0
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
            const prio = daysRemaining <= 0 ? 'high' : 'medium';
            const fp = `debt_rem:${debtId}:${urgencyTag}:${remaining}:${dueYmd}`;
            const remRef = db.collection('business_notifications').doc(reminderDocId);
            const remSnap = await remRef.get();
            const prevFp = remSnap.exists ? String(remSnap.data()?.fingerprint || '') : '';
            if (!remSnap.exists || prevFp !== fp || remSnap.data()?.status === 'resolved') {
                await remRef.set({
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
                    createdAt: remSnap.exists && remSnap.data()?.createdAt ? remSnap.data().createdAt : firestore_1.FieldValue.serverTimestamp(),
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                }, { merge: true });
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
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        }
        await prefDoc.ref.update({
            lastSentDate: reportDate,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
    }
});
async function dispatchNotificationPushFromSnapshot(snap, notificationId) {
    const data = snap.data();
    if (!data || data.pushDelivered)
        return;
    if (data.status === 'resolved' || data.status === 'dismissed')
        return;
    const ownerId = String(data.ownerId || '');
    const businessId = String(data.businessId || '');
    const category = String(data.category || 'business_report');
    if (!ownerId || !businessId)
        return;
    const prefSnap = await db
        .collection('notification_preferences')
        .doc(`${ownerId}_${businessId}`)
        .get();
    const prefData = prefSnap.exists ? prefSnap.data() : null;
    if (prefData && prefData.pushEnabled === false) {
        return;
    }
    if (prefData?.categories && !isCategoryEnabledFn(category, prefData.categories)) {
        return;
    }
    let businessName = String(data.businessName || prefData?.businessName || '');
    if (!businessName) {
        const bizSnap = await db.collection('businesses').doc(businessId).get();
        if (bizSnap.exists)
            businessName = String(bizSnap.data()?.name || '');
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
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
    }
}
exports.sendDailyReportPush = (0, firestore_2.onDocumentCreated)({
    document: 'business_notifications/{notificationId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    if (!event.data)
        return;
    await dispatchNotificationPushFromSnapshot(event.data, event.params.notificationId);
});
exports.sendUpdatedBusinessNotificationPush = (0, firestore_2.onDocumentUpdated)({
    document: 'business_notifications/{notificationId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const after = event.data?.after;
    const before = event.data?.before;
    if (!after || !before)
        return;
    const afterData = after.data();
    const beforeData = before.data();
    if (!afterData || afterData.pushDelivered)
        return;
    if (beforeData?.fingerprint === afterData.fingerprint &&
        beforeData?.status === afterData.status &&
        beforeData?.pushDelivered === afterData.pushDelivered) {
        return;
    }
    await dispatchNotificationPushFromSnapshot(after, event.params.notificationId);
});
function formatMessagingPreviewFn(params) {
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
        const label = params.language === 'sw'
            ? 'Ujumbe wa sauti'
            : params.language === 'fr'
                ? 'Message vocal'
                : 'Voice message';
        return `🎤 ${label}`;
    }
    return cleanText.slice(0, 140);
}
async function isMessagingPairBlocked(uidA, uidB) {
    if (!uidA || !uidB || uidA === uidB)
        return false;
    const [abSnap, baSnap] = await Promise.all([
        db.collection('messaging_blocks').doc(`${uidA}_${uidB}`).get(),
        db.collection('messaging_blocks').doc(`${uidB}_${uidA}`).get(),
    ]);
    return abSnap.exists || baSnap.exists;
}
async function sendMessagingMulticastPush(params) {
    const uniqueUids = Array.from(new Set(params.recipientUids.filter(Boolean))).slice(0, 100);
    if (uniqueUids.length === 0)
        return 0;
    const tokenDocs = [];
    for (let i = 0; i < uniqueUids.length; i += 10) {
        const chunk = uniqueUids.slice(i, i + 10);
        const snap = await db
            .collection('fcm_tokens')
            .where('ownerId', 'in', chunk)
            .where('enabled', '==', true)
            .get();
        snap.docs.forEach((d) => {
            const tok = String(d.data().token || '');
            if (tok.length >= 10)
                tokenDocs.push({ id: d.id, token: tok });
        });
    }
    if (tokenDocs.length === 0)
        return 0;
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
        webpush: {
            notification: {
                title: BRANDED_PUSH_TITLE,
                body: params.body.slice(0, 260),
                icon: '/pwa-192x192.png',
                tag: params.tag.slice(0, 100),
            },
            fcmOptions: { link: params.route },
        },
    });
    const invalidIds = [];
    response.responses.forEach((resp, idx) => {
        if (!resp.success) {
            const code = String(resp.error?.code || '').toLowerCase();
            if (code.includes('registration-token-not-registered') ||
                code.includes('invalid-registration-token') ||
                code.includes('mismatch-sender-id') ||
                code.includes('invalid-argument')) {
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
exports.sendDirectMessagePush = (0, firestore_2.onDocumentCreated)({
    document: 'direct_conversations/{conversationId}/messages/{messageId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const data = event.data?.data();
    if (!data || data.isDeleted)
        return;
    const conversationId = event.params.conversationId;
    const messageId = event.params.messageId;
    const senderUid = String(data.senderUid || '');
    const senderName = String(data.senderName || 'NEXORA User').trim();
    const convSnap = await db.collection('direct_conversations').doc(conversationId).get();
    if (!convSnap.exists)
        return;
    const participants = Array.isArray(convSnap.data()?.participantUids)
        ? convSnap.data()?.participantUids
        : [];
    const recipientUid = participants.find((u) => u && u !== senderUid) || '';
    if (!recipientUid)
        return;
    if (await isMessagingPairBlocked(senderUid, recipientUid))
        return;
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
});
exports.sendGroupMessagePush = (0, firestore_2.onDocumentCreated)({
    document: 'business_groups/{groupId}/messages/{messageId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const data = event.data?.data();
    if (!data || data.isDeleted)
        return;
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
    if (candidateUids.length === 0)
        return;
    const recipientUids = [];
    for (const uid of candidateUids.slice(0, 50)) {
        if (!(await isMessagingPairBlocked(senderUid, uid))) {
            recipientUids.push(uid);
        }
    }
    if (recipientUids.length === 0)
        return;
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
});
exports.sendGroupInvitePush = (0, firestore_2.onDocumentCreated)({
    document: 'group_invites/{inviteId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const data = event.data?.data();
    if (!data || data.status !== 'pending')
        return;
    const inviteeUid = String(data.inviteeUid || '');
    const inviterUid = String(data.inviterUid || '');
    const inviterName = String(data.inviterName || 'NEXORA User').trim();
    const groupId = String(data.groupId || '');
    const groupName = String(data.groupName || 'Business Group').trim();
    if (!inviteeUid || !groupId)
        return;
    if (await isMessagingPairBlocked(inviterUid, inviteeUid))
        return;
    const recSnap = await db.collection('users').doc(inviteeUid).get();
    const lang = normalizeLang(recSnap.exists ? recSnap.data()?.preferredLanguage : 'sw');
    const body = lang === 'sw'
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
});
//# sourceMappingURL=index.js.map