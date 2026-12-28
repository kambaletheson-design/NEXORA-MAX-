import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Calendar, Edit3, Plus, Stethoscope, Trash2, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  computeLivestockAlerts,
  LIVESTOCK_HEALTH_STATUSES,
  LIVESTOCK_SPECIES,
  type LivestockHealthStatus,
  type LivestockRecord,
  type LivestockSpecies,
} from '../../../shared/agriLivestockEngine';
import {
  createLivestockRecord,
  deleteLivestockRecord,
  subscribeLivestockRecords,
  updateLivestockRecord,
} from '../../services/livestockService';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { StatusBadge } from '../ui/ModuleChrome';

interface FormState {
  name: string;
  species: LivestockSpecies;
  breed: string;
  tagOrBatch: string;
  count: string;
  healthStatus: LivestockHealthStatus;
  feedingPlan: string;
  breedingNotes: string;
  vaccinationDueDate: string;
  nextVetVisitDate: string;
}

const EMPTY_FORM: FormState = {
  name: '',
  species: 'cattle',
  breed: '',
  tagOrBatch: '',
  count: '1',
  healthStatus: 'healthy',
  feedingPlan: '',
  breedingNotes: '',
  vaccinationDueDate: '',
  nextVetVisitDate: '',
};

export function LivestockPanel() {
  const { t } = useTranslation();
  const { user, activeBusiness, todayBizDate, fmtDate } = useAuth();
  const [records, setRecords] = useState<LivestockRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<LivestockRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LivestockRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);

  useEffect(() => {
    if (!activeBusiness) return;
    setLoading(true);
    return subscribeLivestockRecords(
      activeBusiness.id,
      (rows) => {
        setRecords(rows);
        setLoading(false);
      },
      (err) => {
        setError(getFriendlyErrorMessage(err));
        setLoading(false);
      },
    );
  }, [activeBusiness]);

  const alerts = useMemo(
    () => computeLivestockAlerts(records, todayBizDate),
    [records, todayBizDate],
  );
  const totalHeadCount = useMemo(
    () => records.reduce((sum, r) => sum + (Number(r.count) || 0), 0),
    [records],
  );

  if (!activeBusiness || !user) return null;

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (rec: LivestockRecord) => {
    setEditing(rec);
    setForm({
      name: rec.name,
      species: rec.species,
      breed: rec.breed || '',
      tagOrBatch: rec.tagOrBatch || '',
      count: String(rec.count),
      healthStatus: rec.healthStatus,
      feedingPlan: rec.feedingPlan || '',
      breedingNotes: rec.breedingNotes || '',
      vaccinationDueDate: rec.vaccinationDueDate || '',
      nextVetVisitDate: rec.nextVetVisitDate || '',
    });
    setError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const payload = {
        name: form.name.trim(),
        species: form.species,
        breed: form.breed.trim(),
        tagOrBatch: form.tagOrBatch.trim(),
        count: Math.max(0, Math.round(Number(form.count) || 0)),
        healthStatus: form.healthStatus,
        feedingPlan: form.feedingPlan.trim(),
        breedingNotes: form.breedingNotes.trim(),
        vaccinationDueDate: form.vaccinationDueDate,
        nextVetVisitDate: form.nextVetVisitDate,
      };
      if (editing) {
        await updateLivestockRecord(editing, payload, user.uid);
      } else {
        await createLivestockRecord({
          ...payload,
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
        });
      }
      setModalOpen(false);
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteLivestockRecord(deleteTarget, user.uid);
      setDeleteTarget(null);
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t('livestock.title', { defaultValue: 'Livestock & Animal Farming' })}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t('livestock.subtitle', {
              defaultValue: 'Track herds, feeding plans, breeding notes, vaccinations, and veterinary reminders.',
            })}
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
        >
          <Plus className="w-4 h-4" />
          {t('livestock.addRecord', { defaultValue: 'Add livestock' })}
        </button>
      </div>

      {/* Veterinary disclaimer */}
      <div className="rounded-xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/70 dark:bg-sky-950/20 px-3.5 py-2.5 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2">
        <Stethoscope className="w-4 h-4 shrink-0 mt-0.5 text-sky-600 dark:text-sky-400" />
        <span>
          {t('livestock.vetDisclaimer', {
            defaultValue: 'For serious or uncertain animal health signs, always consult a qualified veterinarian before administering medication.',
          })}
        </span>
      </div>

      {/* Alerts summary */}
      {alerts.length > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 p-3 space-y-1.5">
          <div className="text-xs font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            {t('livestock.remindersTitle', { defaultValue: 'Vaccination & vet reminders' })} ({alerts.length})
          </div>
          <div className="space-y-1">
            {alerts.slice(0, 6).map((a, idx) => (
              <div key={`${a.recordId}-${a.kind}-${idx}`} className="text-xs text-amber-800 dark:text-amber-300 flex flex-wrap items-center gap-2">
                <span className="font-semibold">{a.name}</span>
                <span>·</span>
                <span>{a.kind.replace(/_/g, ' ')}</span>
                {a.dateIso && (
                  <>
                    <span>·</span>
                    <span className="font-mono-tabular">{fmtDate(a.dateIso)}</span>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="text-xs text-slate-600 dark:text-slate-400">
        {t('livestock.totalAnimals', { defaultValue: 'Total animals recorded' })}:{' '}
        <span className="font-semibold font-mono-tabular text-slate-900 dark:text-white">{totalHeadCount}</span>
      </div>

      {loading ? (
        <div className="text-xs text-slate-500 py-8 text-center">{t('common.loading')}</div>
      ) : records.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500">
          {t('livestock.empty', { defaultValue: 'No livestock records yet. Add cattle, goats, poultry, or other animals to track care and vaccinations.' })}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {records.map((rec) => (
            <div
              key={rec.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {rec.name}
                  </div>
                  <div className="text-xs text-slate-500 capitalize">
                    {rec.species}
                    {rec.breed ? ` · ${rec.breed}` : ''}
                    {rec.tagOrBatch ? ` · #${rec.tagOrBatch}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <StatusBadge
                    tone={
                      rec.healthStatus === 'healthy'
                        ? 'success'
                        : rec.healthStatus === 'vet_required'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {rec.healthStatus.replace(/_/g, ' ')}
                  </StatusBadge>
                  <button
                    type="button"
                    onClick={() => openEdit(rec)}
                    className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                    aria-label={t('common.edit')}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(rec)}
                    className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 text-red-500"
                    aria-label={t('common.delete')}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                <span>
                  {t('livestock.count', { defaultValue: 'Count' })}:{' '}
                  <strong className="font-mono-tabular">{rec.count}</strong>
                </span>
                {rec.vaccinationDueDate && (
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-amber-600" />
                    {t('livestock.nextVacc', { defaultValue: 'Next vaccine' })}: {fmtDate(rec.vaccinationDueDate)}
                  </span>
                )}
                {rec.nextVetVisitDate && (
                  <span className="inline-flex items-center gap-1">
                    <Stethoscope className="w-3 h-3 text-sky-600" />
                    {t('livestock.vetAppt', { defaultValue: 'Vet' })}: {fmtDate(rec.nextVetVisitDate)}
                  </span>
                )}
              </div>
              {rec.feedingPlan && (
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  <strong>{t('livestock.feedingPlan', { defaultValue: 'Feeding' })}:</strong> {rec.feedingPlan}
                </p>
              )}
              {rec.breedingNotes && (
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  <strong>{t('livestock.breedingNotes', { defaultValue: 'Breeding' })}:</strong> {rec.breedingNotes}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {editing
                  ? t('livestock.editRecord', { defaultValue: 'Edit livestock record' })
                  : t('livestock.addRecord', { defaultValue: 'Add livestock' })}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium mb-1">{t('livestock.name', { defaultValue: 'Herd / Animal name' })}</label>
                  <input required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('livestock.species', { defaultValue: 'Species' })}</label>
                  <select value={form.species} onChange={(e) => setForm((f) => ({ ...f, species: e.target.value as LivestockSpecies }))} className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm capitalize">
                    {LIVESTOCK_SPECIES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('livestock.count', { defaultValue: 'Count' })}</label>
                  <input type="number" min={0} value={form.count} onChange={(e) => setForm((f) => ({ ...f, count: e.target.value }))} className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('livestock.breed', { defaultValue: 'Breed' })}</label>
                  <input value={form.breed} onChange={(e) => setForm((f) => ({ ...f, breed: e.target.value }))} className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('livestock.healthStatus', { defaultValue: 'Health status' })}</label>
                  <select value={form.healthStatus} onChange={(e) => setForm((f) => ({ ...f, healthStatus: e.target.value as LivestockHealthStatus }))} className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm capitalize">
                    {LIVESTOCK_HEALTH_STATUSES.map((st) => (
                      <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('livestock.nextVacc', { defaultValue: 'Next vaccination date' })}</label>
                  <input type="date" value={form.vaccinationDueDate} onChange={(e) => setForm((f) => ({ ...f, vaccinationDueDate: e.target.value }))} className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">{t('livestock.vetAppt', { defaultValue: 'Vet appointment date' })}</label>
                  <input type="date" value={form.nextVetVisitDate} onChange={(e) => setForm((f) => ({ ...f, nextVetVisitDate: e.target.value }))} className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium mb-1">{t('livestock.feedingPlan', { defaultValue: 'Feeding plan' })}</label>
                  <textarea rows={2} value={form.feedingPlan} onChange={(e) => setForm((f) => ({ ...f, feedingPlan: e.target.value }))} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium mb-1">{t('livestock.breedingNotes', { defaultValue: 'Breeding notes' })}</label>
                  <textarea rows={2} value={form.breedingNotes} onChange={(e) => setForm((f) => ({ ...f, breedingNotes: e.target.value }))} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium">
                  {t('common.cancel')}
                </button>
                <button type="submit" disabled={busy} className="px-4 min-h-[42px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50">
                  {t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('common.delete')}
        description={deleteTarget?.name || ''}
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
