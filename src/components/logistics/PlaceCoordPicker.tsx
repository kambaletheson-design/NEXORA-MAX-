import { useState } from 'react';
import { LocateFixed, MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getFriendlyErrorMessage } from '../../lib/friendlyError';

interface HubPreset {
  label: string;
  lat: number;
  lng: number;
}

const LOGISTICS_HUB_PRESETS: HubPreset[] = [
  { label: 'Dar es Salaam Port Depot, TZ', lat: -6.8235, lng: 39.2869 },
  { label: 'Nairobi ICD / Logistics Hub, KE', lat: -1.3282, lng: 36.8891 },
  { label: 'Mombasa Port Terminal, KE', lat: -4.0435, lng: 39.6682 },
  { label: 'Kampala Freight Hub, UG', lat: 0.3476, lng: 32.5825 },
  { label: 'Kigali Logistics Depot, RW', lat: -1.9441, lng: 30.0619 },
  { label: 'Arusha Transit Hub, TZ', lat: -3.3869, lng: 36.683 },
  { label: 'Mwanza Lake Port, TZ', lat: -2.5164, lng: 32.9175 },
  { label: 'Lusaka Freight Corridor, ZM', lat: -15.3875, lng: 28.3228 },
  { label: 'Johannesburg City Deep ICD, ZA', lat: -26.2248, lng: 28.0816 },
  { label: 'Dubai Jebel Ali Port, AE', lat: 24.9857, lng: 55.0273 },
];

interface CoordinateFieldGroupProps {
  label: string;
  latValue: string;
  lngValue: string;
  latPlaceholder?: string;
  lngPlaceholder?: string;
  onLatChange: (val: string) => void;
  onLngChange: (val: string) => void;
  onPlaceNameSelected?: (name: string) => void;
  allowGpsCapture?: boolean;
  gpsLabel?: string;
}

export function CoordinateFieldGroup({
  label,
  latValue,
  lngValue,
  latPlaceholder = '-6.7924',
  lngPlaceholder = '39.2083',
  onLatChange,
  onLngChange,
  onPlaceNameSelected,
  allowGpsCapture = false,
  gpsLabel = 'Use Current GPS',
}: CoordinateFieldGroupProps) {
  const { t } = useTranslation();
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [selectedPreset, setSelectedPreset] = useState('');

  const handleCaptureGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError(t('logistics.gpsUnavailable'));
      return;
    }
    setGpsError(null);
    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onLatChange(pos.coords.latitude.toFixed(6));
        onLngChange(pos.coords.longitude.toFixed(6));
        setGpsBusy(false);
      },
      (err) => {
        setGpsError(getFriendlyErrorMessage(err));
        setGpsBusy(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const handlePresetChange = (idxStr: string) => {
    setSelectedPreset(idxStr);
    if (!idxStr) return;
    const preset = LOGISTICS_HUB_PRESETS[Number(idxStr)];
    if (!preset) return;
    onLatChange(preset.lat.toFixed(6));
    onLngChange(preset.lng.toFixed(6));
    if (onPlaceNameSelected) {
      onPlaceNameSelected(preset.label);
    }
  };

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-950/50 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{label}</span>
        {allowGpsCapture && (
          <button
            type="button"
            disabled={gpsBusy}
            onClick={handleCaptureGps}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40 disabled:opacity-50"
          >
            <LocateFixed className="w-3 h-3" />
            {gpsBusy ? '...' : gpsLabel}
          </button>
        )}
      </div>

      <div className="relative">
        <MapPin className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <select
          aria-label={label}
          value={selectedPreset}
          onChange={(e) => handlePresetChange(e.target.value)}
          className="w-full ps-8 pe-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200"
        >
          <option value="">{t('logistics.hubPresetSelect')}</option>
          {LOGISTICS_HUB_PRESETS.map((hub, idx) => (
            <option key={hub.label} value={String(idx)}>
              {hub.label}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <input
          type="number"
          step="any"
          min={-90}
          max={90}
          value={latValue}
          onChange={(e) => onLatChange(e.target.value)}
          placeholder={`Lat (${latPlaceholder})`}
          className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
        />
        <input
          type="number"
          step="any"
          min={-180}
          max={180}
          value={lngValue}
          onChange={(e) => onLngChange(e.target.value)}
          placeholder={`Lng (${lngPlaceholder})`}
          className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
        />
      </div>

      {gpsError && <p className="text-[11px] text-amber-600 dark:text-amber-400">{gpsError}</p>}
    </div>
  );
}
