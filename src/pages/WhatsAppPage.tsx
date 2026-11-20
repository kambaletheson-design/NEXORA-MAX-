import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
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
  AlertTriangle,
  BookOpen,
  Check,
  CheckCheck,
  CheckCircle2,
  Eye,
  MessageCircle,
  Pencil,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { generateEntityId } from '../lib/format';

interface WhatsAppStatus {
  configured: boolean;
  phoneNumberIdConfigured: boolean;
  webhookVerifyTokenConfigured: boolean;
  apiVersion: string;
  mode: 'connected' | 'not_configured';
}

type TemplateCategory = 'receipt' | 'order_update' | 'outreach' | 'invoice';
type TemplateApprovalStatus = 'pre_approved' | 'draft' | 'pending_meta';

interface WhatsAppTemplate {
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

function buildBuiltInTemplates(businessId: string, ownerId: string, isSw: boolean): WhatsAppTemplate[] {
  return [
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

function interpolatePreview(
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

export function WhatsAppPage() {
  const [searchParams] = useSearchParams();
  const { user, activeBusiness, language } = useAuth();
  const isSw = language === 'sw';

  const [status, setStatus] = useState<WhatsAppStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [toPhone, setToPhone] = useState(searchParams.get('phone') || '');
  const [customerName, setCustomerName] = useState(searchParams.get('name') || '');
  const [messageText, setMessageText] = useState('');
  const [consentGranted, setConsentGranted] = useState(false);
  const [sending, setSending] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Message Template Library state
  const [savedTemplates, setSavedTemplates] = useState<WhatsAppTemplate[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<'all' | TemplateCategory>('all');
  const [previewTemplate, setPreviewTemplate] = useState<WhatsAppTemplate | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<WhatsAppTemplate | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState<TemplateCategory>('receipt');
  const [tplLanguage, setTplLanguage] = useState<'en' | 'sw'>(isSw ? 'sw' : 'en');
  const [tplStatus, setTplStatus] = useState<TemplateApprovalStatus>('pre_approved');
  const [tplBody, setTplBody] = useState('');
  const [savingTemplate, setSavingTemplate] = useState(false);

  // Check WhatsApp Cloud API status
  useEffect(() => {
    if (!user) return;
    let active = true;
    (async () => {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/whatsapp/status', {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const data = (await res.json().catch(() => null)) as WhatsAppStatus | null;
        if (active && res.ok && data) {
          setStatus(data);
        }
      } catch {
        // Ignore network errors
      } finally {
        if (active) setLoadingStatus(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [user]);

  // Subscribe to business-scoped saved WhatsApp templates in Firestore
  useEffect(() => {
    if (!user || !activeBusiness) return;
    const q = query(
      collection(db, 'whatsapp_templates'),
      where('ownerId', '==', activeBusiness.ownerId),
      where('businessId', '==', activeBusiness.id),
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const rows: WhatsAppTemplate[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            businessId: String(data.businessId || activeBusiness.id),
            ownerId: String(data.ownerId || activeBusiness.ownerId),
            createdBy: String(data.createdBy || user.uid),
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
  }, [user, activeBusiness]);

  const allTemplates = useMemo(() => {
    if (!activeBusiness) return [];
    const builtIns = buildBuiltInTemplates(activeBusiness.id, activeBusiness.ownerId, isSw);
    return [...savedTemplates, ...builtIns];
  }, [savedTemplates, activeBusiness, isSw]);

  const filteredTemplates = useMemo(() => {
    if (categoryFilter === 'all') return allTemplates;
    return allTemplates.filter((t) => t.category === categoryFilter);
  }, [allTemplates, categoryFilter]);

  if (!user || !activeBusiness) return null;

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
    setTplCategory('receipt');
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
    setBanner(null);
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
        setBanner({
          type: 'ok',
          text: isSw ? 'Kiolezo kimesasishwa kwenye maktaba.' : 'Template updated in your Message Template Library.',
        });
      } else {
        const id = generateEntityId('watpl');
        await setDoc(doc(db, 'whatsapp_templates', id), {
          id,
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          createdBy: user.uid,
          name: cleanName,
          category: tplCategory,
          language: tplLanguage,
          approvalStatus: tplStatus,
          body: cleanBody,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setBanner({
          type: 'ok',
          text: isSw ? 'Kiolezo kipya kimehifadhiwa kwenye maktaba.' : 'New template saved to your Message Template Library.',
        });
      }
      setEditorOpen(false);
    } catch (err) {
      handleFirestoreError(err, editingTemplate ? OperationType.UPDATE : OperationType.CREATE, 'whatsapp_templates');
      setBanner({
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
      if (previewTemplate?.id === tpl.id) setPreviewTemplate(null);
      setBanner({
        type: 'ok',
        text: isSw ? 'Kiolezo kimefutwa.' : 'Template deleted from library.',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `whatsapp_templates/${tpl.id}`);
      setBanner({
        type: 'err',
        text: isSw ? 'Imeshindwa kufuta kiolezo.' : 'Failed to delete template.',
      });
    }
  };

  const useTemplateInComposer = (tpl: WhatsAppTemplate) => {
    const rendered = interpolatePreview(
      tpl.body,
      activeBusiness.name,
      customerName,
      activeBusiness.currency,
    );
    setMessageText(rendered);
    setBanner({
      type: 'ok',
      text: isSw
        ? `Kiolezo "${tpl.name}" kimewekwa kwenye ujumbe.`
        : `Loaded "${tpl.name}" into the message composer.`,
    });
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consentGranted) {
      setBanner({
        type: 'err',
        text: isSw
          ? 'Thibitisha ridhaa ya mteja kabla ya kutuma ujumbe wa WhatsApp.'
          : 'Confirm explicit customer consent before sending WhatsApp messages.',
      });
      return;
    }

    setSending(true);
    setBanner(null);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          to: toPhone,
          messageText,
          languageCode: isSw ? 'sw' : 'en',
          customerConsentGranted: consentGranted,
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        sent?: boolean;
        messageId?: string;
        error?: string;
      } | null;

      if (!res.ok || !payload?.sent) {
        setBanner({
          type: 'err',
          text: payload?.error || 'WhatsApp Business Cloud API request failed.',
        });
        return;
      }

      setBanner({
        type: 'ok',
        text: isSw
          ? `Ujumbe umetumwa kupitia Meta WhatsApp Cloud API (ID: ${payload.messageId || 'accepted'}).`
          : `Message accepted by Meta WhatsApp Cloud API (ID: ${payload.messageId || 'accepted'}).`,
      });
      setMessageText('');
    } catch {
      setBanner({
        type: 'err',
        text: isSw ? 'Hitilafu ya mtandao wakati wa kutuma ujumbe.' : 'Network error sending WhatsApp message.',
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <MessageCircle className="w-6 h-6 text-emerald-600" />
            <span>WhatsApp Business Platform</span>
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {isSw
              ? 'Muunganisho rasmi wa Meta WhatsApp Cloud API na Maktaba ya Violezo vya Biashara.'
              : 'Official Meta WhatsApp Cloud API integration with a reusable Message Template Library.'}
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateEditor}
          className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[40px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90 shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{isSw ? 'Unda Kiolezo Kipya' : 'New Template'}</span>
        </button>
      </div>

      {/* Honest Server Connection Status */}
      <div
        className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
          status?.configured
            ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200'
            : 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
        }`}
      >
        <div className="flex items-start gap-2.5">
          {status?.configured ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="font-semibold">
              {loadingStatus
                ? isSw
                  ? 'Inakagua muunganisho wa Meta API...'
                  : 'Checking Meta WhatsApp Cloud API status...'
                : status?.configured
                  ? isSw
                    ? 'Meta WhatsApp Cloud API Imeunganishwa (Server-Side)'
                    : 'Meta WhatsApp Cloud API Connected (Server-Side)'
                  : isSw
                    ? 'Meta WhatsApp Cloud API Haijaunganishwa Bado'
                    : 'Meta WhatsApp Cloud API Not Configured Yet'}
            </div>
            <p className="mt-0.5 opacity-90">
              {status?.configured
                ? `Graph API ${status.apiVersion} · Webhook endpoint: /api/whatsapp/webhook`
                : isSw
                  ? 'Weka WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, na WHATSAPP_WEBHOOK_VERIFY_TOKEN kwenye mipangilio ya seva (Vercel / Server Env). Hatutengenezi muunganisho wa uongo.'
                  : 'Configure WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, and WHATSAPP_WEBHOOK_VERIFY_TOKEN in server environment variables. No simulated sending is performed without valid Meta credentials.'}
            </p>
          </div>
        </div>
      </div>

      {banner && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            banner.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="underline">
            {isSw ? 'Funga' : 'Dismiss'}
          </button>
        </div>
      )}

      {/* Main 2-Column Layout: Template Library + Live Composer */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Message Template Library */}
        <section className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-display font-bold flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-teal-600" />
                <span>{isSw ? 'Maktaba ya Violezo vya Ujumbe' : 'Message Template Library'}</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isSw
                  ? 'Unda, hifadhi na hakiki violezo vya risiti, oda na mawasiliano ya wateja.'
                  : 'Create, save, and preview pre-approved business templates for receipts, order updates, and customer outreach.'}
              </p>
            </div>
            <span className="text-[11px] font-medium px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              {filteredTemplates.length} {isSw ? 'violezo' : 'templates'}
            </span>
          </div>

          {/* Category Filter Bar */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: isSw ? 'Vyote' : 'All' },
                { id: 'receipt', label: isSw ? 'Risiti' : 'Receipts' },
                { id: 'order_update', label: isSw ? 'Oda' : 'Order Updates' },
                { id: 'outreach', label: isSw ? 'Mawasiliano' : 'Customer Outreach' },
                { id: 'invoice', label: isSw ? 'Ankara' : 'Invoices' },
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

          {/* Template Cards */}
          <div className="space-y-3">
            {filteredTemplates.map((tpl) => {
              const badge = statusBadge(tpl.approvalStatus);
              return (
                <div
                  key={tpl.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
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
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewTemplate(tpl)}
                        title={isSw ? 'Hakiki' : 'Preview'}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{isSw ? 'Hakiki' : 'Preview'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => useTemplateInComposer(tpl)}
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

        {/* Right: Composer & Live Preview */}
        <div className="xl:col-span-5 space-y-6">
          <form
            onSubmit={(e) => void handleSend(e)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-display font-bold flex items-center gap-2">
                <Send className="w-4 h-4 text-emerald-600" />
                <span>{isSw ? 'Tuma Ujumbe wa WhatsApp' : 'Send WhatsApp Message'}</span>
              </h2>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {isSw ? 'Namba ya WhatsApp (Kimataifa)' : 'WhatsApp Number (International)'}
                  </label>
                  <input
                    required
                    value={toPhone}
                    onChange={(e) => setToPhone(e.target.value)}
                    placeholder="255712345678"
                    className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {isSw ? 'Jina la Mteja (Hiari)' : 'Customer Name (Optional)'}
                  </label>
                  <input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder={isSw ? 'Mf. Amina Hassan' : 'e.g. Amina Hassan'}
                    className="w-full px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">
                  {isSw ? 'Ujumbe wa Biashara' : 'Business Message'}
                </label>
                <textarea
                  required
                  rows={5}
                  maxLength={1000}
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  placeholder={
                    isSw
                      ? 'Chagua kiolezo kutoka maktaba au andika ujumbe wako...'
                      : 'Select a template from the library or write your message...'
                  }
                  className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <div className="text-[11px] text-slate-400 text-end mt-0.5">
                  {messageText.length}/1000
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentGranted}
                  onChange={(e) => setConsentGranted(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  {isSw
                    ? 'Nathibitisha mteja ametoa ridhaa ya kupokea ujumbe wa WhatsApp kutoka biashara hii na hajazuia (opt-out) mawasiliano.'
                    : 'I confirm this customer has opted in to receive WhatsApp business messages and has not requested opt-out.'}
                </span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                <ShieldCheck className="w-4 h-4 text-teal-600" />
                <span>
                  {isSw ? 'Tokeni zinahifadhiwa seva pekee.' : 'Tokens stored server-side only.'}
                </span>
              </div>
              <button
                type="submit"
                disabled={sending || !status?.configured}
                className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sending ? (isSw ? 'Inatuma...' : 'Sending...') : isSw ? 'Tuma WhatsApp' : 'Send via WhatsApp'}</span>
              </button>
            </div>
          </form>

          {/* Live WhatsApp Preview Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-emerald-600" />
                <span>{isSw ? 'Hakiki ya Muonekano wa WhatsApp' : 'WhatsApp Message Preview'}</span>
              </h3>
              {previewTemplate && (
                <button
                  type="button"
                  onClick={() => setPreviewTemplate(null)}
                  className="text-[11px] text-slate-400 hover:text-slate-600"
                >
                  {isSw ? 'Futa Hakiki' : 'Clear'}
                </button>
              )}
            </div>

            <div className="rounded-xl p-4 bg-[#efeae2] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center gap-2 pb-2 border-b border-black/5 dark:border-white/10">
                <div className="w-7 h-7 rounded-full bg-emerald-600 text-white flex items-center justify-center text-xs font-bold">
                  {activeBusiness.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {activeBusiness.name}
                  </div>
                  <div className="text-[10px] text-emerald-700 dark:text-emerald-400">
                    {isSw ? 'Akaunti ya Biashara' : 'Official Business Account'}
                  </div>
                </div>
              </div>

              <div className="ms-auto max-w-[92%] rounded-lg rounded-tr-none bg-[#d9fdd3] dark:bg-emerald-950/80 border border-emerald-200/70 dark:border-emerald-800/70 px-3 py-2 shadow-xs">
                <p className="text-xs text-slate-900 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                  {previewTemplate
                    ? interpolatePreview(
                        previewTemplate.body,
                        activeBusiness.name,
                        customerName,
                        activeBusiness.currency,
                      )
                    : messageText.trim()
                      ? messageText
                      : isSw
                        ? 'Bonyeza "Hakiki" kwenye kiolezo chochote ili kuona jinsi ujumbe utakavyoonekana kwa mteja.'
                        : 'Click "Preview" on any template or type a message to see how it appears to your customer.'}
                </p>
                <div className="flex items-center justify-end gap-1 mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                  <span>12:00</span>
                  <CheckCheck className="w-3.5 h-3.5 text-sky-500" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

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
                    <option value="receipt">{isSw ? 'Risiti' : 'Receipts'}</option>
                    <option value="order_update">{isSw ? 'Taarifa za Oda' : 'Order Updates'}</option>
                    <option value="outreach">{isSw ? 'Mawasiliano' : 'Customer Outreach'}</option>
                    <option value="invoice">{isSw ? 'Ankara' : 'Invoices'}</option>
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
                    {interpolatePreview(tplBody, activeBusiness.name, customerName, activeBusiness.currency)}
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
    </div>
  );
}
