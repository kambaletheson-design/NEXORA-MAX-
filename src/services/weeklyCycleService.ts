import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { logDevWarn } from '../lib/friendlyError';
import {
  addDaysToIsoDate,
  buildFallbackWeeklyAiAnalysis,
  buildWeeklyReportDocId,
  computeWeeklyBusinessReport,
  findWeeksNeedingClosureOrSync,
  resolveWeeklyCycleTimezone,
} from '../../shared/weeklyCycleEngine';
import type {
  Business,
  DebtPaymentRecord,
  DebtRecord,
  Expense,
  Income,
  Product,
  Purchase,
  Sale,
  StockMovementRecord,
  SupportedLanguage,
  WeeklyAiInsights,
  WeeklyBusinessReport,
  WeeklyReportGenerationSource,
} from '../types/domain';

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

function assertVerifiedUser(): string {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.uid || !currentUser.emailVerified) {
    const authErr = new Error('Please sign in again with a verified account.');
    (authErr as Error & { code?: string }).code = 'unauthenticated';
    throw authErr;
  }
  return currentUser.uid;
}

export async function fetchBusinessWeeklyReports(
  businessId: string,
): Promise<WeeklyBusinessReport[]> {
  if (!businessId) return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'weekly_business_reports'),
        where('businessId', '==', businessId),
        limit(52),
      ),
    );
    return snap.docs
      .map((d) => d.data() as WeeklyBusinessReport)
      .filter((r) => r.businessId === businessId)
      .sort((a, b) => b.weekStartDate.localeCompare(a.weekStartDate));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'weekly_business_reports');
  }
}

export async function persistWeeklyBusinessReport(params: {
  report: WeeklyBusinessReport;
  existingDoc?: WeeklyBusinessReport | null;
}): Promise<WeeklyBusinessReport> {
  assertVerifiedUser();
  const reportId = buildWeeklyReportDocId(params.report.businessId, params.report.weekStartDate);
  const ref = doc(db, 'weekly_business_reports', reportId);

  let existing = params.existingDoc ?? null;
  if (!existing) {
    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        existing = snap.data() as WeeklyBusinessReport;
      }
    } catch {
      existing = null;
    }
  }

  const basePayload = stripUndefinedValues({
    ...params.report,
    id: reportId,
  }) as Record<string, unknown>;

  if (existing && existing.createdAt) {
    const updatePayload: Record<string, unknown> = {
      ...basePayload,
      id: existing.id || reportId,
      ownerId: existing.ownerId || params.report.ownerId,
      businessId: existing.businessId || params.report.businessId,
      weekStartDate: existing.weekStartDate || params.report.weekStartDate,
      weekEndDate: existing.weekEndDate || params.report.weekEndDate,
      createdAt: existing.createdAt,
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(ref, updatePayload);
      return {
        ...params.report,
        id: reportId,
        createdAt: existing.createdAt,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `weekly_business_reports/${reportId}`);
    }
  } else {
    const createPayload: Record<string, unknown> = {
      ...basePayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(ref, createPayload);
      return {
        ...params.report,
        id: reportId,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `weekly_business_reports/${reportId}`);
    }
  }
}

export interface SyncWeeklyCycleParams {
  business: Business;
  sales: readonly Sale[];
  expenses: readonly Expense[];
  incomes: readonly Income[];
  purchases: readonly Purchase[];
  products: readonly Product[];
  debts: readonly DebtRecord[];
  debtPayments: readonly DebtPaymentRecord[];
  stockMovements: readonly StockMovementRecord[];
  existingReports: readonly WeeklyBusinessReport[];
  source?: WeeklyReportGenerationSource;
  referenceDate?: Date;
}

export interface SyncWeeklyCycleResult {
  createdReports: WeeklyBusinessReport[];
  reconciledReports: WeeklyBusinessReport[];
  allClosedReports: WeeklyBusinessReport[];
}

