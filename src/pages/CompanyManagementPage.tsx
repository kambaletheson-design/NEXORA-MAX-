import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  BarChart3,
  Building2,
  CheckCircle2,
  Download,
  Edit3,
  GitBranch,
  ImagePlus,
  Layers,
  Plus,
  RotateCcw,
  Shield,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { MoneyText } from '../components/ui/MoneyText';
import { BusinessAvatar } from '../components/business/BusinessAvatar';
import { uploadBusinessLogoFile } from '../services/firestoreService';
import {
  createOrUpdateCompanyBranchAtomic,
  createOrUpdateCompanyDepartmentAtomic,
  deleteCompanyDepartmentAtomic,
  submitCompanyVerificationRequestAtomic,
  subscribeBusinessBranches,
  subscribeCompanyDepartments,
  switchBusinessEntityTypeAtomic,
  toggleBranchStatusAtomic,
  toggleDepartmentStatusAtomic,
  updateCompanyProfileAtomic,
} from '../services/companyService';
import {
  BUSINESS_MODULE_PERMISSION_KEYS,
  ROLE_PERMISSION_PRESETS,
  inviteStaffMember,
  removeOrLeaveBusinessMember,
  revokeBusinessInvite,
  subscribeBusinessTeam,
  updateBusinessMemberPermissions,
} from '../services/businessMemberService';
import {
  ALL_COMPANY_ASSIGNABLE_ROLES,
  buildCompanyBranchReportCsv,
  canAccessCompanyManagement,
  canAssignRole,
  canEditCompanyProfile,
  canManageBranches,
  canManageDepartments,
  canManageMember,
  computeCompanyDashboardSummary,
  isCompanyWorkspace,
} from '../../shared/companyEngine';
import { getFriendlyErrorMessage } from '../lib/friendlyError';
import type {
  BusinessInvite,
  BusinessMember,
  BusinessMemberPermissions,
  BusinessMemberRole,
  CompanyBranch,
  CompanyDepartment,
} from '../types/domain';

type CompanyTab = 'overview' | 'profile' | 'branches' | 'departments' | 'team' | 'reports';

interface ConfirmDialogState {
  title: string;
  body: string;
  destructive?: boolean;
  onConfirm: () => Promise<void>;
}

