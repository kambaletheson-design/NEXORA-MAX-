import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Check, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import {
  BUSINESS_CATEGORIES,
  isBusinessCategoryId,
  resolveBusinessCategoryFromData,
  resolveIndustryLabel,
  type BusinessCategoryId,
} from '../../../shared/businessOnboarding';
import {
  ALL_DASHBOARD_SHORTCUTS,
  DEFAULT_DASHBOARD_PREFERENCES,
  type DashboardPreferences,
  type DashboardShortcutId,
} from '../../lib/dashboardPreferences';
import { updateBusinessSettingsPartial } from '../../services/firestoreService';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import type { Business } from '../../types/domain';

interface DashboardCustomizeModalProps {
  isOpen: boolean;
  onClose: () => void;
  business: Business;
  actorUid: string;
  canEditCategory: boolean;
  allowedShortcuts: readonly DashboardShortcutId[];
  preferences: DashboardPreferences;
  defaultShortcuts: readonly DashboardShortcutId[];
  onSavePreferences: (next: DashboardPreferences) => void;
}

export function DashboardCustomizeModal({
  isOpen,
  onClose,
  business,
  actorUid,
  canEditCategory,
  allowedShortcuts,
  preferences,
  defaultShortcuts,
  onSavePreferences,
}: DashboardCustomizeModalProps) {
  const { t } = useTranslation();
  const initialCat = resolveBusinessCategoryFromData(business) || 'retail_shop';
  const [selectedCategory, setSelectedCategory] = useState<BusinessCategoryId>(initialCat);
  const [customType, setCustomType] = useState(
    business.customBusinessType || (initialCat === 'other' ? business.industry : ''),
  );
  const [showOverview, setShowOverview] = useState(preferences.showIndustryOverview);
  const [shortcuts, setShortcuts] = useState<DashboardShortcutId[]>(
    preferences.customShortcuts && preferences.customShortcuts.length > 0
      ? preferences.customShortcuts.filter((id) => allowedShortcuts.includes(id))
      : [...defaultShortcuts].filter((id) => allowedShortcuts.includes(id)),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const toggleShortcut = (id: DashboardShortcutId) => {
    setShortcuts((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleReset = () => {
    setShowOverview(DEFAULT_DASHBOARD_PREFERENCES.showIndustryOverview);
    setShortcuts([...defaultShortcuts].filter((id) => allowedShortcuts.includes(id)));
    setError(null);
  };

  const handleSave = async () => {
    setError(null);
    if (canEditCategory && selectedCategory === 'other' && customType.trim().length < 2) {
      setError(t('onboarding.customTypeRequired'));
      return;
    }

    const nextPrefs: DashboardPreferences = {
      showIndustryOverview: showOverview,
      customShortcuts: shortcuts.length > 0 ? shortcuts : null,
    };

    const currentCat = resolveBusinessCategoryFromData(business);
    const categoryChanged =
      canEditCategory &&
      (selectedCategory !== currentCat ||
        (selectedCategory === 'other' &&
          customType.trim() !== (business.customBusinessType || '').trim()));

    if (categoryChanged && isBusinessCategoryId(selectedCategory)) {
      setSaving(true);
      try {
        await updateBusinessSettingsPartial(
          business,
          {
            businessCategory: selectedCategory,
            customBusinessType:
              selectedCategory === 'other' ? customType.trim().slice(0, 80) : '',
            industry: resolveIndustryLabel(selectedCategory, customType),
          },
          actorUid,
        );
      } catch (err) {
        setError(getFriendlyErrorMessage(err));
        setSaving(false);
        return;
      } finally {
        setSaving(false);
      }
    }

    onSavePreferences(nextPrefs);
    onClose();
  };

  const visibleShortcutOptions = ALL_DASHBOARD_SHORTCUTS.filter((id) =>
    allowedShortcuts.includes(id),
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('industryDashboard.customizeTitle')}
    >
      <div className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-2xl shadow-xl">
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#101B35]/8 dark:bg-slate-800 text-[#1E3A5F] dark:text-slate-200 flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white truncate">
                {t('industryDashboard.customizeTitle')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {business.name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-6">
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 flex items-start gap-2 text-xs text-red-700 dark:text-red-300"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Business Category (Owners / Settings permission only) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="customize-business-category"
                className="text-sm font-semibold text-[#101B35] dark:text-white"
              >
                {t('industryDashboard.businessCategoryLabel')}
              </label>
              {!canEditCategory && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {t('industryDashboard.ownerOnlyNote')}
                </span>
              )}
            </div>
            <select
              id="customize-business-category"
              disabled={!canEditCategory}
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value as BusinessCategoryId)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-slate-100 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-[#335C81]"
            >
              {BUSINESS_CATEGORIES.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {t(cat.labelKey)}
                </option>
              ))}
            </select>
            {selectedCategory === 'other' && (
              <input
                type="text"
                disabled={!canEditCategory}
                maxLength={80}
                value={customType}
                onChange={(e) => setCustomType(e.target.value)}
                placeholder={t('onboarding.customTypePlaceholder')}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#335C81] disabled:opacity-60"
              />
            )}
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {t('industryDashboard.categoryHelp')}
            </p>
          </div>

          {/* Toggle Industry Overview */}
          <label className="flex items-start justify-between gap-3 py-3 border-y border-slate-200 dark:border-slate-800 cursor-pointer">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#101B35] dark:text-white">
                {t('industryDashboard.showPanelToggle')}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t('industryDashboard.showPanelHint')}
              </div>
            </div>
            <input
              type="checkbox"
              checked={showOverview}
              onChange={(e) => setShowOverview(e.target.checked)}
              className="mt-1 h-4 w-4 accent-[#1E3A5F] rounded cursor-pointer shrink-0"
            />
          </label>

          {/* Customize Dashboard Shortcuts */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#101B35] dark:text-white">
                  {t('industryDashboard.shortcutsHeading')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('industryDashboard.shortcutsHint')}
                </p>
              </div>
              <button
                type="button"
                onClick={handleReset}
                className="text-xs font-medium text-[#1E3A5F] dark:text-slate-300 hover:underline inline-flex items-center gap-1 shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t('industryDashboard.resetDefaults')}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {visibleShortcutOptions.map((id) => {
                const active = shortcuts.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleShortcut(id)}
                    className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                      active
                        ? 'border-[#1E3A5F] bg-[#1E3A5F]/8 dark:border-slate-500 dark:bg-slate-800 text-[#101B35] dark:text-white'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <span className="truncate">{t(`industryDashboard.shortcuts.${id}`)}</span>
                    {active && <Check className="w-3.5 h-3.5 text-[#1E3A5F] dark:text-slate-200 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="sticky bottom-0 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="min-h-[44px] px-5 rounded-xl bg-[#101B35] hover:bg-[#1E3A5F] dark:bg-slate-200 dark:hover:bg-white dark:text-[#101B35] text-white text-xs font-bold transition-colors disabled:opacity-60"
          >
            {saving ? t('common.loading') : t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
