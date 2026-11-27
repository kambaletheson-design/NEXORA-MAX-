import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CalendarClock,
  Check,
  CheckCheck,
  ExternalLink,
  Package,
  Settings,
  Sparkles,
  Sprout,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  DEFAULT_BUSINESS_NOTIFICATIONS,
  type BusinessAlertPriority,
  type BusinessNotification,
} from '../../types/domain';
import { severityToPriority } from '../../../shared/dailyReportCalculator';

type AlertCategory = 'inventory' | 'payments' | 'operations';
type AlertFilterTab = 'all' | 'daily' | AlertCategory;
type AlertSeverity = 'critical' | 'warning' | 'upcoming';

interface OperationalAlert {
  id: string;
  category: AlertCategory;
  severity: AlertSeverity;
  priority: BusinessAlertPriority;
  title: string;
  detail: string;
  route: string;
  dateLabel?: string;
  sortRank: number;
}

interface StoredNotificationState {
  readIds: string[];
  dismissedIds: string[];
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCDate(d.getUTCDate() + days);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function daysBetweenIso(earlierIso: string, laterIso: string): number {
  const a = new Date(`${earlierIso.slice(0, 10)}T12:00:00Z`).getTime();
  const b = new Date(`${laterIso.slice(0, 10)}T12:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function readStoredState(key: string): StoredNotificationState {
  if (typeof window === 'undefined' || !key) return { readIds: [], dismissedIds: [] };
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { readIds: [], dismissedIds: [] };
    const parsed = JSON.parse(raw) as Partial<StoredNotificationState>;
    return {
      readIds: Array.isArray(parsed.readIds) ? parsed.readIds : [],
      dismissedIds: Array.isArray(parsed.dismissedIds) ? parsed.dismissedIds : [],
    };
  } catch {
    return { readIds: [], dismissedIds: [] };
  }
}

export function NotificationCenter() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    activeBusiness,
    todayBizDate,
    fmtMoney,
    fmtNum,
    fmtDate,
    fmtDateTime,
    products,
    sales,
    purchases,
    shipments,
    marketplaceOrders,
    crops,
    businessNotifications,
    unreadBusinessNotifCount,
    markBusinessNotificationRead,
    markAllBusinessNotificationsRead,
  } = useAuth();

  const [open, setOpen] = useState(false);
  const [filterTab, setFilterTab] = useState<AlertFilterTab>('all');
  const containerRef = useRef<HTMLDivElement | null>(null);

  const storageKey = useMemo(() => {
    if (!user || !activeBusiness) return '';
    return `nexora_notif_state_v1:${activeBusiness.id}:${user.uid}`;
  }, [user, activeBusiness]);

  const [storedState, setStoredState] = useState<StoredNotificationState>(() =>
    readStoredState(storageKey),
  );

  useEffect(() => {
    setStoredState(readStoredState(storageKey));
  }, [storageKey]);

  const updateStoredState = (updater: (prev: StoredNotificationState) => StoredNotificationState) => {
    setStoredState((prev) => {
      const next = updater(prev);
      if (typeof window !== 'undefined' && storageKey) {
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // Ignore quota errors
        }
      }
      return next;
    });
  };

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const prefs = activeBusiness?.notifications || DEFAULT_BUSINESS_NOTIFICATIONS;

  const allAlerts = useMemo<OperationalAlert[]>(() => {
    if (!activeBusiness) return [];
    const list: OperationalAlert[] = [];

    // 1. Inventory Alerts (Out of stock & Low stock)
    if (prefs.lowStock) {
      for (const product of products) {
        if (product.status === 'archived') continue;
        if (product.quantity <= 0) {
          list.push({
            id: `inv_out:${product.id}:${product.quantity}`,
            category: 'inventory',
            severity: 'critical',
            priority: 'high',
            title: t('notificationCenter.outOfStockTitle', { name: product.name }),
            detail: t('notificationCenter.outOfStockDetail', {
              sku: product.sku,
              unit: product.unit,
              min: fmtNum(product.minStockLevel),
            }),
            route: '/inventory',
            sortRank: 1,
          });
        } else if (product.quantity <= product.minStockLevel) {
          list.push({
            id: `inv_low:${product.id}:${product.quantity}:${product.minStockLevel}`,
            category: 'inventory',
            severity: 'warning',
            priority: 'medium',
            title: t('notificationCenter.lowStockTitle', { name: product.name }),
            detail: t('notificationCenter.lowStockDetail', {
              sku: product.sku,
              qty: fmtNum(product.quantity),
              unit: product.unit,
              min: fmtNum(product.minStockLevel),
            }),
            route: '/inventory',
            sortRank: 2,
          });
        }
      }
    }

    // 2. Payment Deadlines (Customer unpaid/partial invoices + Supplier unpaid purchases + B2B pending orders)
    if (prefs.debts) {
      for (const sale of sales) {
        if (sale.balanceDue > 0) {
          const hasDueDate = Boolean(sale.dueDate && /^\d{4}-\d{2}-\d{2}/.test(sale.dueDate));
          let severity: AlertSeverity = 'warning';
          let priority: BusinessAlertPriority = 'medium';
          let sortRank = 2;
          let dateLabel = fmtDate(sale.saleDate);

          if (hasDueDate && sale.dueDate) {
            const dueIso = sale.dueDate.slice(0, 10);
            const daysDelta = daysBetweenIso(dueIso, todayBizDate);
            dateLabel = fmtDate(dueIso);
            if (daysDelta >= 0) {
              severity = 'critical';
              priority = 'high';
              sortRank = 1;
            } else if (daysDelta >= -7) {
              severity = 'warning';
              priority = 'medium';
              sortRank = 2;
            } else {
              severity = 'upcoming';
              priority = 'low';
              sortRank = 3;
            }
          } else {
            const ageDays = daysBetweenIso(sale.saleDate, todayBizDate);
            const isOverdue = ageDays >= 14;
            severity = isOverdue ? 'critical' : 'warning';
            priority = isOverdue ? 'high' : 'medium';
            sortRank = isOverdue ? 1 : 2;
          }

          list.push({
            id: `pay_sale:${sale.id}:${sale.balanceDue}:${sale.dueDate || ''}`,
            category: 'payments',
            severity,
            priority,
            title: t('notificationCenter.customerPaymentTitle', {
              invoice: sale.invoiceNumber,
              customer: sale.customerName,
            }),
            detail: t('notificationCenter.customerPaymentDetail', {
              amount: fmtMoney(sale.balanceDue, sale.currency),
              date: dateLabel,
            }),
            route: '/reports?section=debts',
            dateLabel,
            sortRank,
          });
        }
      }

      for (const purchase of purchases) {
        if (purchase.paymentStatus === 'unpaid') {
          const ageDays = daysBetweenIso(purchase.purchaseDate, todayBizDate);
          const isOverdue = ageDays >= 14;
          list.push({
            id: `pay_purchase:${purchase.id}:${purchase.totalCost}`,
            category: 'payments',
            severity: isOverdue ? 'critical' : 'upcoming',
            priority: isOverdue ? 'high' : 'low',
            title: t('notificationCenter.purchasePaymentTitle', {
              order: purchase.orderNumber,
              supplier: purchase.supplierName,
            }),
            detail: t('notificationCenter.purchasePaymentDetail', {
              amount: fmtMoney(purchase.totalCost, purchase.currency),
              product: purchase.productName,
            }),
            route: '/purchases',
            dateLabel: fmtDate(purchase.purchaseDate),
            sortRank: isOverdue ? 2 : 3,
          });
        }
      }
    }

    // 3. Operations & Order/Delivery/Harvest Schedules
    if (prefs.orders) {
      for (const order of marketplaceOrders) {
        if (order.orderStatus !== 'cancelled' && order.paymentStatus === 'pending') {
          list.push({
            id: `pay_mkt:${order.id}:${order.paymentStatus}:${order.orderStatus}`,
            category: 'payments',
            severity: 'upcoming',
            priority: 'low',
            title: t('notificationCenter.marketplacePaymentTitle', {
              order: order.orderNumber,
            }),
            detail: t('notificationCenter.marketplacePaymentDetail', {
              amount: fmtMoney(order.totalAmount, order.currency),
              product: order.productTitle,
            }),
            route: '/marketplace',
            dateLabel: fmtDate(order.orderDate),
            sortRank: 3,
          });
        }
      }

      const soonDate = addDaysIso(todayBizDate, 3);
      for (const shipment of shipments) {
        if (
          (shipment.status === 'pending' || shipment.status === 'in_transit') &&
          shipment.scheduledDate <= soonDate
        ) {
          const isDueOrLate = shipment.scheduledDate <= todayBizDate;
          list.push({
            id: `ops_ship:${shipment.id}:${shipment.status}:${shipment.scheduledDate}`,
            category: 'operations',
            severity: isDueOrLate ? 'warning' : 'upcoming',
            priority: isDueOrLate ? 'medium' : 'low',
            title: t('notificationCenter.shipmentDueTitle', {
              code: shipment.trackingCode,
            }),
            detail: t('notificationCenter.shipmentDueDetail', {
              origin: shipment.origin,
              destination: shipment.destination,
              date: fmtDate(shipment.scheduledDate),
            }),
            route: '/logistics',
            dateLabel: fmtDate(shipment.scheduledDate),
            sortRank: isDueOrLate ? 2 : 4,
          });
        }
      }

      const harvestSoonDate = addDaysIso(todayBizDate, 7);
      for (const crop of crops) {
        if (
          crop.status === 'ready' ||
          (crop.status === 'growing' && crop.expectedHarvestDate <= harvestSoonDate)
        ) {
          list.push({
            id: `ops_crop:${crop.id}:${crop.status}:${crop.expectedHarvestDate}`,
            category: 'operations',
            severity: crop.status === 'ready' ? 'warning' : 'upcoming',
            priority: crop.status === 'ready' ? 'medium' : 'low',
            title: t('notificationCenter.cropHarvestTitle', { crop: crop.cropName }),
            detail: t('notificationCenter.cropHarvestDetail', {
              farm: crop.farmName,
              date: fmtDate(crop.expectedHarvestDate),
            }),
            route: '/agriculture',
            dateLabel: fmtDate(crop.expectedHarvestDate),
            sortRank: crop.status === 'ready' ? 3 : 4,
          });
        }
      }
    }

    list.sort((a, b) => a.sortRank - b.sortRank || a.title.localeCompare(b.title));
    return list;
  }, [
    activeBusiness,
    crops,
    fmtDate,
    fmtMoney,
    fmtNum,
    marketplaceOrders,
    prefs.debts,
    prefs.lowStock,
    prefs.orders,
    products,
    purchases,
    sales,
    shipments,
    t,
    todayBizDate,
  ]);

  const dismissedSet = useMemo(() => new Set(storedState.dismissedIds), [storedState.dismissedIds]);
  const readSet = useMemo(() => new Set(storedState.readIds), [storedState.readIds]);

  const activeAlerts = useMemo(
    () => allAlerts.filter((a) => !dismissedSet.has(a.id)),
    [allAlerts, dismissedSet],
  );

  const unreadAlerts = useMemo(
    () => activeAlerts.filter((a) => !readSet.has(a.id)),
    [activeAlerts, readSet],
  );

  const filteredAlerts = useMemo(() => {
    if (filterTab === 'all') return activeAlerts;
    if (filterTab === 'daily') return [];
    return activeAlerts.filter((a) => a.category === filterTab);
  }, [activeAlerts, filterTab]);

  const recentDailyNotifications = useMemo<BusinessNotification[]>(
    () => businessNotifications.slice(0, 20),
    [businessNotifications],
  );

  const countsByTab = useMemo(
    () => ({
      all: activeAlerts.length + recentDailyNotifications.length,
      daily: recentDailyNotifications.length,
      inventory: activeAlerts.filter((a) => a.category === 'inventory').length,
      payments: activeAlerts.filter((a) => a.category === 'payments').length,
      operations: activeAlerts.filter((a) => a.category === 'operations').length,
    }),
    [activeAlerts, recentDailyNotifications.length],
  );

  const markRead = (id: string) => {
    updateStoredState((prev) =>
      prev.readIds.includes(id)
        ? prev
        : { ...prev, readIds: [...prev.readIds.slice(-199), id] },
    );
  };

  const dismissAlert = (id: string) => {
    updateStoredState((prev) => ({
      readIds: prev.readIds.includes(id) ? prev.readIds : [...prev.readIds.slice(-199), id],
      dismissedIds: prev.dismissedIds.includes(id)
        ? prev.dismissedIds
        : [...prev.dismissedIds.slice(-199), id],
    }));
  };

  const markAllRead = () => {
    const activeIds = activeAlerts.map((a) => a.id);
    updateStoredState((prev) => ({
      ...prev,
      readIds: Array.from(new Set([...prev.readIds, ...activeIds])).slice(-250),
    }));
    if (unreadBusinessNotifCount > 0) {
      void markAllBusinessNotificationsRead();
    }
  };

  const restoreDismissed = () => {
    updateStoredState((prev) => ({
      ...prev,
      dismissedIds: [],
    }));
  };

  const dismissedActiveCount = allAlerts.length - activeAlerts.length;
  const unreadCount = unreadAlerts.length + unreadBusinessNotifCount;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={t('notificationCenter.ariaLabel')}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="relative w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span
            aria-label={`${unreadCount} ${t('notificationCenter.unreadLabel')}`}
            className="absolute -top-1 -end-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-mono-tabular font-semibold leading-[18px] text-center ring-2 ring-white dark:ring-slate-900"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t('notificationCenter.title')}
          className="fixed inset-x-3 top-[60px] sm:absolute sm:inset-auto sm:end-0 sm:top-full sm:mt-2 sm:w-[400px] z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-display font-semibold text-slate-900 dark:text-slate-100">
                {t('notificationCenter.title')}
              </h2>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                {fmtNum(unreadCount)} {t('notificationCenter.unreadLabel')} ·{' '}
                {fmtNum(activeAlerts.length + recentDailyNotifications.length)} {t('notificationCenter.activeLabel')}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>{t('notificationCenter.markAllRead')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate('/notifications?tab=settings');
                }}
                aria-label={t('notificationCenter.settingsLink')}
                title={t('notificationCenter.settingsLink')}
                className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
              >
                <Settings className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Filter Tabs */}
          <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
            <div className="flex items-center gap-1 overflow-x-auto p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(['all', 'daily', 'inventory', 'payments', 'operations'] as AlertFilterTab[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilterTab(tab)}
                  className={`flex-1 min-w-fit px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    filterTab === tab
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {t(`notificationCenter.tabs.${tab}`)} ({countsByTab[tab]})
                </button>
              ))}
            </div>
          </div>

          {/* Alert List */}
          {((filterTab === 'daily' && recentDailyNotifications.length === 0) ||
            (filterTab === 'all' &&
              filteredAlerts.length === 0 &&
              recentDailyNotifications.length === 0) ||
            (filterTab !== 'daily' && filterTab !== 'all' && filteredAlerts.length === 0)) ? (
            <div className="px-5 py-8 text-center space-y-2">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {t('notificationCenter.emptyTitle')}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('notificationCenter.emptySubtitle')}
              </p>
              {dismissedActiveCount > 0 && (
                <button
                  type="button"
                  onClick={restoreDismissed}
                  className="mt-2 inline-flex items-center px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('notificationCenter.restoreDismissed')} ({dismissedActiveCount})
                </button>
              )}
            </div>
          ) : (
            <div className="max-h-[360px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {/* Saved AI Daily Business Notifications */}
              {(filterTab === 'daily' || filterTab === 'all') &&
                (filterTab === 'all'
                  ? recentDailyNotifications.slice(0, 4)
                  : recentDailyNotifications
                ).map((notif) => {
                  const priority: BusinessAlertPriority =
                    notif.priority ?? severityToPriority(notif.severity);
                  const priorityBadgeClass =
                    priority === 'high'
                      ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                      : priority === 'medium'
                        ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';

                  return (
                    <div
                      key={notif.id}
                      className={`group px-4 py-3 flex items-start gap-2.5 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                        notif.isRead ? 'opacity-70' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (!notif.isRead) {
                            void markBusinessNotificationRead(notif);
                          }
                          setOpen(false);
                          navigate(
                            notif.reportId
                              ? `/notifications?tab=reports&report=${notif.reportId}`
                              : notif.route || '/notifications',
                          );
                        }}
                        className="flex-1 flex items-start gap-3 text-start min-w-0"
                      >
                        <div className="mt-0.5 w-7 h-7 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 flex items-center justify-center shrink-0 text-teal-700 dark:text-teal-400">
                          <Sparkles className="w-3.5 h-3.5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase tracking-wide ${priorityBadgeClass}`}
                            >
                              {t(`notificationCenter.priority.${priority}`)}
                            </span>
                            <span className="font-medium text-slate-700 dark:text-slate-200">
                              {t(`dailyNotifications.categoryLabels.${notif.category}`)}
                            </span>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                              ·
                            </span>
                            <span className="text-slate-500 dark:text-slate-400 font-mono-tabular">
                              {notif.reportPeriod || fmtDate(notif.reportDate)}
                            </span>
                            {!notif.isRead && (
                              <span className="font-semibold text-teal-700 dark:text-teal-400">
                                · New
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {notif.title}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                            {notif.message}
                          </div>
                          <div className="mt-1 text-[10px] text-slate-400 dark:text-slate-500 font-mono-tabular">
                            {fmtDateTime(notif.createdAt)}
                          </div>
                        </div>
                      </button>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {notif.route && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!notif.isRead) {
                                void markBusinessNotificationRead(notif);
                              }
                              setOpen(false);
                              navigate(notif.route);
                            }}
                            aria-label={t('notificationCenter.openRecord')}
                            title={t('notificationCenter.openRecord')}
                            className="p-1.5 rounded-md text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!notif.isRead && (
                          <button
                            type="button"
                            onClick={() => void markBusinessNotificationRead(notif)}
                            aria-label={t('notificationCenter.markRead')}
                            title={t('notificationCenter.markRead')}
                            className="p-1.5 rounded-md text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

              {/* Real-time Operational Alerts */}
              {filteredAlerts.map((alert) => {
                const isRead = readSet.has(alert.id);
                const CategoryIcon =
                  alert.category === 'inventory'
                    ? Package
                    : alert.category === 'payments'
                      ? Wallet
                      : alert.route === '/agriculture'
                        ? Sprout
                        : Truck;
                const SeverityIcon =
                  alert.severity === 'critical'
                    ? AlertCircle
                    : alert.severity === 'warning'
                      ? AlertTriangle
                      : CalendarClock;
                const priorityBadgeClass =
                  alert.priority === 'high'
                    ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                    : alert.priority === 'medium'
                      ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';

                return (
                  <div
                    key={alert.id}
                    className={`group px-4 py-3 flex items-start gap-3 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                      isRead ? 'opacity-65' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        markRead(alert.id);
                        setOpen(false);
                        navigate(alert.route);
                      }}
                      className="flex-1 flex items-start gap-3 text-start min-w-0"
                    >
                      <div className="mt-0.5 w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 text-slate-700 dark:text-slate-300">
                        <CategoryIcon className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase tracking-wide ${priorityBadgeClass}`}
                          >
                            <SeverityIcon className="w-3 h-3 shrink-0" />
                            <span>{t(`notificationCenter.priority.${alert.priority}`)}</span>
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {t(`notificationCenter.tabs.${alert.category}`)}
                          </span>
                          {!isRead && (
                            <span className="font-semibold text-teal-700 dark:text-teal-400">
                              · New
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {alert.title}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular line-clamp-2">
                          {alert.detail}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {!isRead && (
                        <button
                          type="button"
                          onClick={() => markRead(alert.id)}
                          aria-label={t('notificationCenter.markRead')}
                          title={t('notificationCenter.markRead')}
                          className="p-1.5 rounded-md text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => dismissAlert(alert.id)}
                        aria-label={t('notificationCenter.dismiss')}
                        title={t('notificationCenter.dismiss')}
                        className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Footer */}
          <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/notifications');
              }}
              className="font-medium text-teal-700 dark:text-teal-400 hover:underline truncate"
            >
              {t('notificationCenter.viewAllHistory')}
            </button>
            <div className="flex items-center gap-3 shrink-0">
              {dismissedActiveCount > 0 && (
                <button
                  type="button"
                  onClick={restoreDismissed}
                  className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 underline"
                >
                  {t('notificationCenter.restoreDismissed')} ({dismissedActiveCount})
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate('/notifications?tab=settings');
                }}
                className="font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:underline"
              >
                {t('notificationCenter.settingsLink')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
