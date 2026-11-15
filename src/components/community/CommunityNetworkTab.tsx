import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Ban,
  Edit3,
  Eye,
  Flag,
  Globe,
  MessageSquare,
  ShieldAlert,
  Unlock,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import {
  GLOBAL_COUNTRIES,
  type CommunityBlock,
  type CommunityProfile,
} from '../../types/domain';

interface CommunityNetworkTabProps {
  profiles: CommunityProfile[];
  myProfile: CommunityProfile | null;
  currentUid: string;
  blocks: CommunityBlock[];
  followingUids: Set<string>;
  followersCountByUid: Map<string, number>;
  followingCountByUid: Map<string, number>;
  selectedCountry: string;
  onSelectCountry: (country: string) => void;
  onSaveMyProfile: (patch: {
    country: string;
    businessName: string;
    expertise: string;
    bio: string;
  }) => Promise<void>;
  onToggleFollow: (member: CommunityProfile, isFollowing: boolean) => Promise<void>;
  onViewProfile: (uid: string) => void;
  onStartMessage: (member: CommunityProfile) => Promise<void>;
  onBlockUser: (targetUid: string, targetName: string) => Promise<void>;
  onUnblockUser: (blockedUid: string) => Promise<void>;
  onReportUser: (member: CommunityProfile) => void;
}

