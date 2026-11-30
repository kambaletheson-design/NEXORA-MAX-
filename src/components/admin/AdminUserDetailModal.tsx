import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Ban,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Globe,
  Mail,
  Phone,
  Shield,
  ShieldAlert,
  UserCheck,
  X,
} from 'lucide-react';
import type { AdminUserRecord, UserAccountStatus } from '../../types/domain';
import { updateUserAccountStatusAdmin } from '../../services/adminService';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';

interface AdminUserDetailModalProps {
  user: AdminUserRecord;
  formatTimestamp: (ms: number | null) => string;
  onClose: () => void;
  onStatusChanged: (uid: string, nextStatus: UserAccountStatus) => void;
}

export function AdminUserDetailModal({
  user,
  formatTimestamp,
  onClose,
  onStatusChanged,
}: AdminUserDetailModalProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );

  const handleToggleStatus = async () => {
    if (user.isOwnerAccount) return;
    const nextStatus: UserAccountStatus = user.accountStatus === 'active' ? 'suspended' : 'active';
    setBusy(true);
    setFeedback(null);
    try {
      await updateUserAccountStatusAdmin(user.uid, nextStatus);
      onStatusChanged(user.uid, nextStatus);
      setFeedback({ type: 'success', message: t('admin.details.statusUpdated') });
    } catch (error) {
      setFeedback({
        type: 'error',
        message: getFriendlyErrorMessage(error),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-slate-950/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-user-detail-title"
    >
      <div className="w-full max-w-2xl h-full bg-white dark:bg-slate-900 border-s border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t('admin.details.title')}
            </div>
            <h2
              id="admin-user-detail-title"
              className="text-lg font-display font-bold text-slate-900 dark:text-slate-100 truncate mt-0.5"
            >
              {user.displayName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {feedback && (
            <div
              className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
                  : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{feedback.message}</span>
            </div>
          )}

          {/* Account Status & Moderation Action */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {t('admin.table.accountStatus')}
              </div>
              <div className="flex items-center gap-2">
                {user.accountStatus === 'active' ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {t('admin.status.active')}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900">
                    <Ban className="w-3.5 h-3.5" />
                    {t('admin.status.suspended')}
                  </span>
                )}
                {user.isOwnerAccount && (
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-900">
                    <Shield className="w-3.5 h-3.5" />
                    {t('admin.verifiedBadge')}
                  </span>
                )}
              </div>
            </div>

            {user.isOwnerAccount ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t('admin.details.ownerProtected')}
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleToggleStatus()}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 ${
                  user.accountStatus === 'active'
                    ? 'border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70'
                    : 'bg-teal-600 text-white hover:bg-teal-700'
                }`}
              >
                {user.accountStatus === 'active' ? (
                  <>
                    <Ban className="w-3.5 h-3.5" />
                    <span>{t('admin.details.suspendAction')}</span>
                  </>
                ) : (
                  <>
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>{t('admin.details.activateAction')}</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Identity & Contact Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <Mail className="w-3.5 h-3.5" />
                <span>{t('admin.table.email')}</span>
              </div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100 break-all">
                {user.email || t('admin.details.notProvided')}
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <Phone className="w-3.5 h-3.5" />
                <span>{t('admin.details.phone')}</span>
              </div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100 font-mono-tabular">
                {user.phone || t('admin.details.notProvided')}
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <Calendar className="w-3.5 h-3.5" />
                <span>{t('admin.table.registeredAt')}</span>
              </div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100 font-mono-tabular">
                {formatTimestamp(user.createdAtMs)}
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <Clock className="w-3.5 h-3.5" />
                <span>{t('admin.table.lastLogin')}</span>
              </div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100 font-mono-tabular">
                {user.lastLoginAtMs ? formatTimestamp(user.lastLoginAtMs) : t('admin.table.never')}
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <UserCheck className="w-3.5 h-3.5" />
                <span>{t('admin.details.role')}</span>
              </div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {t(`roles.${user.role}`, { defaultValue: user.role })}
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <Globe className="w-3.5 h-3.5" />
                <span>{t('admin.details.language')}</span>
              </div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100 uppercase font-mono-tabular">
                {user.language}
              </div>
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t('admin.details.uid')}
            </div>
            <div className="text-xs font-mono text-slate-700 dark:text-slate-300 mt-1 break-all">
              {user.uid}
            </div>
          </div>

          {/* Registered Business Workspaces */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t('admin.details.businessesTitle', { count: user.businesses.length })}
              </h3>
            </div>

            {user.businesses.length === 0 ? (
              <div className="p-5 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 text-center">
                {t('admin.details.noBusinessWorkspaces')}
              </div>
            ) : (
              <div className="space-y-3">
                {user.businesses.map((biz) => (
                  <div
                    key={biz.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {biz.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {biz.industry} · {biz.country}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 uppercase font-mono-tabular">
                        {biz.subscriptionPlan}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <div>
                        <div className="text-slate-400">{t('admin.businessesTable.currency')}</div>
                        <div className="font-mono-tabular font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                          {biz.currency}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">{t('admin.details.timezone')}</div>
                        <div className="font-mono-tabular font-medium text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                          {biz.timezone || 'UTC'}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">{t('admin.details.taxRate')}</div>
                        <div className="font-mono-tabular font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                          {biz.taxRate}%
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">{t('common.status')}</div>
                        <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5 capitalize">
                          {biz.subscriptionStatus}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
