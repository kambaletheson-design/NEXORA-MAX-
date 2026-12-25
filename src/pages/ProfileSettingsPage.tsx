import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  ImagePlus,
  KeyRound,
  Lock,
  LogOut,
  MapPin,
  Phone,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { CurrencySelector } from '../components/ui/CurrencySelector';
import { ModuleHeader, StatusBadge } from '../components/ui/ModuleChrome';
import { NotificationPreferences } from '../components/ui/NotificationPreferences';
import { TimezoneSelector } from '../components/ui/TimezoneSelector';
import { BusinessAvatar } from '../components/business/BusinessAvatar';
import { BusinessStaffSection } from '../components/business/BusinessStaffSection';
import { CompanyManagementCard } from '../components/business/CompanyManagementCard';
import { ReferralInviteCard } from '../components/settings/ReferralInviteCard';
import { getModuleTheme } from '../lib/moduleTheme';
import { formatLiveTimezoneClock } from '../lib/format';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import {
  removeUserProfilePhoto,
  updateBusinessSettingsPartial,
  updateBusinessWorkspace,
  uploadBusinessLogoFile,
  uploadUserProfilePhoto,
  upsertUserProfile,
} from '../services/firestoreService';
import { syncMessagingProfilePresence } from '../services/messagingService';
import {
  deleteUserAccountAndWorkspaceData,
  exportOwnerWorkspaceData,
  getEnrolledMfaInfo,
} from '../services/privacyService';
import { ProfilePhotoPicker } from '../components/profile/ProfilePhotoPicker';
import { ProfileWelcomeCard } from '../components/profile/ProfileWelcomeCard';
import { FEATURE_FLAGS } from '../config/featureFlags';
import {
  PROFILE_LIMITS,
  resolveProfileWelcomeDisplay,
} from '../lib/profileCustomization';
import {
  DATE_FORMATS,
  DEFAULT_BUSINESS_NOTIFICATIONS,
  GLOBAL_COUNTRIES,
  LANGUAGE_OPTIONS,
  NUMBER_FORMATS,
  type BusinessNotifications,
  type DateFormatOption,
  type NumberFormatLocale,
  type SupportedCurrency,
  type SupportedLanguage,
} from '../types/domain';

const profileSchema = z.object({
  displayName: z.string().trim().min(2).max(100),
  businessName: z.string().trim().max(120).optional(),
  tagline: z.string().trim().max(160).optional(),
  phone: z.string().max(40).optional(),
  language: z.enum([
    'en',
    'sw',
    'fr',
    'ar',
    'es',
    'pt',
    'de',
    'zh',
    'ja',
    'hi',
    'it',
    'ru',
    'tr',
    'id',
    'ko',
  ]),
});

const businessSchema = z.object({
  name: z.string().trim().min(2).max(120),
  industry: z.string().trim().min(2).max(80),
  country: z.string().trim().min(2).max(80),
  currency: z.enum([
    'TZS', 'KES', 'UGX', 'RWF', 'BIF', 'CDF', 'SSP', 'SOS', 'ZAR', 'NGN', 'GHS', 'EGP',
    'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY', 'CNY', 'AED', 'SAR', 'INR', 'BRL', 'MXN',
  ]),
  language: z.enum([
    'en',
    'sw',
    'fr',
    'ar',
    'es',
    'pt',
    'de',
    'zh',
    'ja',
    'hi',
    'it',
    'ru',
    'tr',
    'id',
    'ko',
  ]),
  timezone: z.string().trim().min(2).max(64),
  dateFormat: z.enum(['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY', 'DD MMM YYYY']),
  numberFormat: z.enum(['en-US', 'de-DE', 'fr-FR', 'en-IN', 'ar-EG']),
  taxRate: z.number().min(0).max(100),
  lowStockThreshold: z.number().int().min(0).max(100000),
  phone: z.string().max(40).optional(),
  location: z.string().max(140).optional(),
  logoUrl: z.string().max(1500).optional(),
  status: z.enum(['active', 'inactive', 'archived']),
});

type SettingsSection =
  | 'all'
  | 'profile'
  | 'business'
  | 'currency'
  | 'timezone'
  | 'language'
  | 'notifications'
  | 'referrals'
  | 'account'
  | 'security';

