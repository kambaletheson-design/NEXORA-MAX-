import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  BookOpen,
  Check,
  Eye,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { generateEntityId } from '../../lib/format';

export type TemplateCategory = 'receipt' | 'order_update' | 'outreach' | 'invoice';
export type TemplateApprovalStatus = 'pre_approved' | 'draft' | 'pending_meta';

export interface WhatsAppTemplate {
  id: string;
  businessId: string;
  ownerId: string;
  createdBy: string;
  name: string;
  category: TemplateCategory;
  language: 'en' | 'sw';
  approvalStatus: TemplateApprovalStatus;
  body: string;
  isBuiltIn?: boolean;
}

const TEMPLATE_VARIABLES = [
  { key: '{{customer_name}}', labelEn: 'Customer Name', labelSw: 'Jina la Mteja' },
  { key: '{{business_name}}', labelEn: 'Business Name', labelSw: 'Jina la Biashara' },
  { key: '{{amount}}', labelEn: 'Amount', labelSw: 'Kiasi' },
  { key: '{{order_ref}}', labelEn: 'Order / Ref #', labelSw: 'Namba ya Oda' },
] as const;

export function interpolateWhatsAppTemplate(
  body: string,
  businessName: string,
  customerName: string,
  currency: string,
): string {
  return body
    .replace(/\{\{customer_name\}\}/g, customerName.trim() || 'Amina Hassan')
    .replace(/\{\{business_name\}\}/g, businessName)
    .replace(/\{\{amount\}\}/g, `${currency} 125,000`)
    .replace(/\{\{order_ref\}\}/g, 'INV-2026-014');
}

function buildBuiltInTemplates(businessId: string, ownerId: string, isSw: boolean): WhatsAppTemplate[] {
  return [
    {
      id: 'builtin-invoice',
      businessId,
      ownerId,
      createdBy: 'system',
      name: isSw ? 'Taarifa ya Ankara' : 'Invoice Ready Notice',
      category: 'invoice',
      language: isSw ? 'sw' : 'en',
      approvalStatus: 'pre_approved',
      body: isSw
        ? 'Habari {{customer_name}}, ankara yako {{order_ref}} ya {{amount}} kutoka {{business_name}} iko tayari. Tafadhali jibu ujumbe huu kwa maelezo ya malipo.'
        : 'Hello {{customer_name}}, your invoice {{order_ref}} for {{amount}} from {{business_name}} is ready. Please reply if you need payment details.',
      isBuiltIn: true,
    },
    {
      id: 'builtin-receipt',
      businessId,
      ownerId,
      createdBy: 'system',
      name: isSw ? 'Uthibitisho wa Risiti' : 'Payment Receipt Confirmation',
      category: 'receipt',
      language: isSw ? 'sw' : 'en',
      approvalStatus: 'pre_approved',
      body: isSw
        ? 'Asante {{customer_name}}! Tumepokea malipo yako ya {{amount}} katika {{business_name}} (Kumb: {{order_ref}}). Risiti yako imehifadhiwa.'
        : 'Thank you {{customer_name}}! We have received your payment of {{amount}} at {{business_name}} (Ref: {{order_ref}}). Your receipt has been recorded.',
      isBuiltIn: true,
    },
    {
      id: 'builtin-order-update',
      businessId,
      ownerId,
      createdBy: 'system',
      name: isSw ? 'Taarifa ya Hali ya Oda' : 'Order Status Update',
      category: 'order_update',
      language: isSw ? 'sw' : 'en',
      approvalStatus: 'pre_approved',
      body: isSw
        ? 'Habari {{customer_name}}, oda yako {{order_ref}} kutoka {{business_name}} imethibitishwa na inaandaliwa kwa usafirishaji.'
        : 'Hello {{customer_name}}, your order {{order_ref}} from {{business_name}} has been confirmed and is being prepared for delivery.',
      isBuiltIn: true,
    },
    {
      id: 'builtin-outreach',
      businessId,
      ownerId,
      createdBy: 'system',
      name: isSw ? 'Mawasiliano & Bidhaa Mpya' : 'Customer Outreach & Restock Alert',
      category: 'outreach',
      language: isSw ? 'sw' : 'en',
      approvalStatus: 'pre_approved',
      body: isSw
        ? 'Habari {{customer_name}}, tunakushukuru kuwa mteja wa {{business_name}}. Bidhaa mpya zinapatikana sasa—tutumie ujumbe kuagiza!'
        : 'Hello {{customer_name}}, thank you for choosing {{business_name}}. New stock has just arrived—reply to this message to place your order!',
      isBuiltIn: true,
    },
  ];
}

