'use client';

import { useState, useEffect, useMemo, useRef, Suspense, useId, memo } from 'react';
import { useForm, Controller, useWatch, type Control } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { useCredits } from '@/src/hooks/useCredits';
import { useCreditPricing } from '@/src/hooks/useCreditPricing';
import CreditCostPreview from '@/src/components/credits/CreditCostPreview';
import {
  Loader2,
  Search,
  History,
  ChevronDown,
  X,
  Sparkles,
  AlertCircle,
  MapPin,
  Building2,
  Globe,
  Landmark,
  Home,
  LayoutGrid,
  Store,
  Briefcase,
  Users,
  TrendingUp,
  Star,
  Check,
  Bot,
  Pencil,
  Rocket,
  ArrowRight,
  Lock,
  BarChart3,
  Info,
  Clock,
  RefreshCw
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { PageHeader } from '@/src/components/common/PageHeader';
import type { ICountry, IState, ICity } from 'country-state-city';

let geoModulePromise: Promise<typeof import('country-state-city')> | null = null;
function getGeoModule() {
  if (!geoModulePromise) {
    geoModulePromise = import('country-state-city');
  }
  return geoModulePromise;
}

const searchSchema = z
  .object({
    keyword: z.string().trim().min(2, 'Keyword must be at least 2 characters'),
    country: z.string().min(2, 'Country is required'),
    state: z.string().optional(),
    city: z.string().optional(),
    area: z.string().optional(),
    provider: z.string().min(1, 'Provider is required'),
    target_cap: z.string().optional(),
    max_leads: z.any().optional(),
    exhaustive: z.boolean().optional(),
    grid_size: z.any().optional(),
    auto_resume: z.boolean().optional()
  })
  .superRefine((data, ctx) => {
    if (data.state && !data.country) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Select a country before choosing a state',
        path: ['state']
      });
    }
    if (data.city && !data.state) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Select a state before choosing a city',
        path: ['city']
      });
    }
  });

type SearchFormValues = z.infer<typeof searchSchema>;

const PROVIDER_GUIDANCE: Record<string, { title: string; note: string }> = {
  'Google Maps': {
    title: 'Google Maps — Public Business Listings',
    note: 'Extracts publicly listed business profiles only. Coverage and speed depend on Google Maps rate limits; verify applicable outreach laws (e.g., CAN-SPAM, TCPA) before contacting leads.'
  },
  IndiaMart: {
    title: 'IndiaMart — B2B Supplier Directory',
    note: 'Best for Indian B2B manufacturers, wholesalers, and suppliers. Results reflect public directory listings and may require manual verification.'
  },
  Justdial: {
    title: 'Justdial — Local Business Directory',
    note: 'Focused on local Indian service providers and storefronts. Availability varies by city and category.'
  },
  Clutch: {
    title: 'Clutch — B2B Agencies & Service Firms',
    note: 'Covers B2B agencies, IT firms, and consultancies with publicly listed profiles and client reviews.'
  },
  'Yellow Pages': {
    title: 'Yellow Pages — Regional Business Directory',
    note: 'Publicly listed local and regional businesses. Phone and address coverage is typically stronger than direct email availability.'
  },
  Yelp: {
    title: 'Yelp — Local Consumer & Service Businesses',
    note: 'Covers local restaurants, retail, and home services. Subject to directory rate limits and public listing visibility.'
  }
};

interface TargetCapOption {
  value: string;
  label: string;
  badge?: string;
  desc: string;
  example: string;
  icon: typeof TrendingUp;
  iconStyle: string;
}

const TARGET_CAP_OPTIONS: TargetCapOption[] = [
  {
    value: 'ALL',
    label: 'All Business Sizes',
    badge: 'RECOMMENDED',
    desc: 'Include all matching businesses regardless of company size.',
    example: 'e.g., Broad market coverage across all business tiers',
    icon: TrendingUp,
    iconStyle: 'bg-cyan-50 text-cyan-600'
  },
  {
    value: 'SMALL_MEDIUM_CAP',
    label: 'Local & Mid-Market',
    desc: 'Independent businesses and regional firms, excluding large corporate chains.',
    example: 'e.g., Local dental clinics, regional HVAC contractors',
    icon: Store,
    iconStyle: 'bg-blue-50 text-blue-600'
  },
  {
    value: 'SMALL_CAP',
    label: 'Small & Micro Businesses',
    badge: '1–25 Staff',
    desc: 'Owner-operated shops, solo practices, and local service providers.',
    example: 'e.g., Neighborhood plumbers, boutique salons',
    icon: Building2,
    iconStyle: 'bg-indigo-50 text-indigo-600'
  },
  {
    value: 'MEDIUM_CAP',
    label: 'Established Regional Firms',
    badge: 'Mid-Market',
    desc: 'Multi-location or established regional businesses with dedicated teams.',
    example: 'e.g., Multi-branch agencies, regional logistics firms',
    icon: Briefcase,
    iconStyle: 'bg-sky-50 text-sky-600'
  },
  {
    value: 'LARGE_CAP',
    label: 'Large Enterprises',
    badge: 'National',
    desc: 'National brands, franchises, and large corporate organizations.',
    example: 'e.g., National retail chains, major hospital groups',
    icon: Users,
    iconStyle: 'bg-violet-50 text-violet-600'
  }
];

