import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Ban,
  CheckCircle2,
  Eye,
  MessageSquare,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  CommunityComment,
  CommunityGroup,
  CommunityPost,
  CommunityProfile,
  CommunityReport,
  CommunityReportStatus,
  CommunitySuspension,
} from '../../types/domain';

type AdminSubTab = 'reports' | 'posts' | 'groups' | 'users';

interface CommunityModerationTabProps {
  reports: CommunityReport[];
  posts: CommunityPost[];
  comments: CommunityComment[];
  groups: CommunityGroup[];
  profiles: CommunityProfile[];
  suspensions: CommunitySuspension[];
  currentUid: string;
  fmtDateTime: (val: unknown) => string;
  onUpdateStatus: (reportId: string, status: CommunityReportStatus, notes?: string) => Promise<void>;
  onDeleteFlaggedTarget: (report: CommunityReport) => Promise<void>;
  onDeletePost: (post: CommunityPost) => Promise<void>;
  onDeleteComment: (comment: CommunityComment, post?: CommunityPost) => Promise<void>;
  onDeleteGroup: (group: CommunityGroup) => Promise<void>;
  onSuspendUser: (uid: string, displayName: string, reason: string) => Promise<void>;
  onUnsuspendUser: (uid: string) => Promise<void>;
}

export function CommunityModerationTab({
  reports,
  posts,
  comments,
  groups,
  profiles,
  suspensions,
  currentUid,
  fmtDateTime,
  onUpdateStatus,
  onDeleteFlaggedTarget,
  onDeletePost,
  onDeleteComment,
  onDeleteGroup,
  onSuspendUser,
  onUnsuspendUser,
}: CommunityModerationTabProps) {
  const { t } = useTranslation();
  const [subTab, setSubTab] = useState<AdminSubTab>('reports');
  const [filterQuery, setFilterQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<{ uid: string; displayName: string } | null>(null);
  const [suspendReason, setSuspendReason] = useState('');

  const suspendedMap = useMemo(
    () => new Map(suspensions.map((s) => [s.uid, s])),
    [suspensions],
  );

  const postById = useMemo(() => new Map(posts.map((p) => [p.id, p])), [posts]);
  const postCountsByUid = useMemo(() => {
    const m = new Map<string, number>();
    posts.forEach((p) => m.set(p.authorUid, (m.get(p.authorUid) || 0) + 1));
    return m;
  }, [posts]);

  const q = filterQuery.trim().toLowerCase();

  const filteredPosts = useMemo(
    () =>
      posts.filter(
        (p) =>
          !q ||
          `${p.title} ${p.content} ${p.authorName} ${p.category}`.toLowerCase().includes(q),
      ),
    [posts, q],
  );

  const filteredComments = useMemo(
    () =>
      comments.filter(
        (c) => !q || `${c.content} ${c.authorName}`.toLowerCase().includes(q),
      ),
    [comments, q],
  );

  const filteredGroups = useMemo(
    () =>
      groups.filter(
        (g) =>
          !q ||
          `${g.name} ${g.description} ${g.category} ${g.country}`.toLowerCase().includes(q),
      ),
    [groups, q],
  );

  const filteredProfiles = useMemo(
    () =>
      profiles.filter(
        (m) =>
          !q ||
          `${m.displayName} ${m.businessName || ''} ${m.country} ${m.role}`
            .toLowerCase()
            .includes(q),
      ),
    [profiles, q],
  );

  const openReports = reports.filter((r) => r.status === 'open').length;

  const subTabs: Array<{ id: AdminSubTab; label: string; count: number }> = [
    { id: 'reports', label: t('community.moderation.tabs.reports'), count: openReports },
    { id: 'posts', label: t('community.moderation.tabs.posts'), count: posts.length },
    { id: 'groups', label: t('community.moderation.tabs.groups'), count: groups.length },
    { id: 'users', label: t('community.moderation.tabs.users'), count: profiles.length },
  ];

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
          {t('community.moderation.title')}
        </h2>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
          {t('community.moderation.subtitle')}
        </p>
      </div>

      {/* Admin Sub-Navigation + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {subTabs.map((tab) => {
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-slate-900 dark:bg-teal-600 text-white border-transparent'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <span>{tab.label}</span>
                <span className="font-mono-tabular opacity-80">({tab.count})</span>
              </button>
            );
          })}
        </div>

        {subTab !== 'reports' && (
          <div className="relative sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder={t('common.search')}
              className="w-full ps-9 pe-3 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
        )}
      </div>

      {/* Suspend Reason Modal */}
      {suspendTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
              {t('community.moderation.suspendUser')}: {suspendTarget.displayName}
            </h3>
            <textarea
              rows={3}
              maxLength={400}
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder={t('community.moderation.suspendReasonPlaceholder')}
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setSuspendTarget(null);
                  setSuspendReason('');
                }}
                className="px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={busyId === suspendTarget.uid}
                onClick={async () => {
                  const target = suspendTarget;
                  setBusyId(target.uid);
                  try {
                    await onSuspendUser(
                      target.uid,
                      target.displayName,
                      suspendReason.trim() || 'Community guidelines violation / spam',
                    );
                    setSuspendTarget(null);
                    setSuspendReason('');
                  } finally {
                    setBusyId(null);
                  }
                }}
                className="px-4 min-h-[42px] rounded-xl bg-red-600 text-white text-xs font-semibold disabled:opacity-50"
              >
                {t('community.moderation.suspendUser')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 1. User Reports Queue */}
      {subTab === 'reports' && (
        reports.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-2">
            <ShieldAlert className="w-7 h-7 text-slate-300 dark:text-slate-700 mx-auto" />
            <p className="text-sm text-slate-500">{t('community.moderation.empty')}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {reports.map((report) => {
              const busy = busyId === report.id;
              const locked = report.status === 'resolved';
              const targetAuthorSuspended = report.targetAuthorUid
                ? suspendedMap.has(report.targetAuthorUid)
                : false;
              return (
                <div
                  key={report.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      <span className="uppercase font-mono-tabular text-amber-700 dark:text-amber-400">
                        {report.targetType}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-slate-700 dark:text-slate-200">
                        {t(`community.reportModal.reasons.${report.reason}`)}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span
                        className={
                          report.status === 'open'
                            ? 'text-red-600 dark:text-red-400 font-semibold'
                            : report.status === 'resolved'
                              ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                              : 'text-slate-500'
                        }
                      >
                        {t(`community.moderation.status.${report.status}`)}
                      </span>
                    </div>
                    <span className="text-slate-400 font-mono-tabular">
                      {fmtDateTime(report.createdAt)}
                    </span>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-700 dark:text-slate-200 space-y-1">
                    <div>{report.targetPreview}</div>
                    {report.details && (
                      <div className="text-slate-500 dark:text-slate-400 italic">
                        {report.details}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-xs text-slate-500">
                      {t('community.moderation.reporter')}:{' '}
                      <strong className="text-slate-800 dark:text-slate-200">
                        {report.reporterName}
                      </strong>
                    </span>

                    <div className="flex flex-wrap items-center gap-2">
                      {!locked && (
                        <>
                          {report.status === 'open' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setBusyId(report.id);
                                try {
                                  await onUpdateStatus(report.id, 'reviewed');
                                } finally {
                                  setBusyId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              {t('community.moderation.markReviewed')}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusyId(report.id);
                              try {
                                await onUpdateStatus(report.id, 'resolved');
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-3 min-h-[38px] rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:opacity-90"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {t('community.moderation.resolve')}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusyId(report.id);
                              try {
                                await onUpdateStatus(report.id, 'dismissed');
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            {t('community.moderation.dismiss')}
                          </button>
                        </>
                      )}

                      {(report.targetType === 'post' || report.targetType === 'comment') && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusyId(report.id);
                            try {
                              await onDeleteFlaggedTarget(report);
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-3 min-h-[38px] rounded-lg bg-red-600 text-white text-xs font-semibold hover:opacity-90"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {report.targetType === 'post'
                            ? t('community.moderation.deleteTargetPost')
                            : t('community.moderation.deleteTargetComment')}
                        </button>
                      )}

                      {report.targetAuthorUid &&
                        report.targetAuthorUid !== currentUid &&
                        !targetAuthorSuspended && (
                          <button
                            type="button"
                            onClick={() =>
                              setSuspendTarget({
                                uid: report.targetAuthorUid!,
                                displayName:
                                  profiles.find((p) => p.uid === report.targetAuthorUid)
                                    ?.displayName || 'Member',
                              })
                            }
                            className="inline-flex items-center gap-1 px-3 min-h-[38px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            {t('community.moderation.suspendUser')}
                          </button>
                        )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* 2. Moderate All Posts & Comments */}
      {subTab === 'posts' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
            {filteredPosts.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500">
                {t('community.moderation.noPosts')}
              </p>
            ) : (
              filteredPosts.map((post) => (
                <div key={post.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {post.authorName}
                      </span>
                      <span>·</span>
                      <span>{t(`community.categories.${post.category}`)}</span>
                      <span>·</span>
                      <span className="font-mono-tabular">{fmtDateTime(post.createdAt)}</span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {post.title}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                      {post.content}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={busyId === post.id}
                    onClick={async () => {
                      setBusyId(post.id);
                      try {
                        await onDeletePost(post);
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg bg-red-600 text-white text-xs font-semibold hover:opacity-90 shrink-0 self-start sm:self-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {t('community.moderation.deletePost')}
                  </button>
                </div>
              ))
            )}
          </div>

          {filteredComments.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
              {filteredComments.slice(0, 40).map((comment) => (
                <div key={comment.id} className="p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {comment.authorName}
                      </span>
                      <span>·</span>
                      <span className="font-mono-tabular">{fmtDateTime(comment.createdAt)}</span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 line-clamp-2">
                      {comment.content}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === comment.id}
                    onClick={async () => {
                      setBusyId(comment.id);
                      try {
                        await onDeleteComment(comment, postById.get(comment.postId));
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-3 min-h-[36px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {t('community.moderation.deleteComment')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. Manage Groups */}
      {subTab === 'groups' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
          {filteredGroups.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              {t('community.moderation.noGroups')}
            </p>
          ) : (
            filteredGroups.map((group) => (
              <div key={group.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                    <Users className="w-3.5 h-3.5 text-teal-600" />
                    <span className="text-teal-700 dark:text-teal-400 font-medium">
                      {t(`community.categories.${group.category}`)}
                    </span>
                    <span>·</span>
                    <span>{group.country}</span>
                    <span>·</span>
                    <span className="font-mono-tabular">
                      {group.membersCount} {t('community.groups.members')}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {group.name}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                    {group.description}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={busyId === group.id}
                  onClick={async () => {
                    setBusyId(group.id);
                    try {
                      await onDeleteGroup(group);
                    } finally {
                      setBusyId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg bg-red-600 text-white text-xs font-semibold hover:opacity-90 shrink-0 self-start sm:self-center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {t('community.moderation.deleteGroup')}
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {/* 4. Manage Users & Anti-Spam Suspensions */}
      {subTab === 'users' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
          {filteredProfiles.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              {t('community.moderation.noUsers')}
            </p>
          ) : (
            filteredProfiles.map((member) => {
              const suspension = suspendedMap.get(member.uid);
              const isSelf = member.uid === currentUid;
              const postCount = postCountsByUid.get(member.uid) || 0;
              return (
                <div key={member.uid} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {member.displayName}
                      </span>
                      {member.businessName && (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          · {member.businessName}
                        </span>
                      )}
                      {suspension && (
                        <span className="text-xs font-semibold text-red-600 dark:text-red-400">
                          · {t('community.moderation.suspendedBadge')}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                      {t(`roles.${member.role}`)} · {member.country} · {postCount}{' '}
                      {t('community.network.recentPosts')}
                    </div>
                    {suspension && (
                      <div className="text-xs text-red-600 dark:text-red-400 italic">
                        {suspension.reason}
                      </div>
                    )}
                  </div>

                  {!isSelf && (
                    suspension ? (
                      <button
                        type="button"
                        disabled={busyId === member.uid}
                        onClick={async () => {
                          setBusyId(member.uid);
                          try {
                            await onUnsuspendUser(member.uid);
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:opacity-90 shrink-0 self-start sm:self-center"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {t('community.moderation.unsuspendUser')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setSuspendTarget({
                            uid: member.uid,
                            displayName: member.displayName,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 shrink-0 self-start sm:self-center"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        {t('community.moderation.suspendUser')}
                      </button>
                    )
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