export function CompanyManagementPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    user,
    profile,
    isAdmin,
    businesses,
    businessesLoaded,
    activeBusiness,
    isActiveBusinessOwner,
    activeBusinessRole,
    activeBusinessPermissions,
    activeMembership,
    switchBusiness,
    sales,
    expenses,
    debts,
    products,
    auditLogs,
    fmtMoney,
    fmtDateTime,
    todayBizDate,
    language,
  } = useAuth();

  const [searchParams] = useSearchParams();
  const initialTabParam = searchParams.get('tab');
  const validTabs: readonly CompanyTab[] = ['overview', 'profile', 'branches', 'departments', 'team', 'reports'];
  const [tab, setTab] = useState<CompanyTab>(
    validTabs.includes(initialTabParam as CompanyTab) ? (initialTabParam as CompanyTab) : 'overview',
  );
  useEffect(() => {
    const param = searchParams.get('tab');
    if (param && validTabs.includes(param as CompanyTab)) {
      setTab(param as CompanyTab);
    }
  }, [searchParams]);
  const [branches, setBranches] = useState<CompanyBranch[]>([]);
  const [departments, setDepartments] = useState<CompanyDepartment[]>([]);
  const [members, setMembers] = useState<BusinessMember[]>([]);
  const [invites, setInvites] = useState<BusinessInvite[]>([]);

  // Dashboard / Report Filters
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  // Shared feedback & confirmation dialog
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmState, setConfirmState] = useState<ConfirmDialogState | null>(null);

  // Company Profile form state
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const [legalName, setLegalName] = useState('');
  const [tradingName, setTradingName] = useState('');
  const [companyDescription, setCompanyDescription] = useState('');
  const [country, setCountry] = useState('');
  const [region, setRegion] = useState('');
  const [address, setAddress] = useState('');
  const [officialEmail, setOfficialEmail] = useState('');
  const [officialPhone, setOfficialPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [taxId, setTaxId] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');

  // Branch modal state
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<CompanyBranch | null>(null);
  const [brName, setBrName] = useState('');
  const [brCode, setBrCode] = useState('');
  const [brCity, setBrCity] = useState('');
  const [brRegion, setBrRegion] = useState('');
  const [brCountry, setBrCountry] = useState('');
  const [brAddress, setBrAddress] = useState('');
  const [brPhone, setBrPhone] = useState('');
  const [brManagerUid, setBrManagerUid] = useState('');
  const [brManagerName, setBrManagerName] = useState('');
  const [brIsPrimary, setBrIsPrimary] = useState(false);

  // Department modal state
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<CompanyDepartment | null>(null);
  const [dpName, setDpName] = useState('');
  const [dpCode, setDpCode] = useState('');
  const [dpBranchId, setDpBranchId] = useState('');
  const [dpManagerName, setDpManagerName] = useState('');
  const [dpDescription, setDpDescription] = useState('');

  // Team invite / edit state
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<BusinessMemberRole, 'owner'>>('employee');
  const [inviteBranchId, setInviteBranchId] = useState('');
  const [inviteDeptId, setInviteDeptId] = useState('');
  const [invitePerms, setInvitePerms] = useState<BusinessMemberPermissions>({
    ...ROLE_PERMISSION_PRESETS.employee,
  });
  const [editingMember, setEditingMember] = useState<BusinessMember | null>(null);
  const [editRole, setEditRole] = useState<Exclude<BusinessMemberRole, 'owner'>>('employee');
  const [editBranchId, setEditBranchId] = useState('');
  const [editDeptId, setEditDeptId] = useState('');
  const [editPerms, setEditPerms] = useState<BusinessMemberPermissions>({
    ...ROLE_PERMISSION_PRESETS.employee,
  });

  const bizId = activeBusiness?.id || '';
  const hasCompanyAccess = canAccessCompanyManagement({
    business: activeBusiness,
    role: activeBusinessRole,
    permissions: activeBusinessPermissions,
    isPlatformAdmin: isAdmin,
  });
  const canEditProfile = canEditCompanyProfile({
    role: activeBusinessRole,
    permissions: activeBusinessPermissions,
    isPlatformAdmin: isAdmin,
  });
  const canEditBranches = canManageBranches({
    role: activeBusinessRole,
    permissions: activeBusinessPermissions,
    isPlatformAdmin: isAdmin,
  });
  const canEditDepts = canManageDepartments({
    role: activeBusinessRole,
    permissions: activeBusinessPermissions,
    isPlatformAdmin: isAdmin,
  });

  // Subscribe to branches, departments, and team members for the active company
  useEffect(() => {
    if (!bizId || !isCompanyWorkspace(activeBusiness)) {
      setBranches([]);
      setDepartments([]);
      setMembers([]);
      setInvites([]);
      return;
    }
    const unsubBranches = subscribeBusinessBranches(bizId, setBranches);
    const unsubDepts = subscribeCompanyDepartments(bizId, setDepartments);
    const unsubTeam = subscribeBusinessTeam(bizId, setMembers, setInvites);
    return () => {
      unsubBranches();
      unsubDepts();
      unsubTeam();
    };
  }, [bizId, activeBusiness?.businessEntityType]);

  // Sync profile form when activeBusiness changes
  useEffect(() => {
    if (!activeBusiness) return;
    setLegalName(activeBusiness.legalName || activeBusiness.name || '');
    setTradingName(activeBusiness.tradingName || activeBusiness.name || '');
    setCompanyDescription(activeBusiness.companyDescription || '');
    setCountry(activeBusiness.country || '');
    setRegion(activeBusiness.region || '');
    setAddress(activeBusiness.address || activeBusiness.location || '');
    setOfficialEmail(activeBusiness.officialEmail || '');
    setOfficialPhone(activeBusiness.officialPhone || activeBusiness.phone || '');
    setWebsite(activeBusiness.website || '');
    setRegistrationNumber(activeBusiness.registrationNumber || '');
    setTaxId(activeBusiness.taxId || '');
    setLogoUrl(activeBusiness.logoUrl || '');
    setEvidenceUrl(activeBusiness.verificationEvidenceUrl || '');
  }, [activeBusiness?.id, activeBusiness?.updatedAt]);

  // If user is scoped strictly to a branch (e.g. branch_manager), default filter to their branch
  const isBranchScopedUser =
    !isAdmin &&
    activeBusinessRole !== 'owner' &&
    activeBusinessRole !== 'company_admin' &&
    activeBusinessRole !== 'general_manager' &&
    Boolean(activeMembership?.branchId);

  useEffect(() => {
    if (isBranchScopedUser && activeMembership?.branchId) {
      setBranchFilter(activeMembership.branchId);
    } else {
      setBranchFilter('all');
    }
  }, [bizId, isBranchScopedUser, activeMembership?.branchId]);

  const assignableRoles = useMemo(
    () =>
      ALL_COMPANY_ASSIGNABLE_ROLES.filter((r) =>
        canAssignRole({
          actorRole: activeBusinessRole,
          targetRole: r,
          isPlatformAdmin: isAdmin,
        }),
      ),
    [activeBusinessRole, isAdmin],
  );

  const summary = useMemo(
    () =>
      computeCompanyDashboardSummary({
        sales,
        expenses,
        debts,
        products,
        branches,
        departments,
        members,
        filters: {
          businessId: bizId,
          branchId: branchFilter,
          departmentId: departmentFilter,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          todayIso: todayBizDate,
        },
      }),
    [sales, expenses, debts, products, branches, departments, members, bizId, branchFilter, departmentFilter, startDate, endDate, todayBizDate],
  );

  const recentCompanyLogs = useMemo(
    () =>
      auditLogs
        .filter((l) => l.businessId === bizId)
        .slice(0, 10),
    [auditLogs, bizId],
  );

  const existingCompanyWorkspaces = useMemo(
    () =>
      businesses.filter(
        (b) => b.id !== bizId && isCompanyWorkspace(b),
      ),
    [businesses, bizId],
  );

  const handleEnableCompanyMode = async () => {
    if (!activeBusiness || !user || !isActiveBusinessOwner) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await switchBusinessEntityTypeAtomic({
        business: activeBusiness,
        nextType: 'company',
        actorUid: user.uid,
      });
      setNotice(t('company.switchSuccessMsg'));
    } catch (err) {
      setError(getFriendlyErrorMessage(err, { language }));
    } finally {
      setBusy(false);
    }
  };

  if (!businessesLoaded) {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center">
        <div className="w-8 h-8 mx-auto rounded-full border-2 border-[#079B87] border-t-transparent animate-spin" />
      </div>
    );
  }

  if (activeBusiness && !isCompanyWorkspace(activeBusiness) && isActiveBusinessOwner) {
    return (
      <div className="max-w-xl mx-auto my-8 sm:my-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-5 shadow-xs">
        <div className="flex items-start gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Building2 className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-display font-bold text-[#101B35] dark:text-white">
              {t('company.setupOwnerTitle')}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
              {t('company.setupOwnerBody')}
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-4 space-y-2 text-xs text-slate-700 dark:text-slate-200">
          <div className="font-semibold text-[#101B35] dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#079B87] shrink-0" />
            <span>{activeBusiness.name}</span>
          </div>
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
            {t('company.preserveDataNote')}
          </p>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-3 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {existingCompanyWorkspaces.length > 0 && (
          <div className="rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 p-4 space-y-2.5">
            <p className="text-xs font-semibold text-teal-900 dark:text-teal-200">
              {t('company.switchExistingCompanyPrompt')}
            </p>
            <div className="flex flex-wrap gap-2">
              {existingCompanyWorkspaces.map((comp) => (
                <button
                  key={comp.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void switchBusiness(comp.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-xl bg-white dark:bg-slate-900 border border-teal-300 dark:border-teal-700 text-xs font-semibold text-teal-800 dark:text-teal-200 hover:bg-teal-100/60 dark:hover:bg-teal-900/40 transition-colors"
                >
                  <Building2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('company.switchToExistingCompanyBtn', { name: comp.name })}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => navigate('/dashboard')}
            className="px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {t('company.backBtn')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleEnableCompanyMode()}
            className="inline-flex items-center gap-2 px-5 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-50 transition-colors"
          >
            <Building2 className="w-4 h-4 shrink-0" />
            <span>{busy ? t('company.enablingCompanyBtn') : t('company.enableCompanyConfirmBtn')}</span>
          </button>
        </div>
      </div>
    );
  }

  if (!activeBusiness || !hasCompanyAccess) {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center space-y-4">
        <div className="w-12 h-12 mx-auto rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
          <Building2 className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-display font-bold text-[#101B35] dark:text-white">
            {t('company.accessDeniedTitle')}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {t('company.accessDeniedBody')}
          </p>
        </div>
        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/settings')}
            className="px-4 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold"
          >
            {t('company.goToSettingsBtn')}
          </button>
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className="px-4 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
          >
            {t('company.backBtn')}
          </button>
        </div>
      </div>
    );
  }

  const verificationStatus = activeBusiness.companyVerificationStatus || 'unverified';
  const verificationBadgeClass =
    verificationStatus === 'verified'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
      : verificationStatus === 'pending_review'
        ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'
        : verificationStatus === 'rejected'
          ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800'
          : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';

  const clearFeedback = () => {
    setNotice(null);
    setError(null);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canEditProfile) return;
    clearFeedback();
    setBusy(true);
    try {
      await updateCompanyProfileAtomic({
        business: activeBusiness,
        actorUid: user.uid,
        input: {
          legalName,
          tradingName,
          companyDescription,
          country,
          region,
          address,
          officialEmail,
          officialPhone,
          website,
          registrationNumber,
          taxId,
          logoUrl,
        },
      });
      setNotice(t('company.profile.savedMsg'));
    } catch (err) {
      setError(getFriendlyErrorMessage(err, { language }));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitVerification = async () => {
    if (!user || !canEditProfile) return;
    clearFeedback();
    setBusy(true);
    try {
      await submitCompanyVerificationRequestAtomic({
        business: activeBusiness,
        registrationNumber,
        taxId,
        evidenceUrl,
        actorUid: user.uid,
      });
      setNotice(t('company.profile.submittedMsg'));
    } catch (err) {
      setError(getFriendlyErrorMessage(err, { language }));
    } finally {
      setBusy(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    clearFeedback();
    setLogoUploading(true);
    try {
      const url = await uploadBusinessLogoFile({ uid: user.uid, file });
      setLogoUrl(url);
    } catch (err) {
      setError(getFriendlyErrorMessage(err, { context: 'storage', language }));
    } finally {
      setLogoUploading(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const openBranchModal = (branch?: CompanyBranch) => {
    clearFeedback();
    setEditingBranch(branch || null);
    setBrName(branch?.name || '');
    setBrCode(branch?.code || '');
    setBrCity(branch?.city || '');
    setBrRegion(branch?.region || '');
    setBrCountry(branch?.country || activeBusiness.country || '');
    setBrAddress(branch?.address || '');
    setBrPhone(branch?.phone || '');
    setBrManagerUid(branch?.managerUid || '');
    setBrManagerName(branch?.managerName || '');
    setBrIsPrimary(branch?.isPrimary ?? branches.length === 0);
    setBranchModalOpen(true);
  };

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canEditBranches) return;
    clearFeedback();
    setBusy(true);
    try {
      const mgrMember = members.find((m) => m.memberUid === brManagerUid);
      await createOrUpdateCompanyBranchAtomic({
        business: activeBusiness,
        actorUid: user.uid,
        existingBranch: editingBranch || undefined,
        name: brName,
        code: brCode,
        city: brCity,
        region: brRegion,
        country: brCountry,
        address: brAddress,
        phone: brPhone,
        managerUid: brManagerUid,
        managerName: mgrMember?.memberName || brManagerName,
        managerEmail: mgrMember?.memberEmail,
        isPrimary: brIsPrimary,
      });
      setBranchModalOpen(false);
      setNotice(t('common.saved'));
    } catch (err) {
      setError(getFriendlyErrorMessage(err, { language }));
    } finally {
      setBusy(false);
    }
  };

  const openDeptModal = (dept?: CompanyDepartment) => {
    clearFeedback();
    setEditingDept(dept || null);
    setDpName(dept?.name || '');
    setDpCode(dept?.code || '');
    setDpBranchId(dept?.branchId || '');
    setDpManagerName(dept?.managerName || '');
    setDpDescription(dept?.description || '');
    setDeptModalOpen(true);
  };

  const handleSaveDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canEditDepts) return;
    clearFeedback();
    setBusy(true);
    try {
      const selectedBranch = branches.find((b) => b.id === dpBranchId);
      await createOrUpdateCompanyDepartmentAtomic({
        business: activeBusiness,
        actorUid: user.uid,
        existingDepartment: editingDept || undefined,
        name: dpName,
        code: dpCode,
        description: dpDescription,
        branchId: dpBranchId,
        branchName: selectedBranch?.name || '',
        managerName: dpManagerName,
      });
      setDeptModalOpen(false);
      setNotice(t('common.saved'));
    } catch (err) {
      setError(getFriendlyErrorMessage(err, { language }));
    } finally {
      setBusy(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    clearFeedback();
    setBusy(true);
    try {
      const br = branches.find((b) => b.id === inviteBranchId);
      const dp = departments.find((d) => d.id === inviteDeptId);
      await inviteStaffMember({
        business: activeBusiness,
        memberEmail: inviteEmail,
        memberName: inviteName,
        role: inviteRole,
        permissions: invitePerms,
        branchId: inviteBranchId || undefined,
        branchName: br?.name,
        departmentId: inviteDeptId || undefined,
        departmentName: dp?.name,
        invitedByUid: user.uid,
        invitedByName: profile?.displayName || user.email || 'Owner',
      });
      setInviteEmail('');
      setInviteName('');
      setInviteBranchId('');
      setInviteDeptId('');
      setNotice(t('company.team.inviteSentMsg'));
    } catch (err) {
      setError(getFriendlyErrorMessage(err, { language }));
    } finally {
      setBusy(false);
    }
  };

  const openEditMember = (m: BusinessMember) => {
    setEditingMember(m);
    const nextRole = (m.role === 'owner' ? 'employee' : m.role) as Exclude<BusinessMemberRole, 'owner'>;
    setEditRole(nextRole);
    setEditBranchId(m.branchId || '');
    setEditDeptId(m.departmentId || '');
    setEditPerms({ ...m.permissions });
  };

  const handleSaveMemberEdit = async () => {
    if (!editingMember) return;
    clearFeedback();
    setBusy(true);
    try {
      const br = branches.find((b) => b.id === editBranchId);
      const dp = departments.find((d) => d.id === editDeptId);
      await updateBusinessMemberPermissions({
        member: editingMember,
        role: editRole,
        permissions: editPerms,
        status: editingMember.status,
        branchId: editBranchId,
        branchName: br?.name || '',
        departmentId: editDeptId,
        departmentName: dp?.name || '',
      });
      setEditingMember(null);
      setNotice(t('company.team.memberUpdatedMsg'));
    } catch (err) {
      setError(getFriendlyErrorMessage(err, { language }));
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = () => {
    const csv = buildCompanyBranchReportCsv(
      summary,
      activeBusiness.currency,
      activeBusiness.legalName || activeBusiness.name,
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activeBusiness.name || 'company').replace(/[^a-zA-Z0-9_-]+/g, '_')}_report_${todayBizDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabs: Array<{ id: CompanyTab; label: string; icon: typeof Building2 }> = [
    { id: 'overview', label: t('company.tabs.overview'), icon: BarChart3 },
    { id: 'profile', label: t('company.tabs.profile'), icon: Building2 },
    { id: 'branches', label: t('company.tabs.branches'), icon: GitBranch },
    { id: 'departments', label: t('company.tabs.departments'), icon: Layers },
    { id: 'team', label: t('company.tabs.team'), icon: Users },
    { id: 'reports', label: t('company.tabs.reports'), icon: Download },
  ];

  const renderFiltersBar = () => (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 flex flex-wrap items-end gap-3">
      <div className="min-w-[160px] flex-1">
        <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
          {t('company.filters.branch')}
        </label>
        <select
          value={branchFilter}
          disabled={isBranchScopedUser}
          onChange={(e) => setBranchFilter(e.target.value)}
          className="w-full px-3 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs disabled:opacity-60"
        >
          {!isBranchScopedUser && <option value="all">{t('company.filters.scopeAll')}</option>}
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} ({b.code})
            </option>
          ))}
          {!isBranchScopedUser && (
            <option value="unassigned">{t('company.filters.scopeUnassigned')}</option>
          )}
        </select>
      </div>

      <div className="min-w-[150px] flex-1">
        <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
          {t('company.filters.department')}
        </label>
        <select
          value={departmentFilter}
          onChange={(e) => setDepartmentFilter(e.target.value)}
          className="w-full px-3 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
        >
          <option value="all">{t('company.filters.allDepartments')}</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </div>

      <div className="min-w-[130px]">
        <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
          {t('company.filters.from')}
        </label>
        <input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          className="w-full px-2.5 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
        />
      </div>

      <div className="min-w-[130px]">
        <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
          {t('company.filters.to')}
        </label>
        <input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          className="w-full px-2.5 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
        />
      </div>

      <button
        type="button"
        onClick={() => {
          if (!isBranchScopedUser) setBranchFilter('all');
          setDepartmentFilter('all');
          setStartDate('');
          setEndDate('');
        }}
        className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
      >
        <RotateCcw className="w-3.5 h-3.5" />
        <span>{t('company.filters.reset')}</span>
      </button>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="h-1 bg-gradient-to-r from-[#101B35] via-indigo-600 to-[#079B87]" />
        <div className="p-4 sm:p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <BusinessAvatar
              name={activeBusiness.legalName || activeBusiness.name}
              logoUrl={activeBusiness.logoUrl}
              size="lg"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-display font-bold text-[#101B35] dark:text-white truncate">
                  {activeBusiness.legalName || activeBusiness.name}
                </h1>
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${verificationBadgeClass}`}>
                  <ShieldCheck className="w-3 h-3" />
                  {t(`company.profile.statuses.${verificationStatus}`)}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t('company.pageSubtitle')}
              </p>
            </div>
          </div>
          <div className="text-[11px] font-semibold px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
            {activeBusinessRole ? t(`multiBusiness.roles.${activeBusinessRole}`) : '-'} · {activeBusiness.currency}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-3 sm:px-6 pb-3 flex gap-1.5 overflow-x-auto border-t border-slate-100 dark:border-slate-800 pt-3">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  clearFeedback();
                  setTab(item.id);
                }}
                className={`inline-flex items-center gap-2 px-3.5 min-h-[40px] rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[#101B35] text-white dark:bg-[#079B87]'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* TAB: OVERVIEW DASHBOARD */}
      {tab === 'overview' && (
        <div className="space-y-4">
          {renderFiltersBar()}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 min-w-0">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {t('company.kpis.totalSales')}
              </div>
              <div className="mt-1.5 text-emerald-700 dark:text-emerald-400">
                <MoneyText value={fmtMoney(summary.totalSales)} size="card" />
              </div>
              <div className="text-[11px] text-slate-500 mt-1">{summary.salesCount} tx</div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 min-w-0">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {t('company.kpis.totalExpenses')}
              </div>
              <div className="mt-1.5 text-orange-600 dark:text-orange-400">
                <MoneyText value={fmtMoney(summary.totalExpenses)} size="card" />
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 min-w-0">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {t('company.kpis.netProfit')}
              </div>
              <div className={`mt-1.5 ${summary.netProfit >= 0 ? 'text-teal-700 dark:text-teal-400' : 'text-rose-600 dark:text-rose-400'}`}>
                <MoneyText value={fmtMoney(summary.netProfit)} size="card" />
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 min-w-0">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {t('company.kpis.outstandingDebts')}
              </div>
              <div className="mt-1.5 text-amber-700 dark:text-amber-400">
                <MoneyText value={fmtMoney(summary.customerReceivables)} size="card" />
              </div>
              <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                {t('company.kpis.overdueDebts')}: {summary.overdueDebtsCount}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 min-w-0">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {t('company.kpis.inventoryValue')}
              </div>
              <div className="mt-1.5 text-blue-700 dark:text-blue-400">
                <MoneyText value={fmtMoney(summary.inventoryCostValue)} size="card" />
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {t('company.kpis.lowStock')}: {summary.lowStockCount + summary.outOfStockCount}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{t('company.kpis.branches')}</div>
              <div className="text-xl font-display font-bold text-[#101B35] dark:text-white mt-0.5">
                {summary.activeBranchesCount}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{t('company.kpis.departments')}</div>
              <div className="text-xl font-display font-bold text-[#101B35] dark:text-white mt-0.5">
                {summary.activeDepartmentsCount}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{t('company.kpis.employees')}</div>
              <div className="text-xl font-display font-bold text-[#101B35] dark:text-white mt-0.5">
                {summary.activeStaffCount}
              </div>
            </div>
          </div>

          {/* Branch Performance Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                {t('company.overview.branchPerformanceTitle')}
              </h2>
              {canEditBranches && (
                <button
                  type="button"
                  onClick={() => openBranchModal()}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t('company.branches.addBtn')}
                </button>
              )}
            </div>

            {summary.branchPerformance.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                {t('company.overview.noBranchesYet')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start min-w-[680px]">
                  <thead className="text-[11px] uppercase text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 pe-3 text-start">{t('company.overview.branchCol')}</th>
                      <th className="py-2.5 px-3 text-end">{t('company.overview.salesCol')}</th>
                      <th className="py-2.5 px-3 text-end">{t('company.overview.expensesCol')}</th>
                      <th className="py-2.5 px-3 text-end">{t('company.overview.profitCol')}</th>
                      <th className="py-2.5 px-3 text-end">{t('company.overview.debtsCol')}</th>
                      <th className="py-2.5 px-3 text-end">{t('company.overview.inventoryCol')}</th>
                      <th className="py-2.5 ps-3 text-end">{t('company.overview.staffCol')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {summary.branchPerformance.map((row) => (
                      <tr key={row.branchId}>
                        <td className="py-2.5 pe-3 font-semibold text-slate-900 dark:text-slate-100">
                          <div>{row.branchName}</div>
                          <div className="text-[11px] font-normal text-slate-500">
                            {row.branchCode} · {row.city}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-end"><MoneyText value={fmtMoney(row.salesTotal)} size="inline" /></td>
                        <td className="py-2.5 px-3 text-end"><MoneyText value={fmtMoney(row.expensesTotal)} size="inline" /></td>
                        <td className={`py-2.5 px-3 text-end ${row.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          <MoneyText value={fmtMoney(row.netProfit)} size="inline" />
                        </td>
                        <td className="py-2.5 px-3 text-end"><MoneyText value={fmtMoney(row.receivablesTotal)} size="inline" /></td>
                        <td className="py-2.5 px-3 text-end"><MoneyText value={fmtMoney(row.inventoryValue)} size="inline" /></td>
                        <td className="py-2.5 ps-3 text-end font-mono-tabular font-semibold">{row.staffCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {(summary.unassignedSalesTotal > 0 || summary.unassignedExpensesTotal > 0) && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                {t('company.overview.unassignedNotice')} ({t('company.overview.salesCol')}: {fmtMoney(summary.unassignedSalesTotal)}, {t('company.overview.expensesCol')}: {fmtMoney(summary.unassignedExpensesTotal)})
              </p>
            )}
          </div>

          {/* Recent Company Activities */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#079B87]" />
              <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                {t('company.overview.recentActivityTitle')}
              </h2>
            </div>
            {recentCompanyLogs.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('company.overview.noActivityYet')}</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {recentCompanyLogs.map((log) => (
                  <li key={log.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">{log.details}</span>
                    </div>
                    <span className="text-[11px] text-slate-400 shrink-0">
                      {log.createdAt ? fmtDateTime(log.createdAt) : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* TAB: COMPANY PROFILE */}
      {tab === 'profile' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSaveProfile}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4"
          >
            <div>
              <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
                {t('company.profile.title')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t('company.profile.subtitle')}
              </p>
            </div>

            {!canEditProfile && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                {t('company.profile.readOnlyNotice')}
              </div>
            )}

            <div className="flex items-center gap-3.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <BusinessAvatar name={legalName || activeBusiness.name} logoUrl={logoUrl} size="lg" />
              <div className="flex-1 min-w-0">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => void handleLogoUpload(e)}
                />
                {canEditProfile && (
                  <button
                    type="button"
                    disabled={logoUploading}
                    onClick={() => logoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
                  >
                    {logoUploading ? (
                      <Upload className="w-3.5 h-3.5 animate-pulse text-[#079B87]" />
                    ) : (
                      <ImagePlus className="w-3.5 h-3.5 text-[#079B87]" />
                    )}
                    <span>{logoUrl ? t('multiBusiness.changeLogo') : t('multiBusiness.uploadLogo')}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold mb-1">{t('company.profile.legalName')}</label>
                <input
                  type="text"
                  maxLength={160}
                  disabled={!canEditProfile}
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">{t('company.profile.tradingName')}</label>
                <input
                  type="text"
                  maxLength={120}
                  disabled={!canEditProfile}
                  value={tradingName}
                  onChange={(e) => setTradingName(e.target.value)}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">{t('company.profile.country')}</label>
                <input
                  type="text"
                  maxLength={80}
                  disabled={!canEditProfile}
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">{t('company.profile.region')}</label>
                <input
                  type="text"
                  maxLength={100}
                  disabled={!canEditProfile}
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">{t('company.profile.address')}</label>
                <input
                  type="text"
                  maxLength={220}
                  disabled={!canEditProfile}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">{t('company.profile.officialEmail')}</label>
                <input
                  type="email"
                  maxLength={254}
                  disabled={!canEditProfile}
                  value={officialEmail}
                  onChange={(e) => setOfficialEmail(e.target.value)}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">{t('company.profile.officialPhone')}</label>
                <input
                  type="tel"
                  maxLength={40}
                  disabled={!canEditProfile}
                  value={officialPhone}
                  onChange={(e) => setOfficialPhone(e.target.value)}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">{t('company.profile.website')}</label>
                <input
                  type="url"
                  maxLength={240}
                  disabled={!canEditProfile}
                  placeholder="https://"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">{t('company.profile.registrationNumber')}</label>
                <input
                  type="text"
                  maxLength={80}
                  disabled={!canEditProfile}
                  value={registrationNumber}
                  onChange={(e) => setRegistrationNumber(e.target.value)}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">{t('company.profile.taxId')}</label>
                <input
                  type="text"
                  maxLength={80}
                  disabled={!canEditProfile}
                  value={taxId}
                  onChange={(e) => setTaxId(e.target.value)}
                  className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">{t('company.profile.description')}</label>
                <textarea
                  rows={3}
                  maxLength={1200}
                  disabled={!canEditProfile}
                  value={companyDescription}
                  onChange={(e) => setCompanyDescription(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm disabled:opacity-60"
                />
              </div>
            </div>

            {canEditProfile && (
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy || logoUploading}
                  className="px-5 min-h-[42px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busy ? '...' : t('company.profile.saveBtn')}
                </button>
              </div>
            )}
          </form>

          {/* Honest Registration Verification Section */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('company.profile.verificationTitle')}
                </h3>
              </div>
              <span className={`px-2.5 py-0.5 rounded-md border text-[11px] font-semibold ${verificationBadgeClass}`}>
                {t(`company.profile.statuses.${verificationStatus}`)}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('company.profile.verificationHonestNote')}
            </p>
            {canEditProfile && verificationStatus !== 'verified' && (
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="url"
                  value={evidenceUrl}
                  onChange={(e) => setEvidenceUrl(e.target.value)}
                  placeholder={`${t('company.profile.evidenceUrl')} (https://...)`}
                  className="flex-1 px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <button
                  type="button"
                  disabled={busy || registrationNumber.trim().length < 3}
                  onClick={() => void handleSubmitVerification()}
                  className="px-4 min-h-[42px] rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {t('company.profile.submitReviewBtn')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: BRANCHES */}
      {tab === 'branches' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
                {t('company.branches.title')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t('company.branches.subtitle')}
              </p>
            </div>
            {canEditBranches && (
              <button
                type="button"
                onClick={() => openBranchModal()}
                className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                {t('company.branches.addBtn')}
              </button>
            )}
          </div>

          {branches.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">{t('company.branches.empty')}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {branches.map((br) => (
                <div
                  key={br.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                          {br.name}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-[10px] font-mono font-bold">
                          {br.code}
                        </span>
                        {br.isPrimary && (
                          <span className="px-1.5 py-0.5 rounded bg-teal-100 dark:bg-teal-900/60 text-teal-800 dark:text-teal-300 text-[10px] font-semibold">
                            {t('company.branches.primaryBadge')}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {br.city}{br.region ? `, ${br.region}` : ''} · {br.country}
                      </div>
                      {br.managerName && (
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                          {t('company.branches.managerLabel')}: <span className="font-semibold">{br.managerName}</span>
                        </div>
                      )}
                    </div>
                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${br.status === 'active' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'}`}>
                      {br.status === 'active' ? t('company.branches.active') : t('company.branches.inactive')}
                    </span>
                  </div>
                  {canEditBranches && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => openBranchModal(br)}
                        className="inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold"
                      >
                        <Edit3 className="w-3 h-3" />
                        {t('company.branches.editBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            title: t('company.branches.confirmDeactivateTitle'),
                            body: t('company.branches.confirmDeactivateBody'),
                            destructive: br.status === 'active',
                            onConfirm: async () => {
                              if (!user) return;
                              await toggleBranchStatusAtomic({
                                branch: br,
                                status: br.status === 'active' ? 'inactive' : 'active',
                                actorUid: user.uid,
                              });
                            },
                          })
                        }
                        className="px-2.5 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                      >
                        {br.status === 'active'
                          ? t('company.branches.deactivateBtn')
                          : t('company.branches.activateBtn')}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: DEPARTMENTS */}
      {tab === 'departments' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
                {t('company.departments.title')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t('company.departments.subtitle')}
              </p>
            </div>
            {canEditDepts && (
              <button
                type="button"
                onClick={() => openDeptModal()}
                className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                {t('company.departments.addBtn')}
              </button>
            )}
          </div>

          {departments.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">{t('company.departments.empty')}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {departments.map((dept) => {
                const count = members.filter((m) => m.departmentId === dept.id && m.status === 'active').length;
                return (
                  <div
                    key={dept.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                          {dept.name} {dept.code ? `(${dept.code})` : ''}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {dept.branchName || t('company.departments.allBranchesOption')} · {count} {t('company.overview.staffCol').toLowerCase()}
                        </div>
                        {dept.managerName && (
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                            {t('company.departments.managerLabel')}: <span className="font-semibold">{dept.managerName}</span>
                          </div>
                        )}
                      </div>
                      {canEditDepts && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDeptModal(dept)}
                            aria-label={t('company.branches.editBtn')}
                            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={t('common.delete')}
                            onClick={() =>
                              setConfirmState({
                                title: t('company.departments.confirmDeleteTitle'),
                                body: t('company.departments.confirmDeleteBody'),
                                destructive: true,
                                onConfirm: async () => {
                                  if (!user) return;
                                  await deleteCompanyDepartmentAtomic({ department: dept, actorUid: user.uid });
                                },
                              })
                            }
                            className="p-2 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB: EMPLOYEES & ROLES */}
      {tab === 'team' && (
        <div className="space-y-4">
          {assignableRoles.length > 0 && (
            <form
              onSubmit={handleInviteMember}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#079B87]" />
                <h2 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
                  {t('company.team.title')}
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('company.team.subtitle')} {activeBusinessRole !== 'owner' ? t('company.team.roleEscalationNotice') : ''}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="staff@company.com"
                  className="px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="text"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  placeholder={t('auth.fullName')}
                  className="px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <select
                  value={inviteRole}
                  onChange={(e) => {
                    const next = e.target.value as Exclude<BusinessMemberRole, 'owner'>;
                    setInviteRole(next);
                    setInvitePerms({ ...ROLE_PERMISSION_PRESETS[next] });
                  }}
                  className="px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  {assignableRoles.map((r) => (
                    <option key={r} value={r}>
                      {t(`multiBusiness.roles.${r}`)}
                    </option>
                  ))}
                </select>
                <select
                  value={inviteBranchId}
                  onChange={(e) => setInviteBranchId(e.target.value)}
                  className="px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="">{t('company.team.companyWideOption')}</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <select
                  value={inviteDeptId}
                  onChange={(e) => setInviteDeptId(e.target.value)}
                  className="px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="">{t('company.team.noDepartmentOption')}</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap gap-2">
                {BUSINESS_MODULE_PERMISSION_KEYS.map((key) => (
                  <label
                    key={key}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={invitePerms[key]}
                      onChange={(e) =>
                        setInvitePerms((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                      className="rounded text-[#079B87]"
                    />
                    <span>{t(`multiBusiness.permissions.${key}`)}</span>
                  </label>
                ))}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 min-h-[40px] rounded-xl bg-[#079B87] hover:bg-[#067F6F] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busy ? '...' : t('multiBusiness.sendInviteBtn')}
                </button>
              </div>
            </form>
          )}

          {/* Active & Suspended Members */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-display font-bold text-[#101B35] dark:text-white">
              {t('company.kpis.employees')} ({members.length})
            </h3>
            {members.length === 0 ? (
              <p className="text-xs text-slate-500">{t('multiBusiness.noTeamMembers')}</p>
            ) : (
              <div className="space-y-2">
                {members.map((m) => {
                  const canManageThis = canManageMember({
                    actorRole: activeBusinessRole,
                    actorUid: user?.uid || '',
                    targetMemberUid: m.memberUid,
                    targetMemberRole: m.role,
                    isPlatformAdmin: isAdmin,
                  });
                  return (
                    <div
                      key={m.id}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {m.memberName}{' '}
                          <span className="font-normal text-slate-500">({m.memberEmail})</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {t(`multiBusiness.roles.${m.role}`)} ·{' '}
                          {m.branchName || t('company.team.companyWideOption')}
                          {m.departmentName ? ` · ${m.departmentName}` : ''} ·{' '}
                          <span className={m.status === 'active' ? 'text-emerald-600 font-semibold' : 'text-rose-600 font-semibold'}>
                            {m.status}
                          </span>
                        </div>
                      </div>
                      {canManageThis && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEditMember(m)}
                            className="px-3 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold"
                          >
                            {t('company.branches.editBtn')}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmState({
                                title: t('company.team.confirmSuspendTitle'),
                                body: t('company.team.confirmSuspendBody'),
                                destructive: m.status === 'active',
                                onConfirm: async () => {
                                  await updateBusinessMemberPermissions({
                                    member: m,
                                    role: (m.role === 'owner' ? 'employee' : m.role) as Exclude<BusinessMemberRole, 'owner'>,
                                    permissions: m.permissions,
                                    status: m.status === 'active' ? 'suspended' : 'active',
                                  });
                                },
                              })
                            }
                            className="px-3 min-h-[34px] rounded-lg border border-amber-200 dark:border-amber-800 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
                          >
                            {m.status === 'active'
                              ? t('multiBusiness.suspendMemberBtn')
                              : t('multiBusiness.activateMemberBtn')}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmState({
                                title: t('company.team.confirmRemoveTitle'),
                                body: t('company.team.confirmRemoveBody'),
                                destructive: true,
                                onConfirm: async () => {
                                  await removeOrLeaveBusinessMember(m.id);
                                },
                              })
                            }
                            className="px-3 min-h-[34px] rounded-lg border border-rose-200 dark:border-rose-900/60 text-[11px] font-semibold text-rose-600"
                          >
                            {t('multiBusiness.removeMemberBtn')}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {invites.filter((i) => i.status === 'pending').length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  {t('multiBusiness.pendingInvitesTitle')}
                </h4>
                {invites
                  .filter((i) => i.status === 'pending')
                  .map((inv) => (
                    <div
                      key={inv.id}
                      className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="truncate">
                        {inv.memberEmail} · {t(`multiBusiness.roles.${inv.role}`)}
                        {inv.branchName ? ` · ${inv.branchName}` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => void revokeBusinessInvite(inv.id)}
                        className="text-[11px] font-semibold text-rose-600 shrink-0"
                      >
                        {t('common.delete')}
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: REPORTS */}
      {tab === 'reports' && (
        <div className="space-y-4">
          {renderFiltersBar()}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-display font-bold text-[#101B35] dark:text-white">
                  {t('company.reports.title')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('company.reports.subtitle')}
                </p>
              </div>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-xl bg-[#101B35] hover:bg-slate-800 dark:bg-[#079B87] dark:hover:bg-[#067F6F] text-white text-xs font-semibold"
              >
                <Download className="w-4 h-4" />
                {t('company.reports.exportCsvBtn')}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { label: t('company.reports.totalRevenueLabel'), val: summary.totalSales },
                { label: t('company.reports.totalCogsLabel'), val: summary.totalCogs },
                { label: t('company.reports.grossProfitLabel'), val: summary.grossProfit },
                { label: t('company.reports.totalExpensesLabel'), val: summary.totalExpenses },
                { label: t('company.reports.netProfitLabel'), val: summary.netProfit },
                { label: t('company.reports.receivablesLabel'), val: summary.customerReceivables },
                { label: t('company.reports.payablesLabel'), val: summary.businessPayables },
                { label: t('company.reports.inventoryRetailLabel'), val: summary.inventoryRetailValue },
              ].map((item) => (
                <div
                  key={item.label}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40"
                >
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{item.label}</div>
                  <div className="mt-1 text-[#101B35] dark:text-white">
                    <MoneyText value={fmtMoney(item.val)} size="card" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Branch Modal */}
      {branchModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveBranch}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-3.5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-[#101B35] dark:text-white">
                {editingBranch ? t('company.branches.editBtn') : t('company.branches.addBtn')}
              </h3>
              <button type="button" onClick={() => setBranchModalOpen(false)} className="p-1.5 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input required value={brName} onChange={(e) => setBrName(e.target.value)} placeholder={t('company.branches.nameLabel')} className="px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs" />
              <input required value={brCode} onChange={(e) => setBrCode(e.target.value)} placeholder={t('company.branches.codeLabel')} className="px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs uppercase" />
              <input required value={brCity} onChange={(e) => setBrCity(e.target.value)} placeholder={t('company.branches.cityLabel')} className="px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs" />
              <input value={brRegion} onChange={(e) => setBrRegion(e.target.value)} placeholder={t('company.branches.regionLabel')} className="px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs" />
              <input required value={brCountry} onChange={(e) => setBrCountry(e.target.value)} placeholder={t('company.branches.countryLabel')} className="px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs" />
              <input value={brPhone} onChange={(e) => setBrPhone(e.target.value)} placeholder={t('company.branches.phoneLabel')} className="px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs" />
              <input value={brAddress} onChange={(e) => setBrAddress(e.target.value)} placeholder={t('company.branches.addressLabel')} className="sm:col-span-2 px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs" />
              <select value={brManagerUid} onChange={(e) => setBrManagerUid(e.target.value)} className="sm:col-span-2 px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs">
                <option value="">{t('company.branches.managerLabel')} ({t('common.optional')})</option>
                {members.filter((m) => m.status === 'active').map((m) => (
                  <option key={m.memberUid} value={m.memberUid}>{m.memberName} ({t(`multiBusiness.roles.${m.role}`)})</option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium">
              <input type="checkbox" checked={brIsPrimary} onChange={(e) => setBrIsPrimary(e.target.checked)} className="rounded text-[#079B87]" />
              <span>{t('company.branches.isPrimaryLabel')}</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setBranchModalOpen(false)} className="px-4 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold">
                {t('common.cancel')}
              </button>
              <button type="submit" disabled={busy} className="px-5 min-h-[40px] rounded-xl bg-[#079B87] text-white text-xs font-semibold disabled:opacity-50">
                {busy ? '...' : t('company.branches.saveBtn')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Department Modal */}
      {deptModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveDept}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-3.5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-[#101B35] dark:text-white">
                {editingDept ? t('company.branches.editBtn') : t('company.departments.addBtn')}
              </h3>
              <button type="button" onClick={() => setDeptModalOpen(false)} className="p-1.5 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input required value={dpName} onChange={(e) => setDpName(e.target.value)} placeholder={t('company.departments.nameLabel')} className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs" />
            <input value={dpCode} onChange={(e) => setDpCode(e.target.value)} placeholder={t('company.departments.codeLabel')} className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs uppercase" />
            <select value={dpBranchId} onChange={(e) => setDpBranchId(e.target.value)} className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs">
              <option value="">{t('company.departments.allBranchesOption')}</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
            <input value={dpManagerName} onChange={(e) => setDpManagerName(e.target.value)} placeholder={t('company.departments.managerLabel')} className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs" />
            <textarea rows={2} value={dpDescription} onChange={(e) => setDpDescription(e.target.value)} placeholder={t('company.departments.descriptionLabel')} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setDeptModalOpen(false)} className="px-4 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold">
                {t('common.cancel')}
              </button>
              <button type="submit" disabled={busy} className="px-5 min-h-[40px] rounded-xl bg-[#079B87] text-white text-xs font-semibold disabled:opacity-50">
                {busy ? '...' : t('company.departments.saveBtn')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Member Assignment Modal */}
      {editingMember && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-3.5 shadow-2xl">
            <h3 className="text-base font-display font-bold text-[#101B35] dark:text-white">
              {editingMember.memberName}
            </h3>
            <select
              value={editRole}
              onChange={(e) => {
                const next = e.target.value as Exclude<BusinessMemberRole, 'owner'>;
                setEditRole(next);
                setEditPerms({ ...ROLE_PERMISSION_PRESETS[next] });
              }}
              className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            >
              {assignableRoles.map((r) => (
                <option key={r} value={r}>{t(`multiBusiness.roles.${r}`)}</option>
              ))}
            </select>
            <select value={editBranchId} onChange={(e) => setEditBranchId(e.target.value)} className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs">
              <option value="">{t('company.team.companyWideOption')}</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
            <select value={editDeptId} onChange={(e) => setEditDeptId(e.target.value)} className="w-full px-3 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs">
              <option value="">{t('company.team.noDepartmentOption')}</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
            <div className="flex flex-wrap gap-2">
              {BUSINESS_MODULE_PERMISSION_KEYS.map((key) => (
                <label key={key} className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px]">
                  <input
                    type="checkbox"
                    checked={editPerms[key]}
                    onChange={(e) => setEditPerms((prev) => ({ ...prev, [key]: e.target.checked }))}
                  />
                  <span>{t(`multiBusiness.permissions.${key}`)}</span>
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingMember(null)} className="px-4 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold">
                {t('common.cancel')}
              </button>
              <button type="button" disabled={busy} onClick={() => void handleSaveMemberEdit()} className="px-5 min-h-[40px] rounded-xl bg-[#079B87] text-white text-xs font-semibold disabled:opacity-50">
                {busy ? '...' : t('company.team.saveAssignmentBtn')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Sensitive Actions */}
      {confirmState && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-display font-bold text-[#101B35] dark:text-white">
              {confirmState.title}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {confirmState.body}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" disabled={busy} onClick={() => setConfirmState(null)} className="px-4 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold">
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void confirmState
                    .onConfirm()
                    .then(() => {
                      setConfirmState(null);
                      setNotice(t('common.saved'));
                    })
                    .catch((err) => setError(getFriendlyErrorMessage(err, { language })))
                    .finally(() => setBusy(false));
                }}
                className={`px-4 min-h-[40px] rounded-xl text-white text-xs font-semibold disabled:opacity-50 ${
                  confirmState.destructive
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-[#079B87] hover:bg-[#067F6F]'
                }`}
              >
                {busy ? '...' : t('company.confirmBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
