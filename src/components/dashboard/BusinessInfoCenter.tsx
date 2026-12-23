import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bell,
  Bot,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  Package,
  Receipt,
  Sparkles,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { requestNexoraAiChat } from '../../lib/aiClient';
import { computeBusinessBrainSnapshot } from '../../../shared/businessBrainEngine';
import {
  buildLiveBusinessInfoCenter,
  type InfoCenterCategory,
  type InfoCenterPeriod,
  type LiveBusinessInfoItem,
} from '../../../shared/weeklyProductsEngine';
import { AiFormattedMessage } from '../ai/AiFormattedMessage';
import { MoneyText } from '../ui/MoneyText';

function getCopy(language: string, fallbackTitle: string) {
  const base = (language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'sw') {
    return {
      title: 'TAARIFA ZA BIASHARA',
      subtitle: 'Taarifa halisi za mauzo, madeni, stoo, wateja na ushauri wa AI',
      viewAll: 'Ona zote',
      markAllRead: 'Soma zote',
      markRead: 'Weka imesomwa',
      read: 'Imesomwa',
      unread: 'Mpya',
      periods: { today: 'Leo', week: 'Wiki Hii', month: 'Mwezi Huu' },
      categories: {
        all: 'Zote',
        sales: 'Mauzo',
        debts: 'Madeni',
        inventory: 'Stoo',
        customers: 'Wateja',
        ai: 'Ushauri wa AI',
      },
      stats: {
        sales: 'Mauzo ya kipindi',
        debts: 'Madeni yaliyochelewa',
        lowStock: 'Stoo ndogo',
        unread: 'Hazijasomwa',
      },
      emptyTitle: 'Hakuna taarifa kwa kipindi hiki',
      emptyBody: 'Taarifa zitaonekana hapa kiotomatiki mara mauzo, mabadiliko ya stoo au malipo ya madeni yatakaporekodiwa.',
      openModule: 'Fungua sehemu',
      askBrain: 'Eleza na MY BUSINESS BRAIN',
      openBrainChat: 'Fungua gumzo la AI',
      thinking: 'MY BUSINESS BRAIN inachambua...',
      detailsTitle: 'Maelezo kamili ya taarifa',
      recommendedAction: 'Hatua inayopendekezwa',
      aiExplanation: 'Ufafanuzi wa AI',
      dueDate: 'Tarehe ya mwisho',
      showMore: 'Ona zaidi',
      markError: 'Imeshindwa kusasisha hali ya kusomwa. Jaribu tena.',
      retry: 'Jaribu tena',
      close: 'Funga',
    };
  }
  if (base === 'fr') {
    return {
      title: fallbackTitle || 'CENTRE D’INFORMATIONS',
      subtitle: 'Alertes réelles ventes, dettes, stock, clients et conseils IA',
      viewAll: 'Voir tout',
      markAllRead: 'Tout lire',
      markRead: 'Marquer comme lu',
      read: 'Lu',
      unread: 'Nouveau',
      periods: { today: 'Aujourd’hui', week: 'Cette semaine', month: 'Ce mois' },
      categories: {
        all: 'Tout',
        sales: 'Ventes',
        debts: 'Dettes',
        inventory: 'Stock',
        customers: 'Clients',
        ai: 'Conseils IA',
      },
      stats: {
        sales: 'Ventes période',
        debts: 'Dettes en retard',
        lowStock: 'Stock faible',
        unread: 'Non lues',
      },
      emptyTitle: 'Aucune information pour cette période',
      emptyBody: 'Les mises à jour apparaîtront automatiquement dès l’enregistrement de ventes, mouvements de stock ou paiements.',
      openModule: 'Ouvrir le module',
      askBrain: 'Expliquer avec MY BUSINESS BRAIN',
      openBrainChat: 'Ouvrir le chat IA',
      thinking: 'MY BUSINESS BRAIN analyse...',
      detailsTitle: 'Détails de la notification',
      recommendedAction: 'Action recommandée',
      aiExplanation: 'Explication IA',
      dueDate: 'Échéance',
      showMore: 'Voir plus',
      markError: 'Impossible de marquer comme lu. Réessayez.',
      retry: 'Réessayer',
      close: 'Fermer',
    };
  }
  return {
    title: fallbackTitle || 'BUSINESS INFORMATION CENTER',
    subtitle: 'Live updates from sales, debts, inventory, customers & AI advisor',
    viewAll: 'View all',
    markAllRead: 'Mark all read',
    markRead: 'Mark as read',
    read: 'Read',
    unread: 'Unread',
    periods: { today: 'Today', week: 'This Week', month: 'This Month' },
    categories: {
      all: 'All',
      sales: 'Sales',
      debts: 'Debts',
      inventory: 'Inventory',
      customers: 'Customers',
      ai: 'AI Advice',
    },
    stats: {
      sales: 'Period sales',
      debts: 'Overdue debts',
      lowStock: 'Low stock',
      unread: 'Unread alerts',
    },
    emptyTitle: 'No updates for this period yet',
    emptyBody: 'Live notifications appear automatically when sales, stock updates, purchases, or debt payments are recorded.',
    openModule: 'Open module',
    askBrain: 'Explain with MY BUSINESS BRAIN',
    openBrainChat: 'Open AI chat',
    thinking: 'MY BUSINESS BRAIN is analyzing...',
    detailsTitle: 'Notification details',
    recommendedAction: 'Recommended action',
    aiExplanation: 'AI insight',
    dueDate: 'Due date',
    showMore: 'Show more',
    markError: 'Could not update read status. Please retry.',
    retry: 'Retry',
    close: 'Close',
  };
}

