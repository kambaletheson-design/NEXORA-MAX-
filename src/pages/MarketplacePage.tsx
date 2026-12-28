import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, Bookmark, Film, Globe, LayoutDashboard, MapPin, Plus, Search, Send, ShoppingBag, Sparkles, Store, Trash2, Users, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  createMarketplaceListing,
  createMarketplaceOrder,
  deleteMarketplaceListing,
  deleteMarketplaceOrder,
  toggleListingStatus,
  updateMarketplaceOrder,
} from '../services/firestoreService';
import { generateEntityId, roundCurrency } from '../lib/format';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import { getModuleTheme } from '../lib/moduleTheme';
import { ModuleHeader, ModuleStatCard, StatusBadge } from '../components/ui/ModuleChrome';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { HeaderLanguageToggle } from '../components/layout/HeaderLanguageToggle';
import { MutationFeedbackBanner, useMutationStatus } from '../components/offline/MutationFeedbackBanner';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import { MAX_FINANCIAL_AMOUNT } from '../../shared/inventoryHelpers';
import {
  GLOBAL_COUNTRIES,
  type MarketplaceListing,
  type MarketplaceOrder,
  type SocialPostType,
} from '../types/domain';
import {
  MarketplaceSocialFeed,
  type MarketplaceSocialMode,
} from '../components/marketplace/MarketplaceSocialFeed';
import { ListingCard } from '../components/marketplace/ListingCard';
import { ListingFormModal } from '../components/marketplace/ListingFormModal';
import { ListingDetailModal } from '../components/marketplace/ListingDetailModal';
import { SellerDashboardPanel } from '../components/marketplace/SellerDashboardPanel';
import { SocialBusinessProfileModal } from '../components/social/SocialBusinessProfileModal';
import {
  WhatsAppDispatchModal,
  type WhatsAppDispatchModalConfig,
} from '../components/whatsapp/WhatsAppDispatchModal';
import type {
  MarketplaceWishlistItem,
  SocialBusinessProfile,
  SocialPost,
  SupportedCurrency,
  VerifiedSellerBadge,
} from '../types/domain';
import { TrustReportModal, type TrustReportTarget } from '../components/marketplace/TrustReportModal';
import {
  addToWishlist,
  fetchUserWishlist,
  fetchVerifiedSellerBadgesMap,
  removeFromWishlist,
} from '../services/marketplaceTrustService';
import {
  computeRecommendedListings,
  DEFAULT_MARKETPLACE_CATEGORIES,
  filterAndSortListings,
  type CategoryLike,
  type MarketplaceSortOption,
} from '../../shared/marketplaceEngine';
import {
  AGRI_SELLER_ROLE_TYPES,
  EAST_AFRICA_MARKETS,
} from '../../shared/agriLivestockEngine';
import {
  buildNexoraConnectUrl,
  getCountryFlagEmoji,
} from '../../shared/messagingEngine';
import { fetchActiveMarketplaceCategories } from '../services/marketplaceService';
import {
  fetchSocialBusinessProfile,
  fetchSocialPostsFeed,
  fetchUserSocialEngagement,
  toggleSocialFollow,
} from '../services/nexoraSocialService';

const MARKETPLACE_PAGE_SIZE = 20;
const LISTINGS_BATCH_SIZE = 12;

const orderSchema = z.object({
  listingId: z.string().min(1),
  buyerName: z.string().trim().min(1).max(120),
  quantity: z.number().positive().max(MAX_FINANCIAL_AMOUNT),
  orderDate: z.string().min(8).max(32),
});

