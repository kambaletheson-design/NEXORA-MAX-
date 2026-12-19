import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Globe, MapPin, PenLine, Search, X } from 'lucide-react';
import {
  formatStructuredLocationLabel,
  getAvailableCountries,
  getCountryConfig,
  getLocalizedCountryName,
  getMergedAreas,
  getMergedCities,
  getMergedDistricts,
  getMergedRegions,
  searchEastAfricaLocations,
  type CustomLocationOverride,
  type StructuredLocation,
} from '../../../shared/eastAfricaLocations';

interface EastAfricaLocationPickerProps {
  label: string;
  value: StructuredLocation;
  onChange: (next: StructuredLocation, formattedLabel: string) => void;
  overrides?: CustomLocationOverride[];
  onCoordsSuggested?: (lat: number, lng: number) => void;
  required?: boolean;
  idPrefix?: string;
}

export function EastAfricaLocationPicker({
  label,
  value,
  onChange,
  overrides = [],
  onCoordsSuggested,
  required = false,
  idPrefix = 'loc',
}: EastAfricaLocationPickerProps) {
  const { t, i18n } = useTranslation();
  const langBase = (i18n.language || 'en').split('-')[0].toLowerCase() as 'en' | 'sw' | 'fr';
  const [searchQuery, setSearchQuery] = useState('');
  const [manualMode, setManualMode] = useState(Boolean(value.isManualEntry));

  const countries = useMemo(() => getAvailableCountries(overrides), [overrides]);
  const selectedCountry = useMemo(
    () => countries.find((c) => c.code === value.countryCode) || countries[0],
    [countries, value.countryCode],
  );
  const countryCode = selectedCountry?.code || 'TZ';
  const adminLabels = selectedCountry?.adminLabels || getCountryConfig('TZ')!.adminLabels;

  const pickLabel = (entry: { en: string; sw: string; fr: string }) => {
    if (langBase === 'sw') return entry.sw;
    if (langBase === 'fr') return entry.fr;
    return entry.en;
  };

  const regions = useMemo(
    () => getMergedRegions(countryCode, overrides),
    [countryCode, overrides],
  );
  const districts = useMemo(
    () => (value.region ? getMergedDistricts(countryCode, value.region, overrides) : []),
    [countryCode, value.region, overrides],
  );
  const cities = useMemo(
    () => (value.region ? getMergedCities(countryCode, value.region, value.district, overrides) : []),
    [countryCode, value.region, value.district, overrides],
  );
  const areas = useMemo(
    () => (value.region ? getMergedAreas(countryCode, value.region, value.district, overrides) : []),
    [countryCode, value.region, value.district, overrides],
  );

  const searchHits = useMemo(
    () => (searchQuery.trim().length >= 2 ? searchEastAfricaLocations(searchQuery, undefined, overrides, 10) : []),
    [searchQuery, overrides],
  );

  const emit = (patch: Partial<StructuredLocation>, nextLat?: number, nextLng?: number) => {
    const merged: StructuredLocation = {
      ...value,
      countryCode: patch.countryCode ?? countryCode,
      countryName:
        patch.countryName ??
        (patch.countryCode
          ? countries.find((c) => c.code === patch.countryCode)?.name || patch.countryCode
          : selectedCountry?.name || 'Tanzania'),
      region: patch.region ?? value.region,
      district: patch.district !== undefined ? patch.district : value.district,
      city: patch.city !== undefined ? patch.city : value.city,
      ward: patch.ward !== undefined ? patch.ward : value.ward,
      street: patch.street !== undefined ? patch.street : value.street,
      isManualEntry: patch.isManualEntry ?? manualMode,
      lat: nextLat ?? patch.lat ?? value.lat,
      lng: nextLng ?? patch.lng ?? value.lng,
    };
    onChange(merged, formatStructuredLocationLabel(merged));
    if (typeof nextLat === 'number' && typeof nextLng === 'number') {
      onCoordsSuggested?.(nextLat, nextLng);
    }
  };

  const handleSelectCountry = (nextCode: string) => {
    const target = countries.find((c) => c.code === nextCode);
    emit(
      {
        countryCode: nextCode,
        countryName: target?.name || nextCode,
        region: '',
        district: '',
        city: '',
        ward: '',
        street: value.street || '',
        lat: undefined,
        lng: undefined,
      },
    );
  };

  const handleSelectRegion = (regionName: string) => {
    const r = regions.find((item) => item.name === regionName);
    const defaultCity = r?.capital || '';
    emit(
      {
        region: regionName,
        district: '',
        city: defaultCity,
        ward: '',
        lat: r?.lat,
        lng: r?.lng,
      },
      r?.lat,
      r?.lng,
    );
  };

  const handleSelectDistrict = (districtName: string) => {
    const d = districts.find((item) => item.name === districtName);
    emit({
      district: districtName,
      city: d?.cities?.[0] || value.city || '',
      ward: '',
    });
  };

  const handlePickSearchHit = (hit: (typeof searchHits)[number]) => {
    setManualMode(false);
    setSearchQuery('');
    emit(
      {
        countryCode: hit.countryCode,
        countryName: hit.countryName,
        region: hit.region,
        district: hit.district || '',
        city: hit.city || '',
        ward: hit.ward || '',
        isManualEntry: false,
        lat: hit.lat,
        lng: hit.lng,
      },
      hit.lat,
      hit.lng,
    );
  };

  const formattedPreview = formatStructuredLocationLabel(value);

  return (
    <div className="space-y-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-xs text-[#101B35] dark:text-slate-100 flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-[#079B87]" />
          <span>
            {label}
            {required ? ' *' : ''}
          </span>
        </span>
        <button
          type="button"
          onClick={() => {
            const next = !manualMode;
            setManualMode(next);
            emit({ isManualEntry: next });
          }}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
            manualMode
              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#079B87]'
          }`}
        >
          <PenLine className="w-3 h-3" />
          <span>{manualMode ? t('eacLogistics.useStructuredList') : t('eacLogistics.enterManually')}</span>
        </button>
      </div>

      {/* Quick cross-EAC Search */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t('eacLogistics.searchLocationPlaceholder')}
          className="w-full ps-8 pe-8 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label={t('common.close')}
            className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
        {searchHits.length > 0 && (
          <div className="absolute z-20 mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {searchHits.map((hit, idx) => (
              <button
                key={`${hit.countryCode}-${hit.region}-${hit.district || ''}-${hit.ward || ''}-${idx}`}
                type="button"
                onClick={() => handlePickSearchHit(hit)}
                className="w-full px-3 py-2 text-start text-xs hover:bg-teal-50 dark:hover:bg-teal-950/30 flex items-center justify-between gap-2"
              >
                <span className="font-medium text-slate-800 dark:text-slate-100 truncate">{hit.label}</span>
                <span className="font-mono text-[10px] text-slate-400 shrink-0">{hit.countryCode}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Cascading Country -> Region -> District -> City -> Ward -> Street */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
        <div>
          <label htmlFor={`${idPrefix}-country`} className="block font-medium text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1">
            <Globe className="w-3 h-3 text-slate-400" />
            <span>{t('eacLogistics.countryLabel')}</span>
          </label>
          <select
            id={`${idPrefix}-country`}
            value={countryCode}
            onChange={(e) => handleSelectCountry(e.target.value)}
            className="w-full px-2.5 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
          >
            {countries.map((c) => (
              <option key={c.code} value={c.code}>
                {getLocalizedCountryName(c, i18n.language)} ({c.code})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={`${idPrefix}-region`} className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
            {pickLabel(adminLabels.region)} {required ? '*' : ''}
          </label>
          {manualMode || regions.length === 0 ? (
            <input
              id={`${idPrefix}-region`}
              type="text"
              value={value.region}
              onChange={(e) => emit({ region: e.target.value, isManualEntry: true })}
              placeholder={pickLabel(adminLabels.region)}
              className="w-full px-2.5 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            />
          ) : (
            <select
              id={`${idPrefix}-region`}
              value={value.region}
              onChange={(e) => handleSelectRegion(e.target.value)}
              className="w-full px-2.5 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            >
              <option value="">{t('eacLogistics.selectOption')}</option>
              {regions.map((r) => (
                <option key={r.name} value={r.name}>
                  {r.subGroup ? `${r.name} · ${r.subGroup}` : r.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div>
          <label htmlFor={`${idPrefix}-district`} className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
            {pickLabel(adminLabels.district)}
          </label>
          {manualMode || districts.length === 0 ? (
            <input
              id={`${idPrefix}-district`}
              type="text"
              value={value.district || ''}
              onChange={(e) => emit({ district: e.target.value, isManualEntry: manualMode || districts.length === 0 })}
              placeholder={pickLabel(adminLabels.district)}
              className="w-full px-2.5 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            />
          ) : (
            <select
              id={`${idPrefix}-district`}
              value={value.district || ''}
              onChange={(e) => handleSelectDistrict(e.target.value)}
              className="w-full px-2.5 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            >
              <option value="">{t('eacLogistics.selectOption')}</option>
              {districts.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div>
          <label htmlFor={`${idPrefix}-city`} className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
            {pickLabel(adminLabels.city)}
          </label>
          {manualMode || cities.length === 0 ? (
            <input
              id={`${idPrefix}-city`}
              type="text"
              value={value.city || ''}
              onChange={(e) => emit({ city: e.target.value })}
              placeholder={pickLabel(adminLabels.city)}
              className="w-full px-2.5 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            />
          ) : (
            <select
              id={`${idPrefix}-city`}
              value={value.city || ''}
              onChange={(e) => emit({ city: e.target.value })}
              className="w-full px-2.5 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            >
              <option value="">{t('eacLogistics.selectOption')}</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
        </div>

        <div>
          <label htmlFor={`${idPrefix}-ward`} className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
            {pickLabel(adminLabels.ward)}
          </label>
          {manualMode || areas.length === 0 ? (
            <input
              id={`${idPrefix}-ward`}
              type="text"
              value={value.ward || ''}
              onChange={(e) => emit({ ward: e.target.value })}
              placeholder={t('eacLogistics.wardPlaceholder')}
              className="w-full px-2.5 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            />
          ) : (
            <input
              id={`${idPrefix}-ward`}
              list={`${idPrefix}-ward-list`}
              type="text"
              value={value.ward || ''}
              onChange={(e) => emit({ ward: e.target.value })}
              placeholder={t('eacLogistics.wardPlaceholder')}
              className="w-full px-2.5 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            />
          )}
          {!manualMode && areas.length > 0 && (
            <datalist id={`${idPrefix}-ward-list`}>
              {areas.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          )}
        </div>

        <div>
          <label htmlFor={`${idPrefix}-street`} className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
            {t('eacLogistics.streetLabel')}
          </label>
          <input
            id={`${idPrefix}-street`}
            type="text"
            value={value.street || ''}
            onChange={(e) => emit({ street: e.target.value })}
            placeholder={t('eacLogistics.streetPlaceholder')}
            className="w-full px-2.5 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
          />
        </div>
      </div>

      {formattedPreview && (
        <div className="pt-1 text-[11px] text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
          <span className="font-semibold text-[#079B87]">{t('eacLogistics.selectedPreview')}:</span>
          <span className="truncate">{formattedPreview}</span>
          {manualMode && (
            <span className="ms-auto px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[10px] font-medium shrink-0">
              {t('eacLogistics.manualBadge')}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
