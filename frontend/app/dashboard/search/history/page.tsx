'use client';

import { useState, useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/src/lib/axios';
import { getWebSocketUrl } from '@/src/lib/wsUrl';
import { parseSafeDate } from '@/src/lib/dateUtils';
import { toast } from 'sonner';
import { useAuthStore } from '@/src/features/auth/store';
import {
  Loader2,
  ArrowLeft,
  Trash2,
  Search,
  Filter,
  ChevronLeft,
  ChevronRight,
  CheckSquare,
  Square,
  Eye,
  Calendar,
  X,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  MapPin,
  Layers,
  Sparkles,
  Users,
} from 'lucide-react';
import Link from 'next/link';

type NormalizedStatusKey =
  | 'COMPLETED'
  | 'PARTIAL'
  | 'FAILED'
  | 'PROCESSING'
  | 'PENDING'
  | 'CANCELLED';

interface StatusMeta {
  key: NormalizedStatusKey;
  label: string;
  badgeClass: string;
  dotClass: string;
}

const STATUS_META_MAP: Record<NormalizedStatusKey, StatusMeta> = {
  COMPLETED: {
    key: 'COMPLETED',
    label: 'Completed',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    dotClass: 'bg-emerald-500',
  },
  PARTIAL: {
    key: 'PARTIAL',
    label: 'Partial Results',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200/80',
    dotClass: 'bg-amber-500',
  },
  FAILED: {
    key: 'FAILED',
    label: 'Failed',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200/80',
    dotClass: 'bg-rose-500',
  },
  PROCESSING: {
    key: 'PROCESSING',
    label: 'Processing',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200/80',
    dotClass: 'bg-blue-500 animate-pulse',
  },
  PENDING: {
    key: 'PENDING',
    label: 'Pending',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200/80',
    dotClass: 'bg-slate-400',
  },
  CANCELLED: {
    key: 'CANCELLED',
    label: 'Cancelled',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200/80',
    dotClass: 'bg-slate-400',
  },
};

function getJobId(job: any): string {
  return String(job?._id || job?.id || job?.job_id || '');
}

function getCollectedCount(job: any): number {
  return Number(job?.actual_collected ?? job?.completed_leads ?? job?.total_leads ?? 0);
}

function getTargetCount(job: any): number | null {
  const raw = job?.requested_target ?? job?.limit ?? job?.max_leads;
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

function getNormalizedStatus(job: any): StatusMeta {
  const rawStatus = String(job?.status || 'PENDING').toUpperCase();
  const collected = getCollectedCount(job);
  const target = getTargetCount(job);

  if (isAutoLeadFinderJob(job)) {
    const campStatus = String(job?.campaign_status || '').toUpperCase();
    const campTargetReached = job?.campaign_target_reached === true;

    if (rawStatus === 'FAILED') return STATUS_META_MAP.FAILED;
    if (rawStatus === 'CANCELLED' || rawStatus === 'STOPPED') return STATUS_META_MAP.CANCELLED;
    if (rawStatus === 'PENDING' || rawStatus === 'QUEUED') return STATUS_META_MAP.PENDING;
    if (
      rawStatus === 'RUNNING' ||
      rawStatus === 'PROCESSING' ||
      (campStatus === 'RUNNING' && !campTargetReached)
    ) {
      return STATUS_META_MAP.PROCESSING;
    }
    return STATUS_META_MAP.COMPLETED;
  }

  if (rawStatus === 'RUNNING' || rawStatus === 'PROCESSING') {
    return STATUS_META_MAP.PROCESSING;
  }
  if (rawStatus === 'PENDING' || rawStatus === 'QUEUED') {
    return STATUS_META_MAP.PENDING;
  }
  if (rawStatus === 'PARTIALLY_COMPLETED') {
    return STATUS_META_MAP.PARTIAL;
  }
  if (rawStatus === 'COMPLETED') {
    const isPartial =
      Boolean(job?.source_exhausted) ||
      (target !== null && target > 0 && collected < target);
    return isPartial ? STATUS_META_MAP.PARTIAL : STATUS_META_MAP.COMPLETED;
  }
  if (rawStatus === 'STOPPED') {
    return collected > 0 ? STATUS_META_MAP.PARTIAL : STATUS_META_MAP.CANCELLED;
  }
  if (rawStatus === 'FAILED') {
    return collected > 0 ? STATUS_META_MAP.PARTIAL : STATUS_META_MAP.FAILED;
  }
  if (rawStatus === 'CANCELLED' || rawStatus === 'TIMEOUT') {
    return collected > 0 ? STATUS_META_MAP.PARTIAL : STATUS_META_MAP.CANCELLED;
  }

  return STATUS_META_MAP.PENDING;
}

function getLocationLabel(job: any): string {
  const parts = [job?.area, job?.city, job?.state, job?.country].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : 'Any Location';
}

type SearchSourceFilter = 'all' | 'manual' | 'auto';

function isAutoLeadFinderJob(job: any): boolean {
  const leadSource = String(job?.lead_source || '').trim().toLowerCase();
  const source = String(job?.source || '').trim().toLowerCase();
  const provider = String(job?.provider || '').trim().toLowerCase();
  const requestedProvider = String(job?.requested_provider || '').trim().toLowerCase();
  return (
    leadSource === 'auto_leadfinder' ||
    job?.is_auto_lead === true ||
    source === 'auto_leadfinder' ||
    provider === 'auto leadfinder' ||
    requestedProvider === 'auto leadfinder'
  );
}

function getLeadSourceMeta(job: any): {
  key: 'auto' | 'manual';
  label: string;
  badgeClass: string;
  providerLabel: string | null;
} {
  if (isAutoLeadFinderJob(job)) {
    return {
      key: 'auto',
      label: 'Auto LeadFinder',
      badgeClass: 'bg-teal-50 text-teal-700 border-teal-200/80',
      providerLabel: 'Automated Discovery',
    };
  }
  const rawProvider = job?.requested_provider || job?.provider;
  const providerLabel = rawProvider ? String(rawProvider).replace(/_/g, ' ') : null;
  return {
    key: 'manual',
    label: 'Manual Search',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200/80',
    providerLabel,
  };
}

function getSearchName(job: any): string {
  const explicitName = job?.search_name || job?.name || job?.title;
  if (explicitName && String(explicitName).trim()) {
    return String(explicitName).trim();
  }
  const keyword = job?.keyword ? String(job.keyword).trim() : 'Lead Search';
  const location = [job?.city, job?.state, job?.country].filter(Boolean).join(', ');
  return location ? `${keyword} in ${location}` : keyword;
}

function formatTimestamp(value?: string | null): string | null {
  const date = parseSafeDate(value);
  if (!date) return null;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

function formatDuration(seconds?: number | null): string {
  if (seconds === undefined || seconds === null || Number.isNaN(Number(seconds))) {
    return '—';
  }
  const totalSec = Math.max(0, Math.floor(Number(seconds)));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return `${mins}m ${secs}s`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs}h ${remMins}m`;
}

export default function SearchHistoryPage() {
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((state) => state.user);

  const canDeleteJob = (job: any): boolean => {
    if (!currentUser) return false;
    if (String(currentUser.role || '').toUpperCase() === 'ADMIN') return true;
    if (!job?.user_id) return true;
    return String(job.user_id) === String(currentUser.id);
  };

  // Table & filter state
  const [page, setPage] = useState(0);
  const [pageSize] = useState(10);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState('ALL');
  const [leadSource, setLeadSource] = useState<SearchSourceFilter>('all');
  const [campaignId, setCampaignId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const cid = sp.get('campaign_id');
      if (cid) {
        setCampaignId(cid);
        setLeadSource('auto');
      }
    }
  }, []);
  const [sortBy, setSortBy] = useState('started_at');
  const [sortOrder, setSortOrder] = useState(-1);

  const [selectedJobs, setSelectedJobs] = useState<Set<string>>(new Set());
  const [deletingJobId, setDeletingJobId] = useState<string | null>(null);

  const needsClientSideFilter = status === 'PARTIAL';

  const { data: campaignsData } = useQuery({
    queryKey: ['autoLeadfinderCampaignsFilter'],
    queryFn: async () => {
      try {
        const res = await api.get('/auto-leadfinder/campaigns', { params: { limit: 50 } });
        return res.data?.data || [];
      } catch {
        return [];
      }
    },
  });
  const campaignOptions: any[] = campaignsData || [];

  // Fetch main table data using existing /search/history endpoint
  const { data, isLoading } = useQuery({
    queryKey: [
      'searchHistory',
      needsClientSideFilter ? 'all' : page,
      needsClientSideFilter ? 200 : pageSize,
      keyword,
      status === 'PARTIAL' ? 'ALL' : status,
      leadSource,
      campaignId,
      dateFrom,
      dateTo,
      sortBy,
      sortOrder,
    ],
    queryFn: async () => {
      const res = await api.get('/search/history', {
        params: {
          skip: needsClientSideFilter ? 0 : page * pageSize,
          limit: needsClientSideFilter ? 200 : pageSize,
          keyword: keyword.trim() || undefined,
          status: status === 'PARTIAL' || status === 'ALL' ? undefined : status,
          source: leadSource === 'all' ? undefined : leadSource,
          campaign_id: campaignId.trim() || undefined,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
          tz_offset: (dateFrom || dateTo) ? new Date().getTimezoneOffset() : undefined,
          sort_by: sortBy,
          sort_order: sortOrder,
        },
      });
      return res.data;
    },
    refetchInterval: (query) => {
      const list = (query.state.data as any)?.data || [];
      return list.some((j: any) => ['RUNNING', 'QUEUED', 'PENDING'].includes(String(j?.status || '').toUpperCase()))
        ? 5000
        : false;
    },
  });

  // Fetch summary counts from existing endpoint without inventing statistics
  const { data: summaryData } = useQuery({
    queryKey: ['searchHistorySummary', leadSource],
    queryFn: async () => {
      const res = await api.get('/search/history', {
        params: {
          skip: 0,
          limit: 200,
          source: leadSource === 'all' ? undefined : leadSource,
          sort_by: 'started_at',
          sort_order: -1,
        },
      });
      return res.data;
    },
  });

  const summaryStats = useMemo(() => {
    const allJobs: any[] = summaryData?.data || [];
    const totalCount = summaryData?.total ?? allJobs.length;
    let completed = 0;
    let partial = 0;
    let failed = 0;

    allJobs.forEach((job) => {
      const meta = getNormalizedStatus(job);
      if (meta.key === 'COMPLETED') completed += 1;
      else if (meta.key === 'PARTIAL') partial += 1;
      else if (meta.key === 'FAILED') failed += 1;
    });

    return {
      total: totalCount,
      completed,
      partial,
      failed,
    };
  }, [summaryData]);

  const rawJobs: any[] = data?.data || [];

  const filteredJobs = useMemo(() => {
    if (!needsClientSideFilter) return rawJobs;

    const fromTime = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTime = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

    return rawJobs.filter((job) => {
      if (status === 'PARTIAL' && getNormalizedStatus(job).key !== 'PARTIAL') {
        return false;
      }
      if (fromTime !== null || toTime !== null) {
        const rawTs = job?.started_at || job?.created_at;
        if (!rawTs) return false;
        const parsed = parseSafeDate(rawTs);
        if (!parsed) return false;
        const jobTime = parsed.getTime();
        if (fromTime !== null && jobTime < fromTime) return false;
        if (toTime !== null && jobTime > toTime) return false;
      }
      return true;
    });
  }, [rawJobs, needsClientSideFilter, status, dateFrom, dateTo]);

  const total = needsClientSideFilter ? filteredJobs.length : (data?.total || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const jobs = useMemo(() => {
    if (!needsClientSideFilter) return filteredJobs;
    return filteredJobs.slice(page * pageSize, (page + 1) * pageSize);
  }, [filteredJobs, needsClientSideFilter, page, pageSize]);

  const hasActiveFilters =
    Boolean(keyword.trim()) ||
    status !== 'ALL' ||
    leadSource !== 'all' ||
    Boolean(campaignId.trim()) ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const clearFilters = () => {
    setKeyword('');
    setStatus('ALL');
    setLeadSource('all');
    setCampaignId('');
    setDateFrom('');
    setDateTo('');
    setPage(0);
  };

  const sourceCounts = data?.source_counts || summaryData?.source_counts || null;

  // Real-time UI updates for active jobs without polling
  const activeJobSignature = jobs
    .filter((j: any) => ['RUNNING', 'PENDING', 'PROCESSING'].includes(String(j.status || '').toUpperCase()))
    .map((j: any) => `${getJobId(j)}-${j.status}`)
    .join(',');

  useEffect(() => {
    const activeJobs = jobs.filter((j: any) =>
      ['RUNNING', 'PENDING', 'PROCESSING'].includes(String(j.status || '').toUpperCase())
    );
    if (activeJobs.length === 0) return;

    const sockets: WebSocket[] = [];
    const currentQueryKey = [
      'searchHistory',
      needsClientSideFilter ? 'all' : page,
      needsClientSideFilter ? 200 : pageSize,
      keyword,
      status === 'PARTIAL' ? 'ALL' : status,
      leadSource,
      campaignId,
      sortBy,
      sortOrder,
    ];

    activeJobs.forEach((job: any) => {
      const jobId = getJobId(job);
      if (!jobId) return;

      const finalWsUrl = getWebSocketUrl(`/api/v1/ws/search/${jobId}`);
      const ws = new WebSocket(finalWsUrl);

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          const type = payload.event_type || payload.type;

          if (!type || type === 'heartbeat' || type === 'LOG') return;

          queryClient.setQueryData(currentQueryKey, (oldData: any) => {
            if (!oldData || !oldData.data) return oldData;

            let changed = false;
            const newJobs = oldData.data.map((j: any) => {
              if (getJobId(j) === jobId) {
                const updated = { ...j };
                if (type === 'new_lead' && payload.total_saved !== undefined) {
                  updated.total_leads = payload.total_saved;
                  updated.actual_collected = payload.total_saved;
                  changed = true;
                }
                if (type === 'SEARCH_PROGRESS' && payload.data) {
                  if (payload.data.status !== undefined) updated.status = payload.data.status;
                  if (payload.data.elapsed_time !== undefined) {
                    updated.duration_seconds = Math.floor(payload.data.elapsed_time);
                  }
                  if (payload.data.businesses_found !== undefined) {
                    updated.total_leads = payload.data.businesses_found;
                    updated.actual_collected = payload.data.businesses_found;
                  }
                  changed = true;
                }
                if (type === 'SEARCH_COMPLETED') {
                  updated.status = payload.data?.status || 'COMPLETED';
                  if (payload.data?.actual_collected !== undefined) {
                    updated.actual_collected = payload.data.actual_collected;
                  }
                  if (payload.data?.requested_target !== undefined) {
                    updated.requested_target = payload.data.requested_target;
                  }
                  if (payload.data?.businesses_found !== undefined) {
                    updated.total_leads = payload.data.businesses_found;
                  }
                  if (payload.data?.source_exhausted !== undefined) {
                    updated.source_exhausted = payload.data.source_exhausted;
                  }
                  changed = true;
                  setTimeout(() => {
                    queryClient.invalidateQueries({ queryKey: ['searchHistory'] });
                    queryClient.invalidateQueries({ queryKey: ['searchHistorySummary'] });
                  }, 1000);
                }
                if (type === 'SEARCH_FAILED') {
                  updated.status = 'FAILED';
                  changed = true;
                  setTimeout(() => {
                    queryClient.invalidateQueries({ queryKey: ['searchHistorySummary'] });
                  }, 1000);
                }
                if (type === 'job_stopped') {
                  updated.status = 'STOPPED';
                  changed = true;
                  setTimeout(() => {
                    queryClient.invalidateQueries({ queryKey: ['searchHistorySummary'] });
                  }, 1000);
                }
                return updated;
              }
              return j;
            });

            return changed ? { ...oldData, data: newJobs } : oldData;
          });
        } catch {
          // Ignore malformed WS payloads
        }
      };

      sockets.push(ws);
    });

    return () => {
      sockets.forEach((ws) => ws.close());
    };
  }, [
    activeJobSignature,
    page,
    pageSize,
    keyword,
    status,
    leadSource,
    campaignId,
    sortBy,
    sortOrder,
    needsClientSideFilter,
    queryClient,
  ]);

  const deleteMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await api.delete(`/search/${jobId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['searchHistory'] });
      queryClient.invalidateQueries({ queryKey: ['searchHistorySummary'] });
      setDeletingJobId(null);
    },
    onError: () => {
      setDeletingJobId(null);
      alert('Failed to delete job.');
    },
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: async (jobIds: string[]) => {
      await api.post('/search/bulk-delete', { job_ids: jobIds });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['searchHistory'] });
      queryClient.invalidateQueries({ queryKey: ['searchHistorySummary'] });
      setSelectedJobs(new Set());
    },
  });

  const handleSort = (column: string) => {
    if (sortBy === column) {
      setSortOrder(sortOrder === 1 ? -1 : 1);
    } else {
      setSortBy(column);
      setSortOrder(-1);
    }
    setPage(0);
  };

  const handleSelect = (id: string) => {
    const newSelected = new Set(selectedJobs);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedJobs(newSelected);
  };

  const handleSelectAll = () => {
    const visibleIds = jobs.map((j: any) => getJobId(j)).filter(Boolean);
    const allVisibleSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedJobs.has(id));
    if (allVisibleSelected) {
      setSelectedJobs(new Set());
    } else {
      setSelectedJobs(new Set(visibleIds));
    }
  };

  const exportExcelAndDownload = async (jobId: string) => {
    const res = await api.get(`/search/${jobId}/export`, { responseType: 'blob' });
    const blob = new Blob([res.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `leads_job_${jobId}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDeleteWithExport = async (job: any) => {
    if (!canDeleteJob(job)) {
      toast.error('Only the job owner or an admin can delete this search.');
      return;
    }
    const jobId = getJobId(job);
    setDeletingJobId(jobId);
    try {
      await exportExcelAndDownload(jobId);
      setTimeout(() => {
        if (
          window.confirm(
            'This action will permanently delete the selected search job and its records. Continue?'
          )
        ) {
          deleteMutation.mutate(jobId);
        } else {
          setDeletingJobId(null);
        }
      }, 500);
    } catch {
      alert('Failed to export backup. Job was not deleted.');
      setDeletingJobId(null);
    }
  };

  const handleBulkDelete = () => {
    if (
      !window.confirm(
        `Are you sure you want to permanently delete ${selectedJobs.size} selected search jobs and their leads?`
      )
    ) {
      return;
    }
    bulkDeleteMutation.mutate(Array.from(selectedJobs));
  };

  const allVisibleSelected =
    jobs.length > 0 && jobs.every((j: any) => selectedJobs.has(getJobId(j)));

  return (
    <div className="w-full space-y-6 flex flex-col pb-12">
      {/* Header Card */}
      <div className="bg-white border border-slate-200/70 rounded-2xl p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <Link
            href="/dashboard/search"
            className="w-10 h-10 rounded-full bg-blue-50 hover:bg-blue-100/80 border border-blue-100/80 text-blue-600 flex items-center justify-center transition-all group shrink-0"
            title="Back to Search"
          >
            <ArrowLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
          </Link>
          <div>
            <h1 className="text-lg lg:text-xl font-bold tracking-tight text-slate-900">
              Search History
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Monitor, filter, export, and manage your lead generation search jobs.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {selectedJobs.size > 0 && (
            <button
              onClick={handleBulkDelete}
              disabled={bulkDeleteMutation.isPending}
              className="px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-full text-xs font-semibold flex items-center gap-1.5 border border-rose-200/80 transition-colors cursor-pointer disabled:opacity-50"
            >
              {bulkDeleteMutation.isPending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              Delete Selected ({selectedJobs.size})
            </button>
          )}
          <Link
            href="/dashboard/search"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm shadow-blue-600/20 transition-all"
          >
            <Search className="w-3.5 h-3.5" />
            New Search
          </Link>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200/70 rounded-2xl p-4 sm:p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Total Searches
            </p>
            <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
              {summaryStats.total}
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center shrink-0">
            <Layers className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200/70 rounded-2xl p-4 sm:p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Completed Searches
            </p>
            <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
              {summaryStats.completed}
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200/70 rounded-2xl p-4 sm:p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Partial Results
            </p>
            <p className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">
              {summaryStats.partial}
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-100 text-amber-600 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200/70 rounded-2xl p-4 sm:p-5 shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Failed Searches
            </p>
            <p className="text-2xl font-bold text-rose-700 mt-1 tabular-nums">
              {summaryStats.failed}
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-rose-50 border border-rose-100 text-rose-600 flex items-center justify-center shrink-0">
            <XCircle className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Main History Table Card */}
      <div className="bg-white border border-slate-200/70 rounded-2xl shadow-[0_2px_16px_rgba(15,23,42,0.03)] flex-1 flex flex-col overflow-hidden">
        {/* Filter Toolbar */}
        <div className="px-5 py-4 border-b border-slate-100 flex flex-col gap-3">
          {/* Source Switcher Row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="inline-flex items-center p-1 bg-slate-100/80 border border-slate-200/70 rounded-xl gap-1"
              role="group"
              aria-label="Filter by lead source"
            >
              <button
                type="button"
                onClick={() => {
                  setLeadSource('all');
                  setPage(0);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${leadSource === 'all'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>All Sources</span>
                {sourceCounts && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 tabular-nums">
                    {sourceCounts.all}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLeadSource('manual');
                  setPage(0);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${leadSource === 'manual'
                    ? 'bg-white text-blue-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                <Search className="w-3.5 h-3.5" />
                <span>Manual Search</span>
                {sourceCounts && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 tabular-nums">
                    {sourceCounts.manual}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLeadSource('auto');
                  setPage(0);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${leadSource === 'auto'
                    ? 'bg-white text-teal-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Auto LeadFinder</span>
                {sourceCounts && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-teal-50 text-teal-700 tabular-nums">
                    {sourceCounts.auto}
                  </span>
                )}
              </button>
            </div>

            <span className="px-3 py-1 rounded-full bg-slate-50 border border-slate-200/70 text-xs font-semibold text-slate-500 shrink-0">
              {total} {total === 1 ? 'job' : 'jobs'}
            </span>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-3 flex-1">
              {/* Keyword / Search Name */}
              <div className="relative flex-1 min-w-[200px] lg:max-w-xs">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search by keyword or location..."
                  value={keyword}
                  onChange={(e) => {
                    setKeyword(e.target.value);
                    setPage(0);
                  }}
                  className="w-full h-10 pl-10 pr-8 bg-slate-50/70 focus:bg-white border border-slate-200/80 rounded-xl text-[13.5px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-500 transition-all"
                />
                {keyword && (
                  <button
                    type="button"
                    onClick={() => {
                      setKeyword('');
                      setPage(0);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    title="Clear search text"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Status Filter */}
              <div className="relative sm:w-48">
                <Filter className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                <select
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value);
                    setPage(0);
                  }}
                  aria-label="Filter by status"
                  className="w-full h-10 pl-9 pr-8 bg-slate-50/70 hover:bg-slate-50 focus:bg-white border border-slate-200/80 rounded-xl text-[13.5px] text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-500 appearance-none cursor-pointer transition-all"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="PARTIAL">Partial Results</option>
                  <option value="RUNNING">Processing</option>
                  <option value="PENDING">Pending</option>
                  <option value="FAILED">Failed</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
              </div>

              {/* Campaign Filter */}
              {campaignOptions.length > 0 && (
                <div className="relative sm:w-52">
                  <Layers className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                  <select
                    value={campaignId}
                    onChange={(e) => {
                      setCampaignId(e.target.value);
                      if (e.target.value) setLeadSource('auto');
                      setPage(0);
                    }}
                    aria-label="Filter by campaign"
                    className="w-full h-10 pl-9 pr-8 bg-slate-50/70 hover:bg-slate-50 focus:bg-white border border-slate-200/80 rounded-xl text-[13.5px] text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-500 appearance-none cursor-pointer transition-all truncate"
                  >
                    <option value="">All Campaigns</option>
                    {campaignOptions.map((c: any) => (
                      <option key={c.campaign_id} value={c.campaign_id}>
                        {c.campaign_name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Date Range Filter */}
              <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-1">
                <div className="relative flex-1 sm:w-36">
                  <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      setPage(0);
                    }}
                    aria-label="Start date"
                    title="From date"
                    className="w-full h-10 pl-8 pr-2.5 bg-slate-50/70 focus:bg-white border border-slate-200/80 rounded-xl text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-500 transition-all"
                  />
                </div>
                <span className="text-xs text-slate-400 font-medium">to</span>
                <div className="relative flex-1 sm:w-36">
                  <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                      setPage(0);
                    }}
                    aria-label="End date"
                    title="To date"
                    className="w-full h-10 pl-8 pr-2.5 bg-slate-50/70 focus:bg-white border border-slate-200/80 rounded-xl text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-500 transition-all"
                  />
                </div>
              </div>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200/70 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Clear filters
                </button>
              )}
            </div>
          </div>
        </div>

        {isLoading ? (
          <div className="flex-1 flex flex-col justify-center items-center py-16 gap-2.5 text-slate-400">
            <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
            <span className="text-xs font-medium">Loading search history...</span>
          </div>
        ) : jobs.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center py-16 px-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-slate-50 border border-slate-200/70 text-slate-400 flex items-center justify-center mb-3">
              <Search className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-semibold text-slate-800">
              {leadSource === 'auto'
                ? 'No Auto LeadFinder jobs found'
                : leadSource === 'manual'
                  ? 'No manual search jobs found'
                  : 'No search jobs found'}
            </h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              {hasActiveFilters
                ? 'No search records match your current filters. Try adjusting or clearing your filters.'
                : 'You have not run any lead searches yet. Start a new search to see results here.'}
            </p>
            <div className="mt-4 flex items-center gap-2">
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="px-4 py-2 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Clear Filters
                </button>
              ) : (
                <Link
                  href="/dashboard/search"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
                >
                  <Search className="w-3.5 h-3.5" />
                  Start New Search
                </Link>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Desktop / Tablet Table View */}
            <div className="hidden md:block flex-1 overflow-x-auto">
              <table className="w-full text-left text-sm text-slate-600">
                <thead className="text-[11px] font-bold text-slate-400 uppercase tracking-wider bg-slate-50/70 border-b border-slate-100">
                  <tr>
                    <th className="w-12 px-5 py-3.5">
                      <button
                        type="button"
                        onClick={handleSelectAll}
                        className="text-slate-400 hover:text-slate-800 cursor-pointer flex items-center"
                        title={allVisibleSelected ? 'Deselect all' : 'Select all'}
                      >
                        {allVisibleSelected ? (
                          <CheckSquare className="w-4 h-4 text-blue-600" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                    </th>
                    <th
                      className="min-w-[210px] px-4 py-3.5 cursor-pointer hover:text-slate-700"
                      onClick={() => handleSort('keyword')}
                    >
                      Search Name {sortBy === 'keyword' && (sortOrder === 1 ? '↑' : '↓')}
                    </th>
                    <th className="min-w-[180px] px-4 py-3.5">Keyword / Location</th>
                    <th className="w-40 px-4 py-3.5">Source</th>
                    <th
                      className="w-36 px-4 py-3.5 cursor-pointer hover:text-slate-700"
                      onClick={() => handleSort('status')}
                    >
                      Status {sortBy === 'status' && (sortOrder === 1 ? '↑' : '↓')}
                    </th>
                    <th
                      className="w-36 px-4 py-3.5 cursor-pointer hover:text-slate-700"
                      onClick={() => handleSort('total_leads')}
                    >
                      Collected / Target {sortBy === 'total_leads' && (sortOrder === 1 ? '↑' : '↓')}
                    </th>
                    <th
                      className="w-28 px-4 py-3.5 cursor-pointer hover:text-slate-700"
                      onClick={() => handleSort('duration_seconds')}
                    >
                      Duration {sortBy === 'duration_seconds' && (sortOrder === 1 ? '↑' : '↓')}
                    </th>
                    <th
                      className="min-w-[175px] px-4 py-3.5 cursor-pointer hover:text-slate-700"
                      onClick={() => handleSort('started_at')}
                    >
                      Started At {sortBy === 'started_at' && (sortOrder === 1 ? '↑' : '↓')}
                    </th>
                    <th className="w-32 px-5 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {jobs.map((job: any) => {
                    const jobId = getJobId(job);
                    const searchName = getSearchName(job);
                    const locationLabel = getLocationLabel(job);
                    const statusMeta = getNormalizedStatus(job);
                    const sourceMeta = getLeadSourceMeta(job);
                    const collected = getCollectedCount(job);
                    const target = getTargetCount(job);
                    const startedAt = formatTimestamp(job?.started_at || job?.created_at);
                    const completedAt = formatTimestamp(job?.completed_at);

                    return (
                      <tr
                        key={jobId}
                        className={`transition-colors ${selectedJobs.has(jobId) ? 'bg-blue-50/40' : 'hover:bg-slate-50/80'
                          }`}
                      >
                        <td className="px-5 py-4 align-middle">
                          <button
                            type="button"
                            onClick={() => handleSelect(jobId)}
                            className="text-slate-400 hover:text-slate-800 cursor-pointer flex items-center"
                            aria-label={`Select ${searchName}`}
                          >
                            {selectedJobs.has(jobId) ? (
                              <CheckSquare className="w-4 h-4 text-blue-600" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                        </td>

                        <td className="px-4 py-4 align-middle">
                          <Link
                            href={`/dashboard/search/job/detail?id=${jobId}`}
                            className="text-[13.5px] font-semibold text-slate-900 hover:text-blue-600 transition-colors line-clamp-1"
                            title={searchName}
                          >
                            {searchName}
                          </Link>
                        </td>

                        <td className="px-4 py-4 align-middle">
                          <div className="text-[13px] font-medium text-slate-800 line-clamp-1">
                            {job?.keyword || '—'}
                          </div>
                          <div className="flex items-center gap-1 text-xs text-slate-500 mt-0.5 line-clamp-1">
                            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="truncate">{locationLabel}</span>
                          </div>
                        </td>

                        <td className="px-4 py-4 whitespace-nowrap align-middle">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${sourceMeta.badgeClass}`}
                            >
                              {sourceMeta.key === 'auto' ? (
                                <Sparkles className="w-3 h-3 shrink-0" />
                              ) : (
                                <Search className="w-3 h-3 shrink-0" />
                              )}
                              {sourceMeta.label}
                            </span>
                            {sourceMeta.providerLabel && sourceMeta.key === 'manual' && (
                              <span className="text-[11px] text-slate-400 pl-1 capitalize">
                                {sourceMeta.providerLabel}
                              </span>
                            )}
                            {job?.campaign_name && (
                              <Link
                                href="/dashboard/campaigns"
                                className="text-[11px] text-teal-600 hover:underline pl-1 truncate max-w-[160px]"
                                title={job.campaign_name}
                              >
                                {job.campaign_name}
                              </Link>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-4 whitespace-nowrap align-middle">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${statusMeta.badgeClass}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                            {statusMeta.label}
                          </span>
                        </td>

                        <td className="px-4 py-4 whitespace-nowrap align-middle tabular-nums">
                          <div className="text-[13px]">
                            <span className="font-bold text-slate-900">{collected}</span>
                            <span className="text-slate-400"> / {target ?? '—'}</span>
                            {Number(job?.duplicates_removed || 0) > 0 && (
                              <span className="text-[10px] text-amber-600 ml-1.5 font-medium">
                                ({job.duplicates_removed} dups)
                              </span>
                            )}
                          </div>
                          {target !== null && target > 0 && (
                            <div className="w-24 h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1.5">
                              <div
                                className={`h-full rounded-full transition-all ${statusMeta.key === 'COMPLETED'
                                    ? 'bg-emerald-500'
                                    : statusMeta.key === 'PARTIAL'
                                      ? 'bg-amber-500'
                                      : statusMeta.key === 'FAILED'
                                        ? 'bg-rose-500'
                                        : 'bg-blue-500'
                                  }`}
                                style={{
                                  width: `${Math.min(100, Math.round((collected / target) * 100))}%`,
                                }}
                              />
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-4 whitespace-nowrap align-middle font-mono text-xs text-slate-600 tabular-nums">
                          <div className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-slate-400" />
                            {formatDuration(job?.duration_seconds)}
                          </div>
                        </td>

                        <td className="px-4 py-4 whitespace-nowrap align-middle">
                          <div className="text-xs font-medium text-slate-700">
                            {startedAt || '—'}
                          </div>
                          {completedAt && (
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              Completed: {completedAt}
                            </div>
                          )}
                        </td>

                        <td className="px-5 py-4 whitespace-nowrap text-right align-middle">
                          <div className="flex items-center justify-end gap-1">
                            <Link
                              href={`/dashboard/leads?job_id=${jobId}`}
                              className="p-2 text-slate-500 hover:text-teal-600 hover:bg-teal-50 rounded-full transition-colors"
                              title="View Generated Leads"
                              aria-label="View Generated Leads"
                            >
                              <Users className="w-4 h-4" />
                            </Link>
                            {job?.campaign_id && (
                              <Link
                                href={`/dashboard/campaigns?campaign_id=${job.campaign_id}`}
                                className="p-2 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-full transition-colors"
                                title="View Associated Campaign"
                                aria-label="View Associated Campaign"
                              >
                                <Layers className="w-4 h-4" />
                              </Link>
                            )}
                            <Link
                              href={`/dashboard/search/job/detail?id=${jobId}`}
                              className="p-2 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-full transition-colors"
                              title="View Details"
                              aria-label="View Details"
                            >
                              <Eye className="w-4 h-4" />
                            </Link>
                            <button
                              type="button"
                              onClick={() => handleDeleteWithExport(job)}
                              disabled={deletingJobId === jobId || !canDeleteJob(job)}
                              className="p-2 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-full transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                              title={canDeleteJob(job) ? 'Delete Search (Downloads backup first)' : 'Only the owner or an admin can delete'}
                              aria-label="Delete Search"
                            >
                              {deletingJobId === jobId ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Trash2 className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card View */}
            <div className="md:hidden divide-y divide-slate-100">
              <div className="px-4 py-3 bg-slate-50/70 border-b border-slate-100 flex items-center justify-between">
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer"
                >
                  {allVisibleSelected ? (
                    <CheckSquare className="w-4 h-4 text-blue-600" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-400" />
                  )}
                  Select All
                </button>
                <span className="text-[11px] font-medium text-slate-400">
                  Sorted by {sortBy.replace('_', ' ')}
                </span>
              </div>

              {jobs.map((job: any) => {
                const jobId = getJobId(job);
                const searchName = getSearchName(job);
                const locationLabel = getLocationLabel(job);
                const statusMeta = getNormalizedStatus(job);
                const sourceMeta = getLeadSourceMeta(job);
                const collected = getCollectedCount(job);
                const target = getTargetCount(job);
                const startedAt = formatTimestamp(job?.started_at || job?.created_at);
                const completedAt = formatTimestamp(job?.completed_at);

                return (
                  <div
                    key={jobId}
                    className={`p-4 space-y-3 transition-colors ${selectedJobs.has(jobId) ? 'bg-blue-50/40' : 'bg-white'
                      }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => handleSelect(jobId)}
                          className="mt-0.5 text-slate-400 hover:text-slate-800 cursor-pointer shrink-0"
                          aria-label={`Select ${searchName}`}
                        >
                          {selectedJobs.has(jobId) ? (
                            <CheckSquare className="w-4 h-4 text-blue-600" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                        <div className="min-w-0">
                          <Link
                            href={`/dashboard/search/job/detail?id=${jobId}`}
                            className="text-sm font-semibold text-slate-900 hover:text-blue-600 transition-colors block truncate"
                          >
                            {searchName}
                          </Link>
                          <div className="flex items-center gap-1 text-xs text-slate-500 mt-0.5">
                            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="truncate">
                              {job?.keyword ? `${job.keyword} · ` : ''}
                              {locationLabel}
                            </span>
                          </div>
                          <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${sourceMeta.badgeClass}`}
                            >
                              {sourceMeta.key === 'auto' ? (
                                <Sparkles className="w-2.5 h-2.5 shrink-0" />
                              ) : (
                                <Search className="w-2.5 h-2.5 shrink-0" />
                              )}
                              {sourceMeta.label}
                            </span>
                            {sourceMeta.providerLabel && sourceMeta.key === 'manual' && (
                              <span className="text-[10px] text-slate-400 capitalize">
                                {sourceMeta.providerLabel}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-semibold border shrink-0 ${statusMeta.badgeClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                        {statusMeta.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50/80 rounded-xl p-3 border border-slate-100">
                      <div>
                        <span className="text-slate-400 block">Collected / Target</span>
                        <span className="font-bold text-slate-900 tabular-nums">
                          {collected}
                        </span>
                        <span className="text-slate-400 tabular-nums"> / {target ?? '—'}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Duration</span>
                        <span className="font-mono font-medium text-slate-700 tabular-nums">
                          {formatDuration(job?.duration_seconds)}
                        </span>
                      </div>
                      <div className="col-span-2 pt-1 border-t border-slate-200/60">
                        <span className="text-slate-400">Started: </span>
                        <span className="text-slate-700 font-medium">{startedAt || '—'}</span>
                        {completedAt && (
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            Completed: {completedAt}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <Link
                        href={`/dashboard/search/job/detail?id=${jobId}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-600 text-xs font-semibold transition-colors"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        View Details
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleDeleteWithExport(job)}
                        disabled={deletingJobId === jobId || !canDeleteJob(job)}
                        className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-full transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                        title={canDeleteJob(job) ? 'Delete Search' : 'Only the owner or an admin can delete'}
                        aria-label="Delete Search"
                      >
                        {deletingJobId === jobId ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Pagination */}
        {total > 0 && (
          <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/40 flex flex-col sm:flex-row items-center justify-between gap-2">
            <span className="text-xs text-slate-500">
              Showing <strong className="text-slate-800">{page * pageSize + 1}</strong> to{' '}
              <strong className="text-slate-800">
                {Math.min((page + 1) * pageSize, total)}
              </strong>{' '}
              of <strong className="text-slate-800">{total}</strong> entries
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
                className="w-8 h-8 rounded-full bg-white hover:bg-slate-50 border border-slate-200/80 flex items-center justify-center disabled:opacity-40 text-slate-700 transition-colors cursor-pointer"
                aria-label="Previous page"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-medium text-slate-600 px-2 tabular-nums">
                Page {page + 1} of {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                disabled={page >= totalPages - 1}
                className="w-8 h-8 rounded-full bg-white hover:bg-slate-50 border border-slate-200/80 flex items-center justify-center disabled:opacity-40 text-slate-700 transition-colors cursor-pointer"
                aria-label="Next page"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
