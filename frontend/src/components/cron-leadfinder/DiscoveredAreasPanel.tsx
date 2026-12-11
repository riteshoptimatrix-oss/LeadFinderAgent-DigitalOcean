'use client';

import { useState, useMemo, useEffect } from 'react';
import {
  MapPin,
  Loader2,
  RefreshCw,
  Search,
  AlertCircle,
  X,
  LayoutGrid,
  Tags,
  Copy,
  Check,
  ChevronDown,
} from 'lucide-react';
import { cn } from '@/src/lib/utils';

export interface DiscoveredAreasData {
  country: string;
  country_code?: string;
  state: string;
  state_code?: string;
  city: string;
  areas: string[];
  total_areas: number;
  updated_at?: string;
}

interface DiscoveredAreasPanelProps {
  data: DiscoveredAreasData | null;
  isLoadingInitial: boolean;
  isDiscovering: boolean;
  discoveringCity?: string;
  error: string | null;
  onRetry: () => void;
  selectedAreas?: string[] | null;
  onSelectionChange?: (next: string[] | null) => void;
}

const INITIAL_VISIBLE_COUNT = 120;
const LOAD_MORE_STEP = 200;

function HighlightMatch({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return <>{text}</>;

  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + q.length);
  const after = text.slice(idx + q.length);

  return (
    <>
      {before}
      <mark className="bg-blue-100 text-blue-900 rounded px-0.5 font-semibold">
        {match}
      </mark>
      {after}
    </>
  );
}

