'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  History,
  Search,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  CheckCircle2,
  Loader2,
  XCircle,
  Clock,
  Sparkles,
  Layers,
  AlertCircle,
  Calendar,
} from 'lucide-react';
import { cn } from '@/src/lib/utils';
import type { CronMonitorData, CronRunRecord } from './ScheduledTaskMonitor';

interface ExecutionHistoryPanelProps {
  monitor: CronMonitorData | null;
  isLoading: boolean;
  onRefresh: () => void;
}

type StatusFilter = 'ALL' | 'RUNNING' | 'COMPLETED' | 'STOPPED' | 'CANCELLED' | 'FAILED';
type SourceFilter = 'ALL' | 'CURRENT' | 'LEGACY';

function statusBadgeClass(status: string) {
  switch (status?.toUpperCase()) {
    case 'RUNNING':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'COMPLETED':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'PARTIALLY_COMPLETED':
    case 'EXHAUSTED':
    case 'LEADS ARE NOT AVAILABLE':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'STOPPED':
    case 'CANCELLED':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    case 'FAILED':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-50 text-slate-500 border-slate-200';
  }
}

function formatDuration(seconds?: number): string | null {
  if (!seconds || seconds <= 0) return null;
  if (seconds >= 60) {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}m ${secs}s`;
  }
  return `${seconds}s`;
}

export default function ExecutionHistoryPanel({
  monitor,
  isLoading,
  onRefresh,
}: ExecutionHistoryPanelProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('ALL');
  const [expandedDates, setExpandedDates] = useState<Record<string, boolean>>({});

  const allRuns: CronRunRecord[] = useMemo(
    () => monitor?.recent_runs ?? [],
    [monitor?.recent_runs]
  );

  const stats = useMemo(() => {
    const total = allRuns.length;
    const completed = allRuns.filter((r) =>
      ['COMPLETED', 'PARTIALLY_COMPLETED'].includes(String(r.status || '').toUpperCase())
    ).length;
    const legacy = allRuns.filter((r) => Boolean(r.is_legacy)).length;
    return {
      total,
      completed,
      legacy,
      lifetimeLeads: monitor?.lifetime_leads ?? 0,
    };
  }, [allRuns, monitor?.lifetime_leads]);

  const filteredRuns = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allRuns.filter((run) => {
      const st = String(run.status || '').toUpperCase();
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'COMPLETED') {
          if (!['COMPLETED', 'PARTIALLY_COMPLETED'].includes(st)) return false;
        } else if (st !== statusFilter) {
          return false;
        }
      }
      if (sourceFilter === 'LEGACY' && !run.is_legacy) return false;
      if (sourceFilter === 'CURRENT' && run.is_legacy) return false;

      if (!q) return true;
      const cityMatch = String(run.city || '').toLowerCase().includes(q);
      const kwMatch = (run.keywords || []).some((k) => String(k).toLowerCase().includes(q));
      const areaMatch = (run.area_results || []).some((a) =>
        String(a.area || '').toLowerCase().includes(q)
      );
      return cityMatch || kwMatch || areaMatch;
    });
  }, [allRuns, searchTerm, statusFilter, sourceFilter]);

  const groupedDates = useMemo(() => {
    const groups = new Map<string, CronRunRecord[]>();
    for (const run of filteredRuns) {
      let key = 'unknown';
      if (run.started_at) {
        const d = new Date(run.started_at);
        if (!Number.isNaN(d.getTime())) {
          const y = d.getFullYear();
          const m = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          key = `${y}-${m}-${day}`;
        }
      }
      const list = groups.get(key) || [];
      list.push(run);
      groups.set(key, list);
    }

    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const isUnfiltered = !searchTerm.trim() && statusFilter === 'ALL' && sourceFilter === 'ALL';

    return Array.from(groups.entries()).map(([dateKey, runs]) => {
      const sorted = [...runs].sort(
        (a, b) => new Date(b.started_at || 0).getTime() - new Date(a.started_at || 0).getTime()
      );
      let dateLabel = 'Unknown Date';
      if (dateKey !== 'unknown') {
        const [y, m, d] = dateKey.split('-').map(Number);
        dateLabel = new Date(y, m - 1, d).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });
      }

      const triggers = Array.from(new Set(sorted.map((r) => r.trigger_type).filter(Boolean))).join(', ') || 'Manual';
      const hasLegacy = sorted.some((r) => Boolean(r.is_legacy));
      const cities = Array.from(new Set(sorted.map((r) => r.city).filter(Boolean))).join(', ') || '—';
      const keywords = Array.from(
        new Set(sorted.flatMap((r) => r.keywords || []).map((k) => String(k).trim()).filter(Boolean))
      ).join(', ') || '—';

      const dailyLimit = Math.max(...sorted.map((r) => Number(r.daily_limit) || 500));
      const sumRunLeads = sorted.reduce((acc, r) => acc + (Number(r.leads_collected) || 0), 0);
      const totalLeads =
        dateKey === todayKey && isUnfiltered && monitor?.today_collected !== undefined
          ? Math.max(sumRunLeads, monitor.today_collected)
          : sumRunLeads;

      const processedAreas = sorted.flatMap((r) =>
        (r.area_results || []).filter((a) => String(a.status || '').toUpperCase() !== 'PENDING')
      );
      const totalAreas = Math.max(...sorted.map((r) => Number(r.total_areas) || 0));
      const completedAreasCount = processedAreas.length || sorted.reduce((acc, r) => acc + (Number(r.completed_areas) || 0), 0);

      const statuses = sorted.map((r) => String(r.status || '').toUpperCase());
      let groupStatus = statuses[0] || 'STOPPED';
      if (statuses.includes('RUNNING')) {
        groupStatus = 'RUNNING';
      } else if (totalLeads >= dailyLimit) {
        groupStatus = 'COMPLETED';
      } else if (statuses.every((s) => s === 'COMPLETED')) {
        groupStatus = 'COMPLETED';
      } else if (statuses.some((s) => s === 'COMPLETED' || s === 'PARTIALLY_COMPLETED')) {
        groupStatus = 'PARTIALLY_COMPLETED';
      } else if (statuses.every((s) => s === 'FAILED')) {
        groupStatus = 'FAILED';
      } else if (statuses.every((s) => s === 'CANCELLED')) {
        groupStatus = 'CANCELLED';
      } else {
        groupStatus = 'STOPPED';
      }

      const latestRun = sorted[0];
      const timeRange =
        sorted.length > 1 && sorted[sorted.length - 1]?.started_at && latestRun?.started_at
          ? `${new Date(sorted[sorted.length - 1].started_at!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} – ${new Date(latestRun.started_at!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
          : latestRun?.started_at
          ? new Date(latestRun.started_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : '—';

      return {
        dateKey,
        dateLabel,
        runs: sorted,
        runCount: sorted.length,
        triggers,
        hasLegacy,
        cities,
        keywords,
        groupStatus,
        totalLeads,
        dailyLimit,
        completedAreasCount,
        totalAreas,
        processedAreas,
        timeRange,
      };
    });
  }, [filteredRuns, monitor?.today_collected, searchTerm, statusFilter, sourceFilter]);

  const toggleExpand = (dateKey: string) => {
    setExpandedDates((prev) => ({ ...prev, [dateKey]: !prev[dateKey] }));
  };

  return (
    <div className="space-y-5">
      {/* Top KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Total Executions</span>
            <History className="w-4 h-4 text-blue-600" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-1.5">{stats.total}</p>
          <p className="text-[11px] text-slate-400 mt-0.5">Recorded scheduler &amp; legacy runs</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Lifetime Auto Leads</span>
            <Sparkles className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-1.5">
            {stats.lifetimeLeads.toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Total leads collected automatically</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Completed Runs</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-1.5">{stats.completed}</p>
          <p className="text-[11px] text-slate-400 mt-0.5">Finished or partial runs</p>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-[0_2px_16px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Legacy History</span>
            <Layers className="w-4 h-4 text-indigo-600" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mt-1.5">{stats.legacy}</p>
          <p className="text-[11px] text-slate-400 mt-0.5">Previous Auto LeadFinder records</p>
        </div>
      </div>

      {/* Filters & Search Bar */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by city, keyword, or area..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Status Pills */}
          <div className="flex flex-wrap items-center gap-1 bg-slate-100/80 p-1 rounded-xl">
            {(['ALL', 'RUNNING', 'COMPLETED', 'STOPPED', 'CANCELLED', 'FAILED'] as StatusFilter[]).map(
              (st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={cn(
                    'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer',
                    statusFilter === st
                      ? 'bg-white text-blue-600 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  {st}
                </button>
              )
            )}
          </div>

          {/* Source Filter */}
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as SourceFilter)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            <option value="ALL">All Sources</option>
            <option value="CURRENT">Current Scheduler</option>
            <option value="LEGACY">Legacy Auto LeadFinder</option>
          </select>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', isLoading && 'animate-spin')} />
            Refresh
          </button>
        </div>
      </div>

      {/* Execution History Table with Expandable Area Breakdown */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-blue-600" />
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Execution History
            </h4>
          </div>
          <span className="text-[11px] font-medium text-slate-500">
            Showing {groupedDates.length} {groupedDates.length === 1 ? 'day' : 'days'} ({filteredRuns.length} runs) · Click a row to view areas
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4 w-8" />
                <th className="py-2.5 px-4">Date &amp; Trigger</th>
                <th className="py-2.5 px-4">City &amp; Keywords</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Leads</th>
                <th className="py-2.5 px-4">Areas</th>
                <th className="py-2.5 px-4">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {groupedDates.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    {allRuns.length === 0
                      ? 'No execution history yet.'
                      : 'No runs match the current search or filters.'}
                  </td>
                </tr>
              ) : (
                groupedDates.map((group) => {
                  const isExpanded = Boolean(expandedDates[group.dateKey]);
                  const hasDetails = group.processedAreas.length > 0 || group.runs.length > 0;
                  return (
                    <Fragment key={group.dateKey}>
                      <tr
                        onClick={() => hasDetails && toggleExpand(group.dateKey)}
                        className={cn(
                          'transition-colors',
                          hasDetails ? 'cursor-pointer hover:bg-slate-50/80' : 'hover:bg-slate-50/40',
                          isExpanded && 'bg-blue-50/30'
                        )}
                      >
                        <td className="py-3 px-4 text-slate-400">
                          {hasDetails ? (
                            isExpanded ? (
                              <ChevronDown className="w-4 h-4 text-blue-600" />
                            ) : (
                              <ChevronRight className="w-4 h-4" />
                            )
                          ) : null}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span className="font-bold text-slate-900">{group.dateLabel}</span>
                            <span className="px-1.5 py-0.5 rounded-md bg-blue-50 border border-blue-200/70 text-[10px] font-semibold text-blue-700">
                              {group.runCount} {group.runCount === 1 ? 'run' : 'runs'}
                            </span>
                            {group.hasLegacy && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-[9.5px] font-semibold text-indigo-600 uppercase">
                                Legacy
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 capitalize mt-0.5 pl-5.5">
                            {group.triggers}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          <div className="font-semibold">{group.cities}</div>
                          <div className="text-[11px] text-slate-400 truncate max-w-xs">
                            {group.keywords}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={cn(
                              'inline-flex px-2 py-0.5 rounded-full border text-[10.5px] font-semibold',
                              statusBadgeClass(group.groupStatus)
                            )}
                          >
                            {group.groupStatus}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-800 whitespace-nowrap">
                          {group.totalLeads} / {group.dailyLimit}
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {group.completedAreasCount} / {group.totalAreas}
                        </td>
                        <td className="py-3 px-4 text-[11px] text-slate-500 whitespace-nowrap">
                          {group.timeRange}
                        </td>
                      </tr>

                      {isExpanded && hasDetails && (
                        <tr key={`${group.dateKey}-details`} className="bg-slate-50/70">
                          <td colSpan={7} className="px-6 py-4 space-y-3">
                            {group.processedAreas.length > 0 && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-80 overflow-y-auto pr-1">
                                {group.processedAreas.map((area, idx) => {
                                  const dur = formatDuration(area.duration_seconds);
                                  return (
                                    <div
                                      key={`${group.dateKey}-${area.area}-${area.job_id || idx}`}
                                      className="p-2.5 rounded-xl border border-slate-200/80 bg-white flex items-center justify-between gap-2"
                                    >
                                      <div className="min-w-0">
                                        <p
                                          className="text-xs font-semibold text-slate-800 truncate"
                                          title={area.area}
                                        >
                                          {area.area || 'Area'}
                                        </p>
                                        <div className="flex items-center gap-2 mt-1">
                                          <span
                                            className={cn(
                                              'inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold',
                                              statusBadgeClass(area.status)
                                            )}
                                          >
                                            {area.status === 'RUNNING' && (
                                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                            )}
                                            {area.status === 'COMPLETED' && (
                                              <CheckCircle2 className="w-2.5 h-2.5" />
                                            )}
                                            {area.status === 'FAILED' && (
                                              <XCircle className="w-2.5 h-2.5" />
                                            )}
                                            {(area.status === 'EXHAUSTED' || area.status === 'Leads Are Not Available') && (
                                              <AlertCircle className="w-2.5 h-2.5" />
                                            )}
                                            {area.status === 'PENDING' && (
                                              <Clock className="w-2.5 h-2.5" />
                                            )}
                                            {area.status === 'EXHAUSTED' ? 'Leads Are Not Available' : area.status}
                                          </span>
                                          <span className="text-[11px] font-medium text-slate-600">
                                            {area.leads_saved} leads
                                          </span>
                                          {dur && (
                                            <span className="text-[10.5px] text-slate-400">
                                              · {dur}
                                            </span>
                                          )}
                                        </div>
                                      </div>

                                      {area.job_id && (
                                        <Link
                                          href={`/dashboard/search/job/detail?id=${area.job_id}`}
                                          onClick={(e) => e.stopPropagation()}
                                          title="View extracted leads"
                                          className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-blue-50 text-slate-500 hover:text-blue-600 shrink-0"
                                        >
                                          <ExternalLink className="w-3.5 h-3.5" />
                                        </Link>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
