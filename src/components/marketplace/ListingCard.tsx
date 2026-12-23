import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bookmark,
  Edit2,
  Film,
  Flag,
  MapPin,
  MessageCircle,
  Package,
  PauseCircle,
  PlayCircle,
  Share2,
  ShoppingCart,
  Star,
  Store,
  Trash2,
} from 'lucide-react';
import {
  deriveListingAvailability,
  isSafeHttpUrl,
} from '../../../shared/marketplaceEngine';
import { getCountryFlagEmoji } from '../../../shared/messagingEngine';
import { formatCurrency } from '../../lib/format';
import { MoneyText } from '../ui/MoneyText';
import type { MarketplaceListing, SupportedCurrency, VerifiedSellerBadge } from '../../types/domain';
import { TrustBadge } from './TrustBadge';

interface ListingCardProps {
  listing: MarketplaceListing;
  isOwn: boolean;
  isSaved: boolean;
  fallbackCurrency: SupportedCurrency;
  sellerBadge?: VerifiedSellerBadge | null;
  onView: (listing: MarketplaceListing) => void;
  onToggleSave: (listing: MarketplaceListing) => void;
  onShare: (listing: MarketplaceListing) => void;
  onOrder: (listing: MarketplaceListing) => void;
  onOpenSeller: (businessId: string) => void;
  onContactSeller?: (listing: MarketplaceListing) => void;
  onEdit?: (listing: MarketplaceListing) => void;
  onToggleStatus?: (listing: MarketplaceListing) => void;
  onDelete?: (listing: MarketplaceListing) => void;
  onReport?: (listing: MarketplaceListing) => void;
}

const AVAILABILITY_TONE: Record<ReturnType<typeof deriveListingAvailability>, string> = {
  in_stock: 'text-emerald-700 dark:text-emerald-400',
  low_stock: 'text-amber-700 dark:text-amber-400',
  made_to_order: 'text-sky-700 dark:text-sky-400',
  out_of_stock: 'text-rose-700 dark:text-rose-400',
};

