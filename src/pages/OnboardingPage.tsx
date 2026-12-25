import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import { Globe, ImagePlus, LogOut, MailCheck, MapPin, Phone, Sparkles, Upload } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { VISIBLE_SIGNUP_ROLES } from '../config/featureFlags';
import { NexoraLogoMark } from '../components/layout/NexoraLogo';
import { BusinessAvatar } from '../components/business/BusinessAvatar';
import { BusinessEntityTypeSelector } from '../components/business/BusinessEntityTypeSelector';
import { CurrencySelector } from '../components/ui/CurrencySelector';
import { TimezoneSelector } from '../components/ui/TimezoneSelector';
import {
  createBusinessWorkspace,
  removeUserProfilePhoto,
  uploadBusinessLogoFile,
  uploadUserProfilePhoto,
  upsertUserProfile,
} from '../services/firestoreService';
import { ProfilePhotoPicker } from '../components/profile/ProfilePhotoPicker';
import { ProfileWelcomeCard } from '../components/profile/ProfileWelcomeCard';
import { FEATURE_FLAGS } from '../config/featureFlags';
import {
  PROFILE_LIMITS,
  resolveProfileWelcomeDisplay,
} from '../lib/profileCustomization';
import { suggestCurrencyForCountry } from '../../shared/securityHardening';
import { clearFormDraft, loadFormDraft, saveFormDraft } from '../lib/draftStorage';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import {
  DATE_FORMATS,
  GLOBAL_COUNTRIES,
  LANGUAGE_OPTIONS,
  NUMBER_FORMATS,
  USER_ROLES,
  type BusinessEntityType,
  type DateFormatOption,
  type NumberFormatLocale,
  type SupportedCurrency,
  type SupportedLanguage,
  type UserRole,
} from '../types/domain';

const onboardingSchema = z.object({
  displayName: z.string().min(2).max(100),
  role: z.enum([
    'business_owner',
    'employee',
    'farmer',
    'buyer',
    'supplier',
    'driver',
    'logistics_manager',
  ]),
  businessName: z.string().min(2).max(120),
  industry: z.string().min(2).max(80),
  country: z.string().min(2).max(80),
  currency: z.enum([
    'TZS', 'KES', 'UGX', 'RWF', 'BIF', 'CDF', 'SSP', 'SOS', 'ZAR', 'NGN', 'GHS', 'EGP',
    'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY', 'CNY', 'AED', 'SAR', 'INR', 'BRL', 'MXN',
  ]),
  timezone: z.string().min(2).max(64),
  dateFormat: z.enum(['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY', 'DD MMM YYYY']),
  numberFormat: z.enum(['en-US', 'de-DE', 'fr-FR', 'en-IN', 'ar-EG']),
  taxRate: z.number().min(0).max(100),
  lowStockThreshold: z.number().int().min(0).max(100000),
  phone: z.string().max(40).optional(),
  location: z.string().max(140).optional(),
  logoUrl: z.string().max(1500).optional(),
  photoUrl: z.string().max(1500).optional(),
  tagline: z.string().max(160).optional(),
  businessEntityType: z.enum(['individual', 'company']).optional(),
  legalName: z.string().max(160).optional(),
  registrationNumber: z.string().max(80).optional(),
  taxId: z.string().max(80).optional(),
});

type OnboardingFormValues = z.infer<typeof onboardingSchema>;

