import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bookmark,
  Flag,
  Mail,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  Share2,
  ShoppingCart,
  Store,
  X,
} from 'lucide-react';
import {
  buildSafeMailtoUrl,
  buildSafeTelUrl,
  buildSafeWhatsAppUrl,
  computeRecommendedListings,
  deriveListingAvailability,
  isSafeHttpUrl,
} from '../../../shared/marketplaceEngine';
import { getCountryFlagEmoji } from '../../../shared/messagingEngine';
import { formatCurrency } from '../../lib/format';
import type { MarketplaceListing, SupportedCurrency, VerifiedSellerBadge } from '../../types/domain';
import { SocialVideoPlayer } from '../social/SocialVideoPlayer';
import { ProductReviewsPanel } from './ProductReviewsPanel';
import { TrustBadge } from './TrustBadge';
import type { TrustReportTarget } from './TrustReportModal';

interface ListingDetailModalProps {
  listing: MarketplaceListing | null;
  allListings: MarketplaceListing[];
  isSaved: boolean;
  isOwn: boolean;
  fallbackCurrency: SupportedCurrency;
  sellerBadge?: VerifiedSellerBadge | null;
  currentUid?: string;
  currentUserName?: string;
  isAdmin?: boolean;
  onClose: () => void;
  onSelectListing: (listing: MarketplaceListing) => void;
  onToggleSave: (listing: MarketplaceListing) => void;
  onShare: (listing: MarketplaceListing) => void;
  onOrder: (listing: MarketplaceListing) => void;
  onContactSeller?: (listing: MarketplaceListing) => void;
  onOpenSeller: (businessId: string) => void;
  onReport: (listing: MarketplaceListing) => void;
  onReportTarget?: (target: TrustReportTarget) => void;
}

