import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Camera,
  Check,
  Crown,
  Loader2,
  LogOut,
  Search,
  Shield,
  ShieldOff,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  filterDirectoryProfilesForSearch,
  formatLastSeenLabel,
  isUserEffectivelyOnline,
  validateChatAttachmentFile,
} from '../../../shared/messagingEngine';
import {
  addMemberDirectlyByAdmin,
  createBusinessGroup,
  inviteUserToGroup,
  removeGroupMember,
  revokeGroupInvite,
  updateBusinessGroupInfo,
  updateGroupMemberRole,
} from '../../services/messagingService';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import type {
  BusinessGroup,
  BusinessGroupMember,
  DirectConversationParticipantSnapshot,
  GroupInvite,
  MessagingBlock,
  MessagingProfile,
  SupportedLanguage,
} from '../../types/domain';

function AvatarInitials({
  name,
  photoUrl,
  size = 'md',
}: {
  name: string;
  photoUrl?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const cls =
    size === 'lg'
      ? 'w-16 h-16 text-lg'
      : size === 'sm'
        ? 'w-8 h-8 text-xs'
        : 'w-10 h-10 text-sm';

  if (photoUrl) {
    return (
      <img
        src={photoUrl}
        alt={name}
        className={`${cls} rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0`}
      />
    );
  }
  const letters = (name || 'BG')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase();
  return (
    <div
      className={`${cls} rounded-full bg-[#101B35] text-teal-300 dark:bg-teal-950/80 dark:border dark:border-teal-800 flex items-center justify-center font-display font-bold shrink-0`}
    >
      {letters || 'BG'}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1. Create Group Modal
// ---------------------------------------------------------------------------

interface CreateGroupModalProps {
  open: boolean;
  onClose: () => void;
  creatorProfile: DirectConversationParticipantSnapshot;
  activeBusinessId?: string;
  directoryProfiles: MessagingProfile[];
  blocks: MessagingBlock[];
  language: SupportedLanguage;
  onCreated: (group: BusinessGroup) => void;
}

export function CreateGroupModal({
  open,
  onClose,
  creatorProfile,
  activeBusinessId,
  directoryProfiles,
  blocks,
  language,
  onCreated,
}: CreateGroupModalProps) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [pictureFile, setPictureFile] = useState<File | null>(null);
  const [picturePreview, setPicturePreview] = useState<string | null>(null);
  const [inviteSearch, setInviteSearch] = useState('');
  const [selectedInvitees, setSelectedInvitees] = useState<Record<string, MessagingProfile>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const candidates = useMemo(
    () =>
      filterDirectoryProfilesForSearch(directoryProfiles, {
        currentUid: creatorProfile.uid,
        queryText: inviteSearch,
        blocks,
      }),
    [directoryProfiles, creatorProfile.uid, inviteSearch, blocks],
  );

  if (!open) return null;

  const handlePictureChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const check = validateChatAttachmentFile(file, 'group_avatar', { language });
    if (!check.valid) {
      setError(check.message || t('messages.errors.invalidImage'));
      return;
    }
    setError(null);
    setPictureFile(file);
    const reader = new FileReader();
    reader.onload = () => setPicturePreview(typeof reader.result === 'string' ? reader.result : null);
    reader.readAsDataURL(file);
  };

  const toggleInvitee = (prof: MessagingProfile) => {
    setSelectedInvitees((prev) => {
      const next = { ...prev };
      if (next[prof.uid]) delete next[prof.uid];
      else next[prof.uid] = prof;
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError(t('messages.groups.nameRequired'));
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const created = await createBusinessGroup({
        name: name.trim(),
        description: description.trim(),
        businessId: activeBusinessId,
        creatorProfile,
        pictureFile,
        initialInvitees: Object.values(selectedInvitees),
        language,
      });
      setName('');
      setDescription('');
      setPictureFile(null);
      setPicturePreview(null);
      setSelectedInvitees({});
      onCreated(created);
      onClose();
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const selectedCount = Object.keys(selectedInvitees).length;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-[#079B87] flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
            <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
              {t('messages.groups.createTitle')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Group Picture Picker */}
          <div className="flex items-center gap-4">
            <AvatarInitials name={name || 'BG'} photoUrl={picturePreview || undefined} size="lg" />
            <div className="space-y-1.5">
              <label className="inline-flex items-center gap-2 px-3.5 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold cursor-pointer">
                <Camera className="w-4 h-4 text-[#079B87]" />
                <span>{t('messages.groups.uploadPhotoBtn')}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handlePictureChange}
                  className="sr-only"
                />
              </label>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('messages.groups.photoHint')}
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              {t('messages.groups.nameLabel')} *
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
              required
              placeholder={t('messages.groups.namePlaceholder')}
              className="w-full px-3.5 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              {t('messages.groups.descriptionLabel')}
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={400}
              rows={2}
              placeholder={t('messages.groups.descriptionPlaceholder')}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
            />
          </div>

          {/* Optional Initial Invites */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {t('messages.groups.inviteInitialLabel')}
              </label>
              {selectedCount > 0 && (
                <span className="text-xs font-mono-tabular font-semibold text-[#079B87]">
                  {selectedCount} {t('messages.groups.selectedCount')}
                </span>
              )}
            </div>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={inviteSearch}
                onChange={(e) => setInviteSearch(e.target.value)}
                placeholder={t('messages.searchUsersPlaceholder')}
                className="w-full ps-9 pe-3 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-[#079B87]"
              />
            </div>
            <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
              {candidates.length === 0 ? (
                <div className="p-3 text-center text-xs text-slate-500">{t('messages.noUsersFound')}</div>
              ) : (
                candidates.slice(0, 30).map((prof) => {
                  const picked = Boolean(selectedInvitees[prof.uid]);
                  return (
                    <button
                      key={prof.uid}
                      type="button"
                      onClick={() => toggleInvitee(prof)}
                      className="w-full px-3 py-2 flex items-center justify-between gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-start"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AvatarInitials name={prof.displayName} photoUrl={prof.photoUrl} size="sm" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {prof.displayName}
                          </div>
                          {prof.businessName && (
                            <div className="text-[11px] text-slate-500 truncate">{prof.businessName}</div>
                          )}
                        </div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                          picked
                            ? 'bg-[#079B87] border-[#079B87] text-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {picked && <Check className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-50"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{t('messages.groups.createSubmitBtn')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. Invite / Add Users to Group Modal
// ---------------------------------------------------------------------------

interface InviteUsersModalProps {
  open: boolean;
  onClose: () => void;
  group: BusinessGroup;
  members: BusinessGroupMember[];
  pendingGroupInvites: GroupInvite[];
  directoryProfiles: MessagingProfile[];
  blocks: MessagingBlock[];
  myProfile: DirectConversationParticipantSnapshot;
  isGroupAdmin: boolean;
  language: SupportedLanguage;
  onFeedback: (msg: string) => void;
}

export function InviteUsersModal({
  open,
  onClose,
  group,
  members,
  pendingGroupInvites,
  directoryProfiles,
  blocks,
  myProfile,
  isGroupAdmin,
  language,
  onFeedback,
}: InviteUsersModalProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const memberUidSet = useMemo(() => new Set(members.map((m) => m.uid)), [members]);
  const invitedUidSet = useMemo(
    () => new Set(pendingGroupInvites.filter((i) => i.status === 'pending').map((i) => i.inviteeUid)),
    [pendingGroupInvites],
  );

  const eligibleUsers = useMemo(() => {
    return filterDirectoryProfilesForSearch(directoryProfiles, {
      currentUid: myProfile.uid,
      queryText: search,
      blocks,
    }).filter((p) => !memberUidSet.has(p.uid));
  }, [directoryProfiles, myProfile.uid, search, blocks, memberUidSet]);

  if (!open) return null;

  const handleInvite = async (target: MessagingProfile) => {
    setError(null);
    setBusyUid(target.uid);
    try {
      await inviteUserToGroup({
        group,
        inviterProfile: myProfile,
        invitee: target,
        language,
      });
      onFeedback(t('messages.groups.inviteSentFeedback', { name: target.displayName }));
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusyUid(null);
    }
  };

  const handleDirectAdd = async (target: MessagingProfile) => {
    setError(null);
    setBusyUid(target.uid);
    try {
      await addMemberDirectlyByAdmin({ group, targetUser: target });
      onFeedback(t('messages.groups.memberAddedFeedback', { name: target.displayName }));
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusyUid(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
              {t('messages.groups.inviteMembersTitle')}
            </h2>
            <p className="text-xs text-slate-500 truncate">{group.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-3 flex-1 overflow-y-auto">
          {error && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('messages.searchUsersPlaceholder')}
              className="w-full ps-9 pe-3 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-[#079B87]"
            />
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {eligibleUsers.length === 0 ? (
              <div className="p-5 text-center text-xs text-slate-500">
                {t('messages.noUsersFound')}
              </div>
            ) : (
              eligibleUsers.slice(0, 40).map((prof) => {
                const alreadyInvited = invitedUidSet.has(prof.uid);
                const busy = busyUid === prof.uid;
                return (
                  <div
                    key={prof.uid}
                    className="p-3 flex items-center justify-between gap-2.5 bg-white dark:bg-slate-900"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <AvatarInitials name={prof.displayName} photoUrl={prof.photoUrl} size="sm" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {prof.displayName}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {prof.businessName || t(`roles.${prof.role}`)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {alreadyInvited ? (
                        <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold">
                          {t('messages.groups.invitedTag')}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleInvite(prof)}
                          className="px-3 min-h-[34px] rounded-lg border border-teal-200 dark:border-teal-800 text-[#079B87] dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 text-xs font-semibold disabled:opacity-50"
                        >
                          {busy ? '...' : t('messages.groups.inviteBtn')}
                        </button>
                      )}
                      {isGroupAdmin && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDirectAdd(prof)}
                          title={t('messages.groups.addDirectlyBtn')}
                          className="px-3 min-h-[34px] rounded-lg bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>{t('messages.groups.addBtn')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. Group Info & Admin Drawer
// ---------------------------------------------------------------------------

interface GroupInfoDrawerProps {
  open: boolean;
  onClose: () => void;
  group: BusinessGroup;
  members: BusinessGroupMember[];
  pendingGroupInvites: GroupInvite[];
  directoryProfiles: MessagingProfile[];
  myUid: string;
  language: SupportedLanguage;
  onOpenInviteModal: () => void;
  onLeftGroup: () => void;
  onFeedback: (msg: string) => void;
}

export function GroupInfoDrawer({
  open,
  onClose,
  group,
  members,
  pendingGroupInvites,
  directoryProfiles,
  myUid,
  language,
  onOpenInviteModal,
  onLeftGroup,
  onFeedback,
}: GroupInfoDrawerProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(group.name);
  const [editDesc, setEditDesc] = useState(group.description || '');
  const [editPictureFile, setEditPictureFile] = useState<File | null>(null);
  const [savingInfo, setSavingInfo] = useState(false);
  const [busyActionUid, setBusyActionUid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const myMember = members.find((m) => m.uid === myUid);
  const isAdmin = myMember?.role === 'admin' || group.createdBy === myUid;
  const adminCount = members.filter((m) => m.role === 'admin').length;

  const profileMap = useMemo(() => {
    const m = new Map<string, MessagingProfile>();
    for (const p of directoryProfiles) m.set(p.uid, p);
    return m;
  }, [directoryProfiles]);

  if (!open) return null;

  const handleSaveInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavingInfo(true);
    try {
      await updateBusinessGroupInfo({
        group,
        name: editName,
        description: editDesc,
        pictureFile: editPictureFile,
        members,
        language,
      });
      setEditing(false);
      setEditPictureFile(null);
      onFeedback(t('common.savedSuccess'));
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setSavingInfo(false);
    }
  };

  const handleToggleAdmin = async (member: BusinessGroupMember) => {
    setError(null);
    setBusyActionUid(member.uid);
    try {
      await updateGroupMemberRole({
        groupId: group.id,
        targetUid: member.uid,
        newRole: member.role === 'admin' ? 'member' : 'admin',
        currentMembers: members,
      });
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusyActionUid(null);
    }
  };

  const handleRemoveOrLeave = async (targetUid: string) => {
    setError(null);
    setBusyActionUid(targetUid);
    try {
      await removeGroupMember({
        groupId: group.id,
        targetUid,
        currentMembers: members,
      });
      if (targetUid === myUid) {
        onClose();
        onLeftGroup();
      }
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusyActionUid(null);
    }
  };

  const handleRevokeInvite = async (inv: GroupInvite) => {
    setError(null);
    try {
      await revokeGroupInvite(inv);
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 flex justify-end">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border-s border-slate-200 dark:border-slate-800 h-full flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
            {t('messages.groups.infoTitle')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Header Summary or Admin Edit Form */}
          {editing ? (
            <form onSubmit={(e) => void handleSaveInfo(e)} className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div>
                <label className="block text-xs font-semibold mb-1">{t('messages.groups.nameLabel')}</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  required
                  maxLength={100}
                  className="w-full px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">{t('messages.groups.descriptionLabel')}</label>
                <textarea
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  rows={2}
                  maxLength={400}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
              <div>
                <label className="inline-flex items-center gap-2 px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold cursor-pointer">
                  <Camera className="w-3.5 h-3.5 text-[#079B87]" />
                  <span>{editPictureFile ? editPictureFile.name : t('messages.groups.changePhotoBtn')}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={(e) => setEditPictureFile(e.target.files?.[0] || null)}
                    className="sr-only"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingInfo}
                  className="px-4 min-h-[36px] rounded-lg bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {savingInfo ? '...' : t('common.save')}
                </button>
              </div>
            </form>
          ) : (
            <div className="flex items-start gap-3.5">
              <AvatarInitials name={group.name} photoUrl={group.photoUrl} size="lg" />
              <div className="min-w-0 flex-1 space-y-1">
                <h3 className="text-base font-display font-bold text-slate-900 dark:text-white truncate">
                  {group.name}
                </h3>
                {group.description && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {group.description}
                  </p>
                )}
                <p className="text-[11px] font-mono-tabular text-slate-500">
                  {members.length} {t('messages.groups.membersCountLabel')}
                </p>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditName(group.name);
                      setEditDesc(group.description || '');
                      setEditing(true);
                    }}
                    className="mt-1 px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {t('common.edit')}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Invite / Add Button */}
          <button
            type="button"
            onClick={onOpenInviteModal}
            className="w-full min-h-[42px] px-4 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-[#066B5D] dark:text-teal-300 text-xs font-semibold flex items-center justify-center gap-2 hover:bg-teal-100 dark:hover:bg-teal-950/70"
          >
            <UserPlus className="w-4 h-4" />
            <span>{t('messages.groups.inviteMembersBtn')}</span>
          </button>

          {/* Pending Group Invites */}
          {pendingGroupInvites.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                {t('messages.groups.pendingInvitesTitle')} ({pendingGroupInvites.length})
              </h4>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {pendingGroupInvites.map((inv) => (
                  <div key={inv.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium">{inv.inviteeName}</span>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => void handleRevokeInvite(inv)}
                        className="text-rose-600 hover:underline font-semibold shrink-0"
                      >
                        {t('messages.groups.revokeInviteBtn')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Member Roster */}
          <div className="space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {t('messages.groups.membersListTitle')} ({members.length})
            </h4>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
              {members.map((m) => {
                const prof = profileMap.get(m.uid);
                const online = isUserEffectivelyOnline(prof?.isOnline, prof?.lastSeenAtIso);
                const isSelf = m.uid === myUid;
                const isSoleAdmin = m.role === 'admin' && adminCount <= 1;
                const busy = busyActionUid === m.uid;

                return (
                  <div key={m.uid} className="p-3 flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="relative">
                        <AvatarInitials name={m.displayName} photoUrl={m.photoUrl} size="sm" />
                        {online && (
                          <span
                            aria-label={t('messages.onlineLabel')}
                            className="absolute -bottom-0.5 -end-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {m.displayName} {isSelf ? `(${t('messages.youLabel')})` : ''}
                          </span>
                          {m.role === 'admin' && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-[10px] font-semibold text-amber-800 dark:text-amber-300 shrink-0">
                              <Crown className="w-2.5 h-2.5" />
                              {t('messages.groups.adminBadge')}
                            </span>
                          )}
                        </div>
                        {m.businessName && (
                          <div className="text-[11px] text-slate-500 truncate">{m.businessName}</div>
                        )}
                        {!isSelf && (
                          <div
                            className={`text-[10px] truncate ${
                              online ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-slate-400'
                            }`}
                          >
                            {online
                              ? t('messages.onlineLabel')
                              : formatLastSeenLabel(prof?.lastSeenAtIso, language) || t('messages.offlineLabel')}
                          </div>
                        )}
                      </div>
                    </div>

                    {isAdmin && !isSelf && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busy || isSoleAdmin}
                          onClick={() => void handleToggleAdmin(m)}
                          title={
                            m.role === 'admin'
                              ? t('messages.groups.demoteBtn')
                              : t('messages.groups.promoteBtn')
                          }
                          className="w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
                        >
                          {m.role === 'admin' ? (
                            <ShieldOff className="w-4 h-4" />
                          ) : (
                            <Shield className="w-4 h-4 text-[#079B87]" />
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRemoveOrLeave(m.uid)}
                          title={t('messages.groups.removeMemberBtn')}
                          className="w-10 h-10 rounded-xl border border-rose-200 dark:border-rose-900 flex items-center justify-center text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-40"
                        >
                          <UserMinus className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Leave Group Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            disabled={busyActionUid === myUid}
            onClick={() => void handleRemoveOrLeave(myUid)}
            className="w-full min-h-[42px] px-4 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <LogOut className="w-4 h-4" />
            <span>{t('messages.groups.leaveGroupBtn')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
