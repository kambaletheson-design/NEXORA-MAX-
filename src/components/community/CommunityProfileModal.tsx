import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Ban,
  Building2,
  Flag,
  Globe,
  MessageSquare,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import type { CommunityPost, CommunityProfile } from '../../types/domain';

interface CommunityProfileModalProps {
  profile: CommunityProfile | null;
  currentUid: string;
  isFollowing: boolean;
  followersCount: number;
  followingCount: number;
  recentPosts: CommunityPost[];
  fmtDateTime: (val: unknown) => string;
  onClose: () => void;
  onToggleFollow: (profile: CommunityProfile, isFollowing: boolean) => Promise<void>;
  onStartMessage: (uid: string) => Promise<void>;
  onBlockUser: (uid: string, name: string) => Promise<void>;
  onReportUser: (profile: CommunityProfile) => void;
}

export function CommunityProfileModal({
  profile,
  currentUid,
  isFollowing,
  followersCount,
  followingCount,
  recentPosts,
  fmtDateTime,
  onClose,
  onToggleFollow,
  onStartMessage,
  onBlockUser,
  onReportUser,
}: CommunityProfileModalProps) {
  const { t } = useTranslation();
  const [busyFollow, setBusyFollow] = useState(false);

  if (!profile) return null;

  const isSelf = profile.uid === currentUid;

  const handleFollow = async () => {
    if (busyFollow || isSelf) return;
    setBusyFollow(true);
    try {
      await onToggleFollow(profile, isFollowing);
    } finally {
      setBusyFollow(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Top bar */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100 truncate">
            {t('community.network.memberSince')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {/* Identity Header */}
          <div className="flex items-start gap-3.5">
            <div className="w-14 h-14 rounded-2xl bg-slate-900 dark:bg-teal-600 text-white flex items-center justify-center font-display font-bold text-lg shrink-0">
              {profile.displayName.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <h3 className="font-display font-bold text-lg text-slate-900 dark:text-slate-100 leading-tight">
                {profile.displayName}
              </h3>
              {profile.businessName && (
                <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-700 dark:text-teal-400">
                  <Building2 className="w-4 h-4 shrink-0" />
                  <span className="truncate">{profile.businessName}</span>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                <span>{t(`roles.${profile.role}`)}</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <Globe className="w-3.5 h-3.5" />
                  {profile.country}
                </span>
              </div>
            </div>
          </div>

          {/* Follower & Activity Stats (Tabular Numerals, No Pills) */}
          <div className="grid grid-cols-3 divide-x divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/70 dark:bg-slate-800/40">
            <div className="p-3 text-center">
              <div className="font-mono-tabular font-bold text-base text-slate-900 dark:text-slate-100">
                {followersCount}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('community.network.followers')}
              </div>
            </div>
            <div className="p-3 text-center">
              <div className="font-mono-tabular font-bold text-base text-slate-900 dark:text-slate-100">
                {followingCount}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('community.network.followingCount')}
              </div>
            </div>
            <div className="p-3 text-center">
              <div className="font-mono-tabular font-bold text-base text-slate-900 dark:text-slate-100">
                {recentPosts.length}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('community.network.recentPosts')}
              </div>
            </div>
          </div>

          {/* Expertise & Bio */}
          {(profile.expertise || profile.bio) && (
            <div className="space-y-2 text-sm">
              {profile.expertise && (
                <div>
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 block">
                    {t('community.network.expertise')}
                  </span>
                  <p className="text-slate-800 dark:text-slate-200 font-medium mt-0.5">
                    {profile.expertise}
                  </p>
                </div>
              )}
              {profile.bio && (
                <div>
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 block">
                    {t('community.network.bio')}
                  </span>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed mt-0.5 whitespace-pre-line">
                    {profile.bio}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Action Buttons */}
          {!isSelf && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyFollow}
                onClick={() => void handleFollow()}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                  isFollowing
                    ? 'border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
                    : 'bg-teal-700 text-white hover:opacity-90'
                }`}
              >
                {isFollowing ? <UserCheck className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
                {isFollowing ? t('community.network.following') : t('community.network.follow')}
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  void onStartMessage(profile.uid);
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 whitespace-nowrap"
              >
                <MessageSquare className="w-4 h-4" />
                {t('community.network.connectMessage')}
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onReportUser(profile);
                }}
                aria-label={t('community.feed.report')}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-amber-700 dark:text-amber-400 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Flag className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  void onBlockUser(profile.uid, profile.displayName);
                }}
                aria-label={t('community.feed.blockUser')}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <Ban className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Recent Discussions */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t('community.network.recentPosts')}
            </h4>
            {recentPosts.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('community.network.noPostsYet')}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {recentPosts.slice(0, 5).map((p) => (
                  <div key={p.id} className="p-3 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="text-teal-700 dark:text-teal-400 font-medium">
                        {t(`community.categories.${p.category}`)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{fmtDateTime(p.createdAt)}</span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {p.title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                      {p.likesCount} {t('community.feed.like')} · {p.commentsCount} {t('community.feed.comment')}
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