export function ListingDetailModal({
  listing,
  allListings,
  isSaved,
  isOwn,
  fallbackCurrency,
  sellerBadge,
  currentUid,
  currentUserName,
  isAdmin = false,
  onClose,
  onSelectListing,
  onToggleSave,
  onShare,
  onOrder,
  onContactSeller,
  onOpenSeller,
  onReport,
  onReportTarget,
}: ListingDetailModalProps) {
  const { t } = useTranslation();
  const [selectedMediaIdx, setSelectedMediaIdx] = useState(0);

  const recommended = useMemo(() => {
    if (!listing) return [];
    return computeRecommendedListings(allListings, {
      excludeId: listing.id,
      preferredCategory: listing.category,
      preferredCountry: listing.originCountry,
      limit: 4,
    });
  }, [allListings, listing]);

  if (!listing) return null;

  const photos = (listing.imageUrls || []).filter((u) => isSafeHttpUrl(u));
  const hasVideo = isSafeHttpUrl(listing.videoUrl);
  const currency = listing.currency || fallbackCurrency;
  const avail = deriveListingAvailability(listing);
  const locationText = [listing.city, listing.originCountry].filter(Boolean).join(', ');
  const waUrl = buildSafeWhatsAppUrl(
    listing.contactWhatsApp || listing.contactPhone,
    `Hello ${listing.sellerName}, I am interested in "${listing.title}" on NexoraMax Marketplace.`,
  );
  const telUrl = buildSafeTelUrl(listing.contactPhone);
  const mailUrl = buildSafeMailtoUrl(
    listing.contactEmail,
    `Inquiry: ${listing.title}`,
  );

  const showingVideo = hasVideo && selectedMediaIdx === photos.length;
  const activePhoto = photos[Math.min(selectedMediaIdx, Math.max(0, photos.length - 1))];

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-[#079B87] uppercase tracking-wide">
              {listing.category} · {listing.listingType}
            </div>
            <h2 className="text-base font-bold text-[#101B35] dark:text-white truncate">
              {listing.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close product details"
            className="w-10 h-10 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-6 flex-1">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Media Gallery */}
            <div className="space-y-2.5">
              <div className="aspect-[4/3] w-full rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                {showingVideo && listing.videoUrl ? (
                  <SocialVideoPlayer
                    src={listing.videoUrl}
                    posterUrl={listing.videoPosterUrl}
                    caption={listing.title}
                  />
                ) : activePhoto ? (
                  <img
                    src={activePhoto}
                    alt={listing.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 gap-2">
                    <Package className="w-10 h-10" />
                    <span className="text-xs">{t('uiLabels.noMediaAttached')}</span>
                  </div>
                )}
              </div>

              {(photos.length > 1 || (photos.length >= 1 && hasVideo)) && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {photos.map((url, idx) => (
                    <button
                      key={url}
                      type="button"
                      onClick={() => setSelectedMediaIdx(idx)}
                      className={`w-16 h-16 rounded-lg overflow-hidden border-2 shrink-0 ${
                        selectedMediaIdx === idx ? 'border-[#079B87]' : 'border-transparent'
                      }`}
                    >
                      <img src={url} alt="" className="w-full h-full object-cover" />
                    </button>
                  ))}
                  {hasVideo && (
                    <button
                      type="button"
                      onClick={() => setSelectedMediaIdx(photos.length)}
                      className={`w-16 h-16 rounded-lg bg-slate-900 text-white text-[10px] font-bold border-2 shrink-0 flex items-center justify-center ${
                        showingVideo ? 'border-[#079B87]' : 'border-transparent'
                      }`}
                    >
                      VIDEO
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Specs & Contact */}
            <div className="space-y-4">
              <div>
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="text-2xl font-bold text-[#101B35] dark:text-white font-mono-tabular">
                    {formatCurrency(listing.unitPrice, currency)}
                  </span>
                  <span className="text-sm text-slate-500 dark:text-slate-400">/ {listing.unit}</span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                  <span>
                    Availability: <strong className="capitalize">{avail.replace(/_/g, ' ')}</strong>
                  </span>
                  <span className="font-mono-tabular">
                    Available: <strong>{listing.availableQty} {listing.unit}</strong>
                  </span>
                  <span className="font-mono-tabular">
                    MOQ: <strong>{listing.minOrderQty}</strong>
                  </span>
                </div>
              </div>

              {listing.description && (
                <div className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {listing.description}
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSeller(listing.businessId);
                    }}
                    className="flex items-center gap-2 text-sm font-bold text-[#101B35] dark:text-white hover:text-[#079B87]"
                  >
                    <Store className="w-4 h-4 text-[#079B87]" />
                    <span>{listing.sellerName}</span>
                  </button>
                  {!isOwn && onReportTarget && (
                    <button
                      type="button"
                      onClick={() =>
                        onReportTarget({
                          targetType: 'seller',
                          targetId: listing.businessId,
                          targetOwnerId: listing.ownerId,
                          targetPreview: listing.sellerName,
                          defaultCategory: 'suspected_fraud',
                        })
                      }
                      className="text-[11px] font-semibold text-rose-600 hover:underline inline-flex items-center gap-1"
                    >
                      <Flag className="w-3 h-3" />
                      {t('trust.reportSellerShort', { defaultValue: 'Report seller' })}
                    </button>
                  )}
                </div>
                <TrustBadge
                  badge={sellerBadge}
                  showUnverified
                />
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {listing.originCountry ? `${getCountryFlagEmoji(listing.originCountry)} ` : ''}
                    {locationText || 'Global'}
                  </span>
                </div>

                {(!isOwn && onContactSeller && listing.ownerId) || waUrl || telUrl || mailUrl ? (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {!isOwn && onContactSeller && listing.ownerId && (
                      <button
                        type="button"
                        onClick={() => onContactSeller(listing)}
                        className="min-h-[40px] px-3.5 rounded-lg bg-[#101B35] hover:bg-[#19294d] dark:bg-[#079B87] dark:hover:bg-[#068271] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>{t('marketplace.contactViaConnectBtn', { defaultValue: 'Message on NEXORA CONNECT' })}</span>
                      </button>
                    )}
                    {waUrl && (
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[40px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                      </a>
                    )}
                    {telUrl && (
                      <a
                        href={telUrl}
                        className="min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Phone className="w-3.5 h-3.5" /> Call
                      </a>
                    )}
                    {mailUrl && (
                      <a
                        href={mailUrl}
                        className="min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Mail className="w-3.5 h-3.5" /> Email
                      </a>
                    )}
                  </div>
                ) : null}

                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
                  {t('marketplace.tradeDisclaimer', {
                    defaultValue:
                      'Prices and stock are provided directly by the seller. Payment settlement and cross-border shipping are coordinated between buyer and seller unless an external provider is configured.',
                  })}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!isOwn && (
                  <button
                    type="button"
                    onClick={() => onOrder(listing)}
                    className="flex-1 min-h-[44px] px-4 rounded-lg bg-[#079B87] hover:bg-[#068271] text-white text-xs font-bold inline-flex items-center justify-center gap-2"
                  >
                    <ShoppingCart className="w-4 h-4" /> Place Bulk Order
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onToggleSave(listing)}
                  className={`min-h-[44px] px-3.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 ${
                    isSaved
                      ? 'border-[#079B87] text-[#079B87] bg-[#079B87]/10'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <Bookmark className={`w-4 h-4 ${isSaved ? 'fill-current' : ''}`} />
                  {isSaved ? 'Saved' : 'Save'}
                </button>
                <button
                  type="button"
                  onClick={() => onShare(listing)}
                  className="min-h-[44px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                >
                  <Share2 className="w-4 h-4" /> Share
                </button>
                {!isOwn && (
                  <button
                    type="button"
                    onClick={() => onReport(listing)}
                    aria-label="Report listing"
                    className="min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-rose-600 inline-flex items-center gap-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    <Flag className="w-4 h-4" /> Report
                  </button>
                )}
              </div>
            </div>
          </div>

          <ProductReviewsPanel
            listing={listing}
            currentUid={currentUid}
            currentUserName={currentUserName}
            isAdmin={isAdmin}
            onReportReview={(target) => {
              if (onReportTarget) onReportTarget(target);
              else onReport(listing);
            }}
          />

          {recommended.length > 0 && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
                Related Products
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {recommended.map((rec) => {
                  const thumb =
                    (isSafeHttpUrl(rec.thumbnailUrl) && rec.thumbnailUrl) ||
                    (rec.imageUrls || []).find((u) => isSafeHttpUrl(u)) ||
                    '';
                  return (
                    <button
                      key={rec.id}
                      type="button"
                      onClick={() => {
                        setSelectedMediaIdx(0);
                        onSelectListing(rec);
                      }}
                      className="text-left rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden hover:border-[#079B87]/60 transition-colors"
                    >
                      <div className="aspect-[4/3] bg-slate-100 dark:bg-slate-800">
                        {thumb ? (
                          <img src={thumb} alt={rec.title} loading="lazy" className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-400">
                            <Package className="w-6 h-6" />
                          </div>
                        )}
                      </div>
                      <div className="p-2">
                        <div className="text-xs font-semibold text-[#101B35] dark:text-slate-100 truncate">
                          {rec.title}
                        </div>
                        <div className="text-[11px] font-bold text-[#079B87] font-mono-tabular">
                          {formatCurrency(rec.unitPrice, rec.currency || fallbackCurrency)}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