function getCategoryMeta(cat: Exclude<InfoCenterCategory, 'all'>) {
  switch (cat) {
    case 'sales':
      return { icon: Receipt, color: 'text-emerald-700 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200/80 dark:border-emerald-900' };
    case 'debts':
      return { icon: Wallet, color: 'text-amber-700 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-950/50 border-amber-200/80 dark:border-amber-900' };
    case 'inventory':
      return { icon: Package, color: 'text-blue-700 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950/50 border-blue-200/80 dark:border-blue-900' };
    case 'customers':
      return { icon: Users, color: 'text-indigo-700 dark:text-indigo-400', bg: 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200/80 dark:border-indigo-900' };
    case 'ai':
      return { icon: Sparkles, color: 'text-[#079B87] dark:text-teal-400', bg: 'bg-teal-50 dark:bg-teal-950/50 border-teal-200/80 dark:border-teal-900' };
  }
}

function getSeverityIndicator(sev: LiveBusinessInfoItem['severity']) {
  if (sev === 'critical') return { icon: AlertCircle, cls: 'text-rose-700 dark:text-rose-400' };
  if (sev === 'warning') return { icon: AlertTriangle, cls: 'text-amber-700 dark:text-amber-400' };
  if (sev === 'upcoming') return { icon: Clock, cls: 'text-orange-700 dark:text-orange-400' };
  if (sev === 'success') return { icon: CheckCircle2, cls: 'text-emerald-700 dark:text-emerald-400' };
  return { icon: Info, cls: 'text-sky-700 dark:text-sky-400' };
}

export function BusinessInfoCenter() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    activeBusiness,
    verifiedWorkspace,
    stockMovements,
    businessNotifications,
    smartAlertEvaluation,
    markBusinessNotificationRead,
    markAllBusinessNotificationsRead,
    fmtMoney,
    fmtNum,
    fmtDateTime,
    language,
    workspaceDataLoading,
  } = useAuth();

  const copy = getCopy(language, t('smartAlerts.dashboardCardTitle'));
  const [period, setPeriod] = useState<InfoCenterPeriod>('week');
  const [category, setCategory] = useState<InfoCenterCategory>('all');
  const [visibleLimit, setVisibleLimit] = useState(6);
  const [selectedItem, setSelectedItem] = useState<LiveBusinessInfoItem | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [aiExplanationText, setAiExplanationText] = useState<string | null>(null);
  const [aiExplainBusy, setAiExplainBusy] = useState(false);
  const [aiExplainError, setAiExplainError] = useState<string | null>(null);

  // Reset UI selection cleanly whenever the user switches businesses
  useEffect(() => {
    setSelectedItem(null);
    setAiExplanationText(null);
    setAiExplainError(null);
    setActionError(null);
    setCategory('all');
    setVisibleLimit(6);
  }, [activeBusiness?.id]);

  const brainSnapshot = useMemo(() => {
    if (!activeBusiness) return null;
    return computeBusinessBrainSnapshot({
      businessId: activeBusiness.id,
      businessName: activeBusiness.name,
      currency: activeBusiness.currency || 'TZS',
      timezone: activeBusiness.timezone,
      language,
      products: verifiedWorkspace.products,
      sales: verifiedWorkspace.sales,
      incomes: verifiedWorkspace.incomes,
      purchases: verifiedWorkspace.purchases,
      expenses: verifiedWorkspace.expenses,
      customers: verifiedWorkspace.customers,
      debts: verifiedWorkspace.debts,
      dataSource: 'client_snapshot',
    });
  }, [
    activeBusiness,
    language,
    verifiedWorkspace.products,
    verifiedWorkspace.sales,
    verifiedWorkspace.incomes,
    verifiedWorkspace.purchases,
    verifiedWorkspace.expenses,
    verifiedWorkspace.customers,
    verifiedWorkspace.debts,
  ]);

  const infoData = useMemo(() => {
    if (!activeBusiness) return null;
    return buildLiveBusinessInfoCenter({
      businessId: activeBusiness.id,
      timezone: activeBusiness.timezone,
      period,
      businessNotifications,
      smartAlerts: smartAlertEvaluation?.alerts || [],
      sales: verifiedWorkspace.sales,
      expenses: verifiedWorkspace.expenses,
      products: verifiedWorkspace.products,
      purchases: verifiedWorkspace.purchases,
      customers: verifiedWorkspace.customers,
      debts: verifiedWorkspace.debts,
      debtPayments: verifiedWorkspace.debtPayments,
      stockMovements,
      brainSnapshot,
      formatMoney: fmtMoney,
      language,
    });
  }, [
    activeBusiness,
    period,
    businessNotifications,
    smartAlertEvaluation?.alerts,
    verifiedWorkspace.sales,
    verifiedWorkspace.expenses,
    verifiedWorkspace.products,
    verifiedWorkspace.purchases,
    verifiedWorkspace.customers,
    verifiedWorkspace.debts,
    verifiedWorkspace.debtPayments,
    stockMovements,
    brainSnapshot,
    fmtMoney,
    language,
  ]);

  if (!activeBusiness || !infoData) return null;

  const filteredItems =
    category === 'all'
      ? infoData.items
      : infoData.items.filter((i) => i.category === category);
  const visibleItems = filteredItems.slice(0, visibleLimit);

  const handleMarkRead = async (item: LiveBusinessInfoItem) => {
    if (!item.persistedNotification || item.isRead || markingId) return;
    setActionError(null);
    setMarkingId(item.id);
    try {
      await markBusinessNotificationRead(item.persistedNotification);
      setSelectedItem((prev) =>
        prev && prev.id === item.id ? { ...prev, isRead: true } : prev,
      );
    } catch {
      setActionError(copy.markError);
    } finally {
      setMarkingId(null);
    }
  };

  const handleMarkAllRead = async () => {
    if (markingAll || infoData.unreadPersistedCount === 0) return;
    setActionError(null);
    setMarkingAll(true);
    try {
      await markAllBusinessNotificationsRead();
    } catch {
      setActionError(copy.markError);
    } finally {
      setMarkingAll(false);
    }
  };

  const handleOpenItem = (item: LiveBusinessInfoItem) => {
    setSelectedItem(item);
    setAiExplanationText(null);
    setAiExplainError(null);
    setActionError(null);
  };

  const handleAskAiAboutItem = async (item: LiveBusinessInfoItem) => {
    if (!user || !activeBusiness || aiExplainBusy) return;
    setAiExplainBusy(true);
    setAiExplainError(null);
    try {
      const prompt =
        `Explain this business notification for "${activeBusiness.name}" (${activeBusiness.currency}) and give 2-3 practical next steps based only on the real business records:\n` +
        `Title: ${item.title}\nDetails: ${item.message}\n` +
        (item.recommendedAction ? `Current action: ${item.recommendedAction}\n` : '');
      const result = await requestNexoraAiChat({
        user,
        businessId: activeBusiness.id,
        message: prompt,
        language,
        history: [],
        businessContext: {
          businessBrain: brainSnapshot,
          selectedNotification: {
            category: item.category,
            severity: item.severity,
            dateKey: item.dateKey,
            title: item.title,
            message: item.message,
            dueDate: item.dueDate || null,
          },
        },
      });
      if (result.ok) {
        setAiExplanationText(result.reply);
      } else {
        setAiExplainError(result.errorMessage);
      }
    } catch {
      setAiExplainError(copy.markError);
    } finally {
      setAiExplainBusy(false);
    }
  };

  return (
    <section
      aria-label={copy.title}
      className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden max-w-full"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#101B35] text-white flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5 text-[#2DD4BF]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-display font-bold tracking-tight text-[#101B35] dark:text-white leading-tight">
                {copy.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                {copy.subtitle}
              </p>
              <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-1">
                {activeBusiness.name} · {infoData.periodStartDate}
                {infoData.periodEndDate !== infoData.periodStartDate
                  ? ` – ${infoData.periodEndDate}`
                  : ''}{' '}
                · {infoData.timezone}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {infoData.unreadPersistedCount > 0 && (
              <button
                type="button"
                disabled={markingAll}
                onClick={() => void handleMarkAllRead()}
                className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {markingAll ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCheck className="w-3.5 h-3.5 text-[#079B87]" />
                )}
                <span>{copy.markAllRead}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('/alerts')}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <span>{copy.viewAll}</span>
              <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
            </button>
          </div>
        </div>

        {/* Period Filter + Live Category Filter */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90 self-start max-w-full overflow-x-auto">
            {(['today', 'week', 'month'] as InfoCenterPeriod[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setPeriod(p);
                  setVisibleLimit(6);
                }}
                className={`px-3 min-h-[36px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  period === p
                    ? 'bg-[#101B35] dark:bg-[#079B87] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-[#101B35] dark:hover:text-white'
                }`}
              >
                {copy.periods[p]}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 max-w-full">
            {(['all', 'sales', 'debts', 'inventory', 'customers', 'ai'] as InfoCenterCategory[]).map((cat) => {
              const active = category === cat;
              const count = infoData.countsByCategory[cat];
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCategory(cat);
                    setVisibleLimit(6);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#079B87]/10 dark:bg-teal-950/50 border-[#079B87]/50 text-[#079B87] dark:text-teal-300 font-semibold'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{copy.categories[cat]}</span>
                  <span className="font-mono-tabular text-[11px] opacity-80">{fmtNum(count)}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Period Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-100 dark:divide-slate-800 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30">
        <div className="px-4 py-3 min-w-0">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
            {copy.stats.sales}
          </div>
          <MoneyText
            value={fmtMoney(infoData.periodSalesRevenue)}
            size="card"
            className="text-[#079B87] dark:text-teal-400 mt-0.5"
          />
          <div className="text-[11px] font-mono-tabular text-slate-400">
            {fmtNum(infoData.periodSalesCount)} · {copy.periods[period]}
          </div>
        </div>

        <button
          type="button"
          onClick={() => navigate('/debts')}
          className="px-4 py-3 min-w-0 text-start hover:bg-slate-100/70 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
            {copy.stats.debts}
          </div>
          <div
            className={`text-sm sm:text-base font-display font-bold font-mono-tabular mt-0.5 ${
              infoData.overdueDebtsCount > 0
                ? 'text-rose-700 dark:text-rose-400'
                : 'text-[#101B35] dark:text-white'
            }`}
          >
            {fmtNum(infoData.overdueDebtsCount)}
          </div>
          <MoneyText
            value={fmtMoney(infoData.openCustomerDebtsTotal)}
            size="inline"
            className="text-slate-500 dark:text-slate-400 font-medium"
          />
        </button>

        <button
          type="button"
          onClick={() => navigate('/inventory')}
          className="px-4 py-3 min-w-0 text-start hover:bg-slate-100/70 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {copy.stats.lowStock}
          </div>
          <div
            className={`text-sm sm:text-base font-display font-bold font-mono-tabular truncate mt-0.5 ${
              infoData.lowStockCount > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {fmtNum(infoData.lowStockCount)}
          </div>
          <div className="text-[11px] text-slate-400 truncate">{copy.categories.inventory}</div>
        </button>

        <div className="px-4 py-3 min-w-0">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {copy.stats.unread}
          </div>
          <div className="text-sm sm:text-base font-display font-bold font-mono-tabular text-[#101B35] dark:text-white truncate mt-0.5">
            {fmtNum(infoData.unreadPersistedCount)}
          </div>
          <div className="text-[11px] font-mono-tabular text-slate-400">
            {fmtNum(infoData.items.length)} {copy.categories.all.toLowerCase()}
          </div>
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/35 border-b border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-2"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="font-semibold underline shrink-0"
          >
            {copy.close}
          </button>
        </div>
      )}

      {/* Feed Body */}
      {workspaceDataLoading ? (
        <div className="p-8 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-[#079B87]" />
          <span>{t('common.loading')}</span>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="p-8 text-center space-y-2">
          <CheckCircle2 className="w-8 h-8 text-emerald-500/70 mx-auto" />
          <p className="text-sm font-semibold text-[#101B35] dark:text-slate-100">
            {copy.emptyTitle}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
            {copy.emptyBody}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {visibleItems.map((item) => {
            const catMeta = getCategoryMeta(item.category);
            const CatIcon = catMeta.icon;
            const sevMeta = getSeverityIndicator(item.severity);
            const SevIcon = sevMeta.icon;
            const canMarkRead = Boolean(item.persistedNotification) && !item.isRead;

            return (
              <div
                key={item.id}
                className={`px-4 sm:px-5 py-3.5 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                  !item.isRead
                    ? 'bg-teal-50/35 dark:bg-teal-950/15 hover:bg-teal-50/60 dark:hover:bg-teal-950/25'
                    : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleOpenItem(item)}
                  className="flex items-start gap-3 min-w-0 flex-1 text-start"
                >
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${catMeta.bg} ${catMeta.color}`}
                  >
                    <CatIcon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className={`inline-flex items-center gap-1 font-semibold ${sevMeta.cls}`}>
                        <SevIcon className="w-3 h-3 shrink-0" />
                        <span>{copy.categories[item.category]}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        {fmtDateTime(item.timestampIso || item.dateKey)}
                      </span>
                      {item.dueDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-amber-700 dark:text-amber-400">
                            {copy.dueDate}: {item.dueDate}
                          </span>
                        </>
                      )}
                      {!item.isRead && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-[#079B87] dark:text-teal-400">
                            {copy.unread}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-xs sm:text-sm font-semibold text-[#101B35] dark:text-slate-100 leading-snug break-words">
                      {item.title}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                      {item.message}
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0 ps-12 sm:ps-0">
                  {canMarkRead && (
                    <button
                      type="button"
                      disabled={markingId === item.id}
                      onClick={() => void handleMarkRead(item)}
                      className="inline-flex items-center gap-1 px-2.5 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#079B87] hover:text-[#079B87] transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      {markingId === item.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )}
                      <span>{copy.markRead}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleOpenItem(item)}
                    className="inline-flex items-center gap-1 px-2.5 min-h-[38px] rounded-lg text-xs font-semibold text-[#079B87] dark:text-teal-400 hover:bg-[#079B87]/10 transition-colors whitespace-nowrap"
                  >
                    <span>{copy.openModule}</span>
                    <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {filteredItems.length > visibleLimit && (
        <div className="p-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setVisibleLimit((prev) => prev + 8)}
            className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
          >
            {copy.showMore} ({fmtNum(filteredItems.length - visibleLimit)})
          </button>
        </div>
      )}

      {/* Full Notification Details Modal */}
      {selectedItem && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#101B35]/55 backdrop-blur-xs"
          onClick={() => setSelectedItem(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={copy.detailsTitle}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[88dvh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-2xl shadow-xl p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {copy.categories[selectedItem.category]} ·{' '}
                  <span className="font-mono-tabular">
                    {fmtDateTime(selectedItem.timestampIso || selectedItem.dateKey)}
                  </span>
                </div>
                <h3 className="text-base font-display font-bold text-[#101B35] dark:text-white leading-snug break-words">
                  {selectedItem.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                aria-label={copy.close}
                className="w-10 h-10 rounded-xl inline-flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200 break-words">
              {selectedItem.message}
            </p>

            {(selectedItem.metricLabel || selectedItem.dueDate) && (
              <div className="flex flex-wrap gap-x-5 gap-y-2 py-2.5 border-y border-slate-100 dark:border-slate-800 text-xs">
                {selectedItem.metricLabel && (
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Value: </span>
                    <span className="font-mono-tabular font-bold text-[#101B35] dark:text-white">
                      {selectedItem.metricLabel}
                    </span>
                  </div>
                )}
                {selectedItem.dueDate && (
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">{copy.dueDate}: </span>
                    <span className="font-mono-tabular font-semibold text-amber-700 dark:text-amber-400">
                      {selectedItem.dueDate}
                    </span>
                  </div>
                )}
              </div>
            )}

            {selectedItem.recommendedAction && (
              <div className="p-3.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/70 dark:border-teal-900 space-y-1">
                <div className="text-xs font-semibold text-[#079B87] dark:text-teal-300">
                  {copy.recommendedAction}
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  {selectedItem.recommendedAction}
                </p>
              </div>
            )}

            {selectedItem.aiExplanation && (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 space-y-1">
                <div className="text-xs font-semibold text-[#101B35] dark:text-white">
                  {copy.aiExplanation}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {selectedItem.aiExplanation}
                </p>
              </div>
            )}

            {aiExplainBusy && (
              <div className="flex items-center gap-2 text-xs text-[#079B87] py-1">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{copy.thinking}</span>
              </div>
            )}
            {aiExplainError && (
              <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 text-xs text-amber-900 dark:text-amber-100 space-y-2">
                <p>{aiExplainError}</p>
                <button
                  type="button"
                  onClick={() => void handleAskAiAboutItem(selectedItem)}
                  className="font-semibold underline"
                >
                  {copy.retry}
                </button>
              </div>
            )}
            {aiExplanationText && (
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#101B35] dark:text-white">
                  <Bot className="w-3.5 h-3.5 text-[#079B87]" />
                  <span>MY BUSINESS BRAIN</span>
                </div>
                <AiFormattedMessage text={aiExplanationText} />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-2">
              {selectedItem.persistedNotification && !selectedItem.isRead && (
                <button
                  type="button"
                  disabled={markingId === selectedItem.id}
                  onClick={() => void handleMarkRead(selectedItem)}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Check className="w-4 h-4 text-[#079B87]" />
                  <span>{copy.markRead}</span>
                </button>
              )}
              <button
                type="button"
                disabled={aiExplainBusy}
                onClick={() => void handleAskAiAboutItem(selectedItem)}
                className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl bg-[#101B35] hover:bg-[#1a2b52] dark:bg-slate-700 text-white text-xs font-semibold transition-colors disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#2DD4BF]" />
                <span>{copy.askBrain}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const dest = selectedItem.route || '/alerts';
                  setSelectedItem(null);
                  navigate(dest);
                }}
                className="inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold transition-colors ms-auto"
              >
                <span>{copy.openModule}</span>
                <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
