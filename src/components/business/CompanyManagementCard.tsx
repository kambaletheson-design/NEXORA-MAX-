import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Building2, CheckCircle2, ShieldAlert, Store } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { isCompanyWorkspace } from '../../../shared/companyEngine';
import { switchBusinessEntityTypeAtomic } from '../../services/companyService';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import { BusinessEntityTypeSelector } from './BusinessEntityTypeSelector';
import type { BusinessEntityType } from '../../types/domain';

export function CompanyManagementCard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, activeBusiness, isActiveBusinessOwner, language } = useAuth();

  const [pendingType, setPendingType] = useState<BusinessEntityType | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!activeBusiness || !user) return null;

  const currentType: BusinessEntityType = isCompanyWorkspace(activeBusiness)
    ? 'company'
    : 'individual';

  const handleSelectType = (next: BusinessEntityType) => {
    setNotice(null);
    setError(null);
    if (next === currentType || !isActiveBusinessOwner) return;
    setPendingType(next);
  };

  const handleConfirmSwitch = async () => {
    if (!pendingType) return;
    setBusy(true);
    setError(null);
    try {
      await switchBusinessEntityTypeAtomic({
        business: activeBusiness,
        nextType: pendingType,
        actorUid: user.uid,
      });
      setNotice(t('company.switchSuccessMsg'));
      setPendingType(null);
    } catch (err) {
      setError(getFriendlyErrorMessage(err, { language }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            {currentType === 'company' ? (
              <Building2 className="w-5 h-5" />
            ) : (
              <Store className="w-5 h-5" />
            )}
          </div>
          <div>
            <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
              {t('company.businessTypeTitle')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('company.businessTypeSubtitle')}
            </p>
          </div>
        </div>

        {currentType === 'company' && (
          <button
            type="button"
            onClick={() => navigate('/company')}
            className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors"
          >
            <span>{t('company.openCompanyHubBtn')}</span>
            <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
          </button>
        )}
      </div>

      {notice && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      <BusinessEntityTypeSelector
        value={currentType}
        onChange={handleSelectType}
        disabled={!isActiveBusinessOwner || busy}
        compact
      />

      {!isActiveBusinessOwner && (
        <p className="text-[11px] text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
          <span>{t('company.ownerOnlySwitchHint')}</span>
        </p>
      )}

      {pendingType && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-display font-bold text-[#101B35] dark:text-white">
              {t('company.switchConfirmTitle')}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('company.switchConfirmBody')}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPendingType(null)}
                className="px-4 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmSwitch()}
                className="px-4 min-h-[40px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-50"
              >
                {busy
                  ? '...'
                  : pendingType === 'company'
                    ? t('company.switchToCompanyBtn')
                    : t('company.switchToIndividualBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
