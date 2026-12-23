import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Edit2,
  Eye,
  Film,
  Image as ImageIcon,
  MessageSquare,
  Package,
  PauseCircle,
  PlayCircle,
  Plus,
  ShoppingBag,
  Store,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  deleteSocialPost,
  fetchMySocialInquiries,
  fetchSocialPostsFeed,
  updateSocialInquiryStatus,
} from '../../services/nexoraSocialService';
import { formatCurrency } from '../../lib/format';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import {
  deriveListingAvailability,
  isSafeHttpUrl,
} from '../../../shared/marketplaceEngine';
import type {
  MarketplaceListing,
  MarketplaceOrder,
  SocialInquiry,
  SocialInquiryStatus,
  SocialPost,
} from '../../types/domain';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { SellerVerificationPanel } from './SellerVerificationPanel';

interface SellerDashboardPanelProps {
  listings: MarketplaceListing[];
  orders: MarketplaceOrder[];
  onCreateListing: () => void;
  onEditListing: (listing: MarketplaceListing) => void;
  onToggleListingStatus: (listing: MarketplaceListing) => void;
  onDeleteListing: (listing: MarketplaceListing) => void;
  onCreateAd: (initialType: 'photo' | 'video') => void;
  onOpenOrdersTab: () => void;
  onOpenBusinessProfile: () => void;
}

