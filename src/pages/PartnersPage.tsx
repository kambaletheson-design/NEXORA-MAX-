import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CheckCircle2, Edit3, Plus, Search, Trash2, Users, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  createCustomer,
  createEmployee,
  createSupplier,
  deleteCustomer,
  deleteEmployee,
  deleteSupplier,
  updateCustomer,
  updateEmployee,
  updateSupplier,
} from '../services/firestoreService';
import { generateEntityId } from '../lib/format';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { MutationFeedbackBanner, useMutationStatus } from '../components/offline/MutationFeedbackBanner';
import { ModuleHeader, ModuleStatCard, StatusBadge } from '../components/ui/ModuleChrome';
import { TableSkeleton } from '../components/ui/LoadingSkeleton';
import { MAX_FINANCIAL_AMOUNT } from '../../shared/inventoryHelpers';
import { GLOBAL_COUNTRIES, type Customer, type Employee, type Supplier } from '../types/domain';

const PARTNERS_PAGE_SIZE = 20;

const customerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().max(40).optional(),
  email: z.string().max(120).optional(),
  location: z.string().max(120).optional(),
  creditLimit: z.number().min(0).max(MAX_FINANCIAL_AMOUNT),
});

const supplierSchema = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.string().trim().min(1).max(80),
  phone: z.string().max(40).optional(),
  email: z.string().max(120).optional(),
  country: z.string().max(80).optional(),
  verified: z.boolean(),
});

const employeeSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  jobTitle: z.string().trim().min(1).max(80),
  department: z.string().trim().min(1).max(80),
  phone: z.string().max(40).optional(),
  monthlySalary: z.number().min(0).max(MAX_FINANCIAL_AMOUNT),
});

