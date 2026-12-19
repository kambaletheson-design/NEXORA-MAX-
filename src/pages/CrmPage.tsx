import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FEATURE_FLAGS } from '../config/featureFlags';
import {
  Plus,
  Search,
  Send,
  Trash2,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { MutationFeedbackBanner, useMutationStatus } from '../components/offline/MutationFeedbackBanner';
import {
  ModuleBarDistributionChart,
  ModuleHeader,
  ModuleStatCard,
  StatusBadge,
} from '../components/ui/ModuleChrome';
import { generateEntityId } from '../lib/format';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import {
  createCustomer,
  deleteCustomer,
  updateCustomer,
} from '../services/firestoreService';
import {
  WhatsAppDispatchModal,
  type WhatsAppDispatchModalConfig,
} from '../components/whatsapp/WhatsAppDispatchModal';
import type { Customer } from '../types/domain';

type CustomerSegment = 'all' | 'new' | 'regular' | 'high_value' | 'inactive';

const CRM_PAGE_SIZE = 20;

export function CrmPage() {
  const { t } = useTranslation();
  const {
    user,
    activeBusiness,
    customers,
    sales,
    fmtMoney,
    fmtNum,
    fmtDate,
    pendingRecordIds,
  } = useAuth();

  const [search, setSearch] = useState('');
  const [segmentFilter, setSegmentFilter] = useState<CustomerSegment>('all');
  const [crmPage, setCrmPage] = useState(1);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [commModalConfig, setCommModalConfig] = useState<WhatsAppDispatchModalConfig | null>(null);
  const customerClientTxIdRef = useRef<string>('');
  const mutation = useMutationStatus();

  // Form state
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');

  const enrichedCustomers = useMemo(() => {
    const now = Date.now();
    const sixtyDaysMs = 60 * 24 * 60 * 60 * 1000;

    return customers.map((c) => {
      const custSales = sales.filter(
        (s) =>
          Boolean(s.customerName) &&
          s.customerName!.trim().toLowerCase() === c.name.trim().toLowerCase(),
      );
      const totalSpent = custSales.reduce((sum, s) => sum + Number(s.totalAmount || 0), 0);
      const outstandingBalance = custSales.reduce((sum, s) => sum + Number(s.balanceDue || 0), 0);
      const sorted = [...custSales].sort((a, b) => (b.saleDate || '').localeCompare(a.saleDate || ''));
      const lastPurchaseDate = sorted[0]?.saleDate || null;
      const daysSinceLast = lastPurchaseDate
        ? Math.floor((now - new Date(lastPurchaseDate).getTime()) / (24 * 60 * 60 * 1000))
        : null;

      let segment: Exclude<CustomerSegment, 'all'> = 'new';
      if (custSales.length === 0) {
        segment = 'new';
      } else if (daysSinceLast !== null && daysSinceLast * 24 * 60 * 60 * 1000 > sixtyDaysMs) {
        segment = 'inactive';
      } else if (totalSpent >= 500000 || custSales.length >= 5) {
        segment = 'high_value';
      } else if (custSales.length >= 2) {
        segment = 'regular';
      } else {
        segment = 'new';
      }

      return {
        ...c,
        salesCount: custSales.length,
        totalSpent,
        outstandingBalance,
        lastPurchaseDate,
        segment,
        recentSales: sorted.slice(0, 6),
      };
    });
  }, [customers, sales]);

  const metrics = useMemo(() => {
    const total = enrichedCustomers.length;
    const returning = enrichedCustomers.filter((c) => c.salesCount >= 2).length;
    const highValue = enrichedCustomers.filter((c) => c.segment === 'high_value').length;
    const retentionPct = total > 0 ? Math.round((returning / total) * 100) : 0;
    const totalOutstanding = enrichedCustomers.reduce((s, c) => s + c.outstandingBalance, 0);
    return { total, returning, highValue, retentionPct, totalOutstanding };
  }, [enrichedCustomers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedCustomers.filter((c) => {
      if (segmentFilter !== 'all' && c.segment !== segmentFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        (c.location || '').toLowerCase().includes(q)
      );
    });
  }, [enrichedCustomers, search, segmentFilter]);

  useEffect(() => {
    setCrmPage(1);
  }, [search, segmentFilter]);

  const totalCrmPages = Math.max(1, Math.ceil(filtered.length / CRM_PAGE_SIZE));
  const safeCrmPage = Math.min(crmPage, totalCrmPages);
  const pagedCustomers = useMemo(() => {
    const start = (safeCrmPage - 1) * CRM_PAGE_SIZE;
    return filtered.slice(start, start + CRM_PAGE_SIZE);
  }, [filtered, safeCrmPage]);

  const selectedCustomer = useMemo(
    () => enrichedCustomers.find((c) => c.id === selectedCustomerId) || null,
    [enrichedCustomers, selectedCustomerId],
  );

  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    if (!user || !activeBusiness) return;
    if (searchParams.get('new') !== '1') return;

    setEditing(null);
    customerClientTxIdRef.current = generateEntityId('txcust');
    setName('');
    setPhone('');
    setEmail('');
    setAddress('');
    setNotes('');
    setModalOpen(true);

    const next = new URLSearchParams(searchParams);
    next.delete('new');
    setSearchParams(next, { replace: true });
  }, [user, activeBusiness, searchParams, setSearchParams]);

  if (!user || !activeBusiness) return null;

  const openAddModal = () => {
    setEditing(null);
    customerClientTxIdRef.current = generateEntityId('txcust');
    setName('');
    setPhone('');
    setEmail('');
    setAddress('');
    setNotes('');
    setModalOpen(true);
  };

  const openEditModal = (c: Customer) => {
    setEditing(c);
    customerClientTxIdRef.current = generateEntityId('txcust');
    setName(c.name);
    setPhone(c.phone || '');
    setEmail(c.email || '');
    setAddress(c.location || '');
    setNotes('');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cleanName = name.trim();
    const cleanPhone = phone.trim();
    if (!cleanName) return;

    // Duplicate prevention check
    const normalizedPhone = cleanPhone.replace(/[^\d]/g, '');
    const duplicate = customers.find(
      (c) =>
        c.id !== editing?.id &&
        (c.name.trim().toLowerCase() === cleanName.toLowerCase() ||
          (normalizedPhone.length >= 7 &&
            (c.phone || '').replace(/[^\d]/g, '') === normalizedPhone)),
    );
    if (duplicate) {
      setBanner({
        type: 'err',
        text: t('crm.duplicateError', { name: duplicate.name }),
      });
      return;
    }

    const txId = customerClientTxIdRef.current || generateEntityId('txcust');
    customerClientTxIdRef.current = txId;
    setBusy(true);
    setBanner(null);
    mutation.setSaving();
    try {
      if (editing) {
        const res = await updateCustomer(
          editing,
          {
            name: cleanName,
            phone: cleanPhone || undefined,
            email: email.trim() || undefined,
            location: address.trim() || undefined,
            creditLimit: editing.creditLimit ?? 0,
          },
          txId,
        );
        mutation.applyOutcome(
          res.mode,
          {
            saved: t('crm.updatedSaved'),
            pending: t('crm.updatedPending'),
          },
          res.entityId,
        );
      } else {
        const res = await createCustomer({
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          name: cleanName,
          phone: cleanPhone || undefined,
          email: email.trim() || undefined,
          location: address.trim() || undefined,
          creditLimit: 0,
          clientTxId: txId,
        });
        mutation.applyOutcome(
          res.mode,
          {
            saved: t('crm.createdSaved'),
            pending: t('crm.createdPending'),
          },
          res.entityId,
        );
      }
      customerClientTxIdRef.current = '';
      setModalOpen(false);
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setBanner({ type: 'err', text: msg });
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (c: Customer) => {
    setBusy(true);
    try {
      await deleteCustomer(c, user.uid);
      if (selectedCustomerId === c.id) setSelectedCustomerId(null);
      setBanner({ type: 'ok', text: t('crm.removed') });
    } catch (err) {
      setBanner({
        type: 'err',
        text: getFriendlyErrorMessage(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const segmentLabel = (seg: CustomerSegment) => t(`crm.segments.${seg}`);

  const segmentCounts = useMemo(() => {
    const counts = { new: 0, regular: 0, high_value: 0, inactive: 0 };
    for (const c of enrichedCustomers) counts[c.segment] += 1;
    return counts;
  }, [enrichedCustomers]);

  const segmentBadgeTone = (seg: Exclude<CustomerSegment, 'all'>) => {
    if (seg === 'high_value') return 'success' as const;
    if (seg === 'regular') return 'info' as const;
    if (seg === 'inactive') return 'warning' as const;
    return 'neutral' as const;
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        module="customers"
        icon={Users}
        title={t('crm.title')}
        subtitle={t('crm.subtitle')}
        badge={
          <StatusBadge tone="info">
            {t('crm.badgeCount', { count: fmtNum(metrics.total) })}
          </StatusBadge>
        }
        actions={
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-[#0284C7] hover:bg-sky-700 text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{t('crm.addCustomer')}</span>
          </button>
        }
      />

      <MutationFeedbackBanner status={mutation.status} onDismiss={mutation.reset} />

      {banner && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            banner.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="underline">
            {t('crm.dismiss')}
          </button>
        </div>
      )}

      {/* CRM Analytics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ModuleStatCard
          module="customers"
          label={t('crm.totalCustomers')}
          value={fmtNum(metrics.total)}
          icon={Users}
        />
        <ModuleStatCard
          module="sales"
          label={t('crm.returningCustomers')}
          value={`${fmtNum(metrics.returning)} (${metrics.retentionPct}%)`}
          icon={UserCheck}
        />
        <ModuleStatCard
          module="customers"
          label={t('crm.highValueCustomers')}
          value={fmtNum(metrics.highValue)}
          icon={Users}
        />
        <ModuleStatCard
          module={metrics.totalOutstanding > 0 ? 'tracking' : 'customers'}
          label={t('crm.outstandingBalances')}
          value={fmtMoney(metrics.totalOutstanding)}
          isMoney
          icon={Wallet}
        />
      </div>

      <ModuleBarDistributionChart
        module="customers"
        title={t('crm.segmentDistribution')}
        subtitle={`${fmtNum(metrics.total)}`}
        items={[
          {
            label: segmentLabel('high_value'),
            value: segmentCounts.high_value,
            displayValue: fmtNum(segmentCounts.high_value),
            hex: '#0284C7',
          },
          {
            label: segmentLabel('regular'),
            value: segmentCounts.regular,
            displayValue: fmtNum(segmentCounts.regular),
            hex: '#0EA5E9',
          },
          {
            label: segmentLabel('new'),
            value: segmentCounts.new,
            displayValue: fmtNum(segmentCounts.new),
            hex: '#38BDF8',
          },
          {
            label: segmentLabel('inactive'),
            value: segmentCounts.inactive,
            displayValue: fmtNum(segmentCounts.inactive),
            hex: '#F59E0B',
          },
        ]}
      />

      {/* Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('crm.searchPlaceholder')}
            className="w-full ps-9 pe-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30 focus:border-[#0EA5E9]"
          />
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {(['all', 'new', 'regular', 'high_value', 'inactive'] as CustomerSegment[]).map((seg) => (
            <button
              key={seg}
              type="button"
              onClick={() => setSegmentFilter(seg)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors ${
                segmentFilter === seg
                  ? 'bg-[#0284C7] text-white border-[#0284C7] shadow-xs'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-sky-50/50 dark:hover:bg-slate-800'
              }`}
            >
              {segmentLabel(seg)}
            </button>
          ))}
        </div>
      </div>

      {/* Main CRM Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden">
          {filtered.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              {t('crm.emptyFiltered')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">{t('crm.colCustomer')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('crm.colSegment')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('crm.colTotalSpent')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('crm.colBalance')}</th>
                    <th className="px-4 py-2.5 font-medium text-end">{t('crm.colActions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pagedCustomers.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() => setSelectedCustomerId(c.id)}
                      className={`cursor-pointer hover:bg-sky-50/40 dark:hover:bg-slate-800/40 transition-colors ${
                        selectedCustomerId === c.id ? 'bg-sky-50/70 dark:bg-sky-950/25' : ''
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#101B35] dark:text-slate-100 flex items-center gap-2">
                          <span>{c.name}</span>
                          {pendingRecordIds.has(c.id) && (
                            <StatusBadge tone="warning">
                              {t('offline.pendingSyncBadge')}
                            </StatusBadge>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">{c.phone || c.email || '—'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={segmentBadgeTone(c.segment)}>
                          {segmentLabel(c.segment)}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3 font-mono-tabular font-semibold text-[#101B35] dark:text-slate-100">
                        {fmtMoney(c.totalSpent)}
                      </td>
                      <td className="px-4 py-3 font-mono-tabular text-amber-700 dark:text-amber-400">
                        {fmtMoney(c.outstandingBalance)}
                      </td>
                      <td className="px-4 py-3 text-end whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center justify-end gap-2">
                          {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!activeBusiness) return;
                                setCommModalConfig({
                                  mode: 'business_event',
                                  customerName: c.name,
                                  initialPhone: c.phone || '',
                                  payload: {
                                    businessId: activeBusiness.id,
                                    businessName: activeBusiness.name,
                                    category: c.salesCount === 0 ? 'new_customer' : 'business_event',
                                    eventTitle: c.salesCount === 0 ? 'Welcome!' : undefined,
                                    message:
                                      c.salesCount === 0
                                        ? `Thank you for joining ${activeBusiness.name}! We are happy to serve you.`
                                        : `Hello ${c.name}, we have an update for you from ${activeBusiness.name}.`,
                                    relatedEntityId: c.id,
                                  },
                                });
                              }}
                              title={t('communications.sendNowBtn', { defaultValue: 'Send WhatsApp Message' })}
                              className="text-[#079B87] hover:text-teal-700"
                            >
                              <Send className="w-3.5 h-3.5 inline" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(c)}
                            className="text-[#0284C7] dark:text-sky-400 hover:underline font-semibold"
                          >
                            {t('crm.edit')}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDelete(c)}
                            className="text-rose-600 hover:underline"
                            title={t('crm.delete')}
                          >
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {totalCrmPages > 1 && (
                <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-mono-tabular">
                    {t('common.pageOf', { page: safeCrmPage, total: totalCrmPages })} · {fmtNum(filtered.length)}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safeCrmPage <= 1}
                      onClick={() => setCrmPage((p) => Math.max(1, p - 1))}
                      className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {t('common.previousPage')}
                    </button>
                    <button
                      type="button"
                      disabled={safeCrmPage >= totalCrmPages}
                      onClick={() => setCrmPage((p) => Math.min(totalCrmPages, p + 1))}
                      className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {t('common.nextPage')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Customer Detail & Purchase History Panel */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          {!selectedCustomer ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {t('crm.selectPrompt')}
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-display font-bold">{selectedCustomer.name}</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {selectedCustomer.phone || '—'} · {selectedCustomer.email || '—'}
                  </p>
                </div>
              </div>

              {selectedCustomer.location && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-600 dark:text-slate-300">
                  {selectedCustomer.location}
                </div>
              )}

              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="text-xs font-semibold">
                  {t('crm.purchaseHistory')} ({selectedCustomer.salesCount})
                </div>
                {selectedCustomer.recentSales.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {t('crm.noLinkedSales')}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selectedCustomer.recentSales.map((s) => (
                      <div key={s.id} className="flex items-center justify-between text-xs p-2 rounded-lg border border-slate-100 dark:border-slate-800">
                        <div>
                          <div className="font-mono font-medium">{s.invoiceNumber}</div>
                          <div className="text-[11px] text-slate-500">{fmtDate(s.saleDate)}</div>
                        </div>
                        <div className="text-end font-mono-tabular font-semibold">
                          {fmtMoney(s.totalAmount)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Add / Edit Customer Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSave(e)}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl"
          >
            <div className="h-1 w-full bg-gradient-to-r from-[#0EA5E9] to-sky-400" />
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-display font-bold text-[#101B35] dark:text-white">
                  {editing ? t('crm.editCustomerModal') : t('crm.addCustomerModal')}
                </h3>
                <button type="button" onClick={() => setModalOpen(false)}>
                  <X className="w-4 h-4 text-slate-400" />
                </button>
              </div>
              <div className="space-y-3">
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('crm.namePlaceholder')}
                  className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30 focus:border-[#0EA5E9]"
                />
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder={t('crm.phonePlaceholder')}
                  className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30 focus:border-[#0EA5E9]"
                />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('crm.emailPlaceholder')}
                  className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30 focus:border-[#0EA5E9]"
                />
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={t('crm.addressPlaceholder')}
                  className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30 focus:border-[#0EA5E9]"
                />
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t('crm.notesPlaceholder')}
                  className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30 focus:border-[#0EA5E9]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  {t('crm.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-sky-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busy ? t('crm.saving') : t('crm.save')}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      <WhatsAppDispatchModal
        open={Boolean(commModalConfig)}
        config={commModalConfig}
        onClose={() => setCommModalConfig(null)}
      />
    </div>
  );
}
