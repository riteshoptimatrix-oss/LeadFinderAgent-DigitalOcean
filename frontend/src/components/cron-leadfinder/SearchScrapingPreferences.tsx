'use client';

import { useState, useMemo } from 'react';
import { Country, State, City } from 'country-state-city';
import {
  SlidersHorizontal,
  X,
  MapPin,
  Clock,
  Check,
  Pencil,
  Search,
  TrendingUp,
  Building2,
  RotateCcw,
  Send,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/src/lib/utils';
import SearchableSelect from './SearchableSelect';

export type EasyAdServerSendMode = 'after_scrape_and_ai' | 'custom_time';

export interface CronScrapingConfig {
  countryCode: string;
  stateCode: string;
  city: string;
  keyword: string;
  targetCap?: string;
  dailyLimit: number;
  hour: string;
  minute: string;
  period: 'AM' | 'PM';
  timezone: string;
  selectedAreas?: string[] | null;
  easyAdServerSendMode?: EasyAdServerSendMode;
  easyAdServerHour?: string;
  easyAdServerMinute?: string;
  easyAdServerPeriod?: 'AM' | 'PM';
}

export const DEFAULT_CRON_CONFIG: CronScrapingConfig = {
  countryCode: 'IN',
  stateCode: 'GJ',
  city: 'Ahmedabad',
  keyword: 'IT Company',
  targetCap: 'ALL',
  dailyLimit: 500,
  hour: '12',
  minute: '05',
  period: 'AM',
  timezone: 'Asia/Kolkata (IST)',
  selectedAreas: null,
  easyAdServerSendMode: 'after_scrape_and_ai',
  easyAdServerHour: '09',
  easyAdServerMinute: '00',
  easyAdServerPeriod: 'AM',
};

export const EMPTY_CRON_CONFIG: CronScrapingConfig = {
  countryCode: '',
  stateCode: '',
  city: '',
  keyword: '',
  targetCap: 'ALL',
  dailyLimit: 500,
  hour: '12',
  minute: '05',
  period: 'AM',
  timezone: 'Asia/Kolkata (IST)',
  selectedAreas: null,
  easyAdServerSendMode: 'after_scrape_and_ai',
  easyAdServerHour: '09',
  easyAdServerMinute: '00',
  easyAdServerPeriod: 'AM',
};

const TARGET_CAP_OPTIONS = [
  { value: 'ALL', label: 'All Business Sizes' },
  { value: 'SMALL_MEDIUM_CAP', label: 'Local & Mid-Market' },
  { value: 'SMALL_CAP', label: 'Small & Micro (1–25 Staff)' },
  { value: 'MEDIUM_CAP', label: 'Established Regional Firms' },
  { value: 'LARGE_CAP', label: 'Large Enterprises' },
];

export interface SelectedLocationPayload {
  country: string;
  country_code: string;
  state: string;
  state_code: string;
  city: string;
}

interface SearchScrapingPreferencesProps {
  config: CronScrapingConfig;
  onSaveConfig: (next: CronScrapingConfig) => void;
  onResetConfig?: () => void;
  onCitySelected?: (location: SelectedLocationPayload) => void;
}

const QUICK_NICHES = [
  'Real Estate',
  'IT & Digital Services',
  'Healthcare',
  'Restaurants',
  'Education',
];

const DAILY_LIMIT_OPTIONS = [100, 200, 300, 500, 1000];

const TIME_PRESETS: Array<{ label: string; hour: string; minute: string; period: 'AM' | 'PM' }> = [
  { label: '09:00 AM', hour: '09', minute: '00', period: 'AM' },
  { label: '12:00 PM', hour: '12', minute: '00', period: 'PM' },
  { label: '06:00 PM', hour: '06', minute: '00', period: 'PM' },
  { label: '11:00 PM', hour: '11', minute: '00', period: 'PM' },
];

const TIMEZONES = [
  'Asia/Kolkata (IST)',
  'UTC',
  'America/New_York (EST)',
  'Europe/London (GMT)',
  'Asia/Dubai (GST)',
  'Asia/Singapore (SGT)',
];

const HOURS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

export default function SearchScrapingPreferences({
  config,
  onSaveConfig,
  onResetConfig,
  onCitySelected,
}: SearchScrapingPreferencesProps) {
  const [draft, setDraft] = useState<CronScrapingConfig>(config);
  const [isEditing, setIsEditing] = useState(false);
  const [failedFlagCode, setFailedFlagCode] = useState<string | null>(null);

  const countries = useMemo(() => Country.getAllCountries(), []);
  const states = useMemo(
    () => State.getStatesOfCountry(draft.countryCode),
    [draft.countryCode]
  );
  const cities = useMemo(
    () =>
      draft.countryCode && draft.stateCode
        ? City.getCitiesOfState(draft.countryCode, draft.stateCode)
        : [],
    [draft.countryCode, draft.stateCode]
  );

  const countryOptions = useMemo(
    () =>
      countries.map((c) => ({
        value: c.isoCode,
        label: c.name,
        code: c.isoCode,
        flag: c.flag,
        flagCode: c.isoCode,
      })),
    [countries]
  );

  const stateOptions = useMemo(
    () =>
      states.map((s) => ({
        value: s.isoCode,
        label: s.name,
        code: s.isoCode,
      })),
    [states]
  );

  const cityOptions = useMemo(
    () =>
      cities.map((ct) => ({
        value: ct.name,
        label: ct.name,
      })),
    [cities]
  );

  const selectedCountry = useMemo(
    () => countries.find((c) => c.isoCode === draft.countryCode),
    [countries, draft.countryCode]
  );
  const selectedState = useMemo(
    () => states.find((s) => s.isoCode === draft.stateCode),
    [states, draft.stateCode]
  );

  const savedCountry = useMemo(
    () => countries.find((c) => c.isoCode === config.countryCode),
    [countries, config.countryCode]
  );
  const savedState = useMemo(
    () =>
      State.getStatesOfCountry(config.countryCode).find(
        (s) => s.isoCode === config.stateCode
      ),
    [config.countryCode, config.stateCode]
  );
  const savedTzAbbr = useMemo(() => {
    const match = config.timezone.match(/\(([^)]+)\)/);
    return match ? match[1] : config.timezone;
  }, [config.timezone]);

  const locationPreview = [
    draft.city,
    selectedState?.name,
    selectedCountry?.name,
  ]
    .filter(Boolean)
    .join(', ');

  const handleCountryChange = (countryCode: string) => {
    setDraft((prev) => ({
      ...prev,
      countryCode,
      stateCode: '',
      city: '',
    }));
  };

  const handleStateChange = (stateCode: string) => {
    setDraft((prev) => ({
      ...prev,
      stateCode,
      city: '',
    }));
  };

  const handleCancel = () => {
    setDraft(config);
    setIsEditing(false);
  };

  const handleReset = () => {
    setDraft(EMPTY_CRON_CONFIG);
    if (onResetConfig) {
      onResetConfig();
    } else {
      onSaveConfig(EMPTY_CRON_CONFIG);
    }
    setIsEditing(true);
    toast.success('Configuration cleared.');
  };

  const handleSave = () => {
    if (!draft.countryCode) {
      toast.error('Please select a Country.');
      return;
    }
    if (states.length > 0 && !draft.stateCode) {
      toast.error('Please select a State / Province.');
      return;
    }
    if (cities.length > 0 && !draft.city) {
      toast.error('Please select a City.');
      return;
    }
    if (!draft.keyword.trim()) {
      toast.error('Please enter an Industry Keyword / Niche.');
      return;
    }
    onSaveConfig(draft);
    setIsEditing(false);
    toast.success('Configuration & schedule saved.');
  };

  const inputClass =
    'w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-50 disabled:text-slate-500';

  const dailyLimitOptions = useMemo(
    () =>
      DAILY_LIMIT_OPTIONS.map((limit) => ({
        value: String(limit),
        label: `${limit} leads / day`,
      })),
    []
  );

  const hourOptions = useMemo(
    () =>
      HOURS.map((h) => ({
        value: h,
        label: `${h} hr`,
      })),
    []
  );

  const minuteOptions = useMemo(
    () =>
      MINUTES.map((m) => ({
        value: m,
        label: `${m} min`,
      })),
    []
  );

  const timezoneOptions = useMemo(
    () =>
      TIMEZONES.map((tz) => ({
        value: tz,
        label: tz,
      })),
    []
  );

  return (
    <div className="w-full bg-white border border-slate-200/80 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
      {/* Compact Header */}
      <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 rounded-t-2xl">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shrink-0">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 leading-tight">
              Search &amp; Scraping Preferences
            </h3>
            <p className="text-[11.5px] text-slate-500">
              Target location, niche, daily quota, and schedule.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleReset}
            title="Reset configuration to defaults"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-[11.5px] font-semibold text-slate-600 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>

          {isEditing ? (
            <button
              type="button"
              onClick={handleCancel}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11.5px] font-semibold text-slate-600 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraft(config);
                setIsEditing(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-[11.5px] font-semibold text-slate-700 shadow-2xs transition-colors cursor-pointer"
            >
              <Pencil className="w-3 h-3 text-blue-600" />
              <span>Edit Configuration</span>
            </button>
          )}
        </div>
      </div>

      {/* Saved Summary View vs Edit Form */}
      {!isEditing ? (
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          {/* Card 1: Target Location */}
          <div className="border border-slate-200/80 rounded-xl p-3.5 bg-slate-50/30 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-slate-400 tracking-wider uppercase">
              <MapPin className="w-3.5 h-3.5 text-blue-500" />
              <span>Target Location</span>
            </div>
            <p className="text-sm font-bold text-slate-900 truncate">
              {config.city || savedState?.name || savedCountry?.name || 'Not set'}
            </p>
            <p className="text-[11px] text-slate-500 truncate">
              {[savedState?.name, savedCountry?.name].filter(Boolean).join(', ') || '—'}
            </p>
          </div>

          {/* Card 2: Keyword / Niche */}
          <div className="border border-slate-200/80 rounded-xl p-3.5 bg-slate-50/30 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-slate-400 tracking-wider uppercase">
              <Search className="w-3.5 h-3.5 text-blue-500" />
              <span>Keyword / Niche</span>
            </div>
            <p className="text-sm font-bold text-slate-900 truncate">
              {config.keyword || 'Not set'}
            </p>
            <p className="text-[11px] text-slate-500">Active search query</p>
          </div>

          {/* Card 3: Daily Quota */}
          <div className="border border-slate-200/80 rounded-xl p-3.5 bg-slate-50/30 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-slate-400 tracking-wider uppercase">
              <TrendingUp className="w-3.5 h-3.5 text-blue-500" />
              <span>Daily Quota</span>
            </div>
            <p className="text-sm font-bold text-slate-900">
              {config.dailyLimit} leads / day
            </p>
            <p className="text-[11px] text-slate-500">Minimum 100 unique leads/run</p>
          </div>

          {/* Card 4: Schedule Time */}
          <div className="border border-slate-200/80 rounded-xl p-3.5 bg-slate-50/30 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-slate-400 tracking-wider uppercase">
              <Clock className="w-3.5 h-3.5 text-blue-500" />
              <span>Schedule Time</span>
            </div>
            <p className="text-sm font-bold text-slate-900">
              {config.hour}:{config.minute} {config.period} {savedTzAbbr}
            </p>
            <p className="text-[11px] text-slate-500">Runs daily in background</p>
          </div>

          {/* Card 5: EasyAdServer Sync */}
          <div className="border border-slate-200/80 rounded-xl p-3.5 bg-slate-50/30 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-slate-400 tracking-wider uppercase">
              <Send className="w-3.5 h-3.5 text-blue-500" />
              <span>EasyAdServer Sync</span>
            </div>
            <p className="text-sm font-bold text-slate-900 truncate">
              {(config.easyAdServerSendMode ?? 'after_scrape_and_ai') === 'custom_time'
                ? `${config.easyAdServerHour || '09'}:${config.easyAdServerMinute || '00'} ${config.easyAdServerPeriod || 'AM'} ${savedTzAbbr}`
                : 'Auto (Scrape + AI)'}
            </p>
            <p className="text-[11px] text-slate-500 truncate">
              {(config.easyAdServerSendMode ?? 'after_scrape_and_ai') === 'custom_time'
                ? 'Daily custom send time'
                : 'After scraping & Bulk AI finish'}
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* 4-Column Responsive Grid */}
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* 1. Location */}
        <div className="border border-slate-200/70 rounded-xl p-4 flex flex-col justify-between gap-3 bg-slate-50/30">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 pb-1">
              <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                1
              </span>
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                Location
              </h4>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600">Country</label>
              <SearchableSelect
                options={countryOptions}
                value={draft.countryCode}
                onChange={handleCountryChange}
                placeholder="Select Country..."
                searchPlaceholder="Search Country... (Use ↑↓ arrows & Enter)"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600">
                State / Province
              </label>
              <SearchableSelect
                disabled={!draft.countryCode || states.length === 0}
                options={stateOptions}
                value={draft.stateCode}
                onChange={handleStateChange}
                itemIcon={<Building2 className="w-3.5 h-3.5 text-blue-500/80" />}
                placeholder={
                  !draft.countryCode
                    ? 'Select Country first...'
                    : states.length === 0
                    ? 'No states available'
                    : 'Select State...'
                }
                searchPlaceholder="Search State... (Use ↑↓ arrows & Enter)"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600">City</label>
              <SearchableSelect
                disabled={
                  !draft.countryCode ||
                  !draft.stateCode ||
                  cities.length === 0
                }
                options={cityOptions}
                value={draft.city}
                onChange={(val) => {
                  setDraft((prev) => ({ ...prev, city: val }));
                  if (val && onCitySelected) {
                    onCitySelected({
                      country: selectedCountry?.name || draft.countryCode,
                      country_code: draft.countryCode,
                      state: selectedState?.name || draft.stateCode,
                      state_code: draft.stateCode,
                      city: val,
                    });
                  }
                }}
                itemIcon={<MapPin className="w-3.5 h-3.5 text-blue-500/80" />}
                placeholder={
                  !draft.countryCode
                    ? 'Select Country first...'
                    : !draft.stateCode
                    ? 'Select State first...'
                    : cities.length === 0
                    ? 'No cities available'
                    : 'Select City...'
                }
                searchPlaceholder="Search City... (Use ↑↓ arrows & Enter)"
              />
            </div>
          </div>

          <div className="px-3 py-2 rounded-lg bg-blue-50/70 border border-blue-200/70 flex items-center gap-2 text-[11.5px] font-semibold text-blue-600">
            {selectedCountry?.isoCode && failedFlagCode !== selectedCountry.isoCode ? (
              <img
                src={`https://flagcdn.com/w40/${selectedCountry.isoCode.toLowerCase()}.png`}
                alt={selectedCountry.isoCode}
                onError={() => setFailedFlagCode(selectedCountry.isoCode)}
                className="w-4 h-3 rounded-[2px] object-cover border border-blue-200/80 shrink-0"
              />
            ) : (
              <MapPin className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate">{locationPreview || 'No location selected'}</span>
          </div>
        </div>

        {/* 2. Search & Quota */}
        <div className="border border-slate-200/70 rounded-xl p-4 flex flex-col justify-between gap-3 bg-slate-50/30">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 pb-1">
              <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                2
              </span>
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                What to Search
              </h4>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600">
                Industry Keywords / Niche (comma-separated for multiple)
              </label>
              <input
                type="text"
                value={draft.keyword}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, keyword: e.target.value }))
                }
                placeholder="e.g. IT Company, Digital Marketing"
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Daily Limit (Leads / Day)
                </label>
                <input
                  type="number"
                  min={1}
                  max={50000}
                  value={draft.dailyLimit || ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      dailyLimit: Math.max(1, Number(e.target.value) || 1),
                    }))
                  }
                  placeholder="e.g. 500"
                  className={inputClass}
                />
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {DAILY_LIMIT_OPTIONS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, dailyLimit: preset }))}
                      className={cn(
                        'px-2 py-0.5 rounded-md border text-[10px] font-semibold cursor-pointer transition-colors',
                        draft.dailyLimit === preset
                          ? 'bg-blue-50 border-blue-300 text-blue-700'
                          : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                      )}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Targeting Criteria (Business Size)
                </label>
                <SearchableSelect
                  searchable={false}
                  options={TARGET_CAP_OPTIONS}
                  value={draft.targetCap || 'ALL'}
                  onChange={(val) =>
                    setDraft((prev) => ({ ...prev, targetCap: val }))
                  }
                  itemIcon={<TrendingUp className="w-3.5 h-3.5 text-blue-500/80" />}
                />
              </div>
            </div>

            <div className="space-y-1.5 pt-0.5">
              <span className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Quick Niches
              </span>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_NICHES.map((niche) => {
                  const isSelected = draft.keyword.toLowerCase() === niche.toLowerCase();
                  return (
                    <button
                      key={niche}
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, keyword: niche }))
                      }
                      className={cn(
                        'px-2.5 py-1 rounded-full border text-[11px] font-medium transition-colors cursor-pointer',
                        isSelected
                          ? 'bg-blue-50 border-blue-300 text-blue-700 font-semibold'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                      )}
                    >
                      {niche}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-500">
            Minimum <span className="font-semibold text-slate-700">100 unique leads</span>{' '}
            per scheduled run.
          </p>
        </div>

        {/* 3. Schedule */}
        <div className="border border-slate-200/70 rounded-xl p-4 flex flex-col justify-between gap-3 bg-slate-50/30">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 pb-1">
              <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                3
              </span>
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                Schedule Time
              </h4>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-600">
                Daily Execution Time
              </label>
              <div className="flex items-center gap-1.5">
                <div className="flex-1 min-w-0">
                  <SearchableSelect
                    searchable={false}
                    options={hourOptions}
                    value={draft.hour}
                    onChange={(val) =>
                      setDraft((prev) => ({ ...prev, hour: val }))
                    }
                  />
                </div>
                <span className="text-xs font-bold text-slate-400">:</span>
                <div className="flex-1 min-w-0">
                  <SearchableSelect
                    searchable={false}
                    options={minuteOptions}
                    value={draft.minute}
                    onChange={(val) =>
                      setDraft((prev) => ({ ...prev, minute: val }))
                    }
                  />
                </div>

                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 shrink-0">
                  {(['AM', 'PM'] as const).map((p) => {
                    const active = draft.period === p;
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, period: p }))}
                        className={cn(
                          'px-2.5 py-1.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer',
                          active
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-500 hover:text-slate-800'
                        )}
                      >
                        {p}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Compact Presets */}
              <div className="flex flex-wrap gap-1 pt-0.5">
                {TIME_PRESETS.map((preset) => {
                  const isActive =
                    draft.hour === preset.hour &&
                    draft.minute === preset.minute &&
                    draft.period === preset.period;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          hour: preset.hour,
                          minute: preset.minute,
                          period: preset.period,
                        }))
                      }
                      className={cn(
                        'px-2 py-0.5 rounded-md border text-[10.5px] font-medium transition-colors cursor-pointer',
                        isActive
                          ? 'bg-blue-50 border-blue-300 text-blue-700 font-semibold'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                      )}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600">
                Timezone
              </label>
              <SearchableSelect
                options={timezoneOptions}
                value={draft.timezone}
                onChange={(val) =>
                  setDraft((prev) => ({ ...prev, timezone: val }))
                }
                searchPlaceholder="Search timezone..."
              />
            </div>
          </div>

          <div className="px-3 py-2 rounded-lg bg-slate-100/80 border border-slate-200/70 flex items-center gap-1.5 text-[11.5px] font-medium text-slate-600">
            <Clock className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>
              Runs daily at{' '}
              <strong className="text-slate-800">
                {draft.hour}:{draft.minute} {draft.period}
              </strong>
            </span>
          </div>
        </div>

        {/* 4. EasyAdServer Sync */}
        {(() => {
          const sendMode: EasyAdServerSendMode =
            draft.easyAdServerSendMode ?? 'after_scrape_and_ai';
          const easHour = draft.easyAdServerHour || '09';
          const easMinute = draft.easyAdServerMinute || '00';
          const easPeriod = draft.easyAdServerPeriod || 'AM';

          return (
            <div className="border border-slate-200/70 rounded-xl p-4 flex flex-col justify-between gap-3 bg-slate-50/30">
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 pb-1">
                  <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                    4
                  </span>
                  <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                    EasyAdServer Sync
                  </h4>
                </div>

                <div className="space-y-2">
                  {/* Option 1: Automatic Send after scraping + Bulk AI */}
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        easyAdServerSendMode: 'after_scrape_and_ai',
                      }))
                    }
                    className={cn(
                      'w-full text-left p-2.5 rounded-xl border transition-all cursor-pointer flex items-start gap-2.5',
                      sendMode === 'after_scrape_and_ai'
                        ? 'bg-blue-50/80 border-blue-300 ring-1 ring-blue-500/20'
                        : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/60'
                    )}
                  >
                    <span
                      className={cn(
                        'mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0',
                        sendMode === 'after_scrape_and_ai'
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-300 bg-white'
                      )}
                    >
                      {sendMode === 'after_scrape_and_ai' && (
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                        <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span>Automatic Send</span>
                      </div>
                      <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                        Send automatically after all leads are scraped + Bulk AI analysis
                      </p>
                    </div>
                  </button>

                  {/* Option 2: Custom Time */}
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        easyAdServerSendMode: 'custom_time',
                        easyAdServerHour: prev.easyAdServerHour || '09',
                        easyAdServerMinute: prev.easyAdServerMinute || '00',
                        easyAdServerPeriod: prev.easyAdServerPeriod || 'AM',
                      }))
                    }
                    className={cn(
                      'w-full text-left p-2.5 rounded-xl border transition-all cursor-pointer flex items-start gap-2.5',
                      sendMode === 'custom_time'
                        ? 'bg-blue-50/80 border-blue-300 ring-1 ring-blue-500/20'
                        : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/60'
                    )}
                  >
                    <span
                      className={cn(
                        'mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0',
                        sendMode === 'custom_time'
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-300 bg-white'
                      )}
                    >
                      {sendMode === 'custom_time' && (
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                        <Clock className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span>Custom Time</span>
                      </div>
                      <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                        Choose a daily time to send leads to EasyAdServer
                      </p>
                    </div>
                  </button>
                </div>

                {/* Custom Time Picker */}
                {sendMode === 'custom_time' && (
                  <div className="pt-1 space-y-1.5">
                    <label className="text-[11px] font-semibold text-slate-600">
                      Daily EasyAdServer Send Time
                    </label>
                    <div className="flex items-center gap-1.5">
                      <div className="flex-1 min-w-0">
                        <SearchableSelect
                          searchable={false}
                          options={hourOptions}
                          value={easHour}
                          onChange={(val) =>
                            setDraft((prev) => ({ ...prev, easyAdServerHour: val }))
                          }
                        />
                      </div>
                      <span className="text-xs font-bold text-slate-400">:</span>
                      <div className="flex-1 min-w-0">
                        <SearchableSelect
                          searchable={false}
                          options={minuteOptions}
                          value={easMinute}
                          onChange={(val) =>
                            setDraft((prev) => ({ ...prev, easyAdServerMinute: val }))
                          }
                        />
                      </div>

                      <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 shrink-0">
                        {(['AM', 'PM'] as const).map((p) => {
                          const active = easPeriod === p;
                          return (
                            <button
                              key={p}
                              type="button"
                              onClick={() =>
                                setDraft((prev) => ({ ...prev, easyAdServerPeriod: p }))
                              }
                              className={cn(
                                'px-2.5 py-1.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer',
                                active
                                  ? 'bg-blue-600 text-white'
                                  : 'text-slate-500 hover:text-slate-800'
                              )}
                            >
                              {p}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {TIME_PRESETS.map((preset) => {
                        const isActive =
                          easHour === preset.hour &&
                          easMinute === preset.minute &&
                          easPeriod === preset.period;
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                easyAdServerHour: preset.hour,
                                easyAdServerMinute: preset.minute,
                                easyAdServerPeriod: preset.period,
                              }))
                            }
                            className={cn(
                              'px-2 py-0.5 rounded-md border text-[10.5px] font-medium transition-colors cursor-pointer',
                              isActive
                                ? 'bg-blue-50 border-blue-300 text-blue-700 font-semibold'
                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                            )}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="px-3 py-2 rounded-lg bg-slate-100/80 border border-slate-200/70 flex items-center gap-1.5 text-[11.5px] font-medium text-slate-600">
                <Send className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span className="truncate">
                  {sendMode === 'custom_time' ? (
                    <>
                      Sends daily at{' '}
                      <strong className="text-slate-800">
                        {easHour}:{easMinute} {easPeriod}
                      </strong>
                    </>
                  ) : (
                    'Sends after scraping + Bulk AI'
                  )}
                </span>
              </div>
            </div>
          );
        })()}
          </div>

          {/* Compact Footer */}
          <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/40 flex items-center justify-between gap-2.5 rounded-b-2xl">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700 text-xs font-semibold text-slate-600 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset to Default</span>
            </button>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleCancel}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs transition-all active:scale-[0.98] cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save Configuration</span>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
