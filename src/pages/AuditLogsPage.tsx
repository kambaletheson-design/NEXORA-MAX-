import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ModuleHeader, StatusBadge } from '../components/ui/ModuleChrome';

const ENTITY_OPTIONS = [
  'business',
  'product',
  'sale',
  'purchase',
  'income',
  'expense',
  'customer',
  'supplier',
  'employee',
  'farm',
  'crop',
  'harvest',
  'vehicle',
  'driver',
  'shipment',
  'listing',
  'order',
  'ai_report',
] as const;

export function AuditLogsPage() {
  const { t } = useTranslation();
  const { auditLogs, fmtDateTime } = useAuth();
  const [search, setSearch] = useState('');
  const [entityFilter, setEntityFilter] = useState('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (entityFilter !== 'all' && log.entityType !== entityFilter) return false;
      if (!q) return true;
      return (
        log.action.toLowerCase().includes(q) ||
        log.details.toLowerCase().includes(q) ||
        log.entityId.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, search, entityFilter]);

  return (
    <div className="space-y-6">
      <ModuleHeader
        module="reports"
        icon={ShieldCheck}
        title={t('settings.auditTitle')}
        subtitle={t('nav.audit')}
        badge={<StatusBadge tone="indigo">{filtered.length}</StatusBadge>}
      />

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('common.search')}
            className="w-full ps-9 pe-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-[#6366F1]/30 focus:border-[#6366F1]"
          />
        </div>
        <select
          value={entityFilter}
          onChange={(e) => setEntityFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium capitalize focus:outline-none focus:ring-2 focus:ring-[#6366F1]/30 focus:border-[#6366F1]"
        >
          <option value="all">{t('common.all')}</option>
          {ENTITY_OPTIONS.map((ent) => (
            <option key={ent} value={ent}>
              {ent.replace('_', ' ')}
            </option>
          ))}
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500">
          {t('common.noData')}
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="text-start py-3 px-4 font-medium">{t('common.date')}</th>
                  <th className="text-start py-3 px-4 font-medium">{t('common.actions')}</th>
                  <th className="text-start py-3 px-4 font-medium">{t('common.status')}</th>
                  <th className="text-start py-3 px-4 font-medium">{t('common.notes')}</th>
                  <th className="text-start py-3 px-4 font-medium">ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filtered.map((log) => (
                  <tr key={log.id} className="hover:bg-indigo-50/30 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap font-mono-tabular">
                      {fmtDateTime(log.createdAt)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <StatusBadge tone="indigo" className="font-mono">
                        <ShieldCheck className="w-3 h-3" />
                        {log.action}
                      </StatusBadge>
                    </td>
                    <td className="py-3 px-4 text-xs capitalize">
                      <StatusBadge tone="neutral">{log.entityType.replace('_', ' ')}</StatusBadge>
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-200">{log.details}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-400">{log.id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
