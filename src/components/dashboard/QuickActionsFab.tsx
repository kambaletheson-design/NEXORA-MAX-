import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Boxes,
  Camera,
  MapPin,
  PackagePlus,
  Plus,
  ShoppingCart,
  Truck,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { FEATURE_FLAGS } from '../../config/featureFlags';

import { getModuleTheme, type ModuleKey } from '../../lib/moduleTheme';

interface QuickActionsFabProps {
  onScanOrodha?: () => void;
}

export function QuickActionsFab({ onScanOrodha }: QuickActionsFabProps = {}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { products, fmtNum } = useAuth();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const activeProducts = products.filter((p) => p.status !== 'archived');
  const lowStockCount = activeProducts.filter((p) => p.quantity <= p.minStockLevel).length;

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const runAction = (to: string) => {
    setOpen(false);
    navigate(to);
  };

  const stockMeta =
    lowStockCount > 0
      ? t('homeFeed.quickActionsMenu.lowStockCount', { count: lowStockCount })
      : t('homeFeed.quickActionsMenu.activeProductsCount', { count: activeProducts.length });

  const actions: Array<{
    id: string;
    label: string;
    icon: typeof ShoppingCart;
    to: string;
    module: ModuleKey;
    accent?: boolean;
    meta?: string;
    metaAlert?: boolean;
  }> = [
    {
      id: 'add-sale',
      label: t('homeFeed.quickActionsMenu.addSale'),
      icon: ShoppingCart,
      to: '/sales?new=1',
      module: 'sales',
      accent: true,
    },
    {
      id: 'scan-orodha',
      label: t('smartScanner.scanOrodha'),
      icon: Camera,
      to: '/inventory?scan=1',
      module: 'inventory',
    },
    {
      id: 'check-stock',
      label: t('homeFeed.quickActionsMenu.checkStock'),
      icon: Boxes,
      to: '/inventory',
      module: 'inventory',
      meta: fmtNum(lowStockCount > 0 ? lowStockCount : activeProducts.length) ? stockMeta : undefined,
      metaAlert: lowStockCount > 0,
    },
    {
      id: 'add-product',
      label: t('homeFeed.quickActionsMenu.addProduct'),
      icon: PackagePlus,
      to: '/inventory?new=1',
      module: 'inventory',
    },
    {
      id: 'record-expense',
      label: t('homeFeed.quickActionsMenu.recordExpense'),
      icon: Wallet,
      to: '/expenses?new=1',
      module: 'finance',
    },
    {
      id: 'add-customer',
      label: t('homeFeed.quickActionsMenu.addCustomer'),
      icon: UserPlus,
      to: '/crm?new=1',
      module: 'customers',
    },
    {
      id: 'create-shipment',
      label: FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE
        ? t('homeFeed.quickActionsMenu.createShipment')
        : t('liveTracking.navLabel'),
      icon: FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? Truck : MapPin,
      to: FEATURE_FLAGS.ENABLE_LOGISTICS_MODULE ? '/logistics?new=1' : '/track',
      module: 'tracking',
    },
  ];

  return (
    <div
      ref={containerRef}
      className="no-print fixed bottom-[calc(4rem+108px+env(safe-area-inset-bottom,0px))] lg:bottom-28 end-4 sm:end-6 z-30 flex flex-col items-end"
    >
      {open && (
        <div
          id="dashboard-quick-actions-menu"
          role="menu"
          aria-label={t('homeFeed.quickActionsMenu.menuTitle')}
          className="mb-2.5 w-68 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-1.5 transition-opacity duration-150 motion-reduce:transition-none"
        >
          <div className="px-2.5 py-1.5 border-b border-slate-100 dark:border-slate-800 mb-1 flex items-center justify-between">
            <span className="text-xs font-display font-bold text-[#101B35] dark:text-slate-100">
              {t('homeFeed.quickActionsMenu.menuTitle')}
            </span>
          </div>

          <div className="space-y-0.5">
            {actions.map((action) => {
              const Icon = action.icon;
              const modTheme = getModuleTheme(action.module);
              return (
                <button
                  key={action.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    if (action.id === 'scan-orodha' && onScanOrodha) {
                      setOpen(false);
                      onScanOrodha();
                    } else {
                      runAction(action.to);
                    }
                  }}
                  className={`w-full flex items-center justify-between gap-2.5 px-2 min-h-[42px] rounded-lg text-xs font-medium transition-colors duration-150 motion-reduce:transition-none whitespace-nowrap focus:outline-none focus-visible:ring-2 ${modTheme.focusRing} ${
                    action.accent
                      ? 'text-emerald-900 dark:text-emerald-300 bg-emerald-50/80 dark:bg-emerald-950/40 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/70 font-semibold'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${modTheme.iconBoxClass}`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    </span>
                    <span className="truncate">{action.label}</span>
                  </span>
                  {action.meta && (
                    <span
                      className={`text-[11px] font-mono-tabular shrink-0 ${
                        action.metaAlert
                          ? 'text-amber-700 dark:text-amber-400 font-semibold'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {action.meta}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls="dashboard-quick-actions-menu"
        aria-label={
          open
            ? t('homeFeed.quickActionsMenu.closeLabel')
            : t('homeFeed.quickActionsMenu.triggerLabel')
        }
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl shadow-md text-xs font-semibold transition-all duration-150 motion-reduce:transition-none whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#079B87] dark:focus-visible:ring-offset-slate-950 active:scale-[0.98] ${
          open
            ? 'bg-slate-800 dark:bg-slate-700 text-white'
            : 'bg-[#101B35] hover:bg-[#19284C] text-white border border-[#079B87]/40 dark:bg-[#079B87] dark:hover:bg-[#067F6F] dark:border-teal-400/30'
        }`}
      >
        {open ? (
          <X className="w-4 h-4 shrink-0" aria-hidden="true" />
        ) : (
          <Plus className="w-4 h-4 shrink-0 text-[#079B87] dark:text-white" aria-hidden="true" />
        )}
        <span>{t('homeFeed.quickActionsMenu.triggerLabel')}</span>
      </button>
    </div>
  );
}
