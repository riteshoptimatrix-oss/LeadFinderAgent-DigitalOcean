'use client';

import React, { useState, useRef, useEffect, useId } from 'react';
import {
  Search,
  X,
  Calendar,
  Tag,
  UserCheck,
  RotateCcw,
  ChevronDown,
  ArrowUpDown,
  Sparkles,
  UserPlus,
  Layers,
  Check,
  Loader2,
  SlidersHorizontal,
  Globe,
  Phone,
} from 'lucide-react';
import HierarchicalLocationDropdown, {
  EMPTY_LOCATION,
  LocationSelection,
} from './HierarchicalLocationDropdown';

export type LeadSourceFilter = 'all' | 'manual' | 'auto';
export type HasFilterValue = 'all' | 'yes' | 'no';
export type LifecycleStatusFilter = 'all' | 'discovered' | 'enriched' | 'qualified' | 'contacted' | 'excluded';
export type DuplicateFilter = 'all' | 'unique' | 'duplicates';
export type DatePreset =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'custom';

export interface AssignableUserOption {
  id: string;
  email: string;
  full_name: string;
  role: string;
  company_name?: string;
}

export interface LeadFilterOptions {
  cities: string[];
  states: string[];
  locations: string[];
  categories: string[];
  statuses: string[];
}

export interface LeadsFilterBarProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  datePreset: DatePreset;
  dateFrom: string;
  dateTo: string;
  onDateChange: (preset: DatePreset, from: string, to: string) => void;
  leadSource: LeadSourceFilter;
  onLeadSourceChange: (source: LeadSourceFilter) => void;
  lifecycleStatus?: LifecycleStatusFilter;
  onLifecycleStatusChange?: (status: LifecycleStatusFilter) => void;
  duplicateFilter?: DuplicateFilter;
  onDuplicateFilterChange?: (value: DuplicateFilter) => void;
  location: LocationSelection;
  onLocationChange: (value: LocationSelection) => void;
  category: string;
  onCategoryChange: (value: string) => void;
  hasWebsite?: HasFilterValue;
  onHasWebsiteChange?: (value: HasFilterValue) => void;
  hasPhone?: HasFilterValue;
  onHasPhoneChange?: (value: HasFilterValue) => void;
  assignedTo: string;
  onAssignedToChange: (value: string) => void;
  isAdmin: boolean;
  usersList: AssignableUserOption[];
  filterOptions?: LeadFilterOptions;
  sortBy: string;
  sortOrder: number;
  onSortByChange: (value: string) => void;
  onSortOrderToggle: () => void;
  viewMode: 'list' | 'grid';
  onViewModeChange: (mode: 'list' | 'grid') => void;
  totalLeads: number;
  isLoading: boolean;
  onClearAll: () => void;
  activeSessionLabel?: string;
  onClearSession?: () => void;
}

const DATE_PRESET_LABELS: Record<DatePreset, string> = {
  all: 'All Time',
  today: 'Today',
  yesterday: 'Yesterday',
  last_7_days: 'Last 7 Days',
  last_30_days: 'Last 30 Days',
  this_month: 'This Month',
  custom: 'Custom Range',
};

function formatLocalYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatPrettyDate(ymd: string): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

interface DatePickerFieldProps {
  id: string;
  label: string;
  value: string;
  min?: string;
  max?: string;
  onChange: (value: string) => void;
}

