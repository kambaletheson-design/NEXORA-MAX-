import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  ScanLine,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { createProduct } from '../services/firestoreService';

interface ExtractedItem {
  id: string;
  name: string;
  quantity: string;
  costPrice: string;
  sellingPrice: string;
  category: string;
  unit: string;
  confidence: 'high' | 'medium' | 'low';
  missingFields: string[];
  selected: boolean;
}

export function StockScannerPage() {
  const { user, activeBusiness, products, language } = useAuth();
  const isSw = language === 'sw';

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [items, setItems] = useState<ExtractedItem[]>([]);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const existingNames = useMemo(
    () => new Set(products.map((p) => p.name.trim().toLowerCase())),
    [products],
  );

  if (!user || !activeBusiness) return null;

  const handleFileSelected = async (file: File | null) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setBanner({
        type: 'err',
        text: isSw ? 'Tumia picha ya JPG, PNG, au WEBP.' : 'Please upload a JPEG, PNG, or WEBP image.',
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      setPreviewUrl(dataUrl);
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      if (!base64) return;

      setScanning(true);
      setBanner(null);
      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/ai/scan-stock', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            imageBase64: base64,
            mimeType: file.type,
            language: isSw ? 'sw' : 'en',
          }),
        });

        const payload = (await res.json().catch(() => null)) as {
          items?: Array<{
            name?: string;
            quantity?: number | null;
            costPrice?: number | null;
            sellingPrice?: number | null;
            category?: string;
            unit?: string;
            confidence?: 'high' | 'medium' | 'low';
            missingFields?: string[];
          }>;
          error?: string;
        } | null;

        if (!res.ok) {
          setBanner({
            type: 'err',
            text: payload?.error || (isSw ? 'Imeshindwa kusoma picha.' : 'Unable to extract items from image.'),
          });
          setItems([]);
          return;
        }

        const parsed: ExtractedItem[] = (payload?.items || []).map((raw, idx) => ({
          id: `scan-${Date.now()}-${idx}`,
          name: String(raw.name || '').trim(),
          quantity: raw.quantity !== null && raw.quantity !== undefined ? String(raw.quantity) : '',
          costPrice: raw.costPrice !== null && raw.costPrice !== undefined ? String(raw.costPrice) : '',
          sellingPrice: raw.sellingPrice !== null && raw.sellingPrice !== undefined ? String(raw.sellingPrice) : '',
          category: String(raw.category || 'General').trim(),
          unit: String(raw.unit || 'pcs').trim(),
          confidence: raw.confidence || 'medium',
          missingFields: Array.isArray(raw.missingFields) ? raw.missingFields : [],
          selected: true,
        }));

        setItems(parsed);
        if (parsed.length === 0) {
          setBanner({
            type: 'err',
            text: isSw
              ? 'Hakuna bidhaa zilizotambuliwa kwenye picha hii. Piga picha yenye mwanga mzuri zaidi.'
              : 'No products were detected in this image. Please try a clearer photo.',
          });
        }
      } catch {
        setBanner({
          type: 'err',
          text: isSw ? 'Hitilafu ya mtandao wakati wa kusoma picha.' : 'Network error while scanning image.',
        });
      } finally {
        setScanning(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const updateRow = (id: string, patch: Partial<ExtractedItem>) => {
    setItems((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const removeRow = (id: string) => {
    setItems((prev) => prev.filter((row) => row.id !== id));
  };

  const handleConfirmAndSave = async () => {
    const selectedRows = items.filter((r) => r.selected && r.name.trim());
    if (selectedRows.length === 0) return;

    setSaving(true);
    setBanner(null);
    let savedCount = 0;
    let skippedDuplicates = 0;

    try {
      for (const row of selectedRows) {
        const cleanName = row.name.trim();
        if (existingNames.has(cleanName.toLowerCase())) {
          skippedDuplicates += 1;
          continue;
        }
        const qty = Math.max(0, Number(row.quantity) || 0);
        const cost = Math.max(0, Number(row.costPrice) || 0);
        const sell = Math.max(0, Number(row.sellingPrice) || cost);
        const sku = `SCN-${cleanName.slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, 'X')}-${Math.floor(1000 + Math.random() * 9000)}`;

        await createProduct({
          businessId: activeBusiness.id,
          ownerId: activeBusiness.ownerId,
          actorUid: user.uid,
          sku,
          name: cleanName,
          category: row.category.trim() || 'General',
          unit: row.unit.trim() || 'pcs',
          costPrice: cost,
          sellingPrice: sell,
          quantity: qty,
          minStockLevel: 5,
        });
        savedCount += 1;
      }

      setItems([]);
      setBanner({
        type: 'ok',
        text: isSw
          ? `Bidhaa ${savedCount} zimehifadhiwa kwenye stoo.${skippedDuplicates > 0 ? ` (${skippedDuplicates} zilirukwa kwa sababu tayari zipo).` : ''}`
          : `${savedCount} verified product(s) saved to Inventory.${skippedDuplicates > 0 ? ` (${skippedDuplicates} duplicate(s) skipped).` : ''}`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save verified products.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
          <ScanLine className="w-6 h-6 text-teal-600" />
          <span>{isSw ? 'AI Smart Stock Scanner' : 'AI Smart Stock Scanner'}</span>
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          {isSw
            ? 'Piga picha au pakia orodha ya bidhaa (iliyoandikwa kwa mkono au kuchapishwa). Hakuna data inayohifadhiwa bila uthibitisho wako.'
            : 'Capture or upload handwritten or printed product lists. Extracted items are never saved until you verify and confirm.'}
        </p>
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

      {/* Capture / Upload Controls */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col sm:flex-row items-center justify-center gap-4">
        <label className="w-full sm:w-auto cursor-pointer inline-flex items-center justify-center gap-2 px-5 min-h-[46px] rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-semibold hover:opacity-90">
          <Camera className="w-4 h-4" />
          <span>{isSw ? 'Piga Picha kwa Kamera' : 'Capture with Camera'}</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="hidden"
            onChange={(e) => void handleFileSelected(e.target.files?.[0] || null)}
          />
        </label>

        <label className="w-full sm:w-auto cursor-pointer inline-flex items-center justify-center gap-2 px-5 min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800">
          <Upload className="w-4 h-4" />
          <span>{isSw ? 'Pakia Picha (JPG / PNG)' : 'Upload Image (JPG / PNG)'}</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => void handleFileSelected(e.target.files?.[0] || null)}
          />
        </label>
      </div>

      {scanning && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 flex items-center justify-center gap-3 text-sm text-slate-600 dark:text-slate-300">
          <Loader2 className="w-5 h-5 animate-spin text-teal-600" />
          <span>{isSw ? 'AI inasoma orodha ya bidhaa...' : 'AI OCR is extracting products from your image...'}</span>
        </div>
      )}

      {/* Side-by-side Verification Screen */}
      {previewUrl && !scanning && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {isSw ? 'Picha Halisi Iliyopakiwa' : 'Original Uploaded Image'}
            </div>
            <img
              src={previewUrl}
              alt="Scanned stock list"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 object-contain max-h-[420px]"
            />
          </div>

          <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-display font-bold">
                  {isSw ? 'Hakiki Bidhaa Kabla ya Kuhifadhi' : 'Verify Extracted Products Before Saving'}
                </h2>
                <p className="text-xs text-slate-500">
                  {isSw
                    ? 'Rekebisha bei, idadi, au kundi kabla ya kuthibitisha.'
                    : 'Review and correct names, quantities, or prices before confirming.'}
                </p>
              </div>
              <button
                type="button"
                disabled={saving || items.filter((i) => i.selected).length === 0}
                onClick={() => void handleConfirmAndSave()}
                className="inline-flex items-center gap-1.5 px-4 min-h-[40px] rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {saving
                    ? isSw
                      ? 'Inahifadhi...'
                      : 'Saving...'
                    : isSw
                      ? 'Thibitisha na Hifadhi Stoo'
                      : 'Confirm & Save to Inventory'}
                </span>
              </button>
            </div>

            {items.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                {isSw ? 'Hakuna bidhaa za kuhakiki kwa sasa.' : 'No extracted items pending verification.'}
              </p>
            ) : (
              <div className="space-y-3">
                {items.map((row) => {
                  const isDup = existingNames.has(row.name.trim().toLowerCase());
                  return (
                    <div
                      key={row.id}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-xs font-semibold">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={(e) => updateRow(row.id, { selected: e.target.checked })}
                          />
                          <span>{row.name || 'Unnamed item'}</span>
                        </label>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                            {row.confidence}
                          </span>
                          {isDup && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              {isSw ? 'Tayari ipo' : 'Duplicate'}
                            </span>
                          )}
                          <button type="button" onClick={() => removeRow(row.id)} className="text-rose-500">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                        <input
                          value={row.name}
                          onChange={(e) => updateRow(row.id, { name: e.target.value })}
                          placeholder="Name"
                          className="col-span-2 sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                        />
                        <input
                          type="number"
                          value={row.quantity}
                          onChange={(e) => updateRow(row.id, { quantity: e.target.value })}
                          placeholder="Qty"
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                        />
                        <input
                          type="number"
                          value={row.costPrice}
                          onChange={(e) => updateRow(row.id, { costPrice: e.target.value })}
                          placeholder="Cost"
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                        />
                        <input
                          type="number"
                          value={row.sellingPrice}
                          onChange={(e) => updateRow(row.id, { sellingPrice: e.target.value })}
                          placeholder="Sell"
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
