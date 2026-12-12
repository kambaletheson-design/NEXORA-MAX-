import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, Bookmark, Film, Globe, Plus, Search, ShoppingBag, Sparkles, Store, Trash2, Users, X } from 'lucide-react';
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

const MARKETPLACE_PAGE_SIZE = 20;

const listingSchema = z.object({
  title: z.string().trim().min(1).max(140),
  category: z.string().trim().min(1).max(80),
  listingType: z.enum(['agricultural', 'wholesale', 'industrial']),
  unit: z.string().trim().min(1).max(32),
  unitPrice: z.number().min(0).max(MAX_FINANCIAL_AMOUNT),
  availableQty: z.number().min(0).max(MAX_FINANCIAL_AMOUNT),
  minOrderQty: z.number().positive().max(MAX_FINANCIAL_AMOUNT),
  sellerName: z.string().trim().min(1).max(120),
  originCountry: z.string().trim().min(2).max(80),
});

const orderSchema = z.object({
  listingId: z.string().min(1),
  buyerName: z.string().trim().min(1).max(120),
  quantity: z.number().positive().max(MAX_FINANCIAL_AMOUNT),
  orderDate: z.string().min(8).max(32),
});

export function MarketplacePage({ standalone = false }: { standalone?: boolean }) {
  const { t } = useTranslation();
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
  } = useAuth();

  type MarketplaceTab = 'feed' | 'videos' | 'listings' | 'orders' | 'sellers' | 'buyers' | 'saved';
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const isValidTab = (v: string | null): v is MarketplaceTab =>
    v === 'feed' ||
    v === 'videos' ||
    v === 'listings' ||
    v === 'orders' ||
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
  const [ordersPage, setOrdersPage] = useState(1);
  const [buyersPage, setBuyersPage] = useState(1);
  const [listingModalOpen, setListingModalOpen] = useState(false);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [listingError, setListingError] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'listing'; item: MarketplaceListing }
    | { kind: 'order'; item: MarketplaceOrder }
    | null
  >(null);
  const orderClientTxIdRef = useRef<string>('');
  const mutation = useMutationStatus();
  const mktTheme = getModuleTheme('marketplace');

  const listingForm = useForm<z.infer<typeof listingSchema>>({
    resolver: zodResolver(listingSchema),
    defaultValues: {
      title: '',
      category: '',
      listingType: 'wholesale',
      unit: 'kg',
      unitPrice: 0,
      availableQty: 100,
      minOrderQty: 10,
      sellerName: activeBusiness?.name || '',
      originCountry: activeBusiness?.country || 'Kenya',
    },
  });

  const orderForm = useForm<z.infer<typeof orderSchema>>({
    resolver: zodResolver(orderSchema),
    defaultValues: {
      listingId: '',
      buyerName: '',
      quantity: 10,
      orderDate: todayBizDate,
    },
  });

  const filteredListings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return marketplaceListings.filter((l) => {
      if (sectorFilter !== 'all' && l.listingType !== sectorFilter) return false;
      if (!q) return true;
      return (
        l.title.toLowerCase().includes(q) ||
        l.category.toLowerCase().includes(q) ||
        l.sellerName.toLowerCase().includes(q) ||
        l.originCountry.toLowerCase().includes(q)
      );
    });
  }, [marketplaceListings, search, sectorFilter]);

  const activeListings = useMemo(
    () => marketplaceListings.filter((l) => l.status === 'active'),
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
    setListingError(null);
    listingForm.reset({
      title: '',
      category: '',
      listingType: 'wholesale',
      unit: 'kg',
      unitPrice: 0,
      availableQty: 100,
      minOrderQty: 10,
      sellerName: activeBusiness?.name || '',
      originCountry: activeBusiness?.country || 'Kenya',
    });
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

  const onCreateListing = async (vals: z.infer<typeof listingSchema>) => {
    if (!user || !activeBusiness) return;
    setListingError(null);
    setBusy(true);
    try {
      await createMarketplaceListing({
        businessId: activeBusiness.id,
        ownerId: activeBusiness.ownerId,
        actorUid: user.uid,
        title: vals.title,
        category: vals.category,
        listingType: vals.listingType,
        unit: vals.unit,
        unitPrice: vals.unitPrice,
        availableQty: vals.availableQty,
        minOrderQty: vals.minOrderQty,
        sellerName: vals.sellerName,
        originCountry: vals.originCountry,
        currency: activeBusiness.currency,
      });
      setListingModalOpen(false);
    } catch (err) {
      setListingError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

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

      {/* Tabs + Search */}
      <div className="flex flex-col sm:flex-row gap-3 justify-between">
        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 gap-1">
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
            Saved{socialCounts.saved > 0 ? ` (${fmtNum(socialCounts.saved)})` : ''}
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
        filteredListings.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
            <Globe className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
            <p className="text-sm text-slate-500 dark:text-slate-400">{t('common.noData')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredListings.map((l) => (
              <div
                key={l.id}
                className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4 nx-card-hover ${mktTheme.cardHoverBorder}`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge
                          tone={
                            l.listingType === 'agricultural'
                              ? 'success'
                              : l.listingType === 'industrial'
                                ? 'indigo'
                                : 'info'
                          }
                        >
                          {l.listingType}
                        </StatusBadge>
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          {l.category}
                        </span>
                      </div>
                      <h3 className="text-base font-display font-bold text-[#101B35] dark:text-slate-100">
                        {l.title}
                      </h3>
                    </div>
                    {l.ownerId === user?.uid && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ kind: 'listing', item: l })}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
                    {l.sellerName} · {l.originCountry}
                  </p>
                  <div className="mt-4 flex items-baseline justify-between gap-2">
                    <span className="text-lg font-display font-bold tabular-nums text-[#101B35] dark:text-slate-100 break-words">
                      {fmtMoney(l.unitPrice, l.currency)}{' '}
                      <span className="text-xs font-normal text-slate-500">/ {l.unit}</span>
                    </span>
                    <span className="text-xs text-slate-500 tabular-nums shrink-0">
                      {fmtNum(l.availableQty)} {l.unit}
                    </span>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-500">
                    {t('marketplace.minOrderQty')}: {fmtNum(l.minOrderQty)} {l.unit}
                  </span>
                  <div className="flex items-center gap-2">
                    {l.ownerId === user?.uid && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleListing(l)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        {l.status === 'active' ? 'Pause' : 'Activate'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={l.status !== 'active'}
                      onClick={() => openOrderForListing(l)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 ${mktTheme.primaryBtn}`}
                    >
                      {t('marketplace.placeOrder')}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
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
                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ kind: 'order', item: ord })}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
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
      )) : null}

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

      {/* New Listing Modal */}
      {listingModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
            <div className={`h-1 w-full ${mktTheme.topBarClass}`} />
            <div className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-display font-bold text-[#101B35] dark:text-white">{t('marketplace.addListing')}</h2>
              <button
                type="button"
                onClick={() => setListingModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {listingError && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {listingError}
              </div>
            )}
            <form onSubmit={listingForm.handleSubmit(onCreateListing)} className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">{t('marketplace.productTitle')}</label>
                <input
                  type="text"
                  {...listingForm.register('title')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                {listingForm.formState.errors.title && (
                  <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('inventory.category')}</label>
                  <input
                    type="text"
                    {...listingForm.register('category')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {listingForm.formState.errors.category && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('marketplace.listingType')}</label>
                  <select
                    {...listingForm.register('listingType')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="wholesale">Wholesale</option>
                    <option value="agricultural">Agricultural</option>
                    <option value="industrial">Industrial</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('inventory.unit')}</label>
                  <input
                    type="text"
                    {...listingForm.register('unit')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {listingForm.formState.errors.unit && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('marketplace.unitPrice')}</label>
                  <input
                    type="number"
                    step="0.01"
                    {...listingForm.register('unitPrice', { valueAsNumber: true })}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {listingForm.formState.errors.unitPrice && (
                    <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('marketplace.availableQty')}</label>
                  <input
                    type="number"
                    {...listingForm.register('availableQty', { valueAsNumber: true })}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {listingForm.formState.errors.availableQty && (
                    <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('marketplace.minOrderQty')}</label>
                  <input
                    type="number"
                    {...listingForm.register('minOrderQty', { valueAsNumber: true })}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {listingForm.formState.errors.minOrderQty && (
                    <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('marketplace.sellerName')}</label>
                  <input
                    type="text"
                    {...listingForm.register('sellerName')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {listingForm.formState.errors.sellerName && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('marketplace.originCountry')}</label>
                  <select
                    {...listingForm.register('originCountry')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {GLOBAL_COUNTRIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setListingModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className={`px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-50 ${mktTheme.primaryBtn}`}
                >
                  {busy ? '...' : t('common.save')}
                </button>
              </div>
            </form>
            </div>
          </div>
        </div>
      )}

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
    </div>
  );
}
