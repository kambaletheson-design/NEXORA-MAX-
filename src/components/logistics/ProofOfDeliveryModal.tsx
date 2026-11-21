import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, CheckCircle2, Eraser, PenTool, X } from 'lucide-react';
import type { Shipment } from '../../types/domain';

interface ProofOfDeliveryModalProps {
  shipment: Shipment;
  busy: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    confirmedByName: string;
    location: string;
    notes: string;
    signatureDataUrl?: string;
    photoDataUrl?: string;
    photoConsentGranted: boolean;
  }) => Promise<void>;
}

async function compressImageToDataUrl(file: File, maxDim = 640): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        let quality = 0.72;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > 180000 && quality > 0.25) {
          quality -= 0.15;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(dataUrl);
      };
      img.onerror = () => reject(new Error('Invalid image file'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('Unable to read photo'));
    reader.readAsDataURL(file);
  });
}

export function ProofOfDeliveryModal({
  shipment,
  busy,
  onClose,
  onSubmit,
}: ProofOfDeliveryModalProps) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  const [confirmedByName, setConfirmedByName] = useState(shipment.recipientName || '');
  const [recipientConfirmed, setRecipientConfirmed] = useState(true);
  const [location, setLocation] = useState(shipment.destination);
  const [notes, setNotes] = useState('');
  const [hasSignature, setHasSignature] = useState(false);
  const [photoConsentGranted, setPhotoConsentGranted] = useState(false);
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }, []);

  const getPointerPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = e.currentTarget.width / rect.width;
    const scaleY = e.currentTarget.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    const pt = getPointerPos(e);
    drawingRef.current = true;
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    const pt = getPointerPos(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    setHasSignature(true);
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
  };

  const clearSignature = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setHasSignature(false);
  };

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const compressed = await compressImageToDataUrl(file);
      setPhotoDataUrl(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.errorOccurred'));
    }
    e.target.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!recipientConfirmed) {
      setError(t('logistics.nx.podConfirmRequired'));
      return;
    }
    if (!confirmedByName.trim()) {
      setError(t('common.required'));
      return;
    }
    if (photoDataUrl && !photoConsentGranted) {
      setError(t('logistics.nx.photoConsentRequired'));
      return;
    }

    const signatureDataUrl =
      hasSignature && canvasRef.current
        ? canvasRef.current.toDataURL('image/png')
        : undefined;

    try {
      await onSubmit({
        confirmedByName: confirmedByName.trim(),
        location: location.trim() || shipment.destination,
        notes: notes.trim(),
        signatureDataUrl,
        photoDataUrl: photoConsentGranted ? photoDataUrl : undefined,
        photoConsentGranted,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.errorOccurred'));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl my-auto max-h-[92vh] overflow-y-auto space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-display font-bold flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              <span>{t('logistics.nx.podTitle')}</span>
            </h2>
            <p className="text-xs font-mono text-slate-500 mt-0.5">
              {shipment.trackingCode} · {shipment.origin} → {shipment.destination}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          <label className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={recipientConfirmed}
              onChange={(e) => setRecipientConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-emerald-600"
            />
            <span className="font-medium text-emerald-900 dark:text-emerald-200">
              {t('logistics.nx.podConfirmLabel')}
            </span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">
                {t('logistics.nx.recipientConfirmedBy')}
              </label>
              <input
                type="text"
                required
                value={confirmedByName}
                onChange={(e) => setConfirmedByName(e.target.value)}
                className="w-full px-3 min-h-[40px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {t('logistics.nx.checkpointLocation')}
              </label>
              <input
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full px-3 min-h-[40px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">{t('logistics.nx.podNotes')}</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Intact seal, delivered to warehouse gate..."
              className="w-full px-3 min-h-[40px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          {/* Signature Pad */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium flex items-center gap-1.5">
                <PenTool className="w-3.5 h-3.5 text-slate-500" />
                <span>{t('logistics.nx.signatureLabel')}</span>
              </label>
              <button
                type="button"
                onClick={clearSignature}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
              >
                <Eraser className="w-3 h-3" />
                <span>{t('logistics.nx.clearSignature')}</span>
              </button>
            </div>
            <canvas
              ref={canvasRef}
              width={440}
              height={130}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={handlePointerUp}
              className="w-full h-[120px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white touch-none cursor-crosshair"
            />
          </div>

          {/* Consented Proof Photo */}
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2.5">
            <label className="flex items-start gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={photoConsentGranted}
                onChange={(e) => {
                  setPhotoConsentGranted(e.target.checked);
                  if (!e.target.checked) setPhotoDataUrl(undefined);
                }}
                className="mt-0.5 rounded border-slate-300 text-teal-600"
              />
              <span className="text-slate-700 dark:text-slate-300">
                {t('logistics.nx.photoConsentLabel')}
              </span>
            </label>

            {photoConsentGranted && (
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                  <Camera className="w-3.5 h-3.5" />
                  <span>{t('logistics.nx.attachPhoto')}</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => void handlePhotoChange(e)}
                    className="hidden"
                  />
                </label>
                {photoDataUrl && (
                  <img
                    src={photoDataUrl}
                    alt="POD preview"
                    className="h-12 w-16 object-cover rounded border border-slate-200"
                  />
                )}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold disabled:opacity-50"
            >
              {busy ? '...' : t('logistics.nx.completeDeliveryBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
