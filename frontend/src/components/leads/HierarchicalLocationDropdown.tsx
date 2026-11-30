'use client';

import React, { useState, useRef, useEffect, useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  MapPin,
  ChevronDown,
  ChevronRight,
  ArrowLeft,
  Search,
  X,
  Loader2,
  AlertCircle,
  Check,
} from 'lucide-react';
import api from '@/src/lib/axios';

export interface LocationSelection {
  state: string;
  district: string;
  city: string;
  area: string;
}

export const EMPTY_LOCATION: LocationSelection = {
  state: '',
  district: '',
  city: '',
  area: '',
};

type HierarchyLevel = 'state' | 'district' | 'city' | 'area';

interface LocationItem {
  name: string;
  count: number;
}

interface HierarchicalLocationDropdownProps {
  value: LocationSelection;
  onChange: (next: LocationSelection) => void;
}

const LEVEL_TITLES: Record<HierarchyLevel, string> = {
  state: 'Select State',
  district: 'Select District',
  city: 'Select City',
  area: 'Select Area / Locality',
};

const LEVEL_SEARCH_PLACEHOLDERS: Record<HierarchyLevel, string> = {
  state: 'Search states...',
  district: 'Search districts...',
  city: 'Search cities...',
  area: 'Search areas or localities...',
};

