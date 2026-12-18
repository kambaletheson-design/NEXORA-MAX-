import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  BadgeCheck,
  Building2,
  Check,
  Film,
  Handshake,
  MapPin,
  MessageCircle,
  MessageSquarePlus,
  Package,
  ShieldCheck,
  ShoppingBag,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import {
  formatMoneyCompact,
  isSafeHttpUrl,
  SOCIAL_CATEGORIES,
} from '../../../shared/nexoraSocialEngine';
import { uploadSocialImage, uploadBlobWithProgress } from '../../lib/mediaOptimizer';
import { optimizeImageForUpload } from '../../lib/imageOptimizer';
import { buildBusinessMediaPath } from '../../lib/storageUpload';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import {
  acceptConnectRequest,
  removeConnectionOrCancelRequest,
  resolveConnectionRelationship,
  sendConnectRequest,
  subscribeMyConnectRequests,
} from '../../services/connectService';
import {
  adminSetSocialBusinessVerified,
  fetchSocialFollowersForOwner,
  fetchSocialFollowingForUser,
  upsertSocialBusinessProfile,
} from '../../services/nexoraSocialService';
import type {
  Business,
  ConnectRequestRecord,
  MarketplaceListing,
  MessagingProfile,
  SocialBusinessProfile,
  SocialFollow,
  SocialPost,
  SocialProductItem,
} from '../../types/domain';
import { SocialVideoPlayer } from './SocialVideoPlayer';
import { SellerReviewsSection } from '../marketplace/SellerReviewsSection';

interface SocialBusinessProfileModalProps {
  profile: SocialBusinessProfile | null;
  fallbackBusinessName?: string;
  businessId: string;
  posts: SocialPost[];
  currentUid: string;
  activeBusiness: Business | null;
  isAdmin: boolean;
  isFollowing: boolean;
  initialEditMode?: boolean;
  onClose: () => void;
  onProfileSaved: (saved: SocialBusinessProfile) => void;
  onToggleFollow: (business: { id: string; name: string; ownerId: string }) => void;
  onInquireBusiness: (profile: SocialBusinessProfile) => void;
  onViewProduct: (post: SocialPost, product: SocialProductItem) => void;
  onOpenListing?: (listing: MarketplaceListing) => void;
}

