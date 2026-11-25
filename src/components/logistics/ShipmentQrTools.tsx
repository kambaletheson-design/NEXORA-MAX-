import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  QrCode,
  ScanLine,
  Search,
  Share2,
  Upload,
  X,
} from 'lucide-react';
import {
  buildPublicTrackingUrl,
  copyTextSafe,
  shareTrackingDetails,
} from '../../lib/trackingShare';
import {
  canTransitionShipmentStatus,
  extractTrackingCodeFromInput,
  getStatusMeta,
  getSuggestedNextStatus,
  isValidTrackingCodeFormat,
  NX_SHIPMENT_STATUS_LIST,
} from '../../../shared/nexoraTrackEngine';
import type { NxShipmentStatus, Shipment, ShipmentEvent } from '../../types/domain';

interface ShipmentQrModalProps {
  shipment: Shipment;
  onClose: () => void;
}

export function ShipmentQrModal({ shipment, onClose }: ShipmentQrModalProps) {
  const { t, i18n } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [sharedFeedback, setSharedFeedback] = useState(false);

  const trackUrl = buildPublicTrackingUrl(shipment.trackingCode);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    void QRCode.toCanvas(canvas, trackUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    });
  }, [trackUrl]);

  const handleCopyLink = async () => {
    const ok = await copyTextSafe(trackUrl);
    if (ok) {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleCopyCode = async () => {
    const ok = await copyTextSafe(shipment.trackingCode);
    if (ok) {
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    }
  };

  const handleShare = async () => {
    const result = await shareTrackingDetails({
      trackingCode: shipment.trackingCode,
      routeLabel: `${shipment.origin} → ${shipment.destination}`,
      language: i18n.language,
    });
    if (result === 'shared' || result === 'copied') {
      setSharedFeedback(true);
      window.setTimeout(() => setSharedFeedback(false), 2200);
    }
  };

  const handleDownloadLabel = async () => {
    try {
      const qrDataUrl = await QRCode.toDataURL(trackUrl, {
        width: 260,
        margin: 2,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      const labelCanvas = document.createElement('canvas');
      labelCanvas.width = 520;
      labelCanvas.height = 680;
      const ctx = labelCanvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, labelCanvas.width, labelCanvas.height);

      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 4;
      ctx.strokeRect(16, 16, 488, 648);

      ctx.fillStyle = '#0f172a';
      ctx.fillRect(16, 16, 488, 72);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 24px sans-serif';
      ctx.fillText('NEXORA TRACK', 36, 60);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 28px monospace';
      ctx.fillText(shipment.trackingCode, 36, 134);

      ctx.fillStyle = '#475569';
      ctx.font = '16px sans-serif';
      ctx.fillText(`${shipment.origin}  →  ${shipment.destination}`.slice(0, 48), 36, 168);
      ctx.fillText(
        `Cargo: ${shipment.cargoDescription.slice(0, 32)} (${shipment.weightKg} kg)`,
        36,
        196,
      );

      const qrImg = new Image();
      qrImg.onload = () => {
        ctx.drawImage(qrImg, 130, 230, 260, 260);
        ctx.fillStyle = '#334155';
        ctx.font = '14px monospace';
        ctx.fillText(trackUrl.slice(0, 56), 36, 535);
        ctx.fillStyle = '#64748b';
        ctx.font = '13px sans-serif';
        ctx.fillText('Scan QR to open real-time NEXORA TRACK status', 36, 565);

        const pngUrl = labelCanvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `${shipment.trackingCode}-label.png`;
        a.click();
      };
      qrImg.src = qrDataUrl;
    } catch {
      // ignore download errors
    }
  };

  const meta = getStatusMeta(shipment.status);
  const statusLabel = i18n.language === 'sw' ? meta.swLabel : meta.enLabel;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-teal-600" />
            <h2 className="text-base font-display font-bold">{t('logistics.nx.qrLabelTitle')}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col items-center text-center space-y-3">
          <div className="bg-white p-3 rounded-lg border border-slate-200">
            <canvas ref={canvasRef} className="block" />
          </div>
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 flex-wrap justify-center">
              <p className="font-mono text-base font-bold text-slate-900 dark:text-slate-100 select-all">
                {shipment.trackingCode}
              </p>
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {copiedCode ? (
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>
                  {copiedCode ? t('logistics.nx.copiedCode') : t('logistics.nx.copyCode')}
                </span>
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              {shipment.origin} → {shipment.destination}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">{statusLabel}</p>
          </div>
        </div>

        <div className="space-y-2">
          <label className="block text-[11px] font-medium text-slate-500">
            {t('logistics.nx.publicTrackingLink')}
          </label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={trackUrl}
              className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
            >
              {copiedLink ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedLink ? t('logistics.nx.copiedCode') : t('logistics.nx.copyLink')}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleShare()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {sharedFeedback ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Share2 className="w-3.5 h-3.5 text-teal-600" />
              )}
              <span>
                {sharedFeedback
                  ? t('logistics.nx.sharedTracking')
                  : t('logistics.nx.shareTracking')}
              </span>
            </button>

            <a
              href={`/track/${encodeURIComponent(shipment.trackingCode)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>{t('logistics.nx.openPublicPage')}</span>
            </a>
          </div>

          <button
            type="button"
            onClick={() => void handleDownloadLabel()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('logistics.nx.downloadLabel')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface ShipmentQrScannerProps {
  shipments: Shipment[];
  shipmentEvents: ShipmentEvent[];
  busy: boolean;
  onCommitScanUpdate: (params: {
    shipment: Shipment;
    nextStatus: NxShipmentStatus;
    location: string;
    description: string;
  }) => Promise<void>;
  onOpenShipmentDetail: (shipment: Shipment) => void;
}

export function ShipmentQrScanner({
  shipments,
  shipmentEvents,
  busy,
  onCommitScanUpdate,
  onOpenShipmentDetail,
}: ShipmentQrScannerProps) {
  const { t, i18n } = useTranslation();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [matchedShipment, setMatchedShipment] = useState<Shipment | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanSuccess, setScanSuccess] = useState<string | null>(null);

  const [nextStatus, setNextStatus] = useState<NxShipmentStatus>('in_transit');
  const [scanLocation, setScanLocation] = useState('');
  const [scanDescription, setScanDescription] = useState('');

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const resolveScannedPayload = useCallback(
    (rawPayload: string) => {
      setScanError(null);
      setScanSuccess(null);
      const code = extractTrackingCodeFromInput(rawPayload);
      if (!code) {
        setScanError(t('logistics.nx.invalidScanCode'));
        setMatchedShipment(null);
        return;
      }

      const found = shipments.find((s) => s.trackingCode.trim().toUpperCase() === code);
      if (!found) {
        setScanError(t('logistics.nx.scanNotOwned', { code }));
        setMatchedShipment(null);
        return;
      }

      setMatchedShipment(found);
      setManualInput(code);
      const suggested = getSuggestedNextStatus(found.status);
      setNextStatus(suggested);
      setScanLocation(found.latestLocation || found.origin);
      setScanDescription(`QR checkpoint verified for ${code}`);
      stopCamera();
    },
    [shipments, stopCamera, t],
  );

  const startCamera = async () => {
    setCameraError(null);
    setScanError(null);
    setScanSuccess(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(t('logistics.nx.cameraUnsupported'));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);

      window.setTimeout(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        void video.play();

        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts: { formats: string[] }) => {
              detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
            };
          }
        ).BarcodeDetector;
        const detector = DetectorCtor
          ? new DetectorCtor({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13'] })
          : null;

        let lastAttemptAt = 0;
        const scanTick = async (ts: number) => {
          if (!streamRef.current || !videoRef.current) return;
          if (ts - lastAttemptAt >= 260 && videoRef.current.readyState >= 2) {
            lastAttemptAt = ts;
            try {
              if (detector) {
                const hits = await detector.detect(videoRef.current);
                const val = hits.find((h) => h.rawValue)?.rawValue;
                if (val) {
                  resolveScannedPayload(val);
                  return;
                }
              }
              const canvas = canvasRef.current;
              if (canvas && videoRef.current.videoWidth > 0) {
                canvas.width = videoRef.current.videoWidth;
                canvas.height = videoRef.current.videoHeight;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (ctx) {
                  ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
                  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                  const decoded = jsQR(imgData.data, imgData.width, imgData.height);
                  if (decoded?.data) {
                    resolveScannedPayload(decoded.data);
                    return;
                  }
                }
              }
            } catch {
              // ignore transient frame decode error
            }
          }
          rafRef.current = requestAnimationFrame((nextTs) => void scanTick(nextTs));
        };

        rafRef.current = requestAnimationFrame((nextTs) => void scanTick(nextTs));
      }, 60);
    } catch (err) {
      setCameraError(
        err instanceof Error ? err.message : t('logistics.nx.cameraPermissionDenied'),
      );
      stopCamera();
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imgData.data, imgData.width, imgData.height);
        if (decoded?.data) {
          resolveScannedPayload(decoded.data);
        } else {
          setScanError(t('logistics.nx.noQrInImage'));
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSubmitUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matchedShipment) return;
    setScanError(null);
    setScanSuccess(null);

    const eventsForShipment = shipmentEvents
      .filter((ev) => ev.shipmentId === matchedShipment.id)
      .sort((a, b) => a.timestampIso.localeCompare(b.timestampIso));
    const lastEv = eventsForShipment[eventsForShipment.length - 1];

    const check = canTransitionShipmentStatus({
      currentStatus: matchedShipment.status,
      nextStatus,
      lastEventStatus: lastEv?.status,
      lastEventLocation: lastEv?.location,
      nextLocation: scanLocation,
    });
    if (!check.allowed) {
      setScanError(check.reason || t('common.errorOccurred'));
      return;
    }

    try {
      await onCommitScanUpdate({
        shipment: matchedShipment,
        nextStatus,
        location: scanLocation.trim() || matchedShipment.origin,
        description: scanDescription.trim() || `${getStatusMeta(nextStatus).enLabel} via QR scan`,
      });
      setScanSuccess(
        t('logistics.nx.scanUpdateSuccess', {
          code: matchedShipment.trackingCode,
        }),
      );
      setMatchedShipment({
        ...matchedShipment,
        status: nextStatus,
        latestLocation: scanLocation.trim() || matchedShipment.latestLocation,
      });
    } catch (err) {
      setScanError(err instanceof Error ? err.message : t('common.errorOccurred'));
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-display font-bold flex items-center gap-2">
              <ScanLine className="w-5 h-5 text-teal-600" />
              <span>{t('logistics.nx.scannerTitle')}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {t('logistics.nx.scannerSubtitle')}
            </p>
          </div>
          {cameraActive ? (
            <button
              type="button"
              onClick={stopCamera}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shrink-0"
            >
              <CameraOff className="w-4 h-4" />
              <span>{t('logistics.nx.stopCamera')}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void startCamera()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shrink-0"
            >
              <Camera className="w-4 h-4" />
              <span>{t('logistics.nx.startCamera')}</span>
            </button>
          )}
        </div>

        {cameraError && (
          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
            {cameraError}
          </div>
        )}

        <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-video flex items-center justify-center border border-slate-800">
          {cameraActive ? (
            <>
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              <div className="pointer-events-none absolute inset-8 border-2 border-teal-400/80 rounded-xl" />
            </>
          ) : (
            <div className="text-center p-6 space-y-2">
              <QrCode className="w-10 h-10 text-slate-500 mx-auto" />
              <p className="text-xs text-slate-400">{t('logistics.nx.cameraIdleHint')}</p>
            </div>
          )}
          <canvas ref={canvasRef} className="hidden" />
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="flex-1 flex items-center gap-2">
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="NXR-2026-8K92PL"
              className="flex-1 px-3 min-h-[42px] text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <button
              type="button"
              onClick={() => resolveScannedPayload(manualInput)}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold"
            >
              <Search className="w-3.5 h-3.5" />
              <span>{t('logistics.nx.lookupBtn')}</span>
            </button>
          </div>

          <label className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
            <Upload className="w-3.5 h-3.5" />
            <span>{t('logistics.nx.uploadQrImage')}</span>
            <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
          </label>
        </div>
      </div>

      {/* Verified Scan Action Card */}
      <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-display font-bold">{t('logistics.nx.scanResultHeading')}</h3>

        {scanError && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
            {scanError}
          </div>
        )}

        {scanSuccess && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
            {scanSuccess}
          </div>
        )}

        {!matchedShipment ? (
          <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
            {t('logistics.nx.scanWaiting')}
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmitUpdate(e)} className="space-y-3">
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                  {matchedShipment.trackingCode}
                </p>
                <p className="text-xs font-medium text-slate-700 dark:text-slate-200 mt-0.5">
                  {matchedShipment.cargoDescription}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {matchedShipment.origin} → {matchedShipment.destination}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenShipmentDetail(matchedShipment)}
                className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline shrink-0"
              >
                {t('logistics.nx.viewTimeline')}
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">
                {t('logistics.nx.nextStatusLabel')}
              </label>
              <select
                value={nextStatus}
                onChange={(e) => setNextStatus(e.target.value as NxShipmentStatus)}
                className="w-full px-3 min-h-[42px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {NX_SHIPMENT_STATUS_LIST.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.stage}. {i18n.language === 'sw' ? st.swLabel : st.enLabel}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">
                {t('logistics.nx.checkpointLocation')}
              </label>
              <input
                type="text"
                required
                value={scanLocation}
                onChange={(e) => setScanLocation(e.target.value)}
                placeholder="e.g., Dodoma Transit Hub"
                className="w-full px-3 min-h-[42px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">
                {t('logistics.nx.eventNotes')}
              </label>
              <input
                type="text"
                required
                value={scanDescription}
                onChange={(e) => setScanDescription(e.target.value)}
                className="w-full px-3 min-h-[42px] text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold disabled:opacity-50"
            >
              {busy ? '...' : t('logistics.nx.commitScanStatus')}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

interface QrCodeLookupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCodeDetected: (trackingCode: string) => void;
  title?: string;
  subtitle?: string;
}

export function QrCodeLookupModal({
  isOpen,
  onClose,
  onCodeDetected,
  title,
  subtitle,
}: QrCodeLookupModalProps) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState('');

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setErrorMsg(null);
      setManualInput('');
    }
    return () => stopCamera();
  }, [isOpen, stopCamera]);

  const handleDecoded = useCallback(
    (rawPayload: string) => {
      const code = extractTrackingCodeFromInput(rawPayload);
      if (!code || !isValidTrackingCodeFormat(code)) {
        setErrorMsg(t('logistics.nx.invalidScanCode'));
        return;
      }
      stopCamera();
      onCodeDetected(code);
      onClose();
    },
    [onClose, onCodeDetected, stopCamera, t],
  );

  const startCamera = async () => {
    setErrorMsg(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg(t('logistics.nx.cameraUnsupported'));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);

      window.setTimeout(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        void video.play();

        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts: { formats: string[] }) => {
              detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
            };
          }
        ).BarcodeDetector;
        const detector = DetectorCtor
          ? new DetectorCtor({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13'] })
          : null;

        let lastAttemptAt = 0;
        const scanTick = async (ts: number) => {
          if (!streamRef.current || !videoRef.current) return;
          if (ts - lastAttemptAt >= 260 && videoRef.current.readyState >= 2) {
            lastAttemptAt = ts;
            try {
              if (detector) {
                const hits = await detector.detect(videoRef.current);
                const val = hits.find((h) => h.rawValue)?.rawValue;
                if (val) {
                  handleDecoded(val);
                  return;
                }
              }
              const canvas = canvasRef.current;
              if (canvas && videoRef.current.videoWidth > 0) {
                canvas.width = videoRef.current.videoWidth;
                canvas.height = videoRef.current.videoHeight;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (ctx) {
                  ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
                  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                  const decoded = jsQR(imgData.data, imgData.width, imgData.height);
                  if (decoded?.data) {
                    handleDecoded(decoded.data);
                    return;
                  }
                }
              }
            } catch {
              // ignore transient frame error
            }
          }
          rafRef.current = requestAnimationFrame((nextTs) => void scanTick(nextTs));
        };

        rafRef.current = requestAnimationFrame((nextTs) => void scanTick(nextTs));
      }, 60);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t('logistics.nx.cameraPermissionDenied'),
      );
      stopCamera();
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imgData.data, imgData.width, imgData.height);
        if (decoded?.data) {
          handleDecoded(decoded.data);
        } else {
          setErrorMsg(t('logistics.nx.noQrInImage'));
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-display font-bold flex items-center gap-2">
              <ScanLine className="w-4.5 h-4.5 text-teal-600" />
              <span>{title || t('trackPublic.scanQrTitle')}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {subtitle || t('trackPublic.scanQrSubtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label={t('common.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        )}

        <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-video flex items-center justify-center border border-slate-800">
          {cameraActive ? (
            <>
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              <div className="pointer-events-none absolute inset-8 border-2 border-teal-400/80 rounded-xl" />
            </>
          ) : (
            <div className="text-center p-6 space-y-2">
              <QrCode className="w-9 h-9 text-slate-500 mx-auto" />
              <p className="text-xs text-slate-400">{t('logistics.nx.cameraIdleHint')}</p>
            </div>
          )}
          <canvas ref={canvasRef} className="hidden" />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {cameraActive ? (
            <button
              type="button"
              onClick={stopCamera}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
            >
              <CameraOff className="w-4 h-4" />
              <span>{t('logistics.nx.stopCamera')}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void startCamera()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold"
            >
              <Camera className="w-4 h-4" />
              <span>{t('logistics.nx.startCamera')}</span>
            </button>
          )}

          <label className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
            <Upload className="w-4 h-4" />
            <span>{t('logistics.nx.uploadQrImage')}</span>
            <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
          </label>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleDecoded(manualInput);
          }}
          className="flex items-center gap-2 pt-1 border-t border-slate-200 dark:border-slate-800"
        >
          <input
            type="text"
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            placeholder="NXR-2026-8K92PL"
            className="flex-1 px-3 min-h-[42px] text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <button
            type="submit"
            className="px-4 min-h-[42px] rounded-lg bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold"
          >
            {t('logistics.nx.lookupBtn')}
          </button>
        </form>
      </div>
    </div>
  );
}

