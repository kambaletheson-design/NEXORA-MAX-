import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { logDevWarn } from '../lib/friendlyError';
import { mergeSalesRecords } from '../../shared/salesAggregation';
import {
  aggregateMultiBusinessAlerts,
  evaluateSmartBusinessAlerts,
  reconcileSmartAlerts,
} from '../../shared/smartAlertsEngine';
import type {
  Business,
  BusinessMemberPermissions,
  BusinessNotification,
  BusinessSmartAlertEvaluation,
  Customer,
  DailyBusinessReport,
  DebtPaymentRecord,
  DebtRecord,
  Expense,
  Income,
  MultiBusinessSmartAlertPortfolio,
  NotificationPreferences,
  Product,
  Purchase,
  Sale,
  Shipment,
  SupportedLanguage,
  WeeklyBusinessReport,
} from '../types/domain';

function clampStr(val: string | undefined | null, maxLen: number): string {
  return (typeof val === 'string' ? val : String(val ?? '')).trim().slice(0, maxLen);
}

function buildPersistableNotificationFields(
  alert: BusinessNotification,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    id: clampStr(alert.id, 260),
    ownerId: clampStr(alert.ownerId, 128),
    businessId: clampStr(alert.businessId, 128),
    reportId: clampStr(alert.reportId, 260),
    reportDate: clampStr(alert.reportDate, 10),
    category: alert.category,
    severity: alert.severity,
    priority: alert.priority || (alert.severity === 'critical' ? 'high' : alert.severity === 'warning' || alert.severity === 'upcoming' ? 'medium' : 'low'),
    status: alert.status || 'active',
    title: clampStr(alert.title, 180) || 'NEXORA Alert',
    message: clampStr(alert.message, 600) || 'Review business alert.',
    route: clampStr(alert.route, 200) || '/notifications',
    isRead: Boolean(alert.isRead),
    pushDelivered: Boolean(alert.pushDelivered),
    updatedAt: serverTimestamp(),
  };

  if (alert.shipmentId) payload.shipmentId = clampStr(alert.shipmentId, 128);
  if (alert.reportPeriod) payload.reportPeriod = clampStr(alert.reportPeriod, 64);
  if (alert.relatedEntityType) payload.relatedEntityType = alert.relatedEntityType;
  if (alert.relatedEntityId) payload.relatedEntityId = clampStr(alert.relatedEntityId, 160);
  if (alert.businessName) payload.businessName = clampStr(alert.businessName, 120);
  if (alert.recommendedAction) payload.recommendedAction = clampStr(alert.recommendedAction, 400);
  if (alert.aiExplanation) payload.aiExplanation = clampStr(alert.aiExplanation, 1200);
  if (alert.fingerprint) payload.fingerprint = clampStr(alert.fingerprint, 200);
  if (typeof alert.metricValue === 'number' && Number.isFinite(alert.metricValue)) {
    payload.metricValue = Math.max(-1e12, Math.min(1e12, alert.metricValue));
  }
  if (alert.currency) payload.currency = alert.currency;
  if (alert.dueDate && alert.dueDate.trim().length >= 8) {
    payload.dueDate = clampStr(alert.dueDate, 32);
  }
  return payload;
}

