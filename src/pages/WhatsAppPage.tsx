import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  MessageCircle,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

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
  const [customerName] = useState(searchParams.get('name') || '');
  const [messageType, setMessageType] = useState<'invoice' | 'receipt' | 'order' | 'product' | 'custom'>('invoice');
  const [messageText, setMessageText] = useState('');
  const [consentGranted, setConsentGranted] = useState(false);
  const [sending, setSending] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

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
        // Ignore
      } finally {
        if (active) setLoadingStatus(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [user]);

  if (!user || !activeBusiness) return null;

  const applyTemplateDraft = (kind: typeof messageType) => {
    setMessageType(kind);
    const biz = activeBusiness.name;
    const greet = customerName ? ` ${customerName}` : '';
    if (kind === 'invoice') {
      setMessageText(
        isSw
          ? `Habari${greet}, ankara yako kutoka ${biz} iko tayari. Tafadhali wasiliana nasi kwa maelezo ya malipo.`
          : `Hello${greet}, your invoice from ${biz} is ready. Please reply if you need payment details.`,
      );
    } else if (kind === 'receipt') {
      setMessageText(
        isSw
          ? `Asante${greet}! Tumepokea malipo yako katika ${biz}. Risiti yako imehifadhiwa.`
          : `Thank you${greet}! We have received your payment at ${biz}. Your receipt has been recorded.`,
      );
    } else if (kind === 'order') {
      setMessageText(
        isSw
          ? `Habari${greet}, oda yako kutoka ${biz} imethibitishwa na inaandaliwa.`
          : `Hello${greet}, your order from ${biz} has been confirmed and is being prepared.`,
      );
    } else if (kind === 'product') {
      setMessageText(
        isSw
          ? `Habari${greet}, bidhaa mpya zinapatikana sasa katika ${biz}. Tutumie ujumbe kuagiza.`
          : `Hello${greet}, requested products are now available at ${biz}. Reply to place your order.`,
      );
    }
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
          <span>{isSw ? 'WhatsApp Business Platform' : 'WhatsApp Business Platform'}</span>
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          {isSw
            ? 'Muunganisho rasmi wa Meta WhatsApp Cloud API kwa ankara, risiti, taarifa za oda na mawasiliano ya wateja.'
            : 'Official Meta WhatsApp Cloud API integration for invoices, receipts, order notifications, and customer support.'}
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

      {/* Composer */}
      <form
        onSubmit={(e) => void handleSend(e)}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'invoice', label: isSw ? 'Ankara' : 'Invoice' },
              { id: 'receipt', label: isSw ? 'Risiti' : 'Receipt' },
              { id: 'order', label: isSw ? 'Taarifa ya Oda' : 'Order Update' },
              { id: 'product', label: isSw ? 'Shiriki Bidhaa' : 'Product Share' },
            ] as const
          ).map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => applyTemplateDraft(tpl.id)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                messageType === tpl.id
                  ? 'bg-slate-900 dark:bg-teal-600 text-white border-transparent'
                  : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {tpl.label}
            </button>
          ))}
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium mb-1">
              {isSw ? 'Namba ya WhatsApp ya Mteja (Kimataifa)' : 'Customer WhatsApp Number (International)'}
            </label>
            <input
              required
              value={toPhone}
              onChange={(e) => setToPhone(e.target.value)}
              placeholder="255712345678"
              className="w-full max-w-md px-3 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">
              {isSw ? 'Ujumbe wa Biashara' : 'Business Message'}
            </label>
            <textarea
              required
              rows={4}
              maxLength={1000}
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder={
                isSw
                  ? 'Andika ujumbe wa ankara, risiti, au taarifa ya oda...'
                  : 'Write your invoice, receipt, or order update message...'
              }
              className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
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
              {isSw
                ? 'Tokeni za Meta zinahifadhiwa kwenye seva pekee.'
                : 'Meta access tokens are stored strictly on the server.'}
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
    </div>
  );
}
