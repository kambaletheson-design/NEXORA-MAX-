// api/_app.ts
import express from "express";
import crypto7 from "node:crypto";
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

// shared/dailyReportCalculator.ts
var DEFAULT_DAILY_NOTIFICATION_TIME = "07:00";
function round2(n) {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}
function formatMoneySimple(amount, currency) {
  const zeroDec = currency === "KES" || currency === "TZS" || currency === "UGX" || currency === "JPY";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: zeroDec ? 0 : 2,
      maximumFractionDigits: 2
    }).format(Number.isFinite(amount) ? amount : 0);
  } catch {
    return `${currency} ${round2(amount)}`;
  }
}
function getBusinessDateAndTime(timezone = "Africa/Dar_es_Salaam", now = /* @__PURE__ */ new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "Africa/Dar_es_Salaam",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(now);
    const y2 = parts.find((p) => p.type === "year")?.value;
    const m2 = parts.find((p) => p.type === "month")?.value;
    const d2 = parts.find((p) => p.type === "day")?.value;
    const hRaw = parts.find((p) => p.type === "hour")?.value;
    const minRaw = parts.find((p) => p.type === "minute")?.value;
    if (y2 && m2 && d2 && hRaw && minRaw) {
      const hourNum = Number(hRaw) % 24;
      const minNum = Number(minRaw);
      const hh2 = String(hourNum).padStart(2, "0");
      const mm2 = String(minNum).padStart(2, "0");
      const greetingPeriod = hourNum < 12 ? "morning" : hourNum < 17 ? "afternoon" : "evening";
      return {
        isoDate: `${y2}-${m2}-${d2}`,
        timeHHMM: `${hh2}:${mm2}`,
        hour: hourNum,
        minute: minNum,
        greetingPeriod
      };
    }
  } catch {
  }
  const hour = now.getUTCHours();
  const minute = now.getUTCMinutes();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");
  return {
    isoDate: `${y}-${m}-${d}`,
    timeHHMM: `${hh}:${mm}`,
    hour,
    minute,
    greetingPeriod: hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening"
  };
}
function isValidPreferredTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test((value || "").trim());
}
function isScheduleDue(preferredTime, timezone = "Africa/Dar_es_Salaam", lastSentDate, now = /* @__PURE__ */ new Date()) {
  const { isoDate, hour, minute } = getBusinessDateAndTime(timezone, now);
  if (lastSentDate && lastSentDate.slice(0, 10) >= isoDate) {
    return false;
  }
  const cleanTime = isValidPreferredTime(preferredTime) ? preferredTime.trim() : DEFAULT_DAILY_NOTIFICATION_TIME;
  const [prefH, prefM] = cleanTime.split(":").map(Number);
  const currentTotalMinutes = hour * 60 + minute;
  const preferredTotalMinutes = prefH * 60 + prefM;
  return currentTotalMinutes >= preferredTotalMinutes;
}
function addDaysIso(isoDate, deltaDays) {
  const dt = /* @__PURE__ */ new Date(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function diffDaysIso(earlierIso, laterIso) {
  const a = (/* @__PURE__ */ new Date(`${earlierIso.slice(0, 10)}T12:00:00Z`)).getTime();
  const b = (/* @__PURE__ */ new Date(`${laterIso.slice(0, 10)}T12:00:00Z`)).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 864e5);
}
function isIsoDateLike(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value.trim());
}
function priorityToSeverity(priority) {
  if (priority === "high") return "critical";
  if (priority === "medium") return "warning";
  return "info";
}
function computeDailyBusinessMetrics(input) {
  const targetDate = input.reportDate || getBusinessDateAndTime(input.timezone).isoDate;
  const previousDayDate = addDaysIso(targetDate, -1);
  const reportPeriod = `${targetDate} (vs ${previousDayDate})`;
  const incomes = input.incomes || [];
  const purchases = input.purchases || [];
  const shipments = input.shipments || [];
  const crops = input.crops || [];
  const dailySales = input.sales.filter((s) => (s.saleDate || "").slice(0, 10) === targetDate);
  const dailyExpenses = input.expenses.filter((e) => (e.expenseDate || "").slice(0, 10) === targetDate);
  const dailyIncomes = incomes.filter((i) => (i.incomeDate || "").slice(0, 10) === targetDate);
  const totalDailySales = round2(dailySales.reduce((acc, s) => acc + Number(s.totalAmount || 0), 0));
  const otherDailyIncome = round2(dailyIncomes.reduce((acc, i) => acc + Number(i.amount || 0), 0));
  const dailyCogs = round2(dailySales.reduce((acc, s) => acc + Number(s.totalCost || 0), 0));
  const totalDailyExpenses = round2(dailyExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0));
  const dailyProfitOrLoss = round2(totalDailySales + otherDailyIncome - dailyCogs - totalDailyExpenses);
  const prevSales = input.sales.filter((s) => (s.saleDate || "").slice(0, 10) === previousDayDate);
  const prevExpenses = input.expenses.filter((e) => (e.expenseDate || "").slice(0, 10) === previousDayDate);
  const prevIncomes = incomes.filter((i) => (i.incomeDate || "").slice(0, 10) === previousDayDate);
  const prevTotalSales = round2(prevSales.reduce((acc, s) => acc + Number(s.totalAmount || 0), 0));
  const prevOtherIncome = round2(prevIncomes.reduce((acc, i) => acc + Number(i.amount || 0), 0));
  const prevCogs = round2(prevSales.reduce((acc, s) => acc + Number(s.totalCost || 0), 0));
  const prevTotalExpenses = round2(prevExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0));
  const prevProfitOrLoss = round2(prevTotalSales + prevOtherIncome - prevCogs - prevTotalExpenses);
  const salesDelta = round2(totalDailySales - prevTotalSales);
  const salesChangePct = prevTotalSales > 0 ? round2((totalDailySales - prevTotalSales) / prevTotalSales * 100) : null;
  const expensesDelta = round2(totalDailyExpenses - prevTotalExpenses);
  const expensesChangePct = prevTotalExpenses > 0 ? round2((totalDailyExpenses - prevTotalExpenses) / prevTotalExpenses * 100) : null;
  const profitDelta = round2(dailyProfitOrLoss - prevProfitOrLoss);
  const previousDaySummary = {
    reportDate: previousDayDate,
    totalSales: prevTotalSales,
    salesCount: prevSales.length,
    otherIncome: prevOtherIncome,
    cogs: prevCogs,
    totalExpenses: prevTotalExpenses,
    expensesCount: prevExpenses.length,
    profitOrLoss: prevProfitOrLoss,
    salesDelta,
    salesChangePct,
    expensesDelta,
    expensesChangePct,
    profitDelta
  };
  const activeProducts = input.products.filter((p) => p.status !== "archived");
  const productById = new Map(activeProducts.map((p) => [p.id, p]));
  const soldMap = /* @__PURE__ */ new Map();
  for (const sale of dailySales) {
    for (const item of sale.items || []) {
      const prod = productById.get(item.productId);
      const prev = soldMap.get(item.productId);
      if (prev) {
        prev.unitsSold = round2(prev.unitsSold + Number(item.quantity || 0));
        prev.revenue = round2(prev.revenue + Number(item.lineTotal || 0));
      } else {
        soldMap.set(item.productId, {
          productId: item.productId,
          name: String(item.productName || prod?.name || "Item").slice(0, 140),
          sku: String(item.sku || prod?.sku || "SKU").slice(0, 64),
          unitsSold: round2(Number(item.quantity || 0)),
          revenue: round2(Number(item.lineTotal || 0)),
          remainingStock: round2(Number(prod?.quantity ?? 0)),
          unit: String(prod?.unit || "pcs").slice(0, 32)
        });
      }
    }
  }
  const productsSold = Array.from(soldMap.values()).sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold).slice(0, 50);
  const lowStockProducts = activeProducts.filter((p) => Number(p.quantity || 0) <= Number(p.minStockLevel || 0)).sort((a, b) => Number(a.quantity || 0) - Number(b.quantity || 0)).slice(0, 50).map((p) => ({
    productId: p.id,
    name: String(p.name).slice(0, 140),
    sku: String(p.sku).slice(0, 64),
    quantity: round2(Number(p.quantity || 0)),
    minStockLevel: round2(Number(p.minStockLevel || 0)),
    unit: String(p.unit || "pcs").slice(0, 32)
  }));
  const outOfStockCount = activeProducts.filter((p) => Number(p.quantity || 0) <= 0).length;
  const totalRemainingStockUnits = round2(
    activeProducts.reduce((acc, p) => acc + Math.max(0, Number(p.quantity || 0)), 0)
  );
  let productsWithCostCount = 0;
  let computedStockValue = 0;
  for (const prod of activeProducts) {
    const qty = Math.max(0, Number(prod.quantity || 0));
    const cost = typeof prod.costPrice === "number" && Number.isFinite(prod.costPrice) ? prod.costPrice : 0;
    if (cost > 0) {
      productsWithCostCount += 1;
      computedStockValue += qty * cost;
    }
  }
  const hasReliableStockCostData = productsWithCostCount > 0;
  const availableStockValue = hasReliableStockCostData ? round2(computedStockValue) : null;
  const lookback30Start = addDaysIso(targetDate, -29);
  const salesUpToReport = input.sales.filter((s) => {
    const d = (s.saleDate || "").slice(0, 10);
    return isIsoDateLike(d) && d <= targetDate;
  });
  const sales30d = salesUpToReport.filter((s) => (s.saleDate || "").slice(0, 10) >= lookback30Start);
  let earliestSaleDate = null;
  for (const s of salesUpToReport) {
    const d = s.saleDate.slice(0, 10);
    if (!earliestSaleDate || d < earliestSaleDate) earliestSaleDate = d;
  }
  const workspaceHistoryDays = earliestSaleDate ? diffDaysIso(earliestSaleDate, targetDate) + 1 : 0;
  const hasSufficientHistoryForSlowMovers = workspaceHistoryDays >= 14 && sales30d.length >= 5;
  const velocityByProduct = /* @__PURE__ */ new Map();
  for (const s of salesUpToReport) {
    const saleD = s.saleDate.slice(0, 10);
    const in30d = saleD >= lookback30Start;
    for (const item of s.items || []) {
      const qty = Math.max(0, Number(item.quantity || 0));
      if (qty <= 0) continue;
      let acc = velocityByProduct.get(item.productId);
      if (!acc) {
        acc = {
          unitsSold30d: 0,
          saleDates30d: /* @__PURE__ */ new Set(),
          earliestDate30d: null,
          lastSoldDate: null
        };
        velocityByProduct.set(item.productId, acc);
      }
      if (!acc.lastSoldDate || saleD > acc.lastSoldDate) {
        acc.lastSoldDate = saleD;
      }
      if (in30d) {
        acc.unitsSold30d = round2(acc.unitsSold30d + qty);
        acc.saleDates30d.add(saleD);
        if (!acc.earliestDate30d || saleD < acc.earliestDate30d) {
          acc.earliestDate30d = saleD;
        }
      }
    }
  }
  const rawForecastRows = activeProducts.map((p) => {
    const qty = round2(Math.max(0, Number(p.quantity || 0)));
    const minLvl = round2(Math.max(0, Number(p.minStockLevel || 0)));
    const acc = velocityByProduct.get(p.id);
    const unitsSold30d = acc?.unitsSold30d ?? 0;
    const activeSaleDays30d = acc?.saleDates30d.size ?? 0;
    const lastSoldDate = acc?.lastSoldDate ?? null;
    const dataSufficiency = activeSaleDays30d >= 2 && unitsSold30d > 0 ? "sufficient" : "insufficient_history";
    let avgDailyUnitsSold = null;
    let estimatedDaysRemaining = null;
    let suggestedRestockQty = null;
    if (dataSufficiency === "sufficient" && acc?.earliestDate30d) {
      const spanDays = Math.max(7, Math.min(30, diffDaysIso(acc.earliestDate30d, targetDate) + 1));
      avgDailyUnitsSold = round2(unitsSold30d / spanDays);
      if (avgDailyUnitsSold > 0) {
        estimatedDaysRemaining = qty <= 0 ? 0 : round2(qty / avgDailyUnitsSold);
        const targetCoverUnits = Math.max(Math.ceil(avgDailyUnitsSold * 14), Math.ceil(minLvl * 1.5));
        if (qty <= 0 || qty <= minLvl || estimatedDaysRemaining <= 14) {
          suggestedRestockQty = Math.max(0, Math.ceil(targetCoverUnits - qty));
        } else {
          suggestedRestockQty = 0;
        }
      }
    }
    return {
      p,
      qty,
      minLvl,
      unitsSold30d,
      activeSaleDays30d,
      avgDailyUnitsSold,
      estimatedDaysRemaining,
      suggestedRestockQty,
      dataSufficiency,
      lastSoldDate
    };
  });
  const activeVelocities = rawForecastRows.map((r) => r.avgDailyUnitsSold).filter((v) => v !== null && v > 0).sort((a, b) => a - b);
  const medianVelocity = activeVelocities.length > 0 ? activeVelocities[Math.floor(activeVelocities.length / 2)] : 0;
  const allForecastItems = rawForecastRows.map((row) => {
    const {
      p,
      qty,
      minLvl,
      unitsSold30d,
      activeSaleDays30d,
      avgDailyUnitsSold,
      estimatedDaysRemaining,
      suggestedRestockQty,
      dataSufficiency,
      lastSoldDate
    } = row;
    const isOutOfStock = qty <= 0;
    const isLowStock = qty > 0 && qty <= minLvl;
    const isRunningOutSoon = !isOutOfStock && estimatedDaysRemaining !== null && estimatedDaysRemaining <= 7;
    const isApproachingLow = !isOutOfStock && !isLowStock && (minLvl > 0 && qty <= minLvl * 1.35 || estimatedDaysRemaining !== null && estimatedDaysRemaining <= 10);
    const isSlowMoving = hasSufficientHistoryForSlowMovers && qty > 0 && (unitsSold30d === 0 || avgDailyUnitsSold !== null && medianVelocity > 0 && avgDailyUnitsSold < medianVelocity * 0.25);
    let status = "healthy";
    if (isOutOfStock) status = "out_of_stock";
    else if (isRunningOutSoon) status = "running_out_soon";
    else if (isLowStock) status = "low_stock";
    else if (isApproachingLow) status = "approaching_low";
    else if (isSlowMoving) status = "slow_moving";
    let priority = "low";
    if (isOutOfStock || estimatedDaysRemaining !== null && estimatedDaysRemaining <= 3) {
      priority = "high";
    } else if (isLowStock || isRunningOutSoon || isApproachingLow || isSlowMoving) {
      priority = "medium";
    }
    let note = "";
    if (isOutOfStock) {
      note = dataSufficiency === "sufficient" && suggestedRestockQty ? `Out of stock. Historical demand suggests restocking ${suggestedRestockQty} ${p.unit} (14-day cover).` : "Out of stock. Insufficient historical sales data to forecast restock quantity.";
    } else if (isRunningOutSoon && estimatedDaysRemaining !== null) {
      note = `Estimated ~${estimatedDaysRemaining} day(s) of stock left at ${avgDailyUnitsSold} ${p.unit}/day.${suggestedRestockQty ? ` Suggested restock: ${suggestedRestockQty} ${p.unit}.` : ""}`;
    } else if (isLowStock || isApproachingLow) {
      note = dataSufficiency === "sufficient" && estimatedDaysRemaining !== null ? `Stock near threshold (${qty}/${minLvl} ${p.unit}), ~${estimatedDaysRemaining} day(s) remaining.` : `At or approaching minimum threshold (${qty}/${minLvl} ${p.unit}). Insufficient sales history for days-left forecast.`;
    } else if (isSlowMoving) {
      note = unitsSold30d === 0 ? `No sales recorded in the last 30 days while ${qty} ${p.unit} remain in stock.` : `Unusually slow turnover (${unitsSold30d} ${p.unit} in 30 days vs median pace). Consider reviewing pricing or promotions.`;
    } else if (dataSufficiency === "insufficient_history") {
      note = "Insufficient historical sales data (fewer than 2 sale days in last 30 days) for demand forecasting.";
    } else {
      note = `Healthy stock (~${estimatedDaysRemaining} day(s) cover at ${avgDailyUnitsSold} ${p.unit}/day).`;
    }
    return {
      productId: p.id,
      name: String(p.name).slice(0, 140),
      sku: String(p.sku).slice(0, 64),
      unit: String(p.unit || "pcs").slice(0, 32),
      currentStock: qty,
      minStockLevel: minLvl,
      unitsSold30d,
      activeSaleDays30d,
      avgDailyUnitsSold,
      estimatedDaysRemaining,
      suggestedRestockQty,
      dataSufficiency,
      status,
      isApproachingLow: isLowStock || isApproachingLow,
      isRunningOutSoon,
      isSlowMoving,
      lastSoldDate,
      priority,
      note,
      route: "/inventory"
    };
  });
  const priorityRank = { high: 0, medium: 1, low: 2 };
  const statusRank = {
    out_of_stock: 0,
    running_out_soon: 1,
    low_stock: 2,
    approaching_low: 3,
    slow_moving: 4,
    healthy: 5
  };
  const stockForecasts = [...allForecastItems].sort(
    (a, b) => priorityRank[a.priority] - priorityRank[b.priority] || statusRank[a.status] - statusRank[b.status] || (a.estimatedDaysRemaining ?? 9999) - (b.estimatedDaysRemaining ?? 9999)
  ).slice(0, 50);
  const slowMovingProducts = allForecastItems.filter((f) => f.isSlowMoving).slice(0, 30);
  const stockForecastSummary = {
    sufficientHistoryProductsCount: allForecastItems.filter((f) => f.dataSufficiency === "sufficient").length,
    insufficientHistoryProductsCount: allForecastItems.filter(
      (f) => f.dataSufficiency === "insufficient_history"
    ).length,
    approachingLowCount: allForecastItems.filter((f) => f.isApproachingLow).length,
    runningOutSoonCount: allForecastItems.filter((f) => f.isRunningOutSoon).length,
    slowMovingCount: slowMovingProducts.length,
    hasSufficientHistoryForSlowMovers
  };
  const lookbackStart = addDaysIso(targetDate, -14);
  const priorExpenses = input.expenses.filter((e) => {
    const d = (e.expenseDate || "").slice(0, 10);
    return d >= lookbackStart && d < targetDate;
  });
  const distinctPriorDays = new Set(priorExpenses.map((e) => e.expenseDate.slice(0, 10)));
  const priorTotal = priorExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0);
  const baselineDailyExpenseAvg = distinctPriorDays.size > 0 ? round2(priorTotal / distinctPriorDays.size) : 0;
  let expenseChangePct = 0;
  if (baselineDailyExpenseAvg > 0 && totalDailyExpenses > 0) {
    expenseChangePct = round2(
      (totalDailyExpenses - baselineDailyExpenseAvg) / baselineDailyExpenseAvg * 100
    );
  }
  const catTotals = /* @__PURE__ */ new Map();
  for (const exp of dailyExpenses) {
    catTotals.set(exp.category, round2((catTotals.get(exp.category) ?? 0) + Number(exp.amount || 0)));
  }
  const expenseCategoriesToday = Array.from(catTotals.entries()).map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
  const unpaidSales = input.sales.filter((s) => Number(s.balanceDue || 0) > 0);
  const outstandingDebts = round2(
    unpaidSales.reduce((acc, s) => acc + Number(s.balanceDue || 0), 0)
  );
  const unpaidPurchases = purchases.filter((p) => p.paymentStatus === "unpaid");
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
    const saleDate = (s.saleDate || targetDate).slice(0, 10);
    const cleanDueDate = isIsoDateLike(s.dueDate) ? s.dueDate.trim().slice(0, 10) : null;
    const phoneSuffix = s.customerPhone ? ` (${s.customerPhone})` : "";
    let status = "no_due_date";
    let daysDelta = 0;
    let priority = "low";
    let recommendedAction = "";
    if (cleanDueDate) {
      daysDelta = diffDaysIso(cleanDueDate, targetDate);
      if (daysDelta > 0) {
        status = "overdue";
        priority = "high";
        overdueCount += 1;
        overdueAmount = round2(overdueAmount + amountDue);
        recommendedAction = `Follow up immediately with ${s.customerName}${phoneSuffix} \u2014 invoice ${s.invoiceNumber} is ${daysDelta} day(s) overdue.`;
      } else if (daysDelta === 0) {
        status = "due_today";
        priority = "high";
        dueTodayCount += 1;
        dueTodayAmount = round2(dueTodayAmount + amountDue);
        recommendedAction = `Send a payment reminder to ${s.customerName}${phoneSuffix} today for invoice ${s.invoiceNumber}.`;
      } else if (daysDelta >= -7) {
        status = "approaching";
        priority = "medium";
        approachingCount += 1;
        approachingAmount = round2(approachingAmount + amountDue);
        recommendedAction = `Prepare courtesy reminder for ${s.customerName}${phoneSuffix}; due in ${Math.abs(daysDelta)} day(s) on ${cleanDueDate}.`;
      } else {
        status = "approaching";
        priority = "low";
        approachingCount += 1;
        approachingAmount = round2(approachingAmount + amountDue);
        recommendedAction = `Scheduled payment due on ${cleanDueDate} (${Math.abs(daysDelta)} day(s) remaining).`;
      }
    } else {
      const ageDays = Math.max(0, diffDaysIso(saleDate, targetDate));
      status = "no_due_date";
      daysDelta = ageDays;
      priority = ageDays >= 14 ? "medium" : "low";
      noDueDateCount += 1;
      noDueDateAmount = round2(noDueDateAmount + amountDue);
      recommendedAction = ageDays >= 14 ? `Contact ${s.customerName}${phoneSuffix} to settle ${s.invoiceNumber} (open ${ageDays} days; no due date set).` : `Confirm a repayment date with ${s.customerName}${phoneSuffix} for ${s.invoiceNumber} (no due date set).`;
    }
    return {
      saleId: s.id,
      invoiceNumber: s.invoiceNumber,
      customerName: s.customerName,
      ...s.customerPhone ? { customerPhone: s.customerPhone } : {},
      amountDue,
      saleDate,
      dueDate: cleanDueDate,
      status,
      daysDelta,
      priority,
      recommendedAction,
      route: `/reports?section=debts`
    };
  });
  const debtStatusRank = {
    overdue: 0,
    due_today: 1,
    approaching: 2,
    no_due_date: 3
  };
  debtAlertsAll.sort(
    (a, b) => priorityRank[a.priority] - priorityRank[b.priority] || debtStatusRank[a.status] - debtStatusRank[b.status] || b.amountDue - a.amountDue
  );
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
    alerts: debtAlertsAll.slice(0, 30)
  };
  const importantChanges = [];
  if (overdueCount > 0) {
    importantChanges.push(
      `${overdueCount} overdue customer debt(s) totaling ${formatMoneySimple(overdueAmount, input.currency)} require urgent follow-up.`
    );
  }
  if (dueTodayCount > 0) {
    importantChanges.push(
      `${dueTodayCount} customer invoice(s) totaling ${formatMoneySimple(dueTodayAmount, input.currency)} are due today (${targetDate}).`
    );
  }
  if (outOfStockCount > 0) {
    importantChanges.push(`${outOfStockCount} product(s) are completely out of stock.`);
  }
  if (stockForecastSummary.runningOutSoonCount > 0) {
    importantChanges.push(
      `${stockForecastSummary.runningOutSoonCount} product(s) are forecast to run out within 7 days based on recent sales pace.`
    );
  }
  if (lowStockProducts.length > outOfStockCount) {
    importantChanges.push(
      `${lowStockProducts.length - outOfStockCount} additional product(s) are at or below minimum stock levels.`
    );
  }
  if (slowMovingProducts.length > 0) {
    importantChanges.push(
      `${slowMovingProducts.length} product(s) show unusually slow sales over the last 30 days.`
    );
  }
  if (baselineDailyExpenseAvg > 0 && expenseChangePct >= 20) {
    importantChanges.push(
      `Daily expenses increased by ${expenseChangePct}% compared to your recent daily average (${formatMoneySimple(baselineDailyExpenseAvg, input.currency)}).`
    );
  }
  if (salesChangePct !== null && Math.abs(salesChangePct) >= 15) {
    importantChanges.push(
      `Sales changed by ${salesChangePct > 0 ? "+" : ""}${salesChangePct}% vs previous day (${previousDayDate}: ${formatMoneySimple(prevTotalSales, input.currency)}).`
    );
  } else if (dailySales.length > 0) {
    importantChanges.push(
      `${dailySales.length} sale transaction(s) recorded today totaling ${formatMoneySimple(totalDailySales, input.currency)}.`
    );
  }
  if (unpaidSales.length > 0 && overdueCount === 0 && dueTodayCount === 0) {
    importantChanges.push(
      `${unpaidSales.length} customer invoice(s) have ${formatMoneySimple(outstandingDebts, input.currency)} balance due.`
    );
  }
  if (unpaidPurchases.length > 0) {
    const unpaidSum = round2(unpaidPurchases.reduce((acc, p) => acc + Number(p.totalCost || 0), 0));
    importantChanges.push(
      `${unpaidPurchases.length} supplier purchase order(s) remain unpaid (${formatMoneySimple(unpaidSum, input.currency)}).`
    );
  }
  const soonIso = addDaysIso(targetDate, 3);
  const dueShipments = shipments.filter(
    (s) => (s.status === "pending" || s.status === "in_transit") && s.scheduledDate <= soonIso
  );
  if (dueShipments.length > 0) {
    importantChanges.push(
      `${dueShipments.length} cargo shipment(s) are scheduled or due within 3 days.`
    );
  }
  const dueCrops = crops.filter(
    (c) => c.status !== "harvested" && c.expectedHarvestDate >= targetDate && c.expectedHarvestDate <= addDaysIso(targetDate, 7)
  );
  if (dueCrops.length > 0) {
    importantChanges.push(
      `${dueCrops.length} crop cycle(s) reach expected harvest within 7 days.`
    );
  }
  if (importantChanges.length === 0) {
    importantChanges.push(
      `No critical stockouts, expense spikes, or overdue schedules detected on ${targetDate}.`
    );
  }
  return {
    businessId: input.businessId,
    businessName: input.businessName,
    ownerId: input.ownerId,
    reportDate: targetDate,
    reportPeriod,
    timezone: input.timezone || "Africa/Dar_es_Salaam",
    currency: input.currency || "USD",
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
    unpaidPurchasesCount: unpaidPurchases.length,
    debtSummary,
    stockForecasts,
    slowMovingProducts,
    stockForecastSummary,
    importantChanges: importantChanges.slice(0, 15),
    expenseCategoriesToday
  };
}
function buildFallbackDailyAiInsights(metrics, language = "en") {
  const cur = metrics.currency;
  const salesStr = formatMoneySimple(metrics.totalDailySales, cur);
  const expStr = formatMoneySimple(metrics.totalDailyExpenses, cur);
  const profitStr = formatMoneySimple(metrics.dailyProfitOrLoss, cur);
  const prevSalesStr = formatMoneySimple(metrics.previousDaySummary.totalSales, cur);
  const isSw = language === "sw";
  const isStarterStage = metrics.salesCount === 0 && metrics.expensesCount === 0 && metrics.previousDaySummary.salesCount === 0 && metrics.previousDaySummary.expensesCount === 0 && metrics.unpaidSalesCount === 0;
  const urgentDebts = metrics.debtSummary.alerts.filter(
    (d) => d.status === "overdue" || d.status === "due_today"
  );
  const restockForecasts = metrics.stockForecasts.filter(
    (f) => f.status !== "healthy" && f.status !== "slow_moving"
  );
  if (isSw) {
    const stockRecsSw = [];
    for (const f of restockForecasts.slice(0, 4)) {
      if (f.dataSufficiency === "sufficient" && f.suggestedRestockQty && f.suggestedRestockQty > 0) {
        stockRecsSw.push(
          `Agiza tena ${f.name} (SKU ${f.sku}): imebaki ${f.currentStock} ${f.unit}${f.estimatedDaysRemaining !== null ? ` (~siku ${f.estimatedDaysRemaining})` : ""}; pendekezo la kuagiza: ${f.suggestedRestockQty} ${f.unit}.`
        );
      } else {
        stockRecsSw.push(
          `Angalia ${f.name} (SKU ${f.sku}): imebaki ${f.currentStock} ${f.unit} dhidi ya kiwango cha chini ${f.minStockLevel}. Data ya mauzo ya kihistoria haitoshi kukadiria siku zilizobaki.`
        );
      }
    }
    if (metrics.slowMovingProducts.length > 0) {
      const slow = metrics.slowMovingProducts[0];
      stockRecsSw.push(
        `Kagua ${slow.name} yenye mwendo mdogo wa mauzo (${slow.unitsSold30d} ${slow.unit} ndani ya siku 30, zimebaki ${slow.currentStock} ${slow.unit}).`
      );
    }
    if (stockRecsSw.length === 0) {
      stockRecsSw.push(
        metrics.activeProductCount === 0 ? "Ongeza bidhaa za mwanzo kwenye Stoo ili uweze kufuatilia idadi zilizobaki na utabiri wa mahitaji." : "Stoo zote zinazotumika ziko juu ya kiwango cha chini kilichowekwa."
      );
    }
    const suggestionsSw = [];
    if (urgentDebts.length > 0) {
      const firstDebt = urgentDebts[0];
      suggestionsSw.push(
        `Fuatilia mara moja deni la ${firstDebt.customerName} (${formatMoneySimple(firstDebt.amountDue, cur)}, ankara ${firstDebt.invoiceNumber}).`
      );
    } else if (metrics.unpaidSalesCount > 0) {
      suggestionsSw.push(
        `Fuatilia ankara ${metrics.unpaidSalesCount} zenye salio la ${formatMoneySimple(metrics.outstandingDebts, cur)}.`
      );
    }
    if (restockForecasts.length > 0) {
      suggestionsSw.push(
        `Weka oda za manunuzi kwa bidhaa ${restockForecasts.length} zinazokaribia kuisha au zilizo chini ya kiwango.`
      );
    }
    if (metrics.slowMovingProducts.length > 0) {
      suggestionsSw.push(
        `Kagua bei au matangazo kwa bidhaa ${metrics.slowMovingProducts.length} zinazotoka taratibu.`
      );
    }
    if (metrics.expenseChangePct >= 20) {
      suggestionsSw.push(
        `Kagua matumizi yaliyoongezeka kwa ${metrics.expenseChangePct}% (${expStr}) dhidi ya wastani wa kila siku.`
      );
    }
    if (suggestionsSw.length === 0) {
      suggestionsSw.push(
        isStarterStage ? "Sajili bidhaa zako na rekodi mauzo ya kwanza ili kufungua uchambuzi kamili wa kila siku." : "Endelea kurekodi mauzo na matumizi kila siku ili kuboresha utabiri wa stoo na mtiririko wa fedha."
      );
    }
    return {
      headline: isStarterStage ? `Biashara yako iko mwanzoni \xB7 ${metrics.businessName} (${metrics.reportDate})` : `Ripoti ya Kila Siku \xB7 ${metrics.businessName} (${metrics.reportDate})`,
      dailyInsight: isStarterStage ? `Biashara yako iko mwanzoni \u2014 hakuna mauzo wala matumizi yaliyorekodiwa leo (${metrics.reportDate}). Kuna bidhaa ${metrics.activeProductCount} na jumla ya vipande ${metrics.totalRemainingStockUnits} stoo. Hivi ndivyo vya kufanya: sajili bidhaa zako kuu, weka bei za kuuza, na rekodi mauzo yako ya kwanza.` : `Mauzo ya leo ni ${salesStr} (${metrics.salesCount} ankara, jana ilikuwa ${prevSalesStr}), matumizi ${expStr}, na matokeo halisi ya leo ni ${profitStr}.`,
      salesAnalysis: metrics.productsSold.length > 0 ? `Bidhaa ${metrics.productsSold.length} ziliuzwa leo. Kinara wa mauzo: ${metrics.productsSold[0].name} (${metrics.productsSold[0].unitsSold} ${metrics.productsSold[0].unit}).` : `Hakuna mauzo bado kwa tarehe ${metrics.reportDate} (jana ${metrics.previousDaySummary.reportDate}: ${prevSalesStr}).`,
      expenseAnalysis: metrics.expenseChangePct >= 20 ? `Matumizi ya leo (${expStr}) yamepanda kwa ${metrics.expenseChangePct}% ukilinganisha na wastani wa hivi karibuni.` : metrics.expensesCount === 0 ? `Matumizi ya leo ni ${expStr} (jana ${formatMoneySimple(metrics.previousDaySummary.totalExpenses, cur)}).` : `Matumizi ya leo ni ${expStr} (${metrics.expensesCount} rekodi).`,
      stockRecommendations: stockRecsSw.slice(0, 6),
      suggestions: suggestionsSw.slice(0, 5)
    };
  }
  const stockRecsEn = [];
  for (const f of restockForecasts.slice(0, 4)) {
    if (f.dataSufficiency === "sufficient" && f.suggestedRestockQty && f.suggestedRestockQty > 0) {
      stockRecsEn.push(
        `Restock ${f.name} (SKU ${f.sku}): ${f.currentStock} ${f.unit} remaining${f.estimatedDaysRemaining !== null ? ` (~${f.estimatedDaysRemaining} days left)` : ""}; suggested reorder: ${f.suggestedRestockQty} ${f.unit}.`
      );
    } else {
      stockRecsEn.push(
        `Review ${f.name} (SKU ${f.sku}): ${f.currentStock} ${f.unit} vs min ${f.minStockLevel} ${f.unit}. Insufficient historical sales data to forecast days remaining.`
      );
    }
  }
  if (metrics.slowMovingProducts.length > 0) {
    const slow = metrics.slowMovingProducts[0];
    stockRecsEn.push(
      `Review slow-moving stock: ${slow.name} moved ${slow.unitsSold30d} ${slow.unit} in 30 days with ${slow.currentStock} ${slow.unit} on hand.`
    );
  }
  if (stockRecsEn.length === 0) {
    stockRecsEn.push(
      metrics.activeProductCount === 0 ? "Add your starter inventory items and minimum stock thresholds to unlock demand forecasting." : `All ${metrics.activeProductCount} active products are above minimum stock levels.`
    );
  }
  const suggestionsEn = [];
  if (urgentDebts.length > 0) {
    const firstDebt = urgentDebts[0];
    suggestionsEn.push(
      `Follow up immediately with ${firstDebt.customerName} on invoice ${firstDebt.invoiceNumber} (${formatMoneySimple(firstDebt.amountDue, cur)} ${firstDebt.status === "overdue" ? `${firstDebt.daysDelta} day(s) overdue` : "due today"}).`
    );
  } else if (metrics.unpaidSalesCount > 0) {
    suggestionsEn.push(
      `Follow up on ${metrics.unpaidSalesCount} unpaid customer invoice(s) totaling ${formatMoneySimple(metrics.outstandingDebts, cur)}.`
    );
  }
  if (restockForecasts.length > 0) {
    suggestionsEn.push(
      `Restock ${restockForecasts.length} product(s) that are out of stock, below threshold, or running low based on sales velocity.`
    );
  }
  if (metrics.slowMovingProducts.length > 0) {
    suggestionsEn.push(
      `Review pricing, bundles, or promotions for ${metrics.slowMovingProducts.length} slow-moving product(s).`
    );
  }
  if (metrics.expenseChangePct >= 20) {
    suggestionsEn.push(
      `Monitor rising expenses: today's spending (${expStr}) is ${metrics.expenseChangePct}% above your recent daily average.`
    );
  }
  if (suggestionsEn.length === 0) {
    suggestionsEn.push(
      isStarterStage ? "Add your core products and record your first customer sale to unlock day-over-day trends and stock forecasts." : "Log daily sales and expenses before close of business to keep tomorrow\u2019s AI forecast accurate."
    );
  }
  return {
    headline: isStarterStage ? `Getting Started \xB7 ${metrics.businessName} (${metrics.reportDate})` : `Daily Business Report \xB7 ${metrics.businessName} (${metrics.reportDate})`,
    dailyInsight: isStarterStage ? `No sales or expenses have been logged yet for ${metrics.reportDate}. Your workspace is at the starting stage with ${metrics.totalRemainingStockUnits} stock units across ${metrics.activeProductCount} product(s). Start by adding products, recording your first sale, and logging operating expenses.` : `Today's sales reached ${salesStr} across ${metrics.salesCount} invoice(s) (previous day ${metrics.previousDaySummary.reportDate}: ${prevSalesStr}), operating expenses totaled ${expStr}, resulting in a daily net ${metrics.dailyProfitOrLoss >= 0 ? "profit" : "loss"} of ${profitStr}.`,
    salesAnalysis: metrics.productsSold.length > 0 ? `${metrics.productsSold.length} distinct product(s) moved today, led by ${metrics.productsSold[0].name} (${metrics.productsSold[0].unitsSold} ${metrics.productsSold[0].unit}, ${formatMoneySimple(metrics.productsSold[0].revenue, cur)}).` : `Zero product sales recorded on ${metrics.reportDate} (previous day: ${prevSalesStr} across ${metrics.previousDaySummary.salesCount} invoice(s)).`,
    expenseAnalysis: metrics.expenseChangePct >= 20 ? `Today's expenses (${expStr}) increased by ${metrics.expenseChangePct}% above your recent daily average of ${formatMoneySimple(metrics.baselineDailyExpenseAvg, cur)}.` : metrics.expensesCount === 0 ? `Logged operating expenses for ${metrics.reportDate} total ${expStr} (previous day: ${formatMoneySimple(metrics.previousDaySummary.totalExpenses, cur)}).` : `Logged operating expenses for ${metrics.reportDate} total ${expStr} across ${metrics.expensesCount} entry/entries.`,
    stockRecommendations: stockRecsEn.slice(0, 6),
    suggestions: suggestionsEn.slice(0, 5)
  };
}
function buildGroundedDailySummaryBrief(snapshot, language = "en", todayDate = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10), focusArea = "all") {
  const isSw = language === "sw";
  const cur = snapshot.currency || "USD";
  const salesCount = Number(snapshot.totals.salesCount || 0);
  const revenue = Number(snapshot.totals.revenue || 0);
  const expenses = Number(snapshot.totals.expenses || 0);
  const netProfit = Number(snapshot.totals.netProfit || 0);
  const productCount = Number(snapshot.totals.productCount || 0);
  const lowStockCount = Number(snapshot.totals.lowStockCount || 0);
  const debts = Number(snapshot.totals.outstandingDebts || 0);
  const isZeroActivity = salesCount === 0 && revenue === 0 && expenses === 0;
  if (isZeroActivity) {
    if (isSw) {
      return {
        headline: `Biashara yako iko mwanzoni \u2014 hatua za kuanza leo (${snapshot.businessName})`,
        executiveOverview: productCount === 0 ? `Biashara yako (${snapshot.businessName}) bado iko mwanzoni na ina mauzo 0 na bidhaa 0 zilizorekodiwa kufikia ${todayDate}. Hivi ndivyo vya kufanya kuanza: sajili bidhaa zako stoo, rekodi mauzo ya kwanza, na fuatilia matumizi ya kila siku.` : `Biashara yako (${snapshot.businessName}) iko mwanzoni ikiwa na bidhaa ${productCount} stoo lakini mauzo 0 na matumizi 0 yaliyorekodiwa bado. Hivi ndivyo vya kufanya ili kuanza kuona mwenendo wa mapato na faida.`,
        financialTrends: [
          {
            title: "Hali ya Mauzo ya Mwanzo",
            metricSummary: `${formatMoneySimple(0, cur)} \xB7 ankara 0`,
            direction: "stable",
            insight: "Hakuna mauzo yaliyorekodiwa bado. Rekodi mauzo yako ya kwanza leo ili kuanza kufuatilia mapato."
          },
          {
            title: "Maandalizi ya Stoo",
            metricSummary: `Bidhaa ${productCount}`,
            direction: productCount === 0 ? "attention" : "stable",
            insight: productCount === 0 ? "Ongeza bidhaa zako kuu stoo pamoja na bei na kiasi kilichopo." : `Una bidhaa ${productCount} tayari kwa mauzo kwenye orodha yako.`
          },
          {
            title: "Ufuatiliaji wa Matumizi",
            metricSummary: formatMoneySimple(0, cur),
            direction: "stable",
            insight: "Rekodi gharama za uendeshaji mara zinapotokea ili faida halisi ikokotolewe kwa usahihi."
          }
        ],
        operationalSuggestions: [
          {
            priority: "high",
            area: productCount === 0 ? "inventory" : "sales",
            action: productCount === 0 ? "Sajili bidhaa zako za kwanza kwenye Stoo (jina, gharama, na bei ya kuuza)." : "Fungua moduli ya Mauzo na urekodi ankara au risiti yako ya kwanza.",
            expectedImpact: "Hufungua ufuatiliaji halisi wa mapato na kiwango cha faida."
          },
          {
            priority: "medium",
            area: "expenses",
            action: "Weka gharama za mwanzo au za kila siku (usafiri, pango, au vifaa).",
            expectedImpact: "Husaidia kupima salio la fedha na kuzuia matumizi yasiyofuatiliwa."
          },
          {
            priority: "low",
            area: "cashflow",
            action: "Kagua ripoti yako ya kila siku asubuhi na jioni baada ya kurekodi miamala ya leo.",
            expectedImpact: "Hutoa picha wazi ya mwenendo wa biashara tangu siku ya kwanza."
          }
        ],
        watchouts: [
          "Hakuna miamala iliyorekodiwa bado; ongeza mauzo ya kwanza ili kupata uchambuzi wa kina zaidi."
        ],
        model: "nexora-grounded-summary",
        language,
        todayDate,
        focusArea,
        generatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
    return {
      headline: `Your business is getting started \u2014 daily action plan (${snapshot.businessName})`,
      executiveOverview: productCount === 0 ? `${snapshot.businessName} currently has 0 sales and 0 products recorded through ${todayDate}. Here is how to begin: add your initial inventory items, log your first customer sale, and record operating expenses so your daily trends start tracking.` : `${snapshot.businessName} is at an early stage with ${productCount} active product(s) ready and 0 recorded sales or expenses yet. Log your first sale and daily costs to activate live revenue and margin analytics.`,
      financialTrends: [
        {
          title: "Starting Sales Baseline",
          metricSummary: `${formatMoneySimple(0, cur)} \xB7 0 sales`,
          direction: "stable",
          insight: "No sales have been logged yet in this period. Recording your first sale starts live revenue tracking."
        },
        {
          title: "Catalog & Stock Readiness",
          metricSummary: `${productCount} product(s)`,
          direction: productCount === 0 ? "attention" : "stable",
          insight: productCount === 0 ? "No inventory items registered yet. Add your products and stock quantities to start selling." : `${productCount} product(s) are already set up and ready for invoicing.`
        },
        {
          title: "Operating Cost Baseline",
          metricSummary: formatMoneySimple(0, cur),
          direction: "stable",
          insight: "No expenses logged yet. Tracking daily costs keeps your net profit numbers realistic."
        }
      ],
      operationalSuggestions: [
        {
          priority: "high",
          area: productCount === 0 ? "inventory" : "sales",
          action: productCount === 0 ? "Add your core products with unit costs and selling prices in Inventory." : "Record your first customer sale or invoice in Sales.",
          expectedImpact: "Activates real-time revenue, stock deduction, and margin insights."
        },
        {
          priority: "medium",
          area: "expenses",
          action: "Log initial operating expenses such as transport, rent, or supplies.",
          expectedImpact: "Ensures cash flow and net profit reflect true operating costs."
        },
        {
          priority: "low",
          area: "cashflow",
          action: "Review your morning and end-of-day totals after entering today\u2019s first transactions.",
          expectedImpact: "Builds clean historical baselines for future demand insights."
        }
      ],
      watchouts: [
        "No sales activity has been logged yet\u2014record your first transaction to unlock deeper trend tracking."
      ],
      model: "nexora-grounded-summary",
      language,
      todayDate,
      focusArea,
      generatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  const lowStockNames = (snapshot.lowStockProducts || []).slice(0, 3).map((p) => p.name).join(", ");
  if (isSw) {
    return {
      headline: `${snapshot.businessName}: Mauzo ${formatMoneySimple(revenue, cur)} \xB7 Faida Halisi ${formatMoneySimple(netProfit, cur)}`,
      executiveOverview: `Katika kipindi hiki, jumla ya mapato ni ${formatMoneySimple(revenue, cur)} (${salesCount} mauzo), matumizi ${formatMoneySimple(expenses, cur)}, na faida halisi ${formatMoneySimple(netProfit, cur)}. Kuna bidhaa ${productCount} zinazotumika stoo${lowStockCount > 0 ? ` na bidhaa ${lowStockCount} zinahitaji kuongezwa` : ""}.`,
      financialTrends: [
        {
          title: "Mapato na Mauzo",
          metricSummary: `${formatMoneySimple(revenue, cur)} \xB7 ${salesCount} mauzo`,
          direction: revenue > 0 ? "up" : "attention",
          insight: salesCount === 0 ? "Hakuna mauzo bado katika kipindi hiki; matumizi ya uendeshaji tayari yameanza kurekodiwa." : `Mauzo ${salesCount} yameingiza ${formatMoneySimple(revenue, cur)}.`
        },
        {
          title: "Matumizi na Faida Halisi",
          metricSummary: `${formatMoneySimple(netProfit, cur)} faida`,
          direction: netProfit >= 0 ? "up" : "down",
          insight: `Matumizi ya jumla ni ${formatMoneySimple(expenses, cur)} dhidi ya mapato ${formatMoneySimple(revenue, cur)}.`
        },
        {
          title: "Hali ya Stoo na Madeni",
          metricSummary: `${lowStockCount} stoo ndogo \xB7 ${formatMoneySimple(debts, cur)} madeni`,
          direction: lowStockCount > 0 || debts > 0 ? "attention" : "stable",
          insight: lowStockCount > 0 ? `Bidhaa zifuatazo zinakaribia kuisha: ${lowStockNames || lowStockCount}.` : "Kiwango cha stoo kiko imara kwa bidhaa zinazotumika."
        }
      ],
      operationalSuggestions: [
        {
          priority: lowStockCount > 0 ? "high" : "medium",
          area: lowStockCount > 0 ? "inventory" : "sales",
          action: lowStockCount > 0 ? `Agiza tena bidhaa zenye stoo ndogo (${lowStockNames || lowStockCount}).` : "Endelea kukuza mauzo ya bidhaa zinazotoka kwa kasi zaidi.",
          expectedImpact: "Hulinda mapato ya kila siku na kuepuka kukosa bidhaa."
        },
        {
          priority: debts > 0 ? "high" : "low",
          area: "cashflow",
          action: debts > 0 ? `Fuatilia malipo ya wateja yanayodaiwa yenye thamani ya ${formatMoneySimple(debts, cur)}.` : "Endelea kufuatilia matumizi ya kila siku ili kuboresha faida.",
          expectedImpact: "Huimarisha mzunguko wa fedha taslimu."
        }
      ],
      watchouts: [
        ...lowStockCount > 0 ? [`Bidhaa ${lowStockCount} ziko chini ya kiwango cha chini cha stoo.`] : [],
        ...debts > 0 ? [`Salio la madeni ya wateja ni ${formatMoneySimple(debts, cur)}.`] : []
      ],
      model: "nexora-grounded-summary",
      language,
      todayDate,
      focusArea,
      generatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  return {
    headline: `${snapshot.businessName}: ${formatMoneySimple(revenue, cur)} Revenue \xB7 ${formatMoneySimple(netProfit, cur)} Net`,
    executiveOverview: `Recorded totals show ${formatMoneySimple(revenue, cur)} across ${salesCount} sale(s), ${formatMoneySimple(expenses, cur)} in expenses, and ${formatMoneySimple(netProfit, cur)} net ${netProfit >= 0 ? "profit" : "loss"}. ${productCount} active product(s) are tracked${lowStockCount > 0 ? `, with ${lowStockCount} running low` : ""}.`,
    financialTrends: [
      {
        title: "Sales & Revenue",
        metricSummary: `${formatMoneySimple(revenue, cur)} \xB7 ${salesCount} sale(s)`,
        direction: revenue > 0 ? "up" : "attention",
        insight: salesCount === 0 ? "Expenses have been logged in this window with 0 sales recorded yet." : `${salesCount} recorded sale(s) generated ${formatMoneySimple(revenue, cur)}.`
      },
      {
        title: "Expenses & Net Result",
        metricSummary: `${formatMoneySimple(netProfit, cur)} net`,
        direction: netProfit >= 0 ? "up" : "down",
        insight: `Operating expenses stand at ${formatMoneySimple(expenses, cur)} against ${formatMoneySimple(revenue, cur)} revenue.`
      },
      {
        title: "Inventory & Receivables",
        metricSummary: `${lowStockCount} low stock \xB7 ${formatMoneySimple(debts, cur)} due`,
        direction: lowStockCount > 0 || debts > 0 ? "attention" : "stable",
        insight: lowStockCount > 0 ? `Low-stock attention needed on: ${lowStockNames || `${lowStockCount} item(s)`}.` : "All active inventory items are above minimum reorder thresholds."
      }
    ],
    operationalSuggestions: [
      {
        priority: lowStockCount > 0 ? "high" : "medium",
        area: lowStockCount > 0 ? "inventory" : "sales",
        action: lowStockCount > 0 ? `Restock low-inventory SKUs (${lowStockNames || lowStockCount}).` : "Focus daily promotions on your top-margin active products.",
        expectedImpact: "Protects sales continuity and reduces stockout risk."
      },
      {
        priority: debts > 0 ? "high" : "low",
        area: "cashflow",
        action: debts > 0 ? `Follow up on ${formatMoneySimple(debts, cur)} in outstanding customer balances.` : "Review daily expense categories to maintain healthy operating margins.",
        expectedImpact: "Improves cash collection speed and working capital."
      }
    ],
    watchouts: [
      ...lowStockCount > 0 ? [`${lowStockCount} active product(s) are at or below minimum stock levels.`] : [],
      ...debts > 0 ? [`${formatMoneySimple(debts, cur)} remains unpaid on customer invoices.`] : []
    ],
    model: "nexora-grounded-summary",
    language,
    todayDate,
    focusArea,
    generatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function buildNotificationPayloadsFromReport(metrics, reportId, categories, language = "en", now = /* @__PURE__ */ new Date()) {
  const notifications = [];
  const { greetingPeriod } = getBusinessDateAndTime(metrics.timezone, now);
  const dateCompact = metrics.reportDate.replace(/-/g, "");
  const prefix = `notif_${metrics.businessId}_${dateCompact}`;
  const cur = metrics.currency;
  const salesStr = formatMoneySimple(metrics.totalDailySales, cur);
  const expStr = formatMoneySimple(metrics.totalDailyExpenses, cur);
  const profitStr = formatMoneySimple(metrics.dailyProfitOrLoss, cur);
  const prevSalesStr = formatMoneySimple(metrics.previousDaySummary.totalSales, cur);
  const isSw = language === "sw";
  if (categories.dailySummary) {
    const greetingEn = greetingPeriod === "morning" ? "Good morning! Here is your business update." : greetingPeriod === "afternoon" ? "Your daily business report is available." : "End-of-day business update is ready.";
    const greetingSw = greetingPeriod === "morning" ? "Habari za asubuhi! Huu hapa ni muhtasari wa biashara yako." : "Ripoti yako ya biashara ya kila siku iko tayari.";
    const priority = metrics.dailyProfitOrLoss < 0 && (metrics.totalDailyExpenses > 0 || metrics.dailyCogs > 0) ? metrics.previousDaySummary.profitOrLoss < 0 ? "high" : "medium" : "low";
    const stockValPartEn = metrics.availableStockValue !== null ? ` Stock value: ${formatMoneySimple(metrics.availableStockValue, cur)}.` : "";
    const stockValPartSw = metrics.availableStockValue !== null ? ` Thamani ya stoo: ${formatMoneySimple(metrics.availableStockValue, cur)}.` : "";
    notifications.push({
      id: `${prefix}_daily_summary`,
      category: "daily_summary",
      severity: priorityToSeverity(priority),
      priority,
      reportPeriod: metrics.reportPeriod,
      title: isSw ? greetingSw : greetingEn,
      message: isSw ? `${metrics.businessName}: Mauzo ${salesStr} (jana ${prevSalesStr}), Matumizi ${expStr}, Faida/Hasara ${profitStr}.${stockValPartSw}` : `${metrics.businessName}: Sales ${salesStr} (prev day ${prevSalesStr}), Expenses ${expStr}, Net ${profitStr}.${stockValPartEn}`,
      route: `/notifications?report=${reportId}`
    });
  }
  if (categories.salesReports) {
    const topItem = metrics.productsSold[0];
    notifications.push({
      id: `${prefix}_sales_report`,
      category: "sales_report",
      severity: "info",
      priority: "low",
      reportPeriod: metrics.reportPeriod,
      title: isSw ? "Ripoti yako ya mauzo ya leo iko tayari." : "Your daily sales report is ready.",
      message: isSw ? `${metrics.salesCount} ankara \xB7 Jumla ${salesStr}${topItem ? ` \xB7 Kinara: ${topItem.name} (${topItem.unitsSold} ${topItem.unit})` : ""}.` : `${metrics.salesCount} invoice(s) totaling ${salesStr}${topItem ? ` \xB7 Top item: ${topItem.name} (${topItem.unitsSold} ${topItem.unit})` : ""}.`,
      route: `/notifications?report=${reportId}`
    });
  }
  if (categories.lowStock && metrics.lowStockProducts.length > 0) {
    const firstNames = metrics.lowStockProducts.slice(0, 3).map((p) => {
      const forecast = metrics.stockForecasts.find((f) => f.productId === p.productId);
      const daysPart = forecast && forecast.estimatedDaysRemaining !== null ? `, ~${forecast.estimatedDaysRemaining}d left` : "";
      return `${p.name} (${p.quantity} ${p.unit}${daysPart})`;
    }).join(", ");
    const urgentImminent = metrics.outOfStockCount > 0 || metrics.stockForecasts.some(
      (f) => f.estimatedDaysRemaining !== null && f.estimatedDaysRemaining <= 3
    );
    const priority = urgentImminent ? "high" : "medium";
    notifications.push({
      id: `${prefix}_low_stock`,
      category: "low_stock",
      severity: priorityToSeverity(priority),
      priority,
      reportPeriod: metrics.reportPeriod,
      title: isSw ? "Stoo yako inakaribia kuisha." : "Your stock is running low.",
      message: isSw ? `Bidhaa ${metrics.lowStockProducts.length} ziko chini ya kiwango (${metrics.outOfStockCount} zimeisha): ${firstNames}.` : `${metrics.lowStockProducts.length} product(s) need restocking (${metrics.outOfStockCount} out of stock): ${firstNames}.`,
      route: "/inventory"
    });
  }
  const forecastHighlights = metrics.stockForecasts.filter(
    (f) => f.status === "running_out_soon" || f.status === "approaching_low" || f.status === "slow_moving"
  );
  if (categories.lowStock && forecastHighlights.length > 0) {
    const runningSoon = forecastHighlights.filter((f) => f.status === "running_out_soon");
    const approaching = forecastHighlights.filter((f) => f.status === "approaching_low");
    const slow = forecastHighlights.filter((f) => f.status === "slow_moving");
    const priority = runningSoon.length > 0 ? "high" : "medium";
    const partsEn = [];
    const partsSw = [];
    if (runningSoon.length > 0) {
      const sample = runningSoon.slice(0, 2).map((f) => `${f.name} (~${f.estimatedDaysRemaining}d)`).join(", ");
      partsEn.push(`${runningSoon.length} likely to run out soon (${sample})`);
      partsSw.push(`bidhaa ${runningSoon.length} zinakaribia kuisha haraka (${sample})`);
    }
    if (approaching.length > 0) {
      partsEn.push(`${approaching.length} approaching low stock`);
      partsSw.push(`bidhaa ${approaching.length} zinakaribia kiwango cha chini`);
    }
    if (slow.length > 0) {
      partsEn.push(`${slow.length} unusually slow-moving`);
      partsSw.push(`bidhaa ${slow.length} zina mauzo taratibu`);
    }
    notifications.push({
      id: `${prefix}_stock_forecast`,
      category: "stock_forecast",
      severity: priorityToSeverity(priority),
      priority,
      reportPeriod: metrics.reportPeriod,
      title: isSw ? "Utabiri Mahiri wa Stoo na Mwenendo wa Bidhaa." : "Smart stock forecast & demand alert.",
      message: isSw ? `Uchambuzi wa mahitaji: ${partsSw.join("; ")}.` : `Demand analysis: ${partsEn.join("; ")}.`,
      route: "/inventory"
    });
  }
  if (categories.expenseAlerts && metrics.expenseChangePct >= 20 && metrics.totalDailyExpenses > 0) {
    const priority = metrics.expenseChangePct >= 50 ? "high" : "medium";
    notifications.push({
      id: `${prefix}_expense_alert`,
      category: "expense_alert",
      severity: priorityToSeverity(priority),
      priority,
      reportPeriod: metrics.reportPeriod,
      title: isSw ? "Matumizi ya biashara yameongezeka." : "Your business expenses have increased.",
      message: isSw ? `Matumizi ya leo (${expStr}) yamezidi wastani wako wa hivi karibuni kwa ${metrics.expenseChangePct}%.` : `Today's expenses (${expStr}) are ${metrics.expenseChangePct}% higher than your recent daily average (${formatMoneySimple(metrics.baselineDailyExpenseAvg, cur)}).`,
      route: "/expenses"
    });
  }
  if (categories.payments && (metrics.unpaidSalesCount > 0 || metrics.unpaidPurchasesCount > 0)) {
    const debtStr = formatMoneySimple(metrics.outstandingDebts, cur);
    const { overdueCount, dueTodayCount, approachingCount, alerts } = metrics.debtSummary;
    const hasUrgentDebt = overdueCount > 0 || dueTodayCount > 0;
    const priority = hasUrgentDebt ? "high" : approachingCount > 0 || metrics.outstandingDebts > 0 ? "medium" : "low";
    const topDebtCustomers = alerts.slice(0, 2).map((d) => `${d.customerName} (${formatMoneySimple(d.amountDue, cur)})`).join(", ");
    const breakdownPartsEn = [];
    const breakdownPartsSw = [];
    if (overdueCount > 0) {
      breakdownPartsEn.push(`${overdueCount} overdue`);
      breakdownPartsSw.push(`${overdueCount} zimechelewa`);
    }
    if (dueTodayCount > 0) {
      breakdownPartsEn.push(`${dueTodayCount} due today`);
      breakdownPartsSw.push(`${dueTodayCount} zinadaiwa leo`);
    }
    if (approachingCount > 0) {
      breakdownPartsEn.push(`${approachingCount} due soon`);
      breakdownPartsSw.push(`${approachingCount} zinakaribia`);
    }
    const breakdownEn = breakdownPartsEn.length > 0 ? ` (${breakdownPartsEn.join(", ")})` : "";
    const breakdownSw = breakdownPartsSw.length > 0 ? ` (${breakdownPartsSw.join(", ")})` : "";
    notifications.push({
      id: `${prefix}_payment_alert`,
      category: "payment_alert",
      severity: priorityToSeverity(priority),
      priority,
      reportPeriod: metrics.reportPeriod,
      title: hasUrgentDebt ? isSw ? "Tahadhari ya Haraka: Madeni Yaliyochelewa au Yanayodaiwa Leo." : "Urgent Debt Alert: Overdue & Due Today Balances." : isSw ? "Malipo na madeni yanayohitaji ufuatiliaji." : "Pending payments & invoices update.",
      message: isSw ? `Ankara ${metrics.unpaidSalesCount} zinadaiwa jumla ya ${debtStr}${breakdownSw}${topDebtCustomers ? `: ${topDebtCustomers}` : ""}.${metrics.unpaidPurchasesCount > 0 ? ` Oda ${metrics.unpaidPurchasesCount} za wasambazaji hazijalipwa.` : ""}` : `${metrics.unpaidSalesCount} customer invoice(s) totaling ${debtStr}${breakdownEn}${topDebtCustomers ? `: ${topDebtCustomers}` : ""}.${metrics.unpaidPurchasesCount > 0 ? ` ${metrics.unpaidPurchasesCount} unpaid supplier order(s).` : ""}`,
      route: "/reports?section=debts"
    });
  }
  return notifications;
}

// shared/securityEngine.ts
var DEFAULT_ROLE_PERMISSIONS = {
  owner: {
    adjust_stock: true,
    void_sale: true,
    issue_refund: true,
    edit_price: true,
    resolve_alert: true,
    manage_access: true,
    view_audit_logs: true,
    track_delivery: true
  },
  manager: {
    adjust_stock: true,
    void_sale: true,
    issue_refund: true,
    edit_price: true,
    resolve_alert: true,
    manage_access: false,
    view_audit_logs: true,
    track_delivery: true
  },
  cashier: {
    adjust_stock: false,
    void_sale: false,
    issue_refund: false,
    edit_price: false,
    resolve_alert: false,
    manage_access: false,
    view_audit_logs: false,
    track_delivery: false
  },
  inventory_clerk: {
    adjust_stock: true,
    void_sale: false,
    issue_refund: false,
    edit_price: false,
    resolve_alert: false,
    manage_access: false,
    view_audit_logs: false,
    track_delivery: false
  },
  driver: {
    adjust_stock: false,
    void_sale: false,
    issue_refund: false,
    edit_price: false,
    resolve_alert: false,
    manage_access: false,
    view_audit_logs: false,
    track_delivery: true
  },
  auditor: {
    adjust_stock: false,
    void_sale: false,
    issue_refund: false,
    edit_price: false,
    resolve_alert: false,
    manage_access: false,
    view_audit_logs: true,
    track_delivery: false
  }
};
function evaluateSecurityAnomalies(input) {
  const alerts = [];
  const seen = /* @__PURE__ */ new Set();
  const pushAlert = (alert) => {
    if (seen.has(alert.fingerprint)) return;
    seen.add(alert.fingerprint);
    alerts.push(alert);
  };
  const negativeAdjustmentsBySku = /* @__PURE__ */ new Map();
  for (const mv of input.stockMovements) {
    const isRemovalOrAdjust = mv.movementType === "remove" || mv.movementType === "adjustment";
    const absDrop = mv.quantityChange < 0 ? Math.abs(mv.quantityChange) : 0;
    const pctDrop = mv.previousQuantity > 0 && mv.quantityChange < 0 ? Math.round(absDrop / mv.previousQuantity * 100) : 0;
    if (isRemovalOrAdjust && absDrop > 0) {
      negativeAdjustmentsBySku.set(
        mv.productId,
        (negativeAdjustmentsBySku.get(mv.productId) || 0) + 1
      );
      if (absDrop >= 20 || pctDrop >= 25) {
        pushAlert({
          fingerprint: `stock_drop_${mv.id}`,
          category: "stock_discrepancy",
          severity: pctDrop >= 50 || absDrop >= 50 ? "critical" : "high",
          title: `Large stock reduction on ${mv.productName}`,
          explanation: `A ${mv.movementType} reduced ${mv.productName} (${mv.sku}) by ${absDrop} units (${pctDrop}% of prior stock). Please verify physical count and supporting documentation.`,
          evidence: `Previous: ${mv.previousQuantity} -> New: ${mv.newQuantity} | Reason: "${mv.reason}" | Recorded by: ${mv.actorName}`,
          relatedEntityType: "stock_movement",
          relatedEntityId: mv.id,
          actorUid: mv.actorUid,
          actorName: mv.actorName
        });
      }
    }
  }
  for (const [productId, count] of negativeAdjustmentsBySku.entries()) {
    if (count >= 3) {
      const prod = input.products.find((p) => p.id === productId);
      pushAlert({
        fingerprint: `repeated_stock_adj_${productId}_${count}`,
        category: "stock_discrepancy",
        severity: "warning",
        title: `Repeated negative stock adjustments (${prod?.name || productId})`,
        explanation: `${count} separate negative stock adjustments were recorded for ${prod?.name || productId}. Repeated manual reductions may indicate shrinkage, counting errors, or unrecorded sales and warrant a physical audit.`,
        evidence: `Count of negative adjustments: ${count} | Current stock: ${prod?.quantity ?? "N/A"}`,
        relatedEntityType: "product",
        relatedEntityId: productId
      });
    }
  }
  const productMap = new Map(input.products.map((p) => [p.id, p]));
  for (const sale of input.sales) {
    for (const item of sale.items || []) {
      const catalog = productMap.get(item.productId);
      if (!catalog || catalog.sellingPrice <= 0 || item.unitPrice <= 0) continue;
      const diffPct = Math.round(
        Math.abs(item.unitPrice - catalog.sellingPrice) / catalog.sellingPrice * 100
      );
      if (diffPct >= 20) {
        pushAlert({
          fingerprint: `price_dev_${sale.id}_${item.productId}`,
          category: "price_change",
          severity: diffPct >= 40 ? "high" : "warning",
          title: `Unexpected price variance on ${sale.invoiceNumber}`,
          explanation: `${item.productName} was billed at ${item.unitPrice} vs catalog price ${catalog.sellingPrice} (${diffPct}% variance). Review whether this price override or discount was authorized.`,
          evidence: `Invoice: ${sale.invoiceNumber} | Date: ${sale.saleDate} | Qty: ${item.quantity} | Billed: ${item.unitPrice} vs Catalog: ${catalog.sellingPrice}`,
          relatedEntityType: "sale",
          relatedEntityId: sale.id,
          actorUid: sale.createdBy
        });
      }
    }
  }
  const txGroups = /* @__PURE__ */ new Map();
  for (const tx of input.financialTransactions) {
    if (tx.status === "failed") continue;
    const key = `${tx.txType}|${tx.amount}|${tx.counterparty.trim().toLowerCase()}|${tx.txDate.slice(0, 10)}`;
    const list = txGroups.get(key) || [];
    list.push(tx);
    txGroups.set(key, list);
  }
  for (const [, group] of txGroups.entries()) {
    if (group.length >= 2) {
      const first = group[0];
      pushAlert({
        fingerprint: `dup_tx_${first.txType}_${first.amount}_${first.txDate.slice(0, 10)}_${group.length}`,
        category: "duplicate_transaction",
        severity: "high",
        title: `Potential duplicate ${first.txType} (${first.currency} ${first.amount})`,
        explanation: `${group.length} matching ${first.txType} transactions for ${first.counterparty} of ${first.currency} ${first.amount} were logged on ${first.txDate.slice(0, 10)}. Verify whether these were separate legitimate payments or accidental duplicates.`,
        evidence: `Transaction IDs: ${group.map((g) => g.transactionCode).join(", ")}`,
        relatedEntityType: "transaction",
        relatedEntityId: first.id,
        actorUid: first.actorUid,
        actorName: first.actorName
      });
    }
  }
  const cancellations = input.financialTransactions.filter(
    (t) => t.txType === "cancellation" || t.txType === "refund" || t.status === "cancelled"
  );
  if (cancellations.length >= 3) {
    const totalVal = cancellations.reduce((acc, c) => acc + Number(c.amount || 0), 0);
    const sample = cancellations[0];
    pushAlert({
      fingerprint: `unusual_cancellations_${cancellations.length}`,
      category: "unusual_cancellation",
      severity: cancellations.length >= 5 ? "critical" : "high",
      title: `Elevated sales cancellations & refunds (${cancellations.length} records)`,
      explanation: `${cancellations.length} cancellations or refunds totaling ${sample.currency} ${totalVal} have been logged. High cancellation frequency requires supervisory review of receipts and returned stock.`,
      evidence: `Recent IDs: ${cancellations.slice(0, 4).map((c) => c.transactionCode).join(", ")}`,
      relatedEntityType: "transaction",
      relatedEntityId: sample.id,
      actorUid: sample.actorUid,
      actorName: sample.actorName
    });
  }
  const failedTxs = input.financialTransactions.filter(
    (t) => t.txType === "failed_attempt" || t.status === "failed"
  );
  if (failedTxs.length >= 3) {
    const sample = failedTxs[0];
    pushAlert({
      fingerprint: `failed_txs_${failedTxs.length}`,
      category: "failed_transactions",
      severity: failedTxs.length >= 5 ? "high" : "warning",
      title: `Repeated failed transactions detected (${failedTxs.length} attempts)`,
      explanation: `${failedTxs.length} failed payment or transaction attempts were recorded. Review payment terminal connectivity, customer card/mobile money limits, or unauthorized retry patterns.`,
      evidence: `Transaction IDs: ${failedTxs.slice(0, 5).map((f) => f.transactionCode).join(", ")}`,
      relatedEntityType: "transaction",
      relatedEntityId: sample.id,
      actorUid: sample.actorUid,
      actorName: sample.actorName
    });
  }
  return alerts;
}
function validateSensitiveOperation(params) {
  const warnings = [];
  const hasPerm = params.role === "owner" || Boolean(params.permissions[params.action]);
  if (!hasPerm) {
    return {
      allowed: false,
      requiresOwnerApproval: true,
      warnings: [`Role "${params.role}" does not have permission for "${params.action}".`]
    };
  }
  if (params.action === "adjust_stock" && (!params.reason || params.reason.trim().length < 3)) {
    return {
      allowed: false,
      requiresOwnerApproval: false,
      warnings: ["A clear reason (minimum 3 characters) is mandatory for every stock adjustment."]
    };
  }
  const isHighRisk = params.action === "void_sale" || params.action === "issue_refund" || params.action === "edit_price" || params.action === "adjust_stock" && Math.abs(params.quantityChange || 0) >= 20 || typeof params.amount === "number" && params.amount >= 5e5;
  const requiresOwnerApproval = params.role !== "owner" && params.requireApprovalForHighRisk && isHighRisk;
  if (requiresOwnerApproval) {
    warnings.push("This high-risk operation requires authorized business owner approval.");
  }
  return {
    allowed: true,
    requiresOwnerApproval,
    warnings
  };
}

// shared/inventoryHelpers.ts
function toMinorUnits(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + (value >= 0 ? Number.EPSILON : -Number.EPSILON)) * 100);
}
function fromMinorUnits(minorUnits) {
  if (!Number.isFinite(minorUnits)) return 0;
  const rounded = Math.round(minorUnits);
  return rounded / 100;
}
function safeRoundCurrency(value) {
  if (!Number.isFinite(value)) return 0;
  return fromMinorUnits(toMinorUnits(value));
}
function safeAddMoney(...values) {
  let totalMinor = 0;
  for (const val of values) {
    totalMinor += toMinorUnits(val);
  }
  return fromMinorUnits(totalMinor);
}
function safeSubtractMoney(a, b) {
  return fromMinorUnits(toMinorUnits(a) - toMinorUnits(b));
}
function safeSumMoney(items, selector) {
  let totalMinor = 0n;
  for (const item of items) {
    totalMinor += BigInt(toMinorUnits(selector(item)));
  }
  return Number(totalMinor) / 100;
}

// shared/pushNotificationEngine.ts
var DEFAULT_TIMEZONE = "Africa/Dar_es_Salaam";
var BRANDED_PUSH_TITLE = "NEXORA MAX";
function normalizePushLanguage(lang) {
  if (lang === "en" || lang === "fr" || lang === "sw") return lang;
  return "sw";
}
function formatMoneyAmount(amount, currency = "TZS") {
  const zeroDecimal = currency === "TZS" || currency === "UGX" || currency === "KES" || currency === "JPY";
  const rounded = safeRoundCurrency(amount);
  const formattedNumber = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: zeroDecimal && Math.abs(rounded - Math.round(rounded)) < 5e-3 ? 0 : 2,
    maximumFractionDigits: zeroDecimal && Math.abs(rounded - Math.round(rounded)) < 5e-3 ? 0 : 2
  }).format(rounded);
  return `${currency} ${formattedNumber}`;
}
function formatDebtPushMessage(params) {
  const lang = normalizePushLanguage(params.language);
  const cur = params.currency || "TZS";
  const formattedAmt = formatMoneyAmount(params.remainingBalance, cur);
  const party = (params.counterpartyName || "").trim();
  if (lang === "sw") {
    switch (params.urgency) {
      case "due_7_days":
        return {
          title: BRANDED_PUSH_TITLE,
          body: `Ukumbusho: Deni lako la ${formattedAmt} linatakiwa kulipwa ndani ya siku 7.`
        };
      case "due_3_days":
        return {
          title: BRANDED_PUSH_TITLE,
          body: "Tahadhari: Siku 3 zimebaki kabla ya tarehe ya kulipa deni."
        };
      case "due_1_day":
        return {
          title: BRANDED_PUSH_TITLE,
          body: "Kesho ni siku ya mwisho ya kulipa deni lako."
        };
      case "due_today":
        return {
          title: BRANDED_PUSH_TITLE,
          body: "Leo ni siku ya kulipa deni lako."
        };
      case "overdue":
      default:
        return {
          title: BRANDED_PUSH_TITLE,
          body: "Deni lako limechelewa. Fungua NEXORA MAX kuona maelezo."
        };
    }
  }
  if (lang === "fr") {
    switch (params.urgency) {
      case "due_7_days":
        return {
          title: BRANDED_PUSH_TITLE,
          body: `Rappel : Votre dette de ${formattedAmt} (${party}) doit \xEAtre r\xE9gl\xE9e sous 7 jours.`
        };
      case "due_3_days":
        return {
          title: BRANDED_PUSH_TITLE,
          body: `Alerte : Il reste 3 jours avant l'\xE9ch\xE9ance de la dette (${formattedAmt}).`
        };
      case "due_1_day":
        return {
          title: BRANDED_PUSH_TITLE,
          body: `Demain est le dernier jour pour r\xE9gler votre dette (${formattedAmt}).`
        };
      case "due_today":
        return {
          title: BRANDED_PUSH_TITLE,
          body: `Aujourd'hui est la date d'\xE9ch\xE9ance de votre dette (${formattedAmt}).`
        };
      case "overdue":
      default:
        return {
          title: BRANDED_PUSH_TITLE,
          body: "Votre dette est en retard. Ouvrez NEXORA MAX pour voir les d\xE9tails."
        };
    }
  }
  switch (params.urgency) {
    case "due_7_days":
      return {
        title: BRANDED_PUSH_TITLE,
        body: `Reminder: Your debt of ${formattedAmt} (${party}) is due within 7 days.`
      };
    case "due_3_days":
      return {
        title: BRANDED_PUSH_TITLE,
        body: `Alert: 3 days remaining before debt due date (${formattedAmt}).`
      };
    case "due_1_day":
      return {
        title: BRANDED_PUSH_TITLE,
        body: `Tomorrow is the final due date for your debt (${formattedAmt}).`
      };
    case "due_today":
      return {
        title: BRANDED_PUSH_TITLE,
        body: `Today is the due date for your debt (${formattedAmt}).`
      };
    case "overdue":
    default:
      return {
        title: BRANDED_PUSH_TITLE,
        body: "Your debt is overdue. Open NEXORA MAX to view details."
      };
  }
}
function appendBusinessContextToRoute(route, businessId) {
  const cleanRoute = (route || "").trim() || "/notifications";
  const normalizedRoute = cleanRoute.startsWith("/") ? cleanRoute : `/${cleanRoute}`;
  if (!businessId || !businessId.trim()) return normalizedRoute;
  const [pathPart, queryPart = ""] = normalizedRoute.split("?");
  const params = new URLSearchParams(queryPart);
  if (!params.get("businessId")) {
    params.set("businessId", businessId.trim());
  }
  const qs = params.toString();
  return qs ? `${pathPart}?${qs}` : pathPart;
}
function resolvePushCategoryPrefix(category, language) {
  const lang = normalizePushLanguage(language);
  switch (category) {
    case "customer_debt":
    case "debt_alert":
      return lang === "sw" ? "\u{1F534} MADENI:" : lang === "fr" ? "\u{1F534} DETTES:" : "\u{1F534} DEBTS:";
    case "payable_debt":
    case "upcoming_payment":
    case "payment_alert":
      return lang === "sw" ? "\u{1F7E1} MALIPO:" : lang === "fr" ? "\u{1F7E1} PAIEMENTS:" : "\u{1F7E1} PAYMENTS:";
    case "low_stock":
    case "stock_forecast":
    case "expiring_stock":
      return lang === "sw" ? "\u{1F7E0} STOO:" : lang === "fr" ? "\u{1F7E0} STOCK:" : "\u{1F7E0} INVENTORY:";
    case "sales_performance":
    case "sales_report":
    case "business_report":
    case "daily_summary":
      return lang === "sw" ? "\u{1F7E2} MAUZO:" : lang === "fr" ? "\u{1F7E2} VENTES:" : "\u{1F7E2} SALES:";
    case "expense_budget":
    case "expense_alert":
    case "key_activity":
    case "shipment_update":
      return lang === "sw" ? "\u{1F69A} MZIGO:" : lang === "fr" ? "\u{1F69A} LIVRAISON:" : "\u{1F69A} TRACKING:";
    case "system_announcement":
      return lang === "sw" ? "\u{1F4E2} MFUMO:" : lang === "fr" ? "\u{1F4E2} SYST\xC8ME:" : "\u{1F4E2} SYSTEM:";
    case "ai_insight":
    default:
      return "\u{1F535} AI:";
  }
}
function isNotificationCategoryEnabled(category, categories) {
  if (!categories) return true;
  switch (category) {
    case "daily_summary":
    case "business_report":
      return categories.dailySummary !== false;
    case "sales_report":
    case "sales_performance":
      return categories.salesReports !== false && categories.salesPerformance !== false;
    case "low_stock":
    case "stock_forecast":
    case "inventory":
      return categories.lowStock !== false;
    case "expiring_stock":
      return categories.expiringStock !== false && categories.lowStock !== false;
    case "expense_alert":
    case "expense_budget":
      return categories.expenseAlerts !== false && categories.expenseBudget !== false;
    case "payment_alert":
    case "upcoming_payment":
    case "payable_debt":
    case "customer_debt":
    case "debt_alert":
    case "customers":
      return categories.payments !== false;
    case "shipment_update":
    case "live_tracking":
      return categories.liveTracking !== false;
    case "ai_insight":
      return categories.aiInsights !== false;
    case "system_announcement":
    case "system":
      return categories.systemAnnouncements !== false;
    case "key_activity":
      return categories.keyActivities !== false;
    default:
      return true;
  }
}
function buildBrandedFcmPayload(params) {
  const { notification } = params;
  const prefix = resolvePushCategoryPrefix(notification.category, params.language);
  const rawBody = (params.pushBodyOverride || notification.message || notification.title || "").trim();
  const hasPrefix = /^(🔴|🟠|🟡|🟢|🔵)\s/.test(rawBody);
  const bizTag = notification.businessName ? `[${notification.businessName}] ` : "";
  const body = hasPrefix ? `${bizTag}${rawBody}` : `${prefix} ${bizTag}${rawBody}`;
  const route = appendBusinessContextToRoute(notification.route, notification.businessId);
  const tag = `nexora_${notification.id}_${notification.reportDate || "today"}`.slice(0, 120);
  const icon = "/pwa-192x192.png";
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
      notificationId: String(notification.id || ""),
      businessId: String(notification.businessId || ""),
      businessName: String(notification.businessName || ""),
      relatedEntityId: String(notification.relatedEntityId || ""),
      category: String(notification.category || "business_report"),
      severity: String(notification.severity || "info"),
      fingerprint: String(notification.fingerprint || ""),
      icon
    }
  };
}
function classifyFcmErrorDisposal(httpStatus, errorText) {
  const upper = (errorText || "").toUpperCase();
  const lower = (errorText || "").toLowerCase();
  if (upper.includes("UNREGISTERED") || lower.includes("registration-token-not-registered") || lower.includes("invalid-registration-token") || upper.includes("SENDER_ID_MISMATCH") || lower.includes("mismatch-sender-id") || httpStatus === 400 && (upper.includes("INVALID_ARGUMENT") || lower.includes("not a valid fcm registration token")) || httpStatus === 404) {
    return { disposition: "prune_token", reason: "invalid_or_unregistered_token" };
  }
  if (httpStatus === 429 || httpStatus >= 500 || upper.includes("UNAVAILABLE") || upper.includes("INTERNAL") || upper.includes("QUOTA_EXCEEDED")) {
    return { disposition: "retryable", reason: `transient_http_${httpStatus}` };
  }
  return { disposition: "fatal", reason: `http_${httpStatus}` };
}

// shared/debtEngine.ts
var LINKED_SALE_DEBT_PREFIX = "debt_sale_";
function getLinkedSaleDebtId(saleId) {
  return `${LINKED_SALE_DEBT_PREFIX}${saleId}`;
}
function isValidIsoDateYmd(dateStr) {
  if (typeof dateStr !== "string") return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) return false;
  const parsed = /* @__PURE__ */ new Date(`${dateStr.trim()}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === dateStr.trim();
}
function diffDaysBetweenYmd(fromYmd, toYmd) {
  const fromMs = Date.parse(`${fromYmd}T00:00:00Z`);
  const toMs = Date.parse(`${toYmd}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.round((toMs - fromMs) / 864e5);
}
function formatDebtCurrency(amount, currency = "TZS") {
  const zeroDecimal = currency === "TZS" || currency === "UGX" || currency === "KES" || currency === "JPY";
  const rounded = safeRoundCurrency(amount);
  const formattedNumber = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: zeroDecimal && Math.abs(rounded - Math.round(rounded)) < 5e-3 ? 0 : 2,
    maximumFractionDigits: zeroDecimal && Math.abs(rounded - Math.round(rounded)) < 5e-3 ? 0 : 2
  }).format(rounded);
  return `${currency} ${formattedNumber}`;
}
function classifyDebtStatus(params) {
  const origMinor = BigInt(Math.max(0, toMinorUnits(params.originalAmount)));
  const paidMinor = BigInt(Math.max(0, toMinorUnits(params.amountPaid)));
  const remMinor = params.remainingBalance !== void 0 ? BigInt(Math.max(0, toMinorUnits(params.remainingBalance))) : origMinor > paidMinor ? origMinor - paidMinor : 0n;
  if (remMinor <= 0n || origMinor <= 0n) {
    return "paid";
  }
  if (isValidIsoDateYmd(params.dueDate) && isValidIsoDateYmd(params.todayIso)) {
    const daysRemaining = diffDaysBetweenYmd(params.todayIso, params.dueDate);
    if (daysRemaining < 0) return "overdue";
    if (daysRemaining <= 7) return "due_soon";
  }
  if (paidMinor > 0n) {
    return "partial";
  }
  if (params.debtDate === params.todayIso) {
    return "new";
  }
  return "pending";
}
function generateDebtReminders(debts, opts) {
  const lang = opts.language || "sw";
  const defaultCurrency = opts.currency || "TZS";
  const reminders = [];
  for (const debt of debts) {
    if (opts.businessId && debt.businessId !== opts.businessId) continue;
    const remaining = Math.max(
      0,
      safeSubtractMoney(debt.originalAmount, debt.amountPaid)
    );
    if (toMinorUnits(remaining) <= 0 || debt.status === "paid") continue;
    if (!isValidIsoDateYmd(debt.dueDate)) continue;
    const daysRemaining = diffDaysBetweenYmd(opts.todayIso, debt.dueDate);
    if (daysRemaining > 7) continue;
    const cur = debt.currency || defaultCurrency;
    const formattedAmt = formatDebtCurrency(remaining, cur);
    const counterparty = debt.counterpartyName.trim();
    const isCustomer = debt.debtType === "customer";
    let urgency;
    let severity;
    let title;
    let message;
    let detailText;
    if (daysRemaining < 0) {
      const overdueDays = Math.abs(daysRemaining);
      urgency = "overdue";
      severity = "critical";
      title = lang === "sw" ? isCustomer ? `Deni la mteja limechelewa \xB7 ${counterparty}` : `Malipo yamechelewa \xB7 ${counterparty}` : lang === "fr" ? isCustomer ? `Dette client en retard \xB7 ${counterparty}` : `Paiement en retard \xB7 ${counterparty}` : isCustomer ? `Customer debt overdue \xB7 ${counterparty}` : `Payment overdue \xB7 ${counterparty}`;
      message = lang === "sw" ? `Malipo ya ${counterparty} (${formattedAmt}) yamechelewa kwa siku ${overdueDays}.` : lang === "fr" ? `Le paiement de ${counterparty} (${formattedAmt}) a ${overdueDays} jour(s) de retard.` : `Payment for ${counterparty} (${formattedAmt}) is ${overdueDays} day(s) overdue.`;
      detailText = lang === "sw" ? `Salio la ${formattedAmt} lilipaswa kulipwa tarehe ${debt.dueDate}.` : lang === "fr" ? `Solde restant de ${formattedAmt} (\xE9ch\xE9ance : ${debt.dueDate}).` : `Remaining balance of ${formattedAmt} (due ${debt.dueDate}).`;
    } else if (daysRemaining === 0) {
      urgency = "due_today";
      severity = "critical";
      title = lang === "sw" ? `Deni linadaiwa leo \xB7 ${counterparty}` : lang === "fr" ? `Paiement d\xFB aujourd'hui \xB7 ${counterparty}` : `Payment due today \xB7 ${counterparty}`;
      message = lang === "sw" ? `Deni la ${counterparty} la ${formattedAmt} linatakiwa kulipwa leo.` : lang === "fr" ? `La dette de ${counterparty} (${formattedAmt}) doit \xEAtre r\xE9gl\xE9e aujourd'hui.` : `Payment for ${counterparty} (${formattedAmt}) is due today.`;
      detailText = lang === "sw" ? isCustomer ? `Mfuate ${counterparty} kukamilisha malipo leo (${debt.dueDate}).` : `Kamilisha malipo kwa ${counterparty} leo (${debt.dueDate}).` : lang === "fr" ? `Effectuez le suivi pour r\xE9gler ${formattedAmt} aujourd'hui (${debt.dueDate}).` : `Follow up to settle ${formattedAmt} today (${debt.dueDate}).`;
    } else if (daysRemaining === 1) {
      urgency = "due_1_day";
      severity = "warning";
      title = lang === "sw" ? `Malipo ya deni ni kesho \xB7 ${counterparty}` : lang === "fr" ? `Paiement d\xFB demain \xB7 ${counterparty}` : `Payment due tomorrow \xB7 ${counterparty}`;
      message = lang === "sw" ? `Kesho ni mwisho wa kulipa deni la ${counterparty} (${formattedAmt}).` : lang === "fr" ? `Demain est la date limite pour payer ${counterparty} (${formattedAmt}).` : `Tomorrow is the due date for ${counterparty} (${formattedAmt}).`;
      detailText = lang === "sw" ? `${counterparty} \xB7 Tarehe ya mwisho: ${debt.dueDate}.` : lang === "fr" ? `${counterparty} \xB7 Date d'\xE9ch\xE9ance : ${debt.dueDate}.` : `${counterparty} \xB7 Due date: ${debt.dueDate}.`;
    } else if (daysRemaining <= 3) {
      urgency = "due_3_days";
      severity = "warning";
      title = lang === "sw" ? `Malipo ya deni yanakaribia \xB7 ${counterparty}` : lang === "fr" ? `Paiement de dette imminent \xB7 ${counterparty}` : `Debt payment due soon \xB7 ${counterparty}`;
      message = lang === "sw" ? `Malipo ya ${counterparty} (${formattedAmt}) yanakaribia \u2014 siku ${daysRemaining} zimebaki.` : lang === "fr" ? `Le paiement de ${formattedAmt} pour ${counterparty} approche (${daysRemaining} jour(s) restant(s)).` : `Payment of ${formattedAmt} for ${counterparty} is due in ${daysRemaining} day(s).`;
      detailText = lang === "sw" ? `${counterparty} \xB7 Tarehe ya mwisho: ${debt.dueDate}.` : lang === "fr" ? `${counterparty} \xB7 Date d'\xE9ch\xE9ance : ${debt.dueDate}.` : `${counterparty} \xB7 Due date: ${debt.dueDate}.`;
    } else {
      urgency = "due_7_days";
      severity = "upcoming";
      title = lang === "sw" ? `Malipo ya deni yanakaribia \xB7 ${counterparty}` : lang === "fr" ? `Rappel de paiement \xB7 ${counterparty}` : `Upcoming debt payment \xB7 ${counterparty}`;
      message = lang === "sw" ? `Deni la ${counterparty} (${formattedAmt}) linatakiwa kulipwa ndani ya siku ${daysRemaining}.` : lang === "fr" ? `La dette de ${formattedAmt} pour ${counterparty} arrive \xE0 \xE9ch\xE9ance dans ${daysRemaining} jour(s).` : `Debt of ${formattedAmt} for ${counterparty} is due within ${daysRemaining} day(s).`;
      detailText = lang === "sw" ? `${counterparty} \xB7 Tarehe ya mwisho: ${debt.dueDate}.` : lang === "fr" ? `${counterparty} \xB7 Date d'\xE9ch\xE9ance : ${debt.dueDate}.` : `${counterparty} \xB7 Due date: ${debt.dueDate}.`;
    }
    const pushFormatted = formatDebtPushMessage({
      urgency,
      remainingBalance: remaining,
      currency: cur,
      counterpartyName: counterparty,
      dueDate: debt.dueDate,
      debtType: debt.debtType,
      language: lang
    });
    reminders.push({
      id: `debt_rem_${debt.id}_${urgency}`,
      debtId: debt.id,
      businessId: debt.businessId,
      debtType: debt.debtType,
      counterpartyName: counterparty,
      ...debt.phone ? { phone: debt.phone } : {},
      remainingBalance: remaining,
      currency: cur,
      dueDate: debt.dueDate,
      daysRemaining,
      urgency,
      severity,
      title,
      message,
      pushBody: pushFormatted.body,
      detailText,
      route: `/debts?highlight=${encodeURIComponent(debt.id)}&businessId=${encodeURIComponent(debt.businessId)}`
    });
  }
  const urgencyWeight = {
    overdue: 0,
    due_today: 1,
    due_1_day: 2,
    due_3_days: 3,
    due_7_days: 4
  };
  return reminders.sort((a, b) => {
    const wDiff = urgencyWeight[a.urgency] - urgencyWeight[b.urgency];
    if (wDiff !== 0) return wDiff;
    if (a.daysRemaining !== b.daysRemaining) return a.daysRemaining - b.daysRemaining;
    return b.remainingBalance - a.remainingBalance;
  });
}
function computeDebtDashboardMetrics(debts, payments, opts) {
  let totalCustomerDebts = 0;
  let openCustomerDebtsCount = 0;
  let totalBusinessDebts = 0;
  let openBusinessDebtsCount = 0;
  let overdueCount = 0;
  let overdueAmount = 0;
  let dueSoonCount = 0;
  let dueSoonAmount = 0;
  let paidCount = 0;
  let paidAmount = 0;
  let paymentsReceivedTodayAmount = 0;
  let paymentsReceivedTodayCount = 0;
  for (const debt of debts) {
    if (opts.businessId && debt.businessId !== opts.businessId) continue;
    const remaining = Math.max(0, safeSubtractMoney(debt.originalAmount, debt.amountPaid));
    const status = classifyDebtStatus({
      originalAmount: debt.originalAmount,
      amountPaid: debt.amountPaid,
      remainingBalance: remaining,
      debtDate: debt.debtDate,
      dueDate: debt.dueDate,
      todayIso: opts.todayIso
    });
    if (status === "paid" || toMinorUnits(remaining) <= 0) {
      paidCount += 1;
      paidAmount = safeAddMoney(paidAmount, debt.originalAmount);
      continue;
    }
    if (debt.debtType === "customer") {
      totalCustomerDebts = safeAddMoney(totalCustomerDebts, remaining);
      openCustomerDebtsCount += 1;
    } else {
      totalBusinessDebts = safeAddMoney(totalBusinessDebts, remaining);
      openBusinessDebtsCount += 1;
    }
    if (status === "overdue") {
      overdueCount += 1;
      overdueAmount = safeAddMoney(overdueAmount, remaining);
    } else if (status === "due_soon") {
      dueSoonCount += 1;
      dueSoonAmount = safeAddMoney(dueSoonAmount, remaining);
    }
  }
  for (const pay of payments) {
    if (opts.businessId && pay.businessId !== opts.businessId) continue;
    if (pay.paymentDate === opts.todayIso && pay.amountPaid > 0) {
      paymentsReceivedTodayAmount = safeAddMoney(paymentsReceivedTodayAmount, pay.amountPaid);
      paymentsReceivedTodayCount += 1;
    }
  }
  return {
    totalCustomerDebts,
    openCustomerDebtsCount,
    totalBusinessDebts,
    openBusinessDebtsCount,
    overdueCount,
    overdueAmount,
    dueSoonCount,
    dueSoonAmount,
    paidCount,
    paidAmount,
    paymentsReceivedTodayAmount,
    paymentsReceivedTodayCount
  };
}

// shared/smartAlertsEngine.ts
var DEFAULT_EXPIRY_ALERT_DAYS = 30;
var DEFAULT_PAYMENT_REMINDER_DAYS = 7;
var DEFAULT_SALES_DROP_THRESHOLD_PCT = 25;
var SEVERITY_RANK = {
  critical: 5,
  warning: 4,
  upcoming: 3,
  info: 2,
  success: 1
};
function classifySimpleAlertGroup(alert) {
  switch (alert.severity) {
    case "critical":
      return "attention";
    case "warning":
    case "upcoming":
      return "reminder";
    case "success":
      return "success";
    case "info":
    default:
      return "update";
  }
}
function tr(lang, text) {
  if (lang === "sw") return text.sw;
  if (lang === "fr") return text.fr;
  return text.en;
}
function round22(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}
function addDaysIso2(isoDate, deltaDays) {
  const dt = /* @__PURE__ */ new Date(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate.slice(0, 10);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function diffDaysIso2(earlierIso, laterIso) {
  const a = (/* @__PURE__ */ new Date(`${earlierIso.slice(0, 10)}T12:00:00Z`)).getTime();
  const b = (/* @__PURE__ */ new Date(`${laterIso.slice(0, 10)}T12:00:00Z`)).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 864e5);
}
function isIsoDateLike2(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value.trim());
}
function sanitizeEntityKey(raw) {
  const clean = (raw || "item").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return (clean || "item").slice(0, 64);
}
function formatMoney(amount, currency) {
  const zeroDec = currency === "TZS" || currency === "KES" || currency === "UGX" || currency === "JPY";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || "TZS",
      minimumFractionDigits: zeroDec ? 0 : 2,
      maximumFractionDigits: zeroDec ? 0 : 2
    }).format(Number.isFinite(amount) ? amount : 0);
  } catch {
    return `${currency || "TZS"} ${round22(amount)}`;
  }
}
function normalizeSmartAlertCategory(category) {
  switch (category) {
    case "customer_debt":
    case "debt_alert":
      return "customer_debt";
    case "payable_debt":
      return "payable_debt";
    case "low_stock":
    case "stock_forecast":
      return "low_stock";
    case "sales_performance":
    case "sales_report":
      return "sales_performance";
    case "expense_budget":
    case "expense_alert":
      return "expense_budget";
    case "expiring_stock":
      return "expiring_stock";
    case "upcoming_payment":
    case "payment_alert":
      return "upcoming_payment";
    case "business_report":
    case "daily_summary":
      return "business_report";
    case "key_activity":
    case "shipment_update":
    default:
      return "key_activity";
  }
}
function isCategoryEnabled(category, cats) {
  if (!cats) return true;
  switch (category) {
    case "customer_debt":
    case "payable_debt":
    case "upcoming_payment":
      return cats.payments !== false;
    case "low_stock":
      return cats.lowStock !== false;
    case "expiring_stock":
      return cats.expiringStock !== false && cats.lowStock !== false;
    case "sales_performance":
      return cats.salesPerformance !== false && cats.salesReports !== false;
    case "expense_budget":
      return cats.expenseBudget !== false && cats.expenseAlerts !== false;
    case "business_report":
      return cats.dailySummary !== false;
    case "key_activity":
      return cats.keyActivities !== false;
    default:
      return true;
  }
}
function inferObligationType(category, explicit) {
  if (explicit) return explicit;
  if (category === "rent") return "rent";
  if (category === "utilities") return "utility";
  if (category === "taxes_fees") return "tax";
  if (category === "inventory_purchase") return "supplier";
  return "other";
}
function computeCustomerDebtPortfolio(params) {
  const reminderDays = Math.max(1, Math.min(90, Math.round(params.paymentReminderDays || DEFAULT_PAYMENT_REMINDER_DAYS)));
  const targetDate = params.reportDate.slice(0, 10);
  const customerPhoneMap = /* @__PURE__ */ new Map();
  for (const c of params.customers || []) {
    if (c.name && c.phone) {
      customerPhoneMap.set(c.name.trim().toLowerCase(), c.phone.trim());
    }
  }
  let totalCustomerDebts = 0;
  let openDebtsCount = 0;
  let overdueAmount = 0;
  let overdueCount = 0;
  let dueTodayAmount = 0;
  let dueTodayCount = 0;
  let approachingAmount = 0;
  let approachingCount = 0;
  let noDueDateAmount = 0;
  let noDueDateCount = 0;
  let paidDebtsAmount = 0;
  let paidInvoicesCount = 0;
  const debtorBuckets = /* @__PURE__ */ new Map();
  const linkedSaleIds = /* @__PURE__ */ new Set();
  const linkedDebtIds = /* @__PURE__ */ new Set();
  for (const debt of params.debts || []) {
    linkedDebtIds.add(debt.id);
    if (debt.saleId) {
      linkedSaleIds.add(debt.saleId);
    }
    if (debt.debtType !== "customer") continue;
    const orig = round22(Math.max(0, Number(debt.originalAmount) || 0));
    const paid = round22(Math.max(0, Number(debt.amountPaid) || 0));
    const rem = round22(Math.max(0, orig - paid));
    if (paid > 0) {
      paidDebtsAmount = round22(paidDebtsAmount + paid);
    }
    if (rem <= 0 || debt.status === "paid") {
      paidInvoicesCount += 1;
      continue;
    }
    openDebtsCount += 1;
    totalCustomerDebts = round22(totalCustomerDebts + rem);
    const customerName = (debt.counterpartyName || "Customer").trim() || "Customer";
    const customerKey = customerName.toLowerCase();
    const customerPhone = (debt.phone || "").trim() || customerPhoneMap.get(customerKey) || void 0;
    let bucket = debtorBuckets.get(customerKey);
    if (!bucket) {
      bucket = {
        customerKey,
        customerName,
        customerPhone,
        totalBalance: 0,
        overdueBalance: 0,
        dueSoonBalance: 0,
        noDueDateBalance: 0,
        invoiceCount: 0,
        overdueInvoicesCount: 0,
        dueTodayHit: false,
        nextDueDate: null,
        oldestDueDate: null,
        invoiceIds: [],
        dedicatedDebtId: debt.id
      };
      debtorBuckets.set(customerKey, bucket);
    }
    bucket.totalBalance = round22(bucket.totalBalance + rem);
    bucket.invoiceCount += 1;
    bucket.invoiceIds.push(debt.saleId || debt.id);
    if (!bucket.dedicatedDebtId) bucket.dedicatedDebtId = debt.id;
    if (!bucket.customerPhone && customerPhone) {
      bucket.customerPhone = customerPhone;
    }
    const dueIso = isIsoDateLike2(debt.dueDate) ? debt.dueDate.trim().slice(0, 10) : null;
    if (!dueIso) {
      noDueDateCount += 1;
      noDueDateAmount = round22(noDueDateAmount + rem);
      bucket.noDueDateBalance = round22(bucket.noDueDateBalance + rem);
      continue;
    }
    if (!bucket.oldestDueDate || dueIso < bucket.oldestDueDate) {
      bucket.oldestDueDate = dueIso;
    }
    const daysUntil = diffDaysIso2(targetDate, dueIso);
    if (daysUntil < 0) {
      overdueCount += 1;
      overdueAmount = round22(overdueAmount + rem);
      bucket.overdueBalance = round22(bucket.overdueBalance + rem);
      bucket.overdueInvoicesCount += 1;
    } else if (daysUntil === 0) {
      dueTodayCount += 1;
      dueTodayAmount = round22(dueTodayAmount + rem);
      bucket.dueSoonBalance = round22(bucket.dueSoonBalance + rem);
      bucket.dueTodayHit = true;
      if (!bucket.nextDueDate || dueIso < bucket.nextDueDate) {
        bucket.nextDueDate = dueIso;
      }
    } else if (daysUntil <= reminderDays) {
      approachingCount += 1;
      approachingAmount = round22(approachingAmount + rem);
      bucket.dueSoonBalance = round22(bucket.dueSoonBalance + rem);
      if (!bucket.nextDueDate || dueIso < bucket.nextDueDate) {
        bucket.nextDueDate = dueIso;
      }
    } else if (!bucket.nextDueDate || dueIso < bucket.nextDueDate) {
      bucket.nextDueDate = dueIso;
    }
  }
  for (const sale of params.sales) {
    if (linkedSaleIds.has(sale.id) || linkedDebtIds.has(getLinkedSaleDebtId(sale.id)) || sale.linkedDebtId && linkedDebtIds.has(sale.linkedDebtId)) {
      continue;
    }
    const balanceDue = round22(Math.max(0, Number(sale.balanceDue) || 0));
    const amountPaid = round22(Math.max(0, Number(sale.amountPaid) || 0));
    const isDebtRelatedPaid = sale.paymentStatus === "paid" && (sale.paymentMethod === "credit" || isIsoDateLike2(sale.dueDate)) || sale.paymentStatus === "partial" && amountPaid > 0;
    if (isDebtRelatedPaid && amountPaid > 0) {
      paidDebtsAmount = round22(paidDebtsAmount + amountPaid);
      if (sale.paymentStatus === "paid") {
        paidInvoicesCount += 1;
      }
    }
    if (balanceDue <= 0) continue;
    openDebtsCount += 1;
    totalCustomerDebts = round22(totalCustomerDebts + balanceDue);
    const customerName = (sale.customerName || "Walk-in Customer").trim() || "Walk-in Customer";
    const customerKey = customerName.toLowerCase();
    const customerPhone = (sale.customerPhone || "").trim() || customerPhoneMap.get(customerKey) || void 0;
    let bucket = debtorBuckets.get(customerKey);
    if (!bucket) {
      bucket = {
        customerKey,
        customerName,
        customerPhone,
        totalBalance: 0,
        overdueBalance: 0,
        dueSoonBalance: 0,
        noDueDateBalance: 0,
        invoiceCount: 0,
        overdueInvoicesCount: 0,
        dueTodayHit: false,
        nextDueDate: null,
        oldestDueDate: null,
        invoiceIds: []
      };
      debtorBuckets.set(customerKey, bucket);
    }
    bucket.totalBalance = round22(bucket.totalBalance + balanceDue);
    bucket.invoiceCount += 1;
    bucket.invoiceIds.push(sale.id);
    if (!bucket.customerPhone && customerPhone) {
      bucket.customerPhone = customerPhone;
    }
    const dueIso = isIsoDateLike2(sale.dueDate) ? sale.dueDate.trim().slice(0, 10) : null;
    if (!dueIso) {
      noDueDateCount += 1;
      noDueDateAmount = round22(noDueDateAmount + balanceDue);
      bucket.noDueDateBalance = round22(bucket.noDueDateBalance + balanceDue);
      continue;
    }
    if (!bucket.oldestDueDate || dueIso < bucket.oldestDueDate) {
      bucket.oldestDueDate = dueIso;
    }
    const daysUntil = diffDaysIso2(targetDate, dueIso);
    if (daysUntil < 0) {
      overdueCount += 1;
      overdueAmount = round22(overdueAmount + balanceDue);
      bucket.overdueBalance = round22(bucket.overdueBalance + balanceDue);
      bucket.overdueInvoicesCount += 1;
    } else if (daysUntil === 0) {
      dueTodayCount += 1;
      dueTodayAmount = round22(dueTodayAmount + balanceDue);
      bucket.dueSoonBalance = round22(bucket.dueSoonBalance + balanceDue);
      bucket.dueTodayHit = true;
      if (!bucket.nextDueDate || dueIso < bucket.nextDueDate) {
        bucket.nextDueDate = dueIso;
      }
    } else if (daysUntil <= reminderDays) {
      approachingCount += 1;
      approachingAmount = round22(approachingAmount + balanceDue);
      bucket.dueSoonBalance = round22(bucket.dueSoonBalance + balanceDue);
      if (!bucket.nextDueDate || dueIso < bucket.nextDueDate) {
        bucket.nextDueDate = dueIso;
      }
    } else {
      if (!bucket.nextDueDate || dueIso < bucket.nextDueDate) {
        bucket.nextDueDate = dueIso;
      }
    }
  }
  const debtors = Array.from(debtorBuckets.values()).map((b) => {
    const status = b.overdueBalance > 0 ? "overdue" : b.dueTodayHit ? "due_today" : b.dueSoonBalance > 0 || b.nextDueDate !== null ? "approaching" : "no_due_date";
    return {
      customerKey: b.customerKey,
      customerName: b.customerName,
      customerPhone: b.customerPhone,
      totalBalance: b.totalBalance,
      overdueBalance: b.overdueBalance,
      dueSoonBalance: b.dueSoonBalance,
      noDueDateBalance: b.noDueDateBalance,
      invoiceCount: b.invoiceCount,
      overdueInvoicesCount: b.overdueInvoicesCount,
      nextDueDate: b.nextDueDate,
      oldestDueDate: b.oldestDueDate,
      invoiceIds: b.invoiceIds,
      status,
      route: b.dedicatedDebtId ? `/debts?highlight=${encodeURIComponent(b.dedicatedDebtId)}` : `/reports?section=debts&customer=${encodeURIComponent(b.customerName)}`
    };
  }).sort(
    (a, b) => b.overdueBalance - a.overdueBalance || b.dueSoonBalance - a.dueSoonBalance || b.totalBalance - a.totalBalance
  );
  return {
    totalCustomerDebts,
    openDebtsCount,
    overdueAmount,
    overdueCount,
    dueTodayAmount,
    dueTodayCount,
    approachingAmount,
    approachingCount,
    noDueDateAmount,
    noDueDateCount,
    paidDebtsAmount,
    paidInvoicesCount,
    debtors
  };
}
function evaluateSmartBusinessAlerts(input) {
  const now = input.now ?? /* @__PURE__ */ new Date();
  const evaluatedAtIso = now.toISOString();
  const timezone = input.preferences?.timezone || input.business.timezone || "Africa/Dar_es_Salaam";
  const currency = input.business.currency || input.preferences?.currency || "TZS";
  const lang = input.language || input.preferences?.language || input.business.language || "sw";
  const reportDate = getBusinessDateAndTime(timezone, now).isoDate;
  const businessName = input.business.name;
  const businessId = input.business.id;
  const expiryAlertDays = Math.max(
    1,
    Math.min(365, Math.round(input.preferences?.expiryAlertDays || DEFAULT_EXPIRY_ALERT_DAYS))
  );
  const paymentReminderDays = Math.max(
    1,
    Math.min(90, Math.round(input.preferences?.paymentReminderDays || DEFAULT_PAYMENT_REMINDER_DAYS))
  );
  const salesDropThresholdPct = Math.max(
    5,
    Math.min(95, Number(input.preferences?.salesDropThresholdPct || DEFAULT_SALES_DROP_THRESHOLD_PCT))
  );
  const configuredBudget = Number(input.preferences?.monthlyExpenseBudget) > 0 ? Number(input.preferences?.monthlyExpenseBudget) : Number(input.business.monthlyExpenseBudget) > 0 ? Number(input.business.monthlyExpenseBudget) : null;
  const candidateAlerts = [];
  const catConfig = input.preferences?.categories;
  const respectPrefs = input.respectCategoryPreferences !== false;
  const pushAlert = (alert) => {
    const normalized = normalizeSmartAlertCategory(alert.category);
    if (respectPrefs && !isCategoryEnabled(normalized, catConfig)) {
      return;
    }
    candidateAlerts.push({
      ...alert,
      ownerId: input.ownerId,
      businessId,
      businessName,
      currency,
      reportDate,
      status: "active",
      isRead: false,
      pushDelivered: false,
      createdAt: alert.createdAt ?? evaluatedAtIso,
      updatedAt: alert.updatedAt ?? evaluatedAtIso
    });
  };
  const debtPortfolio = computeCustomerDebtPortfolio({
    sales: input.sales,
    debts: input.debts,
    customers: input.customers,
    reportDate,
    paymentReminderDays,
    currency
  });
  const hasCustomerDebtDocs = Boolean(
    input.debts?.some((d) => d.debtType === "customer" && Number(d.remainingBalance) > 0)
  );
  if (debtPortfolio.totalCustomerDebts > 0) {
    const overdueTag = debtPortfolio.overdueAmount > 0 ? tr(lang, {
      sw: ` Kati yake ${formatMoney(debtPortfolio.overdueAmount, currency)} (${debtPortfolio.overdueCount}) yamechelewa.`,
      en: ` ${formatMoney(debtPortfolio.overdueAmount, currency)} (${debtPortfolio.overdueCount}) overdue.`,
      fr: ` Dont ${formatMoney(debtPortfolio.overdueAmount, currency)} (${debtPortfolio.overdueCount}) en retard.`
    }) : debtPortfolio.dueTodayAmount > 0 ? tr(lang, {
      sw: ` Kati yake ${formatMoney(debtPortfolio.dueTodayAmount, currency)} yanadaiwa leo.`,
      en: ` ${formatMoney(debtPortfolio.dueTodayAmount, currency)} due today.`,
      fr: ` Dont ${formatMoney(debtPortfolio.dueTodayAmount, currency)} \xE0 payer aujourd'hui.`
    }) : debtPortfolio.approachingAmount > 0 ? tr(lang, {
      sw: ` Kati yake ${formatMoney(debtPortfolio.approachingAmount, currency)} yanakaribia kulipwa.`,
      en: ` ${formatMoney(debtPortfolio.approachingAmount, currency)} due soon.`,
      fr: ` Dont ${formatMoney(debtPortfolio.approachingAmount, currency)} \xE0 \xE9ch\xE9ance proche.`
    }) : "";
    const summarySeverity = debtPortfolio.overdueAmount > 0 || debtPortfolio.dueTodayAmount > 0 ? "critical" : debtPortfolio.approachingAmount > 0 ? "upcoming" : "warning";
    pushAlert({
      id: `smart_${businessId}_customer_debt_summary`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: "customer_debt",
      severity: summarySeverity,
      priority: summarySeverity === "critical" ? "high" : "medium",
      relatedEntityType: "business",
      relatedEntityId: businessId,
      metricValue: debtPortfolio.totalCustomerDebts,
      fingerprint: `cust_debt_sum:${debtPortfolio.totalCustomerDebts}:${debtPortfolio.overdueAmount}:${debtPortfolio.openDebtsCount}`,
      title: summarySeverity === "critical" ? tr(lang, {
        sw: `Deni la mteja limechelewa (${formatMoney(debtPortfolio.overdueAmount > 0 ? debtPortfolio.overdueAmount : debtPortfolio.dueTodayAmount, currency)})`,
        en: `Overdue customer debts (${formatMoney(debtPortfolio.overdueAmount > 0 ? debtPortfolio.overdueAmount : debtPortfolio.dueTodayAmount, currency)})`,
        fr: `Dettes clients en retard (${formatMoney(debtPortfolio.overdueAmount > 0 ? debtPortfolio.overdueAmount : debtPortfolio.dueTodayAmount, currency)})`
      }) : tr(lang, {
        sw: `Madeni ya wateja: ${formatMoney(debtPortfolio.totalCustomerDebts, currency)}`,
        en: `Customer debts: ${formatMoney(debtPortfolio.totalCustomerDebts, currency)}`,
        fr: `Cr\xE9ances clients : ${formatMoney(debtPortfolio.totalCustomerDebts, currency)}`
      }),
      message: tr(lang, {
        sw: `Una wateja wenye madeni ya jumla ${formatMoney(debtPortfolio.totalCustomerDebts, currency)} (${debtPortfolio.openDebtsCount} ankara).${overdueTag}`,
        en: `You have ${debtPortfolio.openDebtsCount} unpaid customer invoice(s) totaling ${formatMoney(debtPortfolio.totalCustomerDebts, currency)}.${overdueTag}`,
        fr: `Vous avez ${debtPortfolio.openDebtsCount} facture(s) client impay\xE9e(s) pour ${formatMoney(debtPortfolio.totalCustomerDebts, currency)}.${overdueTag}`
      }),
      recommendedAction: tr(lang, {
        sw: "Fungua orodha ya madeni na fuatilia malipo kwanza.",
        en: "Open the debt list and follow up on overdue payments first.",
        fr: "Ouvrez la liste des dettes et relancez les paiements en retard."
      }),
      route: hasCustomerDebtDocs ? "/debts?type=customer" : "/reports?section=debts"
    });
    const urgentDebtors = debtPortfolio.debtors.filter((d) => d.overdueBalance > 0 || d.dueSoonBalance > 0 || d.status === "due_today").slice(0, 4);
    for (const debtor of urgentDebtors) {
      const debtorSev = debtor.overdueBalance > 0 || debtor.status === "due_today" ? "critical" : "upcoming";
      const dueStr = debtor.oldestDueDate || debtor.nextDueDate || void 0;
      pushAlert({
        id: `smart_${businessId}_customer_debt_${sanitizeEntityKey(debtor.customerKey)}`,
        reportId: `smart_${businessId}_${reportDate}`,
        category: "customer_debt",
        severity: debtorSev,
        priority: debtorSev === "critical" ? "high" : "medium",
        relatedEntityType: "customer",
        relatedEntityId: debtor.invoiceIds[0] || debtor.customerKey,
        metricValue: debtor.totalBalance,
        dueDate: dueStr,
        fingerprint: `debtor:${debtor.customerKey}:${debtor.totalBalance}:${debtor.overdueBalance}:${dueStr || ""}`,
        title: debtor.overdueBalance > 0 ? tr(lang, {
          sw: `Deni la mteja limechelewa \xB7 ${debtor.customerName}`,
          en: `Customer debt overdue \xB7 ${debtor.customerName}`,
          fr: `Dette client en retard \xB7 ${debtor.customerName}`
        }) : tr(lang, {
          sw: `Malipo ya deni yanakaribia \xB7 ${debtor.customerName}`,
          en: `Debt payment due soon \xB7 ${debtor.customerName}`,
          fr: `Paiement de dette proche \xB7 ${debtor.customerName}`
        }),
        message: debtor.overdueBalance > 0 ? tr(lang, {
          sw: `${debtor.customerName} anadaiwa ${formatMoney(debtor.totalBalance, currency)} (${formatMoney(debtor.overdueBalance, currency)} imechelewa${dueStr ? ` tangu ${dueStr}` : ""}).`,
          en: `${debtor.customerName} owes ${formatMoney(debtor.totalBalance, currency)} (${formatMoney(debtor.overdueBalance, currency)} overdue${dueStr ? ` since ${dueStr}` : ""}).`,
          fr: `${debtor.customerName} doit ${formatMoney(debtor.totalBalance, currency)} (${formatMoney(debtor.overdueBalance, currency)} en retard${dueStr ? ` depuis ${dueStr}` : ""}).`
        }) : tr(lang, {
          sw: `${debtor.customerName} anadaiwa ${formatMoney(debtor.totalBalance, currency)}${dueStr ? ` (mwisho ${dueStr})` : ""}.`,
          en: `${debtor.customerName} owes ${formatMoney(debtor.totalBalance, currency)}${dueStr ? ` (due ${dueStr})` : ""}.`,
          fr: `${debtor.customerName} doit ${formatMoney(debtor.totalBalance, currency)}${dueStr ? ` (\xE9ch\xE9ance ${dueStr})` : ""}.`
        }),
        recommendedAction: debtor.customerPhone ? tr(lang, {
          sw: `Wasiliana na ${debtor.customerName} (${debtor.customerPhone}) kukusanya malipo.`,
          en: `Contact ${debtor.customerName} (${debtor.customerPhone}) to collect payment.`,
          fr: `Contactez ${debtor.customerName} (${debtor.customerPhone}) pour encaisser.`
        }) : tr(lang, {
          sw: `Kagua deni la ${debtor.customerName} kwenye daftari la madeni.`,
          en: `Review ${debtor.customerName}'s invoices in the debt ledger.`,
          fr: `Consultez les factures de ${debtor.customerName} dans les dettes.`
        }),
        route: debtor.route
      });
    }
  }
  const obligationItems = [];
  for (const p of input.purchases) {
    if (p.paymentStatus !== "unpaid") continue;
    const dueIso = isIsoDateLike2(p.dueDate) ? p.dueDate.slice(0, 10) : null;
    const daysDelta = dueIso ? diffDaysIso2(reportDate, dueIso) : null;
    const status = daysDelta === null ? "unscheduled_unpaid" : daysDelta < 0 ? "overdue" : daysDelta === 0 ? "due_today" : "upcoming";
    obligationItems.push({
      id: p.id,
      sourceType: "purchase",
      obligationType: "supplier",
      title: `${p.orderNumber} \xB7 ${p.productName}`,
      counterparty: p.supplierName,
      amount: round22(Number(p.totalCost) || 0),
      dueDate: dueIso,
      daysDelta,
      status,
      route: `/purchases?highlight=${encodeURIComponent(p.id)}`
    });
  }
  for (const e of input.expenses) {
    const payStatus = e.paymentStatus || "paid";
    if (payStatus !== "unpaid" && payStatus !== "pending") continue;
    const dueIso = isIsoDateLike2(e.dueDate) ? e.dueDate.slice(0, 10) : null;
    const daysDelta = dueIso ? diffDaysIso2(reportDate, dueIso) : null;
    const status = daysDelta === null ? "unscheduled_unpaid" : daysDelta < 0 ? "overdue" : daysDelta === 0 ? "due_today" : "upcoming";
    obligationItems.push({
      id: e.id,
      sourceType: "expense",
      obligationType: inferObligationType(e.category, e.obligationType),
      title: e.title,
      counterparty: e.vendor || e.category,
      amount: round22(Number(e.amount) || 0),
      dueDate: dueIso,
      daysDelta,
      status,
      route: `/expenses?highlight=${encodeURIComponent(e.id)}`
    });
  }
  for (const d of input.debts || []) {
    if (d.debtType !== "business") continue;
    const rem = round22(Math.max(0, Number(d.originalAmount) - Number(d.amountPaid)));
    if (rem <= 0 || d.status === "paid") continue;
    const dueIso = isIsoDateLike2(d.dueDate) ? d.dueDate.slice(0, 10) : null;
    const daysDelta = dueIso ? diffDaysIso2(reportDate, dueIso) : null;
    const status = daysDelta === null ? "unscheduled_unpaid" : daysDelta < 0 ? "overdue" : daysDelta === 0 ? "due_today" : "upcoming";
    obligationItems.push({
      id: d.id,
      sourceType: "debt",
      obligationType: "other",
      title: tr(lang, {
        sw: `Deni la biashara \xB7 ${d.counterpartyName}`,
        en: `Business debt \xB7 ${d.counterpartyName}`,
        fr: `Dette entreprise \xB7 ${d.counterpartyName}`
      }),
      counterparty: d.counterpartyName,
      amount: rem,
      dueDate: dueIso,
      daysDelta,
      status,
      route: `/debts?highlight=${encodeURIComponent(d.id)}`
    });
  }
  obligationItems.sort((a, b) => {
    const rank = { overdue: 0, due_today: 1, upcoming: 2, unscheduled_unpaid: 3 };
    return rank[a.status] - rank[b.status] || b.amount - a.amount;
  });
  const overdueObligations = obligationItems.filter((item) => item.status === "overdue");
  const upcomingObligations = obligationItems.filter(
    (item) => item.status === "due_today" || item.status === "upcoming" && item.daysDelta !== null && item.daysDelta <= paymentReminderDays
  );
  const totalPayableAmount = round22(
    obligationItems.reduce((sum, item) => sum + item.amount, 0)
  );
  const overduePayableAmount = round22(
    overdueObligations.reduce((sum, item) => sum + item.amount, 0)
  );
  const upcomingPayableAmount = round22(
    upcomingObligations.reduce((sum, item) => sum + item.amount, 0)
  );
  if (totalPayableAmount > 0) {
    const hasOverduePayable = overdueObligations.length > 0;
    const topCounterparties = Array.from(
      new Set(obligationItems.slice(0, 3).map((item) => item.counterparty))
    ).join(", ");
    pushAlert({
      id: `smart_${businessId}_payable_debt_summary`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: "payable_debt",
      severity: hasOverduePayable ? "critical" : "warning",
      priority: hasOverduePayable ? "high" : "medium",
      relatedEntityType: obligationItems[0].sourceType,
      relatedEntityId: obligationItems[0].id,
      metricValue: totalPayableAmount,
      dueDate: overdueObligations[0]?.dueDate || void 0,
      fingerprint: `payable:${totalPayableAmount}:${overduePayableAmount}:${obligationItems.length}`,
      title: hasOverduePayable ? tr(lang, {
        sw: `Malipo ya biashara yamechelewa (${formatMoney(overduePayableAmount, currency)})`,
        en: `Overdue business payments (${formatMoney(overduePayableAmount, currency)})`,
        fr: `Paiements en retard (${formatMoney(overduePayableAmount, currency)})`
      }) : tr(lang, {
        sw: `Malipo yanayosubiriwa: ${formatMoney(totalPayableAmount, currency)}`,
        en: `Pending payments: ${formatMoney(totalPayableAmount, currency)}`,
        fr: `Paiements en attente : ${formatMoney(totalPayableAmount, currency)}`
      }),
      message: tr(lang, {
        sw: `Biashara ina malipo ${obligationItems.length} ya kulipa (${topCounterparties}) yenye jumla ya ${formatMoney(totalPayableAmount, currency)}.`,
        en: `You have ${obligationItems.length} unpaid bill(s) or supplier balance(s) (${topCounterparties}) totaling ${formatMoney(totalPayableAmount, currency)}.`,
        fr: `Vous avez ${obligationItems.length} facture(s) \xE0 r\xE9gler (${topCounterparties}) pour ${formatMoney(totalPayableAmount, currency)}.`
      }),
      recommendedAction: tr(lang, {
        sw: "Fungua rekodi kuangalia ankara ambazo hazijalipwa.",
        en: "Open records to review unpaid supplier orders and bills.",
        fr: "Ouvrez les dossiers pour v\xE9rifier les factures impay\xE9es."
      }),
      route: obligationItems[0].route
    });
  }
  for (const item of upcomingObligations.slice(0, 5)) {
    const isDueToday = item.status === "due_today";
    pushAlert({
      id: `smart_${businessId}_upcoming_payment_${sanitizeEntityKey(item.id)}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: "upcoming_payment",
      severity: isDueToday ? "warning" : "upcoming",
      priority: isDueToday ? "high" : "medium",
      relatedEntityType: item.sourceType,
      relatedEntityId: item.id,
      metricValue: item.amount,
      dueDate: item.dueDate || void 0,
      fingerprint: `upcoming:${item.id}:${item.amount}:${item.dueDate || ""}:${item.status}`,
      title: isDueToday ? tr(lang, {
        sw: `Malipo yanapaswa kulipwa leo \xB7 ${item.title}`,
        en: `Payment due today \xB7 ${item.title}`,
        fr: `Paiement d\xFB aujourd'hui \xB7 ${item.title}`
      }) : tr(lang, {
        sw: `Malipo ya deni yanakaribia \xB7 ${item.title}`,
        en: `Upcoming payment \xB7 ${item.title}`,
        fr: `Paiement \xE0 venir \xB7 ${item.title}`
      }),
      message: isDueToday ? tr(lang, {
        sw: `Malipo ya ${item.counterparty} (${formatMoney(item.amount, currency)}) yanatakiwa kulipwa leo (${item.dueDate}).`,
        en: `Payment to ${item.counterparty} (${formatMoney(item.amount, currency)}) is due today (${item.dueDate}).`,
        fr: `Le paiement \xE0 ${item.counterparty} (${formatMoney(item.amount, currency)}) est d\xFB aujourd'hui (${item.dueDate}).`
      }) : tr(lang, {
        sw: `Malipo ya ${item.counterparty} (${formatMoney(item.amount, currency)}) yanakaribia \u2014 siku ${item.daysDelta} zimebaki (${item.dueDate}).`,
        en: `Payment to ${item.counterparty} (${formatMoney(item.amount, currency)}) is due in ${item.daysDelta} day(s) (${item.dueDate}).`,
        fr: `Le paiement \xE0 ${item.counterparty} (${formatMoney(item.amount, currency)}) est d\xFB dans ${item.daysDelta} jour(s) (${item.dueDate}).`
      }),
      recommendedAction: tr(lang, {
        sw: "Andaa malipo na uweke alama imelipwa ukikamilisha.",
        en: "Prepare payment and mark it paid once settled.",
        fr: "Pr\xE9parez le r\xE8glement et marquez-le comme pay\xE9 une fois effectu\xE9."
      }),
      route: item.route
    });
  }
  const activeProducts = input.products.filter((p) => p.status !== "archived");
  const lowStockProducts = activeProducts.filter((p) => Number(p.quantity) <= Number(p.minStockLevel)).map((p) => ({
    productId: p.id,
    name: p.name,
    sku: p.sku,
    quantity: round22(Number(p.quantity) || 0),
    minStockLevel: round22(Number(p.minStockLevel) || 0),
    unit: p.unit
  })).sort((a, b) => a.quantity - b.quantity);
  for (const item of lowStockProducts.slice(0, 6)) {
    const isOut = item.quantity <= 0;
    pushAlert({
      id: `smart_${businessId}_low_stock_${sanitizeEntityKey(item.productId)}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: "low_stock",
      severity: isOut ? "critical" : "warning",
      priority: isOut ? "high" : "medium",
      relatedEntityType: "product",
      relatedEntityId: item.productId,
      metricValue: item.quantity,
      fingerprint: `stock:${item.productId}:${item.quantity}:${item.minStockLevel}`,
      title: isOut ? tr(lang, {
        sw: `Bidhaa ya ${item.name} imeisha stoo`,
        en: `${item.name} is out of stock`,
        fr: `${item.name} est en rupture de stock`
      }) : tr(lang, {
        sw: `Bidhaa ya ${item.name} imekaribia kuisha`,
        en: `${item.name} is running low`,
        fr: `Stock faible : ${item.name}`
      }),
      message: isOut ? tr(lang, {
        sw: `${item.name} imebaki 0 ${item.unit}. Agiza mzigo mpya mapema ili usikose wateja.`,
        en: `${item.name} has 0 ${item.unit} left. Restock soon to avoid missed sales.`,
        fr: `${item.name} n'a plus de stock (0 ${item.unit}). R\xE9approvisionnez rapidement.`
      }) : tr(lang, {
        sw: `${item.name} imebaki ${item.quantity} ${item.unit} (kiwango cha chini ni ${item.minStockLevel} ${item.unit}).`,
        en: `Only ${item.quantity} ${item.unit} left for ${item.name} (minimum is ${item.minStockLevel} ${item.unit}).`,
        fr: `Il reste ${item.quantity} ${item.unit} de ${item.name} (seuil minimum : ${item.minStockLevel} ${item.unit}).`
      }),
      recommendedAction: tr(lang, {
        sw: "Fungua stoo kuongeza mzigo au kuweka oda mpya.",
        en: "Open inventory to restock this product.",
        fr: "Ouvrez le stock pour r\xE9approvisionner ce produit."
      }),
      route: `/inventory?highlight=${encodeURIComponent(item.productId)}`
    });
  }
  const expiringProducts = [];
  for (const p of activeProducts) {
    if (Number(p.quantity) <= 0 || !isIsoDateLike2(p.expiryDate)) continue;
    const expiryIso = p.expiryDate.slice(0, 10);
    const daysRemaining = diffDaysIso2(reportDate, expiryIso);
    if (daysRemaining > expiryAlertDays) continue;
    const status = daysRemaining <= 0 ? "expired" : daysRemaining <= 7 ? "expiring_critical" : "expiring_soon";
    expiringProducts.push({
      productId: p.id,
      name: p.name,
      sku: p.sku,
      quantity: round22(Number(p.quantity) || 0),
      unit: p.unit,
      expiryDate: expiryIso,
      daysRemaining,
      status,
      route: `/inventory?highlight=${encodeURIComponent(p.id)}`
    });
  }
  expiringProducts.sort((a, b) => a.daysRemaining - b.daysRemaining);
  for (const exp of expiringProducts.slice(0, 6)) {
    const sev = exp.daysRemaining <= 0 ? "critical" : exp.daysRemaining <= 7 ? "warning" : "upcoming";
    pushAlert({
      id: `smart_${businessId}_expiring_stock_${sanitizeEntityKey(exp.productId)}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: "expiring_stock",
      severity: sev,
      priority: exp.daysRemaining <= 7 ? "high" : "medium",
      relatedEntityType: "product",
      relatedEntityId: exp.productId,
      metricValue: exp.daysRemaining,
      dueDate: exp.expiryDate,
      fingerprint: `expiry:${exp.productId}:${exp.expiryDate}:${exp.daysRemaining <= 0 ? "exp" : exp.daysRemaining <= 7 ? "w" : "u"}`,
      title: exp.daysRemaining <= 0 ? tr(lang, {
        sw: `Bidhaa ya ${exp.name} muda wake umeisha`,
        en: `Expired product \xB7 ${exp.name}`,
        fr: `Produit expir\xE9 \xB7 ${exp.name}`
      }) : tr(lang, {
        sw: `Bidhaa ya ${exp.name} inakaribia kuisha muda`,
        en: `Expiring soon \xB7 ${exp.name}`,
        fr: `Expire bient\xF4t \xB7 ${exp.name}`
      }),
      message: exp.daysRemaining <= 0 ? tr(lang, {
        sw: `${exp.name} (${exp.quantity} ${exp.unit}) ilipita muda wake ${exp.expiryDate}. Ondoa kwenye mauzo.`,
        en: `${exp.name} (${exp.quantity} ${exp.unit}) expired on ${exp.expiryDate}. Remove from sale.`,
        fr: `${exp.name} (${exp.quantity} ${exp.unit}) a expir\xE9 le ${exp.expiryDate}. Retirez-le de la vente.`
      }) : tr(lang, {
        sw: `${exp.name} (${exp.quantity} ${exp.unit}) inaisha muda baada ya siku ${exp.daysRemaining} (${exp.expiryDate}).`,
        en: `${exp.name} (${exp.quantity} ${exp.unit}) expires in ${exp.daysRemaining} day(s) (${exp.expiryDate}).`,
        fr: `${exp.name} (${exp.quantity} ${exp.unit}) expire dans ${exp.daysRemaining} jour(s) (${exp.expiryDate}).`
      }),
      recommendedAction: exp.daysRemaining <= 0 ? tr(lang, {
        sw: "Kagua mzigo huu na usiuze bidhaa zilizopitwa na muda.",
        en: "Inspect this batch and stop selling expired units.",
        fr: "V\xE9rifiez ce lot et cessez la vente des unit\xE9s expir\xE9es."
      }) : tr(lang, {
        sw: "Uza mzigo huu kwanza au weka ofa kabla ya muda kuisha.",
        en: "Sell this batch first or offer a clearance discount.",
        fr: "Vendez ce lot en priorit\xE9 ou proposez une remise."
      }),
      route: exp.route
    });
  }
  const recentStart = addDaysIso2(reportDate, -6);
  const prevEnd = addDaysIso2(reportDate, -7);
  const prevStart = addDaysIso2(reportDate, -13);
  const recentSales = input.sales.filter((s) => {
    const d = (s.saleDate || "").slice(0, 10);
    return d >= recentStart && d <= reportDate;
  });
  const previousSales = input.sales.filter((s) => {
    const d = (s.saleDate || "").slice(0, 10);
    return d >= prevStart && d <= prevEnd;
  });
  const recentWindowRevenue = round22(
    recentSales.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0)
  );
  const previousWindowRevenue = round22(
    previousSales.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0)
  );
  const previousActiveSaleDays = new Set(
    previousSales.map((s) => (s.saleDate || "").slice(0, 10)).filter(Boolean)
  ).size;
  const totalActiveSaleDays = new Set(
    input.sales.map((s) => (s.saleDate || "").slice(0, 10)).filter(Boolean)
  ).size;
  const hasSufficientHistory = previousWindowRevenue > 0 && (previousSales.length >= 3 || previousActiveSaleDays >= 3);
  const salesChangePct = hasSufficientHistory ? round22((recentWindowRevenue - previousWindowRevenue) / previousWindowRevenue * 100) : null;
  if (hasSufficientHistory && salesChangePct !== null) {
    if (salesChangePct <= -salesDropThresholdPct) {
      const dropPctAbs = Math.abs(salesChangePct);
      const sev = dropPctAbs >= 45 ? "critical" : "warning";
      pushAlert({
        id: `smart_${businessId}_sales_performance_drop`,
        reportId: `smart_${businessId}_${reportDate}`,
        category: "sales_performance",
        severity: sev,
        priority: sev === "critical" ? "high" : "medium",
        relatedEntityType: "business",
        relatedEntityId: businessId,
        metricValue: salesChangePct,
        fingerprint: `sales_drop:${Math.round(dropPctAbs)}:${recentWindowRevenue}:${previousWindowRevenue}`,
        title: tr(lang, {
          sw: `Mauzo yameshuka kwa ${dropPctAbs.toFixed(0)}%`,
          en: `Sales dropped by ${dropPctAbs.toFixed(0)}%`,
          fr: `Baisse des ventes de ${dropPctAbs.toFixed(0)}%`
        }),
        message: tr(lang, {
          sw: `Mauzo ya siku 7 (${formatMoney(recentWindowRevenue, currency)}) yameshuka kuliko wiki iliyopita (${formatMoney(previousWindowRevenue, currency)}).`,
          en: `Sales over the last 7 days (${formatMoney(recentWindowRevenue, currency)}) are lower than the prior week (${formatMoney(previousWindowRevenue, currency)}).`,
          fr: `Les ventes des 7 derniers jours (${formatMoney(recentWindowRevenue, currency)}) ont baiss\xE9 par rapport \xE0 la semaine pr\xE9c\xE9dente (${formatMoney(previousWindowRevenue, currency)}).`
        }),
        recommendedAction: tr(lang, {
          sw: "Kagua bidhaa zilizouzwa chini na uhakikishe stoo ipo ya kutosha.",
          en: "Check slow items and make sure fast-moving products are in stock.",
          fr: "V\xE9rifiez vos produits phares et leur disponibilit\xE9 en stock."
        }),
        route: "/sales"
      });
    } else if (salesChangePct >= 20 && recentWindowRevenue > 0) {
      pushAlert({
        id: `smart_${businessId}_sales_performance_surge`,
        reportId: `smart_${businessId}_${reportDate}`,
        category: "sales_performance",
        severity: "success",
        priority: "low",
        relatedEntityType: "business",
        relatedEntityId: businessId,
        metricValue: salesChangePct,
        fingerprint: `sales_up:${Math.round(salesChangePct)}:${recentWindowRevenue}`,
        title: tr(lang, {
          sw: `Mauzo yamepanda kwa +${salesChangePct.toFixed(0)}%`,
          en: `Sales grew by +${salesChangePct.toFixed(0)}%`,
          fr: `Ventes en hausse de +${salesChangePct.toFixed(0)}%`
        }),
        message: tr(lang, {
          sw: `Mauzo ya siku 7 (${formatMoney(recentWindowRevenue, currency)}) yamepanda ukilinganisha na wiki iliyopita (${formatMoney(previousWindowRevenue, currency)}).`,
          en: `Last 7 days sales (${formatMoney(recentWindowRevenue, currency)}) increased vs prior week (${formatMoney(previousWindowRevenue, currency)}).`,
          fr: `Les ventes des 7 derniers jours (${formatMoney(recentWindowRevenue, currency)}) ont augment\xE9 par rapport \xE0 la semaine pr\xE9c\xE9dente (${formatMoney(previousWindowRevenue, currency)}).`
        }),
        recommendedAction: tr(lang, {
          sw: "Endeleza upatikanaji wa stoo kwa bidhaa zinazotoka haraka.",
          en: "Keep fast-moving products well stocked.",
          fr: "Maintenez le stock sur vos articles les plus vendus."
        }),
        route: "/sales"
      });
    }
  }
  const monthKey = reportDate.slice(0, 7);
  const currentMonthExpenses = round22(
    input.expenses.filter((e) => (e.expenseDate || "").slice(0, 7) === monthKey).reduce((sum, e) => sum + (Number(e.amount) || 0), 0)
  );
  const todayExpenses = round22(
    input.expenses.filter((e) => (e.expenseDate || "").slice(0, 10) === reportDate).reduce((sum, e) => sum + (Number(e.amount) || 0), 0)
  );
  const histStart = addDaysIso2(reportDate, -30);
  const histEnd = addDaysIso2(reportDate, -1);
  const histExpenses = input.expenses.filter((e) => {
    const d = (e.expenseDate || "").slice(0, 10);
    return d >= histStart && d <= histEnd;
  });
  const histExpenseDays = new Set(
    histExpenses.map((e) => (e.expenseDate || "").slice(0, 10)).filter(Boolean)
  ).size;
  const histExpenseTotal = round22(
    histExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0)
  );
  const baselineDailyAvg = histExpenseDays >= 3 ? round22(histExpenseTotal / histExpenseDays) : 0;
  const budgetUtilizationPct = configuredBudget && configuredBudget > 0 ? round22(currentMonthExpenses / configuredBudget * 100) : null;
  const isBudgetExceeded = budgetUtilizationPct !== null && currentMonthExpenses >= configuredBudget;
  const isBudgetApproaching = budgetUtilizationPct !== null && !isBudgetExceeded && budgetUtilizationPct >= 80;
  if (configuredBudget && configuredBudget > 0 && budgetUtilizationPct !== null) {
    if (isBudgetExceeded) {
      pushAlert({
        id: `smart_${businessId}_expense_budget_monthly`,
        reportId: `smart_${businessId}_${reportDate}`,
        category: "expense_budget",
        severity: "critical",
        priority: "high",
        relatedEntityType: "business",
        relatedEntityId: businessId,
        metricValue: currentMonthExpenses,
        fingerprint: `budget_over:${monthKey}:${currentMonthExpenses}:${configuredBudget}`,
        title: tr(lang, {
          sw: `Matumizi yamezidi bajeti ya mwezi (${budgetUtilizationPct.toFixed(0)}%)`,
          en: `Monthly expenses exceeded budget (${budgetUtilizationPct.toFixed(0)}%)`,
          fr: `Budget mensuel d\xE9pass\xE9 (${budgetUtilizationPct.toFixed(0)}%)`
        }),
        message: tr(lang, {
          sw: `Matumizi ya mwezi ${monthKey} (${formatMoney(currentMonthExpenses, currency)}) yamezidi bajeti uliyojiwekea (${formatMoney(configuredBudget, currency)}).`,
          en: `Expenses in ${monthKey} (${formatMoney(currentMonthExpenses, currency)}) exceeded your ${formatMoney(configuredBudget, currency)} limit.`,
          fr: `Les d\xE9penses de ${monthKey} (${formatMoney(currentMonthExpenses, currency)}) d\xE9passent le plafond de ${formatMoney(configuredBudget, currency)}.`
        }),
        recommendedAction: tr(lang, {
          sw: "Kagua matumizi makubwa ya mwezi huu na upunguze gharama zisizo za lazima.",
          en: "Review major expenses this month and pause non-essential spending.",
          fr: "V\xE9rifiez vos principales d\xE9penses et limitez les co\xFBts non essentiels."
        }),
        route: "/expenses"
      });
    } else if (isBudgetApproaching) {
      pushAlert({
        id: `smart_${businessId}_expense_budget_monthly`,
        reportId: `smart_${businessId}_${reportDate}`,
        category: "expense_budget",
        severity: "warning",
        priority: "medium",
        relatedEntityType: "business",
        relatedEntityId: businessId,
        metricValue: currentMonthExpenses,
        fingerprint: `budget_near:${monthKey}:${currentMonthExpenses}:${configuredBudget}`,
        title: tr(lang, {
          sw: `Matumizi yanakaribia bajeti ya mwezi (${budgetUtilizationPct.toFixed(0)}%)`,
          en: `Approaching monthly expense limit (${budgetUtilizationPct.toFixed(0)}%)`,
          fr: `Budget mensuel presque atteint (${budgetUtilizationPct.toFixed(0)}%)`
        }),
        message: tr(lang, {
          sw: `Matumizi ya mwezi ${monthKey} yamefikia ${formatMoney(currentMonthExpenses, currency)} kati ya ${formatMoney(configuredBudget, currency)}.`,
          en: `Expenses in ${monthKey} reached ${formatMoney(currentMonthExpenses, currency)} of your ${formatMoney(configuredBudget, currency)} monthly limit.`,
          fr: `Les d\xE9penses de ${monthKey} atteignent ${formatMoney(currentMonthExpenses, currency)} sur ${formatMoney(configuredBudget, currency)}.`
        }),
        recommendedAction: tr(lang, {
          sw: "Fuatilia matumizi yaliyosalia hadi mwisho wa mwezi.",
          en: "Keep an eye on remaining expenses through month end.",
          fr: "Surveillez les d\xE9penses restantes jusqu\u2019\xE0 la fin du mois."
        }),
        route: "/expenses"
      });
    }
  } else if (baselineDailyAvg > 0 && todayExpenses >= baselineDailyAvg * 1.5) {
    const spikePct = round22((todayExpenses - baselineDailyAvg) / baselineDailyAvg * 100);
    const isExtremeSpike = todayExpenses >= baselineDailyAvg * 2.5;
    pushAlert({
      id: `smart_${businessId}_expense_budget_spike`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: "expense_budget",
      severity: isExtremeSpike ? "critical" : "warning",
      priority: isExtremeSpike ? "high" : "medium",
      relatedEntityType: "business",
      relatedEntityId: businessId,
      metricValue: todayExpenses,
      fingerprint: `exp_spike:${reportDate}:${todayExpenses}:${baselineDailyAvg}`,
      title: tr(lang, {
        sw: `Matumizi ya leo yamezidi kawaida (+${spikePct.toFixed(0)}%)`,
        en: `Unusual expense spike today (+${spikePct.toFixed(0)}%)`,
        fr: `D\xE9penses inhabituelles aujourd'hui (+${spikePct.toFixed(0)}%)`
      }),
      message: tr(lang, {
        sw: `Matumizi ya leo (${formatMoney(todayExpenses, currency)}) yapo juu sana kuliko wastani wako wa kawaida (${formatMoney(baselineDailyAvg, currency)}).`,
        en: `Today's expenses (${formatMoney(todayExpenses, currency)}) are higher than your usual daily average (${formatMoney(baselineDailyAvg, currency)}).`,
        fr: `Les d\xE9penses d'aujourd'hui (${formatMoney(todayExpenses, currency)}) d\xE9passent votre moyenne habituelle (${formatMoney(baselineDailyAvg, currency)}).`
      }),
      recommendedAction: tr(lang, {
        sw: "Fungua matumizi kuhakiki risiti za leo.",
        en: "Open Expenses to verify today\u2019s entries.",
        fr: "Ouvrez les D\xE9penses pour v\xE9rifier les re\xE7us du jour."
      }),
      route: "/expenses"
    });
  }
  const todaySalesList = input.sales.filter((s) => (s.saleDate || "").slice(0, 10) === reportDate);
  const todaySalesTotal = round22(
    todaySalesList.reduce((sum, s) => sum + (Number(s.totalAmount) || 0), 0)
  );
  const hasTodayReport = Boolean(
    input.latestReport && input.latestReport.reportDate === reportDate
  );
  if (input.latestWeeklyReport && input.latestWeeklyReport.status === "closed") {
    const wr = input.latestWeeklyReport;
    pushAlert({
      id: `smart_${businessId}_weekly_report_${wr.weekStartDate}`,
      reportId: wr.id,
      category: "business_report",
      severity: "info",
      priority: "low",
      relatedEntityType: "report",
      relatedEntityId: wr.id,
      metricValue: wr.totalSales,
      fingerprint: `weekly:${wr.id}:${wr.txFingerprint || `${wr.totalSales}:${wr.totalExpenses}`}`,
      title: tr(lang, {
        sw: `Ripoti ya wiki imekamilika (${wr.weekStartDate} \u2013 ${wr.weekEndDate})`,
        en: `Weekly report completed (${wr.weekStartDate} \u2013 ${wr.weekEndDate})`,
        fr: `Rapport hebdomadaire termin\xE9 (${wr.weekStartDate} \u2013 ${wr.weekEndDate})`
      }),
      message: tr(lang, {
        sw: `Mauzo: ${formatMoney(wr.totalSales, currency)} \xB7 Matumizi: ${formatMoney(wr.totalExpenses, currency)} \xB7 Faida halisi: ${formatMoney(wr.netProfit, currency)}.`,
        en: `Sales: ${formatMoney(wr.totalSales, currency)} \xB7 Expenses: ${formatMoney(wr.totalExpenses, currency)} \xB7 Net profit: ${formatMoney(wr.netProfit, currency)}.`,
        fr: `Ventes : ${formatMoney(wr.totalSales, currency)} \xB7 D\xE9penses : ${formatMoney(wr.totalExpenses, currency)} \xB7 B\xE9n\xE9fice net : ${formatMoney(wr.netProfit, currency)}.`
      }),
      recommendedAction: tr(lang, {
        sw: "Fungua ripoti ya wiki kuona muhtasari kamili wa biashara.",
        en: "Open weekly report to review full performance.",
        fr: "Ouvrez le rapport hebdomadaire pour voir les d\xE9tails."
      }),
      route: "/reports?section=weekly"
    });
  }
  if (hasTodayReport && input.latestReport) {
    const r = input.latestReport;
    const isProfit = r.dailyProfitOrLoss > 0 && r.totalDailySales > 0;
    pushAlert({
      id: `smart_${businessId}_business_report_${reportDate}`,
      reportId: r.id,
      category: "business_report",
      severity: isProfit ? "success" : "info",
      priority: "low",
      relatedEntityType: "report",
      relatedEntityId: r.id,
      metricValue: r.dailyProfitOrLoss,
      fingerprint: `rep:${r.id}:${r.totalDailySales}:${r.totalDailyExpenses}`,
      title: isProfit ? tr(lang, {
        sw: `Faida ya biashara leo (${reportDate})`,
        en: `Profitable business day (${reportDate})`,
        fr: `Journ\xE9e rentable (${reportDate})`
      }) : tr(lang, {
        sw: `Ripoti ya siku iko tayari (${reportDate})`,
        en: `Daily report is ready (${reportDate})`,
        fr: `Rapport du jour pr\xEAt (${reportDate})`
      }),
      message: tr(lang, {
        sw: `Mauzo: ${formatMoney(r.totalDailySales, currency)} \xB7 Matumizi: ${formatMoney(r.totalDailyExpenses, currency)} \xB7 Faida/Hasara: ${formatMoney(r.dailyProfitOrLoss, currency)}.`,
        en: `Sales: ${formatMoney(r.totalDailySales, currency)} \xB7 Expenses: ${formatMoney(r.totalDailyExpenses, currency)} \xB7 Net: ${formatMoney(r.dailyProfitOrLoss, currency)}.`,
        fr: `Ventes : ${formatMoney(r.totalDailySales, currency)} \xB7 D\xE9penses : ${formatMoney(r.totalDailyExpenses, currency)} \xB7 Net : ${formatMoney(r.dailyProfitOrLoss, currency)}.`
      }),
      recommendedAction: tr(lang, {
        sw: "Fungua ripoti kuona maelezo kamili na ushauri wa AI.",
        en: "Open the report to see complete figures and insights.",
        fr: "Ouvrez le rapport pour voir les chiffres complets."
      }),
      route: `/notifications?tab=reports&reportDate=${reportDate}`
    });
  } else if (todaySalesList.length > 0 || todayExpenses > 0) {
    pushAlert({
      id: `smart_${businessId}_business_report_pending_${reportDate}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: "business_report",
      severity: "info",
      priority: "low",
      relatedEntityType: "business",
      relatedEntityId: businessId,
      metricValue: todaySalesTotal,
      fingerprint: `rep_pending:${reportDate}:${todaySalesList.length}:${todayExpenses}`,
      title: tr(lang, {
        sw: "Ripoti ya leo iko tayari kutengenezwa",
        en: "Today\u2019s report is ready to generate",
        fr: "Le rapport du jour est pr\xEAt \xE0 \xEAtre g\xE9n\xE9r\xE9"
      }),
      message: tr(lang, {
        sw: `Kuna miamala ${todaySalesList.length} ya mauzo leo (${formatMoney(todaySalesTotal, currency)}). Hifadhi ripoti ya leo.`,
        en: `${todaySalesList.length} sale(s) (${formatMoney(todaySalesTotal, currency)}) recorded today. Save today\u2019s report.`,
        fr: `${todaySalesList.length} vente(s) (${formatMoney(todaySalesTotal, currency)}) enregistr\xE9e(s) aujourd'hui.`
      }),
      recommendedAction: tr(lang, {
        sw: "Fungua ripoti ya leo kuhifadhi muhtasari.",
        en: "Open reports to generate today\u2019s summary.",
        fr: "Ouvrez les rapports pour g\xE9n\xE9rer le r\xE9sum\xE9 du jour."
      }),
      route: "/notifications?tab=reports"
    });
  }
  if (todaySalesList.length > 0 && todaySalesTotal > 0) {
    pushAlert({
      id: `smart_${businessId}_sales_recorded_${reportDate}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: "sales_report",
      severity: "info",
      priority: "low",
      relatedEntityType: "sale",
      relatedEntityId: todaySalesList[0].id,
      metricValue: todaySalesTotal,
      fingerprint: `sales_today:${reportDate}:${todaySalesList.length}:${todaySalesTotal}`,
      title: tr(lang, {
        sw: `Mauzo yamerekodiwa leo (${formatMoney(todaySalesTotal, currency)})`,
        en: `Sales recorded today (${formatMoney(todaySalesTotal, currency)})`,
        fr: `Ventes enregistr\xE9es aujourd'hui (${formatMoney(todaySalesTotal, currency)})`
      }),
      message: tr(lang, {
        sw: `Miamala ${todaySalesList.length} ya mauzo imehifadhiwa leo kwa jumla ya ${formatMoney(todaySalesTotal, currency)}.`,
        en: `${todaySalesList.length} sale transaction(s) recorded today totaling ${formatMoney(todaySalesTotal, currency)}.`,
        fr: `${todaySalesList.length} vente(s) enregistr\xE9e(s) aujourd'hui pour ${formatMoney(todaySalesTotal, currency)}.`
      }),
      recommendedAction: tr(lang, {
        sw: "Fungua mauzo kuona risiti na rekodi zote.",
        en: "Open Sales to review today\u2019s invoices.",
        fr: "Ouvrez les Ventes pour consulter les factures du jour."
      }),
      route: "/sales"
    });
  }
  const debtReminders = generateDebtReminders(input.debts || [], {
    todayIso: reportDate,
    currency,
    language: lang,
    businessId
  });
  const unifiedDebtMetrics = computeDebtDashboardMetrics(
    input.debts || [],
    input.debtPayments || [],
    { todayIso: reportDate, businessId }
  );
  if (unifiedDebtMetrics.paymentsReceivedTodayAmount > 0) {
    pushAlert({
      id: `smart_${businessId}_key_activity_payments_today_${reportDate}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: "key_activity",
      severity: "success",
      priority: "low",
      relatedEntityType: "business",
      relatedEntityId: businessId,
      metricValue: unifiedDebtMetrics.paymentsReceivedTodayAmount,
      fingerprint: `pay_today:${reportDate}:${unifiedDebtMetrics.paymentsReceivedTodayAmount}:${unifiedDebtMetrics.paymentsReceivedTodayCount}`,
      title: tr(lang, {
        sw: `Malipo yamepokelewa leo: ${formatMoney(unifiedDebtMetrics.paymentsReceivedTodayAmount, currency)}`,
        en: `Payments received today: ${formatMoney(unifiedDebtMetrics.paymentsReceivedTodayAmount, currency)}`,
        fr: `Paiements re\xE7us aujourd'hui : ${formatMoney(unifiedDebtMetrics.paymentsReceivedTodayAmount, currency)}`
      }),
      message: tr(lang, {
        sw: `Umepokea malipo ${unifiedDebtMetrics.paymentsReceivedTodayCount} ya madeni leo yenye jumla ya ${formatMoney(unifiedDebtMetrics.paymentsReceivedTodayAmount, currency)}.`,
        en: `Received ${unifiedDebtMetrics.paymentsReceivedTodayCount} debt payment(s) today totaling ${formatMoney(unifiedDebtMetrics.paymentsReceivedTodayAmount, currency)}.`,
        fr: `${unifiedDebtMetrics.paymentsReceivedTodayCount} paiement(s) de dette re\xE7u(s) aujourd'hui pour ${formatMoney(unifiedDebtMetrics.paymentsReceivedTodayAmount, currency)}.`
      }),
      recommendedAction: tr(lang, {
        sw: "Fungua rekodi za madeni kuona risiti zilizohifadhiwa.",
        en: "Open Debts to view recorded payment receipts.",
        fr: "Ouvrez les Dettes pour consulter les re\xE7us enregistr\xE9s."
      }),
      route: "/debts"
    });
  } else if (debtPortfolio.paidDebtsAmount > 0 && debtPortfolio.paidInvoicesCount > 0) {
    pushAlert({
      id: `smart_${businessId}_key_activity_paid_debts`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: "key_activity",
      severity: "success",
      priority: "low",
      relatedEntityType: "business",
      relatedEntityId: businessId,
      metricValue: debtPortfolio.paidDebtsAmount,
      fingerprint: `paid_debts:${debtPortfolio.paidDebtsAmount}:${debtPortfolio.paidInvoicesCount}`,
      title: tr(lang, {
        sw: `Malipo ya madeni yamepokelewa: ${formatMoney(debtPortfolio.paidDebtsAmount, currency)}`,
        en: `Debt payments collected: ${formatMoney(debtPortfolio.paidDebtsAmount, currency)}`,
        fr: `Paiements de dettes encaiss\xE9s : ${formatMoney(debtPortfolio.paidDebtsAmount, currency)}`
      }),
      message: tr(lang, {
        sw: `Wateja wamelipa jumla ya ${formatMoney(debtPortfolio.paidDebtsAmount, currency)} (${debtPortfolio.paidInvoicesCount} ankara zilizokamilika).`,
        en: `${formatMoney(debtPortfolio.paidDebtsAmount, currency)} collected across ${debtPortfolio.paidInvoicesCount} settled customer invoice(s).`,
        fr: `${formatMoney(debtPortfolio.paidDebtsAmount, currency)} encaiss\xE9s sur ${debtPortfolio.paidInvoicesCount} facture(s) sold\xE9e(s).`
      }),
      recommendedAction: tr(lang, {
        sw: "Fungua daftari la madeni kuangalia historia ya malipo.",
        en: "Open the debt ledger to review payment history.",
        fr: "Ouvrez le registre des dettes pour voir l\u2019historique."
      }),
      route: "/reports?section=debts"
    });
  }
  const delayedShipments = (input.shipments || []).filter(
    (sh) => sh.status === "delayed" || sh.status === "delivery_attempt_failed"
  );
  if (delayedShipments.length > 0) {
    const first = delayedShipments[0];
    pushAlert({
      id: `smart_${businessId}_key_activity_shipment_delay`,
      reportId: `smart_${businessId}_${reportDate}`,
      shipmentId: first.id,
      category: "key_activity",
      severity: "warning",
      priority: "medium",
      relatedEntityType: "shipment",
      relatedEntityId: first.id,
      metricValue: delayedShipments.length,
      fingerprint: `ship_delay:${delayedShipments.length}:${first.id}:${first.status}`,
      title: tr(lang, {
        sw: `Mzigo unahitaji ufuatiliaji (${delayedShipments.length})`,
        en: `Shipment follow-up needed (${delayedShipments.length})`,
        fr: `Suivi d'exp\xE9dition requis (${delayedShipments.length})`
      }),
      message: tr(lang, {
        sw: `Mzigo ${first.trackingCode} (${first.origin} \u2192 ${first.destination}) umechelewa na unahitaji ufuatiliaji.`,
        en: `Shipment ${first.trackingCode} (${first.origin} \u2192 ${first.destination}) is delayed and needs follow-up.`,
        fr: `L'exp\xE9dition ${first.trackingCode} (${first.origin} \u2192 ${first.destination}) est retard\xE9e.`
      }),
      recommendedAction: tr(lang, {
        sw: "Fungua ufuatiliaji wa mizigo kuwasiliana na dereva au mteja.",
        en: "Open Tracking to coordinate with the driver or customer.",
        fr: "Ouvrez le Suivi pour contacter le chauffeur ou le client."
      }),
      route: "/logistics"
    });
  } else {
    const recentDelivered = (input.shipments || []).filter(
      (sh) => sh.status === "delivered" && ((sh.deliveredAt || "").slice(0, 10) === reportDate || (sh.scheduledDate || "").slice(0, 10) === reportDate)
    );
    if (recentDelivered.length > 0) {
      const first = recentDelivered[0];
      pushAlert({
        id: `smart_${businessId}_key_activity_shipment_delivered`,
        reportId: `smart_${businessId}_${reportDate}`,
        shipmentId: first.id,
        category: "key_activity",
        severity: "success",
        priority: "low",
        relatedEntityType: "shipment",
        relatedEntityId: first.id,
        metricValue: recentDelivered.length,
        fingerprint: `ship_ok:${reportDate}:${recentDelivered.length}:${first.id}`,
        title: tr(lang, {
          sw: `Mizigo ${recentDelivered.length} imefikishwa salama`,
          en: `${recentDelivered.length} shipment(s) delivered`,
          fr: `${recentDelivered.length} exp\xE9dition(s) livr\xE9e(s)`
        }),
        message: tr(lang, {
          sw: `Mzigo ${first.trackingCode} (${first.destination}) umethibitishwa kufika salama.`,
          en: `Shipment ${first.trackingCode} (${first.destination}) confirmed delivered.`,
          fr: `L'exp\xE9dition ${first.trackingCode} (${first.destination}) a bien \xE9t\xE9 livr\xE9e.`
        }),
        recommendedAction: tr(lang, {
          sw: "Fungua rekodi ya mzigo kuona uthibitisho wa kupokelewa.",
          en: "Open Tracking to view delivery confirmation.",
          fr: "Ouvrez le Suivi pour voir la preuve de livraison."
        }),
        route: "/logistics"
      });
    }
  }
  for (const rem of debtReminders.slice(0, 6)) {
    pushAlert({
      id: `smart_${businessId}_debt_rem_${sanitizeEntityKey(rem.debtId)}`,
      reportId: `smart_${businessId}_${reportDate}`,
      category: rem.debtType === "customer" ? "customer_debt" : "upcoming_payment",
      severity: rem.severity,
      priority: rem.severity === "critical" ? "high" : "medium",
      relatedEntityType: "debt",
      relatedEntityId: rem.debtId,
      metricValue: rem.remainingBalance,
      dueDate: rem.dueDate,
      fingerprint: `debt_rem:${rem.debtId}:${rem.urgency}:${rem.remainingBalance}:${rem.dueDate}`,
      title: rem.title,
      message: rem.message,
      recommendedAction: rem.detailText,
      route: rem.route
    });
  }
  const alerts = candidateAlerts.sort(
    (a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || Math.abs(Number(b.metricValue) || 0) - Math.abs(Number(a.metricValue) || 0)
  );
  const countsBySeverity = {
    critical: 0,
    warning: 0,
    upcoming: 0,
    info: 0,
    success: 0
  };
  const countsBySimpleGroup = {
    attention: 0,
    reminder: 0,
    update: 0,
    success: 0
  };
  for (const al of alerts) {
    countsBySeverity[al.severity] = (countsBySeverity[al.severity] || 0) + 1;
    const grp = classifySimpleAlertGroup(al);
    countsBySimpleGroup[grp] = (countsBySimpleGroup[grp] || 0) + 1;
  }
  return {
    businessId,
    businessName,
    currency,
    timezone,
    reportDate,
    alerts,
    debtPortfolio,
    obligationsSummary: {
      totalPayableAmount,
      overdueCount: overdueObligations.length,
      overdueAmount: overduePayableAmount,
      upcomingCount: upcomingObligations.length,
      upcomingAmount: upcomingPayableAmount,
      items: obligationItems
    },
    expiringProducts,
    lowStockProducts,
    budgetStatus: {
      monthKey,
      currentMonthExpenses,
      monthlyBudget: configuredBudget,
      budgetUtilizationPct,
      baselineDailyAvg,
      todayExpenses,
      isBudgetExceeded,
      isBudgetApproaching
    },
    salesComparison: {
      hasSufficientHistory,
      recentWindowRevenue,
      previousWindowRevenue,
      changePct: salesChangePct,
      activeSaleDays: totalActiveSaleDays
    },
    countsBySeverity,
    countsBySimpleGroup,
    debtReminders,
    unifiedDebtMetrics,
    evaluatedAtIso
  };
}
function reconcileSmartAlerts(params) {
  const nowIso = params.nowIso || (/* @__PURE__ */ new Date()).toISOString();
  const smartPrefix = `smart_${params.businessId}_`;
  const existingMap = new Map(params.existing.map((doc) => [doc.id, doc]));
  const candidateIds = new Set(params.candidates.map((c) => c.id));
  const toCreate = [];
  const toUpdate = [];
  const toResolve = [];
  for (const candidate of params.candidates) {
    const prev = existingMap.get(candidate.id);
    if (!prev) {
      toCreate.push({
        ...candidate,
        status: "active",
        isRead: false,
        pushDelivered: false
      });
      continue;
    }
    if (prev.status === "dismissed" && prev.fingerprint === candidate.fingerprint) {
      continue;
    }
    const materiallyChanged = prev.status === "resolved" || prev.fingerprint !== candidate.fingerprint || prev.severity !== candidate.severity;
    if (materiallyChanged || prev.title !== candidate.title || prev.message !== candidate.message || prev.route !== candidate.route) {
      toUpdate.push({
        ...candidate,
        status: "active",
        isRead: materiallyChanged ? false : Boolean(prev.isRead),
        pushDelivered: materiallyChanged ? false : Boolean(prev.pushDelivered)
      });
    }
  }
  for (const doc of params.existing) {
    if (!doc.id.startsWith(smartPrefix)) continue;
    if (doc.businessId !== params.businessId) continue;
    if (doc.status === "resolved" || doc.status === "dismissed") continue;
    if (!candidateIds.has(doc.id)) {
      toResolve.push({
        ...doc,
        status: "resolved",
        resolvedAtIso: nowIso,
        resolvedBy: "system_auto"
      });
    }
  }
  return { toCreate, toUpdate, toResolve };
}

// shared/automatedNotificationsEngine.ts
var DEFAULT_MORNING_TIME = "07:00";
var DEFAULT_EVENING_TIME = "20:00";
var DEFAULT_QUIET_START = "22:00";
var DEFAULT_QUIET_END = "06:00";
var DEFAULT_NOTIFICATION_TIMEZONE = "Africa/Dar_es_Salaam";
var ALL_INSTANT_EVENT_TYPES = [
  "debt_payment_received",
  "low_stock_reached",
  "new_order_received",
  "shipment_status_changed",
  "debt_deadline_approaching",
  "important_business_activity"
];
function normalizeLang(lang) {
  const base = String(lang || "").trim().toLowerCase().split(/[-_]/)[0];
  if (base === "en" || base === "fr" || base === "sw") return base;
  return "sw";
}
function isValidHHMM(value) {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}
function normalizeHHMM(value, fallback) {
  if (isValidHHMM(value)) return value.trim();
  return isValidHHMM(fallback) ? fallback : "07:00";
}
function hhmmToMinutes(hhmm) {
  const clean = normalizeHHMM(hhmm, "00:00");
  const [h, m] = clean.split(":").map(Number);
  return h * 60 + m;
}
function resolveSafeTimezone(tz) {
  const candidate = typeof tz === "string" ? tz.trim() : "";
  if (!candidate) return DEFAULT_NOTIFICATION_TIMEZONE;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_NOTIFICATION_TIMEZONE;
  }
}
function getLocalClockParts(now, timezone) {
  const safeTz = resolveSafeTimezone(timezone);
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
  const parts = formatter.formatToParts(now);
  const map = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  const hourRaw = Number(map.hour ?? "0");
  const hour = hourRaw === 24 ? 0 : Math.max(0, Math.min(23, hourRaw));
  const minute = Math.max(0, Math.min(59, Number(map.minute ?? "0")));
  const year = map.year || "1970";
  const month = map.month || "01";
  const day = map.day || "01";
  return {
    dateKey: `${year}-${month}-${day}`,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
    timezone: safeTz
  };
}
function shiftIsoDate(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const utc = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  utc.setUTCDate(utc.getUTCDate() + deltaDays);
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(utc.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}
function isQuietHoursActive(now, timezone, quietHours) {
  if (!quietHours || !quietHours.enabled) return false;
  const startMin = hhmmToMinutes(normalizeHHMM(quietHours.start, DEFAULT_QUIET_START));
  const endMin = hhmmToMinutes(normalizeHHMM(quietHours.end, DEFAULT_QUIET_END));
  if (startMin === endMin) return false;
  const { minutesOfDay } = getLocalClockParts(now, timezone);
  if (startMin < endMin) {
    return minutesOfDay >= startMin && minutesOfDay < endMin;
  }
  return minutesOfDay >= startMin || minutesOfDay < endMin;
}
function isDailySlotDue(params) {
  const targetTime = normalizeHHMM(params.targetTime, params.defaultTime);
  const clock = getLocalClockParts(params.now, params.timezone);
  if (params.enabled === false) {
    return { due: false, dateKey: clock.dateKey, targetTime, minutesOfDay: clock.minutesOfDay };
  }
  if (params.lastSentDate === clock.dateKey) {
    return { due: false, dateKey: clock.dateKey, targetTime, minutesOfDay: clock.minutesOfDay };
  }
  const targetMin = hhmmToMinutes(targetTime);
  const due = clock.minutesOfDay >= targetMin;
  return { due, dateKey: clock.dateKey, targetTime, minutesOfDay: clock.minutesOfDay };
}
function isInstantEventEnabled(eventType, config) {
  if (!config) return true;
  return config[eventType] !== false;
}
function formatMoneyClean(amount, currency) {
  const safeCur = (currency || "TZS").trim().toUpperCase();
  const safeNum = Number.isFinite(amount) ? amount : 0;
  const zeroDec = safeCur === "TZS" || safeCur === "UGX" || safeCur === "KES" || safeCur === "RWF" || safeCur === "BIF" || safeCur === "JPY";
  const isWhole = Math.abs(safeNum - Math.round(safeNum)) < 5e-3;
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: zeroDec && isWhole ? 0 : 2,
    maximumFractionDigits: zeroDec && isWhole ? 0 : 2
  }).format(safeNum);
  return `${safeCur} ${formatted}`;
}
function buildBriefingDocId(businessId, slot, dateKey) {
  const compact = dateKey.replace(/-/g, "");
  return `notif_${businessId}_${slot}_${compact}`;
}
function buildMorningBriefing(input) {
  const lang = normalizeLang(input.language);
  const biz = (input.businessName || "NEXORA").trim();
  const cur = (input.currency || "TZS").trim().toUpperCase();
  const prevSalesStr = input.previousDaySalesTotal === null ? lang === "sw" ? "hakuna rekodi bado" : lang === "fr" ? "aucune donn\xE9e" : "no records yet" : `${formatMoneyClean(input.previousDaySalesTotal, cur)} (${input.previousDaySalesCount})`;
  const debtStr = formatMoneyClean(input.outstandingDebtTotal, cur);
  const hasUrgent = input.overdueDebtsCount > 0 || input.outOfStockCount > 0 || input.delayedShipmentsCount > 0;
  const hasWarnings = hasUrgent || input.approachingDebtsCount > 0 || input.lowStockCount > 0 || input.pendingOrdersCount > 0;
  let title;
  let message;
  let pushBody;
  if (lang === "sw") {
    title = `Muhtasari wa Asubuhi \xB7 ${biz} (${input.reportDate})`;
    const parts = [
      `Habari za asubuhi! NEXORA imekuandalia muhtasari wa ${biz}.`,
      `Mauzo ya jana (${input.previousDate}): ${prevSalesStr}.`
    ];
    if (input.outstandingDebtCount > 0) {
      parts.push(
        `Madeni yanayodaiwa: ${debtStr} (${input.outstandingDebtCount}${input.overdueDebtsCount > 0 ? `, yaliyochelewa: ${input.overdueDebtsCount}` : ""}${input.approachingDebtsCount > 0 ? `, yanakaribia: ${input.approachingDebtsCount}` : ""}).`
      );
    }
    if (input.lowStockCount > 0 || input.outOfStockCount > 0) {
      parts.push(`Bidhaa chache: ${input.lowStockCount}${input.outOfStockCount > 0 ? `, zilizoisha: ${input.outOfStockCount}` : ""}.`);
    }
    if (input.pendingOrdersCount > 0 || input.activeShipmentsCount > 0) {
      parts.push(`Oda zinazosubiri: ${input.pendingOrdersCount}, Mizigo njiani: ${input.activeShipmentsCount}.`);
    }
    if (parts.length === 2) {
      parts.push("Kila kitu kipo shwari leo. Endelea na kazi njema!");
    }
    message = parts.join(" ");
    pushBody = hasWarnings ? `Habari za asubuhi! ${biz}: Mauzo jana ${prevSalesStr}. ${input.outstandingDebtCount > 0 ? `Madeni: ${debtStr}. ` : ""}${input.lowStockCount > 0 ? `Bidhaa chache: ${input.lowStockCount}.` : ""}`.trim() : `Habari za asubuhi! ${biz}: Muhtasari wa ${input.reportDate} uko tayari.`;
  } else if (lang === "fr") {
    title = `Briefing du matin \xB7 ${biz} (${input.reportDate})`;
    const parts = [
      `Bonjour ! NEXORA a pr\xE9par\xE9 le briefing de ${biz}.`,
      `Ventes d'hier (${input.previousDate}) : ${prevSalesStr}.`
    ];
    if (input.outstandingDebtCount > 0) {
      parts.push(
        `Cr\xE9ances en cours : ${debtStr} (${input.outstandingDebtCount}${input.overdueDebtsCount > 0 ? `, en retard : ${input.overdueDebtsCount}` : ""}${input.approachingDebtsCount > 0 ? `, \xE9ch\xE9ance proche : ${input.approachingDebtsCount}` : ""}).`
      );
    }
    if (input.lowStockCount > 0 || input.outOfStockCount > 0) {
      parts.push(`Stock faible : ${input.lowStockCount}${input.outOfStockCount > 0 ? `, rupture : ${input.outOfStockCount}` : ""}.`);
    }
    if (input.pendingOrdersCount > 0 || input.activeShipmentsCount > 0) {
      parts.push(`Commandes en attente : ${input.pendingOrdersCount}, Exp\xE9ditions actives : ${input.activeShipmentsCount}.`);
    }
    if (parts.length === 2) {
      parts.push("Aucune alerte urgente ce matin.");
    }
    message = parts.join(" ");
    pushBody = hasWarnings ? `Bonjour ! ${biz} : ventes d'hier ${prevSalesStr}. ${input.outstandingDebtCount > 0 ? `Cr\xE9ances : ${debtStr}. ` : ""}${input.lowStockCount > 0 ? `Stock faible : ${input.lowStockCount}.` : ""}`.trim() : `Bonjour ! Votre briefing ${biz} du ${input.reportDate} est pr\xEAt.`;
  } else {
    title = `Morning Briefing \xB7 ${biz} (${input.reportDate})`;
    const parts = [
      `Good morning! Here is your ${biz} briefing for ${input.reportDate}.`,
      `Yesterday's sales (${input.previousDate}): ${prevSalesStr}.`
    ];
    if (input.outstandingDebtCount > 0) {
      parts.push(
        `Outstanding debts: ${debtStr} (${input.outstandingDebtCount}${input.overdueDebtsCount > 0 ? `, overdue: ${input.overdueDebtsCount}` : ""}${input.approachingDebtsCount > 0 ? `, due soon: ${input.approachingDebtsCount}` : ""}).`
      );
    }
    if (input.lowStockCount > 0 || input.outOfStockCount > 0) {
      parts.push(`Low-stock items: ${input.lowStockCount}${input.outOfStockCount > 0 ? `, out of stock: ${input.outOfStockCount}` : ""}.`);
    }
    if (input.pendingOrdersCount > 0 || input.activeShipmentsCount > 0) {
      parts.push(`Pending orders: ${input.pendingOrdersCount}, Active shipments: ${input.activeShipmentsCount}.`);
    }
    if (parts.length === 2) {
      parts.push("No urgent alerts this morning. Have a productive day!");
    }
    message = parts.join(" ");
    pushBody = hasWarnings ? `Good morning! ${biz}: Yesterday ${prevSalesStr}. ${input.outstandingDebtCount > 0 ? `Debts: ${debtStr}. ` : ""}${input.lowStockCount > 0 ? `Low stock: ${input.lowStockCount}.` : ""}`.trim() : `Good morning! Your ${biz} briefing for ${input.reportDate} is ready.`;
  }
  return {
    id: buildBriefingDocId(input.businessId, "morning", input.reportDate),
    slot: "morning",
    reportDate: input.reportDate,
    title: title.slice(0, 180),
    message: message.slice(0, 600),
    pushBody: pushBody.slice(0, 260),
    category: "daily_summary",
    severity: hasUrgent ? "critical" : hasWarnings ? "warning" : "info",
    priority: hasUrgent ? "high" : hasWarnings ? "medium" : "low",
    route: `/notifications?slot=morning&date=${encodeURIComponent(input.reportDate)}`,
    fingerprint: `morning:${input.businessId}:${input.reportDate}`
  };
}
function buildEveningSummary(input) {
  const lang = normalizeLang(input.language);
  const biz = (input.businessName || "NEXORA").trim();
  const cur = (input.currency || "TZS").trim().toUpperCase();
  const salesStr = input.salesTotal === null ? lang === "sw" ? "hakuna rekodi" : lang === "fr" ? "aucune donn\xE9e" : "no records" : `${formatMoneyClean(input.salesTotal, cur)} (${input.salesCount})`;
  const expStr = input.expensesTotal === null ? lang === "sw" ? "hakuna rekodi" : lang === "fr" ? "aucune donn\xE9e" : "no records" : `${formatMoneyClean(input.expensesTotal, cur)} (${input.expensesCount})`;
  const collectedStr = formatMoneyClean(input.debtPaymentsReceivedToday, cur);
  const outstandingStr = formatMoneyClean(input.outstandingDebtTotal, cur);
  const netKnown = typeof input.salesTotal === "number" && typeof input.expensesTotal === "number" ? input.salesTotal - input.expensesTotal : null;
  let title;
  let message;
  let pushBody;
  if (lang === "sw") {
    title = `Muhtasari wa Jioni \xB7 ${biz} (${input.reportDate})`;
    const parts = [
      `Habari za jioni! Huu hapa muhtasari wa ${biz} leo (${input.reportDate}).`,
      `Mauzo: ${salesStr}. Matumizi: ${expStr}.`
    ];
    if (input.debtPaymentsCountToday > 0 || input.outstandingDebtTotal > 0) {
      parts.push(`Madeni yaliyolipwa leo: ${collectedStr} (${input.debtPaymentsCountToday}), Salio linalodaiwa: ${outstandingStr}.`);
    }
    if (input.lowStockCount > 0 || input.stockMovementsToday > 0) {
      parts.push(`Mabadiliko ya stoo: ${input.stockMovementsToday}, Bidhaa chache: ${input.lowStockCount}.`);
    }
    if (input.ordersTodayCount > 0 || input.shipmentsUpdatedToday > 0) {
      parts.push(`Oda leo: ${input.ordersTodayCount}, Masasisho ya mizigo: ${input.shipmentsUpdatedToday}.`);
    }
    message = parts.join(" ");
    pushBody = `Habari za jioni! ${biz}: Mauzo ${salesStr}, Matumizi ${expStr}${input.debtPaymentsCountToday > 0 ? `, Madeni yaliyolipwa ${collectedStr}` : ""}.`;
  } else if (lang === "fr") {
    title = `R\xE9sum\xE9 du soir \xB7 ${biz} (${input.reportDate})`;
    const parts = [
      `Bonsoir ! Voici le r\xE9sum\xE9 de ${biz} pour aujourd'hui (${input.reportDate}).`,
      `Ventes : ${salesStr}. D\xE9penses : ${expStr}.`
    ];
    if (input.debtPaymentsCountToday > 0 || input.outstandingDebtTotal > 0) {
      parts.push(`Paiements de dettes re\xE7us : ${collectedStr} (${input.debtPaymentsCountToday}), Solde restant : ${outstandingStr}.`);
    }
    if (input.lowStockCount > 0 || input.stockMovementsToday > 0) {
      parts.push(`Mouvements de stock : ${input.stockMovementsToday}, Stock faible : ${input.lowStockCount}.`);
    }
    if (input.ordersTodayCount > 0 || input.shipmentsUpdatedToday > 0) {
      parts.push(`Commandes : ${input.ordersTodayCount}, Mises \xE0 jour d'exp\xE9ditions : ${input.shipmentsUpdatedToday}.`);
    }
    message = parts.join(" ");
    pushBody = `Bonsoir ! ${biz} : Ventes ${salesStr}, D\xE9penses ${expStr}${input.debtPaymentsCountToday > 0 ? `, Recouvrements ${collectedStr}` : ""}.`;
  } else {
    title = `Evening Summary \xB7 ${biz} (${input.reportDate})`;
    const parts = [
      `Good evening! Here is your ${biz} summary for ${input.reportDate}.`,
      `Sales: ${salesStr}. Expenses: ${expStr}.`
    ];
    if (input.debtPaymentsCountToday > 0 || input.outstandingDebtTotal > 0) {
      parts.push(`Debt payments received: ${collectedStr} (${input.debtPaymentsCountToday}), Outstanding: ${outstandingStr}.`);
    }
    if (input.lowStockCount > 0 || input.stockMovementsToday > 0) {
      parts.push(`Stock changes: ${input.stockMovementsToday}, Low stock: ${input.lowStockCount}.`);
    }
    if (input.ordersTodayCount > 0 || input.shipmentsUpdatedToday > 0) {
      parts.push(`Orders today: ${input.ordersTodayCount}, Shipment updates: ${input.shipmentsUpdatedToday}.`);
    }
    message = parts.join(" ");
    pushBody = `Good evening! ${biz}: Sales ${salesStr}, Expenses ${expStr}${input.debtPaymentsCountToday > 0 ? `, Debts paid ${collectedStr}` : ""}.`;
  }
  return {
    id: buildBriefingDocId(input.businessId, "evening", input.reportDate),
    slot: "evening",
    reportDate: input.reportDate,
    title: title.slice(0, 180),
    message: message.slice(0, 600),
    pushBody: pushBody.slice(0, 260),
    category: "daily_summary",
    severity: netKnown !== null && netKnown < 0 ? "warning" : "info",
    priority: netKnown !== null && netKnown < 0 ? "medium" : "low",
    route: `/reports?date=${encodeURIComponent(input.reportDate)}`,
    fingerprint: `evening:${input.businessId}:${input.reportDate}`
  };
}
function buildInstantEventNotification(input) {
  const lang = normalizeLang(input.language);
  const biz = (input.businessName || "NEXORA").trim();
  const cur = (input.currency || "TZS").trim().toUpperCase();
  const safeEntity = (input.entityId || "event").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
  const safeDedupe = (input.dedupeKey || "v1").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32);
  const id = `evt_${input.businessId}_${input.eventType}_${safeEntity}_${safeDedupe}`.slice(0, 120);
  const amtStr = typeof input.amount === "number" && Number.isFinite(input.amount) ? formatMoneyClean(input.amount, cur) : "";
  const party = (input.customerName || "").trim();
  const prod = (input.productName || "").trim();
  switch (input.eventType) {
    case "debt_payment_received":
      return {
        id,
        category: "payment_alert",
        severity: "info",
        priority: "medium",
        route: input.route || "/debts",
        fingerprint: id,
        title: lang === "sw" ? `Malipo ya Deni Yamepokelewa \xB7 ${biz}` : lang === "fr" ? `Paiement de dette re\xE7u \xB7 ${biz}` : `Debt Payment Received \xB7 ${biz}`,
        message: lang === "sw" ? `${party || "Mteja"} amelipa deni${amtStr ? ` la ${amtStr}` : ""}.` : lang === "fr" ? `${party || "Un client"} a effectu\xE9 un paiement${amtStr ? ` de ${amtStr}` : ""}.` : `${party || "A customer"} paid a debt${amtStr ? ` of ${amtStr}` : ""}.`
      };
    case "low_stock_reached":
      return {
        id,
        category: "low_stock",
        severity: (input.quantity ?? 1) <= 0 ? "critical" : "warning",
        priority: (input.quantity ?? 1) <= 0 ? "high" : "medium",
        route: input.route || "/inventory",
        fingerprint: id,
        title: lang === "sw" ? `Tahadhari ya Stoo Ndogo \xB7 ${biz}` : lang === "fr" ? `Alerte de stock faible \xB7 ${biz}` : `Low Stock Alert \xB7 ${biz}`,
        message: lang === "sw" ? `${prod || "Bidhaa"} imefikia kiasi cha chini (${input.quantity ?? 0}${input.minStockLevel !== void 0 ? ` / kiwango ${input.minStockLevel}` : ""}).` : lang === "fr" ? `${prod || "Un produit"} a atteint le seuil bas (${input.quantity ?? 0}${input.minStockLevel !== void 0 ? ` / seuil ${input.minStockLevel}` : ""}).` : `${prod || "A product"} reached low stock (${input.quantity ?? 0}${input.minStockLevel !== void 0 ? ` / threshold ${input.minStockLevel}` : ""}).`
      };
    case "new_order_received":
      return {
        id,
        category: "key_activity",
        severity: "info",
        priority: "high",
        route: input.route || "/marketplace?tab=orders",
        fingerprint: id,
        title: lang === "sw" ? `Oda Mpya Imepokelewa \xB7 ${biz}` : lang === "fr" ? `Nouvelle commande re\xE7ue \xB7 ${biz}` : `New Order Received \xB7 ${biz}`,
        message: lang === "sw" ? `Oda mpya${input.orderNumber ? ` #${input.orderNumber}` : ""}${party ? ` kutoka kwa ${party}` : ""}${amtStr ? ` (${amtStr})` : ""}.` : lang === "fr" ? `Nouvelle commande${input.orderNumber ? ` #${input.orderNumber}` : ""}${party ? ` de ${party}` : ""}${amtStr ? ` (${amtStr})` : ""}.` : `New order${input.orderNumber ? ` #${input.orderNumber}` : ""}${party ? ` from ${party}` : ""}${amtStr ? ` (${amtStr})` : ""}.`
      };
    case "shipment_status_changed":
      return {
        id,
        category: "shipment_update",
        severity: input.statusLabel?.toLowerCase().includes("fail") || input.statusLabel?.toLowerCase().includes("delay") ? "warning" : "info",
        priority: "medium",
        route: input.route || (input.trackingCode ? `/track/${encodeURIComponent(input.trackingCode)}` : "/logistics"),
        fingerprint: id,
        title: lang === "sw" ? `Hali ya Mzigo Imebadilika \xB7 ${input.trackingCode || biz}` : lang === "fr" ? `Statut d'exp\xE9dition mis \xE0 jour \xB7 ${input.trackingCode || biz}` : `Shipment Status Updated \xB7 ${input.trackingCode || biz}`,
        message: lang === "sw" ? `Mzigo ${input.trackingCode || ""} sasa upo: ${input.statusLabel || "imesasishwa"}.` : lang === "fr" ? `Exp\xE9dition ${input.trackingCode || ""} : ${input.statusLabel || "mise \xE0 jour"}.` : `Shipment ${input.trackingCode || ""} is now: ${input.statusLabel || "updated"}.`
      };
    case "debt_deadline_approaching":
      return {
        id,
        category: "debt_alert",
        severity: "warning",
        priority: "high",
        route: input.route || "/debts",
        fingerprint: id,
        title: lang === "sw" ? `Tarehe ya Kulipa Deni Inakaribia \xB7 ${biz}` : lang === "fr" ? `\xC9ch\xE9ance de dette proche \xB7 ${biz}` : `Debt Payment Deadline Approaching \xB7 ${biz}`,
        message: lang === "sw" ? `Deni la ${party || "mteja"}${amtStr ? ` (${amtStr})` : ""} linakaribia mwisho${input.dueDate ? ` (${input.dueDate})` : ""}.` : lang === "fr" ? `La dette de ${party || "un client"}${amtStr ? ` (${amtStr})` : ""} approche de son \xE9ch\xE9ance${input.dueDate ? ` (${input.dueDate})` : ""}.` : `Debt for ${party || "a customer"}${amtStr ? ` (${amtStr})` : ""} is due soon${input.dueDate ? ` (${input.dueDate})` : ""}.`
      };
    case "important_business_activity":
    default:
      return {
        id,
        category: "key_activity",
        severity: "info",
        priority: "medium",
        route: input.route || "/notifications",
        fingerprint: id,
        title: lang === "sw" ? `Shughuli Muhimu ya Biashara \xB7 ${biz}` : lang === "fr" ? `Activit\xE9 importante \xB7 ${biz}` : `Important Business Activity \xB7 ${biz}`,
        message: (input.detail || "").trim() || (lang === "sw" ? `Kuna tukio muhimu linalohitaji umakini wako katika ${biz}.` : lang === "fr" ? `Un \xE9v\xE9nement important requiert votre attention dans ${biz}.` : `An important activity requires your attention in ${biz}.`)
      };
  }
}

// shared/salesAggregation.ts
var DEFAULT_SALES_TIMEZONE = "Africa/Dar_es_Salaam";
function extractTimestampValueMs(val) {
  if (!val) return 0;
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (val instanceof Date) return val.getTime();
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof val === "object") {
    const obj = val;
    if (typeof obj.toMillis === "function") {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : 0;
    }
    if (typeof obj.toDate === "function") {
      const d = obj.toDate();
      return d instanceof Date ? d.getTime() : 0;
    }
    if (typeof obj.seconds === "number" && Number.isFinite(obj.seconds)) {
      return obj.seconds * 1e3;
    }
    if (typeof obj._seconds === "number" && Number.isFinite(obj._seconds)) {
      return obj._seconds * 1e3;
    }
  }
  return 0;
}
function getTzDateKey(input = /* @__PURE__ */ new Date(), timezone = DEFAULT_SALES_TIMEZONE) {
  const safeTz = timezone && timezone.trim().length >= 2 ? timezone.trim() : DEFAULT_SALES_TIMEZONE;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
  }
  let dateObj;
  if (input instanceof Date) {
    dateObj = input;
  } else {
    const ms = extractTimestampValueMs(input);
    dateObj = ms > 0 ? new Date(ms) : /* @__PURE__ */ new Date();
  }
  if (Number.isNaN(dateObj.getTime())) {
    dateObj = /* @__PURE__ */ new Date();
  }
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: safeTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(dateObj);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) {
      return `${y}-${m}-${d}`;
    }
  } catch {
  }
  return dateObj.toISOString().slice(0, 10);
}
function getWeekStartDateKey(todayKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayKey);
  if (!match) return todayKey;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month, day));
  const dow = utc.getUTCDay();
  const diffToMonday = dow === 0 ? 6 : dow - 1;
  utc.setUTCDate(utc.getUTCDate() - diffToMonday);
  return utc.toISOString().slice(0, 10);
}
function mergeSalesRecords(subcollectionSales, legacyTopLevelSales) {
  const byId = /* @__PURE__ */ new Map();
  for (const sale of legacyTopLevelSales) {
    if (!sale || !sale.id) continue;
    byId.set(sale.id, sale);
  }
  for (const subSale of subcollectionSales) {
    if (!subSale || !subSale.id) continue;
    const existing = byId.get(subSale.id);
    if (!existing) {
      byId.set(subSale.id, subSale);
      continue;
    }
    const existingMs = extractTimestampValueMs(existing.updatedAt ?? existing.createdAt);
    const subMs = extractTimestampValueMs(subSale.updatedAt ?? subSale.createdAt);
    if (subMs >= existingMs) {
      byId.set(subSale.id, subSale);
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    const dateCmp = String(b.saleDate || "").localeCompare(String(a.saleDate || ""));
    if (dateCmp !== 0) return dateCmp;
    const bMs = extractTimestampValueMs(b.createdAt ?? b.updatedAt);
    const aMs = extractTimestampValueMs(a.createdAt ?? a.updatedAt);
    if (bMs !== aMs) return bMs - aMs;
    return String(b.invoiceNumber || b.id).localeCompare(String(a.invoiceNumber || a.id));
  });
}
function resolveSaleDateKey(sale, timezone = DEFAULT_SALES_TIMEZONE) {
  const rawDate = (sale.saleDate || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    return rawDate;
  }
  if (rawDate) {
    return getTzDateKey(rawDate, timezone);
  }
  return getTzDateKey(sale.createdAt ?? sale.updatedAt ?? /* @__PURE__ */ new Date(), timezone);
}

// shared/messagingEngine.ts
function normalizeMessagingLanguage(lang) {
  const base = (lang || "").trim().toLowerCase().split("-")[0];
  if (base === "sw" || base === "en" || base === "fr") return base;
  return "sw";
}
var PRESENCE_ONLINE_WINDOW_MS = 5 * 60 * 1e3;
var CHAT_ATTACHMENT_LIMITS = {
  IMAGE_MAX_BYTES: 8 * 1024 * 1024,
  GROUP_AVATAR_MAX_BYTES: 8 * 1024 * 1024,
  DOCUMENT_MAX_BYTES: 10 * 1024 * 1024,
  VOICE_MAX_BYTES: 8 * 1024 * 1024,
  VIDEO_MAX_BYTES: 25 * 1024 * 1024,
  VOICE_MAX_DURATION_SEC: 300
};
function formatMessagePreviewText(input, language) {
  const lang = normalizeMessagingLanguage(language);
  if (input.isDeleted) {
    return lang === "sw" ? "Ujumbe umefutwa" : lang === "fr" ? "Message supprim\xE9" : "Message deleted";
  }
  const cleanText2 = (input.text || "").trim();
  if (input.messageType === "image") {
    const label = lang === "sw" ? "Picha" : lang === "fr" ? "Photo" : "Photo";
    return cleanText2 ? `\u{1F4F7} ${label}: ${cleanText2}`.slice(0, 140) : `\u{1F4F7} ${label}`;
  }
  if (input.messageType === "document") {
    const label = lang === "sw" ? "Nyaraka" : lang === "fr" ? "Document" : "Document";
    const name = (input.mediaName || "").trim();
    return name ? `\u{1F4C4} ${name}`.slice(0, 140) : `\u{1F4C4} ${label}`;
  }
  if (input.messageType === "voice") {
    const label = lang === "sw" ? "Ujumbe wa sauti" : lang === "fr" ? "Message vocal" : "Voice message";
    return `\u{1F3A4} ${label}`;
  }
  if (input.messageType === "video") {
    const label = lang === "sw" ? "Video" : lang === "fr" ? "Vid\xE9o" : "Video";
    return cleanText2 ? `\u{1F3A5} ${label}: ${cleanText2}`.slice(0, 140) : `\u{1F3A5} ${label}`;
  }
  return cleanText2.slice(0, 140);
}
function buildMessagingFcmNotification(params) {
  const lang = normalizeMessagingLanguage(params.language);
  const title = "NEXORA MAX";
  if (params.eventType === "group_invite") {
    const grp = (params.groupName || "Business Group").trim();
    const body2 = lang === "sw" ? `\u{1F4AC} ${params.senderName} amekualika kujiunga na kikundi "${grp}".` : lang === "fr" ? `\u{1F4AC} ${params.senderName} vous a invit\xE9 \xE0 rejoindre le groupe \xAB ${grp} \xBB.` : `\u{1F4AC} ${params.senderName} invited you to join "${grp}".`;
    const route2 = `/messages?tab=invites&group=${encodeURIComponent(params.conversationOrGroupId)}`;
    return {
      title,
      body: body2.slice(0, 260),
      route: route2,
      tag: `nexora_msg_inv_${params.conversationOrGroupId}`.slice(0, 100),
      data: {
        title,
        body: body2.slice(0, 260),
        route: route2,
        category: "messaging_invite",
        notificationId: `inv_${params.messageId}`,
        icon: "/pwa-192x192.png"
      }
    };
  }
  const preview = formatMessagePreviewText(
    {
      messageType: params.messageType || "text",
      text: params.text,
      mediaName: params.mediaName
    },
    lang
  );
  if (params.eventType === "group_message") {
    const grp = (params.groupName || "Group").trim();
    const body2 = `\u{1F4AC} [${grp}] ${params.senderName}: ${preview}`;
    const route2 = `/messages?group=${encodeURIComponent(params.conversationOrGroupId)}`;
    return {
      title,
      body: body2.slice(0, 260),
      route: route2,
      tag: `nexora_grp_${params.conversationOrGroupId}`.slice(0, 100),
      data: {
        title,
        body: body2.slice(0, 260),
        route: route2,
        category: "messaging_group",
        notificationId: params.messageId,
        icon: "/pwa-192x192.png"
      }
    };
  }
  const body = `\u{1F4AC} ${params.senderName}: ${preview}`;
  const route = `/messages?chat=${encodeURIComponent(params.conversationOrGroupId)}`;
  return {
    title,
    body: body.slice(0, 260),
    route,
    tag: `nexora_dm_${params.conversationOrGroupId}`.slice(0, 100),
    data: {
      title,
      body: body.slice(0, 260),
      route,
      category: "messaging_direct",
      notificationId: params.messageId,
      icon: "/pwa-192x192.png"
    }
  };
}

// shared/marketplaceEngine.ts
var MARKETPLACE_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
var MARKETPLACE_MAX_VIDEO_BYTES = 25 * 1024 * 1024;
var ALLOWED_IMAGE_MIME_TYPES = /* @__PURE__ */ new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif"
]);
var ALLOWED_VIDEO_MIME_TYPES = /* @__PURE__ */ new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime"
]);
var ALLOWED_IMAGE_EXTS = /* @__PURE__ */ new Set(["jpg", "jpeg", "png", "webp", "gif"]);
var ALLOWED_VIDEO_EXTS = /* @__PURE__ */ new Set(["mp4", "webm", "mov", "m4v"]);
function validateMarketplaceUploadRequest(input) {
  const kind = input.kind;
  const maxBytes = kind === "video" ? MARKETPLACE_MAX_VIDEO_BYTES : MARKETPLACE_MAX_IMAGE_BYTES;
  const rawName = String(input.fileName || "").trim();
  const mime = String(input.mimeType || "").trim().toLowerCase();
  const sizeBytes = Number(input.sizeBytes);
  if (!rawName) {
    return { valid: false, error: "File name is required.", maxBytes, sanitizedFileName: "" };
  }
  if (rawName.includes("..") || rawName.includes("/") || rawName.includes("\\")) {
    return { valid: false, error: "Invalid file name.", maxBytes, sanitizedFileName: "" };
  }
  const sanitizedFileName = rawName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 140);
  const dotIdx = sanitizedFileName.lastIndexOf(".");
  const ext = dotIdx >= 0 ? sanitizedFileName.slice(dotIdx + 1).toLowerCase() : "";
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { valid: false, error: "File is empty or unreadable (0 bytes).", maxBytes, sanitizedFileName };
  }
  if (sizeBytes > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    return {
      valid: false,
      error: `File exceeds the maximum ${kind} upload limit of ${maxMb} MB.`,
      maxBytes,
      sanitizedFileName
    };
  }
  if (kind === "image") {
    if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
      return { valid: false, error: "Unsupported image format. Use JPG, PNG, WebP, or GIF.", maxBytes, sanitizedFileName };
    }
    if (ext && !ALLOWED_IMAGE_EXTS.has(ext)) {
      return { valid: false, error: "Image file extension does not match supported formats.", maxBytes, sanitizedFileName };
    }
    return { valid: true, maxBytes, sanitizedFileName };
  }
  if (!ALLOWED_VIDEO_MIME_TYPES.has(mime)) {
    return { valid: false, error: "Unsupported video format. Use MP4, WebM, or MOV.", maxBytes, sanitizedFileName };
  }
  if (ext && !ALLOWED_VIDEO_EXTS.has(ext)) {
    return { valid: false, error: "Video file extension does not match supported formats.", maxBytes, sanitizedFileName };
  }
  return { valid: true, maxBytes, sanitizedFileName };
}

// shared/weeklyCycleEngine.ts
var WEEKLY_CYCLE_TIMEZONE = DEFAULT_SALES_TIMEZONE;
function resolveWeeklyCycleTimezone(timezone) {
  const trimmed = typeof timezone === "string" ? timezone.trim() : "";
  if (!trimmed || trimmed.length < 2 || trimmed.toUpperCase() === "UTC") {
    return WEEKLY_CYCLE_TIMEZONE;
  }
  return trimmed;
}
function addDaysToIsoDate(dateIso, deltaDays) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateIso || "").trim());
  if (!match) return dateIso;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month, day));
  utc.setUTCDate(utc.getUTCDate() + deltaDays);
  return utc.toISOString().slice(0, 10);
}
function buildWeeklyReportDocId(businessId, weekStartDate) {
  const compact = (weekStartDate || "").replace(/[^0-9]/g, "").slice(0, 8);
  const safeBiz = (businessId || "biz").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 100);
  return `wrep_${safeBiz}_${compact}`;
}
function getWeeklyCycleBounds(input = /* @__PURE__ */ new Date(), timezone = WEEKLY_CYCLE_TIMEZONE) {
  const safeTz = resolveWeeklyCycleTimezone(timezone);
  const referenceDateKey = getTzDateKey(input, safeTz);
  const weekStartDate = getWeekStartDateKey(referenceDateKey);
  const weekEndDate = addDaysToIsoDate(weekStartDate, 6);
  return {
    timezone: safeTz,
    referenceDateKey,
    weekStartDate,
    weekEndDate,
    weekStartIso: `${weekStartDate}T00:00:00`,
    weekEndIso: `${weekEndDate}T23:59:59`,
    previousWeekStartDate: addDaysToIsoDate(weekStartDate, -7),
    previousWeekEndDate: addDaysToIsoDate(weekStartDate, -1),
    nextWeekStartDate: addDaysToIsoDate(weekStartDate, 7)
  };
}
function resolveRecordDateKey(rawDate, fallbackTimestamp, timezone = WEEKLY_CYCLE_TIMEZONE) {
  const safeTz = resolveWeeklyCycleTimezone(timezone);
  const trimmed = (rawDate || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  if (trimmed) {
    return getTzDateKey(trimmed, safeTz);
  }
  if (fallbackTimestamp) {
    return getTzDateKey(fallbackTimestamp, safeTz);
  }
  return "";
}
function roundPct(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}
function computePctChange(current, previous) {
  if (previous === 0) {
    if (current === 0) return 0;
    return current > 0 ? 100 : -100;
  }
  return roundPct((current - previous) / Math.abs(previous) * 100);
}
function computeDeterministicFingerprint(parts) {
  let h1 = 2166136261;
  let h2 = 16777619;
  const joined = parts.sort().join("|");
  for (let i = 0; i < joined.length; i++) {
    const code = joined.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 16777619);
    h2 ^= code + (i & 255);
    h2 = Math.imul(h2, 2246822507);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}
function computeWeeklyBusinessReport(input) {
  const timezone = resolveWeeklyCycleTimezone(input.timezone);
  const bounds = getWeeklyCycleBounds(input.weekStartDate, timezone);
  const { weekStartDate, weekEndDate } = bounds;
  const status = input.status || "closed";
  const generationSource = input.generationSource || "auto_catchup";
  const stockMovements = input.stockMovements || [];
  const bizProducts = input.products.filter((p) => p.businessId === input.businessId);
  const productById = /* @__PURE__ */ new Map();
  for (const p of bizProducts) {
    productById.set(p.id, p);
  }
  const fingerprintParts = [];
  const weekSales = input.sales.filter((sale) => {
    if (sale.businessId !== input.businessId) return false;
    const key = resolveSaleDateKey(sale, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });
  const totalSales = safeRoundCurrency(
    safeSumMoney(weekSales, (s) => Math.max(0, Number(s.totalAmount) || 0))
  );
  const salesCount = weekSales.length;
  let cogsAccumulator = 0;
  const productSoldMap = /* @__PURE__ */ new Map();
  const dailySalesMap = /* @__PURE__ */ new Map();
  for (const sale of weekSales) {
    const saleKey = resolveSaleDateKey(sale, timezone);
    const saleTotal = Math.max(0, Number(sale.totalAmount) || 0);
    dailySalesMap.set(saleKey, safeRoundCurrency((dailySalesMap.get(saleKey) || 0) + saleTotal));
    fingerprintParts.push(`S:${sale.id}:${saleKey}:${saleTotal}:${Number(sale.amountPaid || 0)}`);
    let saleItemsCogs = 0;
    const items = Array.isArray(sale.items) ? sale.items : [];
    for (const item of items) {
      const qty = Math.max(0, Number(item.quantity) || 0);
      const lineTotal = Math.max(
        0,
        Number(item.lineTotal || (Number(item.unitPrice) || 0) * qty) || 0
      );
      const matchedProduct = item.productId ? productById.get(item.productId) : void 0;
      const unitCost = Number.isFinite(Number(item.costPrice)) && Number(item.costPrice) > 0 ? Number(item.costPrice) : matchedProduct ? Math.max(0, Number(matchedProduct.costPrice) || 0) : 0;
      const itemCogs = safeRoundCurrency(unitCost * qty);
      saleItemsCogs = safeRoundCurrency(saleItemsCogs + itemCogs);
      const mapKey = item.productId || item.productName || "unknown";
      const existing = productSoldMap.get(mapKey);
      if (existing) {
        existing.unitsSold += qty;
        existing.revenue = safeRoundCurrency(existing.revenue + lineTotal);
        existing.cogs = safeRoundCurrency(existing.cogs + itemCogs);
      } else {
        productSoldMap.set(mapKey, {
          productId: item.productId || mapKey,
          productName: item.productName || matchedProduct?.name || "Item",
          sku: matchedProduct?.sku || void 0,
          unit: matchedProduct?.unit || void 0,
          unitsSold: qty,
          revenue: safeRoundCurrency(lineTotal),
          cogs: itemCogs,
          remainingStock: matchedProduct ? Math.max(0, Number(matchedProduct.quantity) || 0) : 0
        });
      }
    }
    if (items.length === 0 && Number.isFinite(Number(sale.totalCost))) {
      saleItemsCogs = Math.max(0, Number(sale.totalCost) || 0);
    }
    cogsAccumulator = safeRoundCurrency(cogsAccumulator + saleItemsCogs);
  }
  const productsSold = Array.from(productSoldMap.values()).sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue).slice(0, 40);
  let bestDayDate = null;
  let bestDaySales = 0;
  for (const [dayKey, dayTotal] of dailySalesMap.entries()) {
    if (dayTotal > bestDaySales || dayTotal === bestDaySales && (!bestDayDate || dayKey < bestDayDate)) {
      bestDayDate = dayKey;
      bestDaySales = dayTotal;
    }
  }
  const weekExpenses = input.expenses.filter((exp) => {
    if (exp.businessId !== input.businessId) return false;
    const key = resolveRecordDateKey(exp.expenseDate, exp.createdAt ?? exp.updatedAt, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });
  const totalExpenses = safeRoundCurrency(
    safeSumMoney(weekExpenses, (e) => Math.max(0, Number(e.amount) || 0))
  );
  const expensesCount = weekExpenses.length;
  const expenseByCategory = {};
  for (const exp of weekExpenses) {
    const cat = (exp.category || "other").trim() || "other";
    const amt = Math.max(0, Number(exp.amount) || 0);
    expenseByCategory[cat] = safeRoundCurrency((expenseByCategory[cat] || 0) + amt);
    fingerprintParts.push(`E:${exp.id}:${exp.expenseDate || ""}:${amt}`);
  }
  const weekIncomes = input.incomes.filter((inc) => {
    if (inc.businessId !== input.businessId) return false;
    const key = resolveRecordDateKey(inc.incomeDate, inc.createdAt ?? inc.updatedAt, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });
  const otherIncome = safeRoundCurrency(
    safeSumMoney(weekIncomes, (i) => Math.max(0, Number(i.amount) || 0))
  );
  for (const inc of weekIncomes) {
    fingerprintParts.push(`I:${inc.id}:${inc.incomeDate || ""}:${Number(inc.amount || 0)}`);
  }
  const cogs = safeRoundCurrency(cogsAccumulator);
  const grossProfit = safeRoundCurrency(totalSales - cogs);
  const netProfit = safeRoundCurrency(grossProfit + otherIncome - totalExpenses);
  const profitMarginPct = totalSales > 0 ? roundPct(netProfit / totalSales * 100) : 0;
  const bizDebtPayments = input.debtPayments.filter((dp) => dp.businessId === input.businessId);
  const initPaymentSaleIds = /* @__PURE__ */ new Set();
  const nonInitPaidBySaleId = /* @__PURE__ */ new Map();
  for (const dp of bizDebtPayments) {
    if (dp.debtType !== "customer") continue;
    if (dp.saleId && dp.id.startsWith("pay_init_")) {
      initPaymentSaleIds.add(dp.saleId);
    } else if (dp.saleId && !dp.id.startsWith("pay_init_")) {
      const prev2 = nonInitPaidBySaleId.get(dp.saleId) || 0;
      nonInitPaidBySaleId.set(dp.saleId, safeRoundCurrency(prev2 + Math.max(0, Number(dp.amountPaid) || 0)));
    }
  }
  const weekCustomerDebtPayments = bizDebtPayments.filter((dp) => {
    if (dp.debtType !== "customer") return false;
    const key = resolveRecordDateKey(dp.paymentDate, dp.createdAt, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });
  let paymentsReceived = safeRoundCurrency(
    safeSumMoney(weekCustomerDebtPayments, (dp) => Math.max(0, Number(dp.amountPaid) || 0))
  );
  let paymentsReceivedCount = weekCustomerDebtPayments.length;
  for (const dp of weekCustomerDebtPayments) {
    fingerprintParts.push(`DP:${dp.id}:${dp.paymentDate || ""}:${Number(dp.amountPaid || 0)}`);
  }
  for (const sale of weekSales) {
    if (initPaymentSaleIds.has(sale.id)) {
      continue;
    }
    const totalSalePaid = Math.max(0, Number(sale.amountPaid) || 0);
    const subsequentDebtPays = nonInitPaidBySaleId.get(sale.id) || 0;
    const initialDirectCash = Math.max(0, safeRoundCurrency(totalSalePaid - subsequentDebtPays));
    if (initialDirectCash > 0) {
      paymentsReceived = safeRoundCurrency(paymentsReceived + initialDirectCash);
      paymentsReceivedCount += 1;
    }
  }
  const weekBusinessDebtPayments = bizDebtPayments.filter((dp) => {
    if (dp.debtType !== "business") return false;
    const key = resolveRecordDateKey(dp.paymentDate, dp.createdAt, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });
  const weekPurchases = input.purchases.filter((pur) => {
    if (pur.businessId !== input.businessId) return false;
    const key = resolveRecordDateKey(pur.purchaseDate, pur.createdAt ?? pur.updatedAt, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });
  const bizInitPurchaseDebtIds = new Set(
    input.debts.filter((d) => d.businessId === input.businessId && d.debtType === "business" && d.saleId).map((d) => String(d.saleId))
  );
  let supplierPaymentsMade = safeRoundCurrency(
    safeSumMoney(weekBusinessDebtPayments, (dp) => Math.max(0, Number(dp.amountPaid) || 0))
  );
  for (const dp of weekBusinessDebtPayments) {
    fingerprintParts.push(`SP:${dp.id}:${dp.paymentDate || ""}:${Number(dp.amountPaid || 0)}`);
  }
  for (const pur of weekPurchases) {
    const purCost = Math.max(0, Number(pur.totalCost) || 0);
    fingerprintParts.push(`PU:${pur.id}:${pur.purchaseDate || ""}:${purCost}:${pur.paymentStatus || ""}`);
    if (bizInitPurchaseDebtIds.has(pur.id)) continue;
    const purPaid = pur.paymentStatus === "paid" ? purCost : 0;
    if (purPaid > 0) {
      supplierPaymentsMade = safeRoundCurrency(supplierPaymentsMade + purPaid);
    }
  }
  const bizDebts = input.debts.filter((d) => d.businessId === input.businessId);
  const linkedSaleDebtSaleIds = /* @__PURE__ */ new Set();
  const linkedPurchaseIds = /* @__PURE__ */ new Set();
  const openCustomerDebts = bizDebts.filter((d) => {
    if (d.debtType === "customer" && d.saleId) {
      linkedSaleDebtSaleIds.add(d.saleId);
    }
    return d.debtType === "customer" && d.status !== "paid" && Number(d.remainingBalance || 0) > 0;
  });
  const openBusinessDebts = bizDebts.filter((d) => {
    if (d.debtType === "business" && d.saleId) {
      linkedPurchaseIds.add(d.saleId);
    }
    return d.debtType === "business" && d.status !== "paid" && Number(d.remainingBalance || 0) > 0;
  });
  const unlinkedUnpaidSales = input.sales.filter(
    (s) => s.businessId === input.businessId && Number(s.balanceDue || 0) > 0 && !linkedSaleDebtSaleIds.has(s.id) && !(s.linkedDebtId && bizDebts.some((d) => d.id === s.linkedDebtId))
  );
  const unlinkedUnpaidPurchases = input.purchases.filter(
    (p) => p.businessId === input.businessId && p.paymentStatus === "unpaid" && Number(p.totalCost || 0) > 0 && !linkedPurchaseIds.has(p.id)
  );
  const outstandingCustomerDebts = safeRoundCurrency(
    safeSumMoney(openCustomerDebts, (d) => Math.max(0, Number(d.remainingBalance) || 0)) + safeSumMoney(unlinkedUnpaidSales, (s) => Math.max(0, Number(s.balanceDue) || 0))
  );
  const unpaidCustomerDebtsCount = openCustomerDebts.length + unlinkedUnpaidSales.length;
  const supplierDebts = safeRoundCurrency(
    safeSumMoney(openBusinessDebts, (d) => Math.max(0, Number(d.remainingBalance) || 0)) + safeSumMoney(unlinkedUnpaidPurchases, (p) => Math.max(0, Number(p.totalCost) || 0))
  );
  const unpaidSupplierDebtsCount = openBusinessDebts.length + unlinkedUnpaidPurchases.length;
  const weekMovements = stockMovements.filter((m) => {
    if (m.businessId !== input.businessId) return false;
    const key = resolveRecordDateKey(void 0, m.createdAt, timezone);
    return key >= weekStartDate && key <= weekEndDate;
  });
  let unitsSoldInWeek = 0;
  for (const pSold of productsSold) {
    unitsSoldInWeek += pSold.unitsSold;
  }
  if (productSoldMap.size > 40) {
    unitsSoldInWeek = weekSales.reduce((acc, s) => {
      const items = Array.isArray(s.items) ? s.items : [];
      return acc + items.reduce((sub, it) => sub + Math.max(0, Number(it.quantity) || 0), 0);
    }, 0);
  }
  let unitsPurchasedInWeek = weekPurchases.reduce(
    (acc, pur) => acc + Math.max(0, Number(pur.quantity) || 0),
    0
  );
  let stockAdjustmentsAdded = 0;
  let stockAdjustmentsRemoved = 0;
  for (const mv of weekMovements) {
    const delta = Number(mv.quantityChange || 0);
    fingerprintParts.push(`MV:${mv.id}:${delta}`);
    if (mv.reason === "purchase" || mv.movementType === "purchase") {
      if (unitsPurchasedInWeek === 0 && delta > 0) {
        unitsPurchasedInWeek += delta;
      }
      continue;
    }
    if (mv.reason === "sale" || mv.movementType === "sale") {
      continue;
    }
    if (delta > 0) stockAdjustmentsAdded += delta;
    if (delta < 0) stockAdjustmentsRemoved += Math.abs(delta);
  }
  let closingStockUnits = 0;
  let stockCostValue = 0;
  let stockRetailValue = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  for (const prod of bizProducts) {
    const qty = Math.max(0, Number(prod.quantity) || 0);
    const minLevel = Math.max(0, Number(prod.minStockLevel) || 0);
    closingStockUnits += qty;
    stockCostValue = safeRoundCurrency(stockCostValue + qty * Math.max(0, Number(prod.costPrice) || 0));
    stockRetailValue = safeRoundCurrency(
      stockRetailValue + qty * Math.max(0, Number(prod.sellingPrice) || 0)
    );
    if (qty <= 0) {
      outOfStockCount += 1;
    } else if (qty <= minLevel) {
      lowStockCount += 1;
    }
  }
  const inventoryMovements = {
    unitsSoldInWeek,
    unitsPurchasedInWeek,
    stockAdjustmentsAdded,
    stockAdjustmentsRemoved,
    movementsCount: weekMovements.length,
    closingStockUnits,
    stockCostValue,
    stockRetailValue,
    lowStockCount,
    outOfStockCount
  };
  const averageOrderValue = salesCount > 0 ? safeRoundCurrency(totalSales / salesCount) : 0;
  const collectionRatePct = totalSales > 0 ? Math.min(100, roundPct(paymentsReceived / totalSales * 100)) : 0;
  const businessStats = {
    averageOrderValue,
    collectionRatePct,
    topSellingProduct: productsSold[0]?.productName || null,
    topSellingUnits: productsSold[0]?.unitsSold || 0,
    bestDayDate,
    bestDaySales: safeRoundCurrency(bestDaySales),
    activeSaleDays: dailySalesMap.size
  };
  const prev = input.previousWeekReport;
  const previousWeekComparison = prev ? {
    previousWeekStartDate: prev.weekStartDate,
    previousWeekEndDate: prev.weekEndDate,
    salesDelta: safeRoundCurrency(totalSales - prev.totalSales),
    salesChangePct: computePctChange(totalSales, prev.totalSales),
    expensesDelta: safeRoundCurrency(totalExpenses - prev.totalExpenses),
    expensesChangePct: computePctChange(totalExpenses, prev.totalExpenses),
    netProfitDelta: safeRoundCurrency(netProfit - prev.netProfit),
    netProfitChangePct: computePctChange(netProfit, prev.netProfit),
    salesCountDelta: salesCount - prev.salesCount,
    paymentsReceivedDelta: safeRoundCurrency(paymentsReceived - prev.paymentsReceived)
  } : void 0;
  const txFingerprint = computeDeterministicFingerprint(fingerprintParts);
  return {
    id: buildWeeklyReportDocId(input.businessId, weekStartDate),
    businessId: input.businessId,
    ownerId: input.ownerId,
    businessName: input.businessName || "Business",
    timezone,
    currency: input.currency || "TZS",
    weekStartDate,
    weekEndDate,
    weekStartIso: bounds.weekStartIso,
    weekEndIso: bounds.weekEndIso,
    status,
    generationSource,
    totalSales,
    salesCount,
    otherIncome,
    cogs,
    totalExpenses,
    expensesCount,
    expenseByCategory,
    grossProfit,
    netProfit,
    profitMarginPct,
    productsSold,
    outstandingCustomerDebts,
    unpaidCustomerDebtsCount,
    supplierDebts,
    unpaidSupplierDebtsCount,
    paymentsReceived,
    paymentsReceivedCount,
    supplierPaymentsMade,
    inventoryMovements,
    businessStats,
    ...previousWeekComparison ? { previousWeekComparison } : {},
    ...input.existingAiInsights ? { aiInsights: input.existingAiInsights } : {},
    txFingerprint,
    syncRevision: input.syncRevision ?? 1,
    closedAtIso: status === "closed" ? input.closedAtIso || (/* @__PURE__ */ new Date()).toISOString() : void 0
  };
}
function findWeeksNeedingClosureOrSync(input) {
  const timezone = resolveWeeklyCycleTimezone(input.timezone);
  const maxCatchupWeeks = Math.min(52, Math.max(1, input.maxCatchupWeeks ?? 16));
  const currentWeekBounds = getWeeklyCycleBounds(input.referenceDate || /* @__PURE__ */ new Date(), timezone);
  const closedSet = new Set(input.existingClosedReports.map((r) => r.weekStartDate));
  const candidateDates = [];
  if (input.businessCreatedAt) {
    const createdKey = getTzDateKey(input.businessCreatedAt, timezone);
    if (createdKey && createdKey < currentWeekBounds.weekStartDate) {
      candidateDates.push(createdKey);
    }
  }
  for (const s of input.sales) {
    if (s.businessId !== input.businessId) continue;
    const key = resolveSaleDateKey(s, timezone);
    if (key && key < currentWeekBounds.weekStartDate) candidateDates.push(key);
  }
  for (const e of input.expenses) {
    if (e.businessId !== input.businessId) continue;
    const key = resolveRecordDateKey(e.expenseDate, e.createdAt ?? e.updatedAt, timezone);
    if (key && key < currentWeekBounds.weekStartDate) candidateDates.push(key);
  }
  for (const inc of input.incomes) {
    if (inc.businessId !== input.businessId) continue;
    const key = resolveRecordDateKey(inc.incomeDate, inc.createdAt ?? inc.updatedAt, timezone);
    if (key && key < currentWeekBounds.weekStartDate) candidateDates.push(key);
  }
  for (const p of input.purchases) {
    if (p.businessId !== input.businessId) continue;
    const key = resolveRecordDateKey(p.purchaseDate, p.createdAt ?? p.updatedAt, timezone);
    if (key && key < currentWeekBounds.weekStartDate) candidateDates.push(key);
  }
  for (const dp of input.debtPayments) {
    if (dp.businessId !== input.businessId) continue;
    const key = resolveRecordDateKey(dp.paymentDate, dp.createdAt, timezone);
    if (key && key < currentWeekBounds.weekStartDate) candidateDates.push(key);
  }
  for (const mv of input.stockMovements || []) {
    if (mv.businessId !== input.businessId) continue;
    const key = resolveRecordDateKey(void 0, mv.createdAt, timezone);
    if (key && key < currentWeekBounds.weekStartDate) candidateDates.push(key);
  }
  if (candidateDates.length === 0) {
    return {
      missingWeekStarts: [],
      currentWeekBounds,
      earliestActivityDateKey: null
    };
  }
  candidateDates.sort();
  const earliestActivityDateKey = candidateDates[0];
  const earliestWeekStart = getWeekStartDateKey(earliestActivityDateKey);
  const floorWeekStart = addDaysToIsoDate(
    currentWeekBounds.previousWeekStartDate,
    -7 * (maxCatchupWeeks - 1)
  );
  const startBoundary = earliestWeekStart > floorWeekStart ? earliestWeekStart : floorWeekStart;
  const missingWeekStarts = [];
  let cursor = startBoundary;
  let guard = 0;
  while (cursor <= currentWeekBounds.previousWeekStartDate && guard < 60) {
    if (!closedSet.has(cursor)) {
      missingWeekStarts.push(cursor);
    }
    cursor = addDaysToIsoDate(cursor, 7);
    guard += 1;
  }
  return {
    missingWeekStarts,
    currentWeekBounds,
    earliestActivityDateKey
  };
}
function fmtMoney(amount, currency) {
  return `${currency} ${Math.round(amount).toLocaleString("en-US")}`;
}
function buildFallbackWeeklyAiAnalysis(report, language = "en") {
  const lang = language === "sw" || language === "fr" ? language : "en";
  const prev = report.previousWeekComparison;
  const topProd = report.productsSold[0];
  const topExpenseEntry = Object.entries(report.expenseByCategory).sort((a, b) => b[1] - a[1])[0];
  const salesDir = !prev ? "stable" : prev.salesChangePct > 3 ? "rose" : prev.salesChangePct < -3 ? "fell" : "stable";
  const cur = report.currency;
  if (lang === "sw") {
    const trendPhrase2 = !prev ? `Mauzo ya wiki hii (${report.weekStartDate} hadi ${report.weekEndDate}) yamefikia ${fmtMoney(report.totalSales, cur)} kupitia miamala ${report.salesCount}.` : prev.salesDelta >= 0 ? `Mauzo yamepanda kwa ${prev.salesChangePct}% (+${fmtMoney(prev.salesDelta, cur)}) ikilinganishwa na wiki iliyopita (${report.previousWeekComparison?.previousWeekStartDate}).` : `Mauzo yameshuka kwa ${Math.abs(prev.salesChangePct)}% (${fmtMoney(prev.salesDelta, cur)}) ikilinganishwa na wiki iliyopita.`;
    return {
      headline: salesDir === "rose" ? `Wiki imefungwa vyema: mauzo yameongezeka hadi ${fmtMoney(report.totalSales, cur)}` : salesDir === "fell" ? `Tahadhari ya mauzo: wiki imefungwa kwa ${fmtMoney(report.totalSales, cur)}` : `Muhtasari wa wiki (${report.weekStartDate} \u2013 ${report.weekEndDate}): ${fmtMoney(report.totalSales, cur)}`,
      executiveSummary: `${trendPhrase2} Faida halisi baada ya gharama zote ni ${fmtMoney(report.netProfit, cur)} (wastani wa faida ${report.profitMarginPct}%), huku malipo yaliyopokelewa yakiwa ${fmtMoney(report.paymentsReceived, cur)}.`,
      salesTrendDirection: salesDir,
      salesComparisonNote: trendPhrase2,
      topProductsSummary: topProd ? `Bidhaa iliyofanya vizuri zaidi ni ${topProd.productName} (vipande ${topProd.unitsSold}, mapato ${fmtMoney(topProd.revenue, cur)}, baki ya stoo ${topProd.remainingStock}).` : "Hakuna mauzo ya bidhaa yaliyorekodiwa katika wiki hii.",
      expenseTrendNote: topExpenseEntry ? `Jumla ya matumizi ni ${fmtMoney(report.totalExpenses, cur)} katika rekodi ${report.expensesCount}; kundi kubwa zaidi ni "${topExpenseEntry[0]}" (${fmtMoney(topExpenseEntry[1], cur)}).` : `Jumla ya matumizi ni ${fmtMoney(report.totalExpenses, cur)} (rekodi ${report.expensesCount}).`,
      debtObservation: `Madeni ya wateja yanayodaiwa ni ${fmtMoney(report.outstandingCustomerDebts, cur)} (rekodi ${report.unpaidCustomerDebtsCount}), na madeni ya wasambazaji ni ${fmtMoney(report.supplierDebts, cur)} (rekodi ${report.unpaidSupplierDebtsCount}).`,
      recommendations: [
        report.outstandingCustomerDebts > 0 ? `Fuatilia makusanyo ya madeni ya wateja (${fmtMoney(report.outstandingCustomerDebts, cur)}) mapema wiki mpya ili kuongeza mzunguko wa fedha.` : "Endelea kudumisha malipo ya papo kwa papo au makusanyo ya haraka kwa mauzo ya wiki ijayo.",
        report.inventoryMovements.outOfStockCount > 0 || report.inventoryMovements.lowStockCount > 0 ? `Jaza stoo kwa bidhaa ${report.inventoryMovements.outOfStockCount} zilizokwisha na ${report.inventoryMovements.lowStockCount} zinazokaribia kuisha.` : "Kagua viwango vya bidhaa zinazouzwa haraka zaidi ili kuzuia upungufu wiki ijayo.",
        topExpenseEntry ? `Kagua gharama za "${topExpenseEntry[0]}" na uweke ukomo wa matumizi wa wiki mpya kabla ya Jumanne.` : "Rekodi matumizi yote ya kila siku ili kufuatilia faida halisi ya wiki ijayo."
      ],
      model: "nexora-grounded-weekly-v1",
      language: "sw",
      generatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  if (lang === "fr") {
    const trendPhrase2 = !prev ? `Les ventes de la semaine (${report.weekStartDate} au ${report.weekEndDate}) ont atteint ${fmtMoney(report.totalSales, cur)} sur ${report.salesCount} transactions.` : prev.salesDelta >= 0 ? `Les ventes ont progress\xE9 de ${prev.salesChangePct}% (+${fmtMoney(prev.salesDelta, cur)}) par rapport \xE0 la semaine pr\xE9c\xE9dente.` : `Les ventes ont recul\xE9 de ${Math.abs(prev.salesChangePct)}% (${fmtMoney(prev.salesDelta, cur)}) par rapport \xE0 la semaine pr\xE9c\xE9dente.`;
    return {
      headline: salesDir === "rose" ? `Bonne cl\xF4ture hebdomadaire : ventes en hausse \xE0 ${fmtMoney(report.totalSales, cur)}` : salesDir === "fell" ? `Vigilance ventes : semaine cl\xF4tur\xE9e \xE0 ${fmtMoney(report.totalSales, cur)}` : `Bilan hebdomadaire (${report.weekStartDate} \u2013 ${report.weekEndDate}) : ${fmtMoney(report.totalSales, cur)}`,
      executiveSummary: `${trendPhrase2} Le b\xE9n\xE9fice net enregistr\xE9 est de ${fmtMoney(report.netProfit, cur)} (${report.profitMarginPct}% de marge), avec ${fmtMoney(report.paymentsReceived, cur)} de paiements encaiss\xE9s.`,
      salesTrendDirection: salesDir,
      salesComparisonNote: trendPhrase2,
      topProductsSummary: topProd ? `Produit phare : ${topProd.productName} (${topProd.unitsSold} unit\xE9s vendues, ${fmtMoney(topProd.revenue, cur)}, stock restant : ${topProd.remainingStock}).` : "Aucune vente de produit enregistr\xE9e cette semaine.",
      expenseTrendNote: topExpenseEntry ? `D\xE9penses totales : ${fmtMoney(report.totalExpenses, cur)} (${report.expensesCount} \xE9critures) ; poste principal : "${topExpenseEntry[0]}" (${fmtMoney(topExpenseEntry[1], cur)}).` : `D\xE9penses totales : ${fmtMoney(report.totalExpenses, cur)} (${report.expensesCount} \xE9critures).`,
      debtObservation: `Cr\xE9ances clients en cours : ${fmtMoney(report.outstandingCustomerDebts, cur)} (${report.unpaidCustomerDebtsCount}), dettes fournisseurs : ${fmtMoney(report.supplierDebts, cur)} (${report.unpaidSupplierDebtsCount}).`,
      recommendations: [
        report.outstandingCustomerDebts > 0 ? `Relancez les clients sur les ${fmtMoney(report.outstandingCustomerDebts, cur)} impay\xE9s d\xE8s le d\xE9but de semaine.` : "Maintenez votre discipline de recouvrement sur les ventes \xE0 cr\xE9dit.",
        report.inventoryMovements.outOfStockCount > 0 || report.inventoryMovements.lowStockCount > 0 ? `R\xE9approvisionnez ${report.inventoryMovements.outOfStockCount} produits en rupture et ${report.inventoryMovements.lowStockCount} en stock faible.` : "V\xE9rifiez le stock de vos meilleures ventes pour \xE9viter les ruptures cette semaine.",
        topExpenseEntry ? `Surveillez les d\xE9penses de "${topExpenseEntry[0]}" pour pr\xE9server la marge nette cette semaine.` : "Enregistrez chaque d\xE9pense op\xE9rationnelle quotidiennement."
      ],
      model: "nexora-grounded-weekly-v1",
      language: "fr",
      generatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  const trendPhrase = !prev ? `Sales for ${report.weekStartDate} to ${report.weekEndDate} totaled ${fmtMoney(report.totalSales, cur)} across ${report.salesCount} transactions.` : prev.salesDelta >= 0 ? `Sales rose ${prev.salesChangePct}% (+${fmtMoney(prev.salesDelta, cur)}) compared to the previous week (${prev.previousWeekStartDate}).` : `Sales fell ${Math.abs(prev.salesChangePct)}% (${fmtMoney(prev.salesDelta, cur)}) compared to the previous week (${prev.previousWeekStartDate}).`;
  return {
    headline: salesDir === "rose" ? `Strong Weekly Close: Sales Rose to ${fmtMoney(report.totalSales, cur)}` : salesDir === "fell" ? `Weekly Watch: Sales Closed at ${fmtMoney(report.totalSales, cur)}` : `Weekly Close (${report.weekStartDate} \u2013 ${report.weekEndDate}): ${fmtMoney(report.totalSales, cur)}`,
    executiveSummary: `${trendPhrase} Recorded net profit was ${fmtMoney(report.netProfit, cur)} (${report.profitMarginPct}% margin) with ${fmtMoney(report.paymentsReceived, cur)} in customer payments received.`,
    salesTrendDirection: salesDir,
    salesComparisonNote: trendPhrase,
    topProductsSummary: topProd ? `Top-selling product was ${topProd.productName} (${topProd.unitsSold} units sold, ${fmtMoney(topProd.revenue, cur)}, ${topProd.remainingStock} remaining in stock).` : "No product sales were recorded during this week.",
    expenseTrendNote: topExpenseEntry ? `Total expenses reached ${fmtMoney(report.totalExpenses, cur)} across ${report.expensesCount} entries; largest category was "${topExpenseEntry[0]}" (${fmtMoney(topExpenseEntry[1], cur)}).` : `Total expenses reached ${fmtMoney(report.totalExpenses, cur)} across ${report.expensesCount} entries.`,
    debtObservation: `Outstanding customer debts stand at ${fmtMoney(report.outstandingCustomerDebts, cur)} (${report.unpaidCustomerDebtsCount} open), while supplier debts stand at ${fmtMoney(report.supplierDebts, cur)} (${report.unpaidSupplierDebtsCount} open).`,
    recommendations: [
      report.outstandingCustomerDebts > 0 ? `Prioritize collecting ${fmtMoney(report.outstandingCustomerDebts, cur)} in open customer receivables early this week to strengthen cash flow.` : "Keep enforcing prompt payment collection on credit sales this coming week.",
      report.inventoryMovements.outOfStockCount > 0 || report.inventoryMovements.lowStockCount > 0 ? `Restock ${report.inventoryMovements.outOfStockCount} out-of-stock and ${report.inventoryMovements.lowStockCount} low-stock products before peak demand.` : "Confirm reorder buffer levels for your fastest-moving items for the coming week.",
      topExpenseEntry ? `Review "${topExpenseEntry[0]}" spending (${fmtMoney(topExpenseEntry[1], cur)}) to protect weekly net margin.` : "Continue logging every expense category daily for accurate weekly profitability."
    ],
    model: "nexora-grounded-weekly-v1",
    language: "en",
    generatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}

// src/types/domain.ts
var LANGUAGE_OPTIONS = [
  { code: "sw", nativeName: "Kiswahili", englishName: "Swahili", dir: "ltr", intlLocale: "sw-TZ" },
  { code: "en", nativeName: "English", englishName: "English", dir: "ltr", intlLocale: "en-US" },
  { code: "fr", nativeName: "Fran\xE7ais", englishName: "French", dir: "ltr", intlLocale: "fr-FR" },
  { code: "ar", nativeName: "\u0627\u0644\u0639\u0631\u0628\u064A\u0629", englishName: "Arabic", dir: "rtl", intlLocale: "ar-SA" },
  { code: "es", nativeName: "Espa\xF1ol", englishName: "Spanish", dir: "ltr", intlLocale: "es-ES" },
  { code: "pt", nativeName: "Portugu\xEAs", englishName: "Portuguese", dir: "ltr", intlLocale: "pt-BR" },
  { code: "de", nativeName: "Deutsch", englishName: "German", dir: "ltr", intlLocale: "de-DE" },
  { code: "zh", nativeName: "\u4E2D\u6587", englishName: "Chinese", dir: "ltr", intlLocale: "zh-CN" },
  { code: "ja", nativeName: "\u65E5\u672C\u8A9E", englishName: "Japanese", dir: "ltr", intlLocale: "ja-JP" },
  { code: "hi", nativeName: "\u0939\u093F\u0928\u094D\u0926\u0940", englishName: "Hindi", dir: "ltr", intlLocale: "hi-IN" },
  { code: "it", nativeName: "Italiano", englishName: "Italian", dir: "ltr", intlLocale: "it-IT" },
  { code: "ru", nativeName: "\u0420\u0443\u0441\u0441\u043A\u0438\u0439", englishName: "Russian", dir: "ltr", intlLocale: "ru-RU" },
  { code: "tr", nativeName: "T\xFCrk\xE7e", englishName: "Turkish", dir: "ltr", intlLocale: "tr-TR" },
  { code: "id", nativeName: "Bahasa Indonesia", englishName: "Indonesian", dir: "ltr", intlLocale: "id-ID" },
  { code: "ko", nativeName: "\uD55C\uAD6D\uC5B4", englishName: "Korean", dir: "ltr", intlLocale: "ko-KR" }
];
var SUPPORTED_LANGUAGES = LANGUAGE_OPTIONS.map((o) => o.code);
var SUPPORTED_LANGUAGE_SET = new Set(SUPPORTED_LANGUAGES);
var LANGUAGE_ALIASES = {
  in: "id",
  ind: "id",
  jpn: "ja",
  zho: "zh",
  chi: "zh",
  ara: "ar",
  swa: "sw",
  eng: "en",
  fra: "fr",
  fre: "fr",
  spa: "es",
  por: "pt",
  deu: "de",
  ger: "de",
  hin: "hi",
  ita: "it",
  rus: "ru",
  tur: "tr",
  kor: "ko"
};
function tryParseSupportedLanguage(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  const base = trimmed.split(/[-_]/)[0] || "";
  if (SUPPORTED_LANGUAGE_SET.has(base)) {
    return base;
  }
  return LANGUAGE_ALIASES[base] ?? null;
}
function normalizeSupportedLanguage(raw, fallback = "en") {
  return tryParseSupportedLanguage(raw) ?? fallback;
}

// shared/businessBrainEngine.ts
function round23(n) {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}
function formatAmount(amount, currency) {
  const zeroDec = ["TZS", "KES", "UGX", "RWF", "JPY", "KRW"].includes(currency.toUpperCase());
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || "TZS",
      minimumFractionDigits: zeroDec ? 0 : 2,
      maximumFractionDigits: zeroDec ? 0 : 2
    }).format(Number.isFinite(amount) ? amount : 0);
  } catch {
    return `${currency || ""} ${round23(amount).toLocaleString("en-US")}`.trim();
  }
}
function isIsoDateLike3(v) {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v.trim());
}
function resolveDateInTimezone(date, timezone) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
  }
  return date.toISOString().slice(0, 10);
}
function addDaysIso3(isoDate, deltaDays) {
  const dt = /* @__PURE__ */ new Date(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate.slice(0, 10);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}
function diffDaysIso3(fromIso, toIso) {
  const a = (/* @__PURE__ */ new Date(`${fromIso.slice(0, 10)}T12:00:00Z`)).getTime();
  const b = (/* @__PURE__ */ new Date(`${toIso.slice(0, 10)}T12:00:00Z`)).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 864e5);
}
function getMondayStartIso(isoDate) {
  const dt = /* @__PURE__ */ new Date(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate.slice(0, 10);
  const dow = dt.getUTCDay();
  const diff = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}
function getMonthBounds(isoDate) {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return { start: isoDate, end: isoDate, prevStart: isoDate, prevEnd: isoDate };
  }
  const start = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const end = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  const prevMonthDate = new Date(Date.UTC(year, month - 2, 1));
  const py = prevMonthDate.getUTCFullYear();
  const pm = prevMonthDate.getUTCMonth() + 1;
  const prevStart = `${String(py).padStart(4, "0")}-${String(pm).padStart(2, "0")}-01`;
  const prevLastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  const prevEnd = `${String(py).padStart(4, "0")}-${String(pm).padStart(2, "0")}-${String(prevLastDay).padStart(2, "0")}`;
  return { start, end, prevStart, prevEnd };
}
function resolveRecordDate(raw, createdAt, tz) {
  if (isIsoDateLike3(raw)) return raw.trim().slice(0, 10);
  if (typeof createdAt === "string" && createdAt.trim()) {
    const parsed = new Date(createdAt);
    if (!Number.isNaN(parsed.getTime())) {
      return resolveDateInTimezone(parsed, tz);
    }
    if (isIsoDateLike3(createdAt)) return createdAt.trim().slice(0, 10);
  }
  return "";
}
function evaluateSaleCost(sale, productById) {
  const items = Array.isArray(sale.items) ? sale.items : [];
  if (items.length > 0) {
    let allItemsHaveCost = true;
    let sumCost = 0;
    for (const item of items) {
      const qty = Math.max(0, Number(item.quantity || 0));
      const directCost = Number(item.costPrice);
      const prodCost = Number(productById.get(item.productId || "")?.costPrice);
      if (Number.isFinite(directCost) && directCost > 0) {
        sumCost += qty * directCost;
      } else if (Number.isFinite(prodCost) && prodCost > 0) {
        sumCost += qty * prodCost;
      } else if (qty > 0) {
        allItemsHaveCost = false;
      }
    }
    if (allItemsHaveCost && sumCost > 0) {
      return { hasReliableCost: true, costTotal: round23(sumCost) };
    }
    const explicitTotalCost2 = Number(sale.totalCost);
    if (Number.isFinite(explicitTotalCost2) && explicitTotalCost2 > 0) {
      return { hasReliableCost: true, costTotal: round23(explicitTotalCost2) };
    }
    return { hasReliableCost: false, costTotal: round23(sumCost) };
  }
  const explicitTotalCost = Number(sale.totalCost);
  if (Number.isFinite(explicitTotalCost) && explicitTotalCost > 0) {
    return { hasReliableCost: true, costTotal: round23(explicitTotalCost) };
  }
  return { hasReliableCost: false, costTotal: 0 };
}
function computePeriodMetrics(params) {
  const { label, startDate, endDate, productById } = params;
  const pSales = params.sales.filter((x) => x.date >= startDate && x.date <= endDate);
  const pExpenses = params.expenses.filter((x) => x.date >= startDate && x.date <= endDate);
  const pIncomes = params.incomes.filter((x) => x.date >= startDate && x.date <= endDate);
  const salesRevenue = round23(pSales.reduce((a, x) => a + Math.max(0, Number(x.sale.totalAmount || 0)), 0));
  const otherIncome = round23(pIncomes.reduce((a, x) => a + Math.max(0, Number(x.income.amount || 0)), 0));
  const totalRevenue = round23(salesRevenue + otherIncome);
  const cashCollected = round23(
    pSales.reduce((a, x) => a + Math.max(0, Number(x.sale.amountPaid || 0)), 0) + otherIncome
  );
  const expensesTotal = round23(pExpenses.reduce((a, x) => a + Math.max(0, Number(x.expense.amount || 0)), 0));
  let salesWithCostCount = 0;
  let knownCostSum = 0;
  for (const x of pSales) {
    const evalCost = evaluateSaleCost(x.sale, productById);
    if (evalCost.hasReliableCost) {
      salesWithCostCount += 1;
      knownCostSum += evalCost.costTotal;
    }
  }
  let costReliability = "no_sales";
  let basis = "actual";
  let costCoveragePct = 0;
  let cogs = 0;
  let grossProfit = 0;
  let netProfit = round23(otherIncome - expensesTotal);
  let profitMarginPct = totalRevenue > 0 ? round23(netProfit / totalRevenue * 100) : null;
  if (pSales.length > 0) {
    costCoveragePct = round23(salesWithCostCount / pSales.length * 100);
    if (salesWithCostCount === pSales.length) {
      costReliability = "reliable";
      basis = "actual";
      cogs = round23(knownCostSum);
      grossProfit = round23(salesRevenue - cogs);
      netProfit = round23(grossProfit + otherIncome - expensesTotal);
      profitMarginPct = totalRevenue > 0 ? round23(netProfit / totalRevenue * 100) : null;
    } else if (salesWithCostCount > 0) {
      costReliability = "partial";
      basis = "estimated";
      cogs = round23(knownCostSum);
      grossProfit = round23(salesRevenue - cogs);
      netProfit = round23(grossProfit + otherIncome - expensesTotal);
      profitMarginPct = totalRevenue > 0 ? round23(netProfit / totalRevenue * 100) : null;
    } else {
      costReliability = "missing";
      basis = "incomplete";
      cogs = null;
      grossProfit = null;
      netProfit = null;
      profitMarginPct = null;
    }
  }
  return {
    label,
    startDate,
    endDate,
    salesCount: pSales.length,
    salesRevenue,
    otherIncome,
    totalRevenue,
    cashCollected,
    expensesTotal,
    expensesCount: pExpenses.length,
    cogs,
    grossProfit,
    netProfit,
    profitMarginPct,
    salesWithCostCount,
    costCoveragePct,
    costReliability,
    basis
  };
}
function localizedCopy(lang) {
  if (lang === "sw") {
    return {
      lowStockTitle: (n) => `Bidhaa ${n} ziko chini ya kiwango au zimeisha`,
      outOfStockDetail: (names) => `Zimeisha au ziko karibu kuisha: ${names}.`,
      debtOverdueTitle: (n) => `Madeni ${n} yamechelewa au yanaisha leo`,
      debtDueSoonTitle: (n) => `Madeni ${n} yanatakiwa kulipwa ndani ya siku 7`,
      salesUpTitle: (pct) => `Mauzo yameongezeka kwa ${pct}% (siku 7)`,
      salesDownTitle: (pct) => `Mauzo yameshuka kwa ${Math.abs(pct)}% (siku 7)`,
      expenseSpikeTitle: (pct) => `Matumizi yamepanda kwa ${pct}% (siku 7)`,
      missingCostTitle: (n) => `Bidhaa ${n} hazina bei ya kununulia (cost price)`,
      missingDueTitle: (n) => `Madeni ${n} hayana tarehe ya kulipwa`,
      missingPhoneTitle: (n) => `Wateja ${n} hawana namba ya simu`,
      noSalesTitle: "Hakuna mauzo yaliyorekodiwa bado",
      noProductsTitle: "Hakuna bidhaa zilizosajiliwa bado",
      advMissingCost: {
        title: "Kamilisha bei ya gharama (cost price) ili kupata faida sahihi",
        observation: (missing, total) => `Bidhaa ${missing} kati ya ${total} hazina bei ya manunuzi iliyoaminika.`,
        why: "Bila bei halisi ya gharama, AI haiwezi kuhesabu faida halisi ya biashara bila kutoa takwimu zisizo sahihi.",
        action: "Fungua Stoo na weka bei halisi ya kununulia kwa kila bidhaa unayouza."
      },
      advLowStock: {
        title: "Agiza upya bidhaa zinazokaribia kuisha stoo",
        observation: (name, qty, min, unit) => `${name} ina ${qty} ${unit} pekee (kiwango cha chini: ${min}).`,
        why: "Kuishiwa bidhaa zinazouzwa kunapoteza mauzo na kuwafanya wateja kuhamia kwa washindani.",
        action: "Kagua orodha ya stoo ndogo na panga manunuzi mapya baada ya kuthibitisha."
      },
      advCustomerDebt: {
        title: "Fuatilia madeni ya wateja yaliyo wazi",
        observation: (amt, count, overdue) => `Wateja wanadaiwa ${amt} kwenye ankara ${count} (${overdue} zimechelewa).`,
        why: "Kukusanya madeni kwa wakati kunaongeza mtiririko wa pesa na uwezo wa kuongeza stoo.",
        action: "Tuma vikumbusho vya heshima kwa wateja waliochelewa kupitia NEXORA CONNECT au simu."
      },
      advExpenseSpike: {
        title: "Kagua ongezeko la matumizi ya wiki hii",
        observation: (pct, curr, prev) => `Matumizi ya siku 7 zilizopita (${curr}) yamepanda kwa ${pct}% kutoka ${prev}.`,
        why: "Ongezeko la ghafla la matumizi linapunguza faida na pesa za uendeshaji.",
        action: "Fungua Matumizi na kagua aina kubwa za gharama zilizoongezeka wiki hii."
      },
      advSalesDrop: {
        title: "Chunguza kushuka kwa mauzo ya wiki hii",
        observation: (pct, curr, prev) => `Mauzo ya siku 7 zilizopita (${curr}) yameshuka kwa ${Math.abs(pct)}% kutoka ${prev}.`,
        why: "Kutambua sababu mapema kunasaidia kurejesha kasi ya mauzo kabla mwezi haujaisha.",
        action: "Kagua bidhaa zinazouza zaidi, upatikanaji wa stoo, na fuatilia wateja wa kawaida."
      },
      advTopSeller: {
        title: "Linda upatikanaji wa bidhaa zinazoongoza kwa mauzo",
        observation: (name, units, unit, rev) => `${name} imeongoza katika siku 30 zilizopita kwa kuuzwa ${units} ${unit} (${rev}).`,
        why: "Bidhaa zinazoongoza ndizo zinazoleta sehemu kubwa ya mapato yako ya kila mwezi.",
        action: "Hakikisha bidhaa hii haikosi stoo na fikiria kuongeza wateja wa jumla."
      },
      advFirstSteps: {
        title: "Anza kuijenga historia ya biashara yako",
        observation: "Bado hakuna miamala ya kutosha ya mauzo kuchambua mwenendo.",
        why: "Kurekodi mauzo, gharama, na stoo halisi kunamwezesha Mshauri wa AI kutoa ushauri wa kina.",
        action: "Sajili bidhaa zenye bei ya gharama na rekodi mauzo ya leo."
      }
    };
  }
  if (lang === "fr") {
    return {
      lowStockTitle: (n) => `${n} produit(s) en stock faible ou \xE9puis\xE9`,
      outOfStockDetail: (names) => `Produits concern\xE9s : ${names}.`,
      debtOverdueTitle: (n) => `${n} dette(s) en retard ou dues aujourd\u2019hui`,
      debtDueSoonTitle: (n) => `${n} dette(s) \xE0 \xE9ch\xE9ance sous 7 jours`,
      salesUpTitle: (pct) => `Ventes en hausse de ${pct}% (7 j)`,
      salesDownTitle: (pct) => `Ventes en baisse de ${Math.abs(pct)}% (7 j)`,
      expenseSpikeTitle: (pct) => `D\xE9penses en hausse de ${pct}% (7 j)`,
      missingCostTitle: (n) => `${n} produit(s) sans prix de revient`,
      missingDueTitle: (n) => `${n} dette(s) sans date d\u2019\xE9ch\xE9ance`,
      missingPhoneTitle: (n) => `${n} client(s) sans t\xE9l\xE9phone`,
      noSalesTitle: "Aucune vente enregistr\xE9e",
      noProductsTitle: "Aucun produit enregistr\xE9",
      advMissingCost: {
        title: "Renseignez les prix de revient pour fiabiliser la marge",
        observation: (missing, total) => `${missing} produit(s) sur ${total} n\u2019ont pas de prix d\u2019achat fiable.`,
        why: "Sans co\xFBt r\xE9el, l\u2019IA ne calcule pas de b\xE9n\xE9fice afin d\u2019\xE9viter des chiffres trompeurs.",
        action: "Ouvrez Stock et saisissez le co\xFBt d\u2019achat r\xE9el pour chaque produit."
      },
      advLowStock: {
        title: "R\xE9approvisionnez les produits critiques",
        observation: (name, qty, min, unit) => `${name} : ${qty} ${unit} restant(s) (seuil min : ${min}).`,
        why: "Une rupture de stock fait perdre des ventes imm\xE9diates.",
        action: "Validez une commande de r\xE9approvisionnement depuis Stock ou Achats."
      },
      advCustomerDebt: {
        title: "Relancez les cr\xE9ances clients ouvertes",
        observation: (amt, count, overdue) => `Les clients doivent ${amt} sur ${count} dossier(s) (${overdue} en retard).`,
        why: "Un encaissement rapide s\xE9curise votre tr\xE9sorerie.",
        action: "Contactez en priorit\xE9 les clients en retard via NEXORA CONNECT."
      },
      advExpenseSpike: {
        title: "V\xE9rifiez la hausse des d\xE9penses cette semaine",
        observation: (pct, curr, prev) => `Les d\xE9penses des 7 derniers jours (${curr}) ont augment\xE9 de ${pct}% vs ${prev}.`,
        why: "Une hausse soudaine p\xE8se sur votre tr\xE9sorerie.",
        action: "Ouvrez D\xE9penses pour auditer les postes qui ont augment\xE9."
      },
      advSalesDrop: {
        title: "Analysez le ralentissement des ventes",
        observation: (pct, curr, prev) => `Les ventes des 7 derniers jours (${curr}) reculent de ${Math.abs(pct)}% vs ${prev}.`,
        why: "R\xE9agir t\xF4t permet de redresser le chiffre d\u2019affaires mensuel.",
        action: "V\xE9rifiez vos meilleures ventes, vos stocks et relancez vos clients fid\xE8les."
      },
      advTopSeller: {
        title: "S\xE9curisez vos meilleures ventes",
        observation: (name, units, unit, rev) => `${name} domine sur 30 jours avec ${units} ${unit} vendues (${rev}).`,
        why: "Vos produits phares portent l\u2019essentiel du revenu mensuel.",
        action: "Maintenez un stock de s\xE9curit\xE9 sur cet article."
      },
      advFirstSteps: {
        title: "Construisez votre historique commercial",
        observation: "Pas encore assez de ventes pour analyser les tendances.",
        why: "Des donn\xE9es r\xE9elles permettent des recommandations fiables.",
        action: "Ajoutez vos produits avec prix de revient et enregistrez vos ventes du jour."
      }
    };
  }
  return {
    lowStockTitle: (n) => `${n} product(s) low or out of stock`,
    outOfStockDetail: (names) => `Priority items: ${names}.`,
    debtOverdueTitle: (n) => `${n} debt(s) overdue or due today`,
    debtDueSoonTitle: (n) => `${n} debt(s) due within 7 days`,
    salesUpTitle: (pct) => `Sales rose ${pct}% (last 7 days)`,
    salesDownTitle: (pct) => `Sales dropped ${Math.abs(pct)}% (last 7 days)`,
    expenseSpikeTitle: (pct) => `Expenses jumped ${pct}% (last 7 days)`,
    missingCostTitle: (n) => `${n} product(s) missing cost price`,
    missingDueTitle: (n) => `${n} open debt(s) missing a due date`,
    missingPhoneTitle: (n) => `${n} customer(s) missing phone number`,
    noSalesTitle: "No sales recorded yet",
    noProductsTitle: "No products added yet",
    advMissingCost: {
      title: "Add reliable cost prices to unlock true P&L",
      observation: (missing, total) => `${missing} of ${total} active product(s) do not have a reliable purchase cost price.`,
      why: "Without accurate cost data, profit cannot be calculated honestly \u2014 hiding true margins.",
      action: "Open Inventory and enter each product\u2019s real unit cost price."
    },
    advLowStock: {
      title: "Restock products running critically low",
      observation: (name, qty, min, unit) => `${name} has ${qty} ${unit} left (minimum level: ${min}).`,
      why: "Stockouts on active items directly cause lost revenue and send buyers elsewhere.",
      action: "Review low-stock items in Inventory and approve a replenishment order."
    },
    advCustomerDebt: {
      title: "Prioritize collecting open customer receivables",
      observation: (amt, count, overdue) => `Customers currently owe ${amt} across ${count} open record(s) (${overdue} overdue).`,
      why: "Faster collections improve working capital so you can restock without borrowing.",
      action: "Follow up with overdue customers first via NEXORA CONNECT or phone."
    },
    advExpenseSpike: {
      title: "Audit this week\u2019s expense increase",
      observation: (pct, curr, prev) => `Operating expenses in the last 7 days (${curr}) rose ${pct}% vs prior 7 days (${prev}).`,
      why: "Unchecked cost spikes quietly erode cash flow and operating sustainability.",
      action: "Open Expenses and verify which categories drove the jump before approving new spend."
    },
    advSalesDrop: {
      title: "Investigate the 7-day sales decline",
      observation: (pct, curr, prev) => `Sales over the last 7 days (${curr}) dropped ${Math.abs(pct)}% compared to the prior 7 days (${prev}).`,
      why: "Catching a slowdown early helps recover monthly revenue before closing.",
      action: "Check top-seller stock levels, pricing, and re-engage repeat buyers."
    },
    advTopSeller: {
      title: "Protect availability of your top-selling product",
      observation: (name, units, unit, rev) => `${name} led the past 30 days with ${units} ${unit} sold (${rev} revenue).`,
      why: "Your top SKU drives a disproportionate share of cash inflow and customer retention.",
      action: "Keep extra buffer stock for this SKU and feature it in repeat-order follow-ups."
    },
    advFirstSteps: {
      title: "Build your live business record history",
      observation: "There are not enough recorded sales yet to detect meaningful business trends.",
      why: "Grounded insights and growth recommendations only come from verified sales, stock, and expense entries.",
      action: "Add your products with real cost prices and log today\u2019s sales."
    }
  };
}
function computeBusinessBrainSnapshot(params) {
  const lang = normalizeSupportedLanguage(params.language || "en", "en");
  const copy = localizedCopy(lang);
  const timezone = params.timezone || "Africa/Dar_es_Salaam";
  const currency = params.currency || "TZS";
  const todayDate = isIsoDateLike3(params.todayDate) ? params.todayDate.trim().slice(0, 10) : resolveDateInTimezone(/* @__PURE__ */ new Date(), timezone);
  const activeProducts = (params.products || []).filter((p) => p && p.status !== "archived");
  const productById = new Map(activeProducts.map((p) => [p.id, p]));
  const datedSales = (params.sales || []).filter((s) => s && (!s.businessId || s.businessId === params.businessId)).map((sale) => ({ sale, date: resolveRecordDate(sale.saleDate, sale.createdAt, timezone) })).filter((x) => Boolean(x.date));
  const datedExpenses = (params.expenses || []).filter((e) => e && (!e.businessId || e.businessId === params.businessId)).map((expense) => ({ expense, date: resolveRecordDate(expense.expenseDate, expense.createdAt, timezone) })).filter((x) => Boolean(x.date));
  const datedIncomes = (params.incomes || []).filter((i) => i && (!i.businessId || i.businessId === params.businessId)).map((income) => ({ income, date: resolveRecordDate(income.incomeDate, income.createdAt, timezone) })).filter((x) => Boolean(x.date));
  const weekStart = getMondayStartIso(todayDate);
  const weekEnd = addDaysIso3(weekStart, 6);
  const rolling7Start = addDaysIso3(todayDate, -6);
  const prev7Start = addDaysIso3(todayDate, -13);
  const prev7End = addDaysIso3(todayDate, -7);
  const rolling30Start = addDaysIso3(todayDate, -29);
  const monthBounds = getMonthBounds(todayDate);
  const today = computePeriodMetrics({ label: "today", startDate: todayDate, endDate: todayDate, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });
  const currentWeek = computePeriodMetrics({ label: "current_week", startDate: weekStart, endDate: weekEnd, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });
  const rolling7d = computePeriodMetrics({ label: "rolling_7d", startDate: rolling7Start, endDate: todayDate, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });
  const prev7d = computePeriodMetrics({ label: "previous_7d", startDate: prev7Start, endDate: prev7End, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });
  const currentMonth = computePeriodMetrics({ label: "current_month", startDate: monthBounds.start, endDate: monthBounds.end, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });
  const rolling30d = computePeriodMetrics({ label: "rolling_30d", startDate: rolling30Start, endDate: todayDate, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });
  const previousMonth = computePeriodMetrics({ label: "previous_month", startDate: monthBounds.prevStart, endDate: monthBounds.prevEnd, sales: datedSales, expenses: datedExpenses, incomes: datedIncomes, productById });
  let totalUnitsInStock = 0;
  let productsWithCostCount = 0;
  let stockRetailValue = 0;
  let knownStockCostValue = 0;
  const lowStockAll = [];
  let outOfStockCount = 0;
  for (const p of activeProducts) {
    const qty = Math.max(0, Number(p.quantity || 0));
    const minLvl = Math.max(0, Number(p.minStockLevel || 0));
    const sellPrice = Math.max(0, Number(p.sellingPrice || 0));
    const costPrice = Number(p.costPrice);
    totalUnitsInStock += qty;
    stockRetailValue += qty * sellPrice;
    if (Number.isFinite(costPrice) && costPrice > 0) {
      productsWithCostCount += 1;
      knownStockCostValue += qty * costPrice;
    }
    if (qty <= 0) outOfStockCount += 1;
    if (qty <= minLvl) {
      lowStockAll.push({ productId: p.id, name: p.name, sku: p.sku || "", quantity: round23(qty), minStockLevel: round23(minLvl), unit: p.unit || "pcs" });
    }
  }
  lowStockAll.sort((a, b) => a.quantity - b.quantity);
  const productsMissingCostCount = Math.max(0, activeProducts.length - productsWithCostCount);
  const stockCostBasis = activeProducts.length === 0 ? "actual" : productsWithCostCount === activeProducts.length ? "actual" : productsWithCostCount > 0 ? "estimated" : "incomplete";
  const prodMap = /* @__PURE__ */ new Map();
  const sales30d = datedSales.filter((x) => x.date >= rolling30Start && x.date <= todayDate);
  for (const x of sales30d) {
    const items = Array.isArray(x.sale.items) ? x.sale.items : [];
    for (const item of items) {
      const pid = item.productId || item.productName || "item";
      const prod = productById.get(item.productId || "");
      const hasCost = Number.isFinite(Number(item.costPrice)) && Number(item.costPrice) > 0 || Number.isFinite(Number(prod?.costPrice)) && Number(prod?.costPrice) > 0;
      const prev = prodMap.get(pid);
      if (prev) {
        prev.unitsSold = round23(prev.unitsSold + Math.max(0, Number(item.quantity || 0)));
        prev.revenue = round23(prev.revenue + Math.max(0, Number(item.lineTotal || 0)));
        prev.hasCostData = prev.hasCostData && hasCost;
      } else {
        prodMap.set(pid, {
          productId: pid,
          name: item.productName || prod?.name || "Item",
          sku: item.sku || prod?.sku || "",
          unitsSold: round23(Math.max(0, Number(item.quantity || 0))),
          revenue: round23(Math.max(0, Number(item.lineTotal || 0))),
          currentStock: prod ? round23(Math.max(0, Number(prod.quantity || 0))) : null,
          unit: item.unit || prod?.unit || "pcs",
          hasCostData: hasCost
        });
      }
    }
  }
  const topProducts30d = Array.from(prodMap.values()).sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold).slice(0, 8);
  const openDebts = (params.debts || []).filter(
    (d) => d && (!d.businessId || d.businessId === params.businessId) && d.status !== "paid" && Number(d.remainingBalance || 0) > 0
  );
  const openCustomerDebts = openDebts.filter((d) => d.debtType === "customer");
  const openBusinessDebts = openDebts.filter((d) => d.debtType === "business");
  const classifyDebt = (d) => {
    const cleanDue = isIsoDateLike3(d.dueDate) ? d.dueDate.trim().slice(0, 10) : null;
    if (!cleanDue) {
      return { id: d.id, debtType: d.debtType === "business" ? "business" : "customer", counterpartyName: d.counterpartyName || "Unknown", remainingBalance: round23(Number(d.remainingBalance || 0)), dueDate: null, daysUntilDue: null, urgency: "no_due_date" };
    }
    const daysUntilDue = diffDaysIso3(todayDate, cleanDue);
    const urgency = daysUntilDue < 0 ? "overdue" : daysUntilDue === 0 ? "due_today" : daysUntilDue <= 7 ? "due_soon" : "upcoming";
    return { id: d.id, debtType: d.debtType === "business" ? "business" : "customer", counterpartyName: d.counterpartyName || "Unknown", remainingBalance: round23(Number(d.remainingBalance || 0)), dueDate: cleanDue, daysUntilDue, urgency };
  };
  const classifiedDebts = openDebts.map(classifyDebt);
  const customerOverdue = classifiedDebts.filter((d) => d.debtType === "customer" && d.urgency === "overdue");
  const businessOverdue = classifiedDebts.filter((d) => d.debtType === "business" && d.urgency === "overdue");
  const missingDueDateCount = classifiedDebts.filter((d) => d.urgency === "no_due_date").length;
  const urgencyRank = { overdue: 0, due_today: 1, due_soon: 2, upcoming: 3, no_due_date: 4 };
  const upcomingDeadlines = [...classifiedDebts].sort((a, b) => {
    const rDiff = urgencyRank[a.urgency] - urgencyRank[b.urgency];
    if (rDiff !== 0) return rDiff;
    if (a.daysUntilDue !== null && b.daysUntilDue !== null) return a.daysUntilDue - b.daysUntilDue;
    return b.remainingBalance - a.remainingBalance;
  }).slice(0, 10);
  const creditSalesReceivablesTotal = round23(
    (params.sales || []).filter((s) => s && (!s.businessId || s.businessId === params.businessId)).reduce((a, s) => a + Math.max(0, Number(s.balanceDue || 0)), 0)
  );
  const exp30d = datedExpenses.filter((x) => x.date >= rolling30Start && x.date <= todayDate);
  const expCatMap = /* @__PURE__ */ new Map();
  for (const x of exp30d) {
    const cat = String(x.expense.category || "other");
    expCatMap.set(cat, round23((expCatMap.get(cat) || 0) + Math.max(0, Number(x.expense.amount || 0))));
  }
  const topCategories30d = Array.from(expCatMap.entries()).map(([category, amount]) => ({ category, amount, percentage: rolling30d.expensesTotal > 0 ? round23(amount / rolling30d.expensesTotal * 100) : 0 })).sort((a, b) => b.amount - a.amount).slice(0, 6);
  const expChangePct = prev7d.expensesTotal > 0 ? round23((rolling7d.expensesTotal - prev7d.expensesTotal) / prev7d.expensesTotal * 100) : null;
  const salesChangePct = prev7d.salesRevenue > 0 ? round23((rolling7d.salesRevenue - prev7d.salesRevenue) / prev7d.salesRevenue * 100) : null;
  const daily7d = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const date = addDaysIso3(todayDate, offset);
    const daySales = datedSales.filter((x) => x.date === date);
    const dayExp = datedExpenses.filter((x) => x.date === date);
    daily7d.push({
      date,
      salesRevenue: round23(daySales.reduce((a, x) => a + Math.max(0, Number(x.sale.totalAmount || 0)), 0)),
      expensesTotal: round23(dayExp.reduce((a, x) => a + Math.max(0, Number(x.expense.amount || 0)), 0)),
      salesCount: daySales.length
    });
  }
  const customers = (params.customers || []).filter((c) => c && (!c.businessId || c.businessId === params.businessId));
  const customersMissingPhoneCount = customers.filter((c) => !String(c.phone || "").trim()).length;
  const missingRecords = {
    productsMissingCostCount,
    customersMissingPhoneCount,
    debtsMissingDueDateCount: missingDueDateCount,
    noProductsYet: activeProducts.length === 0,
    noSalesYet: datedSales.length === 0,
    noExpensesYet: datedExpenses.length === 0
  };
  const proactiveAlerts = [];
  if (lowStockAll.length > 0) {
    const sample = lowStockAll.slice(0, 3).map((i) => `${i.name} (${i.quantity} ${i.unit})`).join(", ");
    proactiveAlerts.push({ id: "alert-low-stock", category: "low_stock", severity: outOfStockCount > 0 ? "critical" : "warning", title: copy.lowStockTitle(lowStockAll.length), detail: copy.outOfStockDetail(sample), metricValue: `${lowStockAll.length} item(s)`, route: "/inventory" });
  }
  const urgentDebts = classifiedDebts.filter((d) => d.urgency === "overdue" || d.urgency === "due_today");
  const dueSoonDebts = classifiedDebts.filter((d) => d.urgency === "due_soon");
  if (urgentDebts.length > 0) {
    const totalUrgent = round23(urgentDebts.reduce((a, d) => a + d.remainingBalance, 0));
    proactiveAlerts.push({ id: "alert-debt-urgent", category: "debt_deadline", severity: "critical", title: copy.debtOverdueTitle(urgentDebts.length), detail: urgentDebts.slice(0, 3).map((d) => `${d.counterpartyName} (${formatAmount(d.remainingBalance, currency)})`).join(", "), metricValue: formatAmount(totalUrgent, currency), route: "/debts" });
  } else if (dueSoonDebts.length > 0) {
    const totalSoon = round23(dueSoonDebts.reduce((a, d) => a + d.remainingBalance, 0));
    proactiveAlerts.push({ id: "alert-debt-soon", category: "debt_deadline", severity: "warning", title: copy.debtDueSoonTitle(dueSoonDebts.length), detail: dueSoonDebts.slice(0, 3).map((d) => `${d.counterpartyName} (${d.dueDate})`).join(", "), metricValue: formatAmount(totalSoon, currency), route: "/debts" });
  }
  if (salesChangePct !== null && Math.abs(salesChangePct) >= 20) {
    proactiveAlerts.push({ id: "alert-sales-change", category: "sales_change", severity: salesChangePct < 0 ? "warning" : "info", title: salesChangePct < 0 ? copy.salesDownTitle(salesChangePct) : copy.salesUpTitle(salesChangePct), detail: `${formatAmount(rolling7d.salesRevenue, currency)} vs ${formatAmount(prev7d.salesRevenue, currency)}`, metricValue: `${salesChangePct > 0 ? "+" : ""}${salesChangePct}%`, route: "/sales" });
  }
  if (expChangePct !== null && expChangePct >= 25 && rolling7d.expensesTotal > 0) {
    proactiveAlerts.push({ id: "alert-expense-spike", category: "expense_spike", severity: "warning", title: copy.expenseSpikeTitle(expChangePct), detail: `${formatAmount(rolling7d.expensesTotal, currency)} vs ${formatAmount(prev7d.expensesTotal, currency)}`, metricValue: `+${expChangePct}%`, route: "/expenses" });
  }
  if (productsMissingCostCount > 0) {
    proactiveAlerts.push({ id: "alert-missing-cost", category: "missing_records", severity: "warning", title: copy.missingCostTitle(productsMissingCostCount), detail: `${productsWithCostCount}/${activeProducts.length} active products have verified cost prices.`, metricValue: `${productsMissingCostCount}`, route: "/inventory" });
  }
  if (missingDueDateCount > 0) {
    proactiveAlerts.push({ id: "alert-missing-due", category: "missing_records", severity: "info", title: copy.missingDueTitle(missingDueDateCount), detail: `${missingDueDateCount} open debt record(s) need payment dates for deadline reminders.`, metricValue: `${missingDueDateCount}`, route: "/debts" });
  }
  if (customersMissingPhoneCount > 0) {
    proactiveAlerts.push({ id: "alert-missing-phone", category: "missing_records", severity: "info", title: copy.missingPhoneTitle(customersMissingPhoneCount), detail: `${customersMissingPhoneCount}/${customers.length} customer profiles lack a phone number.`, metricValue: `${customersMissingPhoneCount}`, route: "/customers" });
  }
  if (missingRecords.noProductsYet) {
    proactiveAlerts.push({ id: "alert-no-products", category: "missing_records", severity: "info", title: copy.noProductsTitle, detail: "Add products with selling & cost prices to unlock inventory and margin tracking.", metricValue: "0", route: "/inventory" });
  }
  if (missingRecords.noSalesYet) {
    proactiveAlerts.push({ id: "alert-no-sales", category: "missing_records", severity: "info", title: copy.noSalesTitle, detail: "Record your first sale to enable daily, weekly, and monthly trend analysis.", metricValue: "0", route: "/sales" });
  }
  const growthAdvisor = [];
  if (datedSales.length === 0) {
    growthAdvisor.push({ id: "grow-first-steps", category: "data_quality", priority: "high", basis: "incomplete", title: copy.advFirstSteps.title, observation: copy.advFirstSteps.observation, supportingData: `Products: ${activeProducts.length}, Sales: 0, Expenses: ${datedExpenses.length}.`, whyItMatters: copy.advFirstSteps.why, suggestedAction: copy.advFirstSteps.action, route: activeProducts.length === 0 ? "/inventory" : "/sales" });
  }
  if (productsMissingCostCount > 0 && activeProducts.length > 0) {
    growthAdvisor.push({ id: "grow-missing-cost", category: "profitability", priority: "high", basis: "incomplete", title: copy.advMissingCost.title, observation: copy.advMissingCost.observation(productsMissingCostCount, activeProducts.length), supportingData: `Cost coverage (30d sales): ${rolling30d.costCoveragePct}% (${rolling30d.salesWithCostCount}/${rolling30d.salesCount} sales).`, whyItMatters: copy.advMissingCost.why, suggestedAction: copy.advMissingCost.action, route: "/inventory" });
  }
  if (lowStockAll.length > 0) {
    const topLow = lowStockAll[0];
    growthAdvisor.push({ id: "grow-low-stock", category: "inventory", priority: topLow.quantity <= 0 ? "high" : "medium", basis: "actual", title: copy.advLowStock.title, observation: copy.advLowStock.observation(topLow.name, topLow.quantity, topLow.minStockLevel, topLow.unit), supportingData: `${lowStockAll.length} item(s) at or below minimum stock (${outOfStockCount} out of stock).`, whyItMatters: copy.advLowStock.why, suggestedAction: copy.advLowStock.action, route: "/inventory" });
  }
  const custDebtTotal = round23(openCustomerDebts.reduce((a, d) => a + Number(d.remainingBalance || 0), 0));
  if (custDebtTotal > 0) {
    growthAdvisor.push({ id: "grow-customer-debts", category: "debts", priority: customerOverdue.length > 0 ? "high" : "medium", basis: "actual", title: copy.advCustomerDebt.title, observation: copy.advCustomerDebt.observation(formatAmount(custDebtTotal, currency), openCustomerDebts.length, customerOverdue.length), supportingData: `Overdue: ${formatAmount(round23(customerOverdue.reduce((a, d) => a + d.remainingBalance, 0)), currency)} (${customerOverdue.length} debt(s)).`, whyItMatters: copy.advCustomerDebt.why, suggestedAction: copy.advCustomerDebt.action, route: "/debts" });
  }
  if (expChangePct !== null && expChangePct >= 25 && rolling7d.expensesTotal > 0) {
    growthAdvisor.push({ id: "grow-expense-spike", category: "expenses", priority: "high", basis: "actual", title: copy.advExpenseSpike.title, observation: copy.advExpenseSpike.observation(expChangePct, formatAmount(rolling7d.expensesTotal, currency), formatAmount(prev7d.expensesTotal, currency)), supportingData: topCategories30d[0] ? `Top 30d category: ${topCategories30d[0].category} (${formatAmount(topCategories30d[0].amount, currency)}, ${topCategories30d[0].percentage}%).` : `7d expense count: ${rolling7d.expensesCount}.`, whyItMatters: copy.advExpenseSpike.why, suggestedAction: copy.advExpenseSpike.action, route: "/expenses" });
  }
  if (salesChangePct !== null && salesChangePct <= -20) {
    growthAdvisor.push({ id: "grow-sales-drop", category: "sales", priority: "high", basis: "actual", title: copy.advSalesDrop.title, observation: copy.advSalesDrop.observation(salesChangePct, formatAmount(rolling7d.salesRevenue, currency), formatAmount(prev7d.salesRevenue, currency)), supportingData: `Sales count: ${rolling7d.salesCount} (last 7d) vs ${prev7d.salesCount} (previous 7d).`, whyItMatters: copy.advSalesDrop.why, suggestedAction: copy.advSalesDrop.action, route: "/sales" });
  }
  if (topProducts30d.length > 0) {
    const leader = topProducts30d[0];
    growthAdvisor.push({ id: "grow-top-seller", category: "sales", priority: "medium", basis: leader.hasCostData ? "actual" : "estimated", title: copy.advTopSeller.title, observation: copy.advTopSeller.observation(leader.name, leader.unitsSold, leader.unit, formatAmount(leader.revenue, currency)), supportingData: `Remaining stock: ${leader.currentStock ?? "unknown"} ${leader.unit}. Cost recorded: ${leader.hasCostData ? "yes" : "no"}.`, whyItMatters: copy.advTopSeller.why, suggestedAction: copy.advTopSeller.action, route: "/inventory" });
  }
  return {
    businessId: params.businessId,
    businessName: params.businessName,
    currency,
    timezone,
    todayDate,
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    dataSource: params.dataSource || "client_snapshot",
    today,
    currentWeek,
    rolling7d,
    currentMonth,
    rolling30d,
    previousMonth,
    inventory: {
      activeProductsCount: activeProducts.length,
      totalUnitsInStock: round23(totalUnitsInStock),
      lowStockCount: lowStockAll.length,
      outOfStockCount,
      productsWithCostCount,
      productsMissingCostCount,
      stockRetailValue: round23(stockRetailValue),
      stockCostValue: productsWithCostCount > 0 ? round23(knownStockCostValue) : null,
      stockCostBasis,
      lowStockItems: lowStockAll.slice(0, 12)
    },
    debts: {
      customerReceivablesTotal: custDebtTotal,
      customerOpenCount: openCustomerDebts.length,
      customerOverdueCount: customerOverdue.length,
      customerOverdueTotal: round23(customerOverdue.reduce((a, d) => a + d.remainingBalance, 0)),
      businessPayablesTotal: round23(openBusinessDebts.reduce((a, d) => a + Number(d.remainingBalance || 0), 0)),
      businessOpenCount: openBusinessDebts.length,
      businessOverdueCount: businessOverdue.length,
      businessOverdueTotal: round23(businessOverdue.reduce((a, d) => a + d.remainingBalance, 0)),
      creditSalesReceivablesTotal,
      upcomingDeadlines,
      missingDueDateCount
    },
    expenses: { topCategories30d, recent7dTotal: rolling7d.expensesTotal, previous7dTotal: prev7d.expensesTotal, changePct: expChangePct },
    salesTrend: { recent7dTotal: rolling7d.salesRevenue, previous7dTotal: prev7d.salesRevenue, changePct: salesChangePct, daily7d },
    topProducts30d,
    missingRecords,
    proactiveAlerts,
    growthAdvisor
  };
}

// shared/smartScannerEngine.ts
var VALID_DOC_TYPES = /* @__PURE__ */ new Set([
  "handwritten_list",
  "printed_list",
  "supplier_invoice",
  "purchase_receipt",
  "stock_count_sheet",
  "unknown"
]);
var VALID_UNCERTAIN_FIELDS = /* @__PURE__ */ new Set([
  "name",
  "quantity",
  "costPrice",
  "sellingPrice",
  "lineTotal",
  "unit",
  "sku",
  "math_mismatch"
]);
function round24(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
function cleanText(raw, maxLen = 160) {
  if (raw === null || raw === void 0) return "";
  return String(raw).replace(/\s+/g, " ").trim().slice(0, maxLen);
}
function parseLocalizedNumber(raw) {
  if (raw === null || raw === void 0) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) return null;
    return round24(raw);
  }
  const original = String(raw).trim();
  if (!original) return null;
  if (/^(\?+|-+|n\/a|none|null|unknown|missing|\.+)$/i.test(original)) {
    return null;
  }
  if (/^-\s*\d/.test(original)) return null;
  const compact = original.replace(/\/=|\b(tzs|tsh|kes|ksh|ugx|rwf|usd|eur|gbp|zar|ngn|ghs|xof|xaf|mad|egp|sar|aed)\b/gi, "").replace(/[$€£¥₹]/g, "").replace(/\s+/g, "").trim();
  if (!compact) return null;
  const suffixMatch = compact.match(/^(\d+(?:[.,]\d+)?)([kKmM])$/);
  if (suffixMatch) {
    const base = Number(suffixMatch[1].replace(",", "."));
    if (!Number.isFinite(base)) return null;
    const mult = suffixMatch[2].toLowerCase() === "m" ? 1e6 : 1e3;
    return round24(base * mult);
  }
  const numericOnly = compact.replace(/[^\d.,]/g, "");
  if (!numericOnly || !/\d/.test(numericOnly)) return null;
  let normalized = numericOnly;
  const commaCount = (normalized.match(/,/g) || []).length;
  const dotCount = (normalized.match(/\./g) || []).length;
  if (commaCount > 0 && dotCount > 0) {
    const lastComma = normalized.lastIndexOf(",");
    const lastDot = normalized.lastIndexOf(".");
    if (lastComma > lastDot) {
      normalized = normalized.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = normalized.replace(/,/g, "");
    }
  } else if (commaCount > 0) {
    if (commaCount === 1) {
      const [intPart, fracPart] = normalized.split(",");
      if (fracPart.length === 3 && intPart.length >= 1) {
        normalized = intPart + fracPart;
      } else {
        normalized = `${intPart}.${fracPart}`;
      }
    } else {
      normalized = normalized.replace(/,/g, "");
    }
  } else if (dotCount > 0) {
    if (dotCount > 1) {
      normalized = normalized.replace(/\./g, "");
    } else {
      const [intPart, fracPart] = normalized.split(".");
      if (fracPart.length === 3 && intPart.length >= 1 && Number(intPart) >= 1) {
        normalized = intPart + fracPart;
      }
    }
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return round24(parsed);
}
function normalizeScannerDocumentType(raw) {
  const s = cleanText(raw, 40).toLowerCase().replace(/[\s-]+/g, "_");
  if (VALID_DOC_TYPES.has(s)) {
    return s;
  }
  if (s.includes("hand")) return "handwritten_list";
  if (s.includes("receipt")) return "purchase_receipt";
  if (s.includes("invoice")) return "supplier_invoice";
  if (s.includes("stock") || s.includes("count")) return "stock_count_sheet";
  if (s.includes("print") || s.includes("list")) return "printed_list";
  return "unknown";
}
function normalizeUnitLabel(raw) {
  const s = cleanText(raw, 32).toLowerCase();
  if (!s) return "pcs";
  const map = {
    pc: "pcs",
    pcs: "pcs",
    piece: "pcs",
    pieces: "pcs",
    kipande: "pcs",
    vipande: "pcs",
    pkg: "pack",
    pkt: "pack",
    pack: "pack",
    packs: "pack",
    paketi: "pack",
    ctn: "carton",
    carton: "carton",
    cartons: "carton",
    katoni: "carton",
    bx: "box",
    box: "box",
    boxes: "box",
    boksi: "box",
    kg: "kg",
    kgs: "kg",
    kilo: "kg",
    kilogram: "kg",
    kilograms: "kg",
    g: "g",
    gm: "g",
    gram: "g",
    grams: "g",
    l: "L",
    ltr: "L",
    liter: "L",
    litre: "L",
    liters: "L",
    litres: "L",
    lita: "L",
    ml: "ml",
    bag: "bag",
    bags: "bag",
    gunia: "bag",
    mfuko: "bag",
    mifuko: "bag",
    btl: "bottle",
    bottle: "bottle",
    bottles: "bottle",
    chupa: "bottle",
    doz: "dozen",
    dozen: "dozen",
    dazeni: "dozen",
    tray: "tray",
    trei: "tray",
    sack: "sack",
    sacks: "sack",
    roll: "roll",
    rolls: "roll",
    set: "set",
    pair: "pair",
    jozi: "pair"
  };
  return map[s] || cleanText(raw, 24);
}
function normalizeScannedItem(params) {
  const { raw, tempId, businessId, sourcePageIndex, sourceLabel } = params;
  const name = cleanText(raw.name, 140);
  const quantity = parseLocalizedNumber(raw.quantity);
  const costPrice = parseLocalizedNumber(raw.costPrice);
  const sellingPrice = parseLocalizedNumber(raw.sellingPrice);
  const lineTotal = parseLocalizedNumber(raw.lineTotal);
  const unit = normalizeUnitLabel(raw.unit);
  const category = cleanText(raw.category, 64) || "General";
  const sku = cleanText(raw.sku, 48).toUpperCase();
  const rawLine = cleanText(raw.rawLine, 240);
  const note = cleanText(raw.note, 200);
  const uncertainSet = /* @__PURE__ */ new Set();
  if (Array.isArray(raw.uncertainFields)) {
    for (const f of raw.uncertainFields) {
      const cleaned = cleanText(f, 32);
      if (VALID_UNCERTAIN_FIELDS.has(cleaned)) uncertainSet.add(cleaned);
    }
  }
  if (!name || name.includes("?")) uncertainSet.add("name");
  if (quantity === null) uncertainSet.add("quantity");
  if (costPrice === null && sellingPrice === null) {
    uncertainSet.add("costPrice");
    uncertainSet.add("sellingPrice");
  }
  if (quantity !== null && costPrice !== null && lineTotal !== null && quantity > 0 && costPrice > 0 && lineTotal > 0) {
    const expected = quantity * costPrice;
    const diffRatio = Math.abs(expected - lineTotal) / Math.max(expected, lineTotal);
    if (diffRatio > 0.08) {
      uncertainSet.add("math_mismatch");
    }
  }
  const rawConf = cleanText(raw.confidence, 16).toLowerCase();
  let confidence = rawConf === "high" || rawConf === "medium" || rawConf === "low" ? rawConf : "medium";
  if (uncertainSet.has("name") || uncertainSet.has("math_mismatch")) {
    confidence = "low";
  } else if (quantity === null || costPrice === null && sellingPrice === null) {
    if (confidence === "high") confidence = "medium";
  }
  return {
    tempId,
    businessId,
    name,
    quantity,
    unit,
    costPrice,
    sellingPrice,
    lineTotal,
    category,
    sku,
    confidence,
    uncertainFields: Array.from(uncertainSet),
    rawLine: rawLine || void 0,
    note: note || void 0,
    sourcePageIndex,
    sourceLabel: cleanText(sourceLabel, 80) || `Page ${sourcePageIndex + 1}`,
    mergeAction: "create",
    userConfirmedMerge: false,
    userConfirmedUncertain: false,
    deleted: false
  };
}

// shared/gpsGatewayEngine.ts
var SUPPORTED_GPS_ADAPTERS = [
  {
    key: "teltonika_json",
    label: "Teltonika (Codec8 JSON / FMB Webhook)",
    protocolNote: "Teltonika FMB/FMC JSON webhook push with IMEI, coordinates, speed, angle & satellites.",
    sampleWebhookPath: "/api/gps/ingest/teltonika_json",
    sampleFields: "imei, lat/latitude, lng/longitude, speed, angle, satellites, accuracy, timestamp, nonce"
  },
  {
    key: "traccar_osmand",
    label: "Traccar / OsmAnd JSON Gateway",
    protocolNote: "Traccar server forwarding or OsmAnd JSON webhook payloads (lat, lon, speed, bearing, valid).",
    sampleWebhookPath: "/api/gps/ingest/traccar_osmand",
    sampleFields: "deviceId/uniqueId, lat, lon, speed, bearing, accuracy, valid, batt, fixTime"
  },
  {
    key: "queclink_json",
    label: "Queclink (GV Series JSON Webhook)",
    protocolNote: "Queclink gateway JSON telemetry push with IMEI, coordinates, azimuth & battery.",
    sampleWebhookPath: "/api/gps/ingest/queclink_json",
    sampleFields: "imei, lat, lon, speed, azimuth, gpsAccuracy, batteryPct, sendTime"
  },
  {
    key: "concox_json",
    label: "Concox / Jimi (GT/VL Series JSON)",
    protocolNote: "Concox/Jimi gateway JSON payload with IMEI, gpsFixed, coordinates, course & voltage.",
    sampleWebhookPath: "/api/gps/ingest/concox_json",
    sampleFields: "imei, latitude, longitude, speed, course, gpsFixed, accuracy, battery, timestamp"
  },
  {
    key: "custom_fleet_webhook",
    label: "Generic Fleet / REST Webhook",
    protocolNote: "Standard NEXORA MAX REST JSON telemetry webhook for fleet ERPs and custom GPS servers.",
    sampleWebhookPath: "/api/gps/ingest/custom_fleet_webhook",
    sampleFields: "deviceId, lat, lng, speedKmh, headingDeg, accuracyMeters, batteryPct, timestampUtc, nonce"
  },
  {
    key: "satellite_iot_iridium",
    label: "Satellite IoT \u2014 Iridium SBD / Certus",
    protocolNote: "Off-grid marine, cross-border & remote corridor satellite burst telemetry (IMEI, MOMSN, GNSS fix).",
    sampleWebhookPath: "/api/gps/ingest/satellite_iot_iridium",
    sampleFields: "imei, momsn, lat/iridium_latitude, lng/iridium_longitude, altitude, gnssConstellation, satellites, transmit_time"
  },
  {
    key: "satellite_iot_orbcomm",
    label: "Satellite IoT \u2014 Orbcomm OGx / IsatData Pro",
    protocolNote: "Orbcomm satellite M2M/trailer container tracking gateway JSON payloads.",
    sampleWebhookPath: "/api/gps/ingest/satellite_iot_orbcomm",
    sampleFields: "mobileId/SIN, lat, lon, speed, heading, alt, gnss, messageUtc"
  },
  {
    key: "satellite_iot_swarm",
    label: "Satellite IoT \u2014 Swarm / LEO Low-Power",
    protocolNote: "Swarm Space LEO satellite webhook packet for remote cargo & agricultural asset telemetry.",
    sampleWebhookPath: "/api/gps/ingest/satellite_iot_swarm",
    sampleFields: "deviceId, packetId, lat, lng, alt, hdop, satellites, rxTime"
  }
];
var SATELLITE_DATA_PROVIDERS = [
  {
    id: "multi_gnss_constellations",
    name: "Multi-GNSS Positioning (GPS / Galileo / GLONASS / BeiDou)",
    category: "gnss_positioning",
    constellationsOrNetwork: "GPS + Galileo + GLONASS + BeiDou",
    status: "active_builtin",
    summary: "Automatically records receiver constellation, visible satellite count, HDOP dilution & altitude from hardware/driver receivers.",
    docsNote: "Included in /api/gps/ingest/* and device registration."
  },
  {
    id: "google_maps_satellite_layer",
    name: "High-Resolution Satellite & Hybrid Map Layer",
    category: "satellite_imagery",
    constellationsOrNetwork: "Google Maps Satellite / Hybrid",
    status: "active_builtin",
    summary: "Interactive Roadmap, Satellite, and Hybrid imagery toggle directly inside the live map viewer.",
    docsNote: "Powered by Google Maps JavaScript API when Maps key is configured."
  },
  {
    id: "iridium_satellite_iot",
    name: "Iridium SBD / Certus Satellite IoT",
    category: "satellite_iot",
    constellationsOrNetwork: "Iridium LEO Mesh",
    status: "webhook_ready",
    adapterKey: "satellite_iot_iridium",
    summary: "Authenticated REST/HMAC ingest endpoint for remote areas without cellular coverage.",
    docsNote: "Configure Iridium CloudConnect / RockBLOCK webhook to /api/gps/ingest/satellite_iot_iridium."
  },
  {
    id: "orbcomm_satellite_iot",
    name: "Orbcomm Satellite Cold-Chain & Container IoT",
    category: "satellite_iot",
    constellationsOrNetwork: "Orbcomm OGx / IDP",
    status: "webhook_ready",
    adapterKey: "satellite_iot_orbcomm",
    summary: "Authenticated ingest endpoint for refrigerated containers, rail & cross-border trailers.",
    docsNote: "Forward Orbcomm JSON packets to /api/gps/ingest/satellite_iot_orbcomm."
  },
  {
    id: "swarm_leo_iot",
    name: "Swarm Space LEO Satellite Webhook",
    category: "satellite_iot",
    constellationsOrNetwork: "Swarm LEO VHF Mesh",
    status: "webhook_ready",
    adapterKey: "satellite_iot_swarm",
    summary: "Ultra-low-power satellite webhook gateway for remote logistics and agri-supply chain routes.",
    docsNote: "Point Swarm Hive webhook to /api/gps/ingest/satellite_iot_swarm."
  },
  {
    id: "copernicus_sentinel_imagery",
    name: "Copernicus Sentinel-2 / Sentinel Hub Earth Observation",
    category: "satellite_imagery",
    constellationsOrNetwork: "ESA Copernicus WMTS/STAC",
    status: "requires_credentials",
    summary: "Extensible provider adapter slot for corridor weather, flood & port congestion earth observation tiles.",
    docsNote: "Requires operator Sentinel Hub OAuth credentials (not simulated)."
  },
  {
    id: "planet_geospatial",
    name: "Planet Labs / Geospatial Corridor DEM Adapter",
    category: "satellite_geospatial",
    constellationsOrNetwork: "PlanetScope & Elevation DEM",
    status: "requires_credentials",
    summary: "Extensible satellite geospatial data connector for high-frequency corridor verification.",
    docsNote: "Requires operator API subscription credentials (never fabricated)."
  }
];
var MAX_PLAUSIBLE_GROUND_SPEED_KMH = 220;
var MAX_VALID_GPS_ACCURACY_METERS = 250;
var MAX_TELEMETRY_FUTURE_SKEW_MS = 5 * 60 * 1e3;
var MAX_TELEMETRY_REPLAY_AGE_MS = 30 * 60 * 1e3;
function readFiniteNum(val) {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim().length > 0) {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return void 0;
}
function normalizeGnssConstellation(raw) {
  if (typeof raw !== "string") return void 0;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return void 0;
  if (cleaned.includes("multi") || cleaned.includes("+")) return "Multi-GNSS";
  if (cleaned.includes("galileo")) return "Galileo";
  if (cleaned.includes("glonass")) return "GLONASS";
  if (cleaned.includes("beidou") || cleaned.includes("bds")) return "BeiDou";
  if (cleaned.includes("gps") || cleaned.includes("navstar")) return "GPS";
  return "Multi-GNSS";
}
function parseTelemetryTimestampUtc(raw, fallbackNowMs) {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const ms = raw < 1e10 ? raw * 1e3 : raw;
    if (ms > 9466848e5 && ms < 41024448e5) {
      return { timestampUtc: new Date(ms).toISOString(), parsedMs: ms, valid: true };
    }
    return { timestampUtc: new Date(fallbackNowMs).toISOString(), parsedMs: fallbackNowMs, valid: false };
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    const trimmed = raw.trim();
    if (/^\d{10,13}$/.test(trimmed)) {
      return parseTelemetryTimestampUtc(Number(trimmed), fallbackNowMs);
    }
    const ms = Date.parse(trimmed);
    if (!Number.isNaN(ms)) {
      return { timestampUtc: new Date(ms).toISOString(), parsedMs: ms, valid: true };
    }
    return { timestampUtc: new Date(fallbackNowMs).toISOString(), parsedMs: fallbackNowMs, valid: false };
  }
  return { timestampUtc: new Date(fallbackNowMs).toISOString(), parsedMs: fallbackNowMs, valid: true };
}
function isValidGpsCoordinates(lat, lng) {
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 1e-4 && Math.abs(lng) < 1e-4) return false;
  return true;
}
function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => deg * Math.PI / 180;
  const r = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return Math.round(r * c * 1e3) / 1e3;
}
function pointToSegmentDistanceMeters(pLat, pLng, aLat, aLng, bLat, bLng) {
  const meanLatRad = (aLat + bLat) / 2 * Math.PI / 180;
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.max(0.1, Math.cos(meanLatRad));
  const ax = (aLng - pLng) * metersPerDegLng;
  const ay = (aLat - pLat) * metersPerDegLat;
  const bx = (bLng - pLng) * metersPerDegLng;
  const by = (bLat - pLat) * metersPerDegLat;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-4) {
    return Math.round(Math.hypot(ax, ay));
  }
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
  const closestX = ax + t * dx;
  const closestY = ay + t * dy;
  return Math.round(Math.hypot(closestX, closestY));
}
function evaluateGeofenceAndDeviation(params) {
  if (!isValidGpsCoordinates(params.lat, params.lng)) {
    return { insideGeofenceIds: [], alerts: [] };
  }
  const ts = params.timestampUtc || (/* @__PURE__ */ new Date()).toISOString();
  const insideGeofenceIds = [];
  const alerts = [];
  for (const fence of params.geofences) {
    if (!fence.active) continue;
    const distMeters = Math.round(
      haversineDistanceKm(params.lat, params.lng, fence.centerLat, fence.centerLng) * 1e3
    );
    const inside = distMeters <= Math.max(25, fence.radiusMeters);
    const wasInside = params.previouslyInsideIds ? params.previouslyInsideIds.has(fence.id) : false;
    if (inside) {
      insideGeofenceIds.push(fence.id);
      if (fence.alertOnEntry && (!params.previouslyInsideIds || !wasInside)) {
        alerts.push({
          geofenceId: fence.id,
          geofenceName: fence.name,
          entityId: params.entityId,
          eventType: "geofence_entry",
          severity: "medium",
          message: `Entered geofence zone "${fence.name}" (${distMeters} m from center).`,
          distanceMeters: distMeters,
          timestampUtc: ts
        });
      }
    } else if (fence.alertOnExit && wasInside) {
      alerts.push({
        geofenceId: fence.id,
        geofenceName: fence.name,
        entityId: params.entityId,
        eventType: "geofence_exit",
        severity: "medium",
        message: `Exited geofence boundary "${fence.name}" (${(distMeters / 1e3).toFixed(2)} km from center, limit ${(fence.radiusMeters / 1e3).toFixed(2)} km).`,
        distanceMeters: distMeters,
        timestampUtc: ts
      });
    }
    if (typeof fence.corridorOriginLat === "number" && typeof fence.corridorOriginLng === "number" && typeof fence.corridorDestLat === "number" && typeof fence.corridorDestLng === "number" && isValidGpsCoordinates(fence.corridorOriginLat, fence.corridorOriginLng) && isValidGpsCoordinates(fence.corridorDestLat, fence.corridorDestLng)) {
      const devMeters = pointToSegmentDistanceMeters(
        params.lat,
        params.lng,
        fence.corridorOriginLat,
        fence.corridorOriginLng,
        fence.corridorDestLat,
        fence.corridorDestLng
      );
      const limitMeters = Math.max(100, fence.maxRouteDeviationMeters ?? fence.radiusMeters ?? 5e3);
      if (devMeters > limitMeters) {
        alerts.push({
          geofenceId: fence.id,
          geofenceName: fence.name,
          entityId: params.entityId,
          eventType: "route_deviation",
          severity: "high",
          message: `Off-corridor deviation detected (${(devMeters / 1e3).toFixed(2)} km from "${fence.name}", limit ${(limitMeters / 1e3).toFixed(2)} km).`,
          distanceMeters: devMeters,
          timestampUtc: ts
        });
      }
    }
  }
  return { insideGeofenceIds, alerts };
}
function validateTelemetryTimestampSkew(params) {
  const parsed = Date.parse(params.timestampUtc);
  if (Number.isNaN(parsed)) {
    return { ok: false, reason: "TIMESTAMP_INVALID" };
  }
  const nowMs = params.nowMs ?? Date.now();
  const maxFuture = params.maxFutureSkewMs ?? MAX_TELEMETRY_FUTURE_SKEW_MS;
  const maxPast = params.maxPastAgeMs ?? MAX_TELEMETRY_REPLAY_AGE_MS;
  if (parsed - nowMs > maxFuture) {
    return { ok: false, reason: "TIMESTAMP_FUTURE_SKEW" };
  }
  if (nowMs - parsed > maxPast) {
    return { ok: false, reason: "TIMESTAMP_TOO_OLD" };
  }
  return { ok: true };
}
function detectGpsSpoofingAnomaly(params) {
  if (typeof params.reportedSpeedKmh === "number" && Number.isFinite(params.reportedSpeedKmh) && params.reportedSpeedKmh > MAX_PLAUSIBLE_GROUND_SPEED_KMH) {
    return {
      anomalous: true,
      reason: "REPORTED_SPEED_EXCEEDED",
      impliedSpeedKmh: Math.round(params.reportedSpeedKmh * 10) / 10
    };
  }
  if (typeof params.prevLat === "number" && typeof params.prevLng === "number" && params.prevTimestampUtc && isValidGpsCoordinates(params.prevLat, params.prevLng) && isValidGpsCoordinates(params.nextLat, params.nextLng)) {
    const prevMs = Date.parse(params.prevTimestampUtc);
    const nextMs = Date.parse(params.nextTimestampUtc);
    if (!Number.isNaN(prevMs) && !Number.isNaN(nextMs) && nextMs > prevMs) {
      const distanceKm = haversineDistanceKm(
        params.prevLat,
        params.prevLng,
        params.nextLat,
        params.nextLng
      );
      const elapsedHours = Math.max((nextMs - prevMs) / 36e5, 1 / 3600);
      const impliedSpeedKmh = Math.round(distanceKm / elapsedHours * 10) / 10;
      if (distanceKm > 2 && impliedSpeedKmh > MAX_PLAUSIBLE_GROUND_SPEED_KMH) {
        return {
          anomalous: true,
          reason: "IMPOSSIBLE_SPEED_JUMP",
          impliedSpeedKmh,
          distanceJumpKm: distanceKm
        };
      }
      return { anomalous: false, impliedSpeedKmh, distanceJumpKm: distanceKm };
    }
  }
  return { anomalous: false };
}
function normalizeHardwareTelemetryPayload(adapter, rawBody, nowMs = Date.now()) {
  if (!rawBody || typeof rawBody !== "object") {
    return { ok: false, error: "Invalid telemetry JSON object." };
  }
  let deviceExternalId = "";
  let latNum;
  let lngNum;
  let speedKmh;
  let headingDeg;
  let accuracyMeters;
  let batteryPct;
  let gnssConstellation = normalizeGnssConstellation(
    rawBody.gnssConstellation ?? rawBody.gnss ?? rawBody.constellation
  );
  let satellitesCount = readFiniteNum(
    rawBody.satellites ?? rawBody.satellitesCount ?? rawBody.sat ?? rawBody.sats
  );
  let hdopNum = readFiniteNum(rawBody.hdop);
  let altitudeMeters = readFiniteNum(
    rawBody.altitudeMeters ?? rawBody.altitude ?? rawBody.alt
  );
  let rawTs;
  let explicitInvalidFix = false;
  const nonceRaw = typeof rawBody.nonce === "string" ? rawBody.nonce : typeof rawBody.msgId === "string" ? rawBody.msgId : typeof rawBody.momsn === "string" || typeof rawBody.momsn === "number" ? String(rawBody.momsn) : typeof rawBody.packetId === "string" || typeof rawBody.packetId === "number" ? String(rawBody.packetId) : typeof rawBody.sequence === "string" || typeof rawBody.sequence === "number" ? String(rawBody.sequence) : void 0;
  switch (adapter) {
    case "teltonika_json": {
      deviceExternalId = String(rawBody.imei ?? rawBody.deviceId ?? rawBody.id ?? "").trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude);
      lngNum = readFiniteNum(rawBody.lng ?? rawBody.lon ?? rawBody.longitude);
      speedKmh = readFiniteNum(rawBody.speed ?? rawBody.spd ?? rawBody.speedKmh);
      headingDeg = readFiniteNum(rawBody.angle ?? rawBody.heading ?? rawBody.headingDeg);
      if (typeof satellitesCount === "number" && satellitesCount <= 0) explicitInvalidFix = true;
      accuracyMeters = readFiniteNum(rawBody.accuracy ?? rawBody.accuracyMeters);
      if (accuracyMeters === void 0 && typeof hdopNum === "number") {
        accuracyMeters = Math.round(hdopNum * 5);
      }
      batteryPct = readFiniteNum(rawBody.battery ?? rawBody.batteryPct);
      gnssConstellation = gnssConstellation || "Multi-GNSS";
      rawTs = rawBody.timestamp ?? rawBody.timestampUtc ?? rawBody.ts;
      break;
    }
    case "traccar_osmand": {
      deviceExternalId = String(
        rawBody.uniqueId ?? rawBody.deviceId ?? rawBody.id ?? rawBody.imei ?? ""
      ).trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude);
      lngNum = readFiniteNum(rawBody.lon ?? rawBody.lng ?? rawBody.longitude);
      const rawSpeed = readFiniteNum(rawBody.speed ?? rawBody.speedKmh);
      if (typeof rawSpeed === "number") {
        speedKmh = rawBody.speedUnit === "knots" ? Math.round(rawSpeed * 1.852 * 10) / 10 : rawSpeed;
      }
      headingDeg = readFiniteNum(rawBody.bearing ?? rawBody.heading ?? rawBody.course);
      accuracyMeters = readFiniteNum(rawBody.accuracy ?? rawBody.accuracyMeters);
      batteryPct = readFiniteNum(rawBody.batt ?? rawBody.battery ?? rawBody.batteryPct);
      if (rawBody.valid === false || rawBody.valid === "false" || rawBody.valid === 0) {
        explicitInvalidFix = true;
      }
      gnssConstellation = gnssConstellation || "GPS";
      rawTs = rawBody.fixTime ?? rawBody.timestamp ?? rawBody.deviceTime ?? rawBody.timestampUtc;
      break;
    }
    case "queclink_json": {
      deviceExternalId = String(rawBody.imei ?? rawBody.uniqueId ?? rawBody.deviceId ?? "").trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude);
      lngNum = readFiniteNum(rawBody.lon ?? rawBody.lng ?? rawBody.longitude);
      speedKmh = readFiniteNum(rawBody.speed ?? rawBody.speedKmh);
      headingDeg = readFiniteNum(rawBody.azimuth ?? rawBody.heading ?? rawBody.course);
      accuracyMeters = readFiniteNum(rawBody.gpsAccuracy ?? rawBody.accuracy);
      batteryPct = readFiniteNum(rawBody.batteryPct ?? rawBody.bat ?? rawBody.battery);
      if (rawBody.gpsValid === false || rawBody.fixStatus === 0) {
        explicitInvalidFix = true;
      }
      gnssConstellation = gnssConstellation || "Multi-GNSS";
      rawTs = rawBody.sendTime ?? rawBody.utcTime ?? rawBody.timestamp ?? rawBody.timestampUtc;
      break;
    }
    case "concox_json": {
      deviceExternalId = String(rawBody.imei ?? rawBody.deviceId ?? "").trim();
      latNum = readFiniteNum(rawBody.latitude ?? rawBody.lat);
      lngNum = readFiniteNum(rawBody.longitude ?? rawBody.lng ?? rawBody.lon);
      speedKmh = readFiniteNum(rawBody.speed ?? rawBody.speedKmh);
      headingDeg = readFiniteNum(rawBody.course ?? rawBody.heading);
      accuracyMeters = readFiniteNum(rawBody.accuracy ?? rawBody.accuracyMeters);
      batteryPct = readFiniteNum(rawBody.voltagePct ?? rawBody.battery ?? rawBody.batteryPct);
      if (rawBody.gpsFixed === false || rawBody.gpsFixed === 0) {
        explicitInvalidFix = true;
      }
      gnssConstellation = gnssConstellation || "BeiDou";
      rawTs = rawBody.timestamp ?? rawBody.gpsTime ?? rawBody.timestampUtc;
      break;
    }
    case "satellite_iot_iridium": {
      deviceExternalId = String(rawBody.imei ?? rawBody.deviceId ?? rawBody.serial ?? "").trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude ?? rawBody.iridium_latitude);
      lngNum = readFiniteNum(rawBody.lng ?? rawBody.lon ?? rawBody.longitude ?? rawBody.iridium_longitude);
      speedKmh = readFiniteNum(rawBody.speedKmh ?? rawBody.speed);
      headingDeg = readFiniteNum(rawBody.headingDeg ?? rawBody.heading ?? rawBody.course);
      const cepKm = readFiniteNum(rawBody.iridium_cep);
      accuracyMeters = readFiniteNum(rawBody.accuracyMeters ?? rawBody.accuracy) ?? (typeof hdopNum === "number" ? Math.round(hdopNum * 5) : typeof cepKm === "number" ? Math.round(cepKm * 1e3) : void 0);
      batteryPct = readFiniteNum(rawBody.batteryPct ?? rawBody.battery);
      gnssConstellation = gnssConstellation || "Multi-GNSS";
      rawTs = rawBody.transmit_time ?? rawBody.timestampUtc ?? rawBody.timestamp;
      break;
    }
    case "satellite_iot_orbcomm": {
      deviceExternalId = String(
        rawBody.mobileId ?? rawBody.SIN ?? rawBody.imei ?? rawBody.deviceId ?? ""
      ).trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude);
      lngNum = readFiniteNum(rawBody.lon ?? rawBody.lng ?? rawBody.longitude);
      speedKmh = readFiniteNum(rawBody.speed ?? rawBody.speedKmh);
      headingDeg = readFiniteNum(rawBody.heading ?? rawBody.headingDeg);
      accuracyMeters = readFiniteNum(rawBody.accuracyMeters ?? rawBody.accuracy);
      batteryPct = readFiniteNum(rawBody.batteryPct ?? rawBody.battery);
      gnssConstellation = gnssConstellation || "Multi-GNSS";
      rawTs = rawBody.messageUtc ?? rawBody.timestampUtc ?? rawBody.timestamp;
      break;
    }
    case "satellite_iot_swarm": {
      deviceExternalId = String(rawBody.deviceId ?? rawBody.deviceName ?? rawBody.imei ?? "").trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude);
      lngNum = readFiniteNum(rawBody.lng ?? rawBody.lon ?? rawBody.longitude);
      speedKmh = readFiniteNum(rawBody.speedKmh ?? rawBody.speed);
      headingDeg = readFiniteNum(rawBody.headingDeg ?? rawBody.course ?? rawBody.heading);
      accuracyMeters = readFiniteNum(rawBody.accuracyMeters ?? rawBody.accuracy) ?? (typeof hdopNum === "number" ? Math.round(hdopNum * 5) : void 0);
      batteryPct = readFiniteNum(rawBody.batteryPct ?? rawBody.vbatPct ?? rawBody.battery);
      gnssConstellation = gnssConstellation || "Multi-GNSS";
      rawTs = rawBody.rxTime ?? rawBody.timestampUtc ?? rawBody.timestamp;
      break;
    }
    case "custom_fleet_webhook":
    default: {
      deviceExternalId = String(
        rawBody.deviceId ?? rawBody.imei ?? rawBody.hardwareImeiOrSerial ?? rawBody.id ?? ""
      ).trim();
      latNum = readFiniteNum(rawBody.lat ?? rawBody.latitude);
      lngNum = readFiniteNum(rawBody.lng ?? rawBody.lon ?? rawBody.longitude);
      speedKmh = readFiniteNum(rawBody.speedKmh ?? rawBody.speed);
      headingDeg = readFiniteNum(rawBody.headingDeg ?? rawBody.heading ?? rawBody.bearing);
      accuracyMeters = readFiniteNum(rawBody.accuracyMeters ?? rawBody.accuracy);
      batteryPct = readFiniteNum(rawBody.batteryPct ?? rawBody.battery);
      if (rawBody.signalLost === true || rawBody.gpsValid === false) {
        explicitInvalidFix = true;
      }
      rawTs = rawBody.timestampUtc ?? rawBody.timestamp;
      break;
    }
  }
  if (!deviceExternalId || deviceExternalId.length > 80) {
    return { ok: false, error: "Missing or invalid hardware deviceId / IMEI." };
  }
  const tsEval = parseTelemetryTimestampUtc(rawTs, nowMs);
  if (!tsEval.valid) {
    return { ok: false, error: "Invalid telemetry timestamp format." };
  }
  if (typeof headingDeg === "number") {
    headingDeg = (headingDeg % 360 + 360) % 360;
  }
  if (typeof batteryPct === "number") {
    batteryPct = Math.max(0, Math.min(100, Math.round(batteryPct)));
  }
  if (typeof speedKmh === "number") {
    if (speedKmh < 0) speedKmh = 0;
    speedKmh = Math.round(speedKmh * 10) / 10;
  }
  if (typeof satellitesCount === "number") {
    satellitesCount = Math.max(0, Math.min(128, Math.round(satellitesCount)));
  }
  if (typeof hdopNum === "number") {
    hdopNum = Math.max(0, Math.round(hdopNum * 100) / 100);
  }
  if (typeof altitudeMeters === "number") {
    altitudeMeters = Math.round(altitudeMeters * 10) / 10;
  }
  const coordsValid = isValidGpsCoordinates(latNum, lngNum);
  const accuracyPoor = typeof accuracyMeters === "number" && accuracyMeters > MAX_VALID_GPS_ACCURACY_METERS;
  const hasValidFix = coordsValid && !explicitInvalidFix && !accuracyPoor;
  const signalHealth = hasValidFix ? "live" : "gps_signal_lost";
  let operationalStatus = "gps_signal_lost";
  if (hasValidFix) {
    operationalStatus = typeof speedKmh === "number" && speedKmh >= 3 ? "moving" : "stopped";
  }
  return {
    ok: true,
    packet: {
      deviceExternalId,
      adapter,
      lat: coordsValid ? Number(latNum.toFixed(6)) : null,
      lng: coordsValid ? Number(lngNum.toFixed(6)) : null,
      hasValidFix,
      ...speedKmh !== void 0 ? { speedKmh } : {},
      ...headingDeg !== void 0 ? { headingDeg: Math.round(headingDeg) } : {},
      ...accuracyMeters !== void 0 ? { accuracyMeters: Math.round(accuracyMeters) } : {},
      ...batteryPct !== void 0 ? { batteryPct } : {},
      ...gnssConstellation ? { gnssConstellation } : {},
      ...satellitesCount !== void 0 ? { satellitesCount } : {},
      ...hdopNum !== void 0 ? { hdop: hdopNum } : {},
      ...altitudeMeters !== void 0 ? { altitudeMeters } : {},
      timestampUtc: tsEval.timestampUtc,
      ...nonceRaw ? { nonce: nonceRaw.slice(0, 120) } : {},
      signalHealth,
      operationalStatus,
      ...!hasValidFix ? {
        rejectionReason: explicitInvalidFix ? "DEVICE_REPORTED_NO_FIX" : accuracyPoor ? "POOR_GPS_ACCURACY" : "MISSING_COORDINATES"
      } : {}
    }
  };
}

// api/_securityMiddleware.ts
import crypto from "node:crypto";
import { z } from "zod";
function timingSafeSecretEqual(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string") return false;
  if (expected.length === 0) return false;
  const a = crypto.createHash("sha256").update(provided, "utf8").digest();
  const b = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}
function securityHeadersMiddleware(req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "geolocation=(self), camera=(self), microphone=(self)");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
  res.removeHeader("X-Powered-By");
  if (req.path.startsWith("/api/")) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
  }
  next();
}
function extractClientIp(req) {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim().slice(0, 64);
  }
  if (Array.isArray(xff) && xff[0]) {
    return xff[0].split(",")[0].trim().slice(0, 64);
  }
  return (req.socket?.remoteAddress || "unknown").slice(0, 64);
}
var SlidingWindowRateLimiter = class {
  constructor(options) {
    this.buckets = /* @__PURE__ */ new Map();
    this.lastPruneAt = 0;
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
    this.prefix = options.prefix;
  }
  check(key, nowMs = Date.now()) {
    const bucketKey = `${this.prefix}:${key}`;
    const cutoff = nowMs - this.windowMs;
    if (nowMs - this.lastPruneAt > Math.max(this.windowMs, 3e4)) {
      this.prune(cutoff);
      this.lastPruneAt = nowMs;
    }
    const existing = this.buckets.get(bucketKey);
    const active = existing ? existing.timestamps.filter((ts) => ts > cutoff) : [];
    if (active.length >= this.maxRequests) {
      const oldest = active[0] ?? nowMs;
      const retryAfterMs = Math.max(1e3, this.windowMs - (nowMs - oldest));
      this.buckets.set(bucketKey, { timestamps: active });
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1e3),
        limit: this.maxRequests
      };
    }
    active.push(nowMs);
    this.buckets.set(bucketKey, { timestamps: active });
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterSec: 0,
      limit: this.maxRequests
    };
  }
  middleware() {
    return (req, res, next) => {
      const ip = extractClientIp(req);
      const authHeader = req.headers.authorization || "";
      const tokenHash = authHeader.startsWith("Bearer ") ? crypto.createHash("sha256").update(authHeader.slice(7, 64)).digest("hex").slice(0, 12) : "anon";
      const result = this.check(`${ip}:${tokenHash}`);
      res.setHeader("X-RateLimit-Limit", String(result.limit));
      res.setHeader("X-RateLimit-Remaining", String(result.remaining));
      if (!result.allowed) {
        res.setHeader("Retry-After", String(result.retryAfterSec));
        res.status(429).json({
          error: "Too many requests. Please wait a moment before trying again.",
          retryAfterSec: result.retryAfterSec
        });
        return;
      }
      next();
    };
  }
  reset() {
    this.buckets.clear();
  }
  prune(cutoff) {
    for (const [k, bucket] of this.buckets.entries()) {
      const kept = bucket.timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        this.buckets.delete(k);
      } else {
        bucket.timestamps = kept;
      }
    }
  }
};
var IdempotencyGuard = class {
  constructor(ttlMs = 6e4) {
    this.cache = /* @__PURE__ */ new Map();
    this.ttlMs = ttlMs;
  }
  checkAndMark(scope, key, nowMs = Date.now()) {
    if (!key || !key.trim()) return true;
    const normalized = key.trim().slice(0, 160);
    if (!/^[a-zA-Z0-9_.:-]{4,160}$/.test(normalized)) {
      return false;
    }
    for (const [k, exp] of this.cache.entries()) {
      if (exp <= nowMs) this.cache.delete(k);
    }
    const composite = `${scope}:${normalized}`;
    const existingExp = this.cache.get(composite);
    if (existingExp && existingExp > nowMs) {
      return false;
    }
    this.cache.set(composite, nowMs + this.ttlMs);
    return true;
  }
  middleware(scope) {
    return (req, res, next) => {
      const rawKey = req.header("x-idempotency-key");
      if (!rawKey) {
        next();
        return;
      }
      if (!this.checkAndMark(scope, rawKey)) {
        res.status(409).json({
          error: "Duplicate request suppressed. This action was already submitted.",
          duplicate: true
        });
        return;
      }
      next();
    };
  }
  reset() {
    this.cache.clear();
  }
};
var businessSnapshotSchema = z.object({
  businessId: z.string().trim().min(1).max(128).optional(),
  businessName: z.string().trim().min(1).max(160),
  industry: z.string().max(100).optional(),
  country: z.string().max(100).optional(),
  currency: z.string().max(12).optional(),
  timezone: z.string().max(64).optional(),
  dateRangeLabel: z.string().max(120).optional()
}).passthrough();
var analyzeRequestSchema = z.object({
  businessId: z.string().trim().min(1).max(128).optional(),
  reportType: z.string().max(64).optional(),
  language: z.string().max(16).optional(),
  prompt: z.string().max(1e3).optional(),
  businessContext: businessSnapshotSchema
});
var dailySummaryRequestSchema = z.object({
  businessId: z.string().trim().min(1).max(128).optional(),
  language: z.string().max(16).optional(),
  todayDate: z.string().max(32).optional(),
  focusArea: z.enum(["all", "cashflow", "inventory", "operations"]).optional(),
  businessContext: businessSnapshotSchema
});
var communityAiRequestSchema = z.object({
  action: z.enum([
    "ask",
    "growth_strategy",
    "solve_challenge",
    "business_ideas",
    "summarize_feed",
    "draft_post",
    "partnership_pitch",
    "qa_advice"
  ]).optional(),
  language: z.string().max(16).optional(),
  category: z.string().max(100).optional(),
  country: z.string().max(100).optional(),
  prompt: z.string().max(1500).optional(),
  contextText: z.string().max(1e4).optional()
});
var aiChatRequestSchema = z.object({
  businessId: z.string().trim().min(1).max(128).optional(),
  message: z.string().trim().min(1).max(2e3),
  language: z.string().max(16).optional(),
  stream: z.boolean().optional(),
  history: z.array(
    z.object({
      role: z.enum(["user", "assistant"]),
      text: z.string().max(8e3)
    })
  ).max(20).optional(),
  businessContext: z.record(z.string(), z.unknown()).optional()
});
var generateDailyRequestSchema = z.object({
  language: z.string().max(16).optional(),
  metrics: z.object({
    businessId: z.string().trim().min(1).max(128),
    businessName: z.string().trim().min(1).max(160),
    ownerId: z.string().trim().min(1).max(128)
  }).passthrough()
});
var smartAlertAdviseSchema = z.object({
  businessId: z.string().trim().min(1).max(128),
  businessName: z.string().trim().min(1).max(160),
  ownerId: z.string().trim().min(1).max(128),
  language: z.string().max(16).optional(),
  currency: z.string().max(12).optional(),
  focusAlert: z.object({
    id: z.string().max(260),
    category: z.string().max(64),
    severity: z.enum(["critical", "warning", "upcoming", "info", "success"]),
    title: z.string().max(220),
    message: z.string().max(700),
    metricValue: z.number().finite().optional(),
    dueDate: z.string().max(32).optional()
  }).optional(),
  snapshot: z.record(z.string(), z.unknown())
});
var weeklyReportAnalyzeSchema = z.object({
  businessId: z.string().trim().min(1).max(128),
  language: z.string().max(16).optional(),
  report: z.object({
    weekStartDate: z.string().trim().min(8).max(20),
    weekEndDate: z.string().trim().min(8).max(20),
    businessName: z.string().trim().min(1).max(160),
    currency: z.string().max(12).optional(),
    totalSales: z.number().finite(),
    salesCount: z.number().finite(),
    totalExpenses: z.number().finite(),
    netProfit: z.number().finite()
  }).passthrough()
});
var pushTokenObjectSchema = z.object({
  id: z.string().max(160).optional(),
  token: z.string().trim().min(10).max(512)
});
var sendPushRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(1e3),
  route: z.string().max(300).optional(),
  category: z.string().max(64).optional(),
  businessId: z.string().max(128).optional(),
  notificationId: z.string().max(260).optional(),
  isTest: z.boolean().optional(),
  tokens: z.array(z.union([z.string().trim().min(10).max(512), pushTokenObjectSchema])).max(100).optional()
});
var messagingNotifyRequestSchema = z.object({
  eventType: z.enum(["direct_message", "group_message", "group_invite"]),
  targetId: z.string().trim().min(1).max(180),
  messageId: z.string().trim().min(1).max(180),
  messageType: z.enum(["text", "image", "document", "voice", "video"]).optional(),
  text: z.string().max(500).optional(),
  mediaName: z.string().max(220).optional(),
  groupName: z.string().max(120).optional(),
  senderName: z.string().trim().min(1).max(120),
  recipientUid: z.string().trim().min(1).max(128).optional(),
  targetUids: z.array(z.string().trim().min(1).max(128)).max(50).optional(),
  language: z.string().max(16).optional()
});
var securityEvaluateRequestSchema = z.object({
  ownerId: z.string().trim().min(1).max(128).optional(),
  businessId: z.string().trim().min(1).max(128).optional(),
  products: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
  sales: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
  stockMovements: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
  financialTransactions: z.array(z.record(z.string(), z.unknown())).max(500).optional()
});
var securityValidateActionRequestSchema = z.object({
  role: z.enum(["owner", "manager", "cashier", "inventory_clerk", "driver", "auditor"]).optional(),
  permissions: z.object({
    adjust_stock: z.boolean().optional(),
    void_sale: z.boolean().optional(),
    issue_refund: z.boolean().optional(),
    edit_price: z.boolean().optional(),
    resolve_alert: z.boolean().optional(),
    manage_access: z.boolean().optional(),
    view_audit_logs: z.boolean().optional(),
    track_delivery: z.boolean().optional()
  }).optional(),
  requireApprovalForHighRisk: z.boolean().optional(),
  action: z.enum([
    "adjust_stock",
    "void_sale",
    "issue_refund",
    "edit_price",
    "resolve_alert",
    "manage_access",
    "view_audit_logs",
    "track_delivery"
  ]).optional(),
  reason: z.string().max(400).optional(),
  amount: z.number().finite().optional(),
  quantityChange: z.number().finite().optional()
});
var adminUserStatusSchema = z.object({
  accountStatus: z.enum(["active", "suspended"])
});
var logisticsRouteRequestSchema = z.object({
  waypoints: z.array(
    z.object({
      lat: z.number().finite().min(-90).max(90),
      lng: z.number().finite().min(-180).max(180)
    })
  ).min(2).max(10)
});
var trackingCodeIssueRequestSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/, "Invalid businessId format")
});
var gpsAdapterEnum = z.enum([
  "teltonika_json",
  "traccar_osmand",
  "queclink_json",
  "concox_json",
  "custom_fleet_webhook",
  "satellite_iot_iridium",
  "satellite_iot_orbcomm",
  "satellite_iot_swarm"
]);
var gpsProviderCreateSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  name: z.string().trim().min(2).max(120),
  adapter: gpsAdapterEnum,
  authMode: z.enum(["bearer_token", "hmac_sha256"]).default("bearer_token"),
  apiEndpoint: z.string().trim().max(300).optional()
});
var gpsDeviceRegisterSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  providerId: z.string().trim().max(128).optional(),
  adapter: gpsAdapterEnum,
  deviceName: z.string().trim().min(2).max(120),
  hardwareImeiOrSerial: z.string().trim().min(2).max(80).regex(/^[a-zA-Z0-9_.:-]+$/),
  assignedVehicleId: z.string().trim().max(128).optional(),
  assignedVehicleReg: z.string().trim().max(40).optional()
});
var gpsDeviceAssignSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  vehicleId: z.string().trim().min(1).max(128),
  vehicleReg: z.string().trim().min(1).max(40)
});
var gpsDeviceDisconnectSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  reason: z.string().trim().max(240).optional()
});
var geofenceCreateSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  name: z.string().trim().min(2).max(120),
  centerLat: z.number().finite().min(-90).max(90),
  centerLng: z.number().finite().min(-180).max(180),
  radiusMeters: z.number().finite().min(50).max(1e5),
  alertOnEntry: z.boolean().default(true),
  alertOnExit: z.boolean().default(true),
  corridorOriginLat: z.number().finite().min(-90).max(90).optional(),
  corridorOriginLng: z.number().finite().min(-180).max(180).optional(),
  corridorDestLat: z.number().finite().min(-90).max(90).optional(),
  corridorDestLng: z.number().finite().min(-180).max(180).optional(),
  maxRouteDeviationMeters: z.number().finite().min(100).max(1e5).optional()
});
var logisticsAiIntelligenceSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  reportType: z.enum([
    "route_analysis",
    "eta_analysis",
    "unusual_movement",
    "shipment_status",
    "vehicle_activity",
    "delivery_performance"
  ]),
  language: z.string().max(16).optional(),
  trackingCode: z.string().trim().max(64).optional(),
  vehicleId: z.string().trim().max(128).optional()
});
var trackingShareTokenCreateSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  shipmentId: z.string().trim().min(1).max(128),
  trackingCode: z.string().trim().min(2).max(64),
  ttlHours: z.number().finite().min(1).max(720).optional(),
  subjectType: z.enum(["recipient", "share_link"]).default("share_link")
});
var trackingAccessCheckSchema = z.object({
  trackingCode: z.string().trim().min(2).max(64),
  token: z.string().trim().max(256).optional()
});
var trackingRevokeSchema = z.object({
  businessId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]{1,128}$/),
  shipmentId: z.string().trim().min(1).max(128),
  trackingCode: z.string().trim().min(2).max(64),
  permissionId: z.string().trim().max(260).optional(),
  inviteId: z.string().trim().max(260).optional(),
  revokeDriverConsent: z.boolean().optional(),
  reason: z.string().trim().max(240).optional()
});
var driverHeartbeatSchema = z.object({
  businessId: z.string().trim().min(1).max(128),
  shipmentId: z.string().trim().max(128).optional(),
  vehicleId: z.string().trim().max(128).optional(),
  tripId: z.string().trim().max(128).optional(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  speedKmh: z.number().finite().min(0).max(400).optional(),
  headingDeg: z.number().finite().min(0).max(360).optional(),
  accuracyMeters: z.number().finite().min(0).max(5e4).optional(),
  batteryPct: z.number().finite().min(0).max(100).optional(),
  gpsConsentGranted: z.boolean(),
  timestampUtc: z.string().trim().max(40).optional()
});
function isPrivateOrBlockedHost(hostname) {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host === "router.project-osrm.org" || host === "metadata.google.internal" || host.endsWith(".internal") || host.endsWith(".local")) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 0 || a === 10 || a === 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127) {
      return true;
    }
  }
  if (host === "::1" || host === "::" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) {
    return true;
  }
  return false;
}
function sanitizeServerRoutingUrl(raw, allowLocalDev = process.env.NODE_ENV !== "production") {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^["']|["']$/g, "").replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const hostname = parsed.hostname.toLowerCase();
    if (allowLocalDev && parsed.protocol === "http:" && (hostname === "localhost" || hostname === "127.0.0.1")) {
      return trimmed;
    }
    if (parsed.protocol !== "https:") {
      return null;
    }
    if (hostname === "localhost" || isPrivateOrBlockedHost(hostname)) {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

// api/_trackingRoutes.ts
import crypto2 from "node:crypto";

// shared/nexoraTrackEngine.ts
var DEFAULT_GPS_STALE_THRESHOLD_SEC = 300;
function evaluateGpsSignal(params) {
  if (!params.gpsConsentGranted) {
    return { isLive: false, ageSeconds: null, reason: "no_consent" };
  }
  if (!params.liveGpsEnabled) {
    return { isLive: false, ageSeconds: null, reason: "disabled" };
  }
  if (!params.hasCurrentCoords || !params.lastGpsUpdateAt) {
    return { isLive: false, ageSeconds: null, reason: "missing" };
  }
  const tsMs = Date.parse(params.lastGpsUpdateAt);
  if (Number.isNaN(tsMs)) {
    return { isLive: false, ageSeconds: null, reason: "missing" };
  }
  const nowMs = params.nowMs ?? Date.now();
  const ageSeconds = Math.max(0, Math.round((nowMs - tsMs) / 1e3));
  const maxSec = params.staleThresholdSec ?? DEFAULT_GPS_STALE_THRESHOLD_SEC;
  if (ageSeconds > maxSec) {
    return { isLive: false, ageSeconds, reason: "stale" };
  }
  return { isLive: true, ageSeconds, reason: "active" };
}

// shared/personalTrackingEngine.ts
var DEFAULT_ACCESS_TOKEN_TTL_HOURS = 168;
function isInviteOrTokenActive(params) {
  if (params.revokedAtIso || params.status === "revoked") {
    return { valid: false, reason: "revoked" };
  }
  if (params.status === "declined") {
    return { valid: false, reason: "declined" };
  }
  if (params.active === false || params.status === "expired") {
    return { valid: false, reason: params.status === "expired" ? "expired" : "inactive" };
  }
  if (params.expiresAtIso) {
    const expMs = Date.parse(params.expiresAtIso);
    const nowMs = params.nowMs ?? Date.now();
    if (Number.isNaN(expMs) || expMs <= nowMs) {
      return { valid: false, reason: "expired" };
    }
  }
  return { valid: true, reason: "active" };
}
function canExposeLiveGpsToViewer(params) {
  const nowMs = params.nowMs ?? Date.now();
  if (params.permission) {
    const permCheck = isInviteOrTokenActive({
      active: params.permission.active,
      expiresAtIso: params.permission.expiresAtIso,
      revokedAtIso: params.permission.revokedAtIso,
      nowMs
    });
    if (!permCheck.valid) {
      return {
        allowed: false,
        reason: permCheck.reason === "expired" ? "expired_token" : "revoked_permission"
      };
    }
    if (!params.permission.consentGranted) {
      return { allowed: false, reason: "no_consent" };
    }
  }
  if (params.isOwner) {
    return params.shipment.gpsConsentGranted ? { allowed: true, reason: "owner" } : { allowed: false, reason: "no_consent" };
  }
  if (params.isLogisticsMember) {
    return params.shipment.gpsConsentGranted ? { allowed: true, reason: "staff" } : { allowed: false, reason: "no_consent" };
  }
  if (params.isAssignedDriver) {
    return params.shipment.gpsConsentGranted ? { allowed: true, reason: "driver" } : { allowed: false, reason: "no_consent" };
  }
  if (params.participant) {
    if (params.participant.status === "revoked" || params.participant.revokedAtIso) {
      return { allowed: false, reason: "revoked_permission" };
    }
    if (params.participant.status === "accepted" && params.participant.canViewLiveGps) {
      return params.shipment.gpsConsentGranted ? { allowed: true, reason: "participant" } : { allowed: false, reason: "no_consent" };
    }
  }
  if (params.verifiedTokenMatches) {
    if (params.invite) {
      const invCheck = isInviteOrTokenActive({
        status: params.invite.status,
        expiresAtIso: params.invite.expiresAtIso,
        nowMs
      });
      if (!invCheck.valid) {
        return {
          allowed: false,
          reason: invCheck.reason === "expired" ? "expired_token" : "revoked_permission"
        };
      }
    }
    if (params.shipment.gpsConsentGranted) {
      return { allowed: true, reason: "valid_token" };
    }
    return { allowed: false, reason: "no_consent" };
  }
  return { allowed: false, reason: "unauthorized_bare_code" };
}

// api/_trackingRoutes.ts
function sha256Hex(raw) {
  return crypto2.createHash("sha256").update(raw, "utf8").digest("hex");
}
function verifyHmacSha256Signature(params) {
  const expected = crypto2.createHmac("sha256", params.secret).update(params.payload, "utf8").digest("hex");
  const cleanProvided = params.providedSignature.replace(/^sha256=/i, "").trim().toLowerCase();
  return timingSafeSecretEqual(expected, cleanProvided);
}
function encodeFsVal(val) {
  if (val === null || val === void 0) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => encodeFsVal(item)) } };
  }
  if (typeof val === "object") {
    const obj = val;
    if ("__serverTimestamp" in obj) {
      return { timestampValue: (/* @__PURE__ */ new Date()).toISOString() };
    }
    const fields = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== void 0) fields[k] = encodeFsVal(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}
function encodeFsFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== void 0) {
      fields[k] = encodeFsVal(v);
    }
  }
  return fields;
}
function registerGlobalTrackingRoutes(app, ctx) {
  const gpsIngestLimiter = new SlidingWindowRateLimiter({
    windowMs: 6e4,
    maxRequests: 120,
    prefix: "gps-ingest"
  });
  const trackingSensitiveLimiter = new SlidingWindowRateLimiter({
    windowMs: 6e4,
    maxRequests: 60,
    prefix: "track-api"
  });
  const replayNonces = /* @__PURE__ */ new Map();
  const lastTelemetryByDeviceId = /* @__PURE__ */ new Map();
  const lastGeofencePresenceByEntity = /* @__PURE__ */ new Map();
  const nowFn = () => ctx.deps?.nowMs ? ctx.deps.nowMs() : Date.now();
  const fetchImpl = ctx.deps?.fetchFn ?? fetch;
  const loadBusinessGeofences = async (businessId, authToken) => {
    if (ctx.deps?.findGeofencesByBusiness) {
      return ctx.deps.findGeofencesByBusiness(businessId);
    }
    if (!authToken) return [];
    try {
      const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: "geofences" }],
            where: {
              compositeFilter: {
                op: "AND",
                filters: [
                  { fieldFilter: { field: { fieldPath: "businessId" }, op: "EQUAL", value: { stringValue: businessId } } },
                  { fieldFilter: { field: { fieldPath: "active" }, op: "EQUAL", value: { booleanValue: true } } }
                ]
              }
            },
            limit: 60
          }
        })
      });
      if (!qRes.ok) return [];
      const rows = await qRes.json().catch(() => []);
      if (!Array.isArray(rows)) return [];
      return rows.filter((r) => r.document?.name).map((r) => {
        const docId = r.document.name.split("/").pop() || "";
        const decoded = ctx.decodeFirestoreFields(r.document.fields);
        return { ...decoded, id: String(decoded.id || docId) };
      });
    } catch {
      return [];
    }
  };
  const pruneReplayNonces = (nowMs) => {
    for (const [key, exp] of replayNonces.entries()) {
      if (exp <= nowMs) replayNonces.delete(key);
    }
  };
  const requireVerifiedCaller = async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      res.status(401).json({ error: "Authentication required." });
      return null;
    }
    const token = authHeader.slice(7).trim();
    const verifyFn = ctx.deps?.verifyToken ?? ctx.verifyFirebaseIdToken;
    const account = await verifyFn(token);
    if (!account) {
      res.status(401).json({ error: "Invalid or expired authentication token." });
      return null;
    }
    if (account.disabled) {
      res.status(403).json({ error: "Account disabled." });
      return null;
    }
    if (!account.emailVerified) {
      res.status(403).json({ error: "Verified email required." });
      return null;
    }
    return { token, account };
  };
  const writeAuditWithAuth = async (params) => {
    const nowIso = new Date(nowFn()).toISOString();
    const logId = `seclog_${Date.now().toString(36)}_${crypto2.randomBytes(4).toString("hex")}`;
    const docData = {
      id: logId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      ...params.actorUid ? { actorUid: params.actorUid } : {},
      eventType: params.eventType,
      severity: params.severity,
      ...params.targetId ? { targetId: params.targetId } : {},
      details: params.details.slice(0, 500),
      timestampUtc: nowIso,
      createdAt: { __serverTimestamp: true }
    };
    await fetchImpl(
      `${ctx.firestoreBase}/documents/security_audit_logs/${encodeURIComponent(logId)}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${params.authToken}`
        },
        body: JSON.stringify({ fields: encodeFsFields(docData) })
      }
    ).catch(() => void 0);
  };
  app.post("/api/gps/providers", trackingSensitiveLimiter.middleware(), async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = gpsProviderCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid GPS provider configuration." });
        return;
      }
      const accessCheck = ctx.deps?.verifyBusinessAccess ? await ctx.deps.verifyBusinessAccess(
        ctx.firestoreBase,
        caller.token,
        caller.account.uid,
        parsed.data.businessId,
        "logistics"
      ) : await ctx.verifyBusinessMemberPermission(
        ctx.firestoreBase,
        caller.token,
        caller.account.uid,
        parsed.data.businessId,
        "logistics",
        fetchImpl
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }
      const providerId = `gprov_${Date.now().toString(36)}_${crypto2.randomBytes(4).toString("hex")}`;
      const rawSecret = `nxp_${crypto2.randomBytes(24).toString("hex")}`;
      const secretHash = sha256Hex(rawSecret);
      const secretPreview = `\u2022\u2022\u2022\u2022${rawSecret.slice(-6)}`;
      const webhookPath = `/api/gps/ingest/${parsed.data.adapter}`;
      const providerDoc = {
        id: providerId,
        businessId: parsed.data.businessId,
        ownerId: accessCheck.ownerId,
        name: parsed.data.name,
        adapter: parsed.data.adapter,
        webhookPath,
        ...parsed.data.apiEndpoint ? { apiEndpoint: parsed.data.apiEndpoint } : {},
        authMode: parsed.data.authMode,
        secretHash,
        secretPreview,
        status: "active",
        createdBy: caller.account.uid,
        createdAt: { __serverTimestamp: true },
        updatedAt: { __serverTimestamp: true }
      };
      const fsRes = await fetchImpl(
        `${ctx.firestoreBase}/documents/gps_providers/${encodeURIComponent(providerId)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${caller.token}`
          },
          body: JSON.stringify({ fields: encodeFsFields(providerDoc) })
        }
      );
      if (!fsRes.ok) {
        res.status(502).json({ error: "Unable to save GPS provider configuration." });
        return;
      }
      res.json({
        provider: {
          ...providerDoc,
          createdAt: new Date(nowFn()).toISOString(),
          updatedAt: new Date(nowFn()).toISOString()
        },
        webhookUrl: webhookPath,
        oneTimeSecret: rawSecret
      });
    } catch (err) {
      console.error("GPS provider create error:", err);
      res.status(500).json({ error: "Unable to register GPS provider." });
    }
  });
  app.post("/api/gps/devices", trackingSensitiveLimiter.middleware(), async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = gpsDeviceRegisterSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid GPS device registration data." });
        return;
      }
      const accessCheck = ctx.deps?.verifyBusinessAccess ? await ctx.deps.verifyBusinessAccess(
        ctx.firestoreBase,
        caller.token,
        caller.account.uid,
        parsed.data.businessId,
        "logistics"
      ) : await ctx.verifyBusinessMemberPermission(
        ctx.firestoreBase,
        caller.token,
        caller.account.uid,
        parsed.data.businessId,
        "logistics",
        fetchImpl
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }
      const deviceId = `gdev_${Date.now().toString(36)}_${crypto2.randomBytes(4).toString("hex")}`;
      const rawIngestToken = `nxdev_${crypto2.randomBytes(24).toString("hex")}`;
      const ingestTokenHash = sha256Hex(rawIngestToken);
      const tokenPreview = `\u2022\u2022\u2022\u2022${rawIngestToken.slice(-6)}`;
      const deviceDoc = {
        id: deviceId,
        businessId: parsed.data.businessId,
        ownerId: accessCheck.ownerId,
        ...parsed.data.providerId ? { providerId: parsed.data.providerId } : {},
        adapter: parsed.data.adapter,
        deviceName: parsed.data.deviceName,
        hardwareImeiOrSerial: parsed.data.hardwareImeiOrSerial,
        ...parsed.data.assignedVehicleId ? { assignedVehicleId: parsed.data.assignedVehicleId } : {},
        ...parsed.data.assignedVehicleReg ? { assignedVehicleReg: parsed.data.assignedVehicleReg } : {},
        ingestTokenHash,
        tokenPreview,
        connectionStatus: "offline",
        createdBy: caller.account.uid,
        createdAt: { __serverTimestamp: true },
        updatedAt: { __serverTimestamp: true }
      };
      const fsRes = await fetchImpl(
        `${ctx.firestoreBase}/documents/gps_devices/${encodeURIComponent(deviceId)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${caller.token}`
          },
          body: JSON.stringify({ fields: encodeFsFields(deviceDoc) })
        }
      );
      if (!fsRes.ok) {
        res.status(502).json({ error: "Unable to save GPS device." });
        return;
      }
      await writeAuditWithAuth({
        authToken: caller.token,
        businessId: parsed.data.businessId,
        ownerId: accessCheck.ownerId,
        actorUid: caller.account.uid,
        eventType: "device_registered",
        severity: "low",
        targetId: deviceId,
        details: `Registered GPS device ${parsed.data.deviceName} (${parsed.data.hardwareImeiOrSerial})`
      });
      res.json({
        device: {
          ...deviceDoc,
          createdAt: new Date(nowFn()).toISOString(),
          updatedAt: new Date(nowFn()).toISOString()
        },
        webhookUrl: `/api/gps/ingest/${parsed.data.adapter}`,
        oneTimeIngestToken: rawIngestToken
      });
    } catch (err) {
      console.error("GPS device register error:", err);
      res.status(500).json({ error: "Unable to register GPS device." });
    }
  });
  app.post(
    "/api/gps/devices/:deviceId/assign",
    trackingSensitiveLimiter.middleware(),
    async (req, res) => {
      try {
        const caller = await requireVerifiedCaller(req, res);
        if (!caller) return;
        const deviceId = String(req.params.deviceId || "").trim();
        const parsed = gpsDeviceAssignSchema.safeParse(req.body);
        if (!parsed.success || !deviceId) {
          res.status(400).json({ error: "Valid deviceId, businessId, vehicleId, and vehicleReg are required." });
          return;
        }
        const accessCheck = ctx.deps?.verifyBusinessAccess ? await ctx.deps.verifyBusinessAccess(
          ctx.firestoreBase,
          caller.token,
          caller.account.uid,
          parsed.data.businessId,
          "logistics"
        ) : await ctx.verifyBusinessMemberPermission(
          ctx.firestoreBase,
          caller.token,
          caller.account.uid,
          parsed.data.businessId,
          "logistics",
          fetchImpl
        );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({ error: accessCheck.error });
          return;
        }
        const devRes = await fetchImpl(
          `${ctx.firestoreBase}/documents/gps_devices/${encodeURIComponent(deviceId)}`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${caller.token}` }
          }
        );
        if (!devRes.ok) {
          res.status(404).json({ error: "GPS device not found." });
          return;
        }
        const devJson = await devRes.json();
        const devData = ctx.decodeFirestoreFields(devJson.fields);
        if (devData.businessId !== parsed.data.businessId) {
          res.status(403).json({ error: "Forbidden: Device belongs to another workspace." });
          return;
        }
        await fetchImpl(
          `${ctx.firestoreBase}/documents/gps_devices/${encodeURIComponent(deviceId)}?updateMask.fieldPaths=assignedVehicleId&updateMask.fieldPaths=assignedVehicleReg&updateMask.fieldPaths=updatedAt`,
          {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${caller.token}`
            },
            body: JSON.stringify({
              fields: encodeFsFields({
                assignedVehicleId: parsed.data.vehicleId,
                assignedVehicleReg: parsed.data.vehicleReg,
                updatedAt: { __serverTimestamp: true }
              })
            })
          }
        );
        await fetchImpl(
          `${ctx.firestoreBase}/documents/vehicles/${encodeURIComponent(parsed.data.vehicleId)}?updateMask.fieldPaths=gpsDeviceId&updateMask.fieldPaths=gpsDeviceName&updateMask.fieldPaths=gpsAdapter&updateMask.fieldPaths=gpsSourceType&updateMask.fieldPaths=updatedAt`,
          {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${caller.token}`
            },
            body: JSON.stringify({
              fields: encodeFsFields({
                gpsDeviceId: deviceId,
                gpsDeviceName: String(devData.deviceName || ""),
                gpsAdapter: String(devData.adapter || "custom_fleet_webhook"),
                gpsSourceType: "gps_hardware",
                updatedAt: { __serverTimestamp: true }
              })
            })
          }
        );
        res.json({ ok: true, deviceId, vehicleId: parsed.data.vehicleId });
      } catch (err) {
        console.error("GPS device assign error:", err);
        res.status(500).json({ error: "Unable to assign GPS device." });
      }
    }
  );
  app.post(
    "/api/gps/devices/:deviceId/disconnect",
    trackingSensitiveLimiter.middleware(),
    async (req, res) => {
      try {
        const caller = await requireVerifiedCaller(req, res);
        if (!caller) return;
        const deviceId = String(req.params.deviceId || "").trim();
        const parsed = gpsDeviceDisconnectSchema.safeParse(req.body);
        if (!parsed.success || !deviceId) {
          res.status(400).json({ error: "Valid deviceId and businessId required." });
          return;
        }
        const accessCheck = ctx.deps?.verifyBusinessAccess ? await ctx.deps.verifyBusinessAccess(
          ctx.firestoreBase,
          caller.token,
          caller.account.uid,
          parsed.data.businessId,
          "logistics"
        ) : await ctx.verifyBusinessMemberPermission(
          ctx.firestoreBase,
          caller.token,
          caller.account.uid,
          parsed.data.businessId,
          "logistics",
          fetchImpl
        );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({ error: accessCheck.error });
          return;
        }
        await fetchImpl(
          `${ctx.firestoreBase}/documents/gps_devices/${encodeURIComponent(deviceId)}?updateMask.fieldPaths=connectionStatus&updateMask.fieldPaths=lastAnomalyReason&updateMask.fieldPaths=updatedAt`,
          {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${caller.token}`
            },
            body: JSON.stringify({
              fields: encodeFsFields({
                connectionStatus: "disconnected",
                lastAnomalyReason: parsed.data.reason || "Disconnected by operator",
                updatedAt: { __serverTimestamp: true }
              })
            })
          }
        );
        await writeAuditWithAuth({
          authToken: caller.token,
          businessId: parsed.data.businessId,
          ownerId: accessCheck.ownerId,
          actorUid: caller.account.uid,
          eventType: "device_disconnected",
          severity: "medium",
          targetId: deviceId,
          details: `GPS device ${deviceId} disconnected: ${parsed.data.reason || "Operator action"}`
        });
        res.json({ ok: true, deviceId, connectionStatus: "disconnected" });
      } catch (err) {
        console.error("GPS device disconnect error:", err);
        res.status(500).json({ error: "Unable to disconnect GPS device." });
      }
    }
  );
  const handleHardwareIngest = async (req, res) => {
    try {
      const adapterParam = String(
        req.params.adapter || req.body?.adapter || "custom_fleet_webhook"
      );
      const allowedAdapters = [
        "teltonika_json",
        "traccar_osmand",
        "queclink_json",
        "concox_json",
        "custom_fleet_webhook",
        "satellite_iot_iridium",
        "satellite_iot_orbcomm",
        "satellite_iot_swarm"
      ];
      if (!allowedAdapters.includes(adapterParam)) {
        res.status(400).json({ errorCode: "UNSUPPORTED_ADAPTER", error: "Unsupported GPS adapter." });
        return;
      }
      const nowMs = nowFn();
      const norm = normalizeHardwareTelemetryPayload(
        adapterParam,
        req.body || {},
        nowMs
      );
      if (norm.ok === false) {
        res.status(400).json({ errorCode: "MALFORMED_TELEMETRY", error: norm.error });
        return;
      }
      const packet = norm.packet;
      let adminToken = null;
      let device = null;
      if (ctx.deps?.findDeviceByExternalId) {
        device = await ctx.deps.findDeviceByExternalId(packet.deviceExternalId);
      } else {
        adminToken = ctx.deps?.getServiceAccessToken ? await ctx.deps.getServiceAccessToken() : await ctx.mintAdminAccessToken();
        if (!adminToken) {
          res.status(503).json({
            errorCode: "GATEWAY_SERVICE_UNAVAILABLE",
            error: "Hardware ingest requires server service credentials."
          });
          return;
        }
        const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: "gps_devices" }],
              where: {
                fieldFilter: {
                  field: { fieldPath: "hardwareImeiOrSerial" },
                  op: "EQUAL",
                  value: { stringValue: packet.deviceExternalId }
                }
              },
              limit: 1
            }
          })
        });
        if (qRes.ok) {
          const rows = await qRes.json().catch(() => []);
          const hit = rows.find((r) => r.document?.name);
          if (hit?.document?.fields) {
            const docId = hit.document.name.split("/").pop() || "";
            const decoded = ctx.decodeFirestoreFields(hit.document.fields);
            device = { ...decoded, id: String(decoded.id || docId) };
          }
        }
      }
      if (!device) {
        res.status(401).json({
          errorCode: "INVALID_DEVICE_AUTH",
          error: "Unrecognized GPS hardware device or missing authentication."
        });
        return;
      }
      if (device.connectionStatus === "disconnected") {
        res.status(403).json({
          errorCode: "DEVICE_DISCONNECTED",
          error: "This GPS hardware unit has been disconnected."
        });
        return;
      }
      const authHeader = req.headers.authorization || "";
      const deviceTokenHeader = String(req.headers["x-nexora-device-token"] || "");
      const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : deviceTokenHeader.trim();
      const hmacSig = String(req.headers["x-nexora-signature"] || "").trim();
      let authenticated = false;
      if (bearerToken && timingSafeSecretEqual(sha256Hex(bearerToken), device.ingestTokenHash)) {
        authenticated = true;
      } else if (hmacSig) {
        const tsHeader = String(req.headers["x-nexora-timestamp"] || "");
        const signedPayload = tsHeader ? `${tsHeader}.${JSON.stringify(req.body || {})}` : JSON.stringify(req.body || {});
        if (verifyHmacSha256Signature({
          secret: device.ingestTokenHash,
          payload: signedPayload,
          providedSignature: hmacSig
        })) {
          authenticated = true;
        }
      }
      if (!authenticated) {
        if (ctx.deps?.persistDeviceTelemetryUpdate) {
          await ctx.deps.persistDeviceTelemetryUpdate({
            device,
            deviceUpdates: {},
            auditEvent: {
              eventType: "invalid_device_auth",
              severity: "high",
              details: `Rejected unauthenticated telemetry push for device ${device.id} (${packet.deviceExternalId}).`
            }
          });
        } else if (adminToken) {
          await writeAuditWithAuth({
            authToken: adminToken,
            businessId: device.businessId,
            ownerId: device.ownerId,
            eventType: "invalid_device_auth",
            severity: "high",
            targetId: device.id,
            details: `Rejected unauthenticated telemetry push for device ${device.id}.`
          });
        }
        res.status(401).json({
          errorCode: "INVALID_DEVICE_AUTH",
          error: "Device authentication failed."
        });
        return;
      }
      const skewCheck = validateTelemetryTimestampSkew({
        timestampUtc: packet.timestampUtc,
        nowMs
      });
      if (!skewCheck.ok) {
        res.status(400).json({
          errorCode: skewCheck.reason,
          error: "Telemetry timestamp outside acceptable window."
        });
        return;
      }
      pruneReplayNonces(nowMs);
      const replayKey = packet.nonce ? `${device.id}:nonce:${packet.nonce}` : `${device.id}:ts:${packet.timestampUtc}:${packet.lat ?? "x"}:${packet.lng ?? "y"}`;
      if (replayNonces.has(replayKey)) {
        if (ctx.deps?.persistDeviceTelemetryUpdate) {
          await ctx.deps.persistDeviceTelemetryUpdate({
            device,
            deviceUpdates: {},
            auditEvent: {
              eventType: "replay_blocked",
              severity: "high",
              details: `Blocked replayed telemetry packet (${replayKey}) for device ${device.id}.`
            }
          });
        }
        res.status(409).json({
          errorCode: "REPLAY_BLOCKED",
          error: "Duplicate or replayed telemetry packet rejected."
        });
        return;
      }
      replayNonces.set(replayKey, nowMs + 30 * 60 * 1e3);
      if (!packet.hasValidFix || packet.lat === null || packet.lng === null) {
        const commIso2 = new Date(nowMs).toISOString();
        const deviceUpdates2 = {
          connectionStatus: "gps_signal_lost",
          lastCommunicationAtIso: commIso2,
          ...packet.batteryPct !== void 0 ? { batteryPct: packet.batteryPct } : {},
          lastAnomalyReason: packet.rejectionReason || "GPS_SIGNAL_LOST"
        };
        if (ctx.deps?.persistDeviceTelemetryUpdate) {
          await ctx.deps.persistDeviceTelemetryUpdate({
            device,
            deviceUpdates: deviceUpdates2,
            liveLocation: null
          });
        } else if (adminToken) {
          await fetchImpl(
            `${ctx.firestoreBase}/documents/gps_devices/${encodeURIComponent(device.id)}?updateMask.fieldPaths=connectionStatus&updateMask.fieldPaths=lastCommunicationAtIso&updateMask.fieldPaths=lastAnomalyReason&updateMask.fieldPaths=updatedAt`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${adminToken}`
              },
              body: JSON.stringify({
                fields: encodeFsFields({
                  ...deviceUpdates2,
                  updatedAt: { __serverTimestamp: true }
                })
              })
            }
          );
          if (device.assignedVehicleId) {
            await fetchImpl(
              `${ctx.firestoreBase}/documents/vehicles/${encodeURIComponent(device.assignedVehicleId)}?updateMask.fieldPaths=operationalStatus&updateMask.fieldPaths=gpsSignalHealth&updateMask.fieldPaths=updatedAt`,
              {
                method: "PATCH",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${adminToken}`
                },
                body: JSON.stringify({
                  fields: encodeFsFields({
                    operationalStatus: "gps_signal_lost",
                    gpsSignalHealth: "gps_signal_lost",
                    updatedAt: { __serverTimestamp: true }
                  })
                })
              }
            );
          }
        }
        res.json({
          ok: true,
          deviceId: device.id,
          signalHealth: "gps_signal_lost",
          operationalStatus: "gps_signal_lost",
          storedCoordinates: false
        });
        return;
      }
      const prevPoint = lastTelemetryByDeviceId.get(device.id) || (typeof device.lastLat === "number" && typeof device.lastLng === "number" && device.lastValidFixAtIso ? {
        lat: device.lastLat,
        lng: device.lastLng,
        timestampUtc: device.lastValidFixAtIso
      } : void 0);
      const spoofCheck = detectGpsSpoofingAnomaly({
        prevLat: prevPoint?.lat,
        prevLng: prevPoint?.lng,
        prevTimestampUtc: prevPoint?.timestampUtc,
        nextLat: packet.lat,
        nextLng: packet.lng,
        nextTimestampUtc: packet.timestampUtc,
        reportedSpeedKmh: packet.speedKmh
      });
      if (spoofCheck.anomalous) {
        const anomalyMsg = `Flagged impossible GPS velocity (${spoofCheck.impliedSpeedKmh ?? "N/A"} km/h, ${spoofCheck.reason})`;
        if (ctx.deps?.persistDeviceTelemetryUpdate) {
          await ctx.deps.persistDeviceTelemetryUpdate({
            device,
            deviceUpdates: {
              lastCommunicationAtIso: new Date(nowMs).toISOString(),
              lastAnomalyReason: anomalyMsg
            },
            auditEvent: {
              eventType: "gps_spoofing_flagged",
              severity: "critical",
              details: anomalyMsg
            }
          });
        } else if (adminToken) {
          await writeAuditWithAuth({
            authToken: adminToken,
            businessId: device.businessId,
            ownerId: device.ownerId,
            eventType: "gps_spoofing_flagged",
            severity: "critical",
            targetId: device.id,
            details: anomalyMsg
          });
        }
        res.status(422).json({
          errorCode: "GPS_SPOOFING_FLAGGED",
          error: "Anomalous GPS jump or implausible speed detected and quarantined.",
          impliedSpeedKmh: spoofCheck.impliedSpeedKmh
        });
        return;
      }
      lastTelemetryByDeviceId.set(device.id, {
        lat: packet.lat,
        lng: packet.lng,
        timestampUtc: packet.timestampUtc
      });
      const commIso = new Date(nowMs).toISOString();
      const liveLocationId = device.assignedVehicleId || device.id;
      const liveLoc = {
        id: liveLocationId,
        entityType: "vehicle",
        ...device.assignedVehicleId ? { vehicleId: device.assignedVehicleId } : {},
        deviceId: device.id,
        businessId: device.businessId,
        ownerId: device.ownerId,
        lat: packet.lat,
        lng: packet.lng,
        ...packet.speedKmh !== void 0 ? { speedKmh: packet.speedKmh } : {},
        ...packet.headingDeg !== void 0 ? { headingDeg: packet.headingDeg } : {},
        ...packet.accuracyMeters !== void 0 ? { accuracyMeters: packet.accuracyMeters } : {},
        ...packet.batteryPct !== void 0 ? { batteryPct: packet.batteryPct } : {},
        ...packet.gnssConstellation ? { gnssConstellation: packet.gnssConstellation } : {},
        ...packet.satellitesCount !== void 0 ? { satellitesCount: packet.satellitesCount } : {},
        ...packet.hdop !== void 0 ? { hdop: packet.hdop } : {},
        ...packet.altitudeMeters !== void 0 ? { altitudeMeters: packet.altitudeMeters } : {},
        sourceType: "gps_hardware",
        signalHealth: "live",
        operationalStatus: packet.operationalStatus,
        consentGranted: true,
        timestampUtc: packet.timestampUtc
      };
      const deviceUpdates = {
        connectionStatus: "online",
        lastCommunicationAtIso: commIso,
        lastValidFixAtIso: packet.timestampUtc,
        lastLat: packet.lat,
        lastLng: packet.lng,
        ...packet.speedKmh !== void 0 ? { lastSpeedKmh: packet.speedKmh } : {},
        ...packet.headingDeg !== void 0 ? { lastHeadingDeg: packet.headingDeg } : {},
        ...packet.accuracyMeters !== void 0 ? { lastAccuracyMeters: packet.accuracyMeters } : {},
        ...packet.batteryPct !== void 0 ? { batteryPct: packet.batteryPct } : {},
        ...packet.gnssConstellation ? { gnssConstellation: packet.gnssConstellation } : {},
        ...packet.satellitesCount !== void 0 ? { satellitesCount: packet.satellitesCount } : {},
        ...packet.hdop !== void 0 ? { hdop: packet.hdop } : {},
        ...packet.altitudeMeters !== void 0 ? { altitudeMeters: packet.altitudeMeters } : {},
        lastAnomalyReason: ""
      };
      const businessGeofences = await loadBusinessGeofences(device.businessId, adminToken);
      const prevInsideSet = lastGeofencePresenceByEntity.get(liveLocationId);
      const geoEval = evaluateGeofenceAndDeviation({
        entityId: liveLocationId,
        lat: packet.lat,
        lng: packet.lng,
        geofences: businessGeofences,
        previouslyInsideIds: prevInsideSet,
        timestampUtc: packet.timestampUtc
      });
      lastGeofencePresenceByEntity.set(liveLocationId, new Set(geoEval.insideGeofenceIds));
      if (ctx.deps?.persistDeviceTelemetryUpdate) {
        await ctx.deps.persistDeviceTelemetryUpdate({
          device,
          deviceUpdates,
          liveLocation: liveLoc,
          ...geoEval.alerts.length > 0 ? {
            auditEvent: {
              eventType: geoEval.alerts[0].eventType === "route_deviation" ? "route_deviation" : "geofence_breach",
              severity: geoEval.alerts[0].severity,
              details: geoEval.alerts[0].message
            }
          } : {}
        });
      } else if (adminToken) {
        const deviceUpdateMasks = [
          "connectionStatus",
          "lastCommunicationAtIso",
          "lastValidFixAtIso",
          "lastLat",
          "lastLng",
          "lastAnomalyReason",
          "updatedAt",
          ...packet.speedKmh !== void 0 ? ["lastSpeedKmh"] : [],
          ...packet.headingDeg !== void 0 ? ["lastHeadingDeg"] : [],
          ...packet.accuracyMeters !== void 0 ? ["lastAccuracyMeters"] : [],
          ...packet.batteryPct !== void 0 ? ["batteryPct"] : [],
          ...packet.gnssConstellation ? ["gnssConstellation"] : [],
          ...packet.satellitesCount !== void 0 ? ["satellitesCount"] : [],
          ...packet.hdop !== void 0 ? ["hdop"] : [],
          ...packet.altitudeMeters !== void 0 ? ["altitudeMeters"] : []
        ].map((fp) => `updateMask.fieldPaths=${encodeURIComponent(fp)}`).join("&");
        await fetchImpl(
          `${ctx.firestoreBase}/documents/gps_devices/${encodeURIComponent(device.id)}?${deviceUpdateMasks}`,
          {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`
            },
            body: JSON.stringify({
              fields: encodeFsFields({
                ...deviceUpdates,
                updatedAt: { __serverTimestamp: true }
              })
            })
          }
        );
        await fetchImpl(
          `${ctx.firestoreBase}/documents/live_locations/${encodeURIComponent(liveLocationId)}`,
          {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`
            },
            body: JSON.stringify({
              fields: encodeFsFields({
                ...liveLoc,
                updatedAt: { __serverTimestamp: true }
              })
            })
          }
        );
        if (device.assignedVehicleId) {
          await fetchImpl(
            `${ctx.firestoreBase}/documents/vehicles/${encodeURIComponent(device.assignedVehicleId)}?updateMask.fieldPaths=currentLat&updateMask.fieldPaths=currentLng&updateMask.fieldPaths=lastGpsUpdateAt&updateMask.fieldPaths=lastSpeedKmh&updateMask.fieldPaths=gpsAccuracyMeters&updateMask.fieldPaths=operationalStatus&updateMask.fieldPaths=gpsSignalHealth&updateMask.fieldPaths=gpsSourceType&updateMask.fieldPaths=updatedAt`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${adminToken}`
              },
              body: JSON.stringify({
                fields: encodeFsFields({
                  currentLat: packet.lat,
                  currentLng: packet.lng,
                  lastGpsUpdateAt: packet.timestampUtc,
                  ...packet.speedKmh !== void 0 ? { lastSpeedKmh: packet.speedKmh } : {},
                  ...packet.accuracyMeters !== void 0 ? { gpsAccuracyMeters: packet.accuracyMeters } : {},
                  operationalStatus: packet.operationalStatus,
                  gpsSignalHealth: "live",
                  gpsSourceType: "gps_hardware",
                  updatedAt: { __serverTimestamp: true }
                })
              })
            }
          );
        }
        const chunkId = `tel_${device.id}_${nowMs.toString(36)}`;
        await fetchImpl(
          `${ctx.firestoreBase}/documents/telemetry_chunks/${encodeURIComponent(chunkId)}`,
          {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`
            },
            body: JSON.stringify({
              fields: encodeFsFields({
                id: chunkId,
                entityId: liveLocationId,
                entityType: "vehicle",
                businessId: device.businessId,
                ownerId: device.ownerId,
                lat: packet.lat,
                lng: packet.lng,
                ...packet.speedKmh !== void 0 ? { speedKmh: packet.speedKmh } : {},
                ...packet.headingDeg !== void 0 ? { headingDeg: packet.headingDeg } : {},
                ...packet.accuracyMeters !== void 0 ? { accuracyMeters: packet.accuracyMeters } : {},
                ...packet.batteryPct !== void 0 ? { batteryPct: packet.batteryPct } : {},
                ...packet.gnssConstellation ? { gnssConstellation: packet.gnssConstellation } : {},
                ...packet.satellitesCount !== void 0 ? { satellitesCount: packet.satellitesCount } : {},
                ...packet.hdop !== void 0 ? { hdop: packet.hdop } : {},
                ...packet.altitudeMeters !== void 0 ? { altitudeMeters: packet.altitudeMeters } : {},
                sourceType: "gps_hardware",
                timestampUtc: packet.timestampUtc,
                createdAt: { __serverTimestamp: true }
              })
            })
          }
        );
        for (const geoAlert of geoEval.alerts) {
          await writeAuditWithAuth({
            authToken: adminToken,
            businessId: device.businessId,
            ownerId: device.ownerId,
            eventType: geoAlert.eventType === "route_deviation" ? "route_deviation" : "geofence_breach",
            severity: geoAlert.severity,
            targetId: liveLocationId,
            details: geoAlert.message
          });
        }
      }
      res.json({
        ok: true,
        deviceId: device.id,
        adapter: packet.adapter,
        signalHealth: "live",
        operationalStatus: packet.operationalStatus,
        timestampUtc: packet.timestampUtc,
        storedCoordinates: true,
        ...packet.gnssConstellation ? { gnssConstellation: packet.gnssConstellation } : {},
        ...packet.satellitesCount !== void 0 ? { satellitesCount: packet.satellitesCount } : {},
        ...geoEval.alerts.length > 0 ? { geofenceAlerts: geoEval.alerts } : {}
      });
    } catch (err) {
      console.error("GPS ingest error:", err);
      res.status(500).json({ error: "Unable to process GPS telemetry." });
    }
  };
  app.post("/api/gps/ingest/:adapter", gpsIngestLimiter.middleware(), handleHardwareIngest);
  app.post("/api/gps/webhook", gpsIngestLimiter.middleware(), handleHardwareIngest);
  app.post("/api/track/share-token", trackingSensitiveLimiter.middleware(), async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = trackingShareTokenCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Valid businessId, shipmentId, and trackingCode required." });
        return;
      }
      const accessCheck = ctx.deps?.verifyBusinessAccess ? await ctx.deps.verifyBusinessAccess(
        ctx.firestoreBase,
        caller.token,
        caller.account.uid,
        parsed.data.businessId,
        "logistics"
      ) : await ctx.verifyBusinessMemberPermission(
        ctx.firestoreBase,
        caller.token,
        caller.account.uid,
        parsed.data.businessId,
        "logistics",
        fetchImpl
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }
      const rawToken = `nxtk_${crypto2.randomBytes(24).toString("hex")}`;
      const tokenHash = sha256Hex(rawToken);
      const ttlHours = parsed.data.ttlHours ?? DEFAULT_ACCESS_TOKEN_TTL_HOURS;
      const nowMs = nowFn();
      const expiresAtIso = new Date(nowMs + ttlHours * 3600 * 1e3).toISOString();
      const permId = `tperm_${parsed.data.shipmentId}_${tokenHash.slice(0, 16)}`;
      const permDoc = {
        id: permId,
        shipmentId: parsed.data.shipmentId,
        trackingCode: parsed.data.trackingCode.trim().toUpperCase(),
        businessId: parsed.data.businessId,
        ownerId: accessCheck.ownerId,
        subjectType: parsed.data.subjectType,
        tokenHash,
        consentGranted: true,
        active: true,
        expiresAtIso,
        updatedByUid: caller.account.uid,
        createdAt: { __serverTimestamp: true },
        updatedAt: { __serverTimestamp: true }
      };
      const fsRes = await fetchImpl(
        `${ctx.firestoreBase}/documents/tracking_permissions/${encodeURIComponent(permId)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${caller.token}`
          },
          body: JSON.stringify({ fields: encodeFsFields(permDoc) })
        }
      );
      if (!fsRes.ok) {
        res.status(502).json({ error: "Unable to persist time-limited tracking permission." });
        return;
      }
      res.json({
        permissionId: permId,
        shareToken: rawToken,
        shareUrl: `/track/${encodeURIComponent(parsed.data.trackingCode.trim().toUpperCase())}?token=${encodeURIComponent(rawToken)}`,
        expiresAtIso
      });
    } catch (err) {
      console.error("Tracking share token create error:", err);
      res.status(500).json({ error: "Unable to issue tracking share token." });
    }
  });
  app.post("/api/track/access", trackingSensitiveLimiter.middleware(), async (req, res) => {
    try {
      const parsed = trackingAccessCheckSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Valid trackingCode is required." });
        return;
      }
      const trackingCode = parsed.data.trackingCode.trim().toUpperCase();
      const rawToken = parsed.data.token?.trim() || "";
      const tokenHash = rawToken ? sha256Hex(rawToken) : void 0;
      let viewer = null;
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith("Bearer ")) {
        const idToken = authHeader.slice(7).trim();
        const verifyFn = ctx.deps?.verifyToken ?? ctx.verifyFirebaseIdToken;
        viewer = await verifyFn(idToken);
      }
      let shipment = null;
      let participant = null;
      let invite = null;
      let permission = null;
      let tokenMatched = false;
      let liveLocation = null;
      let isLogisticsMember = false;
      let adminTokenMissingForTokenLookup = false;
      if (ctx.deps?.resolveTrackingAccessContext) {
        const resolved = await ctx.deps.resolveTrackingAccessContext({
          trackingCode,
          tokenHash,
          viewerUid: viewer?.uid,
          viewerEmail: viewer?.email
        });
        shipment = resolved.shipment;
        participant = resolved.participant ?? null;
        invite = resolved.invite ?? null;
        permission = resolved.permission ?? null;
        tokenMatched = Boolean(resolved.tokenMatched);
        liveLocation = resolved.liveLocation ?? null;
        isLogisticsMember = Boolean(resolved.isLogisticsMember);
      } else {
        const pubRes = await fetchImpl(
          `${ctx.firestoreBase}/documents/public_shipments/${encodeURIComponent(trackingCode)}`,
          { method: "GET" }
        );
        if (!pubRes.ok) {
          res.status(404).json({ error: "Shipment tracking code not found." });
          return;
        }
        const pubJson = await pubRes.json();
        const pubData = ctx.decodeFirestoreFields(pubJson.fields);
        const shipmentId = String(pubData.shipmentId || "");
        const adminToken = ctx.deps?.getServiceAccessToken ? await ctx.deps.getServiceAccessToken() : await ctx.mintAdminAccessToken();
        const callerToken = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
        const queryToken = adminToken || callerToken;
        if (!adminToken && rawToken && !callerToken) {
          adminTokenMissingForTokenLookup = true;
        }
        if (queryToken && shipmentId) {
          const shpRes = await fetchImpl(
            `${ctx.firestoreBase}/documents/shipments/${encodeURIComponent(shipmentId)}`,
            {
              method: "GET",
              headers: { Authorization: `Bearer ${queryToken}` }
            }
          );
          if (shpRes.ok) {
            const shpJson = await shpRes.json();
            shipment = ctx.decodeFirestoreFields(shpJson.fields);
          }
          if (shipment && viewer?.uid && shipment.businessId && callerToken) {
            const memberCheck = ctx.deps?.verifyBusinessAccess ? await ctx.deps.verifyBusinessAccess(
              ctx.firestoreBase,
              callerToken,
              viewer.uid,
              shipment.businessId,
              "logistics"
            ) : await ctx.verifyBusinessMemberPermission(
              ctx.firestoreBase,
              callerToken,
              viewer.uid,
              shipment.businessId,
              "logistics",
              fetchImpl
            );
            if (memberCheck.ok) {
              isLogisticsMember = true;
            }
          }
          if (viewer?.uid) {
            const partRes = await fetchImpl(
              `${ctx.firestoreBase}/documents/shipment_participants/${encodeURIComponent(`${shipmentId}_${viewer.uid}`)}`,
              {
                method: "GET",
                headers: { Authorization: `Bearer ${queryToken}` }
              }
            );
            if (partRes.ok) {
              const partJson = await partRes.json();
              participant = ctx.decodeFirestoreFields(
                partJson.fields
              );
            }
          }
          if (tokenHash) {
            const permId = `tperm_${shipmentId}_${tokenHash.slice(0, 16)}`;
            const permRes = await fetchImpl(
              `${ctx.firestoreBase}/documents/tracking_permissions/${encodeURIComponent(permId)}`,
              {
                method: "GET",
                headers: { Authorization: `Bearer ${queryToken}` }
              }
            );
            if (permRes.ok) {
              const permJson = await permRes.json();
              permission = ctx.decodeFirestoreFields(
                permJson.fields
              );
              if (permission.tokenHash && timingSafeSecretEqual(permission.tokenHash, tokenHash)) {
                tokenMatched = true;
              }
            } else if (!adminToken) {
              adminTokenMissingForTokenLookup = true;
            }
          }
          if (shipment) {
            const linkedVehicleId = shipment.vehicleId;
            const candidateIds = Array.from(
              new Set(
                [shipmentId, shipment.id, linkedVehicleId].filter(
                  (v) => typeof v === "string" && v.trim().length > 0
                )
              )
            );
            for (const candId of candidateIds) {
              const locRes = await fetchImpl(
                `${ctx.firestoreBase}/documents/live_locations/${encodeURIComponent(candId)}`,
                {
                  method: "GET",
                  headers: { Authorization: `Bearer ${queryToken}` }
                }
              );
              if (locRes.ok) {
                const locJson = await locRes.json();
                const decodedLoc = ctx.decodeFirestoreFields(locJson.fields);
                if (typeof decodedLoc.lat === "number" && typeof decodedLoc.lng === "number" && Number.isFinite(decodedLoc.lat) && Number.isFinite(decodedLoc.lng)) {
                  liveLocation = decodedLoc;
                  break;
                }
              }
            }
          }
        }
      }
      if (!shipment) {
        if (adminTokenMissingForTokenLookup) {
          res.status(503).json({
            trackingCode,
            liveGpsAuthorized: false,
            reason: "service_credentials_unavailable",
            connectionStatus: "offline",
            privacyProtected: true,
            error: "Server service credentials are required to validate share-link tokens."
          });
          return;
        }
        res.status(rawToken ? 403 : 200).json({
          trackingCode,
          liveGpsAuthorized: false,
          reason: "unauthorized_bare_code",
          connectionStatus: "unauthorized",
          privacyProtected: true
        });
        return;
      }
      const isOwner = Boolean(viewer?.uid && shipment.ownerId === viewer.uid);
      const isAssignedDriver = Boolean(
        viewer?.uid && (shipment.assignedDriverUid === viewer.uid || viewer.email && shipment.assignedDriverEmail && shipment.assignedDriverEmail.toLowerCase() === viewer.email.toLowerCase())
      );
      const decision = canExposeLiveGpsToViewer({
        shipment,
        isOwner,
        isLogisticsMember,
        isAssignedDriver,
        participant,
        invite,
        permission,
        verifiedTokenMatches: tokenMatched,
        nowMs: nowFn()
      });
      if (!decision.allowed) {
        const statusCode = decision.reason === "expired_token" || decision.reason === "revoked_permission" ? 403 : rawToken ? 403 : 200;
        res.status(statusCode).json({
          trackingCode,
          liveGpsAuthorized: false,
          reason: decision.reason,
          connectionStatus: "unauthorized",
          privacyProtected: true
        });
        return;
      }
      const currentTimeMs = nowFn();
      const candidateLat = liveLocation?.lat ?? shipment.currentLat;
      const candidateLng = liveLocation?.lng ?? shipment.currentLng;
      const candidateTimestamp = liveLocation?.timestampUtc || shipment.lastGpsUpdateAt || "";
      const hasValidCoords = typeof candidateLat === "number" && typeof candidateLng === "number" && Number.isFinite(candidateLat) && Number.isFinite(candidateLng) && !(Math.abs(candidateLat) < 1e-4 && Math.abs(candidateLng) < 1e-4);
      const evalSignal = evaluateGpsSignal({
        liveGpsEnabled: Boolean(
          liveLocation?.signalHealth === "live" || shipment.liveGpsEnabled
        ),
        gpsConsentGranted: Boolean(
          liveLocation?.consentGranted || shipment.gpsConsentGranted
        ),
        lastGpsUpdateAt: candidateTimestamp || void 0,
        hasCurrentCoords: hasValidCoords,
        nowMs: currentTimeMs,
        staleThresholdSec: DEFAULT_GPS_STALE_THRESHOLD_SEC
      });
      const honestSignalHealth = evalSignal.isLive ? "live" : evalSignal.reason === "stale" ? "gps_signal_lost" : "offline";
      const connectionStatus = evalSignal.isLive ? "live" : evalSignal.reason === "stale" ? "stale" : "offline";
      const linkedShipmentVehicleId = shipment.vehicleId;
      const responseLiveLocation = hasValidCoords ? {
        id: liveLocation?.id || shipment.id,
        entityType: liveLocation?.entityType || "shipment",
        shipmentId: liveLocation?.shipmentId || shipment.id,
        ...liveLocation?.vehicleId || linkedShipmentVehicleId ? { vehicleId: liveLocation?.vehicleId || linkedShipmentVehicleId } : {},
        ...liveLocation?.deviceId ? { deviceId: liveLocation.deviceId } : {},
        businessId: liveLocation?.businessId || shipment.businessId,
        ownerId: liveLocation?.ownerId || shipment.ownerId,
        lat: candidateLat,
        lng: candidateLng,
        ...typeof (liveLocation?.speedKmh ?? shipment.gpsSpeedKmh) === "number" ? { speedKmh: liveLocation?.speedKmh ?? shipment.gpsSpeedKmh } : {},
        ...typeof liveLocation?.headingDeg === "number" ? { headingDeg: liveLocation.headingDeg } : {},
        ...typeof (liveLocation?.accuracyMeters ?? shipment.gpsAccuracyMeters) === "number" ? { accuracyMeters: liveLocation?.accuracyMeters ?? shipment.gpsAccuracyMeters } : {},
        ...typeof liveLocation?.batteryPct === "number" ? { batteryPct: liveLocation.batteryPct } : {},
        ...liveLocation?.gnssConstellation ? { gnssConstellation: liveLocation.gnssConstellation } : {},
        ...typeof liveLocation?.satellitesCount === "number" ? { satellitesCount: liveLocation.satellitesCount } : {},
        sourceType: liveLocation?.sourceType || shipment.gpsSourceType || "smartphone",
        signalHealth: honestSignalHealth,
        operationalStatus: evalSignal.isLive ? typeof (liveLocation?.speedKmh ?? shipment.gpsSpeedKmh) === "number" && Number(liveLocation?.speedKmh ?? shipment.gpsSpeedKmh) >= 3 ? "moving" : "stopped" : honestSignalHealth === "gps_signal_lost" ? "gps_signal_lost" : "offline",
        consentGranted: Boolean(
          liveLocation?.consentGranted || shipment.gpsConsentGranted
        ),
        // Never fabricate current time when GPS timestamp is missing
        timestampUtc: candidateTimestamp
      } : null;
      res.json({
        trackingCode,
        liveGpsAuthorized: true,
        reason: decision.reason,
        privacyProtected: false,
        connectionStatus,
        gpsAgeSeconds: evalSignal.ageSeconds,
        liveLocation: responseLiveLocation
      });
    } catch (err) {
      console.error("Tracking access verify error:", err);
      res.status(500).json({ error: "Unable to verify tracking authorization." });
    }
  });
  app.post(
    "/api/track/permissions/revoke",
    trackingSensitiveLimiter.middleware(),
    async (req, res) => {
      try {
        const caller = await requireVerifiedCaller(req, res);
        if (!caller) return;
        const parsed = trackingRevokeSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: "Valid revocation parameters required." });
          return;
        }
        const nowIso = new Date(nowFn()).toISOString();
        const { businessId, shipmentId, permissionId, inviteId, revokeDriverConsent, reason } = parsed.data;
        if (permissionId) {
          await fetchImpl(
            `${ctx.firestoreBase}/documents/tracking_permissions/${encodeURIComponent(permissionId)}?updateMask.fieldPaths=active&updateMask.fieldPaths=consentGranted&updateMask.fieldPaths=revokedAtIso&updateMask.fieldPaths=revokedByUid&updateMask.fieldPaths=reason&updateMask.fieldPaths=updatedByUid&updateMask.fieldPaths=updatedAt`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${caller.token}`
              },
              body: JSON.stringify({
                fields: encodeFsFields({
                  active: false,
                  consentGranted: false,
                  revokedAtIso: nowIso,
                  revokedByUid: caller.account.uid,
                  reason: reason || "Revoked by authorized user",
                  updatedByUid: caller.account.uid,
                  updatedAt: { __serverTimestamp: true }
                })
              })
            }
          );
        }
        if (inviteId) {
          await fetchImpl(
            `${ctx.firestoreBase}/documents/tracking_invites/${encodeURIComponent(inviteId)}?updateMask.fieldPaths=status&updateMask.fieldPaths=updatedAt`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${caller.token}`
              },
              body: JSON.stringify({
                fields: encodeFsFields({
                  status: "revoked",
                  updatedAt: { __serverTimestamp: true }
                })
              })
            }
          );
        }
        if (revokeDriverConsent) {
          await fetchImpl(
            `${ctx.firestoreBase}/documents/shipments/${encodeURIComponent(shipmentId)}?updateMask.fieldPaths=liveGpsEnabled&updateMask.fieldPaths=gpsConsentGranted&updateMask.fieldPaths=updatedAt`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${caller.token}`
              },
              body: JSON.stringify({
                fields: encodeFsFields({
                  liveGpsEnabled: false,
                  gpsConsentGranted: false,
                  updatedAt: { __serverTimestamp: true }
                })
              })
            }
          );
        }
        await writeAuditWithAuth({
          authToken: caller.token,
          businessId,
          ownerId: caller.account.uid,
          actorUid: caller.account.uid,
          eventType: "gps_consent_revoked",
          severity: "medium",
          targetId: shipmentId,
          details: `Tracking consent/permission revoked for ${shipmentId}: ${reason || "User revoked"}`
        });
        res.json({ ok: true, revokedAtIso: nowIso });
      } catch (err) {
        console.error("Tracking revoke error:", err);
        res.status(500).json({ error: "Unable to revoke tracking permission." });
      }
    }
  );
  app.post(
    "/api/track/driver-heartbeat",
    gpsIngestLimiter.middleware(),
    async (req, res) => {
      try {
        const caller = await requireVerifiedCaller(req, res);
        if (!caller) return;
        const parsed = driverHeartbeatSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: "Valid GPS coordinates and metadata required." });
          return;
        }
        const body = parsed.data;
        if (!body.gpsConsentGranted) {
          res.status(403).json({
            errorCode: "GPS_CONSENT_REQUIRED",
            error: "Explicit driver GPS location consent is required."
          });
          return;
        }
        const nowMs = nowFn();
        const timestampUtc = body.timestampUtc || new Date(nowMs).toISOString();
        const entityKey = `drv_${caller.account.uid}_${body.shipmentId || body.vehicleId || "active"}`;
        const prev = lastTelemetryByDeviceId.get(entityKey);
        const spoofCheck = detectGpsSpoofingAnomaly({
          prevLat: prev?.lat,
          prevLng: prev?.lng,
          prevTimestampUtc: prev?.timestampUtc,
          nextLat: body.lat,
          nextLng: body.lng,
          nextTimestampUtc: timestampUtc,
          reportedSpeedKmh: body.speedKmh
        });
        if (spoofCheck.anomalous) {
          await writeAuditWithAuth({
            authToken: caller.token,
            businessId: body.businessId,
            ownerId: caller.account.uid,
            actorUid: caller.account.uid,
            eventType: "gps_spoofing_flagged",
            severity: "critical",
            targetId: body.shipmentId || body.vehicleId,
            details: `Driver heartbeat flagged for impossible speed (${spoofCheck.impliedSpeedKmh} km/h)`
          });
          res.status(422).json({
            errorCode: "GPS_SPOOFING_FLAGGED",
            error: "Implausible GPS movement rejected."
          });
          return;
        }
        lastTelemetryByDeviceId.set(entityKey, {
          lat: body.lat,
          lng: body.lng,
          timestampUtc
        });
        const accuracyLost = typeof body.accuracyMeters === "number" && body.accuracyMeters > 250;
        const signalHealth = accuracyLost ? "gps_signal_lost" : "live";
        const operationalStatus = accuracyLost ? "gps_signal_lost" : typeof body.speedKmh === "number" && body.speedKmh >= 3 ? "moving" : "stopped";
        const drvEntityId = body.shipmentId || body.vehicleId || entityKey;
        let drvGeoAlerts = [];
        if (!accuracyLost) {
          const businessGeofences = await loadBusinessGeofences(body.businessId, caller.token);
          if (businessGeofences.length > 0) {
            const prevInside = lastGeofencePresenceByEntity.get(drvEntityId);
            const evalRes = evaluateGeofenceAndDeviation({
              entityId: drvEntityId,
              lat: body.lat,
              lng: body.lng,
              geofences: businessGeofences,
              previouslyInsideIds: prevInside,
              timestampUtc
            });
            lastGeofencePresenceByEntity.set(drvEntityId, new Set(evalRes.insideGeofenceIds));
            drvGeoAlerts = evalRes.alerts;
            for (const alertItem of drvGeoAlerts) {
              await writeAuditWithAuth({
                authToken: caller.token,
                businessId: body.businessId,
                ownerId: caller.account.uid,
                actorUid: caller.account.uid,
                eventType: alertItem.eventType === "route_deviation" ? "route_deviation" : "geofence_breach",
                severity: alertItem.severity,
                targetId: drvEntityId,
                details: alertItem.message
              });
            }
          }
        }
        let persistedLiveLocation = false;
        if (body.shipmentId || body.vehicleId) {
          const locId = body.shipmentId || body.vehicleId;
          const locPayload = {
            id: locId,
            entityType: body.shipmentId ? "shipment" : "vehicle",
            ...body.shipmentId ? { shipmentId: body.shipmentId } : {},
            ...body.vehicleId ? { vehicleId: body.vehicleId } : {},
            businessId: body.businessId,
            ownerId: caller.account.uid,
            assignedDriverUid: caller.account.uid,
            lat: body.lat,
            lng: body.lng,
            ...body.speedKmh !== void 0 ? { speedKmh: body.speedKmh } : {},
            ...body.headingDeg !== void 0 ? { headingDeg: body.headingDeg } : {},
            ...body.accuracyMeters !== void 0 ? { accuracyMeters: body.accuracyMeters } : {},
            ...body.batteryPct !== void 0 ? { batteryPct: body.batteryPct } : {},
            sourceType: "smartphone",
            signalHealth,
            operationalStatus,
            consentGranted: true,
            timestampUtc,
            updatedAt: { __serverTimestamp: true }
          };
          const saveRes = await fetchImpl(
            `${ctx.firestoreBase}/documents/live_locations/${encodeURIComponent(locId)}`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${caller.token}`
              },
              body: JSON.stringify({ fields: encodeFsFields(locPayload) })
            }
          ).catch(() => null);
          if (saveRes?.ok) {
            persistedLiveLocation = true;
          }
        }
        res.json({
          ok: true,
          signalHealth,
          operationalStatus,
          timestampUtc,
          persistedLiveLocation,
          ...drvGeoAlerts.length > 0 ? { geofenceAlerts: drvGeoAlerts } : {}
        });
      } catch (err) {
        console.error("Driver heartbeat error:", err);
        res.status(500).json({ error: "Unable to record driver GPS heartbeat." });
      }
    }
  );
  app.get("/api/gps/history/:entityId", trackingSensitiveLimiter.middleware(), async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const entityId = String(req.params.entityId || "").trim();
      const businessId = String(req.query.businessId || "").trim();
      const limitNum = Math.max(10, Math.min(250, Number(req.query.limit || 150) || 150));
      if (!entityId || entityId.length > 160) {
        res.status(400).json({ error: "Valid entityId is required." });
        return;
      }
      if (businessId) {
        const accessCheck = ctx.deps?.verifyBusinessAccess ? await ctx.deps.verifyBusinessAccess(
          ctx.firestoreBase,
          caller.token,
          caller.account.uid,
          businessId,
          "logistics"
        ) : await ctx.verifyBusinessMemberPermission(
          ctx.firestoreBase,
          caller.token,
          caller.account.uid,
          businessId,
          "logistics",
          fetchImpl
        );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({ error: accessCheck.error });
          return;
        }
      } else {
        res.status(403).json({ error: "Authorized business workspace context required for route history." });
        return;
      }
      if (ctx.deps?.fetchRouteHistory) {
        const mocked = await ctx.deps.fetchRouteHistory({ entityId, businessId, limit: limitNum });
        res.json({ entityId, points: mocked.slice(0, limitNum) });
        return;
      }
      const filters = [
        { fieldFilter: { field: { fieldPath: "entityId" }, op: "EQUAL", value: { stringValue: entityId } } },
        { fieldFilter: { field: { fieldPath: "businessId" }, op: "EQUAL", value: { stringValue: businessId } } }
      ];
      const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${caller.token}`
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: "telemetry_chunks" }],
            where: { compositeFilter: { op: "AND", filters } },
            limit: limitNum
          }
        })
      });
      if (!qRes.ok) {
        res.status(502).json({ error: "Unable to load route telemetry history." });
        return;
      }
      const rows = await qRes.json().catch(() => []);
      const points = rows.filter((r) => r.document?.fields).map((r) => {
        const decoded = ctx.decodeFirestoreFields(r.document.fields);
        return {
          lat: Number(decoded.lat),
          lng: Number(decoded.lng),
          speedKmh: decoded.speedKmh !== void 0 ? Number(decoded.speedKmh) : void 0,
          headingDeg: decoded.headingDeg !== void 0 ? Number(decoded.headingDeg) : void 0,
          gnssConstellation: decoded.gnssConstellation ? String(decoded.gnssConstellation) : void 0,
          satellitesCount: decoded.satellitesCount !== void 0 ? Number(decoded.satellitesCount) : void 0,
          sourceType: String(decoded.sourceType || "gps_hardware"),
          timestampUtc: String(decoded.timestampUtc || "")
        };
      }).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Boolean(p.timestampUtc)).sort((a, b) => a.timestampUtc.localeCompare(b.timestampUtc));
      res.json({ entityId, points });
    } catch (err) {
      console.error("GPS history fetch error:", err);
      res.status(500).json({ error: "Unable to fetch route telemetry history." });
    }
  });
  app.post("/api/gps/geofences", trackingSensitiveLimiter.middleware(), async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = geofenceCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Valid geofence parameters required." });
        return;
      }
      const data = parsed.data;
      const accessCheck = ctx.deps?.verifyBusinessAccess ? await ctx.deps.verifyBusinessAccess(
        ctx.firestoreBase,
        caller.token,
        caller.account.uid,
        data.businessId,
        "logistics"
      ) : await ctx.verifyBusinessMemberPermission(
        ctx.firestoreBase,
        caller.token,
        caller.account.uid,
        data.businessId,
        "logistics",
        fetchImpl
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }
      const geofenceId = `gf_${data.businessId.slice(0, 12)}_${Date.now().toString(36)}_${crypto2.randomBytes(3).toString("hex")}`;
      const docFieldsPayload = {
        id: geofenceId,
        businessId: data.businessId,
        ownerId: accessCheck.ownerId,
        name: data.name,
        centerLat: data.centerLat,
        centerLng: data.centerLng,
        radiusMeters: data.radiusMeters,
        alertOnEntry: data.alertOnEntry,
        alertOnExit: data.alertOnExit,
        active: true,
        ...data.corridorOriginLat !== void 0 ? { corridorOriginLat: data.corridorOriginLat } : {},
        ...data.corridorOriginLng !== void 0 ? { corridorOriginLng: data.corridorOriginLng } : {},
        ...data.corridorDestLat !== void 0 ? { corridorDestLat: data.corridorDestLat } : {},
        ...data.corridorDestLng !== void 0 ? { corridorDestLng: data.corridorDestLng } : {},
        ...data.maxRouteDeviationMeters !== void 0 ? { maxRouteDeviationMeters: data.maxRouteDeviationMeters } : {}
      };
      const docPath = `projects/${ctx.projectId}/databases/${ctx.databaseId}/documents/geofences/${encodeURIComponent(geofenceId)}`;
      const fsRes = await fetchImpl(`${ctx.firestoreBase}/documents:commit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${caller.token}`
        },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: docPath,
                fields: encodeFsFields(docFieldsPayload)
              },
              updateTransforms: [
                { fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" },
                { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }
              ]
            }
          ]
        })
      });
      if (!fsRes.ok) {
        res.status(502).json({ error: "Unable to save geofence rule." });
        return;
      }
      const nowIso = new Date(nowFn()).toISOString();
      res.status(201).json({
        geofence: {
          ...docFieldsPayload,
          id: geofenceId,
          createdAt: nowIso,
          updatedAt: nowIso
        }
      });
    } catch (err) {
      console.error("Geofence create error:", err);
      res.status(500).json({ error: "Unable to create geofence." });
    }
  });
  app.delete(
    "/api/gps/geofences/:geofenceId",
    trackingSensitiveLimiter.middleware(),
    async (req, res) => {
      try {
        const caller = await requireVerifiedCaller(req, res);
        if (!caller) return;
        const geofenceId = String(req.params.geofenceId || "").trim();
        const businessId = String(req.query.businessId || req.body?.businessId || "").trim();
        if (!geofenceId || !businessId) {
          res.status(400).json({ error: "geofenceId and businessId are required." });
          return;
        }
        const accessCheck = ctx.deps?.verifyBusinessAccess ? await ctx.deps.verifyBusinessAccess(
          ctx.firestoreBase,
          caller.token,
          caller.account.uid,
          businessId,
          "logistics"
        ) : await ctx.verifyBusinessMemberPermission(
          ctx.firestoreBase,
          caller.token,
          caller.account.uid,
          businessId,
          "logistics",
          fetchImpl
        );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({ error: accessCheck.error });
          return;
        }
        const delRes = await fetchImpl(
          `${ctx.firestoreBase}/documents/geofences/${encodeURIComponent(geofenceId)}`,
          {
            method: "DELETE",
            headers: { Authorization: `Bearer ${caller.token}` }
          }
        );
        if (!delRes.ok && delRes.status !== 404) {
          res.status(502).json({ error: "Unable to delete geofence." });
          return;
        }
        res.json({ ok: true, geofenceId });
      } catch (err) {
        console.error("Geofence delete error:", err);
        res.status(500).json({ error: "Unable to delete geofence." });
      }
    }
  );
  app.get("/api/satellite/config", (_req, res) => {
    const hasGoogleMapsKey = Boolean(
      (process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || "").trim()
    );
    const hasSentinelHub = Boolean(
      (process.env.SENTINEL_HUB_INSTANCE_ID || process.env.COPERNICUS_CLIENT_ID || process.env.VITE_SENTINEL_TILE_URL || "").trim()
    );
    const hasNasaEarthdata = Boolean((process.env.NASA_EARTHDATA_TOKEN || "").trim());
    const hasPlanetLabs = Boolean((process.env.PLANET_API_KEY || "").trim());
    const hasServiceCredentials = Boolean(
      (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_APPLICATION_CREDENTIALS || "").trim()
    );
    res.json({
      imageryDisclaimer: "Satellite imagery provides geographic and environmental context only. It is NOT live vehicle tracking. Live vehicle positions require real GPS/GNSS hardware or consented smartphone telemetry.",
      layers: [
        {
          id: "osm_roadmap",
          name: "OpenStreetMap Roads",
          provider: "OpenStreetMap Foundation",
          type: "roadmap",
          status: "active_builtin",
          requiresCredentials: false
        },
        {
          id: "esri_world_imagery",
          name: "Esri World Imagery (Satellite)",
          provider: "Esri ArcGIS Online",
          type: "satellite",
          status: "active_builtin",
          requiresCredentials: false
        },
        {
          id: "esri_hybrid_labels",
          name: "Esri World Imagery + Labels (Hybrid)",
          provider: "Esri ArcGIS Online",
          type: "hybrid",
          status: "active_builtin",
          requiresCredentials: false
        },
        {
          id: "nasa_gibs_viirs",
          name: "NASA GIBS VIIRS True Color",
          provider: "NASA EOSDIS Worldview",
          type: "earth_observation_overlay",
          status: "active_builtin",
          requiresCredentials: false,
          note: "Global daily Earth observation context layer (typically 2-day composite lag)."
        },
        {
          id: "google_maps_platform",
          name: "Google Maps Satellite / Routes",
          provider: "Google Maps Platform",
          type: "satellite",
          status: hasGoogleMapsKey ? "configured" : "requires_credentials",
          requiresCredentials: true,
          envVar: "VITE_GOOGLE_MAPS_API_KEY"
        },
        {
          id: "copernicus_sentinel_2",
          name: "Copernicus Sentinel-2 / Sentinel Hub",
          provider: "ESA Copernicus",
          type: "earth_observation_overlay",
          status: hasSentinelHub ? "configured" : "requires_credentials",
          requiresCredentials: true,
          envVar: "COPERNICUS_CLIENT_ID / SENTINEL_HUB_INSTANCE_ID / VITE_SENTINEL_TILE_URL"
        },
        {
          id: "nasa_earthdata",
          name: "NASA Earthdata Protected Feeds",
          provider: "NASA EOSDIS",
          type: "earth_observation_overlay",
          status: hasNasaEarthdata ? "configured" : "requires_credentials",
          requiresCredentials: true,
          envVar: "NASA_EARTHDATA_TOKEN"
        },
        {
          id: "planet_labs",
          name: "Planet Labs Corridor Imagery",
          provider: "Planet Labs",
          type: "satellite_geospatial",
          status: hasPlanetLabs ? "configured" : "requires_credentials",
          requiresCredentials: true,
          envVar: "PLANET_API_KEY"
        }
      ],
      hardwareGateway: {
        serviceCredentialsConfigured: hasServiceCredentials,
        requiredEnvVar: "FIREBASE_SERVICE_ACCOUNT_JSON",
        adaptersCount: SUPPORTED_GPS_ADAPTERS.length,
        adapters: SUPPORTED_GPS_ADAPTERS.map((a) => ({
          key: a.key,
          label: a.label,
          webhookPath: a.sampleWebhookPath
        }))
      },
      satelliteProviders: SATELLITE_DATA_PROVIDERS.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        status: p.status
      }))
    });
  });
}

// api/_whatsappRoutes.ts
import crypto3 from "node:crypto";
import { z as z2 } from "zod";

// shared/receiptPdf.ts
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
function sanitizePdfText(raw) {
  return String(raw || "").replace(/[\r\n\t]+/g, " ").replace(/[^\x20-\xFF]/g, "").trim();
}
function truncateToWidth(text, maxChars) {
  const clean = sanitizePdfText(text);
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 3))}...`;
}
async function generateBrandedReceiptPdf(params) {
  const langBase = String(params.language || "en").trim().toLowerCase().split(/[-_]/)[0];
  const labels = langBase === "sw" ? {
    docTitle: "RISITI YA BIASHARA",
    receiptNo: "Namba ya Risiti",
    date: "Tarehe",
    customer: "Mteja",
    payment: "Malipo",
    dueDate: "Mwisho wa Kulipa",
    item: "Bidhaa",
    qty: "Idadi",
    unitPrice: "Bei",
    total: "Jumla",
    subtotal: "Jumla Ndogo",
    discount: "Punguzo",
    tax: "Kodi",
    amountPaid: "Kiasi Kilicholipwa",
    balanceDue: "Baki Linalodaiwa",
    notes: "Maelezo",
    footer: "Risiti Rasmi ya Kidijitali \u2014 Imetengenezwa na NEXORA MAX",
    paid: "IMELIPWA KAMILI",
    partial: "IMELIPWA NUSU",
    unpaid: "HAIJALIPWA"
  } : langBase === "fr" ? {
    docTitle: "RECU COMMERCIAL",
    receiptNo: "N\xB0 Re\xE7u",
    date: "Date",
    customer: "Client",
    payment: "Paiement",
    dueDate: "\xC9ch\xE9ance",
    item: "Article",
    qty: "Qt\xE9",
    unitPrice: "P.U.",
    total: "Total",
    subtotal: "Sous-total",
    discount: "Remise",
    tax: "Taxe",
    amountPaid: "Montant pay\xE9",
    balanceDue: "Solde d\xFB",
    notes: "Notes",
    footer: "Re\xE7u num\xE9rique officiel \u2014 Propuls\xE9 par NEXORA MAX",
    paid: "PAY\xC9",
    partial: "PARTIEL",
    unpaid: "IMPAY\xC9"
  } : {
    docTitle: "BUSINESS RECEIPT",
    receiptNo: "Receipt No",
    date: "Date",
    customer: "Customer",
    payment: "Payment",
    dueDate: "Due Date",
    item: "Item",
    qty: "Qty",
    unitPrice: "Unit Price",
    total: "Total",
    subtotal: "Subtotal",
    discount: "Discount",
    tax: "Tax",
    amountPaid: "Amount Paid",
    balanceDue: "Balance Due",
    notes: "Notes",
    footer: "Verified Digital Business Receipt \u2014 Powered by NEXORA MAX",
    paid: "PAID IN FULL",
    partial: "PARTIALLY PAID",
    unpaid: "UNPAID"
  };
  const doc = await PDFDocument.create();
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const marginX = 42;
  const contentWidth = pageWidth - marginX * 2;
  let embeddedLogo = null;
  if (params.logoBytes && params.logoBytes.byteLength > 0) {
    try {
      const mime = String(params.logoMimeType || "").toLowerCase();
      const isPng = mime.includes("png") || params.logoBytes[0] === 137 && params.logoBytes[1] === 80;
      embeddedLogo = isPng ? await doc.embedPng(params.logoBytes) : await doc.embedJpg(params.logoBytes);
    } catch {
      embeddedLogo = null;
    }
  }
  let page = doc.addPage([pageWidth, pageHeight]);
  const navy = rgb(0.063, 0.106, 0.208);
  const teal = rgb(0.027, 0.608, 0.529);
  const slateDark = rgb(0.118, 0.161, 0.231);
  const slateMuted = rgb(0.392, 0.455, 0.545);
  const borderGray = rgb(0.886, 0.91, 0.941);
  const softBg = rgb(0.969, 0.976, 0.988);
  const emerald = rgb(0.02, 0.588, 0.412);
  const amber = rgb(0.706, 0.325, 0.035);
  const rose = rgb(0.745, 0.071, 0.235);
  const white = rgb(1, 1, 1);
  const headerH = 104;
  page.drawRectangle({
    x: 0,
    y: pageHeight - headerH,
    width: pageWidth,
    height: headerH,
    color: navy
  });
  page.drawRectangle({
    x: 0,
    y: pageHeight - headerH - 4,
    width: pageWidth,
    height: 4,
    color: teal
  });
  const logoSize = 46;
  const logoX = marginX;
  const logoY = pageHeight - headerH + 29;
  if (embeddedLogo) {
    page.drawRectangle({
      x: logoX - 2,
      y: logoY - 2,
      width: logoSize + 4,
      height: logoSize + 4,
      color: white
    });
    page.drawImage(embeddedLogo, {
      x: logoX,
      y: logoY,
      width: logoSize,
      height: logoSize
    });
  } else {
    page.drawRectangle({
      x: logoX,
      y: logoY,
      width: logoSize,
      height: logoSize,
      color: teal
    });
    const initials = sanitizePdfText(params.businessName || "NX").split(/\s+/).slice(0, 2).map((w) => w[0] || "").join("").toUpperCase() || "NX";
    page.drawText(initials, {
      x: logoX + (initials.length > 1 ? 11 : 17),
      y: logoY + 17,
      size: 16,
      font: fontBold,
      color: white
    });
  }
  const bizTextX = logoX + logoSize + 14;
  page.drawText(truncateToWidth(params.businessName || "NEXORA MAX Business", 32), {
    x: bizTextX,
    y: pageHeight - 48,
    size: 16,
    font: fontBold,
    color: white
  });
  const subParts = [params.businessSubtitle, params.businessLocation, params.businessPhone].map((v) => sanitizePdfText(v)).filter(Boolean);
  if (subParts.length > 0) {
    page.drawText(truncateToWidth(subParts.join("  |  "), 56), {
      x: bizTextX,
      y: pageHeight - 66,
      size: 9,
      font: fontRegular,
      color: rgb(0.79, 0.85, 0.92)
    });
  }
  page.drawText("NEXORA MAX", {
    x: bizTextX,
    y: pageHeight - 84,
    size: 8.5,
    font: fontBold,
    color: rgb(0.45, 0.92, 0.85)
  });
  const rightAnchor = pageWidth - marginX;
  const docTitleText = labels.docTitle;
  const docTitleWidth = fontBold.widthOfTextAtSize(docTitleText, 11);
  page.drawText(docTitleText, {
    x: rightAnchor - docTitleWidth,
    y: pageHeight - 42,
    size: 11,
    font: fontBold,
    color: rgb(0.45, 0.92, 0.85)
  });
  const recNoText = truncateToWidth(params.receiptNumber, 24);
  const recNoWidth = fontBold.widthOfTextAtSize(recNoText, 14);
  page.drawText(recNoText, {
    x: rightAnchor - recNoWidth,
    y: pageHeight - 62,
    size: 14,
    font: fontBold,
    color: white
  });
  const dateLine = sanitizePdfText(
    `${params.saleDateTime || params.saleDate}${params.timezone ? ` (${params.timezone})` : ""}`
  );
  const dateWidth = fontRegular.widthOfTextAtSize(dateLine, 8.5);
  page.drawText(dateLine, {
    x: rightAnchor - dateWidth,
    y: pageHeight - 80,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.79, 0.85, 0.92)
  });
  let cursorY = pageHeight - headerH - 28;
  page.drawRectangle({
    x: marginX,
    y: cursorY - 56,
    width: contentWidth,
    height: 62,
    color: softBg,
    borderColor: borderGray,
    borderWidth: 1
  });
  page.drawText(labels.customer.toUpperCase(), {
    x: marginX + 14,
    y: cursorY - 12,
    size: 8,
    font: fontBold,
    color: slateMuted
  });
  page.drawText(truncateToWidth(params.customerName || "Walk-in Customer", 36), {
    x: marginX + 14,
    y: cursorY - 28,
    size: 11.5,
    font: fontBold,
    color: slateDark
  });
  if (params.customerPhone) {
    page.drawText(truncateToWidth(params.customerPhone, 30), {
      x: marginX + 14,
      y: cursorY - 43,
      size: 9,
      font: fontRegular,
      color: slateMuted
    });
  }
  const statusText = params.paymentStatus === "paid" ? labels.paid : params.paymentStatus === "partial" ? labels.partial : labels.unpaid;
  const statusColor = params.paymentStatus === "paid" ? emerald : params.paymentStatus === "partial" ? amber : rose;
  const statusLabelHdr = labels.payment.toUpperCase();
  const statusLabelHdrW = fontBold.widthOfTextAtSize(statusLabelHdr, 8);
  page.drawText(statusLabelHdr, {
    x: rightAnchor - 14 - statusLabelHdrW,
    y: cursorY - 12,
    size: 8,
    font: fontBold,
    color: slateMuted
  });
  const stW = fontBold.widthOfTextAtSize(statusText, 11);
  page.drawText(statusText, {
    x: rightAnchor - 14 - stW,
    y: cursorY - 28,
    size: 11,
    font: fontBold,
    color: statusColor
  });
  const methodText = sanitizePdfText(params.paymentMethodLabel);
  const methodW = fontRegular.widthOfTextAtSize(methodText, 9);
  page.drawText(methodText, {
    x: rightAnchor - 14 - methodW,
    y: cursorY - 43,
    size: 9,
    font: fontRegular,
    color: slateMuted
  });
  cursorY -= 78;
  const drawTableHeader = (yPos) => {
    page.drawRectangle({
      x: marginX,
      y: yPos - 22,
      width: contentWidth,
      height: 24,
      color: navy
    });
    page.drawText(labels.item, {
      x: marginX + 10,
      y: yPos - 14,
      size: 9,
      font: fontBold,
      color: white
    });
    page.drawText(labels.qty, {
      x: marginX + 275,
      y: yPos - 14,
      size: 9,
      font: fontBold,
      color: white
    });
    const upHdrW = fontBold.widthOfTextAtSize(labels.unitPrice, 9);
    page.drawText(labels.unitPrice, {
      x: marginX + 410 - upHdrW,
      y: yPos - 14,
      size: 9,
      font: fontBold,
      color: white
    });
    const totHdrW = fontBold.widthOfTextAtSize(labels.total, 9);
    page.drawText(labels.total, {
      x: rightAnchor - 10 - totHdrW,
      y: yPos - 14,
      size: 9,
      font: fontBold,
      color: white
    });
    return yPos - 24;
  };
  cursorY = drawTableHeader(cursorY);
  for (let idx = 0; idx < params.items.length; idx += 1) {
    const item = params.items[idx];
    if (cursorY < 165) {
      page = doc.addPage([pageWidth, pageHeight]);
      cursorY = pageHeight - 54;
      cursorY = drawTableHeader(cursorY);
    }
    const rowHeight = 24;
    if (idx % 2 === 1) {
      page.drawRectangle({
        x: marginX,
        y: cursorY - rowHeight,
        width: contentWidth,
        height: rowHeight,
        color: softBg
      });
    }
    page.drawLine({
      start: { x: marginX, y: cursorY - rowHeight },
      end: { x: rightAnchor, y: cursorY - rowHeight },
      thickness: 0.5,
      color: borderGray
    });
    const nameStr = truncateToWidth(`${idx + 1}. ${item.productName}`, 40);
    page.drawText(nameStr, {
      x: marginX + 10,
      y: cursorY - 15,
      size: 9.5,
      font: fontRegular,
      color: slateDark
    });
    const qtyStr = truncateToWidth(`${item.quantity}${item.unit ? ` ${item.unit}` : ""}`, 14);
    page.drawText(qtyStr, {
      x: marginX + 275,
      y: cursorY - 15,
      size: 9.5,
      font: fontRegular,
      color: slateDark
    });
    const upStr = truncateToWidth(item.unitPriceLabel, 18);
    const upW = fontRegular.widthOfTextAtSize(upStr, 9.5);
    page.drawText(upStr, {
      x: marginX + 410 - upW,
      y: cursorY - 15,
      size: 9.5,
      font: fontRegular,
      color: slateDark
    });
    const lineStr = truncateToWidth(item.lineTotalLabel, 20);
    const lineW = fontBold.widthOfTextAtSize(lineStr, 9.5);
    page.drawText(lineStr, {
      x: rightAnchor - 10 - lineW,
      y: cursorY - 15,
      size: 9.5,
      font: fontBold,
      color: slateDark
    });
    cursorY -= rowHeight;
  }
  if (cursorY < 170) {
    page = doc.addPage([pageWidth, pageHeight]);
    cursorY = pageHeight - 60;
  }
  cursorY -= 16;
  const summaryWidth = 240;
  const summaryX = rightAnchor - summaryWidth;
  const drawSummaryRow = (label, val, opts) => {
    if (opts?.topBorder) {
      page.drawLine({
        start: { x: summaryX, y: cursorY + 8 },
        end: { x: rightAnchor, y: cursorY + 8 },
        thickness: 1,
        color: borderGray
      });
      cursorY -= 6;
    }
    const f = opts?.bold ? fontBold : fontRegular;
    const sz = opts?.bold ? 11 : 9.5;
    const col = opts?.color || slateDark;
    page.drawText(sanitizePdfText(label), {
      x: summaryX,
      y: cursorY - 6,
      size: sz,
      font: f,
      color: col
    });
    const cleanVal = sanitizePdfText(val);
    const vw = f.widthOfTextAtSize(cleanVal, sz);
    page.drawText(cleanVal, {
      x: rightAnchor - vw,
      y: cursorY - 6,
      size: sz,
      font: f,
      color: col
    });
    cursorY -= opts?.bold ? 20 : 16;
  };
  drawSummaryRow(labels.subtotal, params.subtotalLabel, { color: slateMuted });
  if (params.discountLabel) {
    drawSummaryRow(labels.discount, params.discountLabel, { color: slateMuted });
  }
  if (params.taxLabel) {
    drawSummaryRow(labels.tax, params.taxLabel, { color: slateMuted });
  }
  drawSummaryRow(labels.total, params.totalLabel, { bold: true, topBorder: true });
  drawSummaryRow(labels.amountPaid, params.amountPaidLabel, { color: emerald });
  if (params.balanceDueLabel) {
    drawSummaryRow(labels.balanceDue, params.balanceDueLabel, { bold: true, color: amber });
  }
  if (params.dueDate && params.balanceDueLabel) {
    page.drawText(sanitizePdfText(`${labels.dueDate}: ${params.dueDate}`), {
      x: marginX,
      y: cursorY + 28,
      size: 9,
      font: fontBold,
      color: amber
    });
  }
  if (params.notes) {
    page.drawText(truncateToWidth(`${labels.notes}: ${params.notes}`, 85), {
      x: marginX,
      y: Math.max(76, cursorY - 10),
      size: 8.5,
      font: fontRegular,
      color: slateMuted
    });
  }
  page.drawLine({
    start: { x: marginX, y: 52 },
    end: { x: rightAnchor, y: 52 },
    thickness: 0.75,
    color: borderGray
  });
  page.drawText(labels.footer, {
    x: marginX,
    y: 36,
    size: 8.5,
    font: fontBold,
    color: teal
  });
  const genText = sanitizePdfText(`ID: ${params.receiptNumber}`);
  const genW = fontRegular.widthOfTextAtSize(genText, 8);
  page.drawText(genText, {
    x: rightAnchor - genW,
    y: 36,
    size: 8,
    font: fontRegular,
    color: slateMuted
  });
  return doc.save();
}

// shared/whatsappEngine.ts
var WHATSAPP_CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1e3;
var WHATSAPP_TEMPLATE_NAMES = {
  shipment_created: "nexora_shipment_registered",
  picked_up: "nexora_shipment_picked_up",
  in_transit: "nexora_shipment_in_transit",
  out_for_delivery: "nexora_shipment_approaching_destination",
  delayed: "nexora_shipment_delayed",
  delivered: "nexora_shipment_delivered"
};
var OPT_OUT_KEYWORDS = /* @__PURE__ */ new Set([
  "STOP",
  "STOPALL",
  "UNSUBSCRIBE",
  "CANCEL",
  "END",
  "QUIT",
  "ACHA",
  "ONDOA",
  "SIMAMISHA"
]);
var OPT_IN_KEYWORDS = /* @__PURE__ */ new Set(["START", "UNSTOP", "RESUME", "ANZA", "ENDELEA"]);
function normalizeWhatsAppPhone(rawPhone, defaultDialCode) {
  if (!rawPhone) return null;
  let cleaned = String(rawPhone).trim();
  if (!cleaned) return null;
  const hasPlus = cleaned.startsWith("+");
  const digitsOnly = cleaned.replace(/\D/g, "");
  if (!digitsOnly) return null;
  let finalDigits = digitsOnly;
  if (!hasPlus) {
    if (finalDigits.startsWith("00") && finalDigits.length > 9) {
      finalDigits = finalDigits.slice(2);
    } else if (finalDigits.startsWith("0") && defaultDialCode) {
      const dialDigits = String(defaultDialCode).replace(/\D/g, "");
      if (dialDigits) {
        finalDigits = `${dialDigits}${finalDigits.slice(1)}`;
      }
    } else if (defaultDialCode && finalDigits.length >= 7 && finalDigits.length <= 10) {
      const dialDigits = String(defaultDialCode).replace(/\D/g, "");
      if (dialDigits && !finalDigits.startsWith(dialDigits)) {
        finalDigits = `${dialDigits}${finalDigits}`;
      }
    }
  }
  if (finalDigits.length < 8 || finalDigits.length > 15) {
    return null;
  }
  if (/^0+$/.test(finalDigits)) {
    return null;
  }
  return `+${finalDigits}`;
}
function formatWhatsAppPhoneDigits(rawPhone, defaultDialCode) {
  const e164 = normalizeWhatsAppPhone(rawPhone, defaultDialCode);
  return e164 ? e164.slice(1) : null;
}
function maskPhoneForDisplay(rawPhone) {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.length < 4) return "***";
  return `+***${digits.slice(-4)}`;
}
function detectWhatsAppOptOutKeyword(text) {
  if (!text) return false;
  const firstToken = text.trim().toUpperCase().split(/[\s.,!?]+/)[0];
  return Boolean(firstToken && OPT_OUT_KEYWORDS.has(firstToken));
}
function detectWhatsAppOptInKeyword(text) {
  if (!text) return false;
  const firstToken = text.trim().toUpperCase().split(/[\s.,!?]+/)[0];
  return Boolean(firstToken && OPT_IN_KEYWORDS.has(firstToken));
}
function isWithinCustomerServiceWindow(lastInboundAtIso, nowMs = Date.now()) {
  if (!lastInboundAtIso) return false;
  const parsed = Date.parse(lastInboundAtIso);
  if (!Number.isFinite(parsed)) return false;
  const diff = nowMs - parsed;
  return diff >= 0 && diff <= WHATSAPP_CUSTOMER_SERVICE_WINDOW_MS;
}
function mapLanguageToWhatsAppTemplateLocale(language) {
  const base = String(language || "en").trim().toLowerCase().split(/[-_]/)[0];
  if (base === "sw") return "sw";
  if (base === "fr") return "fr";
  return "en_US";
}
function clampParam(value, fallback, maxLen = 120) {
  const trimmed = String(value || "").trim().replace(/[\r\n\t]+/g, " ");
  return (trimmed || fallback).slice(0, maxLen);
}
function buildWhatsAppTrackingTextMessage(params) {
  const baseLang = String(params.language || "sw").trim().toLowerCase().split(/[-_]/)[0];
  const code = params.trackingCode.trim().toUpperCase();
  const biz = clampParam(params.businessName, "NEXORA MAX", 80);
  const recipient = clampParam(params.recipientName, "", 80);
  const route = clampParam(params.routeLabel, "", 120);
  if (baseLang === "sw") {
    const greeting2 = recipient ? `Habari ${recipient}, ` : "Habari, ";
    return `${greeting2}mzigo wako kutoka *${biz}* umesajiliwa na uko tayari kufuatiliwa.
Namba ya Mzigo: *${code}*
` + (route ? `Njia: ${route}
` : "") + `Fuatilia mubashara hapa: ${params.trackingUrl}
Jibu STOP kusitisha taarifa za WhatsApp.`;
  }
  if (baseLang === "fr") {
    const greeting2 = recipient ? `Bonjour ${recipient}, ` : "Bonjour, ";
    return `${greeting2}votre exp\xE9dition de *${biz}* est enregistr\xE9e.
Num\xE9ro de suivi : *${code}*
` + (route ? `Itin\xE9raire : ${route}
` : "") + `Suivre en direct : ${params.trackingUrl}
R\xE9pondez STOP pour arr\xEAter ces messages.`;
  }
  const greeting = recipient ? `Hello ${recipient}, ` : "Hello, ";
  return `${greeting}your shipment from *${biz}* has been registered.
Tracking Number: *${code}*
` + (route ? `Route: ${route}
` : "") + `Track live here: ${params.trackingUrl}
Reply STOP to opt out of WhatsApp updates.`;
}
function buildWhatsAppTemplatePayload(params) {
  const templateName = WHATSAPP_TEMPLATE_NAMES[params.milestone];
  const languageCode = mapLanguageToWhatsAppTemplateLocale(params.language);
  const trackingUpper = clampParam(params.trackingCode, "NXR-TRACK", 64).toUpperCase();
  const recipient = clampParam(params.recipientName, "Customer", 80);
  const business = clampParam(params.businessName, "NEXORA MAX", 80);
  const route = clampParam(params.routeLabel, "Active Corridor", 120);
  const location = clampParam(params.locationLabel, route, 120);
  const url = clampParam(params.trackingUrl, `https://nexora-max-ebon.vercel.app/track/${trackingUpper}`, 300);
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: params.toDigits,
    type: "template",
    template: {
      name: templateName,
      language: { code: languageCode },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: recipient },
            { type: "text", text: trackingUpper },
            { type: "text", text: business },
            { type: "text", text: location },
            { type: "text", text: url }
          ]
        }
      ]
    }
  };
}
var WHATSAPP_BUSINESS_TEMPLATE_NAMES = {
  receipt: "nexora_business_receipt",
  debt_reminder: "nexora_debt_payment_reminder",
  debt_payment_confirmation: "nexora_debt_payment_confirmation",
  inventory_share: "nexora_inventory_list_share",
  connect_message: "nexora_customer_connect_update"
};
function buildWhatsAppConversationId(businessId, phoneHash) {
  const cleanBiz = String(businessId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 60);
  const cleanHash = String(phoneHash || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32);
  return `waconv_${cleanBiz}_${cleanHash}`;
}
function normalizeLang3(language) {
  const base = String(language || "en").trim().toLowerCase().split(/[-_]/)[0];
  if (base === "sw") return "sw";
  if (base === "fr") return "fr";
  return "en";
}
function buildWhatsAppReceiptTextMessage(params) {
  const lang = normalizeLang3(params.language);
  const biz = clampParam(params.businessName, "NEXORA MAX Business", 80);
  const recNo = clampParam(params.receiptNumber, "RCPT", 48);
  const cust = clampParam(params.customerName, "Customer", 80);
  const custPhone = params.customerPhone ? clampParam(params.customerPhone, "", 32) : "";
  const dtLabel = params.saleTimeLabel ? `${params.saleDate} ${params.saleTimeLabel}` : params.saleDate;
  const statusText = lang === "sw" ? params.paymentStatus === "paid" ? "IMELIPWA KAMILI" : params.paymentStatus === "partial" ? "IMELIPWA NUSU" : "HAIJALIPWA" : lang === "fr" ? params.paymentStatus === "paid" ? "PAY\xC9" : params.paymentStatus === "partial" ? "PAIEMENT PARTIEL" : "IMPAY\xC9" : params.paymentStatus === "paid" ? "PAID" : params.paymentStatus === "partial" ? "PARTIALLY PAID" : "UNPAID";
  const maxLines = 18;
  const shownItems = params.items.slice(0, maxLines);
  const extraCount = Math.max(0, params.items.length - maxLines);
  const itemLines = shownItems.map(
    (it, i) => `${i + 1}. ${clampParam(it.productName, "Item", 60)} \u2014 ${it.quantity}${it.unit ? ` ${it.unit}` : ""} \xD7 ${it.unitPriceLabel} = ${it.lineTotalLabel}`
  );
  if (extraCount > 0) {
    itemLines.push(
      lang === "sw" ? `...na bidhaa nyingine ${extraCount} (tazama PDF iliyoambatanishwa)` : lang === "fr" ? `...et ${extraCount} autre(s) article(s) (voir le PDF joint)` : `...and ${extraCount} more item(s) (see attached PDF)`
    );
  }
  if (lang === "sw") {
    return [
      `\u{1F9FE} *RISITI YA BIASHARA \u2014 ${biz}*`,
      `_Imethibitishwa na NEXORA MAX_`,
      `Namba ya Risiti: *${recNo}*`,
      `Tarehe & Muda: ${dtLabel}`,
      `Mteja: ${cust}${custPhone ? ` (${custPhone})` : ""}`,
      `Hali ya Malipo: *${statusText}*${params.paymentMethodLabel ? ` (${params.paymentMethodLabel})` : ""}`,
      "",
      `*Bidhaa:*`,
      ...itemLines,
      "",
      `Jumla Kuu: *${params.totalLabel}*`,
      `Kiasi Kilicholipwa: ${params.amountPaidLabel}`,
      ...params.balanceDueLabel ? [`Baki Linalodaiwa: *${params.balanceDueLabel}*`] : [],
      "",
      `Asante kwa kufanya biashara nasi! Jibu STOP kusitisha taarifa.`
    ].join("\n");
  }
  if (lang === "fr") {
    return [
      `\u{1F9FE} *RE\xC7U COMMERCIAL \u2014 ${biz}*`,
      `_Propuls\xE9 par NEXORA MAX_`,
      `N\xB0 de re\xE7u : *${recNo}*`,
      `Date et heure : ${dtLabel}`,
      `Client : ${cust}${custPhone ? ` (${custPhone})` : ""}`,
      `Statut : *${statusText}*${params.paymentMethodLabel ? ` (${params.paymentMethodLabel})` : ""}`,
      "",
      `*Articles :*`,
      ...itemLines,
      "",
      `Total : *${params.totalLabel}*`,
      `Montant pay\xE9 : ${params.amountPaidLabel}`,
      ...params.balanceDueLabel ? [`Solde restant : *${params.balanceDueLabel}*`] : [],
      "",
      `Merci pour votre confiance ! R\xE9pondez STOP pour vous d\xE9sabonner.`
    ].join("\n");
  }
  return [
    `\u{1F9FE} *BUSINESS RECEIPT \u2014 ${biz}*`,
    `_Powered by NEXORA MAX_`,
    `Receipt No: *${recNo}*`,
    `Date & Time: ${dtLabel}`,
    `Customer: ${cust}${custPhone ? ` (${custPhone})` : ""}`,
    `Payment Status: *${statusText}*${params.paymentMethodLabel ? ` (${params.paymentMethodLabel})` : ""}`,
    "",
    `*Items:*`,
    ...itemLines,
    "",
    `Total Amount: *${params.totalLabel}*`,
    `Amount Paid: ${params.amountPaidLabel}`,
    ...params.balanceDueLabel ? [`Balance Due: *${params.balanceDueLabel}*`] : [],
    "",
    `Thank you for your business! Reply STOP to opt out.`
  ].join("\n");
}
function buildWhatsAppDebtReminderTextMessage(params) {
  const lang = normalizeLang3(params.language);
  const biz = clampParam(params.businessName, "NEXORA MAX Business", 80);
  const debtor = clampParam(params.debtorName, "Customer", 80);
  const days = Math.abs(Math.round(params.daysDelta || 0));
  if (lang === "sw") {
    const urgencyLine2 = params.isOverdue ? `Kikumbusho: Deni limepita muda wa malipo kwa siku *${days}* (Tarehe ya mwisho ilikuwa ${params.dueDate}).` : `Kikumbusho cha kirafiki: Tarehe ya malipo ni *${params.dueDate}*.`;
    return [
      `Habari ${debtor},`,
      `Hili ni tangazo kutoka *${biz}* kupitia *NEXORA MAX*.`,
      urgencyLine2,
      `Kiasi Kinachodaiwa: *${params.remainingBalanceLabel}*`,
      ...params.invoiceNumber ? [`Kumbukumbu ya Ankara: ${params.invoiceNumber}`] : [],
      ...params.customNote ? [clampParam(params.customNote, "", 160)] : [],
      `Tafadhali wasiliana nasi ukishakamilisha malipo. Jibu STOP kusitisha vikumbusho.`
    ].join("\n");
  }
  if (lang === "fr") {
    const urgencyLine2 = params.isOverdue ? `Rappel : ce solde est en retard de *${days}* jour(s) (\xE9ch\xE9ance le ${params.dueDate}).` : `Rappel courtois : la date d'\xE9ch\xE9ance est le *${params.dueDate}*.`;
    return [
      `Bonjour ${debtor},`,
      `Message de *${biz}* via *NEXORA MAX*.`,
      urgencyLine2,
      `Solde restant d\xFB : *${params.remainingBalanceLabel}*`,
      ...params.invoiceNumber ? [`R\xE9f\xE9rence facture : ${params.invoiceNumber}`] : [],
      ...params.customNote ? [clampParam(params.customNote, "", 160)] : [],
      `Merci de nous informer d\xE8s le r\xE8glement effectu\xE9. R\xE9pondez STOP pour vous d\xE9sabonner.`
    ].join("\n");
  }
  const urgencyLine = params.isOverdue ? `Reminder: this balance is overdue by *${days}* day(s) (due date was ${params.dueDate}).` : `Friendly reminder: payment is due on *${params.dueDate}*.`;
  return [
    `Hello ${debtor},`,
    `This is a payment reminder from *${biz}* via *NEXORA MAX*.`,
    urgencyLine,
    `Remaining Balance Due: *${params.remainingBalanceLabel}*`,
    ...params.invoiceNumber ? [`Invoice Ref: ${params.invoiceNumber}`] : [],
    ...params.customNote ? [clampParam(params.customNote, "", 160)] : [],
    `Please reply once payment is sent. Reply STOP to opt out.`
  ].join("\n");
}
function buildWhatsAppDebtPaymentConfirmTextMessage(params) {
  const lang = normalizeLang3(params.language);
  const biz = clampParam(params.businessName, "NEXORA MAX Business", 80);
  const debtor = clampParam(params.debtorName, "Customer", 80);
  if (lang === "sw") {
    return [
      `\u2705 *UTHIBITISHO WA MALIPO \u2014 ${biz}*`,
      `Habari ${debtor}, tumepokea malipo yako ya *${params.amountPaidLabel}*.`,
      `Tarehe: ${params.paymentDate}${params.paymentMethodLabel ? ` (${params.paymentMethodLabel})` : ""}`,
      ...params.invoiceNumber ? [`Kumbukumbu: ${params.invoiceNumber}`] : [],
      params.isSettled ? `Hali ya Deni: *LIMELIPWA KAMILI (Baki: ${params.remainingBalanceLabel})* \u{1F389}` : `Salio Linalobaki: *${params.remainingBalanceLabel}*`,
      `Asante! \u2014 _NEXORA MAX_`
    ].join("\n");
  }
  if (lang === "fr") {
    return [
      `\u2705 *CONFIRMATION DE PAIEMENT \u2014 ${biz}*`,
      `Bonjour ${debtor}, nous avons bien re\xE7u votre paiement de *${params.amountPaidLabel}*.`,
      `Date : ${params.paymentDate}${params.paymentMethodLabel ? ` (${params.paymentMethodLabel})` : ""}`,
      ...params.invoiceNumber ? [`R\xE9f\xE9rence : ${params.invoiceNumber}`] : [],
      params.isSettled ? `Statut : *ENTI\xC8REMENT SOLD\xC9 (Reste : ${params.remainingBalanceLabel})* \u{1F389}` : `Nouveau solde restant : *${params.remainingBalanceLabel}*`,
      `Merci ! \u2014 _NEXORA MAX_`
    ].join("\n");
  }
  return [
    `\u2705 *PAYMENT CONFIRMATION \u2014 ${biz}*`,
    `Hello ${debtor}, we have received your payment of *${params.amountPaidLabel}*.`,
    `Date: ${params.paymentDate}${params.paymentMethodLabel ? ` (${params.paymentMethodLabel})` : ""}`,
    ...params.invoiceNumber ? [`Reference: ${params.invoiceNumber}`] : [],
    params.isSettled ? `Status: *FULLY PAID (Remaining: ${params.remainingBalanceLabel})* \u{1F389}` : `Updated Remaining Balance: *${params.remainingBalanceLabel}*`,
    `Thank you! \u2014 _NEXORA MAX_`
  ].join("\n");
}
function buildWhatsAppInventoryShareTextMessage(params) {
  const lang = normalizeLang3(params.language);
  const biz = clampParam(params.businessName, "NEXORA MAX Business", 80);
  const header = params.title ? clampParam(params.title, biz, 80) : lang === "sw" ? `Orodha ya Bidhaa \u2014 ${biz}` : lang === "fr" ? `Catalogue de Produits \u2014 ${biz}` : `Product & Price List \u2014 ${biz}`;
  const capped = params.items.slice(0, 30);
  const extra = Math.max(0, params.items.length - 30);
  const lines = capped.map(
    (item, idx) => `${idx + 1}. *${clampParam(item.name, "Product", 60)}* \u2014 ${item.quantity}${item.unit ? ` ${item.unit}` : ""} | ${item.priceLabel}`
  );
  if (extra > 0) {
    lines.push(
      lang === "sw" ? `...na bidhaa nyingine ${extra}` : lang === "fr" ? `...et ${extra} autre(s) article(s)` : `...and ${extra} more product(s)`
    );
  }
  return [
    `\u{1F4E6} *${header}*`,
    `_NEXORA MAX_`,
    "",
    ...lines,
    ...params.note ? ["", clampParam(params.note, "", 180)] : []
  ].join("\n");
}
function buildWhatsAppBusinessTemplatePayload(params) {
  const templateName = WHATSAPP_BUSINESS_TEMPLATE_NAMES[params.templateKey];
  const languageCode = mapLanguageToWhatsAppTemplateLocale(params.language);
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: params.toDigits,
    type: "template",
    template: {
      name: templateName,
      language: { code: languageCode },
      components: [
        {
          type: "body",
          parameters: params.bodyParameters.slice(0, 6).map((val, i) => ({
            type: "text",
            text: clampParam(val, i === 0 ? "Customer" : "NEXORA MAX", 200)
          }))
        }
      ]
    }
  };
}

// api/_whatsappRoutes.ts
var BUSINESS_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
var sendTrackingSchema = z2.object({
  businessId: z2.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
  shipmentId: z2.string().trim().min(1).max(128),
  trackingCode: z2.string().trim().max(64).optional(),
  customerPhone: z2.string().trim().min(5).max(32),
  dialCode: z2.string().trim().max(8).optional(),
  recipientName: z2.string().trim().max(120).optional(),
  businessName: z2.string().trim().max(120).optional(),
  routeLabel: z2.string().trim().max(160).optional(),
  publicUrl: z2.string().trim().max(400).optional(),
  consentGranted: z2.boolean(),
  language: z2.string().trim().max(16).optional(),
  messageMode: z2.enum(["template", "text"]).optional(),
  idempotencyKey: z2.string().trim().max(160).optional()
});
var notifyMilestoneSchema = z2.object({
  businessId: z2.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
  shipmentId: z2.string().trim().min(1).max(128),
  trackingCode: z2.string().trim().max(64).optional(),
  milestone: z2.enum([
    "shipment_created",
    "picked_up",
    "in_transit",
    "out_for_delivery",
    "delayed",
    "delivered"
  ]),
  customerPhone: z2.string().trim().min(5).max(32),
  dialCode: z2.string().trim().max(8).optional(),
  recipientName: z2.string().trim().max(120).optional(),
  businessName: z2.string().trim().max(120).optional(),
  locationLabel: z2.string().trim().max(160).optional(),
  routeLabel: z2.string().trim().max(160).optional(),
  publicUrl: z2.string().trim().max(400).optional(),
  consentGranted: z2.boolean(),
  language: z2.string().trim().max(16).optional()
});
var receiptItemSchema = z2.object({
  productName: z2.string().trim().min(1).max(140),
  sku: z2.string().trim().max(64).optional(),
  quantity: z2.number().finite().positive(),
  unit: z2.string().trim().max(32).optional(),
  unitPriceLabel: z2.string().trim().min(1).max(60),
  lineTotalLabel: z2.string().trim().min(1).max(60)
});
var sendReceiptSchema = z2.object({
  businessId: z2.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
  saleId: z2.string().trim().min(1).max(128),
  receiptNumber: z2.string().trim().min(1).max(64),
  businessName: z2.string().trim().min(1).max(120),
  businessSubtitle: z2.string().trim().max(160).optional(),
  businessPhone: z2.string().trim().max(40).optional(),
  businessLocation: z2.string().trim().max(160).optional(),
  businessLogoUrl: z2.string().trim().max(1200).optional(),
  customerName: z2.string().trim().min(1).max(120),
  customerPhone: z2.string().trim().min(5).max(32),
  dialCode: z2.string().trim().max(8).optional(),
  saleDate: z2.string().trim().min(4).max(32),
  saleDateTime: z2.string().trim().max(64).optional(),
  timezone: z2.string().trim().max(64).optional(),
  paymentStatus: z2.enum(["paid", "partial", "unpaid"]),
  paymentMethodLabel: z2.string().trim().min(1).max(60),
  items: z2.array(receiptItemSchema).min(1).max(100),
  subtotalLabel: z2.string().trim().min(1).max(60),
  discountLabel: z2.string().trim().max(60).optional(),
  taxLabel: z2.string().trim().max(60).optional(),
  totalLabel: z2.string().trim().min(1).max(60),
  amountPaidLabel: z2.string().trim().min(1).max(60),
  balanceDueLabel: z2.string().trim().max(60).optional(),
  dueDate: z2.string().trim().max(32).optional(),
  notes: z2.string().trim().max(500).optional(),
  consentGranted: z2.boolean(),
  attachPdf: z2.boolean().optional(),
  language: z2.string().trim().max(16).optional(),
  idempotencyKey: z2.string().trim().max(160).optional()
});
var sendDebtSchema = z2.object({
  businessId: z2.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
  debtId: z2.string().trim().min(1).max(128),
  kind: z2.enum(["reminder", "payment_confirmation"]).default("reminder"),
  businessName: z2.string().trim().min(1).max(120),
  debtorName: z2.string().trim().min(1).max(120),
  customerPhone: z2.string().trim().min(5).max(32),
  dialCode: z2.string().trim().max(8).optional(),
  remainingBalanceLabel: z2.string().trim().min(1).max(60),
  dueDate: z2.string().trim().max(32).optional(),
  isOverdue: z2.boolean().optional(),
  daysDelta: z2.number().finite().optional(),
  invoiceNumber: z2.string().trim().max(64).optional(),
  customNote: z2.string().trim().max(240).optional(),
  amountPaidLabel: z2.string().trim().max(60).optional(),
  isSettled: z2.boolean().optional(),
  paymentDate: z2.string().trim().max(32).optional(),
  paymentMethodLabel: z2.string().trim().max(60).optional(),
  consentGranted: z2.boolean(),
  language: z2.string().trim().max(16).optional(),
  idempotencyKey: z2.string().trim().max(160).optional()
});
var sendInventorySchema = z2.object({
  businessId: z2.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
  businessName: z2.string().trim().min(1).max(120),
  customerPhone: z2.string().trim().min(5).max(32),
  dialCode: z2.string().trim().max(8).optional(),
  recipientName: z2.string().trim().max(120).optional(),
  title: z2.string().trim().max(120).optional(),
  note: z2.string().trim().max(240).optional(),
  relatedEntityId: z2.string().trim().max(128).optional(),
  items: z2.array(
    z2.object({
      name: z2.string().trim().min(1).max(140),
      quantity: z2.number().finite().min(0),
      unit: z2.string().trim().max(32).optional(),
      priceLabel: z2.string().trim().min(1).max(60)
    })
  ).min(1).max(60),
  consentGranted: z2.boolean(),
  language: z2.string().trim().max(16).optional(),
  idempotencyKey: z2.string().trim().max(160).optional()
});
var sendConnectMessageSchema = z2.object({
  businessId: z2.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
  businessName: z2.string().trim().max(120).optional(),
  conversationId: z2.string().trim().max(160).optional(),
  customerPhone: z2.string().trim().min(5).max(32),
  dialCode: z2.string().trim().max(8).optional(),
  customerName: z2.string().trim().max(120).optional(),
  text: z2.string().trim().max(4096).optional(),
  mediaUrl: z2.string().trim().max(1200).optional(),
  mediaType: z2.enum(["document", "image"]).optional(),
  filename: z2.string().trim().max(140).optional(),
  messageMode: z2.enum(["auto", "text", "template"]).optional(),
  consentGranted: z2.boolean(),
  language: z2.string().trim().max(16).optional(),
  idempotencyKey: z2.string().trim().max(160).optional()
});
var retryMessageSchema = z2.object({
  businessId: z2.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX)
});
var optOutSchema = z2.object({
  businessId: z2.string().trim().min(1).max(128).regex(BUSINESS_ID_REGEX),
  customerPhone: z2.string().trim().min(5).max(32),
  dialCode: z2.string().trim().max(8).optional(),
  optedOut: z2.boolean(),
  reason: z2.string().trim().max(240).optional()
});
function cleanEnvVal(raw) {
  return String(raw || "").trim().replace(/^["']|["']$/g, "");
}
function resolveWhatsAppEnvConfig(override) {
  const rawAppUrl = cleanEnvVal(override?.appUrl ?? process.env.APP_URL);
  const safeAppUrl = rawAppUrl && rawAppUrl !== "MY_APP_URL" && /^https?:\/\//i.test(rawAppUrl) ? rawAppUrl.replace(/\/+$/, "") : "https://nexora-max-ebon.vercel.app";
  const rawVersion = cleanEnvVal(override?.apiVersion ?? process.env.WHATSAPP_API_VERSION);
  return {
    accessToken: cleanEnvVal(override?.accessToken ?? process.env.WHATSAPP_ACCESS_TOKEN),
    phoneNumberId: cleanEnvVal(override?.phoneNumberId ?? process.env.WHATSAPP_PHONE_NUMBER_ID),
    businessAccountId: cleanEnvVal(
      override?.businessAccountId ?? process.env.WHATSAPP_BUSINESS_ACCOUNT_ID
    ),
    appSecret: cleanEnvVal(override?.appSecret ?? process.env.WHATSAPP_APP_SECRET),
    webhookVerifyToken: cleanEnvVal(
      override?.webhookVerifyToken ?? process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
    ),
    apiVersion: /^v\d+\.\d+$/.test(rawVersion) ? rawVersion : "v21.0",
    appUrl: safeAppUrl
  };
}
function getWhatsAppConfigStatus(cfg) {
  const variables = {
    WHATSAPP_ACCESS_TOKEN: Boolean(cfg.accessToken),
    WHATSAPP_PHONE_NUMBER_ID: Boolean(cfg.phoneNumberId),
    WHATSAPP_BUSINESS_ACCOUNT_ID: Boolean(cfg.businessAccountId),
    WHATSAPP_APP_SECRET: Boolean(cfg.appSecret),
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: Boolean(cfg.webhookVerifyToken)
  };
  const missingSendingVars = [];
  if (!variables.WHATSAPP_ACCESS_TOKEN) missingSendingVars.push("WHATSAPP_ACCESS_TOKEN");
  if (!variables.WHATSAPP_PHONE_NUMBER_ID) missingSendingVars.push("WHATSAPP_PHONE_NUMBER_ID");
  const missingWebhookVars = [];
  if (!variables.WHATSAPP_APP_SECRET) missingWebhookVars.push("WHATSAPP_APP_SECRET");
  if (!variables.WHATSAPP_WEBHOOK_VERIFY_TOKEN) missingWebhookVars.push("WHATSAPP_WEBHOOK_VERIFY_TOKEN");
  const missingVars = [];
  if (!variables.WHATSAPP_ACCESS_TOKEN) missingVars.push("WHATSAPP_ACCESS_TOKEN");
  if (!variables.WHATSAPP_PHONE_NUMBER_ID) missingVars.push("WHATSAPP_PHONE_NUMBER_ID");
  if (!variables.WHATSAPP_BUSINESS_ACCOUNT_ID) missingVars.push("WHATSAPP_BUSINESS_ACCOUNT_ID");
  if (!variables.WHATSAPP_APP_SECRET) missingVars.push("WHATSAPP_APP_SECRET");
  if (!variables.WHATSAPP_WEBHOOK_VERIFY_TOKEN) missingVars.push("WHATSAPP_WEBHOOK_VERIFY_TOKEN");
  const sendingConfigured = variables.WHATSAPP_ACCESS_TOKEN && variables.WHATSAPP_PHONE_NUMBER_ID;
  const generalMessagingEnabled = isWhatsAppGeneralMessagingEnabled();
  return {
    // Outgoing Meta Cloud API messaging requires only access token + phone number ID.
    configured: sendingConfigured,
    sendingConfigured,
    businessAccountConfigured: variables.WHATSAPP_BUSINESS_ACCOUNT_ID,
    webhookConfigured: variables.WHATSAPP_APP_SECRET && variables.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    webhookVerifyConfigured: variables.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    signatureVerificationConfigured: variables.WHATSAPP_APP_SECRET,
    apiVersion: cfg.apiVersion,
    missingVars,
    missingSendingVars,
    missingWebhookVars,
    webhookPath: "/api/whatsapp/webhook",
    trackingOnlyMode: !generalMessagingEnabled,
    generalMessagingEnabled,
    variables
  };
}
function isWhatsAppGeneralMessagingEnabled(envOverride) {
  const raw = (envOverride?.ENABLE_WHATSAPP_GENERAL_MESSAGING ?? process.env.ENABLE_WHATSAPP_GENERAL_MESSAGING ?? "").trim().toLowerCase();
  return raw === "true";
}
var TRACKING_ONLY_MILESTONES = /* @__PURE__ */ new Set([
  "shipment_created",
  "picked_up",
  "in_transit",
  "at_hub",
  "out_for_delivery",
  "delivered",
  "delayed",
  "exception",
  "cancelled"
]);
function sendWhatsAppTrackingOnlyBlocked(res, langInput) {
  const langBase = String(langInput || "en").trim().toLowerCase().split(/[-_]/)[0];
  const msg = langBase === "sw" ? "WhatsApp inatumika kwa muda kwa viungo vya ufuatiliaji wa mizigo (NEXORA TRACK) pekee. Arifa za biashara zinatumwa kupitia NEXORA na Push Notifications." : langBase === "fr" ? "WhatsApp est temporairement r\xE9serv\xE9 aux liens de suivi de colis (NEXORA TRACK). Les alertes m\xE9tier sont envoy\xE9es via NEXORA et les notifications push." : "WhatsApp is temporarily restricted to NEXORA TRACK shipment tracking links only. Business summaries and alerts are delivered via NEXORA in-app and push notifications.";
  res.status(403).json({
    ok: false,
    sent: false,
    disabled: true,
    trackingOnlyMode: true,
    errorCode: "WHATSAPP_TRACKING_ONLY_MODE",
    error: msg
  });
}
function detectWhatsAppEnvCaseMismatches() {
  const expected = /* @__PURE__ */ new Set([
    "WHATSAPP_ACCESS_TOKEN",
    "WHATSAPP_PHONE_NUMBER_ID",
    "WHATSAPP_BUSINESS_ACCOUNT_ID",
    "WHATSAPP_APP_SECRET",
    "WHATSAPP_WEBHOOK_VERIFY_TOKEN"
  ]);
  const expectedLower = new Set([...expected].map((k) => k.toLowerCase()));
  const hints = [];
  for (const key of Object.keys(process.env)) {
    const trimmed = key.trim();
    if (!expected.has(trimmed) && expectedLower.has(trimmed.toLowerCase())) {
      hints.push(trimmed);
    }
  }
  return hints;
}
function verifyMetaWebhookSignature(params) {
  if (!params.appSecret || !params.rawBody || !Buffer.isBuffer(params.rawBody)) {
    return false;
  }
  const sigHeader = String(params.signatureHeader || "").trim();
  if (!sigHeader.toLowerCase().startsWith("sha256=")) {
    return false;
  }
  const providedHex = sigHeader.slice(7).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(providedHex)) {
    return false;
  }
  const expectedHex = crypto3.createHmac("sha256", params.appSecret).update(params.rawBody).digest("hex");
  return crypto3.timingSafeEqual(Buffer.from(expectedHex, "hex"), Buffer.from(providedHex, "hex"));
}
function sha256Hex2(raw) {
  return crypto3.createHash("sha256").update(raw, "utf8").digest("hex");
}
function buildMessageIdempotencyId(params) {
  const seed = params.customKey ? `custom:${params.businessId}:${params.customKey}` : `${params.businessId}:${params.scopeKey}:${params.recipientDigits}`;
  return `wamsg_${sha256Hex2(seed).slice(0, 32)}`;
}
function buildContactDocId(businessId, phoneDigits) {
  const scope = businessId ? businessId.trim() : "global";
  return `wac_${sha256Hex2(`${scope}:${phoneDigits}`).slice(0, 28)}`;
}
function encodeFsVal2(val) {
  if (val === null || val === void 0) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => encodeFsVal2(item)) } };
  }
  if (typeof val === "object") {
    const obj = val;
    if ("__serverTimestamp" in obj) {
      return { timestampValue: (/* @__PURE__ */ new Date()).toISOString() };
    }
    const fields = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== void 0) fields[k] = encodeFsVal2(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}
function encodeFsFields2(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== void 0) fields[k] = encodeFsVal2(v);
  }
  return fields;
}
function isAllowedLogoUrl(rawUrl) {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "res.cloudinary.com" || host === "firebasestorage.googleapis.com" || host.endsWith(".googleusercontent.com");
  } catch {
    return false;
  }
}
function registerWhatsAppRoutes(app, ctx) {
  const fetchImpl = ctx.deps?.fetchFn ?? fetch;
  const nowFn = () => ctx.deps?.nowMs ? ctx.deps.nowMs() : Date.now();
  const webhookRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 6e4,
    maxRequests: 180,
    prefix: "wa-webhook"
  });
  const requireVerifiedCaller = async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      res.status(401).json({ errorCode: "UNAUTHORIZED", error: "Authentication required." });
      return null;
    }
    const token = authHeader.slice(7).trim();
    const verifyFn = ctx.deps?.verifyToken ?? ctx.verifyFirebaseIdToken;
    const account = await verifyFn(token);
    if (!account) {
      res.status(401).json({
        errorCode: "UNAUTHORIZED",
        error: "Invalid or expired authentication token."
      });
      return null;
    }
    if (account.disabled) {
      res.status(403).json({ errorCode: "ACCOUNT_DISABLED", error: "Account disabled." });
      return null;
    }
    if (!account.emailVerified) {
      res.status(403).json({
        errorCode: "EMAIL_NOT_VERIFIED",
        error: "Verified email required."
      });
      return null;
    }
    return { token, account };
  };
  const verifyBusinessAccess = async (authToken, uid, businessId, requiredPerm) => {
    if (ctx.deps?.verifyBusinessAccess) {
      return ctx.deps.verifyBusinessAccess(
        ctx.firestoreBase,
        authToken,
        uid,
        businessId,
        requiredPerm
      );
    }
    return ctx.verifyBusinessMemberPermission(
      ctx.firestoreBase,
      authToken,
      uid,
      businessId,
      requiredPerm,
      fetchImpl
    );
  };
  const verifyFinanceOrSalesAccess = async (authToken, uid, businessId) => {
    const fin = await verifyBusinessAccess(authToken, uid, businessId, "finance");
    if (fin.ok) return fin;
    const sales = await verifyBusinessAccess(authToken, uid, businessId, "sales");
    if (sales.ok) return sales;
    return verifyBusinessAccess(authToken, uid, businessId, "customers");
  };
  const getAdminToken = async () => {
    if (ctx.deps?.getServiceAccessToken) {
      return ctx.deps.getServiceAccessToken();
    }
    return ctx.mintAdminAccessToken();
  };
  const loadShipment = async (shipmentId, authToken) => {
    if (ctx.deps?.getShipmentById) {
      return ctx.deps.getShipmentById(shipmentId, authToken);
    }
    const res = await fetchImpl(
      `${ctx.firestoreBase}/documents/shipments/${encodeURIComponent(shipmentId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${authToken}` }
      }
    );
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json?.fields) return null;
    const decoded = ctx.decodeFirestoreFields(json.fields);
    return { ...decoded, id: String(decoded.id || shipmentId) };
  };
  const loadMessageById = async (msgId, authToken) => {
    if (ctx.deps?.getMessageById) {
      return ctx.deps.getMessageById(msgId, authToken);
    }
    if (!authToken) return null;
    const res = await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_messages/${encodeURIComponent(msgId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${authToken}` }
      }
    );
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json?.fields) return null;
    return {
      ...ctx.decodeFirestoreFields(json.fields),
      id: msgId
    };
  };
  const findMessageByWamid = async (wamid, authToken) => {
    if (ctx.deps?.findMessageByWamid) {
      return ctx.deps.findMessageByWamid(wamid, authToken);
    }
    if (!authToken || !wamid) return null;
    const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "whatsapp_messages" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "wamid" },
              op: "EQUAL",
              value: { stringValue: wamid }
            }
          },
          limit: 1
        }
      })
    });
    if (!qRes.ok) return null;
    const rows = await qRes.json().catch(() => []);
    if (!Array.isArray(rows)) return null;
    const hit = rows.find((r) => r.document?.name);
    if (!hit?.document?.fields) return null;
    const docId = hit.document.name.split("/").pop() || "";
    const decoded = ctx.decodeFirestoreFields(hit.document.fields);
    return { ...decoded, id: String(decoded.id || docId) };
  };
  const saveMessageRecord = async (record, authToken) => {
    if (ctx.deps?.saveMessageRecord) {
      await ctx.deps.saveMessageRecord(record, authToken);
      return;
    }
    if (!authToken) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_messages/${encodeURIComponent(record.id)}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          fields: encodeFsFields2({
            ...record,
            createdAt: { __serverTimestamp: true },
            updatedAt: { __serverTimestamp: true }
          })
        })
      }
    );
  };
  const updateMessageStatus = async (msgId, updates, authToken) => {
    if (ctx.deps?.updateMessageStatusById) {
      await ctx.deps.updateMessageStatusById(msgId, updates, authToken);
      return;
    }
    if (!authToken) return;
    const updateKeys = Object.keys(updates).filter(
      (k) => updates[k] !== void 0
    );
    const maskParams = [...updateKeys, "updatedAt"].map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
    await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_messages/${encodeURIComponent(msgId)}?${maskParams}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          fields: encodeFsFields2({
            ...updates,
            updatedAt: { __serverTimestamp: true }
          })
        })
      }
    );
  };
  const loadContactRecord = async (contactKey, authToken) => {
    if (ctx.deps?.getContactRecord) {
      return ctx.deps.getContactRecord(contactKey, authToken);
    }
    if (!authToken) return null;
    const res = await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_contacts/${encodeURIComponent(contactKey)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${authToken}` }
      }
    );
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json?.fields) return null;
    return {
      ...ctx.decodeFirestoreFields(json.fields),
      id: contactKey
    };
  };
  const upsertContactRecord = async (record, authToken) => {
    if (ctx.deps?.upsertContactRecord) {
      await ctx.deps.upsertContactRecord(record, authToken);
      return;
    }
    if (!authToken) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_contacts/${encodeURIComponent(record.id)}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          fields: encodeFsFields2({
            ...record,
            createdAt: { __serverTimestamp: true },
            updatedAt: { __serverTimestamp: true }
          })
        })
      }
    );
  };
  const loadConversationById = async (conversationId, authToken) => {
    if (ctx.deps?.getConversationById) {
      return ctx.deps.getConversationById(conversationId, authToken);
    }
    if (!authToken) return null;
    const res = await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_conversations/${encodeURIComponent(conversationId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${authToken}` }
      }
    );
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json?.fields) return null;
    const decoded = ctx.decodeFirestoreFields(json.fields);
    return {
      ...decoded,
      id: String(decoded.id || conversationId)
    };
  };
  const upsertConversationRecord = async (record, authToken) => {
    if (ctx.deps?.upsertConversationRecord) {
      await ctx.deps.upsertConversationRecord(record, authToken);
      return;
    }
    if (!authToken) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_conversations/${encodeURIComponent(record.id)}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          fields: encodeFsFields2({
            ...record,
            createdAt: { __serverTimestamp: true },
            updatedAt: { __serverTimestamp: true }
          })
        })
      }
    );
  };
  const listConversationsByBusiness = async (businessId, authToken) => {
    if (ctx.deps?.listConversationsByBusiness) {
      return ctx.deps.listConversationsByBusiness(businessId, authToken);
    }
    if (!authToken) return [];
    const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "whatsapp_conversations" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "businessId" },
              op: "EQUAL",
              value: { stringValue: businessId }
            }
          },
          limit: 100
        }
      })
    });
    if (!qRes.ok) return [];
    const rows = await qRes.json().catch(() => []);
    if (!Array.isArray(rows)) return [];
    return rows.filter((r) => r.document?.name && r.document?.fields).map((r) => {
      const docId = r.document.name.split("/").pop() || "";
      const decoded = ctx.decodeFirestoreFields(r.document.fields);
      return {
        ...decoded,
        id: String(decoded.id || docId)
      };
    }).sort((a, b) => (b.lastMessageAtIso || "").localeCompare(a.lastMessageAtIso || ""));
  };
  const findConversationsByPhoneHash = async (phoneHash, authToken) => {
    if (ctx.deps?.findConversationsByPhoneHash) {
      return ctx.deps.findConversationsByPhoneHash(phoneHash, authToken);
    }
    if (!authToken || !phoneHash) return [];
    const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "whatsapp_conversations" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "customerPhoneHash" },
              op: "EQUAL",
              value: { stringValue: phoneHash }
            }
          },
          limit: 15
        }
      })
    });
    if (!qRes.ok) return [];
    const rows = await qRes.json().catch(() => []);
    if (!Array.isArray(rows)) return [];
    return rows.filter((r) => r.document?.name && r.document?.fields).map((r) => {
      const docId = r.document.name.split("/").pop() || "";
      const decoded = ctx.decodeFirestoreFields(r.document.fields);
      return {
        ...decoded,
        id: String(decoded.id || docId)
      };
    }).sort((a, b) => (b.lastMessageAtIso || "").localeCompare(a.lastMessageAtIso || ""));
  };
  const listMessagesForFilter = async (params) => {
    if (params.shipmentId && ctx.deps?.listMessagesByShipment) {
      return ctx.deps.listMessagesByShipment(
        params.shipmentId,
        params.businessId,
        params.authToken
      );
    }
    if (ctx.deps?.listMessagesByEntity) {
      return ctx.deps.listMessagesByEntity({
        businessId: params.businessId,
        relatedEntityType: params.relatedEntityType,
        relatedEntityId: params.relatedEntityId,
        conversationId: params.conversationId,
        authToken: params.authToken
      });
    }
    if (!params.authToken) return [];
    const filters = [
      {
        fieldFilter: {
          field: { fieldPath: "businessId" },
          op: "EQUAL",
          value: { stringValue: params.businessId }
        }
      }
    ];
    if (params.shipmentId) {
      filters.push({
        fieldFilter: {
          field: { fieldPath: "shipmentId" },
          op: "EQUAL",
          value: { stringValue: params.shipmentId }
        }
      });
    } else if (params.conversationId) {
      filters.push({
        fieldFilter: {
          field: { fieldPath: "conversationId" },
          op: "EQUAL",
          value: { stringValue: params.conversationId }
        }
      });
    } else if (params.relatedEntityId) {
      filters.push({
        fieldFilter: {
          field: { fieldPath: "relatedEntityId" },
          op: "EQUAL",
          value: { stringValue: params.relatedEntityId }
        }
      });
    }
    const qRes = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.authToken}`
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "whatsapp_messages" }],
          where: filters.length === 1 ? filters[0] : {
            compositeFilter: {
              op: "AND",
              filters
            }
          },
          limit: 100
        }
      })
    });
    if (!qRes.ok) return [];
    const rows = await qRes.json().catch(() => []);
    if (!Array.isArray(rows)) return [];
    return rows.filter((r) => r.document?.name && r.document?.fields).map((r) => {
      const docId = r.document.name.split("/").pop() || "";
      const decoded = ctx.decodeFirestoreFields(r.document.fields);
      return {
        ...decoded,
        id: String(decoded.id || docId)
      };
    }).filter((msg) => {
      if (params.relatedEntityType && msg.relatedEntityType && msg.relatedEntityType !== params.relatedEntityType) {
        return false;
      }
      return true;
    });
  };
  const isWebhookProcessed = async (eventId, authToken) => {
    if (ctx.deps?.hasWebhookEventBeenProcessed) {
      return ctx.deps.hasWebhookEventBeenProcessed(eventId, authToken);
    }
    if (!authToken) return false;
    const res = await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_webhook_events/${encodeURIComponent(eventId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${authToken}` }
      }
    );
    return res.ok;
  };
  const markWebhookProcessed = async (eventId, summary, authToken) => {
    if (ctx.deps?.markWebhookEventProcessed) {
      await ctx.deps.markWebhookEventProcessed(eventId, summary, authToken);
      return;
    }
    if (!authToken) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_webhook_events/${encodeURIComponent(eventId)}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          fields: encodeFsFields2({
            id: eventId,
            ...summary,
            processedAtIso: new Date(nowFn()).toISOString(),
            createdAt: { __serverTimestamp: true }
          })
        })
      }
    );
  };
  const uploadMediaToWhatsAppCloud = async (params) => {
    try {
      const form = new FormData();
      form.append("messaging_product", "whatsapp");
      form.append(
        "file",
        new Blob([Buffer.from(params.bytes)], { type: params.mimeType }),
        params.filename
      );
      const endpoint = `https://graph.facebook.com/${params.cfg.apiVersion}/${encodeURIComponent(
        params.cfg.phoneNumberId
      )}/media`;
      const res = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${params.cfg.accessToken}`
        },
        body: form
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.id) {
        return {
          ok: false,
          error: json.error?.message || `Media upload returned HTTP ${res.status}`
        };
      }
      return { ok: true, mediaId: String(json.id) };
    } catch {
      return { ok: false, error: "Failed to upload receipt PDF to Meta Cloud API." };
    }
  };
  const fetchLogoBytesBestEffort = async (logoUrl) => {
    if (!isAllowedLogoUrl(logoUrl)) return null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      try {
        const res = await fetchImpl(logoUrl, { signal: controller.signal });
        if (!res.ok) return null;
        const ct = String(res.headers.get("content-type") || "").toLowerCase();
        if (!ct.includes("png") && !ct.includes("jpeg") && !ct.includes("jpg")) return null;
        const arr = new Uint8Array(await res.arrayBuffer());
        if (arr.byteLength === 0 || arr.byteLength > 15e5) return null;
        return { bytes: arr, mimeType: ct };
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return null;
    }
  };
  const syncConversationAfterMessage = async (params) => {
    if (!params.msg.conversationId) return;
    const existing = await loadConversationById(params.msg.conversationId, params.authToken);
    const nowIso = params.msg.updatedAtIso || new Date(nowFn()).toISOString();
    const record = {
      id: params.msg.conversationId,
      businessId: params.msg.businessId,
      ownerId: params.msg.ownerId,
      customerPhoneE164: params.msg.recipientPhoneE164,
      customerPhoneHash: params.msg.recipientPhoneHash,
      customerName: params.customerName && params.customerName.trim() || existing?.customerName || maskPhoneForDisplay(params.msg.recipientPhoneE164),
      optedOut: params.optedOut !== void 0 ? params.optedOut : Boolean(existing?.optedOut),
      ...params.lastInboundAtIso || existing?.lastInboundAtIso ? { lastInboundAtIso: params.lastInboundAtIso || existing?.lastInboundAtIso } : {},
      lastMessageAtIso: params.msg.createdAtIso || nowIso,
      lastMessagePreview: String(params.previewText || "").replace(/\s+/g, " ").trim().slice(0, 140),
      lastDirection: params.msg.direction === "inbound" ? "inbound" : "outbound",
      lastCategory: params.msg.category,
      lastStatus: params.msg.status,
      unreadCount: params.incrementUnread ? Math.max(1, Number(existing?.unreadCount || 0) + 1) : Number(existing?.unreadCount || 0),
      ...existing?.linkedCustomerId ? { linkedCustomerId: existing.linkedCustomerId } : {},
      updatedAtIso: nowIso
    };
    await upsertConversationRecord(record, params.authToken);
  };
  const dispatchGenericWhatsAppPayload = async (params) => {
    if (!params.consentGranted) {
      return {
        httpStatus: 400,
        body: {
          ok: false,
          sent: false,
          errorCode: "CONSENT_REQUIRED",
          error: "Explicit customer WhatsApp consent is required before sending."
        }
      };
    }
    const e164 = normalizeWhatsAppPhone(params.customerPhone, params.dialCode);
    const digits = formatWhatsAppPhoneDigits(params.customerPhone, params.dialCode);
    if (!e164 || !digits) {
      return {
        httpStatus: 400,
        body: {
          ok: false,
          sent: false,
          errorCode: "INVALID_WHATSAPP_PHONE",
          error: "Valid customer WhatsApp phone number in international format is required."
        }
      };
    }
    const phoneHash = sha256Hex2(e164);
    const conversationId = buildWhatsAppConversationId(params.businessId, phoneHash);
    const contactId = buildContactDocId(params.businessId, digits);
    const globalContactId = buildContactDocId(void 0, digits);
    const [bizContact, globalContact] = params.existingContactOpts ? [null, null] : await Promise.all([
      loadContactRecord(contactId, params.authToken),
      loadContactRecord(globalContactId, params.authToken)
    ]);
    const optedOut = params.existingContactOpts ? params.existingContactOpts.optedOut : Boolean(bizContact?.optedOut || globalContact?.optedOut);
    const msgId = buildMessageIdempotencyId({
      businessId: params.businessId,
      scopeKey: params.idempotencyScopeKey,
      recipientDigits: digits,
      customKey: params.customIdempotencyKey
    });
    if (optedOut) {
      return {
        httpStatus: 409,
        body: {
          ok: false,
          sent: false,
          optedOut: true,
          messageId: msgId,
          conversationId,
          status: "opted_out_blocked",
          errorCode: "RECIPIENT_OPTED_OUT",
          error: "Recipient has opted out of WhatsApp updates (STOP)."
        }
      };
    }
    const existingMsg = await loadMessageById(msgId, params.authToken);
    if (existingMsg && (existingMsg.status === "sent" || existingMsg.status === "delivered" || existingMsg.status === "read")) {
      return {
        httpStatus: 200,
        body: {
          ok: true,
          sent: true,
          duplicatePrevented: true,
          messageId: existingMsg.id,
          conversationId,
          wamid: existingMsg.wamid,
          status: existingMsg.status,
          templateName: existingMsg.templateName,
          withinServiceWindow: existingMsg.withinServiceWindow
        },
        record: existingMsg
      };
    }
    const cfgStatus = getWhatsAppConfigStatus(params.cfg);
    if (!cfgStatus.sendingConfigured) {
      return {
        httpStatus: 503,
        body: {
          ok: false,
          sent: false,
          unconfigured: true,
          errorCode: "WHATSAPP_NOT_CONFIGURED",
          error: `WhatsApp Cloud API sending credentials are missing (${cfgStatus.missingSendingVars.join(", ")}).`,
          missingVars: cfgStatus.missingSendingVars
        }
      };
    }
    const nowIso = new Date(nowFn()).toISOString();
    const endpoint = `https://graph.facebook.com/${params.cfg.apiVersion}/${encodeURIComponent(
      params.cfg.phoneNumberId
    )}/messages`;
    const buildRecord = (status, opts) => ({
      id: msgId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      category: params.category,
      direction: "outbound",
      conversationId,
      relatedEntityType: params.relatedEntityType,
      relatedEntityId: params.relatedEntityId,
      ...params.customerName ? { recipientName: params.customerName } : {},
      recipientPhoneE164: e164,
      recipientPhoneHash: phoneHash,
      templateName: params.templateName,
      messageType: params.messageType,
      ...params.bodyText ? { bodyText: params.bodyText.slice(0, 2e3) } : {},
      ...params.mediaUrl ? { mediaUrl: params.mediaUrl } : {},
      ...params.mediaType ? { mediaType: params.mediaType } : {},
      ...params.mediaId ? { mediaId: params.mediaId } : {},
      ...params.filename ? { filename: params.filename } : {},
      ...params.receiptNumber ? { receiptNumber: params.receiptNumber } : {},
      ...params.amountLabel ? { amountLabel: params.amountLabel } : {},
      ...opts?.wamid ? { wamid: opts.wamid } : {},
      status,
      consentGranted: true,
      withinServiceWindow: params.withinServiceWindow,
      sentByUid: params.callerUid,
      ...opts?.errorCode ? { errorCode: opts.errorCode } : {},
      ...opts?.errorMessage ? { errorMessage: opts.errorMessage } : {},
      ...params.extraRecordFields || {},
      createdAtIso: nowIso,
      updatedAtIso: nowIso
    });
    let metaRes;
    try {
      metaRes = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${params.cfg.accessToken}`
        },
        body: JSON.stringify(params.metaRequestBody)
      });
    } catch {
      const failRecord = buildRecord("failed", {
        errorCode: "META_NETWORK_ERROR",
        errorMessage: "Unable to reach Meta Graph API."
      });
      await saveMessageRecord(failRecord, params.authToken);
      await syncConversationAfterMessage({
        msg: failRecord,
        customerName: params.customerName,
        previewText: params.bodyText || params.filename || params.templateName,
        lastInboundAtIso: params.existingContactOpts?.lastInboundAtIso || bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso,
        authToken: params.authToken
      });
      return {
        httpStatus: 502,
        body: {
          ok: false,
          sent: false,
          messageId: msgId,
          conversationId,
          status: "failed",
          errorCode: "META_NETWORK_ERROR",
          error: "Unable to reach Meta WhatsApp Cloud API."
        },
        record: failRecord
      };
    }
    const metaJson = await metaRes.json().catch(() => ({}));
    if (!metaRes.ok || !metaJson.messages?.[0]?.id) {
      const errCode = String(metaJson.error?.code || metaRes.status || "META_API_ERROR");
      const errMsg = String(
        metaJson.error?.message || `Meta WhatsApp API returned HTTP ${metaRes.status}.`
      ).slice(0, 300);
      const failRecord = buildRecord("failed", { errorCode: errCode, errorMessage: errMsg });
      await saveMessageRecord(failRecord, params.authToken);
      await syncConversationAfterMessage({
        msg: failRecord,
        customerName: params.customerName,
        previewText: params.bodyText || params.filename || params.templateName,
        lastInboundAtIso: params.existingContactOpts?.lastInboundAtIso || bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso,
        authToken: params.authToken
      });
      return {
        httpStatus: metaRes.status >= 400 && metaRes.status < 500 ? metaRes.status : 502,
        body: {
          ok: false,
          sent: false,
          messageId: msgId,
          conversationId,
          status: "failed",
          errorCode: errCode,
          error: errMsg
        },
        record: failRecord
      };
    }
    const wamid = String(metaJson.messages[0].id);
    const successRecord = buildRecord("sent", { wamid });
    await saveMessageRecord(successRecord, params.authToken);
    await syncConversationAfterMessage({
      msg: successRecord,
      customerName: params.customerName,
      previewText: params.bodyText || params.filename || params.templateName,
      lastInboundAtIso: params.existingContactOpts?.lastInboundAtIso || bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso,
      authToken: params.authToken
    });
    return {
      httpStatus: 200,
      body: {
        ok: true,
        sent: true,
        messageId: msgId,
        conversationId,
        wamid,
        status: "sent",
        templateName: successRecord.templateName,
        withinServiceWindow: params.withinServiceWindow,
        recipientMasked: maskPhoneForDisplay(e164)
      },
      record: successRecord
    };
  };
  const dispatchWhatsAppCloudMessage = async (params) => {
    const e164 = normalizeWhatsAppPhone(params.customerPhone, params.dialCode);
    const digits = formatWhatsAppPhoneDigits(params.customerPhone, params.dialCode);
    if (!params.consentGranted) {
      return {
        httpStatus: 400,
        body: {
          ok: false,
          sent: false,
          errorCode: "CONSENT_REQUIRED",
          error: "Explicit customer WhatsApp notification consent is required before sending."
        }
      };
    }
    if (!e164 || !digits) {
      return {
        httpStatus: 400,
        body: {
          ok: false,
          sent: false,
          errorCode: "INVALID_WHATSAPP_PHONE",
          error: "Valid customer WhatsApp phone number in international format is required."
        }
      };
    }
    const contactId = buildContactDocId(params.businessId, digits);
    const globalContactId = buildContactDocId(void 0, digits);
    const [bizContact, globalContact] = await Promise.all([
      loadContactRecord(contactId, params.authToken),
      loadContactRecord(globalContactId, params.authToken)
    ]);
    const lastInboundIso = bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso;
    const within24h = isWithinCustomerServiceWindow(lastInboundIso, nowFn());
    const useFreeformText = params.messageMode === "text" && within24h;
    const trackingUpper = String(params.shipment.trackingCode || "").trim().toUpperCase();
    const resolvedPublicUrl = params.publicUrl && /^https:\/\//i.test(params.publicUrl) ? params.publicUrl : `${params.cfg.appUrl}/track/${encodeURIComponent(trackingUpper)}`;
    const routeLabel = params.routeLabel || `${params.shipment.origin} -> ${params.shipment.destination}`;
    const previewBody = buildWhatsAppTrackingTextMessage({
      businessName: params.businessName,
      recipientName: params.recipientName || params.shipment.recipientName,
      trackingCode: trackingUpper,
      routeLabel,
      trackingUrl: resolvedPublicUrl,
      language: params.language
    });
    const templateName = WHATSAPP_TEMPLATE_NAMES[params.milestone];
    const metaRequestBody = useFreeformText ? {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: digits,
      type: "text",
      text: {
        preview_url: true,
        body: previewBody
      }
    } : buildWhatsAppTemplatePayload({
      milestone: params.milestone,
      toDigits: digits,
      trackingCode: trackingUpper,
      recipientName: params.recipientName || params.shipment.recipientName,
      businessName: params.businessName,
      routeLabel,
      locationLabel: params.locationLabel || params.shipment.latestLocation || routeLabel,
      trackingUrl: resolvedPublicUrl,
      language: params.language
    });
    const outcome = await dispatchGenericWhatsAppPayload({
      cfg: params.cfg,
      authToken: params.authToken,
      callerUid: params.callerUid,
      ownerId: params.ownerId,
      businessId: params.businessId,
      category: params.milestone === "shipment_created" ? "tracking_link" : "tracking_milestone",
      relatedEntityType: "shipment",
      relatedEntityId: params.shipment.id,
      customerPhone: params.customerPhone,
      dialCode: params.dialCode,
      customerName: params.recipientName || params.shipment.recipientName,
      consentGranted: params.consentGranted,
      idempotencyScopeKey: `${params.shipment.id}:${params.milestone}`,
      customIdempotencyKey: params.customIdempotencyKey,
      messageType: useFreeformText ? "text" : "template",
      templateName: useFreeformText ? "freeform_24h_text" : templateName,
      bodyText: previewBody,
      withinServiceWindow: within24h,
      metaRequestBody,
      existingContactOpts: {
        optedOut: Boolean(bizContact?.optedOut || globalContact?.optedOut),
        lastInboundAtIso: lastInboundIso
      },
      extraRecordFields: {
        shipmentId: params.shipment.id,
        trackingCode: trackingUpper,
        milestone: params.milestone,
        publicUrl: resolvedPublicUrl
      }
    });
    return { httpStatus: outcome.httpStatus, body: outcome.body };
  };
  app.get("/api/whatsapp/config", async (req, res) => {
    const caller = await requireVerifiedCaller(req, res);
    if (!caller) return;
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
    res.json(getWhatsAppConfigStatus(cfg));
  });
  app.get("/api/whatsapp/diagnostics", async (req, res) => {
    const caller = await requireVerifiedCaller(req, res);
    if (!caller) return;
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
    const status = getWhatsAppConfigStatus(cfg);
    res.json({
      ok: true,
      ...status,
      checkedAtIso: new Date(nowFn()).toISOString(),
      runtime: {
        isVercel: Boolean(process.env.VERCEL),
        vercelEnv: String(process.env.VERCEL_ENV || "unknown"),
        nodeEnv: String(process.env.NODE_ENV || "unknown"),
        region: String(process.env.VERCEL_REGION || "unknown")
      },
      caseMismatchHints: detectWhatsAppEnvCaseMismatches()
    });
  });
  app.post("/api/whatsapp/test-connectivity", async (req, res) => {
    const caller = await requireVerifiedCaller(req, res);
    if (!caller) return;
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
    const status = getWhatsAppConfigStatus(cfg);
    if (!status.sendingConfigured) {
      res.status(503).json({
        ok: false,
        configured: false,
        sendingConfigured: false,
        webhookConfigured: status.webhookConfigured,
        missingVars: status.missingSendingVars,
        error: `Missing required sending variables: ${status.missingSendingVars.join(", ")}.`
      });
      return;
    }
    try {
      const graphUrl = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(
        cfg.phoneNumberId
      )}?fields=display_phone_number,verified_name,quality_rating`;
      const graphRes = await fetchImpl(graphUrl, {
        method: "GET",
        headers: { Authorization: `Bearer ${cfg.accessToken}` }
      });
      const graphJson = await graphRes.json().catch(() => ({}));
      if (!graphRes.ok) {
        res.status(502).json({
          ok: false,
          configured: status.sendingConfigured,
          sendingConfigured: status.sendingConfigured,
          webhookConfigured: status.webhookConfigured,
          error: graphJson.error?.message || `Meta Graph API returned HTTP ${graphRes.status}.`
        });
        return;
      }
      res.json({
        ok: true,
        configured: status.sendingConfigured,
        sendingConfigured: status.sendingConfigured,
        webhookConfigured: status.webhookConfigured,
        displayPhoneNumber: graphJson.display_phone_number,
        verifiedName: graphJson.verified_name,
        qualityRating: graphJson.quality_rating
      });
    } catch {
      res.status(502).json({
        ok: false,
        configured: status.sendingConfigured,
        sendingConfigured: status.sendingConfigured,
        webhookConfigured: status.webhookConfigured,
        error: "Failed to reach Meta Graph API."
      });
    }
  });
  app.post("/api/whatsapp/send-tracking", async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = sendTrackingSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: "INVALID_REQUEST",
          error: "Valid businessId, shipmentId, customerPhone, and consentGranted are required."
        });
        return;
      }
      const accessCheck = await verifyBusinessAccess(
        caller.token,
        caller.account.uid,
        parsed.data.businessId,
        "logistics"
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({
          ok: false,
          sent: false,
          errorCode: "FORBIDDEN",
          error: accessCheck.error
        });
        return;
      }
      const shipment = await loadShipment(parsed.data.shipmentId, caller.token);
      if (!shipment || shipment.businessId !== parsed.data.businessId) {
        res.status(404).json({
          ok: false,
          sent: false,
          errorCode: "SHIPMENT_NOT_FOUND",
          error: "Shipment not found in this business workspace."
        });
        return;
      }
      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const outcome = await dispatchWhatsAppCloudMessage({
        cfg,
        authToken: caller.token,
        callerUid: caller.account.uid,
        ownerId: accessCheck.ownerId,
        businessId: parsed.data.businessId,
        shipment,
        milestone: "shipment_created",
        customerPhone: parsed.data.customerPhone,
        dialCode: parsed.data.dialCode,
        recipientName: parsed.data.recipientName,
        businessName: parsed.data.businessName,
        routeLabel: parsed.data.routeLabel,
        publicUrl: parsed.data.publicUrl,
        consentGranted: parsed.data.consentGranted,
        language: parsed.data.language,
        messageMode: parsed.data.messageMode,
        customIdempotencyKey: parsed.data.idempotencyKey
      });
      res.status(outcome.httpStatus).json(outcome.body);
    } catch (err) {
      console.error("WhatsApp send-tracking error:", err instanceof Error ? err.message : "unknown");
      res.status(500).json({
        ok: false,
        sent: false,
        errorCode: "WHATSAPP_SERVER_ERROR",
        error: "Unable to process WhatsApp tracking dispatch."
      });
    }
  });
  app.post("/api/whatsapp/notify-milestone", async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = notifyMilestoneSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: "INVALID_REQUEST",
          error: "Valid businessId, shipmentId, milestone, customerPhone, and consentGranted required."
        });
        return;
      }
      const shipment = await loadShipment(parsed.data.shipmentId, caller.token);
      if (!shipment || shipment.businessId !== parsed.data.businessId) {
        res.status(404).json({
          ok: false,
          sent: false,
          errorCode: "SHIPMENT_NOT_FOUND",
          error: "Shipment not found in this business workspace."
        });
        return;
      }
      const isAssignedDriver = shipment.assignedDriverUid && shipment.assignedDriverUid === caller.account.uid || shipment.assignedDriverEmail && shipment.assignedDriverEmail.toLowerCase() === caller.account.email.toLowerCase();
      let ownerId = shipment.ownerId;
      if (!isAssignedDriver) {
        const accessCheck = await verifyBusinessAccess(
          caller.token,
          caller.account.uid,
          parsed.data.businessId,
          "logistics"
        );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({
            ok: false,
            sent: false,
            errorCode: "FORBIDDEN",
            error: accessCheck.error
          });
          return;
        }
        ownerId = accessCheck.ownerId;
      }
      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const outcome = await dispatchWhatsAppCloudMessage({
        cfg,
        authToken: caller.token,
        callerUid: caller.account.uid,
        ownerId,
        businessId: parsed.data.businessId,
        shipment,
        milestone: parsed.data.milestone,
        customerPhone: parsed.data.customerPhone,
        dialCode: parsed.data.dialCode,
        recipientName: parsed.data.recipientName,
        businessName: parsed.data.businessName,
        locationLabel: parsed.data.locationLabel,
        routeLabel: parsed.data.routeLabel,
        publicUrl: parsed.data.publicUrl,
        consentGranted: parsed.data.consentGranted,
        language: parsed.data.language,
        messageMode: "template"
      });
      res.status(outcome.httpStatus).json(outcome.body);
    } catch (err) {
      console.error("WhatsApp milestone notify error:", err instanceof Error ? err.message : "unknown");
      res.status(500).json({
        ok: false,
        sent: false,
        errorCode: "WHATSAPP_SERVER_ERROR",
        error: "Unable to process WhatsApp milestone notification."
      });
    }
  });
  app.post("/api/whatsapp/send-receipt", async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      if (!isWhatsAppGeneralMessagingEnabled(ctx.deps?.envOverride)) {
        sendWhatsAppTrackingOnlyBlocked(res, req.body?.language);
        return;
      }
      const parsed = sendReceiptSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: "INVALID_REQUEST",
          error: "Valid sale receipt details, customerPhone, and consentGranted are required."
        });
        return;
      }
      const d = parsed.data;
      const accessCheck = await verifyBusinessAccess(
        caller.token,
        caller.account.uid,
        d.businessId,
        "sales"
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({
          ok: false,
          sent: false,
          errorCode: "FORBIDDEN",
          error: accessCheck.error
        });
        return;
      }
      const digits = formatWhatsAppPhoneDigits(d.customerPhone, d.dialCode);
      const e164 = normalizeWhatsAppPhone(d.customerPhone, d.dialCode);
      if (!digits || !e164) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: "INVALID_WHATSAPP_PHONE",
          error: "Valid customer WhatsApp phone number is required."
        });
        return;
      }
      const contactId = buildContactDocId(d.businessId, digits);
      const globalContactId = buildContactDocId(void 0, digits);
      const [bizContact, globalContact] = await Promise.all([
        loadContactRecord(contactId, caller.token),
        loadContactRecord(globalContactId, caller.token)
      ]);
      const lastInboundIso = bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso;
      const within24h = isWithinCustomerServiceWindow(lastInboundIso, nowFn());
      const optedOut = Boolean(bizContact?.optedOut || globalContact?.optedOut);
      const summaryBody = buildWhatsAppReceiptTextMessage({
        businessName: d.businessName,
        receiptNumber: d.receiptNumber,
        customerName: d.customerName,
        customerPhone: e164,
        saleDate: d.saleDate,
        saleTimeLabel: d.saleDateTime,
        paymentStatus: d.paymentStatus,
        paymentMethodLabel: d.paymentMethodLabel,
        items: d.items,
        totalLabel: d.totalLabel,
        amountPaidLabel: d.amountPaidLabel,
        balanceDueLabel: d.balanceDueLabel,
        language: d.language
      });
      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const cfgStatus = getWhatsAppConfigStatus(cfg);
      if (optedOut) {
        res.status(409).json({
          ok: false,
          sent: false,
          optedOut: true,
          status: "opted_out_blocked",
          errorCode: "RECIPIENT_OPTED_OUT",
          error: "Customer has opted out of WhatsApp updates (STOP)."
        });
        return;
      }
      if (!cfgStatus.sendingConfigured) {
        res.status(503).json({
          ok: false,
          sent: false,
          unconfigured: true,
          errorCode: "WHATSAPP_NOT_CONFIGURED",
          error: `WhatsApp Cloud API sending credentials are missing (${cfgStatus.missingSendingVars.join(", ")}).`,
          missingVars: cfgStatus.missingSendingVars
        });
        return;
      }
      const safeFilename = `${d.receiptNumber.replace(/[^a-zA-Z0-9_-]/g, "_")}_Receipt.pdf`;
      let mediaId;
      if (within24h && d.attachPdf !== false) {
        const logoResult = await fetchLogoBytesBestEffort(d.businessLogoUrl);
        const pdfBytes = await generateBrandedReceiptPdf({
          businessName: d.businessName,
          businessSubtitle: d.businessSubtitle,
          businessPhone: d.businessPhone,
          businessLocation: d.businessLocation,
          logoBytes: logoResult?.bytes || null,
          logoMimeType: logoResult?.mimeType || null,
          receiptNumber: d.receiptNumber,
          saleDate: d.saleDate,
          saleDateTime: d.saleDateTime,
          timezone: d.timezone,
          customerName: d.customerName,
          customerPhone: e164,
          paymentStatus: d.paymentStatus,
          paymentMethodLabel: d.paymentMethodLabel,
          items: d.items,
          subtotalLabel: d.subtotalLabel,
          discountLabel: d.discountLabel,
          taxLabel: d.taxLabel,
          totalLabel: d.totalLabel,
          amountPaidLabel: d.amountPaidLabel,
          balanceDueLabel: d.balanceDueLabel,
          dueDate: d.dueDate,
          notes: d.notes,
          language: d.language
        });
        const uploaded = await uploadMediaToWhatsAppCloud({
          cfg,
          bytes: pdfBytes,
          mimeType: "application/pdf",
          filename: safeFilename
        });
        if (uploaded.ok) {
          mediaId = uploaded.mediaId;
        }
      }
      const sendAsPdf = Boolean(within24h && mediaId);
      const useFreeText = Boolean(within24h && !sendAsPdf);
      const metaRequestBody = sendAsPdf ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: digits,
        type: "document",
        document: {
          id: mediaId,
          filename: safeFilename,
          caption: summaryBody.slice(0, 1024)
        }
      } : useFreeText ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: digits,
        type: "text",
        text: { preview_url: false, body: summaryBody }
      } : buildWhatsAppBusinessTemplatePayload({
        templateKey: "receipt",
        toDigits: digits,
        language: d.language,
        bodyParameters: [
          d.customerName,
          d.businessName,
          d.receiptNumber,
          d.totalLabel,
          d.paymentStatus.toUpperCase()
        ]
      });
      const outcome = await dispatchGenericWhatsAppPayload({
        cfg,
        authToken: caller.token,
        callerUid: caller.account.uid,
        ownerId: accessCheck.ownerId,
        businessId: d.businessId,
        category: "receipt",
        relatedEntityType: "sale",
        relatedEntityId: d.saleId,
        customerPhone: d.customerPhone,
        dialCode: d.dialCode,
        customerName: d.customerName,
        consentGranted: d.consentGranted,
        idempotencyScopeKey: `receipt:${d.saleId}`,
        customIdempotencyKey: d.idempotencyKey,
        messageType: sendAsPdf ? "document" : useFreeText ? "text" : "template",
        templateName: sendAsPdf ? "freeform_24h_pdf_receipt" : useFreeText ? "freeform_24h_text" : WHATSAPP_BUSINESS_TEMPLATE_NAMES.receipt,
        bodyText: summaryBody,
        mediaId,
        mediaType: sendAsPdf ? "document" : void 0,
        filename: sendAsPdf ? safeFilename : void 0,
        receiptNumber: d.receiptNumber,
        amountLabel: d.totalLabel,
        withinServiceWindow: within24h,
        metaRequestBody,
        existingContactOpts: { optedOut, lastInboundAtIso: lastInboundIso }
      });
      res.status(outcome.httpStatus).json({
        ...outcome.body,
        pdfAttached: sendAsPdf
      });
    } catch (err) {
      console.error("WhatsApp send-receipt error:", err instanceof Error ? err.message : "unknown");
      res.status(500).json({
        ok: false,
        sent: false,
        errorCode: "WHATSAPP_SERVER_ERROR",
        error: "Unable to send WhatsApp business receipt."
      });
    }
  });
  app.post("/api/whatsapp/send-debt-reminder", async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      if (!isWhatsAppGeneralMessagingEnabled(ctx.deps?.envOverride)) {
        sendWhatsAppTrackingOnlyBlocked(res, req.body?.language);
        return;
      }
      const parsed = sendDebtSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: "INVALID_REQUEST",
          error: "Valid debt details, customerPhone, and consentGranted are required."
        });
        return;
      }
      const d = parsed.data;
      const accessCheck = await verifyFinanceOrSalesAccess(
        caller.token,
        caller.account.uid,
        d.businessId
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({
          ok: false,
          sent: false,
          errorCode: "FORBIDDEN",
          error: accessCheck.error
        });
        return;
      }
      const digits = formatWhatsAppPhoneDigits(d.customerPhone, d.dialCode);
      if (!digits) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: "INVALID_WHATSAPP_PHONE",
          error: "Valid customer WhatsApp phone number is required."
        });
        return;
      }
      const contactId = buildContactDocId(d.businessId, digits);
      const globalContactId = buildContactDocId(void 0, digits);
      const [bizContact, globalContact] = await Promise.all([
        loadContactRecord(contactId, caller.token),
        loadContactRecord(globalContactId, caller.token)
      ]);
      const lastInboundIso = bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso;
      const within24h = isWithinCustomerServiceWindow(lastInboundIso, nowFn());
      const optedOut = Boolean(bizContact?.optedOut || globalContact?.optedOut);
      const isPaymentConfirm = d.kind === "payment_confirmation";
      const todayYmd = new Date(nowFn()).toISOString().slice(0, 10);
      const bodyText = isPaymentConfirm ? buildWhatsAppDebtPaymentConfirmTextMessage({
        businessName: d.businessName,
        debtorName: d.debtorName,
        amountPaidLabel: d.amountPaidLabel || d.remainingBalanceLabel,
        remainingBalanceLabel: d.remainingBalanceLabel,
        isSettled: Boolean(d.isSettled),
        paymentDate: d.paymentDate || todayYmd,
        paymentMethodLabel: d.paymentMethodLabel,
        invoiceNumber: d.invoiceNumber,
        language: d.language
      }) : buildWhatsAppDebtReminderTextMessage({
        businessName: d.businessName,
        debtorName: d.debtorName,
        remainingBalanceLabel: d.remainingBalanceLabel,
        dueDate: d.dueDate || todayYmd,
        isOverdue: d.isOverdue,
        daysDelta: d.daysDelta,
        invoiceNumber: d.invoiceNumber,
        customNote: d.customNote,
        language: d.language
      });
      const templateKey = isPaymentConfirm ? "debt_payment_confirmation" : "debt_reminder";
      const templateName = WHATSAPP_BUSINESS_TEMPLATE_NAMES[templateKey];
      const metaRequestBody = within24h ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: digits,
        type: "text",
        text: { preview_url: false, body: bodyText }
      } : buildWhatsAppBusinessTemplatePayload({
        templateKey,
        toDigits: digits,
        language: d.language,
        bodyParameters: isPaymentConfirm ? [
          d.debtorName,
          d.businessName,
          d.amountPaidLabel || d.remainingBalanceLabel,
          d.remainingBalanceLabel
        ] : [
          d.debtorName,
          d.businessName,
          d.remainingBalanceLabel,
          d.dueDate || todayYmd
        ]
      });
      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const outcome = await dispatchGenericWhatsAppPayload({
        cfg,
        authToken: caller.token,
        callerUid: caller.account.uid,
        ownerId: accessCheck.ownerId,
        businessId: d.businessId,
        category: isPaymentConfirm ? "debt_payment_confirmation" : "debt_reminder",
        relatedEntityType: "debt",
        relatedEntityId: d.debtId,
        customerPhone: d.customerPhone,
        dialCode: d.dialCode,
        customerName: d.debtorName,
        consentGranted: d.consentGranted,
        idempotencyScopeKey: isPaymentConfirm ? `debtpay:${d.debtId}:${todayYmd}:${d.amountPaidLabel || "paid"}` : `debtrem:${d.debtId}:${todayYmd}`,
        customIdempotencyKey: d.idempotencyKey,
        messageType: within24h ? "text" : "template",
        templateName: within24h ? "freeform_24h_text" : templateName,
        bodyText,
        amountLabel: isPaymentConfirm ? d.amountPaidLabel : d.remainingBalanceLabel,
        withinServiceWindow: within24h,
        metaRequestBody,
        existingContactOpts: { optedOut, lastInboundAtIso: lastInboundIso }
      });
      res.status(outcome.httpStatus).json(outcome.body);
    } catch (err) {
      console.error("WhatsApp send-debt-reminder error:", err instanceof Error ? err.message : "unknown");
      res.status(500).json({
        ok: false,
        sent: false,
        errorCode: "WHATSAPP_SERVER_ERROR",
        error: "Unable to send WhatsApp debt notification."
      });
    }
  });
  app.post("/api/whatsapp/send-inventory", async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      if (!isWhatsAppGeneralMessagingEnabled(ctx.deps?.envOverride)) {
        sendWhatsAppTrackingOnlyBlocked(res, req.body?.language);
        return;
      }
      const parsed = sendInventorySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: "INVALID_REQUEST",
          error: "Valid inventory items, customerPhone, and consentGranted are required."
        });
        return;
      }
      const d = parsed.data;
      const accessCheck = await verifyBusinessAccess(
        caller.token,
        caller.account.uid,
        d.businessId,
        "inventory"
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({
          ok: false,
          sent: false,
          errorCode: "FORBIDDEN",
          error: accessCheck.error
        });
        return;
      }
      const digits = formatWhatsAppPhoneDigits(d.customerPhone, d.dialCode);
      if (!digits) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: "INVALID_WHATSAPP_PHONE",
          error: "Valid recipient WhatsApp phone number is required."
        });
        return;
      }
      const contactId = buildContactDocId(d.businessId, digits);
      const globalContactId = buildContactDocId(void 0, digits);
      const [bizContact, globalContact] = await Promise.all([
        loadContactRecord(contactId, caller.token),
        loadContactRecord(globalContactId, caller.token)
      ]);
      const lastInboundIso = bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso;
      const within24h = isWithinCustomerServiceWindow(lastInboundIso, nowFn());
      const optedOut = Boolean(bizContact?.optedOut || globalContact?.optedOut);
      const bodyText = buildWhatsAppInventoryShareTextMessage({
        businessName: d.businessName,
        title: d.title,
        items: d.items,
        note: d.note,
        language: d.language
      });
      const metaRequestBody = within24h ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: digits,
        type: "text",
        text: { preview_url: false, body: bodyText }
      } : buildWhatsAppBusinessTemplatePayload({
        templateKey: "inventory_share",
        toDigits: digits,
        language: d.language,
        bodyParameters: [
          d.recipientName || "Customer",
          d.businessName,
          String(d.items.length),
          d.items.slice(0, 5).map((it) => `${it.name} (${it.priceLabel})`).join(", ")
        ]
      });
      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const outcome = await dispatchGenericWhatsAppPayload({
        cfg,
        authToken: caller.token,
        callerUid: caller.account.uid,
        ownerId: accessCheck.ownerId,
        businessId: d.businessId,
        category: "inventory_share",
        relatedEntityType: "inventory",
        relatedEntityId: d.relatedEntityId || `inv_${d.businessId}`,
        customerPhone: d.customerPhone,
        dialCode: d.dialCode,
        customerName: d.recipientName,
        consentGranted: d.consentGranted,
        idempotencyScopeKey: `inv:${d.relatedEntityId || sha256Hex2(bodyText).slice(0, 12)}`,
        customIdempotencyKey: d.idempotencyKey,
        messageType: within24h ? "text" : "template",
        templateName: within24h ? "freeform_24h_text" : WHATSAPP_BUSINESS_TEMPLATE_NAMES.inventory_share,
        bodyText,
        withinServiceWindow: within24h,
        metaRequestBody,
        existingContactOpts: { optedOut, lastInboundAtIso: lastInboundIso }
      });
      res.status(outcome.httpStatus).json(outcome.body);
    } catch (err) {
      console.error("WhatsApp send-inventory error:", err instanceof Error ? err.message : "unknown");
      res.status(500).json({
        ok: false,
        sent: false,
        errorCode: "WHATSAPP_SERVER_ERROR",
        error: "Unable to share inventory list via WhatsApp."
      });
    }
  });
  app.get("/api/whatsapp/conversations", async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const businessId = String(req.query.businessId || "").trim();
      if (!businessId || !BUSINESS_ID_REGEX.test(businessId)) {
        res.status(400).json({ error: "Valid businessId is required." });
        return;
      }
      const accessCheck = await verifyBusinessAccess(caller.token, caller.account.uid, businessId);
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }
      const conversations = await listConversationsByBusiness(businessId, caller.token);
      res.json({ conversations });
    } catch {
      res.status(500).json({ error: "Unable to load WhatsApp conversations." });
    }
  });
  app.get("/api/whatsapp/conversations/:conversationId/messages", async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const conversationId = String(req.params.conversationId || "").trim();
      const businessId = String(req.query.businessId || "").trim();
      if (!conversationId || !businessId || !BUSINESS_ID_REGEX.test(businessId)) {
        res.status(400).json({ error: "conversationId and businessId are required." });
        return;
      }
      const accessCheck = await verifyBusinessAccess(caller.token, caller.account.uid, businessId);
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }
      const conv = await loadConversationById(conversationId, caller.token);
      if (conv && conv.businessId !== businessId) {
        res.status(403).json({ error: "Forbidden: Conversation belongs to another workspace." });
        return;
      }
      const messages = (await listMessagesForFilter({
        businessId,
        conversationId,
        authToken: caller.token
      })).sort((a, b) => (a.createdAtIso || "").localeCompare(b.createdAtIso || ""));
      let resolvedConv = conv;
      if (conv && conv.unreadCount > 0 && req.query.markRead !== "0") {
        resolvedConv = {
          ...conv,
          unreadCount: 0,
          updatedAtIso: new Date(nowFn()).toISOString()
        };
        await upsertConversationRecord(resolvedConv, caller.token);
      }
      res.json({
        conversation: resolvedConv,
        withinServiceWindow: isWithinCustomerServiceWindow(resolvedConv?.lastInboundAtIso, nowFn()),
        messages
      });
    } catch {
      res.status(500).json({ error: "Unable to load WhatsApp conversation messages." });
    }
  });
  app.post("/api/whatsapp/send-message", async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      if (!isWhatsAppGeneralMessagingEnabled(ctx.deps?.envOverride)) {
        sendWhatsAppTrackingOnlyBlocked(res, req.body?.language);
        return;
      }
      const parsed = sendConnectMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: "INVALID_REQUEST",
          error: "Valid businessId, customerPhone, consentGranted, and message content are required."
        });
        return;
      }
      const d = parsed.data;
      const langBase = String(d.language || "en").trim().toLowerCase().split(/[-_]/)[0];
      const errLang = langBase === "sw" ? "sw" : langBase === "fr" ? "fr" : "en";
      const cleanText2 = (d.text || "").trim();
      const cleanMediaUrl = (d.mediaUrl || "").trim();
      const hasAttachment = cleanMediaUrl.length > 0;
      if (!cleanText2 && !hasAttachment) {
        const emptyMsg = errLang === "sw" ? "Tafadhali andika ujumbe au ambatanisha picha/hati inayokubalika kabla ya kutuma." : errLang === "fr" ? "Veuillez saisir un message ou joindre une image/un document pris en charge avant d\u2019envoyer." : "Message text or media attachment is required.";
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: "EMPTY_MESSAGE",
          error: emptyMsg
        });
        return;
      }
      let resolvedMediaType;
      if (hasAttachment) {
        let parsedMediaUrl = null;
        try {
          parsedMediaUrl = new URL(cleanMediaUrl);
        } catch {
          parsedMediaUrl = null;
        }
        if (!parsedMediaUrl || parsedMediaUrl.protocol !== "https:") {
          const urlErr = errLang === "sw" ? "Kiungo cha kiambatisho lazima kiwe HTTPS halali." : errLang === "fr" ? "Le lien de la pi\xE8ce jointe doit \xEAtre une URL HTTPS publique valide." : "Attachment URL must be a valid public HTTPS link.";
          res.status(400).json({
            ok: false,
            sent: false,
            errorCode: "INVALID_MEDIA_URL",
            error: urlErr
          });
          return;
        }
        if (d.mediaType === "image" || d.mediaType === "document") {
          resolvedMediaType = d.mediaType;
        } else {
          const lowerPath = parsedMediaUrl.pathname.toLowerCase();
          resolvedMediaType = /\.(jpe?g|png)$/.test(lowerPath) ? "image" : "document";
        }
      }
      const accessCheck = await verifyBusinessAccess(caller.token, caller.account.uid, d.businessId);
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({
          ok: false,
          sent: false,
          errorCode: "FORBIDDEN",
          error: accessCheck.error
        });
        return;
      }
      const e164 = normalizeWhatsAppPhone(d.customerPhone, d.dialCode);
      const digits = formatWhatsAppPhoneDigits(d.customerPhone, d.dialCode);
      if (!e164 || !digits) {
        const phoneErr = errLang === "sw" ? "Namba sahihi ya WhatsApp ya mteja inahitajika." : errLang === "fr" ? "Un num\xE9ro WhatsApp client valide est requis." : "Valid customer WhatsApp phone number is required.";
        res.status(400).json({
          ok: false,
          sent: false,
          errorCode: "INVALID_WHATSAPP_PHONE",
          error: phoneErr
        });
        return;
      }
      const phoneHash = sha256Hex2(e164);
      const conversationId = d.conversationId || buildWhatsAppConversationId(d.businessId, phoneHash);
      const [conv, bizContact, globalContact] = await Promise.all([
        loadConversationById(conversationId, caller.token),
        loadContactRecord(buildContactDocId(d.businessId, digits), caller.token),
        loadContactRecord(buildContactDocId(void 0, digits), caller.token)
      ]);
      const lastInboundIso = conv?.lastInboundAtIso || bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso;
      const within24h = isWithinCustomerServiceWindow(lastInboundIso, nowFn());
      const optedOut = Boolean(bizContact?.optedOut || globalContact?.optedOut || conv?.optedOut);
      const mode = d.messageMode || "auto";
      if (mode === "text" && !within24h) {
        const windowErr = errLang === "sw" ? "Dirisha la saa 24 limefungwa. Tuma ujumbe wa kiolezo kilichoidhinishwa kuanzisha tena mazungumzo." : errLang === "fr" ? "La fen\xEAtre client de 24 h est ferm\xE9e. Envoyez un mod\xE8le approuv\xE9 pour relancer la conversation." : "24-hour customer service window has closed. Send a template update to re-open the conversation.";
        res.status(409).json({
          ok: false,
          sent: false,
          outsideServiceWindow: true,
          conversationId,
          errorCode: "OUTSIDE_24H_WINDOW",
          error: windowErr
        });
        return;
      }
      const useTemplate = mode === "template" || !within24h && mode === "auto";
      let messageType = "text";
      let metaRequestBody;
      if (useTemplate) {
        messageType = "template";
        const templateBodyText = cleanText2 || d.filename || "New message from business";
        metaRequestBody = buildWhatsAppBusinessTemplatePayload({
          templateKey: "connect_message",
          toDigits: digits,
          language: d.language,
          bodyParameters: [
            d.customerName || conv?.customerName || "Customer",
            d.businessName || "NEXORA MAX Business",
            templateBodyText
          ]
        });
      } else if (hasAttachment && resolvedMediaType === "image") {
        messageType = "image";
        metaRequestBody = {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: digits,
          type: "image",
          image: {
            link: cleanMediaUrl,
            ...cleanText2 ? { caption: cleanText2.slice(0, 1024) } : {}
          }
        };
      } else if (hasAttachment && resolvedMediaType === "document") {
        messageType = "document";
        metaRequestBody = {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: digits,
          type: "document",
          document: {
            link: cleanMediaUrl,
            ...d.filename ? { filename: d.filename } : {},
            ...cleanText2 ? { caption: cleanText2.slice(0, 1024) } : {}
          }
        };
      } else {
        messageType = "text";
        metaRequestBody = {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: digits,
          type: "text",
          text: { preview_url: true, body: cleanText2 }
        };
      }
      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const outcome = await dispatchGenericWhatsAppPayload({
        cfg,
        authToken: caller.token,
        callerUid: caller.account.uid,
        ownerId: accessCheck.ownerId,
        businessId: d.businessId,
        category: "connect_message",
        relatedEntityType: "conversation",
        relatedEntityId: conversationId,
        customerPhone: e164,
        dialCode: d.dialCode,
        customerName: d.customerName || conv?.customerName,
        consentGranted: d.consentGranted,
        idempotencyScopeKey: `connect:${conversationId}:${nowFn()}:${sha256Hex2(`${messageType}|${cleanText2}|${cleanMediaUrl}`).slice(0, 12)}`,
        customIdempotencyKey: d.idempotencyKey,
        messageType,
        templateName: useTemplate ? WHATSAPP_BUSINESS_TEMPLATE_NAMES.connect_message : "freeform_24h_text",
        bodyText: cleanText2 || (hasAttachment ? d.filename || "" : ""),
        ...hasAttachment && resolvedMediaType ? {
          mediaUrl: cleanMediaUrl,
          mediaType: resolvedMediaType,
          ...d.filename ? { filename: d.filename } : {}
        } : {},
        withinServiceWindow: within24h,
        metaRequestBody,
        existingContactOpts: { optedOut, lastInboundAtIso: lastInboundIso }
      });
      res.status(outcome.httpStatus).json({
        ...outcome.body,
        usedTemplate: useTemplate,
        outsideServiceWindow: !within24h
      });
    } catch (err) {
      console.error("WhatsApp send-message error:", err instanceof Error ? err.message : "unknown");
      res.status(500).json({
        ok: false,
        sent: false,
        errorCode: "WHATSAPP_SERVER_ERROR",
        error: "Unable to send WhatsApp message."
      });
    }
  });
  app.post("/api/whatsapp/retry/:messageId", async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const messageId = String(req.params.messageId || "").trim();
      const parsed = retryMessageSchema.safeParse(req.body);
      if (!messageId || !parsed.success) {
        res.status(400).json({ ok: false, sent: false, errorCode: "INVALID_REQUEST", error: "messageId and businessId are required." });
        return;
      }
      const accessCheck = await verifyBusinessAccess(
        caller.token,
        caller.account.uid,
        parsed.data.businessId
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ ok: false, sent: false, errorCode: "FORBIDDEN", error: accessCheck.error });
        return;
      }
      const existing = await loadMessageById(messageId, caller.token);
      if (!existing || existing.businessId !== parsed.data.businessId) {
        res.status(404).json({ ok: false, sent: false, errorCode: "MESSAGE_NOT_FOUND", error: "Message record not found." });
        return;
      }
      if (!isWhatsAppGeneralMessagingEnabled(ctx.deps?.envOverride) && !existing.shipmentId && !TRACKING_ONLY_MILESTONES.has(String(existing.milestone || ""))) {
        sendWhatsAppTrackingOnlyBlocked(
          res,
          existing.language
        );
        return;
      }
      if (existing.status !== "failed") {
        res.status(409).json({
          ok: false,
          sent: existing.status === "sent" || existing.status === "delivered" || existing.status === "read",
          status: existing.status,
          errorCode: "RETRY_NOT_ALLOWED",
          error: "Only failed WhatsApp messages can be retried."
        });
        return;
      }
      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      const cfgStatus = getWhatsAppConfigStatus(cfg);
      if (!cfgStatus.sendingConfigured) {
        res.status(503).json({
          ok: false,
          sent: false,
          unconfigured: true,
          errorCode: "WHATSAPP_NOT_CONFIGURED",
          error: `WhatsApp Cloud API sending credentials are missing (${cfgStatus.missingSendingVars.join(", ")}).`,
          missingVars: cfgStatus.missingSendingVars
        });
        return;
      }
      const digits = formatWhatsAppPhoneDigits(existing.recipientPhoneE164);
      if (!digits) {
        res.status(400).json({ ok: false, sent: false, errorCode: "INVALID_WHATSAPP_PHONE", error: "Invalid recipient phone." });
        return;
      }
      const [bizContact, globalContact] = await Promise.all([
        loadContactRecord(buildContactDocId(existing.businessId, digits), caller.token),
        loadContactRecord(buildContactDocId(void 0, digits), caller.token)
      ]);
      if (bizContact?.optedOut || globalContact?.optedOut) {
        res.status(409).json({
          ok: false,
          sent: false,
          optedOut: true,
          errorCode: "RECIPIENT_OPTED_OUT",
          error: "Recipient has opted out (STOP)."
        });
        return;
      }
      const within24h = isWithinCustomerServiceWindow(
        bizContact?.lastInboundAtIso || globalContact?.lastInboundAtIso,
        nowFn()
      );
      const metaRequestBody = within24h && existing.bodyText ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: digits,
        type: "text",
        text: { preview_url: Boolean(existing.publicUrl), body: existing.bodyText }
      } : buildWhatsAppBusinessTemplatePayload({
        templateKey: existing.category === "receipt" ? "receipt" : existing.category === "debt_reminder" ? "debt_reminder" : existing.category === "debt_payment_confirmation" ? "debt_payment_confirmation" : existing.category === "inventory_share" ? "inventory_share" : "connect_message",
        toDigits: digits,
        bodyParameters: [
          existing.recipientName || "Customer",
          existing.receiptNumber || existing.trackingCode || "NEXORA MAX",
          existing.bodyText || existing.amountLabel || "Update"
        ]
      });
      const endpoint = `https://graph.facebook.com/${cfg.apiVersion}/${encodeURIComponent(
        cfg.phoneNumberId
      )}/messages`;
      const metaRes = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.accessToken}`
        },
        body: JSON.stringify(metaRequestBody)
      });
      const metaJson = await metaRes.json().catch(() => ({}));
      const nowIso = new Date(nowFn()).toISOString();
      if (!metaRes.ok || !metaJson.messages?.[0]?.id) {
        const errCode = String(metaJson.error?.code || metaRes.status || "META_API_ERROR");
        const errMsg = String(metaJson.error?.message || `Meta WhatsApp API returned HTTP ${metaRes.status}.`).slice(0, 300);
        await updateMessageStatus(
          existing.id,
          {
            status: "failed",
            retryCount: Number(existing.retryCount || 0) + 1,
            errorCode: errCode,
            errorMessage: errMsg,
            updatedAtIso: nowIso
          },
          caller.token
        );
        res.status(metaRes.status >= 400 && metaRes.status < 500 ? metaRes.status : 502).json({
          ok: false,
          sent: false,
          messageId: existing.id,
          status: "failed",
          errorCode: errCode,
          error: errMsg
        });
        return;
      }
      const wamid = String(metaJson.messages[0].id);
      await updateMessageStatus(
        existing.id,
        {
          status: "sent",
          wamid,
          retryCount: Number(existing.retryCount || 0) + 1,
          errorCode: "",
          errorMessage: "",
          updatedAtIso: nowIso
        },
        caller.token
      );
      if (existing.conversationId) {
        const conv = await loadConversationById(existing.conversationId, caller.token);
        if (conv) {
          await upsertConversationRecord({ ...conv, lastStatus: "sent", updatedAtIso: nowIso }, caller.token);
        }
      }
      res.json({
        ok: true,
        sent: true,
        messageId: existing.id,
        wamid,
        status: "sent"
      });
    } catch {
      res.status(500).json({ ok: false, sent: false, errorCode: "WHATSAPP_SERVER_ERROR", error: "Retry failed." });
    }
  });
  app.get("/api/whatsapp/entity-status", async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const businessId = String(req.query.businessId || "").trim();
      const relatedEntityType = String(req.query.relatedEntityType || "").trim() || void 0;
      const relatedEntityId = String(req.query.relatedEntityId || "").trim() || void 0;
      if (!businessId || !BUSINESS_ID_REGEX.test(businessId)) {
        res.status(400).json({ error: "Valid businessId is required." });
        return;
      }
      const accessCheck = await verifyBusinessAccess(caller.token, caller.account.uid, businessId);
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }
      const messages = (await listMessagesForFilter({
        businessId,
        relatedEntityType,
        relatedEntityId,
        authToken: caller.token
      })).sort((a, b) => (b.createdAtIso || "").localeCompare(a.createdAtIso || ""));
      res.json({ messages });
    } catch {
      res.status(500).json({ error: "Unable to fetch WhatsApp entity logs." });
    }
  });
  app.post("/api/whatsapp/opt-out", async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const parsed = optOutSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ errorCode: "INVALID_REQUEST", error: "Invalid opt-out payload." });
        return;
      }
      const accessCheck = await verifyBusinessAccess(
        caller.token,
        caller.account.uid,
        parsed.data.businessId
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ errorCode: "FORBIDDEN", error: accessCheck.error });
        return;
      }
      const e164 = normalizeWhatsAppPhone(parsed.data.customerPhone, parsed.data.dialCode);
      const digits = formatWhatsAppPhoneDigits(parsed.data.customerPhone, parsed.data.dialCode);
      if (!e164 || !digits) {
        res.status(400).json({ errorCode: "INVALID_WHATSAPP_PHONE", error: "Invalid phone number." });
        return;
      }
      const nowIso = new Date(nowFn()).toISOString();
      const contactId = buildContactDocId(parsed.data.businessId, digits);
      const existing = await loadContactRecord(contactId, caller.token);
      const updated = {
        id: contactId,
        businessId: parsed.data.businessId,
        ownerId: accessCheck.ownerId,
        phoneE164: e164,
        phoneHash: sha256Hex2(e164),
        optedOut: parsed.data.optedOut,
        ...parsed.data.optedOut ? { optedOutAtIso: nowIso } : {},
        ...parsed.data.reason ? { optedOutReason: parsed.data.reason } : {},
        ...existing?.lastInboundAtIso ? { lastInboundAtIso: existing.lastInboundAtIso } : {},
        updatedAtIso: nowIso
      };
      await upsertContactRecord(updated, caller.token);
      res.json({ ok: true, optedOut: updated.optedOut, contactId });
    } catch {
      res.status(500).json({ errorCode: "WHATSAPP_SERVER_ERROR", error: "Unable to update opt-out state." });
    }
  });
  app.get("/api/whatsapp/status/:shipmentId", async (req, res) => {
    try {
      const caller = await requireVerifiedCaller(req, res);
      if (!caller) return;
      const shipmentId = String(req.params.shipmentId || "").trim();
      const businessId = String(req.query.businessId || "").trim();
      if (!shipmentId || !businessId) {
        res.status(400).json({ error: "shipmentId and businessId are required." });
        return;
      }
      const accessCheck = await verifyBusinessAccess(
        caller.token,
        caller.account.uid,
        businessId,
        "logistics"
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }
      const messages = (await listMessagesForFilter({
        businessId,
        shipmentId,
        authToken: caller.token
      })).sort((a, b) => (b.createdAtIso || "").localeCompare(a.createdAtIso || ""));
      res.json({ messages });
    } catch {
      res.status(500).json({ error: "Unable to fetch WhatsApp delivery logs." });
    }
  });
  app.get("/api/whatsapp/webhook", webhookRateLimiter.middleware(), (req, res) => {
    const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
    const mode = String(req.query["hub.mode"] || "");
    const token = String(req.query["hub.verify_token"] || "");
    const challenge = String(req.query["hub.challenge"] || "");
    if (!cfg.webhookVerifyToken) {
      res.status(503).json({
        errorCode: "WEBHOOK_NOT_CONFIGURED",
        error: "WHATSAPP_WEBHOOK_VERIFY_TOKEN is not configured on the server."
      });
      return;
    }
    if (mode === "subscribe" && challenge && timingSafeSecretEqual(token, cfg.webhookVerifyToken)) {
      res.status(200).type("text/plain").send(challenge);
      return;
    }
    res.status(403).json({
      errorCode: "WEBHOOK_VERIFY_FAILED",
      error: "Webhook verification failed."
    });
  });
  app.post("/api/whatsapp/webhook", webhookRateLimiter.middleware(), async (req, res) => {
    try {
      const cfg = resolveWhatsAppEnvConfig(ctx.deps?.envOverride);
      if (!cfg.appSecret) {
        res.status(503).json({
          errorCode: "WEBHOOK_SECRET_MISSING",
          error: "WHATSAPP_APP_SECRET is not configured."
        });
        return;
      }
      const reqWithRaw = req;
      const sigHeader = req.header("x-hub-signature-256");
      if (!verifyMetaWebhookSignature({
        appSecret: cfg.appSecret,
        rawBody: reqWithRaw.rawBody,
        signatureHeader: sigHeader
      })) {
        res.status(401).json({
          errorCode: "INVALID_WEBHOOK_SIGNATURE",
          error: "Invalid or missing X-Hub-Signature-256."
        });
        return;
      }
      const body = req.body || {};
      const adminToken = await getAdminToken();
      let processedCount = 0;
      let duplicateCount = 0;
      for (const entry of body.entry || []) {
        for (const change of entry.changes || []) {
          const value = change.value;
          if (!value) continue;
          const profileNameByDigits = /* @__PURE__ */ new Map();
          for (const c of value.contacts || []) {
            const digits = String(c.wa_id || "").replace(/\D/g, "");
            const nm = String(c.profile?.name || "").trim();
            if (digits && nm) profileNameByDigits.set(digits, nm);
          }
          for (const statusItem of value.statuses || []) {
            const wamid = String(statusItem.id || "").trim();
            const rawStatus = String(statusItem.status || "").trim().toLowerCase();
            if (!wamid || !rawStatus) continue;
            const eventId = `waevt_${sha256Hex2(`status:${wamid}:${rawStatus}`).slice(0, 28)}`;
            if (await isWebhookProcessed(eventId, adminToken)) {
              duplicateCount += 1;
              continue;
            }
            const existingMsg = await findMessageByWamid(wamid, adminToken);
            if (existingMsg) {
              const eventTsIso = statusItem.timestamp ? new Date(Number(statusItem.timestamp) * 1e3 || nowFn()).toISOString() : new Date(nowFn()).toISOString();
              const mappedStatus = rawStatus === "read" ? "read" : rawStatus === "delivered" ? "delivered" : rawStatus === "failed" ? "failed" : "sent";
              const updates = {
                status: mappedStatus,
                updatedAtIso: new Date(nowFn()).toISOString()
              };
              if (mappedStatus === "delivered") updates.deliveredAtIso = eventTsIso;
              if (mappedStatus === "read") updates.readAtIso = eventTsIso;
              if (mappedStatus === "failed" && statusItem.errors?.[0]) {
                updates.errorCode = String(statusItem.errors[0].code || "META_DELIVERY_FAILED");
                updates.errorMessage = String(
                  statusItem.errors[0].message || statusItem.errors[0].title || "Delivery failed"
                ).slice(0, 300);
              }
              await updateMessageStatus(existingMsg.id, updates, adminToken);
              if (existingMsg.conversationId) {
                const conv = await loadConversationById(existingMsg.conversationId, adminToken);
                if (conv) {
                  await upsertConversationRecord(
                    { ...conv, lastStatus: mappedStatus, updatedAtIso: new Date(nowFn()).toISOString() },
                    adminToken
                  );
                }
              }
            }
            await markWebhookProcessed(
              eventId,
              { kind: "status", wamid, status: rawStatus },
              adminToken
            );
            processedCount += 1;
          }
          for (const inbound of value.messages || []) {
            const inboundId = String(inbound.id || "").trim();
            const fromDigits = String(inbound.from || "").replace(/\D/g, "");
            if (!fromDigits) continue;
            const eventId = `waevt_${sha256Hex2(
              `inbound:${inboundId || `${fromDigits}:${inbound.timestamp || ""}`}`
            ).slice(0, 28)}`;
            if (await isWebhookProcessed(eventId, adminToken)) {
              duplicateCount += 1;
              continue;
            }
            const e164 = `+${fromDigits}`;
            const phoneHash = sha256Hex2(e164);
            const nowIso = inbound.timestamp ? new Date(Number(inbound.timestamp) * 1e3 || nowFn()).toISOString() : new Date(nowFn()).toISOString();
            const rawType = String(inbound.type || "text").toLowerCase();
            const textBody = inbound.text?.body || inbound.image?.caption || inbound.document?.caption || inbound.button?.text || inbound.interactive?.button_reply?.title || inbound.interactive?.list_reply?.title || (rawType === "image" ? "[Image received]" : rawType === "document" ? `[Document: ${inbound.document?.filename || "file"}]` : rawType === "audio" ? "[Voice message]" : `[${rawType}]`);
            const isOptOut = detectWhatsAppOptOutKeyword(textBody);
            const isOptIn = detectWhatsAppOptInKeyword(textBody);
            const senderDisplay = profileNameByDigits.get(fromDigits);
            const globalContactId = buildContactDocId(void 0, fromDigits);
            const existingGlobal = await loadContactRecord(globalContactId, adminToken);
            const updatedContact = {
              id: globalContactId,
              phoneE164: e164,
              phoneHash,
              ...senderDisplay ? { customerName: senderDisplay } : {},
              optedOut: isOptOut ? true : isOptIn ? false : Boolean(existingGlobal?.optedOut),
              ...isOptOut ? { optedOutAtIso: nowIso, optedOutReason: "Customer replied STOP" } : {},
              lastInboundAtIso: nowIso,
              updatedAtIso: new Date(nowFn()).toISOString()
            };
            await upsertContactRecord(updatedContact, adminToken);
            const matchingConvs = await findConversationsByPhoneHash(phoneHash, adminToken);
            for (const conv of matchingConvs) {
              const inboundMsgId = `wamsg_${sha256Hex2(`in:${conv.id}:${inboundId || nowIso}`).slice(0, 32)}`;
              const inboundMsg = {
                id: inboundMsgId,
                businessId: conv.businessId,
                ownerId: conv.ownerId,
                category: "inbound",
                direction: "inbound",
                conversationId: conv.id,
                relatedEntityType: "conversation",
                relatedEntityId: conv.id,
                recipientName: senderDisplay || conv.customerName,
                recipientPhoneE164: e164,
                recipientPhoneHash: phoneHash,
                templateName: "inbound_customer_message",
                messageType: rawType === "image" ? "image" : rawType === "document" ? "document" : "text",
                bodyText: textBody.slice(0, 2e3),
                ...inbound.document?.filename ? { filename: inbound.document.filename } : {},
                ...inboundId ? { wamid: inboundId } : {},
                status: "delivered",
                consentGranted: !updatedContact.optedOut,
                withinServiceWindow: true,
                sentByUid: "whatsapp_customer",
                createdAtIso: nowIso,
                updatedAtIso: new Date(nowFn()).toISOString()
              };
              await saveMessageRecord(inboundMsg, adminToken);
              await syncConversationAfterMessage({
                msg: inboundMsg,
                customerName: senderDisplay || conv.customerName,
                previewText: textBody,
                optedOut: updatedContact.optedOut,
                lastInboundAtIso: nowIso,
                incrementUnread: true,
                authToken: adminToken
              });
            }
            await markWebhookProcessed(
              eventId,
              {
                kind: "inbound",
                phoneHash,
                optedOut: updatedContact.optedOut,
                conversationsMatched: matchingConvs.length
              },
              adminToken
            );
            processedCount += 1;
          }
        }
      }
      res.status(200).json({
        received: true,
        processedCount,
        duplicateCount
      });
    } catch (err) {
      console.error("WhatsApp webhook error:", err instanceof Error ? err.message : "unknown");
      res.status(500).json({
        errorCode: "WEBHOOK_PROCESSING_ERROR",
        error: "Unable to process WhatsApp webhook event."
      });
    }
  });
}

// api/_cloudinaryRoutes.ts
import crypto4 from "node:crypto";
import { z as z3 } from "zod";

// shared/cloudinaryEngine.ts
var CLOUDINARY_IMAGE_MIMES = /* @__PURE__ */ new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/heic",
  "image/heif"
]);
var CLOUDINARY_VIDEO_MIMES = /* @__PURE__ */ new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/mov",
  "video/x-m4v",
  "video/3gpp"
]);
var CLOUDINARY_RAW_MIMES = /* @__PURE__ */ new Set([
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
]);
var CLOUDINARY_SCOPE_MAX_BYTES = {
  profile_avatar: 10 * 1024 * 1024,
  business_logo: 10 * 1024 * 1024,
  business_cover: 10 * 1024 * 1024,
  business_document: 10 * 1024 * 1024,
  social_post_image: 10 * 1024 * 1024,
  social_poster: 10 * 1024 * 1024,
  social_post_video: 60 * 1024 * 1024,
  social_status: 40 * 1024 * 1024,
  marketplace_image: 10 * 1024 * 1024,
  marketplace_video: 60 * 1024 * 1024,
  chat_media: 40 * 1024 * 1024
};
var VALID_SCOPES = /* @__PURE__ */ new Set([
  "profile_avatar",
  "business_logo",
  "business_cover",
  "business_document",
  "social_post_image",
  "social_post_video",
  "social_poster",
  "social_status",
  "marketplace_image",
  "marketplace_video",
  "chat_media"
]);
function isValidCloudinaryScope(value) {
  return typeof value === "string" && VALID_SCOPES.has(value);
}
function sanitizeCloudinarySegment(input, fallback = "item", maxLen = 48) {
  const cleaned = String(input || "").trim().replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}
function normalizeCloudinaryMimeType(mimeType, fileName) {
  const base = String(mimeType || "").split(";")[0].trim().toLowerCase();
  if (base === "image/jpg") return "image/jpeg";
  if (base === "video/x-m4v") return "video/mp4";
  if (base === "video/mov") return "video/quicktime";
  if (base && base !== "application/octet-stream") {
    return base;
  }
  const ext = String(fileName || "").split(".").pop()?.trim().toLowerCase() || "";
  switch (ext) {
    case "jpg":
    case "jpeg":
    case "jfif":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "avif":
      return "image/avif";
    case "heic":
      return "image/heic";
    case "heif":
      return "image/heif";
    case "mp4":
    case "m4v":
      return "video/mp4";
    case "webm":
      return "video/webm";
    case "mov":
      return "video/quicktime";
    case "3gp":
    case "3gpp":
      return "video/3gpp";
    case "pdf":
      return "application/pdf";
    case "doc":
      return "application/msword";
    case "docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case "xls":
      return "application/vnd.ms-excel";
    case "xlsx":
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case "csv":
      return "text/csv";
    case "txt":
      return "text/plain";
    default:
      return base || "";
  }
}
function resolveCloudinaryResourceType(scope, mimeType, fileName) {
  const normalized = normalizeCloudinaryMimeType(mimeType, fileName);
  if (scope === "profile_avatar" || scope === "business_logo" || scope === "business_cover" || scope === "social_post_image" || scope === "social_poster" || scope === "marketplace_image") {
    return CLOUDINARY_IMAGE_MIMES.has(normalized) ? "image" : null;
  }
  if (scope === "social_post_video" || scope === "marketplace_video") {
    return CLOUDINARY_VIDEO_MIMES.has(normalized) ? "video" : null;
  }
  if (scope === "business_document") {
    if (CLOUDINARY_IMAGE_MIMES.has(normalized)) return "image";
    if (CLOUDINARY_RAW_MIMES.has(normalized)) return "raw";
    return null;
  }
  if (scope === "social_status") {
    if (CLOUDINARY_VIDEO_MIMES.has(normalized)) return "video";
    if (CLOUDINARY_IMAGE_MIMES.has(normalized)) return "image";
    return null;
  }
  if (scope === "chat_media") {
    if (CLOUDINARY_IMAGE_MIMES.has(normalized)) return "image";
    if (CLOUDINARY_VIDEO_MIMES.has(normalized)) return "video";
    if (CLOUDINARY_RAW_MIMES.has(normalized)) return "raw";
    return null;
  }
  return null;
}
function validateCloudinaryUploadRequest(input) {
  if (!isValidCloudinaryScope(input.scope)) {
    return {
      valid: false,
      errorCode: "INVALID_SCOPE",
      reason: "Unsupported media upload scope."
    };
  }
  const size = Number(input.sizeBytes);
  if (!Number.isFinite(size) || size <= 0) {
    return {
      valid: false,
      errorCode: "INVALID_SIZE",
      reason: "File size must be a positive number."
    };
  }
  const resourceType = resolveCloudinaryResourceType(input.scope, input.mimeType, input.fileName);
  if (!resourceType) {
    return {
      valid: false,
      errorCode: "UNSUPPORTED_MIME",
      reason: `Unsupported file type "${input.mimeType || "unknown"}" for ${input.scope}.`
    };
  }
  let maxSizeBytes = CLOUDINARY_SCOPE_MAX_BYTES[input.scope];
  if (input.scope === "social_status" && resourceType === "image") {
    maxSizeBytes = 10 * 1024 * 1024;
  } else if (input.scope === "chat_media") {
    maxSizeBytes = resourceType === "video" ? 40 * 1024 * 1024 : 10 * 1024 * 1024;
  }
  if (size > maxSizeBytes) {
    const maxMb = Math.round(maxSizeBytes / (1024 * 1024) * 10) / 10;
    return {
      valid: false,
      errorCode: "FILE_TOO_LARGE",
      reason: `File exceeds maximum allowed size of ${maxMb} MB.`,
      resourceType,
      maxSizeBytes
    };
  }
  return {
    valid: true,
    resourceType,
    maxSizeBytes
  };
}
function buildCloudinaryAssetFolder(baseFolder, scope, uid, businessId) {
  const root = sanitizeCloudinarySegment(baseFolder || "nexoramax", "nexoramax", 32);
  const safeUid = sanitizeCloudinarySegment(uid, "user", 64);
  const safeBiz = businessId ? sanitizeCloudinarySegment(businessId, "biz", 64) : "";
  switch (scope) {
    case "profile_avatar":
      return `${root}/users/${safeUid}/avatars`;
    case "business_logo":
      return `${root}/businesses/${safeBiz || safeUid}/logos`;
    case "business_cover":
      return `${root}/businesses/${safeBiz || safeUid}/covers`;
    case "business_document":
      return `${root}/businesses/${safeBiz || safeUid}/documents`;
    case "marketplace_image":
    case "marketplace_video":
      return `${root}/marketplace/${safeUid}/${safeBiz || safeUid}`;
    case "social_status":
      return `${root}/social/${safeUid}/statuses`;
    case "social_poster":
      return `${root}/social/${safeUid}/posters`;
    case "chat_media":
      return `${root}/messaging/${safeUid}`;
    case "social_post_video":
    case "social_post_image":
    default:
      return `${root}/social/${safeUid}/posts`;
  }
}
function buildCloudinaryCanonicalString(params) {
  const excluded = /* @__PURE__ */ new Set(["file", "api_key", "resource_type", "signature", "cloud_name"]);
  const entries = [];
  for (const [key, raw] of Object.entries(params)) {
    if (excluded.has(key)) continue;
    if (raw === void 0 || raw === null) continue;
    const value = String(raw).trim();
    if (!value) continue;
    entries.push([key, value]);
  }
  entries.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  return entries.map(([k, v]) => `${k}=${v}`).join("&");
}
function toCloudinaryAssetDocId(publicId) {
  const normalized = String(publicId || "").trim().replace(/^\/+|\/+$/g, "").replace(/\//g, "__").replace(/[^a-zA-Z0-9_-]/g, "_");
  if (!normalized) return "";
  if (normalized.length <= 128) return normalized;
  return normalized.slice(normalized.length - 128);
}
function isCloudinaryUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && (parsed.hostname === "res.cloudinary.com" || parsed.hostname.endsWith(".cloudinary.com"));
  } catch {
    return false;
  }
}
function parseCloudinaryUrlInfo(url) {
  if (!isCloudinaryUrl(url)) return null;
  try {
    const parsed = new URL(url.trim());
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length < 4) return null;
    const cloudName = segments[0];
    const rtRaw = segments[1];
    const resourceType = rtRaw === "video" ? "video" : rtRaw === "raw" ? "raw" : "image";
    const uploadIdx = segments.indexOf("upload");
    if (uploadIdx < 1 || uploadIdx + 1 >= segments.length) return null;
    let rest = segments.slice(uploadIdx + 1);
    const versionIdx = rest.findIndex((seg) => /^v\d+$/.test(seg));
    if (versionIdx >= 0) {
      rest = rest.slice(versionIdx + 1);
    } else if (rest.length > 1 && rest[0].includes(",")) {
      rest = rest.slice(1);
    }
    if (rest.length === 0) return null;
    const joined = rest.join("/");
    const lastSlash = joined.lastIndexOf("/");
    const dir = lastSlash >= 0 ? joined.slice(0, lastSlash + 1) : "";
    const last = lastSlash >= 0 ? joined.slice(lastSlash + 1) : joined;
    const publicId = resourceType === "raw" ? `${dir}${last}` : `${dir}${last.replace(/\.[a-zA-Z0-9]{1,8}$/, "")}`;
    const decodedPublicId = decodeURIComponent(publicId);
    const assetId = toCloudinaryAssetDocId(decodedPublicId);
    if (!decodedPublicId || !assetId) return null;
    return {
      cloudName,
      resourceType,
      publicId: decodedPublicId,
      assetId
    };
  } catch {
    return null;
  }
}

// api/_cloudinaryRoutes.ts
var signUploadRequestSchema = z3.object({
  scope: z3.enum([
    "profile_avatar",
    "business_logo",
    "business_cover",
    "business_document",
    "social_post_image",
    "social_post_video",
    "social_poster",
    "social_status",
    "marketplace_image",
    "marketplace_video",
    "chat_media"
  ]),
  mimeType: z3.string().trim().max(120).optional().default(""),
  fileName: z3.string().trim().max(180).optional(),
  sizeBytes: z3.number().finite().positive().max(80 * 1024 * 1024),
  businessId: z3.string().trim().min(1).max(128).optional()
});
var deleteMediaRequestSchema = z3.object({
  publicId: z3.string().trim().min(2).max(256).optional(),
  url: z3.string().trim().min(10).max(1024).optional(),
  resourceType: z3.enum(["image", "video", "raw"]).optional(),
  assetId: z3.string().trim().min(2).max(128).optional()
});
var PLACEHOLDER_CLOUDINARY_VALUES = /* @__PURE__ */ new Set([
  "MY_CLOUDINARY_CLOUD_NAME",
  "MY_CLOUDINARY_API_KEY",
  "MY_CLOUDINARY_API_SECRET",
  "YOUR_CLOUD_NAME",
  "YOUR_API_KEY",
  "YOUR_API_SECRET",
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET"
]);
function cleanCloudinaryEnvValue(raw) {
  const cleaned = String(raw || "").trim().replace(/^["']+|["']+$/g, "").replace(/[\r\n]+/g, "").trim();
  if (!cleaned) return "";
  if (PLACEHOLDER_CLOUDINARY_VALUES.has(cleaned.toUpperCase()) || /^<.*>$/.test(cleaned) && cleaned.length <= 64) {
    return "";
  }
  return cleaned;
}
function parseCloudinaryUrlEnv(rawUrl) {
  const cleaned = cleanCloudinaryEnvValue(rawUrl);
  if (!cleaned) return {};
  try {
    const normalized = cleaned.startsWith("cloudinary://") ? cleaned : "";
    if (!normalized) return {};
    const parsed = new URL(normalized);
    const cloudName = decodeURIComponent(parsed.hostname || "").trim();
    const apiKey = decodeURIComponent(parsed.username || "").trim();
    const apiSecret = decodeURIComponent(parsed.password || "").trim();
    return {
      ...cloudName ? { cloudName } : {},
      ...apiKey ? { apiKey } : {},
      ...apiSecret ? { apiSecret } : {}
    };
  } catch {
    return {};
  }
}
function readCloudinaryEnvConfig(override) {
  const fromUrl = override ? {} : parseCloudinaryUrlEnv(process.env.CLOUDINARY_URL);
  const cloudName = override && override.cloudName !== void 0 ? cleanCloudinaryEnvValue(override.cloudName) : cleanCloudinaryEnvValue(process.env.CLOUDINARY_CLOUD_NAME) || fromUrl.cloudName || "";
  const apiKey = override && override.apiKey !== void 0 ? cleanCloudinaryEnvValue(override.apiKey) : cleanCloudinaryEnvValue(process.env.CLOUDINARY_API_KEY) || fromUrl.apiKey || "";
  const apiSecret = override && override.apiSecret !== void 0 ? cleanCloudinaryEnvValue(override.apiSecret) : cleanCloudinaryEnvValue(process.env.CLOUDINARY_API_SECRET) || fromUrl.apiSecret || "";
  const baseFolder = cleanCloudinaryEnvValue(override?.baseFolder ?? process.env.CLOUDINARY_UPLOAD_FOLDER) || "nexoramax";
  return {
    cloudName,
    apiKey,
    apiSecret,
    baseFolder
  };
}
function listMissingCloudinaryEnvVars(config) {
  const missing = [];
  if (!config.cloudName) missing.push("CLOUDINARY_CLOUD_NAME");
  if (!config.apiKey) missing.push("CLOUDINARY_API_KEY");
  if (!config.apiSecret) missing.push("CLOUDINARY_API_SECRET");
  return missing;
}
function computeCloudinarySignature(params, apiSecret) {
  const canonical = buildCloudinaryCanonicalString(params);
  return crypto4.createHash("sha1").update(`${canonical}${apiSecret}`).digest("hex");
}
function extractBearerToken(req) {
  const authHeader = String(req.headers.authorization || "");
  return authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
}
function registerCloudinaryRoutes(app, ctx) {
  const fetchImpl = ctx.deps?.fetchFn ?? fetch;
  const nowMs = ctx.deps?.nowMs ?? (() => Date.now());
  const verifyToken = ctx.deps?.verifyToken ?? ctx.verifyFirebaseIdToken;
  const verifyBusinessAccess = ctx.deps?.verifyBusinessAccess ?? ctx.verifyBusinessMemberPermission;
  const getServiceToken = ctx.deps?.getServiceAccessToken ?? ctx.mintAdminAccessToken;
  const signRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 6e4,
    maxRequests: 45,
    prefix: "media_sign"
  });
  const deleteRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 6e4,
    maxRequests: 45,
    prefix: "media_delete"
  });
  const readMediaAssetSnapshot = async (assetId, authToken) => {
    if (ctx.deps?.getMediaAssetById) {
      return ctx.deps.getMediaAssetById(assetId, authToken);
    }
    const tryFetch = async (bearer) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4e3);
      try {
        return await fetchImpl(
          `${ctx.firestoreBase}/documents/media_assets/${encodeURIComponent(assetId)}`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${bearer}` },
            signal: controller.signal
          }
        );
      } finally {
        clearTimeout(timer);
      }
    };
    let res = await tryFetch(authToken);
    if ((res.status === 401 || res.status === 403) && getServiceToken) {
      const adminToken = await getServiceToken().catch(() => null);
      if (adminToken) {
        res = await tryFetch(adminToken);
      }
    }
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Firestore read failed with status ${res.status}`);
    }
    const json = await res.json().catch(() => ({}));
    const decoded = ctx.decodeFirestoreFields(json.fields);
    const refsRaw = Array.isArray(decoded.references) ? decoded.references : [];
    const references = refsRaw.filter((item) => Boolean(item && typeof item === "object")).map((item) => ({
      entityType: String(item.entityType || ""),
      entityId: String(item.entityId || "")
    })).filter((item) => item.entityType && item.entityId);
    return {
      id: String(decoded.id || assetId),
      publicId: String(decoded.publicId || ""),
      ownerId: String(decoded.ownerId || ""),
      businessId: decoded.businessId ? String(decoded.businessId) : void 0,
      resourceType: decoded.resourceType === "video" ? "video" : decoded.resourceType === "raw" ? "raw" : "image",
      refCount: typeof decoded.refCount === "number" ? decoded.refCount : references.length,
      references
    };
  };
  const removeMediaAssetDoc = async (assetId, authToken) => {
    if (ctx.deps?.deleteMediaAssetDoc) {
      await ctx.deps.deleteMediaAssetDoc(assetId, authToken);
      return;
    }
    const tryDelete = async (bearer) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4e3);
      try {
        return await fetchImpl(
          `${ctx.firestoreBase}/documents/media_assets/${encodeURIComponent(assetId)}`,
          {
            method: "DELETE",
            headers: { Authorization: `Bearer ${bearer}` },
            signal: controller.signal
          }
        );
      } finally {
        clearTimeout(timer);
      }
    };
    let res = await tryDelete(authToken);
    if ((res.status === 401 || res.status === 403) && getServiceToken) {
      const adminToken = await getServiceToken().catch(() => null);
      if (adminToken) {
        res = await tryDelete(adminToken);
      }
    }
    if (!res.ok && res.status !== 404) {
      console.warn(`[Cloudinary] Unable to delete media_assets/${assetId}: status ${res.status}`);
    }
  };
  app.get("/api/media/config", async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ errorCode: "UNAUTHORIZED", error: "Authentication required." });
      return;
    }
    const account = await verifyToken(token);
    if (!account || account.disabled) {
      res.status(401).json({ errorCode: "UNAUTHORIZED", error: "Invalid or expired authentication session." });
      return;
    }
    const config = readCloudinaryEnvConfig(ctx.deps?.envOverride);
    const missingVars = listMissingCloudinaryEnvVars(config);
    res.json({
      configured: missingVars.length === 0,
      cloudName: config.cloudName || null,
      baseFolder: config.baseFolder,
      missingVars
    });
  });
  app.post("/api/media/sign-upload", async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ errorCode: "UNAUTHORIZED", error: "Authentication required to upload media." });
      return;
    }
    const account = await verifyToken(token);
    if (!account || account.disabled) {
      res.status(401).json({ errorCode: "UNAUTHORIZED", error: "Invalid or expired authentication session." });
      return;
    }
    if (!account.emailVerified) {
      res.status(403).json({
        errorCode: "EMAIL_NOT_VERIFIED",
        error: "Please verify your email address before uploading media."
      });
      return;
    }
    const signRate = signRateLimiter.check(account.uid, nowMs());
    if (!signRate.allowed) {
      res.setHeader("Retry-After", String(signRate.retryAfterSec));
      res.status(429).json({
        errorCode: "RATE_LIMITED",
        error: "Too many upload requests. Please wait a moment and try again.",
        retryAfterSec: signRate.retryAfterSec
      });
      return;
    }
    const parsed = signUploadRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        errorCode: "INVALID_MEDIA_REQUEST",
        error: parsed.error.issues[0]?.message || "Invalid media upload request."
      });
      return;
    }
    const config = readCloudinaryEnvConfig(ctx.deps?.envOverride);
    const missingVars = listMissingCloudinaryEnvVars(config);
    if (missingVars.length > 0) {
      console.warn(
        `[Cloudinary] /api/media/sign-upload rejected: missing server env vars: ${missingVars.join(", ")}`
      );
      res.status(503).json({
        errorCode: "MEDIA_SERVICE_NOT_CONFIGURED",
        error: `Cloudinary has not been configured on the server (missing: ${missingVars.join(", ")}).`,
        missingVars
      });
      return;
    }
    const { scope, mimeType, fileName, sizeBytes, businessId } = parsed.data;
    const normalizedMimeType = normalizeCloudinaryMimeType(mimeType, fileName);
    const validation = validateCloudinaryUploadRequest({
      scope,
      mimeType: normalizedMimeType,
      fileName,
      sizeBytes
    });
    if (!validation.valid || !validation.resourceType) {
      res.status(400).json({
        errorCode: validation.errorCode || "INVALID_MEDIA_FILE",
        error: validation.reason || "Unsupported media file."
      });
      return;
    }
    if (businessId && businessId !== account.uid && businessId !== `transporter_${account.uid}`) {
      const access = await verifyBusinessAccess(ctx.firestoreBase, token, account.uid, businessId);
      if (!access.ok) {
        const errorCode = access.status === 503 ? "FIREBASE_ACCESS_UNAVAILABLE" : access.status === 404 ? "BUSINESS_NOT_FOUND" : "FORBIDDEN";
        res.status(access.status).json({
          errorCode,
          error: access.error
        });
        return;
      }
    }
    const folder = buildCloudinaryAssetFolder(
      config.baseFolder,
      scope,
      account.uid,
      businessId
    );
    const uniqueSuffix = `${nowMs()}_${crypto4.randomBytes(5).toString("hex")}`;
    const safeScopeTag = sanitizeCloudinarySegment(scope, "media", 24);
    const publicIdLeaf = `${safeScopeTag}_${uniqueSuffix}`;
    const publicId = `${folder}/${publicIdLeaf}`;
    const timestamp = Math.floor(nowMs() / 1e3);
    const signature = computeCloudinarySignature(
      {
        folder,
        public_id: publicIdLeaf,
        timestamp
      },
      config.apiSecret
    );
    res.json({
      configured: true,
      cloudName: config.cloudName,
      apiKey: config.apiKey,
      timestamp,
      signature,
      folder,
      publicId,
      publicIdLeaf,
      assetId: toCloudinaryAssetDocId(publicId),
      resourceType: validation.resourceType,
      maxSizeBytes: validation.maxSizeBytes,
      uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/${validation.resourceType}/upload`
    });
  });
  app.post("/api/media/delete", async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ errorCode: "UNAUTHORIZED", error: "Authentication required to delete media." });
      return;
    }
    const account = await verifyToken(token);
    if (!account || account.disabled) {
      res.status(401).json({ errorCode: "UNAUTHORIZED", error: "Invalid or expired authentication session." });
      return;
    }
    if (!account.emailVerified) {
      res.status(403).json({
        errorCode: "EMAIL_NOT_VERIFIED",
        error: "Please verify your email address before deleting media."
      });
      return;
    }
    const deleteRate = deleteRateLimiter.check(account.uid, nowMs());
    if (!deleteRate.allowed) {
      res.setHeader("Retry-After", String(deleteRate.retryAfterSec));
      res.status(429).json({
        errorCode: "RATE_LIMITED",
        error: "Too many delete requests. Please wait a moment.",
        retryAfterSec: deleteRate.retryAfterSec
      });
      return;
    }
    const parsed = deleteMediaRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        errorCode: "INVALID_DELETE_REQUEST",
        error: "A valid Cloudinary URL or publicId is required."
      });
      return;
    }
    const config = readCloudinaryEnvConfig(ctx.deps?.envOverride);
    const missingVars = listMissingCloudinaryEnvVars(config);
    if (missingVars.length > 0) {
      console.warn(
        `[Cloudinary] /api/media/delete rejected: missing server env vars: ${missingVars.join(", ")}`
      );
      res.status(503).json({
        errorCode: "MEDIA_SERVICE_NOT_CONFIGURED",
        error: `Cloudinary has not been configured on the server (missing: ${missingVars.join(", ")}).`,
        missingVars
      });
      return;
    }
    let publicId = parsed.data.publicId || "";
    let resourceType = parsed.data.resourceType || "image";
    if (parsed.data.url) {
      const info = parseCloudinaryUrlInfo(parsed.data.url);
      if (!info) {
        res.status(400).json({
          errorCode: "INVALID_MEDIA_URL",
          error: "Only Cloudinary media URLs managed by this app can be deleted here."
        });
        return;
      }
      if (info.cloudName && info.cloudName !== config.cloudName) {
        res.status(403).json({
          errorCode: "CLOUD_NAME_MISMATCH",
          error: "Media asset belongs to an external Cloudinary account."
        });
        return;
      }
      publicId = publicId || info.publicId;
      if (!parsed.data.resourceType) {
        resourceType = info.resourceType;
      }
    }
    if (!publicId) {
      res.status(400).json({
        errorCode: "MISSING_PUBLIC_ID",
        error: "Missing publicId for media deletion."
      });
      return;
    }
    const assetId = parsed.data.assetId || toCloudinaryAssetDocId(publicId);
    let snapshot = null;
    try {
      snapshot = await readMediaAssetSnapshot(assetId, token);
    } catch (err) {
      res.status(503).json({
        errorCode: "MEDIA_METADATA_UNAVAILABLE",
        error: err instanceof Error ? err.message : "Unable to verify media ownership right now."
      });
      return;
    }
    if (snapshot) {
      let authorized = snapshot.ownerId === account.uid;
      if (!authorized && snapshot.businessId) {
        const access = await verifyBusinessAccess(
          ctx.firestoreBase,
          token,
          account.uid,
          snapshot.businessId
        );
        authorized = access.ok && access.isOwner;
      }
      if (!authorized) {
        res.status(403).json({
          errorCode: "FORBIDDEN",
          error: "You do not have permission to delete this media asset."
        });
        return;
      }
      const activeRefs = Math.max(snapshot.refCount, snapshot.references.length);
      if (activeRefs > 0) {
        res.status(409).json({
          deleted: false,
          errorCode: "MEDIA_STILL_REFERENCED",
          refCount: activeRefs,
          error: "Media asset is still referenced by active records and cannot be deleted yet."
        });
        return;
      }
      resourceType = snapshot.resourceType || resourceType;
    } else {
      const safeUid = sanitizeCloudinarySegment(account.uid, "user", 64);
      if (!publicId.includes(`/${safeUid}/`) && !publicId.startsWith(`${safeUid}/`)) {
        res.status(403).json({
          errorCode: "FORBIDDEN",
          error: "Unauthorized media asset deletion request."
        });
        return;
      }
    }
    const timestamp = Math.floor(nowMs() / 1e3);
    const signature = computeCloudinarySignature(
      {
        invalidate: "true",
        public_id: publicId,
        timestamp
      },
      config.apiSecret
    );
    const formBody = new URLSearchParams({
      public_id: publicId,
      api_key: config.apiKey,
      timestamp: String(timestamp),
      invalidate: "true",
      signature
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1e4);
    try {
      const destroyRes = await fetchImpl(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/${resourceType}/destroy`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: formBody.toString(),
          signal: controller.signal
        }
      );
      const destroyJson = await destroyRes.json().catch(() => ({}));
      if (!destroyRes.ok) {
        res.status(502).json({
          deleted: false,
          errorCode: "CLOUDINARY_DELETE_FAILED",
          error: destroyJson.error?.message || "Cloudinary delete request failed."
        });
        return;
      }
      if (snapshot) {
        await removeMediaAssetDoc(assetId, token);
      }
      res.json({
        deleted: true,
        publicId,
        assetId,
        resourceType,
        result: destroyJson.result || "ok"
      });
    } catch (err) {
      res.status(502).json({
        deleted: false,
        errorCode: "CLOUDINARY_DELETE_NETWORK_ERROR",
        error: err instanceof Error ? err.message : "Unable to reach Cloudinary delete API."
      });
    } finally {
      clearTimeout(timer);
    }
  });
}

// api/_communicationRoutes.ts
import crypto6 from "node:crypto";

// shared/communicationEngine.ts
function normalizeCommunicationPhone(rawPhone, dialCode) {
  return normalizeWhatsAppPhone(rawPhone, dialCode) || "";
}
function formatCommunicationPhoneDigits(e164, dialCode) {
  return formatWhatsAppPhoneDigits(e164, dialCode) || "";
}
function maskCommunicationPhone(e164) {
  return maskPhoneForDisplay(e164);
}
var GSM7_BASIC = `@\xA3$\xA5\xE8\xE9\xF9\xEC\xF2\xC7
\xD8\xF8\r\xC5\xE5\u0394_\u03A6\u0393\u039B\u03A9\u03A0\u03A8\u03A3\u0398\u039E\xC6\xE6\xDF\xC9 !"#\xA4%&'()*+,-./0123456789:;<=>?\xA1ABCDEFGHIJKLMNOPQRSTUVWXYZ\xC4\xD6\xD1\xDC\xA7\xBFabcdefghijklmnopqrstuvwxyz\xE4\xF6\xF1\xFC\xE0`;
var GSM7_EXTENDED = "^{}\\[~]|\u20AC\f";
function estimateSmsSegments(text) {
  const safe = String(text || "");
  if (!safe) {
    return {
      encoding: "gsm7",
      charCount: 0,
      unitCount: 0,
      segments: 0,
      maxPerSingle: 160,
      maxPerMulti: 153
    };
  }
  let isGsm7 = true;
  let septets = 0;
  for (const ch of safe) {
    if (GSM7_BASIC.includes(ch)) {
      septets += 1;
    } else if (GSM7_EXTENDED.includes(ch)) {
      septets += 2;
    } else {
      isGsm7 = false;
      break;
    }
  }
  if (isGsm7) {
    const segments2 = septets <= 160 ? 1 : Math.ceil(septets / 153);
    return {
      encoding: "gsm7",
      charCount: safe.length,
      unitCount: septets,
      segments: segments2,
      maxPerSingle: 160,
      maxPerMulti: 153
    };
  }
  const units = safe.length;
  const segments = units <= 70 ? 1 : Math.ceil(units / 67);
  return {
    encoding: "ucs2",
    charCount: safe.length,
    unitCount: units,
    segments,
    maxPerSingle: 70,
    maxPerMulti: 67
  };
}
function sanitizeSmsText(raw, maxChars = 640) {
  const cleaned = String(raw || "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\u2026/g, "...").replace(/\u00A0/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}
function isPromotionalCategory(category) {
  return category === "promotional_update";
}
function resolveChannelPlan(params) {
  let mode = params.requestedMode || "whatsapp_first_sms_fallback";
  if (!params.requestedMode && params.customerPreference?.preferredChannel) {
    if (params.customerPreference.preferredChannel === "sms") mode = "sms_only";
    else if (params.customerPreference.preferredChannel === "both") mode = "both";
    else mode = "whatsapp_only";
  }
  if (mode === "whatsapp_only") {
    return { primaryChannels: ["whatsapp"], fallbackChannel: null, effectiveMode: mode };
  }
  if (mode === "sms_only") {
    return { primaryChannels: ["sms"], fallbackChannel: null, effectiveMode: mode };
  }
  if (mode === "both") {
    return { primaryChannels: ["whatsapp", "sms"], fallbackChannel: null, effectiveMode: mode };
  }
  if (!params.whatsappConfigured && params.smsConfigured) {
    return {
      primaryChannels: ["sms"],
      fallbackChannel: null,
      effectiveMode: "whatsapp_first_sms_fallback"
    };
  }
  return {
    primaryChannels: ["whatsapp"],
    fallbackChannel: params.smsConfigured ? "sms" : null,
    effectiveMode: "whatsapp_first_sms_fallback"
  };
}
function shouldFallbackToSms(params) {
  if (params.deliveryMode !== "whatsapp_first_sms_fallback") return false;
  if (params.whatsappSucceeded) return false;
  if (!params.smsConfigured) return false;
  const code = String(params.whatsappErrorCode || "").toUpperCase();
  if (code === "OPTED_OUT_GLOBAL") return false;
  return true;
}
function checkRecipientConsentForChannel(params) {
  const promotional = Boolean(params.isPromotional || isPromotionalCategory(params.category));
  if (!params.consentGranted) {
    return {
      allowed: false,
      errorCode: "CONSENT_REQUIRED",
      reason: "Customer consent is required before sending this notification."
    };
  }
  const pref = params.preference;
  if (params.channel === "whatsapp" && (params.legacyWhatsappOptedOut || pref?.whatsappOptedOut)) {
    return {
      allowed: false,
      errorCode: "WHATSAPP_OPTED_OUT",
      reason: "Customer has opted out of WhatsApp messages."
    };
  }
  if (params.channel === "sms" && pref?.smsOptedOut) {
    return {
      allowed: false,
      errorCode: "SMS_OPTED_OUT",
      reason: "Customer has opted out of SMS messages."
    };
  }
  if (promotional && pref && pref.allowPromotional === false) {
    return {
      allowed: false,
      errorCode: "PROMOTIONAL_OPTED_OUT",
      reason: "Customer has opted out of promotional updates."
    };
  }
  if (!promotional && pref && pref.allowTransactional === false) {
    return {
      allowed: false,
      errorCode: "TRANSACTIONAL_OPTED_OUT",
      reason: "Customer has disabled transactional notifications."
    };
  }
  return { allowed: true };
}
function buildCommunicationIdempotencyKey(params) {
  const raw = params.callerKey ? `${params.businessId}:${params.channel}:${params.callerKey.trim()}` : `${params.businessId}:${params.channel}:${params.category}:${params.relatedEntityId || "general"}:${params.recipientPhoneE164}:${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}`;
  return raw.slice(0, 180);
}
function detectSmsOptOutKeyword(text) {
  const normalized = String(text || "").trim().toLowerCase().replace(/[!.,?]+$/g, "");
  return ["stop", "unsubscribe", "optout", "opt out", "sitisha", "acha", "arret", "arr\xEAt"].includes(
    normalized
  );
}
function detectSmsOptInKeyword(text) {
  const normalized = String(text || "").trim().toLowerCase().replace(/[!.,?]+$/g, "");
  return ["start", "subscribe", "optin", "opt in", "anza", "endelea", "reprendre"].includes(
    normalized
  );
}
function computeCommunicationStats(logs, nowMs = Date.now()) {
  const stats = {
    totalSent: 0,
    whatsappCount: 0,
    smsCount: 0,
    deliveredCount: 0,
    readCount: 0,
    failedCount: 0,
    pendingCount: 0,
    optedOutBlockedCount: 0,
    fallbackUsedCount: 0,
    totalSegments: 0,
    costByCurrency: {},
    byCategory: {},
    recentTotal24h: 0
  };
  const dayAgoMs = nowMs - 24 * 60 * 60 * 1e3;
  for (const log of logs) {
    stats.totalSent += 1;
    if (log.channel === "whatsapp") stats.whatsappCount += 1;
    if (log.channel === "sms") stats.smsCount += 1;
    if (log.status === "delivered") stats.deliveredCount += 1;
    else if (log.status === "read") {
      stats.readCount += 1;
      stats.deliveredCount += 1;
    } else if (log.status === "failed") stats.failedCount += 1;
    else if (log.status === "pending" || log.status === "queued") stats.pendingCount += 1;
    else if (log.status === "opted_out_blocked") stats.optedOutBlockedCount += 1;
    if (log.fallbackUsed) stats.fallbackUsedCount += 1;
    if (typeof log.segments === "number" && Number.isFinite(log.segments)) {
      stats.totalSegments += log.segments;
    }
    if (typeof log.costAmount === "number" && Number.isFinite(log.costAmount) && log.costAmount > 0) {
      const cur = (log.costCurrency || "USD").toUpperCase();
      stats.costByCurrency[cur] = Number(((stats.costByCurrency[cur] || 0) + log.costAmount).toFixed(6));
    }
    const cat = log.category || "business_event";
    stats.byCategory[cat] = (stats.byCategory[cat] || 0) + 1;
    const ts = Date.parse(log.createdAtIso || "");
    if (Number.isFinite(ts) && ts >= dayAgoMs) {
      stats.recentTotal24h += 1;
    }
  }
  return stats;
}

// api/_smsGateway.ts
import crypto5 from "node:crypto";
function resolveSmsEnvConfig(override) {
  const rawPref = String(override?.preferredProvider ?? process.env.SMS_PROVIDER ?? "auto").trim().toLowerCase();
  const preferredProvider = rawPref === "beem" || rawPref === "africastalking" || rawPref === "twilio" ? rawPref : "auto";
  return {
    preferredProvider,
    webhookSecret: String(override?.webhookSecret ?? process.env.SMS_WEBHOOK_SECRET ?? "").trim(),
    beemApiKey: String(override?.beemApiKey ?? process.env.BEEM_API_KEY ?? "").trim(),
    beemSecretKey: String(override?.beemSecretKey ?? process.env.BEEM_SECRET_KEY ?? "").trim(),
    beemSourceAddr: String(override?.beemSourceAddr ?? process.env.BEEM_SOURCE_ADDR ?? "NEXORAMAX").trim(),
    atApiKey: String(override?.atApiKey ?? process.env.AFRICASTALKING_API_KEY ?? "").trim(),
    atUsername: String(override?.atUsername ?? process.env.AFRICASTALKING_USERNAME ?? "").trim(),
    atSenderId: String(override?.atSenderId ?? process.env.AFRICASTALKING_SENDER_ID ?? "").trim(),
    twilioAccountSid: String(override?.twilioAccountSid ?? process.env.TWILIO_ACCOUNT_SID ?? "").trim(),
    twilioAuthToken: String(override?.twilioAuthToken ?? process.env.TWILIO_AUTH_TOKEN ?? "").trim(),
    twilioFromNumber: String(override?.twilioFromNumber ?? process.env.TWILIO_FROM_NUMBER ?? "").trim(),
    twilioStatusCallbackUrl: String(
      override?.twilioStatusCallbackUrl ?? process.env.TWILIO_STATUS_CALLBACK_URL ?? ""
    ).trim()
  };
}
function getSmsConfigStatus(cfg) {
  const beemReady = Boolean(cfg.beemApiKey && cfg.beemSecretKey);
  const atReady = Boolean(cfg.atApiKey && cfg.atUsername);
  const twilioReady = Boolean(cfg.twilioAccountSid && cfg.twilioAuthToken && cfg.twilioFromNumber);
  const availableProviders = [];
  if (beemReady) availableProviders.push("beem");
  if (atReady) availableProviders.push("africastalking");
  if (twilioReady) availableProviders.push("twilio");
  let activeProvider = "none";
  if (cfg.preferredProvider !== "auto" && availableProviders.includes(cfg.preferredProvider)) {
    activeProvider = cfg.preferredProvider;
  } else if (cfg.preferredProvider === "auto" && availableProviders.length > 0) {
    activeProvider = availableProviders[0];
  }
  const missingVars = [];
  if (activeProvider === "none") {
    if (cfg.preferredProvider === "beem") {
      if (!cfg.beemApiKey) missingVars.push("BEEM_API_KEY");
      if (!cfg.beemSecretKey) missingVars.push("BEEM_SECRET_KEY");
    } else if (cfg.preferredProvider === "africastalking") {
      if (!cfg.atApiKey) missingVars.push("AFRICASTALKING_API_KEY");
      if (!cfg.atUsername) missingVars.push("AFRICASTALKING_USERNAME");
    } else if (cfg.preferredProvider === "twilio") {
      if (!cfg.twilioAccountSid) missingVars.push("TWILIO_ACCOUNT_SID");
      if (!cfg.twilioAuthToken) missingVars.push("TWILIO_AUTH_TOKEN");
      if (!cfg.twilioFromNumber) missingVars.push("TWILIO_FROM_NUMBER");
    } else {
      missingVars.push(
        "BEEM_API_KEY",
        "BEEM_SECRET_KEY",
        "AFRICASTALKING_API_KEY",
        "AFRICASTALKING_USERNAME",
        "TWILIO_ACCOUNT_SID",
        "TWILIO_AUTH_TOKEN",
        "TWILIO_FROM_NUMBER"
      );
    }
  }
  const senderId = activeProvider === "beem" ? cfg.beemSourceAddr || "NEXORAMAX" : activeProvider === "africastalking" ? cfg.atSenderId || void 0 : activeProvider === "twilio" ? cfg.twilioFromNumber || void 0 : void 0;
  const mode = activeProvider === "none" ? "unconfigured" : activeProvider === "africastalking" && cfg.atUsername.toLowerCase() === "sandbox" ? "sandbox" : "live";
  return {
    configured: activeProvider !== "none",
    activeProvider,
    availableProviders,
    ...senderId ? { senderId } : {},
    webhookSecretConfigured: Boolean(cfg.webhookSecret || cfg.twilioAuthToken),
    missingVars,
    mode
  };
}
function parseCostString(rawCost) {
  if (typeof rawCost === "number" && Number.isFinite(rawCost)) {
    return { amount: rawCost };
  }
  const s = String(rawCost || "").trim();
  if (!s) return {};
  const match = s.match(/^([A-Za-z]{3})\s*([-+]?\d+(?:\.\d+)?)$/);
  if (match) {
    const amount = Math.abs(Number(match[2]));
    return Number.isFinite(amount) ? { currency: match[1].toUpperCase(), amount } : {};
  }
  const matchNumFirst = s.match(/^([-+]?\d+(?:\.\d+)?)\s*([A-Za-z]{3})?$/);
  if (matchNumFirst) {
    const amount = Math.abs(Number(matchNumFirst[1]));
    return Number.isFinite(amount) ? { amount, ...matchNumFirst[2] ? { currency: matchNumFirst[2].toUpperCase() } : {} } : {};
  }
  return {};
}
async function dispatchSmsViaProvider(params) {
  const fetchFn = params.fetchImpl ?? fetch;
  const status = getSmsConfigStatus(params.cfg);
  const safeBody = sanitizeSmsText(params.bodyText, 640);
  const estimate = estimateSmsSegments(safeBody);
  if (!status.configured || status.activeProvider === "none") {
    return {
      ok: false,
      sent: false,
      unconfigured: true,
      provider: "none",
      status: "failed",
      segments: estimate.segments,
      encoding: estimate.encoding,
      errorCode: "SMS_NOT_CONFIGURED",
      error: "SMS gateway is not configured on the server. Set Beem Africa, Africa's Talking, or Twilio environment variables.",
      missingVars: status.missingVars
    };
  }
  const destDigits = formatCommunicationPhoneDigits(params.toE164);
  if (!destDigits || destDigits.length < 8) {
    return {
      ok: false,
      sent: false,
      provider: status.activeProvider,
      status: "failed",
      segments: estimate.segments,
      encoding: estimate.encoding,
      errorCode: "INVALID_SMS_PHONE",
      error: "Valid recipient phone number in international format is required for SMS."
    };
  }
  const provider = status.activeProvider;
  if (provider === "beem") {
    const sourceAddr = (params.customSenderId || params.cfg.beemSourceAddr || "NEXORAMAX").slice(0, 11);
    const authB642 = Buffer.from(`${params.cfg.beemApiKey}:${params.cfg.beemSecretKey}`).toString("base64");
    try {
      const resp = await fetchFn("https://apisms.beem.africa/v1/send", {
        method: "POST",
        headers: {
          Authorization: `Basic ${authB642}`,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({
          source_addr: sourceAddr,
          encoding: estimate.encoding === "ucs2" ? 8 : 0,
          message: safeBody,
          recipients: [
            {
              recipient_id: params.referenceId ? Number(params.referenceId.replace(/\D/g, "").slice(0, 8)) || 1 : 1,
              dest_addr: destDigits
            }
          ]
        })
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || json.successful === false || typeof json.invalid === "number" && json.invalid > 0 && !json.valid) {
        return {
          ok: false,
          sent: false,
          provider: "beem",
          status: "failed",
          segments: estimate.segments,
          encoding: estimate.encoding,
          errorCode: `BEEM_${json.code || resp.status}`,
          error: json.message || `Beem SMS gateway rejected request (HTTP ${resp.status}).`
        };
      }
      return {
        ok: true,
        sent: true,
        provider: "beem",
        providerMessageId: json.request_id !== void 0 ? String(json.request_id) : void 0,
        status: "sent",
        segments: estimate.segments,
        encoding: estimate.encoding,
        rawStatus: json.message || "submitted"
      };
    } catch (err) {
      return {
        ok: false,
        sent: false,
        provider: "beem",
        status: "failed",
        segments: estimate.segments,
        encoding: estimate.encoding,
        errorCode: "BEEM_NETWORK_ERROR",
        error: err instanceof Error ? err.message : "Unable to reach Beem Africa SMS gateway."
      };
    }
  }
  if (provider === "africastalking") {
    const isSandbox = params.cfg.atUsername.toLowerCase() === "sandbox";
    const endpoint = isSandbox ? "https://api.sandbox.africastalking.com/version1/messaging" : "https://api.africastalking.com/version1/messaging";
    const form2 = new URLSearchParams();
    form2.set("username", params.cfg.atUsername);
    form2.set("to", params.toE164.startsWith("+") ? params.toE164 : `+${destDigits}`);
    form2.set("message", safeBody);
    const sender = params.customSenderId || params.cfg.atSenderId;
    if (sender) form2.set("from", sender.slice(0, 11));
    try {
      const resp = await fetchFn(endpoint, {
        method: "POST",
        headers: {
          apiKey: params.cfg.atApiKey,
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: form2.toString()
      });
      const json = await resp.json().catch(() => ({}));
      const first = json.SMSMessageData?.Recipients?.[0];
      const code = Number(first?.statusCode || 0);
      const accepted = resp.ok && first && (code === 100 || code === 101 || code === 102);
      const costInfo = parseCostString(first?.cost);
      if (!accepted) {
        return {
          ok: false,
          sent: false,
          provider: "africastalking",
          status: "failed",
          segments: estimate.segments,
          encoding: estimate.encoding,
          errorCode: `AT_${code || resp.status}`,
          error: first?.status || json.SMSMessageData?.Message || `Africa's Talking rejected SMS request (HTTP ${resp.status}).`
        };
      }
      return {
        ok: true,
        sent: true,
        provider: "africastalking",
        providerMessageId: first?.messageId || void 0,
        status: code === 102 ? "queued" : "sent",
        segments: estimate.segments,
        encoding: estimate.encoding,
        ...costInfo.amount !== void 0 ? { costAmount: costInfo.amount } : {},
        ...costInfo.currency ? { costCurrency: costInfo.currency } : {},
        rawStatus: first?.status
      };
    } catch (err) {
      return {
        ok: false,
        sent: false,
        provider: "africastalking",
        status: "failed",
        segments: estimate.segments,
        encoding: estimate.encoding,
        errorCode: "AT_NETWORK_ERROR",
        error: err instanceof Error ? err.message : "Unable to reach Africa's Talking SMS API."
      };
    }
  }
  const authB64 = Buffer.from(`${params.cfg.twilioAccountSid}:${params.cfg.twilioAuthToken}`).toString("base64");
  const form = new URLSearchParams();
  form.set("To", params.toE164.startsWith("+") ? params.toE164 : `+${destDigits}`);
  form.set("From", params.customSenderId || params.cfg.twilioFromNumber);
  form.set("Body", safeBody);
  if (params.cfg.twilioStatusCallbackUrl) {
    form.set("StatusCallback", params.cfg.twilioStatusCallbackUrl);
  }
  try {
    const resp = await fetchFn(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(params.cfg.twilioAccountSid)}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${authB64}`,
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: form.toString()
      }
    );
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json.sid) {
      return {
        ok: false,
        sent: false,
        provider: "twilio",
        status: "failed",
        segments: estimate.segments,
        encoding: estimate.encoding,
        errorCode: `TWILIO_${json.code || resp.status}`,
        error: json.message || `Twilio SMS request failed (HTTP ${resp.status}).`
      };
    }
    const priceInfo = json.price ? parseCostString(json.price) : {};
    const mappedStatus = json.status === "delivered" ? "delivered" : json.status === "queued" || json.status === "accepted" ? "queued" : "sent";
    return {
      ok: true,
      sent: true,
      provider: "twilio",
      providerMessageId: json.sid,
      status: mappedStatus,
      segments: Number(json.num_segments) || estimate.segments,
      encoding: estimate.encoding,
      ...priceInfo.amount !== void 0 ? { costAmount: priceInfo.amount } : {},
      ...json.price_unit ? { costCurrency: json.price_unit.toUpperCase() } : {},
      rawStatus: json.status
    };
  } catch (err) {
    return {
      ok: false,
      sent: false,
      provider: "twilio",
      status: "failed",
      segments: estimate.segments,
      encoding: estimate.encoding,
      errorCode: "TWILIO_NETWORK_ERROR",
      error: err instanceof Error ? err.message : "Unable to reach Twilio SMS API."
    };
  }
}
async function checkSmsProviderConnectivity(cfg, fetchImpl = fetch) {
  const status = getSmsConfigStatus(cfg);
  if (!status.configured || status.activeProvider === "none") {
    return {
      ok: false,
      provider: "none",
      unconfigured: true,
      error: "No SMS gateway credentials are configured on the server."
    };
  }
  try {
    if (status.activeProvider === "beem") {
      const authB642 = Buffer.from(`${cfg.beemApiKey}:${cfg.beemSecretKey}`).toString("base64");
      const r2 = await fetchImpl("https://apisms.beem.africa/public/v1/vendors/balance", {
        method: "GET",
        headers: { Authorization: `Basic ${authB642}`, Accept: "application/json" }
      });
      const json2 = await r2.json().catch(() => ({}));
      if (!r2.ok) {
        return {
          ok: false,
          provider: "beem",
          error: json2.message || `Beem balance check failed (HTTP ${r2.status}).`
        };
      }
      return {
        ok: true,
        provider: "beem",
        balanceLabel: json2.data?.credit_balance !== void 0 ? `${json2.data.credit_balance} SMS credits` : "Connected"
      };
    }
    if (status.activeProvider === "africastalking") {
      const isSandbox = cfg.atUsername.toLowerCase() === "sandbox";
      const url = `${isSandbox ? "https://api.sandbox.africastalking.com" : "https://api.africastalking.com"}/version1/user?username=${encodeURIComponent(cfg.atUsername)}`;
      const r2 = await fetchImpl(url, {
        method: "GET",
        headers: { apiKey: cfg.atApiKey, Accept: "application/json" }
      });
      const json2 = await r2.json().catch(() => ({}));
      if (!r2.ok) {
        return {
          ok: false,
          provider: "africastalking",
          error: json2.message || `Africa's Talking connectivity check failed (HTTP ${r2.status}).`
        };
      }
      return {
        ok: true,
        provider: "africastalking",
        balanceLabel: json2.UserData?.balance || "Connected"
      };
    }
    const authB64 = Buffer.from(`${cfg.twilioAccountSid}:${cfg.twilioAuthToken}`).toString("base64");
    const r = await fetchImpl(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.twilioAccountSid)}/Balance.json`,
      {
        method: "GET",
        headers: { Authorization: `Basic ${authB64}`, Accept: "application/json" }
      }
    );
    const json = await r.json().catch(() => ({}));
    if (!r.ok) {
      return {
        ok: false,
        provider: "twilio",
        error: json.message || `Twilio balance check failed (HTTP ${r.status}).`
      };
    }
    return {
      ok: true,
      provider: "twilio",
      balanceLabel: json.balance ? `${json.currency || "USD"} ${json.balance}` : "Connected"
    };
  } catch (err) {
    return {
      ok: false,
      provider: status.activeProvider,
      error: err instanceof Error ? err.message : "SMS connectivity check failed."
    };
  }
}
function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto5.timingSafeEqual(bufA, bufB);
}
function verifySmsWebhookAuth(params) {
  if (params.cfg.webhookSecret && (params.bearerOrHeaderSecret || params.queryToken)) {
    const provided = (params.bearerOrHeaderSecret || params.queryToken || "").replace(/^Bearer\s+/i, "").trim();
    if (provided && timingSafeEqualStr(provided, params.cfg.webhookSecret)) {
      return true;
    }
  }
  if (params.cfg.twilioAuthToken && params.twilioSignature && params.fullUrl && params.formParams) {
    const keys = Object.keys(params.formParams).sort();
    let payload = params.fullUrl;
    for (const k of keys) {
      payload += `${k}${params.formParams[k] ?? ""}`;
    }
    const expected = crypto5.createHmac("sha1", params.cfg.twilioAuthToken).update(payload, "utf8").digest("base64");
    if (timingSafeEqualStr(params.twilioSignature.trim(), expected)) {
      return true;
    }
  }
  return false;
}

// api/_communicationRoutes.ts
var VALID_CATEGORIES = /* @__PURE__ */ new Set([
  "sale_receipt",
  "receipt_correction",
  "payment_confirmation",
  "debt_created",
  "debt_reminder",
  "debt_payment_confirmation",
  "inventory_share",
  "scan_orodha_share",
  "marketplace_order_new",
  "marketplace_order_status",
  "tracking_link",
  "tracking_milestone",
  "connect_message",
  "new_customer",
  "business_announcement",
  "promotional_update",
  "business_event"
]);
var VALID_MODES = /* @__PURE__ */ new Set([
  "whatsapp_only",
  "sms_only",
  "whatsapp_first_sms_fallback",
  "both"
]);
function sha256Hex3(input) {
  return crypto6.createHash("sha256").update(input).digest("hex");
}
function buildPrefDocId(businessId, phoneHash) {
  return `${businessId}_${phoneHash.slice(0, 24)}`.replace(/[^A-Za-z0-9_-]/g, "_");
}
function buildContactDocId2(businessId, digits) {
  const hash = sha256Hex3(digits).slice(0, 24);
  return businessId ? `biz_${businessId}_${hash}` : `global_${hash}`;
}
function encodeFsValue(value) {
  if (value && typeof value === "object" && value.__serverTimestamp) {
    return { stringValue: (/* @__PURE__ */ new Date()).toISOString() };
  }
  if (value === null || value === void 0) return { nullValue: null };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === "string") return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((v) => encodeFsValue(v)) } };
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== void 0) out[k] = encodeFsValue(v);
    }
    return { mapValue: { fields: out } };
  }
  return { stringValue: String(value) };
}
function encodeFsFields3(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== void 0) out[k] = encodeFsValue(v);
  }
  return out;
}
function mapWaTemplateName(category) {
  if (category === "tracking_link" || category === "tracking_milestone") {
    return WHATSAPP_TEMPLATE_NAMES.shipment_created;
  }
  if (category === "sale_receipt" || category === "receipt_correction" || category === "payment_confirmation") {
    return "nexora_sales_receipt";
  }
  if (category === "debt_created" || category === "debt_reminder") {
    return "nexora_debt_reminder";
  }
  if (category === "debt_payment_confirmation") {
    return "nexora_debt_payment_confirm";
  }
  return "nexora_business_alert";
}
function mapTwilioOrGenericDlrStatus(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return null;
  if (s === "delivered" || s === "delivrd" || s === "success") return "delivered";
  if (s === "read") return "read";
  if (s === "sent" || s === "submitted" || s === "accepted" || s === "buffered") return "sent";
  if (s === "queued" || s === "pending" || s === "sending") return "queued";
  if (s === "failed" || s === "undelivered" || s === "rejected" || s === "expired" || s === "error") {
    return "failed";
  }
  return null;
}
function registerCommunicationRoutes(app, ctx) {
  const fetchImpl = ctx.deps?.fetchFn ?? fetch;
  const nowFn = () => ctx.deps?.nowMs ? ctx.deps.nowMs() : Date.now();
  const isSmsEnabled = () => typeof ctx.deps?.smsEnabled === "boolean" ? ctx.deps.smsEnabled : process.env.ENABLE_SMS_CHANNEL === "true";
  const sendRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 6e4,
    maxRequests: 60,
    prefix: "comm-send"
  });
  const webhookRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 6e4,
    maxRequests: 240,
    prefix: "sms-webhook"
  });
  const requireVerifiedCaller = async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      res.status(401).json({ errorCode: "UNAUTHORIZED", error: "Authentication required." });
      return null;
    }
    const token = authHeader.slice(7).trim();
    const verifyFn = ctx.deps?.verifyToken ?? ctx.verifyFirebaseIdToken;
    const account = await verifyFn(token);
    if (!account) {
      res.status(401).json({
        errorCode: "UNAUTHORIZED",
        error: "Invalid or expired authentication token."
      });
      return null;
    }
    if (account.disabled) {
      res.status(403).json({ errorCode: "ACCOUNT_DISABLED", error: "Account disabled." });
      return null;
    }
    if (!account.emailVerified) {
      res.status(403).json({
        errorCode: "EMAIL_NOT_VERIFIED",
        error: "Verified email required."
      });
      return null;
    }
    return { token, account };
  };
  const verifyBusinessAccess = async (authToken, uid, businessId, requiredPerm) => {
    if (ctx.deps?.verifyBusinessAccess) {
      return ctx.deps.verifyBusinessAccess(ctx.firestoreBase, authToken, uid, businessId, requiredPerm);
    }
    return ctx.verifyBusinessMemberPermission(
      ctx.firestoreBase,
      authToken,
      uid,
      businessId,
      requiredPerm,
      fetchImpl
    );
  };
  const verifyCommAccess = async (authToken, uid, businessId) => {
    const candidates = ["sales", "customers", "finance", "inventory", "logistics", "settings", "reports"];
    for (const perm of candidates) {
      const check = await verifyBusinessAccess(authToken, uid, businessId, perm);
      if (check.ok) return check;
    }
    return verifyBusinessAccess(authToken, uid, businessId, "settings");
  };
  const getAdminToken = async (fallback) => {
    if (ctx.deps?.getServiceAccessToken) {
      const t = await ctx.deps.getServiceAccessToken();
      if (t) return t;
    }
    try {
      const t = await ctx.mintAdminAccessToken();
      if (t) return t;
    } catch {
    }
    return fallback || null;
  };
  const saveLog = async (record, token) => {
    if (ctx.deps?.saveLogRecord) {
      await ctx.deps.saveLogRecord(record, token);
      return;
    }
    if (!token) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_logs/${encodeURIComponent(record.id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          fields: encodeFsFields3({
            ...record,
            createdAt: { __serverTimestamp: true },
            updatedAt: { __serverTimestamp: true }
          })
        })
      }
    );
  };
  const updateLog = async (id, updates, token) => {
    if (ctx.deps?.updateLogById) {
      await ctx.deps.updateLogById(id, updates, token);
      return;
    }
    if (!token) return;
    const keys = Object.keys(updates).filter(
      (k) => updates[k] !== void 0
    );
    const mask = [...keys, "updatedAt"].map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
    await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_logs/${encodeURIComponent(id)}?${mask}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          fields: encodeFsFields3({ ...updates, updatedAt: { __serverTimestamp: true } })
        })
      }
    );
  };
  const getLogById = async (id, token) => {
    if (ctx.deps?.getLogById) return ctx.deps.getLogById(id, token);
    if (!token) return null;
    const r = await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_logs/${encodeURIComponent(id)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!r.ok) return null;
    const json = await r.json().catch(() => null);
    if (!json?.fields) return null;
    const decoded = ctx.decodeFirestoreFields(json.fields);
    return { ...decoded, id: String(decoded.id || id) };
  };
  const findLogByIdempotencyKey = async (businessId, key, token) => {
    if (ctx.deps?.findLogByIdempotencyKey) {
      return ctx.deps.findLogByIdempotencyKey(businessId, key, token);
    }
    if (!token) return null;
    const r = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "communication_logs" }],
          where: {
            compositeFilter: {
              op: "AND",
              filters: [
                {
                  fieldFilter: {
                    field: { fieldPath: "businessId" },
                    op: "EQUAL",
                    value: { stringValue: businessId }
                  }
                },
                {
                  fieldFilter: {
                    field: { fieldPath: "idempotencyKey" },
                    op: "EQUAL",
                    value: { stringValue: key }
                  }
                }
              ]
            }
          },
          limit: 1
        }
      })
    });
    if (!r.ok) return null;
    const rows = await r.json().catch(() => []);
    const hit = rows.find((row) => row.document?.fields);
    if (!hit?.document?.fields) return null;
    const docId = hit.document.name?.split("/").pop() || "";
    const decoded = ctx.decodeFirestoreFields(hit.document.fields);
    return { ...decoded, id: String(decoded.id || docId) };
  };
  const findLogByProviderMessageId = async (providerMessageId, token) => {
    if (ctx.deps?.findLogByProviderMessageId) {
      return ctx.deps.findLogByProviderMessageId(providerMessageId, token);
    }
    if (!token) return null;
    const r = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "communication_logs" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "providerMessageId" },
              op: "EQUAL",
              value: { stringValue: providerMessageId }
            }
          },
          limit: 1
        }
      })
    });
    if (!r.ok) return null;
    const rows = await r.json().catch(() => []);
    const hit = rows.find((row) => row.document?.fields);
    if (!hit?.document?.fields) return null;
    const docId = hit.document.name?.split("/").pop() || "";
    const decoded = ctx.decodeFirestoreFields(hit.document.fields);
    return { ...decoded, id: String(decoded.id || docId) };
  };
  const listLogsByBusiness = async (businessId, token) => {
    if (ctx.deps?.listLogsByBusiness) return ctx.deps.listLogsByBusiness(businessId, token);
    if (!token) return [];
    const r = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "communication_logs" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "businessId" },
              op: "EQUAL",
              value: { stringValue: businessId }
            }
          },
          limit: 500
        }
      })
    });
    if (!r.ok) return [];
    const rows = await r.json().catch(() => []);
    return rows.filter((row) => row.document?.fields).map((row) => {
      const docId = row.document.name?.split("/").pop() || "";
      const decoded = ctx.decodeFirestoreFields(row.document.fields);
      return {
        ...decoded,
        id: String(decoded.id || docId)
      };
    }).sort((a, b) => (b.createdAtIso || "").localeCompare(a.createdAtIso || ""));
  };
  const getPreference = async (id, token) => {
    if (ctx.deps?.getPreferenceById) return ctx.deps.getPreferenceById(id, token);
    if (!token) return null;
    const r = await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_preferences/${encodeURIComponent(id)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!r.ok) return null;
    const json = await r.json().catch(() => null);
    if (!json?.fields) return null;
    const decoded = ctx.decodeFirestoreFields(json.fields);
    return {
      ...decoded,
      id: String(decoded.id || id)
    };
  };
  const savePreference = async (record, token) => {
    if (ctx.deps?.savePreference) {
      await ctx.deps.savePreference(record, token);
      return;
    }
    if (!token) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_preferences/${encodeURIComponent(record.id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          fields: encodeFsFields3({
            ...record,
            createdAt: { __serverTimestamp: true },
            updatedAt: { __serverTimestamp: true }
          })
        })
      }
    );
  };
  const listPreferences = async (businessId, token) => {
    if (ctx.deps?.listPreferencesByBusiness) {
      return ctx.deps.listPreferencesByBusiness(businessId, token);
    }
    if (!token) return [];
    const r = await fetchImpl(`${ctx.firestoreBase}/documents:runQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "communication_preferences" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "businessId" },
              op: "EQUAL",
              value: { stringValue: businessId }
            }
          },
          limit: 300
        }
      })
    });
    if (!r.ok) return [];
    const rows = await r.json().catch(() => []);
    return rows.filter((row) => row.document?.fields).map((row) => {
      const docId = row.document.name?.split("/").pop() || "";
      const decoded = ctx.decodeFirestoreFields(row.document.fields);
      return {
        ...decoded,
        id: String(decoded.id || docId)
      };
    }).sort((a, b) => (b.updatedAtIso || "").localeCompare(a.updatedAtIso || ""));
  };
  const getSettings = async (businessId, token) => {
    if (ctx.deps?.getSettingsByBusiness) return ctx.deps.getSettingsByBusiness(businessId, token);
    if (!token) return null;
    const r = await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_settings/${encodeURIComponent(businessId)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!r.ok) return null;
    const json = await r.json().catch(() => null);
    if (!json?.fields) return null;
    const decoded = ctx.decodeFirestoreFields(json.fields);
    return {
      ...decoded,
      id: String(decoded.id || businessId)
    };
  };
  const saveSettings = async (record, token) => {
    if (ctx.deps?.saveSettings) {
      await ctx.deps.saveSettings(record, token);
      return;
    }
    if (!token) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_settings/${encodeURIComponent(record.businessId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          fields: encodeFsFields3({
            ...record,
            createdAt: { __serverTimestamp: true },
            updatedAt: { __serverTimestamp: true }
          })
        })
      }
    );
  };
  const getLegacyWaContact = async (id, token) => {
    if (ctx.deps?.getLegacyWaContact) return ctx.deps.getLegacyWaContact(id, token);
    if (!token) return null;
    const r = await fetchImpl(
      `${ctx.firestoreBase}/documents/whatsapp_contacts/${encodeURIComponent(id)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!r.ok) return null;
    const json = await r.json().catch(() => null);
    if (!json?.fields) return null;
    return {
      ...ctx.decodeFirestoreFields(json.fields),
      id
    };
  };
  const syncWhatsAppThread = async (msg, conv, token) => {
    if (ctx.deps?.saveWaMessage) await ctx.deps.saveWaMessage(msg, token);
    else if (token) {
      await fetchImpl(
        `${ctx.firestoreBase}/documents/whatsapp_messages/${encodeURIComponent(msg.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            fields: encodeFsFields3({
              ...msg,
              createdAt: { __serverTimestamp: true },
              updatedAt: { __serverTimestamp: true }
            })
          })
        }
      ).catch(() => {
      });
    }
    if (ctx.deps?.upsertWaConversation) await ctx.deps.upsertWaConversation(conv, token);
    else if (token) {
      await fetchImpl(
        `${ctx.firestoreBase}/documents/whatsapp_conversations/${encodeURIComponent(conv.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            fields: encodeFsFields3({
              ...conv,
              createdAt: { __serverTimestamp: true },
              updatedAt: { __serverTimestamp: true }
            })
          })
        }
      ).catch(() => {
      });
    }
  };
  const hasWebhookEvent = async (eventId, token) => {
    if (ctx.deps?.hasWebhookEvent) return ctx.deps.hasWebhookEvent(eventId, token);
    if (!token) return false;
    const r = await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_webhook_events/${encodeURIComponent(eventId)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    return r.ok;
  };
  const markWebhookEvent = async (eventId, token) => {
    if (ctx.deps?.markWebhookEvent) {
      await ctx.deps.markWebhookEvent(eventId, token);
      return;
    }
    if (!token) return;
    await fetchImpl(
      `${ctx.firestoreBase}/documents/communication_webhook_events/${encodeURIComponent(eventId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          fields: encodeFsFields3({ id: eventId, processedAtIso: new Date(nowFn()).toISOString() })
        })
      }
    );
  };
  const executeWhatsAppChannel = async (params) => {
    const nowIso = new Date(nowFn()).toISOString();
    const logId = `comlog_${nowFn()}_${crypto6.randomBytes(5).toString("hex")}`;
    const conversationId = buildWhatsAppConversationId(params.businessId, params.phoneHash);
    const waStatus = getWhatsAppConfigStatus(params.waCfg);
    const baseLog = {
      id: logId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      createdBy: params.callerUid,
      channel: "whatsapp",
      deliveryMode: params.deliveryMode,
      provider: waStatus.sendingConfigured ? "meta_whatsapp_cloud" : "none",
      category: params.category,
      isPromotional: params.isPromotional,
      recipientPhoneE164: params.e164,
      recipientPhoneMasked: maskCommunicationPhone(params.e164),
      recipientPhoneHash: params.phoneHash,
      ...params.recipientName ? { recipientName: params.recipientName } : {},
      bodyText: params.bodyText,
      status: "failed",
      conversationId,
      ...params.relatedEntityType ? { relatedEntityType: params.relatedEntityType } : {},
      ...params.relatedEntityId ? { relatedEntityId: params.relatedEntityId } : {},
      consentGranted: params.consentGranted,
      idempotencyKey: params.idempotencyKey,
      retryCount: 0,
      language: params.language,
      createdAtIso: nowIso,
      updatedAtIso: nowIso
    };
    if (!waStatus.sendingConfigured) {
      const rec = {
        ...baseLog,
        errorCode: "WHATSAPP_NOT_CONFIGURED",
        errorMessage: `WhatsApp Cloud API sending credentials are missing (${waStatus.missingSendingVars.join(", ")}).`,
        failedAtIso: nowIso
      };
      await saveLog(rec, params.adminToken);
      return rec;
    }
    const withinWindow = isWithinCustomerServiceWindow(params.existingContact?.lastInboundAtIso, nowFn());
    const templateName = mapWaTemplateName(params.category);
    const metaBody = withinWindow ? {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: params.digits,
      type: "text",
      text: { preview_url: true, body: params.bodyText.slice(0, 4096) }
    } : {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: params.digits,
      type: "template",
      template: {
        name: templateName,
        language: {
          code: params.language.startsWith("sw") ? "sw" : params.language.startsWith("fr") ? "fr" : "en_US"
        },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: (params.businessName || "NEXORA MAX").slice(0, 120) },
              { type: "text", text: params.bodyText.slice(0, 900) }
            ]
          }
        ]
      }
    };
    try {
      const endpoint = `https://graph.facebook.com/${params.waCfg.apiVersion}/${encodeURIComponent(
        params.waCfg.phoneNumberId
      )}/messages`;
      const resp = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${params.waCfg.accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(metaBody)
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.messages?.[0]?.id) {
        const rec2 = {
          ...baseLog,
          templateName: withinWindow ? void 0 : templateName,
          withinServiceWindow: withinWindow,
          errorCode: `META_${json.error?.code || resp.status}`,
          errorMessage: json.error?.error_data?.details || json.error?.message || `WhatsApp Cloud API rejected request (HTTP ${resp.status}).`,
          failedAtIso: nowIso
        };
        await saveLog(rec2, params.adminToken);
        return rec2;
      }
      const wamid = json.messages[0].id;
      const waMsgId = `wamsg_${nowFn()}_${crypto6.randomBytes(4).toString("hex")}`;
      const rec = {
        ...baseLog,
        status: "sent",
        providerMessageId: wamid,
        whatsappMessageId: waMsgId,
        templateName: withinWindow ? void 0 : templateName,
        withinServiceWindow: withinWindow,
        sentAtIso: nowIso
      };
      await saveLog(rec, params.adminToken);
      await syncWhatsAppThread(
        {
          id: waMsgId,
          businessId: params.businessId,
          ownerId: params.ownerId,
          sentByUid: params.callerUid,
          conversationId,
          direction: "outbound",
          category: "connect_message",
          messageType: withinWindow ? "text" : "template",
          recipientPhoneE164: params.e164,
          recipientPhoneHash: params.phoneHash,
          ...params.recipientName ? { recipientName: params.recipientName } : {},
          bodyText: params.bodyText,
          templateName: withinWindow ? "session_text" : templateName,
          status: "sent",
          wamid,
          consentGranted: params.consentGranted,
          relatedEntityId: params.relatedEntityId || "",
          retryCount: 0,
          createdAtIso: nowIso,
          updatedAtIso: nowIso
        },
        {
          id: conversationId,
          businessId: params.businessId,
          ownerId: params.ownerId,
          customerPhoneE164: params.e164,
          customerPhoneHash: params.phoneHash,
          customerName: params.recipientName || maskCommunicationPhone(params.e164),
          lastMessagePreview: params.bodyText.slice(0, 120),
          lastDirection: "outbound",
          lastCategory: "connect_message",
          lastStatus: "sent",
          lastMessageAtIso: nowIso,
          ...params.existingContact?.lastInboundAtIso ? { lastInboundAtIso: params.existingContact.lastInboundAtIso } : {},
          unreadCount: 0,
          optedOut: false,
          updatedAtIso: nowIso
        },
        params.adminToken
      );
      return rec;
    } catch (err) {
      const rec = {
        ...baseLog,
        errorCode: "WHATSAPP_NETWORK_ERROR",
        errorMessage: err instanceof Error ? err.message : "Unable to reach Meta WhatsApp Cloud API.",
        failedAtIso: nowIso
      };
      await saveLog(rec, params.adminToken);
      return rec;
    }
  };
  const executeSmsChannel = async (params) => {
    const nowIso = new Date(nowFn()).toISOString();
    const logId = `comlog_${nowFn()}_${crypto6.randomBytes(5).toString("hex")}`;
    const safeBody = sanitizeSmsText(params.bodyText, 640);
    const est = estimateSmsSegments(safeBody);
    const smsRes = await dispatchSmsViaProvider({
      cfg: params.smsCfg,
      toE164: params.e164,
      bodyText: safeBody,
      customSenderId: params.customSenderId,
      referenceId: logId,
      fetchImpl
    });
    const rec = {
      id: logId,
      businessId: params.businessId,
      ownerId: params.ownerId,
      createdBy: params.callerUid,
      channel: "sms",
      deliveryMode: params.deliveryMode,
      ...params.fallbackUsed ? { fallbackUsed: true } : {},
      ...params.fallbackFromLogId ? { fallbackFromLogId: params.fallbackFromLogId } : {},
      provider: smsRes.provider,
      category: params.category,
      isPromotional: params.isPromotional,
      recipientPhoneE164: params.e164,
      recipientPhoneMasked: maskCommunicationPhone(params.e164),
      recipientPhoneHash: params.phoneHash,
      ...params.recipientName ? { recipientName: params.recipientName } : {},
      bodyText: safeBody,
      segments: smsRes.segments || est.segments,
      encoding: smsRes.encoding || est.encoding,
      ...smsRes.costAmount !== void 0 ? { costAmount: smsRes.costAmount } : {},
      ...smsRes.costCurrency ? { costCurrency: smsRes.costCurrency } : {},
      status: smsRes.sent ? smsRes.status : "failed",
      ...smsRes.providerMessageId ? { providerMessageId: smsRes.providerMessageId } : {},
      ...params.relatedEntityType ? { relatedEntityType: params.relatedEntityType } : {},
      ...params.relatedEntityId ? { relatedEntityId: params.relatedEntityId } : {},
      consentGranted: params.consentGranted,
      idempotencyKey: params.idempotencyKey,
      ...smsRes.errorCode ? { errorCode: smsRes.errorCode } : {},
      ...smsRes.error ? { errorMessage: smsRes.error } : {},
      retryCount: 0,
      language: params.language,
      ...smsRes.sent ? { sentAtIso: nowIso } : { failedAtIso: nowIso },
      createdAtIso: nowIso,
      updatedAtIso: nowIso
    };
    await saveLog(rec, params.adminToken);
    return rec;
  };
  app.get("/api/communications/config", async (req, res) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    const waStatus = getWhatsAppConfigStatus(resolveWhatsAppEnvConfig(ctx.deps?.whatsappEnv));
    const smsEnabled = isSmsEnabled();
    const smsStatus = smsEnabled ? getSmsConfigStatus(resolveSmsEnvConfig(ctx.deps?.smsEnv)) : {
      configured: false,
      disabled: true,
      activeProvider: "none",
      availableProviders: [],
      webhookSecretConfigured: false,
      missingVars: [],
      mode: "unconfigured"
    };
    const status = {
      whatsapp: waStatus,
      sms: smsStatus,
      unifiedReady: waStatus.sendingConfigured || smsEnabled && smsStatus.configured
    };
    res.json({ ok: true, ...status });
  });
  app.post("/api/communications/test-sms", async (req, res) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;
    if (!isSmsEnabled()) {
      res.status(403).json({
        ok: false,
        provider: "none",
        disabled: true,
        errorCode: "SMS_CHANNEL_DISABLED",
        error: "SMS channel is temporarily disabled. WhatsApp is the active channel."
      });
      return;
    }
    const rl = sendRateLimiter.check(`test-sms:${auth.account.uid}`);
    if (!rl.allowed) {
      res.status(429).json({ ok: false, errorCode: "RATE_LIMITED", error: "Too many requests." });
      return;
    }
    const smsCfg = resolveSmsEnvConfig(ctx.deps?.smsEnv);
    const check = await checkSmsProviderConnectivity(smsCfg, fetchImpl);
    res.status(check.unconfigured ? 503 : check.ok ? 200 : 502).json(check);
  });
  app.post("/api/communications/send", async (req, res) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;
    const rl = sendRateLimiter.check(`send:${auth.account.uid}`);
    if (!rl.allowed) {
      res.status(429).json({ ok: false, errorCode: "RATE_LIMITED", error: "Too many send attempts." });
      return;
    }
    const body = req.body || {};
    const businessId = String(body.businessId || "").trim();
    const businessName = String(body.businessName || "NEXORA MAX").trim();
    const customerPhone = String(body.customerPhone || "").trim();
    const dialCode = body.dialCode ? String(body.dialCode).trim() : void 0;
    const recipientName = body.recipientName ? String(body.recipientName).trim().slice(0, 120) : void 0;
    const rawCategory = String(body.category || "business_event").trim();
    const category = VALID_CATEGORIES.has(rawCategory) ? rawCategory : "business_event";
    const rawMode = body.deliveryMode ? String(body.deliveryMode).trim() : "";
    const requestedMode = VALID_MODES.has(rawMode) ? rawMode : void 0;
    const whatsappText = String(body.whatsappText || body.message || "").trim();
    const smsText = String(body.smsText || body.message || body.whatsappText || "").trim();
    const relatedEntityType = body.relatedEntityType ? String(body.relatedEntityType).trim() : void 0;
    const relatedEntityId = body.relatedEntityId ? String(body.relatedEntityId).trim() : void 0;
    const consentGranted = body.consentGranted === true;
    const isPromotional = Boolean(body.isPromotional || isPromotionalCategory(category));
    const language = String(body.language || "en").trim();
    const customIdempotencyKey = body.idempotencyKey ? String(body.idempotencyKey).trim() : void 0;
    if (!businessId) {
      res.status(400).json({ ok: false, errorCode: "BUSINESS_REQUIRED", error: "businessId is required." });
      return;
    }
    if (!isSmsEnabled() && String(body.deliveryMode || "").trim() === "sms_only") {
      res.status(403).json({
        ok: false,
        sent: false,
        disabled: true,
        errorCode: "SMS_CHANNEL_DISABLED",
        error: "SMS channel is temporarily disabled."
      });
      return;
    }
    const generalWaEnabled = String(ctx.deps?.whatsappEnv?.ENABLE_WHATSAPP_GENERAL_MESSAGING ?? process.env.ENABLE_WHATSAPP_GENERAL_MESSAGING ?? "").trim().toLowerCase() === "true";
    const isTrackingCategory = category === "tracking_link" || category === "tracking_milestone" || relatedEntityType === "shipment" || String(rawCategory).startsWith("shipment_") || String(rawCategory).startsWith("tracking_");
    if (!generalWaEnabled && !isTrackingCategory) {
      res.status(403).json({
        ok: false,
        sent: false,
        disabled: true,
        trackingOnlyMode: true,
        errorCode: "WHATSAPP_TRACKING_ONLY_MODE",
        error: "WhatsApp is temporarily restricted to NEXORA TRACK shipment tracking links only. Business notifications use NEXORA in-app and FCM push notifications."
      });
      return;
    }
    if (!whatsappText && !smsText) {
      res.status(400).json({ ok: false, errorCode: "MESSAGE_REQUIRED", error: "Message content is required." });
      return;
    }
    if (!consentGranted) {
      res.status(400).json({
        ok: false,
        errorCode: "CONSENT_REQUIRED",
        error: "Explicit customer consent is required before sending."
      });
      return;
    }
    const access = await verifyCommAccess(auth.token, auth.account.uid, businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, errorCode: "FORBIDDEN", error: access.error });
      return;
    }
    const e164 = normalizeCommunicationPhone(customerPhone, dialCode);
    const digits = formatCommunicationPhoneDigits(e164);
    if (!e164 || !digits) {
      res.status(400).json({
        ok: false,
        errorCode: "INVALID_PHONE",
        error: "Valid international or local phone number is required."
      });
      return;
    }
    const phoneHash = sha256Hex3(e164);
    const adminToken = await getAdminToken(auth.token);
    const prefId = buildPrefDocId(businessId, phoneHash);
    const [preference, settings, bizWaContact, globalWaContact] = await Promise.all([
      getPreference(prefId, adminToken),
      getSettings(businessId, adminToken),
      getLegacyWaContact(buildContactDocId2(businessId, digits), adminToken),
      getLegacyWaContact(buildContactDocId2(void 0, digits), adminToken)
    ]);
    const legacyWaOptedOut = Boolean(bizWaContact?.optedOut || globalWaContact?.optedOut);
    const waCfg = resolveWhatsAppEnvConfig(ctx.deps?.whatsappEnv);
    const smsEnabled = isSmsEnabled();
    const smsCfg = resolveSmsEnvConfig(ctx.deps?.smsEnv);
    const waConfigured = getWhatsAppConfigStatus(waCfg).sendingConfigured;
    const smsConfigured = smsEnabled && getSmsConfigStatus(smsCfg).configured;
    if (!smsEnabled && requestedMode === "sms_only") {
      res.status(403).json({
        ok: false,
        sent: false,
        disabled: true,
        errorCode: "SMS_CHANNEL_DISABLED",
        error: "SMS channel is temporarily disabled. Please send via WhatsApp."
      });
      return;
    }
    const effectiveRequestedMode = smsEnabled ? requestedMode || settings?.defaultDeliveryMode || void 0 : "whatsapp_only";
    const plan = resolveChannelPlan({
      requestedMode: effectiveRequestedMode,
      customerPreference: smsEnabled ? preference : { preferredChannel: "whatsapp" },
      whatsappConfigured: waConfigured,
      smsConfigured
    });
    const results = [];
    let fallbackUsed = false;
    const runChannel = async (channel, isFallback = false, fallbackFromLogId) => {
      const idempotencyKey = buildCommunicationIdempotencyKey({
        businessId,
        channel,
        category,
        recipientPhoneE164: e164,
        relatedEntityId,
        callerKey: customIdempotencyKey
      });
      const existingDup = await findLogByIdempotencyKey(businessId, idempotencyKey, adminToken);
      if (existingDup && (existingDup.status === "sent" || existingDup.status === "delivered" || existingDup.status === "read")) {
        return existingDup;
      }
      const consentCheck = checkRecipientConsentForChannel({
        channel,
        category,
        consentGranted,
        isPromotional,
        preference,
        legacyWhatsappOptedOut: legacyWaOptedOut
      });
      if (!consentCheck.allowed) {
        const nowIso = new Date(nowFn()).toISOString();
        const blocked = {
          id: `comlog_${nowFn()}_${crypto6.randomBytes(5).toString("hex")}`,
          businessId,
          ownerId: access.ownerId,
          createdBy: auth.account.uid,
          channel,
          deliveryMode: plan.effectiveMode,
          ...isFallback ? { fallbackUsed: true, fallbackFromLogId } : {},
          provider: "none",
          category,
          isPromotional,
          recipientPhoneE164: e164,
          recipientPhoneMasked: maskCommunicationPhone(e164),
          recipientPhoneHash: phoneHash,
          ...recipientName ? { recipientName } : {},
          bodyText: channel === "sms" ? sanitizeSmsText(smsText) : whatsappText,
          status: "opted_out_blocked",
          ...relatedEntityType ? { relatedEntityType } : {},
          ...relatedEntityId ? { relatedEntityId } : {},
          consentGranted,
          idempotencyKey,
          errorCode: consentCheck.errorCode,
          errorMessage: consentCheck.reason,
          retryCount: 0,
          language,
          createdAtIso: nowIso,
          updatedAtIso: nowIso
        };
        await saveLog(blocked, adminToken);
        return blocked;
      }
      if (channel === "whatsapp") {
        return executeWhatsAppChannel({
          waCfg,
          ownerId: access.ownerId,
          callerUid: auth.account.uid,
          businessId,
          businessName,
          e164,
          digits,
          phoneHash,
          recipientName,
          category,
          deliveryMode: plan.effectiveMode,
          isPromotional,
          bodyText: whatsappText || smsText,
          relatedEntityType,
          relatedEntityId,
          consentGranted,
          idempotencyKey,
          language,
          existingContact: bizWaContact || globalWaContact,
          adminToken
        });
      }
      return executeSmsChannel({
        smsCfg,
        ownerId: access.ownerId,
        callerUid: auth.account.uid,
        businessId,
        e164,
        phoneHash,
        recipientName,
        category,
        deliveryMode: plan.effectiveMode,
        isPromotional,
        bodyText: smsText || whatsappText,
        relatedEntityType,
        relatedEntityId,
        consentGranted,
        idempotencyKey,
        language,
        customSenderId: settings?.smsSenderIdLabel,
        fallbackUsed: isFallback,
        fallbackFromLogId,
        adminToken
      });
    };
    for (const ch of plan.primaryChannels) {
      results.push(await runChannel(ch, false));
    }
    const waAttempt = results.find((r) => r.channel === "whatsapp");
    const waSucceeded = Boolean(
      waAttempt && (waAttempt.status === "sent" || waAttempt.status === "delivered" || waAttempt.status === "read" || waAttempt.status === "queued")
    );
    if (plan.fallbackChannel === "sms" && waAttempt && shouldFallbackToSms({
      deliveryMode: plan.effectiveMode,
      whatsappSucceeded: waSucceeded,
      whatsappOptedOut: waAttempt.status === "opted_out_blocked",
      whatsappErrorCode: waAttempt.errorCode,
      smsConfigured
    })) {
      fallbackUsed = true;
      results.push(await runChannel("sms", true, waAttempt.id));
    }
    const anySent = results.some(
      (r) => r.status === "sent" || r.status === "delivered" || r.status === "read" || r.status === "queued"
    );
    const anyOptedOut = results.some((r) => r.status === "opted_out_blocked");
    const allUnconfigured = results.length > 0 && results.every((r) => r.errorCode === "WHATSAPP_NOT_CONFIGURED" || r.errorCode === "SMS_NOT_CONFIGURED");
    res.status(anySent ? 200 : allUnconfigured ? 503 : anyOptedOut ? 409 : 502).json({
      ok: anySent,
      sent: anySent,
      deliveryMode: plan.effectiveMode,
      fallbackUsed,
      optedOut: anyOptedOut && !anySent,
      unconfigured: allUnconfigured,
      results: results.map((r) => ({
        logId: r.id,
        channel: r.channel,
        provider: r.provider,
        status: r.status,
        fallbackUsed: Boolean(r.fallbackUsed),
        providerMessageId: r.providerMessageId,
        conversationId: r.conversationId,
        segments: r.segments,
        encoding: r.encoding,
        costAmount: r.costAmount,
        costCurrency: r.costCurrency,
        errorCode: r.errorCode,
        error: r.errorMessage
      }))
    });
  });
  app.post("/api/communications/retry/:logId", async (req, res) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;
    const rl = sendRateLimiter.check(`retry:${auth.account.uid}`);
    if (!rl.allowed) {
      res.status(429).json({ ok: false, errorCode: "RATE_LIMITED", error: "Too many retry requests." });
      return;
    }
    const logId = String(req.params.logId || "").trim();
    const adminToken = await getAdminToken(auth.token);
    const existing = await getLogById(logId, adminToken);
    if (!existing) {
      res.status(404).json({ ok: false, errorCode: "NOT_FOUND", error: "Communication log not found." });
      return;
    }
    const access = await verifyCommAccess(auth.token, auth.account.uid, existing.businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, errorCode: "FORBIDDEN", error: access.error });
      return;
    }
    const generalWaEnabledRetry = String(ctx.deps?.whatsappEnv?.ENABLE_WHATSAPP_GENERAL_MESSAGING ?? process.env.ENABLE_WHATSAPP_GENERAL_MESSAGING ?? "").trim().toLowerCase() === "true";
    const isTrackingRetry = existing.category === "tracking_link" || existing.category === "tracking_milestone" || existing.relatedEntityType === "shipment" || String(existing.category || "").startsWith("shipment_") || String(existing.category || "").startsWith("tracking_");
    if (!generalWaEnabledRetry && !isTrackingRetry) {
      res.status(403).json({
        ok: false,
        sent: false,
        disabled: true,
        trackingOnlyMode: true,
        errorCode: "WHATSAPP_TRACKING_ONLY_MODE",
        error: "WhatsApp is temporarily restricted to NEXORA TRACK shipment tracking links only."
      });
      return;
    }
    if (existing.status === "opted_out_blocked") {
      res.status(409).json({
        ok: false,
        errorCode: "OPTED_OUT",
        error: "Cannot retry a message blocked by customer opt-out."
      });
      return;
    }
    if (existing.retryCount >= 5) {
      res.status(409).json({
        ok: false,
        errorCode: "MAX_RETRIES",
        error: "Maximum safe retry limit reached for this message."
      });
      return;
    }
    const nowIso = new Date(nowFn()).toISOString();
    if (existing.channel === "sms") {
      if (!isSmsEnabled()) {
        res.status(403).json({
          ok: false,
          sent: false,
          disabled: true,
          errorCode: "SMS_CHANNEL_DISABLED",
          error: "SMS channel is temporarily disabled. Retries for SMS messages are paused."
        });
        return;
      }
      const smsCfg = resolveSmsEnvConfig(ctx.deps?.smsEnv);
      const retryRes = await dispatchSmsViaProvider({
        cfg: smsCfg,
        toE164: existing.recipientPhoneE164,
        bodyText: existing.bodyText,
        referenceId: existing.id,
        fetchImpl
      });
      await updateLog(
        existing.id,
        {
          status: retryRes.sent ? retryRes.status : "failed",
          provider: retryRes.provider,
          providerMessageId: retryRes.providerMessageId,
          costAmount: retryRes.costAmount,
          costCurrency: retryRes.costCurrency,
          errorCode: retryRes.errorCode,
          errorMessage: retryRes.error,
          retryCount: existing.retryCount + 1,
          ...retryRes.sent ? { sentAtIso: nowIso } : { failedAtIso: nowIso },
          updatedAtIso: nowIso
        },
        adminToken
      );
      res.status(retryRes.sent ? 200 : retryRes.unconfigured ? 503 : 502).json({
        ok: retryRes.sent,
        sent: retryRes.sent,
        status: retryRes.sent ? retryRes.status : "failed",
        error: retryRes.error
      });
      return;
    }
    const waCfg = resolveWhatsAppEnvConfig(ctx.deps?.whatsappEnv);
    const waStatus = getWhatsAppConfigStatus(waCfg);
    if (!waStatus.sendingConfigured) {
      res.status(503).json({
        ok: false,
        sent: false,
        unconfigured: true,
        errorCode: "WHATSAPP_NOT_CONFIGURED",
        error: `WhatsApp Cloud API sending credentials are missing (${waStatus.missingSendingVars.join(", ")}).`,
        missingVars: waStatus.missingSendingVars
      });
      return;
    }
    const digits = formatCommunicationPhoneDigits(existing.recipientPhoneE164);
    const retryWa = await executeWhatsAppChannel({
      waCfg,
      ownerId: existing.ownerId,
      callerUid: auth.account.uid,
      businessId: existing.businessId,
      businessName: "NEXORA MAX",
      e164: existing.recipientPhoneE164,
      digits,
      phoneHash: existing.recipientPhoneHash,
      recipientName: existing.recipientName,
      category: existing.category,
      deliveryMode: existing.deliveryMode,
      isPromotional: Boolean(existing.isPromotional),
      bodyText: existing.bodyText,
      relatedEntityType: existing.relatedEntityType,
      relatedEntityId: existing.relatedEntityId,
      consentGranted: existing.consentGranted,
      idempotencyKey: `${existing.idempotencyKey || existing.id}:retry:${existing.retryCount + 1}`,
      language: existing.language || "en",
      adminToken
    });
    await updateLog(
      existing.id,
      { retryCount: existing.retryCount + 1, updatedAtIso: nowIso },
      adminToken
    );
    res.status(retryWa.status === "sent" ? 200 : 502).json({
      ok: retryWa.status === "sent",
      sent: retryWa.status === "sent",
      status: retryWa.status,
      newLogId: retryWa.id,
      error: retryWa.errorMessage
    });
  });
  app.get("/api/communications/logs", async (req, res) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;
    const businessId = String(req.query.businessId || "").trim();
    if (!businessId) {
      res.status(400).json({ ok: false, error: "businessId is required." });
      return;
    }
    const access = await verifyCommAccess(auth.token, auth.account.uid, businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const channelFilter = String(req.query.channel || "").trim();
    const statusFilter = String(req.query.status || "").trim();
    const categoryFilter = String(req.query.category || "").trim();
    const search = String(req.query.search || "").trim().toLowerCase();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
    const adminToken = await getAdminToken(auth.token);
    const allLogs = await listLogsByBusiness(businessId, adminToken);
    const filtered = allLogs.filter((l) => {
      if (channelFilter && channelFilter !== "all" && l.channel !== channelFilter) return false;
      if (statusFilter && statusFilter !== "all" && l.status !== statusFilter) return false;
      if (categoryFilter && categoryFilter !== "all" && l.category !== categoryFilter) return false;
      if (search) {
        const hay = `${l.recipientName || ""} ${l.recipientPhoneE164 || ""} ${l.bodyText || ""} ${l.category || ""}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
    res.json({ ok: true, logs: filtered.slice(0, limit), total: filtered.length });
  });
  app.get("/api/communications/stats", async (req, res) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;
    const businessId = String(req.query.businessId || "").trim();
    if (!businessId) {
      res.status(400).json({ ok: false, error: "businessId is required." });
      return;
    }
    const access = await verifyCommAccess(auth.token, auth.account.uid, businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const adminToken = await getAdminToken(auth.token);
    const logs = await listLogsByBusiness(businessId, adminToken);
    const stats = computeCommunicationStats(logs, nowFn());
    res.json({ ok: true, stats });
  });
  app.get("/api/communications/preferences", async (req, res) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;
    const businessId = String(req.query.businessId || "").trim();
    if (!businessId) {
      res.status(400).json({ ok: false, error: "businessId is required." });
      return;
    }
    const access = await verifyCommAccess(auth.token, auth.account.uid, businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const adminToken = await getAdminToken(auth.token);
    const preferences = await listPreferences(businessId, adminToken);
    res.json({ ok: true, preferences });
  });
  app.put("/api/communications/preferences", async (req, res) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;
    const body = req.body || {};
    const businessId = String(body.businessId || "").trim();
    const phone = String(body.phone || "").trim();
    const dialCode = body.dialCode ? String(body.dialCode).trim() : void 0;
    if (!businessId || !phone) {
      res.status(400).json({ ok: false, error: "businessId and phone are required." });
      return;
    }
    const access = await verifyCommAccess(auth.token, auth.account.uid, businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const e164 = normalizeCommunicationPhone(phone, dialCode);
    if (!e164) {
      res.status(400).json({ ok: false, error: "Valid phone number is required." });
      return;
    }
    const phoneHash = sha256Hex3(e164);
    const prefId = buildPrefDocId(businessId, phoneHash);
    const adminToken = await getAdminToken(auth.token);
    const existing = await getPreference(prefId, adminToken);
    const nowIso = new Date(nowFn()).toISOString();
    const rawPreferred = String(body.preferredChannel || existing?.preferredChannel || "whatsapp");
    const preferredChannel = !isSmsEnabled() ? "whatsapp" : rawPreferred === "sms" || rawPreferred === "both" ? rawPreferred : "whatsapp";
    const record = {
      id: prefId,
      businessId,
      ownerId: access.ownerId,
      phoneE164: e164,
      phoneMasked: maskCommunicationPhone(e164),
      phoneHash,
      ...body.customerId ? { customerId: String(body.customerId) } : existing?.customerId ? { customerId: existing.customerId } : {},
      ...body.customerName ? { customerName: String(body.customerName).slice(0, 120) } : existing?.customerName ? { customerName: existing.customerName } : {},
      preferredChannel,
      allowTransactional: typeof body.allowTransactional === "boolean" ? body.allowTransactional : existing?.allowTransactional !== false,
      allowPromotional: typeof body.allowPromotional === "boolean" ? body.allowPromotional : existing?.allowPromotional === true,
      whatsappOptedOut: typeof body.whatsappOptedOut === "boolean" ? body.whatsappOptedOut : Boolean(existing?.whatsappOptedOut),
      smsOptedOut: typeof body.smsOptedOut === "boolean" ? body.smsOptedOut : Boolean(existing?.smsOptedOut),
      ...body.optOutReason ? { optOutReason: String(body.optOutReason).slice(0, 160) } : {},
      updatedBy: auth.account.uid,
      createdAtIso: existing?.createdAtIso || nowIso,
      updatedAtIso: nowIso
    };
    await savePreference(record, adminToken);
    res.json({ ok: true, preference: record });
  });
  app.get("/api/communications/settings", async (req, res) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;
    const businessId = String(req.query.businessId || "").trim();
    if (!businessId) {
      res.status(400).json({ ok: false, error: "businessId is required." });
      return;
    }
    const access = await verifyCommAccess(auth.token, auth.account.uid, businessId);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const adminToken = await getAdminToken(auth.token);
    const existing = await getSettings(businessId, adminToken);
    const nowIso = new Date(nowFn()).toISOString();
    const smsEnabled = isSmsEnabled();
    res.json({
      ok: true,
      settings: existing ? {
        ...existing,
        defaultDeliveryMode: smsEnabled ? existing.defaultDeliveryMode : "whatsapp_only",
        enableSmsFallback: smsEnabled ? existing.enableSmsFallback : false
      } : {
        id: businessId,
        businessId,
        ownerId: access.ownerId,
        defaultDeliveryMode: smsEnabled ? "whatsapp_first_sms_fallback" : "whatsapp_only",
        enableSmsFallback: smsEnabled,
        autoSendReceipts: false,
        autoSendDebtAlerts: false,
        autoSendOrderUpdates: false,
        autoSendTrackingLinks: false,
        createdAtIso: nowIso,
        updatedAtIso: nowIso
      }
    });
  });
  app.put("/api/communications/settings", async (req, res) => {
    const auth = await requireVerifiedCaller(req, res);
    if (!auth) return;
    const body = req.body || {};
    const businessId = String(body.businessId || "").trim();
    if (!businessId) {
      res.status(400).json({ ok: false, error: "businessId is required." });
      return;
    }
    const access = await verifyBusinessAccess(auth.token, auth.account.uid, businessId, "settings");
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const adminToken = await getAdminToken(auth.token);
    const existing = await getSettings(businessId, adminToken);
    const nowIso = new Date(nowFn()).toISOString();
    const smsEnabled = isSmsEnabled();
    const rawMode = String(
      body.defaultDeliveryMode || existing?.defaultDeliveryMode || "whatsapp_only"
    );
    const defaultDeliveryMode = !smsEnabled ? "whatsapp_only" : VALID_MODES.has(rawMode) ? rawMode : "whatsapp_first_sms_fallback";
    const record = {
      id: businessId,
      businessId,
      ownerId: access.ownerId,
      defaultDeliveryMode,
      enableSmsFallback: smsEnabled ? typeof body.enableSmsFallback === "boolean" ? body.enableSmsFallback : existing?.enableSmsFallback !== false : false,
      autoSendReceipts: Boolean(body.autoSendReceipts ?? existing?.autoSendReceipts ?? false),
      autoSendDebtAlerts: Boolean(body.autoSendDebtAlerts ?? existing?.autoSendDebtAlerts ?? false),
      autoSendOrderUpdates: Boolean(body.autoSendOrderUpdates ?? existing?.autoSendOrderUpdates ?? false),
      autoSendTrackingLinks: Boolean(body.autoSendTrackingLinks ?? existing?.autoSendTrackingLinks ?? false),
      ...smsEnabled && body.smsSenderIdLabel ? { smsSenderIdLabel: String(body.smsSenderIdLabel).trim().slice(0, 11) } : existing?.smsSenderIdLabel ? { smsSenderIdLabel: existing.smsSenderIdLabel } : {},
      updatedBy: auth.account.uid,
      createdAtIso: existing?.createdAtIso || nowIso,
      updatedAtIso: nowIso
    };
    await saveSettings(record, adminToken);
    res.json({ ok: true, settings: record });
  });
  app.post("/api/sms/webhook", async (req, res) => {
    if (!isSmsEnabled()) {
      res.status(503).json({
        ok: false,
        disabled: true,
        errorCode: "SMS_CHANNEL_DISABLED",
        error: "SMS webhook is temporarily disabled."
      });
      return;
    }
    const rl = webhookRateLimiter.check(`sms-dlr:${req.ip || "unknown"}`);
    if (!rl.allowed) {
      res.status(429).json({ ok: false, error: "Too many webhook requests." });
      return;
    }
    const smsCfg = resolveSmsEnvConfig(ctx.deps?.smsEnv);
    const body = req.body || {};
    const formParams = {};
    for (const [k, v] of Object.entries(body)) {
      if (v !== void 0 && v !== null) formParams[k] = String(v);
    }
    const fullUrl = `${req.protocol}://${req.get("host") || ""}${req.originalUrl}`;
    const authorized = verifySmsWebhookAuth({
      cfg: smsCfg,
      bearerOrHeaderSecret: String(
        req.headers["x-sms-webhook-secret"] || req.headers.authorization || ""
      ),
      queryToken: String(req.query.token || ""),
      twilioSignature: String(req.headers["x-twilio-signature"] || ""),
      fullUrl,
      formParams
    });
    if (!authorized) {
      res.status(401).json({ ok: false, error: "Invalid SMS webhook signature or secret." });
      return;
    }
    const providerMsgId = String(
      body.MessageSid || body.id || body.request_id || body.messageId || ""
    ).trim();
    const rawStatus = String(body.MessageStatus || body.status || body.dlr_status || "").trim();
    const inboundText = String(body.Body || body.text || body.message || "").trim();
    const fromPhone = String(body.From || body.from || body.dest_addr || "").trim();
    const eventId = sha256Hex3(`${providerMsgId}:${rawStatus}:${fromPhone}:${inboundText}`).slice(0, 32);
    const adminToken = await getAdminToken();
    if (await hasWebhookEvent(eventId, adminToken)) {
      res.json({ ok: true, duplicate: true });
      return;
    }
    await markWebhookEvent(eventId, adminToken);
    const nowIso = new Date(nowFn()).toISOString();
    if (providerMsgId && rawStatus) {
      const mapped = mapTwilioOrGenericDlrStatus(rawStatus);
      const log = await findLogByProviderMessageId(providerMsgId, adminToken);
      if (log && mapped) {
        await updateLog(
          log.id,
          {
            status: mapped,
            ...mapped === "delivered" ? { deliveredAtIso: nowIso } : {},
            ...mapped === "failed" ? { failedAtIso: nowIso, errorMessage: String(body.ErrorMessage || body.failureReason || rawStatus) } : {},
            updatedAtIso: nowIso
          },
          adminToken
        );
      }
    }
    if (fromPhone && inboundText) {
      const e164 = normalizeCommunicationPhone(fromPhone);
      if (e164) {
        const isStop = detectSmsOptOutKeyword(inboundText);
        const isStart = detectSmsOptInKeyword(inboundText);
        if (isStop || isStart) {
          const phoneHash = sha256Hex3(e164);
          const bizId = String(body.businessId || "").trim();
          if (bizId) {
            const prefId = buildPrefDocId(bizId, phoneHash);
            const existing = await getPreference(prefId, adminToken);
            if (existing) {
              await savePreference(
                {
                  ...existing,
                  smsOptedOut: isStop,
                  allowPromotional: isStop ? false : existing.allowPromotional,
                  optOutReason: isStop ? "Inbound SMS STOP keyword" : void 0,
                  updatedAtIso: nowIso
                },
                adminToken
              );
            }
          }
        }
      }
    }
    res.json({ ok: true });
  });
}

// shared/currencyEngine.ts
var CORE_ISO_CURRENCIES = [
  // African Currencies (12 required)
  { code: "TZS", name: "Tanzanian Shilling", nativeName: "Shilingi ya Tanzania", symbol: "TSh", region: "africa", decimals: 0, countryHint: "Tanzania", aliases: ["shilingi", "tz", "tanzania"] },
  { code: "KES", name: "Kenyan Shilling", nativeName: "Shilingi ya Kenya", symbol: "KSh", region: "africa", decimals: 0, countryHint: "Kenya", aliases: ["kenya", "ke", "ksh"] },
  { code: "UGX", name: "Ugandan Shilling", nativeName: "Shilingi ya Uganda", symbol: "USh", region: "africa", decimals: 0, countryHint: "Uganda", aliases: ["uganda", "ug", "ush"] },
  { code: "RWF", name: "Rwandan Franc", nativeName: "Ifaranga ry\u2019u Rwanda", symbol: "FRw", region: "africa", decimals: 0, countryHint: "Rwanda", aliases: ["rwanda", "rw", "franc"] },
  { code: "BIF", name: "Burundian Franc", nativeName: "Ifaranga ry\u2019u Burundi", symbol: "FBu", region: "africa", decimals: 0, countryHint: "Burundi", aliases: ["burundi", "bi", "franc"] },
  { code: "CDF", name: "Congolese Franc", nativeName: "Franc congolais", symbol: "FC", region: "africa", decimals: 2, countryHint: "DR Congo", aliases: ["congo", "drc", "cd", "kinshasa", "franc"] },
  { code: "SSP", name: "South Sudanese Pound", nativeName: "South Sudanese Pound", symbol: "SSP", region: "africa", decimals: 2, countryHint: "South Sudan", aliases: ["south sudan", "juba", "ss"] },
  { code: "SOS", name: "Somali Shilling", nativeName: "Shilin Soomaali", symbol: "Sh.So.", region: "africa", decimals: 0, countryHint: "Somalia", aliases: ["somalia", "mogadishu", "so"] },
  { code: "ZAR", name: "South African Rand", nativeName: "South African Rand", symbol: "R", region: "africa", decimals: 2, countryHint: "South Africa", aliases: ["rand", "south africa", "za"] },
  { code: "NGN", name: "Nigerian Naira", nativeName: "Nigerian Naira", symbol: "\u20A6", region: "africa", decimals: 2, countryHint: "Nigeria", aliases: ["naira", "nigeria", "ng"] },
  { code: "GHS", name: "Ghanaian Cedi", nativeName: "Ghanaian Cedi", symbol: "\u20B5", region: "africa", decimals: 2, countryHint: "Ghana", aliases: ["cedi", "ghana", "gh"] },
  { code: "EGP", name: "Egyptian Pound", nativeName: "Egyptian Pound", symbol: "E\xA3", region: "africa", decimals: 2, countryHint: "Egypt", aliases: ["egypt", "eg", "pound"] },
  // International Currencies (11 required + preserved BRL/MXN)
  { code: "USD", name: "US Dollar", nativeName: "US Dollar", symbol: "$", region: "international", decimals: 2, countryHint: "United States", aliases: ["dollar", "dola", "us", "usa"] },
  { code: "EUR", name: "Euro", nativeName: "Euro", symbol: "\u20AC", region: "international", decimals: 2, countryHint: "Eurozone", aliases: ["euro", "eu", "europe", "yuro"] },
  { code: "GBP", name: "British Pound", nativeName: "Pound Sterling", symbol: "\xA3", region: "international", decimals: 2, countryHint: "United Kingdom", aliases: ["pound", "sterling", "uk", "gb", "pauni"] },
  { code: "CAD", name: "Canadian Dollar", nativeName: "Canadian Dollar", symbol: "CA$", region: "international", decimals: 2, countryHint: "Canada", aliases: ["canada", "ca", "dollar"] },
  { code: "AUD", name: "Australian Dollar", nativeName: "Australian Dollar", symbol: "A$", region: "international", decimals: 2, countryHint: "Australia", aliases: ["australia", "au", "dollar"] },
  { code: "CHF", name: "Swiss Franc", nativeName: "Schweizer Franken", symbol: "CHF", region: "international", decimals: 2, countryHint: "Switzerland", aliases: ["swiss", "switzerland", "ch", "franc"] },
  { code: "JPY", name: "Japanese Yen", nativeName: "\u65E5\u672C\u5186", symbol: "\xA5", region: "international", decimals: 0, countryHint: "Japan", aliases: ["yen", "japan", "jp"] },
  { code: "CNY", name: "Chinese Yuan", nativeName: "\u4EBA\u6C11\u5E01", symbol: "CN\xA5", region: "international", decimals: 2, countryHint: "China", aliases: ["yuan", "renminbi", "rmb", "china", "cn"] },
  { code: "AED", name: "UAE Dirham", nativeName: "\u062F\u0631\u0647\u0645 \u0625\u0645\u0627\u0631\u0627\u062A\u064A", symbol: "AED", region: "international", decimals: 2, countryHint: "United Arab Emirates", aliases: ["dirham", "uae", "dubai", "ae"] },
  { code: "SAR", name: "Saudi Riyal", nativeName: "\u0631\u064A\u0627\u0644 \u0633\u0639\u0648\u062F\u064A", symbol: "SAR", region: "international", decimals: 2, countryHint: "Saudi Arabia", aliases: ["riyal", "saudi", "sa"] },
  { code: "INR", name: "Indian Rupee", nativeName: "\u092D\u093E\u0930\u0924\u0940\u092F \u0930\u0941\u092A\u092F\u093E", symbol: "\u20B9", region: "international", decimals: 2, countryHint: "India", aliases: ["rupee", "india", "in"] },
  { code: "BRL", name: "Brazilian Real", nativeName: "Real Brasileiro", symbol: "R$", region: "international", decimals: 2, countryHint: "Brazil", aliases: ["real", "brazil", "br"] },
  { code: "MXN", name: "Mexican Peso", nativeName: "Peso Mexicano", symbol: "MX$", region: "international", decimals: 2, countryHint: "Mexico", aliases: ["peso", "mexico", "mx"] }
];
var CORE_CURRENCY_CODES = CORE_ISO_CURRENCIES.map((c) => c.code);
var CURRENCY_MAP = new Map(
  CORE_ISO_CURRENCIES.map((c) => [c.code, c])
);
var ZERO_DECIMAL_CURRENCY_SET = new Set(
  CORE_ISO_CURRENCIES.filter((c) => c.decimals === 0).map((c) => c.code)
);
function normalizeCurrencyCode(raw) {
  if (typeof raw !== "string") return null;
  const clean = raw.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(clean)) return null;
  return clean;
}
var FX_STALE_THRESHOLD_MS = 12 * 60 * 60 * 1e3;
function isFxSnapshotStale(fetchedAtMs, nowMs = Date.now(), thresholdMs = FX_STALE_THRESHOLD_MS) {
  if (typeof fetchedAtMs !== "number" || !Number.isFinite(fetchedAtMs) || fetchedAtMs <= 0) {
    return true;
  }
  return nowMs - fetchedAtMs > thresholdMs;
}

// api/_fxRoutes.ts
var DEFAULT_FX_PROVIDER_URL = "https://open.er-api.com/v6/latest/{BASE}";
var MEMORY_CACHE_TTL_MS = 30 * 60 * 1e3;
var memorySnapshot = null;
var memoryHistory = [];
function resolveProviderUrl(base) {
  const configured = (process.env.FX_RATE_PROVIDER_URL || "").trim();
  const apiKey = (process.env.FX_RATE_API_KEY || "").trim();
  if (configured) {
    const resolved = configured.replace("{BASE}", encodeURIComponent(base)).replace("{API_KEY}", encodeURIComponent(apiKey));
    let host = "custom-provider";
    try {
      host = new URL(resolved).hostname;
    } catch {
      host = "custom-provider";
    }
    return { url: resolved, providerName: host, hasKey: Boolean(apiKey) };
  }
  return {
    url: DEFAULT_FX_PROVIDER_URL.replace("{BASE}", encodeURIComponent(base)),
    providerName: "open.er-api.com",
    hasKey: false
  };
}
function sanitizeRatesMap(raw) {
  if (!raw || typeof raw !== "object") return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const code = normalizeCurrencyCode(k);
    if (!code) continue;
    if (typeof v === "number" && Number.isFinite(v) && v > 0) {
      out[code] = v;
    }
  }
  return out;
}
async function fetchFromExternalProvider(baseCurrency) {
  const base = normalizeCurrencyCode(baseCurrency) || "USD";
  const { url, providerName } = resolveProviderUrl(base);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8e3);
  try {
    const headers = { Accept: "application/json" };
    const apiKey = (process.env.FX_RATE_API_KEY || "").trim();
    if (apiKey && !url.includes(encodeURIComponent(apiKey))) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    const response = await fetch(url, {
      method: "GET",
      headers,
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`FX provider responded HTTP ${response.status}`);
    }
    const payload = await response.json();
    const rawRates = payload.rates || payload.conversion_rates;
    const cleanRates = sanitizeRatesMap(rawRates);
    if (Object.keys(cleanRates).length === 0) {
      throw new Error("FX provider returned an empty rate table");
    }
    const nowMs = Date.now();
    const updatedAtIso = payload.time_last_update_utc ? new Date(payload.time_last_update_utc).toISOString() : new Date(nowMs).toISOString();
    return {
      baseCurrency: base,
      rates: cleanRates,
      providerName,
      updatedAtIso,
      fetchedAtMs: nowMs,
      stale: false,
      source: "live"
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unable to fetch exchange rates";
    if (memorySnapshot && memorySnapshot.baseCurrency === base) {
      return {
        ...memorySnapshot,
        source: "cache",
        stale: true,
        error: `Live refresh failed (${message}). Serving last verified snapshot.`
      };
    }
    return {
      baseCurrency: base,
      rates: {},
      providerName,
      updatedAtIso: "",
      fetchedAtMs: 0,
      stale: true,
      source: "unavailable",
      error: `Live exchange rates unavailable: ${message}`
    };
  } finally {
    clearTimeout(timer);
  }
}
async function persistSnapshotToFirestore(ctx, snapshot) {
  if (snapshot.source !== "live" || Object.keys(snapshot.rates).length === 0) return;
  const adminToken = await ctx.mintAdminAccessToken().catch(() => null);
  const compactRates = {};
  for (const code of CORE_CURRENCY_CODES) {
    const val = snapshot.rates[code];
    if (typeof val === "number" && Number.isFinite(val) && val > 0) {
      compactRates[code] = { doubleValue: val };
    }
  }
  const id = `fx_${snapshot.baseCurrency}_${new Date(snapshot.fetchedAtMs).toISOString().slice(0, 13).replace(/[^0-9]/g, "")}`;
  const entry = {
    id,
    baseCurrency: snapshot.baseCurrency,
    providerName: snapshot.providerName,
    updatedAtIso: snapshot.updatedAtIso,
    fetchedAtMs: snapshot.fetchedAtMs,
    rates: Object.fromEntries(
      CORE_CURRENCY_CODES.filter((c) => typeof snapshot.rates[c] === "number").map((c) => [c, snapshot.rates[c]])
    )
  };
  memoryHistory = [entry, ...memoryHistory.filter((h) => h.id !== id)].slice(0, 40);
  if (!adminToken) return;
  try {
    const url = `${ctx.firestoreBase}/documents/fx_rate_snapshots/${encodeURIComponent(id)}`;
    await fetch(url, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`
      },
      body: JSON.stringify({
        fields: {
          id: { stringValue: id },
          baseCurrency: { stringValue: snapshot.baseCurrency },
          providerName: { stringValue: snapshot.providerName },
          updatedAtIso: { stringValue: snapshot.updatedAtIso },
          fetchedAtMs: { integerValue: String(snapshot.fetchedAtMs) },
          rates: { mapValue: { fields: compactRates } }
        }
      })
    });
  } catch {
  }
}
function getLatestFxSnapshotForAi() {
  if (!memorySnapshot || memorySnapshot.source === "unavailable") return null;
  return {
    ...memorySnapshot,
    stale: isFxSnapshotStale(memorySnapshot.fetchedAtMs)
  };
}
function registerFxRoutes(app, ctx) {
  app.get("/api/fx/rates", async (req, res) => {
    const base = normalizeCurrencyCode(req.query.base) || "USD";
    const force = req.query.force === "1";
    if (!force && memorySnapshot && memorySnapshot.baseCurrency === base && memorySnapshot.source !== "unavailable" && Date.now() - memorySnapshot.fetchedAtMs < MEMORY_CACHE_TTL_MS) {
      res.json({
        ...memorySnapshot,
        stale: isFxSnapshotStale(memorySnapshot.fetchedAtMs, Date.now(), FX_STALE_THRESHOLD_MS),
        source: "cache"
      });
      return;
    }
    const fresh = await fetchFromExternalProvider(base);
    if (fresh.source === "live") {
      memorySnapshot = fresh;
      void persistSnapshotToFirestore(ctx, fresh);
    }
    res.status(fresh.source === "unavailable" ? 503 : 200).json(fresh);
  });
  app.post("/api/fx/refresh", async (req, res) => {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) {
      res.status(401).json({ error: "Authentication required to refresh exchange rates." });
      return;
    }
    const account = await ctx.verifyFirebaseIdToken(token);
    if (!account || account.disabled) {
      res.status(401).json({ error: "Invalid or expired authentication token." });
      return;
    }
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const base = normalizeCurrencyCode(body.base) || "USD";
    const fresh = await fetchFromExternalProvider(base);
    if (fresh.source === "live") {
      memorySnapshot = fresh;
      void persistSnapshotToFirestore(ctx, fresh);
    }
    res.status(fresh.source === "unavailable" ? 503 : 200).json(fresh);
  });
  app.get("/api/fx/history", async (req, res) => {
    const limitRaw = Number(req.query.limit || 15);
    const limitCount = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.floor(limitRaw), 1), 40) : 15;
    const adminToken = await ctx.mintAdminAccessToken().catch(() => null);
    if (adminToken && memoryHistory.length < limitCount) {
      try {
        const listUrl = `${ctx.firestoreBase}/documents/fx_rate_snapshots?pageSize=${limitCount}`;
        const listRes = await fetch(listUrl, {
          headers: { Authorization: `Bearer ${adminToken}` }
        });
        if (listRes.ok) {
          const json = await listRes.json();
          const docs = (json.documents || []).map((d) => ctx.decodeFirestoreFields(d.fields)).filter((d) => typeof d.baseCurrency === "string" && typeof d.fetchedAtMs === "number").sort((a, b) => Number(b.fetchedAtMs || 0) - Number(a.fetchedAtMs || 0)).slice(0, limitCount);
          if (docs.length > 0) {
            res.json({ snapshots: docs });
            return;
          }
        }
      } catch {
      }
    }
    res.json({ snapshots: memoryHistory.slice(0, limitCount) });
  });
}

// shared/hqRbacEngine.ts
var HQ_ALL_PERMISSIONS = [
  "hq.overview.read",
  "hq.users.read",
  "hq.users.manage",
  "hq.businesses.read",
  "hq.staff.read",
  "hq.staff.manage",
  "hq.finance.read",
  "hq.finance.manage",
  "hq.currency.read",
  "hq.currency.manage",
  "hq.operations.read",
  "hq.operations.manage",
  "hq.support.read",
  "hq.support.manage",
  "hq.marketing.read",
  "hq.marketing.manage",
  "hq.technology.read",
  "hq.technology.manage",
  "hq.security.read",
  "hq.security.manage",
  "hq.audit.read"
];
var HQ_ROLE_DEFINITIONS = {
  ceo_super_admin: {
    id: "ceo_super_admin",
    department: "executive",
    rank: 100,
    labelKey: "hq.roles.ceo_super_admin",
    descKey: "hq.roleDescs.ceo_super_admin",
    permissions: HQ_ALL_PERMISSIONS
  },
  technology_director: {
    id: "technology_director",
    department: "technology",
    rank: 80,
    labelKey: "hq.roles.technology_director",
    descKey: "hq.roleDescs.technology_director",
    permissions: [
      "hq.overview.read",
      "hq.users.read",
      "hq.businesses.read",
      "hq.technology.read",
      "hq.technology.manage",
      "hq.currency.read",
      "hq.currency.manage",
      "hq.security.read",
      "hq.audit.read"
    ]
  },
  finance_manager: {
    id: "finance_manager",
    department: "finance",
    rank: 75,
    labelKey: "hq.roles.finance_manager",
    descKey: "hq.roleDescs.finance_manager",
    permissions: [
      "hq.overview.read",
      "hq.businesses.read",
      "hq.finance.read",
      "hq.finance.manage",
      "hq.currency.read",
      "hq.currency.manage",
      "hq.audit.read"
    ]
  },
  operations_manager: {
    id: "operations_manager",
    department: "operations",
    rank: 70,
    labelKey: "hq.roles.operations_manager",
    descKey: "hq.roleDescs.operations_manager",
    permissions: [
      "hq.overview.read",
      "hq.users.read",
      "hq.businesses.read",
      "hq.operations.read",
      "hq.operations.manage",
      "hq.support.read",
      "hq.currency.read"
    ]
  },
  marketing_manager: {
    id: "marketing_manager",
    department: "marketing",
    rank: 65,
    labelKey: "hq.roles.marketing_manager",
    descKey: "hq.roleDescs.marketing_manager",
    permissions: [
      "hq.overview.read",
      "hq.businesses.read",
      "hq.marketing.read",
      "hq.marketing.manage",
      "hq.currency.read"
    ]
  },
  customer_support_agent: {
    id: "customer_support_agent",
    department: "customer_success",
    rank: 50,
    labelKey: "hq.roles.customer_support_agent",
    descKey: "hq.roleDescs.customer_support_agent",
    permissions: [
      "hq.overview.read",
      "hq.users.read",
      "hq.businesses.read",
      "hq.support.read",
      "hq.support.manage",
      "hq.currency.read"
    ]
  },
  security_administrator: {
    id: "security_administrator",
    department: "security",
    rank: 85,
    labelKey: "hq.roles.security_administrator",
    descKey: "hq.roleDescs.security_administrator",
    permissions: [
      "hq.overview.read",
      "hq.users.read",
      "hq.users.manage",
      "hq.businesses.read",
      "hq.staff.read",
      "hq.staff.manage",
      "hq.security.read",
      "hq.security.manage",
      "hq.technology.read",
      "hq.currency.read",
      "hq.audit.read"
    ]
  }
};
var HQ_ROLES = Object.keys(HQ_ROLE_DEFINITIONS);
var HQ_DEPARTMENTS = [
  { id: "executive", labelKey: "hq.departments.executive", descKey: "hq.deptDescs.executive", readPerm: "hq.overview.read" },
  { id: "technology", labelKey: "hq.departments.technology", descKey: "hq.deptDescs.technology", readPerm: "hq.technology.read" },
  { id: "customer_success", labelKey: "hq.departments.customer_success", descKey: "hq.deptDescs.customer_success", readPerm: "hq.support.read" },
  { id: "marketing", labelKey: "hq.departments.marketing", descKey: "hq.deptDescs.marketing", readPerm: "hq.marketing.read" },
  { id: "finance", labelKey: "hq.departments.finance", descKey: "hq.deptDescs.finance", readPerm: "hq.finance.read" },
  { id: "operations", labelKey: "hq.departments.operations", descKey: "hq.deptDescs.operations", readPerm: "hq.operations.read" },
  { id: "security", labelKey: "hq.departments.security", descKey: "hq.deptDescs.security", readPerm: "hq.security.read" }
];
function isHqRole(value) {
  return typeof value === "string" && value in HQ_ROLE_DEFINITIONS;
}
function isHqDepartment(value) {
  return HQ_DEPARTMENTS.some((d) => d.id === value);
}
function getHqPermissionsForRole(role) {
  if (!role || !isHqRole(role)) return [];
  return [...HQ_ROLE_DEFINITIONS[role].permissions];
}
function hasHqPermission(role, permission, explicitOverrides) {
  if (!role || !isHqRole(role)) return false;
  if (HQ_ROLE_DEFINITIONS[role].permissions.includes(permission)) return true;
  if (Array.isArray(explicitOverrides) && explicitOverrides.includes(permission)) return true;
  return false;
}
function canAssignHqRole(actorRole, targetRole) {
  if (!actorRole || !isHqRole(actorRole)) return false;
  if (actorRole === "ceo_super_admin") return true;
  if (actorRole === "security_administrator") {
    return targetRole !== "ceo_super_admin";
  }
  return false;
}
function canRevokeHqRole(actorUid, targetUid, actorRole, targetRole) {
  if (actorUid === targetUid) {
    return { allowed: false, reason: "Cannot revoke your own HQ access." };
  }
  if (!canAssignHqRole(actorRole, targetRole)) {
    return { allowed: false, reason: "Insufficient role privilege to modify this staff role." };
  }
  return { allowed: true };
}

// api/_hqRoutes.ts
function toFsValue(val) {
  if (val === null || val === void 0) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map((item) => toFsValue(item)) } };
  if (typeof val === "object") {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== void 0) fields[k] = toFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}
function toFsFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== void 0) fields[k] = toFsValue(v);
  }
  return fields;
}
function genId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
async function listCollectionDocs(firestoreBase, token, collectionName, pageSize = 200, decode) {
  try {
    const url = `${firestoreBase}/documents/${encodeURIComponent(collectionName)}?pageSize=${pageSize}`;
    const res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) {
      return { ok: false, docs: [], error: `HTTP ${res.status}` };
    }
    const json = await res.json();
    const docs = (json.documents || []).map((d) => {
      const id = (d.name || "").split("/").pop() || "";
      return { id, ...decode(d.fields) };
    });
    return { ok: true, docs };
  } catch (err) {
    return {
      ok: false,
      docs: [],
      error: err instanceof Error ? err.message : "network error"
    };
  }
}
async function getDocById(firestoreBase, token, collectionName, docId, decode) {
  try {
    const url = `${firestoreBase}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
    const res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return null;
    const json = await res.json();
    return { id: docId, ...decode(json.fields) };
  } catch {
    return null;
  }
}
async function writeDoc(firestoreBase, token, collectionName, docId, data) {
  try {
    const url = `${firestoreBase}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
    const res = await fetch(url, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ fields: toFsFields(data) })
    });
    return res.ok;
  } catch {
    return false;
  }
}
async function appendAuditLog(ctx, session, action, summary, targetId, targetLabel, metadata) {
  const id = genId("hqlog");
  await writeDoc(ctx.firestoreBase, session.firestoreToken, "hq_audit_logs", id, {
    id,
    action,
    actorUid: session.uid,
    actorEmail: session.email,
    actorRole: session.role,
    targetId: targetId || "",
    targetLabel: targetLabel || "",
    summary: summary.slice(0, 300),
    metadata: metadata || {},
    createdAtIso: (/* @__PURE__ */ new Date()).toISOString()
  });
}
async function verifyHqSession(ctx, authHeader) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return { ok: false, status: 401, error: "Authentication required to access NEXORA HQ." };
  }
  const userToken = authHeader.slice(7).trim();
  const account = await ctx.verifyFirebaseIdToken(userToken);
  if (!account) {
    return { ok: false, status: 401, error: "Invalid or expired authentication session." };
  }
  if (account.disabled) {
    return { ok: false, status: 403, error: "Account has been disabled." };
  }
  if (!account.emailVerified) {
    return { ok: false, status: 403, error: "Verified email address required for NEXORA HQ." };
  }
  const adminToken = await ctx.mintAdminAccessToken().catch(() => null);
  const firestoreToken = adminToken || userToken;
  const staffDoc = await getDocById(
    ctx.firestoreBase,
    firestoreToken,
    "hq_staff_roles",
    account.uid,
    ctx.decodeFirestoreFields
  );
  if (staffDoc && staffDoc.status === "active" && isHqRole(staffDoc.role)) {
    const role = staffDoc.role;
    return {
      ok: true,
      session: {
        uid: account.uid,
        email: account.email,
        displayName: String(staffDoc.displayName || account.email.split("@")[0]),
        role,
        department: isHqDepartment(staffDoc.department) ? staffDoc.department : HQ_ROLE_DEFINITIONS[role].department,
        permissions: getHqPermissionsForRole(role),
        userToken,
        firestoreToken,
        source: "hq_staff_roles"
      }
    };
  }
  if (account.email.trim().toLowerCase() === ctx.ownerAdminEmail.trim().toLowerCase()) {
    return {
      ok: true,
      session: {
        uid: account.uid,
        email: account.email,
        displayName: "CEO / Super Admin",
        role: "ceo_super_admin",
        department: "executive",
        permissions: getHqPermissionsForRole("ceo_super_admin"),
        userToken,
        firestoreToken,
        source: "owner_email"
      }
    };
  }
  const legacyAdminDoc = await getDocById(
    ctx.firestoreBase,
    firestoreToken,
    "admins",
    account.uid,
    ctx.decodeFirestoreFields
  );
  if (legacyAdminDoc) {
    return {
      ok: true,
      session: {
        uid: account.uid,
        email: account.email,
        displayName: String(legacyAdminDoc.displayName || account.email.split("@")[0]),
        role: "ceo_super_admin",
        department: "executive",
        permissions: getHqPermissionsForRole("ceo_super_admin"),
        userToken,
        firestoreToken,
        source: "admins_doc"
      }
    };
  }
  return {
    ok: false,
    status: 403,
    error: "Forbidden: Authorized NEXORA HQ internal personnel only."
  };
}
function requirePerm(res, session, permission) {
  if (!hasHqPermission(session.role, permission)) {
    res.status(403).json({
      error: `Forbidden: Missing required HQ permission (${permission}).`
    });
    return false;
  }
  return true;
}
function parseIsoMs(val) {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}
function registerHqRoutes(app, ctx) {
  app.get("/api/hq/me", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ authorized: false, error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    res.json({
      authorized: true,
      uid: session.uid,
      email: session.email,
      displayName: session.displayName,
      role: session.role,
      department: session.department,
      permissions: session.permissions,
      source: session.source,
      verifiedAtIso: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  app.get("/api/hq/overview", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.overview.read")) return;
    const nowMs = Date.now();
    const dayAgo = nowMs - 24 * 60 * 60 * 1e3;
    const weekAgo = nowMs - 7 * 24 * 60 * 60 * 1e3;
    const monthAgo = nowMs - 30 * 24 * 60 * 60 * 1e3;
    const [usersRes, bizRes, ticketsRes, expensesRes, campaignsRes, auditRes, staffRes] = await Promise.all([
      listCollectionDocs(ctx.firestoreBase, session.firestoreToken, "users", 300, ctx.decodeFirestoreFields),
      listCollectionDocs(ctx.firestoreBase, session.firestoreToken, "businesses", 300, ctx.decodeFirestoreFields),
      listCollectionDocs(ctx.firestoreBase, session.firestoreToken, "hq_support_tickets", 100, ctx.decodeFirestoreFields),
      listCollectionDocs(ctx.firestoreBase, session.firestoreToken, "hq_expenses", 200, ctx.decodeFirestoreFields),
      listCollectionDocs(ctx.firestoreBase, session.firestoreToken, "hq_campaigns", 100, ctx.decodeFirestoreFields),
      listCollectionDocs(ctx.firestoreBase, session.firestoreToken, "hq_audit_logs", 50, ctx.decodeFirestoreFields),
      listCollectionDocs(ctx.firestoreBase, session.firestoreToken, "hq_staff_roles", 100, ctx.decodeFirestoreFields)
    ]);
    const users = usersRes.docs;
    const businesses = bizRes.docs;
    const tickets = ticketsRes.docs;
    const expenses = expensesRes.docs;
    const campaigns = campaignsRes.docs;
    let activeUsers = 0;
    let suspendedUsers = 0;
    let newToday = 0;
    let newThisWeek = 0;
    let newThisMonth = 0;
    let dailyActiveUsers = 0;
    let weeklyActiveUsers = 0;
    let monthlyActiveUsers = 0;
    for (const u of users) {
      if (u.accountStatus === "suspended") suspendedUsers += 1;
      else activeUsers += 1;
      const createdMs = parseIsoMs(u.createdAt);
      if (createdMs !== null) {
        if (createdMs >= dayAgo) newToday += 1;
        if (createdMs >= weekAgo) newThisWeek += 1;
        if (createdMs >= monthAgo) newThisMonth += 1;
      }
      const loginMs = parseIsoMs(u.lastLoginAt) ?? parseIsoMs(u.updatedAt);
      if (loginMs !== null) {
        if (loginMs >= dayAgo) dailyActiveUsers += 1;
        if (loginMs >= weekAgo) weeklyActiveUsers += 1;
        if (loginMs >= monthAgo) monthlyActiveUsers += 1;
      }
    }
    const plansBreakdown = {
      free: 0,
      starter: 0,
      professional: 0,
      enterprise: 0
    };
    const statusBreakdown = {
      active: 0,
      trialing: 0,
      past_due: 0
    };
    const currencyDistribution = {};
    const countryDistribution = {};
    for (const b of businesses) {
      const plan = typeof b.subscriptionPlan === "string" ? b.subscriptionPlan : "free";
      plansBreakdown[plan] = (plansBreakdown[plan] || 0) + 1;
      const st = typeof b.subscriptionStatus === "string" ? b.subscriptionStatus : "active";
      statusBreakdown[st] = (statusBreakdown[st] || 0) + 1;
      const cur = typeof b.currency === "string" ? b.currency.toUpperCase() : "UNKNOWN";
      currencyDistribution[cur] = (currencyDistribution[cur] || 0) + 1;
      const country = typeof b.country === "string" && b.country.trim() ? b.country.trim() : "Unspecified";
      countryDistribution[country] = (countryDistribution[country] || 0) + 1;
    }
    const openTickets = tickets.filter((t) => t.status === "open" || t.status === "in_progress").length;
    const resolvedTickets = tickets.filter((t) => t.status === "resolved" || t.status === "closed").length;
    const expensesByCurrency = {};
    for (const e of expenses) {
      const amt = Number(e.amount || 0);
      const cur = normalizeCurrencyCode(e.currency) || "USD";
      if (Number.isFinite(amt) && amt >= 0) {
        expensesByCurrency[cur] = (expensesByCurrency[cur] || 0) + amt;
      }
    }
    const recentAuditLogs = auditRes.docs.sort((a, b) => String(b.createdAtIso || "").localeCompare(String(a.createdAtIso || ""))).slice(0, 15);
    const activeStaffCount = staffRes.docs.filter((s) => s.status === "active").length;
    res.json({
      generatedAtIso: new Date(nowMs).toISOString(),
      dataSources: {
        usersLoaded: usersRes.ok,
        businessesLoaded: bizRes.ok,
        ticketsLoaded: ticketsRes.ok,
        expensesLoaded: expensesRes.ok,
        campaignsLoaded: campaignsRes.ok
      },
      users: {
        total: users.length,
        active: activeUsers,
        suspended: suspendedUsers,
        newToday,
        newThisWeek,
        newThisMonth,
        dailyActive: dailyActiveUsers,
        weeklyActive: weeklyActiveUsers,
        monthlyActive: monthlyActiveUsers
      },
      businesses: {
        total: businesses.length,
        plansBreakdown,
        statusBreakdown,
        currencyDistribution,
        countryDistribution
      },
      support: {
        totalTickets: tickets.length,
        openTickets,
        resolvedTickets
      },
      companyFinance: {
        verifiedPlatformRevenue: null,
        revenueNote: "Connect a verified payment processor webhook to track settled subscription revenue automatically.",
        expensesByCurrency,
        expenseCount: expenses.length
      },
      marketing: {
        totalCampaigns: campaigns.length,
        activeCampaigns: campaigns.filter((c) => c.status === "active").length
      },
      staff: {
        activeInternalStaff: activeStaffCount
      },
      systemHealth: {
        firebaseProjectConfigured: Boolean(ctx.firestoreBase),
        geminiConfigured: Boolean(
          (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim()
        ),
        fxProviderConfigured: Boolean(
          (process.env.FX_RATE_PROVIDER_URL || "").trim() || true
        ),
        cloudinaryConfigured: Boolean(
          (process.env.CLOUDINARY_CLOUD_NAME || "").trim() && (process.env.CLOUDINARY_API_KEY || "").trim()
        ),
        whatsappTrackingConfigured: Boolean(
          (process.env.WHATSAPP_ACCESS_TOKEN || "").trim() && (process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim()
        )
      },
      recentAuditLogs
    });
  });
  app.get("/api/hq/staff", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.staff.read")) return;
    const listRes = await listCollectionDocs(
      ctx.firestoreBase,
      session.firestoreToken,
      "hq_staff_roles",
      150,
      ctx.decodeFirestoreFields
    );
    const staff = listRes.docs.sort(
      (a, b) => String(b.updatedAtIso || "").localeCompare(String(a.updatedAtIso || ""))
    );
    res.json({ staff });
  });
  app.post("/api/hq/staff", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.staff.manage")) return;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const targetUid = String(body.uid || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const displayName = String(body.displayName || "").trim().slice(0, 100);
    const roleRaw = body.role;
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(targetUid)) {
      res.status(400).json({ error: "Valid Firebase user UID is required." });
      return;
    }
    if (!email || !email.includes("@") || email.length > 160) {
      res.status(400).json({ error: "Valid staff email address is required." });
      return;
    }
    if (!isHqRole(roleRaw)) {
      res.status(400).json({ error: "Invalid NEXORA HQ internal role." });
      return;
    }
    if (!canAssignHqRole(session.role, roleRaw)) {
      res.status(403).json({
        error: "Your role does not have permission to assign this privilege level."
      });
      return;
    }
    const department = isHqDepartment(body.department) ? body.department : HQ_ROLE_DEFINITIONS[roleRaw].department;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const record = {
      uid: targetUid,
      email,
      displayName: displayName || email.split("@")[0],
      role: roleRaw,
      department,
      status: "active",
      assignedByUid: session.uid,
      assignedByEmail: session.email,
      assignedAtIso: nowIso,
      updatedAtIso: nowIso
    };
    const ok = await writeDoc(
      ctx.firestoreBase,
      session.firestoreToken,
      "hq_staff_roles",
      targetUid,
      record
    );
    if (!ok) {
      res.status(502).json({ error: "Failed to persist staff role in Firestore." });
      return;
    }
    await appendAuditLog(
      ctx,
      session,
      "staff_role_assigned",
      `Assigned ${roleRaw} role (${department}) to ${email}`,
      targetUid,
      email,
      { role: roleRaw, department }
    );
    res.status(201).json({ staff: record });
  });
  app.delete("/api/hq/staff/:uid", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.staff.manage")) return;
    const targetUid = String(req.params.uid || "").trim();
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(targetUid)) {
      res.status(400).json({ error: "Invalid staff UID." });
      return;
    }
    const existing = await getDocById(
      ctx.firestoreBase,
      session.firestoreToken,
      "hq_staff_roles",
      targetUid,
      ctx.decodeFirestoreFields
    );
    if (!existing) {
      res.status(404).json({ error: "Staff record not found." });
      return;
    }
    const targetRole = isHqRole(existing.role) ? existing.role : "customer_support_agent";
    const check = canRevokeHqRole(session.uid, targetUid, session.role, targetRole);
    if (!check.allowed) {
      res.status(403).json({ error: check.reason || "Cannot revoke this role." });
      return;
    }
    const updated = {
      ...existing,
      status: "revoked",
      updatedAtIso: (/* @__PURE__ */ new Date()).toISOString()
    };
    const ok = await writeDoc(
      ctx.firestoreBase,
      session.firestoreToken,
      "hq_staff_roles",
      targetUid,
      updated
    );
    if (!ok) {
      res.status(502).json({ error: "Failed to revoke staff role." });
      return;
    }
    await appendAuditLog(
      ctx,
      session,
      "staff_role_revoked",
      `Revoked ${targetRole} access for ${String(existing.email || targetUid)}`,
      targetUid,
      String(existing.email || targetUid),
      { previousRole: targetRole }
    );
    res.json({ ok: true, uid: targetUid, status: "revoked" });
  });
  app.get("/api/hq/finance/summary", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.finance.read")) return;
    const [expensesRes, bizRes] = await Promise.all([
      listCollectionDocs(ctx.firestoreBase, session.firestoreToken, "hq_expenses", 300, ctx.decodeFirestoreFields),
      listCollectionDocs(ctx.firestoreBase, session.firestoreToken, "businesses", 300, ctx.decodeFirestoreFields)
    ]);
    const expenses = expensesRes.docs.sort(
      (a, b) => String(b.expenseDate || b.createdAtIso || "").localeCompare(String(a.expenseDate || a.createdAtIso || ""))
    );
    const expensesByCurrency = {};
    for (const e of expenses) {
      const cur = normalizeCurrencyCode(e.currency) || "USD";
      const amt = Number(e.amount || 0);
      if (Number.isFinite(amt) && amt >= 0) {
        expensesByCurrency[cur] = (expensesByCurrency[cur] || 0) + amt;
      }
    }
    const planCounts = {
      free: 0,
      starter: 0,
      professional: 0,
      enterprise: 0
    };
    for (const b of bizRes.docs) {
      const plan = typeof b.subscriptionPlan === "string" ? b.subscriptionPlan : "free";
      planCounts[plan] = (planCounts[plan] || 0) + 1;
    }
    res.json({
      expenses,
      expensesByCurrency,
      planCounts,
      subscriptionPaymentsConnected: false,
      revenueNote: "Company subscription revenue is separated from customer business sales. No live payment gateway settlement feed is connected yet."
    });
  });
  app.post("/api/hq/finance/expenses", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.finance.manage")) return;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const title = String(body.title || "").trim().slice(0, 140);
    const amount = Number(body.amount);
    const currency = normalizeCurrencyCode(body.currency);
    const category = String(body.category || "operations");
    const validCategories = ["infrastructure", "payroll", "marketing", "operations", "legal", "software", "other"];
    if (!title || title.length < 2) {
      res.status(400).json({ error: "Expense title is required." });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e12) {
      res.status(400).json({ error: "Expense amount must be a positive number." });
      return;
    }
    if (!currency) {
      res.status(400).json({ error: "Valid 3-letter ISO currency code is required." });
      return;
    }
    const id = genId("hqexp");
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const record = {
      id,
      title,
      category: validCategories.includes(category) ? category : "other",
      amount,
      currency,
      expenseDate: String(body.expenseDate || nowIso.slice(0, 10)).slice(0, 10),
      vendor: String(body.vendor || "").trim().slice(0, 120),
      notes: String(body.notes || "").trim().slice(0, 400),
      recordedByUid: session.uid,
      createdAtIso: nowIso
    };
    const ok = await writeDoc(ctx.firestoreBase, session.firestoreToken, "hq_expenses", id, record);
    if (!ok) {
      res.status(502).json({ error: "Failed to save company expense." });
      return;
    }
    await appendAuditLog(
      ctx,
      session,
      "hq_expense_recorded",
      `Recorded company expense: ${title} (${currency} ${amount})`,
      id,
      title,
      { amount, currency, category: record.category }
    );
    res.status(201).json({ expense: record });
  });
  app.get("/api/hq/support/tickets", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.support.read")) return;
    const listRes = await listCollectionDocs(
      ctx.firestoreBase,
      session.firestoreToken,
      "hq_support_tickets",
      150,
      ctx.decodeFirestoreFields
    );
    const tickets = listRes.docs.sort(
      (a, b) => String(b.updatedAtIso || "").localeCompare(String(a.updatedAtIso || ""))
    );
    res.json({ tickets });
  });
  app.post("/api/hq/support/tickets", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.support.manage")) return;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const subject = String(body.subject || "").trim().slice(0, 160);
    if (!subject) {
      res.status(400).json({ error: "Ticket subject is required." });
      return;
    }
    const id = genId("hqtkt");
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const record = {
      id,
      subject,
      customerEmail: String(body.customerEmail || "").trim().slice(0, 160),
      businessName: String(body.businessName || "").trim().slice(0, 120),
      department: isHqDepartment(body.department) ? body.department : "customer_success",
      priority: ["low", "medium", "high", "urgent"].includes(String(body.priority)) ? String(body.priority) : "medium",
      status: ["open", "in_progress", "resolved", "closed"].includes(String(body.status)) ? String(body.status) : "open",
      notes: String(body.notes || "").trim().slice(0, 600),
      assignedToUid: session.uid,
      createdAtIso: nowIso,
      updatedAtIso: nowIso
    };
    const ok = await writeDoc(
      ctx.firestoreBase,
      session.firestoreToken,
      "hq_support_tickets",
      id,
      record
    );
    if (!ok) {
      res.status(502).json({ error: "Failed to create support ticket." });
      return;
    }
    await appendAuditLog(ctx, session, "support_ticket_updated", `Created ticket: ${subject}`, id, subject);
    res.status(201).json({ ticket: record });
  });
  app.patch("/api/hq/support/tickets/:id", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.support.manage")) return;
    const id = String(req.params.id || "").trim();
    const existing = await getDocById(
      ctx.firestoreBase,
      session.firestoreToken,
      "hq_support_tickets",
      id,
      ctx.decodeFirestoreFields
    );
    if (!existing) {
      res.status(404).json({ error: "Support ticket not found." });
      return;
    }
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const nextStatus = ["open", "in_progress", "resolved", "closed"].includes(String(body.status)) ? String(body.status) : String(existing.status || "open");
    const updated = {
      ...existing,
      status: nextStatus,
      notes: body.notes !== void 0 ? String(body.notes).trim().slice(0, 600) : existing.notes,
      updatedAtIso: (/* @__PURE__ */ new Date()).toISOString()
    };
    const ok = await writeDoc(
      ctx.firestoreBase,
      session.firestoreToken,
      "hq_support_tickets",
      id,
      updated
    );
    if (!ok) {
      res.status(502).json({ error: "Failed to update ticket." });
      return;
    }
    await appendAuditLog(
      ctx,
      session,
      "support_ticket_updated",
      `Updated ticket ${id} status to ${nextStatus}`,
      id,
      String(existing.subject || id)
    );
    res.json({ ticket: updated });
  });
  app.get("/api/hq/marketing/campaigns", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.marketing.read")) return;
    const listRes = await listCollectionDocs(
      ctx.firestoreBase,
      session.firestoreToken,
      "hq_campaigns",
      100,
      ctx.decodeFirestoreFields
    );
    res.json({
      campaigns: listRes.docs.sort(
        (a, b) => String(b.updatedAtIso || "").localeCompare(String(a.updatedAtIso || ""))
      )
    });
  });
  app.post("/api/hq/marketing/campaigns", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.marketing.manage")) return;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const name = String(body.name || "").trim().slice(0, 120);
    if (!name) {
      res.status(400).json({ error: "Campaign name is required." });
      return;
    }
    const budgetAmount = Number(body.budgetAmount || 0);
    const budgetCurrency = normalizeCurrencyCode(body.budgetCurrency) || "USD";
    const id = genId("hqcmp");
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const record = {
      id,
      name,
      channel: ["organic", "referral", "social", "partnership", "event", "paid"].includes(String(body.channel)) ? String(body.channel) : "organic",
      status: ["planned", "active", "paused", "completed"].includes(String(body.status)) ? String(body.status) : "planned",
      budgetAmount: Number.isFinite(budgetAmount) && budgetAmount >= 0 ? budgetAmount : 0,
      budgetCurrency,
      startDate: String(body.startDate || nowIso.slice(0, 10)).slice(0, 10),
      notes: String(body.notes || "").trim().slice(0, 400),
      createdAtIso: nowIso,
      updatedAtIso: nowIso
    };
    const ok = await writeDoc(ctx.firestoreBase, session.firestoreToken, "hq_campaigns", id, record);
    if (!ok) {
      res.status(502).json({ error: "Failed to save campaign." });
      return;
    }
    await appendAuditLog(ctx, session, "hq_campaign_updated", `Saved campaign: ${name}`, id, name);
    res.status(201).json({ campaign: record });
  });
  app.get("/api/hq/currency-config", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.currency.read")) return;
    const stored = await getDocById(
      ctx.firestoreBase,
      session.firestoreToken,
      "hq_fx_config",
      "platform_default",
      ctx.decodeFirestoreFields
    );
    res.json({
      defaultDisplayCurrency: normalizeCurrencyCode(stored?.defaultDisplayCurrency) || "TZS",
      enabledCurrencies: Array.isArray(stored?.enabledCurrencies) && stored.enabledCurrencies.length > 0 ? stored.enabledCurrencies : [...CORE_CURRENCY_CODES],
      providerConfigured: Boolean((process.env.FX_RATE_PROVIDER_URL || "").trim()),
      providerHost: (process.env.FX_RATE_PROVIDER_URL || "").trim() ? (() => {
        try {
          return new URL(String(process.env.FX_RATE_PROVIDER_URL)).hostname;
        } catch {
          return "custom";
        }
      })() : "open.er-api.com",
      apiKeyConfigured: Boolean((process.env.FX_RATE_API_KEY || "").trim()),
      updatedAtIso: String(stored?.updatedAtIso || ""),
      updatedByEmail: String(stored?.updatedByEmail || "")
    });
  });
  app.put("/api/hq/currency-config", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.currency.manage")) return;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const defaultDisplayCurrency = normalizeCurrencyCode(body.defaultDisplayCurrency) || "TZS";
    const rawList = Array.isArray(body.enabledCurrencies) ? body.enabledCurrencies : [...CORE_CURRENCY_CODES];
    const enabledCurrencies = Array.from(
      new Set(rawList.map((c) => normalizeCurrencyCode(c)).filter((c) => Boolean(c)))
    );
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const record = {
      id: "platform_default",
      defaultDisplayCurrency,
      enabledCurrencies: enabledCurrencies.length > 0 ? enabledCurrencies : [...CORE_CURRENCY_CODES],
      updatedAtIso: nowIso,
      updatedByUid: session.uid,
      updatedByEmail: session.email
    };
    const ok = await writeDoc(
      ctx.firestoreBase,
      session.firestoreToken,
      "hq_fx_config",
      "platform_default",
      record
    );
    if (!ok) {
      res.status(502).json({ error: "Failed to update FX configuration." });
      return;
    }
    await appendAuditLog(
      ctx,
      session,
      "fx_config_updated",
      `Updated platform default currency to ${defaultDisplayCurrency} (${record.enabledCurrencies.length} enabled)`,
      "platform_default",
      defaultDisplayCurrency
    );
    res.json({ config: record });
  });
  app.get("/api/hq/audit-logs", async (req, res) => {
    const authCheck = await verifyHqSession(ctx, req.headers.authorization);
    if (authCheck.ok === false) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { session } = authCheck;
    if (!requirePerm(res, session, "hq.audit.read")) return;
    const listRes = await listCollectionDocs(
      ctx.firestoreBase,
      session.firestoreToken,
      "hq_audit_logs",
      200,
      ctx.decodeFirestoreFields
    );
    const logs = listRes.docs.sort(
      (a, b) => String(b.createdAtIso || "").localeCompare(String(a.createdAtIso || ""))
    );
    res.json({ logs });
  });
}

// api/_app.ts
var DEFAULT_FIREBASE_CONFIG = {
  projectId: "nexora-max",
  apiKey: "AIzaSyBys3ZDl3l4dYpzhF0bBLAtsNn3S2hsPTE",
  firestoreDatabaseId: "ai-studio-68bedab8-3aba-4d9e-9578-e9742d015323"
};
function loadFirebaseConfig() {
  const candidates = [
    path.resolve(process.cwd(), "firebase-applet-config.json"),
    path.resolve(process.cwd(), "..", "firebase-applet-config.json")
  ];
  try {
    if (typeof import.meta !== "undefined" && import.meta.url) {
      const currentDir = path.dirname(fileURLToPath(import.meta.url));
      candidates.unshift(
        path.resolve(currentDir, "..", "firebase-applet-config.json"),
        path.resolve(currentDir, "firebase-applet-config.json")
      );
    }
  } catch {
  }
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        const parsed = JSON.parse(readFileSync(candidate, "utf8"));
        if (parsed.projectId && parsed.apiKey) {
          return {
            projectId: parsed.projectId,
            apiKey: parsed.apiKey,
            firestoreDatabaseId: parsed.firestoreDatabaseId || DEFAULT_FIREBASE_CONFIG.firestoreDatabaseId
          };
        }
      }
    } catch {
    }
  }
  return {
    projectId: process.env.FIREBASE_PROJECT_ID?.trim() || DEFAULT_FIREBASE_CONFIG.projectId,
    apiKey: process.env.FIREBASE_API_KEY?.trim() || DEFAULT_FIREBASE_CONFIG.apiKey,
    firestoreDatabaseId: process.env.FIREBASE_FIRESTORE_DATABASE_ID?.trim() || DEFAULT_FIREBASE_CONFIG.firestoreDatabaseId
  };
}
var firebaseConfig = loadFirebaseConfig();
var OWNER_ADMIN_EMAIL = "nexora.apphp@gmail.com";
var LANGUAGE_NAMES = {
  en: "English",
  sw: "Kiswahili (Swahili)",
  fr: "French (Fran\xE7ais)",
  ar: "Arabic (\u0627\u0644\u0639\u0631\u0628\u064A\u0629)",
  es: "Spanish (Espa\xF1ol)",
  pt: "Portuguese (Portugu\xEAs)",
  de: "German (Deutsch)",
  zh: "Simplified Chinese (\u4E2D\u6587)",
  ja: "Japanese (\u65E5\u672C\u8A9E)",
  hi: "Hindi (\u0939\u093F\u0928\u094D\u0926\u0940)",
  it: "Italian (Italiano)",
  ru: "Russian (\u0420\u0443\u0441\u0441\u043A\u0438\u0439)",
  tr: "Turkish (T\xFCrk\xE7e)",
  id: "Indonesian (Bahasa Indonesia)",
  ko: "Korean (\uD55C\uAD6D\uC5B4)"
};
var PLACEHOLDER_GEMINI_KEYS = /* @__PURE__ */ new Set([
  "MY_GEMINI_API_KEY",
  "MY_VITE_GEMINI_API_KEY",
  "YOUR_GEMINI_API_KEY",
  "YOUR_API_KEY",
  "YOUR_API_KEY_HERE",
  "REPLACE_ME",
  "<GEMINI_API_KEY>",
  "GEMINI_API_KEY"
]);
function isPlaceholderGeminiKey(raw) {
  const cleaned = (raw || "").trim().replace(/^['"]|['"]$/g, "");
  if (!cleaned) return false;
  return PLACEHOLDER_GEMINI_KEYS.has(cleaned.toUpperCase());
}
function getResolvedGeminiApiKeys() {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
    process.env.GOOGLE_GEMINI_API_KEY,
    process.env.GEMINI_KEY,
    process.env.GOOGLE_AI_API_KEY
  ];
  const uniqueKeys = [];
  for (const candidate of candidates) {
    const cleaned = (candidate || "").trim().replace(/^['"]|['"]$/g, "");
    if (!cleaned || isPlaceholderGeminiKey(cleaned) || uniqueKeys.includes(cleaned)) {
      continue;
    }
    uniqueKeys.push(cleaned);
  }
  return uniqueKeys;
}
function getResolvedGeminiApiKey() {
  return getResolvedGeminiApiKeys()[0] || null;
}
function resolveVertexOverrideFlag() {
  const raw = process.env.GOOGLE_GENAI_USE_VERTEXAI?.trim().toLowerCase();
  if (raw === "true") return true;
  if (raw === "false") return false;
  return null;
}
function buildGeminiClientForKey(apiKey, mode = "developer") {
  const useVertex = mode === "vertex";
  return new GoogleGenAI({
    apiKey,
    vertexai: useVertex,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
function parseGeminiUpstreamError(error, fallbackMessage) {
  const errObj = error;
  const errName = typeof errObj?.name === "string" ? errObj.name : "";
  const causeMsg = typeof errObj?.cause?.message === "string" ? errObj.cause.message : "";
  const causeCode = typeof errObj?.cause?.code === "string" ? errObj.cause.code : "";
  const rawMessage = [
    typeof errObj?.message === "string" ? errObj.message : fallbackMessage,
    causeMsg,
    causeCode
  ].filter(Boolean).join(" ");
  let parsedBody = null;
  const jsonStart = rawMessage.indexOf("{");
  if (jsonStart !== -1) {
    try {
      parsedBody = JSON.parse(rawMessage.slice(jsonStart));
    } catch {
      parsedBody = null;
    }
  }
  const inner = parsedBody?.error;
  const details = Array.isArray(inner?.details) ? inner.details : Array.isArray(errObj?.errorDetails) ? errObj.errorDetails : [];
  const errorInfo = details.find(
    (d) => d && typeof d === "object" && ("reason" in d || String(d["@type"] || "").includes("ErrorInfo"))
  );
  const errorCode = typeof inner?.code === "number" ? inner.code : typeof errObj?.status === "number" ? errObj.status : typeof errObj?.statusCode === "number" ? errObj.statusCode : null;
  const errorStatus = typeof inner?.status === "string" ? inner.status : "";
  const reason = typeof errorInfo?.reason === "string" ? errorInfo.reason : "";
  const service = typeof errorInfo?.metadata?.service === "string" ? errorInfo.metadata.service : "";
  const method = typeof errorInfo?.metadata?.method === "string" ? errorInfo.metadata.method : "";
  const cleanMessage = (typeof inner?.message === "string" ? inner.message : rawMessage).replace(/(AIza|AQ\.)[A-Za-z0-9._-]+/g, "[REDACTED_KEY]").slice(0, 320);
  let httpStatus = typeof errObj?.status === "number" && errObj.status >= 400 && errObj.status < 600 ? errObj.status : typeof errObj?.statusCode === "number" && errObj.statusCode >= 400 && errObj.statusCode < 600 ? errObj.statusCode : typeof errorCode === "number" && errorCode >= 400 && errorCode < 600 ? errorCode : 500;
  const isUpstreamInternal = errorStatus === "INTERNAL" || errorStatus === "UNKNOWN" || inner?.code === 500 || /internal error encountered|bad gateway/i.test(rawMessage);
  if (httpStatus === 500) {
    if (errorStatus === "UNAUTHENTICATED" || reason === "ACCESS_TOKEN_TYPE_UNSUPPORTED") {
      httpStatus = 401;
    } else if (errorStatus === "PERMISSION_DENIED" || reason === "SERVICE_DISABLED") {
      httpStatus = 403;
    } else if (errorStatus === "RESOURCE_EXHAUSTED" || rawMessage.includes("RESOURCE_EXHAUSTED")) {
      httpStatus = 429;
    } else if (errName === "AbortError" || errorStatus === "DEADLINE_EXCEEDED" || /timeout|timed out|abort|deadline|und_err_connect_timeout|etimedout/i.test(rawMessage)) {
      httpStatus = 504;
    } else if (errorStatus === "UNAVAILABLE" || isUpstreamInternal || rawMessage.includes("UNAVAILABLE") || /high demand|service unavailable|overloaded|fetch failed|econnreset|econnrefused|enotfound|socket hang up|other side closed|empty response/i.test(
      rawMessage
    )) {
      httpStatus = 503;
    } else if (errorStatus === "NOT_FOUND" || rawMessage.includes("NOT_FOUND")) {
      httpStatus = 404;
    } else if (errorStatus === "INVALID_ARGUMENT" || reason === "API_KEY_INVALID" || rawMessage.includes("API_KEY_INVALID")) {
      httpStatus = 400;
    }
  }
  return {
    httpStatus,
    errorCode,
    errorStatus,
    reason,
    service,
    method,
    cleanMessage
  };
}
function isRetryableGeminiError(parsed) {
  return parsed.httpStatus === 503 || parsed.httpStatus === 502 || parsed.httpStatus === 504 || parsed.httpStatus === 408 || parsed.httpStatus === 429 || parsed.errorStatus === "UNAVAILABLE" || parsed.errorStatus === "INTERNAL" || parsed.errorStatus === "DEADLINE_EXCEEDED" || parsed.errorStatus === "RESOURCE_EXHAUSTED" || /high demand|internal error|temporarily|try again|econnreset|socket hang up|etimedout|fetch failed|timeout|timed out|aborted|empty response/i.test(
    parsed.cleanMessage
  );
}
function extractGeminiResponseText(response) {
  const direct = (response.text || "").trim();
  if (direct) return direct;
  const parts = response.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts.filter((p) => p && !p.thought && typeof p.text === "string").map((p) => p.text).join("").trim();
}
function stripMarkdownForChat(raw) {
  if (!raw) return "";
  let text = String(raw).replace(/\r\n/g, "\n");
  text = text.replace(
    /```[a-zA-Z0-9_-]*\n([\s\S]*?)```/g,
    (_m, inner) => inner.trim()
  );
  text = text.replace(/```/g, "");
  text = text.replace(/`([^`\n]+)`/g, "$1");
  text = text.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (_m, label, url) => label.includes(url) ? label : `${label} (${url})`
  );
  text = text.replace(/\*\*([^*\n]+?)\*\*/g, "$1");
  text = text.replace(/__([^_\n]+?)__/g, "$1");
  text = text.replace(/~~([^~\n]+?)~~/g, "$1");
  text = text.replace(/(^|[\s(>])\*([^*\n]+?)\*(?=[\s.,!?;:)<]|$)/gm, "$1$2");
  text = text.replace(/(^|[\s(>])_([^_\n]+?)_(?=[\s.,!?;:)<]|$)/gm, "$1$2");
  text = text.replace(
    /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu,
    ""
  );
  const cleanedLines = [];
  for (const rawLine of text.split("\n")) {
    let line = rawLine;
    if (/^\s*([-*_]\s*){3,}$/.test(line)) continue;
    if (/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line)) continue;
    line = line.replace(/^\s{0,3}#{1,6}\s+/, "");
    line = line.replace(/^\s*>\s?/, "");
    line = line.replace(/^\s*(?:[-*•●▪▸►]|\u2022)\s+/, "");
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const cells = line.split("|").map((c) => c.trim()).filter((c) => c.length > 0);
      if (cells.length === 0) continue;
      line = cells.join(": ").replace(/: ([^:]+): /g, ", $1: ");
      if (cells.length > 2) {
        line = cells.join(" \u2014 ");
      }
    }
    line = line.replace(/[ \t]{2,}/g, " ").trimEnd();
    cleanedLines.push(line);
  }
  return cleanedLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
async function generateWithTimeout(client, params, timeoutMs) {
  const controller = new AbortController();
  const existingSignal = params.config?.abortSignal;
  const onParentAbort = () => controller.abort();
  if (existingSignal) {
    if (existingSignal.aborted) controller.abort();
    else existingSignal.addEventListener("abort", onParentAbort, { once: true });
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Gemini request timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  try {
    return await client.models.generateContent({
      ...params,
      config: {
        ...params.config || {},
        abortSignal: controller.signal
      }
    });
  } catch (err) {
    if (timedOut) {
      const timeoutErr = new Error(`Gemini request timed out after ${timeoutMs}ms`);
      timeoutErr.name = "AbortError";
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (existingSignal) {
      existingSignal.removeEventListener("abort", onParentAbort);
    }
  }
}
async function runGeminiGenerateContent(params, opts) {
  const keys = getResolvedGeminiApiKeys();
  if (keys.length === 0) {
    throw new Error("No Gemini API key configured.");
  }
  const defaultAttemptTimeout = params.model === "gemini-4-hydrogen" ? 12e3 : 10500;
  const perAttemptTimeoutMs = Math.max(3500, opts?.timeoutMs ?? defaultAttemptTimeout);
  const totalBudgetMs = Math.max(perAttemptTimeoutMs, opts?.totalBudgetMs ?? 23e3);
  const maxAttempts = Math.max(1, Math.min(2, opts?.maxAttempts ?? 2));
  const clientFactory = opts?.clientFactory ?? buildGeminiClientForKey;
  const startedAt = Date.now();
  const vertexOverride = resolveVertexOverrideFlag();
  const primaryMode = vertexOverride === true ? "vertex" : "developer";
  const fallbackMode = primaryMode === "vertex" ? "developer" : "vertex";
  let firstAuthOrConfigError = null;
  let lastError = null;
  const tryFastLiteFallback = async (client, remainingMs) => {
    if (params.model !== "gemini-4-hydrogen" || remainingMs < 3500) {
      return null;
    }
    const fallbackConfig = params.config ? { ...params.config } : void 0;
    if (fallbackConfig && "thinkingConfig" in fallbackConfig) {
      delete fallbackConfig.thinkingConfig;
    }
    try {
      const fbResponse = await generateWithTimeout(
        client,
        {
          ...params,
          model: "gemini-3.5-flash-lite",
          ...fallbackConfig ? { config: fallbackConfig } : {}
        },
        Math.min(11500, remainingMs)
      );
      const fbExtracted = extractGeminiResponseText(
        fbResponse
      );
      if (fbExtracted) {
        return {
          ...fbResponse,
          text: fbExtracted,
          modelVersion: "gemini-3.5-flash-lite"
        };
      }
      lastError = new Error("Gemini fallback model returned an empty response.");
    } catch (fbErr) {
      lastError = fbErr;
    }
    return null;
  };
  for (const apiKey of keys) {
    const primaryClient = clientFactory(apiKey, primaryMode);
    let triedFastModelFallback = false;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const remainingMs = totalBudgetMs - (Date.now() - startedAt);
      if (remainingMs < 3e3) break;
      const attemptTimeout = Math.min(perAttemptTimeoutMs, remainingMs);
      try {
        const response = await generateWithTimeout(primaryClient, params, attemptTimeout);
        const extracted = extractGeminiResponseText(
          response
        );
        if (extracted) {
          return {
            ...response,
            text: extracted,
            modelVersion: params.model
          };
        }
        lastError = new Error("Gemini returned an empty response.");
        const remainingAfterEmpty = totalBudgetMs - (Date.now() - startedAt);
        if (!triedFastModelFallback) {
          triedFastModelFallback = true;
          const fb = await tryFastLiteFallback(primaryClient, remainingAfterEmpty);
          if (fb) return fb;
        }
        const remainingAfterFb = totalBudgetMs - (Date.now() - startedAt);
        if (attempt < maxAttempts && remainingAfterFb >= 4e3) {
          await new Promise((resolve) => setTimeout(resolve, 300));
          continue;
        }
        break;
      } catch (err) {
        lastError = err;
        const parsed = parseGeminiUpstreamError(err, "Gemini generation failed");
        const shouldTryFallbackEndpoint = attempt === 1 && vertexOverride === null && (parsed.reason === "ACCESS_TOKEN_TYPE_UNSUPPORTED" || parsed.reason === "SERVICE_DISABLED" || parsed.httpStatus === 401 || parsed.httpStatus === 403);
        if (shouldTryFallbackEndpoint) {
          try {
            const alternateClient = clientFactory(apiKey, fallbackMode);
            const altResponse = await generateWithTimeout(alternateClient, params, attemptTimeout);
            const altExtracted = extractGeminiResponseText(
              altResponse
            );
            if (altExtracted) {
              return {
                ...altResponse,
                text: altExtracted,
                modelVersion: params.model
              };
            }
          } catch (altErr) {
            const altParsed = parseGeminiUpstreamError(altErr, "");
            if (altParsed.reason !== "SERVICE_DISABLED") {
              lastError = altErr;
            }
          }
          break;
        }
        const shouldTriggerFastFallback = params.model === "gemini-4-hydrogen" && !triedFastModelFallback && (isRetryableGeminiError(parsed) || parsed.httpStatus === 404);
        if (shouldTriggerFastFallback) {
          triedFastModelFallback = true;
          const remainingAfterErr = totalBudgetMs - (Date.now() - startedAt);
          const fb = await tryFastLiteFallback(primaryClient, remainingAfterErr);
          if (fb) {
            return fb;
          }
        }
        const remainingAfterFallback = totalBudgetMs - (Date.now() - startedAt);
        if (attempt < maxAttempts && remainingAfterFallback >= 4e3 && isRetryableGeminiError(parsed)) {
          const baseDelay = parsed.httpStatus === 504 || parsed.httpStatus === 408 ? 200 : 400;
          const delayMs = baseDelay * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 150);
          if (remainingAfterFallback - delayMs >= 3500) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            continue;
          }
        }
        if (!firstAuthOrConfigError) {
          firstAuthOrConfigError = lastError;
        }
        break;
      }
    }
  }
  const finalError = firstAuthOrConfigError || lastError;
  throw finalError instanceof Error ? finalError : new Error("Unable to complete AI generation.");
}
async function runGeminiGenerateContentStream(params, opts) {
  const keys = getResolvedGeminiApiKeys();
  if (keys.length === 0) {
    throw new Error("No Gemini API key configured.");
  }
  const totalBudgetMs = Math.max(5e3, opts?.totalBudgetMs ?? 23e3);
  const firstChunkTimeoutMs = Math.max(4e3, Math.min(13e3, opts?.firstChunkTimeoutMs ?? 12e3));
  const clientFactory = opts?.clientFactory ?? buildGeminiClientForKey;
  const startedAt = Date.now();
  const vertexOverride = resolveVertexOverrideFlag();
  const primaryMode = vertexOverride === true ? "vertex" : "developer";
  const fallbackMode = primaryMode === "vertex" ? "developer" : "vertex";
  const streamSingleAttempt = async (client, reqParams, timeoutMs) => {
    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    if (opts?.abortSignal) {
      if (opts.abortSignal.aborted) {
        const abortErr = new Error("Client disconnected.");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      opts.abortSignal.addEventListener("abort", onParentAbort, { once: true });
    }
    let timedOut = false;
    const deadlineTimer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`Gemini stream timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    let firstChunkTimer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`Gemini first token timed out after ${firstChunkTimeoutMs}ms`));
    }, Math.min(firstChunkTimeoutMs, timeoutMs));
    let accumulated = "";
    try {
      const streamResult = await client.models.generateContentStream({
        ...reqParams,
        config: {
          ...reqParams.config || {},
          abortSignal: controller.signal
        }
      });
      for await (const chunk of streamResult) {
        if (firstChunkTimer) {
          clearTimeout(firstChunkTimer);
          firstChunkTimer = null;
        }
        const chunkText = extractGeminiResponseText(
          chunk
        );
        if (chunkText) {
          accumulated += chunkText;
          opts?.onChunk(chunkText);
        }
      }
      return {
        text: accumulated.trim(),
        modelVersion: reqParams.model
      };
    } catch (err) {
      if (accumulated.trim().length > 0 && !opts?.abortSignal?.aborted) {
        return {
          text: accumulated.trim(),
          modelVersion: reqParams.model
        };
      }
      if (timedOut) {
        const timeoutErr = new Error(`Gemini request timed out after ${timeoutMs}ms`);
        timeoutErr.name = "AbortError";
        throw timeoutErr;
      }
      throw err;
    } finally {
      clearTimeout(deadlineTimer);
      if (firstChunkTimer) clearTimeout(firstChunkTimer);
      if (opts?.abortSignal) {
        opts.abortSignal.removeEventListener("abort", onParentAbort);
      }
    }
  };
  let lastError = null;
  for (const apiKey of keys) {
    const primaryClient = clientFactory(apiKey, primaryMode);
    const remainingMs = totalBudgetMs - (Date.now() - startedAt);
    if (remainingMs < 3500) break;
    try {
      const res = await streamSingleAttempt(primaryClient, params, remainingMs);
      if (res.text) return res;
      lastError = new Error("Gemini returned an empty response.");
    } catch (err) {
      if (opts?.abortSignal?.aborted) throw err;
      lastError = err;
      const parsed = parseGeminiUpstreamError(err, "Gemini streaming failed");
      const shouldTryAltEndpoint = vertexOverride === null && (parsed.reason === "ACCESS_TOKEN_TYPE_UNSUPPORTED" || parsed.reason === "SERVICE_DISABLED" || parsed.httpStatus === 401 || parsed.httpStatus === 403);
      if (shouldTryAltEndpoint) {
        const altRemaining = totalBudgetMs - (Date.now() - startedAt);
        if (altRemaining >= 4e3) {
          try {
            const altClient = clientFactory(apiKey, fallbackMode);
            const altRes = await streamSingleAttempt(altClient, params, altRemaining);
            if (altRes.text) return altRes;
          } catch (altErr) {
            const altParsed = parseGeminiUpstreamError(altErr, "");
            if (altParsed.reason !== "SERVICE_DISABLED") {
              lastError = altErr;
            }
          }
        }
        break;
      }
      if (params.model === "gemini-4-hydrogen" && (isRetryableGeminiError(parsed) || parsed.httpStatus === 404)) {
        const fbRemaining = totalBudgetMs - (Date.now() - startedAt);
        if (fbRemaining >= 3500) {
          const fallbackConfig = params.config ? { ...params.config } : void 0;
          if (fallbackConfig && "thinkingConfig" in fallbackConfig) {
            delete fallbackConfig.thinkingConfig;
          }
          try {
            const fbRes = await streamSingleAttempt(
              primaryClient,
              {
                ...params,
                model: "gemini-3.5-flash-lite",
                ...fallbackConfig ? { config: fallbackConfig } : {}
              },
              fbRemaining
            );
            if (fbRes.text) return fbRes;
          } catch (fbErr) {
            lastError = fbErr;
          }
        }
      }
      break;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Unable to complete AI streaming generation.");
}
function parseGeminiJsonPayload(rawText) {
  const trimmed = rawText.trim();
  const withoutFences = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    return JSON.parse(withoutFences);
  } catch {
    const firstBrace = withoutFences.indexOf("{");
    const lastBrace = withoutFences.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(withoutFences.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("Gemini returned malformed JSON.");
  }
}
function formatGeminiErrorResponse(error, fallbackMessage) {
  const parsed = parseGeminiUpstreamError(error, fallbackMessage);
  let statusCode = parsed.httpStatus;
  let errorCode = "AI_SERVER_ERROR";
  let message = fallbackMessage;
  if (/no gemini api key configured/i.test(parsed.cleanMessage)) {
    statusCode = 503;
    errorCode = "AI_NOT_CONFIGURED";
    message = "AI service is not configured on the server.";
  } else if (statusCode === 429 || parsed.errorStatus === "RESOURCE_EXHAUSTED") {
    statusCode = 429;
    errorCode = "AI_RATE_LIMIT";
    message = "AI quota or rate limit reached (429 RESOURCE_EXHAUSTED). Please retry shortly.";
  } else if (statusCode === 408 || statusCode === 504 || /timeout|timed out|abort|deadline/i.test(parsed.cleanMessage)) {
    statusCode = 504;
    errorCode = "AI_TIMEOUT";
    message = "Request timed out while contacting the AI service. Please retry.";
  } else if (statusCode === 503 || parsed.errorStatus === "UNAVAILABLE") {
    statusCode = 503;
    errorCode = "AI_UNAVAILABLE";
    message = "The AI model is temporarily experiencing high demand. Please try again shortly.";
  } else if (statusCode === 400 && (parsed.reason === "API_KEY_INVALID" || parsed.cleanMessage.includes("API key"))) {
    errorCode = "AI_AUTH_INVALID";
    message = "Invalid Gemini API key rejected by provider (400 API_KEY_INVALID).";
  } else if (statusCode === 400) {
    errorCode = "AI_INVALID_REQUEST";
    message = "Invalid request sent to the AI service.";
  } else if (statusCode === 401 || parsed.errorStatus === "UNAUTHENTICATED") {
    statusCode = 401;
    errorCode = "AI_AUTH_INVALID";
    message = "AI provider authentication failed (401 UNAUTHENTICATED).";
  } else if (statusCode === 403 || parsed.errorStatus === "PERMISSION_DENIED") {
    statusCode = 403;
    errorCode = "AI_PERMISSION_DENIED";
    message = parsed.reason === "SERVICE_DISABLED" ? `AI provider permission denied (403 SERVICE_DISABLED on ${parsed.service || "Google AI service"}).` : "AI provider permission denied (403 PERMISSION_DENIED).";
  } else if (statusCode === 404 || parsed.errorStatus === "NOT_FOUND") {
    statusCode = 404;
    errorCode = "AI_MODEL_NOT_FOUND";
    message = "Configured AI model or endpoint was not found (404 NOT_FOUND).";
  } else if (statusCode === 502) {
    errorCode = "AI_UNAVAILABLE";
    message = "AI provider returned an incomplete response. Please try again.";
  }
  console.error(
    `Gemini API failure (${statusCode}/${errorCode}${parsed.errorStatus ? ` ${parsed.errorStatus}` : ""}${parsed.reason ? `/${parsed.reason}` : ""}${parsed.service ? ` @ ${parsed.service}` : ""}):`,
    parsed.cleanMessage
  );
  return {
    statusCode,
    errorCode,
    message,
    ...parsed.errorStatus ? { errorStatus: parsed.errorStatus } : {},
    ...parsed.reason ? { errorReason: parsed.reason } : {},
    ...parsed.service ? { errorService: parsed.service } : {}
  };
}
function decodeJwtClaims(token) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const payload = Buffer.from(parts[1], "base64url").toString("utf8");
    return JSON.parse(payload);
  } catch {
    return null;
  }
}
var VERIFY_TOKEN_CACHE_TTL_MS = 15e3;
var VERIFY_TOKEN_CACHE_MAX = 200;
var verifiedTokenCache = /* @__PURE__ */ new Map();
async function verifyFirebaseIdToken(token) {
  const claims = decodeJwtClaims(token);
  if (!claims?.sub || claims.aud !== firebaseConfig.projectId) {
    return null;
  }
  const nowMs = Date.now();
  const claimExpMs = typeof claims.exp === "number" ? claims.exp * 1e3 : nowMs + VERIFY_TOKEN_CACHE_TTL_MS;
  if (claimExpMs <= nowMs) {
    return null;
  }
  const cacheKey = crypto7.createHash("sha256").update(token).digest("hex").slice(0, 32);
  const cached = verifiedTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.account;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: token }),
        signal: controller.signal
      }
    );
    if (!res.ok) {
      console.warn(`[NEXORA Auth] Identity lookup returned HTTP ${res.status}`);
      return null;
    }
    const data = await res.json();
    const account = data.users?.[0];
    if (!account?.localId) return null;
    const normalized = {
      uid: account.localId,
      email: (account.email || "").trim().toLowerCase(),
      emailVerified: Boolean(account.emailVerified),
      disabled: Boolean(account.disabled),
      lastLoginAt: account.lastLoginAt,
      createdAt: account.createdAt
    };
    if (normalized.emailVerified && !normalized.disabled) {
      if (verifiedTokenCache.size >= VERIFY_TOKEN_CACHE_MAX) {
        const oldestKey = verifiedTokenCache.keys().next().value;
        if (oldestKey) verifiedTokenCache.delete(oldestKey);
      }
      verifiedTokenCache.set(cacheKey, {
        expiresAtMs: Math.min(nowMs + VERIFY_TOKEN_CACHE_TTL_MS, claimExpMs - 1e3),
        account: normalized
      });
    }
    return normalized;
  } catch (err) {
    console.warn("[NEXORA Auth] Identity lookup failed:", err instanceof Error ? err.message : "unknown error");
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function verifyAdminAccount(authHeader) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return { ok: false, status: 401, error: "Authentication required to access admin endpoints." };
  }
  const token = authHeader.slice(7).trim();
  const account = await verifyFirebaseIdToken(token);
  if (!account) {
    return { ok: false, status: 401, error: "Invalid or expired authentication token." };
  }
  if (account.disabled) {
    return { ok: false, status: 403, error: "Account has been disabled." };
  }
  if (!account.emailVerified) {
    return { ok: false, status: 403, error: "Verified email address required for administrator access." };
  }
  if (account.email === OWNER_ADMIN_EMAIL) {
    return { ok: true, token, account };
  }
  try {
    const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
    const adminDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId
    )}/databases/${dbId}/documents/admins/${encodeURIComponent(account.uid)}`;
    const adminRes = await fetch(adminDocUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` }
    });
    if (adminRes.ok) {
      return { ok: true, token, account };
    }
  } catch {
  }
  return { ok: false, status: 403, error: "Forbidden: Authorized NEXORA MAX administrator access only." };
}
async function verifyBusinessMemberPermission(firestoreBase, token, uid, businessId, requiredPerm, fetchImpl = fetch) {
  if (requiredPerm === "logistics" && businessId === `transporter_${uid}`) {
    return { ok: true, ownerId: uid, isOwner: true };
  }
  const fetchWithAuthTimeout = async (url, init) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      return await fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
  let bizRes;
  try {
    bizRes = await fetchWithAuthTimeout(
      `${firestoreBase}/documents/businesses/${encodeURIComponent(businessId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` }
      }
    );
  } catch (err) {
    console.warn(
      `[NEXORA Access] Business doc check failed for ${businessId}:`,
      err instanceof Error ? err.message : "network error"
    );
    return { ok: false, status: 503, error: "Unable to verify business access in Firebase right now." };
  }
  if (bizRes.status === 404) {
    return { ok: false, status: 404, error: "Business workspace not found." };
  }
  if (bizRes.status === 401 || bizRes.status === 403) {
    return { ok: false, status: 403, error: "Forbidden: Business access denied." };
  }
  if (!bizRes.ok) {
    return { ok: false, status: 503, error: "Unable to verify business access in Firebase right now." };
  }
  const bizDocJson = await bizRes.json().catch(() => ({}));
  const ownerId = bizDocJson.fields?.ownerId?.stringValue;
  if (!ownerId) {
    return { ok: false, status: 403, error: "Forbidden: Business ownership record incomplete." };
  }
  const rawBizFields = bizDocJson.fields || null;
  if (ownerId === uid) {
    return { ok: true, ownerId, isOwner: true, rawBizFields };
  }
  const memberId = `${businessId}_${uid}`;
  let memberRes;
  try {
    memberRes = await fetchWithAuthTimeout(
      `${firestoreBase}/documents/business_members/${encodeURIComponent(memberId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` }
      }
    );
  } catch (err) {
    console.warn(
      `[NEXORA Access] Member doc check failed for ${memberId}:`,
      err instanceof Error ? err.message : "network error"
    );
    return { ok: false, status: 503, error: "Unable to verify business membership in Firebase right now." };
  }
  if (!memberRes.ok) {
    return { ok: false, status: 403, error: "Forbidden: Business access denied." };
  }
  const memberDoc = await memberRes.json().catch(() => ({}));
  const fields = memberDoc.fields;
  const status = fields?.status?.stringValue;
  const memberBusinessId = fields?.businessId?.stringValue;
  const memberUid = fields?.memberUid?.stringValue;
  if (status !== "active" || memberBusinessId && memberBusinessId !== businessId || memberUid && memberUid !== uid) {
    return { ok: false, status: 403, error: "Forbidden: Active business membership required." };
  }
  if (requiredPerm) {
    const permFields = fields?.permissions?.mapValue?.fields || {};
    if (permFields[requiredPerm]?.booleanValue !== true) {
      return { ok: false, status: 403, error: `Forbidden: Missing ${requiredPerm} permission.` };
    }
  }
  return { ok: true, ownerId, isOwner: false, rawBizFields };
}
var SERVER_TRACKING_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
function generateServerTrackingCandidate(year, length = 6) {
  let suffix = "";
  for (let i = 0; i < length; i += 1) {
    suffix += SERVER_TRACKING_ALPHABET[crypto7.randomInt(0, SERVER_TRACKING_ALPHABET.length)];
  }
  return `NXR-${year}-${suffix}`;
}
function createApiApp(options) {
  const app = express();
  app.disable("x-powered-by");
  app.use(securityHeadersMiddleware);
  app.use("/api/ai/scan-inventory", express.json({ limit: "5mb" }));
  app.use(
    express.json({
      limit: "2mb",
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      }
    })
  );
  const generalApiLimiter = new SlidingWindowRateLimiter({
    windowMs: 6e4,
    maxRequests: options?.rateLimits?.generalMaxPerMin ?? 240,
    prefix: "api-general"
  });
  const aiRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 6e4,
    maxRequests: options?.rateLimits?.aiMaxPerMin ?? 30,
    prefix: "api-ai"
  });
  const sensitiveRateLimiter = new SlidingWindowRateLimiter({
    windowMs: 6e4,
    maxRequests: options?.rateLimits?.sensitiveMaxPerMin ?? 40,
    prefix: "api-sensitive"
  });
  const idempotencyGuard = new IdempotencyGuard(6e4);
  const recentIssuedTrackingCodes = /* @__PURE__ */ new Map();
  app.use("/api", generalApiLimiter.middleware());
  app.use("/api/ai", aiRateLimiter.middleware());
  app.use("/api/admin", sensitiveRateLimiter.middleware());
  app.use("/api/security", sensitiveRateLimiter.middleware());
  app.use("/api/notifications", sensitiveRateLimiter.middleware());
  app.use("/api/alerts/advise", aiRateLimiter.middleware());
  app.use("/api/weekly-reports/analyze", aiRateLimiter.middleware());
  app.use("/api/alerts/cron", sensitiveRateLimiter.middleware());
  app.use("/api/logistics", sensitiveRateLimiter.middleware());
  app.use("/api/messaging", sensitiveRateLimiter.middleware());
  app.use("/api/whatsapp/send-tracking", sensitiveRateLimiter.middleware());
  app.use("/api/whatsapp/notify-milestone", sensitiveRateLimiter.middleware());
  app.use("/api/whatsapp/test-connectivity", sensitiveRateLimiter.middleware());
  app.use("/api/whatsapp/opt-out", sensitiveRateLimiter.middleware());
  const resolveServerRoutingConfig = () => {
    const rawType = (process.env.ROUTING_PROVIDER_TYPE || process.env.VITE_ROUTING_PROVIDER_TYPE || "").trim().replace(/^["']|["']$/g, "").toLowerCase();
    const baseUrl = sanitizeServerRoutingUrl(
      process.env.ROUTING_PROVIDER_URL || process.env.VITE_ROUTING_PROVIDER_URL
    );
    const apiKey = process.env.ROUTING_API_KEY?.trim().replace(/^["']|["']$/g, "") || void 0;
    if (!baseUrl) {
      return { enabled: false, providerType: "none", baseUrl: "" };
    }
    const providerType = rawType === "osrm" || rawType === "openrouteservice" || rawType === "custom_geojson" ? rawType : "osrm";
    if (providerType === "openrouteservice" && !apiKey) {
      return { enabled: false, providerType: "none", baseUrl: "" };
    }
    return {
      enabled: true,
      providerType,
      baseUrl,
      ...apiKey ? { apiKey } : {}
    };
  };
  const operationalMetrics = {
    startedAtIso: (/* @__PURE__ */ new Date()).toISOString(),
    totalRequests: 0,
    totalErrors: 0,
    aiRequests: 0,
    aiErrors: 0,
    dbQueryFailures: 0,
    latencySumMs: 0,
    recentEvents: [],
    record(pathStr, status, elapsedMs) {
      this.totalRequests += 1;
      this.latencySumMs += Math.max(0, elapsedMs);
      const isAi = pathStr.startsWith("/api/ai") || pathStr.startsWith("/api/alerts/advise");
      if (isAi) this.aiRequests += 1;
      if (status >= 400) {
        this.totalErrors += 1;
        if (isAi) this.aiErrors += 1;
        this.recentEvents.push({ stage: pathStr.slice(0, 64), status, atIso: (/* @__PURE__ */ new Date()).toISOString() });
        if (this.recentEvents.length > 10) this.recentEvents.shift();
      }
    }
  };
  app.use("/api", (req, res, next) => {
    const startMs = Date.now();
    res.on("finish", () => {
      operationalMetrics.record(req.originalUrl || req.path, res.statusCode, Date.now() - startMs);
    });
    next();
  });
  app.get("/api/health", (_req, res) => {
    const resolvedKey = getResolvedGeminiApiKey();
    const routingCfg = resolveServerRoutingConfig();
    const hasGeminiKeyEnv = Boolean(process.env.GEMINI_API_KEY?.trim());
    const hasGoogleApiKeyEnv = Boolean(process.env.GOOGLE_API_KEY?.trim());
    const aiPlaceholderDetected = isPlaceholderGeminiKey(process.env.GEMINI_API_KEY) || isPlaceholderGeminiKey(process.env.GOOGLE_API_KEY);
    const aiClientPrefixEnvPresent = Boolean(
      process.env.VITE_GEMINI_API_KEY?.trim() || process.env.NEXT_PUBLIC_GEMINI_API_KEY?.trim()
    );
    const hasEncryptionKey = Boolean(
      process.env.NEXORA_DATA_ENCRYPTION_KEY && process.env.NEXORA_DATA_ENCRYPTION_KEY.trim().length >= 16
    );
    const hostingEnvironment = process.env.VERCEL_ENV ? `vercel-${process.env.VERCEL_ENV}` : process.env.CLOUD_RUN_TIMEOUT_SECONDS ? "cloud-run-aistudio" : process.env.NODE_ENV || "development";
    res.json({
      status: "ok",
      service: "nexora-max-api",
      firebaseProjectId: firebaseConfig.projectId,
      firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || "(default)",
      aiConfigured: Boolean(resolvedKey),
      aiKeyEnvVar: hasGeminiKeyEnv && !isPlaceholderGeminiKey(process.env.GEMINI_API_KEY) ? "GEMINI_API_KEY" : hasGoogleApiKeyEnv && !isPlaceholderGeminiKey(process.env.GOOGLE_API_KEY) ? "GOOGLE_API_KEY" : resolvedKey ? "SECONDARY_SERVER_ENV" : "none",
      aiEndpointMode: resolveVertexOverrideFlag() === true ? "vertex" : "developer",
      aiModels: {
        primary: "gemini-4-hydrogen",
        fallback: "gemini-3.5-flash-lite"
      },
      aiPrimaryEnvSet: hasGeminiKeyEnv && !isPlaceholderGeminiKey(process.env.GEMINI_API_KEY),
      aiPlaceholderDetected,
      aiClientPrefixEnvPresent,
      aiKeyConflict: hasGeminiKeyEnv && !isPlaceholderGeminiKey(process.env.GEMINI_API_KEY) && hasGoogleApiKeyEnv && !isPlaceholderGeminiKey(process.env.GOOGLE_API_KEY),
      encryptionConfigured: hasEncryptionKey,
      cronConfigured: Boolean((process.env.CRON_SECRET || "").trim()),
      pushServerConfigured: Boolean(
        (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_APPLICATION_CREDENTIALS || "").trim()
      ),
      trackingAdaptersCount: SUPPORTED_GPS_ADAPTERS.length,
      satelliteProvidersCount: SATELLITE_DATA_PROVIDERS.length,
      hostingEnvironment,
      routingConfigured: routingCfg.enabled,
      supportedLanguages: Object.keys(LANGUAGE_NAMES),
      operationalTelemetry: {
        startedAtIso: operationalMetrics.startedAtIso,
        totalRequests: operationalMetrics.totalRequests,
        totalErrors: operationalMetrics.totalErrors,
        aiRequests: operationalMetrics.aiRequests,
        aiErrors: operationalMetrics.aiErrors,
        dbQueryFailures: operationalMetrics.dbQueryFailures,
        avgLatencyMs: operationalMetrics.totalRequests > 0 ? Math.round(operationalMetrics.latencySumMs / operationalMetrics.totalRequests) : 0
      },
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  app.post("/api/logistics/route", async (req, res) => {
    const parsed = logisticsRouteRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Provide between 2 and 10 valid GPS waypoints." });
      return;
    }
    const config = resolveServerRoutingConfig();
    if (!config.enabled) {
      res.json({ configured: false, route: null });
      return;
    }
    const extractGeoJsonLineCoordinates = (rawCoords) => {
      if (!Array.isArray(rawCoords)) return [];
      const points = [];
      for (const item of rawCoords) {
        if (!Array.isArray(item) || item.length < 2) continue;
        const lng = Number(item[0]);
        const lat = Number(item[1]);
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          points.push({ lat, lng });
        }
      }
      return points;
    };
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8e3);
    const cleanPoints = parsed.data.waypoints;
    try {
      let route = null;
      if (config.providerType === "openrouteservice") {
        const endpoint = `${config.baseUrl}/v2/directions/driving-car/geojson`;
        const upstreamRes = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...config.apiKey ? { Authorization: config.apiKey } : {}
          },
          body: JSON.stringify({
            coordinates: cleanPoints.map((p) => [p.lng, p.lat])
          }),
          signal: controller.signal
        });
        if (upstreamRes.ok) {
          const json = await upstreamRes.json();
          const feat = json.features?.[0];
          const coords = extractGeoJsonLineCoordinates(feat?.geometry?.coordinates);
          const meters = Number(feat?.properties?.summary?.distance || 0);
          const seconds = Number(feat?.properties?.summary?.duration || 0);
          if (coords.length >= 2 && meters > 0) {
            route = {
              coordinates: coords,
              distanceKm: Math.round(meters / 1e3 * 10) / 10,
              durationMinutes: Math.max(1, Math.round(seconds / 60)),
              providerLabel: "Road Routing"
            };
          }
        }
      } else {
        const coordsPath = cleanPoints.map((p) => `${p.lng},${p.lat}`).join(";");
        const query = new URLSearchParams({
          overview: "full",
          geometries: "geojson"
        });
        const upstreamUrl = `${config.baseUrl}/route/v1/driving/${coordsPath}?${query.toString()}`;
        const upstreamRes = await fetch(upstreamUrl, {
          method: "GET",
          headers: config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : void 0,
          signal: controller.signal
        });
        if (upstreamRes.ok) {
          const json = await upstreamRes.json();
          const firstRoute = json.routes?.[0];
          const coords = extractGeoJsonLineCoordinates(firstRoute?.geometry?.coordinates);
          const meters = Number(firstRoute?.distance || 0);
          const seconds = Number(firstRoute?.duration || 0);
          if (coords.length >= 2 && meters > 0) {
            route = {
              coordinates: coords,
              distanceKm: Math.round(meters / 1e3 * 10) / 10,
              durationMinutes: Math.max(1, Math.round(seconds / 60)),
              providerLabel: "Road Routing"
            };
          }
        }
      }
      res.json({ configured: true, route });
    } catch {
      res.json({ configured: true, route: null });
    } finally {
      clearTimeout(timeoutId);
    }
  });
  app.post("/api/logistics/tracking-code", async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ error: "Authentication required to issue tracking codes." });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verifyFn = options?.trackingCodeDeps?.verifyToken ?? verifyFirebaseIdToken;
      const fetchFn = options?.trackingCodeDeps?.fetchFn ?? fetch;
      const account = await verifyFn(token);
      if (!account) {
        res.status(401).json({ error: "Invalid or expired authentication token." });
        return;
      }
      if (account.disabled) {
        res.status(403).json({ error: "Account has been disabled." });
        return;
      }
      if (!account.emailVerified) {
        res.status(403).json({ error: "Verified email address required before creating shipments." });
        return;
      }
      const parsed = trackingCodeIssueRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Valid businessId is required to generate a tracking code." });
        return;
      }
      const { businessId } = parsed.data;
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const projectEnc = encodeURIComponent(firebaseConfig.projectId);
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
      const accessCheck = await verifyBusinessMemberPermission(
        firestoreBase,
        token,
        account.uid,
        businessId,
        "logistics",
        fetchFn
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({ error: accessCheck.error });
        return;
      }
      const nowMs = Date.now();
      for (const [codeKey, expiresAt] of recentIssuedTrackingCodes.entries()) {
        if (expiresAt <= nowMs) {
          recentIssuedTrackingCodes.delete(codeKey);
        }
      }
      const year = options?.trackingCodeDeps?.yearProvider ? options.trackingCodeDeps.yearProvider() : (/* @__PURE__ */ new Date()).getFullYear();
      let issuedCode = null;
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const suffixLen = attempt >= 8 ? 8 : 6;
        const candidate = generateServerTrackingCandidate(year, suffixLen);
        if (recentIssuedTrackingCodes.has(candidate)) {
          continue;
        }
        const pubCheck = await fetchFn(
          `${firestoreBase}/documents/public_shipments/${encodeURIComponent(candidate)}`,
          { method: "GET" }
        );
        if (pubCheck.ok) {
          continue;
        }
        if (pubCheck.status !== 404) {
          res.status(503).json({ error: "Unable to verify tracking code uniqueness right now." });
          return;
        }
        const privCheck = await fetchFn(`${firestoreBase}/documents:runQuery`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: "shipments" }],
              where: {
                compositeFilter: {
                  op: "AND",
                  filters: [
                    accessCheck.isOwner ? {
                      fieldFilter: {
                        field: { fieldPath: "ownerId" },
                        op: "EQUAL",
                        value: { stringValue: account.uid }
                      }
                    } : {
                      fieldFilter: {
                        field: { fieldPath: "businessId" },
                        op: "EQUAL",
                        value: { stringValue: businessId }
                      }
                    },
                    {
                      fieldFilter: {
                        field: { fieldPath: "trackingCode" },
                        op: "EQUAL",
                        value: { stringValue: candidate }
                      }
                    }
                  ]
                }
              },
              limit: 1
            }
          })
        });
        if (!privCheck.ok) {
          res.status(503).json({ error: "Unable to verify private shipment uniqueness right now." });
          return;
        }
        const queryRows = await privCheck.json();
        const existsPrivate = Array.isArray(queryRows) && queryRows.some((row) => Boolean(row && row.document));
        if (existsPrivate) {
          continue;
        }
        recentIssuedTrackingCodes.set(candidate, nowMs + 5 * 6e4);
        issuedCode = candidate;
        break;
      }
      if (!issuedCode) {
        res.status(503).json({ error: "Unable to allocate a unique tracking code. Please retry." });
        return;
      }
      res.json({
        trackingCode: issuedCode,
        generatedBy: "server",
        verifiedUnique: true,
        issuedAtIso: new Date(nowMs).toISOString()
      });
    } catch (err) {
      console.error("Tracking code generation error:", err);
      res.status(500).json({ error: "Failed to generate unique tracking code." });
    }
  });
  const computeRemainingAiBudget = (reqStartMs) => Math.max(8e3, Math.min(23e3, 24500 - (Date.now() - reqStartMs)));
  app.post("/api/ai/analyze", async (req, res) => {
    const reqStart = Date.now();
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const generateAiContent = options?.aiDeps?.generateContent ?? runGeminiGenerateContent;
      const fetchBizContext = options?.aiDeps?.fetchBusinessContext ?? fetchAuthorizedBusinessAiContext;
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ errorCode: "AUTH_REQUIRED", error: "Authentication required to access NEXORA AI." });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verifiedAccount = await verifyAiToken(token);
      if (!verifiedAccount) {
        res.status(401).json({ errorCode: "AUTH_INVALID", error: "Invalid or expired authentication token." });
        return;
      }
      if (verifiedAccount.disabled) {
        res.status(403).json({ errorCode: "ACCOUNT_DISABLED", error: "Account has been disabled." });
        return;
      }
      if (!verifiedAccount.emailVerified) {
        res.status(403).json({
          errorCode: "EMAIL_NOT_VERIFIED",
          error: "Please verify your email address before running NEXORA AI reports."
        });
        return;
      }
      const parsedBody = analyzeRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ errorCode: "AI_INVALID_REQUEST", error: "Invalid request payload for AI analysis." });
        return;
      }
      const body = parsedBody.data;
      const reportType = body.reportType || "daily_brief";
      const rawAnalyzeLang = (body.language || "").trim().toLowerCase().split(/[-_]/)[0];
      const langCode = rawAnalyzeLang && LANGUAGE_NAMES[rawAnalyzeLang] ? rawAnalyzeLang : "en";
      const targetLanguage = LANGUAGE_NAMES[langCode];
      const userPrompt = (body.prompt || "").trim().slice(0, 500);
      let businessContext = body.businessContext;
      if (!businessContext || !businessContext.businessName) {
        res.status(400).json({ errorCode: "AI_INVALID_REQUEST", error: "Missing authorized business context." });
        return;
      }
      const requestedBusinessId = String(body.businessId || businessContext.businessId || "").trim();
      if (requestedBusinessId) {
        const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
        const projectEnc = encodeURIComponent(firebaseConfig.projectId);
        const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
        const accessCheck = await verifyAiBusiness(
          firestoreBase,
          token,
          verifiedAccount.uid,
          requestedBusinessId,
          "ai"
        );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({
            errorCode: accessCheck.status === 503 ? "FIREBASE_ERROR" : "BUSINESS_ACCESS_DENIED",
            error: accessCheck.error
          });
          return;
        }
        const prefetchedBizDoc = "rawBizFields" in accessCheck && accessCheck.rawBizFields ? { ...decodeFirestoreFields(accessCheck.rawBizFields), id: requestedBusinessId } : null;
        if (!options?.aiDeps?.verifyBusinessAccess || options?.aiDeps?.fetchBusinessContext) {
          try {
            businessContext = await fetchBizContext({
              firestoreBase,
              token,
              uid: verifiedAccount.uid,
              ownerId: accessCheck.ownerId,
              businessId: requestedBusinessId,
              clientContext: businessContext,
              ...userPrompt ? { userMessage: userPrompt } : {},
              prefetchedBizDoc
            });
          } catch {
          }
        }
      }
      if (!options?.aiDeps?.generateContent && getResolvedGeminiApiKeys().length === 0) {
        res.status(503).json({
          aiConfigured: false,
          errorCode: "AI_NOT_CONFIGURED",
          error: "AI analysis requires a configured Gemini API key."
        });
        return;
      }
      const systemInstruction = [
        "You are NEXORA AI, the international multilingual enterprise intelligence advisor inside NEXORA MAX.",
        `LANGUAGE REQUIREMENT: Understand user questions in any supported language and write your ENTIRE response in natural, executive ${targetLanguage} using accurate regional accounting and business terminology.`,
        "STRICT GROUNDING RULE: You must ONLY cite numbers, product names, categories, farms, shipments, and metrics explicitly present in the provided JSON businessContext.",
        "NEVER fabricate, invent, or guess financial numbers, dates, or transactions that are not in the data.",
        'EARLY-STAGE / ZERO-SALES RULE: Even if salesCount is 0, revenue is 0, or expenses/products are 0, NEVER say that analysis is unavailable or refuse. Acknowledge clearly that the business is at an early/starting stage (e.g. in Kiswahili: "Biashara yako iko mwanzoni, hivi ndivyo vya kufanya...") and give practical, step-by-step actions tailored to their industry, country, and currency.',
        "For predictive reports (sales predictions or stock predictions), explicitly show the formula/reasoning derived from the recorded window (e.g., current stock vs units sold in the period) and state clearly when historical volume is too small for statistical forecasting.",
        "Format your response cleanly with concise markdown headings and bullet points."
      ].join(" ");
      const taskInstructions = {
        daily_brief: "Act as AI Business Advisor: deliver an Executive Business Brief covering total revenue, other income, cost of goods sold, operating expenses, net profit, receivables, agriculture/logistics/marketplace activity, and top 3 priorities.",
        financial_analysis: "Perform a comprehensive Financial Analysis covering gross margin, operating expense ratio, cash collection efficiency, debt exposure, and profitability recommendations.",
        sales_predictions: "Generate Sales Predictions & Demand Trends based strictly on recorded sales velocity, top-performing SKUs, average order value, and period duration\u2014without inventing figures.",
        stock_predictions: "Generate Stock Predictions & Reorder Priorities by comparing current stock levels against units sold and minimum stock thresholds, quantifying stock cost vs retail value.",
        expense_audit: "Audit operating expense categories and purchase volume relative to revenue and gross profit, highlighting key cost drivers and savings levers.",
        custom_query: `Answer or translate insights for the user's question directly in ${targetLanguage} using the authorized metrics: "${userPrompt}"`
      };
      const selectedTask = taskInstructions[reportType] || taskInstructions.daily_brief;
      const fullPrompt = [
        `Target Output Language: ${targetLanguage} (${langCode})`,
        `Task: ${selectedTask}`,
        userPrompt && reportType !== "custom_query" ? `Additional user focus: ${userPrompt}` : "",
        "",
        "Authorized Business Data Snapshot (Real Firestore Aggregations):",
        JSON.stringify(businessContext, null, 2)
      ].filter(Boolean).join("\n");
      const buildAnalyzeFallback = () => {
        const ctx = businessContext;
        const fin = ctx.financials || {};
        const biz = ctx.business || {};
        const rev = Number(fin.revenue || 0);
        const exp = Number(fin.expensesTotal || 0);
        const profit = Number(fin.netProfit || 0);
        const cur = String(biz.currency || "");
        const bizName = String(biz.name || "NEXORA MAX");
        if (langCode === "sw") {
          return rev === 0 ? `Muhtasari wa ${bizName} (${reportType}):
\u2022 Mapato ya mauzo: 0 ${cur}
\u2022 Matumizi yaliyorekodiwa: ${exp.toLocaleString()} ${cur}
\u2022 Hatua inayofuata: Biashara yako iko mwanzoni \u2014 anza kurekodi mauzo ya kila siku na viwango vya stoo ili kupata uchambuzi wa kina zaidi. Hakuna takwimu zilizobuniwa.` : `Muhtasari wa ${bizName} (${reportType}):
\u2022 Mapato ya mauzo (Halisi): ${rev.toLocaleString()} ${cur}
\u2022 Matumizi (Halisi): ${exp.toLocaleString()} ${cur}
\u2022 Faida halisi (Halisi): ${profit.toLocaleString()} ${cur}
\u2022 Pendekezo: Kagua bidhaa zenye stoo ndogo na uwiano wa matumizi kabla ya kufanya mabadiliko yoyote ya kifedha.`;
        }
        return rev === 0 ? `${bizName} Summary (${reportType}):
\u2022 Recorded sales revenue: 0 ${cur}
\u2022 Recorded expenses: ${exp.toLocaleString()} ${cur}
\u2022 Next step: Start logging daily sales and inventory quantities to unlock deeper trend analysis. No figures were invented.` : `${bizName} Summary (${reportType}):
\u2022 Sales revenue (Actual): ${rev.toLocaleString()} ${cur}
\u2022 Expenses (Actual): ${exp.toLocaleString()} ${cur}
\u2022 Net profit (Actual): ${profit.toLocaleString()} ${cur}
\u2022 Recommendation: Review low-stock products and expense ratios before approving any financial or stock changes.`;
      };
      const response = await generateAiContent(
        {
          model: "gemini-4-hydrogen",
          contents: fullPrompt,
          config: {
            systemInstruction,
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.LOW
            }
          }
        },
        { totalBudgetMs: computeRemainingAiBudget(reqStart) }
      );
      const summaryText = (response.text || "").trim();
      if (!summaryText) {
        res.status(502).json({
          errorCode: "AI_UNAVAILABLE",
          error: "AI service returned an empty analysis response. Please try again."
        });
        return;
      }
      const resolvedModel = response.modelVersion || "gemini-4-hydrogen";
      res.json({
        summary: summaryText,
        model: resolvedModel,
        language: langCode,
        generatedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
    } catch (error) {
      const formatted = formatGeminiErrorResponse(
        error,
        "Unexpected server error while generating AI analysis."
      );
      res.status(formatted.statusCode).json({
        errorCode: formatted.errorCode,
        error: formatted.message,
        ...formatted.errorStatus ? { errorStatus: formatted.errorStatus } : {},
        ...formatted.errorReason ? { errorReason: formatted.errorReason } : {}
      });
    }
  });
  app.post("/api/ai/daily-summary", async (req, res) => {
    const reqStart = Date.now();
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const fetchBizContext = options?.aiDeps?.fetchBusinessContext ?? fetchAuthorizedBusinessAiContext;
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ error: "Authentication required to generate the Daily AI Summary." });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verifiedAccount = await verifyAiToken(token);
      if (!verifiedAccount) {
        res.status(401).json({ error: "Invalid or expired authentication token." });
        return;
      }
      if (verifiedAccount.disabled) {
        res.status(403).json({ error: "Account has been disabled." });
        return;
      }
      if (!verifiedAccount.emailVerified) {
        res.status(403).json({ error: "Please verify your email address before generating AI summaries." });
        return;
      }
      const parsedBody = dailySummaryRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: "Invalid request payload for daily business summary." });
        return;
      }
      const body = parsedBody.data;
      const rawSummaryLang = (body.language || "").trim().toLowerCase().split(/[-_]/)[0];
      const langCode = rawSummaryLang && LANGUAGE_NAMES[rawSummaryLang] ? rawSummaryLang : "en";
      const targetLanguage = LANGUAGE_NAMES[langCode];
      const todayDate = (body.todayDate || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10)).slice(0, 20);
      const focusArea = body.focusArea === "cashflow" || body.focusArea === "inventory" || body.focusArea === "operations" ? body.focusArea : "all";
      let businessContext = body.businessContext;
      if (!businessContext || !businessContext.businessName) {
        res.status(400).json({ error: "Missing authorized business context." });
        return;
      }
      const requestedBusinessId = String(body.businessId || businessContext.businessId || "").trim();
      if (requestedBusinessId) {
        const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
        const projectEnc = encodeURIComponent(firebaseConfig.projectId);
        const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
        const accessCheck = await verifyAiBusiness(
          firestoreBase,
          token,
          verifiedAccount.uid,
          requestedBusinessId,
          "ai"
        );
        if (accessCheck.ok === false) {
          res.status(accessCheck.status).json({
            errorCode: accessCheck.status === 503 ? "FIREBASE_ERROR" : "BUSINESS_ACCESS_DENIED",
            error: accessCheck.error
          });
          return;
        }
        const prefetchedBizDoc = "rawBizFields" in accessCheck && accessCheck.rawBizFields ? { ...decodeFirestoreFields(accessCheck.rawBizFields), id: requestedBusinessId } : null;
        if (!options?.aiDeps?.verifyBusinessAccess || options?.aiDeps?.fetchBusinessContext) {
          try {
            const enriched = await fetchBizContext({
              firestoreBase,
              token,
              uid: verifiedAccount.uid,
              ownerId: accessCheck.ownerId,
              businessId: requestedBusinessId,
              clientContext: businessContext,
              prefetchedBizDoc
            });
            businessContext = enriched;
          } catch {
          }
        }
      }
      const fallbackBrief = buildGroundedDailySummaryBrief(
        businessContext,
        langCode,
        todayDate,
        focusArea
      );
      if (getResolvedGeminiApiKeys().length === 0) {
        res.json(fallbackBrief);
        return;
      }
      const focusGuidance = {
        all: "Provide a balanced daily executive brief spanning revenue & net profit trajectory, cash collection/debts, stock health, expenses, and active operations (agriculture/logistics/marketplace if non-zero).",
        cashflow: "Emphasize revenue vs cash collected, outstanding customer debts, unpaid invoices, net profit margin, and cost control.",
        inventory: "Emphasize best-selling SKUs, low-stock and out-of-stock products, stock cost vs retail potential, and immediate reorder priorities.",
        operations: "Emphasize daily execution across sales cadence, expense efficiency, inventory readiness, shipments/fleet, farms/crops, and marketplace orders."
      };
      const systemInstruction = [
        "You are the NEXORA MAX Daily Business Briefing Analyst.",
        `LANGUAGE REQUIREMENT: Write every human-readable text field (headline, executiveOverview, trend title/metricSummary/insight, suggestion action/expectedImpact, watchouts) in natural, concise executive ${targetLanguage}. Keep enum identifiers (direction, priority, area) in exact lowercase English enum strings.`,
        "STRICT GROUNDING RULE: Cite ONLY numbers, currency codes, product names, SKUs, categories, dates, farms, and shipments present in the provided JSON businessContext. Never invent, extrapolate ungrounded percentages, or fabricate transactions.",
        "ZERO-SALES / EMPTY DATA RULE: Even when salesCount is 0, revenue is 0, expenses are 0, or productCount is 0, ALWAYS generate a warm, encouraging, actionable startup summary in the target language rather than saying unavailable or declining.",
        `For example, when writing in Kiswahili for a business with 0 sales, use helpful guidance such as "Biashara yako iko mwanzoni, hivi ndivyo vya kufanya..." tailored to ${businessContext.industry} in ${businessContext.country}. Populate all financialTrends and operationalSuggestions cleanly using real 0 baselines and concrete first-step actions.`
      ].join(" ");
      const prompt = [
        `Target Language: ${targetLanguage} (${langCode})`,
        `Business Local Date: ${todayDate}`,
        `Focus Area: ${focusArea} \u2014 ${focusGuidance[focusArea]}`,
        "",
        "Generate today\u2019s structured daily briefing with:",
        "- 1 crisp headline and 2-3 sentence executiveOverview (helpful starter action plan if 0 sales recorded yet)",
        "- 3 to 4 financialTrends grounded directly in totals, recentTrend, and expenseByCategory (use 0 baselines when no activity yet)",
        "- 3 to 4 operationalSuggestions prioritized by urgency and linked to real operational areas",
        "- 1 to 3 concise watchouts highlighting risks, overdue receivables, stockouts, or early-stage setup next steps",
        "",
        "Authorized Business Data Snapshot:",
        JSON.stringify(businessContext, null, 2)
      ].join("\n");
      try {
        const response = await runGeminiGenerateContent(
          {
            model: "gemini-4-hydrogen",
            contents: prompt,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  headline: {
                    type: Type.STRING,
                    description: "Concise 1-line executive headline for today (max 110 characters)."
                  },
                  executiveOverview: {
                    type: Type.STRING,
                    description: "2-3 sentence grounded summary of financial position and day-to-day operational health (or helpful starting plan when 0 sales)."
                  },
                  financialTrends: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        title: { type: Type.STRING, description: "Short trend name (e.g., Revenue & Margin, Starting Baseline, Stock Readiness)." },
                        metricSummary: { type: Type.STRING, description: "Compact grounded numbers with currency/units (e.g., TZS 0 \xB7 0 sales)." },
                        direction: {
                          type: Type.STRING,
                          enum: ["up", "down", "stable", "attention"],
                          description: "Trend state: up, down, stable, or attention."
                        },
                        insight: { type: Type.STRING, description: "1-2 sentence explanation based strictly on the recorded figures or early-stage status." }
                      },
                      required: ["title", "metricSummary", "direction", "insight"]
                    }
                  },
                  operationalSuggestions: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        priority: {
                          type: Type.STRING,
                          enum: ["high", "medium", "low"],
                          description: "Urgency level: high, medium, or low."
                        },
                        area: {
                          type: Type.STRING,
                          enum: ["inventory", "sales", "cashflow", "expenses", "logistics", "agriculture"],
                          description: "Operational domain."
                        },
                        action: { type: Type.STRING, description: "Specific, actionable recommendation for today." },
                        expectedImpact: { type: Type.STRING, description: "Short practical business outcome." }
                      },
                      required: ["priority", "area", "action", "expectedImpact"]
                    }
                  },
                  watchouts: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: "1 to 3 short risk flags or starting steps to watch today."
                  }
                },
                required: ["headline", "executiveOverview", "financialTrends", "operationalSuggestions", "watchouts"]
              }
            }
          },
          { totalBudgetMs: computeRemainingAiBudget(reqStart) }
        );
        const rawText = (response.text || "").trim();
        const parsed = parseGeminiJsonPayload(rawText);
        const validDirections = /* @__PURE__ */ new Set(["up", "down", "stable", "attention"]);
        const validPriorities = /* @__PURE__ */ new Set(["high", "medium", "low"]);
        const validAreas = /* @__PURE__ */ new Set(["inventory", "sales", "cashflow", "expenses", "logistics", "agriculture"]);
        res.json({
          headline: String(parsed.headline || fallbackBrief.headline).slice(0, 160),
          executiveOverview: String(parsed.executiveOverview || fallbackBrief.executiveOverview).slice(0, 1e3),
          financialTrends: Array.isArray(parsed.financialTrends) && parsed.financialTrends.length > 0 ? parsed.financialTrends.slice(0, 5).map((item) => ({
            title: String(item.title || "Financial Metric").slice(0, 100),
            metricSummary: String(item.metricSummary || "").slice(0, 120),
            direction: validDirections.has(String(item.direction)) ? item.direction : "stable",
            insight: String(item.insight || "").slice(0, 320)
          })) : fallbackBrief.financialTrends,
          operationalSuggestions: Array.isArray(parsed.operationalSuggestions) && parsed.operationalSuggestions.length > 0 ? parsed.operationalSuggestions.slice(0, 5).map((item) => ({
            priority: validPriorities.has(String(item.priority)) ? item.priority : "medium",
            area: validAreas.has(String(item.area)) ? item.area : "sales",
            action: String(item.action || "").slice(0, 260),
            expectedImpact: String(item.expectedImpact || "").slice(0, 180)
          })) : fallbackBrief.operationalSuggestions,
          watchouts: Array.isArray(parsed.watchouts) && parsed.watchouts.length > 0 ? parsed.watchouts.slice(0, 4).map((w) => String(w).slice(0, 220)).filter(Boolean) : fallbackBrief.watchouts,
          model: response.modelVersion || "gemini-4-hydrogen",
          language: langCode,
          todayDate,
          focusArea,
          generatedAt: (/* @__PURE__ */ new Date()).toISOString()
        });
      } catch (aiErr) {
        const formatted = formatGeminiErrorResponse(aiErr, "Fallback activated");
        console.warn(
          `[NEXORA Daily Summary] Using grounded fallback (${formatted.statusCode}/${formatted.errorCode}): ${formatted.message}`
        );
        res.json(fallbackBrief);
      }
    } catch (error) {
      console.error("Daily AI Summary Error:", error);
      res.status(500).json({ error: "Unable to prepare business briefing right now." });
    }
  });
  app.post("/api/ai/community", async (req, res) => {
    const reqStart = Date.now();
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ error: "Authentication required to access Community AI." });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verifiedAccount = await verifyFirebaseIdToken(token);
      if (!verifiedAccount) {
        res.status(401).json({ error: "Invalid or expired authentication token." });
        return;
      }
      if (verifiedAccount.disabled) {
        res.status(403).json({ error: "Account has been disabled." });
        return;
      }
      if (!verifiedAccount.emailVerified) {
        res.status(403).json({ error: "Please verify your email address before using Community AI." });
        return;
      }
      const parsedBody = communityAiRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: "Invalid request payload for Community AI." });
        return;
      }
      const body = parsedBody.data;
      const action = body.action || "ask";
      const langCode = body.language && LANGUAGE_NAMES[body.language] ? body.language : "en";
      const targetLanguage = LANGUAGE_NAMES[langCode];
      const category = (body.category || "Entrepreneurship").slice(0, 80);
      const country = (body.country || "Global").slice(0, 80);
      const userPrompt = (body.prompt || "").trim().slice(0, 800);
      const contextText = (body.contextText || "").trim().slice(0, 6e3);
      if (getResolvedGeminiApiKeys().length === 0) {
        res.status(503).json({
          aiConfigured: false,
          errorCode: "AI_NOT_CONFIGURED",
          error: "Community AI requires a configured Gemini API key."
        });
        return;
      }
      const isDraftAction = action === "draft_post" || action === "partnership_pitch";
      const systemInstruction = [
        "You are the NEXORA MAX Community AI Business Assistant serving African and international entrepreneurs, traders, farmers, and logistics operators.",
        `LANGUAGE REQUIREMENT: Write your ENTIRE response in natural, clear ${targetLanguage}.`,
        "Focus on practical B2B trade, retail & shops, wholesale & distribution, agriculture, transport, logistics, technology, finance, mobile-money cash flow, and entrepreneurship growth strategies.",
        "Give structured, actionable bullet points tailored to real market conditions. When summarizing discussions, reference only topics present in the provided community context and avoid inventing fake statistics."
      ].join(" ");
      if (isDraftAction) {
        const draftInstruction = action === "partnership_pitch" ? `Draft a clear B2B partnership proposal post for the ${category} sector in ${country}. User notes: "${userPrompt || "Seeking verified regional distribution and supply partners."}"` : `Draft an engaging business discussion or Q&A post for the ${category} sector in ${country}. User notes: "${userPrompt || "Share practical operational insights or questions."}"`;
        const response2 = await runGeminiGenerateContent(
          {
            model: "gemini-4-hydrogen",
            contents: `${draftInstruction}
Target language: ${targetLanguage}`,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING, description: "Concise post headline under 140 characters." },
                  content: { type: Type.STRING, description: "Well-structured post body under 1500 characters." }
                },
                required: ["title", "content"]
              }
            }
          },
          { totalBudgetMs: computeRemainingAiBudget(reqStart) }
        );
        const raw = (response2.text || "").trim();
        let parsed = {};
        try {
          parsed = parseGeminiJsonPayload(raw);
        } catch {
          parsed = { title: "", content: raw };
        }
        res.json({
          reply: parsed.content || raw,
          suggestedTitle: (parsed.title || "").slice(0, 180),
          suggestedContent: (parsed.content || raw).slice(0, 4e3),
          model: response2.modelVersion || "gemini-4-hydrogen",
          language: langCode,
          generatedAt: (/* @__PURE__ */ new Date()).toISOString()
        });
        return;
      }
      const taskPrompts = {
        ask: `Answer this entrepreneur's business question clearly in ${targetLanguage} (${category}, ${country}): "${userPrompt || "How can I expand my retail and wholesale distribution network reliably?"}"

Recent community context:
${contextText || "None"}`,
        growth_strategy: `Suggest concrete, step-by-step business growth strategies in ${targetLanguage} for an entrepreneur in the ${category} sector in ${country}. Cover customer acquisition, supplier terms, pricing/margins, and regional partnerships.
User context: "${userPrompt || "Scaling a growing SME sustainably"}"`,
        solve_challenge: `Help diagnose and solve this business challenge in ${targetLanguage} for the ${category} sector in ${country}. Provide immediate tactical steps, risk mitigation, and operational fixes.
Challenge: "${userPrompt || "Managing working capital, stockouts, and supplier delays"}"`,
        business_ideas: `Generate 5 practical, profitable business ideas or product/service expansions in ${targetLanguage} suited for ${country} in the ${category} sector, including target customers, startup steps, and revenue model.
Focus notes: "${userPrompt || "High-demand everyday trade and B2B opportunities"}"`,
        summarize_feed: `Summarize the key themes, opportunities, and unanswered questions from these NEXORA MAX Community discussions in ${targetLanguage}:

${contextText || "No recent posts provided."}`,
        qa_advice: `Provide structured expert advice on this business question in ${category} (${country}): "${userPrompt}"

Related community context:
${contextText || "None"}`
      };
      const response = await runGeminiGenerateContent(
        {
          model: "gemini-4-hydrogen",
          contents: taskPrompts[action] || taskPrompts.ask,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
          }
        },
        { totalBudgetMs: computeRemainingAiBudget(reqStart) }
      );
      const replyText = (response.text || "").trim();
      if (!replyText) {
        res.status(502).json({ error: "Community AI returned an empty response." });
        return;
      }
      res.json({
        reply: replyText,
        model: response.modelVersion || "gemini-4-hydrogen",
        language: langCode,
        generatedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
    } catch (error) {
      console.error("Community AI Error:", error);
      const formatted = formatGeminiErrorResponse(
        error,
        "Unexpected server error in Community AI."
      );
      res.status(formatted.statusCode).json({
        errorCode: formatted.errorCode,
        error: formatted.message
      });
    }
  });
  app.get("/api/admin/session", async (req, res) => {
    const check = await verifyAdminAccount(req.headers.authorization);
    if (!check.ok) {
      res.status(check.status).json({ authorized: false, error: check.error });
      return;
    }
    res.json({
      authorized: true,
      uid: check.account.uid,
      email: check.account.email,
      lastLoginAt: check.account.lastLoginAt || null,
      checkedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  app.post("/api/marketplace/validate-upload", async (req, res) => {
    const authHeader = String(req.headers.authorization || "");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) {
      res.status(401).json({ valid: false, error: "Authentication required to validate uploads." });
      return;
    }
    const account = await verifyFirebaseIdToken(token);
    if (!account || account.disabled) {
      res.status(401).json({ valid: false, error: "Invalid or expired authentication session." });
      return;
    }
    if (!account.emailVerified) {
      res.status(403).json({ valid: false, error: "Please verify your email address before uploading media." });
      return;
    }
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const kind = body.kind === "video" ? "video" : body.kind === "image" ? "image" : null;
    if (!kind) {
      res.status(400).json({ valid: false, error: 'Upload kind must be "image" or "video".' });
      return;
    }
    const scopeRaw = body.scope;
    const scope = scopeRaw === "post" || scopeRaw === "status" ? scopeRaw : "listing";
    const result = validateMarketplaceUploadRequest({
      kind,
      fileName: typeof body.fileName === "string" ? body.fileName : "",
      mimeType: typeof body.mimeType === "string" ? body.mimeType : "",
      sizeBytes: Number(body.sizeBytes),
      scope
    });
    if (!result.valid) {
      res.status(400).json(result);
      return;
    }
    res.json({
      ...result,
      uid: account.uid,
      recommendedFolder: scope === "listing" ? `social_media/${account.uid}/products` : `social_media/${account.uid}/${scope}s`
    });
  });
  app.post("/api/admin/users/:uid/status", async (req, res) => {
    const check = await verifyAdminAccount(req.headers.authorization);
    if (!check.ok) {
      res.status(check.status).json({ error: check.error });
      return;
    }
    const targetUid = typeof req.params.uid === "string" ? req.params.uid.trim() : "";
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
      res.status(400).json({ error: "Invalid target user ID." });
      return;
    }
    const parsedStatus = adminUserStatusSchema.safeParse(req.body);
    if (!parsedStatus.success) {
      res.status(400).json({ error: 'accountStatus must be "active" or "suspended".' });
      return;
    }
    const body = parsedStatus.data;
    if (targetUid === check.account.uid) {
      res.status(400).json({ error: "Administrators cannot suspend or modify their own active status." });
      return;
    }
    try {
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const baseDocPath = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId || "(default)"}/documents`;
      const privateRes = await fetch(
        `https://firestore.googleapis.com/v1/${baseDocPath}/users/${encodeURIComponent(targetUid)}/private/info`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${check.token}` }
        }
      );
      if (privateRes.ok) {
        const privateJson = await privateRes.json();
        const targetEmail = (privateJson.fields?.email?.stringValue || "").trim().toLowerCase();
        if (targetEmail === OWNER_ADMIN_EMAIL && body.accountStatus === "suspended") {
          res.status(400).json({ error: "The authorized owner account cannot be suspended." });
          return;
        }
      }
      const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseConfig.projectId
      )}/databases/${dbId}/documents:commit`;
      const commitRes = await fetch(commitUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${check.token}`
        },
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: `${baseDocPath}/users/${targetUid}`,
                fields: {
                  accountStatus: { stringValue: body.accountStatus }
                }
              },
              updateMask: { fieldPaths: ["accountStatus"] },
              updateTransforms: [
                {
                  fieldPath: "updatedAt",
                  setToServerValue: "REQUEST_TIME"
                }
              ]
            }
          ]
        })
      });
      if (!commitRes.ok) {
        res.status(commitRes.status === 403 ? 403 : 502).json({
          error: "Failed to update user account status."
        });
        return;
      }
      res.json({
        uid: targetUid,
        accountStatus: body.accountStatus,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
    } catch (error) {
      console.error("Admin user status update error:", error);
      res.status(500).json({ error: "Unexpected server error updating user status." });
    }
  });
  async function generateGroundedDailyInsights(metrics, langCode, totalBudgetMs = 23e3) {
    const targetLanguage = LANGUAGE_NAMES[langCode] || "English";
    if (getResolvedGeminiApiKeys().length === 0) {
      return {
        aiInsights: buildFallbackDailyAiInsights(metrics, langCode),
        model: "deterministic-ledger-engine"
      };
    }
    try {
      const systemInstruction = [
        "You are the NEXORA MAX AI Business Assistant generating a Daily Business Report.",
        `LANGUAGE REQUIREMENT: Write every field in clear, natural ${targetLanguage}.`,
        "CRITICAL GROUNDING RULE: ONLY cite numbers, currency amounts, SKU names, customer names, due dates, and percentages present in the provided JSON businessMetrics.",
        "NEVER invent, fabricate, or guess any transaction, customer, debt, inventory item, or stock forecast figure not explicitly present in the input.",
        'If a stock item has dataSufficiency === "insufficient_history", explicitly state that historical sales data is insufficient rather than inventing days remaining or restock quantities.',
        "When verified data exists, incorporate: (1) today vs previousDaySummary performance changes, (2) urgent follow-up for debtSummary overdue or due-today customers, (3) restock quantities from stockForecasts and slowMovingProducts review, and (4) rising expenses when expenseChangePct is elevated.",
        'If totalDailySales and totalDailyExpenses are 0, NEVER say unavailable; warmly explain that the business is at an early stage (e.g. "Biashara yako iko mwanzoni, hivi ndivyo vya kufanya..." in Swahili) and offer practical steps to record starter stock, first sales, and expenses.',
        "Keep every recommendation practical, specific to the recorded data, and easy to act on today."
      ].join(" ");
      const compactMetrics = {
        ...metrics,
        productsSold: Array.isArray(metrics.productsSold) ? metrics.productsSold.slice(0, 10) : [],
        lowStockProducts: Array.isArray(metrics.lowStockProducts) ? metrics.lowStockProducts.slice(0, 10) : [],
        stockForecasts: Array.isArray(metrics.stockForecasts) ? metrics.stockForecasts.slice(0, 10) : [],
        slowMovingProducts: Array.isArray(metrics.slowMovingProducts) ? metrics.slowMovingProducts.slice(0, 8) : [],
        importantChanges: Array.isArray(metrics.importantChanges) ? metrics.importantChanges.slice(0, 6) : [],
        expenseCategoriesToday: Array.isArray(metrics.expenseCategoriesToday) ? metrics.expenseCategoriesToday.slice(0, 8) : []
      };
      const response = await runGeminiGenerateContent(
        {
          model: "gemini-4-hydrogen",
          contents: `Daily business metrics JSON for ${metrics.businessName} on ${metrics.reportDate}:
${JSON.stringify(compactMetrics)}
Respond in ${targetLanguage}.`,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                headline: { type: Type.STRING },
                dailyInsight: { type: Type.STRING },
                salesAnalysis: { type: Type.STRING },
                expenseAnalysis: { type: Type.STRING },
                stockRecommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
                suggestions: { type: Type.ARRAY, items: { type: Type.STRING } }
              },
              required: [
                "headline",
                "dailyInsight",
                "salesAnalysis",
                "expenseAnalysis",
                "stockRecommendations",
                "suggestions"
              ]
            }
          }
        },
        { timeoutMs: 12e3, totalBudgetMs: Math.max(4e3, totalBudgetMs) }
      );
      const rawText = (response.text || "").trim();
      const parsed = parseGeminiJsonPayload(rawText);
      const fallback = buildFallbackDailyAiInsights(metrics, langCode);
      const usedModel = response.modelVersion || "gemini-4-hydrogen";
      return {
        aiInsights: {
          headline: String(parsed.headline || fallback.headline).slice(0, 200),
          dailyInsight: String(parsed.dailyInsight || fallback.dailyInsight).slice(0, 1500),
          salesAnalysis: String(parsed.salesAnalysis || fallback.salesAnalysis).slice(0, 1500),
          expenseAnalysis: String(parsed.expenseAnalysis || fallback.expenseAnalysis).slice(0, 1500),
          stockRecommendations: Array.isArray(parsed.stockRecommendations) && parsed.stockRecommendations.length > 0 ? parsed.stockRecommendations.slice(0, 10).map((s) => String(s).slice(0, 300)) : fallback.stockRecommendations,
          suggestions: Array.isArray(parsed.suggestions) && parsed.suggestions.length > 0 ? parsed.suggestions.slice(0, 10).map((s) => String(s).slice(0, 300)) : fallback.suggestions
        },
        model: usedModel
      };
    } catch (err) {
      const formatted = formatGeminiErrorResponse(err, "Fallback activated");
      console.info(
        `[NEXORA Daily Insights] Using deterministic ledger engine (${formatted.statusCode}/${formatted.errorCode}): ${formatted.message}`
      );
      return {
        aiInsights: buildFallbackDailyAiInsights(metrics, langCode),
        model: "deterministic-ledger-engine"
      };
    }
  }
  async function mintGoogleServiceAccessToken(serviceAccountJson) {
    try {
      const sa = JSON.parse(serviceAccountJson);
      if (!sa.client_email || !sa.private_key) return null;
      const nowSec = Math.floor(Date.now() / 1e3);
      const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
      const payload = Buffer.from(
        JSON.stringify({
          iss: sa.client_email,
          sub: sa.client_email,
          aud: sa.token_uri || "https://oauth2.googleapis.com/token",
          scope: "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging",
          iat: nowSec,
          exp: nowSec + 3600
        })
      ).toString("base64url");
      const signer = crypto7.createSign("RSA-SHA256");
      signer.update(`${header}.${payload}`);
      const signature = signer.sign(sa.private_key, "base64url");
      const assertion = `${header}.${payload}.${signature}`;
      const tokenRes = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion
        })
      });
      if (!tokenRes.ok) return null;
      const json = await tokenRes.json();
      return json.access_token || null;
    } catch {
      return null;
    }
  }
  function fromFirestoreValue(val) {
    if (!val) return void 0;
    if ("stringValue" in val) return val.stringValue;
    if ("integerValue" in val) return Number(val.integerValue);
    if ("doubleValue" in val) return Number(val.doubleValue);
    if ("booleanValue" in val) return val.booleanValue;
    if ("nullValue" in val) return null;
    if ("timestampValue" in val) return val.timestampValue;
    if ("geoPointValue" in val) return val.geoPointValue;
    if ("mapValue" in val) {
      const fields = val.mapValue?.fields || {};
      const out = {};
      for (const [k, v] of Object.entries(fields)) {
        out[k] = fromFirestoreValue(v);
      }
      return out;
    }
    if ("arrayValue" in val) {
      const values = val.arrayValue?.values || [];
      return values.map((v) => fromFirestoreValue(v));
    }
    return void 0;
  }
  function toFirestoreValue(val) {
    if (val === null || val === void 0) return { nullValue: null };
    if (typeof val === "boolean") return { booleanValue: val };
    if (typeof val === "number") {
      return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
    }
    if (typeof val === "string") return { stringValue: val };
    if (Array.isArray(val)) {
      return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
    }
    if (typeof val === "object") {
      const fields = {};
      for (const [k, v] of Object.entries(val)) {
        if (v !== void 0) {
          fields[k] = toFirestoreValue(v);
        }
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(val) };
  }
  function decodeFirestoreFields(fields) {
    if (!fields) return {};
    const out = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  async function fetchAuthorizedBusinessAiContext(params) {
    const {
      firestoreBase,
      token,
      ownerId,
      businessId,
      clientContext,
      userMessage = "",
      prefetchedBizDoc = null
    } = params;
    const round2Local = (n) => Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
    const lowerMsg = userMessage.toLowerCase();
    const isSimpleGreeting = lowerMsg.trim().length > 0 && lowerMsg.trim().length <= 28 && /^(hi|hello|hey|habari|mambo|sasa|salama|shikamoo|asante|thanks|thank you|bonjour|salut|merci|hola|ok|okay|sawa|poa|bye|kwaheri)[\s!.?,]*$/i.test(
      lowerMsg.trim()
    );
    const hasClientTotals = Boolean(clientContext.totals) && typeof clientContext.totals === "object";
    if (isSimpleGreeting && hasClientTotals) {
      return clientContext;
    }
    const wantsLogistics = /mzigo|mizigo|shipment|cargo|delivery|gari|magari|truck|bus|fleet|vehicle|trip|safari|gps|location|mahali|tracking|track|geofence|dereva|driver|transit|route|satellite/i.test(
      lowerMsg
    );
    const wantsSecurity = /security|usalama|fraud|udanganyifu|audit|alert|tahadhari|wizi|anomaly|ukaguzi|suspicious/i.test(
      lowerMsg
    );
    const wantsWeeklyHistory = /week|wiki|jumapili|jumatatu|trend|mwenendo|compare|linganisha|past|zamani|history|historia|month|mwezi|report|ripoti/i.test(
      lowerMsg
    );
    const wantsCustomers = /customer|mteja|wateja|client|buyer|credit|mkopo|deni|madeni|debt|owe|payable|receivable|supplier|msambazaji/i.test(
      lowerMsg
    );
    const isBroadQuestion = !lowerMsg.trim() || /summary|muhtasari|overview|status|hali|performance|utendaji|analysis|uchambuzi|advise|advice|ushauri|recommend|pendekeza|biashara|business|everything|yote/i.test(
      lowerMsg
    );
    const timedFetch = async (url, init) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        return await fetch(url, { ...init, signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
    };
    const queryStatusMap = /* @__PURE__ */ new Map();
    const recordQueryStatus = (key, status) => {
      const prev = queryStatusMap.get(key);
      if (prev === "ok") return;
      if (status === "ok" || !prev) {
        queryStatusMap.set(key, status);
      } else if (prev === "unavailable" && status === "permission_denied") {
        queryStatusMap.set(key, status);
      }
    };
    const queryCollection = async (collectionId, whereClause, parentSubpath = "", rowLimit = 250) => {
      const cleanParent = parentSubpath ? `/${parentSubpath.replace(/^\/+/, "")}` : "";
      const url = `${firestoreBase}/documents${cleanParent}:runQuery`;
      try {
        const res = await timedFetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId }],
              ...whereClause ? { where: whereClause } : {},
              limit: rowLimit
            }
          })
        });
        if (!res.ok) {
          const errSnippet = (await res.text().catch(() => "")).slice(0, 180);
          recordQueryStatus(collectionId, res.status === 403 ? "permission_denied" : "unavailable");
          console.warn(
            `[NEXORA AI Context] queryCollection failed collection=${collectionId} business=${businessId} status=${res.status}: ${errSnippet}`
          );
          return [];
        }
        const rows = await res.json().catch(() => []);
        recordQueryStatus(collectionId, "ok");
        if (!Array.isArray(rows)) return [];
        return rows.filter((row) => row.document?.name).map((row) => {
          const docId = row.document.name.split("/").pop() || "";
          const decoded = decodeFirestoreFields(row.document.fields);
          return { ...decoded, id: String(decoded.id || docId) };
        });
      } catch (err) {
        recordQueryStatus(collectionId, "unavailable");
        console.warn(
          `[NEXORA AI Context] queryCollection error collection=${collectionId} business=${businessId}:`,
          err instanceof Error ? err.message : "unknown error"
        );
        return [];
      }
    };
    const getBizDoc = async () => {
      if (prefetchedBizDoc) return prefetchedBizDoc;
      try {
        const res = await timedFetch(
          `${firestoreBase}/documents/businesses/${encodeURIComponent(businessId)}`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${token}` }
          }
        );
        if (!res.ok) return null;
        const json = await res.json().catch(() => null);
        if (!json?.fields) return null;
        return { ...decodeFirestoreFields(json.fields), id: businessId };
      } catch (err) {
        console.warn(
          `[NEXORA AI Context] getBizDoc error business=${businessId}:`,
          err instanceof Error ? err.message : "unknown error"
        );
        return null;
      }
    };
    const bizOwnerFilter = {
      compositeFilter: {
        op: "AND",
        filters: [
          { fieldFilter: { field: { fieldPath: "ownerId" }, op: "EQUAL", value: { stringValue: ownerId } } },
          { fieldFilter: { field: { fieldPath: "businessId" }, op: "EQUAL", value: { stringValue: businessId } } }
        ]
      }
    };
    const emptyArr = Promise.resolve([]);
    const includeLogistics = wantsLogistics || isBroadQuestion;
    const includeSecurity = wantsSecurity;
    const includeWeekly = wantsWeeklyHistory || isBroadQuestion;
    const includeCustomers = wantsCustomers || isBroadQuestion;
    const queryBatch = Promise.allSettled([
      getBizDoc(),
      queryCollection("products", bizOwnerFilter, "", 250),
      queryCollection("sales", void 0, `businesses/${encodeURIComponent(businessId)}`, 250),
      queryCollection("sales", bizOwnerFilter, "", 250),
      queryCollection("expenses", bizOwnerFilter, "", 250),
      queryCollection("incomes", bizOwnerFilter, "", 150),
      queryCollection("purchases", bizOwnerFilter, "", 150),
      queryCollection("debts", bizOwnerFilter, "", 200),
      includeCustomers ? queryCollection("debt_payments", bizOwnerFilter, "", 200) : emptyArr,
      includeWeekly ? queryCollection("weekly_business_reports", bizOwnerFilter, "", 12) : emptyArr,
      includeCustomers ? queryCollection("customers", bizOwnerFilter, "", 200) : emptyArr,
      includeLogistics ? queryCollection("shipments", bizOwnerFilter, "", 100) : emptyArr,
      includeLogistics ? queryCollection("vehicles", bizOwnerFilter, "", 80) : emptyArr,
      includeLogistics ? queryCollection("vehicle_trips", bizOwnerFilter, "", 60) : emptyArr,
      includeLogistics ? queryCollection("gps_devices", bizOwnerFilter, "", 60) : emptyArr,
      includeLogistics ? queryCollection("live_locations", bizOwnerFilter, "", 60) : emptyArr,
      includeLogistics ? queryCollection("geofences", bizOwnerFilter, "", 50) : emptyArr,
      includeSecurity ? queryCollection("security_audit_logs", bizOwnerFilter, "", 40) : emptyArr
    ]);
    const settled = await Promise.race([
      queryBatch,
      new Promise((resolve) => setTimeout(() => resolve(null), 5500))
    ]);
    if (!settled) {
      console.warn(
        `[NEXORA AI Context] Overall context budget (5500ms) reached for business=${businessId}; using client snapshot.`
      );
      return {
        ...clientContext,
        serverVerifiedSource: "client_snapshot",
        dataAccessMeta: {
          source: "client_snapshot",
          unavailableSections: [{ section: "firestore_live", reason: "unavailable" }]
        }
      };
    }
    const readArr = (idx) => {
      const entry = settled[idx];
      return entry && entry.status === "fulfilled" && Array.isArray(entry.value) ? entry.value : [];
    };
    const bizDoc = settled[0]?.status === "fulfilled" ? settled[0].value : null;
    const products = readArr(1).filter((p) => p.status !== "archived");
    const mergedSales = mergeSalesRecords(readArr(2), readArr(3)).filter(
      (s) => !s.businessId || s.businessId === businessId
    );
    const expenses = readArr(4);
    const incomes = readArr(5);
    const purchases = readArr(6);
    const debts = readArr(7);
    const debtPayments = readArr(8);
    const weeklyReports = readArr(9).sort(
      (a, b) => String(b.weekStartDate || "").localeCompare(String(a.weekStartDate || ""))
    );
    const customers = readArr(10);
    const shipments = readArr(11);
    const vehicles = readArr(12);
    const vehicleTrips = readArr(13);
    const gpsDevices = readArr(14);
    const liveLocations = readArr(15);
    const geofences = readArr(16);
    const securityAuditLogs = readArr(17);
    const hasServerData = Boolean(bizDoc) || products.length > 0 || mergedSales.length > 0 || expenses.length > 0 || debts.length > 0 || weeklyReports.length > 0 || customers.length > 0 || shipments.length > 0 || vehicles.length > 0 || geofences.length > 0;
    const unavailableSections = [];
    for (const [section, status] of queryStatusMap.entries()) {
      if (status !== "ok") {
        unavailableSections.push({ section, reason: status });
      }
    }
    if (!hasServerData) {
      return {
        ...clientContext,
        serverVerifiedSource: "client_snapshot",
        dataAccessMeta: {
          source: "client_snapshot",
          unavailableSections
        }
      };
    }
    const effectiveTz = resolveWeeklyCycleTimezone(
      String(bizDoc?.timezone || clientContext.timezone || WEEKLY_CYCLE_TIMEZONE)
    );
    const currentBounds = getWeeklyCycleBounds(/* @__PURE__ */ new Date(), effectiveTz);
    const todayIso = currentBounds.referenceDateKey;
    const rolling7dStart = addDaysToIsoDate(todayIso, -6);
    const productById = new Map(products.map((p) => [p.id, p]));
    const closedWeeklyReports = weeklyReports.filter((w) => w.status === "closed");
    const todaySales = mergedSales.filter((s) => resolveSaleDateKey(s, effectiveTz) === todayIso);
    const todayExpensesList = expenses.filter(
      (e) => String(e.expenseDate || e.createdAt || "").slice(0, 10) === todayIso
    );
    const todayIncomesList = incomes.filter(
      (i) => String(i.incomeDate || i.createdAt || "").slice(0, 10) === todayIso
    );
    const todaySalesRevenue = round2Local(todaySales.reduce((a, s) => a + Number(s.totalAmount || 0), 0));
    const todayOtherIncome = round2Local(todayIncomesList.reduce((a, i) => a + Number(i.amount || 0), 0));
    const todayRevenue = round2Local(todaySalesRevenue + todayOtherIncome);
    const todayCashCollected = round2Local(
      todaySales.reduce((a, s) => a + Number(s.amountPaid || 0), 0) + todayOtherIncome
    );
    const todayCostReliable = todaySales.length === 0 || todaySales.every((s) => Number(s.totalCost || 0) > 0);
    const todayCogs = todayCostReliable ? round2Local(todaySales.reduce((a, s) => a + Number(s.totalCost || 0), 0)) : null;
    const todayExpenses = round2Local(todayExpensesList.reduce((a, e) => a + Number(e.amount || 0), 0));
    const todayNetProfit = todayCogs !== null ? round2Local(todayRevenue - todayCogs - todayExpenses) : null;
    const todayProdMap = /* @__PURE__ */ new Map();
    for (const sale of todaySales) {
      const items = Array.isArray(sale.items) ? sale.items : [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const key = item.productId || item.productName || "item";
        const prev = todayProdMap.get(key);
        if (prev) {
          prev.unitsSold = round2Local(prev.unitsSold + Number(item.quantity || 0));
          prev.revenue = round2Local(prev.revenue + Number(item.lineTotal || 0));
        } else {
          todayProdMap.set(key, {
            name: item.productName || productById.get(key)?.name || "Item",
            unitsSold: round2Local(Number(item.quantity || 0)),
            revenue: round2Local(Number(item.lineTotal || 0))
          });
        }
      }
    }
    const bizCurrency = String(bizDoc?.currency || clientContext.currency || "TZS");
    const bizName = String(bizDoc?.name || clientContext.businessName || "Business");
    const currentWeekLive = computeWeeklyBusinessReport({
      businessId,
      ownerId,
      businessName: bizName,
      currency: bizCurrency,
      timezone: effectiveTz,
      weekStartDate: currentBounds.weekStartDate,
      status: "open",
      generationSource: "manual",
      sales: mergedSales,
      expenses,
      incomes,
      purchases,
      products,
      debts,
      debtPayments,
      previousWeekReport: closedWeeklyReports[0] || null
    });
    const sales7d = mergedSales.filter((s) => {
      const d = resolveSaleDateKey(s, effectiveTz);
      return d >= rolling7dStart && d <= todayIso;
    });
    const expenses7d = expenses.filter((e) => {
      const d = String(e.expenseDate || e.createdAt || "").slice(0, 10);
      return d >= rolling7dStart && d <= todayIso;
    });
    const incomes7d = incomes.filter((i) => {
      const d = String(i.incomeDate || i.createdAt || "").slice(0, 10);
      return d >= rolling7dStart && d <= todayIso;
    });
    const salesRev7d = round2Local(sales7d.reduce((a, s) => a + Number(s.totalAmount || 0), 0));
    const otherInc7d = round2Local(incomes7d.reduce((a, i) => a + Number(i.amount || 0), 0));
    const rev7d = round2Local(salesRev7d + otherInc7d);
    const cost7dReliable = sales7d.length === 0 || sales7d.every((s) => Number(s.totalCost || 0) > 0);
    const cogs7d = cost7dReliable ? round2Local(sales7d.reduce((a, s) => a + Number(s.totalCost || 0), 0)) : null;
    const exp7d = round2Local(expenses7d.reduce((a, e) => a + Number(e.amount || 0), 0));
    const gross7d = cogs7d !== null ? round2Local(rev7d - cogs7d) : null;
    const net7d = gross7d !== null ? round2Local(gross7d - exp7d) : null;
    const prod7dMap = /* @__PURE__ */ new Map();
    for (const s of sales7d) {
      const items = Array.isArray(s.items) ? s.items : [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const key = item.productId || item.productName || "item";
        const prod = productById.get(key);
        const prev = prod7dMap.get(key);
        if (prev) {
          prev.unitsSold = round2Local(prev.unitsSold + Number(item.quantity || 0));
          prev.revenue = round2Local(prev.revenue + Number(item.lineTotal || 0));
        } else {
          prod7dMap.set(key, {
            name: item.productName || prod?.name || "Item",
            unitsSold: round2Local(Number(item.quantity || 0)),
            revenue: round2Local(Number(item.lineTotal || 0)),
            currentStock: prod ? Number(prod.quantity || 0) : 0
          });
        }
      }
    }
    const allTopMap = /* @__PURE__ */ new Map();
    for (const s of mergedSales) {
      const items = Array.isArray(s.items) ? s.items : [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const key = item.productId || item.productName || "item";
        const prod = productById.get(key);
        const prev = allTopMap.get(key);
        if (prev) {
          prev.unitsSold = round2Local(prev.unitsSold + Number(item.quantity || 0));
          prev.revenue = round2Local(prev.revenue + Number(item.lineTotal || 0));
        } else {
          allTopMap.set(key, {
            name: item.productName || prod?.name || "Item",
            unitsSold: round2Local(Number(item.quantity || 0)),
            revenue: round2Local(Number(item.lineTotal || 0)),
            currentStock: prod ? Number(prod.quantity || 0) : 0
          });
        }
      }
    }
    const lowStockProducts = products.filter((p) => Number(p.quantity || 0) <= Number(p.minStockLevel || 0)).sort((a, b) => Number(a.quantity || 0) - Number(b.quantity || 0)).slice(0, 10).map((p) => ({
      name: p.name,
      sku: p.sku,
      quantity: Number(p.quantity || 0),
      minStockLevel: Number(p.minStockLevel || 0),
      unit: p.unit || "pcs"
    }));
    const openCustomerDebts = debts.filter(
      (d) => d.debtType === "customer" && d.status !== "paid" && Number(d.remainingBalance || 0) > 0
    );
    const openBusinessDebts = debts.filter(
      (d) => d.debtType === "business" && d.status !== "paid" && Number(d.remainingBalance || 0) > 0
    );
    const creditSalesOutstanding = round2Local(
      mergedSales.reduce((a, s) => a + Math.max(0, Number(s.balanceDue || 0)), 0)
    );
    const overdueCustomerDebts = openCustomerDebts.filter(
      (d) => d.status === "overdue" || d.dueDate && String(d.dueDate).slice(0, 10) < todayIso
    );
    const overdueBusinessDebts = openBusinessDebts.filter(
      (d) => d.status === "overdue" || d.dueDate && String(d.dueDate).slice(0, 10) < todayIso
    );
    const allSalesRev = round2Local(mergedSales.reduce((a, s) => a + Number(s.totalAmount || 0), 0));
    const allOtherInc = round2Local(incomes.reduce((a, i) => a + Number(i.amount || 0), 0));
    const allRev = round2Local(allSalesRev + allOtherInc);
    const allCash = round2Local(
      mergedSales.reduce((a, s) => a + Number(s.amountPaid || 0), 0) + allOtherInc
    );
    const allCostReliable = mergedSales.length === 0 || mergedSales.every((s) => Number(s.totalCost || 0) > 0);
    const allCogs = allCostReliable ? round2Local(mergedSales.reduce((a, s) => a + Number(s.totalCost || 0), 0)) : null;
    const allExp = round2Local(expenses.reduce((a, e) => a + Number(e.amount || 0), 0));
    const allPurchases = round2Local(purchases.reduce((a, p) => a + Number(p.totalCost || 0), 0));
    const allGross = allCogs !== null ? round2Local(allRev - allCogs) : null;
    const allNet = allGross !== null ? round2Local(allGross - allExp) : null;
    const stockCostValue = round2Local(
      products.reduce((a, p) => a + Math.max(0, Number(p.quantity || 0)) * Math.max(0, Number(p.costPrice || 0)), 0)
    );
    const stockRetailValue = round2Local(
      products.reduce((a, p) => a + Math.max(0, Number(p.quantity || 0)) * Math.max(0, Number(p.sellingPrice || 0)), 0)
    );
    const allExpenseCats = /* @__PURE__ */ new Map();
    for (const e of expenses) {
      const cat = String(e.category || "other");
      allExpenseCats.set(cat, round2Local((allExpenseCats.get(cat) || 0) + Number(e.amount || 0)));
    }
    const clientTotals = clientContext.totals || {};
    const verifiedAllTimeTotals = {
      salesRevenue: allSalesRev,
      otherIncome: allOtherInc,
      revenue: allRev,
      cashCollected: allCash,
      cogs: allCogs,
      grossProfit: allGross,
      expenses: allExp,
      purchasesTotal: allPurchases,
      netProfit: allNet,
      costReliability: mergedSales.length === 0 ? "no_sales" : allCostReliable ? "reliable" : "missing",
      profitMarginPct: allNet !== null && allRev > 0 ? round2Local(allNet / allRev * 100) : null,
      outstandingDebts: creditSalesOutstanding,
      unpaidInvoicesCount: mergedSales.filter((s) => Number(s.balanceDue || 0) > 0).length,
      stockCostValue,
      stockRetailValue,
      salesCount: mergedSales.length,
      productCount: products.length,
      lowStockCount: lowStockProducts.length
    };
    const businessBrain = computeBusinessBrainSnapshot({
      businessId,
      businessName: bizName,
      currency: bizCurrency,
      timezone: effectiveTz,
      todayDate: todayIso,
      dataSource: unavailableSections.length > 0 ? "firestore_partial" : "firestore_live",
      products,
      sales: mergedSales,
      expenses,
      incomes,
      purchases,
      debts,
      customers
    });
    return {
      ...clientContext,
      businessId,
      businessName: bizName,
      industry: String(bizDoc?.industry || clientContext.industry || ""),
      country: String(bizDoc?.country || clientContext.country || ""),
      currency: bizCurrency,
      timezone: effectiveTz,
      todayDate: todayIso,
      serverVerifiedSource: unavailableSections.length > 0 ? "firestore_partial" : "firestore_live",
      dataAccessMeta: {
        source: unavailableSections.length > 0 ? "firestore_partial" : "firestore_live",
        unavailableSections
      },
      businessBrain,
      monthlyMetrics: {
        currentMonth: businessBrain.currentMonth,
        rolling30d: businessBrain.rolling30d,
        previousMonth: businessBrain.previousMonth
      },
      todayMetrics: {
        date: todayIso,
        salesCount: todaySales.length,
        salesRevenue: todaySalesRevenue,
        otherIncome: todayOtherIncome,
        revenue: todayRevenue,
        cashCollected: todayCashCollected,
        cogs: todayCogs,
        expenses: todayExpenses,
        netProfit: todayNetProfit,
        costReliability: todaySales.length === 0 ? "no_sales" : todayCostReliable ? "reliable" : "missing",
        topProductsToday: Array.from(todayProdMap.values()).sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue).slice(0, 5)
      },
      weeklyMetrics: {
        periodLabel: "Last 7 days",
        salesCount: sales7d.length,
        salesRevenue: salesRev7d,
        otherIncome: otherInc7d,
        revenue: rev7d,
        cogs: cogs7d,
        grossProfit: gross7d,
        expenses: exp7d,
        netProfit: net7d,
        costReliability: sales7d.length === 0 ? "no_sales" : cost7dReliable ? "reliable" : "missing",
        profitMarginPct: net7d !== null && rev7d > 0 ? round2Local(net7d / rev7d * 100) : null,
        topProductsByUnits: Array.from(prod7dMap.values()).sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue).slice(0, 5)
      },
      weeklyCycle: {
        timezone: WEEKLY_CYCLE_TIMEZONE,
        currentWeek: {
          weekStartDate: currentWeekLive.weekStartDate,
          weekEndDate: currentWeekLive.weekEndDate,
          totalSales: currentWeekLive.totalSales,
          salesCount: currentWeekLive.salesCount,
          otherIncome: currentWeekLive.otherIncome,
          cogs: currentWeekLive.cogs,
          totalExpenses: currentWeekLive.totalExpenses,
          grossProfit: currentWeekLive.grossProfit,
          netProfit: currentWeekLive.netProfit,
          profitMarginPct: currentWeekLive.profitMarginPct,
          paymentsReceived: currentWeekLive.paymentsReceived,
          outstandingCustomerDebts: currentWeekLive.outstandingCustomerDebts,
          supplierDebts: currentWeekLive.supplierDebts,
          topProducts: currentWeekLive.productsSold.slice(0, 8),
          previousWeekComparison: currentWeekLive.previousWeekComparison ?? null
        },
        recentClosedWeeks: closedWeeklyReports.slice(0, 4).map((w) => ({
          weekStartDate: w.weekStartDate,
          weekEndDate: w.weekEndDate,
          totalSales: w.totalSales,
          salesCount: w.salesCount,
          totalExpenses: w.totalExpenses,
          netProfit: w.netProfit,
          paymentsReceived: w.paymentsReceived,
          outstandingCustomerDebts: w.outstandingCustomerDebts,
          supplierDebts: w.supplierDebts,
          topSellingProduct: w.businessStats?.topSellingProduct || null
        }))
      },
      totals: Object.keys(clientTotals).length > 0 && Number(clientTotals.salesCount || 0) > 0 ? clientTotals : verifiedAllTimeTotals,
      verifiedAllTimeTotals,
      debtSummary: {
        customerDebts: {
          label: "MADENI YA WATEJA",
          totalAmount: currentWeekLive.outstandingCustomerDebts,
          openCount: currentWeekLive.unpaidCustomerDebtsCount,
          overdueAmount: round2Local(
            overdueCustomerDebts.reduce((a, d) => a + Number(d.remainingBalance || 0), 0)
          ),
          overdueCount: overdueCustomerDebts.length,
          topOpenDebts: openCustomerDebts.slice().sort((a, b) => Number(b.remainingBalance || 0) - Number(a.remainingBalance || 0)).slice(0, 5).map((d) => ({
            counterpartyName: d.counterpartyName,
            remainingBalance: Number(d.remainingBalance || 0),
            dueDate: d.dueDate,
            status: d.status
          }))
        },
        businessDebts: {
          label: "MADENI YA BIASHARA",
          totalAmount: currentWeekLive.supplierDebts,
          openCount: currentWeekLive.unpaidSupplierDebtsCount,
          overdueAmount: round2Local(
            overdueBusinessDebts.reduce((a, d) => a + Number(d.remainingBalance || 0), 0)
          ),
          topOpenDebts: openBusinessDebts.slice().sort((a, b) => Number(b.remainingBalance || 0) - Number(a.remainingBalance || 0)).slice(0, 5).map((d) => ({
            counterpartyName: d.counterpartyName,
            remainingBalance: Number(d.remainingBalance || 0),
            dueDate: d.dueDate,
            status: d.status
          }))
        },
        totalCreditSalesReceivables: creditSalesOutstanding,
        combinedDebtsTotal: round2Local(
          currentWeekLive.outstandingCustomerDebts + currentWeekLive.supplierDebts
        )
      },
      topProducts: Array.from(allTopMap.values()).sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue).slice(0, 8),
      lowStockProducts,
      expenseByCategory: Array.from(allExpenseCats.entries()).map(([category, amount]) => ({
        category,
        amount,
        percentage: allExp > 0 ? round2Local(amount / allExp * 100) : 0
      })).sort((a, b) => b.amount - a.amount).slice(0, 8),
      customersSummary: (() => {
        const spentByCustName = /* @__PURE__ */ new Map();
        for (const s of mergedSales) {
          const key = (s.customerName || "").trim().toLowerCase();
          if (key) spentByCustName.set(key, round2Local((spentByCustName.get(key) || 0) + Number(s.totalAmount || 0)));
        }
        const debtByCustName = /* @__PURE__ */ new Map();
        for (const d of openCustomerDebts) {
          const key = (d.counterpartyName || "").trim().toLowerCase();
          if (key) debtByCustName.set(key, round2Local((debtByCustName.get(key) || 0) + Number(d.remainingBalance || 0)));
        }
        const enriched = customers.map((c) => {
          const key = c.name.trim().toLowerCase();
          return {
            name: c.name,
            phone: c.phone || "",
            creditLimit: Number(c.creditLimit || 0),
            totalSpent: spentByCustName.get(key) || 0,
            outstandingBalance: debtByCustName.get(key) || 0
          };
        });
        return {
          totalCount: customers.length,
          withOutstandingBalanceCount: enriched.filter((c) => c.outstandingBalance > 0).length,
          topCustomers: enriched.slice().sort((a, b) => b.totalSpent - a.totalSpent || b.outstandingBalance - a.outstandingBalance).slice(0, 8)
        };
      })(),
      logisticsSummary: (() => {
        const nowEvalMs = Date.now();
        const staleThresholdMs = 3e5;
        const activeNonTerminal = shipments.filter(
          (s) => s.status !== "delivered" && s.status !== "cancelled" && s.status !== "returned"
        );
        const shipmentsMissingGpsCount = activeNonTerminal.filter(
          (s) => !s.lastGpsUpdateAt || typeof s.currentLat !== "number" || typeof s.currentLng !== "number"
        ).length;
        const shipmentsStaleGpsCount = activeNonTerminal.filter((s) => {
          if (!s.lastGpsUpdateAt) return false;
          const ms = Date.parse(s.lastGpsUpdateAt);
          return Number.isFinite(ms) && nowEvalMs - ms > staleThresholdMs;
        }).length;
        return {
          shipmentsTotal: shipments.length,
          shipmentsInTransit: shipments.filter((s) => s.status === "in_transit" || s.status === "out_for_delivery").length,
          shipmentsDelayed: shipments.filter((s) => s.status === "delayed").length,
          shipmentsDelivered: shipments.filter((s) => s.status === "delivered").length,
          shipmentsMissingGpsCount,
          shipmentsStaleGpsCount,
          activeShipments: shipments.filter((s) => s.status !== "delivered" && s.status !== "cancelled").slice(0, 8).map((s) => ({
            trackingCode: s.trackingCode,
            status: s.status,
            origin: s.origin,
            destination: s.destination,
            etaDate: s.estimatedDeliveryDate || s.scheduledDate || null,
            liveGpsEnabled: Boolean(s.liveGpsEnabled),
            lastGpsUpdateAt: s.lastGpsUpdateAt || null,
            hasCoordinates: typeof s.currentLat === "number" && typeof s.currentLng === "number"
          })),
          vehiclesTotal: vehicles.length,
          vehiclesOnlineOrMoving: vehicles.filter(
            (v) => v.operationalStatus === "moving" || v.gpsSignalHealth === "live"
          ).length,
          vehiclesGpsSignalLostCount: vehicles.filter(
            (v) => v.gpsSignalHealth === "gps_signal_lost" || v.operationalStatus === "gps_signal_lost"
          ).length,
          vehiclesOfflineCount: vehicles.filter(
            (v) => !v.gpsSignalHealth || v.gpsSignalHealth === "offline"
          ).length,
          vehiclesSample: vehicles.slice(0, 8).map((v) => ({
            registrationNumber: v.registration,
            vehicleType: v.vehicleType,
            operationalStatus: v.operationalStatus || v.status,
            gpsSignalHealth: v.gpsSignalHealth || "offline",
            lastSpeedKmh: v.lastSpeedKmh ?? null,
            lastGpsUpdateAt: v.lastGpsUpdateAt || null
          })),
          activeTripsCount: vehicleTrips.filter((t) => t.status === "active").length,
          gpsDevicesCount: gpsDevices.length,
          gpsDevicesOnlineCount: gpsDevices.filter((d) => d.connectionStatus === "online").length,
          liveLocationsCount: liveLocations.length,
          activeGeofencesCount: geofences.filter((g) => g.active !== false).length,
          geofencesSample: geofences.filter((g) => g.active !== false).slice(0, 6).map((g) => ({ name: g.name, radiusMeters: g.radiusMeters })),
          recentSecurityAlertsCount: securityAuditLogs.filter(
            (l) => l.severity === "high" || l.severity === "critical"
          ).length,
          satelliteImageryNote: "Satellite imagery (Esri World Imagery / NASA GIBS VIIRS) provides geographic/environmental context only and does NOT report live vehicle coordinates."
        };
      })()
    };
  }
  app.post("/api/notifications/generate-daily", async (req, res) => {
    const reqStart = Date.now();
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ error: "Authentication required to generate daily business reports." });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verifiedAccount = await verifyFirebaseIdToken(token);
      if (!verifiedAccount) {
        res.status(401).json({ error: "Invalid or expired authentication token." });
        return;
      }
      if (verifiedAccount.disabled) {
        res.status(403).json({ error: "Account has been disabled." });
        return;
      }
      if (!verifiedAccount.emailVerified) {
        res.status(403).json({ error: "Please verify your email address before generating daily reports." });
        return;
      }
      const parsedBody = generateDailyRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: "Invalid or missing business metrics payload." });
        return;
      }
      const body = parsedBody.data;
      const metrics = body.metrics;
      if (!metrics || !metrics.businessId || !metrics.businessName) {
        res.status(400).json({ error: "Missing grounded business metrics." });
        return;
      }
      if (metrics.ownerId !== verifiedAccount.uid) {
        const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
        const projectEnc = encodeURIComponent(firebaseConfig.projectId);
        const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
        const memberAccess = await verifyBusinessMemberPermission(
          firestoreBase,
          token,
          verifiedAccount.uid,
          metrics.businessId,
          "reports"
        );
        if (memberAccess.ok === false || memberAccess.ownerId !== metrics.ownerId) {
          const isUnavailable = memberAccess.ok === false && memberAccess.status === 503;
          res.status(isUnavailable ? 503 : 403).json({
            errorCode: isUnavailable ? "FIREBASE_ERROR" : "BUSINESS_ACCESS_DENIED",
            error: isUnavailable ? memberAccess.error : "Forbidden: Reports can only be generated for an authorized business."
          });
          return;
        }
      }
      const langCode = body.language && LANGUAGE_NAMES[body.language] ? body.language : "en";
      const result = await generateGroundedDailyInsights(
        metrics,
        langCode,
        computeRemainingAiBudget(reqStart)
      );
      res.json({
        aiInsights: result.aiInsights,
        model: result.model,
        language: langCode,
        generatedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
    } catch (error) {
      console.error("Daily Notification Report Error:", error);
      const { statusCode, message } = formatGeminiErrorResponse(
        error,
        "Unable to generate daily business report right now."
      );
      res.status(statusCode).json({ error: message });
    }
  });
  app.post("/api/alerts/advise", async (req, res) => {
    const reqStart = Date.now();
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ error: "Authentication required for Smart Alert advice." });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verifiedAccount = await verifyFirebaseIdToken(token);
      if (!verifiedAccount) {
        res.status(401).json({ error: "Invalid or expired authentication token." });
        return;
      }
      if (verifiedAccount.disabled || !verifiedAccount.emailVerified) {
        res.status(403).json({ error: "Verified active account required." });
        return;
      }
      const parsedBody = smartAlertAdviseSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: "Invalid Smart Alert analysis payload." });
        return;
      }
      const body = parsedBody.data;
      if (body.ownerId !== verifiedAccount.uid) {
        const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
        const projectEnc = encodeURIComponent(firebaseConfig.projectId);
        const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
        const memberAccess = await verifyBusinessMemberPermission(
          firestoreBase,
          token,
          verifiedAccount.uid,
          body.businessId
        );
        if (memberAccess.ok === false || memberAccess.ownerId !== body.ownerId) {
          const isUnavailable = memberAccess.ok === false && memberAccess.status === 503;
          res.status(isUnavailable ? 503 : 403).json({
            errorCode: isUnavailable ? "FIREBASE_ERROR" : "BUSINESS_ACCESS_DENIED",
            error: isUnavailable ? memberAccess.error : "Forbidden: Alert advisor can only analyze an authorized business."
          });
          return;
        }
      }
      const langCode = body.language && LANGUAGE_NAMES[body.language] ? body.language : "en";
      const isSw = langCode === "sw";
      const currency = (body.currency || "TZS").trim().slice(0, 8);
      const snapshot = body.snapshot;
      const counts = snapshot.countsBySeverity || {};
      const debtPortfolio = snapshot.debtPortfolio || {};
      const unifiedDebtMetrics = snapshot.unifiedDebtMetrics || {};
      const debtReminders = Array.isArray(snapshot.debtReminders) ? snapshot.debtReminders : [];
      const obligations = snapshot.obligationsSummary || {};
      const lowStockCount = Number(snapshot.lowStockCount || 0);
      const expiringCount = Number(snapshot.expiringCount || 0);
      const overdueDebtAmt = Number(unifiedDebtMetrics.overdueAmount ?? debtPortfolio.overdueAmount ?? 0);
      const totalDebtAmt = Number(unifiedDebtMetrics.totalCustomerDebts ?? debtPortfolio.totalCustomerDebts ?? 0);
      const totalBusinessDebtAmt = Number(unifiedDebtMetrics.totalBusinessDebts || 0);
      const overdueObligAmt = Number(obligations.overdueAmount || 0);
      const deterministicFallback = () => {
        const criticalCount = Number(counts.critical || 0);
        const warningCount = Number(counts.warning || 0);
        const riskLevel = criticalCount > 0 || overdueDebtAmt > 0 || overdueObligAmt > 0 ? "high" : warningCount > 0 || lowStockCount > 0 || expiringCount > 0 || totalBusinessDebtAmt > 0 ? "medium" : "low";
        const actions = [];
        for (const rem of debtReminders.slice(0, 2)) {
          const msg = typeof rem.message === "string" ? rem.message.trim() : "";
          if (msg) actions.push(msg);
        }
        if (overdueDebtAmt > 0 && actions.length === 0) {
          actions.push(
            isSw ? `Fuatilia madeni yaliyochelewa ya wateja (${overdueDebtAmt.toLocaleString()} ${currency}) leo.` : `Follow up overdue customer receivables (${overdueDebtAmt.toLocaleString()} ${currency}) today.`
          );
        }
        if (overdueObligAmt > 0 || totalBusinessDebtAmt > 0) {
          const payAmt = overdueObligAmt > 0 ? overdueObligAmt : totalBusinessDebtAmt;
          actions.push(
            isSw ? `Kagua madeni ya biashara yanayopaswa kulipwa (${payAmt.toLocaleString()} ${currency}) kuepuka faini.` : `Review business debt obligations (${payAmt.toLocaleString()} ${currency}) to avoid late penalties.`
          );
        }
        if (expiringCount > 0) {
          actions.push(
            isSw ? `Panga ofa au mauzo ya haraka kwa bidhaa ${expiringCount} zinazokaribia kuisha muda.` : `Run targeted discounts or bundle offers for ${expiringCount} expiring product(s).`
          );
        }
        if (lowStockCount > 0) {
          actions.push(
            isSw ? `Agiza stoo mpya kwa bidhaa ${lowStockCount} zenye akiba ndogo.` : `Create replenishment purchase orders for ${lowStockCount} low-stock item(s).`
          );
        }
        if (actions.length === 0) {
          actions.push(
            isSw ? "Endelea kufuatilia mauzo ya kila siku, stoo, na makusanyo ya wateja." : "Continue logging daily sales, inventory checks, and customer collections consistently."
          );
        }
        const summary = body.focusAlert ? isSw ? `${body.focusAlert.title}: ${body.focusAlert.message} Kagua kumbukumbu za ${body.businessName} na utekeleze hatua za kipaumbele hapa chini.` : `${body.focusAlert.title}: ${body.focusAlert.message} Review ${body.businessName} records and execute the prioritized actions below.` : isSw ? `Kwa ${body.businessName}: Kuna tahadhari ${criticalCount} za dharura, madeni ya wateja ya ${totalDebtAmt.toLocaleString()} ${currency}, na madeni ya biashara ya ${totalBusinessDebtAmt.toLocaleString()} ${currency}. Zingatia vipaumbele vifuatavyo.` : `For ${body.businessName}: There are ${criticalCount} critical alert(s), ${totalDebtAmt.toLocaleString()} ${currency} in customer receivables, and ${totalBusinessDebtAmt.toLocaleString()} ${currency} in business debts.`;
        return {
          summary,
          immediateActions: actions.slice(0, 4),
          riskLevel,
          model: "deterministic-smart-alerts-engine"
        };
      };
      if (getResolvedGeminiApiKeys().length === 0) {
        res.json(deterministicFallback());
        return;
      }
      const targetLangName = LANGUAGE_NAMES[langCode] || "English";
      const systemInstruction = [
        "You are NEXORA AI Smart Business Alerts Advisor.",
        `Respond strictly in ${targetLangName}.`,
        "RULES:",
        "1. Use ONLY exact numbers, product names, customer names, and dates present in the provided JSON snapshot.",
        "2. NEVER invent missing values, fake bills, or unverified metrics.",
        "3. Provide clear, practical, executive actions prioritized by cashflow and operational urgency.",
        "4. Output strictly valid JSON matching the requested schema."
      ].join("\n");
      const prompt = [
        `Business: ${body.businessName} (${currency})`,
        body.focusAlert ? `Focused Alert:
${JSON.stringify(body.focusAlert)}` : "",
        `Verified Snapshot:
${JSON.stringify(snapshot).slice(0, 9e3)}`
      ].filter(Boolean).join("\n\n");
      try {
        const aiRes = await runGeminiGenerateContent(
          {
            model: "gemini-4-hydrogen",
            contents: prompt,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  summary: { type: Type.STRING },
                  immediateActions: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING }
                  },
                  riskLevel: { type: Type.STRING, enum: ["high", "medium", "low"] }
                },
                required: ["summary", "immediateActions", "riskLevel"]
              }
            }
          },
          { totalBudgetMs: computeRemainingAiBudget(reqStart) }
        );
        const parsed = parseGeminiJsonPayload((aiRes.text || "").trim());
        if (!parsed.summary || !Array.isArray(parsed.immediateActions) || parsed.immediateActions.length === 0) {
          res.json(deterministicFallback());
          return;
        }
        const riskLevel = parsed.riskLevel === "high" || parsed.riskLevel === "low" ? parsed.riskLevel : "medium";
        res.json({
          summary: String(parsed.summary).slice(0, 1200),
          immediateActions: parsed.immediateActions.map((s) => String(s).slice(0, 300)).slice(0, 5),
          riskLevel,
          model: "gemini-4-hydrogen"
        });
      } catch (aiErr) {
        const formatted = formatGeminiErrorResponse(aiErr, "Fallback activated");
        console.warn(
          `[NEXORA Smart Alerts AI] Using deterministic fallback (${formatted.statusCode}/${formatted.errorCode}): ${formatted.message}`
        );
        res.json(deterministicFallback());
      }
    } catch (error) {
      console.error("Smart Alert AI Advisor Error:", error);
      res.status(500).json({ error: "Unable to analyze smart alert right now." });
    }
  });
  const handleCronRun = async (req, res) => {
    const cronSecret = process.env.CRON_SECRET?.trim();
    const authHeader = req.headers.authorization || "";
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    let authorized = false;
    if (cronSecret && bearer && timingSafeSecretEqual(bearer, cronSecret)) {
      authorized = true;
    } else if (!cronSecret) {
      const adminCheck = await verifyAdminAccount(authHeader);
      if (adminCheck.ok) {
        authorized = true;
      }
    }
    if (!authorized) {
      res.status(401).json({ error: "Unauthorized: Valid CRON_SECRET or admin Bearer token required." });
      return;
    }
    const saJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
    if (!saJson) {
      res.json({
        ok: true,
        mode: "cloud_functions_primary",
        processed: 0,
        message: "FIREBASE_SERVICE_ACCOUNT_JSON is not set on this Node host; scheduled automation runs via Firebase Cloud Functions.",
        checkedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
      return;
    }
    const accessToken = await mintGoogleServiceAccessToken(saJson);
    if (!accessToken) {
      res.status(500).json({ error: "Failed to authenticate Firebase Admin service account." });
      return;
    }
    try {
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const baseDocPath = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId || "(default)"}/documents`;
      const runStructuredQuery = async (structuredQuery, parentSubpath = "") => {
        const cleanParent = parentSubpath ? `/${parentSubpath.replace(/^\/+/, "")}` : "";
        const targetQueryUrl = `https://firestore.googleapis.com/v1/${baseDocPath}${cleanParent}:runQuery`;
        const r = await fetch(targetQueryUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`
          },
          body: JSON.stringify({ structuredQuery })
        });
        if (!r.ok) return [];
        const rows = await r.json();
        return rows.filter((row) => row.document?.name).map((row) => ({
          id: row.document.name.split("/").pop() || "",
          data: decodeFirestoreFields(row.document.fields)
        }));
      };
      const getSingleDoc = async (collectionId, docId) => {
        const r = await fetch(
          `https://firestore.googleapis.com/v1/${baseDocPath}/${encodeURIComponent(collectionId)}/${encodeURIComponent(docId)}`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${accessToken}`
            }
          }
        );
        if (!r.ok) return null;
        const docJson = await r.json();
        return decodeFirestoreFields(docJson.fields);
      };
      const commitWritesChunked = async (allWrites) => {
        if (allWrites.length === 0) return true;
        for (let i = 0; i < allWrites.length; i += 450) {
          const chunk = allWrites.slice(i, i + 450);
          const commitRes = await fetch(
            `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${dbId}/documents:commit`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${accessToken}`
              },
              body: JSON.stringify({ writes: chunk })
            }
          );
          if (!commitRes.ok) return false;
        }
        return true;
      };
      const prefsDocs = await runStructuredQuery({
        from: [{ collectionId: "notification_preferences" }],
        where: {
          fieldFilter: {
            field: { fieldPath: "enabled" },
            op: "EQUAL",
            value: { booleanValue: true }
          }
        }
      });
      const now = /* @__PURE__ */ new Date();
      let processed = 0;
      let pushesSent = 0;
      for (const prefItem of prefsDocs) {
        const pref = prefItem.data;
        const ownerId = String(pref.ownerId || "");
        const businessId = String(pref.businessId || "");
        const timezone = String(pref.timezone || DEFAULT_TIMEZONE);
        const preferredTime = String(pref.preferredTime || DEFAULT_DAILY_NOTIFICATION_TIME);
        const lastSentDate = typeof pref.lastSentDate === "string" ? pref.lastSentDate : void 0;
        const morningCheck = isDailySlotDue({
          enabled: pref.morningEnabled !== false,
          targetTime: typeof pref.morningTime === "string" ? pref.morningTime : DEFAULT_MORNING_TIME,
          defaultTime: DEFAULT_MORNING_TIME,
          timezone,
          lastSentDate: typeof pref.lastMorningSentDate === "string" ? pref.lastMorningSentDate : void 0,
          now
        });
        const eveningCheck = isDailySlotDue({
          enabled: pref.eveningEnabled !== false,
          targetTime: typeof pref.eveningTime === "string" ? pref.eveningTime : DEFAULT_EVENING_TIME,
          defaultTime: DEFAULT_EVENING_TIME,
          timezone,
          lastSentDate: typeof pref.lastEveningSentDate === "string" ? pref.lastEveningSentDate : void 0,
          now
        });
        const dailyDue = isScheduleDue(preferredTime, timezone, lastSentDate, now);
        if (!ownerId || !businessId || !dailyDue && !morningCheck.due && !eveningCheck.due) {
          continue;
        }
        const [ownerDoc, bizDoc] = await Promise.all([
          getSingleDoc("users", ownerId),
          getSingleDoc("businesses", businessId)
        ]);
        if (ownerDoc && ownerDoc.accountStatus === "suspended") {
          continue;
        }
        if (!bizDoc || String(bizDoc.ownerId || "") !== ownerId) {
          continue;
        }
        const effectiveTimezone = String(pref.timezone || bizDoc.timezone || DEFAULT_TIMEZONE);
        const effectiveCurrency = String(bizDoc.currency || pref.currency || "USD");
        const effectiveLang = normalizePushLanguage(pref.language || bizDoc.language);
        const effectiveBizName = String(bizDoc.name || pref.businessName || "NEXORA Business");
        const quietHours = pref.quietHours && typeof pref.quietHours === "object" ? pref.quietHours : void 0;
        const quietActive = isQuietHoursActive(now, effectiveTimezone, quietHours);
        const ownerFilter = {
          compositeFilter: {
            op: "AND",
            filters: [
              { fieldFilter: { field: { fieldPath: "ownerId" }, op: "EQUAL", value: { stringValue: ownerId } } },
              { fieldFilter: { field: { fieldPath: "businessId" }, op: "EQUAL", value: { stringValue: businessId } } }
            ]
          }
        };
        const [
          productsDocs,
          subSalesDocs,
          topSalesDocs,
          expensesDocs,
          incomesDocs,
          purchasesDocs,
          shipmentsDocs,
          cropsDocs,
          customersDocs,
          debtsDocs,
          debtPaymentsDocs,
          existingNotifDocs,
          stockMovementDocs,
          existingWeeklyDocs,
          ordersDocs
        ] = await Promise.all([
          runStructuredQuery({ from: [{ collectionId: "products" }], where: ownerFilter }),
          runStructuredQuery(
            { from: [{ collectionId: "sales" }] },
            `businesses/${encodeURIComponent(businessId)}`
          ),
          runStructuredQuery({ from: [{ collectionId: "sales" }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: "expenses" }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: "incomes" }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: "purchases" }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: "shipments" }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: "crops" }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: "customers" }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: "debts" }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: "debt_payments" }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: "business_notifications" }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: "stock_movements" }], where: ownerFilter }),
          runStructuredQuery({ from: [{ collectionId: "weekly_business_reports" }], where: ownerFilter }),
          runStructuredQuery({
            from: [{ collectionId: "marketplace_orders" }],
            where: {
              fieldFilter: {
                field: { fieldPath: "sellerBusinessId" },
                op: "EQUAL",
                value: { stringValue: businessId }
              }
            }
          })
        ]);
        const mergedSales = mergeSalesRecords(
          subSalesDocs.map((d) => ({ ...d.data, id: String(d.data.id || d.id) })),
          topSalesDocs.map((d) => ({ ...d.data, id: String(d.data.id || d.id) }))
        );
        const metrics = computeDailyBusinessMetrics({
          businessId,
          businessName: effectiveBizName,
          ownerId,
          currency: effectiveCurrency,
          timezone: effectiveTimezone,
          products: productsDocs.map((d) => d.data),
          sales: mergedSales,
          expenses: expensesDocs.map((d) => d.data),
          incomes: incomesDocs.map((d) => d.data),
          purchases: purchasesDocs.map((d) => d.data),
          shipments: shipmentsDocs.map((d) => d.data),
          crops: cropsDocs.map((d) => d.data)
        });
        const { aiInsights, model } = await generateGroundedDailyInsights(metrics, effectiveLang);
        const dateCompact = metrics.reportDate.replace(/-/g, "");
        const reportId = `rep_${businessId}_${dateCompact}`;
        const latestReportObj = {
          id: reportId,
          businessId,
          ownerId,
          reportDate: metrics.reportDate,
          reportPeriod: metrics.reportPeriod,
          timezone: metrics.timezone,
          currency: effectiveCurrency,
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
          stockForecastSummary: metrics.stockForecastSummary,
          importantChanges: metrics.importantChanges.slice(0, 15),
          aiInsights,
          model,
          generationSource: "scheduled_cron"
        };
        const smartEval = evaluateSmartBusinessAlerts({
          business: {
            ...bizDoc,
            id: businessId,
            ownerId,
            name: effectiveBizName,
            currency: effectiveCurrency,
            timezone: effectiveTimezone
          },
          ownerId,
          products: productsDocs.map((d) => d.data),
          sales: mergedSales,
          debts: debtsDocs.map((d) => d.data),
          debtPayments: debtPaymentsDocs.map((d) => d.data),
          purchases: purchasesDocs.map((d) => d.data),
          expenses: expensesDocs.map((d) => d.data),
          incomes: incomesDocs.map((d) => d.data),
          shipments: shipmentsDocs.map((d) => d.data),
          customers: customersDocs.map((d) => d.data),
          latestReport: latestReportObj,
          preferences: pref,
          language: effectiveLang,
          now
        });
        const existingNotifs = existingNotifDocs.map((d) => ({
          ...d.data,
          id: String(d.data.id || d.id)
        }));
        const reconcilePlan = reconcileSmartAlerts({
          businessId,
          candidates: smartEval.alerts,
          existing: existingNotifs,
          nowIso: now.toISOString()
        });
        const existingNotifMap = new Map(existingNotifs.map((n) => [n.id, n]));
        const writes = [
          {
            update: {
              name: `${baseDocPath}/daily_business_reports/${reportId}`,
              fields: toFirestoreValue({
                id: reportId,
                businessId,
                ownerId,
                reportDate: metrics.reportDate,
                reportPeriod: metrics.reportPeriod,
                timezone: metrics.timezone,
                currency: metrics.currency,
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
                  alerts: metrics.debtSummary.alerts.slice(0, 30)
                },
                stockForecasts: metrics.stockForecasts.slice(0, 50),
                slowMovingProducts: metrics.slowMovingProducts.slice(0, 30),
                stockForecastSummary: metrics.stockForecastSummary,
                importantChanges: metrics.importantChanges.slice(0, 15),
                aiInsights,
                model,
                generationSource: "scheduled_cron"
              }).mapValue.fields
            },
            updateTransforms: [
              { fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" },
              { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }
            ]
          },
          {
            update: {
              name: `${baseDocPath}/notification_preferences/${prefItem.id}`,
              fields: {
                lastSentDate: { stringValue: metrics.reportDate }
              }
            },
            updateMask: { fieldPaths: ["lastSentDate"] },
            updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
          }
        ];
        const appendSmartNotifWrite = (item, isNew) => {
          const payload = {
            id: item.id,
            ownerId,
            businessId,
            reportId: item.reportId,
            reportDate: item.reportDate,
            category: item.category,
            severity: item.severity,
            priority: item.priority,
            status: item.status || "active",
            title: item.title.slice(0, 180),
            message: item.message.slice(0, 600),
            route: item.route,
            isRead: Boolean(item.isRead),
            pushDelivered: Boolean(item.pushDelivered)
          };
          if (item.shipmentId) payload.shipmentId = item.shipmentId;
          if (item.reportPeriod) payload.reportPeriod = item.reportPeriod;
          if (item.relatedEntityType) payload.relatedEntityType = item.relatedEntityType;
          if (item.relatedEntityId) payload.relatedEntityId = item.relatedEntityId;
          if (item.businessName) payload.businessName = item.businessName;
          if (item.recommendedAction) payload.recommendedAction = item.recommendedAction.slice(0, 400);
          if (item.fingerprint) payload.fingerprint = item.fingerprint.slice(0, 200);
          if (typeof item.metricValue === "number" && Number.isFinite(item.metricValue)) {
            payload.metricValue = item.metricValue;
          }
          if (item.currency) payload.currency = item.currency;
          if (item.dueDate && item.dueDate.length >= 8) payload.dueDate = item.dueDate;
          writes.push({
            update: {
              name: `${baseDocPath}/business_notifications/${item.id}`,
              fields: toFirestoreValue(payload).mapValue.fields
            },
            updateTransforms: [
              ...isNew ? [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }] : [],
              { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }
            ]
          });
        };
        for (const item of reconcilePlan.toCreate) {
          appendSmartNotifWrite(item, true);
        }
        for (const item of reconcilePlan.toUpdate) {
          appendSmartNotifWrite(item, false);
        }
        for (const item of reconcilePlan.toResolve) {
          writes.push({
            update: {
              name: `${baseDocPath}/business_notifications/${item.id}`,
              fields: toFirestoreValue({
                status: "resolved",
                resolvedAtIso: (item.resolvedAtIso || now.toISOString()).slice(0, 40),
                resolvedBy: "system_auto"
              }).mapValue.fields
            },
            updateMask: { fieldPaths: ["status", "resolvedAtIso", "resolvedBy"] },
            updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
          });
        }
        const categories = pref.categories || {
          dailySummary: true,
          salesReports: true,
          lowStock: true,
          expenseAlerts: true,
          payments: true
        };
        const dailyNotifs = buildNotificationPayloadsFromReport(
          metrics,
          reportId,
          categories,
          effectiveLang,
          now
        ).filter((n) => n.category === "daily_summary");
        for (const notif of dailyNotifs) {
          const prev = existingNotifMap.get(notif.id);
          writes.push({
            update: {
              name: `${baseDocPath}/business_notifications/${notif.id}`,
              fields: toFirestoreValue({
                id: notif.id,
                ownerId,
                businessId,
                reportId,
                reportDate: metrics.reportDate,
                reportPeriod: notif.reportPeriod,
                category: notif.category,
                severity: notif.severity,
                priority: notif.priority,
                status: prev?.status || "active",
                title: notif.title.slice(0, 180),
                message: notif.message.slice(0, 600),
                route: notif.route,
                isRead: Boolean(prev?.isRead),
                pushDelivered: Boolean(prev?.pushDelivered)
              }).mapValue.fields
            },
            updateTransforms: [
              ...!prev ? [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }] : [],
              { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }
            ]
          });
        }
        const weeklyTimezone = resolveWeeklyCycleTimezone(effectiveTimezone);
        const bizProductsList = productsDocs.map((d) => ({
          ...d.data,
          id: String(d.data.id || d.id)
        }));
        const bizExpensesList = expensesDocs.map((d) => ({
          ...d.data,
          id: String(d.data.id || d.id)
        }));
        const bizIncomesList = incomesDocs.map((d) => ({
          ...d.data,
          id: String(d.data.id || d.id)
        }));
        const bizPurchasesList = purchasesDocs.map((d) => ({
          ...d.data,
          id: String(d.data.id || d.id)
        }));
        const bizDebtsList = debtsDocs.map((d) => ({
          ...d.data,
          id: String(d.data.id || d.id)
        }));
        const bizDebtPaymentsList = debtPaymentsDocs.map((d) => ({
          ...d.data,
          id: String(d.data.id || d.id)
        }));
        const bizStockMovementsList = stockMovementDocs.map((d) => ({
          ...d.data,
          id: String(d.data.id || d.id)
        }));
        const existingClosedWeekly = existingWeeklyDocs.map((d) => ({
          ...d.data,
          id: String(d.data.id || d.id)
        })).filter((r) => r.status === "closed");
        const weeklyDiscovery = findWeeksNeedingClosureOrSync({
          businessId,
          businessCreatedAt: bizDoc.createdAt,
          sales: mergedSales,
          expenses: bizExpensesList,
          incomes: bizIncomesList,
          purchases: bizPurchasesList,
          debtPayments: bizDebtPaymentsList,
          stockMovements: bizStockMovementsList,
          existingClosedReports: existingClosedWeekly,
          referenceDate: now,
          timezone: weeklyTimezone,
          maxCatchupWeeks: 8
        });
        const weeklyByStart = new Map(existingClosedWeekly.map((r) => [r.weekStartDate, r]));
        for (const weekStartDate of [...weeklyDiscovery.missingWeekStarts].sort((a, b) => a.localeCompare(b))) {
          const prevWeekStart = addDaysToIsoDate(weekStartDate, -7);
          const prevWeekly = weeklyByStart.get(prevWeekStart) || null;
          const computedWeekly = computeWeeklyBusinessReport({
            businessId,
            ownerId,
            businessName: effectiveBizName,
            currency: effectiveCurrency,
            timezone: weeklyTimezone,
            weekStartDate,
            status: "closed",
            generationSource: "scheduled_cron",
            sales: mergedSales,
            expenses: bizExpensesList,
            incomes: bizIncomesList,
            purchases: bizPurchasesList,
            products: bizProductsList,
            debts: bizDebtsList,
            debtPayments: bizDebtPaymentsList,
            stockMovements: bizStockMovementsList,
            previousWeekReport: prevWeekly,
            closedAtIso: now.toISOString(),
            syncRevision: 1
          });
          computedWeekly.aiInsights = buildFallbackWeeklyAiAnalysis(
            computedWeekly,
            effectiveLang === "sw" || effectiveLang === "fr" ? effectiveLang : "en"
          );
          weeklyByStart.set(weekStartDate, computedWeekly);
          const wDocId = buildWeeklyReportDocId(businessId, weekStartDate);
          writes.push({
            update: {
              name: `${baseDocPath}/weekly_business_reports/${wDocId}`,
              fields: toFirestoreValue(computedWeekly).mapValue.fields
            },
            updateTransforms: [
              { fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" },
              { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }
            ]
          });
          const weekNotifId = `notif_${businessId}_weekly_${weekStartDate.replace(/-/g, "")}`;
          if (!existingNotifMap.has(weekNotifId)) {
            const wTitle = effectiveLang === "sw" ? `Ripoti ya Wiki Imefungwa (${computedWeekly.weekStartDate} \u2013 ${computedWeekly.weekEndDate})` : effectiveLang === "fr" ? `Rapport hebdomadaire cl\xF4tur\xE9 (${computedWeekly.weekStartDate} \u2013 ${computedWeekly.weekEndDate})` : `Weekly Report Closed (${computedWeekly.weekStartDate} \u2013 ${computedWeekly.weekEndDate})`;
            const fmtWeeklyMoney = (amt, cur) => `${cur} ${Math.round(Number(amt) || 0).toLocaleString("en-US")}`;
            const wMsg = effectiveLang === "sw" ? `${effectiveBizName}: Mauzo ${fmtWeeklyMoney(computedWeekly.totalSales, effectiveCurrency)}, Matumizi ${fmtWeeklyMoney(computedWeekly.totalExpenses, effectiveCurrency)}, Faida ${fmtWeeklyMoney(computedWeekly.netProfit, effectiveCurrency)}.` : effectiveLang === "fr" ? `${effectiveBizName} : Ventes ${fmtWeeklyMoney(computedWeekly.totalSales, effectiveCurrency)}, D\xE9penses ${fmtWeeklyMoney(computedWeekly.totalExpenses, effectiveCurrency)}, B\xE9n\xE9fice net ${fmtWeeklyMoney(computedWeekly.netProfit, effectiveCurrency)}.` : `${effectiveBizName}: Sales ${fmtWeeklyMoney(computedWeekly.totalSales, effectiveCurrency)}, Expenses ${fmtWeeklyMoney(computedWeekly.totalExpenses, effectiveCurrency)}, Net Profit ${fmtWeeklyMoney(computedWeekly.netProfit, effectiveCurrency)}.`;
            writes.push({
              update: {
                name: `${baseDocPath}/business_notifications/${weekNotifId}`,
                fields: toFirestoreValue({
                  id: weekNotifId,
                  ownerId,
                  businessId,
                  businessName: effectiveBizName,
                  reportId: wDocId,
                  reportDate: metrics.reportDate,
                  reportPeriod: `${computedWeekly.weekStartDate} \u2013 ${computedWeekly.weekEndDate}`,
                  category: "business_report",
                  severity: computedWeekly.netProfit < 0 ? "warning" : "info",
                  priority: computedWeekly.netProfit < 0 ? "medium" : "low",
                  status: "active",
                  title: wTitle.slice(0, 180),
                  message: wMsg.slice(0, 600),
                  route: "/reports?section=weekly",
                  isRead: false,
                  pushDelivered: false
                }).mapValue.fields
              },
              updateTransforms: [
                { fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" },
                { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }
              ]
            });
          }
        }
        const localClock = getLocalClockParts(now, effectiveTimezone);
        const yesterdayKey = shiftIsoDate(localClock.dateKey, -1);
        const extractLocalDateKey = (rawVal) => {
          const s = typeof rawVal === "string" ? rawVal.trim() : "";
          if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
          if (!s) return "";
          const parsed = new Date(s);
          if (Number.isNaN(parsed.getTime())) return "";
          return getLocalClockParts(parsed, effectiveTimezone).dateKey;
        };
        const activeDebts = bizDebtsList.filter((d) => {
          const rem = Number(d.remainingBalance ?? 0);
          return d.status !== "paid" && rem > 5e-3;
        });
        const outstandingDebtTotal = activeDebts.reduce(
          (acc, d) => acc + Number(d.remainingBalance ?? 0),
          0
        );
        const reminderWindowDate = shiftIsoDate(
          localClock.dateKey,
          Math.max(1, Number(pref.paymentReminderDays ?? 3))
        );
        const overdueDebtsCount = activeDebts.filter(
          (d) => typeof d.dueDate === "string" && d.dueDate.length >= 10 && d.dueDate.slice(0, 10) < localClock.dateKey
        ).length;
        const approachingDebtsCount = activeDebts.filter(
          (d) => typeof d.dueDate === "string" && d.dueDate.length >= 10 && d.dueDate.slice(0, 10) >= localClock.dateKey && d.dueDate.slice(0, 10) <= reminderWindowDate
        ).length;
        const pendingOrdersCount = ordersDocs.filter((o) => {
          const st = String(o.data.status || "").toLowerCase();
          return st === "pending" || st === "new" || st === "awaiting_confirmation" || st === "processing";
        }).length;
        const ordersTodayCount = ordersDocs.filter(
          (o) => extractLocalDateKey(o.data.createdAt || o.data.orderDate) === localClock.dateKey
        ).length;
        const activeShipmentsCount = shipmentsDocs.filter((s) => {
          const st = String(s.data.status || "").toLowerCase();
          return st !== "delivered" && st !== "cancelled" && st !== "returned";
        }).length;
        const delayedShipmentsCount = shipmentsDocs.filter((s) => {
          const st = String(s.data.status || "").toLowerCase();
          return st === "delayed" || st === "exception" || st === "failed_delivery";
        }).length;
        const shipmentsUpdatedToday = shipmentsDocs.filter(
          (s) => extractLocalDateKey(s.data.updatedAt || s.data.createdAt) === localClock.dateKey
        ).length;
        const stockMovementsToday = bizStockMovementsList.filter(
          (m) => extractLocalDateKey(m.date || m.createdAt) === localClock.dateKey
        ).length;
        const debtPaymentsToday = bizDebtPaymentsList.filter(
          (p) => extractLocalDateKey(p.paymentDate || p.createdAt) === localClock.dateKey
        );
        const debtPaymentsReceivedToday = debtPaymentsToday.reduce(
          (acc, p) => acc + Number(p.amount || 0),
          0
        );
        const prevSalesItems = mergedSales.filter(
          (s) => extractLocalDateKey(s.saleDate || s.createdAt) === yesterdayKey
        );
        const todaySalesItems = mergedSales.filter(
          (s) => extractLocalDateKey(s.saleDate || s.createdAt) === localClock.dateKey
        );
        const todayExpensesItems = bizExpensesList.filter(
          (e) => extractLocalDateKey(e.expenseDate || e.createdAt) === localClock.dateKey
        );
        const briefingPushCandidates = [];
        const prefDateUpdates = {};
        const prefMaskPaths = [];
        if (morningCheck.due) {
          const morningBrief = buildMorningBriefing({
            businessId,
            businessName: effectiveBizName,
            currency: effectiveCurrency,
            language: effectiveLang,
            reportDate: localClock.dateKey,
            previousDate: yesterdayKey,
            previousDaySalesTotal: mergedSales.length === 0 ? null : prevSalesItems.reduce((acc, s) => acc + Number(s.totalAmount ?? 0), 0),
            previousDaySalesCount: prevSalesItems.length,
            outstandingDebtTotal,
            outstandingDebtCount: activeDebts.length,
            approachingDebtsCount,
            overdueDebtsCount,
            lowStockCount: metrics.lowStockProducts.length,
            outOfStockCount: metrics.outOfStockCount,
            pendingOrdersCount,
            activeShipmentsCount,
            delayedShipmentsCount
          });
          if (!existingNotifMap.has(morningBrief.id)) {
            writes.push({
              update: {
                name: `${baseDocPath}/business_notifications/${morningBrief.id}`,
                fields: toFirestoreValue({
                  id: morningBrief.id,
                  ownerId,
                  businessId,
                  businessName: effectiveBizName,
                  reportId,
                  reportDate: morningBrief.reportDate,
                  reportPeriod: `morning:${morningBrief.reportDate}`,
                  category: morningBrief.category,
                  severity: morningBrief.severity,
                  priority: morningBrief.priority,
                  status: "active",
                  title: morningBrief.title,
                  message: morningBrief.message,
                  route: morningBrief.route,
                  fingerprint: morningBrief.fingerprint,
                  isRead: false,
                  pushDelivered: false
                }).mapValue.fields
              },
              updateTransforms: [
                { fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" },
                { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }
              ]
            });
            briefingPushCandidates.push({
              id: morningBrief.id,
              ownerId,
              businessId,
              businessName: effectiveBizName,
              reportId,
              reportDate: morningBrief.reportDate,
              category: "daily_summary",
              severity: morningBrief.severity,
              priority: morningBrief.priority,
              title: morningBrief.title,
              message: morningBrief.message,
              route: morningBrief.route,
              isRead: false,
              pushDelivered: false,
              pushBodyOverride: morningBrief.pushBody,
              fingerprint: morningBrief.fingerprint
            });
          }
          prefDateUpdates.lastMorningSentDate = { stringValue: localClock.dateKey };
          prefMaskPaths.push("lastMorningSentDate");
        }
        if (eveningCheck.due) {
          const eveningBrief = buildEveningSummary({
            businessId,
            businessName: effectiveBizName,
            currency: effectiveCurrency,
            language: effectiveLang,
            reportDate: localClock.dateKey,
            salesTotal: mergedSales.length === 0 ? null : todaySalesItems.reduce((acc, s) => acc + Number(s.totalAmount ?? 0), 0),
            salesCount: todaySalesItems.length,
            expensesTotal: bizExpensesList.length === 0 ? null : todayExpensesItems.reduce((acc, e) => acc + Number(e.amount ?? 0), 0),
            expensesCount: todayExpensesItems.length,
            debtPaymentsReceivedToday,
            debtPaymentsCountToday: debtPaymentsToday.length,
            outstandingDebtTotal,
            lowStockCount: metrics.lowStockProducts.length,
            stockMovementsToday,
            ordersTodayCount,
            shipmentsUpdatedToday
          });
          if (!existingNotifMap.has(eveningBrief.id)) {
            writes.push({
              update: {
                name: `${baseDocPath}/business_notifications/${eveningBrief.id}`,
                fields: toFirestoreValue({
                  id: eveningBrief.id,
                  ownerId,
                  businessId,
                  businessName: effectiveBizName,
                  reportId,
                  reportDate: eveningBrief.reportDate,
                  reportPeriod: `evening:${eveningBrief.reportDate}`,
                  category: eveningBrief.category,
                  severity: eveningBrief.severity,
                  priority: eveningBrief.priority,
                  status: "active",
                  title: eveningBrief.title,
                  message: eveningBrief.message,
                  route: eveningBrief.route,
                  fingerprint: eveningBrief.fingerprint,
                  isRead: false,
                  pushDelivered: false
                }).mapValue.fields
              },
              updateTransforms: [
                { fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" },
                { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }
              ]
            });
            briefingPushCandidates.push({
              id: eveningBrief.id,
              ownerId,
              businessId,
              businessName: effectiveBizName,
              reportId,
              reportDate: eveningBrief.reportDate,
              category: "daily_summary",
              severity: eveningBrief.severity,
              priority: eveningBrief.priority,
              title: eveningBrief.title,
              message: eveningBrief.message,
              route: eveningBrief.route,
              isRead: false,
              pushDelivered: false,
              pushBodyOverride: eveningBrief.pushBody,
              fingerprint: eveningBrief.fingerprint
            });
          }
          prefDateUpdates.lastEveningSentDate = { stringValue: localClock.dateKey };
          prefMaskPaths.push("lastEveningSentDate");
        }
        if (prefMaskPaths.length > 0) {
          writes.push({
            update: {
              name: `${baseDocPath}/notification_preferences/${prefItem.id}`,
              fields: prefDateUpdates
            },
            updateMask: { fieldPaths: prefMaskPaths },
            updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
          });
        }
        const commitOk = await commitWritesChunked(writes);
        if (commitOk) {
          processed += 1;
          const prefCats = pref.categories || {};
          const pushCandidates = [
            ...briefingPushCandidates,
            ...[...reconcilePlan.toCreate, ...reconcilePlan.toUpdate].filter(
              (n) => !n.isRead && !n.pushDelivered && isNotificationCategoryEnabled(n.category, prefCats) && (n.severity === "critical" || n.severity === "warning" || n.severity === "upcoming")
            )
          ].slice(0, 5);
          if (pushCandidates.length === 0 && dailyNotifs[0]) {
            const prevDaily = existingNotifMap.get(dailyNotifs[0].id);
            if (!prevDaily?.pushDelivered && !prevDaily?.isRead && isNotificationCategoryEnabled(dailyNotifs[0].category, prefCats)) {
              pushCandidates.push({
                id: dailyNotifs[0].id,
                ownerId,
                businessId,
                businessName: effectiveBizName,
                reportId,
                reportDate: metrics.reportDate,
                category: dailyNotifs[0].category,
                severity: dailyNotifs[0].severity,
                priority: dailyNotifs[0].priority,
                title: dailyNotifs[0].title,
                message: dailyNotifs[0].message,
                route: dailyNotifs[0].route,
                isRead: false,
                pushDelivered: false
              });
            }
          }
          if (pref.pushEnabled && pushCandidates.length > 0 && quietActive) {
            const qWrites = pushCandidates.map((cand) => {
              const qLogId = `dlog_${cand.id.slice(0, 58)}_quiet_${Date.now()}`;
              return {
                update: {
                  name: `${baseDocPath}/notification_delivery_logs/${qLogId}`,
                  fields: toFirestoreValue({
                    id: qLogId,
                    ownerId,
                    businessId,
                    notificationId: cand.id,
                    category: cand.category,
                    title: cand.title.slice(0, 140),
                    body: cand.message.slice(0, 500),
                    route: cand.route,
                    totalTargets: 0,
                    successCount: 0,
                    prunedCount: 0,
                    failedCount: 0,
                    status: "skipped_quiet_hours"
                  }).mapValue.fields
                },
                updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }]
              };
            });
            await commitWritesChunked(qWrites);
          } else if (pref.pushEnabled && pushCandidates.length > 0) {
            const tokenDocs = await runStructuredQuery({
              from: [{ collectionId: "fcm_tokens" }],
              where: {
                compositeFilter: {
                  op: "AND",
                  filters: [
                    { fieldFilter: { field: { fieldPath: "ownerId" }, op: "EQUAL", value: { stringValue: ownerId } } },
                    { fieldFilter: { field: { fieldPath: "enabled" }, op: "EQUAL", value: { booleanValue: true } } }
                  ]
                }
              }
            });
            const activeTokens = tokenDocs.map((tokDoc) => ({
              id: tokDoc.id,
              token: String(tokDoc.data.token || "")
            })).filter((t) => t.token.length >= 10);
            if (activeTokens.length > 0) {
              const debtRemindersByDebtId = new Map(
                (smartEval.debtReminders || []).map((r) => [r.debtId, r])
              );
              const prunedTokenIds = /* @__PURE__ */ new Set();
              const postCommitWrites = [];
              for (const cand of pushCandidates) {
                const matchingRem = cand.relatedEntityType === "debt" && cand.relatedEntityId ? debtRemindersByDebtId.get(cand.relatedEntityId) : void 0;
                const branded = buildBrandedFcmPayload({
                  notification: {
                    ...cand,
                    businessName: cand.businessName || effectiveBizName
                  },
                  pushBodyOverride: cand.pushBodyOverride || matchingRem?.pushBody,
                  language: effectiveLang
                });
                let candSent = 0;
                let candFailed = 0;
                for (const tokDoc of activeTokens) {
                  if (prunedTokenIds.has(tokDoc.id)) continue;
                  const sendOnce = async () => fetch(
                    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/messages:send`,
                    {
                      method: "POST",
                      headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${accessToken}`
                      },
                      body: JSON.stringify({
                        message: {
                          token: tokDoc.token,
                          notification: {
                            title: branded.title,
                            body: branded.body
                          },
                          data: branded.data,
                          webpush: {
                            notification: {
                              title: branded.title,
                              body: branded.body,
                              icon: branded.icon,
                              tag: branded.tag
                            },
                            fcm_options: {
                              link: branded.route
                            }
                          }
                        }
                      })
                    }
                  );
                  let fcmRes = await sendOnce();
                  if (!fcmRes.ok) {
                    const errText1 = await fcmRes.text().catch(() => "");
                    const disp1 = classifyFcmErrorDisposal(fcmRes.status, errText1);
                    if (disp1.disposition === "retryable") {
                      await new Promise((r) => setTimeout(r, 500));
                      fcmRes = await sendOnce();
                    }
                    if (!fcmRes.ok) {
                      const errText2 = await fcmRes.text().catch(() => errText1);
                      const disp2 = classifyFcmErrorDisposal(fcmRes.status, errText2);
                      if (disp2.disposition === "prune_token") {
                        prunedTokenIds.add(tokDoc.id);
                      }
                      candFailed += 1;
                      continue;
                    }
                  }
                  if (fcmRes.ok) {
                    pushesSent += 1;
                    candSent += 1;
                  }
                }
                if (candSent > 0) {
                  postCommitWrites.push({
                    update: {
                      name: `${baseDocPath}/business_notifications/${cand.id}`,
                      fields: {
                        pushDelivered: { booleanValue: true }
                      }
                    },
                    updateMask: { fieldPaths: ["pushDelivered"] },
                    updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
                  });
                }
                const logId = `dlog_${cand.id.slice(0, 64)}_${Date.now()}`;
                postCommitWrites.push({
                  update: {
                    name: `${baseDocPath}/notification_delivery_logs/${logId}`,
                    fields: toFirestoreValue({
                      id: logId,
                      ownerId,
                      businessId,
                      notificationId: cand.id,
                      category: cand.category,
                      title: branded.title,
                      body: branded.body.slice(0, 500),
                      route: branded.route,
                      totalTargets: activeTokens.length,
                      successCount: candSent,
                      prunedCount: prunedTokenIds.size,
                      failedCount: candFailed,
                      status: candSent > 0 ? candFailed > 0 ? "partial" : "sent" : "failed"
                    }).mapValue.fields
                  },
                  updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }]
                });
              }
              for (const tokId of prunedTokenIds) {
                postCommitWrites.push({
                  delete: `${baseDocPath}/fcm_tokens/${tokId}`
                });
              }
              if (postCommitWrites.length > 0) {
                await commitWritesChunked(postCommitWrites);
              }
            }
          }
        }
      }
      res.json({
        ok: true,
        processed,
        pushesSent,
        checkedAt: now.toISOString()
      });
    } catch (error) {
      console.error("Notification Cron Error:", error);
      res.status(500).json({ error: "Scheduled notification cron execution failed." });
    }
  };
  app.get("/api/notifications/cron", handleCronRun);
  app.post("/api/notifications/cron", handleCronRun);
  app.get("/api/alerts/cron", handleCronRun);
  app.post("/api/alerts/cron", handleCronRun);
  app.get("/api/notifications/push-status", async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ error: "Authentication required." });
        return;
      }
      const verified = await verifyFirebaseIdToken(authHeader.slice(7).trim());
      if (!verified) {
        res.status(401).json({ error: "Invalid or expired Firebase ID token." });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ error: "Verified active account required." });
        return;
      }
      const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "";
      const configured = Boolean(rawSa.trim());
      res.json({
        configured,
        projectId: firebaseConfig.projectId,
        mode: configured ? "fcm_v1_ready" : "missing_service_account"
      });
    } catch {
      res.status(500).json({ error: "Failed to inspect push delivery status." });
    }
  });
  const handleSendPush = async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ error: "Authentication required for push delivery." });
        return;
      }
      const verified = await verifyFirebaseIdToken(authHeader.slice(7).trim());
      if (!verified) {
        res.status(401).json({ error: "Invalid or expired Firebase ID token." });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ error: "Verified active account required for push delivery." });
        return;
      }
      const parsedBody = sendPushRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: "Invalid push notification payload." });
        return;
      }
      const body = parsedBody.data;
      const title = body.title.trim().slice(0, 140);
      const messageBody = body.body.trim().slice(0, 500);
      const category = [
        "business",
        "business_report",
        "daily_summary",
        "inventory",
        "customers",
        "marketplace",
        "system",
        "system_announcement",
        "shipment_update",
        "live_tracking",
        "sales_report",
        "sales_performance",
        "expense_alert",
        "expense_budget",
        "payment_alert",
        "upcoming_payment",
        "expiring_stock",
        "debt_alert",
        "customer_debt",
        "payable_debt",
        "low_stock",
        "stock_forecast",
        "key_activity",
        "ai_insight"
      ].includes(String(body.category || "")) ? String(body.category) : "business";
      const isTestPush = body.isTest === true;
      const rawRoute = typeof body.route === "string" ? body.route.trim() : "";
      const route = rawRoute.startsWith("/") && !rawRoute.startsWith("//") && !rawRoute.includes("://") ? rawRoute.slice(0, 180) : "/notifications";
      const businessId = typeof body.businessId === "string" ? body.businessId.trim().slice(0, 128) : "";
      const notificationId = typeof body.notificationId === "string" ? body.notificationId.trim().slice(0, 260) : "";
      if (!title || !messageBody) {
        res.status(400).json({ error: "Notification title and body are required." });
        return;
      }
      const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "";
      if (!rawSa.trim()) {
        res.status(503).json({
          sentCount: 0,
          successCount: 0,
          failedCount: 0,
          invalidTokenIds: [],
          mode: "missing_service_account",
          error: "Server-side FCM delivery is not configured yet. Set FIREBASE_SERVICE_ACCOUNT_JSON in server environment variables."
        });
        return;
      }
      const callerIdToken = authHeader.slice(7).trim();
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const baseDocPath = `projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${dbId}/documents`;
      if (businessId && !/^[a-zA-Z0-9_-]{1,128}$/.test(businessId)) {
        res.status(400).json({ error: "Invalid businessId." });
        return;
      }
      if (businessId) {
        const bizCheckRes = await fetch(
          `https://firestore.googleapis.com/v1/${baseDocPath}/businesses/${encodeURIComponent(businessId)}`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${callerIdToken}` }
          }
        ).catch(() => null);
        if (bizCheckRes && !bizCheckRes.ok && bizCheckRes.status !== 404) {
          res.status(403).json({ error: "You do not have access to this business." });
          return;
        }
        if (bizCheckRes && bizCheckRes.status === 404) {
          const trCheckRes = await fetch(
            `https://firestore.googleapis.com/v1/${baseDocPath}/transporters/${encodeURIComponent(businessId)}`,
            {
              method: "GET",
              headers: { Authorization: `Bearer ${callerIdToken}` }
            }
          ).catch(() => null);
          if (!trCheckRes || !trCheckRes.ok) {
            res.status(403).json({ error: "Business workspace not found or access denied." });
            return;
          }
        }
        if (!isTestPush) {
          const prefId = `${verified.uid}_${businessId}`;
          const prefRes = await fetch(
            `https://firestore.googleapis.com/v1/${baseDocPath}/notification_preferences/${encodeURIComponent(prefId)}`,
            {
              method: "GET",
              headers: { Authorization: `Bearer ${callerIdToken}` }
            }
          ).catch(() => null);
          if (prefRes && prefRes.ok) {
            const prefDoc = await prefRes.json().catch(() => null);
            const fields = prefDoc?.fields;
            const pushEnabledVal = fields?.pushEnabled?.booleanValue;
            const catFields = fields?.categories?.mapValue?.fields || {};
            const parsedCats = {};
            for (const [k, v] of Object.entries(catFields)) {
              if (typeof v?.booleanValue === "boolean") {
                parsedCats[k] = v.booleanValue;
              }
            }
            if (pushEnabledVal === false || !isNotificationCategoryEnabled(category, parsedCats)) {
              res.json({
                ok: true,
                skipped: true,
                reason: "disabled_by_preference",
                sentCount: 0,
                successCount: 0,
                failedCount: 0,
                invalidTokenIds: []
              });
              return;
            }
          }
        }
      }
      let ownedTokens = [];
      try {
        const qRes = await fetch(`https://firestore.googleapis.com/v1/${baseDocPath}:runQuery`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${callerIdToken}`
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: "fcm_tokens" }],
              where: {
                compositeFilter: {
                  op: "AND",
                  filters: [
                    {
                      fieldFilter: {
                        field: { fieldPath: "ownerId" },
                        op: "EQUAL",
                        value: { stringValue: verified.uid }
                      }
                    },
                    {
                      fieldFilter: {
                        field: { fieldPath: "enabled" },
                        op: "EQUAL",
                        value: { booleanValue: true }
                      }
                    }
                  ]
                }
              },
              limit: 25
            }
          })
        });
        if (qRes.ok) {
          const rows = await qRes.json().catch(() => []);
          ownedTokens = rows.map((row) => {
            const nameParts = String(row.document?.name || "").split("/");
            const docId = nameParts[nameParts.length - 1] || "";
            const tok = String(row.document?.fields?.token?.stringValue || "").trim();
            return { id: docId, token: tok };
          }).filter((t) => t.id && t.token.length >= 10);
        }
      } catch {
      }
      const ownedByToken = new Map(ownedTokens.map((t) => [t.token, t]));
      const requestedTokens = Array.isArray(body.tokens) ? body.tokens.map(
        (entry, idx) => typeof entry === "string" ? { id: `tok_${idx}`, token: entry.trim() } : { id: (entry.id || `tok_${idx}`).trim(), token: entry.token.trim() }
      ).filter((t) => t.token.length >= 10).slice(0, 20) : [];
      const tokens = requestedTokens.length > 0 ? requestedTokens.map((reqTok) => ownedByToken.get(reqTok.token) || null).filter((t) => Boolean(t)) : ownedTokens.slice(0, 20);
      if (tokens.length === 0) {
        res.status(requestedTokens.length > 0 ? 403 : 400).json({
          sentCount: 0,
          successCount: 0,
          failedCount: 0,
          invalidTokenIds: [],
          error: requestedTokens.length > 0 ? "Provided push tokens do not match any active device registered to your account." : "No active FCM device tokens registered for your account."
        });
        return;
      }
      const sa = JSON.parse(rawSa);
      if (!sa.client_email || !sa.private_key) {
        res.status(503).json({
          sentCount: 0,
          successCount: 0,
          failedCount: tokens.length,
          invalidTokenIds: [],
          error: "FIREBASE_SERVICE_ACCOUNT_JSON is missing client_email or private_key."
        });
        return;
      }
      const nowSec = Math.floor(Date.now() / 1e3);
      const jwtHeader = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
      const jwtClaim = Buffer.from(
        JSON.stringify({
          iss: sa.client_email,
          scope: "https://www.googleapis.com/auth/firebase.messaging",
          aud: sa.token_uri || "https://oauth2.googleapis.com/token",
          iat: nowSec,
          exp: nowSec + 3600
        })
      ).toString("base64url");
      const signer = crypto7.createSign("RSA-SHA256");
      signer.update(`${jwtHeader}.${jwtClaim}`);
      const jwtSig = signer.sign(sa.private_key).toString("base64url");
      const tokenRes = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion: `${jwtHeader}.${jwtClaim}.${jwtSig}`
        })
      });
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenData.access_token) {
        res.status(502).json({
          sentCount: 0,
          successCount: 0,
          failedCount: tokens.length,
          invalidTokenIds: [],
          error: "Could not obtain Google OAuth access token for FCM v1."
        });
        return;
      }
      let sentCount = 0;
      let failedCount = 0;
      const invalidTokenIds = [];
      for (const entry of tokens) {
        const fcmRes = await fetch(
          `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/messages:send`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${tokenData.access_token}`
            },
            body: JSON.stringify({
              message: {
                token: entry.token,
                data: {
                  title,
                  body: messageBody,
                  category,
                  route,
                  businessId,
                  icon: "/pwa-192x192.png",
                  notificationId: notificationId || `push_${Date.now()}_${entry.id.slice(-6)}`
                },
                android: {
                  priority: "HIGH",
                  ttl: "86400s"
                },
                webpush: {
                  headers: {
                    Urgency: "high",
                    TTL: "86400"
                  },
                  fcm_options: {
                    link: route
                  }
                }
              }
            })
          }
        );
        if (fcmRes.ok) {
          sentCount += 1;
        } else {
          failedCount += 1;
          const errText = await fcmRes.text().catch(() => "");
          if (classifyFcmErrorDisposal(fcmRes.status, errText).disposition === "prune_token") {
            invalidTokenIds.push(entry.id);
          }
        }
      }
      res.json({
        ok: sentCount > 0,
        sentCount,
        successCount: sentCount,
        failedCount,
        invalidTokenIds,
        deliveredAt: (/* @__PURE__ */ new Date()).toISOString()
      });
    } catch (error) {
      console.error("Send Push Error:", error);
      res.status(500).json({ error: "Failed to process FCM push delivery." });
    }
  };
  app.post("/api/notifications/send-push", idempotencyGuard.middleware("push"), handleSendPush);
  app.post("/api/notifications/send", idempotencyGuard.middleware("push"), handleSendPush);
  app.post("/api/notifications/event", async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ ok: false, error: "Authentication required." });
        return;
      }
      const idToken = authHeader.slice(7).trim();
      const verified = await verifyFirebaseIdToken(idToken);
      if (!verified) {
        res.status(401).json({ ok: false, error: "Invalid or expired Firebase ID token." });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ ok: false, error: "Verified active account required." });
        return;
      }
      const raw = req.body || {};
      const businessId = String(raw.businessId || "").trim().slice(0, 128);
      const eventType = String(raw.eventType || "").trim();
      const entityId = String(raw.entityId || "").trim().slice(0, 80);
      if (!businessId || !entityId || !ALL_INSTANT_EVENT_TYPES.includes(eventType)) {
        res.status(400).json({ ok: false, error: "Valid businessId, eventType, and entityId are required." });
        return;
      }
      const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "";
      if (!rawSa.trim()) {
        res.status(200).json({
          ok: true,
          pushStatus: "server_unconfigured",
          sentCount: 0,
          message: "In-app notification retained; FCM server credentials are not configured on this host."
        });
        return;
      }
      const accessToken = await mintGoogleServiceAccessToken(rawSa.trim());
      if (!accessToken) {
        res.status(503).json({ ok: false, pushStatus: "server_auth_failed", sentCount: 0 });
        return;
      }
      const baseDocPath = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId || "(default)"}/documents`;
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const bizRes = await fetch(`${`https://firestore.googleapis.com/v1/${baseDocPath}/businesses/${encodeURIComponent(businessId)}`}`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!bizRes.ok) {
        res.status(404).json({ ok: false, error: "Business workspace not found." });
        return;
      }
      const bizDoc = decodeFirestoreFields((await bizRes.json()).fields);
      const ownerId = String(bizDoc.ownerId || "");
      if (!ownerId) {
        res.status(404).json({ ok: false, error: "Business owner missing." });
        return;
      }
      let authorized = ownerId === verified.uid;
      if (!authorized) {
        const memberRes = await fetch(
          `https://firestore.googleapis.com/v1/${baseDocPath}:runQuery`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
            body: JSON.stringify({
              structuredQuery: {
                from: [{ collectionId: "business_members" }],
                where: {
                  compositeFilter: {
                    op: "AND",
                    filters: [
                      { fieldFilter: { field: { fieldPath: "businessId" }, op: "EQUAL", value: { stringValue: businessId } } },
                      { fieldFilter: { field: { fieldPath: "userId" }, op: "EQUAL", value: { stringValue: verified.uid } } }
                    ]
                  }
                },
                limit: 1
              }
            })
          }
        );
        if (memberRes.ok) {
          const rows = await memberRes.json();
          const m = rows.find((r) => r.document)?.document;
          if (m) {
            const mData = decodeFirestoreFields(m.fields);
            authorized = mData.status !== "removed" && mData.status !== "suspended";
          }
        }
      }
      if (!authorized) {
        res.status(403).json({ ok: false, error: "Not authorized to send events for this business." });
        return;
      }
      const prefDocId = `${ownerId}_${businessId}`;
      const prefRes = await fetch(
        `https://firestore.googleapis.com/v1/${baseDocPath}/notification_preferences/${encodeURIComponent(prefDocId)}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      const prefData = prefRes.ok ? decodeFirestoreFields((await prefRes.json()).fields) : {};
      const lang = String(prefData.language || bizDoc.language || raw.language || "sw");
      const currency = String(bizDoc.currency || prefData.currency || raw.currency || "TZS");
      const businessName = String(bizDoc.name || raw.businessName || "NEXORA");
      const timezone = String(prefData.timezone || bizDoc.timezone || DEFAULT_TIMEZONE);
      const now = /* @__PURE__ */ new Date();
      const clock = getLocalClockParts(now, timezone);
      const built = buildInstantEventNotification({
        businessId,
        businessName,
        eventType,
        entityId,
        dedupeKey: typeof raw.dedupeKey === "string" ? raw.dedupeKey : void 0,
        language: lang,
        currency,
        amount: typeof raw.amount === "number" && Number.isFinite(raw.amount) ? raw.amount : void 0,
        customerName: typeof raw.customerName === "string" ? raw.customerName.slice(0, 120) : void 0,
        productName: typeof raw.productName === "string" ? raw.productName.slice(0, 120) : void 0,
        quantity: typeof raw.quantity === "number" && Number.isFinite(raw.quantity) ? raw.quantity : void 0,
        minStockLevel: typeof raw.minStockLevel === "number" && Number.isFinite(raw.minStockLevel) ? raw.minStockLevel : void 0,
        orderNumber: typeof raw.orderNumber === "string" ? raw.orderNumber.slice(0, 64) : void 0,
        trackingCode: typeof raw.trackingCode === "string" ? raw.trackingCode.slice(0, 64) : void 0,
        statusLabel: typeof raw.statusLabel === "string" ? raw.statusLabel.slice(0, 80) : void 0,
        dueDate: typeof raw.dueDate === "string" ? raw.dueDate.slice(0, 20) : void 0,
        detail: typeof raw.detail === "string" ? raw.detail.slice(0, 320) : void 0,
        route: typeof raw.route === "string" && raw.route.startsWith("/") && !raw.route.startsWith("//") && !raw.route.includes("://") ? raw.route.slice(0, 180) : void 0
      });
      const existingCheck = await fetch(
        `https://firestore.googleapis.com/v1/${baseDocPath}/business_notifications/${encodeURIComponent(built.id)}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (existingCheck.ok) {
        const exData = decodeFirestoreFields((await existingCheck.json()).fields);
        if (exData.pushDelivered === true) {
          res.json({ ok: true, notificationId: built.id, duplicate: true, pushStatus: "duplicate", sentCount: 0 });
          return;
        }
      }
      const instantConfig = prefData.instantEvents && typeof prefData.instantEvents === "object" ? prefData.instantEvents : void 0;
      if (!isInstantEventEnabled(eventType, instantConfig)) {
        res.json({ ok: true, notificationId: built.id, pushStatus: "disabled", sentCount: 0 });
        return;
      }
      await fetch(
        `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${dbId}/documents:commit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({
            writes: [
              {
                update: {
                  name: `${baseDocPath}/business_notifications/${built.id}`,
                  fields: toFirestoreValue({
                    id: built.id,
                    ownerId,
                    businessId,
                    businessName,
                    reportId: `evt_${clock.dateKey.replace(/-/g, "")}`,
                    reportDate: clock.dateKey,
                    category: built.category,
                    severity: built.severity,
                    priority: built.priority,
                    status: "active",
                    title: built.title,
                    message: built.message,
                    route: built.route,
                    fingerprint: built.fingerprint,
                    isRead: false,
                    pushDelivered: false
                  }).mapValue.fields
                },
                updateTransforms: [
                  { fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" },
                  { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }
                ]
              }
            ]
          })
        }
      );
      const quietHours = prefData.quietHours && typeof prefData.quietHours === "object" ? prefData.quietHours : void 0;
      if (isQuietHoursActive(now, timezone, quietHours)) {
        res.json({ ok: true, notificationId: built.id, pushStatus: "quiet_hours", sentCount: 0 });
        return;
      }
      if (prefData.pushEnabled === false) {
        res.json({ ok: true, notificationId: built.id, pushStatus: "push_disabled", sentCount: 0 });
        return;
      }
      const tokenRes = await fetch(`https://firestore.googleapis.com/v1/${baseDocPath}:runQuery`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: "fcm_tokens" }],
            where: {
              compositeFilter: {
                op: "AND",
                filters: [
                  { fieldFilter: { field: { fieldPath: "ownerId" }, op: "EQUAL", value: { stringValue: ownerId } } },
                  { fieldFilter: { field: { fieldPath: "enabled" }, op: "EQUAL", value: { booleanValue: true } } }
                ]
              }
            }
          }
        })
      });
      const tokenRows = tokenRes.ok ? await tokenRes.json() : [];
      const activeTokens = tokenRows.filter((r) => r.document?.name).map((r) => {
        const data = decodeFirestoreFields(r.document.fields);
        return { id: r.document.name.split("/").pop() || "", token: String(data.token || "") };
      }).filter((t) => t.token.length >= 10);
      if (activeTokens.length === 0) {
        res.json({ ok: true, notificationId: built.id, pushStatus: "no_devices", sentCount: 0 });
        return;
      }
      const branded = buildBrandedFcmPayload({
        notification: {
          id: built.id,
          businessId,
          businessName,
          category: built.category,
          severity: built.severity,
          title: built.title,
          message: built.message,
          route: built.route,
          reportDate: clock.dateKey,
          fingerprint: built.fingerprint
        },
        language: normalizePushLanguage(lang)
      });
      let sentCount = 0;
      let failedCount = 0;
      const prunedIds = [];
      for (const tok of activeTokens.slice(0, 25)) {
        const fcmRes = await fetch(
          `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/messages:send`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
            body: JSON.stringify({
              message: {
                token: tok.token,
                notification: { title: branded.title, body: branded.body },
                data: branded.data,
                webpush: {
                  notification: { title: branded.title, body: branded.body, icon: branded.icon, tag: branded.tag },
                  fcm_options: { link: branded.route }
                }
              }
            })
          }
        );
        if (fcmRes.ok) {
          sentCount += 1;
        } else {
          failedCount += 1;
          const errText = await fcmRes.text().catch(() => "");
          if (classifyFcmErrorDisposal(fcmRes.status, errText).disposition === "prune_token") {
            prunedIds.push(tok.id);
          }
        }
      }
      const postWrites = [
        ...sentCount > 0 ? [
          {
            update: {
              name: `${baseDocPath}/business_notifications/${built.id}`,
              fields: { pushDelivered: { booleanValue: true } }
            },
            updateMask: { fieldPaths: ["pushDelivered"] },
            updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }]
          }
        ] : [],
        ...prunedIds.map((tokId) => ({ delete: `${baseDocPath}/fcm_tokens/${tokId}` }))
      ];
      if (postWrites.length > 0) {
        await fetch(
          `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${dbId}/documents:commit`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
            body: JSON.stringify({ writes: postWrites })
          }
        );
      }
      res.json({
        ok: true,
        notificationId: built.id,
        pushStatus: sentCount > 0 ? failedCount > 0 ? "partial" : "sent" : "failed",
        sentCount,
        failedCount,
        prunedCount: prunedIds.length
      });
    } catch (err) {
      console.error("Instant notification event error:", err instanceof Error ? err.message : "unknown");
      res.status(500).json({ ok: false, error: "Failed to process instant notification event." });
    }
  });
  app.post("/api/security/evaluate", idempotencyGuard.middleware("security-evaluate"), async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ error: "Authentication required for security evaluation." });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verified = await verifyFirebaseIdToken(token);
      if (!verified) {
        res.status(401).json({ error: "Invalid or expired authentication token." });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ error: "Verified active account required." });
        return;
      }
      const parsedBody = securityEvaluateRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: "Invalid security evaluation payload." });
        return;
      }
      const body = parsedBody.data;
      if (body.ownerId && body.ownerId !== verified.uid) {
        if (!body.businessId) {
          res.status(403).json({ error: "Forbidden: Business-level isolation enforced." });
          return;
        }
        const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
        const projectEnc = encodeURIComponent(firebaseConfig.projectId);
        const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
        const memberAccess = await verifyBusinessMemberPermission(
          firestoreBase,
          token,
          verified.uid,
          body.businessId,
          "reports"
        );
        if (memberAccess.ok === false || memberAccess.ownerId !== body.ownerId) {
          res.status(403).json({ error: "Forbidden: Business-level isolation enforced." });
          return;
        }
      }
      const alerts = evaluateSecurityAnomalies({
        products: Array.isArray(body.products) ? body.products.slice(0, 500) : [],
        sales: Array.isArray(body.sales) ? body.sales.slice(0, 500) : [],
        stockMovements: Array.isArray(body.stockMovements) ? body.stockMovements.slice(0, 500) : [],
        financialTransactions: Array.isArray(body.financialTransactions) ? body.financialTransactions.slice(0, 500) : []
      });
      res.json({
        alerts,
        evaluatedAt: (/* @__PURE__ */ new Date()).toISOString(),
        disclaimer: "Security alerts highlight objective anomalies for authorized human review and never automatically label any person as fraudulent."
      });
    } catch (err) {
      console.error("Security evaluation error:", err);
      res.status(500).json({ error: "Unable to evaluate security records right now." });
    }
  });
  app.post("/api/security/validate-action", async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ error: "Authentication required." });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verified = await verifyFirebaseIdToken(token);
      if (!verified) {
        res.status(401).json({ error: "Invalid or expired authentication token." });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ error: "Verified active account required." });
        return;
      }
      const parsedBody = securityValidateActionRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: "Invalid operation validation request." });
        return;
      }
      const body = parsedBody.data;
      const role = body.role && body.role in DEFAULT_ROLE_PERMISSIONS ? body.role : "owner";
      const permissions = body.permissions || DEFAULT_ROLE_PERMISSIONS[role];
      const action = body.action || "adjust_stock";
      const result = validateSensitiveOperation({
        role,
        permissions,
        requireApprovalForHighRisk: body.requireApprovalForHighRisk !== false,
        action,
        reason: body.reason,
        amount: body.amount,
        quantityChange: body.quantityChange
      });
      res.status(result.allowed ? 200 : 403).json(result);
    } catch (err) {
      console.error("Security action validation error:", err);
      res.status(500).json({ error: "Unable to validate operation right now." });
    }
  });
  const inFlightAiChatRequests = /* @__PURE__ */ new Map();
  app.post("/api/ai/chat", async (req, res) => {
    const reqStart = Date.now();
    let stage = "init";
    let traceBusinessId = "";
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const generateAiContent = options?.aiDeps?.generateContent ?? runGeminiGenerateContent;
      const fetchBizContext = options?.aiDeps?.fetchBusinessContext ?? fetchAuthorizedBusinessAiContext;
      stage = "auth_header";
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({
          errorCode: "AUTH_REQUIRED",
          error: "Authentication required to access NEXORA AI Chat.",
          stage
        });
        return;
      }
      stage = "auth_token";
      const token = authHeader.slice(7).trim();
      const verified = await verifyAiToken(token);
      if (!verified) {
        res.status(401).json({
          errorCode: "AUTH_INVALID",
          error: "Invalid or expired authentication token.",
          stage
        });
        return;
      }
      if (verified.disabled) {
        res.status(403).json({
          errorCode: "ACCOUNT_DISABLED",
          error: "Account has been disabled.",
          stage
        });
        return;
      }
      if (!verified.emailVerified) {
        res.status(403).json({
          errorCode: "EMAIL_NOT_VERIFIED",
          error: "Verified email address required to use NEXORA AI.",
          stage
        });
        return;
      }
      stage = "request_validation";
      const parsedBody = aiChatRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({
          errorCode: "AI_INVALID_REQUEST",
          error: "Message is required and must be valid.",
          stage
        });
        return;
      }
      const body = parsedBody.data;
      const wantsStream = body.stream === true || String(req.headers.accept || "").toLowerCase().includes("text/event-stream");
      const message = String(body.message || "").trim().slice(0, 1800);
      if (!message) {
        res.status(400).json({
          errorCode: "AI_INVALID_REQUEST",
          error: "Message is required.",
          stage
        });
        return;
      }
      const rawChatLang = String(body.language || "").trim().toLowerCase().split(/[-_]/)[0];
      const langCode = rawChatLang && LANGUAGE_NAMES[rawChatLang] ? rawChatLang : "en";
      const targetLanguage = LANGUAGE_NAMES[langCode] || "English";
      const clientBusinessContext = body.businessContext || {};
      const nestedBiz = clientBusinessContext.business || {};
      const requestedBusinessId = String(
        body.businessId || clientBusinessContext.businessId || nestedBiz.id || ""
      ).trim();
      traceBusinessId = requestedBusinessId;
      if (!requestedBusinessId && Object.keys(clientBusinessContext).length > 0) {
        res.status(400).json({
          errorCode: "AI_INVALID_REQUEST",
          error: "Missing active business identifier for NEXORA AI query.",
          stage
        });
        return;
      }
      let authorizedOwnerId = verified.uid;
      let prefetchedBizDoc = null;
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const projectEnc = encodeURIComponent(firebaseConfig.projectId);
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
      if (requestedBusinessId) {
        stage = "business_access";
        const accessCheck = await verifyAiBusiness(
          firestoreBase,
          token,
          verified.uid,
          requestedBusinessId,
          "ai"
        );
        if (accessCheck.ok === false) {
          console.warn(
            `[NEXORA AI Chat] stage=${stage} business=${requestedBusinessId} status=${accessCheck.status}: ${accessCheck.error}`
          );
          res.status(accessCheck.status).json({
            errorCode: accessCheck.status === 503 ? "FIREBASE_ERROR" : "BUSINESS_ACCESS_DENIED",
            error: accessCheck.error,
            stage
          });
          return;
        }
        authorizedOwnerId = accessCheck.ownerId;
        prefetchedBizDoc = "rawBizFields" in accessCheck && accessCheck.rawBizFields ? { ...decodeFirestoreFields(accessCheck.rawBizFields), id: requestedBusinessId } : null;
      }
      const generateAiContentStream = options?.aiDeps?.generateContentStream ?? runGeminiGenerateContentStream;
      if (!options?.aiDeps?.generateContent && !options?.aiDeps?.generateContentStream && getResolvedGeminiApiKeys().length === 0) {
        res.status(503).json({
          aiConfigured: false,
          errorCode: "AI_NOT_CONFIGURED",
          error: "NEXORA AI is not configured on the server right now.",
          stage: "ai_config"
        });
        return;
      }
      const buildContextAndTurns = async () => {
        let contextMs = 0;
        let businessContext = clientBusinessContext;
        if (requestedBusinessId) {
          const ctxStart = Date.now();
          try {
            businessContext = await fetchBizContext({
              firestoreBase,
              token,
              uid: verified.uid,
              ownerId: authorizedOwnerId,
              businessId: requestedBusinessId,
              clientContext: clientBusinessContext,
              userMessage: message,
              prefetchedBizDoc
            });
          } catch (ctxErr) {
            console.warn(
              `[NEXORA AI Chat] firestore_context fallback to client snapshot for business=${requestedBusinessId}:`,
              ctxErr instanceof Error ? ctxErr.message : "context error"
            );
            businessContext = clientBusinessContext;
          }
          contextMs = Date.now() - ctxStart;
        }
        const serializedContext = (() => {
          const raw = JSON.stringify(businessContext);
          if (raw.length <= 16e3) return raw;
          const compact = { ...businessContext };
          delete compact.recentTrend;
          const secondPass = JSON.stringify(compact);
          if (secondPass.length <= 16e3) return secondPass;
          const smartSnap = businessContext.smartAlertsSnapshot;
          return JSON.stringify({
            businessId: businessContext.businessId,
            businessName: businessContext.businessName,
            currency: businessContext.currency,
            timezone: businessContext.timezone,
            todayDate: businessContext.todayDate,
            dateRangeLabel: businessContext.dateRangeLabel,
            todayMetrics: businessContext.todayMetrics,
            weeklyMetrics: businessContext.weeklyMetrics,
            monthlyMetrics: businessContext.monthlyMetrics,
            weeklyCycle: businessContext.weeklyCycle,
            ...businessContext.businessBrain ? {
              businessBrainSummary: {
                today: businessContext.businessBrain.today,
                currentWeek: businessContext.businessBrain.currentWeek,
                currentMonth: businessContext.businessBrain.currentMonth,
                proactiveAlerts: Array.isArray(
                  businessContext.businessBrain.proactiveAlerts
                ) ? businessContext.businessBrain.proactiveAlerts.slice(0, 6) : []
              }
            } : {},
            totals: businessContext.totals,
            verifiedAllTimeTotals: businessContext.verifiedAllTimeTotals,
            debtSummary: businessContext.debtSummary,
            topProducts: Array.isArray(businessContext.topProducts) ? businessContext.topProducts.slice(0, 6) : [],
            lowStockProducts: Array.isArray(businessContext.lowStockProducts) ? businessContext.lowStockProducts.slice(0, 8) : [],
            expenseByCategory: Array.isArray(businessContext.expenseByCategory) ? businessContext.expenseByCategory.slice(0, 6) : [],
            ...smartSnap ? {
              smartAlertsSnapshot: {
                countsBySeverity: smartSnap.countsBySeverity,
                salesComparison: smartSnap.salesComparison,
                unifiedDebtMetrics: smartSnap.unifiedDebtMetrics
              }
            } : {},
            ...businessContext.customersSummary ? { customersSummary: businessContext.customersSummary } : {},
            ...businessContext.logisticsSummary ? { logisticsSummary: businessContext.logisticsSummary } : {}
          });
        })();
        const latestFx = getLatestFxSnapshotForAi();
        const fxContextLine = latestFx ? `VERIFIED FX RATES SNAPSHOT (Base: ${latestFx.baseCurrency}, Source: ${latestFx.providerName}, Updated: ${latestFx.updatedAtIso || "unknown"}, Stale: ${latestFx.stale ? "YES - disclose that rate may be outdated" : "NO"}): ${JSON.stringify(
          Object.fromEntries(
            ["TZS", "KES", "UGX", "RWF", "BIF", "CDF", "SSP", "SOS", "ZAR", "NGN", "GHS", "EGP", "USD", "EUR", "GBP", "CAD", "AUD", "CHF", "JPY", "CNY", "AED", "SAR", "INR"].filter((c) => typeof latestFx.rates[c] === "number").map((c) => [c, latestFx.rates[c]])
          )
        )}` : "FX RATES STATUS: Live exchange rates are currently unavailable on the server. NEVER invent, guess, or recall exchange rates from memory; state plainly that verified live FX rates are temporarily unavailable.";
        const conversationalRules = [
          "RESPONSE STYLE (CRITICAL \u2014 FOLLOW EVERY RULE):",
          `1. SYSTEM LANGUAGE LOCK: Always write your ENTIRE response strictly in natural, professional ${targetLanguage} (${langCode}), which is the user's selected system language. You MUST understand questions written in ANY language (Swahili, English, French, Arabic, Spanish, Chinese, or any other language), yet ALWAYS respond, explain insights, generate reports, and give recommendations in ${targetLanguage}. Maintain ${targetLanguage} consistently across the entire conversation. Do NOT translate product names, customer names, company names (NEXORA MAX, NEXORA HQ), SKU codes, or user-entered business records.`,
          "2. SHORT & DIRECT BY DEFAULT: Keep replies concise, clear, and meaningful (typically 1 to 4 sentences). Only write a longer detailed breakdown if the user explicitly asks for detail, steps, or a full analysis.",
          "3. PLAIN TEXT ONLY \u2014 NO MARKDOWN: Never use Markdown formatting. Do NOT use headings (#), bold (**text**), italics (*text*), code blocks, tables, bullet lists, or decorative emojis/symbols. Write smooth natural sentences and paragraphs like a human conversation.",
          '4. NO FILLER OR REPETITION: Answer straight away without robotic openers ("Sure!", "Great question!", "As an AI...") and never repeat points already stated.',
          "5. CONTEXT & CLARIFICATION: Remember details from earlier messages in the conversation. Ask one brief clarifying question when the user request or currency is ambiguous instead of guessing.",
          "6. HONESTY: Never invent facts, exchange rates, or transactions, or pretend to have carried out actions you did not actually execute.",
          "7. MULTI-CURRENCY ACCURACY: Always state the exact ISO 4217 currency code with every monetary amount. Never silently mix or sum different currencies without explicit verified conversion using the FX snapshot below. When converting currencies, mention the rate and update timestamp (and warn if stale). When the user wants to record or save an important financial transaction, always ask for explicit confirmation first before proceeding.",
          fxContextLine
        ];
        const systemInstruction = requestedBusinessId ? [
          "You are NEXORA AI, an intelligent global AI assistant and Business Intelligence advisor inside NEXORA MAX (similar in clarity and natural warmth to ChatGPT).",
          ...conversationalRules,
          "GLOBAL & BUSINESS CAPABILITIES:",
          "You can discuss any topic worldwide \u2014 business, technology, education, science, agriculture, finance, logistics \u2014 while also analyzing the selected business using strictly verified Firebase records.",
          "STRICT BUSINESS DATA GROUNDING (WHEN ANSWERING ABOUT THIS BUSINESS):",
          `Required response language is ${targetLanguage} (${langCode}). Only cite exact numbers, dates, product names, customer names, creditor names, debt balances, shipment tracking codes, vehicle statuses, and geofences from the AUTHORIZED BUSINESS DATA SNAPSHOT below.`,
          "Never fabricate missing sales, profits, expenses, stock, debts, ETAs, or GPS positions. If a metric is 0 or not yet recorded, state 0 or unavailable plainly and offer a practical next step. If `dataAccessMeta.unavailableSections` lists any section, clearly state you could not read that section (permission or temporary load) instead of claiming its value is 0.",
          "Use `todayMetrics` for today, `weeklyCycle.currentWeek` (Monday\u2013Sunday in Africa/Dar_es_Salaam) and `weeklyCycle.recentClosedWeeks` for weekly figures, `weeklyMetrics` for rolling 7-day metrics, `monthlyMetrics` / `businessBrain.currentMonth` for monthly figures, `businessBrain.proactiveAlerts` and `businessBrain.debts.upcomingDeadlines` for proactive alerts and deadlines, `totals` or `verifiedAllTimeTotals` for cumulative results, `customersSummary` for customer counts/balances, and `logisticsSummary` for shipments, fleet vehicles, active trips, GPS health, geofences, and security alerts.",
          'STRICT COST & PROFIT RELIABILITY RULE: Whenever `costReliability` is "missing" or `netProfit` is null inside `businessBrain` / `monthlyMetrics`, DO NOT calculate, guess, or report a profit number. State plainly that reliable product cost prices are missing and recommend adding cost prices in Inventory before reading net profit. Always distinguish actual recorded figures from estimates.',
          "For debt questions, clearly separate customer receivables (`debtSummary.customerDebts`) from business/supplier payables (`debtSummary.businessDebts`), citing exact amounts and overdue counts in the user\u2019s selected language.",
          "Distinguish actual recorded figures from directional forecasts, never accuse employees of fraud (note objective anomalies neutrally for review), and mention concisely when a financial or stock action requires owner confirmation.",
          "",
          `AUTHORIZED BUSINESS DATA SNAPSHOT (JSON):
${serializedContext}`
        ].join("\n") : [
          "You are NEXORA AI, an intelligent global AI assistant inside NEXORA MAX (similar in warmth, speed, and natural clarity to ChatGPT).",
          ...conversationalRules,
          "GLOBAL KNOWLEDGE & SCOPE:",
          `Required response language is ${targetLanguage} (${langCode}). Always reply in ${targetLanguage} even if the user writes in another language.`,
          "You help global users across business strategy, commerce, technology, education, science, agriculture, personal and corporate finance, logistics, and daily work.",
          "If a user asks for their personal business sales, profit, stock, or debts when no business workspace is selected yet, explain briefly in " + targetLanguage + " that no business workspace is linked to this chat yet and offer general guidance or invite them to open or create their business workspace."
        ].join("\n");
        const rawHistory = Array.isArray(body.history) ? body.history.slice(-10) : [];
        const turns = [];
        for (const item of rawHistory) {
          const cleanText2 = String(item.text || "").trim().slice(0, 3e3);
          if (!cleanText2) continue;
          const role = item.role === "assistant" ? "model" : "user";
          if (turns.length === 0 && role !== "user") continue;
          const prev = turns[turns.length - 1];
          if (prev && prev.role === role) {
            prev.parts[0].text = `${prev.parts[0].text}

${cleanText2}`;
          } else {
            turns.push({ role, parts: [{ text: cleanText2 }] });
          }
        }
        const lastTurn = turns[turns.length - 1];
        if (!lastTurn || lastTurn.role !== "user" || lastTurn.parts[0].text !== message) {
          if (lastTurn && lastTurn.role === "user") {
            lastTurn.parts[0].text = message;
          } else {
            turns.push({ role: "user", parts: [{ text: message }] });
          }
        }
        const isEstimateNote = requestedBusinessId ? langCode === "sw" ? "Takwimu halisi zinatoka kwenye rekodi zako za Firebase; mapendekezo ya AI yanahitaji idhini yako." : langCode === "fr" ? "Les chiffres r\xE9els proviennent de vos \xE9critures Firebase ; les estimations IA restent indicatives et exigent votre validation." : "Actual figures come from your Firebase records; AI estimates are directional and require human approval." : void 0;
        return { contextMs, systemInstruction, turns, isEstimateNote };
      };
      if (wantsStream) {
        const writeSse = (event, data) => {
          if (res.writableEnded || res.destroyed) return;
          res.write(`event: ${event}
data: ${JSON.stringify(data)}

`);
        };
        res.status(200);
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        if (typeof res.flushHeaders === "function") {
          res.flushHeaders();
        }
        const clientAbort = new AbortController();
        const onClose = () => {
          if (!res.writableEnded) clientAbort.abort();
        };
        req.on("close", onClose);
        let streamStage = "firestore_context";
        try {
          writeSse("status", { stage: requestedBusinessId ? "reading_data" : "generating" });
          const { contextMs, systemInstruction, turns, isEstimateNote } = await buildContextAndTurns();
          if (clientAbort.signal.aborted) return;
          streamStage = "gemini_stream";
          writeSse("status", { stage: "generating" });
          const aiStart = Date.now();
          let streamedReply = "";
          let usedModel = "gemini-4-hydrogen";
          if (options?.aiDeps?.generateContent && !options?.aiDeps?.generateContentStream) {
            const single = await options.aiDeps.generateContent(
              {
                model: "gemini-4-hydrogen",
                contents: turns,
                config: {
                  systemInstruction,
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
                }
              },
              { totalBudgetMs: computeRemainingAiBudget(reqStart) }
            );
            const rawSingle = extractGeminiResponseText(
              single
            );
            streamedReply = stripMarkdownForChat(rawSingle) || rawSingle;
            usedModel = single.modelVersion || "gemini-4-hydrogen";
            if (streamedReply) writeSse("delta", { text: streamedReply });
          } else {
            const streamResult = await generateAiContentStream(
              {
                model: "gemini-4-hydrogen",
                contents: turns,
                config: {
                  systemInstruction,
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
                }
              },
              {
                totalBudgetMs: computeRemainingAiBudget(reqStart),
                abortSignal: clientAbort.signal,
                onChunk: (chunkText) => {
                  writeSse("delta", { text: chunkText });
                }
              }
            );
            streamedReply = stripMarkdownForChat(streamResult.text) || streamResult.text;
            usedModel = streamResult.modelVersion || "gemini-4-hydrogen";
          }
          const aiMs = Date.now() - aiStart;
          if (!streamedReply) {
            writeSse("error", {
              status: 502,
              errorCode: "AI_UNAVAILABLE",
              error: "AI returned an empty response. Please try again.",
              stage: "response_format"
            });
            return;
          }
          console.info(
            `[NEXORA AI Chat] stream_ok business=${requestedBusinessId || "none"} lang=${langCode} model=${usedModel} contextMs=${contextMs} aiMs=${aiMs} totalMs=${Date.now() - reqStart}`
          );
          writeSse("done", {
            reply: streamedReply,
            model: usedModel,
            language: langCode,
            ...requestedBusinessId ? { businessId: requestedBusinessId } : {},
            ...isEstimateNote ? { isEstimateNote } : {}
          });
        } catch (err) {
          if (clientAbort.signal.aborted) return;
          const formatted = formatGeminiErrorResponse(err, "Unable to process AI chat right now.");
          console.error(
            `[NEXORA AI Chat] stream_failed stage=${streamStage} business=${requestedBusinessId || "none"} status=${formatted.statusCode} code=${formatted.errorCode} totalMs=${Date.now() - reqStart}: ${formatted.message}`
          );
          writeSse("error", {
            status: formatted.statusCode,
            errorCode: formatted.errorCode,
            error: formatted.message,
            stage: streamStage
          });
        } finally {
          req.off("close", onClose);
          if (!res.writableEnded) res.end();
        }
        return;
      }
      const dedupKey = `${verified.uid}:${requestedBusinessId || "none"}:${langCode}:${crypto7.createHash("sha256").update(`${message}::${JSON.stringify(body.history || []).slice(-600)}`).digest("hex").slice(0, 24)}`;
      const existingInFlight = inFlightAiChatRequests.get(dedupKey);
      if (existingInFlight) {
        const outcome2 = await existingInFlight;
        res.status(outcome2.status).json(outcome2.body);
        return;
      }
      const workPromise = (async () => {
        let innerStage = "firestore_context";
        let contextMs = 0;
        let aiMs = 0;
        try {
          const built = await buildContextAndTurns();
          contextMs = built.contextMs;
          const { systemInstruction, turns, isEstimateNote } = built;
          innerStage = "gemini_generate";
          const aiStart = Date.now();
          const response = await generateAiContent(
            {
              model: "gemini-4-hydrogen",
              contents: turns,
              config: {
                systemInstruction,
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
              }
            },
            { totalBudgetMs: computeRemainingAiBudget(reqStart) }
          );
          aiMs = Date.now() - aiStart;
          const usedModel = response.modelVersion || "gemini-4-hydrogen";
          innerStage = "response_format";
          const rawReply = extractGeminiResponseText(
            response
          );
          const reply = stripMarkdownForChat(rawReply) || rawReply;
          if (!reply) {
            console.warn(
              `[NEXORA AI Chat] empty_reply stage=${innerStage} business=${requestedBusinessId || "none"} model=${usedModel} totalMs=${Date.now() - reqStart}`
            );
            return {
              status: 502,
              body: {
                errorCode: "AI_UNAVAILABLE",
                error: "AI returned an empty response. Please try again.",
                stage: innerStage
              }
            };
          }
          console.info(
            `[NEXORA AI Chat] ok business=${requestedBusinessId || "none"} lang=${langCode} model=${usedModel} contextMs=${contextMs} aiMs=${aiMs} totalMs=${Date.now() - reqStart}`
          );
          return {
            status: 200,
            body: {
              reply,
              model: usedModel,
              language: langCode,
              businessId: requestedBusinessId || void 0,
              ...isEstimateNote ? { isEstimateNote } : {}
            }
          };
        } catch (err) {
          const formatted = formatGeminiErrorResponse(err, "Unable to process AI chat right now.");
          console.error(
            `[NEXORA AI Chat] failed stage=${innerStage} business=${requestedBusinessId || "none"} status=${formatted.statusCode} code=${formatted.errorCode} errorStatus=${formatted.errorStatus || "none"} totalMs=${Date.now() - reqStart}: ${formatted.message}`
          );
          return {
            status: formatted.statusCode,
            body: {
              errorCode: formatted.errorCode,
              error: formatted.message,
              stage: innerStage,
              ...formatted.errorStatus ? { errorStatus: formatted.errorStatus } : {},
              ...formatted.errorReason ? { errorReason: formatted.errorReason } : {}
            }
          };
        } finally {
          inFlightAiChatRequests.delete(dedupKey);
        }
      })();
      inFlightAiChatRequests.set(dedupKey, workPromise);
      const outcome = await workPromise;
      res.status(outcome.status).json(outcome.body);
    } catch (err) {
      const formatted = formatGeminiErrorResponse(err, "Unable to process AI chat right now.");
      console.error(
        `[NEXORA AI Chat] outer_failed stage=${stage} business=${traceBusinessId || "none"} status=${formatted.statusCode} code=${formatted.errorCode} totalMs=${Date.now() - reqStart}: ${formatted.message}`
      );
      res.status(formatted.statusCode).json({
        errorCode: formatted.errorCode,
        error: formatted.message,
        stage,
        ...formatted.errorStatus ? { errorStatus: formatted.errorStatus } : {},
        ...formatted.errorReason ? { errorReason: formatted.errorReason } : {}
      });
    }
  });
  app.post("/api/weekly-reports/analyze", async (req, res) => {
    const reqStart = Date.now();
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const generateAiContent = options?.aiDeps?.generateContent ?? runGeminiGenerateContent;
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({
          errorCode: "AUTH_REQUIRED",
          error: "Authentication required to analyze weekly business reports."
        });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verified = await verifyAiToken(token);
      if (!verified) {
        res.status(401).json({
          errorCode: "AUTH_INVALID",
          error: "Invalid or expired authentication token."
        });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({
          errorCode: "EMAIL_NOT_VERIFIED",
          error: "Verified active account required."
        });
        return;
      }
      const parsedBody = weeklyReportAnalyzeSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({
          errorCode: "AI_INVALID_REQUEST",
          error: "Invalid weekly report analysis payload."
        });
        return;
      }
      const body = parsedBody.data;
      const langCode = body.language === "sw" ? "sw" : body.language === "fr" ? "fr" : "en";
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const projectEnc = encodeURIComponent(firebaseConfig.projectId);
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
      const accessCheck = await verifyAiBusiness(
        firestoreBase,
        token,
        verified.uid,
        body.businessId,
        "reports"
      );
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({
          errorCode: accessCheck.status === 503 ? "FIREBASE_ERROR" : "BUSINESS_ACCESS_DENIED",
          error: accessCheck.error
        });
        return;
      }
      const rpt = body.report;
      const fullReport = {
        id: buildWeeklyReportDocId(body.businessId, String(body.report.weekStartDate)),
        businessId: body.businessId,
        ownerId: accessCheck.ownerId,
        businessName: String(body.report.businessName || "Business"),
        timezone: WEEKLY_CYCLE_TIMEZONE,
        currency: String(body.report.currency || "TZS"),
        weekStartDate: String(body.report.weekStartDate),
        weekEndDate: String(body.report.weekEndDate),
        weekStartIso: `${String(body.report.weekStartDate)}T00:00:00`,
        weekEndIso: `${String(body.report.weekEndDate)}T23:59:59`,
        status: "closed",
        generationSource: "manual",
        totalSales: Number(body.report.totalSales || 0),
        salesCount: Number(body.report.salesCount || 0),
        otherIncome: Number(body.report.otherIncome || 0),
        cogs: Number(body.report.cogs || 0),
        totalExpenses: Number(body.report.totalExpenses || 0),
        expensesCount: Number(body.report.expensesCount || 0),
        expenseByCategory: body.report.expenseByCategory || {},
        grossProfit: Number(body.report.grossProfit || 0),
        netProfit: Number(body.report.netProfit || 0),
        profitMarginPct: Number(body.report.profitMarginPct || 0),
        productsSold: Array.isArray(body.report.productsSold) ? body.report.productsSold : [],
        outstandingCustomerDebts: Number(body.report.outstandingCustomerDebts || 0),
        unpaidCustomerDebtsCount: Number(body.report.unpaidCustomerDebtsCount || 0),
        supplierDebts: Number(body.report.supplierDebts || 0),
        unpaidSupplierDebtsCount: Number(body.report.unpaidSupplierDebtsCount || 0),
        paymentsReceived: Number(body.report.paymentsReceived || 0),
        paymentsReceivedCount: Number(body.report.paymentsReceivedCount || 0),
        supplierPaymentsMade: Number(body.report.supplierPaymentsMade || 0),
        inventoryMovements: rpt.inventoryMovements || {
          unitsSoldInWeek: 0,
          unitsPurchasedInWeek: 0,
          stockAdjustmentsAdded: 0,
          stockAdjustmentsRemoved: 0,
          movementsCount: 0,
          closingStockUnits: 0,
          stockCostValue: 0,
          stockRetailValue: 0,
          lowStockCount: 0,
          outOfStockCount: 0
        },
        businessStats: rpt.businessStats || {
          averageOrderValue: 0,
          collectionRatePct: 0,
          topSellingProduct: null,
          topSellingUnits: 0,
          bestDayDate: null,
          bestDaySales: 0,
          activeSaleDays: 0
        },
        previousWeekComparison: rpt.previousWeekComparison ?? void 0,
        txFingerprint: "api-analyze",
        syncRevision: 1
      };
      const fallbackInsights = buildFallbackWeeklyAiAnalysis(fullReport, langCode);
      if (!options?.aiDeps?.generateContent && getResolvedGeminiApiKeys().length === 0) {
        res.json({ insights: fallbackInsights, source: "deterministic" });
        return;
      }
      const targetLangName = LANGUAGE_NAMES[langCode] || "English";
      try {
        const aiRes = await generateAiContent(
          {
            model: "gemini-4-hydrogen",
            contents: `Analyze this verified weekly business performance report JSON (Monday 00:00 \u2013 Sunday 23:59 Africa/Dar_es_Salaam) and return grounded executive insights strictly in ${targetLangName}:
${JSON.stringify(body.report)}`,
            config: {
              systemInstruction: [
                "You are NEXORA AI Weekly Business Analyst.",
                `Write strictly in natural ${targetLangName}.`,
                "Cite ONLY exact figures, product names, categories, and dates present in the JSON report.",
                "NEVER invent or estimate missing financial records.",
                "Compare with previousWeekComparison when present to determine if sales rose, fell, or remained stable."
              ].join(" "),
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  headline: { type: Type.STRING },
                  executiveSummary: { type: Type.STRING },
                  salesTrendDirection: { type: Type.STRING, enum: ["rose", "fell", "stable"] },
                  salesComparisonNote: { type: Type.STRING },
                  topProductsSummary: { type: Type.STRING },
                  expenseTrendNote: { type: Type.STRING },
                  debtObservation: { type: Type.STRING },
                  recommendations: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING }
                  }
                },
                required: [
                  "headline",
                  "executiveSummary",
                  "salesTrendDirection",
                  "salesComparisonNote",
                  "topProductsSummary",
                  "expenseTrendNote",
                  "debtObservation",
                  "recommendations"
                ]
              }
            }
          },
          { totalBudgetMs: computeRemainingAiBudget(reqStart) }
        );
        const parsedJson = parseGeminiJsonPayload(
          extractGeminiResponseText(aiRes)
        );
        if (!parsedJson.headline || !parsedJson.executiveSummary || !Array.isArray(parsedJson.recommendations)) {
          res.json({ insights: fallbackInsights, source: "deterministic_fallback" });
          return;
        }
        const trendDir = parsedJson.salesTrendDirection === "rose" || parsedJson.salesTrendDirection === "fell" ? parsedJson.salesTrendDirection : "stable";
        const insights = {
          headline: String(parsedJson.headline).slice(0, 220),
          executiveSummary: String(parsedJson.executiveSummary).slice(0, 1200),
          salesTrendDirection: trendDir,
          salesComparisonNote: String(parsedJson.salesComparisonNote || fallbackInsights.salesComparisonNote).slice(0, 600),
          topProductsSummary: String(parsedJson.topProductsSummary || fallbackInsights.topProductsSummary).slice(0, 600),
          expenseTrendNote: String(parsedJson.expenseTrendNote || fallbackInsights.expenseTrendNote).slice(0, 600),
          debtObservation: String(parsedJson.debtObservation || fallbackInsights.debtObservation).slice(0, 600),
          recommendations: parsedJson.recommendations.map((r) => String(r).slice(0, 320)).filter(Boolean).slice(0, 5),
          model: "gemini-4-hydrogen",
          language: langCode,
          generatedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        res.json({ insights, source: "ai" });
      } catch (aiErr) {
        const formatted = formatGeminiErrorResponse(aiErr, "Fallback activated");
        console.warn(
          `[NEXORA Weekly Report AI] Using deterministic fallback (${formatted.statusCode}/${formatted.errorCode}): ${formatted.message}`
        );
        res.json({ insights: fallbackInsights, source: "deterministic_fallback" });
      }
    } catch (err) {
      console.error("Weekly Report AI Error:", err);
      res.status(500).json({
        errorCode: "AI_SERVER_ERROR",
        error: "Unable to analyze weekly business report right now."
      });
    }
  });
  app.post("/api/messaging/notify", idempotencyGuard.middleware("messaging-notify"), async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ error: "Authentication required for messaging notification." });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verified = await verifyFirebaseIdToken(token);
      if (!verified) {
        res.status(401).json({ error: "Invalid or expired authentication token." });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ error: "Verified active account required." });
        return;
      }
      const parsedBody = messagingNotifyRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: "Invalid messaging notification payload." });
        return;
      }
      const body = parsedBody.data;
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const projectEnc = encodeURIComponent(firebaseConfig.projectId);
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
      let authorizedTargets = [];
      if (body.eventType === "direct_message") {
        const convRes = await fetch(
          `${firestoreBase}/documents/direct_conversations/${encodeURIComponent(body.targetId)}`,
          { method: "GET", headers: { Authorization: `Bearer ${token}` } }
        );
        if (!convRes.ok) {
          res.status(403).json({ error: "Forbidden: Conversation access denied." });
          return;
        }
        const convDoc = await convRes.json();
        const participants = (convDoc.fields?.participantUids?.arrayValue?.values || []).map((v) => v.stringValue || "").filter(Boolean);
        if (!participants.includes(verified.uid)) {
          res.status(403).json({ error: "Forbidden: Caller is not a conversation participant." });
          return;
        }
        authorizedTargets = participants.filter((u) => u !== verified.uid);
      } else {
        const membershipId = `${body.targetId}_${verified.uid}`;
        const memRes = await fetch(
          `${firestoreBase}/documents/group_memberships/${encodeURIComponent(membershipId)}`,
          { method: "GET", headers: { Authorization: `Bearer ${token}` } }
        );
        if (!memRes.ok) {
          res.status(403).json({ error: "Forbidden: Active group membership required." });
          return;
        }
        const memDoc = await memRes.json();
        if (memDoc.fields?.status?.stringValue !== "active") {
          res.status(403).json({ error: "Forbidden: Active group membership required." });
          return;
        }
        const candidateTargets = body.recipientUid ? [body.recipientUid] : Array.isArray(body.targetUids) ? body.targetUids : [];
        authorizedTargets = Array.from(
          new Set(candidateTargets.filter((u) => typeof u === "string" && u.trim() && u !== verified.uid))
        ).slice(0, 50);
      }
      if (authorizedTargets.length === 0) {
        res.json({ ok: true, relayed: false, sentCount: 0, reason: "no_recipients" });
        return;
      }
      const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "";
      if (!rawSa.trim()) {
        res.json({
          ok: true,
          relayed: false,
          sentCount: 0,
          reason: "no_service_account"
        });
        return;
      }
      const sa = JSON.parse(rawSa);
      if (!sa.client_email || !sa.private_key) {
        res.json({
          ok: true,
          relayed: false,
          sentCount: 0,
          reason: "incomplete_service_account"
        });
        return;
      }
      const nowSec = Math.floor(Date.now() / 1e3);
      const jwtHeader = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
      const jwtClaim = Buffer.from(
        JSON.stringify({
          iss: sa.client_email,
          scope: "https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore",
          aud: sa.token_uri || "https://oauth2.googleapis.com/token",
          iat: nowSec,
          exp: nowSec + 3600
        })
      ).toString("base64url");
      const signer = crypto7.createSign("RSA-SHA256");
      signer.update(`${jwtHeader}.${jwtClaim}`);
      const jwtSig = signer.sign(sa.private_key).toString("base64url");
      const tokenRes = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion: `${jwtHeader}.${jwtClaim}.${jwtSig}`
        })
      });
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenData.access_token) {
        res.json({ ok: true, relayed: false, sentCount: 0, reason: "oauth_unavailable" });
        return;
      }
      const fcmTokens = [];
      for (let i = 0; i < authorizedTargets.length; i += 10) {
        const chunk = authorizedTargets.slice(i, i + 10);
        const queryRes = await fetch(`${firestoreBase}/documents:runQuery`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenData.access_token}`
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: "fcm_tokens" }],
              where: {
                compositeFilter: {
                  op: "AND",
                  filters: [
                    {
                      fieldFilter: {
                        field: { fieldPath: "ownerId" },
                        op: "IN",
                        value: { arrayValue: { values: chunk.map((uid) => ({ stringValue: uid })) } }
                      }
                    },
                    {
                      fieldFilter: {
                        field: { fieldPath: "enabled" },
                        op: "EQUAL",
                        value: { booleanValue: true }
                      }
                    }
                  ]
                }
              },
              limit: 50
            }
          })
        });
        if (queryRes.ok) {
          const rows = await queryRes.json().catch(() => []);
          for (const row of rows) {
            const tok = row.document?.fields?.token?.stringValue;
            if (tok && tok.length >= 10 && !fcmTokens.includes(tok)) {
              fcmTokens.push(tok);
            }
          }
        }
      }
      if (fcmTokens.length === 0) {
        res.json({ ok: true, relayed: false, sentCount: 0, reason: "no_recipient_tokens" });
        return;
      }
      const payload = buildMessagingFcmNotification({
        eventType: body.eventType,
        senderName: body.senderName,
        conversationOrGroupId: body.targetId,
        messageId: body.messageId,
        messageType: body.messageType,
        text: body.text,
        mediaName: body.mediaName,
        groupName: body.groupName,
        language: body.language || "en"
      });
      let sentCount = 0;
      let failedCount = 0;
      for (const fcmToken of fcmTokens.slice(0, 50)) {
        const fcmRes = await fetch(
          `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/messages:send`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${tokenData.access_token}`
            },
            body: JSON.stringify({
              message: {
                token: fcmToken,
                notification: {
                  title: payload.title,
                  body: payload.body
                },
                data: payload.data,
                webpush: {
                  notification: {
                    title: payload.title,
                    body: payload.body,
                    icon: "/pwa-192x192.png",
                    tag: payload.tag
                  },
                  fcm_options: { link: payload.route }
                }
              }
            })
          }
        );
        if (fcmRes.ok) sentCount += 1;
        else failedCount += 1;
      }
      res.json({
        ok: true,
        relayed: sentCount > 0,
        sentCount,
        failedCount
      });
    } catch (err) {
      console.error("Messaging Notify Error:", err);
      res.status(500).json({ error: "Unable to relay messaging notification right now." });
    }
  });
  app.post("/api/ai/business-brain", async (req, res) => {
    const reqStart = Date.now();
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const fetchBizContext = options?.aiDeps?.fetchBusinessContext ?? fetchAuthorizedBusinessAiContext;
      const generateAiContent = options?.aiDeps?.generateContent ?? runGeminiGenerateContent;
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({
          ok: false,
          errorCode: "AUTH_REQUIRED",
          error: "Authentication required to access My Business Brain."
        });
        return;
      }
      const idToken = authHeader.slice(7).trim();
      const decoded = await verifyAiToken(idToken);
      if (!decoded) {
        res.status(401).json({
          ok: false,
          errorCode: "INVALID_SESSION",
          error: "Session is invalid or expired. Please sign in again."
        });
        return;
      }
      if (decoded.disabled) {
        res.status(403).json({
          ok: false,
          errorCode: "ACCOUNT_DISABLED",
          error: "This account is disabled."
        });
        return;
      }
      if (!decoded.emailVerified) {
        res.status(403).json({
          ok: false,
          errorCode: "EMAIL_NOT_VERIFIED",
          error: "Verified email required to access My Business Brain."
        });
        return;
      }
      const body = req.body || {};
      const businessId = String(body.businessId || "").trim();
      if (!businessId) {
        res.status(400).json({
          ok: false,
          errorCode: "MISSING_BUSINESS_ID",
          error: "A businessId is required for My Business Brain."
        });
        return;
      }
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseConfig.projectId
      )}/databases/${dbId}`;
      const access = await verifyAiBusiness(
        firestoreBase,
        idToken,
        decoded.uid,
        businessId,
        "ai"
      );
      if (access.ok === false) {
        res.status(access.status).json({
          ok: false,
          errorCode: "BUSINESS_ACCESS_DENIED",
          error: access.error
        });
        return;
      }
      const prefetchedBizDoc = "rawBizFields" in access && access.rawBizFields ? { ...decodeFirestoreFields(access.rawBizFields), id: businessId } : null;
      const rawLang = String(body.language || "").trim().toLowerCase().slice(0, 2);
      const langCode = rawLang && rawLang in LANGUAGE_NAMES ? rawLang : "en";
      const targetLanguage = LANGUAGE_NAMES[langCode] || "English";
      const context = await fetchBizContext({
        firestoreBase,
        token: idToken,
        uid: decoded.uid,
        ownerId: access.ownerId,
        businessId,
        clientContext: { businessId },
        userMessage: "business brain dashboard sales profit expenses inventory debts alerts",
        prefetchedBizDoc
      });
      const brain = context.businessBrain;
      const includeBriefing = Boolean(body.includeBriefing);
      const hasCustomGenerator = Boolean(options?.aiDeps?.generateContent);
      const configuredKey = getResolvedGeminiApiKey();
      if (!includeBriefing) {
        res.json({
          ok: true,
          businessBrain: brain ?? null,
          briefing: null,
          model: null,
          aiStatus: {
            configured: Boolean(configuredKey || hasCustomGenerator),
            errorCode: configuredKey || hasCustomGenerator ? null : "AI_NOT_CONFIGURED",
            message: configuredKey || hasCustomGenerator ? null : "Gemini AI is not configured on this server right now."
          }
        });
        return;
      }
      if (!configuredKey && !hasCustomGenerator) {
        res.json({
          ok: true,
          businessBrain: brain ?? null,
          briefing: null,
          model: null,
          aiStatus: {
            configured: false,
            errorCode: "AI_NOT_CONFIGURED",
            message: "Gemini AI is not configured on this server right now."
          }
        });
        return;
      }
      const compactBrain = brain ? {
        businessName: brain.businessName,
        currency: brain.currency,
        todayDate: brain.todayDate,
        today: brain.today,
        currentWeek: brain.currentWeek,
        currentMonth: brain.currentMonth,
        inventory: brain.inventory,
        debts: brain.debts,
        proactiveAlerts: Array.isArray(brain.proactiveAlerts) ? brain.proactiveAlerts.slice(0, 8) : [],
        growthAdvisor: Array.isArray(brain.growthAdvisor) ? brain.growthAdvisor.slice(0, 5) : []
      } : {};
      const systemInstruction = [
        "You are MY BUSINESS BRAIN, the executive intelligence engine inside NEXORA MAX.",
        `Write naturally in ${targetLanguage}. Plain text only \u2014 no Markdown, no headings (#), no bold (**), no bullet symbols.`,
        "Deliver a crisp 3 to 5 sentence executive briefing using ONLY the verified business snapshot JSON below.",
        "Mention today and current week/month sales, the highest-priority alert (stock, overdue/due-soon debt, or expense spike), and one concrete recommended next action.",
        'STRICT COST & PROFIT RULE: If costReliability is "missing" or netProfit is null, DO NOT invent or quote a profit figure \u2014 state plainly that product cost prices are missing so net profit cannot be reliably calculated yet.'
      ].join("\n");
      try {
        const aiResult = await generateAiContent(
          {
            model: "gemini-4-hydrogen",
            contents: `Generate an executive Business Brain briefing from this verified snapshot:
${JSON.stringify(compactBrain).slice(0, 14e3)}`,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
            }
          },
          { totalBudgetMs: computeRemainingAiBudget(reqStart) }
        );
        const cleaned = stripMarkdownForChat(String(aiResult.text || "").trim());
        const modelVersion = "modelVersion" in aiResult && aiResult.modelVersion ? String(aiResult.modelVersion) : "gemini-4-hydrogen";
        res.json({
          ok: true,
          businessBrain: brain ?? null,
          briefing: cleaned || null,
          model: modelVersion,
          aiStatus: {
            configured: true,
            errorCode: null,
            message: null
          }
        });
      } catch (aiErr) {
        const formatted = formatGeminiErrorResponse(aiErr, langCode);
        res.json({
          ok: true,
          businessBrain: brain ?? null,
          briefing: null,
          model: null,
          aiStatus: {
            configured: formatted.errorCode !== "AI_NOT_CONFIGURED",
            errorCode: formatted.errorCode,
            message: formatted.message
          }
        });
      }
    } catch (err) {
      console.error("Business Brain Error:", err);
      res.status(500).json({
        ok: false,
        errorCode: "INTERNAL_ERROR",
        error: "Unable to load My Business Brain right now."
      });
    }
  });
  app.post("/api/ai/scan-inventory", async (req, res) => {
    const reqStart = Date.now();
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const generateAiContent = options?.aiDeps?.generateContent ?? runGeminiGenerateContent;
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({
          ok: false,
          errorCode: "AUTH_REQUIRED",
          error: "Authentication required to use AI Smart Scanner."
        });
        return;
      }
      const idToken = authHeader.slice(7).trim();
      const decoded = await verifyAiToken(idToken);
      if (!decoded) {
        res.status(401).json({
          ok: false,
          errorCode: "INVALID_SESSION",
          error: "Session is invalid or expired. Please sign in again."
        });
        return;
      }
      if (decoded.disabled) {
        res.status(403).json({
          ok: false,
          errorCode: "ACCOUNT_DISABLED",
          error: "This account is disabled."
        });
        return;
      }
      if (!decoded.emailVerified) {
        res.status(403).json({
          ok: false,
          errorCode: "EMAIL_NOT_VERIFIED",
          error: "A verified email address is required to use AI Smart Scanner."
        });
        return;
      }
      const body = req.body || {};
      const businessId = cleanText(body.businessId, 128);
      if (!businessId || !/^[a-zA-Z0-9_-]{3,128}$/.test(businessId)) {
        res.status(400).json({
          ok: false,
          errorCode: "MISSING_BUSINESS_ID",
          error: "A valid businessId is required to scan inventory documents."
        });
        return;
      }
      const rawImages = Array.isArray(body.images) ? body.images : [];
      if (rawImages.length === 0) {
        res.status(400).json({
          ok: false,
          errorCode: "MISSING_IMAGES",
          error: "Please capture or upload at least one image."
        });
        return;
      }
      if (rawImages.length > 6) {
        res.status(400).json({
          ok: false,
          errorCode: "TOO_MANY_IMAGES",
          error: "Please scan up to 6 pages per request."
        });
        return;
      }
      const allowedMime = /* @__PURE__ */ new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
      const validatedImages = [];
      let totalBytes = 0;
      const MAX_SINGLE_BYTES = 2 * 1024 * 1024;
      const MAX_TOTAL_BYTES = 4.2 * 1024 * 1024;
      for (let i = 0; i < rawImages.length; i += 1) {
        const entry = rawImages[i] || {};
        const rawMime = cleanText(entry.mimeType, 32).toLowerCase();
        const mimeType = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
        if (!allowedMime.has(mimeType)) {
          res.status(400).json({
            ok: false,
            errorCode: "INVALID_IMAGE_TYPE",
            error: "Unsupported image format. Please use JPEG, PNG, or WebP photos."
          });
          return;
        }
        const rawB64 = String(entry.dataBase64 || "").trim();
        const strippedB64 = rawB64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "").replace(/\s+/g, "");
        if (!strippedB64 || !/^[A-Za-z0-9+/=]+$/.test(strippedB64)) {
          res.status(400).json({
            ok: false,
            errorCode: "INVALID_IMAGE_DATA",
            error: `Image ${i + 1} is corrupted or unreadable. Please retake or re-upload.`
          });
          return;
        }
        const decodedBytes = Math.floor(strippedB64.length * 3 / 4);
        if (decodedBytes < 64) {
          res.status(400).json({
            ok: false,
            errorCode: "INVALID_IMAGE_DATA",
            error: `Image ${i + 1} is empty or too small to analyze.`
          });
          return;
        }
        if (decodedBytes > MAX_SINGLE_BYTES) {
          res.status(413).json({
            ok: false,
            errorCode: "IMAGE_TOO_LARGE",
            error: `Image ${i + 1} exceeds the 2MB limit after compression. Please capture a clearer smaller photo.`
          });
          return;
        }
        totalBytes += decodedBytes;
        if (totalBytes > MAX_TOTAL_BYTES) {
          res.status(413).json({
            ok: false,
            errorCode: "PAYLOAD_TOO_LARGE",
            error: "Total uploaded image size is too large for one scan. Please scan fewer pages per batch."
          });
          return;
        }
        validatedImages.push({
          mimeType,
          data: strippedB64,
          label: cleanText(entry.label, 80) || `Page ${i + 1}`
        });
      }
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseConfig.projectId
      )}/databases/${dbId}`;
      const access = await verifyAiBusiness(
        firestoreBase,
        idToken,
        decoded.uid,
        businessId,
        "inventory"
      );
      if (access.ok === false) {
        res.status(access.status).json({
          ok: false,
          errorCode: "BUSINESS_ACCESS_DENIED",
          error: access.error
        });
        return;
      }
      const hasCustomGenerator = Boolean(options?.aiDeps?.generateContent);
      const configuredKey = getResolvedGeminiApiKey();
      if (!configuredKey && !hasCustomGenerator) {
        res.status(503).json({
          ok: false,
          errorCode: "AI_NOT_CONFIGURED",
          error: "Gemini AI is not configured on this server right now."
        });
        return;
      }
      const rawLang = cleanText(body.language, 8).toLowerCase().slice(0, 2);
      const langCode = rawLang && rawLang in LANGUAGE_NAMES ? rawLang : "en";
      const targetLanguage = LANGUAGE_NAMES[langCode] || "English";
      const existingCurrency = cleanText(body.existingCurrency, 8).toUpperCase() || "TZS";
      const docTypeHint = normalizeScannerDocumentType(body.documentTypeHint);
      const imageParts = validatedImages.map((img) => ({
        inlineData: {
          mimeType: img.mimeType,
          data: img.data
        }
      }));
      const promptLines = [
        `Analyze ${validatedImages.length} uploaded business document image(s) (indexed 0 to ${validatedImages.length - 1}).`,
        docTypeHint !== "unknown" ? `User document type hint: ${docTypeHint}.` : "Auto-detect document type: handwritten_list, printed_list, supplier_invoice, purchase_receipt, stock_count_sheet, or unknown.",
        `Business default currency: ${existingCurrency}.`,
        `Required language for ALL warnings/notes: ${targetLanguage} (${langCode}). Preserve product names verbatim in their original written language.`,
        "Return strict JSON following the responseSchema."
      ];
      const systemInstruction = [
        "You are NEXORA AI Smart Scanner, an expert OCR and structured inventory extraction engine for African and international businesses.",
        "Extract every product line visible in the provided image(s), whether printed, handwritten, tabular, receipt, supplier invoice, or stock-count sheet.",
        "CRITICAL ACCURACY RULES:",
        "1. Preserve each product name verbatim in its original language (Swahili, English, French, Arabic, etc.). Do NOT translate product names.",
        "2. NEVER invent, estimate, or default missing/unreadable quantities, purchase prices, selling prices, or totals to 0. ALWAYS use null when a value is missing, blank, cut off, or illegible.",
        "3. Use 0 ONLY when an explicit zero is clearly written on the page.",
        '4. Parse localized number and currency formats accurately (e.g., "15,000", "15.000", "12 500", "12,500/=", "TZS 8,500", "25k"). Output clean numeric values.',
        "5. If the document is a supplier invoice or purchase receipt, unit price is typically costPrice (purchase price), NOT sellingPrice. Leave sellingPrice null unless explicitly listed.",
        "6. Extract supplierName, supplierPhone, invoiceNumber, documentDate (YYYY-MM-DD if clear), currency, subtotal, taxAmount, and totalAmount when visible.",
        '7. Mark confidence as "low", "medium", or "high" for every row. Put any questionable field names in uncertainFields from: ["name","quantity","costPrice","sellingPrice","lineTotal","unit","sku","math_mismatch"].',
        '8. If a line is partially blurry, still include it with confidence="low" and note what is unclear so the user can review it before saving.',
        '9. Extract SKU or barcode strictly when clearly printed/visible; otherwise empty string "".',
        "10. Record sourcePageIndex (0-based) accurately matching which image each item came from.",
        "11. If an image is totally unreadable, blurry, or contains no products, return items: [] and add a clear warning explaining why in " + targetLanguage + ".",
        "12. NEVER treat a receipt or invoice as a completed sale."
      ].join("\n");
      const aiRes = await generateAiContent(
        {
          model: "gemini-4-hydrogen",
          contents: {
            parts: [
              ...imageParts,
              { text: promptLines.join("\n") }
            ]
          },
          config: {
            systemInstruction,
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                documentType: { type: Type.STRING },
                supplierName: { type: Type.STRING, nullable: true },
                supplierPhone: { type: Type.STRING, nullable: true },
                invoiceNumber: { type: Type.STRING, nullable: true },
                documentDate: { type: Type.STRING, nullable: true },
                currency: { type: Type.STRING, nullable: true },
                subtotal: { type: Type.NUMBER, nullable: true },
                taxAmount: { type: Type.NUMBER, nullable: true },
                totalAmount: { type: Type.NUMBER, nullable: true },
                languageDetected: { type: Type.STRING, nullable: true },
                warnings: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING }
                },
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      quantity: { type: Type.NUMBER, nullable: true },
                      unit: { type: Type.STRING, nullable: true },
                      costPrice: { type: Type.NUMBER, nullable: true },
                      sellingPrice: { type: Type.NUMBER, nullable: true },
                      lineTotal: { type: Type.NUMBER, nullable: true },
                      category: { type: Type.STRING, nullable: true },
                      sku: { type: Type.STRING, nullable: true },
                      confidence: { type: Type.STRING },
                      uncertainFields: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING }
                      },
                      rawLine: { type: Type.STRING, nullable: true },
                      note: { type: Type.STRING, nullable: true },
                      sourcePageIndex: { type: Type.INTEGER, nullable: true }
                    },
                    required: ["name"]
                  }
                }
              },
              required: ["documentType", "items", "warnings"]
            },
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
          }
        },
        { totalBudgetMs: computeRemainingAiBudget(reqStart) }
      );
      const rawText = (aiRes.text || "").trim();
      let parsed = null;
      try {
        const cleanedJson = rawText.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim();
        parsed = JSON.parse(cleanedJson);
      } catch {
        res.status(502).json({
          ok: false,
          errorCode: "AI_BAD_RESPONSE",
          error: "Could not read structured product data from the AI response. Please retry with a clearer photo."
        });
        return;
      }
      const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
      const scanNonce = crypto7.randomBytes(4).toString("hex");
      const items = rawItems.slice(0, 250).map((rawItem, idx) => {
        const rawPageIdx = Number(rawItem?.sourcePageIndex);
        const pageIdx = Number.isFinite(rawPageIdx) && rawPageIdx >= 0 && rawPageIdx < validatedImages.length ? Math.floor(rawPageIdx) : 0;
        const pageLabel = validatedImages[pageIdx]?.label || `Page ${pageIdx + 1}`;
        return normalizeScannedItem({
          raw: rawItem || {},
          tempId: `scan_${scanNonce}_${idx}`,
          businessId,
          sourcePageIndex: pageIdx,
          sourceLabel: pageLabel
        });
      });
      const warnings = Array.isArray(parsed?.warnings) ? parsed.warnings.map((w) => cleanText(w, 240)).filter(Boolean).slice(0, 10) : [];
      if (items.length === 0 && warnings.length === 0) {
        warnings.push(
          langCode === "sw" ? "Hakuna bidhaa zilizoonekana wazi kwenye picha. Tafadhali piga picha yenye mwanga mzuri na karibu zaidi." : langCode === "fr" ? "Aucun produit lisible d\xE9tect\xE9 sur la photo. Veuillez reprendre une photo plus nette." : "No readable products were detected. Try taking a clearer, well-lit photo closer to the text."
        );
      }
      const documentSummary = {
        documentType: normalizeScannerDocumentType(parsed?.documentType ?? docTypeHint),
        supplierName: cleanText(parsed?.supplierName, 140),
        supplierPhone: cleanText(parsed?.supplierPhone, 48),
        invoiceNumber: cleanText(parsed?.invoiceNumber, 64),
        documentDate: cleanText(parsed?.documentDate, 32),
        currency: cleanText(parsed?.currency, 8).toUpperCase() || existingCurrency,
        subtotal: parseLocalizedNumber(parsed?.subtotal),
        taxAmount: parseLocalizedNumber(parsed?.taxAmount),
        totalAmount: parseLocalizedNumber(parsed?.totalAmount),
        pageCount: validatedImages.length,
        warnings,
        languageDetected: cleanText(parsed?.languageDetected, 24) || langCode
      };
      const usedModel = "modelVersion" in aiRes && aiRes.modelVersion ? String(aiRes.modelVersion) : "gemini-4-hydrogen";
      res.json({
        ok: true,
        businessId,
        model: usedModel,
        documentSummary,
        items
      });
    } catch (err) {
      const formatted = formatGeminiErrorResponse(
        err,
        "Unable to analyze the uploaded image right now. Please retry."
      );
      console.error("[AI Smart Scanner] scan failed:", formatted.statusCode, formatted.errorCode);
      res.status(formatted.statusCode || 500).json({
        ok: false,
        errorCode: formatted.errorCode,
        error: formatted.message
      });
    }
  });
  app.post("/api/ai/logistics-intelligence", async (req, res) => {
    const reqStart = Date.now();
    try {
      const verifyAiToken = options?.aiDeps?.verifyToken ?? verifyFirebaseIdToken;
      const verifyAiBusiness = options?.aiDeps?.verifyBusinessAccess ?? verifyBusinessMemberPermission;
      const generateAiContent = options?.aiDeps?.generateContent ?? runGeminiGenerateContent;
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({ errorCode: "AUTH_REQUIRED", error: "Authentication required." });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verified = await verifyAiToken(token);
      if (!verified) {
        res.status(401).json({ errorCode: "AUTH_INVALID", error: "Invalid or expired authentication token." });
        return;
      }
      if (verified.disabled || !verified.emailVerified) {
        res.status(403).json({ errorCode: "AUTH_FORBIDDEN", error: "Verified active account required." });
        return;
      }
      const parsed = logisticsAiIntelligenceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ errorCode: "AI_INVALID_REQUEST", error: "Valid logistics analysis payload required." });
        return;
      }
      const { businessId, reportType, trackingCode, vehicleId } = parsed.data;
      const rawLang = (parsed.data.language || "").trim().toLowerCase().slice(0, 2);
      const langCode = rawLang && rawLang in LANGUAGE_NAMES ? rawLang : "en";
      const targetLanguage = LANGUAGE_NAMES[langCode] || "English";
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
      const firestoreBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseConfig.projectId
      )}/databases/${dbId}`;
      const accessCheck = await verifyAiBusiness(firestoreBase, token, verified.uid, businessId, "logistics");
      if (accessCheck.ok === false) {
        res.status(accessCheck.status).json({
          errorCode: accessCheck.status === 503 ? "FIREBASE_ERROR" : "ACCESS_DENIED",
          error: accessCheck.error
        });
        return;
      }
      const prefetchedBizDoc = "rawBizFields" in accessCheck && accessCheck.rawBizFields ? { ...decodeFirestoreFields(accessCheck.rawBizFields), id: businessId } : null;
      const fetchBizCtx = options?.aiDeps?.fetchBusinessContext ?? fetchAuthorizedBusinessAiContext;
      const bizCtx = await fetchBizCtx({
        firestoreBase,
        token,
        uid: verified.uid,
        ownerId: accessCheck.ownerId,
        businessId,
        clientContext: { businessId, businessName: "Logistics Workspace" },
        userMessage: "logistics shipment vehicle gps geofence security",
        prefetchedBizDoc
      });
      const logSummary = bizCtx.logisticsSummary || {};
      const groundedMetrics = {
        shipmentsTotal: Number(logSummary.shipmentsTotal || 0),
        shipmentsInTransit: Number(logSummary.shipmentsInTransit || 0),
        shipmentsDelayed: Number(logSummary.shipmentsDelayed || 0),
        shipmentsDelivered: Number(logSummary.shipmentsDelivered || 0),
        vehiclesTotal: Number(logSummary.vehiclesTotal || 0),
        vehiclesOnlineOrMoving: Number(logSummary.vehiclesOnlineOrMoving || 0),
        activeTripsCount: Number(logSummary.activeTripsCount || 0),
        gpsDevicesOnlineCount: Number(logSummary.gpsDevicesOnlineCount || 0),
        activeGeofencesCount: Number(logSummary.activeGeofencesCount || 0),
        recentSecurityAlertsCount: Number(logSummary.recentSecurityAlertsCount || 0)
      };
      const missingGpsCount = Number(logSummary.shipmentsMissingGpsCount || 0);
      const staleGpsCount = Number(logSummary.shipmentsStaleGpsCount || 0);
      const buildFallbackLogisticsAnalysis = () => {
        const delayed = groundedMetrics.shipmentsDelayed;
        const inTransit = groundedMetrics.shipmentsInTransit;
        const alerts = groundedMetrics.recentSecurityAlertsCount;
        const summary = langCode === "sw" ? `Mizigo ${groundedMetrics.shipmentsTotal} imesajiliwa (${inTransit} iko safarini, ${delayed} imechelewa, ${groundedMetrics.shipmentsDelivered} imewasilishwa). Magari ${groundedMetrics.vehiclesOnlineOrMoving}/${groundedMetrics.vehiclesTotal} yana mawimbi hai na kuna arifa ${alerts} za kiusalama.` : langCode === "fr" ? `${groundedMetrics.shipmentsTotal} exp\xE9ditions enregistr\xE9es (${inTransit} en transit, ${delayed} retard\xE9es, ${groundedMetrics.shipmentsDelivered} livr\xE9es). ${groundedMetrics.vehiclesOnlineOrMoving}/${groundedMetrics.vehiclesTotal} v\xE9hicules en ligne et ${alerts} alertes de s\xE9curit\xE9 r\xE9centes.` : `${groundedMetrics.shipmentsTotal} shipments recorded (${inTransit} in transit, ${delayed} delayed, ${groundedMetrics.shipmentsDelivered} delivered). ${groundedMetrics.vehiclesOnlineOrMoving}/${groundedMetrics.vehiclesTotal} vehicles active/online with ${alerts} recent security or movement alerts.`;
        const fallbackWarnings = [];
        if (delayed > 0) fallbackWarnings.push(`${delayed} shipment(s) currently marked delayed.`);
        if (missingGpsCount > 0) fallbackWarnings.push(`${missingGpsCount} active shipment(s) have no GPS coordinates recorded yet.`);
        if (staleGpsCount > 0) fallbackWarnings.push(`${staleGpsCount} active shipment(s) have stale GPS timestamps (>5 min old).`);
        if (alerts > 0) fallbackWarnings.push(`${alerts} high/critical security or geofence alert(s) logged.`);
        return {
          reportType,
          language: langCode,
          generatedAtIso: (/* @__PURE__ */ new Date()).toISOString(),
          summary,
          highlights: [
            `Active trips: ${groundedMetrics.activeTripsCount}`,
            `Online GPS devices: ${groundedMetrics.gpsDevicesOnlineCount}`,
            `Active geofences: ${groundedMetrics.activeGeofencesCount}`
          ],
          warnings: fallbackWarnings,
          recommendations: groundedMetrics.shipmentsTotal === 0 && groundedMetrics.vehiclesTotal === 0 ? ["Register vehicles, GPS units, or shipments first to unlock route and ETA optimization."] : [
            "Review delayed shipments and verify GPS signal health on active vehicles.",
            ...missingGpsCount > 0 || staleGpsCount > 0 ? ["Enable consented driver smartphone GPS or verify hardware GPS webhook connectivity for shipments missing fresh updates."] : []
          ],
          groundedMetrics,
          source: "deterministic_fallback"
        };
      };
      if (!options?.aiDeps?.generateContent && getResolvedGeminiApiKeys().length === 0) {
        res.json(buildFallbackLogisticsAnalysis());
        return;
      }
      try {
        const aiRes = await generateAiContent(
          {
            model: "gemini-4-hydrogen",
            contents: [
              `Report Focus: ${reportType}`,
              ...trackingCode ? [`Target Tracking Code: ${trackingCode}`] : [],
              ...vehicleId ? [`Target Vehicle ID: ${vehicleId}`] : [],
              `Authorized Logistics Snapshot (JSON): ${JSON.stringify(logSummary)}`
            ].join("\n"),
            config: {
              systemInstruction: `You are NEXORA AI Tracking & Logistics Analyst. Write strictly in ${targetLanguage}. Use ONLY verified numbers, statuses, timestamps, and identifiers from the Authorized Logistics Snapshot JSON. Flag missing GPS coordinates, stale GPS updates (>5 minutes old), offline devices, and delayed shipments factually. Explain clearly if tracking is OFFLINE vs LAST KNOWN vs LIVE. NEVER invent GPS coordinates, routes, ETAs, speeds, or claim a shipment has arrived without explicit status evidence in the JSON. Clarify when relevant that satellite imagery is geographic context only and not live GPS tracking. Return clean JSON matching schema.`,
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  summary: { type: Type.STRING },
                  highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
                  warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
                  recommendations: { type: Type.ARRAY, items: { type: Type.STRING } }
                },
                required: ["summary", "highlights", "warnings", "recommendations"]
              },
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
            }
          },
          { totalBudgetMs: computeRemainingAiBudget(reqStart) }
        );
        const parsedAi = parseGeminiJsonPayload(extractGeminiResponseText(aiRes) || "{}");
        if (!parsedAi.summary) {
          res.json(buildFallbackLogisticsAnalysis());
          return;
        }
        const payload = {
          reportType,
          language: langCode,
          generatedAtIso: (/* @__PURE__ */ new Date()).toISOString(),
          summary: stripMarkdownForChat(parsedAi.summary) || parsedAi.summary,
          highlights: Array.isArray(parsedAi.highlights) ? parsedAi.highlights.slice(0, 6) : [],
          warnings: Array.isArray(parsedAi.warnings) ? parsedAi.warnings.slice(0, 6) : [],
          recommendations: Array.isArray(parsedAi.recommendations) ? parsedAi.recommendations.slice(0, 6) : [],
          groundedMetrics,
          source: "ai"
        };
        res.json(payload);
      } catch (aiErr) {
        console.warn(
          "[NEXORA AI Logistics Intelligence] deterministic fallback:",
          aiErr instanceof Error ? aiErr.message : "unknown error"
        );
        res.json(buildFallbackLogisticsAnalysis());
      }
    } catch (err) {
      console.error("Logistics AI Intelligence Error:", err);
      res.status(500).json({ errorCode: "AI_SERVER_ERROR", error: "Unable to analyze logistics right now." });
    }
  });
  {
    const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || "(default)");
    const projectEnc = encodeURIComponent(firebaseConfig.projectId);
    const firestoreBase = `https://firestore.googleapis.com/v1/projects/${projectEnc}/databases/${dbId}`;
    registerGlobalTrackingRoutes(app, {
      firestoreBase,
      projectId: firebaseConfig.projectId,
      databaseId: firebaseConfig.firestoreDatabaseId || "(default)",
      verifyFirebaseIdToken,
      verifyBusinessMemberPermission,
      decodeFirestoreFields,
      mintAdminAccessToken: async () => {
        const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "";
        return rawSa.trim() ? mintGoogleServiceAccessToken(rawSa) : null;
      },
      deps: options?.trackingGatewayDeps
    });
    registerWhatsAppRoutes(app, {
      firestoreBase,
      verifyFirebaseIdToken,
      verifyBusinessMemberPermission,
      decodeFirestoreFields,
      mintAdminAccessToken: async () => {
        const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "";
        return rawSa.trim() ? mintGoogleServiceAccessToken(rawSa) : null;
      },
      deps: options?.whatsappGatewayDeps
    });
    registerCloudinaryRoutes(app, {
      firestoreBase,
      verifyFirebaseIdToken,
      verifyBusinessMemberPermission,
      decodeFirestoreFields,
      mintAdminAccessToken: async () => {
        const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "";
        return rawSa.trim() ? mintGoogleServiceAccessToken(rawSa) : null;
      },
      deps: options?.cloudinaryGatewayDeps
    });
    registerCommunicationRoutes(app, {
      firestoreBase,
      verifyFirebaseIdToken,
      verifyBusinessMemberPermission,
      decodeFirestoreFields,
      mintAdminAccessToken: async () => {
        const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "";
        return rawSa.trim() ? mintGoogleServiceAccessToken(rawSa) : null;
      },
      deps: options?.communicationGatewayDeps
    });
    const sharedMintAdminToken = async () => {
      const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "";
      return rawSa.trim() ? mintGoogleServiceAccessToken(rawSa) : null;
    };
    registerFxRoutes(app, {
      firestoreBase,
      verifyFirebaseIdToken,
      mintAdminAccessToken: sharedMintAdminToken,
      decodeFirestoreFields
    });
    registerHqRoutes(app, {
      firestoreBase,
      ownerAdminEmail: OWNER_ADMIN_EMAIL,
      verifyFirebaseIdToken,
      mintAdminAccessToken: sharedMintAdminToken,
      decodeFirestoreFields
    });
  }
  app.use((err, _req, res, _next) => {
    const bodyErr = err;
    if (bodyErr?.status === 413 || bodyErr?.statusCode === 413 || bodyErr?.type === "entity.too.large") {
      res.status(413).json({
        errorCode: "AI_INVALID_REQUEST",
        error: "Request payload exceeded the maximum allowed size."
      });
      return;
    }
    if (err instanceof SyntaxError && "body" in err) {
      res.status(400).json({
        errorCode: "AI_INVALID_REQUEST",
        error: "Malformed JSON request body."
      });
      return;
    }
    console.error("Unhandled API Error:", err);
    res.status(500).json({
      errorCode: "AI_SERVER_ERROR",
      error: "Unexpected internal server error."
    });
  });
  return app;
}

// api/_entry.ts
var appInstance = null;
var initError = null;
try {
  appInstance = createApiApp();
} catch (err) {
  initError = err;
  console.error("[NEXORA API] Failed to initialize Express app:", err);
}
function handler(req, res) {
  if (!appInstance) {
    const message = initError instanceof Error ? initError.message : "Server initialization failed.";
    console.error("[NEXORA API] Serving 500 due to init failure:", message);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.end(
      JSON.stringify({
        errorCode: "VERCEL_SERVER_ERROR",
        error: "NEXORA API failed to initialize on the server."
      })
    );
    return;
  }
  return appInstance(req, res);
}
export {
  handler as default
};
