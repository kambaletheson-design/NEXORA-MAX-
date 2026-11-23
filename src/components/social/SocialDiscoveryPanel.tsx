import { useTranslation } from 'react-i18next';
import {
  BadgeCheck,
  Building2,
  Flame,
  Inbox,
  MapPin,
  Package,
  Send,
  ShieldBan,
  TrendingUp,
} from 'lucide-react';
import {
  formatMoneyCompact,
  isSafeHttpUrl,
  type TrendingProductEntry,
} from '../../../shared/nexoraSocialEngine';
import type {
  SocialBlock,
  SocialBusinessProfile,
  SocialInquiry,
  SocialInquiryStatus,
} from '../../types/domain';

interface SocialDiscoveryPanelProps {
  trendingProducts: TrendingProductEntry[];
  businesses: SocialBusinessProfile[];
  blockedRecords: SocialBlock[];
  onOpenBusiness: (businessId: string) => void;
  onSelectTrendingProduct: (entry: TrendingProductEntry) => void;
  onUnblockOwner: (blockedOwnerUid: string) => void;
}

export function SocialDiscoveryPanel({
  trendingProducts,
  businesses,
  blockedRecords,
  onOpenBusiness,
  onSelectTrendingProduct,
  onUnblockOwner,
}: SocialDiscoveryPanelProps) {
  const { t } = useTranslation();

  return (
    <div className="space-y-4">
      {/* Trending Products ranked strictly by real engagement */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
            <h2 className="text-sm font-display font-bold text-slate-900 dark:text-slate-100">
              {t('social.tabs.trending')}
            </h2>
          </div>
          <span className="text-[11px] font-mono-tabular text-slate-400">
            {trendingProducts.length}
          </span>
        </div>

        {trendingProducts.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
            Trending products appear automatically as buyers like, save, and share public listings.
          </p>
        ) : (
          <div className="space-y-2.5">
            {trendingProducts.map((item) => (
              <button
                key={`${item.postId}_${item.product.id}`}
                type="button"
                onClick={() => onSelectTrendingProduct(item)}
                className="w-full p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-teal-500/60 bg-slate-50/70 dark:bg-slate-800/40 flex items-center gap-3 text-start transition-colors"
              >
                <div className="w-12 h-12 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
                  {isSafeHttpUrl(item.product.imageUrl) ? (
                    <img
                      src={item.product.imageUrl!}
                      alt={item.product.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Package className="w-4 h-4 text-slate-400" />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {item.product.name}
                  </div>
                  <div className="text-xs font-bold font-mono-tabular text-teal-700 dark:text-teal-400">
                    {formatMoneyCompact(item.product.price, item.product.currency)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1">
                    <span className="truncate">{item.businessName}</span>
                    {item.businessVerified && (
                      <BadgeCheck className="w-3 h-3 text-teal-600 shrink-0" />
                    )}
                    <span>· {item.likesCount} likes</span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Active Business Storefronts */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
            <h2 className="text-sm font-display font-bold text-slate-900 dark:text-slate-100">
              Featured Merchants
            </h2>
          </div>
          <span className="text-[11px] font-mono-tabular text-slate-400">
            {businesses.length}
          </span>
        </div>

        {businesses.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
            Set up your Business Profile to feature your storefront here.
          </p>
        ) : (
          <div className="space-y-2">
            {businesses.slice(0, 8).map((biz) => (
              <button
                key={biz.businessId}
                type="button"
                onClick={() => onOpenBusiness(biz.businessId)}
                className="w-full p-2.5 rounded-xl border border-slate-200/70 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 flex items-center gap-3 text-start transition-colors"
              >
                <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
                  {isSafeHttpUrl(biz.logoUrl) ? (
                    <img
                      src={biz.logoUrl!}
                      alt={biz.businessName}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Building2 className="w-4 h-4 text-slate-400" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {biz.businessName}
                    </span>
                    {biz.verified && <BadgeCheck className="w-3.5 h-3.5 text-teal-600 shrink-0" />}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1">
                    <MapPin className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      {biz.category} · {biz.location}
                    </span>
                  </div>
                </div>
                <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">
                  {biz.followerCount || 0}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Blocked Businesses Manager */}
      {blockedRecords.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <ShieldBan className="w-4 h-4 text-rose-600" />
            <span>{t('social.moderation.blockedListTitle')}</span>
          </div>
          <div className="space-y-1.5">
            {blockedRecords.map((b) => (
              <div
                key={b.id}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-xs"
              >
                <span className="truncate font-medium">{b.blockedBusinessName}</span>
                <button
                  type="button"
                  onClick={() => onUnblockOwner(b.blockedOwnerUid)}
                  className="text-teal-700 dark:text-teal-400 font-semibold hover:underline shrink-0"
                >
                  {t('social.moderation.unblockBtn')}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

interface SocialInquiriesPanelProps {
  incoming: SocialInquiry[];
  outgoing: SocialInquiry[];
  onUpdateStatus: (inquiryId: string, status: SocialInquiryStatus) => void;
  formatDateTime: (val: unknown) => string;
}

export function SocialInquiriesPanel({
  incoming,
  outgoing,
  onUpdateStatus,
  formatDateTime,
}: SocialInquiriesPanelProps) {
  const { t } = useTranslation();

  return (
    <div className="space-y-4">
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Inbox className="w-4 h-4 text-teal-600" />
            <h2 className="text-sm font-display font-bold">
              {t('social.inquiriesPanel.incomingTitle')}
            </h2>
          </div>
          <span className="text-xs font-mono-tabular text-slate-400">{incoming.length}</span>
        </div>

        {incoming.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">
            {t('social.inquiriesPanel.empty')}
          </p>
        ) : (
          <div className="space-y-2.5">
            {incoming.map((inq) => (
              <div
                key={inq.id}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {inq.productName} · Qty {inq.requestedQty}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      From {inq.senderName}
                      {inq.senderLocation ? ` (${inq.senderLocation})` : ''} ·{' '}
                      <span className="font-mono-tabular">{formatDateTime(inq.createdAt)}</span>
                    </div>
                  </div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-400 shrink-0">
                    {inq.status}
                  </span>
                </div>

                <p className="text-xs text-slate-700 dark:text-slate-200">{inq.message}</p>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {inq.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() => onUpdateStatus(inq.id, 'replied')}
                      className="px-3 min-h-[34px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-[11px] font-semibold"
                    >
                      {t('social.inquiriesPanel.markReplied')}
                    </button>
                  )}
                  {inq.status !== 'closed' && (
                    <button
                      type="button"
                      onClick={() => onUpdateStatus(inq.id, 'closed')}
                      className="px-3 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold"
                    >
                      {t('social.inquiriesPanel.markClosed')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Send className="w-4 h-4 text-slate-500" />
            <h2 className="text-sm font-display font-bold">
              {t('social.inquiriesPanel.outgoingTitle')}
            </h2>
          </div>
          <span className="text-xs font-mono-tabular text-slate-400">{outgoing.length}</span>
        </div>

        {outgoing.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">
            {t('social.inquiriesPanel.empty')}
          </p>
        ) : (
          <div className="space-y-2.5">
            {outgoing.map((inq) => (
              <div
                key={inq.id}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    To {inq.businessName} · {inq.productName}
                  </span>
                  <span className="text-[11px] font-semibold uppercase text-slate-500">
                    {inq.status}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">{inq.message}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