function getUnicodeFlag(countryCode: string): string {
  if (!countryCode || countryCode.length !== 2) return '';
  try {
    const codePoints = countryCode
      .toUpperCase()
      .split('')
      .map((char) => 127397 + char.charCodeAt(0));
    return String.fromCodePoint(...codePoints);
  } catch {
    return '';
  }
}

interface SearchableSelectProps {
  id?: string;
  options: { label: string; value: string; icon?: string }[];
  value: string;
  onChange: (val: string) => void;
  placeholder: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  error?: string;
  label?: string;
  labelIcon?: React.ReactNode;
  required?: boolean;
  allowClear?: boolean;
}

function SearchableSelect({
  id,
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder = 'Search...',
  disabled = false,
  error,
  label,
  labelIcon,
  required = false,
  allowClear = false
}: SearchableSelectProps) {
  const generatedId = useId();
  const controlId = id || generatedId;
  const errorId = `${controlId}-error`;

  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  const filtered = useMemo(() => {
    const lower = search.toLowerCase();
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(lower) ||
        opt.value.toLowerCase().includes(lower)
    );
  }, [options, search]);

  const displayedOptions = useMemo(() => filtered.slice(0, 100), [filtered]);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value]
  );

  useEffect(() => {
    if (isOpen) {
      setSearch('');
      const idx = options.findIndex((opt) => opt.value === value);
      setFocusedIndex(idx >= 0 && idx < 100 ? idx : 0);
    } else {
      setFocusedIndex(-1);
    }
  }, [isOpen, value, options]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;

    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') {
        setIsOpen(true);
        e.preventDefault();
      }
      return;
    }

    switch (e.key) {
      case 'ArrowDown':
        setFocusedIndex((prev) => (prev < displayedOptions.length - 1 ? prev + 1 : 0));
        e.preventDefault();
        break;
      case 'ArrowUp':
        setFocusedIndex((prev) => (prev > 0 ? prev - 1 : displayedOptions.length - 1));
        e.preventDefault();
        break;
      case 'Enter':
        if (focusedIndex >= 0 && focusedIndex < displayedOptions.length) {
          onChange(displayedOptions[focusedIndex].value);
          setIsOpen(false);
        }
        e.preventDefault();
        break;
      case 'Escape':
        setIsOpen(false);
        e.preventDefault();
        break;
      case 'Tab':
        setIsOpen(false);
        break;
      case 'Home':
        if ((e.target as HTMLElement)?.tagName === 'INPUT') break;
        setFocusedIndex(0);
        e.preventDefault();
        break;
      case 'End':
        if ((e.target as HTMLElement)?.tagName === 'INPUT') break;
        setFocusedIndex(displayedOptions.length - 1);
        e.preventDefault();
        break;
      default:
        break;
    }
  };

  useEffect(() => {
    if (focusedIndex >= 0 && listRef.current) {
      const activeEl = listRef.current.children[focusedIndex] as HTMLElement;
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [focusedIndex]);

  return (
    <div className="space-y-1.5 relative w-full" ref={containerRef} onKeyDown={handleKeyDown}>
      {label && (
        <label htmlFor={controlId} className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-700">
          {labelIcon}
          <span>{label}</span>
          {required && <span className="text-rose-500" aria-hidden="true">*</span>}
        </label>
      )}
      <div className="relative">
        <button
          id={controlId}
          type="button"
          disabled={disabled}
          onClick={() => setIsOpen(!isOpen)}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? errorId : undefined}
          className={`w-full h-10.5 px-3.5 bg-white hover:bg-slate-50/60 border rounded-xl text-[13.5px] text-left flex items-center justify-between transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20 focus-visible:border-blue-500 disabled:opacity-50 disabled:bg-slate-50 cursor-pointer ${error ? 'border-rose-400 focus-visible:ring-rose-500/20' : 'border-slate-200'
            }`}
        >
          <span className={`truncate ${selectedOption ? 'text-slate-900 font-medium' : 'text-slate-400'}`}>
            {selectedOption ? (
              <span className="flex items-center gap-2">
                {selectedOption.icon && <span className="text-base shrink-0 flag-emoji">{selectedOption.icon}</span>}
                <span className="truncate">{selectedOption.label}</span>
              </span>
            ) : (
              placeholder
            )}
          </span>
          <div className="flex items-center gap-1.5 shrink-0 ml-2">
            {allowClear && value && !disabled && (
              <span
                role="button"
                tabIndex={-1}
                aria-label={`Clear ${label || 'selection'}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange('');
                }}
                className="p-0.5 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-200/70 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </span>
            )}
            <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
          </div>
        </button>

        {isOpen && (
          <div className="absolute z-50 w-full mt-1.5 bg-white border border-slate-200/80 rounded-xl shadow-[0_10px_28px_rgba(15,23,42,0.1)] overflow-hidden">
            <div className="p-2 border-b border-slate-100 flex items-center gap-2 bg-slate-50/70">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-1" />
              <input
                type="text"
                autoFocus
                placeholder={searchPlaceholder}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setFocusedIndex(0);
                }}
                className="w-full bg-transparent border-0 py-0.5 px-1 text-[13px] outline-none text-slate-900 placeholder:text-slate-400"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setFocusedIndex(0);
                  }}
                  aria-label="Clear search"
                  className="p-0.5 hover:bg-slate-200/70 rounded-lg text-slate-400 hover:text-slate-600 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <ul ref={listRef} role="listbox" className="max-h-56 overflow-y-auto py-1">
              {displayedOptions.length > 0 ? (
                displayedOptions.map((opt, index) => (
                  <li key={opt.value} role="option" aria-selected={opt.value === value}>
                    <button
                      type="button"
                      onClick={() => {
                        onChange(opt.value);
                        setIsOpen(false);
                      }}
                      onMouseEnter={() => setFocusedIndex(index)}
                      className={`w-full px-3.5 py-2 text-[13.5px] text-left flex items-center gap-2 transition-colors cursor-pointer ${index === focusedIndex
                        ? 'bg-blue-50/80 text-slate-900 font-semibold'
                        : opt.value === value
                          ? 'bg-slate-50 text-blue-600 font-semibold'
                          : 'text-slate-700 hover:bg-slate-50/80'
                        }`}
                    >
                      {opt.icon && <span className="text-base shrink-0 flag-emoji">{opt.icon}</span>}
                      <span className="truncate">{opt.label}</span>
                    </button>
                  </li>
                ))
              ) : (
                <li className="px-3.5 py-3 text-xs text-slate-400 text-center">No matching options found</li>
              )}
              {filtered.length > 100 && (
                <li className="px-3.5 py-1.5 text-[11px] text-slate-400 bg-slate-50/70 text-center border-t border-slate-100 sticky bottom-0">
                  Showing first 100 of {filtered.length} results. Refine search input.
                </li>
              )}
            </ul>
          </div>
        )}
      </div>
      {error && (
        <p id={errorId} className="text-xs text-rose-600 font-medium">
          {error}
        </p>
      )}
    </div>
  );
}

function SearchPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlKeyword = searchParams.get('keyword') || searchParams.get('q') || '';

  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors, isValid }
  } = useForm<SearchFormValues>({
    resolver: zodResolver(searchSchema),
    mode: 'onChange',
    defaultValues: {
      keyword: urlKeyword || '',
      provider: 'Google Maps',
      target_cap: 'ALL',
      exhaustive: false,
      grid_size: 3,
      auto_resume: true
    }
  });

  useEffect(() => {
    if (urlKeyword) {
      setValue('keyword', urlKeyword, { shouldValidate: true, shouldDirty: true });
    }
  }, [urlKeyword, setValue]);

  const selectedCountryCode = useWatch({ control, name: 'country' });
  const selectedStateCode = useWatch({ control, name: 'state' });
  const watchProvider = useWatch({ control, name: 'provider' });
  const watchTargetCap = useWatch({ control, name: 'target_cap' });

  const [countries, setCountries] = useState<ICountry[]>([]);
  const [states, setStates] = useState<IState[]>([]);
  const [cities, setCities] = useState<ICity[]>([]);

  useEffect(() => {
    let active = true;
    getGeoModule().then((mod) => {
      if (active) {
        setCountries(mod.Country.getAllCountries());
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (selectedCountryCode) {
      getGeoModule().then((mod) => {
        if (active) {
          setStates(mod.State.getStatesOfCountry(selectedCountryCode));
        }
      });
      setValue('state', '');
      setValue('city', '');
    } else {
      setStates([]);
    }
    return () => {
      active = false;
    };
  }, [selectedCountryCode, setValue]);

  useEffect(() => {
    let active = true;
    if (selectedCountryCode && selectedStateCode) {
      getGeoModule().then((mod) => {
        if (active) {
          setCities(mod.City.getCitiesOfState(selectedCountryCode, selectedStateCode));
        }
      });
      setValue('city', '');
    } else {
      setCities([]);
    }
    return () => {
      active = false;
    };
  }, [selectedCountryCode, selectedStateCode, setValue]);

  const countryOptions = useMemo(
    () =>
      countries.map((c) => ({
        label: c.name,
        value: c.isoCode,
        icon: getUnicodeFlag(c.isoCode) || c.flag
      })),
    [countries]
  );

  const stateOptions = useMemo(
    () => states.map((s) => ({ label: s.name, value: s.isoCode })),
    [states]
  );

  const cityOptions = useMemo(
    () => cities.map((c) => ({ label: c.name, value: c.name })),
    [cities]
  );

  const selectedCountryName = useMemo(() => {
    if (!selectedCountryCode) return '';
    return countries.find((c) => c.isoCode === selectedCountryCode)?.name || '';
  }, [selectedCountryCode, countries]);

  const selectedStateName = useMemo(() => {
    if (!selectedCountryCode || !selectedStateCode) return '';
    return states.find((s) => s.isoCode === selectedStateCode)?.name || '';
  }, [selectedCountryCode, selectedStateCode, states]);

  const [lastJobId, setLastJobId] = useState<string | null>(null);

  const providerGuidance = useMemo(() => {
    return PROVIDER_GUIDANCE[watchProvider || 'Google Maps'] || PROVIDER_GUIDANCE['Google Maps'];
  }, [watchProvider]);

  const { hasEnoughCredits, refreshCredits } = useCredits();
  const { getUnitCost, isFeatureActive } = useCreditPricing();
  const leadUnitCost = getUnitCost('lead_search');
  const leadFeatureActive = isFeatureActive('lead_search');

  const searchMutation = useMutation({
    mutationFn: async (data: SearchFormValues) => {
      const { Country, State } = await getGeoModule();
      const countryData = Country.getCountryByCode(data.country);
      const stateData = data.state ? State.getStateByCodeAndCountry(data.state, data.country) : null;

      const maxLeads = Number(data.max_leads);
      const payload: Record<string, unknown> = {
        keyword: data.keyword,
        provider: data.provider || 'Google Maps',
        target_cap: data.target_cap || 'ALL',
        country: countryData?.name || data.country,
        state: stateData?.name || data.state || '',
        city: data.city || '',
        area: data.area || '',
        exhaustive: !!data.exhaustive,
        auto_resume: Boolean(data.auto_resume)
      };

      if (data.exhaustive) {
        let gridSize = data.grid_size ? Number(data.grid_size) : 3;
        if (Number.isNaN(gridSize) || gridSize <= 0) {
          gridSize = 3;
        }
        payload.grid_size = gridSize;
        payload.limit = 1000;
      } else {
        if (maxLeads == null || Number.isNaN(maxLeads) || maxLeads <= 0) {
          payload.limit = 100;
        } else {
          payload.limit = Math.floor(maxLeads);
        }
      }

      const res = await api.post('/search', payload);
      return res.data;
    },
    onSuccess: (data) => {
      refreshCredits();
      const jobId = data.job_id || data._id || data.id;
      if (jobId) {
        setLastJobId(String(jobId));
        router.push(`/dashboard/search/job/detail?id=${jobId}`);
      }
    }
  });

  const onSubmit = (data: SearchFormValues) => {
    searchMutation.mutate(data);
  };

  const focusField = (fieldId: string) => {
    const el = document.getElementById(fieldId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus();
    }
  };

  return (
    <div className="w-full space-y-6 pb-12">
      <PageHeader
        breadcrumbs={[
          { label: 'Leads Management', href: '#' },
          { label: 'Search Leads' },
        ]}
        title="Search Leads"
        description="Configure your parameters to extract high-quality business leads."
        action={
          <Link
            href="/dashboard/search/history"
            className="inline-flex items-center gap-2 px-4 py-2 text-[13.5px] font-semibold rounded-xl text-slate-700 bg-white border border-slate-200/80 hover:bg-slate-50/90 hover:text-slate-900 shadow-xs transition-all duration-200"
          >
            <History className="w-4 h-4 text-slate-500" />
            View History
          </Link>
        }
      />

      <search>
        <form
          onSubmit={handleSubmit(onSubmit)}
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
        >
          {/* Left: Search Inputs Card */}
          <div className="lg:col-span-8 bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
            {/* Card Header */}
            <div className="px-6 py-4 border-b border-slate-100 flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 border border-blue-100/80 flex items-center justify-center shrink-0">
                <Search className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-[15px] font-bold text-slate-900 leading-tight">Search Prompts</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure your parameters to extract high-quality business leads
                </p>
              </div>
            </div>

            <div className="p-6 space-y-6">
              {/* 2-Column Inputs Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="keyword" className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-700">
                    <Users className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>Keyword / Industry</span>
                    <span className="text-rose-500" aria-hidden="true">*</span>
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="keyword"
                      type="text"
                      required
                      autoCorrect="off"
                      spellCheck={false}
                      {...register('keyword')}
                      disabled={searchMutation.isPending}
                      aria-invalid={errors.keyword ? 'true' : undefined}
                      aria-describedby={errors.keyword ? 'keyword-error' : undefined}
                      className={`w-full h-10.5 pl-10 pr-3.5 bg-white border rounded-xl text-[13.5px] text-slate-900 placeholder:text-slate-400 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20 focus-visible:border-blue-500 disabled:opacity-50 disabled:bg-slate-50 ${errors.keyword ? 'border-rose-400 focus-visible:ring-rose-500/20' : 'border-slate-200'
                        }`}
                      placeholder="e.g. Real Estate, Plumbers"
                    />
                  </div>
                  {errors.keyword && (
                    <p id="keyword-error" className="text-xs text-rose-600 font-medium">
                      {errors.keyword.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="provider" className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-700">
                    <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>Provider</span>
                  </label>
                  <div className="relative">
                    <select
                      id="provider"
                      {...register('provider')}
                      disabled={searchMutation.isPending}
                      className="w-full h-10.5 px-3.5 pr-9 bg-white hover:bg-slate-50/60 border border-slate-200 rounded-xl text-[13.5px] text-slate-900 font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20 focus-visible:border-blue-500 disabled:opacity-50 appearance-none cursor-pointer"
                    >
                      <option value="Google Maps">Google Maps</option>
                      <option value="IndiaMart">IndiaMart</option>
                      <option value="Justdial">Justdial</option>
                      <option value="Clutch">Clutch</option>
                      <option value="Yellow Pages">Yellow Pages</option>
                      <option value="Yelp">Yelp</option>
                    </select>
                    <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                </div>

                <Controller
                  name="country"
                  control={control}
                  render={({ field }) => (
                    <SearchableSelect
                      id="country-select"
                      label="Country"
                      labelIcon={<Globe className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                      required
                      options={countryOptions}
                      value={field.value || ''}
                      onChange={field.onChange}
                      placeholder="Select Country"
                      searchPlaceholder="Search Country..."
                      disabled={searchMutation.isPending}
                      error={errors.country?.message}
                    />
                  )}
                />

                <Controller
                  name="state"
                  control={control}
                  render={({ field }) => (
                    <SearchableSelect
                      id="state-select"
                      label="State / Region"
                      labelIcon={<Landmark className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                      allowClear
                      options={stateOptions}
                      value={field.value || ''}
                      onChange={field.onChange}
                      placeholder={selectedCountryCode ? 'Any State' : 'Select Country First'}
                      searchPlaceholder="Search State..."
                      disabled={!selectedCountryCode || searchMutation.isPending}
                      error={errors.state?.message}
                    />
                  )}
                />

                <Controller
                  name="city"
                  control={control}
                  render={({ field }) => (
                    <SearchableSelect
                      id="city-select"
                      label="City"
                      labelIcon={<Building2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                      allowClear
                      options={cityOptions}
                      value={field.value || ''}
                      onChange={field.onChange}
                      placeholder={selectedStateCode ? 'Any City' : 'Select State First'}
                      searchPlaceholder="Search City..."
                      disabled={!selectedStateCode || searchMutation.isPending}
                      error={errors.city?.message}
                    />
                  )}
                />

                <div className="space-y-1.5">
                  <label htmlFor="area" className="flex items-center justify-between text-[13px] font-semibold text-slate-700">
                    <span className="flex items-center gap-1.5">
                      <Home className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span>Area / Neighborhood</span>
                    </span>
                    <span className="text-[11px] font-medium text-slate-400">Optional</span>
                  </label>
                  <input
                    id="area"
                    type="text"
                    {...register('area')}
                    disabled={searchMutation.isPending}
                    className="w-full h-10.5 px-3.5 bg-white border border-slate-200 rounded-xl text-[13.5px] text-slate-900 placeholder:text-slate-400 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20 focus-visible:border-blue-500 disabled:opacity-50 disabled:bg-slate-50"
                    placeholder="e.g. Downtown"
                  />
                </div>
              </div>

              {/* Provider Permitted Use & Limitations Notice */}
              <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-slate-50/90 border border-slate-200/80 text-xs text-slate-600">
                <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-semibold text-slate-800">{providerGuidance.title}</p>
                  <p className="text-[11.5px] text-slate-500 leading-relaxed">{providerGuidance.note}</p>
                </div>
              </div>

              {/* Business Size + Maximum Leads */}
              <fieldset className="pt-2 space-y-3.5">
                <div className="flex items-center justify-between">
                  <legend className="flex items-center gap-2 text-[13.5px] font-bold text-slate-900">
                    <LayoutGrid className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>Business Size</span>
                  </legend>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {TARGET_CAP_OPTIONS.map((option) => {
                    const isSelected = watchTargetCap === option.value;
                    const Icon = option.icon;
                    return (
                      <label
                        key={option.value}
                        className={`group relative p-3.5 rounded-xl border cursor-pointer transition-all duration-200 flex items-start gap-3 focus-within:ring-2 focus-within:ring-blue-600/20 ${isSelected
                          ? 'border-blue-500 bg-blue-50/35 ring-2 ring-blue-500/10 shadow-xs'
                          : 'border-slate-200/80 bg-white hover:border-slate-300 hover:bg-slate-50/50'
                          }`}
                      >
                        <input
                          type="radio"
                          value={option.value}
                          {...register('target_cap')}
                          className="sr-only"
                        />

                        {/* Left Pastel Icon Box */}
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${option.iconStyle}`}>
                          <Icon className="w-4.5 h-4.5" />
                        </div>

                        {/* Middle Content */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13.5px] font-bold text-slate-900 truncate">
                              {option.label}
                            </span>
                            {option.badge && (
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${option.badge === 'RECOMMENDED'
                                  ? 'bg-blue-600 text-white'
                                  : 'bg-slate-100 text-slate-500'
                                  }`}
                              >
                                {option.badge}
                              </span>
                            )}
                          </div>
                          <div className="flex items-end justify-between gap-2 mt-1">
                            <div className="space-y-1">
                              <p className="text-[11.5px] text-slate-500 leading-snug">{option.desc}</p>
                              <p className="text-[11px] text-slate-400 font-medium">{option.example}</p>
                            </div>
                            {/* Radio Circle Indicator */}
                            <span
                              aria-hidden="true"
                              className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 transition-colors ${isSelected
                                ? 'bg-blue-600 text-white'
                                : 'border border-slate-300 bg-white group-hover:border-slate-400'
                                }`}
                            >
                              {isSelected && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
                            </span>
                          </div>
                        </div>
                      </label>
                    );
                  })}

                  {/* 6th Slot: Maximum Leads */}
                  <div className="p-3.5 rounded-xl border border-slate-200/80 bg-white flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-500 flex items-center justify-center shrink-0">
                      <Star className="w-4.5 h-4.5 fill-amber-400 text-amber-400" />
                    </div>
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <label htmlFor="max_leads" className="flex items-center justify-between gap-2">
                        <span className="text-[13.5px] font-bold text-slate-900">Maximum Leads</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-600 shrink-0">
                          Optional
                        </span>
                      </label>
                      <input
                        id="max_leads"
                        type="number"
                        min={1}
                        step={1}
                        {...register('max_leads', { valueAsNumber: true })}
                        disabled={searchMutation.isPending}
                        className="w-full h-9 px-3 bg-slate-50/70 focus:bg-white border border-slate-200/80 rounded-lg text-[13px] text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20 focus-visible:border-blue-500 transition-all duration-200"
                        placeholder="e.g. 500"
                      />
                    </div>
                  </div>
                </div>
              </fieldset>

              {/* Auto-Resume Toggle */}
              <div className="p-4 rounded-xl border border-slate-200/80 bg-slate-50/50 flex items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                    <RefreshCw className="w-4.5 h-4.5" />
                  </div>
                  <div className="space-y-0.5">
                    <label htmlFor="auto_resume" className="text-[13.5px] font-bold text-slate-900 cursor-pointer flex items-center gap-2">
                      <span>Auto-Resume Search</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-600">
                        RECOMMENDED
                      </span>
                    </label>
                    <p className="text-[11.5px] text-slate-500 leading-snug">
                      Automatically resumes with expanded queries if the scraper stops early or needs more results to hit your target lead count.
                    </p>
                  </div>
                </div>
                <Controller
                  name="auto_resume"
                  control={control}
                  render={({ field }) => (
                    <button
                      id="auto_resume"
                      type="button"
                      role="switch"
                      aria-checked={Boolean(field.value)}
                      disabled={searchMutation.isPending}
                      onClick={() => field.onChange(!field.value)}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20 disabled:opacity-50 ${
                        field.value ? 'bg-blue-600' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                          field.value ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  )}
                />
              </div>

              {searchMutation.isError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-rose-50/80 border border-rose-200/70 text-xs font-medium text-rose-600"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    {(searchMutation.error as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
                      'Failed to start search. Please check your inputs and try again.'}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Right: Agent Summary Card (isolated with useWatch to avoid form-wide re-renders) */}
          <AgentSummaryCard
            control={control}
            selectedCountryCode={selectedCountryCode}
            selectedCountryName={selectedCountryName}
            selectedStateName={selectedStateName}
            focusField={focusField}
            leadUnitCost={leadUnitCost}
            leadFeatureActive={leadFeatureActive}
            hasEnoughCredits={hasEnoughCredits}
            lastJobId={lastJobId}
            isValid={isValid}
            isPending={searchMutation.isPending}
          />
        </form>
      </search>
    </div>
  );
}

