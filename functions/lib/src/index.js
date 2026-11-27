"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendDailyReportPush = exports.scheduledDailyBusinessNotifications = void 0;
const app_1 = require("firebase-admin/app");
const firestore_1 = require("firebase-admin/firestore");
const messaging_1 = require("firebase-admin/messaging");
const firestore_2 = require("firebase-functions/v2/firestore");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const genai_1 = require("@google/genai");
const PROJECT_ID = 'nexora-max';
const FIRESTORE_DATABASE_ID = 'ai-studio-68bedab8-3aba-4d9e-9578-e9742d015323';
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
function getDateAndTimeInTz(timezone = 'UTC', now = new Date()) {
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
    }
    catch {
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
function isDueNow(pref, now) {
    const tz = pref.timezone || 'UTC';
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
async function sendPushToOwner(ownerId, title, body, route, notificationId) {
    const tokensSnap = await db
        .collection('fcm_tokens')
        .where('ownerId', '==', ownerId)
        .where('enabled', '==', true)
        .get();
    const tokenDocs = tokensSnap.docs
        .map((d) => ({ id: d.id, token: String(d.data().token || '') }))
        .filter((t) => t.token.length >= 10);
    if (tokenDocs.length === 0)
        return false;
    const response = await messaging.sendEachForMulticast({
        tokens: tokenDocs.map((t) => t.token),
        notification: { title, body },
        data: { title, body, route, notificationId },
        webpush: {
            fcmOptions: { link: route },
        },
    });
    const invalidTokenIds = [];
    response.responses.forEach((resp, idx) => {
        if (!resp.success) {
            const code = resp.error?.code || '';
            if (code.includes('registration-token-not-registered') ||
                code.includes('invalid-registration-token')) {
                invalidTokenIds.push(tokenDocs[idx].id);
            }
        }
    });
    if (invalidTokenIds.length > 0) {
        const batch = db.batch();
        invalidTokenIds.forEach((id) => {
            batch.update(db.collection('fcm_tokens').doc(id), {
                enabled: false,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        });
        await batch.commit();
    }
    return response.successCount > 0;
}
exports.scheduledDailyBusinessNotifications = (0, scheduler_1.onSchedule)({
    schedule: 'every 15 minutes',
    timeZone: 'UTC',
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
        const currency = String(bizData.currency || pref.currency || 'USD');
        const timezone = String(bizData.timezone || pref.timezone || 'UTC');
        const language = String(bizData.language || pref.language || 'en');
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
                reportId,
                reportDate,
                reportPeriod,
                category: notif.category,
                severity: notif.severity,
                priority: notif.priority,
                title: notif.title.slice(0, 180),
                message: notif.message.slice(0, 600),
                route: notif.route,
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
exports.sendDailyReportPush = (0, firestore_2.onDocumentCreated)({
    document: 'business_notifications/{notificationId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const data = event.data?.data();
    if (!data || data.pushDelivered)
        return;
    const ownerId = String(data.ownerId || '');
    const businessId = String(data.businessId || '');
    if (!ownerId || !businessId)
        return;
    const prefSnap = await db
        .collection('notification_preferences')
        .doc(`${ownerId}_${businessId}`)
        .get();
    if (prefSnap.exists && prefSnap.data()?.pushEnabled === false) {
        return;
    }
    const delivered = await sendPushToOwner(ownerId, String(data.title || 'NEXORA MAX Business Update'), String(data.message || 'Your daily business report is available.'), String(data.route || '/notifications'), String(data.id || event.params.notificationId));
    if (delivered) {
        await event.data.ref.update({
            pushDelivered: true,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
    }
});
//# sourceMappingURL=index.js.map