interface MessageTemplateLibraryProps {
  businessId: string;
  businessName: string;
  currency: string;
  ownerId: string;
  actorUid: string;
  customerName: string;
  isSw: boolean;
  onUseTemplate: (tpl: WhatsAppTemplate) => void;
  onPreviewTemplate: (tpl: WhatsAppTemplate) => void;
  onNotify: (banner: { type: 'ok' | 'err'; text: string }) => void;
}

export function MessageTemplateLibrary({
  businessId,
  businessName,
  currency,
  ownerId,
  actorUid,
  customerName,
  isSw,
  onUseTemplate,
  onPreviewTemplate,
  onNotify,
}: MessageTemplateLibraryProps) {
  const [savedTemplates, setSavedTemplates] = useState<WhatsAppTemplate[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<'all' | TemplateCategory>('all');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<WhatsAppTemplate | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState<TemplateCategory>('invoice');
  const [tplLanguage, setTplLanguage] = useState<'en' | 'sw'>(isSw ? 'sw' : 'en');
  const [tplStatus, setTplStatus] = useState<TemplateApprovalStatus>('pre_approved');
  const [tplBody, setTplBody] = useState('');
  const [savingTemplate, setSavingTemplate] = useState(false);

  useEffect(() => {
    const q = query(
      collection(db, 'whatsapp_templates'),
      where('ownerId', '==', ownerId),
      where('businessId', '==', businessId),
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const rows: WhatsAppTemplate[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            businessId: String(data.businessId || businessId),
            ownerId: String(data.ownerId || ownerId),
            createdBy: String(data.createdBy || actorUid),
            name: String(data.name || ''),
            category: (data.category as TemplateCategory) || 'outreach',
            language: data.language === 'sw' ? 'sw' : 'en',
            approvalStatus: (data.approvalStatus as TemplateApprovalStatus) || 'pre_approved',
            body: String(data.body || ''),
            isBuiltIn: false,
          };
        });
        setSavedTemplates(rows);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'whatsapp_templates');
      },
    );
    return () => unsubscribe();
  }, [businessId, ownerId, actorUid]);

  const allTemplates = useMemo(() => {
    const builtIns = buildBuiltInTemplates(businessId, ownerId, isSw);
    return [...savedTemplates, ...builtIns];
  }, [savedTemplates, businessId, ownerId, isSw]);

  const filteredTemplates = useMemo(() => {
    if (categoryFilter === 'all') return allTemplates;
    return allTemplates.filter((t) => t.category === categoryFilter);
  }, [allTemplates, categoryFilter]);

  const categoryLabel = (cat: TemplateCategory) => {
    if (cat === 'receipt') return isSw ? 'Risiti' : 'Receipts';
    if (cat === 'order_update') return isSw ? 'Taarifa za Oda' : 'Order Updates';
    if (cat === 'invoice') return isSw ? 'Ankara' : 'Invoices';
    return isSw ? 'Mawasiliano ya Wateja' : 'Customer Outreach';
  };

  const statusBadge = (st: TemplateApprovalStatus) => {
    if (st === 'pre_approved') {
      return {
        label: isSw ? 'Imeidhinishwa' : 'Pre-Approved',
        cls: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
      };
    }
    if (st === 'pending_meta') {
      return {
        label: isSw ? 'Inasubiri Meta' : 'Pending Meta',
        cls: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      };
    }
    return {
      label: isSw ? 'Rasimu' : 'Draft',
      cls: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700',
    };
  };

  const openCreateEditor = () => {
    setEditingTemplate(null);
    setTplName('');
    setTplCategory('invoice');
    setTplLanguage(isSw ? 'sw' : 'en');
    setTplStatus('pre_approved');
    setTplBody('');
    setEditorOpen(true);
  };

  const openEditEditor = (tpl: WhatsAppTemplate) => {
    setEditingTemplate(tpl);
    setTplName(tpl.name);
    setTplCategory(tpl.category);
    setTplLanguage(tpl.language);
    setTplStatus(tpl.approvalStatus);
    setTplBody(tpl.body);
    setEditorOpen(true);
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = tplName.trim().slice(0, 80);
    const cleanBody = tplBody.trim().slice(0, 1000);
    if (!cleanName || !cleanBody) return;

    setSavingTemplate(true);
    try {
      if (editingTemplate && !editingTemplate.isBuiltIn) {
        await updateDoc(doc(db, 'whatsapp_templates', editingTemplate.id), {
          name: cleanName,
          category: tplCategory,
          language: tplLanguage,
          approvalStatus: tplStatus,
          body: cleanBody,
          updatedAt: serverTimestamp(),
        });
        onNotify({
          type: 'ok',
          text: isSw ? 'Kiolezo kimesasishwa kwenye maktaba.' : 'Template updated in your Message Template Library.',
        });
      } else {
        const id = generateEntityId('watpl');
        await setDoc(doc(db, 'whatsapp_templates', id), {
          id,
          businessId,
          ownerId,
          createdBy: actorUid,
          name: cleanName,
          category: tplCategory,
          language: tplLanguage,
          approvalStatus: tplStatus,
          body: cleanBody,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        onNotify({
          type: 'ok',
          text: isSw ? 'Kiolezo kipya kimehifadhiwa kwenye maktaba.' : 'New template saved to Firestore.',
        });
      }
      setEditorOpen(false);
    } catch (err) {
      handleFirestoreError(err, editingTemplate ? OperationType.UPDATE : OperationType.CREATE, 'whatsapp_templates');
      onNotify({
        type: 'err',
        text: isSw ? 'Imeshindwa kuhifadhi kiolezo.' : 'Failed to save template. Please try again.',
      });
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (tpl: WhatsAppTemplate) => {
    if (tpl.isBuiltIn) return;
    try {
      await deleteDoc(doc(db, 'whatsapp_templates', tpl.id));
      onNotify({
        type: 'ok',
        text: isSw ? 'Kiolezo kimefutwa.' : 'Template deleted from library.',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `whatsapp_templates/${tpl.id}`);
      onNotify({
        type: 'err',
        text: isSw ? 'Imeshindwa kufuta kiolezo.' : 'Failed to delete template.',
      });
    }
  };

  return (
    <>
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-display font-bold flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-teal-600" />
              <span>{isSw ? 'Maktaba ya Violezo vya Ujumbe' : 'Message Template Library'}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isSw
                ? 'Unda, hifadhi na hakiki violezo vya ankara, risiti, oda na mawasiliano ya wateja.'
                : 'Create, save, and preview pre-approved business templates for invoices, receipts, order updates, and outreach.'}
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateEditor}
            className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isSw ? 'Kiolezo Kipya' : 'New Template'}</span>
          </button>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: isSw ? 'Vyote' : 'All' },
              { id: 'invoice', label: isSw ? 'Ankara' : 'Invoices' },
              { id: 'receipt', label: isSw ? 'Risiti' : 'Receipts' },
              { id: 'order_update', label: isSw ? 'Oda' : 'Order Updates' },
              { id: 'outreach', label: isSw ? 'Mawasiliano' : 'Customer Outreach' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                categoryFilter === tab.id
                  ? 'bg-slate-900 dark:bg-teal-600 text-white border-transparent'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Template List */}
        <div className="space-y-3">
          {filteredTemplates.map((tpl) => {
            const badge = statusBadge(tpl.approvalStatus);
            return (
              <div
                key={tpl.id}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {tpl.name}
                    </span>
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${badge.cls}`}>
                      {badge.label}
                    </span>
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {categoryLabel(tpl.category)} · {tpl.language.toUpperCase()}
                    </span>
                    {tpl.isBuiltIn && (
                      <span className="text-[10px] font-medium text-teal-700 dark:text-teal-400">
                        {isSw ? 'Kiolezo Msingi' : 'Starter'}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPreviewTemplate(tpl)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{isSw ? 'Hakiki' : 'Preview'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onUseTemplate(tpl)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{isSw ? 'Tumia' : 'Use'}</span>
                    </button>
                    {!tpl.isBuiltIn && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditEditor(tpl)}
                          aria-label={isSw ? 'Hariri' : 'Edit'}
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteTemplate(tpl)}
                          aria-label={isSw ? 'Futa' : 'Delete'}
                          className="p-1.5 rounded-md border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {tpl.body}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Create / Edit Template Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveTemplate(e)}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-display font-bold flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-teal-600" />
                <span>
                  {editingTemplate
                    ? isSw
                      ? 'Hariri Kiolezo'
                      : 'Edit Message Template'
                    : isSw
                      ? 'Unda Kiolezo Kipya'
                      : 'Create Message Template'}
                </span>
              </h2>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">
                  {isSw ? 'Jina la Kiolezo' : 'Template Name'}
                </label>
                <input
                  required
                  maxLength={80}
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder={isSw ? 'Mf. Risiti ya Malipo ya M-Pesa' : 'e.g. M-Pesa Payment Receipt'}
                  className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {isSw ? 'Kategoria' : 'Category'}
                  </label>
                  <select
                    value={tplCategory}
                    onChange={(e) => setTplCategory(e.target.value as TemplateCategory)}
                    className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="invoice">{isSw ? 'Ankara' : 'Invoices'}</option>
                    <option value="receipt">{isSw ? 'Risiti' : 'Receipts'}</option>
                    <option value="order_update">{isSw ? 'Taarifa za Oda' : 'Order Updates'}</option>
                    <option value="outreach">{isSw ? 'Mawasiliano' : 'Customer Outreach'}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">
                    {isSw ? 'Lugha' : 'Language'}
                  </label>
                  <select
                    value={tplLanguage}
                    onChange={(e) => setTplLanguage(e.target.value as 'en' | 'sw')}
                    className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="en">English</option>
                    <option value="sw">Kiswahili</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">
                    {isSw ? 'Hali ya Uidhinishaji' : 'Approval Status'}
                  </label>
                  <select
                    value={tplStatus}
                    onChange={(e) => setTplStatus(e.target.value as TemplateApprovalStatus)}
                    className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="pre_approved">{isSw ? 'Imeidhinishwa' : 'Pre-Approved'}</option>
                    <option value="pending_meta">{isSw ? 'Inasubiri Meta' : 'Pending Meta'}</option>
                    <option value="draft">{isSw ? 'Rasimu' : 'Draft'}</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                  <label className="text-xs font-medium">
                    {isSw ? 'Maudhui ya Kiolezo' : 'Template Body'}
                  </label>
                  <span className="text-[10px] text-slate-400">
                    {isSw ? 'Bonyeza kuingiza kibadala:' : 'Click to insert variable:'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {TEMPLATE_VARIABLES.map((v) => (
                    <button
                      key={v.key}
                      type="button"
                      onClick={() => setTplBody((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${v.key}`)}
                      className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-mono text-teal-700 dark:text-teal-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                    >
                      {v.key}
                    </button>
                  ))}
                </div>
                <textarea
                  required
                  rows={4}
                  maxLength={1000}
                  value={tplBody}
                  onChange={(e) => setTplBody(e.target.value)}
                  placeholder={
                    isSw
                      ? 'Habari {{customer_name}}, asante kwa kununua katika {{business_name}}...'
                      : 'Hello {{customer_name}}, thank you for your purchase at {{business_name}}...'
                  }
                  className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>

              {tplBody.trim() && (
                <div className="p-3 rounded-lg bg-[#d9fdd3]/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                    {isSw ? 'Hakiki ya Papo Hapo' : 'Live Sample Preview'}
                  </div>
                  <p className="text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                    {interpolateWhatsAppTemplate(tplBody, businessName, customerName, currency)}
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="px-4 min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {isSw ? 'Ghairi' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={savingTemplate}
                className="px-4 min-h-[38px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50"
              >
                {savingTemplate
                  ? isSw
                    ? 'Inahifadhi...'
                    : 'Saving...'
                  : editingTemplate
                    ? isSw
                      ? 'Sasisha Kiolezo'
                      : 'Update Template'
                    : isSw
                      ? 'Hifadhi Kiolezo'
                      : 'Save Template'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
