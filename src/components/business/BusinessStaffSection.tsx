import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  MailPlus,
  Shield,
  Trash2,
  UserCheck,
  UserMinus,
  Users,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import {
  BUSINESS_MODULE_PERMISSION_KEYS,
  ROLE_PERMISSION_PRESETS,
  inviteStaffMember,
  removeOrLeaveBusinessMember,
  revokeBusinessInvite,
  subscribeBusinessTeam,
  updateBusinessMemberPermissions,
} from '../../services/businessMemberService';
import { StatusBadge } from '../ui/ModuleChrome';
import type {
  BusinessInvite,
  BusinessMember,
  BusinessMemberPermissions,
  BusinessMemberRole,
} from '../../types/domain';

const ASSIGNABLE_ROLES: Array<Exclude<BusinessMemberRole, 'owner'>> = [
  'manager',
  'cashier',
  'inventory_clerk',
  'accountant',
  'viewer',
];

export function BusinessStaffSection() {
  const { t } = useTranslation();
  const {
    user,
    profile,
    activeBusiness,
    isActiveBusinessOwner,
    activeBusinessRole,
    activeBusinessPermissions,
  } = useAuth();

  const [members, setMembers] = useState<BusinessMember[]>([]);
  const [invites, setInvites] = useState<BusinessInvite[]>([]);
  const [email, setEmail] = useState('');
  const [memberName, setMemberName] = useState('');
  const [role, setRole] = useState<Exclude<BusinessMemberRole, 'owner'>>('cashier');
  const [permissions, setPermissions] = useState<BusinessMemberPermissions>(
    ROLE_PERMISSION_PRESETS.cashier,
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeBusiness?.id) return;
    return subscribeBusinessTeam(activeBusiness.id, setMembers, setInvites);
  }, [activeBusiness?.id]);

  if (!user || !activeBusiness) return null;

  const handleRolePresetChange = (nextRole: Exclude<BusinessMemberRole, 'owner'>) => {
    setRole(nextRole);
    setPermissions({ ...ROLE_PERMISSION_PRESETS[nextRole] });
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isActiveBusinessOwner) return;
    setError(null);
    setMsg(null);
    setBusy(true);
    try {
      await inviteStaffMember({
        business: activeBusiness,
        memberEmail: email,
        memberName: memberName || undefined,
        role,
        permissions,
        invitedByUid: user.uid,
        invitedByName: profile?.displayName || user.displayName || 'Owner',
      });
      setEmail('');
      setMemberName('');
      setMsg(t('multiBusiness.inviteSentMsg'));
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMemberStatus = async (m: BusinessMember) => {
    setError(null);
    try {
      const nextStatus = m.status === 'active' ? 'suspended' : 'active';
      const safeRole: Exclude<BusinessMemberRole, 'owner'> =
        m.role === 'owner' ? 'manager' : m.role;
      await updateBusinessMemberPermissions({
        member: m,
        role: safeRole,
        permissions: m.permissions,
        status: nextStatus,
      });
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    }
  };

  const handleToggleMemberPerm = async (
    m: BusinessMember,
    permKey: (typeof BUSINESS_MODULE_PERMISSION_KEYS)[number],
  ) => {
    setError(null);
    try {
      const safeRole: Exclude<BusinessMemberRole, 'owner'> =
        m.role === 'owner' ? 'manager' : m.role;
      await updateBusinessMemberPermissions({
        member: m,
        role: safeRole,
        permissions: {
          ...m.permissions,
          [permKey]: !m.permissions[permKey],
        },
        status: m.status,
      });
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    }
  };

  const handleRemoveMember = async (memberId: string) => {
    setError(null);
    try {
      await removeOrLeaveBusinessMember(memberId);
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    setError(null);
    try {
      await revokeBusinessInvite(inviteId);
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    }
  };

  const pendingInvites = invites.filter((i) => i.status === 'pending');

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
            <Users className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-display font-semibold text-[#101B35] dark:text-white">
              {t('multiBusiness.staffSectionTitle')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('multiBusiness.staffSectionSubtitle')}
            </p>
          </div>
        </div>
        <StatusBadge tone={isActiveBusinessOwner ? 'success' : 'info'}>
          <Shield className="w-3.5 h-3.5" />
          <span>
            {isActiveBusinessOwner
              ? t('multiBusiness.ownedLabel')
              : activeBusinessRole
                ? t(`multiBusiness.roles.${activeBusinessRole}`)
                : t('multiBusiness.staffLabel')}
          </span>
        </StatusBadge>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      {!isActiveBusinessOwner ? (
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3">
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            {t('multiBusiness.staffLabel')} · {activeBusiness.name}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {BUSINESS_MODULE_PERMISSION_KEYS.map((key) => (
              <StatusBadge key={key} tone={activeBusinessPermissions[key] ? 'success' : 'neutral'}>
                {t(`multiBusiness.permissions.${key}`)}
              </StatusBadge>
            ))}
          </div>
        </div>
      ) : (
        <>
          {/* Invite Staff Form */}
          <form
            onSubmit={handleInvite}
            className="p-4 rounded-xl bg-slate-50/80 dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">
                  {t('multiBusiness.inviteEmailLabel')} *
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@biashara.co.tz"
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  {t('multiBusiness.inviteNameLabel')}
                </label>
                <input
                  type="text"
                  value={memberName}
                  onChange={(e) => setMemberName(e.target.value)}
                  placeholder="Amina Juma"
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  {t('multiBusiness.inviteRoleLabel')}
                </label>
                <select
                  value={role}
                  onChange={(e) =>
                    handleRolePresetChange(e.target.value as Exclude<BusinessMemberRole, 'owner'>)
                  }
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm"
                >
                  {ASSIGNABLE_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {t(`multiBusiness.roles.${r}`)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {BUSINESS_MODULE_PERMISSION_KEYS.map((permKey) => (
                <label
                  key={permKey}
                  className="flex items-center gap-2 px-2.5 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(permissions[permKey])}
                    onChange={() =>
                      setPermissions((prev) => ({ ...prev, [permKey]: !prev[permKey] }))
                    }
                    className="rounded border-slate-300 text-[#079B87]"
                  />
                  <span className="truncate">{t(`multiBusiness.permissions.${permKey}`)}</span>
                </label>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-50"
              >
                <MailPlus className="w-4 h-4" />
                <span>{busy ? t('multiBusiness.invitingBtn') : t('multiBusiness.inviteBtn')}</span>
              </button>
            </div>
          </form>

          {/* Active & Suspended Members */}
          {members.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('multiBusiness.noTeamMembers')}
            </p>
          ) : (
            <div className="space-y-3">
              {members.map((m) => (
                <div
                  key={m.id}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-[#101B35] dark:text-white">
                          {m.memberName}
                        </span>
                        <StatusBadge tone={m.status === 'active' ? 'success' : 'warning'}>
                          {m.role === 'owner'
                            ? t('multiBusiness.ownedLabel')
                            : t(`multiBusiness.roles.${m.role}`)}
                        </StatusBadge>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">{m.memberEmail}</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleToggleMemberStatus(m)}
                        className="inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>
                          {m.status === 'active'
                            ? t('multiBusiness.suspendMemberBtn')
                            : t('multiBusiness.activateMemberBtn')}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveMember(m.id)}
                        className="inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg border border-rose-200 dark:border-rose-900/60 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        <span>{t('multiBusiness.removeMemberBtn')}</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {BUSINESS_MODULE_PERMISSION_KEYS.map((permKey) => {
                      const active = Boolean(m.permissions[permKey]);
                      return (
                        <button
                          key={permKey}
                          type="button"
                          onClick={() => void handleToggleMemberPerm(m, permKey)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                            active
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                              : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {t(`multiBusiness.permissions.${permKey}`)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Pending Invitations */}
          {pendingInvites.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('multiBusiness.pendingInvitesTitle')}
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {pendingInvites.map((inv) => (
                  <div
                    key={inv.id}
                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50/50 dark:bg-slate-950/30"
                  >
                    <div>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {inv.memberName ? `${inv.memberName} · ` : ''}
                        {inv.memberEmail}
                      </span>
                      <span className="text-slate-400 mx-1.5">·</span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {t(`multiBusiness.roles.${inv.role}`)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRevokeInvite(inv.id)}
                      className="inline-flex items-center gap-1 px-2.5 min-h-[32px] rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-medium"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('multiBusiness.revokeBtn')}</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
