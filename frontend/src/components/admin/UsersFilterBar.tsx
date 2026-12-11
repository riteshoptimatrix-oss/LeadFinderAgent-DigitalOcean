'use client';

import React, { useId } from 'react';
import {
  Search,
  X,
  RotateCcw,
  Shield,
  CheckCircle2,
  Activity,
  Users,
} from 'lucide-react';
import { PRESENCE_META, ROLE_META, STATUS_META } from './userMeta';

export interface UsersFilterBarProps {
  searchTerm: string;
  onSearchChange: (value: string) => void;
  roleFilter: string;
  onRoleFilterChange: (value: string) => void;
  statusFilter: string;
  onStatusFilterChange: (value: string) => void;
  presenceFilter?: string;
  onPresenceFilterChange?: (value: string) => void;
  trialFilter?: string;
  onTrialFilterChange?: (value: string) => void;
  trialCounts?: {
    trial_active?: number;
    trial_expired?: number;
    active?: number;
    locked?: number;
  };
  showPlatformRoles?: boolean;
  viewMode: 'list' | 'grid';
  onViewModeChange: (mode: 'list' | 'grid') => void;
  totalUsers: number;
  visibleCount: number;
  isLoading: boolean;
  onClearAll: () => void;
}

export default function UsersFilterBar({
  searchTerm,
  onSearchChange,
  roleFilter,
  onRoleFilterChange,
  statusFilter,
  onStatusFilterChange,
  presenceFilter = 'ALL',
  onPresenceFilterChange,
  trialFilter = 'ALL',
  onTrialFilterChange,
  trialCounts,
  showPlatformRoles = false,
  viewMode,
  onViewModeChange,
  totalUsers,
  visibleCount,
  isLoading,
  onClearAll,
}: UsersFilterBarProps) {
  const baseId = useId();

  const hasAnyFilter =
    Boolean(searchTerm.trim()) ||
    roleFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    presenceFilter !== 'ALL' ||
    trialFilter !== 'ALL';

  const roleChipLabel = ROLE_META[roleFilter]?.label || roleFilter;
  const statusChipLabel =
    STATUS_META[statusFilter.toLowerCase()]?.label || statusFilter;
  const presenceChipLabel =
    PRESENCE_META[presenceFilter.toLowerCase()]?.label || presenceFilter;
  const trialChipLabels: Record<string, string> = {
    trial_active: 'Trial Active',
    trial_expired: 'Trial Expired',
    active: 'Active (Unlocked)',
    locked: 'Locked',
  };

  return (
    <search aria-label="Filter and search users" className="space-y-3">
      {/* ROW 1: Search + Administrative Status Segmented Control + Table/Grid Toggle */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <label htmlFor={`${baseId}-search`} className="sr-only">
            Search users by name, email, company, or phone
          </label>
          <Search
            aria-hidden="true"
            className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
          <input
            id={`${baseId}-search`}
            type="search"
            value={searchTerm}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search by name, email, company, or phone..."
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="w-full h-11 pl-10 pr-10 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/25 focus-visible:border-blue-500 transition-all shadow-2xs"
          />
          {searchTerm && (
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

        <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
          <div
            role="group"
            aria-label="Quick account status filter"
            className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 overflow-x-auto max-w-full"
          >
            {[
              { value: 'ALL', label: 'All Users' },
              { value: 'Enabled', label: 'Enabled' },
              { value: 'Invited', label: 'Invited' },
              { value: 'Suspended', label: 'Suspended' },
            ].map((opt) => {
              const isSelected = statusFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onStatusFilterChange(opt.value)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                    isSelected
                      ? 'bg-white text-blue-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="hidden md:flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 shrink-0 h-10">
            <button
              type="button"
              onClick={() => onViewModeChange('list')}
              className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white text-blue-600 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
              title="Table View"
              aria-label="Table View"
              aria-pressed={viewMode === 'list'}
            >
              <svg
                aria-hidden="true"
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => onViewModeChange('grid')}
              className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white text-blue-600 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
              title="Grid View"
              aria-label="Grid View"
              aria-pressed={viewMode === 'grid'}
            >
              <svg
                aria-hidden="true"
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <rect x="3" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="14" width="7" height="7" rx="1" />
                <rect x="3" y="14" width="7" height="7" rx="1" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* ROW 2: Unified Filter Card (Role, Presence, Trial/Access Pills + Live Count) */}
      <div className="bg-white/95 border border-slate-200 rounded-2xl px-4 py-3 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Role Filter Dropdown */}
          <div className="flex items-center gap-1.5">
            <label htmlFor={`${baseId}-role`} className="sr-only">
              Filter by role
            </label>
            <select
              id={`${baseId}-role`}
              value={roleFilter}
              onChange={(e) => onRoleFilterChange(e.target.value)}
              className={`h-9 px-3 rounded-xl border text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer transition-colors ${
                roleFilter !== 'ALL'
                  ? 'bg-blue-50/80 border-blue-200 text-blue-700'
                  : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-white'
              }`}
            >
              <option value="ALL">Role: All Roles</option>
              {showPlatformRoles && <option value="SUPER_ADMIN">Super Admin</option>}
              <option value="OWNER">Owner</option>
              <option value="ADMIN">Admin</option>
              <option value="MANAGER">Manager</option>
              <option value="MEMBER">Member</option>
              <option value="VIEWER">Viewer</option>
            </select>
          </div>

          {/* Real-Time Presence / Activity Dropdown */}
          {onPresenceFilterChange && (
            <div className="flex items-center gap-1.5">
              <label htmlFor={`${baseId}-presence`} className="sr-only">
                Filter by real-time activity
              </label>
              <select
                id={`${baseId}-presence`}
                value={presenceFilter}
                onChange={(e) => onPresenceFilterChange(e.target.value)}
                className={`h-9 px-3 rounded-xl border text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer transition-colors ${
                  presenceFilter !== 'ALL'
                    ? 'bg-blue-50/80 border-blue-200 text-blue-700'
                    : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-white'
                }`}
              >
                <option value="ALL">Activity: All Presence</option>
                <option value="Online">Online (Last 15m)</option>
                <option value="Recently Active">Recently Active (7d)</option>
                <option value="Offline">Offline / Inactive</option>
              </select>
            </div>
          )}

          {/* Right Side: Total Count + Clear All Filters */}
          <div className="flex items-center gap-2.5 ml-auto">
            <div className="text-xs font-medium text-slate-500 px-1" aria-live="polite">
              {isLoading ? (
                <span>Loading users...</span>
              ) : (
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-slate-400 hidden sm:inline" aria-hidden="true" />
                  <span>
                    Showing <strong className="font-bold text-slate-900 tabular-nums">{visibleCount}</strong> of{' '}
                    <strong className="font-bold text-slate-900 tabular-nums">{totalUsers.toLocaleString()}</strong>{' '}
                    {totalUsers === 1 ? 'user' : 'users'}
                  </span>
                </span>
              )}
            </div>

            {hasAnyFilter && (
              <button
                type="button"
                onClick={onClearAll}
                className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50/80 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>Clear All</span>
              </button>
            )}
          </div>
        </div>

        {/* Trial & Access Status Pills */}
        {onTrialFilterChange && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-slate-100">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1.5">
              Trial / Access
            </span>
            {[
              { key: 'ALL', label: 'All' },
              { key: 'trial_active', label: 'Trial Active', count: trialCounts?.trial_active },
              { key: 'trial_expired', label: 'Trial Expired', count: trialCounts?.trial_expired },
              { key: 'active', label: 'Active (Unlocked)', count: trialCounts?.active },
              { key: 'locked', label: 'Locked', count: trialCounts?.locked },
            ].map((tab) => {
              const isSelected = trialFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => onTrialFilterChange(tab.key)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                      : 'bg-slate-50/80 text-slate-600 border-slate-200/80 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                        isSelected ? 'bg-white/20 text-white' : 'bg-white text-slate-600 border border-slate-200/60'
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ROW 3: Active Filter Chips */}
      {hasAnyFilter && (
        <div className="flex flex-wrap items-center gap-2">
          {searchTerm.trim() && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 text-slate-800 border border-slate-200 rounded-lg text-xs font-semibold">
              Search: &ldquo;{searchTerm.trim()}&rdquo;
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

          {roleFilter !== 'ALL' && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 text-blue-700 border border-blue-200/70 rounded-lg text-xs font-semibold">
              <Shield className="w-3 h-3" aria-hidden="true" />
              Role: {roleChipLabel}
              <button
                type="button"
                onClick={() => onRoleFilterChange('ALL')}
                aria-label="Remove role filter"
                className="hover:text-blue-900 p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}

          {statusFilter !== 'ALL' && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200/70 rounded-lg text-xs font-semibold">
              <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
              Account: {statusChipLabel}
              <button
                type="button"
                onClick={() => onStatusFilterChange('ALL')}
                aria-label="Remove status filter"
                className="hover:text-emerald-900 p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}

          {presenceFilter !== 'ALL' && onPresenceFilterChange && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-sky-50 text-sky-700 border border-sky-200/70 rounded-lg text-xs font-semibold">
              <Activity className="w-3 h-3" aria-hidden="true" />
              Activity: {presenceChipLabel}
              <button
                type="button"
                onClick={() => onPresenceFilterChange('ALL')}
                aria-label="Remove activity filter"
                className="hover:text-sky-900 p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}

          {trialFilter !== 'ALL' && onTrialFilterChange && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 text-slate-800 border border-slate-200 rounded-lg text-xs font-semibold">
              Access: {trialChipLabels[trialFilter] || trialFilter}
              <button
                type="button"
                onClick={() => onTrialFilterChange('ALL')}
                aria-label="Remove trial/access filter"
                className="hover:text-slate-950 p-0.5 cursor-pointer"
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