export async function reconcileAndPersistSmartAlerts(params: {
  businessId: string;
  candidates: BusinessNotification[];
  existing: BusinessNotification[];
}): Promise<{ createdCount: number; updatedCount: number; resolvedCount: number }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return { createdCount: 0, updatedCount: 0, resolvedCount: 0 };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { createdCount: 0, updatedCount: 0, resolvedCount: 0 };
  }

  const plan = reconcileSmartAlerts({
    businessId: params.businessId,
    candidates: params.candidates,
    existing: params.existing,
  });

  if (
    plan.toCreate.length === 0 &&
    plan.toUpdate.length === 0 &&
    plan.toResolve.length === 0
  ) {
    return { createdCount: 0, updatedCount: 0, resolvedCount: 0 };
  }

  const batch = writeBatch(db);
  let opCount = 0;

  for (const item of plan.toCreate) {
    if (opCount >= 400) break;
    const ref = doc(db, 'business_notifications', item.id);
    batch.set(ref, {
      ...buildPersistableNotificationFields(item),
      createdAt: serverTimestamp(),
    });
    opCount += 1;
  }

  for (const item of plan.toUpdate) {
    if (opCount >= 400) break;
    const ref = doc(db, 'business_notifications', item.id);
    const full = buildPersistableNotificationFields(item);
    const updatePatch: Record<string, unknown> = {
      isRead: full.isRead,
      pushDelivered: full.pushDelivered,
      status: full.status,
      title: full.title,
      message: full.message,
      severity: full.severity,
      priority: full.priority,
      route: full.route,
      updatedAt: serverTimestamp(),
    };
    if (full.recommendedAction) updatePatch.recommendedAction = full.recommendedAction;
    if (full.fingerprint) updatePatch.fingerprint = full.fingerprint;
    if (full.metricValue !== undefined) updatePatch.metricValue = full.metricValue;
    if (full.currency) updatePatch.currency = full.currency;
    if (full.dueDate) updatePatch.dueDate = full.dueDate;
    if (full.businessName) updatePatch.businessName = full.businessName;
    if (full.relatedEntityType) updatePatch.relatedEntityType = full.relatedEntityType;
    if (full.relatedEntityId) updatePatch.relatedEntityId = full.relatedEntityId;
    batch.update(ref, updatePatch);
    opCount += 1;
  }

  for (const item of plan.toResolve) {
    if (opCount >= 400) break;
    const ref = doc(db, 'business_notifications', item.id);
    batch.update(ref, {
      status: 'resolved',
      resolvedAtIso: (item.resolvedAtIso || new Date().toISOString()).slice(0, 40),
      resolvedBy: 'system_auto',
      updatedAt: serverTimestamp(),
    });
    opCount += 1;
  }

  try {
    if (opCount > 0) {
      await batch.commit();
    }
    return {
      createdCount: plan.toCreate.length,
      updatedCount: plan.toUpdate.length,
      resolvedCount: plan.toResolve.length,
    };
  } catch (err) {
    logDevWarn('Smart alert reconciliation write skipped', err);
    return { createdCount: 0, updatedCount: 0, resolvedCount: 0 };
  }
}

export async function resolveBusinessNotification(
  notifId: string,
  actorUid?: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'business_notifications', notifId), {
      status: 'resolved',
      isRead: true,
      resolvedAtIso: new Date().toISOString().slice(0, 40),
      resolvedBy: clampStr(actorUid || auth.currentUser?.uid || 'user', 128),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `business_notifications/${notifId}`);
  }
}

export async function dismissBusinessNotification(
  notifId: string,
  actorUid?: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'business_notifications', notifId), {
      status: 'dismissed',
      isRead: true,
      resolvedAtIso: new Date().toISOString().slice(0, 40),
      resolvedBy: clampStr(actorUid || auth.currentUser?.uid || 'user', 128),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `business_notifications/${notifId}`);
  }
}

export async function deleteBusinessNotification(notifId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'business_notifications', notifId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `business_notifications/${notifId}`);
  }
}

