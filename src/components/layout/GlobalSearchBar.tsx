import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Package,
  Receipt,
  Search,
  ShoppingCart,
  Truck,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { searchWorkspaceRecords, type GlobalSearchResult } from '../../../shared/dashboardFeed';

const KIND_ICON: Record<GlobalSearchResult['kind'], typeof Package> = {
  product: Package,
  sale: Receipt,
  customer: UserCheck,
  shipment: Truck,
  order: ShoppingCart,
  expense: Wallet,
};

interface GlobalSearchBarProps {
  compactMobile?: boolean;
  onResultNavigate?: () => void;
}

export function GlobalSearchBar({ compactMobile = false, onResultNavigate }: GlobalSearchBarProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    products,
    sales,
    customers,
    shipments,
    marketplaceOrders,
    expenses,
    fmtMoney,
    language,
  } = useAuth();

  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const results = useMemo(() => {
    if (!query.trim()) return [];
    return searchWorkspaceRecords({
      query,
      products,
      sales,
      customers,
      shipments,
      marketplaceOrders,
      expenses,
      formatMoney: fmtMoney,
      language,
    });
  }, [query, products, sales, customers, shipments, marketplaceOrders, expenses, fmtMoney, language]);

  const handleSelect = (item: GlobalSearchResult) => {
    setOpen(false);
    setQuery('');
    navigate(item.route);
    onResultNavigate?.();
  };

  return (
    <div ref={containerRef} className={`relative ${compactMobile ? 'w-full' : 'w-full max-w-md'}`}>
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute start-3 pointer-events-none" />
        <input
          type="search"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder={t('homeFeed.globalSearchPlaceholder')}
          aria-label={t('homeFeed.globalSearchPlaceholder')}
          className="w-full ps-9 pe-8 h-9 sm:h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-teal-600/40 focus:border-teal-600 transition-colors"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setOpen(false);
            }}
            aria-label={t('common.close')}
            className="absolute end-2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {open && query.trim().length > 0 && (
        <div
          role="listbox"
          className="absolute start-0 end-0 top-full mt-1.5 z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800"
        >
          {results.length === 0 ? (
            <div className="px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
              {t('homeFeed.globalSearchEmpty', { query: query.trim() })}
            </div>
          ) : (
            results.map((item) => {
              const Icon = KIND_ICON[item.kind];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelect(item)}
                  className="w-full px-3.5 py-2.5 flex items-center gap-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
                >
                  <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {t(`homeFeed.searchKinds.${item.kind}`)} · {item.subtitle}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