export async function syncBusinessWeeklyCycle(
  params: SyncWeeklyCycleParams,
): Promise<SyncWeeklyCycleResult> {
  assertVerifiedUser();
  const { business } = params;
  const timezone = resolveWeeklyCycleTimezone(business.timezone);

  const existingClosed = params.existingReports.filter(
    (r) => r.businessId === business.id && r.status === 'closed',
  );

  const discovery = findWeeksNeedingClosureOrSync({
    businessId: business.id,
    businessCreatedAt: business.createdAt,
    sales: params.sales,
    expenses: params.expenses,
    incomes: params.incomes,
    purchases: params.purchases,
    debtPayments: params.debtPayments,
    stockMovements: params.stockMovements,
    existingClosedReports: existingClosed,
    referenceDate: params.referenceDate,
    timezone,
    maxCatchupWeeks: 16,
  });

  const byWeekStart = new Map<string, WeeklyBusinessReport>();
  for (const r of existingClosed) {
    byWeekStart.set(r.weekStartDate, r);
  }

  const createdReports: WeeklyBusinessReport[] = [];
  const reconciledReports: WeeklyBusinessReport[] = [];

  // 1. Chronologically close any missing completed weeks (oldest -> newest)
  const missingSorted = [...discovery.missingWeekStarts].sort((a, b) => a.localeCompare(b));
  for (const weekStartDate of missingSorted) {
    const prevWeekStart = addDaysToIsoDate(weekStartDate, -7);
    const prevReport = byWeekStart.get(prevWeekStart) || null;
    const computed = computeWeeklyBusinessReport({
      businessId: business.id,
      ownerId: business.ownerId,
      businessName: business.name,
      currency: business.currency,
      timezone,
      weekStartDate,
      status: 'closed',
      generationSource: params.source || 'auto_catchup',
      sales: params.sales,
      expenses: params.expenses,
      incomes: params.incomes,
      purchases: params.purchases,
      products: params.products,
      debts: params.debts,
      debtPayments: params.debtPayments,
      stockMovements: params.stockMovements,
      previousWeekReport: prevReport,
      syncRevision: 1,
    });
    const saved = await persistWeeklyBusinessReport({
      report: computed,
      existingDoc: byWeekStart.get(weekStartDate) || null,
    });
    byWeekStart.set(weekStartDate, saved);
    createdReports.push(saved);
  }

  // 2. Reconcile any existing closed weeks from the recent window whose txFingerprint changed
  //    (e.g. offline sales/expenses/payments created for a past week synced after closing).
  const floorReconcileWeek = addDaysToIsoDate(discovery.currentWeekBounds.previousWeekStartDate, -7 * 15);
  const existingSorted = Array.from(byWeekStart.values())
    .filter((r) => r.weekStartDate >= floorReconcileWeek && r.weekStartDate <= discovery.currentWeekBounds.previousWeekStartDate)
    .sort((a, b) => a.weekStartDate.localeCompare(b.weekStartDate));

  for (const existing of existingSorted) {
    if (createdReports.some((c) => c.weekStartDate === existing.weekStartDate)) {
      continue;
    }
    const prevWeekStart = addDaysToIsoDate(existing.weekStartDate, -7);
    const prevReport = byWeekStart.get(prevWeekStart) || null;

    const recomputed = computeWeeklyBusinessReport({
      businessId: business.id,
      ownerId: existing.ownerId || business.ownerId,
      businessName: business.name,
      currency: business.currency,
      timezone,
      weekStartDate: existing.weekStartDate,
      status: 'closed',
      generationSource: 'offline_reconcile',
      sales: params.sales,
      expenses: params.expenses,
      incomes: params.incomes,
      purchases: params.purchases,
      products: params.products,
      debts: params.debts,
      debtPayments: params.debtPayments,
      stockMovements: params.stockMovements,
      previousWeekReport: prevReport,
      closedAtIso: existing.closedAtIso,
      syncRevision: (existing.syncRevision || 1) + 1,
      existingAiInsights: existing.aiInsights || null,
    });

    const prevComparisonChanged =
      Boolean(prevReport) &&
      (!existing.previousWeekComparison ||
        existing.previousWeekComparison.salesDelta !== recomputed.previousWeekComparison?.salesDelta ||
        existing.previousWeekComparison.expensesDelta !==
          recomputed.previousWeekComparison?.expensesDelta);

    if (recomputed.txFingerprint !== existing.txFingerprint || prevComparisonChanged) {
      const saved = await persistWeeklyBusinessReport({
        report: recomputed,
        existingDoc: existing,
      });
      byWeekStart.set(existing.weekStartDate, saved);
      reconciledReports.push(saved);
    }
  }

  const allClosedReports = Array.from(byWeekStart.values()).sort((a, b) =>
    b.weekStartDate.localeCompare(a.weekStartDate),
  );

  return {
    createdReports,
    reconciledReports,
    allClosedReports,
  };
}

