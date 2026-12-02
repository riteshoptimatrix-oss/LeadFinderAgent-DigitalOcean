import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import {
  ShieldCheck,
  AlertTriangle,
  XCircle,
  FileWarning,
  RefreshCw,
  ArrowUpRight,
  Ban,
  Gauge,
  History,
  Server,
} from 'lucide-react';
import { cn } from '@/src/lib/utils';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Legend } from 'recharts';

type AuditFilter = 'all' | 'sending' | 'campaigns' | 'suppression' | 'settings';

function formatAuditDetails(details: any): string {
  if (!details || typeof details !== 'object') return '—';
  const entries = Object.entries(details).filter(
    ([, val]) => val !== null && val !== undefined && val !== ''
  );
  if (entries.length === 0) return '—';
  return entries
    .slice(0, 4)
    .map(([k, v]) => {
      const rendered = typeof v === 'object' ? JSON.stringify(v) : String(v);
      return `${k.replace(/_/g, ' ')}: ${rendered.length > 48 ? `${rendered.slice(0, 45)}...` : rendered}`;
    })
    .join(' • ');
}

function getActionBadgeStyle(action: string): string {
  const upper = (action || '').toUpperCase();
  if (
    upper.includes('FAIL') ||
    upper.includes('BOUNCED') ||
    upper.includes('REJECTED') ||
    upper.includes('CANCEL') ||
    upper.includes('DISABLED')
  ) {
    return 'bg-rose-50 text-rose-700 border-rose-200/80';
  }
  if (upper.includes('THROTTLED') || upper.includes('RETRY') || upper.includes('PAUSED')) {
    return 'bg-amber-50 text-amber-700 border-amber-200/80';
  }
  if (upper.includes('SUPPRESS') || upper.includes('UNSUBSCRIB') || upper.includes('COMPLAIN')) {
    return 'bg-indigo-50 text-indigo-700 border-indigo-200/80';
  }
  if (
    upper.includes('STARTED') ||
    upper.includes('CREATED') ||
    upper.includes('RESUMED') ||
    upper.includes('UPDATED')
  ) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200/80';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200/80';
}

