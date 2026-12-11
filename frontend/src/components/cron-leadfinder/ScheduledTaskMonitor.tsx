'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Play,
  Square,
  CalendarClock,
  MapPin,
  CheckCircle2,
  Loader2,
  XCircle,
  Clock,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { cn } from '@/src/lib/utils';

export interface AreaRunItem {
  area: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'EXHAUSTED' | 'FAILED' | string;
  leads_saved: number;
  job_id?: string | null;
  keyword?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  duration_seconds?: number;
  current_step?: string | null;
  discovered?: number;
}

export interface CronRunRecord {
  run_id: string;
  trigger_type: string;
  status: string;
  city: string;
  keywords: string[];
  daily_limit: number;
  leads_collected: number;
  current_area?: string;
  current_keyword?: string;
  current_step?: string | null;
  current_stage?: string | null;
  total_areas: number;
  completed_areas: number;
  area_results: AreaRunItem[];
  started_at?: string | null;
  completed_at?: string | null;
  error?: string | null;
  is_legacy?: boolean;
}

export interface QueuedAreaItem {
  area: string;
  order: number;
  status: 'SCHEDULED' | 'QUEUED' | 'EXHAUSTED' | string;
  is_next: boolean;
}

export interface CronMonitorData {
  is_active: boolean;
  is_running: boolean;
  today_collected: number;
  daily_limit: number;
  lifetime_leads: number;
  schedule_label?: string | null;
  next_run_at?: string | null;
  starting_area?: string | null;
  queued_areas?: QueuedAreaItem[];
  active_run: CronRunRecord | null;
  recent_runs: CronRunRecord[];
}

interface ScheduledTaskMonitorProps {
  monitor: CronMonitorData | null;
  isLoading: boolean;
  isBusyAction: boolean;
  onToggleSchedule: () => void;
  onRunNow: () => void;
  onStopNow: () => void;
  onRefresh: () => void;
}

function statusBadgeClass(status: string) {
  switch (status?.toUpperCase()) {
    case 'RUNNING':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'SCHEDULED':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'QUEUED':
      return 'bg-slate-50 text-slate-600 border-slate-200';
    case 'COMPLETED':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'EXHAUSTED':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'STOPPED':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    case 'FAILED':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-50 text-slate-500 border-slate-200';
  }
}

