import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Plus,
  Search,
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
import {
  createCustomer,
  deleteCustomer,
  updateCustomer,
} from '../services/firestoreService';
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
    language,
    fmtMoney,
    fmtNum,
    fmtDate,
    pendingRecordIds,
  } = useAuth();

  const isSw = language === 'sw';
  const [search, setSearch] = useState('');
  const [segmentFilter, setSegmentFilter] = useState<CustomerSegment>('all');
  const [crmPage, setCrmPage] = useState(1);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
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
        text: isSw
          ? `Mteja mwenye jina au namba hii tayari yupo (${duplicate.name}).`
          : `A customer with this name or phone already exists (${duplicate.name}).`,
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
            saved: isSw
              ? 'Taarifa za mteja zimesasishwa na kuthibitishwa kwenye seva.'
              : 'Customer profile updated and confirmed on server.',
            pending: isSw
              ? 'Mabadiliko ya mteja yamehifadhiwa nje ya mtandao — yanasubiri kusawazishwa.'
              : 'Customer changes saved offline — queued for server sync.',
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
            saved: isSw
              ? 'Mteja mpya amehifadhiwa na kuthibitishwa kwenye seva.'
              : 'New customer saved and confirmed on server.',
            pending: isSw
              ? 'Mteja amehifadhiwa nje ya mtandao — anasubiri kusawazishwa na seva.'
              : 'Customer saved offline — queued for server sync.',
          },
          res.entityId,
        );
      }
      customerClientTxIdRef.current = '';
      setModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save customer.';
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
      setBanner({ type: 'ok', text: isSw ? 'Mteja ameondolewa.' : 'Customer removed.' });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to delete customer.',
      });
    } finally {
      setBusy(false);
    }
  };

  const segmentLabel = (seg: CustomerSegment) => {
    if (isSw) {
      if (seg === 'new') return 'Wapya';
      if (seg === 'regular') return 'Wa Kawaida';
      if (seg === 'high_value') return 'Thamani Kubwa';
      if (seg === 'inactive') return 'Hawajanunua Muda';
      return 'Wote';
    }
    if (seg === 'new') return 'New';
    if (seg === 'regular') return 'Regular';
    if (seg === 'high_value') return 'High-Value';
    if (seg === 'inactive') return 'Inactive';
    return 'All';
  };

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
        title={isSw ? 'Wateja & CRM' : 'Customers & CRM'}
        subtitle={
          isSw
            ? 'Dhibiti wateja, makundi, historia ya manunuzi na madeni.'
            : 'Manage customer profiles, segmentation, purchase history, and balances.'
        }
        badge={
          <StatusBadge tone="info">
            {fmtNum(metrics.total)} {isSw ? 'Wateja' : 'Customers'}
          </StatusBadge>
        }
        actions={
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-[#0284C7] hover:bg-sky-700 text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{isSw ? 'Ongeza Mteja' : 'Add Customer'}</span>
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
            {isSw ? 'Funga' : 'Dismiss'}
          </button>
        </div>
      )}

      {/* CRM Analytics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ModuleStatCard
          module="customers"
          label={isSw ? 'Jumla ya Wateja' : 'Total Customers'}
          value={fmtNum(metrics.total)}
          icon={Users}
        />
        <ModuleStatCard
          module="sales"
          label={isSw ? 'Wateja Wanaorudi' : 'Returning Customers'}
          value={`${fmtNum(metrics.returning)} (${metrics.retentionPct}%)`}
          icon={UserCheck}
        />
        <ModuleStatCard
          module="customers"
          label={isSw ? 'Wateja wa Thamani Kubwa' : 'High-Value Customers'}
          value={fmtNum(metrics.highValue)}
          icon={Users}
        />
        <ModuleStatCard
          module={metrics.totalOutstanding > 0 ? 'tracking' : 'customers'}
          label={isSw ? 'Madeni ya Wateja' : 'Outstanding Balances'}
          value={fmtMoney(metrics.totalOutstanding)}
          isMoney
          icon={Wallet}
        />
      </div>

      <ModuleBarDistributionChart
        module="customers"
        title={isSw ? 'Mgawanyo wa Makundi ya Wateja' : 'Customer Segment Distribution'}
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
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isSw ? 'Tafuta jina, simu, au barua pepe...' : 'Search name, phone, or email...'}
            className="w-full pl-9 pr-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30 focus:border-[#0EA5E9]"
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
              {isSw ? 'Hakuna wateja waliopatikana.' : 'No customers match your filter yet.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">{isSw ? 'Mteja' : 'Customer'}</th>
                    <th className="px-4 py-2.5 font-medium">{isSw ? 'Kundi' : 'Segment'}</th>
                    <th className="px-4 py-2.5 font-medium">{isSw ? 'Jumla ya Manunuzi' : 'Total Spent'}</th>
                    <th className="px-4 py-2.5 font-medium">{isSw ? 'Deni' : 'Balance'}</th>
                    <th className="px-4 py-2.5 font-medium text-right">{isSw ? 'Hatua' : 'Actions'}</th>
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
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-2" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => openEditModal(c)}
                          className="text-[#0284C7] dark:text-sky-400 hover:underline font-semibold"
                        >
                          {isSw ? 'Hariri' : 'Edit'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete(c)}
                          className="text-rose-600 hover:underline"
                          title={isSw ? 'Futa' : 'Delete'}
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </button>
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
              {isSw
                ? 'Chagua mteja kuona historia yake ya manunuzi na mawasiliano.'
                : 'Select a customer to view their purchase history and engagement timeline.'}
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
                  {isSw ? 'Historia ya Manunuzi' : 'Recent Purchase History'} ({selectedCustomer.salesCount})
                </div>
                {selectedCustomer.recentSales.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {isSw ? 'Hajarekodiwa mauzo bado.' : 'No linked sales recorded yet.'}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selectedCustomer.recentSales.map((s) => (
                      <div key={s.id} className="flex items-center justify-between text-xs p-2 rounded-lg border border-slate-100 dark:border-slate-800">
                        <div>
                          <div className="font-mono font-medium">{s.invoiceNumber}</div>
                          <div className="text-[11px] text-slate-500">{fmtDate(s.saleDate)}</div>
                        </div>
                        <div className="text-right font-mono-tabular font-semibold">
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
                  {editing ? (isSw ? 'Hariri Mteja' : 'Edit Customer') : isSw ? 'Ongeza Mteja Mpya' : 'Add Customer'}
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
                  placeholder={isSw ? 'Jina la Mteja *' : 'Customer Name *'}
                  className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30 focus:border-[#0EA5E9]"
                />
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder={isSw ? 'Namba ya Simu (mf. +255712345678)' : 'Phone (e.g. +255712345678)'}
                  className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30 focus:border-[#0EA5E9]"
                />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={isSw ? 'Barua Pepe (hiari)' : 'Email (optional)'}
                  className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30 focus:border-[#0EA5E9]"
                />
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={isSw ? 'Anwani / Eneo' : 'Address / Location'}
                  className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30 focus:border-[#0EA5E9]"
                />
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={isSw ? 'Maelezo au ukumbusho wa ufuatiliaji...' : 'Notes or follow-up reminder...'}
                  className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30 focus:border-[#0EA5E9]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  {isSw ? 'Ghairi' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-sky-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busy ? (isSw ? 'Inahifadhi...' : 'Saving...') : isSw ? 'Hifadhi' : 'Save'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