interface AgentSummaryCardProps {
  control: Control<SearchFormValues>;
  selectedCountryCode: string;
  selectedCountryName: string;
  selectedStateName: string;
  focusField: (fieldId: string) => void;
  leadUnitCost: number;
  leadFeatureActive: boolean;
  hasEnoughCredits: (cost: number) => boolean;
  lastJobId: string | null;
  isValid: boolean;
  isPending: boolean;
}

const AgentSummaryCard = memo(function AgentSummaryCard({
  control,
  selectedCountryCode,
  selectedCountryName,
  selectedStateName,
  focusField,
  leadUnitCost,
  leadFeatureActive,
  hasEnoughCredits,
  lastJobId,
  isValid,
  isPending,
}: AgentSummaryCardProps) {
  const [watchKeyword, watchProvider, watchCity, watchArea, watchTargetCap, watchMaxLeads, watchAutoResume] = useWatch({
    control,
    name: ['keyword', 'provider', 'city', 'area', 'target_cap', 'max_leads', 'auto_resume'],
  });

  const selectedCapLabel = useMemo(() => {
    return TARGET_CAP_OPTIONS.find((opt) => opt.value === watchTargetCap)?.label || 'All Business Sizes';
  }, [watchTargetCap]);

  const effectiveLeadLimit = useMemo(() => {
    const parsed = Number(watchMaxLeads);
    if (!watchMaxLeads || Number.isNaN(parsed) || parsed <= 0) return 100;
    return Math.floor(parsed);
  }, [watchMaxLeads]);

  const estimatedProcessingLabel = useMemo(() => {
    if (effectiveLeadLimit <= 100) return '~1–2 min';
    if (effectiveLeadLimit <= 500) return '~3–6 min';
    return '~7+ min';
  }, [effectiveLeadLimit]);

  const leadCreditCost = effectiveLeadLimit * leadUnitCost;
  const hasLeadCredits = leadFeatureActive && hasEnoughCredits(leadCreditCost);

  return (
          <div className="lg:col-span-4 lg:sticky lg:top-6 bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
            {/* Soft Blue Gradient Header */}
            <div className="px-5 py-4 bg-gradient-to-br from-blue-50/90 via-indigo-50/50 to-white border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-white border border-blue-100 shadow-xs flex items-center justify-center text-blue-600 shrink-0">
                  <Bot className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-[15px] font-bold text-slate-900 leading-tight">Agent Summary</h2>
                  <p className="text-xs text-slate-500 mt-0.5">Review your selections</p>
                </div>
              </div>
              <Sparkles className="w-4 h-4 text-blue-500/70 shrink-0" />
            </div>

            {/* Summary List */}
            <dl className="divide-y divide-slate-100 px-5">
              <div className="py-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                    <Search className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium text-slate-400">Target Industry</dt>
                    <dd className="text-[13.5px] font-bold text-slate-900 truncate">
                      {watchKeyword || <span className="text-slate-400 font-normal">Enter industry...</span>}
                    </dd>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => focusField('keyword')}
                  className="px-2.5 py-1 rounded-full bg-slate-50 hover:bg-blue-50 text-slate-500 hover:text-blue-600 border border-slate-200/70 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
                >
                  <Pencil className="w-2.5 h-2.5" />
                  Edit
                </button>
              </div>

              <div className="py-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-pink-50 text-pink-600 flex items-center justify-center shrink-0">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium text-slate-400">Location</dt>
                    <dd className="text-[13.5px] font-bold text-slate-900">
                      {selectedCountryCode ? (
                        <span className="inline-flex flex-wrap items-center gap-1.5">
                          <span className="text-base leading-none flag-emoji">{getUnicodeFlag(selectedCountryCode)}</span>
                          <span className="truncate">
                            {watchCity ? `${watchCity}, ` : ''}
                            {selectedStateName ? `${selectedStateName}, ` : ''}
                            {selectedCountryName}
                          </span>
                        </span>
                      ) : (
                        <span className="text-slate-400 font-normal">Select country...</span>
                      )}
                      {watchArea && (
                        <span className="block text-[11px] text-slate-500 font-medium mt-0.5">
                          Area: {watchArea}
                        </span>
                      )}
                    </dd>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => focusField('country-select')}
                  className="px-2.5 py-1 rounded-full bg-slate-50 hover:bg-blue-50 text-slate-500 hover:text-blue-600 border border-slate-200/70 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
                >
                  <Pencil className="w-2.5 h-2.5" />
                  Edit
                </button>
              </div>

              <div className="py-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                    <Briefcase className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium text-slate-400">Provider &amp; Scale</dt>
                    <dd className="text-[13.5px] font-bold text-slate-900 truncate">
                      {watchProvider || 'Google Maps'}
                    </dd>
                    <dd className="text-[11.5px] text-slate-500 font-medium truncate">{selectedCapLabel}</dd>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => focusField('provider')}
                  className="px-2.5 py-1 rounded-full bg-slate-50 hover:bg-blue-50 text-slate-500 hover:text-blue-600 border border-slate-200/70 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
                >
                  <Pencil className="w-2.5 h-2.5" />
                  Edit
                </button>
              </div>

              <div className="py-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-amber-50 text-amber-500 flex items-center justify-center shrink-0">
                    <BarChart3 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium text-slate-400">Maximum Leads</dt>
                    <dd className="text-[13.5px] font-bold text-slate-900">
                      {watchMaxLeads ? (
                        <span>{watchMaxLeads} leads</span>
                      ) : (
                        <span className="text-slate-600 font-semibold">Default (100)</span>
                      )}
                    </dd>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => focusField('max_leads')}
                  className="px-2.5 py-1 rounded-full bg-slate-50 hover:bg-blue-50 text-slate-500 hover:text-blue-600 border border-slate-200/70 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
                >
                  <Pencil className="w-2.5 h-2.5" />
                  Edit
                </button>
              </div>

              <div className="py-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium text-slate-400">Estimated Processing</dt>
                    <dd className="text-[13.5px] font-bold text-slate-900">
                      {estimatedProcessingLabel}
                    </dd>
                    <dd className="text-[11px] text-slate-500 font-medium">
                      Up to {effectiveLeadLimit} extracted leads
                    </dd>
                  </div>
                </div>
              </div>

              <div className="py-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-cyan-50 text-cyan-600 flex items-center justify-center shrink-0">
                    <RefreshCw className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium text-slate-400">Auto-Resume</dt>
                    <dd className="text-[13.5px] font-bold text-slate-900">
                      {watchAutoResume ? (
                        <span className="text-emerald-600">Enabled (Target Completion)</span>
                      ) : (
                        <span className="text-slate-500 font-semibold">Disabled</span>
                      )}
                    </dd>
                  </div>
                </div>
              </div>
            </dl>

            {/* Launch CTA Footer */}
            <div className="p-5 pt-3 space-y-3">
              <CreditCostPreview
                cost={leadCreditCost}
                isFeatureInactive={!leadFeatureActive}
                unitLabel={`Credit Cost (${leadUnitCost} ${leadUnitCost === 1 ? 'Credit' : 'Credits'} / Lead)`}
                quantity={effectiveLeadLimit}
                quantityLabel="Requested Leads"
              />
              {lastJobId && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200/80 text-xs text-emerald-800 flex items-center justify-between gap-2">
                  <span className="font-semibold">Job started (Running)</span>
                  <Link
                    href={`/dashboard/search/job/detail?id=${lastJobId}`}
                    className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:text-emerald-900 underline underline-offset-2 shrink-0"
                  >
                    View Status &amp; Leads
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              )}
              <button
                type="submit"
                disabled={!isValid || isPending || !hasLeadCredits}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-[13.5px] font-semibold rounded-full text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed shadow-sm shadow-blue-600/20 transition-all duration-200 active:scale-[0.98] cursor-pointer"
              >
                {isPending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Rocket className="w-4 h-4" />
                )}
                <span>{isPending ? 'Launching Agent...' : 'Launch Scraper Agent'}</span>
                {!isPending && <ArrowRight className="w-4 h-4" />}
              </button>
              <p className="text-[11px] text-center text-slate-400 font-medium leading-relaxed flex items-start justify-center gap-1.5">
                <Lock className="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
                <span>
                  Tracks live Running, Partial, Completed, or Failed status and opens your extracted lead list.
                </span>
              </p>
            </div>
          </div>
  );
});

export default function SearchPage() {
  return (
    <Suspense
      fallback={
        <div className="w-full py-12 flex items-center justify-center text-sm text-slate-400">
          Loading search...
        </div>
      }
    >
      <SearchPageContent />
    </Suspense>
  );
}