export function CommunityNetworkTab({
  profiles,
  myProfile,
  currentUid,
  blocks,
  followingUids,
  followersCountByUid,
  followingCountByUid,
  selectedCountry,
  onSelectCountry,
  onSaveMyProfile,
  onToggleFollow,
  onViewProfile,
  onStartMessage,
  onBlockUser,
  onUnblockUser,
  onReportUser,
}: CommunityNetworkTabProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [country, setCountry] = useState(myProfile?.country || 'Tanzania');
  const [businessName, setBusinessName] = useState(myProfile?.businessName || '');
  const [expertise, setExpertise] = useState(myProfile?.expertise || '');
  const [bio, setBio] = useState(myProfile?.bio || '');
  const [saving, setSaving] = useState(false);
  const [busyFollowUid, setBusyFollowUid] = useState<string | null>(null);

  const countryStats = new Map<string, number>();
  profiles.forEach((p) => {
    const c = p.country || 'Global';
    countryStats.set(c, (countryStats.get(c) || 0) + 1);
  });
  const activeCountries = Array.from(countryStats.entries()).sort((a, b) => b[1] - a[1]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await onSaveMyProfile({ country, businessName, expertise, bio });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Edit Profile Trigger */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
            {t('community.network.title')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            {t('community.network.subtitle')}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setCountry(myProfile?.country || 'Tanzania');
            setBusinessName(myProfile?.businessName || '');
            setExpertise(myProfile?.expertise || '');
            setBio(myProfile?.bio || '');
            setEditing((v) => !v);
          }}
          className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          <Edit3 className="w-4 h-4 text-teal-600" />
          {t('community.network.editMyProfile')}
        </button>
      </div>

      {editing && (
        <form
          onSubmit={(e) => void handleSave(e)}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('community.composer.country')}
              </label>
              <select
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              >
                {GLOBAL_COUNTRIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('community.network.businessName')}
              </label>
              <input
                type="text"
                maxLength={120}
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                className="w-full px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {t('community.network.expertise')}
              </label>
              <input
                type="text"
                maxLength={160}
                value={expertise}
                onChange={(e) => setExpertise(e.target.value)}
                className="w-full px-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {t('community.network.bio')}
            </label>
            <textarea
              rows={2}
              maxLength={400}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 min-h-[44px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold"
            >
              {t('common.save')}
            </button>
          </div>
        </form>
      )}

      {/* Country-Based Business Communities */}
      <section className="space-y-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {t('community.network.countryHubs')}
        </h3>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onSelectCountry('ALL')}
            className={`px-3.5 min-h-[40px] rounded-xl border text-xs font-medium transition-colors whitespace-nowrap ${
              selectedCountry === 'ALL'
                ? 'bg-slate-900 dark:bg-teal-600 text-white border-transparent'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {t('community.feed.allCountries')} ({profiles.length})
          </button>
          {activeCountries.map(([countryName, count]) => (
            <button
              key={countryName}
              type="button"
              onClick={() => onSelectCountry(countryName)}
              className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl border text-xs font-medium transition-colors whitespace-nowrap ${
                selectedCountry === countryName
                  ? 'bg-slate-900 dark:bg-teal-600 text-white border-transparent'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Globe className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
              <span>{countryName}</span>
              <span className="font-mono-tabular opacity-75">({count})</span>
            </button>
          ))}
        </div>
      </section>

      {/* Members Directory */}
      {profiles.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-500">
          {t('community.network.emptyMembers')}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {profiles.map((member) => {
            const isSelf = member.uid === currentUid;
            const isFollowing = followingUids.has(member.uid);
            const followersCount = followersCountByUid.get(member.uid) || 0;
            const followingCount = followingCountByUid.get(member.uid) || 0;
            return (
              <div
                key={member.uid}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => onViewProfile(member.uid)}
                    className="w-full flex items-start gap-3 text-start group"
                  >
                    <div className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-teal-600 text-white flex items-center justify-center font-display font-bold text-sm shrink-0">
                      {member.displayName.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100 group-hover:text-teal-700 dark:group-hover:text-teal-400 transition-colors truncate">
                        {member.displayName}
                      </h4>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {t(`roles.${member.role}`)} · {member.country}
                      </div>
                    </div>
                  </button>

                  {member.businessName && (
                    <div className="text-xs font-semibold text-teal-700 dark:text-teal-400">
                      {member.businessName}
                    </div>
                  )}
                  {member.expertise && (
                    <div className="text-xs text-slate-700 dark:text-slate-300 font-medium">
                      {member.expertise}
                    </div>
                  )}
                  {member.bio && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-3">
                      {member.bio}
                    </p>
                  )}

                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    <span>
                      {followersCount} {t('community.network.followers')}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {followingCount} {t('community.network.followingCount')}
                    </span>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
                  {!isSelf && (
                    <button
                      type="button"
                      disabled={busyFollowUid === member.uid}
                      onClick={async () => {
                        setBusyFollowUid(member.uid);
                        try {
                          await onToggleFollow(member, isFollowing);
                        } finally {
                          setBusyFollowUid(null);
                        }
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 px-3 min-h-[40px] rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                        isFollowing
                          ? 'border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
                          : 'bg-teal-700 text-white hover:opacity-90'
                      }`}
                    >
                      {isFollowing ? <UserCheck className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                      {isFollowing ? t('community.network.following') : t('community.network.follow')}
                    </button>
                  )}

                  {!isSelf && (
                    <button
                      type="button"
                      onClick={() => void onStartMessage(member)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 min-h-[40px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 whitespace-nowrap"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      {t('community.network.connectMessage')}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onViewProfile(member.uid)}
                    aria-label={t('community.network.viewProfile')}
                    className="min-w-[40px] min-h-[40px] px-2.5 flex items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    {isSelf && <span>{t('community.network.viewProfile')}</span>}
                  </button>

                  {!isSelf && (
                    <>
                      <button
                        type="button"
                        onClick={() => onReportUser(member)}
                        aria-label={t('community.feed.report')}
                        className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-amber-700 dark:text-amber-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Flag className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onBlockUser(member.uid, member.displayName)}
                        aria-label={t('community.feed.blockUser')}
                        className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        <Ban className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Blocked Users Manager */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          <ShieldAlert className="w-4 h-4" />
          <span>{t('community.network.blockedTitle')}</span>
        </div>
        {blocks.length === 0 ? (
          <p className="text-xs text-slate-500">{t('community.network.noBlocked')}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {blocks.map((b) => (
              <div
                key={b.id}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs"
              >
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {b.blockedName}
                </span>
                <button
                  type="button"
                  onClick={() => void onUnblockUser(b.blockedUid)}
                  className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                >
                  <Unlock className="w-3 h-3" />
                  {t('community.feed.unblockUser')}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