export function ListingCard({
  listing,
  isOwn,
  isSaved,
  fallbackCurrency,
  sellerBadge,
  onView,
  onToggleSave,
  onShare,
  onOrder,
  onOpenSeller,
  onContactSeller,
  onEdit,
  onToggleStatus,
  onDelete,
  onReport,
}: ListingCardProps) {
  const { t } = useTranslation();
  const [imgFailed, setImgFailed] = useState(false);
  const previewImg = !imgFailed
    ? ((isSafeHttpUrl(listing.thumbnailUrl) && listing.thumbnailUrl) ||
        (listing.imageUrls || []).find((u) => isSafeHttpUrl(u)) ||
        (isSafeHttpUrl(listing.videoPosterUrl) && listing.videoPosterUrl) ||
        '')
    : '';
  const hasVideo = isSafeHttpUrl(listing.videoUrl);
  const avail = deriveListingAvailability(listing);
  const availTone = AVAILABILITY_TONE[avail];
  const availText =
    avail === 'in_stock'
      ? t('marketCard.inStock')
      : avail === 'low_stock'
        ? t('marketCard.lowStock')
        : avail === 'made_to_order'
          ? t('marketCard.madeToOrder')
          : t('marketCard.outOfStock');
  const currency = listing.currency || fallbackCurrency;
  const locationText = [listing.city, listing.originCountry].filter(Boolean).join(', ');
  const ratingCount = listing.reviewCount || 0;
  const avgRating = listing.avgRating || 0;

  return (
    <article className="group bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col hover:border-[#079B87]/50 transition-colors">
      {/* 4:3 Media Frame */}
      <button
        type="button"
        onClick={() => onView(listing)}
        className="relative aspect-[4/3] w-full bg-slate-100 dark:bg-slate-800 overflow-hidden text-start"
      >
        {previewImg ? (
          <img
            src={previewImg}
            alt={listing.title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 dark:text-slate-500 gap-1.5">
            {hasVideo ? <Film className="w-8 h-8" /> : <Package className="w-8 h-8" />}
            <span className="text-[11px] font-medium">
              {hasVideo ? t('marketCard.productVideo') : listing.category}
            </span>
          </div>
        )}

        {hasVideo && (
          <span className="absolute bottom-2 start-2 px-2 py-0.5 rounded bg-slate-950/75 text-white text-[10px] font-semibold inline-flex items-center gap-1">
            <Film className="w-3 h-3" /> {t('marketCard.video')}
          </span>
        )}
        {(listing.imageUrls?.length || 0) > 1 && (
          <span className="absolute bottom-2 end-2 px-2 py-0.5 rounded bg-slate-950/75 text-white text-[10px] font-semibold font-mono-tabular">
            {t('marketCard.photosCount', { count: listing.imageUrls?.length || 0 })}
          </span>
        )}
      </button>

      {/* Content */}
      <div className="p-3.5 flex flex-col flex-1 gap-2 min-w-0">
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 min-w-0">
          <span className="truncate font-medium">{listing.category}</span>
          <span className={`font-semibold shrink-0 ${availTone}`}>{availText}</span>
        </div>

        <button
          type="button"
          onClick={() => onView(listing)}
          className="text-start text-sm font-bold text-[#101B35] dark:text-white line-clamp-2 leading-snug hover:text-[#079B87] transition-colors"
        >
          {listing.title}
        </button>

        {/* Price baseline */}
        <div className="flex items-baseline gap-1.5 flex-wrap min-w-0">
          <MoneyText
            value={formatCurrency(listing.unitPrice, currency)}
            size="card"
            className="text-[#101B35] dark:text-white inline-block"
          />
          <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">/ {listing.unit}</span>
        </div>

        {/* Seller & Location */}
        <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-400">
          <button
            type="button"
            onClick={() => onOpenSeller(listing.businessId)}
            className="flex items-center gap-1.5 hover:text-[#079B87] transition-colors max-w-full min-h-[28px]"
          >
            <Store className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate font-medium">{listing.sellerName}</span>
            {ratingCount > 0 && (
              <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400 shrink-0 font-mono-tabular">
                <Star className="w-3 h-3 fill-current" />
                {avgRating.toFixed(1)}
              </span>
            )}
          </button>
          {sellerBadge && <TrustBadge badge={sellerBadge} compact />}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <span className="flex items-center gap-1 min-w-0 truncate">
              <MapPin className="w-3 h-3 shrink-0" />
              <span className="truncate">
                {listing.originCountry ? `${getCountryFlagEmoji(listing.originCountry)} ` : ''}
                {locationText || t('marketCard.global')}
              </span>
            </span>
            <span className="shrink-0 font-mono-tabular">
              {t('marketCard.qty', { count: listing.availableQty })}
            </span>
          </div>
        </div>

        {/* Primary & Secondary Actions (44px tap targets) */}
        <div className="mt-auto pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
          {!isOwn ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onOrder(listing)}
                className="flex-1 min-h-[44px] px-3 rounded-lg bg-[#101B35] dark:bg-[#079B87] text-white text-xs font-semibold hover:opacity-90 inline-flex items-center justify-center gap-1.5"
              >
                <ShoppingCart className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t('marketCard.order')}</span>
              </button>
              {onContactSeller && (
                <button
                  type="button"
                  onClick={() => onContactSeller(listing)}
                  aria-label={t('marketCard.contactSellerAria')}
                  className="min-h-[44px] min-w-[44px] px-2.5 rounded-lg border border-[#079B87]/40 bg-[#079B87]/10 text-[#079B87] dark:text-teal-300 text-xs font-semibold hover:bg-[#079B87]/20 inline-flex items-center justify-center gap-1 shrink-0 transition-colors"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1">
              {onEdit && (
                <button
                  type="button"
                  onClick={() => onEdit(listing)}
                  aria-label={t('marketCard.editListingAria')}
                  className="flex-1 min-h-[44px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1"
                >
                  <Edit2 className="w-3.5 h-3.5" /> {t('marketCard.edit')}
                </button>
              )}
              {onToggleStatus && (
                <button
                  type="button"
                  onClick={() => onToggleStatus(listing)}
                  aria-label={
                    listing.status === 'active'
                      ? t('marketCard.pauseListingAria')
                      : t('marketCard.activateListingAria')
                  }
                  className="min-w-[44px] min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center shrink-0"
                >
                  {listing.status === 'active' ? (
                    <PauseCircle className="w-4 h-4" />
                  ) : (
                    <PlayCircle className="w-4 h-4 text-emerald-600" />
                  )}
                </button>
              )}
              {onDelete && (
                <button
                  type="button"
                  onClick={() => onDelete(listing)}
                  aria-label={t('marketCard.deleteListingAria')}
                  className="min-w-[44px] min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => onToggleSave(listing)}
              aria-label={
                isSaved ? t('marketCard.removeSavedAria') : t('marketCard.saveListingAria')
              }
              className={`min-w-[44px] min-h-[44px] rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                isSaved
                  ? 'border-[#079B87] bg-[#079B87]/10 text-[#079B87]'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-[#101B35] dark:hover:text-white'
              }`}
            >
              <Bookmark className={`w-4 h-4 ${isSaved ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => onShare(listing)}
              aria-label={t('marketCard.shareListingAria')}
              className="min-w-[44px] min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-[#101B35] dark:hover:text-white flex items-center justify-center shrink-0"
            >
              <Share2 className="w-4 h-4" />
            </button>
            {!isOwn && onReport && (
              <button
                type="button"
                onClick={() => onReport(listing)}
                aria-label={t('marketCard.reportListingAria')}
                className="min-w-[44px] min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-600 flex items-center justify-center shrink-0"
              >
                <Flag className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
