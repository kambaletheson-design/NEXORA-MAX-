import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, Flag, Loader2, ShieldCheck, X } from 'lucide-react';
import {
  blockMessagingUser,
  submitMessagingReport,
  unblockMessagingUser,
} from '../../services/messagingService';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import type { CommunityReportReason } from '../../types/domain';

interface ReportAbuseModalProps {
  open: boolean;
  onClose: () => void;
  reporterName: string;
  targetType: 'user' | 'direct_message' | 'group_message' | 'group';
  targetId: string;
  targetUid?: string;
  conversationOrGroupId?: string;
  targetPreview: string;
  onSubmitted: (msg: string) => void;
}

const REPORT_REASONS: CommunityReportReason[] = [
  'spam',
  'harassment',
  'fraud',
  'inappropriate',
  'misinformation',
];

export function ReportAbuseModal({
  open,
  onClose,
  reporterName,
  targetType,
  targetId,
  targetUid,
  conversationOrGroupId,
  targetPreview,
  onSubmitted,
}: ReportAbuseModalProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState<CommunityReportReason>('spam');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await submitMessagingReport({
        reporterName,
        targetType,
        targetId,
        targetUid,
        conversationOrGroupId,
        targetPreview,
        reason,
        details: details.trim() || undefined,
      });
      setDetails('');
      onSubmitted(t('messages.moderation.reportSubmitted'));
      onClose();
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Flag className="w-4 h-4 text-rose-600" />
            <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
              {t('messages.moderation.reportTitle')}
            </h2>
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

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 truncate">
            {targetPreview}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              {t('messages.moderation.reasonLabel')}
            </label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value as CommunityReportReason)}
              className="w-full px-3 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            >
              {REPORT_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(`messages.moderation.reasons.${r}`)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              {t('messages.moderation.detailsLabel')}
            </label>
            <textarea
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              rows={3}
              maxLength={600}
              placeholder={t('messages.moderation.detailsPlaceholder')}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{t('messages.moderation.submitReportBtn')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface BlockConfirmModalProps {
  open: boolean;
  onClose: () => void;
  targetUid: string;
  targetName: string;
  currentlyBlockedByMe: boolean;
  onCompleted: (msg: string) => void;
}

export function BlockConfirmModal({
  open,
  onClose,
  targetUid,
  targetName,
  currentlyBlockedByMe,
  onCompleted,
}: BlockConfirmModalProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleConfirm = async () => {
    setError(null);
    setBusy(true);
    try {
      if (currentlyBlockedByMe) {
        await unblockMessagingUser(targetUid);
        onCompleted(t('messages.moderation.unblockedFeedback', { name: targetName }));
      } else {
        await blockMessagingUser({ blockedUid: targetUid, blockedName: targetName });
        onCompleted(t('messages.moderation.blockedFeedback', { name: targetName }));
      }
      onClose();
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              currentlyBlockedByMe
                ? 'bg-teal-50 dark:bg-teal-950/50 text-[#079B87]'
                : 'bg-rose-50 dark:bg-rose-950/50 text-rose-600'
            }`}
          >
            {currentlyBlockedByMe ? <ShieldCheck className="w-5 h-5" /> : <Ban className="w-5 h-5" />}
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
              {currentlyBlockedByMe
                ? t('messages.moderation.unblockTitle', { name: targetName })
                : t('messages.moderation.blockTitle', { name: targetName })}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {currentlyBlockedByMe
                ? t('messages.moderation.unblockDesc')
                : t('messages.moderation.blockDesc')}
            </p>
          </div>
        </div>

        {error && (
          <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleConfirm()}
            className={`inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl text-white text-xs font-semibold disabled:opacity-50 ${
              currentlyBlockedByMe
                ? 'bg-[#079B87] hover:bg-[#067F6F]'
                : 'bg-rose-600 hover:bg-rose-700'
            }`}
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>
              {currentlyBlockedByMe
                ? t('messages.moderation.unblockBtn')
                : t('messages.moderation.blockBtn')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