export function ProfileSettingsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    user,
    profile,
    privateInfo,
    businesses,
    activeBusiness,
    isActiveBusinessOwner,
    canAccessModule,
    language,
    changeLanguage,
    updateActiveBusinessSettings,
    idleTimeoutMinutes,
    setIdleTimeoutMinutes,
    loginActivity,
    fmtDateTime,
    logout,
  } = useAuth();

  const [profileSaved, setProfileSaved] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [bizSaved, setBizSaved] = useState(false);
  const [bizError, setBizError] = useState<string | null>(null);
  const [instantMsg, setInstantMsg] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [bizBusy, setBizBusy] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoUploadPct, setLogoUploadPct] = useState(0);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string>(profile?.photoUrl || user?.photoURL || '');
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarUploadPct, setAvatarUploadPct] = useState(0);
  const [avatarUploadSuccess, setAvatarUploadSuccess] = useState(false);
  const [avatarUploadError, setAvatarUploadError] = useState<string | null>(null);
  const [privacyMsg, setPrivacyMsg] = useState<string | null>(null);
  const [privacyError, setPrivacyError] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState<'json' | 'csv' | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);

  const sectionParam = (searchParams.get('section') as SettingsSection) || 'all';

  const profileForm = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      displayName: profile?.displayName || user?.displayName || '',
      businessName: activeBusiness?.name || profile?.businessName || '',
      tagline: profile?.tagline || '',
      phone: privateInfo?.phone || '',
      language,
    },
  });

  const bizForm = useForm<z.infer<typeof businessSchema>>({
    resolver: zodResolver(businessSchema),
    defaultValues: {
      name: activeBusiness?.name || '',
      industry: activeBusiness?.industry || '',
      country: activeBusiness?.country || '',
      currency: activeBusiness?.currency || 'TZS',
      language: activeBusiness?.language || language,
      timezone: activeBusiness?.timezone || 'Africa/Dar_es_Salaam',
      dateFormat: activeBusiness?.dateFormat || 'YYYY-MM-DD',
      numberFormat: activeBusiness?.numberFormat || 'en-US',
      taxRate: activeBusiness?.taxRate ?? 0,
      lowStockThreshold: activeBusiness?.lowStockThreshold ?? 10,
      phone: activeBusiness?.phone || '',
      location: activeBusiness?.location || '',
      logoUrl: activeBusiness?.logoUrl || '',
      status: activeBusiness?.status || 'active',
    },
  });

  useEffect(() => {
    setAvatarUrl(profile?.photoUrl || user?.photoURL || '');
  }, [profile?.photoUrl, user?.photoURL]);

  useEffect(() => {
    profileForm.reset({
      displayName: profile?.displayName || user?.displayName || '',
      businessName: activeBusiness?.name || profile?.businessName || '',
      tagline: profile?.tagline || '',
      phone: privateInfo?.phone || '',
      language,
    });
  }, [
    profile?.displayName,
    profile?.businessName,
    profile?.tagline,
    activeBusiness?.name,
    privateInfo?.phone,
    language,
    user?.displayName,
    profileForm,
  ]);

  useEffect(() => {
    if (!activeBusiness) return;
    bizForm.reset({
      name: activeBusiness.name,
      industry: activeBusiness.industry,
      country: activeBusiness.country,
      currency: activeBusiness.currency,
      language: activeBusiness.language || language,
      timezone: activeBusiness.timezone || 'Africa/Dar_es_Salaam',
      dateFormat: activeBusiness.dateFormat || 'YYYY-MM-DD',
      numberFormat: activeBusiness.numberFormat || 'en-US',
      taxRate: activeBusiness.taxRate ?? 0,
      lowStockThreshold: activeBusiness.lowStockThreshold ?? 10,
      phone: activeBusiness.phone || '',
      location: activeBusiness.location || '',
      logoUrl: activeBusiness.logoUrl || '',
      status: activeBusiness.status || 'active',
    });
  }, [
    activeBusiness?.id,
    activeBusiness?.name,
    activeBusiness?.industry,
    activeBusiness?.country,
    activeBusiness?.currency,
    activeBusiness?.language,
    activeBusiness?.timezone,
    activeBusiness?.dateFormat,
    activeBusiness?.numberFormat,
    activeBusiness?.taxRate,
    activeBusiness?.lowStockThreshold,
    activeBusiness?.phone,
    activeBusiness?.location,
    activeBusiness?.logoUrl,
    activeBusiness?.status,
    bizForm,
  ]);

  useEffect(() => {
    if (!sectionParam || sectionParam === 'all') return;
    const targetId =
      sectionParam === 'account'
        ? 'section-account'
        : sectionParam === 'security'
          ? 'section-security'
          : sectionParam === 'notifications'
            ? 'section-notifications'
            : sectionParam === 'referrals'
              ? 'section-referrals'
              : 'section-business';
    const el = document.getElementById(targetId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [sectionParam]);

  const watchedCurrency = (bizForm.watch('currency') || activeBusiness?.currency || 'TZS') as SupportedCurrency;
  const watchedTimezone = bizForm.watch('timezone') || activeBusiness?.timezone || 'UTC';
  const watchedNumberFormat = (bizForm.watch('numberFormat') || 'en-US') as NumberFormatLocale;
  const [liveTime, setLiveTime] = useState(() =>
    formatLiveTimezoneClock(watchedTimezone, watchedNumberFormat),
  );

  useEffect(() => {
    setLiveTime(formatLiveTimezoneClock(watchedTimezone, watchedNumberFormat));
    const timer = window.setInterval(() => {
      setLiveTime(formatLiveTimezoneClock(watchedTimezone, watchedNumberFormat));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [watchedTimezone, watchedNumberFormat]);

  if (!user || !profile || !activeBusiness) return null;

  const notifications: BusinessNotifications = {
    ...DEFAULT_BUSINESS_NOTIFICATIONS,
    ...(activeBusiness.notifications || {}),
  };

  const handleInstantCurrencyChange = async (cur: SupportedCurrency) => {
    setBizError(null);
    setInstantMsg(null);
    bizForm.setValue('currency', cur, { shouldDirty: true });
    try {
      await updateActiveBusinessSettings({ currency: cur });
      setInstantMsg(`${t('settings.instantSaved')} (${cur})`);
    } catch (err) {
      setBizError(getFriendlyErrorMessage(err));
    }
  };

  const handleInstantTimezoneChange = async (tz: string) => {
    setBizError(null);
    setInstantMsg(null);
    bizForm.setValue('timezone', tz, { shouldDirty: true });
    try {
      await updateActiveBusinessSettings({ timezone: tz });
      setInstantMsg(`${t('settings.instantSaved')} (${tz})`);
    } catch (err) {
      setBizError(getFriendlyErrorMessage(err));
    }
  };

  const handleInstantBusinessLanguage = async (lang: SupportedLanguage) => {
    setBizError(null);
    setInstantMsg(null);
    bizForm.setValue('language', lang, { shouldDirty: true });
    profileForm.setValue('language', lang, { shouldDirty: true });
    try {
      await changeLanguage(lang);
      await updateActiveBusinessSettings({ language: lang });
      setInstantMsg(t('settings.instantSaved'));
    } catch (err) {
      setBizError(getFriendlyErrorMessage(err));
    }
  };

  const handleInstantDateFormat = async (dateFormat: DateFormatOption) => {
    setBizError(null);
    setInstantMsg(null);
    bizForm.setValue('dateFormat', dateFormat, { shouldDirty: true });
    try {
      await updateActiveBusinessSettings({ dateFormat });
      setInstantMsg(`${t('settings.instantSaved')} (${dateFormat})`);
    } catch (err) {
      setBizError(getFriendlyErrorMessage(err));
    }
  };

  const handleInstantNumberFormat = async (numberFormat: NumberFormatLocale) => {
    setBizError(null);
    setInstantMsg(null);
    bizForm.setValue('numberFormat', numberFormat, { shouldDirty: true });
    try {
      await updateActiveBusinessSettings({ numberFormat });
      setInstantMsg(t('settings.instantSaved'));
    } catch (err) {
      setBizError(getFriendlyErrorMessage(err));
    }
  };

  const handleSaveProfile = async (values: z.infer<typeof profileSchema>) => {
    setProfileSaved(false);
    setProfileError(null);
    setProfileBusy(true);
    try {
      const cleanName = values.displayName.trim();
      const cleanBizName = values.businessName?.trim() || '';
      const cleanTagline = values.tagline?.trim() ?? '';
      await changeLanguage(values.language as SupportedLanguage);
      await upsertUserProfile({
        uid: user.uid,
        displayName: cleanName,
        email: user.email || privateInfo?.email || '',
        role: profile.role,
        language: values.language as SupportedLanguage,
        phone: values.phone?.trim(),
        tagline: cleanTagline,
        businessName: cleanBizName,
        isNewUser: false,
      });
      if (
        cleanBizName.length >= 2 &&
        activeBusiness &&
        (isActiveBusinessOwner || canAccessModule('settings')) &&
        cleanBizName !== activeBusiness.name
      ) {
        await updateBusinessSettingsPartial(
          activeBusiness,
          { name: cleanBizName },
          user.uid,
        );
        bizForm.setValue('name', cleanBizName);
      }
      await syncMessagingProfilePresence({
        uid: user.uid,
        displayName: cleanName,
        photoUrl: avatarUrl || profile?.photoUrl || user.photoURL || undefined,
        role: profile.role,
        businessName: cleanBizName || activeBusiness?.name,
        country: activeBusiness?.country,
        isOnline: true,
      }).catch(() => undefined);
      setProfileSaved(true);
    } catch (err) {
      setProfileError(getFriendlyErrorMessage(err));
    } finally {
      setProfileBusy(false);
    }
  };

  const handleAvatarFileSelected = async (file: File) => {
    if (!user || !FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD) return;
    setProfileSaved(false);
    setProfileError(null);
    setAvatarUploadSuccess(false);
    setAvatarUploadError(null);
    setAvatarUploading(true);
    setAvatarUploadPct(0);
    try {
      const uploadedPhotoUrl = await uploadUserProfilePhoto({
        uid: user.uid,
        file,
        onProgress: setAvatarUploadPct,
      });
      setAvatarUrl(uploadedPhotoUrl);
      setAvatarPreviewUrl(null);
      if (profile) {
        await syncMessagingProfilePresence({
          uid: user.uid,
          displayName: profile.displayName || user.displayName || user.email?.split('@')[0] || 'NEXORA User',
          photoUrl: uploadedPhotoUrl,
          role: profile.role,
          businessName: activeBusiness?.name,
          country: activeBusiness?.country,
          isOnline: true,
        }).catch(() => undefined);
      }
      setAvatarUploadSuccess(true);
      setProfileSaved(true);
    } catch (err) {
      const friendlyMsg = getFriendlyErrorMessage(err, { context: 'storage', language });
      setAvatarUploadError(friendlyMsg);
      throw err;
    } finally {
      setAvatarUploading(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!user || avatarUploading || !FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD) return;
    setProfileSaved(false);
    setProfileError(null);
    setAvatarUploadSuccess(false);
    setAvatarUploadError(null);
    try {
      await removeUserProfilePhoto(user.uid);
      setAvatarUrl('');
      setAvatarPreviewUrl(null);
      if (profile) {
        await syncMessagingProfilePresence({
          uid: user.uid,
          displayName: profile.displayName || user.displayName || user.email?.split('@')[0] || 'NEXORA User',
          photoUrl: undefined,
          role: profile.role,
          businessName: activeBusiness?.name,
          country: activeBusiness?.country,
          isOnline: true,
        }).catch(() => undefined);
      }
      setProfileSaved(true);
    } catch (err) {
      setAvatarUploadError(getFriendlyErrorMessage(err, { context: 'storage', language }));
    }
  };

  const canEditBusinessSettings = isActiveBusinessOwner || canAccessModule('settings');

  const handleBusinessLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD) return;
    const file = e.target.files?.[0];
    if (!file || !canEditBusinessSettings) return;
    setBizError(null);
    setLogoUploading(true);
    setLogoUploadPct(0);
    try {
      const uploadedUrl = await uploadBusinessLogoFile({
        uid: user.uid,
        businessId: activeBusiness.id,
        file,
        onProgress: setLogoUploadPct,
      });
      bizForm.setValue('logoUrl', uploadedUrl, { shouldDirty: true });
    } catch (err) {
      setBizError(getFriendlyErrorMessage(err, { context: 'storage', language }));
    } finally {
      setLogoUploading(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const handleSaveBusiness = async (values: z.infer<typeof businessSchema>) => {
    if (!canEditBusinessSettings) return;
    setBizSaved(false);
    setBizError(null);
    setInstantMsg(null);
    setBizBusy(true);
    try {
      await updateBusinessWorkspace(
        activeBusiness,
        {
          name: values.name.trim(),
          industry: values.industry.trim(),
          country: values.country.trim(),
          currency: values.currency as SupportedCurrency,
          language: values.language as SupportedLanguage,
          timezone: values.timezone,
          dateFormat: values.dateFormat as DateFormatOption,
          numberFormat: values.numberFormat as NumberFormatLocale,
          taxRate: values.taxRate,
          lowStockThreshold: values.lowStockThreshold,
          phone: values.phone?.trim() ?? '',
          location: values.location?.trim() ?? '',
          logoUrl: values.logoUrl?.trim() ?? '',
          status: values.status,
          notifications,
        },
        user.uid,
      );
      if (values.language !== language) {
        await changeLanguage(values.language as SupportedLanguage);
      }
      setBizSaved(true);
    } catch (err) {
      setBizError(getFriendlyErrorMessage(err));
    } finally {
      setBizBusy(false);
    }
  };

  const sectionTabs: Array<{ id: SettingsSection; label: string }> = [
    { id: 'all', label: t('common.all') },
    { id: 'profile', label: t('settings.myProfileTab') },
    { id: 'business', label: t('more.items.businessProfile') },
    { id: 'currency', label: t('more.items.currency') },
    { id: 'timezone', label: t('more.items.timezone') },
    { id: 'language', label: t('more.items.language') },
    { id: 'notifications', label: t('more.items.notifications') },
    { id: 'referrals', label: t('referrals.tabLabel') },
    { id: 'account', label: t('more.items.accountSettings') },
  ];

  const settingsTheme = getModuleTheme('settings');

  const highlightSection = (keys: SettingsSection[]) =>
    keys.includes(sectionParam) ? 'ring-2 ring-[#64748B]/70' : '';

  const watchedProfileName = profileForm.watch('displayName');
  const watchedProfileBiz = profileForm.watch('businessName');
  const watchedProfileTagline = profileForm.watch('tagline') || '';
  const watchedProfileLang = profileForm.watch('language') || language;
  const previewTranslator = i18n.getFixedT(watchedProfileLang);
  const resolvedProfilePreview = resolveProfileWelcomeDisplay({
    draftDisplayName: watchedProfileName,
    profileDisplayName: profile?.displayName,
    authDisplayName: user?.displayName,
    draftBusinessName: watchedProfileBiz,
    activeBusinessName: activeBusiness?.name,
    profileBusinessName: profile?.businessName,
    draftTagline: watchedProfileTagline,
    profileTagline: profile?.tagline,
    draftPhotoUrl: avatarPreviewUrl || avatarUrl,
    profilePhotoUrl: profile?.photoUrl,
    authPhotoUrl: user?.photoURL,
    defaultDisplayName: previewTranslator('homeFeed.defaultUser'),
    defaultTagline: previewTranslator('homeFeed.defaultTagline'),
  });

  return (
    <div className="space-y-6 max-w-4xl">
      <ModuleHeader
        module="settings"
        icon={Settings}
        title={t('settings.title')}
        subtitle={t('settings.subtitle')}
        badge={<StatusBadge tone="neutral">{activeBusiness.currency}</StatusBadge>}
      />

      {/* Section Quick Filter */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {sectionTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSearchParams(tab.id === 'all' ? {} : { section: tab.id })}
            className={`px-3 min-h-[40px] rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              sectionParam === tab.id
                ? settingsTheme.activeTab
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* My Profile Section */}
      <div
        id="section-profile"
        className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 space-y-5 scroll-mt-20 ${highlightSection([
          'profile',
          'account',
        ])}`}
      >
        <div id="section-account" className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-4 scroll-mt-20">
          <div>
            <h2 className="text-base font-display font-semibold text-[#101B35] dark:text-white">
              {t('settings.profileSection')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('settings.myProfileSubtitle')}
            </p>
            {user.email && (
              <p className="text-[11px] font-mono text-slate-400 mt-1">{user.email}</p>
            )}
          </div>
          <StatusBadge tone="neutral">
            <Shield className="w-3.5 h-3.5" />
            <span>{t(`roles.${profile.role}`)}</span>
          </StatusBadge>
        </div>

        <form onSubmit={profileForm.handleSubmit(handleSaveProfile)} className="space-y-4">
          {profileError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{profileError}</span>
            </div>
          )}

          {/* Profile Avatar (Initials while Storage upload is disabled; upload controls reactivate via feature flag) */}
          <ProfilePhotoPicker
            displayName={resolvedProfilePreview.displayName}
            photoUrl={FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD ? avatarUrl : ''}
            uploading={avatarUploading}
            uploadProgress={avatarUploadPct}
            uploadEnabled={FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD}
            label={
              FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD
                ? t('settings.avatarLabel')
                : t('settings.avatarInitialsLabel')
            }
            helperText={
              FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD
                ? t('settings.avatarHelper')
                : t('settings.avatarInitialsHelper')
            }
            galleryLabel={t('settings.uploadAvatar')}
            cameraLabel={t('settings.takePhotoCamera')}
            removeLabel={t('settings.removeAvatar')}
            uploadingLabel={t('settings.avatarUploadingStatus', { pct: avatarUploadPct })}
            previewBadgeLabel={t('settings.avatarPreviewPending')}
            successMessage={avatarUploadSuccess ? t('settings.avatarUploadedNotice') : null}
            errorMessage={FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD ? avatarUploadError : null}
            onPreviewUrlChange={setAvatarPreviewUrl}
            onSelectFile={handleAvatarFileSelected}
            onRemovePhoto={handleRemoveAvatar}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">{t('auth.fullName')}</label>
              <input
                type="text"
                maxLength={PROFILE_LIMITS.DISPLAY_NAME_MAX}
                {...profileForm.register('displayName')}
                className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
              {profileForm.formState.errors.displayName && (
                <p className="text-xs text-red-600 mt-1">
                  {profileForm.formState.errors.displayName.message || t('common.required')}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">
                {t('settings.businessNameLabel')}
              </label>
              <input
                type="text"
                maxLength={PROFILE_LIMITS.BUSINESS_NAME_MAX}
                placeholder={t('settings.businessNamePlaceholder')}
                {...profileForm.register('businessName')}
                className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
              {profileForm.formState.errors.businessName && (
                <p className="text-xs text-red-600 mt-1">
                  {profileForm.formState.errors.businessName.message || t('common.errorOccurred')}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">
                {t('sales.customerPhone')} ({t('common.optional')})
              </label>
              <input
                type="tel"
                {...profileForm.register('phone')}
                className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">
                {t('settings.preferredLanguageLabel')}
              </label>
              <select
                {...profileForm.register('language')}
                className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.nativeName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">
              {t('settings.taglineLabel')} ({t('common.optional')})
            </label>
            <textarea
              rows={2}
              maxLength={PROFILE_LIMITS.TAGLINE_MAX}
              placeholder={t('settings.taglinePlaceholder')}
              {...profileForm.register('tagline')}
              className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm resize-none"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              {t('settings.taglineHint', {
                count: watchedProfileTagline.length,
                max: PROFILE_LIMITS.TAGLINE_MAX,
              })}
            </p>
          </div>

          {/* Live Dashboard Welcome Card Preview */}
          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {t('settings.previewTitle')}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('settings.previewHint')}
              </span>
            </div>
            <ProfileWelcomeCard
              displayName={resolvedProfilePreview.displayName}
              businessName={resolvedProfilePreview.businessName}
              tagline={
                resolvedProfilePreview.hasCustomTagline
                  ? resolvedProfilePreview.tagline
                  : undefined
              }
              photoUrl={
                FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD
                  ? resolvedProfilePreview.photoUrl
                  : undefined
              }
              preferInitialsFallback={!FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD}
              greetingText={previewTranslator('homeFeed.welcomeUser', {
                name: resolvedProfilePreview.displayName,
              })}
              defaultTaglineText={previewTranslator('homeFeed.defaultTagline')}
              securityBadgeText={previewTranslator('homeFeed.securityBadge')}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex items-center gap-3">
              {profileSaved && (
                <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" />
                  {t('settings.profileSavedNotice')}
                </span>
              )}
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-lg border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                {t('common.signOut')}
              </button>
            </div>
            <button
              type="submit"
              disabled={profileBusy || avatarUploading}
              className={`px-5 min-h-[44px] rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 ${settingsTheme.primaryBtn}`}
            >
              {profileBusy ? '...' : t('settings.saveProfileBtn')}
            </button>
          </div>
        </form>
      </div>

      {/* Business & Regional Settings */}
      <div
        id="section-business"
        className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 space-y-5 scroll-mt-20 ${highlightSection([
          'business',
          'currency',
          'timezone',
          'language',
        ])}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-display font-semibold text-[#101B35] dark:text-white">{t('settings.regionalSection')}</h2>
            <p className="text-xs text-slate-500 font-mono mt-0.5">{activeBusiness.id}</p>
          </div>
          <div className="inline-flex items-center gap-1.5 text-xs font-mono-tabular text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-1.5 rounded-lg max-w-full overflow-hidden">
            <Clock className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 shrink-0" />
            <span className="truncate">{liveTime}</span>
            <span className="text-slate-400 hidden sm:inline">({watchedTimezone})</span>
          </div>
        </div>

        <form onSubmit={bizForm.handleSubmit(handleSaveBusiness)} className="space-y-4">
          {bizError && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{bizError}</span>
            </div>
          )}

          {/* Logo, Phone, Location & Business Status */}
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 items-center">
            <div className="flex items-center gap-3 lg:col-span-2">
              <BusinessAvatar
                name={bizForm.watch('name') || activeBusiness.name}
                logoUrl={bizForm.watch('logoUrl')}
                size="lg"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD
                    ? t('multiBusiness.logoLabel')
                    : bizForm.watch('name') || activeBusiness.name}
                </div>
                {FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => void handleBusinessLogoUpload(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={logoUploading || !canEditBusinessSettings}
                      onClick={() => logoInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      {logoUploading ? (
                        <Upload className="w-3.5 h-3.5 animate-pulse text-[#079B87]" />
                      ) : (
                        <ImagePlus className="w-3.5 h-3.5 text-[#079B87]" />
                      )}
                      <span>
                        {logoUploading
                          ? `${logoUploadPct}%`
                          : bizForm.watch('logoUrl')
                            ? t('multiBusiness.changeLogo')
                            : t('multiBusiness.uploadLogo')}
                      </span>
                    </button>
                    {bizForm.watch('logoUrl') && canEditBusinessSettings && (
                      <button
                        type="button"
                        onClick={() => bizForm.setValue('logoUrl', '', { shouldDirty: true })}
                        className="px-2.5 min-h-[38px] rounded-lg text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      >
                        {t('common.delete')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">
                {t('multiBusiness.phoneLabel')}
              </label>
              <div className="relative">
                <Phone className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="tel"
                  {...bizForm.register('phone')}
                  placeholder={t('multiBusiness.phonePlaceholder')}
                  className="w-full ps-9 pe-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">
                {t('common.status')}
              </label>
              <select
                {...bizForm.register('status')}
                disabled={!isActiveBusinessOwner}
                className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm disabled:opacity-60"
              >
                <option value="active">{t('multiBusiness.statusActive')}</option>
                <option value="inactive">{t('multiBusiness.statusInactive')}</option>
                <option value="archived">{t('multiBusiness.statusArchived')}</option>
              </select>
            </div>

            <div className="lg:col-span-4">
              <label className="block text-xs font-medium mb-1">
                {t('multiBusiness.locationLabel')}
              </label>
              <div className="relative">
                <MapPin className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  {...bizForm.register('location')}
                  placeholder={t('multiBusiness.locationPlaceholder')}
                  className="w-full ps-9 pe-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">{t('onboarding.businessName')}</label>
              <input
                type="text"
                {...bizForm.register('name')}
                className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
              {bizForm.formState.errors.name && (
                <p className="text-xs text-red-600 mt-1">
                  {bizForm.formState.errors.name.message || t('common.required')}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{t('onboarding.industry')}</label>
              <input
                type="text"
                {...bizForm.register('industry')}
                className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
              {bizForm.formState.errors.industry && (
                <p className="text-xs text-red-600 mt-1">
                  {bizForm.formState.errors.industry.message || t('common.required')}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{t('onboarding.country')}</label>
              <input
                type="text"
                list="settings-countries-list"
                {...bizForm.register('country')}
                className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              />
              <datalist id="settings-countries-list">
                {GLOBAL_COUNTRIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              {bizForm.formState.errors.country && (
                <p className="text-xs text-red-600 mt-1">
                  {bizForm.formState.errors.country.message || t('common.required')}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div
              className={
                sectionParam === 'currency'
                  ? 'p-2 -m-2 rounded-lg bg-teal-50/70 dark:bg-teal-950/30'
                  : ''
              }
            >
              <label className="block text-xs font-medium mb-1">{t('onboarding.currency')}</label>
              <CurrencySelector
                value={watchedCurrency}
                onChange={handleInstantCurrencyChange}
                ariaLabel={t('onboarding.currency')}
                searchPlaceholder={t('settings.searchCurrency')}
              />
            </div>

            <div
              className={
                sectionParam === 'timezone'
                  ? 'p-2 -m-2 rounded-lg bg-teal-50/70 dark:bg-teal-950/30'
                  : ''
              }
            >
              <label className="block text-xs font-medium mb-1">{t('onboarding.timezone')}</label>
              <TimezoneSelector
                value={watchedTimezone}
                onChange={handleInstantTimezoneChange}
                ariaLabel={t('onboarding.timezone')}
                searchPlaceholder={t('settings.searchTimezone')}
              />
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">{t('onboarding.dateFormat')}</label>
              <select
                value={bizForm.watch('dateFormat')}
                onChange={(e) => void handleInstantDateFormat(e.target.value as DateFormatOption)}
                className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              >
                {DATE_FORMATS.map((df) => (
                  <option key={df} value={df}>
                    {df}
                  </option>
                ))}
              </select>
            </div>

            <div
              className={
                sectionParam === 'language'
                  ? 'p-2 -m-2 rounded-lg bg-teal-50/70 dark:bg-teal-950/30'
                  : ''
              }
            >
              <label className="block text-xs font-medium mb-1">{t('common.language')}</label>
              <select
                value={bizForm.watch('language')}
                onChange={(e) => void handleInstantBusinessLanguage(e.target.value as SupportedLanguage)}
                className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.nativeName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">{t('onboarding.numberFormat')}</label>
              <select
                value={bizForm.watch('numberFormat')}
                onChange={(e) => void handleInstantNumberFormat(e.target.value as NumberFormatLocale)}
                className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
              >
                {NUMBER_FORMATS.map((nf) => (
                  <option key={nf.value} value={nf.value}>
                    {nf.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">{t('onboarding.lowStock')}</label>
              <input
                type="number"
                {...bizForm.register('lowStockThreshold', { valueAsNumber: true })}
                className="w-full px-3 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular"
              />
              {bizForm.formState.errors.lowStockThreshold && (
                <p className="text-xs text-red-600 mt-1">
                  {bizForm.formState.errors.lowStockThreshold.message || t('common.errorOccurred')}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            {bizSaved || instantMsg ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {instantMsg || t('common.savedSuccess')}
              </span>
            ) : (
              <span />
            )}
            <button
              type="submit"
              disabled={bizBusy || logoUploading || !canEditBusinessSettings}
              className={`px-5 min-h-[44px] rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 ${settingsTheme.primaryBtn}`}
            >
              {bizBusy ? '...' : t('common.save')}
            </button>
          </div>
        </form>
      </div>

      {/* Business Type & Company Management */}
      <CompanyManagementCard />

      {/* Multi-Business Team & Permissions */}
      <BusinessStaffSection />

      {/* Notification Preferences Component */}
      <NotificationPreferences highlighted={sectionParam === 'notifications'} />

      {/* Alika Rafiki (Invite & Earn Referral Program) */}
      <ReferralInviteCard highlighted={sectionParam === 'referrals'} />

      {/* Security, Sessions & Data Privacy */}
      <div
        id="section-security"
        className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 space-y-5 scroll-mt-20 ${highlightSection([
          'security',
        ])}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-display font-semibold text-[#101B35] dark:text-white">
                {t('securityPrivacy.sectionTitle')}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {t('securityPrivacy.sectionSubtitle')}
              </p>
            </div>
          </div>
          {privacyMsg && (
            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {privacyMsg}
            </span>
          )}
        </div>

        {privacyError && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{privacyError}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Session Auto-Lock Timeout */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <Lock className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
              <span>{t('securityPrivacy.idleTimeoutLabel')}</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('securityPrivacy.idleTimeoutDesc')}
            </p>
            <select
              value={String(idleTimeoutMinutes)}
              onChange={(e) => {
                const nextMin = Number(e.target.value);
                setPrivacyError(null);
                setPrivacyMsg(null);
                void setIdleTimeoutMinutes(nextMin)
                  .then(() => setPrivacyMsg(t('common.savedSuccess')))
                  .catch((err) =>
                    setPrivacyError(getFriendlyErrorMessage(err)),
                  );
              }}
              className="w-full px-3 min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
            >
              <option value="0">{t('securityPrivacy.timeoutOff')}</option>
              <option value="15">{t('securityPrivacy.timeoutMinutes', { count: 15 })}</option>
              <option value="30">{t('securityPrivacy.timeoutMinutes', { count: 30 })}</option>
              <option value="60">{t('securityPrivacy.timeoutMinutes', { count: 60 })}</option>
              <option value="120">{t('securityPrivacy.timeoutMinutes', { count: 120 })}</option>
            </select>
          </div>

          {/* MFA Factor Status */}
          {(() => {
            const mfaInfo = getEnrolledMfaInfo(user);
            return (
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <KeyRound className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                    <span>{t('securityPrivacy.mfaTitle')}</span>
                  </div>
                  <StatusBadge tone={mfaInfo.enrolledCount > 0 ? 'success' : 'neutral'}>
                    {mfaInfo.enrolledCount > 0
                      ? t('securityPrivacy.mfaEnrolled', { count: mfaInfo.enrolledCount })
                      : t('securityPrivacy.mfaStandard')}
                  </StatusBadge>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('securityPrivacy.mfaDesc')}
                </p>
                {mfaInfo.factors.length > 0 && (
                  <ul className="text-xs text-slate-600 dark:text-slate-300 space-y-1 pt-1">
                    {mfaInfo.factors.map((f) => (
                      <li key={f.uid} className="font-mono text-[11px]">
                        • {f.displayName}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })()}
        </div>

        {/* Recent Login Activity */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
            <Smartphone className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
            <span>{t('securityPrivacy.loginActivityTitle')}</span>
          </div>
          {loginActivity.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('securityPrivacy.loginActivityEmpty')}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              {loginActivity.slice(0, 8).map((entry) => (
                <div
                  key={entry.id}
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50/40 dark:bg-slate-950/30"
                >
                  <div>
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {entry.deviceLabel}
                    </span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="text-slate-500 uppercase font-mono text-[11px]">
                      {entry.eventType}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {fmtDateTime(entry.timestampIso)} ({entry.timezone})
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Privacy Data Export & Account Deletion */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {t('securityPrivacy.exportTitle')}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('securityPrivacy.exportDesc')}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1.5">
              <button
                type="button"
                disabled={exportBusy !== null}
                onClick={() => {
                  setPrivacyError(null);
                  setPrivacyMsg(null);
                  setExportBusy('json');
                  void exportOwnerWorkspaceData({
                    format: 'json',
                    user: {
                      uid: user.uid,
                      displayName: profile.displayName,
                      email: user.email || '',
                      role: profile.role,
                      language,
                    },
                    businesses,
                    activeBusinessId: activeBusiness.id,
                  })
                    .then(() => setPrivacyMsg(t('securityPrivacy.exportDone')))
                    .catch((err) =>
                      setPrivacyError(getFriendlyErrorMessage(err)),
                    )
                    .finally(() => setExportBusy(null));
                }}
                className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                {exportBusy === 'json' ? '...' : t('securityPrivacy.exportJsonBtn')}
              </button>
              <button
                type="button"
                disabled={exportBusy !== null}
                onClick={() => {
                  setPrivacyError(null);
                  setPrivacyMsg(null);
                  setExportBusy('csv');
                  void exportOwnerWorkspaceData({
                    format: 'csv',
                    user: {
                      uid: user.uid,
                      displayName: profile.displayName,
                      email: user.email || '',
                      role: profile.role,
                      language,
                    },
                    businesses,
                    activeBusinessId: activeBusiness.id,
                  })
                    .then(() => setPrivacyMsg(t('securityPrivacy.exportDone')))
                    .catch((err) =>
                      setPrivacyError(getFriendlyErrorMessage(err)),
                    )
                    .finally(() => setExportBusy(null));
                }}
                className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                {exportBusy === 'csv' ? '...' : t('securityPrivacy.exportCsvBtn')}
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1 max-w-xl">
              {t('securityPrivacy.backupNote')}
            </p>
            <Link
              to="/privacy-policy"
              className="inline-block text-xs font-semibold text-[#079B87] hover:underline pt-1"
            >
              {t('privacyPolicy.linkLabel')}
            </Link>
          </div>

          <button
            type="button"
            onClick={() => {
              setPrivacyError(null);
              setDeletePassword('');
              setDeleteModalOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[42px] rounded-lg border border-red-200 dark:border-red-900/60 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {t('securityPrivacy.deleteAccountBtn')}
          </button>
        </div>
      </div>

      {/* Verified Account Deletion Modal */}
      {deleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden">
            <div aria-hidden="true" className="h-1 w-full bg-gradient-to-r from-[#101B35] to-[#64748B]" />
            <div className="p-6 space-y-4">
              <h3 className="text-base font-display font-bold text-red-600 dark:text-red-400">
                {t('securityPrivacy.deleteConfirmTitle')}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {t('securityPrivacy.deleteConfirmBody')}
              </p>
            {user.providerData.some((p) => p.providerId === 'password') && (
              <div>
                <label className="block text-xs font-medium mb-1">
                  {t('securityPrivacy.deletePasswordPrompt')}
                </label>
                <input
                  type="password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  className="w-full px-3 min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setDeleteModalOpen(false)}
                className="px-4 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => {
                  setDeleteBusy(true);
                  setPrivacyError(null);
                  void deleteUserAccountAndWorkspaceData({
                    user,
                    password: deletePassword,
                  })
                    .catch((err) => {
                      setPrivacyError(getFriendlyErrorMessage(err));
                      setDeleteModalOpen(false);
                    })
                    .finally(() => setDeleteBusy(false));
                }}
                className="px-4 min-h-[40px] rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
              >
                {deleteBusy ? '...' : t('securityPrivacy.deleteConfirmAction')}
              </button>
            </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
