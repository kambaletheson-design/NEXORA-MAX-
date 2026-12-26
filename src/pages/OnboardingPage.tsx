import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Boxes,
  Briefcase,
  Building2,
  Check,
  Factory,
  Globe,
  GraduationCap,
  HardHat,
  ImagePlus,
  Laptop,
  LogOut,
  MailCheck,
  MapPin,
  MoreHorizontal,
  Network,
  Shirt,
  ShoppingCart,
  Sprout,
  Stethoscope,
  Store,
  Truck,
  Upload,
  UtensilsCrossed,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { NexoraLogoMark } from '../components/layout/NexoraLogo';
import { BusinessAvatar } from '../components/business/BusinessAvatar';
import { CurrencySelector } from '../components/ui/CurrencySelector';
import {
  uploadBusinessLogoFile,
  upsertUserProfile,
} from '../services/firestoreService';
import { suggestCurrencyForCountry } from '../../shared/securityHardening';
import {
  BUSINESS_CATEGORIES,
  BUSINESS_STRUCTURES,
  getBusinessCategoryOption,
  getBusinessStructureOption,
  getPostOnboardingRoute,
  isBusinessCategoryId,
  isBusinessStructureId,
  mapStructureToEntityType,
  resolveIndustryLabel,
  validateCategoryStep,
  validateStructureStep,
  type BusinessCategoryId,
  type BusinessStructureId,
} from '../../shared/businessOnboarding';
import { clearFormDraft, loadFormDraft, saveFormDraft } from '../lib/draftStorage';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import {
  GLOBAL_COUNTRIES,
  LANGUAGE_OPTIONS,
  USER_ROLES,
  type SupportedCurrency,
  type SupportedLanguage,
  type UserRole,
} from '../types/domain';

type OnboardingStep = 1 | 2 | 3;

interface OnboardingDraft {
  step: OnboardingStep;
  category: BusinessCategoryId | '';
  customBusinessType: string;
  structure: BusinessStructureId | '';
  businessName: string;
  displayName: string;
  country: string;
  cityOrRegion: string;
  currency: SupportedCurrency;
  currencyOverridden: boolean;
  logoUrl: string;
}

const CATEGORY_ICONS: Record<BusinessCategoryId, typeof Store> = {
  retail_shop: Store,
  supermarket: ShoppingCart,
  restaurant_hotel: UtensilsCrossed,
  fashion_clothing: Shirt,
  transport_logistics: Truck,
  professional_services: Briefcase,
  manufacturing_industry: Factory,
  agriculture: Sprout,
  wholesale_distribution: Boxes,
  construction_real_estate: HardHat,
  technology_it: Laptop,
  healthcare: Stethoscope,
  education: GraduationCap,
  other: MoreHorizontal,
};

const STRUCTURE_ICONS: Record<BusinessStructureId, typeof Store> = {
  individual: Store,
  registered_company: Building2,
  enterprise_multi_branch: Network,
};

function guessDefaultTimezoneForCountry(country: string): string {
  const c = country.trim().toLowerCase();
  if (c === 'kenya') return 'Africa/Nairobi';
  if (c === 'uganda') return 'Africa/Kampala';
  if (c === 'rwanda') return 'Africa/Kigali';
  if (c === 'burundi') return 'Africa/Bujumbura';
  if (c === 'south africa') return 'Africa/Johannesburg';
  if (c === 'nigeria') return 'Africa/Lagos';
  if (c === 'ghana') return 'Africa/Accra';
  if (c === 'egypt') return 'Africa/Cairo';
  if (c === 'united kingdom') return 'Europe/London';
  if (c === 'france' || c === 'germany' || c === 'italy') return 'Europe/Paris';
  if (c === 'united arab emirates') return 'Asia/Dubai';
  if (c === 'india') return 'Asia/Kolkata';
  if (c === 'united states') return 'America/New_York';
  return 'Africa/Dar_es_Salaam';
}