export function PartnersPage() {
  const { t } = useTranslation();
  const {
    user,
    activeBusiness,
    customers,
    suppliers,
    employees,
    workspaceDataLoading,
    fmtMoney,
    fmtNum,
    pendingRecordIds,
  } = useAuth();

  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const [tab, setTab] = useState<'customers' | 'suppliers' | 'employees'>(
    initialTab === 'suppliers' || initialTab === 'employees' ? initialTab : 'customers',
  );

  useEffect(() => {
    const qp = searchParams.get('tab');
    if (qp === 'customers' || qp === 'suppliers' || qp === 'employees') {
      setTab(qp);
    }
  }, [searchParams]);

  const selectTab = (next: 'customers' | 'suppliers' | 'employees') => {
    setTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };
  const [search, setSearch] = useState('');
  const [partnersPage, setPartnersPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'customer'; item: Customer }
    | { kind: 'supplier'; item: Supplier }
    | { kind: 'employee'; item: Employee }
    | null
  >(null);
  const customerClientTxIdRef = useRef<string>('');
  const mutation = useMutationStatus();

  const custForm = useForm<z.infer<typeof customerSchema>>({
    resolver: zodResolver(customerSchema),
    defaultValues: { name: '', phone: '', email: '', location: '', creditLimit: 0 },
  });

  const supForm = useForm<z.infer<typeof supplierSchema>>({
    resolver: zodResolver(supplierSchema),
    defaultValues: {
      name: '',
      category: '',
      phone: '',
      email: '',
      country: activeBusiness?.country || 'Kenya',
      verified: true,
    },
  });

  const empForm = useForm<z.infer<typeof employeeSchema>>({
    resolver: zodResolver(employeeSchema),
    defaultValues: { fullName: '', jobTitle: '', department: '', phone: '', monthlySalary: 0 },
  });

  const q = search.trim().toLowerCase();

  const filteredCustomers = useMemo(
    () =>
      customers.filter(
        (c) =>
          !q ||
          c.name.toLowerCase().includes(q) ||
          (c.location || '').toLowerCase().includes(q) ||
          (c.phone || '').toLowerCase().includes(q),
      ),
    [customers, q],
  );

  const filteredSuppliers = useMemo(
    () =>
      suppliers.filter(
        (s) =>
          !q ||
          s.name.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q) ||
          (s.country || '').toLowerCase().includes(q),
      ),
    [suppliers, q],
  );

  const filteredEmployees = useMemo(
    () =>
      employees.filter(
        (e) =>
          !q ||
          e.fullName.toLowerCase().includes(q) ||
          e.jobTitle.toLowerCase().includes(q) ||
          e.department.toLowerCase().includes(q),
      ),
    [employees, q],
  );

  useEffect(() => {
    setPartnersPage(1);
  }, [search, tab]);

  const activeTotalCount =
    tab === 'customers'
      ? filteredCustomers.length
      : tab === 'suppliers'
        ? filteredSuppliers.length
        : filteredEmployees.length;
  const totalPartnersPages = Math.max(1, Math.ceil(activeTotalCount / PARTNERS_PAGE_SIZE));
  const safePartnersPage = Math.min(partnersPage, totalPartnersPages);

  const pagedCustomers = useMemo(() => {
    const start = (safePartnersPage - 1) * PARTNERS_PAGE_SIZE;
    return filteredCustomers.slice(start, start + PARTNERS_PAGE_SIZE);
  }, [filteredCustomers, safePartnersPage]);

  const pagedSuppliers = useMemo(() => {
    const start = (safePartnersPage - 1) * PARTNERS_PAGE_SIZE;
    return filteredSuppliers.slice(start, start + PARTNERS_PAGE_SIZE);
  }, [filteredSuppliers, safePartnersPage]);

  const pagedEmployees = useMemo(() => {
    const start = (safePartnersPage - 1) * PARTNERS_PAGE_SIZE;
    return filteredEmployees.slice(start, start + PARTNERS_PAGE_SIZE);
  }, [filteredEmployees, safePartnersPage]);

  const openModal = () => {
    setEditingCustomer(null);
    setEditingSupplier(null);
    setEditingEmployee(null);
    setFormError(null);
    if (tab === 'customers') {
      customerClientTxIdRef.current = generateEntityId('txcust');
      custForm.reset({ name: '', phone: '', email: '', location: '', creditLimit: 0 });
    } else if (tab === 'suppliers') {
      supForm.reset({
        name: '',
        category: '',
        phone: '',
        email: '',
        country: activeBusiness?.country || 'Kenya',
        verified: true,
      });
    } else {
      empForm.reset({ fullName: '', jobTitle: '', department: '', phone: '', monthlySalary: 0 });
    }
    setModalOpen(true);
  };

  const openEditCustomer = (c: Customer) => {
    setEditingCustomer(c);
    setEditingSupplier(null);
    setEditingEmployee(null);
    setFormError(null);
    customerClientTxIdRef.current = generateEntityId('txcust');
    custForm.reset({
      name: c.name,
      phone: c.phone || '',
      email: c.email || '',
      location: c.location || '',
      creditLimit: c.creditLimit,
    });
    setModalOpen(true);
  };

  const openEditSupplier = (s: Supplier) => {
    setEditingCustomer(null);
    setEditingSupplier(s);
    setEditingEmployee(null);
    setFormError(null);
    supForm.reset({
      name: s.name,
      category: s.category,
      phone: s.phone || '',
      email: s.email || '',
      country: s.country || activeBusiness?.country || 'Kenya',
      verified: s.verified,
    });
    setModalOpen(true);
  };

  const openEditEmployee = (emp: Employee) => {
    setEditingCustomer(null);
    setEditingSupplier(null);
    setEditingEmployee(emp);
    setFormError(null);
    empForm.reset({
      fullName: emp.fullName,
      jobTitle: emp.jobTitle,
      department: emp.department,
      phone: emp.phone || '',
      monthlySalary: emp.monthlySalary,
    });
    setModalOpen(true);
  };

  const handleCustomerSubmit = async (vals: z.infer<typeof customerSchema>) => {
    if (!user || !activeBusiness || busy) return;
    setFormError(null);
    const txId = customerClientTxIdRef.current || generateEntityId('txcust');
    customerClientTxIdRef.current = txId;
    setBusy(true);
    mutation.setSaving();
    try {
      if (editingCustomer) {
        const res = await updateCustomer(
          editingCustomer,
          {
            name: vals.name,
            phone: vals.phone,
            email: vals.email,
            location: vals.location,
            creditLimit: vals.creditLimit,
          },
          txId,
        );
        mutation.applyOutcome(
          res.mode,
          {
            saved: `${vals.name} updated and confirmed on server.`,
            pending: `${vals.name} updated offline — queued for server sync.`,
          },
          res.entityId,
        );
      } else {
        const res = await createCustomer({
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          name: vals.name,
          phone: vals.phone,
          email: vals.email,
          location: vals.location,
          creditLimit: vals.creditLimit,
          clientTxId: txId,
        });
        mutation.applyOutcome(
          res.mode,
          {
            saved: `${vals.name} saved and confirmed on server.`,
            pending: `${vals.name} saved offline — queued for server sync.`,
          },
          res.entityId,
        );
      }
      customerClientTxIdRef.current = '';
      setModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('common.errorOccurred');
      setFormError(msg);
      mutation.setFailed(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleSupplierSubmit = async (vals: z.infer<typeof supplierSchema>) => {
    if (!user || !activeBusiness) return;
    setFormError(null);
    setBusy(true);
    try {
      if (editingSupplier) {
        await updateSupplier(editingSupplier, {
          name: vals.name,
          category: vals.category,
          phone: vals.phone,
          email: vals.email,
          country: vals.country,
          verified: vals.verified,
        });
      } else {
        await createSupplier({
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          name: vals.name,
          category: vals.category,
          phone: vals.phone,
          email: vals.email,
          country: vals.country,
          verified: vals.verified,
        });
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleEmployeeSubmit = async (vals: z.infer<typeof employeeSchema>) => {
    if (!user || !activeBusiness) return;
    setFormError(null);
    setBusy(true);
    try {
      if (editingEmployee) {
        await updateEmployee(editingEmployee, {
          fullName: vals.fullName,
          jobTitle: vals.jobTitle,
          department: vals.department,
          phone: vals.phone,
          monthlySalary: vals.monthlySalary,
          status: editingEmployee.status,
        });
      } else {
        await createEmployee({
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          fullName: vals.fullName,
          jobTitle: vals.jobTitle,
          department: vals.department,
          phone: vals.phone,
          monthlySalary: vals.monthlySalary,
        });
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSupplierVerified = async (s: Supplier) => {
    setPageError(null);
    setBusy(true);
    try {
      await updateSupplier(s, {
        name: s.name,
        category: s.category,
        phone: s.phone,
        email: s.email,
        country: s.country,
        verified: !s.verified,
      });
    } catch (err) {
      setPageError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEmployeeStatus = async (emp: Employee) => {
    setPageError(null);
    setBusy(true);
    try {
      await updateEmployee(emp, {
        fullName: emp.fullName,
        jobTitle: emp.jobTitle,
        department: emp.department,
        phone: emp.phone,
        monthlySalary: emp.monthlySalary,
        status: emp.status === 'active' ? 'inactive' : 'active',
      });
    } catch (err) {
      setPageError(err instanceof Error ? err.message : t('common.errorOccurred'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!user || !deleteTarget) return;
    setPageError(null);
    setBusy(true);
    try {
      if (deleteTarget.kind === 'customer') await deleteCustomer(deleteTarget.item, user.uid);
      if (deleteTarget.kind === 'supplier') await deleteSupplier(deleteTarget.item, user.uid);
      if (deleteTarget.kind === 'employee') await deleteEmployee(deleteTarget.item, user.uid);
      setDeleteTarget(null);
    } catch (err) {
      setPageError(err instanceof Error ? err.message : t('common.errorOccurred'));
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const verifiedSuppliersCount = useMemo(
    () => suppliers.filter((s) => s.verified).length,
    [suppliers],
  );
  const activeEmployeesCount = useMemo(
    () => employees.filter((e) => e.status === 'active').length,
    [employees],
  );

  return (
    <div className="space-y-6">
      <ModuleHeader
        module="customers"
        icon={Users}
        title={t('partners.title')}
        subtitle={t('partners.subtitle')}
        badge={<StatusBadge tone="info">{fmtNum(activeTotalCount)}</StatusBadge>}
        actions={
          <button
            type="button"
            onClick={openModal}
            className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#0284C7] hover:bg-sky-700 text-white text-xs font-semibold shadow-xs transition-colors"
          >
            <Plus className="w-4 h-4" />
            {tab === 'customers'
              ? t('partners.addCustomer')
              : tab === 'suppliers'
                ? t('partners.addSupplier')
                : t('partners.addEmployee')}
          </button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <ModuleStatCard
          module="customers"
          label={t('partners.customersTab')}
          value={fmtNum(customers.length)}
          icon={Users}
          onClick={() => selectTab('customers')}
        />
        <ModuleStatCard
          module="inventory"
          label={t('partners.suppliersTab')}
          value={fmtNum(suppliers.length)}
          subtext={`${fmtNum(verifiedSuppliersCount)} ${t('partners.verified')}`}
          icon={CheckCircle2}
          onClick={() => selectTab('suppliers')}
        />
        <ModuleStatCard
          module="finance"
          label={t('partners.employeesTab')}
          value={fmtNum(employees.length)}
          subtext={`${fmtNum(activeEmployeesCount)} ${t('partners.active')}`}
          icon={Users}
          onClick={() => selectTab('employees')}
        />
      </div>

      <MutationFeedbackBanner status={mutation.status} onDismiss={mutation.reset} />

      {pageError && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{pageError}</span>
          <button type="button" onClick={() => setPageError(null)} className="p-1 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Tabs + Search */}
      <div className="flex flex-col sm:flex-row gap-3 justify-between">
        <div className="inline-flex flex-wrap rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 gap-1">
          {(['customers', 'suppliers', 'employees'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => selectTab(key)}
              className={`px-3.5 min-h-[40px] rounded-md text-xs font-semibold transition-colors ${
                tab === key
                  ? 'bg-[#0284C7] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-sky-50/60 dark:hover:bg-slate-800'
              }`}
            >
              {t(`partners.${key}Tab`)}
            </button>
          ))}
        </div>
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('common.search')}
            className="w-full ps-9 pe-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/30 focus:border-[#0EA5E9]"
          />
        </div>
      </div>

      {workspaceDataLoading ? (
        <TableSkeleton />
      ) : tab === 'customers' ? (
        filteredCustomers.length === 0 ? (
          <EmptyState text={t('common.noData')} />
        ) : (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4 text-start">{t('sales.customerName')}</th>
                  <th className="py-3 px-4 text-start">{t('sales.customerPhone')}</th>
                  <th className="py-3 px-4 text-start">{t('auth.email')}</th>
                  <th className="py-3 px-4 text-start">{t('partners.location')}</th>
                  <th className="py-3 px-4 text-end">{t('partners.creditLimit')}</th>
                  <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {pagedCustomers.map((c) => (
                  <tr key={c.id}>
                    <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                      <div className="flex items-center gap-1.5">
                        <span>{c.name}</span>
                        {pendingRecordIds.has(c.id) && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                            {t('offline.pendingSyncBadge')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{c.phone || '-'}</td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{c.email || '-'}</td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{c.location || '-'}</td>
                    <td className="py-3 px-4 text-end tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {fmtMoney(c.creditLimit)}
                    </td>
                    <td className="py-3 px-4 text-end whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEditCustomer(c)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                        title={t('common.edit')}
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ kind: 'customer', item: c })}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                        title={t('common.delete')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : tab === 'suppliers' ? (
        filteredSuppliers.length === 0 ? (
          <EmptyState text={t('common.noData')} />
        ) : (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4 text-start">{t('purchases.supplierName')}</th>
                  <th className="py-3 px-4 text-start">{t('inventory.category')}</th>
                  <th className="py-3 px-4 text-start">{t('onboarding.country')}</th>
                  <th className="py-3 px-4 text-start">{t('sales.customerPhone')}</th>
                  <th className="py-3 px-4 text-start">{t('partners.verified')}</th>
                  <th className="py-3 px-4 text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {pagedSuppliers.map((s) => (
                  <tr key={s.id}>
                    <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">{s.name}</td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{s.category}</td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{s.country || '-'}</td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{s.phone || '-'}</td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleSupplierVerified(s)}
                        className="disabled:opacity-50"
                      >
                        <StatusBadge tone={s.verified ? 'success' : 'neutral'}>
                          <CheckCircle2 className="w-3 h-3" />
                          {s.verified ? t('partners.verified') : t('common.optional')}
                        </StatusBadge>
                      </button>
                    </td>
                    <td className="py-3 px-4 text-end whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEditSupplier(s)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                        title={t('common.edit')}
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ kind: 'supplier', item: s })}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                        title={t('common.delete')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : filteredEmployees.length === 0 ? (
        <EmptyState text={t('common.noData')} />
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4 text-start">{t('auth.fullName')}</th>
                <th className="py-3 px-4 text-start">{t('partners.jobTitle')}</th>
                <th className="py-3 px-4 text-start">{t('partners.department')}</th>
                <th className="py-3 px-4 text-end">{t('partners.monthlySalary')}</th>
                <th className="py-3 px-4 text-start">{t('common.status')}</th>
                <th className="py-3 px-4 text-end">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {pagedEmployees.map((emp) => (
                <tr key={emp.id}>
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                    {emp.fullName}
                  </td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{emp.jobTitle}</td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{emp.department}</td>
                  <td className="py-3 px-4 text-end tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {fmtMoney(emp.monthlySalary)}
                  </td>
                  <td className="py-3 px-4">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleEmployeeStatus(emp)}
                      className="disabled:opacity-50"
                    >
                      <StatusBadge tone={emp.status === 'active' ? 'success' : 'neutral'}>
                        {t(`partners.${emp.status}`)}
                      </StatusBadge>
                    </button>
                  </td>
                  <td className="py-3 px-4 text-end whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openEditEmployee(emp)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                      title={t('common.edit')}
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ kind: 'employee', item: emp })}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                      title={t('common.delete')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!workspaceDataLoading && totalPartnersPages > 1 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
          <span className="font-mono-tabular">
            {t('common.pageOf', { page: safePartnersPage, total: totalPartnersPages })} · {fmtNum(activeTotalCount)}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePartnersPage <= 1}
              onClick={() => setPartnersPage((p) => Math.max(1, p - 1))}
              className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {t('common.previousPage')}
            </button>
            <button
              type="button"
              disabled={safePartnersPage >= totalPartnersPages}
              onClick={() => setPartnersPage((p) => Math.min(totalPartnersPages, p + 1))}
              className="px-3 min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {t('common.nextPage')}
            </button>
          </div>
        </div>
      )}

      {/* Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
            <div className="h-1 w-full bg-gradient-to-r from-[#0EA5E9] to-sky-400" />
            <div className="p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-display font-bold text-[#101B35] dark:text-slate-100">
                {editingCustomer || editingSupplier || editingEmployee
                  ? t('common.edit')
                  : tab === 'customers'
                    ? t('partners.addCustomer')
                    : tab === 'suppliers'
                      ? t('partners.addSupplier')
                      : t('partners.addEmployee')}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {formError}
              </div>
            )}

            {tab === 'customers' && (
              <form onSubmit={custForm.handleSubmit(handleCustomerSubmit)} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('sales.customerName')}</label>
                  <input
                    type="text"
                    {...custForm.register('name')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {custForm.formState.errors.name && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('sales.customerPhone')}</label>
                    <input
                      type="text"
                      {...custForm.register('phone')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('auth.email')}</label>
                    <input
                      type="email"
                      {...custForm.register('email')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('partners.location')}</label>
                    <input
                      type="text"
                      {...custForm.register('location')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('partners.creditLimit')}</label>
                    <input
                      type="number"
                      step="0.01"
                      {...custForm.register('creditLimit', { valueAsNumber: true })}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {custForm.formState.errors.creditLimit && (
                      <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                    )}
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-sky-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {busy ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            )}

            {tab === 'suppliers' && (
              <form onSubmit={supForm.handleSubmit(handleSupplierSubmit)} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('purchases.supplierName')}</label>
                    <input
                      type="text"
                      {...supForm.register('name')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {supForm.formState.errors.name && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('inventory.category')}</label>
                    <input
                      type="text"
                      {...supForm.register('category')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {supForm.formState.errors.category && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('sales.customerPhone')}</label>
                    <input
                      type="text"
                      {...supForm.register('phone')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('auth.email')}</label>
                    <input
                      type="email"
                      {...supForm.register('email')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('onboarding.country')}</label>
                  <select
                    {...supForm.register('country')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {GLOBAL_COUNTRIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium">
                  <input type="checkbox" {...supForm.register('verified')} />
                  {t('partners.verified')}
                </label>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-sky-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {busy ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            )}

            {tab === 'employees' && (
              <form onSubmit={empForm.handleSubmit(handleEmployeeSubmit)} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium mb-1">{t('auth.fullName')}</label>
                  <input
                    type="text"
                    {...empForm.register('fullName')}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {empForm.formState.errors.fullName && (
                    <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('partners.jobTitle')}</label>
                    <input
                      type="text"
                      {...empForm.register('jobTitle')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {empForm.formState.errors.jobTitle && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('partners.department')}</label>
                    <input
                      type="text"
                      {...empForm.register('department')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {empForm.formState.errors.department && (
                      <p className="text-xs text-red-600 mt-1">{t('common.required')}</p>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('sales.customerPhone')}</label>
                    <input
                      type="text"
                      {...empForm.register('phone')}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('partners.monthlySalary')}</label>
                    <input
                      type="number"
                      step="0.01"
                      {...empForm.register('monthlySalary', { valueAsNumber: true })}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    {empForm.formState.errors.monthlySalary && (
                      <p className="text-xs text-red-600 mt-1">{t('common.errorOccurred')}</p>
                    )}
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-sky-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {busy ? '...' : t('common.save')}
                  </button>
                </div>
              </form>
            )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('common.delete')}
        description={
          deleteTarget
            ? deleteTarget.kind === 'employee'
              ? deleteTarget.item.fullName
              : deleteTarget.item.name
            : ''
        }
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        busy={busy}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
      <Users className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
      <p className="text-sm text-slate-500 dark:text-slate-400">{text}</p>
    </div>
  );
}
