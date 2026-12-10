'use client';

import { useState, useRef, useEffect, useMemo, useId } from 'react';
import { ChevronDown, Search, Check, X } from 'lucide-react';
import { cn } from '@/src/lib/utils';

export interface SelectOption {
  value: string;
  label: string;
  code?: string;
  flag?: string;
  flagCode?: string;
}

interface SearchableSelectProps {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  emptyText?: string;
  itemIcon?: React.ReactNode;
  searchable?: boolean;
}

const MAX_VISIBLE_OPTIONS = 80;

function FlagBadge({ flagCode, flag }: { flagCode?: string; flag?: string }) {
  const [imgError, setImgError] = useState(false);

  if (!flagCode) return null;

  if (imgError) {
    return (
      <span className="text-sm leading-none shrink-0" aria-hidden="true">
        {flag || flagCode}
      </span>
    );
  }

  return (
    <img
      src={`https://flagcdn.com/w40/${flagCode.toLowerCase()}.png`}
      alt={flagCode}
      loading="lazy"
      onError={() => setImgError(true)}
      className="w-5 h-3.5 rounded-[3px] object-cover border border-slate-200/80 shadow-2xs shrink-0"
    />
  );
}

export default function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = 'Select...',
  searchPlaceholder = 'Search... (Use ↑↓ arrows & Enter)',
  disabled = false,
  emptyText = 'No results found',
  itemIcon,
  searchable = true,
}: SearchableSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const listboxId = useId();

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.code && opt.code.toLowerCase().includes(q))
    );
  }, [options, query]);

  const visibleOptions = useMemo(
    () => filteredOptions.slice(0, MAX_VISIBLE_OPTIONS),
    [filteredOptions]
  );

  // Close on click outside
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  // Focus search input when opened
  useEffect(() => {
    if (isOpen) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  const openDropdown = () => {
    if (disabled) return;
    const idx = visibleOptions.findIndex((o) => o.value === value);
    setHighlightedIndex(idx >= 0 ? idx : 0);
    setIsOpen(true);
  };

  // Scroll highlighted option into view
  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(
      `[data-index="${highlightedIndex}"]`
    );
    el?.scrollIntoView({ block: 'nearest' });
  }, [highlightedIndex, isOpen]);

  const handleSelect = (val: string) => {
    onChange(val);
    setIsOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault();
        openDropdown();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        visibleOptions.length > 0 ? (prev + 1) % visibleOptions.length : 0
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        visibleOptions.length > 0
          ? (prev - 1 + visibleOptions.length) % visibleOptions.length
          : 0
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = visibleOptions[highlightedIndex];
      if (target) {
        handleSelect(target.value);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
      setQuery('');
    }
  };

  return (
    <div ref={containerRef} className="relative" onKeyDown={handleKeyDown}>
      {/* Trigger */}
      <button
        type="button"
        role="combobox"
        aria-controls={listboxId}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          if (isOpen) {
            setIsOpen(false);
            setQuery('');
          } else {
            openDropdown();
          }
        }}
        className={cn(
          'w-full px-3 py-2 rounded-xl border bg-white text-xs font-medium flex items-center justify-between gap-2 text-left transition-all',
          disabled
            ? 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
            : isOpen
            ? 'border-blue-500 ring-2 ring-blue-500/20 text-slate-900 shadow-xs cursor-pointer'
            : 'border-slate-200 text-slate-800 hover:border-slate-300 cursor-pointer'
        )}
      >
        <span
          className={cn(
            'flex items-center gap-2 truncate',
            !selectedOption && 'text-slate-400 font-normal'
          )}
        >
          {selectedOption ? (
            <>
              <FlagBadge flagCode={selectedOption.flagCode} flag={selectedOption.flag} />
              {!selectedOption.flagCode && itemIcon && (
                <span className="shrink-0 flex items-center">{itemIcon}</span>
              )}
              {selectedOption.code && (
                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-bold text-slate-600 shrink-0">
                  {selectedOption.code}
                </span>
              )}
              <span className="truncate font-medium">{selectedOption.label}</span>
            </>
          ) : (
            placeholder
          )}
        </span>
        <ChevronDown
          className={cn(
            'w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150',
            isOpen && 'rotate-180 text-blue-600'
          )}
        />
      </button>

      {/* Dropdown Popover */}
      {isOpen && !disabled && (
        <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200/90 rounded-xl shadow-[0_14px_36px_rgba(15,23,42,0.14)] z-50 overflow-hidden">
          {/* Search Bar */}
          {searchable && (
            <div className="px-3 py-2 border-b border-slate-100 flex items-center gap-2 bg-slate-50/70">
              <Search className="w-3.5 h-3.5 text-blue-500 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setHighlightedIndex(0);
                }}
                placeholder={searchPlaceholder}
                className="w-full bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none py-0.5"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setHighlightedIndex(0);
                    inputRef.current?.focus();
                  }}
                  className="p-0.5 rounded text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              ) : (
                <span className="hidden sm:inline-flex items-center gap-1 text-[9.5px] font-semibold text-slate-400 shrink-0">
                  <kbd className="px-1 py-0.5 rounded bg-white border border-slate-200">
                    ↑↓
                  </kbd>
                  <kbd className="px-1 py-0.5 rounded bg-white border border-slate-200">
                    ↵
                  </kbd>
                </span>
              )}
            </div>
          )}

          {/* Options List */}
          <div
            id={listboxId}
            ref={listRef}
            role="listbox"
            className="max-h-56 overflow-y-auto divide-y divide-slate-100/80"
          >
            {visibleOptions.length === 0 ? (
              <div className="px-3.5 py-5 text-center text-xs text-slate-400">
                {emptyText}
              </div>
            ) : (
              visibleOptions.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightedIndex;

                return (
                  <button
                    key={`${opt.value}-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-index={idx}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => handleSelect(opt.value)}
                    className={cn(
                      'w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer relative',
                      isHighlighted
                        ? 'bg-blue-50/75 text-blue-800 font-semibold'
                        : isSelected
                        ? 'bg-slate-50/80 text-slate-900 font-semibold'
                        : 'text-slate-700 hover:bg-slate-50'
                    )}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <FlagBadge flagCode={opt.flagCode} flag={opt.flag} />
                      {!opt.flagCode && itemIcon && (
                        <span className="shrink-0 flex items-center">{itemIcon}</span>
                      )}
                      {opt.code && (
                        <span
                          className={cn(
                            'px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0',
                            isHighlighted
                              ? 'bg-blue-100/80 text-blue-700'
                              : 'bg-slate-100 text-slate-600'
                          )}
                        >
                          {opt.code}
                        </span>
                      )}
                      <span className="truncate">{opt.label}</span>
                    </span>
                    {isSelected && (
                      <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Match Limit Footer */}
          {filteredOptions.length > MAX_VISIBLE_OPTIONS && (
            <div className="px-3 py-1.5 text-[10.5px] font-medium text-slate-400 bg-slate-50/90 border-t border-slate-100 text-center">
              Showing top {MAX_VISIBLE_OPTIONS} of {filteredOptions.length} matches. Type to refine.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
