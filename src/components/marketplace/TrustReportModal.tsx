import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Loader2, Shield, X } from 'lucide-react';
import { isSafeHttpUrl } from '../../../shared/marketplaceEngine';
import { submitTrustReport } from '../../services/marketplaceTrustService';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import type { TrustReportCategory, TrustReportTargetType } from '../../types/domain';

export interface TrustReportTarget {
  targetType: TrustReportTargetType;
  targetId: string;
  targetOwnerId?: string;
  targetPreview: string;
  defaultCategory?: TrustReportCategory;
}

interface TrustReportModalProps {
  target: TrustReportTarget | null;
  reporterUid?: string;
  reporterName?: string;
  onClose: () => void;
  onSubmitted: (msg: string) => void;
}

const CATEGORIES: Array<{ value: TrustReportCategory; fallback: string }> = [
  { value: 'suspected_fraud', fallback: 'Suspected fraud or scam' },
  { value: 'counterfeit_goods', fallback: 'Counterfeit or prohibited goods' },
  { value: 'misleading_description', fallback: 'Misleading description or pricing' },
  { value: 'suspicious_behavior', fallback: 'Suspicious account behavior' },
  { value: 'harassment', fallback: 'Harassment or abusive messages' },
  { value: 'fake_review', fallback: 'Fake or manipulated review' },
  { value: 'other', fallback: 'Other policy concern' },
];

export function TrustReportModal({
  target,
  reporterUid,
  reporterName,
  onClose,
  onSubmitted,
}: TrustReportModalProps) {
  const { t } = useTranslation();
  const [category, setCategory] = useState<TrustReportCategory>(
    target?.defaultCategory || 'suspected_fraud',
  );
  const [description, setDescription] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!target) return null;

  const targetTitle =
    target.targetType === 'seller'
      ? t('trust.reportTargetSeller', { defaultValue: 'Report Seller' })
      : target.targetType === 'review'
        ? t('trust.reportTargetReview', { defaultValue: 'Report Review' })
        : target.targetType === 'account'
          ? t('trust.reportTargetAccount', { defaultValue: 'Report Account' })
          : t('trust.reportTargetProduct', { defaultValue: 'Report Product' });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reporterUid) {
      setErrorMsg(t('trust.signInToReport', { defaultValue: 'Please sign in to submit a report.' }));
      return;
    }
    const cleanDesc = description.trim();
    if (cleanDesc.length < 10) {
      setErrorMsg(
        t('trust.reportDescMin', {
          defaultValue: 'Please provide at least 10 characters explaining the issue.',
        }),
      );
      return;
    }
    const trimmedUrl = evidenceUrl.trim();
    if (trimmedUrl && !isSafeHttpUrl(trimmedUrl)) {
      setErrorMsg(
        t('trust.reportEvidenceInvalid', {
          defaultValue: 'Evidence link must start with https:// or http://.',
        }),
      );
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      await submitTrustReport({
        reporterUid,
        reporterName: reporterName || 'Marketplace Member',
        targetType: target.targetType,
        targetId: target.targetId,
        targetOwnerId: target.targetOwnerId,
        targetPreview: target.targetPreview,
        category,
        description: cleanDesc,
        evidenceUrls: trimmedUrl ? [trimmedUrl] : [],
      });
      setDescription('');
      setEvidenceUrl('');
      onSubmitted(
        t('trust.reportSubmittedToast', {
          defaultValue: 'Report submitted confidentially for human moderation review.',
        }),
      );
      onClose();
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600" />
            <h3 className="text-sm font-bold text-[#101B35] dark:text-white">{targetTitle}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close', { defaultValue: 'Close' })}
            className="w-9 h-9 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-3.5">
          <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 truncate">
            {target.targetPreview}
          </div>

          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 text-[11px] text-sky-900 dark:text-sky-200 leading-relaxed">
            <Shield className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span>
              {t('trust.reportPrivacyNotice', {
                defaultValue:
                  'Your identity is kept confidential from the reported party. Every report is reviewed by an authorized human moderator before any account action is taken.',
              })}
            </span>
          </div>

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t('trust.reportCategoryLabel', { defaultValue: 'Concern category' })}
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as TrustReportCategory)}
              className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {t(`trust.cat_${c.value}`, { defaultValue: c.fallback })}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t('trust.reportDetailsLabel', { defaultValue: 'Describe what happened' })}
            </label>
            <textarea
              required
              minLength={10}
              maxLength={1500}
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('trust.reportDetailsPlaceholder', {
                defaultValue: 'Provide clear, factual details so our moderation team can investigate.',
              })}
              className="w-full p-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t('trust.reportEvidenceLabel', { defaultValue: 'Evidence link (optional)' })}
            </label>
            <input
              type="url"
              value={evidenceUrl}
              onChange={(e) => setEvidenceUrl(e.target.value)}
              placeholder="https://..."
              className="w-full min-h-[40px] px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
            >
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[42px] px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {t('trust.submitReportBtn', { defaultValue: 'Submit Report' })}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