export async function emitNewSaleNotification(params: {
  businessId: string;
  businessName: string;
  ownerId: string;
  saleId: string;
  invoiceNumber?: string;
  customerName: string;
  totalAmountFormatted: string;
  totalAmount: number;
  currency: string;
  reportDate: string;
  language: SupportedLanguage;
  preferences?: NotificationPreferences | null;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (params.preferences && params.preferences.categories?.salesReports === false) return;

  const invoiceLabel = clampStr(params.invoiceNumber || params.saleId.slice(-6), 40);
  const cust = clampStr(params.customerName || 'Customer', 80);
  const amt = clampStr(params.totalAmountFormatted, 48);

  const title =
    params.language === 'sw'
      ? `Mauzo mapya · ${invoiceLabel}`
      : params.language === 'fr'
        ? `Nouvelle vente · ${invoiceLabel}`
        : `New sale · ${invoiceLabel}`;
  const message =
    params.language === 'sw'
      ? `${cust} amenunua kwa ${amt} (${params.businessName}).`
      : params.language === 'fr'
        ? `${cust} a effectué un achat de ${amt} (${params.businessName}).`
        : `${cust} completed a purchase of ${amt} (${params.businessName}).`;

  const notifId = `sale_${params.businessId}_${params.saleId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  const route = `/sales?view=receipts&search=${encodeURIComponent(invoiceLabel)}`;

  let pushDelivered = false;
  if (params.preferences?.pushEnabled) {
    try {
      const idToken = await user.getIdToken();
      const pushRes = await fetch('/api/notifications/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          title,
          body: message,
          category: 'sales_report',
          route,
          businessId: params.businessId,
          notificationId: notifId,
        }),
      });
      if (pushRes.ok) {
        const json = (await pushRes.json().catch(() => ({}))) as { successCount?: number };
        pushDelivered = Number(json.successCount || 0) > 0;
      }
    } catch {
      // Push backend is optional; in-app Firestore notification still persists cleanly
    }
  }

  try {
    await setDoc(doc(db, 'business_notifications', notifId), {
      id: notifId,
      ownerId: params.ownerId,
      businessId: params.businessId,
      businessName: clampStr(params.businessName, 120),
      reportId: `sale_${params.saleId}`.slice(0, 120),
      reportDate: clampStr(params.reportDate, 10),
      category: 'sales_report',
      severity: 'success',
      priority: 'low',
      status: 'active',
      relatedEntityType: 'sale',
      relatedEntityId: clampStr(params.saleId, 160),
      metricValue: Number.isFinite(params.totalAmount) ? Math.max(0, Math.min(1e12, params.totalAmount)) : 0,
      currency: params.currency,
      title: clampStr(title, 180),
      message: clampStr(message, 600),
      route: clampStr(route, 200),
      isRead: false,
      pushDelivered,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    logDevWarn('New sale notification skipped', err);
  }
}

export async function markNotificationPushDelivered(notifId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'business_notifications', notifId), {
      pushDelivered: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    logDevWarn('Could not mark pushDelivered flag', error);
  }
}

export async function reconcileDebtNotificationsAfterMutation(params: {
  debtId: string;
  businessId: string;
  isPaid?: boolean;
  dueDateChanged?: boolean;
  deleted?: boolean;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (!params.isPaid && !params.dueDateChanged && !params.deleted) return;

  try {
    const snap = await getDocs(
      query(
        collection(db, 'business_notifications'),
        where('businessId', '==', params.businessId),
        where('relatedEntityId', '==', params.debtId),
        limit(20),
      ),
    );
    const nowIso = new Date().toISOString().slice(0, 40);
    const batch = writeBatch(db);
    let count = 0;

    for (const d of snap.docs) {
      const data = d.data() as BusinessNotification;
      if (data.status === 'resolved' || data.status === 'dismissed') continue;
      batch.update(d.ref, {
        status: 'resolved',
        isRead: true,
        resolvedAtIso: nowIso,
        resolvedBy: 'system_auto',
        updatedAt: serverTimestamp(),
      });
      count += 1;
    }

    if (count > 0) {
      await batch.commit();
    }
  } catch (err) {
    logDevWarn('reconcileDebtNotificationsAfterMutation skipped', err);
  }
}

export interface SmartAlertAiAdviceResult {
  summary: string;
  immediateActions: string[];
  riskLevel: 'high' | 'medium' | 'low';
  model: string;
}

export async function requestSmartAlertAiAdvice(params: {
  idToken: string;
  businessId: string;
  businessName: string;
  ownerId: string;
  language: SupportedLanguage;
  currency: string;
  evaluation: BusinessSmartAlertEvaluation;
  focusAlert?: BusinessNotification | null;
}): Promise<SmartAlertAiAdviceResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 28_000);
  let res: Response;
  try {
    res = await fetch('/api/alerts/advise', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        businessId: params.businessId,
        businessName: params.businessName,
        ownerId: params.ownerId,
        language: params.language,
        currency: params.currency,
        focusAlert: params.focusAlert
          ? {
              id: params.focusAlert.id,
              category: params.focusAlert.category,
              severity: params.focusAlert.severity,
              title: params.focusAlert.title,
              message: params.focusAlert.message,
              metricValue: params.focusAlert.metricValue,
              dueDate: params.focusAlert.dueDate,
            }
          : undefined,
        snapshot: {
          reportDate: params.evaluation.reportDate,
          debtPortfolio: {
            totalCustomerDebts: params.evaluation.debtPortfolio.totalCustomerDebts,
            openDebtsCount: params.evaluation.debtPortfolio.openDebtsCount,
            overdueAmount: params.evaluation.debtPortfolio.overdueAmount,
            overdueCount: params.evaluation.debtPortfolio.overdueCount,
            dueTodayAmount: params.evaluation.debtPortfolio.dueTodayAmount,
            approachingAmount: params.evaluation.debtPortfolio.approachingAmount,
            paidDebtsAmount: params.evaluation.debtPortfolio.paidDebtsAmount,
            topDebtors: params.evaluation.debtPortfolio.debtors.slice(0, 6).map((d) => ({
              customerName: d.customerName,
              totalBalance: d.totalBalance,
              overdueBalance: d.overdueBalance,
              nextDueDate: d.nextDueDate,
            })),
          },
          obligationsSummary: {
            totalPayableAmount: params.evaluation.obligationsSummary.totalPayableAmount,
            overdueCount: params.evaluation.obligationsSummary.overdueCount,
            overdueAmount: params.evaluation.obligationsSummary.overdueAmount,
            upcomingCount: params.evaluation.obligationsSummary.upcomingCount,
            upcomingAmount: params.evaluation.obligationsSummary.upcomingAmount,
          },
          lowStockCount: params.evaluation.lowStockProducts.length,
          lowStockNames: params.evaluation.lowStockProducts.slice(0, 6).map((p) => `${p.name} (${p.quantity}/${p.minStockLevel} ${p.unit})`),
          expiringCount: params.evaluation.expiringProducts.length,
          expiringNames: params.evaluation.expiringProducts.slice(0, 6).map((e) => `${e.name} (${e.expiryDate})`),
          budgetStatus: params.evaluation.budgetStatus,
          salesComparison: params.evaluation.salesComparison,
          countsBySeverity: params.evaluation.countsBySeverity,
          unifiedDebtMetrics: params.evaluation.unifiedDebtMetrics,
          debtReminders: (params.evaluation.debtReminders || []).slice(0, 8).map((r) => ({
            debtType: r.debtType,
            counterpartyName: r.counterpartyName,
            remainingBalance: r.remainingBalance,
            dueDate: r.dueDate,
            urgency: r.urgency,
            message: r.message,
          })),
          topAlerts: params.evaluation.alerts.slice(0, 8).map((a) => ({
            category: a.category,
            severity: a.severity,
            title: a.title,
            message: a.message,
          })),
        },
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Smart Alert AI request timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  const rawText = await res.text().catch(() => '');
  let json: (Partial<SmartAlertAiAdviceResult> & { error?: string }) = {};
  if (rawText) {
    try {
      json = JSON.parse(rawText) as typeof json;
    } catch {
      json = {};
    }
  }
  if (!res.ok || !json.summary) {
    if (res.headers.get('x-vercel-error') || rawText.includes('FUNCTION_INVOCATION_FAILED')) {
      throw new Error('AI server encountered a deployment error. Please try again shortly.');
    }
    throw new Error(json.error || 'Failed to get AI alert advice.');
  }
  return {
    summary: json.summary,
    immediateActions: Array.isArray(json.immediateActions) ? json.immediateActions : [],
    riskLevel: json.riskLevel === 'high' || json.riskLevel === 'low' ? json.riskLevel : 'medium',
    model: json.model || 'gemini-4-hydrogen',
  };
}

export async function fetchAllBusinessesSmartAlertsPortfolio(params: {
  businesses: readonly Business[];
  uid: string;
  permissionsByBusinessId?: Record<string, BusinessMemberPermissions>;
  language: SupportedLanguage;
  activeEvaluation?: BusinessSmartAlertEvaluation | null;
}): Promise<MultiBusinessSmartAlertPortfolio> {
  const evaluations: BusinessSmartAlertEvaluation[] = [];

  await Promise.all(
    params.businesses.map(async (biz) => {
      if (params.activeEvaluation && params.activeEvaluation.businessId === biz.id) {
        evaluations.push(params.activeEvaluation);
        return;
      }

      const isOwner = biz.ownerId === params.uid;
      const perms = params.permissionsByBusinessId?.[biz.id];
      const canSales = isOwner || Boolean(perms?.sales || perms?.finance || perms?.reports);
      const canProducts = isOwner || Boolean(perms?.inventory || perms?.sales);
      const canFinance = isOwner || Boolean(perms?.finance || perms?.reports);
      const canPurchases = isOwner || Boolean(perms?.inventory || perms?.finance);
      const canShipments = isOwner || Boolean(perms?.logistics);
      const canCustomers = isOwner || Boolean(perms?.customers || perms?.sales);
      const canReports = isOwner || Boolean(perms?.reports);

      const canDebts = isOwner || Boolean(perms?.finance || perms?.sales || perms?.customers || perms?.reports);
      const [
        subSalesSnap,
        topSalesSnap,
        prodSnap,
        expSnap,
        incSnap,
        purSnap,
        shpSnap,
        custSnap,
        repSnap,
        weeklyRepSnap,
        prefSnap,
        debtSnap,
        debtPaySnap,
      ] = await Promise.all([
        canSales
          ? getDocs(query(collection(db, 'businesses', biz.id, 'sales'), limit(400))).catch(() => null)
          : Promise.resolve(null),
        canSales
          ? getDocs(query(collection(db, 'sales'), where('businessId', '==', biz.id), limit(400))).catch(() => null)
          : Promise.resolve(null),
        canProducts
          ? getDocs(query(collection(db, 'products'), where('businessId', '==', biz.id), limit(400))).catch(() => null)
          : Promise.resolve(null),
        canFinance
          ? getDocs(query(collection(db, 'expenses'), where('businessId', '==', biz.id), limit(400))).catch(() => null)
          : Promise.resolve(null),
        canFinance
          ? getDocs(query(collection(db, 'incomes'), where('businessId', '==', biz.id), limit(300))).catch(() => null)
          : Promise.resolve(null),
        canPurchases
          ? getDocs(query(collection(db, 'purchases'), where('businessId', '==', biz.id), limit(300))).catch(() => null)
          : Promise.resolve(null),
        canShipments
          ? getDocs(query(collection(db, 'shipments'), where('businessId', '==', biz.id), limit(200))).catch(() => null)
          : Promise.resolve(null),
        canCustomers
          ? getDocs(query(collection(db, 'customers'), where('businessId', '==', biz.id), limit(400))).catch(() => null)
          : Promise.resolve(null),
        canReports
          ? getDocs(query(collection(db, 'daily_business_reports'), where('businessId', '==', biz.id), limit(5))).catch(() => null)
          : Promise.resolve(null),
        canReports
          ? getDocs(query(collection(db, 'weekly_business_reports'), where('businessId', '==', biz.id), limit(6))).catch(() => null)
          : Promise.resolve(null),
        canReports
          ? getDocs(query(collection(db, 'notification_preferences'), where('businessId', '==', biz.id), limit(1))).catch(() => null)
          : Promise.resolve(null),
        canDebts
          ? getDocs(query(collection(db, 'debts'), where('businessId', '==', biz.id), limit(400))).catch(() => null)
          : Promise.resolve(null),
        canDebts
          ? getDocs(query(collection(db, 'debt_payments'), where('businessId', '==', biz.id), limit(500))).catch(() => null)
          : Promise.resolve(null),
      ]);

      const subSales = subSalesSnap ? subSalesSnap.docs.map((d) => d.data() as Sale) : [];
      const topSales = topSalesSnap ? topSalesSnap.docs.map((d) => d.data() as Sale) : [];
      const sales = mergeSalesRecords(subSales, topSales);
      const products = prodSnap ? prodSnap.docs.map((d) => d.data() as Product) : [];
      const expenses = expSnap ? expSnap.docs.map((d) => d.data() as Expense) : [];
      const incomes = incSnap ? incSnap.docs.map((d) => d.data() as Income) : [];
      const purchases = purSnap ? purSnap.docs.map((d) => d.data() as Purchase) : [];
      const shipments = shpSnap ? shpSnap.docs.map((d) => d.data() as Shipment) : [];
      const customers = custSnap ? custSnap.docs.map((d) => d.data() as Customer) : [];
      const debts = debtSnap ? debtSnap.docs.map((d) => d.data() as DebtRecord) : [];
      const debtPayments = debtPaySnap ? debtPaySnap.docs.map((d) => d.data() as DebtPaymentRecord) : [];
      const reports = repSnap
        ? repSnap.docs
            .map((d) => d.data() as DailyBusinessReport)
            .sort((a, b) => (b.reportDate || '').localeCompare(a.reportDate || ''))
        : [];
      const latestClosedWeeklyReport = weeklyRepSnap
        ? weeklyRepSnap.docs
            .map((d) => d.data() as WeeklyBusinessReport)
            .filter((r) => r.status === 'closed')
            .sort((a, b) => (b.weekStartDate || '').localeCompare(a.weekStartDate || ''))[0] || null
        : null;
      const prefs = prefSnap && prefSnap.docs[0]
        ? (prefSnap.docs[0].data() as NotificationPreferences)
        : null;

      evaluations.push(
        evaluateSmartBusinessAlerts({
          business: biz,
          ownerId: biz.ownerId,
          products,
          sales,
          purchases,
          expenses,
          debts,
          debtPayments,
          incomes,
          shipments,
          customers,
          latestReport: reports[0] || null,
          latestWeeklyReport: latestClosedWeeklyReport,
          preferences: prefs,
          language: params.language,
        }),
      );
    }),
  );

  // Preserve original business order for deterministic rows
  const orderIndex = new Map(params.businesses.map((b, i) => [b.id, i]));
  evaluations.sort(
    (a, b) => (orderIndex.get(a.businessId) ?? 0) - (orderIndex.get(b.businessId) ?? 0),
  );

  return aggregateMultiBusinessAlerts(evaluations);
}