export default function HierarchicalLocationDropdown({
  value,
  onChange,
}: HierarchicalLocationDropdownProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  // Determine the current drill-down level inside the dropdown based on what's selected
  const currentLevel: HierarchyLevel = !value.state
    ? 'state'
    : !value.district
      ? 'district'
      : !value.city
        ? 'city'
        : 'area';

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

  const {
    data,
    isLoading,
    isError,
    refetch,
  } = useQuery<{ level: HierarchyLevel; items: LocationItem[] }>({
    queryKey: ['leadLocationHierarchy', value.state, value.district, value.city],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (value.state) params.append('state', value.state);
      if (value.district) params.append('district', value.district);
      if (value.city) params.append('city', value.city);
      const res = await api.get(`/leads/location-hierarchy?${params.toString()}`);
      return res.data;
    },
    enabled: open,
    staleTime: 60000,
  });

  const items = data?.items || [];
  const trimmedSearch = search.trim().toLowerCase();
  const filteredItems = trimmedSearch
    ? items.filter((item) => item.name.toLowerCase().includes(trimmedSearch))
    : items;

  const hasSelection = Boolean(value.state || value.district || value.city || value.area);

  const buttonLabel = React.useMemo(() => {
    const parts = [value.area, value.city, value.district, value.state].filter(Boolean);
    if (parts.length === 0) return 'Location';
    // Show the most specific selection + parent for quick scanning
    if (parts.length === 1) return parts[0];
    return `${parts[0]}, ${parts[parts.length - 1]}`;
  }, [value]);

  const handleBack = () => {
    setSearch('');
    if (value.area) {
      onChange({ ...value, area: '' });
    } else if (value.city) {
      onChange({ ...value, city: '', area: '' });
    } else if (value.district) {
      onChange({ ...value, district: '', city: '', area: '' });
    } else if (value.state) {
      onChange(EMPTY_LOCATION);
    }
  };

  const handleSelectItem = (itemName: string) => {
    setSearch('');
    if (currentLevel === 'state') {
      onChange({ state: itemName, district: '', city: '', area: '' });
    } else if (currentLevel === 'district') {
      onChange({ ...value, district: itemName, city: '', area: '' });
    } else if (currentLevel === 'city') {
      onChange({ ...value, city: itemName, area: '' });
    } else {
      onChange({ ...value, area: itemName });
      setOpen(false);
    }
  };

  const currentParentName = value.city || value.district || value.state;

  return (
    <div className="relative" ref={containerRef}>
      <label htmlFor={id} className="sr-only">
        Location Hierarchy Filter
      </label>
      <button
        id={id}
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((prev) => !prev);
          setSearch('');
        }}
        className={`h-10 px-3 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-2xs max-w-[240px] ${
          hasSelection
            ? 'bg-teal-50/90 border-teal-300 text-teal-800'
            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
        } ${open ? 'ring-2 ring-teal-500/20 border-teal-400' : ''}`}
        title={
          hasSelection
            ? [value.state, value.district, value.city, value.area].filter(Boolean).join(' › ')
            : 'Filter by State, District, City, Area'
        }
      >
        <MapPin className={`w-3.5 h-3.5 shrink-0 ${hasSelection ? 'text-teal-600' : 'text-slate-400'}`} />
        <span className="truncate">{buttonLabel}</span>
        {hasSelection ? (
          <span
            role="button"
            tabIndex={0}
            aria-label="Clear location filter"
            onClick={(e) => {
              e.stopPropagation();
              onChange(EMPTY_LOCATION);
              setOpen(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.stopPropagation();
                e.preventDefault();
                onChange(EMPTY_LOCATION);
                setOpen(false);
              }
            }}
            className="ml-0.5 p-0.5 rounded-full hover:bg-teal-200/70 text-teal-700"
          >
            <X className="w-3 h-3" />
          </span>
        ) : (
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
              open ? 'rotate-180 text-teal-600' : ''
            }`}
          />
        )}
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1.5 w-80 bg-white border border-slate-200 rounded-xl shadow-xl z-50 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
          {/* Header: Back + Level Title */}
          {value.state && (
            <div className="px-3 py-2 bg-slate-50/80 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={handleBack}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0 transition-colors"
                >
                  <ArrowLeft className="w-3 h-3" />
                  <span>Back</span>
                </button>
                <span className="text-xs font-bold text-slate-800 truncate">
                  {LEVEL_TITLES[currentLevel]}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onChange(EMPTY_LOCATION);
                  setSearch('');
                }}
                className="text-[11px] font-semibold text-teal-600 hover:text-teal-700 hover:underline cursor-pointer shrink-0"
              >
                Reset
              </button>
            </div>
          )}

          {/* Breadcrumb Path */}
          {value.state && (
            <div className="px-3 py-1.5 bg-teal-50/40 border-b border-slate-100 flex flex-wrap items-center gap-1 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  onChange(EMPTY_LOCATION);
                  setSearch('');
                }}
                className="text-slate-500 hover:text-teal-600 font-medium cursor-pointer"
              >
                All
              </button>
              <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
              <button
                type="button"
                onClick={() => {
                  onChange({ state: value.state, district: '', city: '', area: '' });
                  setSearch('');
                }}
                className={`font-semibold cursor-pointer truncate max-w-[90px] ${
                  !value.district ? 'text-teal-700' : 'text-slate-600 hover:text-teal-600'
                }`}
                title={value.state}
              >
                {value.state}
              </button>
              {value.district && (
                <>
                  <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                  <button
                    type="button"
                    onClick={() => {
                      onChange({ ...value, city: '', area: '' });
                      setSearch('');
                    }}
                    className={`font-semibold cursor-pointer truncate max-w-[90px] ${
                      !value.city ? 'text-teal-700' : 'text-slate-600 hover:text-teal-600'
                    }`}
                    title={value.district}
                  >
                    {value.district}
                  </button>
                </>
              )}
              {value.city && (
                <>
                  <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                  <button
                    type="button"
                    onClick={() => {
                      onChange({ ...value, area: '' });
                      setSearch('');
                    }}
                    className={`font-semibold cursor-pointer truncate max-w-[90px] ${
                      !value.area ? 'text-teal-700' : 'text-slate-600 hover:text-teal-600'
                    }`}
                    title={value.city}
                  >
                    {value.city}
                  </button>
                </>
              )}
              {value.area && (
                <>
                  <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="font-semibold text-teal-700 truncate max-w-[90px]" title={value.area}>
                    {value.area}
                  </span>
                </>
              )}
            </div>
          )}

          {/* Search Bar & Quick Actions (Mail Sender Style) */}
          <div className="p-2.5 border-b border-slate-100 bg-slate-50/60">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={LEVEL_SEARCH_PLACEHOLDERS[currentLevel]}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="w-full pl-8 pr-7 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-500 focus:ring-1 focus:ring-teal-500"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear location search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-slate-200/60 text-[11px] font-semibold">
              <span className="text-slate-500">
                {currentLevel === 'area' && value.area ? 1 : 0} of {items.length} selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (currentParentName) {
                      setOpen(false);
                    } else {
                      onChange(EMPTY_LOCATION);
                      setOpen(false);
                    }
                  }}
                  className="text-teal-600 hover:text-teal-700 hover:underline cursor-pointer"
                >
                  {currentParentName ? `All in ${currentParentName}` : 'All Locations'}
                </button>
                <span className="text-slate-300">•</span>
                <button
                  type="button"
                  onClick={() => {
                    onChange(EMPTY_LOCATION);
                    setSearch('');
                  }}
                  disabled={!hasSelection}
                  className="text-slate-500 hover:text-slate-700 disabled:opacity-40 disabled:hover:no-underline hover:underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
          </div>

          {/* Options List (Mail Sender Style) */}
          <div className="max-h-60 overflow-y-auto p-1 divide-y divide-slate-50">
            {isLoading ? (
              <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
                <span>Loading {currentLevel}s...</span>
              </div>
            ) : isError ? (
              <div className="py-5 px-3 text-center space-y-2">
                <AlertCircle className="w-5 h-5 text-rose-400 mx-auto" />
                <p className="text-xs text-slate-500">Failed to load {currentLevel}s.</p>
                <button
                  type="button"
                  onClick={() => refetch()}
                  className="px-3 py-1 bg-teal-600 text-white rounded-lg text-[11px] font-semibold hover:bg-teal-700 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="py-5 px-3 text-center space-y-1.5">
                <p className="text-xs text-slate-500">
                  {trimmedSearch
                    ? `No ${currentLevel}s matching "${search.trim()}"`
                    : `No ${currentLevel}s available for this selection`}
                </p>
                {currentParentName && !trimmedSearch && (
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="text-[11px] font-semibold text-teal-600 hover:underline cursor-pointer"
                  >
                    Filter by {currentParentName}
                  </button>
                )}
              </div>
            ) : (
              filteredItems.map((item) => {
                const isSelectedArea =
                  currentLevel === 'area' &&
                  value.area.toLowerCase() === item.name.toLowerCase();
                return (
                  <div
                    key={item.name}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleSelectItem(item.name)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectItem(item.name);
                      }
                    }}
                    className={`flex items-center justify-between px-3 py-2 rounded-lg cursor-pointer transition-colors text-xs select-none ${
                      isSelectedArea
                        ? 'bg-teal-50/70 text-teal-950 font-semibold'
                        : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 truncate pr-2">
                      <div
                        className={`w-4 h-4 rounded border flex items-center justify-center transition-colors shrink-0 ${
                          isSelectedArea
                            ? 'bg-teal-600 border-teal-600 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {isSelectedArea && <Check className="w-3 h-3 stroke-[3]" />}
                      </div>
                      <span className="truncate">📍 {item.name}</span>
                    </div>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full shrink-0 font-medium ${
                          isSelectedArea
                            ? 'bg-teal-100/80 text-teal-800'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {item.count.toLocaleString()} leads
                      </span>
                      {currentLevel !== 'area' && (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
