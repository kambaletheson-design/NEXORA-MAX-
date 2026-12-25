import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Building2, ImagePlus, MapPin, Phone, Upload, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import { uploadBusinessLogoFile } from '../../services/firestoreService';
import { CurrencySelector } from '../ui/CurrencySelector';
import { BusinessAvatar } from './BusinessAvatar';
import { BusinessEntityTypeSelector } from './BusinessEntityTypeSelector';
import type { Business, BusinessEntityType, SupportedCurrency } from '../../types/domain';

interface CreateBusinessModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (biz: Business) => void;
}

const INDUSTRY_PRESET_KEYS = [
  'supermarket',
  'clothing',
  'grain',
  'transport',
  'pharmacy',
  'hardware',
  'restaurant',
  'agro',
] as const;

export function CreateBusinessModal({ open, onClose, onCreated }: CreateBusinessModalProps) {
  const { t } = useTranslation();
  const { user, activeBusiness, createBusiness } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [currency, setCurrency] = useState<SupportedCurrency>(activeBusiness?.currency || 'TZS');
  const [logoUrl, setLogoUrl] = useState('');
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoUploadPct, setLogoUploadPct] = useState(0);
  const [entityType, setEntityType] = useState<BusinessEntityType>('individual');
  const [legalName, setLegalName] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [taxId, setTaxId] = useState('');
  const [switchAfterCreate, setSwitchAfterCreate] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open || !user) return null;

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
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
      setError(getFriendlyErrorMessage(err));
    } finally {
      setLogoUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (name.trim().length < 2 || industry.trim().length < 2) {
      setError(t('common.required'));
      return;
    }

    setBusy(true);
    try {
      const created = await createBusiness({
        name: name.trim(),
        industry: industry.trim(),
        phone: phone.trim() || undefined,
        location: location.trim() || undefined,
        logoUrl: logoUrl.trim() || undefined,
        currency,
        timezone: activeBusiness?.timezone || 'Africa/Dar_es_Salaam',
        country: activeBusiness?.country || 'Tanzania',
        status: 'active',
        businessEntityType: entityType,
        ...(entityType === 'company'
          ? {
              legalName: legalName.trim() || name.trim(),
              tradingName: name.trim(),
              registrationNumber: registrationNumber.trim() || undefined,
              taxId: taxId.trim() || undefined,
            }
          : {}),
        switchOnCreate: switchAfterCreate,
      });
      setName('');
      setIndustry('');
      setPhone('');
      setLocation('');
      setLogoUrl('');
      setEntityType('individual');
      setLegalName('');
      setRegistrationNumber('');
      setTaxId('');
      onCreated?.(created);
      onClose();
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-biz-title"
    >
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden my-6">
        <div aria-hidden="true" className="h-1.5 w-full bg-gradient-to-r from-[#101B35] via-[#079B87] to-emerald-500" />
        <div className="p-5 sm:p-6 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-[#079B87] flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <h2 id="create-biz-title" className="text-lg font-display font-bold text-[#101B35] dark:text-white">
                  {t('multiBusiness.createTitle')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('multiBusiness.createSubtitle')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <BusinessEntityTypeSelector
              value={entityType}
              onChange={setEntityType}
              compact
            />

            {entityType === 'company' && (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  {t('company.optionalCompanyFields.sectionTitle')}
                </div>
                <input
                  type="text"
                  maxLength={160}
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  placeholder={t('company.optionalCompanyFields.legalNamePlaceholder')}
                  className="w-full px-3 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    maxLength={80}
                    value={registrationNumber}
                    onChange={(e) => setRegistrationNumber(e.target.value)}
                    placeholder={t('company.optionalCompanyFields.regNoPlaceholder')}
                    className="w-full px-3 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                  />
                  <input
                    type="text"
                    maxLength={80}
                    value={taxId}
                    onChange={(e) => setTaxId(e.target.value)}
                    placeholder={t('company.optionalCompanyFields.taxIdPlaceholder')}
                    className="w-full px-3 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                  />
                </div>
              </div>
            )}

            {/* Logo Picker */}
            <div className="flex items-center gap-3.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <BusinessAvatar name={name || 'NX'} logoUrl={logoUrl} size="lg" />
              <div className="flex-1 min-w-0">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {t('multiBusiness.logoLabel')} ({t('common.optional')})
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => void handleLogoFileChange(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={logoUploading}
                    onClick={() => fileInputRef.current?.click()}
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
                        : logoUrl
                          ? t('multiBusiness.changeLogo')
                          : t('multiBusiness.uploadLogo')}
                    </span>
                  </button>
                  {logoUrl && (
                    <button
                      type="button"
                      onClick={() => setLogoUrl('')}
                      className="px-2.5 min-h-[38px] rounded-lg text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    >
                      {t('common.delete')}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Required: Business Name */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                {t('multiBusiness.businessNameLabel')} *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('multiBusiness.businessNamePlaceholder')}
                className="w-full px-3.5 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
              />
            </div>

            {/* Required: Business Type + Presets */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t('multiBusiness.businessTypeLabel')} *
              </label>
              <input
                type="text"
                required
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder={t('multiBusiness.businessTypePlaceholder')}
                className="w-full px-3.5 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
              />
              <div className="flex flex-wrap gap-1.5">
                {INDUSTRY_PRESET_KEYS.map((key) => {
                  const presetLabel = t(`multiBusiness.presets.${key}`);
                  const selected = industry.toLowerCase() === presetLabel.toLowerCase();
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setIndustry(presetLabel)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                        selected
                          ? 'bg-[#079B87] text-white border-[#079B87]'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#079B87]/60'
                      }`}
                    >
                      {presetLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Optional Phone & Location + Currency */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('multiBusiness.phoneLabel')} ({t('common.optional')})
                </label>
                <div className="relative">
                  <Phone className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder={t('multiBusiness.phonePlaceholder')}
                    className="w-full ps-9 pe-3 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('multiBusiness.locationLabel')} ({t('common.optional')})
                </label>
                <div className="relative">
                  <MapPin className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    maxLength={140}
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder={t('multiBusiness.locationPlaceholder')}
                    className="w-full ps-9 pe-3 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('onboarding.currency')}
                </label>
                <CurrencySelector
                  value={currency}
                  onChange={setCurrency}
                  ariaLabel={t('onboarding.currency')}
                  searchPlaceholder={t('settings.searchCurrency')}
                />
              </div>

              <label className="flex items-center gap-2.5 min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 cursor-pointer text-xs font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={switchAfterCreate}
                  onChange={(e) => setSwitchAfterCreate(e.target.checked)}
                  className="rounded border-slate-300 text-[#079B87] focus:ring-[#079B87]"
                />
                <span>{t('multiBusiness.switchAfterCreate')}</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={busy || logoUploading}
                className="px-5 min-h-[44px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors disabled:opacity-50"
              >
                {busy ? t('multiBusiness.creatingBtn') : t('multiBusiness.createSubmitBtn')}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