export function SocialBusinessProfileModal({
  profile,
  fallbackBusinessName,
  businessId,
  posts,
  currentUid,
  activeBusiness,
  isAdmin,
  isFollowing,
  initialEditMode = false,
  onClose,
  onProfileSaved,
  onToggleFollow,
  onInquireBusiness,
  onViewProduct,
  onOpenListing,
}: SocialBusinessProfileModalProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isOwner = Boolean(
    (profile && profile.ownerId === currentUid) ||
      (activeBusiness && activeBusiness.id === businessId && activeBusiness.ownerId === currentUid),
  );

  const [editMode, setEditMode] = useState(initialEditMode && isOwner);
  const [tab, setTab] = useState<'catalog' | 'listings' | 'videos' | 'posts' | 'reviews'>('catalog');
  const [ownerPublicProfile, setOwnerPublicProfile] = useState<MessagingProfile | null>(null);
  const [sellerListings, setSellerListings] = useState<MarketplaceListing[]>([]);
  const [connectRequests, setConnectRequests] = useState<ConnectRequestRecord[]>([]);
  const [connectBusy, setConnectBusy] = useState(false);

  const [businessName, setBusinessName] = useState(
    profile?.businessName || fallbackBusinessName || activeBusiness?.name || '',
  );
  const [bio, setBio] = useState(profile?.bio || '');
  const [category, setCategory] = useState(profile?.category || SOCIAL_CATEGORIES[0]);
  const [location, setLocation] = useState(
    profile?.location || activeBusiness?.country || '',
  );
  const [country, setCountry] = useState(profile?.country || activeBusiness?.country || '');
  const [logoUrl, setLogoUrl] = useState(profile?.logoUrl || '');
  const [coverUrl, setCoverUrl] = useState(profile?.coverUrl || '');
  const [contactPhone, setContactPhone] = useState(profile?.contactPhone || '');
  const [contactWhatsApp, setContactWhatsApp] = useState(profile?.contactWhatsApp || '');
  const [contactEmail, setContactEmail] = useState(profile?.contactEmail || '');
  const [showContactPublicly, setShowContactPublicly] = useState(
    profile?.showContactPublicly ?? false,
  );
  const [inquiryEnabled, setInquiryEnabled] = useState(profile?.inquiryEnabled ?? true);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [logoFailed, setLogoFailed] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);
  const [followDrawer, setFollowDrawer] = useState<'followers' | 'following' | null>(null);
  const [followList, setFollowList] = useState<SocialFollow[]>([]);
  const [followLoading, setFollowLoading] = useState(false);

  const resolvedOwnerId =
    profile?.ownerId ||
    posts.find((p) => p.businessId === businessId)?.ownerId ||
    (isOwner ? currentUid : '');

  useEffect(() => {
    if (!currentUid) return;
    const unsub = subscribeMyConnectRequests(currentUid, setConnectRequests);
    return () => unsub();
  }, [currentUid]);

  useEffect(() => {
    let cancelled = false;
    if (resolvedOwnerId) {
      void getDoc(doc(db, 'messaging_profiles', resolvedOwnerId))
        .then((snap) => {
          if (!cancelled && snap.exists()) {
            setOwnerPublicProfile(snap.data() as MessagingProfile);
          }
        })
        .catch(() => undefined);
    }
    if (businessId) {
      void getDocs(
        query(
          collection(db, 'marketplace_listings'),
          where('businessId', '==', businessId),
          limit(30),
        ),
      )
        .then((snap) => {
          if (!cancelled) {
            const rows = snap.docs
              .map((d) => ({ ...(d.data() as MarketplaceListing), id: d.id }))
              .filter((item) => item.status === 'active' && item.moderationStatus !== 'removed');
            setSellerListings(rows);
          }
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [resolvedOwnerId, businessId]);

  const connectionRel = resolveConnectionRelationship(
    connectRequests,
    currentUid,
    resolvedOwnerId,
  );

  const handleConnectAction = async () => {
    if (!currentUid || !resolvedOwnerId || resolvedOwnerId === currentUid) return;
    setConnectBusy(true);
    setErrorMsg('');
    try {
      if (connectionRel.state === 'incoming_pending' && connectionRel.request) {
        await acceptConnectRequest({
          requestId: connectionRel.request.id,
          responderUid: currentUid,
          responderName: activeBusiness?.name || 'NEXORA Member',
          responderBusinessName: activeBusiness?.name,
        });
      } else if (
        (connectionRel.state === 'outgoing_pending' || connectionRel.state === 'connected') &&
        connectionRel.request
      ) {
        await removeConnectionOrCancelRequest(connectionRel.request.id);
      } else {
        await sendConnectRequest({
          requesterUid: currentUid,
          requesterName: activeBusiness?.name || 'NEXORA Member',
          requesterBusinessName: activeBusiness?.name,
          recipientUid: resolvedOwnerId,
          recipientName: ownerPublicProfile?.displayName || displayName,
          recipientPhotoUrl: ownerPublicProfile?.photoUrl,
          recipientBusinessName: displayName,
        });
      }
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setConnectBusy(false);
    }
  };

  const openFollowList = async (mode: 'followers' | 'following') => {
    setFollowDrawer(mode);
    setFollowLoading(true);
    setErrorMsg('');
    try {
      if (mode === 'followers') {
        const ownerId = profile?.ownerId || (isOwner ? currentUid : '');
        const rows = await fetchSocialFollowersForOwner(businessId, ownerId);
        setFollowList(rows);
      } else {
        const rows = await fetchSocialFollowingForUser(currentUid);
        setFollowList(rows);
      }
    } catch (err) {
      setFollowList([]);
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setFollowLoading(false);
    }
  };

  const bizPosts = posts.filter((p) => p.businessId === businessId && p.moderationStatus === 'active');
  const bizVideos = bizPosts.filter((p) => p.type === 'video');
  const catalogItems: Array<{ post: SocialPost; product: SocialProductItem }> = [];
  for (const p of bizPosts) {
    for (const prod of p.products || []) {
      catalogItems.push({ post: p, product: prod });
    }
  }

  const displayName = profile?.businessName || fallbackBusinessName || bizPosts[0]?.businessName || 'Business Profile';
  const safeLogo = !logoFailed && isSafeHttpUrl(profile?.logoUrl || logoUrl)
    ? (profile?.logoUrl || logoUrl)!.trim()
    : '';
  const safeCover = !coverFailed && isSafeHttpUrl(coverUrl || profile?.coverUrl)
    ? (coverUrl || profile?.coverUrl)!.trim()
    : '';

  const handleLogoUpload = async (file: File | null) => {
    if (!file) return;
    setUploadingLogo(true);
    setErrorMsg('');
    try {
      const uploaded = await uploadSocialImage(currentUid, file, 'logos');
      setLogoUrl(uploaded.mediaUrl);
      setLogoFailed(false);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleCoverUpload = async (file: File | null) => {
    if (!file || !activeBusiness) return;
    setUploadingCover(true);
    setErrorMsg('');
    try {
      const optimized = await optimizeImageForUpload(file, {
        maxDimension: 1440,
        quality: 0.82,
        preferWebp: true,
      });
      const path = buildBusinessMediaPath(
        currentUid,
        activeBusiness.id,
        'covers',
        optimized.fileName || 'cover.webp',
      );
      const url = await uploadBlobWithProgress(
        path,
        optimized.blob,
        optimized.mimeType || 'image/webp',
        undefined,
        { expectedUid: currentUid },
      );
      setCoverUrl(url);
      setCoverFailed(false);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setUploadingCover(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusiness) return;
    setSaving(true);
    setErrorMsg('');
    try {
      const saved = await upsertSocialBusinessProfile({
        businessId: activeBusiness.id,
        ownerId: currentUid,
        businessName: businessName || activeBusiness.name,
        logoUrl,
        coverUrl,
        bio,
        category,
        location: location || activeBusiness.country,
        country: country || activeBusiness.country,
        currency: activeBusiness.currency,
        contactPhone,
        contactWhatsApp,
        contactEmail,
        showContactPublicly,
        inquiryEnabled,
      });
      onProfileSaved(saved);
      setEditMode(false);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleAdminToggleVerify = async () => {
    if (!isAdmin || !profile) return;
    setVerifying(true);
    try {
      const next = !profile.verified;
      await adminSetSocialBusinessVerified(profile.businessId, next);
      onProfileSaved({ ...profile, verified: next });
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={displayName}
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Top Bar */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Building2 className="w-4 h-4 text-teal-600 shrink-0" />
            <h2 className="text-base font-display font-bold truncate">{displayName}</h2>
            {profile?.verified && (
              <BadgeCheck
                className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0"
                aria-label={t('social.verifiedBadge')}
              />
            )}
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

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {editMode && isOwner ? (
            <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-3.5">
              {/* Cover Photo Upload */}
              <div className="space-y-2">
                <div className="relative h-28 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  {safeCover ? (
                    <img
                      src={safeCover}
                      alt={businessName}
                      referrerPolicy="no-referrer"
                      onError={() => setCoverFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-xs text-slate-400">
                      {t('marketplace.coverPhotoLabel', 'Business Cover Photo')}
                    </div>
                  )}
                  <label className="absolute bottom-2 end-2 inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg bg-slate-950/75 text-white text-xs font-semibold cursor-pointer hover:bg-slate-900">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingCover ? '...' : t('marketplace.uploadCoverBtn', 'Upload Cover')}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => void handleCoverUpload(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div className="flex items-center gap-4">
                <div className="w-16 h-16 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center shrink-0">
                  {safeLogo ? (
                    <img
                      src={safeLogo}
                      alt={businessName}
                      referrerPolicy="no-referrer"
                      onError={() => setLogoFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Building2 className="w-6 h-6 text-slate-400" />
                  )}
                </div>
                <label className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                  <Upload className="w-3.5 h-3.5 text-teal-600" />
                  <span>{uploadingLogo ? 'Uploading...' : t('social.profileModal.logoUpload')}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => void handleLogoUpload(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </label>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Business Display Name
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {t('social.profileModal.bioLabel')}
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Describe what your business supplies, wholesale MOQs, or delivery coverage..."
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {t('social.composer.categoryLabel')}
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    {SOCIAL_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {t('social.composer.locationLabel')}
                  </label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {t('social.composer.countryLabel')}
                  </label>
                  <input
                    type="text"
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {t('marketplace.phoneLabel', 'Phone')}
                  </label>
                  <input
                    type="tel"
                    maxLength={40}
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder="+255..."
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    WhatsApp
                  </label>
                  <input
                    type="tel"
                    maxLength={40}
                    value={contactWhatsApp}
                    onChange={(e) => setContactWhatsApp(e.target.value)}
                    placeholder="+255..."
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    maxLength={160}
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="sales@business.com"
                    className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={showContactPublicly}
                  onChange={(e) => setShowContactPublicly(e.target.checked)}
                  className="rounded border-slate-300 text-teal-600"
                />
                <span>{t('marketplace.showContactPrivacy', 'Show contact info publicly on business profile')}</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={inquiryEnabled}
                  onChange={(e) => setInquiryEnabled(e.target.checked)}
                  className="rounded border-slate-300 text-teal-600"
                />
                <span>{t('social.profileModal.inquiryToggle')}</span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <Link
                  to="/settings/profile"
                  onClick={onClose}
                  className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline"
                >
                  {t('social.unified.managePersonalProfile', 'Manage Personal Profile & Avatar')}
                </Link>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditMode(false)}
                    className="px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 min-h-[42px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {saving ? '...' : t('social.profileModal.saveProfile')}
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <>
              {/* Cover Banner */}
              {safeCover && (
                <div className="h-32 sm:h-40 w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 -mt-1">
                  <img
                    src={safeCover}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    onError={() => setCoverFailed(true)}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              {/* Profile Overview */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="w-16 h-16 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center shrink-0">
                    {safeLogo ? (
                      <img
                        src={safeLogo}
                        alt={displayName}
                        referrerPolicy="no-referrer"
                        onError={() => setLogoFailed(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Building2 className="w-7 h-7 text-slate-400" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h3 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
                        {displayName}
                      </h3>
                      {profile?.verified && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-400">
                          <BadgeCheck className="w-4 h-4" />
                          {t('social.verifiedBadge')}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                      <span>{profile?.category || bizPosts[0]?.category || 'Retail'}</span>
                      {' · '}
                      <MapPin className="w-3.5 h-3.5 inline" />
                      <span>
                        {profile?.location || bizPosts[0]?.location || 'HQ'},{' '}
                        {profile?.country || bizPosts[0]?.country || 'Global'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-slate-700 dark:text-slate-300 font-mono-tabular mt-1.5">
                      {isOwner || isAdmin ? (
                        <button
                          type="button"
                          onClick={() => void openFollowList('followers')}
                          className="underline decoration-dotted underline-offset-2 hover:text-teal-700 dark:hover:text-teal-400"
                        >
                          {t('social.followersCount', { count: profile?.followerCount || 0 })}
                        </button>
                      ) : (
                        <span>{t('social.followersCount', { count: profile?.followerCount || 0 })}</span>
                      )}
                      {isOwner && (
                        <>
                          <span>·</span>
                          <button
                            type="button"
                            onClick={() => void openFollowList('following')}
                            className="underline decoration-dotted underline-offset-2 hover:text-teal-700 dark:hover:text-teal-400"
                          >
                            {t('social.profileModal.followingList')}
                          </button>
                        </>
                      )}
                      <span>·</span>
                      <span>{bizPosts.length} posts</span>
                    </div>
                    {(profile?.showContactPublicly || isOwner) &&
                      (profile?.contactPhone || profile?.contactWhatsApp || profile?.contactEmail) && (
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                          {profile.contactPhone && (
                            <a
                              href={`tel:${profile.contactPhone.replace(/[^\d+]/g, '')}`}
                              className="hover:text-teal-700 dark:hover:text-teal-400 underline decoration-dotted underline-offset-2"
                            >
                              {profile.contactPhone}
                            </a>
                          )}
                          {profile.contactWhatsApp && (
                            <a
                              href={`https://wa.me/${profile.contactWhatsApp.replace(/[^\d]/g, '')}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="hover:text-emerald-700 dark:hover:text-emerald-400 underline decoration-dotted underline-offset-2"
                            >
                              WhatsApp
                            </a>
                          )}
                          {profile.contactEmail && (
                            <a
                              href={`mailto:${profile.contactEmail.trim()}`}
                              className="hover:text-teal-700 dark:hover:text-teal-400 underline decoration-dotted underline-offset-2 truncate max-w-[220px]"
                            >
                              {profile.contactEmail}
                            </a>
                          )}
                          {isOwner && !profile.showContactPublicly && (
                            <span className="text-[11px] text-slate-400">
                              ({t('marketplace.privateContactHint', 'Hidden from public')})
                            </span>
                          )}
                        </div>
                      )}
                    {followDrawer && (
                      <div className="mt-3 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                            <Users className="w-3.5 h-3.5 text-teal-600" />
                            {followDrawer === 'followers'
                              ? t('social.profileModal.followersList')
                              : t('social.profileModal.followingList')}
                          </span>
                          <button
                            type="button"
                            onClick={() => setFollowDrawer(null)}
                            className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                            aria-label={t('common.close')}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {followLoading ? (
                          <div className="text-xs text-slate-500 py-2">...</div>
                        ) : followList.length === 0 ? (
                          <div className="text-xs text-slate-500 py-1">
                            {followDrawer === 'followers'
                              ? t('social.profileModal.noFollowers')
                              : t('social.profileModal.noFollowing')}
                          </div>
                        ) : (
                          <ul className="max-h-40 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-700/70">
                            {followList.map((f) => (
                              <li
                                key={f.id}
                                className="py-1.5 flex items-center justify-between gap-2 text-xs"
                              >
                                <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                  {followDrawer === 'followers' ? f.followerName : f.businessName}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                    {ownerPublicProfile && (
                      <div className="mt-2.5 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                        <div className="w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden flex items-center justify-center text-[10px] font-bold shrink-0">
                          {isSafeHttpUrl(ownerPublicProfile.photoUrl) ? (
                            <img
                              src={ownerPublicProfile.photoUrl!}
                              alt={ownerPublicProfile.displayName}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            ownerPublicProfile.displayName.slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {ownerPublicProfile.displayName}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="text-[11px] text-slate-500 truncate">
                          {t(`roles.${ownerPublicProfile.role}`, ownerPublicProfile.role)}
                        </span>
                      </div>
                    )}
                    {profile?.bio && (
                      <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
                        {profile.bio}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {isOwner ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setEditMode(true)}
                        className="px-4 min-h-[40px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold"
                      >
                        Edit Storefront
                      </button>
                      <Link
                        to="/settings/profile"
                        onClick={onClose}
                        className="px-3.5 min-h-[40px] inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        {t('more.items.profileSettings', 'My Profile')}
                      </Link>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onToggleFollow({
                            id: profile?.businessId || businessId,
                            name: displayName,
                            ownerId: resolvedOwnerId,
                          })
                        }
                        className={`inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl text-xs font-semibold ${
                          isFollowing
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                            : 'bg-slate-900 dark:bg-teal-600 text-white'
                        }`}
                      >
                        {isFollowing ? (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>{t('social.followingBtn')}</span>
                          </>
                        ) : (
                          <>
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>{t('social.followBtn')}</span>
                          </>
                        )}
                      </button>

                      {resolvedOwnerId && resolvedOwnerId !== currentUid && (
                        <button
                          type="button"
                          disabled={connectBusy}
                          onClick={() => void handleConnectAction()}
                          className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl border text-xs font-semibold transition-colors ${
                            connectionRel.state === 'connected'
                              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                              : connectionRel.state === 'incoming_pending'
                                ? 'border-teal-600 bg-teal-600 text-white'
                                : connectionRel.state === 'outgoing_pending'
                                  ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                                  : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {connectionRel.state === 'connected' ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>{t('connect.connectedBadge', 'Connected')}</span>
                            </>
                          ) : connectionRel.state === 'incoming_pending' ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>{t('connect.acceptBtn', 'Accept Connect')}</span>
                            </>
                          ) : connectionRel.state === 'outgoing_pending' ? (
                            <>
                              <Handshake className="w-3.5 h-3.5" />
                              <span>{t('connect.pendingBtn', 'Request Sent')}</span>
                            </>
                          ) : (
                            <>
                              <Handshake className="w-3.5 h-3.5" />
                              <span>{t('connect.connectBtn', 'Connect')}</span>
                            </>
                          )}
                        </button>
                      )}

                      {resolvedOwnerId && resolvedOwnerId !== currentUid && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            navigate(`/messages?dm=${encodeURIComponent(resolvedOwnerId)}&from=social`);
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <MessageCircle className="w-3.5 h-3.5 text-teal-600" />
                          <span>{t('messages.messageBtn', 'Message')}</span>
                        </button>
                      )}

                      {profile?.inquiryEnabled !== false && profile && (
                        <button
                          type="button"
                          onClick={() => onInquireBusiness(profile)}
                          className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <MessageSquarePlus className="w-3.5 h-3.5" />
                          <span>{t('social.inquireBtn')}</span>
                        </button>
                      )}
                    </>
                  )}

                  {isAdmin && profile && (
                    <button
                      type="button"
                      disabled={verifying}
                      onClick={() => void handleAdminToggleVerify()}
                      className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-xl border border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 text-xs font-semibold"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>
                        {profile.verified
                          ? t('social.profileModal.unverifyAdminBtn')
                          : t('social.profileModal.verifyAdminBtn')}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {/* Storefront Content Tabs */}
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2 overflow-x-auto">
                {(
                  [
                    { id: 'catalog', label: `${t('social.profileModal.catalogTab')} (${catalogItems.length})` },
                    { id: 'listings', label: `${t('marketplace.listingsTab', 'Listings')} (${sellerListings.length})` },
                    { id: 'videos', label: `${t('social.profileModal.videosTab')} (${bizVideos.length})` },
                    { id: 'posts', label: `${t('social.profileModal.postsTab')} (${bizPosts.length})` },
                    { id: 'reviews', label: 'Reviews' },
                  ] as const
                ).map((tb) => (
                  <button
                    key={tb.id}
                    type="button"
                    onClick={() => setTab(tb.id)}
                    className={`px-3 min-h-[36px] rounded-lg text-xs font-semibold whitespace-nowrap ${
                      tab === tb.id
                        ? 'bg-slate-900 dark:bg-teal-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {tb.label}
                  </button>
                ))}
              </div>

              {tab === 'catalog' && (
                catalogItems.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    No catalog items published yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {catalogItems.map(({ post, product }) => (
                      <button
                        key={`${post.id}_${product.id}`}
                        type="button"
                        onClick={() => onViewProduct(post, product)}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-teal-500/60 bg-slate-50/70 dark:bg-slate-800/50 flex items-center gap-3 text-start"
                      >
                        <div className="w-12 h-12 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
                          {isSafeHttpUrl(product.imageUrl) ? (
                            <img
                              src={product.imageUrl!}
                              alt={product.name}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Package className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {product.name}
                          </div>
                          <div className="text-xs font-bold font-mono-tabular text-teal-700 dark:text-teal-400">
                            {formatMoneyCompact(product.price, product.currency)}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )
              )}

              {tab === 'listings' && (
                sellerListings.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    {t('marketplace.noSellerListings', 'No active marketplace listings yet.')}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {sellerListings.map((item) => {
                      const thumb = item.thumbnailUrl || item.imageUrls?.[0];
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            if (onOpenListing) {
                              onOpenListing(item);
                            } else {
                              onClose();
                              navigate('/marketplace?tab=listings');
                            }
                          }}
                          className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-teal-500/60 bg-slate-50/70 dark:bg-slate-800/50 flex items-center gap-3 text-start"
                        >
                          <div className="w-12 h-12 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
                            {isSafeHttpUrl(thumb) ? (
                              <img
                                src={thumb!}
                                alt={item.title}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <ShoppingBag className="w-4 h-4 text-slate-400" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {item.title}
                            </div>
                            <div className="text-xs font-bold font-mono-tabular text-teal-700 dark:text-teal-400">
                              {formatMoneyCompact(item.unitPrice, item.currency || 'USD')} / {item.unit}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {item.category} · {item.originCountry}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )
              )}

              {tab === 'videos' && (
                bizVideos.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    No business videos published yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {bizVideos.map((v) => (
                      <div key={v.id} className="space-y-1.5">
                        <SocialVideoPlayer
                          src={v.mediaUrl}
                          posterUrl={v.posterUrl}
                          durationSec={v.videoDurationSec}
                          caption={v.caption}
                          compact
                        />
                        <div className="text-xs font-medium truncate text-slate-700 dark:text-slate-200">
                          {v.caption}
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}

              {tab === 'posts' && (
                bizPosts.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    No posts published yet.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {bizPosts.map((p) => (
                      <div
                        key={p.id}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span className="inline-flex items-center gap-1 capitalize">
                            {p.type === 'video' && <Film className="w-3 h-3" />}
                            {p.type.replace('_', ' ')}
                          </span>
                          <span className="font-mono-tabular">
                            {p.likesCount || 0} likes · {p.commentsCount || 0} comments
                          </span>
                        </div>
                        <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {p.caption}
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}

              {tab === 'reviews' && (
                <SellerReviewsSection
                  businessId={businessId}
                  businessOwnerId={profile?.ownerId || (isOwner ? currentUid : '')}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