export function OnboardingPage() {
  const { t } = useTranslation();
  const {
    user,
    profile,
    businesses,
    pendingBusinessInvites,
    acceptPendingInvite,
    createBusiness,
    language,
    changeLanguage,
    logout,
  } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isAddingNewBusiness =
    searchParams.get('new') === '1' || searchParams.get('add') === '1';

  const draftKey = user
    ? `onboarding_v2_${user.uid}${isAddingNewBusiness ? '_new' : ''}`
    : 'onboarding_v2_guest';
  const savedDraft = useMemo(
    () => loadFormDraft<Partial<OnboardingDraft>>(draftKey)?.data,
    [draftKey],
  );

  const pendingRole = (localStorage.getItem('nexora_pending_role') as UserRole) || 'business_owner';
  const pendingName = localStorage.getItem('nexora_pending_name') || '';

  const [step, setStep] = useState<OnboardingStep>(() => {
    const s = savedDraft?.step;
    return s === 2 || s === 3 ? s : 1;
  });
  const [category, setCategory] = useState<BusinessCategoryId | ''>(() =>
    isBusinessCategoryId(savedDraft?.category) ? savedDraft.category : '',
  );
  const [customBusinessType, setCustomBusinessType] = useState(
    savedDraft?.customBusinessType || '',
  );
  const [structure, setStructure] = useState<BusinessStructureId | ''>(() =>
    isBusinessStructureId(savedDraft?.structure) ? savedDraft.structure : '',
  );
  const [businessName, setBusinessName] = useState(savedDraft?.businessName || '');
  const [displayName, setDisplayName] = useState(
    savedDraft?.displayName ||
      profile?.displayName ||
      user?.displayName ||
      pendingName ||
      user?.email?.split('@')[0] ||
      '',
  );
  const [country, setCountry] = useState(savedDraft?.country || 'Tanzania');
  const [cityOrRegion, setCityOrRegion] = useState(savedDraft?.cityOrRegion || '');
  const [currency, setCurrency] = useState<SupportedCurrency>(
    savedDraft?.currency || suggestCurrencyForCountry(savedDraft?.country || 'Tanzania'),
  );
  const [currencyOverridden, setCurrencyOverridden] = useState(
    Boolean(savedDraft?.currencyOverridden),
  );
  const [logoUrl, setLogoUrl] = useState(savedDraft?.logoUrl || '');
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoUploadPct, setLogoUploadPct] = useState(0);
  const [acceptingInviteId, setAcceptingInviteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submitLockRef = useRef(false);
  const didCompleteRef = useRef(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const suggestedCurrency = suggestCurrencyForCountry(country || '');

  useEffect(() => {
    if (!currencyOverridden && country && suggestedCurrency !== currency) {
      setCurrency(suggestedCurrency);
    }
  }, [country, suggestedCurrency, currencyOverridden, currency]);

  // Persist wizard progress safely so users never lose answers on refresh/network drop
  useEffect(() => {
    if (didCompleteRef.current) return;
    saveFormDraft<OnboardingDraft>(draftKey, {
      step,
      category,
      customBusinessType,
      structure,
      businessName,
      displayName,
      country,
      cityOrRegion,
      currency,
      currencyOverridden,
      logoUrl,
    });
  }, [
    draftKey,
    step,
    category,
    customBusinessType,
    structure,
    businessName,
    displayName,
    country,
    cityOrRegion,
    currency,
    currencyOverridden,
    logoUrl,
  ]);

  // Returning users must go directly to their dashboard without repeating onboarding
  if (businesses.length > 0 && !isAddingNewBusiness && !didCompleteRef.current) {
    return <Navigate to="/dashboard" replace />;
  }

  const handleNextFromCategory = () => {
    setError(null);
    const check = validateCategoryStep(category, customBusinessType);
    if (!check.valid) {
      setError(
        check.reason === 'custom_type_required'
          ? t('onboarding.customTypeRequired')
          : t('onboarding.categoryRequired'),
      );
      return;
    }
    setStep(2);
  };

  const handleNextFromStructure = () => {
    setError(null);
    const check = validateStructureStep(structure);
    if (!check.valid) {
      setError(t('onboarding.structureRequired'));
      return;
    }
    setStep(3);
  };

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
      setLogoUrl(url);
    } catch (err) {
      setError(getFriendlyErrorMessage(err, { context: 'storage', language }));
    } finally {
      setLogoUploading(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const handleAcceptInviteOnOnboarding = async (inv: (typeof pendingBusinessInvites)[number]) => {
    if (!user || submitLockRef.current) return;
    submitLockRef.current = true;
    setError(null);
    setAcceptingInviteId(inv.id);
    try {
      if (!profile) {
        await upsertUserProfile({
          uid: user.uid,
          displayName:
            displayName.trim() ||
            user.displayName ||
            user.email?.split('@')[0] ||
            'User',
          email: user.email || '',
          role: 'employee',
          language,
          isNewUser: true,
        });
      }
      didCompleteRef.current = true;
      await acceptPendingInvite(inv);
      clearFormDraft(draftKey);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      didCompleteRef.current = false;
      setError(getFriendlyErrorMessage(err));
    } finally {
      setAcceptingInviteId(null);
      submitLockRef.current = false;
    }
  };

  const handleFinalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || submitLockRef.current || busy) return;

    // Duplicate prevention: never create a second business automatically on initial onboarding
    if (businesses.length > 0 && !isAddingNewBusiness) {
      navigate('/dashboard', { replace: true });
      return;
    }

    const catCheck = validateCategoryStep(category, customBusinessType);
    if (!catCheck.valid) {
      setStep(1);
      setError(
        catCheck.reason === 'custom_type_required'
          ? t('onboarding.customTypeRequired')
          : t('onboarding.categoryRequired'),
      );
      return;
    }

    const structCheck = validateStructureStep(structure);
    if (!structCheck.valid) {
      setStep(2);
      setError(t('onboarding.structureRequired'));
      return;
    }

    const trimmedBizName = businessName.trim();
    if (trimmedBizName.length < 2) {
      setError(t('onboarding.businessNameRequired'));
      return;
    }

    const trimmedCity = cityOrRegion.trim();
    if (trimmedCity.length < 2) {
      setError(t('onboarding.cityOrRegionRequired'));
      return;
    }

    const resolvedDisplayName =
      displayName.trim() ||
      profile?.displayName ||
      user.displayName ||
      user.email?.split('@')[0] ||
      'Owner';

    const resolvedCategory = category as BusinessCategoryId;
    const resolvedStructure = structure as BusinessStructureId;
    const resolvedIndustry = resolveIndustryLabel(resolvedCategory, customBusinessType);
    const resolvedEntityType = mapStructureToEntityType(resolvedStructure);
    const targetRoute = getPostOnboardingRoute(resolvedStructure);

    submitLockRef.current = true;
    setError(null);
    setBusy(true);

    try {
      const resolvedRole: UserRole =
        profile?.role ||
        (USER_ROLES.includes(pendingRole) ? pendingRole : 'business_owner');

      await upsertUserProfile({
        uid: user.uid,
        displayName: resolvedDisplayName.slice(0, 100),
        email: user.email || '',
        role: resolvedRole,
        language,
        businessName: trimmedBizName.slice(0, 120),
        isNewUser: !profile,
      });

      localStorage.removeItem('nexora_pending_role');
      localStorage.removeItem('nexora_pending_name');

      didCompleteRef.current = true;

      await createBusiness({
        name: trimmedBizName.slice(0, 120),
        industry: resolvedIndustry,
        country: country.trim() || 'Tanzania',
        currency,
        language,
        timezone: guessDefaultTimezoneForCountry(country),
        dateFormat: 'YYYY-MM-DD',
        numberFormat: 'en-US',
        taxRate: 0,
        lowStockThreshold: 10,
        location: trimmedCity.slice(0, 140),
        region: trimmedCity.slice(0, 100),
        logoUrl: logoUrl.trim() || undefined,
        status: 'active',
        businessEntityType: resolvedEntityType,
        businessCategory: resolvedCategory,
        customBusinessType:
          resolvedCategory === 'other' ? customBusinessType.trim().slice(0, 80) : undefined,
        businessStructure: resolvedStructure,
        legalName: resolvedEntityType === 'company' ? trimmedBizName.slice(0, 160) : undefined,
        tradingName: resolvedEntityType === 'company' ? trimmedBizName.slice(0, 120) : undefined,
        switchOnCreate: true,
      });

      clearFormDraft(draftKey);
      navigate(targetRoute, { replace: true });
    } catch (err) {
      didCompleteRef.current = false;
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
      submitLockRef.current = false;
    }
  };

  const selectedCategoryLabel = category
    ? category === 'other' && customBusinessType.trim()
      ? customBusinessType.trim()
      : t(getBusinessCategoryOption(category).labelKey)
    : '';
  const selectedStructureLabel = structure
    ? t(getBusinessStructureOption(structure).labelKey)
    : '';

  const stepsMeta: Array<{ num: OnboardingStep; label: string }> = [
    { num: 1, label: t('onboarding.stepCategory') },
    { num: 2, label: t('onboarding.stepStructure') },
    { num: 3, label: t('onboarding.stepProfile') },
  ];

  const progressPct = step === 1 ? 33 : step === 2 ? 66 : 100;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col py-6 sm:py-10 px-4 sm:px-6">
      <div className="max-w-3xl w-full mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
        {/* Top Accent Bar */}
        <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800">
          <div
            className="h-full bg-gradient-to-r from-[#101B35] via-[#079B87] to-teal-400 transition-all duration-300 ease-out"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="p-5 sm:p-8 space-y-6">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <NexoraLogoMark className="w-9 h-9 shrink-0" />
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-[#079B87]">
                  {isAddingNewBusiness
                    ? t('onboarding.addingNewBusiness')
                    : t('onboarding.welcomeHeading')}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('onboarding.stepProgress', { current: step, total: 3 })}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {isAddingNewBusiness && (
                <button
                  type="button"
                  onClick={() => navigate('/dashboard')}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('onboarding.returnToDashboard')}
                </button>
              )}
              <div className="relative inline-flex items-center">
                <Globe className="w-3.5 h-3.5 text-slate-500 absolute start-2.5 pointer-events-none" />
                <select
                  aria-label={t('common.language')}
                  value={language}
                  onChange={(e) => void changeLanguage(e.target.value as SupportedLanguage)}
                  className="min-h-[38px] ps-8 pe-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
                >
                  {LANGUAGE_OPTIONS.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.nativeName}
                    </option>
                  ))}
                </select>
              </div>
              {!isAddingNewBusiness && (
                <button
                  type="button"
                  onClick={() => void logout()}
                  title={t('common.signOut')}
                  aria-label={t('common.signOut')}
                  className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Stepper Pills */}
          <nav aria-label="Onboarding progress" className="grid grid-cols-3 gap-2">
            {stepsMeta.map((item) => {
              const isActive = step === item.num;
              const isCompleted = step > item.num;
              const canJumpBack = item.num < step;
              return (
                <button
                  key={item.num}
                  type="button"
                  disabled={!canJumpBack}
                  onClick={() => {
                    if (canJumpBack) {
                      setError(null);
                      setStep(item.num);
                    }
                  }}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                    isActive
                      ? 'border-[#079B87] bg-[#079B87]/10 text-[#079B87] dark:bg-teal-950/50 dark:text-teal-300'
                      : isCompleted
                        ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 cursor-pointer hover:bg-emerald-100/70'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-slate-400 cursor-default'
                  }`}
                >
                  <span
                    className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[11px] font-bold shrink-0 ${
                      isActive
                        ? 'bg-[#079B87] text-white'
                        : isCompleted
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-300'
                    }`}
                  >
                    {isCompleted ? <Check className="w-3 h-3" /> : item.num}
                  </span>
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Pending Team Invites Banner (Prevents duplicate business creation for invited staff) */}
          {step === 1 && !isAddingNewBusiness && pendingBusinessInvites.length > 0 && (
            <div className="rounded-xl border border-teal-200 dark:border-teal-800/70 bg-teal-50/70 dark:bg-teal-950/30 p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <MailCheck className="w-5 h-5 text-[#079B87] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#101B35] dark:text-white">
                    {t('onboarding.invitedBannerTitle')}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    {t('onboarding.invitedBannerBody')}
                  </p>
                </div>
              </div>
              <div className="space-y-2">
                {pendingBusinessInvites.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-teal-200/80 dark:border-teal-800 rounded-lg px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {inv.businessName}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                        {inv.role.replace(/_/g, ' ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={acceptingInviteId === inv.id}
                      onClick={() => void handleAcceptInviteOnOnboarding(inv)}
                      className="min-h-[38px] px-3.5 rounded-lg bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-60"
                    >
                      {acceptingInviteId === inv.id
                        ? t('common.loading')
                        : t('onboarding.acceptInvite')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 p-3.5 flex items-start gap-2.5 text-sm text-red-700 dark:text-red-300"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* STEP 1: BUSINESS CATEGORY SELECTION */}
          {step === 1 && (
            <section className="space-y-5">
              <div>
                <h1 className="text-2xl sm:text-3xl font-display font-extrabold tracking-tight text-[#101B35] dark:text-white">
                  {t('onboarding.categoryQuestion')}
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
                  {t('onboarding.categoryHint')}
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                {BUSINESS_CATEGORIES.map((opt) => {
                  const Icon = CATEGORY_ICONS[opt.id];
                  const selected = category === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setCategory(opt.id);
                        setError(null);
                      }}
                      aria-pressed={selected}
                      className={`group relative text-start rounded-xl border p-3.5 sm:p-4 min-h-[92px] flex flex-col justify-between gap-2.5 transition-all active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87] ${
                        selected
                          ? 'border-[#079B87] bg-[#079B87]/8 dark:bg-teal-950/45 shadow-sm ring-1 ring-[#079B87]'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50/60 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                            selected
                              ? 'bg-[#079B87] text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 group-hover:bg-teal-50 group-hover:text-[#079B87]'
                          }`}
                        >
                          <Icon className="w-4 h-4 sm:w-5 sm:h-5" />
                        </div>
                        {selected && (
                          <span className="w-5 h-5 rounded-full bg-[#079B87] text-white inline-flex items-center justify-center shrink-0">
                            <Check className="w-3 h-3" strokeWidth={3} />
                          </span>
                        )}
                      </div>
                      <span className="text-xs sm:text-sm font-semibold leading-snug text-[#101B35] dark:text-slate-100">
                        {t(opt.labelKey)}
                      </span>
                    </button>
                  );
                })}
              </div>

              {category === 'other' && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 p-4 space-y-2">
                  <label
                    htmlFor="custom-business-type"
                    className="block text-sm font-semibold text-[#101B35] dark:text-white"
                  >
                    {t('onboarding.customTypeLabel')}
                  </label>
                  <input
                    id="custom-business-type"
                    type="text"
                    maxLength={80}
                    value={customBusinessType}
                    onChange={(e) => {
                      setCustomBusinessType(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={t('onboarding.customTypePlaceholder')}
                    className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                  />
                </div>
              )}

              <div className="flex items-center justify-end pt-2">
                <button
                  type="button"
                  onClick={handleNextFromCategory}
                  className="w-full sm:w-auto min-h-[48px] px-6 rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <span>{t('onboarding.next')}</span>
                  <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                </button>
              </div>
            </section>
          )}

          {/* STEP 2: BUSINESS STRUCTURE SELECTION */}
          {step === 2 && (
            <section className="space-y-5">
              <div>
                <h1 className="text-2xl sm:text-3xl font-display font-extrabold tracking-tight text-[#101B35] dark:text-white">
                  {t('onboarding.structureQuestion')}
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
                  {t('onboarding.structureHint')}
                </p>
              </div>

              <div className="space-y-3">
                {BUSINESS_STRUCTURES.map((opt) => {
                  const Icon = STRUCTURE_ICONS[opt.id];
                  const selected = structure === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setStructure(opt.id);
                        setError(null);
                      }}
                      aria-pressed={selected}
                      className={`w-full text-start rounded-xl border p-4 sm:p-5 flex items-start gap-4 transition-all active:scale-[0.99] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#079B87] ${
                        selected
                          ? 'border-[#079B87] bg-[#079B87]/8 dark:bg-teal-950/45 shadow-sm ring-1 ring-[#079B87]'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div
                        className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                          selected
                            ? 'bg-[#079B87] text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-base font-display font-bold text-[#101B35] dark:text-white">
                            {t(opt.labelKey)}
                          </span>
                          <span
                            className={`w-5 h-5 rounded-full border inline-flex items-center justify-center shrink-0 ${
                              selected
                                ? 'border-[#079B87] bg-[#079B87] text-white'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                          >
                            {selected && <Check className="w-3 h-3" strokeWidth={3} />}
                          </span>
                        </div>
                        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {t(opt.descriptionKey)}
                        </p>
                        <p className="text-xs font-medium text-[#079B87] dark:text-teal-400">
                          {t(opt.highlightsKey)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep(1);
                  }}
                  className="min-h-[48px] px-5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-2"
                >
                  <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
                  <span>{t('onboarding.back')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleNextFromStructure}
                  className="min-h-[48px] px-6 rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <span>{t('onboarding.next')}</span>
                  <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                </button>
              </div>
            </section>
          )}

          {/* STEP 3: ESSENTIAL BUSINESS PROFILE */}
          {step === 3 && (
            <form onSubmit={(e) => void handleFinalSubmit(e)} className="space-y-5">
              <div>
                <h1 className="text-2xl sm:text-3xl font-display font-extrabold tracking-tight text-[#101B35] dark:text-white">
                  {t('onboarding.profileHeading')}
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
                  {t('onboarding.profileHint')}
                </p>
              </div>

              {/* Selected Summary Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 px-4 py-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <span className="font-semibold text-[#101B35] dark:text-white">
                    {selectedCategoryLabel}
                  </span>
                  <span className="text-slate-400">•</span>
                  <span className="font-medium text-[#079B87] dark:text-teal-400">
                    {selectedStructureLabel}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep(1);
                  }}
                  className="text-xs font-semibold text-[#079B87] hover:underline"
                >
                  {t('onboarding.changeCategory')}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="biz-name"
                    className="block text-sm font-semibold text-slate-800 dark:text-slate-200 mb-1.5"
                  >
                    {t('onboarding.businessName')} *
                  </label>
                  <input
                    id="biz-name"
                    type="text"
                    required
                    maxLength={120}
                    value={businessName}
                    onChange={(e) => {
                      setBusinessName(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={t('onboarding.businessNamePlaceholder')}
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="biz-country"
                    className="block text-sm font-semibold text-slate-800 dark:text-slate-200 mb-1.5"
                  >
                    {t('onboarding.country')} *
                  </label>
                  <select
                    id="biz-country"
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                  >
                    {GLOBAL_COUNTRIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="biz-city"
                    className="block text-sm font-semibold text-slate-800 dark:text-slate-200 mb-1.5"
                  >
                    {t('onboarding.cityOrRegion')} *
                  </label>
                  <div className="relative">
                    <MapPin className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="biz-city"
                      type="text"
                      required
                      maxLength={100}
                      value={cityOrRegion}
                      onChange={(e) => {
                        setCityOrRegion(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder={t('onboarding.cityOrRegionPlaceholder')}
                      className="w-full min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 ps-9 pe-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                    {t('onboarding.currency')} *
                  </label>
                  <CurrencySelector
                    value={currency}
                    onChange={(next) => {
                      setCurrencyOverridden(true);
                      setCurrency(next);
                    }}
                  />
                  {currencyOverridden && suggestedCurrency !== currency && (
                    <button
                      type="button"
                      onClick={() => {
                        setCurrencyOverridden(false);
                        setCurrency(suggestedCurrency);
                      }}
                      className="text-xs font-medium text-[#079B87] hover:underline mt-1.5"
                    >
                      {t('onboarding.useSuggestedCurrency', { currency: suggestedCurrency })}
                    </button>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="owner-name"
                    className="block text-sm font-semibold text-slate-800 dark:text-slate-200 mb-1.5"
                  >
                    {t('onboarding.ownerDisplayName')}
                  </label>
                  <input
                    id="owner-name"
                    type="text"
                    maxLength={100}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                  />
                </div>

                {FEATURE_FLAGS.ENABLE_PROFILE_PHOTO_UPLOAD && (
                  <div className="sm:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center gap-4">
                    <BusinessAvatar
                      name={businessName || 'NEXORA'}
                      logoUrl={logoUrl || undefined}
                      size="lg"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        <ImagePlus className="w-4 h-4 text-[#079B87]" />
                        <span>{t('onboarding.optionalLogo')}</span>
                      </div>
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/*"
                        onChange={(e) => void handleLogoFileChange(e)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={logoUploading}
                        onClick={() => logoInputRef.current?.click()}
                        className="min-h-[38px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>
                          {logoUploading
                            ? `${t('onboarding.uploadingLogo')} ${logoUploadPct}%`
                            : t('onboarding.uploadLogo')}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed bg-slate-50 dark:bg-slate-800/40 rounded-xl px-4 py-3 border border-slate-200/70 dark:border-slate-800">
                {t('onboarding.optionalLaterNote')}
              </p>

              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setStep(2);
                  }}
                  className="min-h-[48px] px-5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
                  <span>{t('onboarding.back')}</span>
                </button>
                <button
                  type="submit"
                  disabled={busy || logoUploading}
                  className="min-h-[48px] px-6 rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 shadow-sm"
                >
                  <span>{busy ? t('onboarding.saving') : t('onboarding.createWorkspace')}</span>
                  {!busy && <ArrowRight className="w-4 h-4 rtl:rotate-180" />}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
