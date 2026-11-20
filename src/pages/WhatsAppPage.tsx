import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  Eye,
  MessageCircle,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  interpolateWhatsAppTemplate,
  MessageTemplateLibrary,
  type WhatsAppTemplate,
} from '../components/whatsapp/MessageTemplateLibrary';

interface WhatsAppStatus {
  configured: boolean;
  phoneNumberIdConfigured: boolean;
  webhookVerifyTokenConfigured: boolean;
  apiVersion: string;
  mode: 'connected' | 'not_configured';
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
  const [previewTemplate, setPreviewTemplate] = useState<WhatsAppTemplate | null>(null);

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

  if (!user || !activeBusiness) return null;

  const handleUseTemplate = (tpl: WhatsAppTemplate) => {
    const rendered = interpolateWhatsAppTemplate(
      tpl.body,
      activeBusiness.name,
      customerName,
      activeBusiness.currency,
    );
    setMessageText(rendered);
    setPreviewTemplate(tpl);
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

      {/* Main 2-Column Layout: Dedicated MessageTemplateLibrary + Live Composer & Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7">
          <MessageTemplateLibrary
            businessId={activeBusiness.id}
            businessName={activeBusiness.name}
            currency={activeBusiness.currency}
            ownerId={activeBusiness.ownerId}
            actorUid={user.uid}
            customerName={customerName}
            isSw={isSw}
            onUseTemplate={handleUseTemplate}
            onPreviewTemplate={(tpl) => setPreviewTemplate(tpl)}
            onNotify={(b) => setBanner(b)}
          />
        </div>

        <div className="xl:col-span-5 space-y-6">
          <form
            onSubmit={(e) => void handleSend(e)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
          >
            <h2 className="text-sm font-display font-bold flex items-center gap-2">
              <Send className="w-4 h-4 text-emerald-600" />
              <span>{isSw ? 'Tuma Ujumbe wa WhatsApp' : 'Send WhatsApp Message'}</span>
            </h2>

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
                    ? interpolateWhatsAppTemplate(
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
    </div>
  );
}
