import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Bot,
  CreditCard,
  Lightbulb,
  Loader2,
  Send,
  Truck,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { FEATURE_FLAGS } from '../../config/featureFlags';
import { requestNexoraAiChat } from '../../lib/aiClient';
import { buildBusinessAiSnapshot, type BusinessAnalytics } from '../../lib/analytics';
import { getLocalizedStatusLabel, getStatusMeta, isTerminalShipmentStatus } from '../../../shared/nexoraTrackEngine';
import { classifySimpleAlertGroup } from '../../../shared/smartAlertsEngine';
import type { GroundedInsightCard } from '../../../shared/dashboardFeed';
import type { Product, Sale, Shipment } from '../../types/domain';

interface RightInfoRailProps {
  analytics: BusinessAnalytics;
  growthInsights: GroundedInsightCard[];
}

export function RightInfoRail({ analytics, growthInsights }: RightInfoRailProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    activeBusiness,
    products,
    sales,
    expenses,
    incomes,
    purchases,
    debts,
    smartAlertEvaluation,
    todayBizDate,
    farms,
    crops,
    harvests,
    vehicles,
    shipments,
    marketplaceOrders,
    businessNotifications,
    fmtMoney,
    fmtNum,
    fmtDate,
    fmtDateTime,
    language,
  } = useAuth();

  const [aiPrompt, setAiPrompt] = useState('');
  const [aiReply, setAiReply] = useState<string | null>(null);
  const [aiReplyError, setAiReplyError] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);

  const unpaidSales: Sale[] = sales
    .filter((s) => s.balanceDue > 0)
    .slice(0, 4);

  const lowStockList: Product[] = analytics.lowStockProducts.slice(0, 4);

  const upcomingDeliveries: Shipment[] = shipments
    .filter((s) => !isTerminalShipmentStatus(s.status))
    .slice(0, 4);

  const recentNotifications = businessNotifications.slice(0, 4);

  const handleQuickAiAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = aiPrompt.trim();
    if (!clean || !activeBusiness || !user || aiBusy) return;
    setAiBusy(true);
    setAiReplyError(false);

    try {
      const snapshot = buildBusinessAiSnapshot(activeBusiness, analytics, '30d', {
        farms,
        crops,
        harvests,
        vehicles,
        shipments,
        orders: marketplaceOrders,
        products,
        sales,
        expenses,
        incomes,
        purchases,
        debts,
        smartAlertEvaluation,
        todayDate: todayBizDate,
      });

      const result = await requestNexoraAiChat({
        user,
        businessId: activeBusiness.id,
        message: clean,
        language,
        history: [],
        businessContext: snapshot,
      });

      if (result.ok) {
        setAiReply(result.reply);
        setAiReplyError(false);
        setAiPrompt('');
      } else {
        setAiReply(result.errorMessage);
        setAiReplyError(true);
      }
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <aside className="space-y-4">
      {/* 1. AI Business Assistant Compact Card (Cyan & Teal #06B6D4 / #079B87) */}
      <section className="relative overflow-hidden bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl shadow-[0_1px_2px_rgba(16,27,53,0.03)]">
        <div aria-hidden="true" className="h-1 w-full bg-gradient-to-r from-[#06B6D4] to-[#079B87]" />
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-cyan-50 dark:bg-cyan-950/60 border border-cyan-200 dark:border-cyan-800 text-cyan-800 dark:text-cyan-300 flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4" />
              </div>
              <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-slate-100 truncate">
                {t('homeFeed.rightRail.aiAssistantTitle')}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => navigate('/ai')}
              className="text-xs font-semibold text-cyan-700 dark:text-cyan-400 hover:underline whitespace-nowrap shrink-0"
            >
              {t('homeFeed.rightRail.openFull')}
            </button>
          </div>

          <form onSubmit={(e) => void handleQuickAiAsk(e)} className="flex items-center gap-2">
            <input
              type="text"
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder={t('homeFeed.rightRail.aiPlaceholder')}
              className="flex-1 min-w-0 px-3 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
            />
            <button
              type="submit"
              disabled={aiBusy || !aiPrompt.trim()}
              aria-label={t('nexoraBi.chatSend')}
              className="w-9 h-9 rounded-lg bg-gradient-to-r from-[#0891B2] to-[#079B87] text-white flex items-center justify-center hover:opacity-90 disabled:opacity-50 shrink-0 transition-opacity"
            >
              {aiBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            </button>
          </form>

          {aiReply ? (
            <div
              className={`p-3 rounded-lg text-xs leading-relaxed whitespace-pre-wrap break-words max-h-56 overflow-y-auto ${
                aiReplyError
                  ? 'bg-amber-50/80 dark:bg-amber-950/30 border border-amber-300/80 dark:border-amber-800 text-amber-950 dark:text-amber-100'
                  : 'bg-cyan-50/40 dark:bg-cyan-950/25 border border-cyan-200/80 dark:border-cyan-900/60 text-slate-700 dark:text-slate-200'
              }`}
            >
              {aiReply}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {t('homeFeed.rightRail.aiHelperText')}
            </p>
          )}
        </div>
      </section>

      {/* 2. Low Stock Alerts (Inventory Royal Blue #2563EB + Warning Accent) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(16,27,53,0.03)]">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-blue-50/40 dark:bg-blue-950/15 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-3.5 h-3.5" />
            </div>
            <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-slate-100 truncate">
              {t('homeFeed.rightRail.lowStockTitle')}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => navigate('/inventory')}
            className="text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
          >
            {t('common.viewAll')}
          </button>
        </div>

        {lowStockList.length === 0 ? (
          <div className="px-4 py-4 text-xs text-slate-500 dark:text-slate-400">
            {t('dashboard.emptyLowStock')}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {lowStockList.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate('/inventory')}
                className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-blue-50/30 dark:hover:bg-slate-800/50 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[#101B35] dark:text-slate-100 truncate">
                    {item.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                    {item.sku} · {t('inventory.minStock')} {fmtNum(item.minStockLevel)}
                  </div>
                </div>
                <span
                  className={`text-xs font-mono-tabular font-semibold shrink-0 ${
                    item.quantity <= 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {fmtNum(item.quantity)} {item.unit}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* 3. Unpaid Customer Payments (Sales Emerald #10B981) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(16,27,53,0.03)]">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-emerald-50/40 dark:bg-emerald-950/15 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <CreditCard className="w-3.5 h-3.5" />
            </div>
            <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-slate-100 truncate">
              {t('homeFeed.rightRail.unpaidPaymentsTitle')}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => navigate('/sales')}
            className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0"
          >
            {t('common.viewAll')}
          </button>
        </div>

        {unpaidSales.length === 0 ? (
          <div className="px-4 py-4 text-xs text-slate-500 dark:text-slate-400">
            {t('reports.noDebts')}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {unpaidSales.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => navigate('/sales')}
                className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-emerald-50/30 dark:hover:bg-slate-800/50 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[#101B35] dark:text-slate-100 truncate">
                    {s.customerName}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                    {s.invoiceNumber} · {fmtDate(s.saleDate)}
                  </div>
                </div>
                <span className="text-xs font-mono-tabular font-semibold text-rose-600 dark:text-rose-400 shrink-0">
                  {fmtMoney(s.balanceDue, s.currency)}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* 4. Upcoming Deliveries (controlled by Delivery feature flag) */}
      {FEATURE_FLAGS.ENABLE_DELIVERY_MODULE && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(16,27,53,0.03)]">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-amber-50/45 dark:bg-amber-950/15 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
                <Truck className="w-3.5 h-3.5" />
              </div>
              <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-slate-100 truncate">
                {t('homeFeed.rightRail.upcomingDeliveriesTitle')}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => navigate('/logistics')}
              className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap shrink-0"
            >
              {t('common.viewAll')}
            </button>
          </div>

          {upcomingDeliveries.length === 0 ? (
            <div className="px-4 py-4 text-xs text-slate-500 dark:text-slate-400">
              {t('homeFeed.rightRail.noUpcomingDeliveries')}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {upcomingDeliveries.map((shp) => {
                const meta = getStatusMeta(shp.status);
                return (
                  <button
                    key={shp.id}
                    type="button"
                    onClick={() => navigate(`/logistics?track=${encodeURIComponent(shp.trackingCode)}`)}
                    className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-start hover:bg-amber-50/30 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#101B35] dark:text-slate-100 font-mono truncate">
                        {shp.trackingCode}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {shp.origin} → {shp.destination}
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-[11px] font-semibold text-amber-800 dark:text-amber-300 shrink-0">
                      {getLocalizedStatusLabel(meta, language)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* 5. Recent Notifications (Reports Indigo #6366F1) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(16,27,53,0.03)]">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-indigo-50/40 dark:bg-indigo-950/15 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Bell className="w-3.5 h-3.5" />
            </div>
            <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-slate-100 truncate">
              {t('homeFeed.rightRail.recentNotificationsTitle')}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => navigate('/alerts')}
            className="text-xs font-semibold text-indigo-700 dark:text-indigo-400 hover:underline whitespace-nowrap shrink-0"
          >
            {t('smartAlerts.dashboardViewAll')}
          </button>
        </div>

        {recentNotifications.length === 0 ? (
          <div className="px-4 py-4 text-xs text-slate-500 dark:text-slate-400">
            {t('notificationCenter.emptySubtitle')}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {recentNotifications.map((n) => {
              const grp = classifySimpleAlertGroup(n);
              const dotCls =
                grp === 'attention'
                  ? 'bg-red-500'
                  : grp === 'reminder'
                    ? 'bg-orange-500'
                    : grp === 'success'
                      ? 'bg-emerald-500'
                      : 'bg-sky-500';
              const timestamp = n.updatedAt || n.createdAt || n.reportDate;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => navigate(n.route || '/alerts')}
                  className="w-full px-4 py-2.5 text-start hover:bg-indigo-50/30 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#101B35] dark:text-slate-100 truncate">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${dotCls}`} />
                      <span className="truncate">{n.title}</span>
                    </span>
                    {timestamp && (
                      <span className="text-[10px] font-mono-tabular text-slate-400 shrink-0">
                        {fmtDateTime(timestamp)}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5 ps-3.5">
                    {n.message}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 6. Business Growth Tips (Primary Teal #079B87) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(16,27,53,0.03)]">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-teal-50/40 dark:bg-teal-950/15 flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-[#079B87] dark:text-teal-400 flex items-center justify-center shrink-0">
            <Lightbulb className="w-3.5 h-3.5" />
          </div>
          <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-slate-100 truncate">
            {t('homeFeed.rightRail.growthTipsTitle')}
          </h2>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {growthInsights.map((tip) => (
            <button
              key={tip.id}
              type="button"
              onClick={() => navigate(tip.route)}
              className="w-full px-4 py-3 text-start hover:bg-teal-50/30 dark:hover:bg-slate-800/50 transition-colors flex items-start justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#101B35] dark:text-slate-100">
                  {tip.title}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                  {tip.detail}
                </p>
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-[#079B87] shrink-0 mt-0.5 rtl:rotate-180" />
            </button>
          ))}
        </div>
      </section>
    </aside>
  );
}