function DatePickerField({
  id,
  label,
  value,
  min,
  max,
  onChange,
}: DatePickerFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const openPicker = () => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    try {
      (el as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
    } catch {
      // Fallback: browser does not allow or support showPicker()
    }
  };

  return (
    <div className="space-y-1">
      <label
        htmlFor={id}
        className="block text-[11px] font-semibold text-slate-600"
      >
        {label}
      </label>
      <div
        onClick={openPicker}
        className={`relative flex items-center h-9 rounded-xl border transition-all cursor-pointer group ${
          value
            ? 'bg-blue-50/60 border-blue-300 text-slate-900'
            : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-blue-300 hover:bg-white'
        } focus-within:ring-2 focus-within:ring-blue-500/20 focus-within:border-blue-500 focus-within:bg-white`}
      >
        <input
          ref={inputRef}
          id={id}
          type="date"
          value={value}
          min={min}
          max={max}
          onClick={(e) => {
            e.stopPropagation();
            openPicker();
          }}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full h-full bg-transparent px-2.5 text-xs font-medium outline-none cursor-pointer ${
            value ? 'pr-7' : 'pr-2'
          } [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-70 hover:[&::-webkit-calendar-picker-indicator]:opacity-100`}
        />
        {value && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            aria-label={`Clear ${label}`}
            className="absolute right-1.5 p-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Compute UTC ISO boundaries for a date preset or custom YYYY-MM-DD range
 * using the user's local calendar day so "Today" matches local midnight-to-midnight.
 */
export function computeDateIsoRange(
  preset: DatePreset,
  customFrom: string,
  customTo: string
): { isoFrom?: string; isoTo?: string } {
  if (preset === 'all') return {};

  const now = new Date();
  let startYmd = customFrom;
  let endYmd = customTo;

  if (preset === 'today') {
    startYmd = formatLocalYMD(now);
    endYmd = startYmd;
  } else if (preset === 'yesterday') {
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    startYmd = formatLocalYMD(yest);
    endYmd = startYmd;
  } else if (preset === 'last_7_days') {
    const start = new Date(now);
    start.setDate(now.getDate() - 6);
    startYmd = formatLocalYMD(start);
    endYmd = formatLocalYMD(now);
  } else if (preset === 'last_30_days') {
    const start = new Date(now);
    start.setDate(now.getDate() - 29);
    startYmd = formatLocalYMD(start);
    endYmd = formatLocalYMD(now);
  } else if (preset === 'this_month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    startYmd = formatLocalYMD(start);
    endYmd = formatLocalYMD(now);
  }

  const out: { isoFrom?: string; isoTo?: string } = {};
  if (startYmd && /^\d{4}-\d{2}-\d{2}$/.test(startYmd)) {
    const [y, m, d] = startYmd.split('-').map(Number);
    out.isoFrom = new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();
  }
  if (endYmd && /^\d{4}-\d{2}-\d{2}$/.test(endYmd)) {
    const [y, m, d] = endYmd.split('-').map(Number);
    out.isoTo = new Date(y, m - 1, d, 23, 59, 59, 999).toISOString();
  }
  return out;
}

interface SearchableDropdownProps {
  id: string;
  label: string;
  placeholder: string;
  allLabel: string;
  value: string;
  options: { value: string; label: string }[];
  icon: React.ReactNode;
  allowCustomText?: boolean;
  onChange: (value: string) => void;
}

function SearchableDropdown({
  id,
  label,
  placeholder,
  allLabel,
  value,
  options,
  icon,
  allowCustomText = true,
  onChange,
}: SearchableDropdownProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const selectedOption = options.find((o) => o.value.toLowerCase() === value.toLowerCase());
  const displayLabel = value ? selectedOption?.label || value : allLabel;

  const trimmedQuery = query.trim().toLowerCase();
  const filteredOptions = trimmedQuery
    ? options.filter(
      (o) =>
        o.label.toLowerCase().includes(trimmedQuery) ||
        o.value.toLowerCase().includes(trimmedQuery)
    )
    : options;

  return (
    <div className="relative" ref={containerRef}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <button
        id={id}
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((prev) => !prev);
          setQuery('');
        }}
        className={`h-10 px-3 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-2xs max-w-[210px] ${value
          ? 'bg-teal-50/90 border-teal-300 text-teal-800'
          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
          } ${open ? 'ring-2 ring-teal-500/20 border-teal-400' : ''}`}
      >
        <span className={value ? 'text-teal-600 shrink-0' : 'text-slate-400 shrink-0'}>{icon}</span>
        <span className="truncate">{value ? displayLabel : label}</span>
        {value ? (
          <span
            role="button"
            tabIndex={0}
            aria-label={`Clear ${label}`}
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
              setOpen(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.stopPropagation();
                e.preventDefault();
                onChange('');
                setOpen(false);
              }
            }}
            className="ml-0.5 p-0.5 rounded-full hover:bg-teal-200/70 text-teal-700"
          >
            <X className="w-3 h-3" />
          </span>
        ) : (
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${open ? 'rotate-180 text-teal-600' : ''
              }`}
          />
        )}
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1.5 w-72 sm:w-80 bg-white border border-slate-200 rounded-xl shadow-xl z-50 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
          {/* Search Bar & Quick Actions (Mail Sender Style) */}
          <div className="p-2.5 border-b border-slate-100 bg-slate-50/60">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && allowCustomText && query.trim()) {
                    e.preventDefault();
                    onChange(query.trim());
                    setOpen(false);
                  }
                }}
                placeholder={placeholder}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="w-full pl-8 pr-7 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-500 focus:ring-1 focus:ring-teal-500"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={`Clear ${label} search`}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-slate-200/60 text-[11px] font-semibold">
              <span className="text-slate-500">
                {value ? 1 : 0} of {options.length} selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    setOpen(false);
                  }}
                  className="text-teal-600 hover:text-teal-700 hover:underline cursor-pointer"
                >
                  {allLabel}
                </button>
                <span className="text-slate-300">•</span>
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    setQuery('');
                  }}
                  disabled={!value}
                  className="text-slate-500 hover:text-slate-700 disabled:opacity-40 disabled:hover:no-underline hover:underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
          </div>

          {/* Options List (Mail Sender Style) */}
          <div className="max-h-60 overflow-y-auto p-1 divide-y divide-slate-50">
            {filteredOptions.map((opt) => {
              const isSelected = value.toLowerCase() === opt.value.toLowerCase();
              return (
                <div
                  key={opt.value}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onChange(opt.value);
                      setOpen(false);
                    }
                  }}
                  className={`flex items-center justify-between px-3 py-2 rounded-lg cursor-pointer transition-colors text-xs select-none ${isSelected
                    ? 'bg-teal-50/70 text-teal-950 font-semibold'
                    : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  title={opt.label}
                >
                  <div className="flex items-center gap-2.5 truncate pr-2">
                    <div
                      className={`w-4 h-4 rounded border flex items-center justify-center transition-colors shrink-0 ${isSelected
                        ? 'bg-teal-600 border-teal-600 text-white'
                        : 'border-slate-300 bg-white'
                        }`}
                    >
                      {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                    </div>
                    <span className="truncate">{opt.label}</span>
                  </div>
                </div>
              );
            })}
            {allowCustomText &&
              query.trim() &&
              !filteredOptions.some((o) => o.value.toLowerCase() === trimmedQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    onChange(query.trim());
                    setOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-teal-600 hover:bg-teal-50 cursor-pointer"
                >
                  Filter by &ldquo;{query.trim()}&rdquo;
                </button>
              )}
            {filteredOptions.length === 0 && !allowCustomText && (
              <div className="p-4 text-center text-xs text-slate-400">No matches found</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function LeadsFilterBar({
  searchQuery,
  onSearchChange,
  datePreset,
  dateFrom,
  dateTo,
  onDateChange,
  leadSource,
  onLeadSourceChange,
  lifecycleStatus = 'all',
  onLifecycleStatusChange,
  duplicateFilter = 'all',
  onDuplicateFilterChange,
  location,
  onLocationChange,
  category,
  onCategoryChange,
  hasWebsite = 'all',
  onHasWebsiteChange,
  hasPhone = 'all',
  onHasPhoneChange,
  assignedTo,
  onAssignedToChange,
  isAdmin,
  usersList,
  filterOptions,
  sortBy,
  sortOrder,
  onSortByChange,
  onSortOrderToggle,
  viewMode,
  onViewModeChange,
  totalLeads,
  isLoading,
  onClearAll,
  activeSessionLabel,
  onClearSession,
}: LeadsFilterBarProps) {
  const baseId = useId();
  const [dateOpen, setDateOpen] = useState(false);
  const dateRef = useRef<HTMLDivElement>(null);

  const [advancedOpen, setAdvancedOpen] = useState(false);
  const advancedDialogRef = useRef<HTMLDialogElement>(null);
  const [draftHasWebsite, setDraftHasWebsite] = useState<HasFilterValue>(hasWebsite);
  const [draftHasPhone, setDraftHasPhone] = useState<HasFilterValue>(hasPhone);
  const [draftCategory, setDraftCategory] = useState<string>(category);

  const openAdvancedDialog = () => {
    setDraftHasWebsite(hasWebsite);
    setDraftHasPhone(hasPhone);
    setDraftCategory(category);
    setAdvancedOpen(true);
    advancedDialogRef.current?.showModal();
  };

  const closeAdvancedDialog = () => {
    advancedDialogRef.current?.close();
  };

  const applyAdvancedFilters = () => {
    onHasWebsiteChange?.(draftHasWebsite);
    onHasPhoneChange?.(draftHasPhone);
    onCategoryChange(draftCategory);
    closeAdvancedDialog();
  };

  const resetDraftAdvancedFilters = () => {
    setDraftHasWebsite('all');
    setDraftHasPhone('all');
    setDraftCategory('');
  };

  // Fallback light-dismiss for browsers without <dialog closedby="any"> support
  useEffect(() => {
    const dialog = advancedDialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    let pressedOutside = false;
    const handlePointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  useEffect(() => {
    if (!dateOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (dateRef.current && !dateRef.current.contains(e.target as Node)) {
        setDateOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDateOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [dateOpen]);

  const categoryOptions = (filterOptions?.categories || []).map((cat) => ({
    value: cat,
    label: cat,
  }));

  const userOptions = React.useMemo(() => {
    const list: { value: string; label: string }[] = [
      { value: 'unassigned', label: 'Unassigned Leads Only' },
    ];
    for (const u of usersList || []) {
      if (!u) continue;
      const val = u.email || u.id;
      if (!val) continue;
      list.push({
        value: val,
        label: u.full_name ? `${u.full_name} (${u.email})` : u.email,
      });
    }
    return list;
  }, [usersList]);

  const selectedUserLabel = React.useMemo(() => {
    if (!assignedTo) return '';
    if (assignedTo.toLowerCase() === 'unassigned') return 'Unassigned';
    const found = usersList.find(
      (u) =>
        u.email?.toLowerCase() === assignedTo.toLowerCase() || u.id === assignedTo
    );
    return found?.full_name || found?.email || assignedTo;
  }, [assignedTo, usersList]);

  const dateDisplayLabel = React.useMemo(() => {
    if (datePreset === 'all') return 'Date Range';
    if (datePreset === 'custom') {
      if (dateFrom && dateTo) return `${formatPrettyDate(dateFrom)} – ${formatPrettyDate(dateTo)}`;
      if (dateFrom) return `From ${formatPrettyDate(dateFrom)}`;
      if (dateTo) return `Until ${formatPrettyDate(dateTo)}`;
      return 'Custom Date';
    }
    return DATE_PRESET_LABELS[datePreset];
  }, [datePreset, dateFrom, dateTo]);

  const hasLocationFilter = Boolean(
    location.state || location.district || location.city || location.area
  );
  const locationChipLabel = [
    location.state,
    location.district,
    location.city,
    location.area,
  ]
    .filter(Boolean)
    .join(' › ');

  const isDateActive = datePreset !== 'all' || Boolean(dateFrom || dateTo);
  const advancedActiveCount =
    (hasWebsite !== 'all' ? 1 : 0) +
    (hasPhone !== 'all' ? 1 : 0) +
    (category ? 1 : 0);
  const hasAnyFilter =
    Boolean(searchQuery.trim()) ||
    isDateActive ||
    leadSource !== 'all' ||
    lifecycleStatus !== 'all' ||
    duplicateFilter !== 'all' ||
    hasLocationFilter ||
    Boolean(category) ||
    hasWebsite !== 'all' ||
    hasPhone !== 'all' ||
    Boolean(isAdmin && assignedTo) ||
    Boolean(activeSessionLabel);

  return (
    <search aria-label="Filter and search leads" className="space-y-3">
      {/* ROW 1: Prominent Global Smart Search + Lead Source Switcher + Sort & View */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
        {/* Global Smart Search */}
        <div className="relative flex-1 min-w-0">
          <label htmlFor={`${baseId}-search`} className="sr-only">
            Search leads across business name, contact person, phone, email, city, state, area, or category
          </label>
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            id={`${baseId}-search`}
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search by business name, contact, phone, email, city, state, area, or category..."
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="w-full h-11 pl-10 pr-10 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/25 focus-visible:border-blue-500 transition-all shadow-2xs"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Lead Source Segmented Control */}
        <div
          role="group"
          aria-label="Lead source filter"
          className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 shrink-0 self-start lg:self-auto"
        >
          <button
            type="button"
            onClick={() => onLeadSourceChange('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${leadSource === 'all'
              ? 'bg-white text-slate-900 shadow-2xs'
              : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>All Leads</span>
          </button>
          <button
            type="button"
            onClick={() => onLeadSourceChange('manual')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${leadSource === 'manual'
              ? 'bg-white text-blue-700 shadow-2xs'
              : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Manual</span>
          </button>
          <button
            type="button"
            onClick={() => onLeadSourceChange('auto')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${leadSource === 'auto'
              ? 'bg-white text-violet-700 shadow-2xs'
              : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Auto LeadFinder</span>
          </button>
        </div>

        {/* Sort & View Controls */}
        <div className="flex items-center gap-2 shrink-0 justify-between sm:justify-end">
          <div className="flex items-center bg-white border border-slate-200 rounded-xl shadow-2xs h-10 px-2.5 gap-1.5">
            <label htmlFor={`${baseId}-sort`} className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
              Sort
            </label>
            <select
              id={`${baseId}-sort`}
              value={sortBy}
              onChange={(e) => onSortByChange(e.target.value)}
              className="bg-transparent font-semibold text-slate-700 outline-none text-xs cursor-pointer pr-1"
            >
              <option value="created_at">Date Added</option>
              <option value="google_rating">Google Rating</option>
              <option value="review_count">Reviews</option>
              <option value="name">Business Name</option>
              <option value="category">Category</option>
              <option value="status">Status</option>
            </select>
            <button
              type="button"
              onClick={onSortOrderToggle}
              title={sortOrder === -1 ? 'Descending (click to switch)' : 'Ascending (click to switch)'}
              aria-label="Toggle sort direction"
              className="p-1 text-slate-500 hover:text-blue-600 hover:bg-slate-100 rounded-md cursor-pointer transition-colors"
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 shrink-0 h-10">
            <button
              type="button"
              onClick={() => onViewModeChange('list')}
              className={`p-1.5 rounded-lg transition-all cursor-pointer ${viewMode === 'list' ? 'bg-white text-blue-600 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              title="Table View"
              aria-label="Table View"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => onViewModeChange('grid')}
              className={`p-1.5 rounded-lg transition-all cursor-pointer ${viewMode === 'grid' ? 'bg-white text-blue-600 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              title="Grid View"
              aria-label="Grid View"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="14" width="7" height="7" rx="1" />
                <rect x="3" y="14" width="7" height="7" rx="1" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* ROW 2: Primary Filter Toolbar + Advanced Filters Toggle */}
      <div className="relative bg-white/95 border border-slate-200 rounded-2xl px-3.5 py-2.5 shadow-2xs space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Lifecycle Status Filter */}
          {onLifecycleStatusChange && (
            <select
              aria-label="Filter by lead status"
              value={lifecycleStatus}
              onChange={(e) => onLifecycleStatusChange(e.target.value as LifecycleStatusFilter)}
              className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
            >
              <option value="all">Lead Status: All</option>
              <option value="discovered">Discovered</option>
              <option value="enriched">Enriched</option>
              <option value="qualified">Qualified</option>
              <option value="contacted">Contacted</option>
              <option value="excluded">Excluded</option>
            </select>
          )}

          {/* Business Category / Keyword Filter */}
          <SearchableDropdown
            id={`${baseId}-category`}
            label="Category"
            placeholder="Search category or keyword..."
            allLabel="All Categories"
            value={category}
            options={categoryOptions}
            icon={<Tag className="w-3.5 h-3.5" />}
            allowCustomText
            onChange={onCategoryChange}
          />

          {/* Hierarchical Location Filter (State -> District -> City -> Area) */}
          <HierarchicalLocationDropdown
            value={location}
            onChange={onLocationChange}
          />

          {/* Date Range Popover (directly visible) */}
          <div className="relative" ref={dateRef}>
            <button
              type="button"
              aria-expanded={dateOpen}
              onClick={() => setDateOpen((prev) => !prev)}
              className={`h-10 px-3 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-2xs ${isDateActive
                ? 'bg-blue-50/90 border-blue-300 text-blue-700'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
            >
              <Calendar className={`w-3.5 h-3.5 ${isDateActive ? 'text-blue-600' : 'text-slate-400'}`} />
              <span>{dateDisplayLabel}</span>
              {isDateActive ? (
                <span
                  role="button"
                  tabIndex={0}
                  aria-label="Clear date filter"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDateChange('all', '', '');
                    setDateOpen(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.stopPropagation();
                      e.preventDefault();
                      onDateChange('all', '', '');
                      setDateOpen(false);
                    }
                  }}
                  className="ml-0.5 p-0.5 rounded-full hover:bg-blue-200/70 text-blue-600"
                >
                  <X className="w-3 h-3" />
                </span>
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              )}
            </button>

            {dateOpen && (
              <div className="absolute left-0 top-full mt-2 w-80 sm:w-[360px] bg-white border border-slate-200 rounded-2xl shadow-xl z-40 p-4 space-y-3.5 origin-top-left animate-in fade-in zoom-in-95 duration-150">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                      <Calendar className="w-3.5 h-3.5" />
                    </span>
                    <span className="text-xs font-bold text-slate-800">Filter by Date</span>
                  </div>
                  {isDateActive && (
                    <button
                      type="button"
                      onClick={() => onDateChange('all', '', '')}
                      className="text-[11px] font-semibold text-rose-600 hover:text-rose-700 hover:underline cursor-pointer"
                    >
                      Reset
                    </button>
                  )}
                </div>

                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                    Quick Selection
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        'all',
                        'today',
                        'yesterday',
                        'last_7_days',
                        'last_30_days',
                        'this_month',
                      ] as DatePreset[]
                    ).map((preset) => {
                      const isSelected = datePreset === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            onDateChange(preset, '', '');
                            setDateOpen(false);
                          }}
                          className={`px-2.5 py-2 rounded-xl text-xs font-semibold text-left cursor-pointer transition-all flex items-center justify-between active:scale-[0.98] ${
                            isSelected
                              ? 'bg-blue-600 text-white shadow-xs'
                              : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border border-slate-200/60'
                          }`}
                        >
                          <span>{DATE_PRESET_LABELS[preset]}</span>
                          {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Custom Date Range
                    </span>
                    <span className="text-[10px] text-slate-400">Click field to pick</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <DatePickerField
                      id={`${baseId}-date-from`}
                      label="Start Date"
                      value={dateFrom}
                      max={dateTo || undefined}
                      onChange={(val) => {
                        if (!val && !dateTo) {
                          onDateChange('all', '', '');
                        } else {
                          onDateChange('custom', val, dateTo);
                        }
                      }}
                    />
                    <DatePickerField
                      id={`${baseId}-date-to`}
                      label="End Date"
                      value={dateTo}
                      min={dateFrom || undefined}
                      onChange={(val) => {
                        if (!dateFrom && !val) {
                          onDateChange('all', '', '');
                        } else {
                          onDateChange('custom', dateFrom, val);
                        }
                      }}
                    />
                  </div>

                  {(dateFrom || dateTo) && (
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] font-medium text-blue-700 bg-blue-50 px-2.5 py-1 rounded-lg truncate">
                        {dateFrom ? formatPrettyDate(dateFrom) : 'Any'} → {dateTo ? formatPrettyDate(dateTo) : 'Any'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDateOpen(false)}
                        className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer transition-colors shrink-0"
                      >
                        Done
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Duplicate Filter (directly visible) */}
          {onDuplicateFilterChange && (
            <select
              aria-label="Filter by duplicate status"
              value={duplicateFilter}
              onChange={(e) => onDuplicateFilterChange(e.target.value as DuplicateFilter)}
              className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
            >
              <option value="all">Duplicate Status: All</option>
              <option value="unique">Unique Records Only</option>
              <option value="duplicates">Flagged Duplicates</option>
            </select>
          )}

          {/* Assigned To Filter (Admin Only, directly visible) */}
          {isAdmin && (
            <SearchableDropdown
              id={`${baseId}-assigned`}
              label="Assigned To"
              placeholder="Search team member..."
              allLabel="All Team Members"
              value={assignedTo}
              options={userOptions}
              icon={<UserCheck className="w-3.5 h-3.5" />}
              allowCustomText={false}
              onChange={onAssignedToChange}
            />
          )}

          {/* Advance Filters Popup Trigger */}
          <button
            type="button"
            onClick={openAdvancedDialog}
            aria-haspopup="dialog"
            aria-expanded={advancedOpen}
            className={`h-10 px-3.5 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-2xs ${
              advancedActiveCount > 0
                ? 'bg-blue-50/90 border-blue-300 text-blue-700 hover:bg-blue-100/70'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300'
            }`}
          >
            <SlidersHorizontal
              className={`w-3.5 h-3.5 ${
                advancedActiveCount > 0 ? 'text-blue-600' : 'text-slate-400'
              }`}
            />
            <span>Advance Filters</span>
            {advancedActiveCount > 0 && (
              <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-blue-600 text-white text-[10px] font-bold leading-none">
                {advancedActiveCount}
              </span>
            )}
          </button>

          {/* Right Side: Total Count + One-Click Clear All */}
          <div className="flex items-center gap-2.5 ml-auto">
            <div className="text-xs font-medium text-slate-500 px-2" aria-live="polite">
              {isLoading ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200/80 text-blue-700 font-semibold">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                  <span>Filtering leads...</span>
                </span>
              ) : (
                <span>
                  <strong className="font-bold text-slate-900">{totalLeads.toLocaleString()}</strong>{' '}
                  {totalLeads === 1 ? 'lead' : 'leads'}
                </span>
              )}
            </div>

            {hasAnyFilter && (
              <button
                type="button"
                onClick={onClearAll}
                className="h-9 px-3 rounded-xl border border-rose-200 bg-rose-50/80 hover:bg-rose-100 text-rose-700 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear All Filters</span>
              </button>
            )}
          </div>
        </div>

        {/* Filter Loading Progress Bar */}
        {isLoading && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 left-0 right-0 h-[3px] overflow-hidden rounded-b-2xl bg-blue-100/70"
          >
            <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-blue-500 via-teal-400 to-blue-600 animate-filter-bar" />
          </div>
        )}
      </div>

      {/* ROW 3: Active Filter Chips */}
      {hasAnyFilter && (
        <div className="flex flex-wrap items-center gap-2">
          {searchQuery.trim() && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 text-slate-800 border border-slate-200 rounded-lg text-xs font-semibold">
              Search: &ldquo;{searchQuery.trim()}&rdquo;
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Remove search filter"
                className="hover:text-slate-950 p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {isDateActive && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 text-blue-700 border border-blue-200/70 rounded-lg text-xs font-semibold">
              Date: {dateDisplayLabel}
              <button
                type="button"
                onClick={() => onDateChange('all', '', '')}
                aria-label="Remove date filter"
                className="hover:text-blue-900 p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {leadSource !== 'all' && (
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 border rounded-lg text-xs font-semibold ${
                leadSource === 'auto'
                  ? 'bg-violet-50 text-violet-700 border-violet-200/70'
                  : 'bg-teal-50 text-teal-700 border-teal-200/70'
              }`}
            >
              Source: {leadSource === 'auto' ? 'Auto LeadFinder' : 'Manually Added'}
              <button
                type="button"
                onClick={() => onLeadSourceChange('all')}
                aria-label="Remove source filter"
                className={leadSource === 'auto' ? 'hover:text-violet-900 p-0.5 cursor-pointer' : 'hover:text-teal-900 p-0.5 cursor-pointer'}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {lifecycleStatus !== 'all' && onLifecycleStatusChange && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-indigo-50 text-indigo-700 border border-indigo-200/70 rounded-lg text-xs font-semibold">
              Stage: {lifecycleStatus.charAt(0).toUpperCase() + lifecycleStatus.slice(1)}
              <button
                type="button"
                onClick={() => onLifecycleStatusChange('all')}
                aria-label="Remove stage filter"
                className="hover:text-indigo-900 p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {duplicateFilter !== 'all' && onDuplicateFilterChange && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 text-amber-800 border border-amber-200/70 rounded-lg text-xs font-semibold">
              {duplicateFilter === 'duplicates' ? 'Flagged Duplicates' : 'Unique Leads Only'}
              <button
                type="button"
                onClick={() => onDuplicateFilterChange('all')}
                aria-label="Remove duplicate filter"
                className="hover:text-amber-950 p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {hasLocationFilter && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 text-blue-700 border border-blue-200/70 rounded-lg text-xs font-semibold">
              Location: {locationChipLabel}
              <button
                type="button"
                onClick={() => onLocationChange(EMPTY_LOCATION)}
                aria-label="Remove location filter"
                className="hover:text-blue-900 p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {category && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 text-blue-700 border border-blue-200/70 rounded-lg text-xs font-semibold">
              Category: {category}
              <button
                type="button"
                onClick={() => onCategoryChange('')}
                aria-label="Remove category filter"
                className="hover:text-blue-900 p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {hasWebsite !== 'all' && onHasWebsiteChange && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-sky-50 text-sky-700 border border-sky-200/70 rounded-lg text-xs font-semibold">
              Has Website: {hasWebsite === 'yes' ? 'Yes' : 'No'}
              <button
                type="button"
                onClick={() => onHasWebsiteChange('all')}
                aria-label="Remove website filter"
                className="hover:text-sky-900 p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {hasPhone !== 'all' && onHasPhoneChange && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200/70 rounded-lg text-xs font-semibold">
              Has Mobile: {hasPhone === 'yes' ? 'Yes' : 'No'}
              <button
                type="button"
                onClick={() => onHasPhoneChange('all')}
                aria-label="Remove mobile number filter"
                className="hover:text-emerald-900 p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {isAdmin && assignedTo && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-indigo-50 text-indigo-700 border border-indigo-200/70 rounded-lg text-xs font-semibold">
              Assigned: {selectedUserLabel}
              <button
                type="button"
                onClick={() => onAssignedToChange('')}
                aria-label="Remove assigned user filter"
                className="hover:text-indigo-900 p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
          {activeSessionLabel && onClearSession && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-violet-50 text-violet-700 border border-violet-200/70 rounded-lg text-xs font-semibold">
              Campaign: {activeSessionLabel}
              <button
                type="button"
                onClick={onClearSession}
                aria-label="Remove campaign filter"
                className="hover:text-violet-900 p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
        </div>
      )}

      {/* Advance Filters Modal Popup */}
      <dialog
        ref={advancedDialogRef}
        aria-labelledby={`${baseId}-adv-title`}
        onClose={() => setAdvancedOpen(false)}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="m-auto w-[calc(100%-2rem)] max-w-xl rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl open:animate-in open:fade-in open:zoom-in-95 open:duration-150"
      >
        {/* Popup Header */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-100 bg-gradient-to-r from-slate-50/90 via-white to-blue-50/40">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h1
                id={`${baseId}-adv-title`}
                className="text-base font-bold text-slate-900 leading-tight"
              >
                Advance Filters
              </h1>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                Refine leads by website, mobile number, and category
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeAdvancedDialog}
            aria-label="Close advance filters"
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Popup Body: 2-Column Top Row (Has Website | Has Mobile Number) + Centered Bottom Row (By Category) */}
        <div className="p-6 space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Has Website */}
            <div
              className={`rounded-xl border p-4 transition-colors ${
                draftHasWebsite !== 'all'
                  ? 'border-blue-200 bg-blue-50/40'
                  : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <div className="flex items-center gap-2 mb-3">
                <span className="w-7 h-7 rounded-lg bg-white border border-slate-200/80 text-blue-600 flex items-center justify-center shadow-2xs">
                  <Globe className="w-3.5 h-3.5" />
                </span>
                <span className="text-xs font-bold text-slate-800">Has Website</span>
              </div>
              <div
                role="group"
                aria-label="Has Website"
                className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-200/70"
              >
                {(
                  [
                    { value: 'all', label: 'All' },
                    { value: 'yes', label: 'Yes' },
                    { value: 'no', label: 'No' },
                  ] as const
                ).map((opt) => {
                  const active = draftHasWebsite === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDraftHasWebsite(opt.value)}
                      className={`py-1.5 px-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                        active
                          ? opt.value === 'all'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Has Mobile Number */}
            <div
              className={`rounded-xl border p-4 transition-colors ${
                draftHasPhone !== 'all'
                  ? 'border-teal-200 bg-teal-50/40'
                  : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <div className="flex items-center gap-2 mb-3">
                <span className="w-7 h-7 rounded-lg bg-white border border-slate-200/80 text-teal-600 flex items-center justify-center shadow-2xs">
                  <Phone className="w-3.5 h-3.5" />
                </span>
                <span className="text-xs font-bold text-slate-800">Has Mobile Number</span>
              </div>
              <div
                role="group"
                aria-label="Has Mobile Number"
                className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-200/70"
              >
                {(
                  [
                    { value: 'all', label: 'All' },
                    { value: 'yes', label: 'Yes' },
                    { value: 'no', label: 'No' },
                  ] as const
                ).map((opt) => {
                  const active = draftHasPhone === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDraftHasPhone(opt.value)}
                      className={`py-1.5 px-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                        active
                          ? opt.value === 'all'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'bg-teal-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Centered By Category Dropdown */}
          <div className="flex justify-center pt-1">
            <div
              className={`w-full sm:w-80 rounded-xl border p-4 transition-colors ${
                draftCategory
                  ? 'border-indigo-200 bg-indigo-50/40'
                  : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <div className="flex items-center justify-center gap-2 mb-3">
                <span className="w-7 h-7 rounded-lg bg-white border border-slate-200/80 text-indigo-600 flex items-center justify-center shadow-2xs">
                  <Tag className="w-3.5 h-3.5" />
                </span>
                <label
                  htmlFor={`${baseId}-adv-category`}
                  className="text-xs font-bold text-slate-800"
                >
                  By Category
                </label>
              </div>
              <div className="relative">
                <select
                  id={`${baseId}-adv-category`}
                  value={draftCategory}
                  onChange={(e) => setDraftCategory(e.target.value)}
                  className="w-full h-10 appearance-none rounded-xl border border-slate-200 bg-white pl-3.5 pr-9 text-xs font-semibold text-slate-800 shadow-2xs hover:border-slate-300 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 cursor-pointer transition-all"
                >
                  <option value="">All Categories</option>
                  {draftCategory &&
                    !categoryOptions.some(
                      (c) => c.value.toLowerCase() === draftCategory.toLowerCase()
                    ) && (
                      <option value={draftCategory}>{draftCategory}</option>
                    )}
                  {categoryOptions.map((cat) => (
                    <option key={cat.value} value={cat.value}>
                      {cat.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
              </div>
            </div>
          </div>
        </div>

        {/* Popup Footer */}
        <div className="px-6 py-4 bg-slate-50/90 border-t border-slate-100 flex items-center justify-between gap-3 rounded-b-2xl">
          <button
            type="button"
            onClick={resetDraftAdvancedFilters}
            disabled={draftHasWebsite === 'all' && draftHasPhone === 'all' && !draftCategory}
            className="h-9 px-3 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-40 disabled:hover:bg-transparent transition-colors flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={closeAdvancedDialog}
              className="h-9 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={applyAdvancedFilters}
              className="h-9 px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
            >
              Apply Filters
            </button>
          </div>
        </div>
      </dialog>
    </search>
  );
}
