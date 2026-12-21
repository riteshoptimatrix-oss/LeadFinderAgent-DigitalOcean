'use client';

import React, { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import {
  Search,
  X,
  RefreshCw,
  ShieldAlert,
  Clock,
  Globe,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
} from 'lucide-react';
import {
  AdminUserRecord,
  formatUserDateTime,
  formatUserDateTooltip,
  getPaginationPages,
  getUserId,
} from './userMeta';

export interface AuditLogItem {
  _id?: string;
  action: string;
  category?: string;
  user_id?: string;
  user_email?: string;
  actor_id?: string;
  actor_email?: string;
  target_user_id?: string;
  target_email?: string;
  tenant_id?: string | null;
  resource?: string;
  resource_id?: string;
  ip_address?: string;
  user_agent?: string;
  details?: Record<string, unknown>;
  created_at?: string | null;
}

interface AuditEventsSectionProps {
  workspaceTimezone?: string | null;
  tenantUsers?: AdminUserRecord[];
  selectedTenantId?: string;
}

function getEventBadgeClass(action: string, category?: string): string {
  const upper = (action || '').toUpperCase();
  const cat = (category || '').toLowerCase();
  if (cat === 'role_management' || upper.includes('ROLE')) {
    return 'bg-indigo-50 text-indigo-700 border-indigo-200';
  }
  if (upper.includes('SUSPEND') || upper.includes('DELETE') || upper.includes('REVOKED')) {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  if (upper.includes('IMPERSONATE') || upper.includes('REGENERATED')) {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  if (cat === 'export' || upper.includes('EXPORT')) {
    return 'bg-purple-50 text-purple-700 border-purple-200';
  }
  if (upper.includes('LOGIN') || upper.includes('ENABLED') || upper.includes('CREATE') || upper.includes('GENERATED')) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function formatAuditDetails(details?: Record<string, unknown>): string {
  if (!details) return '';
  if (details.old_role && details.new_role) {
    return `${String(details.old_role)} -> ${String(details.new_role)}`;
  }
  if (details.old_status && details.new_status) {
    return `${String(details.old_status)} -> ${String(details.new_status)}`;
  }
  if (details.timezone) {
    return `Timezone: ${String(details.timezone)}`;
  }
  if (Array.isArray(details.updated_fields) && details.updated_fields.length > 0) {
    return `Updated: ${details.updated_fields.slice(0, 4).join(', ')}`;
  }
  if (details.key_prefix) {
    return `Key Prefix: ${String(details.key_prefix)}`;
  }
  if (details.target_user_email) {
    return `Target: ${String(details.target_user_email)}`;
  }
  return '';
}

export default function AuditEventsSection({
  workspaceTimezone,
  tenantUsers = [],
  selectedTenantId,
}: AuditEventsSectionProps) {
  const baseId = useId();
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [eventType, setEventType] = useState('ALL');
  const [userIdFilter, setUserIdFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const limit = 20;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const {
    data: auditData,
    isLoading,
    isError,
    isRefetching,
    refetch,
  } = useQuery({
    queryKey: [
      'admin-audit-logs',
      debouncedSearch,
      eventType,
      userIdFilter,
      dateFrom,
      dateTo,
      selectedTenantId,
      page,
      limit,
    ],
    queryFn: async () => {
      const res = await api.get('/admin/audit-logs', {
        params: {
          skip: (page - 1) * limit,
          limit,
          search: debouncedSearch.trim() || undefined,
          event_type: eventType !== 'ALL' ? eventType : undefined,
          user_id: userIdFilter || undefined,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
          tenant_id: selectedTenantId || undefined,
        },
      });
      return res.data;
    },
  });

  const logs: AuditLogItem[] = auditData?.items || [];
  const totalLogs: number = auditData?.total || 0;
  const totalPages = Math.max(1, Math.ceil(totalLogs / limit));
  const effectiveTimezone = auditData?.workspace_timezone || workspaceTimezone;

  const hasFilters =
    Boolean(searchTerm.trim()) ||
    eventType !== 'ALL' ||
    Boolean(userIdFilter) ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const handleClear = () => {
    setSearchTerm('');
    setDebouncedSearch('');
    setEventType('ALL');
    setUserIdFilter('');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  return (
    <section aria-label="Searchable audit events" className="space-y-4">
      {/* Search & Filter Toolbar */}
      <div className="bg-white/95 border border-slate-200 rounded-2xl p-3.5 shadow-2xs space-y-3">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <label htmlFor={`${baseId}-audit-search`} className="sr-only">
              Search audit logs
            </label>
            <Search
              aria-hidden="true"
              className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
            <input
              id={`${baseId}-audit-search`}
              type="search"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              placeholder="Search event, actor email, target email, or IP..."
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="w-full h-10 pl-10 pr-9 bg-slate-50/70 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15 outline-none transition-all"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setPage(1);
                }}
                aria-label="Clear audit search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${baseId}-event-type`} className="sr-only">
              Filter by event type
            </label>
            <select
              id={`${baseId}-event-type`}
              value={eventType}
              onChange={(e) => {
                setEventType(e.target.value);
                setPage(1);
              }}
              className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 cursor-pointer outline-none focus:ring-2 focus:ring-blue-500/15"
            >
              <option value="ALL">Event: All Actions</option>
              <option value="LOGIN">Logins &amp; Sign-ins</option>
              <option value="ROLE">Role Changes</option>
              <option value="SUSPEND">Suspensions</option>
              <option value="ENABLED">Re-activations</option>
              <option value="CREATE">User Created</option>
              <option value="INVITED">Invitations</option>
              <option value="DELETE">User Deleted</option>
              <option value="EXPORT">Data Exports</option>
              <option value="IMPERSONATE">Impersonation</option>
              <option value="WORKSPACE_SETTINGS">Workspace Settings</option>
            </select>

            {tenantUsers.length > 0 && (
              <>
                <label htmlFor={`${baseId}-user-filter`} className="sr-only">
                  Filter by user
                </label>
                <select
                  id={`${baseId}-user-filter`}
                  value={userIdFilter}
                  onChange={(e) => {
                    setUserIdFilter(e.target.value);
                    setPage(1);
                  }}
                  className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 cursor-pointer outline-none focus:ring-2 focus:ring-blue-500/15 max-w-[200px]"
                >
                  <option value="">User: All Members</option>
                  {tenantUsers.map((u) => {
                    const uid = getUserId(u);
                    return (
                      <option key={uid} value={uid}>
                        {u.full_name || u.email}
                      </option>
                    );
                  })}
                </select>
              </>
            )}

            <button
              type="button"
              onClick={() => refetch()}
              className="h-10 px-3.5 rounded-xl border border-slate-200 bg-slate-50/80 hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefetching ? 'animate-spin text-blue-600' : 'text-slate-500'}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${baseId}-date-from`} className="text-[11px] font-semibold text-slate-500">
              From
            </label>
            <input
              id={`${baseId}-date-from`}
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 outline-none focus:border-blue-400"
            />
            <label htmlFor={`${baseId}-date-to`} className="text-[11px] font-semibold text-slate-500">
              To
            </label>
            <input
              id={`${baseId}-date-to`}
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 outline-none focus:border-blue-400"
            />
          </div>

          <div className="flex items-center gap-2.5">
            <span className="text-slate-500 font-medium">
              <strong className="text-slate-900 font-bold">{totalLogs.toLocaleString()}</strong> events
            </span>
            {hasFilters && (
              <button
                type="button"
                onClick={handleClear}
                className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50/80 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Audit Table & Mobile Cards */}
      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 animate-pulse">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-12 bg-slate-100 rounded-xl" />
          ))}
        </div>
      ) : isError ? (
        <div className="bg-white border border-rose-200 rounded-2xl p-10 text-center space-y-3">
          <AlertCircle className="w-9 h-9 text-rose-500 mx-auto" aria-hidden="true" />
          <h3 className="text-sm font-bold text-slate-900">Unable to load audit events</h3>
          <button
            type="button"
            onClick={() => refetch()}
            className="px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : logs.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-14 text-center space-y-2">
          <ShieldAlert className="w-10 h-10 text-slate-300 mx-auto" aria-hidden="true" />
          <h3 className="text-sm font-bold text-slate-800">No matching audit events</h3>
          <p className="text-xs text-slate-500">
            {hasFilters
              ? 'Try widening your date range or clearing active filters.'
              : 'Audit trail records will appear here as users sign in and admins make changes.'}
          </p>
        </div>
      ) : (
        <>
          <div className="hidden md:block bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
            <div tabIndex={0} role="region" aria-label="Tenant audit events table" className="overflow-x-auto">
              <table className="w-full text-left border-separate border-spacing-0 text-xs">
                <caption className="sr-only">Workspace scoped audit events</caption>
                <thead className="bg-slate-50/95 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  <tr>
                    <th scope="col" className="px-4 py-3 border-b border-slate-200">
                      Event
                    </th>
                    <th scope="col" className="px-4 py-3 border-b border-slate-200">
                      Actor / User
                    </th>
                    <th scope="col" className="px-4 py-3 border-b border-slate-200">
                      Target &amp; Details
                    </th>
                    <th scope="col" className="px-4 py-3 border-b border-slate-200">
                      Origin IP
                    </th>
                    <th scope="col" className="px-4 py-3 border-b border-slate-200 text-right">
                      Timestamp
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.map((log, idx) => {
                    const detailText = formatAuditDetails(log.details);
                    const formattedTs = formatUserDateTime(log.created_at, '—', effectiveTimezone);
                    const tooltip = formatUserDateTooltip(log.created_at, effectiveTimezone);

                    return (
                      <tr key={log._id || idx} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-3 align-top">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${getEventBadgeClass(
                              log.action,
                              log.category
                            )}`}
                          >
                            {log.action}
                          </span>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="font-semibold text-slate-900">
                            {log.actor_email || log.user_email || 'System'}
                          </div>
                          {log.actor_id && (
                            <div className="text-[11px] text-slate-400 font-mono truncate max-w-[180px]">
                              {log.actor_id}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="text-slate-800 font-medium">
                            {log.target_email || log.user_email || log.resource || '—'}
                          </div>
                          {detailText && (
                            <div className="text-[11px] text-slate-500 mt-0.5">{detailText}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top text-slate-600 font-mono">
                          <span className="inline-flex items-center gap-1">
                            <Globe className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                            {log.ip_address || '—'}
                          </span>
                        </td>
                        <td
                          className="px-4 py-3 align-top text-right text-slate-600 whitespace-nowrap"
                          title={tooltip}
                        >
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3 text-slate-400" aria-hidden="true" />
                            {formattedTs}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="md:hidden space-y-2.5">
            {logs.map((log, idx) => {
              const detailText = formatAuditDetails(log.details);
              const formattedTs = formatUserDateTime(log.created_at, '—', effectiveTimezone);
              return (
                <div
                  key={log._id || idx}
                  className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getEventBadgeClass(
                        log.action,
                        log.category
                      )}`}
                    >
                      {log.action}
                    </span>
                    <span className="text-[11px] text-slate-500">{formattedTs}</span>
                  </div>
                  <div className="text-xs text-slate-800 font-medium">
                    Actor: {log.actor_email || log.user_email || 'System'}
                  </div>
                  {(log.target_email || detailText) && (
                    <div className="text-[11px] text-slate-500">
                      {[log.target_email, detailText].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Pagination */}
      {totalLogs > 0 && (
        <div className="flex flex-col sm:flex-row justify-between items-center px-5 py-3 bg-white border border-slate-200/70 rounded-2xl gap-3 shadow-2xs text-xs">
          <span className="text-slate-500">
            Showing{' '}
            <strong className="text-slate-800">{(page - 1) * limit + 1}</strong> to{' '}
            <strong className="text-slate-800">{Math.min(page * limit, totalLogs)}</strong> of{' '}
            <strong className="text-slate-800">{totalLogs.toLocaleString()}</strong>
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous audit page"
              className="w-8 h-8 flex items-center justify-center rounded-full border border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            {getPaginationPages(page - 1, totalPages).map((item, idx) =>
              typeof item === 'string' ? (
                <span key={idx} className="w-8 h-8 flex items-center justify-center text-slate-400">
                  ...
                </span>
              ) : (
                <button
                  key={item + 1}
                  type="button"
                  onClick={() => setPage(item + 1)}
                  aria-current={item + 1 === page ? 'page' : undefined}
                  className={`w-8 h-8 rounded-full font-bold cursor-pointer ${
                    item + 1 === page
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {item + 1}
                </button>
              )
            )}
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Next audit page"
              className="w-8 h-8 flex items-center justify-center rounded-full border border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
