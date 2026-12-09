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
  MapPin,
  Layers,
  Sparkles,
  Users,
  Target,
} from 'lucide-react';
import Link from 'next/link';

const DAILY_LEAD_TARGET = 500;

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
    if (rawStatus === 'FAILED') return STATUS_META_MAP.FAILED;
    if (rawStatus === 'CANCELLED' || rawStatus === 'STOPPED') return STATUS_META_MAP.CANCELLED;
    if (rawStatus === 'PENDING' || rawStatus === 'QUEUED') return STATUS_META_MAP.PENDING;
    if (rawStatus === 'RUNNING' || rawStatus === 'PROCESSING') return STATUS_META_MAP.PROCESSING;
    if (rawStatus === 'PARTIALLY_COMPLETED') return STATUS_META_MAP.PARTIAL;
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
    setPage(0);
  }, [keyword, status, leadSource, campaignId, dateFrom, dateTo]);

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
  const [selectedDateGroupKey, setSelectedDateGroupKey] = useState<string | null>(null);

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
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
  });
  const campaignOptions: any[] = campaignsData || [];
  const hasRunningCampaign = campaignOptions.some(
    (c: any) => String(c?.raw_status || c?.status || '').toUpperCase() === 'RUNNING'
  );

  // Fetch batch of search jobs so same-date records merge accurately without splitting across pages
  const { data, isLoading } = useQuery({
    queryKey: [
      'searchHistory',
      'merged',
      500,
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
          skip: 0,
          limit: 500,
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
      const hasActive = list.some((j: any) =>
        ['RUNNING', 'QUEUED', 'PENDING', 'PROCESSING'].includes(String(j?.status || '').toUpperCase())
      );
      return hasActive || hasRunningCampaign ? 3000 : 5000;
    },
    refetchOnWindowFocus: true,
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
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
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
    const fromTime = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTime = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

    if (!needsClientSideFilter && fromTime === null && toTime === null) return rawJobs;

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

  // Merge search records that occurred on the same local calendar date
  const mergedDateGroups = useMemo(() => {
    const groupsMap = new Map<string, any[]>();

    filteredJobs.forEach((job) => {
      const rawTs = job?.started_at || job?.created_at;
      const parsed = rawTs ? parseSafeDate(rawTs) : null;
      let dateKey = 'unknown';
      if (parsed && !Number.isNaN(parsed.getTime())) {
        const yr = parsed.getFullYear();
        const mo = String(parsed.getMonth() + 1).padStart(2, '0');
        const dy = String(parsed.getDate()).padStart(2, '0');
        dateKey = `${yr}-${mo}-${dy}`;
      }
      if (!groupsMap.has(dateKey)) {
        groupsMap.set(dateKey, []);
      }
      groupsMap.get(dateKey)!.push(job);
    });

    const nowLocal = new Date();
    const todayDateKey = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(
      nowLocal.getDate()
    ).padStart(2, '0')}`;
    const authTodayAutoCount =
      typeof data?.today_auto_leads_collected === 'number'
        ? data.today_auto_leads_collected
        : typeof summaryData?.today_auto_leads_collected === 'number'
          ? summaryData.today_auto_leads_collected
          : null;

    const groups = Array.from(groupsMap.entries()).map(([dateKey, groupJobs]) => {
      const sortedGroupJobs = [...groupJobs].sort((a, b) => {
        const ta = parseSafeDate(a?.started_at || a?.created_at)?.getTime() || 0;
        const tb = parseSafeDate(b?.started_at || b?.created_at)?.getTime() || 0;
        return tb - ta;
      });

      const primaryJob = sortedGroupJobs[0];
      const jobIds = sortedGroupJobs.map((j) => getJobId(j)).filter(Boolean);
      const rawGroupCollected = sortedGroupJobs.reduce((sum, j) => sum + getCollectedCount(j), 0);
      const totalDuplicates = sortedGroupJobs.reduce((sum, j) => sum + Number(j?.duplicates_removed || 0), 0);

      const firstParsed = parseSafeDate(primaryJob?.started_at || primaryJob?.created_at);
      const dateLabel = firstParsed
        ? firstParsed.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' })
        : 'Unknown Date';

      const sourceMetas = sortedGroupJobs.map((j) => getLeadSourceMeta(j));
      const hasAuto = sourceMetas.some((s) => s.key === 'auto');
      const hasManual = sourceMetas.some((s) => s.key === 'manual');
      const totalCollected =
        dateKey === todayDateKey && hasAuto && !hasManual && authTodayAutoCount !== null
          ? Math.max(rawGroupCollected, authTodayAutoCount)
          : rawGroupCollected;
      const combinedSourceMeta =
        hasAuto && hasManual
          ? {
              key: 'mixed' as const,
              label: 'Auto & Manual',
              badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
              providerLabel: 'Multiple Sources',
            }
          : sourceMetas[0];

      const statusMetas = sortedGroupJobs.map((j) => getNormalizedStatus(j));
      let combinedStatusMeta = statusMetas[0];
      if (sortedGroupJobs.length > 1) {
        if (statusMetas.some((m) => m.key === 'PROCESSING' || m.key === 'PENDING')) {
          combinedStatusMeta = statusMetas.find((m) => m.key === 'PROCESSING' || m.key === 'PENDING')!;
        } else if (hasAuto && !hasManual && totalCollected >= DAILY_LEAD_TARGET) {
          combinedStatusMeta = STATUS_META_MAP.COMPLETED;
        } else if (statusMetas.every((m) => m.key === 'COMPLETED')) {
          combinedStatusMeta = statusMetas[0];
        } else if (statusMetas.every((m) => m.key === 'FAILED')) {
          combinedStatusMeta = statusMetas[0];
        } else if (statusMetas.every((m) => m.key === 'CANCELLED')) {
          combinedStatusMeta = statusMetas[0];
        } else {
          combinedStatusMeta = STATUS_META_MAP['PARTIAL'];
        }
      }

      const uniqueKeywords = Array.from(
        new Set(sortedGroupJobs.map((j) => String(j?.keyword || '').trim()).filter(Boolean))
      );

      const earliestJob = sortedGroupJobs[sortedGroupJobs.length - 1];
      const earliestStartedAt = formatTimestamp(earliestJob?.started_at || earliestJob?.created_at);
      const latestCompletedAt = formatTimestamp(primaryJob?.completed_at);

      return {
        dateKey,
        dateLabel,
        jobs: sortedGroupJobs,
        jobIds,
        searchCount: sortedGroupJobs.length,
        primaryJob,
        totalCollected,
        totalDuplicates,
        statusMeta: combinedStatusMeta,
        sourceMeta: combinedSourceMeta,
        uniqueKeywords,
        earliestStartedAt,
        latestCompletedAt,
      };
    });

    groups.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'total_leads') {
        cmp = a.totalCollected - b.totalCollected;
      } else if (sortBy === 'keyword') {
        cmp = getSearchName(a.primaryJob).localeCompare(getSearchName(b.primaryJob));
      } else if (sortBy === 'status') {
        cmp = a.statusMeta.label.localeCompare(b.statusMeta.label);
      } else {
        cmp = a.dateKey.localeCompare(b.dateKey);
      }
      return sortOrder * cmp;
    });

    return groups;
  }, [filteredJobs, sortBy, sortOrder, data?.today_auto_leads_collected, summaryData?.today_auto_leads_collected]);

  const total = mergedDateGroups.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const jobs = useMemo(() => {
    return mergedDateGroups.slice(page * pageSize, (page + 1) * pageSize);
  }, [mergedDateGroups, page, pageSize]);

  const todayLeadProgress = useMemo(() => {
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;

    const hasFiltersBesidesSource =
      Boolean(keyword.trim()) ||
      status !== 'ALL' ||
      Boolean(campaignId.trim()) ||
      Boolean(dateFrom) ||
      Boolean(dateTo);

    // Prefer live WebSocket-updated rawJobs when no extra filters hide today's jobs
    const sourceJobs: any[] = !hasFiltersBesidesSource
      ? rawJobs
      : summaryData?.data || [];

    const sumTodayFromJobs = sourceJobs.reduce((sum, job) => {
      const rawTs = job?.started_at || job?.created_at;
      const parsed = rawTs ? parseSafeDate(rawTs) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) return sum;
      const jobKey = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(
        parsed.getDate()
      ).padStart(2, '0')}`;
      return jobKey === todayKey ? sum + getCollectedCount(job) : sum;
    }, 0);

    const authToday =
      leadSource !== 'manual' && !hasFiltersBesidesSource
        ? (typeof data?.today_auto_leads_collected === 'number'
            ? data.today_auto_leads_collected
            : typeof summaryData?.today_auto_leads_collected === 'number'
              ? summaryData.today_auto_leads_collected
              : null)
        : null;
    const collectedToday = authToday !== null ? Math.max(sumTodayFromJobs, authToday) : sumTodayFromJobs;

    const percentage = Math.min(100, Math.round((collectedToday / DAILY_LEAD_TARGET) * 100));
    const achieved = collectedToday >= DAILY_LEAD_TARGET;
    const remaining = Math.max(0, DAILY_LEAD_TARGET - collectedToday);

    return {
      collectedToday,
      percentage,
      achieved,
      remaining,
      dateLabel: now.toLocaleDateString('en-US', {
        month: 'short',
        day: '2-digit',
        year: 'numeric',
      }),
    };
  }, [rawJobs, data?.today_auto_leads_collected, summaryData, leadSource, keyword, status, campaignId, dateFrom, dateTo]);

  const activeSelectedDateGroup = useMemo(() => {
    if (!selectedDateGroupKey) return null;
    return mergedDateGroups.find((g) => g.dateKey === selectedDateGroupKey) || null;
  }, [mergedDateGroups, selectedDateGroupKey]);

  useEffect(() => {
    if (!selectedDateGroupKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedDateGroupKey(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedDateGroupKey]);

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
  const activeJobSignature = filteredJobs
    .filter((j: any) => ['RUNNING', 'PENDING', 'PROCESSING'].includes(String(j.status || '').toUpperCase()))
    .map((j: any) => `${getJobId(j)}-${j.status}`)
    .join(',');

  useEffect(() => {
    const activeJobs = filteredJobs.filter((j: any) =>
      ['RUNNING', 'PENDING', 'PROCESSING'].includes(String(j.status || '').toUpperCase())
    );
    if (activeJobs.length === 0) return;

    const sockets: WebSocket[] = [];
    const currentQueryKey = [
      'searchHistory',
      'merged',
      500,
      keyword,
      status === 'PARTIAL' ? 'ALL' : status,
      leadSource,
      campaignId,
      dateFrom,
      dateTo,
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
                    queryClient.invalidateQueries({ queryKey: ['searchHistory'] });
                    queryClient.invalidateQueries({ queryKey: ['searchHistorySummary'] });
                  }, 1000);
                }
                if (type === 'job_stopped') {
                  updated.status = 'STOPPED';
                  changed = true;
                  setTimeout(() => {
                    queryClient.invalidateQueries({ queryKey: ['searchHistory'] });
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
    dateFrom,
    dateTo,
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

  const handleSelectGroup = (ids: string[]) => {
    const newSelected = new Set(selectedJobs);
    const allSelected = ids.length > 0 && ids.every((id) => newSelected.has(id));
    if (allSelected) {
      ids.forEach((id) => newSelected.delete(id));
    } else {
      ids.forEach((id) => newSelected.add(id));
    }
    setSelectedJobs(newSelected);
  };

  const handleSelectAll = () => {
    const visibleIds = jobs.flatMap((g: any) => g.jobIds).filter(Boolean);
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
    jobs.length > 0 && jobs.every((g: any) => g.jobIds.every((id: string) => selectedJobs.has(id)));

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

      {/* Today's Daily Lead Progress */}
      <section
        aria-labelledby="daily-lead-target-heading"
        className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 shadow-[0_2px_16px_rgba(15,23,42,0.03)]"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div
              className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${
                todayLeadProgress.achieved
                  ? 'bg-emerald-50 border-emerald-100 text-emerald-600'
                  : 'bg-blue-50 border-blue-100 text-blue-600'
              }`}
            >
              {todayLeadProgress.achieved ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : (
                <Target className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="daily-lead-target-heading"
                  className="text-sm font-bold text-slate-900"
                >
                  Today&apos;s Daily Lead Target
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600">
                  {todayLeadProgress.dateLabel}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {todayLeadProgress.achieved
                  ? 'Daily goal of 500 leads has been achieved.'
                  : `${todayLeadProgress.remaining} more ${
                      todayLeadProgress.remaining === 1 ? 'lead' : 'leads'
                    } needed to reach today's 500-lead goal.`}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-3">
            <div className="text-left sm:text-right tabular-nums">
              <span className="text-2xl sm:text-3xl font-bold text-slate-900">
                {todayLeadProgress.collectedToday}
              </span>
              <span className="text-sm sm:text-base font-medium text-slate-500">
                {' '}
                / {DAILY_LEAD_TARGET} Leads
              </span>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border shrink-0 ${
                todayLeadProgress.achieved
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
                  : 'bg-blue-50 text-blue-700 border-blue-200/80'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  todayLeadProgress.achieved ? 'bg-emerald-500' : 'bg-blue-500'
                }`}
              />
              {todayLeadProgress.achieved
                ? 'Target Achieved'
                : `${todayLeadProgress.percentage}%`}
            </span>
          </div>
        </div>

        <div
          role="progressbar"
          aria-valuenow={Math.min(todayLeadProgress.collectedToday, DAILY_LEAD_TARGET)}
          aria-valuemin={0}
          aria-valuemax={DAILY_LEAD_TARGET}
          aria-label="Today's daily lead generation progress"
          className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden mt-4"
        >
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              todayLeadProgress.achieved ? 'bg-emerald-500' : 'bg-blue-600'
            }`}
            style={{ width: `${todayLeadProgress.percentage}%` }}
          />
        </div>
      </section>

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
                    <th scope="col" className="w-12 px-5 py-3.5">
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
                      scope="col"
                      className="min-w-[210px] px-4 py-3.5 cursor-pointer hover:text-slate-700"
                      onClick={() => handleSort('keyword')}
                    >
                      Search Name {sortBy === 'keyword' && (sortOrder === 1 ? '↑' : '↓')}
                    </th>
                    <th scope="col" className="min-w-[180px] px-4 py-3.5">Keyword / Location</th>
                    <th scope="col" className="w-40 px-4 py-3.5">Source</th>
                    <th
                      scope="col"
                      className="w-36 px-4 py-3.5 cursor-pointer hover:text-slate-700"
                      onClick={() => handleSort('status')}
                    >
                      Status {sortBy === 'status' && (sortOrder === 1 ? '↑' : '↓')}
                    </th>
                    <th
                      scope="col"
                      className="w-44 px-4 py-3.5 cursor-pointer hover:text-slate-700"
                      onClick={() => handleSort('total_leads')}
                    >
                      Daily Progress {sortBy === 'total_leads' && (sortOrder === 1 ? '↑' : '↓')}
                    </th>
                    <th
                      scope="col"
                      className="min-w-[175px] px-4 py-3.5 cursor-pointer hover:text-slate-700"
                      onClick={() => handleSort('started_at')}
                    >
                      Started At {sortBy === 'started_at' && (sortOrder === 1 ? '↑' : '↓')}
                    </th>
                    <th scope="col" className="w-32 px-5 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {jobs.map((group: any) => {
                    const isMerged = group.searchCount > 1;
                    const job = group.primaryJob;
                    const jobId = getJobId(job);
                    const searchName = getSearchName(job);
                    const locationLabel = isMerged
                      ? `${group.searchCount} searches on ${group.dateLabel}`
                      : getLocationLabel(job);
                    const statusMeta = group.statusMeta;
                    const sourceMeta = group.sourceMeta;
                    const collected = group.totalCollected;
                    const totalDuplicates = group.totalDuplicates;
                    const startedAt = isMerged
                      ? group.dateLabel
                      : formatTimestamp(job?.started_at || job?.created_at);
                    const completedAt = isMerged
                      ? group.latestCompletedAt
                      : formatTimestamp(job?.completed_at);
                    const isGroupSelected =
                      group.jobIds.length > 0 &&
                      group.jobIds.every((id: string) => selectedJobs.has(id));

                    return (
                      <tr
                        key={group.dateKey}
                        onClick={() => {
                          if (isMerged) setSelectedDateGroupKey(group.dateKey);
                        }}
                        className={`transition-colors ${isMerged ? 'cursor-pointer ' : ''}${isGroupSelected ? 'bg-blue-50/40' : 'hover:bg-slate-50/80'
                          }`}
                      >
                        <td className="px-5 py-4 align-middle" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => handleSelectGroup(group.jobIds)}
                            className="text-slate-400 hover:text-slate-800 cursor-pointer flex items-center"
                            aria-label={`Select ${isMerged ? group.dateLabel : searchName}`}
                          >
                            {isGroupSelected ? (
                              <CheckSquare className="w-4 h-4 text-blue-600" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                        </td>

                        <td className="px-4 py-4 align-middle">
                          <div className="flex items-center gap-2 min-w-0">
                            {isMerged ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedDateGroupKey(group.dateKey);
                                }}
                                className="text-[13.5px] font-semibold text-slate-900 hover:text-blue-600 transition-colors line-clamp-1 text-left cursor-pointer"
                                title={`View ${group.searchCount} searches on ${group.dateLabel}`}
                              >
                                {searchName}
                              </button>
                            ) : (
                              <Link
                                href={`/dashboard/search/job/detail?id=${jobId}`}
                                className="text-[13.5px] font-semibold text-slate-900 hover:text-blue-600 transition-colors line-clamp-1"
                                title={searchName}
                              >
                                {searchName}
                              </Link>
                            )}
                            {isMerged && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200/80 shrink-0">
                                {group.searchCount} searches
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-4 align-middle">
                          <div className="text-[13px] font-medium text-slate-800 line-clamp-1">
                            {group.uniqueKeywords.length > 0 ? group.uniqueKeywords.join(', ') : (job?.keyword || '—')}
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
                            {!isMerged && job?.cache_hit && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-cyan-50 text-cyan-700 border border-cyan-200/80">
                                Instant Cache
                              </span>
                            )}
                            {!isMerged && job?.campaign_name && (
                              <Link
                                href="/dashboard/campaigns"
                                onClick={(e) => e.stopPropagation()}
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
                            <span className="text-slate-500"> / {DAILY_LEAD_TARGET} Leads</span>
                            {totalDuplicates > 0 && (
                              <span className="text-[10px] text-amber-600 ml-1.5 font-medium">
                                ({totalDuplicates} dups)
                              </span>
                            )}
                          </div>
                          <div
                            role="progressbar"
                            aria-valuenow={Math.min(collected, DAILY_LEAD_TARGET)}
                            aria-valuemin={0}
                            aria-valuemax={DAILY_LEAD_TARGET}
                            aria-label={`${collected} of ${DAILY_LEAD_TARGET} daily leads generated`}
                            className="w-28 h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1.5"
                          >
                            <div
                              className={`h-full rounded-full transition-all ${
                                collected >= DAILY_LEAD_TARGET
                                  ? 'bg-emerald-500'
                                  : statusMeta.key === 'FAILED'
                                    ? 'bg-rose-500'
                                    : 'bg-blue-500'
                              }`}
                              style={{
                                width: `${Math.min(100, Math.round((collected / DAILY_LEAD_TARGET) * 100))}%`,
                              }}
                            />
                          </div>
                        </td>

                        <td className="px-4 py-4 whitespace-nowrap align-middle">
                          <div className="text-xs font-medium text-slate-700">
                            {startedAt || '—'}
                          </div>
                          {isMerged ? (
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              {group.searchCount} combined searches
                            </div>
                          ) : completedAt ? (
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              Completed: {completedAt}
                            </div>
                          ) : null}
                        </td>

                        <td className="px-5 py-4 whitespace-nowrap text-right align-middle" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1">
                            {!isMerged && (
                              <Link
                                href={`/dashboard/leads?job_id=${jobId}`}
                                className="p-2 text-slate-500 hover:text-teal-600 hover:bg-teal-50 rounded-full transition-colors"
                                title="View Generated Leads"
                                aria-label="View Generated Leads"
                              >
                                <Users className="w-4 h-4" />
                              </Link>
                            )}
                            {!isMerged && job?.campaign_id && (
                              <Link
                                href={`/dashboard/campaigns?campaign_id=${job.campaign_id}`}
                                className="p-2 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-full transition-colors"
                                title="View Associated Campaign"
                                aria-label="View Associated Campaign"
                              >
                                <Layers className="w-4 h-4" />
                              </Link>
                            )}
                            {isMerged ? (
                              <button
                                type="button"
                                onClick={() => setSelectedDateGroupKey(group.dateKey)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-full transition-colors cursor-pointer"
                                title={`View ${group.searchCount} individual searches`}
                                aria-label="View Details"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                View Details
                              </button>
                            ) : (
                              <Link
                                href={`/dashboard/search/job/detail?id=${jobId}`}
                                className="p-2 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-full transition-colors"
                                title="View Details"
                                aria-label="View Details"
                              >
                                <Eye className="w-4 h-4" />
                              </Link>
                            )}
                            {!isMerged && (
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
                            )}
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

              {jobs.map((group: any) => {
                const isMerged = group.searchCount > 1;
                const job = group.primaryJob;
                const jobId = getJobId(job);
                const searchName = getSearchName(job);
                const locationLabel = isMerged
                  ? `${group.searchCount} searches on ${group.dateLabel}`
                  : getLocationLabel(job);
                const statusMeta = group.statusMeta;
                const sourceMeta = group.sourceMeta;
                const collected = group.totalCollected;
                const totalDuplicates = group.totalDuplicates;
                const startedAt = isMerged
                  ? group.dateLabel
                  : formatTimestamp(job?.started_at || job?.created_at);
                const completedAt = isMerged
                  ? group.latestCompletedAt
                  : formatTimestamp(job?.completed_at);
                const isGroupSelected =
                  group.jobIds.length > 0 &&
                  group.jobIds.every((id: string) => selectedJobs.has(id));

                return (
                  <div
                    key={group.dateKey}
                    className={`p-4 space-y-3 transition-colors ${isGroupSelected ? 'bg-blue-50/40' : 'bg-white'
                      }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => handleSelectGroup(group.jobIds)}
                          className="mt-0.5 text-slate-400 hover:text-slate-800 cursor-pointer shrink-0"
                          aria-label={`Select ${isMerged ? group.dateLabel : searchName}`}
                        >
                          {isGroupSelected ? (
                            <CheckSquare className="w-4 h-4 text-blue-600" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            {isMerged ? (
                              <button
                                type="button"
                                onClick={() => setSelectedDateGroupKey(group.dateKey)}
                                className="text-sm font-semibold text-slate-900 hover:text-blue-600 transition-colors block truncate text-left cursor-pointer"
                              >
                                {searchName}
                              </button>
                            ) : (
                              <Link
                                href={`/dashboard/search/job/detail?id=${jobId}`}
                                className="text-sm font-semibold text-slate-900 hover:text-blue-600 transition-colors block truncate"
                              >
                                {searchName}
                              </Link>
                            )}
                            {isMerged && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200/80 shrink-0">
                                {group.searchCount}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1 text-xs text-slate-500 mt-0.5">
                            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="truncate">
                              {group.uniqueKeywords.length > 0 ? `${group.uniqueKeywords.join(', ')} · ` : ''}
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
                            {!isMerged && job?.cache_hit && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-semibold bg-cyan-50 text-cyan-700 border border-cyan-200/80">
                                Instant Cache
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
                      <div className="col-span-2">
                        <span className="text-slate-400 block">Daily Progress</span>
                        <div className="mt-0.5 flex items-baseline gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-900 tabular-nums">
                            {collected}
                          </span>
                          <span className="text-slate-500 tabular-nums">/ {DAILY_LEAD_TARGET} Leads</span>
                          {totalDuplicates > 0 && (
                            <span className="text-[10px] text-amber-600 font-medium">
                              ({totalDuplicates} dups)
                            </span>
                          )}
                        </div>
                        <div
                          role="progressbar"
                          aria-valuenow={Math.min(collected, DAILY_LEAD_TARGET)}
                          aria-valuemin={0}
                          aria-valuemax={DAILY_LEAD_TARGET}
                          aria-label={`${collected} of ${DAILY_LEAD_TARGET} daily leads generated`}
                          className="w-full h-1.5 bg-slate-200/80 rounded-full overflow-hidden mt-2"
                        >
                          <div
                            className={`h-full rounded-full transition-all ${
                              collected >= DAILY_LEAD_TARGET
                                ? 'bg-emerald-500'
                                : statusMeta.key === 'FAILED'
                                  ? 'bg-rose-500'
                                  : 'bg-blue-500'
                            }`}
                            style={{
                              width: `${Math.min(100, Math.round((collected / DAILY_LEAD_TARGET) * 100))}%`,
                            }}
                          />
                        </div>
                      </div>
                      <div className="col-span-2 pt-1 border-t border-slate-200/60">
                        <span className="text-slate-400">Date: </span>
                        <span className="text-slate-700 font-medium">{startedAt || '—'}</span>
                        {!isMerged && completedAt && (
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            Completed: {completedAt}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      {isMerged ? (
                        <button
                          type="button"
                          onClick={() => setSelectedDateGroupKey(group.dateKey)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-50 hover:bg-blue-100 text-blue-600 text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View Details ({group.searchCount})
                        </button>
                      ) : (
                        <>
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
                        </>
                      )}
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

      {/* View Details Popup for Merged Same-Date Records */}
      {activeSelectedDateGroup && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          onClick={() => setSelectedDateGroupKey(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="date-group-modal-title"
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 id="date-group-modal-title" className="text-base font-bold text-slate-900">
                    {activeSelectedDateGroup.dateLabel} — Individual Searches ({activeSelectedDateGroup.searchCount})
                  </h2>
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 tabular-nums">
                    {activeSelectedDateGroup.totalCollected} / {DAILY_LEAD_TARGET} Leads
                    {activeSelectedDateGroup.totalDuplicates > 0 && ` (${activeSelectedDateGroup.totalDuplicates} dups)`}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  All individual search records executed on {activeSelectedDateGroup.dateLabel}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDateGroupKey(null)}
                className="p-2 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
                aria-label="Close popup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto divide-y divide-slate-100 p-2">
              {activeSelectedDateGroup.jobs.map((job: any) => {
                const jobId = getJobId(job);
                const searchName = getSearchName(job);
                const locationLabel = getLocationLabel(job);
                const statusMeta = getNormalizedStatus(job);
                const sourceMeta = getLeadSourceMeta(job);
                const collected = getCollectedCount(job);
                const startedAt = formatTimestamp(job?.started_at || job?.created_at);
                const completedAt = formatTimestamp(job?.completed_at);

                return (
                  <div
                    key={jobId}
                    className="p-4 hover:bg-slate-50/80 rounded-xl transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Link
                          href={`/dashboard/search/job/detail?id=${jobId}`}
                          className="text-sm font-semibold text-slate-900 hover:text-blue-600 transition-colors truncate"
                        >
                          {searchName}
                        </Link>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${sourceMeta.badgeClass}`}
                        >
                          {sourceMeta.label}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${statusMeta.badgeClass}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                          {statusMeta.label}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
                        <span className="font-medium text-slate-700">{job?.keyword || '—'}</span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                          {locationLabel}
                        </span>
                      </div>

                      <div className="flex items-center gap-4 text-xs text-slate-500 flex-wrap tabular-nums">
                        <span>
                          <strong className="text-slate-900">{collected}</strong>{' '}
                          <span className="text-slate-500">{collected === 1 ? 'lead' : 'leads'}</span>
                          {Number(job?.duplicates_removed || 0) > 0 && (
                            <span className="text-amber-600 ml-1.5 font-medium">
                              ({job.duplicates_removed} dups)
                            </span>
                          )}
                        </span>
                        <span>Started: {startedAt || '—'}</span>
                        {completedAt && <span>Completed: {completedAt}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Link
                        href={`/dashboard/leads?job_id=${jobId}`}
                        className="p-2 text-slate-500 hover:text-teal-600 hover:bg-teal-50 rounded-full transition-colors"
                        title="View Generated Leads"
                        aria-label="View Generated Leads"
                      >
                        <Users className="w-4 h-4" />
                      </Link>
                      <Link
                        href={`/dashboard/search/job/detail?id=${jobId}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-50 hover:bg-blue-100 text-blue-600 text-xs font-semibold transition-colors"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        View Details
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleDeleteWithExport(job)}
                        disabled={deletingJobId === jobId || !canDeleteJob(job)}
                        className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-full transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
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
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
