import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Layers,
  MapPin,
  Phone,
  Plus,
  Settings,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { BusinessAvatar } from './BusinessAvatar';
import { StatusBadge } from '../ui/ModuleChrome';
import type { Business } from '../../types/domain';

interface BusinessSwitcherModalProps {
  open: boolean;
  onClose: () => void;
  onOpenCreate: () => void;
  onOpenOverview: () => void;
}

export function BusinessSwitcherModal({
  open,
  onClose,
  onOpenCreate,
  onOpenOverview,
}: BusinessSwitcherModalProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    businesses,
    activeBusiness,
    activeMemberships,
    switchBusiness,
    fmtDate,
  } = useAuth();
  const [expandedBizId, setExpandedBizId] = useState<string | null>(null);

  if (!open) return null;

  const getRoleLabel = (biz: Business) => {
    if (user && biz.ownerId === user.uid) return t('multiBusiness.ownedLabel');
    const mem = activeMemberships.find((m) => m.businessId === biz.id);
    return mem ? t(`multiBusiness.roles.${mem.role}`) : t('multiBusiness.staffLabel');
  };

  const getStatusBadge = (biz: Business) => {
    const status = biz.status || 'active';
    if (status === 'inactive') {
      return <StatusBadge tone="warning">{t('multiBusiness.statusInactive')}</StatusBadge>;
    }
    if (status === 'archived') {
      return <StatusBadge tone="neutral">{t('multiBusiness.statusArchived')}</StatusBadge>;
    }
    return <StatusBadge tone="success">{t('multiBusiness.statusActive')}</StatusBadge>;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="switch-biz-title"
    >
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden my-6">
        <div aria-hidden="true" className="h-1.5 w-full bg-gradient-to-r from-[#101B35] via-[#079B87] to-emerald-500" />
        <div className="p-5 sm:p-6 space-y-5 max-h-[85vh] overflow-y-auto">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-[#079B87] flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <h2
                  id="switch-biz-title"
                  className="text-lg font-display font-bold text-[#101B35] dark:text-white"
                >
                  {t('multiBusiness.modalTitle')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('multiBusiness.modalSubtitle')}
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

          {/* Quick Top Action Bar */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCreate();
              }}
              className="inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>{t('multiBusiness.addNewBtn')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenOverview();
              }}
              className="inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs font-semibold text-[#101B35] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Layers className="w-4 h-4 text-[#079B87]" />
              <span>{t('multiBusiness.overviewBtn')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate('/settings?section=business');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <Settings className="w-4 h-4 text-slate-500" />
              <span>{t('multiBusiness.manageSettingsBtn')}</span>
            </button>
          </div>

          {/* Businesses List */}
          <div className="space-y-2.5">
            {businesses.map((biz) => {
              const isCurrent = biz.id === activeBusiness?.id;
              const isExpanded = expandedBizId === biz.id;
              return (
                <div
                  key={biz.id}
                  className={`rounded-xl border transition-all overflow-hidden ${
                    isCurrent
                      ? 'border-[#079B87] bg-teal-50/40 dark:bg-teal-950/20'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="p-3.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        void switchBusiness(biz.id);
                        onClose();
                      }}
                      className="flex items-center gap-3 min-w-0 flex-1 text-start"
                    >
                      <BusinessAvatar name={biz.name} logoUrl={biz.logoUrl} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-display font-bold text-[#101B35] dark:text-white truncate">
                            {biz.name}
                          </span>
                          {isCurrent && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#079B87] text-white text-[10px] font-semibold">
                              <Check className="w-3 h-3" />
                              {t('multiBusiness.currentBadge')}
                            </span>
                          )}
                          {getStatusBadge(biz)}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {biz.industry} · <span className="font-mono">{biz.currency}</span> ·{' '}
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            {getRoleLabel(biz)}
                          </span>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0 ms-auto">
                      <button
                        type="button"
                        onClick={() => setExpandedBizId((prev) => (prev === biz.id ? null : biz.id))}
                        className="inline-flex items-center gap-1 px-2.5 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <span>{t('multiBusiness.viewDetailsBtn')}</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {!isCurrent && (
                        <button
                          type="button"
                          onClick={() => {
                            void switchBusiness(biz.id);
                            onClose();
                          }}
                          className="px-3.5 min-h-[38px] rounded-lg bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-xs font-semibold transition-colors"
                        >
                          {t('multiBusiness.openBusinessBtn')}
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="px-4 py-3 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="font-mono text-[11px] truncate">{biz.id}</span>
                      </div>
                      {biz.registeredAt && (
                        <div className="flex items-center gap-2">
                          <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>
                            {t('multiBusiness.registeredOn')}: {fmtDate(biz.registeredAt)}
                          </span>
                        </div>
                      )}
                      {biz.phone && (
                        <div className="flex items-center gap-2">
                          <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{biz.phone}</span>
                        </div>
                      )}
                      {biz.location && (
                        <div className="flex items-center gap-2">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{biz.location}</span>
                        </div>
                      )}
                      <div className="sm:col-span-2 flex justify-end pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            if (!isCurrent) {
                              void switchBusiness(biz.id);
                            }
                            onClose();
                            navigate('/settings?section=business');
                          }}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#079B87] hover:underline"
                        >
                          <Settings className="w-3.5 h-3.5" />
                          <span>{t('multiBusiness.manageSettingsBtn')}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
