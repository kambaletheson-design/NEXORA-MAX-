import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Package, Receipt, Search, Truck, Wallet, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import type { ChatSharedBusinessRef } from '../../types/domain';

interface ShareBusinessRecordModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (ref: ChatSharedBusinessRef) => void;
}

type ShareCategory = 'product' | 'sale' | 'shipment' | 'debt';

export function ShareBusinessRecordModal({
  open,
  onClose,
  onSelect,
}: ShareBusinessRecordModalProps) {
  const { t } = useTranslation();
  const { activeBusiness, products, sales, shipments, debts, fmtMoney, fmtDate } = useAuth();
  const [category, setCategory] = useState<ShareCategory>('product');
  const [queryText, setQueryText] = useState('');

  const items = useMemo(() => {
    if (!activeBusiness) return [];
    const q = queryText.trim().toLowerCase();
    const list: ChatSharedBusinessRef[] = [];

    if (category === 'product') {
      for (const p of products) {
        if (q && !`${p.name} ${p.sku || ''} ${p.category || ''}`.toLowerCase().includes(q)) continue;
        list.push({
          entityType: 'product',
          entityId: p.id,
          businessId: activeBusiness.id,
          businessName: activeBusiness.name,
          title: p.name,
          subtitle: `${t('messages.shareRecord.stockQty')}: ${p.quantity} ${p.unit || ''}`,
          amountLabel: fmtMoney(p.sellingPrice),
        });
      }
    } else if (category === 'sale') {
      for (const s of sales) {
        if (
          q &&
          !`${s.invoiceNumber || ''} ${s.customerName || ''} ${s.items.map((i) => i.productName).join(' ')}`
            .toLowerCase()
            .includes(q)
        ) {
          continue;
        }
        list.push({
          entityType: 'sale',
          entityId: s.id,
          businessId: activeBusiness.id,
          businessName: activeBusiness.name,
          title: `${s.invoiceNumber || s.id.slice(0, 8)} · ${s.customerName || t('common.noData')}`,
          subtitle: `${fmtDate(s.saleDate)} · ${s.paymentStatus}`,
          amountLabel: fmtMoney(s.totalAmount, s.currency),
        });
      }
    } else if (category === 'shipment') {
      for (const sh of shipments) {
        if (
          q &&
          !`${sh.trackingCode} ${sh.cargoDescription} ${sh.origin} ${sh.destination}`
            .toLowerCase()
            .includes(q)
        ) {
          continue;
        }
        list.push({
          entityType: 'shipment',
          entityId: sh.id,
          businessId: activeBusiness.id,
          businessName: activeBusiness.name,
          title: `${sh.trackingCode} · ${sh.cargoDescription}`,
          subtitle: `${sh.origin} -> ${sh.destination} (${sh.status})`,
          amountLabel: sh.deliveryFee ? fmtMoney(sh.deliveryFee, sh.currency) : undefined,
        });
      }
    } else if (category === 'debt') {
      for (const d of debts) {
        if (q && !`${d.counterpartyName} ${d.invoiceNumber || ''}`.toLowerCase().includes(q)) continue;
        list.push({
          entityType: 'debt',
          entityId: d.id,
          businessId: activeBusiness.id,
          businessName: activeBusiness.name,
          title: d.counterpartyName,
          subtitle: `${t('debts.dueDateLabel')}: ${fmtDate(d.dueDate)} · ${d.status}`,
          amountLabel: fmtMoney(d.remainingBalance, d.currency),
        });
      }
    }

    return list.slice(0, 40);
  }, [activeBusiness, category, queryText, products, sales, shipments, debts, fmtMoney, fmtDate, t]);

  if (!open || !activeBusiness) return null;

  const tabs: Array<{ id: ShareCategory; label: string; icon: typeof Package }> = [
    { id: 'product', label: t('messages.shareRecord.productsTab'), icon: Package },
    { id: 'sale', label: t('messages.shareRecord.salesTab'), icon: Receipt },
    { id: 'shipment', label: t('messages.shareRecord.shipmentsTab'), icon: Truck },
    { id: 'debt', label: t('messages.shareRecord.debtsTab'), icon: Wallet },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
              {t('messages.shareRecord.title')}
            </h2>
            <p className="text-xs text-slate-500 truncate">{activeBusiness.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 flex-1 overflow-y-auto">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {tabs.map((tb) => {
              const Icon = tb.icon;
              const active = category === tb.id;
              return (
                <button
                  key={tb.id}
                  type="button"
                  onClick={() => setCategory(tb.id)}
                  className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                    active
                      ? 'bg-[#101B35] text-white border-[#101B35] dark:bg-[#079B87] dark:border-[#079B87]'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{tb.label}</span>
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder={t('common.search')}
              className="w-full ps-9 pe-3 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
            />
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {items.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">{t('common.noData')}</div>
            ) : (
              items.map((item) => (
                <button
                  key={`${item.entityType}_${item.entityId}`}
                  type="button"
                  onClick={() => {
                    onSelect(item);
                    onClose();
                  }}
                  className="w-full p-3 flex items-center justify-between gap-3 text-start hover:bg-teal-50/50 dark:hover:bg-teal-950/20 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.title}
                    </div>
                    {item.subtitle && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {item.subtitle}
                      </div>
                    )}
                  </div>
                  {item.amountLabel && (
                    <span className="font-mono-tabular text-xs font-bold text-[#079B87] dark:text-teal-400 shrink-0">
                      {item.amountLabel}
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