export default function EmailErrorCenter({ targetUserId }: { targetUserId?: string }) {
  const [auditFilter, setAuditFilter] = useState<AuditFilter>('all');

  const { data: errors = [], isLoading: errorsLoading } = useQuery({
    queryKey: ['email-ai-errors', targetUserId || 'self'],
    queryFn: async () => {
      const res = await api.get('/email-ai/analytics/errors', {
        params: targetUserId ? { target_user_id: targetUserId } : undefined,
      });
      return Array.isArray(res.data) ? res.data : [];
    },
    refetchInterval: 30000,
  });

  const {
    data: auditData,
    isLoading: auditLoading,
    isFetching: auditFetching,
    refetch: refetchAudit,
  } = useQuery({
    queryKey: ['email-ai-audit-logs'],
    queryFn: async () => {
      const res = await api.get('/email-ai/audit-logs', { params: { limit: 50 } });
      return res.data || { data: [], total: 0 };
    },
    refetchInterval: 30000,
  });

  const { data: smtpSettings } = useQuery({
    queryKey: ['smtpSettingsSummary'],
    queryFn: async () => {
      try {
        const res = await api.get('/settings/smtp');
        return res.data;
      } catch {
        return null;
      }
    },
    refetchOnWindowFocus: false,
  });

  const { data: suppressionSummary } = useQuery({
    queryKey: ['email-suppression-summary'],
    queryFn: async () => {
      try {
        const res = await api.get('/email-ai/suppression', { params: { limit: 1 } });
        return res.data;
      } catch {
        return { total: 0 };
      }
    },
    refetchOnWindowFocus: false,
  });

  const COLORS = ['#ef4444', '#f59e0b', '#6366f1', '#8b5cf6'];
  const totalErrors = errors.reduce((acc: number, curr: any) => acc + (curr.count || 0), 0);
  const sortedErrors = useMemo(
    () => [...errors].sort((a: any, b: any) => (b.count || 0) - (a.count || 0)),
    [errors]
  );

  const auditLogs = useMemo(() => {
    const items: any[] = Array.isArray(auditData?.data) ? auditData.data : [];
    if (auditFilter === 'all') return items;
    return items.filter((entry) => {
      const action = String(entry.action || '').toUpperCase();
      const rtype = String(entry.resource_type || '').toLowerCase();
      if (auditFilter === 'sending') {
        return (
          action.includes('SEND') ||
          action.includes('RETRY') ||
          action.includes('THROTTLED') ||
          action.includes('BOUNCED') ||
          action.includes('REJECTED') ||
          action.includes('FAIL') ||
          rtype.includes('queue')
        );
      }
      if (auditFilter === 'campaigns') {
        return action.startsWith('CAMPAIGN_') || rtype === 'campaign';
      }
      if (auditFilter === 'suppression') {
        return (
          action.includes('SUPPRESS') ||
          action.includes('UNSUBSCRIB') ||
          action.includes('COMPLAINT') ||
          rtype.includes('suppression')
        );
      }
      if (auditFilter === 'settings') {
        return action.includes('SMTP') || action.includes('SENDER') || rtype.includes('smtp') || rtype.includes('settings');
      }
      return true;
    });
  }, [auditData, auditFilter]);

  const senderEmail =
    smtpSettings?.smtp_from_email || smtpSettings?.from_email || smtpSettings?.smtp_user || 'Not configured';
  const smtpConnected =
    smtpSettings?.smtp_status === 'CONNECTED' || Boolean(smtpSettings?.has_password && smtpSettings?.smtp_user);
  const dailyLimit = Number(smtpSettings?.daily_limit || 0);
  const suppressionTotal = Number(suppressionSummary?.total || 0);

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-lg sm:text-xl font-bold flex items-center gap-3 text-slate-900">
            <div
              className={cn(
                'p-2 rounded-xl border',
                totalErrors > 0
                  ? 'bg-rose-50 text-rose-600 border-rose-200/70'
                  : 'bg-emerald-50 text-emerald-600 border-emerald-200/70'
              )}
            >
              <ShieldCheck className="w-5 h-5" />
            </div>
            Error, Throttling &amp; Audit Center
          </h2>
          <p className="mt-1 text-slate-500 text-xs sm:text-sm">
            Real-time SMTP error classification, enforced daily rate limits, suppression sync, and redacted security audit logs.
          </p>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-right">
            <div className={cn('text-2xl font-black', totalErrors > 0 ? 'text-rose-600' : 'text-emerald-600')}>
              {errorsLoading ? '—' : totalErrors}
            </div>
            <div className="text-slate-400 font-semibold uppercase text-[10px] tracking-wider">
              {totalErrors > 0 ? 'Delivery Issues Logged' : 'All Systems Healthy'}
            </div>
          </div>
          <Link
            href="/dashboard/settings?tab=email"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200/80 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors"
          >
            Sender Settings <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Sender Readiness & Guardrails Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5" /> Active Sender
            </div>
            <div className="text-sm font-bold text-slate-900 truncate mt-1">{senderEmail}</div>
          </div>
          <span
            className={cn(
              'shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold border',
              smtpConnected
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                : 'bg-amber-50 text-amber-700 border-amber-200/80'
            )}
          >
            {smtpConnected ? 'Configured' : 'Setup Needed'}
          </span>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5" /> Hard Daily Limit
            </div>
            <div className="text-sm font-bold text-slate-900 mt-1">
              {dailyLimit > 0 ? `${dailyLimit.toLocaleString()} emails / day` : 'Per-campaign rules'}
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold border bg-slate-50 text-slate-600 border-slate-200/80">
            Worker Enforced
          </span>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Ban className="w-3.5 h-3.5" /> Suppressed Recipients
            </div>
            <div className="text-sm font-bold text-slate-900 mt-1">
              {suppressionTotal.toLocaleString()} {suppressionTotal === 1 ? 'address' : 'addresses'}
            </div>
          </div>
          <Link
            href="/dashboard/settings?tab=email"
            className="px-2.5 py-1 rounded-full text-[11px] font-semibold border bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200/80 transition-colors"
          >
            Manage
          </Link>
        </div>
      </div>

      {/* Error Distribution & Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl p-6 border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
          <h3 className="font-bold text-slate-900 mb-5 flex items-center gap-2 text-sm sm:text-base">
            <AlertTriangle className="w-4 h-4 text-amber-500" /> Error Distribution
          </h3>
          <div className="h-60">
            {sortedErrors.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={sortedErrors}
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={78}
                    paddingAngle={4}
                    dataKey="count"
                    nameKey="category"
                  >
                    {sortedErrors.map((_: any, index: number) => (
                      <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex items-center justify-center h-full text-slate-400 text-sm font-medium flex-col gap-2">
                <ShieldCheck className="w-8 h-8 text-emerald-500" /> No delivery errors recorded.
              </div>
            )}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-6 border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden flex flex-col">
          <h3 className="font-bold text-slate-900 mb-5 flex items-center gap-2 text-sm sm:text-base">
            <FileWarning className="w-4 h-4 text-rose-500" /> Top Error Categories
          </h3>
          <div className="flex-1 overflow-auto pr-1 space-y-2.5 max-h-60">
            {sortedErrors.length > 0 ? (
              sortedErrors.map((err: any, idx: number) => (
                <div
                  key={idx}
                  className="flex items-center justify-between p-3.5 bg-slate-50/80 rounded-xl border border-slate-100"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={cn(
                        'p-2 rounded-lg shrink-0',
                        String(err.category || '').includes('Auth')
                          ? 'bg-amber-100 text-amber-600'
                          : String(err.category || '').includes('Timeout')
                          ? 'bg-blue-100 text-blue-600'
                          : 'bg-rose-100 text-rose-600'
                      )}
                    >
                      <XCircle className="w-4 h-4" />
                    </div>
                    <div className="font-semibold text-sm text-slate-700 truncate">{err.category}</div>
                  </div>
                  <div className="font-black text-lg text-slate-900 pl-3">{err.count}</div>
                </div>
              ))
            ) : (
              <div className="flex items-center justify-center h-full text-slate-400 text-sm py-12">
                No SMTP or bounce errors recorded in your account.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Live Redacted Audit Log Table */}
      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="font-bold text-slate-900 flex items-center gap-2 text-sm sm:text-base">
              <History className="w-4 h-4 text-slate-500" /> Email AI Agent Audit Log
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Immutable trail of campaign lifecycle changes, retries, throttles, unsubscribes, and sender updates (secrets automatically redacted).
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={auditFilter}
              onChange={(e) => setAuditFilter(e.target.value as AuditFilter)}
              aria-label="Filter audit logs"
              className="rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 outline-none focus:border-blue-400"
            >
              <option value="all">All Events ({auditData?.total ?? auditLogs.length})</option>
              <option value="sending">Sending, Retries &amp; Throttles</option>
              <option value="campaigns">Campaign Lifecycle</option>
              <option value="suppression">Suppression &amp; Unsubscribes</option>
              <option value="settings">Sender Configuration</option>
            </select>
            <button
              type="button"
              onClick={() => refetchAudit()}
              disabled={auditFetching}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200/80 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={cn('w-3.5 h-3.5', auditFetching && 'animate-spin')} />
              Refresh
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          {auditLoading ? (
            <div className="py-10 text-center text-xs text-slate-400">Loading audit logs...</div>
          ) : auditLogs.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No audit log entries recorded for this filter yet.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-4">Event</th>
                  <th className="py-2.5 px-4">Resource</th>
                  <th className="py-2.5 px-4">Actor</th>
                  <th className="py-2.5 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {auditLogs.map((entry: any) => {
                  const ts = entry.created_at ? new Date(entry.created_at) : null;
                  const tsLabel =
                    ts && !Number.isNaN(ts.getTime())
                      ? ts.toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '—';
                  return (
                    <tr key={entry._id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="py-2.5 px-4 whitespace-nowrap text-slate-500 font-medium">{tsLabel}</td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={cn(
                            'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border',
                            getActionBadgeStyle(entry.action)
                          )}
                        >
                          {entry.action}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap text-slate-700 font-medium">
                        <span className="text-slate-400">{entry.resource_type}:</span>{' '}
                        <span className="font-mono text-[11px]">
                          {entry.resource_id
                            ? String(entry.resource_id).length > 26
                              ? `${String(entry.resource_id).slice(0, 23)}...`
                              : String(entry.resource_id)
                            : '—'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap text-slate-600">{entry.performed_by || 'system'}</td>
                      <td className="py-2.5 px-4 text-slate-600 max-w-md truncate" title={formatAuditDetails(entry.details)}>
                        {formatAuditDetails(entry.details)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
