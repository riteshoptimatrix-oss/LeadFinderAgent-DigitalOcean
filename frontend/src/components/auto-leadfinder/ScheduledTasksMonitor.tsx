'use client';

import React, { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { toast } from 'sonner';

import {
  Clock,
  RotateCcw,
  CheckCircle2,
  XCircle,
  Loader2,
  Calendar,
  MapPin,
  TrendingUp,
  ShieldCheck,
  Target,
  Sparkles,
  Compass,
  Check,
  Timer,
  Layers,
  ArrowUpRight,
  Trash2,
  AlertTriangle,
  Square,
  Search,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';

interface ScheduledTasksMonitorProps {
  userEmail?: string;
  isKutchUser?: boolean;
  onScheduleDeleted?: () => void;
}

interface ScheduledTaskItem {
  id: string;
  status: string;
  leads_received?: number;
  target?: number;
  progress_percentage?: number;
  area?: string;
  city?: string;
  is_upcoming?: boolean;
  day_label?: string;
  title?: string;
  scheduled_date_time?: string;
  created_at?: string;
  next_execution_time?: string;
  next_execution_relative?: string;
  area_name?: string;
  pincode?: string;
  scheduled_date?: string;
  current_area?: string;
  next_area?: string;
  active_job_id?: string | null;
  daily_collected_today?: number;
  localities_processed?: Array<{
    locality?: string;
    area?: string;
    city?: string;
    leads_collected?: number;
    status?: string;
    failure_reason?: string;
    next_area?: string;
  }>;
}

/**
 * Normalizes and deduplicates location components into a clean, human-readable address.
 * Eliminates duplicate components (e.g., area == city, or city == district)
 * while preserving distinct locality, city, district, state, country.
 * E.g. "Ahmedabad, Ahmedabad, Ahmedabad, Gujarat, India" -> "Ahmedabad, Gujarat, India"
 * E.g. "Ashram Road, Ahmedabad, Ahmedabad, Gujarat, India" -> "Ashram Road, Ahmedabad, Gujarat, India"
 */
function formatCleanLocation(...args: (string | undefined | null)[]): string {
  const seen = new Set<string>();
  const parts: string[] = [];

  for (const item of args) {
    if (!item) continue;
    const tokens = item.split(',').map((s) => s.trim()).filter(Boolean);
    for (const token of tokens) {
      const lower = token.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        parts.push(token);
      }
    }
  }

  return parts.join(', ');
}

export default function ScheduledTasksMonitor({
  userEmail,
  isKutchUser = false,
  onScheduleDeleted
}: ScheduledTasksMonitorProps) {
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const pageSize = 20;

  const handleFilterChange = (nextStatus: string) => {
    setFilterStatus(nextStatus);
    setCurrentPage(1);
  };
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<
    | { mode: 'all' }
    | { mode: 'selected' }
    | { mode: 'single'; item: ScheduledTaskItem }
    | null
  >(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);
  const [stoppingRunId, setStoppingRunId] = useState<string | null>(null);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = deleteDialogRef.current;
    if (!dialog) return;
    if (deleteTarget && !dialog.open) {
      dialog.showModal();
    } else if (!deleteTarget && dialog.open) {
      dialog.close();
    }
  }, [deleteTarget]);

  // Query live scheduled tasks from the backend for this specific user
  const {
    data: tasksData,
    isLoading,
    isError,
    refetch,
    isRefetching
  } = useQuery({
    queryKey: ['scheduled-tasks-live-monitor', userEmail],
    queryFn: async () => {
      const res = await api.get('/auto-leadfinder/scheduled-tasks', {
        params: { user_email: userEmail }
      });
      return res.data;
    },
    refetchInterval: (query) => {
      const list = (query.state.data as { lead_schedules?: ScheduledTaskItem[] } | undefined)?.lead_schedules || [];
      return list.some((s) => s.status === 'RUNNING') ? 3000 : 10000;
    },
    refetchIntervalInBackground: false,
  });

  const schedules: ScheduledTaskItem[] = tasksData?.lead_schedules || [];
  const serverTime = tasksData?.server_time_ist || 'Loading server time...';
  const summary = tasksData?.summary || {};
  const skippedDatesCount = Number(summary.skipped_dates_count || 0);
  const completedAreasCount = Number(summary.completed_areas_count || 0);
  const allAreasCompleted = Boolean(summary.all_areas_completed);

  // Calculate live counters with complete status coverage (including Cancelled / Paused)
  const scheduledCount = schedules.filter((s) => s.status === 'SCHEDULED').length;
  const runningCount = schedules.filter((s) => s.status === 'RUNNING').length;
  const completedCount = schedules.filter(
    (s) => s.status === 'COMPLETED' || s.status === 'PARTIALLY_COMPLETED'
  ).length;
  const failedCount = schedules.filter((s) => s.status === 'FAILED').length;
  const cancelledCount = schedules.filter(
    (s) => s.status === 'CANCELLED' || s.status === 'DISABLED' || s.status === 'PAUSED'
  ).length;

  const filteredSchedules = schedules.filter((item) => {
    if (filterStatus === 'CANCELLED') {
      if (!(item.status === 'CANCELLED' || item.status === 'DISABLED' || item.status === 'PAUSED')) {
        return false;
      }
    } else if (filterStatus === 'COMPLETED') {
      if (item.status !== 'COMPLETED' && item.status !== 'PARTIALLY_COMPLETED') {
        return false;
      }
    } else if (filterStatus !== 'ALL' && item.status !== filterStatus) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const hay = `${item.title || ''} ${item.area_name || ''} ${item.city || ''} ${item.area || ''} ${item.pincode || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filteredSchedules.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedSchedules = filteredSchedules.slice((safePage - 1) * pageSize, safePage * pageSize);

  const tabList = [
    { id: 'ALL', label: 'All Schedules', count: schedules.length },
    { id: 'SCHEDULED', label: 'Scheduled', count: scheduledCount },
    { id: 'RUNNING', label: 'Running', count: runningCount },
    { id: 'COMPLETED', label: 'Completed', count: completedCount },
    { id: 'FAILED', label: 'Failed', count: failedCount },
    ...(cancelledCount > 0 ? [{ id: 'CANCELLED', label: 'Cancelled', count: cancelledCount }] : [])
  ];

  const isSelectable = (item: ScheduledTaskItem) =>
    item.id !== 'unconfigured_user_notice' &&
    item.id !== 'disabled_automation_notice' &&
    !item.id.startsWith('completed_area_');

  const selectableFiltered = filteredSchedules.filter(isSelectable);
  const allFilteredSelected =
    selectableFiltered.length > 0 && selectableFiltered.every((item) => selectedIds.has(item.id));

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(selectableFiltered.map((item) => item.id)));
    }
  };

  const handleRestoreSchedules = async (opts: { restore_skipped_dates?: boolean; reset_completed_areas?: boolean }) => {
    setIsRestoring(true);
    try {
      await api.post('/auto-leadfinder/schedules/restore', opts, {
        params: { user_email: userEmail },
      });
      toast.success(
        opts.reset_completed_areas
          ? 'Completed areas reset. All areas are back in the schedule queue.'
          : 'Skipped upcoming dates restored.'
      );
      refetch();
      onScheduleDeleted?.();
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { detail?: string } }; message?: string };
      toast.error(errorObj?.response?.data?.detail || errorObj?.message || 'Failed to restore schedules.');
    } finally {
      setIsRestoring(false);
    }
  };

  const handleStopRun = async (runId: string) => {
    setStoppingRunId(runId);
    try {
      await api.post(`/auto-leadfinder/runs/${encodeURIComponent(runId)}/stop`, null, {
        params: { user_email: userEmail },
      });
      toast.success('Stopped active scraping run.');
      refetch();
      onScheduleDeleted?.();
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { detail?: string } }; message?: string };
      const msg = errorObj?.response?.data?.detail || errorObj?.message || 'Failed to stop run.';
      toast.error(msg);
    } finally {
      setStoppingRunId(null);
    }
  };

  // Handler for Delete (All / Selected / Single schedule)
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      if (deleteTarget.mode === 'all') {
        await api.delete('/auto-leadfinder/schedules', {
          params: { user_email: userEmail }
        });
        toast.success(`All schedules and execution logs for ${userEmail || 'selected user'} have been deleted.`);
        setSelectedIds(new Set());
      } else if (deleteTarget.mode === 'selected') {
        const selectedItems = schedules.filter((s) => selectedIds.has(s.id));
        const ids = Array.from(selectedIds);
        const areas = selectedItems
          .filter((s) => s.id.startsWith('upcoming_') && s.area_name)
          .map((s) => ({ area_name: s.area_name, city: s.city }));
        const dates = selectedItems
          .filter((s) => !s.id.startsWith('upcoming_') || !s.area_name)
          .map((s) => s.scheduled_date)
          .filter((d): d is string => Boolean(d));
        await api.post(
          '/auto-leadfinder/schedules/delete-selected',
          { schedule_ids: ids, scheduled_dates: dates, areas },
          { params: { user_email: userEmail } }
        );
        toast.success(`Deleted ${ids.length} selected schedule(s).`);
        setSelectedIds(new Set());
      } else if (deleteTarget.mode === 'single') {
        const item = deleteTarget.item;
        const isUpcoming = item.id.startsWith('upcoming_');
        await api.delete(`/auto-leadfinder/schedules/${encodeURIComponent(item.id)}`, {
          params: {
            user_email: userEmail,
            ...(isUpcoming && item.area_name
              ? { area_name: item.area_name, ...(item.city ? { city: item.city } : {}) }
              : item.scheduled_date
                ? { scheduled_date: item.scheduled_date }
                : {}),
          },
        });
        toast.success(`Deleted schedule "${item.title || item.area_name || item.id}".`);
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
      }
      setDeleteTarget(null);
      refetch();
      onScheduleDeleted?.();
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { detail?: string } }; message?: string };
      const msg = errorObj?.response?.data?.detail || errorObj?.message || 'Failed to delete schedule(s).';
      toast.error(msg);
    } finally {
      setIsDeleting(false);
    }
  };

  // Render Status Badge matching Leads Page & Mail Sender minimal pills
  const renderStatusBadge = (status: string) => {
    switch (status) {
      case 'RUNNING':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200 animate-pulse">
            <Loader2 className="w-3 h-3 animate-spin text-blue-600" />
            <span>Running</span>
          </span>
        );
      case 'SCHEDULED':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
            <span>Scheduled</span>
          </span>
        );
      case 'COMPLETED':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>Completed</span>
          </span>
        );
      case 'PARTIALLY_COMPLETED':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            <span>Partial Results</span>
          </span>
        );
      case 'FAILED':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
            <XCircle className="w-3.5 h-3.5 text-rose-600" />
            <span>Failed</span>
          </span>
        );
      case 'DISABLED':
      case 'PAUSED':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
            <span>Paused</span>
          </span>
        );
      case 'CANCELLED':
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
            <span>Cancelled</span>
          </span>
        );
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Real-Time Control & Metric Header */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-blue-50 border border-blue-100/80 flex items-center justify-center text-blue-600 shrink-0">
              <Calendar className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  LeadFinder Schedule &amp; Execution Tracker
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Live Sync (3s)
                </span>
                {userEmail && (
                  <span className="text-xs text-slate-400 font-medium">
                    User: <strong className="text-slate-700">{userEmail}</strong>
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Displays all scheduled areas, execution dates, live statuses, and leads received.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-center flex-wrap">
            <div className="bg-slate-50/80 border border-slate-200/80 px-3 py-1.5 rounded-full text-xs flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-slate-500 text-[11px]">Server Time:</span>
              <span className="font-semibold text-slate-800 text-[11px]">{serverTime}</span>
            </div>

            <button
              type="button"
              onClick={() => refetch()}
              className="w-9 h-9 rounded-full border border-slate-200/80 bg-slate-50/80 hover:bg-slate-100 text-slate-600 hover:text-slate-900 transition-all flex items-center justify-center cursor-pointer"
              title="Force Refresh"
              aria-label="Force Refresh"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${isRefetching ? 'animate-spin' : ''}`} />
            </button>

            {skippedDatesCount > 0 && (
              <button
                type="button"
                disabled={isRestoring}
                onClick={() => handleRestoreSchedules({ restore_skipped_dates: true, reset_completed_areas: false })}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-semibold bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 transition-colors cursor-pointer disabled:opacity-50"
                title="Restore deleted upcoming schedule dates"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restore Skipped ({skippedDatesCount})</span>
              </button>
            )}

            {completedAreasCount > 0 && (
              <button
                type="button"
                disabled={isRestoring}
                onClick={() => handleRestoreSchedules({ restore_skipped_dates: false, reset_completed_areas: true })}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-semibold bg-slate-50/80 hover:bg-slate-100 border border-slate-200/80 text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                title="Allow completed areas to be scheduled again"
              >
                <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                <span>Reset Completed ({completedAreasCount})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setDeleteTarget({ mode: 'all' })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 transition-colors cursor-pointer"
              title="Delete all schedules for this user only"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-600" />
              <span>Delete All Schedules</span>
            </button>
          </div>
        </div>

        {/* Quick KPI Summary Cards (Matches Leads Page 1:1) */}
        <div className={`grid grid-cols-2 ${cancelledCount > 0 ? 'sm:grid-cols-3 lg:grid-cols-5' : 'sm:grid-cols-4'} gap-2.5`}>
          <button
            type="button"
            onClick={() => handleFilterChange(filterStatus === 'SCHEDULED' ? 'ALL' : 'SCHEDULED')}
            className={`text-left rounded-xl border px-3.5 py-2.5 transition-all cursor-pointer shadow-2xs hover:shadow-xs ${
              filterStatus === 'SCHEDULED'
                ? 'ring-2 ring-amber-500/25 border-amber-400 bg-amber-50/40'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 truncate">Scheduled</span>
              <span className="w-2 h-2 rounded-full shrink-0 bg-amber-500" />
            </div>
            <div className="mt-1 text-lg font-bold tracking-tight text-slate-900 tabular-nums">
              {scheduledCount}
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleFilterChange(filterStatus === 'RUNNING' ? 'ALL' : 'RUNNING')}
            className={`text-left rounded-xl border px-3.5 py-2.5 transition-all cursor-pointer shadow-2xs hover:shadow-xs ${
              filterStatus === 'RUNNING'
                ? 'ring-2 ring-blue-500/25 border-blue-400 bg-blue-50/30'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 truncate">Running Now</span>
              <span className={`w-2 h-2 rounded-full shrink-0 bg-blue-600 ${runningCount > 0 ? 'animate-pulse' : ''}`} />
            </div>
            <div className="mt-1 text-lg font-bold tracking-tight text-slate-900 tabular-nums">
              {runningCount}
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleFilterChange(filterStatus === 'COMPLETED' ? 'ALL' : 'COMPLETED')}
            className={`text-left rounded-xl border px-3.5 py-2.5 transition-all cursor-pointer shadow-2xs hover:shadow-xs ${
              filterStatus === 'COMPLETED'
                ? 'ring-2 ring-emerald-500/25 border-emerald-400 bg-emerald-50/40'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 truncate">Completed</span>
              <span className="w-2 h-2 rounded-full shrink-0 bg-emerald-500" />
            </div>
            <div className="mt-1 text-lg font-bold tracking-tight text-slate-900 tabular-nums">
              {completedCount}
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleFilterChange(filterStatus === 'FAILED' ? 'ALL' : 'FAILED')}
            className={`text-left rounded-xl border px-3.5 py-2.5 transition-all cursor-pointer shadow-2xs hover:shadow-xs ${
              filterStatus === 'FAILED'
                ? 'ring-2 ring-rose-500/25 border-rose-400 bg-rose-50/40'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 truncate">Failed / Errored</span>
              <span className="w-2 h-2 rounded-full shrink-0 bg-rose-500" />
            </div>
            <div className="mt-1 text-lg font-bold tracking-tight text-slate-900 tabular-nums">
              {failedCount}
            </div>
          </button>

          {cancelledCount > 0 && (
            <button
              type="button"
              onClick={() => handleFilterChange(filterStatus === 'CANCELLED' ? 'ALL' : 'CANCELLED')}
              className={`text-left rounded-xl border px-3.5 py-2.5 transition-all cursor-pointer shadow-2xs hover:shadow-xs ${
                filterStatus === 'CANCELLED'
                  ? 'ring-2 ring-slate-500/25 border-slate-400 bg-slate-50'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500 truncate">Cancelled</span>
                <span className="w-2 h-2 rounded-full shrink-0 bg-slate-400" />
              </div>
              <div className="mt-1 text-lg font-bold tracking-tight text-slate-900 tabular-nums">
                {cancelledCount}
              </div>
            </button>
          )}
        </div>
      </div>

      {/* All-Areas-Completed Banner */}
      {allAreasCompleted && (
        <div className="bg-blue-50/70 border border-blue-200/80 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs sm:text-sm font-bold text-slate-900">All discovered areas have been completed</h4>
              <p className="text-xs text-slate-600 mt-0.5">
                Every area in your current queue has finished. Reset completed areas to re-run them, or configure a new target city.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isRestoring}
            onClick={() => handleRestoreSchedules({ restore_skipped_dates: true, reset_completed_areas: true })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-all cursor-pointer shrink-0 disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Completed Areas</span>
          </button>
        </div>
      )}

      {/* Prominent banner if automation is disabled/paused */}
      {schedules.some((s) => s.status === 'DISABLED' || s.id === 'disabled_automation_notice') && (
        <div className="bg-amber-50/70 border border-amber-200/80 rounded-2xl p-4 flex items-center gap-3 animate-in fade-in">
          <div className="w-9 h-9 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs sm:text-sm font-bold text-amber-950">Auto LeadFinder is Currently Paused</h4>
            <p className="text-xs text-amber-800 mt-0.5">
              Daily automated scraping has been paused for <strong>{userEmail || 'this user'}</strong>. No automated runs will execute until Daily Automation is enabled.
            </p>
          </div>
        </div>
      )}

      {/* Filter Tabs Bar (Matches Mail Sender Pill Navigation) */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-2.5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-1 flex-wrap">
          {tabList.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleFilterChange(tab.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                filterStatus === tab.id
                  ? 'bg-blue-50 text-blue-700 border border-blue-200/80 ring-2 ring-blue-500/10'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 border border-transparent'
              }`}
            >
              {tab.label}
              <span className="ml-1.5 text-[11px] opacity-75">
                ({tab.count})
              </span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 px-2 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search area, city, pincode..."
              aria-label="Search scheduled tasks"
              className="w-48 sm:w-56 pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-full text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all"
            />
          </div>
          {selectableFiltered.length > 0 && (
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={allFilteredSelected}
                onChange={toggleSelectAll}
                className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
              />
              <span>Select all</span>
            </label>
          )}
          <span className="text-xs text-slate-400 font-medium">
            Showing {paginatedSchedules.length} of {filteredSchedules.length} tasks
          </span>
        </div>
      </div>

      {/* Selected Schedules Action Banner (Matches Leads Page 1:1) */}
      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 bg-blue-50 border border-blue-200 rounded-2xl shadow-xs">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-blue-800">
            <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />
            <span>{selectedIds.size} schedule{selectedIds.size === 1 ? '' : 's'} selected</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDeleteTarget({ mode: 'selected' })}
              className="px-3.5 py-1.5 bg-white border border-rose-200 hover:bg-rose-50 text-rose-600 rounded-lg text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Selected</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Schedules List */}
      <div className="space-y-2.5">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-20 bg-white rounded-2xl border border-slate-200 shadow-2xs gap-3">
            <div className="w-9 h-9 border-3 border-blue-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-sm font-medium text-slate-500">Loading live schedule queue...</p>
          </div>
        ) : isError ? (
          <div className="bg-white border border-rose-200 rounded-2xl p-12 text-center space-y-3 shadow-2xs">
            <AlertTriangle className="w-10 h-10 text-rose-400 mx-auto" />
            <h4 className="text-base font-bold text-slate-800">Unable to load schedule queue</h4>
            <p className="text-sm text-slate-500 max-w-sm mx-auto">
              Something went wrong while fetching live schedules. Please retry.
            </p>
            <button
              type="button"
              onClick={() => refetch()}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : filteredSchedules.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center space-y-2 shadow-2xs">
            <Calendar className="w-10 h-10 text-slate-300 mx-auto mb-1" />
            <h4 className="text-base font-bold text-slate-800">No Schedules Found</h4>
            <p className="text-sm text-slate-400 max-w-sm mx-auto">
              There are currently no active or historical schedules matching this filter for {userEmail || 'this user'}.
            </p>
          </div>
        ) : (
          paginatedSchedules.map((item) => {
            const isCompleted = item.status === 'COMPLETED';
            const isRunning = item.status === 'RUNNING';

            const receivedLeads = typeof item.leads_received === 'number' && !isNaN(item.leads_received) && item.leads_received > 0
              ? item.leads_received
              : 0;
            const targetQuota = typeof item.target === 'number' && !isNaN(item.target) && item.target > 0
              ? item.target
              : 100;

            const calculatedPercentage = typeof item.progress_percentage === 'number' && !isNaN(item.progress_percentage)
              ? item.progress_percentage
              : targetQuota > 0
                ? Math.round((receivedLeads / targetQuota) * 100)
                : 0;

            const visualBarWidth = Math.min(100, Math.max(0, calculatedPercentage));
            const cleanTargetArea = formatCleanLocation(item.area, item.city);

            const itemSelectable = isSelectable(item);
            const isSelected = selectedIds.has(item.id);

            return (
              <div
                key={item.id}
                className={`bg-white border rounded-2xl p-4 transition-all shadow-2xs hover:shadow-xs ${
                  isSelected
                    ? 'border-blue-400 ring-2 ring-blue-500/15 bg-blue-50/20'
                    : isRunning
                      ? 'border-blue-300 ring-2 ring-blue-500/10'
                      : item.is_upcoming
                        ? 'border-slate-200/80'
                        : 'border-slate-200/60 bg-slate-50/30'
                }`}
              >
                {/* Header row with Checkbox, Day label, Title & Delete button */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3 mb-3">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    {itemSelectable && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelect(item.id)}
                        aria-label={`Select ${item.title || item.area_name || 'schedule'}`}
                        className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                      />
                    )}
                    {item.day_label ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                        {item.day_label}
                      </span>
                    ) : isRunning ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200 flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse" />
                        Active Run
                      </span>
                    ) : (
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600">
                        Past Run
                      </span>
                    )}
                    <h4 className="text-sm font-bold text-slate-900">{item.title}</h4>
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-center">
                    <span className="text-xs text-slate-400 font-medium">
                      {isRunning ? 'Started At: ' : item.is_upcoming ? 'Planned Run: ' : 'Executed At: '}
                      <strong className="text-slate-700">{item.scheduled_date_time || item.created_at}</strong>
                    </span>
                    {!item.is_upcoming && item.active_job_id && (
                      <Link
                        href={`/dashboard/search/detail?id=${encodeURIComponent(item.active_job_id)}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 transition-colors"
                        title="Open live Search Campaign details and logs"
                      >
                        <span>{isRunning ? 'Live Campaign' : 'View Campaign'}</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </Link>
                    )}
                    {!item.is_upcoming && receivedLeads > 0 && (
                      <Link
                        href={`/dashboard/leads?is_auto_lead=auto${item.city ? `&city=${encodeURIComponent(item.city)}` : ''}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 transition-colors"
                        title="View collected leads in Leads directory"
                      >
                        <span>View Leads</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </Link>
                    )}
                    {isRunning && !item.is_upcoming && (
                      <button
                        type="button"
                        disabled={stoppingRunId === item.id}
                        onClick={() => handleStopRun(item.id)}
                        title="Stop this running schedule"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-700 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {stoppingRunId === item.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Square className="w-3 h-3 fill-current" />
                        )}
                        <span>{stoppingRunId === item.id ? 'Stopping...' : 'Stop'}</span>
                      </button>
                    )}
                    {itemSelectable && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ mode: 'single', item })}
                        title="Delete this schedule"
                        aria-label={`Delete ${item.title || item.area_name || 'schedule'}`}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* 4 Primary Details Grid */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center text-xs">
                  <div className="md:col-span-3 space-y-1 border-b md:border-b-0 md:border-r border-slate-100 pb-4 md:pb-0 md:pr-4">
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-blue-600" />
                      {isRunning ? 'Execution Status' : item.is_upcoming ? 'Next Execution' : 'Execution Time'}
                    </span>
                    <p className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                      {isRunning && !item.day_label && (
                        <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-ping inline-block" />
                      )}
                      {isRunning && !item.day_label ? 'Currently Executing' : item.next_execution_time}
                    </p>
                    <span className="text-[11px] text-blue-600 font-semibold block">
                      {isRunning && !item.day_label ? (item.next_execution_relative || 'Live Scraping Active') : item.next_execution_relative}
                    </span>
                  </div>

                  <div className="md:col-span-4 space-y-1 border-b md:border-b-0 md:border-r border-slate-100 pb-4 md:pb-0 md:pr-4">
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-amber-500" />
                      Target Area
                    </span>
                    <p className="font-bold text-slate-800 text-xs truncate" title={item.area_name || item.city}>
                      {item.area_name || item.city}
                      {item.pincode && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded-md text-[10px] bg-slate-100 text-slate-700 font-bold">
                          {item.pincode}
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-slate-400 truncate font-mono" title={cleanTargetArea}>
                      {cleanTargetArea}
                    </p>
                    {(item.current_area || item.next_area) && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {item.current_area && isRunning && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                            Active: {item.current_area}
                          </span>
                        )}
                        {item.next_area && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                            Next: {item.next_area}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="md:col-span-2 space-y-1.5 border-b md:border-b-0 md:border-r border-slate-100 pb-4 md:pb-0 md:pr-4">
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-indigo-500" />
                      Status
                    </span>
                    <div className="pt-0.5">
                      {renderStatusBadge(item.status)}
                    </div>
                  </div>

                  <div className="md:col-span-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                        <Target className="w-3.5 h-3.5 text-emerald-600" />
                        Leads Received
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                        Target: {targetQuota}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between">
                      <div className="flex items-baseline gap-1">
                        <span className={`text-xl font-bold tabular-nums ${isCompleted ? 'text-emerald-600' : isRunning ? 'text-blue-600' : 'text-slate-900'}`}>
                          {receivedLeads}
                        </span>
                        <span className="text-xs font-medium text-slate-400">/ {targetQuota} leads</span>
                      </div>
                      <span className={`text-xs font-bold tabular-nums ${calculatedPercentage >= 100 ? 'text-emerald-600' : 'text-slate-500'}`}>
                        {calculatedPercentage}%
                      </span>
                    </div>

                    <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                      <div
                        className={`h-1.5 rounded-full transition-all duration-700 ${
                          calculatedPercentage >= 100
                            ? 'bg-emerald-500'
                            : isRunning
                              ? 'bg-blue-600'
                              : 'bg-amber-400'
                        }`}
                        style={{ width: `${visualBarWidth}%` }}
                      />
                    </div>
                    {item.status === 'FAILED' && receivedLeads < targetQuota && (
                      <p className="text-xs font-semibold text-rose-700">
                        Incomplete: {Math.max(targetQuota - receivedLeads, 0)} more valid unique leads needed.
                      </p>
                    )}
                  </div>
                </div>

                {item.localities_processed && item.localities_processed.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mr-1">
                      Areas ({item.localities_processed.length}):
                    </span>
                    {item.localities_processed.map((loc, idx) => {
                      const locName = loc.locality || loc.area || loc.city || `Area ${idx + 1}`;
                      const locStatus = (loc.status || '').toUpperCase();
                      const pillCls =
                        locStatus === 'FAILED'
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : locStatus === 'PARTIAL'
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : locStatus === 'ZERO_LEADS'
                              ? 'bg-slate-100 text-slate-500 border-slate-200'
                              : 'bg-blue-50/70 text-blue-700 border-blue-200/80';
                      return (
                        <span
                          key={`${locName}-${idx}`}
                          title={loc.failure_reason || `${locName}: ${loc.leads_collected ?? 0} leads`}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${pillCls}`}
                        >
                          <span>{locName}</span>
                          <span className="font-bold">+{loc.leads_collected ?? 0}</span>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Pagination Controls when schedules exceed pageSize */}
      {totalPages > 1 && (
        <div className="bg-white border border-slate-200/70 rounded-2xl px-4 py-3 shadow-2xs flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500 font-medium">
            Page <strong className="text-slate-900">{safePage}</strong> of <strong className="text-slate-900">{totalPages}</strong> ({filteredSchedules.length} total schedules)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Native Modal Dialog for Deleting Schedules (Single / Selected / All) */}
      <dialog
        ref={deleteDialogRef}
        aria-labelledby="monitor-delete-schedules-title"
        closedby="any"
        onClose={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
        className="m-auto bg-white rounded-3xl max-w-md w-[calc(100%-2rem)] p-6 shadow-2xl border border-slate-200/80 space-y-4 overscroll-contain backdrop:bg-slate-900/50 backdrop:backdrop-blur-xs backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5 text-rose-600" />
          </div>
          <div>
            <h1 id="monitor-delete-schedules-title" className="text-base font-bold text-slate-900">
              {deleteTarget?.mode === 'all'
                ? 'Delete All Schedules?'
                : deleteTarget?.mode === 'selected'
                  ? `Delete ${selectedIds.size} Selected Schedule${selectedIds.size === 1 ? '' : 's'}?`
                  : 'Delete This Schedule?'}
            </h1>
            <p className="text-xs text-slate-500">
              User Context: <strong className="text-slate-700">{userEmail || 'selected user'}</strong>
            </p>
          </div>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed">
          {deleteTarget?.mode === 'all' ? (
            <>
              Are you sure you want to delete all schedules and execution runs for{' '}
              <strong className="text-slate-900">{userEmail || 'this user'}</strong>? This will clear scheduled tasks and historical run records for this user only.
            </>
          ) : deleteTarget?.mode === 'selected' ? (
            <>
              Are you sure you want to delete the <strong className="text-slate-900">{selectedIds.size} selected schedule(s)</strong> for{' '}
              <strong className="text-slate-900">{userEmail || 'this user'}</strong>?
            </>
          ) : (
            <>
              Are you sure you want to delete{' '}
              <strong className="text-slate-900">
                {deleteTarget?.mode === 'single' ? (deleteTarget.item.title || deleteTarget.item.area_name) : 'this schedule'}
              </strong>{' '}
              ({deleteTarget?.mode === 'single' ? (deleteTarget.item.scheduled_date_time || deleteTarget.item.created_at) : ''})?
            </>
          )}
        </p>

        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-800 leading-normal">
          <strong>Strict User Isolation:</strong> This action only affects schedules belonging to {userEmail || 'this user'}.
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            autoFocus
            disabled={isDeleting}
            onClick={() => setDeleteTarget(null)}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={isDeleting}
            onClick={handleConfirmDelete}
            className="px-5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-xs transition-all cursor-pointer flex items-center gap-1.5 disabled:opacity-50 active:scale-95"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Deleting...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {deleteTarget?.mode === 'all'
                    ? 'Yes, Delete All Schedules'
                    : deleteTarget?.mode === 'selected'
                      ? `Yes, Delete Selected (${selectedIds.size})`
                      : 'Yes, Delete Schedule'}
                </span>
              </>
            )}
          </button>
        </div>
      </dialog>
    </div>
  );
}
