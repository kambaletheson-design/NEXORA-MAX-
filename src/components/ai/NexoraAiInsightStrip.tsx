import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Bot, ShieldAlert, TrendingUp } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { computeBusinessAnalytics } from '../../lib/analytics';
import { computeBusinessIntelligence } from '../../../shared/businessIntelligence';
import type { SecurityAlertRecord, StockMovementRecord } from '../../types/domain';

export type NexoraAiStripContext = 'sales' | 'expenses' | 'inventory' | 'reports' | 'guard';

interface Props {
  context: NexoraAiStripContext;
  securityAlerts?: SecurityAlertRecord[];
  stockMovements?: StockMovementRecord[];
}

export function NexoraAiInsightStrip({
  context,
  securityAlerts = [],
  stockMovements = [],
}: Props) {
  const navigate = useNavigate();
  const {
    activeBusiness,
    products,
    sales,
    incomes,
    purchases,
    expenses,
    language,
    fmtMoney,
  } = useAuth();

  const analytics = useMemo(
    () =>
      computeBusinessAnalytics(
        products,
        sales,
        expenses,
        '30d',
        incomes,
        purchases,
        activeBusiness?.timezone || 'UTC',
      ),
    [products, sales, expenses, incomes, purchases, activeBusiness?.timezone],
  );

  const intelligence = useMemo(
    () =>
      computeBusinessIntelligence({
        products,
        sales: analytics.filteredSales,
        expenses: analytics.filteredExpenses,
        stockMovements,
        securityAlerts,
        lookbackDays: 30,
      }),
    [products, analytics.filteredSales, analytics.filteredExpenses, stockMovements, securityAlerts],
  );

  const isSw = language === 'sw';

  const content = useMemo(() => {
    if (context === 'sales') {
      const f = intelligence.forecast;
      return {
        badge: isSw ? 'NEXORA AI · UTABIRI WA MAUZO' : 'NEXORA AI · SALES FORECAST',
        tag: isSw ? 'MAKADIRIO YA AI' : 'AI ESTIMATE',
        headline:
          f.actualTotalSales === 0
            ? isSw
              ? 'Rekodi mauzo ya kwanza ili kufungua utabiri wa mwenendo wa siku 30.'
              : 'Record your first sale to unlock 30-day sales trend forecasting.'
            : isSw
              ? `Wastani halisi kwa siku: ${fmtMoney(f.actualDailyAverage)} · Makadirio ya siku 30 zijazo: ${fmtMoney(f.estimatedNext30DaysLow)} – ${fmtMoney(f.estimatedNext30DaysHigh)}`
              : `Actual daily avg: ${fmtMoney(f.actualDailyAverage)} · Est. next 30d: ${fmtMoney(f.estimatedNext30DaysLow)} – ${fmtMoney(f.estimatedNext30DaysHigh)}`,
        detail: isSw ? f.uncertaintyNoteSw : f.uncertaintyNoteEn,
      };
    }

    if (context === 'expenses') {
      const rev = analytics.revenue;
      const exp = analytics.expensesTotal;
      const ratio = rev > 0 ? Math.round((exp / rev) * 100) : 0;
      const highRatio = rev > 0 && exp > rev * 0.65;
      return {
        badge: isSw ? 'NEXORA AI · UCHAMBUZI WA MATUMIZI' : 'NEXORA AI · EXPENSE INTELLIGENCE',
        tag: isSw ? 'DATA HALISI' : 'ACTUAL DATA',
        headline:
          exp === 0
            ? isSw
              ? 'Hakuna matumizi yaliyorekodiwa ndani ya siku 30 zilizopita.'
              : 'No expenses recorded in the last 30 days.'
            : highRatio
              ? isSw
                ? `Tahadhari: Matumizi (${fmtMoney(exp)}) ni ${ratio}% ya mauzo (${fmtMoney(rev)}). Kagua matumizi yasiyo ya lazima.`
                : `Watchout: Expenses (${fmtMoney(exp)}) are ${ratio}% of sales (${fmtMoney(rev)}). Review non-essential outflows.`
              : isSw
                ? `Matumizi ya siku 30 ni ${fmtMoney(exp)}${rev > 0 ? ` (${ratio}% ya mauzo)` : ''}. Uwiano uko katika hali ya kawaida.`
                : `30-day expenses total ${fmtMoney(exp)}${rev > 0 ? ` (${ratio}% of sales)` : ''}. Cost ratio is within normal range.`,
        detail: isSw
          ? 'Mabadiliko yoyote ya bajeti au matumizi yanahitaji idhini yako.'
          : 'All budget or expense adjustments require your explicit approval.',
      };
    }

    if (context === 'inventory') {
      const restock = intelligence.inventory.restockQueue;
      const top = restock[0];
      return {
        badge: isSw ? 'NEXORA AI · STOO MAHIRI' : 'NEXORA AI · SMART INVENTORY',
        tag: isSw ? 'MAKADIRIO YA AI' : 'AI ESTIMATE',
        headline:
          restock.length === 0
            ? isSw
              ? `Bidhaa ${intelligence.inventory.fastMoving.length} zinazouzika haraka · Hakuna uhaba wa haraka wa stoo uliotabiriwa.`
              : `${intelligence.inventory.fastMoving.length} fast-moving SKU(s) · No urgent stockouts predicted.`
            : isSw
              ? `Bidhaa ${restock.length} zinahitaji kuongezwa stoo. Kipaumbele: ${top.name} (imebaki ${top.currentStock}, pendekezo +${top.recommendedRestockQty}).`
              : `${restock.length} product(s) recommended for restocking. Priority: ${top.name} (${top.currentStock} left, suggest +${top.recommendedRestockQty}).`,
        detail: isSw
          ? 'Idhini yako inahitajika kabla ya kuongeza au kurekebisha stoo.'
          : 'Human approval is required before applying any stock or purchase change.',
      };
    }

    if (context === 'guard') {
      const f = intelligence.fraudSummary;
      return {
        badge: isSw ? 'NEXORA AI · UCHAMBUZI WA USALAMA' : 'NEXORA AI · FRAUD INTELLIGENCE',
        tag: isSw ? 'UKAGUZI WA BINADAMU' : 'HUMAN REVIEW',
        headline:
          f.openAlerts === 0
            ? isSw
              ? 'Hakuna kasoro za stoo au miamala yenye mashaka zilizo wazi kwa sasa.'
              : 'No open stock discrepancies or suspicious transaction alerts right now.'
            : isSw
              ? `Tahadhari ${f.openAlerts} zilizo wazi: kasoro za stoo ${f.stockDiscrepancies}, miamala ya kukagua ${f.suspiciousTransactions}.`
              : `${f.openAlerts} open alert(s): ${f.stockDiscrepancies} stock discrepancy(ies), ${f.suspiciousTransactions} transaction flag(s).`,
        detail: isSw
          ? 'NEXORA AI inaeleza kasoro za takwimu kwa ukaguzi wa msimamizi pekee na haimtuhumu mfanyakazi yeyote moja kwa moja.'
          : 'NEXORA AI explains objective anomalies for manager review only and never accuses any employee of fraud.',
      };
    }

    // reports
    const topRec = intelligence.advisor[0];
    return {
      badge: isSw ? 'NEXORA AI · MUHTASARI WA RIPOTI' : 'NEXORA AI · EXECUTIVE INSIGHT',
      tag: isSw ? 'DATA HALISI + AI' : 'ACTUAL + AI',
      headline: topRec
        ? isSw
          ? `${topRec.titleSw} — ${topRec.rationaleSw}`
          : `${topRec.titleEn} — ${topRec.rationaleEn}`
        : isSw
          ? `Mapato ya siku 30: ${fmtMoney(analytics.revenue)} · Faida halisi: ${fmtMoney(analytics.netProfit)}`
          : `30-day revenue: ${fmtMoney(analytics.revenue)} · Net profit: ${fmtMoney(analytics.netProfit)}`,
      detail: isSw ? intelligence.forecast.uncertaintyNoteSw : intelligence.forecast.uncertaintyNoteEn,
    };
  }, [context, intelligence, analytics, isSw, fmtMoney]);

  if (!activeBusiness) return null;

  const Icon = context === 'guard' ? ShieldAlert : context === 'sales' ? TrendingUp : Bot;

  return (
    <div className="relative overflow-hidden bg-white dark:bg-slate-900 border border-cyan-200/80 dark:border-cyan-900/60 rounded-xl shadow-[0_1px_2px_rgba(16,27,53,0.03)]">
      <div aria-hidden="true" className="h-0.5 w-full bg-gradient-to-r from-[#06B6D4] to-[#079B87]" />
      <div className="p-4 bg-gradient-to-r from-cyan-50/45 via-white to-teal-50/35 dark:from-cyan-950/20 dark:via-slate-900 dark:to-teal-950/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-cyan-50 dark:bg-cyan-950/60 border border-cyan-200 dark:border-cyan-800 text-cyan-800 dark:text-cyan-300 flex items-center justify-center shrink-0 mt-0.5">
            <Icon className="w-4 h-4" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-mono font-bold tracking-wider text-cyan-800 dark:text-cyan-300">
                {content.badge}
              </span>
              <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-[#079B87] dark:text-teal-300">
                {content.tag}
              </span>
            </div>
            <div className="text-xs font-semibold text-[#101B35] dark:text-slate-100">
              {content.headline}
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              {content.detail}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => navigate('/ai')}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[36px] rounded-lg border border-cyan-200 dark:border-cyan-800 bg-white dark:bg-slate-800 text-xs font-semibold text-cyan-900 dark:text-cyan-300 hover:bg-cyan-50 dark:hover:bg-cyan-950/50 transition-colors whitespace-nowrap shrink-0"
        >
          <span>{isSw ? 'Uliza NEXORA AI' : 'Ask NEXORA AI'}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