export default function DiscoveredAreasPanel({
  data,
  isLoadingInitial,
  isDiscovering,
  discoveringCity,
  error,
  onRetry,
  selectedAreas,
  onSelectionChange,
}: DiscoveredAreasPanelProps) {
  const [filterQuery, setFilterQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'chips'>('grid');
  const [visibleCount, setVisibleCount] = useState<number>(INITIAL_VISIBLE_COUNT);
  const [copied, setCopied] = useState(false);

  const { allAreas, duplicatesRemoved } = useMemo(() => {
    const rawList = data?.areas ?? [];
    const uniqueMap = new Map<string, string>();
    for (const raw of rawList) {
      const normalized = raw.trim().replace(/\s+/g, ' ');
      if (!normalized) continue;
      const key = normalized.toLowerCase();
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, normalized);
      }
    }
    const sorted = Array.from(uniqueMap.values()).sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })
    );
    return {
      allAreas: sorted,
      duplicatesRemoved: Math.max(0, rawList.length - sorted.length),
    };
  }, [data?.areas]);

  // Reset pagination & filters when city data changes
  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_COUNT);
    setFilterQuery('');
  }, [data?.city, data?.state, data?.country]);

  const filteredAreas = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return allAreas;
    return allAreas.filter((area) => area.toLowerCase().includes(q));
  }, [allAreas, filterQuery]);

  const isFiltered = filterQuery.trim().length > 0;

  const displayedAreas = useMemo(() => {
    if (isFiltered) return filteredAreas;
    return filteredAreas.slice(0, visibleCount);
  }, [filteredAreas, isFiltered, visibleCount]);

  const hasMore = !isFiltered && filteredAreas.length > visibleCount;
  const totalCount = allAreas.length;

  const selectedSet = useMemo(() => {
    if (!selectedAreas || selectedAreas.length === 0) return null;
    return new Set(selectedAreas.map((a) => a.trim().toLowerCase()));
  }, [selectedAreas]);

  const toggleArea = (area: string) => {
    if (!onSelectionChange) return;
    if (!selectedSet) {
      // Currently all selected -> deselect this one
      onSelectionChange(allAreas.filter((a) => a.toLowerCase() !== area.toLowerCase()));
      return;
    }
    const low = area.toLowerCase();
    const exists = selectedSet.has(low);
    const next = exists
      ? (selectedAreas ?? []).filter((a) => a.toLowerCase() !== low)
      : [...(selectedAreas ?? []), area];
    onSelectionChange(next.length >= allAreas.length || next.length === 0 ? null : next);
  };

  const locationSubtitle = data
    ? [data.city, data.state, data.country].filter(Boolean).join(', ')
    : '';

  const handleCopyAll = async () => {
    if (filteredAreas.length === 0) return;
    try {
      await navigator.clipboard.writeText(filteredAreas.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be unavailable in non-HTTPS contexts
    }
  };

  return (
    <div className="w-full bg-white border border-slate-200/80 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shrink-0">
            <MapPin className="w-4 h-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900 leading-tight">
                Discovered City Areas
              </h3>
              {data && allAreas.length > 0 && !isDiscovering && (
                <span className="px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200/80 text-[11px] font-bold text-blue-700 tabular-nums">
                  {totalCount.toLocaleString()} Areas
                </span>
              )}
              {duplicatesRemoved > 0 && !isDiscovering && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-[10.5px] font-semibold text-emerald-700 tabular-nums">
                  {duplicatesRemoved.toLocaleString()} duplicate{duplicatesRemoved === 1 ? '' : 's'} removed
                </span>
              )}
              {isFiltered && !isDiscovering && (
                <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10.5px] font-semibold text-slate-600 tabular-nums">
                  {filteredAreas.length.toLocaleString()} matched
                </span>
              )}
            </div>
            <p className="text-[11.5px] text-slate-500 mt-0.5">
              {isDiscovering
                ? `Discovering all localities for ${discoveringCity || 'selected city'}...`
                : locationSubtitle
                  ? `Stored localities for ${locationSubtitle}`
                  : 'Select a city above to automatically discover all target localities.'}
            </p>
          </div>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {data && allAreas.length > 0 && !isDiscovering && (
            <>
              {/* Search */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder="Search areas..."
                  className="pl-8 pr-7 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:bg-white w-44 sm:w-56 transition-colors"
                />
                {filterQuery && (
                  <button
                    type="button"
                    onClick={() => setFilterQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* View Mode Switcher */}
              <div className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  title="Grid view"
                  className={cn(
                    'inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer',
                    viewMode === 'grid'
                      ? 'bg-white text-blue-600 shadow-xs'
                      : 'text-slate-500 hover:text-slate-700'
                  )}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Grid</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('chips')}
                  title="Compact chips view"
                  className={cn(
                    'inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-all cursor-pointer',
                    viewMode === 'chips'
                      ? 'bg-white text-blue-600 shadow-xs'
                      : 'text-slate-500 hover:text-slate-700'
                  )}
                >
                  <Tags className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Chips</span>
                </button>
              </div>

              {/* Copy List */}
              <button
                type="button"
                onClick={handleCopyAll}
                title="Copy visible areas to clipboard"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11.5px] font-semibold text-slate-700 transition-colors cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-700">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-500" />
                    <span className="hidden sm:inline">Copy</span>
                  </>
                )}
              </button>
            </>
          )}

          {(data || error) && !isDiscovering && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11.5px] font-semibold text-slate-700 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3 h-3 text-blue-600" />
              <span>Re-discover</span>
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="p-5">
        {isDiscovering ? (
          <div className="flex flex-col items-center justify-center py-8 px-4 text-center space-y-4">
            <div className="w-11 h-11 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-bold text-slate-900">
                Discovering areas for {discoveringCity || 'city'}...
              </p>
              <p className="text-[11px] text-slate-500 max-w-md">
                Running background browser automation on Opti Scrapper to collect all neighborhoods, industrial estates, and suburbs.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2 max-w-2xl pt-1">
              {Array.from({ length: 12 }).map((_, i) => (
                <span
                  key={i}
                  className={cn(
                    'h-6 rounded-full bg-slate-100 animate-pulse',
                    i % 3 === 0 ? 'w-28' : i % 2 === 0 ? 'w-20' : 'w-24'
                  )}
                />
              ))}
            </div>
          </div>
        ) : isLoadingInitial ? (
          <div className="flex items-center justify-center py-8 gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            <span>Loading saved areas...</span>
          </div>
        ) : error ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-rose-50/70 border border-rose-200/80 text-rose-800">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="text-xs font-bold">Area discovery failed</p>
                <p className="text-[11px] text-rose-700">{error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onRetry}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold shrink-0 cursor-pointer"
            >
              Try Again
            </button>
          </div>
        ) : !data || allAreas.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            No areas discovered yet. Select a <strong className="text-slate-600">City</strong> in Configuration above to start.
          </div>
        ) : filteredAreas.length === 0 ? (
          <div className="py-8 text-center space-y-2">
            <p className="text-xs text-slate-500">
              No areas match &ldquo;{filterQuery}&rdquo;.
            </p>
            <button
              type="button"
              onClick={() => setFilterQuery('')}
              className="text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
            >
              Clear search
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="max-h-96 overflow-y-auto pr-1.5">
              {viewMode === 'grid' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
                  {displayedAreas.map((area, idx) => {
                    const isChecked = !selectedSet || selectedSet.has(area.toLowerCase());
                    return (
                      <button
                        type="button"
                        key={`${area}-${idx}`}
                        title={area}
                        onClick={() => toggleArea(area)}
                        className={cn(
                          'group flex items-center gap-2.5 px-3 py-2 rounded-xl border text-left transition-all',
                          onSelectionChange ? 'cursor-pointer' : 'cursor-default',
                          isChecked
                            ? 'bg-slate-50/70 hover:bg-blue-50/60 border-slate-200/70 hover:border-blue-200'
                            : 'bg-white border-slate-200/50 opacity-50 hover:opacity-80'
                        )}
                      >
                        <span
                          className={cn(
                            'w-2 h-2 rounded-full shrink-0 transition-colors',
                            isChecked ? 'bg-blue-600' : 'bg-slate-300'
                          )}
                        />
                        <span className="text-xs font-medium text-slate-700 group-hover:text-slate-900 truncate">
                          <HighlightMatch text={area} query={filterQuery} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {displayedAreas.map((area, idx) => (
                    <span
                      key={`${area}-${idx}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-50 hover:bg-blue-50/70 border border-slate-200/80 hover:border-blue-200 text-[11px] font-medium text-slate-700 transition-colors"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-500/70 shrink-0" />
                      <span>
                        <HighlightMatch text={area} query={filterQuery} />
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Footer / Pagination */}
            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-slate-500">
              <span>
                Showing{' '}
                <strong className="text-slate-700 tabular-nums">
                  {displayedAreas.length.toLocaleString()}
                </strong>{' '}
                of{' '}
                <strong className="text-slate-700 tabular-nums">
                  {filteredAreas.length.toLocaleString()}
                </strong>{' '}
                {isFiltered ? 'matching areas' : 'discovered areas'}
              </span>

              {hasMore && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleCount((prev) =>
                        Math.min(prev + LOAD_MORE_STEP, filteredAreas.length)
                      )
                    }
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
                  >
                    <ChevronDown className="w-3.5 h-3.5 text-blue-600" />
                    <span>
                      Load {Math.min(LOAD_MORE_STEP, filteredAreas.length - visibleCount)} more
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleCount(filteredAreas.length)}
                    className="px-2.5 py-1 rounded-lg text-xs font-semibold text-blue-600 hover:bg-blue-50 transition-colors cursor-pointer"
                  >
                    Show all ({filteredAreas.length.toLocaleString()})
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