export function OnboardingPage() {
  const { t } = useTranslation();
  const {
    user,
    profile,
    businesses,
    pendingBusinessInvites,
    acceptPendingInvite,
    language,
    changeLanguage,
    logout,
  } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoUploadPct, setLogoUploadPct] = useState(0);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoUploadPct, setPhotoUploadPct] = useState(0);
  const [photoUploadSuccess, setPhotoUploadSuccess] = useState(false);
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);
  const [acceptingInviteId, setAcceptingInviteId] = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const draftKey = user ? `onboarding_${user.uid}` : 'onboarding_guest';
  const savedDraft = loadFormDraft<Partial<OnboardingFormValues>>(draftKey);
  const [currencyOverridden, setCurrencyOverridden] = useState(false);

  const pendingRole = (localStorage.getItem('nexora_pending_role') as UserRole) || 'business_owner';
  const pendingName = localStorage.getItem('nexora_pending_name') || '';

  const form = useForm<OnboardingFormValues>({
    resolver: zodResolver(onboardingSchema),
    defaultValues: {
      displayName:
        savedDraft?.data?.displayName ||
        profile?.displayName ||
        user?.displayName ||
        pendingName ||
        user?.email?.split('@')[0] ||
        '',
      role:
        savedDraft?.data?.role ||
        profile?.role ||
        (USER_ROLES.includes(pendingRole) ? pendingRole : 'business_owner'),
      businessName: savedDraft?.data?.businessName || '',
      industry: savedDraft?.data?.industry || 'Retail & Wholesale Trade',
      country: savedDraft?.data?.country || 'Tanzania',
      currency: savedDraft?.data?.currency || 'TZS',
      timezone: savedDraft?.data?.timezone || 'Africa/Dar_es_Salaam',
      dateFormat: savedDraft?.data?.dateFormat || 'YYYY-MM-DD',
      numberFormat: savedDraft?.data?.numberFormat || 'en-US',
      taxRate: 0,
      lowStockThreshold:
        typeof savedDraft?.data?.lowStockThreshold === 'number'
          ? savedDraft.data.lowStockThreshold
          : 10,
      phone: savedDraft?.data?.phone || '',
      location: savedDraft?.data?.location || '',
      logoUrl: savedDraft?.data?.logoUrl || '',
      photoUrl: savedDraft?.data?.photoUrl || profile?.photoUrl || user?.photoURL || '',
      tagline: savedDraft?.data?.tagline || profile?.tagline || '',
      businessEntityType: savedDraft?.data?.businessEntityType === 'company' ? 'company' : 'individual',
      legalName: savedDraft?.data?.legalName || '',
      registrationNumber: savedDraft?.data?.registrationNumber || '',
      taxId: savedDraft?.data?.taxId || '',
    },
  });

  const watchedCountry = form.watch('country');
  const watchedCurrency = form.watch('currency');
  const watchedDisplayName = form.watch('displayName');
  const watchedBusinessName = form.watch('businessName');
  const watchedPhotoUrl = form.watch('photoUrl');
  const watchedTagline = form.watch('tagline') || '';
  const onboardingPreview = resolveProfileWelcomeDisplay({
    draftDisplayName: watchedDisplayName,
    profileDisplayName: profile?.displayName,
    authDisplayName: user?.displayName,
    draftBusinessName: watchedBusinessName,
    profileBusinessName: profile?.businessName,
    draftTagline: watchedTagline,
    profileTagline: profile?.tagline,
    draftPhotoUrl: photoPreviewUrl || watchedPhotoUrl,
    profilePhotoUrl: profile?.photoUrl,
    authPhotoUrl: user?.photoURL,
    defaultDisplayName: t('homeFeed.defaultUser'),
    defaultTagline: t('homeFeed.defaultTagline'),
  });
  const suggestedCurrency = suggestCurrencyForCountry(watchedCountry || '');

  useEffect(() => {
    if (!currencyOverridden && watchedCountry && suggestedCurrency !== watchedCurrency) {
      form.setValue('currency', suggestedCurrency, { shouldValidate: true });
    }
  }, [watchedCountry, suggestedCurrency, currencyOverridden, watchedCurrency, form]);

  useEffect(() => {
    const subscription = form.watch((values) => {
      saveFormDraft(draftKey, values);
    });
    return () => subscription.unsubscribe();
  }, [form, draftKey]);

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD) return;
    const file = e.target.files?.[0];
    if (!file || !user) return;
    setError(null);
    setLogoUploading(true);
    setLogoUploadPct(0);
    try {
      const url = await uploadBusinessLogoFile({
        uid: user.uid,
        file,
        onProgress: setLogoUploadPct,
      });
      form.setValue('logoUrl', url);
    } catch (err) {
      setError(getFriendlyErrorMessage(err, { context: 'storage', language }));
    } finally {
      setLogoUploading(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const handleProfilePhotoSelected = async (file: File) => {
    if (!user || !FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD) return;
    setError(null);
    setPhotoUploadSuccess(false);
    setPhotoUploadError(null);
    setPhotoUploading(true);
    setPhotoUploadPct(0);
    try {
      const url = await uploadUserProfilePhoto({
        uid: user.uid,
        file,
        onProgress: setPhotoUploadPct,
      });
      form.setValue('photoUrl', url);
      setPhotoPreviewUrl(null);
      setPhotoUploadSuccess(true);
    } catch (err) {
      setPhotoUploadError(getFriendlyErrorMessage(err, { context: 'storage', language }));
      throw err;
    } finally {
      setPhotoUploading(false);
    }
  };

  const handleProfilePhotoRemove = async () => {
    if (!user || !FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD) return;
    setError(null);
    setPhotoUploadSuccess(false);
    setPhotoUploadError(null);
    try {
      await removeUserProfilePhoto(user.uid);
      form.setValue('photoUrl', '');
      setPhotoPreviewUrl(null);
    } catch (err) {
      setPhotoUploadError(getFriendlyErrorMessage(err, { context: 'storage', language }));
    }
  };

  const handleAcceptInviteOnOnboarding = async (inv: (typeof pendingBusinessInvites)[number]) => {
    if (!user) return;
    setError(null);
    setAcceptingInviteId(inv.id);
    try {
      if (!profile) {
        await upsertUserProfile({
          uid: user.uid,
          displayName: form.getValues('displayName') || user.displayName || user.email?.split('@')[0] || 'User',
          email: user.email || '',
          role: 'employee',
          language,
          tagline: form.getValues('tagline')?.trim() || undefined,
          photoUrl: form.getValues('photoUrl')?.trim() || undefined,
          isNewUser: true,
        });
      }
      await acceptPendingInvite(inv);
      clearFormDraft(draftKey);
      navigate('/dashboard');
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setAcceptingInviteId(null);
    }
  };

  const onSubmit = async (values: OnboardingFormValues) => {
    if (!user) return;
    setError(null);
    setBusy(true);
    try {
      if (!profile) {
        await upsertUserProfile({
          uid: user.uid,
          displayName: values.displayName,
          email: user.email || '',
          role: values.role as UserRole,
          language,
          tagline: values.tagline?.trim() || undefined,
          businessName: values.businessName.trim(),
          photoUrl: values.photoUrl?.trim() || undefined,
          isNewUser: true,
        });
        localStorage.removeItem('nexora_pending_role');
        localStorage.removeItem('nexora_pending_name');
      } else {
        await upsertUserProfile({
          uid: user.uid,
          displayName: values.displayName || profile.displayName,
          email: user.email || '',
          role: profile.role,
          language,
          tagline: values.tagline?.trim(),
          businessName: values.businessName.trim(),
          photoUrl: values.photoUrl?.trim() || undefined,
          isNewUser: false,
        });
      }

      await createBusinessWorkspace({
        uid: user.uid,
        name: values.businessName,
        industry: values.industry,
        country: values.country,
        currency: values.currency as SupportedCurrency,
        language,
        timezone: values.timezone,
        dateFormat: values.dateFormat as DateFormatOption,
        numberFormat: values.numberFormat as NumberFormatLocale,
        taxRate: values.taxRate,
        lowStockThreshold: values.lowStockThreshold,
        phone: values.phone?.trim() || undefined,
        location: values.location?.trim() || undefined,
        logoUrl: values.logoUrl?.trim() || undefined,
        status: 'active',
        businessEntityType: values.businessEntityType === 'company' ? 'company' : 'individual',
        legalName: values.legalName?.trim() || undefined,
        tradingName: values.businessName.trim(),
        registrationNumber: values.registrationNumber?.trim() || undefined,
        taxId: values.taxId?.trim() || undefined,
        switchOnCreate: true,
      });

      clearFormDraft(draftKey);
      navigate('/dashboard');
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col justify-center py-10 px-4 sm:px-6">
      <div className="max-w-2xl w-full mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="h-1 w-full bg-gradient-to-r from-[#101B35] via-[#079B87] to-teal-400" />
        <div className="p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6 mb-6">
          <div className="flex items-start gap-3">
            <NexoraLogoMark className="w-10 h-10" />
            <div>
              <h1 className="text-xl font-display font-bold tracking-tight text-[#101B35] dark:text-white">
                {t('onboarding.title')}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                {t('onboarding.subtitle')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative inline-flex items-center">
              <Globe className="w-3.5 h-3.5 text-slate-500 absolute start-2.5 pointer-events-none" />
              <select
                aria-label={t('common.language')}
                value={language}
                onChange={(e) => void changeLanguage(e.target.value as SupportedLanguage)}
                className="ps-8 pe-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.nativeName}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => navigate('/hub')}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {t('serviceHub.backToHubBtn')}
            </button>
            {businesses.length > 0 && (
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {t('common.cancel')}
              </button>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              className="p-2 rounded-lg text-slate-500 hover:text-red-600"
              title={t('common.signOut')}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="mb-6 grid grid-cols-3 gap-2 text-[11px]">
          <div className="p-2.5 rounded-xl bg-teal-50/80 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800">
            <div className="font-semibold text-[#066B5D] dark:text-teal-300">
              1. {t('onboarding.stepIdentity')}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div className="font-semibold text-slate-700 dark:text-slate-200">
              2. {t('onboarding.stepCurrency')}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div className="font-semibold text-slate-700 dark:text-slate-200">
              3. {t('onboarding.stepLaunch')}
            </div>
          </div>
        </div>

        {pendingBusinessInvites.length > 0 && (
          <div className="mb-6 p-4 rounded-xl bg-gradient-to-r from-[#101B35] to-teal-900 text-white border border-teal-500/40 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-bold text-teal-300">
              <MailCheck className="w-4 h-4 shrink-0" />
              <span>{t('multiBusiness.pendingInvitesBannerTitle')}</span>
            </div>
            <div className="space-y-2">
              {pendingBusinessInvites.map((inv) => (
                <div
                  key={inv.id}
                  className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-white/10"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-display font-bold truncate">{inv.businessName}</div>
                    <div className="text-[11px] text-slate-300">
                      {inv.invitedByName} · {t(`multiBusiness.roles.${inv.role}`)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={acceptingInviteId === inv.id}
                    onClick={() => void handleAcceptInviteOnOnboarding(inv)}
                    className="px-3.5 min-h-[38px] rounded-lg bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {acceptingInviteId === inv.id ? '...' : t('multiBusiness.acceptInviteBtn')}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="mb-5 p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
          {/* Personal Profile Setup (Photo via Gallery/Camera + Name + Tagline) */}
          <div className="space-y-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <ProfilePhotoPicker
              displayName={onboardingPreview.displayName}
              photoUrl={FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD ? watchedPhotoUrl || '' : ''}
              uploading={photoUploading}
              uploadProgress={photoUploadPct}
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
              uploadingLabel={t('settings.avatarUploadingStatus', { pct: photoUploadPct })}
              previewBadgeLabel={t('settings.avatarPreviewPending')}
              successMessage={photoUploadSuccess ? t('settings.avatarUploadedNotice') : null}
              errorMessage={FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD ? photoUploadError : null}
              onPreviewUrlChange={setPhotoPreviewUrl}
              onSelectFile={handleProfilePhotoSelected}
              onRemovePhoto={handleProfilePhotoRemove}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('auth.fullName')}
                </label>
                <input
                  type="text"
                  maxLength={PROFILE_LIMITS.DISPLAY_NAME_MAX}
                  {...form.register('displayName')}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                {form.formState.errors.displayName && (
                  <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                )}
              </div>
              {!profile && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('auth.role')}
                  </label>
                  <select
                    {...form.register('role')}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                  >
                    {VISIBLE_SIGNUP_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {t(`roles.${r}`)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('settings.taglineLabel')} ({t('common.optional')})
              </label>
              <input
                type="text"
                maxLength={PROFILE_LIMITS.TAGLINE_MAX}
                placeholder={t('settings.taglinePlaceholder')}
                {...form.register('tagline')}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                {t('settings.taglineHint', {
                  count: watchedTagline.length,
                  max: PROFILE_LIMITS.TAGLINE_MAX,
                })}
              </p>
            </div>
          </div>

          {/* Optional Logo Picker (hidden while Firebase Storage billing is disabled) */}
          {FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD && (
            <div className="flex items-center gap-3.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <BusinessAvatar
                name={form.watch('businessName') || 'NX'}
                logoUrl={form.watch('logoUrl')}
                size="lg"
              />
              <div className="flex-1 min-w-0">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {t('multiBusiness.logoLabel')} ({t('common.optional')})
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-1.5">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => void handleLogoFileChange(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={logoUploading}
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
                        : form.watch('logoUrl')
                          ? t('multiBusiness.changeLogo')
                          : t('multiBusiness.uploadLogo')}
                    </span>
                  </button>
                  {form.watch('logoUrl') && (
                    <button
                      type="button"
                      onClick={() => form.setValue('logoUrl', '')}
                      className="px-2.5 min-h-[38px] rounded-lg text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    >
                      {t('common.delete')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="space-y-3 pt-1">
            <BusinessEntityTypeSelector
              value={(form.watch('businessEntityType') === 'company' ? 'company' : 'individual') as BusinessEntityType}
              onChange={(next) => form.setValue('businessEntityType', next)}
            />
            {form.watch('businessEntityType') === 'company' && (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  {t('company.optionalCompanyFields.sectionTitle')}
                </div>
                <input
                  type="text"
                  maxLength={160}
                  {...form.register('legalName')}
                  placeholder={t('company.optionalCompanyFields.legalNamePlaceholder')}
                  className="w-full px-3 min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    maxLength={80}
                    {...form.register('registrationNumber')}
                    placeholder={t('company.optionalCompanyFields.regNoPlaceholder')}
                    className="w-full px-3 min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <input
                    type="text"
                    maxLength={80}
                    {...form.register('taxId')}
                    placeholder={t('company.optionalCompanyFields.taxIdPlaceholder')}
                    className="w-full px-3 min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {t('onboarding.businessName')}
            </label>
            <input
              type="text"
              {...form.register('businessName')}
              placeholder={t('multiBusiness.businessNamePlaceholder')}
              className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            {form.formState.errors.businessName && (
              <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('onboarding.industry')}
              </label>
              <input
                type="text"
                {...form.register('industry')}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              {form.formState.errors.industry && (
                <p className="text-xs text-red-600 mt-1">{form.formState.errors.industry.message || t('common.required')}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('onboarding.country')}
              </label>
              <input
                type="text"
                list="global-countries-list"
                {...form.register('country')}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <datalist id="global-countries-list">
                {GLOBAL_COUNTRIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              {form.formState.errors.country && (
                <p className="text-xs text-red-600 mt-1">{form.formState.errors.country.message || t('common.required')}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('multiBusiness.phoneLabel')} ({t('common.optional')})
              </label>
              <div className="relative">
                <Phone className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="tel"
                  {...form.register('phone')}
                  placeholder={t('multiBusiness.phonePlaceholder')}
                  className="w-full ps-9 pe-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('multiBusiness.locationLabel')} ({t('common.optional')})
              </label>
              <div className="relative">
                <MapPin className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  {...form.register('location')}
                  placeholder={t('multiBusiness.locationPlaceholder')}
                  className="w-full ps-9 pe-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('onboarding.currency')}
              </label>
              <CurrencySelector
                value={form.watch('currency')}
                onChange={(cur) => {
                  setCurrencyOverridden(true);
                  form.setValue('currency', cur, { shouldValidate: true });
                }}
                ariaLabel={t('onboarding.currency')}
                searchPlaceholder={t('settings.searchCurrency')}
              />
              {suggestedCurrency !== watchedCurrency && (
                <button
                  type="button"
                  onClick={() => {
                    setCurrencyOverridden(false);
                    form.setValue('currency', suggestedCurrency, { shouldValidate: true });
                  }}
                  className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:underline"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>
                    {t('onboarding.useSuggestedCurrency', { currency: suggestedCurrency })}
                  </span>
                </button>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('onboarding.timezone')}
              </label>
              <TimezoneSelector
                value={form.watch('timezone')}
                onChange={(tz) => form.setValue('timezone', tz, { shouldValidate: true })}
                ariaLabel={t('onboarding.timezone')}
                searchPlaceholder={t('settings.searchTimezone')}
              />
              {form.formState.errors.timezone && (
                <p className="text-xs text-red-600 mt-1">{form.formState.errors.timezone.message || t('common.required')}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('onboarding.dateFormat')}
              </label>
              <select
                {...form.register('dateFormat')}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {DATE_FORMATS.map((df) => (
                  <option key={df} value={df}>
                    {df}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('onboarding.numberFormat')}
              </label>
              <select
                {...form.register('numberFormat')}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {NUMBER_FORMATS.map((nf) => (
                  <option key={nf.value} value={nf.value}>
                    {nf.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {t('onboarding.lowStock')}
              </label>
              <input
                type="number"
                {...form.register('lowStockThreshold', { valueAsNumber: true })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              {form.formState.errors.lowStockThreshold && (
                <p className="text-xs text-red-600 mt-1">{form.formState.errors.lowStockThreshold.message || t('common.errorOccurred')}</p>
              )}
            </div>
          </div>

          {/* Live Welcome Card Preview before saving */}
          <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {t('settings.previewTitle')}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('settings.previewHint')}
              </span>
            </div>
            <ProfileWelcomeCard
              displayName={onboardingPreview.displayName}
              businessName={onboardingPreview.businessName}
              tagline={onboardingPreview.hasCustomTagline ? onboardingPreview.tagline : undefined}
              photoUrl={
                FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD
                  ? onboardingPreview.photoUrl
                  : undefined
              }
              preferInitialsFallback={!FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD}
              greetingText={t('homeFeed.welcomeUser', { name: onboardingPreview.displayName })}
              defaultTaglineText={t('homeFeed.defaultTagline')}
              securityBadgeText={t('homeFeed.securityBadge')}
            />
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={busy || logoUploading || photoUploading}
              className="px-6 py-2.5 rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-sm font-semibold transition-colors disabled:opacity-50"
            >
              {busy ? '...' : t('onboarding.createWorkspace')}
            </button>
          </div>
        </form>
        </div>
      </div>
    </div>
  );
}
