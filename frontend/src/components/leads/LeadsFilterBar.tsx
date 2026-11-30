'use client';

import React, { useState, useRef, useEffect, useId } from 'react';
import {
  Search,
  X,
  Calendar,
  Tag,
  CheckCircle2,
  UserCheck,
  RotateCcw,
  ChevronDown,
  ArrowUpDown,
  Sparkles,
  UserPlus,
  Layers,
} from 'lucide-react';
import HierarchicalLocationDropdown, {
  EMPTY_LOCATION,
  LocationSelection,
} from './HierarchicalLocationDropdown';

export type LeadSourceFilter = 'all' | 'manual' | 'auto';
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
  location: LocationSelection;
  onLocationChange: (value: LocationSelection) => void;
  category: string;
  onCategoryChange: (value: string) => void;
  status: string;
  onStatusChange: (value: string) => void;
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

const DEFAULT_STATUS_OPTIONS = [
  { value: 'new', label: 'New' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'interested', label: 'Interested' },
  { value: 'qualified', label: 'Qualified' },
  { value: 'converted', label: 'Converted' },
];

function formatLocalYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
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
        className={`h-10 px-3 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-2xs max-w-[210px] ${
          value
            ? 'bg-blue-50/90 border-blue-300 text-blue-700'
            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
        }`}
      >
        <span className={value ? 'text-blue-600 shrink-0' : 'text-slate-400 shrink-0'}>{icon}</span>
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
            className="ml-0.5 p-0.5 rounded-full hover:bg-blue-200/70 text-blue-600"
          >
            <X className="w-3 h-3" />
          </span>
        ) : (
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        )}
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1.5 w-64 bg-white border border-slate-200 rounded-xl shadow-xl z-40 p-2 space-y-1.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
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
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>
          <div className="max-h-52 overflow-y-auto space-y-0.5">
            <button
              type="button"
              onClick={() => {
                onChange('');
                setOpen(false);
              }}
              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                !value ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              {allLabel}
            </button>
            {filteredOptions.map((opt) => {
              const isSelected = value.toLowerCase() === opt.value.toLowerCase();
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs truncate cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-blue-50 text-blue-700 font-semibold'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                  title={opt.label}
                >
                  {opt.label}
                </button>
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
                  className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold text-blue-600 hover:bg-blue-50 cursor-pointer"
                >
                  Filter by &ldquo;{query.trim()}&rdquo;
                </button>
              )}
            {filteredOptions.length === 0 && !allowCustomText && (
              <div className="px-2.5 py-2 text-xs text-slate-400 text-center">No matches found</div>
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
  location,
  onLocationChange,
  category,
  onCategoryChange,
  status,
  onStatusChange,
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

  const statusOptions = React.useMemo(() => {
    const merged = [...DEFAULT_STATUS_OPTIONS];
    const seen = new Set(merged.map((s) => s.value.toLowerCase()));
    for (const s of filterOptions?.statuses || []) {
      const clean = s.trim();
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        merged.push({
          value: clean,
          label: clean.charAt(0).toUpperCase() + clean.slice(1),
        });
      }
    }
    return merged;
  }, [filterOptions?.statuses]);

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
      if (dateFrom && dateTo) return `${dateFrom} to ${dateTo}`;
      if (dateFrom) return `From ${dateFrom}`;
      if (dateTo) return `Until ${dateTo}`;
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
  const hasAnyFilter =
    Boolean(searchQuery.trim()) ||
    isDateActive ||
    leadSource !== 'all' ||
    hasLocationFilter ||
    Boolean(category) ||
    Boolean(status) ||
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
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
              leadSource === 'all'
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
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
              leadSource === 'manual'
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
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
              leadSource === 'auto'
                ? 'bg-white text-teal-700 shadow-2xs'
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
              className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                viewMode === 'list' ? 'bg-white text-blue-600 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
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
              className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                viewMode === 'grid' ? 'bg-white text-blue-600 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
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

      {/* ROW 2: Compact Secondary Filter Bar */}
      <div className="bg-white/90 border border-slate-200 rounded-2xl px-3.5 py-2.5 shadow-2xs flex flex-wrap items-center gap-2.5">
        {/* Date Range Popover */}
        <div className="relative" ref={dateRef}>
          <button
            type="button"
            aria-expanded={dateOpen}
            onClick={() => setDateOpen((prev) => !prev)}
            className={`h-10 px-3 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-2xs ${
              isDateActive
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
            <div className="absolute left-0 top-full mt-1.5 w-72 sm:w-80 bg-white border border-slate-200 rounded-2xl shadow-xl z-40 p-3.5 space-y-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Quick Date Selection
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
                ).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      onDateChange(preset, '', '');
                      setDateOpen(false);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold text-left cursor-pointer transition-colors ${
                      datePreset === preset
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {DATE_PRESET_LABELS[preset]}
                  </button>
                ))}
              </div>

              <div className="pt-2.5 border-t border-slate-100 space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Custom Date Range
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor={`${baseId}-date-from`}
                      className="block text-[11px] font-medium text-slate-500 mb-1"
                    >
                      Start Date
                    </label>
                    <input
                      id={`${baseId}-date-from`}
                      type="date"
                      value={dateFrom}
                      max={dateTo || undefined}
                      onChange={(e) => {
                        onDateChange('custom', e.target.value, dateTo);
                      }}
                      className="w-full px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`${baseId}-date-to`}
                      className="block text-[11px] font-medium text-slate-500 mb-1"
                    >
                      End Date
                    </label>
                    <input
                      id={`${baseId}-date-to`}
                      type="date"
                      value={dateTo}
                      min={dateFrom || undefined}
                      onChange={(e) => {
                        onDateChange('custom', dateFrom, e.target.value);
                      }}
                      className="w-full px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Hierarchical Location Filter (State -> District -> City -> Area) */}
        <HierarchicalLocationDropdown
          value={location}
          onChange={onLocationChange}
        />

        {/* Business Category Filter */}
        <SearchableDropdown
          id={`${baseId}-category`}
          label="Category"
          placeholder="Search business category..."
          allLabel="All Categories"
          value={category}
          options={categoryOptions}
          icon={<Tag className="w-3.5 h-3.5" />}
          allowCustomText
          onChange={onCategoryChange}
        />

        {/* Lead Status Filter */}
        <div className="relative flex items-center">
          <label htmlFor={`${baseId}-status`} className="sr-only">
            Lead Status
          </label>
          <CheckCircle2
            className={`w-3.5 h-3.5 absolute left-3 pointer-events-none ${
              status ? 'text-blue-600' : 'text-slate-400'
            }`}
          />
          <select
            id={`${baseId}-status`}
            value={status}
            onChange={(e) => onStatusChange(e.target.value)}
            className={`h-10 pl-8 pr-7 rounded-xl border text-xs font-semibold outline-none cursor-pointer transition-all shadow-2xs appearance-none ${
              status
                ? 'bg-blue-50/90 border-blue-300 text-blue-700'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <option value="">All Statuses</option>
            {statusOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 pointer-events-none" />
        </div>

        {/* Assigned To Filter (Admin Only) */}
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

        {/* Right Side: Total Count + One-Click Clear All */}
        <div className="flex items-center gap-2.5 ml-auto">
          <div className="text-xs font-medium text-slate-500 px-2" aria-live="polite">
            {isLoading ? (
              <span>Filtering leads...</span>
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
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-teal-50 text-teal-700 border border-teal-200/70 rounded-lg text-xs font-semibold">
              Source: {leadSource === 'auto' ? 'Auto LeadFinder' : 'Manually Added'}
              <button
                type="button"
                onClick={() => onLeadSourceChange('all')}
                aria-label="Remove source filter"
                className="hover:text-teal-900 p-0.5 cursor-pointer"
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
          {status && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 text-blue-700 border border-blue-200/70 rounded-lg text-xs font-semibold">
              Status: {statusOptions.find((s) => s.value.toLowerCase() === status.toLowerCase())?.label || status}
              <button
                type="button"
                onClick={() => onStatusChange('')}
                aria-label="Remove status filter"
                className="hover:text-blue-900 p-0.5 cursor-pointer"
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
    </search>
  );
}