export default function ScheduledTaskMonitor({
  monitor,
  isLoading,
  isBusyAction,
  onToggleSchedule,
  onRunNow,
  onStopNow,
  onRefresh,
}: ScheduledTaskMonitorProps) {
  const isActive = Boolean(monitor?.is_active);
  const isRunning = Boolean(monitor?.is_running);
  const todayCollected = monitor?.today_collected ?? 0;
  const dailyLimit = monitor?.daily_limit ?? 500;
  const latestRun = monitor?.active_run || monitor?.recent_runs?.[0] || null;
  const areaItems = latestRun?.area_results ?? [];
  const queuedAreas = monitor?.queued_areas ?? [];
  const nextRunFormatted = monitor?.next_run_at
    ? new Date(monitor.next_run_at).toLocaleString()
    : null;

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!isRunning) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isRunning]);

  return (
    <div className="space-y-5">
      {/* Control Bar */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shrink-0">
            <CalendarClock className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Scheduled Task &amp; Area Monitor
              </h3>
              <span
                className={cn(
                  'px-2.5 py-0.5 rounded-full border text-[11px] font-semibold',
                  isRunning
                    ? 'bg-blue-50 border-blue-200 text-blue-700'
                    : isActive
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-amber-50 border-amber-200 text-amber-700'
                )}
              >
                {isRunning ? 'Running Now' : isActive ? 'Daily Cron Active' : 'Cron Paused'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Today&apos;s Auto Leads: <strong className="text-slate-800">{todayCollected} / {dailyLimit}</strong>
              {monitor?.schedule_label && (
                <> · Scheduled: <strong className="text-slate-800">{monitor.schedule_label}</strong></>
              )}
              {nextRunFormatted && (
                <> · Next Run: <strong className="text-indigo-600">{nextRunFormatted}</strong></>
              )}
              {latestRun?.current_area && isRunning ? (
                <> · Processing: <strong className="text-blue-600">{latestRun.current_area}</strong></>
              ) : monitor?.starting_area ? (
                <> · Starting Area: <strong className="text-blue-600">{monitor.starting_area}</strong></>
              ) : null}
            </p>
            {isRunning && latestRun?.current_step && (
              <p className="text-[11px] text-blue-700 mt-1 flex items-center gap-1.5 truncate max-w-2xl" title={latestRun.current_step}>
                <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse shrink-0" />
                <span className="truncate">{latestRun.current_step}</span>
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', isLoading && 'animate-spin')} />
            Refresh
          </button>

          <button
            type="button"
            onClick={onToggleSchedule}
            disabled={isBusyAction}
            className={cn(
              'px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50',
              isActive
                ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
            )}
          >
            {isActive ? 'Pause Daily Cron' : 'Enable Daily Cron'}
          </button>

          {isRunning ? (
            <button
              type="button"
              onClick={onStopNow}
              disabled={isBusyAction}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Stop Scraping
            </button>
          ) : (
            <button
              type="button"
              onClick={onRunNow}
              disabled={isBusyAction}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Run Scraping Now
            </button>
          )}
        </div>
      </div>

      {/* Area-Wise Execution Progress */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-blue-600" />
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Area-Wise Queue &amp; Progress
            </h4>
          </div>
          {latestRun ? (
            <span className="text-[11px] font-medium text-slate-500">
              {latestRun.completed_areas} / {latestRun.total_areas} areas processed
            </span>
          ) : queuedAreas.length > 0 ? (
            <span className="text-[11px] font-medium text-slate-500">
              {queuedAreas.length} areas queued{monitor?.starting_area ? ` · Starts from ${monitor.starting_area}` : ''}
            </span>
          ) : null}
        </div>

        <div className="p-5">
          {areaItems.length > 0 ? (
            <div className="max-h-80 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pr-1">
              {areaItems.map((item, idx) => {
                const liveDuration =
                  item.status === 'RUNNING' && item.started_at
                    ? Math.max(
                        item.duration_seconds ?? 0,
                        Math.floor((nowMs - new Date(item.started_at).getTime()) / 1000)
                      )
                    : item.duration_seconds ?? 0;

                return (
                <div
                  key={`${item.area}-${idx}`}
                  className={cn(
                    'p-3 rounded-xl border flex items-center justify-between gap-2',
                    item.status === 'RUNNING'
                      ? 'border-blue-300 bg-blue-50/40'
                      : 'border-slate-200/70 bg-slate-50/50'
                  )}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 truncate" title={item.area}>
                      {item.area}
                    </p>
                    <div className="flex items-center gap-2 mt-1">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold',
                          statusBadgeClass(item.status)
                        )}
                      >
                        {item.status === 'RUNNING' && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                        {item.status === 'COMPLETED' && <CheckCircle2 className="w-2.5 h-2.5" />}
                        {item.status === 'FAILED' && <XCircle className="w-2.5 h-2.5" />}
                        {item.status === 'PENDING' && <Clock className="w-2.5 h-2.5" />}
                        {item.status}
                      </span>
                      <span className="text-[11px] font-medium text-slate-600">
                        {item.leads_saved} leads
                      </span>
                      {liveDuration > 0 && (
                        <span className="text-[10.5px] text-slate-400">
                          · {liveDuration >= 60
                            ? `${Math.floor(liveDuration / 60)}m ${liveDuration % 60}s`
                            : `${liveDuration}s`}
                        </span>
                      )}
                    </div>
                    {item.status === 'RUNNING' && item.current_step && (
                      <p className="text-[10.5px] text-blue-600 truncate mt-1" title={item.current_step}>
                        {item.current_step}
                      </p>
                    )}
                  </div>

                  {item.job_id && (
                    <Link
                      href={`/dashboard/search/job/detail?id=${item.job_id}`}
                      title="View extracted leads"
                      className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-blue-50 text-slate-500 hover:text-blue-600 shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </Link>
                  )}
                </div>
                );
              })}
            </div>
          ) : queuedAreas.length > 0 ? (
            <div className="max-h-80 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pr-1">
              {queuedAreas.map((q) => (
                <div
                  key={`${q.area}-${q.order}`}
                  className={cn(
                    'p-3 rounded-xl border flex items-center justify-between gap-2',
                    q.is_next
                      ? 'border-blue-300 bg-blue-50/40'
                      : 'border-slate-200/70 bg-slate-50/50'
                  )}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 truncate" title={q.area}>
                      #{q.order} · {q.area}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold',
                          statusBadgeClass(q.status)
                        )}
                      >
                        <Clock className="w-2.5 h-2.5" />
                        {q.is_next ? (isActive ? 'NEXT · SCHEDULED' : 'NEXT IN QUEUE') : q.status}
                      </span>
                      {q.is_next && monitor?.schedule_label && (
                        <span className="text-[10.5px] font-medium text-blue-700">
                          {monitor.schedule_label}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-400 text-center py-6">
              No discovered areas found yet. Select a city in Configuration to discover areas first.
            </p>
          )}
        </div>
      </div>

      {/* Recent Runs History */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100">
          <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
            Recent Execution History
          </h4>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Trigger</th>
                <th className="py-2.5 px-4">City &amp; Keywords</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Leads</th>
                <th className="py-2.5 px-4">Areas</th>
                <th className="py-2.5 px-4">Started</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {(monitor?.recent_runs ?? []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    No execution history yet.
                  </td>
                </tr>
              ) : (
                (monitor?.recent_runs ?? []).map((run) => (
                  <tr key={run.run_id} className="hover:bg-slate-50/60">
                    <td className="py-2.5 px-4 font-medium text-slate-700 capitalize">
                      <span>{run.trigger_type}</span>
                      {run.is_legacy && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[9.5px] font-semibold text-slate-500 uppercase">
                          Legacy
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">
                      <div className="font-semibold">{run.city}</div>
                      <div className="text-[11px] text-slate-400 truncate max-w-xs">
                        {(run.keywords || []).join(', ')}
                      </div>
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={cn(
                          'inline-flex px-2 py-0.5 rounded-full border text-[10.5px] font-semibold',
                          statusBadgeClass(run.status)
                        )}
                      >
                        {run.status}
                      </span>
                      {run.error && (
                        <p className="text-[10.5px] text-rose-600 mt-0.5 max-w-xs truncate" title={run.error}>
                          {run.error}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-slate-800">
                      {run.leads_collected} / {run.daily_limit}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">
                      {run.completed_areas} / {run.total_areas}
                    </td>
                    <td className="py-2.5 px-4 text-[11px] text-slate-500">
                      {run.started_at ? new Date(run.started_at).toLocaleString() : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