export function MarketplacePage({ standalone = false }: { standalone?: boolean }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    activeBusiness,
    marketplaceListings,
    marketplaceOrders,
    customers,
    workspaceDataLoading,
    fmtMoney,
    fmtNum,
    fmtDate,
    todayBizDate,
    pendingRecordIds,
    language,
    changeLanguage,
    isAdmin,
  } = useAuth();

  type MarketplaceTab = 'feed' | 'videos' | 'listings' | 'orders' | 'seller' | 'sellers' | 'buyers' | 'saved';
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const isValidTab = (v: string | null): v is MarketplaceTab =>
    v === 'feed' ||
    v === 'videos' ||
    v === 'listings' ||
    v === 'orders' ||
    v === 'seller' ||
    v === 'sellers' ||
    v === 'buyers' ||
    v === 'saved';
  const [tab, setTab] = useState<MarketplaceTab>(isValidTab(initialTab) ? initialTab : 'feed');
  const [socialCounts, setSocialCounts] = useState({ posts: 0, videos: 0, sellers: 0, saved: 0 });
  const openSocialComposerRef = useRef<((initialType?: SocialPostType) => void) | null>(null);

  useEffect(() => {
    const qp = searchParams.get('tab');
    if (isValidTab(qp)) {
      setTab(qp);
    }
  }, [searchParams]);

  const selectTab = (next: MarketplaceTab) => {
    setTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  const isSocialTab = tab === 'feed' || tab === 'videos' || tab === 'sellers' || tab === 'saved';

  const [search, setSearch] = useState('');
  const [sectorFilter, setSectorFilter] = useState<'all' | 'agricultural' | 'wholesale' | 'industrial'>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [countryFilter, setCountryFilter] = useState('all');
  const [cityFilter, setCityFilter] = useState('');
  const [regionFilter, setRegionFilter] = useState('');
  const [sellerRoleFilter, setSellerRoleFilter] = useState('all');
  const [negotiableFilter, setNegotiableFilter] = useState<'all' | 'yes' | 'no'>('all');
  const [currencyFilter, setCurrencyFilter] = useState('all');
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'made_to_order'>('all');
  const [minPriceFilter, setMinPriceFilter] = useState('');
  const [maxPriceFilter, setMaxPriceFilter] = useState('');
  const [sortOption, setSortOption] = useState<MarketplaceSortOption>('newest');
  const [nearbyActive, setNearbyActive] = useState(false);
  const [nearbyNotice, setNearbyNotice] = useState('');
  const [listingsVisibleCount, setListingsVisibleCount] = useState(LISTINGS_BATCH_SIZE);
  const [categories, setCategories] = useState<CategoryLike[]>(DEFAULT_MARKETPLACE_CATEGORIES);
  const [savedListingIds, setSavedListingIds] = useState<Set<string>>(new Set());
  const [wishlistItems, setWishlistItems] = useState<MarketplaceWishlistItem[]>([]);
  const [verifiedBadges, setVerifiedBadges] = useState<Map<string, VerifiedSellerBadge>>(new Map());
  const [ordersPage, setOrdersPage] = useState(1);
  const [buyersPage, setBuyersPage] = useState(1);
  const [listingModalOpen, setListingModalOpen] = useState(false);
  const [editingListing, setEditingListing] = useState<MarketplaceListing | null>(null);
  const [detailListing, setDetailListing] = useState<MarketplaceListing | null>(null);
  const [viewingSellerModal, setViewingSellerModal] = useState<{
    businessId: string;
    fallbackName?: string;
    initialEditMode?: boolean;
  } | null>(null);
  const [viewingSellerProfile, setViewingSellerProfile] = useState<SocialBusinessProfile | null>(null);
  const [sellerModalPosts, setSellerModalPosts] = useState<SocialPost[]>([]);
  const [followedSellerIds, setFollowedSellerIds] = useState<Set<string>>(new Set());
  const [trustReportTarget, setTrustReportTarget] = useState<TrustReportTarget | null>(null);
  const [toastMsg, setToastMsg] = useState('');
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'listing'; item: MarketplaceListing }
    | { kind: 'order'; item: MarketplaceOrder }
    | null
  >(null);
  const [notifyOrderConfig, setNotifyOrderConfig] = useState<WhatsAppDispatchModalConfig | null>(null);
  const orderClientTxIdRef = useRef<string>('');
  const mutation = useMutationStatus();
  const mktTheme = getModuleTheme('marketplace');

  useEffect(() => {
    if (!user?.uid) {
      // Clear private user state immediately on logout so shared devices never leak data.
      setFollowedSellerIds(new Set());
      setSavedListingIds(new Set());
      setWishlistItems([]);
      setVerifiedBadges(new Map());
      return;
    }
    let active = true;
    void fetchUserSocialEngagement(user.uid)
      .then((res) => {
        if (active) setFollowedSellerIds(res.followedBusinessIds);
      })
      .catch(() => undefined);
    void fetchUserWishlist(user.uid)
      .then((items) => {
        if (!active) return;
        setWishlistItems(items);
        setSavedListingIds(new Set(items.map((i) => i.listingId)));
      })
      .catch(() => undefined);
    void fetchVerifiedSellerBadgesMap()
      .then((map) => {
        if (active) setVerifiedBadges(map);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [user?.uid]);

  const openSellerProfileModal = async (
    businessId: string,
    fallbackName?: string,
    initialEditMode = false,
  ) => {
    if (!businessId) {
      selectTab('sellers');
      return;
    }
    setViewingSellerProfile(null);
    setViewingSellerModal({ businessId, fallbackName, initialEditMode });
    try {
      const [fetchedProfile, feedPosts] = await Promise.all([
        fetchSocialBusinessProfile(businessId, true),
        sellerModalPosts.length > 0
          ? Promise.resolve(sellerModalPosts)
          : user?.uid
            ? fetchSocialPostsFeed({ uid: user.uid, limitCount: 30 })
            : Promise.resolve([]),
      ]);
      setViewingSellerProfile(fetchedProfile);
      if (feedPosts.length > 0 && sellerModalPosts.length === 0) {
        setSellerModalPosts(feedPosts);
      }
    } catch {
      // Fall back cleanly inside SocialBusinessProfileModal
    }
  };

  const handleToggleFollowSeller = async (biz: { id: string; name: string; ownerId: string }) => {
    if (!user?.uid) return;
    const currentlyFollowing = followedSellerIds.has(biz.id);
    setFollowedSellerIds((prev) => {
      const next = new Set(prev);
      if (currentlyFollowing) next.delete(biz.id);
      else next.add(biz.id);
      return next;
    });
    if (viewingSellerProfile && viewingSellerProfile.businessId === biz.id) {
      setViewingSellerProfile({
        ...viewingSellerProfile,
        followerCount: Math.max(0, (viewingSellerProfile.followerCount || 0) + (currentlyFollowing ? -1 : 1)),
      });
    }
    try {
      await toggleSocialFollow({
        businessId: biz.id,
        businessName: biz.name,
        businessOwnerId: biz.ownerId,
        followerUid: user.uid,
        followerName: activeBusiness?.name || user.displayName || user.email || 'Member',
        currentlyFollowing,
      });
    } catch (err) {
      showToast(getFriendlyErrorMessage(err));
    }
  };

  useEffect(() => {
    let active = true;
    void fetchActiveMarketplaceCategories().then((cats) => {
      if (active && cats.length > 0) setCategories(cats);
    });
    return () => {
      active = false;
    };
  }, []);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? '' : cur)), 3500);
  };

  const handleToggleNearby = () => {
    if (nearbyActive) {
      setNearbyActive(false);
      setNearbyNotice('');
      if (activeBusiness?.country && countryFilter === activeBusiness.country) {
        setCountryFilter('all');
      }
      return;
    }

    const applyRegionFallback = (message: string) => {
      if (activeBusiness?.country) {
        setCountryFilter(activeBusiness.country);
      }
      setNearbyActive(true);
      setNearbyNotice(message);
    };

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      applyRegionFallback(t('marketplace.nearbyDeniedHint'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      () => {
        // Listings store city/country rather than exact seller coordinates,
        // so match against the user's business country cleanly without fabricating distances.
        applyRegionFallback(t('marketplace.nearbyActiveHint'));
      },
      () => {
        applyRegionFallback(t('marketplace.nearbyDeniedHint'));
      },
      { enableHighAccuracy: false, timeout: 6000, maximumAge: 300000 },
    );
  };

  const toggleSaveListing = (item: MarketplaceListing) => {
    if (!user?.uid) {
      showToast(t('trust.signInToSaveWishlist', { defaultValue: 'Sign in to save items to your private wishlist.' }));
      return;
    }
    const wasSaved = savedListingIds.has(item.id);
    setSavedListingIds((prev) => {
      const next = new Set(prev);
      if (wasSaved) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
    if (wasSaved) {
      setWishlistItems((prev) => prev.filter((w) => w.listingId !== item.id));
      void removeFromWishlist(user.uid, item.id)
        .then(() => showToast(t('trust.wishlistRemoved', { defaultValue: 'Removed from your private wishlist.' })))
        .catch((err) => {
          setSavedListingIds((prev) => new Set(prev).add(item.id));
          setPageError(getFriendlyErrorMessage(err));
        });
    } else {
      void addToWishlist(user.uid, item)
        .then((saved) => {
          setWishlistItems((prev) => [saved, ...prev.filter((w) => w.listingId !== item.id)]);
          showToast(t('trust.wishlistSaved', { defaultValue: 'Saved to your private wishlist.' }));
        })
        .catch((err) => {
          setSavedListingIds((prev) => {
            const next = new Set(prev);
            next.delete(item.id);
            return next;
          });
          setPageError(getFriendlyErrorMessage(err));
        });
    }
  };

  const handleShareListing = async (item: MarketplaceListing) => {
    const shareUrl = `${window.location.origin}/marketplace?tab=listings&item=${encodeURIComponent(item.id)}`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: item.title,
          text: `${item.title} — ${fmtMoney(item.unitPrice, item.currency)} / ${item.unit} on NexoraMax Marketplace`,
          url: shareUrl,
        });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        showToast('Listing link copied.');
      }
    } catch {
      // User dismissed native share sheet
    }
  };

  const orderForm = useForm<z.infer<typeof orderSchema>>({
    resolver: zodResolver(orderSchema),
    defaultValues: {
      listingId: '',
      buyerName: '',
      quantity: 10,
      orderDate: todayBizDate,
    },
  });

  const availableCountries = useMemo(() => {
    const set = new Set<string>(EAST_AFRICA_MARKETS.map((m) => m.name));
    for (const l of marketplaceListings) {
      if (l.originCountry?.trim()) set.add(l.originCountry.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [marketplaceListings]);

  const availableCurrencies = useMemo(() => {
    const set = new Set<string>();
    for (const l of marketplaceListings) {
      if (l.currency?.trim()) set.add(l.currency.trim().toUpperCase());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [marketplaceListings]);

  const filteredListings = useMemo(() => {
    const minP = minPriceFilter.trim() !== '' ? Number(minPriceFilter) : null;
    const maxP = maxPriceFilter.trim() !== '' ? Number(maxPriceFilter) : null;
    return filterAndSortListings(marketplaceListings, {
      search,
      category: categoryFilter,
      country: countryFilter,
      city: cityFilter,
      region: regionFilter,
      sellerRoleType: sellerRoleFilter,
      negotiable: negotiableFilter,
      currency: currencyFilter,
      listingType: sectorFilter,
      availability: availabilityFilter,
      minPrice: minP !== null && Number.isFinite(minP) ? minP : null,
      maxPrice: maxP !== null && Number.isFinite(maxP) ? maxP : null,
      sort: sortOption,
      includeInactiveForOwnerId: user?.uid,
    });
  }, [
    marketplaceListings,
    search,
    categoryFilter,
    countryFilter,
    cityFilter,
    regionFilter,
    sellerRoleFilter,
    negotiableFilter,
    currencyFilter,
    sectorFilter,
    availabilityFilter,
    minPriceFilter,
    maxPriceFilter,
    sortOption,
    user?.uid,
  ]);

  const pagedListings = useMemo(
    () => filteredListings.slice(0, listingsVisibleCount),
    [filteredListings, listingsVisibleCount],
  );

  const recommendedListings = useMemo(
    () =>
      computeRecommendedListings(marketplaceListings, {
        preferredCategory: categoryFilter !== 'all' ? categoryFilter : undefined,
        preferredCountry: countryFilter !== 'all' ? countryFilter : activeBusiness?.country,
        limit: 4,
      }),
    [marketplaceListings, categoryFilter, countryFilter, activeBusiness?.country],
  );

  useEffect(() => {
    setListingsVisibleCount(LISTINGS_BATCH_SIZE);
  }, [search, categoryFilter, countryFilter, cityFilter, regionFilter, sellerRoleFilter, negotiableFilter, currencyFilter, sectorFilter, availabilityFilter, minPriceFilter, maxPriceFilter, sortOption]);

  const activeListings = useMemo(
    () => marketplaceListings.filter((l) => l.status === 'active' && l.moderationStatus !== 'removed'),
    [marketplaceListings],
  );

  const totalOrdersVolume = useMemo(
    () => roundCurrency(marketplaceOrders.reduce((acc, ord) => acc + (ord.totalAmount || 0), 0)),
    [marketplaceOrders],
  );

  const buyersDirectory = useMemo(() => {
    const map = new Map<
      string,
      { name: string; orderCount: number; lastOrderDate: string; location?: string; phone?: string }
    >();
    for (const ord of marketplaceOrders) {
      const key = ord.buyerName.trim().toLowerCase();
      if (!key) continue;
      const existing = map.get(key);
      if (existing) {
        existing.orderCount += 1;
        if (ord.orderDate > existing.lastOrderDate) existing.lastOrderDate = ord.orderDate;
      } else {
        map.set(key, {
          name: ord.buyerName,
          orderCount: 1,
          lastOrderDate: ord.orderDate,
        });
      }
    }
    for (const c of customers) {
      const key = c.name.trim().toLowerCase();
      if (!key) continue;
      const existing = map.get(key);
      if (existing) {
        existing.location = c.location;
        existing.phone = c.phone;
      } else {
        map.set(key, {
          name: c.name,
          orderCount: 0,
          lastOrderDate: '',
          location: c.location,
          phone: c.phone,
        });
      }
    }
    const q = search.trim().toLowerCase();
    return Array.from(map.values()).filter(
      (b) =>
        !q ||
        b.name.toLowerCase().includes(q) ||
        (b.location || '').toLowerCase().includes(q),
    );
  }, [marketplaceOrders, customers, search]);

  useEffect(() => {
    setBuyersPage(1);
  }, [search]);

  const totalOrdersPages = Math.max(1, Math.ceil(marketplaceOrders.length / MARKETPLACE_PAGE_SIZE));
  const safeOrdersPage = Math.min(ordersPage, totalOrdersPages);
  const pagedOrders = useMemo(() => {
    const start = (safeOrdersPage - 1) * MARKETPLACE_PAGE_SIZE;
    return marketplaceOrders.slice(start, start + MARKETPLACE_PAGE_SIZE);
  }, [marketplaceOrders, safeOrdersPage]);

  const totalBuyersPages = Math.max(1, Math.ceil(buyersDirectory.length / MARKETPLACE_PAGE_SIZE));
  const safeBuyersPage = Math.min(buyersPage, totalBuyersPages);
  const pagedBuyers = useMemo(() => {
    const start = (safeBuyersPage - 1) * MARKETPLACE_PAGE_SIZE;
    return buyersDirectory.slice(start, start + MARKETPLACE_PAGE_SIZE);
  }, [buyersDirectory, safeBuyersPage]);

  const openNewListing = () => {
    if (!activeBusiness) {
      navigate('/onboarding');
      return;
    }
    setEditingListing(null);
    setListingModalOpen(true);
  };

  const openEditListing = (item: MarketplaceListing) => {
    setEditingListing(item);
    setListingModalOpen(true);
  };

  const openOrderForListing = (listing?: MarketplaceListing) => {
    if (!activeBusiness) {
      navigate('/onboarding');
      return;
    }
    const target = listing || activeListings[0];
    if (!target || target.status !== 'active') return;
    setOrderError(null);
    orderClientTxIdRef.current = generateEntityId('txord');
    orderForm.reset({
      listingId: target.id,
      buyerName: activeBusiness?.name || '',
      quantity: target.minOrderQty,
      orderDate: todayBizDate,
    });
    setOrderModalOpen(true);
  };

  // Listing creation/update handled by ListingFormModal with verified media uploads

  const onCreateOrder = async (vals: z.infer<typeof orderSchema>) => {
    if (!user || !activeBusiness || busy) return;
    setOrderError(null);
    const listing = marketplaceListings.find((l) => l.id === vals.listingId);
    if (!listing || listing.status !== 'active') {
      setOrderError(t('common.errorOccurred'));
      return;
    }
    if (vals.quantity < listing.minOrderQty) {
      setOrderError(`${t('marketplace.minOrderQty')}: ${fmtNum(listing.minOrderQty)} ${listing.unit}`);
      return;
    }
    const txId = orderClientTxIdRef.current || generateEntityId('txord');
    orderClientTxIdRef.current = txId;
    setBusy(true);
    mutation.setSaving();
    try {
      const res = await createMarketplaceOrder({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        listing,
        buyerName: vals.buyerName,
        quantity: vals.quantity,
        currency: listing.currency || activeBusiness.currency,
        orderDate: vals.orderDate,
        clientTxId: txId,
      });
      mutation.applyOutcome(
        res.mode,
        {
          saved: `${listing.title} order confirmed saved on server.`,
          pending: `${listing.title} order saved offline — queued for server sync.`,
        },
        res.entityId,
      );
      orderClientTxIdRef.current = '';
      setOrderModalOpen(false);
      selectTab('orders');
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setOrderError(msg);
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleListing = async (l: MarketplaceListing) => {
    setPageError(null);
    setBusy(true);
    try {
      await toggleListingStatus(l);
    } catch (err) {
      setPageError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleOrderPayment = async (ord: MarketplaceOrder) => {
    if (!user || ord.orderStatus === 'completed' || busy) return;
    setPageError(null);
    setBusy(true);
    mutation.setSaving();
    try {
      const res = await updateMarketplaceOrder(
        ord,
        {
          paymentStatus: ord.paymentStatus === 'paid' ? 'escrow' : 'paid',
          orderStatus: ord.orderStatus,
        },
        user.uid,
        generateEntityId('txordpay'),
      );
      mutation.applyOutcome(
        res.mode,
        {
          saved: `${ord.orderNumber} payment update confirmed on server.`,
          pending: `${ord.orderNumber} payment update saved offline — queued for server sync.`,
        },
        res.entityId,
      );
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setPageError(msg);
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleOrderStatusChange = async (
    ord: MarketplaceOrder,
    orderStatus: MarketplaceOrder['orderStatus'],
  ) => {
    if (!user || ord.orderStatus === 'completed' || busy) return;
    setPageError(null);
    setBusy(true);
    mutation.setSaving();
    try {
      const res = await updateMarketplaceOrder(
        ord,
        {
          paymentStatus: ord.paymentStatus,
          orderStatus,
        },
        user.uid,
        generateEntityId('txordupd'),
      );
      mutation.applyOutcome(
        res.mode,
        {
          saved: `${ord.orderNumber} status updated on server.`,
          pending: `${ord.orderNumber} status saved offline — queued for server sync.`,
        },
        res.entityId,
      );
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setPageError(msg);
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!user || !deleteTarget) return;
    setPageError(null);
    setBusy(true);
    try {
      if (deleteTarget.kind === 'listing') await deleteMarketplaceListing(deleteTarget.item, user.uid);
      if (deleteTarget.kind === 'order') await deleteMarketplaceOrder(deleteTarget.item, user.uid);
      setDeleteTarget(null);
    } catch (err) {
      setPageError(getFriendlyErrorMessage(err));
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const selectedOrderListing = marketplaceListings.find(
    (l) => l.id === orderForm.watch('listingId'),
  );
  const selectedOrderQty = orderForm.watch('quantity') || 0;

  return (
    <div className={standalone ? 'max-w-6xl mx-auto px-4 py-6 sm:py-8 space-y-6' : 'space-y-6'}>
      {standalone && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <Link
            to="/hub"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#101B35] dark:text-white hover:text-[#079B87]"
          >
            <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
            <span>{t('serviceHub.backToHubBtn')}</span>
          </Link>
          <div className="flex items-center gap-2 ms-auto">
            <HeaderLanguageToggle
              language={language}
              onSelect={(code) => void changeLanguage(code)}
              ariaLabel={t('common.language')}
            />
            {!activeBusiness && (
              <button
                type="button"
                onClick={() => navigate('/onboarding')}
                className="text-xs font-semibold text-[#079B87] hover:underline"
              >
                {t('serviceHub.setupBiasharaBtn')}
              </button>
            )}
          </div>
        </div>
      )}

      <ModuleHeader
        module="marketplace"
        icon={Store}
        title={t('marketplace.title')}
        subtitle={t('marketplace.subtitle')}
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                if (!isSocialTab) selectTab('feed');
                window.setTimeout(() => openSocialComposerRef.current?.('photo'), 0);
              }}
              className={`inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl text-xs font-semibold transition-colors ${mktTheme.primaryBtn}`}
            >
              <Plus className="w-4 h-4" />
              {t('social.publishBtn', 'Publish Post')}
            </button>
            <button
              type="button"
              disabled={activeListings.length === 0}
              onClick={() => openOrderForListing()}
              className={`inline-flex items-center gap-2 px-3.5 min-h-[40px] rounded-xl border text-xs font-semibold transition-colors disabled:opacity-50 ${mktTheme.softBtn}`}
            >
              <ShoppingBag className="w-4 h-4" />
              {t('marketplace.placeOrder')}
            </button>
            <button
              type="button"
              onClick={openNewListing}
              className={`inline-flex items-center gap-2 px-3.5 min-h-[40px] rounded-xl border text-xs font-semibold transition-colors ${mktTheme.softBtn}`}
            >
              <Store className="w-4 h-4" />
              {t('marketplace.addListing')}
            </button>
          </>
        }
      />

      {!activeBusiness && (
        <div className="px-4 py-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
          <span>{t('serviceHub.marketplaceBrowseNote')}</span>
          <button
            type="button"
            onClick={() => navigate('/onboarding')}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shrink-0"
          >
            {t('serviceHub.setupBiasharaBtn')}
          </button>
        </div>
      )}

      {/* Marketplace Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <ModuleStatCard
          module="marketplace"
          label={t('marketplace.listingsTab')}
          value={fmtNum(activeListings.length)}
          subtext={`${fmtNum(marketplaceListings.length)} ${t('common.all')}`}
          icon={Store}
          onClick={() => selectTab('listings')}
        />
        <ModuleStatCard
          module="reports"
          label={t('marketplace.ordersTab')}
          value={fmtNum(marketplaceOrders.length)}
          icon={ShoppingBag}
          onClick={() => selectTab('orders')}
        />
        <ModuleStatCard
          module="sales"
          label={t('sales.total')}
          value={fmtMoney(totalOrdersVolume)}
          isMoney
          icon={Globe}
          onClick={() => selectTab('orders')}
        />
        <ModuleStatCard
          module="customers"
          label={t('more.items.buyers')}
          value={fmtNum(buyersDirectory.length)}
          icon={Users}
          onClick={() => selectTab('buyers')}
        />
      </div>

      <MutationFeedbackBanner status={mutation.status} onDismiss={mutation.reset} />

      {pageError && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{pageError}</span>
          <button type="button" onClick={() => setPageError(null)} className="p-1 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {toastMsg && (
        <div className="fixed bottom-20 start-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-[#101B35] text-white text-xs font-semibold shadow-xl">
          {toastMsg}
        </div>
      )}

      {/* Tabs + Search */}
      <div className="flex flex-col gap-3">
        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 gap-1 overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => selectTab('feed')}
            className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors ${
              tab === 'feed'
                ? mktTheme.activeTab
                : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Feed{socialCounts.posts > 0 ? ` (${fmtNum(socialCounts.posts)})` : ''}
          </button>
          <button
            type="button"
            onClick={() => selectTab('videos')}
            className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors ${
              tab === 'videos'
                ? mktTheme.activeTab
                : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            Videos{socialCounts.videos > 0 ? ` (${fmtNum(socialCounts.videos)})` : ''}
          </button>
          <button
            type="button"
            onClick={() => selectTab('listings')}
            className={`px-3.5 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors ${
              tab === 'listings'
                ? mktTheme.activeTab
                : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {t('marketplace.listingsTab')} ({fmtNum(marketplaceListings.length)})
          </button>
          <button
            type="button"
            onClick={() => selectTab('orders')}
            className={`px-3.5 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors ${
              tab === 'orders'
                ? mktTheme.activeTab
                : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {t('marketplace.ordersTab')} ({fmtNum(marketplaceOrders.length)})
          </button>
          <button
            type="button"
            onClick={() => selectTab('sellers')}
            className={`px-3.5 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors ${
              tab === 'sellers'
                ? mktTheme.activeTab
                : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            Sellers{socialCounts.sellers > 0 ? ` (${fmtNum(socialCounts.sellers)})` : ''}
          </button>
          <button
            type="button"
            onClick={() => selectTab('buyers')}
            className={`px-3.5 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors ${
              tab === 'buyers'
                ? mktTheme.activeTab
                : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {t('more.items.buyers')} ({fmtNum(buyersDirectory.length)})
          </button>
          <button
            type="button"
            onClick={() => selectTab('saved')}
            className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors ${
              tab === 'saved'
                ? mktTheme.activeTab
                : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
            Saved{(socialCounts.saved + savedListingIds.size) > 0 ? ` (${fmtNum(socialCounts.saved + savedListingIds.size)})` : ''}
          </button>
          <button
            type="button"
            onClick={() => selectTab('seller')}
            className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors ${
              tab === 'seller'
                ? mktTheme.activeTab
                : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            {t('marketplace.sellerTab')}
          </button>
        </div>

        {(tab === 'listings' || tab === 'buyers') && (
          <div className="flex flex-col sm:flex-row gap-2 flex-1 max-w-lg">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('common.search')}
                className="w-full ps-9 pe-3 min-h-[40px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            {tab === 'listings' && (
              <select
                value={sectorFilter}
                onChange={(e) =>
                  setSectorFilter(e.target.value as 'all' | 'agricultural' | 'wholesale' | 'industrial')
                }
                className="px-3 min-h-[40px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="all">{t('common.all')}</option>
                <option value="agricultural">Agricultural</option>
                <option value="wholesale">Wholesale</option>
                <option value="industrial">Industrial</option>
              </select>
            )}
          </div>
        )}
      </div>

      {/* Private Firestore Wishlist Products (shown above saved feed posts) */}
      {tab === 'saved' && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
              {t('trust.wishlistTitle', { defaultValue: 'My Private Product Wishlist' })} ({fmtNum(savedListingIds.size)})
            </h3>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('trust.wishlistPrivateNote', { defaultValue: 'Only visible to your account' })}
            </span>
          </div>
          {savedListingIds.size === 0 ? (
            <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-500">
              {t('trust.wishlistEmpty', { defaultValue: 'Save products from the Listings tab to keep them synced across your devices.' })}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {marketplaceListings
                .filter((l) => savedListingIds.has(l.id))
                .map((l) => (
                  <ListingCard
                    key={`wish_${l.id}`}
                    listing={l}
                    isOwn={l.ownerId === user?.uid}
                    isSaved
                    fallbackCurrency={activeBusiness?.currency || 'USD'}
                    sellerBadge={verifiedBadges.get(l.businessId) || null}
                    onView={setDetailListing}
                    onToggleSave={toggleSaveListing}
                    onShare={(item) => void handleShareListing(item)}
                    onOrder={openOrderForListing}
                    onContactSeller={(item) =>
                      navigate(
                        buildNexoraConnectUrl({
                          from: 'marketplace',
                          dm: item.ownerId,
                          product: item.title,
                        }),
                      )
                    }
                    onOpenSeller={(bizId) => void openSellerProfileModal(bizId, l.sellerName)}
                  />
                ))}
              {wishlistItems
                .filter((w) => !marketplaceListings.some((l) => l.id === w.listingId))
                .map((w) => (
                  <div
                    key={w.id}
                    className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-2"
                  >
                    <div className="text-xs font-bold text-[#101B35] dark:text-white truncate">
                      {w.titleSnapshot}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono-tabular">
                      {w.unitPriceSnapshot !== undefined
                        ? fmtMoney(w.unitPriceSnapshot, (w.currencySnapshot as SupportedCurrency) || 'USD')
                        : t('marketCard.savedProduct')}
                    </div>
                    <button
                      type="button"
                      onClick={() => user?.uid && void removeFromWishlist(user.uid, w.listingId).then(() => {
                        setWishlistItems((p) => p.filter((x) => x.id !== w.id));
                        setSavedListingIds((p) => { const n = new Set(p); n.delete(w.listingId); return n; });
                      })}
                      className="min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-rose-600"
                    >
                      {t('marketCard.remove')}
                    </button>
                  </div>
                ))}
            </div>
          )}
        </section>
      )}

      {/* Business Social Marketplace Feed (always mounted cleanly when social tab is active) */}
      <div className={isSocialTab ? '' : 'hidden'}>
        <MarketplaceSocialFeed
          mode={(isSocialTab ? tab : 'feed') as MarketplaceSocialMode}
          standalone={standalone}
          onOpenComposerRef={(fn) => {
            openSocialComposerRef.current = fn;
          }}
          onCountsChange={setSocialCounts}
        />
      </div>

      {isSocialTab ? null : workspaceDataLoading ? (
        <TableSkeleton />
      ) : tab === 'listings' ? (
        <div className="space-y-5">
          {/* Global Discovery Filters */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-8 gap-2.5">
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="min-h-[42px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950"
            >
              <option value="all">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by country"
              value={countryFilter}
              onChange={(e) => setCountryFilter(e.target.value)}
              className="min-h-[42px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950"
            >
              <option value="all">🌍 All Countries</option>
              {availableCountries.map((c) => (
                <option key={c} value={c}>
                  {getCountryFlagEmoji(c)} {c}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="Filter by city"
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              placeholder={t('marketplace.cityFilterPlaceholder', { defaultValue: 'City / Location' })}
              className="min-h-[42px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950"
            />
            <select
              aria-label="Filter by currency"
              value={currencyFilter}
              onChange={(e) => setCurrencyFilter(e.target.value)}
              className="min-h-[42px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950"
            >
              <option value="all">All Currencies</option>
              {availableCurrencies.map((cur) => (
                <option key={cur} value={cur}>
                  {cur}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by availability"
              value={availabilityFilter}
              onChange={(e) => setAvailabilityFilter(e.target.value as typeof availabilityFilter)}
              className="min-h-[42px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950"
            >
              <option value="all">{t('uiLabels.anyAvailability')}</option>
              <option value="in_stock">{t('uiLabels.inStock')}</option>
              <option value="low_stock">{t('uiLabels.lowStock')}</option>
              <option value="made_to_order">{t('uiLabels.madeToOrder')}</option>
              <option value="out_of_stock">{t('uiLabels.outOfStock')}</option>
            </select>
            <input
              type="number"
              min="0"
              value={minPriceFilter}
              onChange={(e) => setMinPriceFilter(e.target.value)}
              placeholder={t('uiLabels.minPrice')}
              className="min-h-[42px] px-3 text-xs font-mono-tabular rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950"
            />
            <input
              type="number"
              min="0"
              value={maxPriceFilter}
              onChange={(e) => setMaxPriceFilter(e.target.value)}
              placeholder={t('uiLabels.maxPrice')}
              className="min-h-[42px] px-3 text-xs font-mono-tabular rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950"
            />
            <select
              aria-label={t('uiLabels.sortListings')}
              value={sortOption}
              onChange={(e) => setSortOption(e.target.value as MarketplaceSortOption)}
              className="min-h-[42px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950"
            >
              <option value="newest">Newest First</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="rating_desc">Top Rated</option>
              <option value="qty_desc">Highest Stock</option>
            </select>
            <select
              aria-label={t('agriConnect.sellerRoleLabel', { defaultValue: 'Seller Profile Type' })}
              value={sellerRoleFilter}
              onChange={(e) => setSellerRoleFilter(e.target.value)}
              className="min-h-[42px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950"
            >
              <option value="all">{t('agriConnect.allRoles', { defaultValue: 'All seller types' })}</option>
              {AGRI_SELLER_ROLE_TYPES.map((role) => (
                <option key={role} value={role}>
                  {t(`agriConnect.roles.${role}`, { defaultValue: role.replace(/_/g, ' ') })}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label={t('agriConnect.region', { defaultValue: 'Region' })}
              value={regionFilter}
              onChange={(e) => setRegionFilter(e.target.value)}
              placeholder={t('agriConnect.regionFilterPlaceholder', { defaultValue: 'Region / District' })}
              className="min-h-[42px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950"
            />
            <select
              aria-label={t('agriConnect.negotiable', { defaultValue: 'Negotiable' })}
              value={negotiableFilter}
              onChange={(e) => setNegotiableFilter(e.target.value as 'all' | 'yes' | 'no')}
              className="min-h-[42px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950"
            >
              <option value="all">{t('agriConnect.anyPriceTerm', { defaultValue: 'Any price term' })}</option>
              <option value="yes">{t('agriConnect.negotiableOnly', { defaultValue: 'Negotiable only' })}</option>
              <option value="no">{t('agriConnect.fixedOnly', { defaultValue: 'Fixed price' })}</option>
            </select>
            <button
              type="button"
              onClick={() => navigate('/nearby')}
              className="min-h-[42px] px-3 text-xs font-semibold rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-950/60"
            >
              {t('agriConnect.nearbyConsentLink', { defaultValue: 'Nearby (opt-in GPS)' })}
            </button>
            <button
              type="button"
              onClick={handleToggleNearby}
              className={`min-h-[42px] px-3 text-xs font-semibold rounded-lg border inline-flex items-center justify-center gap-1.5 transition-colors sm:col-span-2 lg:col-span-8 ${
                nearbyActive
                  ? 'border-[#079B87] bg-[#079B87]/10 text-[#079B87]'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-[#079B87]/60'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>{t('marketplace.nearbyBtn')}</span>
              {nearbyNotice && (
                <span className="font-normal text-slate-500 dark:text-slate-400">
                  — {nearbyNotice}
                </span>
              )}
            </button>
          </div>

          {filteredListings.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
              <Globe className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
              <p className="text-sm text-slate-500 dark:text-slate-400">{t('common.noData')}</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {pagedListings.map((l) => (
                  <ListingCard
                    key={l.id}
                    listing={l}
                    isOwn={l.ownerId === user?.uid}
                    isSaved={savedListingIds.has(l.id)}
                    fallbackCurrency={activeBusiness?.currency || 'USD'}
                    sellerBadge={verifiedBadges.get(l.businessId) || null}
                    onView={setDetailListing}
                    onToggleSave={toggleSaveListing}
                    onShare={(item) => void handleShareListing(item)}
                    onOrder={openOrderForListing}
                    onContactSeller={(item) =>
                      navigate(
                        buildNexoraConnectUrl({
                          from: 'marketplace',
                          dm: item.ownerId,
                          product: item.title,
                        }),
                      )
                    }
                    onOpenSeller={(bizId) => void openSellerProfileModal(bizId, l.sellerName)}
                    onEdit={openEditListing}
                    onToggleStatus={(item) => void handleToggleListing(item)}
                    onDelete={(item) => setDeleteTarget({ kind: 'listing', item })}
                    onReport={(item) =>
                      setTrustReportTarget({
                        targetType: 'product',
                        targetId: item.id,
                        targetOwnerId: item.ownerId,
                        targetPreview: item.title,
                        defaultCategory: 'suspected_fraud',
                      })
                    }
                  />
                ))}
              </div>

              {filteredListings.length > listingsVisibleCount && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    onClick={() => setListingsVisibleCount((c) => c + LISTINGS_BATCH_SIZE)}
                    className="min-h-[44px] px-6 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#101B35] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {t('marketCard.loadMoreRemaining', {
                      count: filteredListings.length - listingsVisibleCount,
                    })}
                  </button>
                </div>
              )}

              {recommendedListings.length > 0 && !search.trim() && (
                <section className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
                    {t('marketCard.recommendedProducts')}
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {recommendedListings.map((rec) => (
                      <ListingCard
                        key={`rec_${rec.id}`}
                        listing={rec}
                        isOwn={rec.ownerId === user?.uid}
                        isSaved={savedListingIds.has(rec.id)}
                        fallbackCurrency={activeBusiness?.currency || 'USD'}
                        sellerBadge={verifiedBadges.get(rec.businessId) || null}
                        onView={setDetailListing}
                        onToggleSave={toggleSaveListing}
                        onShare={(item) => void handleShareListing(item)}
                        onOrder={openOrderForListing}
                        onContactSeller={(item) =>
                          navigate(
                            buildNexoraConnectUrl({
                              from: 'marketplace',
                              dm: item.ownerId,
                              product: item.title,
                            }),
                          )
                        }
                        onOpenSeller={(bizId) => void openSellerProfileModal(bizId, rec.sellerName)}
                      />
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      ) : tab === 'orders' ? (
        marketplaceOrders.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <ShoppingBag className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('common.noData')}</p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4 text-start">{t('marketplace.orderNo')}</th>
                <th className="py-3 px-4 text-start">{t('common.date')}</th>
                <th className="py-3 px-4 text-start">{t('marketplace.productTitle')}</th>
                <th className="py-3 px-4 text-start">{t('marketplace.buyerName')}</th>
                <th className="py-3 px-4 text-end">{t('sales.qty')}</th>
                <th className="py-3 px-4 text-end">{t('common.amount')}</th>
                <th className="py-3 px-4 text-start">{t('marketplace.paymentStatus')}</th>
                <th className="py-3 px-4 text-start">{t('marketplace.orderStatus')}</th>
                <th className="py-3 px-4 text-end">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {pagedOrders.map((ord) => (
                <tr key={ord.id}>
                  <td className="py-3 px-4 font-mono text-xs font-semibold">
                    <div className="flex items-center gap-1.5">
                      <span>{ord.orderNumber}</span>
                      {pendingRecordIds.has(ord.id) && (
                        <StatusBadge tone="warning">{t('offline.pendingSyncBadge')}</StatusBadge>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">{fmtDate(ord.orderDate)}</td>
                  <td className="py-3 px-4 font-medium">{ord.productTitle}</td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{ord.buyerName}</td>
                  <td className="py-3 px-4 text-end tabular-nums">{fmtNum(ord.quantity)}</td>
                  <td className="py-3 px-4 text-end tabular-nums font-semibold">
                    {fmtMoney(ord.totalAmount, ord.currency)}
                  </td>
                  <td className="py-3 px-4">
                    <button
                      type="button"
                      disabled={busy || ord.orderStatus === 'completed'}
                      onClick={() => void handleToggleOrderPayment(ord)}
                      className="disabled:opacity-60"
                    >
                      <StatusBadge tone={ord.paymentStatus === 'paid' ? 'success' : 'warning'}>
                        {ord.paymentStatus}
                      </StatusBadge>
                    </button>
                  </td>
                  <td className="py-3 px-4">
                    {ord.orderStatus === 'completed' ? (
                      <StatusBadge tone="success">completed</StatusBadge>
                    ) : (
                      <select
                        value={ord.orderStatus}
                        disabled={busy}
                        onChange={(e) =>
                          void handleOrderStatusChange(
                            ord,
                            e.target.value as MarketplaceOrder['orderStatus'],
                          )
                        }
                        className="text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 disabled:opacity-50"
                      >
                        <option value="pending">pending</option>
                        <option value="confirmed">confirmed</option>
                        <option value="shipped">shipped</option>
                        <option value="completed">completed</option>
                        <option value="cancelled">cancelled</option>
                      </select>
                    )}
                  </td>
                  <td className="py-3 px-4 text-end">
                    <div className="inline-flex items-center justify-end gap-1">
                      {FEATURE_FLAGS.ENABLE_WHATSAPP_GENERAL_MESSAGING && (
                        <button
                          type="button"
                          title={t('communications.modal.orderUpdateTitle', { defaultValue: 'Notify Customer via WhatsApp' })}
                          onClick={() => {
                            if (!activeBusiness) return;
                            setNotifyOrderConfig({
                              mode: 'marketplace_order',
                              customerName: ord.buyerName,
                              initialPhone: '',
                              payload: {
                                businessId: activeBusiness.id,
                                businessName: activeBusiness.name,
                                orderId: ord.id,
                                orderNumber: ord.orderNumber,
                                productTitle: ord.productTitle,
                                quantity: ord.quantity,
                                totalLabel: fmtMoney(ord.totalAmount, ord.currency),
                                orderStatus: ord.orderStatus,
                                language: i18n.language || 'en',
                              },
                            });
                          }}
                          className="p-1.5 rounded-lg text-[#079B87] hover:bg-teal-50 dark:hover:bg-teal-950/40"
                        >
                          <Send className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ kind: 'order', item: ord })}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {totalOrdersPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-mono-tabular">
                {t('common.pageOf', { page: safeOrdersPage, total: totalOrdersPages })} · {fmtNum(marketplaceOrders.length)}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safeOrdersPage <= 1}
                  onClick={() => setOrdersPage((p) => Math.max(1, p - 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.previousPage')}
                </button>
                <button
                  type="button"
                  disabled={safeOrdersPage >= totalOrdersPages}
                  onClick={() => setOrdersPage((p) => Math.min(totalOrdersPages, p + 1))}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('common.nextPage')}
                </button>
              </div>
            </div>
          )}
        </div>
      )) : tab === 'seller' ? (
        <SellerDashboardPanel
          listings={marketplaceListings}
          orders={marketplaceOrders}
          onCreateListing={openNewListing}
          onEditListing={openEditListing}
          onToggleListingStatus={(item) => void handleToggleListing(item)}
          onDeleteListing={(item) => setDeleteTarget({ kind: 'listing', item })}
          onCreateAd={(type) => {
            selectTab('feed');
            window.setTimeout(() => openSocialComposerRef.current?.(type), 60);
          }}
          onOpenOrdersTab={() => selectTab('orders')}
          onOpenBusinessProfile={() =>
            activeBusiness
              ? void openSellerProfileModal(activeBusiness.id, activeBusiness.name, true)
              : selectTab('sellers')
          }
        />
      ) : null}

      {!workspaceDataLoading && tab === 'buyers' && (
        buyersDirectory.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
            <Users className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
            <p className="text-sm text-slate-500 dark:text-slate-400">{t('common.noData')}</p>
          </div>
        ) : (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4 text-start">{t('marketplace.buyerName')}</th>
                  <th className="py-3 px-4 text-start">{t('partners.location')}</th>
                  <th className="py-3 px-4 text-start">{t('sales.customerPhone')}</th>
                  <th className="py-3 px-4 text-end">{t('marketplace.ordersTab')}</th>
                  <th className="py-3 px-4 text-start">{t('common.date')}</th>
                  <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {pagedBuyers.map((buyer) => (
                  <tr key={buyer.name}>
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">
                      {buyer.name}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                      {buyer.location || '—'}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                      {buyer.phone || '—'}
                    </td>
                    <td className="py-3 px-4 text-end font-mono-tabular font-medium">
                      {fmtNum(buyer.orderCount)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-slate-500">
                      {buyer.lastOrderDate ? fmtDate(buyer.lastOrderDate) : '—'}
                    </td>
                    <td className="py-3 px-4 text-end">
                      <button
                        type="button"
                        disabled={activeListings.length === 0}
                        onClick={() => {
                          const target = activeListings[0];
                          if (!target) return;
                          setOrderError(null);
                          orderClientTxIdRef.current = generateEntityId('txord');
                          orderForm.reset({
                            listingId: target.id,
                            buyerName: buyer.name,
                            quantity: target.minOrderQty,
                            orderDate: todayBizDate,
                          });
                          setOrderModalOpen(true);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 ${mktTheme.primaryBtn}`}
                      >
                        {t('marketplace.placeOrder')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {totalBuyersPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
                <span className="font-mono-tabular">
                  {t('common.pageOf', { page: safeBuyersPage, total: totalBuyersPages })} · {fmtNum(buyersDirectory.length)}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safeBuyersPage <= 1}
                    onClick={() => setBuyersPage((p) => Math.max(1, p - 1))}
                    className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {t('common.previousPage')}
                  </button>
                  <button
                    type="button"
                    disabled={safeBuyersPage >= totalBuyersPages}
                    onClick={() => setBuyersPage((p) => Math.min(totalBuyersPages, p + 1))}
                    className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {t('common.nextPage')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )
      )}

      <ListingFormModal
        open={listingModalOpen}
        onClose={() => {
          setListingModalOpen(false);
          setEditingListing(null);
        }}
        editingListing={editingListing}
        categories={categories}
        onSaved={(msg) => showToast(msg)}
      />

      <ListingDetailModal
        listing={detailListing}
        allListings={marketplaceListings}
        isSaved={detailListing ? savedListingIds.has(detailListing.id) : false}
        isOwn={Boolean(detailListing && detailListing.ownerId === user?.uid)}
        fallbackCurrency={activeBusiness?.currency || 'USD'}
        sellerBadge={detailListing ? verifiedBadges.get(detailListing.businessId) || null : null}
        currentUid={user?.uid}
        currentUserName={activeBusiness?.name || user?.displayName || user?.email || 'Buyer'}
        isAdmin={isAdmin}
        onClose={() => setDetailListing(null)}
        onSelectListing={setDetailListing}
        onToggleSave={toggleSaveListing}
        onShare={(item) => void handleShareListing(item)}
        onOrder={(item) => {
          setDetailListing(null);
          openOrderForListing(item);
        }}
        onContactSeller={(item) => {
          setDetailListing(null);
          navigate(
            buildNexoraConnectUrl({
              from: 'marketplace',
              dm: item.ownerId,
              product: item.title,
            }),
          );
        }}
        onOpenSeller={(sellerBizId) => {
          const fallbackName = detailListing?.sellerName || 'Seller';
          setDetailListing(null);
          void openSellerProfileModal(sellerBizId, fallbackName);
        }}
        onReport={(item) => {
          setDetailListing(null);
          setTrustReportTarget({
            targetType: 'product',
            targetId: item.id,
            targetOwnerId: item.ownerId,
            targetPreview: item.title,
            defaultCategory: 'suspected_fraud',
          });
        }}
        onReportTarget={(target) => {
          setTrustReportTarget(target);
        }}
      />

      {viewingSellerModal && user && (
        <SocialBusinessProfileModal
          profile={viewingSellerProfile}
          fallbackBusinessName={viewingSellerModal.fallbackName}
          businessId={viewingSellerModal.businessId}
          posts={sellerModalPosts}
          currentUid={user.uid}
          activeBusiness={activeBusiness}
          isAdmin={false}
          isFollowing={followedSellerIds.has(viewingSellerModal.businessId)}
          initialEditMode={viewingSellerModal.initialEditMode}
          onClose={() => setViewingSellerModal(null)}
          onProfileSaved={(saved) => {
            setViewingSellerProfile(saved);
            showToast('Business profile updated.');
          }}
          onToggleFollow={(biz) => void handleToggleFollowSeller(biz)}
          onInquireBusiness={(prof) => {
            setViewingSellerModal(null);
            navigate(`/messages?dm=${encodeURIComponent(prof.ownerId)}&from=marketplace`);
          }}
          onViewProduct={(_post, _prod) => {
            setViewingSellerModal(null);
            selectTab('feed');
          }}
          onOpenListing={(listing) => {
            setViewingSellerModal(null);
            setDetailListing(listing);
          }}
        />
      )}

      <TrustReportModal
        target={trustReportTarget}
        reporterUid={user?.uid}
        reporterName={activeBusiness?.name || user?.displayName || 'Marketplace Member'}
        onClose={() => setTrustReportTarget(null)}
        onSubmitted={(msg) => showToast(msg)}
      />

      {/* New Order Modal */}
      {orderModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
            <div className={`h-1 w-full ${mktTheme.topBarClass}`} />
            <div className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-display font-bold text-[#101B35] dark:text-white">{t('marketplace.placeOrder')}</h2>
              <button
                type="button"
                onClick={() => setOrderModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {orderError && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {orderError}
              </div>
            )}
            <form onSubmit={orderForm.handleSubmit(onCreateOrder)} className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">{t('marketplace.productTitle')}</label>
                <select
                  {...orderForm.register('listingId')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {activeListings.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.title} ({fmtMoney(l.unitPrice, l.currency)}/{l.unit})
                    </option>
                  ))}
                </select>
                {orderForm.formState.errors.listingId && (
                  <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{t('marketplace.buyerName')}</label>
                <input
                  type="text"
                  {...orderForm.register('buyerName')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                {orderForm.formState.errors.buyerName && (
                  <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('sales.qty')}</label>
                  <input
                    type="number"
                    {...orderForm.register('quantity', { valueAsNumber: true })}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {orderForm.formState.errors.quantity && (
                    <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('common.date')}</label>
                  <input
                    type="date"
                    {...orderForm.register('orderDate')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {orderForm.formState.errors.orderDate && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
              </div>
              {selectedOrderListing && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 flex justify-between text-sm">
                  <span>{t('sales.total')}</span>
                  <span className="font-bold tabular-nums">
                    {fmtMoney(
                      roundCurrency(selectedOrderQty * selectedOrderListing.unitPrice),
                      selectedOrderListing.currency,
                    )}
                  </span>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setOrderModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className={`px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-50 ${mktTheme.primaryBtn}`}
                >
                  {busy ? '...' : t('common.create')}
                </button>
              </div>
            </form>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('common.delete')}
        description={
          deleteTarget
            ? deleteTarget.kind === 'listing'
              ? deleteTarget.item.title
              : deleteTarget.item.orderNumber
            : ''
        }
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={busy}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <WhatsAppDispatchModal
        open={Boolean(notifyOrderConfig)}
        config={notifyOrderConfig}
        onClose={() => setNotifyOrderConfig(null)}
      />
    </div>
  );
}