export function SellerDashboardPanel({
  listings,
  orders,
  onCreateListing,
  onEditListing,
  onToggleListingStatus,
  onDeleteListing,
  onCreateAd,
  onOpenOrdersTab,
  onOpenBusinessProfile,
}: SellerDashboardPanelProps) {
  const { t } = useTranslation();
  const { user, activeBusiness, fmtNum, fmtDate } = useAuth();

  const [myAds, setMyAds] = useState<SocialPost[]>([]);
  const [incomingInquiries, setIncomingInquiries] = useState<SocialInquiry[]>([]);
  const [sentInquiries, setSentInquiries] = useState<SocialInquiry[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [deleteAdTarget, setDeleteAdTarget] = useState<SocialPost | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const myListings = useMemo(
    () =>
      listings.filter(
        (l) =>
          user &&
          (l.ownerId === user.uid ||
            (activeBusiness && l.businessId === activeBusiness.id)),
      ),
    [listings, user, activeBusiness],
  );

  const loadSellerData = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const [feedPosts, inq] = await Promise.all([
        fetchSocialPostsFeed({ uid: user.uid, limitCount: 100 }),
        fetchMySocialInquiries(user.uid),
      ]);
      setMyAds(
        feedPosts.filter(
          (p) =>
            p.ownerId === user.uid ||
            (activeBusiness && p.businessId === activeBusiness.id),
        ),
      );
      setIncomingInquiries(inq.incoming);
      setSentInquiries(inq.outgoing);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user, activeBusiness]);

  useEffect(() => {
    void loadSellerData();
  }, [loadSellerData]);

  const totalViews = useMemo(
    () => myAds.reduce((sum, p) => sum + (Number.isFinite(p.viewsCount) ? p.viewsCount : 0), 0),
    [myAds],
  );

  const pendingOrdersCount = useMemo(
    () => orders.filter((o) => o.orderStatus === 'pending').length,
    [orders],
  );

  const newInquiriesCount = useMemo(
    () => incomingInquiries.filter((q) => q.status === 'pending').length,
    [incomingInquiries],
  );

  const handleInquiryStatus = async (inquiry: SocialInquiry, nextStatus: SocialInquiryStatus) => {
    setBusyId(inquiry.id);
    setErrorMsg('');
    try {
      await updateSocialInquiryStatus(inquiry.id, nextStatus);
      setIncomingInquiries((prev) =>
        prev.map((item) => (item.id === inquiry.id ? { ...item, status: nextStatus } : item)),
      );
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteAd = async () => {
    if (!deleteAdTarget) return;
    setBusyId(deleteAdTarget.id);
    setErrorMsg('');
    try {
      await deleteSocialPost(deleteAdTarget.id);
      setMyAds((prev) => prev.filter((p) => p.id !== deleteAdTarget.id));
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setBusyId(null);
      setDeleteAdTarget(null);
    }
  };

  if (!user) return null;

  return (
    <div className="space-y-6">
      {/* Header actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-bold text-[#101B35] dark:text-white">
            {t('marketplace.sellerDashboardTitle')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            {t('marketplace.sellerDashboardSubtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenBusinessProfile}
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#101B35] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Store className="w-4 h-4 text-[#079B87]" />
            {t('marketplace.editBusinessProfile')}
          </button>
          <button
            type="button"
            onClick={() => onCreateAd('photo')}
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#101B35] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {t('marketplace.newAdBtn')}
          </button>
          <button
            type="button"
            onClick={onCreateListing}
            className="inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-[#101B35] dark:bg-[#079B87] text-white text-xs font-semibold hover:opacity-90 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {t('marketplace.addListing')}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Real-data Seller KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('marketplace.myAdsLabel')}</div>
          <div className="mt-1 text-2xl font-display font-bold text-[#101B35] dark:text-white tabular-nums">
            {fmtNum(myAds.length)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('marketplace.myProductsLabel')}</div>
          <div className="mt-1 text-2xl font-display font-bold text-[#101B35] dark:text-white tabular-nums">
            {fmtNum(myListings.length)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('marketplace.productViewsLabel')}</div>
          <div className="mt-1 text-2xl font-display font-bold text-[#101B35] dark:text-white tabular-nums">
            {fmtNum(totalViews)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('marketplace.inquiriesLabel')}</div>
          <div className="mt-1 text-2xl font-display font-bold text-[#101B35] dark:text-white tabular-nums">
            {fmtNum(incomingInquiries.length)}
          </div>
          {newInquiriesCount > 0 && (
            <div className="text-[11px] text-[#079B87] font-semibold mt-0.5 tabular-nums">
              {fmtNum(newInquiriesCount)} {t('marketplace.newLabel')}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onOpenOrdersTab}
          className="text-start bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#079B87]/60 rounded-xl p-4 transition-colors"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">{t('marketplace.ordersTab')}</div>
          <div className="mt-1 text-2xl font-display font-bold text-[#101B35] dark:text-white tabular-nums">
            {fmtNum(orders.length)}
          </div>
          {pendingOrdersCount > 0 && (
            <div className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold mt-0.5 tabular-nums">
              {fmtNum(pendingOrdersCount)} {t('marketplace.pendingLabel')}
            </div>
          )}
        </button>
      </div>

      <SellerVerificationPanel />

      {/* My Products & Availability */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#101B35] dark:text-white flex items-center gap-2">
            <Package className="w-4 h-4 text-[#079B87]" />
            {t('marketplace.myProductsLabel')} ({fmtNum(myListings.length)})
          </h3>
          <button
            type="button"
            onClick={onCreateListing}
            className="text-xs font-semibold text-[#079B87] hover:underline whitespace-nowrap"
          >
            + {t('marketplace.addListing')}
          </button>
        </div>
        {myListings.length === 0 ? (
          <div className="p-6 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            {t('marketplace.emptyMyProducts')}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {myListings.map((item) => {
              const thumb =
                (isSafeHttpUrl(item.thumbnailUrl) && item.thumbnailUrl) ||
                (item.imageUrls || []).find((u) => isSafeHttpUrl(u)) ||
                (isSafeHttpUrl(item.videoPosterUrl) && item.videoPosterUrl) ||
                '';
              const avail = deriveListingAvailability(item);
              return (
                <div
                  key={item.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-12 rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Package className="w-5 h-5 text-slate-400" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#101B35] dark:text-white truncate">
                        {item.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {formatCurrency(item.unitPrice, item.currency || activeBusiness?.currency || 'USD')}
                        <span aria-hidden="true"> · </span>
                        {t('marketplace.qtyLabel')}: {fmtNum(item.availableQty)}
                        <span aria-hidden="true"> · </span>
                        {item.status} · {avail.replace(/_/g, ' ')}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onEditListing(item)}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                    >
                      <Edit2 className="w-3.5 h-3.5" /> {t('common.edit')}
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleListingStatus(item)}
                      aria-label={item.status === 'active' ? 'Pause listing' : 'Activate listing'}
                      className="w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center"
                    >
                      {item.status === 'active' ? (
                        <PauseCircle className="w-4 h-4" />
                      ) : (
                        <PlayCircle className="w-4 h-4 text-emerald-600" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteListing(item)}
                      aria-label={t('common.delete')}
                      className="w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* My Advertisements */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#101B35] dark:text-white flex items-center gap-2">
            <Film className="w-4 h-4 text-[#079B87]" />
            {t('marketplace.myAdsLabel')} ({fmtNum(myAds.length)})
          </h3>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onCreateAd('photo')}
              className="text-xs font-semibold text-[#079B87] hover:underline whitespace-nowrap"
            >
              + {t('marketplace.photoAdBtn')}
            </button>
            <button
              type="button"
              onClick={() => onCreateAd('video')}
              className="text-xs font-semibold text-[#079B87] hover:underline whitespace-nowrap"
            >
              + {t('marketplace.videoAdBtn')}
            </button>
          </div>
        </div>
        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500">{t('common.loading')}</div>
        ) : myAds.length === 0 ? (
          <div className="p-6 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            {t('marketplace.emptyMyAds')}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {myAds.map((ad) => {
              const thumb =
                (isSafeHttpUrl(ad.posterUrl) && ad.posterUrl) ||
                (ad.mediaUrls || []).find((u) => isSafeHttpUrl(u)) ||
                (ad.type !== 'video' && isSafeHttpUrl(ad.mediaUrl) ? ad.mediaUrl : '') ||
                '';
              return (
                <div
                  key={ad.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-12 rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={ad.caption}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : ad.type === 'video' ? (
                        <Film className="w-5 h-5 text-slate-400" />
                      ) : (
                        <ImageIcon className="w-5 h-5 text-slate-400" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#101B35] dark:text-white truncate">
                        {ad.caption || ad.businessName}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums flex items-center gap-1.5 flex-wrap">
                        <span>{ad.type}</span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Eye className="w-3 h-3" /> {fmtNum(ad.viewsCount || 0)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{fmtNum(ad.likesCount || 0)} likes</span>
                        <span aria-hidden="true">·</span>
                        <span>{fmtNum(ad.commentsCount || 0)} comments</span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === ad.id}
                    onClick={() => setDeleteAdTarget(ad)}
                    aria-label={t('common.delete')}
                    className="w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center shrink-0 disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Customer Inquiries */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-bold text-[#101B35] dark:text-white flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-[#079B87]" />
            {t('marketplace.inquiriesLabel')} ({fmtNum(incomingInquiries.length)})
          </h3>
        </div>
        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500">{t('common.loading')}</div>
        ) : incomingInquiries.length === 0 && sentInquiries.length === 0 ? (
          <div className="p-6 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            {t('marketplace.emptyInquiries')}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {incomingInquiries.map((inq) => (
              <div
                key={inq.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                    <span className="font-semibold text-[#101B35] dark:text-white">{inq.senderName}</span>
                    {inq.productName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{inq.productName}</span>
                      </>
                    )}
                    {inq.requestedQty ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{t('marketplace.qtyLabel')} {fmtNum(inq.requestedQty)}</span>
                      </>
                    ) : null}
                    {inq.senderLocation && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{inq.senderLocation}</span>
                      </>
                    )}
                  </div>
                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    {inq.message}
                  </p>
                </div>
                <select
                  value={inq.status}
                  disabled={busyId === inq.id}
                  onChange={(e) =>
                    void handleInquiryStatus(inq, e.target.value as SocialInquiryStatus)
                  }
                  className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium shrink-0 disabled:opacity-50"
                >
                  <option value="pending">{t('marketplace.inquiryStatusNew')}</option>
                  <option value="replied">{t('marketplace.inquiryStatusReplied')}</option>
                  <option value="closed">{t('marketplace.inquiryStatusClosed')}</option>
                </select>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Recent Orders Snapshot */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#101B35] dark:text-white flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[#079B87]" />
            {t('marketplace.ordersTab')} ({fmtNum(orders.length)})
          </h3>
          <button
            type="button"
            onClick={onOpenOrdersTab}
            className="text-xs font-semibold text-[#079B87] hover:underline"
          >
            {t('common.viewAll')}
          </button>
        </div>
        {orders.length === 0 ? (
          <div className="p-6 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            {t('common.noData')}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {orders.slice(0, 6).map((ord) => (
              <div
                key={ord.id}
                className="px-5 py-3 flex items-center justify-between gap-3 text-sm"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[#101B35] dark:text-white truncate">
                    {ord.productTitle}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {ord.orderNumber} · {ord.buyerName} · {fmtDate(ord.orderDate)}
                  </div>
                </div>
                <div className="text-end shrink-0 font-mono tabular-nums">
                  <div className="font-semibold text-[#101B35] dark:text-white">
                    {formatCurrency(ord.totalAmount, ord.currency || activeBusiness?.currency || 'USD')}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {ord.orderStatus} · {ord.paymentStatus}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(deleteAdTarget)}
        title={t('common.delete')}
        description={t('marketplace.deleteAdConfirm')}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onCancel={() => setDeleteAdTarget(null)}
        onConfirm={() => void handleDeleteAd()}
      />
    </div>
  );
}
