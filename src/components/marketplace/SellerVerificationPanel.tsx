import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  VERIFICATION_MAX_DOCUMENTS,
  validateVerificationDocumentUpload,
} from '../../../shared/marketplaceTrustEngine';
import { useAuth } from '../../contexts/AuthContext';
import {
  fetchMyVerificationRequests,
  submitSellerVerificationRequest,
  submitTrustAppeal,
  uploadVerificationDocument,
} from '../../services/marketplaceTrustService';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';
import type {
  SellerVerificationDocument,
  SellerVerificationRequest,
  VerificationDocumentType,
  VerificationEntityType,
} from '../../types/domain';

const DOC_TYPES: Array<{ value: VerificationDocumentType; label: string }> = [
  { value: 'national_id', label: 'National ID' },
  { value: 'passport', label: 'Passport' },
  { value: 'business_registration', label: 'Business Registration Certificate' },
  { value: 'tax_certificate', label: 'Tax / TIN Certificate' },
  { value: 'trade_license', label: 'Trade License' },
  { value: 'address_proof', label: 'Proof of Address' },
];

export function SellerVerificationPanel() {
  const { t } = useTranslation();
  const { user, activeBusiness } = useAuth();

  const [requests, setRequests] = useState<SellerVerificationRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);

  const [entityType, setEntityType] = useState<VerificationEntityType>('business');
  const [legalName, setLegalName] = useState(activeBusiness?.name || '');
  const [country, setCountry] = useState(activeBusiness?.country || '');
  const [city, setCity] = useState('');
  const [phone, setPhone] = useState(activeBusiness?.phone || '');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [taxId, setTaxId] = useState('');
  const [docType, setDocType] = useState<VerificationDocumentType>('business_registration');
  const [documents, setDocuments] = useState<SellerVerificationDocument[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [appealText, setAppealText] = useState('');
  const [showAppeal, setShowAppeal] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [draftRequestId] = useState(() => `sver_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);

  const load = useCallback(async () => {
    if (!user?.uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const list = await fetchMyVerificationRequests(user.uid);
      setRequests(list);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    void load();
  }, [load]);

  const latest = requests[0] || null;
  const canResubmit = Boolean(latest && (latest.status === 'rejected' || latest.status === 'expired'));

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user?.uid) return;
    if (documents.length >= VERIFICATION_MAX_DOCUMENTS) {
      setErrorMsg(`Maximum ${VERIFICATION_MAX_DOCUMENTS} documents allowed.`);
      return;
    }
    const check = validateVerificationDocumentUpload({
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
    });
    if (!check.valid) {
      setErrorMsg(check.error || 'Unsupported file.');
      return;
    }
    setUploading(true);
    setErrorMsg('');
    try {
      const uploaded = await uploadVerificationDocument({
        uid: user.uid,
        requestId: canResubmit && latest ? latest.id : draftRequestId,
        docType,
        file,
      });
      setDocuments((prev) => [...prev, uploaded]);
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.uid || !activeBusiness?.id) return;
    setSubmitting(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      await submitSellerVerificationRequest({
        requestId: canResubmit && latest ? latest.id : draftRequestId,
        isResubmit: Boolean(canResubmit && latest),
        businessId: activeBusiness.id,
        businessName: activeBusiness.name,
        ownerId: user.uid,
        entityType,
        legalName,
        country,
        city,
        phone,
        registrationNumber: entityType === 'business' ? registrationNumber : undefined,
        taxId: entityType === 'business' ? taxId : undefined,
        documents,
      });
      setSuccessMsg(
        t('trust.verificationSubmittedToast', {
          defaultValue:
            'Verification request submitted securely. An authorized reviewer will examine your documents before issuing a badge.',
        }),
      );
      setShowForm(false);
      await load();
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.uid || !latest) return;
    if (appealText.trim().length < 10) {
      setErrorMsg('Please write at least 10 characters explaining your appeal.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      await submitTrustAppeal({
        verificationRequestId: latest.id,
        appellantUid: user.uid,
        appellantName: activeBusiness?.name || user.displayName || 'Seller',
        reason: appealText.trim(),
      });
      setAppealText('');
      setShowAppeal(false);
      setSuccessMsg(
        t('trust.appealSubmittedToast', {
          defaultValue: 'Your appeal has been queued for human review.',
        }),
      );
    } catch (err) {
      setErrorMsg(getFriendlyErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) return null;

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#079B87]" />
          <h3 className="text-sm font-bold text-[#101B35] dark:text-white">
            {t('trust.verificationSectionTitle', { defaultValue: 'Seller & Business Verification' })}
          </h3>
        </div>
        {activeBusiness && (!latest || canResubmit) && !showForm && (
          <button
            type="button"
            onClick={() => {
              setLegalName(latest?.legalName || activeBusiness.name || '');
              setCountry(latest?.country || activeBusiness.country || '');
              setCity(latest?.city || '');
              setPhone(latest?.phone || activeBusiness.phone || '');
              setShowForm(true);
            }}
            className="min-h-[36px] px-3 rounded-lg bg-[#079B87] hover:bg-[#068271] text-white text-xs font-semibold"
          >
            {canResubmit
              ? t('trust.resubmitBtn', { defaultValue: 'Resubmit Verification' })
              : t('trust.requestVerificationBtn', { defaultValue: 'Request Verification' })}
          </button>
        )}
      </div>

      <div className="p-5 space-y-4">
        {!activeBusiness && (
          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
            {t('trust.setupBusinessFirst', {
              defaultValue: 'Complete your business profile first to request seller verification.',
            })}
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {loading ? (
          <div className="py-4 flex items-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            {t('common.loading', { defaultValue: 'Loading...' })}
          </div>
        ) : latest && !showForm ? (
          <div className="space-y-3">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  {latest.status === 'verified' ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 text-xs font-bold">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {latest.entityType === 'business'
                        ? t('trust.verifiedBusiness', { defaultValue: 'Verified Business' })
                        : t('trust.verifiedIndividual', { defaultValue: 'Verified Seller' })}
                    </span>
                  ) : latest.status === 'pending' ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950 text-sky-800 dark:text-sky-300 text-xs font-bold">
                      <Clock className="w-3.5 h-3.5" />
                      {t('trust.statusPending', { defaultValue: 'Pending Human Review' })}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300 text-xs font-bold">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      {latest.status === 'expired'
                        ? t('trust.verificationExpired', { defaultValue: 'Verification Expired' })
                        : t('trust.statusRejected', { defaultValue: 'Rejected' })}
                    </span>
                  )}
                  <span className="text-xs text-slate-500 capitalize">{latest.entityType}</span>
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  {latest.legalName} · {latest.country}
                  {latest.expiresAtIso && (
                    <span> · Expires {new Date(latest.expiresAtIso).toLocaleDateString()}</span>
                  )}
                </div>
                {latest.reviewNotes && (
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Reviewer notes: {latest.reviewNotes}
                  </p>
                )}
              </div>

              {latest.status === 'rejected' && !showAppeal && (
                <button
                  type="button"
                  onClick={() => setShowAppeal(true)}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-semibold shrink-0"
                >
                  {t('trust.submitAppealBtn', { defaultValue: 'Appeal Decision' })}
                </button>
              )}
            </div>

            {showAppeal && (
              <form onSubmit={(e) => void handleAppeal(e)} className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2.5">
                <textarea
                  required
                  minLength={10}
                  maxLength={1500}
                  rows={3}
                  value={appealText}
                  onChange={(e) => setAppealText(e.target.value)}
                  placeholder="Explain why your verification decision should be reviewed again..."
                  className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAppeal(false)}
                    className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    {t('common.cancel', { defaultValue: 'Cancel' })}
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[36px] px-3 rounded-lg bg-[#101B35] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {t('trust.sendAppealBtn', { defaultValue: 'Send Appeal' })}
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : !showForm ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {t('trust.verificationIntro', {
              defaultValue:
                'Build international buyer confidence by submitting identity or business registration documents for confidential human review. Documents are stored privately and never shared publicly.',
            })}
          </p>
        ) : null}

        {showForm && (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  {t('trust.entityTypeLabel', { defaultValue: 'Account type' })}
                </label>
                <select
                  value={entityType}
                  onChange={(e) => {
                    const next = e.target.value as VerificationEntityType;
                    setEntityType(next);
                    setDocType(next === 'business' ? 'business_registration' : 'national_id');
                  }}
                  className="w-full min-h-[42px] px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="business">Registered Business</option>
                  <option value="individual">Individual Seller</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  {t('trust.legalNameLabel', { defaultValue: 'Full legal name' })}
                </label>
                <input
                  required
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  className="w-full min-h-[42px] px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Country</label>
                <input
                  required
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  placeholder="Tanzania, Kenya, UAE..."
                  className="w-full min-h-[42px] px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">City</label>
                <input
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full min-h-[42px] px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  International phone (+E.164)
                </label>
                <input
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+255712345678"
                  className="w-full min-h-[42px] px-3 text-xs font-mono-tabular rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              {entityType === 'business' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      Registration / License No.
                    </label>
                    <input
                      required
                      value={registrationNumber}
                      onChange={(e) => setRegistrationNumber(e.target.value)}
                      className="w-full min-h-[42px] px-3 text-xs font-mono-tabular rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Tax ID / TIN (optional)</label>
                    <input
                      value={taxId}
                      onChange={(e) => setTaxId(e.target.value)}
                      className="w-full min-h-[42px] px-3 text-xs font-mono-tabular rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </>
              )}
            </div>

            {/* Private Document Upload */}
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2.5">
              <div className="text-xs font-bold text-[#101B35] dark:text-white">
                {t('trust.supportingDocsTitle', {
                  defaultValue: 'Supporting documents (PDF/JPG/PNG/WEBP, max 10 MB each)',
                })}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={docType}
                  onChange={(e) => setDocType(e.target.value as VerificationDocumentType)}
                  className="min-h-[40px] px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 flex-1"
                >
                  {DOC_TYPES.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
                <label className="min-h-[40px] px-4 rounded-lg border border-[#079B87] text-[#079B87] hover:bg-[#079B87]/10 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0">
                  {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>{uploading ? 'Uploading...' : 'Upload file'}</span>
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                    disabled={uploading || documents.length >= VERIFICATION_MAX_DOCUMENTS}
                    onChange={(e) => void handleFileChange(e)}
                    className="sr-only"
                  />
                </label>
              </div>
              {documents.length > 0 && (
                <ul className="space-y-1.5">
                  {documents.map((d, idx) => (
                    <li
                      key={`${d.storagePath}-${idx}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                    >
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <FileText className="w-3.5 h-3.5 text-[#079B87] shrink-0" />
                        <span className="truncate font-medium">{d.fileName}</span>
                        <span className="text-[10px] text-slate-400">({d.type.replace(/_/g, ' ')})</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setDocuments((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[11px] text-slate-500">
                Access is strictly restricted to you and authorized verification reviewers.
              </p>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="min-h-[42px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                {t('common.cancel', { defaultValue: 'Cancel' })}
              </button>
              <button
                type="submit"
                disabled={submitting || uploading}
                className="min-h-[42px] px-5 rounded-lg bg-[#101B35] dark:bg-[#079B87] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t('trust.submitVerificationBtn', { defaultValue: 'Submit for Human Review' })}
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
