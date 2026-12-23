import { Clock, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  formatHonestAccountAge,
  resolvePublicTrustBadgeState,
} from '../../../shared/marketplaceTrustEngine';
import type { VerifiedSellerBadge } from '../../types/domain';

interface TrustBadgeProps {
  badge?: VerifiedSellerBadge | null;
  sellerCreatedAt?: unknown;
  compact?: boolean;
  showUnverified?: boolean;
}

export function TrustBadge({
  badge,
  sellerCreatedAt,
  compact = false,
  showUnverified = false,
}: TrustBadgeProps) {
  const { t, i18n } = useTranslation();
  const state = resolvePublicTrustBadgeState(badge);
  const ageLabel = sellerCreatedAt ? formatHonestAccountAge(sellerCreatedAt, i18n.language) : null;

  if (state === 'unverified' && !showUnverified && !ageLabel) {
    return null;
  }

  const expiryText =
    badge?.expiresAtIso && !Number.isNaN(Date.parse(badge.expiresAtIso))
      ? new Date(badge.expiresAtIso).toLocaleDateString()
      : '';

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {state === 'verified' && badge && (
        <span
          title={
            expiryText
              ? t('trust.badgeVerifiedUntil', {
                  date: expiryText,
                  defaultValue: `Verified by human review until ${expiryText}`,
                })
              : t('trust.badgeVerifiedTooltip', {
                  defaultValue: 'Verified by authorized human review',
                })
          }
          className={`inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-semibold whitespace-nowrap ${
            compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'
          }`}
        >
          <ShieldCheck className={compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
          <span>
            {badge.entityType === 'business'
              ? t('trust.verifiedBusiness', { defaultValue: 'Verified Business' })
              : t('trust.verifiedIndividual', { defaultValue: 'Verified Seller' })}
          </span>
        </span>
      )}

      {state === 'expired' && (
        <span
          className={`inline-flex items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-medium whitespace-nowrap ${
            compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'
          }`}
        >
          <ShieldAlert className={compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
          <span>{t('trust.verificationExpired', { defaultValue: 'Verification Expired' })}</span>
        </span>
      )}

      {state === 'unverified' && showUnverified && (
        <span
          className={`inline-flex items-center gap-1 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap ${
            compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'
          }`}
        >
          <ShieldQuestion className={compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
          <span>{t('trust.unverifiedSeller', { defaultValue: 'Unverified' })}</span>
        </span>
      )}

      {!compact && ageLabel && (
        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
          <Clock className="w-3 h-3 shrink-0" />
          <span>{ageLabel}</span>
        </span>
      )}
    </span>
  );
}
