import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Tag,
  Trash2,
} from 'lucide-react';
import {
  detectSuspiciousListings,
  type CategoryLike,
} from '../../../shared/marketplaceEngine';
import { useAuth } from '../../contexts/AuthContext';
import {
  adminModerateMarketplaceListing,
} from '../../services/firestoreService';
import {
  deleteMarketplaceCategoryAdmin,
  fetchAllMarketplaceListingsAdmin,
  fetchMarketplaceCategories,
  saveMarketplaceCategoryAdmin,
} from '../../services/marketplaceService';
import {
  fetchSocialReportsAdmin,
  resolveSocialReportAdmin,
} from '../../services/nexoraSocialService';
import { updateUserAccountStatusAdmin } from '../../services/adminService';
import type { MarketplaceListing, SocialReport } from '../../types/domain';
import { StatusBadge } from '../ui/ModuleChrome';
import { MarketplaceTrustAdminSection } from './MarketplaceTrustAdminSection';

export function MarketplaceAdminPanel() {
  const { user, fmtMoney } = useAuth();
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  const [categories, setCategories] = useState<CategoryLike[]>([]);
  const [listings, setListings] = useState<MarketplaceListing[]>([]);
  const [reports, setReports] = useState<SocialReport[]>([]);

  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [newCatOrder, setNewCatOrder] = useState('10');
  const [savingCat, setSavingCat] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [cats, lsts, reps] = await Promise.all([
        fetchMarketplaceCategories(),
        fetchAllMarketplaceListingsAdmin(200),
        fetchSocialReportsAdmin().catch(() => [] as SocialReport[]),
      ]);
      setCategories(cats);
      setListings(lsts);
      setReports(reps);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load marketplace admin data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((c) => (c === msg ? '' : c)), 3500);
  };

  const listingReports = useMemo(
    () => reports.filter((r) => r.targetType === 'listing'),
    [reports],
  );

  const suspiciousFlags = useMemo(
    () => detectSuspiciousListings(listings, reports),
    [listings, reports],
  );

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newCatName.trim()) return;
    setSavingCat(true);
    setErrorMsg('');
    try {
      await saveMarketplaceCategoryAdmin({
        name: newCatName.trim(),
        description: newCatDesc.trim(),
        active: true,
        sortOrder: Number(newCatOrder) || 99,
        adminUid: user.uid,
      });
      setNewCatName('');
      setNewCatDesc('');
      showToast('Category saved.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save category.');
    } finally {
      setSavingCat(false);
    }
  };

  const handleToggleCategory = async (cat: CategoryLike) => {
    if (!user) return;
    try {
      await saveMarketplaceCategoryAdmin({
        id: cat.id,
        name: cat.name,
        description: cat.description,
        active: !cat.active,
        sortOrder: cat.sortOrder,
        adminUid: user.uid,
      });
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update category.');
    }
  };

  const handleDeleteCategory = async (catId: string) => {
    try {
      await deleteMarketplaceCategoryAdmin(catId);
      showToast('Category removed.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to remove category.');
    }
  };

  const handleResolveListingReport = async (rep: SocialReport, action: 'remove' | 'dismiss') => {
    try {
      await resolveSocialReportAdmin({
        reportId: rep.id,
        status: action === 'remove' ? 'resolved' : 'dismissed',
        moderatorNotes:
          action === 'remove'
            ? 'Listing removed by marketplace admin'
            : 'Report dismissed by marketplace admin',
        removeTargetListingId: action === 'remove' ? rep.targetId : undefined,
      });
      showToast(action === 'remove' ? 'Listing removed & report resolved.' : 'Report dismissed.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Moderation update failed.');
    }
  };

  const handleModerateListing = async (listingId: string, moderationStatus: 'active' | 'removed') => {
    try {
      await adminModerateMarketplaceListing({ listingId, moderationStatus });
      showToast(moderationStatus === 'removed' ? 'Listing removed.' : 'Listing restored.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update listing moderation status.');
    }
  };

  const handleSuspendSeller = async (ownerUid: string | undefined) => {
    if (!ownerUid) return;
    try {
      await updateUserAccountStatusAdmin(ownerUid, 'suspended');
      showToast('Seller account suspended.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not suspend seller account.');
    }
  };

  if (loading) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading Marketplace moderation console...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-display font-bold text-[#101B35] dark:text-white">
            Marketplace Moderation &amp; Categories
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Review reported listings, detect suspicious activity, suspend abusive sellers, and manage global categories.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}
      {toastMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {toastMsg}
        </div>
      )}

      <MarketplaceTrustAdminSection />

      {/* Suspicious Activity Signals */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600" />
          <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
            Suspicious Activity ({suspiciousFlags.length})
          </h3>
        </div>
        {suspiciousFlags.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No suspicious listing signals detected right now.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {suspiciousFlags.map((flag) => (
              <div
                key={flag.listingId}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-[#101B35] dark:text-white truncate">
                      {flag.title}
                    </span>
                    <StatusBadge tone={flag.severity === 'high' ? 'danger' : 'warning'}>
                      {flag.severity}
                    </StatusBadge>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Seller: {flag.sellerName} · {flag.reasons.join(' · ')}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleModerateListing(flag.listingId, 'removed')}
                    className="min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <EyeOff className="w-3.5 h-3.5" /> Remove
                  </button>
                  {flag.ownerId && (
                    <button
                      type="button"
                      onClick={() => void handleSuspendSeller(flag.ownerId)}
                      className="min-h-[36px] px-3 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Ban className="w-3.5 h-3.5" /> Suspend seller
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Reported Listings Queue */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
            Reported Listings ({listingReports.length})
          </h3>
        </div>
        {listingReports.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No reported marketplace listings.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {listingReports.map((rep) => (
              <div
                key={rep.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                    <span>{rep.reason}</span>
                    <StatusBadge
                      tone={
                        rep.status === 'resolved'
                          ? 'success'
                          : rep.status === 'dismissed'
                            ? 'neutral'
                            : 'warning'
                      }
                    >
                      {rep.status}
                    </StatusBadge>
                  </div>
                  <div className="text-xs text-slate-700 dark:text-slate-300 truncate">
                    {rep.targetPreview}
                  </div>
                  {rep.details && <div className="text-[11px] text-slate-500">{rep.details}</div>}
                </div>
                {rep.status === 'open' && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleResolveListingReport(rep, 'dismiss')}
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                    >
                      Dismiss
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleResolveListingReport(rep, 'remove')}
                      className="min-h-[36px] px-3 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                    >
                      Remove Listing
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Marketplace Category Management */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <Tag className="w-4 h-4 text-[#079B87]" />
          <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
            Marketplace Categories ({categories.length})
          </h3>
        </div>
        <form
          onSubmit={handleAddCategory}
          className="p-4 border-b border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-4 gap-2.5"
        >
          <input
            required
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            placeholder="Category name"
            className="min-h-[40px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950"
          />
          <input
            value={newCatDesc}
            onChange={(e) => setNewCatDesc(e.target.value)}
            placeholder="Short description (optional)"
            className="min-h-[40px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 sm:col-span-2"
          />
          <div className="flex gap-2">
            <input
              type="number"
              min="0"
              value={newCatOrder}
              onChange={(e) => setNewCatOrder(e.target.value)}
              className="w-16 min-h-[40px] px-2 text-xs font-mono-tabular rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950"
            />
            <button
              type="submit"
              disabled={savingCat}
              className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" /> Save
            </button>
          </div>
        </form>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
          {categories.map((cat) => (
            <div key={cat.id} className="px-5 py-3 flex items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <div className="font-semibold text-[#101B35] dark:text-white flex items-center gap-2">
                  <span>{cat.name}</span>
                  <span className="text-[10px] font-mono-tabular text-slate-400">#{cat.sortOrder}</span>
                  {!cat.active && <StatusBadge tone="neutral">hidden</StatusBadge>}
                </div>
                {cat.description && (
                  <div className="text-[11px] text-slate-500 truncate">{cat.description}</div>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleToggleCategory(cat)}
                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium"
                >
                  {cat.active ? 'Hide' : 'Show'}
                </button>
                <button
                  type="button"
                  aria-label="Delete category override"
                  onClick={() => void handleDeleteCategory(cat.id)}
                  className="w-8 h-8 rounded text-slate-400 hover:text-rose-600 flex items-center justify-center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Listings Moderation Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
            Listings Overview ({listings.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] uppercase tracking-wider text-slate-500">
                <th className="py-2.5 px-4 text-start">Product</th>
                <th className="py-2.5 px-4 text-start">Seller</th>
                <th className="py-2.5 px-4 text-start">Category</th>
                <th className="py-2.5 px-4 text-end">Price</th>
                <th className="py-2.5 px-4 text-start">Status</th>
                <th className="py-2.5 px-4 text-end">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {listings.slice(0, 60).map((l) => {
                const isRemoved = l.moderationStatus === 'removed';
                return (
                  <tr key={l.id}>
                    <td className="py-2.5 px-4 font-medium text-[#101B35] dark:text-white max-w-[220px] truncate">
                      {l.title}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{l.sellerName}</td>
                    <td className="py-2.5 px-4 text-slate-500">{l.category}</td>
                    <td className="py-2.5 px-4 text-end font-mono-tabular">
                      {fmtMoney(l.unitPrice, l.currency)}
                    </td>
                    <td className="py-2.5 px-4">
                      <StatusBadge tone={isRemoved ? 'danger' : l.status === 'active' ? 'success' : 'neutral'}>
                        {isRemoved ? 'removed' : l.status}
                      </StatusBadge>
                    </td>
                    <td className="py-2.5 px-4 text-end">
                      <button
                        type="button"
                        onClick={() => void handleModerateListing(l.id, isRemoved ? 'active' : 'removed')}
                        className="min-h-[32px] px-2.5 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        {isRemoved ? 'Restore' : 'Remove'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