export async function requestWeeklyAiAnalysis(params: {
  user: User;
  report: WeeklyBusinessReport;
  language: SupportedLanguage;
  persistToFirestore?: boolean;
}): Promise<WeeklyAiInsights> {
  const safeLang: 'en' | 'sw' | 'fr' =
    params.language === 'sw' || params.language === 'fr' ? params.language : 'en';

  let insights: WeeklyAiInsights | null = null;
  try {
    const sendWeeklyAnalyze = async (bearer: string) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 28_000);
      try {
        return await fetch('/api/weekly-reports/analyze', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bearer}`,
          },
          body: JSON.stringify({
            businessId: params.report.businessId,
            language: safeLang,
            report: {
              weekStartDate: params.report.weekStartDate,
              weekEndDate: params.report.weekEndDate,
              businessName: params.report.businessName,
              currency: params.report.currency,
              totalSales: params.report.totalSales,
              salesCount: params.report.salesCount,
              otherIncome: params.report.otherIncome,
              cogs: params.report.cogs,
              totalExpenses: params.report.totalExpenses,
              expensesCount: params.report.expensesCount,
              expenseByCategory: params.report.expenseByCategory,
              grossProfit: params.report.grossProfit,
              netProfit: params.report.netProfit,
              profitMarginPct: params.report.profitMarginPct,
              outstandingCustomerDebts: params.report.outstandingCustomerDebts,
              unpaidCustomerDebtsCount: params.report.unpaidCustomerDebtsCount,
              supplierDebts: params.report.supplierDebts,
              unpaidSupplierDebtsCount: params.report.unpaidSupplierDebtsCount,
              paymentsReceived: params.report.paymentsReceived,
              paymentsReceivedCount: params.report.paymentsReceivedCount,
              supplierPaymentsMade: params.report.supplierPaymentsMade,
              productsSold: params.report.productsSold.slice(0, 12),
              inventoryMovements: params.report.inventoryMovements,
              businessStats: params.report.businessStats,
              previousWeekComparison: params.report.previousWeekComparison || null,
            },
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    };
    let idToken = await params.user.getIdToken();
    let res = await sendWeeklyAnalyze(idToken);
    if (res.status === 401) {
      idToken = await params.user.getIdToken(true);
      res = await sendWeeklyAnalyze(idToken);
    }
    if (res.ok) {
      const json = (await res.json().catch(() => null)) as { insights?: WeeklyAiInsights } | null;
      if (json?.insights && json.insights.headline) {
        insights = json.insights;
      }
    }
  } catch (err) {
    logDevWarn('Weekly AI API request fell back to local grounded summary', err);
  }

  if (!insights) {
    insights = buildFallbackWeeklyAiAnalysis(params.report, safeLang);
  }

  if (params.persistToFirestore && params.report.status === 'closed') {
    const reportId = buildWeeklyReportDocId(params.report.businessId, params.report.weekStartDate);
    try {
      await updateDoc(doc(db, 'weekly_business_reports', reportId), {
        aiInsights: stripUndefinedValues(insights),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      logDevWarn('Failed to persist weekly AI insights onto archived report', err);
    }
  }

  return insights;
}
