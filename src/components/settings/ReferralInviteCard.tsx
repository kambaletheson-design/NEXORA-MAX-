import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Gift, MessageCircle, Users } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { subscribeMyReferrals } from '../../services/firestoreService';
import {
  buildReferralLink,
  buildReferralShareMessage,
  buildWhatsAppShareHref,
  getDisplayReferralCode,
} from '../../lib/referral';
import { copyTextSafe } from '../../lib/trackingShare';
import type { ReferralRecord } from '../../types/domain';

export function ReferralInviteCard({ highlighted = false }: { highlighted?: boolean }) {
  const { t, i18n } = useTranslation();
  const { user, activeBusiness } = useAuth();
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [copied, setCopied] = useState(false);

  const uid = user?.uid || '';

  useEffect(() => {
    if (!uid) {
      setReferrals([]);
      return;
    }
    const unsub = subscribeMyReferrals(uid, setReferrals);
    return () => unsub();
  }, [uid]);

  const referralCode = useMemo(() => (uid ? getDisplayReferralCode(uid) : ''), [uid]);
  const referralLink = useMemo(() => (uid ? buildReferralLink(uid) : ''), [uid]);
  const shareMessage = useMemo(
    () =>
      uid
        ? buildReferralShareMessage({
            uid,
            businessName: activeBusiness?.name,
            language: i18n.language,
          })
        : '',
    [uid, activeBusiness?.name, i18n.language],
  );
  const waHref = useMemo(
    () => (shareMessage ? buildWhatsAppShareHref(shareMessage) : 'https://wa.me/'),
    [shareMessage],
  );

  const invitedBusinessesCount = useMemo(
    () => referrals.filter((r) => r.businessCreated || r.status === 'business_created').length,
    [referrals],
  );

  if (!uid) return null;

  const handleCopy = async () => {
    const ok = await copyTextSafe(referralLink);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div
      id="section-referrals"
      className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 space-y-5 scroll-mt-20 ${
        highlighted ? 'ring-2 ring-[#64748B]/70' : ''
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800">
            <Gift className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-display font-semibold text-[#101B35] dark:text-white">
              {t('referrals.title')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{t('referrals.subtitle')}</p>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-xs font-bold text-[#101B35] dark:text-slate-100">
          {t('referrals.codeLabel')}: {referralCode}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900">
          <p className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
            {t('referrals.invitedBusinessesLabel')}
          </p>
          <p className="text-2xl font-display font-bold text-[#101B35] dark:text-white mt-0.5 tabular-nums">
            {invitedBusinessesCount}
          </p>
        </div>
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
            {t('referrals.invitedUsersLabel')}
          </p>
          <p className="text-2xl font-display font-bold text-[#101B35] dark:text-white mt-0.5 tabular-nums">
            {referrals.length}
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
          {t('referrals.yourLinkLabel')}
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            readOnly
            value={referralLink}
            aria-label={t('referrals.yourLinkLabel')}
            className="flex-1 min-w-0 px-3 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-700 dark:text-slate-200 select-all"
          />
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold shrink-0"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copied ? t('referrals.copiedBtn') : t('referrals.copyLinkBtn')}</span>
          </button>
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[42px] rounded-lg bg-[#25D366] hover:bg-[#1FB857] text-slate-950 text-xs font-semibold shrink-0"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>{t('referrals.shareWhatsAppBtn')}</span>
          </a>
        </div>
      </div>

      {referrals.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#079B87]" />
            <span>{t('referrals.recentTitle')}</span>
          </h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {referrals.slice(0, 6).map((item) => (
              <div key={item.id} className="py-2 flex items-center justify-between gap-2">
                <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                  {item.referredDisplayName || item.referredUid.slice(0, 8)}
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                    item.businessCreated || item.status === 'business_created'
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {item.businessCreated || item.status === 'business_created'
                    ? t('referrals.statusBusinessCreated')
                    : t('referrals.statusSignedUp')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
